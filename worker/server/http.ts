/**
 * Multi-page HTTP server adapter for `leaf.page`, mounting Leaf's canonical
 * `PageRoutesLayer` and `/_leaf/agent/*` routes per site route alongside
 * `/health`, release-addressed static assets, `Leaf-Session`/`Leaf-Release`/
 * `Leaf-Body-SHA256` stamping, `page_fault` logging, and `Publications`.
 */
import { BunHttpPlatform } from "@effect/platform-bun";
import {
  Cache,
  Cause,
  Clock,
  Context,
  Deferred,
  Effect,
  Layer,
  Option,
  Result,
  Schema,
  Scope,
} from "effect";
import {
  HttpRouter,
  HttpServerRequest,
  HttpServerResponse,
  type HttpPlatform,
} from "effect/http";
import type { Presence } from "../../server/agents/presence";
import { RefusedError } from "../../server/platform/refusals";
import { appendObservations } from "../../server/records/observations";
import {
  PageRequest,
  type PageRequestContext,
  jsonError,
  jsonOk,
  notFound,
  readJsonPost,
} from "../../server/serving/context";
import { resourceResponse } from "../../server/serving/assets";
import {
  CACHE_CONTROL,
  deliveredResource,
  deliveryAddress,
} from "../../server/serving/delivery";
import {
  type PageRouteServices,
  bindBunServer,
  extractEventFindingCodes,
  isHousekeepingRoute,
  makePageRouteDispatcher,
  resolveNamedLayer,
} from "../../server/serving/page-server";
import {
  type PageSource,
  type PageSourceError,
  makeLivePageSource,
} from "../../server/serving/page-source";
import { PageRoutesLayer } from "../../server/serving/routes";
import { ServingRuntime } from "../../server/serving/runtime";
import { type SampleRegistry, makeSampleRegistry } from "../../server/serving/samples";
import {
  SAMPLE_POLICY,
  resolveEffectiveOrigin,
  sampleCorsHeaders,
  shouldCarryDeliveryHeaders,
} from "../../server/serving/security";
import { PageServices } from "../../server/serving/service-record";
import { readLayerRecord } from "../../server/source/layer";
import { safeUnquote } from "../../server/source/urls";
import { canonicalPath } from "../../server/storage/files";
import { StateHome, sha256Hex } from "../../server/storage/state-home";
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
  elapsedMs,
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
const SAMPLE_ROUTE_RE = /^\/api\/samples\/([a-f0-9]{32}(?:~[a-f0-9]{64})?)(\/.*)?$/;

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

const stampBodyDigest = (
  response: HttpServerResponse.HttpServerResponse,
  method: string,
): HttpServerResponse.HttpServerResponse =>
  method !== "HEAD" &&
  response.body._tag === "Uint8Array" &&
  response.body.body.byteLength > 0
    ? HttpServerResponse.setHeader(
        response,
        "Leaf-Body-SHA256",
        sha256Hex(response.body.body),
      )
    : response;

const makeAgentRoutesLayer = (agentHarness: AgentHarnessService | null) =>
  HttpRouter.use((router) =>
    Effect.gen(function* () {
      yield* router.add(
        "POST",
        AGENT_PREWARM_PATH,
        Effect.gen(function* () {
          const ctx = yield* PageRequest;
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
          if (agentHarness === null) {
            return yield* new RefusedError({
              reason: "hosted agent harness is unavailable",
            });
          }
          const ctx = yield* PageRequest;
          const bodyRes = yield* readJsonPost(
            yield* HttpServerRequest.HttpServerRequest,
          );
          if (Result.isFailure(bodyRes)) return bodyRes.failure;
          const decoded = Schema.decodeUnknownResult(AgentStartPayloadSchema)(
            bodyRes.success,
          );
          if (Result.isFailure(decoded)) {
            return yield* jsonError("invalid agent start payload", 400);
          }
          const threadId = yield* agentHarness.attach(
            ctx.source.pageDir,
            decoded.success.event,
          );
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
          if (agentHarness === null) {
            return yield* new RefusedError({
              reason: "hosted agent harness is unavailable",
            });
          }
          const ctx = yield* PageRequest;
          const bodyRes = yield* readJsonPost(
            yield* HttpServerRequest.HttpServerRequest,
          );
          if (Result.isFailure(bodyRes)) return bodyRes.failure;
          const decoded = Schema.decodeUnknownResult(AgentFailPayloadSchema)(
            bodyRes.success,
          );
          if (Result.isFailure(decoded)) {
            return yield* jsonError("invalid agent failure payload", 400);
          }
          const res = yield* agentHarness
            .failureAnswer(
              ctx.source.pageDir,
              decoded.success.event,
              decoded.success.failure,
            )
            .pipe(Effect.result);
          if (res._tag === "Failure") {
            return res.failure instanceof RefusedError
              ? yield* jsonError(res.failure.reason, 400)
              : yield* Effect.fail(res.failure);
          }
          return res.success === null
            ? jsonOk({ status: "settled" })
            : jsonOk({ status: "appended", event: res.success.id });
        }),
        { uninterruptible: true },
      );
    }),
  );

