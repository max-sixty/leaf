/* Draw mode, and the strokes the user draws in it or by a drag with ⌥ held.
 *
 * While the mode stands, a drag anywhere on the page draws, over a widget's controls too,
 * and so does one with ⌥ held outside it; the pointer claim takes the press from the page
 * and hands its events here (pointer-claim.js).
 *
 * A stroke joins the open comment box wherever it is drawn, while the box holds words, a
 * picture or a drawing and its comment can take one (`joined`). Leaf can't tell a
 * stroke that corrects the last one from a second one to send with it, so the box shows
 * both, and a press on either takes it off the drawing (drawing-ink.js), as a finger's tap
 * does in Draw mode. The comment is about what its first stroke is, so taking that one off
 * moves the draft to what the next is about, recorded as each was drawn (`subjects`). In
 * Draw mode strokes go on joining the last one's draft with its box put away. Any other stroke
 * starts a comment of its own. A ring is about what it goes round (`ringed`), and a line,
 * such as an arrow, about what is under its first point, or the target nearest a point in
 * empty space.
 *
 * The image viewer's enlarged picture stands for the page's (`enlargedPicture`): a stroke
 * there is one on the page's picture, in the same pixels, and lifting it closes the viewer
 * before it takes its place as any other does.
 *
 * Lifting a stroke opens the draft's box. After a finger's stroke the box waits for a tap
 * to take the user, since the on-screen keyboard would come up over the page and take the
 * next stroke as typing.
 *
 * The drafts are the one record of the strokes drawn (box.js, `setDrawing`), and
 * `liveStroke` is the one being drawn; the page's ink shows both (drawing-ink.js). `z` or
 * ⌘Z in Draw mode takes back the last stroke drawn, its box up or not. The box's own Undo
 * takes back its draft's. Taking back the last one removes the drawing.
 *
 * As a stroke lifts or is taken back, the drawing's record gains the page's words it
 * stands over (`excerpt`), for whoever reads the comment without the page, and where its
 * element stood in its section (`at`), for the ink of a draft whose element a version
 * takes away. */
import { exactTarget } from "../../readings/resolved-target.js";
import {
  captureDrawingFrame,
  inkBounds,
  resolveDrawingFrame,
} from "./drawing-geometry.js";
import { elementFrame } from "../../dom/element-frame.js";
import { clippedContents, type ClipCache, shownBox } from "../../dom/geometry.js";
import type { Box } from "../../base/box.js";
import { clamp, hasArea } from "../../lib/rect.js";
import { intersect, overlaps } from "../../shared/rect.js";
import { COLLAPSE } from "../../state/kernel-facts.js";
import { excerptWords } from "../../lib/text-format.js";
import {
  elementFromPointAcross,
  elementOver,
  leafSurface,
  blockAt,
  pageBlocks,
  pageRuns,
  quoteFrom,
} from "../../readings/passages.js";
import { pageElementsAt, shownIn } from "../../readings/reading-place.js";
import {
  type AimTarget,
  aimTargetAt,
  anchoringIsReady,
  captured as capturedTarget,
  resolveAnchor,
  elementOf,
} from "../../readings/anchor-resolution.js";
import { coarsePointer } from "../../base/pointer.js";
import { TEXT_FIELD, WORD_FIELD } from "../../dom/control-selectors.js";
import { takesWords } from "../../dom/focus-targets.js";
import { closestAcross } from "../../shared/shadow-tree.js";
import { shownScheme } from "../../base/color-scheme.js";
import { PageModes, isPageModeActive, type PageMode } from "../../dom/page-modes.js";
import { reportedKeys } from "../../dom/keyboard/key-scopes.js";
import { sayKeys } from "../../dom/keyboard/shown-keys.js";
import { runsIf, type KeyRow, type KeyScope } from "../../dom/keyboard/key-reading.js";
import {
  DRAWING_COORDINATE_LIMIT,
  MAX_DRAWING_POINTS,
  MAX_DRAWING_STROKES,
  MAX_DRAWING_EXCERPT_LENGTH,
} from "./drawing-record.js";
import { Errors } from "../../transport/errors.js";
import {
  type AtomRead,
  createStateAtom,
  readAtom,
  type StateReading,
} from "../../base/state-atom.js";
import { enlargedPicture, inkOverPicture, pictureUnder } from "../../records/media.js";
import { registered } from "../../lib/effect-helpers.js";
import { Notifications } from "../../transport/notifications.js";
import type { Anchor as CommentAnchor, DraftDrawing } from "../../../types/domain.js";
import {
  boxAnchor,
  boxDraftAtom,
  boxHoldsWork,
  CommentBox,
  draftDrawing,
} from "./box.js";
import { nearestTarget } from "./select-mode.js";
import {
  Atom,
  AtomRegistry,
  Command,
  Context,
  Effect,
  Equal,
  Layer,
  Schema,
} from "/vendor/effect-ui.js";

