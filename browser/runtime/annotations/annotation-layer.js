/* Compiled from annotation-layer.ts by build/typescript.mjs; edit that file. */ /* Whether the annotation layer shows.

   The annotation layer is everything Leaf draws over the page's content: the margin rows
   shown as pins, whatever they hold, the durable marks on commented passages, an open
   card, and an unfolded cluster. The rail
   covers nothing, so it and everything standing in it stay. Hiding the layer changes no
   geometry, since nothing in it takes up room; it lets the user see what lies under it.

   The fact is this tab's view of the page, so it lives in the tab store and comes back
   with a reload, and a new page opens with the layer shown: a lasting "never show
   markers" would hide every arrival on every page.

   `g H` (Hidden) hides or shows it, one of Go-to's named rows (go-to-sequence.js),
   rather than a key of its own: the user hides it rarely, so it spends none of the few
   single letters the page has free. The user chose H for Hidden over leaving H to the
   changes `h` walks, as `g T` and `g M` open the lists `t` and `m` walk. Hiding it is
   no mode, though it lasts until the user shows it again: it changes what the page
   shows, not what a key or the panel's field does. So the field keeps taking words, and
   its standing words say the layer is hidden ("Annotations hidden", panel/field-controller.ts,
   `STANDING_PARTS`); a mode's chip would take the field's place.

   This module alone sets the atom, as the toggle runs and as the tab restores it. Its
   own subscription, the atom's first, states the fact on the chrome's root
   (`data-lf-annotations-hidden`) for the stylesheets and keeps it for the tab. The
   subscribers after it find the attribute in place: the margin, which takes focus and
   its card off what the layer hides, and the passage paint, which empties the durable
   marks (anchor-paint.js, `paintDurable`). Readers ask `annotationsHidden()` or read the
   atom, rather than the attribute, which is a rendering; a renderer that reads the atom
   repaints when it changes. The margin's pins and change bars stand in
   the chrome and read the attribute through its root; the contents map's changed
   stretch, in the page, reads it through `:root:has()` (toc.css). On `html`, a custom
   property the attribute set restyled every element of the page each time the layer
   changed, and a rule reading it through a descendant combinator made Firefox visit
   every element: 2 to 3 s of Firefox's main thread on a page of 1.5 million. */
import {                createStateAtom } from "../base/state-atom.js";
import { documentRuntime } from "../base/effect-runtime.js";
import { tabStore } from "../state/tab-store.js";
import { chromeRoot } from "../base/chrome.js";
import { notice } from "../transport/notifications.js";

import { ANNOTATIONS_KEY } from "../state/restore-state.js";


const hidden = createStateAtom(false);

export const annotationsHiddenAtom = hidden.atom;
export const annotationsHidden = hidden.peek;

documentRuntime.registry.subscribe(hidden.atom, (on) => {
  chromeRoot.toggleAttribute("data-lf-annotations-hidden", on);
  tabStore.set(ANNOTATIONS_KEY, on ? "hidden" : null);
});

// Go-to's row for the layer, which Go-to also declares to the page (leaf.js,
// `directDestinations`), so the leaf's menu and a finger reach it as `g H` does.
export const ANNOTATIONS_TOGGLE          = {
  id: "annotations.toggle",
  keys: ["Shift+h"],
  title: (get) => (get(hidden.atom) ? "show annotations" : "hide annotations"),
  touch: (get) => (get(hidden.atom) ? "Show annotations" : "Hide annotations"),
  menu: "annotate",
  // A notice while the press's result stands, about the annotations (transport/notifications.js,
  // `about`); hiding them offers Show annotations as its press.
  run: () => {
    const on = !hidden.peek();
    hidden.set(on);
    const stands = (get          ) => get(hidden.atom) === on;
    notice(on ? "Annotations hidden" : "Annotations shown", {
      about: "annotations",
      stands,
      press: on
        ? {
            action: "show-annotations",
            command: "annotations.toggle",
            stands,
          }
        : null,
    });
  },
};

// Restore before presentation, after the actual overlay has installed its readers.
export function restoreAnnotations() {
  if (tabStore.get(ANNOTATIONS_KEY) === "hidden") hidden.set(true);
}
