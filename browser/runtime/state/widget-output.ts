/* Producer-scoped widget output atoms (`Output`), widget descriptor metadata
   (`answerWords`, `answered`, `kept`, `word`, `says`, `datumLabel`), and canonical
   `Source` index by id.

   A producer's `Output` atom lives in its seat's scope (`outputProducer`), so late
   consumers see live outputs and a producer that goes leaves none behind. A producer a
   decision took off the page still stands and reports, and reads as publishing nothing
   until the decision is taken back (`readWidgetOutput`). Consumers resolve references
   message-first, then page-second, matching `readings/references.ts`. */
import { Atom, Effect, Equal } from "/vendor/effect-ui.js";
import { documentRuntime } from "../base/effect-runtime.js";
import type { AtomRead } from "../base/state-atom.js";
import type { Inline } from "../lib/inline.js";
import {
  PAGE_OUTPUT_SCOPE,
  pageSourceIndexAtom,
  sourceParentsOf,
  type MessageOutputScope,
  type OutputScope,
  type SourceElement,
} from "./page-source.js";
import { emptied } from "./registry.js";
import { settlementOf } from "./widget-reading.js";
import type { WidgetState } from "../../types/domain.js";

/** Scoped identity of a widget instance: its authored id, declared tag, output scope
 *  (distinguishing page, message, and per-drawing copies of the same id), and optional
 *  Seat `key` (`SourceElement.key`, surviving keyed revisions for un-id'd widgets). */
export type WidgetIdentity = Readonly<{
  id: string;
  tag: string;
  scope: OutputScope;
  key?: string;
}>;

export const scopeKeyOf = (scope: OutputScope): string =>
  scope.kind === "page" ? "page" : `msg:${scope.thread}:${scope.message}`;

/** The key of the widget `id` of `scope`, one for each drawing of a message. */
export const widgetKey = (scope: OutputScope, id: string): string =>
  scope.kind === "message" && scope.drawing
    ? `${scopeKeyOf(scope)}#${scope.drawing}:${id}`
    : `${scopeKeyOf(scope)}:${id}`;

export type PublishedOutput = Readonly<{
  widget: string;
  tag: string;
  outputs: Readonly<Record<string, unknown>>;
  token: symbol;
}>;

const outputAtom = Atom.family((_key: string) =>
  Atom.make<PublishedOutput | null>(null),
);
const outputObservers = new Set<(published: PublishedOutput) => void>();

/** Observe every `WidgetOutput` publication (used by render probes installed before
 *  entry execution to validate declared output contracts across page and samples). */
export function observePublishedOutputs(
  listener: (published: PublishedOutput) => void,
): () => void {
  outputObservers.add(listener);
  return () => {
    outputObservers.delete(listener);
  };
}

/** A producer's `Output` atom, its own from now until the scope closes. What it gives
 *  publishes `outputs` and says whether they differ from the last it published. */
export const outputProducer = ({
  id,
  tag,
  scope,
}: Pick<WidgetIdentity, "id" | "tag" | "scope">) =>
  Effect.map(
    Effect.acquireRelease(
      Effect.sync(() => {
        const key = widgetKey(scope, id);
        const atom = outputAtom(key);
        return {
          atom,
          token: Symbol(key),
          unmount: documentRuntime.registry.mount(atom),
        };
      }),
      ({ atom, token, unmount }) =>
        Effect.sync(() => {
          // A producer that took this one's place keeps what it published.
          documentRuntime.registry.update(atom, (published) =>
            published?.token === token ? null : published,
          );
          unmount();
        }),
    ),
    ({ atom, token }) =>
      (outputs: Readonly<Record<string, unknown>>): boolean => {
        const published = Object.freeze({ widget: id, tag, outputs, token });
        const changed = documentRuntime.registry.modify(atom, (last) =>
          last?.token === token && Equal.equals(last.outputs, outputs)
            ? [false, last]
            : [true, published],
        );
        if (changed) for (const listener of outputObservers) listener(published);
        return changed;
      },
  );

