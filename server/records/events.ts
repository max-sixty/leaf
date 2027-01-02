/**
 * Event log JSONL serialization, parsing, and incremental tail reading.
 *
 * Pure parsing and cursor transitions stay plain TypeScript functions;
 * `readTail` reads incremental chunks through Effect's `FileSystem.File`.
 * Unknown event kinds and unrecognized fields are preserved verbatim.
 */
import {
  Effect,
  Equal,
  FileSystem,
  Option,
  Path,
  PlatformError,
  Predicate,
  Schema,
  Semaphore,
} from "effect";
import { appendFdAtomic, fstatFd } from "../platform/fs-ops";
import { getOrInsert, randomHex } from "../platform/util";
import { EVENTS_FILE, canonicalPath } from "../storage/files";
import type { Event as ContractEvent, EventMap } from "../../browser/types/kernel";
import type {
  ServedActionWords,
  ServedAnchor,
  ServedMessageEdited,
  ServedMessageWithdrawn,
} from "./served-readings";

export type { EventMap, ServedActionWords, ServedAnchor };

/** The fields every event holds. The rest are its kind's. */
export const EventRecord = Schema.StructWithRest(
  Schema.Struct({
    seq: Schema.Int,
    ts: Schema.String,
    id: Schema.String,
    author: Schema.String,
    kind: Schema.String,
  }),
  [Schema.Record(Schema.String, Schema.Unknown)],
);

export type EventRecord = ContractEvent;

export type FoldedMessage = ContractEvent & {
  /** What the harness called the message's session as it wrote. */
  readonly session_name?: string;
  readonly edited?: ServedMessageEdited;
  readonly withdrawn?: ServedMessageWithdrawn;
};

export type FoldedEdit = EventMap["edit"] & { readonly was?: string };

export const UNNAMED_AGENT = "Agent";

/**
 * Display name for an agent-authored event, or `null` for non-agent authors.
 */
export const agentName = (event: Readonly<Record<string, unknown>>): string | null => {
  if (event["author"] !== "agent") return null;
  const agent = event["agent"];
  return Predicate.isString(agent) && agent.length > 0 ? agent : UNNAMED_AGENT;
};

/** Every event id recorded in `events`. */
export const loggedIds = (
  events: ReadonlyArray<Readonly<Record<string, unknown>>>,
): Set<string> => {
  const ids = new Set<string>();
  for (const event of events) {
    if (Predicate.isString(event["id"])) {
      ids.add(event["id"]);
    }
  }
  return ids;
};

/** Allocate an unused 8-hex-char page-local event id. */
export const newEventId = (
  events: ReadonlyArray<Readonly<Record<string, unknown>>>,
): string => {
  const taken = loggedIds(events);
  while (true) {
    const candidate = randomHex(4);
    if (!taken.has(candidate)) return candidate;
  }
};

/** Event ids withdrawn by a logged `undo` event. */
export const withdrawnIds = (events: ReadonlyArray<EventRecord>): Set<string> => {
  const ids = new Set<string>();
  for (const event of events) {
    if (event.kind === "undo" && event.undoes.length > 0) {
      ids.add(event.undoes);
    }
  }
  return ids;
};

/**
 * Admission's decision that this event changes work the agent owes.
 */
export const requiresAgentAttention = (
  event: Readonly<Record<string, unknown>>,
): boolean => event["attention"] === true;

/**
 * The acknowledgement cursor: the greatest `through` among `ack` events, or `0`
 * before any.
 */
export const acknowledged = (events: ReadonlyArray<EventRecord>): number => {
  let cursor = 0;
  for (const event of events) {
    if (event.kind === "ack" && event.through > cursor) {
      cursor = event.through;
    }
  }
  return cursor;
};

/** The ids of the events the agent has been handed or has worked on. */
export const knownInput = (events: ReadonlyArray<EventRecord>): Set<string> =>
  new Set(
    events.flatMap((event) =>
      event.kind === "delivery" && event.phase === "opened"
        ? event.events
        : event.kind === "task_status"
          ? [event.item]
          : [],
    ),
  );

