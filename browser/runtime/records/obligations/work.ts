/* Order, delivery and results for the panel and the page's obligation reading.
   Only an admitted event connects a completed question to an open update. */
import { Atom } from "/vendor/effect-ui.js";
import type { AtomRead } from "../../base/state-atom.js";
import { queuesAtom, type CurrentQueueItem } from "../../state/queue-api.js";
import { itemOutcome } from "../../state/queues.js";
import type { ObligationRecord } from "../../state/semantic-application.js";
import { workflowWord, todoWord } from "../thread/workflow.js";
import { messageWords } from "../thread/messages.js";
import { threadList } from "../thread/state.js";

// A conversation can account for every row in Done. Join its replies once
// per thread reading, only when a completed update needs the message.
const messages = Atom.make(
  (get) =>
    new Map(
      threadList(get).flatMap(({ msgs }) => msgs.map((msg) => [msg.id, msg] as const)),
    ),
);

// A reply and its thread have different jobs in a list. The thread names the
// work, the message tells the reader what came of it.
export function workResult(get: AtomRead, item: CurrentQueueItem) {
  const { thread, answer, end } = item.obligation;
  if (item.kind !== "update" || !thread || !answer?.event) return end?.detail ?? null;
  const sent = get(messages).get(answer.event.id);
  return sent ? messageWords(sent) : null;
}

export const workStatus = (row: CurrentQueueItem, agent: string) =>
  row.obligation.state === "done"
    ? itemOutcome(row)
    : row.kind === "todo"
      ? todoWord(row.obligation)
      : workflowWord(row.workflow, agent);

// A delivery belongs to the answer that created it. Pending choices, earlier
// picks of the same widget and an Undo must never borrow one another's status.
// One reply may answer several questions. Show its delivery at the first.
const deliveries = Atom.make((get) => {
  const { on_agent, done } = get(queuesAtom);
  const questions = new Map<string, ObligationRecord>();
  const handoffs = new Map<string, CurrentQueueItem>();
  const updates = new Map(
    on_agent
      .filter((row) => row.kind === "update")
      .map((row) => [row.obligation.source.id, row]),
  );
  for (const { owner, obligation } of done) {
    const event = obligation.answer?.event?.id;
    if (owner !== "user" || !event) continue;
    const update = updates.get(event);
    if (!update || questions.has(update.id)) continue;
    questions.set(update.id, obligation);
    handoffs.set(obligation.id, update);
  }
  return { questions, handoffs };
});

export const deliveryFor = (get: AtomRead, id: string) =>
  get(deliveries).handoffs.get(id);
export const questionFor = (get: AtomRead, id: string) =>
  get(deliveries).questions.get(id);

// The plan supplies context. The work list leads with what the agent has in
// hand and preserves the queue's order among items in the same state.
export function workGroups(rows: readonly CurrentQueueItem[]) {
  const groups = Map.groupBy(rows, (row) => row.obligation.state);
  return [
    { key: "running", title: "Running", items: groups.get("running") ?? [] },
    { key: "stalled", title: "Stalled", items: groups.get("stalled") ?? [] },
    { key: "up-next", title: "Up next", items: groups.get("waiting") ?? [] },
    { key: "later", title: "Later", items: groups.get("later") ?? [] },
    { key: "on-hold", title: "On hold", items: groups.get("on_hold") ?? [] },
  ].filter((group) => group.items.length);
}
