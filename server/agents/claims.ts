/**
 * Page claim, service, and access-key record readers, gone-page claim
 * retirement, and live/restarting server checks (`src/leaf/base/claims.py`,
 * `src/leaf/base/service.py`, `src/leaf/base/server.py`).
 *
 * Each record schema decodes only the fields `page list` consumes so malformed
 * unread fields never break listing. `ACCESS` is read-only here (a starting
 * server owns minting `access@13.json`).
 */
import {
  Effect,
  Equal,
  FileSystem,
  Path,
  type PlatformError,
  Predicate,
  Schema,
} from "effect";
import {
  FileLock,
  type FileLockError,
  type LockTimeoutError,
} from "../platform/file-lock";
import { KERNEL_PROTOCOL } from "../source/registry";
import { WAITER_LOCK, canonicalPath, isAbsentError } from "../storage/files";
import { defineRecord, pageStands, type RecordCorruptError } from "../storage/records";
import { hmacSha256Hex, pageKeyOfCanonical, StateHome } from "../storage/state-home";
import { HarnessReaders } from "./harnesses";
import { sessionRecord, type SessionRecord } from "./sessions";

export const SERVER_LOCK = "server.lock";
export const SERVING_LOCK = "serving.lock";
export const SERVICE_FILE = "service.json";

const ClaimRecordSchema = Schema.Struct({
  page: Schema.String,
  id: Schema.String,
  generation: Schema.String,
  acquisition: Schema.String,
  harness: Schema.String,
  cwd: Schema.String,
  ts: Schema.optional(Schema.String),
  agent: Schema.optional(Schema.String),
});

export type ClaimRecord = typeof ClaimRecordSchema.Type;

export const CLAIM = defineRecord<ClaimRecord>({
  kind: "claim",
  since: 68,
  schema: ClaimRecordSchema,
});

const ServiceRecordSchema = Schema.Struct({
  host: Schema.String,
  bind: Schema.optional(Schema.Unknown),
  port: Schema.Int,
  enabled: Schema.Boolean,
  lifetime: Schema.optional(Schema.Unknown),
  runtime: Schema.optional(Schema.Unknown),
  server_id: Schema.String,
});

export type ServiceRecord = typeof ServiceRecordSchema.Type;

export interface RunningServiceRecord extends ServiceRecord {
  readonly url: string;
}

export const SERVICE = defineRecord<ServiceRecord>({
  kind: "service",
  since: 15,
  schema: ServiceRecordSchema,
});

const AccessRecordSchema = Schema.Struct({
  token: Schema.String,
});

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

export interface PageClaim extends ResolvedClaim {
  readonly owner: Readonly<Record<string, unknown>>;
  readonly turn: string | null;
  readonly turn_opened: string | null;
  readonly turn_closed: string | null;
  readonly session_began: string | null;
}

const dropLocator = Effect.fnUntraced(function* (
  sessionId: string,
  fileName: string,
): Effect.fn.Return<
  void,
  PlatformError.PlatformError,
  FileSystem.FileSystem | Path.Path | StateHome
> {
  const fs = yield* FileSystem.FileSystem;
  const pathService = yield* Path.Path;
  const home = yield* StateHome;
  const partition = home.sessionClaimsDir(sessionId);
  yield* fs.remove(pathService.join(partition, fileName), { force: true });
  // Caller holds `claims.lock`: remove the partition directory only when empty.
  const remaining = yield* fs
    .readDirectory(partition)
    .pipe(Effect.orElseSucceed(() => undefined));
  if (remaining !== undefined && remaining.length === 0) {
    yield* fs.remove(partition, { recursive: true }).pipe(Effect.ignore);
  }
});

