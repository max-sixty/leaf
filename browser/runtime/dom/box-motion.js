/* How a floating box follows a change of its layout, whatever made the change, a line
 * the field gained, more room, a view opening, the box folding to its leaf: the one model
 * of motion for the floating panel (panel/floating-panel.js, `followBox`), the margin thread
 * card (annotations/annotation-overlay/thread-preview.js) and the comment box beside a passage
 * (annotations/annotation-overlay/composing/floating-response.js), whose Send grows the card out of
 * its field (`drawnAt`). The user asked for one canonical animation, over a second
 * mechanism that slides a card's words by scrolling while its send jumps to its new
 * turn's head, and for the comment box to move the same way, over a box that grows a
 * line in one frame and grows its card by a clip of its own on another clock.
 *
 * The layout changes in one step, so nothing a press aims at waits on a tween, and what
 * the user sees then travels from where it was drawn to where it now stands, every part
 * on one shared tween:
 *
 * - The box's outline is drawn by its surface, layers of their own behind it cut to
 *   the outline, so the outline moves by its cut from where it was drawn to where it
 *   stands. A ring the box or a part of it wears, such as the field's focus ring, is
 *   drawn there too while it moves (`ring`), since no transform draws a box changing
 *   size. The surface stands behind every part, so the box's face is the only ground
 *   between it and a ring it draws: a part around the ring's wearer that paints its
 *   own would cover the ring's band. The wearer's own ground already stands at its new
 *   size and would cover the band on the side it grows toward, so the surface draws
 *   that ground too, inside the ring. A box anchored in the page holds its surface
 *   inside itself, so the page's scroll carries both.
 * - A part that kept its size is carried: drawn where it stood, and moved by a
 *   transform to where it stands.
 * - A part that changed size and holds parts of its own leaves each of them to these
 *   rules. A ring is drawn by the surface. A painted face travels by its start
 *   corner, clipped in that moving frame; its children subtract that carry from
 *   their own translation, so the face never clips children travelling independently
 *   from another place. A part holding something placed against the window cannot
 *   carry or clip it, so leaves its face at rest.
 * - A part that changed size and holds only its own content, such as words, carries
 *   that content by its start corner, where its layout sets it from, cut to its
 *   outline growing from where it stood, whether it grew or shrank. A field left
 *   empty, and in a send the frames around the field it empties, holds nothing that
 *   carries on, so where it shrank while its far edge stayed it travels by that edge.
 *   An editor carries its words inside its own box (`--lf-field-carry`,
 *   `--lf-field-cut`, annotations/composing/text-field.js), so the field's own box stays where
 *   the user types. That box cuts its words off at its edges, so where the editor's
 *   start moved down or toward its end, as Less room moves it, the editor is carried
 *   whole instead; where a field that stops scrolling carries its words past its box's
 *   top edge, the box stops cutting them as far as they travel (`--lf-field-reach`). A
 *   stops scrolling carries its words by the scroll it gave up too. A part that
 *   scrolls and changed size shows what its scroll puts in it, which the reader
 *   landing in it measures mid-tween, so it grows vertically from where it stood while
 *   carrying its inline start edge (and any whole-box vertical shift, top moving down
 *   or both edges moving up) to stay flush with the frame; one that kept its size is
 *   carried whole.
 * - A part new to the box is revealed: cut to the frame it stands in, the surface or
 *   the part holding it, as that frame's edges reach it, and still new while that
 *   lasts. A side where it stands out of its frame, as the attachments hanging over the
 *   box's top do, is cut only at its own edge. A part carried past it in that frame
 *   cuts it too, so it comes out from behind that part, as the field does behind the
 *   leaf leaving the corner, rather than showing under it. A new part holding one
 *   placed against the window has its parts revealed one by one, as a part holding one
 *   is never carried whole.
 *
 * Translation and clips are animated through registered properties so they paint
 * together. Direct translate or clip-path animations can advance independently on the
 * compositor and leave content outside its focus ring despite identical clocks.
 * Translation's consumer stays in ordinary style: Firefox can composite even a
 * constant translate keyframe that reads an animated property. Restore that temporary
 * declaration when its part stops moving, retaining it across a reversal.
 *
 * Every change carries what it moved, so the eye follows it, whether the user made it,
 * as a press or a send does, owning what it sets going until that rendering settles, or
 * news made it, as an answer arriving does. The user asked for news to slide into place
 * rather than jump. Rejected: showing each part news moved where it now stands, with
 * only the box's outline following, which moved every turn above an arriving answer up
 * the panel's view in one frame. Where news may move a part is still the holds' to
 * decide (browser/AGENTS.md, "The page holds still under the user's aim"); the carry
 * only draws the way there, and tests/shift_watch.js judges the step it draws ("Carries
 * of a step"). Typing is the exception: a key changes the box in the frame it lands, as
 * it changes a textarea sized to its words, since the words the user is editing are the
 * key subject. A typing change travels only when the box shrinks upward from its foot
 * while its top and start edges stay put and every text field inside it keeps its start
 * corner and scroll state (such as removing a line in a top-anchored comment box or in
 * a top-anchored margin card's reply field), so all words stay stationary and only the
 * box's bottom edge closes up behind them. Where the foot stays and the top moves down
 * (the floating panel or a box held at the window's foot), where another text field
 * shifts, or where a field stops scrolling, the change lands in one frame. The user approved keeping the foot-closing glide where only
 * the bottom moves, and landing in one frame where the bottom stays and the words move.
 * Rejected: gliding the panel's words down on Backspace, which felt slow because the
 * edited words are the key subject and required extra per-line split-carry compensation;
 * and gliding the panel's top edge while the words jumped into place, which disconnected
 * the words from the box's edge.
 *
 * A change arriving during the tween starts each part from where it is drawn then. A
 * part placed against the window, as the attachment shelf is, moves with no ancestor's
 * transform, so a part holding one is never carried whole: its parts are placed one by
 * one. The motion is presentation only: each part's layout is where it stands from the
 * change on, and a part's motion ends with the tween, so nothing it leaves behind needs
 * undoing. Each part's motion plays through motion.js's `playMotion`, so reduced motion
 * and the presentation boundary are answered there: while motion does not play, each
 * reading takes the box as it stands, and a user asking for stillness mid-tween
 * finishes what is moving.
 *
 * Every reading is taken in the box's own plane: a box the page's scroll or its
 * placement carries whole is read from the edges that hold it (`held`), so only a change
 * of its layout moves anything. A box a placement stands (`placement`) is read once that
 * placement has stood it, since a change of the box's height can move it too, as a line
 * taking it past the window's foot holds it by that foot: the change asks the placement
 * first, and the placement's landing reads it (`placed`). Read first, the box would set
 * out for where its old placement stood it and turn back a frame later. A change of
 * widths alone, as a comment box's words widening it make, moves nothing a placement
 * stands by, so it is read at once.
 *
 * A send is the user's change joining a stream ("send" from `theirs()`, read where
 * the stream starts from with `stream`), and news joins it as the agent's turn, in
 * each scroller whose content it changed (`joins`). What
 * the box shows above its field then moves as one stream sliding up to take the new
 * turn: a scroller's content, every child of it, is carried from where it was drawn,
 * when the send began or at the last reading before the news, a send's own scroll
 * included, so the new turn comes up at the scroller's foot while every turn above it
 * rides up with the name over them. A part new to the box, as a view the send
 * opens is, rises with the box's top edge out of the box's old outline rather than
 * being uncovered in place, while one standing inside that outline, as a reply field
 * taking the row's seat, is revealed there; a part news adds is revealed where it
 * stands.
 * The user asked for this: a
 * stream that slides up to take the new message, its header moving with it. A box
 * stuck to the scroller's edge rides as a scroll that far back would stick it
 * (`streamContent`). While the
 * content rides, the scroller's end stays where its layout puts it
 * (scrolling.js, `contentRides`), and its scroll is anchored to nothing, so neither
 * a landing at its end nor the browser's scroll anchoring chases the ride, and a reading
 * meanwhile, news included, carries the ride on from where it is drawn. Only the
 * send's own scroll rides: any other, such as the user's wheel, and any scroll during a
 * ride move the content as a scroll does, and the next reading starts from where they
 * left it (`sendScrolls`). Rejected:
 * scrolling the scroller through the ride on its own clock after its box has already
 * grown, so a card's new turn's head jumps into view before its words slide; every
 * landing during the ride would also stop it.
 *
 * The platform's own way to move a layout change, a view transition, draws the old
 * state as a picture, sends every press to the root while it runs, and abandons a
 * running one when the next change starts, as each keystroke would; here every part
 * stays live and pressable, which takes reading where each was drawn. */
