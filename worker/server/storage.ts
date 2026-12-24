/**
 * Durable page-record commits, TAR snapshot restore, chunked uploads, drafts
 * CAS host, and in-process frozen HTTP response capture for the hosted website.
 */
import { BunHttpClient } from "@effect/platform-bun";
import {
  Clock,
  Context,
  Deferred,
  Duration,
  Effect,
  Exit,
  Fiber,
  FiberSet,
  FileSystem,
  Layer,
  Option,
  Path,
  type PlatformError,
  Ref,
  Schema,
  Scope,
  Semaphore,
  Stream,
} from "effect";
import {
  HttpClient,
  HttpClientError,
  HttpClientRequest,
  HttpRouter,
  HttpServerRequest,
  HttpServerResponse,
} from "effect/http";
import { unpackTar } from "modern-tar";
import type { Inference } from "../../server/agents/inference/index";
import type { Presence } from "../../server/agents/presence";
import { capturePageSnapshot } from "../../server/pages/snapshot";
import {
  FileLock,
  type FileLockError,
  type LockTimeoutError,
} from "../../server/platform/file-lock";
import { SERVER_LOCK, SERVING_LOCK, WAITER_LOCK } from "../../server/platform/leases";
import { RefusedError } from "../../server/platform/refusals";
import { concatBytes, readEnv } from "../../server/platform/util";
import {
  type HeldActivation,
  sourceStamp,
  withActivatedPage,
} from "../../server/records/activation";
import { type EventRecord, readEvents } from "../../server/records/events";
import type { EventRefusedError } from "../../server/records/findings";
import type { DuplicateEventIdError } from "../../server/records/transaction";
import {
  PageRequest,
  type PageRequestContext,
  requestedViewRevision,
} from "../../server/serving/context";
import { CACHE_CONTROL } from "../../server/serving/delivery";
import {
  DRAFTS_RECORD,
  DraftsHost,
  DraftsHostError,
  type DraftsHostReplaces,
  type DraftsStore,
  DraftsStoreSchema,
  readDrafts,
} from "../../server/serving/drafts";
import { makeSnapshotPageSource } from "../../server/serving/page-source";
import { PageRoutesLayer } from "../../server/serving/routes";
import { ServingRuntime } from "../../server/serving/runtime";
import { makeSampleRegistry } from "../../server/serving/samples";
import { shouldCarryDeliveryHeaders } from "../../server/serving/security";
import { PageServices } from "../../server/serving/service-record";
import type { WakeNotifier } from "../../server/serving/services";
import { DATA_SOURCE_RECORD } from "../../server/source/data";
import { FILE_BINDINGS_RECORD } from "../../server/source/file-bindings";
import {
  RevisionCache,
  latestRevision,
  versionRevisions,
} from "../../server/source/revisions";
import { MEDIA_DIR, safeUnquote } from "../../server/source/urls";
import {
  DATA_DIR,
  DRAFTS_FILE,
  DRAFTS_LOCK,
  FILE_BINDINGS_FILE,
  OBSERVATIONS_ARCHIVE_DIR,
  OBSERVATIONS_FILE,
  READER_FILE,
  STAGED_NAME_RE,
  canonicalPath,
  fileStamp,
  isAbsentError,
  isWithinDir,
  lstatIfExists,
  recordName,
  recordSince,
} from "../../server/storage/files";
import type { RecordCorruptError } from "../../server/storage/records";
import { sha256Hex } from "../../server/storage/state-home";
import {
  PUBLICATION,
  type SiteManifest,
  elapsedMs,
  faultFields,
  logAgent,
  publishedRevisionRoot,
  readSiteManifest,
  siteMetadata,
} from "./manifest";

export const CHUNK_BYTES = 1024 * 1024;
const UPLOADS = 8;
const RETRY_CAP: Duration.Duration = Duration.seconds(60);
const STORE_REQUEST_TIMEOUT: Duration.Duration = Duration.seconds(60);

/**
 * Per-process or separately persisted page-directory entries excluded from
 * durable page directory records.
 */
const UNRECORDED: ReadonlySet<string> = new Set([
  WAITER_LOCK,
  SERVING_LOCK,
  READER_FILE,
  DRAFTS_LOCK,
  "service.json",
  SERVER_LOCK,
  "preview.json",
  OBSERVATIONS_FILE,
  OBSERVATIONS_ARCHIVE_DIR,
  DRAFTS_FILE,
]);

export class PageStoreRefusedError extends Schema.TaggedError<
  PageStoreRefusedError,
  { readonly brand: unique symbol }
>()("PageStoreRefusedError", {
  path: Schema.String,
  status: Schema.Int,
  reason: Schema.String,
}) {
  override get message(): string {
    return `${this.path} answered ${this.status}: ${this.reason}`;
  }
}

export class RestoreCorruptError extends Schema.TaggedError<
  RestoreCorruptError,
  { readonly brand: unique symbol }
>()("RestoreCorruptError", {
  message: Schema.String,
}) {}

const ChunkFileRefSchema = Schema.Struct({
  chunks: Schema.Array(Schema.String),
  modified: Schema.Finite,
});

const RestoreSnapshotSchema = Schema.Struct({
  records: Schema.Record(
    Schema.String,
    Schema.Record(Schema.String, ChunkFileRefSchema),
  ),
  drafts: Schema.Record(Schema.String, Schema.Unknown),
});

const PrepareResponseSchema = Schema.Struct({
  identity: Schema.String,
  missing: Schema.Array(Schema.String),
});

