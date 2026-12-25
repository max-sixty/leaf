/**
 * Page-bound external data publications, data contracts, JMESPath resource
 * extraction, bound-file sources, and `dataVersion`.
 *
 * Pure per-call readings with zero process-global caches.
 */
import { type JSONValue, search as jmespathEval } from "@jmespath-community/jmespath";
import {
  Effect,
  FileSystem,
  Path,
  type PlatformError,
  Predicate,
  Result,
  Schema,
} from "effect";
import {
  RefusedError,
  formatLocalIsoFromMs,
  formatQuoted,
  localNowIso,
} from "../platform/refusals";
import { DATA_DIR, isAbsentError } from "../storage/files";
import {
  RecordCorruptError,
  canonicalJsonString,
  defineRecord,
} from "../storage/records";
import { sha256Hex } from "../storage/state-home";
import { FILE_CONTRACT, boundPaths, labels, readBound } from "./file-bindings";
import { type LfElementRecord, type SourceDocument, parseSourceDocument } from "./html";
import {
  type ComposedRegistry,
  type DataContractSpec,
  DATA_SOURCE_NAME,
  type InputSpec,
  elementDeclaration,
} from "./registry";
import {
  type JsonSchema,
  type SchemaPathSegment,
  SchemaRecursionError,
  jsonValidator,
} from "./schema";
import { SERVED_MEDIA_RE, decodeUtf8Strict } from "./urls";

export const DATA_SOURCE_RE = new RegExp(`^${DATA_SOURCE_NAME}$`);

const DataSourceSchema = Schema.Struct({
  contract: Schema.String,
  run: Schema.String,
  updated: Schema.String,
  value: Schema.Unknown,
});

export type DataSourcePublication = typeof DataSourceSchema.Type;

export const DATA_SOURCE_RECORD = defineRecord<DataSourcePublication>({
  kind: "data-source",
  since: 16,
  schema: DataSourceSchema,
});

export type DataSourceEntry =
  | {
      readonly contract: string;
      readonly revision: string;
      readonly run: string;
      readonly updated: string;
      readonly value: unknown;
      readonly error?: string;
    }
  | {
      readonly contract: string;
      readonly revision: string;
      readonly run: string;
      readonly updated: string;
      readonly value?: unknown;
      readonly error: string;
    };

export interface StoredData {
  readonly version: string;
  readonly sources: Readonly<Record<string, DataSourceEntry>>;
}

export class DataContractError extends Schema.TaggedError<
  DataContractError,
  { readonly brand: unique symbol }
>()("DataContractError", {
  message: Schema.String,
}) {}

export class JmesPathError extends Schema.TaggedError<
  JmesPathError,
  { readonly brand: unique symbol }
>()("JmesPathError", {
  message: Schema.String,
}) {}

const escapeAscii = (raw: string): string =>
  raw.replace(
    /[^\x00-\x7f]/g,
    (ch) => `\\u${ch.charCodeAt(0).toString(16).padStart(4, "0")}`,
  );

/**
 * ASCII-escaped JSON with `", "` and `": "` separators preserving key insertion
 * order, used for deterministic `dataVersion` and `authoredDigest` hashes.
 */
export const asciiJsonString = (value: unknown): string =>
  escapeAscii(canonicalJsonString(value));

/** Source value revision digest: first 16 hex chars of SHA-256 over canonical JSON. */
export const valueRevision = (value: unknown): string =>
  sha256Hex(`${canonicalJsonString(value)}\n`).slice(0, 16);

const RAW_NUMBER = Symbol("RAW_NUMBER");
interface RawNumberToken {
  readonly [RAW_NUMBER]: string;
  readonly n: number;
}

const isRawNumber = (value: unknown): value is RawNumberToken =>
  typeof value === "object" && value !== null && RAW_NUMBER in value;

const canonicalJsonRaw = (value: unknown): string => {
  if (isRawNumber(value)) return value[RAW_NUMBER];
  if (Array.isArray(value)) {
    return `[${value.map(canonicalJsonRaw).join(", ")}]`;
  }
  if (Predicate.isObject(value)) {
    return `{${Object.entries(value)
      .map(([k, v]) => `${JSON.stringify(k)}: ${canonicalJsonRaw(v)}`)
      .join(", ")}}`;
  }
  return JSON.stringify(value);
};

