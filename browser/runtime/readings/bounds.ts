/* A block Leaf bounds (`bound`, or data-bound on an occurrence, painted as
   data-lf-bound) holds its own height and scrolls inside it: the theme bounds whatever
   box wears the mark. Where a view draws the block bounded, this module also makes the
   box a reading region and keeps an `end` bound's place.

   Every block a view draws bounded is a registered reading region
   (`reading-regions.js`), so every question that names the box scrolling a node gets
   the block rather than the page: where a send lands its thread and which box holds a
   control still, where anchor travel reveals a passage, which margin lane clips a
   marker, and whose place continuity records and restores. A scroller page CSS makes is
   none of these; reading-regions.js says what serves it.

   A block names its own region (reading-regions.js, `regionId`): one of the page's own
   document with an id keeps its place across a revision, and any other keeps it while
   it stands.

   A block bounded at its end follows its newest entry: it opens at the end, and what
   arrives there stays in view while the user is at the end. A user who scrolls back
   stays where they stopped, since a log that pulls them down while they are reading an
   earlier line is a log they cannot read; returning to the end resumes following. The
   end keeper every box that follows its end shares does the following
   (dom/scrolling.js, `followEnd`); this module opens the box at its end once it is drawn. The
   place continuity records for a following block is its end (`followingItsEnd`), so a
   revision that restores places leaves it following rather than on the line that was
   at its top.

   A log that drops its first line for each one it gains keeps its height, so its end
   asks for no scroll, but the browser's scroll anchoring would hold the line at its top
   and carry the reader back a line each time. So the box takes no anchoring while the
   reader stands at its end (`anchor`). Away from it, anchoring is what keeps their line.
   A mouse's press on a log at its end, as a drag over its words begins, turns both
   round until the button lifts: anchoring holds the line under the pointer and nothing
   follows. The log then returns to its end, unless the reader scrolled it meanwhile. A
   finger's press doesn't, since iOS can keep its release back.

   The box that scrolls is the bounded element, unless a descendant wears
   `data-lf-bound-box` — a captured document scrolls its listing under a caption that
   stays put, and a feed scrolls its list under its toggle. The first matching box outside
   nested bounds is the region's body, and the bounded host is marked `data-lf-bound-inner`
   so `base.css` moves the bound off the host onto that box.

   The view that draws a bounded block holds it, from the Mount on the block
   (`ReadingRegion`'s `bound`, reading-regions.js): the authored tree for a page's or a
   message's block, the Seat for a widget its declaration bounds, and a widget's own view
   through `asReadingRegion`. The Mount holds the block (`holdBound`) while its view
   bounds it, holding it afresh when the bound changes, and the hold watches the block
   for what it holds, its size and its own hidden state. A `data-lf-bound` no view draws,
   as one a page's script writes, bounds the box in CSS alone. The Mount starts as the
   block's draw commits, before the page paints it, so an `end` log opens at its end
   rather than at its top and then jumping.

   A block in content the browser skips, a hidden tab's panel or a shut disclosure, is
   left without layout reads until it is drawn (lib/shadow-tree.js, `skipped`). Finding
   its end reads layout, which makes the browser style and lay out the hidden subtree
   first; Chromium has left style elsewhere on the page stale after that forced pass.
   Each skipped sync renews the block's size observation, whose first delivery comes once
   the block is drawn and asks again. A bound panel can keep the same box while its hidden
   attribute changes, so that change also asks again. A log that grew while hidden then
   opens on its newest entry. */
import { skipped } from "../lib/shadow-tree.js";
import { sizeObserver } from "../lib/frame-pass.js";
import { inlineStyle, keeps } from "../lib/keeps.js";
import { RUNTIME_PAINT_ATTRIBUTE } from "../base/page-paint.js";
import { onPress } from "../dom/press.js";
import {
  followEnd,
  scrollChoices,
  scrollToEnd,
  steeredSince,
} from "../dom/scrolling.js";
import { marks } from "../state/kernel-facts.js";
import type { EndKeeper } from "../dom/scrolling.js";

const BOUND = marks.bound.attribute;
const BOUNDED = `[${BOUND}]`;
const BOUND_BOX = "data-lf-bound-box";
const BOUND_INNER = RUNTIME_PAINT_ATTRIBUTE.boundInner;
type Held = { bounded: Element; box: Element | null; follow: EndKeeper | null };

