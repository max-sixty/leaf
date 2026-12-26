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
import { invalidate, invalidation, type AtomRead } from "../base/state-atom.js";
import type { Inline } from "../lib/inline.js";
import {
  indexSource,
  PAGE_OUTPUT_SCOPE,
  pageSourceIndexAtom,
  type MessageOutputScope,
  type OutputScope,
  type SourceElement,
  type SourceIndex,
} from "./page-source.js";
import { emptied, registry } from "./registry.js";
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

/** A producer's `Output` atom, its own from now until the scope closes. What it gives
 *  publishes `outputs` where they differ from the last it published. */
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
        Effect.gen(function* () {
          // A producer that took this one's place keeps what it published. One drawn in
          // another place, as a container's module arrives, publishes later in this task.
          yield* Effect.yieldNow;
          documentRuntime.registry.update(atom, (published) =>
            published?.token === token ? null : published,
          );
          unmount();
        }),
    ),
    ({ atom, token }) =>
      (outputs: Readonly<Record<string, unknown>>) => {
        const published = Object.freeze({ widget: id, tag, outputs, token });
        const changed = documentRuntime.registry.modify(atom, (last) =>
          last?.token === token && Equal.equals(last.outputs, outputs)
            ? [false, last]
            : [true, published],
        );
        // A checking browser defines this before any page code runs, to judge each
        // published value by its contract (render-probes/outputs.js).
        if (changed)
          window.lfOutputPublished?.(published, registry[tag]?.outputs ?? {});
      },
  );

// Whether a decision in force took the producer `id` of `scope` off the page: the holder
// of a slot it stands in retires the slot, or its own decision leaves it none of its
// children. Its seat draws those slots from the same settlements (`settlementOf`).
const retired = (get: AtomRead, scope: OutputScope, id: string): boolean => {
  const { byId, parents } = readSourceIndex(get, scope);
  const producer = byId.get(id);
  if (!producer) return false;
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
    (readSourceIndex(get, scope).byId.has(producerId) ||
      get(outputAtom(widgetKey(scope, producerId))) !== null);
  const at = local ? scope : PAGE_OUTPUT_SCOPE;
  return retired(get, at, producerId)
    ? null
    : get(outputAtom(widgetKey(at, producerId)));
}

/** Where an item a widget's view hasn't drawn stands, from its key and the data the
 *  widget draws from (its `id` and `scope` and the readings its inputs give it, as its
 *  props carry them): the item's own key first, while the data holds it, and then the
 *  keys of the places that stand in for it, nearest first. Leaf takes the first the
 *  widget has drawn, as a diff's file head stands in for a line of a folded file, and
 *  the widget where none is. An item whose own key isn't named is gone from the data,
 *  and a comment on it reads as outdated there. Whether a place is drawn is the page's
 *  to say, not the data's. */
export type StandIn = (
  key: string,
  data: Readonly<Record<string, unknown>>,
) => readonly string[];

/** Metadata registered by `defineWidget(tag, Component, options)` for Leaf's
 *  question wording (`answerWords(value, source, state, get)`, read through the
 *  caller's `get`) and completion checks (`answered(state, source)`), where `source` is
 *  the element as its author wrote it (`SourceElement`: `source.attrs`), kept names, the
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
  datumLabel?: (key: string, data: Readonly<Record<string, unknown>>) => string | null;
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

// The index of each message's markup the page holds, by its scope, beside the page's own
// (`pageSourceIndexAtom`). Each is mounted from the reading that adopts it
// (`setSourceIndex`) to the one that drops it.
const EMPTY_INDEX = indexSource([]);
const messageIndexAtom = Atom.family((_key: string) =>
  Atom.make<SourceIndex>(EMPTY_INDEX),
);
const messageScopes = new Map<string, () => void>();
const messageScopesMoved = invalidation();

const readScopeIndex = (get: AtomRead, key: string): SourceIndex =>
  key === "page" ? get(pageSourceIndexAtom) : get(messageIndexAtom(key));

/** The index of the page's source, read through `get`. */
export const readPageSourceIndex = (get: AtomRead): SourceIndex =>
  get(pageSourceIndexAtom);

/** The index of the source of `scope`, read through `get`. */
export const readSourceIndex = (get: AtomRead, scope: OutputScope): SourceIndex =>
  readScopeIndex(get, scopeKeyOf(scope));

export const setSourceIndex = (scope: MessageOutputScope, index: SourceIndex) => {
  const { registry: atoms } = documentRuntime;
  const key = scopeKeyOf(scope);
  const atom = messageIndexAtom(key);
  if (!messageScopes.has(key)) {
    messageScopes.set(key, atoms.mount(atom));
    invalidate(messageScopesMoved);
  }
  atoms.set(atom, index);
};

export const dropSourceIndex = (scope: MessageOutputScope) => {
  const key = scopeKeyOf(scope);
  const unmount = messageScopes.get(key);
  if (!unmount) return;
  documentRuntime.registry.set(messageIndexAtom(key), EMPTY_INDEX);
  unmount();
  messageScopes.delete(key);
  invalidate(messageScopesMoved);
};

/** Read a canonical `SourceElement` by id through `get`, message-local first when
 *  `scope` is a message (`OutputScope` or its `scopeKeyOf` string), then page-level.
 *  When `scope` is omitted (e.g. a page-wide question reader resolving a widget from a
 *  thread message), checks page first and active message scopes second. */
export const sourceNodeById = (
  get: AtomRead,
  id: string,
  scope?: OutputScope | string,
): SourceElement | undefined => {
  if (!id) return undefined;
  const scopeKey =
    typeof scope === "string" ? scope : scope ? scopeKeyOf(scope) : undefined;
  if (scopeKey && scopeKey !== "page") {
    const local = readScopeIndex(get, scopeKey).byId.get(id);
    if (local !== undefined) return local;
  }
  const pageNode = readScopeIndex(get, "page").byId.get(id);
  if (pageNode !== undefined) return pageNode;
  if (!scopeKey) {
    get(messageScopesMoved);
    for (const key of messageScopes.keys()) {
      const found = readScopeIndex(get, key).byId.get(id);
      if (found !== undefined) return found;
    }
  }
  return undefined;
};
