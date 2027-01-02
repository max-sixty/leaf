/* A widget's reading as Leaf hands it to the widget: the immutable `state` Leaf sets on
   its element (`widgetState`), the Undo each of its units offers (`undoCandidates`), and
   that `state` as the application's current reading holds it (`widgetStateWith`); what its
   decision in force takes off the page (`settlementOf`); and the members the user has
   picked in it (`pickedMembers`). */
import { immutable } from "../base/snapshot.js";
import type { AtomRead } from "../base/state-atom.js";
import type { Atom } from "/vendor/effect-ui.js";
import { applicationState, selectPart } from "./semantic-state.js";
import { declarationFor, settlementIn, type Settlement } from "./registry.js";
import { SUGGESTION } from "../shared/suggestion.js";
import type { SourceElement } from "./page-source.js";
import type { WidgetDescriptor } from "./semantic-application.js";
import type { ActionSpec, WidgetState } from "../../types/domain.js";

export type WidgetReading = Atom.Type<
  ReturnType<typeof applicationState.selectWidget>["atom"]
>;

// Each unit of a verb whose action in force the user may take back, with the Undo
// candidate that takes it back.
export const undoCandidates = (
  action: WidgetReading["actions"][string] | undefined,
) => {
  const undo = new Map(action?.undo.map((event) => [event.id, event]));
  const units: Map<string, WidgetReading["actions"][string]["undo"][number]> =
    new Map();
  for (const { unit, event } of action?.inForce ?? []) {
    const candidate = undo.get(event.id);
    if (candidate) units.set(unit, candidate);
  }
  return units;
};

// A widget's reading as the immutable `state` prop Leaf hands a widget through its
// seat (host/widget-host.js): each declared verb's folded state,
// whether the user may act on it now (`available`), and whether the action in force can be
// withdrawn (`undoable`), which a verb holding a state for each unit says on each unit; and
// on the verb that answers the widget's question, whether the agent has the answer
// (`delivered`).
const widgetState = ({ state, actions }: WidgetReading): WidgetState =>
  immutable(
    Object.fromEntries(
      Object.entries(state).map(([verb, held]) => {
        const undoable = undoCandidates(actions[verb]);
        const standing = new Map(
          actions[verb]?.inForce.map(({ unit, event }) => [unit, event.id]),
        );
        const offered = {
          available: actions[verb]?.available ?? false,
        };
        const only =
          actions[verb]?.inForce.length === 1
            ? actions[verb].inForce[0]!.event.id
            : null;
        return [
          verb,
          "units" in held
            ? {
                ...held,
                units: Object.fromEntries(
                  Object.entries(held.units).map(([unit, at]) => {
                    const event = standing.get(unit);
                    return [
                      unit,
                      {
                        ...at,
                        undoable: undoable.has(unit),
                        ...(event !== undefined ? { event } : {}),
                      },
                    ];
                  }),
                ),
                ...offered,
              }
            : {
                ...held,
                undoable: undoable.size > 0,
                ...(only !== null ? { event: only } : {}),
                delivered: actions[verb]?.delivered ?? false,
                ...offered,
              },
        ];
      }),
    ),
  );

// One selection per captured widget, kept while the reading holds its descriptor, so a
// list that words many answers builds each widget's selection once.
const selections: WeakMap<
  WidgetDescriptor,
  ReturnType<typeof applicationState.selectWidget>
> = new WeakMap();

// The captured widgets, of the page's markup and of messages'
// (records/widget-descriptors.js), which change with each revision and each message
// whose markup is captured; and each widget's folded state.
export const descriptorsAtom = selectPart((root) => root.document.descriptors).atom;
export const foldedWidgetsAtom = selectPart((root) => root.effective.widgets).atom;

// The `state` of widget `id` as the application's current reading holds it, which the
// element holds once its own update follows that reading, read through `get`. A
// captured widget's is read through its own selection, so a reader follows that
// widget's state and no other's, and a gesture on another widget doesn't read it
// again. A widget no page has captured has no reading: its folded state, or none, is
// all there is, read from every widget's.
export const widgetStateWith = (get: AtomRead, id: string): WidgetState => {
  const descriptor = get(descriptorsAtom).get(id);
  if (!descriptor) return (get(foldedWidgetsAtom).get(id)?.state ?? {}) as WidgetState;
  let selection = selections.get(descriptor);
  if (!selection)
    selections.set(descriptor, (selection = applicationState.selectWidget(descriptor)));
  return widgetState(get(selection.atom));
};

/** What the user last recorded with each verb of widget `id` that has something standing,
 *  for `unit` where the verb keeps a state for each. */
export const standingActs = (get: AtomRead, id: string, unit?: string) =>
  Object.values(widgetStateWith(get, id)).flatMap((held) => {
    const at = held && "units" in held ? held.units[unit ?? ""] : held;
    return at?.detail ? [at] : [];
  });

/** What the decision in force on the widget drawn from `source` did (`settlementIn`). */
export const settlementOf = (
  get: AtomRead,
  { tag, attrs }: SourceElement,
): Settlement | null =>
  tag === SUGGESTION && attrs.id
    ? settlementIn(tag, widgetStateWith(get, attrs.id))
    : null;

/** The ids of the members the user has picked in a widget whose question they answer by
 *  picking its members (`verbs`): those their latest act records, which may be marks they
 *  have yet to send, else those the author marked, as in a group authored settled with its
 *  pick `selected`. */
export function pickedMembers(get: AtomRead, widget: Element): ReadonlySet<unknown> {
  const verb = declarationFor(widget)?.question;
  const held = get(foldedWidgetsAtom).get(widget.id);
  const picks = (spec: ActionSpec | undefined) => spec?.record?.kind === "attribute";
  if (!verb || !held || !picks(held.specs.get(verb))) return new Set();
  const last = held.entries.findLast(({ spec }) => picks(spec));
  const value = last ? last.value : held.state[verb]?.value;
  return new Set(Array.isArray(value) ? value : []);
}
