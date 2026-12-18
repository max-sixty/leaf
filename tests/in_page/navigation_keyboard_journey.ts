/* What tests/browser/navigation/test_keyboard_journey.py reads inside the page. */
import { keyReading, readAtom } from "/runtime/check-api.js";

const listed = (prefix: string) =>
  keyReading(readAtom)?.reading.commands.some(({ at }) =>
    at.command.startsWith(prefix),
  ) ?? false;

/** Whether `?` would list a command whose id starts with `prefix` from where the user
 *  is now. */
export function lists(prefix: string): boolean {
  return listed(prefix);
}

/** Whether `?` would list no command whose id starts with `prefix`. */
export function listsNone(prefix: string): boolean {
  return !listed(prefix);
}
