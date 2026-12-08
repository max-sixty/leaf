/* Pointing reads; pressing acts (browser/AGENTS.md, "Pointing reads; pressing acts"):
   the one owner of what a mark, control or value says before a press acts on it.

   This module owns the preview lifecycle, popover and face host, screen-reader
   description wiring, and the four input routes (pointer, focus/caret, touch hold, and
   range hit-tests). Sibling modules own the three sub-concerns:
   - `preview-reading.js`: reading a target's declaration, control name/keys, `title`
     fallback, and filtering out what its visible face already shows (`beyondFace`).
   - `preview-placement.js`: anchor geometry, clear-room hit-testing against other
     controls and ranges (`clearRoom`, `declareRanges`), side selection (`placePreview`),
     and fitting the drawn face to the room it gets (`fit`).
   - `preview-face.js`: the Effect UI component that draws the face (`PreviewFace`).

   Anything may preview, and the innermost under the pointer, the focus or the finger
   does:
   - Controls, links into the page (`place-preview.js`), `lfPreview(route)` declarations
     (extending-leaf.md), and `title` attributes are read by `preview-reading.js`. An
     element's `lfPreview(route)` is called once as its preview shows on that route
     (`"pointer"`, `"focus"` or `"hold"`), and again for each new presentation of the
     document while the preview stands, so the words follow the page, a thread's turn or
     a link's place, redrawn in place with no fade and left as they are where they come
     back the same. When what it says changes under an aim that stays inside the element,
     as a chart's point, it says so (`lf-preview`, lib/widget-events.js), and a standing
     preview redraws in place, or a pointer resting on the element or a finger holding it
     reads it; a preview the user put away stays away, whatever the element declares,
     until they aim again. When its preview goes, whatever puts it away, the pointer or
     focus leaving, the press after a finger's hold, Escape or another target's taking
     its place, though not while a focus reading is only suspended out of sight, the
     element hears `lf-preview-ended` (`PREVIEW_ENDED`), a `CustomEvent` dispatched at it
     alone, whose `detail.declared` is what its `lfPreview` returned for the reading that
     ended, the last it returned while that preview stood, a new object for each reading,
     so a mark it drew for that reading, as a chart's ring on its point, comes off then,
     and one it drew for a reading it has declared since stays.
   - A range with no element of its own, as a passage mark is, is its owner's to hit
     test, so the owner says where the pointer rests (`pointRange`), as often as it
     likes, and this module does the rest, placing the preview by the line the pointer
     is on.

   A preview is read once, as it shows, so its words keep still while the user reads
   them, as a status that ages beneath them would not.

   Every preview wears one face (`.lf-preview`, chrome.css): its name on the first line
   with its key chips, then its lines of detail, in one type and colour. Only the words
   Leaf itself says keep their italic (base/voice.js), as they do on every seat. A
   preview that quotes a block of the page, as a link's place does, takes the face's
   excerpt room (`data-lf-face="excerpt"`): the same type, colours and spacing, wider. A
   widget that draws its previews itself, as the dial hangs each depth's page under its
   button, says so in its tag's declaration (`draws-preview`), and every preview read
   inside its own drawing, outside the authored children it holds, wears the face unseen
   (`data-lf-face="unseen"`): the face stands and ends
   as any other, Escape's first step and a screen reader's words on focus, and nobody
   sees it. A declaration may also name an authored `[popover]` element as its
   `surface`: this module opens it as a hint popover (`popover="hint"`), restoring its
   authored `popover` attribute when it closes, so it stays out of the layer stack and
   closes no open auto popover while reusing every route, dwell, sibling sweep (`at`),
   linger onto the surface, Escape-first, focus description, and `lf-preview-ended`.

   One Effect UI component draws the face (annotations/preview-face.js, `PreviewFace`),
   mounted into the hint for the page's life (readings/effect-root.ts, `mountChrome`), or
   until it fails to draw (`mountFace`). This module is its owner: it reads each reading
   and gives it to the face as a prop, then places and fits what the face drew
   (annotations/preview-placement.js, `placePreview`, `fit`), which it gives the face as
   a prop too. Whether the user can see what a reading stands by reads no face, so it is
   decided as the reading shows; the side it stands on is decided once the face's draw
   has committed (`standDrawn`), a microtask later in the same task, before the next
   frame. So a finger's hold on a target no side has room for, which a long press shows
   nothing for, keeps the platform's long-press menu shut, where it opened before the
   port.

   One preview stands at a time, in one element: a hint popover (`popover="hint"`), in
   the top layer, so it stands over an open popover around its target, and a hint closes
   no popover the user opened. While a modal dialog stands, it stands inside the topmost
   one, since a modal makes everything outside it inert, a top-layer popover too, and the
   pointer couldn't reach a preview there. It holds no control, so it is no layer the
   keyboard tiers its scopes over (layer-stack.js). A pointer's preview takes the
   pointer, a point's or covering preview excepted (`data-lf-covers`), so the pointer can
   cross from the target onto it and read it there, and leaving it puts it away after
   `LINGER` (WCAG 1.4.13, "Hoverable"). A preview that stands for a box inside its
   declaring element, as a chart's point, takes no pointer either, wherever it stands, so
   the pointer goes on reading the element beneath it: what it covers there, as the
   chart's next point, is that element's own, which no side's room is tested against,
   since only other controls and what the preview is about are. A pointer over the box of
   a preview that lets it through, off what the preview is about and over nothing there
   the user aims at, previewing or not, still keeps the preview, as one on a preview that
   takes it does (`onPreview`), so a pointer crossing from a point to its words keeps
   them past the chart's edge, and one reaching a field, in the passage's own paragraph
   or elsewhere, takes the field.

   It is shown with an element as its source (`showPopover({source})`), whose box is its
   implicit anchor (`position-anchor: auto`), so the browser carries it with the element
   through every scroll, a shadow tree's included, and this module decides again
   (`decide`) as its words or the box they stand by change, as a box holding the element
   scrolls, and as the window resizes or a pinch or an on-screen keyboard changes what it
   shows; a hover writes nothing on the target, which observers of the page's boxes would
   hear. It stands only while some of the box it stands by shows past every box clipping
   it; otherwise a pointer's or a finger's reading ends, and focus's is suspended, the
   preview closed, until that box shows again or focus moves on, so a chart's point
   scrolled out of a box takes its preview along, and a focused one brings it back.

   Its routes:

   - A pointer resting on a target for `DWELL` shows its preview, fading in, and each
     target it reaches next waits its own `DWELL`, a neighbour in a row of controls
     included. Inside a widget that draws its previews itself (`draws-preview`), a
     preview shows once the pointer has rested `SETTLE` since its last move, so a
     pointer still crossing the widget shows nothing. A target inside the element the
     standing preview declares it stands by (`at`), as each of the dial's depths stands
     its preview by the dial, reads at once and redraws the preview where it stands, so
     the reading changes under a face that holds still. What an element draws for the
     pointer at once, as a chart's ring on its point, it draws from the pointer's own
     events, and this preview joins it after the dwell. A pointer that leaves its target
     for nothing, as on its way onto the preview, puts the preview away after `LINGER`. A
     press hides it, and so does any key but Escape, as the platform's tooltip goes,
     while the key does its own work; the target then stays quiet until the pointer comes
     back to it. A modifier alone is half a press rather than a key
     (dom/control-selectors.js, `MODIFIER_KEYS`), so ⌥ held to aim a comment leaves
     standing the preview of the point it aims at. A target that arrives under a pointer
     the user hasn't moved shows nothing, so news landing under a resting pointer never
     covers what the user reads, and nor does one a pointer reaches while it carries a
     press, as in a drag. A target the pointer came to shows after its dwell even where
     it redraws under the pointer meanwhile. A tab the user leaves takes its preview
     away.
   - Keyboard focus the browser shows (`:focus-visible`) shows its target's preview at
     once, with no fade, where the user aimed it there by a Tab or Shift+Tab, or by a
     placement standing in for one (`step`), the cause its mover gives (dom/focus.js,
     `focusDestination`): Tab is the keyboard's pointing, a step to the next control the
     user may press. Leaving the target hides it. Focus any command places shows nothing:
     a walk or an arrow key landing (`move`), as `m` lands on an On Me item's margin
     entry, a surface placing focus as it opens, as the Page Map's first row, and focus
     handed back as a surface closes or as Escape backs the user out (`return`). What the
     user asked a command for is the place it lands on, already in front of them, so a
     preview there would only cover what they came to read and take their next Escape.
     `K` (`preview.show`) reads the preview where focus stands on demand, whatever put it
     there and in whatever layer, as an editor's hover key does, so a landing's preview
     stays one key away.
   - `K` reads at the caret instead where the caret stands in what focus is on, or
     anywhere while focus rests on the body, and the user can see it (`here`); for a
     selection, the caret is the end that Shift and an arrow move
     (dom/native-selection.js, `userCaret`). Caret browsing (F7), which Chromium and
     Firefox offer and Safari doesn't, walks the caret through words that take no focus,
     such as an age's (age.js), so an element that previews to a resting pointer previews
     to the keyboard there with no Tab stop of its own. A Tab stop for each age was the
     alternative, and a list of forty ages would have taken forty stops. Where the caret
     stands on something inside what focus is on, as on an age in a focused row, the next
     key puts that reading away, as it puts a pointer's away, since the keys after `K`
     walk the caret on. A declaration that stops being true, as a grip's once its card is
     grabbed, says so (`lf-preview`), which redraws a preview standing on focus and opens
     none.
   - A screen reader hears every preview of what focus is on, whatever supplied it, as
     the focused element's description (`ariaDescribedByElements`) while it stands,
     except a control's own, which says what its accessible name and `aria-keyshortcuts`
     already do, and a proxy's, which describes what it stands for with its own markup,
     as a gloss's does.
   - A finger held on a target shows its preview at the platform's own long press, as the
     browser says it (`contextmenu`), so a press the platform takes for a tap, as a
     user's longer touch-and-hold setting makes a slow one, presses; a WebKit touch
     engine says nothing (WebKit bug 213953), so there it shows after `HOLD`
     (notes/browser-support.md, "A touch long press in WebKit"). The finger reads its
     neighbours by sliding onto them: one of the same parent shows its own instead, in
     place where it stands by the same element, with no fade. A hold is the touch form of
     pointing, so it reads and presses nothing, as a platform's long press follows no
     link and its tooltip clicks nothing: once the hold has shown a preview, the touch's
     end is cancelled (`touchend`), wherever the finger ends, so the browser makes no
     click of it, which would press the target and, as a click outside a hint popover,
     close the preview. The preview stands until the next press: a tap on its target,
     which presses, or a touch elsewhere or a finger's scroll, which put it away, as
     iOS's link preview does. A press let go before the hold reads is a tap, which shows
     nothing and which the browser's click presses. A press with a modifier is not this
     gesture (`plainPress`). Touch capture is released at the press so the slide is heard
     over each neighbour, and a finger that starts scrolling ends the hold with
     `pointercancel`, which puts its preview away; a target that should not scroll from a
     press says so with `touch-action`. While a preview is held, the platform's
     long-press menu stays shut. A finger holding where no element previews holds
     whatever range its owner says it rests on (`pointRange`), and slides only as the
     owner says; its preview stands above the line and, as any hold's, its release
     presses nothing. A finger that only moves, as a pointer would, reads no range, and
     the author's element holding the range wears no `data-lf-touch-held`.
   - While a preview stands, by pointer or by focus, it is Escape's first step and the
     press does nothing else (dom/keyboard/AGENTS.md, "Escape"): it covers what lies
     under it, so the user can put it away without moving the pointer or focus, and
     without losing the surface they are in (WCAG 1.4.13, "Content on Hover or Focus").
     A second Escape takes the step the first would have. Off a served page, where the
     register holds no page scopes, the key listener takes the same step.

   Each pointer boundary costs the path it walks, the nodes under the pointer, and a
   preview showing costs what it reads, for a control the page's commands, and a few hit
   tests for its side, never the page's elements (root AGENTS.md, "Responsiveness"). The
   target a finger held wears `data-lf-touch-held` while its preview stands, so its
   surface can keep it where the finger held it (margin-layout.js, `HELD`).

   Decisions: a pointer's dwell, 500 ms, is the platforms' own tooltip delay (Windows'
   initial delay, a little under Radix's 700 ms and the 650 ms Wikipedia's link previews
   wait), so a pointer passing over a control or resting on the words the user reads
   shows nothing. The user asked for a longer wait than 200 ms, which showed a preview
   wherever the pointer paused on its way, each a control's name the user could already
   see beside a key they hadn't reached for. Each target waits its own dwell, the next
   along a row included, as the user asked: showing the next at once after one had
   shown, as the platforms' tooltips do, named every control in a thread card's header
   the pointer crossed on its way to the one it wanted. A widget's own drawing waits
   `SETTLE`, 80 ms of rest counted from the pointer's last move, as a hover-intent menu
   counts it, since the user asked that what is part of an element, as the dial's sheets
   are, answer the pointer at once. Counted from the pointer's arrival, as `DWELL` is, it
   hung the dial's sheets under a pointer still crossing one of its depths. What stands
   around the widget is read after the same rest, as the search outward from any target
   reads it, unless the widget's `lfPreview` says `false` there, as the dial's does
   between its depths: a second wait for it, to the end of `DWELL`, kept a deadline of
   its own and read the widget again where its reading had nowhere to stand, and ending
   every route's search at the widget took an enclosing element's words from focus inside
   it. The widget declares it on its tag, which this module reads without running the
   widget.
   Leaving for nothing keeps the preview `LINGER`, 200 ms, long enough to cross onto it.
   A finger's is the platform's long press, since a press let go sooner is a tap, which
   presses: Android's, as the user set it, and 500 ms where WebKit says nothing, UIKit's
   default for a long press. A preview that lets the pointer through, as one standing
   over what it covers, stays while the pointer is over it (`onPreview`), so a chart's
   point's words past the chart's edge and a covering control's words can both be read.
   Rejected: a finger reading after the pointer's 200 ms, its release pressing the target
   it ended on and putting the preview away, since a finger then can't read without
   acting short of sliding off before letting go, which on touch often scrolls instead:
   one that holds a link to read where it goes follows it as it lets go, and one that
   holds a thread's words opens the thread; a preview that takes no pointer, so a covered
   neighbour takes the pointer through it but the pointer can't stay on the preview to
   read it; Escape putting a preview away and taking its own step too, which closes the
   thread card the user is reading, since the preview covers its first line; a preview
   that lets the pointer through going as the pointer leaves its target for it, though
   the pointer is on its words and on no other target there; a walk's or an arrow key's
   landing previewing too, unless it lands in a surface that opened since the user's last
   input, which a record of each layer's opening input tells apart, so the `m` walk
   previews the margin entry it lands on, a thread the user is about to read, over the
   words beside it; `interestfor`, which gives a control the same three routes natively
   but ships only in Chromium; reading each target's declaration as the pointer arrives,
   to show at once one its widget draws, which ran every widget's `lfPreview` for a
   pointer only passing over and replaced the reading a chart's focus held, so the
   pointer crossing a focused chart took its ring away; and the dial drawing its sheets
   from the pointer's own events, beside this module's preview, which left a second way
   to open and close them that Escape and a key typed into a field during the dwell
   didn't reach, and showed them to a pointer only crossing. */