import { inlineStyle, keeps } from "../lib/keeps.js";
import { motionPlays, playMotion } from "./motion.js";
import { motionEasing, motionTime } from "../lib/motion-timing.js";
import { TEXT_FIELD } from "./control-selectors.js";
import { VISIBLE_FOCUS_MARKS, flushFocusPaint, onUserInput } from "./focus.js";
import { afterSettling } from "../base/rendering.js";
import { nextRender, sizeObserver } from "../lib/frame-pass.js";
import { contentRides, laidOutHeight } from "./scrolling.js";
import { scrollsBy, userScrollport } from "./geometry.js";
import { shifted } from "./rect.js";

// The boxes that stick to `scroller`'s own edges: its sticky descendants outside any
// scroller it holds, since a box inside one of those sticks to that one.
/** @param {Element} scroller @returns {Generator<Element>} */
function* stickers(scroller) {
  const walk = document.createTreeWalker(scroller, NodeFilter.SHOW_ELEMENT, {
    acceptNode: (node) => {
      if (node instanceof SVGElement) return NodeFilter.FILTER_REJECT;
      const style = getComputedStyle(/** @type {Element} */ (node));
      if (style.display === "none") return NodeFilter.FILTER_REJECT;
      if (style.position === "sticky") return NodeFilter.FILTER_ACCEPT;
      return scrollsBy(style) ? NodeFilter.FILTER_REJECT : NodeFilter.FILTER_SKIP;
    },
  });
  for (let node = walk.nextNode(); node; node = walk.nextNode())
    yield /** @type {Element} */ (node);
}

/** @typedef {import("../base/box.js").Box} Box
 * @typedef {keyof Box} Edge
 * @typedef {[number, number]} Offset
 * @typedef {[number, number, number, number]} Insets
 * @typedef {{element: Element, style: CSSStyleDeclaration, box: Box, window: boolean,
 * parts: Part[], scrolls: boolean, whole: boolean, holdsWindow: boolean}} Part
 * @typedef {{from: Box, to: Box, carries?: [Edge | null, Edge | null], frames?: boolean,
 * revealed?: boolean, gaveUp?: number}} Moving
 * @typedef {{child: Element, top: number, scroll: number}} StreamStart
 * @typedef {{child: Element, from: number, to: number}} Stream
 * @typedef {(element: Element | null) => Offset} Carried
 * @typedef {{duration: number, easing: string}} Timing
 * @typedef {{x: "left" | "right", y: "top" | "bottom"}} Held
 * @typedef {{edges: Held, x: number, y: number}} Kept
 * @typedef {{x: number, y: number, kept: Kept | null}} Stood
 * @typedef {{held: () => Held | null, place: () => boolean}} Placement */

// The registered property (base.css) a carried part's `translate` reads while it
// travels, which tells a reader of the motions under way that the part is moving rather
// than being cut or faded (readings/user-place.js, `slides`).
export const CARRY = "--lf-box-carry";

// Whose change it is, one clock for every box, since an input anywhere is the user's:
// their key, press or typing owns what it sets going until that rendering settles
// (base/rendering.js, `afterSettling`), so changes to a box meanwhile are theirs, and what
// changes it after, such as an answer arriving, is news. News landing before the
// gesture's rendering settles, a reading back within a frame or two, is taken as
// theirs. Typing is told apart, since the field it types in must not move under it.
// Activation is a new gesture too: a held press can settle before its click.
/** @type {"typing" | "press" | null} */
let gesture = null;
let gestures = 0;
let gestureAt = 0;
/** @param {Event} event */
function beginGesture(event) {
  if (!["keydown", "pointerdown", "input", "touchstart", "click"].includes(event.type))
    return;
  gesture = event.type === "input" ? "typing" : "press";
  gestureAt = performance.now();
  const own = ++gestures;
  afterSettling(() => {
    if (gestures === own) gesture = null;
  });
}
let listening = false;
function listen() {
  if (listening) return;
  listening = true;
  onUserInput(beginGesture);
  window.addEventListener("click", beginGesture, { capture: true, passive: true });
}

// The parts of every box a placement stands are observed by one observer, made as
// this module loads, which asks each box's placement first for a change of a part's
// height (`changed`, `placed`). The placement
// lands in this delivery, so it may move the box but not resize the box or anything
// holding it: another observer of that box, delivered before this one or at a shallower
// depth, would miss the new size, and the browser reports that as a loop. A placement
// whose fit would change a size makes that change in the next frame, before layout.
// It is the only observer that asks the comment box's placement for a change of the
// open box's size: that box's watch leaves the box it follows to it
// (annotations/annotation-overlay/composing/floating-response.js). The card's watch, Floating UI's
// `autoUpdate` with its `elementResize`, asks too, so the order observers are made in
// still matters there. We could consider, in future, giving the card's watch the
// comment box's.
/** @type {WeakMap<Element, (parts: Element[]) => void>} */
const readers = new WeakMap();
const placedParts = sizeObserver((entries) => {
  /** @type {Map<(parts: Element[]) => void, Element[]>} */
  const changes = new Map();
  for (const { target } of entries) {
    const read = readers.get(target);
    if (read) changes.set(read, [...(changes.get(read) ?? []), target]);
  }
  for (const [read, parts] of changes) read(parts);
});

// How far a lift of the theme's (`--lf-raise-N`, styles/tokens.css) paints past the box it raises,
// cast as a filter's drop shadow: its drop, and twice its blur, which a filter takes as
// the deviation of its Gaussian, so the shadow has faded to nothing seen by then. Read
// off `element`, where the theme registers them as lengths. Cut at the drop and one
// blur, the shadow stopped in a step.
/** @param {Element} element @param {number} level */
const liftReach = (element, level) => {
  const lift = getComputedStyle(element);
  const drop = Number.parseFloat(lift.getPropertyValue(`--lf-raise-${level}-drop`));
  const blur = Number.parseFloat(lift.getPropertyValue(`--lf-raise-${level}-blur`));
  return drop + 2 * blur;
};

/** @param {number} a @param {number} b */
const near = (a, b) => Math.abs(a - b) < 0.5;
/** @param {Box} rect @returns {Box} */
const boxOf = (rect) => ({
  left: rect.left,
  top: rect.top,
  right: rect.right,
  bottom: rect.bottom,
});
/** @param {Box} box */
const width = (box) => box.right - box.left;
/** @param {Box} box */
const height = (box) => box.bottom - box.top;
/** @param {Box} a @param {Box} b */
const same = (a, b) =>
  near(a.left, b.left) &&
  near(a.top, b.top) &&
  near(a.right, b.right) &&
  near(a.bottom, b.bottom);
/** @param {Box} from @param {Box} to @param {number} progress @returns {Box} */
const between = (from, to, progress) => ({
  left: from.left + (to.left - from.left) * progress,
  top: from.top + (to.top - from.top) * progress,
  right: from.right + (to.right - from.right) * progress,
  bottom: from.bottom + (to.bottom - from.bottom) * progress,
});
/** A box's corner radii, top-left, top-right, bottom-right and bottom-left, the order
 * `inset()` rounds them in. A box inside a frame is square at the corners it doesn't
 * share with the frame (browser/AGENTS.md, "Visual treatment carries meaning"), so an
 * outline drawn for it keeps each corner's own rounding.
 * @typedef {readonly number[]} Radii */
/** @type {Radii} */
const SQUARE = [0, 0, 0, 0];
/** @param {Radii} radii */
const roundOf = (radii) => radii.map((corner) => `${corner}px`).join(" ");
/** @param {Insets} sides @param {Radii} [radii] */
const insetOf = ([top, right, bottom, left], radii = SQUARE) =>
  `inset(${top}px ${right}px ${bottom}px ${left}px round ${roundOf(radii)})`;
/** @param {readonly number[]} sides @param {Radii} [radii] @returns {Keyframe} */
const clipFrame = (sides, radii = SQUARE) => ({
  clipPath: `inset(var(--lf-box-cut) round ${roundOf(radii)})`,
  "--lf-box-cut": sides.map((side) => `${side}px`).join(" "),
});
/** @param {CSSStyleDeclaration} style @returns {Radii} */
const radiiOf = (style) =>
  [
    style.borderTopLeftRadius,
    style.borderTopRightRadius,
    style.borderBottomRightRadius,
    style.borderBottomLeftRadius,
  ].map((corner) => Number.parseFloat(corner) || 0);