const unwrapRawNumbers = (value: unknown): unknown => {
  if (isRawNumber(value)) return value.n;
  if (Array.isArray(value)) return value.map(unwrapRawNumbers);
  if (Predicate.isObject(value)) {
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(value)) out[k] = unwrapRawNumbers(v);
    return out;
  }
  return value;
};

const decodeDataSourcePublication = Schema.decodeUnknownEffect(DataSourceSchema);
const DATA_SOURCE_FORMAT = "leaf-data-source/16";

/**
 * Read one persisted data publication preserving its raw JSON number source
 * tokens (`12.0`, `4e-08`) when hashing `revision`, so revisions match
 * Python's `value_revision` bit-for-bit across float formatting differences.
 */
export const readDataPublication = Effect.fn("data.readDataPublication")(function* (
  logicalPath: string,
): Effect.fn.Return<
  | { readonly publication: DataSourcePublication; readonly revision: string }
  | undefined,
  RecordCorruptError | PlatformError.PlatformError,
  FileSystem.FileSystem | Path.Path
> {
  const fs = yield* FileSystem.FileSystem;
  const pathService = yield* Path.Path;
  const target = DATA_SOURCE_RECORD.file(logicalPath, pathService);
  const text = yield* fs
    .readFileString(target)
    .pipe(Effect.catchIf(isAbsentError, () => Effect.undefined));
  if (text === undefined) return undefined;

  const parsed = yield* Effect.try({
    try: (): unknown =>
      JSON.parse(
        text,
        (_key: string, value: unknown, context?: { readonly source?: string }) =>
          typeof value === "number" && context?.source !== undefined
            ? ({ [RAW_NUMBER]: context.source, n: value } satisfies RawNumberToken)
            : value,
      ),
    catch: (cause) =>
      new RecordCorruptError({
        path: target,
        message: `${target} is not a JSON record: ${cause instanceof Error ? cause.message : String(cause)}`,
        cause,
      }),
  });
  if (!Predicate.isObject(parsed) || Array.isArray(parsed)) return undefined;
  if (parsed["format"] !== DATA_SOURCE_FORMAT) return undefined;

  const rawValue = parsed["value"];
  const revision = sha256Hex(`${canonicalJsonRaw(rawValue)}\n`).slice(0, 16);
  const unwrapped = unwrapRawNumbers(parsed);
  const publication = yield* decodeDataSourcePublication(unwrapped).pipe(
    Effect.mapError(
      (cause) =>
        new RecordCorruptError({
          path: target,
          message: `${target} does not match ${DATA_SOURCE_FORMAT}: ${cause.message}`,
          cause,
        }),
    ),
  );
  return { publication, revision };
});

// ============================================================================
// Data contracts & JMESPath resource extraction
// ============================================================================

export const jmespathSearch = (
  expression: string,
  value: unknown,
): Result.Result<unknown, JmesPathError> =>
  Result.try({
    try: () => jmespathEval(value as JSONValue, expression),
    catch: (error) =>
      new JmesPathError({
        message: error instanceof Error ? error.message : String(error),
      }),
  });

const isValidResourceUrl = (url: string): boolean => {
  if (SERVED_MEDIA_RE.test(url)) return true;
  if (/\s/.test(url)) return false;
  const parsed = URL.parse(url);
  return (
    parsed !== null &&
    (parsed.protocol === "http:" || parsed.protocol === "https:") &&
    parsed.host.length > 0
  );
};

/**
 * Extract declared media URLs from a validated data payload via JMESPath.
 * Fails with `DataContractError` on bad syntax, non-string selections, or
 * invalid URLs.
 */
