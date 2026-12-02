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

/** Run `read` outside any enclosing Preact tracking context so pulling a derived
 *  Effect Atom that still delegates to legacy Preact readers cannot leak Preact
 *  dependencies across graphs. */
export const untrackedRead: <T>(read: () => T) => T = untracked;

/** Reader accepted by Effect-native derived helpers, satisfied by both `Atom.make`'s
 *  `get` context and `readAtom` for one-shot reads. */
export type AtomRead = <A>(atom: Atom.Atom<A>) => A;

/** Read `atom` once from `documentRuntime.registry` without subscribing. */
export const readAtom: AtomRead = (atom) => documentRuntime.registry.get(atom);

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
  let disposed = false;
  let mountedNode: unknown = null;
  let unmount: (() => void) | null = null;
  const ensureMounted = () => {
    if (disposed) return;
    const current = registry.getNodes().get(writable);
    if (current !== undefined && current === mountedNode) return;
    unmount?.();
    unmount = registry.mount(writable);
    mountedNode = registry.getNodes().get(writable) ?? null;
  };
  ensureMounted();
  const readonlyAtom: Atom.Atom<T> = Atom.make((get) => get(writable));
  const mirror = signal(0);
  return Object.freeze({
    atom: readonlyAtom,
    read: (): T => {
      void mirror.value;
      return registry.get(writable);
    },
    peek: (): T => registry.get(writable),
    set: (next: T): boolean => {
      ensureMounted();
      if (equals(registry.get(writable), next)) return false;
      batch(() => {
        mirror.value = mirror.peek() + 1;
        untracked(() => Atom.batch(() => registry.set(writable, next)));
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
