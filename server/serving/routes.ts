/**
 * Shared Effect `HttpRouter` for live pages, read-only previews, hosted
 * publications, and recursive capability-authorized child samples.
 */
import {
  Cause,
  Effect,
  type FileSystem,
  type Layer,
  Path,
  Result,
  Stream,
} from "effect";
import { Ndjson } from "effect/encoding";
import { HttpRouter, HttpServerRequest, HttpServerResponse } from "effect/http";
import { Inference } from "../agents/inference/index";
import { RefusedError } from "../platform/refusals";
import {
  appendObservations,
  clientInteractionRecords,
  keptInteractionEntries,
} from "../records/observations";
import { observeReader } from "../records/reader";
import { boundPaths, readFile, readShown, saveFile } from "../source/file-bindings";
import { readPageHistory } from "../source/page-history";
import { readTurns } from "../records/turns";
import { pageWork } from "../records/workflows";
import { RevisionCache, latestRevision } from "../source/revisions";
import { MEDIA_DIR, MEDIA_EXT_PATTERN, quotePath } from "../source/urls";
import {
  canonicalPath,
  isAbsentError,
  isWithinDir,
  statIfExists,
} from "../storage/files";
import { stateHomeRoot } from "../storage/state-home";
import { acceptAnswer, handOn } from "./answers";
import { API_ENDPOINTS, ServedAnswerOrRefusal } from "./api-schemas";
import {
  boundFileResponse,
  relativeFileResponse,
  initialState,
  resourceResponse,
  serveDocument,
  serveMediaOrDiskPath,
  servePageFile,
} from "./assets";
import { fetchConnection } from "./connections";
import {
  PageRequest,
  type PageRequestContext,
  browserFault,
  browserWords,
  catchRefused,
  decodeJsonSchema,
  decodeViewRevision,
  emptyPlain204,
  fromValidation,
  httpError,
  jsonError,
  jsonFor,
  jsonOk,
  notFound,
  parseQueryInt,
  readJsonObject,
  requestedViewRevision,
  requireLivePage,
  requireViewRevision,
  requestOpensTab,
  requireWritable,
} from "./context";
import { deliveredResource, deliveryAddress } from "./delivery";
import { writeDraft } from "./drafts";
import { acceptEvent, eventFault, eventRejection, withState } from "./event-endpoint";
import { IMMUTABLE_CACHE_CONTROL } from "./http-policy";
import { storeUploadedMedia } from "./media";
import { BROWSER_DIRS, LAYER_TOP_FILES, RENDER_PROBES_DIR } from "./runtime";
import {
  MAX_LOCAL_IMAGE_BYTES,
  MAX_POSTED_BYTES,
  NOT_READY_HTML,
  READ_ONLY_MESSAGE,
  readBoundedBody,
  readUploadedImage,
} from "./security";
import {
  ServedRefusal,
  ServedStaleFile,
  type ServedState,
  type ServedStateOrDelta,
} from "./served-state";
import { STREAM_HEADERS, buildStreamResponse } from "./sse";
import { readTrace } from "./trace";
import { REVISION_DOC_RE, VERSION_DOC_RE, revisionPath } from "../source/page-paths";

const deliverState = (
  ctx: PageRequestContext,
  state: ServedState,
  request: HttpServerRequest.HttpServerRequest,
): Effect.Effect<ServedStateOrDelta> =>
  Effect.map(
    ctx.source.formatStateDelivery(state, {
      stateKey: request.headers["leaf-state-key"],
      heldDataVersion: request.headers["leaf-data-version"],
    }),
    (delivered) => delivered as ServedStateOrDelta,
  );

const BROWSER_FILE_PATTERN =
  "(?:(?!\\.{1,2}/)[^/\\\\\\x00-\\x1f]+/)*(?!\\.{1,2}$)[^/\\\\\\x00-\\x1f]+";