export const resourceUrls = (
  value: unknown,
  declaration: Pick<DataContractSpec, "resources">,
): Result.Result<ReadonlySet<string>, DataContractError> => {
  const urls = new Set<string>();
  const expressions = declaration.resources ?? [];
  for (const expression of expressions) {
    const selectedResult = jmespathSearch(expression, value);
    if (Result.isFailure(selectedResult)) {
      return Result.fail(
        new DataContractError({
          message: `resource expression ${formatQuoted(expression)}: ${selectedResult.failure.message}`,
        }),
      );
    }
    const selected = selectedResult.success;
    if (selected === null || selected === undefined) continue;
    const list = typeof selected === "string" ? [selected] : selected;
    if (!Array.isArray(list) || list.some((item) => typeof item !== "string")) {
      return Result.fail(
        new DataContractError({
          message: `resource expression ${formatQuoted(expression)} must select URL strings`,
        }),
      );
    }
    for (const url of list as ReadonlyArray<string>) {
      if (!isValidResourceUrl(url)) {
        return Result.fail(
          new DataContractError({
            message: `resource expression ${formatQuoted(expression)}: ${formatQuoted(url)} must be a canonical /media/ URL or an HTTP(S) URL`,
          }),
        );
      }
      urls.add(url);
    }
  }
  return Result.succeed(urls);
};

const formatJsonPath = (path: ReadonlyArray<SchemaPathSegment>): string => {
  let out = "$";
  for (const seg of path) {
    out += typeof seg === "number" ? `[${seg}]` : `.${seg}`;
  }
  return out;
};

/**
 * Validate one produced data value against its contract declaration in
 * `registry`: schema, `resources`, and `records` uniqueness.
 */
export const payloadError = (
  producer: string,
  contract: string,
  value: unknown,
  registry: ComposedRegistry,
): string | null => {
  const contracts = registry.$data.contracts;
  const declaration = Object.hasOwn(contracts, contract)
    ? contracts[contract]
    : undefined;
  if (declaration === undefined) {
    const declared = Object.keys(contracts).sort();
    return `${producer} uses undeclared contract ${formatQuoted(contract)}; available contracts are ${JSON.stringify(declared)}`;
  }

  const validation = Result.try({
    try: () => jsonValidator(declaration.schema as JsonSchema)(value),
    catch: (error) => error,
  });
  if (Result.isFailure(validation)) {
    if (validation.failure instanceof SchemaRecursionError) {
      return `${producer} contract ${formatQuoted(contract)} could not validate its value: a recursive reference did not terminate`;
    }
    throw validation.failure;
  }
  const validationError = validation.success;

  if (validationError !== null) {
    return `${producer} value is invalid for contract ${formatQuoted(contract)} at ${formatJsonPath(validationError.path)}: ${validationError.message}`;
  }

  const urls = resourceUrls(value, declaration);
  if (Result.isFailure(urls)) {
    return `${producer} contract ${formatQuoted(contract)}: ${urls.failure.message}`;
  }

  const records = declaration.records ?? undefined;
  if (records !== undefined && Predicate.isObject(value) && !Array.isArray(value)) {
    const itemsField = records.items;
    const keyField = records.key;
    const items = (value as Record<string, unknown>)[itemsField];
    if (items !== undefined && items !== null) {
      if (!Array.isArray(items)) {
        return `${producer} contract ${formatQuoted(contract)} record field ${formatQuoted(itemsField)} must be an array`;
      }
      const keys = new Set<string>();
      const duplicates = new Set<string>();
      for (let i = 0; i < items.length; i++) {
        const item = items[i];
        const key =
          Predicate.isObject(item) && !Array.isArray(item)
            ? (item as Record<string, unknown>)[keyField]
            : undefined;
        if (typeof key !== "string" || key.length === 0) {
          return `${producer} contract ${formatQuoted(contract)} record ${i} needs a non-empty string ${formatQuoted(keyField)}`;
        }
        if (keys.has(key)) duplicates.add(key);
        keys.add(key);
      }
      if (duplicates.size > 0) {
        return `${producer} contract ${formatQuoted(contract)} record keys must be unique; repeated ${JSON.stringify([...duplicates].sort())}`;
      }
    }
  }
  return null;
};

interface DataBindingSeat {
  readonly ordinal: number;
  readonly record: Pick<LfElementRecord, "tag" | "line" | "attrs">;
  readonly input: string;
  readonly spec: InputSpec;
  readonly source: string;
}

