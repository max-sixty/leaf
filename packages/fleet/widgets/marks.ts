/* The marks Fleet draws of a session or page in the sidebar's rows (lf-fleet.ts): how it
 * stands, and what there waits on the user. */
import type { Html } from "/vendor/effect-ui.js";
import { symbolSvg } from "/runtime/lib/symbols.js";
import { counted } from "/runtime/lib/text-format.js";
import type { PriorityCounter, StatusMark, Unread } from "./model.js";

/** How a session, page or request stands, as a mark. The words beside it say the same.
 *  Work in hand is the halo a page marks it with, which `dot` stands on, and which each
 *  `step` of the work draws anew, so it breathes. */
export const statusMark = <M>(
  h: Html.H<M>,
  mark: StatusMark | "asked" | "failed",
  {
    step = null,
    dot = null,
  }: {
    step?: string | number | null;
    dot?: ReturnType<typeof unreadDot<M>> | null;
  } = {},
) =>
  h.span
    .class("lf-fleet-mark")
    .attr("data-lf-mark-kind", mark)
    // The dot has a name of its own.
    .attr("aria-hidden", dot ? undefined : "true")
    .children(
      mark === "running"
        ? symbolSvg(h, "activity", "lf-fleet-halo")
            .key(`step:${step}`)
            .attr("data-lf-fleet-step", step?.toString())
        : null,
      dot,
    );

/** The dot of what the user hasn't read, green where it waits on them. */
export const unreadDot = <M>(h: Html.H<M>, userTurn: boolean, label: string) =>
  h.span
    .class("lf-fleet-unread")
    .attr("data-lf-fleet-turn", userTurn ? "user" : undefined)
    .attr("role", "img")
    .attr("aria-label", label);

/** The dot of the chat's threads that wait on the user or hold something unread, green
 *  where one waits on them. */
export const threadsForYou = <M>(h: Html.H<M>, { count, userTurn }: Unread) =>
  count > 0
    ? unreadDot(h, userTurn, `${counted(count, "thread")} for you`).key("threads")
    : null;

/** What waits in the chat's other threads: the count of those that wait on the user, or
 *  the dot where some hold only something unread. */
export const otherThreads = <M>(
  h: Html.H<M>,
  others: readonly { readonly waits: boolean }[],
) => {
  const waiting = others.filter(({ waits }) => waits).length;
  return waiting > 0
    ? h.span
        .key("threads")
        .class("lf-fleet-count lf-badge-count")
        .attr("role", "img")
        .attr("aria-label", `${counted(waiting, "other thread")} for you`)
        .children(String(waiting))
    : threadsForYou(h, { count: others.length, userTurn: false });
};

/** The dot of what the user hasn't read, green where some of it waits on them, and the
 *  counts of what waits on them, as the page's own icon marks both. */
export const waitingMarks = <M>(
  h: Html.H<M>,
  unread: Unread,
  counters: readonly PriorityCounter[],
) => [
  unread.count > 0
    ? unreadDot(h, unread.userTurn, `${unread.count} unread`).key("unread")
    : null,
  ...counters.map((counter) =>
    h.span
      .key(counter.kind)
      .class("lf-fleet-count lf-badge-count")
      .attr("data-lf-count-kind", counter.kind)
      .attr("aria-label", counter.title)
      .children(counter.text),
  ),
];