const DraftsStoreWireSchema = Schema.Struct({
  store: Schema.String.check(Schema.isMinLength(1)),
  version: Schema.Finite.check(Schema.isInt()).check(Schema.isGreaterThanOrEqualTo(0)),
  drafts: DraftsStoreSchema.fields.drafts,
  cancelled: Schema.optionalKey(Schema.Record(Schema.String, Schema.Literal(true))),
});

const SaveDraftsResponseSchema = Schema.Struct({
  drafts: Schema.NullOr(DraftsStoreWireSchema),
});

const textDecoder = new TextDecoder("utf-8", { fatal: true });

export type StorageError =
  | PageStoreRefusedError
  | RestoreCorruptError
  | HttpClientError.HttpClientError
  | RefusedError
  | DraftsHostError
  | RecordCorruptError
  | EventRefusedError
  | DuplicateEventIdError
  | FileLockError
  | LockTimeoutError
  | PlatformError.PlatformError;

export type PublicationRuntimeServices =
  | FileSystem.FileSystem
  | Path.Path
  | FileLock
  | RevisionCache
  | ServingRuntime
  | Presence
  | PageServices
  | Inference
  | WakeNotifier
  | HttpClient.HttpClient;

/**
 * `HttpClient` layer honoring `CODEX_CA_CERTIFICATE` for Cloudflare's outbound
 * HTTPS inspection proxy.
 */
export const pageStoreHttpClientLayer: Layer.Layer<
  HttpClient.HttpClient,
  PlatformError.PlatformError,
  FileSystem.FileSystem
> = Layer.unwrap(
  Effect.gen(function* () {
    const certPath = yield* readEnv("CODEX_CA_CERTIFICATE");
    if (certPath === undefined) {
      return BunHttpClient.layerOptions({ proxy: false });
    }
    const fs = yield* FileSystem.FileSystem;
    const ca = yield* fs.readFileString(certPath);
    return BunHttpClient.layerOptions({ tls: { ca }, proxy: false });
  }),
);

const decodeDraftsStore = (
  raw: unknown,
): Effect.Effect<DraftsStore, RestoreCorruptError> =>
  Schema.decodeUnknownEffect(DraftsStoreWireSchema)(raw).pipe(
    Effect.map((decoded) => ({
      store: decoded.store,
      version: decoded.version,
      drafts: decoded.drafts,
      cancelled: decoded.cancelled ?? {},
    })),
    Effect.mapError(
      (err) => new RestoreCorruptError({ message: `invalid stored drafts: ${err.message}` }),
    ),
  );

const storeRequest = Effect.fn("storage.storeRequest")(function* (
  storeUrl: string,
  path: string,
  release: string,
  payload?: Readonly<Record<string, unknown>> | Uint8Array,
): Effect.fn.Return<
  Uint8Array,
  PageStoreRefusedError | HttpClientError.HttpClientError,
  HttpClient.HttpClient
> {
  const client = yield* HttpClient.HttpClient;
  const url = `${storeUrl.replace(/\/+$/, "")}${path}`;
  const isBinary = path.startsWith("/blobs/");

  let req =
    payload !== undefined ? HttpClientRequest.put(url) : HttpClientRequest.get(url);
  req = req.pipe(
    HttpClientRequest.setHeader("Leaf-Release", release),
    HttpClientRequest.setHeader(
      "Content-Type",
      isBinary ? "application/octet-stream" : "application/json",
    ),
  );
  if (payload instanceof Uint8Array) {
    req = HttpClientRequest.bodyUint8Array(req, payload, "application/octet-stream");
  } else if (payload !== undefined) {
    req = HttpClientRequest.bodyJsonUnsafe(req, payload);
  }

  return yield* Effect.scoped(
    Effect.gen(function* () {
      const response = yield* client.execute(req).pipe(
        Effect.timeoutOrElse({
          duration: STORE_REQUEST_TIMEOUT,
          orElse: () =>
            Effect.fail(
              new PageStoreRefusedError({
                path,
                status: 504,
                reason: "page store request timed out",
              }),
            ),
        }),
      );
      if (response.status < 200 || response.status >= 300) {
        const reason = (yield* response.text.pipe(Effect.orElseSucceed(() => ""))).trim();
        return yield* new PageStoreRefusedError({
          path,
          status: response.status,
          reason,
        });
      }
      if (response.status === 204) {
        return new Uint8Array(0);
      }
      return new Uint8Array(yield* response.arrayBuffer);
    }),
  );
});

const decodeJsonBytes = <A, I>(
  bytes: Uint8Array,
  schema: Schema.Codec<A, I>,
  label: string,
): Effect.Effect<A, RestoreCorruptError> =>
  Effect.try({
    try: () => JSON.parse(textDecoder.decode(bytes)) as unknown,
    catch: (cause) =>
      new RestoreCorruptError({
        message: `${label} is not valid JSON: ${cause instanceof Error ? cause.message : String(cause)}`,
      }),
  }).pipe(
    Effect.flatMap((parsed) =>
      Schema.decodeUnknownEffect(schema)(parsed).pipe(
        Effect.mapError(
          (err) => new RestoreCorruptError({ message: `${label}: ${err.message}` }),
        ),
      ),
    ),
  );

