/**
 * Pure event admission, semantic meaning compilation, `PageView` abstraction,
 * and Effect snapshot loader (`src/leaf/records/{event_contracts,event_meaning,
 * work,page_view}.py`, `src/leaf/records/markup_checks/instances.py`,
 * `src/leaf/source/{data,file_bindings}.py`, `src/leaf/log/event_log.py`).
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
  Result,
  Schema,
} from "effect";
import { RefusedError } from "../platform/refusals";
import { type LfElementRecord, type SourceDocument, quotedIn } from "../source/html";
import { readLayerRecord, readPageCandidate } from "../source/layer";
import { enclosingIds, enclosingOf } from "../source/passages";
import { type SourceReading, asks, createSourceReading } from "../source/reading";
import {
  type RegistryObject,
  type VerbSpec,
  decidingVerb,
  detailSchema,
  eventSpec,
  kernelEventKinds,
  kernelEventOwnership,
  kindsDeclaring,
  stateDefinition,
  stateSpecs,
  verbWriter,
  verbWriters,
  visualParts,
  withdrawingOutcome,
} from "../source/registry";
import { listRevisions, loadRevision } from "../source/revisions";
import {
  type JsonSchema,
  type JsonSchemaObject,
  type JsonSchemaValidator,
  formatComplaint,
  jsonValidator,
  schemaComplaint,
  schemaError,
  withLeafResources,
} from "../source/schema";
import { decodeUtf8Strict } from "../source/urls";
import { canonicalPath, isAbsentError, isWithinDir } from "../storage/files";
import { defineRecord } from "../storage/records";
import { pageKeyOfCanonical, sha256Hex, stateHomeRoot } from "../storage/state-home";
import { type EventMap, type EventRecord, acknowledged, loggedIds } from "./events";
import { described, elementNames, rewrite, widgetFacts } from "./facts";
import {
  type AdmissionFinding,
  type AdmissionFindingCode,
  EventRefusedError,
  elementAt,
  eventRefused,
  makeFinding,
  withFindingValues,
} from "./findings";
import {
  AuthoredOrders,
  type PageReading,
  type ThreadMarkupReading,
  type WidgetEvent,
  containerOwner,
  pageReading,
  projectedActionHolders,
  recordMembers,
  recordedOwner,
} from "./projection";
import { actionAnswers, questionsInWords } from "./questions";
import { isOpen } from "./standing";
import {
  type TaskReading,
  WorkReading,
  agentInputs,
  attentionReading,
  pageActionBatches,
  pageWork,
  parentTaskError,
  readContractError,
  startReading,
} from "./tasks-workflows";
import {
  ACTION_FIELDS,
  contents,
  eventDocument,
  idSubject,
  restatedReading,
  restatedUnder,
  retractions,
  spokenMessages,
  threadNames,
  threadWidgets,
  undoError,
  unsent,
  unshown,
} from "./threads";

// ============================================================================
// Pure `PageView` interface, `MemoryPageView`, and Effect snapshot loader
// ============================================================================

export interface DataSourceReading {
  readonly contract: string;
  readonly revision: string;
  readonly run: string;
  readonly updated: string;
  readonly value?: unknown;
  readonly error?: string;
}

export interface PageView {
  readonly isCandidate: boolean;
  readonly revisions: ReadonlyArray<number>;
  document(revision: number): SourceDocument;
  reading(revision: number, registry: RegistryObject): SourceReading;
  registry(revision: number | null): RegistryObject | null;
  readonly within: ReadonlyMap<string, ReadonlyArray<string>>;
  readonly contracts: ReadonlyMap<string, string>;
  source(source: string, registry: RegistryObject): DataSourceReading | null;
}

export interface MemoryPageViewOptions {
  readonly revisions?: ReadonlyMap<
    number,
    {
      readonly document: SourceDocument;
      readonly registry: RegistryObject;
    }
  >;
  /** Every live revision, where `revisions` holds only those the gates read. */
  readonly live?: ReadonlyArray<number>;
  /** Shorthand for a single revision `[1]` (like Python `InitialPageView`). */
  readonly document?: SourceDocument;
  readonly registry?: RegistryObject | null;
  readonly isCandidate?: boolean;
  readonly contracts?: ReadonlyMap<string, string>;
  readonly sources?: ReadonlyMap<
    string,
    DataSourceReading | ((registry: RegistryObject) => DataSourceReading | null)
  >;
  readonly within?: ReadonlyMap<string, ReadonlyArray<string>>;
}

const EMPTY_WITHIN: ReadonlyMap<string, ReadonlyArray<string>> = new Map();
const EMPTY_CONTRACTS: ReadonlyMap<string, string> = new Map();
const EMPTY_SOURCES: ReadonlyMap<
  string,
  DataSourceReading | ((registry: RegistryObject) => DataSourceReading | null)
> = new Map();

export const createMemoryPageView = (options: MemoryPageViewOptions): PageView => {
  const revMap = new Map<
    number,
    { readonly document: SourceDocument; readonly registry: RegistryObject }
  >();
  if (options.revisions !== undefined) {
    for (const [rev, entry] of options.revisions) revMap.set(rev, entry);
  } else if (options.document !== undefined) {
    revMap.set(1, {
      document: options.document,
      registry: options.registry ?? {},
    });
  }
  const sortedRevs = [...revMap.keys()].sort((a, b) => a - b);
  const newestRev = sortedRevs.length > 0 ? sortedRevs[sortedRevs.length - 1]! : null;
  const fallbackRegistry = options.registry ?? null;
  const readingCache = new Map<number, SourceReading>();
  const within =
    options.within ??
    (newestRev !== null ? enclosingIds(revMap.get(newestRev)!.document) : EMPTY_WITHIN);
  const contracts = options.contracts ?? EMPTY_CONTRACTS;
  const sources = options.sources ?? EMPTY_SOURCES;

  return {
    isCandidate: options.isCandidate ?? false,
    revisions: options.live ?? sortedRevs,
    document(revision) {
      const entry = revMap.get(revision);
      if (entry === undefined) {
        throw new Error(`PageView holds no revision r${revision}`);
      }
      return entry.document;
    },
    reading(revision, registry) {
      const entry = revMap.get(revision);
      if (entry === undefined) {
        throw new Error(`PageView holds no revision r${revision}`);
      }
      if (registry === entry.registry) {
        let cached = readingCache.get(revision);
        if (cached === undefined) {
          cached = createSourceReading(entry.document, registry);
          readingCache.set(revision, cached);
        }
        return cached;
      }
      return createSourceReading(entry.document, registry);
    },
    registry(revision) {
      if (revision !== null) {
        const entry = revMap.get(revision);
        if (entry !== undefined) return entry.registry;
      }
      if (newestRev !== null) return revMap.get(newestRev)!.registry;
      return fallbackRegistry;
    },
    within,
    contracts,
    source(sourceName, registry) {
      const entry = sources.get(sourceName);
      if (entry === undefined) return null;
      return typeof entry === "function" ? entry(registry) : entry;
    },
  };
};

// --- Data source & bound-file readers (`src/leaf/source/{data,file_bindings}.py`) ---

const FILE_CONTRACT = "text-document";
const FILE_BINDINGS_FILE = "files.json";
const MAX_FILE_BYTES = 256 * 1024;
const CONTROL_CHAR_RE = /[\x00-\x08\x0b\x0c\x0e-\x1f]/;
const utf8Encoder = new TextEncoder();

const DataSourceBodySchema = Schema.Struct({
  format: Schema.Literal("leaf-data-source/16"),
  contract: Schema.String,
  run: Schema.String,
  updated: Schema.String,
  value: Schema.Unknown,
});

const DATA_SOURCE_RECORD = defineRecord({
  kind: "data-source",
  since: 16,
  schema: DataSourceBodySchema,
});

const decodeDataSource = Schema.decodeUnknownOption(
  Schema.fromJsonString(DataSourceBodySchema),
);

const FILE_BINDINGS_RECORD = defineRecord({
  kind: "file-bindings",
  since: 50,
  schema: Schema.Struct({
    format: Schema.Literal("leaf-file-bindings/50"),
    bindings: Schema.Record(Schema.String, Schema.String),
  }),
});

/**
 * Python `json.dumps(value, ensure_ascii=False)` spelling (preserving insertion
 * order with `", "` and `": "` separators) for `data.value_revision`.
 */
const pythonJson = (value: unknown): string => {
  if (Array.isArray(value)) return `[${value.map(pythonJson).join(", ")}]`;
  if (Predicate.isObject(value)) {
    return `{${Object.entries(value)
      .map(([k, v]) => `${JSON.stringify(k)}: ${pythonJson(v)}`)
      .join(", ")}}`;
  }
  return JSON.stringify(value);
};

/**
 * Source value revision digest (`data.value_revision`): first 16 hex chars of
 * `sha256((json.dumps(value, ensure_ascii=False) + "\n").encode())`.
 */
export const valueRevision = (value: unknown): string =>
  sha256Hex(`${pythonJson(value)}\n`).slice(0, 16);

const JSON_TOKEN_RE =
  /"(?:\\.|[^"\\])*"|-?(?:0|[1-9]\d*)(?:\.\d+)?(?:[eE][+-]?\d+)?|true|false|null|[{}[\]:,]/gy;

const skipJsonWs = (text: string, i: number): number => {
  while (i < text.length) {
    const c = text.charCodeAt(i);
    if (c === 0x20 || c === 0x09 || c === 0x0a || c === 0x0d) i++;
    else break;
  }
  return i;
};

