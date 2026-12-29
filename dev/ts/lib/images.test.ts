/** Browser canvas tests for `dev/ts/lib/images.ts` (`editImageInCanvas` and `decodeImageInCanvas`). */
import { Effect } from "effect";
import { describe, expect, it } from "vitest";
import { launchHeadlessShell, openTab } from "./browser.ts";
import { tryAsync } from "./cli.ts";
import { openImageEditor } from "./images.ts";

const pixel = (
  rgba: Uint8Array,
  width: number,
  x: number,
  y: number,
): readonly [number, number, number] => {
  const i = (y * width + x) * 4;
  return [rgba[i]!, rgba[i + 1]!, rgba[i + 2]!];
};

describe("openImageEditor", () => {
  it("crops with scale, applies wash and multi-color marks, and resizes to JPEG", async () => {
    await Effect.runPromise(
      Effect.scoped(
        Effect.gen(function* () {
          const browser = yield* launchHeadlessShell();
          const tab = yield* openTab(browser, { size: [100, 80] }, { scale: 2 });
          yield* tryAsync(() =>
            tab.setContent('<body style="margin:0;background:rgb(20,40,60)"></body>'),
          );
          const png = yield* tryAsync(() => tab.screenshot());
          const { edit, decode } = yield* openImageEditor(browser);

          // Scale-aware crop: [10, 10, 60, 50] at scale 2 -> 100x80 device pixels.
          const cropped = yield* edit(png, { crop: [10, 10, 60, 50], scale: 2 });
          const croppedDecoded = yield* decode(cropped);
          expect([croppedDecoded.width, croppedDecoded.height]).toEqual([100, 80]);
          expect(pixel(croppedDecoded.rgba, croppedDecoded.width, 50, 40)).toEqual([
            20, 40, 60,
          ]);

          // Translucent white wash + two-color roundRect marks + translucent fill.
          const marked = yield* edit(png, {
            wash: "rgba(255,255,255,0.6)",
            marks: [
              {
                color: [220, 0, 0],
                outlined: [{ left: 20, top: 20, right: 60, bottom: 50 }],
                filled: [{ left: 25, top: 25, right: 55, bottom: 45 }],
              },
              {
                color: [40, 110, 230],
                outlined: [{ left: 100, top: 20, right: 140, bottom: 50 }],
              },
            ],
          });
          const markedDecoded = yield* decode(marked);
          expect([markedDecoded.width, markedDecoded.height]).toEqual([200, 160]);
          // Background outside marks is washed 60% toward white: 0.4 * [20,40,60] + 0.6 * 255 = [161, 169, 177].
          const bg = pixel(markedDecoded.rgba, markedDecoded.width, 5, 5);
          expect(Math.abs(bg[0] - 161)).toBeLessThanOrEqual(2);
          expect(Math.abs(bg[1] - 169)).toBeLessThanOrEqual(2);
          expect(Math.abs(bg[2] - 177)).toBeLessThanOrEqual(2);
          // Red outline stroke hits top edge of first box (y = 20 - 3 + 1.5 = 18.5 -> y = 18).
          const redEdge = pixel(markedDecoded.rgba, markedDecoded.width, 40, 18);
          expect(redEdge[0]).toBeGreaterThan(200);
          expect(redEdge[1]).toBeLessThan(30);
          // Blue outline stroke hits top edge of second box (x = 120, y = 18).
          const blueEdge = pixel(markedDecoded.rgba, markedDecoded.width, 120, 18);
          expect(blueEdge[2]).toBeGreaterThan(200);
          expect(blueEdge[0]).toBeLessThan(70);
          // Translucent red fill shifts interior red channel upward relative to washed background.
          const filledInterior = pixel(markedDecoded.rgba, markedDecoded.width, 40, 35);
          expect(filledInterior[0]).toBeGreaterThan(bg[0] + 10);

          // Resize + JPEG output (including decoded pixel color fidelity).
          const jpeg = yield* edit(png, { resize: [50, 40], format: "jpeg" });
          expect([...jpeg.subarray(0, 3)]).toEqual([0xff, 0xd8, 0xff]);
          const jpegDecoded = yield* decode(jpeg);
          expect([jpegDecoded.width, jpegDecoded.height]).toEqual([50, 40]);
          const mid = pixel(jpegDecoded.rgba, jpegDecoded.width, 25, 20);
          for (const [channel, value] of [20, 40, 60].entries()) {
            expect(Math.abs(mid[channel]! - value)).toBeLessThan(4);
          }
        }),
      ),
    );
  });
});
