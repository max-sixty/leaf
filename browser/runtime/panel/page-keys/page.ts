/* The page's own parts: what the user is on when it belongs to no feature, the browser's
   presses the page names, and Escape's step at the page's place.

   Everything else the page answers is reported by the owner that implements it. This file
   keeps the document's own parts — a link, a disclosure — and the presses that are
   nobody's capability: the browser's caret browsing and its Back and Forward, and the one
   step Escape takes at the page's place (dom/keyboard/key-reading.ts, `PLACES`), after
   every surface, mode and selection standing beside it has had its turn.

   That step depends on where the user is, one at a time: letting go of a thread, an
   obligation or a control of the page's, which waits for the page's own listeners
   (`last`), since a popup of the page's may close on the same Escape and keep focus on its
   trigger; back to the page from Leaf's chrome; and, in a live sample with nothing held,
   back to the containing page. What is open nearer, a box, a mode, the panel, the
   selection, a native layer, closes first by the order the keyboard reads every Escape
   in, so this step reads none of them.

   `declarePageKeys` reports them once the old register's declarations stand
   (controller.ts): until the selection, margin options and the page's modes report at
   places of their own, their Escape reaches the keyboard as the old register's row at the
   page's place, which reads ahead of this one only while it is reported first. */
import { Atom, Equal } from "/vendor/effect-ui.js";
import { sampleNotice } from "../../host/sample-child.js";
import { letGo, release } from "../../dom/focus-layers.js";
import { focused } from "../../dom/focus.js";
import { inUi, inChrome } from "../../base/ui-marks.js";
import { heldThread } from "../../records/thread/focus.js";
import { readAtom, type AtomRead } from "../../base/state-atom.js";
import { heldObligation } from "../../records/current-target.js";
import { MAC } from "../../lib/keys.js";
import { nativePress } from "../../dom/keyboard/bindings.js";
import { DISCLOSE } from "./disclosure.js";
import { followsLink } from "../../dom/keyboard/text-entry.js";
import { keyLocation } from "../../dom/keyboard/key-location.js";
import type { KeyRow, KeyScope } from "../../dom/keyboard/key-reading.js";
import { sayRan } from "../../dom/keyboard/key-scopes.js";
import { declareKeys } from "../../dom/keyboard/outside-keys.js";

// Every walk, Go-to and link that moves the page leaves a history entry where the user
// stood (features/anchor-travel.js), so the browser's own Back is the way back to it. Leaf
// binds no key of its own for that; these rows name the browser's, which differ by
// platform.
const [BACK, FORWARD] = MAC ? ["Mod+[", "Mod+]"] : ["Alt+ArrowLeft", "Alt+ArrowRight"];
const BROWSER: readonly KeyRow[] = [
  {
    command: "browser.caret",
    title: "Caret browsing",
    description: "Select text with the keyboard caret to comment on it",
    keys: ["F7"],
    does: "browser",
  },
  {
    command: "browser.history.back",
    title: "Back",
    description: "Return to the place the last walk, Go-to or link left",
    keys: [BACK],
    does: "browser",
  },
  {
    command: "browser.history.forward",
    title: "Forward",
    keys: [FORWARD],
    does: "browser",
  },
];

// Escape's step at the page's place, from where the user is (the header).
const LET_GO = "navigation.release";
const BACK_TO_PAGE = "navigation.page";
const SAMPLE_RETURN = "navigation.sample.return";
const escapeAt = (get: AtomRead): KeyRow | null => {
  const on = focused(get, document);
  if (!on || on === document.body)
    return document.documentElement.lfSample
      ? {
          command: SAMPLE_RETURN,
          title: "return to containing page",
          keys: ["Escape"],
          does: "runs",
        }
      : null;
  if (inChrome(on))
    return {
      command: BACK_TO_PAGE,
      title: "back to the page",
      keys: ["Escape"],
      does: "runs",
    };
  const held = heldThread(get) || heldObligation(get) || !inUi(focused(get));
  return held
    ? { command: LET_GO, title: "let go", keys: ["Escape"], does: "runs", last: true }
    : {
        command: BACK_TO_PAGE,
        title: "back to the page",
        keys: ["Escape"],
        does: "runs",
        last: true,
      };
};

// The page's parts the user may be on, each a scope of its own while they are: a link,
// whose press is the browser's whole answer, so its row binds nothing Leaf runs and adds
// only the promise being on screen; and a disclosure, in either spelling the page has for
// one (disclosure.ts), whose arrow Leaf answers through the element's own click, so
// keyboard and pointer are one behaviour, while Enter and Space stay its own.
const onPart = (get: AtomRead): readonly KeyScope[] => {
  const { control } = get(keyLocation);
  if (followsLink(control))
    return [
      {
        scope: "page",
        stands: "page",
        title: "On a link",
        rows: [
          { command: "link.follow", title: "Follow", keys: ["Enter"], does: "browser" },
        ],
      },
    ];
  if (control.expanded === null) return [];
  return [
    {
      scope: "page",
      stands: "page",
      title: "On a disclosure",
      rows: [
        {
          command: "disclosure.toggle",
          title: control.expanded ? "close" : "open",
          keys: DISCLOSE(control),
          does: "runs",
        },
      ],
    },
  ];
};

/** Report the page's own keys. */
export function declarePageKeys() {
  declareKeys(
    Atom.make((get): readonly KeyScope[] => {
      const escape = escapeAt(get);
      return [
        ...onPart(get),
        {
          scope: "page",
          stands: "page",
          title: null,
          rows: [...BROWSER, ...(escape ? [escape] : [])],
        },
      ];
    }).pipe(Atom.withEquality(Equal.equals)),
    (row, _scope, binding) => {
      sayRan(row, binding);
      switch (row.command) {
        case LET_GO:
          return release();
        case BACK_TO_PAGE:
          return letGo();
        case SAMPLE_RETURN:
          return sampleNotice({ type: "return" });
        case "disclosure.toggle":
          // The disclosure the location reported, which holds focus until the press.
          return nativePress(focused(readAtom))?.();
      }
    },
  );
}