/**
 * Extract the raw JSON substring of a top-level object property and normalize
 * its whitespace/exponents to Python's `json.dumps(..., ensure_ascii=False)`
 * spelling, preserving `.0` float spellings (e.g. `1236.0`), `e-08` exponents,
 * and file key order for all-digit object keys.
 */
const rawJsonFieldRevision = (rawText: string, field: string): string | null => {
  let pos = skipJsonWs(rawText, 0);
  if (rawText[pos] !== "{") return null;
  pos = skipJsonWs(rawText, pos + 1);

  const nextToken = (): string | null => {
    pos = skipJsonWs(rawText, pos);
    JSON_TOKEN_RE.lastIndex = pos;
    const m = JSON_TOKEN_RE.exec(rawText);
    if (m === null) return null;
    pos = JSON_TOKEN_RE.lastIndex;
    return m[0];
  };

  while (pos < rawText.length && rawText[pos] !== "}") {
    const keyTok = nextToken();
    if (keyTok === null || !keyTok.startsWith('"')) return null;
    const key = JSON.parse(keyTok) as string;
    if (nextToken() !== ":") return null;
    const valueStart = skipJsonWs(rawText, pos);
    const out: Array<string> = [];
    let depth = 0;
    while (true) {
      const tok = nextToken();
      if (tok === null) return null;
      if (key === field) {
        if (tok === ":") out.push(": ");
        else if (tok === ",") out.push(", ");
        else if (tok.startsWith('"')) out.push(JSON.stringify(JSON.parse(tok)));
        else if (
          tok !== "{" &&
          tok !== "}" &&
          tok !== "[" &&
          tok !== "]" &&
          tok !== "true" &&
          tok !== "false" &&
          tok !== "null"
        ) {
          out.push(
            tok
              .replace(/[eE]([+-])?(\d)$/, (_, sign, d) => `e${sign ?? "+"}0${d}`)
              .replace("E", "e"),
          );
        } else {
          out.push(tok);
        }
      }
      if (tok === "{" || tok === "[") depth++;
      else if (tok === "}" || tok === "]") depth--;
      if (depth === 0) break;
    }
    if (key === field && pos > valueStart) {
      return sha256Hex(`${out.join("")}\n`).slice(0, 16);
    }
    pos = skipJsonWs(rawText, pos);
    if (rawText[pos] === ",") pos++;
  }
  return null;
};

const boundFileLabels = (
  paths: ReadonlyMap<string, string>,
  pathService: Path.Path,
): Map<string, string> => {
  const result = new Map<string, string>();
  if (paths.size === 0) return result;
  const parents = [...paths.values()].map((p) => pathService.dirname(p));
  const splitParts = (p: string): ReadonlyArray<string> =>
    p.split("/").filter((part, idx) => idx === 0 || part.length > 0);
  let common = splitParts(parents[0]!);
  for (let i = 1; i < parents.length; i++) {
    const parts = splitParts(parents[i]!);
    let k = 0;
    while (k < common.length && k < parts.length && common[k] === parts[k]) k++;
    common = common.slice(0, k);
  }
  const folder = common.length <= 1 ? "/" : common.join("/");
  if (folder !== "/") {
    for (const [binding, filePath] of paths) {
      result.set(binding, pathService.relative(folder, filePath));
    }
    return result;
  }
  const endings = new Map<string, number>();
  for (const filePath of new Set(paths.values())) {
    const parts = filePath.split("/").filter((s) => s.length > 0);
    for (let count = 1; count <= parts.length; count++) {
      const key = parts.slice(-count).join("\0");
      endings.set(key, (endings.get(key) ?? 0) + 1);
    }
  }
  for (const [binding, filePath] of paths) {
    const parts = filePath.split("/").filter((s) => s.length > 0);
    let label = pathService.basename(filePath);
    for (let count = 1; count <= parts.length; count++) {
      const tail = parts.slice(-count);
      if (endings.get(tail.join("\0")) === 1) {
        label = tail.join("/");
        break;
      }
    }
    result.set(binding, label);
  }
  return result;
};

const readBoundFileSource = Effect.fnUntraced(function* (
  resolvedPageDir: string,
  binding: string,
  filePath: string,
  label: string,
): Effect.fn.Return<DataSourceReading, never, FileSystem.FileSystem | Path.Path> {
  const fs = yield* FileSystem.FileSystem;
  const pathService = yield* Path.Path;
  const nowIso = yield* DateTime.now.pipe(Effect.map(DateTime.formatIso));

  const failReading = (reason: string): DataSourceReading => ({
    contract: FILE_CONTRACT,
    revision: valueRevision(reason),
    run: sha256Hex(`${filePath}\0${label}\0${reason}`).slice(0, 16),
    updated: nowIso,
    error: reason,
  });

  const realResult = yield* fs.realPath(filePath).pipe(
    Effect.map(Result.succeed),
    Effect.catch((err) => Effect.succeed(Result.fail(err.message))),
  );
  if (Result.isFailure(realResult)) {
    return failReading(`Could not access the bound file: ${realResult.failure}.`);
  }
  if (realResult.success !== filePath) {
    return failReading("The bound file path now contains a symlink; bind it again.");
  }

  const statResult = yield* fs.lstat(filePath).pipe(
    Effect.map(Result.succeed),
    Effect.catch((err) => Effect.succeed(Result.fail(err.message))),
  );
  if (Result.isFailure(statResult)) {
    return failReading(`Could not access the bound file: ${statResult.failure}.`);
  }
  const stat = statResult.success;
  if (stat.type !== "File") {
    return failReading("The bound path is not a regular file.");
  }
  if (Number(stat.size) > MAX_FILE_BYTES) {
    return failReading("File exceeds the 256 KiB limit.");
  }

  const rawResult = yield* fs.readFile(filePath).pipe(
    Effect.map(Result.succeed),
    Effect.catch((err) => Effect.succeed(Result.fail(err.message))),
  );
  if (Result.isFailure(rawResult)) {
    return failReading(`Could not access the bound file: ${rawResult.failure}.`);
  }
  const raw = rawResult.success;
  if (raw.byteLength > MAX_FILE_BYTES) {
    return failReading("File exceeds the 256 KiB limit.");
  }
  const decoded = decodeUtf8Strict(raw);
  if (Result.isFailure(decoded)) {
    return failReading("File must be UTF-8 text.");
  }
  const text = decoded.success;
  if (CONTROL_CHAR_RE.test(text)) {
    return failReading("File contains binary control characters.");
  }
  const hasCrlf = text.includes("\r\n");
  const normalized = text.replaceAll("\r\n", "\n");
  if (
    normalized.includes("\r") ||
    (hasCrlf && text.replaceAll("\r\n", "").includes("\n"))
  ) {
    return failReading("File has mixed or unsupported line endings.");
  }

  const granted = isWithinDir(filePath, resolvedPageDir)
    ? pathService.relative(resolvedPageDir, filePath)
    : filePath;
  const grantedBytes = utf8Encoder.encode(granted);
  const digestInput = new Uint8Array(grantedBytes.byteLength + 1 + raw.byteLength);
  digestInput.set(grantedBytes, 0);
  digestInput[grantedBytes.byteLength] = 0;
  digestInput.set(raw, grantedBytes.byteLength + 1);
  const fileRevision = sha256Hex(digestInput);

  const value = {
    key: binding,
    name: label,
    text: normalized,
    revision: fileRevision,
  };
  const mtimeMs = Option.isSome(stat.mtime) ? stat.mtime.value.getTime() : 0;
  const ino = Option.isSome(stat.ino) ? String(stat.ino.value) : "0";
  return {
    contract: FILE_CONTRACT,
    revision: valueRevision(value),
    run: sha256Hex(`${filePath}\0${label}\0${ino}\0${mtimeMs}\0${stat.size}`).slice(
      0,
      16,
    ),
    updated: Option.isSome(stat.mtime)
      ? DateTime.formatIso(DateTime.makeUnsafe(mtimeMs))
      : nowIso,
    value,
  };
});

const judgeDataSource = (
  sourceName: string,
  reading: DataSourceReading,
  registry: RegistryObject,
): DataSourceReading => {
  if (!Object.hasOwn(reading, "value")) return reading;
  const dataSection = Predicate.isObject(registry["$data"])
    ? (registry["$data"] as Record<string, unknown>)
    : undefined;
  const contracts = Predicate.isObject(dataSection?.["contracts"])
    ? (dataSection!["contracts"] as Record<string, unknown>)
    : {};
  const contractEntry = Object.hasOwn(contracts, reading.contract)
    ? contracts[reading.contract]
    : undefined;
  const failWith = (error: string): DataSourceReading => {
    const { value: _v, ...rest } = reading;
    return { ...rest, error };
  };
  if (!Predicate.isObject(contractEntry)) {
    return failWith(
      `source '${sourceName}' uses undeclared contract '${reading.contract}'; available contracts are ${JSON.stringify(Object.keys(contracts).sort())}`,
    );
  }
  const declaration = contractEntry as Record<string, unknown>;
  const schema = declaration["schema"] as JsonSchema | undefined;
  if (schema !== undefined) {
    const err = schemaError(schema, reading.value);
    if (err !== null) {
      return failWith(
        `source '${sourceName}' value is invalid for contract '${reading.contract}': ${err}`,
      );
    }
  }
  const records = Predicate.isObject(declaration["records"])
    ? (declaration["records"] as Record<string, unknown>)
    : undefined;
  if (
    records !== undefined &&
    Predicate.isString(records["items"]) &&
    Predicate.isString(records["key"]) &&
    Predicate.isObject(reading.value)
  ) {
    const itemsField = records["items"];
    const keyField = records["key"];
    const items = (reading.value as Record<string, unknown>)[itemsField];
    if (items !== undefined && items !== null) {
      if (!Array.isArray(items)) {
        return failWith(
          `source '${sourceName}' contract '${reading.contract}' record field '${itemsField}' must be an array`,
        );
      }
      const seen = new Set<string>();
      const duplicates = new Set<string>();
      for (let i = 0; i < items.length; i++) {
        const item = items[i];
        const key = Predicate.isObject(item)
          ? (item as Record<string, unknown>)[keyField]
          : undefined;
        if (!Predicate.isString(key) || key.length === 0) {
          return failWith(
            `source '${sourceName}' contract '${reading.contract}' record ${i} needs a non-empty string '${keyField}'`,
          );
        }
        if (seen.has(key)) duplicates.add(key);
        seen.add(key);
      }
      if (duplicates.size > 0) {
        return failWith(
          `source '${sourceName}' contract '${reading.contract}' record keys must be unique; repeated ${JSON.stringify([...duplicates].sort())}`,
        );
      }
    }
  }
  return reading;
};

