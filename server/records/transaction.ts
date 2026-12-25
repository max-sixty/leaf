/**
 * Serialized page transaction (`withPageTransaction`) wrapping `FileLock.withLock`
 * on `events.jsonl` (`src/leaf/records/transaction.py`, `src/leaf/log/event_log.py`).
 *
 * Reads the locked descriptor once, repairs a valid trailing JSON line missing
 * its LF, and appends atomically via `pwrite` + `fsync` with `ftruncate`
 * rollback on failure. Each record a session wrote is stored with that session's
 * `SessionContext`, which a caller neither passes nor sees.
 */
import {
  Context,
  Duration,
  Effect,
  FileSystem,
  Path,
  type PlatformError,
  Predicate,
  Schema,
} from "effect";
import { actingOn, jsonlLine } from "../platform/command-result";
import { FileLock, type FileLockError, LockTimeoutError } from "../platform/file-lock";
import { appendFdAtomic } from "../platform/fs-ops";
import { RefusedError, localNowIso } from "../platform/refusals";
import { type RevisionCache, listRevisions } from "../source/revisions";
import { EVENTS_FILE, canonicalPath } from "../storage/files";
import {
  type AgentVoice,
  admitEvents,
  loadPageSnapshotView,
  matchingAttempt,
  onThisPage,
  voiced,
  writeRefusal,
} from "./admission";
import {
  type EventRecord,
  type PageLog,
  acknowledged,
  loggedIds,
  readEvents,
  readLockedEvents,
} from "./events";
import { EventRefusedError, eventRefused } from "./findings";

export class DuplicateEventIdError extends Schema.TaggedError<
  DuplicateEventIdError,
  { readonly brand: unique symbol }
>()("DuplicateEventIdError", {
  ids: Schema.Array(Schema.String),
  message: Schema.String,
}) {}

/** The harness's details of a session, stored as `context` beside what it writes. */
export const SessionContext = Context.Reference<
  (
    pageDir: string,
    session: string,
  ) => Effect.Effect<Readonly<Record<string, unknown>> | null>
>("leaf/server/records/SessionContext", {
  defaultValue: () => () => Effect.succeed(null),
});

/** Turn a write that admission or the log refused into the command's refusal. */
export const refusingWrites = <A, E, R>(
  write: Effect.Effect<A, E | EventRefusedError | DuplicateEventIdError, R>,
): Effect.Effect<A, E | RefusedError, R> =>
  Effect.mapError(write, (err) =>
    err instanceof EventRefusedError
      ? new RefusedError({ reason: err.message, findings: [err.finding] })
      : err instanceof DuplicateEventIdError
        ? new RefusedError({ reason: err.message })
        : err,
  );

export interface PageTransactionOptions {
  /** Maximum duration to wait for `events.jsonl`'s lock. `<= 0` fails immediately. */
  readonly deadline?: Duration.Input | undefined;
  /** Clock override for stamped event timestamps (defaults to `DateTime.now`). */
  readonly now?: Effect.Effect<string> | undefined;
}

interface AppendAdmittedOptions {
  /** Explicit agent identity applied via `voiced`. */
  readonly voice?: AgentVoice;
}

export interface PageTransactionHandle extends PageLog {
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
    | DuplicateEventIdError
    | RefusedError
    | PlatformError.PlatformError,
    FileSystem.FileSystem | Path.Path | RevisionCache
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
    FileSystem.FileSystem | Path.Path | RevisionCache
  >;
}

const utf8Encoder = new TextEncoder();

/**
 * Run `use` under an exclusive `flock(2)` lease on `<pageDir>/events.jsonl`
 * (`openExisting: true`), reading the locked descriptor incrementally via the
 * per-`FileSystem` tail cache, repairing a valid trailing JSON line missing its
 * newline, and exposing atomic append methods with `ftruncate` rollback on
 * write/fsync failure.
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
    yield* actingOn(resolvedPageDir);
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
    // Parses the log before taking it, which leaves only what was added since.
    yield* readEvents(resolvedPageDir).pipe(Effect.ignore);
    return yield* fileLock.withLock(
      eventsPath,
      (lock) =>
        Effect.gen(function* () {
          const initial = yield* readLockedEvents(eventsPath, lock.fd);
          let byteLength = initial.byteLength;
          let lineCount = initial.lineCount;
          let needsLeadingNewline = initial.needsLeadingNewline;
          let currentEvents: Array<EventRecord> = initial.events;

          const appendRecords: PageTransactionHandle["appendRecords"] = Effect.fn(
            "PageTransaction.appendRecords",
          )(function* (records) {
            if (records.length === 0) return [];
            const existingIds = loggedIds(currentEvents);
            const duplicates: Array<string> = [];
            for (const record of records) {
              if (Predicate.isString(record.id) && existingIds.has(record.id)) {
                duplicates.push(record.id);
              }
            }
            if (duplicates.length > 0) {
              duplicates.sort();
              return yield* new DuplicateEventIdError({
                ids: duplicates,
                message: `event ids already exist: ${JSON.stringify(duplicates)}`,
              });
            }

            const contextOf = yield* SessionContext;
            const lines: Array<string> = [];
            for (const record of records) {
              const { seq: _seq, ...withoutSeq } = record;
              const context = Predicate.isString(record.session)
                ? yield* contextOf(resolvedPageDir, record.session)
                : null;
              const stored = context !== null ? { ...withoutSeq, context } : withoutSeq;
              lines.push(`${jsonlLine(stored)}\n`);
            }

            const hadLeadingNewline = needsLeadingNewline;
            const prefix = hadLeadingNewline ? "\n" : "";
            const payload = utf8Encoder.encode(`${prefix}${lines.join("")}`);
            yield* appendFdAtomic(lock.fd, payload, byteLength);

            const beforeLines = lineCount + (hadLeadingNewline ? 1 : 0);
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

          const appendAllAdmitted: PageTransactionHandle["appendAllAdmitted"] =
            Effect.fn("PageTransaction.appendAllAdmitted")(
              function* (events, admitOptions) {
                if (events.length === 0) return [];
                const refusal = yield* writeRefusal(resolvedPageDir);
                if (refusal !== null) return yield* eventRefused(refusal, events[0]!);
                const view = yield* loadPageSnapshotView(
                  resolvedPageDir,
                  currentEvents,
                  events,
                );
                const now = yield* options.now ?? localNowIso;
                const admitted = yield* Effect.fromResult(
                  admitEvents(view, currentEvents, events, { now, ...admitOptions }),
                );
                return yield* appendRecords(admitted);
              },
            );

          const appendAdmitted: PageTransactionHandle["appendAdmitted"] = Effect.fn(
            "PageTransaction.appendAdmitted",
          )(function* (rawEvent, admitOptions) {
            const event = onThisPage(
              listRevisions(currentEvents),
              currentEvents,
              voiced(rawEvent, admitOptions?.voice),
            );
            const existing = yield* Effect.fromResult(
              matchingAttempt(currentEvents, event),
            );
            if (existing !== null) return { record: existing, appended: false };
            const [record] = yield* appendAllAdmitted([event], admitOptions);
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
      },
    );
  });
