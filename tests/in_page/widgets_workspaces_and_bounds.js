/* Compiled from widgets_workspaces_and_bounds.ts by build/typescript.mjs; edit that file. */ /* What tests/browser/widgets/test_workspaces_and_bounds.py and its journeys namesake
   do inside the page. */
import { watchScrollEnds } from "/runtime/check-api.js";
import { scrollerFor } from "/runtime/widget-api.js";

/** Scroll `target`'s reading box to its end and measure it against the panel's row,
 *  which a page's end clears only by the end padding its Layout keeps. */
export function clearOfTheBottomChrome(target         )



  {
  const scroller =
    scrollerFor(target) ?? document.scrollingElement ?? document.documentElement;
  scroller.scrollTop = scroller.scrollHeight;
  const panelRow = document.querySelector(".lf-fp-row");
  if (!panelRow) throw new Error("the panel draws no row");
  const row = panelRow.getBoundingClientRect().top;
  const { bottom } = target.getBoundingClientRect();
  return { bottom, row, clear: bottom <= row + 1 };
}

let wheelEnded = false;

/** Empty `log` and refill it with its entries as the user's next wheel over it is
 *  heard, inside the scroll that wheel starts, and note when that scroll ends
 *  (`wheelScrollEnded`). */
export function refillOnWheel(log         )       {
  wheelEnded = false;
  log.addEventListener(
    "wheel",
    async () => {
      const entries = [...log.children];
      log.replaceChildren();
      await Promise.resolve();
      log.append(...entries);
    },
    { once: true, passive: true },
  );
  const stop = watchScrollEnds((box) => {
    if (box !== log) return;
    stop();
    wheelEnded = true;
  });
}

/** Whether the scroll of the wheel `refillOnWheel` waits on has ended. */
export function wheelScrollEnded()          {
  return wheelEnded;
}
