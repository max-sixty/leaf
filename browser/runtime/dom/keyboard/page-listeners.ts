/* Keeps the keys of a field Leaf builds from the page's listeners in capture, which hear
   a key before the field does (base/field-keys.ts keeps them from those in bubble).

   Only the listener itself can be passed over. A key stopped ahead of the page's
   listeners reaches no field either, and a copy sent to the field is not the browser's own
   key. Nothing a field says of itself reaches a page that doesn't ask, or that asks for a
   tag. So from the page's first script on, a listener added in capture for a key is
   added within one that passes over the keys of Leaf's fields, and hears every other. The
   event itself is untouched, so the browser's editing, an input method and a screen
   reader meet the key as they would on a page without the listener.

   Leaf's own code adds listeners after the page's scripts too, and nothing tells whose
   one is. Two kinds still hear these keys, whoever adds them: a `passive` listener,
   which says that it only watches, as Leaf's readers of the user's inputs do
   (dom/user-inputs.ts); and any listener for a modifier pressed alone, which types
   nothing, as a draft's Edit under the pointer does. */
import { inField } from "../../base/field-keys.js";
import { MODIFIER_KEYS } from "../control-selectors.js";

const KEYS = ["keydown", "keypress", "keyup"];
type Options = boolean | AddEventListenerOptions | undefined;

/** Called as the page's own scripts start (records/leaf-root.ts, `runHeadScripts`). */
export function keepFieldKeysFromPage() {
  const targets = window.EventTarget.prototype;
  const { addEventListener, removeEventListener } = targets;
  const within = new WeakMap<EventListenerOrEventListenerObject, EventListener>();
  const passing = (listener: EventListenerOrEventListenerObject) => {
    const known = within.get(listener);
    if (known) return known;
    const hear = function (this: EventTarget, event: Event) {
      if (inField(event) && !MODIFIER_KEYS.includes((event as KeyboardEvent).key))
        return;
      if (typeof listener === "function") listener.call(this, event);
      else listener.handleEvent(event);
    };
    within.set(listener, hear);
    return hear;
  };
  const takes = (type: string, options: Options) =>
    KEYS.includes(type) &&
    (typeof options === "object" ? options?.capture && !options.passive : options);
  targets.addEventListener = function (type, listener, options) {
    const added = listener && takes(type, options) ? passing(listener) : listener;
    addEventListener.call(this, type, added, options);
  };
  targets.removeEventListener = function (type, listener, options) {
    removeEventListener.call(this, type, listener, options);
    const added = listener && within.get(listener);
    if (added) removeEventListener.call(this, type, added, options);
  };
}
