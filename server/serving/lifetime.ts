/**
 * Server lifetime supervision (`watchServiceLifetime`), page scope keying, and
 * diagnostic fault/exit recording backed by `PageServices`.
 */
import { Clock, Duration, Effect, FileSystem, Path, type Scope } from "effect";
import { Claims } from "../agents/claims";
import type { ResolvedClaim } from "../agents/schemas";
import { FileLock } from "../platform/file-lock";
import { errorClassName, errorMessage } from "../platform/refusals";
import { appendObservations } from "../records/observations";
import { canonicalPath, initialized } from "../storage/files";
import { pageKeyOfCanonical } from "../storage/state-home";
import { IDLE_LOOK_INTERVAL, openWatchFeed } from "./page-inputs";
import { PageServices, SERVICE_FILE } from "./service-record";

const ORPHAN_GRACE_MS = 1_000;
/** How long a page is served once its session is closed and no browser asks for it. Each
 *  server holds 100 to 300 MB, so it isn't kept for good. */
const UNATTENDED_GRACE_MS = 3_600_000;
/** How long a server goes on answering once its page's folder is gone, so that each open
 *  tab hears it (`PAGE_DELETED` in browser/runtime/shared/page-deleted.ts). A hidden one
 *  may ask only once a minute (`HIDDEN_LOOK_MS` in browser/runtime/host/state-feed.ts). */
const DELETED_GRACE_MS = 300_000;
/** A gap between two looks that only a machine's sleep leaves. */
const SLEPT_MS = 60_000;

/** Page scope cookie/localStorage key `<page-key[:16]>/`. */
export const keyScope = (pageKey: string): string => `${pageKey.slice(0, 16)}/`;
export const pageScope = (canonicalPageDir: string): string =>
  keyScope(pageKeyOfCanonical(canonicalPageDir));

const faultDetail = (error: unknown): string => {
  const message = errorMessage(error);
  const stack = error instanceof Error ? (error.stack ?? "") : "";
  const raw = stack.includes(message) ? stack : `${message}\n${stack}`;
  return raw.slice(0, 1000).trim();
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
  const hasLog = yield* initialized(pageDir).pipe(Effect.orElseSucceed(() => false));
  if (!hasLog) return detail;
  const wrote = yield* appendObservations(
    pageDir,
    [
      {
        source: "server",
        type: kind,
        error: errorClassName(error),
        detail,
        ...(extra ?? {}),
      },
    ],
    { wait: false },
  ).pipe(
    Effect.map((written) => written.length > 0),
    Effect.orElseSucceed(() => false),
  );
  return wrote ? detail : lastDetail;
});

/** Record a non-blocking `server_exit` observation. */
export const recordServerExit = Effect.fn("lifetime.recordServerExit")(function* (
  pageDir: string,
  status: number,
  reason: string,
  detail?: string,
): Effect.fn.Return<void, never, FileSystem.FileSystem | Path.Path | FileLock> {
  const hasLog = yield* initialized(pageDir).pipe(Effect.orElseSucceed(() => false));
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
});

export type ServiceEndReason = "stopped" | "replaced" | "orphaned";

/**
 * Supervise `service.json` desired state and session ownership from inside
 * the serving process. Resolves with the reason that ended the server once it
 * should stop. A `session` server ends soon after no session holds the page. Where one
 * holds it that no process has open, it ends an hour after a process last had it open or
 * a browser last asked for the page, or after the machine last woke. One whose page's
 * folder is gone ends `DELETED_GRACE_MS` after it finds that out.
 */
export const watchServiceLifetime = Effect.fn("lifetime.watchServiceLifetime")(
  function* (
    pageDir: string,
    serverId: string,
    options?: {
      readonly pollMs?: number | undefined;
      readonly orphanGraceMs?: number | undefined;
      readonly unattendedGraceMs?: number | undefined;
      readonly deletedGraceMs?: number | undefined;
      /** Whether a process has the holding session open. */
      readonly sessionOpen?: (holder: ResolvedClaim) => Effect.Effect<boolean>;
      readonly lastRequestAt?: Effect.Effect<number>;
    },
  ): Effect.fn.Return<
    ServiceEndReason,
    never,
    Scope.Scope | FileSystem.FileSystem | Path.Path | FileLock | PageServices | Claims
  > {
    const pathService = yield* Path.Path;
    const pageServices = yield* PageServices;
    const claims = yield* Claims;
    const canonicalDir = yield* canonicalPath(pageDir).pipe(
      Effect.orElseSucceed(() => pageDir),
    );
    const pollMs = options?.pollMs ?? Duration.toMillis(IDLE_LOOK_INTERVAL);
    const orphanGraceMs = options?.orphanGraceMs ?? ORPHAN_GRACE_MS;
    const deletedGraceMs = options?.deletedGraceMs ?? DELETED_GRACE_MS;

    // Told of a stop or a replacement as it is written, since a command waits for it. The
    // looks between are for what no file tells, such as a session whose process died.
    const servicePath = pathService.join(canonicalDir, SERVICE_FILE);
    const feed = yield* openWatchFeed({
      files: [servicePath],
    });

    const unattendedGraceMs = options?.unattendedGraceMs ?? UNATTENDED_GRACE_MS;
    const sessionOpen = options?.sessionOpen ?? (() => Effect.succeed(true));
    const lastRequestAt = options?.lastRequestAt ?? Effect.succeed(0);
    let openAtMs = yield* Clock.currentTimeMillis;
    let lookedAtMs = openAtMs;
    /** Whether the page has a holder to serve it for. */
    const needed = Effect.gen(function* () {
      const holder = yield* claims.holder(canonicalDir);
      if (holder === null) return false;
      const nowMs = yield* Clock.currentTimeMillis;
      const slept = nowMs - lookedAtMs > SLEPT_MS;
      lookedAtMs = nowMs;
      if (slept || (yield* sessionOpen(holder))) {
        openAtMs = nowMs;
        return true;
      }
      return nowMs - Math.max(openAtMs, yield* lastRequestAt) < unattendedGraceMs;
    });

    let orphanedAtMs: number | null = null;
    let deletedAtMs: number | null = null;
    let lastError: string | null = null;

    while (true) {
      let delayMs = pollMs;
      yield* feed.reset;
      const check = yield* Effect.gen(function* () {
        const service = yield* pageServices.readService(canonicalDir);
        if (service === undefined && !(yield* initialized(canonicalDir))) {
          const nowMs = yield* Clock.currentTimeMillis;
          deletedAtMs ??= nowMs;
          if (nowMs - deletedAtMs < deletedGraceMs) return null;
        }
        if (service === undefined || !service.enabled) {
          return "stopped" as const;
        }
        if (service.serverId !== serverId) {
          return "replaced" as const;
        }
        if (service.lifetime === "persistent") {
          orphanedAtMs = null;
          return null;
        }
        if (yield* needed) {
          orphanedAtMs = null;
          return null;
        }
        const nowMs = yield* Clock.currentTimeMillis;
        if (orphanedAtMs === null) {
          orphanedAtMs = nowMs;
        } else if (nowMs - orphanedAtMs >= orphanGraceMs) {
          return "orphaned" as const;
        }
        delayMs = Math.min(pollMs, orphanGraceMs);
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

      yield* feed.awaitChange(Duration.millis(delayMs));
    }
  },
);
