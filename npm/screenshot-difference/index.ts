/* Leaf's comparison of two captures (packages/default/widgets/image-difference.ts) as the
 * npm package `screenshot-difference`, for visual tests. Leaf runs the module from source
 * and never loads this package, which `build/npm.ts` builds.
 */
import {
  changedPixels as mask,
  describeDifference as describe,
  differingRegions,
} from "/widgets/image-difference.js";

/** An image's pixels, four bytes to each: red, green, blue and alpha. `pngjs`, `sharp`'s raw
 * output and a canvas's `ImageData` all give this. */
export type PixelImage = {
  readonly width: number;
  readonly height: number;
  readonly data: Uint8Array | Uint8ClampedArray;
};

/** A place where the images differ, in the pixels of the image `side` names. */
export type Region = {
  readonly side: "before" | "after";
  /** `"moved"` where the same content is at another place in the other image. */
  readonly kind: "changed" | "moved";
  readonly x: number;
  readonly y: number;
  readonly width: number;
  readonly height: number;
};

export type Difference = {
  /** The larger of the two images' widths, and of their heights. */
  readonly width: number;
  readonly height: number;
  /** How many pixels differ at all. */
  readonly changed: number;
  /** Whether most of the image changed, in which case `regions` is empty. */
  readonly throughout: boolean;
  /** From the top down. Empty too where every pixel changed only slightly. */
  readonly regions: readonly Region[];
};

/** Where `before` and `after` differ, with what only moved told apart from what changed. */
export function compareImages(before: PixelImage, after: PixelImage): Difference {
  return differingRegions(before, after);
}

/** A difference in a few words: `"identical"`, `"only slight changes"`, `"changed
 * throughout"`, or how many areas changed and moved, as `"1 changed area, 2 moved"`. */
export function describeDifference(difference: Difference): string {
  return describe({ ...difference, regions: [...difference.regions] });
}

/** An image to lay over either one: black where a pixel differs, more opaque the farther it
 * changed, and clear elsewhere. */
export function changedPixels(
  before: PixelImage,
  after: PixelImage,
): { width: number; height: number; data: Uint8ClampedArray } {
  return mask(before, after);
}
