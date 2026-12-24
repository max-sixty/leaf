/**
 * Page claim, service, and access-key record readers, gone-page claim
 * retirement, and live/restarting server checks (`src/leaf/base/claims.py`,
 * `src/leaf/base/service.py`, `src/leaf/base/server.py`).
 */
import {
  Effect,
  Equal,
  FileSystem,
  Path,
  type PlatformError,
  Schema,
} from "effect";
import { Base64Url } from "effect/encoding";
import type { HttpClient } from "effect/http";
import {
  FileLock,
  type FileLockError,
  type LockTimeoutError,
} from "../platform/file-lock";
import type { ProcessInfo } from "../platform/process-info";
import {
  defineRecord,
  namedPages,
  pagesGone,
  type RecordCorruptError,
} from "../storage/records";
import {
  claimPath,
  claimsHome,
  claimsLockPath,
  hmacSha256Hex,
  holdMode,
  pageKeyOfCanonical,
  sessionClaimsDir,
  stateHome,
} from "../storage/state-home";
import { type HarnessReadCache, ownerLives } from "./harnesses";
import { sessionRecord, type SessionRecord } from "./sessions";

export const SERVER_LOCK = "server.lock";
export const SERVING_LOCK = "serving.lock";
export const SERVICE_FILE = "service.json";

const ClaimWakeSchema = Schema.StructWithRest(
  Schema.Struct({
    ending: Schema.String,
    state: Schema.Literals(["nudged", "backoff", "failed"]),
    attempts: Schema.Int.pipe(Schema.check(Schema.isGreaterThanOrEqualTo(0))),
    retry_at: Schema.Union([Schema.Finite, Schema.Null]),
  }),
  [Schema.Record(Schema.String, Schema.Unknown)],
);

const ClaimRecordSchema = Schema.StructWithRest(
  Schema.Struct({
    page: Schema.String,
    ts: Schema.String,
    id: Schema.String,
    generation: Schema.String,
    acquisition: Schema.String,
    harness: Schema.String,
    agent: Schema.String,
    cwd: Schema.String,
    wake: Schema.optional(ClaimWakeSchema),
  }),
  [Schema.Record(Schema.String, Schema.Unknown)],
);

export type ClaimRecord = typeof ClaimRecordSchema.Type;

export const CLAIM = defineRecord<ClaimRecord>({
  kind: "claim",
  since: 68,
  schema: ClaimRecordSchema,
});

const ServiceRecordSchema = Schema.StructWithRest(
  Schema.Struct({
    host: Schema.String,
    bind: Schema.String,
    port: Schema.Int,
    enabled: Schema.Boolean,
    lifetime: Schema.Literals(["session", "persistent"]),
    runtime: Schema.Record(Schema.String, Schema.Unknown),
    server_id: Schema.String,
  }),
  [Schema.Record(Schema.String, Schema.Unknown)],
);

export type ServiceRecord = typeof ServiceRecordSchema.Type;

export const SERVICE = defineRecord<ServiceRecord>({
  kind: "service",
  since: 15,
  schema: ServiceRecordSchema,
});

const AccessRecordSchema = Schema.StructWithRest(
  Schema.Struct({
    token: Schema.String,
  }),
  [Schema.Record(Schema.String, Schema.Unknown)],
);

export type AccessRecord = typeof AccessRecordSchema.Type;

export const ACCESS = defineRecord<AccessRecord>({
  kind: "access",
  since: 13,
  schema: AccessRecordSchema,
});

export interface ResolvedClaim {
  readonly claim: ClaimRecord;
  readonly session: SessionRecord | undefined;
}

const dropLocator = Effect.fnUntraced(function* (
  sessionId: string,
  fileName: string,
): Effect.fn.Return<
  void,
  PlatformError.PlatformError,
  FileSystem.FileSystem | Path.Path
> {
  const fs = yield* FileSystem.FileSystem;
  const pathService = yield* Path.Path;
  const partition = yield* sessionClaimsDir(sessionId);
  yield* fs.remove(pathService.join(partition, fileName), { force: true });
  // Caller holds `claims.lock`: remove the partition directory only when empty.
  const remaining = yield* fs
    .readDirectory(partition)
    .pipe(Effect.orElseSucceed(() => undefined));
  if (remaining !== undefined && remaining.length === 0) {
    yield* fs.remove(partition, { recursive: true }).pipe(Effect.ignore);
  }
});

