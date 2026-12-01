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
     (module-previews.md), and `title` attributes are read by `preview-reading.js`. A
     `title` is its writer's: over an element the browser's tooltip speaks for, a pointer
     reads no preview so two tooltips never stand together, while focus and a finger read
     it. When a target's preview changes under an aim (`lf-preview`, lib/widget-events.js),
     a standing preview redraws in place; when its preview goes (except while a focus
     reading is only suspended out of sight), the element hears `lf-preview-ended`
     (`PREVIEW_ENDED`) with `detail.declared` holding the last declaration returned for
     that reading.
   - A range with no element of its own, as a passage mark is, is its owner's to hit
     test, so the owner says where the pointer rests (`pointRange`), as often as it
     likes, and this module does the rest, placing the preview by the line the pointer
     is on.

   Every preview wears one face (`.lf-preview`, chrome.css): its name on the first line
   with its key chips, then its lines of detail, in one type and colour. A preview that
   quotes a block of the page takes the face's excerpt room (`data-lf-face="excerpt"`). A
   widget that draws its previews itself (`draws-preview`) wears the face unseen
   (`data-lf-face="unseen"`): the face stands and ends as any other, Escape's first step
   and a screen reader's words on focus, and nobody sees it.

   `PreviewFace` is mounted into the hint for the page's life (readings/effect-root.ts,
   `mountChrome`), or until it fails to draw (`mountFace`). This module reads each reading
   and gives it to the face as a prop, then places and fits what the face drew once its
   draw has committed (`standDrawn`), a microtask later in the same task, before the next
   frame. So a finger's hold on a target no side has room for keeps the platform's
   long-press menu shut.

   One preview stands at a time, in one hint popover (`popover="hint"`), in the top
   layer, so it stands over an open popover around its target and closes none. While a
   modal dialog stands, it stands inside the topmost one, since a modal makes everything
   outside it inert. It holds no control, so it is no layer the keyboard tiers its scopes
   over (layer-stack.js). A pointer's preview takes the pointer, a point's or covering
   preview excepted (`data-lf-covers`), so the pointer can cross onto it and read it
   there (WCAG 1.4.13, "Hoverable"). A pointer over a covering preview's box, off what it
   is about and over nothing there the user aims at, still keeps the preview (`onPreview`).

   It is shown with an element as its source (`showPopover({source})`), whose box is its
   implicit anchor (`position-anchor: auto`), so the browser carries it through every
   scroll, and this module decides again (`decide`) as its words, anchor size, scroll
   containers, or viewport change. It stands only while some of the box it stands by
   shows past every box clipping it; otherwise a pointer's or finger's reading ends, and
   focus's is suspended (`away`) until that box shows again or focus moves on.

   Its routes:

   - A pointer resting on a target for `DWELL` shows its preview, fading in, and each
     target it reaches next waits its own `DWELL`. Inside a widget that draws its previews
     itself (`draws-preview`), a preview shows once the pointer has rested `SETTLE` since
     its last move. A target inside the element the standing preview declares it stands by
     (`at`) reads at once and redraws where it stands. Leaving a target for nothing puts
     the preview away after `LINGER`. A press hides it, and so does any key but Escape or
     a modifier alone (dom/control-selectors.js, `MODIFIER_KEYS`). A target that arrives
     under an unmoved pointer or while carrying a press shows nothing.
   - Keyboard focus the browser shows (`:focus-visible`) shows its target's preview at
     once, with no fade, where the user aimed it by Tab, Shift+Tab or a placement
     standing in for one (`step`, dom/focus.js `focusDestination`). Focus any command
     places shows nothing; `K` (`preview.show`) reads on demand where focus or the caret
     (`here`, dom/native-selection.js `userCaret`) stands, inside a modal dialog too.
     A screen reader hears every preview of what focus is on as `ariaDescribedByElements`
     while it stands, except a control's own restatement or a proxy's.
   - A finger held on a target shows its preview at the platform's own long press
     (`contextmenu`), or after `HOLD` on WebKit (WebKit bug 213953). Sliding onto a
     neighbour of the same parent shows its preview in place. Once a hold has read, its
     `touchend` is cancelled so release presses nothing, and the preview stands until the
     next press or scroll; the target wears `data-lf-touch-held` while it stands
     (margin-layout.js, `HELD`). A finger holding where no element previews holds whatever
     range its owner says it rests on (`pointRange`).
   - While a preview stands it is Escape's first step and does nothing else
     (dom/keyboard/AGENTS.md, "Escape"; WCAG 1.4.13). Off a served page, the key listener
     takes the same step.

   Decisions: a pointer's dwell, 500 ms, matches platform tooltip delays (the user asked
   for a longer wait than 200 ms, and for each target along a row to wait its own dwell).
   A widget's own drawing waits `SETTLE`, 80 ms of rest from the pointer's last move, so
   a crossing pointer shows nothing while a resting pointer opens its sheets promptly.
   `LINGER` is 200 ms, long enough to cross onto the preview. A finger uses the
   platform's long press (500 ms fallback on WebKit) and cancels release so touch can read
   without acting. Rejected: a finger reading after 200 ms whose release clicks; a
   preview that takes no pointer everywhere; Escape dismissing both the preview and its
   enclosing surface; removing `title` on hover; writing anchor names onto the target
   element; `position-try-fallbacks` behind the side test; a scrolling preview; reading
   `lfPreview` eagerly on pointer arrival; and keeping a top corner across a new aim. */
