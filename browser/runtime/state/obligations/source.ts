/* Source-kind selection over canonical obligation records, the indexes of where a
   list's records stand by the ids their sources name, and the server's own spellings of
   a record this tab writes before the server reads its gesture. The source owns the
   answer's shape, so selection preserves that relationship for every reader. */
import type { ServedObligation, ServedWorkflow } from "../../../types/contract.js";

/** The standing of something open on `actor`, before anyone is seen at work on it
 * (`standing.on`). */
export const on = (actor: "user" | "agent") =>
  ({ next_actor: actor, state: "waiting", reason: null, outcome: null }) as const;

/** The standing of something that ended with `outcome` (`standing.ended`). */
export const ended = (outcome: "done") =>
  ({ next_actor: null, state: "ended", reason: null, outcome }) as const;

/** The record an update the user handed over publishes while someone owes it a move
 * (`obligations.update_obligation`): `source` is the input's id, which is the record's id
 * too, and `subject` the thread or widget it stands on. */
export const updateObligation = (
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

/** An obligation the user answers through its source, a widget or a message: every
 * one but an update handed over and a to-do. */
export type AnswerableObligation = Exclude<
  ServedObligation,
  { source: { kind: "update" | "todo" } }
>;

export const hasObligationSource = <
  T extends ServedObligation,
  K extends T["source"]["kind"],
>(
  item: T | null | undefined,
  kind: K,
): item is Extract<T, { source: { kind: K } }> => item?.source.kind === kind;

/** The key scope of the question an obligation asks, whose rows are its answers and
 * whose keys, such as an option's digit, answer it wherever the user is in the question
 * (records/current-target.ts, `obligationIn`). The asking widget reports it
 * (effect-widget.ts, `withKeys`), and every place that stands for the question carries
 * its name among its `data-lf-key-scope` names: the widget's host, the margin's controls
 * the widget contributes (features/contribution-controls.ts), the group its author
 * declares round it (readings/authored-tree.ts), a drawing of the thread that asks it
 * (records/thread/thread-keys.ts, `askedScope`), On Me's card for it, and (not ideal,
 * but useful) a focused selected tab (dom/keyboard/key-location.ts,
 * `declareContainerScope`). */
export const questionScope = (obligation: string) => `question:${obligation}`;

export type ObligationPlaceNames = ReadonlyMap<string, readonly number[]>;
export type ObligationContexts = ReadonlyMap<string | null, ReadonlySet<string>>;

/** Where in a list of obligations each id that names a place stands
 * (records/obligations/place.js, `obligationPlace`): the id of a widget's source and of
 * its context, each with the places in the list of the obligations it names, in the
 * list's order. An id finds candidates, and placing each says whether it stands there,
 * so asking which of them holds a node costs the node's depth
 * (records/current-target.js, `obligationHolding`). The page's inventory publishes its
 * own (`placeNames`); a list made of some of its records takes one where it is made. */
export function obligationPlaceNames(
  items: readonly ServedObligation[],
): ObligationPlaceNames {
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

/** Whether an obligation still asks anything: a withdrawn one stands in no region
 * (records/obligations/place.js, `readObligations`). */
const live = (item: ServedObligation) => item.outcome !== "dropped";

/** Open widget obligations asked by a thread's latest agent message, in message order. */
export function threadAskedObligations<T extends ServedObligation>(
  thread:
    | {
        readonly msgs: readonly { readonly id: string; readonly author: string }[];
        readonly obligations: readonly T[];
      }
    | null
    | undefined,
): readonly T[] {
  const latest = thread?.msgs.findLast((message) => message.author === "agent");
  if (!latest || !thread) return [];
  return thread.obligations.filter(
    (item) =>
      item.message === latest.id &&
      item.source.kind === "widget" &&
      live(item) &&
      item.state !== "ended",
  );
}

/** The live widget obligations of a list, those of the page's markup (`onPage`) and
 * those of a message's (`inMessages`), each in the list's order. The page's inventory
 * publishes its own (`liveWidgets`). */
export function liveWidgetObligations<T extends ServedObligation>(items: readonly T[]) {
  const widgets = items.filter((item) => item.source.kind === "widget" && live(item));
  return {
    onPage: widgets.filter((item) => item.thread === null),
    inMessages: widgets.filter((item) => item.thread !== null),
  };
}

/** The ids of the widget obligations each context holds, so placing every obligation of
 * the inventory costs one pass over it rather than one per obligation. */
export function obligationContexts(
  items: readonly ServedObligation[],
): ObligationContexts {
  const held = new Map<string | null, Set<string>>();
  for (const { id, source, prompt } of items) {
    if (source.kind !== "widget") continue;
    const ids = held.get(prompt.target);
    if (ids) ids.add(id);
    else held.set(prompt.target, new Set([id]));
  }
  return held;
}
