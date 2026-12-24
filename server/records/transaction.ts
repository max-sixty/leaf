/**
 * Serialized page transaction (`withPageTransaction`) wrapping `FileLock.withLock`
 * on `events.jsonl` (`src/leaf/records/transaction.py`, `src/leaf/log/event_log.py`).
 *
 * Improvements over Python's `PageTransaction`:
 * - Single descriptor read via `readFdAll(lock.fd)` instead of triple full-file reads.
 * - Trailing-newline repair checks the already-read buffer; torn non-JSON fragments
 *   stay untouched on open and are terminated atomically on the next append.
 * - Atomic `pwrite` + `fsync` with `ftruncate` rollback on failure.
 * - Decoupled from claim/session management (`sessionContext` passed explicitly).
 */
import {
  DateTime,
  Duration,
  Effect,
  FileSystem,
  Path,
  type PlatformError,
  Predicate,
  Result,
  Schema,
} from "effect";
import { FileLock, type FileLockError, LockTimeoutError } from "../platform/file-lock";
import {
  type AtomicAppendIo,
  appendFdAtomic,
  ensureTrailingNewlineFd,
  readFdAll,
} from "../platform/fs-ops";
import type { RefusedError } from "../platform/refusals";
import { EVENTS_FILE, canonicalPath } from "../storage/files";
import {
  type AgentVoice,
  type PageView,
  admitEvents,
  loadPageSnapshotView,
  matchingAttempt,
  onThisPage,
  voiced,
  writeRefusal,
} from "./admission";
import {
  type EventRecord,
  acknowledged,
  jsonlLine,
  loggedIds,
  parseEvents,
} from "./events";
import type { AttemptConflictError, EventRefusedError } from "./findings";
import { eventRefused } from "./findings";

export class DuplicateEventIdError extends Schema.TaggedError<
  DuplicateEventIdError,
  { readonly brand: unique symbol }
>()("DuplicateEventIdError", {
  ids: Schema.Array(Schema.String),
  message: Schema.String,
}) {}

type SessionContextProvider = (
  record: EventRecord,
) =>
  | Readonly<Record<string, unknown>>
  | null
  | Effect.Effect<Readonly<Record<string, unknown>> | null>;

export interface PageTransactionOptions {
  /** Maximum duration to wait for `events.jsonl`'s lock. `<= 0` fails immediately. */
  readonly deadline?: Duration.Input | undefined;
  /** Retry interval while waiting on `flock` contention. */
  readonly pollInterval?: Duration.Input | undefined;
  /** Explicit clock override for stamped event timestamps (defaults to `DateTime.now`). */
  readonly now?: Effect.Effect<string> | undefined;
  /** Explicit session context resolver attached to persisted JSONL records (decoupled from claims). */
  readonly sessionContext?: SessionContextProvider | undefined;
  /** Optional low-level I/O hooks for deterministic rollback testing. */
  readonly atomicAppendIo?: AtomicAppendIo | undefined;
}

interface AppendAdmittedOptions {
  /** Optional preloaded `PageView` (loaded from `pageDir` if omitted). */
  readonly view?: PageView | undefined;
  /** Optional explicit RFC 3339 timestamp (defaults to transaction clock). */
  readonly now?: string | undefined;
  /** Optional deterministic id allocator. */
  readonly allocateId?: (
    events: ReadonlyArray<Readonly<Record<string, unknown>>>,
  ) => string;
  /** Optional explicit agent identity applied via `voiced`. */
  readonly voice?: AgentVoice | undefined;
  /** Skip `layer.json` protocol check when validating against a synthetic `PageView`. */
  readonly checkLayer?: boolean | undefined;
}

export interface PageTransactionHandle {
  readonly pageDir: string;
  readonly events: ReadonlyArray<EventRecord>;
  readonly cursor: number;
  /** Write already-admitted records atomically under the held log lock. */
  readonly appendRecords: (
    records: ReadonlyArray<EventRecord>,
  ) => Effect.Effect<
    ReadonlyArray<EventRecord>,
    DuplicateEventIdError | PlatformError.PlatformError
  >;
  /** Admit and append one event (with attempt idempotency & conflict detection). */
  readonly appendAdmitted: (
    event: Readonly<Record<string, unknown>>,
    options?: AppendAdmittedOptions,
  ) => Effect.Effect<
    { readonly record: EventRecord; readonly appended: boolean },
    | EventRefusedError
    | AttemptConflictError
    | DuplicateEventIdError
    | RefusedError
    | PlatformError.PlatformError,
    FileSystem.FileSystem | Path.Path
  >;
  /** Admit and append several events atomically (all or nothing). */
  readonly appendAllAdmitted: (
    events: ReadonlyArray<Readonly<Record<string, unknown>>>,
    options?: AppendAdmittedOptions,
  ) => Effect.Effect<
    ReadonlyArray<EventRecord>,
    | EventRefusedError
    | DuplicateEventIdError
    | RefusedError
    | PlatformError.PlatformError,
    FileSystem.FileSystem | Path.Path
  >;
}

