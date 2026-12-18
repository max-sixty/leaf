/* Compiled from navigation_keyboard_journey.ts by build/typescript.mjs; edit that file. */ /* What tests/browser/navigation/test_keyboard_journey.py reads inside the page. */
import { keyReading, readAtom } from "/runtime/check-api.js";

const commands = (prefix        ) =>
  keyReading(readAtom)?.reading.commands.filter(({ at }) =>
    at.command.startsWith(prefix),
  ) ?? [];
const listed = (prefix        ) => commands(prefix).length > 0;

/** Whether `?` would list a command whose id starts with `prefix` from where the user
 *  is now. */
export function lists(prefix        )          {
  return listed(prefix);
}

/** Whether `?` would list no command whose id starts with `prefix`. */
export function listsNone(prefix        )          {
  return !listed(prefix);
}

/** Whether a pick from `?` runs each command it lists whose id starts with `prefix`, in
 *  its order: false for one it lists for its keys alone, which the browser answers. */
export function picksRun(prefix        )            {
  return commands(prefix).map(({ runs }) => runs);
}