export interface LoadPageSnapshotOptions {
  readonly candidate?: {
    readonly revision: number;
    readonly reading: SourceReading;
  };
}

/**
 * Load the newest and batch-named stored revisions, active vocabulary, data
 * publications, and bound files (`files@50.json`) for `pageDir` ONCE in Effect,
 * returning a pure `PageView` snapshot for admission.
 */
export const loadPageSnapshotView = Effect.fn("admission.loadPageSnapshotView")(
  function* (
    pageDir: string,
    events: ReadonlyArray<EventRecord>,
    named: ReadonlyArray<unknown> = [],
    options?: LoadPageSnapshotOptions,
  ): Effect.fn.Return<
    PageView,
    RefusedError | PlatformError.PlatformError,
    FileSystem.FileSystem | Path.Path
  > {
    const pathService = yield* Path.Path;
    const resolvedPageDir = yield* canonicalPath(pageDir);
    const revisions = listRevisions(events);
    const revMap = new Map<
      number,
      { readonly document: SourceDocument; readonly registry: RegistryObject }
    >();

    const newest = revisions.at(-1);
    for (const rev of revisions.filter((r) => r === newest || named.includes(r))) {
      const loaded = yield* loadRevision(resolvedPageDir, rev, events);
      revMap.set(rev, {
        document: loaded.reading.document,
        registry: loaded.reading.registry,
      });
    }

    let fallbackRegistry: RegistryObject | null = null;
    if (options?.candidate !== undefined) {
      revMap.set(options.candidate.revision, {
        document: options.candidate.reading.document,
        registry: options.candidate.reading.registry,
      });
    } else if (revisions.length === 0) {
      const candidate = yield* readPageCandidate(resolvedPageDir);
      fallbackRegistry = candidate !== null ? candidate.registry : null;
    }

    const fs = yield* FileSystem.FileSystem;
    const dataDir = pathService.join(resolvedPageDir, "data");
    const publicationPaths = yield* DATA_SOURCE_RECORD.glob(dataDir);
    const contracts = new Map<string, string>();
    const rawSources = new Map<string, DataSourceReading>();

    for (const logicalPath of publicationPaths) {
      const rawFileText = yield* fs
        .readFileString(DATA_SOURCE_RECORD.file(logicalPath, pathService))
        .pipe(Effect.catchIf(isAbsentError, () => Effect.undefined));
      if (rawFileText === undefined) continue;
      const decoded = decodeDataSource(rawFileText);
      if (Option.isNone(decoded)) continue;
      const pub = decoded.value;
      const sourceName = pathService.parse(logicalPath).name;
      contracts.set(sourceName, pub.contract);
      rawSources.set(sourceName, {
        contract: pub.contract,
        revision:
          rawJsonFieldRevision(rawFileText, "value") ?? valueRevision(pub.value),
        run: pub.run,
        updated: pub.updated,
        value: pub.value,
      });
    }

    // Bound files (`files@50.json` + host grants) act as `text-document` sources
    // and override any publication sharing the same id (`data.py:file_sources`).
    const ownBindings = yield* FILE_BINDINGS_RECORD.read(
      pathService.join(resolvedPageDir, FILE_BINDINGS_FILE),
    ).pipe(Effect.catchTag("RecordCorruptError", () => Effect.undefined));

    if (ownBindings !== undefined && Object.keys(ownBindings.bindings).length > 0) {
      const hostGrantsPath = pathService.join(
        yield* stateHomeRoot(),
        "file-bindings",
        `${pageKeyOfCanonical(resolvedPageDir)}.json`,
      );
      const hostGrants = yield* FILE_BINDINGS_RECORD.read(hostGrantsPath).pipe(
        Effect.catchTag("RecordCorruptError", () => Effect.undefined),
      );
      const given = hostGrants?.bindings ?? {};
      const permitted = new Map<string, string>();
      for (const binding of Object.keys(ownBindings.bindings).sort()) {
        const raw = ownBindings.bindings[binding]!;
        const target = pathService.resolve(resolvedPageDir, raw);
        if (
          isWithinDir(target, resolvedPageDir) ||
          (Object.hasOwn(given, binding) && given[binding] === target)
        ) {
          permitted.set(binding, target);
        }
      }
      const labelsMap = boundFileLabels(permitted, pathService);
      for (const [binding, filePath] of permitted) {
        contracts.set(binding, FILE_CONTRACT);
        rawSources.set(
          binding,
          yield* readBoundFileSource(
            resolvedPageDir,
            binding,
            filePath,
            labelsMap.get(binding)!,
          ),
        );
      }
    }

    const sources = new Map<
      string,
      (registry: RegistryObject) => DataSourceReading | null
    >();
    for (const [sourceName, raw] of rawSources) {
      sources.set(sourceName, (registry) => judgeDataSource(sourceName, raw, registry));
    }

    return createMemoryPageView({
      revisions: revMap,
      live:
        options?.candidate !== undefined
          ? [...revisions, options.candidate.revision]
          : revisions,
      registry: fallbackRegistry,
      isCandidate: options?.candidate !== undefined,
      contracts,
      sources,
      ...(options?.candidate !== undefined
        ? { within: options.candidate.reading.within }
        : {}),
    });
  },
);

/**
 * Check whether this Leaf may write events to `pageDir` (`event_contracts.write_refusal`):
 * returns a `foreign-layer` or `newer-layer` finding when `layer.json` is at
 * another page protocol, else `null`.
 */
export const writeRefusal = Effect.fn("admission.writeRefusal")(function* (
  pageDir: string,
): Effect.fn.Return<
  AdmissionFinding | null,
  RefusedError | PlatformError.PlatformError,
  FileSystem.FileSystem | Path.Path
> {
  return yield* readLayerRecord(pageDir).pipe(
    Effect.as(null as AdmissionFinding | null),
    Effect.catchTag("RefusedError", (err) => {
      const first = err.findings?.[0];
      if (
        Predicate.isObject(first) &&
        (first["code"] === "foreign-layer" || first["code"] === "newer-layer")
      ) {
        return Effect.succeed(
          makeFinding(
            first["code"] as AdmissionFindingCode,
            Predicate.isObject(first["values"])
              ? (first["values"] as Record<string, unknown>)
              : {},
          ),
        );
      }
      return Effect.fail(err);
    }),
  );
});

// ============================================================================
// Shared `AdmissionReadings` (`src/leaf/records/event_meaning.py`)
// ============================================================================

export class AdmissionReadings {
  readonly view: PageView;
  readonly events: ReadonlyArray<EventRecord>;
  readonly registry: RegistryObject;
  private _work: WorkReading | undefined;
  private _threadNames: ReadonlyMap<string, string> | undefined;
  private readonly _pages = new Map<number, PageReading>();

  constructor(
    view: PageView,
    events: ReadonlyArray<EventRecord>,
    registry: RegistryObject,
  ) {
    this.view = view;
    this.events = events;
    this.registry = registry;
  }

  get work(): WorkReading {
    if (this._work === undefined) {
      const revisions = this.view.revisions;
      if (revisions.length === 0) {
        this._work = new WorkReading(this.events, this.registry);
      } else {
        const newest = revisions[revisions.length - 1]!;
        this._work = pageWork(
          this.events,
          this.view.reading(newest, this.registry),
          newest,
        );
      }
    }
    return this._work;
  }

  get log(): TaskReading {
    return this.work.log;
  }

  get thread(): ThreadMarkupReading {
    return this.work.thread;
  }

  get withdrawn(): ReadonlySet<string> {
    return this.work.structure.withdrawn;
  }

  get threadByName(): ReadonlyMap<string, string> {
    return (this._threadNames ??= threadNames(this.events));
  }

  page(revision: number): PageReading {
    const revisions = this.view.revisions;
    if (revisions.length > 0 && revision === revisions[revisions.length - 1]) {
      return this.work.page!;
    }
    let cached = this._pages.get(revision);
    if (cached === undefined) {
      cached = pageReading(
        this.view.reading(revision, this.registry),
        this.events,
        revision,
      );
      this._pages.set(revision, cached);
    }
    return cached;
  }
}

// ============================================================================
// Event meaning compilation (`src/leaf/records/event_meaning.py`)
// ============================================================================

