/* Compiled from page.ts by build/typescript.mjs; edit that file. */ /* The page's own parts: what the user is on when it belongs to no feature,
   the one press that lets go of it, and the foot of the Escape ladder.

   Everything else the page answers is declared by the owner that implements it and joins
   the stack through `dom/keyboard/register.js`. This file keeps the document's own parts — a link, a
   disclosure — and the presses that are nobody's capability: the browser's caret
   browsing and its Back and Forward, letting go of whatever the user is on, and
   backing out of the chrome onto the page.

   Importing this module is what puts the page's parts in the register. The let-go is the
   one declaration that reads other owners' state — the modes, the captured target, the
   Page Map's rung — so `declareCurrentLocation` is the one export, and the boot entry calls it
   once those owners stand. */
import { sampleNotice } from "../../host/sample-child.js";
import { letGo, release } from "../../dom/focus-layers.js";
import { focused } from "../../dom/focus.js";
import { pageQueryAll } from "../../readings/passages.js";
import { inUi, inChrome } from "../../base/ui-marks.js";
import { selectsPageWords } from "../../annotations/composing/capture.js";
import { heldThread } from "../../records/thread/focus.js";
import { readAtom,               } from "../../base/state-atom.js";
import { heldObligation } from "../../records/current-target.js";
import { leavesBox } from "../../records/thread/landing.js";
import { claimsEsc } from "../../dom/keyboard/scopes.js";
import { MAC } from "../../lib/keys.js";
import { nativePress,              } from "../../dom/keyboard/bindings.js";
import { DISCLOSE, DISCLOSURE_SELECTOR, disclosureAt } from "./disclosure.js";
import { nativeModes } from "../../dom/layer-stack.js";
import { LINK } from "../../dom/keyboard/text-entry.js";
import { pageCommand, pageRung, pageScope } from "../../dom/keyboard/register.js";

// Where the user is , when what they are on is one of the page's own
// parts rather than a widget's own declaration. A widget's control scope cannot cover
// these: it works a span `offer` made pressable, where these arrive with platform keys
// already bound. Enter follows an <a> while Space scrolls the page out from under it; both
// work a disclosure. A generated `g` hint puts the user on a disclosure, and Tab can put
// them on either. Until a scope existed the line went quiet at exactly the moment they
// arrived, with the press that finishes the motion unnamed.
//
// The page's parts and not every one, which is the reading the target map takes as well:
// the chrome's own links are All pages' and its resolved comments are the panel's,
// and both of those declare what they answer themselves. Asked of the document at large,
// "On a link" was had by every page — a machine with one neighbour has a list full of
// links — so the reference named it wherever the user went, on pages holding none to
// stand on. One derivation and not a copy apiece: what a scope here asks is the same pair
// of questions of a different selector, and the day the chrome rule changes is the day a
// second copy of it is wrong.
function currentLocationOn(
  name        ,
  title        ,
  sel        ,
  rows                    ,
) {
  const at = (get          ) => {
    const el = focused(get);
    return Boolean(el?.matches(sel)) && !inChrome(el);
  };
  pageScope(name, {
    title,
    root: (get) => focused(get),
    at,
    // Across the declared shadow roots, where the addresses stop at the document: a row on
    // a staged disclosure names a key the browser does not answer, so a scope that could
    // not see one would leave the reference promising a press nothing makes. It is asked
    // on every key, so the user standing on one answers it before any walk of the page.
    when: (get) => at(get) || pageQueryAll(sel).some((el) => !inChrome(el)),
    rows,
  });
}

// A link's press is the browser's whole answer, so this row binds no `run`: it promises
// nothing the browser does not already do, and what it adds is the promise being on
// screen. Enter alone, Space under a link being the page's own scroll.
currentLocationOn("link", "On a link", LINK, [
  { id: "link.follow", keys: ["Enter"], title: "Follow", touch: false },
]);

// A disclosure, in either spelling the page has for one. The platform's <details> keeps the
// state on itself; a control a widget built out of a span says the same thing through
// ARIA's own attribute, which it already writes for the theme and the screen reader. Two
// vocabularies, one capability — and a user on a settled group cannot see which
// of the two they are on, so a scope apiece would be the same press answered on
// one of them and not the other.
//
// ARIA's disclosure pattern and not the attribute at large. A combobox wears aria-expanded
// over a box words are typed into and a treeitem wears it in a walk of its own, and ← / →
// belong to the caret and the walk there. The pattern is the pair, so the selector asks for
// the button half too — which is what `offer` writes, and what a real <button> brings with
// it.
currentLocationOn("disclosure", "On a disclosure", DISCLOSURE_SELECTOR, [
  {
    id: "disclosure.toggle",
    touch: false,
    keys: (get) => DISCLOSE(focused(get)),
    // Read where it is painted rather than named once for both branches: what the press
    // does is whichever way the disclosure is set, and a word fixed at declaration could
    // only ever say one of them.
    title: (get) => (disclosureAt(focused(get))?.open ? "close" : "open"),
    // Through the element's own click, so keyboard and pointer are one behaviour: a
    // <summary>'s click is the toggle the browser was already making, and a widget's
    // control runs the handler its own pointer press runs. Enter and Space are the
    // runtime's here rather than the platform's, because a row owns its whole binding set
    // and the dispatcher takes the key before the platform sees it. One toggle answers all
    // three: the arrow bound is the one that changes this disclosure, so a press cannot
    // mean anything else.
    run: () => nativePress(focused(readAtom))?.(),
  },
]);

