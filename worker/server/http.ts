/**
 * Multi-page HTTP server adapter for `leaf.page`, mounting Leaf's canonical
 * `PageRoutesLayer` and `/_leaf/agent/*` routes per site route behind
 * `pageResponseMiddleware` alongside `/health`, release-addressed static
 * assets, `Leaf-Session`/`Leaf-Release`/`Leaf-Body-SHA256` stamping,
 * `page_fault` logging, and `Publications`.
 */
import {
  Cache,
  Clock,
  Context,
  Deferred,
  Effect,
  Layer,
  Option,
  Schema,
  Scope,
} from "effect";
import { HttpRouter, HttpServerRequest, HttpServerResponse } from "effect/http";
import type { Presence } from "../../server/agents/presence";
import { RefusedError } from "../../server/platform/refusals";
import { elapsedMs } from "../../server/platform/util";
import { resourceResponse } from "../../server/serving/assets";
import {
  PageRequest,
  type PageRequestContext,
  browserWords,
  decodeJsonSchema,
  httpError,
  jsonError,
  jsonOk,
  notFound,
} from "../../server/serving/context";
import { deliveredResource, deliveryAddress } from "../../server/serving/delivery";
import {
  type PageHttpApp,
  type PageRouteServices,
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
import { PageServices } from "../../server/serving/service-record";
import { readLayerRecord } from "../../server/source/layer";
import { safeUnquote } from "../../server/source/urls";
import { canonicalPath } from "../../server/storage/files";
import type { StateHome } from "../../server/storage/state-home";
import {
  type AgentHarnessService,
  FAILURE_ANSWERS,
  type FailureCode,
  WebsiteCodexHarness,
} from "./agent";
import {
  AGENT_FAIL_PATH,
  AGENT_PREWARM_PATH,
  AGENT_START_PATH,
  PUBLICATION,
  type SiteManifest,
  type SitePageEntry,
  errorClassName,
  errorDetailMessage,
  faultFields,
  logAgent,
  pageRoutes,
  publishedPage,
  publishedRevisionRoot,
  readSiteManifest,
  releasedPath,
  siteMetadata,
} from "./manifest";
import { Publications } from "./storage";

const RELEASED_RESOURCE_RE = /^\/revisions\/(r([1-9][0-9]*)-[a-f0-9]{16})\/(.+)$/;

const AgentStartPayloadSchema = Schema.Struct({
  event: Schema.String.check(Schema.isNonEmpty()),
});

const AgentFailPayloadSchema = Schema.Struct({
  event: Schema.String.check(Schema.isNonEmpty()),
  failure: Schema.Literals(Object.keys(FAILURE_ANSWERS) as Array<FailureCode>),
});

type WebsiteRouteServices = PageRouteServices | StateHome | ServingRuntime | Presence;

interface BoundPageHolder {
  readonly pageDir: string;
  readonly source: PageSource;
  readonly liveSamples: SampleRegistry;
}

const formatBrowserFault = (error: unknown): string => {
  const name = errorClassName(error);
  const detail = errorDetailMessage(error);
  return detail.length > 0 ? `${name}: ${detail}` : name;
};

const formatWebsiteFault = (error: unknown, pageDir: string): string =>
  browserWords(formatBrowserFault(error), pageDir);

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
        AGENT_PREWARM_PATH,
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
        AGENT_START_PATH,
        Effect.gen(function* () {
          const { ctx, harness } = yield* requireAgentHarness;
          const { event } = yield* decodeJsonSchema(
            AgentStartPayloadSchema,
            "invalid agent start payload",
          );
          const threadId = yield* harness.attach(ctx.source.pageDir, event);
          return threadId === null
            ? jsonOk({ status: "settled" })
            : jsonOk({ status: "started", thread: threadId });
        }),
        { uninterruptible: true },
      );

      yield* router.add(
        "POST",
        AGENT_FAIL_PATH,
        Effect.gen(function* () {
          const { ctx, harness } = yield* requireAgentHarness;
          const { event, failure } = yield* decodeJsonSchema(
            AgentFailPayloadSchema,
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
            ? jsonOk({ status: "settled" })
            : jsonOk({ status: "appended", event: appended.id });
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
    const pageServices = yield* PageServices;
    const fullContext = yield* Effect.context<WebsiteRouteServices | Scope.Scope>();
    const serviceContext = Context.omit(Scope.Scope)(fullContext);
    const withServices = Effect.provideContext(serviceContext);

    const canonicalSiteRoot = yield* canonicalPath(options.siteRoot);
    const manifest = options.manifest ?? (yield* readSiteManifest(canonicalSiteRoot));
    const routes = yield* pageRoutes(canonicalSiteRoot, manifest.pages);
    const publications = Option.getOrNull(yield* Effect.serviceOption(Publications));
    const agentHarness = Option.getOrNull(
      yield* Effect.serviceOption(WebsiteCodexHarness),
    );
    const routerEffect = yield* exactRouter(
      Layer.mergeAll(PageRoutesLayer, makeAgentRoutesLayer(agentHarness)),
    );
    const dispatch = makePageRouteDispatcher(
      routerEffect,
      serviceContext,
      formatWebsiteFault,
    );
    const shutdownSignal = yield* Deferred.make<void>();
    const serverId = `website-${manifest.release}`;
    const hostHeaders = {
      "Leaf-Session": "active",
      "Leaf-Release": manifest.release,
    } as const;

    const pageHolders = yield* Cache.make({
      capacity: Object.keys(manifest.pages).length + 1,
      lookup: (pageDir: string): Effect.Effect<BoundPageHolder, PageSourceError> =>
        Effect.gen(function* () {
          const layerRec = yield* readLayerRecord(pageDir).pipe(withServices);
          if (layerRec === null) {
            return yield* new RefusedError({
              reason: `no layer.json in ${pageDir}; run \`leaf page init\` first`,
            });
          }
          const preview = yield* pageServices
            .readPreview(pageDir)
            .pipe(Effect.orElseSucceed(() => undefined));
          const source = yield* makeLivePageSource(pageDir, {
            preview,
            publication: PUBLICATION,
            release: manifest.release,
          }).pipe(withServices, Effect.provideService(Scope.Scope, scope));
          const liveSamples = yield* makeSampleRegistry((childDir) =>
            makeLivePageSource(childDir, {
              producer: source.producer,
              release: manifest.release,
            }).pipe(withServices),
          ).pipe(withServices, Effect.provideService(Scope.Scope, scope));
          return { pageDir, source, liveSamples };
        }),
    });

    const bindPage = (pageDir: string) =>
      Cache.get(pageHolders, pageDir).pipe(
        Effect.tapError(() => Cache.invalidate(pageHolders, pageDir)),
      );

    const serveReleasedResource = Effect.fnUntraced(function* (
      holder: BoundPageHolder,
      pageEntry: SitePageEntry,
      pageRoot: string,
      inside: string,
      method: string,
    ) {
      if (method === "POST") return null;
      const match = RELEASED_RESOURCE_RE.exec(inside);
      if (match === null) return null;
      const [, name, revText, resourceRel] = match;
      if (!(pageEntry.revisions ?? []).includes(name!)) return null;
      const revision = Number.parseInt(revText!, 10);
      if ((yield* holder.source.revisionNames).get(revision) !== `${name}.html`) {
        return null;
      }
      const artifact = yield* holder.source.executingFor(revision);
      const resource = deliveredResource(
        artifact,
        `/${resourceRel}`,
        deliveryAddress(pageRoot, `${pageEntry.assets}/revisions/${name}`),
      );
      if (resource === undefined) return null;
      return yield* resourceResponse(resource, {
        "Leaf-Layer": artifact.layerIdentity,
        "Cache-Control": "public, max-age=31536000, immutable",
        "Access-Control-Allow-Origin": "*",
        "Access-Control-Allow-Headers": "*",
        "Access-Control-Expose-Headers": "*",
      });
    });

    const app: PageHttpApp = Effect.gen(function* () {
      const request = yield* HttpServerRequest.HttpServerRequest;
      const effective = resolveEffectiveOrigin(request);
      const rawUrl = new URL(request.url, `${effective.scheme}://${effective.host}`);
      const method = request.method;
      const rawPathname = rawUrl.pathname;
      const isHealth = method === "GET" && rawPathname === "/health";
      const released = isHealth ? null : releasedPath(manifest.pages, rawPathname);
      const selected = isHealth ? null : publishedPage(routes, released ?? rawPathname);
      const decodedInside =
        selected !== null ? safeUnquote(selected[2]) : safeUnquote(rawPathname);
      const isSample = selected !== null && isSamplePath(selected[2]);

      let boundHolder: BoundPageHolder | undefined;
      let eventFindingCodes: ReadonlyArray<string> | undefined;

      const produceResponse = Effect.gen(function* () {
        if (isHealth) {
          return HttpServerResponse.text("ok\n", {
            status: 200,
            contentType: "text/plain; charset=utf-8",
          });
        }
        if (selected === null) return yield* notFound;

        const [pageDir, pageRoot, encodedInside] = selected;
        const routeLabel = pageRoot || "/";
        const pageEntry = manifest.pages[routeLabel]!;

        if (!isSupportedPageMethod(method)) {
          return yield* jsonError(`unsupported method ${method}`, 501, true);
        }

        const recordFault = (error: unknown): Effect.Effect<void> =>
          logAgent("page_fault", {
            route: routeLabel,
            method,
            path: decodedInside,
            ...faultFields(error),
          });

        return yield* Effect.gen(function* () {
          const holder = yield* bindPage(pageDir);
          boundHolder = holder;

          if (released !== null) {
            return (
              (yield* serveReleasedResource(
                holder,
                pageEntry,
                pageRoot,
                decodedInside,
                method,
              )) ?? (yield* notFound)
            );
          }

          const executeRoute = () => {
            const ctx: PageRequestContext = {
              source: holder.source,
              ownerSource: holder.source,
              liveSamples: holder.liveSamples,
              mode: "publication",
              pageRoot,
              ownerRoot: pageRoot,
              pageScope: "",
              isSample: false,
              keyed: false,
              release: manifest.release,
              requestUrl: rawUrl,
              runtime,
              serverId,
              token: "",
              shutdownSignal,
              noteEventFindings: (codes) => {
                if (codes.length > 0) eventFindingCodes = codes;
              },
              extraHead: siteMetadata(pageRoot, pageEntry),
              extraDeliveryHeaders: { "Leaf-Session": "active" },
              assetRoot: (rev) => publishedRevisionRoot(holder.source, pageEntry, rev),
              onFault: recordFault,
              dispatch,
            };
            return dispatch(
              ctx,
              request.modify({ url: `${encodedInside}${rawUrl.search}` }),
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
          Effect.catchCause(
            makeFaultCauseHandler(recordFault, (error) =>
              formatWebsiteFault(error, pageDir),
            ),
          ),
        );
      });

      return yield* pageResponseMiddleware({
        serverId,
        staticHeaders: hostHeaders,
        path: decodedInside,
        isSample,
        released: released !== null,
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
