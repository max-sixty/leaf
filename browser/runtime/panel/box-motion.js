/* Compiled from box-motion.ts by build/typescript.mjs; edit that file. */ /* The floating panel's box while it stands (`panel.js`): its motion, what it covers, the
   heights its views hold, and what the panel's state reads of its nodes:

   - Container transitions (synchronized WAAPI `width`/`left` on the host,
     `createHeightTransition` on the card, and temporary flex stretch while
     expanding): smoothly animates panel fold/unfold, More room, view switches,
     list refits, and sends while leaving `height: auto` at rest so typing lands
     in one frame.
   - Cover registration (`declareCover`, `announceReach`): tells `dom/geometry.js` what
     the panel covers now and at rest, and notifies room watchers on the next frame.
   - View-height holds (`holdThread`, `holdRoom`, `refit`, a click in the view and
     rewrite-focus holds): keeps controls under the pointer and holds standing lists'
     heights while news arrives. The view draws the height it holds (`heldHeight`;
     panel.js, `room`), before the next frame. Each hold of a thread's view takes the height the
     view stood at before the change it guards; a head-line control that grows the view
     holds it in its own command before the draw it causes (thread.js, `showNews`,
     `resolving`), so a landing after that draw scrolls the view at the height it holds.
   - Readings: the pointer near the fold mark's corner, a long draft, and an anchored
     panel flipped below its seat.

   The panel makes it as its box mounts and ends it as the box goes (panel.js,
   `bind`): every listener, observer and declaration it makes goes with it (`release`). */
import { fieldEditor, shownView, threadView,                 } from "./panel-nodes.js";
import { documentRuntime } from "../base/effect-runtime.js";
import {                createStateAtom, readAtom } from "../base/state-atom.js";
import { isPanelAnchored } from "./leaf-icon.js";
import {
  listArrived,
  panelAtom,
  panelExpanded,
  panelNow,
  panelOpening,
  panelRow,
  panelTop,
} from "./panel-state.js";
import { Atom, Equal } from "/vendor/effect-ui.js";
import { afterSettling } from "../base/rendering.js";
import { setScroll } from "../dom/arrivals.js";
import { elementBorderFrame } from "../dom/element-axes.js";
import { onCurrentLocation } from "../dom/focus.js";
import {
  announceRoom,
  declareCover,
  declareRestClip,
  whenChanges,
} from "../dom/geometry.js";
import { nativeModalAdmits } from "../dom/layer-stack.js";
import { createHeightTransition, tweenMotion, playMotion } from "../dom/motion.js";
import { cancelRender, nextRender, sizeObserver } from "../lib/frame-pass.js";
import { atLayoutPrecision } from "../lib/keeps.js";
import { motionEasing, motionTime } from "../lib/motion-timing.js";
import { closestAcross, renderedUnder } from "../lib/shadow-tree.js";
import { holdPlaceOf } from "../readings/user-place.js";

// The height a view stands at, which a hold writes back as its `height`: in the view's
// own layout pixels, fraction included (dom/element-axes.js, `elementBorderFrame`). The
// view stands on its foot, so a height off by any amount carries all it holds by that
// much as the hold takes: `offsetHeight`'s whole pixel by up to half of one, a device
// pixel on a screen of two to the CSS pixel, and a bounding rect's height by the page's
// `zoom`.
export const heightOf = (view                )                =>
  view instanceof HTMLElement ? elementBorderFrame(view).height : null;

export const contentTop = (node         , view             )         =>
  node.getBoundingClientRect().top - view.getBoundingClientRect().top + view.scrollTop;

// How tall what the view holds stands, whatever height the view itself stands at.
const holding = (view             )         =>
  Math.max(
    0,
    ...[...view.children].map(
      (child) => contentTop(child, view) + child.getBoundingClientRect().height,
    ),
  );

const inRewrite = (node             )          =>
  Boolean(node && closestAcross(node, ".lf-msg:has(> .lf-msg-body > .lf-msg-editor)"));

