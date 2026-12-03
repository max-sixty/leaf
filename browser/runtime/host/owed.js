/* Compiled from owed.ts by build/typescript.mjs; edit that file. */ /* The passes a publication owes elements, run once it has moved everything it moves.

   Every update Leaf makes to an element waits here, except the pass that connects it
   and the one an `lf-connect` asks for: the host's pass, which sets the element's
   bound inputs and then its `state` (host/element-integration.js, `draw`), and a
   widget's own pass, which gives its root its props once a set of `state` or a
   property, or a new reading of its inputs, has moved them (effect-widget.js). Each
   element's passes wait under the element, the host's before the widget's, and `owed`
   moves inside the batch that owes them, so its subscriber runs after every listener
   the publication reached, and runs the passes in rendered order, still before the
   publication returns. The passes run in one batch, as a draw does, so what their own
   sets owe runs once they return: the host's pass sets a widget's bound property and
   its `state`, and the widget's pass then gives its root both in one set of props. A
   later pass of either kind for an element replaces an earlier one of the same kind.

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


const owing                                              = new Map();
const owed = Atom.make(0);
documentRuntime.registry.subscribe(owed, () => {
  if (!owing.size) return;
  const passes = byRenderedOrder([...owing], ([element]) => element);
  owing.clear();
  Atom.batch(() =>
    untrackedRead(() => {
      for (const [, { host, props }] of passes) {
        host?.();
        props?.();
      }
    }),
  );
});

/** Owe `element` its pass of `kind` once the publication under way returns. */
export function owe(element         , kind                  , pass      ) {
  owing.set(element, { ...owing.get(element), [kind]: pass });
  Atom.batch(() => documentRuntime.registry.update(owed, (n) => n + 1));
}
