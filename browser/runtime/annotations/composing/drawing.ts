/* Drawing gesture controller.
 *
 * Draw mode claims primary-pointer drags anywhere on the page until the user leaves it,
 * including page-widget controls. Leaf's own surfaces remain operable wherever their
 * owner seats them; an offered control alone does not make a widget a Leaf surface.
 * Every drawing belongs to the comment draft of one element: the semantic target under
 * a stroke's first point, or else the one on screen nearest it, so a stroke in empty
 * space opens its box beside the content it was drawn by, as any other does. (Strokes
 * with no element made page comments once; their box had to open in Threads, which
 * covered the ink just drawn, and a page-level box anywhere else would have been the
 * one comment box with no element to stand by.) A stroke joins the drawing its draft
 * already holds, in that drawing's frame, so neither putting the box away nor leaving
 * Draw mode loses ink; once the draft is sent or its drawing removed, the next stroke
 * starts another. Within one Draw mode session, each stroke after the first goes to the
 * first stroke's draft wherever it starts, while that draft holds a drawing.
 *
 * Ink the user has drawn and not sent stands on the page until they send it or take it
 * back, whether or not its anchored comment box is up and whether or not Draw mode is: a drawing that
 * vanished with its box and came back whole with the next stroke read as one deleted and
 * then one that could not be. The open anchored comment box's drawing is drawn as pending, the others
 * as parked. Where a draft's element stands is read once (`targetOf`) for its ink, its
 * strokes and its undo; a draft whose element a revision took away is drawn parked in
 * the section that held it, where the element stood in it (the record's `at`), still
 * undoable and removable from its box, rather than vanishing again. `z` or ⌘Z in Draw
 * mode takes back the last stroke drawn, and an anchored comment box's own control its own drawing's;
 * in the anchored comment box, ⌘Z and ⌘⇧Z walk the draft's strokes and words as one history
 * (records/comment-field.js). Taking back the last stroke removes the drawing, as the anchored comment box's
 * removal does at once.
 *
 * The controller owns stroke sampling, mode state and stroke undo; the press a stroke is
 * drawn with is the pointer claim's (pointer-claim.js), which hands this its events
 * (`pointer`). A stroke emits `lf-inspect` on its target before reading coordinates, so
 * a moving visual can freeze the evidence the drawing names. The stroke being drawn is
 * state the page's ink draws (drawing-ink.js, `liveStroke`), anchored comment boxes and
 * aim paint enter through explicit capabilities, and the drafts are the one record of
 * the strokes already drawn.
 * As each stroke lifts or is taken back, the controller also reads the page's words the
 * drawing stands over into the record, for whoever reads the comment without the page.
 */

import { exactTarget } from "../../readings/resolved-target.js";
import { draftsAtom } from "../../records/drafts.js";
import { captureDrawingFrame, resolveDrawingFrame } from "./drawing-geometry.js";
import { elementFrame } from "../../dom/element-frame.js";
import { clippedContents } from "../../dom/geometry.js";
import { clamp, overlaps } from "../../lib/rect.js";
import { COLLAPSE } from "../../state/kernel-facts.js";
import { excerptWords } from "../../lib/words.js";
import {
  elementFromPointAcross,
  elementOver,
  leafSurface,
  pageRuns,
  quoteFrom,
} from "../../readings/passages.js";
import { mayShow } from "../../readings/reading-place.js";
import {
  aimTargetAt,
  anchoringIsReady,
  captured as capturedTarget,
  resolveAnchor,
  elementOf,
} from "../../readings/anchor-resolution.js";
import { pointerAt } from "../../base/pointer.js";
import { under } from "../../lib/shadow-tree.js";
import { shownScheme } from "../../base/color-scheme.js";
import { enterPageMode, leavePageMode, pageModeStands } from "../../dom/page-modes.js";
import { declareKeys } from "../../dom/keyboard/outside-keys.js";
import { sayRan } from "../../dom/keyboard/key-scopes.js";
import { sayKeys } from "../../dom/keyboard/shown-keys.js";
import type { KeyRow, KeyScope } from "../../dom/keyboard/key-reading.js";
import {
  DRAWING_COORDINATE_LIMIT,
  MAX_DRAWING_POINTS,
  MAX_DRAWING_STROKES,
  MAX_DRAWING_SAYS_LENGTH,
} from "./drawing-record.js";
import { Errors } from "../../transport/errors.js";
import { type AtomRead, createStateAtom, readAtom } from "../../base/state-atom.js";
import { Notifications } from "../../transport/notifications.js";
import { getService } from "../../base/document-context.js";
import type { ClipCache } from "../../dom/geometry.js";
import type { DraftDrawing } from "../../../types/domain.js";
import type { Box } from "../../base/box.js";
import type { AimTarget } from "../../readings/anchor-resolution.js";
import { heldDrawings } from "./anchored-comment-box.js";
import { liveStroke } from "./drawing-ink.js";
import { Atom, Equal, Layer } from "/vendor/effect-ui.js";
import { registered } from "../../lib/effect-helpers.js";

