/**
 * Shared Effect `HttpRouter` for live pages, read-only previews, hosted
 * publications, and recursive capability-authorized child samples.
 */
import { Cause, Effect, type Layer, Path, Result, Schema } from "effect";
import { HttpRouter, HttpServerRequest, HttpServerResponse } from "effect/http";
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
import { MEDIA_DIR, MEDIA_TYPES, quotePath } from "../source/urls";
import {
  canonicalPath,
  isAbsentError,
  isWithinDir,
  statIfExists,
} from "../storage/files";
import { stateHomeRoot } from "../storage/state-home";
import {
  REVISION_DOC_RE,
  VERSION_DOC_RE,
  besideFileResponse,
  firstAnswer,
  resourceResponse,
  serveDocument,
  serveMediaOrDiskPath,
  servePageFile,
} from "./assets";
import { fetchConnection } from "./connections";
import {
  MediaUploadResponseSchema,
  PageRequest,
  type PageRequestContext,
  SampleCreateResponseSchema,
  SamplePostSchema,
  SampleReleaseResponseSchema,
  browserFault,
  browserWords,
  catchRefused,
  jsonError,
  jsonOk,
  notFound,
  parseQueryInt,
  readJsonBody,
  readJsonPost,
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
import { acceptEvent, eventFault, eventRejection, withState } from "./event-endpoint";
import { storeUploadedMedia } from "./media";
import {
  BROWSER_DIRS,
  LAYER_TOP_FILES,
  RENDER_PROBES_DIR,
  escapeRegex,
} from "./runtime";
import { Inference } from "../agents/inference/index";
import { READ_ONLY_MESSAGE, parseUploadedMedia, readBoundedBody } from "./security";
import { buildNewsResponse } from "./sse";

const encodeMediaUpload = schemaJsonResponse(MediaUploadResponseSchema);
const encodeSampleCreate = schemaJsonResponse(SampleCreateResponseSchema);
const encodeSampleRelease = schemaJsonResponse(SampleReleaseResponseSchema);

const BROWSER_FILE_PATTERN =
  "(?:(?!\\.{1,2}/)[^/\\\\\\x00-\\x1f]+/)*(?!\\.{1,2}$)[^/\\\\\\x00-\\x1f]+";
const MEDIA_EXT_PATTERN = Object.keys(MEDIA_TYPES).map(escapeRegex).join("|");
export const SERVED_PATH_RE = new RegExp(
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
export const PAGE_RESOURCE_RE = new RegExp(
  `^/(?:api|${BROWSER_DIRS.join("|")}|${MEDIA_DIR}|revisions|versions|${RENDER_PROBES_DIR})(?:/|$)|^/(?:${LAYER_TOP_FILES.map(escapeRegex).join("|")})$`,
);

const refuseEvent = (
  posted: Readonly<Record<string, unknown>>,
  reason: string,
  status = 400,
): HttpServerResponse.HttpServerResponse => {
  const [st, body] = eventRejection(posted, new RefusedError({ reason }), status);
  return jsonOk(body, st);
};

/** A router over `routes` that matches an address only as its route spells it. */
export const exactRouter = <A, E, R>(routes: Layer.Layer<A, E, R>) =>
  HttpRouter.toHttpEffect(routes).pipe(
    Effect.provideService(HttpRouter.RouterConfig, {
      caseSensitive: true,
      ignoreTrailingSlash: false,
      ignoreDuplicateSlashes: false,
    }),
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

      const sample = yield* ctx.liveSamples.get(identity);
      if (sample === undefined) return yield* notFound;
      if (request.method === "POST" && inside === "/api/release") {
        yield* readBoundedBody(request);
        yield* ctx.liveSamples.release(identity);
        return yield* encodeSampleRelease({ released: true });
      }

      const sampleAsset =
        sample.assetRoot !== null
          ? () => Effect.succeed<string | null>(sample.assetRoot)
          : undefined;
      const childCtx: PageRequestContext = {
        ...ctx,
        source: sample.source,
        liveSamples: sample.children,
        pageRoot: `${ctx.pageRoot}/api/samples/${segment}`,
        isSample: true,
        keyed: false,
        noteEventFindings: undefined,
        extraHead: undefined,
        assetRoot: sampleAsset,
      };
      return yield* ctx.dispatch(
        childCtx,
        request.modify({ url: `${quotePath(inside)}${ctx.requestUrl.search}` }),
      );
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

        const { state, answer } = yield* firstAnswer(ctx, request, undefined);
        let revision: number | null = null;
        let version: number | null = null;

        if (state !== null) {
          revision = state.active?.revision ?? null;
          version = state.active?.version ?? null;
        } else {
          revision = yield* ctx.source.activeRevision;
          if (revision !== null) {
            version = yield* ctx.source.stampedVersionFor(revision);
          }
        }

        if (revision === null) {
          return yield* jsonError(
            "no active revision in this page; write index.html first",
            404,
          );
        }
        return yield* serveDocument(revision, version, answer);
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
        const artifact = yield* ctx.source.executingByIdentity(identity);
        if (artifact === undefined) return yield* notFound;
        const assetRoot = `${ctx.pageRoot.replace(/\/+$/, "")}/revisions/${identity}`;
        const resource = deliveredResource(
          artifact,
          `/${resourceRel}`,
          deliveryAddress(ctx.pageRoot, assetRoot),
        );
        if (resource === undefined) return yield* notFound;
        return yield* resourceResponse(resource, {
          "Cache-Control": IMMUTABLE_CACHE_CONTROL,
          "Leaf-Layer": artifact.layerIdentity,
        });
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
        const names = yield* ctx.source.revisionNames;
        if (names.get(rev) !== doc) {
          return yield* jsonError("unknown revision", 404);
        }
        const version = yield* ctx.source.stampedVersionFor(rev);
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
        const verMap = yield* ctx.source.versionRevisionsMap;
        const rev = verMap.get(version);
        if (rev === undefined) {
          return yield* jsonError("not stamped yet; run `leaf page stamp` first", 404);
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
        const rev = yield* ctx.source.activeRevision;
        if (rev === null) return yield* notFound;
        const artifact = yield* ctx.source.executingFor(rev);
        return HttpServerResponse.setHeader(
          jsonOk(artifact.registry),
          "Leaf-Layer",
          artifact.layerIdentity,
        );
      }).pipe(catchRefused(404)),
    );

    yield* router.add(
      "GET",
      "/favicon.ico",
      Effect.succeed(
        HttpServerResponse.empty({
          status: 204,
          headers: { "Content-Type": "image/x-icon" },
        }),
      ),
    );

    // 3. API GET routes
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
        const state = yield* ctx.source.stateFor(parsedRev.success);
        const delivered = yield* ctx.source.formatStateDelivery(state, {
          heldBasis: request.headers["leaf-held-basis"],
          heldDataVersion: request.headers["leaf-data-version"],
        });
        return jsonOk(delivered, 200, { "Leaf-Layer": state.layer.identity });
      }),
    );

    yield* router.add(
      "GET",
      "/api/news",
      Effect.gen(function* () {
        const ctx = yield* PageRequest;
        return yield* buildNewsResponse(ctx, ctx.requestUrl.searchParams.has("pages"));
      }),
    );

    yield* router.add(
      "GET",
      "/api/events",
      Effect.gen(function* () {
        const ctx = yield* PageRequest;
        return jsonOk(yield* ctx.source.events);
      }),
    );

    yield* router.add(
      "GET",
      "/api/drafts",
      Effect.gen(function* () {
        const ctx = yield* PageRequest;
        return jsonOk(yield* ctx.source.drafts);
      }),
    );

    yield* router.add(
      "GET",
      "/api/view",
      Effect.gen(function* () {
        const ctx = yield* PageRequest;
        const request = yield* HttpServerRequest.HttpServerRequest;
        const rev = requireViewRevision(ctx.requestUrl.searchParams, request.headers);
        if (Result.isFailure(rev)) return yield* jsonError(rev.failure, 400);
        const rawSeq = ctx.requestUrl.searchParams.getAll("through_seq").at(-1) ?? "";
        if (!rawSeq) return yield* jsonError("view sequence is required", 400);
        const seq = parseQueryInt(rawSeq, "view sequence", 0);
        if (Result.isFailure(seq)) return yield* jsonError(seq.failure, 400);
        return jsonOk(yield* ctx.source.viewComparison(rev.success, seq.success));
      }).pipe(catchRefused(400)),
    );

    yield* router.add(
      "GET",
      "/api/inspect",
      Effect.gen(function* () {
        const ctx = yield* PageRequest;
        const request = yield* HttpServerRequest.HttpServerRequest;
        const rev = requireViewRevision(ctx.requestUrl.searchParams, request.headers);
        if (Result.isFailure(rev)) return yield* jsonError(rev.failure, 400);
        const revNames = yield* ctx.source.revisionNames;
        if (!revNames.has(rev.success)) {
          return yield* jsonError(`unknown view revision r${rev.success}`, 400);
        }
        const executing = yield* ctx.source.executingFor(rev.success);
        const report = inspectArtifact(
          executing.artifact,
          executing.layerFiles,
          executing.registry,
          ctx.runtime.publicModules,
          rev.success,
        );
        return HttpServerResponse.setHeader(
          jsonOk(report),
          "Leaf-Layer",
          executing.layerIdentity,
        );
      }),
    );

    yield* router.add(
      "GET",
      "/api/files/:name",
      Effect.gen(function* () {
        const ctx = yield* PageRequest;
        if (!ctx.source.writable) return jsonOk(null);
        const binding = (yield* HttpRouter.params)["name"] ?? "";
        return jsonOk(yield* readFile(ctx.source.pageDir, binding));
      }).pipe(
        Effect.catchTag("FileBindingError", (err) => jsonError(err.message, 400)),
        catchRefused(400),
      ),
    );

    // A file the bound file names by a path from its folder, as a README names its
    // pictures. Code the page runs reads any file the user can this way, through the
    // page's key, so a sample and the website's container answer none. The maintainer
    // chose to state that reach over bounding it at the repository holding the bound
    // file, which one more check would do. A file bound from the page's own directory
    // reaches only that directory, since the page's author writes the page's record of
    // it (`file-bindings.ts`). Leaf's own state stays unread, since it holds each page's
    // connection credentials, which a page's scripts never receive. Every answer is
    // sandboxed, so an SVG a README names, opened on its own, runs no script as the page.
    yield* router.add(
      "GET",
      "/api/files/:name/beside",
      Effect.gen(function* () {
        const ctx = yield* PageRequest;
        if (ctx.isSample || !ctx.keyed) return yield* notFound;
        const binding = (yield* HttpRouter.params)["name"] ?? "";
        let boundPath: string | undefined;
        if (ctx.source.writable) {
          const bindings = yield* boundPaths(ctx.source.pageDir);
          boundPath = bindings.get(binding);
        } else {
          boundPath = ctx.source.boundFilePaths.get(binding);
        }
        if (boundPath === undefined) return yield* notFound;
        const pathService = yield* Path.Path;
        const canonicalBound = yield* canonicalPath(boundPath).pipe(
          Effect.catchIf(isAbsentError, () => Effect.undefined),
        );
        if (canonicalBound === undefined) return yield* notFound;
        const rel = ctx.requestUrl.searchParams.get("path") ?? "";
        const canonicalCandidate = yield* canonicalPath(
          pathService.resolve(pathService.dirname(canonicalBound), rel),
        ).pipe(Effect.catchIf(isAbsentError, () => Effect.undefined));
        if (canonicalCandidate === undefined) return yield* notFound;
        const stateRoot = yield* canonicalPath(yield* stateHomeRoot()).pipe(
          Effect.catchIf(isAbsentError, () => Effect.succeed("")),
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
        return yield* besideFileResponse(canonicalCandidate);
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

        const bodyRes = yield* readJsonBody(request);
        if (Result.isFailure(bodyRes)) {
          return refuseEvent({}, bodyRes.failure, 400);
        }
        const posted = bodyRes.success;

        return yield* Effect.gen(function* () {
          if (!ctx.ownerSource.writable && posted["kind"] === "error") {
            return HttpServerResponse.empty({
              status: 204,
              headers: { "Content-Type": "application/json" },
            });
          }
          if (!ctx.source.writable) {
            return refuseEvent(posted, READ_ONLY_MESSAGE, 403);
          }
          const parsedRev = requestedViewRevision(
            ctx.requestUrl.searchParams,
            request.headers,
          );
          if (Result.isFailure(parsedRev)) {
            return refuseEvent(posted, parsedRev.failure, 400);
          }

          const [status, answer] = yield* acceptEvent(ctx.source.pageDir, posted, {
            onAppended: ctx.source.notifyChanged,
          });
          if (!answer.ok && answer.findings.length > 0) {
            ctx.noteEventFindings?.(answer.findings.map((f) => f.code));
          }
          const told = answer.ok
            ? answer
            : (JSON.parse(
                browserWords(JSON.stringify(answer), ctx.source.pageDir),
              ) as typeof answer);
          const wholeState = yield* ctx.source.stateFor(parsedRev.success);
          const sentState = yield* ctx.source.formatStateDelivery(wholeState, {
            heldBasis: request.headers["leaf-held-basis"],
            heldDataVersion: request.headers["leaf-data-version"],
          });

          return jsonOk(withState(told, wholeState, sentState), status, {
            "Leaf-Layer": wholeState.layer.identity,
          });
        }).pipe(
          Effect.catchCause((cause) => {
            if (Cause.hasInterruptsOnly(cause)) return Effect.interrupt;
            const error = Cause.squash(cause);
            const [status, body] = eventFault(
              posted,
              browserFault(error, ctx.source.pageDir),
            );
            return Effect.as(ctx.onFault?.(error) ?? Effect.void, jsonOk(body, status));
          }),
        );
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
        const bodyRes = yield* readJsonPost(request);
        if (Result.isFailure(bodyRes)) return bodyRes.failure;
        const written = yield* writeDraft(ctx.source.pageDir, bodyRes.success);
        yield* ctx.source.notifyDrafts({
          store: written.store,
          version: written.version,
        });
        return jsonOk(written);
      }).pipe(catchRefused(400)),
      { uninterruptible: true },
    );

    yield* router.add(
      "POST",
      "/api/reader",
      Effect.gen(function* () {
        const ctx = yield* PageRequest;
        const request = yield* HttpServerRequest.HttpServerRequest;
        const bodyRes = yield* readJsonPost(request);
        if (Result.isFailure(bodyRes)) return bodyRes.failure;
        if (!ctx.source.writable) {
          return HttpServerResponse.empty({
            status: 204,
            headers: { "Content-Type": "text/plain" },
          });
        }
        yield* observeReader(ctx.source.pageDir, bodyRes.success);
        return HttpServerResponse.empty({
          status: 204,
          headers: { "Content-Type": "text/plain" },
        });
      }).pipe(catchRefused(400)),
      { uninterruptible: true },
    );

    yield* router.add(
      "POST",
      "/api/interaction",
      Effect.gen(function* () {
        const ctx = yield* PageRequest;
        const request = yield* HttpServerRequest.HttpServerRequest;
        const bodyRes = yield* readJsonPost(request);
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
        const page = ctx.isSample ? ctx.pageRoot.slice(ctx.ownerRoot.length) : "/";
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
        const storedPath = yield* storeUploadedMedia(
          ctx.source.pageDir,
          parsed.success,
          request.headers["content-type"] ?? "",
        );
        yield* ctx.source.notifyChanged;
        return yield* encodeMediaUpload({ path: storedPath });
      }).pipe(
        Effect.catchTag("MediaUploadError", (err) => jsonError(err.reason, 400)),
        catchRefused(400),
      ),
      { uninterruptible: true },
    );

    yield* router.add(
      "POST",
      "/api/files/:name",
      Effect.gen(function* () {
        const ctx = yield* PageRequest;
        const request = yield* HttpServerRequest.HttpServerRequest;
        if (!ctx.source.writable) return yield* jsonError(READ_ONLY_MESSAGE, 403);
        const bodyRes = yield* readJsonPost(request);
        if (Result.isFailure(bodyRes)) return bodyRes.failure;
        const binding = (yield* HttpRouter.params)["name"] ?? "";
        const saved = yield* saveFile(ctx.source.pageDir, binding, bodyRes.success);
        yield* ctx.source.notifyChanged;
        return jsonOk(saved);
      }).pipe(
        Effect.catchTags({
          StaleFileError: (err) =>
            Effect.succeed(jsonOk({ error: err.message, current: err.current }, 409)),
          FileBindingError: (err) => jsonError(err.message, 400),
        }),
        catchRefused(400),
      ),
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
        const bodyRes = yield* readJsonPost(request);
        if (Result.isFailure(bodyRes)) return bodyRes.failure;
        const name = (yield* HttpRouter.params)["name"] ?? "";
        return jsonOk(
          yield* fetchConnection(ctx.source.pageDir, name, bodyRes.success),
        );
      }).pipe(
        Effect.catchTag("ConnectionError", (err) => jsonError(err.reason, err.status)),
      ),
      { uninterruptible: true },
    );

    yield* router.add(
      "POST",
      "/api/llm",
      Effect.gen(function* () {
        const ctx = yield* PageRequest;
        const request = yield* HttpServerRequest.HttpServerRequest;
        if (ctx.isSample || !ctx.source.writable) {
          return yield* jsonError("LLM access is available only in live pages.", 403);
        }
        const bodyRes = yield* readJsonPost(request);
        if (Result.isFailure(bodyRes)) return bodyRes.failure;
        const inference = yield* Inference;
        return jsonOk(
          yield* inference.generateForPage(ctx.source.pageDir, bodyRes.success),
        );
      }).pipe(
        Effect.catchTag("InferenceError", (err) =>
          jsonError(err.reason, err.status ?? 502),
        ),
      ),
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
        const bodyRes = yield* readJsonPost(request);
        if (Result.isFailure(bodyRes)) return bodyRes.failure;
        const decoded = Schema.decodeUnknownResult(SamplePostSchema)(bodyRes.success);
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

        const revNames = yield* ctx.source.revisionNames;
        const activeRev = yield* ctx.source.activeRevision;
        const revision =
          parsedRev.success !== undefined && revNames.has(parsedRev.success)
            ? parsedRev.success
            : activeRev;
        if (revision === null) {
          return yield* jsonError("sample requires an active parent revision", 400);
        }

        const inputs = yield* ctx.source.sampleInputs(revision);
        const sampleAsset =
          ctx.assetRoot !== undefined ? yield* ctx.assetRoot(revision) : null;
        const created = yield* ctx.liveSamples.create({
          parentDir: ctx.source.pageDir,
          executing: inputs.executing,
          events: inputs.events,
          data: inputs.data,
          templateId: template,
          messageId: message,
          source,
          assetRoot: sampleAsset,
        });
        const root = `${ctx.pageRoot}/api/samples/${created.id}`;
        return yield* encodeSampleCreate({
          url: `${root}/`,
          page: root.slice(ctx.ownerRoot.length),
        });
      }).pipe(catchRefused(400)),
      { uninterruptible: true },
    );

    yield* router.add("POST", "/*", jsonError("not found", 404, true));
  }),
);
