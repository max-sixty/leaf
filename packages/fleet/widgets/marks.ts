/* The marks Fleet draws of a session or page, in the sidebar's rows (lf-fleet.ts) and the
 * summary's entries (summary.ts): how it stands, and what there waits on the user. */
import type { Html } from "/vendor/effect-ui.js";
import type { PriorityCounter, StandingMark } from "./model.js";

/** How a session, page or request stands, as a mark. The words beside it say the same. */
export const standingMark = <M>(
  h: Html.H<M>,
  mark: StandingMark | "asked" | "failed",
) =>
  h.span
    .class("lf-fleet-mark")
    .attr("data-lf-mark-kind", mark)
    .attr("aria-hidden", "true");

/** The dot of what the user hasn't read, and the counts of what waits on them. */
export const waitingMarks = <M>(
  h: Html.H<M>,
  unread: number,
  counters: readonly PriorityCounter[],
) => [
  unread > 0
    ? h.span
        .key("unread")
        .class("lf-fleet-unread")
        .attr("role", "img")
        .attr("aria-label", `${unread} unread`)
    : null,
  ...counters.map((counter) =>
    h.span
      .key(counter.kind)
      .class("lf-fleet-count")
      .attr("data-lf-count-kind", counter.kind)
      .attr("aria-label", counter.title)
      .children(counter.text),
  ),
];
