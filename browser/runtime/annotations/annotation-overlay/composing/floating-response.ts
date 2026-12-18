/* Floating presentation of the comment box, for as long as the floating comment box stands.

   Composition owns its durable target and native editor; the box the floating home draws
   (annotations/composing/anchored-comment-box.js) makes one of these as it stands and lets it go
   as it goes (`unmount`). This owner chooses its initial
   side, measure and CSS attachment. Each scroll around its words solves the box again,
   as it does the card, so the room's edges can hold it in (`scroll-held-in`). Beside
   its words the answer writes nothing, and the browser carries the box by its anchor;
   held in by an edge, the box stands in that edge's plane (floating.js). While the open
   box stands beside its words, a repaint solves no new position for it
   (`nativeAttachment`); a scroll, a target resize, a change of the field's height, a
   viewport or pane resize, horizontal target motion and a declared layout change end
   that attachment, and the field widening with its words stays inside the room the
   attachment gave it. Replacing its target or native seat retires it. The compact
   response strip keeps ordinary collision placement, and a layout shift invalidates it
   too. A seated editor carries its frame through attachment changes under the shared
   rule in comment-placement.js; its durable anchor and native editor stay intact.

   A detached draft stands beside the words the user selected while the browser Range
   that selected them still holds them (`selectedPassage`), so a refused send's box
   comes back where it stood; past that, it uses the shared unanchored window posture,
   preserving its original anchor and native editor. An explicit open uses that same posture while its existing
   subject is hidden; a seated editor withholds instead. Resume writing can recover it
   even after that passage is gone.
   An attached editing field follows its passage out of view. The existing Resume writing route
   reveals that same field; no window seat or duplicate input stands in for it.

   The floating comment box shows while a placement stands it (`data-lf-placement`) and no lack of
   room withholds it (`boxWithheld`, which the box draws as `data-lf-withheld`);
   annotation-chrome.css hides it otherwise. This presenter writes the placement and sets
   whether the box is withheld, never the box's visibility, and composition writes only
   whether the box stands inline (`data-lf-presentation`), so neither leaves a visibility
   behind for the other to undo.

   The box at rest beside a target (`response.rests`; annotations/composing/surface.js, `letBoxRest`)
   stands where its editor will and is carried as its editor is, so opening it moves
   nothing. It has no editor yet, so it has no height to fit and no motion to follow.
   It stands only in the room beside what it is about, the margin its rail stands in
   (margin-layout.js, `railStandsBeside`, `railEdge`), whatever rows stand there
   already. Under or over its target, on its left, beside a target that ends short of
   the column's edge, slid across a target with no room beside it, or beside a target
   the rail doesn't stand by, as a workspace pane whose neighbour fills the window
   beside it, it would lie on the page's own words and controls, the one just pressed
   among them, and the next press there would open it (browser/AGENTS.md, "Controls
   stay where the user aims"), so there it waits for `c`. */
import { pageRange } from "../../../dom/native-selection.js";
import { cancelRender, nextRender, sizeObserver } from "../../../lib/frame-pass.js";
import { sameAnchor } from "../../../base/anchor-coordinate.js";
import { declareOffFlowSurface } from "../../../readings/off-flow.js";
import { shownBox } from "../../../dom/geometry.js";
import {
  passageBlock,
  passageGeometry,
  rangeGeometry,
  targetElement,
  targetParts,
  targetPlace,
  targetRange,
  targetSegments,
} from "../../../readings/resolved-target.js";
import { blockAt, quoteFrom, segmentsIn } from "../../../readings/passages.js";
import { pageSelection, selectionAnchor } from "../../composing/capture.js";
import { drawn } from "../../../dom/focus-targets.js";
import { holdFocus } from "../../../dom/focus-holds.js";
import { coarsePointer } from "../../../base/pointer.js";
import { LAYOUT } from "../../../lib/widget-events.js";
import { under } from "../../../lib/shadow-tree.js";
import { union } from "../../../lib/rect.js";
import { floatingPlacement, floatingUi } from "../floating.js";
import { surfaceGrip } from "../surface-grip.js";
import {
  cardMeasure,
  commentAttachment,
  commentReference,
  commentBoundary,
  commentPlacement,
} from "../comment-placement.js";
import { railEdge, railStandsBeside } from "../margin-layout.js";
import { pointBand } from "../../../readings/pointed-place.js";
import { keeps, roomPx } from "../../../lib/keeps.js";
import { pageScroller } from "../../../dom/scrolling.js";
import {
  scrollToElement,
  scrollToPassage,
  scrollToRange,
} from "../../../features/anchor-travel.js";
import type {
  AutoUpdateOptions,
  Placement,
  VirtualElement,
  autoUpdate as AutoUpdate,
  getOverflowAncestors as GetOverflowAncestors,
} from "@floating-ui/dom";
import type { Anchor } from "../../../../types/domain.js";
import type { Box } from "../../../base/box.js";
import type { ResponseState } from "../../composing/surface.js";
import { boxWithheld } from "../../composing/anchored-comment-box.js";
import type { SendFrame } from "../../../records/thread/destination.js";

