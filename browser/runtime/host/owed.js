/* Compiled from owed.ts by build/typescript.mjs; edit that file. */ /* The draws a publication owes elements, run once it has moved everything it moves.

   A host's pass owes an element its `state` (host/element-integration.js, `draw`); a
   widget whose inputs moved owes itself its props (effect-widget.js). Each element's
   pass waits here, the host's and the widget's under the element, and `owed` moves
   inside the batch that owes them. Effect notifies a batch's subscribers in the order
   their atoms moved, so `owed`'s subscriber runs after every draw and every inputs
   reading the same publication moved, and runs the passes in rendered order, still
   before the publication returns. So an element whose inputs and `state` one
   publication moves is given both by one set of its props: the host's pass sets the
   `state` with the new inputs already read, and the widget's pass then finds nothing
   new to give. Effect offers no hook for the end of a batch, so this one subscriber,
   which keeps `owed`'s node, is how a pass waits for its turn. The passes run in one
   batch, as a draw does, so what their setters move draws after them. A later pass of
   either kind for an element replaces an earlier one of the same kind. */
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
