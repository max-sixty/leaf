/* Floating UI for the page's floating surfaces: the comment box (annotations/composing/box.js)
   and the inline thread card (margin-card.js).

   Each places a box beside something on the page, and each leaves the browser's
   coordinate spaces to Floating UI. `computePosition` maps what the box stands against
   into the box's own positioning space: a containing block, a frame, or WebKit's
   visual-viewport offset for a fixed box under pinch zoom. `autoUpdate` follows every
   resize and layout shift that can move it, and `floatingPlacement` every scroll
   (below) and every change of the room the chrome leaves it (dom/geometry.js,
   `watchCovers`), as the floating panel folding into the window's corner under a
   card. Which side a surface takes and how far it stands is stated as its
   middleware, by comment-placement.js for both.

   `floatingPlacement` is one box's lifecycle around those two calls: it watches the
   element the box stands against, re-arming when that element or its observation
   contract changes, including attribute-driven visibility changes in its composed
   ancestry, for as many placements as stand it there. Each placement is one fiber in its
   handle (`place`), so the next one, or the box's `stop`, interrupts it, and an answer
   that arrives afterwards writes nothing. Floating UI itself runs on, so a middleware
   that writes checks the fiber's abort signal first. A placement lands in the microtasks
   after the rendering pass that asks for it, before the frame paints.

   A fixed box stands in the plane of whatever holds it, so the scroll that moves that
   holder carries the box and a placement after it finds the same insets: the `page`'s
   where it stands beside what it is about, a `region`'s where the edge of a box around
   it, such as a reading region it stands in, holds it in, and the `window`'s where the
   window's edge does. The surface names the plane from the constraint that bound its
   answer (`planeOf`), the holding box included, not from where the box landed. In the
   page's plane the box hangs from the element it stands beside, its spot written as
   insets from that anchor, so the browser carries it through every scroll that moves the
   anchor, as every box that follows scrolled content is carried (dom/css-anchors.js). It
   stands in the document where only the page's scroll moves the words and the box lies
   inside the page (`standsInDocument`): every engine scrolls that in step. Elsewhere it
   is a fixed box that CSS anchor positioning holds to its anchor, which WebKit moves late
   (browser/browser-support.md, "A fixed box anchored to what scrolls, in WebKit"). Words standing directly in a box that scrolls
   them anchor to the nearest element beside them in that box, or to the start of what
   it holds, which the same scroll carries (`anchorFor`), and words in a widget's shadow
   tree to their own element, which the document names through a part. The surface is
   not cut at a scroller's edge, since it reaches past the words it is about, so it
   stands in no frame. In a region's plane the box is anchored to the box whose edge
   holds it, which the outer scrolls carry and that box's own scroll does not. Each
   scroll around the words solves the box again, whichever surface it is: the
   placement listens to every scroller around the element it watches, and once an
   answer stands the box beside the words, around them, one inside the tree of a
   reference whose host does not move included (`watch`). In
   the page's plane the answer writes nothing until an edge takes the box in; in the
   region's and the window's planes it moves the box as the words move inside the box
   that holds it in. Rejected: holding a box in by CSS alone, its inset clamped between
   the window's edge and its anchor's (`clamp()` over `anchor()`). Chromium 159 solves
   that at every frame, but Firefox 159 solves it once and then carries the box by the
   scroll, as it does any anchored box, and WebKit 27.2 does the same under the wheel,
   so there a box beside a tall element rode off the window's top.
   Unlike the margin's rows and Copy, the surface stays over the sticky headers a page
   declares rather than passing under them (dom/css-anchors.js, `headerLevels`): it is where
   the user is writing or reading a reply, and words scrolled under a stuck toolbar
   would take the editor with them, out of reach until the user scrolled back.

   In either plane the box stands by the edges that hold it, one per axis (`held`). On
   the axis its placement stands it beside something, that is the edge facing it; on the
   other, the edge its alignment names, the start for a centred box, or the edge the
   surface names (a `hold` middleware's `edge`): the one it keeps still, or its foot
   where it keeps a line between its edges (comment-placement.js); and on an axis
   where the boundary shifted the box in, the edge against that boundary. Content that
   grows the box then moves only its free edges, in the layout that grows it. Stood by
   its top-left corner, a box that grows at its left or top would paint grown the wrong
   way for a frame, until the placement that follows the resize carried it back. A `hold`
   that carries an inline offset names that axis's edge too (`inline`).

   A surface takes the user's keys once it is placed, so Floating UI loads with the page,
   before it presents, and a surface's first placement lands in the frame that asks for
   it.

   The root's scroll padding keeps a landing clear of the chrome (base.css). Chromium
   and WebKit apply it to a caret reveal in an editor these surfaces hold too, moving the
   document beneath an editor already in view. So while the user is in a `leaf-text` inside a box standing in a plane,
   the root says so (`data-lf-floating-editor`, base.css), and is read again
   as the user moves and as a box takes or leaves its plane (`readFloatingEditor`). The
   root is the scroller the padding belongs to; a `:has()` on it matches its argument
   against the whole document at each write. */

