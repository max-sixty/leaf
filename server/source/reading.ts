/**
 * Pure document-under-vocabulary readings (`src/leaf/source/reading.py`,
 * `src/leaf/source/question_sources.py`, and data-binding extraction for
 * `replaced_revisions`).
 *
 * Zero global caches and zero filesystem I/O: each `SourceReading` memoizes
 * derived passages, spoken spans, and asking widgets only for its own
 * immutable `(document, registry)` pair.
 */
import { Predicate } from "effect";
import {
  type LfElementRecord,
  type SourceDocument,
  enclosingWidgets,
  sendsForm,
  shownIn,
} from "./html";
import {
  type Passages,
  type Spoken,
  elementName,
  pagePassages,
} from "./passages";
import {
  DATA_SOURCE_NAME,
  type RegistryObject,
  matchesWhen,
} from "./registry";

const DATA_SOURCE_RE = new RegExp(`^${DATA_SOURCE_NAME}$`);

interface QuestionPrompt {
  readonly text: string;
  readonly target: string;
}

export interface QuestionSources {
  readonly asking: ReadonlyArray<readonly [LfElementRecord, boolean]>;
  readonly prompts: Readonly<Record<string, QuestionPrompt>>;
}

/** Whether a widget declaration can originate a question when its predicate holds. */
const entryAsks = (entry: Readonly<Record<string, unknown>> | undefined): boolean =>
  entry !== undefined && entry["awaits"] !== undefined && entry["awaits"] !== null;

/**
 * Whether a widget's markup makes it ask the user (`question_sources.asks`):
 * its authored attributes match `awaits.when` and, when `awaits.submits` is
 * set, it holds a form the user can send.
 */
export const asks = (record: LfElementRecord, registry: RegistryObject): boolean => {
  const entry = registry[record.tag];
  if (!Predicate.isObject(entry)) return false;
  const awaits = entry["awaits"];
  if (!Predicate.isObject(awaits)) return false;
  const when = Predicate.isObject(awaits["when"])
    ? (awaits["when"] as Readonly<Record<string, ReadonlyArray<string | boolean>>>)
    : undefined;
  return (
    matchesWhen(record.attrs, when) &&
    (awaits["submits"] !== true || sendsForm(record, registry))
  );
};

/** The sorted tags declaring `reading-role: "group"` (`question_sources.group_tags`). */
export const groupTags = (registry: RegistryObject): ReadonlyArray<string> =>
  Object.entries(registry)
    .filter(([, entry]) => Predicate.isObject(entry) && entry["reading-role"] === "group")
    .map(([tag]) => tag)
    .sort();

/**
 * Each widget in `document` that can ask, paired with its innermost enclosing
 * named group or `null` (`question_sources.widget_groups`).
 */
export const widgetGroups = (
  document: SourceDocument,
  registry: RegistryObject,
): ReadonlyArray<readonly [LfElementRecord, LfElementRecord | null]> => {
  const groups = new Set(groupTags(registry));
  const out: Array<readonly [LfElementRecord, LfElementRecord | null]> = [];
  for (const record of document.lfElements) {
    const entry = registry[record.tag];
    if (!Predicate.isObject(entry) || !entryAsks(entry)) continue;
    let group: LfElementRecord | null = null;
    if (entry["inline"] !== true) {
      group =
        enclosingWidgets(record).find((held) => groups.has(held.tag)) ?? null;
    }
    out.push([record, group]);
  }
  return out;
};

/**
 * Read `QuestionSources` from one page `SourceDocument` or a collection of
 * thread message fragments (`question_sources.question_sources`).
 */
