/* Box container transitions, the Leaf icon's gestures, cover registration, and view-height holds for
   the floating panel (`floating-panel.js`):

   - Container transitions (synchronized WAAPI `width`/`left` on the host,
     `createHeightTransition` on the card, and temporary flex stretch while
     expanding): smoothly animates panel fold/unfold, More room, view switches,
     list refits, and sends while leaving `height: auto` at rest so typing lands
     in one frame.
   - Leaf gestures (`gestureLeaf`): plays brief keyframe motions on the Leaf icon's mark when
     `transport/notifications.js` emits a moment.
   - Cover registration (`declareCover`, `announceReach`): tells `dom/geometry.js` what
     the panel covers now and at rest, and notifies room watchers on the next frame.
   - View-height holds (`holdThread`, `holdRoom`, `refit`, head/stage click and
     rewrite-focus holds): keeps controls under the pointer and holds standing lists'
     heights while news arrives. Each hold of a thread's view takes the height the
     view stood at before the change it guards, and `holdThread` writes it at once,
     before any frame shows that change; a press on the head line holds before the
     draw it causes, so a landing after that draw scrolls the view at the height it
     holds. `syncRoom` is the one writer of a view's height.

   The panel makes it as its box mounts and ends it as the box goes (floating-panel.js,
   `bind`): every listener, observer and declaration it makes goes with it (`release`). */
import { afterSettling } from "../base/rendering.js";
import { setScroll } from "../dom/arrivals.js";
import { elementBorderFrame } from "../dom/element-axes.js";
import { onCurrentLocation } from "../dom/focus.js";
import { announceRoom, declareCover, declareRestClip } from "../dom/geometry.js";
import { nativeModalAdmits } from "../dom/layer-stack.js";
import { createHeightTransition, playMotion, tweenMotion } from "../dom/motion.js";
import { cancelRender, nextRender, sizeObserver } from "../lib/frame-pass.js";
import { atLayoutPrecision, layoutPx } from "../lib/keeps.js";
import { motionEasing, motionTime } from "../lib/motion-timing.js";
import { closestAcross, renderedUnder } from "../lib/shadow-tree.js";
import { holdPlaceOf } from "../readings/user-place.js";
import type { Moment } from "../transport/notifications.js";
import type { Opening, PanelRoute } from "./panel-routes.js";

