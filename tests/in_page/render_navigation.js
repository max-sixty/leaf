/* Compiled from render_navigation.ts by build/typescript.mjs; edit that file. */ /* What tests/e2e/browser/navigation/command-reference.spec.ts and
   tests/e2e/browser/startup/presentation.spec.ts do inside the page: the keys given an
   element (keyboard.ts, `giveKeys`), and the boxes a page script makes scroll, each
   announced as a widget says its layout changed (`layoutChanged`). */
import { layoutChanged } from "/runtime/lib/widget-events.js";
import { giveKeys } from "./keyboard.js";

/** Give `QUICK_KEYS_PAGE`'s sample its command by `1`, which puts the user in its
 *  note. */
export function giveSampleKeys(sample             )       {
  giveKeys(sample, {
    title: "In the note sample",
    rows: [
      {
        command: "note.focus",
        keys: ["1"],
        title: "Write note",
        description: "Focus the sample note",
        run: () => sample.querySelector             ("#shortcut-note")?.focus(),
      },
    ],
  });
}

/** Make the late scrollers' page scroll in each way a page's script can, as one script:
 *  narrow `#holder`, so its container query scrolls its box; give `#by-script` the
 *  class that scrolls it from a size delivery, announcing it there; insert the
 *  scrolling `#by-insert`, announcing it; and announce the animated `#meter`, which
 *  scrolls nothing. */
export function scrollLate()       {
  const find = (selector        ) => {
    const element = document.querySelector             (selector);
    if (!element) throw new Error(`nothing on the page matches ${selector}`);
    return element;
  };
  find("#holder").style.width = "400px";
  const box = find("#by-script");
  new ResizeObserver((_, observer) => {
    observer.disconnect();
    box.classList.add("scrolls");
    layoutChanged(box);
  }).observe(box);
  const inserted = Object.assign(document.createElement("div"), {
    id: "by-insert",
    className: "lf-scroll",
    innerHTML: '<div class="wide">An inserted block.</div>',
  });
  find("main").append(inserted);
  layoutChanged(inserted);
  layoutChanged(find("#meter"));
}
