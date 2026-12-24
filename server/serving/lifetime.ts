/**
 * Server lifetime supervision, `service@15.json` / `preview@14.json` helpers,
 * and diagnostic fault/exit recording.
 */
import {
  Clock,
  Duration,
  Effect,
  FileSystem,
  Path,
  type PlatformError,
  Schema,
} from "effect";
import {
  SERVICE,
  SERVICE_FILE,
  SERVING_LOCK,
  type ServiceRecord,
  pageOrigin,
  pageRoot,
} from "../agents/claims";
import type { HarnessReaders } from "../agents/harnesses";
import { FileLock } from "../platform/file-lock";
import { appendObservations } from "../records/observations";
import { PREVIEW_FILE, canonicalPath, initialized } from "../storage/files";
import { type RecordCorruptError, defineRecord } from "../storage/records";
import { type StateHome, pageKeyOfCanonical } from "../storage/state-home";
import { PresenceProvider } from "./services";

const ORPHAN_GRACE_MS = 1_000;

const PreviewMetadataSchema = Schema.Struct({
  example: Schema.String,
  checkout: Schema.String,
  interaction: Schema.Literals(["author", "user"]),
  started: Schema.String,
  input: Schema.Struct({
    source: Schema.String,
    authored: Schema.String,
  }),
});

export type PreviewMetadata = typeof PreviewMetadataSchema.Type;

const PREVIEW_RECORD = defineRecord({
  kind: "preview",
  since: 13,
  schema: PreviewMetadataSchema,
});

/** Read `<pageDir>/preview@14.json` when present. */
export const readPreviewMetadata = Effect.fn("lifetime.readPreviewMetadata")(
  function* (
    pageDir: string,
  ): Effect.fn.Return<
    PreviewMetadata | undefined,
    RecordCorruptError | PlatformError.PlatformError,
    FileSystem.FileSystem | Path.Path
  > {
    const pathService = yield* Path.Path;
    return yield* PREVIEW_RECORD.read(pathService.join(pageDir, PREVIEW_FILE));
  },
);

/** Read `<pageDir>/service@15.json`. */
export const readServiceRecord = Effect.fn("lifetime.readServiceRecord")(
  function* (
    pageDir: string,
  ): Effect.fn.Return<
    ServiceRecord | undefined,
    RecordCorruptError | PlatformError.PlatformError,
    FileSystem.FileSystem | Path.Path
  > {
    const pathService = yield* Path.Path;
    return yield* SERVICE.read(pathService.join(pageDir, SERVICE_FILE));
  },
);

/** Write `<pageDir>/service@15.json` atomically. */
export const writeServiceRecord = Effect.fn("lifetime.writeServiceRecord")(
  function* (
    pageDir: string,
    record: ServiceRecord,
  ): Effect.fn.Return<
    void,
    PlatformError.PlatformError,
    FileSystem.FileSystem | Path.Path
  > {
    const pathService = yield* Path.Path;
    yield* SERVICE.write(pathService.join(pageDir, SERVICE_FILE), record);
  },
);

/** Page scope cookie/localStorage key `<page-key[:16]>/`. */
export const pageScope = (canonicalPageDir: string): string =>
  `${pageKeyOfCanonical(canonicalPageDir).slice(0, 16)}/`;

/** Shell command printed on the 401 key-required notice. */
export const linkCommand = (host: string, port: number): string =>
  `leaf link ${pageOrigin(host, port)}`;

export { pageOrigin, pageRoot };

const faultDetail = (error: unknown): string => {
  const raw =
    error instanceof Error
      ? (error.stack ?? `${error.name}: ${error.message}`)
      : String(error);
  return raw.slice(-1000).trim();
};

/**
 * Record a deduplicated server fault observation in `observations.jsonl`
 * without blocking on the trace lock.
 */
