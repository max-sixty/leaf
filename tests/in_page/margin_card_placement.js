/* Compiled from margin_card_placement.ts by build/typescript.mjs; edit that file. */ /* What tests/e2e/browser/margin/card-placement.spec.ts and its journeys namesake read
   inside the page: the gap a card keeps from what it is about, and its least width. */
import {
  cardMinimum,
  COMMENT_GAP,
  markRoom,
  subjectGap,
} from "/runtime/annotations/annotation-overlay/check-api.js";

/** The gap a card at the right of the element `id` keeps from it, which counts the
 *  room the element's own marks take there (comment-placement.ts, `subjectGap`). */
export function gapRightOf(id        )         {
  const subject = document.getElementById(id);
  if (!subject) throw new Error(`no element #${id}`);
  return subjectGap(
    markRoom(subject, subject.getBoundingClientRect(), COMMENT_GAP),
    "right",
  );
}

/** The least width a card keeps, in pixels (`--lf-thread-card-min`). */
export function leastWidth()         {
  return cardMinimum();
}