/**
 * Retire `stored` at `payloadPath` under `claims.lock` only if the payload is
 * still identical to what was read (`claims.retire_claim`).
 */
const retireClaim = Effect.fn("claims.retireClaim")(function* (
  payloadPath: string,
  stored: ClaimRecord,
): Effect.fn.Return<
  void,
  RecordCorruptError | PlatformError.PlatformError | FileLockError | LockTimeoutError,
  FileSystem.FileSystem | Path.Path | FileLock
> {
  const fileLock = yield* FileLock;
  const pathService = yield* Path.Path;
  const lockPath = yield* claimsLockPath();
  yield* fileLock.withLock(lockPath, () =>
    Effect.gen(function* () {
      const current = yield* CLAIM.read(payloadPath);
      if (current !== undefined && Equal.equals(current, stored)) {
        yield* CLAIM.remove(payloadPath);
        yield* dropLocator(
          stored.id,
          pathService.basename(CLAIM.file(payloadPath, pathService)),
        );
      }
    }),
  );
});

/**
 * Standing claims on pages that still exist, retiring claims whose page
 * directories are gone (`claims.held_claims`).
 */
export const heldClaims = Effect.fn("claims.heldClaims")(function* (
  sessionId?: string,
): Effect.fn.Return<
  ReadonlyArray<ClaimRecord>,
  RecordCorruptError | PlatformError.PlatformError | FileLockError | LockTimeoutError,
  FileSystem.FileSystem | Path.Path | FileLock
> {
  const pathService = yield* Path.Path;
  const home = yield* claimsHome();
  const directory =
    sessionId === undefined ? home : yield* sessionClaimsDir(sessionId);
  const paths = yield* CLAIM.glob(directory);
  const held: Array<ClaimRecord> = [];

  for (const discovered of paths) {
    const payload = pathService.join(home, pathService.basename(discovered));
    const stored = yield* CLAIM.read(payload);
    if (
      stored === undefined ||
      (sessionId !== undefined && stored.id !== sessionId)
    ) {
      continue;
    }
    if (yield* pagesGone(namedPages(stored))) {
      yield* retireClaim(payload, stored);
    } else if ((yield* claimPath(stored.page)) === payload) {
      held.push(stored);
    }
  }
  return held;
});

/**
 * Pair a stored claim with its session lifecycle record read once, avoiding
 * Python's flat dict spread and repeated `session_record` disk reads.
 */
export const resolveClaim = Effect.fn("claims.resolveClaim")(function* (
  claim: ClaimRecord,
): Effect.fn.Return<
  ResolvedClaim,
  RecordCorruptError | PlatformError.PlatformError,
  FileSystem.FileSystem | Path.Path
> {
  return { claim, session: yield* sessionRecord(claim.id) };
});

/** Standing claims paired with each claimant's lifecycle record. */
export const resolvedClaims = Effect.fn("claims.resolvedClaims")(function* (
  sessionId?: string,
): Effect.fn.Return<
  ReadonlyArray<ResolvedClaim>,
  RecordCorruptError | PlatformError.PlatformError | FileLockError | LockTimeoutError,
  FileSystem.FileSystem | Path.Path | FileLock
> {
  const claims = yield* heldClaims(sessionId);
  const resolved: Array<ResolvedClaim> = [];
  for (const claim of claims) {
    resolved.push(yield* resolveClaim(claim));
  }
  return resolved;
});

/**
 * Whether `resolved` names an active generation whose session has not ended and
 * whose owner still lives (`service.claim_is_active`).
 */
export const claimIsActive = Effect.fn("claims.claimIsActive")(function* (
  resolved: ResolvedClaim | undefined,
  cache?: HarnessReadCache,
): Effect.fn.Return<
  boolean,
  never,
  FileSystem.FileSystem | Path.Path | ProcessInfo | HttpClient.HttpClient
> {
  if (resolved === undefined) return false;
  const { claim, session } = resolved;
  if (session === undefined || session.generation !== claim.generation) {
    return false;
  }
  return yield* ownerLives({ id: claim.id, ...session.owner }, session, cache);
});