const chunkBytes = (
  data: Uint8Array,
  blobs: Map<string, Uint8Array>,
): { readonly chunks: ReadonlyArray<string> } => {
  const chunks: Array<string> = [];
  for (let offset = 0; offset < data.byteLength; offset += CHUNK_BYTES) {
    const slice = data.subarray(offset, Math.min(offset + CHUNK_BYTES, data.byteLength));
    const digest = sha256Hex(slice);
    if (!blobs.has(digest)) {
      blobs.set(digest, slice);
    }
    chunks.push(digest);
  }
  return { chunks };
};

const pageDirectory = Effect.fnUntraced(function* (
  canonicalSiteRoot: string,
  manifest: SiteManifest,
  root: string,
): Effect.fn.Return<
  string,
  RefusedError | PlatformError.PlatformError,
  FileSystem.FileSystem | Path.Path
> {
  const pathService = yield* Path.Path;
  const entry = manifest.pages[root];
  if (entry === undefined) {
    return yield* new RefusedError({ reason: `unknown site page root ${root}` });
  }
  const resolved = pathService.resolve(canonicalSiteRoot, entry.directory);
  if (!isWithinDir(resolved, canonicalSiteRoot)) {
    return yield* new RefusedError({
      reason: "stored page directory escapes site root",
    });
  }
  return resolved;
});

const downloadSnapshot = Effect.fn("storage.downloadSnapshot")(function* (
  storeUrl: string,
  release: string,
): Effect.fn.Return<
  {
    readonly snapshot: typeof RestoreSnapshotSchema.Type;
    readonly blobs: ReadonlyMap<string, Uint8Array>;
  },
  PageStoreRefusedError | RestoreCorruptError | HttpClientError.HttpClientError,
  HttpClient.HttpClient
> {
  const tarBytes = yield* storeRequest(storeUrl, "/records", release);
  const entries = yield* Effect.tryPromise({
    try: () => unpackTar(tarBytes),
    catch: (cause) =>
      new RestoreCorruptError({
        message: `corrupt page restore TAR: ${cause instanceof Error ? cause.message : String(cause)}`,
      }),
  });
  const first = entries[0];
  if (first === undefined || first.header.name !== "records.json" || first.data === undefined) {
    return yield* new RestoreCorruptError({
      message: "page restore snapshot has no records",
    });
  }
  const snapshot = yield* decodeJsonBytes(
    first.data,
    RestoreSnapshotSchema,
    "page restore records.json",
  );
  const blobs = new Map<string, Uint8Array>();
  for (let i = 1; i < entries.length; i++) {
    const entry = entries[i]!;
    const data = entry.data ?? new Uint8Array(0);
    if (sha256Hex(data) !== entry.header.name) {
      return yield* new RestoreCorruptError({
        message: `page restore snapshot chunk ${entry.header.name} digest mismatch`,
      });
    }
    blobs.set(entry.header.name, data);
  }
  for (const record of Object.values(snapshot.records)) {
    for (const content of Object.values(record)) {
      for (const digest of content.chunks) {
        if (!blobs.has(digest)) {
          return yield* new RestoreCorruptError({
            message: "page restore snapshot is missing referenced chunks",
          });
        }
      }
    }
  }
  return { snapshot, blobs };
});

/** Whether `relPosix` inside a page directory belongs in durable page records. */
const isRecordedPath = (relPosix: string): boolean => {
  if (relPosix.length === 0) return false;
  const parts = relPosix.split("/");
  const base = parts[parts.length - 1]!;
  if (STAGED_NAME_RE.test(base)) return false;
  return !UNRECORDED.has(recordName(parts[0]!));
};

/**
 * Every regular file in `pageDir` that a durable record carries, in sorted
 * relative POSIX path order. Fails on unreadable directories so partial
 * records are never committed.
 */
const recordFiles = Effect.fn("storage.recordFiles")(function* (
  pageDir: string,
): Effect.fn.Return<
  ReadonlyArray<{ readonly relPath: string; readonly fullPath: string }>,
  PlatformError.PlatformError,
  FileSystem.FileSystem | Path.Path
> {
  const fs = yield* FileSystem.FileSystem;
  const pathService = yield* Path.Path;

  const stale = new Set<string>(
    yield* FILE_BINDINGS_RECORD.others(pathService.join(pageDir, FILE_BINDINGS_FILE)),
  );
  const dataDir = pathService.join(pageDir, DATA_DIR);
  const dataEntries = yield* fs
    .readDirectory(dataDir)
    .pipe(Effect.catchIf(isAbsentError, () => Effect.succeed([] as Array<string>)));
  for (const name of dataEntries) {
    const since = recordSince(name);
    if (
      since !== undefined &&
      since !== DATA_SOURCE_RECORD.since &&
      recordName(name).endsWith(".json")
    ) {
      stale.add(pathService.join(dataDir, name));
    }
  }

  const found: Array<{ readonly relPath: string; readonly fullPath: string }> = [];

  const walk = Effect.fnUntraced(function* (
    dirPath: string,
    relPrefix: string,
  ): Effect.fn.Return<
    void,
    PlatformError.PlatformError,
    FileSystem.FileSystem | Path.Path
  > {
    const entries = yield* fs
      .readDirectoryEntries(dirPath)
      .pipe(Effect.catchIf(isAbsentError, () => Effect.succeed([] as const)));
    for (const entry of entries) {
      const fullPath = pathService.join(dirPath, entry.name);
      const relPath = relPrefix.length > 0 ? `${relPrefix}/${entry.name}` : entry.name;
      if (!isRecordedPath(relPath) || stale.has(fullPath)) continue;
      const info = yield* lstatIfExists(fullPath);
      if (info === undefined) continue;
      if (info.type === "Directory") {
        yield* walk(fullPath, relPath);
      } else if (info.type === "File") {
        found.push({ relPath, fullPath });
      }
    }
  });

  yield* walk(pageDir, "");
  found.sort((a, b) => (a.relPath < b.relPath ? -1 : a.relPath > b.relPath ? 1 : 0));
  return found;
});

