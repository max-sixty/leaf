/* Compiled from navigation_threads.ts by build/typescript.mjs; edit that file. */ /* What tests/e2e/browser/navigation/threads.spec.ts does inside the page. */
import { readingBlock, walkOrigin } from "/runtime/check-api.js";
import { askCommand } from "./keyboard.js";
import { beforeLandingFrame } from "./landing.js";

/** Whether the block the reader is on stands in a shadow tree. */
export function readingInShadow()          {
  const block = readingBlock();
  if (!block) throw new Error("the reader is on no block");
  return block.getRootNode() instanceof ShadowRoot;
}

/** Whether the walk goes on from the place with `id`. */
export function walkGoesOnFrom(id        )          {
  return walkOrigin().place?.id === id;
}

let subject                                         = null;

/** Before the next trip's first frame, note where `#p3` stands, then in a microtask
 *  return to its thread: by the walk back with `route` "walk", or by a click on the
 *  paragraph's first line with "passage". `returnSubject` says where it stood. */
export function returnBeforeLanding(route                    )       {
  subject = null;
  const paragraph = document.getElementById("p3");
  if (!paragraph) throw new Error("no #p3 on the page");
  const range = document.createRange();
  range.selectNodeContents(paragraph);
  const line = range.getClientRects()[0];
  if (!line) throw new Error("#p3 draws no line");
  beforeLandingFrame(() => {
    const { top, bottom } = paragraph.getBoundingClientRect();
    subject = { top, bottom };
    queueMicrotask(() => {
      if (route === "walk") askCommand("thread.previous");
      else
        paragraph.dispatchEvent(
          new MouseEvent("click", {
            bubbles: true,
            button: 0,
            clientX: line.left + 8,
            clientY: line.top + 8,
          }),
        );
    });
  });
}

/** Where `#p3` stood as the return `returnBeforeLanding` armed began, or null before
 *  it has. */
export function returnSubject()                                         {
  return subject;
}