export function* dataBindings(
  lfElements: ReadonlyArray<Pick<LfElementRecord, "tag" | "line" | "attrs">>,
  registry: ComposedRegistry,
): Generator<DataBindingSeat> {
  for (let ordinal = 0; ordinal < lfElements.length; ordinal++) {
    const rec = lfElements[ordinal]!;
    const inputs = elementDeclaration(registry, rec.tag)?.inputs;
    if (inputs === undefined) continue;
    for (const [inputName, spec] of Object.entries(inputs)) {
      if (spec.source === undefined) continue;
      const source = rec.attrs[spec.source];
      if (source !== undefined && DATA_SOURCE_RE.test(source)) {
        yield { ordinal, record: rec, input: inputName, spec, source };
      }
    }
  }
}

export interface DataBindingConflictSeat {
  readonly contract: string;
  readonly document?: string;
  readonly tag: string;
  readonly widget?: string;
  readonly input: string;
  readonly line: number;
}

export interface DataBindingConflict {
  readonly source: string;
  readonly first: DataBindingConflictSeat;
  readonly then: DataBindingConflictSeat;
}

/**
 * Read concrete source -> contract bindings and intra-document contract
 * conflicts.
 */
export const declaredDataBindings = (
  lfElements: ReadonlyArray<Pick<LfElementRecord, "tag" | "line" | "attrs">>,
  registry: ComposedRegistry,
  document?: string,
): {
  readonly bindings: Map<string, string>;
  readonly conflicts: ReadonlyArray<DataBindingConflict>;
} => {
  const bindings = new Map<string, string>();
  const seats = new Map<string, DataBindingConflictSeat>();
  const conflicts: Array<DataBindingConflict> = [];
  const seenConflicts = new Set<string>();

  for (const { record: rec, input, spec, source } of dataBindings(
    lfElements,
    registry,
  )) {
    const contract = spec.contract;
    const seat: DataBindingConflictSeat = {
      contract,
      ...(document !== undefined ? { document } : {}),
      tag: rec.tag,
      ...(Object.hasOwn(rec.attrs, "id") ? { widget: rec.attrs["id"]! } : {}),
      input,
      line: rec.line,
    };
    const existing = bindings.get(source);
    if (existing !== undefined && existing !== contract) {
      const conflict: DataBindingConflict = {
        source,
        first: seats.get(source)!,
        then: seat,
      };
      const key = JSON.stringify(conflict);
      if (!seenConflicts.has(key)) {
        seenConflicts.add(key);
        conflicts.push(conflict);
      }
      continue;
    }
    bindings.set(source, contract);
    seats.set(source, seat);
  }
  return { bindings, conflicts };
};

export interface DataDocumentReading {
  readonly elements: ReadonlyArray<Pick<LfElementRecord, "tag" | "line" | "attrs">>;
  readonly document: string;
  readonly registry: ComposedRegistry;
}

/**
 * Merge data bindings across documents in order: intra-document conflicts are
 * collected independently, and later documents replace earlier bindings.
 */
export const mergeDataDocumentReadings = (
  documents: ReadonlyArray<DataDocumentReading>,
): {
  readonly bindings: Map<string, string>;
  readonly conflicts: ReadonlyArray<DataBindingConflict>;
} => {
  const bindings = new Map<string, string>();
  const conflicts: Array<DataBindingConflict> = [];
  for (const doc of documents) {
    const { bindings: found, conflicts: foundConflicts } = declaredDataBindings(
      doc.elements,
      doc.registry,
      doc.document,
    );
    conflicts.push(...foundConflicts);
    for (const [source, contract] of found) {
      bindings.set(source, contract);
    }
  }
  return { bindings, conflicts };
};

/**
 * Read one document and its sample children in precedence order (samples first,
 * parent last so the parent owns the producer when a sample reuses a source).
 */
export const dataDocumentReadings = (
  document: SourceDocument,
  label: string,
  registry: ComposedRegistry,
): Array<DataDocumentReading> => {
  const out: Array<DataDocumentReading> = [];
  for (const sample of document.samples) {
    out.push(
      ...dataDocumentReadings(
        sample.document,
        `${label} sample ${formatQuoted(sample.attrs["id"] ?? "<unnamed>")}`,
        registry,
      ),
    );
  }
  out.push({ elements: document.lfElements, document: label, registry });
  return out;
};

