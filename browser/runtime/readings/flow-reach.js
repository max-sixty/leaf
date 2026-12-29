/* Compiled from flow-reach.ts by build/typescript.mjs; edit that file. */ /* How far the blocks in a flow break out of the column (layouts.css, "Breakouts").

   A flow's box grows round the blocks breaking out of it, so its focus ring, the bar
   beside it and every other mark on it enclose them. How wide a block comes to is the
   browser's to say: a table is as wide as its columns, a screenshot pair as its
   captures. A parent's style can't read a child's width, so this module marks each flow
   holding such a block (`data-lf-reach`) and writes the width of its widest one into the
   flow's style (`--lf-reach`), and the sheet turns that into room on each side. The
   flow's content box stays at the prose whatever its reach, so writing it moves nothing
   on the page and no block's width answers it.

   A block in a flow standing in another counts toward both. One out of sight, in a
   closed disclosure or another view, reaches nowhere; a disclosure closing tells size
   observers nothing, so its `toggle` is heard too. */
import { frameFor, watchArrivals } from "../dom/arrivals.js";
import { sizeObserver } from "../lib/frame-pass.js";
import { inlineStyle, keeps, layoutPx } from "../lib/keeps.js";
import { layoutChanged } from "../lib/widget-events.js";
import { PAGE_PAINT_ATTRIBUTE } from "../base/page-paint.js";
import { marks } from "../state/kernel-facts.js";

const FLOW = marks.flow.attribute;
const SPACE = marks.space.attribute;
const REACH = PAGE_PAINT_ATTRIBUTE.reach;
const BLOCK = `[${FLOW}] > :is([${SPACE}], pre, table)`;

export function watchFlowReach() {
  const widths = new Map                 ();
  let marked = new Set         ();
  // A flow resized in the delivery that reads its blocks would owe its own observers a
  // size the browser has passed, so it is written in the next frame.
  const owe = frameFor(document.documentElement, () => {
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
    const flows = new Set([...marked, ...widest.keys()]);
    marked = new Set(widest.keys());
    for (const flow of flows) {
      const width = widest.get(flow);
      const reach = width === undefined ? "" : layoutPx(width);
      const style = inlineStyle(flow);
      // Read off the flow, since a revision that rewrites its style takes the width away.
      if (style.getPropertyValue("--lf-reach") === reach) continue;
      keeps(flow, REACH, reach ? "" : null);
      style.setProperty("--lf-reach", reach);
      // The flow's content box, which size observers read, hasn't moved.
      layoutChanged(flow);
    }
  });
  const sizes = sizeObserver((entries) => {
    for (const { target, borderBoxSize } of entries) {
      const width = borderBoxSize[0] .inlineSize;
      if (width === widths.get(target)) continue;
      widths.set(target, width);
      owe();
    }
  });
  document.addEventListener(
    "toggle",
    ({ target }) => {
      if (target instanceof HTMLDetailsElement && target.querySelector(BLOCK)) owe();
    },
    true,
  );
  watchArrivals(BLOCK, [SPACE], {
    // A block moved to another flow can keep its width, so its arrival asks too.
    arrive: (block) => {
      sizes.observe(block, { box: "border-box" });
      owe();
    },
    leave: (block) => {
      sizes.unobserve(block);
      widths.delete(block);
      owe();
    },
  });
}