const MIN_DISTANCE = 2;
const MIN_GESTURE = 4;
const UNDO_STROKE = ["z", "Mod+z"];
// How much further than the nearest target one it holds may stand and still be the one
// a stroke in empty space was drawn by.
const NEAR_ENOUGH = 24;

const rounded = (value: number) => Number(value.toFixed(4));

// Where each word of a text node starts and ends, split on the class the page's own
// reading collapses, so a word here is a word in a quote.
function wordsOf(data: string): [number, number][] {
  const words: [number, number][] = [];
  let from = 0;
  for (const gap of data.matchAll(COLLAPSE)) {
    if (gap.index > from) words.push([from, gap.index]);
    from = gap.index + gap[0].length;
  }
  if (from < data.length) words.push([from, data.length]);
  return words;
}

// How far above its ink a drawing reaches for words: an underline stands below its word.
const UNDERLINE_REACH = 8;

// The page's words a drawing stands over, for whoever reads the comment without the page
// in front of them: from the first shown word inside the ink's extents to the last, as the
// page reads a quote. That is more than the ink marked, since an arrow says the paragraph
// it crosses, and the user's own words say which part they meant. A word counts by the
// part of it the page shows: a row scrolled out of its container lies under the ink's
// coordinates and under none of its pixels.
function wordsUnder(ink: readonly (readonly [number, number])[]) {
  const xs = ink.map(([x]) => x);
  const ys = ink.map(([, y]) => y);
  const extent = {
    left: Math.min(...xs),
    right: Math.max(...xs),
    top: Math.min(...ys) - UNDERLINE_REACH,
    bottom: Math.max(...ys),
  };
  const clips: ClipCache = new Map();
  const range = document.createRange();
  // The ink is on screen, so only the parts of the page's reading that may show there.
  const segments = pageRuns(mayShow).flatMap((run) => run.segments);
  let span: {
    first: { at: number; start: number };
    last: { at: number; end: number };
  } | null = null;
  for (const [at, { node }] of segments.entries()) {
    range.selectNodeContents(node);
    if (![...range.getClientRects()].some((rect) => overlaps(extent, rect))) continue;
    const holder = elementOver(node);
    for (const [start, end] of wordsOf(node.data)) {
      range.setStart(node, start);
      range.setEnd(node, end);
      const shown = [...range.getClientRects()].some((rect) => {
        const box = clippedContents(rect, holder, clips);
        return box && overlaps(extent, box);
      });
      if (!shown) continue;
      if (span) span.last = { at, end };
      else span = { first: { at, start }, last: { at, end } };
    }
  }
  if (!span) return "";
  const { first, last } = span;
  return quoteFrom(
    segments.slice(first.at, last.at + 1).map((segment, index, all) => ({
      ...segment,
      start: index ? segment.start : first.start,
      end: index === all.length - 1 ? last.end : segment.end,
    })),
  );
}

type Anchor = import("./selection.js").Anchor | null;
type Drawing = DraftDrawing;
type DrawingFrame = NonNullable<ReturnType<typeof elementFrame>>;
type DrawingTarget = {
  anchor: Anchor;
  element: Element;
  frameReference?: Drawing["frame"];
};
type Stroke = {
  anchor: Anchor;
  frameReference: Drawing["frame"];
  frame: DrawingFrame;
  distance: number;
  lastScreen: { x: number; y: number } | null;
  points: [number, number][];
  pointerId: number;
  target: Element;
  invalid?: boolean;
};
type DrawingOptions = {
  refreshAim: () => unknown;
  visibleTargets: () => readonly (AimTarget & {
    rect: Box & { width: number; height: number };
  })[];
  anchoredDrawing: (anchor: Anchor) => Drawing | null;
  openAnchoredDrawing: (anchor: Anchor, drawing: Drawing) => unknown;
  replaceDrawing: (anchor: Anchor, drawing: Drawing | null) => unknown;
};
/** Whether the user is in Draw mode, which the page's modes say (dom/page-modes.js),
 *  read through `get` or once: the mode's scope, its rung and its door read it so their
 *  keys follow it, and the aim and the comment surface give the page's presses to the
 *  ink while it stands. */
