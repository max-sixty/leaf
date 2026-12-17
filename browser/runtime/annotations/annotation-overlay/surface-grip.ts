/* The grip a floating comment surface is carried by, a band along its edge: the comment
   box (composing/floating-response.js) and the thread card (margin-card.js).
   annotation-chrome.css draws the band and bounds where it takes a press.

   While the pointer is down the surface stays under it by a CSS `translate`, held
   inside the boundary its placement would stand it in now (`bounds`), down to the room
   across the columns it is carried to (comment-placement.js, `commentBoundary`). Its owner places
   it afresh only once the carry ends (`data-lf-carried`); the browser's anchoring still
   carries it through a scroll, so each frame of the carry measures the translate
   against where it stands then, and the surface stays under the pointer. On release
   the owner is told (`dropped`), with the surface's moved box where it moved, which it
   hands to its placement as a frame to adopt (comment-placement.js, `adopt`), the same
   handoff a sent comment's box makes to its card, so from then on the surface stands
   where the user put it relative to what it is about, and scrolling carries it there.
   The carry stays in place until the owner commits that placement and calls `placed`;
   clearing it before the asynchronous solve returns briefly restores the old box and
   loses the grip's hover. The move lasts as long as that placement holds its side:
   a resize, another thread, or closing the surface chooses afresh.

   A press on the grip takes no focus, so the comment being written keeps its caret. The
   move is presentation, not a decision, so nothing reaches the log. */
import { el } from "../../lib/elements.js";
import { translateAxes } from "../../dom/element-axes.js";
import { clamp } from "../../lib/rect.js";
import { cancelAnimation, nextAnimation } from "../../lib/frame-pass.js";
import { layoutPx } from "../../lib/keeps.js";
import type { Box } from "../../base/box.js";

// Below this travel a press is not a move, and the surface goes back to where its
// placement stands it.
const SLOP = 3;

type Carry = {
  pointerId: number;
  start: { x: number; y: number };
  travel: { x: number; y: number };
  box: DOMRect;
  moved: boolean;
  frame: number;
};

/** What a grip says, which no view drew a button for. */
export const DRAG_TITLE = "Drag to move";

export function surfaceGrip({
  surface,
  grip: providedGrip,
  bounds,
  dropped,
}: {
  surface: HTMLElement;
  grip?: HTMLElement;
  bounds: () => Box & { across: (span: { left: number; right: number }) => Box };
  dropped: (box: DOMRect | null) => void;
}) {
  const grip = providedGrip ?? el("div", "lf-ui lf-surface-grip");
  if (!providedGrip) grip.title = DRAG_TITLE;
  const listeners = new AbortController();
  const { signal } = listeners;
  let held: Carry | null = null;
  let offset = { x: 0, y: 0 };
  const placed = () => {
    if (held) return;
    surface.style.removeProperty("translate");
    surface.removeAttribute("data-lf-carried");
    offset = { x: 0, y: 0 };
  };
  // Stands the surface at its grabbed box plus the pointer's travel, inside the
  // boundary as far as it fits, from wherever its placement has it now.
  function follow(carry: Carry) {
    const { box, travel } = carry;
    const boundary = bounds();
    carry.moved ||= Math.hypot(travel.x, travel.y) >= SLOP;
    const now = surface.getBoundingClientRect();
    const within = (
      room: Box,
      at: number,
      start: "left" | "top",
      end: "right" | "bottom",
      length: number,
    ) => clamp(at, room[start], Math.max(room[start], room[end] - length));
    const x = within(boundary, box.left + travel.x, "left", "right", now.width);
    // Down, it is held in the room across the columns it now stands in.
    const room = boundary.across({ left: x, right: x + now.width });
    const spot = {
      x,
      y: within(room, box.top + travel.y, "top", "bottom", now.height),
    };
    // The translate moves the whole surface along the axes of the box it stands in,
    // which a transform there or further out turns or scales (dom/element-axes.js,
    // `translateAxes`), so the step from where it stands to the spot, carried back along
    // those axes, is what the translate adds.
    const { x: across, y: down } = translateAxes(surface);
    const step = new window.DOMMatrix([across.x, across.y, down.x, down.y, 0, 0])
      .inverse()
      .transformPoint({ x: spot.x - now.left, y: spot.y - now.top });
    offset = { x: offset.x + step.x, y: offset.y + step.y };
    const xShift = layoutPx(offset.x);
    const yShift = layoutPx(offset.y);
    const translate = xShift === "0px" && yShift === "0px" ? "" : `${xShift} ${yShift}`;
    if (surface.style.translate !== translate) surface.style.translate = translate;
  }
  // Each frame of the carry, since anchoring moves the surface with no event to say so.
  const frame = (carry: Carry) => {
    follow(carry);
    carry.frame = nextAnimation(() => frame(carry));
  };
  grip.addEventListener(
    "pointerdown",
    (event: PointerEvent) => {
      if (held || !event.isPrimary || event.button !== 0) return;
      event.preventDefault();
      grip.setPointerCapture(event.pointerId);
      held = {
        pointerId: event.pointerId,
        start: { x: event.clientX, y: event.clientY },
        travel: { x: 0, y: 0 },
        box: surface.getBoundingClientRect(),
        moved: false,
        frame: 0,
      };
      surface.toggleAttribute("data-lf-carried", true);
      const carry = held;
      carry.frame = nextAnimation(() => frame(carry));
    },
    { signal },
  );
  grip.addEventListener(
    "pointermove",
    (event: PointerEvent) => {
      if (held?.pointerId !== event.pointerId) return;
      held.travel = {
        x: event.clientX - held.start.x,
        y: event.clientY - held.start.y,
      };
    },
    { signal },
  );
  // Pressing the grip is not an outside press on the page's open anchored comment box.
  grip.addEventListener("mousedown", (event: MouseEvent) => event.stopPropagation(), {
    signal,
  });
  const finish = (event: PointerEvent) => {
    if (held?.pointerId !== event.pointerId) return;
    // The pointer's last travel may not have had its frame yet.
    follow(held);
    const { moved } = held;
    cancelAnimation(held.frame);
    held = null;
    const box = surface.getBoundingClientRect();
    if (!moved || event.type !== "pointerup") placed();
    dropped(moved && event.type === "pointerup" ? box : null);
  };
  grip.addEventListener("pointerup", finish, { signal });
  grip.addEventListener("pointercancel", finish, { signal });
  grip.addEventListener("lostpointercapture", finish, { signal });
  const stop = () => {
    listeners.abort();
    if (held) {
      cancelAnimation(held.frame);
      held = null;
    }
    placed();
  };
  return { grip, placed, stop };
}
