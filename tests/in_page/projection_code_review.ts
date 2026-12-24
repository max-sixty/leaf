/* What tests/e2e/browser/projection/code-review.spec.ts reads inside the page. */
import {
  COMMENT_GAP,
  markRoom,
  subjectGap,
} from "/runtime/annotations/annotation-overlay/check-api.js";

/** How far below `subject`'s box a card under it stands clear: the room its mark takes
 *  there and the gap a comment keeps from its subject (comment-placement.ts,
 *  `subjectGap`). */
export function roomBelow(subject: Element): number {
  return subjectGap(
    markRoom(subject, subject.getBoundingClientRect(), COMMENT_GAP),
    "bottom",
  );
}
