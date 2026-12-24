/**
 * A page's data bindings across its history (replaced revisions, agent-authored
 * message markup, live revision, and saved source) plus transactional `data set`
 * and `data clear` operations.
 */
import { Effect, FileSystem, Path, type PlatformError, Predicate } from "effect";
import type { FileLock, FileLockError, LockTimeoutError } from "../platform/file-lock";
import { RefusedError, formatQuoted, localNowIso } from "../platform/refusals";
import { randomHex } from "../platform/util";
import {
  DATA_SOURCE_RE,
  DATA_SOURCE_RECORD,
  DataContractError,
  type DataDocumentReading,
  authoredReadings,
  dataBindingInventory,
  dataDocumentReadings,
  mergeDataDocumentReadings,
  payloadError,
  readSource,
  sourceFilePath,
  writeData,
} from "../source/data";
import { boundPaths } from "../source/file-bindings";
import type { SourceDocument } from "../source/html";
import { readPageCandidate } from "../source/layer";
import type { ComposedRegistry } from "../source/registry";
import { RevisionCache, latestRevision, loadRevision } from "../source/revisions";
import { isAbsentError } from "../storage/files";
import type { EventRecord } from "./events";
import { type CheckFinding, conflictToCheckFinding } from "./findings";
import { replacedBindings } from "./projection";
import { threadStructure } from "./threads";
import { withPageTransaction } from "./transaction";

export interface PageDataBindingConsumer {
  readonly widget: string | null;
  readonly input: string;
  readonly document: string;
}

export interface PageDataBindingInventoryEntry {
  readonly contract: string;
  readonly consumers: ReadonlyArray<PageDataBindingConsumer>;
}

export interface PageBindingsResult {
  readonly bindings: Map<string, string>;
  readonly conflicts: ReadonlyArray<CheckFinding>;
}

export interface PreloadedActiveDocument {
  readonly revision: number;
  readonly document: SourceDocument;
  readonly registry: ComposedRegistry;
}

/**
 * Read each data consumer the page holds now with its captured registry: each
 * message's markup under the registry of the revision its wording was admitted
 * with, then the live revision's document.
 */
const pageDataDocumentReadings = Effect.fn("pageData.pageDataDocumentReadings")(
  function* (
    pageDir: string,
    events: ReadonlyArray<EventRecord>,
    registry: ComposedRegistry,
    activeLoaded?: PreloadedActiveDocument | null,
  ): Effect.fn.Return<
    ReadonlyArray<DataDocumentReading>,
    RefusedError | PlatformError.PlatformError,
    FileSystem.FileSystem | Path.Path | RevisionCache
  > {
    const newest = latestRevision(events);
    const documents: Array<DataDocumentReading> = [];
    const structure = threadStructure(events);
    const loadedCache = new Map<
      number,
      { readonly document: SourceDocument; readonly registry: ComposedRegistry }
    >();
    if (activeLoaded !== undefined && activeLoaded !== null) {
      loadedCache.set(activeLoaded.revision, {
        document: activeLoaded.document,
        registry: activeLoaded.registry,
      });
    }

    const getRevision = Effect.fnUntraced(function* (rev: number) {
      const cached = loadedCache.get(rev);
      if (cached !== undefined) return cached;
      const loaded = yield* loadRevision(pageDir, rev, events);
      const entry = {
        document: loaded.reading.document,
        registry: loaded.reading.registry,
      };
      loadedCache.set(rev, entry);
      return entry;
    });

    for (const [message, fragment] of structure.fragments) {
      const rev = structure.wordedBy.get(message)?.revision ?? newest;
      const selectedRegistry =
        rev === null ? registry : (yield* getRevision(rev)).registry;
      documents.push(
        ...dataDocumentReadings(
          fragment,
          `event '${message}' markup`,
          selectedRegistry,
        ),
      );
    }

    if (newest !== null) {
      const live = yield* getRevision(newest);
      documents.push(
        ...dataDocumentReadings(live.document, `revision r${newest}`, live.registry),
      );
    }
    return documents;
  },
);

/** Source -> contract across replaced revisions and `documents` in order. */
const pageBindings = (
  events: ReadonlyArray<EventRecord>,
  documents: ReadonlyArray<DataDocumentReading>,
): PageBindingsResult => {
  const { bindings: merged, conflicts } = mergeDataDocumentReadings(documents);
  const bindings = new Map<string, string>(replacedBindings(events));
  for (const [source, contract] of merged) {
    bindings.set(source, contract);
  }
  return { bindings, conflicts: conflicts.map(conflictToCheckFinding) };
};

