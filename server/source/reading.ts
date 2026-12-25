/**
 * Pure document-under-vocabulary readings (`src/leaf/source/reading.py`,
 * `src/leaf/source/question_sources.py`, and data-binding extraction for
 * `replaced_revisions`).
 *
 * Zero global caches and zero filesystem I/O: each `SourceReading` memoizes
 * derived passages, spoken spans, and asking widgets only for its own
 * immutable `(document, registry)` pair.
 */
import {
  type LfElementRecord,
  type SourceDocument,
  enclosingWidgets,
  sendsForm,
  shownIn,
} from "./html";
import { type Passages, type Spoken, elementName, pagePassages } from "./passages";
import {
  type ComposedRegistry,
  DATA_SOURCE_NAME,
  type ElementDeclaration,
  composedElements,
  elementDeclaration,
  matchesWhen,
} from "./registry";

const DATA_SOURCE_RE = new RegExp(`^${DATA_SOURCE_NAME}$`);

interface QuestionPrompt {
  readonly text: string;
  readonly target: string;
}

export interface QuestionSources {
  readonly asking: ReadonlyArray<readonly [LfElementRecord, boolean]>;
  readonly prompts: ReadonlyMap<string, QuestionPrompt>;
}

/** Whether a widget declaration can originate a question when its predicate holds. */
const entryAsks = (entry: ElementDeclaration | undefined): boolean =>
  entry?.awaits !== undefined;

/**
 * Whether a widget's markup makes it ask the user: its authored attributes
 * match `awaits.when` and, when `awaits.submits` is set, it holds a form the
 * user can send.
 */
export const asks = (record: LfElementRecord, registry: ComposedRegistry): boolean => {
  const awaits = elementDeclaration(registry, record.tag)?.awaits;
  if (awaits === undefined) return false;
  return (
    matchesWhen(record.attrs, awaits.when) &&
    (awaits.submits !== true || sendsForm(record, registry))
  );
};

/** The sorted tags declaring `reading-role: "group"`. */
export const groupTags = (registry: ComposedRegistry): ReadonlyArray<string> =>
  composedElements(registry)
    .filter(([, entry]) => entry["reading-role"] === "group")
    .map(([tag]) => tag)
    .sort();

/**
 * Each widget in `document` that can ask, paired with its innermost enclosing
 * named group or `null`.
 */
export const widgetGroups = (
  document: SourceDocument,
  registry: ComposedRegistry,
): ReadonlyArray<readonly [LfElementRecord, LfElementRecord | null]> => {
  const groups = new Set(groupTags(registry));
  const out: Array<readonly [LfElementRecord, LfElementRecord | null]> = [];
  for (const record of document.lfElements) {
    const entry = elementDeclaration(registry, record.tag);
    if (entry === undefined || !entryAsks(entry)) continue;
    let group: LfElementRecord | null = null;
    if (entry.inline !== true) {
      group = enclosingWidgets(record).find((held) => groups.has(held.tag)) ?? null;
    }
    out.push([record, group]);
  }
  return out;
};

/**
 * Read `QuestionSources` from one page `SourceDocument` or a collection of
 * thread message fragments.
 */
export const questionSources = (
  source: SourceDocument | { readonly fragments: ReadonlyMap<string, SourceDocument> },
  registry: ComposedRegistry,
): QuestionSources => {
  const documents: ReadonlyArray<SourceDocument> =
    "fragments" in source ? [...source.fragments.values()] : [source];
  const asking: Array<readonly [LfElementRecord, boolean]> = [];
  const prompts = new Map<string, QuestionPrompt>();

  for (const document of documents) {
    for (const [record, group] of widgetGroups(document, registry)) {
      asking.push([record, shownIn(record, registry)]);
      const identity = record.attrs.id;
      if (identity !== undefined && identity.length > 0) {
        const owner = group ?? record;
        const node = document.authoring.nodeOf(owner) ?? owner;
        prompts.set(identity, {
          text: elementName(node, registry),
          target:
            (group?.attrs.id && group.attrs.id.length > 0
              ? group.attrs.id
              : undefined) ?? identity,
        });
      }
    }
  }
  return { asking, prompts };
};