export const questionSources = (
  source: SourceDocument | { readonly fragments: ReadonlyMap<string, SourceDocument> },
  registry: RegistryObject,
): QuestionSources => {
  const documents: ReadonlyArray<SourceDocument> =
    "fragments" in source ? [...source.fragments.values()] : [source];
  const asking: Array<readonly [LfElementRecord, boolean]> = [];
  const prompts: Record<string, QuestionPrompt> = {};

  for (const document of documents) {
    for (const [record, group] of widgetGroups(document, registry)) {
      asking.push([record, shownIn(record, registry)]);
      const identity = record.attrs.id;
      if (identity !== undefined && identity.length > 0) {
        const owner = group ?? record;
        const node = document.authoring.nodeOf(owner) ?? owner;
        prompts[identity] = {
          text: elementName(node, registry),
          target: (group?.attrs.id && group.attrs.id.length > 0 ? group.attrs.id : undefined) ?? identity,
        };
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
  registry: RegistryObject,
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
 * children (`replaced_revisions._bindings`), parent bindings overriding samples.
 */
export const dataDocumentBindings = (
  document: SourceDocument,
  registry: RegistryObject,
): Record<string, string> => {
  const bindings: Record<string, string> = {};
  for (const sample of document.samples) {
    Object.assign(bindings, dataDocumentBindings(sample.document, registry));
  }
  const own: Record<string, string> = {};
  for (const rec of document.lfElements) {
    const entry = registry[rec.tag];
    if (!Predicate.isObject(entry) || !Predicate.isObject(entry["inputs"])) continue;
    for (const spec of Object.values(entry["inputs"] as Record<string, unknown>)) {
      if (!Predicate.isObject(spec)) continue;
      const sourceAttr = spec["source"];
      const contract = spec["contract"];
      if (!Predicate.isString(sourceAttr) || !Predicate.isString(contract)) continue;
      const source = rec.attrs[sourceAttr];
      if (source !== undefined && DATA_SOURCE_RE.test(source)) {
        if (!Object.hasOwn(own, source)) {
          own[source] = contract;
        }
      }
    }
  }
  return { ...bindings, ...own };
};

const spokenOfPassages = (p: Passages): Readonly<Record<string, Spoken>> => {
  const out: Record<string, Spoken> = {};
  for (const [wid, chain] of Object.entries(p.enclosing)) {
    out[wid] = { words: p.said(wid), within: chain };
  }
  return out;
};

export interface SourceReading {
  readonly document: SourceDocument;
  readonly registry: RegistryObject;
  readonly passages: Passages;
  readonly spoken: Readonly<Record<string, Spoken>>;
  readonly within: Readonly<Record<string, ReadonlyArray<string>>>;
  readonly questionSources: QuestionSources;
  readonly asks: ReadonlySet<string>;
  readonly decidedPassages: (
    decided: Readonly<Record<string, string>>,
    rewrites?: Readonly<Record<string, readonly [string, string]>>,
  ) => Passages;
}

/**
 * Create a pure `SourceReading` for one `(document, registry)` pair
 * (`src/leaf/source/reading.py:SourceReading`).
 */
export const createSourceReading = (
  document: SourceDocument,
  registry: RegistryObject = {},
): SourceReading => {
  let cachedPassages: Passages | undefined;
  let cachedSpoken: Readonly<Record<string, Spoken>> | undefined;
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
    get spoken(): Readonly<Record<string, Spoken>> {
      cachedSpoken ??= spokenOfPassages(getPassages());
      return cachedSpoken;
    },
    get within(): Readonly<Record<string, ReadonlyArray<string>>> {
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
      const filteredDecided: Record<string, string> = {};
      let hasDecided = false;
      for (const [widget, outcome] of Object.entries(decided)) {
        if (Object.hasOwn(enclosing, widget)) {
          filteredDecided[widget] = outcome;
          hasDecided = true;
        }
      }
      const hasRewrites =
        rewrites !== undefined && Object.keys(rewrites).length > 0;
      if (!hasDecided && !hasRewrites) {
        return getPassages();
      }
      return pagePassages(document, registry, {
        decided: filteredDecided,
        rewrites,
      });
    },
  };
};
