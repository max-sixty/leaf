/**
 * Leaf's ONE live, preview, and publication Effect v4 `PageServer`.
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
  HttpRouter,
  HttpServerError,
  HttpServerRequest,
  HttpServerResponse,
} from "effect/http";
import type { ServedReading } from "../../browser/types/contract";
import { FileLock } from "../platform/file-lock";
import { RefusedError } from "../platform/refusals";
import { appendObservations } from "../records/observations";
import { readLayerPackages, readLayerRecord } from "../source/layer";
import { RevisionCache } from "../source/revisions";
import { decodeUtf8Strict, safeUnquote } from "../source/urls";
import { canonicalPath } from "../storage/files";
import { StateHome } from "../storage/state-home";
import {
  PageRequest,
  type PageRequestContext,
  type PageServerMode,
  errorMessage,
  jsonError,
  notFound,
  requestedViewRevision,
} from "./context";
import { CACHE_CONTROL } from "./delivery";
import { pageScope as computePageScope } from "./lifetime";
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
import { PageRoutesLayer } from "./routes";
import { ServingRuntime, type ServingRuntimeService } from "./runtime";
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

const isCompressible = (contentType: string): boolean => {
  const mime = contentType.split(";", 1)[0]!.trim().toLowerCase();
  if (mime === "text/event-stream") return false;
  return (
    mime.startsWith("text/") ||
    mime === "application/json" ||
    mime === "application/javascript" ||
    mime === "application/xml" ||
    mime === "image/svg+xml" ||
    mime === "application/wasm" ||
    mime.endsWith("+json") ||
    mime.endsWith("+xml")
  );
};

const compressNonLoopback = HttpMiddleware.compression({
  algorithms: ["gzip"],
  minSize: 512,
  levels: { gzip: 6 },
  compressible: isCompressible,
});

/** Whether a `< 400` response on `(method, path)` is housekeeping omitted from request observations. */
export const isHousekeepingRoute = (method: string, path: string): boolean => {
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

export const extractEventFindingCodes = (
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

export const resolveNamedLayer = Effect.fnUntraced(function* (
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

const isAfNoSupport = (error: HttpServerError.ServeError): boolean => {
  const cause = error.cause;
  return (
    Predicate.isObject(cause) &&
    (cause["code"] === "EAFNOSUPPORT" ||
      String(cause["message"] ?? "").includes("EAFNOSUPPORT"))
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
  (routeCtx, routeReq) =>
    Effect.gen(function* () {
      const routePath = safeUnquote(routeReq.url.split("?", 1)[0] ?? "/");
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
        : Effect.catch((error) => jsonError(errorMessage(error), 500)),
    );

export const bindBunServer = (hostname: string, port: number) =>
  BunHttpServer.make({ hostname, port }).pipe(
    Effect.catchDefect((cause) =>
      Effect.fail(new HttpServerError.ServeError({ cause })),
    ),
  );

const pageMiddleware =
  (options: {
    readonly source: PageSource;
    readonly mode: PageServerMode;
    readonly liveSamples: SampleRegistry;
    readonly runtime: ServingRuntimeService;
    readonly token: string;
    readonly serverId: string;
    readonly basePageRoot: string;
    readonly pageScope: string;
    readonly release: string | null;
    readonly fallbackHost: string;
    readonly shutdownSignal: Deferred.Deferred<void>;
    readonly onAdmitted: Effect.Effect<void> | undefined;
    readonly routeContext: Context.Context<PageRouteServices>;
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

      const strippedPrefix =
        effective.forwardedPrefix.length > 0 &&
        rawUrl.pathname.startsWith(effective.forwardedPrefix)
          ? rawUrl.pathname.slice(effective.forwardedPrefix.length) || "/"
          : rawUrl.pathname;
      const encodedPagePath = strippedPrefix.replace(PAGE_ROOT_PREFIX_RE, "") || "/";
      const decodedPagePath = safeUnquote(encodedPagePath);
      const method = request.method;
      const opensTab =
        (method === "GET" || method === "HEAD") &&
        (request.headers["accept"] ?? "").includes("text/html");
      const isSample = SAMPLE_ROUTE_RE.test(encodedPagePath);

      const requiresKey =
        !isSample && !(options.mode === "publication" && options.token === "");
      let authorized = true;
      let setCookie = false;
      let typed = false;
      let keyed = false;
      let redirectTo: string | undefined;

      if (requiresKey) {
        const addressed = `${rawUrl.pathname}/`.startsWith(`${effectivePageRoot}/`);
        const sentByPage = (request.headers["referer"] ?? "").includes(
          `${effectivePageRoot}/`,
        );
        const baseCookie = keyCookieName(options.token);
        let countedCookie: string | null = baseCookie;
        if (opensTab && !addressed && !sentByPage) {
          const namesNoPage = encodedPagePath === strippedPrefix;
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
              ...(options.release === null
                ? { "Leaf-Runtime": options.runtime.identity }
                : {}),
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

          if (
            options.source.writable &&
            !isSample &&
            !(housekeeping && out.status < 400)
          ) {
            const durationMs = Math.max(
              0,
              (yield* Clock.currentTimeMillis) - startedMs,
            );
            const findingCodes =
              method === "POST" && decodedPagePath === "/api/event"
                ? extractEventFindingCodes(out)
                : undefined;
            yield* appendObservations(options.source.pageDir, [
              {
                source: "server",
                type: "request",
                method,
                path: decodedPagePath,
                status: out.status,
                ...(findingCodes !== undefined ? { findingCodes } : {}),
                durationMs,
              },
            ]).pipe(Effect.provideContext(options.routeContext), Effect.ignore);
          }

          return out;
        }),
      );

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
          options.release === null &&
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
          release: options.release,
          requestUrl: rawUrl,
          runtime: options.runtime,
          serverId: options.serverId,
          token: options.token,
          shutdownSignal: options.shutdownSignal,
          onAdmitted: options.onAdmitted,
          dispatch,
        };

        return yield* dispatch(ctx, routedRequest);
      });

      if (options.release === null && !effective.peerIsLoopback) {
        return yield* compressNonLoopback(produceResponse);
      }
      return yield* produceResponse;
    });

// --- Public PageServer API ---

export interface StartPageServerOptions {
  readonly mode?: PageServerMode | undefined;
  readonly pageDir?: string | undefined;
  readonly snapshot?: SnapshotSourceInput | undefined;
  readonly host?: string | undefined;
  readonly bindHost?: string | undefined;
  readonly port?: number | undefined;
  readonly token?: string | undefined;
  readonly serverId?: string | undefined;
  readonly release?: string | undefined;
  readonly preview?: PreviewRecord | undefined;
  readonly publication?: ServedReading["publication"] | undefined;
  readonly onAdmitted?: Effect.Effect<void> | undefined;
}

export interface PageServerHandle {
  readonly mode: PageServerMode;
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

/**
 * Start Leaf's ONE Effect-scoped `PageServer` in `"live"`, `"preview"`, or
 * `"publication"` mode.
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
  const fullContext = yield* Effect.context<
    SourceServices | PageRouteServices | Scope.Scope
  >();
  const sourceContext = Context.omit(Scope.Scope)(fullContext);
  const routeContext = Context.omit(Scope.Scope)(fullContext);

  const mode: PageServerMode =
    options.mode ??
    (options.publication !== undefined
      ? "publication"
      : options.snapshot !== undefined
        ? "preview"
        : "live");

  let source: PageSource;
  let canonicalDir: string;

  if (
    mode === "preview" ||
    (mode === "publication" && options.snapshot !== undefined)
  ) {
    if (options.snapshot === undefined) {
      return yield* new RefusedError({
        reason: `${mode} mode requires a snapshot`,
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
        reason: `${mode} mode requires a pageDir`,
      });
    }
    canonicalDir = yield* canonicalPath(options.pageDir);
    const layerRec = yield* readLayerRecord(canonicalDir);
    if (layerRec === null) {
      return yield* new RefusedError({
        reason: `no layer.json in ${canonicalDir}; run \`leaf page init\` first`,
      });
    }
    yield* readLayerPackages(layerRec, canonicalDir);
    source = yield* makeLivePageSource(canonicalDir, {
      preview: options.preview,
      publication: options.publication,
      release: options.release,
    });
  }

  const token = options.token ?? (mode === "publication" ? "" : randomHex(16));
  const serverId = options.serverId ?? randomHex(16);
  const requestedBindHost = options.bindHost ?? options.host ?? "127.0.0.1";
  const advertisedHost = options.host ?? requestedBindHost;
  const requestedPort = options.port ?? 0;
  const rootPath =
    mode === "publication" && token === "" ? "" : computePageRoot(canonicalDir, token);
  const scopeName = computePageScope(canonicalDir);

  const shutdownSignal = yield* Deferred.make<void>();
  const liveSamples = yield* makeSampleRegistry((childDir) =>
    makeLivePageSource(childDir, { producer: source.producer }).pipe(
      Effect.provideContext(sourceContext),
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

  const routerEffect = yield* HttpRouter.toHttpEffect(PageRoutesLayer);
  const httpApp = pageMiddleware({
    source,
    mode,
    liveSamples,
    runtime,
    token,
    serverId,
    basePageRoot: rootPath,
    pageScope: scopeName,
    release: options.release ?? null,
    fallbackHost: `${advertisedHost}:${port}`,
    shutdownSignal,
    onAdmitted: options.onAdmitted,
    routeContext,
  })(routerEffect);

  yield* server.serve(httpApp).pipe(Effect.provide(BunHttpPlatform.layer));
  // Register shutdown signal AFTER BunHttpServer so LIFO finalization ends
  // open SSE streams with a clean EOF before sockets close.
  yield* Scope.addFinalizer(
    scope,
    Deferred.succeed(shutdownSignal, undefined).pipe(Effect.ignore),
  );

  const url =
    token.length > 0 ? `${origin}${rootPath}/?t=${token}` : `${origin}${rootPath}/`;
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
