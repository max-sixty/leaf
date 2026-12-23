/* Which end of a phone's window a thread opens at, so that it covers none of what it is
   about. The end and the subject's near edge stand on the panel (`data-lf-at-top`,
   `--lf-thread-subject`), and floating-panel.css gives the thread its room from them.
   They stay until the panel's next opening: nothing the user or the page does meanwhile
   moves the thread to the other end, and the page never scrolls for it. */
import type { Box } from "../base/box.js";
import type { AtomRead } from "../base/state-atom.js";
import { shownWindow } from "../dom/geometry.js";
import { layoutPx } from "../lib/keeps.js";
import { union } from "../lib/rect.js";
import { windowHoldsCard } from "../readings/content-layout.js";
import { passageBoxes, targetElement } from "../readings/resolved-target.js";
import { placedThread } from "../records/thread/placement.js";
import { panelThread } from "./panel-state.js";

const endFor = (subject: Box, shown: Box): "top" | "foot" =>
  subject.top + subject.bottom > shown.top + shown.bottom ? "top" : "foot";

function subjectOf(read: AtomRead): Box | null {
  const thread = panelThread(read);
  const placed = thread && !windowHoldsCard() ? placedThread(read, thread.id) : null;
  if (!placed) return null;
  const words = passageBoxes(placed);
  if (words.length) return union(words);
  const element = placed.point ?? targetElement(placed) ?? placed.place;
  return element?.getBoundingClientRect() ?? null;
}

/** Stands the panel for the view it opens. A subject out of the window leaves it at the
 *  foot, which the page's travel to the subject then lands clear of. */
export function placeThread(host: HTMLElement, read: AtomRead) {
  const shown = shownWindow({ viewport: "layout", item: host });
  const subject = subjectOf(read);
  const inView = subject && subject.bottom > shown.top && subject.top < shown.bottom;
  const top = Boolean(inView) && endFor(subject!, shown) === "top";
  host.toggleAttribute("data-lf-at-top", top);
  if (inView)
    host.style.setProperty(
      "--lf-thread-subject",
      layoutPx(top ? subject.top : subject.bottom),
    );
  else host.style.removeProperty("--lf-thread-subject");
}
