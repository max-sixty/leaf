/* Compiled from widget_verbs.ts by build/typescript.mjs; edit that file. */ /* The verbs of a widget as the page reads them (check-api.ts, `readWidget`), in the
   terms a test asserts on. */
import { readAtom, readWidget } from "/runtime/check-api.js";












/** Each verb the widget `owner` holds a state for or offers the user, by name. */
export function verbs(owner         )                       {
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
