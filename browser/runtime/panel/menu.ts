/* The Leaf menu and the lists it leads to, as the floating panel reads and presses them
   (panel.js): the menu, whose arrangement this module holds (`TOOLS`, `PARTS`), and its
   search, whose rows menu-view.ts draws; Versions (versions-list.ts); and the errors the
   user has met (errors-list.ts). Each row carries what its press says (`PanelEvents`),
   so the view draws every row one way, and the view's update runs what the press does
   (presses.js). */
import type { PanelStoreService } from "./panel-state.js";
import { Atom } from "/vendor/effect-ui.js";
import { type pageControls, readPageControls } from "../base/page-controls.js";
import type { AtomRead } from "../base/state-atom.js";
import { advertisesKeys } from "../dom/keyboard/bindings.js";
import { versionsAtom } from "../features/version-picker.js";
import { inlineText } from "../lib/inline.js";
import { capitalized } from "../lib/words.js";
import { standsAtItsBox } from "../records/comment-field.js";
import { threadName } from "../records/thread/messages.js";
import { threadStateAtom } from "../records/thread/state.js";
import { agentAtom } from "../state/semantic-state.js";
import { canCopy } from "../transport/copy-control.js";
import { errorsAtom, type RaisedError } from "../transport/errors.js";
import type { MenuItem } from "./menu-view.js";
import { referenceFinds } from "./page-keys/command-reference.js";
import { pressesOf } from "./page-keys/touch-controls.js";
import { commandsBefore } from "./page-place.js";
import { PanelEvents } from "./panel-events.js";
import { FOLD } from "./panel-routes.js";
import { panelStatus } from "./page-status.js";
import { threadHolds } from "./threads.js";
import { pressedVersion, versionKey } from "./versions-list.js";

type Control = ReturnType<typeof pageControls>[number];

// The menu's arrangement: the tools that mark up the page, each by the word its press in
// the strip at the menu's head wears; then the rows, a part to each kind of thing the
// user comes to the menu for, with a rule between parts.
const TOOLS: ReadonlyMap<string, string> = new Map([
  ["command:comment.page", "Comment"],
  ["command:select.mode.open", "Select"],
  ["command:draw.mode.enter", "Draw"],
  ["command:design.mode.enter", "Design"],
  ["command:capture.area.open", "Capture"],
]);
const PARTS: readonly (readonly string[])[] = [
  ["errors", "command:history.undo", "accept-all", "command:annotations.toggle"],
  [
    "command:page.search.open",
    "map",
    "command:reading.align.top",
    "command:selection.restore",
    "command:writing.resume",
  ],
  ["versions", "latest", "share", "about"],
  ["keyboard", `command:${FOLD}`],
];

/** Whether an error waits unseen in the Errors list, but the one the field `said`. */
export const errorsWaiting = (get: AtomRead, said: RaisedError | null = null) =>
  get(errorsAtom).some(
    (error) => !error.seen && error !== said && !standsAtItsBox(get, error),
  );

