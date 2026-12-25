/** The frames Chrome's compositor drew, read from its own trace. Reading rectangles after
 *  a scroll forces layout and hides a frame that drew a follower in the wrong place, so a
 *  test that a surface follows its subject reads these instead. */
import type { Page } from "playwright/test";
import { openDevtools } from "./actions.ts";
import { expect } from "./fixtures.ts";
import { scrollSettled } from "./waits.ts";

/** Colours a page paints its subject and its follower in, which `MarkedFrame` finds. */
export const SUBJECT_MARK = "#ff0044";
export const FOLLOWER_MARK = "#00cc44";

/** One drawn picture: the top of each mark in CSS pixels, null where the picture shows
 *  none of it, and how many CSS pixels one of the picture's pixels covers. */
export interface MarkedFrame {
  readonly subject: number | null;
  readonly follower: number | null;
  readonly scale: number;
}

/** Find the marks in `pictures`, base64 images of `page`'s whole viewport. */
export function markedFrames(
  page: Page,
  pictures: readonly string[],
): Promise<MarkedFrame[]> {
  return page.evaluate(
    async ([frames, vpWidth]) => {
      const canvas = document.createElement("canvas");
      const ctx = canvas.getContext("2d", { willReadFrequently: true })!;
      const out: MarkedFrame[] = [];
      for (const b64 of frames) {
        const bytes = Uint8Array.from(atob(b64), (c) => c.charCodeAt(0));
        const bmp = await createImageBitmap(new Blob([bytes]));
        [canvas.width, canvas.height] = [bmp.width, bmp.height];
        ctx.drawImage(bmp, 0, 0);
        bmp.close();
        const { data, width, height } = ctx.getImageData(
          0,
          0,
          canvas.width,
          canvas.height,
        );
        let [subject, follower]: [number | null, number | null] = [null, null];
        for (let y = 0; y < height && (subject === null || follower === null); y += 1) {
          for (let x = 0; x < width; x += 1) {
            const i = (y * width + x) * 4;
            const [r, g, b] = [data[i]!, data[i + 1]!, data[i + 2]!];
            if (subject === null && r > 180 && g < 60 && b < 130) subject = y;
            if (follower === null && r < 60 && g > 130 && b < 130) follower = y;
          }
        }
        const scale = vpWidth / width;
        out.push({
          subject: subject === null ? null : subject * scale,
          follower: follower === null ? null : follower * scale,
          scale,
        });
      }
      return out;
    },
    [pictures, page.viewportSize()!.width] as const,
  );
}

/** Every frame Chrome drew while `body` ran. Skips the test in another engine. */
export async function compositorFrames(
  page: Page,
  body: () => Promise<void>,
): Promise<MarkedFrame[]> {
  const cdp = await openDevtools(page);
  const snapshots: string[] = [];
  const done = Promise.withResolvers<void>();
  cdp.on(
    "Tracing.dataCollected",
    (d: { value: { name?: string; args?: { snapshot?: string } }[] }) => {
      for (const e of d.value)
        if (e.name === "Screenshot" && e.args?.snapshot)
          snapshots.push(e.args.snapshot);
    },
  );
  cdp.on("Tracing.tracingComplete", () => done.resolve());
  try {
    await cdp.send("Tracing.start", {
      traceConfig: {
        includedCategories: ["disabled-by-default-devtools.screenshot"],
        excludedCategories: ["*"],
      },
      transferMode: "ReportEvents",
    });
    await body();
    await cdp.send("Tracing.end");
    await done.promise;
  } finally {
    await cdp.detach().catch(() => {});
  }
  return markedFrames(page, snapshots);
}

/** Wheel `scroller` down and back under the pointer, requiring every frame drawn
 *  meanwhile to show FOLLOWER_MARK at one offset from SUBJECT_MARK. */
export async function assertFollowsInEveryFrame(
  page: Page,
  scroller: string,
): Promise<void> {
  const readings = await compositorFrames(page, async () => {
    for (const delta of [40, 40, -40, -40]) {
      await page.mouse.wheel(0, delta);
      await scrollSettled(page, scroller);
    }
  });
  const detail = JSON.stringify(readings);
  expect(readings.length, detail).toBeGreaterThan(0);
  expect(
    readings.every(({ subject, follower }) => subject !== null && follower !== null),
    detail,
  ).toBe(true);
  expect(
    new Set(readings.map(({ subject }) => subject)).size,
    detail,
  ).toBeGreaterThanOrEqual(3);
  const offset = readings[0]!.follower! - readings[0]!.subject!;
  expect(
    readings.filter(
      ({ subject, follower, scale }) =>
        Math.abs(follower! - subject! - offset) > 2 * scale,
    ),
    detail,
  ).toEqual([]);
}
