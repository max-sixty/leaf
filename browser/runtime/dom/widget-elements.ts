/* The chrome a widget injects and the words it labels, as the runtime reads them.

   A module builds the chrome it injects with the library's control constructors
   (lib/controls.js), which write the marks read here, and marks words it writes apart
   from the author's with `data-lf-gen`, as the runtime's own views do. A
   behavior module reads a box from inside `measure` (lib/shown-box.js). A label whose
   words change holds one room for all of them with `data-lf-room`, which the theme
   sizes without script and which cuts words past it (controls.css). A module that
   rearranges what it holds inside an unchanged box says so with `lf-layout`
   (lib/widget-events.js).

   The shared drag guard (`reachedForWords`) distinguishes a click from the mouseup
   ending an active text selection by comparing the selection's focus end with the
   release. It does not suppress a press merely because an older selection contains the
   control or because the pointer landed beside selected text.
   `records/pending/first-click.js` stops a click that was for a control's words, and
   takes back what a double-click's first click did before its second selected some.

   Paint that promises a gesture — the pointer hand above all — hangs on how a press is
   spelled, the value the constructors write into `data-lf-offer`, never on a control
   class alone. The theme's one pressable rule reads that value, and `PRESSABLE` reads
   it for the passes written in JavaScript.

   `aimedAt` answers what a click on a container that takes a gesture on its whole box
   was for: the container, something working inside it or pressed around it, or a drag
   the click ended, whether or not it selected words. It treats platform interactive
   elements, inside the container or pressed around it, as their own controls and uses
   `owners` to distinguish a container's declared member widgets from nested widgets
   that own their own interaction (`worksInside`). What it cannot know is which of the
   controls it finds the container's own module put there — an option's pick mark, a
   gloss's own mark — so the caller names that apparatus, which is the container's to
   press. The answer otherwise fails closed: declining one ambiguous container gesture
   is safer than recording a choice while the user operates nested evidence. */
import {
  holdsRange,
  pageRange,
  selectionBackward,
  selectionEnds,
} from "./native-selection.js";
import { clippedPlace, overCharacter } from "./geometry.js";
import {
  CONTROLS,
  DIRECT_PRESSES,
  MEDIA_ZOOM_IMAGE,
  PRESSES,
  WORKS,
} from "./control-selectors.js";
import { registry, tagsDeclaring } from "../state/registry.js";
import { inputCount } from "./user-inputs.js";
import { showNativeLayer } from "./layer-stack.js";
import { pressIsKeyboardActivation } from "../base/pointer.js";
import { drawnFrom, isWidgetTag } from "../base/ui-marks.js";
import { documentCapability } from "../base/document-context.js";
import { whenWidgetsPresented } from "../state/semantic-state.js";
import { onPress, pressDragged, pressHolds, pressRecords } from "./press.js";
import { actionClass } from "../shared/control-faces.js";
import { bodyIsData } from "../shared/declared-fact.js";
import { nextFrame } from "../lib/frame-pass.js";
import { isShadowRoot } from "../shared/shadow-host.js";
import {
  closestAcross,
  closings,
  isElement,
  renderedUnder,
  renderedParent,
  viewHolder,
} from "../shared/shadow-tree.js";
import type { WidgetDeclaration } from "../../types/contract.js";
import type { PressRecords } from "./press.js";

