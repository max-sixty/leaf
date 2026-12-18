/* The verbs of a widget as the page reads them (check-api.ts, `readWidget`), in the
   terms a test asserts on. */
import { readAtom, readWidget } from "/runtime/check-api.js";

type Verb = {
  /** The verb's folded value, or null where the widget holds none. */
  value: unknown;
  /** The action in force on the whole widget, or null. */
  action: string | null;
  /** For a verb that holds a state for each unit, the action in force on each. */
  units: Record<string, string | null> | null;
  /** Whether the user may act on it now: false for a verb the agent writes. */
  available: boolean;
};

/** Each verb the widget `owner` holds a state for or offers the user, by name. */
export function verbs(owner: Element): Record<string, Verb> {
  const { state, actions } = readWidget(owner, readAtom);
  const names = new Set([...Object.keys(state), ...Object.keys(actions)]);
  return Object.fromEntries(
    [...names].map((verb) => {
      const held = state[verb];
      const units = held && "units" in held ? held.units : null;
      return [
        verb,
        {
          value: held?.value ?? null,
          action: held && !("units" in held) ? held.action : null,
          units:
            units &&
            Object.fromEntries(
              Object.entries(units).map(([unit, at]) => [unit, at.action]),
            ),
          available: actions[verb]?.available ?? false,
        },
      ];
    }),
  );
}
