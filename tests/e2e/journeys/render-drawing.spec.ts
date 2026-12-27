/** Drawing-comment browser journeys: send/replay, multi-tab sync, unified stroke/word
 *  undo, multi-stroke session persistence, and `leaf page picture` rendering. */
import fs from "node:fs";
import { openPanelThread, writeField } from "../harness/actions.ts";
import { expect, test } from "../harness/fixtures.ts";
import { TARGETS_PAGE } from "../harness/pages.ts";
import { cielabApart, parseRgb, samplePng, SEEN_APART } from "../harness/rings.ts";
import { execLeaf, runLeaf } from "../harness/serve.ts";
import {
  openPage,
  panelSettled,
  rendered,
  sending,
  told,
  waitUntilReady,
} from "../harness/waits.ts";
import {
  type DrawingPayload,
  drawOver,
  expectNearArray,
  MAP_CHOICE_PAGE,
  markBox,
  markRelation,
  type Point,
  pressed,
  strokeOver,
  SWATCH_PAGE,
  UNDO_PAGE,
} from "../browser/drawing-helpers.ts";
import { expectNear } from "../browser/margin/helpers.ts";
import { boxOf } from "../browser/widgets/helpers.ts";

test.use({ watchShifts: false });

const FIELD = ".lf-response-control";
const PENDING = ".lf-drawing-pending";
const PARKED = ".lf-drawing-parked";
const POSTED = ".lf-drawing-posted";

const BAND_STROKE: readonly [Point, Point, Point] = [
  [0.22, 0.95],
  [0.5, 0.88],
  [0.78, 0.95],
];
const FIGURE_EDGE_STROKE: readonly [Point, Point, Point] = [
  [0.85, 0.62],
  [0.91, 0.25],
  [0.97, 0.62],
];

test("a drawing is sent and replayed as an ordinary comment", async ({
  browser,
  serve,
}) => {
  const served = await serve(MAP_CHOICE_PAGE);
  const page = await browser.newPage({ colorScheme: "dark" });
  await openPage(page, served.url);
  const target = page.locator("#map-trail");
  await target.evaluate((el: HTMLElement) => {
    el.style.position = "relative";
    el.style.zIndex = "1";
    el.style.background = "rgb(0, 90, 0)";
  });
  const scrollWidth = await page.evaluate(() => document.documentElement.scrollWidth);

  await drawOver(
    page,
    target,
    [
      [0.22, 0.62],
      [0.75, -1],
      [1.3, 1.8],
    ],
    300,
  );

  await expect(page.locator(PENDING)).toHaveCount(1);
  await expect(target).not.toHaveAttribute("data-lf-mark", /\bpending\b/);
  expect(await target.getAttribute("selected")).toBeNull();
  const field = page.locator(FIELD);
  await expect(field).toBeFocused();
  await writeField(field, "This bend is the part I mean.");
  await sending(page, "the drawing comment", () =>
    page.keyboard.press("ControlOrMeta+Enter"),
  );

  const event = (await served.readEvents()).at(-1)!;
  expect(event.kind).toBe("comment");
  expect(event["anchor"]).toEqual({ element: "map-trail" });
  expect(event["text"]).toBe("This bend is the part I mean.");
  const drawing = event["drawing"] as DrawingPayload;
  expect(drawing.viewport).toEqual(
    await page.evaluate(() => [
      document.documentElement.clientWidth,
      document.documentElement.clientHeight,
    ]),
  );
  expect(drawing.scheme).toBe("dark");
  expect(drawing.strokes).toHaveLength(1);
  const stroke = drawing.strokes[0]!;
  expect(stroke.length).toBeGreaterThanOrEqual(2);
  expect(stroke.length).toBeLessThanOrEqual(256);
  const targetBox = await boxOf(target);
  const xs = stroke.map(([x]) => x);
  const ys = stroke.map(([, y]) => y);
  expectNear(Math.min(...xs) / targetBox.width, 0.22, 0.02);
  expectNear(Math.min(...ys) / targetBox.height, -1, 0.02);
  expect(Math.max(...xs) - Math.min(...xs)).toBeGreaterThan(targetBox.width);
  expect(Math.max(...ys) - Math.min(...ys)).toBeGreaterThan(targetBox.height);
  expect(
    stroke.every(([x, y]) => Math.abs(x) <= 100_000 && Math.abs(y) <= 100_000),
  ).toBe(true);
  expectNear(stroke.at(-1)![0] / targetBox.width, 1.3, 0.02);
  expectNear(stroke.at(-1)![1] / targetBox.height, 1.8, 0.02);

  const posted = `${POSTED}[data-lf-thread="${String(event["id"])}"]`;
  const mark = page.locator(posted);
  await expect(mark).toHaveCount(1);
  const drawn = await markBox(page, posted);
  expect(drawn.x + drawn.width).toBeGreaterThan(targetBox.x + targetBox.width);
  expect(drawn.y).toBeLessThan(targetBox.y);
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(
    scrollWidth,
  );
  const [inkX, inkY] = pressed(targetBox, [0.22, 0.62]);
  const clip = { x: inkX - 2, y: inkY - 2, width: 5, height: 5 };
  const ink = parseRgb(
    await mark.locator("path").evaluate((path) => getComputedStyle(path).stroke),
  );
  const { pixels } = await samplePng(
    page,
    await page.screenshot({ clip }),
    [[2, 2]],
    5,
  );
  expect(cielabApart(pixels[0]!, ink), "the ink is drawn over its target").toBeLessThan(
    SEEN_APART,
  );

  const relation = await markRelation(page, posted, "#map-trail");
  served.nudge();
  await told(page);
  await rendered(page);
  await expect(mark).toBeVisible();
  expectNearArray(await markRelation(page, posted, "#map-trail"), relation, 0.02);

  await page.evaluate(() => scrollBy(0, 100));
  await rendered(page);
  expectNearArray(await markRelation(page, posted, "#map-trail"), relation, 0.02);

  await page.keyboard.press("g");
  await page.keyboard.press("Shift+T");
  await panelSettled(page, true, "threads");
  expectNearArray(await markRelation(page, posted, "#map-trail"), relation, 0.02);
  await expect(target).not.toHaveAttribute("data-lf-mark");
  const view = await openPanelThread(page, String(event["id"]));
  await expect(view.locator(".lf-drawing-reference")).toHaveText("Drawing comment");

  const returned = await openPage(await browser.newPage(), served.url);
  await expect(returned.locator(posted)).toHaveCount(1);
  expectNearArray(await markRelation(returned, posted, "#map-trail"), relation, 0.02);
});

