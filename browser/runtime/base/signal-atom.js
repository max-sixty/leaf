/* Compiled from signal-atom.ts by build/typescript.mjs; edit that file. */ /* Adapts a legacy Preact-signal getter into a read-only Effect Atom.

   Subscribes to the getter's Preact signal dependencies for the Atom node's
   lifetime inside `AtomRegistry` and disposes the Preact effect when the node
   is invalidated or removed (including `documentRuntime.close()`). Consumers
   read and compose the resulting Atom in Effect's reactive graph without
   importing `signals-core`, and each adapter disappears as its producer moves
   to Effect Atoms. */
import { Atom } from "/vendor/effect-ui.js";
import { effect, untracked } from "/vendor/signals-core.js";

/** Wrap a synchronous Preact-signal getter `read` as a read-only Effect Atom. */
export function atomFromSignal   (read         )               {
  return Atom.readable((get) => {
    let initialized = false;
    let current    ;
    // Create the subscription untracked so pulling a cold Atom inside a legacy
    // Preact computed or effect never leaks dependencies across graphs.
    const stop = untracked(() =>
      effect(() => {
        const next = read();
        if (!initialized) {
          current = next;
          initialized = true;
        } else {
          // Run Atom propagation untracked so any legacy Preact signal read by
          // downstream Atom derivations or synchronous subscribers cannot leak
          // into this Preact effect's dependency set.
          untracked(() => get.setSelf(next));
        }
      }),
    );
    get.addFinalizer(stop);
    return current;
  });
}
