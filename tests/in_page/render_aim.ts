/* What tests/browser/test_render_aim.py does inside the page. */
import { scrollGesture } from "./scrolling.js";

/** Scroll `box` as `scrollGesture` does, reading on each frame the top of each
 *  select-mode chip, by its code, among those clear of the window's head and foot. */
export function chipTops(box: Element, by: number, frames: number) {
  return scrollGesture(box, by, frames, () => {
    const foot = 40;
    return Object.fromEntries(
      [
        ...document.querySelectorAll<HTMLElement>(
          ".lf-select-mode-hint[data-lf-hint-code]",
        ),
      ]
        .map(
          (chip) =>
            [chip.dataset.lfHintCode, chip.getBoundingClientRect().top] as const,
        )
        .filter(([, top]) => top > foot && top < innerHeight - 120),
    );
  });
}
