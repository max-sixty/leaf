/* What the floating panel's lists read, as its view's tests hand it: Versions' reading
   (features/version-picker.js, `versionsAtom`) and rows of the menu (panel/menu.js),
   plus explicit fixture-bound helpers (`panelFixtures`) for PanelStore/PanelNav/PanelBox. */
import { documentRuntime } from "/runtime/base/effect-runtime.js";
import { PanelBox } from "/runtime/panel/box-motion.js";
import { PanelNav } from "/runtime/panel/panel-nav.js";
import { PanelStore } from "/runtime/panel/panel-state.js";
import { applicationState } from "/runtime/state/semantic-state.js";
import {
  attachChromePrimary,
  record,
  release,
} from "/runtime/records/thread/destination.js";
import { servedMessage, servedState, servedThread } from "../served.mjs";

// Each reading served here is newer than the last.
let taken = 1000;
// The thread `standingPanel` last opened, which the next lets go of.
let opened = /** @type {string | null} */ (null);

/** Bind floating-panel fixture helpers to an explicit test fixture carrying
 *  `PanelStore`, `PanelNav`, and `PanelBox`.
 * @param {{ get: (service: any) => any }} fixture */
export function panelFixtures(fixture) {
  const panelStore = () => fixture.get(PanelStore);
  const panelNav = () => fixture.get(PanelNav);
  const panelBox = () => fixture.get(PanelBox);

  /** The panel (panel-state.js) with nothing open and no box drawn, and the thread about
   *  the whole page named `thread` open in the primary, which the panel's box is once it
   *  stands (`standingBox`), or no thread open. */
  async function standingPanel({ thread = null } = /** @type {any} */ ({})) {
    const panel = panelStore();
    if (opened) release(opened);
    opened = thread;
    if (thread) {
      applicationState.identify(1);
      applicationState.adopt(
        servedState({
          taken: ++taken,
          browser: {
            views: {
              1: {
                thread: {
                  threads: [servedThread([servedMessage(thread, { kind: "comment" })])],
                },
              },
            },
          },
        }),
      );
      record(thread, "primary");
    }
    panel.closeRoutes();
    panel.selectWorkListTab("user");
    panel.setQuery("");
  }

  /** The panel's box standing around the view `view` (box-motion.js), until the test ends:
   *  its host, and the box's work around each draw of the root (`before`, `after`). */
  async function standingBox(
    /** @type {any} */ t,
    /** @type {Element} */ view = document.createElement("div"),
  ) {
    const { standNodes } = await import("/runtime/panel/panel-nodes.js");
    const part = () => document.createElement("div");
    const [host, card, opened, stage] = [part(), part(), part(), part()];
    const [field, editorSeat] = [part(), part()];
    view.classList.add("lf-fp-view");
    stage.append(view);
    opened.append(stage);
    card.append(opened, field);
    host.append(card);
    document.body.append(host);
    const nodes = {
      host,
      card,
      opened,
      stage,
      field,
      editorSeat,
      restBox: host,
      openThreadId: () => panelStore().thread()?.id ?? null,
    };
    const unstand = standNodes(nodes);
    // The box's host is the page's primary thread view while it stands, as the panel's is.
    const detach = attachChromePrimary({
      owner: host,
      open: () => {},
      reader: { owner: host, destination: () => null, ownsDestination: () => false },
    });
    const box = panelBox().standBox(nodes, (atom) =>
      documentRuntime.registry.get(atom),
    );
    t.after(() => {
      box.release();
      detach();
      unstand();
      host.remove();
    });
    return { host, box };
  }

  return { panelStore, panelNav, panelBox, standingPanel, standingBox };
}

/** Versions over `rows`, each named by its version, offering `offered` to compare with. */
export const versionsReading = (
  /** @type {readonly any[]} */ rows,
  { token = "v2", offered = null, base = null, latest = {} } = /** @type {any} */ ({}),
) => ({
  rows: rows.map((row) => ({
    revision: row.version,
    name: `v${row.version}`,
    note: null,
    ts: null,
    active: false,
    current: false,
    comparable: false,
    ...row,
  })),
  picker: { token, offered: true },
  latest: {
    failed: false,
    label: null,
    error: null,
    shown: null,
    disabled: true,
    ...latest,
  },
  selection: { offered, base },
});

/** A row of the menu that presses the page control `key`. */
export const menuControl = (/** @type {string} */ key, facts = {}) => ({
  key,
  label: key,
  press: { _tag: "PressedControl", key, binding: null },
  ...facts,
});
export const menuRule = { key: "rule" };
/** What the menu's search ends with, for the words `query`. */
export const findCommands = (/** @type {string} */ query) => ({
  key: "find-commands",
  label: `Search commands for “${query}”`,
  press: { _tag: "PressedFindCommands", query },
});
/** The menu over `rows`. */
export const menuOf = (/** @type {readonly any[]} */ rows, facts = {}) => ({
  status: null,
  empty: false,
  rows,
  ...facts,
});

/** The open thread `key` as the panel's head line reads it (panel/thread.js, `head`). */
export const openThread = (/** @type {string} */ key, facts = {}) => ({
  key,
  id: key,
  question: null,
  heading: { pending: false, name: `Thread ${key}`, titled: true },
  controls: null,
  place: null,
  onPage: null,
  ...facts,
});

/** A line of a work list as its list reads it (panel/work-lists.js, `lineOf`), named
 *  `name`. */
export const workLine = (
  /** @type {string} */ key,
  { name = key, list = "agent", ...facts } = /** @type {any} */ ({}),
) => ({
  key,
  list,
  opened: false,
  goes: false,
  questionId: null,
  walked: false,
  name: { pending: false, name, titled: false },
  standing: "waiting",
  word: "Up next",
  count: null,
  said: [],
  held: facts.said ?? [],
  whole: false,
  age: null,
  under: null,
  waits: null,
  steps: [],
  message: null,
  carried: [],
  canShow: false,
  answers: { kind: "none" },
  discussThread: null,
  ...facts,
});
/** A line of Questions, which wears no mark. */
export const questionLine = (/** @type {string} */ key, facts = {}) =>
  workLine(key, {
    list: "user",
    questionId: key,
    standing: "user",
    word: null,
    ...facts,
  });
/** Questions or Tasks over `lines`, with `done` lines under Done where it holds any. */
export const workListOf = (
  /** @type {readonly any[]} */ lines,
  { done = 0, items = [], empty = null } = /** @type {any} */ ({}),
) => ({
  empty,
  lines,
  done: done
    ? {
        key: "done",
        title: "Done",
        folds: true,
        open: items.length > 0,
        count: done,
        items,
      }
    : null,
});