/** @param {string} color */
const seeThrough = (color) => /^(transparent|rgba\(.*,\s*0\))$/.test(color);
/** @param {CSSStyleDeclaration} style */
const paints = (style) =>
  !seeThrough(style.backgroundColor) ||
  style.backgroundImage !== "none" ||
  style.boxShadow !== "none" ||
  ["top", "right", "bottom", "left"].some(
    (side) => Number.parseFloat(style.getPropertyValue(`border-${side}-width`)) > 0,
  );
/** @param {CSSStyleDeclaration} style */
const outlines = (style) =>
  style.outlineStyle !== "none" && Number.parseFloat(style.outlineWidth) > 0;
// The ring `element` wears: its own outline, or the one on the box laid over it, its
// ::after, where something it holds would cover its own (surfaces.css, "A focused box
// whose band something would cover"). That box stands inset from the element's edge
// alike on every side, so `outside` is how far it reaches past that edge.
/** @typedef {{style: CSSStyleDeclaration, pseudo: string | null, outside: number}} Ring */
/** @param {Element} element @param {CSSStyleDeclaration} style @returns {Ring | null} */
const ringOf = (element, style) => {
  if (outlines(style)) return { style, pseudo: null, outside: 0 };
  const over = getComputedStyle(element, "::after");
  if (over.content === "none" || !outlines(over)) return null;
  return {
    style: over,
    pseudo: "::after",
    outside: -(Number.parseFloat(over.top) || 0),
  };
};

// root: the element whose parts move, the box among them, and only what moves with the
// box: a part with a job of its own beside it, such as a grip whose clip leaves its
// middle open to presses, stands outside it, since a cut would replace that clip. box:
// the part the surface draws. surface: the class of the surface's layer (`ground`),
// which the caller stands behind the box in the box's plane, and whose rule places it
// reaching past every outline the box can travel through, against which its cuts are
// measured, and colours its ring and fill (`--lf-box-ring`, `--lf-box-fill`,
// chrome.css). lift: the theme's lift (`--lf-raise-N`) whose shadow the surface casts.
// outset: how far the surface's ring stands outside the box, 1 for a ring around it, 0
// for one drawn inside its edge as a border is. A box fixed in the window, as the panel
// is, gives its owner's `observer`, which reads the box again (`follow`) when any part
// changes size. A box a placement stands gives that `placement` instead (floating.js,
// `floatingPlacement`), and the motion observes its parts itself. held(): the root's
// edges that hold it in its plane, or null while no placement stands it. place(): asks
// for the placement the box's size now asks for, true where one will land, whose
// landing stands the box through `placed` and then reads it.
/** @param {{
 * root: HTMLElement, box: HTMLElement, surface: string, lift: number, outset: number,
 * observer?: ResizeObserver, placement?: Placement,
 * }} options */
