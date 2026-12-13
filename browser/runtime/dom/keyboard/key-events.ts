/* When Leaf hears a key: the source of `keydown` the keyboard's listeners subscribe to
   (keyboard.ts), in place of Effect UI's own listener on the document.

   Leaf shares the page with its author's scripts, so it can't take every key where an
   ordinary app would, on the document. panel/page-keys/controller.ts owns the moments: it
   hears a key on the root element, after the listeners on the focused control and
   everything around it and before the page's on the document and the window; on Leaf's
   chrome, for a key pressed there, before the page's on `body`; in capture where nothing
   is focused; and at the edge of a field Leaf built, where every key typed into one stops
   (base/field-keys.ts). At each it hands the key here.

   The reading has already weighed the field the user types in and the modal around them
   (key-reading.ts), so the payload leaves both out, and a row needs no flag to say it
   works there. */
import { type Html, type HtmlSubscription } from "/vendor/effect-ui.js";

type Press = HtmlSubscription.GlobalPayload<Html.KeyPayload>;
type Listener = (payload: unknown, preventDefault: () => void) => void;

const listeners = new Set<{ listener: Listener; native: boolean }>();
const source = (native: boolean): HtmlSubscription.GlobalEvents => ({
  listen: (_target, _event, _options, listener) => {
    const entry = { listener, native };
    listeners.add(entry);
    return () => listeners.delete(entry);
  },
});
/** The keys Leaf hears, and those it hears where the browser keeps its own answer to the
 *  press as well, as Tab goes on from a list a command closes. */
export const keyEvents = source(false);
export const nativeKeyEvents = source(true);

/** Hand `event` to the keyboard. Returns whether Leaf took it. The first listener to take
 *  a key ends it: a press can change what the keys do before the next listener is asked. */
export function hearKey(event: KeyboardEvent): boolean {
  const payload: Press = {
    key: event.key,
    code: event.code,
    shift: event.shiftKey,
    ctrl: event.ctrlKey,
    alt: event.altKey,
    meta: event.metaKey,
    composing: event.isComposing,
    repeat: event.repeat,
    editable: false,
    selectionStart: null,
    selectionEnd: null,
    defaultPrevented: false,
    timeStamp: event.timeStamp,
    modal: false,
  };
  let taken = false;
  for (const { listener, native } of listeners) {
    listener(payload, () => {
      taken = true;
      if (!native) event.preventDefault();
    });
    if (taken) break;
  }
  return taken;
}
