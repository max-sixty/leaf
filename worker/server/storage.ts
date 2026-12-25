/**
 * Durable page-record commits, TAR snapshot restore, chunked uploads, drafts
 * CAS host, and in-process frozen HTTP response capture for the hosted website.
 */
import { BunHttpClient } from "@effect/platform-bun";
import {
  Bytes,
  Cause,
  Clock,
  Context,
  Deferred,
  Duration,
  Effect,
  FiberMap,
  FileSystem,
  Layer,
  Option,
  Path,
  type PlatformError,
  Ref,
  Schedule,
  Schema,
  Scope,
  Semaphore,
  Stream,
} from "effect";
import {
  HttpClient,
  HttpClientError,
  HttpClientRequest,
  HttpServerRequest,
  HttpServerResponse,
} from "effect/http";
import { unpackTar } from "modern-tar";
import type { Inference } from "../../server/agents/inference/index";
import type { Presence } from "../../server/agents/presence";
import { capturePageSnapshot } from "../../server/pages/snapshot";
import type { FileLockError, LockTimeoutError } from "../../server/platform/file-lock";
import { SERVER_LOCK, SERVING_LOCK, WAITER_LOCK } from "../../server/platform/leases";
import { RefusedError } from "../../server/platform/refusals";
import { readEnv } from "../../server/platform/util";
import {
  type HeldActivation,
  sourceStamp,
  withActivatedPage,
} from "../../server/records/activation";
import { type EventRecord, readEvents } from "../../server/records/events";
import type { EventRefusedError } from "../../server/records/findings";
import type { DuplicateEventIdError } from "../../server/records/transaction";
import { type PageRequestContext, errorMessage } from "../../server/serving/context";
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
import {
  type PageRouteServices,
  type PageRouterEffect,
  makePageRouteDispatcher,
} from "../../server/serving/page-server";
import { makeSnapshotPageSource } from "../../server/serving/page-source";
import { PageRoutesLayer, exactRouter } from "../../server/serving/routes";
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
const RETRY_CAP = Duration.seconds(60);
const STORE_REQUEST_TIMEOUT = Duration.seconds(60);
/** Cloudflare kills a container 15 minutes after its SIGTERM. */
const SETTLE_LIMIT = Duration.minutes(10);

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

class PageStoreRefusedError extends Schema.TaggedError<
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

class RestoreCorruptError extends Schema.TaggedError<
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

const SaveDraftsResponseSchema = Schema.Struct({
  drafts: Schema.NullOr(DraftsStoreSchema),
});

const textDecoder = new TextDecoder("utf-8", { fatal: true });

type StorageError =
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

type PublicationRuntimeServices =
  | PageRouteServices
  | ServingRuntime
  | Presence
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
    if (certPath === undefined) return BunHttpClient.layerOptions({ proxy: false });
    const fs = yield* FileSystem.FileSystem;
    const ca = yield* fs.readFileString(certPath);
    return BunHttpClient.layerOptions({ tls: { ca }, proxy: false });
  }),
);