const directDependencies = (
  event: Readonly<Record<string, unknown>>,
  spec: VerbSpec,
): Array<string> => {
  const detail = event["detail"] as Record<string, unknown>;
  const owner = String(event["widget"]);
  const unit = spec.unit === "widget" ? owner : String(detail[spec.unit ?? ""]);
  const dependencies = [owner, unit];
  const recordKind = spec.record?.kind;
  if (recordKind === "attribute" || recordKind === "position") {
    const value = detail["value"];
    if (Array.isArray(value)) {
      for (const item of value) dependencies.push(String(item));
    } else if (Predicate.isString(value)) {
      dependencies.push(value);
    }
  }
  return dependencies;
};

const stateMeaning = (
  event: Readonly<Record<string, unknown>>,
  record: LfElementRecord,
  registry: RegistryObject,
  scope: "page" | "thread",
): Record<string, unknown> => {
  const origin = record.tag;
  const entry = registry[origin] as RegistryObject;
  const verbs = entry["verbs"] as Record<string, VerbSpec>;
  const spec = verbs[String(event["verb"])]!;
  const dependencies = directDependencies(event, spec);
  return {
    scope,
    unit: dependencies[1]!,
    depends: [...new Set(dependencies)].sort(),
    state: stateDefinition(
      origin,
      entry,
      spec as unknown as Readonly<Record<string, unknown>>,
      { attrs: record.attrs, registry },
    ),
  };
};

const answerMeaning = (
  record: LfElementRecord,
  event: WidgetEvent,
  readings: AdmissionReadings,
): readonly [boolean, string | null] => {
  const entry = Object.hasOwn(readings.registry, record.tag)
    ? (readings.registry[record.tag] as RegistryObject)
    : undefined;
  const awaits = Predicate.isObject(entry?.["awaits"])
    ? (entry!["awaits"] as Record<string, unknown>)
    : undefined;
  if (event.kind !== "action" || awaits === undefined || !event.answered) {
    return [false, null];
  }
  const withdrawn = withdrawingOutcome(entry!);
  const declined =
    event.verb === decidingVerb(entry!) &&
    withdrawn !== null &&
    event.detail["outcome"] === withdrawn;

  const isPageDoc = eventDocument(event).kind === "page";
  const reading = isPageDoc ? readings.page(event.revision) : readings.thread;
  const asking = asks(record, readings.registry);
  const registered =
    asking ||
    readings.work.questions.all.some(
      (item) => item.source.kind === "widget" && item.source.id === event.widget,
    );
  const answers =
    registered &&
    (event.verb === awaits["value"] ||
      !actionAnswers(
        readings.events,
        reading.projection,
        enclosingOf(reading.spoken),
        isPageDoc ? event.revision : null,
      ).get(event.widget));

  const resolves = record.attrs["resolves"] ?? null;
  return [answers, answers && !declined && asking ? resolves : null];
};

const admitWidgetEvent = (
  sender: SourceDocument,
  event: Readonly<Record<string, unknown>>,
  readings: AdmissionReadings,
): Record<string, unknown> => {
  const widgetId = String(event["widget"]);
  let record = sender.byId.get(widgetId);
  let scope: "page" | "thread" = "page";
  if (record === undefined) {
    record = readings.thread.byId.get(widgetId)!;
    scope = "thread";
  }
  const meaning = stateMeaning(event, record, readings.registry, scope);
  const admitted: Record<string, unknown> = { ...event, meaning };
  const [answers, closes] = answerMeaning(
    record,
    admitted as unknown as WidgetEvent,
    readings,
  );
  if (answers) meaning["answer"] = closes;
  return admitted;
};

// ============================================================================
// Attempt identity, event id generation, and subject lookup
// ============================================================================

const ENVELOPE_FIELDS: ReadonlySet<string> = new Set(["id", "ts", "seq"]);

const attemptPayload = (
  event: Readonly<Record<string, unknown>>,
): Record<string, unknown> => {
  const leftOut = new Set<string>([
    ...ENVELOPE_FIELDS,
    ...kernelEventOwnership().derived,
    "author",
    "activation",
    "replaced",
    "moved",
  ]);
  if (
    Predicate.isString(event["kind"]) &&
    kindsDeclaring("message").has(event["kind"])
  ) {
    leftOut.add("revision");
    leftOut.add("viewing");
  }
  const payload: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(event)) {
    if (!leftOut.has(key)) payload[key] = value;
  }
  return payload;
};

/**
 * Look up an earlier event with the same `attempt`, returning a deep copy on
 * identical payload, `null` when absent, or failing with an `attempt-conflict`
 * finding when the attempt was reused for a different payload
 * (`event_log.matching_attempt`).
 */
export const matchingAttempt = (
  events: ReadonlyArray<EventRecord>,
  event: Readonly<Record<string, unknown>>,
): Result.Result<EventRecord | null, EventRefusedError> => {
  const attempt = event["attempt"];
  if (!Predicate.isString(attempt) || attempt.length === 0) {
    return Result.succeed(null);
  }
  const candidatePayload = attemptPayload(event);
  for (const existing of events) {
    if (existing.attempt !== attempt) continue;
    if (!Equal.equals(attemptPayload(existing), candidatePayload)) {
      return Result.fail(
        eventRefused(makeFinding("attempt-conflict", { attempt }), event),
      );
    }
    return Result.succeed(structuredClone(existing));
  }
  return Result.succeed(null);
};

/** Allocate an unused 8-hex-char page-local event id (`event_log.new_event_id`). */
const newEventId = (
  events: ReadonlyArray<Readonly<Record<string, unknown>>>,
): string => {
  const taken = loggedIds(events);
  const bytes = new Uint8Array(4);
  while (true) {
    globalThis.crypto.getRandomValues(bytes);
    let candidate = "";
    for (let i = 0; i < 4; i++) {
      candidate += bytes[i]!.toString(16).padStart(2, "0");
    }
    if (!taken.has(candidate)) return candidate;
  }
};

/**
 * Resolve what `name` names against a `PageView` and log (`work.page_subject`),
 * sharing one `AdmissionReadings` or folding directly without filesystem I/O.
 */
export const pageSubject = (
  view: PageView,
  events: ReadonlyArray<EventRecord>,
  name: string,
  readings?: AdmissionReadings,
): Readonly<Record<string, unknown>> | null => {
  const revisions = view.revisions;
  if (revisions.length === 0) {
    return idSubject(events, new Set(), new Map(), new Map(), name);
  }
  const newest = revisions[revisions.length - 1]!;
  const reg = view.registry(newest) ?? {};
  const reading = view.reading(newest, reg);
  const widgets = new Set<string>();
  for (const [element, rec] of reading.document.byId) {
    if (Object.hasOwn(reg, rec.tag)) widgets.add(element);
  }
  const structure = readings ? readings.work.structure : undefined;
  const names = readings ? readings.threadByName : threadNames(events);
  return idSubject(
    events,
    widgets,
    threadWidgets(structure ?? new WorkReading(events, reg).structure, names),
    reading.passages.enclosing,
    name,
  );
};

// ============================================================================
// Attribute slot collision check (`markup_checks/instances.py`)
// ============================================================================

export const attributeSlotErrors = (
  elements: Iterable<LfElementRecord>,
  byId: ReadonlyMap<string, LfElementRecord>,
  registry: RegistryObject,
  holders?: ReadonlyMap<string, LfElementRecord>,
): Array<AdmissionFinding> => {
  const errors: Array<AdmissionFinding> = [];
  for (const rec of elements) {
    const identity = rec.attrs["id"];
    if (identity === undefined) continue;
    const entry = Object.hasOwn(registry, rec.tag) ? registry[rec.tag] : undefined;
    if (!Predicate.isObject(entry)) continue;
    for (const [verb, spec] of stateSpecs(entry as RegistryObject)) {
      const record = spec.record;
      if (record?.kind !== "value" || !Predicate.isString(record.attr)) continue;
      const attribute = { kind: "attribute", attr: record.attr };
      const owner = recordedOwner(identity, attribute, byId, registry, holders);
      if (owner === null) continue;
      const ownerEntry = registry[byId.get(owner)!.tag] as RegistryObject;
      const ownerVerb = stateSpecs(ownerEntry).find(
        ([, s]) => s.record?.kind === "attribute" && s.record.attr === record.attr,
      )?.[0];
      errors.push(
        makeFinding(
          "member-record-slot",
          {
            line: rec.line,
            id: identity,
            attr: record.attr,
            value_verb: verb,
            owner,
            owner_verb: ownerVerb ?? "",
          },
          elementAt(rec.tag, identity),
        ),
      );
    }
  }
  return errors;
};

// ============================================================================
// Precompiled static event contract validators (`event_contracts.py`)
// ============================================================================

const commandRecordSchema = (
  contract: Readonly<Record<string, unknown>>,
): JsonSchemaObject => {
  const schema = contract["record"] as JsonSchemaObject;
  const derived = new Set(kernelEventOwnership().derived);
  const props = (schema["properties"] ?? {}) as Record<string, unknown>;
  const filteredProps: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(props)) {
    if (!derived.has(key)) filteredProps[key] = value;
  }
  const required = Array.isArray(schema["required"])
    ? (schema["required"] as ReadonlyArray<string>).filter((key) => !derived.has(key))
    : [];
  return withLeafResources({
    ...schema,
    properties: filteredProps,
    required,
  });
};

interface CompiledKindValidators {
  readonly record: JsonSchemaValidator;
  readonly command: JsonSchemaValidator;
  readonly browser: JsonSchemaValidator | null;
}

const compiledKindCache = new Map<string, CompiledKindValidators>();

