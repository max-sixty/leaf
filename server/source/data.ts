/**
 * Page-bound external data publications, data contracts, JMESPath resource
 * extraction, bound-file sources, and `dataVersion`.
 *
 * Pure per-call readings with zero process-global caches.
 */
import { type JSONValue, search as jmespathEval } from "@jmespath-community/jmespath";
import {
  DateTime,
  Effect,
  FileSystem,
  Path,
  type PlatformError,
  Predicate,
  Result,
  Schema,
} from "effect";
import { RefusedError, formatLocalIsoFromMs, formatQuoted } from "../platform/refusals";
import { DATA_DIR, isAbsentError } from "../storage/files";
import { canonicalJsonString, defineRecord } from "../storage/records";
import { sha256Hex } from "../storage/state-home";
import { FILE_CONTRACT, boundPaths, labels, readBound } from "./file-bindings";
import type { LfElementRecord, SourceDocument } from "./html";
import { DATA_SOURCE_NAME, type RegistryObject } from "./registry";
import {
  type JsonSchema,
  type SchemaPathSegment,
  SchemaRecursionError,
  jsonValidator,
} from "./schema";
import { SERVED_MEDIA_RE } from "./urls";

const DATA_SOURCE_RE = new RegExp(`^${DATA_SOURCE_NAME}$`);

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