// Whether a decision in force took the producer `id` of `scope` off the page: the holder
// of a slot it stands in retires the slot, or its own decision leaves it none of its
// children. Its seat draws those slots from the same settlements (`settlementOf`).
const retired = (get: AtomRead, scope: OutputScope, id: string): boolean => {
  const index = readSourceIndex(get, scope);
  const producer = index.get(id) as SourceElement | undefined;
  if (!producer) return false;
  const parents = sourceParentsOf(index);
  for (
    let slot = producer, holder = parents.get(slot);
    holder;
    slot = holder, holder = parents.get(slot)
  )
    if (settlementOf(get, holder)?.retires.includes(slot.tag)) return true;
  const own = settlementOf(get, producer)?.retires;
  return (
    own !== undefined &&
    emptied(producer.children, (child) =>
      typeof child === "string"
        ? child.trim()
          ? "stands"
          : "blank"
        : own.includes(child.tag)
          ? "retired"
          : "stands",
    )
  );
};

/** Read a producer's published outputs by id: message-local first, then page-level.
 *  When `scope` is a message whose authored `Source` defines `producerId`, wait for
 *  the message-local producer rather than leaking a same-id page producer before it
 *  publishes. A retired producer publishes nothing. */
export function readWidgetOutput(
  get: AtomRead,
  scope: OutputScope,
  producerId: string,
): PublishedOutput | null {
  if (!producerId) return null;
  const local =
    scope.kind === "message" &&
    (readSourceIndex(get, scope).has(producerId) ||
      get(outputAtom(widgetKey(scope, producerId))) !== null);
  const at = local ? scope : PAGE_OUTPUT_SCOPE;
  return retired(get, at, producerId)
    ? null
    : get(outputAtom(widgetKey(at, producerId)));
}

/** What a widget's data holds for a key its view hasn't drawn, from the key and the data
 *  the widget draws from (its `id` and `scope` and the readings its inputs give it, as
 *  its props carry them):
 *  the keys of the places that stand in for it, nearest first, of which Leaf takes the
 *  first the widget has drawn, as a diff's file head stands in for a line of a folded
 *  file; none, where the data holds the key but shows nothing for it, which stands on
 *  the widget; or `"gone"`, where the data no longer holds it, which reads as outdated.
 *  Whether a place is drawn is the page's to say, not the data's. */
export type StandIn = (
  key: string,
  data: Readonly<Record<string, unknown>>,
) => readonly string[] | "gone";

/** Metadata registered by `defineWidget(tag, Component, options)` for Leaf's
 *  obligation wording (`answerWords(value, source, state, get)`, read through the
 *  caller's `get`) and completion checks (`answered(state, source)`), kept names, the
 *  place in each input's value an element reads (`select`, by input name, from the
 *  element's authored attributes; the whole value where it names none), and the words
 *  the widget's authored Source or its data settle, which Leaf reads wherever it names
 *  the widget or an item of its data, drawn or not: the word for its kind (`word`), as
 *  a suggestion is a rewrite, an insertion or a deletion; the words that name it where
 *  its author gave it no name (`says`), as a suggestion says the change it suggests,
 *  read through the caller's `get`; what it calls the item of its data a key names
 *  (`datumLabel`), or null; and, for a key the widget hasn't drawn, what its data
 *  holds for it (`standIn`). */
export type WidgetMeta = Readonly<{
  answerWords?: (
    value: unknown,
    source: unknown,
    state: WidgetState,
    get: AtomRead,
  ) => Inline;
  answered?: (state: WidgetState, source: unknown) => boolean;
  kept?: readonly string[];
  word?: (source: SourceElement) => string;
  says?: (source: SourceElement, get: AtomRead) => string;
  datumLabel?: (key: string) => string | null;
  standIn?: StandIn;
  select?: Readonly<
    Record<string, (attrs: Readonly<Record<string, string>>) => readonly string[]>
  >;
}>;

const widgetMetaAtoms = Atom.family((_tag: string) =>
  Atom.make<WidgetMeta | undefined>(undefined).pipe(Atom.keepAlive),
);

export const widgetMetaAtom = (tag: string): Atom.Atom<WidgetMeta | undefined> =>
  widgetMetaAtoms(tag);

