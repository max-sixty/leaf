/* Compiled from batched.ts by build/typescript.mjs; edit that file. */ /* Leaf's batches of writes, and the passes a publication owes elements, run as the
   outermost batch returns.

   Leaf makes its writes to the document's registry inside `batched`, which opens one
   Effect batch: what the writes move is rebuilt, and every listener hears it, before
   that batch returns. A listener that owes an element an update queues it here
   (`owe`). As the outermost `batched` returns, Leaf runs every host's pass queued, each
   setting an element's bound inputs and then its `state` (host/element-integration.js,
   `draw`), in rendered order, a parent before what it holds. It runs them again for
   the passes their own sets owe until none is left, and only then gives each widget
   whose props moved its props in one pass (effect-widget.js), again in rendered order,
   and runs host passes again if those owe any. So a widget is given what a publication
   moves in one set of props, even where a later pass of the same publication moves it
   again, as a producer's pass setting the value a widget reads does. All of it runs
   before the publication returns. A later pass of one kind for an element replaces an
   earlier one.

   An update owed outside any `batched`, as a page script's set of a widget's property
   is, runs at once. So does one owed inside a batch a caller opens with `Atom.batch`
   around Leaf's writes: each listener's passes run as that listener's own draw
   returns, in the order the listeners hear the batch, and a widget may be given more
   than one set of props. */
import { Atom } from "/vendor/effect-ui.js";
import { untracked } from "/vendor/signals-core.js";
import { byRenderedOrder } from "../lib/shadow-tree.js";


const owing = { host: new Map               (), props: new Map               () };
// The `batched` calls and the run of owed passes under way in this stack.
let depth = 0;

/** Make `writes` in one batch, then run the passes it owes elements. */
export function batched   (writes         )    {
  let result    ;
  depth++;
  try {
    Atom.batch(() => {
      result = writes();
    });
  } finally {
    if (--depth === 0) runOwed();
  }
  return result;
}

/** Owe `element` its `kind` of pass, run once the publication under way has made all
 *  it makes, or at once outside any. */
export function owe(element         , kind                    , pass      ) {
  if (depth === 0) untracked(pass);
  else owing[kind].set(element, pass);
}

function runOwed() {
  depth++;
  try {
    for (;;) {
      const queue = owing.host.size ? owing.host : owing.props;
      if (!queue.size) return;
      const passes = byRenderedOrder([...queue], ([element]) => element);
      queue.clear();
      // One batch, so what a pass's sets move is heard once the round returns.
      Atom.batch(() =>
        untracked(() => {
          for (const [, pass] of passes) pass();
        }),
      );
    }
  } finally {
    depth--;
  }
}