import { Atom, Equal } from "/vendor/effect-ui.js";
import { mountChrome, type ChromeView } from "../readings/effect-root.js";
import { PreviewFace, whole } from "./preview-face.js";
import type { Fit, PreviewFaceProps } from "./preview-face.js";
import {
  candidate,
  previewDrawer,
  PROXY,
  readFrom,
  tooltipped,
} from "./preview-reading.js";
import type { Reading, Target } from "./preview-reading.js";
import {
  anchorOf,
  anchorVisible,
  clearBox,
  heldFit,
  hitAt,
  placePreview,
  withinBox,
} from "./preview-placement.js";
import type { Placed } from "./preview-placement.js";
import {
  carryChromeStyles,
  closeNativeLayer,
  nativeLayers,
  nativeModalAdmits,
  showNativeLayer,
} from "../dom/layer-stack.js";
import { focused, onCurrentLocation } from "../dom/focus.js";
import { createStateAtom, readAtom } from "../base/state-atom.js";
import { documentRuntime } from "../base/effect-runtime.js";
import { onDocumentKeyboardFocus } from "../dom/focus-targets.js";
import { userCaret } from "../dom/native-selection.js";
import { pageScope } from "../dom/keyboard/register.js";
import { notice } from "../transport/notifications.js";
import { offlineInteractive } from "../state/context.js";
import {
  watchPresentation,
  whenApplicationPresented,
} from "../state/semantic-state.js";
import { plainPress } from "../lib/keys.js";
import { isElement, isNativeLayer, renderedUnder, under } from "../lib/shadow-tree.js";
import { PREVIEW, PREVIEW_ENDED } from "../lib/widget-events.js";
import { keeps } from "../lib/keeps.js";
import { RUNTIME_PAINT_ATTRIBUTE } from "../base/page-paint.js";
import { cancelRender, nextRender, sizeObserver } from "../lib/frame-pass.js";
import { paintCloseRequests } from "../dom/keyboard/close-requests.js";
import { atClock, clockNow } from "../state/presence.js";
import { watchOwner } from "../dom/arrivals.js";
import { aimableAt } from "../dom/widget-elements.js";
import { MODIFIER_KEYS } from "../dom/control-selectors.js";
import { seenRect, visualViewport } from "../dom/geometry.js";
import { holds } from "../lib/rect.js";