/**
 * Attention-marked events past `cursor`, with the edits a revision kept until the agent
 * has been told of them or of a later edit in their place, less those the user has undone
 * since, whose undo says so.
 */
export const unacknowledged = (
  events: ReadonlyArray<EventRecord>,
  cursor: number,
): Array<EventRecord> => {
  const told = knownInput(events);
  const kept = new Set(events.flatMap((event) => Object.values(event.kept ?? {})));
  const undone = withdrawnIds(events);
  const standing = events.filter((event) => !undone.has(event.id));
  const lastTold = new Map<string, number>();
  for (const event of standing) {
    if (event.kind !== "action" || !told.has(event.id)) continue;
    if (event.meaning.state?.record?.kind === "body") {
      lastTold.set(event.widget, event.seq);
    }
  }
  return standing.filter(
    (event) =>
      (event.seq > cursor && requiresAgentAttention(event)) ||
      (event.kind === "action" &&
        kept.has(event.id) &&
        event.seq > (lastTold.get(event.widget) ?? 0)),
  );
};

export class LogGoneError extends Schema.TaggedError<
  LogGoneError,
  { readonly brand: unique symbol }
>()("LogGoneError", {
  path: Schema.String,
  reason: Schema.Literals(["missing", "replaced", "truncated"]),
  message: Schema.String,
}) {}

const utf8FatalDecoder = new TextDecoder("utf-8", { fatal: true });

const isAsciiWhitespace = (byte: number): boolean =>
  byte === 0x20 ||
  byte === 0x09 ||
  byte === 0x0a ||
  byte === 0x0d ||
  byte === 0x0b ||
  byte === 0x0c;

const isBlankLine = (bytes: Uint8Array): boolean => {
  for (let i = 0; i < bytes.byteLength; i++) {
    if (!isAsciiWhitespace(bytes[i]!)) return false;
  }
  return true;
};

const splitLinesOnLf = (data: Uint8Array): Array<Uint8Array> => {
  const lines: Array<Uint8Array> = [];
  let start = 0;
  for (let i = 0; i < data.byteLength; i++) {
    if (data[i] === 0x0a) {
      lines.push(data.subarray(start, i));
      start = i + 1;
    }
  }
  if (start < data.byteLength) {
    lines.push(data.subarray(start));
  }
  return lines;
};

const countNewlines = (data: Uint8Array, end = data.byteLength): number => {
  let count = 0;
  for (let i = 0; i < end; i++) {
    if (data[i] === 0x0a) count++;
  }
  return count;
};

const lineStart = (data: Uint8Array, skipLines: number): number => {
  let offset = 0;
  for (let i = 0; i < skipLines; i++) {
    const nl = data.indexOf(0x0a, offset);
    if (nl === -1) return data.byteLength;
    offset = nl + 1;
  }
  return offset;
};

export interface ParsedJsonlObject {
  readonly line: number;
  readonly record: Readonly<Record<string, unknown>>;
}

/**
 * Decode LF-delimited JSON object lines from raw bytes, skipping blank lines,
 * torn UTF-8 sequences, invalid JSON, and non-object values while retaining
 * 1-based physical line numbers (`before + i + 1`). When `prefilter` is given,
 * raw lines failing it skip `JSON.parse`.
 */
export const parseJsonlObjects = (
  data: Uint8Array,
  options?: {
    readonly before?: number | undefined;
    readonly prefilter?: RegExp | undefined;
  },
): Array<ParsedJsonlObject> => {
  const before = options?.before ?? 0;
  const prefilter = options?.prefilter;
  const lines = splitLinesOnLf(data);
  const objects: Array<ParsedJsonlObject> = [];
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i]!;
    if (isBlankLine(line)) continue;
    let text: string;
    try {
      text = utf8FatalDecoder.decode(line);
    } catch {
      continue;
    }
    if (prefilter !== undefined && !prefilter.test(text)) continue;
    let parsed: unknown;
    try {
      parsed = JSON.parse(text);
    } catch {
      continue;
    }
    if (Predicate.isObject(parsed)) {
      objects.push({ line: before + i + 1, record: parsed });
    }
  }
  return objects;
};

