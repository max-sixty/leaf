/* The nodes of the floating panel's box while it stands, null for a box not yet drawn,
   where nothing stands to read, press or land in, and where the user is among them. The
   box's Mount says which stand (`standNodes`, panel.js, `bind`), and nothing else does. */
import { type AtomRead, createStateAtom, readAtom } from "../base/state-atom.js";
import { TEXT_FIELD } from "../dom/control-selectors.js";
import { currentLocationIn } from "../dom/focus.js";
import { renderedUnder } from "../lib/shadow-tree.js";
import { drawnPanelLeaf } from "./leaf-icon.js";

export type PanelNodes = Readonly<{
  host: HTMLElement;
  card: HTMLElement;
  opened: HTMLElement;
  stage: HTMLElement;
  head: HTMLElement;
  field: HTMLElement;
  editorSeat: HTMLElement;
  restBox: HTMLElement;
  searchInput: HTMLInputElement;
}>;

const standing = createStateAtom<PanelNodes | null>(null);
/** The box stands `at` its nodes until what this returns takes it away. */
export function standNodes(at: PanelNodes) {
  standing.set(at);
  return () => {
    if (standing.peek() === at) standing.set(null);
  };
}
export const panelNodes = (get: AtomRead = readAtom) => get(standing.atom);

/** The view standing open. */
export const shownView = () =>
  panelNodes()?.stage.querySelector<HTMLElement>(".lf-fp-view") ?? null;
/** The view standing open where it is a thread's. */
export const threadView = () =>
  panelNodes()?.stage.querySelector<HTMLElement>(
    ".lf-fp-view[data-lf-thread-view]",
  ) ?? null;
/** The editor the field stands, or the one in its part `seat`. */
export const fieldEditor = (seat = "") =>
  panelNodes()?.editorSeat.querySelector<HTMLElementTagNameMap["leaf-text"]>(
    `${seat} ${TEXT_FIELD}`,
  ) ?? null;

// The panel's box, and its Leaf icon, which may stand in a page's `<lf-leaf-icon>`.
const parts = (get?: AtomRead) =>
  [panelNodes(get)?.host, drawnPanelLeaf()].filter((part) => part != null);
/** Whether `node` stands in the panel. */
export const underPanel = (node: Node | null) =>
  node !== null && parts().some((part) => renderedUnder(node, part));
/** Whether the user stands in the panel. */
export const inPanel = (get: AtomRead = readAtom) =>
  parts(get).some((part) => currentLocationIn(get, part));
