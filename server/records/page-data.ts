/**
 * A page's data bindings across its history (replaced revisions, agent-authored
 * message markup, live revision, and saved source) plus transactional `data set`
 * and `data clear` operations.
 */
import { Effect, FileSystem, Option, Path, type PlatformError } from "effect";
import type { FileLock, FileLockError, LockTimeoutError } from "../platform/file-lock";
import { RefusedError, formatQuoted, localNowIso } from "../platform/refusals";
import { parseRfc3339Micros } from "../platform/rfc3339";
import { randomHex } from "../platform/util";
import {
  DATA_SOURCE_RECORD,
  DataContractError,
  type DataDocumentReading,
  type DataSourcePublication,
  type StoredData,
  authoredReadings,
  dataBindings,
  dataDocumentReadings,
  dataOf,
  mergeDataDocumentReadings,
  payloadError,
  readData,
  sourceFilePath,
  sourceReading,
  writeData,
} from "../source/data";
import { boundPaths } from "../source/file-bindings";
import type { SourceDocument } from "../source/html";
import { requirePageCandidate } from "../source/layer";
import {
  type ComposedRegistry,
  HTML_NAME_RE,
  kindsDeclaring,
} from "../source/registry";
import { RevisionCache, latestRevision, loadRevision } from "../source/revisions";
import {
  DATA_DIR,
  EARLIER_DATA_DIR,
  atomicReplaceFiles,
  isAbsentError,
} from "../storage/files";
import type { EventRecord, PageLog } from "./events";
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
 * Read the page's data filtered to sources bound by its revisions or messages,
 * excluding unbound file grants or unactivated candidate sources.
 */
