/* Compiled from widget-reading.ts by build/typescript.mjs; edit that file. */ /* A widget's reading as Leaf hands it to the widget: the immutable `state` Leaf sets on
   its element (`widgetState`), the Undo each of its units offers (`undoCandidates`), and
   that `state` as the application's current reading holds it (`widgetStateWith`); and what its decision in force takes off the page
   (`settlementOf`). */
import { immutable } from "../base/snapshot.js";


import { applicationState, selectPart } from "./semantic-state.js";
import { settlementIn,                 } from "./registry.js";
import { SUGGESTION } from "../lib/suggestion.js";








// Each unit of a verb whose action in force the user may take back, with the Undo
// candidate that takes it back.
export const undoCandidates = (
  action                                              ,
) => {
  const undo = new Map(action?.undo.map((event) => [event.id, event]));
  const units                                                                =
    new Map();
  for (const { unit, event } of action?.inForce ?? []) {
    const candidate = undo.get(event.id);
    if (candidate) units.set(unit, candidate);
  }
  return units;
};

// A widget's reading as the immutable `state` prop Leaf hands a widget through its
// seat (host/widget-seat.js): each declared verb's folded state,
// whether the user may act on it now (`available`), and whether the action in force can be
// withdrawn (`undoable`), which a verb holding a state for each unit says on each unit; and
// on the verb that answers the widget's question, whether the agent has the answer
// (`delivered`). A
// verb the agent writes reads as one the user may neither act on nor take back.
const widgetState = ({ state, actions }               )              =>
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
            ? actions[verb].inForce[0] .event.id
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
const selections


  = new WeakMap();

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
export const widgetStateWith = (get          , id        )              => {
  const descriptor = get(descriptorsAtom).get(id);
  if (!descriptor) return (get(foldedWidgetsAtom).get(id)?.state ?? {})               ;
  let selection = selections.get(descriptor);
  if (!selection)
    selections.set(descriptor, (selection = applicationState.selectWidget(descriptor)));
  return widgetState(get(selection.atom));
};

/** What the user last recorded with each verb of widget `id` that has something standing,
 *  for `unit` where the verb keeps a state for each. */
export const standingActs = (get          , id        , unit         ) =>
  Object.values(widgetStateWith(get, id)).flatMap((held) => {
    const at = held && "units" in held ? held.units[unit ?? ""] : held;
    return at?.detail ? [at] : [];
  });

/** What the decision in force on the widget drawn from `source` did (`settlementIn`). */
export const settlementOf = (
  get          ,
  { tag, attrs }               ,
)                    =>
  tag === SUGGESTION && attrs.id
    ? settlementIn(tag, widgetStateWith(get, attrs.id))
    : null;
