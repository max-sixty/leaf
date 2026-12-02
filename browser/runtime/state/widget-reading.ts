/* A widget's reading as Leaf hands it to the widget: the immutable `state` Leaf sets on
   its element (`widgetState`), the Undo each of its units offers (`undoCandidates`), and
   that `state` as the application's current reading holds it (`currentWidgetState`),
   which the class's statics read beside the answer they word or judge. */
import { Atom } from "/vendor/effect-ui.js";
import { readAtom, untrackedRead } from "../base/state-atom.js";
import { applicationState, readApplication } from "./semantic-state.js";
import type { WidgetDescriptor } from "./semantic-application.js";
import type { WidgetState } from "../../types/domain.js";

export type WidgetReading = ReturnType<
  ReturnType<typeof applicationState.selectWidget>["read"]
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

// A widget's reading as the immutable `state` property Leaf sets on an element it
// drives from outside (host/element-integration.js): each declared verb's folded state,
// with whether the user may act on it now (`available`), the reason they may not where
// Leaf has one to give (`unavailable`), and whether `lf-undo` would take back the action
// in force (`undoable`), which a verb holding a state for each unit says on each unit. A
// verb the agent writes reads as one the user may neither act on nor take back.
export const widgetState = ({ state, actions }: WidgetReading): WidgetState =>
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

// The `state` of widget `id` as the application's current reading holds it, which the
// element holds once its own update follows that reading. A widget no page has
// captured has no reading: its folded state, or none, is all there is. It is read
// without following the reading: a caller follows the answer it reads beside it, and
// following every widget's state would read each caller again on every gesture.
export const currentWidgetState = (id: string): WidgetState => {
  const root = untrackedRead(readApplication);
  const descriptor = root.document.descriptors.get(id);
  if (!descriptor) return (root.effective.widgets.get(id)?.state ?? {}) as WidgetState;
  let selection = selections.get(descriptor);
  if (!selection)
    selections.set(descriptor, (selection = applicationState.selectWidget(descriptor)));
  // Pull inside `Atom.batch` so a stale selection rebuilt during an outer batch's
  // commit phase queues notifications rather than re-entering subscribers immediately.
  let reading!: WidgetReading;
  Atom.batch(() => {
    reading = readAtom(selection.atom);
  });
  return widgetState(reading);
};
