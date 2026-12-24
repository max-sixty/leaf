/**
 * Diagnostic observation log reader (`src/leaf/log/observation_log.py`).
 *
 * Reads archived chunks (`observations/*.jsonl.gz`, `observations/*.jsonl`),
 * the live trace (`observations.jsonl`), and stored semantic events
 * (`events.jsonl`, with private session `context` promoted to the wrapper) into
 * one host-time-ordered stream without taking the writer lock. Retries if a
 * rotation changes `observations/` mid-read so no chunk is dropped or read
 * twice, skips malformed/torn lines, deduplicates retried client rows on
 * `(tab, sequence)` before lower-bound time and tab filtering, and sorts by
 * `(host instant, sequence, arrival order)`.
 */
import {
  DateTime,
  Effect,
  Equal,
  FileSystem,
  Option,
  Path,
  type PlatformError,
  Predicate,
  Schema,
} from "effect";
import { EVENTS_FILE } from "../storage/files";
import { type EventRecord, parseEvents } from "./events";

export const OBSERVATIONS_FILE = "observations.jsonl";
export const OBSERVATIONS_ARCHIVE_DIR = "observations";

export type ObservationRecord = Readonly<Record<string, unknown>>;

/**
 * Exact UTC instant in epoch microseconds, matching Python `datetime`
 * microsecond resolution for ordering and `[since, until)` comparisons.
 */
export type ObservationInstant = bigint;

export class InvalidObservationTimeError extends Schema.TaggedError<
  InvalidObservationTimeError,
  { readonly brand: unique symbol }
>()("InvalidObservationTimeError", {
  value: Schema.String,
  message: Schema.String,
}) {}

export interface ReadObservationsOptions {
  readonly tab?: string | undefined;
  readonly since?: ObservationInstant | undefined;
  readonly until?: ObservationInstant | undefined;
  readonly types?: ReadonlyArray<string> | undefined;
}

const RFC3339_DATE_TIME_RE =
  /^(\d{4})-(\d{2})-(\d{2})[Tt](\d{2}):(\d{2}):(\d{2})(?:\.(\d+))?(?:([Zz])|([+-])(\d{2}):(\d{2}))$/;

const REGEX_META_RE = /[.*+?^${}()|[\]\\]/g;

const utf8FatalDecoder = new TextDecoder("utf-8", { fatal: true });

const invalidTimeError = (value: string): InvalidObservationTimeError =>
  new InvalidObservationTimeError({
    value,
    message: `'${value}' is not an RFC 3339 time with its timezone offset`,
  });

/**
 * Pure RFC 3339 timestamp parser (`state.aware_instant`): requires an explicit
 * timezone offset (`Z`, `z`, or `±HH:MM`), rejects out-of-range calendar dates
 * (such as Feb 29 on a non-leap year) without rollover, and truncates
 * fractional seconds to microsecond resolution matching Python's `fromisoformat`.
 */
export const parseAwareInstant = (value: string): Option.Option<ObservationInstant> => {
  const match = RFC3339_DATE_TIME_RE.exec(value);
  if (match === null) return Option.none();

  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  const hour = Number(match[4]);
  const minute = Number(match[5]);
  const second = Number(match[6]);
  const fraction = match[7];
  const micros =
    fraction === undefined ? 0 : Number(fraction.slice(0, 6).padEnd(6, "0"));

  if (
    year < 1 ||
    month < 1 ||
    month > 12 ||
    day < 1 ||
    day > 31 ||
    hour > 23 ||
    minute > 59 ||
    second > 59
  ) {
    return Option.none();
  }

  let offsetMinutes = 0;
  if (match[8] === undefined) {
    const offHour = Number(match[10]);
    const offMinute = Number(match[11]);
    if (offHour > 23 || offMinute > 59) {
      return Option.none();
    }
    offsetMinutes = (match[9] === "-" ? -1 : 1) * (offHour * 60 + offMinute);
  }

  const wall = DateTime.make({ year, month, day, hour, minute, second });
  if (Option.isNone(wall)) return Option.none();

  const parts = DateTime.toPartsUtc(wall.value);
  if (parts.year !== year || parts.month !== month || parts.day !== day) {
    return Option.none();
  }

  return Option.some(
    BigInt(wall.value.epochMilliseconds - offsetMinutes * 60_000) * 1_000n +
      BigInt(micros),
  );
};

/**
 * Parse a timestamp in Leaf's RFC 3339 date-time format (`observation_time`),
 * failing with `InvalidObservationTimeError` if missing a timezone offset or
 * invalid.
 */
