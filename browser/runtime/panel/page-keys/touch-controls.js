/* Compiled from touch-controls.ts by build/typescript.mjs; edit that file. */ /* The page's commands a finger reaches, as rows of the page's controls
 * (base/page-controls.ts), read from the keyboard's reading: each row an owner reports
 * with `touch` (dom/keyboard/key-reading.ts) is a row of the menu, in the part of the
 * menu it names, and stands in the floating panel's menu. The innermost mode the
 * reading names, such as page search or Draw mode, is the panel's way out of it, drawn as
 * Close's ✕, and the panel names it beside the ✕ by its words
 * (dom/keyboard/shown-keys.ts, `modeSays`).
 * Words, availability and the press all come from the same reports as the keys, and a
 * press asks for the command by its address, as its key does.
 *
 * Each row is registered the first time the reading lists its command
 * (`touchControlsLayer`), and from then on reads the reading through `get` where the menu
 * reads it, so a row says what its owner reports now.
 */
import { Atom, Effect, Equal, Layer, Stream } from "/vendor/effect-ui.js";
import { capitalized } from "../../lib/words.js";
import { PAGE_CONTROL_RANK, registerPageControl } from "../../base/page-controls.js";
import { returnPlace } from "../../records/history.js";
import { quickShortcutsAtom, spell } from "../../dom/keyboard/bindings.js";
import {
  readKeys,


} from "../../dom/keyboard/key-reading.js";
import { keyLocationAt } from "../../dom/keyboard/key-location.js";
import { askKey } from "../../dom/keyboard/outside-keys.js";
import { keyReading } from "../../dom/keyboard/shown-keys.js";
import { readAtom,               } from "../../base/state-atom.js";

/** The presses that reach the command `id` from where the user is now, one after another,
 *  each spelled as a key chip spells it: its first key, else the keys of the doors that
 *  lead to it, as `g T` leads to Threads. Empty where none does, as while a text box
 *  keeps the command's letter for its typing. A field's end and a menu row show these. */
export const pressesOf = (get          , id        )                    => {
  const listed = keyReading(get)?.reading.commands.find(({ at }) => at.command === id);
  return (listed?.keys.length ? listed.keys.slice(0, 1) : (listed?.through ?? [])).map(
    spell,
  );
};
// The page itself, with nothing on it focused.
const ON_THE_PAGE              = {
  on: [],
  control: {
    types: false,
    names: false,
    steps: [],
    presses: [],
    expanded: null,
    rtl: false,
  },
  around: [],
};
/** What `?` would list on the page itself. `addressOf` falls back to it, so a click on one
 *  of the page's controls reaches its command while focus sits in a box that keeps the
 *  command's key. */
export const onThePage = Atom.make((get) => {
  const mirrored = keyReading(get);
  return mirrored
    ? readKeys(
        { location: ON_THE_PAGE, scopes: mirrored.input.scopes },
        get(quickShortcutsAtom),
      ).commands
    : [];
});
/** What `?` would list on `on`, as the command reference lists it opening there. */
export const commandsAt = Atom.family((on         ) =>
  Atom.make((get) => {
    const mirrored = keyReading(get);
    return mirrored
      ? readKeys(
          { location: get(keyLocationAt(on)), scopes: mirrored.input.scopes },
          get(quickShortcutsAtom),
        ).commands
      : [];
  }),
);
/** The address of the command `id` where the user is now, falling back to the page-level
 *  reading so clicking a panel control while focus sits inside a box still reaches it. */
export const addressOf = (get          , id        )                    => {
  const reading = keyReading(get)?.reading;
  return (
    reading?.bindings.find(({ to }) => to.command === id)?.to ??
    reading?.commands.find(({ at }) => at.command === id)?.at ??
    reading?.touch.find(({ at, runs }) => runs && at.command === id)?.at ??
    get(onThePage).find(({ at }) => at.command === id)?.at ??
    null
  );
};

const touchRow = (get          , command        ) =>
  keyReading(get)?.reading.touch.find(({ at }) => at.command === command) ?? null;
function place(command        ) {
  return registerPageControl({
    key: `command:${command}`,
    rank: PAGE_CONTROL_RANK.commands,
    command,
    // The row's tooltip says no description: its words say what pressing it does, and
    // the command reference explains the command. The user chose that over the rows for
    // Select mode and Design mode explaining the mode over the page on every hover.
    label: (get) => touchRow(get, command)?.words ?? "",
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

// The mode the user is in now, whose way out this row is, named by that row's title.
const mode = (get          ) => keyReading(get)?.reading.mode ?? null;
const MODE_EXIT = "mode:exit";
function placeModeExit() {
  return registerPageControl({
    key: MODE_EXIT,
    rank: PAGE_CONTROL_RANK.exit,
    exit: true,
    label: (get) => capitalized(mode(get)?.title ?? ""),
    action: "close",
    group: "page",
    offered: (get) => Boolean(mode(get)),
    disabled: (get) => !mode(get)?.runs,
    press: () => {
      const held = mode(readAtom);
      if (held?.runs) askKey(held.exit);
    },
  });
}

const touchCommands = Atom.make((get) => {
  const reading = keyReading(get)?.reading;
  return reading ? reading.touch.map(({ at }) => at.command) : null;
}).pipe(Atom.withEquality(Equal.equals));

/** Register a row for each command the reading lists for a finger that has none yet, and
 *  for the active mode's exit, whenever the keyboard reading changes, each withdrawn as
 *  the root's scope closes. */
export const touchControlsLayer = Layer.effectDiscard(
  Effect.gen(function* () {
    const placed = new Map                    ();
    yield* Effect.addFinalizer(() =>
      Effect.sync(() => {
        for (const withdraw of placed.values()) withdraw();
      }),
    );
    yield* Atom.toStream(touchCommands).pipe(
      Stream.runForEach((commands) =>
        Effect.sync(() => {
          if (!commands) return;
          // Every row this reading lists, as one change to the page's controls.
          Atom.batch(() => {
            if (!placed.has(MODE_EXIT)) placed.set(MODE_EXIT, placeModeExit());
            for (const command of commands)
              if (!placed.has(command)) placed.set(command, place(command));
          });
        }),
      ),
      Effect.forkScoped({ startImmediately: true }),
    );
  }),
);