const kindValidators = (kind: string): CompiledKindValidators | null => {
  const existing = compiledKindCache.get(kind);
  if (existing !== undefined) return existing;
  const contracts = kernelEventKinds();
  if (!Object.hasOwn(contracts, kind)) return null;
  const contract = contracts[kind]!;
  const record = jsonValidator(
    withLeafResources(contract["record"] as JsonSchemaObject),
  );
  const command = jsonValidator(commandRecordSchema(contract));
  const browserSchema = contract["browser"];
  const browser =
    browserSchema !== undefined
      ? jsonValidator({ allOf: [commandRecordSchema(contract), browserSchema] })
      : null;
  const compiled = { record, command, browser };
  compiledKindCache.set(kind, compiled);
  return compiled;
};

const invalidEventFromValidator = (
  validator: JsonSchemaValidator,
  event: Readonly<Record<string, unknown>>,
): AdmissionFinding | null => {
  const err = validator(event);
  if (err === null) return null;
  return makeFinding("invalid-event", {
    kind: event["kind"],
    ...formatComplaint(err),
  });
};

export const eventRecordError = (
  kind: string,
  event: Readonly<Record<string, unknown>>,
): AdmissionFinding | null => {
  const validators = kindValidators(kind);
  if (validators === null) {
    return makeFinding("unknown-kind", {
      kinds: Object.keys(kernelEventKinds()).sort(),
    });
  }
  return invalidEventFromValidator(validators.record, event);
};

const commandError = (
  event: Readonly<Record<string, unknown>>,
  envelope: Readonly<{
    readonly id: string;
    readonly ts: string;
    readonly seq: number;
  }>,
): AdmissionFinding | null => {
  const kind = event["kind"];
  const contracts = kernelEventKinds();
  if (!Predicate.isString(kind) || !Object.hasOwn(contracts, kind)) {
    return makeFinding("unknown-kind", {
      kinds: Object.keys(contracts).sort(),
    });
  }
  return invalidEventFromValidator(kindValidators(kind)!.command, {
    ...envelope,
    ...event,
  });
};

export const browserCommandError = (
  kind: string,
  event: Readonly<Record<string, unknown>>,
  now: string,
): AdmissionFinding | null => {
  const validators = kindValidators(kind);
  if (validators === null || validators.browser === null) {
    return makeFinding("unknown-kind", {
      kinds: Object.keys(kernelEventKinds()).sort(),
    });
  }
  return invalidEventFromValidator(validators.browser, {
    ...event,
    id: "00000000",
    ts: now,
    seq: 1,
  });
};

// ============================================================================
// Semantic admission gates (`event_contracts.py` & `work.py`)
// ============================================================================

const wordError = (
  event: Readonly<Record<string, unknown>>,
  tag: string | null | undefined,
  registry: RegistryObject,
): AdmissionFinding | null => {
  const entry =
    Predicate.isString(tag) &&
    Object.hasOwn(registry, tag) &&
    Predicate.isObject(registry[tag])
      ? (registry[tag] as RegistryObject)
      : undefined;
  const asksQuestion = Boolean(entry?.["awaits"]);
  if (asksQuestion && !Object.hasOwn(event, "answered")) {
    return makeFinding("answered-missing", { tag });
  }
  if (!asksQuestion && Object.hasOwn(event, "answered")) {
    return makeFinding("answered-unasked", { tag });
  }
  return null;
};

const declaredEventError = (
  event: Readonly<Record<string, unknown>>,
  rec: LfElementRecord,
  registry: RegistryObject,
): AdmissionFinding | null => {
  const kind = String(event["kind"]);
  const tag = rec.tag;
  const entry =
    Object.hasOwn(registry, tag) && Predicate.isObject(registry[tag])
      ? (registry[tag] as RegistryObject)
      : {};
  const verb = String(event["verb"]);
  const named = { kind, tag, verb };
  const spec = eventSpec(entry, event);
  const writers = verbWriters();
  if (spec === null) {
    const verbs = Predicate.isObject(entry["verbs"])
      ? (entry["verbs"] as Record<string, VerbSpec>)
      : {};
    const other = Object.hasOwn(verbs, verb) ? verbs[verb] : undefined;
    if (other !== undefined) {
      return makeFinding("foreign-verb", {
        ...named,
        writer: verbWriter(other),
        sender: writers[kind],
      });
    }
    const declared = stateSpecs(entry, writers[kind])
      .map(([v]) => v)
      .sort();
    return makeFinding("undeclared-verb", { ...named, declared });
  }
  const complaint = schemaComplaint(
    detailSchema(entry, spec as unknown as Readonly<Record<string, unknown>>, {
      attrs: rec.attrs,
      registry,
    }),
    event["detail"],
  );
  if (complaint !== null) {
    return makeFinding("invalid-detail", { ...named, ...complaint });
  }
  return null;
};

const declaredActionError = (
  event: Readonly<Record<string, unknown>>,
  pageById: ReadonlyMap<string, LfElementRecord>,
  threadById: ReadonlyMap<string, LfElementRecord>,
  registry: RegistryObject,
): AdmissionFinding | null => {
  const widget = String(event["widget"]);
  const rec = pageById.get(widget) ?? threadById.get(widget);
  if (rec === undefined) {
    return makeFinding("unknown-sender", {
      kind: event["kind"],
      widget,
      revision: event["revision"],
    });
  }
  const err = declaredEventError(event, rec, registry);
  if (err !== null) return err;
  if (quotedIn(rec, registry)) {
    return makeFinding("quoted-widget", { tag: rec.tag, widget });
  }
  return null;
};

const positionRecordError = (
  event: Readonly<Record<string, unknown>>,
  spec: VerbSpec,
  current: LfElementRecord,
  byId: ReadonlyMap<string, LfElementRecord>,
  registry: RegistryObject,
  projectedHolders: ReadonlyMap<string, LfElementRecord>,
): AdmissionFinding | null => {
  const record = spec.record!;
  const detail = event["detail"] as Record<string, unknown>;
  const unitId = String(detail["unit"]);
  const targetId = String(detail["value"]);
  const named = { unit: unitId, destination: targetId };
  const within = String(record.within);
  const target = byId.get(targetId);
  if (target === undefined || target.tag !== within) {
    return makeFinding("foreign-destination", { ...named, within });
  }

  const holderOf = (node: LfElementRecord): LfElementRecord | null => {
    const id = node.attrs["id"];
    return (id !== undefined ? projectedHolders.get(id) : undefined) ?? node.holder;
  };

  const inside = (node: LfElementRecord | null, owner: LfElementRecord): boolean => {
    const seen = new Set<LfElementRecord>();
    let cur = node;
    while (cur !== null && !seen.has(cur)) {
      if (cur === owner) return true;
      seen.add(cur);
      cur = holderOf(cur);
    }
    return false;
  };

  const owner = String(event["widget"]);
  if (recordedOwner(unitId, record, byId, registry, projectedHolders) !== owner) {
    return makeFinding("foreign-unit", named);
  }
  const unit = byId.get(unitId)!;
  if (inside(target, unit)) return makeFinding("nested-unit", named);
  if (
    !inside(target, current) ||
    containerOwner(targetId, byId, registry, projectedHolders) !== owner
  ) {
    return makeFinding("outside-destination", named);
  }
  const unitEntry = Object.hasOwn(registry, unit.tag)
    ? (registry[unit.tag] as RegistryObject)
    : undefined;
  const owners = Array.isArray(unitEntry?.["owners"])
    ? (unitEntry!["owners"] as ReadonlyArray<string>)
    : [];
  if (!owners.includes(within)) {
    return makeFinding("unowned-placement", {
      ...named,
      within,
      unit_tag: unit.tag,
    });
  }
  const affected = [...byId.values()].filter((node) => inside(node, unit));
  const nextHolders = new Map(projectedHolders);
  nextHolders.set(unitId, target);
  const collisions = attributeSlotErrors(affected, byId, registry, nextHolders);
  return collisions[0] ?? null;
};

const heldCommentError = (
  event: Readonly<Record<string, unknown>>,
  pageById: ReadonlyMap<string, LfElementRecord>,
  registry: RegistryObject,
): AdmissionFinding | null => {
  const target = event["holds"];
  if (!Predicate.isString(target) || target.length === 0) return null;
  const rec = pageById.get(target);
  if (
    rec === undefined ||
    !Object.hasOwn(registry, rec.tag) ||
    !registry[rec.tag] ||
    !Equal.equals(event["anchor"], { element: target })
  ) {
    return makeFinding("hold-target", { holds: target });
  }
  return null;
};

const visualAnchorError = (
  event: Readonly<Record<string, unknown>>,
  pageById: ReadonlyMap<string, LfElementRecord>,
  registry: RegistryObject,
): AdmissionFinding | null => {
  const anchor = Predicate.isObject(event["anchor"])
    ? (event["anchor"] as Record<string, unknown>)
    : {};
  const part = anchor["part"];
  if (!Predicate.isString(part) || part.length === 0) return null;
  if (anchor["quote"] || anchor["datum"]) {
    return makeFinding("part-with-passage", { part });
  }
  const element = String(anchor["element"]);
  const available = visualParts(pageById.get(element) ?? {}, registry);
  if (!available.has(part)) {
    return makeFinding("undeclared-part", {
      part,
      element,
      prefixes: [...available.prefixes],
    });
  }
  return null;
};

