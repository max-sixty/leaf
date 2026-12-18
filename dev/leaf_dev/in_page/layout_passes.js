/* Compiled from layout_passes.ts by build/typescript.mjs; edit that file. */ /* A page's layout changing, and the margin's passes over it: `lf-layout`, with which a
   widget or a page script says an element's layout changed (lib/widget-events.ts,
   `LAYOUT`), and `lf-margin-layout`, with which the margin says it has laid out its rows
   (annotation-overlay/margin-layout.ts). The module counts the margin's passes from its
   import, which the first call makes. */
import { layoutChanged } from "/runtime/lib/widget-events.js";

// Say `element`'s layout changed, bubbling and composed, as a widget says it.
export { layoutChanged };

const PASS = "lf-margin-layout"                                 ;

let passes = 0;
let laid = false;
document.addEventListener(PASS, () => {
  passes += 1;
  laid = true;
});

/** Run `then` as the margin's next pass ends, in the task that says it ended. */
export function afterPass(then            )       {
  document.addEventListener(PASS, () => then(), { once: true });
}

/** A promise that settles as the margin's next pass ends. */
export const nextPass = () => new Promise      ((done) => afterPass(done));

/** Count the margin's passes from here on, for `passesCounted`. */
export function countPasses()       {
  passes = 0;
}

/** How many passes the margin has made since `countPasses`. */
export function passesCounted()         {
  return passes;
}

/** Say the page's layout changed, from its body, as a widget says of its own, so the
 *  margin lays its rows out again; `laidOut` says when it has. */
export function layOut()       {
  laid = false;
  layoutChanged(document.body);
}

/** Note the margin's next pass, for `laidOut`, without asking for one. */
export function awaitPass()       {
  laid = false;
}

/** Whether the margin has made a pass since `layOut` or `awaitPass`. */
export function laidOut()          {
  return laid;
}

/** Say the margin laid out its rows, as it says once a pass ends, so what listens for
 *  its passes reads again without one. */
export function sayPass()       {
  document.dispatchEvent(new CustomEvent(PASS));
}
