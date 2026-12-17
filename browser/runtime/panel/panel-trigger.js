/* Compiled from panel-trigger.ts by build/typescript.mjs; edit that file. */ /* `lf-panel-trigger`: an empty, author-placed seat for Leaf's floating panel trigger.

   The page writes `<lf-panel-trigger>` in document flow and styles its outer box
   (size, background, border, border-radius, box-shadow). Leaf anchors the panel's own
   `.lf-fp-leaf` button transparently over it via CSS Anchor Positioning
   (`--lf-panel-trigger`, idioms.css and floating-panel.css), and pops the expanded panel
   above or below it without duplicating the leaf button, tooltip, key bindings, badges,
   focus target, gestures, or Effect root.

   Triggers inside `.lf-chrome` or a rendered message body are hidden with `display: none`
   and `anchor-name: none` (`chrome.css`, `rendered.css`), so `drawn` excludes them. When
   no connected trigger is drawn and within its clips and viewport (`drawn` and
   `shownRect`, excluding the panel's own cover rect so the seat does not hide itself),
   `panelAnchoredAtom` drops to `false` so the panel returns to its ordinary placement. */
import { createStateAtom } from "../base/state-atom.js";
import { drawn } from "../dom/focus-targets.js";
import {                 shownRect, whenChanges } from "../dom/geometry.js";

const TAG = "lf-panel-trigger";
const triggers = new Set                     ();
const anchoredState = createStateAtom(false);
let open = false;
let stopWatch                      = null;

const anyTriggerShown = (clips           ) =>
  [...triggers].some((trigger) => drawn(trigger) && Boolean(shownRect(trigger, clips)));

function rewatch() {
  stopWatch?.();
  stopWatch = null;
  if (!triggers.size) {
    anchoredState.set(false);
    return;
  }
  anchoredState.set(anyTriggerShown(new Map()));
  stopWatch = whenChanges(anyTriggerShown, anchoredState.set, [...triggers]);
}

class PanelTriggerElement extends HTMLElement {
           #states = this.attachInternals().states;

  connectedCallback() {
    triggers.add(this);
    this.syncOpen(open);
    rewatch();
  }

  disconnectedCallback() {
    if (!triggers.delete(this)) return;
    this.#states.delete("open");
    rewatch();
  }

  syncOpen(next         ) {
    if (next) this.#states.add("open");
    else this.#states.delete("open");
  }
}

/** Whether a visible `<lf-panel-trigger>` outside chrome or messages currently seats the panel. */
export const panelAnchoredAtom = anchoredState.atom;

/** Synchronous read of `panelAnchoredAtom` for imperative panel handlers. */
export const isPanelAnchored = anchoredState.peek;

/** Mirrors the anchored panel's open state onto every connected trigger as `:state(open)`. */
export function setPanelTriggersOpen(next         ) {
  if (next === open) return;
  open = next;
  for (const trigger of triggers) trigger.syncOpen(next);
}

/** Registers `<lf-panel-trigger>` before the document mounts so initial triggers report
 *  synchronously before the floating panel's first draw. */
export function definePanelTrigger() {
  if (!customElements.get(TAG)) customElements.define(TAG, PanelTriggerElement);
}
