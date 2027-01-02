/* The page's commands a finger reaches, as rows of the page's controls
 * (base/page-controls.ts), read from the keyboard's reading: each row an owner reports
 * with `touch` (dom/keyboard/key-reading.ts) is a control of the floating panel's menu,
 * which places it (panel/menu.ts). The innermost mode the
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
import { capitalized } from "../../lib/text-format.js";
import { registerPageControl } from "../../base/page-controls.js";
import { History, type HistoryService } from "../../records/history.js";
import { quickShortcutsAtom } from "../../dom/keyboard/bindings.js";
import {
  readKeys,
  type KeyAddress,
  type KeyLocation,
} from "../../dom/keyboard/key-reading.js";
import { askKey } from "../../dom/keyboard/key-scopes.js";
import { keyReading } from "../../dom/keyboard/shown-keys.js";
import { readAtom, type AtomRead } from "../../base/state-atom.js";

/** The presses that reach the command `id` from where the user is now, one after another,
 *  each as its binding: its first key, else the keys of the doors that
 *  lead to it, as `g T` leads to Threads. Empty where none does, as while a text box
 *  keeps the command's letter for its typing. A field's end and a menu row show these. */
export const pressesOf = (
  get: AtomRead,
  id: string,
  commands = keyReading(get).reading.commands,
): readonly string[] => {
  const listed = commands.find(({ at }) => at.command === id);
  return listed?.keys.length ? listed.keys.slice(0, 1) : (listed?.through ?? []);
};
const withQuickKeys = Atom.make((get) =>
  get(quickShortcutsAtom)
    ? keyReading(get).reading.commands
    : readKeys(keyReading(get).input, true).commands,
);
/** Whether a key would reach the command `id` from where the user is if quick keyboard
 *  shortcuts were on. A button that leaves where its key doesn't run asks this, so a user
 *  who turned the keys off keeps the button. */
export const quickKeysReach = (get: AtomRead, id: string) =>
  pressesOf(get, id, get(withQuickKeys)).length > 0;
// The page itself, with nothing on it focused.
const ON_THE_PAGE: KeyLocation = {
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
const onThePage = Atom.make(
  (get) =>
    readKeys(
      { location: ON_THE_PAGE, scopes: keyReading(get).input.scopes },
      get(quickShortcutsAtom),
    ).commands,
);
/** The address of the command `id` where the user is now, falling back to the page-level
 *  reading so clicking a panel control while focus sits inside a box still reaches it. */
export const addressOf = (get: AtomRead, id: string): KeyAddress | null => {
  const reading = keyReading(get).reading;
  return (
    reading.bindings.find(({ to }) => to.command === id)?.to ??
    reading.commands.find(({ at }) => at.command === id)?.at ??
    reading.touch.find(({ at, runs }) => runs && at.command === id)?.at ??
    get(onThePage).find(({ at }) => at.command === id)?.at ??
    null
  );
};

const touchRow = (get: AtomRead, command: string) =>
  keyReading(get).reading.touch.find(({ at }) => at.command === command) ?? null;
function place(command: string, returnPlace: HistoryService["returnPlace"]) {
  return registerPageControl({
    key: `command:${command}`,
    command,
    // The row's tooltip says no description: its words say what pressing it does, and
    // the command reference explains the command. The user chose that over the rows for
    // Select mode and Design mode explaining the mode over the page on every hover.
    label: (get) => touchRow(get, command)?.words ?? "",
    offered: (get) => Boolean(touchRow(get, command)),
    disabled: (get) => !touchRow(get, command)?.runs,
    stays: (get) => Boolean(touchRow(get, command)?.stays),
    // A command that acts on where the reader stood gets that place back before it runs,
    // and is asked for with the key that pressed the row, if any.
    press: (
      held: Parameters<HistoryService["returnPlace"]>[0] | null,
      binding = null,
    ) => {
      const row = touchRow(readAtom, command);
      if (!row?.runs) return;
      if (row.retains && held) returnPlace(held);
      askKey(row.at, binding);
    },
  });
}

// The mode the user is in now, whose way out this row is, named by that row's title.
const mode = (get: AtomRead) => keyReading(get).reading.mode;
const MODE_EXIT = "mode:exit";
function placeModeExit() {
  return registerPageControl({
    key: MODE_EXIT,
    exit: true,
    label: (get) => capitalized(mode(get)?.title ?? ""),
    action: "close",
    offered: (get) => Boolean(mode(get)),
    disabled: (get) => !mode(get)?.runs,
    press: () => {
      const held = mode(readAtom);
      if (held?.runs) askKey(held.exit);
    },
  });
}

const touchCommands = Atom.make((get) =>
  keyReading(get).reading.touch.map(({ at }) => at.command),
).pipe(Atom.withEquality(Equal.equals));

/** Register a row for each command the reading lists for a finger that has none yet, and
 *  for the active mode's exit, whenever the keyboard reading changes, each withdrawn as
 *  the root's scope closes. */
export const touchControlsLayer = Layer.effectDiscard(
  Effect.gen(function* () {
    const history = yield* History;
    const placed = new Map<string, () => void>();
    yield* Effect.addFinalizer(() =>
      Effect.sync(() => {
        for (const withdraw of placed.values()) withdraw();
      }),
    );
    yield* Atom.toStream(touchCommands).pipe(
      Stream.runForEach((commands) =>
        Effect.sync(() => {
          // Every row this reading lists, as one change to the page's controls.
          Atom.batch(() => {
            if (!placed.has(MODE_EXIT)) placed.set(MODE_EXIT, placeModeExit());
            for (const command of commands)
              if (!placed.has(command))
                placed.set(command, place(command, history.returnPlace));
          });
        }),
      ),
      Effect.forkScoped({ startImmediately: true }),
    );
  }),
);
