/**
 * Event log JSONL serialization, parsing, and incremental tail reading
 * (`src/leaf/base/event_reader.py`, `src/leaf/log/event_log.py`).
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
  type PlatformError,
  Predicate,
  Schema,
} from "effect";
import {
  appendFdAtomic,
  fstatFdIdentity,
  preadFdRange,
  readFdAll,
} from "../platform/fs-ops";
import { EVENTS_FILE } from "../storage/files";
import type {
  Event as ContractEvent,
  EventMap,
  ServedActionWords,
  ServedAnchor,
  ServedMessageEdited,
  ServedMessageWithdrawn,
} from "../../browser/types/contract";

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

type WithExtras<T> = T extends unknown ? T & Readonly<Record<string, unknown>> : never;

export type EventRecord = WithExtras<ContractEvent>;

export type FoldedMessage = WithExtras<ContractEvent> & {
  readonly edited?: ServedMessageEdited;
  readonly withdrawn?: ServedMessageWithdrawn;
};

export type FoldedEdit = EventMap["edit"] & { readonly was?: string };

/** Look up `key` in `map`, inserting and returning `create()` when absent. */
export const getOrInsert = <K, V>(map: Map<K, V>, key: K, create: () => V): V => {
  const existing = map.get(key);
  if (existing !== undefined) return existing;
  const created = create();
  map.set(key, created);
  return created;
};

export const UNNAMED_AGENT = "Agent";

/**
 * Display name for an agent-authored event, or `null` for non-agent authors
 * (`src/leaf/base/schema.py:agent_name`).
 */
export const agentName = (event: Readonly<Record<string, unknown>>): string | null => {
  if (event["author"] !== "agent") return null;
  const agent = event["agent"];
  return Predicate.isString(agent) && agent.length > 0 ? agent : UNNAMED_AGENT;
};

/** Every event id recorded in `events` (`event_log.logged_ids`). */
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

/**
 * Admission's decision that this event changes work the agent owes
 * (`transaction.requires_agent_attention`).
 */
export const requiresAgentAttention = (
  event: Readonly<Record<string, unknown>>,
): boolean => event["attention"] === true;

/**
 * The acknowledgement cursor: the greatest `through` among `ack` events, or `0`
 * before any (`transaction.acknowledged`).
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

/**
 * Attention-marked events past `cursor` (`transaction.unacknowledged`).
 */
export const unacknowledged = (
  events: ReadonlyArray<EventRecord>,
  cursor: number,
): Array<EventRecord> =>
  events.filter((event) => event.seq > cursor && requiresAgentAttention(event));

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

