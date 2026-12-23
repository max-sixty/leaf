/* Which end of a phone's window a thread opens at, so that it covers none of what it is
   about. The end and the subject's near edge stand on the panel (`data-lf-at-top`,
   `--lf-thread-subject`) until its next opening, and floating-panel.css gives a thread
   its place and room from them where the window is a phone's. */
import type { Box } from "../base/box.js";
import type { AtomRead } from "../base/state-atom.js";
import { placeBox, shownWindow } from "../dom/geometry.js";
import { layoutPx } from "../lib/keeps.js";
import { shifted } from "../lib/rect.js";
import { scrollRange } from "../lib/scroll-range.js";
import { threadDestination } from "../records/thread/placement.js";
import { panelThread } from "./panel-state.js";

const endFor = (subject: Box, shown: Box): "top" | "foot" =>
  subject.top + subject.bottom > shown.top + shown.bottom ? "top" : "foot";

export function placeThread(host: HTMLElement, read: AtomRead) {
  const thread = panelThread(read);
  const where = thread && threadDestination(thread.id);
  let subject: Box | null = where && placeBox(where);
  const shown = shownWindow({ viewport: "layout", item: host });
  // The page travels to a subject out of the window, clear of a panel at the foot, so it
  // counts where the page stands scrolled to its end: only one still low there needs the
  // top. One past the window even there is in a scroller of its own, which brings it.
  if (subject && (subject.bottom <= shown.top || subject.top >= shown.bottom)) {
    const page = document.scrollingElement!;
    subject = shifted(subject, 0, page.scrollTop - scrollRange(page).top[1]);
    if (subject.top >= shown.bottom) subject = null;
  }
  const end = subject ? endFor(subject, shown) : "foot";
  host.toggleAttribute("data-lf-at-top", end === "top");
  if (subject)
    host.style.setProperty(
      "--lf-thread-subject",
      layoutPx(end === "top" ? subject.top : subject.bottom),
    );
  else host.style.removeProperty("--lf-thread-subject");
}