// What the box reads of its nodes: whether CSS Anchor Positioning flipped an open anchored
// panel below its seat, where the pointer is over the box, and whether the draft in the
// field runs past three lines.
const flipped = createStateAtom(false);
export const boxFlippedAtom = flipped.atom;
const pointerAt = createStateAtom                         ("out");
export const boxPointerAtom = pointerAt.atom;
/** Whether the pointer rests over the box at all, wherever on it. */
export const boxPointedAtom = Atom.make((get) => get(pointerAt.atom) !== "out");
const longDraft = createStateAtom(false);
export const longDraftAtom = longDraft.atom;
// The height the open view holds, a list's or a thread's, which it draws; null where it
// fits what it holds, as each opening does at first.
const held = createStateAtom                                            (null);
export const heldHeight = (get           = readAtom) => {
  const at = get(held.atom);
  return at?.opening === get(panelAtom).opening ? at.height : null;
};
const holdHeight = (height               ) =>
  held.set(height === null ? null : { opening: panelNow().opening, height });

let standing                                            = null;
/** The box's motion while the box stands: what moves it, and what holds its view. */
export const boxMotion = () => standing;
/** The box stands at its nodes until what this returns takes it away. */
export function standBox(nodes            ) {
  const motion = createBoxMotion(nodes);
  standing = motion;
  return () => {
    motion.release();
    if (standing === motion) standing = null;
  };
}