export interface DataSourceEntry {
  readonly contract: string;
  readonly revision: string;
  readonly run: string;
  readonly updated: string;
  readonly value?: unknown;
  readonly error?: string;
}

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
  declaration: Readonly<Record<string, unknown>>,
): Result.Result<ReadonlySet<string>, DataContractError> => {
  const urls = new Set<string>();
  const expressions = Array.isArray(declaration["resources"])
    ? (declaration["resources"] as ReadonlyArray<string>)
    : [];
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
  registry: RegistryObject,
): string | null => {
  const dataSection = Predicate.isObject(registry["$data"])
    ? (registry["$data"] as Readonly<Record<string, unknown>>)
    : undefined;
  const contracts = Predicate.isObject(dataSection?.["contracts"])
    ? (dataSection!["contracts"] as Readonly<Record<string, unknown>>)
    : {};
  const declaration = Object.hasOwn(contracts, contract)
    ? contracts[contract]
    : undefined;
  if (!Predicate.isObject(declaration)) {
    const declared = Object.keys(contracts).sort();
    return `${producer} uses undeclared contract ${formatQuoted(contract)}; available contracts are ${JSON.stringify(declared)}`;
  }

  const validation = Result.try({
    try: () => jsonValidator(declaration["schema"] as JsonSchema)(value),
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

  const records = Predicate.isObject(declaration["records"])
    ? (declaration["records"] as Readonly<Record<string, unknown>>)
    : undefined;
  if (records !== undefined && Predicate.isObject(value) && !Array.isArray(value)) {
    const itemsField = String(records["items"]);
    const keyField = String(records["key"]);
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
  readonly spec: Readonly<Record<string, unknown>>;
  readonly source: string;
}

function* dataBindings(
  lfElements: ReadonlyArray<Pick<LfElementRecord, "tag" | "line" | "attrs">>,
  registry: RegistryObject,
): Generator<DataBindingSeat> {
  for (let ordinal = 0; ordinal < lfElements.length; ordinal++) {
    const rec = lfElements[ordinal]!;
    const entry = Object.hasOwn(registry, rec.tag) ? registry[rec.tag] : undefined;
    if (!Predicate.isObject(entry) || !Predicate.isObject(entry["inputs"])) {
      continue;
    }
    for (const [inputName, rawSpec] of Object.entries(
      entry["inputs"] as Readonly<Record<string, unknown>>,
    )) {
      if (!Predicate.isObject(rawSpec)) continue;
      const sourceAttr = rawSpec["source"];
      if (!Predicate.isString(sourceAttr)) continue;
      const source = rec.attrs[sourceAttr];
      if (source !== undefined && DATA_SOURCE_RE.test(source)) {
        yield { ordinal, record: rec, input: inputName, spec: rawSpec, source };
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
  registry: RegistryObject,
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
    const contract = String(spec["contract"]);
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
  readonly registry: RegistryObject;
}

export const mergeDataDocumentReadings = (
  documents: ReadonlyArray<DataDocumentReading>,
): {
  readonly bindings: Map<string, string>;
  readonly conflicts: ReadonlyArray<DataBindingConflict>;
} => {
  const bindings = new Map<string, string>();
  const seats = new Map<string, DataBindingConflictSeat>();
  const conflicts: Array<DataBindingConflict> = [];
  const seenConflicts = new Set<string>();

  for (const doc of documents) {
    const { conflicts: docConflicts } = declaredDataBindings(
      doc.elements,
      doc.registry,
      doc.document,
    );
    for (const c of docConflicts) {
      const key = JSON.stringify(c);
      if (!seenConflicts.has(key)) {
        seenConflicts.add(key);
        conflicts.push(c);
      }
    }
    for (const { record: rec, input, spec, source } of dataBindings(
      doc.elements,
      doc.registry,
    )) {
      const contract = String(spec["contract"]);
      const seat: DataBindingConflictSeat = {
        contract,
        document: doc.document,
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
  }
  return { bindings, conflicts };
};

export const dataDocumentReadings = (
  document: SourceDocument,
  label: string,
  registry: RegistryObject,
): Array<DataDocumentReading> => {
  const out: Array<DataDocumentReading> = [
    { elements: document.lfElements, document: label, registry },
  ];
  for (const sample of document.samples) {
    out.push(
      ...dataDocumentReadings(
        sample.document,
        `${label} sample ${formatQuoted(sample.attrs["id"] ?? "<unnamed>")}`,
        registry,
      ),
    );
  }
  return out;
};

export interface DataBindingInventoryEntry {
  readonly contract: string;
  readonly consumers: ReadonlyArray<{
    readonly widget: string | null;
    readonly input: string;
  }>;
}

export const dataBindingInventory = (
  lfElements: ReadonlyArray<Pick<LfElementRecord, "tag" | "line" | "attrs">>,
  registry: RegistryObject,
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
    const contract = String(spec["contract"]);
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
  registry: RegistryObject,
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

const sourceNames = Effect.fn("data.sourceNames")(function* (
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

const readSource = Effect.fn("data.readSource")(function* (
  pageDir: string,
  source: string,
  registry: RegistryObject,
): Effect.fn.Return<
  DataSourceEntry | null,
  PlatformError.PlatformError,
  FileSystem.FileSystem | Path.Path
> {
  const pathService = yield* Path.Path;
  const pub = yield* DATA_SOURCE_RECORD.read(
    sourceFilePath(pageDir, source, pathService),
  ).pipe(Effect.catchTag("RecordCorruptError", () => Effect.undefined));
  if (pub === undefined) return null;
  const reading: DataSourceEntry = {
    contract: pub.contract,
    revision: valueRevision(pub.value),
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
  const now = yield* DateTime.now.pipe(Effect.map(DateTime.formatIso));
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
  registry: RegistryObject,
): Effect.fn.Return<
  DataSourceEntry | null,
  PlatformError.PlatformError,
  FileSystem.FileSystem | Path.Path
> {
  const paths = yield* boundPaths(pageDir);
  const boundPath = paths.get(source);
  if (boundPath !== undefined) {
    const shown = labels(paths);
    const now = yield* DateTime.now.pipe(Effect.map(DateTime.formatIso));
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

/**
 * Digest of all current sources' contracts, revisions, runs, errors, and
 * validity used to key `render-reading@57` and `drawn-visuals@74` caches.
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
      reading.error ?? null,
      Object.hasOwn(reading, "value"),
    ];
  }
  return sha256Hex(asciiJsonString(summary)).slice(0, 16);
};

/** Read and judge all publications + bound files once per call. */
export const readData = Effect.fn("data.readData")(function* (
  pageDir: string,
  registry: RegistryObject | null,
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

/** Write one or more data publications atomically. */
export const writeData = Effect.fn("data.writeData")(function* (
  pageDir: string,
  publications: Readonly<Record<string, DataSourcePublication>>,
): Effect.fn.Return<
  void,
  PlatformError.PlatformError,
  FileSystem.FileSystem | Path.Path
> {
  const fs = yield* FileSystem.FileSystem;
  const pathService = yield* Path.Path;
  const dir = pathService.join(pageDir, DATA_DIR);
  yield* fs
    .makeDirectory(dir, { recursive: true })
    .pipe(Effect.catchIf(isAbsentError, () => Effect.void));
  for (const [source, pub] of Object.entries(publications)) {
    yield* DATA_SOURCE_RECORD.write(sourceFilePath(pageDir, source, pathService), pub);
  }
});

/** Turn a `DataContractError` into a `RefusedError`. */
export const dataRefused = (err: DataContractError): RefusedError =>
  new RefusedError({ reason: err.message });
