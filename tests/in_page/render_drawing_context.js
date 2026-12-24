/* Compiled from render_drawing_context.ts by build/typescript.mjs; edit that file. */ /* What tests/e2e/browser/render-drawing-context.spec.ts reads inside the page. */
import { readApplication } from "/runtime/check-api.js";

/** How many threads the page reads as waiting on the user (`questions`). */
export function threadsOnUser()         {
  return readApplication().effective.work_lists.questions.filter(
    (item) => item.subject.kind === "thread",
  ).length;
}