import type { Box } from "../base/box.js";
import type { Route, Read } from "../base/preview-declaration.js";

export { labelText } from "./preview-reading.js";

type SurfaceAttachment = {
  element: HTMLElement;
  popover: string | null;
  unwatch: () => void;
};
type PendingDecide = {
  id: number;
  reread: boolean;
};
type Shown = {
  from: Target;
  target: Target;
  holder: Element;
  route: Route;
  read: Read | null;
  at: { x: number; y: number } | undefined;
  line?: number;
  within?: Box | null;
  away: boolean;
  reading: Reading;
  clock: number;
  stop: () => void;
  placed: Placed | null;
  decide: PendingDecide | null;
  surface: SurfaceAttachment | null;
  described: {
    el: Element;
    attribute: string | null;
    elements: readonly Element[] | null;
  } | null;
};
type DwellingPointer = {
  kind: "dwelling";
  target: Target;
  read: Read | null;
  at: { x: number; y: number } | undefined;
  settles: boolean;
  timer: ReturnType<typeof setTimeout>;
};
type LingeringPointer = {
  kind: "lingering";
  from: Target;
  timer: ReturnType<typeof setTimeout>;
};
type PointerState =
  | { kind: "idle" }
  | DwellingPointer
  | {
      kind: "pointing";
      target: Target;
      rested: boolean;
    }
  | LingeringPointer
  | {
      kind: "riding";
      record: Shown;
    };
type HoldBase = {
  pointerId: number;
  node: Node | null;
  parent: Element | null;
  element: Element | null;
  range: Range | null;
  says: Read | null;
  at: { x: number; y: number };
};
type PendingHold = HoldBase & {
  phase: "pending";
  timer: ReturnType<typeof setTimeout> | undefined;
};
type ArmedHold = HoldBase & {
  phase: "armed";
  read: boolean;
};
type Hold = PendingHold | ArmedHold;

const DWELL = 500;
const SETTLE = 80;
const LINGER = 200;
const HOLD = 500;
// Whether the engine says nothing as a touch press grows long: WebKit, which alone
// exposes `GestureEvent`, desktop Safari's included, where no touch reaches a hold.
const holdsUntold = () => "GestureEvent" in window;
// The timers above, for a reader outside the page that runs the page's clock past one
// (check-api.js).
export const PREVIEW_TIMERS = Object.freeze({ DWELL, SETTLE, LINGER, HOLD });

// The one element every preview draws in.
const tip = document.createElement("div");
tip.className = "lf-ui lf-preview";
tip.id = "lf-preview";
tip.setAttribute("popover", "hint");
tip.setAttribute("role", "tooltip");
// What it shows, the face (`PreviewFace`), which fades in inside the box the browser
// places: an anchored box that fades is placed again in every frame of the fade, as
// Chromium 156 lays out the page's root for it, a cost that grows with the page. Its
// root, the face's own box, is the one the face's last mount drew (`mountFace`).
let body: HTMLElement = tip;
// The chrome's own box the preview stands in, wherever it stands, a modal dialog of the
// page's included, so the chrome's sheet dresses it and the margin's observer hears none
// of its writes (pin-seating.js, `SURFACES`). It takes no box of its own in the
// dialog's layout. Its mark is a sibling the preview moves around (`open`).
const stage = document.createElement("div");
stage.className = "lf-chrome";
stage.style.display = "contents";
const mark = document.createElement("span");
mark.hidden = true;
stage.append(mark, tip);
// The chrome the preview stands in when no modal dialog does.
let home: Element | null = null;

// The face's view, which stands for the page's life (`mountPreviews`), and what it
// draws now, which the owner gives it as each reading shows and as each fit holds it to
// its room. It draws on Effect UI's flush, a microtask later and before the next frame,
// so what reads the drawn face waits on that draw (`faceDrawn`).
let face: ChromeView | null = null;
let faceProps: Atom.Writable<PreviewFaceProps> | null = null;
// The face's latest draw, which resolves once it has committed.
let faceDrawn: Promise<void> = Promise.resolve();
let held: Fit = whole(null);
// The reading the face was last given.
let drawn: Reading | null = null;
function drawFace(reading: Reading, holding: Fit) {
  held = holding;
  if (failed && failed.reading === reading) return;
  // Works around Effect: `Equal.equals` walks a DOM node through all its getters.
  // Each reading and fit compares as itself, since comparing them by value would walk
  // the elements a reading holds. Removed by upgrading to Effect 4.2.1
  // (Effect-TS/effect#11445).
  const props = {
    reading: Equal.byReferenceUnsafe(reading),
    fit: Equal.byReferenceUnsafe(holding),
  };
  drawn = reading;
  if (failed) mountFace(props);
  else if (face && faceProps) {
    documentRuntime.registry.set(faceProps, props);
    faceDrawn = face.committed();
  }
}
// A face that fails to draw, as one a package's word breaks, is reported and puts its
// preview away, unless another reading has taken that preview's place since, and the
// next reading mounts a face of its own, so one faulty declaration takes no later
// preview with it. The reading that failed stands nowhere and isn't drawn again
// (`standDrawn`). The failed face ends in the hint, unseen.
let failed: { reading: Reading | null } | null = null;
function mountFace(props: PreviewFaceProps) {
  face?.close();
  failed = null;
  faceProps = Atom.make(props);
  face = mountChrome(PreviewFace, tip, faceProps, {
    onFailure: () => {
      const failedReading = drawn;
      failed = { reading: failedReading };
      const record = shown;
      if (record?.reading === failedReading)
        queueMicrotask(() => {
          if (shown === record && record.reading === failedReading) hide();
        });
    },
  });
  faceDrawn = Promise.resolve();
  body = tip.querySelector<HTMLElement>(":scope > .lf-preview-face") ?? tip;
}

let shown: Shown | null = null;
// Whether a preview stands for Escape to put away, its first step (the `preview` scope).
// The page holds a close watcher while Escape has a step to take, read in the repaint
// frame (dom/keyboard/close-requests.js), and a preview comes and goes between frames, so
// each change of the step reads it again at once (`stepMoved`): a watcher left from a
// preview put away took the next Escape, or the next back gesture, and did nothing, so
// inside an open popover the press after the preview's closed nothing, even a frame
// later.
// The scope reads where that step stands through `get`: the surface the preview shows
// in, or its tip, or null where none stands (`escapeStep`).
const standsForEscape = () => Boolean(shown && !shown.away);
const escapeStep = createStateAtom<Element | null>(null);
function stepMoved() {
  const stood = escapeStep.peek() !== null;
  escapeStep.set(standsForEscape() ? (shown?.reading.surface ?? tip) : null);
  if (standsForEscape() !== stood) paintCloseRequests();
}
type Ranged = {
  range: Range;
  read: Read | null;
  at: { x: number; y: number } | undefined;
};

