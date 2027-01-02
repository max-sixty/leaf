/* The floating comment box's placement, for as long as that box is drawn (box-view.js,
   `FloatingPlace`). It stands the box beside what box.js says it stands by, and follows
   that, the page's scrolls and layout, and the room for floating chrome. The page's CSS
   hides the box while no placement stands it (`data-lf-placement`).

   Beside its words the box hangs from a CSS anchor, so the browser carries it through a
   scroll and solving it again writes nothing; where an edge of the room
   holds it in, it stands in that edge's plane (floating.js). It never leaves the window
   for want of room: it is held in, and sized to the room there is. An open box whose
   subject a decision took off the page stands beside what held it, and one on words a
   version took out beside their gap. One whose subject the page doesn't draw stands at
   the window's top-left corner until it is drawn again. */
import { Atom, AtomRegistry, Effect } from "/vendor/effect-ui.js";
import { scrollDrawn } from "../../../dom/arrivals.js";
import { pageRange } from "../../../dom/native-selection.js";
import { cancelRender, nextRender, sizeObserver } from "../../../lib/frame-pass.js";
import { sameAnchor } from "../../../base/anchor-coordinate.js";
import { sameFields } from "../../../base/snapshot.js";
import { declareOffFlowSurface } from "../../../readings/off-flow.js";
import { shownBox } from "../../../dom/geometry.js";
import {
  exactTarget,
  passageBlock,
  passageGeometry,
  rangeGeometry,
  targetElement,
  targetParts,
  targetPlace,
  targetRange,
  targetSegments,
} from "../../../readings/resolved-target.js";
import {
  blockAt,
  elementById,
  quoteFrom,
  segmentsIn,
  settledAway,
} from "../../../readings/passages.js";
import { pageSelection, selectionAnchor } from "../../composing/capture.js";
import { drawingBox } from "../../composing/drawing-geometry.js";
import { drawn } from "../../../dom/focus-targets.js";
import { type AtomRead, stateOf, until } from "../../../base/state-atom.js";
import { registered } from "../../../lib/effect-helpers.js";
import { upFrom } from "../../../lib/composed-tree.js";
import { union } from "../../../lib/rect.js";
import { floatingPlacement, floatingUi } from "../floating.js";
import { surfaceGrip } from "../surface-grip.js";
import {
  cardMeasure,
  COMMENT_GAP,
  commentAttachment,
  commentReference,
  commentBoundary,
  commentPlacement,
  drawingOf,
  windowCorner,
} from "../comment-placement.js";
import { pageMoved, roomChanged } from "../../page-geometry.js";
import { pointBand } from "../../../readings/anchor-line.js";
import { setAttrIfChanged, roomPx } from "../../../shared/dom-diff.js";
import { pageScroller } from "../../../dom/scrolling.js";
import {
  scrollToElement,
  scrollToPassage,
  scrollToRange,
} from "../../../features/anchor-travel.js";
import type { AutoUpdateOptions, Placement } from "@floating-ui/dom";
import type { Anchor } from "../../../../types/domain.js";
import type { Box } from "../../../base/box.js";
import {
  box as commentBox,
  boxAnchor,
  boxDraftAtom,
  boxField as inputField,
  commentOfferAtom,
  type Placed,
  placedBy,
  pointIn,
  resolveSubject,
  standsBy,
  targetAt,
} from "../../composing/box.js";
import type { SendFrame } from "../../../records/thread/destination.js";

const pointed = Atom.make((get) => get(commentBox.atom).on?.point ?? null);
const drawing = Atom.make((get) => get(boxDraftAtom)?.drawing ?? null);

/** Places the floating box `boxElement` for as long as the caller's scope stands, and
 *  gives back what its view tells each subject the box draws (box.js, `standsBy`). */