/** Digest of every recorded file's path and metadata stamp (excluding `ctime`). */
const currentPageReading = Effect.fn("storage.currentPageReading")(function* (
  pageDir: string,
): Effect.fn.Return<
  string,
  PlatformError.PlatformError,
  FileSystem.FileSystem | Path.Path
> {
  const files = yield* recordFiles(pageDir);
  const stamps: Array<readonly [string, string | null]> = [];
  for (const file of files) {
    stamps.push([file.relPath, yield* fileStamp(file.fullPath)]);
  }
  return sha256Hex(JSON.stringify(stamps));
});

const lastSeq = (events: ReadonlyArray<EventRecord>): number =>
  events.length > 0 ? events[events.length - 1]!.seq : 0;

const captureRecord = Effect.fn("storage.captureRecord")(function* (
  pageDir: string,
  blobs: Map<string, Uint8Array>,
): Effect.fn.Return<
  Record<string, { readonly chunks: ReadonlyArray<string>; readonly modified: number }>,
  PlatformError.PlatformError,
  FileSystem.FileSystem | Path.Path
> {
  const fs = yield* FileSystem.FileSystem;
  const files = yield* recordFiles(pageDir);
  const record: Record<
    string,
    { readonly chunks: ReadonlyArray<string>; readonly modified: number }
  > = {};
  for (const file of files) {
    const readRes = yield* Effect.gen(function* () {
      const info = yield* fs.stat(file.fullPath);
      if (info.type !== "File") return undefined;
      const data = yield* fs.readFile(file.fullPath);
      const modified = Option.match(info.mtime, {
        onNone: () => 0,
        onSome: (date) => date.getTime() / 1_000,
      });
      return { data, modified };
    }).pipe(Effect.catchIf(isAbsentError, () => Effect.undefined));
    if (readRes === undefined) continue;
    record[file.relPath] = {
      ...chunkBytes(readRes.data, blobs),
      modified: readRes.modified,
    };
  }
  return record;
});

