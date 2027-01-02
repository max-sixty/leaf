/* The page's ink: each drawing the user has sent, each one drafted and not sent, and the
 * stroke being drawn, over what it was drawn on.
 *
 * A drawing's strokes are coordinates in its target's local frame (drawing-record.js), and
 * each mark is an `<svg>` whose `viewBox` is the strokes' extent there, so it is drawn
 * again only as its drawing changes. One Mount stands each mark's box over its target's
 * frame (dom/element-frame.js), scaled and turned as the frame is, in the planes of what
 * carries the target (readings/target-paint-geometry.js, `paintHomes`), so a scroll
 * carries the ink and a pane cuts it along the axis it scrolls. Ink still being drawn is
 * cut by nothing.
 * The scale goes to the box's size rather than its transform, since the path's stroke
 * keeps its width through a `viewBox`'s stretch (`vector-effect`) and not through a
 * transform's. Text that reflows moves under a mark and can leave its circle.
 *
 * A sent drawing stands on the element it was drawn on, wherever its thread has moved
 * since, where the thread's ink stands (`inkStands`).
 *
 * A draft whose element a revision took away stands parked in the section that held it,
 * where the element stood (the record's `at`). The thread or draft is the accessible
 * representation of its ink, so assistive technology never meets the layer.
 *
 * A press on a stroke of the open box's drawing takes that stroke off, unless the press
 * would draw (`takesStrokes`). The user sees which strokes will go where they drew them,
 * and a ring that missed is the thing to press. */
import {
  Atom,
  Equal,
  Html,
  Mount,
  Positioning,
  Schema,
  Stream,
  UiAtom,
  UiSchema,
} from "/vendor/effect-ui.js";
import { keepsFocus } from "../../lib/effect-helpers.js";
import {
  drawStands,
  paintHomes,
  type SetPaint,
} from "../../readings/target-paint-geometry.js";
import { exactTarget } from "../../readings/resolved-target.js";
import { elementOf, resolveAnchor } from "../../readings/anchor-resolution.js";
import { elementFrame } from "../../dom/element-frame.js";
import type { AtomRead } from "../../base/state-atom.js";
import { annotationMode, runtimeAtoms } from "../../state/context.js";
import { threadList, type ThreadCollection } from "../../records/thread/state.js";
import {
  pendingPlacement,
  savedDraftPlace,
} from "../../records/thread/anchor-placement.js";
import { anchoredCommentBoxCtx } from "../../records/drafts.js";
import { annotationsHiddenAtom } from "../annotation-layer.js";
import { pageMoved } from "../page-geometry.js";
import { heldDrawings } from "./box.js";
import { resolveDrawingFrame } from "./drawing-geometry.js";
import { aims, placedTip } from "../../shared/tooltip.js";
import type { Anchor, DraftDrawing } from "../../../types/domain.js";
import type { DrawingInk as Ink } from "./drawing-record.js";
import { isPageModeActive } from "../../dom/page-modes.js";
import { aimHeld, liftedAt, liveStroke, RemoveStroke } from "./drawing.js";

const FRAME_MIN = 1;

// A mark: what the view draws (its class, the thread it is the drawing of, its strokes'
// extent and path), and where it stands, on `target`'s frame (`frame`), or carried into
// a section from the element it was drawn on (`at`).
type Mark = Readonly<{
  key: string;
  className: string;
  thread: string | null;
  box: readonly [number, number, number, number];
  d: string;
  target: Element;
  frame: Ink["frame"];
  at: DOMMatrixReadOnly | null;
  cut: boolean;
  // Each stroke to press off, as an SVG element's points.
  strokes: readonly string[];
}>;

// The strokes' extent in their frame, at least `FRAME_MIN` along each axis, centered on
// them, so a dot still has a box.
function extent(strokes: Ink["strokes"]) {
  const points = strokes.flat();
  const xs = points.map(([x]) => x);
  const ys = points.map(([, y]) => y);
  const left = Math.min(...xs);
  const right = Math.max(...xs);
  const top = Math.min(...ys);
  const bottom = Math.max(...ys);
  const width = Math.max(right - left, FRAME_MIN);
  const height = Math.max(bottom - top, FRAME_MIN);
  return [
    (left + right - width) / 2,
    (top + bottom - height) / 2,
    width,
    height,
  ] as const;
}

// One path, one subpath per stroke: each stroke lifts the pen with its own move.
const pathData = (strokes: Ink["strokes"]) =>
  strokes
    .flatMap((stroke) =>
      stroke.map(
        ([x, y], index) => `${index ? "L" : "M"} ${x.toFixed(4)} ${y.toFixed(4)}`,
      ),
    )
    .join(" ");

