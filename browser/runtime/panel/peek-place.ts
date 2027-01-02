/* Keeps the folded panel's peek clear of the page's words while a page's `<lf-icon>`
   seats the icon (`floating-panel.css`, `.lf-fp-peek`).

   CSS stands the peek over or under the seat. An author sets the seat among their own
   words, so that place may hide some. Then the peek stands at the nearest clear place on
   that line or on the seat's own, as `--lf-fp-peek-shift` from where CSS has it. It
   keeps a place that stays clear, and where nothing is clear it stands where CSS has it.
   The page is read when the peek is drawn or changes size, when layout moves the page,
   and when a scroll ends. */
import { Component, Effect, Mount } from "/vendor/effect-ui.js";
import { Margin } from "../annotations/overlay.js";
import type { Box } from "../base/box.js";
import { documentRuntime } from "../base/effect-runtime.js";
import { watchScrollEnds } from "../dom/arrivals.js";
import { registered } from "../lib/effect-helpers.js";
import { sizeObserver } from "../lib/frame-pass.js";
import { hasArea, shifted } from "../lib/rect.js";
import { pageLaidOut } from "../readings/target-paint-geometry.js";
import { overlaps } from "../shared/rect.js";
import { drawnPanelIcon } from "./panel-nodes.js";

const SHIFT = "--lf-fp-peek-shift";
const SEATED = '.lf-floating-panel[data-lf-anchored][data-lf-rest="mark"] .lf-fp-peek';
// The room the peek keeps from the words beside it, and from the window's sides.
const GAP = 8;
const EDGE = 16;

/** The clear place nearest `seat` for a box of `home`'s size, on `home`'s line or on the
 *  seat's, or `home` where neither has one. */
function clearPlace(home: Box, seat: Box, cover: readonly Box[]): Box {
  const width = home.right - home.left;
  const height = home.bottom - home.top;
  const places = [home.top, (seat.top + seat.bottom - height) / 2].flatMap((top) => {
    const taken = [seat, ...cover].filter(
      (box) => box.top < top + height && box.bottom > top,
    );
    return taken
      .flatMap((box) => [box.left - GAP - width, box.right + GAP])
      .filter(
        (left) =>
          left >= EDGE &&
          left + width <= document.documentElement.clientWidth - EDGE &&
          !taken.some((box) => box.left < left + width + GAP && box.right > left - GAP),
      )
      .map((left) => ({
        left,
        top,
        right: left + width,
        bottom: top + height,
      }));
  });
  const away = (box: Box) =>
    Math.hypot(
      box.left + box.right - seat.left - seat.right,
      box.top + box.bottom - seat.top - seat.bottom,
    );
  return places.sort((a, b) => away(a) - away(b))[0] ?? home;
}

export const KeepPeekClear = Mount.make("FloatingPanel.peek", {}, (peek: HTMLElement) =>
  Effect.gen(function* () {
    const margin = yield* Margin;
    let by = { x: 0, y: 0 };
    const shift = (x: number, y: number) => {
      if (x === by.x && y === by.y) return;
      by = { x, y };
      if (x || y) peek.style.setProperty(SHIFT, `${x}px ${y}px`);
      else peek.style.removeProperty(SHIFT);
    };
    const place = () => {
      const seat = drawnPanelIcon()?.closest("lf-icon");
      if (!seat || !peek.matches(SEATED)) return shift(0, 0);
      const at = peek.getBoundingClientRect();
      if (!hasArea(at)) return shift(0, 0);
      const home = shifted(at, -by.x, -by.y);
      const box = seat.getBoundingClientRect();
      const cover = margin.pageCover(seat, {
        top: Math.min(at.top, home.top, box.top),
        bottom: Math.max(at.bottom, home.bottom, box.bottom),
      });
      const clear = (place: Box) => !cover.some((other) => overlaps(other, place));
      if (clear(at)) return;
      const to = clear(home) ? home : clearPlace(home, box, cover);
      shift(to.left - home.left, to.top - home.top);
    };
    const sizes = sizeObserver(place);
    yield* registered(() => {
      sizes.observe(peek);
      return () => sizes.disconnect();
    });
    yield* registered(() => watchScrollEnds(place));
    yield* registered(() => documentRuntime.registry.subscribe(pageLaidOut, place));
    return Component.noop;
  }),
);
