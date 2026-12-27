/* Compiled from icon.ts by build/typescript.mjs; edit that file. */ /* `lf-icon`: the page-owned seat for the icon, the floating panel's button,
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
   (`rendered.css`), are skipped on registration so they never claim a seat. */
import { Atom, Schema, UiAtom } from "/vendor/effect-ui.js";
import { createStateAtom } from "../base/state-atom.js";
import { inChrome, MESSAGE_BODY } from "../base/ui-marks.js";
import { renderedOrder } from "../lib/shadow-tree.js";

const TAG = "lf-icon";
// The seats standing in the window, each with its id.
const seats = createStateAtom                                  (new Map());

class IconElement extends HTMLElement {
           #states = this.attachInternals().states;

  setOpen(open         ) {
    if (open) this.#states.add("open");
    else this.#states.delete("open");
  }
}

/** Id of the single visible `<lf-icon>` currently hosting `.lf-fp-icon`, or
 *  `null` when the floating panel hosts `.lf-fp-icon` in its own row. */
export const PanelSeat = UiAtom.share(
  Atom.make((get) => {
    const [first] = [...get(seats.atom)].sort(([a], [b]) => renderedOrder(a, b));
    return first?.[1] ?? null;
  }),
  { name: "PanelSeat", schema: Schema.NullOr(Schema.String) },
);

/** Whether a visible `<lf-icon>` currently seats the icon. */
export const panelAnchoredAtom = Atom.make((get) => get(seats.atom).size > 0);

/** Registers a mounted `<lf-icon>` as a candidate seat; returns its cleanup. */
export function registerIcon(id        , el             )             {
  if (inChrome(el) || el.closest(MESSAGE_BODY)) return () => {};
  const update = (inWindow         ) => {
    const standing = new Map(seats.peek());
    if (inWindow && el.checkVisibility({ visibilityProperty: true }))
      standing.set(el, id);
    else standing.delete(el);
    seats.set(standing);
  };
  update(true);
  const observer = new IntersectionObserver(
    (entries) => update(entries.at(-1) .intersectionRatio > 0),
    { root: document, threshold: Number.EPSILON },
  );
  observer.observe(el);
  return () => {
    observer.disconnect();
    update(false);
  };
}

/** Mirrors the open state onto one `<lf-icon>` as `:state(open)`. */
export function setIconOpen(el         , open         ) {
  if (el instanceof IconElement) el.setOpen(open);
}

/** Registers `<lf-icon>` so authors can match `:state(open)`. */
export function defineIcon() {
  if (!customElements.get(TAG)) customElements.define(TAG, IconElement);
}
