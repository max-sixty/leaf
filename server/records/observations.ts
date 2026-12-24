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
  Clock,
  DateTime,
  Effect,
  Equal,
  FileSystem,
  Option,
  Path,
  type PlatformError,
  Predicate,
  Result,
  Schema,
} from "effect";
import batchSchemaJson from "../../src/leaf/log/interaction-batch.schema.json";
import { jsonlLine } from "../platform/command-result";
import { FileLock } from "../platform/file-lock";
import { accountHomeDir, appendAndStatFd, fstatFd } from "../platform/fs-ops";
import { RefusedError, localNowIso } from "../platform/refusals";
import { readMachineSettings, settingsPath } from "../source/layer";
import { jsonValidator } from "../source/schema";
import {
  EVENTS_FILE,
  OBSERVATIONS_ARCHIVE_DIR,
  OBSERVATIONS_FILE,
  isAbsentError,
  lstatIfExists,
  statIfExists,
  strayLink,
  writeFileDurable,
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

// ============================================================================
// Diagnostic trace writing, rotation, interaction batch admission & expiry
// ============================================================================

const MAX_OBSERVATIONS_BYTES = 20 * 1024 * 1024;
const DAY_MS = 24 * 60 * 60 * 1000;
const KEPT_DAYS = 14;
const ARCHIVE_NAME_RE =
  /^(?:[0-9]{8}T[0-9]{6}Z-[0-9a-f]{8}\.jsonl(?:\.gz)?|\.leaf-[0-9a-f]{8}\.tmp)$/;

const textEncoder = new TextEncoder();

const randomHex4 = (): string => {
  const bytes = new Uint8Array(4);
  crypto.getRandomValues(bytes);
  return Array.from(bytes, (b) => b.toString(16).padStart(2, "0")).join("");
};

const batchValidator = jsonValidator({ ...batchSchemaJson });

export interface AdmittedInteractionBatch {
  readonly tab: string;
  readonly entries: ReadonlyArray<Readonly<Record<string, unknown>>>;
}

/** Validate one browser `/api/interaction` batch against `interaction-batch.schema.json`. */
export const admitInteractionBatch = (
  batch: unknown,
): Result.Result<AdmittedInteractionBatch, string> => {
  const err = batchValidator(batch);
  if (err !== null) {
    return Result.fail(`interaction batch: ${err.message}`);
  }
  if (
    !Predicate.isObject(batch) ||
    !Predicate.isString(batch["tab"]) ||
    !Array.isArray(batch["entries"])
  ) {
    return Result.fail("interaction batch: invalid payload");
  }
  const entries = batch["entries"].filter(Predicate.isObject);
  return Result.succeed({ tab: batch["tab"], entries });
};

const filterKeptValue = (schema: unknown, value: unknown): unknown => {
  if (!Predicate.isObject(schema)) return undefined;
  if (Array.isArray(value)) {
    const items = value
      .map((item) => filterKeptValue(schema["items"], item))
      .filter((item) => item !== undefined);
    return items.length > 0 ? items : undefined;
  }
  if (Predicate.isObject(value)) {
    const props = Predicate.isObject(schema["properties"]) ? schema["properties"] : {};
    const filtered = filterKeptFields(props, value);
    return Object.keys(filtered).length > 0 ? filtered : undefined;
  }
  if (typeof value === "string" && Predicate.isString(schema["pattern"])) {
    const match = new RegExp(schema["pattern"]).exec(value);
    return match !== null ? match[0] : undefined;
  }
  if (typeof value === "boolean") {
    return schema["type"] === "boolean" ? value : undefined;
  }
  if (typeof value === "number") {
    return schema["type"] === "number" ? value : undefined;
  }
  return undefined;
};

const filterKeptFields = (
  fields: Readonly<Record<string, unknown>>,
  values: Readonly<Record<string, unknown>>,
): Record<string, unknown> => {
  const out: Record<string, unknown> = {};
  for (const [name, value] of Object.entries(values)) {
    const kept = filterKeptValue(fields[name], value);
    if (kept !== undefined) out[name] = kept;
  }
  return out;
};

const INTERACTION_CARRIED: ReadonlyArray<string> =
  batchSchemaJson.properties.entries.items.required;
const INTERACTION_KEPT: Readonly<Record<string, unknown>> = {
  ...batchSchemaJson.$defs.kept.properties,
};

/**
 * Filter admitted browser interaction entries down to safe metadata unless
 * `full_trace = true` is set in `~/.config/leaf/config.toml` (`observation_log.kept`).
 */
export const keptInteractionEntries = Effect.fn("observations.keptInteractionEntries")(
  function* (
    entries: ReadonlyArray<Readonly<Record<string, unknown>>>,
  ): Effect.fn.Return<
    ReadonlyArray<Readonly<Record<string, unknown>>>,
    never,
    FileSystem.FileSystem | Path.Path
  > {
    const fullTrace = yield* readMachineSettings().pipe(
      Effect.map((cfg) => cfg.full_trace === true),
      Effect.orElseSucceed(() => false),
    );
    if (fullTrace) return entries;
    return entries.map((entry) => {
      const base: Record<string, unknown> = {};
      for (const name of INTERACTION_CARRIED) {
        if (name in entry) base[name] = entry[name];
      }
      return {
        ...base,
        ...filterKeptFields(INTERACTION_KEPT, entry),
      };
    });
  },
);

/** Tag admitted browser interaction entries with `source: "client"`, `tab`, and `page`. */
export const clientInteractionRecords = (
  tab: string,
  page: string,
  entries: ReadonlyArray<Readonly<Record<string, unknown>>>,
): ReadonlyArray<Readonly<Record<string, unknown>>> =>
  entries.map((entry) => {
    const { ts: _ts, ...rest } = entry;
    return { ...rest, source: "client", tab, page };
  });

const compressArchive = Effect.fnUntraced(function* (
  archiveDir: string,
  pendingPath: string,
  token: string,
) {
  const fs = yield* FileSystem.FileSystem;
  const pathService = yield* Path.Path;
  const tmpPath = pathService.join(archiveDir, `.leaf-${token}.tmp`);
  yield* Effect.gen(function* () {
    const raw = yield* fs.readFile(pendingPath);
    const compressed = Bun.gzipSync(raw as Uint8Array<ArrayBuffer>, { level: 6 });
    yield* writeFileDurable(tmpPath, compressed, { mode: 0o600 });
    const srcStat = yield* fs.stat(pendingPath);
    if (Option.isSome(srcStat.atime) && Option.isSome(srcStat.mtime)) {
      yield* fs.utimes(tmpPath, srcStat.atime.value, srcStat.mtime.value);
    }
    yield* fs.rename(tmpPath, `${pendingPath}.gz`);
    yield* fs.remove(pendingPath, { force: true });
  }).pipe(Effect.catch(() => fs.remove(tmpPath, { force: true }).pipe(Effect.ignore)));
});

const formatUtcArchivePrefix = (epochMs: number): string => {
  const parts = DateTime.toPartsUtc(DateTime.makeUnsafe(epochMs));
  const pad2 = (n: number) => String(n).padStart(2, "0");
  return (
    `${parts.year}${pad2(parts.month)}${pad2(parts.day)}` +
    `T${pad2(parts.hour)}${pad2(parts.minute)}${pad2(parts.second)}Z`
  );
};

/**
 * Append diagnostic rows to `<pageDir>/observations.jsonl` under `flock(2)`,
 * rotating daily or past 20 MiB into `observations/*.jsonl.gz`
 * (`observation_log.append_observations`).
 */
export const appendObservations = Effect.fn("observations.appendObservations")(
  function* (
    pageDir: string,
    records: ReadonlyArray<Readonly<Record<string, unknown>>>,
    options?: { readonly wait?: boolean },
  ): Effect.fn.Return<
    ReadonlyArray<Readonly<Record<string, unknown>>>,
    PlatformError.PlatformError,
    FileSystem.FileSystem | Path.Path | FileLock
  > {
    if (records.length === 0) return [];
    const fs = yield* FileSystem.FileSystem;
    const pathService = yield* Path.Path;
    const fileLock = yield* FileLock;
    const stamp = yield* localNowIso;
    const nowMs = yield* Clock.currentTimeMillis;
    const stamped = records.map((record) => ({ ts: stamp, ...record }));
    const payload = textEncoder.encode(
      stamped.map((record) => `${jsonlLine(record)}\n`).join(""),
    );
    const livePath = pathService.join(pageDir, OBSERVATIONS_FILE);
    const rotated: Array<{
      readonly archiveDir: string;
      readonly pending: string;
      readonly token: string;
    }> = [];

    const lockOptions =
      options?.wait === false ? { deadline: "0 millis" as const } : undefined;

    let done = false;
    while (!done) {
      const outcome = yield* fileLock
        .withLock(
          livePath,
          (lock) =>
            Effect.gen(function* () {
              const before = yield* fstatFd(lock.fd);
              const todays =
                before.size === 0n ||
                Math.floor(before.mtimeMs / DAY_MS) === Math.floor(nowMs / DAY_MS);
              let sizeAfter = before.size;
              if (todays) {
                const after = yield* appendAndStatFd(lock.fd, payload);
                sizeAfter = after.size;
              }
              if (!todays || sizeAfter >= BigInt(MAX_OBSERVATIONS_BYTES)) {
                const archiveDir = pathService.join(pageDir, OBSERVATIONS_ARCHIVE_DIR);
                yield* fs.makeDirectory(archiveDir, { recursive: true, mode: 0o700 });
                const token = randomHex4();
                const pending = pathService.join(
                  archiveDir,
                  `${formatUtcArchivePrefix(nowMs)}-${token}.jsonl`,
                );
                yield* fs.rename(livePath, pending);
                rotated.push({ archiveDir, pending, token });
              }
              return todays;
            }),
          lockOptions,
        )
        .pipe(
          Effect.catchTags({
            LockTimeoutError: () => Effect.succeed(true),
            FileLockError: () => Effect.succeed(true),
          }),
        );
      done = outcome;
    }

    for (const item of rotated) {
      yield* compressArchive(item.archiveDir, item.pending, item.token);
    }
    return stamped;
  },
);

/** Best-effort CLI/server observation note (`observation_log.note`). */
export const noteObservation = Effect.fn("observations.noteObservation")(function* (
  pageDir: string,
  record: Readonly<Record<string, unknown>>,
  options?: { readonly wait?: boolean; readonly source?: string },
): Effect.fn.Return<void, never, FileSystem.FileSystem | Path.Path | FileLock> {
  yield* appendObservations(
    pageDir,
    [{ source: options?.source ?? "cli", ...record }],
    options,
  ).pipe(Effect.ignore);
});

const hasBrokenSymlinkInAncestry = Effect.fnUntraced(function* (targetPath: string) {
  const pathService = yield* Path.Path;
  let current = targetPath;
  while (true) {
    const link = yield* lstatIfExists(current).pipe(
      Effect.orElseSucceed(() => undefined),
    );
    if (link?.type === "SymbolicLink") {
      const resolved = yield* statIfExists(current).pipe(
        Effect.orElseSucceed(() => undefined),
      );
      if (resolved === undefined) return true;
    }
    const parent = pathService.dirname(current);
    if (parent === current) return false;
    current = parent;
  }
});

/**
 * Expire observation trace files older than `KEPT_DAYS` across `knownPageDirs`
 * unless `full_trace = true` or settings are unreadable (`observation_log.expire_observations`).
 */
export const expireObservations = Effect.fn("observations.expireObservations")(
  function* (
    knownPageDirs: ReadonlyArray<string>,
  ): Effect.fn.Return<void, never, FileSystem.FileSystem | Path.Path> {
    const fs = yield* FileSystem.FileSystem;
    const pathService = yield* Path.Path;
    const activeSettingsPath = yield* settingsPath();
    const accountSettingsPath = pathService.join(
      accountHomeDir(),
      ".config",
      "leaf",
      "config.toml",
    );

    for (const cfgPath of [activeSettingsPath, accountSettingsPath]) {
      const broken = yield* hasBrokenSymlinkInAncestry(cfgPath);
      if (broken) return;
      const cfg = yield* readMachineSettings(cfgPath).pipe(
        Effect.orElseSucceed((): RefusedError | null => null),
      );
      if (cfg === null || cfg instanceof RefusedError || cfg.full_trace === true) {
        return;
      }
    }

    const cutoffMs = (yield* Clock.currentTimeMillis) - KEPT_DAYS * DAY_MS;
    for (const pageDir of knownPageDirs) {
      const badLink = yield* strayLink(pageDir).pipe(
        Effect.orElseSucceed(() => "error"),
      );
      if (badLink !== undefined) continue;

      const archiveDir = pathService.join(pageDir, OBSERVATIONS_ARCHIVE_DIR);
      const entries = yield* fs.readDirectory(archiveDir).pipe(
        Effect.catchIf(isAbsentError, () => Effect.succeed([] as Array<string>)),
        Effect.orElseSucceed(() => [] as Array<string>),
      );
      const candidates = [
        pathService.join(pageDir, OBSERVATIONS_FILE),
        ...entries
          .filter((name) => ARCHIVE_NAME_RE.test(name))
          .map((name) => pathService.join(archiveDir, name)),
      ];
      for (const filePath of candidates) {
        const info = yield* statIfExists(filePath).pipe(
          Effect.orElseSucceed(() => undefined),
        );
        if (info === undefined) continue;
        const mtimeOpt = info.mtime;
        if (Option.isSome(mtimeOpt) && mtimeOpt.value.getTime() < cutoffMs) {
          yield* fs.remove(filePath, { force: true }).pipe(Effect.ignore);
        }
      }
    }
  },
);
