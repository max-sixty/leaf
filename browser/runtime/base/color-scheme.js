/* Compiled from color-scheme.ts by build/typescript.mjs; edit that file. */ /* The color scheme the page is drawn in, as the user sees it now.
 *
 * A page that declares both schemes on its root (`color-scheme: light dark`, as the
 * reading theme does) is drawn in the one the user's preference picks; a page that
 * declares one, or none, is drawn in that one, or light, whatever the preference. A
 * reading of the user's view, such as the reader snapshot or a drawing's record of the
 * window it was drawn in, takes it from here. */

import { canvas2D } from "../lib/canvas.js";
import { upFrom } from "../lib/shadow-tree.js";

export const darkPreference = matchMedia("(prefers-color-scheme: dark)");

export function shownScheme(element          = document.documentElement) {
  const schemes = getComputedStyle(element).colorScheme.split(/\s+/);
  return schemes.includes("dark") &&
    (darkPreference.matches || !schemes.includes("light"))
    ? "dark"
    : "light";
}

/** Whether the words `element` holds stand on a ground the author painted against the
 * element's own scheme, as in a dark band on a light page. An author seldom gives such a
 * band a `color-scheme`, so this reads the paint: the backgrounds behind the words down to
 * a solid one. Over a picture or a gradient it goes by the words' own ink. */
export function onOtherGround(element         ) {
  const paint = canvas2D(new OffscreenCanvas(1, 1), { willReadFrequently: true });
  // Whether what is painted so far is nearer black than white, once it is solid.
  const dark = (color        ) => {
    paint.fillStyle = color;
    paint.fillRect(0, 0, 1, 1);
    const [r = 0, g = 0, b = 0, alpha = 0] = paint.getImageData(0, 0, 1, 1).data;
    if (alpha < 255) return null;
    const light = (channel        ) => (channel / 255) ** 2.2;
    return 0.2126 * light(r) + 0.7152 * light(g) + 0.0722 * light(b) < 0.18;
  };
  const own = shownScheme(element) === "dark";
  paint.globalCompositeOperation = "destination-over";
  for (let at                 = element; at; at = upFrom(at)) {
    const { backgroundColor, backgroundImage } = getComputedStyle(at);
    if (backgroundImage !== "none") {
      paint.globalCompositeOperation = "copy";
      return dark(getComputedStyle(element).color) === own;
    }
    const ground = dark(backgroundColor);
    if (ground !== null) return ground !== own;
  }
  return false;
}
