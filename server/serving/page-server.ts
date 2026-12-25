/**
 * Leaf's ONE live and preview Effect v4 `PageServer`.
 *
 * Mounts `PageRoutesLayer` (`routes.ts`), document/asset delivery (`assets.ts`),
 * and SSE news streaming (`sse.ts`) behind one immutable `HttpMiddleware` +
 * `HttpEffect.appendPreResponseHandler` shell on `BunHttpServer`.
 */
import { BunHttpPlatform, BunHttpServer } from "@effect/platform-bun";
import {
  Cause,
  Clock,
  Context,
  Deferred,
  Duration,
  Effect,
  FileSystem,
  Path,
  type PlatformError,
  Predicate,
  Result,
  Scope,
} from "effect";
import {
  type Headers,
  HttpEffect,
  HttpMiddleware,
  type HttpPlatform,
  HttpServerError,
  HttpServerRequest,
  HttpServerResponse,
} from "effect/http";
import { FileLock } from "../platform/file-lock";
import { RefusedError } from "../platform/refusals";
import { readEvents } from "../records/events";
import { appendObservations } from "../records/observations";
import {
  orLayerUnavailable,
  readLayerPackages,
  readLayerRecord,
} from "../source/layer";
import { checkLayer } from "../source/layer-sheets";
import { RevisionCache, latestRevision, revisionEvents } from "../source/revisions";
import { decodeUtf8Strict, safeUnquote } from "../source/urls";
import { canonicalPath } from "../storage/files";
import { StateHome } from "../storage/state-home";
import {
  PageRequest,
  type PageRequestContext,
  browserFault,
  jsonError,
  notFound,
  requestedViewRevision,
} from "./context";
import { CACHE_CONTROL } from "./delivery";
import { noteServerFault, pageScope as computePageScope } from "./lifetime";
import {
  PageServices,
  type PreviewRecord,
  pageOrigin,
  pageRoot as computePageRoot,
} from "./service-record";
import {
  type PageSource,
  type PageSourceError,
  type SnapshotSourceInput,
  makeLivePageSource,
  makeSnapshotPageSource,
} from "./page-source";
import { Inference } from "../agents/inference/index";
import { Presence } from "../agents/presence";
import { randomHex } from "../platform/util";
import { PageRoutesLayer, exactRouter } from "./routes";
import {
  ServingRuntime,
  type ServingResource,
  type ServingRuntimeService,
} from "./runtime";
import { type SampleRegistry, makeSampleRegistry } from "./samples";
import {
  ANOTHER_PAGE_MESSAGE,
  KEY_COOKIE_MAX_AGE_SECONDS,
  NO_KEY_MESSAGE,
  SAMPLE_POLICY,
  STRICT_COOKIE_SUFFIX,
  checkKeyAuthorization,
  keyCookieName,
  keyCookieSpecs,
  noKeyHtml,
  resolveEffectiveOrigin,
  sampleCorsHeaders,
  shouldCarryDeliveryHeaders,
} from "./security";
import { WakeNotifier } from "./services";

const PAGE_ROOT_PREFIX_RE = /^\/[0-9a-f]{16}(?=\/|$)/;
const SAMPLE_ROUTE_RE = /^\/api\/samples\/([a-f0-9]{32}(?:~[a-f0-9]{64})?)(\/.*)?$/;
const SAMPLE_ROOTS_RE = /^(?:\/api\/samples\/[a-f0-9]{32}(?:~[a-f0-9]{64})?(?=\/|$))+/;
const BESIDE_ROUTE_RE = /^\/api\/files\/[^/]+\/beside$/;

export type PageRouteServices =
  | FileSystem.FileSystem
  | Path.Path
  | FileLock
  | PageServices
  | RevisionCache
  | Inference
  | WakeNotifier;

type SourceServices =
  | FileSystem.FileSystem
  | Path.Path
  | FileLock
  | StateHome
  | PageServices
  | ServingRuntime
  | RevisionCache
  | Presence;

export type PageRouterEffect = Effect.Effect<
  HttpServerResponse.HttpServerResponse,
  HttpServerError.HttpServerError | PageSourceError,
  PageRequest | HttpServerRequest.HttpServerRequest | Scope.Scope | PageRouteServices