test("an anchored drawing draft repaints in another tab", async ({
  context,
  page: local,
  serve,
}) => {
  const served = await serve(TARGETS_PAGE);
  await openPage(local, served.url);
  const remote = await openPage(await context.newPage(), served.url);
  await drawOver(remote, remote.locator("#prose"));
  const remotePath = remote.locator(`${PENDING} path`);
  const before = await remotePath.getAttribute("d");

  await drawOver(local, local.locator("#prose"), [
    [0.15, 0.2],
    [0.45, 0.8],
    [0.85, 0.2],
  ]);

  await expect(remote.locator(PENDING)).toHaveCount(1);
  await remote.waitForFunction(
    (was) =>
      document.querySelector(".lf-drawing-pending path")?.getAttribute("d") !== was,
    before,
  );
  expect(await remotePath.getAttribute("d")).toBe(
    await local.locator(`${PENDING} path`).getAttribute("d"),
  );

  // The other tab's stroke is the draft this box takes up, not a step its ⌘Z takes back.
  await remote.locator(FIELD).focus();
  await remote.keyboard.press("ControlOrMeta+z");
  await remote.keyboard.type("y");
  await expect(remote.locator(FIELD)).toHaveJSProperty("value", "y");
  await expect(remotePath).toHaveAttribute("d", /^M[^M]*M[^M]*$/);

  // With its box moved to another drawing, the prose drawing is parked and its own
  // watch gone; the other tab taking a stroke back still repaints it here.
  await remote.keyboard.press("Escape");
  await remote.keyboard.press("Escape");
  await drawOver(remote, remote.locator("#fig"));
  const parked = remote.locator(`${PARKED} path`);
  await expect(parked).toHaveAttribute("d", /^M[^M]*M[^M]*$/);
  await local.getByRole("button", { name: "Undo last stroke" }).click();
  await expect(parked).toHaveAttribute("d", /^M[^M]*$/);
});