// What a hovering pointer rests on, in two layers, each kept until whoever said it says
// otherwise: the element `pointerover` found that previews itself (`over`), and the
// range a range's owner says it rests on, with what pointing at it reads and where the
// pointer was (`ranged`, `pointRange`). Which of them the pointer reads is the one rule
// every route that reads a point follows (`readingAt`), so the pointer leaving a link
// for the passage's words around it is on the passage again with nothing told anew.
let over: Element | null = null;
let ranged: Ranged | null = null;
// The hovering pointer's phase: idle, dwelling on a target, pointing at a target
// (rested once its dwell ends or an immediate sibling swap shows), lingering after
// leaving a pointer preview, or riding a pointer preview. Each transition releases
// the previous phase's timer in one place.
let pointer: PointerState = { kind: "idle" };
function setPointer(next: PointerState) {
  if (pointer.kind === "dwelling" || pointer.kind === "lingering")
    clearTimeout(pointer.timer);
  pointer = next;
}
function pointerTarget(): Target | null {
  if (pointer.kind === "dwelling" || pointer.kind === "pointing") return pointer.target;
  if (pointer.kind === "riding") return pointer.record.from;
  return null;
}
function pointerRested(): Target | null {
  if (pointer.kind === "pointing" && pointer.rested) return pointer.target;
  if (pointer.kind === "riding") return pointer.record.from;
  return null;
}
function stopDwell() {
  if (pointer.kind !== "dwelling") return;
  setPointer({
    kind: "pointing",
    target: pointer.target,
    rested: false,
  });
}
// The target whose preview a press, a key or Escape put away, quiet until the user aims
// again: the pointer reaches a target, focus arrives or a keyboard walk lands, or a
// finger holds. What a widget declares again, as it redraws with the same reading,
// is no aim of the user's.
let quiet: Target | null = null;
let hold: Hold | null = null;
// A reading whose subject the user can't see, as a point scrolled out of a box, a
// control under a header stuck over its box, or a target out of view as it was aimed
// at, ends where a pointer or a finger read it: the gesture that aimed is over once its
// subject has gone. Focus's is suspended instead, since focus stays and has an end of
// its own: it stays the page's reading (`shown`), its preview closed (`away`), until
// its subject shows again or focus moves on, which is then the first its element hears
// of it (`PREVIEW_ENDED`), so a chart keeps its ring on a focused point scrolled away.
// It keeps its watch on the element it stands by (`follow`), so a scroll of a box
// holding that element, a resize or a new presentation decides it again (`decide`),
// and the platform says when its element comes into view by a layout that moves it
// there (`coming`), as when it had no box.
const coming = new IntersectionObserver((entries) => {
  if (shown?.away && entries.some((entry) => entry.isIntersecting)) decide(false);
});
let awaited: Element | null = null;
function awaitView(el: Element | null) {
  if (el === awaited) return;
  if (awaited) coming.unobserve(awaited);
  awaited = el;
  if (el) coming.observe(el);
}
// Open an authored `[popover]` surface as a hint popover so it stays out of the layer
// stack and closes no open auto popover, restoring its authored `popover` attribute on
// close.
function openSurface(record: Shown, surface: HTMLElement, source: HTMLElement) {
  if (!surface.isConnected || !nativeModalAdmits(surface)) return false;
  if (record.surface?.element === surface && isNativeLayer(surface)) return true;
  if (!record.surface) {
    const popover = surface.getAttribute("popover");
    keeps(surface, "popover", "hint");
    const onToggle = (event: Event) => {
      if (
        (event as ToggleEvent).newState === "closed" &&
        shown?.reading.surface === surface &&
        !shown.away
      )
        hide();
    };
    surface.addEventListener("toggle", onToggle);
    record.surface = {
      element: surface,
      popover,
      unwatch: () => surface.removeEventListener("toggle", onToggle),
    };
  }
  if (!isNativeLayer(surface)) showNativeLayer(surface, { source });
  return isNativeLayer(surface);
}
function closeSurface(record: Shown) {
  const attached = record.surface;
  if (!attached) return;
  record.surface = null;
  attached.unwatch();
  if (isNativeLayer(attached.element)) closeNativeLayer(attached.element);
  keeps(attached.element, "popover", attached.popover);
}
function restoreDescribed(described: NonNullable<Shown["described"]>) {
  // What it was described by before, an attribute's ids, elements set or nothing.
  if (described.attribute === null) described.el.ariaDescribedByElements = null;
  else if (described.attribute === "")
    described.el.ariaDescribedByElements = described.elements;
  else described.el.setAttribute("aria-describedby", described.attribute);
}

// End `record`'s reading, or suspend focus's, and say it stands nowhere.
function away(record: Shown) {
  if (record.route !== "focus") {
    hide();
    return false;
  }
  record.away = true;
  if (record.reading.surface) closeSurface(record);
  else closeNativeLayer(tip);
  anchored = null;
  awaitView(record.holder);
  stepMoved();
  return false;
}
// Whether the release just heard ended a hold that read, whose touch's end it cancels.
let spent = false;
// Where the pointer last stood, which tells a target the user moved onto from one
// that arrived under a still pointer.
let rest = { x: NaN, y: NaN };
// The pointer standing where `event` says, and whether it moved there. A mouse's or a
// pen's move starts again a wait for its rest (`settles`), once whichever of
// `pointerover` and `pointermove` hears the move first.
function moveTo(event: PointerEvent) {
  const moved = event.clientX !== rest.x || event.clientY !== rest.y;
  rest = { x: event.clientX, y: event.clientY };
  if (
    moved &&
    pointer.kind === "dwelling" &&
    pointer.settles &&
    event.pointerType !== "touch"
  )
    dwellOn(pointer.target, pointer.read, pointer.at, true);
  return moved;
}
// Whether the pointer the user last moved or pressed is a finger, which reads a range
// only while it holds a press (`pointRange`).
let finger = false;
// The innermost node under a mouse pointer, which says whether a changed preview is the
// pointer's to read.
let beneath: Node | null = null;

// Show what `from` previews on `route`, and say whether one shows, as far as can be told
// before the face draws it. It reads first, and only a new reading replaces the standing
// preview: an aim at what says nothing there, as empty space inside a chart, leaves it
// standing, as plain text does, and a preview shown `again` for what it stands for goes
// once that says nothing. Shown `again`, it draws what its target says now where it
// stands, with no fade, as a new `aim` inside it where that is what changed; so does the
// same route's next reading where it stands by the element the standing one stands by
// (`standsBy`). A focus reading whose subject can't be seen is suspended (`away`) and
// shows nothing yet, and any other ends, at once or, where no side has room for it,
// once the face has drawn it (`standDrawn`). A hold that shows a reading has read,
// whichever way the reading came, so its release presses nothing.
function show(
  from: Target,
  route: Route,
  read: Read | null = null,
  at?: { x: number; y: number },
  again: boolean = false,
  aim: boolean = false,
) {
  if (!again && shown?.from === from && shown.route === route) return !shown.away;
  const found = readFrom(from, route, read, tip, shown?.reading.surface);
  // The same route's next reading that stands by the element the standing one stands
  // by takes its place there (`standsBy`).
  const by = !again && found ? standsBy(found) : null;
  const standing =
    (again && shown?.from === from) ||
    (by && shown && !shown.away && shown.route === route && standsBy(shown) === by)
      ? shown
      : null;
  if (!found) {
    if (standing) hide();
    return false;
  }
  // Ending the standing record's watch can run its disconnect, which hides whatever
  // `shown` names, so the record stops being the one shown first.
  // The first preview a pointer or a finger reads fades in; one that follows another
  // on its route, as a finger slides onto the next control, is there at once, as
  // focus's always is (chrome.css, `data-lf-fade`).
  const fades = route !== "focus" && !(shown && !shown.away && shown.route === route);
  const { target, holder, reading } = found;
  const sameSurface =
    Boolean(reading.surface) && standing?.reading.surface === reading.surface;
  const keptPlaced =
    standing && !standing.reading.surface && !reading.surface ? standing.placed : null;
  if (standing) {
    shown = null;
    cancelDecide(standing);
    standing.stop();
    if (!sameSurface) {
      if (standing.surface) closeSurface(standing);
      else if (reading.surface) {
        closeNativeLayer(tip);
        anchored = null;
      }
    }
    if (standing.target !== found.target) ended(standing);
  } else hide();
  const record: Shown = {
    from,
    target,
    holder,
    route,
    read,
    at,
    away: false,
    reading,
    clock: clockNow(),
    stop: () => {},
    placed: keptPlaced,
    decide: null,
    surface: sameSurface && standing ? standing.surface : null,
    described: null,
  };
  if (standing && pointer.kind === "riding" && pointer.record === standing) {
    if (standing.reading.surface === reading.surface)
      pointer = { kind: "riding", record };
    else setPointer({ kind: "idle" });
  }
  if (!reading.surface) {
    keeps(tip, "data-lf-fade", fades ? "" : null);
    drawFace(reading, heldFit(reading, held));
  }
  record.within = withinBox(record.holder, record.reading.at);
  // A target or its surface leaving the page takes its preview along.
  const stopHolder = watchOwner(holder, {
    disconnect: () => shown === record && hide(),
  });
  const stopSurface =
    reading.surface && !renderedUnder(reading.surface, holder)
      ? watchOwner(reading.surface, { disconnect: () => shown === record && hide() })
      : null;
  record.stop = () => {
    stopHolder();
    stopSurface?.();
  };
  shown = record;
  if (!reading.surface) {
    keeps(tip, "data-lf-route", route);
    keeps(
      tip,
      "data-lf-face",
      previewDrawer(target) ? "unseen" : reading.excerpt ? "excerpt" : null,
    );
    keeps(tip, "data-lf-list", reading.list ? "" : null);
  }
  // A hold whose place the next reading takes leaves its holder as `hide` would.
  if (
    standing?.route === "hold" &&
    standing.holder !== holder &&
    !(standing.target instanceof Range)
  )
    standing.holder.removeAttribute(RUNTIME_PAINT_ATTRIBUTE.touchHeld);
  if (route === "hold" && !(target instanceof Range))
    keeps(holder, RUNTIME_PAINT_ATTRIBUTE.touchHeld, "");
  if (standing && standing.reading.surface === reading.surface)
    record.described = standing.described;
  else {
    if (standing?.described) restoreDescribed(standing.described);
    // A screen reader hears a preview of what focus is on (`readsFocus`) as what focus
    // is on describes, unless it says only what the control's own name and keys already
    // do, or focus is on a proxy, whose own markup describes what it stands for.
    const on = focused(readAtom);
    const byEl = reading.surface ?? tip;
    if (
      on &&
      readsFocus(record) &&
      !reading.restates &&
      !on.matches(PROXY) &&
      !on.ariaDescribedByElements?.includes(byEl)
    ) {
      record.described = {
        el: on,
        attribute: on.getAttribute("aria-describedby"),
        elements: on.ariaDescribedByElements,
      };
      on.ariaDescribedByElements = [...(on.ariaDescribedByElements ?? []), byEl];
    }
  }
  // Described first, so a reading that stands nowhere and ends puts that back too. One
  // whose subject can't be seen stands nowhere at once, since that reads no face.
  if (!seenAnchor(record, reading)) return away(record);
  if (reading.surface) {
    if (!stand(record, reading, Boolean(standing), aim)) return false;
    if (route === "hold" && hold?.phase === "armed") hold.read = true;
  } else standDrawn(record, Boolean(standing), aim);
  return true;
}
// Stand `record` once the face has drawn its reading, which `stand` measures, unless
// another reading has taken its place meanwhile or the face failed to draw it. A hold
// whose reading stands has read.
function standDrawn(record: Shown, standing: boolean, aim: boolean = false) {
  const { reading } = record;
  void faceDrawn.then(() => {
    if (shown !== record || record.reading !== reading || failed?.reading === reading)
      return;
    if (
      stand(record, reading, standing, aim) &&
      record.route === "hold" &&
      hold?.phase === "armed"
    )
      hold.read = true;
  });
}
// The element a reading of an element stands by: the one it declares (`at`), or the
// element that declares it, also where it declares a box inside itself. Readings that
// stand by one element are one preview to the eye, as each of a widget's controls
// standing its preview by the widget, or one element's next reading, so the next takes
// the standing one's place with no fade. A range's stands by its own line.
const standsBy = ({
  target,
  holder,
  reading,
}: {
  target: Target;
  holder: Element;
  reading: Reading;
}) => (target instanceof Range ? null : isElement(reading.at) ? reading.at : holder);