export const observationTime = (
  value: string,
): Effect.Effect<ObservationInstant, InvalidObservationTimeError> =>
  Effect.fromOption(parseAwareInstant(value)).pipe(
    Effect.mapError(() => invalidTimeError(value)),
  );

const buildTypePattern = (types: ReadonlyArray<string>): RegExp | undefined => {
  if (types.length === 0) return undefined;
  const alts = types.map((name) =>
    JSON.stringify(name).slice(1, -1).replace(REGEX_META_RE, "\\$&"),
  );
  return new RegExp(`"type"\\s*:\\s*"(?:${alts.join("|")})"`);
};

const parseTraceLines = (
  data: Uint8Array,
  typePattern: RegExp | undefined,
  out: Array<ObservationRecord>,
): void => {
  let start = 0;
  for (let i = 0; i <= data.byteLength; i++) {
    if (i < data.byteLength && data[i] !== 0x0a) continue;
    const line = data.subarray(start, i);
    start = i + 1;
    if (line.byteLength === 0) continue;
    let text: string;
    try {
      text = utf8FatalDecoder.decode(line);
    } catch {
      continue;
    }
    if (typePattern !== undefined && !typePattern.test(text)) continue;
    let parsed: unknown;
    try {
      parsed = JSON.parse(text);
    } catch {
      continue;
    }
    if (Predicate.isObject(parsed)) {
      out.push(parsed);
    }
  }
};

const wrapStoredEvents = (
  events: ReadonlyArray<EventRecord>,
): Array<ObservationRecord> =>
  events.map((event) => {
    const { context = null, ...withoutContext } = event;
    return {
      source: "semantic",
      type: "event",
      context,
      ts: withoutContext.ts,
      event: withoutContext,
    };
  });

const selectArchives = (sortedNames: ReadonlyArray<string>): ReadonlyArray<string> => {
  const gzNames = new Set(sortedNames.filter((name) => name.endsWith(".jsonl.gz")));
  return sortedNames.filter((name) => gzNames.has(name) || !gzNames.has(`${name}.gz`));
};

const filterAndOrderObservations = Effect.fnUntraced(function* (
  rows: ReadonlyArray<ObservationRecord>,
  options: ReadObservationsOptions = {},
): Effect.fn.Return<ReadonlyArray<ObservationRecord>, InvalidObservationTimeError> {
  const want = new Set(options.types ?? []);
  const seenClient = new Map<unknown, Set<unknown>>();
  const dated: Array<{
    readonly stamp: ObservationInstant;
    readonly sequence: number;
    readonly index: number;
    readonly row: ObservationRecord;
  }> = [];

  for (const row of rows) {
    if (want.size > 0 && (!Predicate.isString(row.type) || !want.has(row.type))) {
      continue;
    }
    if (!Predicate.isString(row.ts)) {
      return yield* invalidTimeError(String(row.ts));
    }
    const stampOpt = parseAwareInstant(row.ts);
    if (Option.isNone(stampOpt)) {
      return yield* invalidTimeError(row.ts);
    }
    const stamp = stampOpt.value;
    if (options.until !== undefined && stamp >= options.until) {
      continue;
    }
    if (row.source === "client") {
      let tabSeen = seenClient.get(row.tab);
      if (tabSeen === undefined) {
        tabSeen = new Set();
        seenClient.set(row.tab, tabSeen);
      }
      if (tabSeen.has(row.sequence)) {
        continue;
      }
      tabSeen.add(row.sequence);
    }
    dated.push({
      stamp,
      sequence: Predicate.isNumber(row.sequence) ? row.sequence : 0,
      index: dated.length,
      row,
    });
  }

  dated.sort((a, b) => {
    if (a.stamp !== b.stamp) return a.stamp < b.stamp ? -1 : 1;
    if (a.sequence !== b.sequence) return a.sequence - b.sequence;
    return a.index - b.index;
  });

  const result: Array<ObservationRecord> = [];
  for (const entry of dated) {
    if (options.tab !== undefined && entry.row.tab !== options.tab) {
      continue;
    }
    if (options.since !== undefined && entry.stamp < options.since) {
      continue;
    }
    result.push(entry.row);
  }
  return result;
});

const archiveNames = Effect.fnUntraced(function* (
  archiveDir: string,
): Effect.fn.Return<
  ReadonlyArray<string>,
  PlatformError.PlatformError,
  FileSystem.FileSystem
> {
  const fs = yield* FileSystem.FileSystem;
  const entries = yield* fs.readDirectory(archiveDir).pipe(
    Effect.catchIf(
      (err) => err.reason._tag === "NotFound",
      () => Effect.succeed([] as Array<string>),
    ),
  );
  return entries
    .filter((name) => name.endsWith(".jsonl.gz") || name.endsWith(".jsonl"))
    .sort((a, b) => (a < b ? -1 : a > b ? 1 : 0));
});

