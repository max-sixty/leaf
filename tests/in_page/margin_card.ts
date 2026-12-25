/* What tests/e2e/browser/margin/card-reply.spec.ts does inside the page: reading the
   margin card's scroller and the room it may take, and failing its reply box. */
import {
  effectiveScroller,
  raiseError,
  watchReadingRegionTransitions,
} from "/runtime/check-api.js";
import { shownWindow } from "/runtime/widget-api.js";

/** Which box scrolls the open margin card's words: its transcript, the page, or the
 *  class of whatever else does. */
export function cardScroller(): string | null {
  const card = document.getElementById("lf-margin-preview");
  if (!card) throw new Error("no margin card is open");
  const list = document.querySelector(".lf-margin-preview .lf-thread-transcript");
  const box = effectiveScroller(card);
  if (list && box === list) return "transcript";
  return box === document.scrollingElement ? "page" : box.className;
}

const shifted: string[] = [];

/** Start recording the reading regions each shift moves, by id; a shift of the
 *  page's band, which moves no region, records nothing. */
export function recordRegionShifts(): void {
  watchReadingRegionTransitions((transition) => {
    if (transition.phase !== "shift") return;
    for (const shift of transition.shifted)
      if (shift.region) shifted.push(shift.region.id);
  });
}

/** The regions shifts have moved since `recordRegionShifts`. */
export function regionShifts(): string[] {
  return shifted;
}

/** Fail the draft `box` belongs to, as the server refusing its writing place would. */
export function failDraft(box: HTMLElement, words: string): void {
  const draft = box.closest<HTMLElement>("[data-lf-draft]")?.dataset.lfDraft;
  if (!draft) throw new Error("the box is in no draft");
  raiseError(words, { subject: draft });
}

/** The window's room beside `card`, 8px in from its edges, across the card's width. */
export function roomBeside(card: HTMLElement): { top: number; bottom: number } {
  const { left, right } = card.getBoundingClientRect();
  const { top, bottom } = shownWindow({ gap: 8, across: { left, right } });
  return { top, bottom };
}
