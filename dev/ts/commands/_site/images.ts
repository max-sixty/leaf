/**
 * Decode, resize and encode screenshots on a canvas in `page`, a blank tab of the
 * browser that took them.
 */
import type * as Playwright from "playwright-core";

interface DecodedImage {
  readonly width: number;
  readonly height: number;
  readonly rgba: Uint8Array;
}

/** Decode `png` to its pixels, four bytes each. */
export async function decodeImage(
  page: Playwright.Page,
  png: Uint8Array,
): Promise<DecodedImage> {
  const { width, height, rgba } = await page.evaluate(async (data) => {
    const image = await createImageBitmap(new Blob([Uint8Array.fromBase64(data)]));
    const { width, height } = image;
    const context = new OffscreenCanvas(width, height).getContext("2d")!;
    context.drawImage(image, 0, 0);
    const pixels = context.getImageData(0, 0, width, height).data;
    return { width, height, rgba: new Uint8Array(pixels.buffer).toBase64() };
  }, Buffer.from(png).toString("base64"));
  return { width, height, rgba: Buffer.from(rgba, "base64") };
}

/** Draw `png` at `size` and encode it as a JPEG. */
export async function resizeToJpeg(
  page: Playwright.Page,
  png: Uint8Array,
  [width, height]: readonly [width: number, height: number],
): Promise<Uint8Array> {
  const jpeg = await page.evaluate(
    async ({ data, width, height }) => {
      const image = await createImageBitmap(new Blob([Uint8Array.fromBase64(data)]), {
        resizeWidth: width,
        resizeHeight: height,
        resizeQuality: "high",
      });
      const canvas = new OffscreenCanvas(width, height);
      canvas.getContext("2d")!.drawImage(image, 0, 0);
      const encoded = await canvas.convertToBlob({ type: "image/jpeg", quality: 0.82 });
      return new Uint8Array(await encoded.arrayBuffer()).toBase64();
    },
    { data: Buffer.from(png).toString("base64"), width, height },
  );
  return Buffer.from(jpeg, "base64");
}
