/* Keys that stop short of the document, and so before the keyboard's listener there
 * (dom/keyboard/keyboard.js, `KeyListener`), which hears every other key Effect UI's
 * own way: a key typed into a field Leaf builds, and a key that lets go of a control out
 * of sight (panel/page-keys/controller.js). Each is handed to the keyboard where it
 * stops (`handKey`), which asks the keyboard at once whether Leaf takes it, so its
 * default is prevented in the key's own dispatch, as one heard on the document is. Each
 * stop belongs in a Mount on its owner's node, once the keyboard can answer a Mount
 * there: a Mount reports by message, after the key's default has run.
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
 * Leaf's other readers of these keys listen in capture; a page listener in capture
 * still hears it. A field's `input` still reaches the page, as a textarea's does.
 *
 * Rejected: the host answering `isContentEditable`, which reveal.js asks of the focused
 * element but a check by tag or selector never does, and a page that checks nothing
 * hears every key regardless. */
import type { Html, HtmlSubscription } from "/vendor/effect-ui.js";

type Press = HtmlSubscription.GlobalPayload<Html.KeyPayload>;
type Hearer = (press: Press, take: () => void) => void;
const hearers: Set<Hearer> = new Set();
/** Hear the keys handed over, until the returned function is called. */
export const hearHandedKeys = (hear: Hearer) => {
  hearers.add(hear);
  return () => void hearers.delete(hear);
};

/** Hand `event` to the keyboard, and prevent it where Leaf took it. Returns whether it
 *  did. The first hearer to take a key ends it: a press can change what the keys do
 *  before the next hearer is asked. The keyboard has already weighed the field the key
 *  was typed in (dom/keyboard/key-reading.js), so it reads as typed nowhere. */
export function handKey(event: KeyboardEvent) {
  const press: Press = {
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
  for (const hear of hearers) {
    hear(press, () => (taken = true));
    if (taken) break;
  }
  if (taken) event.preventDefault();
  return taken;
}

/** With `prevented: "stays"`, a key whose default the field's own handler has already
 *  prevented stays with that handler, as the keyboard leaves one it hears on the
 *  document. A native search field takes this, since its view may answer its own arrows
 *  and Enter. A `leaf-text` hands over every key: its editor prevents keys, such as ↑ on
 *  an empty reply, that Leaf still answers. */
export function keepFieldKeys(
  host: HTMLElement,
  { prevented = "read" }: { prevented?: "read" | "stays" } = {},
) {
  for (const type of ["keydown", "keypress", "keyup"] as const)
    host.addEventListener(type, (event) => {
      if (type === "keydown" && (prevented === "read" || !event.defaultPrevented))
        handKey(event);
      event.stopPropagation();
    });
}