const utf8FatalDecoder = new TextDecoder("utf-8", { fatal: true });
const utf8Encoder = new TextEncoder();

const countNewlines = (bytes: Uint8Array): number => {
  let count = 0;
  for (let i = 0; i < bytes.byteLength; i++) {
    if (bytes[i] === 0x0a) count++;
  }
  return count;
};

/**
 * Whether `bytes` ends in a complete valid JSON value missing only its trailing
 * LF byte (`event_log.only_newline_missing`), checked purely on the buffer already
 * read from `lock.fd`.
 */
const trailingChunkIsValidJson = (bytes: Uint8Array): boolean => {
  if (bytes.byteLength === 0 || bytes[bytes.byteLength - 1] === 0x0a) {
    return false;
  }
  const lastLf = bytes.lastIndexOf(0x0a);
  const tail = bytes.subarray(lastLf + 1);
  try {
    const text = utf8FatalDecoder.decode(tail);
    JSON.parse(text);
    return true;
  } catch {
    return false;
  }
};

const defaultNow: Effect.Effect<string> = DateTime.now.pipe(
  Effect.map(DateTime.formatIso),
);

const resolveSessionContext = (
  provider: SessionContextProvider | undefined,
  record: EventRecord,
): Effect.Effect<Readonly<Record<string, unknown>> | null> => {
  if (provider === undefined) return Effect.succeed(null);
  const out = provider(record);
  return Effect.isEffect(out) ? out : Effect.succeed(out);
};

/**
 * Run `use` under an exclusive `flock(2)` lease on `<pageDir>/events.jsonl`
 * (`openExisting: true`), reading the locked descriptor ONCE, repairing a
 * valid trailing JSON line missing its newline, and exposing atomic append
 * methods with `ftruncate` rollback on write/fsync failure.
 */
export const withPageTransaction = <A, E, R>(
  pageDir: string,
  options: PageTransactionOptions,
  use: (tx: PageTransactionHandle) => Effect.Effect<A, E, R>,
): Effect.Effect<
  A,
  E | LockTimeoutError | FileLockError | PlatformError.PlatformError,
  R | FileLock | FileSystem.FileSystem | Path.Path