// What the preview stands by where the user can see it, else null, followed as the page
// moves either way (`follow`).
function seenAnchor(record: Shown, reading: Reading) {
  const anchor = anchorOf(record, reading);
  if (!anchor) {
    follow(null);
    return null;
  }
  follow(anchor.source);
  return anchorVisible(record, reading, anchor) ? anchor : null;
}

// The source the preview was last shown with, where it stood then, what it said, and
// which side of its stage's mark it stands on. Held weakly, since it outlives the
// preview and a revision may remove it.
let anchored: WeakRef<Element> | null = null;
let seated: Element | null = null;
let said = "";
let beforeMark = false;
// Stand the stage in the topmost modal dialog while one stands, else in the chrome, and
// say whether it moved.
function seat() {
  const modal = nativeLayers().findLast((layer) => layer.kind === "modal")?.root;
  const into = modal ?? home;
  if (!into || into === seated) return false;
  if (modal) carryChromeStyles(modal);
  into.append(stage);
  seated = into;
  beforeMark = false;
  return true;
}
// Show the preview by `source`. Firefox 157 stands a popover hidden and shown again by a
// new source in one task by the source it was last shown with, while nothing about the
// popover itself changed since, as its words (notes/browser-support.md). Any insertion
// lays it out again, so a new source that comes with the same words moves it to the
// other side of its mark, a change the page's watch of its writes reads as one.
function open(source: HTMLElement, standing: boolean, moved: boolean) {
  const last = anchored?.deref();
  // A reading that took a standing one's place before the face drew that one finds the
  // preview not yet open.
  if (standing && source === last && !moved && isNativeLayer(tip)) return;
  if (standing) closeNativeLayer(tip);
  if (!moved && source !== last && tip.textContent === said) {
    beforeMark = !beforeMark;
    if (beforeMark) mark.before(tip);
    else mark.after(tip);
  }
  anchored = new WeakRef(source);
  said = tip.textContent;
  showNativeLayer(tip, { source });
}

// The element the standing preview stands by, whose resizing reads it again, words and
// place (`refresh`), as the window's resizing does, since what a target previews may
// follow the width it is given. Its first reading, as observing it starts, is the size
// it was placed at, so it moves nothing. A scroll of a box holding it decides its place
// again, heard at the document and at each shadow root around it, since a scroll inside
// a shadow tree is heard no further than its root.
let followed: Element | null = null;
let followedSize: { width: number; height: number } | null = null;
let followedRoots: ShadowRoot[] = [];
const following = sizeObserver(
  (entries) => {
    const entry = entries.at(-1);
    if (!entry || entry.target !== followed) return;
    const { width, height } = entry.target.getBoundingClientRect();
    const was = followedSize;
    followedSize = { width, height };
    if (shown && was && (was.width !== width || was.height !== height)) decide(true);
  },
  // A preview comes and goes for as long as the page plays.
  { counted: false },
);
function follow(source: Element | null) {
  if (source === followed) return;
  if (followed) following.unobserve(followed);
  for (const root of followedRoots) root.removeEventListener("scroll", scrolled, true);
  followed = source;
  followedSize = null;
  followedRoots = [];
  if (!source) return;
  following.observe(source);
  for (
    let root = source.getRootNode();
    root instanceof ShadowRoot;
    root = root.host.getRootNode()
  ) {
    root.addEventListener("scroll", scrolled, { capture: true, passive: true });
    followedRoots.push(root);
  }
}
function scrolled(event: Event) {
  const box = event.target;
  if (
    followed &&
    (box === document || (isElement(box) && renderedUnder(followed, box)))
  )
    decide(false);
}
// Decide the standing preview again in the next frame, once however many of its grounds
// changed in this one: its words and place (`refresh`) where what it says may have
// changed with them, as a presentation's or a resize's, of the window or of what it
// stands by, and else its place alone, as a scroll's or the visible viewport's.
function cancelDecide(record: Shown) {
  if (!record.decide) return;
  cancelRender(record.decide.id);
  record.decide = null;
}
function decide(reread: boolean) {
  const record = shown;
  if (!record) return;
  if (record.decide) {
    record.decide.reread ||= reread;
    return;
  }
  // The request stands until the decision has run, so what the decision itself sets
  // going, as a presentation or a resize it causes, asks for none of its own.
  const pending: PendingDecide = {
    reread,
    id: nextRender(() => {
      if (shown !== record || record.decide !== pending) return;
      const read = pending.reread;
      try {
        if (read) refresh();
        else stand(record, record.reading, true);
      } finally {
        if (record.decide === pending) record.decide = null;
      }
    }),
  };
  record.decide = pending;
}

// Stand the preview by its anchor, and say whether it stands: the one decision of where
// it stands (`placePreview`), made again for the target it already stands for
// (`standing`), which tries the place it stands at now first, or its side by the new box
// for a new `aim` inside it, and afresh for a new target. Where it can stand nowhere, its
// reading ends, or, focus's, is suspended (`away`) until a decision finds it a place.
function stand(
  record: Shown,
  reading: Reading,
  standing: boolean,
  aim: boolean = false,
) {
  if (reading.surface) {
    const anchor = seenAnchor(record, reading);
    if (!anchor) return away(record);
    if (!openSurface(record, reading.surface, anchor.source)) {
      hide();
      return false;
    }
    record.away = false;
    awaitView(null);
    stepMoved();
    return true;
  }
  const moved = seat();
  const anchor = seenAnchor(record, reading);
  if (!anchor) return away(record);
  const clear = clearBox(anchor, record.target, record.route);
  const rtl = getComputedStyle(record.holder).direction === "rtl";
  keeps(tip, "dir", rtl ? "rtl" : "ltr");
  open(anchor.source, standing, moved);
  const result = placePreview({
    tip,
    body,
    anchor,
    clear,
    target: record.target,
    holder: record.holder,
    route: record.route,
    reading,
    rtl,
    standing,
    aim,
    placed: record.placed,
  });
  followedSize = result.sourceSize;
  if (!result.stood) return away(record);
  record.placed = result.placed;
  drawFace(reading, result.fit);
  record.away = false;
  awaitView(null);
  stepMoved();
  return true;
}