import { Equal } from "/vendor/effect-ui.js";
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
  showNativeLayer,
} from "../dom/keyboard/layer-stack.js";
import { focused, onCurrentLocation, onDocumentKeyboardFocus } from "../dom/focus.js";
import { userCaret } from "../dom/native-selection.js";
import { pageScope } from "../dom/keyboard/register.js";
import { notice } from "../transport/notifications.js";
import { offlineInteractive } from "../state/context.js";
import { watchPresentation, whenDocumentPresented } from "../state/semantic-state.js";
import { plainPress } from "../lib/keys.js";
import { isElement, isNativeLayer, renderedUnder, under } from "../lib/shadow-tree.js";
import { PREVIEW, PREVIEW_ENDED } from "../lib/widget-events.js";
import { keeps } from "../lib/keeps.js";
import { nextRender, sizeObserver } from "../lib/frame-pass.js";
import { paintCloseRequests } from "../dom/keyboard/close-requests.js";
import { atClock, clockNow } from "../state/presence.js";
import { watchOwner } from "../dom/arrivals.js";
import { aimableAt } from "../dom/widget-elements.js";
import { MODIFIER_KEYS } from "../dom/control-selectors.js";
import { seenRect, visualViewport } from "../dom/geometry.js";
import { holds } from "../dom/rect.js";

import type { Box } from "../base/box.js";
import type { Route, Read } from "../base/preview-declaration.js";

export { labelText } from "./preview-reading.js";
export { declareRanges } from "./preview-placement.js";