const mark = (
  key: string,
  className: string,
  drawing: Ink,
  target: Element,
  {
    thread = null,
    at = null,
  }: { thread?: string | null; at?: DOMMatrixReadOnly | null },
): Mark | null =>
  drawing.strokes.some((stroke) => stroke.length)
    ? {
        key,
        className,
        thread,
        box: extent(drawing.strokes),
        d: pathData(drawing.strokes),
        target,
        frame: at ? undefined : drawing.frame,
        at,
        cut: className !== "lf-drawing-active",
        strokes: className === "lf-drawing-pending" ? drawing.strokes.map(String) : [],
      }
    : null;

// Where a draft's ink stands: on its element, or parked in its section where the element
// stood once a revision took the element away; null where the section has gone too. A
// temporarily hidden visual part can return with its original frame, so its containing
// widget, a travel fallback, is no place to park its ink. Placement places the draft
// again as the page changes, so the ink reads where it stands again then.
function draftMark(
  get: AtomRead,
  anchor: Anchor | null,
  drawing: DraftDrawing,
  open: boolean,
) {
  const ctx = anchoredCommentBoxCtx(anchor);
  savedDraftPlace(get, ctx);
  if (open) pendingPlacement(get);
  const found = anchor ? resolveAnchor(anchor) : null;
  const target = exactTarget(found);
  const key = `draft ${ctx}`;
  if (target && resolveDrawingFrame(target, drawing.frame))
    return mark(
      key,
      open ? "lf-drawing-pending" : "lf-drawing-parked",
      drawing,
      target,
      {},
    );
  if (found?.status === "fallback" || !drawing.at) return null;
  const section = elementOf(anchor);
  return section
    ? mark(key, "lf-drawing-parked", drawing, section, {
        at: new window.DOMMatrix([...drawing.at]),
      })
    : null;
}

/** Whether the page shows `thread`'s drawing: on each version that writes what it was
 *  drawn on as it was (`drawn_on`). Resolving the thread takes it off the current one,
 *  but not off an older one opened at its own address, where the user goes to see what
 *  was drawn. */
export const inkStands = (
  get: AtomRead,
  { root, drawn_on, resolved }: ThreadCollection["threads"][number],
) =>
  Boolean(root.drawing) &&
  !drawn_on &&
  (!resolved || (!get(runtimeAtoms.live) && !get(runtimeAtoms.showsActive)));

// The threads whose drawings the page shows, read apart from where they stand, so a
// scroll or a draft reads only the threads that draw.
const drawnThreadsAtom = Atom.make((get) =>
  annotationMode === "overlay" && !get(annotationsHiddenAtom)
    ? threadList(get).flatMap((thread) => {
        const { anchor, drawing } = thread.root;
        return drawing && anchor && inkStands(get, thread)
          ? [{ id: thread.id, anchor, drawing }]
          : [];
      })
    : [],
);

/** The marks the page shows, in paint order: the sent drawings, the drafts, and the
 *  stroke being drawn over them. */
const inkAtom = Atom.make((get): readonly Mark[] => {
  get(pageMoved);
  const live = get(liveStroke.atom);
  const adding = live && anchoredCommentBoxCtx(live.anchor);
  const posted = get(drawnThreadsAtom).flatMap(({ id, anchor, drawing }) => {
    const target = exactTarget(resolveAnchor(anchor));
    const sent =
      target &&
      mark(`posted ${id}`, "lf-drawing-posted", drawing, target, { thread: id });
    return sent ? [sent] : [];
  });
  const held = heldDrawings(get);
  const drafts = held.flatMap(({ anchor, drawing, open }) => {
    if (adding !== null && anchoredCommentBoxCtx(anchor) === adding) return [];
    const draft = draftMark(get, anchor, drawing, open);
    return draft ? [draft] : [];
  });
  const active =
    live &&
    mark(
      "active",
      "lf-drawing-active",
      {
        strokes: [
          ...(held.find(({ anchor }) => anchoredCommentBoxCtx(anchor) === adding)
            ?.drawing.strokes ?? []),
          live.points,
        ],
        ...(live.reference && { frame: live.reference }),
      },
      live.target,
      {},
    );
  return [...posted, ...drafts, ...(active ? [active] : [])];
});

// Not under the pointer that has just drawn one, where the press would seem to offer
// what the user has that moment done to be undone.
const takesStrokes = (get: AtomRead) =>
  !isPageModeActive(get, "draw") && !get(aimHeld.atom) && !get(liftedAt.atom);
const FacesShare = UiAtom.share(
  Atom.make((get) => {
    const takes = takesStrokes(get);
    return get(inkAtom).map(({ key, className, thread, box, d, strokes }) => ({
      key,
      className,
      thread,
      viewBox: box.join(" "),
      d,
      strokes: takes ? strokes : [],
    }));
  }).pipe(Atom.withEquality(Equal.equals)),
  { name: "DrawingInk.faces" },
);

// The marks' stands and boxes (readings/target-paint-geometry.js, `paintHomes`).
const ink = paintHomes("DrawingInk");
const Homes = UiAtom.share(ink.atom, { name: "DrawingInk.homes" });