function hide() {
  if (!shown) return;
  const record = shown;
  shown = null;
  cancelDecide(record);
  if (
    (pointer.kind === "riding" && pointer.record === record) ||
    pointer.kind === "lingering"
  )
    setPointer({ kind: "idle" });
  record.stop();
  if (record.described) restoreDescribed(record.described);
  if (record.route === "hold" && !(record.target instanceof Range))
    record.holder.removeAttribute(RUNTIME_PAINT_ATTRIBUTE.touchHeld);
  follow(null);
  awaitView(null);
  // Its words stay in the closed popover, so the next preview that says the same
  // writes nothing.
  if (record.surface) closeSurface(record);
  else closeNativeLayer(tip);
  stepMoved();
  ended(record);
}
// The element whose preview `record` read hears that it ended (`PREVIEW_ENDED`), with
// what it declared for that reading, as a chart that drew a mark for the point it read
// takes the mark off. A range's owner knows its own.
function ended(record: Shown) {
  if (isElement(record.target))
    record.target.dispatchEvent(
      new CustomEvent(PREVIEW_ENDED, { detail: { declared: record.reading.declared } }),
    );
}

// The pointer's target changed: start its dwell, so a pointer crossing a row of
// controls on its way names none of them. It shows at once where it aims again inside
// the target it rested on (`again`), or comes to a target inside the element the
// standing preview declares it stands by (`at`), as from one of the dial's depths to the
// next, each standing its preview by the dial, which moves one preview along under the
// pointer. A pointer that leaves its target for
// nothing, as on its way onto the preview, puts the preview away only after `LINGER`,
// which its reaching the preview or the target cancels; one that reaches another
// target puts it away then.
function point(
  target: Target | null,
  read: Read | null = null,
  at?: { x: number; y: number },
  again: boolean = false,
) {
  if (pointer.kind === "riding" && sameTarget(target, pointer.record.from)) {
    setPointer({
      kind: "pointing",
      target: pointer.record.from,
      rested: true,
    });
    return;
  }
  if (sameTarget(target, pointerTarget())) return;
  // The pointer reaching another target, or leaving one, is an aim of its own.
  quiet = null;
  // The preview the pointer leaves, which a focus preview never is.
  const left =
    shown && shown.route !== "focus" && !sameTarget(shown.from, target) ? shown : null;
  if (left?.route === "pointer" && !target) {
    // By its target, not its record, since a redraw meanwhile (`changed`, `refresh`)
    // draws a new record for the same target.
    const next: LingeringPointer = {
      kind: "lingering",
      from: left.from,
      timer: setTimeout(() => {
        if (pointer !== next) return;
        setPointer({ kind: "idle" });
        if (shown?.route === "pointer" && sameTarget(shown.from, next.from)) hide();
      }, LINGER),
    };
    setPointer(next);
    return;
  }
  if (!target) {
    setPointer({ kind: "idle" });
    if (left) hide();
    return;
  }
  // Back on the target whose preview stands, as from a link onto the words around it.
  if (shown?.route === "pointer" && sameTarget(shown.from, target)) {
    setPointer({ kind: "pointing", target: shown.from, rested: true });
    if (read && read !== shown.read) {
      shown.read = read;
      refresh();
    }
    return;
  }
  // The next reading replaces the standing one at once, which reads it before the last
  // ends; one that says nothing leaves none.
  const by = left?.route === "pointer" && left.reading.at;
  if (again || (isElement(by) && isElement(target) && renderedUnder(target, by))) {
    setPointer({ kind: "pointing", target, rested: true });
    if (!show(target, "pointer", read, at) && shown === left) hide();
  } else {
    if (left) hide();
    dwellOn(target, read, at, previewDrawer(target) !== null);
  }
}
// Wait for the pointer on `target`, then show what it previews: `DWELL` from the
// pointer's arrival, or, inside a widget that draws its previews itself, `SETTLE` from
// the pointer's last move (`settles`, a wait each move starts again, `moveTo`).
function dwellOn(
  target: Target,
  read: Read | null,
  at: { x: number; y: number } | undefined,
  settles: boolean,
) {
  const next: DwellingPointer = {
    kind: "dwelling",
    target,
    read,
    at,
    settles,
    timer: setTimeout(
      () => {
        if (pointer !== next) return;
        setPointer({
          kind: "pointing",
          target: next.target,
          rested: true,
        });
        show(next.target, "pointer", next.read, next.at);
      },
      settles ? SETTLE : DWELL,
    ),
  };
  setPointer(next);
}

// Whether the pointer is on the pointer's preview, the one answer for an element's
// preview and a range's alike, whoever asks, `pointerover`, a move or a range's owner
// saying the pointer left its range (`pointRange`): the node under the pointer is in the
// preview, or the preview lets the pointer through (`data-lf-covers`) and the pointer is
// over its box, off what it is about (`onSubject`), and over nothing there that takes
// the pointer (dom/widget-elements.js, `aimableAt`). What takes it is whatever the user
// aims at, whether or not it previews, inside the element the preview stands by or
// around it: a field, a titled link, a chart, whose drawing says what the pointer
// reads there, and a card a press opens around one; a scrolling or focusable box that
// takes nothing doesn't. On it, the pointer rides the preview, its target's still,
// until it leaves the box (WCAG 1.4.13, "Hoverable"): a pointer crossing from a chart's
// point or a passage's words to their preview, past the chart's edge or over unmarked
// words, keeps it, and one that reaches a field beneath it takes the field.
const inTip = () => holds(tip.getBoundingClientRect(), rest.x, rest.y);
/** @param node the innermost node under the pointer */
function onPreview(node: Node | null = beneath) {
  if (shown?.route !== "pointer") return false;
  const surface = shown.reading.surface;
  if (surface) return under(node, surface);
  if (under(node, tip)) return true;
  return (
    tip.hasAttribute("data-lf-covers") &&
    inTip() &&
    !onSubject(shown) &&
    !aimableAt(hitAt(tip, rest.x, rest.y))
  );
}
// Whether the pointer is on what a preview is about, by its own boxes rather than the
// element holding it: a range's lines, a declared point's box, or the element's.
function onSubject(record: Shown) {
  const boxes =
    record.target instanceof Range
      ? [...record.target.getClientRects()]
      : [anchorOf(record, record.reading)?.box];
  return boxes.some((box) => box && holds(box, rest.x, rest.y));
}
function ride() {
  if (!shown) return;
  setPointer({ kind: "riding", record: shown });
}

// Put the standing preview away for its target, until the user comes to another.
function quieten() {
  stopDwell();
  if (!shown) return;
  quiet = shown.from;
  hide();
}

const sameRange = (a: Range, b: Target | null) =>
  b instanceof Range &&
  a.startContainer === b.startContainer &&
  a.startOffset === b.startOffset &&
  a.endContainer === b.endContainer &&
  a.endOffset === b.endOffset;
const sameTarget = (a: Target | null, b: Target | null) =>
  a === b || (a instanceof Range && sameRange(a, b));

// The pointer's target, from what each layer says it rests on (`over`, `ranged`).
function aimed(): Target | null {
  return readingAt(beneath, over, ranged?.range ?? null);
}
// What a pointer or a held finger at `node` reads: the range a range's owner says is
// there, as a thread's words, only where nothing else at that point takes the pointer
// (dom/widget-elements.js, `aimableAt`), and otherwise the element that previews itself
// there, or nothing. So a link or a gloss holding a thread's words previews itself, a
// titled button shows only its title, and a thread's words in code or a draft preview
// nothing, their thread reached by its margin entry, `t` and its Threads row. Focus
// rests on an element and reads it, never a range.
const readingAt = (
  node: Node | null,
  element: Element | null,
  range: Range | null,
): Target | null => (range && !aimableAt(node) ? range : element);
const heldTarget = (held: Hold) => readingAt(held.node, held.element, held.range);
function aim() {
  const target = aimed();
  if (target instanceof Range) point(target, ranged?.read ?? null, ranged?.at);
  else point(target);
}

/** A range's owner says the pointer rests on one of its ranges, or on none of them: what
 * pointing at it reads, and where the pointer is, which picks the line it stands by. A
 * range with the same boundaries as the one pointed at is the same range, however many
 * times its owner makes it, and its latest read is the one a standing preview says. The
 * range stands until its owner says none (`ranged`): where something else under the
 * pointer takes it, as a link in a thread's passage, that is what pointing reads, as
 * for a finger, and the range is the target again once the pointer leaves it for the
 * range's words (`readingAt`). A pointer on the range's preview keeps the range, by
 * the one answer to whether it is on a preview (`onPreview`), as one on an element's
 * preview keeps the element (WCAG 1.4.13, "Hoverable"). A finger holding a press holds the range it rests on
 * (`holdRange`); one that only moved reads none. */
