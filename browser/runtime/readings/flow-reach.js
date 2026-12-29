/* Compiled from flow-reach.ts by build/typescript.mjs; edit that file. */ /* How far the blocks in a flow break out of the column (layouts.css, "Breakouts").

   A flow's box grows round the blocks breaking out of it, so its focus ring, the bar
   beside it and every other mark on it enclose them. How wide a block comes to is the
   browser's to say: a table is as wide as its columns, a screenshot pair as its
   captures. A parent's style can't read a child's width, so this module writes each
   flow the width of its widest block in px (`data-lf-reach`), and the sheet turns that
   into room on each side. The flow's content box stays at the prose whatever its reach,
   so writing it moves nothing on the page and no block's width answers it.

   A block in a flow standing in another counts toward both. One out of sight, in a
   closed disclosure or another view, reaches nowhere; a disclosure closing tells size
   observers nothing, so its `toggle` is heard too. */
import { watchArrivals } from "../dom/arrivals.js";
import { nextRender, sizeObserver } from "../lib/frame-pass.js";
import { layoutPx } from "../lib/keeps.js";
import { layoutChanged } from "../lib/widget-events.js";
import { PAGE_PAINT_ATTRIBUTE } from "../base/page-paint.js";
import { marks } from "../state/kernel-facts.js";

const FLOW = marks.flow.attribute;
const SPACE = marks.space.attribute;
const REACH = PAGE_PAINT_ATTRIBUTE.reach;

export function watchFlowReach() {
  const widths = new Map                 ();
  let reaches = new Map                 ();
  let owed = false;
  // A flow resized in the delivery that reads its blocks would owe its own observers a
  // size the browser has passed, so it is written in the next frame.
  const owe = () => {
    if (owed) return;
    owed = true;
    nextRender(() => {
      owed = false;
      const widest = new Map                 ();
      for (const [block, width] of widths) {
        const reach = block.checkVisibility() ? width : 0;
        for (
          let flow = block.parentElement;
          flow?.hasAttribute(FLOW);
          flow = flow.parentElement
        )
          widest.set(flow, Math.max(reach, widest.get(flow) ?? 0));
      }
      const last = reaches;
      reaches = new Map([...widest].map(([flow, width]) => [flow, layoutPx(width)]));
      for (const flow of new Set([...last.keys(), ...reaches.keys()])) {
        const reach = reaches.get(flow);
        if (reach === last.get(flow)) continue;
        if (reach === undefined) flow.removeAttribute(REACH);
        else flow.setAttribute(REACH, reach);
        // The flow's content box, which size observers read, hasn't moved.
        layoutChanged(flow);
      }
    });
  };
  const sizes = sizeObserver((entries) => {
    for (const { target, borderBoxSize } of entries)
      widths.set(target, borderBoxSize[0] .inlineSize);
    owe();
  });
  document.addEventListener("toggle", owe, true);
  watchArrivals(`[${FLOW}] > :is([${SPACE}], pre, table)`, [SPACE], {
    arrive: (block) => sizes.observe(block),
    leave: (block) => {
      sizes.unobserve(block);
      widths.delete(block);
      owe();
    },
  });
}