// A scroll target can sit inside a closed box (shared/shadow-tree.js, `closings`), such as
// a closed <details> or popover or an inactive tab. Leaf reveals it as the browser's
// find-in-page and fragment navigation do (the HTML standard's ancestor revealing
// algorithm): it opens a closed <details>, and at an element `hidden="until-found"` it
// fires `beforematch` and removes the attribute, so a widget that folds content that
// way opens for Leaf's travel and the browser's find alike, and imports nothing from
// Leaf to do it, as the runtime's own folds do too (records/thread/transcript.js). Leaf
// also opens a closed popover, which the browser's find leaves shut, and a member of a
// widget's views that it doesn't show, such as an inactive tab's panel, which is plain
// `hidden` and so beyond the browser's find: Leaf shows the member as its own view
// records do (records/views.js). It walks outside-in, unlike the standard, so an inner
// widget has geometry when its own content is revealed.
// The caller passes the intent its gesture retained (user-intent.js). There is no
// default: one taken here would be taken after whatever the caller awaited, which is
// the late capture that lets stale work move a user who has since moved on.
// `ready` settles once what the reveal opened has drawn. Nothing else on the page holds
// it, so a busy widget elsewhere or a page's `pending-task` doesn't. It waits on:
// - the `updateComplete` of each element holding what was revealed that has one, which
//   a widget whose view switch finishes after its listener extends;
// - the `toggle` on which a widget-drawn `<details>` draws what it holds;
// - for a widget's view Leaf showed, the holder's draw of it (records/views.js,
//   `Views.reveal`). The rest of the chain is revealed after that draw, since a box the
//   view holds may be closed only while the view shows, as a side list's drawer is a
//   closed popover only once its tab opens.
// Where a widget holds what was opened, `ready` then waits on the region of each widget
// holding the target (state/semantic-state.js, `whenWidgetsPresented`). A region stands
// while the widget's module loads and while a busy `Tell` it places stands, as a diff's does
// while it highlights a file it opened. A region is named by the widget's `id`, so a
// widget with no `id` is waited on only for its draw. `pending` says whether there is
// anything to wait on.
// What the widgets among `elements` owe the page's presentation, by their `id`s.
const widgetsDrawn = (elements: readonly Element[]) =>
  whenWidgetsPresented(
    elements.flatMap((element) =>
      isWidgetTag(element) ? (drawnFrom(element)?.attrs.id ?? []) : [],
    ),
  );

// The user input under which a reveal last opened something (`inputCount`). Travel
// reads it so a walk glides only through a view the user already saw
// (features/anchor-travel.js, `arrive`), however far the route drew before it landed.
let openedUnder = -1;
export const openedThisInput = () => openedUnder === inputCount();

const chainOf = (el: Element | null) => {
  const chain: Element[] = [];
  for (let at = el; at; at = renderedParent(at)) chain.push(at);
  return chain.reverse();
};

/** Settles once the widgets holding `el` have drawn what the browser opened in them, as
 *  it opens what holds a place whose link it follows. By the next frame a widget has
 *  heard of that, by `beforematch` or `toggle`, and claimed its region. */
export async function browserRevealed(el: Element | null) {
  const chain = chainOf(el);
  if (!chain.some(isWidgetTag)) return;
  await new Promise<void>((resolve) => nextFrame(() => resolve()));
  await widgetsDrawn(chain);
}

export function reveal(el: Element | null, mayReveal: () => boolean) {
  const chain = chainOf(el);
  const settling = new Set<PromiseLike<unknown>>();
  // Whether a widget holding the target draws what the reveal opened.
  let widgetDraws = false;
  walk: for (const [at, a] of chain.entries()) {
    if (!mayReveal()) break;
    const owners = chain.slice(0, at + 1);
    for (const closing of closings(a)) {
      openedUnder = inputCount();
      if (closing === "details") {
        const details = a as HTMLDetailsElement;
        // Setting `details.open` queues a browser `toggle` task; a widget-drawn
        // `<details>` draws what it opens only once that task runs, while plain
        // authored `<details>` stay synchronous.
        if (!drawnFrom(details) && owners.some(isWidgetTag)) {
          widgetDraws = true;
          settling.add(
            new Promise<void>((resolve) =>
              details.addEventListener("toggle", () => resolve(), { once: true }),
            ),
          );
        }
        details.open = true;
      } else if (closing === "popover")
        showNativeLayer(a as HTMLElement, { focus: false });
      else {
        if (closing === "view" && a.parentElement) {
          const holder = viewHolder(a) ?? a.parentElement;
          const drawn = documentCapability("views").reveal(holder, a);
          if ("hidden" in a && a.hidden) {
            // A seated view: its holder draws the member after the reveal returns, or
            // as it first draws where its widget is still loading. A widget the member
            // holds may still be drawing what an earlier reveal opened in it, which
            // the reveal of the rest of the chain finds open, so `ready` waits on it.
            widgetDraws = true;
            settling.add(
              Promise.all([drawn, widgetsDrawn(owners)]).then(() =>
                mayReveal() && !(a as HTMLElement).hidden
                  ? reveal(el, mayReveal).ready
                  : undefined,
              ),
            );
            break walk;
          }
        } else {
          a.dispatchEvent(new Event("beforematch", { bubbles: true }));
          a.removeAttribute("hidden");
        }
        // A widget hears `beforematch`, or the view Leaf showed, and draws in Effect
        // UI's flush; one that places a busy `Tell` while it finishes, as a diff
        // highlighting, claims its region in that flush.
        for (const owner of owners) {
          if (owner.updateComplete?.then) settling.add(owner.updateComplete);
          else if (isWidgetTag(owner)) widgetDraws = true;
        }
      }
    }
  }
  const pending = settling.size > 0 || widgetDraws;
  const ready = Promise.all(settling).then(() =>
    widgetDraws ? widgetsDrawn(chain) : undefined,
  );
  // Most reveal callers need only synchronous native/widget disclosure. A surface that
  // registers asynchronous presentation is already its error owner; observe this joined
  // promise so callers may ignore it without creating a duplicate page rejection.
  void ready.catch(() => {});
  return { ready, pending };
}

