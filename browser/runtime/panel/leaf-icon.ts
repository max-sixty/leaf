/* `lf-leaf-icon`: the page-owned seat for the Leaf icon, the floating panel's button,
   rendered inside the single document Effect UI root (`panel/panel.ts`, `LeafIcon`).

   The page places `<lf-leaf-icon>` in document flow and styles its outer box. This
   module selects as `PanelSeat` the first connected seat, in rendered order, that stands
   in the window the page is laid out in. That seat alone renders the real `.lf-fp-leaf`
   button inside itself, wears `data-lf-panel-seat` (claiming `--lf-leaf-icon`), and
   mirrors `:state(open)`. Once the page scrolls or hides every seat away, `PanelSeat`
   drops to `null` so the panel draws `.lf-fp-leaf` back inside its own row at its
   ordinary placement. A panel over the seat, or an on-screen keyboard that slides the
   window up past it, leaves the icon where it is.

   Seats inside `.lf-chrome` or a rendered message body, which hides them
   (`rendered.css`), are skipped on registration so they never claim a seat or count
   toward `hasAuthoredLeafIcon()`. */
import { Atom, Schema, UiAtom } from "/vendor/effect-ui.js";
import { createStateAtom } from "../base/state-atom.js";
import { inChrome, MESSAGE_BODY } from "../base/ui-marks.js";
import { drawn } from "../dom/focus-targets.js";
import { renderedOrder } from "../lib/shadow-tree.js";

const TAG = "lf-leaf-icon";
const shown = new Map<string, HTMLElement>();
const activeSeat = createStateAtom<string | null>(null);
let authoredCount = 0;
let activeLeaf: HTMLElement | null = null;
let leafHandlers: {
  onPointerDown: (event: PointerEvent) => void;
  onAttached: (button: HTMLElement, seated: boolean) => void;
} | null = null;

function syncSeat() {
  let winner: [string, HTMLElement] | null = null;
  for (const [id, el] of shown) {
    if (!winner || renderedOrder(el, winner[1]) < 0) winner = [id, el];
  }
  activeSeat.set(winner ? winner[0] : null);
}

class LeafIconElement extends HTMLElement {
  readonly #states = this.attachInternals().states;

  setOpen(open: boolean) {
    if (open) this.#states.add("open");
    else this.#states.delete("open");
  }
}

/** Id of the single visible `<lf-leaf-icon>` currently hosting `.lf-fp-leaf`, or
 *  `null` when the floating panel hosts `.lf-fp-leaf` in its own row. */
export const PanelSeat = UiAtom.share(activeSeat.atom, {
  name: "PanelSeat",
  schema: Schema.NullOr(Schema.String),
});

/** Whether a visible `<lf-leaf-icon>` currently seats the Leaf icon. */
export const panelAnchoredAtom = Atom.make((get) => get(activeSeat.atom) !== null);

/** Synchronous read of `panelAnchoredAtom` for imperative panel handlers. */
export const isPanelAnchored = () => activeSeat.peek() !== null;

/** Whether the page mounts at least one authored `<lf-leaf-icon>` outside chrome or
 *  message bodies (including seats currently hidden or scrolled out of view). */
export const hasAuthoredLeafIcon = () => authoredCount > 0;

/** Registers a mounted `<lf-leaf-icon>` as a candidate seat; returns its cleanup. */
export function registerLeafIcon(id: string, el: HTMLElement): () => void {
  if (inChrome(el) || el.closest(MESSAGE_BODY)) return () => {};
  authoredCount += 1;
  const update = (visible: boolean) => {
    if (visible) shown.set(id, el);
    else if (shown.get(id) === el) shown.delete(id);
    syncSeat();
  };
  update(Boolean(drawn(el)));
  const inWindow = new IntersectionObserver(
    (entries) => update(Boolean(drawn(el)) && entries.at(-1)!.intersectionRatio > 0),
    { root: document, threshold: Number.EPSILON },
  );
  inWindow.observe(el);
  return () => {
    authoredCount -= 1;
    inWindow.disconnect();
    update(false);
  };
}

/** Mirrors the open state onto one `<lf-leaf-icon>` as `:state(open)`. */
export function setLeafIconOpen(el: Element, open: boolean) {
  if (el instanceof LeafIconElement) el.setOpen(open);
}

/** Registers `<lf-leaf-icon>` so authors can match `:state(open)`. */
export function defineLeafIcon() {
  if (!customElements.get(TAG)) customElements.define(TAG, LeafIconElement);
}

/** The currently mounted `.lf-fp-leaf` button, whether inside `<lf-leaf-icon>` or
 *  inside `<leaf-floating-panel>`. */
export const drawnPanelLeaf = () => activeLeaf;

/** Registers callbacks for the active `.lf-fp-leaf`: capture-phase `pointerdown` (for
 *  page-place holding when seated outside the panel) and mount notification (for
 *  `standsFor` and focus continuity when the Leaf icon moves between seats). */
export const setLeafHandlers = (handlers: typeof leafHandlers) => {
  leafHandlers = handlers;
  if (activeLeaf && activeSeat.peek() !== null) handlers?.onAttached(activeLeaf, true);
};

/** Binds a mounted `.lf-fp-leaf` button as the active Leaf icon, forwarding capture-phase
 *  `pointerdown` for page-place holding when seated outside `<leaf-floating-panel>`. */
export function attachPanelLeaf(button: HTMLElement, seated: boolean): () => void {
  activeLeaf = button;
  leafHandlers?.onAttached(button, seated);
  if (!seated) {
    return () => {
      if (activeLeaf === button) activeLeaf = null;
    };
  }
  const onDown = (event: PointerEvent) => leafHandlers?.onPointerDown(event);
  button.addEventListener("pointerdown", onDown, true);
  return () => {
    button.removeEventListener("pointerdown", onDown, true);
    if (activeLeaf === button) activeLeaf = null;
  };
}