> =>
  Effect.gen(function* () {
    const resolvedPageDir = yield* canonicalPath(pageDir);
    const pathService = yield* Path.Path;
    const eventsPath = pathService.join(resolvedPageDir, EVENTS_FILE);

    if (options.deadline !== undefined) {
      const deadlineMs = Duration.toMillis(Duration.fromInputUnsafe(options.deadline));
      if (deadlineMs <= 0) {
        return yield* new LockTimeoutError({
          path: eventsPath,
          message: `the deadline for ${resolvedPageDir} has passed`,
        });
      }
    }

    const fileLock = yield* FileLock;
    return yield* fileLock.withLock(
      eventsPath,
      (lock) =>
        Effect.gen(function* () {
          let bytes = yield* readFdAll(lock.fd);
          let needsLeadingNewline = false;

          if (bytes.byteLength > 0 && bytes[bytes.byteLength - 1] !== 0x0a) {
            if (trailingChunkIsValidJson(bytes)) {
              bytes = yield* ensureTrailingNewlineFd(
                lock.fd,
                bytes,
                options.atomicAppendIo,
              );
            } else {
              // Torn non-JSON fragment: leave untouched until an append ends it.
              needsLeadingNewline = true;
            }
          }

          let byteLength = bytes.byteLength;
          let lineCount = countNewlines(bytes);
          let currentEvents: Array<EventRecord> = [...parseEvents(bytes)];

          const appendRecords: PageTransactionHandle["appendRecords"] = Effect.fn(
            "PageTransaction.appendRecords",
          )(function* (records) {
            if (records.length === 0) return [];
            const existingIds = loggedIds(currentEvents);
            const duplicates: Array<string> = [];
            for (const record of records) {
              const id = record["id"];
              if (Predicate.isString(id) && existingIds.has(id)) {
                duplicates.push(id);
              }
            }
            if (duplicates.length > 0) {
              duplicates.sort();
              return yield* new DuplicateEventIdError({
                ids: duplicates,
                message: `event ids already exist: ${JSON.stringify(duplicates)}`,
              });
            }

            const lines: Array<string> = [];
            for (const record of records) {
              const { seq: _seq, ...withoutSeq } = record;
              const ctx = yield* resolveSessionContext(options.sessionContext, record);
              const stored: Record<string, unknown> =
                ctx !== null ? { ...withoutSeq, context: ctx } : withoutSeq;
              lines.push(`${jsonlLine(stored)}\n`);
            }

            const prefix = needsLeadingNewline ? "\n" : "";
            const payload = utf8Encoder.encode(`${prefix}${lines.join("")}`);
            yield* appendFdAtomic(lock.fd, payload, byteLength, options.atomicAppendIo);

            const beforeLines = lineCount + (needsLeadingNewline ? 1 : 0);
            const numbered: Array<EventRecord> = records.map((record, index) => ({
              ...record,
              seq: beforeLines + index + 1,
            }));
            byteLength += payload.byteLength;
            lineCount = beforeLines + records.length;
            needsLeadingNewline = false;
            currentEvents = [...currentEvents, ...numbered];
            return numbered;
          });

          const resolveView = (
            view: PageView | undefined,
          ): Effect.Effect<
            PageView,
            RefusedError | PlatformError.PlatformError,
            FileSystem.FileSystem | Path.Path
          > =>
            view !== undefined
              ? Effect.succeed(view)
              : loadPageSnapshotView(resolvedPageDir, currentEvents);

          const appendAllAdmitted: PageTransactionHandle["appendAllAdmitted"] =
            Effect.fn("PageTransaction.appendAllAdmitted")(
              function* (events, admitOptions) {
                if (events.length === 0) return [];
                const shouldCheckLayer =
                  admitOptions?.checkLayer ?? admitOptions?.view === undefined;
                if (shouldCheckLayer) {
                  const refusal = yield* writeRefusal(resolvedPageDir);
                  if (refusal !== null) {
                    return yield* eventRefused(refusal, events[0]!);
                  }
                }
                const view = yield* resolveView(admitOptions?.view);
                const now = admitOptions?.now ?? (yield* options.now ?? defaultNow);
                const admitted = admitEvents(view, currentEvents, events, {
                  now,
                  ...(admitOptions?.allocateId !== undefined
                    ? { allocateId: admitOptions.allocateId }
                    : {}),
                  ...(admitOptions?.voice !== undefined
                    ? { voice: admitOptions.voice }
                    : {}),
                });
                if (Result.isFailure(admitted)) {
                  return yield* admitted.failure;
                }
                return yield* appendRecords(admitted.success);
              },
            );

          const appendAdmitted: PageTransactionHandle["appendAdmitted"] = Effect.fn(
            "PageTransaction.appendAdmitted",
          )(function* (rawEvent, admitOptions) {
            const view = yield* resolveView(admitOptions?.view);
            const prepared = onThisPage(
              view.revisions,
              currentEvents,
              voiced(rawEvent, admitOptions?.voice),
            );
            const existing = matchingAttempt(currentEvents, prepared);
            if (Result.isFailure(existing)) {
              return yield* existing.failure;
            }
            if (existing.success !== null) {
              return { record: existing.success, appended: false };
            }
            const [record] = yield* appendAllAdmitted([prepared], {
              ...admitOptions,
              view,
            });
            return { record: record!, appended: true };
          });

          const handle: PageTransactionHandle = {
            pageDir: resolvedPageDir,
            get events() {
              return currentEvents;
            },
            get cursor() {
              return acknowledged(currentEvents);
            },
            appendRecords,
            appendAdmitted,
            appendAllAdmitted,
          };

          return yield* use(handle);
        }),
      {
        openExisting: true,
        ...(options.deadline !== undefined ? { deadline: options.deadline } : {}),
        ...(options.pollInterval !== undefined
          ? { pollInterval: options.pollInterval }
          : {}),
      },
    );
  });
