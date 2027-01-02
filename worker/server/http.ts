/**
 * Multi-page HTTP server adapter for `leaf.page`, mounting Leaf's canonical
 * `PageRoutesLayer` and `/_leaf/agent/*` routes per site route behind
 * `pageResponseMiddleware` alongside `/health`, `Leaf-Session`/`Leaf-Release`/
 * `Leaf-Body-SHA256` stamping, `page_fault` logging, and `Publications`.
 */
import {
  Cache,
  Clock,
  Context,
  Deferred,
  Duration,
  Effect,
  Exit,
  Layer,
  Option,
  Scope,
  Tracer,
} from "effect";
import { HttpRouter, HttpServerRequest, HttpServerResponse } from "effect/http";
import type { Presence } from "../../server/agents/presence";
import { RefusedError } from "../../server/platform/refusals";
import { elapsedMs } from "../../server/platform/util";
import {
  PageRequest,
  decodeJsonSchema,
  httpError,
  jsonError,
  jsonOk,
  notFound,
} from "../../server/serving/context";
import {
  type PageHttpApp,
  type PageRouteServices,
  type PageRouterEffect,
  isSamplePath,
  isSupportedPageMethod,
  makeFaultCauseHandler,
  makePageRouteDispatcher,
  pageResponseMiddleware,
  serveBunHttpApp,
} from "../../server/serving/page-server";
import {
  type PageSource,
  type PageSourceError,
  makeLivePageSource,
} from "../../server/serving/page-source";
import { PageRoutesLayer, exactRouter } from "../../server/serving/routes";
import { ServingRuntime } from "../../server/serving/runtime";
import { type SampleRegistry, makeSampleRegistry } from "../../server/serving/samples";
import { resolveEffectiveOrigin } from "../../server/serving/security";
import { requireLayerRecord } from "../../server/source/layer";
import { safeUnquote } from "../../server/source/urls";
import { canonicalPath } from "../../server/storage/files";
import type { StateHome } from "../../server/storage/state-home";
import {
  type AgentHarnessService,
  type HostedAgentError,
  WebsiteCodexHarness,
} from "./agent";
import {
  PUBLICATION,
  faultFields,
  hostedPageRequest,
  logAgent,
  PAGE_ROUTES,
  pageDirectories,
  publishedRevisionRoot,
  readSiteManifest,
  serverIdOf,
} from "./manifest";
import {
  AGENT_PATHS,
  AGENT_ROOT,
  type AgentAnswer,
  AgentFailSchema,
  AgentStartSchema,
  HEALTH_PATH,
  pageRoute,
  type SiteManifest,
} from "./protocol";
import { Publications } from "./storage";

type WebsiteRouteServices = PageRouteServices | StateHome | ServingRuntime | Presence;

interface BoundPageHolder {
  readonly pageDir: string;
  readonly source: PageSource;
  readonly liveSamples: SampleRegistry;
}

/** The page that `pathname` asks, by its public root, and what it asks there: one of a
 * page's own routes or of its agent's. */
const askedPage = (pages: SiteManifest["pages"], pathname: string) => {
  const agentAt = pathname.indexOf(AGENT_ROOT);
  const ofAgent = agentAt >= 0;
  const route = pageRoute(ofAgent ? pathname.slice(0, agentAt) || "/" : pathname, {
    pages,
    routes: PAGE_ROUTES,
  });
  if (route === null || (ofAgent && route.inside !== "")) return null;
  return {
    root: route.root,
    inside: ofAgent ? pathname.slice(agentAt) : `/${route.inside}`,
  };
};

/** What a visitor is told while the site is back at a release before the one that saved
 * their page, which stays in the store for the later one. */
const LATER_RELEASE =
  "A newer release of leaf.page saved this page. It will open again once that release is back.";

const savedByLaterRelease = (error: unknown): boolean =>
  error instanceof RefusedError && error.findings?.[0]?.code === "newer-protocol";

const agentAnswer = (answer: AgentAnswer) => jsonOk(answer);