/** Reveals `el`, then runs `go` while `intent` holds: at once, or where something has yet
 *  to draw what the reveal opened, once it has. */
export function revealThen(el: Element | null, intent: () => boolean, go: () => void) {
  const { ready, pending } = reveal(el, intent);
  const act = () => {
    if (intent()) go();
  };
  if (pending) void ready.then(act, () => {});
  else act();
  return ready;
}

// A container that takes a gesture on its whole box has to tell one aimed at itself from
// one aimed at what it holds or what holds it. This is the second: the nearest thing
// between `node` and `container` that has a use for the gesture, else a press around the
// container, or null where the container is the aim. A press around it, as a link around
// a gloss, has the container's words for its face, and its activation is the click's
// meaning, which a container taking the click would cancel. A label or a summary around
// it only hands a press on to what it names, and the platform hands none on from a
// control inside it, so the container inside one takes its own press, as a gloss on a
// field's name does (`DIRECT_PRESSES`).
//
// It exists because an option's case is argued inside the option — a screenshot pair
// to flip, a disclosure to open, tabs to walk — while the whole card is what takes the
// pick. Without it, reading the evidence would cast a vote: a click on a tab would choose
// that option, and one on a shot's `after` radio would choose it and clear it again, two
// decisions the user never made and only the log to show for them. Fail closed, because
// a pick is sent the moment it is made: a gesture nobody can prove was a choice is not
// one.
//
// Two vocabularies, because a container holds two kinds of thing. A widget it merely
// contains is its own world, and that is every lf-* tag bar the parts the registry says
// this container is made of (`owners`) — declared rather than listed, so the
// twelfth widget is covered by its entry and a widget whose gesture lands on its own
// words rather than on chrome (a press on lf-draft's own box) is covered with the rest.
// Inert ones go in with them: a diagram is evidence the user studies with the pointer
// on it, and which evidence happens to carry a control is nothing they can see. So does
// a picture, which one page opens large and the next can't, and a figure's caption, where
// a finger reaching for a small link misses it. The answer says which of the two it is,
// since a picture is the container's to press where it is all the container holds
// (`aimedAt`). One its author marks as decoration always is.
//
// `data-lf-offer` then catches the controls that belong to no widget — the runtime's own
// hidden line saying how many comments a block holds, which a screen reader reaches by
// Tab and which would otherwise cast a vote on the way into the thread. It catches the container's
// own apparatus too, which no rule here could tell from the rest; a container excludes
// its own, being the only thing that can name them. And a time is read (`SAYS_MORE`), so
// pressing or double-clicking it to select its words casts no gesture on the way through.
// A titled element is the container's words still, whose author's gesture is the
// container's.
const PICTURES =
  ":is(figure, canvas, video, svg, img:not([alt='']))" +
  ":not([aria-hidden='true'], [role='presentation'], [role='none'])";
export function worksInside(
  node: Element,
  container: Element,
): { readonly at: Element; readonly picture: boolean } | null {
  // The closure, not one level: "what this container is made of" includes a
  // part's own parts — a column's cards are the board's, and one level deep a
  // grandchild part would land in `held` and swallow the gesture.
  const parts = new Set([container.localName]);
  for (let grew = true; grew;) {
    grew = false;
    for (const tag of tagsDeclaring((entry) =>
      (entry.owners ?? []).some((owner) => parts.has(owner)),
    ))
      if (!parts.has(tag)) {
        parts.add(tag);
        grew = true;
      }
  }
  const held = tagsDeclaring(() => true).filter((tag) => !parts.has(tag));
  const works = [...held, WORKS, "[data-lf-offer]"].join(",");
  // The walk reads what stands between `node` and the container, nearest first, and
  // stops below the container. So the container answers nothing, though it may itself
  // be a thing to work, and neither does a widget around it, such as the group an
  // option stands in.
  if (container.contains(node)) {
    let picture: Element | null = null;
    for (let at: Element | null = node; at && at !== container; at = at.parentElement) {
      // An image the viewer opens is a picture, though `WORKS` counts it as a place to
      // work.
      if (at.matches(MEDIA_ZOOM_IMAGE)) picture ??= at;
      else if (at.matches(works) || at.matches(SAYS_MORE))
        return { at, picture: false };
      else if (at.matches(PICTURES)) picture ??= at;
    }
    if (picture) return { at: picture, picture: true };
  }
  const around = closestAcross(container.parentNode, DIRECT_PRESSES);
  return around && { at: around, picture: false };
}