const SERVED_PATH_RE = new RegExp(
  `^/(?:${[
    ...LAYER_TOP_FILES.map(RegExp.escape),
    `runtime/${BROWSER_FILE_PATTERN}(?:\\.js|\\.mjs|\\.css)`,
    `widgets/${BROWSER_FILE_PATTERN}(?:\\.js|\\.mjs)`,
    `vendor/${BROWSER_FILE_PATTERN}`,
    `${MEDIA_DIR}/[a-f0-9]{16}(?:${MEDIA_EXT_PATTERN})`,
    `versions/${VERSION_DOC_RE.source.slice(1, -1)}`,
    `revisions/${REVISION_DOC_RE.source.slice(1, -1)}`,
  ].join("|")})$`,
);
const PAGE_RESOURCE_RE = new RegExp(
  `^/(?:api|${BROWSER_DIRS.join("|")}|${MEDIA_DIR}|revisions|versions|${RENDER_PROBES_DIR})(?:/|$)|^/(?:${LAYER_TOP_FILES.map(RegExp.escape).join("|")})$`,
);

const refuseEvent = (
  posted: Readonly<Record<string, unknown>>,
  reason: string,
  status = 400,
): HttpServerResponse.HttpServerResponse => {
  const [st, body] = eventRejection(posted, new RefusedError({ reason }), status);
  return jsonFor(
    API_ENDPOINTS["POST /api/event"].response,
    body,
    st,
    st === 413 ? { Connection: "close" } : undefined,
  );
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
    // 1. Recursive child samples (capability-authorized before parent key gate;
    //    `HttpRouter` registers the bare `/api/samples/:segment` fallback automatically).
    yield* router.add(
      "*",
      "/api/samples/:segment/*",
      Effect.gen(function* () {
        const ctx = yield* PageRequest;
        const request = yield* HttpServerRequest.HttpServerRequest;
        const routeParams = yield* HttpRouter.params;
        const segment = routeParams["segment"] ?? "";
        const wildcard = routeParams["*"] ?? "";
        const inside = wildcard ? `/${wildcard}` : "/";
        const identity = segment.split("~", 1)[0]!;

        if (request.method === "OPTIONS") return emptyPlain204;

        const sample = yield* ctx.liveSamples.get(identity);
        if (sample === undefined) return yield* notFound;
        if (request.method === "POST" && inside === "/api/release") {
          yield* readBoundedBody(request);
          yield* ctx.liveSamples.release(identity);
          return jsonFor(
            API_ENDPOINTS["POST /api/samples/:segment/api/release"].response,
            {
              released: true,
            },
          );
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
          runScript: undefined,
          extraHead: undefined,
          assetRoot: sampleAsset,
        };
        return yield* ctx.dispatch(
          childCtx,
          request.modify({ url: `${quotePath(inside)}${ctx.requestUrl.search}` }),
        );
      }),
      { uninterruptible: true },
    );

    // 2. Document & immutable asset GET routes
    yield* router.add(
      "GET",
      "/",
      Effect.gen(function* () {
        const ctx = yield* PageRequest;
        const request = yield* HttpServerRequest.HttpServerRequest;

        const { state, answer } = yield* initialState(ctx, request, undefined);
        let revision: number | null;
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
          if (requestOpensTab(request))
            return HttpServerResponse.text(NOT_READY_HTML, {
              status: 404,
              contentType: "text/html; charset=utf-8",
            });
          return yield* httpError(
            "this page has no live revision yet: its index.html is missing or has an error",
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
        const assetRoot = `${ctx.pageRoot.replace(/\/+$/, "")}/${revisionPath(identity)}`;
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
        if (match === null) return yield* httpError("unknown revision resource", 404);
        const rev = Number.parseInt(match[1]!, 10);
        const names = yield* ctx.source.revisionNames;
        if (names.get(rev) !== doc) {
          return yield* httpError("unknown revision", 404);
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
          return yield* httpError(
            "not published yet; run `leaf page publish` first",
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

    // The runtime draws the tab's icon; this answers the browser's own request for one.
    // Firefox blocks an empty answer to a keyless request, from a sample's sandboxed tab,
    // and warns in the console.
    yield* router.add(
      "GET",
      "/favicon.ico",
      HttpServerResponse.text('<svg xmlns="http://www.w3.org/2000/svg"/>', {
        contentType: "image/svg+xml",
      }),
    );

    // 3. API GET routes
    yield* router.add(
      "GET",
      "/api/state",
      Effect.gen(function* () {
        const ctx = yield* PageRequest;
        const request = yield* HttpServerRequest.HttpServerRequest;
        const revision = yield* decodeViewRevision;
        const state = yield* ctx.source.stateFor(revision);
        const delivered = yield* deliverState(ctx, state, request);
        return jsonFor(API_ENDPOINTS["GET /api/state"].response, delivered, 200, {
          "Leaf-Layer": state.layer.identity,
        });
      }),
    );

    yield* router.add(
      "GET",
      "/api/stream",
      PageRequest.use((ctx) =>
        buildStreamResponse(ctx, ctx.requestUrl.searchParams.has("pages")),
      ),
    );

    yield* router.add(
      "GET",
      "/api/events",
      PageRequest.use((ctx) =>
        Effect.map(ctx.source.events, (events) =>
          jsonFor(API_ENDPOINTS["GET /api/events"].response, events),
        ),
      ),
    );

    yield* router.add(
      "GET",
      "/api/turns",
      Effect.gen(function* () {
        const ctx = yield* requireLivePage("Only a live page reads back its turns.");
        const events = yield* ctx.source.events;
        const revision = latestRevision(events);
        if (revision === null) return yield* notFound;
        const { reading } = yield* (yield* RevisionCache).load(
          ctx.source.pageDir,
          revision,
          events,
        );
        return jsonFor(
          API_ENDPOINTS["GET /api/turns"].response,
          readTurns(pageWork(events, reading, revision)),
        );
      }),
    );

    // What the page's views read of its private trace. Only the page's own server holds
    // one, and it answers a browser with the page's key.
    yield* router.add(
      "GET",
      "/api/trace",
      PageRequest.use((ctx) =>
        ctx.keyed && ctx.source.writable
          ? Effect.map(readTrace(ctx.source.pageDir), (rows) =>
              jsonFor(API_ENDPOINTS["GET /api/trace"].response, rows),
            )
          : notFound,
      ),
    );

    yield* router.add(
      "GET",
      "/api/history",
      Effect.gen(function* () {
        const ctx = yield* requireLivePage("Only a live page reads back its history.");
        const services = yield* Effect.context<
          FileSystem.FileSystem | Path.Path | RevisionCache
        >();
        return HttpServerResponse.stream(
          readPageHistory(ctx.source.pageDir, yield* ctx.source.events).pipe(
            Stream.pipeThroughChannel(Ndjson.encode()),
            Stream.provideContext(services),
          ),
          { contentType: "application/x-ndjson", headers: STREAM_HEADERS },
        );
      }),
    );

    yield* router.add(
      "GET",
      "/api/drafts",
      PageRequest.use((ctx) =>
        Effect.map(ctx.source.drafts, (drafts) =>
          jsonFor(API_ENDPOINTS["GET /api/drafts"].response, drafts),
        ),
      ),
    );

    yield* router.add(
      "GET",
      "/api/view",
      Effect.gen(function* () {
        const ctx = yield* PageRequest;
        const rev = yield* requireViewRevision;
        const raw = ctx.requestUrl.searchParams.get("through_seq");
        const through = raw
          ? yield* fromValidation(parseQueryInt(raw, "view sequence", 0))
          : undefined;
        return jsonFor(
          API_ENDPOINTS["GET /api/view"].response,
          yield* ctx.source.viewComparison(rev, through),
        );
      }).pipe(catchRefused(400)),
    );

    yield* router.add(
      "GET",
      "/api/files/:name",
      Effect.gen(function* () {
        const ctx = yield* PageRequest;
        if (!ctx.source.readsFiles) {
          return jsonFor(API_ENDPOINTS["GET /api/files/:name"].response, null);
        }
        const binding = (yield* HttpRouter.params)["name"] ?? "";
        return jsonFor(
          API_ENDPOINTS["GET /api/files/:name"].response,
          yield* readFile(ctx.source.pageDir, binding),
        );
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
    // it (`file-bindings.ts`), which usually stands in Leaf's state folder. The rest of
    // that folder stays unread, since it holds each page's connection credentials, which
    // a page's scripts never receive. Every answer is
    // sandboxed, so an SVG a README names, opened on its own, runs no script as the page.
    yield* router.add(
      "GET",
      "/api/files/:name/relative",
      Effect.gen(function* () {
        const ctx = yield* PageRequest;
        if (ctx.isSample || !ctx.keyed || !ctx.source.readsFiles)
          return yield* notFound;
        const binding = (yield* HttpRouter.params)["name"] ?? "";
        const boundPath = (yield* boundPaths(ctx.source.pageDir)).get(binding);
        if (boundPath === undefined) return yield* notFound;
        const pathService = yield* Path.Path;
        const canonicalBound = yield* canonicalPath(boundPath).pipe(
          Effect.catchIf(isAbsentError, () => Effect.undefined),
        );
        if (canonicalBound === undefined) return yield* notFound;
        // Only text names files. One bound to be downloaded, such as a Word document,
        // opens the way to nothing else.
        const isText = yield* readShown(ctx.source.pageDir, boundPath, "").pipe(
          Effect.as(true),
          Effect.catchTag("FileBindingError", ({ access }) => Effect.succeed(access)),
        );
        if (!isText) return yield* notFound;
        const rel = ctx.requestUrl.searchParams.get("path") ?? "";
        const canonicalCandidate = yield* canonicalPath(
          pathService.resolve(pathService.dirname(canonicalBound), rel),
        ).pipe(Effect.catchIf(isAbsentError, () => Effect.undefined));
        if (canonicalCandidate === undefined) return yield* notFound;
        const stateRoot = yield* canonicalPath(yield* stateHomeRoot()).pipe(
          Effect.catchIf(isAbsentError, () => Effect.succeed("")),
        );
        const { pageDir } = ctx.source;
        const inState = (target: string) =>
          stateRoot.length > 0 && isWithinDir(target, stateRoot);
        const reachable = isWithinDir(canonicalBound, pageDir)
          ? isWithinDir(canonicalCandidate, pageDir) &&
            (inState(pageDir) || !inState(canonicalCandidate))
          : !inState(canonicalCandidate);
        if (!reachable) return yield* notFound;
        const info = yield* statIfExists(canonicalCandidate);
        if (info?.type !== "File") return yield* notFound;
        return yield* relativeFileResponse(canonicalCandidate);
      }),
    );

    // 4. Page & media asset GET routes
    // A link to `/files/ID` downloads the file `leaf file bind` gave the page as ID. Any
    // other name there is a file of the page's own (`page/files/`), as the last route reads it.
    yield* router.add(
      "GET",
      "/files/:name",
      Effect.gen(function* () {
        const ctx = yield* PageRequest;
        const name = (yield* HttpRouter.params)["name"] ?? "";
        const bound =
          ctx.keyed && !ctx.isSample && ctx.source.writable
            ? (yield* boundPaths(ctx.source.pageDir)).get(name)
            : undefined;
        if (bound === undefined) return yield* servePageFile(`/page/files/${name}`);
        // A link put at the path since the bind leads to a file nobody bound.
        const canonical = yield* canonicalPath(bound).pipe(
          Effect.catchIf(isAbsentError, () => Effect.undefined),
        );
        return canonical === bound ? yield* boundFileResponse(bound) : yield* notFound;
      }),
    );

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

        const bodyRes = yield* Effect.result(readJsonObject);
        if (Result.isFailure(bodyRes)) {
          return refuseEvent({}, bodyRes.failure.message, bodyRes.failure.status);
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
            runScript: ctx.runScript,
          });
          if (!answer.ok && answer.findings.length > 0) {
            ctx.noteEventFindings?.(answer.findings.map((f) => f.code));
          }
          const wholeState = yield* ctx.source.stateFor(parsedRev.success);
          const sentState = yield* deliverState(ctx, wholeState, request);

          return jsonFor(
            API_ENDPOINTS["POST /api/event"].response,
            withState(answer, wholeState, sentState, ctx.source.pageDir),
            status,
            { "Leaf-Layer": wholeState.layer.identity },
          );
        }).pipe(
          Effect.catchCause((cause) => {
            if (Cause.hasInterruptsOnly(cause)) return Effect.interrupt;
            const error = Cause.squash(cause);
            const [status, body] = eventFault(
              posted,
              browserFault(error, ctx.source.pageDir),
            );
            return Effect.as(
              ctx.onFault?.(error) ?? Effect.void,
              jsonFor(API_ENDPOINTS["POST /api/event"].response, body, status),
            );
          }),
        );
      }),
      { uninterruptible: true },
    );

    yield* router.add(
      "POST",
      "/api/answer",
      Effect.gen(function* () {
        const ctx = yield* requireWritable;
        const answer = yield* decodeJsonSchema(
          API_ENDPOINTS["POST /api/answer"].request,
          "an answer names its question, choice and reading",
        );
        const [status, body] = yield* acceptAnswer(ctx.source.pageDir, answer, {
          onAppended: ctx.source.notifyChanged,
        });
        return body.ok
          ? jsonFor(API_ENDPOINTS["POST /api/answer"].response, { ok: true })
          : jsonFor(
              ServedRefusal,
              { error: browserWords(body.error, ctx.source.pageDir) },
              status,
            );
      }).pipe(catchRefused(400)),
      { uninterruptible: true },
    );

    yield* router.add(
      "POST",
      "/api/pages/:key/answer",
      Effect.gen(function* () {
        const ctx = yield* requireLivePage(
          "Another page's question can be answered only from a live page.",
        );
        const answer = yield* decodeJsonSchema(
          API_ENDPOINTS["POST /api/pages/:key/answer"].request,
          "an answer names its question, choice and reading",
        );
        const { key } = yield* HttpRouter.params;
        const page = key === undefined ? undefined : yield* ctx.source.otherPage(key);
        if (page === undefined) return yield* jsonError("That page has closed", 404);
        const said = yield* handOn(page, answer);
        return jsonFor(ServedAnswerOrRefusal, said.body, said.status);
      }).pipe(
        Effect.catchTags({
          HttpClientError: () => jsonError("That page's server didn't answer", 502),
          SchemaError: () => jsonError("That page's server didn't answer", 502),
        }),
      ),
      { uninterruptible: true },
    );

    yield* router.add(
      "POST",
      "/api/draft",
      Effect.gen(function* () {
        const ctx = yield* requireWritable;
        const body = yield* decodeJsonSchema(
          API_ENDPOINTS["POST /api/draft"].request,
          (err) => `invalid draft: ${err.message}`,
          { onExcessProperty: "error" },
        );
        const written = yield* writeDraft(ctx.source.pageDir, body);
        yield* ctx.source.notifyDrafts({
          store: written.store,
          version: written.version,
        });
        return jsonFor(API_ENDPOINTS["POST /api/draft"].response, written);
      }),
      { uninterruptible: true },
    );

    yield* router.add(
      "POST",
      "/api/reader",
      Effect.gen(function* () {
        const ctx = yield* PageRequest;
        const body = yield* decodeJsonSchema(
          API_ENDPOINTS["POST /api/reader"].request,
          (err) => `invalid reader snapshot: ${err.message}`,
          { onExcessProperty: "error" },
        );
        if (ctx.source.writable) {
          yield* observeReader(ctx.source.pageDir, body);
          // No watch hears this record, and the page's listing says whether it was opened.
          yield* ctx.source.notifyChanged;
        }
        return emptyPlain204;
      }),
      { uninterruptible: true },
    );

    yield* router.add(
      "POST",
      "/api/interaction",
      Effect.gen(function* () {
        const ctx = yield* PageRequest;
        const admitted = yield* decodeJsonSchema(
          API_ENDPOINTS["POST /api/interaction"].request,
          (err) => `interaction batch: ${err.message}`,
          { onExcessProperty: "error" },
        );
        if (ctx.ownerSource.writable) {
          const page = ctx.isSample ? ctx.pageRoot.slice(ctx.ownerRoot.length) : "/";
          const kept = yield* keptInteractionEntries(admitted.entries);
          yield* appendObservations(
            ctx.ownerSource.pageDir,
            clientInteractionRecords(admitted.tab, page, kept),
          ).pipe(Effect.ignore);
        }
        return emptyPlain204;
      }),
      { uninterruptible: true },
    );

    yield* router.add(
      "POST",
      "/api/media",
      Effect.gen(function* () {
        const ctx = yield* requireWritable;
        const request = yield* HttpServerRequest.HttpServerRequest;
        const media = yield* fromValidation(
          yield* readUploadedImage(
            request,
            ctx.release === null ? MAX_LOCAL_IMAGE_BYTES : MAX_POSTED_BYTES,
          ),
        );
        const storedPath = yield* storeUploadedMedia(
          ctx.source.pageDir,
          media,
          request.headers["content-type"] ?? "",
        );
        yield* ctx.source.notifyChanged;
        return jsonFor(API_ENDPOINTS["POST /api/media"].response, { path: storedPath });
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
        const ctx = yield* requireWritable;
        const body = yield* decodeJsonSchema(
          API_ENDPOINTS["POST /api/files/:name"].request,
          "Save requires only revision and text strings.",
          { onExcessProperty: "error" },
        );
        const binding = (yield* HttpRouter.params)["name"] ?? "";
        const saved = yield* saveFile(ctx.source.pageDir, binding, body);
        yield* ctx.source.notifyChanged;
        return jsonFor(API_ENDPOINTS["POST /api/files/:name"].response, saved);
      }).pipe(
        Effect.catchTags({
          StaleFileError: (err) =>
            Effect.succeed(
              jsonFor(
                ServedStaleFile,
                { error: err.message, current: err.current },
                409,
              ),
            ),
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
        const ctx = yield* requireLivePage(
          "HTTP connections are available only in live pages.",
        );
        const body = yield* decodeJsonSchema(
          API_ENDPOINTS["POST /api/connections/:name"].request,
          "Connection requests accept only a relative path starting with /.",
          { onExcessProperty: "error" },
        );
        const name = (yield* HttpRouter.params)["name"] ?? "";
        return jsonFor(
          API_ENDPOINTS["POST /api/connections/:name"].response,
          yield* fetchConnection(ctx.source.pageDir, name, body),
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
        const ctx = yield* requireLivePage(
          "LLM access is available only in live pages.",
        );
        const body = yield* decodeJsonSchema(
          API_ENDPOINTS["POST /api/llm"].request,
          "LLM requests accept only text input, optional text instructions, and a JSON Schema object.",
          { onExcessProperty: "error" },
        );
        const inference = yield* Inference;
        const result = yield* inference.generateForPage(ctx.source.pageDir, body);
        return jsonFor(API_ENDPOINTS["POST /api/llm"].response, {
          value: result.value,
          model: result.model,
          durationMs: result.durationMs,
          ...(result.apiDurationMs !== undefined
            ? { apiDurationMs: result.apiDurationMs }
            : {}),
          ...(result.costUsd !== undefined ? { costUsd: result.costUsd } : {}),
          usage: result.usage,
        });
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
        const requested = yield* decodeViewRevision;
        const payload = yield* decodeJsonSchema(
          API_ENDPOINTS["POST /api/samples"].request,
          "sample requires either a template id or source document",
        );

        const revNames = yield* ctx.source.revisionNames;
        const activeRev = yield* ctx.source.activeRevision;
        const revision =
          requested !== undefined && revNames.has(requested) ? requested : activeRev;
        if (revision === null) {
          return yield* httpError("sample requires an active parent revision", 400);
        }

        const inputs = yield* ctx.source.sampleInputs(revision);
        const sampleAsset =
          ctx.assetRoot !== undefined ? yield* ctx.assetRoot(revision) : null;
        const created = yield* ctx.liveSamples.create({
          parentDir: ctx.source.pageDir,
          executing: inputs.executing,
          events: inputs.events,
          data: inputs.data,
          templateId: payload.template ?? undefined,
          messageId: payload.message ?? undefined,
          source: payload.source ?? undefined,
          assetRoot: sampleAsset,
        });
        const root = `${ctx.pageRoot}/api/samples/${created.id}`;
        return jsonFor(API_ENDPOINTS["POST /api/samples"].response, {
          url: `${root}/`,
          page: root.slice(ctx.ownerRoot.length),
        });
      }).pipe(catchRefused(400)),
      { uninterruptible: true },
    );

    yield* router.add("POST", "/*", jsonError("not found", 404, true));
  }),
);