import * as floatingUi from "/vendor/floating-ui.esm.js";
import { visibleTargetParts } from "../../readings/visible-target-parts.js";
import {
  setAttrIfChanged,
  layoutPx as px,
  atLayoutPrecision,
} from "../../lib/dom-diff.js";
import { focused, onLocationChange } from "../../dom/focus.js";
import { TEXT_FIELD } from "../../dom/control-selectors.js";
import { readAtom } from "../../base/state-atom.js";
import { registered } from "../../lib/effect-helpers.js";
import { unhandledRunner } from "../../base/effect-runtime.js";
import { afterScript } from "../../base/rendering.js";
import { sameFields } from "../../base/snapshot.js";
import { contains } from "../../lib/rect.js";
import {
  marginLaidOut,
  pageExtent,
  pageLaidOut,
} from "../../readings/target-paint-geometry.js";
import { AtomRegistry, Effect, FiberHandle, Layer } from "/vendor/effect-ui.js";
import { watchCovers } from "../../dom/geometry.js";
import { RUNTIME_PAINT_ATTRIBUTE } from "../../base/page-paint.js";
import {
  anchorBox,
  anchorElement,
  anchorFor,
  anchorHolder,
  anchorName,
  onlyPageScrolls,
} from "../../dom/css-anchors.js";
import { elementMatrix } from "../../dom/element-axes.js";
import { nativeLayerHolding, renderedParent } from "../../shared/shadow-tree.js";
import type {
  ComputePositionConfig,
  ComputePositionReturn,
  Middleware,
  MiddlewareState,
  Platform,
  ReferenceElement,
  Side,
  VirtualElement,
  computePosition as ComputePosition,
} from "@floating-ui/dom";
import type { Anchor } from "../../dom/css-anchors.js";

type Position = ComputePositionReturn;
type Point = { x: number; y: number };
type Plane = "page" | "window" | "region";
type FloatingReference = VirtualElement & {
  contextNode?: Node | null;
};
type PlacementProof = {
  subject: Element | null;
  anchor: ReturnType<typeof anchorFor>;
  frame: ReturnType<typeof anchorFor>;
  plane: Plane;
  at: Point;
};
type FloatingSelection = {
  floating: HTMLElement;
  subject: Element | null;
  anchor: ReturnType<typeof anchorFor>;
  frame: ReturnType<typeof anchorFor>;
  plane: Plane;
  tenure: object;
  edges: { left: "left" | "right"; top: "top" | "bottom" };
  point: { left: number; top: number };
  size: { width: number; height: number };
};
type Held = { x: "left" | "right"; y: "top" | "bottom" };
type HeldData = { edges: Held; width: number; height: number };
type AnchorAtData = { offset: Point | null; scale: Point; toWindow: Point };
// The edges a box hangs by from an anchor, how far each stands from the anchor's start
// edge on its axis, and, for a box standing in the document, where that start edge stands
// in it.
type Hung = {
  anchor: Anchor;
  edgeX: Held["x"];
  edgeY: Held["y"];
  x: number;
  y: number;
  atX: number | null;
  atY: number | null;
};

