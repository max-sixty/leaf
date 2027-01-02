/* Where Leaf hears a key short of the document, ahead of the keyboard's listener there
 * (dom/keyboard/keyboard.js, `KeyListener`), which hears every other key Effect UI's
 * own way. Each place hands the key to the keyboard (`handKey`), which asks the keyboard
 * at once whether Leaf runs it, in the key's own dispatch, as one heard on the document
 * is:
 *
 * - a key pressed in Leaf's chrome, at the chrome's root (`KeepChromeKeys`);
 * - a key typed into a field Leaf builds, at the field (`keepFieldKeys`, wired on
 *   `leaf-text` itself and on every `.lf-search-input` by `searchFieldsLayer` in
 *   dom/keyboard/keyboard.js);
 * - in capture, a key that lets go of a control out of sight, and a key aimed at the
 *   page while a surface standing over it claims every key, as Go-to does
 *   (panel/page-keys/controller.js).
 *
 * A key Leaf runs at any of these stops there, so none of the page's listeners in bubble
 * hears it, whatever that listener asks of the key. One in capture still may, except
 * where the key is typed in a field Leaf builds (dom/keyboard/page-listeners.ts).
 *
 * Keys typed into a field Leaf builds stay with Leaf: the comment box and every other
 * `leaf-text` (annotations/composing/text-field.js), and Leaf's search boxes. Page
 * shortcut code skips a key typed into a text field by asking whether the focused
 * element, or the event's target, is an input, a textarea or editable. A `leaf-text`
 * hides its editor in a shadow root, so the page sees only a host that is none of
 * those, and a slide deck's own `b` blacked the deck out mid-comment.
 * A page's checks are written for its own fields in any case, not for Leaf's. So
 * `keepFieldKeys` stops each keydown, keypress and keyup at the field's host as it
 * bubbles out, once the field's own handling has run, and hands each keydown over
 * there. No listener outside the field, the page's or Leaf's, hears it bubble, so
 * Leaf's other readers of these keys listen in capture. The listeners a page's scripts
 * add in capture pass over these keys (dom/keyboard/page-listeners.ts). A field's
 * `input` still reaches the page, as a textarea's does.
 *
 * Rejected: the host answering `isContentEditable`, which reveal.js asks of the focused
 * element but a check by tag or selector never does, and a page that checks nothing
 * hears every key regardless. */
import {
  Component,
  Effect,
  Mount,
  type Html,
  type HtmlSubscription,
} from "/vendor/effect-ui.js";
import { composingKey } from "../lib/keys.js";
import { isHTML } from "../shared/shadow-tree.js";

type Press = HtmlSubscription.GlobalPayload<Html.KeyPayload>;
type Hearer = (press: Press, heard: () => void) => void;
const hearers: Set<{ hear: Hearer; native: boolean }> = new Set();
/** Hear the keys handed over, until the returned function is called. A `native` hearer
 *  leaves the browser its own answer to a key it hears. */
export const hearHandedKeys = (hear: Hearer, native: boolean) => {
  const hearer = { hear, native };
  hearers.add(hearer);
  return () => void hearers.delete(hearer);
};

/** Hand `event` to the keyboard. Returns whether Leaf ran something for it, and prevents
 *  it unless the browser answers it too. The first hearer to hear a key ends it: a press
 *  can change what the keys do before the next hearer is asked. The keyboard has already
 *  weighed the field the key was typed in (dom/keyboard/key-reading.js), so it reads as
 *  typed nowhere. */
export function handKey(event: KeyboardEvent) {
  const press = pressOf(event);
  for (const { hear, native } of hearers) {
    let heard = false;
    hear(press, () => (heard = true));
    if (!heard) continue;
    if (!native) event.preventDefault();
    return true;
  }
  return false;
}

/** `event` as Effect UI reads a key on the document, typed nowhere and outside any
 *  modal. */
export const pressOf = (event: KeyboardEvent): Press => ({
  key: event.key,
  code: event.code,
  shift: event.shiftKey,
  ctrl: event.ctrlKey,
  alt: event.altKey,
  meta: event.metaKey,
  composing: composingKey(event),
  repeat: event.repeat,
  pressedElsewhere: false,
  editable: false,
  selectionStart: null,
  selectionEnd: null,
  defaultPrevented: false,
  timeStamp: event.timeStamp,
  modal: false,
});

/** On the chrome's root (document-root.js, `ChromeRoot`): a key pressed anywhere in Leaf's
 *  chrome is heard after the focused control and everything around it in the chrome have
 *  had it, and before the page's listeners on `body`, the document and the window. A key
 *  Leaf runs stops here. Any other goes on to the page and to the keyboard on the
 *  document, which leaves it too; one the control prevented stays with it. */
export const KeepChromeKeys = Mount.make("KeepChromeKeys", {}, (node: HTMLElement) =>
  Effect.acquireRelease(
    Effect.sync(() => {
      const hear = (event: KeyboardEvent) => {
        if (!event.defaultPrevented && handKey(event)) event.stopPropagation();
      };
      node.addEventListener("keydown", hear);
      return hear;
    }),
    (hear) => Effect.sync(() => node.removeEventListener("keydown", hear)),
  ).pipe(Effect.as(Component.noop)),
);

const fields = new WeakSet<EventTarget>();
/** Whether `event`, as a listener outside the field hears it, is on its way to or from a
 *  field Leaf builds. */
export function inField(event: Event) {
  const path = event.composedPath();
  const field = path.findIndex((node) => fields.has(node));
  return field >= 0 && path.indexOf(event.currentTarget!) > field;
}

/** Hands each keydown typed in `host`, a field Leaf builds, to the keyboard, and lets no
 *  key of it bubble past the field. In a native search field, a key the field's own view
 *  prevented stays with that view, which may answer its own arrows and Enter, as the
 *  keyboard leaves one it hears on the document. A `leaf-text` hands over every key: its
 *  editor prevents keys, such as ↑ on an empty reply, that Leaf still answers. */
export function keepFieldKeys(host: HTMLElement) {
  fields.add(host);
  const search = isHTML(host, "input");
  for (const type of ["keydown", "keypress", "keyup"] as const)
    host.addEventListener(type, (event) => {
      if (type === "keydown") {
        // Chromium clears a search field on the Escape that drops a half-made word.
        if (search && event.key === "Escape" && composingKey(event))
          event.preventDefault();
        else if (!search || !event.defaultPrevented) handKey(event);
      }
      event.stopPropagation();
    });
}
