/**
 * Leaf's ONE live, preview, and publication Effect v4 `PageServer`.
 *
 * Mounts `PageRoutesLayer` (`routes.ts`), document/asset delivery (`assets.ts`),
 * and SSE news streaming (`sse.ts`) behind one `HttpMiddleware` security,
 * cookie, gzip, and tracing shell on `BunHttpServer`.
 */
import { BunHttpServer } from "@effect/platform-bun";
import {
  Clock,
  Context,
  DateTime,
  Deferred,
  Duration,
  Effect,
  FileSystem,
  Layer,
  Path,
  type PlatformError,
  Ref,
  Result,
  Scope,
} from "effect";
import {
  HttpRouter,
  type HttpServerError,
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
  type RequestMeta,
  type SnapshotSampleNode,
  jsonError,
  jsonOk,
  notFound,
} from "./context";
import { CACHE_CONTROL } from "./delivery";
import { eventFault } from "./event-endpoint";
import {
  type PreviewMetadata,
  linkCommand,
  pageOrigin,
  pageRoot as computePageRoot,
  pageScope as computePageScope,
  readServiceRecord,
} from "./lifetime";
import {
  type PageSource,
  type SnapshotSourceInput,
  makeLivePageSource,
  makeSnapshotPageSource,
} from "./page-source";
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
  randomHex,
  resolveEffectiveOrigin,
  sampleCorsHeaders,
  shouldCarryDeliveryHeaders,
} from "./security";
import { LlmProvider, PresenceProvider, WakeNotifier } from "./services";

const PAGE_ROOT_PREFIX_RE = /^\/[0-9a-f]{16}(?=\/|$)/;
const SAMPLE_ROUTE_RE =
  /^\/api\/samples\/([a-f0-9]{32}(?:~[a-f0-9]{64})?)(\/.*)?$/;

type PageRouterEffect = Effect.Effect<
  HttpServerResponse.HttpServerResponse,
  HttpServerError.HttpServerError | PlatformError.PlatformError,
  | PageRequest
  | HttpServerRequest.HttpServerRequest
  | Scope.Scope
  | FileSystem.FileSystem
  | Path.Path
  | FileLock
  | RevisionCache
  | LlmProvider
  | WakeNotifier
>;