export { floatingUi };

// Ask the solver's platform how one positioning pixel reaches the viewport. A Window
// offset parent can still be scaled by CSS zoom; getScale(Window) cannot describe it.
export async function positioningScale({
  elements,
  platform,
  strategy,
}: Pick<MiddlewareState, "elements" | "platform" | "strategy">) {
  // Floating UI's types omit the Window its own `getOffsetParent` returns.
  const dom = platform as Platform;
  const unit = await dom.convertOffsetParentRelativeRectToViewportRelativeRect({
    elements,
    offsetParent: (await dom.getOffsetParent(elements.floating)) as Element,
    strategy,
    rect: { x: 0, y: 0, width: 1, height: 1 },
  });
  return { x: unit.width, y: unit.height };
}

// How far the box's positioning space stands from client coordinates, read from the
// reference's rectangle in both, so any box measured with the reference can be named in
// that space. Nothing where a transform, filter, or containment between the box and the
// body makes some box other than the viewport its containing block, since an anchor
// outside that block cannot position it. `toWindow` is how far a fixed box's space stands
// from that space, which is Leaf's root's for a box standing in the document.
const anchorAt = (reference: ReferenceElement): Middleware => ({
  name: "anchorAt",
  async fn(state) {
    const { rects, elements, platform, strategy } = state;
    let toWindow = { x: 0, y: 0 };
    if (strategy === "absolute") {
      const fixed = await platform.getElementRects({
        reference,
        floating: document.documentElement,
        strategy: "fixed",
      });
      toWindow = {
        x: fixed.reference.x - rects.reference.x,
        y: fixed.reference.y - rects.reference.y,
      };
    } else if ((await platform.getOffsetParent?.(elements.floating)) !== window)
      return { data: { offset: null, toWindow } };
    const client = reference.getBoundingClientRect();
    const scale = await positioningScale(state);
    return {
      data: {
        scale,
        toWindow,
        offset: {
          x: rects.reference.x - client.left / scale.x,
          y: rects.reference.y - client.top / scale.y,
        },
      },
    };
  },
});

// The edges that hold the box where the answer stands it, one per axis, with the box's
// size. It runs after the surface's middleware, so it reads the box as sized and shifted.
// A surface middleware named `hold` names the block edge to stand the box by as `edge`,
// and one that carries an inline offset its inline edge as `inline`; an edge the
// boundary shifted the box against outranks either.
const held: Middleware = {
  name: "held",
  fn(state) {
    const { placement, rects, middlewareData } = state;
    const [side, alignment] = placement.split("-");
    const aligned = <T extends string>(start: T, end: T) =>
      alignment === "end" ? end : start;
    const edges: { x: "left" | "right"; y: "top" | "bottom" } =
      side === "top" || side === "bottom"
        ? { x: aligned("left", "right"), y: side === "top" ? "bottom" : "top" }
        : { x: side === "left" ? "right" : "left", y: aligned("top", "bottom") };
    edges.y = middlewareData.hold?.edge ?? edges.y;
    edges.x = middlewareData.hold?.inline ?? edges.x;
    const shiftX = middlewareData.shift?.x ?? 0;
    const shiftY = middlewareData.shift?.y ?? 0;
    if (Math.abs(shiftX) >= 0.5) edges.x = shiftX < 0 ? "right" : "left";
    if (Math.abs(shiftY) >= 0.5) edges.y = shiftY < 0 ? "bottom" : "top";
    return {
      data: { edges, width: rects.floating.width, height: rects.floating.height },
    };
  },
};

// An inset on a right or bottom edge that stands that edge `end` positioning pixels from
// the containing block's start. It is measured by the block's own size (`100%`), which
// layout holds to its fraction where a script reads it only to a whole pixel
// (`clientWidth`), as a window at a zoom such as 110% leaves it.
const fromFar = (end: number) => `calc(100% - ${px(end)})`;

const INSETS: readonly Side[] = ["left", "right", "top", "bottom"];