test("a drawing takes back its strokes and comes off its comment", async ({
  page,
  serve,
}) => {
  const served = await serve(UNDO_PAGE);
  await openPage(page, served.url);
  await sending(page, "the pick", () => page.locator("#opt-a").click());
  const picked = (await served.readEvents()).length;
  const heading = page.locator("#h");
  const tile = page.getByRole("button", { name: /^Inspect drawing,/ });
  const pending = page.locator(`${PENDING} path`);
  const parked = page.locator(`${PARKED} path`);
  const field = page.locator(FIELD);
  const other: readonly [Point, Point, Point] = [
    [0.3, 0.3],
    [0.5, 0.7],
    [0.7, 0.3],
  ];

  // The stroke that opens the box is the draft's first change, and the box's to take
  // back and make again.
  await drawOver(page, heading);
  await field.focus();
  await page.keyboard.press("ControlOrMeta+z");
  await expect(tile).toHaveCount(0);
  await expect(page.locator(".lf-drawing-mark")).toHaveCount(0);
  // Shift making the key "Z": "Shift+z" sends "z", which CodeMirror on Linux reads as undo.
  await page.keyboard.press("ControlOrMeta+Shift+Z");
  await expect(tile).toHaveAttribute("aria-label", "Inspect drawing, 1 stroke");
  await strokeOver(page, heading, other);
  await expect(tile).toHaveAttribute("aria-label", "Inspect drawing, 2 strokes");
  await page.keyboard.press("ControlOrMeta+z");
  await expect(tile).toHaveAttribute("aria-label", "Inspect drawing, 1 stroke");
  await expect(pending).toHaveAttribute("d", /^M[^M]*$/);

  // Words typed after a stroke are the latest change, and a stroke drawn after the
  // words is: ⌘Z takes back each in turn.
  await strokeOver(page, heading, other);
  await writeField(field, "Here.");
  await page.keyboard.press("ControlOrMeta+z");
  await expect(field).toHaveJSProperty("value", "");
  await expect(tile).toHaveAttribute("aria-label", "Inspect drawing, 2 strokes");
  await page.keyboard.press("ControlOrMeta+z");
  await expect(tile).toHaveAttribute("aria-label", "Inspect drawing, 1 stroke");
  await strokeOver(page, heading, other);
  await writeField(field, "Here.");
  await strokeOver(page, heading);
  await expect(tile).toHaveAttribute("aria-label", "Inspect drawing, 3 strokes");
  await page.keyboard.press("ControlOrMeta+z");
  await expect(tile).toHaveAttribute("aria-label", "Inspect drawing, 2 strokes");
  await expect(field).toHaveJSProperty("value", "Here.");
  await page.keyboard.press("ControlOrMeta+z");
  await expect(field).toHaveJSProperty("value", "");
  await expect(tile).toHaveAttribute("aria-label", "Inspect drawing, 2 strokes");

  // Words typed and taken out again are the latest change, and words typed hard on a
  // stroke's heels are a step of their own.
  await page.keyboard.type("x");
  await page.keyboard.press("ArrowLeft");
  await page.keyboard.press("ArrowRight");
  await page.keyboard.press("Backspace");
  await page.keyboard.press("ControlOrMeta+z");
  await expect(field).toHaveJSProperty("value", "x");
  await expect(tile).toHaveAttribute("aria-label", "Inspect drawing, 2 strokes");
  await page.keyboard.press("ControlOrMeta+z");
  await page.keyboard.type("a");
  await strokeOver(page, heading, other, 2);
  await field.focus();
  await page.keyboard.type("b");
  await page.keyboard.press("ControlOrMeta+z");
  await expect(field).toHaveJSProperty("value", "a");
  await expect(tile).toHaveAttribute("aria-label", "Inspect drawing, 3 strokes");
  await page.keyboard.press("ControlOrMeta+z");
  await expect(tile).toHaveAttribute("aria-label", "Inspect drawing, 2 strokes");
  await page.keyboard.press("ControlOrMeta+z");
  await expect(field).toHaveJSProperty("value", "");

  // ⌘⇧Z makes the steps again in order, and a new change drops what was taken back.
  await page.keyboard.press("ControlOrMeta+Shift+Z");
  await expect(field).toHaveJSProperty("value", "a");
  await page.keyboard.press("ControlOrMeta+Shift+Z");
  await expect(tile).toHaveAttribute("aria-label", "Inspect drawing, 3 strokes");
  await page.keyboard.press("ControlOrMeta+Shift+Z");
  await expect(field).toHaveJSProperty("value", "ab");
  for (let i = 0; i < 3; i += 1) await page.keyboard.press("ControlOrMeta+z");
  await expect(field).toHaveJSProperty("value", "");
  await strokeOver(page, heading, other);
  await field.focus();
  await page.keyboard.press("ControlOrMeta+Shift+Z");
  await page.keyboard.press("ControlOrMeta+z");
  await expect(tile).toHaveAttribute("aria-label", "Inspect drawing, 2 strokes");
  await expect(field).toHaveJSProperty("value", "");
  await writeField(field, "Here.");

  // With the box put away, ⌘Z or `z` takes back parked strokes; the pick stands.
  await page.keyboard.press("Escape");
  await page.keyboard.press("ControlOrMeta+z");
  await expect(parked).toHaveAttribute("d", /^M[^M]*$/);
  await page.keyboard.press("z");
  await expect(parked).toHaveCount(0);
  await page.keyboard.press("z");
  await expect(page.locator("lf-option[selected]")).toHaveAttribute("id", "opt-a");
  expect((await served.readEvents()).length).toBe(picked);

  // The anchored comment box's controls and fresh post-reload history baseline.
  await strokeOver(page, heading);
  await strokeOver(page, heading, other);
  await expect(field).toHaveJSProperty("value", "Here.");

  await page.reload();
  await waitUntilReady(page);
  await expect(field).toHaveJSProperty("value", "Here.");
  await expect(tile).toHaveAttribute("aria-label", "Inspect drawing, 2 strokes");
  await field.focus();
  await page.keyboard.press("ControlOrMeta+z");
  await expect(tile).toHaveAttribute("aria-label", "Inspect drawing, 2 strokes");
  await expect(field).toHaveJSProperty("value", "Here.");
  await page.getByRole("button", { name: "Undo last stroke" }).click();
  await expect(tile).toHaveAttribute("aria-label", "Inspect drawing, 1 stroke");
  await page.getByRole("button", { name: "Remove drawing" }).click();
  await expect(tile).toHaveCount(0);
  await expect(page.locator(".lf-drawing-mark")).toHaveCount(0);
  await expect(field).toBeFocused();
  await page.keyboard.press("ControlOrMeta+z");
  await expect(tile).toHaveAttribute("aria-label", "Inspect drawing, 1 stroke");
  await expect(pending).toHaveAttribute("d", /^M[^M]*$/);
  await page.keyboard.press("ControlOrMeta+Shift+Z");
  await expect(tile).toHaveCount(0);
  await expect(page.locator(".lf-drawing-mark")).toHaveCount(0);
  await sending(page, "the words without their drawing", () =>
    page.keyboard.press("ControlOrMeta+Enter"),
  );
  const event = (await served.readEvents()).at(-1)!;
  expect(event["text"]).toBe("Here.");
  expect("drawing" in event).toBe(false);
});

