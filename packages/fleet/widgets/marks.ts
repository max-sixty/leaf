/* The marks Fleet draws of a session or page, in the sidebar's rows (lf-fleet.ts) and the
 * summary's entries (summary.ts): how it stands, and what there waits on the user. */
import type { Html } from "/vendor/effect-ui.js";
import type { PriorityCounter, StandingMark, Unread } from "./model.js";

/** How a session, page or request stands, as a mark. The words beside it say the same. */
export const standingMark = <M>(
  h: Html.H<M>,
  mark: StandingMark | "asked" | "failed",
) =>
  h.span
    .class("lf-fleet-mark")
    .attr("data-lf-mark-kind", mark)
    .attr("aria-hidden", "true");

/** The dot of what the user hasn't read, green where some of it waits on them, and the
 *  counts of what waits on them, as the page's own icon marks both. */
export const waitingMarks = <M>(
  h: Html.H<M>,
  unread: Unread,
  counters: readonly PriorityCounter[],
) => [
  unread.count > 0
    ? h.span
        .key("unread")
        .class("lf-fleet-unread lf-unread-dot")
        .attr("data-lf-turn", unread.onUser ? "user" : undefined)
        .attr("role", "img")
        .attr("aria-label", `${unread.count} unread`)
    : null,
  ...counters.map((counter) =>
    h.span
      .key(counter.kind)
      .class("lf-fleet-count lf-badge-count")
      .attr("data-lf-turn", "user")
      .attr("data-lf-count-kind", counter.kind)
      .attr("aria-label", counter.title)
      .children(counter.text),
  ),
];