export const registerWidgetMeta = (tag: string, meta: WidgetMeta): void => {
  documentRuntime.registry.set(widgetMetaAtoms(tag), Object.freeze({ ...meta }));
};

// Canonical SourceElement index per scope: `"page"` derives directly from
// `pageSourceAtom` (`state/page-source.ts`), while each active thread message owns its
// `Atom.family` entry (`setSourceIndex`/`dropSourceIndex`). Ownership tokens prevent stale
// retirement from clearing a newer adopted message index under the same scope.
const EMPTY_INDEX: ReadonlyMap<string, unknown> = new Map();
const scopeIndexAtom = Atom.family((_key: string) =>
  Atom.make<ReadonlyMap<string, unknown>>(EMPTY_INDEX),
);
const scopeMounts = new Map<string, { unmount: () => void; token: symbol }>();
const activeMessageScopesAtom = Atom.make<readonly string[]>([]).pipe(Atom.keepAlive);

const readScopeIndex = (get: AtomRead, key: string): ReadonlyMap<string, unknown> =>
  key === "page" ? get(pageSourceIndexAtom) : get(scopeIndexAtom(key));

/** Read the active page `SourceElement` index map through `get`. */
export const readPageSourceIndex = (get: AtomRead): ReadonlyMap<string, unknown> =>
  get(pageSourceIndexAtom);

/** Read the active `SourceElement` index map for `scope` through `get`. */
export const readSourceIndex = (
  get: AtomRead,
  scope: OutputScope,
): ReadonlyMap<string, unknown> => readScopeIndex(get, scopeKeyOf(scope));

export const setSourceIndex = (
  scope: MessageOutputScope,
  byId: ReadonlyMap<string, unknown>,
  token: symbol = Symbol(scopeKeyOf(scope)),
): symbol => {
  const key = scopeKeyOf(scope);
  const atom = scopeIndexAtom(key);
  const existing = scopeMounts.get(key);
  const unmount = existing?.unmount ?? documentRuntime.registry.mount(atom);
  scopeMounts.set(key, { unmount, token });
  documentRuntime.registry.set(atom, byId);
  const active = documentRuntime.registry.get(activeMessageScopesAtom);
  if (!active.includes(key))
    documentRuntime.registry.set(activeMessageScopesAtom, [...active, key]);
  return token;
};

export const dropSourceIndex = (scope: MessageOutputScope, token?: symbol): void => {
  const key = scopeKeyOf(scope);
  const entry = scopeMounts.get(key);
  if (!entry) return;
  if (token !== undefined && entry.token !== token) return;
  documentRuntime.registry.set(scopeIndexAtom(key), EMPTY_INDEX);
  entry.unmount();
  scopeMounts.delete(key);
  const active = documentRuntime.registry.get(activeMessageScopesAtom);
  if (active.includes(key))
    documentRuntime.registry.set(
      activeMessageScopesAtom,
      active.filter((item) => item !== key),
    );
};

/** Read a canonical `SourceElement` by id through `get`, message-local first when
 *  `scope` is a message (`OutputScope` or its `scopeKeyOf` string), then page-level.
 *  When `scope` is omitted (e.g. a page-wide obligation reader resolving a widget from a
 *  thread message), checks page first and active message scopes second. */
export const sourceNodeById = (
  get: AtomRead,
  id: string,
  scope?: OutputScope | string,
): unknown | undefined => {
  if (!id) return undefined;
  const scopeKey =
    typeof scope === "string" ? scope : scope ? scopeKeyOf(scope) : undefined;
  if (scopeKey && scopeKey !== "page") {
    const local = readScopeIndex(get, scopeKey).get(id);
    if (local !== undefined) return local;
  }
  const pageNode = readScopeIndex(get, "page").get(id);
  if (pageNode !== undefined) return pageNode;
  if (!scopeKey) {
    for (const key of get(activeMessageScopesAtom)) {
      const found = readScopeIndex(get, key).get(id);
      if (found !== undefined) return found;
    }
  }
  return undefined;
};
