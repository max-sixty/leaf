/* The color scheme the page is drawn in, as the user sees it now.
 *
 * A page that declares both schemes on its root (`color-scheme: light dark`, as the
 * reading theme does) is drawn in the one the user's preference picks; a page that
 * declares one, or none, is drawn in that one, or light, whatever the preference. A
 * reading of the user's view, such as the reader snapshot or a drawing's record of the
 * window it was drawn in, takes it from here. */

import { canvas2D } from "../lib/canvas.js";
import { isText, renderedParent } from "../shared/shadow-tree.js";

export const darkPreference = matchMedia("(prefers-color-scheme: dark)");

export function shownScheme(element: Element = document.documentElement) {
  const schemes = getComputedStyle(element).colorScheme.split(/\s+/);
  return schemes.includes("dark") &&
    (darkPreference.matches || !schemes.includes("light"))
    ? "dark"
    : "light";
}

/** Lays one color under those laid before it, and says whether that left no gap and
 * whether the result is dark or light. */
function painter() {
  const paint = canvas2D(new OffscreenCanvas(1, 1), { willReadFrequently: true });
  paint.globalCompositeOperation = "destination-over";
  return (color: string) => {
    paint.fillStyle = color;
    paint.fillRect(0, 0, 1, 1);
    const [r = 0, g = 0, b = 0, alpha = 0] = paint.getImageData(0, 0, 1, 1).data;
    const light = (channel: number) => (channel / 255) ** 2.2;
    const luminance = 0.2126 * light(r) + 0.7152 * light(g) + 0.0722 * light(b);
    // At 0.18 black and white stand out equally.
    return { solid: alpha === 255, reads: luminance < 0.18 ? "dark" : "light" };
  };
}

/** Whether `color`, as a style computes it, is a `dark` or a `light` ground, or null where
 * it lets what is behind it through. */
export function groundOf(color: string) {
  const { solid, reads } = painter()(color);
  return solid ? reads : null;
}

/** The ground `element`'s own ink reads on: `dark` under light words. */
export const groundUnder = (element: Element) =>
  painter()(getComputedStyle(element).color).reads === "dark" ? "light" : "dark";

/** The ground the words `element` holds stand on, `dark` or `light`: the backgrounds
 * behind the words down to a solid one, or null where none is. Over a picture or a
 * gradient it goes by the words' own ink. */
export function groundBehind(element: Element) {
  const painted = painter();
  // Words straight inside a widget stand on what its shadow tree paints round its slot.
  const words = Array.from(element.childNodes).find(isText)?.assignedSlot ?? element;
  for (let at: Element | null = words; at; at = renderedParent(at)) {
    const { backgroundColor, backgroundImage } = getComputedStyle(at);
    if (backgroundImage !== "none") return groundUnder(words);
    const { solid, reads } = painted(backgroundColor);
    if (solid) return reads;
  }
  return null;
}

/** `groundBehind`, where the author painted it against the element's own scheme, as in a
 * dark band on a light page; null where the two agree. An author seldom gives such a band
 * a `color-scheme`, so this reads the paint. */
export function otherGround(element: Element) {
  const ground = groundBehind(element);
  return ground === shownScheme(element) ? null : ground;
}
