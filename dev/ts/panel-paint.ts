/**
 * Sample the floating panel icon's mark and focus outline from each frame Chromium's
 * screencast delivers while the panel folds and unfolds by keyboard and folds by pointer:
 *
 *     uv run leaf-dev probe SOURCE --journey dev/ts/panel-paint.ts [--base]
 *
 * Returns, for each route, the frames swapped between its input and the end of its
 * motion, how many distinct mark positions fell between the two resting places, the
 * frames missing the mark or the ring, and the greatest distance between the mark's
 * centre and the ring's, with the load average before and after. It makes the page's own
 * content transparent so authored ink can't pass for the mark or ring on any SOURCE.
 *
 * Frame delivery depends on scheduling: no intermediate positions means the sample
 * cannot judge the motion, not that the product failed. Run on a quiet host and compare
 * the reported load. Firefox screencasts can omit fixed layers
 * (`browser/browser-support.md`), so keep probe's default Chromium.
 */
import os from "node:os";
import { BunServices } from "@effect/platform-bun";
import { DateTime, Effect } from "effect";
import type * as Playwright from "playwright-core";
import { oneFrame, rendered, waitForProbe } from "../../server/render/probes.ts";
import { PANEL } from "./lib/browser.ts";

type Route = readonly ["keyboard" | "pointer", string];
type Rgb = readonly [number, number, number];
type Box = {
  readonly x: number;
  readonly y: number;
  readonly width: number;
  readonly height: number;
};

const ROUTES: ReadonlyArray<Route> = [
  ["keyboard", "."],
  ["keyboard", "."],
  ["pointer", ".lf-fp-minimize"],
];

const runEffect = <A, E>(eff: Effect.Effect<A, E, BunServices.BunServices>) =>
  Effect.runPromise(eff.pipe(Effect.provide(BunServices.layer)));

const settled = async (page: Playwright.Page): Promise<void> => {
  await runEffect(
    rendered(page).pipe(Effect.andThen(waitForProbe(page, "restingIn", [PANEL]))),
  );
};

// The mark's and the ring's colours as a screenshot holds them. Computed style keeps a
// colour in the space it was written in, such as the theme's oklab neutrals, so a canvas
// paints each and returns its sRGB channels.
const markColours = (
  leaf: Playwright.Locator,
): Promise<{ readonly ring: Rgb; readonly mark: Rgb }> =>
  leaf.evaluate((node) => {
    const canvas = document.createElement("canvas");
    const context = canvas.getContext("2d", { willReadFrequently: true });
    if (!context) throw new Error("missing 2d canvas context");
    const rgb = (colour: string): readonly [number, number, number] => {
      context.clearRect(0, 0, 1, 1);
      context.fillStyle = colour;
      context.fillRect(0, 0, 1, 1);
      const data = context.getImageData(0, 0, 1, 1).data;
      return [data[0]!, data[1]!, data[2]!];
    };
    const svg = node.querySelector("svg[data-lf-symbol=leaf]");
    if (!svg) throw new Error("missing leaf symbol inside panel icon");
    return {
      ring: rgb(getComputedStyle(node).outlineColor),
      mark: rgb(getComputedStyle(svg).color),
    };
  });

interface RouteSample {
  readonly route: "keyboard" | "pointer";
  readonly action: string;
  readonly colours: { readonly ring: Rgb; readonly mark: Rgb };
  readonly boxes: readonly [Box, Box];
  readonly frames: ReadonlyArray<string>;
}

const analyzeFramesInPage = async (
  page: Playwright.Page,
  viewport: { readonly width: number; readonly height: number },
  samples: ReadonlyArray<RouteSample>,
) =>
  page.evaluate(
    async ({
      viewport: vp,
      samples: routeSamples,
    }: {
      readonly viewport: { readonly width: number; readonly height: number };
      readonly samples: ReadonlyArray<RouteSample>;
    }) => {
      const stripHeight = Math.min(70, vp.height);
      const stripTop = vp.height - stripHeight;
      const canvas = new OffscreenCanvas(vp.width, stripHeight);
      const ctx = canvas.getContext("2d", { willReadFrequently: true });
      if (!ctx) throw new Error("missing 2d canvas context");

      const inkBox = (
        data: Uint8ClampedArray,
        width: number,
        height: number,
        colour: Rgb,
        tolerance = 30,
      ): readonly [number, number, number, number] | null => {
        const [r0, g0, b0] = colour;
        let left = width;
        let top = height;
        let right = -1;
        let bottom = -1;
        for (let y = 0; y < height; y += 1) {
          for (let x = 0; x < width; x += 1) {
            const idx = (y * width + x) * 4;
            const r = data[idx]!;
            const g = data[idx + 1]!;
            const b = data[idx + 2]!;
            if (
              r > r0 - tolerance &&
              r < r0 + tolerance &&
              g > g0 - tolerance &&
              g < g0 + tolerance &&
              b > b0 - tolerance &&
              b < b0 + tolerance
            ) {
              if (x < left) left = x;
              if (x + 1 > right) right = x + 1;
              if (y < top) top = y;
              if (y + 1 > bottom) bottom = y + 1;
            }
          }
        }
        return right > left && bottom > top ? [left, top, right, bottom] : null;
      };

      const out = [];
      for (const sample of routeSamples) {
        const ends = sample.boxes
          .map((box) => box.x + box.width / 2)
          .sort((a, b) => a - b);
        const centers: Array<number> = [];
        const separation: Array<number> = [];
        let missingMark = 0;
        let missingRing = 0;

        for (const b64 of sample.frames) {
          const binary = atob(b64);
          const bytes = new Uint8Array(binary.length);
          for (let i = 0; i < binary.length; i += 1) bytes[i] = binary.charCodeAt(i);
          const bitmap = await createImageBitmap(
            new Blob([bytes], { type: "image/jpeg" }),
          );
          ctx.clearRect(0, 0, vp.width, stripHeight);
          ctx.drawImage(
            bitmap,
            0,
            stripTop,
            vp.width,
            stripHeight,
            0,
            0,
            vp.width,
            stripHeight,
          );
          bitmap.close();
          const { data } = ctx.getImageData(0, 0, vp.width, stripHeight);

          const mark = inkBox(data, vp.width, stripHeight, sample.colours.mark);
          if (mark === null) {
            missingMark += 1;
          } else {
            centers.push((mark[0] + mark[2]) / 2);
          }
          if (sample.route === "keyboard") {
            const ring = inkBox(data, vp.width, stripHeight, sample.colours.ring);
            if (ring === null) {
              missingRing += 1;
            } else if (mark !== null) {
              const markCenter: readonly [number, number] = [
                (mark[0] + mark[2]) / 2,
                (mark[1] + mark[3]) / 2,
              ];
              const ringCenter: readonly [number, number] = [
                (ring[0] + ring[2]) / 2,
                (ring[1] + ring[3]) / 2,
              ];
              separation.push(
                Math.max(
                  Math.abs(markCenter[0] - ringCenter[0]),
                  Math.abs(markCenter[1] - ringCenter[1]),
                ),
              );
            }
          }
        }

        const intermediate = new Set(
          centers.filter((x) => x > ends[0]! + 2 && x < ends[1]! - 2),
        ).size;
        out.push({
          route: sample.route,
          action: sample.action,
          frames: sample.frames.length,
          intermediate_positions: intermediate,
          missing_mark: missingMark,
          missing_ring: sample.route === "keyboard" ? missingRing : null,
          max_ring_separation_px:
            separation.length > 0 ? Math.max(...separation) : null,
        });
      }
      return out;
    },
    { viewport, samples },
  );