export function pointRange(
  range: Range | null,
  read?: Read,
  at?: { x: number; y: number },
) {
  if (hold) holdRange(hold, range, read, at);
  else if (finger) return;
  else if (!range) {
    if (!ranged || onPreview()) return;
    ranged = null;
    aim();
  } else if (ranged && sameRange(range, ranged.range)) {
    // The same range again may say other words: its declaration is the latest, and a
    // preview standing for it reads it now.
    ranged.read = read ?? null;
    const currentTarget = pointerTarget();
    if (!sameTarget(currentTarget, ranged.range)) aim();
    else {
      if (pointer.kind === "dwelling") pointer.read = ranged.read;
      if (shown && sameTarget(shown.from, currentTarget) && read) {
        shown.read = read;
        refresh();
      }
    }
  } else {
    ranged = { range, read: read ?? null, at };
    aim();
  }
}

// A finger's hold rests on a range or on none, beside the element it found, and reads
// whichever the pointer's rule takes (`readingAt`); once the hold is armed, it shows
// that. The same range again keeps its place and takes its owner's latest words.
function holdRange(
  held: Hold,
  range: Range | null,
  read: Read | undefined,
  at?: { x: number; y: number },
) {
  if (range ? sameRange(range, held.range) : !held.range) {
    if (range && read) held.says = read;
    return;
  }
  held.range = range;
  held.says = (range && read) || null;
  if (at) held.at = at;
  if (held.phase === "armed") showHeld(held);
}
// The hold's reading, shown where it says something, put away where it says nothing.
function showHeld(held: Hold) {
  const target = heldTarget(held);
  const says = target instanceof Range ? held.says : null;
  if (!target || !show(target, "hold", says, held.at)) hide();
}

// What `node` previews changed (`lf-preview`): a preview standing for it reads it
// again where it stands, with no dwell and no fade, or goes where it now says nothing;
// otherwise a finger holding it or one beside it reads it, and a pointer resting over
// it after the dwell, unless the user put its preview away. Focus on it opens none for
// a redraw. Where the user aimed at something new inside it (`aim`), as a chart's next
// point, the aim is a new target: whatever put the last preview away, the route reading
// the element shows it, focus the browser shows included; focus a press put there
// without showing it leaves the aim to the pointer, which shows it at once where it has
// already rested inside the element (`rested`), as on a dial's depth whose press put its
// preview away however long it was held, and after its dwell where it only just came.
// What changed is the element that supplied the reading, its owner, which may stand
// around what the route aims at, as a widget declares for the control in it that holds
// focus.
function changed(node: Element, aim: boolean) {
  const within = (at: Target | null | undefined) =>
    isElement(at) && renderedUnder(at, node);
  if (aim && within(quiet)) quiet = null;
  if (shown && (shown.target === node || shown.from === node)) {
    show(shown.from, shown.route, shown.read, shown.at, true, aim);
    return;
  }
  const on = focused(readAtom);
  if (hold?.phase === "armed") {
    const target = heldTarget(hold);
    if (isElement(target) && within(target)) show(target, "hold");
    else if (!target && hold.parent === node.parentElement) {
      hold.element = node;
      showHeld(hold);
    }
  } else if (aim && on && within(on) && on.matches(":focus-visible")) showFocus(on);
  else if (beneath && under(beneath, node) && !within(quiet)) {
    over = node;
    // A dwell counting for it reads it as it ends, so news meanwhile, however often,
    // keeps the deadline the pointer's rest set.
    if (!aim && pointer.kind === "dwelling" && pointer.target === node) return;
    const hadRested = aim && within(pointerRested());
    setPointer({ kind: "idle" });
    point(node, null, undefined, hadRested);
  }
}

// Where `K` reads: the element the caret stands in (`userCaret`), where that lies inside
// what focus is on and the user sees the caret's letter, else what focus is on; the
// body with no caret in it is nowhere. A caret scrolled out of sight is nowhere too, as
// a key lets go of focus scrolled out of sight (panel/page-keys/controller.js), though the
// element it stands in, as a long paragraph, still shows.
function here() {
  const on = focused(readAtom) ?? document.body;
  const caret = userCaret();
  const at = caret?.element;
  if (at && renderedUnder(at, on) && seenRect(caret.letter ?? at, new Map())) return at;
  return on === document.body ? null : on;
}
// Whether a keyboard reading is of what focus is on: its target is the focused element
// or one the focus is drawn inside, as Tab's and `K`'s at focus are, and as `K`'s at a
// caret in a focused message's words is. A reading at the caret of something inside
// what focus is on, as of an age in a focused row, isn't.
const readsFocus = (record: Shown) =>
  record.route === "focus" &&
  isElement(record.target) &&
  renderedUnder(focused(readAtom), record.target);

// Focus the user moved to `node` shows its preview once the task that moved it has
// done, which may be opening a popover the platform lets no other open inside, where
// the browser shows that focus, and not where they put this preview away.
const showFocus = (node: Element) =>
  queueMicrotask(() => {
    if (focused(readAtom) !== node || !node.matches(":focus-visible")) return;
    if (shown?.from !== node) show(node, "focus");
  });

// A new presentation of the document reads the standing preview again, as the place a
// link opens or a thread's turn changes under it: what it says now is drawn where it
// stands, with no fade, and words that came back the same leave it as it is. It is read
// at the moment it first showed (state/presence.js, `atClock`), so a presentation whose only
// change is the clock, as a later state read's, ages nothing it says. A preview whose
// target now says nothing goes.
function refresh() {
  const record = shown;
  if (!record) return;
  const found = atClock(record.clock, () =>
    readFrom(record.from, record.route, record.read, tip, record.reading.surface),
  );
  if (!found) return hide();
  if (
    found.target !== record.target ||
    found.reading.surface !== record.reading.surface
  )
    return void show(record.from, record.route, record.read, record.at, true);
  record.reading = found.reading;
  record.within = withinBox(record.holder, record.reading.at);
  if (found.reading.surface) {
    stand(record, found.reading, true);
    return;
  }
  drawFace(found.reading, heldFit(found.reading, held));
  standDrawn(record, true);
}

