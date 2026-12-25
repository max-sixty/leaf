/* What tests/e2e/browser/widgets/workspaces-and-bounds.spec.ts and its journeys namesake
   do inside the page. */
import { heldPanes } from "/probes/layout.js";
import { watchScrollEnds } from "/runtime/check-api.js";
import { scrollerFor } from "/runtime/widget-api.js";
import { shownBandTop, shownTop } from "./shown_geometry.js";

/** Scroll `target`'s reading box to its end and measure it against the panel's row,
 *  which a page's end clears only by the end padding its Layout keeps. */
export function clearOfTheBottomChrome(target: Element): {
  bottom: number;
  row: number;
  clear: boolean;
} {
  const scroller = scrollerFor(target);
  scroller.scrollTop = scroller.scrollHeight;
  const panelRow = document.querySelector(".lf-fp-row");
  if (!panelRow) throw new Error("the panel draws no row");
  const row = panelRow.getBoundingClientRect().top;
  const { bottom } = target.getBoundingClientRect();
  return { bottom, row, clear: bottom <= row + 1 };
}

/** Each grid of panes the render check reads a workspace as showing (`heldPanes`,
 *  probes/layout.js): its opening tag, whether it is told the height it fills, how many
 *  panes it holds, and the most of them side by side. */
export function paneGrids(): {
  at: string;
  held: boolean;
  panes: number;
  beside: number;
}[] {
  return heldPanes().map(({ at, held, panes, beside }) => ({
    at,
    held,
    panes,
    beside,
  }));
}

let wheelEnded = false;

/** Empty `log` and refill it with its entries as the user's next wheel over it is
 *  heard, inside the scroll that wheel starts, and note when that scroll ends
 *  (`wheelScrollEnded`). */
export function refillOnWheel(log: Element): void {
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
export function wheelScrollEnded(): boolean {
  return wheelEnded;
}

/** In one reading: the top of the band `body` shows of what it scrolls (`shownBand`),
 *  the top of the element `cell` names, and the top of what of it the user sees
 *  (`shownRect`). */
export function cellUnderBand(
  body: Element,
  cell: string,
): { band: number | null; cell: number; shown: number | null } {
  const element = document.getElementById(cell);
  if (!element) throw new Error(`no #${cell} on the page`);
  return {
    band: shownBandTop(body),
    cell: element.getBoundingClientRect().top,
    shown: shownTop(element),
  };
}
