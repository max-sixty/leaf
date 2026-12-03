/* Effect-native mutable state atom in the document's shared `AtomRegistry`, with
   a temporary Preact-signal read mirror while legacy Preact readers migrate off
   `signals-core`.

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

/** Whether `get` makes a reading now (`readAtom`), as a key press or a frame's paint
 *  does, rather than an atom's reading that follows what it reads. An atom that mirrors
 *  the platform, as the page's selection does, moves only when the platform says so; a
 *  reading made now asks the platform itself. */
export const readsNow = (get: AtomRead) => get === readAtom;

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
  let mountedNode: unknown = null;
  let unmount: (() => void) | null = null;
  const ensureMounted = () => {
    if (disposed) return;
    const current = registry.getNodes().get(readonlyAtom);
    if (current !== undefined && current === mountedNode) return;
    unmount?.();
    unmount = registry.mount(readonlyAtom);
    mountedNode = registry.getNodes().get(readonlyAtom) ?? null;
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
        untracked(() => batched(() => registry.set(writable, next)));
      });
      return true;
    },
    dispose: () => {
      disposed = true;
      unmount?.();
      unmount = null;
      mountedNode = null;
    },
  });
}