// The Leaf icon answers the moments transport/notifications.js passes on (`gesture`) with a
// motion each, once per moment, its length on the panel's sheet (`--lf-motion-leaf-nod`
// and its siblings, named for each motion). A new one takes over from one still playing,
// which stops where it is rather than carrying on once the new one ends. Each turns,
// lifts or scales the mark about its centre and comes back to rest, every stretch with
// its own easing, so it plays over the pose the tone holds
// (floating-panel.css, `data-lf-tone="away"`). The nod answers the user's own key, so a
// press shows it landed although the field's words, quiet and already standing on a
// repeat, may not; the user picked it over the words brightening and the panel tinting,
// and picked each other moment's motion too, leaving the Leaf icon still while the agent
// works. The Leaf icon's personality is still evolving
// (browser/AGENTS.md, "Motion is brief and keeps the user oriented"). Each motion moves
// the whole mark, since the panel draws it as the layer's icon.svg masking a filled
// square (chrome.css), which leaves it no parts to move. Parts, such as a blade flexing
// on its stem, need icon.svg drawn as named shapes, where today it is one path, and the
// panel drawing the mark from them, as the tab already reads icon.svg's `lf-tone`
// element (page-status.js). A package's replacement mark without those shapes would move
// whole.
const MOTIONS = {
  nod: [
    { transform: "none", easing: "ease-out" },
    { transform: "rotate(-12deg) scale(1.15)", offset: 0.35, easing: "ease-out" },
    { transform: "rotate(6deg)", offset: 0.7, easing: "ease-out" },
    { transform: "none" },
  ],
  // The nod's "no".
  shake: [
    { transform: "none", easing: "ease-in-out" },
    {
      transform: "translateX(-3px) rotate(-5deg)",
      offset: 0.14,
      easing: "ease-in-out",
    },
    {
      transform: "translateX(3px) rotate(5deg)",
      offset: 0.36,
      easing: "ease-in-out",
    },
    {
      transform: "translateX(-2px) rotate(-3deg)",
      offset: 0.58,
      easing: "ease-in-out",
    },
    { transform: "translateX(1px) rotate(1deg)", offset: 0.8, easing: "ease-in-out" },
    { transform: "none" },
  ],
  perk: [
    { transform: "none", easing: "ease-out" },
    { transform: "translateY(-3px) scale(1.14)", offset: 0.4, easing: "ease-out" },
    { transform: "translateY(0.5px) scale(0.98)", offset: 0.75, easing: "ease-out" },
    { transform: "none" },
  ],
  // A leaf in a breeze: two swings, each smaller.
  sway: [
    { transform: "none", easing: "ease-in-out" },
    { transform: "rotate(10deg)", offset: 0.22, easing: "ease-in-out" },
    { transform: "rotate(-6deg)", offset: 0.55, easing: "ease-in-out" },
    { transform: "rotate(2.5deg)", offset: 0.82, easing: "ease-in-out" },
    { transform: "none" },
  ],
  twirl: [
    { transform: "rotate(0deg)", easing: "ease-in" },
    { transform: "rotate(180deg) scale(1.15)", offset: 0.5, easing: "ease-out" },
    { transform: "rotate(360deg)" },
  ],
  beckon: [
    { transform: "none", easing: "ease-in-out" },
    {
      transform: "rotate(14deg) translateX(1px)",
      offset: 0.2,
      easing: "ease-in-out",
    },
    { transform: "none", offset: 0.45, easing: "ease-in-out" },
    {
      transform: "rotate(14deg) translateX(1px)",
      offset: 0.7,
      easing: "ease-in-out",
    },
    { transform: "none" },
  ],
} satisfies Record<string, Keyframe[]>;

const GESTURES: Record<Moment, keyof typeof MOTIONS> = {
  notice: "nod",
  walk: "nod",
  error: "shake",
  pickup: "perk",
  version: "sway",
  reply: "sway",
  "new-on-me": "beckon",
  "on-me-empty": "twirl",
};

// The height a view stands at, which a hold writes back as its `height`: in the view's
// own layout pixels, fraction included (dom/element-axes.js, `elementBorderFrame`). The
// view stands on its foot, so a height off by any amount carries all it holds by that
// much as the hold takes: `offsetHeight`'s whole pixel by up to half of one, a device
// pixel on a screen of two to the CSS pixel, and a bounding rect's height by the page's
// `zoom`.
export const heightOf = (view: Element | null): number | null =>
  view instanceof HTMLElement ? elementBorderFrame(view).height : null;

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

const inRewrite = (node: Node | null): boolean =>
  Boolean(node && closestAcross(node, ".lf-msg:has(> .lf-msg-body > .lf-msg-editor)"));

export interface BoxMotionControllerOptions {
  restBox: HTMLElement;
  host: HTMLElement;
  card: HTMLElement;
  head: HTMLElement;
  getTop: () => PanelRoute | undefined;
  getOpening: () => Opening;
  listed: (top: PanelRoute) => boolean;
  openView: () => HTMLElement | null;
  shownView: () => HTMLElement | null;
  readCorner: () => void;
  onRoomHeld: () => void;
  isAnchored: () => boolean;
  isFlipped: () => boolean;
  isFolded: () => boolean;
  getLeaf: () => HTMLElement | null;
}

