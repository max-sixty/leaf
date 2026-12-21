/* What the floating panel's lists read, as its view's tests hand it: Versions' reading
   (features/version-picker.js, `versionsAtom`) and rows of the menu (panel/menu.js). */
import { Atom } from "/vendor/effect-ui.js";
import { documentRuntime } from "/runtime/base/effect-runtime.js";

/** The box that reads the open thread. */
const primaryAtom = Atom.make(null);

/** The panel (panel-state.js) with nothing open, no box drawn, and `drawn` the thread its
 *  reading draws in the panel, or none. */
export async function standingPanel({ drawn = null } = /** @type {any} */ ({})) {
  const { dispatchPanel, readThreadsFrom } =
    await import("/runtime/panel/panel-state.js");
  readThreadsFrom({
    drawn: () => drawn,
    handedOn: () => null,
    primaryOwner: (get) => get(primaryAtom),
    leave: () => {},
  });
  dispatchPanel({ _tag: "Close" });
  dispatchPanel({ _tag: "SelectOnListTab", tab: "user" });
  dispatchPanel({ _tag: "SetQuery", query: "" });
}

/** The panel's box standing around the view `view` (box-motion.js), until the test ends:
 *  its host, and its motion. */
export async function standingBox(
  /** @type {any} */ t,
  /** @type {Element} */ view = document.createElement("div"),
) {
  const { boxMotion, standBox } = await import("/runtime/panel/box-motion.js");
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
  documentRuntime.registry.set(primaryAtom, host);
  const release = standBox(nodes);
  t.after(() => {
    release();
    documentRuntime.registry.set(primaryAtom, null);
    unstand();
    host.remove();
  });
  return { host, motion: boxMotion() };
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
  onPage: null,
  ...facts,
});

/** An On item as its list reads it (panel/on-lists.js, `itemOf`), named `name`. */
export const onListItem = (
  /** @type {string} */ key,
  { name = key, list = "user", card = false, ...facts } = /** @type {any} */ ({}),
) => ({
  key,
  list,
  card,
  opened: false,
  questionId: null,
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
  answered: false,
  said: null,
  ended: null,
  handoff: null,
  canUndo: false,
  waitingThread: null,
  choices: [],
  replyTo: null,
  discussThread: null,
  end: null,
  runningLine: null,
  result: null,
  state: "waiting",
  previewAt: null,
  ...facts,
});