test("strokes join one drawing until it is sent and Escape leaves", async ({
  page,
  serve,
}) => {
  const served = await serve(TARGETS_PAGE);
  await openPage(page, served.url);
  const prose = page.locator("#prose");
  await drawOver(page, prose);
  const pending = page.locator(`${PENDING} path`);
  const parked = page.locator(`${PARKED} path`);
  await expect(pending).toHaveCount(1);
  const field = page.locator(FIELD);
  await expect(field).toBeFocused();
  await expect(page.locator("html")).toHaveAttribute("data-lf-draw-mode", "");

  // Begun over another element, the stroke still belongs to the prose drawing.
  const start = await strokeOver(page, page.locator("#fig"), FIGURE_EDGE_STROKE);
  const origin = await boxOf(prose);
  await expect(pending).toHaveAttribute("d", /^M[^M]*M[^M]*$/);
  await expect(field).toBeFocused();
  await writeField(field, "All of these.");

  // Escape puts the box away and keeps its draft, ink and all; the next stroke joins it.
  await page.keyboard.press("Escape");
  await expect(pending).toHaveCount(0);
  await expect(parked).toHaveAttribute("d", /^M[^M]*M[^M]*$/);
  await expect(page.locator("html")).toHaveAttribute("data-lf-draw-mode", "");
  await strokeOver(page, page.locator("#fig"), [
    [0.3, 0.3],
    [0.5, 0.7],
    [0.7, 0.3],
  ]);
  await expect(pending).toHaveAttribute("d", /^M[^M]*M[^M]*M[^M]*$/);
  await expect(field).toBeFocused();
  await expect(field).toHaveJSProperty("value", "All of these.");
  await sending(page, "the three-stroke drawing", () =>
    page.keyboard.press("ControlOrMeta+Enter"),
  );

  const event = (await served.readEvents()).at(-1)!;
  expect(event["anchor"]).toEqual({ element: "prose" });
  expect(event["text"]).toBe("All of these.");
  const [first, second, third] = (event["drawing"] as DrawingPayload).strokes;
  expect(Math.min(first!.length, second!.length, third!.length)).toBeGreaterThanOrEqual(
    2,
  );
  expectNearArray(second![0]!, [start[0] - origin.x, start[1] - origin.y], 0.5);
  await expect(
    page.locator(`${POSTED}[data-lf-thread="${String(event["id"])}"] path`),
  ).toHaveAttribute("d", /^M[^M]*M[^M]*M[^M]*$/);

  // The sent draft holds no drawing any more, so the next stroke starts one.
  await expect(page.locator("html")).toHaveAttribute("data-lf-draw-mode", "");
  await strokeOver(page, page.locator("#fig"), FIGURE_EDGE_STROKE);
  await expect(pending).toHaveCount(1);
  await expect(pending).toHaveAttribute("d", /^M[^M]*$/);
  await expect(field).toBeFocused();

  await page.keyboard.press("Escape");
  await expect(pending).toHaveCount(0);
  await expect(parked).toHaveCount(1);
  await expect(page.locator("html")).toHaveAttribute("data-lf-draw-mode", "");
  await page.keyboard.press("Escape");
  await expect(page.locator("html")).not.toHaveAttribute("data-lf-draw-mode", "");
  await expect(page.locator(".lf-live")).toContainText("Draw mode off");
  await expect(parked).toHaveAttribute("d", /^M[^M]*$/);

  // A new Draw mode session shows the parked draft and draws into it.
  await page.keyboard.press("w");
  await expect(parked).toHaveAttribute("d", /^M[^M]*$/);
  await page.keyboard.press("w");
  await drawOver(page, page.locator("#fig"), [
    [0.3, 0.3],
    [0.5, 0.7],
    [0.7, 0.3],
  ]);
  await expect(pending).toHaveAttribute("d", /^M[^M]*M[^M]*$/);
  await expect(parked).toHaveCount(0);
});