export function createBoxMotionController({
  restBox,
  host,
  card,
  head,
  getTop,
  getOpening,
  listed,
  openView,
  shownView,
  readCorner,
  onRoomHeld,
  isAnchored,
  isFlipped,
  isFolded,
  getLeaf,
}: BoxMotionControllerOptions) {
  const fadeMs = () => motionTime("--lf-motion-view-in", host);

  let gesturing: Animation | null = null;
  const gestureLeaf = (moment: Moment) => {
    const motion = GESTURES[moment];
    const leaf = getLeaf()?.querySelector("svg") ?? null;
    if (!leaf) return;
    gesturing?.cancel();
    gesturing = playMotion(leaf, MOTIONS[motion], {
      duration: motionTime(`--lf-motion-leaf-${motion}`, host),
      easing: "linear",
    });
  };

  // The open thread's view's height as last drawn, which the caret entering a rewrite
  // holds.
  let stood: number | null = null;
  type HeightKind = "fold" | "expand" | "open-expand" | "resize" | "send";
  // Pending height/box transition kind: set when a gesture initiates a panel size change
  // (fold, More room, view expand, view switch, list refit, or send) and played once the DOM commits.
  let pendingHeight: HeightKind | null = null;
  let capturedBox: { width: number; left: number } | null = null;
  let capturedRow: number | null = null;
  let boxMotion: Animation | null = null;
  const innerMotions: Animation[] = [];
  let sending = false;
  // A send's wait for its rendering to settle, which a newer send or the box going
  // withdraws.
  let unsettle: (() => void) | null = null;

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
    const frame = elementBorderFrame(host);
    if (!frame || frame.width <= 0 || frame.matrix.a <= 0) return null;
    const width = frame.width;
    const left = frame.matrix.e / frame.matrix.a;
    return Number.isFinite(width) && Number.isFinite(left) ? { width, left } : null;
  };

  let capturedRowPad: string | null = null;
  let capturedScroll: number | null = null;
  const readRowHeight = (): number | null => {
    const row = host.querySelector(".lf-fp-row");
    if (!(row instanceof HTMLElement)) return null;
    const h = elementBorderFrame(row).height;
    return h > 0 ? h : null;
  };
  const readRowPad = (): string | null => {
    const row = host.querySelector(".lf-fp-row");
    return row instanceof HTMLElement ? getComputedStyle(row).padding || null : null;
  };
  const readFieldScroll = (): number | null => {
    const field = host.querySelector(".lf-fp-field leaf-text");
    return field instanceof HTMLElement ? field.scrollTop : null;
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
    boxMotion?.cancel();
    boxMotion = null;
    for (const anim of innerMotions.splice(0)) anim.cancel();
  };

  const cancelMotion = () => {
    pendingHeight = null;
    capturedBox = null;
    capturedRow = null;
    capturedRowPad = null;
    capturedScroll = null;
    clearBoxMotion();
    heightMotion.cancel();
  };

  // When a command closed the panel synchronously (e.g. `putAwayThen` before Effect UI's
  // microtask commit removes `data-lf-open`), report the resting row box rather than the
  // outgoing open view so commands like Align measure the cleared page immediately.
  const closedRowRect = () =>
    !getTop() && host.hasAttribute("data-lf-open")
      ? isAnchored() && isFolded()
        ? new DOMRect()
        : (host.querySelector(".lf-fp-row")?.getBoundingClientRect() ?? null)
      : null;

  // The fixed rest box follows the destination of the CSS width and left rules.
  // The height transition supplies its destination in the card's own layout pixels.
  const restRect = (): DOMRect => {
    const closed = closedRowRect();
    if (closed) return closed;
    const rect = card.getBoundingClientRect();
    const { left, width } = isAnchored() ? rect : restBox.getBoundingClientRect();
    const target = heightMotion.targetHeight();
    if (target === null) return new DOMRect(left, rect.top, width, rect.height);
    const { height } = elementBorderFrame(card);
    const scaleY = height > 0 ? rect.height / height : 1;
    const h = target * scaleY;
    return new DOMRect(left, isFlipped() ? rect.top : rect.bottom - h, width, h);
  };

  function playHeight(kind: HeightKind) {
    const fromBox = capturedBox;
    const fromRow = capturedRow;
    const fromRowPad = capturedRowPad;
    const fromScroll = capturedScroll;
    capturedBox = null;
    capturedRow = null;
    capturedRowPad = null;
    capturedScroll = null;
    // Cancel active host/inner WAAPIs first so `card` and `row` measure their natural
    // resting heights at the destination width.
    clearBoxMotion();
    const anchored = isAnchored();
    if (anchored && kind === "fold") {
      heightMotion.cancel();
      announceReach();
      return false;
    }
    const toBox = readBox();
    const durationToken =
      kind === "fold" ? "--lf-motion-panel-fold" : "--lf-motion-box-resize";
    const easingToken =
      kind === "fold" ? "--lf-motion-panel-fold-ease" : "--lf-motion-ease";
    const playedHeight = heightMotion.play({ durationToken, easingToken });
    const restCard =
      !playedHeight && kind === "expand" ? elementBorderFrame(card).height : 0;
    const toRow = readRowHeight();
    const widthChanged = Boolean(
      fromBox &&
      toBox &&
      (Math.abs(toBox.width - fromBox.width) >= 0.5 ||
        (!anchored && Math.abs(toBox.left - fromBox.left) >= 0.5)),
    );
    // A panel seated in an `<lf-leaf-icon>` takes its edges from the seat at each width
    // (floating-panel.css, `justify-self`), so its width alone moves.
    const box = ({ width, left }: { width: number; left: number }) => ({
      width: `${width}px`,
      ...(anchored ? {} : { left: `${left}px` }),
    });
    const duration = motionTime(durationToken, host);
    const easing = motionEasing(easingToken, host);
    if (widthChanged && fromBox && toBox) {
      const anim = tweenMotion(
        host,
        [box(fromBox), box(toBox)],
        { duration, easing },
        (finished) => {
          if (boxMotion === finished) {
            boxMotion = null;
            endExpandMotion();
            announceReach();
          }
        },
      );
      if (anim) boxMotion = anim;
    }
    const animateInner = playedHeight || boxMotion !== null;
    if (animateInner) {
      const hold = (el: Element | null, frames: Keyframe[]) => {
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
      if (fromBox && toBox && toBox.width > fromBox.width) {
        const width = `${toBox.width}px`;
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
        if (fromRow !== null && toRow !== null && Math.abs(toRow - fromRow) >= 1) {
          hold(host.querySelector(".lf-fp-row"), [
            { height: `${fromRow}px`, minHeight: "0px" },
            { height: `${toRow}px`, minHeight: "0px" },
          ]);
          host.dataset.lfExpandMotion = "open-row";
        } else {
          host.dataset.lfExpandMotion = "open";
        }
      }
      const toRowPad = readRowPad();
      if (fromRowPad && toRowPad && fromRowPad !== toRowPad) {
        hold(host.querySelector(".lf-fp-row"), [
          { padding: fromRowPad },
          { padding: toRowPad },
        ]);
      }
      if (
        (kind === "expand" || kind === "open-expand") &&
        fromScroll &&
        fromScroll > 0
      ) {
        const ft = host.querySelector(".lf-fp-field leaf-text");
        if (ft instanceof HTMLElement) setScroll(ft, { top: fromScroll });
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

  // Leaf's reader draws into the open thread's view on its own schedule; keep the
  // resting height and cover reach current without resizing an ancestor inside the
  // ResizeObserver delivery.
  const fit = sizeObserver(() => {
    if (!heightMotion.active()) stood = heightOf(openView());
    announceReach();
  });
  const follow = sizeObserver(() => {
    readCorner();
    announceReach();
  });

  // Typing in any text field cancels an in-flight container transition so edits always land
  // in one frame with no lag.
  host.addEventListener("input", cancelMotion);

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
    if (!heightMotion.active() && !boxMotion) return null;
    const rect = card.getBoundingClientRect();
    const { left, top, right, bottom } = restRect();
    return {
      left: Math.min(rect.left, left),
      top: Math.min(rect.top, top),
      right: Math.max(rect.right, right),
      bottom: Math.max(rect.bottom, bottom),
    };
  });

  function captureBoxState() {
    heightMotion.capture();
    if (capturedBox === null) capturedBox = readBox();
    if (capturedRow === null) capturedRow = readRowHeight();
    if (capturedRowPad === null) capturedRowPad = readRowPad();
    if (capturedScroll === null) capturedScroll = readFieldScroll();
  }

  // Capture pre-send height so the card smoothly resizes once a bare page comment opens
  // its thread view and the field clears.
  function streamSend() {
    captureBoxState();
    pendingHeight = "send";
    sending = true;
    unsettle?.();
    unsettle = afterSettling(() => {
      unsettle = null;
      sending = false;
      if (pendingHeight === "send") playPendingHeight({ includeSend: true });
    });
  }

  function captureHeight(
    kind: "fold" | "expand" | "open-expand" | "resize" = "resize",
  ) {
    captureBoxState();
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
    const moving = heightMotion.active() || boxMotion !== null;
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

  function extendViewMotion() {
    captureHeight("resize");
  }

  // A view is as tall as what it holds, up to the panel card's cap (floating-panel.css,
  // `--lf-fp-view-height`); what does not fit scrolls inside it. A thread's view follows
  // its messages and every other fits what it shows (`VIEWS`); either way its top edge
  // moves, carrying its head line, while a list's tabs at its foot stay put. What a list
  // first holds is what it shows, and a message Leaf's reader has yet to draw into it is
  // not yet held. A thread's reader holds back any news that would move what is read
  // (records/thread/held-news.js) until the user asks for it. A reply the user sends
  // grows the view to show it, and news they open from the head line shows inside the
  // view the press holds (below).
  //
  // The agent's answer to the user's own last turn is the one news the thread's card
  // shows in the view at once (records/thread/held-news.js, `holds`): the user is waiting
  // for it. The view grows to hold
  // it, work under way included, up to its cap: the field stays put and the view's top
  // edge rises, carrying its head line and the user's own turn up with it. Past its cap
  // the thread follows the answer into sight or says New reply at the view's foot, the
  // view being the box that scrolls it (records/thread/card.js, `CardWork`). The
  // user chose this growth, the one case where news may carry what a view shows without
  // a gesture (`browser/AGENTS.md`, "The page holds still under the user's aim"), over
  // the view holding its height while the user waits, which leaves a short thread's
  // answer behind New reply in a view one message tall. Rejected too: holding the answer
  // behind the reader's "1 new reply", which leaves the reply the user waits for unseen.
  // The growth carries Resolve and a message's pencil from under a pointer resting on
  // one, which the user called secondary and let move (`browser/AGENTS.md`); a hold
  // built for that pointer, which keeps the answer behind the notice while it rests on a
  // control, also holds replies that would move nothing and misses a pointer on Copy.
  // Other news in an open thread is still held. A thread's view declares that it stands
  // on its foot (`data-lf-rises`), which the shift watch credits for exactly this growth
  // (tests/shift_watch.js, `appendGrowth`).
  //
  // A thread's view stands on its foot, so what grows in it carries its name, and all
  // the view holds, up the window. That is the growth news and the user's own turns make
  // (records/thread/held-news.js, `holds`), but a press keeps what it pressed under the
  // pointer. So where
  // what a press in the view grows would carry the pressed control away, as a quote's
  // label opening it, Show on a fold that opens below it, or a rewrite's pencil would,
  // the view holds the height it stood at as the press came (`judgePress`, before the
  // frame shows the growth) until the user's next turn, and what the press grew goes on
  // inside the view, revealed by scrolling. A press whose growth leaves it in place, as
  // Show on progress, which opens above it, holds nothing, so the view grows to show
  // what opened; nor does a press that grows nothing, so an answer the user waits for
  // still grows the view. A press on the head line, which every growth carries, holds
  // the view whatever it grows (below). The caret in a rewrite, which a key can open
  // from the field, holds the view while it stays there, so typing carries none of the
  // rewrite's own presses, the rewrite's lower lines revealed by scrolling
  // (records/thread/reply-landing.js, `revealEditor`). A card grows down from the same
  // press, so there the press stays put by itself. Rejected: a hold for each control
  // that grows the view, which missed each one added after it, as the folds did; and
  // every press in the view holding it, which kept an awaited answer from growing it
  // after a click on the words.
  // The single writer of `.lf-fp-view`'s `style.height` for the current opening's held
  // `room`: applies held heights and clears them after `refit()`, `ToggledExpand`, or
  // send, without fighting Effect UI's prop diffing.
  const syncedRooms = new WeakMap<HTMLElement, number | null>();
  function syncRoom(view: HTMLElement | null = shownView()) {
    if (!view) return;
    const room = getOpening().room;
    if (syncedRooms.get(view) === room) return;
    syncedRooms.set(view, room);
    const next = room !== null ? layoutPx(room) : "";
    if (view.style.height !== next) view.style.height = next;
  }

  const holdThread = (height: number | null): boolean => {
    const opening = getOpening();
    if (!getTop()?.thread || opening.room !== null || height === null) return false;
    opening.room = height;
    syncRoom(openView());
    return true;
  };

  // The hold a reply the user is in takes (`onCurrentLocation` below), at the height the
  // view stands at once no container motion is moving it: the caret can land in the
  // reply as the view opens.
  const holdWriting = () => {
    if (getOpening().writing && !pendingHeight && !heightMotion.active())
      holdThread(heightOf(openView()));
  };

  // The view's head line stands on the edge its growth carries, so a press on any of
  // its controls holds the view's height as it comes, and what the press opens goes on
  // inside the view, brought into sight as the press takes the user there: Next unread
  // to a reply a summary held, and the held news's notice to the first message it
  // showed (`landing`); news that changed messages in place shows in place. The
  // presses beside it stay under the pointer.
  // A press on the name holds nothing, as words in the view don't, and Expand lets the
  // view refit its height at the new width, moving the panel as the header says. A
  // press that leaves the thread, as Back does, holds the view it leaves, which goes
  // before any frame shows it.
  // Rejected: the news growing the view, which carried Resolve and Close up from beside
  // the notice.
  function headPress(target: EventTarget | null) {
    const press = target instanceof Element ? target.closest("button") : null;
    const route = getTop();
    if (!press || route?.view !== "thread" || press.matches(".lf-fp-head-expand"))
      return;
    holdThread(heightOf(openView()));
  }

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
    const top = getTop();
    const view = openView();
    if (!top?.thread || !view || !(node instanceof Element)) return null;
    if (!renderedUnder(node, view)) return null;
    return {
      opening: getOpening(),
      node,
      at: contentTop(node, view),
      height: heightOf(view),
      holds: holding(view),
      keep: holdPlaceOf(node),
    };
  }
  let pressed: ReturnType<typeof pressAt> = null;
  // The panel judges the press as each draw of the document's root commits
  // (panel-host.js, `PanelFlush`): what a press changes draws in its own task, after its
  // handlers, so the first draw after it is the press's. A press whose task draws
  // nothing goes in the task after it, as a press's record does (dom/press.js), so a
  // later draw, as news arriving, judges it only where that draw's task was already
  // queued behind the press's.
  function judgePress() {
    const press = pressed;
    pressed = null;
    const view = openView();
    if (!press || press.opening !== getOpening() || !view || !press.node.isConnected)
      return;
    if (Math.abs(holding(view) - press.holds) < 0.5) return;
    const above = contentTop(press.node, view) - press.at;
    if (Math.abs(above) < 0.5) {
      holdThread(press.height);
      return;
    }
    press.keep();
  }
  // A click on the head line or in the view, a key's included, is read where it stood
  // before the views' own handlers draw what it changes, which they do in its task
  // (`headPress`, `pressAt`): on the document as the click comes down to the panel,
  // ahead of the listener of the root drawing the panel by where the document stands,
  // whatever order the listeners were added in.
  const readPress = (event: MouseEvent) => {
    const target = event.target;
    if (!(target instanceof Node) || !host.contains(target)) return;
    if (head.contains(target)) {
      headPress(target);
      return;
    }
    const press = pressAt(target);
    pressed = press;
    if (press)
      setTimeout(() => {
        if (pressed === press) pressed = null;
      });
  };
  document.addEventListener("click", readPress, { capture: true });

  // A modal over the panel, such as the image viewer opened from a rewrite's attachment,
  // is a layer the user steps into from the panel, which hands them back as it closes:
  // standing in it leaves them rewriting, so the view keeps the height it holds for the
  // rewrite behind the modal and on the way back.
  const overPanel = (node: Element | null): boolean =>
    Boolean(node && nativeModalAdmits(node) && !nativeModalAdmits(host));
  const unhear = onCurrentLocation((node, cause) => {
    const top = getTop();
    if (!top?.thread || cause === "drop" || overPanel(node)) return;
    const view = openView();
    const rewriting = inRewrite(node) && Boolean(view) && renderedUnder(node, view);
    // A panel opening down from its seat has its top edge fixed, so the view's growth
    // carries the reply under it. With the user in the reply the view holds its height,
    // and the answer they wait for goes on below its fold, behind New reply. New reply
    // stands at that fold, so it keeps the hold too, and stays under the press that
    // takes the user on to the answer.
    const replying =
      isFlipped() &&
      Boolean(node && closestAcross(node, ".lf-fp-reply-outlet, .lf-new-reply"));
    const writing = rewriting || replying;
    const opening = getOpening();
    if (writing === opening.writing) return;
    if (rewriting) {
      opening.writing = holdThread(stood);
    } else if (writing) {
      opening.writing = opening.room === null;
      holdWriting();
    } else {
      opening.writing = false;
      opening.room = null;
      syncRoom(view);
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
  function holdRoom({ fit = true } = {}): boolean {
    const top = getTop();
    const opening = getOpening();
    if (!top || top.thread || opening.room !== null || refitting) return false;
    if (!opening.drawn || !listed(top)) return false;
    const view = shownView();
    if (!view) return false;
    const height = heightOf(view);
    if (height === null) return false;
    opening.room = height;
    syncRoom(view);
    if (fit) onRoomHeld();
    return true;
  }

  // A tab, filter or search the user presses changes what the list shows, which it
  // then fits, moving as one opening does; each such press repaints. Typing in search
  // (`instant: true`) lands in one frame with no height tween. The list takes its room
  // again in the next frame, once it stands at what it now fits.
  function refit({ instant = false } = {}) {
    getOpening().room = null;
    if (instant) {
      cancelMotion();
    } else {
      extendViewMotion();
    }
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

  function observeThreadView(view: Element, outlet: Element | null): () => void {
    fit.observe(view);
    if (outlet) fit.observe(outlet);
    return () => {
      fit.unobserve(view);
      if (outlet) fit.unobserve(outlet);
    };
  }

  follow.observe(card);
  addEventListener("resize", announceReach);

  // The box goes: what it held and what it heard go with it.
  function release() {
    host.removeEventListener("input", cancelMotion);
    document.removeEventListener("click", readPress, { capture: true });
    window.removeEventListener("resize", announceReach);
    unhear();
    uncover();
    unclip();
    follow.disconnect();
    fit.disconnect();
    cancelMotion();
    gesturing?.cancel();
    if (roomFrame) cancelRender(roomFrame);
    roomFrame = 0;
    if (refitting) cancelRender(refitting);
    refitting = 0;
    unsettle?.();
    unsettle = null;
    pressed = null;
  }

  return {
    fadeMs,
    gestureLeaf,
    streamSend,
    isSending: () => sending,
    captureHeight,
    playPendingHeight,
    extendViewMotion,
    syncRoom,
    holdThread,
    holdRoom,
    refit,
    observeThreadView,
    judgePress,
    release,
  };
}