const MIN_DISTANCE = 2;
const MIN_GESTURE = 4;
// How wide a stroke is under a finger, in CSS pixels.
const FINGER = 24;
const UNDO_STROKE = ["z", "Mod+z"];

const rounded = (value: number) => Number(value.toFixed(4));
const within = (value: number) =>
  rounded(clamp(value, -DRAWING_COORDINATE_LIMIT, DRAWING_COORDINATE_LIMIT));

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
  const bounds = inkBounds(ink);
  const extent = { ...bounds, top: bounds.top - UNDERLINE_REACH };
  const clips: ClipCache = new Map();
  const range = document.createRange();
  // The blocks a few hit tests find under the ink, and those beside each that it reaches.
  const shown = shownIn(extent);
  const runs = pageRuns();
  const { runsAt } = pageBlocks();
  const holderOf = ({ block, segments }: (typeof runs)[number]) =>
    block ?? elementOver(segments[0]!.node);
  const under = new Set<number>();
  for (const hit of shown)
    for (const from of runsAt.get(blockAt(hit) ?? hit) ?? [])
      for (const step of [-1, 1])
        for (let at = from; runs[at]; at += step) {
          if (at !== from && under.has(at)) break;
          if (!overlaps(extent, holderOf(runs[at]!).getBoundingClientRect())) break;
          under.add(at);
        }
  const segments = runs
    .filter((run, at) => under.has(at) || (!run.block && shown.has(holderOf(run))))
    .flatMap((run) => run.segments);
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
      const drawn = [...range.getClientRects()].some((rect) => {
        const box = clippedContents(rect, holder, clips);
        return box && overlaps(extent, box);
      });
      if (!drawn) continue;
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

type Anchor = CommentAnchor | null;
type Drawing = DraftDrawing;
type DrawingFrame = NonNullable<ReturnType<typeof elementFrame>>;
type Point = readonly [number, number];
type Stroke = Readonly<{
  // The target it began on, as its comment would name it, and what was under it there.
  anchor: Anchor;
  target: Element;
  at: Element;
  // What shows that target enlarged, where the stroke is drawn on that.
  shown: Element | null;
  // The visual inside the target its points are in the frame of, where they are.
  reference: Drawing["frame"];
  frame: DrawingFrame;
  points: readonly Point[];
  // How far the pointer has gone, and where it last was in the window.
  distance: number;
  last: Point | null;
  // The way it has gone in the window, as an SVG path.
  way: string;
}>;
const live = createStateAtom<Stroke | null>(null);
/** Whether ⌥ is held, so a press on the page aims or draws (aim.js). */
export const aimHeld = createStateAtom(false);
/** Where the pointer lifted the last stroke, until it goes elsewhere. */
export const liftedAt = createStateAtom<Point | null>(null);
/** The stroke being drawn. */
export const liveStroke: StateReading<Stroke | null> = live;
/** Whether Draw mode stands, or the press under way is drawing without it. */
export const pressDraws = (get: AtomRead) =>
  isPageModeActive(get, "draw") || get(live.atom) !== null;
// The draft the last stroke drawn went to, which Draw mode's undo takes it back from, and
// whether the user has been outside Draw mode since, after which a stroke goes by where it
// starts.
const latest = createStateAtom<Readonly<{ anchor: Anchor; left: boolean }> | null>(
  null,
);

const drawMode: PageMode = {
  id: "draw",
  ended: () => {
    live.set(null);
    const last = latest.peek();
    if (last) latest.set({ ...last, left: true });
  },
};