/** Data bindings from saved `index.html` under the candidate `registry`. */
export const authoredReadings = Effect.fn("data.authoredReadings")(function* (
  pageDir: string,
  registry: ComposedRegistry,
): Effect.fn.Return<
  ReadonlyArray<DataDocumentReading>,
  RefusedError | PlatformError.PlatformError,
  FileSystem.FileSystem | Path.Path
> {
  const fs = yield* FileSystem.FileSystem;
  const pathService = yield* Path.Path;
  const sourcePath = pathService.join(pageDir, "index.html");
  const raw = yield* fs
    .readFile(sourcePath)
    .pipe(Effect.catchIf(isAbsentError, () => Effect.undefined));
  if (raw === undefined) return [];
  const decoded = decodeUtf8Strict(raw);
  if (Result.isFailure(decoded)) {
    return yield* new RefusedError({
      reason: `${sourcePath} is not valid UTF-8`,
    });
  }
  return dataDocumentReadings(
    parseSourceDocument(decoded.success),
    "index.html",
    registry,
  );
});

export interface DataBindingInventoryEntry {
  readonly contract: string;
  readonly consumers: ReadonlyArray<{
    readonly widget: string | null;
    readonly input: string;
  }>;
}

export const dataBindingInventory = (
  lfElements: ReadonlyArray<Pick<LfElementRecord, "tag" | "line" | "attrs">>,
  registry: ComposedRegistry,
): Record<string, DataBindingInventoryEntry> => {
  const map = new Map<
    string,
    {
      contract: string;
      consumers: Array<{ readonly widget: string | null; readonly input: string }>;
    }
  >();
  for (const { record: rec, input, spec, source } of dataBindings(
    lfElements,
    registry,
  )) {
    const contract = spec.contract;
    let entry = map.get(source);
    if (entry === undefined) {
      entry = { contract, consumers: [] };
      map.set(source, entry);
    }
    if (entry.contract !== contract) continue;
    entry.consumers.push({
      widget: rec.attrs["id"] ?? null,
      input,
    });
  }
  const out: Record<string, DataBindingInventoryEntry> = {};
  for (const source of [...map.keys()].sort()) {
    out[source] = map.get(source)!;
  }
  return out;
};

// ============================================================================
// Page data reading & bound-file sources
// ============================================================================

export const sourceFilePath = (
  pageDir: string,
  source: string,
  pathService: Path.Path,
): string => pathService.join(pageDir, DATA_DIR, `${source}.json`);

export const judgeDataReading = <
  T extends {
    readonly contract: string;
    readonly revision: string;
    readonly value?: unknown;
    readonly error?: string;
  },
>(
  sourceName: string,
  reading: T,
  registry: ComposedRegistry,
): T => {
  if (!Object.hasOwn(reading, "value")) return reading;
  const err = payloadError(
    `source ${formatQuoted(sourceName)}`,
    reading.contract,
    reading.value,
    registry,
  );
  if (err === null) return reading;
  const { value: _v, ...rest } = reading;
  return { ...rest, error: err } as T;
};

/** The names of the sources `<pageDir>/data/` holds a value for. */
export const sourceNames = Effect.fn("data.sourceNames")(function* (
  pageDir: string,
): Effect.fn.Return<
  ReadonlyArray<string>,
  PlatformError.PlatformError,
  FileSystem.FileSystem | Path.Path
> {
  const pathService = yield* Path.Path;
  const paths = yield* DATA_SOURCE_RECORD.glob(pathService.join(pageDir, DATA_DIR));
  return paths.map((p) => pathService.parse(p).name).sort();
});

/** Source -> contract map for publications plus granted bound files. */
export const readContracts = Effect.fn("data.readContracts")(function* (
  pageDir: string,
): Effect.fn.Return<
  Map<string, string>,
  PlatformError.PlatformError,
  FileSystem.FileSystem | Path.Path
> {
  const pathService = yield* Path.Path;
  const names = yield* sourceNames(pageDir);
  const contracts = new Map<string, string>();
  for (const name of names) {
    const pub = yield* DATA_SOURCE_RECORD.read(
      sourceFilePath(pageDir, name, pathService),
    ).pipe(Effect.catchTag("RecordCorruptError", () => Effect.undefined));
    if (pub !== undefined) contracts.set(name, pub.contract);
  }
  const bound = yield* boundPaths(pageDir);
  for (const binding of bound.keys()) {
    contracts.set(binding, FILE_CONTRACT);
  }
  return contracts;
});