const isEventRecord = (value: unknown): value is EventRecord =>
  Predicate.isObject(value) && Predicate.isNumber(value["seq"]);

/**
 * Construct an `EventRecord` from a parsed JSONL line, validated command, or
 * test fixture, stripping private session `context`, all but the session's name
 * (`session_name`), and optionally stamping `seq`.
 */
export const toEventRecord = (
  record: Readonly<Record<string, unknown>>,
  seq?: number,
): EventRecord => {
  const { context, ...out }: Record<string, unknown> = record;
  if (seq !== undefined) out["seq"] = seq;
  if (Predicate.isObject(context) && Predicate.isString(context["name"]))
    out["session_name"] = context["name"];
  if (!isEventRecord(out)) {
    throw new Error("event record requires numeric seq");
  }
  return out;
};

/**
 * Parse events from raw log bytes as application readings consume them:
 * strips private session `context` (`toEventRecord`), numbers each event by its 1-based line
 * (`before + i + 1`), and preserves unrecognized event kinds and extra fields.
 * Admission checked each event before it was logged, so none is checked again here.
 */
export const parseEvents = (data: Uint8Array, before = 0): ReadonlyArray<EventRecord> =>
  parseJsonlObjects(data, { before }).map(({ line, record }) =>
    toEventRecord(record, line),
  );

export interface TailState {
  readonly inode: bigint | undefined;
  readonly offset: number;
  readonly lines: number;
  readonly lastLine: Uint8Array;
}

export const initialTailState = (): TailState => ({
  inode: undefined,
  offset: 0,
  lines: 0,
  lastLine: new Uint8Array(0),
});

export interface TailAdvanceChunk {
  readonly inode: bigint;
  readonly heldPrefix: Uint8Array;
  readonly appended: Uint8Array;
}

export type TailAdvanceResult =
  | {
      readonly _tag: "ok";
      readonly state: TailState;
      readonly events: ReadonlyArray<EventRecord>;
      /** The lines among those read that hold no event. */
      readonly skipped: ReadonlyArray<number>;
    }
  | {
      readonly _tag: "gone";
      readonly reason: "replaced" | "truncated";
    };

/**
 * Pure incremental `Tail` advance:
 * verifies inode identity and the previously read last line bytes, consumes
 * only through the final LF (leaving any mid-flush partial line for the next
 * read), skips lines at or before `after` without parsing them, and updates
 * cursor state.
 */
export const advanceTail = (
  state: TailState,
  chunk: TailAdvanceChunk,
  after = 0,
): TailAdvanceResult => {
  if (state.inode !== undefined && chunk.inode !== state.inode) {
    return { _tag: "gone", reason: "replaced" };
  }
  if (!Equal.equals(chunk.heldPrefix, state.lastLine)) {
    return { _tag: "gone", reason: "truncated" };
  }

  const lastLf = chunk.appended.lastIndexOf(0x0a);
  const complete =
    lastLf === -1 ? new Uint8Array(0) : chunk.appended.subarray(0, lastLf + 1);
  const skip = Math.max(0, after - state.lines);
  const unread = lineStart(complete, skip);
  const skippedLines = countNewlines(complete, unread);
  const events = parseEvents(complete.subarray(unread), state.lines + skippedLines);

  const lines = state.lines + countNewlines(complete);
  const skipped: Array<number> = [];
  let line = state.lines + skippedLines + 1;
  for (const { seq } of events) {
    for (; line < seq; line++) skipped.push(line);
    line = seq + 1;
  }
  for (; line <= lines; line++) skipped.push(line);

  let nextLastLine = state.lastLine;
  if (complete.byteLength > 0) {
    const prevLf = complete.subarray(0, complete.byteLength - 1).lastIndexOf(0x0a);
    nextLastLine = complete.slice(prevLf + 1);
  }

  return {
    _tag: "ok",
    state: {
      inode: state.inode ?? chunk.inode,
      offset: state.offset + complete.byteLength,
      lines,
      lastLine: nextLastLine,
    },
    events,
    skipped,
  };
};

