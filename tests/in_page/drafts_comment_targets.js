/* Compiled from drafts_comment_targets.ts by build/typescript.mjs; edit that file. */ /* What tests/journeys/drafts/test_comment_targets.py does inside the page. */
import { askCommand } from "./keyboard.js";
import { beforeLandingFrame } from "./landing.js";

let boxes                                           = null;

/** Before the next trip's first frame, note where `#p3` and the comment box's field
 *  stand, then in a microtask run Resume (`writing.resume`), as a press of its key
 *  there would; `earlyResumeBoxes` says where they stood. */
export function resumeBeforeLanding()       {
  boxes = null;
  beforeLandingFrame(() => {
    boxes = ["#p3", ".lf-response-control"].map((selector) => {
      const element = document.querySelector(selector);
      if (!element) throw new Error(`no ${selector} on the page`);
      const { top, bottom } = element.getBoundingClientRect();
      return { top, bottom };
    });
    queueMicrotask(() => askCommand("writing.resume"));
  });
}

/** Where `#p3` and the field stood as Resume ran, or null before it has. */
export function earlyResumeBoxes()                                           {
  return boxes;
}
