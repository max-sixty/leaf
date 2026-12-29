/* Order, delivery and results for the panel and the page's work reading.
   Only an admitted event connects a completed question to an open update. */
import { Atom } from "/vendor/effect-ui.js";
import type { AtomRead } from "../base/state-atom.js";
import { workListsAtom, type CurrentWorkListItem } from "../state/work-list-api.js";
import { itemOutcome } from "../state/work-lists.js";
import type { Question } from "../state/semantic-application.js";
import { workflowWord, ownTaskWord } from "./thread/workflow.js";
import { messageWords } from "./thread/messages.js";
import { threadList } from "./thread/state.js";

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
export function workResult(get: AtomRead, item: CurrentWorkListItem) {
  const { record } = item;
  if (record.state !== "ended") {
    return record.source.kind === "task" &&
      record.state !== "on_hold" &&
      "detail" in record
      ? record.detail
      : null;
  }
  const { thread, answer, end, source } = record;
  if (source.kind !== "update" || !thread || !answer?.event) return end?.detail ?? null;
  const sent = get(messages).get(answer.event.id);
  return sent ? messageWords(sent) : null;
}

export const workStatus = (row: CurrentWorkListItem, agent: string) =>
  row.record.state === "ended"
    ? itemOutcome(row)
    : row.record.source.kind === "task"
      ? ownTaskWord(row.record, agent)
      : workflowWord(row.workflow, agent);

// A delivery belongs to the answer that created it. Pending choices, earlier
// picks of the same widget and an Undo must never borrow one another's status.
// One reply may answer several questions. Show its delivery at the first.
const deliveries = Atom.make((get) => {
  const { tasks, done } = get(workListsAtom);
  const questions = new Map<string, Question>();
  const handoffs = new Map<string, CurrentWorkListItem>();
  const updates = new Map(
    tasks
      .filter((row) => row.record.source.kind === "update")
      .map((row) => [row.record.source.id, row]),
  );
  for (const row of done) {
    if (row.kind !== "question") continue;
    const event = row.record.answer?.event?.id;
    if (!event) continue;
    const update = updates.get(event);
    if (!update || questions.has(update.id)) continue;
    questions.set(update.id, row.record);
    handoffs.set(row.record.id, update);
  }
  return { questions, handoffs };
});

export const deliveryFor = (get: AtomRead, id: string) =>
  get(deliveries).handoffs.get(id);
export const questionFor = (get: AtomRead, id: string) =>
  get(deliveries).questions.get(id);

// The plan supplies context. The work list leads with what the agent has in
// hand and preserves Tasks' order among items in the same state.
export function workGroups<T extends CurrentWorkListItem>(rows: readonly T[]) {
  const groups = Map.groupBy(rows, (row) => row.record.state);
  return [
    { key: "running", title: "Running", items: groups.get("running") ?? [] },
    { key: "stalled", title: "Stalled", items: groups.get("stalled") ?? [] },
    { key: "up-next", title: "Up next", items: groups.get("waiting") ?? [] },
    { key: "later", title: "Later", items: groups.get("later") ?? [] },
    { key: "on-hold", title: "On hold", items: groups.get("on_hold") ?? [] },
  ].filter((group) => group.items.length);
}