// Whether a container holds words of its own to press: some that stand in no picture, in
// nothing that works, and in no disclosure, whose words the user may have yet to open. Words
// the page hides, or clips to a pixel for a screen reader alone, can't be pressed.
const hasOwnWords = (container: Element) => {
  const words = document.createRange();
  const pressable = (text: Node) => {
    words.selectNodeContents(text);
    const box = clippedPlace(words, new Map());
    return !!box && box.right - box.left > 1 && box.bottom - box.top > 1;
  };
  const texts = document.createTreeWalker(
    container,
    NodeFilter.SHOW_ELEMENT | NodeFilter.SHOW_TEXT,
    (node) =>
      !isElement(node)
        ? NodeFilter.FILTER_ACCEPT
        : node.matches(`details, ${PICTURES}`)
          ? NodeFilter.FILTER_REJECT
          : NodeFilter.FILTER_SKIP,
  );
  while (texts.nextNode()) {
    const { nodeValue, parentElement } = texts.currentNode;
    if (
      nodeValue!.trim() &&
      !worksInside(parentElement!, container) &&
      pressable(texts.currentNode)
    )
      return true;
  }
  return false;
};

// What a click on such a container was for, asked once so that no caller holds two
// checks and their order. A click that ended a drag (`endedDrag`) is nothing's, and the
// answer is null. A click that landed on something working inside or around the
// container is that thing's (`worksInside`); where that is a control, the click guard
// (records/pending/first-click.js) has already asked whether the click ended a selection. A picture
// is the container's where the container has no words of its own, as a card that is one
// photograph, since a press has nothing else there to land on. A click elsewhere
// in the container that ended a selection of its words is the selection's, and the
// answer is null (`reachedForWords`); a click made with Enter or Space never ends one.
// Any other click is the container's, a double-click on its empty ground included: the
// browser selects the nearest word there, which the user didn't point at. Asking about
// the selection first would deaden an option's own pick mark whenever words in the
// option were selected.
export function aimedAt(event: MouseEvent, container: Element): Element | null {
  const { target } = event;
  if (!isElement(target)) return null;
  const pointed = !pressIsKeyboardActivation(event);
  if (pointed && endedDrag(event)) return null;
  const inner = worksInside(target, container);
  if (inner && !(inner.picture && !hasOwnWords(container))) return inner.at;
  // A later click of a double-click on no word it selected is the container's.
  const beside = () => event.detail > 1 && onSelection(event) === false;
  if (pointed && reachedForWords(container) && !beside()) return null;
  return container;
}

// What says more than it shows as the user points at it, though it is no control: a time,
// whose title is its clock time (state/said-time.js), and a thing that takes the
// pointer by itself while a proxy press inside it gives the keyboard the same, as a
// gloss does (shared/control-faces.js, `proxy`).
const SAYS_MORE = `time, lf-age, :has(> .${actionClass("proxy")})`;

/** What else the user could aim at, at `node`, at any point on the page, marked words
 * or not: the nearest element around it, as the page renders it (`renderedParent`, so
 * through the slot that draws it), that takes the pointer itself, or null where nothing
 * does. One takes it where it is:
 * - a control, native or ARIA (`CONTROLS`), or an element that says more as the user
 *   points at it (`SAYS_MORE`), by a `title` included;
 * - a registered widget that draws its content itself (`content` `data`, `markdown`
 *   or `empty`), as code, a diff or a draft does, with all it draws.
 * A plain tab stop or scrolling box takes nothing, and neither does what a widget
 * holds of the author's markup, as a pane's words, an option's beside its mark, a
 * suggestion's old and new words or a playground's preview pane: the verbs a widget
 * declares (`verbs`) say what it records, not that a press on its content acts.
 * A thread's words preview the thread only where nothing does (annotations/comment-marks.js,
 * `pointMark`); presses don't ask, so a press on a thread's words acts as it always
 * has. */
