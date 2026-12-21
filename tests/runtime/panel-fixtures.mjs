/* What the floating panel's lists read, as its view's tests hand it: Versions' reading
   (features/version-picker.js, `versionsAtom`) and rows of the menu (panel/menu.js). */
import { Atom } from "/vendor/effect-ui.js";

/** The box that reads the open thread. */
const primaryAtom = Atom.make(null);

/** The panel's state and navigation (panel-nav.js) with no box drawn, over `drawn`, the
 *  thread its reading draws in the panel, or none. */
export async function standingPanel({ drawn = null } = /** @type {any} */ ({})) {
  const { createPanelNav } = await import("/runtime/panel/panel-nav.js");
  const { createPanelState } = await import("/runtime/panel/panel-state.js");
  const state = createPanelState({
    drawn: () => drawn,
    handedOn: () => null,
    primaryOwner: (get) => get(primaryAtom),
    leave: () => {},
  });
  return createPanelNav(state);
}

/** `panel`'s box standing around the view `view` (box-motion.js), until the test ends. */
export async function standingBox(
  /** @type {any} */ t,
  panel,
  /** @type {Element} */ view,
) {
  const { standBox } = await import("/runtime/panel/box-motion.js");
  const part = () => document.createElement("div");
  const [host, card, stage, field, editorSeat] = [
    part(),
    part(),
    part(),
    part(),
    part(),
  ];
  view.classList.add("lf-fp-view");
  stage.append(view);
  card.append(stage, field);
  host.append(card);
  document.body.append(host);
  panel.box.nodes = { host, card, stage, field, editorSeat, restBox: host };
  panel.registry.set(primaryAtom, host);
  const box = standBox(panel, panel.box.nodes);
  t.after(() => {
    box.release();
    panel.registry.set(primaryAtom, null);
    host.remove();
  });
  return box;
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
