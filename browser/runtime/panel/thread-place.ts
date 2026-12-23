/* Which end of a phone's window a thread opens at, so that it covers none of what it is
   about. The end and the subject's near edge stand on the panel (`data-lf-at-top`,
   `--lf-thread-subject`), and floating-panel.css gives the thread its room from them.
   They stay until the panel's next opening: nothing the user or the page does meanwhile
   moves the thread to the other end, and the page never scrolls for it. */
import type { Box } from "../base/box.js";
import type { AtomRead } from "../base/state-atom.js";
import { placeBox, shownWindow } from "../dom/geometry.js";
import { layoutPx } from "../lib/keeps.js";
import { windowHoldsCard } from "../readings/content-layout.js";
import { landedBox } from "../readings/landing-scroll.js";
import { threadDestination } from "../records/thread/placement.js";
import { panelThread } from "./panel-state.js";

const endFor = (subject: Box, shown: Box): "top" | "foot" =>
  subject.top + subject.bottom > shown.top + shown.bottom ? "top" : "foot";

export function placeThread(host: HTMLElement, read: AtomRead) {
  const thread = windowHoldsCard() ? null : panelThread(read);
  const where = thread && threadDestination(thread.id);
  let subject: Box | null = where && placeBox(where);
  const shown = shownWindow({ viewport: "layout", item: host });
  // The page travels to a subject out of the window, clear of a panel at the foot, but no
  // further than the page scrolls.
  if (where && subject && (subject.bottom <= shown.top || subject.top >= shown.bottom))
    subject = landedBox(where);
  const top = subject !== null && endFor(subject, shown) === "top";
  host.toggleAttribute("data-lf-at-top", top);
  if (subject)
    host.style.setProperty(
      "--lf-thread-subject",
      layoutPx(top ? subject.top : subject.bottom),
    );
  else host.style.removeProperty("--lf-thread-subject");
}