const datumAnchorError = (
  view: PageView,
  event: Readonly<Record<string, unknown>>,
  pageById: ReadonlyMap<string, LfElementRecord>,
  registry: RegistryObject,
): AdmissionFinding | null => {
  const anchor = Predicate.isObject(event["anchor"])
    ? (event["anchor"] as Record<string, unknown>)
    : {};
  const source = anchor["source"];
  if (!Predicate.isString(source)) return null;
  const element = String(anchor["element"]);
  const named = { source, element };
  const rec = pageById.get(element);
  const entry =
    rec !== undefined &&
    Object.hasOwn(registry, rec.tag) &&
    Predicate.isObject(registry[rec.tag])
      ? (registry[rec.tag] as RegistryObject)
      : {};
  const inputs = Predicate.isObject(entry["inputs"])
    ? (entry["inputs"] as Record<string, Record<string, unknown>>)
    : {};
  const bound = Object.values(inputs).some((spec) => {
    const attr = spec["source"];
    return Predicate.isString(attr) && rec !== undefined && rec.attrs[attr] === source;
  });
  if (!bound) return makeFinding("datum-unbound-source", named);
  const reading = view.source(source, registry);
  if (reading === null) {
    return view.contracts.has(source)
      ? null
      : makeFinding("datum-unsupplied-source", named);
  }
  if (anchor["source_revision"] !== reading.revision) return null;
  if (reading.error !== undefined) {
    return makeFinding("datum-undrawn-source", { ...named, why: reading.error });
  }
  return null;
};

const staleMoveError = (
  view: PageView,
  event: Readonly<Record<string, unknown>>,
  spec: VerbSpec,
  events: ReadonlyArray<EventRecord>,
): AdmissionFinding | null => {
  const revision = event["revision"] as number;
  const newest = view.revisions[view.revisions.length - 1]!;
  if (revision === newest) return null;
  const record = spec.record!;
  const owner = String(event["widget"]);
  const container = String((event["detail"] as Record<string, unknown>)["value"]);
  const readOrder = (rev: number): ReadonlyArray<string> | undefined => {
    const reg = view.registry(rev) ?? {};
    return AuthoredOrders.read(view.reading(rev, reg)).of(owner, record).get(container);
  };
  const madeOn = readOrder(revision);
  const nowOrder = readOrder(newest);

  const into = new Set<string>();
  for (const logged of events) {
    if (
      logged.kind === "action" &&
      logged.widget === owner &&
      logged.verb === event["verb"] &&
      logged.detail["value"] === container
    ) {
      into.add(logged.id);
    }
  }
  let translated = false;
  for (const logged of events) {
    if (
      logged.replaced !== undefined &&
      logged.revision !== undefined &&
      logged.revision > revision
    ) {
      for (const identity of Object.keys(logged.replaced.ranks)) {
        if (into.has(identity)) {
          translated = true;
          break;
        }
      }
    }
    if (translated) break;
  }
  if (Equal.equals(madeOn, nowOrder) && !translated) return null;
  return makeFinding("stale-move", {
    kind: event["kind"],
    verb: event["verb"],
    widget: owner,
    revision,
    newest,
    container,
  });
};

const recordContractError = (
  view: PageView,
  event: Readonly<Record<string, unknown>>,
  spec: VerbSpec,
  readings: AdmissionReadings,
  pageOwned = true,
): AdmissionFinding | null => {
  const recordKind = spec.record?.kind;
  if (recordKind !== "position" && recordKind !== "attribute") return null;
  const registry = readings.registry;
  let projection: PageReading["projection"];
  let byId: ReadonlyMap<string, LfElementRecord>;
  if (pageOwned) {
    const reading = readings.page(event["revision"] as number);
    if (recordKind === "position") {
      const stale = staleMoveError(view, event, spec, readings.events);
      if (stale !== null) return stale;
    }
    projection = reading.projection;
    byId = reading.document.byId;
  } else {
    const thread = readings.thread;
    projection = thread.projection;
    byId = thread.byId;
  }

  const widgetId = String(event["widget"]);
  const current = byId.get(widgetId)!;
  const recordInfo = {
    kind: event["kind"],
    tag: current.tag,
    verb: event["verb"],
    widget: widgetId,
  };
  if (recordKind === "position") {
    const holders = projectedActionHolders(projection, byId, registry);
    const err = positionRecordError(event, spec, current, byId, registry, holders);
    if (err !== null) return withFindingValues(err, recordInfo);
  }
  if (recordKind === "attribute") {
    const members =
      recordMembers(spec.record!, projection, byId, registry).get(widgetId) ??
      new Set<string>();
    const named = (event["detail"] as Record<string, unknown>)[
      "value"
    ] as ReadonlyArray<string>;
    const strangers = [...new Set(named)].filter((id) => !members.has(id)).sort();
    if (strangers.length > 0) {
      return makeFinding("unknown-members", { ...recordInfo, strangers });
    }
  }
  return null;
};

const actionContractError = (
  view: PageView,
  event: Readonly<Record<string, unknown>>,
  readings: AdmissionReadings,
): AdmissionFinding | null => {
  const registry = readings.registry;
  const revision = event["revision"] as number;
  const doc = view.document(revision);
  const threadById = readings.thread.byId;
  const declErr = declaredActionError(event, doc.byId, threadById, registry);
  if (declErr !== null) return declErr;
  const widgetId = String(event["widget"]);
  const pageRec = doc.byId.get(widgetId);
  const rec = pageRec ?? threadById.get(widgetId)!;
  const wErr = wordError(event, rec.tag, registry);
  if (wErr !== null) return wErr;
  const verbs = (registry[rec.tag] as RegistryObject)["verbs"] as Record<
    string,
    VerbSpec
  >;
  const spec = verbs[String(event["verb"])]!;
  return recordContractError(view, event, spec, readings, pageRec !== undefined);
};

const staleDecisionError = (
  view: PageView,
  event: Readonly<Record<string, unknown>>,
  events: ReadonlyArray<EventRecord>,
): AdmissionFinding | null => {
  if (event["kind"] !== "action") return null;
  const action = event as unknown as EventMap["action"];
  const newest =
    view.revisions.length > 0 ? view.revisions[view.revisions.length - 1]! : null;
  if (
    rewrite(action) !== null &&
    action.meaning.scope === "page" &&
    newest !== null &&
    !view.document(newest).byId.has(action.widget)
  ) {
    return makeFinding("left-out-widget", {
      kind: action.kind,
      verb: action.verb,
      widget: action.widget,
      revision: action.revision,
      newest,
    });
  }
  const restated = restatedUnder(action, retractions(events), contents(view.within));
  if (
    restated.length === 0 ||
    (unsent(action) && restated.length === 1 && restated[0] === action.widget) ||
    restatedReading(action, new Set(restated)) !== null
  ) {
    return null;
  }
  return makeFinding("stale-decision", {
    kind: action.kind,
    verb: action.verb,
    widget: action.widget,
    revision: action.revision,
    restated,
  });
};

const declaredReportError = (
  event: Readonly<Record<string, unknown>>,
  page: SourceDocument,
  registry: RegistryObject,
): AdmissionFinding | null => {
  const widgetId = String(event["widget"]);
  const rec = page.byId.get(widgetId);
  if (rec === undefined) {
    return makeFinding("unknown-sender", {
      kind: event["kind"],
      widget: widgetId,
      revision: event["revision"],
    });
  }
  return declaredEventError(event, rec, registry);
};

const gatesError = (
  gates: ReadonlyArray<string> | undefined,
  work: WorkReading,
): AdmissionFinding | null => {
  if (gates === undefined || gates.length === 0) return null;
  const widgets = new Set<string>();
  for (const item of work.questions.all) {
    if (item.source.kind === "widget") widgets.add(item.id);
  }
  for (const target of gates) {
    if (!widgets.has(target)) return makeFinding("unknown-gate-target", { target });
  }
  return null;
};

const taskError = (
  event: Readonly<Record<string, unknown>>,
  readings: AdmissionReadings,
): AdmissionFinding | null => {
  const start = startReading(event);
  let activeEvent: Readonly<Record<string, unknown>> = event;
  if (start !== null) {
    activeEvent = start;
  } else {
    const isTaskKind = event["kind"] === "task" || event["kind"] === "task_status";
    const replyTask =
      event["kind"] === "reply" && Predicate.isObject(event["task"])
        ? (event["task"] as Record<string, unknown>)
        : null;
    if (!isTaskKind && !(replyTask !== null && Object.hasOwn(replyTask, "gates"))) {
      return null;
    }
  }

  const work = readings.work;
  const kind = String(activeEvent["kind"]);
  if (kind === "reply") {
    const replyGates = (activeEvent["task"] as Record<string, unknown>)["gates"] as
      | ReadonlyArray<string>
      | undefined;
    return gatesError(replyGates, work);
  }
  if (kind === "task") {
    const subject = activeEvent["subject"] as Record<string, unknown>;
    if (subject["kind"] === "thread" && !work.threads.has(String(subject["id"]))) {
      return makeFinding("missing-thread", { thread: subject["id"] });
    }
    return gatesError(activeEvent["gates"] as ReadonlyArray<string> | undefined, work);
  }

  const identity = String(activeEvent["item"]);
  const named = { task: identity };
  const ownTask = work.log.ownTasks.find((each) => each.id === identity);
  if (ownTask !== undefined && !isOpen(ownTask)) {
    return makeFinding("ended-task", { ...named, state: ownTask.outcome });
  }
  if (kind === "start") {
    if (ownTask !== undefined || agentInputs(work).has(identity)) return null;
    return makeFinding("unowed-start", { item: identity });
  }
  if (ownTask !== undefined) {
    return gatesError(activeEvent["gates"] as ReadonlyArray<string> | undefined, work);
  }

  const target = String(activeEvent["state"]);
  const settleId = pageActionBatches(work).get(identity);
  if (settleId !== undefined) {
    if (target === "done" && settleId === identity) return null;
    return makeFinding("update-status", { item: identity, settle: settleId });
  }
  if (agentInputs(work).has(identity)) {
    return makeFinding("update-status", { item: identity });
  }
  const press = work.events.find(
    (logged) =>
      logged.id === identity && logged.kind === "action" && logged.author === "user",
  );
  if (press !== undefined && press.kind === "action") {
    if (
      target === "done" &&
      Object.hasOwn(press.meaning, "answer") &&
      press.meaning.scope === "page" &&
      work.page !== null &&
      !work.page.document.byId.has(press.widget)
    ) {
      return null;
    }
    return makeFinding("unowed-update", { item: identity });
  }
  return makeFinding("unknown-task", named);
};

