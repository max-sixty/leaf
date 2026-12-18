/* Compiled from widgets_workspaces_and_bounds.ts by build/typescript.mjs; edit that file. */ /* What tests/browser/widgets/test_workspaces_and_bounds.py and its journeys namesake
   do inside the page. */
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
