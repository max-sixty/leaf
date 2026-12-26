/* Compiled from annotation-layer.ts by build/typescript.mjs; edit that file. */ /* Whether the annotation layer shows.

   The annotation layer is everything Leaf draws over the page's content: the margin rows
   shown as pins, whatever they hold, the durable marks on commented passages, the
   ink of sent drawings, an open card, and an unfolded cluster. The rail
   covers nothing, so it and everything standing in it stay. Hiding the layer changes no
   geometry, since nothing in it takes up room; it lets the user see what lies under it.

   This browser keeps the choice for the page (state/storage.js,
   `annotationsHiddenAtom`), so the page stays as the user left it when they reload it,
   open its link again or open a second window: someone who hides their comments before
   showing the page to other people counts on them staying hidden. It is no preference
   across pages, which would hide every arrival on every page, so each page shows the
   layer until the user hides it there. A page that opens with it hidden says so in the
   panel's field (below), and the menu's Annotations offers it back.

   `g H` (Hidden) hides or shows it, a row of the page's that Go-to reaches
   (`through`, go-to-sequence.js) and a finger reaches from the menu's Annotations,
   rather than a key of its own: the user hides it rarely, so it spends none of the few
   single letters the page has free. The user chose H for Hidden over leaving H to the
   changes `h` walks, as `g T` and `g Q` open the lists `t` and `q` walk. Hiding it is
   no mode, though it lasts until the user shows it again: it changes what the page
   shows, not what a key or the panel's field does. So the field keeps taking words, and
   its standing words say the layer is hidden ("Annotations hidden", panel/field.ts,
   `STANDING_PARTS`); a mode's chip would take the field's place.

   This module alone sets the atom, as the toggle runs, and the document's root draws
   `data-lf-annotations-hidden` on `.lf-chrome` at its next flush (`document-root.js`)
   for the stylesheets; the margin takes focus and its card off what the layer hides,
   and the comment marks take the durable highlight away (`comment-marks.js`, `shown`), as the
   drawing ink does what was sent (`drawing-ink.js`, `inkAtom`).
   Readers ask `annotationsHidden()` or read the atom, rather than the attribute, which is
   a rendering; a renderer that reads the atom repaints when it changes. The margin's pins
   and change bars stand in the chrome and read the attribute through its root; the
   contents map's changed stretch, in the page, reads it through `body:has()` (toc.css).
   On `html`, a custom property the attribute set restyled every element of the page each
   time the layer changed, and a rule reading it through a descendant combinator made
   Firefox visit every element: 2 to 3 s of Firefox's main thread on a page of 1.5
   million. */
import { Atom, Equal } from "/vendor/effect-ui.js";
import {                stateOf } from "../base/state-atom.js";
import { annotationsHiddenAtom } from "../state/storage.js";
import { Notifications } from "../transport/notifications.js";
import { getService } from "../base/document-context.js";
import { GO_TO_OPEN,               } from "../dom/keyboard/key-reading.js";
import { sayRan } from "../dom/keyboard/key-scopes.js";
import { declareKeys } from "../dom/keyboard/outside-keys.js";

const hidden = stateOf(annotationsHiddenAtom);

export { annotationsHiddenAtom };
export const annotationsHidden = hidden.peek;

const TOGGLE = "annotations.toggle";
// A notice while the press's result stands, about the annotations
// (transport/notifications.js, `about`); hiding them offers Show annotations as its press.
function toggleAnnotations() {
  const on = !hidden.peek();
  hidden.set(on);
  const stands = (get          ) => get(hidden.atom) === on;
  getService(Notifications).notice(on ? "Annotations hidden" : "Annotations shown", {
    about: "annotations",
    stands,
    press: on ? { action: "show-annotations", command: TOGGLE, stands } : null,
  });
}

// The layer's row of the page's, reached through Go-to as `g H` and by a finger from the
// menu's Annotations.
declareKeys(
  Atom.make((get)                      => {
    const shown = !get(hidden.atom);
    return [
      {
        scope: "page",
        stands: "page",
        title: null,
        rows: [
          {
            command: TOGGLE,
            title: shown ? "hide annotations" : "show annotations",
            keys: [],
            through: { command: GO_TO_OPEN, binding: "Shift+h" },
            does: "runs",
            touch: {
              words: shown ? "Hide annotations" : "Show annotations",
              group: "annotate",
            },
          },
        ],
      },
    ];
  }).pipe(Atom.withEquality(Equal.equals)),
  (row, _scope, binding) => {
    sayRan(row, binding);
    toggleAnnotations();
  },
);
