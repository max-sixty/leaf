/**
 * Leaf's ONE live and preview Effect v4 `PageServer`, plus the shared outer
 * `HttpMiddleware`, route dispatcher, fault mapping, and Bun server lifecycle
 * reused by the hosted website adapter (`worker/server/http.ts`) and
 * publication snapshots (`worker/server/storage.ts`).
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
  Layer,
  Option,
  Path,
  Predicate,
  Ref,
  Result,
  Scope,
  Tracer,
} from "effect";
import {
  Headers,
  type HttpClient,
  HttpEffect,
  HttpMiddleware,
  type HttpPlatform,
  HttpServerError,
  HttpServerRequest,
  HttpServerResponse,
} from "effect/http";
import type { Inference } from "../agents/inference/index";
import type { Presence } from "../agents/presence";
import type { FileLock } from "../platform/file-lock";
import { readShipped } from "../platform/shipped-js";
import { elapsedMs, randomHex } from "../platform/util";
import { readEvents } from "../records/events";
import { appendObservations } from "../records/observations";
import { requireLayerRecord } from "../source/layer";
import { SAMPLE_ROOTS_RE, SAMPLE_ROUTE_RE } from "../source/page-paths";
import {
  type RevisionCache,
  latestRevision,
  revisionEvents,
} from "../source/revisions";
import { decodeUtf8Strict, safeUnquote } from "../source/urls";
import { canonicalPath, pluginRoot } from "../storage/files";
import { type StateHome, sha256Hex } from "../storage/state-home";
import { resourceResponse } from "./assets";
import type { ConnectionHttpClient } from "./connections";
import {
  PageRequest,
  type PageRequestContext,
  browserFault,
  jsonError,
  notFound,
  requestedViewRevision,
} from "./context";
import { CACHE_CONTROL, SAMPLE_POLICY, sampleCorsHeaders } from "./http-policy";
import { noteServerFault, pageScope as computePageScope } from "./lifetime";
import {
  type PageSource,
  type PageSourceError,
  makeLivePageSource,
} from "./page-source";
import { PageRoutesLayer, exactRouter } from "./routes";
import { ServingRuntime, type ServingResource } from "./runtime";
import { makeSampleRegistry } from "./samples";
import {
  ANOTHER_PAGE_HTML,
  ANOTHER_PAGE_MESSAGE,
  KEY_COOKIE_MAX_AGE_SECONDS,
  MAX_BODY_SIZE,
  NO_KEY_MESSAGE,
  keyCookieName,
  keyCookieSpec,
  presentedKey,
  noKeyHtml,
  resolveEffectiveOrigin,
  shouldCarryDeliveryHeaders,
} from "./security";
import type { ServedReading } from "./served-state";
import {
  PageServices,
  type PreviewRecord,
  pageRoot as computePageRoot,
  pageOrigin,
} from "./service-record";
import type { WakeNotifier } from "./services";

const PAGE_ROOT_PREFIX_RE = /^\/[0-9a-f]{16}(?=\/|$)/;
const BESIDE_ROUTE_RE = /^\/api\/files\/[^/]+\/beside$/;
const SUPPORTED_PAGE_METHODS: ReadonlySet<string> = new Set([
  "GET",
  "HEAD",
  "OPTIONS",
  "POST",
]);

export type PageRouteServices =
  | FileSystem.FileSystem
  | Path.Path
  | FileLock
  | HttpClient.HttpClient
  | ConnectionHttpClient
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

/** What a shared page route can fail with, an early `HttpServerResponse` rejection included. */
type PageRouteError =
  | PageSourceError
  | HttpServerError.HttpServerError
  | HttpServerResponse.HttpServerResponse;

/** A router over the shared page routes and any that fail with `E` besides. */
export type PageRouterEffect<E = never> = Effect.Effect<
  HttpServerResponse.HttpServerResponse,
  PageRouteError | E,
  PageRequest | HttpServerRequest.HttpServerRequest | Scope.Scope | PageRouteServices
>;

export type PageHttpApp = Effect.Effect<
  HttpServerResponse.HttpServerResponse,
  never,
  HttpServerRequest.HttpServerRequest | HttpPlatform.HttpPlatform
>;

const compressForRemote = HttpMiddleware.compression({
  algorithms: ["gzip"],
  minSize: 512,
  levels: { gzip: 6 },
});

export const isSamplePath = (encodedPath: string): boolean =>
  SAMPLE_ROUTE_RE.test(encodedPath);

