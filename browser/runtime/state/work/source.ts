/* The two sides of the page's work, a question on the user and a task on the agent,
   and source-kind selection over them, the indexes of where a list's questions stand by
   the ids their sources name, and the server's own spellings of a task this tab writes
   before the server reads its gesture. The source owns the answer's shape, so selection
   preserves that relationship for every reader. */
import type {
  CompleteUnion,
  ServedQuestion,
  ServedTask,
  ServedWorkflow,
} from "../../../types/contract.js";

/** A question on the user, which a widget or an agent's message asks
 * (server/records/questions.ts). */
export type Question = ServedQuestion;
/** A task on the agent, which an update opened or the agent opened itself
 * (server/records/tasks.ts). */
export type Task = CompleteUnion<ServedTask>;

/** Whether a record is a task, on the agent's side, rather than a question
 * (server/records/standing.ts, `isTask`). */
export const isTask = <T extends Question | Task>(
  record: T,
): record is Extract<T, { source: { kind: "update" | "task" } }> =>
  record.source.kind === "update" || record.source.kind === "task";

/** The standing of something open on `actor`, before anyone is seen at work on it
 * (`standing.on`). */
export const on = (actor: "user" | "agent") =>
  ({ next_actor: actor, state: "waiting", reason: null, outcome: null }) as const;

/** The standing of something that ended with `outcome` (`standing.ended`). */
export const ended = (outcome: "done") =>
  ({ next_actor: null, state: "ended", reason: null, outcome }) as const;

/** The task an update the user handed over opens while someone owes it a move
 * (server/records/tasks.ts, `updateTask`): `source` is the input's id, which is the
 * task's id too, and `subject` the thread or widget it stands on. */
export const updateTask = (
  source: string,
  subject: ServedWorkflow["subject"],
  thread: string | null,
  message: string | null,
) => ({
  id: source,
  source: { kind: "update" as const, id: source, subject },
  thread,
  message,
  prompt: { text: null, target: subject.id },
  answer: null,
  end: null,
  ...on("agent"),
  taken_in: false,
  workflow: null,
});

export const hasSource = <T extends Question | Task, K extends T["source"]["kind"]>(
  item: T | null | undefined,
  kind: K,
): item is Extract<T, { source: { kind: K } }> => item?.source.kind === kind;

/** The key scope of a question, whose rows are its answers and
 * whose keys, such as an option's digit, answer it wherever the user is in the question
 * (records/current-target.ts, `questionIn`). The asking widget reports it
 * (effect-widget.ts, `withKeys`), and every place that stands for the question carries
 * its name among its `data-lf-key-scope` names: the widget's host, the margin's controls
 * the widget contributes (features/contribution-controls.ts), the group its author
 * declares round it (readings/authored-tree.ts), a drawing of the thread that asks it
 * (records/thread/thread-keys.ts, `askedQuestion`), Questions' card for it, and (not
 * ideal, but useful) a focused selected tab (dom/keyboard/key-location.ts,
 * `declareContainerScope`). */
export const questionScope = (question: string) => `question:${question}`;

export type QuestionPlaceNames = ReadonlyMap<string, readonly number[]>;
export type QuestionContexts = ReadonlyMap<string | null, ReadonlySet<string>>;

/** Where in a list of questions each id that names a place stands
 * (records/work/place.js, `questionPlace`): the id of a widget's source and of
 * its context, each with the places in the list of the questions it names, in the
 * list's order. An id finds candidates, and placing each says whether it stands there,
 * so asking which of them holds a node costs the node's depth
 * (records/current-target.js, `questionHolding`). The page's inventory publishes its
 * own (`placeNames`); a list made of some of its records takes one where it is made. */
export function questionPlaceNames(
  items: readonly (Question | Task)[],
): QuestionPlaceNames {
  const names = new Map<string, number[]>();
  const add = (name: string, order: number) => {
    const listed = names.get(name);
    if (!listed) names.set(name, [order]);
    else if (listed.at(-1) !== order) listed.push(order);
  };
  items.forEach((item, order) => {
    if (item.source.kind !== "widget") return;
    add(item.source.id, order);
    if (item.prompt.target) add(item.prompt.target, order);
  });
  return names;
}

/** Whether a question still asks anything: a withdrawn one stands in no region
 * (records/work/place.js, `readWork`). */
const live = (item: Question | Task) => item.outcome !== "dropped";

/** Open widget questions asked by a thread's latest agent message, in message order. */
export function threadAskedQuestions<T extends Question>(
  thread:
    | {
        readonly msgs: readonly { readonly id: string; readonly author: string }[];
        readonly questions: readonly T[];
      }
    | null
    | undefined,
): readonly T[] {
  const latest = thread?.msgs.findLast((message) => message.author === "agent");
  if (!latest || !thread) return [];
  return thread.questions.filter(
    (item) =>
      item.message === latest.id &&
      item.source.kind === "widget" &&
      live(item) &&
      item.state !== "ended",
  );
}

/** The live widget questions of a list, those of the page's markup (`onPage`) and
 * those of a message's (`inMessages`), each in the list's order. The page's inventory
 * publishes its own (`liveWidgets`). */
export function liveWidgetQuestions<T extends Question | Task>(items: readonly T[]) {
  const widgets = items.filter((item) => item.source.kind === "widget" && live(item));
  return {
    onPage: widgets.filter((item) => item.thread === null),
    inMessages: widgets.filter((item) => item.thread !== null),
  };
}

/** The ids of the widget questions each context holds, so placing every question of
 * the inventory costs one pass over it rather than one per question. */
export function questionContexts(
  items: readonly (Question | Task)[],
): QuestionContexts {
  const held = new Map<string | null, Set<string>>();
  for (const { id, source, prompt } of items) {
    if (source.kind !== "widget") continue;
    const ids = held.get(prompt.target);
    if (ids) ids.add(id);
    else held.set(prompt.target, new Set([id]));
  }
  return held;
}
