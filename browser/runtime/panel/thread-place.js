/* Compiled from thread-place.ts by build/typescript.mjs; edit that file. */ /* Which end of the window a thread in the panel opens at, so that it covers none of what
   it is about. The end, and how far the thread may reach toward its subject, stand on the
   panel (`data-lf-at-top`, `--lf-thread-reach`) until its next opening, or until an
   on-screen keyboard rises for its reply or goes (panel/box-motion.ts), and
   floating-panel.css gives the thread its place and room from them. */

import {
  placeBox,
  placeHolder,
  shownBand,
  shownWindow,
  verticalScroller,
  visibleWindow,
  visualViewport,
} from "../dom/geometry.js";
import { layoutPx } from "../lib/keeps.js";
import { under } from "../lib/shadow-tree.js";
import { threadDestination } from "../records/thread/placement.js";
import { panelThread } from "./panel-state.js";

const endFor = (subject        , middle        )                 =>
  subject > middle ? "top" : "foot";

function standing(where                 , shown         , typing         ) {
  const subject = placeBox(where);
  const scroller = verticalScroller(placeHolder(where) , new Map());
  const band = (scroller && shownBand(scroller)) ?? shown;
  const top = Math.max(band.top, shown.top);
  const bottom = Math.min(band.bottom, shown.bottom);
  const middle = shown.top + shown.height / 2;
  // Travel brings a subject its scroller doesn't show in by the edge it lies past, and
  // one taller than the room in at its start, where its pin stands.
  const tall = subject.height > bottom - top;
  const lands = tall
    ? subject.top < bottom
      ? subject.top
      : top
    : Math.min(Math.max(subject.top, top), bottom - subject.height);
  const end = endFor(tall ? lands : lands + subject.height / 2, middle);
  // Up to a subject that shows whole and leaves the thread room, else to the middle.
  // Nothing brings in a subject the keyboard hides, so its thread takes the whole window.
  const near = lands === subject.top && subject.height <= shown.height / 2;
  const hidden = typing && (subject.top >= bottom || subject.bottom <= top);
  const [edge, far] =
    end === "top" ? [subject.top, shown.bottom] : [subject.bottom, shown.top];
  // What is fixed counts from the layout window's top, which boxes in Safari don't
  // (dom/geometry.ts, `visibleWindow`).
  const above = visualViewport.offsetTop - visibleWindow().offsetTop;
  return { end, reach: layoutPx((hidden ? far : near ? edge : middle) + above) };
}

export function placeThread(host             , read          , typing = false) {
  const thread = panelThread(read);
  const where = thread && threadDestination(thread.id);
  // What a message in the panel shows is nothing the panel covers.
  const stands =
    where && !under(placeHolder(where), host)
      ? standing(where, shownWindow({ viewport: "layout", item: host }), typing)
      : null;
  host.toggleAttribute("data-lf-at-top", stands?.end === "top");
  host.style.setProperty("--lf-thread-reach", stands?.reach ?? "");
}
