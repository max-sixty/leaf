/* The Leaf menu and the lists it leads to, as the floating panel reads and presses them
   (panel.js): the menu, its groups (Navigate, Annotations) and its search, whose rows
   menu-view.ts draws; Versions (versions-list.ts); and the errors the user has met
   (errors-list.ts). Each row carries what its press says (`PanelEvents`), so the view
   draws every row one way, and the view's update runs what the press does
   (presses.js). */
import { panelAtom, panelShows } from "./panel-state.js";
import { Atom } from "/vendor/effect-ui.js";
import { annotationsHiddenAtom } from "../annotations/annotation-layer.js";
import { type pageControls, readPageControls } from "../base/page-controls.js";
import type { AtomRead } from "../base/state-atom.js";
import { advertisesKeys } from "../dom/keyboard/bindings.js";
import { versionsAtom } from "../features/version-picker.js";
import { inlineText } from "../lib/inline.js";
import { standsAtItsBox } from "../records/comment-field.js";
import { threadName } from "../records/thread/messages.js";
import { threadStateAtom } from "../records/thread/state.js";
import { agentAtom } from "../state/semantic-state.js";
import { canCopy } from "../transport/copy-control.js";
import { errorsAtom, type RaisedError } from "../transport/errors.js";
import type { MenuItem } from "./menu-view.js";
import { referenceFinds } from "./page-keys/command-reference.js";
import { commandsAt, onThePage, pressesOf } from "./page-keys/touch-controls.js";
import { placeBefore } from "./page-place.js";
import { PanelEvents } from "./panel-events.js";
import { FOLD, GROUPS, HELD_ELSEWHERE } from "./panel-routes.js";
import { CONNECTING, panelStatus } from "./page-status.js";
import { threadHolds } from "./threads.js";
import { pressedVersion, versionKey } from "./versions-list.js";

type Control = ReturnType<typeof pageControls>[number];

/** Whether an error waits unseen in the Errors list, but the one the field `said`. */
export const errorsWaiting = (get: AtomRead, said: RaisedError | null = null) =>
  get(errorsAtom).some(
    (error) => !error.seen && error !== said && !standsAtItsBox(get, error),
  );