// Each hold by the box that scrolls it, while it does.
const byBox = new WeakMap<Element, Held>();

function scrollerOf(bounded: Element) {
  // A bound nested inside this one owns its own scroller, so the search stops at it.
  for (const box of bounded.querySelectorAll(`[${BOUND_BOX}]`))
    if (box.closest(BOUNDED) === bounded) return box;
  return bounded;
}

const heldBy = (box: Element) => {
  const held = byBox.get(box);
  return held?.box === box ? held : null;
};

// Whether the box's bounded block follows its end and the user is there.
export const followingItsEnd = (box: Element) =>
  Boolean(heldBy(box)?.follow?.standsAtEnd());

/** Hold `bounded`, bounded at `bound`, as the header says, until the returned release.
 *  `region` makes the box that scrolls the bound a reading region's body, until the
 *  release it returns. */
export function holdBound(
  bounded: Element,
  bound: string,
  region: (box: Element) => () => void,
) {
  const held: Held = { bounded, box: null, follow: null };
  let stopRegion: (() => void) | null = null;
  let pressed = false;
  const anchor = () => {
    if (held.box)
      inlineStyle(held.box).overflowAnchor = held.follow?.standsAtEnd() ? "none" : "";
  };
  const follow = (box: Element) => {
    held.follow = followEnd(box);
    box.addEventListener("scroll", anchor, { passive: true });
    anchor();
  };
  const stopFollowing = () => {
    held.follow?.stop();
    held.follow = null;
    held.box?.removeEventListener("scroll", anchor);
    anchor();
  };
  const letGo = () => {
    stopFollowing();
    if (held.box && held.box !== bounded) resize.unobserve(held.box);
    stopRegion?.();
    stopRegion = null;
    held.box = null;
  };
  const adopt = (box: Element) => {
    if (box === held.box) return;
    letGo();
    keeps(bounded, BOUND_INNER, box !== bounded ? "" : null);
    resize.observe(box);
    byBox.set(box, held);
    held.box = box;
    stopRegion = region(box);
  };
  // `observed` when the block's own size observer asks, which cannot take a fresh
  // observation of the block: the same delivery would never reach it (dom/reach.js).
  const sync = (observed: boolean) => {
    if (!bounded.isConnected) return;
    const box = scrollerOf(bounded);
    adopt(box);
    if (bounded.hasAttribute("hidden") || skipped(bounded)) {
      if (!observed) {
        resize.unobserve(bounded);
        resize.observe(bounded);
      }
      return;
    }
    if (bound !== "end" || pressed) return;
    // What the log holds changed, or its size: the keeper reads it at once.
    if (held.follow) {
      held.follow.check();
      return anchor();
    }
    // A box under a `display: none` ancestor has no end to open at, so it opens once
    // drawn, when its size observation next asks.
    if (!box.checkVisibility()) return;
    scrollToEnd(box);
    follow(box);
  };
  const resize = sizeObserver(() => sync(true));
  resize.observe(bounded);
  const contents = new MutationObserver((records) => {
    if (
      records.some(
        (record) => record.target === bounded || record.attributeName !== "hidden",
      )
    )
      sync(false);
  });
  // A box that marks itself the bound's box, or a part that takes a bound of its own
  // and with it the box inside it, changes which box scrolls this bound.
  contents.observe(bounded, {
    attributes: true,
    attributeFilter: ["hidden", BOUND_BOX, BOUND],
    childList: true,
    characterData: true,
    subtree: true,
  });
  const stopPresses = onPress(({ pointerType }, path) => {
    const { box } = held;
    if (pointerType !== "mouse" || !box || !path.includes(box)) return;
    if (!held.follow?.standsAtEnd()) return;
    const choices = scrollChoices();
    pressed = true;
    stopFollowing();
    return () => {
      pressed = false;
      if (box !== held.box) return;
      if (steeredSince(choices)) follow(box);
      else sync(false);
    };
  });
  sync(false);
  return () => {
    stopPresses();
    contents.disconnect();
    resize.disconnect();
    letGo();
    keeps(bounded, BOUND_INNER, null);
  };
}