export const readSource = Effect.fn("data.readSource")(function* (
  pageDir: string,
  source: string,
  registry: ComposedRegistry,
): Effect.fn.Return<
  DataSourceEntry | null,
  PlatformError.PlatformError,
  FileSystem.FileSystem | Path.Path
> {
  const pathService = yield* Path.Path;
  const loaded = yield* readDataPublication(
    sourceFilePath(pageDir, source, pathService),
  ).pipe(Effect.catchTag("RecordCorruptError", () => Effect.undefined));
  if (loaded === undefined) return null;
  const { publication: pub, revision } = loaded;
  const reading: DataSourceEntry = {
    contract: pub.contract,
    revision,
    run: pub.run,
    updated: pub.updated,
    value: pub.value,
  };
  return judgeDataReading(source, reading, registry);
});

const fileStampKey = (
  filePath: string,
  label: string,
  stamp: ReadonlyArray<bigint | string>,
): string => {
  const fmtStamp =
    stamp.length === 1
      ? `(${typeof stamp[0] === "string" ? formatQuoted(stamp[0]) : stamp[0]!.toString()},)`
      : `(${stamp.map((x) => (typeof x === "string" ? formatQuoted(x) : x.toString())).join(", ")})`;
  return `(${formatQuoted(filePath)}, ${formatQuoted(label)}, ${fmtStamp})`;
};

const readFileAsSource = Effect.fnUntraced(function* (
  pageDir: string,
  binding: string,
  filePath: string,
  label: string,
  nowIso: string,
): Effect.fn.Return<DataSourceEntry, never, FileSystem.FileSystem | Path.Path> {
  const read = yield* Effect.result(readBound(pageDir, filePath, label));
  if (Result.isFailure(read)) {
    const errText = read.failure.message;
    return {
      contract: FILE_CONTRACT,
      revision: valueRevision(errText),
      run: sha256Hex(fileStampKey(filePath, label, [errText])).slice(0, 16),
      updated: nowIso,
      error: errText,
    };
  }
  const value = {
    key: binding,
    name: label,
    text: read.success.snapshot.text,
    revision: read.success.snapshot.revision,
  };
  const { ino, mtimeMs, mtimeNs, ctimeNs, size } = read.success.stat;
  return {
    contract: FILE_CONTRACT,
    revision: valueRevision(value),
    run: sha256Hex(fileStampKey(filePath, label, [ino, mtimeNs, ctimeNs, size])).slice(
      0,
      16,
    ),
    updated: formatLocalIsoFromMs(mtimeMs),
    value,
  };
});

const fileSources = Effect.fn("data.fileSources")(function* (
  pageDir: string,
): Effect.fn.Return<
  Map<string, DataSourceEntry>,
  PlatformError.PlatformError,
  FileSystem.FileSystem | Path.Path
> {
  const paths = yield* boundPaths(pageDir);
  const out = new Map<string, DataSourceEntry>();
  if (paths.size === 0) return out;
  const shown = labels(paths);
  const now = yield* localNowIso;
  for (const [binding, filePath] of paths) {
    out.set(
      binding,
      yield* readFileAsSource(pageDir, binding, filePath, shown.get(binding)!, now),
    );
  }
  return out;
});

/** Read one source (bound file overriding publication). */
export const sourceReading = Effect.fn("data.sourceReading")(function* (
  pageDir: string,
  source: string,
  registry: ComposedRegistry,
): Effect.fn.Return<
  DataSourceEntry | null,
  PlatformError.PlatformError,
  FileSystem.FileSystem | Path.Path
> {
  const paths = yield* boundPaths(pageDir);
  const boundPath = paths.get(source);
  if (boundPath !== undefined) {
    const shown = labels(paths);
    const now = yield* localNowIso;
    const entry = yield* readFileAsSource(
      pageDir,
      source,
      boundPath,
      shown.get(source)!,
      now,
    );
    return judgeDataReading(source, entry, registry);
  }
  return yield* readSource(pageDir, source, registry);
});