export const noteServerFault = Effect.fn("lifetime.noteServerFault")(function* (
  pageDir: string,
  kind: string,
  error: unknown,
  lastDetail: string | null,
  extra?: Readonly<Record<string, unknown>>,
): Effect.fn.Return<
  string | null,
  never,
  FileSystem.FileSystem | Path.Path | FileLock
> {
  const detail = faultDetail(error);
  if (detail === lastDetail) return lastDetail;
  const hasLog = yield* initialized(pageDir).pipe(
    Effect.orElseSucceed(() => false),
  );
  if (!hasLog) return detail;
  const errorName =
    error instanceof Error ? error.name : typeof error === "object" && error !== null ? "Error" : typeof error;
  const wrote = yield* appendObservations(
    pageDir,
    [
      {
        source: "server",
        type: kind,
        error: errorName,
        detail,
       ...(extra ?? {}),
      },
    ],
    { wait: false },
  ).pipe(
    Effect.as(true),
    Effect.orElseSucceed(() => false),
  );
  return wrote ? detail : lastDetail;
});

/** Record a non-blocking `server_exit` observation. */
export const recordServerExit = Effect.fn("lifetime.recordServerExit")(
  function* (
    pageDir: string,
    status: number,
    reason: string,
    detail?: string,
  ): Effect.fn.Return<
    void,
    never,
    FileSystem.FileSystem | Path.Path | FileLock
  > {
    const hasLog = yield* initialized(pageDir).pipe(
      Effect.orElseSucceed(() => false),
    );
    if (!hasLog) return;
    yield* appendObservations(
      pageDir,
      [
        {
          source: "server",
          type: "server_exit",
          status,
          reason,
         ...(detail !== undefined && detail.length > 0 ? { detail } : {}),
        },
      ],
      { wait: false },
    ).pipe(Effect.ignore);
  },
);

export type ServiceEndReason = "stopped" | "replaced" | "orphaned";

/**
 * Supervise `service@15.json` desired state and session ownership from inside
 * the serving process. Resolves
 * with the reason that ended the server once it should stop.
 */
export const watchServiceLifetime = Effect.fn("lifetime.watchServiceLifetime")(
  function* (
    pageDir: string,
    serverId: string,
    options?: {
      readonly pollMs?: number | undefined;
      readonly orphanGraceMs?: number | undefined;
    },
  ): Effect.fn.Return<
    ServiceEndReason,
    never,
    | FileSystem.FileSystem
    | Path.Path
    | FileLock
    | StateHome
    | HarnessReaders
    | PresenceProvider
  > {
    const pathService = yield* Path.Path;
    const fileLock = yield* FileLock;
    const presenceProvider = yield* PresenceProvider;
    const canonicalDir = yield* canonicalPath(pageDir).pipe(
      Effect.orElseSucceed(() => pageDir),
    );
    const pollMs = options?.pollMs ?? 1_000;
    const orphanGraceMs = options?.orphanGraceMs ?? ORPHAN_GRACE_MS;

    let orphanedAtMs: number | null = null;
    let lastError: string | null = null;

    while (true) {
      let delayMs = pollMs;
      const check = yield* Effect.gen(function* () {
        const service = yield* readServiceRecord(canonicalDir);
        if (service === undefined || !service.enabled) {
          return "stopped" as const;
        }
        if (service.server_id !== serverId) {
          return "replaced" as const;
        }
        if (service.lifetime === "persistent") {
          delayMs = pollMs * 2;
          orphanedAtMs = null;
          return null;
        }
        const held = yield* presenceProvider.isHeldByActiveSession(canonicalDir);
        if (held) {
          orphanedAtMs = null;
          return null;
        }
        const nowMs = yield* Clock.currentTimeMillis;
        if (orphanedAtMs === null) {
          orphanedAtMs = nowMs;
          return null;
        }
        if (nowMs - orphanedAtMs >= orphanGraceMs) {
          const servingLockPath = pathService.join(canonicalDir, SERVING_LOCK);
          const confirmedOrphan = yield* fileLock
           .withLock(
              servingLockPath,
              () =>
                presenceProvider
                 .isHeldByActiveSession(canonicalDir)
                 .pipe(Effect.map((isHeld) => !isHeld)),
              { deadline: "0 millis" },
            )
           .pipe(Effect.orElseSucceed(() => false));
          if (confirmedOrphan) return "orphaned" as const;
        }
        return null;
      }).pipe(Effect.result);

      if (check._tag === "Success") {
        lastError = null;
        if (check.success !== null) return check.success;
      } else {
        lastError = yield* noteServerFault(
          canonicalDir,
          "lifetime_check_failed",
          check.failure,
          lastError,
        );
      }

      yield* Effect.sleep(Duration.millis(delayMs));
    }
  },
);
