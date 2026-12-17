/* The vocabulary's query doors, which is how the layer stays open.

   `elementDeclarations` and `tagsDeclaring` are the general iteration doors. `stateSpecs` is
   the one traversal of every tag's `verbs`, whichever side writes each verb. New code
   that loops over tag names or repeats that traversal is a closed list in another form. CSS selectors
   follow the same rule: a list of framed widget tags is still a closed consumer. */

import { elementsIn } from "../base/elements-in.js";
import { runtime } from "./context.js";
import { isElementName } from "./registry-contract.js";
import type { WidgetDeclaration } from "../../types/contract.js";
import type { ActionSpec, StateRecord } from "../../types/domain.js";
import type { WidgetMeta } from "./widget-output.js";

// The vocabulary, composed per page: which tags a module upgrades, and which of their
// attributes are words the page says. Empty only during the real fetch interval, when
// the already-wired chrome can legitimately be used; a failed fetch still rejects
// startup rather than becoming an empty vocabulary.
/** A deciding verb and the member tags each outcome retires, stamped by registry.contract.stamp_decisions. */
export type Decision = { verb: string; retires: Record<string, readonly string[]> };
export const registry = runtime.registry;

// Ordinary keys are the authoring vocabulary: exact custom-element names and CSS
// selectors. Only exact names are widget declarations; `lf-options.selected` is
// an idiom selector, by the `$names.widget` grammar Python reads too. Every widget
// traversal goes through this owner rather than treating all vocabulary as widgets.
// The vocabulary's size is the layer's, not the page's, so each reading of it is
// made where it is asked.
export const elementDeclarations = (): readonly [string, WidgetDeclaration][] =>
  Object.entries(registry).filter(([tag]) => isElementName(tag));

// Take in the fetched vocabulary. A verb's writer is read from `$states`
// (`registry-contract.js`), where composition stamped it.
// The layer-wide `$` declarations are frozen as they arrive, so every reader shares the
// registry's own value and none can write it.
export function adoptRegistry(declarations: typeof registry) {
  for (const [name, value] of Object.entries(declarations))
    if (name.startsWith("$")) freeze(value);
  Object.assign(registry, declarations);
}

// What a filename says it holds, by the registry's extension table (`$languages`), or
// undefined where the table has no answer and the block stays the colour of its own ink.
// The only place a language is derived rather than declared: a unified diff spans files
// and a file editor names one, so neither has a `language-…` class to read, and a file's
// path is its own statement about what it is. lf-diff colours by this, and the file
// editor chooses its Markdown mode by it, so a filename means the same language in both.
// Still a declaration — the rule that nothing is inferred is about source *text*, which
// no path is.
export const langForPath = (path: string): string | undefined => {
  const filename = path.slice(path.lastIndexOf("/") + 1);
  const dot = filename.lastIndexOf(".");
  return dot < 0
    ? undefined
    : registry.$languages?.paths[filename.slice(dot + 1).toLowerCase()];
};

function freeze(value: unknown) {
  if (value === null || typeof value !== "object" || Object.isFrozen(value)) return;
  for (const child of Object.values(value)) freeze(child);
  Object.freeze(value);
}

const recordSlot = (record: StateRecord) =>
  JSON.stringify([record.kind, "attr" in record ? record.attr : null]);
// Every tag's verbs, and the tags each recorded slot selects.
const indexedState = () => {
  const generation = registry.$layer?.generation;
  if (typeof generation !== "string" || !generation)
    throw new Error("leaf: state vocabulary requested before registry loaded");

  const specs: { tag: string; verb: string; spec: ActionSpec }[] = [];
  for (const [tag, entry] of elementDeclarations())
    for (const [verb, spec] of Object.entries(entry.verbs ?? {}))
      specs.push({ tag, verb, spec });
  const recordTags: Map<string, Set<string>> = new Map();
  for (const { tag, spec } of specs) {
    if (!spec.record) continue;
    const slot = recordSlot(spec.record);
    const tags = recordTags.get(slot) ?? new Set();
    tags.add(tag);
    recordTags.set(slot, tags);
  }
  const recordSelectors = new Map(
    [...recordTags].map(([slot, tags]) => [slot, [...tags].join(",")]),
  );
  return { recordSelectors, specs };
};