function createBoxMotion({ host, card, restBox, field }            ) {
  const listening = new AbortController();
  const { signal } = listening;
  // A view that arrives fades in as the box moves to it, but for the one a send shows,
  // whose turn arrives by itself.
  const fadeIn = (view             ) => {
    if (unsettle) return;
    playMotion(view, [{ opacity: 0 }, { opacity: 1 }], {
      duration: motionTime("--lf-motion-view-in", host),
      easing: "linear",
    });
  };

  // The open thread's view's height as last drawn, which the caret entering a rewrite
  // holds.
  let stood                = null;
  // The opening whose view's height the caret holds, in a rewrite or in a reply the view's
  // growth would move.
  let writing                = null;

  // Pending height/box transition kind: set when a gesture initiates a panel size change
  // (fold, More room, view expand, view switch, list refit, or send) and played once the DOM commits.
  let pendingHeight                    = null;
  // The box as it stood before the change, which the motion moves from.
  let captured                                      = null;
  let boxAnimation                   = null;
  const innerMotions              = [];
  // A send's wait for its rendering to settle, which a newer send or the box going
  // withdraws; the box is sending while it waits.
  let unsettle                      = null;

  let roomFrame = 0;
  let coverStated                = null;
  let waitRoom = false;
  const heightMotion = createHeightTransition(card, {
    onTarget: (h) => {
      if (h === null) endExpandMotion();
      announceReach();
      if (h === null) {
        holdWriting();
        if (waitRoom) {
          waitRoom = false;
          holdRoom();
        }
      }
    },
  });

  const readBox = ()                                         => {
    const { width, matrix } = elementBorderFrame(host);
    return width > 0 && matrix.a > 0 ? { width, left: matrix.e / matrix.a } : null;
  };

  const readParts = () => {
    const row = host.querySelector             (".lf-fp-row");
    const text = field.querySelector("leaf-text");
    return {
      box: readBox(),
      row: (row && elementBorderFrame(row).height) || null,
      pad: (row && getComputedStyle(row).padding) || null,
      scroll: text?.scrollTop ?? 0,
    };
  };

  // `data-lf-expand-motion` lifts the field's own cap while the motion holds the card's
  // height. The motion's animations end together, so the first to end drops it, before
  // the card lets go: an uncapped field in a card at its natural height fits its whole
  // draft, and loses its scroll.
  const endExpandMotion = () => {
    delete host.dataset.lfExpandMotion;
  };

  const clearBoxMotion = () => {
    endExpandMotion();
    boxAnimation?.cancel();
    boxAnimation = null;
    for (const anim of innerMotions.splice(0)) anim.cancel();
  };

  const cancelMotion = () => {
    pendingHeight = null;
    captured = null;
    clearBoxMotion();
    heightMotion.cancel();
  };

  // When a command closed the panel synchronously (e.g. `putAwayThen` before Effect UI's
  // microtask commit removes `data-lf-open`), report the resting row box rather than the
  // outgoing open view so commands like Align measure the cleared page immediately.
  const closedRowRect = () =>
    !panelTop() && host.hasAttribute("data-lf-open")
      ? isPanelAnchored() && panelRow().folded
        ? new DOMRect()
        : (host.querySelector(".lf-fp-row")?.getBoundingClientRect() ?? null)
      : null;

  // The fixed rest box follows the destination of the CSS width and left rules.
  // The height transition supplies its destination in the card's own layout pixels.
  const restRect = ()          => {
    const closed = closedRowRect();
    if (closed) return closed;
    const rect = card.getBoundingClientRect();
    const { left, width } = isPanelAnchored() ? rect : restBox.getBoundingClientRect();
    const target = heightMotion.targetHeight();
    if (target === null) return new DOMRect(left, rect.top, width, rect.height);
    const { height } = elementBorderFrame(card);
    const scaleY = height > 0 ? rect.height / height : 1;
    const h = target * scaleY;
    return new DOMRect(left, flipped.peek() ? rect.top : rect.bottom - h, width, h);
  };

  function playHeight(kind            ) {
    const from = captured;
    captured = null;
    // Cancel active host/inner WAAPIs first so `card` and `row` measure their natural
    // resting heights at the destination width.
    clearBoxMotion();
    const anchored = isPanelAnchored();
    if (anchored && kind === "fold") {
      heightMotion.cancel();
      announceReach();
      return false;
    }
    const durationToken =
      kind === "fold" ? "--lf-motion-panel-fold" : "--lf-motion-box-resize";
    const easingToken =
      kind === "fold" ? "--lf-motion-panel-fold-ease" : "--lf-motion-ease";
    const playedHeight = heightMotion.play({ durationToken, easingToken });
    const restCard =
      !playedHeight && kind === "expand" ? elementBorderFrame(card).height : 0;
    const to = readParts();
    const widthChanged = Boolean(
      from?.box &&
      to.box &&
      (Math.abs(to.box.width - from.box.width) >= 0.5 ||
        (!anchored && Math.abs(to.box.left - from.box.left) >= 0.5)),
    );
    const box = ({ width, left }                                 ) => ({
      width: `${width}px`,
      ...(anchored ? {} : { left: `${left}px` }),
    });
    const duration = motionTime(durationToken, host);
    const easing = motionEasing(easingToken, host);
    if (widthChanged && from?.box && to.box) {
      const anim = tweenMotion(
        host,
        [box(from.box), box(to.box)],
        { duration, easing },
        (finished) => {
          if (boxAnimation === finished) {
            boxAnimation = null;
            endExpandMotion();
            announceReach();
          }
        },
      );
      if (anim) boxAnimation = anim;
    }
    const animateInner = playedHeight || boxAnimation !== null;
    if (animateInner) {
      const hold = (el                , frames            ) => {
        if (!el) return;
        const anim = tweenMotion(el, frames, { duration, easing }, (finished) => {
          const at = innerMotions.indexOf(finished);
          if (at < 0) return;
          innerMotions.splice(at, 1);
          endExpandMotion();
        });
        if (anim) innerMotions.push(anim);
      };
      // A widening shell clips the view as it opens. Lay its contents out at their
      // destination width throughout, so a card keeps the height of its answers
      // in the open panel, even when mounted inside the folded Leaf icon. A narrowing
      // shell clips nothing, and holding its contents at the narrower width would
      // jump its end-aligned controls, such as Close, to their destination at once.
      if (from?.box && to.box && to.box.width > from.box.width) {
        const width = `${to.box.width}px`;
        hold(host.querySelector(".lf-fp-opened"), [{ width }, { width }]);
      }
      if (kind === "expand") {
        // Hold equal-height expand/collapse moves (e.g. wrapped draft matching `6lh`) at
        // resting card height while `[data-lf-expand-motion="row"]` lifts field bounds.
        if (!playedHeight && restCard > 0) {
          hold(card, [
            { height: `${restCard}px`, maxHeight: "none" },
            { height: `${restCard}px`, maxHeight: "none" },
          ]);
        }
        host.dataset.lfExpandMotion = "row";
      } else if (kind === "open-expand") {
        if (from?.row && to.row && Math.abs(to.row - from.row) >= 1) {
          hold(host.querySelector(".lf-fp-row"), [
            { height: `${from.row}px`, minHeight: "0px" },
            { height: `${to.row}px`, minHeight: "0px" },
          ]);
          host.dataset.lfExpandMotion = "open-row";
        } else {
          host.dataset.lfExpandMotion = "open";
        }
      }
      if (from?.pad && to.pad && from.pad !== to.pad) {
        hold(host.querySelector(".lf-fp-row"), [
          { padding: from.pad },
          { padding: to.pad },
        ]);
      }
      if ((kind === "expand" || kind === "open-expand") && from?.scroll) {
        const text = field.querySelector("leaf-text");
        if (text) setScroll(text, { top: from.scroll });
      }
    }
    announceReach();
    holdWriting();
    return animateInner;
  }

  function playPendingHeight({ includeSend = false } = {}) {
    const kind = pendingHeight;
    if (!kind || (kind === "send" && !includeSend)) return false;
    pendingHeight = null;
    return playHeight(kind);
  }

  // The fold mark rides the box's bottom-left corner on both the row and open views,
  // clear of an open view's head controls, the Leaf icon's count badge, and draft pictures
  // above the box (panel.js, header). It shows only while the pointer is within `CORNER`
  // of that corner, so the panel at rest, and under a pointer passing over the field or
  // the Leaf icon, carries no control the user did not reach for. Nearness is read again
  // when the box changes size under a still pointer (`follow`).
  const CORNER = { across: 64, up: 24 };
  let pointer                      = null;
  const readPointer = () => {
    const box = card.getBoundingClientRect();
    pointerAt.set(
      !pointer
        ? "out"
        : pointer.clientX <= box.left + CORNER.across &&
            pointer.clientY >= box.bottom - CORNER.up
          ? "corner"
          : "in",
    );
  };
  const hearPointer = (event              ) => {
    pointer = event.type === "pointerleave" ? null : event;
    readPointer();
  };
  host.addEventListener("pointermove", hearPointer, { signal });
  host.addEventListener("pointerleave", hearPointer, { signal });
  // Whether the draft in the field runs past three lines, read from the height of its
  // words, which a field capped by its room scrolls, as the field's size changes. More
  // room is offered then, and widens the panel because the user asked: they chose it over
  // the panel widening by itself at the third line, which re-wraps every line under the
  // caret.
  const length = sizeObserver(() => {
    const input = fieldEditor();
    const lines = input
      ? (input.scrollHeight - 10) /
        Number.parseFloat(getComputedStyle(input).lineHeight)
      : 0;
    longDraft.set(lines > 3.5);
  });
  length.observe(field);
  // Whether CSS Anchor Positioning flipped the open anchored panel below its seat.
  const flips = () =>
    isPanelAnchored() &&
    !panelRow().folded &&
    getComputedStyle(host).alignSelf === "start";
  const unflip = whenChanges(flips, flipped.set, [host]);
  // The box moves as the panel folds, widens or turns to another view.
  const sizeAtom = Atom.make((get) => ({
    folded: panelRow(get).folded,
    expanded: panelExpanded(get),
    view: panelTop(get)?.view,
  })).pipe(Atom.withEquality(Equal.equals));
  let size = documentRuntime.registry.get(sizeAtom);
  const unsize = documentRuntime.registry.subscribe(sizeAtom, (next) => {
    const was = size;
    size = next;
    if (next.folded && !was.folded) captureHeight("fold");
    else if (!next.folded && (was.folded || next.expanded !== was.expanded))
      captureHeight(
        was.folded || next.view !== was.view
          ? "resize"
          : next.view
            ? "open-expand"
            : "expand",
      );
  });

  // Leaf's reader draws into the open thread's view on its own schedule; keep the
  // resting height and cover reach current without resizing an ancestor inside the
  // ResizeObserver delivery.
  const fit = sizeObserver(() => {
    if (!heightMotion.active()) stood = heightOf(threadView());
    announceReach();
  });
  const follow = sizeObserver(() => {
    readPointer();
    announceReach();
  });

  // Typing in any text field cancels an in-flight container transition so edits always land
  // in one frame with no lag.
  host.addEventListener("input", cancelMotion, { signal });

  // The box stands over the window's foot, the row and any view open above it: what it
  // covers reads as unseen (dom/geometry.js, `declareCover`), and a landing stands clear
  // of where it comes to rest (`footCover` there).
  const uncover = declareCover(
    host,
    () => closedRowRect() ?? card.getBoundingClientRect(),
    restRect,
  );
  // Union live and resting rects so opening animations still unveil `seenRect` up to
  // `restRect` while wide->narrow collapses never mark live edges clipped for `key-badges`.
  const unclip = declareRestClip(card, () => {
    if (!heightMotion.active() && !boxAnimation) return null;
    const rect = card.getBoundingClientRect();
    const { left, top, right, bottom } = restRect();
    return {
      left: Math.min(rect.left, left),
      top: Math.min(rect.top, top),
      right: Math.max(rect.right, right),
      bottom: Math.max(rect.bottom, bottom),
    };
  });

  function capture() {
    heightMotion.capture();
    captured ??= readParts();
  }

  // Capture pre-send height so the card smoothly resizes once a bare page comment opens
  // its thread view and the field clears.
  function streamSend() {
    capture();
    pendingHeight = "send";
    unsettle?.();
    unsettle = afterSettling(() => {
      unsettle = null;
      if (pendingHeight === "send") playPendingHeight({ includeSend: true });
    });
  }

  function captureHeight(kind                              = "resize") {
    capture();
    if (pendingHeight !== "send") pendingHeight = kind;
  }

  // The box's cover changed (`declareCover` above), which no scroll or resize tells
  // the readings of what the user sees (dom/geometry.js, `watchRoom`). Folding a row of
  // one line moves only the box's left edge and width, since the Leaf icon is as tall as
  // that row (floating-panel.css, `--lf-fp-folded`). The news names where the box comes
  // to rest as its motion starts, and comes again as the motion ends, since a reading
  // of where the box is drawn now, such as what a message under the closing panel
  // shows (records/thread/read.js), changes then too.
  function announceReach() {
    const { left, top, right, bottom, height } = restRect();
    const moving = heightMotion.active() || boxAnimation !== null;
    const cover =
      height > 0
        ? [left, top, right, bottom].map(atLayoutPrecision).join() + (moving ? "~" : "")
        : "";
    if (cover === coverStated) return;
    coverStated = cover;
    // This runs in the box's size delivery, which may write only what no one observes
    // (page-geometry.js). A box placed in the room, such as an open thread card, places
    // itself again on the news (dom/geometry.js, `watchCovers`), and could resize a box
    // shallower than any the delivery can still reach: a ResizeObserver loop. So the
    // news waits for the frame.
    roomFrame ||= nextRender(() => {
      roomFrame = 0;
      announceRoom();
    });
  }

  const holdThread = (height               )          => {
    if (!panelTop()?.thread || heldHeight() !== null || height === null) return false;
    holdHeight(height);
    return true;
  };

  // The hold a reply the user is in takes (`onCurrentLocation` below), at the height the
  // view stands at once no container motion is moving it: the caret can land in the
  // reply as the view opens.
  const holdWriting = () => {
    if (writing === panelNow().opening && !pendingHeight && !heightMotion.active())
      holdThread(heightOf(threadView()));
  };

  // The view's head line stands on the edge its growth carries. Its controls that grow
  // the view hold its height in their own commands, and what they open goes on inside
  // the view, brought into sight as they take the user there: the held news's notice to
  // the first message it showed, and Resolve and Reopen to where the thread goes on
  // (thread.js, `showNews`, `resolving`). Next unread reaches a reply
  // only out of sight in a view at its cap, as a fold the view showed whole would have
  // read it, so what it opens grows the view no taller. The presses beside them stay
  // under the pointer. A press that leaves the thread, as Back does, takes the view it
  // leaves away before any frame shows it, and Expand lets the view refit its height at
  // the new width, moving the panel as the header says.
  // Rejected: the news growing the view, which carried Resolve and Close up from beside
  // the notice.

  // The press being judged: the control pressed, where it stood in the view's content,
  // how tall the view and what it holds stood, and its hold on screen
  // (readings/user-place.js, `holdPlaceOf`). Once what the press changed has drawn,
  // after the press's own handlers, and before the frame shows it, the press is put back
  // where it stood on screen. A change below it would carry it as the view grows or
  // shrinks from its top edge, so the view holds the height it stood at. A change above
  // it, as progress opening over the answer whose head holds its disclosure, leaves it
  // in place as far as the view's height takes the change up, so the view keeps growing
  // or shrinking as it would, and scrolls by the rest. A press that changes the view
  // leaves its opening, so the next view judges nothing.
  function pressAt(node                    ) {
    const view = threadView();
    if (!panelTop()?.thread || !view || !(node instanceof Element)) return null;
    if (!renderedUnder(node, view)) return null;
    return {
      opening: panelNow().opening,
      node,
      at: contentTop(node, view),
      height: heightOf(view),
      holds: holding(view),
      keep: holdPlaceOf(node),
    };
  }
  let pressed                             = null;
  // The panel judges the press as each draw of the document's root commits
  // (panel.js, `PanelFlush`): what a press changes draws in its own task, after its
  // handlers, so the first draw after it is the press's. A press whose task draws
  // nothing goes in the task after it, as a press's record does (dom/press.js), so a
  // later draw, as news arriving, judges it only where that draw's task was already
  // queued behind the press's.
  function judgePress() {
    const press = pressed;
    pressed = null;
    const view = threadView();
    if (
      !press ||
      press.opening !== panelNow().opening ||
      !view ||
      !press.node.isConnected
    )
      return;
    if (Math.abs(holding(view) - press.holds) < 0.5) return;
    const above = contentTop(press.node, view) - press.at;
    if (Math.abs(above) < 0.5) {
      holdThread(press.height);
      return;
    }
    press.keep();
  }
  // A click in the view, a key's included, is read where it stood before the views' own
  // handlers draw what it changes, which they do in its task (`pressAt`): on the
  // document as the click comes down to the panel,
  // ahead of the listener of the root drawing the panel by where the document stands,
  // whatever order the listeners were added in.
  const readPress = (event            ) => {
    const target = event.target;
    if (!(target instanceof Node) || !host.contains(target)) return;
    const press = pressAt(target);
    pressed = press;
    if (press)
      setTimeout(() => {
        if (pressed === press) pressed = null;
      });
  };
  document.addEventListener("click", readPress, { capture: true, signal });

  // A modal over the panel, such as the image viewer opened from a rewrite's attachment,
  // is a layer the user steps into from the panel, which hands them back as it closes:
  // standing in it leaves them rewriting, so the view keeps the height it holds for the
  // rewrite behind the modal and on the way back.
  const overPanel = (node                )          =>
    Boolean(node && nativeModalAdmits(node) && !nativeModalAdmits(host));
  const unhear = onCurrentLocation((node, cause) => {
    if (!panelTop()?.thread || cause === "drop" || overPanel(node)) return;
    const view = threadView();
    const rewriting = inRewrite(node) && Boolean(view) && renderedUnder(node, view);
    // A panel opening down from its seat has its top edge fixed, so the view's growth
    // carries the reply under it. With the user in the reply the view holds its height,
    // and the answer they wait for goes on below its fold, behind New reply. New reply
    // stands at that fold, so it keeps the hold too, and stays under the press that
    // takes the user on to the answer.
    const replying =
      flipped.peek() &&
      Boolean(node && closestAcross(node, ".lf-fp-reply-outlet, .lf-new-reply"));
    const { opening } = panelNow();
    if ((rewriting || replying) === (writing === opening)) return;
    if (rewriting) {
      writing = holdThread(stood) ? opening : null;
    } else if (replying) {
      writing = heldHeight() === null ? opening : null;
      holdWriting();
    } else {
      writing = null;
      holdHeight(null);
    }
  });

  // A list takes its room as soon as it stands at what it fits: in the paint that
  // first draws it, or the frame after a refit settles (`refit`), and never before what it
  // lists has arrived (`listed`), so a list opened before the page's state came stands
  // at its rows rather than at the line saying it loads. Taking it then writes only
  // the height the list already stands at, and before news can arrive: Chromium suspends
  // the view's scroll anchoring for a layout in which the view's `height` changes, even
  // to the height it stands at, so the room written in the paint that adds a row above
  // the rows in sight would move every row in sight by the row's height.
  // The frame a refit takes its room in, which the box going cancels.
  let refitting = 0;
  function holdRoom() {
    const at = panelTop();
    if (!at || at.thread || heldHeight() !== null || refitting) return;
    if (panelOpening().drawn && listArrived(at.view)) holdHeight(heightOf(shownView()));
  }

  // A tab, filter or search the user presses changes what the list shows, which it
  // then fits, moving as one opening does; each such press repaints. Typing in search
  // (`instant: true`) lands in one frame with no height tween. The list takes its room
  // again in the next frame, once it stands at what it now fits.
  function refit({ instant = false } = {}) {
    holdHeight(null);
    if (instant) cancelMotion();
    else captureHeight();
    if (refitting) return;
    refitting = nextRender(() => {
      refitting = 0;
      if (heightMotion.active()) {
        // Wait for the height transition to settle before locking the list's room so
        // `heightOf(view)` reads the resting height rather than a mid-tween frame.
        waitRoom = true;
        return;
      }
      waitRoom = false;
      holdRoom();
    });
  }

  function observeThreadView(view         , outlet                )             {
    fit.observe(view);
    if (outlet) fit.observe(outlet);
    return () => {
      fit.unobserve(view);
      if (outlet) fit.unobserve(outlet);
    };
  }

  follow.observe(card);
  addEventListener("resize", announceReach, { signal });

  // The box goes: what it held and what it heard go with it.
  function release() {
    listening.abort();
    unhear();
    uncover();
    unclip();
    unflip();
    unsize();
    length.disconnect();
    follow.disconnect();
    fit.disconnect();
    cancelMotion();
    if (roomFrame) cancelRender(roomFrame);
    roomFrame = 0;
    if (refitting) cancelRender(refitting);
    refitting = 0;
    unsettle?.();
    unsettle = null;
    pressed = null;
    // What the box read of its nodes goes with them.
    Atom.batch(() => {
      pointerAt.set("out");
      flipped.set(false);
      longDraft.set(false);
      held.set(null);
    });
  }

  return {
    fadeIn,
    streamSend,
    captureHeight,
    playPendingHeight,
    holdThread,
    // The view of the user's own act fits what it holds again, as Expand asks.
    fitView: () => holdHeight(null),
    // The user's turn lets go of the height a press, or their caret, held.
    letGoHeight() {
      writing = null;
      holdHeight(null);
    },
    // The view takes `change` more height, or gives it up. The next draw writes it, and
    // the box plays to it.
    growView(change        ) {
      captureHeight();
      holdHeight(Math.max(0, (heldHeight() ?? 0) + change));
    },
    // The box as a draw of the panel's own reading left it.
    drawn() {
      holdRoom();
      flipped.set(flips());
    },
    refit,
    observeThreadView,
    judgePress,
    release,
  };
}
