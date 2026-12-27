/* Compiled from widget_audit.ts by build/typescript.mjs; edit that file. */ /* What the suite asks of each widget Leaf ships
   (tests/e2e/journeys/render-check-readings.ts): that it shows every key it answers to,
   and grows with its content. */
import { at as locate } from "/probes/locate.js";
import { openRoots } from "/probes/open-roots.js";
import {
  inPage,
  offered,
  pageDocument,
  readAtom,
  TEXT_BOX,
} from "/runtime/check-api.js";
import { userScrollport } from "/runtime/lib/scroll-range.js";
import { upFrom } from "/runtime/lib/shadow-tree.js";
import { unwatched } from "./write_watch.js";

// A pixel difference smaller than this is layout rounding.
const ROUNDING = 1;

// Whether the page shows an element: a node hidden once presented, as a tab strip
// hides its inactive panels, is left out.
const shown = (element         ) =>
  element.isConnected && !element.closest("[hidden]") && element.checkVisibility();

// How tall a block `heldScrollers` adds to a box: taller than any widget's own bound.
const ADDED_BLOCK = 4000;
const WRITTEN_IN = `input, select, ${TEXT_BOX}`;

// Whether `box`'s CSS asks it to scroll vertically. Beside an `auto` inline axis CSS
// computes a `visible` block axis to `auto`, so a box that scrolls only sideways reads
// as a vertical scroller too; with its inline axis set back to `visible` for one read,
// only an asked-for vertical scroll remains.
const asksVerticalScroll = (box             ) => {
  const style = box.getAttribute("style");
  box.style.setProperty("overflow-x", "visible", "important");
  const asked = userScrollport(getComputedStyle(box).overflowY);
  if (style === null) box.removeAttribute("style");
  else box.setAttribute("style", style);
  return asked;
};

const overflowsVertically = (box         ) =>
  box.scrollHeight > box.clientHeight + ROUNDING;

const overflowsWithMore = (box             ) => {
  if (!asksVerticalScroll(box)) return false;
  const block = document.createElement("div");
  block.style.cssText =
    `display: block; flex: none; block-size: ${ADDED_BLOCK}px; ` +
    "inline-size: 0; margin: 0; padding: 0; border: 0";
  (box.shadowRoot ?? box).append(block);
  const overflows = overflowsVertically(box);
  block.remove();
  return overflows;
};

// Each box in one of `tags`' widgets that holds its own height and scrolls inside it
// without saying so. A widget in ordinary flow grows with its content, and a box that
// needs a scroll of its own declares `--lf-holds-height: 1`, as a bounded block does
// (browser/AGENTS.md, "The page holds still under the user's aim").
//
// A box that scrolls vertically now holds its height, whatever it asked for. A box
// whose CSS asks for vertical scrolling but whose content fits is asked again with more
// content: a tall block is added at its end and taken away in the same task, and a box
// that then overflows kept a height its content did not decide, whether a theme's
// height, a grid track or a percentage of a held parent set it. So an empty widget whose
// rows the log has not supplied yet answers as a full one would, and a box that grows
// into the block, from a minimum height or beside a taller sibling, is not named. A box
// that asks only for sideways scrolling is not asked again, since its height may be its
// drawing's.
//
// A box is its nearest Leaf widget's, across shadow roots, so a vendored component's
// scroller answers to the widget that placed it. A field the user writes in keeps its
// own box as they type, so form controls, text fields and editable regions are left
// out. This writes the page, so only a page nothing reads again is read this way.
export function heldScrollers(tags          ) {
  const page = pageDocument();
  if (!page) return [];
  const own = new Set(tags);
  const found = [];
  for (const tree of openRoots(page))
    for (const box of tree.querySelectorAll("*")) {
      if (
        !inPage(box) ||
        !(box instanceof HTMLElement) ||
        box.matches(WRITTEN_IN) ||
        box.isContentEditable
      )
        continue;
      const style = getComputedStyle(box);
      if (
        !userScrollport(style.overflowY) ||
        /^(inline|contents|none)$/.test(style.display) ||
        style.getPropertyValue("--lf-holds-height").trim() === "1" ||
        !shown(box)
      )
        continue;
      let owner                 = box;
      while (owner && !owner.localName.startsWith("lf-")) owner = upFrom(owner);
      if (!owner || !own.has(owner.localName)) continue;
      if (overflowsVertically(box) || unwatched(() => overflowsWithMore(box)))
        found.push({
          tag: owner.localName,
          id: owner.id,
          at: locate(box),
          height: box.clientHeight,
        });
    }
  return found;
}

// Each answer not yet given of a question one of `tags`' widgets asks whose keys answer it
// from elsewhere (its `contextKeys`, which work wherever the user is in the question) and
// which no place naming the question draws a key face for: the widget (`withKeys`' `badge`,
// which names the command it shows a key of, effect-widget.ts), or a margin entry
// answering it (features/contribution-controls.ts, `entryFace`). A key the page never
// shows works only for a user who already knows it (extending-leaf.md, "Commands and
// keyboard routes"). A given answer may show its receipt where its key stood. The widget
// offers its question's answers whatever the user is on (records/questions/offered.ts),
// and the question's name stands on the asking widget (state/work/source.ts,
// `questionScope`), so the reading is the same wherever the user is. A dependency's
// widget nested in one of `tags`' answers for its own questions.
export function unshownContextKeys(tags          ) {
  const own = new Set(tags);
  const found = [];
  const seen = new Set();
  const questions = new Set(
    [...document.querySelectorAll('[data-lf-key-scope*="question:"]')].flatMap((at) =>
      (at.getAttribute("data-lf-key-scope") ?? "")
        .split(" ")
        .filter((name) => name.startsWith("question:")),
    ),
  );
  for (const question of questions) {
    // Each place that names the question: the widget, and controls standing for it
    // elsewhere, as the margin entries it contributes.
    const places = [
      ...document.querySelectorAll(`[data-lf-key-scope~="${CSS.escape(question)}"]`),
    ];
    const owner = places.find((place) => own.has(place.localName));
    if (!owner) continue;
    for (const { answers } of offered(readAtom, question))
      for (const { command, keys, chosen } of answers) {
        if (!keys.length || chosen) continue;
        const face = `[data-lf-key-for="${CSS.escape(command)}"]`;
        if (places.some((place) => place.querySelector(face))) continue;
        const key = `${owner.localName}#${owner.id}#${command}`;
        if (seen.has(key)) continue;
        seen.add(key);
        found.push({ tag: owner.localName, id: owner.id, command });
      }
  }
  return found;
}
