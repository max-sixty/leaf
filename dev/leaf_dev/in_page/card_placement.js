/* Compiled from card_placement.ts by build/typescript.mjs; edit that file. */ /* Where `leaf-dev placement cards` aims in a case, and what the tab shows once the
   case's card or comment box has opened (dev/ts/commands/_placement/cards.ts). */
import {
  cardMeasure,
  cardMinimum,
  COMMENT_GAP,
  commentBoundary,
  floatingSelections,
} from "/runtime/annotations/annotation-overlay/check-api.js";
import { resolveAnchor } from "/runtime/check-api.js";
import { readThreads } from "/runtime/threads.js";
import { readAtom } from "/runtime/widget-api.js";
import { quoteRange } from "./quotes.js";



// Where the reader aims: the case's block, and a range over its quoted words.
function aimAt(subject        , quote               ) {
  const block = document.getElementById(subject);
  if (!block) throw new Error(`no element #${subject}`);
  if (!quote) return { block, range: null };
  const range = quoteRange(block, quote);
  if (!range) throw new Error(`“${quote}” is not in #${subject}`);
  return { block, range };
}

/** Scroll the case's quoted words, or its block, to the window's middle, or the block's
 *  top to the window's top where the block is taller than the window. */
export function centre(subject        , quote               )       {
  const { block, range } = aimAt(subject, quote);
  const r = (range ?? block).getBoundingClientRect();
  scrollBy(0, r.top - Math.max(0, (innerHeight - r.height) / 2));
}

/** The first rectangle of the case's quoted words, or of its block. */
export function firstRect(subject        , quote               ) {
  const { block, range } = aimAt(subject, quote);
  const first = (range ?? block).getClientRects()[0];
  if (!first) throw new Error(`#${subject} draws no box`);
  return first.toJSON();
}

/** Select the case's quoted words. */
export function selectQuote(subject        , quote        )       {
  const { range } = aimAt(subject, quote);
  const selection = getSelection();
  if (!selection || !range) throw new Error(`nothing to select in #${subject}`);
  selection.removeAllRanges();
  selection.addRange(range);
}

/** What the tab shows once the surface `selector` names, the card or the comment box,
 *  has opened, read with Leaf's own modules: what Leaf resolves the thread to, the
 *  element where it names one and else the block, or before Send the block and words
 *  the reader aimed at, and the rectangles of its quoted words, the surface, and the
 *  placement boundary and measure the surface stands by. */
export function read(selector        , subject        , quote               ) {
  const box = (r                        ) =>
    r && {
      left: Math.round(r.left),
      top: Math.round(r.top),
      right: Math.round(r.right),
      bottom: Math.round(r.bottom),
    };
  const [thread] = readThreads(readAtom).threads;
  const target = thread?.anchor ? resolveAnchor(thread.anchor) : null;
  const aimed = target ? null : aimAt(subject, quote);
  const words = target
    ? (target.kind === "passage" ? target.segments : []).flatMap((segment) => {
        const range = document.createRange();
        range.setStart(segment.node, segment.start);
        range.setEnd(segment.node, segment.end);
        return [...range.getClientRects()].map(box);
      })
    : [...(aimed?.range?.getClientRects() ?? [])].map(box);
  const surface = document.querySelector             (selector);
  const panel = document.querySelector(".lf-fp-opened");
  const shown =                    (node          ) =>
    node && node.checkVisibility() ? node : null;
  const open = shown(surface);
  // The surface's width with nothing narrowing it: as wide as its words and rows
  // need to stand on one line each.
  const natural = (surface             ) => {
    const style = surface.style,
      saved = [style.width, style.minWidth, style.maxWidth]         ;
    [style.width, style.minWidth, style.maxWidth] = ["max-content", "0px", "none"];
    const width = surface.getBoundingClientRect().width;
    [style.width, style.minWidth, style.maxWidth] = saved;
    return Math.round(width);
  };
  const sides                         = {
    right: "right",
    left: "left",
    bottom: "below",
    top: "above",
  };
  const block = target
    ? target.kind === "element"
      ? target.element
      : target.place
    : aimed?.block;
  return {
    window: [innerWidth, innerHeight],
    scrollY: Math.round(scrollY),
    measure: cardMeasure(),
    gap: COMMENT_GAP,
    boundary: box(commentBoundary()),
    surface: box(open?.getBoundingClientRect()),
    natural: open && natural(open),
    // A card at the width it starts at, the least width or the box's Send opened it
    // from, declares it (`data-lf-widens`) until a message it shows stands tall enough
    // to widen it.
    least: open?.hasAttribute("data-lf-widens") ? cardMinimum() : null,
    // The card's side, or the side in the box's placement (`right-start`).
    side:
      open &&
      (open.getAttribute("data-lf-thread-placement") ??
        sides[open.getAttribute("data-lf-placement")?.split("-")[0] ?? ""] ??
        null),
    // The inline edge the surface stands by, which it widens away from (floating.js,
    // `held`).
    held:
      open &&
      (floatingSelections().find((selection) => selection.floating === open)?.edges
        .left ??
        null),
    panel: box(shown(panel)?.getBoundingClientRect()),
    block: box(block?.getBoundingClientRect()),
    quote: words,
  };
}

/** Whether either a margin thread card or the panel's open thread view is shown. */
export function openThread()          {
  return Boolean(
    document.querySelector(".lf-margin-preview:not([hidden])") ??
    document.activeElement?.closest(".lf-fp-opened"),
  );
}

/** Whether `words` appears in a visible message inside the open margin card transcript. */
export function answerShown(words        )          {
  const transcript = document.querySelector(".lf-margin-preview .lf-thread-transcript");
  const message =
    transcript &&
    [...transcript.querySelectorAll(".lf-msg")].find((n) =>
      (n.textContent ?? "").includes(words),
    );
  if (!transcript || !message?.checkVisibility()) return false;
  const shown = transcript.getBoundingClientRect();
  const box = message.getBoundingClientRect();
  return box.top < shown.bottom && box.bottom > shown.top;
}

/** Scroll a margin marker into the upper third of the window if it is off-screen. */
export function scrollMarkerIntoView(marker         )       {
  const b = marker.getBoundingClientRect();
  if (b.top < 0 || b.bottom > innerHeight) {
    scrollBy(0, b.top - innerHeight / 3);
  }
}
