/* Compiled from touch-controls.ts by build/typescript.mjs; edit that file. */ /* The page's commands a finger reaches, as rows of the page's controls
 * (base/page-controls.ts), read from the keyboard's reading: each row an owner reports
 * with `touch` (dom/keyboard/key-reading.ts) is a row of the menu, in the part of the
 * menu it names, and stands in the floating panel's menu. The innermost stance the
 * reading names, such as page search or Draw mode, is the panel's way out of it, drawn as
 * Close's ✕, and the panel names it beside the ✕ by its words (status-context.ts).
 * Words, availability and the press all come from the same reports as the keys, and a
 * press asks for the command by its address, as its key does.
 *
 * Each row is registered the first time the reading lists its command, in the repaint
 * frame (`paintTouchControls`), and from then on reads the reading through `get` where
 * the menu reads it, so a row says what its owner reports now.
 */
import { Atom } from "/vendor/effect-ui.js";
import { capitalized } from "../../lib/words.js";
import {
  PAGE_CONTROL_RANK,
  pageControlsChanged,
  registerPageControl,
} from "../../base/page-controls.js";
import { returnPlace } from "../../records/history.js";
import { quickShortcutsAtom, spell } from "../../dom/keyboard/bindings.js";
import {
  readKeys,
  sameAddress,


} from "../../dom/keyboard/key-reading.js";
import { askKey } from "../../dom/keyboard/outside-keys.js";
import { keyReading } from "../../dom/keyboard/shown-keys.js";
import { readAtom,               } from "../../base/state-atom.js";

/** The presses that reach the command `id` from where the user is now, each spelled as a
 *  key chip spells it: its own key, else the keys of the doors that lead to it, as `g T`
 *  leads to Threads. Empty where none does. */
export const pressesOf = (get          , id        )                    => {
  const listed = keyReading(get)?.reading.commands.find(({ at }) => at.command === id);
  return (listed?.keys.length ? listed.keys : (listed?.through ?? [])).map(spell);
};
// The page itself, with nothing on it focused.
const ON_THE_PAGE              = {
  on: [],
  control: {
    types: false,
    yields: [],
    names: false,
    steps: [],
    presses: [],
    expanded: null,
    rtl: false,
  },
  around: [],
};
// What `?` would list on the page itself: the page's controls are the page's commands, so
// a menu row names the keys that run its command there, wherever in the panel the user
// reads the menu, as its search box keeps every letter while they type in it.
const onThePage = Atom.make((get) => {
  const mirrored = keyReading(get);
  return mirrored
    ? readKeys(
        { location: ON_THE_PAGE, scopes: mirrored.input.scopes },
        get(quickShortcutsAtom),
      ).commands
    : [];
});
/** The presses a menu row shows for the command `id`, as they work on the page: its first
 *  key, or the doors that lead to it one after another, as `g H`. */
export const shortcutOf = (get          , id        )                    => {
  const listed = get(onThePage).find(({ at }) => at.command === id);
  return (listed?.keys.length ? listed.keys.slice(0, 1) : (listed?.through ?? [])).map(
    spell,
  );
};
/** The address of the command `id` where the user is now, as a key of it or `?` names it. */
export const addressOf = (get          , id        )                    => {
  const reading = keyReading(get)?.reading;
  return (
    reading?.bindings.find(({ to }) => to.command === id)?.to ??
    reading?.commands.find(({ at }) => at.command === id)?.at ??
    reading?.touch.find(({ at }) => at.command === id)?.at ??
    null
  );
};

const touchRow = (get          , command        ) =>
  keyReading(get)?.reading.touch.find(({ at }) => at.command === command) ?? null;
const registered = new Set        ();

function place(command        ) {
  registered.add(command);
  registerPageControl({
    key: `command:${command}`,
    rank: PAGE_CONTROL_RANK.commands,
    command,
    label: (get) => touchRow(get, command)?.words ?? "",
    // The key that reaches it, which the menu shows beside the words. The row's tooltip
    // says no description: its words say what pressing it does, and the command
    // reference explains the command. The user chose that over the rows for Select mode
    // and Design mode explaining the mode over the page on every hover.
    shortcut: (get) => shortcutOf(get, command),
    group: (get) => touchRow(get, command)?.group ?? "page",
    offered: (get) => Boolean(touchRow(get, command)),
    disabled: (get) => !touchRow(get, command)?.runs,
    // A command that acts on where the reader stood gets that place back before it runs,
    // and is asked for with the key that pressed the row, if any.
    press: (held                                          , binding = null) => {
      const row = touchRow(readAtom, command);
      if (!row?.runs) return;
      if (row.retains && held) returnPlace(held);
      askKey(row.at, binding);
    },
  });
}

// The way out of the stance the user is in now: the words of its exit row, as its
// owner reported it.
const stanceExit = (get          ) => {
  const reading = keyReading(get);
  const stance = reading?.reading.stance;
  if (!stance) return null;
  const row = reading.input.scopes
    .flatMap((scope) =>
      scope.rows.map((one) => ({
        address: { scope: scope.scope, of: scope.of },
        row: one,
      })),
    )
    .find(({ address, row: one }) =>
      sameAddress({ ...address, command: one.command }, stance.exit),
    )?.row;
  return {
    label: capitalized(row?.title ?? "close"),
    runs: stance.runs,
    at: stance.exit,
  };
};
let stanceRegistered = false;
function placeStanceExit() {
  stanceRegistered = true;
  registerPageControl({
    key: "stance:exit",
    rank: PAGE_CONTROL_RANK.exit,
    exit: true,
    label: (get) => stanceExit(get)?.label ?? "",
    action: "close",
    group: "page",
    offered: (get) => Boolean(stanceExit(get)),
    disabled: (get) => !stanceExit(get)?.runs,
    press: () => {
      const exit = stanceExit(readAtom);
      if (exit?.runs) askKey(exit.at);
    },
  });
}

/** Register a row for each command the reading lists for a finger that has none yet. */
export function paintTouchControls() {
  const reading = keyReading(readAtom)?.reading;
  if (!reading) return;
  let added = false;
  if (!stanceRegistered) {
    placeStanceExit();
    added = true;
  }
  for (const { at } of reading.touch) {
    if (registered.has(at.command)) continue;
    place(at.command);
    added = true;
  }
  if (added) pageControlsChanged();
}
