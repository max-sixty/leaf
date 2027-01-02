/* The keys Leaf hears in capture on the document, ahead of every listener of the page's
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
   first (readings/focus-return.js, `blurToReading`) and then acts from what they see: no Leaf command settles,
   chooses or toggles what they can't see, Space pages on from what they read and Tab
   moves on from it. The let-go lands on what they see, so it moves nothing, and they
   are not beside what they let go of, so no walk comes back to it (records/walks.js,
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
   they choose an option the user can't see.

   A press on a tab panel's words leaves the browser's focus on the panel, though the user
   is at nothing (dom/focus.js, `pressedUnfocused`). The next key lands on the words, so
   the browser rings no panel, and a Tab goes on from them, or from what the user reads
   where they have scrolled the words out of sight. While words are selected only a Tab
   lands so, since WebKit drops the selection as the browser's focus moves.
   A control pressed there stays theirs (dom/focus.js, `pressedAt`), so a widget's
   keys go on working after a click on its button, as they do where the browser gave the
   button no focus outside a panel, until a key finds it scrolled out of sight.

   A key pressed in a frame reaches the frame's own document alone. While the user is in
   one of the page's own origin, such as a mock-up under `page/`, Leaf hears its keys
   there as it does the page's: after the frame's own listeners, which keep a key by
   preventing it, and with the control focused inside it keeping its own keys
   (dom/focus.js, `keyControl`). So `c` comments on the frame, where the words typed after
   it would otherwise go nowhere. The browser lets Leaf hear no key in any other frame
   (`frameDocument`), and Leaf shows no key of its own while the user is in one. */
import { Atom, AtomRegistry, Effect, Layer } from "/vendor/effect-ui.js";
import { handKey } from "../../base/field-keys.js";
import { readAtom } from "../../base/state-atom.js";
import { inChrome } from "../../base/ui-marks.js";
import { keyReading } from "../../dom/keyboard/shown-keys.js";
import { pageSelection } from "../../annotations/composing/capture.js";
import { MODIFIER_KEYS } from "../../dom/control-selectors.js";
import { controlNavigationKeys, typesText } from "../../dom/focus-targets.js";
import {
  focused,
  frameDocument,
  inputInFrame,
  leavePressed,
  pressedUnfocused,
} from "../../dom/focus.js";
import { registered } from "../../lib/effect-helpers.js";
import { isElement, isHTML } from "../../shared/shadow-tree.js";
import { landAtReading, blurToReading } from "../../readings/focus-return.js";
import { landArrival } from "../../readings/landing-scroll.js";
import { composingKey } from "../../lib/keys.js";
import { focusInSight, focusPlace } from "../../readings/user-place.js";

// Whether a surface standing over the user claims every key (see the header).
const claimedOver = () =>
  keyReading(readAtom).input.scopes.some(
    ({ stands, claims }) => stands === "over" && claims === "all",
  );

/** The listeners, for as long as the document's root stands. */
export const capturedKeys = Layer.effectDiscard(
  Effect.gen(function* () {
    const registry = yield* AtomRegistry.AtomRegistry;
    const signal = yield* Effect.abortSignal;
    // Whether `ev` lets go of focus the user can't see (see the header). The key's own
    // target is where focus stands.
    const stays = (ev: KeyboardEvent) =>
      composingKey(ev) || ev.key === "Escape" || MODIFIER_KEYS.includes(ev.key);
    const letsGo = (ev: KeyboardEvent) => {
      if (stays(ev)) return false;
      const at = ev.composedPath()[0];
      if (!isElement(at) || at === document.body) return false;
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
    let wentFrom: KeyboardEvent | null = null;
    const hear = (view: Window) => {
      view.addEventListener(
        "keydown",
        (ev) => {
          // A Tab's arrival that still waits for its render lands first, so the let-go
          // reads the page as it stands after the frame (readings/landing-scroll.js).
          landArrival();
          const pressed = pressedUnfocused();
          wentFrom = !pressed && letsGo(ev) ? ev : null;
          if (wentFrom) blurToReading();
          if (!pressed || composingKey(ev)) return;
          const seen = stays(ev) || Boolean(focusInSight(pressed) ?? pageSelection());
          const onPanel = ev.composedPath()[0] !== document.body;
          if (ev.key === "Tab" ? onPanel || !seen : onPanel && !pageSelection())
            landAtReading(pressed, seen);
          else if (!seen) leavePressed();
        },
        { capture: true, signal },
      );
      view.document.addEventListener(
        "keydown",
        (ev) => {
          if (wentFrom === ev) {
            ev.stopPropagation();
            handKey(ev);
          } else if (
            !ev.defaultPrevented &&
            claimedOver() &&
            !inChrome(ev.composedPath()[0] as Node) &&
            handKey(ev)
          )
            ev.stopPropagation();
        },
        { capture: true, signal },
      );
    };
    hear(window);

    // The frame the user is in (see the header).
    const frameAround = Atom.make((get) => {
      const at = focused(get);
      return isHTML(at, "iframe") ? at : null;
    });
    // A document goes on being heard once the user leaves it, since a key that lets go of
    // its frame is still on its way there.
    const heard = new WeakSet<Document>();
    const hearFrame = (frame: HTMLIFrameElement | null) => {
      const within = frameDocument(frame);
      const view = within?.defaultView;
      if (!frame || !within || !view || heard.has(within)) return;
      heard.add(within);
      for (const type of ["keydown", "pointerdown", "focusin"])
        view.addEventListener(type, () => inputInFrame(frame, type), {
          capture: true,
          signal,
        });
      hear(view);
      view.addEventListener("keydown", (ev) => !ev.defaultPrevented && handKey(ev), {
        signal,
      });
      // A link followed in the frame brings another document.
      frame.addEventListener("load", () => hearFrame(frame), { once: true, signal });
    };
    yield* registered(() =>
      registry.subscribe(frameAround, hearFrame, { immediate: true }),
    );
  }),
);
