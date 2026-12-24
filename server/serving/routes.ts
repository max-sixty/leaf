/**
 * Shared Effect `HttpRouter` for live pages, read-only previews, hosted
 * publications, and recursive capability-authorized child samples.
 */
import {
  Deferred,
  Effect,
  FileSystem,
  Path,
  Ref,
  Result,
  Schema,
} from "effect";
import {
  HttpRouter,
  HttpServerRequest,
  HttpServerResponse,
} from "effect/http";
import { RefusedError } from "../platform/refusals";
import {
  admitInteractionBatch,
  appendObservations,
  clientInteractionRecords,
  keptInteractionEntries,
} from "../records/observations";
import { observeReader } from "../records/reader";
import { boundPaths, readFile, saveFile } from "../source/file-bindings";
import { inspectArtifact } from "../source/inspect";
import {
  CONTENT_TYPES,
  MEDIA_DIR,
  MEDIA_TYPES,
  quotePath,
  resourceType,
} from "../source/urls";
import { canonicalPath, isWithinDir, statIfExists } from "../storage/files";
import { stateHomeRoot } from "../storage/state-home";
import {
  REVISION_DOC_RE,
  VERSION_DOC_RE,
  resourceResponse,
  serveDocument,
  serveMediaOrDiskPath,
  servePageFile,
} from "./assets";
import { fetchConnection } from "./connections";
import {
  HealthResponseSchema,
  MediaUploadResponseSchema,
  NudgeResponseSchema,
  PageRequest,
  type PageRequestContext,
  SampleCreateResponseSchema,
  SamplePostSchema,
  SampleReleaseResponseSchema,
  StopResponseSchema,
  jsonError,
  jsonOk,
  notFound,
  parseQueryInt,
  readJsonPost,
  refuseForContext,
  requestedViewRevision,
  requireViewRevision,
  schemaJsonResponse,
} from "./context";
import {
  IMMUTABLE_CACHE_CONTROL,
  deliveredResource,
  deliveryAddress,
} from "./delivery";
import { writeDraft } from "./drafts";
import { acceptEvent, eventFault, withState } from "./event-endpoint";
import { storeUploadedMedia } from "./media";
import {
  type SnapshotSourceInput,
  makeSnapshotPageSource,
} from "./page-source";
import {
  BROWSER_DIRS,
  LAYER_TOP_FILES,
  RENDER_PROBES_DIR,
  escapeRegex,
} from "./runtime";
import { type LiveSampleEntry, buildSnapshotSampleSeed } from "./samples";
import {
  READ_ONLY_MESSAGE,
  parseUploadedMedia,
  randomHex,
  readBoundedBody,
} from "./security";
import { LlmProvider } from "./services";
import { buildNewsResponse } from "./sse";

const encodeHealth = schemaJsonResponse(HealthResponseSchema);
const encodeNudge = schemaJsonResponse(NudgeResponseSchema);
const encodeStop = schemaJsonResponse(StopResponseSchema);
const encodeMediaUpload = schemaJsonResponse(MediaUploadResponseSchema);
const encodeSampleCreate = schemaJsonResponse(SampleCreateResponseSchema);
const encodeSampleRelease = schemaJsonResponse(SampleReleaseResponseSchema);

const BROWSER_FILE_PATTERN =
  "(?:(?!\\.{1,2}/)[^/\\\\\\x00-\\x1f]+/)*(?!\\.{1,2}$)[^/\\\\\\x00-\\x1f]+";
const MEDIA_EXT_PATTERN = Object.keys(MEDIA_TYPES).map(escapeRegex).join("|");
const SERVED_PATH_RE = new RegExp(
  `^/(?:${[
    ...LAYER_TOP_FILES.map(escapeRegex),
    `runtime/${BROWSER_FILE_PATTERN}(?:\\.js|\\.mjs|\\.css)`,
    `widgets/${BROWSER_FILE_PATTERN}(?:\\.js|\\.mjs)`,
    `vendor/${BROWSER_FILE_PATTERN}`,
    `${MEDIA_DIR}/[a-f0-9]{16}(?:${MEDIA_EXT_PATTERN})`,
    "versions/v[1-9][0-9]*\\.html",
    "revisions/r[1-9][0-9]*-[a-f0-9]{16}\\.html",
  ].join("|")})$`,
);
const PAGE_RESOURCE_RE = new RegExp(
  `^/(?:api|${BROWSER_DIRS.join("|")}|${MEDIA_DIR}|revisions|versions|${RENDER_PROBES_DIR})(?:/|$)|^/(?:${LAYER_TOP_FILES.map(escapeRegex).join("|")})$`,
);

