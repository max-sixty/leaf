/* Compiled from state-atom.ts by build/typescript.mjs; edit that file. */ /* Leaf's atoms in the document's shared `AtomRegistry`: the state atom, which holds a
   value Leaf sets as a whole, and the invalidation (below), through which a reading
   follows a fact it reads where it stands.

   A reader follows a state atom through `get`, or reads it once with `readAtom`; the
   code that writes it reads it with `peek`. A write commits inside `Atom.batch`, and an
   unchanged write (`equals`, default `Object.is`) notifies no one.
   The exposed `atom` is the written atom itself, typed `Atom.Atom` so that the type
   checker refuses any write but the handle's `set`. A reading that reads it through
   `get` reads a write at once, even inside the batch the write joined. A reading of
   that reading can still hold the old value until the outermost batch commits. A
   combinator that copies an atom, such as `Atom.keepAlive` or `Atom.withEquality`,
   copies its state too: the copy is a second node that `set` never writes, so derive a
   reading with `Atom.make` instead. Custom `equals` predicates must be reflexive
   (`equals(x, x) === true`), matching `Atom.make`'s `Object.is` check. */
import {
  Atom,
  AtomRegistry,
  Effect,
  Option,
  Scheduler,
  Stream,
} from "/vendor/effect-ui.js";
import { documentRuntime, syncScheduler } from "./effect-runtime.js";

/** Reader accepted by Effect-native derived helpers, satisfied by both `Atom.make`'s
 *  `get` context and `readAtom` for one-shot reads. */


/** Read `atom` once from `documentRuntime.registry` without subscribing. */
export const readAtom           = (atom) => documentRuntime.registry.get(atom);

/** Gives the first reading of `read` that isn't null, read now and again as
 *  what it reads changes, as a wait for the box to stand a node, or the card a thread, does. */
export const firstReading =    (
  read                             ,
  registry                            = documentRuntime.registry,
)                   =>
  Atom.toStream(Atom.make(read)).pipe(
    Stream.filter((next) => next !== null),
    Stream.runHead,
    Effect.map(Option.getOrThrow),
    Effect.provideService(Scheduler.Scheduler, syncScheduler),
    Effect.provideService(AtomRegistry.AtomRegistry, registry),
  );
/** `firstReading` as a promise, for a caller outside an Effect. */
export const until =    (
  read                             ,
  registry                            ,
)             => firstReading(read, registry).pipe(Effect.runPromise);






/** A state atom as its readers have it: the module that makes it keeps `set`, and changes
 *  it through operations of its own. */








export function createStateAtom   (
  initial   ,
  options                  = {},
)               {
  const state = stateOf(Atom.make   (initial), options);
  // The atom stays mounted, and its value with it, until `dispose`: a reader that reads
  // it once looks at its value rather than building a node and dropping it.
  const dispose = (options.registry ?? documentRuntime.registry).mount(state.atom);
  return Object.freeze({ ...state, dispose });
}

/** The state atom of `writable`, which its writer reads with `peek` and sets with
 *  `set`, as `createStateAtom`'s, for a value an imperative owner keeps elsewhere than
 *  in memory, such as an entry of the tab's store (state/storage.js, `tabEntry`). The
 *  entry keeps itself alive, so the handle mounts nothing, and another handle on the
 *  same entry adds no node or listener. */
export function stateOf          (
  writable                     ,
  { equals = Object.is, registry = documentRuntime.registry }                     = {},
)                    {
  return Object.freeze({
    atom: writable,
    peek: ()    => registry.get(writable),
    set: (next   )          => {
      if (equals(registry.get(writable), next)) return false;
      Atom.batch(() => registry.set(writable, next));
      return true;
    },
  });
}

/** A state atom that goes back to `initial` whenever the reading `on` changes. */
export const stateUntil =    (
  on                    ,
  initial   ,
  options                  ,
)                 =>
  stateOf(
    Atom.writable      (
      (get) => {
        get(on);
        return initial;
      },
      (ctx, next) => ctx.setSelf(next),
    ),
    options,
  );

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
   `Atom.batch`. So a move that no reading follows builds no registry node and
   schedules no eviction, however often its event fires, as `input` does on each
   keystroke in a field nobody reads; a reading that starts later asks for the fact
   anyway. An invalidation that an event moves (`eventInvalidation`) listens for the
   event only while the registry holds its node.

   A fact held for each of many things, such as what the page draws at each element or
   where each thread stands, is followed by key instead, through the document's keyed
   invalidation (Effect's `Reactivity`, one per document beside its registry): a reading
   registers the keys it read (`followKeys`), the owner of the facts invalidates the
   keys a change touched (`invalidateKeys`), and only the readings registered under
   those keys read again. A key no reading registered costs a lookup, and no atom stands
   for it. An element is its own key, for what Leaf learns of it; a key that names
   something else is a string that says what it names. */


/** One atom per object, as `Atom.family` gives one per argument, holding each object
 *  weakly. `Atom.family` holds its arguments until the garbage collector has taken the
 *  atom and its finalizer has run, so an element it keys outlives its removal from the
 *  page by a collection at least; this family's atom goes with its element. */
export function weakFamily                     (make               ) {
  const made = new WeakMap      ();
  return (key   )    => {
    let atom = made.get(key);
    if (atom === undefined) made.set(key, (atom = make(key)));
    return atom;
  };
}

/** A new invalidation, which nothing follows until a reading reads it through `get`. */
export const invalidation = ()               => Atom.make(0);

/** Have every reading that follows `moved` read again. */
export function invalidate(moved              ) {
  const { registry } = documentRuntime;
  if (registry.getNodes().has(moved))
    Atom.batch(() => registry.update(moved, (n) => n + 1));
}

/** An invalidation that moves at each `type` event on `target`, listening while the
 *  registry holds its node, as Effect's `windowFocusSignal` does: while a reading
 *  follows it, and until the eviction a one-shot read schedules. The listener joins the
 *  event's listeners as the node is built, so a listener for the same event added
 *  earlier runs before the invalidation moves. Code in such a listener reads the fact by
 *  calling its reading with `readAtom`, which asks the DOM, rather than through an atom
 *  that keeps a reading of it. With `own`, only an event dispatched at `target` itself
 *  moves it, not one that bubbles to it from below. */
export const eventInvalidation = (
  target             ,
  type        ,
  own = false,
)                    =>
  Atom.make((get) => {
    let moves = 0;
    const moved = (event       ) => {
      if (!own || event.target === target) Atom.batch(() => get.setSelf(++moves));
    };
    target.addEventListener(type, moved);
    get.addFinalizer(() => target.removeEventListener(type, moved));
    return moves;
  });

/** Has the reading `get` belongs to read again once any of `keys` is invalidated
 *  (`invalidateKeys`), for as long as that reading stands; a read made once
 *  (`readAtom`) registers nothing. */
export function followKeys(get          , keys                    ) {
  if (!("addFinalizer" in get) || !keys.length) return;
  const reading = get                    ;
  reading.addFinalizer(
    documentRuntime.reactivity.registerUnsafe(keys, () => reading.refreshSelf()),
  );
}

/** Has every reading registered under any of `keys` read again, in one batch. */
export function invalidateKeys(keys                   ) {
  const touched = [...keys];
  if (touched.length)
    Atom.batch(() => documentRuntime.reactivity.invalidateUnsafe(touched));
}
