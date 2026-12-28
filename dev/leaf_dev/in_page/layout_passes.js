/* Compiled from layout_passes.ts by build/typescript.mjs; edit that file. */ /* A page's layout changing, and the margin's passes over it: `lf-layout`, with which a
   widget or a page script says an element's layout changed (lib/widget-events.ts,
   `LAYOUT`), and `marginLaidOut`, with which the margin says it has laid out its rows
   (annotations/page-geometry.ts). The module counts the margin's passes from its import,
   which the first call makes. */
import { documentRuntime, invalidate, marginLaidOut } from "/runtime/check-api.js";
import { layoutChanged } from "/runtime/lib/widget-events.js";

// Say `element`'s layout changed, bubbling and composed, as a widget says it.
export { layoutChanged };

let passes = 0;
documentRuntime.registry.subscribe(marginLaidOut, () => {
  passes += 1;
});

/** Run `then` as the margin's next pass ends, in the task that says it ended. */
export function afterPass(then            )       {
  const stop = documentRuntime.registry.subscribe(marginLaidOut, () => {
    stop();
    then();
  });
}

/** A promise that settles as the margin's next pass ends. */
export const nextPass = () => new Promise      ((done) => afterPass(done));

/** Count the margin's passes from here on, for `passesCounted`. */
export function countPasses()       {
  passes = 0;
}

/** How many passes the margin has made since `countPasses` or `layOut`. */
export function passesCounted()         {
  return passes;
}

/** Say the page's layout changed, from its body, as a widget says of its own, so the
 *  margin lays its rows out again, counting its passes from here (`passesCounted`). */
export function layOut()       {
  passes = 0;
  layoutChanged(document.body);
}

/** Say the margin laid out its rows, as it says once a pass ends, so what listens for
 *  its passes reads again without one. */
export function sayPass()       {
  invalidate(marginLaidOut);
}
