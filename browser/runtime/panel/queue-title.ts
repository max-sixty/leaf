/* An obligation's subject, shared by On Me and package lists.
   Membership remains with the publisher. A title reads the current conversation
   or the rendered obligation or widget it names, without interpreting events. */
import { Atom } from "/vendor/effect-ui.js";
import { planAtom, queuesAtom, type CurrentQueueItem } from "../state/queue-api.js";
import { itemOutcome } from "../state/queues.js";
import { workflowWord, todoWord } from "../records/thread/workflow.js";
import { MESSAGE_BODY } from "../base/ui-marks.js";
import type { AtomRead } from "../base/state-atom.js";
import { closestAcross } from "../lib/shadow-tree.js";
import { addressableLabelWith } from "../readings/addressable-names.js";
import { elementById } from "../readings/passages.js";
import { obligationHolding } from "../records/current-target.js";
import { obligationPlace, obligationsAtom } from "../records/obligations/place.js";
import { threadNamed, threadStateAtom } from "../records/thread/state.js";
import { messageWords, threadName } from "../records/thread/messages.js";
import { agentAtom, documentChangesAtom } from "../state/semantic-state.js";
import type { ObligationRecord } from "../state/semantic-application.js";

function titleOf(get: AtomRead, record: ObligationRecord) {
  const thread = record.thread
    ? threadNamed(record.thread, get(threadStateAtom))
    : null;
  const topic = thread ? threadName(thread) : "";
  // An obligation's prompt, which a to-do's title is.
  const title = record.prompt.text;
  if (title) return title;
  const { source } = record;
  if (source.kind === "update" && thread && record.answer) return topic;
  // The widget the record stands on: its own, or the one an update or a to-do concerns.
  const widget =
    source.kind === "widget"
      ? source.id
      : (source.kind === "update" || source.kind === "todo") &&
          source.subject.kind === "widget"
        ? source.subject.id
        : null;
  if (widget !== null) {
    const own = elementById(widget);
    const inventory = get(obligationsAtom);
    const held = own && obligationHolding(inventory, own);
    return (
      (held &&
        addressableLabelWith(
          get,
          obligationPlace(held, inventory, closestAcross(own, MESSAGE_BODY)).context,
        )) ||
      addressableLabelWith(get, own) ||
      topic ||
      record.id
    );
  }
  return topic || record.id;
}
/** The title On Me and On <agent> give an obligation record, whichever list it is on, as
 *  a view reads it through `get`: a widget's is read from the page, so the view follows
 *  the page as it is presented (`presentDocument`) and the settlements that take its
 *  words off the page (readings/addressable-names.js), as well as the threads and the
 *  obligations. */
export const queueTitleWith = (get: AtomRead, record: ObligationRecord) => {
  get(documentChangesAtom);
  return titleOf(get, record);
};

// A reply and its thread have different jobs in a list. The thread names the
// work, the message tells the reader what came of it.
export function workResult(get: AtomRead, item: CurrentQueueItem) {
  const { thread, answer, end } = item.obligation;
  if (item.kind !== "update" || !thread || !answer?.event) return end?.detail ?? null;
  const sent = threadNamed(thread, get(threadStateAtom))?.msgs.find(
    (message) => message.id === answer.event?.id,
  );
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

const work = Atom.make((get) => {
  const queues = get(queuesAtom);
  const agent = get(agentAtom);
  const describe = (row: CurrentQueueItem) => ({
    ...row,
    status: row.owner === "agent" ? workStatus(row, agent) : null,
    question: questionFor(get, row.id) ?? null,
    result: workResult(get, row),
  });
  return {
    ...queues,
    plan: get(planAtom),
    on_agent: workGroups(queues.on_agent).flatMap((group) => group.items.map(describe)),
    done: queues.done.map(describe),
  };
});

export const readWork = (get: AtomRead) => get(work);