export const drawModeStands = (get: AtomRead = readAtom) => pageModeStands(get, "draw");

export function createDrawingController({
  refreshAim,
  visibleTargets,
  anchoredDrawing,
  openAnchoredDrawing,
  replaceDrawing,
}: DrawingOptions) {
  let stroke: Stroke | null = null;
  // The anchor of the draft this session's first stroke went to.
  let session: { anchor: Anchor } | null = null;
  // The draft the latest stroke went to, which an undo takes it back from. Unlike the
  // session, it outlasts Draw mode: leaving the mode does not change what was drawn last.
  // The draft the latest stroke went to, which the undo row's `when` reads through `get`.
  const lastDrawn = createStateAtom<{ anchor: Anchor } | null>(null);

  function setDrawMode(on: boolean, { spoken = true }: { spoken?: boolean } = {}) {
    on = Boolean(on);
    if (on) enterPageMode("draw", () => setDrawMode(false, { spoken: false }));
    else leavePageMode("draw");
    session = null;
    if (!on) drew(null);
    refreshAim();
    // The words say what the mode does, and the reading the keys that leave it.
    if (spoken)
      getService(Notifications).announce(
        on
          ? (get) =>
              `Draw mode: draw anywhere on the page; each stroke adds to one drawing. ${sayKeys(get, DRAW_SAID)}`
          : "Draw mode off",
      );
  }

  // The target on screen nearest a point outside every target. A container is never
  // further than what it holds, so among the targets about as near as the nearest, one
  // holding another gives way to it, and the nearest of the rest is the particular thing
  // the stroke was drawn by.
  function targetNearest({ x, y }: { x: number; y: number }) {
    const near = visibleTargets()
      .filter(({ rect }) => rect.width && rect.height)
      .map((target) => ({
        target,
        distance: Math.hypot(
          Math.max(target.rect.left - x, 0, x - target.rect.right),
          Math.max(target.rect.top - y, 0, y - target.rect.bottom),
        ),
      }));
    const nearest = Math.min(...near.map(({ distance }) => distance));
    const close = near.filter(({ distance }) => distance <= nearest + NEAR_ENOUGH);
    return (
      close
        .filter(
          ({ target }) =>
            !close.some(
              (other) =>
                other.target.element !== target.element &&
                under(other.target.element, target.element),
            ),
        )
        .sort((a, b) => a.distance - b.distance)[0]?.target ?? null
    );
  }

  function targetAtPointer() {
    const atPointer = pointerAt();
    if (atPointer.x < 0) return null;
    const at = elementFromPointAcross(atPointer.x, atPointer.y);
    if (!at || leafSurface(at)) return null;
    const target = capturedTarget(aimTargetAt(at) ?? targetNearest(atPointer));
    return (
      target && { ...target, frameReference: captureDrawingFrame(target.element, at) }
    );
  }

  // The drawing a draft already holds. Read off the durable drafts rather than
  // remembered here or read off a box on screen, because a send, a removal or another tab
  // can settle a draft between strokes, and putting its box away or leaving Draw mode
  // does not.
  const heldDrawing = (anchor: Anchor) => anchoredDrawing(anchor);

  // Where a draft's element stands now: the element, or null once it has gone or its
  // data moved on, which leaves its drawing no frame to be drawn in or added to.
  function targetOf(anchor: Anchor) {
    return anchor ? exactTarget(resolveAnchor(anchor)) : null;
  }

  // A later stroke of the session goes to the first stroke's draft wherever it starts, in
  // that drawing's frame, while the draft holds it. Null leaves the stroke to the draft
  // under the pointer: before the session's first stroke, once its draft has settled, or
  // when its element has gone and the frame with it.
  function sessionTarget(): DrawingTarget | null {
    if (!session || !heldDrawing(session.anchor)) return null;
    const element = targetOf(session.anchor);
    return element ? { anchor: session.anchor, element } : null;
  }

  // All points enter the same target-local frame when sampled. Existing
  // strokes keep that frame as later strokes join, independent of the target's size.
  const strokesWith = (held: Drawing | null, { points }: Pick<Stroke, "points">) => [
    ...(held?.strokes ?? []),
    points,
  ];

  // The drawing's geometry, and the target's size at this capture, which is
  // what places a mark on a picture that has no words. The window is read with the box,
  // so the two describe the same layout: the one the agent's picture of the comment lays
  // the page out in again.
  function drawingOf(
    strokes: Drawing["strokes"],
    frame: DrawingFrame,
    reference: Drawing["frame"],
  ): Drawing {
    const { clientWidth, clientHeight } = document.documentElement;
    return {
      strokes,
      box: [rounded(frame.width), rounded(frame.height)],
      ...(reference && { frame: reference }),
      viewport: [clientWidth, clientHeight],
      scheme: shownScheme(),
    };
  }

  // What the drawing stands over is read as each stroke lifts or is taken back, over
  // every stroke it then holds: the reading walks the page's text, and the geometry above
  // is rebuilt on every frame of a stroke. So is `at`, where the box stands in the
  // anchor's section, which outlives the element a data revision replaces.
  function captured(
    strokes: Drawing["strokes"],
    frame: DrawingFrame,
    anchor: Anchor,
    reference: Drawing["frame"],
  ): Drawing {
    const section = elementOf(anchor);
    const sectionFrame = section && elementFrame(section);
    const placement = sectionFrame?.matrix.inverse().multiply(frame.matrix);
    const drawing: Drawing = {
      ...drawingOf(strokes, frame, reference),
      ...(placement && {
        at: [
          rounded(placement.a),
          rounded(placement.b),
          rounded(placement.c),
          rounded(placement.d),
          rounded(placement.e),
          rounded(placement.f),
        ],
      }),
    };
    const said = wordsUnder(
      drawing.strokes.flat().map(([x, y]) => {
        const point = frame.matrix.transformPoint({ x, y });
        return [point.x, point.y];
      }),
    );
    if (!said) return drawing;
    const says = excerptWords(said, MAX_DRAWING_SAYS_LENGTH);
    return { ...drawing, says };
  }

  function rememberPoint(x: number, y: number) {
    if (!stroke || stroke.invalid) return false;
    // A projection may replace the target during capture. Resolve the semantic anchor
    // again so the stroke follows a valid replacement and cancels if it disappeared.
    const target = targetOf(stroke.anchor);
    const source = target && resolveDrawingFrame(target, stroke.frameReference);
    const frame = source && elementFrame(source);
    const reading = target && frame && { target, frame };
    if (!reading) {
      stroke.invalid = true;
      drew(stroke);
      return false;
    }
    stroke.target = reading.target;
    stroke.frame = reading.frame;
    const screen = { x, y };
    const prior = stroke.lastScreen;
    if (prior) {
      const distance = Math.hypot(x - prior.x, y - prior.y);
      if (distance < MIN_DISTANCE) return false;
      stroke.distance += distance;
    }
    stroke.lastScreen = screen;
    // Capture the target-local point now, where the target and pointer were read
    // together. Later layout or an enclosing scroll carries earlier points with the
    // target rather than reinterpreting their origin on the next pointer movement.
    const local = reading.frame.matrix.inverse().transformPoint({ x, y });
    stroke.points.push([
      rounded(clamp(local.x, -DRAWING_COORDINATE_LIMIT, DRAWING_COORDINATE_LIMIT)),
      rounded(clamp(local.y, -DRAWING_COORDINATE_LIMIT, DRAWING_COORDINATE_LIMIT)),
    ]);
    if (stroke.points.length > MAX_DRAWING_POINTS)
      stroke.points = stroke.points.filter(
        (_point, index, points) => index % 2 === 0 || index === points.length - 1,
      );
    drew(stroke);
    return true;
  }

  // The stroke drawn so far, as the drawing it adds to will stand once it lifts, earlier
  // strokes included, for the page's ink to draw (drawing-ink.js, `liveStroke`), or none.
  function drew(drawing: Stroke | null) {
    stroke = drawing;
    liveStroke.set(
      drawing && drawing.points.length >= 2
        ? {
            anchor: drawing.anchor,
            target: drawing.target,
            drawing: {
              strokes: strokesWith(heldDrawing(drawing.anchor), drawing),
              ...(drawing.frameReference && { frame: drawing.frameReference }),
            },
          }
        : null,
    );
  }

  // The stroke goes and Draw mode stays. The pointer that drew it keeps its claim
  // until it lifts, so its last moves draw nothing and its release presses nothing.
  function dropStroke() {
    drew(null);
    getService(Notifications).announce("Stroke cancelled. Draw mode is still on.");
  }

  // A claimed press begins a stroke. A second finger makes the touch a pan or a zoom,
  // the browser's (chrome.css), which doesn't always cancel the first finger's pointer:
  // one that landed earlier and kept drawing lifts as an ordinary pointerup. So the
  // second finger takes back the stroke the first began.
  function begin(event: PointerEvent) {
    if (!event.isPrimary) {
      if (stroke) dropStroke();
      return;
    }
    const target = sessionTarget() ?? targetAtPointer();
    // The drawing owner has claimed inspection. Let a moving visual freeze
    // its current evidence before reading the stroke's coordinate frame.
    target?.element.dispatchEvent(
      new Event("lf-inspect", { bubbles: true, composed: true }),
    );
    const held = target && heldDrawing(target.anchor);
    const reference = held ? held.frame : target?.frameReference;
    const source = target && resolveDrawingFrame(target.element, reference);
    const frame = source && elementFrame(source);
    if (!target || !frame) {
      getService(Errors).raiseError("Draw on or beside something on the page.");
      return;
    }
    if (held && held.strokes.length >= MAX_DRAWING_STROKES) {
      getService(Errors).raiseError(
        `A drawing holds ${MAX_DRAWING_STROKES} strokes. Undo a stroke, or send or remove this drawing to start another.`,
      );
      return;
    }
    stroke = {
      anchor: target.anchor,
      frameReference: reference,
      frame,
      distance: 0,
      lastScreen: null,
      points: [],
      pointerId: event.pointerId,
      target: target.element,
    };
    rememberPoint(event.clientX, event.clientY);
  }

  // The stroke a pointer event moves, ends or cancels, or null.
  const strokeOf = (event: PointerEvent) =>
    stroke && event.pointerId === stroke.pointerId ? stroke : null;

  function move(event: PointerEvent) {
    if (strokeOf(event)) rememberPoint(event.clientX, event.clientY);
  }

  function finish(event: PointerEvent) {
    const completed = strokeOf(event);
    if (!completed) return;
    rememberPoint(event.clientX, event.clientY);
    drew(null);
    if (completed.invalid) {
      getService(Notifications).announce(
        "Stroke cancelled because its page element changed.",
      );
      return;
    }
    if (completed.distance < MIN_GESTURE || completed.points.length < 2) {
      getService(Notifications).announce("Drag to draw; a click leaves no mark.");
      return;
    }
    // Read at the release: a draft settled mid-stroke leaves this stroke to start a
    // drawing of its own, in the frame it was already drawn in.
    const held = heldDrawing(completed.anchor);
    const drawing = captured(
      strokesWith(held, completed),
      completed.frame,
      completed.anchor,
      completed.frameReference,
    );
    session = { anchor: completed.anchor };
    lastDrawn.set({ anchor: completed.anchor });
    openAnchoredDrawing(completed.anchor, drawing);
    getService(Notifications).announce(
      held
        ? "Stroke added to the drawing."
        : "Drawing captured. Draw more strokes, add words, or send it.",
    );
  }

  // The draft Draw mode's undo takes a stroke from: the one the latest stroke went to,
  // while it holds a drawing, or else the drawing an open anchored comment box carries. An anchored comment box's
  // own undo takes from its own draft. Both are the drafts' to say, so the undo key
  // follows them.
  function undoTarget(get: AtomRead) {
    const last = get(lastDrawn.atom);
    get(draftsAtom);
    if (last && heldDrawing(last.anchor)) return last;
    const open = heldDrawings(get).find((held) => held.open);
    return open ? { anchor: open.anchor } : null;
  }

  // Take back a drawing's last stroke: the named draft's, from its anchored comment box's control, or
  // the undo target's. The record loses its last stroke in its own frame, so a drawing
  // whose element has gone can still be taken apart from its box. Where the element is
  // shown, the remaining strokes keep their coordinates and are read again for the
  // words they stand over; where it is not, the words go, since they spoke for strokes
  // that are no longer all there. The last stroke taken back takes the drawing with it.
  function undoStroke(anchor: Anchor | undefined = undoTarget(readAtom)?.anchor) {
    const held = anchor && heldDrawing(anchor);
    if (!held) {
      getService(Notifications).announce("No stroke to undo.");
      return;
    }
    const target = targetOf(anchor);
    const source = target && resolveDrawingFrame(target, held.frame);
    const frame = source && elementFrame(source);

    const strokes = held.strokes.slice(0, -1);
    const { says, ...unread } = held;
    replaceDrawing(
      anchor,
      !strokes.length
        ? null
        : frame
          ? captured(strokes, frame, anchor, held.frame)
          : { ...unread, strokes },
    );
    getService(Notifications).announce(
      strokes.length
        ? `Stroke undone; ${strokes.length} left.`
        : "Last stroke undone; drawing removed.",
    );
  }

  function removeDrawing(anchor: Anchor) {
    if (!heldDrawing(anchor)) return;
    replaceDrawing(anchor, null);
    getService(Notifications).announce("Drawing removed.");
  }

  function cancel(event: PointerEvent) {
    if (strokeOf(event)) dropStroke();
  }

  // An event of the press the pointer claim holds for Draw mode, or a second finger's
  // landing (pointer-claim.js).
  function pointer(event: PointerEvent) {
    if (event.type === "pointerdown") begin(event);
    else if (event.type === "pointermove") move(event);
    else if (event.type === "pointerup") finish(event);
    else if (event.type === "pointercancel") cancel(event);
  }

  // Draw mode claims pointer strokes and hands their marks to an ordinary comment. Its own
  // scope keeps the toggle and Escape as the two ways out while the page underneath
  // remains the drawing surface rather than receiving the drag. A mode spans the whole
  // page, so it stands at its place beside the page (key-reading.ts,
  // `PLACES`): anything put up while it holds closes before it, and the page's own step
  // after. Undo here is the stroke's, so with no stroke to take back the press does
  // nothing rather than falling through to undo a gesture the user made outside the mode:
  // the mode keeps the keys it declares while it can't run them.
  const DRAW_SAID = ["draw.mode.undo", "draw.mode.exit"].map((command) => ({
    scope: "draw-mode",
    command,
  }));
  const drawKeys = Atom.make((get): readonly KeyScope[] => {
    const on = drawModeStands(get);
    const door: KeyScope = {
      scope: "page",
      stands: "page",
      title: null,
      rows: [
        {
          command: "draw.mode.enter",
          title: "draw mode",
          keys: ["w"],
          touch: { words: "Draw mode", group: "annotate" },
          does: anchoringIsReady(get) && !on ? "runs" : "unavailable",
        },
      ],
    };
    if (!on) return [door];
    const rows: KeyRow[] = [
      {
        command: "draw.mode.stroke",
        title: "Draw on the page",
        keys: [],
        label: "drag",
        does: "browser",
      },
      {
        command: "draw.mode.undo",
        title: "undo stroke",
        keys: UNDO_STROKE,
        does: undoTarget(get) ? "runs" : "unavailable",
      },
      {
        command: "draw.mode.exit",
        title: "exit Draw mode",
        keys: ["w", "Escape"],
        does: "runs",
      },
    ];
    return [
      door,
      {
        scope: "draw-mode",
        stands: "page",
        title: "In Draw mode",
        mode: { says: "Draw", exit: "draw.mode.exit" },
        rows,
      },
    ];
  }).pipe(Atom.withEquality(Equal.equals));
  // Draw mode's keys, for as long as the document's root stands.
  const layer = Layer.effectDiscard(
    registered(() =>
      declareKeys(drawKeys, (row, _scope, binding) => {
        if (row.does !== "runs") return;
        if (row.command === "draw.mode.enter") setDrawMode(true);
        else if (row.command === "draw.mode.undo") undoStroke();
        else if (row.command === "draw.mode.exit") setDrawMode(false);
        else return;
        sayRan(row, binding);
      }),
    ),
  );

  return {
    layer,
    pointer,
    setDrawMode,
    undoStroke,
    removeDrawing,
    target: targetOf,
  };
}
