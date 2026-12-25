/* Compiled from render_pages.ts by build/typescript.mjs; edit that file. */ /* What tests/browser/test_render_pages.py does inside the page. */
import { stand } from "../../dev/leaf_dev/in_page/contributions.js";
import {
  capturePlace,
  layoutBox,
  readApplication,
  readingRegionFor,
} from "/runtime/check-api.js";
import { offerActionElement } from "/runtime/lib/controls.js";

/** Stand one margin entry labelled `label` on `target`, as a package's contribution
 *  does, keyed `review-capture`. */
export function offerReview(target         , label        )       {
  stand("review-capture", target, {
    entries: [{ key: "review", glyph: "R", label }],
  });
}

/** The id of the box the page lays its work out in now (readings/passages.ts,
 *  `layoutBox`): the visible layout box a layout shell holds, else `main`. */
export function layoutBoxId()                {
  return layoutBox()?.id ?? null;
}

/** The id of the body of the reading region `host` holds, or null where it holds
 *  none. */
export function regionBody(host         )                {
  return readingRegionFor(host)?.body.id ?? null;
}

/** The passage the page's place stands at now (readings/reading-place.ts): its quote
 *  and how far its top stands below the top of the landing band, or nulls where the
 *  place names no passage. */
export function place()                                               {
  const captured = capturePlace();
  return { quote: captured?.quote ?? null, top: captured?.quoteTop ?? null };
}

/** The face of a word press Leaf builds by role, as a widget builds one
 *  (`offerActionElement`), added to `main`: its font family and size. */
export function leafPressType()                   {
  const main = document.querySelector("main");
  if (!main) throw new Error("the page has no main");
  const press = offerActionElement(document.createElement("button"), "word");
  press.textContent = "Leaf";
  const { fontFamily, fontSize } = getComputedStyle(main.appendChild(press));
  return [fontFamily, fontSize];
}

/** The agent the page's authoritative reading names, or null before it has one. */
export function agentName()                {
  return readApplication().authoritative?.agent ?? null;
}