export const isSupportedPageMethod = (method: string): boolean =>
  SUPPORTED_PAGE_METHODS.has(method);

/** Whether a `< 400` response on `(method, path)` is housekeeping omitted from request observations. */
const isHousekeepingRoute = (method: string, address: string): boolean => {
  const path = address.replace(SAMPLE_ROOTS_RE, "") || "/";
  if (method === "POST") {
    return path === "/api/reader" || path === "/api/interaction";
  }
  if (method !== "GET" && method !== "HEAD") return false;
  if (
    path === "/favicon.ico" ||
    path === "/api/stream" ||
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

const resolveNamedLayer = Effect.fnUntraced(function* (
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

/** Stamp default `Cache-Control`, `X-Content-Type-Options: nosniff`, and optional host headers. */
export const stampStandardHeaders = (
  response: HttpServerResponse.HttpServerResponse,
  extraHeaders?: Readonly<Record<string, string>>,
): HttpServerResponse.HttpServerResponse => {
  let out = response;
  if (out.headers["cache-control"] === undefined) {
    out = HttpServerResponse.setHeader(out, "Cache-Control", CACHE_CONTROL);
  }
  out = HttpServerResponse.setHeader(out, "X-Content-Type-Options", "nosniff");
  return extraHeaders !== undefined
    ? HttpServerResponse.setHeaders(out, extraHeaders)
    : out;
};

/**
 * Shared outer `HttpMiddleware` stamping standard headers, delivery headers,
 * host-specific headers/cookies, sample CORS/CSP, `HEAD` stripping (or optional
 * `Leaf-Body-SHA256`), and server request observations.
 */
export const pageResponseMiddleware = (envelope: {
  readonly serverId: string;
  readonly runtimeIdentity?: string | undefined;
  readonly staticHeaders?: Readonly<Record<string, string>> | undefined;
  readonly path: string;
  readonly isSample: boolean;
  readonly released?: boolean | undefined;
  readonly digestBody?: boolean | undefined;
  readonly transformResponse?:
    | ((
        response: HttpServerResponse.HttpServerResponse,
      ) => HttpServerResponse.HttpServerResponse)
    | undefined;
  readonly observePageDir: () => string | undefined;
  readonly findingCodes: () => ReadonlyArray<string> | undefined;
  readonly routeContext: Context.Context<PageRouteServices>;
}) =>
  HttpMiddleware.make((app) =>
    Effect.gen(function* () {
      const request = yield* HttpServerRequest.HttpServerRequest;
      const startedMs = yield* Clock.currentTimeMillis;
      let out = stampStandardHeaders(yield* app, envelope.staticHeaders);

      if (
        envelope.released ||
        shouldCarryDeliveryHeaders(envelope.path) ||
        out.status >= 500
      ) {
        out = HttpServerResponse.setHeaders(out, {
          "Leaf-Server": envelope.serverId,
          ...(envelope.runtimeIdentity !== undefined
            ? { "Leaf-Runtime": envelope.runtimeIdentity }
            : {}),
        });
      }

      if (envelope.transformResponse !== undefined) {
        out = envelope.transformResponse(out);
      }

      if (envelope.isSample) {
        out = HttpServerResponse.setHeaders(out, sampleCorsHeaders(request.headers));
        if (out.headers["content-security-policy"] === undefined) {
          out = HttpServerResponse.setHeader(
            out,
            "Content-Security-Policy",
            SAMPLE_POLICY,
          );
        }
      }

      if (request.method === "HEAD") {
        out = HttpServerResponse.empty({
          status: out.status,
          headers: out.headers,
          cookies: out.cookies,
        });
      } else if (
        envelope.digestBody &&
        out.body._tag === "Uint8Array" &&
        out.body.body.byteLength > 0
      ) {
        out = HttpServerResponse.setHeader(
          out,
          "Leaf-Body-SHA256",
          sha256Hex(out.body.body),
        );
      }

      const pageDir = envelope.observePageDir();
      const housekeeping =
        Boolean(envelope.released) ||
        isHousekeepingRoute(request.method, envelope.path);
      if (pageDir !== undefined && !(housekeeping && out.status < 400)) {
        const findingCodes = envelope.findingCodes();
        yield* appendObservations(pageDir, [
          {
            source: "server",
            type: "request",
            method: request.method,
            path: envelope.path,
            status: out.status,
            ...(findingCodes !== undefined ? { findingCodes } : {}),
            durationMs: yield* elapsedMs(startedMs),
          },
        ]).pipe(Effect.provideContext(envelope.routeContext), Effect.ignore);
      }

      return out;
    }),
  );

const isAfNoSupport = (error: HttpServerError.ServeError): boolean => {
  const cause = error.cause;
  return (
    Predicate.isObject(cause) &&
    (cause["code"] === "EAFNOSUPPORT" ||
      String(cause["message"] ?? "").includes("EAFNOSUPPORT"))
  );
};

/** Build a `Cause` handler preserving interrupts, reporting faults, and returning JSON 500. */
export const makeFaultCauseHandler =
  (onFault: (error: unknown) => Effect.Effect<void>, pageDir: string) =>
  (
    cause: Cause.Cause<unknown>,
  ): Effect.Effect<HttpServerResponse.HttpServerResponse> => {
    if (Cause.hasInterruptsOnly(cause)) return Effect.interrupt;
    const error = Cause.squash(cause);
    return onFault(error).pipe(
      Effect.andThen(jsonError(browserFault(error, pageDir), 500)),
    );
  };

/**
 * Shared `PageRoutesLayer` route dispatcher catching early `HttpServerResponse`
 * rejections, stamping `Leaf-Layer` when absent, and mapping `RouteNotFound` /
 * faults through `routeCtx.onFault` with `routeCtx.source.pageDir` stripped.
 */
export const makePageRouteDispatcher =
  <E>(
    app: PageRouterEffect<E>,
    routeContext: Context.Context<PageRouteServices>,
  ): PageRequestContext["dispatch"] =>
  (routeCtx, routeReq) => {
    const routePath = safeUnquote(routeReq.url.split("?", 1)[0] ?? "/");
    return Effect.gen(function* () {
      const response = yield* app.pipe(
        Effect.catchIf(HttpServerResponse.isHttpServerResponse, Effect.succeed),
        Effect.scoped,
        Effect.provideService(HttpServerRequest.MaxBodySize, MAX_BODY_SIZE),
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
      Effect.catchIf(
        (err) =>
          HttpServerError.isHttpServerError(err) && err.reason._tag === "RouteNotFound",
        () => {
          const closeConn =
            routeReq.method === "POST" &&
            (routeReq.headers["content-length"] !== undefined ||
              routeReq.headers["transfer-encoding"] !== undefined);
          return closeConn ? jsonError("not found", 404, true) : notFound;
        },
      ),
      Effect.catchCause(
        makeFaultCauseHandler(
          routeCtx.onFault ?? ((err) => Effect.logError(err)),
          routeCtx.source.pageDir,
        ),
      ),
    );
  };

const bindBunServer = (hostname: string, port: number) =>
  BunHttpServer.make({
    hostname,
    port,
    // Bun would refuse a body past 128 MiB without a word; `HttpServerRequest.MaxBodySize`
    // (JSON routes) and `readBoundedBody` (`/api/media`) say why.
    maxRequestBodySize: Number.MAX_SAFE_INTEGER,
    // A request its sender never finished holds the page's address until this ends.
    gracefulShutdownTimeout: "2 seconds",
  }).pipe(
    Effect.catchDefect((cause) =>
      Effect.fail(new HttpServerError.ServeError({ cause })),
    ),
  );

/**
 * Bind Bun's HTTP server on `hostname:port` and serve `app` inside the caller's
 * `Scope`, falling back to `0.0.0.0` when `::` hits `EAFNOSUPPORT`.
 *
 * Registers a LIFO shutdown finalizer AFTER `server.serve` so open SSE streams
 * end with clean EOF before sockets drain.
 */
export const serveBunHttpApp = Effect.fn("pageServer.serveBunHttpApp")(
  function* (options: {
    readonly hostname: string;
    readonly port: number;
    readonly app: PageHttpApp;
    readonly shutdownSignal: Deferred.Deferred<void>;
  }) {
    const scope = yield* Scope.Scope;
    let bindHost = options.hostname;
    const server = yield* bindBunServer(options.hostname, options.port).pipe(
      Effect.catchIf(
        (err) => options.hostname === "::" && isAfNoSupport(err),
        () => {
          bindHost = "0.0.0.0";
          return bindBunServer("0.0.0.0", options.port);
        },
      ),
    );
    const port = server.address._tag === "UnixPathAddress" ? 0 : server.address.port;
    // Omit startup's `ParentSpan` before `server.serve` snapshots the fiber context
    // so each incoming HTTP request starts its own trace instead of parenting to it.
    yield* server.serve(options.app).pipe(
      Effect.updateContext(
        (ctx: Context.Context<Scope.Scope | HttpPlatform.HttpPlatform>) =>
          Context.omit(Tracer.ParentSpan)(ctx),
      ),
      Effect.provide(BunHttpPlatform.layer),
    );
    // Register AFTER `server.serve` so LIFO teardown ends open SSE streams with a
    // clean EOF before `bunServer.stop()` drains sockets.
    yield* Scope.addFinalizer(
      scope,
      Deferred.succeed(options.shutdownSignal, undefined).pipe(Effect.ignore),
    );
    return { bindHost, port };
  },
);

// --- Local Live & Preview PageServer ---

interface StartPageServerCommonOptions {
  readonly host?: string | undefined;
  readonly bindHost?: string | undefined;
  readonly port?: number | undefined;
  readonly token?: string | undefined;
  readonly serverId?: string | undefined;
  readonly extraHead?: string | undefined;
  readonly extraResources?: ReadonlyMap<string, ServingResource> | undefined;
  readonly runScript?: PageRequestContext["runScript"] | undefined;
}

export type StartPageServerOptions = StartPageServerCommonOptions &
  (
    | {
        readonly pageDir: string;
        readonly snapshot?: undefined;
        readonly preview?: PreviewRecord | undefined;
        readonly publication?: ServedReading["publication"] | undefined;
      }
    | { readonly snapshot: PageSource }
  );

export interface PageServerHandle {
  readonly pageDir: string;
  /** When a browser last asked for anything, in epoch milliseconds. One that follows the
   *  page's news goes on asking. */
  readonly lastRequestAt: Effect.Effect<number>;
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
  readonly app: PageHttpApp;
  readonly notifyChanged: Effect.Effect<void>;
  readonly shutdown: Effect.Effect<void>;
  readonly awaitShutdown: Effect.Effect<void>;
}

/** Refuse a page whose layer or log this Leaf can't serve, naming the repair. */
export const judgePage = Effect.fn("pageServer.judgePage")(function* (pageDir: string) {
  const { packages } = yield* requireLayerRecord(pageDir);
  yield* (yield* ServingRuntime).layerMetadata(pageDir, packages);
  yield* readEvents(pageDir);
});

/**
 * Construct Leaf's in-process `PageServer` HTTP app inside the caller's `Scope`
 * without binding a TCP socket (shared by `startPageServer` and in-process tests).
 */
export const makePageHttpApp = Effect.fn("pageServer.makePageHttpApp")(function* (
  options: StartPageServerOptions,
) {
  const runtime = yield* ServingRuntime;
  const pageServices = yield* PageServices;
  const routeContext = Context.omit(
    Scope.Scope,
    Tracer.ParentSpan,
  )(yield* Effect.context<SourceServices | PageRouteServices | Scope.Scope>());

  let source: PageSource;
  let canonicalDir: string;
  if (options.snapshot !== undefined) {
    source = options.snapshot;
    canonicalDir = source.pageDir;
  } else {
    canonicalDir = yield* canonicalPath(options.pageDir);
    yield* judgePage(canonicalDir);
    source = yield* makeLivePageSource(canonicalDir, {
      preview: options.preview,
      publication: options.publication,
    });
  }

  const token = options.token ?? randomHex(16);
  const serverId = options.serverId ?? randomHex(16);
  const basePageRoot = computePageRoot(canonicalDir, token);
  const pageScope = computePageScope(canonicalDir);
  const shutdownSignal = yield* Deferred.make<void>();
  const lastRequestAt = yield* Ref.make(yield* Clock.currentTimeMillis);
  const noteRequest = Clock.currentTimeMillis.pipe(
    Effect.flatMap((now) => Ref.set(lastRequestAt, now)),
  );
  const liveSamples = yield* makeSampleRegistry((childDir) =>
    makeLivePageSource(childDir).pipe(Effect.provideContext(routeContext)),
  );
  const routerEffect: PageRouterEffect = yield* exactRouter(PageRoutesLayer);
  const dispatch = makePageRouteDispatcher(routerEffect, routeContext);

  const app: PageHttpApp = Effect.gen(function* () {
    const request = yield* HttpServerRequest.HttpServerRequest;
    const effective = resolveEffectiveOrigin(request);
    const rawUrl = new URL(request.url, `${effective.scheme}://${effective.host}`);
    const effectivePageRoot =
      effective.forwardedPrefix.length > 0
        ? `${effective.forwardedPrefix}${basePageRoot}`
        : basePageRoot;
    const encodedPagePath = rawUrl.pathname.replace(PAGE_ROOT_PREFIX_RE, "") || "/";
    const namesNoPage = encodedPagePath === rawUrl.pathname;
    const decodedPagePath = safeUnquote(encodedPagePath);
    const method = request.method;
    const opensTab =
      (method === "GET" || method === "HEAD") &&
      (request.headers["accept"] ?? "").includes("text/html");
    const isSample = isSamplePath(encodedPagePath);
    const requiresKey = !isSample;

    let authorized = true;
    let setCookie = false;
    let keyed = false;
    // The browser has the key, and the address it used names another page.
    let anotherPage = false;
    let redirectTo: string | undefined;

    if (requiresKey) {
      const addressed = `${rawUrl.pathname}/`.startsWith(`${basePageRoot}/`);
      const sentByPage = (request.headers["referer"] ?? "").includes(
        `${basePageRoot}/`,
      );
      const key = presentedKey(
        token,
        rawUrl.searchParams.get("t") ?? "",
        request.cookies,
      );
      // At an address that names no page, the cookie opens this one, whoever sent the
      // browser there. The maintainer chose that over asking the user first
      // (source/validation.md, "Delivery policy").
      anotherPage =
        key === "cookie" && opensTab && !addressed && !sentByPage && !namesNoPage;
      authorized = key !== null && !anotherPage;
      if (authorized) {
        setCookie = key === "link" || (method === "GET" && decodedPagePath === "/");
        keyed = true;
        if (opensTab && sentByPage && !addressed) {
          redirectTo = `${effectivePageRoot}${encodedPagePath}${rawUrl.search}`;
        }
      }
    }

    let eventFindingCodes: ReadonlyArray<string> | undefined;
    const onFault = (error: unknown): Effect.Effect<void> =>
      Effect.logError(error).pipe(
        Effect.andThen(
          source.writable
            ? noteServerFault(source.pageDir, "server_fault", error, null, {
                method,
                path: decodedPagePath,
              }).pipe(Effect.provideContext(routeContext), Effect.asVoid)
            : Effect.void,
        ),
      );

    const produceResponse = Effect.gen(function* () {
      if (!authorized) {
        if (opensTab && !decodedPagePath.startsWith("/api/")) {
          if (anotherPage) {
            return HttpServerResponse.text(ANOTHER_PAGE_HTML, {
              status: 401,
              contentType: "text/html; charset=utf-8",
            });
          }
          const service = yield* pageServices
            .readService(source.pageDir)
            .pipe(Effect.orElseSucceed(() => undefined));
          const symbolBytes = yield* Effect.gen(function* () {
            const pathService = yield* Path.Path;
            return yield* readShipped(
              pathService.join(
                yield* pluginRoot(),
                "browser",
                "runtime",
                "lib",
                "symbols.js",
              ),
            );
          }).pipe(
            Effect.provideContext(routeContext),
            Effect.orElseSucceed(() => undefined),
          );
          const symbolText =
            symbolBytes !== undefined
              ? Result.getOrElse(decodeUtf8Strict(symbolBytes), () => "")
              : undefined;
          const html = noKeyHtml(
            service !== undefined && service.serverId === serverId
              ? {
                  linkCommand: pageServices.linkCommand(service.host, service.port),
                  symbolsScript: symbolText,
                }
              : undefined,
          );
          return HttpServerResponse.text(html, {
            status: 401,
            contentType: "text/html; charset=utf-8",
          });
        }
        return yield* jsonError(NO_KEY_MESSAGE, 401, method === "POST");
      }

      if (redirectTo !== undefined) {
        return HttpServerResponse.redirect(redirectTo, { status: 307 });
      }
      const namedScope = request.headers["leaf-page"];
      if (requiresKey && namedScope !== undefined && namedScope !== pageScope) {
        return yield* jsonError(ANOTHER_PAGE_MESSAGE, 409, method === "POST");
      }
      if (!isSupportedPageMethod(method)) {
        return yield* jsonError(`unsupported method ${method}`, 501, true);
      }

      const extra = options.extraResources?.get(decodedPagePath);
      if ((method === "GET" || method === "HEAD") && extra !== undefined) {
        return yield* resourceResponse(extra);
      }

      const ctx: PageRequestContext = {
        source,
        ownerSource: source,
        liveSamples,
        pageRoot: effectivePageRoot,
        ownerRoot: effectivePageRoot,
        pageScope,
        isSample: false,
        keyed,
        release: null,
        requestUrl: rawUrl,
        runtime,
        serverId,
        token,
        shutdownSignal,
        runScript: options.runScript,
        noteRequest,
        noteEventFindings: (codes) => {
          if (codes.length > 0) eventFindingCodes = codes;
        },
        ...(options.extraHead !== undefined ? { extraHead: options.extraHead } : {}),
        onFault,
        dispatch,
      };
      yield* noteRequest;
      return yield* dispatch(
        ctx,
        request.modify({ url: `${encodedPagePath}${rawUrl.search}` }),
      );
    }).pipe(Effect.catchCause(makeFaultCauseHandler(onFault, source.pageDir)));

    const finalized = pageResponseMiddleware({
      serverId,
      runtimeIdentity: runtime.identity,
      path: decodedPagePath,
      isSample,
      transformResponse: (res) => {
        if (!setCookie) return res;
        const spec = keyCookieSpec(token, request.headers, effective.scheme);
        return HttpServerResponse.setCookieUnsafe(res, spec.name, spec.value, {
          path: "/",
          maxAge: Duration.seconds(KEY_COOKIE_MAX_AGE_SECONDS),
          httpOnly: true,
          sameSite: spec.sameSite,
          secure: spec.secure,
          partitioned: spec.partitioned,
        });
      },
      observePageDir: () => (source.writable ? source.pageDir : undefined),
      findingCodes: () => eventFindingCodes,
      routeContext,
    })(produceResponse);

    // `compressForRemote` registers a pre-response handler that runs after
    // `pageResponseMiddleware` stamps headers, cookies, and `HEAD` stripping.
    return yield* effective.browserIsLocal ? finalized : compressForRemote(finalized);
  });

  return {
    pageDir: canonicalDir,
    token,
    serverId,
    pageRoot: basePageRoot,
    pageScope,
    cookieName: keyCookieName(token),
    source,
    app,
    shutdownSignal,
    lastRequestAt: Ref.get(lastRequestAt),
    notifyChanged: source.notifyChanged,
    shutdown: Deferred.succeed(shutdownSignal, undefined).pipe(Effect.asVoid),
    awaitShutdown: Deferred.await(shutdownSignal),
  };
});

/** A Web Fetch call answered by a page server, in-process or over TCP. */
export type PageWebFetcher = (
  input: string,
  init?: RequestInit,
) => Effect.Effect<Response>;

/**
 * Bind a `PageHttpApp` as an in-process Web Fetch handler with a loopback peer address
 * and no TCP socket (shared by in-process tests and `leaf-dev bench`).
 */
export const makePageWebHandler = Effect.fn("pageServer.makePageWebHandler")(function* (
  app: PageHttpApp,
  remoteAddress = "127.0.0.1",
): Effect.fn.Return<PageWebFetcher, never, Scope.Scope> {
  const platformCtx = yield* Layer.build(BunHttpPlatform.layer);
  const withPeer = HttpMiddleware.make((inner) =>
    Effect.updateService(inner, HttpServerRequest.HttpServerRequest, (req) =>
      req.modify({
        remoteAddress: Option.some(remoteAddress),
        ...(req.headers["host"] === undefined && URL.canParse(req.originalUrl)
          ? {
              headers: Headers.set(req.headers, "host", new URL(req.originalUrl).host),
            }
          : {}),
      }),
    ),
  );
  const handle = HttpEffect.toWebHandler(
    Effect.provideContext(withPeer(app), platformCtx),
  );
  return (input, init) => Effect.promise(() => handle(new Request(input, init)));
});

/**
 * Start Leaf's ONE Effect-scoped `PageServer` in `"live"` or `"preview"` mode.
 */
export const startPageServer = Effect.fn("pageServer.startPageServer")(function* (
  options: StartPageServerOptions,
) {
  const requestedBindHost = options.bindHost ?? options.host ?? "127.0.0.1";
  const advertisedHost = options.host ?? requestedBindHost;
  const { shutdownSignal, ...handle } = yield* makePageHttpApp(options);
  const bound = yield* serveBunHttpApp({
    hostname: requestedBindHost,
    port: options.port ?? 0,
    app: handle.app,
    shutdownSignal,
  });

  const origin = pageOrigin(advertisedHost, bound.port);
  return {
    ...handle,
    host: advertisedHost,
    bindHost: bound.bindHost,
    port: bound.port,
    origin,
    url: `${origin}${handle.pageRoot}/?t=${handle.token}`,
  } satisfies PageServerHandle;
});
