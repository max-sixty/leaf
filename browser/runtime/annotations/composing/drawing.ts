/* Draw mode, and the strokes the user draws in it or by a drag with ⌥ held.
 *
 * While the mode stands, a drag anywhere on the page draws, over a widget's controls too,
 * and so does one with ⌥ held outside it; the pointer claim takes the press from the page
 * and hands its events here (pointer-claim.js). A stroke belongs to the comment draft of
 * the target under its first point, or of the target nearest a point in empty space. Until
 * the user leaves the mode, later strokes join the same draft wherever they start, while it
 * still holds a drawing.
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
import { captureDrawingFrame, resolveDrawingFrame } from "./drawing-geometry.js";
import { elementFrame } from "../../dom/element-frame.js";
import { clippedContents, type ClipCache } from "../../dom/geometry.js";
import { clamp } from "../../lib/rect.js";
import { overlaps } from "../../shared/rect.js";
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
import { shownIn } from "../../readings/reading-place.js";
import {
  aimTargetAt,
  anchoringIsReady,
  captured as capturedTarget,
  resolveAnchor,
  elementOf,
  withPicture,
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
import { Notifications } from "../../transport/notifications.js";
import type { Anchor as CommentAnchor, DraftDrawing } from "../../../types/domain.js";
import { boxDraftAtom, CommentBox, draftDrawing } from "./box.js";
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
const UNDO_STROKE = ["z", "Mod+z"];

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
  // The draft it goes to, and the target it is drawn on now.
  anchor: Anchor;
  target: Element;
  // The visual inside the target its points are in the frame of, where they are.
  reference: Drawing["frame"];
  frame: DrawingFrame;
  points: readonly Point[];
  // How far the pointer has gone, and where it last was in the window.
  distance: number;
  last: Point | null;
}>;
const live = createStateAtom<Stroke | null>(null);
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
const frameOn = (target: Element | null, reference: Drawing["frame"]) => {
  const source = target && resolveDrawingFrame(target, reference);
  return source ? elementFrame(source) : null;
};

// Where a stroke starting at `x`, `y` goes: with the last one while Draw mode stands and
// its draft holds it, else to the target there.
function drawnOn(get: AtomRead, { clientX: x, clientY: y }: PointerEvent) {
  const last = latest.peek();
  const held = last && !last.left ? draftDrawing(get, last.anchor) : null;
  const joined = held && targetOf(last!.anchor);
  if (joined) return { anchor: last!.anchor, element: joined, reference: held.frame };
  const at = elementFromPointAcross(x, y);
  if (!at || leafSurface(at)) return null;
  const target = capturedTarget(aimTargetAt(at) ?? nearestTarget({ x, y }));
  if (!target) return null;
  const { element } = target;
  // The strokes say where in the target, so the anchor keeps only which picture it is.
  const { name: _, shown: __, ...place } = target.anchor;
  const anchor = withPicture(place, at);
  const drawing = draftDrawing(get, anchor);
  return {
    anchor,
    element,
    reference: drawing ? drawing.frame : captureDrawingFrame(element, at),
  };
}

// The stroke with the pointer at `x`, `y`, or null where its element has gone. A widget
// can redraw the target mid-stroke, so each point finds it and its frame again, and is
// kept in the target's own frame, which a scroll or a new layout then carries.
function extended(
  stroke: Omit<Stroke, "frame">,
  { clientX: x, clientY: y }: PointerEvent,
): Stroke | null {
  const target = targetOf(stroke.anchor);
  const frame = frameOn(target, stroke.reference);
  if (!target || !frame) return null;
  const { last } = stroke;
  const step = last ? Math.hypot(x - last[0], y - last[1]) : 0;
  if (last && step < MIN_DISTANCE) return { ...stroke, target, frame };
  const local = frame.matrix.inverse().transformPoint({ x, y });
  const within = (value: number) =>
    rounded(clamp(value, -DRAWING_COORDINATE_LIMIT, DRAWING_COORDINATE_LIMIT));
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
  };
}

// The drawing's record, read as the page stands now: its frame's size, the window and the
// color scheme, which the agent's picture of the comment lays the page out in again.
function captured(
  strokes: Drawing["strokes"],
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
  const said = wordsUnder(
    drawing.strokes.flat().map(([x, y]) => {
      const point = frame.matrix.transformPoint({ x, y });
      return [point.x, point.y];
    }),
  );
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
  /** Takes back the last stroke of the draft at `anchor`. */
  undo: (anchor: Anchor) => void;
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
            const on = drawnOn(get, event);
            // A moving visual freezes what it shows before the stroke reads its frame.
            on?.element.dispatchEvent(
              new Event("lf-inspect", { bubbles: true, composed: true }),
            );
            const held = on && draftDrawing(get, on.anchor);
            const stroke =
              on &&
              extended(
                { ...on, target: on.element, points: [], distance: 0, last: null },
                event,
              );
            if (!stroke) errors.raiseError("Draw on or beside something on the page.");
            else if (held && held.strokes.length >= MAX_DRAWING_STROKES)
              errors.raiseError(`A drawing holds ${MAX_DRAWING_STROKES} strokes.`);
            else live.set(stroke);
          };
          const lift = (
            { anchor, frame, points, reference, distance }: Stroke,
            { clientX, clientY }: PointerEvent,
            write: (field: Element) => void,
          ) => {
            if (distance < MIN_GESTURE || points.length < 2) {
              // The field pressed, or the one whose control was, as a Send is.
              const at = elementFromPointAcross(clientX, clientY);
              const box = closestAcross(at, `.lf-compose-seat, ${WORD_FIELD}`);
              const field = box?.querySelector(TEXT_FIELD) ?? box;
              if (!takesWords(field))
                return drop("Drag to draw; a click leaves no mark.");
              live.set(null);
              return write(field);
            }
            // A draft settled mid-stroke leaves this stroke to start a drawing of its own.
            const held = draftDrawing(get, anchor);
            const strokes = [...(held?.strokes ?? []), points];
            latest.set({ anchor, left: !isPageModeActive(get, "draw") });
            comment.open(anchor, {
              drawing: captured(strokes, frame, anchor, reference),
              focus: !coarsePointer.matches,
            });
            live.set(null);
            announce(held ? "Stroke added to the drawing." : "Drawing captured.");
          };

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
            undo: (anchor) => {
              const held = draftDrawing(get, anchor);
              if (!held) return;
              const frame = frameOn(targetOf(anchor), held.frame);
              const strokes = held.strokes.slice(0, -1);
              // Where the element has gone, the words go too, since they spoke for strokes
              // that are no longer all there.
              const { excerpt: _excerpt, ...unread } = held;
              comment.setDrawing(
                anchor,
                !strokes.length
                  ? null
                  : frame
                    ? captured(strokes, frame, anchor, held.frame)
                    : { ...unread, strokes },
              );
              announce(
                strokes.length
                  ? `Stroke undone; ${strokes.length} left.`
                  : "Last stroke undone; drawing removed.",
              );
            },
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