export function createMenu(panel: PanelStoreService) {
  // A row the menu lists: not a mode's way out, at the panel's row's end. A copy
  // shortcut is one only where a copy can work (transport/copy-control.js, `canCopy`).
  const listed = (entry: Control) => !entry.exit && (!entry.copies || canCopy());

  // A page control as a row: a copy shortcut copies; any other control carries its
  // value, its keys and whether pressing it opens a view over the menu. Its keys are
  // those that run it from where focus stands now, read as a field's end reads them
  // (`pressesOf`): the keys of the command it shows keys for (`keysOf`) where those run,
  // else its own command's. So while the user types in the menu's search, which keeps
  // every letter and ⌘-letter for its own editing, no row shows a key.
  function controlRow(entry: Control, get: AtomRead): MenuItem {
    const { key, label, disabled, command } = entry;
    if (entry.copies)
      return {
        key,
        label: `Copy ${label}`,
        disabled,
        copies: { words: entry.copies, name: label },
        detail: entry.title || entry.value || null,
      };
    const borrowed = entry.keysOf ? pressesOf(get, entry.keysOf) : [];
    const steps = borrowed.length || !command ? borrowed : pressesOf(get, command);
    return {
      key,
      label,
      note: entry.note,
      value: entry.value,
      keys: advertisesKeys(get) ? steps : [],
      command,
      urgent: Boolean(entry.urgent),
      disabled,
      opens: key === "versions",
      press: PanelEvents.PressedControl({ key, binding: null }),
    };
  }
  const errorRows = (get: AtomRead): MenuItem[] => {
    const { length } = get(errorsAtom);
    if (!length) return [];
    return [
      {
        key: "errors",
        label: "Errors",
        value: String(length),
        dot: errorsWaiting(get),
        opens: true,
        press: PanelEvents.PressedErrors(),
      },
    ];
  };

  // Every row the menu can list, in its order: the tools, then each part, in runs a rule
  // stands between. A control no part places stands at the foot.
  const partsAtom = Atom.make((get): readonly (readonly MenuItem[])[] => {
    const left = new Map(
      [
        ...errorRows(get),
        ...readPageControls(get)
          .filter(listed)
          .map((entry) => controlRow(entry, get)),
      ].map((row) => [row.key, row]),
    );
    const take = (keys: Iterable<string>) =>
      [...keys].flatMap((key) => {
        const row = left.get(key);
        left.delete(key);
        return row ?? [];
      });
    return [take(TOOLS.keys()), ...PARTS.map(take), [...left.values()]];
  });
  const offeredAtom = Atom.make((get): MenuItem[] => {
    const [tools = [], ...parts] = get(partsAtom);
    return [
      ...tools.map((row) => ({ ...row, tool: TOOLS.get(row.key) })),
      ...parts
        .filter((part) => part.length)
        .flatMap((part, at) => (at ? [{ key: `rule:${at}` }, ...part] : part)),
    ];
  });

  // The menu grows upward from the row, so a row news adds or takes away, such as the
  // newer revision an activation offers, would carry every row above it up or down
  // under the reader. So while one opening of the menu stands, its rows keep the seats
  // they first took, read once as it opens: a row news takes off offer stands disabled,
  // with no key, since no key runs it, and one news offers joins at the next opening.
  // Its head holds its own lines while it is drawn (`MenuStatus`, panel/menu-view.ts).
  const openingAtom = Atom.make((get) =>
    panel.shows("menu", get) ? get(panel.atom).openingId : null,
  );
  const seatsAtom = Atom.make((get) =>
    get(openingAtom) === null ? null : get.once(offeredAtom),
  );

  // What the menu's search finds while the field holds words: rows of the menu and
  // versions by the words they are named by, threads as Threads' own search
  // finds them, and the press that hands the words to the command reference or, where
  // nothing holds them, the page's box.
  function found(words: string, get: AtomRead) {
    const holds = (text: string) =>
      text.toLocaleLowerCase().includes(words.toLocaleLowerCase());
    const rows: MenuItem[] = [
      ...get(partsAtom)
        .flat()
        .filter((row) => holds(inlineText(row.label ?? ""))),
      ...get(threadStateAtom)
        .collection.threads.filter((thread) => threadHolds(get, thread, words))
        .map((thread) => ({
          key: `thread:${thread.key}`,
          label: threadName(thread),
          value: "Thread",
          press: PanelEvents.PressedThread({ key: thread.key }),
        })),
      ...get(versionsAtom)
        .rows.filter((entry) => holds(`${entry.name} ${entry.note ?? ""}`))
        .map((entry) => ({
          key: versionKey(entry),
          label: entry.name,
          note: entry.note,
          value: "Version",
          press: pressedVersion(entry),
        })),
    ];
    return {
      status: null,
      empty: rows.length === 0,
      rows: [
        ...rows,
        { key: "rule" },
        rows.length || referenceFinds(get(commandsBefore), words)
          ? {
              key: "find-commands",
              label: `Search commands for “${words}”`,
              press: PanelEvents.PressedFindCommands({ query: words }),
            }
          : {
              key: "ask-agent",
              label: `Ask ${get(agentAtom)} “${words}”`,
              press: PanelEvents.PressedAskAgent({ words }),
            },
      ],
    };
  }

  // The menu: the tabbed view's first tab, its state over its seated rows or what its
  // search finds.
  function menu(get: AtomRead) {
    const words = get(panel.atom).query.trim();
    if (words) return found(words, get);
    const { tone, summaryParts, adds, addsParts, age } = panelStatus(get);
    const signed = summaryParts[0]?.voice === "agent";
    const now = new Map(get(offeredAtom).map((row) => [row.key, row]));
    const seats = get(seatsAtom) ?? [...now.values()];
    return {
      status: {
        tone,
        speaker: signed ? capitalized(get(agentAtom)) : null,
        summary: summaryParts,
        age: signed ? age : "",
        explain: adds ? addsParts : [],
      },
      empty: false,
      rows: seats.map(
        (seat) =>
          now.get(seat.key) ?? { ...seat, disabled: true, keys: [], dot: false },
      ),
    };
  }

  // The errors the user has met, which the Errors list draws (errors-list.ts) from the
  // errors it opened with, each as it stands now, and whether each can be copied.
  const errors = (opened: readonly RaisedError[], get: AtomRead) => ({
    rows: opened.map((error) => ({
      error,
      live: get(errorsAtom).some(({ id }) => id === error.id),
      stands: Boolean(error.press?.stands(get)),
    })),
    copies: canCopy(),
  });

  return { menu, errors };
}