// Whether two verbs' records read their state from markup the same way.
export const sameRecord = (
  one: StateRecord | undefined,
  other: StateRecord | undefined,
) => JSON.stringify(one ?? null) === JSON.stringify(other ?? null);

export const stateSpecs = () => indexedState().specs;
export const recordedWidgetSelector = (record: StateRecord) =>
  indexedState().recordSelectors.get(recordSlot(record)) ?? "";

// The declaration a widget's tag has: its attribute schema and the facts it declares,
// each under its own name (`$keys`). An idiom, which a selector keys, is no element's
// declaration.
export const declarationFor = (
  el: Element | null | undefined,
): WidgetDeclaration | undefined =>
  el && isElementName(el.localName) ? registry[el.localName] : undefined;

export type InputDeclaration = NonNullable<WidgetDeclaration["inputs"]>[string];

/** The data one declared input of an element reads: the page source or the widget its
 *  authored attributes bind it to (`source` names the attribute holding a page source's
 *  id, and `reference` the one holding a widget's, as Python's `schema.INPUT_BINDINGS`
 *  does), its contract, and, for an input `Seat` delivers as a prop, the place in that
 *  value the widget's module selects from them (`select`, `[]` for the whole value); or
 *  null where markup binds it to nothing. Delivery and readiness (`host/data.ts`),
 *  revision matching (`records/source-revision.ts`, `drawnAnew`) and version comparison
 *  (`features/version-comparison.ts`) all read this one answer. */
export type InputBinding = Readonly<{
  source: string | null;
  widget: string | null;
  contract: string;
  path: readonly string[];
}>;

export const inputBinding = (
  declaration: InputDeclaration,
  input: string,
  attrs: Readonly<Record<string, string>>,
  meta: WidgetMeta | undefined,
): InputBinding | null => {
  const source = (declaration.source && attrs[declaration.source]) || null;
  const widget = (declaration.reference && attrs[declaration.reference]) || null;
  if (!source && !widget) return null;
  const path = (declaration.property && meta?.select?.[input]?.(attrs)) || [];
  return { source, widget, contract: declaration.contract, path };
};

// How a tag is decided, or null where no verb decides it: `verb`, the verb (`verbs`)
// whose detail `outcome` is the decision, and `retires`, each outcome's member
// tags that leave the page under it (`retired-when`). Composition stamps it into
// the vocabulary as `$decisions` (Python's `registry.contract.stamp_decisions`), so
// nothing here re-derives it.
export const decisionFor = (tag: string): Decision | null =>
  registry.$decisions?.[tag] ?? null;

/** What a decision in force did: its `outcome`, and the tags of the widget's children
 *  that left the page under it (`retires`). */
export type Settlement = Readonly<{ outcome: string; retires: readonly string[] }>;

/** What the decision that `state`, the state of a widget of `tag`, holds in force did, or
 *  null where the tag decides nothing or no decision stands. */
export const settlementIn = (
  tag: string,
  state: Readonly<Record<string, unknown>>,
): Settlement | null => {
  const decision = decisionFor(tag);
  if (!decision) return null;
  // A decision verb's state is an action value, which carries the detail.
  const held = state[decision.verb] as { detail?: { outcome?: unknown } } | undefined;
  const outcome = held?.detail?.outcome;
  return typeof outcome === "string" && Object.hasOwn(decision.retires, outcome)
    ? { outcome, retires: decision.retires[outcome]! }
    : null;
};

/** Whether a decision left a holder nothing: it retired some of `children`, and each
 *  other shows nothing of its own. `read` says which of these a child is, or that it
 *  still `stands`. */
export const emptied = <Child>(
  children: Iterable<Child>,
  read: (child: Child) => "retired" | "blank" | "stands",
): boolean => {
  let retired = false;
  for (const child of children) {
    const as = read(child);
    if (as === "stands") return false;
    retired ||= as === "retired";
  }
  return retired;
};