const admittingRegistry = (
  view: PageView,
  event: Readonly<Record<string, unknown>>,
): RegistryObject => {
  const revisions = view.revisions;
  const rev = event["revision"];
  const named =
    Predicate.isNumber(rev) && Number.isInteger(rev) && revisions.includes(rev);
  const chosen = named
    ? rev
    : revisions.length > 0
      ? revisions[revisions.length - 1]!
      : null;
  return view.registry(chosen) ?? {};
};

const opensOnNewest = (event: Readonly<Record<string, unknown>>): boolean =>
  event["kind"] === "task" &&
  Predicate.isObject(event["subject"]) &&
  (event["subject"] as Record<string, unknown>)["kind"] === "widget";

const activationError = (
  view: PageView,
  event: Readonly<Record<string, unknown>>,
): AdmissionFinding | null =>
  Object.hasOwn(event, "activation") && !view.isCandidate
    ? makeFinding("activation-owner", { activation: event["activation"] })
    : null;

const revisionError = (
  view: PageView,
  event: Readonly<Record<string, unknown>>,
): AdmissionFinding | null => {
  if (!Object.hasOwn(event, "revision")) return null;
  const rev = event["revision"];
  if (!Predicate.isNumber(rev) || !view.revisions.includes(rev)) {
    return makeFinding("unknown-revision", {
      kind: event["kind"],
      revision: rev,
      revisions: [...view.revisions],
    });
  }
  return null;
};

const reportError = (
  view: PageView,
  event: Readonly<Record<string, unknown>>,
  readings: AdmissionReadings,
): AdmissionFinding | null => {
  if (event["kind"] !== "report") return null;
  const registry = readings.registry;
  const doc = view.document(event["revision"] as number);
  const err = declaredReportError(event, doc, registry);
  if (err !== null) return err;
  const tag = doc.byId.get(String(event["widget"]))!.tag;
  const verbs = (registry[tag] as RegistryObject)["verbs"] as Record<string, VerbSpec>;
  return recordContractError(view, event, verbs[String(event["verb"])]!, readings);
};

const anchoredCommentError = (
  view: PageView,
  event: Readonly<Record<string, unknown>>,
  registry: RegistryObject,
): AdmissionFinding | null => {
  if (event["kind"] !== "comment") return null;
  const anchor = Predicate.isObject(event["anchor"])
    ? (event["anchor"] as Record<string, unknown>)
    : {};
  if (!event["holds"] && !anchor["part"] && !anchor["source"]) return null;
  const pageById = view.document(event["revision"] as number).byId;
  return (
    datumAnchorError(view, event, pageById, registry) ??
    heldCommentError(event, pageById, registry) ??
    visualAnchorError(event, pageById, registry)
  );
};

const parentError = (
  event: Readonly<Record<string, unknown>>,
  readings: AdmissionReadings,
): AdmissionFinding | null => {
  if (!Object.hasOwn(event, "parent")) return null;
  const parent = String(event["parent"]);
  const msgKinds = kindsDeclaring("message");
  const exists = readings.events.some(
    (logged) => logged.id === parent && msgKinds.has(logged.kind) && !logged.no_reply,
  );
  if (!exists) return makeFinding("unknown-parent", { parent });
  if (unshown(readings.events, readings.withdrawn).has(parent)) {
    return makeFinding("withdrawn-parent", { parent });
  }
  return null;
};

const namedQuestionError = (
  event: Readonly<Record<string, unknown>>,
  readings: AdmissionReadings,
): AdmissionFinding | null => {
  if (!Array.isArray(event["question"])) return null;
  const names = readings.threadByName;
  const thread = names.get(String(event["parent"])) ?? "";
  const asked = questionsInWords(readings.events, names, thread);
  for (const question of event["question"] as ReadonlyArray<string>) {
    if (!asked.has(question)) return makeFinding("unasked-question", { question });
  }
  return null;
};

const editError = (
  event: Readonly<Record<string, unknown>>,
  readings: AdmissionReadings,
): AdmissionFinding | null => {
  if (event["kind"] !== "edit") return null;
  const name = String(event["message"]);
  const msgKinds = kindsDeclaring("message");
  const target = readings.events.find(
    (logged) => msgKinds.has(logged.kind) && logged.id === name,
  );
  const message = { message: name };
  if (target === undefined) return makeFinding("unknown-message", message);
  if (target.author !== event["author"]) {
    return makeFinding("foreign-message", { ...message, author: event["author"] });
  }
  if (!Object.hasOwn(target, "text")) return makeFinding("wordless-message", message);
  const withdrawn = readings.withdrawn;
  if (withdrawn.has(name)) return makeFinding("withdrawn-message", message);
  let latest: EventRecord = target;
  for (const logged of readings.events) {
    if (
      logged.kind === "edit" &&
      logged.message === name &&
      !withdrawn.has(logged.id)
    ) {
      latest = logged;
    }
  }
  if (Object.hasOwn(event, "base") && event["base"] !== latest.id) {
    return makeFinding("stale-edit", {
      ...message,
      base: event["base"],
      latest: latest.id,
    });
  }
  if (event["text"] === latest.text) return makeFinding("unchanged-edit", message);
  return null;
};

const threadGateError = (
  event: Readonly<Record<string, unknown>>,
  readings: AdmissionReadings,
): AdmissionFinding | null => {
  const kind = String(event["kind"]);
  if (
    kind !== "summary" &&
    kind !== "thread_title" &&
    kind !== "resolve" &&
    kind !== "reopen"
  ) {
    return null;
  }
  const threadId = String(event["thread"]);
  const thread = readings.work.threads.get(threadId);
  const named: Record<string, unknown> = { thread: threadId };
  if (thread === undefined) return makeFinding("missing-thread", named);
  if (kind !== "summary") return null;
  named["from"] = event["from"];
  named["through"] = event["through"];
  const messages = spokenMessages(thread).map((m) => m.id);
  const start = messages.indexOf(String(event["from"]));
  const end = messages.indexOf(String(event["through"]));
  if (start === -1 || end === -1) return makeFinding("summary-endpoints", named);
  if (start > end) return makeFinding("summary-order", named);
  return null;
};

const withdrawalError = (
  event: Readonly<Record<string, unknown>>,
  readings: AdmissionReadings,
): AdmissionFinding | null => {
  if (event["kind"] !== "undo") return null;
  const err = undoError(event, readings.events);
  if (err !== null) return err;
  const target = readings.events.find((e) => e.id === event["undoes"])!;
  if (target.kind !== "action") return wordError(event, target.kind, {});
  return wordError(event, target.meaning.state?.origin ?? null, readings.registry);
};

const admissionError = (
  view: PageView,
  event: Readonly<Record<string, unknown>>,
  registry: RegistryObject,
  readings: AdmissionReadings,
): AdmissionFinding | null =>
  activationError(view, event) ??
  revisionError(view, event) ??
  (event["kind"] === "action" ? actionContractError(view, event, readings) : null) ??
  reportError(view, event, readings) ??
  anchoredCommentError(view, event, registry) ??
  parentError(event, readings) ??
  namedQuestionError(event, readings) ??
  editError(event, readings) ??
  threadGateError(event, readings) ??
  readContractError(event, readings.events) ??
  withdrawalError(event, readings) ??
  taskError(event, readings) ??
  parentTaskError(event, readings.log);

// ============================================================================
// Attention, recorded facts, unsent work, voicing, and `admitEvent`
// ============================================================================

const settledAttention = (
  event: Readonly<Record<string, unknown>>,
  contract: Readonly<Record<string, unknown>>,
): boolean | null => {
  const kind = event["kind"];
  if (kind === "report" || kind === "error") return true;
  if (kind === "render") {
    const findings = Array.isArray(event["findings"])
      ? (event["findings"] as ReadonlyArray<Readonly<Record<string, unknown>>>)
      : [];
    return findings.some((f) => f["severity"] === "error");
  }
  if (event["author"] !== "user" || contract["bookkeeping"]) return false;
  if (contract["message"]) return true;
  return null;
};

const unsentWork = (
  event: Readonly<Record<string, unknown>>,
  readings: AdmissionReadings,
): Array<Record<string, unknown>> => {
  const work = readings.work;
  const parentOrMessage = event["parent"] ?? event["message"];
  const thread = Predicate.isString(parentOrMessage)
    ? work.thread.threadByName.get(parentOrMessage)
    : undefined;
  const anchor =
    thread !== undefined
      ? work.threads.get(thread)?.anchor
      : (event["anchor"] as Readonly<Record<string, unknown>> | null | undefined);
  const page = Object.hasOwn(event, "revision")
    ? readings.page(event["revision"] as number)
    : work.page;
  const element = Predicate.isString(anchor?.["element"])
    ? (anchor!["element"] as string)
    : undefined;

  const about = new Set<string>();
  if (element !== undefined) {
    const list =
      (page !== null ? page.within.get(element) : undefined) ??
      work.within.get(element) ??
      [];
    for (const id of list) about.add(id);
  }
  if (thread !== undefined) {
    for (const [w, home] of work.thread.threadByWidget) {
      if (home === thread) about.add(w);
    }
  }

  const out: Array<Record<string, unknown>> = [];
  const projections =
    page !== null
      ? [page.projection, work.thread.projection]
      : [work.thread.projection];
  for (const projection of projections) {
    for (const [coordKey, { event: action }] of projection.actions) {
      const widget = coordKey.split("\0")[0]!;
      if (about.has(widget) && unsent(action)) {
        const picked: Record<string, unknown> = {};
        for (const key of ACTION_FIELDS) {
          if (Object.hasOwn(action, key)) picked[key] = action[key];
        }
        out.push(picked);
      }
    }
  }
  return out;
};

