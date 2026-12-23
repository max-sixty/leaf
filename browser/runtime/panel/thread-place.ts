/* Which end of a phone's window a thread opens at, so that it covers none of what it is
   about. The end and the subject's near edge stand on the panel (`data-lf-at-top`,
   `--lf-thread-subject`), and floating-panel.css gives the thread its room from them.
   They stay until the panel's next opening: nothing the user or the page does meanwhile
   moves the thread to the other end, and the page never scrolls for it. */
import type { Box } from "../base/box.js";
import type { AtomRead } from "../base/state-atom.js";
import { placeBox, shownWindow } from "../dom/geometry.js";
import { layoutPx } from "../lib/keeps.js";
import { shifted } from "../lib/rect.js";
import { scrollRange } from "../lib/scroll-range.js";
import { windowHoldsCard } from "../readings/content-layout.js";
import { threadDestination } from "../records/thread/placement.js";
import { panelThread } from "./panel-state.js";

const endFor = (subject: Box, shown: Box): "top" | "foot" =>
  subject.top + subject.bottom > shown.top + shown.bottom ? "top" : "foot";

export function placeThread(host: HTMLElement, read: AtomRead) {
  const thread = windowHoldsCard() ? null : panelThread(read);
  const where = thread && threadDestination(thread.id);
  const stands = where && placeBox(where);
  const shown = shownWindow({ viewport: "layout", item: host });
  const inView = stands && stands.bottom > shown.top && stands.top < shown.bottom;
  // The page travels to a subject out of the window, clear of a panel at the foot, so it
  // counts where the page stands scrolled to its end: only one still low there needs the
  // top.
  const page = document.scrollingElement!;
  const left = scrollRange(page).top[1] - page.scrollTop;
  const subject = stands && (inView ? stands : shifted(stands, 0, -left));
  const end = subject ? endFor(subject, shown) : "foot";
  host.toggleAttribute("data-lf-at-top", end === "top");
  if (subject && (inView || end === "top"))
    host.style.setProperty(
      "--lf-thread-subject",
      layoutPx(end === "top" ? subject.top : subject.bottom),
    );
  else host.style.removeProperty("--lf-thread-subject");
}
