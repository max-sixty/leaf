/* The floating panel's box while it stands (`panel.js`): its motion, what it covers, the
   heights its views hold, and what the panel's state reads of its nodes:

   - Container transitions (synchronized WAAPI `width`/`left` on the host,
     `createHeightTransition` on the card, and temporary flex stretch while
     expanding): the box moves as the panel's state changes what it stands at, read
     around each draw of the document's root as Effect UI's FLIP form reads it
     (`Renderer.onFlush`): before the draw writes, where the state about to draw folds or
     unfolds the box, widens it, opens another view, changes what the open list shows by
     the user's choice or grows the height the view holds (`shape`), the box reads where
     it stands; after the draw commits it plays from there to where it stands now. A view
     arriving in another's place plays once it stands (panel-state.js, `isViewOpen`),
     fading in as the box moves to it, but for the one a send shows (`sendShows`), whose
     turn arrives by itself. What the box held as it closes or folds stays drawn, inert,
     until the box has closed over it (`readClosing`). At rest the box stands at
     `height: auto`, so typing lands in one frame, and an input ends any height motion
     under way while the box goes on to its width and place (`settleHeight`).
   - Cover registration (`declareCover`, `announceReach`): tells `dom/geometry.js` what
     the panel covers now and at rest, and notifies room watchers on the next frame.
   - View-height holds (`held`): keeps controls under the pointer and holds standing
     lists' heights while news arrives, for the opening and what its list shows that it
     was taken for (`fit`), so a list the user turns, filters, searches or unfolds fits
     what it then shows. The view draws the height it holds (`heldHeight`; panel.js,
     `room`), before the next frame. Each hold of a thread's view takes the height the
     view stood at before the change it guards; a head-line control that grows the view
     holds it in its own command before the draw it causes (thread.js, `showNews`,
     `resolving`, through `holdThreadView`), so a landing after that draw scrolls the
     view at the height it holds. A click in the view is judged once the draw it causes
     commits (`judgePress`), and the caret entering a rewrite, or words selected in the
     thread, holds the view too (`followCaret`).
   - Readings: the pointer near the fold mark's corner, a long draft, and a panel whose
     top edge is the fixed one.

   The panel stands it as its box mounts and ends it as the box goes (panel.js,
   `bind`): every listener, observer and declaration it makes goes with it (`release`).
   What the rest of the panel asks of the box is state the box reads, set through the
   acts below. */
import { fieldEditor, shownView, threadView, type PanelNodes } from "./panel-nodes.js";
import { type AtomRead, createStateAtom } from "../base/state-atom.js";
import { panelAnchoredAtom } from "./icon.js";
import { listArrived, PanelStore } from "./panel-state.js";
import { makeThreadPlace } from "./thread-place.js";
import { Atom, AtomRegistry, Context, Effect, Layer } from "/vendor/effect.js";
import { setScroll } from "../dom/arrivals.js";
import { elementBorderFrame } from "../dom/element-axes.js";
import { focused, onLocationChange } from "../dom/focus.js";
import { selectionAtom, selectsIn } from "../dom/native-selection.js";
import { afterPress, pressing } from "../dom/press.js";
import {
  announceRoom,
  declareCover,
  declareRestClip,
  whenChanges,
} from "../dom/geometry.js";
import { nativeModalAdmits } from "../dom/layer-stack.js";
import { createHeightTransition, tweenMotion, playMotion } from "../dom/motion.js";
import { cancelRender, nextRender, sizeObserver } from "../lib/frame-pass.js";
import { atLayoutPrecision } from "../lib/dom-diff.js";
import { motionEasing, motionTime } from "../shared/motion-timing.js";
import { union } from "../lib/rect.js";
import { closestAcross, renderedUnder } from "../shared/shadow-tree.js";
import { drawnNow } from "../records/thread/destination.js";
import { inRewrite } from "../records/thread/message-edit.js";
import { holdPlaceOf } from "../readings/user-place.js";

