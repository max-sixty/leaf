/* Compiled from navigation_keyboard_journey.ts by build/typescript.mjs; edit that file. */ /* What tests/browser/navigation/test_keyboard_journey.py reads inside the page. */
import { keyReading, readAtom } from "/runtime/check-api.js";

const listed = (prefix        ) =>
  keyReading(readAtom)?.reading.commands.some(({ at }) =>
    at.command.startsWith(prefix),
  ) ?? false;

/** Whether `?` would list a command whose id starts with `prefix` from where the user
 *  is now. */
export function lists(prefix        )          {
  return listed(prefix);
}

/** Whether `?` would list no command whose id starts with `prefix`. */
export function listsNone(prefix        )          {
  return !listed(prefix);
}
