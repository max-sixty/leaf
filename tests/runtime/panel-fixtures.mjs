/* What the floating panel's lists read, as its view's tests hand it: Versions' reading
   (features/version-picker.js, `versionsAtom`) and rows of the menu (panel/menu.js). */
import { documentRuntime } from "/runtime/base/effect-runtime.js";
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

/** The panel (panel-state.js) with nothing open and no box drawn, and the thread about
 *  the whole page named `thread` open in the primary, which the panel's box is once it
 *  stands (`standingBox`), or no thread open. */
export async function standingPanel({ thread = null } = /** @type {any} */ ({})) {
  const { closeRoutes, setQuery, selectWorkListTab } =
    await import("/runtime/panel/panel-state.js");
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
  closeRoutes();
  selectWorkListTab("user");
  setQuery("");
}

/** The panel's box standing around the view `view` (box-motion.js), until the test ends:
 *  its host, and the box's work around each draw of the root (`before`, `after`). */
export async function standingBox(
  /** @type {any} */ t,
  /** @type {Element} */ view = document.createElement("div"),
) {
  const { standBox } = await import("/runtime/panel/box-motion.js");
  const { standNodes } = await import("/runtime/panel/panel-nodes.js");
  const part = () => document.createElement("div");
  const [host, card, stage] = [part(), part(), part()];
  const [field, editorSeat] = [part(), part()];
  view.classList.add("lf-fp-view");
  stage.append(view);
  card.append(stage, field);
  host.append(card);
  document.body.append(host);
  const nodes = { host, card, stage, field, editorSeat, restBox: host };
  const unstand = standNodes(nodes);
  // The box's host is the page's primary thread view while it stands, as the panel's is.
  const detach = attachChromePrimary({
    owner: host,
    open: () => {},
    reader: { owner: host, destination: () => null, ownsDestination: () => false },
  });
  const box = standBox(nodes, (atom) => documentRuntime.registry.get(atom));
  t.after(() => {
    box.release();
    detach();
    unstand();
    host.remove();
  });
  return { host, box };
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
  selection: { offered, base, on: base !== null },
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

/** A work list item as its list reads it (panel/work-lists.js, `itemOf`), named `name`. */
export const workListItem = (
  /** @type {string} */ key,
  { name = key, list = "user", card = false, ...facts } = /** @type {any} */ ({}),
) => ({
  key,
  list,
  card,
  opened: false,
  questionId: null,
  onPage: false,
  walked: false,
  where: "",
  kind: "",
  heading: { pending: false, name, titled: false },
  name: { pending: false, name, titled: false },
  titled: true,
  prompt: "",
  message: null,
  carried: [],
  canShow: false,
  commentTarget: null,
  answers: { kind: "none" },
  discussThread: null,
  end: null,
  runningLine: null,
  result: null,
  state: "waiting",
  previewAt: null,
  ...facts,
});