const recordedFacts = (
  event: Readonly<Record<string, unknown>>,
  readings: AdmissionReadings,
): Record<string, unknown> => {
  const kind = String(event["kind"]);
  const writers = verbWriters();
  if (Object.hasOwn(writers, kind)) {
    const widgetEvent = event as unknown as WidgetEvent;
    const received = acknowledged(readings.events);
    if (widgetEvent.meaning.scope === "page") {
      const page = readings.page(widgetEvent.revision);
      return widgetFacts(widgetEvent, page.reading, page.projection, received);
    }
    const thread = readings.thread;
    const message = thread.structure.messageByWidget.get(widgetEvent.widget)!;
    const fragment = thread.structure.fragments.get(message)!;
    const reading = createSourceReading(fragment, readings.registry);
    return widgetFacts(widgetEvent, reading, thread.projection, received);
  }

  const facts: Record<string, unknown> = {};
  const viewing = event["viewing"];
  if (Array.isArray(viewing) && viewing.length > 0) {
    const reading = readings.view.reading(
      event["revision"] as number,
      readings.registry,
    );
    const names = elementNames(reading, viewing as ReadonlyArray<string>);
    if (Object.keys(names).length > 0) facts["names"] = names;
  }
  const anchor = Predicate.isObject(event["anchor"])
    ? (event["anchor"] as Record<string, unknown>)
    : {};
  if (
    Predicate.isString(anchor["element"]) &&
    anchor["element"].length > 0 &&
    !Object.hasOwn(anchor, "datum")
  ) {
    let page = readings.page(event["revision"] as number);
    if (Object.hasOwn(event, "restated")) {
      page = pageReading(
        page.reading,
        [...readings.events, event as unknown as EventRecord],
        page.revision,
      );
    }
    const desc = described(page.reading, page.projection, anchor["element"]);
    if (desc !== null && Object.keys(desc).length > 0) facts["element"] = desc;
  }
  if (
    event["author"] === "user" &&
    (kind === "comment" || kind === "reply" || kind === "edit")
  ) {
    const unsentList = unsentWork(event, readings);
    if (unsentList.length > 0) facts["unsent"] = unsentList;
  }
  return facts;
};

export interface AgentVoice {
  readonly agent?: string | undefined;
  readonly session?: string | undefined;
}

/**
 * Stamp an agent event with explicit `voice` when neither `agent` nor `session`
 * is already set (`event_contracts.voiced`), without reading global harness state.
 */
export const voiced = (
  event: Readonly<Record<string, unknown>>,
  voice?: AgentVoice,
): Record<string, unknown> => {
  if (
    event["author"] !== "agent" ||
    Object.hasOwn(event, "agent") ||
    Object.hasOwn(event, "session") ||
    voice === undefined
  ) {
    return { ...event };
  }
  const stamped: Record<string, unknown> = {
    kind: event["kind"],
    author: "agent",
  };
  if (voice.agent !== undefined) stamped["agent"] = voice.agent;
  if (voice.session !== undefined) stamped["session"] = voice.session;
  return { ...stamped, ...event };
};

/**
 * Rebase a user message written against a stale/replaced page copy onto this
 * page's newest revision and log (`event_contracts.on_this_page`).
 */
export const onThisPage = (
  revisions: ReadonlyArray<number>,
  events: ReadonlyArray<EventRecord>,
  event: Readonly<Record<string, unknown>>,
): Record<string, unknown> => {
  if (
    event["author"] !== "user" ||
    !Predicate.isString(event["kind"]) ||
    !kindsDeclaring("message").has(event["kind"])
  ) {
    return { ...event };
  }
  let out: Record<string, unknown> = { ...event };
  if (revisions.length > 0) {
    const newest = revisions[revisions.length - 1]!;
    const rev = Object.hasOwn(out, "revision") ? out["revision"] : newest;
    if (!Predicate.isNumber(rev) || !revisions.includes(rev)) {
      out["revision"] = newest;
    }
  }
  const wordedReply = out["kind"] === "reply" && Object.hasOwn(out, "text");
  if (
    wordedReply &&
    (!Predicate.isString(out["parent"]) || !loggedIds(events).has(out["parent"]))
  ) {
    const { parent: _parent, ...rest } = out;
    out = { ...rest, kind: "comment" };
  }
  return out;
};

export interface AdmitEventOptions {
  /** Explicit RFC 3339 timestamp stamped uniformly onto admitted events. */
  readonly now: string;
  /** Optional deterministic id allocator (defaults to `newEventId`). */
  readonly allocateId?: (
    events: ReadonlyArray<Readonly<Record<string, unknown>>>,
  ) => string;
  /** Optional explicit agent identity applied via `voiced`. */
  readonly voice?: AgentVoice;
}

/**
 * Pure event admission (`event_contracts.admitted_event`): validates and
 * enriches one command against `view` and `events`, returning `Result` with an
 * `EventRecord` carrying uniform `id`, `ts`, `seq`, `attention`, and any
 * derived `meaning`/`facts`, or `EventRefusedError`.
 */
export const admitEvent = (
  view: PageView,
  events: ReadonlyArray<EventRecord>,
  rawEvent: Readonly<Record<string, unknown>>,
  options: AdmitEventOptions,
): Result.Result<EventRecord, EventRefusedError> => {
  const input = voiced(rawEvent, options.voice);
  const allocateId = options.allocateId ?? newEventId;
  const nextSeq = events.length > 0 ? events[events.length - 1]!.seq + 1 : 1;
  const envelope = {
    id: Object.hasOwn(input, "id") ? String(input["id"]) : allocateId(events),
    ts: Object.hasOwn(input, "ts") ? String(input["ts"]) : options.now,
    seq: nextSeq,
  };

  const registry = admittingRegistry(view, input);
  const contracts = kernelEventKinds();
  const cmdErr = commandError(input, envelope);
  if (cmdErr !== null) return Result.fail(eventRefused(cmdErr, input));

  const kind = String(input["kind"]);
  let event: Record<string, unknown> = {
    ...input,
    id: Object.hasOwn(input, "id") ? input["id"] : envelope.id,
    ts: Object.hasOwn(input, "ts") ? input["ts"] : envelope.ts,
  };

  const readings = new AdmissionReadings(view, events, registry);
  const gateErr = admissionError(view, event, registry, readings);
  if (gateErr !== null) return Result.fail(eventRefused(gateErr, event));

  if (Object.hasOwn(verbWriters(), kind)) {
    event = admitWidgetEvent(
      view.document(event["revision"] as number),
      event,
      readings,
    );
  }
  const facts = recordedFacts(event, readings);
  if (Object.keys(facts).length > 0) event = { ...event, facts };
  const staleErr = staleDecisionError(view, event, events);
  if (staleErr !== null) return Result.fail(eventRefused(staleErr, event));

  if (opensOnNewest(event) && view.revisions.length > 0) {
    event = { ...event, revision: view.revisions[view.revisions.length - 1]! };
  }

  const recordErr = eventRecordError(kind, {
    ...event,
    seq: nextSeq,
    attention: false,
  });
  if (recordErr !== null) return Result.fail(eventRefused(recordErr, event));

  let attention = settledAttention(event, contracts[kind]!);
  if (attention === null && kind === "undo") {
    const withdrawn = events.find((logged) => logged.id === event["undoes"]);
    attention = withdrawn?.attention === true ? true : null;
  }
  if (attention === null) {
    const candidate = {
      ...event,
      seq: nextSeq,
      attention: true,
    } as unknown as EventRecord;
    const revisions = view.revisions;
    const activeRegistry =
      view.registry(revisions.length > 0 ? revisions[revisions.length - 1]! : null) ??
      {};
    const before =
      activeRegistry === registry
        ? readings
        : new AdmissionReadings(view, events, activeRegistry);
    const after = new AdmissionReadings(view, [...events, candidate], activeRegistry);
    attention = !Equal.equals(
      attentionReading(before.work),
      attentionReading(after.work),
    );
  }

  return Result.succeed({
    ...event,
    seq: nextSeq,
    attention,
  } as unknown as EventRecord);
};

/**
 * Admit a batch of events sequentially against `log` (`event_contracts.admitted_events`),
 * where each event sees the records admitted before it; fails on the first refusal.
 */
export const admitEvents = (
  view: PageView,
  log: ReadonlyArray<EventRecord>,
  events: ReadonlyArray<Readonly<Record<string, unknown>>>,
  options: AdmitEventOptions,
): Result.Result<ReadonlyArray<EventRecord>, EventRefusedError> => {
  const trial: Array<EventRecord> = [...log];
  const admitted: Array<EventRecord> = [];
  for (const event of events) {
    const result = admitEvent(view, trial, event, options);
    if (Result.isFailure(result)) return Result.fail(result.failure);
    trial.push(result.success);
    admitted.push(result.success);
  }
  return Result.succeed(admitted);
};