pageCommand({
  id: "browser.caret",
  touch: false,
  keys: ["F7"],
  title: "Caret browsing",
  description: "Select text with the keyboard caret to comment on it",
});

// Every walk, Go-to and link that moves the page leaves a history entry where the user
// stood (features/anchor-travel.js), so the browser's own Back is the way back to it. Leaf binds
// no key of its own for that; this row names the browser's, which differ by platform.
const [BACK, FORWARD] = MAC ? ["Mod+[", "Mod+]"] : ["Alt+ArrowLeft", "Alt+ArrowRight"];
pageCommand({
  id: "browser.history",
  touch: false,
  keys: [BACK, FORWARD],
  title: "Back and Forward",
  routes: [
    {
      id: "browser.history.back",
      binding: BACK,
      title: "Back",
      description: "Return to the place the last walk, Go-to or link left",
    },
    { id: "browser.history.forward", binding: FORWARD, title: "Forward" },
  ],
});

// Current location is a destination on the page. Releasing it lands at its floor, the document.
// A thread in the floating panel has no floor of its own: what stands open there, the
// menu and then a view, is a step of this ladder (panel/floating-panel.js), so putting the
// view away is the way out of a panel thread.
//
// Inner controls, reply boxes, and native layers answer first. Page-side state waits
// while focus is in the panel. On the page, a selection or mode unwinds before the
// destination does. Chrome controls belong to the surface's own Escape ladder.
const holding = (get          ) => {
  const active = focused(get, document);
  return Boolean(active) && active !== document.body;
};
let currentLocationFloor                                        = () => null;
export function declareCurrentLocation({
  pageState,
}

 ) {
  currentLocationFloor = (get) => {
    if (!holding(get)) return null;
    if (nativeModes(get).length) return null;
    if (leavesBox(get)) return null;
    if (claimsEsc(get, focused(get))) return null;
    if (inChrome(focused(get, document))) return null;
    const thread = heldThread(get);
    if (selectsPageWords(get) || pageState(get)) return null;
    return thread || heldObligation(get) || !inUi(focused(get)) ? document.body : null;
  };
  pageScope("current-location", {
    title: "Current location",
    reach: "when on a thread, question, or control",
    root: (get) => focused(get),
    escape: "inner",
    at: holding,
    rows: [
      {
        id: "navigation.release",
        touch: false,
        keys: ["Escape"],
        title: "let go",
        // A popup of the page's may answer the same Escape from a listener on the
        // document, and keeps focus on its trigger, so this waits for it.
        waits: true,
        when: (get) => Boolean(currentLocationFloor(get)),
        run: release,
      },
    ],
  });
}

// The foot of Escape's ladder, the page's own. Above it stand the surfaces a user can
// put on — a captured target, the floating panel's views, a page mode — each
// contributed by its owner, so the ladder is read off `RUNG_LADDER` rather than written
// out anywhere. This step leaves the chrome, after every surface has had its turn, and
// stands down while the let-go above answers, so the reference names one press rather
// than two spellings of it. It stands down under a native mode too (`nativeModes`): a
// popover or a modal is the browser's own mode, its own scope is the way out of it, and the page
// beneath is not somewhere a press can reach from inside it.
// dom/keyboard/AGENTS.md's "Escape" holds the rest.
pageRung("page", (get) => {
  if (nativeModes(get).length) return null;
  if (holding(get))
    return currentLocationFloor(get)
      ? null
      : {
          title: "back to the page",
          out: letGo,
          // From a control in the page, as the let-go above; the chrome is Leaf's own.
          waits: !inChrome(focused(get, document)),
        };
  // A sample has one more containing page. Its own controls and current location unwind
  // first; the frame's owner takes the focus back, not another keyboard listener
  // competing with this register.
  return document.documentElement.lfSample
    ? {
        title: "return to containing page",
        out: () => sampleNotice({ type: "return" }),
      }
    : null;
});