// The element a draft is about, or null once it has gone or its data has moved on.
const targetOf = (anchor: Anchor) =>
  anchor ? exactTarget(resolveAnchor(anchor)) : null;
// The frame of its points, where the enlarged picture shows it if the stroke is drawn there.
const frameOn = (
  target: Element | null,
  reference: Drawing["frame"],
  shown: Element | null = null,
) => {
  const source = target && resolveDrawingFrame(target, reference);
  const frame = source ? elementFrame(source) : null;
  const enlarged = shown && elementFrame(shown);
  // The file can have more pixels than the page's picture counts, as a 2x one does.
  if (!frame || !enlarged) return frame;
  const [x, y] = [enlarged.width / frame.width, enlarged.height / frame.height];
  return { ...frame, matrix: enlarged.matrix.scale(x, y) };
};

// What a stroke over `at` is drawn on, for the draft at `anchor` about `element`.
const drawnOnto = (get: AtomRead, anchor: Anchor, element: Element, at: Element) => {
  const held = draftDrawing(get, anchor);
  const reference = held ? held.frame : captureDrawingFrame(element, at);
  return { anchor, element, reference };
};
const drawnOnTarget = (get: AtomRead, target: AimTarget, at: Element) => {
  const { name: _, ...anchor } = target.anchor;
  return drawnOnto(get, anchor, target.element, at);
};

// The draft a stroke joins wherever it is drawn, or null where it starts a comment, as it
// does beside a comment on quoted words or a named mark, which takes no drawing.
function joined(get: AtomRead, at: Element) {
  const open = boxAnchor(get);
  const last = get(latest.atom);
  const anchor =
    open && !open.quote && !open.name && boxHoldsWork(get)
      ? open
      : last && !last.left && draftDrawing(get, last.anchor)
        ? last.anchor
        : null;
  const element = targetOf(anchor);
  return element && drawnOnto(get, anchor, element, at);
}

const area = ({ left, right, top, bottom }: Box) => (right - left) * (bottom - top);

// What a stroke goes round, or null where its ends stand further apart than half its
// extent, as a line's do. Of everything at the ring's middle, whatever covers it there, it
// is the target whose box the ring fits best: the largest share of the two together that
// both cover.
function ringed(get: AtomRead, { frame, points }: Stroke) {
  const ink = inWindow(points, frame);
  const [first, last] = [ink[0]!, ink.at(-1)!];
  const ring = inkBounds(ink);
  const { left, top } = ring;
  const [width, height] = [ring.right - left, ring.bottom - top];
  if (
    Math.hypot(last[0] - first[0], last[1] - first[1]) >
    Math.hypot(width, height) / 2
  )
    return null;
  const fitOf = (box: Box) => {
    const both = intersect(box, ring);
    const shared = hasArea(both) ? area(both) : 0;
    return shared / (area(box) + area(ring) - shared);
  };
  const at = pageElementsAt(left + width / 2, top + height / 2);
  const [best] = at
    .flatMap((element) => aimTargetAt(element) ?? [])
    .map((target) => ({ target, fits: fitOf(shownBox(target.element)) }))
    .sort((a, b) => b.fits - a.fits);
  return best ? drawnOnTarget(get, capturedTarget(best.target), at[0]!) : null;
}

// Strokes drawn in the frame `from`, as the frame `to` holds them.
const moved = (strokes: Drawing["strokes"], from: DrawingFrame, to: DrawingFrame) => {
  const across = to.matrix.inverse().multiply(from.matrix);
  return strokes.map((stroke) =>
    stroke.map(([x, y]) => {
      const point = across.transformPoint({ x, y });
      return [within(point.x), within(point.y)] as const;
    }),
  );
};
const inWindow = (points: readonly Point[], { matrix }: DrawingFrame) =>
  points.map(([x, y]): Point => {
    const point = matrix.transformPoint({ x, y });
    return [point.x, point.y];
  });
// What each of a drawing's strokes is about by itself, in their order. A drawing taken
// back from a comment says only what the comment was about.
const subjectsOf = ({ subjects, strokes, frame }: Drawing, anchor: Anchor) =>
  subjects ?? strokes.map(() => ({ anchor, ...(frame && { frame }) }));