/**
 * Current producer bindings and their consumers across messages and the live
 * revision.
 */
export const pageDataBindingInventory = Effect.fn("pageData.pageDataBindingInventory")(
  function* (
    pageDir: string,
    registry: ComposedRegistry,
    events: ReadonlyArray<EventRecord>,
    activeLoaded?: PreloadedActiveDocument | null,
  ): Effect.fn.Return<
    Readonly<Record<string, PageDataBindingInventoryEntry>>,
    DataContractError | RefusedError | PlatformError.PlatformError,
    FileSystem.FileSystem | Path.Path | RevisionCache
  > {
    const documents = yield* pageDataDocumentReadings(
      pageDir,
      events,
      registry,
      activeLoaded,
    );
    const { bindings, conflicts } = pageBindings(events, documents);
    if (conflicts.length > 0) {
      return yield* new DataContractError({
        message:
          "conflicting data bindings: " + conflicts.map((e) => e.text).join("; "),
      });
    }
    const inventory = new Map<
      string,
      { contract: string; consumers: Array<PageDataBindingConsumer> }
    >();
    for (const [source, contract] of bindings) {
      inventory.set(source, { contract, consumers: [] });
    }
    for (const doc of documents) {
      const docInv = dataBindingInventory(doc.elements, doc.registry);
      for (const [source, binding] of Object.entries(docInv)) {
        if (binding.contract !== bindings.get(source)) continue;
        const target = inventory.get(source)!;
        for (const consumer of binding.consumers) {
          target.consumers.push({ ...consumer, document: doc.document });
        }
      }
    }
    const sorted: Record<string, PageDataBindingInventoryEntry> = {};
    for (const source of [...inventory.keys()].sort()) {
      sorted[source] = inventory.get(source)!;
    }
    return sorted;
  },
);

/** Latest source bindings across history, with saved `index.html` taking precedence. */
const workingDataBindings = Effect.fn("pageData.workingDataBindings")(function* (
  pageDir: string,
  registry: ComposedRegistry,
  events: ReadonlyArray<EventRecord>,
): Effect.fn.Return<
  PageBindingsResult,
  RefusedError | PlatformError.PlatformError,
  FileSystem.FileSystem | Path.Path | RevisionCache
> {
  const history = yield* pageDataDocumentReadings(pageDir, events, registry);
  const authored = yield* authoredReadings(pageDir, registry);
  return pageBindings(events, [...history, ...authored]);
});

const requirePublishableSource = Effect.fnUntraced(function* (
  pageDir: string,
  source: string,
): Effect.fn.Return<
  void,
  RefusedError | PlatformError.PlatformError,
  FileSystem.FileSystem | Path.Path
> {
  if (!DATA_SOURCE_RE.test(source)) {
    return yield* new RefusedError({
      reason: `invalid source name ${formatQuoted(source)}`,
    });
  }
  const bound = yield* boundPaths(pageDir);
  if (bound.has(source)) {
    return yield* new RefusedError({
      reason: `source ${formatQuoted(source)} is a bound file; write the file itself, and the page shows each write`,
    });
  }
});

const containsNonFiniteNumber = (value: unknown): boolean => {
  if (typeof value === "number") return !Number.isFinite(value);
  if (Array.isArray(value)) return value.some(containsNonFiniteNumber);
  if (Predicate.isObject(value)) {
    return Object.values(value).some(containsNonFiniteNumber);
  }
  return false;
};

const normalizeJsonValue = (
  source: string,
  value: unknown,
): Effect.Effect<unknown, RefusedError> =>
  Effect.suspend(() => {
    if (containsNonFiniteNumber(value)) {
      return Effect.fail(
        new RefusedError({
          reason: `source ${formatQuoted(source)} value is not JSON: non-finite number`,
        }),
      );
    }
    try {
      const serialized = JSON.stringify(value);
      if (serialized === undefined) {
        return Effect.fail(
          new RefusedError({
            reason: `source ${formatQuoted(source)} value is not JSON`,
          }),
        );
      }
      return Effect.succeed<unknown>(JSON.parse(serialized));
    } catch (error) {
      const detail = error instanceof Error ? error.message : String(error);
      return Effect.fail(
        new RefusedError({
          reason: `source ${formatQuoted(source)} value is not JSON: ${detail}`,
        }),
      );
    }
  });

