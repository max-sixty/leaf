/* `lf-panel-trigger`: page-owned seat for Leaf's floating panel button, rendered inside
   the single document Effect UI root (`panel/panel-host.ts`, `PanelTrigger`).

   The page places `<lf-panel-trigger>` in document flow and styles its outer box. This
   module tracks connected triggers via `whenChanges` (`drawn` and `shownRect`, excluding
   chrome covers so a panel never hides its own seat) and selects the first visible one
   in rendered order as `PanelSeat`. That trigger alone renders the real `.lf-fp-leaf`
   button inside itself, wears `data-lf-panel-seat` (claiming `--lf-panel-trigger`), and
   mirrors `:state(open)`. When none is visible, `PanelSeat` drops to `null` so the panel
   draws `.lf-fp-leaf` back inside its own row at its ordinary placement.

   Triggers inside `.lf-chrome` or a rendered message body are hidden with `display: none`
   (`chrome.css`, `rendered.css`) and skipped on registration so they never claim a seat
   or count toward `hasPanelTrigger()`. */
import { Atom, Schema, UiAtom } from "/vendor/effect-ui.js";
import { createStateAtom } from "../base/state-atom.js";
import { inChrome, MESSAGE_BODY } from "../base/ui-marks.js";
import { drawn } from "../dom/focus-targets.js";
import { shownRect, whenChanges } from "../dom/geometry.js";
import { renderedOrder } from "../lib/shadow-tree.js";

const TAG = "lf-panel-trigger";
const shown = new Map<string, HTMLElement>();
const activeSeat = createStateAtom<string | null>(null);
let triggerCount = 0;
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

class PanelTriggerElement extends HTMLElement {
  readonly #states = this.attachInternals().states;

  setOpen(open: boolean) {
    if (open) this.#states.add("open");
    else this.#states.delete("open");
  }
}

/** Id of the single visible `<lf-panel-trigger>` currently hosting `.lf-fp-leaf`, or
 *  `null` when the floating panel hosts `.lf-fp-leaf` in its own row. */
export const PanelSeat = UiAtom.share(activeSeat.atom, {
  name: "PanelSeat",
  schema: Schema.NullOr(Schema.String),
});

/** Whether a visible `<lf-panel-trigger>` currently seats the panel's leaf button. */
export const panelAnchoredAtom = Atom.make((get) => get(activeSeat.atom) !== null);

/** Synchronous read of `panelAnchoredAtom` for imperative panel handlers. */
export const isPanelAnchored = () => activeSeat.peek() !== null;

/** Whether the page mounts at least one authored `<lf-panel-trigger>` outside chrome or
 *  message bodies (including triggers currently hidden or scrolled out of view). */
export const hasPanelTrigger = () => triggerCount > 0;

/** Registers a mounted `<lf-panel-trigger>` as a candidate seat; returns its cleanup. */
export function registerPanelTrigger(id: string, el: HTMLElement): () => void {
  if (inChrome(el) || el.closest(MESSAGE_BODY)) return () => {};
  triggerCount += 1;
  const update = (visible: boolean) => {
    if (visible) shown.set(id, el);
    else if (shown.get(id) === el) shown.delete(id);
    syncSeat();
  };
  update(Boolean(drawn(el) && shownRect(el, new Map())));
  const stop = whenChanges(
    (clips) => drawn(el) && Boolean(shownRect(el, clips)),
    update,
    [el],
  );
  return () => {
    triggerCount -= 1;
    stop();
    update(false);
  };
}

/** Mirrors the open state onto one trigger element as `:state(open)`. */
export function setTriggerOpen(el: Element, open: boolean) {
  if (el instanceof PanelTriggerElement) el.setOpen(open);
}

/** Registers `<lf-panel-trigger>` so authors can match `:state(open)`. */
export function definePanelTrigger() {
  if (!customElements.get(TAG)) customElements.define(TAG, PanelTriggerElement);
}

/** The currently mounted `.lf-fp-leaf` button, whether inside `<lf-panel-trigger>` or
 *  inside `<leaf-floating-panel>`. */
export const drawnPanelLeaf = () => activeLeaf;

/** Registers callbacks for the active `.lf-fp-leaf`: capture-phase `pointerdown` (for
 *  page-place holding when seated outside the panel) and mount notification (for
 *  `standsFor` and focus continuity when the leaf moves between seats). */
export const setLeafHandlers = (handlers: typeof leafHandlers) => {
  leafHandlers = handlers;
  if (activeLeaf && activeSeat.peek() !== null) handlers?.onAttached(activeLeaf, true);
};

/** Binds a mounted `.lf-fp-leaf` button as the active trigger, forwarding capture-phase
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