type EditingObserver = (
  reference: VirtualElement & { contextElement: Element },
  floating: HTMLElement,
  update: () => void,
  options: AutoUpdateOptions,
) => () => void;

export function createFloatingResponsePlacement({
  element: boxElement,
  response,
  positioned,
  dismiss,
}: {
  element: HTMLElement;
  response: ResponseState;
  positioned: (ready: boolean) => void;
  dismiss: () => void;
}) {
  // The side the box holds and its inline start, by the rule the thread card it becomes
  // stands by too (comment-placement.js).
  const boxPlacement = commentPlacement();
  let boxPositionFrame = 0;
  // Where the box the user has takes them back to when it stands again, while it waits
  // out of view for room (`withholdBox`, the box's `boxWithheld`).
  let boxWithheldFocus: ReturnType<typeof holdFocus> | null = null;
  // What invalidates the placement, a scroll included, invalidates the attachment too.
  const boxPosition = floatingPlacement({
    floating: boxElement,
    update: () => {
      nativeAttachment = false;
      scheduleBoxPosition();
    },
  });
  let nativeAttachment = false;
  let placementLanding: Promise<boolean> | null = null;
  let frameLanding: PromiseWithResolvers<boolean> | null = null;
  // The landing of the placement that will stand the box: the queued placement frame's,
  // else the in-flight solve's, or null when neither is under way. Reading it starts no
  // placement, so an `lf-before-edit` keystroke never runs `placeBox()` synchronously.
  // A solve that a later placement supersedes resolves with the later placement's
  // landing rather than `false`, which off-flow.js (`standing`) reads as the box closing.
  function standing(): Promise<boolean> | null {
    if (!boxPositionFrame) return placementLanding;
    frameLanding ??= Promise.withResolvers<boolean>();
    return frameLanding.promise;
  }
  // The attachment the seated editor last landed on, separate from whichever
  // geometry a later read resolves. Only a completed placement advances this tenure.
  let editingAttachment: { owner: Node | null; passage: boolean } | null = null;
  // An explicit open on a hidden subject retains a window seat until it returns.
  let windowPosture = false;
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
  // Carried by its grip, which the box's view draws (anchored-comment-box.js), the box
  // stands where the user drops it, relative to its passage, and its card opens there
  // on Send.
  const carry = surfaceGrip({
    surface: boxElement,
    bounds: () => commentBoundary({ context: boxContext }),
    dropped(box) {
      if (!response.anchor || !response.floating) return;
      if (box && response.open)
        boxPlacement.adopt({
          box,
          placement: { ...boxPlacement.capture(), moved: true },
        });
      nativeAttachment = false;
      placeBox();
    },
  });
  // The field's frame around the comment's editor (records/comment-field.js): the box the user
  // sees, none while no box stands.
  const boxField = () => response.composition()?.field ?? null;
  // The browser's selected Range is a mechanical place even when its durable quote
  // is ambiguous. Keep it for its anchor, only while its original endpoints survive,
  // across the box's tenures: the box coming back to that draft, as a refused send's
  // words or Resume writing bring it, stands beside the words it was written on, which
  // a detached anchor alone cannot find again. A revision replacing them retires it;
  // semantic resolution is the only way to identify that passage again after the node
  // lifetime ends. The detached draft itself remains reachable in the unanchored window
  // posture.
  let selectedPassage: { anchor: Anchor; range: Range; start: Node; end: Node } | null =
    null;
  // The box's frame as its rectangles read, shifted back by `lag`.
  const frameShifted = (lag: { x: number; y: number }): SendFrame | null => {
    if (!response.open || !response.floating) return null;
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
      fromEnd: fromEnd(response.input()),
    };
  };
  // How far the words stand above their end in the field `input`.
  const fromEnd = (input: HTMLElement | null) =>
    input ? input.scrollHeight - input.clientHeight - input.scrollTop : 0;
  // Where the box paints, which a scroll in this task leaves its rectangles behind
  // (floating.js, `lag`). Send opens its card from this frame.
  const boxFrameAt = () => frameShifted(boxPosition.lag());
  // Where the frame's native rows end. Used grid tracks exclude transformed descendant
  // paint. Withholding requires only the current controls to fit, so they may borrow the
  // transparent footer reserved for the future card when space is short.
  const nativeRowEnd = () => {
    const style = getComputedStyle(boxElement);
    const rows = style.gridTemplateRows.split(" ").map(parseFloat);
    return Math.round(
      rows.reduce((height, row) => height + row, 0) +
        parseFloat(style.rowGap) * (rows.length - 1) +
        parseFloat(style.paddingTop),
    );
  };
  // Which side of its field a draft's pictures hang on (annotation-chrome.css). The
  // marks on the pictures' top corners, such as Remove, are what the user presses next.
  // Under the field, those corners face the field and stand inside the reply row the
  // box's frame keeps, and the placement keeps the whole box inside its boundary, so
  // the marks stay in the window even where a picture runs past its foot. Over the
  // field, those corners are the shelf's far edge. So a box over its passage hangs its
  // pictures over the field only where the room there holds the whole shelf, and under
  // the field otherwise, as when the window's top edge holds the box on its passage.
  // Over the field, the shelf reaches its own height past it, or a few pixels less
  // where its offset takes back more of its padding. `mediaSide` reads the shelf
  // before the placement writes, and the function it returns chooses the side for the
  // box where the placement stands it.
  function mediaSide(
    placement: Placement,
    boundary: ReturnType<typeof commentBoundary>,
  ) {
    if (!placement.startsWith("top")) return () => "bottom";
    const shelf = response
      .composition()
      ?.frame.querySelector(":scope > leaf-composition-field > .lf-compose-media");
    const height = shelf instanceof HTMLElement ? shelf.offsetHeight : 0;
    const frame = {
      height: boxElement.offsetHeight,
      top: parseFloat(getComputedStyle(boxElement).paddingTop),
    };
    return (box: DOMRectReadOnly) => {
      if (!height || !frame.height) return "top";
      const scale = box.height / frame.height;
      const room = boundary.across({ left: box.left, right: box.right });
      return box.top + frame.top * scale - room.top >= height * scale
        ? "top"
        : "bottom";
    };
  }
  // The editing observer reports size and horizontal target movement: a target moved
  // without resizing must let the shared placement rule choose its side again, while
  // one moved only vertically is carried by its anchor. A compact strip observes layout
  // shifts as well. Explicit publication may
  // replace a target or editor seat; composition stops this owner for that handoff.
  // Native-seat readiness belongs to composition; stopping this presenter retires
  // only its observers and geometry, never a handoff waiting for an inline seat.
  function stopBoxPositioning({ reset = false } = {}) {
    carry.placed();
    nativeAttachment = false;
    placementLanding = null;
    frameLanding?.resolve(false);
    frameLanding = null;
    boxPosition.stop();
    cancelRender(boxPositionFrame);
    boxPositionFrame = 0;
    if (!reset) return;
    editingAttachment = null;
    boxContext = null;
    windowPosture = false;
    boxPlacement.forget();
    boxElement.removeAttribute("data-lf-placement");
    boxElement.removeAttribute("data-lf-media-side");
    for (const property of ["--lf-float-w", "--lf-float-h"])
      boxElement.style.removeProperty(property);
  }

  function scheduleBoxPosition() {
    if (
      boxPositionFrame ||
      !response.anchor ||
      !response.floating ||
      boxElement.hasAttribute("data-lf-carried")
    )
      return;
    boxPositionFrame = nextRender(() => {
      boxPositionFrame = 0;
      const waiting = frameLanding;
      frameLanding = null;
      const placed = placeBox();
      waiting?.resolve(placementLanding ?? placed);
    });
  }

  let observationModes: {
    editing: EditingObserver;
    compact: typeof AutoUpdate;
  } | null = null;
  // Built outside `watchBoxPosition`, whose scope holds the target it watches: the
  // modes outlive every watch, and a closure made there would keep its first target
  // alive for the session, after a revision removed it.
  function editingObserver(autoUpdate: typeof AutoUpdate): EditingObserver {
    return (reference, floating, update, options) => {
      // The placement stands the box by the window's size, its region's and its
      // reference's, and by the box's own. When the open box changes size (for example
      // a typing line pushing it into the window's foot), place it immediately in the
      // ResizeObserver delivery so it lands clamped before paint with no 1-frame jerk.
      const stopSize = autoUpdate(reference, floating, update, {
        ...options,
        elementResize: false,
        layoutShift: false,
      });
      const sizes = sizeObserver((entries) => {
        if (
          response.open &&
          boxElement.hasAttribute("data-lf-placement") &&
          entries.every(({ target }) => target === floating)
        ) {
          nativeAttachment = false;
          placeBox();
          return;
        }
        update();
      });
      sizes.observe(reference.contextElement);
      sizes.observe(floating);
      watchedRegion = { sizes, region: pageScroller };
      watchRegion();
      let x = reference.getBoundingClientRect().left;
      const stopMotion = autoUpdate(
        reference,
        floating,
        () => {
          const next = reference.getBoundingClientRect().left;
          if (next === x) return;
          x = next;
          update();
        },
        {
          ancestorScroll: false,
          ancestorResize: false,
          elementResize: false,
          layoutShift: true,
        },
      );
      return () => {
        stopMotion();
        stopSize();
        sizes.disconnect();
        if (watchedRegion?.sizes === sizes) watchedRegion = null;
      };
    };
  }
  function watchBoxPosition(
    target: Element,
    {
      autoUpdate,
      getOverflowAncestors,
    }: {
      autoUpdate: typeof AutoUpdate;
      getOverflowAncestors: typeof GetOverflowAncestors;
    },
  ) {
    const reference = {
      contextElement: response.pointIn(target) ?? target,
      getBoundingClientRect: () => {
        const box = anchorGeometry(response.anchor)?.box;
        return box
          ? new DOMRect(box.left, box.top, box.width, box.height)
          : target.getBoundingClientRect();
      },
    };
    observationModes ??= {
      editing: editingObserver(autoUpdate),
      compact: autoUpdate,
    };
    const observes = observationModes;
    boxPosition.watch(
      target,
      reference,
      response.open || response.rests ? observes.editing : observes.compact,
      getOverflowAncestors,
    );
  }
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
  // (readings/pointed-place.js).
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
      // keep the field beside it; an ordinary selection collapse still returns null and
      // lets updateBox dismiss the response surface.
      // The reactions palette temporarily owns focus and may itself be re-seated during
      // a responsive layout change. The open anchored comment box is the durable proof that this
      // captured passage still belongs to the response transaction; native selection is
      // no longer available once the field took focus.
      if (!response.open && !response.captured) return null;
      const retained = selectedRange(anchor);
      if (retained) return rangeGeometry(retained);
    }
    const found = response.resolved;
    if (!anchor || !found) return null;
    // A pointed row stands where the hand named it, in a quoted block as in an element;
    // a selection's words are a row of their own and name none.
    const element = targetElement(found);
    const place = targetPlace(found);
    const point = response.pointIn(element ?? place);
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
          box: point ? pointBand(box, point) : box,
          attachment: null,
          contextNode: point ?? targetElement(found),
        }
      : null;
  }
  // The passage remains the exact anchor, but its resolved place is not spare space: a
  // short selection cannot lend the words around it to the response field. Keep the box
  // beside that whole place, or above/below it when the rail is too narrow.
  function placeBox({ reveal = false } = {}) {
    if (!response.anchor) return false;
    const geometry = anchorGeometry(response.anchor);
    if (!geometry && !response.open) return false;
    // Placement needs the actual block holding the native selection, independently
    // of whether those words can be uniquely named by a durable anchor.
    const context = geometry?.contextNode;
    const owner =
      response.target ??
      blockAt(context ?? null) ??
      (context instanceof Element ? context : context?.parentElement) ??
      null;
    let place = commentAttachment({
      target: owner,
      point: response.pointIn(owner),
      passage: geometry && {
        ...geometry,
        whole: response.anchor.quote ? Boolean(passageBlock(response.resolved)) : false,
      },
    });
    if (place) windowPosture = false;
    else if (response.open && (reveal || windowPosture)) {
      windowPosture = true;
      place = commentAttachment({ target: null });
    } else {
      withholdBox();
      return false;
    }
    const seatedOwner = windowPosture ? null : owner;
    const attachment = { owner: seatedOwner, passage: Boolean(geometry?.attachment) };
    const changedAttachment =
      editingAttachment &&
      (editingAttachment.owner !== attachment.owner ||
        editingAttachment.passage !== attachment.passage);
    const input = response.input();
    if (response.open && changedAttachment && input && drawn(input)) {
      // Resolution may move from quoted words to their subject after saved state
      // arrives, including for a resumed draft with no retained native Range. Carry
      // the seated editor's frame through that handoff, before choosing its new seat.
      // Its rectangles as read: `lag` measures from the anchor's box read now, which
      // the saved state has just moved, so it would count that move as a scroll.
      const frame = frameShifted({ x: 0, y: 0 });
      if (frame) {
        boxPlacement.adopt(frame);
        nativeAttachment = false;
      }
    }
    if (response.open && nativeAttachment && geometry && !windowPosture) return true;
    const boundary = commentBoundary({
      scroller: place.scroller,
      context: place.contextNode,
    });
    if (boundary.width <= 0 || boundary.height <= 0) return false;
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
      const room =
        response.open || response.rests
          ? Math.min(available, cardMeasure())
          : available;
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
      if (!response.open) return;
      boxElement.style.setProperty(
        "--lf-float-h",
        roomPx(Math.max(0, room.height / scale)),
      );
    };
    const seat = boxPlacement.choose({
      clear: place.clear,
      room: place.room,
      row: place.row,
      column: place.column,
      extent: place.extent,
      boundary,
      scroller: boundary.scroller,
      element: place.element,
      context: place.contextNode,
      coarse: coarsePointer.matches,
    });
    if (
      response.rests &&
      (!railStandsBeside(place.contextNode) ||
        seat.side !== "right" ||
        !place.clear ||
        place.clear.right < railEdge() - 1)
    ) {
      withholdBox();
      return false;
    }

    const epoch = boxPosition.begin();
    const stillCurrent = () =>
      boxPosition.current(epoch) && response.anchor && response.floating;
    const pending: Promise<boolean> = floatingUi()
      .then((ui) => {
        if (!stillCurrent()) return null;
        watchBoxPosition(owner ?? document.documentElement, ui);
        const { reference, placement, middleware, plane } = seat.options(ui, {
          clear: place.clear,
          extent: place.extent,
          room: place.room,
          row: place.row,
          firstRow: place.firstRow,
          lastRow: place.lastRow,
          column: place.column,
          direction: place.direction,
          margin: place.margin,
          boundary,
          fit({ width, room, scale }) {
            if (!stillCurrent()) return;
            setWidth(width, scale.x);
            setHeight(room, scale.y);
            const frame = boxElement.getBoundingClientRect();
            if (
              Math.ceil(frame.width) > Math.ceil(room.width) ||
              Math.ceil(frame.height) > Math.ceil(room.height) ||
              (response.open && nativeRowEnd() > boxElement.clientHeight)
            )
              withholdBox();
          },
        });
        return boxPosition.position(
          ui.computePosition,
          commentReference(place, reference),
          { placement, middleware },
          plane,
          seatedOwner ?? document.documentElement,
        );
      })
      .then((position) => {
        if (placementLanding === pending) placementLanding = null;
        if (!position || !stillCurrent()) return standing() ?? false;
        boxPlacement.landed(position);
        editingAttachment = response.open ? attachment : null;
        // A scroll carries the box beside its words by CSS anchors, and its solve moves
        // it only where an edge takes it in or lets it go. A drag the grip carried ends
        // where the placement stands the box.
        const hang = mediaSide(position.placement, boundary);
        keeps(boxElement, "data-lf-placement", position.placement);
        boxPosition.stand(position);
        keeps(boxElement, "data-lf-media-side", hang(boxPosition.clientBox(position)));
        carry.placed();
        nativeAttachment = response.open && boxPosition.follows();
        positioned(true);
        // In view again, by whichever placement put it there; the user it held goes back
        // once the box is drawn again (`shown`).
        boxWithheld.set(false);
        return true;
      })
      .catch((error) => {
        if (placementLanding === pending) placementLanding = null;
        if (!stillCurrent()) return standing() ?? false;
        dismiss();
        throw error;
      });
    placementLanding = pending;
    return true;
  }
  // Withholds the box while the usable window cannot contain it, keeping its draft,
  // anchor, side, and caret: the box draws itself hidden (anchored-comment-box.js,
  // `boxWithheld`), which drops a user in it to nowhere in every engine, so the user's
  // place is held first (`holdFocus`) and returned when room comes back, unless they
  // focused something else meanwhile. While the box waits, the anchored comment box's
  // scope and selection rung stand down; `c` brings it back.
  function withholdBox() {
    // Keep the target watch and its native frame: hiding retires the solve, not the
    // subject's lifetime. Its next visibility or geometry change can seat it again.
    nativeAttachment = false;
    boxPosition.supersede();
    if (boxWithheld.peek()) return;
    boxWithheldFocus = holdFocus(boxElement);
    boxWithheld.set(true);
  }
  const listening = new AbortController();
  let undeclare: (() => void) | null = null;
  function mount() {
    // Widgets declare moves inside a stable outer box here. Scroll has its own
    // mechanical owner and never emits this geometry-invalidating publication.
    document.addEventListener(
      LAYOUT,
      (event) => {
        const geometry = anchorGeometry(response.anchor);
        const target = response.target ?? geometry?.contextNode;
        if (!response.anchor || !under(target, event.target)) return;
        nativeAttachment = false;
        scheduleBoxPosition();
      },
      { signal: listening.signal },
    );
    // Floating, the box is carried away with its passage and comes back with it, by the
    // passage's first line, which a block taller than the window would not bring back;
    // inline, it is in flow and the browser's own reveals reach it.
    undeclare = declareOffFlowSurface(boxElement, {
      floats: () => Boolean(response.anchor && response.floating),
      away: () => boxWithheld.peek(),
      standing,
      box: boxField,
      bringBack: (behavior: ScrollBehavior) => {
        const found = response.resolved;
        const anchor = response.anchor;
        const target = response.target;
        const point = response.pointIn(target);
        if (point) return scrollToElement(point, behavior, "nearest");
        if (anchor?.quote && targetRange(found))
          return scrollToPassage(targetSegments(found), behavior);
        const selected = anchor?.quote && selectedRange(anchor);
        if (selected) return scrollToRange(selected, behavior);
        if (target) scrollToElement(target, behavior, "nearest");
      },
    });
  }
  return {
    stands: () => response.open || Boolean(anchorGeometry(response.anchor)),
    place: placeBox,
    stop: stopBoxPositioning,
    frame: boxFrameAt,
    withhold: withholdBox,
    release: () => {
      editingAttachment = null;
      boxContext = null;
      windowPosture = false;
      boxWithheld.set(false);
      boxWithheldFocus = null;
    },
    ready: () => boxElement.hasAttribute("data-lf-placement") && !boxWithheld.peek(),
    // The box drawn in view again after it waited for room (anchored-comment-box.js,
    // `FloatingPlace`): the user it held goes back where they were.
    shown: () => {
      const returning = boxWithheldFocus;
      boxWithheldFocus = null;
      returning?.();
    },
    mount,
    // The box goes, and everything that followed it with it.
    unmount: () => {
      stopBoxPositioning({ reset: true });
      carry.stop();
      listening.abort();
      undeclare?.();
      undeclare = null;
      boxWithheldFocus = null;
      boxWithheld.set(false);
    },
  };
}