/** Fold and unfold the panel by each route under one screencast, and read the mark
 *  and its ring from the frames each route's input painted. */
export async function run(
  page: Playwright.Page,
  expect: typeof import("playwright/test").expect,
) {
  const before = os.loadavg();
  // Authored ink can share the mark's or the ring's colour. The chrome stands beside
  // the body, so a transparent body leaves only Leaf's chrome painted.
  await page.evaluate(() => {
    document.body.style.opacity = "0";
  });
  const icon = page.locator(".lf-fp-icon");
  const viewport = page.viewportSize();
  if (viewport === null) throw new Error("panel-paint requires a sized viewport");

  const frames: Array<{ readonly data: Buffer; readonly timestamp: number }> = [];
  const recorded: Array<{
    readonly route: "keyboard" | "pointer";
    readonly action: string;
    readonly colours: { readonly ring: Rgb; readonly mark: Rgb };
    readonly boxes: readonly [Box, Box];
    readonly began: number;
    readonly ended: number;
  }> = [];

  // A screencast's first frame can show the page from before it started, stamped
  // with its start, so one screencast spans every route, and each route reads the
  // frames swapped from its input until its motion settled.
  await page.screencast.start({
    onFrame: (frame) => {
      frames.push({ data: frame.data, timestamp: frame.timestamp });
    },
    quality: 100,
    size: viewport,
  });
  try {
    for (const [route, action] of ROUTES) {
      if (action === ".lf-fp-minimize") {
        const card = await page.locator(".lf-fp-card").boundingBox();
        if (card === null) throw new Error("missing .lf-fp-card box");
        await page.mouse.move(card.x + 20, card.y + card.height - 6);
      }
      if (route === "keyboard" && (await page.locator(".lf-fp-field").isVisible())) {
        await page.locator(".lf-fp-field leaf-text").click();
        // Past the field's control in its corner, to the row's end.
        await page.keyboard.press("Tab");
        await page.keyboard.press("Tab");
        await expect(icon).toBeFocused();
      }
      // What the setup drew, such as the field's focus outline, rests before
      // the route's clock starts.
      await settled(page);
      const colours = await markColours(icon);
      const start = await icon.boundingBox();
      if (start === null) throw new Error("missing .lf-fp-icon start box");
      const began = DateTime.toEpochMillis(DateTime.nowUnsafe());
      if (route === "keyboard") {
        await page.keyboard.press(action);
      } else {
        await page.locator(action).hover();
        await page.mouse.down();
        await runEffect(oneFrame(page));
        await page.mouse.up();
      }
      await settled(page);
      const ended = DateTime.toEpochMillis(DateTime.nowUnsafe());
      const end = await icon.boundingBox();
      if (end === null) throw new Error("missing .lf-fp-icon end box");
      recorded.push({ route, action, colours, boxes: [start, end], began, ended });
    }
    // Frames arrive after their swap, and stopping drops any still on the way,
    // so wait for the last ones before the screencast stops.
    await page.waitForTimeout(1500);
  } finally {
    await page.screencast.stop();
  }

  const samples: Array<RouteSample> = recorded.map((item) => ({
    route: item.route,
    action: item.action,
    colours: item.colours,
    boxes: item.boxes,
    frames: frames
      .filter((f) => f.timestamp >= item.began && f.timestamp <= item.ended)
      .map((f) => f.data.toString("base64")),
  }));

  return {
    load_before: before,
    load_after: os.loadavg(),
    routes: await analyzeFramesInPage(page, viewport, samples),
  };
}