/** The reading of each source that `element`'s widget binds and draws, by source. */
export const drawnReadings = Effect.fn("data.drawnReadings")(function* (
  pageDir: string,
  element: LfElementRecord,
  registry: ComposedRegistry,
) {
  const drawn = new Map<string, DataSourceEntry>();
  for (const { source } of dataBindings([element], registry)) {
    const reading = yield* sourceReading(pageDir, source, registry);
    if (reading !== null && reading.error === undefined) drawn.set(source, reading);
  }
  return drawn;
});

/**
 * Digest of all current sources' contracts, revisions, runs, error presence,
 * and validity used to key `render-reading@57` and `drawn-visuals@74` caches.
 * Valid sources hash `null` in the error slot (matching Python's `None`);
 * errored sources hash `"error"` rather than runtime-specific prose.
 */
export const dataVersion = (
  sources: Readonly<Record<string, DataSourceEntry>>,
): string => {
  const summary: Record<string, ReadonlyArray<unknown>> = {};
  for (const [source, reading] of Object.entries(sources)) {
    summary[source] = [
      reading.contract,
      reading.revision ?? null,
      reading.run ?? null,
      reading.error !== undefined ? "error" : null,
      Object.hasOwn(reading, "value"),
    ];
  }
  return sha256Hex(asciiJsonString(summary)).slice(0, 16);
};

/** Read and judge all publications + bound files once per call. */
export const readData = Effect.fn("data.readData")(function* (
  pageDir: string,
  registry: ComposedRegistry | null,
): Effect.fn.Return<
  StoredData,
  PlatformError.PlatformError,
  FileSystem.FileSystem | Path.Path
> {
  if (registry === null) {
    return { version: dataVersion({}), sources: {} };
  }
  const names = yield* sourceNames(pageDir);
  const sources: Record<string, DataSourceEntry> = {};
  for (const name of names) {
    const entry = yield* readSource(pageDir, name, registry);
    if (entry !== null) sources[name] = entry;
  }
  const files = yield* fileSources(pageDir);
  for (const [binding, entry] of files) {
    sources[binding] = judgeDataReading(binding, entry, registry);
  }
  return { version: dataVersion(sources), sources };
});

export const dataErrors = (stored: StoredData): ReadonlyArray<string> => {
  const errors: Array<string> = [];
  for (const reading of Object.values(stored.sources)) {
    if (reading.error !== undefined) errors.push(reading.error);
  }
  return errors;
};

/** Turn a `DataContractError` into a `RefusedError`. */
export const dataRefused = (err: DataContractError): RefusedError =>
  new RefusedError({ reason: err.message });

/** Subset of `stored` keeping only the sources named in `names` (`data.data_of`). */
export const dataOf = (stored: StoredData, names: ReadonlySet<string>): StoredData => {
  const sources: Record<string, DataSourceEntry> = {};
  for (const [name, entry] of Object.entries(stored.sources)) {
    if (names.has(name)) sources[name] = entry;
  }
  return { version: dataVersion(sources), sources };
};

/**
 * Write raw data publications under `<pageDir>/data/` (`data.write_data`), used
 * when initializing a live sample child directory from its parent's snapshot.
 */
export const writeData = Effect.fn("data.writeData")(function* (
  pageDir: string,
  sources: Readonly<Record<string, DataSourcePublication>>,
): Effect.fn.Return<
  void,
  PlatformError.PlatformError,
  FileSystem.FileSystem | Path.Path
> {
  const entries = Object.entries(sources);
  if (entries.length === 0) return;
  const fs = yield* FileSystem.FileSystem;
  const pathService = yield* Path.Path;
  const dataDir = pathService.join(pageDir, DATA_DIR);
  yield* fs.makeDirectory(dataDir, { recursive: true });
  for (const [name, pub] of entries) {
    yield* DATA_SOURCE_RECORD.write(sourceFilePath(pageDir, name, pathService), {
      contract: pub.contract,
      run: pub.run,
      updated: pub.updated,
      value: pub.value,
    });
  }
});
