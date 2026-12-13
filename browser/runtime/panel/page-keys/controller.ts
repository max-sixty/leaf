/* Browser input lifecycle. The keyboard's reading says what each key runs
   (dom/keyboard/key-reading.ts); this owner applies page policy around a real input
   (transient modes) and hands each key to the keyboard (key-events.ts, `hearKey`).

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
import { chromeRoot } from "../../base/chrome.js";
import { documentRuntime } from "../../base/effect-runtime.js";
import { hearKey } from "../../dom/keyboard/key-events.js";
import { MODIFIER_KEYS } from "../../dom/control-selectors.js";
import { quickShortcutsAtom } from "../../dom/keyboard/bindings.js";
import {
  controlNavigationKeys,
  takesLetters,
  typesText,
} from "../../dom/focus-targets.js";
import { letGo } from "../../dom/focus-layers.js";
import { onCurrentLocation, focused } from "../../dom/focus.js";
import { readAtom } from "../../base/state-atom.js";
import { focusPlace } from "../../readings/user-place.js";
import { landForKey } from "../../dom/scrolling.js";
import { readLeavingKeys } from "../../base/field-keys.js";

export function mountKeyboard({
  goToSequenceActive,
  setGoToSequence,
  reactArmed,
  setReact,
}: {
  goToSequenceActive: () => boolean;
  setGoToSequence: (on: boolean) => void;
  reactArmed: () => boolean;
  setReact: (on: boolean) => void;
}) {
  const run = (event: KeyboardEvent) => {
    const handled = hearKey(event);
    // A Leaf command that ran keeps its key from the listeners after it, the page's
    // on the document and the window. Native activation is left to the focused control.
    if (handled && event.defaultPrevented) event.stopPropagation();
    return handled;
  };
  const armed = () => goToSequenceActive() || reactArmed();
  const disarm = () => {
    setGoToSequence(false);
    setReact(false);
  };
  const press = (ev: KeyboardEvent) => {
    if (ev.isComposing) return;
    if (run(ev)) return;
    // Any key the armed sequence doesn't consume disarms it and keeps its ordinary
    // meaning. Spelled as walking again rather than as a rule, so the meaning a key
    // keeps is the meaning the reading gives it once disarmed, which the walk reads at
    // once (dom/keyboard/keyboard.ts, `Keys`). A modifier alone is half a press
    // rather than a key: the Shift that capitalizes G arrives as a keydown of its own
    // ahead of it, and disarming on that took the window down before the G it was
    // armed for.
    if (armed() && !MODIFIER_KEYS.includes(ev.key)) {
      disarm();
      run(ev);
    }
  };
  // Whether `ev` lets go of focus the user can't see (see the header).
  const letsGo = (ev: KeyboardEvent) => {
    if (ev.isComposing || ev.key === "Escape" || MODIFIER_KEYS.includes(ev.key))
      return false;
    const at = focused(readAtom);
    if (!at || at === document.body) return false;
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
  window.addEventListener(
    "keydown",
    (ev) => {
      wentFrom = letsGo(ev) ? ev : null;
      if (wentFrom) letGo();
    },
    { capture: true },
  );
  // Outside its own fields, which read their keys themselves (below), Leaf hears a key
  // in three places.
  //
  // In capture, ahead of every listener of the page's: a key that let go, which stops
  // there so every key reads from where the user is; a key aimed at the page itself,
  // `body` with nothing focused, since no element of the page's has the user's focus to
  // answer it, so Leaf's command for it runs first and keeps it from a page listener
  // whatever that listener prevents; and, while Go-to or reactions are armed, a key they
  // answer, since they own the keyboard; any other key disarms them there and keeps its
  // ordinary meaning, read below.
  document.addEventListener(
    "keydown",
    (ev) => {
      const away = wentFrom === ev;
      if (away) ev.stopPropagation();
      // Tab and the paging keys go on to the browser, which moves focus or scrolls from
      // where the page stands, so the glides under way land first (dom/scrolling.js,
      // `landForKey`), once the let-go has read where they were headed.
      landForKey(ev);
      if (away || ev.target === document.body) press(ev);
      else if (armed() && !ev.isComposing) {
        if (run(ev)) ev.stopPropagation();
        else if (!MODIFIER_KEYS.includes(ev.key)) disarm();
      }
    },
    { capture: true },
  );
  // On the chrome, for a key pressed in Leaf's own chrome: after the listeners on the
  // control and on every element of the chrome around it, and before any of the page's,
  // which hear only a key Leaf leaves. The chrome stands inside `body`, the last thing
  // the document's root draws there (document-root.ts), around which a page's listener
  // that prevents ↓ would otherwise stop the walk through Threads.
  const chrome = chromeRoot.parentElement;
  chrome?.addEventListener("keydown", (ev) => {
    if (!ev.defaultPrevented) press(ev);
  });
  // On the root element, where every other key is read, printed letters among them:
  // after the listeners on the control and on every element around it, and before the
  // page's listeners on the document and the window, which hear only a key Leaf leaves.
  // So a key keeps the order a widget's own listener would give it: the focused
  // element's handling comes first, then Leaf's command there, then a page-wide
  // shortcut. Any key whose default is already prevented by then stays with the handler
  // that prevented it. A key aimed at `body` itself was read in capture, and one in the
  // chrome on the chrome.
  document.documentElement.addEventListener("keydown", (ev) => {
    if (ev.target === document.body || ev.defaultPrevented) return;
    if (!(chrome && ev.composedPath().includes(chrome))) press(ev);
  });
  // A key typed in a Leaf field stops at the field (base/field-keys.js), so this pass reads
  // it there, a waiting row included: no listener past the field is left to take the key.
  readLeavingKeys((ev) => {
    if (ev.type !== "keydown") return;
    press(ev);
  });
  // Turning the page's printed keys off rests both. Go-to rests itself as focus moves
  // into a box (go-to-sequence.ts, `mountGoToSequence`). Reactions rest here as focus
  // enters a box, whose typing their digits would otherwise take. A control with an
  // Escape step of its own leaves them standing: the list stands over it, so Escape
  // cancels the list first and takes the control's step next (dom/keyboard/
  // key-reading.ts, `PLACES`). A chrome placement handing the user straight back to the
  // node it moved moves no one, so it publishes nothing to disarm (dom/focus.js,
  // `onCurrentLocation`).
  documentRuntime.registry.subscribe(quickShortcutsAtom, (on) => {
    if (!on) disarm();
  });
  onCurrentLocation(() => {
    const active = focused(readAtom);
    if (reactArmed() && takesLetters(active)) setReact(false);
  });
}
