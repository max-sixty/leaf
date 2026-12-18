/* Compiled from render_send_placement.ts by build/typescript.mjs; edit that file. */ /* What tests/browser/test_render_send_placement.py and its journeys namesake read
   inside the page. */
import {
  COMMENT_GAP,
  commentBoundary,
} from "/runtime/annotations/annotation-overlay/check-api.js";

/** The room the page's comment boundary leaves a comment box in the window
 *  (comment-placement.ts, `commentBoundary`), and the gap the box keeps from its
 *  passage. */
export function commentRoom()




  {
  const { top, bottom, height } = commentBoundary();
  return { top, bottom, height, gap: COMMENT_GAP };
}