const makeAgentRoutesLayer = (agentHarness: AgentHarnessService | null) =>
  HttpRouter.use((router) =>
    Effect.gen(function* () {
      const requireAgentHarness = Effect.gen(function* () {
        const ctx = yield* PageRequest;
        if (ctx.isSample) return yield* httpError("not found", 404);
        if (agentHarness === null) {
          return yield* new RefusedError({
            reason: "hosted agent harness is unavailable",
          });
        }
        return { ctx, harness: agentHarness };
      });

      yield* router.add(
        "POST",
        AGENT_PATHS.prewarm,
        Effect.gen(function* () {
          const ctx = yield* PageRequest;
          if (ctx.isSample) return yield* notFound;
          const startedMs = yield* Clock.currentTimeMillis;
          const active = yield* ctx.source.activeRevision;
          yield* ctx.source.layerFor(active);
          yield* logAgent("layer_prewarm_completed", {
            durationMs: yield* elapsedMs(startedMs),
          });
          return HttpServerResponse.empty({
            status: 204,
            headers: { "Content-Type": "application/json" },
          });
        }),
        { uninterruptible: true },
      );

      yield* router.add(
        "POST",
        AGENT_PATHS.start,
        Effect.gen(function* () {
          const { ctx, harness } = yield* requireAgentHarness;
          const { event } = yield* decodeJsonSchema(
            AgentStartSchema,
            "invalid agent start payload",
          );
          const threadId = yield* harness.attach(ctx.source.pageDir, event);
          return threadId === null
            ? agentAnswer({ status: "settled" })
            : agentAnswer({ status: "started", thread: threadId });
        }),
        { uninterruptible: true },
      );

      yield* router.add(
        "POST",
        AGENT_PATHS.fail,
        Effect.gen(function* () {
          const { ctx, harness } = yield* requireAgentHarness;
          const { event, failure } = yield* decodeJsonSchema(
            AgentFailSchema,
            "invalid agent failure payload",
          );
          const appended = yield* harness
            .failureAnswer(ctx.source.pageDir, event, failure)
            .pipe(
              Effect.catchIf(
                (err): err is RefusedError => err instanceof RefusedError,
                (err) => httpError(err.reason, 400),
              ),
            );
          return appended === null
            ? agentAnswer({ status: "settled" })
            : agentAnswer({ status: "appended", event: appended.id });
        }),
        { uninterruptible: true },
      );
    }),
  );

/**
 * Construct the hosted multi-page `HttpApp` inside the caller's `Scope` without
 * binding a TCP socket (shared by `startWebsiteServer` and in-process tests).
 */