// The widgets at or under `root` whose declaration `holds` answers for, in document
// order. The browser matches their tags, so a root holding a long document of plain
// rows, as a view holder's panel can, costs a native match of each row rather than a
// script's look at it. The match costs more for each tag it names, so a question about
// some widgets names only theirs.
export const declaredElements = (
  root: Document | DocumentFragment | Element,
  holds: (entry: WidgetDeclaration) => unknown = () => true,
) => {
  const tags = tagsDeclaring(holds);
  if (!tags.length) return [];
  return elementsIn(root, tags.join(","));
};

// Which widgets answer a question the way the caller means it, read from what they
// declare. Nothing out here names a widget: a behaviour some widgets want is a fact
// they declare, so the twelfth widget is covered by its declaration alone — the
// alternative keeps working perfectly on the widget it was taught and silently does
// nothing for the next one.
export const tagsDeclaring = (
  holds: (entry: WidgetDeclaration, tag: string) => unknown,
) =>
  elementDeclarations()
    .filter(([tag, entry]) => holds(entry, tag))
    .map(([tag]) => tag);

// Whether a module upgrades a tag. Composition derives `$modules` from the files it
// composes (Python's `registry.contract.MODULES`): a module at `widgets/<tag>.js` is
// what makes a tag an upgraded widget, and no declaration says so.
export const upgrades = (tag: string): boolean =>
  Object.hasOwn(registry.$modules ?? {}, tag);

// The `content` values whose body is one `<pre>` holding text: in the notation the
// element's module reads (`data`), or in Markdown, which Leaf reads (`markdown`).
// Python asks `registry.contract.body_is_data`.
export const DATA_CONTENT: readonly WidgetDeclaration["content"][] = [
  "data",
  "markdown",
];
export const bodyIsData = (entry: WidgetDeclaration | undefined) =>
  DATA_CONTENT.includes(entry?.content);

// Every declared attribute holds one of the admitted values. A boolean asks whether a
// flag is present; other values compare with the attribute's text. The lint holds each
// value to the attribute's schema.
const matchesWhen = (
  readAttr: (name: string) => string | null,
  when: Record<string, readonly (string | boolean)[]> | null | undefined,
) =>
  Object.entries(when ?? {}).every(([attr, values]) => {
    const actual = readAttr(attr);
    return values.some((value) =>
      typeof value === "boolean" ? (actual !== null) === value : actual === value,
    );
  });

const evaluateRule = (
  readAttr: (name: string) => string | null,
  rule: unknown,
): unknown =>
  typeof rule === "object" &&
  rule !== null &&
  "when" in rule &&
  Object.keys(rule).length === 1
    ? matchesWhen(readAttr, rule.when as Parameters<typeof matchesWhen>[1])
    : rule;

// A declared fact as it holds for one occurrence over plain authored attributes
// (`readings/declared-marks.js`, `readings/authored-tree.js`).
export const holdsForAttrs = (
  attrs: Readonly<Record<string, string>>,
  rule: unknown,
): unknown =>
  evaluateRule((name) => (Object.hasOwn(attrs, name) ? attrs[name]! : null), rule);

// A declared fact as it holds for one occurrence. A fact declared with
// `{when: {attribute: [values]}}` is `true` while the element's attributes match and
// `false` otherwise; any other declaration is returned as declared. A reader asking
// whether the tag declares the fact at all reads the declaration instead. The
// declaration schema says which facts may take that form; Python's is
// `registry.contract.holds_for`.
const holdsFor = (el: Element, rule: unknown): unknown =>
  evaluateRule((name) => el.getAttribute(name), rule);

// An occurrence quotes its descendants only while its declared condition holds.
export const exhibits = (el: Element, entry: WidgetDeclaration | null | undefined) =>
  !!holdsFor(el, entry?.exhibit);

// The layer's reactions, each its emoji, in declared order. The bar, a reply's strip,
// the page row and the keyboard accelerators all read this one list, so a layer that
// adds or removes an emoji moves every surface at once, and core never names one.
// Empty until the registry has arrived: the register checks every core row's bindings
// as the module evaluates, before the vocabulary is known.
export const reactionEmoji = (): readonly string[] => registry.$reactions?.emoji ?? [];
