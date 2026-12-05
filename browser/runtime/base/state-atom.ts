/* Leaf's atoms in the document's shared `AtomRegistry`: the state atom, which holds a
   value Leaf sets as a whole, and the invalidation (below), through which a reading
   follows a fact it reads where it stands.

   A reader follows a state atom through `get`, or reads it once with `readAtom`; the
   code that writes it reads it with `peek`. A write commits inside Leaf's batch
   (batched.js), and an unchanged write (`equals`, default `Object.is`) notifies no one.
   The exposed `atom` is read-only (`Atom.isWritable(atom) === false`), enforcing one
   writer per fact at runtime as well as in types. Custom `equals` predicates must be
   reflexive (`equals(x, x) === true`), matching `Atom.make`'s `Object.is` check. */
import { Atom, type AtomRegistry } from "/vendor/effect-ui.js";
import { documentRuntime } from "./effect-runtime.js";
import { batched } from "./batched.js";

/** Reader accepted by Effect-native derived helpers, satisfied by both `Atom.make`'s
 *  `get` context and `readAtom` for one-shot reads. */
export type AtomRead = <A>(atom: Atom.Atom<A>) => A;

/** Read `atom` once from `documentRuntime.registry` without subscribing. */
export const readAtom: AtomRead = (atom) => documentRuntime.registry.get(atom);

export type StateAtom<T> = Readonly<{
  atom: Atom.Atom<T>;
  peek: () => T;
  set: (next: T) => boolean;
  dispose: () => void;
}>;

export function createStateAtom<T>(
  initial: T,
  {
    equals = Object.is,
    registry = documentRuntime.registry,
  }: {
    equals?: (a: T, b: T) => boolean;
    registry?: AtomRegistry.AtomRegistry;
  } = {},
): StateAtom<T> {
  const writable = Atom.make<T>(initial);
  // The read-only atom stays mounted, and the value with it, until `dispose`: a reader
  // that reads it once looks at its value rather than building a node and dropping it.
  const readonlyAtom: Atom.Atom<T> = Atom.make((get) => get(writable));
  const release = registry.mount(readonlyAtom);
  return Object.freeze({
    atom: readonlyAtom,
    peek: (): T => registry.get(writable),
    set: (next: T): boolean => {
      if (equals(registry.get(writable), next)) return false;
      batched(() => registry.set(writable, next));
      return true;
    },
    dispose: release,
  });
}

/* Invalidations: how a reading through `get` follows a fact read where it stands rather
   than held in an atom. Most are the browser's, such as the page's selection, a field's
   words and caret, the layers it has open, or what changed beneath a node; a few are
   structures Leaf changes in place, such as the key register's declarations.

   Leaf keeps no copy of such a fact. A reading asks for it each time, after reading its
   invalidation through `get`, as `(get) => { get(moved); return readDom(); }`, so a
   press, which reads with `readAtom`, reads the fact as it stands, and a reading through
   `get` reads it again whenever the invalidation moves. A reader that skips an unchanged
   answer compares in its own atom.

   An invalidation is an atom whose value means nothing. `invalidate` moves it only while
   the registry holds its node, which it does while some reading follows it, and then in
   one batch (batched.js). So a move that no reading follows builds no registry node and
   schedules no eviction, however often its event fires, as `input` does on each
   keystroke in a field nobody reads; a reading that starts later asks for the fact
   anyway. An invalidation that an event moves (`eventInvalidation`) listens for the
   event only while the registry holds its node.

   A fact held for each node, such as a field's caret, takes an invalidation of that
   node's own from an `Atom.family`, so a move in one node wakes no reading of another.
   The family looks a key up by `Equal`, which compares a node by every property it
   reaches, the document included. So the caller marks the node with
   `Equal.byReferenceUnsafe` first, and the family compares it as itself. */
export type Invalidation = Atom.Writable<number>;

/** A new invalidation, which nothing follows until a reading reads it through `get`. */
export const invalidation = (): Invalidation => Atom.make(0);

/** Have every reading that follows `moved` read again. */
export function invalidate(moved: Invalidation) {
  const { registry } = documentRuntime;
  if (registry.getNodes().has(moved))
    batched(() => registry.update(moved, (n) => n + 1));
}

/** An invalidation that moves at each `type` event on `target`, listening while the
 *  registry holds its node, as Effect's `windowFocusSignal` does: while a reading
 *  follows it, and until the eviction a one-shot read schedules. The listener joins the
 *  event's listeners as the node is built, so a listener for the same event added
 *  earlier runs before the invalidation moves. Code in such a listener reads the fact by
 *  calling its reading with `readAtom`, which asks the DOM, rather than through an atom
 *  that keeps a reading of it. */
export const eventInvalidation = (
  target: EventTarget,
  type: string,
): Atom.Atom<number> =>
  Atom.make((get) => {
    let moves = 0;
    const moved = () => batched(() => get.setSelf(++moves));
    target.addEventListener(type, moved);
    get.addFinalizer(() => target.removeEventListener(type, moved));
    return moves;
  });
