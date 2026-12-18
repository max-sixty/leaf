/* What tests/browser/navigation/test_panes.py does inside the page. */
import { watchScrollEnds } from "/runtime/check-api.js";

let ended: boolean | null = null;

/** Note when the runtime ends the next scroll of `box` (dom/arrivals.ts,
 *  `watchScrollEnds`), for `scrollEnded`. */
export function hearScrollEnd(box: Element): void {
  ended = false;
  const stop = watchScrollEnds((at) => {
    if (at !== box) return;
    stop();
    ended = true;
  });
}

/** Whether the scroll `hearScrollEnd` waits on has ended. */
export function scrollEnded(): boolean {
  if (ended === null) throw new Error("nothing hears a scroll end");
  return ended;
}