export function aimableAt(node: Node | null): Element | null {
  for (
    let at = isElement(node) ? node : renderedParent(node);
    at;
    at = renderedParent(at)
  )
    if (
      at.matches(CONTROLS) ||
      at.matches(SAYS_MORE) ||
      at.matches("[title]:not(iframe)") ||
      drawsItsContent(registry[at.localName])
    )
      return at;
  return null;
}
// Whether a registered widget draws its content itself, by its entry.
const drawsItsContent = (entry: WidgetDeclaration | undefined) =>
  bodyIsData(entry) || entry?.content === "empty";
// Whether a widget drew `node`: a registered widget that draws its content itself
// stands round it as the page renders it, as an activity list does round its rows.
// What a widget holds of the author's markup, as a pane's words, it didn't draw.
export const drawnByWidget = (node: Node) => {
  for (let at = renderedParent(node); at; at = renderedParent(at))
    if (drawsItsContent(registry[at.localName])) return true;
  return false;
};

// The chrome a widget injects: a control, or the box that holds controls. Three
// markers, one per question asked of it — `lf-ui` for apparatus identity, which
// anchoring reads where no label speaks nearer; `data-lf-gen` for words the author
// didn't write; `data-lf-offer` for a thing to work, which paper drops because there is
// nothing there to press.
// DOM writers and template directives share these markers through lib/controls.js.
//
// What the value above names as a press: the tag for a button, the type for a native
// choice, or the role for a selectable offer, against the empty string the rest of a
// widget's chrome takes. The theme states
// the same reading in CSS for the hand and the focus ring; this is it for the passes
// written in JavaScript.
export const PRESSABLE = '[data-lf-offer]:not([data-lf-offer=""])';

// A drag that ends on a control is that selection's mouseup, not a press: the
// user was reaching for the words, and a control whose label is one of the
// page's own words is exactly where they reach. Here rather than in each widget,
// because `controlAttributes` is what made the thing pressable — the same reason the
// markers live there. A keyboard activation (detail 0) is never a drag.
//
// The question is whether *this* click's mouseup is where the selection stopped, so
// it reads the selection's focus end — the character the pointer was on when the
// button came up. Asking instead whether the selection contains the control is a
// question about the DOM, and it answers yes for any selection running over the
// control: a suggestion's row is the column's own child, in flow between the block
// holding the change and the next one, so a user who reads across the change and
// then reaches for Accept would press a control that has gone dead — and stays dead,
// because a press that refuses a drag (`user-select: none`) never collapses the
// selection that deadened it either.
// Which is a reading rather than the guard's own business, because a container that
// takes a click on its whole box asks it of its words too (`aimedAt`).
// It asks only where the selection stopped, and not whether a press happened at all:
// which presses can be a drag is each caller's own question, which both ask of the
// click's `detail` (`pressIsKeyboardActivation`).
//
// It reads the selection as the press's `mouseup` arrives, not as its click does. A
// mouse press on words already selected leaves them selected until its `mouseup` in
// every engine; Firefox collapses them before the click and Chromium only after it.
// Read at the click, the same press would be the selection's in Chromium and the
// container's in Firefox, where a press on a comment's mark inside an option's
// selected words would pick the option rather than open the thread. Not as early as
// `pointerup`: a tap's `mousedown`, which collapses the selection it landed beside,
// comes after its `pointerup`. A click that no pointer press began, such as one a
// script dispatches with a click count, reads the selection as it stands, and so does
// one whose `mouseup` found no words selected. Chromium collapses a drag's selection
// while the pointer stands over a native button, such as a draft's Copy, and gives it
// back only after the `mouseup`. So a drag released there would otherwise read as no
// selection and open the container under it. A press makes no selection between its
// `mouseup` and its click, so one standing at the click that the `mouseup` didn't
// find is the drag's.
//
// A selection the press found standing and left as it was is the press's only where
// the press came down on its words. Chromium also keeps a selection through a press
// beside it, before the first line the selection reaches or after the last, though
// the press reached for nothing the selection holds, and Firefox collapses it there.
// So a selection the press made or moved, as a drag or a double-click does, is always
// the press's, and one it found is the press's where the release stands over one of
// its characters.
//
// A press starts no selection in a native button or a link, so Chromium and Firefox can
// leave words selected there standing through it. So one that left the selection as it
// found it (`found`) works the control, such as a tap after a held finger selected a word
// in a button.
const STARTS_NO_SELECTION = "button, a[href]";
const releases: PressRecords<{
  before: unknown[];
  focus?: Node | null;
  found?: boolean;
}> = pressRecords();
onPress((start) => {
  const sel = getSelection();
  releases.keep(start, { before: sel ? selectionEnds(sel) : [] });
});
addEventListener(
  "mouseup",
  (event) => {
    const release = releases.kept();
    if (!release) return;
    const focus = selectionFocus();
    if (focus === null) return;
    const sel = getSelection();
    release.found =
      sel !== null && selectionEnds(sel).every((end, i) => end === release.before[i]);
    release.focus =
      sel !== null &&
      release.found &&
      !overWords(pageRange(sel), event.clientX, event.clientY)
        ? null
        : focus;
  },
  { capture: true, passive: true },
);

