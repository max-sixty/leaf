/* Compiled from owed.ts by build/typescript.mjs; edit that file. */ /* The host's passes a publication owes elements, run in rendered order once it has
   moved everything it moves.

   A host's pass sets an element's bound inputs and then its `state`
   (host/element-integration.js, `draw`). Every pass but the one a connection or an
   `lf-connect` draws waits here, and `owed` moves inside the batch that owes it, so
   `owed`'s subscriber runs after every listener the publication reached, and runs the
   passes in rendered order, a parent before what it holds, still before the publication
   returns. The passes run in one batch, as a draw does, so a pass that their own sets
   owe runs once they return, in a round of its own. A later pass for an element
   replaces an earlier one.

   Effect promises only that a batch's listeners hear of it once its callback returns,
   and offers no hook for the end of a batch. That a batch begun inside one of those
   listeners joins the batch being committed, so that `owed`'s subscriber runs after
   the rest of its listeners rather than at once, is how Effect 4.2's registry orders a
   batch (`AtomRegistry.ts`, `batch`), not a promise of it; tests/runtime/owed.test.mjs
   fails where it no longer holds. */
import { Atom } from "/vendor/effect-ui.js";
import { documentRuntime } from "../base/effect-runtime.js";
import { untrackedRead } from "../base/state-atom.js";
import { byRenderedOrder } from "../lib/shadow-tree.js";

const owing                           = new Map();
const owed = Atom.make(0);
documentRuntime.registry.subscribe(owed, () => {
  if (!owing.size) return;
  const passes = byRenderedOrder([...owing], ([element]) => element);
  owing.clear();
  Atom.batch(() =>
    untrackedRead(() => {
      for (const [, pass] of passes) pass();
    }),
  );
});

/** Owe `element` its host's `pass` once the publication under way returns. */
export function owe(element         , pass            ) {
  owing.set(element, pass);
  Atom.batch(() => documentRuntime.registry.update(owed, (n) => n + 1));
}
