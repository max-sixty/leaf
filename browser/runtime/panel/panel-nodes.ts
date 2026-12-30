/* The nodes of the floating panel's box while it stands, null for a box not yet drawn,
   where nothing stands to read, press or land in, and where the user is among them. The
   box's Mount says which stand (`standNodes`, panel.js, `bind`), and the open view's
   mount which opening its view stands for (`standView`), and the icon's which button it
   stands as (`standIcon`), and nothing else does. What waits on a node to stand waits on
   that reading (state-atom.js, `until`). */
import { type AtomRead, createStateAtom, readAtom } from "../base/state-atom.js";
import { TEXT_FIELD } from "../dom/control-selectors.js";
import { isLocationWithin, pressedAt } from "../dom/focus.js";
import { renderedUnder } from "../shared/shadow-tree.js";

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
  openThreadId?: () => string | null;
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

/** The key scope of the panel's box, and of its icon where a page's `<lf-icon>` seats it. */
export const PANEL_SCOPE = "panel";

const icon = createStateAtom<HTMLElement | null>(null);
/** The icon stands as `button`, in the panel's row or a page's `<lf-icon>`, until what
 *  this returns takes it away. */
export function standIcon(button: HTMLElement) {
  icon.set(button);
  return () => {
    if (icon.peek() === button) icon.set(null);
  };
}
export const drawnPanelIcon = (get: AtomRead = readAtom) => get(icon.atom);

// The view standing in the box: the opening it shows (panel-state.js, `opening`) and
// which view it is (panel-routes.js, `PanelRoute`), as the view's own mount says
// (panel-view.js, `PresentView`). Each mount stands apart, so a view drawn afresh for the
// same opening, as a work list turned to the other is, stands as the one it replaces goes.
type ActiveView = Readonly<{ opening: string; view: string }>;
const shown = createStateAtom<ActiveView | null>(null);
/** The view `view` of `opening` stands until what this returns takes it away. */
export function standView(opening: string, view: string) {
  const at = { opening, view };
  shown.set(at);
  return () => {
    if (shown.peek() === at) shown.set(null);
  };
}
/** The view standing in the box, or null: followed through `get`, or as it stands now. */
export const activeView = (get?: AtomRead): ActiveView | null =>
  get ? get(shown.atom) : shown.peek();

/** The view standing open. */
export const shownView = () =>
  panelNodes()?.stage.querySelector<HTMLElement>(".lf-fp-view") ?? null;
/** The view standing open where it is a thread's. */
export const threadView = () =>
  panelNodes()?.stage.querySelector<HTMLElement>(".lf-fp-view[data-lf-thread-view]") ??
  null;
/** The editor the field stands, or the one in its part `seat`. */
export const fieldEditor = (seat = "") =>
  panelNodes()?.editorSeat.querySelector<HTMLElementTagNameMap["leaf-text"]>(
    `${seat} ${TEXT_FIELD}`,
  ) ?? null;

// The panel's box, and its icon, which may stand in a page's `<lf-icon>`.
const parts = (get?: AtomRead) =>
  [panelNodes(get)?.host, drawnPanelIcon(get)].filter((part) => part != null);
/** Whether `node` stands in the panel. */
export const underPanel = (node: Node | null) =>
  node !== null && parts().some((part) => renderedUnder(node, part));
/** Whether the user stands in the panel, by focus or by a press the browser gave no
 *  focus, as Safari gives a button's none (dom/focus.ts, `pressedAt`). */
export const inPanel = (get: AtomRead = readAtom) =>
  parts(get).some((part) => isLocationWithin(get, part)) || underPanel(get(pressedAt));