export const countNewlines = (data: Uint8Array, end = data.byteLength): number => {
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
 * test fixture, stripping private session `context` and optionally stamping `seq`.
 */
export const toEventRecord = (
  record: Readonly<Record<string, unknown>>,
  seq?: number,
): EventRecord => {
  const base =
    "context" in record ? (({ context: _context, ...rest }) => rest)(record) : record;
  const out: Record<string, unknown> =
    seq !== undefined ? { ...base, seq } : { ...base };
  if (!isEventRecord(out)) {
    throw new Error("event record requires numeric seq");
  }
  return out;
};

/**
 * Parse events from raw log bytes as application readings consume them:
 * strips private session `context`, numbers each event by its 1-based line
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
    }
  | {
      readonly _tag: "gone";
      readonly reason: "replaced" | "truncated";
    };

/**
 * Pure incremental `Tail` advance (`event_reader.Tail.read_on`):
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
      lines: state.lines + countNewlines(complete),
      lastLine: nextLastLine,
    },
    events,
  };
};

const readRange = Effect.fnUntraced(function* (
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
  { readonly state: TailState; readonly events: ReadonlyArray<EventRecord> },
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
  return { state: advanced.state, events: advanced.events };
});

interface CachedEventLog {
  tail: TailState;
  events: Array<EventRecord>;
  attempts: Set<string>;
}

const eventLogCache = new WeakMap<FileSystem.FileSystem, Map<string, CachedEventLog>>();

const cacheForFs = (fs: FileSystem.FileSystem): Map<string, CachedEventLog> => {
  let byPath = eventLogCache.get(fs);
  if (byPath === undefined) {
    byPath = new Map<string, CachedEventLog>();
    eventLogCache.set(fs, byPath);
  }
  return byPath;
};

const lastCompleteLine = (bytes: Uint8Array): Uint8Array => {
  if (bytes.byteLength === 0) return new Uint8Array(0);
  const prevLf = bytes.subarray(0, bytes.byteLength - 1).lastIndexOf(0x0a);
  return bytes.slice(prevLf + 1);
};

const makeCachedLog = (
  tail: TailState,
  events: ReadonlyArray<EventRecord>,
): CachedEventLog => {
  const attempts = new Set<string>();
  for (const ev of events) {
    if (typeof ev.attempt === "string" && ev.attempt.length > 0) {
      attempts.add(ev.attempt);
    }
  }
  return { tail, events: [...events], attempts };
};

const appendToCachedLog = (
  cached: CachedEventLog,
  nextTail: TailState,
  added: ReadonlyArray<EventRecord>,
): void => {
  cached.tail = nextTail;
  for (const ev of added) {
    cached.events.push(ev);
    if (typeof ev.attempt === "string" && ev.attempt.length > 0) {
      cached.attempts.add(ev.attempt);
    }
  }
};

const readCachedLog = Effect.fnUntraced(function* (
  pageDir: string,
): Effect.fn.Return<
  CachedEventLog | undefined,
  PlatformError.PlatformError,
  FileSystem.FileSystem | Path.Path
> {
  const fs = yield* FileSystem.FileSystem;
  const pathService = yield* Path.Path;
  const logPath = pathService.join(pageDir, EVENTS_FILE);
  const byPath = cacheForFs(fs);
  const cached = byPath.get(logPath);

  if (cached !== undefined) {
    const step = yield* readTail(logPath, cached.tail).pipe(Effect.result);
    if (step._tag === "Success") {
      if (
        step.success.events.length > 0 ||
        step.success.state.offset !== cached.tail.offset
      ) {
        appendToCachedLog(cached, step.success.state, step.success.events);
      }
      return cached;
    }
    if (step.failure._tag !== "LogGoneError") {
      return yield* step.failure;
    }
    byPath.delete(logPath);
    if (step.failure.reason === "missing") {
      return undefined;
    }
  }

  const fresh = yield* readTail(logPath, initialTailState()).pipe(Effect.result);
  if (fresh._tag === "Success") {
    const entry = makeCachedLog(fresh.success.state, fresh.success.events);
    byPath.set(logPath, entry);
    return entry;
  }
  if (fresh.failure._tag === "LogGoneError") {
    return undefined;
  }
  return yield* fresh.failure;
});

/**
 * Read and parse `<pageDir>/events.jsonl` incrementally without taking the log
 * lock, returning `[]` when absent. Unchanged logs parse 0 lines; appended logs
 * parse only the newly written bytes.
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

const NEWLINE_BYTE = Uint8Array.of(0x0a);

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

export interface LockedEventsState {
  readonly events: Array<EventRecord>;
  readonly byteLength: number;
  readonly lineCount: number;
  readonly needsLeadingNewline: boolean;
}

/**
 * Read a locked `events.jsonl` descriptor using the per-`FileSystem` incremental
 * tail cache whenever inode, offset, and `lastLine` still match; repairs a valid
 * trailing JSON record missing its trailing LF.
 */
export const readLockedEvents = Effect.fn("events.readLockedEvents")(function* (
  eventsPath: string,
  fd: number,
): Effect.fn.Return<
  LockedEventsState,
  PlatformError.PlatformError,
  FileSystem.FileSystem
> {
  const fs = yield* FileSystem.FileSystem;
  const byPath = cacheForFs(fs);
  const { ino, size } = yield* fstatFdIdentity(fd);
  const cached = byPath.get(eventsPath);

  if (
    cached !== undefined &&
    cached.tail.inode === ino &&
    size >= cached.tail.offset &&
    cached.tail.offset - cached.tail.lastLine.byteLength >= 0
  ) {
    const heldPrefix = yield* preadFdRange(
      fd,
      cached.tail.offset - cached.tail.lastLine.byteLength,
      cached.tail.lastLine.byteLength,
    );
    if (Equal.equals(heldPrefix, cached.tail.lastLine)) {
      if (size === cached.tail.offset) {
        return {
          events: [...cached.events],
          byteLength: size,
          lineCount: cached.tail.lines,
          needsLeadingNewline: false,
        };
      }
      let delta = yield* preadFdRange(
        fd,
        cached.tail.offset,
        size - cached.tail.offset,
      );
      let byteLength = size;
      let needsLeadingNewline = false;
      if (delta.byteLength > 0 && delta[delta.byteLength - 1] !== 0x0a) {
        if (trailingChunkIsValidJson(delta)) {
          yield* appendFdAtomic(fd, NEWLINE_BYTE, byteLength);
          delta = Buffer.concat([delta, NEWLINE_BYTE]);
          byteLength += 1;
        } else {
          needsLeadingNewline = true;
        }
      }
      const lastLf = delta.lastIndexOf(0x0a);
      const complete =
        lastLf === -1 ? new Uint8Array(0) : delta.subarray(0, lastLf + 1);
      const added = parseEvents(complete, cached.tail.lines);
      const addedLines = countNewlines(complete);
      const nextTail: TailState = {
        inode: ino,
        offset: cached.tail.offset + complete.byteLength,
        lines: cached.tail.lines + addedLines,
        lastLine:
          complete.byteLength > 0 ? lastCompleteLine(complete) : cached.tail.lastLine,
      };
      if (!needsLeadingNewline) {
        appendToCachedLog(cached, nextTail, added);
      } else {
        byPath.delete(eventsPath);
      }
      return {
        events: [...cached.events, ...(needsLeadingNewline ? added : [])],
        byteLength,
        lineCount: nextTail.lines,
        needsLeadingNewline,
      };
    }
  }

  let bytes = yield* readFdAll(fd);
  let needsLeadingNewline = false;
  if (bytes.byteLength > 0 && bytes[bytes.byteLength - 1] !== 0x0a) {
    if (trailingChunkIsValidJson(bytes)) {
      yield* appendFdAtomic(fd, NEWLINE_BYTE, bytes.byteLength);
      bytes = Buffer.concat([bytes, NEWLINE_BYTE]);
    } else {
      needsLeadingNewline = true;
    }
  }
  const events = [...parseEvents(bytes)];
  const lineCount = countNewlines(bytes);
  if (!needsLeadingNewline) {
    const tail: TailState = {
      inode: ino,
      offset: bytes.byteLength,
      lines: lineCount,
      lastLine: lastCompleteLine(bytes),
    };
    byPath.set(eventsPath, makeCachedLog(tail, events));
  } else {
    byPath.delete(eventsPath);
  }
  return {
    events,
    byteLength: bytes.byteLength,
    lineCount,
    needsLeadingNewline,
  };
});

/**
 * Advance the per-`FileSystem` cached event tail immediately after an atomic
 * append under `events.jsonl`'s lock so subsequent readers parse 0 lines.
 */
export const recordAppendedEvents = (
  fs: FileSystem.FileSystem,
  eventsPath: string,
  payload: Uint8Array,
  appended: ReadonlyArray<EventRecord>,
  hadLeadingNewline: boolean,
): void => {
  const byPath = cacheForFs(fs);
  if (hadLeadingNewline) {
    byPath.delete(eventsPath);
    return;
  }
  const cached = byPath.get(eventsPath);
  if (cached === undefined) return;
  const nextTail: TailState = {
    inode: cached.tail.inode,
    offset: cached.tail.offset + payload.byteLength,
    lines: cached.tail.lines + countNewlines(payload),
    lastLine: payload.byteLength > 0 ? lastCompleteLine(payload) : cached.tail.lastLine,
  };
  appendToCachedLog(cached, nextTail, appended);
};
