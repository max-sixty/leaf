/* Leaf's atoms in the document's shared `AtomRegistry`: the state atom, which holds a
   value Leaf sets as a whole, and the invalidation (below), through which a reading
   follows a fact it reads where it stands.

   The state atom is Effect-native and mutable, with a temporary Preact-signal read
   mirror while legacy Preact readers migrate off `signals-core`.

   Writes advance the Preact mirror before committing the Effect Atom inside nested
   Preact and Effect batches, so:
   - any Preact `computed` read inside an Effect subscriber sees the new value,
   - Preact effects still flush if an Effect subscriber throws, and
   - unchanged writes (`equals`, default `Object.is`) notify neither graph.

   The exposed `atom` is read-only (`Atom.isWritable(atom) === false`), enforcing
   one writer per fact at runtime as well as in types. Custom `equals` predicates
   must be reflexive (`equals(x, x) === true`), matching `Atom.make`'s `Object.is`
   check. Preact readers are torn down with the document when `documentRuntime.close()`
   runs. Once the remaining Preact readers move to Effect, the mirror disappears from
   this one file. */
import { Atom, type AtomRegistry } from "/vendor/effect-ui.js";
import { batch, signal, untracked } from "/vendor/signals-core.js";
import { documentRuntime } from "./effect-runtime.js";
import { batched } from "./batched.js";

/** Run `read` outside any enclosing Preact tracking context so pulling a derived
 *  Effect Atom that still delegates to legacy Preact readers cannot leak Preact
 *  dependencies across graphs. */
export const untrackedRead: <T>(read: () => T) => T = untracked;

/** Reader accepted by Effect-native derived helpers, satisfied by both `Atom.make`'s
 *  `get` context and `readAtom` for one-shot reads. */
export type AtomRead = <A>(atom: Atom.Atom<A>) => A;

/** Read `atom` once from `documentRuntime.registry` without subscribing. */
export const readAtom: AtomRead = (atom) => documentRuntime.registry.get(atom);

// Each state atom's and selection's Preact mirror, by the atom it mirrors.
const mirrors: WeakMap<Atom.Atom<unknown>, () => unknown> = new WeakMap();
/** Says that `read` reads `atom` through its Preact mirror (`mirrored`). */
export const mirrorAtom = <T>(atom: Atom.Atom<T>, read: () => T) =>
  void mirrors.set(atom as Atom.Atom<unknown>, read);
/** The reader a legacy Preact caller hands a reader that takes `get`, such as
 *  records/thread/anchor-placement.js's `placedAtWith`: each atom is read through its
 *  mirror, so the Preact context around the call follows it, as it followed the reader
 *  before it took `get`. An atom with no mirror, such as one derived from others, throws,
 *  since a Preact caller reading it would follow nothing. It goes with the mirrors. */
export const mirrored: AtomRead = <A>(atom: Atom.Atom<A>) => {
  const read = mirrors.get(atom as Atom.Atom<unknown>);
  if (!read) throw new Error("A Preact reader read an atom that has no mirror");
  return read() as A;
};

// Every write Leaf's code makes to the registry, a state atom's or an invalidation's,
// which may run inside a Preact `effect` or `computed`: the write joins the batch it runs
// in (batched.js), and the readings it rebuilds at once subscribe no Preact reader around
// it to the signals they read.
const write = (apply: () => void) => untracked(() => batched(apply));

/** A subscription of `listener` to `atom`, kept as long as the registry holds what it
 *  follows. A reset of the registry (`documentRuntime.close()`) takes every node and its
 *  listeners away, so a follower hands back the subscription it holds where it would
 *  follow, and gets it back while it stands, or else a new one. */
export type Following = Readonly<{ node: unknown; stop: () => void }>;
export function following<A>(
  held: Following | null,
  atom: Atom.Atom<A>,
  listener: (value: A) => void,
  registry: AtomRegistry.AtomRegistry = documentRuntime.registry,
): Following {
  if (held && registry.getNodes().get(atom) === held.node) return held;
  const stop = registry.subscribe(atom, listener);
  return { node: registry.getNodes().get(atom), stop };
}

export type StateAtom<T> = Readonly<{
  atom: Atom.Atom<T>;
  read: () => T;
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
  let disposed = false;
  let mounted: Following | null = null;
  const ensureMounted = () => {
    if (!disposed) mounted = following(mounted, readonlyAtom, () => {}, registry);
  };
  ensureMounted();
  const mirror = signal(0);
  const read = (): T => {
    void mirror.value;
    return registry.get(writable);
  };
  mirrorAtom(readonlyAtom, read);
  return Object.freeze({
    atom: readonlyAtom,
    read,
    peek: (): T => registry.get(writable),
    set: (next: T): boolean => {
      ensureMounted();
      if (equals(registry.get(writable), next)) return false;
      batch(() => {
        mirror.value = mirror.peek() + 1;
        write(() => registry.set(writable, next));
      });
      return true;
    },
    dispose: () => {
      disposed = true;
      mounted?.stop();
      mounted = null;
    },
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
   one batch (batched.js). So a move that no reading follows allocates nothing and
   schedules no eviction, however often its event fires, as `input` does on each
   keystroke in a field nobody reads; a reading that starts later asks for the fact
   anyway. A fact held for each node, such as a field's caret, takes an invalidation of
   that node's own (`nodeInvalidations`), held weakly by the node, so a move in one node
   wakes no reading of another. */
export type Invalidation = Atom.Writable<number>;

/** A new invalidation, which nothing follows until a reading reads it through `get`. */
export const invalidation = (): Invalidation => Atom.make(0);

/** Have every reading that follows `moved` read again. */
export function invalidate(moved: Invalidation) {
  const { registry } = documentRuntime;
  if (registry.getNodes().has(moved)) write(() => registry.update(moved, (n) => n + 1));
}

/** An invalidation for each node: `of(node)` is the node's, made as a reading first
 *  follows it, and `invalidate(node)` moves it where one was made. */
export function nodeInvalidations<K extends object>() {
  const made = new WeakMap<K, Invalidation>();
  return {
    of(node: K) {
      let moved = made.get(node);
      if (!moved) made.set(node, (moved = invalidation()));
      return moved;
    },
    invalidate(node: K) {
      const moved = made.get(node);
      if (moved) invalidate(moved);
    },
  };
}
