/* Compiled from field-keys.ts by build/typescript.mjs; edit that file. */ /* Keys typed into a field Leaf builds stay with Leaf: the comment box and every other
 * `leaf-text` (annotations/composing/text-field.js), and Leaf's search boxes.
 *
 * Page shortcut code skips a key typed into a text field by asking whether the focused
 * element, or the event's target, is an input, a textarea or editable. A `leaf-text`
 * hides its editor in a shadow root, so the page sees only a host that is none of
 * those, and a slide deck's own `b` blacked the deck out mid-comment.
 * A page's checks are written for its own fields in any case, not for Leaf's. So
 * `keepFieldKeys` stops each keydown, keypress and keyup at the field's host as it
 * bubbles out, once the field's own handling has run and Leaf's key dispatcher has
 * read it there (`readLeavingKeys`, panel/page-keys/controller.js). No listener outside the
 * field, the page's or Leaf's, hears it bubble, so Leaf's other readers of these keys
 * listen in capture; a page listener in capture still hears it. A field's `input`
 * still reaches the page, as a textarea's does.
 *
 * Rejected: the host answering `isContentEditable`, which reveal.js asks of the focused
 * element but a check by tag or selector never does, and a page that checks nothing
 * hears every key regardless. */

const readers                                      = new Set();
export const readLeavingKeys = (read                                ) =>
  void readers.add(read);

/** With `prevented: "stays"`, a key whose default the field's own handler has already
 *  prevented stays with that handler, as the root element's reader leaves one
 *  (panel/page-keys/controller.js). A native search field takes this, since its view may
 *  answer its own arrows and Enter. A `leaf-text` reads every key: its editor prevents
 *  keys, such as ↑ on an empty reply, that Leaf still answers. */
export function keepFieldKeys(
  host             ,
  { prevented = "read" }                                   = {},
) {
  for (const type of ["keydown", "keypress", "keyup"]         )
    host.addEventListener(type, (event) => {
      if (prevented === "read" || !event.defaultPrevented)
        for (const read of readers) read(event);
      event.stopPropagation();
    });
}