type Shown = {
  from: Target;
  target: Target;
  holder: Element;
  route: Route;
  read: Read | null;
  at: { x: number; y: number } | undefined;
  line?: number;
  within?: Box | null;
  away?: boolean;
  reading: Reading;
  clock: number;
  stop: () => void;
  described: {
    el: Element;
    attribute: string | null;
    elements: readonly Element[] | null;
  } | null;
};
type Hold = {
  pointerId: number;
  node: Node | null;
  parent: Element | null;
  element: Element | null;
  range: Range | null;
  says: Read | null;
  at: { x: number; y: number };
  armed: boolean;
  read: boolean;
  timer: ReturnType<typeof setTimeout> | undefined;
};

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
// of its writes (margin-layout.js, `SURFACES`). It takes no box of its own in the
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
// so what reads the drawn face waits on that draw (`faceDrawn`). Each reading and fit
// compares as itself, since comparing them by value would walk the elements a reading
// holds, and a reading is new each time it is read.
let face: ChromeView<PreviewFaceProps> | null = null;
// The face's latest draw, which resolves once it has committed.
let faceDrawn: Promise<void> = Promise.resolve();
let held: Fit = whole(null);
// The reading the face was last given.
let drawn: Reading | null = null;
function drawFace(reading: Reading, holding: Fit) {
  held = holding;
  if (failed && failed.reading === reading) return;
  const props = {
    reading: Equal.byReferenceUnsafe(reading),
    fit: Equal.byReferenceUnsafe(holding),
  };
  drawn = reading;
  if (failed) mountFace(props);
  else if (face) faceDrawn = face.draw(props);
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
  face = mountChrome(PreviewFace, tip, {
    onFailure: () => {
      failed = { reading: drawn };
      const record = shown;
      queueMicrotask(() => {
        if (shown === record) hide();
      });
    },
  });
  faceDrawn = face.draw(props);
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
const standsForEscape = () => Boolean(shown && !shown.away);
let stoodForEscape = false;
function stepMoved() {
  if (standsForEscape() === stoodForEscape) return;
  stoodForEscape = !stoodForEscape;
  paintCloseRequests();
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
// The target under a hovering pointer, the read its range's owner gave, and the dwell
// before its preview.
let pointing: Target | null = null;
let pointingRead: Read | null = null;
let pointingAt: { x: number; y: number } | undefined;
let dwell: ReturnType<typeof setTimeout> | undefined;
// The target the dwell counts for, until it ends or stops (`stopDwell`), and whether it
// waits for the pointer's rest (`dwellOn`).
let dwelling: Target | null = null;
let settling = false;
function stopDwell() {
  clearTimeout(dwell);
  dwelling = null;
}
// The target under the pointer whose wait is over, so a new aim inside it shows at once
// (`changed`).
let rested: Target | null = null;
// The wait before a pointer's preview goes once the pointer has left its target.
let leaving: ReturnType<typeof setTimeout> | undefined;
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
// End `record`'s reading, or suspend focus's, and say it stands nowhere.
function away(record: Shown) {
  if (record.route !== "focus") {
    hide();
    return false;
  }
  record.away = true;
  closeNativeLayer(tip);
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
// pen's move starts again a wait for its rest (`settling`), once whichever of
// `pointerover` and `pointermove` hears the move first.
function moveTo(event: PointerEvent) {
  const moved = event.clientX !== rest.x || event.clientY !== rest.y;
  rest = { x: event.clientX, y: event.clientY };
  if (moved && settling && dwelling && event.pointerType !== "touch")
    dwellOn(dwelling, true);
  return moved;
}
// Whether the pointer the user last moved or pressed is a finger, which reads a range
// only while it holds a press (`pointRange`).
let finger = false;
// The innermost node under a mouse pointer, which says whether a changed preview is the
// pointer's to read.
let beneath: Node | null = null;
// Whether the pointer rides a preview that lets it through (`ride`).
let riding = false;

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
  const found = readFrom(from, route, read, tip);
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
  if (standing) {
    shown = null;
    standing.stop();
    if (standing.target !== found.target) ended(standing);
  } else hide();
  const { target, holder, reading } = found;
  keeps(tip, "data-lf-fade", fades ? "" : null);
  drawFace(reading, heldFit(reading, held));
  const record: Shown = {
    from,
    target,
    holder,
    route,
    read,
    at,
    reading,
    clock: clockNow(),
    stop: () => {},
    described: null,
  };
  record.within = withinBox(record.holder, record.reading.at);
  // A target that leaves the page, as a re-render replaces it, takes its preview along.
  record.stop = watchOwner(holder, { disconnect: () => shown === record && hide() });
  shown = record;
  keeps(tip, "data-lf-route", route);
  keeps(
    tip,
    "data-lf-face",
    previewDrawer(target) ? "unseen" : reading.excerpt ? "excerpt" : null,
  );
  keeps(tip, "data-lf-list", reading.list ? "" : null);
  // A hold whose place the next reading takes leaves its holder as `hide` would.
  if (
    standing?.route === "hold" &&
    standing.holder !== holder &&
    !(standing.target instanceof Range)
  )
    standing.holder.removeAttribute("data-lf-touch-held");
  if (route === "hold" && !(target instanceof Range))
    keeps(holder, "data-lf-touch-held", "");
  if (standing) record.described = standing.described;
  else {
    // A screen reader hears a preview of what focus is on (`readsFocus`) as what focus
    // is on describes, unless it says only what the control's own name and keys already
    // do, or focus is on a proxy, whose own markup describes what it stands for.
    const on = focused();
    if (on && readsFocus(record) && !reading.restates && !on.matches(PROXY)) {
      record.described = {
        el: on,
        attribute: on.getAttribute("aria-describedby"),
        elements: on.ariaDescribedByElements,
      };
      on.ariaDescribedByElements = [...(on.ariaDescribedByElements ?? []), tip];
    }
  }
  // Described first, so a reading that stands nowhere and ends puts that back too. One
  // whose subject can't be seen stands nowhere at once, since that reads no face.
  if (!seenAnchor(record, reading)) return away(record);
  standDrawn(record, Boolean(standing), aim);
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
    if (stand(record, reading, standing, aim) && record.route === "hold" && hold)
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
  if (!anchor) return null;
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
    if (!entry) return;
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
let deciding = 0;
let rereading = false;
function decide(reread: boolean) {
  if (!shown) return;
  rereading ||= reread;
  if (deciding) return;
  // The request stands until the decision has run, so what the decision itself sets
  // going, as a presentation or a resize it causes, asks for none of its own.
  deciding = nextRender(() => {
    const read = rereading;
    if (shown) {
      if (read) refresh();
      else stand(shown, shown.reading, true);
    }
    deciding = 0;
    rereading = false;
  });
}

let placed: Placed | null = null;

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
    placed,
  });
  followedSize = result.sourceSize;
  if (!result.stood) return away(record);
  placed = result.placed;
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
  record.stop();
  const described = record.described;
  if (described) {
    // What it was described by before, an attribute's ids, elements set or nothing.
    if (described.attribute === null) described.el.ariaDescribedByElements = null;
    else if (described.attribute === "")
      described.el.ariaDescribedByElements = described.elements;
    else described.el.setAttribute("aria-describedby", described.attribute);
  }
  if (record.route === "hold" && !(record.target instanceof Range))
    record.holder.removeAttribute("data-lf-touch-held");
  follow(null);
  awaitView(null);
  placed = null;
  // Its words stay in the closed popover, so the next preview that says the same
  // writes nothing.
  closeNativeLayer(tip);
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
  riding = false;
  if (sameTarget(target, pointing)) return;
  clearTimeout(leaving);
  // The pointer reaching another target, or leaving one, is an aim of its own.
  quiet = null;
  pointing = target;
  pointingRead = read;
  pointingAt = at;
  rested = null;
  stopDwell();
  // The preview the pointer leaves, which a focus preview never is.
  const left =
    shown && shown.route !== "focus" && !sameTarget(shown.from, target) ? shown : null;
  if (left?.route === "pointer" && !target) {
    // By its target, not its record, since a redraw meanwhile (`changed`, `refresh`)
    // draws a new record for the same target.
    leaving = setTimeout(() => {
      if (!pointing && shown?.route === "pointer" && sameTarget(shown.from, left.from))
        hide();
    }, LINGER);
    return;
  }
  if (!target) {
    if (left) hide();
    return;
  }
  // Back on the target whose preview stands, as from a link onto the words around it.
  if (shown?.route === "pointer" && sameTarget(shown.from, target)) return;
  // The next reading replaces the standing one at once, which reads it before the last
  // ends; one that says nothing leaves none.
  const by = left?.route === "pointer" && left.reading.at;
  if (again || (isElement(by) && isElement(target) && renderedUnder(target, by))) {
    rested = target;
    if (!show(target, "pointer", read, at) && shown === left) hide();
  } else {
    if (left) hide();
    dwellOn(target, previewDrawer(target) !== null);
  }
}
// Wait for the pointer on `target`, then show what it previews: `DWELL` from the
// pointer's arrival, or, inside a widget that draws its previews itself, `SETTLE` from
// the pointer's last move (`settles`, a wait each move starts again, `moveTo`).
function dwellOn(target: Target, settles: boolean) {
  clearTimeout(dwell);
  dwelling = target;
  settling = settles;
  dwell = setTimeout(
    () => {
      dwelling = null;
      if (pointing !== target) return;
      rested = target;
      show(target, "pointer", pointingRead, pointingAt);
    },
    settles ? SETTLE : DWELL,
  );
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
  clearTimeout(leaving);
  pointing = (shown as Shown).from;
  riding = true;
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
    if (!sameTarget(pointing, ranged.range)) aim();
    else {
      pointingRead = ranged.read;
      if (shown?.from === pointing && read) {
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
  if (held.armed) showHeld(held);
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
  const on = focused();
  if (hold?.armed) {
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
    if (!aim && dwelling === node) return;
    pointing = null;
    point(node, null, undefined, aim && within(rested));
  }
}

// Where `K` reads: the element the caret stands in (`userCaret`), where that lies inside
// what focus is on and the user sees the caret's letter, else what focus is on; the
// body with no caret in it is nowhere. A caret scrolled out of sight is nowhere too, as
// a key lets go of focus scrolled out of sight (panel/page-keys/controller.js), though the
// element it stands in, as a long paragraph, still shows.
function here() {
  const on = focused() ?? document.body;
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
  renderedUnder(focused(), record.target);

// Focus the user moved to `node` shows its preview once the task that moved it has
// done, which may be opening a popover the platform lets no other open inside, where
// the browser shows that focus, and not where they put this preview away.
const showFocus = (node: Element) =>
  queueMicrotask(() => {
    if (focused() !== node || !node.matches(":focus-visible")) return;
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
    readFrom(record.from, record.route, record.read, tip),
  );
  if (!found) return hide();
  if (found.target !== record.target)
    return void show(record.from, record.route, record.read, record.at, true);
  drawFace(found.reading, heldFit(found.reading, held));
  record.reading = found.reading;
  record.within = withinBox(record.holder, record.reading.at);
  standDrawn(record, true);
}
let refreshing = false;

export function mountPreviews(chrome: HTMLElement) {
  home = chrome;
  chrome.append(stage);
  seated = chrome;
  // The face stands for the page's life, drawn empty until a preview shows.
  mountFace({ reading: null, fit: held });
  // Once for each new presentation, a revision's included, after it has painted, and
  // never for a pointer's move.
  const presented = () => {
    if (!shown || refreshing) return;
    refreshing = true;
    void whenDocumentPresented()
      .catch(() => {})
      .then(() => {
        refreshing = false;
        decide(true);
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
    if ((event as ToggleEvent).newState === "closed" && shown && !shown.away) hide();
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
    over = tooltipped(path) ? null : candidate(path, tip);
    // The pointer on a preview keeps it, as on its target (WCAG 1.4.13, "Hoverable").
    if (onPreview()) return ride();
    // Something that arrives under a pointer the user hasn't moved takes it, but
    // shows nothing: the user pointed at what was there before. A pointer carrying a
    // press, as a drag does, is acting, not reading. A target that only redraws
    // under the pointer that came to it, as an entry's icon does, is still what the
    // user pointed at, so the dwell their move began goes on.
    if (still || event.buttons) {
      const target = aimed();
      const stays = sameTarget(target, pointing);
      if (!stays) {
        pointing = target;
        pointingRead = target instanceof Range ? (ranged?.read ?? null) : null;
      }
      if (!stays || event.buttons) stopDwell();
      if (shown?.route === "pointer" && !sameTarget(shown.from, pointing)) hide();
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
      if (riding) {
        if (!inTip()) point(null);
      } else if (!pointing && !finger && onPreview()) ride();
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
    root: () => tip,
    at: standsForEscape,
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
    root: focused,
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
      const found = candidate(event.composedPath(), tip);
      if (found?.matches(":disabled, [aria-disabled='true']")) return;
      const origin = event.composedPath()[0];
      if (found && isElement(origin) && origin.hasPointerCapture(event.pointerId))
        origin.releasePointerCapture(event.pointerId);
      // Where no element previews, the hold waits for a range's owner to say what the
      // finger rests on (`holdRange`), which it says as the press arrives.
      const held: Hold = {
        pointerId: event.pointerId,
        node: origin instanceof Node ? origin : null,
        parent: found?.parentElement ?? null,
        element: found,
        range: null,
        says: null,
        at: { x: event.clientX, y: event.clientY },
        armed: false,
        read: false,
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
      const found = candidate(path, tip);
      const neighbour = found?.parentElement === hold.parent ? found : null;
      if (neighbour === hold.element) return;
      hold.element = neighbour;
      hold.node = path[0] instanceof Node ? path[0] : null;
      if (hold.armed) showHeld(hold);
    },
    { capture: true, passive: true },
  );
  document.addEventListener(
    "pointerup",
    (event) => {
      if (hold?.pointerId !== event.pointerId) return;
      spent = hold.read;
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
      point(null);
      quieten();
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
      if (hold) arm(hold);
      // Only while a held preview shows: a hold over a target that showed none, as an
      // external link, keeps the platform's own long-press menu.
      if (hold?.armed && shown?.route === "hold") event.preventDefault();
    },
    { capture: true },
  );
}

// Once the browser calls the press long, or held for `HOLD` where it says nothing, the
// finger reads, wherever it is now: one that slid onto the gap beside a neighbour reads
// the next it reaches.
function arm(held: Hold) {
  if (hold !== held || held.armed) return;
  clearTimeout(held.timer);
  held.armed = true;
  showHeld(held);
}

// The hold ends with its release, and what it read stands until the next press.
function endHold() {
  if (!hold) return;
  clearTimeout(hold.timer);
  hold = null;
}