const captureResponses = Effect.fn("storage.captureResponses")(function* (
  tx: Parameters<Parameters<typeof withActivatedPage>[1]>[0]["tx"],
  activationError: string | null,
  manifest: SiteManifest,
  root: string,
  blobs: Map<string, Uint8Array>,
  routerEffect: Effect.Effect<
    HttpServerResponse.HttpServerResponse,
    unknown,
    | PageRequest
    | HttpServerRequest.HttpServerRequest
    | Scope.Scope
    | FileSystem.FileSystem
    | Path.Path
    | FileLock
    | PageServices
    | RevisionCache
    | Inference
    | WakeNotifier
  >,
): Effect.fn.Return<
  Record<
    string,
    {
      readonly headers: Readonly<Record<string, string>>;
      readonly chunks: ReadonlyArray<string>;
    }
  >,
  StorageError,
  PublicationRuntimeServices
> {
  const fs = yield* FileSystem.FileSystem;
  const pathService = yield* Path.Path;
  const runtime = yield* ServingRuntime;
  const revisionCache = yield* RevisionCache;
  const pageServices = yield* PageServices;

  const pageDir = tx.pageDir;
  const revision = latestRevision(tx.events);
  if (revision === null) {
    return yield* new RefusedError({ reason: `${pageDir} has no active revision` });
  }
  const loaded = yield* revisionCache.load(pageDir, revision, tx.events);
  const frozenDrafts = yield* readDrafts(pageDir);
  const preview = yield* pageServices
    .readPreview(pageDir)
    .pipe(Effect.orElseSucceed(() => undefined));

  const captured = yield* capturePageSnapshot(
    pageDir,
    loaded.reading.document,
    revision,
    {
      url: `/revisions/${loaded.name}.html`,
      tx,
      process: false,
      publication: PUBLICATION,
      preview,
      release: manifest.release,
      drafts: frozenDrafts,
      sourceError: activationError,
    },
  );
  const snapshotSource = makeSnapshotPageSource(captured.sourceInput);
  const pageEntry = manifest.pages[root]!;
  const pageRoot = root === "/" ? "" : root;
  const serverId = `website-${manifest.release}`;

  const paths = new Set<string>(["", "api/state", "api/drafts", "registry.json"]);
  if (captured.state.activity.answers.length === 0) {
    paths.add("api/news");
  }
  for (const [rev, name] of captured.sourceInput.revisionNames) {
    paths.add(`api/state?revision=${rev}`);
    paths.add(`revisions/${name}`);
    const edgeRoot = yield* publishedRevisionRoot(snapshotSource, pageEntry, rev);
    if (edgeRoot !== null) continue;
    const exec = yield* snapshotSource.executingFor(rev);
    const served = `revisions/${exec.identity}`;
    for (const logical of new Set([
      ...exec.resources.keys(),
      ...Object.keys(exec.widgetAliases),
    ])) {
      if (!logical.startsWith(`/${MEDIA_DIR}/`)) {
        paths.add(`${served}${logical}`);
      }
    }
  }
  for (const version of versionRevisions(captured.sourceInput.events).keys()) {
    paths.add(`versions/v${version}.html`);
  }
  const mediaEntries = yield* fs
    .readDirectoryEntries(pathService.join(pageDir, MEDIA_DIR))
    .pipe(Effect.catchIf(isAbsentError, () => Effect.succeed([] as const)));
  for (const entry of mediaEntries) {
    if (entry.type === "File") {
      paths.add(`${MEDIA_DIR}/${entry.name}`);
    }
  }

  const shutdownSignal = yield* Deferred.make<void>();
  const emptySamples = yield* Effect.scoped(
    makeSampleRegistry(() => Effect.succeed(snapshotSource)),
  );
  const extraHead = siteMetadata(pageRoot, pageEntry);
  const extraDeliveryHeaders = {
    "Leaf-Session": "active",
    "Leaf-Release": manifest.release,
  } as const;

  const result: Record<
    string,
    {
      readonly headers: Readonly<Record<string, string>>;
      readonly chunks: ReadonlyArray<string>;
    }
  > = {};

  for (const relPath of [...paths].sort()) {
    const fullUrl = new URL(`${pageRoot}/${relPath}`, "https://leaf.page");
    const insidePath = `/${relPath.split("?", 1)[0]!}`;
    const decodedInside = safeUnquote(insidePath);
    const rawRequest = HttpServerRequest.fromWeb(new Request(fullUrl.toString()));
    const routedRequest = rawRequest.modify({ url: `${insidePath}${fullUrl.search}` });

    const ctx: PageRequestContext = {
      source: snapshotSource,
      ownerSource: snapshotSource,
      liveSamples: emptySamples,
      mode: "publication",
      pageRoot,
      ownerRoot: pageRoot,
      pageScope: "",
      isSample: false,
      keyed: false,
      release: manifest.release,
      requestUrl: fullUrl,
      runtime,
      serverId,
      token: "",
      shutdownSignal,
      onAdmitted: undefined,
      extraHead,
      extraDeliveryHeaders,
      documentAssetRoot: (rev) =>
        publishedRevisionRoot(snapshotSource, pageEntry, rev),
      sampleAssetRoot: (rev) =>
        publishedRevisionRoot(snapshotSource, pageEntry, rev),
      dispatch: () => Effect.succeed(HttpServerResponse.empty({ status: 404 })),
    };

    let response = yield* Effect.scoped(
      routerEffect.pipe(
        Effect.provideService(PageRequest, ctx),
        Effect.provideService(HttpServerRequest.HttpServerRequest, routedRequest),
      ),
    ).pipe(
      Effect.mapError((err) =>
        new RefusedError({
          reason: `cannot publish saved page response ${relPath}: ${err instanceof Error ? err.message : String(err)}`,
        }),
      ),
    );

    if (response.status !== 200) {
      return yield* new RefusedError({
        reason: `cannot publish saved page response ${relPath}: ${response.status}`,
      });
    }

    if (response.headers["cache-control"] === undefined) {
      response = HttpServerResponse.setHeader(response, "Cache-Control", CACHE_CONTROL);
    }
    response = HttpServerResponse.setHeader(response, "X-Content-Type-Options", "nosniff");
    if (shouldCarryDeliveryHeaders(decodedInside)) {
      let layerHeader = response.headers["leaf-layer"];
      if (layerHeader === undefined) {
        const parsedRev = requestedViewRevision(fullUrl.searchParams, routedRequest.headers);
        const targetRev =
          parsedRev._tag === "Success" && parsedRev.success !== undefined
            ? parsedRev.success
            : revision;
        layerHeader = (yield* snapshotSource.layerFor(targetRev)).identity;
      }
      response = HttpServerResponse.setHeaders(response, {
        "Leaf-Session": "active",
        "Leaf-Release": manifest.release,
        "Leaf-Server": serverId,
        "Leaf-Layer": layerHeader,
      });
    }

    const webRes = HttpServerResponse.toWeb(response);
    const bodyBytes = new Uint8Array(
      yield* Effect.promise(() => webRes.arrayBuffer()),
    );
    const headers: Record<string, string> = {};
    webRes.headers.forEach((value, key) => {
      headers[key] = value;
    });
    result[relPath] = {
      headers,
      ...chunkBytes(bodyBytes, blobs),
    };
  }

  return result;
});

const storePublication = Effect.fn("storage.storePublication")(function* (
  storeUrl: string,
  release: string,
  publication: Readonly<Record<string, unknown>>,
  blobs: ReadonlyMap<string, Uint8Array>,
): Effect.fn.Return<
  void,
  PageStoreRefusedError | RestoreCorruptError | HttpClientError.HttpClientError,
  HttpClient.HttpClient
> {
  const preparedBytes = yield* storeRequest(storeUrl, "/prepare", release, publication);
  const prepared = yield* decodeJsonBytes(
    preparedBytes,
    PrepareResponseSchema,
    "page store /prepare response",
  );
  yield* Effect.forEach(
    prepared.missing,
    (digest) =>
      Effect.gen(function* () {
        const data = blobs.get(digest);
        if (data === undefined) {
          return yield* new RestoreCorruptError({
            message: `missing chunk ${digest} during upload`,
          });
        }
        yield* storeRequest(storeUrl, `/blobs/${digest}`, release, data);
      }),
    { concurrency: UPLOADS, discard: true },
  );
  yield* storeRequest(storeUrl, "/publication", release, {
    root: publication["root"],
    identity: prepared.identity,
  });
});

interface TrackedPage {
  published: string | null;
  savedSeq: number;
  heldActivation: HeldActivation | null;
  readonly lock: Semaphore.Semaphore;
  followed: boolean;
}