export const boundData = Effect.fn("pageData.boundData")(function* (
  pageDir: string,
  registry: ComposedRegistry,
  events: ReadonlyArray<EventRecord>,
): Effect.fn.Return<
  StoredData,
  RefusedError | PlatformError.PlatformError,
  FileSystem.FileSystem | Path.Path | RevisionCache
> {
  const documents = yield* pageDataDocumentReadings(pageDir, events, registry);
  const { bindings } = pageBindings(events, documents);
  const all = yield* readData(pageDir, registry);
  return dataOf(all, new Set(bindings.keys()));
});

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
      for (const { record, input, spec, source } of dataBindings(
        doc.elements,
        doc.registry,
      )) {
        const target = inventory.get(source)!;
        if (spec.contract !== target.contract) continue;
        const widget = record.attrs["id"] ?? null;
        target.consumers.push({ widget, input, document: doc.document });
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
export const workingDataBindings = Effect.fn("pageData.workingDataBindings")(function* (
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
  if (!HTML_NAME_RE.test(source)) {
    return yield* new RefusedError({
      reason: `invalid source name ${formatQuoted(source)}: a name is a lowercase letter, then lowercase letters, digits or -`,
    });
  }
  const bound = yield* boundPaths(pageDir);
  if (bound.has(source)) {
    return yield* new RefusedError({
      reason: `source ${formatQuoted(source)} is a bound file; write the file itself, and the page shows each write`,
    });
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

// What the browser sends of the user with nothing done by them, such as what they read.
const BOOKKEEPING = kindsDeclaring("bookkeeping");

// A moment a later reading may ask for the page's values at: an act of the user's, the
// end of a visit, or a version's stamp.
const isMoment = ({ author, kind }: EventRecord) =>
  kind === "seen" ||
  kind === "version" ||
  (author === "user" && !BOOKKEEPING.has(kind));

const microsOf = (ts: string) => Option.getOrElse(parseRfc3339Micros(ts), () => 0n);

/** Each data source's value as the log's event `at` was written, by source: what the page
 *  showed then. `at` is a moment `keepStanding` keeps values for (`isMoment`). A source
 *  first set later isn't there, and neither is a bound file, whose earlier words Leaf
 *  doesn't hold. */
export const valuesAt = Effect.fn("pageData.valuesAt")(function* (
  pageDir: string,
  at: Pick<EventRecord, "seq" | "ts">,
) {
  const fs = yield* FileSystem.FileSystem;
  const pathService = yield* Path.Path;
  const names = (dir: string) =>
    fs
      .readDirectory(pathService.join(pageDir, dir))
      .pipe(Effect.catchIf(isAbsentError, () => Effect.succeed([] as string[])));
  const kept = new Map<string, number>();
  for (const name of yield* names(EARLIER_DATA_DIR)) {
    const [, source, seq] = /^(.+)@(\d+)\.json\.gz$/.exec(name) ?? [];
    if (!source || Number(seq) < at.seq) continue;
    kept.set(source, Math.min(Number(seq), kept.get(source) ?? Infinity));
  }
  const sources = new Set(kept.keys());
  for (const name of yield* names(DATA_DIR))
    if (name.endsWith(".json")) sources.add(name.slice(0, -".json".length));
  const then = microsOf(at.ts);
  const values: Record<string, unknown> = {};
  for (const source of sources) {
    const seq = kept.get(source);
    const held =
      seq === undefined
        ? yield* DATA_SOURCE_RECORD.read(sourceFilePath(pageDir, source, pathService))
        : (JSON.parse(
            new TextDecoder().decode(
              Bun.gunzipSync(
                (yield* fs.readFile(
                  pathService.join(
                    pageDir,
                    EARLIER_DATA_DIR,
                    `${source}@${seq}.json.gz`,
                  ),
                )) as Uint8Array<ArrayBuffer>,
              ),
            ),
          ) as DataSourcePublication);
    if (held && microsOf(held.updated) <= then) values[source] = held.value;
  }
  return values;
});

/**
 * Keep the value `source` holds, which is about to go, where the page stood at a moment
 * (`isMoment`) with it, so that a later reader can see what the page showed then
 * (`../storage/page-storage.md`, `earlier-data/`).
 */
const keepStanding = Effect.fnUntraced(function* (
  { pageDir, events }: PageLog & { readonly pageDir: string },
  source: string,
) {
  const fs = yield* FileSystem.FileSystem;
  const pathService = yield* Path.Path;
  const held = sourceFilePath(pageDir, source, pathService);
  const since = Option.fromNullishOr(yield* DATA_SOURCE_RECORD.read(held)).pipe(
    Option.flatMap(({ updated }) => parseRfc3339Micros(updated)),
  );
  const moment = Option.fromNullishOr(events.findLast(isMoment)).pipe(
    Option.flatMap(({ ts }) => parseRfc3339Micros(ts)),
  );
  if (Option.isNone(since) || Option.isNone(moment) || moment.value < since.value)
    return;
  const kept = pathService.join(pageDir, EARLIER_DATA_DIR);
  yield* fs.makeDirectory(kept, { recursive: true });
  yield* atomicReplaceFiles([
    {
      path: pathService.join(kept, `${source}@${events.at(-1)!.seq}.json.gz`),
      data: Bun.gzipSync((yield* fs.readFile(held)) as Uint8Array<ArrayBuffer>),
    },
  ]);
});

/**
 * Validate and atomically replace one data source's complete value, returning
 * the written source's reading metadata without echoing back `value`.
 */
export const cmdDataSet = Effect.fn("pageData.cmdDataSet")(function* (
  pageDir: string,
  source: string,
  value: unknown,
  options?: { readonly contract?: string | undefined },
): Effect.fn.Return<
  DataSetResult,
  RefusedError | LockTimeoutError | FileLockError | PlatformError.PlatformError,
  FileSystem.FileSystem | Path.Path | FileLock | RevisionCache
> {
  const requestedContract = options?.contract;

  return yield* withPageTransaction(pageDir, {}, (tx) =>
    Effect.gen(function* () {
      yield* requirePublishableSource(tx.pageDir, source);
      const candidate = yield* requirePageCandidate(tx.pageDir);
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
          reason: `source ${formatQuoted(source)} is named by no element of index.html, a revision or a thread${suffix}`,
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
      yield* keepStanding(tx, source);
      yield* writeData(tx.pageDir, {
        [source]: {
          contract: selected,
          run: randomHex(16),
          updated: now,
          value,
        },
      });
      const reading = yield* sourceReading(tx.pageDir, source, registry);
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
      const target = sourceFilePath(tx.pageDir, source, pathService);
      yield* keepStanding(tx, source);
      const cleared = yield* fs.remove(target).pipe(
        Effect.as(true),
        Effect.catchIf(isAbsentError, () => Effect.succeed(false)),
      );
      return { source, cleared };
    }),
  );
});
