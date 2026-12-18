/* Compiled from glides.ts by build/typescript.mjs; edit that file. */ /* What tests/browser/test_glides.py runs inside the page: landings a press sets off as a
   widget's own do (`scrollIntoView`, widget-api.ts), while layout changes under them,
   and the room a comment surface makes under its subject meanwhile
   (comment-placement.ts, `makeRoom`). */
import {
  makeRoom,
  subjectGap,
} from "/runtime/annotations/annotation-overlay/check-api.js";
import { scrollIntoView } from "/runtime/widget-api.js";

const byId = (id        ) => {
  const element = document.getElementById(id);
  if (!element) throw new Error(`no element #${id}`);
  return element;
};

/** Have `press`'s next click land each of `landings`, an element's id and the block
 *  edge to land it at, smoothly and in order, and in the same task set each of
 *  `heights`, an element's id and its new height in pixels, as a list the press
 *  redraws changes. */
export function landOnPress(
  press         ,
  landings                                   ,
  heights                    ,
)       {
  press.addEventListener(
    "click",
    () => {
      for (const [id, block] of landings)
        scrollIntoView(byId(id), { block, behavior: "smooth" });
      for (const [id, height] of heights) byId(id).style.height = `${height}px`;
    },
    { once: true },
  );
}

/** Where the page stands, and where an instant landing of `target` at `block` then
 *  leaves it. */
export function instantLanding(
  target         ,
  block                       ,
)                                {
  const at = scrollY;
  scrollIntoView(target, { block, behavior: "instant" });
  return { at, still: scrollY };
}

// The card's height, the room it keeps about its subject, and the subject it stands
// under, which `roomLeft` measures from.
const CARD = 420;
const ROOM = { left: 8, top: 8, right: 8, bottom: 8 };
let subject                 = null;
// The whole window as the room the card may stand in: a partial `Boundary`, of which
// `makeRoom` reads only the edges where no region of the page frames the card.
const boundary = () =>
  ({ top: 0, bottom: innerHeight, height: innerHeight })

      ;

/** Have `press`'s next click land the element `id` at the window's centre, smoothly,
 *  make room for a card 420px tall under it, and in the same task add `style` to the
 *  element `grown`, as content growing while the page glides. Where `style` hides
 *  `grown`, the 40px box `#below` above it grows to 190px meanwhile. */
export function roomOnPress(
  press         ,
  id        ,
  grown        ,
  style        ,
)       {
  const under = byId(id);
  subject = under;
  press.addEventListener(
    "click",
    () => {
      scrollIntoView(under, { block: "center", behavior: "smooth" });
      const read = () => {
        const clear = under.getBoundingClientRect();
        return under.checkVisibility()
          ? { clear, extent: clear, room: ROOM, element: under }
          : null;
      };
      makeRoom("bottom", read, CARD, boundary(), document.documentElement);
      byId(grown).style.cssText += style;
      if (style === "display: none") byId("below").style.height = "190px";
    },
    { once: true },
  );
}

/** How much room the window leaves under the card `roomOnPress` made room for, in
 *  pixels: none where the card fits under its subject exactly. */
export function roomLeft()         {
  if (!subject) throw new Error("no press made room for a card");
  const { bottom } = subject.getBoundingClientRect();
  return boundary().bottom - bottom - subjectGap(ROOM, "bottom") - CARD;
}