/** Whether a point lies over a character `range` holds. Only the range's own tree can hold
 *  one, so that tree alone is handed to the platform, and a point over any other tree
 *  comes back outside it. */
export function overWords(range: Range, x: number, y: number) {
  const tree = range.startContainer.getRootNode();
  const caret = document.caretPositionFromPoint?.(x, y, {
    shadowRoots: isShadowRoot(tree) ? [tree] : [],
  });
  const node = caret?.offsetNode;
  if (!caret || !(node instanceof Text)) return false;
  return [caret.offset, caret.offset - 1].some(
    (at) =>
      at >= 0 &&
      at < node.length &&
      range.isPointInRange(node, at) &&
      range.isPointInRange(node, at + 1) &&
      overCharacter(node, at, x, y),
  );
}

// Whether a click fell on a word now selected, or null where nothing is.
function onSelection({ clientX, clientY }: MouseEvent) {
  const sel = getSelection();
  return holdsRange(sel) ? overWords(pageRange(sel), clientX, clientY) : null;
}

// The node the selection's focus end stands in, or null where no words are selected.
// It reads the selected words as the page's reading does (`pageRange`), since the
// question is whether a press reached for words, not where the caret is drawn
// (`userCaret`).
function selectionFocus() {
  const sel = getSelection();
  if (!holdsRange(sel)) return null;
  const range = pageRange(sel);
  // A double-click between a word and an icon selects the space there, which shows nothing.
  if (!range.toString().trim()) return null;
  return selectionBackward(sel, range) ? range.startContainer : range.endContainer;
}

// A drag can end with no words selected, as one across a drawing does. A pointer moving
// on after its release ends no drag, though the press stays `pressing()` until the task
// its click owes has run, which input can overtake on a loaded machine.
function endedDrag(event: MouseEvent) {
  if (
    event instanceof PointerEvent &&
    event.type === "pointermove" &&
    !pressHolds(event)
  )
    return false;
  return pressDragged(event);
}

function reachedForWords(el: Element) {
  const released = releases.kept()?.focus;
  const focus = released === undefined ? selectionFocus() : released;
  return focus !== null && renderedUnder(focus, el);
}

/** The innermost control a click landed on. A native control inside chrome a widget made,
 *  such as a fold's toggle in a thread card that wears `data-lf-offer`, is its own press:
 *  asked of the card, a selection anywhere in the card's words deadened every button in
 *  it. */
export const pressedControl = (click: MouseEvent) =>
  click
    .composedPath()
    .find(
      (node): node is Element =>
        node instanceof Element && node.matches(`${PRESSES},[data-lf-offer]`),
    ) ?? null;

/** Whether a pointer's `click`, which landed on `control` or on none, ended a press for
 *  words: in a control, for its own. Elsewhere, a double-click beside every word selects
 *  the nearest, which the user didn't point at. */
export function selectedWords(click: MouseEvent, control: Element | null) {
  const release = releases.kept();
  if (control)
    return (
      !(control.matches(STARTS_NO_SELECTION) && release?.found) &&
      // A triple-click's third click selects its words' whole block, whose ends can stand
      // outside the control.
      (reachedForWords(control) || (click.detail > 2 && onSelection(click) === true))
    );
  const focus = release?.focus === undefined ? selectionFocus() : release.focus;
  return (
    focus !== null &&
    !release?.found &&
    (endedDrag(click) || onSelection(click) !== false)
  );
}