export function createMenu() {
  // A row the menu or a group lists: neither held elsewhere nor a mode's way out, at
  // the row's end. A copy shortcut is one only where a copy can work
  // (transport/copy-control.js, `canCopy`). A clipboard may still refuse a write, after
  // which the menu drops its copy shortcuts (`copyRefused`).
  const listed = (entry: Control, get: AtomRead) =>
    !entry.exit &&
    !HELD_ELSEWHERE.includes(entry.key) &&
    (!entry.copies || (!get(panelAtom).copyRefused && canCopy()));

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
      foundBy: entry.foundBy,
      value: entry.value,
      keys: advertisesKeys(get) ? steps : [],
      command,
      urgent: Boolean(entry.urgent),
      disabled,
      opens: key === "versions",
      press: PanelEvents.PressedControl({ key, binding: null }),
    };
  }
  const controlsAtom = Atom.make((get) =>
    readPageControls(get, { includeGroup: true }),
  );
  const inGroup = (group: string, get: AtomRead) =>
    get(controlsAtom).filter((entry) => entry.group === group && listed(entry, get));
  const groupRows = (get: AtomRead): MenuItem[] =>
    GROUPS.filter(({ name }) => inGroup(name, get).length).map(({ name, label }) => ({
      key: `group:${name}`,
      label,
      value: name === "annotate" && get(annotationsHiddenAtom) ? "Hidden" : "",
      opens: true,
      press: PanelEvents.PressedGroup({ name }),
    }));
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

  // Comment on the page leads, then Versions, followed by the rest in rank order.
  const LEADS = ["command:comment.page", "versions"];
  const lead = ({ key }: Control) => (LEADS.indexOf(key) + 3) % 3;
  const offeredAtom = Atom.make((get): MenuItem[] => {
    const held = (key: string) =>
      get(controlsAtom)
        .filter((entry) => entry.key === key)
        .map((entry) => controlRow(entry, get));
    return [
      ...errorRows(get),
      ...inGroup("page", get)
        .sort((a, b) => lead(a) - lead(b))
        .map((entry) => controlRow(entry, get)),
      ...groupRows(get),
      { key: "rule" },
      ...held("keyboard"),
      ...held(`command:${FOLD}`),
    ];
  });

  // The menu grows upward from the row, so a row news adds or takes away, such as the
  // newer revision an activation offers, would carry every row above it up or down
  // under the reader. So while one opening of the menu stands, its rows keep the seats
  // they first took, read once as it opens: a row news takes off offer stands disabled,
  // with no key, since no key runs it, and one news offers joins at the next opening.
  // Its head holds its own lines while it is drawn (`MenuStatus`, panel/menu-view.ts).
  const openingAtom = Atom.make((get) =>
    panelShows("menu", get) ? get(panelAtom).openingId : null,
  );
  const seatsAtom = Atom.make((get) =>
    get(openingAtom) === null ? null : get.once(offeredAtom),
  );

  // What the menu's search finds while the field holds words: rows of the menu and its
  // groups and versions by the words they are named by, threads as Threads' own search
  // finds them, and the press that hands the words to the command reference or, where
  // nothing holds them, the page's box.
  function found(words: string, get: AtomRead) {
    const holds = (text: string) =>
      text.toLocaleLowerCase().includes(words.toLocaleLowerCase());
    const reached = get(controlsAtom).filter(
      (entry) =>
        !entry.exit &&
        (listed(entry, get) || HELD_ELSEWHERE.includes(entry.key)) &&
        (entry.group === "page" || GROUPS.some(({ name }) => name === entry.group)),
    );
    // The reference opens where the user stood before stepping into the panel
    // (presses.ts, `FindCommands`), so the menu asks it with the commands listed there.
    const heldAt = placeBefore()?.focus?.deref() ?? null;
    const rows: MenuItem[] = [
      ...[
        ...errorRows(get),
        ...groupRows(get).map((row) => ({ ...row, value: "" })),
        ...reached.map((entry) => controlRow(entry, get)),
      ].filter((row) => holds(row.foundBy ?? inlineText(row.label))),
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
        rows.length ||
        referenceFinds(get(heldAt ? commandsAt(heldAt) : onThePage), words)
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

  // The menu: the On view's first tab, its state over its seated rows or what its search
  // finds; and each group's rows.
  function menu(get: AtomRead) {
    const words = get(panelAtom).query.trim();
    if (words) return found(words, get);
    const { summaryParts, adds, addsParts } = panelStatus(get);
    const now = new Map(get(offeredAtom).map((row) => [row.key, row]));
    const seats = get(seatsAtom) ?? [...now.values()];
    return {
      status: {
        summary: summaryParts,
        explain: adds ? addsParts : [],
        ready: panelStatus(get) !== CONNECTING,
      },
      empty: false,
      rows: seats.map(
        (seat) =>
          now.get(seat.key) ?? { ...seat, disabled: true, keys: [], dot: false },
      ),
    };
  }
  const group = (name: string, get: AtomRead) => ({
    status: null,
    empty: false,
    rows: inGroup(name, get).map((entry) => controlRow(entry, get)),
  });

  // The errors the user has met, which the Errors list draws (errors-list.ts) from the
  // errors it opened with, each as it stands now, with what a copy adds after each: what
  // About this page copies to say which page, Leaf and agent session the page runs as
  // (page-about.js).
  const errors = (opened: readonly RaisedError[], get: AtomRead) => ({
    rows: opened.map((error) => ({
      error,
      live: get(errorsAtom).some(({ id }) => id === error.id),
      stands: Boolean(error.press?.stands(get)),
    })),
    details: canCopy()
      ? get(controlsAtom)
          .flatMap(({ copies, group }) => (copies && group === "about" ? [copies] : []))
          .join("\n\n")
      : null,
  });

  return { menu, group, errors };
}
