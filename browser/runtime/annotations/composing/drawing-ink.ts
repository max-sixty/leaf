/* The page's ink: each drawing the user has sent, each one drafted and not sent, and the
 * stroke being drawn, over what it was drawn on.
 *
 * A drawing's strokes are coordinates in its target's local frame
 * (drawing-record.js), and each mark draws them as they are: the view draws an `<svg>`
 * whose `viewBox` is the strokes' extent in that frame and whose path is the strokes
 * (`DrawingInk`, which the chrome draws, document-root.js), so a mark is drawn again only
 * as its drawing changes. Where the frame stands on screen is the placement's: one Mount
 * on the layer reads each target's frame (dom/element-frame.js) and stands the mark's
 * box over it (readings/target-paint-geometry.js, `paintHomes`), sized to the frame's
 * scale along each axis, the `viewBox` stretching the strokes to it, and turned by
 * whatever turns the frame. The path's stroke doesn't scale (`vector-effect`), which
 * holds for a `viewBox`'s stretch in every engine and for a CSS transform's turn, but
 * not for a transform's scale, so the scale goes to the box's size and only the turn to
 * its transform. A frame sheared by a page's skew turns its ink with the shear, its
 * stroke a little uneven.
 *
 * Each mark stands in the frames that cut its target, anchored to it, so every scroll
 * that moves the target carries it without extending the document's overflow, and a
 * pane scrolling its target away cuts it at its edge. Ink still being drawn is cut by
 * nothing, since the pen goes where the user puts it. HTML layout growth does not
 * stretch ink, since an HTML frame is its box in CSS pixels; text that reflows moves
 * under a mark and can leave its circle. A picture's intrinsic frame carries its ink as
 * it resizes.
 *
 * What the page shows (`inkAtom`): the sent drawings, on a page whose annotations Leaf
 * presents (state/context.js, `annotationMode`), each where placement stands its thread
 * (records/thread/anchor-placement.js); every draft holding a drawing, the open box's as
 * pending and the others parked (composing/anchored-comment-box.js, `heldDrawings`), and
 * a draft whose element a revision took away parked in the section that held it, where
 * the element stood (the record's `at`), which placement says again as it places the
 * draft; and the stroke being drawn (`liveStroke`), with the drawing it adds to, in
 * place of that draft's own mark. A draft or stroke the user can see stands in the
 * gesture's own task. The draft or ordinary thread is the accessible representation of
 * its ink, so the layer is hidden from assistive technology. */
import {
  Atom,
  AtomRegistry,
  Component,
  Effect,
  Equal,
  Html,
  Mount,
  Schema,
  Stream,
  UiAtom,
} from "/vendor/effect-ui.js";
import { cancelRender, nextRender, sizeObserver } from "../../lib/frame-pass.js";
import { drawStands, paintHomes } from "../../readings/target-paint-geometry.js";
import { exactTarget } from "../../readings/resolved-target.js";
import { elementOf, resolveAnchor } from "../../readings/anchor-resolution.js";
import { elementFrame } from "../../dom/element-frame.js";
import {
  createStateAtom,
  invalidate,
  invalidation,
  type AtomRead,
} from "../../base/state-atom.js";
import { annotationMode } from "../../state/context.js";
import { threadList } from "../../records/thread/state.js";
import {
  pendingPlacement,
  placedThread,
  savedDraftPlace,
} from "../../records/thread/anchor-placement.js";
import { anchoredCommentBoxCtx } from "../../records/drafts.js";
import { heldDrawings } from "./anchored-comment-box.js";
import { resolveDrawingFrame } from "./drawing-geometry.js";
import type { Anchor, DraftDrawing } from "../../../types/domain.js";
import type { DrawingInk as Ink } from "./drawing-record.js";

const FRAME_MIN = 1;

/** The stroke being drawn, as the drawing it adds to will stand once it lifts: the draft
 *  it goes to (`anchor`), what it is drawn on, and the drawing's strokes with its own.
 *  The drawing controller alone sets it (drawing.js). */
export const liveStroke = createStateAtom<{
  readonly anchor: Anchor | null;
  readonly target: Element;
  readonly drawing: Ink;
} | null>(null);

// What moves the page under the ink, which the page's geometry says of a scroll, a
// layout change, a resize and the page's shell (panel/page-geometry.js), and the ink's
// placement of a change in a target's size: each mark stands again, and a draft's is
// read again where it stands, as a picture inside its element replaced may park it.
const inkMoved = invalidation();
/** The page moved under the ink: stand each mark again. */
export const inkShifted = () => invalidate(inkMoved);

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
}>;

// The strokes' extent in their frame, at least `FRAME_MIN` along each axis, centred on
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

/** The marks the page shows, in paint order: the sent drawings, the drafts, and the
 *  stroke being drawn over them. */