export const PageRoutesLayer = HttpRouter.use((router) =>
  Effect.gen(function* () {
    // 1. Recursive child samples (capability-authorized before parent key gate)
    const handleSampleRoute = Effect.gen(function* () {
      const ctx = yield* PageRequest;
      const request = yield* HttpServerRequest.HttpServerRequest;
      const routeParams = yield* HttpRouter.params;
      const segment = routeParams["segment"] ?? "";
      const wildcard = routeParams["*"] ?? "";
      const inside = wildcard ? `/${wildcard}` : "/";
      const identity = segment.split("~", 1)[0]!;

      if (request.method === "OPTIONS") {
        return HttpServerResponse.empty({
          status: 204,
          headers: { "Content-Type": "text/plain" },
        });
      }

      if (ctx.source.writable) {
        const sample: LiveSampleEntry | undefined =
          yield* ctx.liveSamples.get(identity);
        if (sample === undefined) return yield* notFound;
        if (request.method === "POST" && inside === "/api/release") {
          yield* readBoundedBody(request);
          yield* ctx.liveSamples.release(identity);
          yield* Ref.update(ctx.sampleSources, (m) => {
            const next = new Map(m);
            next.delete(identity);
            return next;
          });
          return yield* encodeSampleRelease({ released: true });
        }
        let childSource = (yield* Ref.get(ctx.sampleSources)).get(identity);
        if (childSource === undefined) {
          const built = yield* ctx
            .makeChildLiveSource(sample.directory)
            .pipe(Effect.result);
          if (built._tag === "Failure") {
            return yield* jsonError(
              built.failure._tag === "RefusedError"
                ? built.failure.reason
                : built.failure.message,
              500,
            );
          }
          childSource = built.success;
          yield* Ref.update(ctx.sampleSources, (m) => {
            const next = new Map(m);
            next.set(identity, childSource!);
            return next;
          });
        }
        const childCtx: PageRequestContext = {
          ...ctx,
          source: childSource,
          liveSamples: sample.children,
          snapshotSamples: new Map(),
          pageRoot: `${ctx.pageRoot}/api/samples/${segment}`,
          isSample: true,
          keyed: false,
          meta: {
            responseLayer: "",
            housekeeping: false,
            bodyUnread: false,
            eventRefusalCodes: undefined,
            speaksEvents: false,
            postedAttempt: {},
          },
        };
        const response = yield* ctx.dispatch(
          childCtx,
          request.modify({
            url: `${quotePath(inside)}${ctx.requestUrl.search}`,
          }),
        );
        ctx.meta.responseLayer = childCtx.meta.responseLayer;
        ctx.meta.housekeeping = childCtx.meta.housekeeping;
        ctx.meta.bodyUnread = childCtx.meta.bodyUnread;
        return response;
      }

      const snapSample = ctx.snapshotSamples.get(identity);
      if (snapSample === undefined) return yield* notFound;
      if (request.method === "POST" && inside === "/api/release") {
        yield* readBoundedBody(request);
        ctx.snapshotSamples.delete(identity);
        return yield* encodeSampleRelease({ released: true });
      }
      const childCtx: PageRequestContext = {
        ...ctx,
        source: snapSample.source,
        snapshotSamples: snapSample.snapshotSamples,
        pageRoot: `${ctx.pageRoot}/api/samples/${segment}`,
        isSample: true,
        keyed: false,
        meta: {
          responseLayer: "",
          housekeeping: false,
          bodyUnread: false,
          eventRefusalCodes: undefined,
          speaksEvents: false,
          postedAttempt: {},
        },
      };
      const response = yield* ctx.dispatch(
        childCtx,
        request.modify({ url: `${quotePath(inside)}${ctx.requestUrl.search}` }),
      );
      ctx.meta.responseLayer = childCtx.meta.responseLayer;
      ctx.meta.housekeeping = childCtx.meta.housekeeping;
      ctx.meta.bodyUnread = childCtx.meta.bodyUnread;
      return response;
    });

    yield* router.add("*", "/api/samples/:segment", handleSampleRoute, {
      uninterruptible: true,
    });
    yield* router.add("*", "/api/samples/:segment/*", handleSampleRoute, {
      uninterruptible: true,
    });

    // 2. Document & immutable asset GET routes
    yield* router.add(
      "GET",
      "/",
      Effect.gen(function* () {
        const ctx = yield* PageRequest;
        const request = yield* HttpServerRequest.HttpServerRequest;

        const stateRes = yield* ctx.source.stateFor(undefined).pipe(Effect.result);
        let revision: number | null = null;
        let version: number | null = null;
        let precomputed:
          | readonly [number, Readonly<Record<string, unknown>>]
          | undefined;

        if (stateRes._tag === "Success") {
          const state = stateRes.success;
          revision = state.active?.revision ?? null;
          version = state.active?.version ?? null;
          const formatted = yield* ctx.source.formatStateDelivery(state, {
            heldBasis: request.headers["leaf-held-basis"],
            heldDataVersion: request.headers["leaf-data-version"],
          });
          precomputed = [200, formatted];
        } else {
          revision = yield* ctx.source.activeRevision.pipe(
            Effect.orElseSucceed(() => null),
          );
          if (revision !== null) {
            version = yield* ctx.source
              .stampedVersionFor(revision)
              .pipe(Effect.orElseSucceed(() => null));
          }
          precomputed = [
            500,
            {
              error:
                stateRes.failure instanceof Error
                  ? stateRes.failure.message
                  : String(stateRes.failure),
            },
          ];
        }

        if (revision === null) {
          return yield* jsonError(
            `no active revision in ${ctx.source.pageDir}; write index.html first`,
            404,
          );
        }
        return yield* serveDocument(revision, version, precomputed);
      }),
    );

    yield* router.add(
      "GET",
      "/revisions/:identity/*",
      Effect.gen(function* () {
        const ctx = yield* PageRequest;
        const routeParams = yield* HttpRouter.params;
        const identity = routeParams["identity"] ?? "";
        const resourceRel = routeParams["*"] ?? "";
        if (resourceRel.startsWith(`${MEDIA_DIR}/`)) return yield* notFound;
        const artifact = yield* ctx.source
          .executingByIdentity(identity)
          .pipe(Effect.orElseSucceed(() => undefined));
        if (artifact === undefined) return yield* notFound;
        const assetRoot = `${ctx.pageRoot.replace(/\/+$/, "")}/revisions/${identity}`;
        const resource = deliveredResource(
          artifact,
          `/${resourceRel}`,
          deliveryAddress(ctx.pageRoot, assetRoot),
        );
        if (resource === undefined) return yield* notFound;
        ctx.meta.responseLayer = artifact.layerIdentity;
        ctx.meta.housekeeping = true;
        return HttpServerResponse.setHeader(
          resourceResponse(resource, { "Cache-Control": IMMUTABLE_CACHE_CONTROL }),
          "Leaf-Layer",
          artifact.layerIdentity,
        );
      }),
    );

    yield* router.add(
      "GET",
      "/revisions/:doc",
      Effect.gen(function* () {
        const ctx = yield* PageRequest;
        const doc = (yield* HttpRouter.params)["doc"] ?? "";
        const match = REVISION_DOC_RE.exec(doc);
        if (match === null) return yield* jsonError("unknown revision resource", 404);
        const rev = Number.parseInt(match[1]!, 10);
        const names = yield* ctx.source.revisionNames.pipe(
          Effect.orElseSucceed(() => new Map<number, string>()),
        );
        if (names.get(rev) !== doc) {
          return yield* jsonError("unknown revision", 404);
        }
        const version = yield* ctx.source
          .stampedVersionFor(rev)
          .pipe(Effect.orElseSucceed(() => null));
        return yield* serveDocument(rev, version);
      }),
    );

    yield* router.add(
      "GET",
      "/versions/:file",
      Effect.gen(function* () {
        const ctx = yield* PageRequest;
        const match = VERSION_DOC_RE.exec((yield* HttpRouter.params)["file"] ?? "");
        if (match === null) return yield* notFound;
        const version = Number.parseInt(match[1]!, 10);
        const verMap = yield* ctx.source.versionRevisionsMap.pipe(
          Effect.orElseSucceed(() => new Map<number, number>()),
        );
        const rev = verMap.get(version);
        if (rev === undefined) {
          return yield* jsonError(
            "not stamped yet; run `leaf page stamp` first",
            404,
          );
        }
        return yield* serveDocument(rev, version);
      }),
    );

    yield* router.add(
      "GET",
      "/probes/:name",
      Effect.gen(function* () {
        const ctx = yield* PageRequest;
        const name = (yield* HttpRouter.params)["name"] ?? "";
        const probeBytes = ctx.runtime.probes.get(`/${RENDER_PROBES_DIR}/${name}`);
        if (probeBytes === undefined) return yield* notFound;
        ctx.meta.housekeeping = true;
        return HttpServerResponse.uint8Array(probeBytes, {
          status: 200,
          contentType: "text/javascript; charset=utf-8",
        });
      }),
    );

    yield* router.add(
      "GET",
      "/registry.json",
      Effect.gen(function* () {
        const ctx = yield* PageRequest;
        const rev = yield* ctx.source.activeRevision.pipe(
          Effect.orElseSucceed(() => null),
        );
        if (rev === null) return yield* notFound;
        const execRes = yield* ctx.source.executingFor(rev).pipe(Effect.result);
        if (execRes._tag === "Failure") return yield* notFound;
        ctx.meta.responseLayer = execRes.success.layerIdentity;
        return HttpServerResponse.setHeader(
          jsonOk(execRes.success.registry),
          "Leaf-Layer",
          execRes.success.layerIdentity,
        );
      }),
    );

    yield* router.add(
      "GET",
      "/favicon.ico",
      Effect.gen(function* () {
        const ctx = yield* PageRequest;
        ctx.meta.housekeeping = true;
        return HttpServerResponse.empty({
          status: 204,
          headers: { "Content-Type": "image/x-icon" },
        });
      }),
    );

    // 3. API GET routes
    yield* router.add(
      "GET",
      "/api/health",
      Effect.gen(function* () {
        const ctx = yield* PageRequest;
        ctx.meta.housekeeping = true;
        return yield* encodeHealth({
          ok: true,
          mode: ctx.mode,
          server_id: ctx.serverId,
          runtime: ctx.runtime.identity,
        });
      }),
    );

    yield* router.add(
      "GET",
      "/api/state",
      Effect.gen(function* () {
        const ctx = yield* PageRequest;
        const request = yield* HttpServerRequest.HttpServerRequest;
        const parsedRev = requestedViewRevision(
          ctx.requestUrl.searchParams,
          request.headers,
        );
        if (Result.isFailure(parsedRev)) {
          return yield* jsonError(parsedRev.failure, 400);
        }
        const stateRes = yield* ctx.source
          .stateFor(parsedRev.success)
          .pipe(Effect.result);
        if (stateRes._tag === "Failure") {
          const msg =
            stateRes.failure instanceof Error
              ? stateRes.failure.message
              : String(stateRes.failure);
          return yield* jsonError(msg, 400);
        }
        const state = stateRes.success;
        ctx.meta.responseLayer = state.layer.identity;
        const delivered = yield* ctx.source.formatStateDelivery(state, {
          heldBasis: request.headers["leaf-held-basis"],
          heldDataVersion: request.headers["leaf-data-version"],
        });
        return jsonOk(delivered);
      }),
    );

    yield* router.add(
      "GET",
      "/api/news",
      Effect.gen(function* () {
        const ctx = yield* PageRequest;
        const includePages = ctx.requestUrl.searchParams.has("pages");
        const built = yield* buildNewsResponse(ctx, includePages).pipe(
          Effect.result,
        );
        if (built._tag === "Failure") {
          const msg =
            built.failure instanceof Error
              ? built.failure.message
              : String(built.failure);
          return yield* jsonError(msg, 500);
        }
        return built.success;
      }),
    );

    yield* router.add(
      "GET",
      "/api/events",
      Effect.gen(function* () {
        const ctx = yield* PageRequest;
        const request = yield* HttpServerRequest.HttpServerRequest;
        if ((request.headers["accept"] ?? "").includes("text/event-stream")) {
          const built = yield* buildNewsResponse(
            ctx,
            ctx.requestUrl.searchParams.has("pages"),
          ).pipe(Effect.result);
          if (built._tag === "Failure") {
            return yield* jsonError(
              built.failure instanceof Error
                ? built.failure.message
                : String(built.failure),
              500,
            );
          }
          return built.success;
        }
        const evRes = yield* ctx.source.events.pipe(Effect.result);
        if (evRes._tag === "Failure") {
          return yield* jsonError(
            evRes.failure instanceof Error
              ? evRes.failure.message
              : String(evRes.failure),
            500,
          );
        }
        return jsonOk(evRes.success);
      }),
    );

    yield* router.add(
      "GET",
      "/api/drafts",
      Effect.gen(function* () {
        const ctx = yield* PageRequest;
        const res = yield* ctx.source.drafts.pipe(Effect.result);
        if (res._tag === "Failure") {
          return yield* jsonError(
            res.failure instanceof Error
              ? res.failure.message
              : String(res.failure),
            500,
          );
        }
        return jsonOk(res.success);
      }),
    );

    yield* router.add(
      "GET",
      "/api/view",
      Effect.gen(function* () {
        const ctx = yield* PageRequest;
        const request = yield* HttpServerRequest.HttpServerRequest;
        const rev = requireViewRevision(
          ctx.requestUrl.searchParams,
          request.headers,
        );
        if (Result.isFailure(rev)) return yield* jsonError(rev.failure, 400);
        const rawSeq =
          ctx.requestUrl.searchParams.getAll("through_seq").at(-1) ?? "";
        if (!rawSeq) return yield* jsonError("view sequence is required", 400);
        const seq = parseQueryInt(rawSeq, "view sequence", 0);
        if (Result.isFailure(seq)) return yield* jsonError(seq.failure, 400);
        const res = yield* ctx.source
          .viewComparison(rev.success, seq.success)
          .pipe(Effect.result);
        if (res._tag === "Failure") {
          const msg =
            res.failure instanceof Error
              ? res.failure.message
              : String(res.failure);
          return yield* jsonError(msg, 400);
        }
        return jsonOk(res.success);
      }),
    );

    yield* router.add(
      "GET",
      "/api/inspect",
      Effect.gen(function* () {
        const ctx = yield* PageRequest;
        const request = yield* HttpServerRequest.HttpServerRequest;
        const rev = requireViewRevision(
          ctx.requestUrl.searchParams,
          request.headers,
        );
        if (Result.isFailure(rev)) return yield* jsonError(rev.failure, 400);
        const revNames = yield* ctx.source.revisionNames.pipe(
          Effect.orElseSucceed(() => new Map<number, string>()),
        );
        if (!revNames.has(rev.success)) {
          return yield* jsonError(`unknown view revision r${rev.success}`, 400);
        }
        const execRes = yield* ctx.source
          .executingFor(rev.success)
          .pipe(Effect.result);
        if (execRes._tag === "Failure") {
          return yield* jsonError(
            execRes.failure instanceof Error
              ? execRes.failure.message
              : String(execRes.failure),
            400,
          );
        }
        const executing = execRes.success;
        const report = inspectArtifact(
          executing.artifact,
          executing.layerFiles,
          executing.registry,
          ctx.runtime.publicModules,
          rev.success,
        );
        ctx.meta.responseLayer = executing.layerIdentity;
        return HttpServerResponse.setHeader(
          jsonOk(report),
          "Leaf-Layer",
          executing.layerIdentity,
        );
      }),
    );

    yield* router.add(
      "GET",
      "/api/data/:source",
      Effect.gen(function* () {
        const ctx = yield* PageRequest;
        const name = (yield* HttpRouter.params)["source"] ?? "";
        const dataRes = yield* ctx.source.dataSnapshot.pipe(Effect.result);
        if (dataRes._tag === "Failure") {
          return yield* jsonError(
            dataRes.failure instanceof Error
              ? dataRes.failure.message
              : String(dataRes.failure),
            500,
          );
        }
        const entry = dataRes.success.sources[name];
        return entry !== undefined ? jsonOk(entry) : yield* notFound;
      }),
    );

    yield* router.add(
      "GET",
      "/api/files/:name",
      Effect.gen(function* () {
        const ctx = yield* PageRequest;
        if (!ctx.source.writable) return jsonOk(null);
        const binding = (yield* HttpRouter.params)["name"] ?? "";
        const res = yield* readFile(ctx.source.pageDir, binding).pipe(
          Effect.result,
        );
        if (res._tag === "Failure") {
          return yield* jsonError(res.failure.message, 400);
        }
        return jsonOk(res.success);
      }),
    );

    yield* router.add(
      "GET",
      "/api/files/:name/beside",
      Effect.gen(function* () {
        const ctx = yield* PageRequest;
        if (ctx.isSample || !ctx.keyed) return yield* notFound;
        const binding = (yield* HttpRouter.params)["name"] ?? "";
        let boundPath: string | undefined;
        if (ctx.source.writable) {
          const bindings = yield* boundPaths(ctx.source.pageDir).pipe(
            Effect.orElseSucceed(() => new Map<string, string>()),
          );
          boundPath = bindings.get(binding);
        } else {
          boundPath = ctx.source.boundFilePaths.get(binding);
        }
        if (boundPath === undefined) return yield* notFound;
        const fs = yield* FileSystem.FileSystem;
        const pathService = yield* Path.Path;
        const canonicalBound = yield* canonicalPath(boundPath).pipe(
          Effect.orElseSucceed(() => undefined),
        );
        if (canonicalBound === undefined) return yield* notFound;
        const rel = ctx.requestUrl.searchParams.get("path") ?? "";
        const canonicalCandidate = yield* canonicalPath(
          pathService.join(pathService.dirname(canonicalBound), rel),
        ).pipe(Effect.orElseSucceed(() => undefined));
        if (canonicalCandidate === undefined) return yield* notFound;
        const stateRoot = yield* canonicalPath(yield* stateHomeRoot()).pipe(
          Effect.orElseSucceed(() => ""),
        );
        if (
          (stateRoot.length > 0 && isWithinDir(canonicalCandidate, stateRoot)) ||
          (isWithinDir(canonicalBound, ctx.source.pageDir) &&
            !isWithinDir(canonicalCandidate, ctx.source.pageDir))
        ) {
          return yield* notFound;
        }
        const info = yield* statIfExists(canonicalCandidate);
        if (info?.type !== "File") return yield* notFound;
        ctx.meta.housekeeping = true;
        const ext = pathService.extname(canonicalCandidate).toLowerCase();
        const rawMime =
          CONTENT_TYPES[ext] ?? resourceType(canonicalCandidate) ?? "text/plain";
        const mime = rawMime.startsWith("text/") ? "text/plain" : rawMime;
        return resourceResponse(
          { data: yield* fs.readFile(canonicalCandidate), mime },
          { "Content-Security-Policy": "sandbox" },
        );
      }),
    );

    // 4. Page & media asset GET routes
    yield* router.add(
      "GET",
      "/page/*",
      HttpRouter.params.pipe(
        Effect.flatMap((p) => servePageFile(`/page/${p["*"] ?? ""}`)),
      ),
    );

    yield* router.add(
      "GET",
      "/media/:file",
      Effect.gen(function* () {
        const pathName = `/${MEDIA_DIR}/${(yield* HttpRouter.params)["file"] ?? ""}`;
        return SERVED_PATH_RE.test(pathName)
          ? yield* serveMediaOrDiskPath(pathName)
          : yield* notFound;
      }),
    );

    yield* router.add(
      "GET",
      "/api/media/:file",
      Effect.gen(function* () {
        const pathName = `/${MEDIA_DIR}/${(yield* HttpRouter.params)["file"] ?? ""}`;
        return SERVED_PATH_RE.test(pathName)
          ? yield* serveMediaOrDiskPath(pathName)
          : yield* notFound;
      }),
    );

    yield* router.add(
      "GET",
      "/*",
      Effect.gen(function* () {
        const request = yield* HttpServerRequest.HttpServerRequest;
        const rel = (yield* HttpRouter.params)["*"] ?? "";
        const pathName = `/${rel}`;
        if (SERVED_PATH_RE.test(pathName)) {
          return yield* serveMediaOrDiskPath(pathName);
        }
        if (
          !PAGE_RESOURCE_RE.test(pathName) &&
          request.headers["service-worker"] === undefined
        ) {
          return yield* servePageFile(`/page${pathName}`);
        }
        return yield* notFound;
      }),
    );

    // 5. All mutating POST routes (`uninterruptible: true`)
    yield* router.add(
      "POST",
      "/api/event",
      Effect.gen(function* () {
        const ctx = yield* PageRequest;
        const request = yield* HttpServerRequest.HttpServerRequest;
        ctx.meta.speaksEvents = true;

        const bodyRes = yield* readJsonPost(ctx, request);
        if (Result.isFailure(bodyRes)) return bodyRes.failure;
        const posted = bodyRes.success;

        if (!ctx.ownerSource.writable && posted["kind"] === "error") {
          ctx.meta.housekeeping = true;
          return HttpServerResponse.empty({
            status: 204,
            headers: { "Content-Type": "application/json" },
          });
        }
        if (!ctx.source.writable) {
          return yield* refuseForContext(ctx, READ_ONLY_MESSAGE, 403);
        }
        const parsedRev = requestedViewRevision(
          ctx.requestUrl.searchParams,
          request.headers,
        );
        if (Result.isFailure(parsedRev)) {
          return yield* refuseForContext(ctx, parsedRev.failure, 400);
        }

        const [status, answer] = yield* acceptEvent(ctx.source.pageDir, posted);
        if (!answer.ok) {
          ctx.meta.eventRefusalCodes = answer.findings.map((f) => f.code);
        }
        const stateRes = yield* ctx.source
          .stateFor(parsedRev.success)
          .pipe(Effect.result);
        if (stateRes._tag === "Failure") {
          const [faultStatus, faultBody] = eventFault(
            posted,
            stateRes.failure instanceof Error
              ? stateRes.failure.message
              : String(stateRes.failure),
          );
          return jsonOk(faultBody, faultStatus);
        }
        const wholeState = stateRes.success;
        ctx.meta.responseLayer = wholeState.layer.identity;
        const sentState = yield* ctx.source.formatStateDelivery(wholeState, {
          heldBasis: request.headers["leaf-held-basis"],
          heldDataVersion: request.headers["leaf-data-version"],
        });

        if (answer.ok) {
          yield* ctx.source.notifyChanged;
          if (ctx.onAdmitted !== undefined) yield* ctx.onAdmitted;
        }
        return jsonOk(withState(answer, wholeState, sentState), status);
      }),
      { uninterruptible: true },
    );

    yield* router.add(
      "POST",
      "/api/draft",
      Effect.gen(function* () {
        const ctx = yield* PageRequest;
        const request = yield* HttpServerRequest.HttpServerRequest;
        if (!ctx.source.writable) return yield* jsonError(READ_ONLY_MESSAGE, 403);
        const bodyRes = yield* readJsonPost(ctx, request);
        if (Result.isFailure(bodyRes)) return bodyRes.failure;
        const res = yield* writeDraft(
          ctx.source.pageDir,
          bodyRes.success,
        ).pipe(Effect.result);
        if (res._tag === "Failure") {
          const err = res.failure;
          const msg = err._tag === "RefusedError" ? err.reason : err.message;
          return yield* jsonError(msg, 400);
        }
        yield* ctx.source.notifyChanged;
        return jsonOk(res.success);
      }),
      { uninterruptible: true },
    );

    yield* router.add(
      "POST",
      "/api/reader",
      Effect.gen(function* () {
        const ctx = yield* PageRequest;
        const request = yield* HttpServerRequest.HttpServerRequest;
        ctx.meta.housekeeping = true;
        const bodyRes = yield* readJsonPost(ctx, request);
        if (Result.isFailure(bodyRes)) return bodyRes.failure;
        if (!ctx.source.writable) {
          return HttpServerResponse.empty({
            status: 204,
            headers: { "Content-Type": "text/plain" },
          });
        }
        const res = yield* observeReader(
          ctx.source.pageDir,
          bodyRes.success,
        ).pipe(Effect.result);
        if (res._tag === "Failure") {
          const msg =
            res.failure._tag === "RefusedError"
              ? res.failure.reason
              : res.failure.message;
          return yield* jsonError(msg, 400);
        }
        return HttpServerResponse.empty({
          status: 204,
          headers: { "Content-Type": "text/plain" },
        });
      }),
      { uninterruptible: true },
    );

    yield* router.add(
      "POST",
      "/api/interaction",
      Effect.gen(function* () {
        const ctx = yield* PageRequest;
        const request = yield* HttpServerRequest.HttpServerRequest;
        ctx.meta.housekeeping = true;
        const bodyRes = yield* readJsonPost(ctx, request);
        if (Result.isFailure(bodyRes)) return bodyRes.failure;
        const admitted = admitInteractionBatch(bodyRes.success);
        if (Result.isFailure(admitted)) {
          return yield* jsonError(admitted.failure, 400);
        }
        if (!ctx.ownerSource.writable) {
          return HttpServerResponse.empty({
            status: 204,
            headers: { "Content-Type": "text/plain" },
          });
        }
        const page = ctx.isSample
          ? ctx.pageRoot.slice(ctx.ownerRoot.length)
          : "/";
        const kept = yield* keptInteractionEntries(admitted.success.entries);
        yield* appendObservations(
          ctx.ownerSource.pageDir,
          clientInteractionRecords(admitted.success.tab, page, kept),
        ).pipe(Effect.ignore);
        return HttpServerResponse.empty({
          status: 204,
          headers: { "Content-Type": "text/plain" },
        });
      }),
      { uninterruptible: true },
    );

    yield* router.add(
      "POST",
      "/api/media",
      Effect.gen(function* () {
        const ctx = yield* PageRequest;
        const request = yield* HttpServerRequest.HttpServerRequest;
        if (!ctx.source.writable) return yield* jsonError(READ_ONLY_MESSAGE, 403);
        const raw = yield* readBoundedBody(request);
        const parsed = parseUploadedMedia(raw);
        if (Result.isFailure(parsed)) return yield* jsonError(parsed.failure, 400);
        const res = yield* storeUploadedMedia(
          ctx.source.pageDir,
          parsed.success,
          request.headers["content-type"] ?? "",
        ).pipe(Effect.result);
        if (res._tag === "Failure") {
          const err = res.failure;
          const msg =
            err._tag === "MediaUploadError" || err._tag === "RefusedError"
              ? err.reason
              : err.message;
          return yield* jsonError(msg, 400);
        }
        yield* ctx.source.notifyChanged;
        return yield* encodeMediaUpload({ path: res.success });
      }),
      { uninterruptible: true },
    );

    yield* router.add(
      "POST",
      "/api/files/:name",
      Effect.gen(function* () {
        const ctx = yield* PageRequest;
        const request = yield* HttpServerRequest.HttpServerRequest;
        if (!ctx.source.writable) return yield* jsonError(READ_ONLY_MESSAGE, 403);
        const bodyRes = yield* readJsonPost(ctx, request);
        if (Result.isFailure(bodyRes)) return bodyRes.failure;
        const binding = (yield* HttpRouter.params)["name"] ?? "";
        const res = yield* saveFile(
          ctx.source.pageDir,
          binding,
          bodyRes.success,
        ).pipe(Effect.result);
        if (res._tag === "Failure") {
          if (res.failure._tag === "StaleFileError") {
            return jsonOk(
              { error: res.failure.message, current: res.failure.current },
              409,
            );
          }
          return yield* jsonError(res.failure.message, 400);
        }
        yield* ctx.source.notifyChanged;
        return jsonOk(res.success);
      }),
      { uninterruptible: true },
    );

    yield* router.add(
      "POST",
      "/api/connections/:name",
      Effect.gen(function* () {
        const ctx = yield* PageRequest;
        const request = yield* HttpServerRequest.HttpServerRequest;
        if (ctx.isSample || !ctx.source.writable) {
          return yield* jsonError(
            "HTTP connections are available only in live pages.",
            403,
          );
        }
        const bodyRes = yield* readJsonPost(ctx, request);
        if (Result.isFailure(bodyRes)) return bodyRes.failure;
        const name = (yield* HttpRouter.params)["name"] ?? "";
        const res = yield* fetchConnection(
          ctx.source.pageDir,
          name,
          bodyRes.success,
        ).pipe(Effect.result);
        if (res._tag === "Failure") {
          const err = res.failure;
          if (err._tag === "ConnectionError") {
            return yield* jsonError(err.reason, err.status);
          }
          return yield* jsonError(err.message, 500);
        }
        return jsonOk(res.success);
      }),
      { uninterruptible: true },
    );

    yield* router.add(
      "POST",
      "/api/llm",
      Effect.gen(function* () {
        const ctx = yield* PageRequest;
        const request = yield* HttpServerRequest.HttpServerRequest;
        if (ctx.isSample || !ctx.source.writable) {
          return yield* jsonError(
            "LLM access is available only in live pages.",
            403,
          );
        }
        const bodyRes = yield* readJsonPost(ctx, request);
        if (Result.isFailure(bodyRes)) return bodyRes.failure;
        const llm = yield* LlmProvider;
        const res = yield* llm
          .generate(ctx.source.pageDir, bodyRes.success)
          .pipe(Effect.result);
        if (res._tag === "Failure") {
          return yield* jsonError(res.failure.reason, res.failure.status);
        }
        return jsonOk(res.success);
      }),
      { uninterruptible: true },
    );

    yield* router.add(
      "POST",
      "/api/samples",
      Effect.gen(function* () {
        const ctx = yield* PageRequest;
        const request = yield* HttpServerRequest.HttpServerRequest;
        const parsedRev = requestedViewRevision(
          ctx.requestUrl.searchParams,
          request.headers,
        );
        if (Result.isFailure(parsedRev)) {
          return yield* jsonError(parsedRev.failure, 400);
        }
        const bodyRes = yield* readJsonPost(ctx, request);
        if (Result.isFailure(bodyRes)) return bodyRes.failure;
        const decoded = Schema.decodeUnknownResult(SamplePostSchema)(
          bodyRes.success,
        );
        if (Result.isFailure(decoded)) {
          return yield* jsonError(
            "sample requires either a template id or source document",
            400,
          );
        }
        const payload = decoded.success;
        const template =
          "template" in payload && typeof payload.template === "string"
            ? payload.template
            : undefined;
        const source =
          "source" in payload && typeof payload.source === "string"
            ? payload.source
            : undefined;
        const message =
          "message" in payload && typeof payload.message === "string"
            ? payload.message
            : undefined;

        const revNames = yield* ctx.source.revisionNames.pipe(
          Effect.orElseSucceed(() => new Map<number, string>()),
        );
        const activeRev = yield* ctx.source.activeRevision.pipe(
          Effect.orElseSucceed(() => null),
        );
        const revision =
          parsedRev.success !== undefined && revNames.has(parsedRev.success)
            ? parsedRev.success
            : activeRev;
        if (revision === null) {
          return yield* jsonError(
            "sample requires an active parent revision",
            400,
          );
        }

        if (ctx.source.writable) {
          const inputsRes = yield* ctx.source
            .sampleInputs(revision)
            .pipe(Effect.result);
          if (inputsRes._tag === "Failure") {
            return yield* jsonError(
              inputsRes.failure instanceof Error
                ? inputsRes.failure.message
                : String(inputsRes.failure),
              400,
            );
          }
          const created = yield* ctx.liveSamples
            .create({
              parentDir: ctx.source.pageDir,
              executing: inputsRes.success.executing,
              events: inputsRes.success.events,
              data: inputsRes.success.data,
              templateId: template,
              messageId: message,
              source,
              assetRoot: null,
            })
            .pipe(Effect.result);
          if (created._tag === "Failure") {
            const msg =
              created.failure._tag === "RefusedError"
                ? created.failure.reason
                : created.failure.message;
            return yield* jsonError(msg, 400);
          }
          const root = `${ctx.pageRoot}/api/samples/${created.success.id}`;
          return yield* encodeSampleCreate({
            url: `${root}/`,
            page: root.slice(ctx.ownerRoot.length),
          });
        }

        if (ctx.createSnapshotSample !== undefined) {
          const created = yield* ctx
            .createSnapshotSample({ revision, template, source, message })
            .pipe(Effect.result);
          if (created._tag === "Failure") {
            const msg =
              created.failure._tag === "RefusedError"
                ? created.failure.reason
                : created.failure.message;
            return yield* jsonError(msg, 400);
          }
          const id = randomHex(16);
          ctx.snapshotSamples.set(id, {
            source: makeSnapshotPageSource(created.success),
            snapshotSamples: new Map(),
          });
          const root = `${ctx.pageRoot}/api/samples/${id}`;
          return yield* encodeSampleCreate({
            url: `${root}/`,
            page: root.slice(ctx.ownerRoot.length),
          });
        }

        const inputsRes = yield* ctx.source
          .sampleInputs(revision)
          .pipe(Effect.result);
        if (inputsRes._tag === "Failure") {
          return yield* jsonError(
            inputsRes.failure instanceof Error
              ? inputsRes.failure.message
              : String(inputsRes.failure),
            400,
          );
        }
        const seedRes = yield* buildSnapshotSampleSeed({
          parentArtifact: inputsRes.success.executing,
          parentEvents: inputsRes.success.events,
          runtime: ctx.runtime,
          template,
          source,
          message,
        }).pipe(Effect.result);
        if (seedRes._tag === "Failure") {
          const msg =
            seedRes.failure._tag === "RefusedError"
              ? seedRes.failure.reason
              : seedRes.failure.message;
          return yield* jsonError(msg, 400);
        }
        const seed = seedRes.success;
        const childInput: SnapshotSourceInput = {
          pageDir: ctx.source.pageDir,
          activeRevision: 1,
          revisionNames: new Map([
            [1, `r1-${seed.artifact.digest.slice(7, 23)}.html`],
          ]),
          versionRevisions: new Map(),
          stampedVersions: new Map(),
          reading: "snapshot.00000000",
          candidate: seed.executing,
          drafts: { store: randomHex(16), version: 0, drafts: {} },
          events: [],
          data: inputsRes.success.data,
          dataResources: ctx.source.dataResources,
          boundFilePaths: new Map(),
          artifactFor: (r) =>
            r === 1
              ? Effect.succeed(seed.executing)
              : Effect.fail(new RefusedError({ reason: `unknown revision r${r}` })),
          stateFor: () =>
            ctx.source.stateFor(undefined).pipe(
              Effect.mapError((e) =>
                e instanceof RefusedError
                  ? e
                  : new RefusedError({ reason: String(e) }),
              ),
            ),
          viewComparison: () =>
            Effect.fail(
              new RefusedError({ reason: "sample comparison unavailable" }),
            ),
        };
        const id = randomHex(16);
        ctx.snapshotSamples.set(id, {
          source: makeSnapshotPageSource(childInput),
          snapshotSamples: new Map(),
        });
        const root = `${ctx.pageRoot}/api/samples/${id}`;
        return yield* encodeSampleCreate({
          url: `${root}/`,
          page: root.slice(ctx.ownerRoot.length),
        });
      }),
      { uninterruptible: true },
    );

    yield* router.add(
      "POST",
      "/api/nudge",
      Effect.gen(function* () {
        const ctx = yield* PageRequest;
        const request = yield* HttpServerRequest.HttpServerRequest;
        ctx.meta.housekeeping = true;
        yield* readBoundedBody(request);
        yield* ctx.source.notifyChanged;
        if (ctx.onAdmitted !== undefined) yield* ctx.onAdmitted;
        return yield* encodeNudge({ ok: true });
      }),
      { uninterruptible: true },
    );

    yield* router.add(
      "POST",
      "/api/stop",
      Effect.gen(function* () {
        const ctx = yield* PageRequest;
        const request = yield* HttpServerRequest.HttpServerRequest;
        if (ctx.isSample || !ctx.source.writable) {
          return yield* jsonError(READ_ONLY_MESSAGE, 403);
        }
        yield* readBoundedBody(request);
        yield* Deferred.succeed(ctx.shutdownSignal, undefined).pipe(
          Effect.ignore,
        );
        return yield* encodeStop({ stopping: true });
      }),
      { uninterruptible: true },
    );

    yield* router.add(
      "POST",
      "/*",
      Effect.gen(function* () {
        const ctx = yield* PageRequest;
        ctx.meta.bodyUnread = true;
        return yield* notFound;
      }),
    );
  }),
);