// The mechanical owner's last written placement in viewport pixels, relative to
// its frame, never a rectangle read back from its rendered box. Consumers can
// distinguish a native plane change from a local child/holder displacement
// without granting that displacement to the owner.
const stood = new Map<HTMLElement, FloatingSelection>();
export const floatingSelections = () => [...stood.values()];

// Whether the user is in an editor a floating box holds, said on the root (header).
function readFloatingEditor() {
  const editing = focused(readAtom)?.closest(`[data-lf-plane] ${TEXT_FIELD}`);
  setAttrIfChanged(
    document.documentElement,
    RUNTIME_PAINT_ATTRIBUTE.floatingEditor,
    editing ? "" : null,
  );
}
export const floatingEditorFollows = Layer.effectDiscard(
  registered(() => onLocationChange(readFloatingEditor)),
);

export const floatingPlacement = Effect.fnUntraced(function* ({
  floating,
  update,
}: {
  floating: HTMLElement;
  update: () => void;
}) {
  const registry = yield* AtomRegistry.AtomRegistry;
  const place = yield* FiberHandle.makeRuntime<never, never, void>().pipe(
    Effect.map(unhandledRunner),
  );
  let watched: Element | null = null;
  let observer: object | null = null;
  let tenure = Object.freeze({});
  let stopWatching: (() => void) | null = null;
  let hung: Hung | null = null;
  // Writes the held edges' insets and clears the free ones.
  const inset = (insets: Partial<Record<Side, string>>) => {
    for (const edge of INSETS)
      if (insets[edge] === undefined) floating.style.removeProperty(edge);
      else floating.style.setProperty(edge, insets[edge]);
  };
  // Each held edge's inset from the same edge of the window.
  const placedAt = ({ x, y, middlewareData }: Position) => {
    hung = null;
    const { edges, width, height }: HeldData = middlewareData.held;
    const { toWindow }: AnchorAtData = middlewareData.anchorAt;
    const left = x + toWindow.x;
    const top = y + toWindow.y;
    floating.style.removeProperty("position");
    floating.style.removeProperty("position-anchor");
    inset({
      [edges.x]: edges.x === "left" ? px(left) : fromFar(left + width),
      [edges.y]: edges.y === "top" ? px(top) : fromFar(top + height),
    });
  };
  const inDocument = () => hung !== null && hung.atX !== null;
  // Where `anchor` stands in the document, from the corner an absolute box is placed by.
  const documentSpot = (anchor: Anchor) => {
    floating.style.position = "absolute";
    const { left, top } = anchorBox(anchor);
    const corner = floating.offsetParent!.getBoundingClientRect();
    return {
      atX: atLayoutPrecision(left - corner.left),
      atY: atLayoutPrecision(top - corner.top),
    };
  };
  // Writes each held edge's inset from the anchor's start edge on its axis. `anchor()`
  // resolves that edge for a fixed box, as an inset on whichever side the property names,
  // and `lost` is where the edge stood, which holds the box if the anchor goes: replacing
  // a target must not send an active editor off screen before the next asynchronous
  // solve. An absolute box can't ask for it, since `anchor()` reaches only what the box's
  // containing block holds and Leaf's root holds none of the page.
  const hang = (next: Hung, lost: Point) => {
    // Scrolling carries the anchor itself. Re-solving an unchanged offset must
    // not write a new fallback position and repaint the page's highlights.
    if (hung && sameFields(hung, next)) return;
    hung = next;
    const { anchor, edgeX, edgeY, x, y, atX, atY } = next;
    if (atX === null) floating.style.removeProperty("position");
    floating.style.positionAnchor = anchorName(anchor);
    const from = (side: "left" | "top", fallback: string, length: number) =>
      `calc(${atX === null ? `anchor(${side}, ${fallback})` : fallback} + ${px(length)})`;
    const across = atX ?? lost.x;
    const down = atY ?? lost.y;
    inset({
      [edgeX]: from("left", edgeX === "left" ? px(across) : fromFar(across), x),
      [edgeY]: from("top", edgeY === "top" ? px(down) : fromFar(down), y),
    });
  };
  const anchoredAt =
    (anchor: Anchor, at: Point, spot: typeof documentSpot | null) =>
    ({ x, y, middlewareData }: Position) => {
      const { edges, width, height }: HeldData = middlewareData.held;
      const { toWindow }: AnchorAtData = middlewareData.anchorAt;
      hang(
        {
          anchor,
          edgeX: edges.x,
          edgeY: edges.y,
          x: atLayoutPrecision(edges.x === "left" ? x - at.x : at.x - x - width),
          y: atLayoutPrecision(edges.y === "top" ? y - at.y : at.y - y - height),
          ...(spot?.(anchor) ?? { atX: null, atY: null }),
        },
        { x: at.x + toWindow.x, y: at.y + toWindow.y },
      );
    };
  let stand = placedAt;
  let placementProof: PlacementProof | null = null;
  // The size the box stood at in positioning pixels, read by `resized()`.
  let stoodSize: { width: number; height: number } | null = null;
  // The scrollers around the element the box is watched against, or around the words
  // the last answer stood it beside, each of whose scrolls solves it again.
  let scrolls: { context: Node | null; stop: () => void } | null = null;
  const hearScrolls = (context: Node | null) => {
    if (scrolls?.context === context) return;
    scrolls?.stop();
    const sources = context
      ? [...new Set(floatingUi.getOverflowAncestors(context))]
      : [];
    for (const source of sources)
      source.addEventListener("scroll", update, { passive: true });
    scrolls = {
      context,
      stop: () => {
        for (const source of sources) source.removeEventListener("scroll", update);
      },
    };
  };
  // Where an answer stands the box, in client coordinates, from the measurement it was
  // solved against rather than read off the box, which may not yet be laid out where a
  // scroll the browser carried it through has put it, or, just taken into its anchor's
  // plane, where that anchor stands.
  function clientBox(answer: Position) {
    const { offset, scale }: AnchorAtData = answer.middlewareData.anchorAt;
    const { width, height }: HeldData = answer.middlewareData.held;
    return offset
      ? new DOMRect(
          (answer.x - offset.x) * scale.x,
          (answer.y - offset.y) * scale.y,
          width * scale.x,
          height * scale.y,
        )
      : floating.getBoundingClientRect();
  }
  // Whether the box can be stood by where its anchor stands in the document: it is drawn,
  // and no transform or zoom around it parts the document's pixels from the window's.
  const measures = () =>
    floating.getClientRects().length > 0 &&
    elementMatrix(floating.parentElement!).isIdentity;
  // Whether an answer that stands the box beside `context`'s words can stand it in the
  // document, which every engine scrolls with the words: only the page's scroll moves
  // them, and the box, with what hangs off it, lies inside the page, which it would
  // lengthen otherwise. A native layer holding the box can scroll it.
  function standsInDocument(context: Node, answer: Position) {
    const { scale }: AnchorAtData = answer.middlewareData.anchorAt;
    if (scale.x !== 1 || scale.y !== 1 || !measures() || nativeLayerHolding(floating))
      return false;
    const { left, top, right, bottom } = clientBox(answer);
    return (
      contains(pageExtent(), {
        left,
        top,
        right: Math.max(right, left + floating.scrollWidth),
        bottom: Math.max(bottom, top + floating.scrollHeight),
      }) && onlyPageScrolls(context)
    );
  }
  // Layout moves the words without a box in the document, so it is stood by them again
  // before that layout paints. An anchor a revision took leaves it where it stood.
  const followLayout = () => {
    if (
      inDocument() &&
      measures() &&
      anchorHolder(hung!.anchor).getClientRects().length
    )
      hang({ ...hung!, ...documentSpot(hung!.anchor) }, { x: 0, y: 0 });
  };
  // The margin hears moves that change no size.
  for (const moved of [pageLaidOut, marginLaidOut])
    yield* registered(() =>
      registry.subscribe(moved, () => inDocument() && afterScript(followLayout)),
    );
  return {
    // `reference` is what `computePosition` receives; `element` is the node it stands
    // for; `autoUpdate` declares which other mechanical changes invalidate its
    // placement. Scrolls are this placement's own: each scroller around `element`
    // solves the box again from the watch on, a box no placement has stood yet
    // included, and each placement listens around the words it stood the box beside.
    watch<R extends ReferenceElement>(
      element: Element,
      reference: R,
      autoUpdate: (
        reference: R,
        floating: HTMLElement,
        update: () => void,
        options: { ancestorScroll: false },
      ) => () => void,
    ) {
      if (element === watched && autoUpdate === observer) return;
      stopWatching?.();
      watched = element;
      observer = autoUpdate;
      tenure = Object.freeze({});
      hearScrolls(element);
      const stopGeometry = autoUpdate(reference, floating, update, {
        ancestorScroll: false,
      });
      const stopCovers = watchCovers(update);
      // Visibility can change without moving or resizing a box. Observe the subject's
      // composed ancestry alongside Floating UI's geometry watch, including while the
      // surface is withheld. A `display: contents` subject has no box of its own, so its
      // descendants supply both the visibility reading and the mutations that change it.
      // Only a changed visibility reading invalidates placement.
      let visible = visibleTargetParts(element).length > 0;
      let observesParts: boolean | null = null;
      const visibility = new MutationObserver(() => {
        observeVisibility();
        const next = visibleTargetParts(element).length > 0;
        if (next === visible) return;
        visible = next;
        update();
      });
      const observeVisibility = () => {
        const parts = getComputedStyle(element).display === "contents";
        if (parts === observesParts) return;
        visibility.disconnect();
        visibility.observe(element, {
          attributes: true,
          subtree: parts,
          childList: parts,
        });
        for (let at = renderedParent(element); at; at = renderedParent(at))
          if (at instanceof Element) visibility.observe(at, { attributes: true });
        observesParts = parts;
      };
      observeVisibility();
      stopWatching = () => {
        visibility.disconnect();
        stopCovers();
        stopGeometry();
      };
    },
    // Runs a placement in place of the one under way.
    place,
    // Computes the answer, in the window's positioning space, and the constraint
    // `planeOf` reads as binding it: `"page"`, `"window"`, or the box whose edge holds it
    // in, which names the region's plane. `beside` is the element the box stands beside
    // in the page's plane. `stand` then writes that answer's spot in its plane.
    position: Effect.fnUntraced(function* (
      computePosition: typeof ComputePosition,
      reference: FloatingReference,
      options: Partial<ComputePositionConfig> & { middleware: Middleware[] },
      planeOf: (answer: Position) => "page" | "window" | Element,
      beside: Element,
    ) {
      const context = reference.contextNode ?? beside;
      const anchor = anchorFor(context);
      const client = reference.getBoundingClientRect();
      const anchorStood = anchor && anchorBox(anchor);
      // Solver coordinates and the anchor's box are one reading, which a caller makes in
      // the task that read the reference's rectangle. Capturing it before
      // asynchronous solving keeps the placement consistent, regardless of when the
      // solver reads. Retain the synthetic rectangle itself: placement middleware can
      // refine it and request remeasurement without reading live DOM again.
      const measured = {
        contextElement: reference.contextElement ?? beside,
        getBoundingClientRect: () => client,
      };
      const answer = yield* Effect.promise(() =>
        computePosition(measured, floating, {
          ...options,
          strategy: inDocument() ? "absolute" : "fixed",
          middleware: [...options.middleware, held, anchorAt(measured)],
        }),
      );
      const { offset, scale }: AnchorAtData = answer.middlewareData.anchorAt;
      const wanted = planeOf(answer);
      const holder = offset && wanted instanceof Element ? wanted : null;
      const plane: Plane =
        wanted === "page" && anchorStood && offset
          ? "page"
          : holder
            ? "region"
            : "window";
      const frameAnchor =
        plane === "page" ? anchor : holder ? anchorElement(holder) : null;
      const frameBox =
        plane === "page" ? anchorStood : frameAnchor && anchorBox(frameAnchor);
      const at = offset && {
        x: offset.x + (frameBox?.left ?? 0) / scale.x,
        y: offset.y + (frameBox?.top ?? 0) / scale.y,
      };
      setAttrIfChanged(floating, "data-lf-plane", plane);
      readFloatingEditor();
      hearScrolls(context);
      stand = frameAnchor
        ? anchoredAt(
            frameAnchor,
            at!,
            plane === "page" && standsInDocument(context, answer) ? documentSpot : null,
          )
        : placedAt;
      // anchorAt proves the solver's containing block is the window. Other
      // containing blocks have no declared prediction in this selection.
      placementProof = at
        ? { subject: watched, anchor, frame: frameAnchor, plane, at }
        : null;
      return answer;
    }),
    // Writes the answer's spot in its plane.
    stand(answer: Position) {
      stand(answer);
      const { edges, width, height }: HeldData = answer.middlewareData.held;
      stoodSize = { width, height };
      if (!placementProof) {
        stood.delete(floating);
        tenure = Object.freeze({});
        return;
      }
      const { offset, scale }: { offset: Point; scale: Point } =
        answer.middlewareData.anchorAt;
      const { subject, anchor, frame: frameAnchor, plane, at } = placementProof;
      const axisPoint = (
        coordinate: "x" | "y",
        start: "left" | "top",
        length: number,
      ) => {
        const fromStart = edges[coordinate] === start;
        const spot = answer[coordinate];
        const point = frameAnchor
          ? fromStart
            ? atLayoutPrecision(spot - at[coordinate])
            : -atLayoutPrecision(at[coordinate] - spot - length)
          : atLayoutPrecision(fromStart ? spot : spot + length);
        return (point - (frameAnchor ? 0 : offset[coordinate])) * scale[coordinate];
      };
      const point = {
        left: axisPoint("x", "left", width),
        top: axisPoint("y", "top", height),
      };
      stood.set(
        floating,
        Object.freeze({
          floating,
          subject,
          anchor,
          frame: frameAnchor,
          plane,
          tenure,
          edges: Object.freeze({ left: edges.x, top: edges.y }),
          point: Object.freeze(point),
          size: Object.freeze({ width: width * scale.x, height: height * scale.y }),
        }),
      );
    },
    clientBox,
    // How far the box's client rectangle stands from where its last placement stands it
    // now, measured at the edges that hold it from its anchor's box read now. Chrome
    // reports an anchored box's rectangle from before a scroll for up to two frames
    // after it, while it paints where the scroll carried it, so a rectangle read in the
    // task that scrolled lags by the scroll; subtracting this places it where it paints.
    // Nothing for a box no anchor holds.
    lag() {
      const selection = stood.get(floating);
      if (!selection?.frame) return { x: 0, y: 0 };
      const frame = anchorBox(selection.frame);
      const box = floating.getBoundingClientRect();
      const { edges, point } = selection;
      return {
        x: box[edges.left] - (frame.left + point.left),
        y: box[edges.top] - (frame.top + point.top),
      };
    },
    // Whether the box has changed size since its last placement stood it, read in its
    // own layout pixels, which round to whole ones. Until the placement that follows
    // the change lands, its rectangle is where the layout that resized it left it,
    // which can reach past the room the placement keeps it in.
    resized: () =>
      stoodSize !== null &&
      (Math.abs(floating.offsetWidth - stoodSize.width) >= 1 ||
        Math.abs(floating.offsetHeight - stoodSize.height) >= 1),
    stop() {
      place(Effect.void);
      // The last placement's writer holds the element it anchored to.
      stand = placedAt;
      hung = null;
      stopWatching?.();
      scrolls?.stop();
      scrolls = null;
      stopWatching = null;
      watched = null;
      observer = null;
      tenure = Object.freeze({});
      placementProof = null;
      stoodSize = null;
      stood.delete(floating);
      delete floating.dataset.lfPlane;
      readFloatingEditor();
      for (const property of ["position", "position-anchor", ...INSETS])
        floating.style.removeProperty(property);
    },
  };
});