/** Up to `length` bytes of `file` from `offset`, fewer where it ends sooner. */
export const readRange = Effect.fnUntraced(function* (
  file: FileSystem.File,
  offset: number,
  length: number,
): Effect.fn.Return<Uint8Array, PlatformError.PlatformError> {
  if (length <= 0) return new Uint8Array(0);
  yield* file.seek(BigInt(offset), "start");
  const buffer = new Uint8Array(length);
  let total = 0;
  while (total < length) {
    const n = Number(yield* file.read(buffer.subarray(total)));
    if (n === 0) break;
    total += n;
  }
  return total === length ? buffer : buffer.subarray(0, total);
});

/**
 * Read newly appended complete lines from `logPath` advancing `state`, raising
 * `LogGoneError` on missing, replaced, or truncated logs and letting other I/O
 * errors (such as `PermissionDenied`) propagate as `PlatformError`.
 */
export const readTail = Effect.fn("events.readTail")(function* (
  logPath: string,
  state: TailState,
  after = 0,
): Effect.fn.Return<
  Omit<Extract<TailAdvanceResult, { readonly _tag: "ok" }>, "_tag">,
  LogGoneError | PlatformError.PlatformError,
  FileSystem.FileSystem
> {
  const fs = yield* FileSystem.FileSystem;
  const chunk = yield* Effect.scoped(
    Effect.gen(function* () {
      const file = yield* fs.open(logPath, { flag: "r" }).pipe(
        Effect.catchIf(
          (err) => err.reason._tag === "NotFound",
          () =>
            Effect.fail(
              new LogGoneError({
                path: logPath,
                reason: "missing",
                message: `${logPath} is gone`,
              }),
            ),
        ),
      );
      const st = yield* file.stat;
      const size = Number(st.size);
      const prefixStart = state.offset - state.lastLine.byteLength;
      if (size < state.offset || prefixStart < 0) {
        return yield* new LogGoneError({
          path: logPath,
          reason: "truncated",
          message: `${logPath} is gone`,
        });
      }
      const heldPrefix = yield* readRange(file, prefixStart, state.lastLine.byteLength);
      const appended = yield* readRange(file, state.offset, size - state.offset);
      return {
        inode: Option.getOrElse(st.ino, () => 0n),
        heldPrefix,
        appended,
      };
    }),
  );

  const advanced = advanceTail(state, chunk, after);
  if (advanced._tag === "gone") {
    return yield* new LogGoneError({
      path: logPath,
      reason: advanced.reason,
      message: `${logPath} is gone`,
    });
  }
  return advanced;
});

const BACK_BLOCK_BYTES = 256 * 1024;

/**
 * Read a growing JSONL file back from its end, a block at a time, until a block holds a
 * record `reaches` accepts: the records read whose line matches `prefilter`, in order, and
 * the state from which `readTail` goes on.
 */