export const placeComment = Effect.fnUntraced(function* (boxElement: HTMLElement) {
  const registry = yield* AtomRegistry.AtomRegistry;
  const get: AtomRead = (atom) => registry.get(atom);
  // What the placement reads of the box: whether it stands open and floats, no outlet
  // drawing it.
  const isOpen = () => get(commentBox.atom).on !== null;
  const subject = () => boxAnchor(get);
  const floats = () => isOpen() && get(commentOfferAtom) === null;
  const input = () => get(inputField);
  // The side the box holds and its inline start, by the rule the thread card it becomes
  // stands by too (comment-placement.js).
  const boxPlacement = commentPlacement();
  let boxPositionFrame = 0;
  const boxPosition = yield* floatingPlacement({
    floating: boxElement,
    update: () => scheduleBoxPosition(),
  });
  // Whether a placement that will stand the box is on its way, queued or being solved.
  const solving = stateOf(Atom.make(false), { registry });
  yield* Atom.mount(solving.atom);
  // The attachment the seated editor last landed on, separate from whichever
  // geometry a later read resolves. Only a completed placement advances this tenure.
  let editingAttachment: { owner: Node | null; passage: boolean } | null = null;
  // The row inside its target a pointing gesture named, which the box last stood by.
  let pointedAt: Element | null = null;
  // How many strokes the draft's drawing held as the box was last placed.
  let strokes = 0;
  // The attachment node at the box's last placement, whose boundary holds a carry in.
  let boxContext: Node | null = null;
  // The element whose box bounds that placement, as a workspace pane does, or the page
  // scroller where the window does (`commentBoundary`).
  let boxRegion: Element = pageScroller;
  // The editing watch's size observer and the region it observes, which follows
  // `boxRegion`: a workspace's layout can hand the box's text from the page's scroll
  // to a pane's and back while the box stays open.
  let watchedRegion: { sizes: ResizeObserver; region: Element } | null = null;
  function watchRegion() {
    if (!watchedRegion || watchedRegion.region === boxRegion) return;
    const { sizes, region } = watchedRegion;
    if (region !== pageScroller) sizes.unobserve(region);
    if (boxRegion !== pageScroller) sizes.observe(boxRegion);
    watchedRegion.region = boxRegion;
  }
  // Carried by its grip, which the box's view draws (annotations/composing/box-view.js), the box
  // stands where the user drops it, relative to its passage, and its card opens there
  // on Send.
  const carry = surfaceGrip({
    surface: boxElement,
    bounds: () => commentBoundary({ context: boxContext }),
    dropped(box) {
      if (!floats()) return;
      if (box)
        boxPlacement.adopt({
          box,
          placement: { ...boxPlacement.capture(), moved: true },
        });
      place();
    },
  });
  const placed = stateOf(Atom.make<Placed | null>(null), {
    registry,
    equals: sameFields,
  });
  yield* Atom.mount(placed.atom);
  // The box shows before anything hears that it stands, since a field still hidden takes
  // no user (box.js, `isBoxOpen`).
  const standAt = (placement: string | null) => {
    setAttrIfChanged(boxElement, "data-lf-placement", placement);
    placed.set(placement === null ? null : { by: standsBy(get), at: placement });
  };
  // The field's frame around the comment's editor (records/comment-field.js): the box the user
  // sees, none while no box stands.
  const boxField = () => input()?.closest<HTMLElement>(".lf-compose-field") ?? null;
  // The browser's selected Range is a mechanical place even when its durable quote
  // is ambiguous. Keep it for its anchor, only while its original endpoints survive,
  // across the box's tenures: the box coming back to that draft, as a refused send's
  // words or Resume writing bring it, stands beside the words it was written on, which
  // a detached anchor alone cannot find again. A revision replacing them retires it;
  // semantic resolution is the only way to identify that passage again after the node
  // lifetime ends. The detached draft itself stands at the window's corner then.
  let selectedPassage: { anchor: Anchor; range: Range; start: Node; end: Node } | null =
    null;
  // The box's frame as its rectangles read, shifted back by `lag`.
  const frameShifted = (lag: { x: number; y: number }): SendFrame | null => {
    if (!floats()) return null;
    const shown = (rect: Box) =>
      new DOMRect(
        rect.left - lag.x,
        rect.top - lag.y,
        rect.right - rect.left,
        rect.bottom - rect.top,
      );
    const drawn = boxField();
    if (!drawn) return null;
    const shownBox = shown(boxElement.getBoundingClientRect());
    const field = shown(drawn.getBoundingClientRect());
    const style = getComputedStyle(boxElement);
    const scaleX = shownBox.width / parseFloat(style.width);
    const scaleY = shownBox.height / parseFloat(style.height);
    const left = parseFloat(style.paddingLeft);
    const top = parseFloat(style.paddingTop);
    const width = field.width / scaleX + left + parseFloat(style.paddingRight);
    const height = field.height / scaleY + top + parseFloat(style.paddingBottom);
    // The reserved header and footer surround the words the user sends. Attachment
    // shelves and options disappear on Send, so their tracks are not the card's origin.
    return {
      box: new DOMRect(
        field.left - left * scaleX,
        field.top - top * scaleY,
        width * scaleX,
        height * scaleY,
      ),
      placement: boxPlacement.capture(),
      // The frame's width in its own CSS pixels, which the card Send opens starts at
      // (margin-card.js, `size-width`), whatever scales the page after Send.
      width,
      // The field the card grows out of on Send (`margin-card.js`).
      field,
      // How far the words stand above their end: where the user was reading them,
      // which the card Send opens keeps (margin-card.js, `showArrival`).
      fromEnd: fromEnd(input()),
    };
  };
  // How far the words stand above their end in the field `input`.
  const fromEnd = (field: HTMLElement | null) =>
    field ? field.scrollHeight - field.clientHeight - field.scrollTop : 0;
  // Where the box paints, which a scroll in this task leaves its rectangles behind
  // (floating.js, `lag`). Send opens its card from this frame.
  const boxFrameAt = () => frameShifted(boxPosition.lag());
  // Which side of its field a draft's pictures hang on (annotation-chrome.css). The
  // marks on the pictures' top corners, such as Remove, are what the user presses next.
  // Under the field, those corners face the field and stand inside the reply row the
  // box's frame keeps, and the placement keeps the whole box inside its boundary, so
  // the marks stay in the window even where a picture runs past its foot. Over the
  // field, those corners are the shelf's far edge. So a box over its passage hangs its
  // pictures over the field only where the room there holds the whole shelf, and under
  // the field otherwise, as when the window's top edge holds the box on its passage.
  // A box beside its passage covers it on neither side, so it hangs them under the field
  // unless only the room over it holds the shelf, as where the floating panel's row
  // stands under the box.
  // Either way the shelf reaches its own height past the field, or a few pixels less
  // where its offset takes back more of its padding. `mediaSide` reads the shelf
  // before the placement writes, and the function it returns chooses the side for the
  // box where the placement stands it.
  function mediaSide(
    placement: Placement,
    boundary: ReturnType<typeof commentBoundary>,
  ) {
    if (placement.startsWith("bottom")) return () => "bottom";
    const shelf = input()
      ?.closest(".lf-compose-seat")
      ?.querySelector(":scope > leaf-composition-field > .lf-compose-media");
    const height = shelf instanceof HTMLElement ? shelf.offsetHeight : 0;
    const { paddingTop, paddingBottom } = getComputedStyle(boxElement);
    const frame = {
      height: boxElement.offsetHeight,
      top: parseFloat(paddingTop),
      bottom: parseFloat(paddingBottom),
    };
    const over = placement.startsWith("top");
    return (box: DOMRectReadOnly) => {
      if (!height || !frame.height) return over ? "top" : "bottom";
      const scale = box.height / frame.height;
      const room = boundary.across({ left: box.left, right: box.right });
      const above = box.top + frame.top * scale - room.top;
      const below = room.bottom - box.bottom + frame.bottom * scale;
      return above >= height * scale && (over || below < height * scale)
        ? "top"
        : "bottom";
    };
  }
  // A new subject lets go of where the box stood for the last, so its next placement
  // chooses afresh. The box stands where it stood until that placement lands: hiding it
  // would drop a user its new field has just taken in the same draw.
  function restart() {
    carry.placed();
    editingAttachment = null;
    pointedAt = null;
    strokes = 0;
    boxContext = null;
    boxPlacement.forget();
  }
  // No subject: the box stands nowhere, and shows nothing, until it has one.
  function clear() {
    restart();
    cancelRender(boxPositionFrame);
    boxPositionFrame = 0;
    boxPosition.stop();
    standAt(null);
    solving.set(false);
    boxElement.removeAttribute("data-lf-media-side");
    for (const property of ["--lf-float-w", "--lf-float-h"])
      boxElement.style.removeProperty(property);
  }

  const place = () => {
    const placing = boxPosition.place(solve);
    solving.set(placing.pollUnsafe() === undefined || boxPositionFrame !== 0);
  };
  function scheduleBoxPosition() {
    if (boxPositionFrame || !floats() || boxElement.hasAttribute("data-lf-carried"))
      return;
    solving.set(true);
    boxPositionFrame = nextRender(() => {
      boxPositionFrame = 0;
      place();
    });
  }

  // The placement stands the box by the window's size, its region's and its reference's,
  // and by the box's own.
  const observe = (
    reference: Element,
    floating: HTMLElement,
    update: () => void,
    options: AutoUpdateOptions,
  ) => {
    const stopSize = floatingUi.autoUpdate(reference, floating, update, {
      ...options,
      elementResize: false,
    });
    const sizes = sizeObserver((entries) => {
      // An open box that changes size, as a typed line pushes it into the window's foot,
      // is placed in this delivery, so it lands clamped before it paints.
      if (
        isOpen() &&
        get(placed.atom) !== null &&
        entries.every(({ target }) => target === floating)
      )
        return place();
      update();
    });
    sizes.observe(drawingOf(reference));
    sizes.observe(floating);
    watchedRegion = { sizes, region: pageScroller };
    watchRegion();
    // A typed line that grows a box standing in the document is placed in the input's
    // own task too: Firefox reveals the caret before the size observer hears the
    // growth, and would scroll the page to the caret of a box that grew past the
    // window's foot.
    const typed = () => {
      if (isOpen() && get(placed.atom) !== null && boxPosition.resized()) place();
    };
    floating.addEventListener("input", typed);
    return () => {
      floating.removeEventListener("input", typed);
      stopSize();
      sizes.disconnect();
      if (watchedRegion?.sizes === sizes) watchedRegion = null;
    };
  };
  // A retained native Range and a resolved passage are two routes to geometry. Only
  // the former is allowed to outlive a selection's focus handoff, not its endpoints
  // or words. Recovery and placement ask the same validity rule.
  function selectedRange(anchor: Anchor) {
    if (
      selectedPassage &&
      sameAnchor(anchor, selectedPassage.anchor) &&
      selectedPassage.start.isConnected &&
      selectedPassage.end.isConnected &&
      quoteFrom(segmentsIn(selectedPassage.range)) === anchor.quote
    )
      return selectedPassage.range;
    selectedPassage = null;
    return null;
  }
  // The native selected place owns a live response transaction; after replacement,
  // only the durable coordinate can find it again. A pointed target, an element or a
  // quoted block, keeps the row the hand named and reads its current box
  // (readings/anchor-line.js).
  function anchorGeometry(anchor: Anchor | null) {
    if (anchor?.quote) {
      const selection = pageSelection();
      const current = selection ? selectionAnchor(selection) : null;
      if (selection && current && sameAnchor(anchor, current)) {
        const range = pageRange(selection).cloneRange();
        selectedPassage = {
          anchor,
          range,
          start: range.startContainer,
          end: range.endContainer,
        };
        return rangeGeometry(range);
      }
      // Entering the compact field deliberately collapses the browser selection after
      // its durable passage has been captured. Resolve that passage again so layout can
      // keep the field beside it.
      const retained = selectedRange(anchor);
      if (retained) return rangeGeometry(retained);
    }
    const found = resolveSubject(get, anchor);
    if (!anchor || !found) return null;
    // A pointed row stands where the hand named it, in a quoted block as in an element;
    // a selection's words are a row of their own and name none.
    const element = targetElement(found);
    const place = targetPlace(found);
    const point = pointIn(get, element ?? place);
    const words = anchor.quote && !point ? passageGeometry(found) : null;
    if (words) return words;
    // The full authored box supplies the attachment even when an ancestor clips it.
    // Its visibility is presentation, and cannot make Resume writing reject the target.
    // A row pointed into quoted words reads their block's box, not each of their lines.
    const parts = element ? targetParts(found) : point && place ? [place] : [];
    const box = union(parts.map((part: Element) => shownBox(part)));
    // A pointed row is small enough to stand by whole, so it supplies only the box the
    // shared placement policy reads, as an element does.
    return box
      ? {
          box: point ? pointBand(box, point.getBoundingClientRect()) : box,
          attachment: null,
          contextNode: point ?? targetElement(found),
        }
      : null;
  }
  // The box of what the user drew on the box's subject, or null for none.
  const inkBox = () => {
    const ink = get(drawing);
    const target = ink && exactTarget(resolveSubject(get, subject()));
    return target ? drawingBox(ink, target) : null;
  };
  // The passage remains the exact anchor, but its resolved place is not spare space: a
  // short selection cannot lend the words around it to the response field. Keep the box
  // beside that whole place, or above/below it when the rail is too narrow. A window too
  // narrow for cards keeps only the words themselves clear (comment-placement.js,
  // `commentAttachment`).
  const solve = Effect.gen(function* () {
    // An open box on no subject, as a capture of no target opens, stands at the window's
    // corner too.
    if (!floats()) return;
    const anchor = subject();
    // A gesture pointing at another row of the open box's target stands it afresh there.
    const point = get(pointed);
    if (point !== pointedAt) {
      pointedAt = point;
      boxPlacement.forget();
    }
    // A stroke stands the box afresh by the drawing it joins. One taken back leaves the
    // box under the user's next press, as does a stroke on a box they carried.
    const held = get(drawing)?.strokes.length ?? 0;
    if (held !== strokes) {
      const frame = frameShifted({ x: 0, y: 0 });
      if (frame && (held < strokes || frame.placement.moved)) boxPlacement.adopt(frame);
      else boxPlacement.forget();
      strokes = held;
    }
    const geometry = anchor && anchorGeometry(anchor);
    // Placement needs the actual block holding the native selection, independently
    // of whether those words can be uniquely named by a durable anchor.
    const context = geometry?.contextNode;
    const named = anchor && elementById(anchor.element);
    let owner =
      anchor &&
      (targetAt(get, anchor) ??
        blockAt(context ?? null) ??
        (context instanceof Element ? context : context?.parentElement) ??
        (settledAway(get, named) ? named : get(pointed)));
    while (owner && settledAway(get, owner)) owner = upFrom(owner);
    const drawnPlace =
      owner &&
      commentAttachment({
        target: owner,
        point: pointIn(get, owner),
        ink: inkBox(),
        passage: geometry && {
          ...geometry,
          whole: anchor.quote
            ? Boolean(passageBlock(resolveSubject(get, anchor)))
            : false,
        },
      });
    // An open box whose subject isn't drawn stands at the window's corner.
    const place = drawnPlace ?? windowCorner();
    const seatedOwner = drawnPlace ? owner : null;
    const attachment = { owner: seatedOwner, passage: Boolean(geometry?.attachment) };
    // A box going to or from the window's corner stands afresh there.
    const changedAttachment =
      editingAttachment?.owner &&
      attachment.owner &&
      (editingAttachment.owner !== attachment.owner ||
        editingAttachment.passage !== attachment.passage);
    const field = input();
    if (changedAttachment && field && drawn(field)) {
      // Resolution may move from quoted words to their subject after saved state
      // arrives, including for a resumed draft with no retained native Range. Carry
      // the seated editor's frame through that handoff, before choosing its new seat.
      // Its rectangles as read: `lag` measures from the anchor's box read now, which
      // the saved state has just moved, so it would count that move as a scroll.
      const frame = frameShifted({ x: 0, y: 0 });
      if (frame) boxPlacement.adopt(frame);
    }
    const boundary = commentBoundary({
      scroller: place.scroller,
      context: place.contextNode,
    });
    if (boundary.width <= 0 || boundary.height <= 0) return;
    boxContext = place.contextNode;
    boxRegion = boundary.frame;
    watchRegion();
    // Width before coordinates: the side is chosen from the card's minimum, then the size
    // pass gives CSS that side's actual inline room. The box's frame is no wider than the
    // card's measure (annotation-chrome.css), so its room is written up to that measure,
    // as the card's width is, and a scroll that carries its words across a wider room
    // writes nothing. If a later resize makes the chosen side narrower than the box's
    // minimum, use the whole boundary and let shift overlap the target instead of
    // silently moving the draft.
    const setWidth = (available: number, scale: number) => {
      const room = Math.min(available, cardMeasure());
      boxElement.style.setProperty("--lf-float-w", roomPx(Math.max(0, room)));
      if (Math.ceil(boxElement.offsetWidth) > Math.ceil(room))
        boxElement.style.setProperty(
          "--lf-float-w",
          roomPx(Math.max(0, boundary.width / scale)),
        );
    };
    // The frame may grow to its whole room (`fit`'s) on any side, past the room its held edge
    // leaves, since shift slides it inside. Native tracks reserve the furniture and give
    // the editor what remains. Typing never scrolls the page to make room. The box grows
    // from the edge that holds it, then slides inside the window, over its passage if it
    // must, and once it fills the window scrolls its own words.
    const setHeight = (room: { height: number }, scale: number) => {
      boxElement.style.setProperty(
        "--lf-float-h",
        roomPx(Math.max(0, room.height / scale)),
      );
    };
    const seat = boxPlacement.choose({
      ...place,
      boundary,
      scroller: boundary.scroller,
    });

    const watched = owner ?? document.documentElement;
    boxPosition.watch(watched, pointIn(get, watched) ?? watched, observe);
    const signal = yield* Effect.abortSignal;
    const { reference, placement, middleware, plane } = seat.options({
      ...place,
      boundary,
      fit({ width, room, scale }) {
        if (signal.aborted) return;
        setWidth(width, scale.x);
        setHeight(room, scale.y);
      },
    });
    const position = yield* boxPosition.position(
      floatingUi.computePosition,
      commentReference(place, reference),
      { placement, middleware },
      plane,
      seatedOwner ?? document.documentElement,
    );
    boxPlacement.landed(position);
    editingAttachment = attachment;
    // A scroll carries the box beside its words by CSS anchors, and its solve moves
    // it only where an edge takes it in or lets it go. A drag the grip carried ends
    // where the placement stands the box.
    const hang = mediaSide(position.placement, boundary);
    boxPosition.stand(position);
    standAt(position.placement);
    setAttrIfChanged(
      boxElement,
      "data-lf-media-side",
      hang(boxPosition.clientBox(position)),
    );
    carry.placed();
    solving.set(boxPositionFrame !== 0);
  }).pipe(
    Effect.scoped,
    Effect.tapDefect(() =>
      Effect.sync(() => {
        standAt(null);
        solving.set(false);
      }),
    ),
  );
  // Floating, the box is carried away with its passage and comes back with it, by the
  // passage's first line, which a block taller than the window would not bring back;
  // inline, it is in flow and the browser's own reveals reach it.
  yield* registered(() =>
    declareOffFlowSurface(boxElement, {
      floats,
      standing: () => {
        const solved = get(solving.atom)
          ? until((read) => (read(solving.atom) ? null : read(placed.atom) !== null))
          : null;
        // The CSS anchor follows a scroll of the page at the next layout.
        return scrollDrawn()?.then(() => solved ?? true) ?? solved;
      },
      box: boxField,
      subject: () => {
        const anchor = subject();
        const found = resolveSubject(get, anchor);
        return (
          targetRange(found) ??
          pointIn(get, targetAt(get, anchor)) ??
          targetElement(found)
        );
      },
      // The height the box takes at the window's top, where it stands over its subject.
      room: () => {
        const field = boxPlacement.capture().side === "top" && boxField();
        return field
          ? field.getBoundingClientRect().bottom -
              boxElement.getBoundingClientRect().top +
              2 * COMMENT_GAP
          : 0;
      },
      bringBack: () => {
        const anchor = subject();
        const found = resolveSubject(get, anchor);
        const target = targetAt(get, anchor);
        const point = pointIn(get, target);
        if (point) {
          scrollToElement(point, "nearest");
          return;
        }
        if (anchor?.quote && targetRange(found)) {
          scrollToPassage(targetSegments(found));
          return;
        }
        const selected = anchor?.quote && selectedRange(anchor);
        if (selected) {
          scrollToRange(selected);
          return;
        }
        if (target) scrollToElement(target, "nearest");
      },
    }),
  );
  yield* registered(() => placedBy({ frame: boxFrameAt, placed }));
  yield* Effect.addFinalizer(() =>
    Effect.sync(() => {
      clear();
      carry.stop();
    }),
  );
  // The gesture that opened the box again can point at another row of its target.
  yield* registered(() => registry.subscribe(pointed, place));
  yield* registered(() => registry.subscribe(drawing, place));
  // A changed room places the box at once, so it never overhangs the shell; a scroll, a
  // layout or a move a widget declares inside its own box, in the next frame's pass.
  yield* registered(() => registry.subscribe(roomChanged, place));
  yield* registered(() => registry.subscribe(pageMoved, scheduleBoxPosition));
  return (subject: string | null) => {
    if (subject === null) return clear();
    restart();
    place();
  };
});
