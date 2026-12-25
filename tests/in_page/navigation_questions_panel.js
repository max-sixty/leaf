/* Compiled from navigation_questions_panel.ts by build/typescript.mjs; edit that file. */ /* What tests/e2e/browser/navigation/questions-panel.spec.ts reads inside the page. */
import {
  conversationsAbout,
  partOver,
  readAtom,
  seenRect,
} from "/runtime/check-api.js";
import { inlineText } from "/runtime/lib/inline.js";
import { nameOf } from "/runtime/widget-api.js";

const byId = (id        ) => {
  const element = document.getElementById(id);
  if (!element) throw new Error(`no #${id} on the page`);
  return element;
};

/** Whether placement puts `counts` open conversations about the elements `ids` names,
 *  in order: for a heading, about the part it heads. */
export function conversationsAre(
  ids                   ,
  counts                   ,
)          {
  return ids.every(
    (id, at) => (conversationsAbout(readAtom, byId(id))?.threads ?? 0) === counts[at],
  );
}

/** Whether the part of the page the element `selector` finds stands in is named
 *  `name`, as a thread on its words names its place. */
export function partIs(selector        , name        )          {
  const words = document.querySelector(selector);
  if (!words) throw new Error(`nothing on the page matches ${selector}`);
  const part = partOver(readAtom, words);
  return (part ? inlineText(nameOf(readAtom, part)) : "") === name;
}

/** How much of `element` the user sees, as a share of its box, with whatever covers it
 *  taken away (dom/geometry.ts, `seenRect`). */
export function seenShare(element         )         {
  const box = element.getBoundingClientRect();
  const seen = seenRect(element, new Map());
  return seen
    ? ((seen.right - seen.left) * (seen.bottom - seen.top)) / (box.width * box.height)
    : 0;
}