const inkAtom = Atom.make((get): readonly Mark[] => {
  get(inkMoved);
  const live = get(liveStroke.atom);
  const adding = live && anchoredCommentBoxCtx(live.anchor);
  const posted =
    annotationMode === "overlay"
      ? threadList(get).flatMap((thread) => {
          if (thread.resolved || !thread.root.drawing) return [];
          const target = exactTarget(placedThread(get, thread.id));
          const sent =
            target &&
            mark(
              `posted ${thread.id}`,
              "lf-drawing-posted",
              thread.root.drawing,
              target,
              {
                thread: thread.id,
              },
            );
          return sent ? [sent] : [];
        })
      : [];
  const drafts = heldDrawings(get).flatMap(({ anchor, drawing: held, open }) => {
    if (adding !== null && anchoredCommentBoxCtx(anchor) === adding) return [];
    const draft = draftMark(get, anchor, held, open);
    return draft ? [draft] : [];
  });
  const active =
    live && mark("active", "lf-drawing-active", live.drawing, live.target, {});
  return [...posted, ...drafts, ...(active ? [active] : [])];
});

// What the view draws of a mark.
const Face = Schema.Struct({
  key: Schema.String,
  className: Schema.String,
  thread: Schema.NullOr(Schema.String),
  viewBox: Schema.String,
  d: Schema.String,
});
const FacesShare = UiAtom.share(
  Atom.make((get) =>
    get(inkAtom).map(({ key, className, thread, box, d }) => ({
      key,
      className,
      thread,
      viewBox: box.join(" "),
      d,
    })),
  ).pipe(Atom.withEquality(Equal.equals)),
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
function standing({ box, target, frame, at }: Mark) {
  const source = at ? target : resolveDrawingFrame(target, frame);
  const read = source && elementFrame(source);
  if (!source || !read) return null;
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
    source,
    rect: {
      left: corner.x,
      top: corner.y,
      right: corner.x + across,
      bottom: corner.y + down,
    },
    style: { transform: still ? "" : `matrix(${turned.join(", ")}, 0, 0)` },
  };
}

// The ink's placement: every mark stood over its frame in a rendering pass, again as the
// marks change and as the page moves under them (`inkShifted`), which may leave every
// mark as it was and move where its frame stands.
const PlaceInk = Mount.make("DrawingInk.place", {}, (layer: HTMLElement) =>
  Effect.gen(function* () {
    const registry = yield* AtomRegistry.AtomRegistry;
    let marks: readonly Mark[] = [];
    let frame = 0;
    let observed = new Set<Element>();
    const sizes = sizeObserver(inkShifted);
    const unfollow = registry.subscribe(inkMoved, () => marks.length && schedule());
    const place = () => {
      frame = 0;
      const items = marks.flatMap((mark) => {
        const stands = standing(mark);
        return stands
          ? [
              {
                node: mark.key,
                target: stands.source,
                rect: stands.rect,
                style: stands.style,
                cut: mark.cut,
              },
            ]
          : [];
      });
      ink.place(layer, items);
      const watched = new Set(items.map(({ target }) => target));
      for (const target of observed) if (!watched.has(target)) sizes.unobserve(target);
      for (const target of watched) if (!observed.has(target)) sizes.observe(target);
      observed = watched;
    };
    const schedule = () => {
      if (!frame) frame = nextRender(place);
    };
    yield* Effect.addFinalizer(() =>
      Effect.sync(() => {
        cancelRender(frame);
        sizes.disconnect();
        unfollow();
      }),
    );
    yield* Atom.toStream(inkAtom).pipe(
      Stream.runForEach((next) =>
        Effect.sync(() => {
          marks = next;
          if (marks.length) return schedule();
          cancelRender(frame);
          place();
        }),
      ),
      Effect.forkScoped,
    );
    return Component.noop;
  }),
);

// A mark: its strokes in their own frame, stretched to the box the placement stands.
const InkMark = Html.component({
  name: "DrawingInk.mark",
  props: Face,
  model: Schema.Null,
  message: Schema.Never,
}).make({
  init: () => null,
  update: {},
  view: (h) =>
    h.svg
      .attrs({
        class: `lf-drawing-mark ${h.props.className}`,
        "data-lf-thread": h.props.thread ?? undefined,
        viewBox: h.props.viewBox,
        preserveAspectRatio: "none",
        "aria-hidden": "true",
      })
      .onMount(ink.Stand({ key: h.props.key }))
      .children(
        h.path.attrs({
          d: h.props.d,
          fill: "none",
          "vector-effect": "non-scaling-stroke",
        }),
      ),
});

// The marks' stands, each mark bound once and standing in the stand the last pass stood
// it in.
const Stands = Html.component({
  name: "DrawingInk.stands",
  props: Schema.Struct({ faces: Schema.Array(Face) }),
  model: Schema.Null,
  message: Schema.Never,
  reads: { homes: Homes },
  children: ($) => {
    const faces = new Map($.props.faces.map((face) => [face.key, face]));
    return {
      marks: Component.childMany(InkMark, {
        keys: [...faces.keys()],
        props: (key) => faces.get(key)!,
      }),
    };
  },
}).make({
  init: () => null,
  update: {},
  view: (h) =>
    h.div
      .attrs({ class: "lf-ui lf-drawings", "aria-hidden": "true" })
      .onMount(PlaceInk({}))
      .children(
        drawStands(h, h.reads.homes, (key) => h.children.marks(key), ink.Stand),
      ),
});

/** The page's ink, which the chrome draws (document-root.js). */
export const DrawingInk = Html.component({
  name: "leaf/DrawingInk",
  model: Schema.Null,
  message: Schema.Never,
  reads: { faces: FacesShare },
}).make({
  init: () => null,
  update: {},
  view: (h) => Stands(h, { key: "stands", props: { faces: h.reads.faces } }),
});