export function boxMotion({
  root,
  box,
  surface: surfaceClass,
  lift,
  outset,
  observer: given,
  placement,
}) {
  const held = () => placement?.held() ?? null;
  const observer = given ?? placedParts;
  // A change the placement answers is read in its landing (`placed`). A placement
  // stands the box by the heights of the parts it read: their widths are its own to
  // set, or grow inside the room it gave them, as a comment box's words widen it. So a
  // change that leaves each changed part as tall as it was read is read where the box
  // stands, and a part not read yet, such as an attachment hung over the box, asks the
  // placement.
  /** @param {Element[]} parts */
  const changed = (parts) => {
    const widths = parts.every((part) => {
      const was = rests?.get(part);
      return (
        was !== undefined && near(height(was), part.getBoundingClientRect().height)
      );
    });
    if (widths || !placement?.place()) follow();
  };
  listen();
  // The surface: a ring and a fill inside it, cut to the box's outline, under one
  // shadow, and a ring a part of the box wears, drawn here only while the box moves,
  // in that ring's own colour, since no transform draws a ring changing size.
  /** @param {string} name */
  const layer = (name) => {
    const node = document.createElement("div");
    node.className = name;
    return node;
  };
  const room = layer(`lf-box-ground ${surfaceClass}`);
  room.setAttribute("aria-hidden", "true");
  const ring = layer("lf-box-ring");
  const fill = layer("lf-box-fill");
  const ringLayer = layer("lf-box-moving-ring");
  const ringFill = layer("lf-box-fill");
  room.append(ring, fill, ringLayer, ringFill);
  const shadowReach = () => liftReach(room, lift);
  // Each layer, how far past the outline it is cut, and what it paints besides.
  /** @returns {[HTMLElement, number, string][]} */
  const surface = () => [
    [room, shadowReach(), `filter: drop-shadow(var(--lf-raise-${lift})); `],
    [ring, outset, ""],
    [fill, outset - 1, ""],
  ];
  // Whether this box's send is the gesture under way (`stream`): the gesture's number.
  let sent = -1;
  const theirs = () => (gesture !== null && sent === gestures ? "send" : gesture);
  // Each part's box as its layout placed it at the last reading, in the window.
  /** @type {Map<Element, Box> | null} */
  let rests = null;
  // The root's box when the readings kept were taken, in the window. A box anchored in
  // the page moves with the page's scroll, and a placement can carry it whole, as
  // dragging it does; neither is a change of its layout. So every reading kept is moved
  // first as far as the edges holding the root moved since (`rebase`), and a box held
  // by its foot that grows at its top reads as growing, not as moving.
  /** @type {Box | null} */
  let frame = null;
  // Where the box was drawn a moment ago, which the next reading draws it from
  // (`drawnAt`).
  /** @type {Box | null} */
  let drawnFrom = null;
  // The timing of the last reading, which a send's scroll reads again with (`stream`).
  /** @type {Timing | null} */
  let timing = null;
  // How tall each scroller's content stood in its layout at the last reading, which
  // tells news that changed what a scroller holds from news that changed only the box
  // around it (`joins`). Its scroll height would count a ride's drawing, and follow the
  // box where the content is shorter than it.
  /** @type {WeakMap<Element, number>} */
  const contentHeights = new WeakMap();
  // Each part moving, from the box it was drawn at to its rest, on one clock.
  /** @type {Map<Element, Moving>} */
  let motions = new Map();
  /** @type {Animation[]} */
  let running = [];
  // Folding finishes the change of size while the compact object is still travelling.
  // Keep that path here too when a new gesture interrupts it: the next motion starts
  // from the shape on screen, not the rectangle a simultaneous resize would draw.
  let shapeUntil = 1;
  let rtl = false;
  // Where each scroller's content stands while no ride carries it, in the window, read
  // by one of its children, and the scroller's scroll then: where it was drawn when a
  // send began (`stream`), then where each reading's ride takes it, and where each
  // scroll not the send's takes it (`keepScroll`). The send's stream starts from there.
  /** @type {Map<Element, StreamStart>} */
  let streamFrom = new Map();
  // Each scroller's content riding a stream, by that child, from where it was drawn to
  // where it stands, on the clock every part shares.
  /** @type {Map<Element, Stream>} */
  let streams = new Map();
  let stopStreaming = new AbortController();
  // The scrollers a wheel has turned in since the send began.
  /** @type {WeakSet<Element>} */
  let wheeled = new WeakSet();
  // Whether a scroll of `scroller` now is the send's, which its content rides: one made
  // while the send's rendering lasts, before a wheel turns in the scroller, and while
  // no ride carries the content. Every way the user scrolls but a wheel starts a
  // gesture, after which `theirs()` no longer says "send"; a wheel starts none. A
  // scroll during a ride moves the content as any scroll does: ridden, the scroll
  // Firefox makes as the shrinking carry gives up its extent restarted the ride every
  // frame.
  /** @param {Element} scroller */
  const sendScrolls = (scroller) =>
    theirs() === "send" &&
    !wheeled.has(scroller) &&
    !(
      streams.has(scroller) &&
      (running[0]?.effect?.getComputedTiming().progress ?? 1) < 1
    );
  // How far each editor had scrolled its words before the change being read: taken at
  // each reading, again as each press or key begins, and as the field opens an edit
  // (`lf-before-edit`, annotations/composing/text-field.js), since a field scrolls as it is typed
  // in without changing size, and paste or dictation edit it with no key.
  /** @type {Map<Element, number>} */
  let fieldScrolls = new Map();
  const noteFieldScrolls = () => {
    for (const field of fieldScrolls.keys()) fieldScrolls.set(field, field.scrollTop);
  };
  // An `input` reports an edit already made, so it is too late.
  onUserInput((event) => {
    if (event.type !== "input") noteFieldScrolls();
    if (
      event.type === "keydown" &&
      /** @type {KeyboardEvent} */ (event).key === "Tab" &&
      streams.size > 0
    )
      finishRide();
  });
  // A control in riding content is drawn away from where its layout stands it, and Tab
  // scrolls the control it focuses into view by where it is drawn, before `focusin`
  // fires: the scroll would take the content past the control's place, and read as
  // the user's own scroll, which takes New reply away (thread-card.js, `#sawAnswer`).
  // So a Tab during a ride finishes the motion first, as a user asking for stillness
  // mid-tween does, and the browser scrolls by layout. A pointer press keeps the ride:
  // it aims where things are drawn, and finishing would move its target from under it.
  const finishRide = () => {
    if ((running[0]?.effect?.getComputedTiming().progress ?? 1) >= 1) return;
    for (const animation of running) animation.finish();
  };
  root.addEventListener("lf-before-edit", noteFieldScrolls, { passive: true });
  // Nothing stands the box where the next reading could move it from, such as a box
  // no placement stands yet: that reading takes it as it stands.
  const forget = () => {
    rests = null;
  };
  // The window changed size: the next reading takes the box as it stands, rather than
  // trail the window's edge by a tween.
  addEventListener("resize", forget);
  // Moves every reading kept, and what is moving, as far as the plane carried the box.
  /** @param {number} dx @param {number} dy */
  function carryReadings(dx, dy) {
    if (near(dx, 0) && near(dy, 0)) return;
    if (rests)
      rests = new Map(
        [...rests].map(([element, rest]) => [element, shifted(rest, dx, dy)]),
      );
    for (const moving of motions.values()) {
      moving.from = shifted(moving.from, dx, dy);
      moving.to = shifted(moving.to, dx, dy);
    }
    for (const then of streamFrom.values()) then.top += dy;
    for (const riding of streams.values()) {
      riding.from += dy;
      riding.to += dy;
    }
  }
  // A scroll not the send's moves a scroller's content as any scroll does: where that
  // content stands, and the ride carrying it, move with it (`streamFrom`).
  /** @param {Element} scroller */
  function keepScroll(scroller) {
    const then = streamFrom.get(scroller);
    if (!then) return;
    const dy = then.scroll - scroller.scrollTop;
    then.scroll = scroller.scrollTop;
    then.top += dy;
    const riding = streams.get(scroller);
    if (!riding) return;
    riding.from += dy;
    riding.to += dy;
  }
  // Records where each scroller's content stands at the end of a reading, by its first
  // child shown, so news that the next reading finds has moved it rides from there
  // (`streamContent`). A scroller already riding stands where its ride ends.
  /** @param {Element[]} scrollers */
  function standStreams(scrollers) {
    streamFrom = new Map(
      scrollers.flatMap((scroller) => {
        const riding = streams.has(scroller) && streamFrom.get(scroller);
        if (riding) return [[scroller, riding]];
        const child = [...scroller.children].find((node) => node.checkVisibility());
        if (!child) return [];
        const top = child.getBoundingClientRect().top - carriedBy(0)(child)[1];
        return [[scroller, { child, top, scroll: scroller.scrollTop }]];
      }),
    );
  }
  // Carries every reading kept as far as the edges holding the root moved since
  // (`frame`), and returns the root's box.
  function rebase() {
    const at = boxOf(root.getBoundingClientRect());
    const edges = held();
    const dx = frame && edges ? at[edges.x] - frame[edges.x] : 0;
    const dy = frame && edges ? at[edges.y] - frame[edges.y] : 0;
    frame = at;
    carryReadings(dx, dy);
    return at;
  }
  /** @param {Box} from @param {Box} to @param {number} progress */
  const interpolate = (from, to, progress) => {
    const rect = between(from, to, progress);
    const shape = Math.min(1, progress / shapeUntil);
    const w = width(from) + (width(to) - width(from)) * shape;
    const h = height(from) + (height(to) - height(from)) * shape;
    // A fold gathers the box into the leaf at its row's end, so the shape holds that
    // edge as it shrinks.
    if (rtl) rect.right = rect.left + w;
    else rect.left = rect.right - w;
    rect.top = rect.bottom - h;
    return rect;
  };
  /** @type {Map<Element, {value: string, priority: string}>} */
  const translations = new Map();
  /** @param {Element} element */
  const restoreTranslation = (element) => {
    const declared = translations.get(element);
    if (!declared) return;
    inlineStyle(element).setProperty("translate", declared.value, declared.priority);
    translations.delete(element);
  };
  /** @param {Set<Element>} [keep] */
  const restoreTranslations = (keep = new Set()) => {
    for (const element of translations.keys())
      if (!keep.has(element)) restoreTranslation(element);
  };
  /** @type {Set<Element>} */
  let observed = new Set();
  // The parts read whole, whose insides no reading reads.
  /** @type {WeakSet<Element>} */
  let wholes = new WeakSet();
  /** @param {Element} node */
  const insideWhole = (node) => {
    for (let up = node.parentElement; up && up !== root; up = up.parentElement)
      if (wholes.has(up)) return true;
    return false;
  };

  // The nearest carrier's global offset includes every carrying ancestor: each
  // nested translation subtracts its parent's offset, so the local offsets telescope.
  /** @param {number} progress @returns {Carried} */
  function carriedBy(progress) {
    /** @type {Map<Element, Offset>} */
    const offsets = new Map();
    return (element) => {
      for (let up = element; up && up !== root; up = up.parentElement) {
        const moving = motions.get(up);
        if (!moving?.carries) continue;
        let offset = offsets.get(up);
        if (!offset) {
          const {
            from,
            to,
            carries: [x, y],
          } = moving;
          const now = between(from, to, progress);
          offsets.set(up, (offset = [x ? now[x] - to[x] : 0, y ? now[y] - to[y] : 0]));
        }
        return offset;
      }
      return [0, 0];
    };
  }

  // A part, with its box as its layout places it and what decides how it moves.
  /** @param {Element} element @param {Part[]} into @param {Carried} carried */
  function read(element, into, carried) {
    // The surface draws the box, and is no part of it.
    if (element === room) return;
    const style = getComputedStyle(element);
    if (style.display === "contents") {
      for (const child of element.children) read(child, into, carried);
      return;
    }
    if (!element.checkVisibility()) return;
    // CSS-anchored surfaces already follow their anchor's painted position. Reading
    // that travel as a layout change would retarget the anchor on every frame.
    if (style.positionAnchor.startsWith("--")) return;
    const [dx, dy] = carried(element);
    /** @type {Part} */
    const part = {
      element,
      style,
      box: shifted(boxOf(element.getBoundingClientRect()), -dx, -dy),
      window: style.position === "fixed",
      parts: [],
      scrolls: userScrollport(style.overflowX) || userScrollport(style.overflowY),
      whole: false,
      holdsWindow: false,
    };
    // The motion owner exposes its own parts, even when its host is a custom element.
    // Descendant widgets keep their independent rendering opaque.
    part.whole =
      (element !== root && element.localName.includes("-")) ||
      element instanceof SVGElement ||
      part.scrolls ||
      element.childElementCount === 0 ||
      [...element.childNodes].some(
        (node) => node.nodeType === Node.TEXT_NODE && node.textContent?.trim(),
      );
    if (!part.whole)
      for (const child of element.children) read(child, part.parts, carried);
    part.holdsWindow = part.parts.some((inner) => inner.window || inner.holdsWindow);
    if (part.whole) wholes.add(element);
    into.push(part);
  }

  // Where each part of the last reading is drawn now, mid-tween or at rest: its own
  // motion's box, or its rest moved as far as the parts carrying it are. A part still
  // being revealed has none: it is still new.
  /** @param {number} progress @param {Carried} carried @param {Map<Element, Box>} rests */
  function drawn(progress, carried, rests) {
    const at = new Map();
    for (const [element, rest] of rests) {
      const moving = motions.get(element);
      if (moving?.revealed && progress < 1) continue;
      at.set(element, {
        from: moving
          ? (element === box ? interpolate : between)(moving.from, moving.to, progress)
          : shifted(rest, ...carried(element)),
        rest,
      });
    }
    return at;
  }

  // The observer reads the box again when any part read changes size, and reads a part
  // it starts observing, so a part arriving without moving any part already read, as an
  // attachment hung over the box does, is read at once, and the next change carries it
  // from where it shows. Observing starts in the next frame, since a part observed
  // while the observer delivers would be read in that same delivery, which the browser
  // reports as a loop.
  /** @type {Set<Element>} */
  const arrived = new Set();
  let watching = 0;
  const watch = () => {
    watching ||= nextRender(() => {
      watching = 0;
      const parts = new Set([box, ...(rests?.keys() ?? []), ...arrived]);
      arrived.clear();
      for (const element of observed)
        if (!parts.has(element)) observer.unobserve(element);
      for (const element of parts) {
        readers.set(element, changed);
        if (!observed.has(element)) observer.observe(element);
      }
      observed = parts;
    });
  };
  new MutationObserver((records) => {
    for (const record of records)
      for (const node of record.type === "childList"
        ? record.addedNodes
        : [record.target])
        if (node instanceof Element && !insideWhole(node)) arrived.add(node);
    watch();
  }).observe(root, { subtree: true, childList: true, attributeFilter: ["hidden"] });

  // The tween a change of layout travels on, the box's own unless its caller names
  // another (`--lf-motion-box-resize`, chrome.css).
  /** @param {Partial<Timing>} [timing] @param {boolean} [compact] */
  function follow(
    {
      duration = motionTime("--lf-motion-box-resize", box),
      easing = motionEasing("--lf-motion-ease", box),
    } = {},
    compact = false,
  ) {
    // A box no placement stands has nothing to move from.
    if (placement && !held()) return forget();
    // A send hands focus back with `cause: "return"`, whose marks otherwise wait for
    // `nextRender` — after a send's scroll or placement reads rings and field geometry.
    if (theirs() === "send" || drawnFrom) flushFocusPaint();
    timing = { duration, easing };
    rebase();
    if (drawnFrom) {
      rests = new Map([[box, drawnFrom]]);
      motions = new Map();
      drawnFrom = null;
    }
    // A scroll made in a frame's callbacks, as a landing makes one, fires its event
    // only in the next frame, so this reading can come first: it takes in any scroll
    // not the send's by the rule its event would apply.
    for (const scroller of streamFrom.keys())
      if (!sendScrolls(scroller)) keepScroll(scroller);
    const progress = running[0]?.effect?.getComputedTiming().progress ?? 1;
    const carried = carriedBy(progress);
    /** @type {Part[]} */
    const parts = [];
    wholes = new WeakSet();
    read(root, parts, carried);
    /** @type {Map<Element, Box>} */
    const next = new Map();
    /** @type {Element[]} */
    const scrollers = [];
    /** @param {Part} part */
    const note = (part) => {
      next.set(part.element, part.box);
      if (part.scrolls && !part.element.matches(TEXT_FIELD))
        scrollers.push(part.element);
      part.parts.forEach(note);
    };
    parts.forEach(note);
    watch();
    /** @type {Set<Element>} */
    const changed = new Set();
    for (const scroller of scrollers) {
      const height = laidOutHeight(scroller);
      if (height !== contentHeights.get(scroller)) changed.add(scroller);
      contentHeights.set(scroller, height);
    }
    // A send's scroll moves a scroller's content without changing any part's layout,
    // as in a view already at its cap: that content still rides. Every other scroll
    // has been taken in.
    const scrolled = [...streamFrom].some(
      ([scroller, then]) =>
        scroller.contains(then.child) && !near(scroller.scrollTop, then.scroll),
    );
    // Nothing's layout changed, as when the observer reads a part it starts observing:
    // whatever moves keeps moving.
    if (
      !scrolled &&
      rests?.size === next.size &&
      [...next].every(([element, at]) => {
        const rest = rests?.get(element);
        return rest !== undefined && same(rest, at);
      })
    )
      return;
    for (const scroller of streams.keys()) contentRides(scroller, false);
    for (const animation of running) animation.cancel();
    running = [];
    // A box not drawn at all, as in print, has nothing to move, and its next reading
    // takes it as it stands.
    const boxAt = next.get(box);
    if (!boxAt) {
      restoreTranslations();
      rests = null;
      motions = new Map();
      streams = new Map();
      return;
    }
    const gesture = theirs();
    // A turn joining the stream the box shows, the user's send or news, carries each
    // scroller's content from where it was drawn (`streamContent`); a press or a key
    // shows it where its scroll puts it. So does news that left a scroller's content as
    // it stood and changed only the box around it, as a picture pasted from a menu,
    // which comes with no key, opens a band under a thread's view: carried, the
    // thread's messages stood where they were drawn, under the view's new foot, and
    // hid the message being answered until the ride ended.
    /** @param {Element} scroller */
    const joins = (scroller) =>
      gesture === "send" || (gesture === null && changed.has(scroller));
    const boxStyle = getComputedStyle(box);
    const startEdge = boxStyle.direction === "rtl" ? "right" : "left";
    // The first reading, and any while motion does not play, is taken as it stands.
    // Typing also lands in one frame unless the box's foot rises while its top and
    // start edges stay put and every text field keeps its start corner and scroll
    // state, leaving all edited words stationary.
    const previous = motionPlays() && rests ? drawn(progress, carried, rests) : null;
    const drawnBox = previous?.get(box)?.from;
    const fields = [...next].filter(([element]) => element.matches(TEXT_FIELD));
    const closes =
      drawnBox &&
      boxAt.bottom < drawnBox.bottom - 0.5 &&
      near(boxAt.top, drawnBox.top) &&
      near(boxAt[startEdge], drawnBox[startEdge]) &&
      fields.every(([field, at]) => {
        const wasAt = previous?.get(field)?.from;
        const gaveUpScroll =
          (fieldScrolls.get(field) ?? 0) > 0.5 &&
          field.scrollHeight <= field.clientHeight;
        return (
          wasAt &&
          near(at.top, wasAt.top) &&
          near(at[startEdge], wasAt[startEdge]) &&
          !gaveUpScroll
        );
      });
    const was = gesture === "typing" && !closes ? null : previous;
    // A part holding parts of its own that was growing is drawn at a size of its own,
    // so its parts are placed again from where each is drawn.
    const framed = new Set(
      [...motions].filter(([, moving]) => moving.frames).map(([element]) => element),
    );
    // A stream's content mid-ride starts the next reading from where it is drawn.
    const streamed = new Map();
    if (progress < 1)
      for (const [scroller, { child, from, to }] of streams)
        streamed.set(scroller, { child, top: from + (to - from) * progress });
    streams = new Map();
    const moved = motions;
    motions = new Map();
    rests = next;
    const scrolledFrom = fieldScrolls;
    fieldScrolls = new Map(
      [...rests.keys()]
        .filter((element) => element.matches(TEXT_FIELD))
        .map((element) => [element, element.scrollTop]),
    );

    const space = boxOf(room.getBoundingClientRect());
    // An outline grown past a rounded corner rounds by as much more, as the browser
    // draws a ring; a square corner stays square.
    /** @param {Box} at @param {number} grow @param {Radii} radii @returns {[Insets, Radii]} */
    const outline = (at, grow, radii) => [
      [
        at.top - space.top - grow,
        space.right - at.right - grow,
        space.bottom - at.bottom - grow,
        at.left - space.left - grow,
      ],
      radii.map((corner) => (corner > 0 ? Math.max(0, corner + grow) : 0)),
    ];
    const boxRadii = radiiOf(boxStyle);
    for (const [layer, reach, paint] of surface())
      keeps(
        layer,
        "style",
        `${paint}clip-path: ${insetOf(...outline(boxAt, reach, boxRadii))}`,
      );
    const previousBox = was?.get(box);
    if (!was || !previousBox) {
      restoreTranslations();
      standStreams(scrollers);
      return;
    }
    const boxFrom = previousBox.from;
    shapeUntil = compact ? 0.55 : 1;
    rtl = boxStyle.direction === "rtl";
    // Every part moves on one clock, through the one door for motion; it plays here,
    // since this reading found that it does. A fresh gesture-driven move anchors that
    // clock to when its gesture began (`gestureAt`), so the first painted frame after a
    // send or press is already moving rather than frozen at progress 0; cap the head
    // start at one frame so slower prep (such as a comment send opening its card) still
    // emerges smoothly.
    const timeline = document.timeline.currentTime;
    const origin =
      progress === 1 &&
      gesture !== null &&
      gesture !== "typing" &&
      typeof timeline === "number" &&
      Number.isFinite(timeline)
        ? Math.max(gestureAt, timeline - 16)
        : null;
    /** @param {Element} element @param {Keyframe[]} keyframes @param {string | null} [pseudoElement] */
    const start = (element, keyframes, pseudoElement = null) => {
      const animation = playMotion(element, keyframes, {
        duration,
        easing,
        pseudoElement,
      });
      if (animation) running.push(animation);
      return animation;
    };
    /** @param {Box} from @param {Box} to @param {number} grow @param {Radii} radii @param {boolean} [compact] */
    const contour = (from, to, grow, radii, compact = false) => {
      const frames = [clipFrame(...outline(from, grow, radii))];
      if (compact)
        frames.push({
          ...clipFrame(...outline(interpolate(from, to, shapeUntil), grow, radii)),
          offset: shapeUntil,
        });
      frames.push(clipFrame(...outline(to, grow, radii)));
      return frames;
    };
    /** @param {Element} element @param {string} property @param {string} value @param {string | null} [pseudo] */
    const hold = (element, property, value, pseudo = null) =>
      start(element, [{ [property]: value }, { [property]: value }], pseudo);
    // Each element whose ring the tween stands in for: the box, and each part it
    // resizes. A ring that comes back on one's ::after waits for the tween's end.
    /** @type {Set<Element>} */
    const ringWaits = new Set();
    const translated = new Set();
    /** @param {Element} element @param {number} dx @param {number} dy */
    const move = (element, dx, dy) => {
      // From/to stay in window coordinates; nested translations are relative to the
      // nearest carrying ancestor, so their local offsets add to this global one.
      const [carriedX, carriedY] = carriedBy(0)(element.parentElement);
      dx -= carriedX;
      dy -= carriedY;
      if (!translations.has(element))
        translations.set(element, {
          value: inlineStyle(element).getPropertyValue("translate"),
          priority: inlineStyle(element).getPropertyPriority("translate"),
        });
      translated.add(element);
      inlineStyle(element).setProperty("translate", `var(${CARRY})`);
      // Each part keeps its declaration until its own motion ends: parts begun in one
      // reading can finish a frame apart. A later reading that cancels the motion
      // restores or keeps the declaration itself.
      const tween = running;
      const animation = start(element, [
        { [CARRY]: `${dx}px ${dy}px` },
        { [CARRY]: "0px 0px" },
      ]);
      animation?.finished.then(
        () => {
          if (running === tween) restoreTranslation(element);
        },
        () => {},
      );
    };
    /** @param {Element} element @param {readonly number[]} cut @param {Radii} [radii] */
    const cutFrom = (element, cut, radii = SQUARE) =>
      start(element, [clipFrame(cut, radii), clipFrame([0, 0, 0, 0], radii)]);

    // Moved whole, from where it was drawn.
    /** @param {Part} part @param {Box} from */
    function carry(part, from) {
      const dx = from.left - part.box.left;
      const dy = from.top - part.box.top;
      const [carriedX, carriedY] = carriedBy(0)(part.element.parentElement);
      if (near(dx, carriedX) && near(dy, carriedY)) return;
      motions.set(part.element, { from, to: part.box, carries: ["left", "top"] });
      move(part.element, dx, dy);
    }

    // Its content carried by its start corner, where its layout sets it from, cut to its
    // outline growing from where it stood: a field whose room changes, as More room or
    // Less room moves it, carries its words with its top edge so they stay attached to
    // the frame. An emptied field is the exception, a send's included, and in a send the
    // frames around it: its words left, so nothing in it carries on. On an axis where
    // such a part shrank and its far edge stayed, it travels by that edge, so the
    // emptied field standing at its box's foot stays there while the box closes onto
    // it, rather than showing at its old top and sliding down.
    /** @param {Part} part @param {Box} from */
    function carryContent(part, from) {
      const to = part.box;
      if (part.scrolls && !part.element.matches(TEXT_FIELD)) {
        grow(part, from);
        if (joins(part.element)) streamContent(part);
        return;
      }
      const emptied =
        gesture === "send" || part.element.matches(":state(placeholder-shown)");
      /** @param {Edge} start @param {Edge} end @param {(box: Box) => number} length */
      const edgeBy = (start, end, length) =>
        emptied &&
        length(to) < length(from) - 0.5 &&
        near(from[end], to[end]) &&
        !near(from[start], to[start])
          ? end
          : start;
      /** @type {[Edge, Edge]} */
      const carries = [
        rtl ? edgeBy("right", "left", width) : edgeBy("left", "right", width),
        edgeBy("top", "bottom", height),
      ];
      const dx = from[carries[0]] - to[carries[0]];
      let dy = from[carries[1]] - to[carries[1]];
      // Cut to where it stood, as far as its box carried there reaches: a shrinking
      // frame starts outside its final box, so children remain visible in the larger
      // outline they occupied before the change.
      const cut = () => [
        from.top - (to.top + dy),
        to.right + dx - from.right,
        to.bottom + dy - from.bottom,
        from.left - (to.left + dx),
      ];
      // The editor's own box cuts its words off at its edges, so it carries them
      // inside itself as far as that box holds them, subtracting any carry inherited
      // from an ancestor frame (such as a painted row). Where its start moved down or
      // toward its end, as Less room moves it, the editor is carried whole instead.
      const editor = part.element.matches(TEXT_FIELD);
      const [carriedX, carriedY] = carriedBy(0)(part.element.parentElement);
      const localX = dx - carriedX;
      let localY = dy - carriedY;
      const inside = (rtl ? localX <= 0 : localX >= 0) && localY >= 0;
      if (!editor || !inside) {
        motions.set(part.element, { from, to, carries });
        move(part.element, dx, dy);
        cutFrom(part.element, cut(), radiiOf(part.style));
        return;
      }
      // A field the change lets stop scrolling, as More room opening over a scrolled
      // draft does, moves its words by the scroll it gave up as well as by its edge,
      // and the cut keeps what that scroll hid out of sight until the outline reaches
      // it. Its box follows the edge, so a change mid-tween carries on what is left of
      // that scroll.
      const fits = part.element.scrollHeight <= part.element.clientHeight;
      const gaveUp = fits && !emptied ? (scrolledFrom.get(part.element) ?? 0) : 0;
      const left = (moved.get(part.element)?.gaveUp ?? 0) * (1 - progress);
      dy -= gaveUp + left;
      localY -= gaveUp + left;
      motions.set(part.element, { from, to, gaveUp: gaveUp + left });
      const reach = Math.max(0, rtl ? localX : -localX, -localY);
      if (reach > 0) hold(part.element, "overflow", "visible");
      // The field's line-end caret needs its 2px paint margin during motion too,
      // both beyond its own overflow clip and beyond the moving content's cut.
      const caretRoom = 2;
      const fieldCut = cut().map((side, index) => side - (index % 2 ? caretRoom : 0));
      start(part.element, [
        {
          "--lf-field-carry": `${localX}px ${localY}px`,
          "--lf-field-cut": fieldCut.map((side) => `${side}px`).join(" "),
          "--lf-field-reach": `${Math.max(caretRoom, reach)}px`,
        },
        {
          "--lf-field-carry": "0px 0px",
          "--lf-field-cut": `0px -${caretRoom}px 0px -${caretRoom}px`,
          "--lf-field-reach": `${Math.max(caretRoom, reach)}px`,
        },
      ]);
    }

    // Drawn where its layout puts it vertically, carried by its inline start edge, and
    // cut to its outline growing from where it stood. Cancel any carrying ancestor on
    // the vertical axis when the scroller only grows its own height: native scroll and
    // landing already put its content where it belongs, so inheriting that carry would
    // move it away and back. When a resizing scroller shifts vertically — its top moving
    // down (as a tall composer collapsing past a short sent turn does) or both top and
    // bottom moving up together (as a narrowing thread wrapping a reply draft taller
    // below it does) — carry that vertical shift so its native overflow clip and cut stay
    // flush with the header above it instead of slicing the transcript. Carrying the inline
    // start edge keeps the scroller flush with the header and row as a box widens or
    // narrows instead of jumping sideways ahead of the frame.
    /** @param {Part} part @param {Box} from */
    const grow = (part, from) => {
      const to = part.box;
      const xEdge = rtl ? "right" : "left";
      const dx = from[xEdge] - to[xEdge];
      /** @type {Edge | null} */
      let yEdge = null;
      let dy = 0;
      if (to.top > from.top + 0.5) {
        yEdge = "top";
        dy = from.top - to.top;
      } else if (to.top < from.top - 0.5 && to.bottom < from.bottom - 0.5) {
        yEdge = from.top - to.top <= from.bottom - to.bottom ? "top" : "bottom";
        dy = from[yEdge] - to[yEdge];
      }
      const at = shifted(to, dx, dy);
      const [carriedX, carriedY] = carriedBy(0)(part.element.parentElement);
      if (!near(dx, carriedX) || !near(dy, carriedY)) move(part.element, dx, dy);
      // On a send in a foot-anchored box, the emptied composer below the scroller stays
      // pinned to the box's foot, so room the scroller gains at its bottom is already
      // open inside the box rather than growing outside it.
      const bottom =
        gesture === "send" &&
        near(boxFrom.bottom, boxAt.bottom) &&
        at.bottom <= boxFrom.bottom + 0.5
          ? 0
          : at.bottom - from.bottom;
      const cutTop = Math.max(0, from.top - at.top);
      const cutRight = Math.max(0, at.right - from.right);
      const cutBottom = Math.max(0, bottom);
      const cutLeft = Math.max(0, from.left - at.left);
      // Record the exact visible clipped outline at t = 0 so a mid-tween interruption
      // continues any active clip instead of snapping it open.
      motions.set(part.element, {
        from: {
          top: at.top + cutTop,
          right: at.right - cutRight,
          bottom: at.bottom - cutBottom,
          left: at.left + cutLeft,
        },
        to,
        carries: [xEdge, yEdge],
      });
      cutFrom(
        part.element,
        [cutTop, cutRight, cutBottom, cutLeft],
        radiiOf(part.style),
      );
    };

    // Cut to the frame it stands in as the frame's edges reach it, on every side but
    // one it stands out of, and to each carried part beside it in that frame as that
    // part passes, so it comes out from behind the part rather than under it.
    /** @param {Part} part @param {{from: Box, to: Box}} frame @param {Part[]} siblings */
    function reveal(part, frame, siblings) {
      const to = part.box;
      // A cut on a part holding one placed against the window would cut that one too,
      // so its parts are revealed one by one.
      if (part.holdsWindow) {
        motions.set(part.element, { from: to, to, revealed: true });
        for (const inner of part.parts) reveal(inner, frame, siblings);
        return;
      }
      const carriedTo = shifted(to, ...carriedBy(0)(part.element.parentElement));
      /** @param {number} inset @param {boolean} beyond */
      const side = (inset, beyond) => (beyond ? 0 : Math.max(0, inset));
      /** @type {[number, number, number, number]} */
      const from = [
        side(frame.from.top - carriedTo.top, to.top < frame.to.top - 0.5),
        side(carriedTo.right - frame.from.right, to.right > frame.to.right + 0.5),
        side(carriedTo.bottom - frame.from.bottom, to.bottom > frame.to.bottom + 0.5),
        side(frame.from.left - carriedTo.left, to.left < frame.to.left - 0.5),
      ];
      /** @type {[number, number, number, number]} */
      const end = [0, 0, 0, 0];
      /** @param {Box} a @param {Box} b @param {Edge} low @param {Edge} high */
      const overlaps = (a, b, low, high) => a[low] < b[high] && b[low] < a[high];
      for (const sibling of siblings) {
        const moving = motions.get(sibling.element);
        if (!moving || moving.revealed) continue;
        const { from: then, to: at } = moving;
        const across = overlaps(at, to, "top", "bottom");
        const along = overlaps(at, to, "left", "right");
        // On each side the part stands beside it, how far in it reaches, then and at
        // rest.
        const reaches = [
          along && { then: then.bottom - carriedTo.top, rest: at.bottom - to.top },
          across && { then: carriedTo.right - then.left, rest: to.right - at.left },
          along && { then: carriedTo.bottom - then.top, rest: to.bottom - at.top },
          across && { then: then.right - carriedTo.left, rest: at.right - to.left },
        ];
        from.forEach((inset, index) => {
          const reach = reaches[index];
          if (reach && reach.rest <= 0.5 && reach.then > inset) {
            from[index] = reach.then;
            end[index] = reach.rest;
          }
        });
      }
      if (from.every((inset) => near(inset, 0))) return;
      motions.set(part.element, { from: to, to, revealed: true });
      start(part.element, [clipFrame(from), clipFrame(end)]);
    }

    // A part new to the box, in a send: it rises with the box's top edge, from as far
    // below its rest as that edge rises, cut where the box's old outline stood, so it
    // comes up out of the box as the stream does. One standing inside the old outline,
    // as the thread's reply field taking the page field's seat in the row does, has no
    // edge bringing it, so it is revealed where it stands: risen from below, it showed
    // nothing of the row's field until the tween's last frames.
    /** @param {Part} part @param {{from: Box, to: Box}} frame @param {Part[]} siblings */
    const rise = (part, frame, siblings) => {
      const to = part.box;
      const dy = boxFrom.top - boxAt.top;
      if (dy < 0.5 || to.top >= boxFrom.top - 0.5) return reveal(part, frame, siblings);
      motions.set(part.element, {
        from: shifted(to, 0, dy),
        to,
        carries: ["left", "top"],
      });
      move(part.element, 0, dy);
      // How far it stands below the old outline's top at its start; the cut reaches
      // nothing once the part has risen clear of it.
      const first = Math.max(0, to.bottom + dy - boxFrom.top);
      if (first < 0.5) return;
      const clear = 1 - Math.max(0, boxFrom.top - to.bottom) / dy;
      const frames = [clipFrame([0, 0, first, 0])];
      if (clear > 0 && clear < 1)
        frames.push({ ...clipFrame([0, 0, 0, 0]), offset: clear });
      frames.push(clipFrame([0, 0, 0, 0]));
      start(part.element, frames);
    };

    // A scroller's content in a send: carried from where it was drawn when the send
    // began, from where it is drawn while the stream already carries it, or from where
    // the last ride or a scroll not the send's left it (`streamFrom`), so its new turn
    // comes up at the scroller's foot under the scroller's own clip, and a reading
    // after the ride, such as the server's answer arriving, starts from where the
    // content stands. Every child rides by the one distance its first child travels,
    // which keeps whichever child was read first.
    // A box stuck to the scroller's edge inside it (`position: sticky`) sticks in
    // layout where the scroll stands now, which the carry would move off that edge, so
    // its inset travels against the carry on the same clock: layout then sticks it
    // where it stuck with the content standing that far back, which is where a scroll
    // that far back would stick it. A box sticking inside a scroller the content holds
    // sticks to that one, which the carry moves whole, so it rides as it is
    // (`stickers`).
    /** @param {{element: Element}} part */
    function streamContent(part) {
      const scroller = part.element;
      const then = streamed.get(scroller) ?? streamFrom.get(scroller);
      // A first child hidden since, which reads no place, gives the stream none to ride.
      if (!then || !scroller.contains(then.child) || !then.child.checkVisibility())
        return;
      // Where layout stands the child: a part holding the scroller may already be
      // carried, which its box includes and `move` subtracts again.
      const to = then.child.getBoundingClientRect().top - carriedBy(0)(then.child)[1];
      streamFrom.set(scroller, {
        child: then.child,
        top: to,
        scroll: scroller.scrollTop,
      });
      const dy = then.top - to;
      const [carriedX, carriedY] = carriedBy(0)(scroller);
      if (Math.abs(dy) < 0.5 && Math.abs(carriedY) < 0.5) return;
      contentRides(scroller, true);
      // Firefox anchors the scroll to where a child is drawn, so it would scroll the
      // ride away frame by frame.
      hold(scroller, "overflowAnchor", "none");
      streams.set(scroller, { child: then.child, from: then.top, to });
      const localDy = dy - carriedY;
      for (const child of scroller.children)
        if (child.checkVisibility()) move(child, carriedX, dy);
      for (const stuck of stickers(scroller)) {
        const style = getComputedStyle(stuck);
        for (const [side, against] of /** @type {const} */ ([
          ["top", -localDy],
          ["bottom", localDy],
        ]))
          if (style[side] !== "auto") {
            const at = Number.parseFloat(style[side]);
            start(stuck, [{ [side]: `${at + against}px` }, { [side]: `${at}px` }]);
          }
      }
    }

    // The surface draws a ring that changes size while it moves, in the ring's own
    // colour, the box's own ring among them, and inside it the part's own ground, which
    // the part stands without meanwhile.
    /** @param {Element} element @param {CSSStyleDeclaration} style @param {Ring} ring @param {Box} from @param {Box} to @param {boolean} [compact] */
    function drawRing(element, style, ring, from, to, compact = false) {
      const offset = Number.parseFloat(ring.style.outlineOffset) + ring.outside;
      const reach = Number.parseFloat(ring.style.outlineWidth) + offset;
      const radii = radiiOf(style);
      const colour = seeThrough(style.backgroundColor) ? null : style.backgroundColor;
      keeps(ringLayer, "style", `background: ${ring.style.outlineColor}`);
      keeps(ringFill, "style", colour && `background: ${colour}`);
      hold(element, "outlineColor", "transparent", ring.pseudo);
      if (colour) hold(element, "backgroundColor", "transparent");
      /** @type {[Element, number][]} */
      const layers = [
        [ringLayer, reach],
        // The fill meets the outline's inner edge, including an inward ring.
        [ringFill, offset],
      ];
      for (const [layer, grown] of layers)
        start(layer, contour(from, to, grown, radii, compact));
    }

    /** @param {Part} part */
    function streamWithin(part) {
      if (!part.scrolls) part.parts.forEach(streamWithin);
      else if (joins(part.element)) streamContent(part);
    }

    /** @param {Part} part @param {{from: Box, to: Box}} frame @param {Part[]} [siblings] @returns {void} */
    const place = (part, frame, siblings = []) => {
      const { element, style, box: to } = part;
      const previous = was.get(element);
      if (!previous)
        return gesture === "send"
          ? rise(part, frame, siblings)
          : reveal(part, frame, siblings);
      const { from } = previous;
      const sized =
        !framed.has(element) &&
        !((moved.get(element)?.gaveUp ?? 0) * (1 - progress)) &&
        near(width(from), width(to)) &&
        near(height(from), height(to));
      let within = frame;
      if (element !== box && element !== root) {
        if (sized && !part.holdsWindow) {
          carry(part, from);
          // A part carried whole still holds the stream a turn joins.
          streamWithin(part);
          return;
        }
        if (part.whole) return carryContent(part, from);
        if (!same(from, to)) within = { from, to };
        if (!sized) ringWaits.add(element);
        const ring = sized ? null : ringOf(element, style);
        if (ring) drawRing(element, style, ring, from, to);
        else if (!sized && paints(style) && !part.holdsWindow) carryContent(part, from);
        if (!same(from, to))
          motions.set(element, { from, to, ...motions.get(element), frames: true });
      }
      // What carries is placed first, so what is new beside it is revealed from it.
      const placed = [...part.parts].sort(
        (a, b) => Number(!was.has(a.element)) - Number(!was.has(b.element)),
      );
      for (const inner of placed) place(inner, within, part.parts);
    };

    for (const part of parts) place(part, { from: boxFrom, to: boxAt });
    // A ride under way goes on from where it is drawn through any reading, news
    // included, since stopping it would move every turn the reader reads at once.
    for (const scroller of streamed.keys())
      if (!streams.has(scroller) && rests.has(scroller))
        streamContent({ element: scroller });
    restoreTranslations(translated);
    standStreams(scrollers);
    if (running.length === 0 && same(boxFrom, boxAt)) return;
    motions.set(box, { from: boxFrom, to: boxAt });
    for (const [layer, reach] of surface())
      start(layer, contour(boxFrom, boxAt, reach, boxRadii, compact));
    // A ring the box comes to wear while it moves, as focus reaching the card a
    // comment's Send opened does, would stand at the box's rest size over an outline
    // still travelling, so it waits for the tween's end.
    const boxRing = ringOf(box, boxStyle);
    if (boxRing) drawRing(box, boxStyle, boxRing, boxFrom, boxAt, compact);
    else hold(box, "outlineColor", "transparent");
    ringWaits.add(box);
    holdArrivingRing();
    // The box stands transparent over the surface's own fill while everything moves,
    // and lets what it carries stand past its rest outline on the way.
    hold(box, "backgroundColor", "transparent");
    hold(box, "overflow", "visible");
    // Anchor all started animations to `origin` only once `place()` and `standStreams()`
    // have finished reading layout at progress 0.
    if (origin !== null)
      for (const animation of running)
        if (animation.playState === "running") animation.startTime = origin;
    // A ring the box or a part it resizes wears on its ::after can't be held before it
    // arrives: that box exists only while the focus paint marks the element or the one
    // it shows focus for, and a motion started for it before then never reaches it, nor
    // one started for the ::after a focus leaving took away when focus comes back. So
    // each time the paint marks one during the tween, its hold starts again, before the
    // frame that would draw the ring, and ends with the tween.
    function holdArrivingRing() {
      const animations = running;
      const clock = animations[0];
      if (!clock) return;
      const watch = new MutationObserver(() => {
        if (running !== animations) return watch.disconnect();
        for (const element of ringWaits) {
          const ring = ringOf(element, getComputedStyle(element));
          if (!ring?.pseudo) continue;
          const held = hold(element, "outlineColor", "transparent", ring.pseudo);
          if (held) held.currentTime = clock.currentTime;
        }
      });
      watch.observe(box.getRootNode(), {
        subtree: true,
        attributeFilter: VISIBLE_FOCUS_MARKS,
      });
      const stop = () => watch.disconnect();
      clock.finished.then(stop, stop);
    }
    const animations = running;
    const last = animations.at(-1);
    if (last)
      last.onfinish = () => {
        if (running !== animations) return;
        for (const scroller of streams.keys()) contentRides(scroller, false);
      };
  }

  return {
    // The surface's layer, which the caller stands behind the box.
    ground: room,
    // How far the surface's shadow reaches past the box's outline.
    shadowReach,
    follow,
    // whose change is being read: "typing" or "press" for the user's own, "send" once
    // that gesture sends from this box (`stream`), null for news.
    theirs,
    // A send begins, from within the user's gesture: read where each scroller's
    // content is drawn now, before the send draws, so the readings the send makes
    // carry it from here. A send that only scrolls a scroller, as one at its cap does,
    // changes no part's size, so that scroll is read too.
    stream() {
      if (gesture === null) return;
      sent = gestures;
      rebase();
      streamFrom = new Map();
      stopStreaming.abort();
      stopStreaming = new AbortController();
      wheeled = new WeakSet();
      const { signal } = stopStreaming;
      for (const element of rests?.keys() ?? []) {
        if (
          element.matches(TEXT_FIELD) ||
          !userScrollport(getComputedStyle(element).overflowY)
        )
          continue;
        const child = [...element.children].find((node) => node.checkVisibility());
        if (!child) continue;
        streamFrom.set(element, {
          child,
          top: child.getBoundingClientRect().top,
          scroll: element.scrollTop,
        });
        element.addEventListener(
          "scroll",
          () => {
            if (sendScrolls(element) && timing) follow(timing);
            else keepScroll(element);
          },
          { signal, passive: true },
        );
        element.addEventListener("wheel", () => wheeled.add(element), {
          signal,
          passive: true,
        });
      }
    },
    // The box's placement lands (`place` stands it), and the box is read where it now
    // stands: its owner stands every placement through here, as the box's whole
    // landing, what it writes for the box to be drawn included. A box its placement
    // stood nowhere until now is taken as it stands. A placement can change the edges
    // that hold the box, as a line taking it past the window's foot holds it by that
    // foot, so the plane's carry is read first, by the edges that held it until then.
    // What the placement moves then is the plane's or the box's own. For a box its
    // owner stands anew (`anew`), as the card another thread opens, the whole move is
    // the box's own. Otherwise, at the size last read it is the plane's, as when a
    // scroll re-solves a box held at the window's edge: the reading carries the box by
    // the edges that hold it now. At a new size, the plane's is where the placement
    // would have stood the box at its old size, which the placement solves for
    // (`kept`, floating.js): a card a scroll takes past the window's foot as it shrinks
    // stands at that foot, and one it takes off the foot as it grows stands its head by
    // its passage. The rest is the box's own and travels from where the box was drawn.
    // `place` says how far it moved the box by its own answer: in Chromium, a box it
    // just took into its anchor's plane lays out off its spot until the browser next
    // places it, by hundreds of pixels (floating.js, `clientBox`).
    /** @param {() => Stood} place @param {boolean} [anew] */
    placed(place, anew = false) {
      if (!held()) forget();
      const at = rebase();
      const read = rests?.get(root);
      const { x, y, kept } = place();
      const resized =
        read && !(near(width(read), width(at)) && near(height(read), height(at)));
      if (read && (anew || resized)) {
        // The placement's measure is of the box it stands, whose edges stand where the
        // root's do, a fixed inset apart.
        if (!anew && kept)
          carryReadings(
            kept.x + at[kept.edges.x] - read[kept.edges.x],
            kept.y + at[kept.edges.y] - read[kept.edges.y],
          );
        frame = shifted(at, x, y);
      }
      follow();
    },
    // The box's outline where it is drawn now, in the window: where its motion has
    // carried it, or its rest.
    outline() {
      const moving = motions.get(box);
      const progress = running[0]?.effect?.getComputedTiming().progress ?? 1;
      if (moving && progress < 1) return interpolate(moving.from, moving.to, progress);
      return boxOf(box.getBoundingClientRect());
    },
    // The box was drawn a moment ago at `rect`, in the window, as the card a comment's
    // Send opens was the field it replaces: the next reading draws the box's outline
    // from there, and reveals each part as that outline's edges reach it.
    /** @param {Box} rect */
    drawnAt(rect) {
      drawnFrom = boxOf(rect);
    },
  };
}
