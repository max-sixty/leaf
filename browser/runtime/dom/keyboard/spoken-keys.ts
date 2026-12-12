/* What an announcement says of the keys that run commands now, read off the reading the
   listener runs (shown-keys.ts, `keyReading`), so it names no key a nearer scope, a
   focused field or an earlier step of Escape takes, as a drawing's composer takes `z`.

   Each command is said by the keys that reach it, as a listener hears them, since a screen
   reader renders a chip's "esc" literally, or by its label where none of them carries a
   modifier, after its title as the reading lists it. Commands doing one thing under one
   title, as a mode's own key and the Escape that leaves it, are said once ("w or Escape
   exit Draw mode"). A touchscreen hears no keys, as it is shown none (`advertisesKeys`);
   a finger uses the controls on screen. An announcement reads this as it is said, after
   the gesture's frame (transport/notifications.ts), so the reading has the scopes the
   gesture brought. */
import { readAtom } from "../../base/state-atom.js";
import { advertisesKeys, parsed, spokenBinding } from "./bindings.js";
import type { KeyAddress } from "./key-reading.js";
import { keyReading } from "./shown-keys.js";

/** A command an announcement names: by its scope and id, and by what it acts on where
 *  that matters, else wherever it acts; under `title` where the announcement says two
 *  commands as one, as `n` and `N` are "next / previous match", else as `?` lists it. */
export type SaidCommand = Omit<KeyAddress, "of"> & {
  readonly of?: string | undefined;
  readonly title?: string | undefined;
};

/** The keys that run each of `commands` now, after its title, in the order given. */
export function sayingKeys(commands: readonly SaidCommand[]) {
  const reading = advertisesKeys(readAtom) ? keyReading(readAtom)?.reading : null;
  if (!reading) return "";
  const said = new Map<string, string[]>();
  for (const { scope, of, command, title: saidAs } of commands) {
    const names = (to: KeyAddress) =>
      to.scope === scope &&
      to.command === command &&
      (of === undefined || to.of === of);
    const reached = reading.bindings
      .filter(({ to }) => names(to))
      .map(({ binding }) => binding);
    const listed = reading.commands.find(({ at }) => names(at));
    if (!reached.length || !listed) continue;
    const { label } = listed;
    const title = saidAs ?? listed.title;
    const keys =
      label === null || reached.some((binding) => parsed(binding).mods.length)
        ? reached.map(spokenBinding).join(" or ")
        : label;
    said.set(title, [...(said.get(title) ?? []), keys]);
  }
  return [...said].map(([title, keys]) => `${keys.join(" or ")} ${title}`).join(", ");
}