const makeWebsiteHttpApp = Effect.fn("http.makeWebsiteHttpApp")(function* (options: {
  readonly siteRoot: string;
  readonly manifest?: SiteManifest | undefined;
  readonly fallbackHost: string;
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
  const routerEffect = yield* HttpRouter.toHttpEffect(
    Layer.mergeAll(PageRoutesLayer, makeAgentRoutesLayer(agentHarness)),
  );
  const shutdownSignal = yield* Deferred.make<void>();
  const serverId = `website-${manifest.release}`;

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
    if (method !== "GET" && method !== "HEAD") return null;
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
    return resourceResponse(resource, {
      "Leaf-Layer": artifact.layerIdentity,
      "Cache-Control": "public, max-age=31536000, immutable",
      "Access-Control-Allow-Origin": "*",
      "Access-Control-Expose-Headers": "*",
    });
  });

  const finalizeResponse = Effect.fnUntraced(function* (params: {
    readonly response: HttpServerResponse.HttpServerResponse;
    readonly request: HttpServerRequest.HttpServerRequest;
    readonly method: string;
    readonly decodedInside: string;
    readonly isSample: boolean;
    readonly isReleasedAsset: boolean;
    readonly startedMs: number;
    readonly holder: BoundPageHolder | undefined;
    readonly rawUrl: URL;
  }) {
    let out = params.response;
    if (out.headers["cache-control"] === undefined) {
      out = HttpServerResponse.setHeader(out, "Cache-Control", CACHE_CONTROL);
    }
    out = HttpServerResponse.setHeaders(out, {
      "X-Content-Type-Options": "nosniff",
      "Leaf-Session": "active",
      "Leaf-Release": manifest.release,
    });

    if (
      params.isReleasedAsset ||
      shouldCarryDeliveryHeaders(params.decodedInside) ||
      out.status >= 500
    ) {
      let layerHeader = out.headers["leaf-layer"];
      if (
        layerHeader === undefined &&
        params.holder !== undefined &&
        !params.decodedInside.startsWith("/revisions/")
      ) {
        layerHeader = yield* resolveNamedLayer(
          params.holder.source,
          params.rawUrl.searchParams,
          params.request.headers,
        );
      }
      out = HttpServerResponse.setHeaders(out, {
        "Leaf-Server": serverId,
        ...(layerHeader !== undefined ? { "Leaf-Layer": layerHeader } : {}),
      });
    }

    if (params.isSample) {
      out = HttpServerResponse.setHeaders(
        out,
        sampleCorsHeaders(params.request.headers),
      );
      if (out.headers["content-security-policy"] === undefined) {
        out = HttpServerResponse.setHeader(
          out,
          "Content-Security-Policy",
          SAMPLE_POLICY,
        );
      }
    }

    out =
      params.method === "HEAD"
        ? HttpServerResponse.empty({
            status: out.status,
            headers: out.headers,
            cookies: out.cookies,
          })
        : stampBodyDigest(out, params.method);

    const housekeeping =
      params.isReleasedAsset ||
      isHousekeepingRoute(params.method, params.decodedInside);
    if (
      params.holder !== undefined &&
      !params.isSample &&
      !(housekeeping && out.status < 400)
    ) {
      const findingCodes =
        params.method === "POST" && params.decodedInside === "/api/event"
          ? extractEventFindingCodes(out)
          : undefined;
      yield* appendObservations(params.holder.pageDir, [
        {
          source: "server",
          type: "request",
          method: params.method,
          path: params.decodedInside,
          status: out.status,
          ...(findingCodes !== undefined ? { findingCodes } : {}),
          durationMs: yield* elapsedMs(params.startedMs),
        },
      ]).pipe(withServices, Effect.ignore);
    }
    return out;
  });

  const healthRouter = yield* HttpRouter.toHttpEffect(
    HttpRouter.use((router) =>
      router.add(
        "GET",
        "/health",
        Effect.succeed(
          HttpServerResponse.text("ok\n", {
            status: 200,
            contentType: "text/plain; charset=utf-8",
          }),
        ),
      ),
    ),
  );

  const app: Effect.Effect<
    HttpServerResponse.HttpServerResponse,
    never,
    HttpServerRequest.HttpServerRequest | HttpPlatform.HttpPlatform
  > = Effect.gen(function* () {
    const request = yield* HttpServerRequest.HttpServerRequest;
    const startedMs = yield* Clock.currentTimeMillis;
    const effective = resolveEffectiveOrigin(request, options.fallbackHost);
    const rawUrl = new URL(request.url, `${effective.scheme}://${effective.host}`);
    const method = request.method;
    const rawPathname = rawUrl.pathname;

    if (method === "GET" && rawPathname === "/health") {
      const healthRes = yield* healthRouter.pipe(
        Effect.scoped,
        Effect.catch(() => notFound),
      );
      return yield* finalizeResponse({
        response: healthRes,
        request,
        method,
        decodedInside: "/health",
        isSample: false,
        isReleasedAsset: false,
        startedMs,
        holder: undefined,
        rawUrl,
      });
    }

    const released = releasedPath(manifest.pages, rawPathname);
    const selected = publishedPage(routes, released ?? rawPathname);
    if (selected === null) {
      return yield* finalizeResponse({
        response: yield* notFound,
        request,
        method,
        decodedInside: safeUnquote(rawPathname),
        isSample: false,
        isReleasedAsset: false,
        startedMs,
        holder: undefined,
        rawUrl,
      });
    }

    const [pageDir, pageRoot, encodedInside] = selected;
    const decodedInside = safeUnquote(encodedInside);
    const routeLabel = pageRoot || "/";
    const pageEntry = manifest.pages[routeLabel]!;
    const isSample = SAMPLE_ROUTE_RE.test(encodedInside);

    const recordFault = (error: unknown): Effect.Effect<void> =>
      logAgent("page_fault", {
        route: routeLabel,
        method,
        path: decodedInside,
        ...faultFields(error),
      });

    if (
      method !== "GET" &&
      method !== "HEAD" &&
      method !== "OPTIONS" &&
      method !== "POST"
    ) {
      return yield* finalizeResponse({
        response: yield* jsonError(`unsupported method ${method}`, 501, true),
        request,
        method,
        decodedInside,
        isSample,
        isReleasedAsset: released !== null,
        startedMs,
        holder: undefined,
        rawUrl,
      });
    }

    const catchRouteCause = (
      cause: Cause.Cause<unknown>,
    ): Effect.Effect<HttpServerResponse.HttpServerResponse> => {
      if (Cause.hasInterruptsOnly(cause)) return Effect.interrupt;
      const error = Cause.squash(cause);
      return recordFault(error).pipe(
        Effect.flatMap(() => jsonError(formatBrowserFault(error), 500)),
      );
    };

    const dispatch = makePageRouteDispatcher(
      routerEffect as Parameters<typeof makePageRouteDispatcher>[0],
      serviceContext,
      catchRouteCause,
    );

    let boundHolder: BoundPageHolder | undefined;

    const handled = yield* Effect.gen(function* () {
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
          onAdmitted: undefined,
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
        holder.source.watchChanges(false),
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
    }).pipe(Effect.catchCause(catchRouteCause));

    return yield* finalizeResponse({
      response: handled,
      request,
      method,
      decodedInside,
      isSample,
      isReleasedAsset: released !== null,
      startedMs,
      holder: boundHolder,
      rawUrl,
    });
  });

  return { app, release: manifest.release, shutdownSignal };
});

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
  const scope = yield* Scope.Scope;
  const host = options.host ?? "0.0.0.0";
  const server = yield* bindBunServer(host, options.port ?? 0);
  const port = server.address._tag === "UnixPathAddress" ? 0 : server.address.port;
  const advertisedHost = host === "0.0.0.0" ? "127.0.0.1" : host;

  const built = yield* makeWebsiteHttpApp({
    siteRoot: options.siteRoot,
    manifest: options.manifest,
    fallbackHost: `${advertisedHost}:${port}`,
  });

  yield* server.serve(built.app).pipe(Effect.provide(BunHttpPlatform.layer));
  // Register AFTER `server.serve` so LIFO teardown ends open SSE streams with a
  // clean EOF before `bunServer.stop()` drains sockets.
  yield* Scope.addFinalizer(
    scope,
    Deferred.succeed(built.shutdownSignal, undefined).pipe(Effect.ignore),
  );

  return {
    host,
    port,
    origin: `http://${advertisedHost}:${port}`,
    release: built.release,
  } satisfies WebsiteServerHandle;
});
