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
import {
  EVENTS_FILE,
  OBSERVATIONS_ARCHIVE_DIR,
  OBSERVATIONS_FILE,
} from "../storage/files";
import { parseJsonlObjects } from "./events";

/** The fields every record holds, and those that a reader filters on. */
export const ObservationRecord = Schema.StructWithRest(
  Schema.Struct({
    ts: Schema.String,
    type: Schema.String,
    source: Schema.String,
    tab: Schema.optionalKey(Schema.String).annotateKey({
      description: "the browser tab it is from",
    }),
    event: Schema.optionalKey(Schema.Record(Schema.String, Schema.Unknown)).annotateKey(
      {
        description: "on type `event`, what `leaf page events` prints",
      },
    ),
  }),
  [Schema.Record(Schema.String, Schema.Unknown)],
);
export type ObservationRecord = typeof ObservationRecord.Type;

/** One stored row, before its `ts` is read. */
type Row = Readonly<Record<string, unknown>>;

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
  /^(\d{4}-\d{2}-\d{2})[Tt](\d{2}:\d{2}:\d{2})(?:\.(\d+))?(?:[Zz]|([+-]\d{2}:\d{2}))$/;

const invalidTimeError = (value: string): InvalidObservationTimeError =>
  new InvalidObservationTimeError({
    value,
    message: `'${value}' is not an RFC 3339 time with its timezone offset`,
  });

/**
 * Pure RFC 3339 timestamp parser (`state.aware_instant`): requires an explicit
 * timezone offset (`Z`, `z`, or `±HH:MM`), rejects rolled-over calendar dates
 * and out-of-range hours via `DateTime.formatIsoZoned` round-trip, and keeps
 * microsecond resolution matching Python's `fromisoformat`.
 */
export const parseAwareInstant = (value: string): Option.Option<ObservationInstant> => {
  const match = RFC3339_DATE_TIME_RE.exec(value);
  if (match === null) return Option.none();
  const [, date, time, fraction, offset] = match;
  const zoned = DateTime.makeZonedFromString(`${date}T${time}${offset ?? "+00:00"}`);
  if (
    Option.isNone(zoned) ||
    !DateTime.formatIsoZoned(zoned.value).startsWith(`${date}T${time}`)
  ) {
    return Option.none();
  }
  const micros =
    fraction === undefined ? 0 : Number(fraction.slice(0, 6).padEnd(6, "0"));
  return Option.some(BigInt(zoned.value.epochMilliseconds) * 1_000n + BigInt(micros));
};

/**
 * Parse a timestamp in Leaf's RFC 3339 date-time format (`observation_time`),
 * failing with `InvalidObservationTimeError` if missing a timezone offset or
 * invalid.
 */
export const observationTime = (
  value: string,
): Effect.Effect<ObservationInstant, InvalidObservationTimeError> =>
  Effect.fromOption(parseAwareInstant(value), () => invalidTimeError(value));

const buildTypePattern = (types: ReadonlyArray<string>): RegExp | undefined => {
  if (types.length === 0) return undefined;
  const alts = types.map((name) => RegExp.escape(JSON.stringify(name).slice(1, -1)));
  return new RegExp(`"type"\\s*:\\s*"(?:${alts.join("|")})"`);
};

const selectArchives = (sortedNames: ReadonlyArray<string>): ReadonlyArray<string> => {
  const gzNames = new Set(sortedNames.filter((name) => name.endsWith(".jsonl.gz")));
  return sortedNames.filter((name) => gzNames.has(name) || !gzNames.has(`${name}.gz`));
};

const recoverNotFound =
  <B>(fallback: B) =>
  <A, R>(
    effect: Effect.Effect<A, PlatformError.PlatformError, R>,
  ): Effect.Effect<A | B, PlatformError.PlatformError, R> =>
    effect.pipe(
      Effect.catchIf(
        (err) => err.reason._tag === "NotFound",
        () => Effect.succeed(fallback),
      ),
    );

const gunzipOption = Option.liftThrowable((bytes: Uint8Array) =>
  Bun.gunzipSync(bytes as Uint8Array<ArrayBuffer>),
);