export interface PublicationsService {
  readonly open: (
    pageDir: string,
    changes?: Effect.Effect<Stream.Stream<void>, never, Scope.Scope>,
  ) => Effect.Effect<boolean, PlatformError.PlatformError>;
  readonly settle: (
    pageDir: string,
    options?: { readonly wait?: boolean | undefined },
  ) => Effect.Effect<void, StorageError>;
  readonly holdDrafts: (
    pageDir: string,
    drafts: DraftsStore,
    replaces: DraftsHostReplaces | null,
  ) => Effect.Effect<DraftsStore | null, DraftsHostError>;
  readonly close: Effect.Effect<void>;
}

/**
 * Keeps the Durable Object page store synchronized with every modified page in
 * the hosted container and serves as its `DraftsHost`.
 */
export class Publications extends Context.Service<Publications, PublicationsService>()(
  "leaf/worker/server/Publications",
) {}

/** Adapt a `PublicationsService` into the canonical `DraftsHost` layer. */
export const draftsHostFromPublications = (
  publications: PublicationsService,
): Layer.Layer<DraftsHost> =>
  Layer.succeed(
    DraftsHost,
    DraftsHost.of({
      holdDrafts: publications.holdDrafts,
    }),
  );

export interface MakePublicationsOptions {
  readonly storeUrl?: string | undefined;
  readonly retryBase?: Duration.Input | undefined;
  readonly retryCap?: Duration.Input | undefined;
}

/**
 * Construct a scoped `PublicationsService` for `siteRoot`. Closing its `Scope`
 * stops all watchers and flushes every opened page's latest edits before exit.
 */
