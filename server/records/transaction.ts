/**
 * Serialized page transaction (`withPageTransaction`) wrapping `FileLock.withLock`
 * on `events.jsonl` (`src/leaf/records/transaction.py`, `src/leaf/log/event_log.py`).
 *
 * Reads the locked descriptor once, repairs a valid trailing JSON line missing
 * its LF, and appends atomically via `pwrite` + `fsync` with `ftruncate`
 * rollback on failure. Session context is passed explicitly by callers.
 */
import {
  DateTime,
  Duration,
  Effect,
  FileSystem,
  Path,
  type PlatformError,
  Predicate,
  Schema,
} from "effect";
import { jsonlLine } from "../platform/command-result";
import { FileLock, type FileLockError, LockTimeoutError } from "../platform/file-lock";
import { appendFdAtomic, readFdAll } from "../platform/fs-ops";
import type { RefusedError } from "../platform/refusals";
import { listRevisions } from "../source/revisions";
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
  acknowledged,
  countNewlines,
  loggedIds,
  parseEvents,
} from "./events";
import { type EventRefusedError, eventRefused } from "./findings";

export class DuplicateEventIdError extends Schema.TaggedError<
  DuplicateEventIdError,
  { readonly brand: unique symbol }
>()("DuplicateEventIdError", {
  ids: Schema.Array(Schema.String),
  message: Schema.String,
}) {}

export interface PageTransactionOptions {
  /** Maximum duration to wait for `events.jsonl`'s lock. `<= 0` fails immediately. */
  readonly deadline?: Duration.Input | undefined;
  /** Clock override for stamped event timestamps (defaults to `DateTime.now`). */
  readonly now?: Effect.Effect<string> | undefined;
  /** Session context stored beside each record (decoupled from claims). */
  readonly sessionContext?:
    | ((record: EventRecord) => Readonly<Record<string, unknown>> | null)
    | undefined;
}

interface AppendAdmittedOptions {
  /** Explicit agent identity applied via `voiced`. */
  readonly voice?: AgentVoice;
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
const NEWLINE = Uint8Array.of(0x0a);

/**
 * Whether `bytes` ends in a complete valid JSON value missing only its trailing
 * LF byte (`event_log.only_newline_missing`), checked purely on the buffer already
 * read from `lock.fd`.
 */
const trailingChunkIsValidJson = (bytes: Uint8Array): boolean => {
  if (bytes.byteLength === 0 || bytes[bytes.byteLength - 1] === 0x0a) return false;
  const lastLf = bytes.lastIndexOf(0x0a);
  try {
    JSON.parse(utf8FatalDecoder.decode(bytes.subarray(lastLf + 1)));
    return true;
  } catch {
    return false;
  }
};

const defaultNow: Effect.Effect<string> = DateTime.now.pipe(
  Effect.map(DateTime.formatIso),
);

/**
 * Run `use` under an exclusive `flock(2)` lease on `<pageDir>/events.jsonl`
 * (`openExisting: true`), reading the locked descriptor once, repairing a valid
 * trailing JSON line missing its newline, and exposing atomic append methods
 * with `ftruncate` rollback on write/fsync failure.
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
              yield* appendFdAtomic(lock.fd, NEWLINE, bytes.byteLength);
              bytes = Buffer.concat([bytes, NEWLINE]);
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

            const lines: Array<string> = [];
            for (const record of records) {
              const { seq: _seq, ...withoutSeq } = record;
              const context = options.sessionContext?.(record) ?? null;
              const stored = context !== null ? { ...withoutSeq, context } : withoutSeq;
              lines.push(`${jsonlLine(stored)}\n`);
            }

            const prefix = needsLeadingNewline ? "\n" : "";
            const payload = utf8Encoder.encode(`${prefix}${lines.join("")}`);
            yield* appendFdAtomic(lock.fd, payload, byteLength);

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
                const now = yield* options.now ?? defaultNow;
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
