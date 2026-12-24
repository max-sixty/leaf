/**
 * A page's data bindings across its history: replaced revisions, agent-authored
 * message markup, and the live revision.
 */
import { Effect, FileSystem, Path, type PlatformError } from "effect";
import { RefusedError } from "../platform/refusals";
import {
  DataContractError,
  type DataDocumentReading,
  dataBindingInventory,
  dataDocumentReadings,
  mergeDataDocumentReadings,
} from "../source/data";
import type { SourceDocument } from "../source/html";
import type { ComposedRegistry } from "../source/registry";
import { RevisionCache, latestRevision, loadRevision } from "../source/revisions";
import { type CheckFinding, conflictToCheckFinding } from "./findings";
import type { EventRecord } from "./events";
import { replacedBindings } from "./projection";
import { threadStructure } from "./threads";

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