export const makePublications = Effect.fn("storage.makePublications")(function* (
  siteRoot: string,
  restored: ReadonlySet<string> = new Set(),
  options: MakePublicationsOptions = {},
): Effect.fn.Return<
  PublicationsService,
  RefusedError | PlatformError.PlatformError,
  Scope.Scope | PublicationRuntimeServices
> {
  const scope = yield* Scope.Scope;
  const fs = yield* FileSystem.FileSystem;
  const pathService = yield* Path.Path;
  const envStoreUrl = options.storeUrl ?? (yield* readEnv("LEAF_PAGE_STORE_URL"));
  if (envStoreUrl === undefined) {
    return yield* new RefusedError({
      reason: "LEAF_PAGE_STORE_URL is not set",
    });
  }
  const storeUrl = envStoreUrl;
  const retryBaseMs = Duration.toMillis(
    Duration.fromInputUnsafe(options.retryBase ?? Duration.seconds(1)),
  );
  const retryCapMs = Duration.toMillis(
    Duration.fromInputUnsafe(options.retryCap ?? RETRY_CAP),
  );

  const canonicalSiteRoot = yield* canonicalPath(siteRoot);
  const manifest = yield* readSiteManifest(canonicalSiteRoot);
  const rootsByDir = new Map<string, string>();
  for (const root of Object.keys(manifest.pages)) {
    const dir = yield* pageDirectory(canonicalSiteRoot, manifest, root);
    const canonicalDir = yield* canonicalPath(dir).pipe(
      Effect.catchIf(isAbsentError, () => Effect.succeed(dir)),
    );
    rootsByDir.set(canonicalDir, root);
  }

  const routerEffect = yield* HttpRouter.toHttpEffect(PageRoutesLayer);
  const deps = yield* Effect.context<PublicationRuntimeServices>();
  const provideAll = <A, E>(
    effect: Effect.Effect<A, E, PublicationRuntimeServices>,
  ): Effect.Effect<A, E> => Effect.provideContext(effect, deps);

  const pages = new Map<string, TrackedPage>();
  const metaLock = yield* Semaphore.make(1);
  const closingSignal = yield* Deferred.make<void>();
  const closedRef = yield* Ref.make(false);
  const followers = yield* FiberSet.make<void, never>();

  const getOrInitPage = (pageDir: string): Effect.Effect<TrackedPage, PlatformError.PlatformError> =>
    metaLock.withPermit(
      Effect.gen(function* () {
        const existing = pages.get(pageDir);
        if (existing !== undefined) return existing;
        const root = rootsByDir.get(pageDir)!;
        const wasRestored = restored.has(root);
        const reading = wasRestored ? null : yield* provideAll(currentPageReading(pageDir));
        const events = yield* provideAll(readEvents(pageDir)).pipe(
          Effect.orElseSucceed((): ReadonlyArray<EventRecord> => []),
        );
        const created: TrackedPage = {
          published: reading,
          savedSeq: lastSeq(events),
          heldActivation: null,
          lock: yield* Semaphore.make(1),
          followed: false,
        };
        pages.set(pageDir, created);
        return created;
      }),
    );

  const holdDrafts: PublicationsService["holdDrafts"] = Effect.fn(
    "Publications.holdDrafts",
  )(function* (pageDir, drafts, replaces) {
    const canonicalDir = yield* provideAll(canonicalPath(pageDir)).pipe(
      Effect.orElseSucceed(() => pageDir),
    );
    const root = rootsByDir.get(canonicalDir);
    if (root === undefined) return drafts;
    const rawBytes = yield* provideAll(
      storeRequest(storeUrl, "/drafts", manifest.release, {
        root,
        replaces,
        drafts,
      }),
    ).pipe(
      Effect.mapError(
        (err) => new DraftsHostError({ message: err.message }),
      ),
    );
    const decoded = yield* decodeJsonBytes(
      rawBytes,
      SaveDraftsResponseSchema,
      "page store /drafts response",
    ).pipe(Effect.mapError((err) => new DraftsHostError({ message: err.message })));
    if (decoded.drafts === null) return null;
    return {
      store: decoded.drafts.store,
      version: decoded.drafts.version,
      drafts: decoded.drafts.drafts,
      cancelled: decoded.drafts.cancelled ?? {},
    };
  });

  const draftsLayer = Layer.succeed(
    DraftsHost,
    DraftsHost.of({ holdDrafts }),
  );

  const publishLocked = (
    pageDir: string,
    root: string,
    page: TrackedPage,
  ): Effect.Effect<void, StorageError> =>
    provideAll(
      Effect.gen(function* () {
        const readingBefore = yield* currentPageReading(pageDir);
        if (page.published === readingBefore) return;
        page.published = null;

        const blobs = new Map<string, Uint8Array>();
        const { publication, reading, capturedSeq, covered, nextHeld } =
          yield* withActivatedPage(
            pageDir,
            (ctx) =>
              Effect.gen(function* () {
                const readingNow = yield* currentPageReading(pageDir);
                const record = yield* captureRecord(pageDir, blobs);
                const responses = yield* captureResponses(
                  ctx.tx,
                  ctx.activation.error,
                  manifest,
                  root,
                  blobs,
                  routerEffect,
                );
                const afterStamp = yield* sourceStamp(pageDir);
                const stillCovered = ctx.held !== null && afterStamp === ctx.stamp;
                return {
                  publication: { root, record, responses },
                  reading: readingNow,
                  capturedSeq: lastSeq(ctx.tx.events),
                  covered: stillCovered,
                  nextHeld: ctx.held,
                };
              }),
            { held: page.heldActivation ?? undefined },
          );
        page.heldActivation = nextHeld;

        yield* storePublication(storeUrl, manifest.release, publication, blobs);
        page.savedSeq = capturedSeq;
        if (covered) {
          page.published = reading;
        }
      }).pipe(Effect.provide(draftsLayer)),
    );

  const settle: PublicationsService["settle"] = Effect.fn("Publications.settle")(
    function* (pageDir, settleOptions) {
      const wait = settleOptions?.wait ?? true;
      const canonicalDir = yield* provideAll(canonicalPath(pageDir));
      const root = rootsByDir.get(canonicalDir);
      if (root === undefined) return;
      const page = yield* getOrInitPage(canonicalDir);

      if (!wait) {
        const acquired = yield* page.lock.takeIfAvailable(1);
        if (acquired) {
          yield* publishLocked(canonicalDir, root, page).pipe(
            Effect.ensuring(page.lock.release(1)),
          );
          return;
        }
        const events = yield* provideAll(readEvents(canonicalDir)).pipe(
          Effect.orElseSucceed((): ReadonlyArray<EventRecord> => []),
        );
        const hasUnsavedUserEvent = events.some(
          (ev) => ev.author === "user" && ev.seq > page.savedSeq,
        );
        if (!hasUnsavedUserEvent) return;
      }

      yield* page.lock.withPermit(publishLocked(canonicalDir, root, page));
    },
  );

  const defaultWatchStream = (
    pageDir: string,
  ): Effect.Effect<Stream.Stream<void>, never, Scope.Scope> =>
    Effect.succeed(
      Stream.merge(
        fs
          .watch(pageDir, { recursive: true })
          .pipe(
            Stream.catch(() => fs.watch(pageDir)),
            Stream.filter((event) => {
              const rel = pathService
                .relative(pageDir, event.path)
                .replaceAll("\\", "/");
              return rel.length === 0 || isRecordedPath(rel);
            }),
            Stream.as(undefined),
            Stream.catch(() => Stream.empty),
          ),
        Stream.tick(Duration.millis(250)).pipe(Stream.as(undefined)),
      ),
    );

  const logPublicationFailure = (root: string, error: unknown) =>
    logAgent("page_publication_failed", { route: root, ...faultFields(error) });

  const followPage = (
    pageDir: string,
    root: string,
    watchSource: Effect.Effect<Stream.Stream<void>, never, Scope.Scope>,
  ): Effect.Effect<void> =>
    Effect.gen(function* () {
      let retryMs = 0;

      while (!(yield* Ref.get(closedRef))) {
        const watchScope = yield* Scope.make();
        const result = yield* Effect.gen(function* () {
          const stream = yield* watchSource.pipe(
            Effect.provideService(Scope.Scope, watchScope),
          );
          const woken = yield* Deferred.make<void>();
          const watcherFiber = yield* stream.pipe(
            Stream.runForEach(() => Deferred.succeed(woken, undefined).pipe(Effect.asVoid)),
            Effect.forkChild,
          );
          const stopWatch = Effect.gen(function* () {
            yield* Scope.close(watchScope, Exit.void).pipe(Effect.ignore);
            yield* Fiber.interrupt(watcherFiber).pipe(Effect.ignore);
          });

          return yield* Effect.gen(function* () {
            yield* settle(pageDir);
            if (yield* Ref.get(closedRef)) return;
            yield* Effect.raceFirst(
              Deferred.await(woken),
              Deferred.await(closingSignal),
            );
          }).pipe(Effect.ensuring(stopWatch));
        }).pipe(Effect.result);

        if (result._tag === "Success") {
          retryMs = 0;
          continue;
        }
        yield* logPublicationFailure(root, result.failure);
        retryMs = retryMs === 0 ? retryBaseMs : Math.min(retryMs * 2, retryCapMs);
        yield* Effect.raceFirst(
          Effect.sleep(Duration.millis(retryMs)),
          Deferred.await(closingSignal),
        );
      }
    }).pipe(
      Effect.ensuring(
        settle(pageDir).pipe(
          Effect.catch((error) => logPublicationFailure(root, error)),
        ),
      ),
    );

  const open: PublicationsService["open"] = Effect.fn("Publications.open")(
    function* (pageDir, externalWatch) {
      const canonicalDir = yield* provideAll(canonicalPath(pageDir));
      const root = rootsByDir.get(canonicalDir);
      if (root === undefined) return false;
      const page = yield* getOrInitPage(canonicalDir);

      const started = yield* metaLock.withPermit(
        Effect.gen(function* () {
          if (page.followed || (yield* Ref.get(closedRef))) return false;
          page.followed = true;
          return true;
        }),
      );
      if (!started) return false;

      const watchSource = externalWatch ?? defaultWatchStream(canonicalDir);
      yield* FiberSet.run(followers, followPage(canonicalDir, root, watchSource));
      return restored.has(root);
    },
  );

  const close: Effect.Effect<void> = Effect.gen(function* () {
    yield* Ref.set(closedRef, true);
    yield* Deferred.succeed(closingSignal, undefined).pipe(Effect.ignore);
    yield* FiberSet.awaitEmpty(followers);
  });

  // Register `close` AFTER `followers` so LIFO teardown flushes every watcher's
  // final `settle` cleanly before the FiberSet finalizer runs.
  yield* Scope.addFinalizer(scope, close);

  return Publications.of({
    open,
    settle,
    holdDrafts,
    close,
  });
});