const pageMiddleware =
  (options: {
    readonly source: PageSource;
    readonly mode: PageServerMode;
    readonly liveSamples: SampleRegistry;
    readonly snapshotSamples: Map<string, SnapshotSampleNode>;
    readonly sampleSources: Ref.Ref<Map<string, PageSource>>;
    readonly runtime: ServingRuntimeService;
    readonly token: string;
    readonly serverId: string;
    readonly basePageRoot: string;
    readonly pageScope: string;
    readonly release: string | null;
    readonly fallbackHost: string;
    readonly shutdownSignal: Deferred.Deferred<void>;
    readonly onAdmitted: Effect.Effect<void> | undefined;
    readonly createSnapshotSample: PageRequestContext["createSnapshotSample"];
    readonly makeChildLiveSource: PageRequestContext["makeChildLiveSource"];
    readonly provideRouteDeps: <A, E>(
      effect: Effect.Effect<
        A,
        E,
        | FileSystem.FileSystem
        | Path.Path
        | FileLock
        | RevisionCache
        | LlmProvider
        | WakeNotifier
      >,
    ) => Effect.Effect<A, E>;
  }) =>
  (
    app: PageRouterEffect,
  ): Effect.Effect<
    HttpServerResponse.HttpServerResponse,
    never,
    HttpServerRequest.HttpServerRequest
  > =>
    Effect.gen(function* () {
      const request = yield* HttpServerRequest.HttpServerRequest;
      const startedMs = yield* Clock.currentTimeMillis;

      const effective = resolveEffectiveOrigin(request, options.fallbackHost);
      const rawUrl = new URL(
        request.url,
        `${effective.scheme}://${effective.host}`,
      );
      const effectivePageRoot =
        effective.forwardedPrefix.length > 0
          ? `${effective.forwardedPrefix}${options.basePageRoot}`
          : options.basePageRoot;

      const strippedPrefix =
        effective.forwardedPrefix.length > 0 &&
        rawUrl.pathname.startsWith(effective.forwardedPrefix)
          ? rawUrl.pathname.slice(effective.forwardedPrefix.length) || "/"
          : rawUrl.pathname;
      const encodedPagePath =
        strippedPrefix.replace(PAGE_ROOT_PREFIX_RE, "") || "/";
      const decodedPagePath = safeUnquote(encodedPagePath);
      const method = request.method;
      const opensTab =
        (method === "GET" || method === "HEAD") &&
        (request.headers["accept"] ?? "").includes("text/html");
      const isSample = SAMPLE_ROUTE_RE.test(encodedPagePath);

      const meta: RequestMeta = {
        responseLayer: "",
        housekeeping: false,
        bodyUnread: false,
        eventRefusalCodes: undefined,
        speaksEvents: false,
        postedAttempt: {},
      };

      let setCookie = false;
      let typed = false;
      let keyed = false;

      const finalize = (
        response: HttpServerResponse.HttpServerResponse,
      ): Effect.Effect<HttpServerResponse.HttpServerResponse> =>
        Effect.gen(function* () {
          let out = response;
          out = HttpServerResponse.setHeader(
            out,
            "Date",
            DateTime.toDateUtc(yield* DateTime.now).toUTCString(),
          );
          if (out.headers["cache-control"] === undefined) {
            out = HttpServerResponse.setHeader(out, "Cache-Control", CACHE_CONTROL);
          }
          out = HttpServerResponse.setHeader(
            out,
            "X-Content-Type-Options",
            "nosniff",
          );
          if (shouldCarryDeliveryHeaders(decodedPagePath)) {
            out = HttpServerResponse.setHeaders(out, {
              "Leaf-Layer": out.headers["leaf-layer"] ?? meta.responseLayer,
              "Leaf-Server": options.serverId,
              ...(options.release === null
                ? { "Leaf-Runtime": options.runtime.identity }
                : {}),
            });
          }
          if (meta.bodyUnread) {
            out = HttpServerResponse.setHeader(out, "Connection", "close");
          }
          if (setCookie) {
            for (const spec of keyCookieSpecs(
              options.token,
              request.headers,
              effective.scheme,
            )) {
              out = HttpServerResponse.setCookieUnsafe(
                out,
                spec.name,
                spec.value,
                {
                  path: "/",
                  maxAge: Duration.seconds(KEY_COOKIE_MAX_AGE_SECONDS),
                  httpOnly: true,
                  sameSite: spec.sameSite,
                  secure: spec.secure,
                  partitioned: spec.partitioned,
                },
              );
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

          const acceptEncoding = request.headers["accept-encoding"] ?? "";
          const ctype = out.headers["content-type"] ?? "";
          if (
            options.release === null &&
            !effective.peerIsLoopback &&
            acceptEncoding.includes("gzip") &&
            !ctype.startsWith("text/event-stream") &&
            out.headers["content-encoding"] === undefined &&
            out.body._tag === "Uint8Array" &&
            out.body.body.byteLength >= 512
          ) {
            const compressed = Bun.gzipSync(
              out.body.body as Uint8Array<ArrayBuffer>,
              { level: 6 },
            );
            out = HttpServerResponse.uint8Array(compressed, {
              status: out.status,
              headers: {
                ...out.headers,
                "Content-Encoding": "gzip",
                Vary: "Accept-Encoding",
              },
            });
          }

          if (method === "HEAD") {
            out = HttpServerResponse.empty({
              status: out.status,
              headers: out.headers,
            });
          }

          if (
            options.source.writable &&
            !isSample &&
            !(meta.housekeeping && out.status < 400)
          ) {
            const durationMs = Math.max(
              0,
              (yield* Clock.currentTimeMillis) - startedMs,
            );
            yield* options
              .provideRouteDeps(
                appendObservations(options.source.pageDir, [
                  {
                    source: "server",
                    type: "request",
                    method,
                    path: decodedPagePath,
                    status: out.status,
                    ...(meta.eventRefusalCodes !== undefined
                      ? { findingCodes: meta.eventRefusalCodes }
                      : {}),
                    durationMs,
                  },
                ]),
              )
              .pipe(Effect.ignore);
          }

          return out;
        });

      const requiresKey =
        !isSample && !(options.mode === "publication" && options.token === "");
      if (requiresKey) {
        const addressed = `${rawUrl.pathname}/`.startsWith(
          `${effectivePageRoot}/`,
        );
        const sentByPage = (request.headers["referer"] ?? "").includes(
          `${effectivePageRoot}/`,
        );
        const baseCookie = keyCookieName(options.token);
        let countedCookie: string | null = baseCookie;
        if (opensTab && !addressed && !sentByPage) {
          const namesNoPage = encodedPagePath === strippedPrefix;
          const byUser = (request.headers["sec-fetch-site"] ?? "none") === "none";
          countedCookie =
            namesNoPage && byUser
              ? `${baseCookie}${STRICT_COOKIE_SUFFIX}`
              : null;
        }

        const queryToken = rawUrl.searchParams.get("t") ?? "";
        const auth = checkKeyAuthorization(
          options.token,
          queryToken,
          request.cookies,
          countedCookie,
        );

        if (!auth.authorized) {
          if (method === "POST") meta.bodyUnread = true;
          if (opensTab && !decodedPagePath.startsWith("/api/")) {
            const service = yield* options
              .provideRouteDeps(readServiceRecord(options.source.pageDir))
              .pipe(Effect.orElseSucceed(() => undefined));
            const iconRes = options.runtime.source.get(
              "/runtime/lib/icon-paths.js",
            );
            const iconText =
              iconRes !== undefined
                ? Result.getOrElse(decodeUtf8Strict(iconRes.data), () => "")
                : undefined;
            const html = noKeyHtml(
              service !== undefined && service.server_id === options.serverId
                ? {
                    linkCommand: linkCommand(service.host, service.port),
                    iconPathsScript: iconText,
                  }
                : undefined,
            );
            return yield* finalize(
              HttpServerResponse.text(html, {
                status: 401,
                contentType: "text/html; charset=utf-8",
              }),
            );
          }
          return yield* finalize(yield* jsonError(NO_KEY_MESSAGE, 401));
        }

        typed = !auth.setCookie && countedCookie !== baseCookie;
        setCookie =
          auth.setCookie || (method === "GET" && decodedPagePath === "/");
        keyed = true;

        if (opensTab && sentByPage && !addressed) {
          return yield* finalize(
            HttpServerResponse.redirect(
              `${effectivePageRoot}${encodedPagePath}${rawUrl.search}`,
              { status: 307 },
            ),
          );
        }

        const namedScope = request.headers["leaf-page"];
        if (
          namedScope !== undefined &&
          options.release === null &&
          namedScope !== options.pageScope
        ) {
          if (method === "POST") meta.bodyUnread = true;
          return yield* finalize(yield* jsonError(ANOTHER_PAGE_MESSAGE, 409));
        }
      }

      if (
        method !== "GET" &&
        method !== "HEAD" &&
        method !== "OPTIONS" &&
        method !== "POST"
      ) {
        return yield* finalize(
          yield* jsonError(`unsupported method ${method}`, 501, true),
        );
      }

      if (!decodedPagePath.startsWith("/revisions/")) {
        const activeRev = yield* options.source.activeRevision.pipe(
          Effect.orElseSucceed(() => null),
        );
        const layerInfo = yield* options.source
          .layerFor(activeRev)
          .pipe(Effect.orElseSucceed(() => undefined));
        if (layerInfo !== undefined) meta.responseLayer = layerInfo.identity;
      }

      const dispatch: PageRequestContext["dispatch"] = (routeCtx, routeReq) =>
        options
          .provideRouteDeps(
            app.pipe(
              Effect.scoped,
              Effect.provideService(PageRequest, routeCtx),
              Effect.provideService(
                HttpServerRequest.HttpServerRequest,
                routeReq,
              ),
            ),
          )
          .pipe(
            Effect.catchReason("HttpServerError", "RouteNotFound", () => {
              if (
                routeReq.method === "POST" &&
                (routeReq.headers["content-length"] !== undefined ||
                  routeReq.headers["transfer-encoding"] !== undefined)
              ) {
                routeCtx.meta.bodyUnread = true;
              }
              return notFound;
            }),
            Effect.catch((error) => {
              const message =
                error instanceof Error ? error.message : String(error);
              if (routeCtx.meta.speaksEvents) {
                const [status, body] = eventFault(
                  routeCtx.meta.postedAttempt,
                  message,
                );
                return Effect.succeed(jsonOk(body, status));
              }
              return jsonError(message, 500);
            }),
          );

      const routedRequest = request.modify({
        url: `${encodedPagePath}${rawUrl.search}`,
      });
      const ctx: PageRequestContext = {
        source: options.source,
        ownerSource: options.source,
        liveSamples: options.liveSamples,
        snapshotSamples: options.snapshotSamples,
        sampleSources: options.sampleSources,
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
        createSnapshotSample: options.createSnapshotSample,
        meta,
        dispatch,
        makeChildLiveSource: options.makeChildLiveSource,
      };

      const response = yield* dispatch(ctx, routedRequest);
      return yield* finalize(response);
    });

// --- Public PageServer API & Context.Service ---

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
  readonly preview?: PreviewMetadata | undefined;
  readonly publication?: ServedReading["publication"] | undefined;
  readonly onAdmitted?: Effect.Effect<void> | undefined;
  readonly createSnapshotSample?: PageRequestContext["createSnapshotSample"];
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
  readonly notifyChanged: Effect.Effect<void>;
  readonly shutdown: Effect.Effect<void>;
  readonly awaitShutdown: Effect.Effect<void>;
}

export class PageServer extends Context.Service<
  PageServer,
  PageServerHandle
>()("leaf/server/serving/PageServer") {
  static layer = (options: StartPageServerOptions) =>
    Layer.effect(PageServer, startPageServer(options));
}

/**
 * Start Leaf's ONE Effect-scoped `PageServer` in `"live"`, `"preview"`, or
 * `"publication"` mode.
 */
export const startPageServer = Effect.fn("pageServer.startPageServer")(
  function* (
    options: StartPageServerOptions,
  ): Effect.fn.Return<
    PageServerHandle,
    RefusedError | HttpServerError.ServeError | PlatformError.PlatformError,
    | Scope.Scope
    | ServingRuntime
    | RevisionCache
    | PresenceProvider
    | WakeNotifier
    | LlmProvider
    | FileSystem.FileSystem
    | Path.Path
    | FileLock
    | StateHome
  > {
    const scope = yield* Scope.Scope;
    const runtime = yield* ServingRuntime;
    const revisionCache = yield* RevisionCache;
    const presenceProvider = yield* PresenceProvider;
    const wakeNotifier = yield* WakeNotifier;
    const llmProvider = yield* LlmProvider;
    const fs = yield* FileSystem.FileSystem;
    const pathService = yield* Path.Path;
    const fileLock = yield* FileLock;
    const stateHome = yield* StateHome;

    const mode: PageServerMode =
      options.mode ??
      (options.publication !== undefined
        ? "publication"
        : options.snapshot !== undefined
          ? "preview"
          : "live");

    const provideSourceDeps = <A, E>(
      eff: Effect.Effect<
        A,
        E,
        | Scope.Scope
        | FileSystem.FileSystem
        | Path.Path
        | FileLock
        | StateHome
        | ServingRuntime
        | RevisionCache
        | PresenceProvider
      >,
    ) =>
      eff.pipe(
        Effect.provideService(Scope.Scope, scope),
        Effect.provideService(FileSystem.FileSystem, fs),
        Effect.provideService(Path.Path, pathService),
        Effect.provideService(FileLock, fileLock),
        Effect.provideService(StateHome, stateHome),
        Effect.provideService(ServingRuntime, runtime),
        Effect.provideService(RevisionCache, revisionCache),
        Effect.provideService(PresenceProvider, presenceProvider),
      );

    let source: PageSource;
    let canonicalDir: string;

    if (mode === "preview" || (mode === "publication" && options.snapshot !== undefined)) {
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
      });
    }

    const token =
      options.token ?? (mode === "publication" ? "" : randomHex(16));
    const serverId = options.serverId ?? randomHex(16);
    const bindHost = options.bindHost ?? options.host ?? "127.0.0.1";
    const advertisedHost = options.host ?? bindHost;
    const requestedPort = options.port ?? 0;
    const rootPath =
      mode === "publication" && token === ""
        ? ""
        : computePageRoot(canonicalDir, token);
    const scopeName = computePageScope(canonicalDir);

    const shutdownSignal = yield* Deferred.make<void>();
    const liveSamples = yield* makeSampleRegistry();
    const snapshotSamples = new Map<string, SnapshotSampleNode>();
    const sampleSources = yield* Ref.make(new Map<string, PageSource>());

    const server = yield* BunHttpServer.make({
      hostname: bindHost,
      port: requestedPort,
      disablePreemptiveShutdown: true,
    });
    const port =
      server.address._tag === "UnixPathAddress" ? 0 : server.address.port;
    const origin = pageOrigin(advertisedHost, port);

    const routerEffect = yield* HttpRouter.toHttpEffect(PageRoutesLayer);
    const middleware = pageMiddleware({
      source,
      mode,
      liveSamples,
      snapshotSamples,
      sampleSources,
      runtime,
      token,
      serverId,
      basePageRoot: rootPath,
      pageScope: scopeName,
      release: options.release ?? null,
      fallbackHost: `${advertisedHost}:${port}`,
      shutdownSignal,
      onAdmitted: options.onAdmitted,
      createSnapshotSample: options.createSnapshotSample,
      makeChildLiveSource: (childDir) =>
        provideSourceDeps(makeLivePageSource(childDir)),
      provideRouteDeps: (eff) =>
        eff.pipe(
          Effect.provideService(FileSystem.FileSystem, fs),
          Effect.provideService(Path.Path, pathService),
          Effect.provideService(FileLock, fileLock),
          Effect.provideService(RevisionCache, revisionCache),
          Effect.provideService(LlmProvider, llmProvider),
          Effect.provideService(WakeNotifier, wakeNotifier),
        ),
    });

    yield* server.serve(middleware(routerEffect));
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
      notifyChanged: source.notifyChanged,
      shutdown: Deferred.succeed(shutdownSignal, undefined).pipe(Effect.asVoid),
      awaitShutdown: Deferred.await(shutdownSignal),
    };
  },
);