const retireClaim = Effect.fn("claims.retireClaim")(function* (
  payloadPath: string,
  stored: ClaimRecord,
): Effect.fn.Return<
  void,
  RecordCorruptError | PlatformError.PlatformError | FileLockError | LockTimeoutError,
  FileSystem.FileSystem | Path.Path | FileLock | StateHome
> {
  const fileLock = yield* FileLock;
  const pathService = yield* Path.Path;
  const home = yield* StateHome;
  yield* fileLock.withLock(home.claimsLockPath, () =>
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
 * directories are gone (`claims.held_claims`). An unreadable `claims/`
 * directory yields `[]` so served pages can still be listed.
 */
export const heldClaims = Effect.fn("claims.heldClaims")(function* (): Effect.fn.Return<
  ReadonlyArray<ClaimRecord>,
  RecordCorruptError | PlatformError.PlatformError | FileLockError | LockTimeoutError,
  FileSystem.FileSystem | Path.Path | FileLock | StateHome
> {
  const pathService = yield* Path.Path;
  const home = yield* StateHome;
  const paths = yield* CLAIM.glob(home.claimsHome).pipe(
    Effect.catchIf(
      (err) => err.reason._tag === "PermissionDenied",
      () => Effect.succeed([] as ReadonlyArray<string>),
    ),
  );
  const held: Array<ClaimRecord> = [];

  for (const discovered of paths) {
    const payload = pathService.join(home.claimsHome, pathService.basename(discovered));
    const stored = yield* CLAIM.read(payload);
    if (stored === undefined) continue;
    if (!(yield* pageStands(stored.page))) {
      yield* retireClaim(payload, stored);
    } else if (home.claimPath(yield* canonicalPath(stored.page)) === payload) {
      held.push(stored);
    }
  }
  return held;
});

/** Standing claims paired with each claimant's lifecycle record read once. */
export const resolvedClaims = Effect.fn("claims.resolvedClaims")(
  function* (): Effect.fn.Return<
    ReadonlyArray<ResolvedClaim>,
    RecordCorruptError | PlatformError.PlatformError | FileLockError | LockTimeoutError,
    FileSystem.FileSystem | Path.Path | FileLock | StateHome
  > {
    const claims = yield* heldClaims();
    const resolved: Array<ResolvedClaim> = [];
    for (const claim of claims) {
      resolved.push({ claim, session: yield* sessionRecord(claim.id) });
    }
    return resolved;
  },
);

/**
 * Whether `resolved` names an active generation whose session has not ended and
 * whose owner still lives (`service.claim_is_active`).
 */
export const claimIsActive = Effect.fn("claims.claimIsActive")(function* (
  resolved: ResolvedClaim | undefined,
): Effect.fn.Return<boolean, never, HarnessReaders> {
  if (resolved === undefined) return false;
  const { claim, session } = resolved;
  if (session === undefined || session.generation !== claim.generation) {
    return false;
  }
  const readers = yield* HarnessReaders;
  return yield* readers.ownerLives({ id: claim.id, ...session.owner }, session);
});

/**
 * The page's last claim merged with its session's lifetime and turn while the
 * session still holds the claim's generation (`service.page_claim`).
 */
export const pageClaim = Effect.fn("claims.pageClaim")(function* (
  pageDir: string,
): Effect.fn.Return<
  PageClaim | null,
  RecordCorruptError | PlatformError.PlatformError,
  FileSystem.FileSystem | Path.Path | StateHome
> {
  const home = yield* StateHome;
  const canonical = yield* canonicalPath(pageDir);
  const claim = yield* CLAIM.read(home.claimPath(canonical));
  if (claim === undefined) return null;
  const session = yield* sessionRecord(claim.id);
  if (session === undefined || claim.generation !== session.generation) {
    return {
      claim,
      session: undefined,
      owner: {},
      turn: null,
      turn_opened: null,
      turn_closed: null,
      session_began: null,
    };
  }
  return {
    claim,
    session,
    owner: session.owner,
    turn: Predicate.isString(session.turn) ? session.turn : null,
    turn_opened: Predicate.isString(session.turn_opened) ? session.turn_opened : null,
    turn_closed: Predicate.isString(session.turn_closed) ? session.turn_closed : null,
    session_began: Predicate.isString(session.began) ? session.began : null,
  };
});

/**
 * Whether a wait lease file is currently held by a process whose Leaf speaks
 * at least `KERNEL_PROTOCOL`.
 */
const leaseSpeaksHere = Effect.fn("claims.leaseSpeaksHere")(function* (
  leasePath: string | null,
): Effect.fn.Return<
  boolean,
  PlatformError.PlatformError,
  FileSystem.FileSystem | FileLock
> {
  if (leasePath === null) return false;
  const fileLock = yield* FileLock;
  if (!(yield* fileLock.probeHeld(leasePath))) return false;
  const fs = yield* FileSystem.FileSystem;
  const raw = yield* fs
    .readFileString(leasePath)
    .pipe(Effect.catchIf(isAbsentError, () => Effect.undefined));
  if (raw === undefined) return false;
  const trimmed = raw.trim();
  if (!/^[0-9]+$/.test(trimmed)) return false;
  return Number.parseInt(trimmed, 10) >= KERNEL_PROTOCOL;
});

/**
 * Whether the watch lease for `(pageDir, sessionId)` is currently held by a
 * compatible Leaf (`leases.wait_is_live`).
 */
export const waitIsLive = Effect.fn("claims.waitIsLive")(function* (
  pageDir: string | null,
  sessionId: string | null,
): Effect.fn.Return<
  boolean,
  PlatformError.PlatformError,
  FileSystem.FileSystem | Path.Path | FileLock | StateHome
> {
  const home = yield* StateHome;
  const pathService = yield* Path.Path;
  const leasePath =
    sessionId !== null && sessionId.length > 0
      ? home.sessionFile(sessionId, "wait")
      : pageDir !== null
        ? pathService.join(pageDir, WAITER_LOCK)
        : null;
  return yield* leaseSpeaksHere(leasePath);
});

/** Whether `sessionId`'s detached delivery adapter holds its lease (`leases.adapter_is_live`). */
export const adapterIsLive = Effect.fn("claims.adapterIsLive")(function* (
  sessionId: string,
): Effect.fn.Return<boolean, never, FileLock | StateHome> {
  const home = yield* StateHome;
  const fileLock = yield* FileLock;
  return yield* fileLock.probeHeld(home.sessionFile(sessionId, "adapter"));
});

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

/** Read the machine's serving access key without minting one (`access@13.json`). */
export const readHostKey = Effect.fn("claims.readHostKey")(
  function* (): Effect.fn.Return<
    string | undefined,
    RecordCorruptError | PlatformError.PlatformError,
    FileSystem.FileSystem | Path.Path | StateHome
  > {
    const home = yield* StateHome;
    const access = yield* ACCESS.read(home.accessPath);
    return access?.token;
  },
);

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
): string =>
  `${pageOrigin(host, port)}${pageRoot(canonicalPageDir, token)}/?t=${token}`;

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
 * The running server record enriched with its handover `url` (`server.running_server`).
 */
export const runningServerWithUrl = Effect.fn("claims.runningServerWithUrl")(function* (
  canonicalPageDir: string,
): Effect.fn.Return<
  RunningServiceRecord | null,
  RecordCorruptError | PlatformError.PlatformError,
  FileSystem.FileSystem | Path.Path | FileLock | StateHome
> {
  const service = yield* runningServer(canonicalPageDir);
  if (service === undefined) return null;
  const token = yield* readHostKey();
  if (token === undefined) return null;
  return {
    ...service,
    url: pageUrl(canonicalPageDir, service.host, service.port, token),
  };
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
  const held = yield* fileLock.probeHeld(
    pathService.join(canonicalPageDir, SERVING_LOCK),
  );
  return held ? service : undefined;
});