test("a drawing is pictured in the window it was drawn in", async ({
  browser,
  isolatedSession,
  serve,
}) => {
  test.slow();
  const served = await serve(SWATCH_PAGE);
  const page = await browser.newPage({
    colorScheme: "dark",
    viewport: { width: 800, height: 600 },
  });
  await openPage(page, served.url);
  await page.locator("#pane").evaluate((pane) => {
    pane.scrollTop = pane.scrollHeight;
  });
  await rendered(page);
  const swatch = page.locator("#swatch");
  await drawOver(page, swatch, BAND_STROKE);
  await sending(page, "the drawing on the swatch", () =>
    page.keyboard.press("ControlOrMeta+Enter"),
  );
  const event = (await served.readEvents()).at(-1)!;
  expect(event["anchor"]).toEqual({ element: "swatch" });
  const eventId = String(event["id"]);
  const ink = page.locator(`${POSTED}[data-lf-thread="${eventId}"] path`);
  const inkRgb = parseRgb(await ink.evaluate((path) => getComputedStyle(path).stroke));

  await page.setViewportSize({ width: 1200, height: 900 });
  await served.publish(2, SWATCH_PAGE.replace("50vw", "25vw"), "Narrow the swatch");
  const drawing = event["drawing"] as DrawingPayload;
  const [boxWidth, boxHeight] = drawing.box;
  // A later drawing on the same swatch, just above the band and inside the crop.
  served.appendEvent({
    kind: "comment",
    author: "user",
    revision: event["revision"],
    anchor: event["anchor"],
    drawing: {
      ...drawing,
      strokes: [
        [
          [0.3 * boxWidth, 0.78 * boxHeight],
          [0.7 * boxWidth, 0.78 * boxHeight],
        ],
      ],
    },
  });

  const pictured = JSON.parse(
    await runLeaf(["page", "picture", served.pageDir, eventId], isolatedSession.env),
  ) as { file: string };
  const pngBase64 = fs.readFileSync(pictured.file).toString("base64");

  const analysis = await page.evaluate(
    async ([b64, inkColor]) => {
      const bytes = Uint8Array.from(atob(b64), (c) => c.charCodeAt(0));
      const bitmap = await createImageBitmap(new Blob([bytes], { type: "image/png" }));
      const canvas = Object.assign(document.createElement("canvas"), {
        width: bitmap.width,
        height: bitmap.height,
      });
      const ctx = canvas.getContext("2d")!;
      ctx.drawImage(bitmap, 0, 0);
      bitmap.close();
      const { width, height } = canvas;
      const { data } = ctx.getImageData(0, 0, width, height);

      const where = ([r, g, b]: readonly [number, number, number]) => {
        let [x0, y0, x1, y1] = [width, height, -1, -1];
        for (let y = 0; y < height; y += 1) {
          for (let x = 0; x < width; x += 1) {
            const i = (y * width + x) * 4;
            if (
              Math.abs(data[i]! - r) <= 8 &&
              Math.abs(data[i + 1]! - g) <= 8 &&
              Math.abs(data[i + 2]! - b) <= 8
            ) {
              if (x < x0) x0 = x;
              if (y < y0) y0 = y;
              if (x + 1 > x1) x1 = x + 1;
              if (y + 1 > y1) y1 = y + 1;
            }
          }
        }
        return x1 < 0 ? null : ([x0, y0, x1, y1] as const);
      };

      const cornerAt = (2 * width + 2) * 4;
      const cornerSum = data[cornerAt]! + data[cornerAt + 1]! + data[cornerAt + 2]!;
      return {
        width,
        height,
        green: where([0, 200, 0]),
        band: where([0, 0, 220]),
        drawn: where(inkColor),
        cornerSum,
      };
    },
    [pngBase64, inkRgb] as const,
  );

  expect(analysis.green, JSON.stringify(analysis)).not.toBeNull();
  expect(analysis.band, JSON.stringify(analysis)).not.toBeNull();
  expect(analysis.drawn, JSON.stringify(analysis)).not.toBeNull();
  const green = analysis.green!;
  const band = analysis.band!;
  const drawn = analysis.drawn!;
  // Only this comment's ink: the later drawing above the band is not painted.
  expect(drawn[1], JSON.stringify({ drawn, band })).toBeGreaterThanOrEqual(band[1]);
  // 50vw of the 800px window the drawing was made in, on revision 1.
  expectNear(green[2] - green[0], 400, 2);
  expect(analysis.width).toBeLessThan(800);
  expect(analysis.height).toBeLessThan(600);
  // The band is 16% of the 600px swatch, and the ink crosses it where it was drawn.
  const [bandWidth, bandHeight] = [band[2] - band[0], band[3] - band[1]];
  expectNear(bandHeight, 96, 2);
  const [[left, low], [, high], [right]] = BAND_STROKE;
  const bandTop = 0.84;
  expectNear((drawn[0] - band[0]) / bandWidth, left, 0.03);
  expectNear((drawn[2] - band[0]) / bandWidth, right, 0.03);
  expectNear((drawn[1] - band[1]) / bandHeight, (high - bandTop) / (1 - bandTop), 0.05);
  expectNear((drawn[3] - band[1]) / bandHeight, (low - bandTop) / (1 - bandTop), 0.05);
  // Drawn in the dark scheme: the page beside the swatch is dark.
  expect(analysis.cornerSum).toBeLessThan(200);

  const missing = await execLeaf(
    ["page", "picture", served.pageDir, "nope"],
    isolatedSession.env,
  );
  expect(missing.exitCode).not.toBe(0);
  expect(missing.stdout + missing.stderr).toContain("no message nope");

  const lost = served.appendEvent({
    kind: "comment",
    author: "user",
    revision: event["revision"],
    anchor: { element: "gone" },
    drawing: event["drawing"],
  });
  const unresolved = await execLeaf(
    ["page", "picture", served.pageDir, lost.id],
    isolatedSession.env,
  );
  expect(unresolved.exitCode).not.toBe(0);
  expect(unresolved.stdout + unresolved.stderr).toContain(
    "its element #gone does not resolve",
  );
});
