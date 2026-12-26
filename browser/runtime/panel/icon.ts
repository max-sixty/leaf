/* `lf-icon`: the page-owned seat for the icon, the floating panel's button,
   rendered inside the single document Effect UI root (`panel/panel.ts`, `Icon`).

   The page places `<lf-icon>` in document flow and styles its outer box. This
   module selects as `PanelSeat` the first connected seat, in rendered order, that stands
   in the window the page is laid out in. That seat alone renders the real `.lf-fp-icon`
   button inside itself, wears `data-lf-panel-seat` (claiming `--lf-icon`), and
   mirrors `:state(open)`. Once the page scrolls or hides every seat away, `PanelSeat`
   drops to `null` so the panel draws `.lf-fp-icon` back inside its own row at its
   ordinary placement. A panel over the seat, or an on-screen keyboard that slides the
   window up past it, leaves the icon where it is.

   Seats inside `.lf-chrome` or a rendered message body, which hides them
   (`rendered.css`), are skipped on registration so they never claim a seat or count
   toward `hasAuthoredIcon()`. */
import { Atom, Schema, UiAtom } from "/vendor/effect-ui.js";
import { createStateAtom } from "../base/state-atom.js";
import { inChrome, MESSAGE_BODY } from "../base/ui-marks.js";
import { renderedOrder } from "../lib/shadow-tree.js";

const TAG = "lf-icon";
const shown = new Map<string, HTMLElement>();
const activeSeat = createStateAtom<string | null>(null);
let authoredCount = 0;
let activeIcon: HTMLElement | null = null;
let iconHandlers: {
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

class IconElement extends HTMLElement {
  readonly #states = this.attachInternals().states;

  setOpen(open: boolean) {
    if (open) this.#states.add("open");
    else this.#states.delete("open");
  }
}

/** Id of the single visible `<lf-icon>` currently hosting `.lf-fp-icon`, or
 *  `null` when the floating panel hosts `.lf-fp-icon` in its own row. */
export const PanelSeat = UiAtom.share(activeSeat.atom, {
  name: "PanelSeat",
  schema: Schema.NullOr(Schema.String),
});

/** Whether a visible `<lf-icon>` currently seats the icon. */
export const panelAnchoredAtom = Atom.make((get) => get(activeSeat.atom) !== null);

/** Synchronous read of `panelAnchoredAtom` for imperative panel handlers. */
export const isPanelAnchored = () => activeSeat.peek() !== null;

/** Whether the page mounts at least one authored `<lf-icon>` outside chrome or
 *  message bodies (including seats currently hidden or scrolled out of view). */
export const hasAuthoredIcon = () => authoredCount > 0;

/** Registers a mounted `<lf-icon>` as a candidate seat; returns its cleanup. */
export function registerIcon(id: string, el: HTMLElement): () => void {
  if (inChrome(el) || el.closest(MESSAGE_BODY)) return () => {};
  authoredCount += 1;
  const update = (inWindow: boolean) => {
    if (inWindow && el.checkVisibility({ visibilityProperty: true })) shown.set(id, el);
    else if (shown.get(id) === el) shown.delete(id);
    syncSeat();
  };
  update(true);
  const observer = new IntersectionObserver(
    (entries) => update(entries.at(-1)!.intersectionRatio > 0),
    { root: document, threshold: Number.EPSILON },
  );
  observer.observe(el);
  return () => {
    authoredCount -= 1;
    observer.disconnect();
    update(false);
  };
}

/** Mirrors the open state onto one `<lf-icon>` as `:state(open)`. */
export function setIconOpen(el: Element, open: boolean) {
  if (el instanceof IconElement) el.setOpen(open);
}

/** Registers `<lf-icon>` so authors can match `:state(open)`. */
export function defineIcon() {
  if (!customElements.get(TAG)) customElements.define(TAG, IconElement);
}

/** The currently mounted `.lf-fp-icon` button, whether inside `<lf-icon>` or
 *  inside `<leaf-floating-panel>`. */
export const drawnPanelIcon = () => activeIcon;

/** Registers callbacks for the active `.lf-fp-icon`: capture-phase `pointerdown` (for
 *  page-place holding when seated outside the panel) and mount notification (for
 *  `standsFor` and focus continuity when the icon moves between seats). */
export const setIconHandlers = (handlers: typeof iconHandlers) => {
  iconHandlers = handlers;
  if (activeIcon && activeSeat.peek() !== null) handlers?.onAttached(activeIcon, true);
};

/** Binds a mounted `.lf-fp-icon` button as the active icon, forwarding capture-phase
 *  `pointerdown` for page-place holding when seated outside `<leaf-floating-panel>`. */
export function attachPanelIcon(button: HTMLElement, seated: boolean): () => void {
  activeIcon = button;
  iconHandlers?.onAttached(button, seated);
  if (!seated) {
    return () => {
      if (activeIcon === button) activeIcon = null;
    };
  }
  const onDown = (event: PointerEvent) => iconHandlers?.onPointerDown(event);
  button.addEventListener("pointerdown", onDown, true);
  return () => {
    button.removeEventListener("pointerdown", onDown, true);
    if (activeIcon === button) activeIcon = null;
  };
}