// The height a view holds in its own layout pixels (`elementBorderFrame`). When CSS
// `max-height` clamps an overflowing view (`scrollHeight > clientHeight + 1`), hold
// its full content height instead: `max-height: 100%` keeps it capped while the
// window is short and lets it expand once the window grows or the keyboard closes,
// while still holding its height against newly arrived rows. When it fits whole, keep
// the fractional border-box height so taking the hold moves nothing by a sub-pixel
// (`offsetHeight` rounds by up to half a pixel, and a bounding rect scales by `zoom`).
const viewHeight = (view: HTMLElement, height: number): number =>
  view.scrollHeight > view.clientHeight + 1
    ? view.scrollHeight + (view.offsetHeight - view.clientHeight)
    : height;
const heightOf = (view: Element | null): number | null =>
  view instanceof HTMLElement
    ? viewHeight(view, elementBorderFrame(view).height)
    : null;

export const contentTop = (node: Element, view: HTMLElement): number =>
  node.getBoundingClientRect().top - view.getBoundingClientRect().top + view.scrollTop;

// How tall what the view holds stands, whatever height the view itself stands at.
const holding = (view: HTMLElement): number =>
  Math.max(
    0,
    ...[...view.children].map(
      (child) => contentTop(child, view) + child.getBoundingClientRect().height,
    ),
  );

type Held = Readonly<{ fit: string; height: number | null; writing: boolean }>;
type HeightKind = "fold" | "expand" | "open-expand" | "resize";

