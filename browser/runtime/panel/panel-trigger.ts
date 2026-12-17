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
   and `anchor-name: none` (`chrome.css`, `rendered.css`), so `drawn` excludes them. */
import { Atom, Schema, UiAtom } from "/vendor/effect-ui.js";
import { createStateAtom } from "../base/state-atom.js";
import { drawn } from "../dom/focus-targets.js";
import { shownRect, whenChanges } from "../dom/geometry.js";
import { keepChromeKeys } from "../base/field-keys.js";
import { standsFor } from "../dom/press.js";
import { renderedOrder } from "../lib/shadow-tree.js";

const TAG = "lf-panel-trigger";
const shown = new Map<string, HTMLElement>();
const activeSeat = createStateAtom<string | null>(null);
const states = new WeakMap<Element, CustomStateSet>();
let activeLeaf: HTMLElement | null = null;
let panelHost: HTMLElement | null = null;
let leafHandlers: {
  onPointerDown: (event: PointerEvent) => void;
  onAttached: (button: HTMLElement) => void;
} | null = null;

function syncSeat() {
  let winner: [string, HTMLElement] | null = null;
  for (const [id, el] of shown) {
    if (!winner || renderedOrder(el, winner[1]) < 0) winner = [id, el];
  }
  activeSeat.set(winner ? winner[0] : null);
}

class PanelTriggerElement extends HTMLElement {
  constructor() {
    super();
    states.set(this, this.attachInternals().states);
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

/** Registers a mounted `<lf-panel-trigger>` as a candidate seat; returns its cleanup. */
export function registerPanelTrigger(id: string, el: HTMLElement): () => void {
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
    stop();
    update(false);
  };
}

/** Mirrors the open state onto one trigger element as `:state(open)`. */
export function setTriggerOpen(el: Element, open: boolean) {
  const set = states.get(el);
  if (!set) return;
  if (open) set.add("open");
  else set.delete("open");
}

/** Registers `<lf-panel-trigger>` so authors can match `:state(open)`. */
export function definePanelTrigger() {
  if (!customElements.get(TAG)) customElements.define(TAG, PanelTriggerElement);
}

/** The currently mounted `.lf-fp-leaf` button, whether inside `<lf-panel-trigger>` or
 *  inside `<leaf-floating-panel>`. */
export const drawnPanelLeaf = () => activeLeaf;

/** Records the floating panel's host so a detached leaf button's presses route through it. */
export const setPanelHost = (host: HTMLElement | null) => {
  panelHost = host;
};

/** Registers callbacks for the active `.lf-fp-leaf`: capture-phase `pointerdown` (for
 *  page-place holding when seated outside the panel) and mount notification (for focus
 *  continuity when the leaf moves between seats). */
export const setLeafHandlers = (handlers: typeof leafHandlers) => {
  leafHandlers = handlers;
};

/** Binds a mounted `.lf-fp-leaf` button as the active trigger. When seated inside a page
 *  `<lf-panel-trigger>`, routes its press path to the panel host (`standsFor`), captures
 *  `pointerdown` for page-place holding, and stops Leaf-handled keys via `keepChromeKeys`. */
export function attachPanelLeaf(button: HTMLElement, seated: boolean): () => void {
  activeLeaf = button;
  leafHandlers?.onAttached(button);
  if (!seated) {
    return () => {
      if (activeLeaf === button) activeLeaf = null;
    };
  }
  standsFor(button, () => panelHost);
  const onDown = (event: PointerEvent) => leafHandlers?.onPointerDown(event);
  button.addEventListener("pointerdown", onDown, true);
  const stopKeys = keepChromeKeys(button);
  return () => {
    button.removeEventListener("pointerdown", onDown, true);
    stopKeys();
    if (activeLeaf === button) activeLeaf = null;
  };
}