const filterAndOrderObservations = Effect.fnUntraced(function* (
  rows: ReadonlyArray<Row>,
  want: ReadonlySet<string>,
  options: ReadObservationsOptions,
): Effect.fn.Return<ReadonlyArray<ObservationRecord>, InvalidObservationTimeError> {
  const seenClient = new Map<unknown, Set<unknown>>();
  const dated: Array<{
    readonly stamp: ObservationInstant;
    readonly sequence: number;
    readonly row: Row;
  }> = [];

  for (const row of rows) {
    if (want.size > 0 && (!Predicate.isString(row.type) || !want.has(row.type))) {
      continue;
    }
    const stamp = yield* Predicate.isString(row.ts)
      ? observationTime(row.ts)
      : Effect.fail(invalidTimeError(String(row.ts)));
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
    if (options.tab !== undefined && row.tab !== options.tab) {
      continue;
    }
    if (options.since !== undefined && stamp < options.since) {
      continue;
    }
    dated.push({
      stamp,
      sequence: Predicate.isNumber(row.sequence) ? row.sequence : 0,
      row,
    });
  }

  dated.sort((a, b) =>
    a.stamp !== b.stamp ? (a.stamp < b.stamp ? -1 : 1) : a.sequence - b.sequence,
  );
  // Leaf alone writes the trace, so a row's other fields aren't checked again.
  return dated.map((entry) => entry.row as ObservationRecord);
});

const archiveNames = Effect.fnUntraced(function* (
  archiveDir: string,
): Effect.fn.Return<
  ReadonlyArray<string>,
  PlatformError.PlatformError,
  FileSystem.FileSystem
> {
  const fs = yield* FileSystem.FileSystem;
  const entries = yield* fs.readDirectory(archiveDir).pipe(recoverNotFound([]));
  return entries
    .filter((name) => name.endsWith(".jsonl.gz") || name.endsWith(".jsonl"))
    .sort();
});

const readTraceRows = Effect.fnUntraced(function* (
  pageDir: string,
  prefilter: RegExp | undefined,
): Effect.fn.Return<
  Array<Row>,
  PlatformError.PlatformError,
  FileSystem.FileSystem | Path.Path
> {
  const fs = yield* FileSystem.FileSystem;
  const pathService = yield* Path.Path;
  const archiveDir = pathService.join(pageDir, OBSERVATIONS_ARCHIVE_DIR);
  const livePath = pathService.join(pageDir, OBSERVATIONS_FILE);

  while (true) {
    const before = yield* archiveNames(archiveDir);
    const rows: Array<Row> = [];

    for (const name of selectArchives(before)) {
      const raw = yield* fs
        .readFile(pathService.join(archiveDir, name))
        .pipe(recoverNotFound(undefined));
      if (raw === undefined) continue;
      const data = name.endsWith(".jsonl.gz")
        ? Option.getOrUndefined(gunzipOption(raw))
        : raw;
      if (data === undefined) continue;
      for (const { record } of parseJsonlObjects(data, { prefilter })) {
        rows.push(record);
      }
    }

    const liveData = yield* fs
      .readFile(livePath)
      .pipe(recoverNotFound(new Uint8Array(0)));
    if (!Equal.equals(yield* archiveNames(archiveDir), before)) continue;

    for (const { record } of parseJsonlObjects(liveData, { prefilter })) {
      rows.push(record);
    }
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
  const rows: Array<Row> = [];

  if (want.size === 0 || want.has("event")) {
    const eventBytes = yield* fs
      .readFile(pathService.join(pageDir, EVENTS_FILE))
      .pipe(recoverNotFound(new Uint8Array(0)));
    for (const { line, record } of parseJsonlObjects(eventBytes)) {
      const { context = null, ...withoutContext } = record;
      rows.push({
        source: "semantic",
        type: "event",
        context,
        ts: withoutContext.ts,
        event: { ...withoutContext, seq: line },
      });
    }
  }

  const obsTypes = [...want].filter((type) => type !== "event");
  if (want.size === 0 || obsTypes.length > 0) {
    const traceRows = yield* readTraceRows(pageDir, buildTypePattern(obsTypes));
    for (const row of traceRows) {
      rows.push(row);
    }
  }

  return yield* filterAndOrderObservations(rows, want, options);
});