export const makeWebsiteHttpApp = Effect.fn("http.makeWebsiteHttpApp")(
  function* (options: {
    readonly siteRoot: string;
    readonly manifest?: SiteManifest | undefined;
  }) {
    const scope = yield* Scope.Scope;
    const runtime = yield* ServingRuntime;
    const fullContext = yield* Effect.context<WebsiteRouteServices | Scope.Scope>();
    const serviceContext = Context.omit(Scope.Scope, Tracer.ParentSpan)(fullContext);
    const withServices = Effect.provideContext(serviceContext);

    const canonicalSiteRoot = yield* canonicalPath(options.siteRoot);
    const manifest = options.manifest ?? (yield* readSiteManifest(canonicalSiteRoot));
    const directories = yield* pageDirectories(canonicalSiteRoot, manifest.pages);
    const publications = Option.getOrNull(yield* Effect.serviceOption(Publications));
    const agentHarness = Option.getOrNull(
      yield* Effect.serviceOption(WebsiteCodexHarness),
    );
    const routerEffect: PageRouterEffect<HostedAgentError> = yield* exactRouter(
      Layer.mergeAll(PageRoutesLayer, makeAgentRoutesLayer(agentHarness)),
    );
    const dispatch = makePageRouteDispatcher(routerEffect, serviceContext);
    const shutdownSignal = yield* Deferred.make<void>();
    const serverId = serverIdOf(manifest);
    const hostHeaders = {
      "Leaf-Session": "active",
      "Leaf-Release": manifest.release,
    } as const;

    const pageHolders = yield* Cache.makeWith(
      (pageDir: string): Effect.Effect<BoundPageHolder, PageSourceError> =>
        Effect.gen(function* () {
          yield* requireLayerRecord(pageDir).pipe(withServices);
          const source = yield* makeLivePageSource(pageDir, {
            publication: PUBLICATION,
          }).pipe(withServices, Effect.provideService(Scope.Scope, scope));
          const liveSamples = yield* makeSampleRegistry((childDir) =>
            makeLivePageSource(childDir).pipe(withServices),
          ).pipe(withServices, Effect.provideService(Scope.Scope, scope));
          return { pageDir, source, liveSamples };
        }),
      {
        capacity: Object.keys(manifest.pages).length + 1,
        timeToLive: (exit) =>
          Exit.isFailure(exit) ? Duration.zero : Duration.infinity,
      },
    );

    const app: PageHttpApp = Effect.gen(function* () {
      const request = yield* HttpServerRequest.HttpServerRequest;
      const effective = resolveEffectiveOrigin(request);
      const rawUrl = new URL(request.url, `${effective.scheme}://${effective.host}`);
      const method = request.method;
      const rawPathname = rawUrl.pathname;
      const isHealth = method === "GET" && rawPathname === HEALTH_PATH;
      const asked = isHealth ? null : askedPage(manifest.pages, rawPathname);
      const decodedInside =
        asked !== null ? safeUnquote(asked.inside) : safeUnquote(rawPathname);
      const isSample = asked !== null && isSamplePath(asked.inside);

      let boundHolder: BoundPageHolder | undefined;
      let eventFindingCodes: ReadonlyArray<string> | undefined;

      const produceResponse = Effect.gen(function* () {
        if (isHealth) {
          return HttpServerResponse.text("ok\n", {
            status: 200,
            contentType: "text/plain; charset=utf-8",
          });
        }
        if (asked === null) return yield* notFound;

        const { root } = asked;
        const pageDir = directories.get(root)!;
        const page = { release: manifest.release, root, entry: manifest.pages[root]! };

        if (!isSupportedPageMethod(method)) {
          return yield* jsonError(`unsupported method ${method}`, 501, true);
        }

        const recordFault = (error: unknown): Effect.Effect<void> =>
          logAgent("page_fault", {
            route: root,
            method,
            path: decodedInside,
            ...faultFields(error),
          });

        return yield* Effect.gen(function* () {
          const holder = yield* Cache.get(pageHolders, pageDir);
          boundHolder = holder;

          const executeRoute = () => {
            const ctx = hostedPageRequest(page, {
              // leaf.page's edge, which holds the release's files, stands in front wherever
              // the page store that saves a visitor's pages exists.
              assetRoot:
                publications === null
                  ? undefined
                  : (revision) =>
                      publishedRevisionRoot(holder.source, page.entry, revision),
              source: holder.source,
              liveSamples: holder.liveSamples,
              requestUrl: rawUrl,
              runtime,
              shutdownSignal,
              dispatch,
              noteEventFindings: (codes) => {
                if (codes.length > 0) eventFindingCodes = codes;
              },
              onFault: recordFault,
            });
            return dispatch(
              ctx,
              request.modify({ url: `${asked.inside}${rawUrl.search}` }),
            );
          };

          if (publications === null) return yield* executeRoute();

          const firstRestored = yield* publications.open(
            pageDir,
            holder.source.watchChanges,
          );
          if (firstRestored && agentHarness !== null) {
            yield* agentHarness.takeUp(
              pageDir,
              publications.settle(pageDir, { wait: true }),
            );
          }
          const response = yield* executeRoute();
          yield* publications.settle(pageDir, {
            wait: method !== "GET" && method !== "HEAD",
          });
          return response;
        }).pipe(
          Effect.catchIf(savedByLaterRelease, () =>
            decodedInside.startsWith("/api/")
              ? jsonError(LATER_RELEASE, 503)
              : Effect.succeed(
                  HttpServerResponse.text(
                    '<!doctype html><html lang="en"><meta name="viewport" ' +
                      `content="width=device-width"><title>leaf.page</title><p>${LATER_RELEASE}`,
                    { status: 503, contentType: "text/html; charset=utf-8" },
                  ),
                ),
          ),
          Effect.catchCause(makeFaultCauseHandler(recordFault, pageDir)),
        );
      });

      return yield* pageResponseMiddleware({
        serverId,
        staticHeaders: hostHeaders,
        path: decodedInside,
        isSample,
        digestBody: true,
        observePageDir: () => boundHolder?.pageDir,
        findingCodes: () => eventFindingCodes,
        routeContext: serviceContext,
      })(produceResponse);
    });

    return { app, release: manifest.release, shutdownSignal };
  },
);

interface StartWebsiteServerOptions {
  readonly siteRoot: string;
  readonly manifest?: SiteManifest | undefined;
  readonly host?: string | undefined;
  readonly port?: number | undefined;
}

interface WebsiteServerHandle {
  readonly host: string;
  readonly port: number;
  readonly origin: string;
  readonly release: string;
}

/**
 * Bind and serve the hosted website HTTP adapter on `host:port` inside the
 * caller's `Scope`.
 */
export const startWebsiteServer = Effect.fn("http.startWebsiteServer")(function* (
  options: StartWebsiteServerOptions,
) {
  const host = options.host ?? "0.0.0.0";
  const advertisedHost = host === "0.0.0.0" ? "127.0.0.1" : host;
  const built = yield* makeWebsiteHttpApp({
    siteRoot: options.siteRoot,
    manifest: options.manifest,
  });
  const bound = yield* serveBunHttpApp({
    hostname: host,
    port: options.port ?? 0,
    app: built.app,
    shutdownSignal: built.shutdownSignal,
  });

  return {
    host,
    port: bound.port,
    origin: `http://${advertisedHost}:${bound.port}`,
    release: built.release,
  } satisfies WebsiteServerHandle;
});
