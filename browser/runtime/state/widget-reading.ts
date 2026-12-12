/* A widget's reading as Leaf hands it to the widget: the immutable `state` Leaf sets on
   its element (`widgetState`), the Undo each of its units offers (`undoCandidates`), and
   that `state` as the application's current reading holds it (`widgetStateWith`), or a
   root not yet published (`widgetStateIn`), which the class's statics read beside the
   answer they word or judge; and what its decision in force takes off the page
   (`settlementOf`). */
import type { AtomRead } from "../base/state-atom.js";
import type { Atom } from "/vendor/effect-ui.js";
import { applicationState, selectPart, widgetReadingIn } from "./semantic-state.js";
import { decisionFor } from "./registry.js";
import type { SourceElement } from "./page-source.js";
import type { SemanticRoot, WidgetDescriptor } from "./semantic-application.js";
import type { WidgetState } from "../../types/domain.js";

export type WidgetReading = Atom.Type<
  ReturnType<typeof applicationState.selectWidget>["atom"]
>;

export const immutable = <T>(value: T): T => {
  if (value !== null && typeof value === "object" && !Object.isFrozen(value)) {
    for (const child of Object.values(value)) immutable(child);
    Object.freeze(value);
  }
  return value;
};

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
// seat (host/widget-seat.js): each declared verb's folded state,
// with whether the user may act on it now (`available`), the reason they may not where
// Leaf has one to give (`unavailable`), and whether the action in force can be withdrawn
// (`undoable`), which a verb holding a state for each unit says on each unit. A
// verb the agent writes reads as one the user may neither act on nor take back.
const widgetState = ({ state, actions }: WidgetReading): WidgetState =>
  immutable(
    Object.fromEntries(
      Object.entries(state).map(([verb, held]) => {
        const undoable = undoCandidates(actions[verb]);
        const offered = {
          available: actions[verb]?.available ?? false,
          unavailable: actions[verb]?.unavailable ?? null,
        };
        return [
          verb,
          "units" in held
            ? {
                ...held,
                units: Object.fromEntries(
                  Object.entries(held.units).map(([unit, at]) => [
                    unit,
                    { ...at, undoable: undoable.has(unit) },
                  ]),
                ),
                ...offered,
              }
            : { ...held, undoable: undoable.size > 0, ...offered },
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
const descriptorsAtom = selectPart((root) => root.document.descriptors).atom;
const foldedWidgetsAtom = selectPart((root) => root.effective.widgets).atom;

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

/** What a deciding widget's decision in force did: its `outcome`, and the tags of the
 *  widget's children that left the page under it (`retires`). Null where the widget
 *  decides nothing or no decision stands. */
export const settlementOf = (
  get: AtomRead,
  { tag, attrs }: SourceElement,
): { readonly outcome: string; readonly retires: readonly string[] } | null => {
  const decision = decisionFor(tag);
  if (!decision || !attrs.id) return null;
  const outcome = widgetStateWith(get, attrs.id)[decision.verb]?.detail?.outcome;
  return typeof outcome === "string" && Object.hasOwn(decision.retires, outcome)
    ? { outcome, retires: decision.retires[outcome]! }
    : null;
};

// The same `state` as `root` holds it, read once: a root a gesture's transition is
// still computing, which nothing can read through `get` yet (`WidgetWord`).
export const widgetStateIn = (root: SemanticRoot, id: string): WidgetState => {
  const descriptor = root.document.descriptors.get(id);
  if (!descriptor) return (root.effective.widgets.get(id)?.state ?? {}) as WidgetState;
  return widgetState(widgetReadingIn(root, descriptor));
};