const decodeJsonBytes = <A, I>(
  bytes: Uint8Array,
  schema: Schema.Codec<A, I>,
  label: string,
): Effect.Effect<A, RestoreCorruptError> =>
  Effect.try({
    try: () => JSON.parse(textDecoder.decode(bytes)) as unknown,
    catch: (cause) =>
      new RestoreCorruptError({
        message: `${label} is not valid JSON: ${errorMessage(cause)}`,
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

/** Build one scoped DO store requester with base URL, `Leaf-Release`, and full-body timeout. */
const makeStoreRequester = (
  baseClient: HttpClient.HttpClient,
  storeUrl: string,
  release: string,
  timeout: Duration.Duration,
) => {
  const origin = storeUrl.replace(/\/+$/, "");
  const client = baseClient.pipe(
    HttpClient.mapRequest((req) =>
      req.pipe(
        HttpClientRequest.prependUrl(origin),
        HttpClientRequest.setHeader("Leaf-Release", release),
      ),
    ),
  );

  return (
    path: string,
    payload?: Readonly<Record<string, unknown>> | Uint8Array,
  ): Effect.Effect<
    Uint8Array,
    PageStoreRefusedError | HttpClientError.HttpClientError
  > => {
    let req =
      payload !== undefined ? HttpClientRequest.put(path) : HttpClientRequest.get(path);
    if (payload instanceof Uint8Array) {
      req = HttpClientRequest.bodyUint8Array(req, payload, "application/octet-stream");
    } else if (payload !== undefined) {
      req = HttpClientRequest.bodyJsonUnsafe(req, payload);
    }

    return Effect.scoped(
      Effect.gen(function* () {
        const response = yield* client.execute(req);
        if (response.status < 200 || response.status >= 300) {
          const reason = (yield* response.text.pipe(
            Effect.orElseSucceed(() => ""),
          )).trim();
          return yield* new PageStoreRefusedError({
            path,
            status: response.status,
            reason,
          });
        }
        return response.status === 204
          ? new Uint8Array(0)
          : new Uint8Array(yield* response.arrayBuffer);
      }),
    ).pipe(
      Effect.timeoutOrElse({
        duration: timeout,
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
  };
};

type StoreRequester = ReturnType<typeof makeStoreRequester>;

const chunkBytes = (
  data: Uint8Array,
  blobs: Map<string, Uint8Array>,
): { readonly chunks: ReadonlyArray<string> } => {
  const chunks: Array<string> = [];
  for (let offset = 0; offset < data.byteLength; offset += CHUNK_BYTES) {
    const slice = data.subarray(
      offset,
      Math.min(offset + CHUNK_BYTES, data.byteLength),
    );
    const digest = sha256Hex(slice);
    if (!blobs.has(digest)) blobs.set(digest, slice);
    chunks.push(digest);
  }
  return { chunks };
};

const pageDirectory = Effect.fnUntraced(function* (
  canonicalSiteRoot: string,
  manifest: SiteManifest,
  root: string,
) {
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
  requestStore: StoreRequester,
) {
  const tarBytes = yield* requestStore("/records");
  const entries = yield* Effect.tryPromise({
    try: () => unpackTar(tarBytes),
    catch: (cause) =>
      new RestoreCorruptError({
        message: `corrupt page restore TAR: ${errorMessage(cause)}`,
      }),
  });
  const first = entries[0];
  if (
    first === undefined ||
    first.header.name !== "records.json" ||
    first.data === undefined
  ) {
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

const isRecordedPath = (relPosix: string): boolean => {
  if (relPosix.length === 0) return false;
  const parts = relPosix.split("/");
  if (STAGED_NAME_RE.test(parts[parts.length - 1]!)) return false;
  return !UNRECORDED.has(recordName(parts[0]!));
};

const recordFiles = Effect.fn("storage.recordFiles")(function* (pageDir: string) {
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
      if (info.type === "Directory") yield* walk(fullPath, relPath);
      else if (info.type === "File") found.push({ relPath, fullPath });
    }
  });

  yield* walk(pageDir, "");
  found.sort((a, b) => (a.relPath < b.relPath ? -1 : a.relPath > b.relPath ? 1 : 0));
  return found as ReadonlyArray<{
    readonly relPath: string;
    readonly fullPath: string;
  }>;
});

const currentPageReading = Effect.fn("storage.currentPageReading")(function* (
  pageDir: string,
) {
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
) {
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
  routerEffect: PageRouterEffect,
  routeContext: Context.Context<PageRouteServices>,
) {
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
  if (captured.state.activity.answers.length === 0) paths.add("api/news");
  for (const [rev, name] of captured.sourceInput.revisionNames) {
    paths.add(`api/state?revision=${rev}`);
    paths.add(`revisions/${name}`);
    if ((yield* publishedRevisionRoot(snapshotSource, pageEntry, rev)) !== null)
      continue;
    const exec = yield* snapshotSource.executingFor(rev);
    for (const logical of new Set([
      ...exec.resources.keys(),
      ...Object.keys(exec.widgetAliases),
    ])) {
      if (!logical.startsWith(`/${MEDIA_DIR}/`)) {
        paths.add(`revisions/${exec.identity}${logical}`);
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
    if (entry.type === "File") paths.add(`${MEDIA_DIR}/${entry.name}`);
  }

  const shutdownSignal = yield* Deferred.make<void>();
  const emptySamples = yield* Effect.scoped(
    makeSampleRegistry(() => Effect.succeed(snapshotSource)),
  );
  const dispatch = makePageRouteDispatcher(routerEffect, routeContext);
  const extraHead = siteMetadata(pageRoot, pageEntry);
  const extraDeliveryHeaders = { "Leaf-Session": "active" } as const;
  const assetRoot = (rev: number) =>
    publishedRevisionRoot(snapshotSource, pageEntry, rev);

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
    const routedRequest = HttpServerRequest.fromWeb(
      new Request(fullUrl.toString()),
    ).modify({
      url: `${insidePath}${fullUrl.search}`,
    });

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
      noteEventFindings: undefined,
      extraHead,
      extraDeliveryHeaders,
      assetRoot,
      dispatch,
    };

    let response = yield* dispatch(ctx, routedRequest);
    if (response.status !== 200) {
      return yield* new RefusedError({
        reason: `cannot publish saved page response ${relPath}: ${response.status}`,
      });
    }
    if (response.headers["cache-control"] === undefined) {
      response = HttpServerResponse.setHeader(response, "Cache-Control", CACHE_CONTROL);
    }
    response = HttpServerResponse.setHeaders(response, {
      "X-Content-Type-Options": "nosniff",
      "Leaf-Session": "active",
      "Leaf-Release": manifest.release,
      ...(shouldCarryDeliveryHeaders(decodedInside) ? { "Leaf-Server": serverId } : {}),
    });

    const webRes = HttpServerResponse.toWeb(response);
    const bodyBytes = new Uint8Array(yield* Effect.promise(() => webRes.arrayBuffer()));
    const headers: Record<string, string> = {};
    webRes.headers.forEach((value, key) => {
      headers[key] = value;
    });
    result[relPath] = { headers, ...chunkBytes(bodyBytes, blobs) };
  }

  return result;
});

const storePublication = Effect.fn("storage.storePublication")(function* (
  requestStore: StoreRequester,
  publication: Readonly<Record<string, unknown>>,
  blobs: ReadonlyMap<string, Uint8Array>,
) {
  const preparedBytes = yield* requestStore("/prepare", publication);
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
        yield* requestStore(`/blobs/${digest}`, data);
      }),
    { concurrency: UPLOADS, discard: true },
  );
  yield* requestStore("/publication", {
    root: publication["root"],
    identity: prepared.identity,
  });
});

interface TrackedPage {
  published: string | null;
  savedSeq: number;
  heldActivation: HeldActivation | null;
  readonly lock: Semaphore.Semaphore;
}

interface PublicationsService {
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
): Layer.Layer<never> =>
  Layer.succeed(DraftsHost, { holdDrafts: publications.holdDrafts });

interface MakePublicationsOptions {
  readonly storeUrl?: string | undefined;
  readonly manifest?: SiteManifest | undefined;
  readonly retryBase?: Duration.Input | undefined;
  readonly retryCap?: Duration.Input | undefined;
  readonly requestTimeout?: Duration.Input | undefined;
}

/**
 * Construct a scoped `PublicationsService` for `siteRoot`. Closing its `Scope`
 * halts all watchers and flushes every opened page's latest edits before exit.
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
  const baseClient = yield* HttpClient.HttpClient;
  const storeUrl = options.storeUrl ?? (yield* readEnv("LEAF_PAGE_STORE_URL"));
  if (storeUrl === undefined) {
    return yield* new RefusedError({ reason: "LEAF_PAGE_STORE_URL is not set" });
  }
  const retryBaseMs = Duration.toMillis(
    Duration.fromInputUnsafe(options.retryBase ?? Duration.seconds(1)),
  );
  const retryCapMs = Duration.toMillis(
    Duration.fromInputUnsafe(options.retryCap ?? RETRY_CAP),
  );
  const requestTimeout = Duration.fromInputUnsafe(
    options.requestTimeout ?? STORE_REQUEST_TIMEOUT,
  );

  const canonicalSiteRoot = yield* canonicalPath(siteRoot);
  const manifest = options.manifest ?? (yield* readSiteManifest(canonicalSiteRoot));
  const requestStore = makeStoreRequester(
    baseClient,
    storeUrl,
    manifest.release,
    requestTimeout,
  );

  const rootsByDir = new Map<string, string>();
  for (const root of Object.keys(manifest.pages)) {
    const dir = yield* pageDirectory(canonicalSiteRoot, manifest, root);
    const canonicalDir = yield* canonicalPath(dir).pipe(
      Effect.catchIf(isAbsentError, () => Effect.succeed(dir)),
    );
    rootsByDir.set(canonicalDir, root);
  }

  const routerEffect = yield* exactRouter(PageRoutesLayer);
  const deps = yield* Effect.context<PublicationRuntimeServices>();
  const provideAll = <A, E>(
    effect: Effect.Effect<A, E, PublicationRuntimeServices>,
  ): Effect.Effect<A, E> => Effect.provideContext(effect, deps);

  const pages = new Map<string, TrackedPage>();
  const metaLock = yield* Semaphore.make(1);
  const closingSignal = yield* Deferred.make<void>();
  const closedRef = yield* Ref.make(false);
  const followers = yield* FiberMap.make<string, void, never>();

  const getOrInitPage = (
    pageDir: string,
  ): Effect.Effect<TrackedPage, PlatformError.PlatformError> =>
    metaLock.withPermit(
      Effect.gen(function* () {
        const existing = pages.get(pageDir);
        if (existing !== undefined) return existing;
        const root = rootsByDir.get(pageDir)!;
        const reading = restored.has(root)
          ? null
          : yield* provideAll(currentPageReading(pageDir));
        const events = yield* provideAll(readEvents(pageDir)).pipe(
          Effect.orElseSucceed((): ReadonlyArray<EventRecord> => []),
        );
        const created: TrackedPage = {
          published: reading,
          savedSeq: lastSeq(events),
          heldActivation: null,
          lock: yield* Semaphore.make(1),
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
    const rawBytes = yield* requestStore("/drafts", { root, replaces, drafts }).pipe(
      Effect.mapError((err) => new DraftsHostError({ message: err.message })),
    );
    const decoded = yield* decodeJsonBytes(
      rawBytes,
      SaveDraftsResponseSchema,
      "page store /drafts response",
    ).pipe(Effect.mapError((err) => new DraftsHostError({ message: err.message })));
    return decoded.drafts;
  });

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
                  deps,
                );
                const afterStamp = yield* sourceStamp(pageDir);
                return {
                  publication: { root, record, responses },
                  reading: readingNow,
                  capturedSeq: lastSeq(ctx.tx.events),
                  covered: ctx.held !== null && afterStamp === ctx.stamp,
                  nextHeld: ctx.held,
                };
              }),
            { held: page.heldActivation ?? undefined },
          );
        page.heldActivation = nextHeld;

        yield* storePublication(requestStore, publication, blobs);
        page.savedSeq = capturedSeq;
        if (covered) page.published = reading;
      }).pipe(Effect.provideService(DraftsHost, { holdDrafts })),
    );

  const settle: PublicationsService["settle"] = Effect.fn("Publications.settle")(
    function* (pageDir, settleOptions) {
      const wait = settleOptions?.wait ?? true;
      const canonicalDir = yield* provideAll(canonicalPath(pageDir));
      const root = rootsByDir.get(canonicalDir);
      if (root === undefined) return;
      const page = yield* getOrInitPage(canonicalDir);

      if (!wait) {
        if (yield* page.lock.takeIfAvailable(1)) {
          yield* publishLocked(canonicalDir, root, page).pipe(
            Effect.ensuring(page.lock.release(1)),
          );
          return;
        }
        const events = yield* provideAll(readEvents(canonicalDir)).pipe(
          Effect.orElseSucceed((): ReadonlyArray<EventRecord> => []),
        );
        if (!events.some((ev) => ev.author === "user" && ev.seq > page.savedSeq)) {
          return;
        }
      }

      yield* page.lock.withPermit(publishLocked(canonicalDir, root, page));
    },
  );

  const logPublicationFailure = (root: string, error: unknown) =>
    logAgent("page_publication_failed", { route: root, ...faultFields(error) });

  const settleSafely = (pageDir: string, root: string): Effect.Effect<boolean> =>
    settle(pageDir).pipe(
      Effect.timeout(SETTLE_LIMIT),
      Effect.as(true),
      Effect.catchCause((cause) =>
        Cause.hasInterruptsOnly(cause)
          ? Effect.interrupt
          : logPublicationFailure(root, Cause.squash(cause)).pipe(Effect.as(false)),
      ),
    );

  // One long-lived subscription through a sliding buffer of 1 avoids
  // resubscribing on every tick while coalescing bursts during uploads.
  const followPage = (
    pageDir: string,
    root: string,
    watchSource?: Effect.Effect<Stream.Stream<void>, never, Scope.Scope>,
  ): Effect.Effect<void> => {
    const settleWithRetry = Effect.gen(function* () {
      let retryMs = 0;
      while (!(yield* Ref.get(closedRef))) {
        if (yield* settleSafely(pageDir, root)) return;
        retryMs = retryMs === 0 ? retryBaseMs : Math.min(retryMs * 2, retryCapMs);
        yield* Effect.raceFirst(
          Effect.sleep(Duration.millis(retryMs)),
          Deferred.await(closingSignal),
        );
      }
    });

    return Effect.scoped(
      Effect.gen(function* () {
        const changes = watchSource !== undefined ? yield* watchSource : Stream.empty;
        yield* Stream.concat(Stream.succeed(undefined), changes).pipe(
          Stream.buffer({ capacity: 1, strategy: "sliding" }),
          Stream.interruptWhen(Deferred.await(closingSignal)),
          Stream.runForEach(() => settleWithRetry),
        );
      }),
    );
  };

  const open: PublicationsService["open"] = Effect.fn("Publications.open")(
    function* (pageDir, externalWatch) {
      const canonicalDir = yield* provideAll(canonicalPath(pageDir));
      const root = rootsByDir.get(canonicalDir);
      if (root === undefined) return false;
      yield* getOrInitPage(canonicalDir);

      const started = yield* metaLock.withPermit(
        Effect.gen(function* () {
          if (
            (yield* Ref.get(closedRef)) ||
            (yield* FiberMap.has(followers, canonicalDir))
          ) {
            return false;
          }
          yield* FiberMap.run(
            followers,
            canonicalDir,
            followPage(canonicalDir, root, externalWatch),
          );
          return true;
        }),
      );
      return started && restored.has(root);
    },
  );

  // Registered after `followers`, so it runs first: each page's last settle waits for
  // the one in flight, and saves the `turn_failed` the harness wrote as it stopped.
  // A signal leaves this fiber interrupted, which ends any interruptible region it
  // enters, as the page's GET routes are. `settleSafely` runs in the fiber that its
  // timeout forks, which the signal doesn't reach.
  yield* Scope.addFinalizer(
    scope,
    Effect.gen(function* () {
      yield* Ref.set(closedRef, true);
      yield* Deferred.succeed(closingSignal, undefined).pipe(Effect.ignore);
      yield* Effect.forEach(
        pages.keys(),
        (pageDir) => settleSafely(pageDir, rootsByDir.get(pageDir)!),
        { concurrency: "unbounded", discard: true },
      );
    }),
  );

  return Publications.of({ open, settle, holdDrafts });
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
  const baseClient = yield* HttpClient.HttpClient;
  const startedMs = yield* Clock.currentTimeMillis;
  const canonicalSiteRoot = yield* canonicalPath(siteRoot);
  const manifest = options.manifest ?? (yield* readSiteManifest(canonicalSiteRoot));
  const requestStore = makeStoreRequester(
    baseClient,
    storeUrl,
    manifest.release,
    Duration.fromInputUnsafe(options.requestTimeout ?? STORE_REQUEST_TIMEOUT),
  );

  let attempt = 0;
  const { snapshot, blobs } = yield* Effect.suspend(() => {
    attempt += 1;
    return downloadSnapshot(requestStore).pipe(
      Effect.tapError((err) =>
        attempt === 1 && err._tag === "RestoreCorruptError"
          ? logAgent("page_restore_retried", faultFields(err))
          : Effect.void,
      ),
    );
  }).pipe(
    Effect.retry({
      schedule: Schedule.recurs(1),
      while: (err) => err._tag === "RestoreCorruptError",
    }),
  );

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
      yield* fs.writeFile(
        target,
        Bytes.concat(content.chunks.map((digest) => blobs.get(digest)!)),
      );
      yield* fs.utimes(target, content.modified, content.modified);
      fileCount += 1;
    }
  }

  for (const [root, rawDrafts] of Object.entries(snapshot.drafts)) {
    if (!(root in manifest.pages)) continue;
    const directory = yield* pageDirectory(canonicalSiteRoot, manifest, root);
    const decoded = yield* Schema.decodeUnknownEffect(DraftsStoreSchema)(
      rawDrafts,
    ).pipe(
      Effect.mapError(
        (err) =>
          new RestoreCorruptError({ message: `invalid stored drafts: ${err.message}` }),
      ),
    );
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
    manifest,
    storeUrl,
  });
});
