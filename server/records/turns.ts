/**
 * The log's turns as the page's views read them (`GET /api/turns`): which thread each
 * event is in, whether it was taken back, what it says now, and what the agent was asked
 * and what settled it. Each is the fold the agent's own record is made of, so a view and
 * the agent are never told one wait two ways.
 */
import { actionSummary } from "./facts";
import type { ServedTurnsResponse } from "./served-readings";
import { contentVersion, eventThreads } from "./threads";
import type { WorkReading } from "./workflows";

export const readTurns = (work: WorkReading): ServedTurnsResponse => {
  const { threadByName, threadByWidget } = work.thread;
  const versions = new Map(
    [...work.threads.values()].flatMap(({ msgs }) =>
      msgs.map((message) => [message.id, contentVersion(message)] as const),
    ),
  );
  const events: Record<string, ServedTurnsResponse["events"][string]> = {};
  for (const event of work.events) {
    const thread = eventThreads(event, threadByName, threadByWidget)[0];
    const version = versions.get(event.id) ?? event.id;
    const reading = {
      ...(thread === undefined ? {} : { thread }),
      ...(work.structure.withdrawn.has(event.id) ? { withdrawn: true as const } : {}),
      ...(event.kind === "action" ? { action: actionSummary(event) } : {}),
      ...(version === event.id ? {} : { version }),
    };
    if (Object.keys(reading).length > 0) events[event.id] = reading;
  }
  return { events, asks: work.asks };
};
