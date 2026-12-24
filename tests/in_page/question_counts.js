/* Compiled from question_counts.ts by build/typescript.mjs; edit that file. */ /* The publisher's own question reading, which the tabbed view's Done list and the `q`
   walk select from. */
import { readApplication } from "/runtime/check-api.js";

/** How many of the page's widget questions are answered, as "answered/total". Before
 *  the page has admitted a state answer the reading is empty, which is no count at
 *  all: null. */
export function questionsAnswered()                {
  const application = readApplication();
  if (application.effective.phase !== "ready") return null;
  const items = application.effective.work;
  const all = items.all.filter((item) => item.source.kind === "widget");
  const unanswered = items.unanswered.filter((item) => item.source.kind === "widget");
  return `${all.length - unanswered.length}/${all.length}`;
}

/** Whether the reading holds `answered` ("answered/total"). */
export function holdsAnswered(answered        )          {
  return questionsAnswered() === answered;
}