// The stroke with the pointer at `x`, `y`, or null where its element has gone. A widget
// can redraw the target mid-stroke, so each point finds it and its frame again, and is
// kept in the target's own frame, which a scroll or a new layout then carries.
function extended(
  stroke: Omit<Stroke, "frame">,
  { clientX: x, clientY: y }: PointerEvent,
): Stroke | null {
  const target = targetOf(stroke.anchor);
  const frame = frameOn(target, stroke.reference, stroke.shown);
  if (!target || !frame) return null;
  const { last } = stroke;
  const step = last ? Math.hypot(x - last[0], y - last[1]) : 0;
  if (last && step < MIN_DISTANCE) return { ...stroke, target, frame };
  const local = frame.matrix.inverse().transformPoint({ x, y });
  const points = [...stroke.points, [within(local.x), within(local.y)] as const];
  return {
    ...stroke,
    target,
    frame,
    points:
      points.length > MAX_DRAWING_POINTS
        ? points.filter((_, at) => at % 2 === 0 || at === points.length - 1)
        : points,
    distance: stroke.distance + step,
    last: [x, y],
    way: `${stroke.way} ${x},${y}`,
  };
}

// The drawing's record, read as the page stands now: its frame's size, the window and the
// color scheme, which the agent's picture of the comment lays the page out in again.
function captured(
  strokes: Drawing["strokes"],
  subjects: NonNullable<Drawing["subjects"]>,
  frame: DrawingFrame,
  anchor: Anchor,
  reference: Drawing["frame"],
): Drawing {
  const { clientWidth, clientHeight } = document.documentElement;
  const section = elementOf(anchor);
  const sectionFrame = section && elementFrame(section);
  const placement = sectionFrame?.matrix.inverse().multiply(frame.matrix);
  const drawing: Drawing = {
    strokes,
    subjects,
    box: [rounded(frame.width), rounded(frame.height)],
    ...(reference && { frame: reference }),
    viewport: [clientWidth, clientHeight],
    scheme: shownScheme(),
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
  const said = wordsUnder(inWindow(strokes.flat(), frame));
  if (!said) return drawing;
  const excerpt = excerptWords(said, MAX_DRAWING_EXCERPT_LENGTH);
  return { ...drawing, excerpt };
}

// The draft Draw mode's undo takes a stroke from: the one the last stroke went to while it
// holds a drawing, else the open box's.
function undoTarget(get: AtomRead) {
  const last = get(latest.atom);
  if (last && draftDrawing(get, last.anchor)) return last;
  const open = get(boxDraftAtom);
  return open?.drawing ? open : null;
}

// The index of the stroke a finger at `x`, `y` is on in the draft at `anchor`, or -1.
function strokeAt(get: AtomRead, anchor: Anchor, [x, y]: Point) {
  const held = draftDrawing(get, anchor);
  const frame = held && frameOn(targetOf(anchor), held.frame);
  const ink = document.createElement("canvas").getContext("2d");
  if (!frame || !ink) return -1;
  ink.lineWidth = FINGER;
  return held.strokes.findIndex((points) =>
    ink.isPointInStroke(
      new window.Path2D(`M${inWindow(points, frame).join("L")}`),
      x,
      y,
    ),
  );
}

// The mode's scope keeps the toggle and Escape as the two ways out, and its undo with no
// stroke to take back does nothing rather than falling through to undo a gesture the user
// made outside the mode: the mode keeps the keys it declares while it can't run them.
const DRAW_SAID = ["draw.mode.undo", "draw.mode.exit"].map((command) => ({
  scope: "draw-mode",
  command,
}));
const drawScopes = Atom.make((get): readonly KeyScope[] => {
  const on = isPageModeActive(get, "draw");
  const door: KeyScope = {
    scope: "page",
    stands: "page",
    title: null,
    rows: [
      {
        command: "draw.mode.enter",
        title: "draw mode",
        keys: ["w"],
        touch: { words: "Draw mode" },
        does: runsIf(anchoringIsReady(get) && !on),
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
      does: runsIf(Boolean(undoTarget(get))),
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
class PressDraw extends Command.Service<PressDraw>()("leaf/PressDraw", {
  args: { command: Schema.String },
}) {}
/** Draw mode's keys, reported while the chrome draws them (document-root.js). */
export const DrawKeys = reportedKeys("DrawKeys", drawScopes, ({ command }) =>
  PressDraw.make({ command }),
);

type DrawService = Readonly<{
  /** Draws with an event of the press the pointer claim holds for a stroke, or hands
   *  `write` the field that a click in Draw mode, which draws nothing, goes to write in. */
  hear: (event: PointerEvent, write: (field: Element) => void) => void;
  /** Drops the stroke being drawn, where its press won't end one. */
  cancel: () => void;
  /** Takes the stroke at index `at` off the draft at `anchor`, its last unless named. */
  undo: (anchor: Anchor, at?: number) => void;
  /** Takes the drawing off the draft at `anchor`. */
  remove: (anchor: Anchor) => void;
}>;
export class Draw extends Context.Service<Draw, DrawService>()("leaf/Draw") {
  /** The strokes, and what the mode's keys do. */
  static readonly layer = PressDraw.toLayer(
    Effect.gen(function* () {
      const modes = yield* PageModes;
      const { announce } = yield* Notifications;
      const draw = yield* Draw;
      const press = (command: string) => {
        if (command === "draw.mode.enter") {
          modes.enter(drawMode);
          announce((get) => `Draw mode. ${sayKeys(get, DRAW_SAID)}`);
        } else if (command === "draw.mode.undo") {
          const on = undoTarget(readAtom);
          if (on) draw.undo(on.anchor);
        } else {
          modes.leave("draw");
          announce("Draw mode off");
        }
      };
      return ({ command }) => Effect.sync(() => press(command));
    }),
  ).pipe(
    Layer.provideMerge(
      Layer.effect(
        Draw,
        Effect.gen(function* () {
          const registry = yield* AtomRegistry.AtomRegistry;
          const comment = yield* CommentBox;
          const errors = yield* Errors;
          const { announce } = yield* Notifications;
          const get: AtomRead = (atom) => registry.get(atom);
          const drop = (why: string) => {
            live.set(null);
            announce(why);
          };

          const begin = (event: PointerEvent) => {
            const { clientX: x, clientY: y } = event;
            const nowhere = () =>
              void errors.raiseError("Draw on or beside something on the page.");
            const hit = elementFromPointAcross(x, y);
            const at = pictureUnder(get, hit);
            if (!at || leafSurface(at)) return nowhere();
            const aimed = aimTargetAt(at) ?? nearestTarget({ x, y });
            const draft = joined(get, at);
            // Beside nothing, a stroke can still join the draft.
            const on = aimed ? drawnOnTarget(get, capturedTarget(aimed), at) : draft;
            if (!on) return nowhere();
            const { anchor, element: target, reference } = on;
            // A moving visual freezes what it shows before the stroke reads its frame.
            target.dispatchEvent(
              new Event("lf-inspect", { bubbles: true, composed: true }),
            );
            const held = draftDrawing(get, (draft ?? on).anchor);
            const shown = hit === at ? null : hit;
            const empty = { points: [], distance: 0, last: null, way: "M" };
            const stroke = extended(
              { anchor, target, at, shown, reference, ...empty },
              event,
            );
            if (!stroke) nowhere();
            else if (held && held.strokes.length >= MAX_DRAWING_STROKES)
              errors.raiseError(`A drawing holds ${MAX_DRAWING_STROKES} strokes.`);
            else live.set(stroke);
          };
          const undo: DrawService["undo"] = (anchor, at = -1) => {
            const held = draftDrawing(get, anchor);
            if (!held) return;
            const subjects = subjectsOf(held, anchor).toSpliced(at, 1);
            let strokes: Drawing["strokes"] = held.strokes.toSpliced(at, 1);
            let on = { anchor, frame: held.frame };
            let frame = frameOn(targetOf(anchor), held.frame);
            // The comment is about what its first stroke is.
            const first = at === 0 && subjects[0];
            if (first && frame && comment.canRefile(anchor, first.anchor)) {
              const next = frameOn(targetOf(first.anchor), first.frame);
              if (next) {
                strokes = moved(strokes, frame, next);
                on = { anchor: first.anchor, frame: first.frame };
                frame = next;
                latest.set({ left: true, ...get(latest.atom), anchor: on.anchor });
              }
            }
            // Where the element has gone, the words go too, since they spoke for strokes
            // that are no longer all there.
            const { excerpt: _excerpt, ...unread } = held;
            comment.setDrawing(
              anchor,
              !strokes.length
                ? null
                : frame
                  ? captured(strokes, subjects, frame, on.anchor, on.frame)
                  : { ...unread, strokes, subjects },
              on.anchor,
            );
            announce(
              strokes.length
                ? `Stroke undone; ${strokes.length} left.`
                : "Last stroke undone; drawing removed.",
            );
          };
          const lift = (
            stroke: Stroke,
            { clientX, clientY, pointerType }: PointerEvent,
            write: (field: Element) => void,
          ) => {
            const { distance, points } = stroke;
            if (distance < MIN_GESTURE || points.length < 2) {
              // The field pressed, or the one whose control was, as a Send is.
              const at = elementFromPointAcross(clientX, clientY);
              const box = closestAcross(at, `.lf-compose-seat, ${WORD_FIELD}`);
              const field = box?.querySelector(TEXT_FIELD) ?? box;
              if (!takesWords(field)) {
                // A finger in the mode has no other press to take a stroke off by.
                const held = pointerType === "touch" && undoTarget(get);
                const on = held ? strokeAt(get, held.anchor, [clientX, clientY]) : -1;
                if (!held || on < 0)
                  return drop("Drag to draw; a click leaves no mark.");
                live.set(null);
                return undo(held.anchor, on);
              }
              live.set(null);
              return write(field);
            }
            if (pointerType !== "touch") liftedAt.set([clientX, clientY]);
            if (stroke.shown) get(enlargedPicture.atom)?.close(() => keep(stroke));
            else keep(stroke);
          };
          // Puts a stroke in its draft, as the page stands now.
          const keep = (drawn: Stroke) => {
            const frame = frameOn(targetOf(drawn.anchor), drawn.reference);
            if (!frame)
              return drop("Stroke canceled because its page element changed.");
            const stroke = { ...drawn, frame };
            const own = ringed(get, stroke) ?? { ...stroke, element: stroke.target };
            const { anchor, element, reference } = joined(get, stroke.at) ?? own;
            const on = frameOn(element, reference);
            if (!on) return drop("Stroke canceled because its page element changed.");
            // A draft settled mid-stroke leaves this stroke to start a drawing of its own.
            const held = draftDrawing(get, anchor);
            const strokes = [
              ...(held?.strokes ?? []),
              ...moved([stroke.points], frame, on),
            ];
            const subjects = [
              ...(held ? subjectsOf(held, anchor) : []),
              { anchor: own.anchor, ...(own.reference && { frame: own.reference }) },
            ];
            latest.set({ anchor, left: !isPageModeActive(get, "draw") });
            comment.open(anchor, {
              drawing: captured(strokes, subjects, on, anchor, reference),
              focus: !coarsePointer.matches,
            });
            live.set(null);
            announce(held ? "Stroke added to the drawing." : "Drawing captured.");
          };

          // The viewer covers the page's ink, so it draws the stroke itself.
          yield* registered(() =>
            registry.subscribe(live.atom, (stroke) =>
              inkOverPicture.set(stroke?.shown ? stroke.way : ""),
            ),
          );
          return Draw.of({
            hear: (event, write) => {
              if (event.type === "pointerdown") return begin(event);
              const drawing = live.peek();
              if (!drawing) return;
              const stroke = extended(drawing, event);
              if (!stroke) drop("Stroke canceled because its page element changed.");
              else if (event.type === "pointerup") lift(stroke, event, write);
              else live.set(stroke);
            },
            cancel: () => {
              if (live.peek()) drop("Stroke canceled.");
            },
            undo,
            remove: (anchor) => {
              if (!draftDrawing(get, anchor)) return;
              comment.setDrawing(anchor, null);
              announce("Drawing removed.");
            },
          });
        }),
      ),
    ),
  );
}
