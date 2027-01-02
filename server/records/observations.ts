/**
 * Diagnostic observation log reader and rotated writer.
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
  Schema,
} from "effect";
import { jsonlLine } from "../platform/command-result";
import { FileLock } from "../platform/file-lock";
import { accountHomeDir, appendFdAtomic, fstatFd } from "../platform/fs-ops";
import { localNowIso } from "../platform/refusals";
import { parseRfc3339Micros } from "../platform/rfc3339";
import { randomHex } from "../platform/util";
import { readMachineSettings, settingsPath } from "../source/layer";
import {
  EVENTS_FILE,
  OBSERVATIONS_ARCHIVE_DIR,
  OBSERVATIONS_FILE,
  atomicReplaceFiles,
  lstatIfExists,
  statIfExists,
  strayLink,
  writeFileDurable,
} from "../storage/files";
import { parseJsonlObjects } from "./events";
import { INTERACTION_CARRIED, filterKept } from "./interaction-batch";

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
 * Exact UTC instant in epoch microseconds, which orders
 * rows and `[since, until)` comparisons.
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

const invalidTimeError = (value: string): InvalidObservationTimeError =>
  new InvalidObservationTimeError({
    value,
    message: `'${value}' is not an RFC 3339 time with its timezone offset`,
  });

/**
 * Parse a timestamp in Leaf's RFC 3339 date-time format (`observation_time`),
 * failing with `InvalidObservationTimeError` if missing a timezone offset or
 * invalid.
 */
export const observationTime = (
  value: string,
): Effect.Effect<ObservationInstant, InvalidObservationTimeError> =>
  Effect.fromOption(parseRfc3339Micros(value), () => invalidTimeError(value));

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

/** The rows of a trace file called `name`, which may be compressed. */
const rowsOf = (
  name: string,
  raw: Uint8Array,
  prefilter: RegExp | undefined,
): Array<Row> => {
  const data = name.endsWith(".gz") ? Option.getOrUndefined(gunzipOption(raw)) : raw;
  return data === undefined
    ? []
    : [...parseJsonlObjects(data, { prefilter })].map(({ record }) => record);
};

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
      if (raw !== undefined)
        for (const row of rowsOf(name, raw, prefilter)) rows.push(row);
    }

    const liveData = yield* fs
      .readFile(livePath)
      .pipe(recoverNotFound(new Uint8Array(0)));
    if (!Equal.equals(yield* archiveNames(archiveDir), before)) continue;

    for (const row of rowsOf(livePath, liveData, prefilter)) rows.push(row);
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

const MAX_OBSERVATIONS_BYTES = 20 * 1024 * 1024;
const DAY_MS = 24 * 60 * 60 * 1000;
const KEPT_DAYS = 14;
/**
 * The types of row that outlast the trace file holding them (`expireObservations`): what
 * happened around the page that nothing else records, each a few rows an hour.
 */
const KEPT_TYPES = ["on_screen", "activity", "code", "server_exit"];
const ARCHIVE_NAME_RE =
  /^(?:[0-9]{8}T[0-9]{6}Z-[0-9a-f]{8}\.jsonl(?:\.gz)?|\.leaf-[0-9a-f]{8}\.tmp)$/;

const textEncoder = new TextEncoder();

const randomHex4 = (): string => randomHex(4);

/**
 * Filter admitted browser interaction entries down to safe metadata unless
 * `full_trace = true` is set in `~/.config/leaf/config.toml`.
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
        ...filterKept(entry),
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
 * rotating daily or past 20 MiB into `observations/*.jsonl.gz`.
 * Returns the stamped records written, or `[]` when `wait: false` skipped on
 * lock contention or a lock error.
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
    let wrote = false;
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
                yield* appendFdAtomic(lock.fd, payload, Number(before.size));
                sizeAfter = before.size + BigInt(payload.byteLength);
                wrote = true;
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
    return wrote ? stamped : [];
  },
);

/** Best-effort CLI/server observation note. */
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

/** Write the rows of `KEPT_TYPES` that the expiring `filePath` holds to an archive. */
const keepRows = Effect.fnUntraced(function* (
  filePath: string,
  archiveDir: string,
  writtenMs: number,
) {
  const fs = yield* FileSystem.FileSystem;
  const pathService = yield* Path.Path;
  const raw = yield* fs.readFile(filePath);
  const kept = rowsOf(filePath, raw, buildTypePattern(KEPT_TYPES)).filter(
    ({ type }) => Predicate.isString(type) && KEPT_TYPES.includes(type),
  );
  if (kept.length === 0) return;
  yield* fs.makeDirectory(archiveDir, { recursive: true, mode: 0o700 });
  const base = pathService.basename(filePath);
  const source =
    base === OBSERVATIONS_FILE ? `${formatUtcArchivePrefix(writtenMs)}-${base}` : base;
  const name = source.replace(/\.jsonl(?:\.gz)?$/, ".kept.jsonl.gz");
  yield* atomicReplaceFiles([
    {
      path: pathService.join(archiveDir, name),
      data: Bun.gzipSync(
        textEncoder.encode(kept.map((row) => `${jsonlLine(row)}\n`).join("")),
      ),
      mode: 0o600,
    },
  ]);
});

/**
 * Expire observation trace files older than `KEPT_DAYS` across `knownPageDirs`
 * unless `full_trace = true` or settings are unreadable. A file's rows of `KEPT_TYPES`
 * stay, in an archive of their own beside it (`….kept.jsonl.gz`).
 */
export const expireObservations = Effect.fn("observations.expireObservations")(
  function* (
    knownPageDirs: Iterable<string>,
  ): Effect.fn.Return<void, never, FileSystem.FileSystem | Path.Path | FileLock> {
    const fs = yield* FileSystem.FileSystem;
    const pathService = yield* Path.Path;
    const fileLock = yield* FileLock;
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
        Effect.orElseSucceed(() => null),
      );
      if (cfg === null || cfg.full_trace === true) {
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
      const entries = yield* fs
        .readDirectory(archiveDir)
        .pipe(Effect.orElseSucceed(() => [] as Array<string>));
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
        if (!Option.exists(info.mtime, (at) => at.getTime() < cutoffMs)) continue;
        // Under the lock rotation takes, so that neither a server that starts at the same
        // time nor a first row written meanwhile has the file moved or replaced between
        // its rows being kept and its removal. Where another server has removed it, the
        // lock opens an empty one.
        yield* fileLock
          .withLock(
            filePath,
            Effect.fnUntraced(function* ({ fd }) {
              const held = yield* fstatFd(fd);
              if (held.size > 0n && held.mtimeMs >= cutoffMs) return;
              yield* keepRows(filePath, archiveDir, held.mtimeMs);
              yield* fs.remove(filePath, { force: true });
            }),
          )
          .pipe(Effect.ignore);
      }
    }
  },
);