/**
 * Restore all durable session pages and drafts from `LEAF_PAGE_STORE_URL`
 * before HTTP serving begins, returning a scoped `PublicationsService` or
 * `null` when no durable page store backs this site.
 */
export const restorePublications = Effect.fn("storage.restorePublications")(function* (
  siteRoot: string,
  options: MakePublicationsOptions = {},
): Effect.fn.Return<
  PublicationsService | null,
  | PageStoreRefusedError
  | RestoreCorruptError
  | HttpClientError.HttpClientError
  | RefusedError
  | PlatformError.PlatformError,
  Scope.Scope | PublicationRuntimeServices
> {
  const storeUrl = options.storeUrl ?? (yield* readEnv("LEAF_PAGE_STORE_URL"));
  if (storeUrl === undefined) return null;

  const fs = yield* FileSystem.FileSystem;
  const pathService = yield* Path.Path;
  const startedMs = yield* Clock.currentTimeMillis;
  const canonicalSiteRoot = yield* canonicalPath(siteRoot);
  const manifest = yield* readSiteManifest(canonicalSiteRoot);

  let downloaded: {
    readonly snapshot: typeof RestoreSnapshotSchema.Type;
    readonly blobs: ReadonlyMap<string, Uint8Array>;
  };
  const firstAttempt = yield* downloadSnapshot(storeUrl, manifest.release).pipe(
    Effect.result,
  );
  if (firstAttempt._tag === "Success") {
    downloaded = firstAttempt.success;
  } else if (firstAttempt.failure._tag === "RestoreCorruptError") {
    yield* logAgent("page_restore_retried", faultFields(firstAttempt.failure));
    downloaded = yield* downloadSnapshot(storeUrl, manifest.release);
  } else {
    return yield* firstAttempt.failure;
  }

  const { snapshot, blobs } = downloaded;
  const restoredRoots = new Set<string>();
  let fileCount = 0;

  for (const [root, record] of Object.entries(snapshot.records)) {
    if (!(root in manifest.pages)) continue;
    restoredRoots.add(root);
    const directory = yield* pageDirectory(canonicalSiteRoot, manifest, root);
    const targets: Array<{
      readonly content: typeof ChunkFileRefSchema.Type;
      readonly target: string;
    }> = [];
    for (const [name, content] of Object.entries(record)) {
      const target = pathService.resolve(directory, name);
      if (!isWithinDir(target, directory) || target === directory) {
        return yield* new RestoreCorruptError({
          message: "invalid stored page record path",
        });
      }
      targets.push({ content, target });
    }
    yield* fs.remove(directory, { recursive: true, force: true });
    for (const { content, target } of targets) {
      yield* fs.makeDirectory(pathService.dirname(target), { recursive: true });
      const parts = content.chunks.map((digest) => blobs.get(digest)!);
      yield* fs.writeFile(target, concatBytes(parts));
      yield* fs.utimes(target, content.modified, content.modified);
      fileCount += 1;
    }
  }

  for (const [root, rawDrafts] of Object.entries(snapshot.drafts)) {
    if (!(root in manifest.pages)) continue;
    const directory = yield* pageDirectory(canonicalSiteRoot, manifest, root);
    const decoded = yield* decodeDraftsStore(rawDrafts);
    yield* DRAFTS_RECORD.write(pathService.join(directory, DRAFTS_FILE), decoded);
  }

  let totalBytes = 0;
  for (const chunk of blobs.values()) totalBytes += chunk.byteLength;

  yield* logAgent("page_restore_completed", {
    durationMs: yield* elapsedMs(startedMs),
    files: fileCount,
    chunks: blobs.size,
    bytes: totalBytes,
  });

  return yield* makePublications(canonicalSiteRoot, restoredRoots, {
    ...options,
    storeUrl,
  });
});