/** The page's desired service record (`server.read_service`). */
const readService = Effect.fn("claims.readService")(function* (
  pageDir: string,
): Effect.fn.Return<
  ServiceRecord | undefined,
  RecordCorruptError | PlatformError.PlatformError,
  FileSystem.FileSystem | Path.Path
> {
  const pathService = yield* Path.Path;
  return yield* SERVICE.read(pathService.join(pageDir, SERVICE_FILE));
});

/**
 * The machine's serving access key (`server.host_key`), minted once under
 * `access.lock` with `0o600` permissions.
 */
export const hostKey = Effect.fn("claims.hostKey")(function* (): Effect.fn.Return<
  string,
  RecordCorruptError | PlatformError.PlatformError | FileLockError | LockTimeoutError,
  FileSystem.FileSystem | Path.Path | FileLock
> {
  const pathService = yield* Path.Path;
  const fileLock = yield* FileLock;
  const accessPath = pathService.join(yield* stateHome(), "access.json");
  let access = yield* ACCESS.read(accessPath);
  if (access === undefined) {
    const lockPath = pathService.join(pathService.dirname(accessPath), "access.lock");
    access = yield* fileLock.withLock(lockPath, () =>
      Effect.gen(function* () {
        const existing = yield* ACCESS.read(accessPath);
        if (existing !== undefined) return existing;
        const token = Base64Url.encode(crypto.getRandomValues(new Uint8Array(16)));
        return yield* ACCESS.write(accessPath, { token });
      }),
    );
  }
  yield* holdMode(ACCESS.file(accessPath, pathService), 0o600);
  return access.token;
});

/** Origin of a page server URL, bracketing IPv6 addresses (`server.page_origin`). */
export const pageOrigin = (host: string, port: number): string => {
  const formattedHost = host.includes(":") ? `[${host}]` : host;
  return `http://${formattedHost}:${port}`;
};

/** Keyed page path derived via HMAC-SHA256 (`server.page_root`). */
export const pageRoot = (canonicalPageDir: string, token: string): string => {
  const tag = hmacSha256Hex(token, pageKeyOfCanonical(canonicalPageDir));
  return `/${tag.slice(0, 16)}`;
};

/** Handover URL carrying the machine's access token (`server.page_url`). */
export const pageUrl = (
  canonicalPageDir: string,
  host: string,
  port: number,
  token: string,
): string => `${pageOrigin(host, port)}${pageRoot(canonicalPageDir, token)}/?t=${token}`;

/**
 * The desired service while its exact `server_id` holds `server.lock`
 * (`server.running_server`).
 */
export const runningServer = Effect.fn("claims.runningServer")(function* (
  canonicalPageDir: string,
): Effect.fn.Return<
  ServiceRecord | undefined,
  RecordCorruptError | PlatformError.PlatformError,
  FileSystem.FileSystem | Path.Path | FileLock
> {
  const fs = yield* FileSystem.FileSystem;
  const pathService = yield* Path.Path;
  const fileLock = yield* FileLock;
  const lockPath = pathService.join(canonicalPageDir, SERVER_LOCK);
  if (!(yield* fileLock.probeHeld(lockPath))) {
    return undefined;
  }
  const service = yield* readService(canonicalPageDir);
  if (service === undefined || !service.enabled || service.server_id.length === 0) {
    return undefined;
  }
  const heldIncarnation = yield* fs.readFileString(lockPath).pipe(
    Effect.catchIf(
      (err) => err.reason._tag === "NotFound",
      () => Effect.undefined,
    ),
  );
  return heldIncarnation === service.server_id ? service : undefined;
});

/**
 * The page's service record while a change to which server runs it holds
 * `serving.lock` (`presence._restarting_service`).
 */
export const restartingService = Effect.fn("claims.restartingService")(function* (
  canonicalPageDir: string,
): Effect.fn.Return<
  ServiceRecord | undefined,
  RecordCorruptError | PlatformError.PlatformError,
  FileSystem.FileSystem | Path.Path | FileLock
> {
  const pathService = yield* Path.Path;
  const fileLock = yield* FileLock;
  const service = yield* readService(canonicalPageDir);
  if (service === undefined) return undefined;
  const held = yield* fileLock.probeHeld(pathService.join(canonicalPageDir, SERVING_LOCK));
  return held ? service : undefined;
});
