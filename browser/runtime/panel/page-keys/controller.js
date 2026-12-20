/* Compiled from controller.ts by build/typescript.mjs; edit that file. */ /* The keys Leaf hears in capture on the document, ahead of every listener of the page's
   but those in capture: a key pressed at a control out of sight (the let-go), and a key
   aimed at the page while a surface standing over it claims every key. The keyboard
   hears a key in Leaf's chrome at the chrome's root and every other key on the document,
   as Effect UI hears one (base/field-keys.ts; dom/keyboard/keyboard.ts, `KeyListener`).

   A surface standing over the user that claims every key, as Go-to, a margin entry's
   reactions and Select mode's hints do, owns the keyboard while it stands, though
   focus stays where the user left it on the page, so none of its own elements is on the
   key's path. A key aimed at the page is Leaf's first then, and one Leaf runs stops here.

   Focus stays on a control the user has scrolled out of sight, but they are reading
   something else (readings/user-place.js, `focusPlace`), so a key they press there lets go of it
   first (dom/focus-layers.js, `letGo`) and then acts from what they see: no Leaf command settles,
   chooses or toggles what they can't see, Space pages on from what they read and Tab
   moves on from it. The let-go lands on what they see, so it moves nothing, and they
   are not beside what they let go of, so no walk comes back to it (records/current-target.js,
   `walkOrigin`). It is not Escape's release: a card open beside what they left stays
   open where it rides. Chromium and WebKit still apply a radio's, slider's or select's
   own arrows at the control the key was aimed at, wherever focus has gone
   (browser/browser-support.md), so those are withheld, and that arrow scrolls nothing. The
   key stops at the document once it lets go, so no listener on the control or a widget
   around it hears it, and a page's own listener on the document or window hears it only
   in capture. Leaf hears the key as it hears one pressed where the let-go leaves the
   user, and the browser's default runs from where focus landed unless Leaf's command
   for it prevents it. Escape takes its own
   step, a key typed into a text field keeps the field, since typing brings its box back
   (readings/off-flow.js), and a modifier alone is half a press. Tab types nothing, so it goes on
   from what they read. A select's letters let go, since
   they choose an option the user can't see. */
import { Effect, Layer } from "/vendor/effect-ui.js";
import { handKey } from "../../base/field-keys.js";
import { readAtom } from "../../base/state-atom.js";
import { inChrome } from "../../base/ui-marks.js";
import { keyReading } from "../../dom/keyboard/shown-keys.js";
import { MODIFIER_KEYS } from "../../dom/control-selectors.js";
import { controlNavigationKeys, typesText } from "../../dom/focus-targets.js";
import { letGo } from "../../dom/focus-layers.js";
import { landArrival } from "../../readings/landing-scroll.js";
import { focusPlace } from "../../readings/user-place.js";
import { landForKey } from "../../dom/scrolling.js";

// Whether a surface standing over the user claims every key (see the header).
const claimedOver = () =>
  keyReading(readAtom)?.input.scopes.some(
    ({ stands, claims }) => stands === "over" && claims === "all",
  ) ?? false;

/** The listeners, for as long as the document's root stands. */
export const capturedKeys = Layer.effectDiscard(
  Effect.gen(function* () {
    const signal = yield* Effect.abortSignal;
    // Whether `ev` lets go of focus the user can't see (see the header). The key's own
    // target is where focus stands.
    const letsGo = (ev               ) => {
      if (ev.isComposing || ev.key === "Escape" || MODIFIER_KEYS.includes(ev.key))
        return false;
      const at = ev.composedPath()[0];
      if (!(at instanceof Element) || at === document.body) return false;
      if (typesText(at) && ev.key !== "Tab") return false;
      if (focusPlace()) return false;
      if (controlNavigationKeys(at).includes(ev.key)) ev.preventDefault();
      return true;
    };
    // A key lets go where it first arrives, on the window, and is heard on the document
    // after it. Between the two the browser runs the microtasks the let-go queued, the
    // root's draw among them (readings/effect-root.ts), so the keyboard hears the key with
    // the reading of where the let-go left the user, as it hears a key pressed there. A
    // key a script dispatches runs no microtasks between listeners, so it is heard before
    // the views where the let-go left the user have drawn what they offer there.
    let wentFrom                       = null;
    window.addEventListener(
      "keydown",
      (ev) => {
        // A Tab's arrival that still waits for its render lands first, so the let-go
        // reads the page as it stands after the frame (readings/landing-scroll.js).
        landArrival();
        wentFrom = letsGo(ev) ? ev : null;
        if (wentFrom) letGo();
      },
      { capture: true, signal },
    );
    document.addEventListener(
      "keydown",
      (ev) => {
        // Tab and the paging keys go on to the browser, which moves focus or scrolls from
        // where the page stands, so the glides under way land first (dom/scrolling.js,
        // `landForKey`), once the let-go has read where they were headed.
        landForKey(ev);
        if (wentFrom === ev) {
          ev.stopPropagation();
          handKey(ev);
        } else if (
          !ev.defaultPrevented &&
          claimedOver() &&
          !inChrome(ev.composedPath()[0]        ) &&
          handKey(ev)
        )
          ev.stopPropagation();
      },
      { capture: true, signal },
    );
  }),
);
