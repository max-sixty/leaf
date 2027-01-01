/* What the agent has in hand, as the page's log says it: which events start an item and
   which take it out of hand. The server folds the log by these rules for its tasks
   (server/records/tasks.ts), and the page's views for what was in hand as a revision went
   live (panel/page-views/place-history.ts). */

import type { Event } from "../../types/kernel.js";

/** The item whose work `event` starts, and what it says it is doing, or null. */
export function startEntry(
  event: Event,
): readonly [item: string, detail: string | null] | null {
  if (event.kind === "task_status" && event.state === "running")
    return [event.item, event.detail ?? null];
  if (event.kind === "task" && event.state === "running")
    return [event.id, event.detail ?? null];
  if (event.kind !== "reply") return null;
  if (event.task?.state === "running") return [event.id, event.task.detail ?? null];
  return event.start ? [event.start.item, event.text ?? null] : null;
}

/** Brings `starts`, what is in hand by its item, past `event`: an item it starts, as
 *  `reading` reads it, goes in, any other status takes its item out, and a handoff takes
 *  out them all. */
export function followStarts<E extends Event, S>(
  starts: Map<string, S>,
  event: E,
  reading: (event: E, entry: NonNullable<ReturnType<typeof startEntry>>) => S,
) {
  const entry = startEntry(event);
  if (entry) starts.set(entry[0], reading(event, entry));
  else if (event.kind === "task_status") starts.delete(event.item);
  else if (event.kind === "handoff") starts.clear();
}