export const readBack = Effect.fnUntraced(function* (
  file: FileSystem.File,
  prefilter: RegExp,
  reaches: (record: unknown) => boolean,
): Effect.fn.Return<
  { readonly state: TailState; readonly records: ReadonlyArray<unknown> },
  PlatformError.PlatformError
> {
  const { ino, size } = yield* file.stat;
  let state: TailState = {
    ...initialTailState(),
    inode: Option.getOrElse(ino, () => 0n),
  };
  const records: Array<unknown> = [];
  let position = Number(size);
  let lineEnd: Uint8Array = new Uint8Array(0);
  let reached = false;
  while (position > 0 && !reached) {
    const start = Math.max(0, position - BACK_BLOCK_BYTES);
    let block = Buffer.concat([
      yield* readRange(file, start, position - start),
      lineEnd,
    ]);
    position = start;
    if (state.offset === 0) {
      block = block.subarray(0, block.lastIndexOf("\n") + 1);
      if (block.length === 0) continue;
      state = {
        ...state,
        offset: start + block.length,
        lastLine: new Uint8Array(block.subarray(-1024)),
      };
    }
    const whole = start === 0 ? 0 : block.indexOf("\n") + 1 || block.length;
    lineEnd = block.subarray(0, whole);
    const read = parseJsonlObjects(block.subarray(whole), { prefilter });
    records.unshift(...read.map(({ record }) => record));
    reached = read.some(({ record }) => reaches(record));
  }
  return { state, records };
});

interface EventLogSnapshot {
  readonly tail: TailState;
  readonly events: ReadonlyArray<EventRecord>;
  readonly attempts: ReadonlySet<string>;
}

interface EventLogSlot {
  readonly lock: Semaphore.Semaphore;
  snapshot: EventLogSnapshot | undefined;
}

const eventLogCache = new WeakMap<FileSystem.FileSystem, Map<string, EventLogSlot>>();

const slotForPath = (fs: FileSystem.FileSystem, logPath: string): EventLogSlot => {
  const byPath = getOrInsert(eventLogCache, fs, () => new Map<string, EventLogSlot>());
  return getOrInsert(byPath, logPath, () => ({
    lock: Semaphore.makeUnsafe(1),
    snapshot: undefined,
  }));
};

const makeSnapshot = (
  tail: TailState,
  events: ReadonlyArray<EventRecord>,
): EventLogSnapshot => {
  const attempts = new Set<string>();
  for (const ev of events) {
    if (typeof ev.attempt === "string" && ev.attempt.length > 0) {
      attempts.add(ev.attempt);
    }
  }
  return { tail, events: [...events], attempts };
};

const extendSnapshot = (
  prev: EventLogSnapshot,
  nextTail: TailState,
  added: ReadonlyArray<EventRecord>,
): EventLogSnapshot => {
  if (added.length === 0) {
    return { tail: nextTail, events: prev.events, attempts: prev.attempts };
  }
  let attempts = prev.attempts;
  let copied: Set<string> | undefined;
  for (const ev of added) {
    if (typeof ev.attempt === "string" && ev.attempt.length > 0) {
      if (copied === undefined) {
        copied = new Set(prev.attempts);
        attempts = copied;
      }
      copied.add(ev.attempt);
    }
  }
  return {
    tail: nextTail,
    events: [...prev.events, ...added],
    attempts,
  };
};

const readCachedLog = Effect.fnUntraced(function* (
  pageDir: string,
): Effect.fn.Return<
  EventLogSnapshot | undefined,
  PlatformError.PlatformError,
  FileSystem.FileSystem | Path.Path
> {
  const fs = yield* FileSystem.FileSystem;
  const pathService = yield* Path.Path;
  const logPath = pathService.join(pageDir, EVENTS_FILE);
  const slot = slotForPath(fs, logPath);

  return yield* slot.lock.withPermits(1)(
    Effect.gen(function* () {
      const prev = slot.snapshot;
      if (prev !== undefined) {
        const step = yield* readTail(logPath, prev.tail).pipe(Effect.result);
        if (step._tag === "Success") {
          const next =
            step.success.events.length > 0 ||
            step.success.state.offset !== prev.tail.offset
              ? extendSnapshot(prev, step.success.state, step.success.events)
              : prev;
          slot.snapshot = next;
          return next;
        }
        if (step.failure._tag !== "LogGoneError") {
          return yield* step.failure;
        }
        slot.snapshot = undefined;
        if (step.failure.reason === "missing") {
          return undefined;
        }
      }

      const fresh = yield* readTail(logPath, initialTailState()).pipe(Effect.result);
      if (fresh._tag === "Success") {
        const next = makeSnapshot(fresh.success.state, fresh.success.events);
        slot.snapshot = next;
        return next;
      }
      if (fresh.failure._tag === "LogGoneError") {
        return undefined;
      }
      return yield* fresh.failure;
    }),
  );
});

