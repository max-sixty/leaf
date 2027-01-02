/* The page's own parts: what the user is on when it belongs to no feature, the browser's
   presses the page names, and Escape's step at the page's place.

   Everything else the page answers is reported by the owner that implements it. This file
   keeps the document's own parts — a link, a disclosure — and the presses that are
   nobody's capability: the browser's caret browsing and its Back and Forward, and the one
   step Escape takes at the page's place (dom/keyboard/key-reading.ts, `PLACES`), after
   every surface, mode and selection standing beside it has had its turn.

   That step depends on where the user is, one at a time: back to a question from a field in
   it, so its digits answer; letting go of a thread, a question or a control of the page's,
   which waits for the page's own listeners (`last`), since a popup of the page's may close
   on the same Escape and keep focus on its trigger; back to the page from Leaf's chrome;
   and, in a live sample or an embedded page
   with nothing held, back to the containing page. That step only moves focus, which a user
   without a keyboard can't see, so Android's back passes it over (`keyOnly`). A finger's
   press puts the user nowhere they would step back from, so after one Android's back
   leaves the page (`fingerLed`).
   What is open nearer, a box, a mode, the panel, the selection, a native layer, closes
   first by the order the keyboard reads every Escape in, so this step reads none of them.

   The chrome draws `PageKeys` (document-root.ts), which reports them from the state that
   says where the user is and hears each press as a view does. */
import {
  Atom,
  AtomRegistry,
  Command,
  Component,
  Effect,
  Equal,
  Schema,
} from "/vendor/effect-ui.js";
import { inPanel } from "../panel-nodes.js";
import { PanelNav } from "../panel-nav.js";
import { Margin } from "../../annotations/overlay.js";
import { inSample } from "../../base/sample-port.js";
import { embedParentOrigin, notifyParent } from "../../base/embed-host.js";
import { TellHost } from "../../host/sample-child.js";
import { blurToReading } from "../../readings/focus-return.js";
import { fingerLed, focusDestination, focused } from "../../dom/focus.js";
import { typesText } from "../../dom/focus-targets.js";
import { inUi, inChrome } from "../../base/ui-marks.js";
import { heldThread } from "../../records/thread/focus.js";
import type { AtomRead } from "../../base/state-atom.js";
import { heldQuestion } from "../../records/current-target.js";
import { MAC } from "../../lib/keys.js";
import { nativePress } from "../../dom/keyboard/bindings.js";
import { DISCLOSE } from "./disclosure.js";
import { followsLink } from "../../dom/keyboard/text-entry.js";
import { keyLocation } from "../../dom/keyboard/key-location.js";
import { KeyScope, type KeyRow } from "../../dom/keyboard/key-reading.js";
import { reportedKeys } from "../../dom/keyboard/key-scopes.js";

// Every walk, Go-to and link that moves the page leaves a history entry where the user
// stood (features/anchor-travel.js), so the browser's own Back is the way back to it. Leaf
// binds no key of its own for that; these rows name the browser's, which differ by
// platform.
const [BACK, FORWARD] = MAC ? ["Mod+[", "Mod+]"] : ["Alt+ArrowLeft", "Alt+ArrowRight"];
const BROWSER: readonly KeyRow[] = [
  {
    command: "browser.caret",
    title: "Caret browsing",
    keys: ["F7"],
    does: "browser",
  },
  {
    command: "browser.history.back",
    title: "Back",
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
const BACK_TO_QUESTION = "navigation.question";
const HOST_RETURN = "navigation.return";
const escapeAt = (get: AtomRead): KeyRow | null => {
  const on = focused(get, document);
  if (!on || on === document.body || fingerLed(get))
    return inSample || embedParentOrigin(get)
      ? {
          command: HOST_RETURN,
          title: "return to containing page",
          keys: ["Escape"],
          does: "runs",
          keyOnly: true,
        }
      : null;
  if (inChrome(on))
    return {
      command: BACK_TO_PAGE,
      title: "back to the page",
      keys: ["Escape"],
      does: "runs",
    };
  const question = heldQuestion(get);
  if (question && question !== on && typesText(on))
    return {
      command: BACK_TO_QUESTION,
      title: "back to the question",
      keys: ["Escape"],
      does: "runs",
      last: true,
    };
  const held = heldThread(get) || question || !inUi(focused(get));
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
// keyboard and pointer are one behavior, while Enter and Space stay its own.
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

// What the page offers where the user is now.
const pageScopes = Atom.make((get): readonly KeyScope[] => {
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
}).pipe(Atom.withEquality(Equal.equals));

// What a press of one of the page's commands does, as Escape's step and the disclosure's
// arrow do it at the moment of the press.
class PressPage extends Command.Service<PressPage>()("PageKeys.press", {
  args: { command: Schema.String },
}) {}
const pressPage = PressPage.toLayer(
  Effect.gen(function* () {
    const registry = yield* AtomRegistry.AtomRegistry;
    const margin = yield* Margin;
    const nav = yield* PanelNav;
    const get: AtomRead = (atom) => registry.get(atom);
    const press = (command: string) => {
      switch (command) {
        case LET_GO:
          // The card beside what they held goes with it. `g p` or a surface closing lands
          // them on the page too, and leaves the card beside its target.
          margin.closeCard();
          return blurToReading();
        case BACK_TO_PAGE:
          return inPanel(get) ? nav.leavePanel() : blurToReading();
        case BACK_TO_QUESTION: {
          const question = heldQuestion(get);
          return question && focusDestination(question, "return");
        }
        case HOST_RETURN:
          return notifyParent({ type: "leaf-embed", kind: "return" });
        case "disclosure.toggle":
          // The disclosure the location reported, which holds focus until the press.
          return nativePress(focused(get))?.();
      }
    };
    return ({ command }) => Effect.sync(() => void press(command));
  }),
);

/** The page's own keys, reported while the chrome draws them. A sample's return is a
 *  message to its host, which the sample's other Commands send through the same port. */
export const PageKeys = Component.provide(
  reportedKeys<PressPage | TellHost>("PageKeys", pageScopes, ({ command }) =>
    command === HOST_RETURN && inSample
      ? TellHost.make({ message: { type: "return" } })
      : PressPage.make({ command }),
  ),
  [pressPage],
);