const makePanelBox = Effect.gen(function* () {
  const panel = yield* PanelStore;
  const registry = yield* AtomRegistry.AtomRegistry;
  const read: AtomRead = (atom) => registry.get(atom);
  const threadPlaceAtom = makeThreadPlace(panel, read);

  // What the box reads of its nodes: whether CSS Anchor Positioning flipped an open anchored
  // panel below its seat, where the pointer is over the box, and whether the draft in the
  // field runs past three lines.
  const flipped = createStateAtom(false, { registry });
  const atTop = (get: AtomRead) => get(threadPlaceAtom)?.atTop ?? false;
  /** Whether the box grows down from its top edge: an anchored panel flipped below its seat,
   *  or a phone's thread standing at the window's top (thread-place.ts). */
  const boxFlippedAtom = Atom.make((get) => get(flipped.atom) || atTop(get));
  const pointerAt = createStateAtom<"out" | "in" | "corner">("out", { registry });
  const boxPointerAtom = pointerAt.atom;
  /** Whether the pointer rests over the box at all, wherever on it. */
  const boxPointedAtom = Atom.make((get) => get(pointerAt.atom) !== "out");
  const longDraft = createStateAtom(false, { registry });
  const longDraftAtom = longDraft.atom;

  // What the open list shows by the user's own choice, besides which view it is: the work
  // list turned to, whether Threads' search stands, and the sections and lines unfolded. A
  // thread's view shows its thread whatever the user chooses.
  const listShows = (get: AtomRead) => {
    const { workListTab, searching, unfolded, openItems } = get(panel.atom);
    if (panel.top(get)?.thread) return "";
    return [workListTab, searching, ...[...unfolded].sort(), "", ...(openItems ?? [])]
      .map(String)
      .join("\0");
  };
  // The open view as the user chose it, the words of its search included: what a height
  // the view holds was taken for.
  const fitOf = (get: AtomRead = read) => {
    const { opening, query } = get(panel.atom);
    return [opening, listShows(get), query].join("\0");
  };

  // The height the open view holds, a list's or a thread's, which it draws, for the view as
  // the user chose it when it was taken (`fitOf`), so a view the user changes fits what it
  // shows again; null where it fits what it holds, as each opening does at first. While the
  // user holds it (`writing`), by the caret in a rewrite or in a reply the view's growth
  // would move or by words selected in the thread, it
  // holds again once a motion ends at the height the view stands at then.
  const held = createStateAtom<Held | null>(null, { registry });
  const heldNow = (get: AtomRead = read) => {
    const at = get(held.atom);
    return at?.fit === fitOf(get) ? at : null;
  };
  const heldHeight = (get?: AtomRead) => heldNow(get)?.height ?? null;
  const hold = (height: number | null, writing = heldNow()?.writing ?? false) =>
    held.set(height === null && !writing ? null : { fit: fitOf(), height, writing });
  const holdThread = (height: number | null, writing = false) => {
    if (panel.top()?.thread && heldHeight() === null && height !== null)
      hold(height, writing);
  };
  /** The open thread's view holds the height it stands at, where nothing holds it yet,
   *  through the change a press on its head line makes (thread.js, `showNews`,
   *  `resolving`). */
  const holdThreadView = () => holdThread(heightOf(threadView()));
  /** The view of the user's own act fits what it holds again, as Expand asks. */
  const fitView = () => hold(null);
  /** The user's turn lets go of the height a press, or their caret, held. */
  const letGoHeight = () => held.set(null);
  // The thread a send from the page's box started, and the opening the send left, whose
  // thread's view comes in with its turn rather than fading in as it arrives in that
  // opening's place (`sendShows`).
  const sent = createStateAtom<{ thread: string; from: string } | null>(null, {
    registry,
  });
  /** A send from the page's box, made in the opening `from`, started the thread `thread`,
   *  which shows in the panel in that opening's place. */
  const sendShows = (thread: string, from: string) => sent.set({ thread, from });

  // What the box stands at, as a draw of the panel's state leaves it (`standBox`).
  const shapeOf = (get: AtomRead) => {
    const { opening, query } = get(panel.atom);
    return {
      folded: panel.row(get).folded,
      expanded: panel.expanded(get),
      opening,
      view: Boolean(panel.top(get)),
      list: listShows(get),
      query,
      held: heldHeight(get),
      atTop: atTop(get),
    };
  };
  type Shape = ReturnType<typeof shapeOf>;
  // How the box moves from `was` to `next`, or null where it stands as it stood: a list's
  // search narrowing what it shows moves nothing, since typing never tweens.
  function motionBetween(was: Shape, next: Shape): HeightKind | null {
    if (next.folded !== was.folded) return next.folded ? "fold" : "resize";
    if (next.folded) return null;
    if (next.opening !== was.opening || next.list !== was.list) return "resize";
    if (next.expanded !== was.expanded) return next.view ? "open-expand" : "expand";
    const grows = was.held !== null && next.held !== null && next.held !== was.held;
    return grows ? "resize" : null;
  }

  /** The box's motion and holds while the box stands at `nodes`: what runs around each
   *  draw of the document's root (`before`, `after`), and what takes it away. */
  function standBox({ host, card, opened, restBox, field, editorSeat }: PanelNodes) {
    const listening = new AbortController();
    const { signal } = listening;
    // A view that arrives fades in as the box moves to it.
    const fadeIn = (view: HTMLElement) =>
      playMotion(view, [{ opacity: 0 }, { opacity: 1 }], {
        duration: motionTime("--lf-motion-view-in", host),
        easing: "linear",
      });

    // What the box stood at as the last draw left it (`shapeOf`), and the motion a later
    // draw owes from there: its kind and the opening the box stood for, whose replacement
    // the motion waits on to stand (`playPending`), with the box as it stood.
    let shape = shapeOf(read);
    let pending: { kind: HeightKind; opening: string } | null = null;
    let captured: ReturnType<typeof readParts> | null = null;
    // The view the box is closing over (`readClosing`), which a motion that takes over
    // from the close part-way goes on closing over.
    let closing: ReturnType<typeof readClosing> = null;
    let boxAnimation: Animation | null = null;
    // The view's contents and the row's editors held at the wider of its widths while the
    // box widens, folds or closes over them, which run as long as the box's own motion
    // (`settleHeight`).
    const widthHolds: Animation[] = [];
    // The holds of the card's and row's heights and the row's padding.
    const innerMotions: Animation[] = [];
    // Whether the draw under way changes what the open list shows, after which the list
    // takes its room again once it stands at what it then fits (`refit`).
    let refits = false;
    // Whether it moves the box to the window's other end, which changes what the caret in
    // the thread holds still (`followCaret`).
    let turns = false;

    let roomFrame = 0;
    let coverStated: string | null = null;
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

    const readBox = (): { width: number; left: number } | null => {
      const { width, matrix } = elementBorderFrame(host);
      return width > 0 && matrix.a > 0 ? { width, left: matrix.e / matrix.a } : null;
    };

    const readParts = () => {
      const row = host.querySelector<HTMLElement>(".lf-fp-row");
      const text = field.querySelector("leaf-text");
      return {
        box: readBox(),
        row: (row && elementBorderFrame(row).height) || null,
        pad: (row && getComputedStyle(row).padding) || null,
        scroll: text?.scrollTop ?? 0,
        editors: elementBorderFrame(editorSeat),
        closed: null as ReturnType<typeof readClosing>,
      };
    };

    // The view standing drawn as the panel closes it: the shade it goes on in, copies of
    // the boxes the draw keeps, the nodes in them that it takes out, their size and room
    // from the box's edge, and how far the view is read.
    const readClosing = () => {
      const shown = shownView();
      if (!shown) return null;
      const { width, height } = elementBorderFrame(opened);
      const shade = document.createElement("div");
      shade.className = "lf-fp-closing";
      shade.inert = true;
      return {
        shade,
        view: opened.cloneNode() as HTMLElement,
        lines: [...opened.children].map(
          (line) => [line.cloneNode() as HTMLElement, [...line.childNodes]] as const,
        ),
        size: {
          flex: "none",
          width: `${width}px`,
          height: `${height}px`,
          marginBlock: `${elementBorderFrame(opened.parentElement!).height - height}px`,
        },
        scroll: shown.scrollTop,
      };
    };

    // `data-lf-expand-motion` lifts the field's own cap while the motion holds the card's
    // height. The motion's animations end together, so the first to end drops it, before
    // the card lets go: an uncapped field in a card at its natural height fits its whole
    // draft, and loses its scroll.
    const endExpandMotion = () => {
      delete host.dataset.lfExpandMotion;
    };

    const clearHeightMotion = () => {
      endExpandMotion();
      for (const anim of innerMotions.splice(0)) anim.cancel();
    };

    const clearBoxMotion = () => {
      clearHeightMotion();
      boxAnimation?.cancel();
      boxAnimation = null;
      for (const anim of widthHolds.splice(0)) anim.cancel();
    };

    // An input ends what holds the box's height, so the lines it adds show in the frame it
    // lands in. The box goes on moving to its width and place, carrying the field with it:
    // ending that motion would snap the field to its destination and jump it sideways under
    // the words being typed.
    const settleHeight = () => {
      pending = null;
      captured = null;
      clearHeightMotion();
      heightMotion.cancel();
    };

    const cancelMotion = () => {
      settleHeight();
      clearBoxMotion();
    };

    // Whether the view standing is of a thread the reading has moved to the page, which
    // goes once the page has drawn it (records/thread/destination.js, `handedOn`).
    const leaving = () => Boolean(panel.top()?.thread && drawnNow()?.at !== "primary");

    // When a command closed the panel synchronously (e.g. `putAwayThen` before Effect UI's
    // microtask commit removes `data-lf-open`), report the resting row box rather than the
    // outgoing open view so commands like Align measure the cleared page immediately.
    const closedRowRect = (goes = !panel.top()) => {
      if (!goes || !host.hasAttribute("data-lf-open")) return null;
      const { anchored, restsFolded, overFold } = panel.row();
      return anchored && restsFolded && !overFold
        ? new DOMRect()
        : (host.querySelector(".lf-fp-row")?.getBoundingClientRect() ?? null);
    };

    // The fixed rest box follows the destination of the CSS width and left rules.
    // The height transition supplies its destination in the card's own layout pixels.
    const restRect = (): DOMRect => {
      const closed = closedRowRect(!panel.top() || leaving());
      if (closed) return closed;
      const rect = card.getBoundingClientRect();
      const { left, width } = read(panelAnchoredAtom)
        ? rect
        : restBox.getBoundingClientRect();
      const target = heightMotion.targetHeight();
      if (target === null) return new DOMRect(left, rect.top, width, rect.height);
      const { height } = elementBorderFrame(card);
      const scaleY = height > 0 ? rect.height / height : 1;
      const h = target * scaleY;
      return new DOMRect(
        left,
        read(boxFlippedAtom) ? rect.top : rect.bottom - h,
        width,
        h,
      );
    };

    function playHeight(kind: HeightKind) {
      const from = captured;
      captured = null;
      // Cancel active host/inner WAAPIs first so `card` and `row` measure their natural
      // resting heights at the destination width.
      clearBoxMotion();
      const anchored = read(panelAnchoredAtom);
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
      const box = ({ width, left }: { width: number; left: number }) => ({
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
        const holdInner = (el: Element | null, frames: Keyframe[]) => {
          if (!el) return;
          const anim = tweenMotion(el, frames, { duration, easing }, (finished) => {
            const at = innerMotions.indexOf(finished);
            if (at < 0) return;
            innerMotions.splice(at, 1);
            endExpandMotion();
          });
          if (anim) innerMotions.push(anim);
        };
        const hold = (el: Element, frame: Keyframe, onEnd?: () => void) => {
          const anim = tweenMotion(el, [frame, frame], { duration, easing }, onEnd);
          if (anim) widthHolds.push(anim);
        };
        // A widening shell clips the view as it opens. Lay its contents out at their
        // destination width throughout, so a card keeps the height of its answers
        // in the open panel, even when mounted inside the folded icon. Where the
        // card's height plays no motion, it stands at `height: auto` throughout, so
        // the row's editors hold their destination width too, clipped by the field
        // from the box's start edge: a draft keeps the lines it stands in at either
        // end rather than wrapping a word to a line in the narrow box and growing
        // the box by them. The row's end-aligned controls, the icon among them, ride
        // its edge. A narrowing shell clips nothing, and holding its contents at the
        // narrower width would jump its end-aligned controls, such as Close, to
        // their destination at once.
        if (from?.box && to.box && to.box.width > from.box.width) {
          hold(opened, { width: `${to.box.width}px` });
          if (!playedHeight && to.editors.width > 0) {
            hold(editorSeat, { flex: "none", width: `${to.editors.width}px` });
            hold(field, { overflow: "clip" });
          }
        }
        // A box that folds or closes takes what it held with it, as its opening in
        // reverse: the field the icon stands without, and the nodes the draw took out of
        // the view, stand where they stood until the box has closed over them. Both are
        // inert, and the view's nodes keep no ids but those a drawing paints by.
        if (kind === "fold" && from?.editors.width) {
          const { width, height } = from.editors;
          host.dataset.lfExpandMotion = "fold";
          hold(editorSeat, {
            flex: "none",
            width: `${width}px`,
            height: `${height}px`,
            overflow: "clip",
            background: "var(--lf-fp-surface)",
          });
        }
        if (from?.closed) {
          const over = (closing = { ...from.closed });
          const { shade, view, lines, size, scroll } = over;
          if (!shade.isConnected) {
            for (const [line, held] of lines) line.append(...held);
            view.append(...lines.map(([line]) => line));
            for (const named of view.querySelectorAll("[id]:not(svg *)")) named.id = "";
            shade.append(view);
            card.prepend(shade);
          }
          hold(view, size, () => {
            if (closing !== over) return;
            shade.remove();
            closing = null;
          });
          setScroll(view.querySelector(".lf-fp-view")!, { top: scroll });
        }
        if (kind === "expand") {
          // Hold equal-height expand/collapse moves (e.g. wrapped draft matching `6lh`) at
          // resting card height while `[data-lf-expand-motion="row"]` lifts field bounds.
          if (!playedHeight && restCard > 0) {
            holdInner(card, [
              { height: `${restCard}px`, maxHeight: "none" },
              { height: `${restCard}px`, maxHeight: "none" },
            ]);
          }
          host.dataset.lfExpandMotion = "row";
        } else if (kind === "open-expand") {
          if (from?.row && to.row && Math.abs(to.row - from.row) >= 1) {
            holdInner(host.querySelector(".lf-fp-row"), [
              { height: `${from.row}px`, minHeight: "0px" },
              { height: `${to.row}px`, minHeight: "0px" },
            ]);
            host.dataset.lfExpandMotion = "open-row";
          } else {
            host.dataset.lfExpandMotion = "open";
          }
        }
        if (from?.pad && to.pad && from.pad !== to.pad) {
          holdInner(host.querySelector(".lf-fp-row"), [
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

    // The motion a draw owes plays as the draw commits, but for one from a view another
    // has replaced, which plays once the view arriving stands (`isViewOpen`) and has drawn
    // what it holds, in the frame that first shows it: a thread's card draws its messages
    // in draws its own mount starts after the one that puts the view up. The draws between
    // play none. The view fades in as the box moves to it, but for the one a send shows
    // (`sendShows`).
    let arrival = 0;
    function playPending() {
      const at = pending;
      if (!at) return;
      if (at.opening === panel.peek().opening || !panel.top()) {
        pending = null;
        playHeight(at.kind);
        return;
      }
      arrival ||= nextRender(() => {
        arrival = 0;
        const owed = pending;
        if (!owed || !panel.isViewOpen(read)) return;
        pending = null;
        playHeight(owed.kind);
        const arrived = owed.opening !== panel.peek().opening;
        const send = sent.peek();
        const sends =
          send?.from === owed.opening && send.thread === panel.top()?.thread;
        const view = arrived && !sends ? shownView() : null;
        if (view) fadeIn(view);
      });
    }

    // The fold mark rides the box's bottom-left corner on both the row and open views,
    // clear of an open view's head controls, the icon's count badge, and draft pictures
    // above the box (panel.js, header). It shows only while the pointer is within `CORNER`
    // of that corner, so the panel at rest, and under a pointer passing over the field or
    // the icon, carries no control the user did not reach for. Nearness is read again
    // when the box changes size under a still pointer (`follow`).
    const CORNER = { across: 64, up: 24 };
    let pointer: PointerEvent | null = null;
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
    const hearPointer = (event: PointerEvent) => {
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
      read(panelAnchoredAtom) &&
      !panel.row().folded &&
      getComputedStyle(host).alignSelf === "start";
    const unflip = whenChanges(flips, flipped.set, [host]);

    const follow = sizeObserver(() => {
      readPointer();
      announceReach();
    });

    host.addEventListener("input", settleHeight, { signal });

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
      return union([card.getBoundingClientRect(), restRect()]);
    });

    // The box as it stands before a draw moves it, which the motion plays from; a motion
    // still owed keeps the box it started from, and takes the newer kind.
    function capture(kind: HeightKind, opening: string) {
      heightMotion.capture();
      captured ??= readParts();
      captured.closed = shape.view
        ? null
        : (captured.closed ?? readClosing() ?? closing);
      pending = { kind, opening: pending?.opening ?? opening };
    }

    // The box's cover changed (`declareCover` above), which no scroll or resize tells
    // the readings of what the user sees (dom/geometry.js, `watchRoom`). Folding a row of
    // one line moves only the box's left edge and width, since the icon is as tall as
    // that row (floating-panel.css, `--lf-fp-folded`). The news names where the box comes
    // to rest as its motion starts, and comes again as the motion ends, since a reading
    // of where the box is drawn now, such as what a message under the closing panel
    // shows (host/read-tracking.js), changes then too.
    function announceReach() {
      const { left, top, right, bottom, height } = restRect();
      // A leaving view rests where it will, though it is drawn until it goes.
      const moving = heightMotion.active() || boxAnimation !== null || leaving();
      const cover =
        height > 0
          ? [left, top, right, bottom].map(atLayoutPrecision).join() +
            (moving ? "~" : "")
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

    // The hold that words the user is typing take (`followCaret`), at the height the view
    // stands at once no container motion is moving it: the caret can land in them as the
    // view opens.
    const holdWriting = () => {
      if (heldNow(read)?.writing && !pending && !heightMotion.active())
        holdThread(heightOf(threadView()), true);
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
    function pressAt(node: EventTarget | null) {
      const view = threadView();
      if (!panel.top()?.thread || !view || !(node instanceof Element)) return null;
      if (!renderedUnder(node, view)) return null;
      return {
        opening: panel.peek().opening,
        node,
        at: contentTop(node, view),
        height: heightOf(view),
        holds: holding(view),
        keep: holdPlaceOf(node),
      };
    }
    let pressed: ReturnType<typeof pressAt> = null;
    // The box judges the press as each draw of the document's root commits
    // (`after`): what a press changes draws in its own task, after its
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
        press.opening !== panel.peek().opening ||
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
    const readPress = (event: MouseEvent) => {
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
    const overPanel = (node: Element | null): boolean =>
      Boolean(node && nativeModalAdmits(node) && !nativeModalAdmits(host));
    const followCaret = (node: Element | null) => {
      if (!panel.top()?.thread || overPanel(node)) return;
      const view = threadView();
      const rewriting = inRewrite(node) && Boolean(view) && renderedUnder(node, view);
      // A panel that grows down has its top edge fixed, so the view's growth carries the
      // reply under it. With the user in the reply the view holds its height,
      // and the answer they wait for goes on below its fold, behind New reply. New reply
      // stands at that fold, so it keeps the hold too, and stays under the press that
      // takes the user on to the answer.
      const replying =
        read(boxFlippedAtom) &&
        Boolean(node && closestAcross(node, ".lf-fp-reply-outlet, .lf-new-reply"));
      // Someone with words selected in the thread is reading there, so what arrives goes
      // on below the fold, behind New reply, and leaves the words where they stand.
      const holds = rewriting || replying || selectsIn(view);
      if (holds === Boolean(heldNow(read)?.writing)) return;
      if (holds) {
        if (heldHeight() === null) hold(null, true);
        holdWriting();
      } else if (pressing()) afterPress(() => followCaret(focused(read)));
      else held.set(null);
    };
    const unhear = onLocationChange((node, cause) => {
      if (cause !== "drop") followCaret(node);
    });
    const unselect = registry.subscribe(selectionAtom, () =>
      followCaret(focused(read)),
    );

    // A list takes its room as soon as it stands at what it fits: in the paint that
    // first draws it, or the frame after the draw that changes what it shows settles
    // (`refit`), and never before what it
    // lists has arrived (`listed`), so a list opened before the page's state came stands
    // at its rows rather than at the line saying it loads. Taking it then leaves the
    // list's rendered height unchanged, and before news can arrive: Chromium suspends
    // the view's scroll anchoring for a layout in which the view's `height` changes, even
    // to the height it stands at, so the room written in the paint that adds a row above
    // the rows in sight would move every row in sight by the row's height.
    // The frame a refit takes its room in, which the box going cancels.
    let refitting = 0;
    let heldWidth = 0;
    function holdRoom() {
      const at = panel.top();
      if (!at || at.thread || heldHeight() !== null || refitting) return;
      const view =
        panel.isViewOpen(read) && listArrived(at.view, read) ? shownView() : null;
      if (!view) return;
      const { width, height } = elementBorderFrame(view);
      heldWidth = width;
      hold(viewHeight(view, height));
    }

    // A tab, filter or search the user presses changes what the list shows, which it
    // then fits, moving as one opening does (`motionBetween`), while words typed in search
    // land in one frame. The list takes its room again in the next frame, once it stands
    // at what it now fits.
    function refit() {
      if (refitting) return;
      refitting = nextRender(() => {
        refitting = 0;
        if (heightMotion.active()) {
          // Wait for the height transition to settle before locking the list's room so
          // `holdRoom` reads the resting height rather than a mid-tween frame.
          waitRoom = true;
          return;
        }
        waitRoom = false;
        holdRoom();
      });
    }

    // A viewport resize that changes the panel's width re-wraps a list's items, so release
    // the held height and re-lock it at the new width on the next frame. A height-only
    // resize (such as an on-screen keyboard, split-screen change, or browser bar) keeps the
    // hold; CSS `max-height` already clamps and expands `viewHeight`'s uncapped height.
    const onResize = () => {
      announceReach();
      if (panel.top(read)?.thread || heldHeight(read) === null || !heldWidth) return;
      const view = shownView();
      if (!view) return;
      const { width } = elementBorderFrame(view);
      if (!width || Math.abs(width - heldWidth) < 0.5) return;
      refit();
      held.set(null);
    };

    follow.observe(card);
    addEventListener("resize", onResize, { signal });

    // The box goes: what it held and what it heard go with it.
    function release() {
      listening.abort();
      unhear();
      unselect();
      unheed();
      uncover();
      unclip();
      unflip();
      length.disconnect();
      follow.disconnect();
      cancelMotion();
      if (roomFrame) cancelRender(roomFrame);
      roomFrame = 0;
      if (refitting) cancelRender(refitting);
      refitting = 0;
      if (arrival) cancelRender(arrival);
      arrival = 0;
      pressed = null;
      // What the box read of its nodes goes with them.
      Atom.batch(() => {
        pointerAt.set("out");
        flipped.set(false);
        longDraft.set(false);
        held.set(null);
      });
    }

    const draws = {
      // Before a draw writes: where the state about to draw moves the box, the box as it
      // stands, which the motion plays from (`motionBetween`).
      before() {
        const was = shape;
        shape = shapeOf(read);
        if (shape.opening === was.opening)
          refits ||= shape.list !== was.list || shape.query !== was.query;
        if (shape.atTop !== was.atTop) {
          // No motion of the box's height carries it to the window's other end.
          cancelMotion();
          fadeIn(card);
          turns = true;
          return;
        }
        const kind = motionBetween(was, shape);
        if (kind) capture(kind, was.opening);
      },
      // Once a draw has committed: the list takes its room, the box plays the motion it
      // owes, and the press in the view is judged. `fresh` says whether the draw drew a new
      // reading of the panel's state, which may flip an anchored box below its seat.
      after(fresh: boolean) {
        if (refits) {
          refits = false;
          refit();
        }
        holdRoom();
        if (fresh) flipped.set(flips());
        if (turns) {
          turns = false;
          followCaret(focused(read));
        }
        playPending();
        judgePress();
      },
      release,
    };
    // A menu row's press closes the panel in a draw already begun, so the box also looks
    // as the panel's state changes.
    const unheed = registry.subscribe(panel.atom, draws.before);
    return draws;
  }

  return {
    threadPlaceAtom,
    boxFlippedAtom,
    boxPointerAtom,
    boxPointedAtom,
    longDraftAtom,
    heldHeight,
    holdThreadView,
    fitView,
    letGoHeight,
    sendShows,
    standBox,
  };
});

export type PanelBoxService = Effect.Success<typeof makePanelBox>;

/** The document's scoped floating-panel box geometry, holds, and motion state. */
export class PanelBox extends Context.Service<PanelBox, PanelBoxService>()(
  "leaf/PanelBox",
) {
  static readonly layer = Layer.effect(PanelBox, makePanelBox);
}