/**
 * Ids of widgets in `sources` that ask the user: each outside an exhibit whose
 * markup makes it ask (`question_sources.asking_ids`).
 */
export const askingIds = (
  sources: QuestionSources,
  registry: ComposedRegistry,
): ReadonlySet<string> => {
  const out = new Set<string>();
  for (const [record, shown] of sources.asking) {
    const id = record.attrs.id;
    if (!shown && id !== undefined && id.length > 0 && asks(record, registry)) {
      out.add(id);
    }
  }
  return out;
};

/**
 * Source -> contract map for one document and its `<template data-sample>`
 * children, parent bindings overriding samples.
 */
export const dataDocumentBindings = (
  document: SourceDocument,
  registry: ComposedRegistry,
): Map<string, string> => {
  const bindings = new Map<string, string>();
  for (const sample of document.samples) {
    for (const [source, contract] of dataDocumentBindings(sample.document, registry)) {
      bindings.set(source, contract);
    }
  }
  const own = new Map<string, string>();
  for (const rec of document.lfElements) {
    const inputs = elementDeclaration(registry, rec.tag)?.inputs;
    if (inputs === undefined) continue;
    for (const spec of Object.values(inputs)) {
      if (spec.source === undefined) continue;
      const source = rec.attrs[spec.source];
      if (source !== undefined && DATA_SOURCE_RE.test(source) && !own.has(source)) {
        own.set(source, spec.contract);
      }
    }
  }
  for (const [source, contract] of own) {
    bindings.set(source, contract);
  }
  return bindings;
};

const spokenOfPassages = (p: Passages): ReadonlyMap<string, Spoken> => {
  const out = new Map<string, Spoken>();
  for (const [wid, chain] of p.enclosing) {
    out.set(wid, { words: p.said(wid), within: chain });
  }
  return out;
};

export interface SourceReading {
  readonly document: SourceDocument;
  readonly registry: ComposedRegistry;
  readonly passages: Passages;
  readonly spoken: ReadonlyMap<string, Spoken>;
  readonly within: ReadonlyMap<string, ReadonlyArray<string>>;
  readonly questionSources: QuestionSources;
  readonly asks: ReadonlySet<string>;
  readonly decidedPassages: (
    decided: ReadonlyMap<string, string>,
    rewrites?: ReadonlyMap<string, readonly [string, string]>,
  ) => Passages;
}

/** Create a pure `SourceReading` for one `(document, registry)` pair. */
export const createSourceReading = (
  document: SourceDocument,
  registry: ComposedRegistry,
): SourceReading => {
  let cachedPassages: Passages | undefined;
  let cachedSpoken: ReadonlyMap<string, Spoken> | undefined;
  let cachedQuestionSources: QuestionSources | undefined;
  let cachedAsks: ReadonlySet<string> | undefined;

  const getPassages = (): Passages => {
    cachedPassages ??= pagePassages(document, registry);
    return cachedPassages;
  };

  const getQuestionSources = (): QuestionSources => {
    cachedQuestionSources ??= questionSources(document, registry);
    return cachedQuestionSources;
  };

  return {
    document,
    registry,
    get passages(): Passages {
      return getPassages();
    },
    get spoken(): ReadonlyMap<string, Spoken> {
      cachedSpoken ??= spokenOfPassages(getPassages());
      return cachedSpoken;
    },
    get within(): ReadonlyMap<string, ReadonlyArray<string>> {
      return getPassages().enclosing;
    },
    get questionSources(): QuestionSources {
      return getQuestionSources();
    },
    get asks(): ReadonlySet<string> {
      cachedAsks ??= askingIds(getQuestionSources(), registry);
      return cachedAsks;
    },
    decidedPassages: (decided, rewrites) => {
      const enclosing = getPassages().enclosing;
      const filteredDecided = new Map<string, string>();
      for (const [widget, outcome] of decided) {
        if (enclosing.has(widget)) {
          filteredDecided.set(widget, outcome);
        }
      }
      const hasRewrites = rewrites !== undefined && rewrites.size > 0;
      if (filteredDecided.size === 0 && !hasRewrites) {
        return getPassages();
      }
      return pagePassages(document, registry, {
        decided: filteredDecided,
        rewrites,
      });
    },
  };
};