export function mountPreviews(chrome: HTMLElement) {
  home = chrome;
  chrome.append(stage);
  seated = chrome;
  // The face stands for the page's life, drawn empty until a preview shows.
  mountFace({ reading: null, fit: held });
  // Once for each pass that presents the page, a revision's included, after every region
  // it claimed has painted, and never for a pointer's move. A pass the same task opens
  // after it is waited for too, and only the latest wait reads, so a publication and the
  // presentation its task asks read once.
  let asked = 0;
  const presented = () => {
    const record = shown;
    if (!record) return;
    const ask = ++asked;
    void whenApplicationPresented().then(() => {
      if (ask === asked && shown === record) decide(true);
    });
  };
  watchPresentation(presented);
  window.addEventListener("resize", () => decide(true), { passive: true });
  document.addEventListener("scroll", scrolled, { capture: true, passive: true });
  for (const type of ["resize", "scroll"])
    visualViewport.addEventListener(type, () => decide(false), { passive: true });

  document.addEventListener(
    PREVIEW,
    (event) => {
      const [node] = event.composedPath();
      if (isElement(node)) changed(node, Boolean((event as CustomEvent).detail?.aim));
    },
    { capture: true },
  );
  // The platform hides a hint as another popover opens over it, or as a press lands
  // elsewhere, and the record goes with it; a suspended reading's own close keeps it.
  tip.addEventListener("toggle", (event) => {
    if (
      (event as ToggleEvent).newState === "closed" &&
      shown &&
      !shown.away &&
      !shown.reading.surface
    )
      hide();
  });
  // The pointer reaching a new node. The platform tells the document of a move between
  // two nodes of one shadow tree by no `pointerover` (the event, retargeted to the host
  // as both its target and its related target, stops at the shadow root), so a move
  // onto a node other than the one last heard of is that arrival too.
  const arrived = (event: PointerEvent) => {
    if (event.pointerType === "touch") return;
    const path = event.composedPath();
    beneath = isElement(path[0]) ? path[0] : null;
    const still = !moveTo(event);
    // Where the browser shows a title's tooltip, the pointer reads nothing more.
    over = tooltipped(path) ? null : candidate(path, tip, shown?.reading.surface);
    // The pointer on a preview keeps it, as on its target (WCAG 1.4.13, "Hoverable").
    if (onPreview()) return ride();
    // Something that arrives under a pointer the user hasn't moved takes it, but
    // shows nothing: the user pointed at what was there before. A pointer carrying a
    // press, as a drag does, is acting, not reading. A target that only redraws
    // under the pointer that came to it, as an entry's icon does, is still what the
    // user pointed at, so the dwell their move began goes on.
    if (still || event.buttons) {
      const target = aimed();
      const stays = sameTarget(target, pointerTarget());
      if (!stays) {
        setPointer(
          target ? { kind: "pointing", target, rested: false } : { kind: "idle" },
        );
      } else if (pointer.kind === "riding") {
        setPointer({
          kind: "pointing",
          target: pointer.record.from,
          rested: true,
        });
      } else if (event.buttons) {
        stopDwell();
      }
      if (shown?.route === "pointer" && !sameTarget(shown.from, pointerTarget()))
        hide();
    } else aim();
  };
  document.addEventListener("pointerover", arrived, { capture: true, passive: true });
  document.addEventListener(
    "pointermove",
    (event) => {
      if (event.composedPath()[0] !== beneath) arrived(event);
      moveTo(event);
      finger = event.pointerType === "touch";
      // On or off a preview that lets the pointer through is the pointer's place, so it
      // is judged at every move: a pointer sliding into the preview over the element it
      // was already on crosses no element's boundary. A pointer that has left its
      // target for nothing is the only one whose entry needs judging.
      if (pointer.kind === "riding") {
        const surface = pointer.record.reading.surface;
        if (surface ? !under(beneath, surface) : !inTip()) point(null);
      } else if (!pointerTarget() && !finger && onPreview()) ride();
    },
    { capture: true, passive: true },
  );
  document.addEventListener(
    "pointerout",
    (event) => {
      if (event.pointerType === "touch" || event.relatedTarget !== null) return;
      beneath = null;
      over = ranged = null;
      point(null);
    },
    { capture: true, passive: true },
  );
  // Focus arriving is a new reading, whatever put the target's last one away, and
  // focus leaving takes its preview along. It shows only where the user aimed it, as
  // whoever moved it says (dom/focus.js, `focusDestination`): a Tab, Shift+Tab or a
  // placement standing in for one (`step`).
  onCurrentLocation((node, cause) => {
    quiet = null;
    if (shown?.route === "focus" && shown.from !== node) hide();
    if (node && cause === "step") showFocus(node);
  });
  // Escape is the preview's own step while one shows, ahead of every other, which does
  // nothing else; any other key but a modifier alone puts a pointer's away, and a
  // keyboard reading of something that doesn't hold focus (`readsFocus`), as `K`'s at
  // the caret on an age, and goes on to its work. A
  // suspended focus reading shows nothing to put away, so Escape goes on to its work
  // and leaves the reading to come back with its subject. The step is rooted where the
  // preview shows, so inside a modal dialog, which makes every scope rooted outside it
  // inert, it stays the first step there too (dom/keyboard/dispatch.js, `stack`).
  pageScope("preview", {
    title: "A preview",
    escape: "inner",
    root: (get) => get(escapeStep.atom) ?? tip,
    at: (get) => get(escapeStep.atom) !== null,
    rows: [
      {
        id: "preview.dismiss",
        keys: ["Escape"],
        title: "put the preview away",
        touch: false,
        run: quieten,
      },
    ],
  });
  // A command's landing shows no preview, so the keyboard reads the one where it stands
  // on demand, as an editor's hover key does (Neovim's `K`, VS Code's Show Hover):
  // whatever put focus there, it reads as Tab's would, and again after Escape put it
  // away, since asking is aiming again; at the caret where it stands inside focus
  // (`here`). The scope is rooted at focus, so a modal dialog whose rows an arrow key
  // walks keeps it, and it has no title, so the reference lists it with the page's own
  // keys.
  pageScope("preview here", {
    root: (get) => focused(get),
    rows: [
      {
        id: "preview.show",
        keys: ["Shift+k"],
        title: "Preview here",
        touch: false,
        run: () => {
          const on = here();
          quiet = null;
          const none = () => void notice("Nothing here has a preview");
          if (!on || !show(on, "focus")) return none();
          // A reading no side has room for stands nowhere too, which is decided once the
          // face has drawn it.
          const record = shown;
          void faceDrawn.then(() => {
            if (record && shown === record && record.away) none();
          });
        },
      },
    ],
  });
  document.addEventListener(
    "keydown",
    (event) => {
      if (event.key === "Escape") {
        // Offline the register admits no page scope, this one's included, so the
        // preview takes the press whole itself, as its scope would, and a modal dialog
        // around it stays open.
        if (offlineInteractive && standsForEscape()) {
          event.preventDefault();
          quieten();
        }
      } else if (
        (!shown ||
          shown.route === "pointer" ||
          (shown.route === "focus" && !readsFocus(shown))) &&
        !MODIFIER_KEYS.includes(event.key)
      )
        quieten();
    },
    { capture: true },
  );
  document.addEventListener(
    "pointerdown",
    (event) => {
      endHold();
      spent = false;
      if (shown?.route === "hold") hide();
      finger = event.pointerType === "touch";
      if (!finger) return quieten();
      if (!event.isPrimary || !plainPress(event)) return;
      const found = candidate(event.composedPath(), tip, shown?.reading.surface);
      if (found?.matches(":disabled, [aria-disabled='true']")) return;
      const origin = event.composedPath()[0];
      if (found && isElement(origin) && origin.hasPointerCapture(event.pointerId))
        origin.releasePointerCapture(event.pointerId);
      // Where no element previews, the hold waits for a range's owner to say what the
      // finger rests on (`holdRange`), which it says as the press arrives.
      const held: PendingHold = {
        phase: "pending",
        pointerId: event.pointerId,
        node: origin instanceof Node ? origin : null,
        parent: found?.parentElement ?? null,
        element: found,
        range: null,
        says: null,
        at: { x: event.clientX, y: event.clientY },
        timer: holdsUntold() ? setTimeout(() => arm(held), HOLD) : undefined,
      };
      hold = held;
    },
    { capture: true },
  );
  document.addEventListener(
    "pointermove",
    (event) => {
      if (hold?.pointerId !== event.pointerId || heldTarget(hold) instanceof Range)
        return;
      const path = event.composedPath();
      const found = candidate(path, tip, shown?.reading.surface);
      const neighbour = found?.parentElement === hold.parent ? found : null;
      if (neighbour === hold.element) return;
      hold.element = neighbour;
      hold.node = path[0] instanceof Node ? path[0] : null;
      if (hold.phase === "armed") showHeld(hold);
    },
    { capture: true, passive: true },
  );
  document.addEventListener(
    "pointerup",
    (event) => {
      if (hold?.pointerId !== event.pointerId) return;
      spent = hold.phase === "armed" && hold.read;
      endHold();
    },
    { capture: true },
  );
  document.addEventListener(
    "touchend",
    (event) => {
      if (!spent) return;
      spent = false;
      // One the browser won't let be cancelled ended a touch that moved, of which it
      // makes no click.
      if (event.cancelable) event.preventDefault();
    },
    { capture: true, passive: false },
  );
  document.addEventListener(
    "pointercancel",
    (event) => {
      if (hold?.pointerId !== event.pointerId) return;
      endHold();
      if (shown?.route === "hold") hide();
    },
    { capture: true },
  );
  // A tab the user leaves ends what they were reading in it.
  document.addEventListener("visibilitychange", () => {
    if (document.visibilityState === "hidden") {
      quieten();
      setPointer({ kind: "idle" });
      endHold();
    }
  });
  // Leaving keyboard focus puts away any open preview so stale key chips cannot linger;
  // hovering again while unfocused reads the control without keys (`advertisesKeys`).
  onDocumentKeyboardFocus((held) => {
    if (!held && shown) {
      hide();
      endHold();
    }
  });
  document.addEventListener(
    "contextmenu",
    (event) => {
      if (hold?.phase === "pending") arm(hold);
      // Only while a held preview shows: a hold over a target that showed none, as an
      // external link, keeps the platform's own long-press menu.
      if (hold?.phase === "armed" && shown?.route === "hold") event.preventDefault();
    },
    { capture: true },
  );
}

// Once the browser calls the press long, or held for `HOLD` where it says nothing, the
// finger reads, wherever it is now: one that slid onto the gap beside a neighbour reads
// the next it reaches.
function arm(held: PendingHold) {
  if (hold !== held) return;
  clearTimeout(held.timer);
  const armed: ArmedHold = {
    phase: "armed",
    pointerId: held.pointerId,
    node: held.node,
    parent: held.parent,
    element: held.element,
    range: held.range,
    says: held.says,
    at: held.at,
    read: false,
  };
  hold = armed;
  showHeld(armed);
}

// The hold ends with its release, and what it read stands until the next press.
function endHold() {
  if (!hold) return;
  if (hold.phase === "pending") clearTimeout(hold.timer);
  hold = null;
}
