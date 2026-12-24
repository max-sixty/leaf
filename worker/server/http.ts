/**
 * Multi-page HTTP server adapter for `leaf.page`, mounting Leaf's canonical
 * `PageRoutesLayer` per site route alongside `/health`, `/_leaf/agent/*`,
 * release-addressed static assets, `Leaf-Session`/`Leaf-Release`/`Leaf-Body-SHA256`
 * stamping, `page_fault` logging, and `Publications.open`/`settle`.
 */
import { BunHttpPlatform, BunHttpServer } from "@effect/platform-bun";
import {
  Cause,
  Clock,
  Context,
  Deferred,
  Effect,
  FileSystem,
  Option,
  Path,
  type PlatformError,
  Predicate,
  Result,
  Schema,
  Scope,
  Semaphore,
} from "effect";
import {
  type Headers,
  HttpRouter,
  HttpServerError,
  HttpServerRequest,
  HttpServerResponse,
  type HttpPlatform,
} from "effect/http";
import type { Inference } from "../../server/agents/inference/index";
import type { Presence } from "../../server/agents/presence";
import { FileLock } from "../../server/platform/file-lock";
import { RefusedError } from "../../server/platform/refusals";
import { appendObservations } from "../../server/records/observations";
import { resourceResponse } from "../../server/serving/assets";
import {
  PageRequest,
  type PageRequestContext,
  jsonError,
  jsonOk,
  notFound,
  readJsonPost,
  requestedViewRevision,
} from "../../server/serving/context";
import {
  CACHE_CONTROL,
  deliveredResource,
  deliveryAddress,
} from "../../server/serving/delivery";
import { pageScope as computePageScope } from "../../server/serving/lifetime";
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
import { PageServices, type PreviewRecord } from "../../server/serving/service-record";
import type { WakeNotifier } from "../../server/serving/services";
import { readLayerPackages, readLayerRecord } from "../../server/source/layer";
import { composeLayerFiles } from "../../server/source/layer-sheets";
import { RevisionCache } from "../../server/source/revisions";
import { decodeUtf8Strict, safeUnquote } from "../../server/source/urls";
import { canonicalPath } from "../../server/storage/files";
import { StateHome, sha256Hex } from "../../server/storage/state-home";
import {
  FAILURE_ANSWERS,
  type FailureCode,
  WebsiteCodexHarness,
} from "./agent";
import {
  AGENT_FAIL_PATH,
  AGENT_PREWARM_PATH,
  AGENT_START_PATH,
  PUBLICATION,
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

const RELEASED_RESOURCE_RE =
  /^\/revisions\/(r([1-9][0-9]*)-[a-f0-9]{16})\/(.+)$/;
const SAMPLE_ROUTE_RE = /^\/api\/samples\/([a-f0-9]{32}(?:~[a-f0-9]{64})?)(\/.*)?$/;
const BESIDE_ROUTE_RE = /^\/api\/files\/[^/]+\/beside$/;

const AgentStartPayloadSchema = Schema.Struct({
  event: Schema.String.check(Schema.isNonEmpty()),
});

const AgentFailPayloadSchema = Schema.Struct({
  event: Schema.String.check(Schema.isNonEmpty()),
  failure: Schema.Literals(Object.keys(FAILURE_ANSWERS) as Array<FailureCode>),
});

export type WebsiteRouteServices =
  | FileSystem.FileSystem
  | Path.Path
  | FileLock
  | StateHome
  | PageServices
  | ServingRuntime
  | RevisionCache
  | Presence
  | Inference
  | WakeNotifier;

interface BoundPageHolder {
  readonly pageDir: string;
  readonly source: PageSource;
  readonly liveSamples: SampleRegistry;
  readonly preview: PreviewRecord | undefined;
  readonly pageScope: string;
}

const isHousekeepingRoute = (method: string, path: string): boolean => {
  if (method === "POST") {
    return path === "/api/reader" || path === "/api/interaction";
  }
  if (method !== "GET" && method !== "HEAD") return false;
  if (
    path === "/favicon.ico" ||
    path === "/api/news" ||
    path.startsWith("/probes/") ||
    path.startsWith("/page/") ||
    path.startsWith("/media/") ||
    BESIDE_ROUTE_RE.test(path)
  ) {
    return true;
  }
  if (path.startsWith("/revisions/")) {
    return path.indexOf("/", "/revisions/".length) !== -1;
  }
  return (
    path !== "/" &&
    path !== "/registry.json" &&
    !path.startsWith("/versions/") &&
    !path.startsWith("/api/")
  );
};

const extractEventFindingCodes = (
  response: HttpServerResponse.HttpServerResponse,
): ReadonlyArray<string> | undefined => {
  if (response.status < 400 || response.body._tag !== "Uint8Array") {
    return undefined;
  }
  const text = decodeUtf8Strict(response.body.body);
  if (Result.isFailure(text)) return undefined;
  try {
    const parsed: unknown = JSON.parse(text.success);
    if (!Predicate.isObject(parsed) || !Array.isArray(parsed["findings"])) {
      return undefined;
    }
    const codes = parsed["findings"]
      .filter((f): f is Readonly<Record<string, unknown>> => Predicate.isObject(f))
      .map((f) => f["code"])
      .filter(Predicate.isString);
    return codes.length > 0 ? codes : undefined;
  } catch {
    return undefined;
  }
};

const formatBrowserFault = (error: unknown): string => {
  const name = errorClassName(error);
  const detail = errorDetailMessage(error);
  return detail.length > 0 ? `${name}: ${detail}` : name;
};

const resolveNamedLayer = Effect.fnUntraced(function* (
  source: PageSource,
  searchParams: URLSearchParams,
  headers: Headers.Headers,
): Effect.fn.Return<string | undefined> {
  const requested = requestedViewRevision(searchParams, headers);
  let revision: number | null = null;
  if (Result.isSuccess(requested)) {
    if (requested.success !== undefined) {
      const revNames = yield* source.revisionNames.pipe(
        Effect.orElseSucceed(() => new Map<number, string>()),
      );
      revision = revNames.has(requested.success)
        ? requested.success
        : yield* source.activeRevision.pipe(Effect.orElseSucceed(() => null));
    } else {
      revision = yield* source.activeRevision.pipe(Effect.orElseSucceed(() => null));
    }
  }
  const info = yield* source
    .layerFor(revision)
    .pipe(Effect.orElseSucceed(() => undefined));
  return info?.identity;
});

const stampBodyDigest = (
  response: HttpServerResponse.HttpServerResponse,
  method: string,
): HttpServerResponse.HttpServerResponse => {
  if (
    method !== "HEAD" &&
    response.body._tag === "Uint8Array" &&
    response.body.body.byteLength > 0
  ) {
    return HttpServerResponse.setHeader(
      response,
      "Leaf-Body-SHA256",
      sha256Hex(response.body.body),
    );
  }
  return response;
};

export interface MakeWebsiteHttpAppOptions {
  readonly siteRoot: string;
  readonly fallbackHost?: string | undefined;
  readonly shutdownSignal?: Deferred.Deferred<void> | undefined;
  readonly wrapPageSource?:
    | ((pageDir: string, source: PageSource) => PageSource)
    | undefined;
}

/**
 * Construct the multi-page Effect `HttpApp` for a built site root, resolving
 * optional `Publications` and `WebsiteCodexHarness` services from context.
 */
const makeWebsiteHttpApp = Effect.fn("http.makeWebsiteHttpApp")(function* (
  options: MakeWebsiteHttpAppOptions,
): Effect.fn.Return<
  {
    readonly app: Effect.Effect<
      HttpServerResponse.HttpServerResponse,
      never,
      HttpServerRequest.HttpServerRequest | HttpPlatform.HttpPlatform
    >;
    readonly release: string;
    readonly shutdown: Effect.Effect<void>;
  },
  RefusedError | PlatformError.PlatformError,
  Scope.Scope | WebsiteRouteServices
> {
  const scope = yield* Scope.Scope;
  const runtime = yield* ServingRuntime;
  const pageServices = yield* PageServices;
  const fullContext = yield* Effect.context<WebsiteRouteServices | Scope.Scope>();
  const serviceContext = Context.omit(Scope.Scope)(fullContext);
  const provideServices = <A, E>(
    effect: Effect.Effect<A, E, WebsiteRouteServices>,
  ): Effect.Effect<A, E> => Effect.provideContext(effect, serviceContext);

  const canonicalSiteRoot = yield* canonicalPath(options.siteRoot);
  const manifest = yield* readSiteManifest(canonicalSiteRoot);
  const routes = yield* pageRoutes(canonicalSiteRoot, manifest.pages);
  const routerEffect = yield* HttpRouter.toHttpEffect(PageRoutesLayer);
  const shutdownSignal = options.shutdownSignal ?? (yield* Deferred.make<void>());
  const serverId = `website-${manifest.release}`;
  const fallbackHost = options.fallbackHost ?? "leaf.page";
  const publications = Option.getOrNull(yield* Effect.serviceOption(Publications));
  const agentHarness = Option.getOrNull(
    yield* Effect.serviceOption(WebsiteCodexHarness),
  );

  const holders = new Map<string, BoundPageHolder>();
  const bindLock = yield* Semaphore.make(1);

  const bindPage = (pageDir: string): Effect.Effect<BoundPageHolder, PageSourceError> =>
    Effect.suspend(() => {
      const cached = holders.get(pageDir);
      if (cached !== undefined) return Effect.succeed(cached);
      return bindLock.withPermit(
        Effect.gen(function* () {
          const rechecked = holders.get(pageDir);
          if (rechecked !== undefined) return rechecked;
          const layerRec = yield* provideServices(readLayerRecord(pageDir));
          if (layerRec === null) {
            return yield* new RefusedError({
              reason: `no layer.json in ${pageDir}; run \`leaf page init\` first`,
            });
          }
          const preview = yield* pageServices
            .readPreview(pageDir)
            .pipe(Effect.orElseSucceed(() => undefined));
          const rawSource = yield* provideServices(
            makeLivePageSource(pageDir, {
              preview,
              publication: PUBLICATION,
              release: manifest.release,
            }).pipe(Effect.provideService(Scope.Scope, scope)),
          );
          const source =
            options.wrapPageSource !== undefined
              ? options.wrapPageSource(pageDir, rawSource)
              : rawSource;
          const liveSamples = yield* provideServices(
            makeSampleRegistry((childDir) =>
              makeLivePageSource(childDir, {
                producer: source.producer,
                release: manifest.release,
              }).pipe(
                Effect.provideContext(serviceContext),
                Effect.map((childSource) =>
                  options.wrapPageSource !== undefined
                    ? options.wrapPageSource(childDir, childSource)
                    : childSource,
                ),
              ),
            ).pipe(Effect.provideService(Scope.Scope, scope)),
          );
          const holder: BoundPageHolder = {
            pageDir,
            source,
            liveSamples,
            preview,
            pageScope: computePageScope(pageDir),
          };
          holders.set(pageDir, holder);
          return holder;
        }),
      );
    });

  const serveReleasedResource = Effect.fnUntraced(function* (
    holder: BoundPageHolder,
    pageEntry: SitePageEntry,
    pageRoot: string,
    inside: string,
    method: string,
  ): Effect.fn.Return<HttpServerResponse.HttpServerResponse | null, PageSourceError> {
    if (method !== "GET" && method !== "HEAD") return null;
    const match = RELEASED_RESOURCE_RE.exec(inside);
    if (match === null) return null;
    const name = match[1]!;
    const revision = Number.parseInt(match[2]!, 10);
    const resourceRel = match[3]!;
    const publishedRevisions = pageEntry.revisions ?? [];
    if (!publishedRevisions.includes(name)) return null;
    const revNames = yield* holder.source.revisionNames;
    if (revNames.get(revision) !== `${name}.html`) return null;

    const artifact = yield* holder.source.executingFor(revision);
    const root = `${pageEntry.assets}/revisions/${name}`;
    const resource = deliveredResource(
      artifact,
      `/${resourceRel}`,
      deliveryAddress(pageRoot, root),
    );
    if (resource === undefined) return null;
    return resourceResponse(resource, {
      "Leaf-Layer": artifact.layerIdentity,
      "Cache-Control": "public, max-age=31536000, immutable",
      "Access-Control-Allow-Origin": "*",
      "Access-Control-Expose-Headers": "*",
    });
  });

  const handleAgentPost = Effect.fnUntraced(function* (
    pageDir: string,
    inside: string,
    request: HttpServerRequest.HttpServerRequest,
  ): Effect.fn.Return<HttpServerResponse.HttpServerResponse | null, unknown> {
    if (inside === AGENT_PREWARM_PATH) {
      const startedMs = yield* Clock.currentTimeMillis;
      const layerRec = yield* provideServices(readLayerRecord(pageDir));
      if (layerRec !== null) {
        const packages = yield* provideServices(readLayerPackages(layerRec, pageDir));
        yield* provideServices(composeLayerFiles(packages));
        yield* runtime.layerMetadata(pageDir, layerRec.packages);
      }
      yield* logAgent("layer_prewarm_completed", {
        durationMs: yield* elapsedMs(startedMs),
      });
      return HttpServerResponse.empty({
        status: 204,
        headers: { "Content-Type": "application/json" },
      });
    }

    if (inside === AGENT_START_PATH) {
      if (agentHarness === null) {
        return yield* new RefusedError({ reason: "hosted agent harness is unavailable" });
      }
      const bodyRes = yield* readJsonPost(request);
      if (Result.isFailure(bodyRes)) return bodyRes.failure;
      const decoded = Schema.decodeUnknownResult(AgentStartPayloadSchema)(
        bodyRes.success,
      );
      if (Result.isFailure(decoded)) {
        return yield* jsonError("invalid agent start payload", 400);
      }
      const threadId = yield* agentHarness.attach(pageDir, decoded.success.event);
      if (threadId === null) {
        return jsonOk({ status: "settled" });
      }
      return jsonOk({ status: "started", thread: threadId });
    }

    if (inside === AGENT_FAIL_PATH) {
      if (agentHarness === null) {
        return yield* new RefusedError({ reason: "hosted agent harness is unavailable" });
      }
      const bodyRes = yield* readJsonPost(request);
      if (Result.isFailure(bodyRes)) return bodyRes.failure;
      const decoded = Schema.decodeUnknownResult(AgentFailPayloadSchema)(
        bodyRes.success,
      );
      if (Result.isFailure(decoded)) {
        return yield* jsonError("invalid agent failure payload", 400);
      }
      const res = yield* agentHarness
        .failureAnswer(pageDir, decoded.success.event, decoded.success.failure)
        .pipe(Effect.result);
      if (res._tag === "Failure") {
        if (res.failure instanceof RefusedError) {
          return yield* jsonError(res.failure.reason, 400);
        }
        return yield* Effect.fail(res.failure);
      }
      if (res.success === null) {
        return jsonOk({ status: "settled" });
      }
      return jsonOk({ status: "appended", event: res.success.id });
    }

    return null;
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
  }): Effect.fn.Return<HttpServerResponse.HttpServerResponse> {
    let out = params.response;
    if (out.headers["cache-control"] === undefined) {
      out = HttpServerResponse.setHeader(out, "Cache-Control", CACHE_CONTROL);
    }
    out = HttpServerResponse.setHeader(out, "X-Content-Type-Options", "nosniff");

    const carryDelivery =
      params.isReleasedAsset ||
      shouldCarryDeliveryHeaders(params.decodedInside) ||
      out.status >= 500;
    if (carryDelivery) {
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
        "Leaf-Session": "active",
        "Leaf-Release": manifest.release,
        "Leaf-Server": serverId,
        ...(layerHeader !== undefined ? { "Leaf-Layer": layerHeader } : {}),
      });
    }

    if (params.isSample) {
      out = HttpServerResponse.setHeaders(out, sampleCorsHeaders(params.request.headers));
      if (out.headers["content-security-policy"] === undefined) {
        out = HttpServerResponse.setHeader(
          out,
          "Content-Security-Policy",
          SAMPLE_POLICY,
        );
      }
    }

    if (params.method === "HEAD") {
      out = HttpServerResponse.empty({
        status: out.status,
        headers: out.headers,
        cookies: out.cookies,
      });
    } else {
      out = stampBodyDigest(out, params.method);
    }

    const housekeeping =
      params.isReleasedAsset || isHousekeepingRoute(params.method, params.decodedInside);
    if (
      params.holder !== undefined &&
      !params.isSample &&
      !(housekeeping && out.status < 400)
    ) {
      const durationMs = Math.max(
        0,
        (yield* Clock.currentTimeMillis) - params.startedMs,
      );
      const findingCodes =
        params.method === "POST" && params.decodedInside === "/api/event"
          ? extractEventFindingCodes(out)
          : undefined;
      yield* provideServices(
        appendObservations(params.holder.pageDir, [
          {
            source: "server",
            type: "request",
            method: params.method,
            path: params.decodedInside,
            status: out.status,
            ...(findingCodes !== undefined ? { findingCodes } : {}),
            durationMs,
          },
        ]),
      ).pipe(Effect.ignore);
    }

    return out;
  });

  const app: Effect.Effect<
    HttpServerResponse.HttpServerResponse,
    never,
    HttpServerRequest.HttpServerRequest | HttpPlatform.HttpPlatform
  > = Effect.gen(function* () {
    const request = yield* HttpServerRequest.HttpServerRequest;
    const startedMs = yield* Clock.currentTimeMillis;
    const effective = resolveEffectiveOrigin(request, fallbackHost);
    const rawUrl = new URL(request.url, `${effective.scheme}://${effective.host}`);
    const method = request.method;
    const rawPathname = rawUrl.pathname;

    if (method === "GET" && rawPathname === "/health") {
      return yield* finalizeResponse({
        response: HttpServerResponse.text("ok\n", {
          status: 200,
          contentType: "text/plain; charset=utf-8",
        }),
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

    let boundHolder: BoundPageHolder | undefined;

    const catchRouteCause = (
      cause: Cause.Cause<unknown>,
    ): Effect.Effect<HttpServerResponse.HttpServerResponse> => {
      if (Cause.hasInterruptsOnly(cause)) {
        return Effect.interrupt;
      }
      const error = Cause.squash(cause);
      return recordFault(error).pipe(
        Effect.flatMap(() => jsonError(formatBrowserFault(error), 500)),
      );
    };

    const handled = yield* Effect.gen(function* () {
      const holder = yield* bindPage(pageDir);
      boundHolder = holder;

      if (released !== null) {
        const asset = yield* serveReleasedResource(
          holder,
          pageEntry,
          pageRoot,
          decodedInside,
          method,
        );
        return asset ?? (yield* notFound);
      }

      const executeRoute = (): Effect.Effect<
        HttpServerResponse.HttpServerResponse,
        unknown
      > =>
        Effect.gen(function* () {
          if (method === "POST" && decodedInside.startsWith("/_leaf/agent/")) {
            const agentRes = yield* handleAgentPost(pageDir, decodedInside, request);
            if (agentRes !== null) return agentRes;
          }

          const dispatch: PageRequestContext["dispatch"] = (routeCtx, routeReq) =>
            Effect.gen(function* () {
              const routePath = safeUnquote(routeReq.url.split("?", 1)[0] ?? "/");
              const response = yield* routerEffect.pipe(
                Effect.scoped,
                Effect.provideService(PageRequest, routeCtx),
                Effect.provideService(HttpServerRequest.HttpServerRequest, routeReq),
                Effect.provideContext(serviceContext),
              );
              if (
                !routePath.startsWith("/revisions/") &&
                shouldCarryDeliveryHeaders(routePath) &&
                response.headers["leaf-layer"] === undefined
              ) {
                const layerIdentity = yield* resolveNamedLayer(
                  routeCtx.source,
                  routeCtx.requestUrl.searchParams,
                  routeReq.headers,
                );
                if (layerIdentity !== undefined) {
                  return HttpServerResponse.setHeader(
                    response,
                    "Leaf-Layer",
                    layerIdentity,
                  );
                }
              }
              return response;
            }).pipe(
              Effect.catchReason("HttpServerError", "RouteNotFound", () => {
                const closeConn =
                  routeReq.method === "POST" &&
                  (routeReq.headers["content-length"] !== undefined ||
                    routeReq.headers["transfer-encoding"] !== undefined);
                return closeConn ? jsonError("not found", 404, true) : notFound;
              }),
              Effect.catchCause(catchRouteCause),
            );

          const extraDeliveryHeaders = {
            "Leaf-Session": "active",
            "Leaf-Release": manifest.release,
          } as const;

          const ctx: PageRequestContext = {
            source: holder.source,
            ownerSource: holder.source,
            liveSamples: holder.liveSamples,
            mode: "publication",
            pageRoot,
            ownerRoot: pageRoot,
            pageScope: holder.pageScope,
            isSample: false,
            keyed: true,
            release: manifest.release,
            requestUrl: rawUrl,
            runtime,
            serverId,
            token: "",
            shutdownSignal,
            onAdmitted: undefined,
            extraHead: siteMetadata(pageRoot, pageEntry),
            extraDeliveryHeaders,
            documentAssetRoot: (rev) =>
              publishedRevisionRoot(holder.source, pageEntry, rev),
            sampleAssetRoot: (rev) =>
              publishedRevisionRoot(holder.source, pageEntry, rev),
            onFault: recordFault,
            dispatch,
          };

          const routedRequest = request.modify({
            url: `${encodedInside}${rawUrl.search}`,
          });
          return yield* dispatch(ctx, routedRequest);
        });

      if (publications === null) {
        return yield* executeRoute();
      }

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

  yield* Scope.addFinalizer(
    scope,
    Deferred.succeed(shutdownSignal, undefined).pipe(Effect.ignore),
  );

  return {
    app,
    release: manifest.release,
    shutdown: Deferred.succeed(shutdownSignal, undefined).pipe(Effect.asVoid),
  };
});

export interface StartWebsiteServerOptions extends MakeWebsiteHttpAppOptions {
  readonly host?: string | undefined;
  readonly port?: number | undefined;
}

export interface WebsiteServerHandle {
  readonly host: string;
  readonly port: number;
  readonly origin: string;
  readonly release: string;
  readonly shutdown: Effect.Effect<void>;
}

/**
 * Bind and serve the hosted website HTTP adapter on `host:port` inside the
 * caller's `Scope`.
 */
export const startWebsiteServer = Effect.fn("http.startWebsiteServer")(function* (
  options: StartWebsiteServerOptions,
): Effect.fn.Return<
  WebsiteServerHandle,
  RefusedError | HttpServerError.ServeError | PlatformError.PlatformError,
  Scope.Scope | WebsiteRouteServices
> {
  const host = options.host ?? "0.0.0.0";
  const requestedPort = options.port ?? 0;

  const server = yield* BunHttpServer.make({ hostname: host, port: requestedPort }).pipe(
    Effect.catchDefect((cause) =>
      Effect.fail(new HttpServerError.ServeError({ cause })),
    ),
  );
  const port = server.address._tag === "UnixPathAddress" ? 0 : server.address.port;
  const advertisedHost = host === "0.0.0.0" ? "127.0.0.1" : host;

  const built = yield* makeWebsiteHttpApp({
    ...options,
    fallbackHost: options.fallbackHost ?? `${advertisedHost}:${port}`,
  });

  yield* server.serve(built.app).pipe(Effect.provide(BunHttpPlatform.layer));

  return {
    host,
    port,
    origin: `http://${advertisedHost}:${port}`,
    release: built.release,
    shutdown: built.shutdown,
  };
});