// Where `mark`'s box stands: the client point its strokes' extent starts at in its
// frame, sized by the frame's scale along each axis and turned by the rest of the
// frame's transform, and at least `FRAME_MIN` pixels along each axis about its middle,
// since an engine draws nothing in a box that rounds to no size, as a straight stroke's
// does on a picture shrunk far below its pixels. Null where its frame stands nowhere.
function standing({ box, at }: Mark, source: Element) {
  const read = elementFrame(source);
  if (!read) return null;
  const matrix = at ? read.matrix.multiply(at) : read.matrix;
  const [x, y, width, height] = box;
  const { a, b, c, d } = matrix;
  const sx = Math.hypot(a, b);
  const sy = Math.hypot(c, d);
  if (!sx || !sy) return null;
  const across = Math.max(width * sx, FRAME_MIN);
  const down = Math.max(height * sy, FRAME_MIN);
  const turned = [a / sx, b / sx, c / sy, d / sy] as const;
  const middle = matrix.transformPoint({ x: x + width / 2, y: y + height / 2 });
  const corner = {
    x: middle.x - (turned[0] * across + turned[2] * down) / 2,
    y: middle.y - (turned[1] * across + turned[3] * down) / 2,
  };
  const still = Math.abs(turned[0]! - 1) < 1e-6 && Math.abs(turned[3]! - 1) < 1e-6;
  return {
    rect: {
      left: corner.x,
      top: corner.y,
      right: corner.x + across,
      bottom: corner.y + down,
    },
    style: { transform: still ? "" : `matrix(${turned.join(", ")}, 0, 0)` },
  };
}

// Every mark over its frame, again as the marks change and as the page moves under them,
// both of which `inkAtom` reads.
const inkPaint = Atom.make((get): SetPaint => {
  const marks = get(inkAtom).flatMap((mark) => {
    const target = mark.at ? mark.target : resolveDrawingFrame(mark.target, mark.frame);
    return target ? [{ mark, target }] : [];
  });
  return {
    items: () =>
      marks.flatMap(({ mark, target }) => {
        const stands = standing(mark, target);
        return stands ? [{ node: mark.key, target, cut: mark.cut, ...stands }] : [];
      }),
    watches: marks.map(({ target }) => target),
  };
});

const Aimed = Schema.NullOr(
  Schema.Struct({ points: Schema.String, rect: Positioning.Rect }),
);
const InkMessage = UiSchema.TaggedEnum({
  PressedStroke: { at: Schema.Number },
  AimedAt: { aimed: Aimed },
});
// The stroke the user points at, which a tooltip says a press takes off.
const AimedStroke = Mount.makeStream(
  "DrawingInk.stroke",
  { args: { points: Schema.String } },
  (node: Element, { points }) =>
    Stream.map(aims(node), (on) => {
      const { x, y, width, height } = node.getBoundingClientRect();
      const aimed = on ? { points, rect: { x, y, width, height } } : null;
      return InkMessage.AimedAt({ aimed });
    }),
);
/** The page's ink, which the chrome draws (document-root.js), each mark in the stand the
 *  last pass stood it in. */
export const DrawingInk = Html.component({
  name: "leaf/DrawingInk",
  model: Aimed,
  message: InkMessage,
  reads: { faces: FacesShare, homes: Homes },
}).make({
  init: () => null,
  update: {
    PressedStroke: ($, { at }) => $.run(RemoveStroke.make({ at })),
    AimedAt: (_$, { aimed }) => aimed,
  },
  view: (h, aimed) => {
    const faces = new Map(h.reads.faces.map((face) => [face.key, face]));
    return h.div
      .attrs({ class: "lf-ui lf-drawings", "aria-hidden": "true" })
      .onMount(ink.Place({ paint: inkPaint }))
      .children(
        drawStands(
          h,
          h.reads.homes,
          (key) => {
            const face = faces.get(key);
            return face
              ? h.svg
                  .key(key)
                  .attrs({
                    class: `lf-drawing-mark ${face.className}`,
                    "data-lf-thread": face.thread ?? undefined,
                    viewBox: face.viewBox,
                    preserveAspectRatio: "none",
                    "aria-hidden": "true",
                  })
                  .onMount(ink.Stand({ key }))
                  .children(
                    h.path.attrs({
                      d: face.d,
                      fill: "none",
                      "vector-effect": "non-scaling-stroke",
                    }),
                    face.strokes.map((points, at) =>
                      h.polyline
                        .key(String(at))
                        .attrs({ points, "vector-effect": "non-scaling-stroke" })
                        .onMount(AimedStroke({ points }))
                        .on("mousedown", () => undefined, keepsFocus)
                        .on("click", InkMessage.PressedStroke({ at })),
                    ),
                  )
              : null;
          },
          ink.Stand,
        ),
        aimed && h.reads.faces.some(({ strokes }) => strokes.includes(aimed.points))
          ? placedTip(h, {
              at: aimed.rect,
              name: "Remove this stroke",
              dismissed: InkMessage.AimedAt({ aimed: null }),
            })
          : null,
      );
  },
});