class CorruptArchiveError {
  readonly _tag = "CorruptArchiveError";
}

const readArchiveChunk = Effect.fnUntraced(function* (
  chunkPath: string,
  isGzip: boolean,
): Effect.fn.Return<
  Uint8Array | undefined,
  PlatformError.PlatformError,
  FileSystem.FileSystem
> {
  const fs = yield* FileSystem.FileSystem;
  const bytes = yield* fs.readFile(chunkPath).pipe(
    Effect.catchIf(
      (err) => err.reason._tag === "NotFound",
      () => Effect.undefined,
    ),
  );
  if (bytes === undefined) return undefined;
  if (!isGzip) return bytes;
  return yield* Effect.try({
    try: () => Bun.gunzipSync(bytes as Uint8Array<ArrayBuffer>),
    catch: () => new CorruptArchiveError(),
  }).pipe(Effect.catchTag("CorruptArchiveError", () => Effect.undefined));
});

const readTraceRows = Effect.fnUntraced(function* (
  pageDir: string,
  typePattern: RegExp | undefined,
): Effect.fn.Return<
  Array<ObservationRecord>,
  PlatformError.PlatformError,
  FileSystem.FileSystem | Path.Path
> {
  const fs = yield* FileSystem.FileSystem;
  const pathService = yield* Path.Path;
  const archiveDir = pathService.join(pageDir, OBSERVATIONS_ARCHIVE_DIR);
  const livePath = pathService.join(pageDir, OBSERVATIONS_FILE);

  while (true) {
    const before = yield* archiveNames(archiveDir);
    const selected = selectArchives(before);
    const rows: Array<ObservationRecord> = [];
    let changed = false;

    for (const name of selected) {
      const chunkPath = pathService.join(archiveDir, name);
      const chunkBytes = yield* readArchiveChunk(chunkPath, name.endsWith(".jsonl.gz"));
      if (chunkBytes === undefined) {
        const current = yield* archiveNames(archiveDir);
        if (!Equal.equals(current, before)) {
          changed = true;
          break;
        }
        continue;
      }
      parseTraceLines(chunkBytes, typePattern, rows);
    }
    if (changed) continue;

    const liveData = yield* fs.readFile(livePath).pipe(
      Effect.catchIf(
        (err) => err.reason._tag === "NotFound",
        () => Effect.succeed(new Uint8Array(0)),
      ),
    );

    const after = yield* archiveNames(archiveDir);
    if (!Equal.equals(after, before)) {
      continue;
    }

    parseTraceLines(liveData, typePattern, rows);
    return rows;
  }
});

/**
 * Read host-ordered diagnostics for `pageDir`, combining `events.jsonl` (as
 * `type: "event"` with private session `context`), `observations/` archives,
 * and `observations.jsonl`, returning each retried client record once.
 */
export const readObservations = Effect.fn("observations.readObservations")(function* (
  pageDir: string,
  options: ReadObservationsOptions = {},
): Effect.fn.Return<
  ReadonlyArray<ObservationRecord>,
  InvalidObservationTimeError | PlatformError.PlatformError,
  FileSystem.FileSystem | Path.Path
> {
  const fs = yield* FileSystem.FileSystem;
  const pathService = yield* Path.Path;
  const want = new Set(options.types ?? []);
  const rows: Array<ObservationRecord> = [];

  if (want.size === 0 || want.has("event")) {
    const eventsPath = pathService.join(pageDir, EVENTS_FILE);
    const eventBytes = yield* fs.readFile(eventsPath).pipe(
      Effect.catchIf(
        (err) => err.reason._tag === "NotFound",
        () => Effect.succeed(new Uint8Array(0)),
      ),
    );
    if (eventBytes.byteLength > 0) {
      rows.push(
        ...wrapStoredEvents(parseEvents(eventBytes, 0, { includeContext: true })),
      );
    }
  }

  const obsTypes = [...want].filter((type) => type !== "event").sort();
  if (want.size === 0 || obsTypes.length > 0) {
    const pattern = buildTypePattern(obsTypes);
    const traceRows = yield* readTraceRows(pageDir, pattern);
    rows.push(...traceRows);
  }

  return yield* filterAndOrderObservations(rows, options);
});