interface DataSetResult {
  readonly source: string;
  readonly contract: string;
  readonly revision: string;
  readonly run: string;
  readonly updated: string;
}

interface DataClearResult {
  readonly source: string;
  readonly cleared: boolean;
}

/**
 * Validate and atomically replace one data source's complete value, returning
 * the written source's reading metadata without echoing back `value`.
 */
export const cmdDataSet = Effect.fn("pageData.cmdDataSet")(function* (
  pageDir: string,
  source: string,
  rawValue: unknown,
  options?: { readonly contract?: string | undefined },
): Effect.fn.Return<
  DataSetResult,
  RefusedError | LockTimeoutError | FileLockError | PlatformError.PlatformError,
  FileSystem.FileSystem | Path.Path | FileLock | RevisionCache
> {
  const value = yield* normalizeJsonValue(source, rawValue);
  const requestedContract = options?.contract;

  return yield* withPageTransaction(pageDir, {}, (tx) =>
    Effect.gen(function* () {
      yield* requirePublishableSource(tx.pageDir, source);
      const candidate = yield* readPageCandidate(tx.pageDir);
      if (candidate === null) {
        return yield* new RefusedError({
          reason: `no layer.json in ${tx.pageDir}; run \`leaf page init\` first`,
        });
      }
      const registry = candidate.registry;
      const { bindings, conflicts } = yield* workingDataBindings(
        tx.pageDir,
        registry,
        tx.events,
      );
      if (conflicts.length > 0) {
        return yield* new RefusedError({
          reason:
            "conflicting data bindings: " + conflicts.map((e) => e.text).join("; "),
        });
      }

      const bound = bindings.get(source);
      if (
        bound !== undefined &&
        requestedContract !== undefined &&
        requestedContract !== bound
      ) {
        return yield* new RefusedError({
          reason: `source ${formatQuoted(source)} is already bound to contract ${formatQuoted(bound)}, not ${formatQuoted(requestedContract)}`,
        });
      }
      const selected = bound ?? requestedContract;
      if (selected === undefined) {
        const declared = Object.keys(registry.$data.contracts).sort();
        const boundNames = [...bindings.keys()].sort();
        const choices: Array<string> = [];
        if (boundNames.length > 0) {
          choices.push(`choose one of ${JSON.stringify(boundNames)}`);
        }
        if (declared.length > 0) {
          choices.push(`pass --contract with one of ${JSON.stringify(declared)}`);
        }
        const suffix = choices.length > 0 ? `; ${choices.join(" or ")}` : "";
        return yield* new RefusedError({
          reason: `source ${formatQuoted(source)} is not bound by the saved source, a revision, or a thread widget${suffix}`,
        });
      }

      const validationErr = payloadError(
        `source ${formatQuoted(source)}`,
        selected,
        value,
        registry,
      );
      if (validationErr !== null) {
        return yield* new RefusedError({ reason: validationErr });
      }

      const now = yield* localNowIso;
      yield* writeData(tx.pageDir, {
        [source]: {
          contract: selected,
          run: randomHex(16),
          updated: now,
          value,
        },
      });
      const reading = yield* readSource(tx.pageDir, source, registry);
      if (reading === null) {
        return yield* new RefusedError({
          reason: `failed to read back published source ${formatQuoted(source)}`,
        });
      }
      return {
        source,
        contract: reading.contract,
        revision: reading.revision,
        run: reading.run,
        updated: reading.updated,
      };
    }),
  );
});

/** Remove one data source's persisted publication (value and contract). */
export const cmdDataClear = Effect.fn("pageData.cmdDataClear")(function* (
  pageDir: string,
  source: string,
): Effect.fn.Return<
  DataClearResult,
  RefusedError | LockTimeoutError | FileLockError | PlatformError.PlatformError,
  FileSystem.FileSystem | Path.Path | FileLock
> {
  const fs = yield* FileSystem.FileSystem;
  const pathService = yield* Path.Path;
  return yield* withPageTransaction(pageDir, {}, (tx) =>
    Effect.gen(function* () {
      yield* requirePublishableSource(tx.pageDir, source);
      const target = DATA_SOURCE_RECORD.file(
        sourceFilePath(tx.pageDir, source, pathService),
        pathService,
      );
      const cleared = yield* fs.remove(target).pipe(
        Effect.as(true),
        Effect.catchIf(isAbsentError, () => Effect.succeed(false)),
      );
      return { source, cleared };
    }),
  );
});