>;

const compressNonLoopback = HttpMiddleware.compression({
  algorithms: ["gzip"],
  minSize: 512,
  levels: { gzip: 6 },
});

/** Whether a `< 400` response on `(method, path)` is housekeeping omitted from request observations. */
export const isHousekeepingRoute = (method: string, address: string): boolean => {
  const path = address.replace(SAMPLE_ROOTS_RE, "") || "/";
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

export const resolveNamedLayer = Effect.fnUntraced(function* (
  source: PageSource,
  searchParams: URLSearchParams,
  headers: Headers.Headers,
): Effect.fn.Return<string | undefined> {
  const requested = requestedViewRevision(searchParams, headers);
  const events = yield* source.events.pipe(Effect.orElseSucceed(() => [] as const));
  let revision: number | null = null;
  if (Result.isSuccess(requested)) {
    if (
      requested.success !== undefined &&
      revisionEvents(events).has(requested.success)
    ) {
      revision = requested.success;
    } else {
      revision = latestRevision(events);
    }
  }
  const info = yield* source
    .layerFor(revision, events)
    .pipe(Effect.orElseSucceed(() => undefined));
  return info?.identity;
});

const isAfNoSupport = (error: HttpServerError.ServeError): boolean => {
  const cause = error.cause;
  return (
    Predicate.isObject(cause) &&
    (cause["code"] === "EAFNOSUPPORT" ||
      String(cause["message"] ?? "").includes("EAFNOSUPPORT"))
  );
};

interface FaultedRequest {
  readonly pageDir: string;
  readonly writable: boolean;
  readonly method: string;
  readonly path: string;
  readonly routeContext: Context.Context<PageRouteServices>;
}

const recordRequestFault = (
  error: unknown,
  info: FaultedRequest,
): Effect.Effect<void> =>
  Effect.logError(error).pipe(
    Effect.andThen(
      info.writable
        ? noteServerFault(info.pageDir, "server_fault", error, null, {
            method: info.method,
            path: info.path,
          }).pipe(Effect.provideContext(info.routeContext), Effect.asVoid)
        : Effect.void,
    ),
  );

const handleServerCause = (
  cause: Cause.Cause<unknown>,
  info: FaultedRequest,
): Effect.Effect<HttpServerResponse.HttpServerResponse> => {
  if (Cause.hasInterruptsOnly(cause)) return Effect.interrupt;
  const error = Cause.squash(cause);
  return recordRequestFault(error, info).pipe(
    Effect.andThen(jsonError(browserFault(error, info.pageDir), 500)),
  );
};

/**
 * Shared `PageRoutesLayer` route dispatcher stamping `Leaf-Layer` when absent
 * and mapping `RouteNotFound` / faults cleanly.
 */
export const makePageRouteDispatcher =
  (
    app: PageRouterEffect,
    routeContext: Context.Context<PageRouteServices>,
    onCause?: (
      cause: Cause.Cause<unknown>,
    ) => Effect.Effect<HttpServerResponse.HttpServerResponse>,
  ): PageRequestContext["dispatch"] =>
  (routeCtx, routeReq) => {
    const routePath = safeUnquote(routeReq.url.split("?", 1)[0] ?? "/");
    return Effect.gen(function* () {
      const response = yield* app.pipe(
        Effect.scoped,
        Effect.provideService(PageRequest, routeCtx),
        Effect.provideService(HttpServerRequest.HttpServerRequest, routeReq),
        Effect.provideContext(routeContext),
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
          return HttpServerResponse.setHeader(response, "Leaf-Layer", layerIdentity);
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
      onCause !== undefined
        ? Effect.catchCause(onCause)
        : Effect.catchCause((cause) =>
            handleServerCause(cause, {
              pageDir: routeCtx.source.pageDir,
              writable: routeCtx.source.writable,
              method: routeReq.method,
              path: routePath,
              routeContext,
            }),
          ),
    );
  };

export const bindBunServer = (hostname: string, port: number) =>
  BunHttpServer.make({
    hostname,
    port,
    // Bun would refuse a body past 128 MiB without a word; `readBoundedBody` says why.
    maxRequestBodySize: Number.MAX_SAFE_INTEGER,
    // A request its sender never finished holds the page's address until this ends.
    gracefulShutdownTimeout: "2 seconds",
  }).pipe(
    Effect.catchDefect((cause) =>
      Effect.fail(new HttpServerError.ServeError({ cause })),
    ),
  );

type LocalPageServerMode = "live" | "preview";

const pageMiddleware =
  (options: {
    readonly source: PageSource;
    readonly mode: LocalPageServerMode;
    readonly liveSamples: SampleRegistry;
    readonly runtime: ServingRuntimeService;
    readonly token: string;
    readonly serverId: string;
    readonly basePageRoot: string;
    readonly pageScope: string;
    readonly fallbackHost: string;
    readonly shutdownSignal: Deferred.Deferred<void>;
    readonly routeContext: Context.Context<PageRouteServices>;
    readonly extraHead?: string | undefined;
    readonly extraResources?: ReadonlyMap<string, ServingResource> | undefined;
  }) =>
  (
    app: PageRouterEffect,
  ): Effect.Effect<
    HttpServerResponse.HttpServerResponse,
    never,
    HttpServerRequest.HttpServerRequest | HttpPlatform.HttpPlatform
  > =>
    Effect.gen(function* () {
      const request = yield* HttpServerRequest.HttpServerRequest;
      const startedMs = yield* Clock.currentTimeMillis;
      const effective = resolveEffectiveOrigin(request, options.fallbackHost);

      const rawUrl = new URL(request.url, `${effective.scheme}://${effective.host}`);
      const effectivePageRoot =
        effective.forwardedPrefix.length > 0
          ? `${effective.forwardedPrefix}${options.basePageRoot}`
          : options.basePageRoot;

      const encodedPagePath = rawUrl.pathname.replace(PAGE_ROOT_PREFIX_RE, "") || "/";
      const decodedPagePath = safeUnquote(encodedPagePath);
      const method = request.method;
      const opensTab =
        (method === "GET" || method === "HEAD") &&
        (request.headers["accept"] ?? "").includes("text/html");
      const isSample = SAMPLE_ROUTE_RE.test(encodedPagePath);

      const requiresKey = !isSample;
      let authorized = true;
      let setCookie = false;
      let typed = false;
      let keyed = false;
      let redirectTo: string | undefined;

      if (requiresKey) {
        const addressed = `${rawUrl.pathname}/`.startsWith(`${options.basePageRoot}/`);
        const sentByPage = (request.headers["referer"] ?? "").includes(
          `${options.basePageRoot}/`,
        );
        const baseCookie = keyCookieName(options.token);
        let countedCookie: string | null = baseCookie;
        if (opensTab && !addressed && !sentByPage) {
          const namesNoPage = encodedPagePath === rawUrl.pathname;
          const byUser = (request.headers["sec-fetch-site"] ?? "none") === "none";
          countedCookie =
            namesNoPage && byUser ? `${baseCookie}${STRICT_COOKIE_SUFFIX}` : null;
        }

        const queryToken = rawUrl.searchParams.get("t") ?? "";
        const auth = checkKeyAuthorization(
          options.token,
          queryToken,
          request.cookies,
          countedCookie,
        );
        authorized = auth.authorized;
        if (authorized) {
          typed = !auth.setCookie && countedCookie !== baseCookie;
          setCookie = auth.setCookie || (method === "GET" && decodedPagePath === "/");
          keyed = true;
          if (opensTab && sentByPage && !addressed) {
            redirectTo = `${effectivePageRoot}${encodedPagePath}${rawUrl.search}`;
          }
        }
      }

      const carryDelivery = shouldCarryDeliveryHeaders(decodedPagePath);
      const housekeeping = isHousekeepingRoute(method, decodedPagePath);
      let eventFindingCodes: ReadonlyArray<string> | undefined;

      // Register response finalization BEFORE `compressNonLoopback` so FIFO
      // pre-response hooks stamp headers, cookies, HEAD stripping, and request
      // observations ahead of gzip body compression.
      yield* HttpEffect.appendPreResponseHandler((_req, response) =>
        Effect.gen(function* () {
          let out = response;
          if (out.headers["cache-control"] === undefined) {
            out = HttpServerResponse.setHeader(out, "Cache-Control", CACHE_CONTROL);
          }
          out = HttpServerResponse.setHeader(out, "X-Content-Type-Options", "nosniff");
          if (carryDelivery) {
            out = HttpServerResponse.setHeaders(out, {
              "Leaf-Layer": out.headers["leaf-layer"] ?? "",
              "Leaf-Server": options.serverId,
              "Leaf-Runtime": options.runtime.identity,
            });
          }
          if (setCookie) {
            for (const spec of keyCookieSpecs(
              options.token,
              request.headers,
              effective.scheme,
            )) {
              out = HttpServerResponse.setCookieUnsafe(out, spec.name, spec.value, {
                path: "/",
                maxAge: Duration.seconds(KEY_COOKIE_MAX_AGE_SECONDS),
                httpOnly: true,
                sameSite: spec.sameSite,
                secure: spec.secure,
                partitioned: spec.partitioned,
              });
            }
          }
          if (typed && out.headers["content-security-policy"] === undefined) {
            out = HttpServerResponse.setHeader(
              out,
              "Content-Security-Policy",
              "frame-ancestors 'none'",
            );
          }
          if (isSample) {
            out = HttpServerResponse.setHeaders(
              out,
              sampleCorsHeaders(request.headers),
            );
            if (out.headers["content-security-policy"] === undefined) {
              out = HttpServerResponse.setHeader(
                out,
                "Content-Security-Policy",
                SAMPLE_POLICY,
              );
            }
          }
          if (method === "HEAD") {
            out = HttpServerResponse.empty({
              status: out.status,
              headers: out.headers,
              cookies: out.cookies,
            });
          }

          if (options.source.writable && !(housekeeping && out.status < 400)) {
            const durationMs = Math.max(
              0,
              (yield* Clock.currentTimeMillis) - startedMs,
            );
            yield* appendObservations(options.source.pageDir, [
              {
                source: "server",
                type: "request",
                method,
                path: decodedPagePath,
                status: out.status,
                ...(eventFindingCodes !== undefined
                  ? { findingCodes: eventFindingCodes }
                  : {}),
                durationMs,
              },
            ]).pipe(Effect.provideContext(options.routeContext), Effect.ignore);
          }

          return out;
        }),
      );

      const faulted: FaultedRequest = {
        pageDir: options.source.pageDir,
        writable: options.source.writable,
        method,
        path: decodedPagePath,
        routeContext: options.routeContext,
      };
      const produceResponse = Effect.gen(function* () {
        if (!authorized) {
          const closeConn = method === "POST";
          if (opensTab && !decodedPagePath.startsWith("/api/")) {
            const pageServices = yield* PageServices.use(Effect.succeed).pipe(
              Effect.provideContext(options.routeContext),
            );
            const service = yield* pageServices
              .readService(options.source.pageDir)
              .pipe(Effect.orElseSucceed(() => undefined));
            const iconRes = options.runtime.source.get("/runtime/lib/icon-paths.js");
            const iconText =
              iconRes !== undefined
                ? Result.getOrElse(decodeUtf8Strict(iconRes.data), () => "")
                : undefined;
            const html = noKeyHtml(
              service !== undefined && service.serverId === options.serverId
                ? {
                    linkCommand: pageServices.linkCommand(service.host, service.port),
                    iconPathsScript: iconText,
                  }
                : undefined,
            );
            return HttpServerResponse.text(html, {
              status: 401,
              contentType: "text/html; charset=utf-8",
            });
          }
          return yield* jsonError(NO_KEY_MESSAGE, 401, closeConn);
        }

        if (redirectTo !== undefined) {
          return HttpServerResponse.redirect(redirectTo, { status: 307 });
        }

        const namedScope = request.headers["leaf-page"];
        if (
          requiresKey &&
          namedScope !== undefined &&
          namedScope !== options.pageScope
        ) {
          return yield* jsonError(ANOTHER_PAGE_MESSAGE, 409, method === "POST");
        }

        if (
          method !== "GET" &&
          method !== "HEAD" &&
          method !== "OPTIONS" &&
          method !== "POST"
        ) {
          return yield* jsonError(`unsupported method ${method}`, 501, true);
        }

        if (
          (method === "GET" || method === "HEAD") &&
          options.extraResources !== undefined
        ) {
          const extra = options.extraResources.get(decodedPagePath);
          if (extra !== undefined) {
            const contentType =
              extra.mime === "application/javascript" || extra.mime.startsWith("text/")
                ? `${extra.mime}; charset=utf-8`
                : extra.mime;
            return HttpServerResponse.uint8Array(extra.data, {
              status: 200,
              contentType,
            });
          }
        }

        const dispatch = makePageRouteDispatcher(app, options.routeContext);

        const routedRequest = request.modify({
          url: `${encodedPagePath}${rawUrl.search}`,
        });
        const ctx: PageRequestContext = {
          source: options.source,
          ownerSource: options.source,
          liveSamples: options.liveSamples,
          mode: options.mode,
          pageRoot: effectivePageRoot,
          ownerRoot: effectivePageRoot,
          pageScope: options.pageScope,
          isSample: false,
          keyed,
          release: null,
          requestUrl: rawUrl,
          runtime: options.runtime,
          serverId: options.serverId,
          token: options.token,
          shutdownSignal: options.shutdownSignal,
          noteEventFindings: (codes) => {
            if (codes.length > 0) eventFindingCodes = codes;
          },
          ...(options.extraHead !== undefined ? { extraHead: options.extraHead } : {}),
          onFault: (error) => recordRequestFault(error, faulted),
          dispatch,
        };

        return yield* dispatch(ctx, routedRequest);
      }).pipe(Effect.catchCause((cause) => handleServerCause(cause, faulted)));

      if (!effective.peerIsLoopback) {
        return yield* compressNonLoopback(produceResponse);
      }
      return yield* produceResponse;
    });

// --- Public PageServer API ---

export interface StartPageServerOptions {
  readonly mode?: LocalPageServerMode | undefined;
  readonly pageDir?: string | undefined;
  readonly snapshot?: SnapshotSourceInput | undefined;
  readonly host?: string | undefined;
  readonly bindHost?: string | undefined;
  readonly port?: number | undefined;
  readonly token?: string | undefined;
  readonly serverId?: string | undefined;
  readonly preview?: PreviewRecord | undefined;
  readonly extraHead?: string | undefined;
  readonly extraResources?: ReadonlyMap<string, ServingResource> | undefined;
}

export interface PageServerHandle {
  readonly mode: LocalPageServerMode;
  readonly pageDir: string;
  readonly host: string;
  readonly bindHost: string;
  readonly port: number;
  readonly origin: string;
  readonly token: string;
  readonly serverId: string;
  readonly pageRoot: string;
  readonly pageScope: string;
  readonly url: string;
  readonly cookieName: string;
  readonly source: PageSource;
  readonly app: Effect.Effect<
    HttpServerResponse.HttpServerResponse,
    never,
    HttpServerRequest.HttpServerRequest | HttpPlatform.HttpPlatform
  >;
  readonly notifyChanged: Effect.Effect<void>;
  readonly shutdown: Effect.Effect<void>;
  readonly awaitShutdown: Effect.Effect<void>;
}

/** Refuse a page whose layer or log this Leaf can't serve, naming the repair. */
export const judgePage = Effect.fn("pageServer.judgePage")(function* (pageDir: string) {
  const record = yield* readLayerRecord(pageDir);
  if (record === null) {
    return yield* new RefusedError({
      reason: `no layer.json in ${pageDir}; run \`leaf page init\` first`,
    });
  }
  const packages = yield* readLayerPackages(record, pageDir);
  yield* checkLayer(packages, []).pipe(orLayerUnavailable);
  yield* readEvents(pageDir);
});

/**
 * Start Leaf's ONE Effect-scoped `PageServer` in `"live"` or `"preview"` mode.
 */
export const startPageServer = Effect.fn("pageServer.startPageServer")(function* (
  options: StartPageServerOptions,
): Effect.fn.Return<
  PageServerHandle,
  RefusedError | HttpServerError.ServeError | PlatformError.PlatformError,
  | Scope.Scope
  | ServingRuntime
  | RevisionCache
  | Presence
  | WakeNotifier
  | Inference
  | FileSystem.FileSystem
  | Path.Path
  | FileLock
  | StateHome
  | PageServices
> {
  const scope = yield* Scope.Scope;
  const runtime = yield* ServingRuntime;
  const services = Context.omit(Scope.Scope)(
    yield* Effect.context<SourceServices | PageRouteServices | Scope.Scope>(),
  );

  const mode: LocalPageServerMode =
    options.mode ?? (options.snapshot !== undefined ? "preview" : "live");

  let source: PageSource;
  let canonicalDir: string;

  if (mode === "preview") {
    if (options.snapshot === undefined) {
      return yield* new RefusedError({
        reason: "preview mode requires a snapshot",
      });
    }
    canonicalDir = yield* canonicalPath(options.snapshot.pageDir);
    source = makeSnapshotPageSource({
      ...options.snapshot,
      pageDir: canonicalDir,
    });
  } else {
    if (options.pageDir === undefined) {
      return yield* new RefusedError({
        reason: "live mode requires a pageDir",
      });
    }
    canonicalDir = yield* canonicalPath(options.pageDir);
    yield* judgePage(canonicalDir);
    source = yield* makeLivePageSource(canonicalDir, {
      preview: options.preview,
    });
  }

  const token = options.token ?? randomHex(16);
  const serverId = options.serverId ?? randomHex(16);
  const requestedBindHost = options.bindHost ?? options.host ?? "127.0.0.1";
  const advertisedHost = options.host ?? requestedBindHost;
  const requestedPort = options.port ?? 0;
  const rootPath = computePageRoot(canonicalDir, token);
  const scopeName = computePageScope(canonicalDir);

  const shutdownSignal = yield* Deferred.make<void>();
  const liveSamples = yield* makeSampleRegistry((childDir) =>
    makeLivePageSource(childDir, { producer: source.producer }).pipe(
      Effect.provideContext(services),
    ),
  );

  let bindHost = requestedBindHost;
  const server = yield* bindBunServer(requestedBindHost, requestedPort).pipe(
    Effect.catchIf(
      (err) => requestedBindHost === "::" && isAfNoSupport(err),
      () => {
        bindHost = "0.0.0.0";
        return bindBunServer("0.0.0.0", requestedPort);
      },
    ),
  );
  const port = server.address._tag === "UnixPathAddress" ? 0 : server.address.port;
  const origin = pageOrigin(advertisedHost, port);

  const routerEffect = yield* exactRouter(PageRoutesLayer);
  const httpApp = pageMiddleware({
    source,
    mode,
    liveSamples,
    runtime,
    token,
    serverId,
    basePageRoot: rootPath,
    pageScope: scopeName,
    fallbackHost: `${advertisedHost}:${port}`,
    shutdownSignal,
    routeContext: services,
    extraHead: options.extraHead,
    extraResources: options.extraResources,
  })(routerEffect);

  yield* server.serve(httpApp).pipe(Effect.provide(BunHttpPlatform.layer));
  // Register shutdown signal AFTER BunHttpServer so LIFO finalization ends
  // open SSE streams with a clean EOF before sockets close.
  yield* Scope.addFinalizer(
    scope,
    Deferred.succeed(shutdownSignal, undefined).pipe(Effect.ignore),
  );

  const url = `${origin}${rootPath}/?t=${token}`;
  return {
    mode,
    pageDir: canonicalDir,
    host: advertisedHost,
    bindHost,
    port,
    origin,
    token,
    serverId,
    pageRoot: rootPath,
    pageScope: scopeName,
    url,
    cookieName: keyCookieName(token),
    source,
    app: httpApp,
    notifyChanged: source.notifyChanged,
    shutdown: Deferred.succeed(shutdownSignal, undefined).pipe(Effect.asVoid),
    awaitShutdown: Deferred.await(shutdownSignal),
  };
});