/**
 * Read and parse `<pageDir>/events.jsonl` incrementally without taking the log
 * lock, returning `[]` when absent. Unchanged logs parse 0 lines; appended logs
 * parse only the newly written bytes; concurrent readers serialize per path.
 */
export const readEvents = Effect.fn("events.readEvents")(function* (
  pageDir: string,
): Effect.fn.Return<
  ReadonlyArray<EventRecord>,
  PlatformError.PlatformError,
  FileSystem.FileSystem | Path.Path
> {
  const cached = yield* readCachedLog(pageDir);
  return cached !== undefined ? [...cached.events] : [];
});

export interface PageLog {
  readonly pageDir: string;
  readonly events: ReadonlyArray<EventRecord>;
  readonly cursor: number;
}

/**
 * A page's log for a reading that writes nothing, or `undefined` once the page is
 * gone. It takes no lock, so a person's send never waits for it.
 */
export const readPageLog = Effect.fn("events.readPageLog")(function* (
  pageDir: string,
): Effect.fn.Return<
  PageLog | undefined,
  PlatformError.PlatformError,
  FileSystem.FileSystem | Path.Path
> {
  const resolved = yield* canonicalPath(pageDir);
  const cached = yield* readCachedLog(resolved);
  if (cached === undefined) return undefined;
  const { events } = cached;
  return { pageDir: resolved, events, cursor: acknowledged(events) };
});

/**
 * Return the subset of `candidates` already admitted in `<pageDir>/events.jsonl`
 * via O(1) lookup against the incremental cached event tail.
 */
export const admittedAttempts = Effect.fn("events.admittedAttempts")(function* (
  pageDir: string,
  candidates: ReadonlyArray<string>,
): Effect.fn.Return<
  ReadonlySet<string>,
  PlatformError.PlatformError,
  FileSystem.FileSystem | Path.Path
> {
  if (candidates.length === 0) return new Set();
  const cached = yield* readCachedLog(pageDir).pipe(
    Effect.orElseSucceed(() => undefined),
  );
  if (cached === undefined || cached.attempts.size === 0) return new Set();
  const found = new Set<string>();
  for (const candidate of candidates) {
    if (cached.attempts.has(candidate)) found.add(candidate);
  }
  return found;
});

/** The log for the holder of its lock, which found the page there. */
export const readLockedLog = (
  pageDir: string,
): Effect.Effect<
  EventLogSnapshot,
  PlatformError.PlatformError,
  FileSystem.FileSystem | Path.Path
> =>
  readCachedLog(pageDir).pipe(
    Effect.filterOrFail(Predicate.isNotUndefined, () =>
      PlatformError.systemError({
        _tag: "NotFound",
        module: "FileSystem",
        method: "open",
        pathOrDescriptor: pageDir,
      }),
    ),
  );

/**
 * End the locked log's last line where it lacks its newline, which only a writer that
 * died leaves, and give the offset the next line starts at. The line then counts where
 * it holds a whole event, and is skipped where it doesn't.
 */
export const endLastLine = Effect.fn("events.endLastLine")(function* (
  fd: number,
  log: EventLogSnapshot,
): Effect.fn.Return<number, PlatformError.PlatformError> {
  const { size } = yield* fstatFd(fd);
  const end = Number(size);
  if (log.tail.offset === end) return end;
  yield* appendFdAtomic(fd, Uint8Array.of(0x0a), end);
  return end + 1;
});
