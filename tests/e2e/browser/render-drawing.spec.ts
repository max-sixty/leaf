/** Drawing-comment browser journeys: native visual frames, transforms, clipping,
 *  word capture, multi-touch, chrome isolation, drafts, and replay. */
import fs from "node:fs";
import path from "node:path";
import { type Browser, devices, type Locator, type Page } from "playwright/test";
import type * as RenderDrawing from "../../in_page/render_drawing.ts";
import {
  type Box,
  boxOf,
  center,
  cursorAt,
  DEFAULT_STROKE,
  dispatchPaste,
  drawOver,
  modeExit,
  openDevtools,
  openPanelThread,
  openThreads,
  PANEL_THREAD,
  pasteImage,
  type Point,
  storedDrafts,
  textField,
  writeField,
} from "../harness/actions.ts";
import { expect, test } from "../harness/fixtures.ts";
import { inPage } from "../harness/in-page.ts";
import { TARGETS_PAGE } from "../harness/pages.ts";
import {
  leafPage,
  LONG_PAGE,
  type ServedPage,
  type ServeFixture,
} from "../harness/serve.ts";
import {
  expectNear,
  expectNearArray,
  holdRoutes,
  openPage,
  PANEL,
  panelControl,
  panelSettled,
  pressDraftControl,
  readTraffic,
  rendered,
  resized,
  sending,
  told,
  waitForRevision,
  waitUntilReady,
  wordBox,
} from "../harness/waits.ts";
import {
  BOX as FIELD,
  chooseCommentTarget,
  SAMPLE_PNG,
  solidPng,
} from "./drafts/helpers.ts";
import {
  type DrawingPayload,
  expectDrawMode,
  MAP_CHOICE_PAGE,
  markBox,
  markRelation,
  pressed,
  sendDrawing,
  strokeOver,
  SWATCH_PAGE,
  trace,
} from "./drawing-helpers.ts";
import { THREAD_DIFF_PAGE } from "./threads/support.ts";

test.use({ watchShifts: false });

const renderDrawing = inPage<typeof RenderDrawing>("tests/in_page/render_drawing.js");
const DESIGN_LEGEND = ".lf-legend-box";
const PENDING = ".lf-drawing-pending";
const POSTED = ".lf-drawing-posted";
const MARK = ".lf-drawing-mark";
const DRAFT_SUBMIT =
  ".lf-anchored-comment-box-draft .lf-compose-field .lf-compose-submit";

const NATIVE_FRAME_PAGE = leafPage(
  "anonymous visual frames",
  '<h1 id="title">Sketches</h1><figure id="visuals">' +
    '<svg viewBox="20 30 400 160"><path d="M20 110 H420" stroke="blue" /></svg>' +
    '<svg viewBox="20 30 400 160"><path d="M20 110 H420" stroke="red" /></svg>' +
    "<figcaption>Two independently framed sketches.</figcaption></figure>",
  {
    head: "<style>#visuals {width:80vw;margin:0} #visuals svg {display:block;width:100%;height:auto}</style>",
  },
);
const cutList = (part: string, other = "Side panel", lead = "") =>
  leafPage(
    "cut list",
    `<h1 id="title">Cut list</h1>${lead}<table id="cuts">` +
      `<tr id="side"><td>${other}</td><td>720 mm</td></tr>` +
      `<tr id="plinth"><td>${part}</td><td>560 mm</td></tr></table><p id="end">End.</p>`,
  );
const DATA_REVISION_DIFF_PAGE = leafPage(
  "data revision drawing",
  '<h1 id="title">Review</h1><lf-diff id="drawing-diff" source="drawing-patch"></lf-diff>',
);
const DATA_REVISION_DIFF =
  'diff --git a/review.py b/review.py\n--- a/review.py\n+++ b/review.py\n@@ -1,2 +1,2 @@\n def route():\n-    return "courtyard"\n+    return "terrace"\n';
const UPDATED_DATA_REVISION_DIFF = DATA_REVISION_DIFF.replace("courtyard", "cloister");
const WORDS_PAGE = leafPage(
  "drawn words",
  '<h1 id="t">Words</h1><p id="line">Alpha bravo charlie delta echo foxtrot golf.</p>' +
    `<p id="para">Arrow ${"lorem ipsum dolor sit amet ".repeat(20)}target.</p>` +
    `<div id="pit">${"buried ".repeat(80)}</div><p id="under">India juliet kilo.</p>`,
  { head: "<style>#pit { height: 2em; overflow: hidden }</style>" },
);
const CLIPPED_DRAWING_PAGE = leafPage(
  "drawing clips",
  '<h1 id="title">Inspect a captured detail</h1><div id="viewport"><div id="pixels">Captured pixels</div></div>',
  {
    head:
      "<style>#viewport { width: 360px; height: 200px; overflow: hidden; }" +
      "#pixels { width: 360px; height: 200px; background: var(--lf-paper); }</style>",
  },
);

const secondRingPage = (first: string) =>
  leafPage(
    "second rings",
    `<h1 id="title">Planting</h1>${first}<p id="row">Molinia, planted in autumn.</p>`,
    {
      head:
        "<style>#row { margin-top: 280px } .card { width: 240px; overflow: hidden; border-radius: 12px }" +
        ".card img { display: block; width: 100%; height: 90px }" +
        ".sideways { overflow-x: auto } #wide { width: 200vw }</style>",
    },
  );

async function openServed(page: Page, serve: ServeFixture, html: string) {
  const served = await serve(html);
  await openPage(page, served.url);
  return served;
}

async function lastEvent(served: ServedPage) {
  const events = await served.readEvents();
  expect(events.length).toBeGreaterThan(0);
  return events.at(-1)!;
}

async function expectEmptyAt(page: Page, x: number, y: number) {
  const hit = await page.evaluate(
    ([px, py]) => {
      const el = document.elementFromPoint(px, py);
      return { tag: el?.tagName ?? "", item: el?.closest("main > *")?.id ?? "" };
    },
    [x, y] as const,
  );
  expect(["HTML", "BODY", "MAIN"]).toContain(hit.tag);
  expect(hit.item).toBe("");
}

async function strike(page: Page, selector: string, words: string, below?: number) {
  const b = await wordBox(page.locator(selector), words);
  const y = b.y + (below === undefined ? b.height / 2 : b.height + below);
  await trace(page, [
    [b.x + 2, y],
    [b.x + b.width / 2, y],
    [b.x + b.width - 2, y],
  ]);
}

const nativeInkStart = (page: Page, selector: string, mark = PENDING) =>
  page.evaluate(
    ([sel, m]) => {
      const svg = document.querySelector<SVGSVGElement>(sel)!;
      const p = document.querySelector<SVGPathElement>(`${m} path`)!;
      const pt = p
        .getPointAtLength(0)
        .matrixTransform(p.getScreenCTM()!)
        .matrixTransform(svg.getScreenCTM()!.inverse());
      return [pt.x, pt.y] as const;
    },
    [selector, mark] as const,
  );

const screenPathStart = (page: Page, selector: string) =>
  page.evaluate((sel) => {
    const p = document.querySelector<SVGPathElement>(sel)!;
    const pt = p.getPointAtLength(0).matrixTransform(p.getScreenCTM()!);
    return [pt.x, pt.y] as const;
  }, selector);

function diffBounds(page: Page, shown: Buffer, bare: Buffer, cssW: number) {
  return page.evaluate(
    async ([a64, b64, w]) => {
      const dec = async (s: string) => {
        const bm = await createImageBitmap(
          new Blob([Uint8Array.from(atob(s), (c) => c.charCodeAt(0))], {
            type: "image/png",
          }),
        );
        const c = Object.assign(document.createElement("canvas"), {
          width: bm.width,
          height: bm.height,
        });
        const ctx = c.getContext("2d")!;
        ctx.drawImage(bm, 0, 0);
        bm.close();
        return {
          w: c.width,
          h: c.height,
          d: ctx.getImageData(0, 0, c.width, c.height).data,
        };
      };
      const [a, b] = await Promise.all([dec(a64), dec(b64)]);
      let [x0, y0, x1, y1] = [a.w, a.h, -1, -1];
      for (let y = 0; y < a.h; y += 1) {
        for (let x = 0; x < a.w; x += 1) {
          const i = (y * a.w + x) * 4;
          if (
            a.d[i] !== b.d[i] ||
            a.d[i + 1] !== b.d[i + 1] ||
            a.d[i + 2] !== b.d[i + 2]
          ) {
            x0 = Math.min(x0, x);
            y0 = Math.min(y0, y);
            x1 = Math.max(x1, x);
            y1 = Math.max(y1, y);
          }
        }
      }
      const s = a.w / w;
      return x1 < 0 ? null : ([x0 / s, y0 / s, (x1 + 1) / s, (y1 + 1) / s] as const);
    },
    [shown.toString("base64"), bare.toString("base64"), cssW] as const,
  );
}

async function openMobileDraw(browser: Browser, serve: ServeFixture, html: string) {
  const served = await serve(html);
  const page = await browser.newPage({
    viewport: { width: 390, height: 844 },
    hasTouch: true,
    isMobile: true,
  });
  await openPage(page, served.url);
  await page.keyboard.press("w");
  await expectDrawMode(page);
  const cdp = await openDevtools(page);
  const touch = (
    type: "touchStart" | "touchMove" | "touchEnd",
    ...pts: readonly (readonly [number, Point])[]
  ) =>
    cdp.send("Input.dispatchTouchEvent", {
      type,
      touchPoints: pts.map(([id, [x, y]]) => ({ x, y, id })),
    });
  return { page, touch };
}

test("a drawing uses its anonymous SVG inside its semantic figure", async ({
  page,
  serve,
}) => {
  const served = await openServed(page, serve, NATIVE_FRAME_PAGE);
  const secondSel = "#visuals svg:nth-of-type(2)";
  const second = page.locator(secondSel);
  const pressedInView = async (point: Point, left: number, top: number) => {
    const b = await boxOf(second);
    const [x, y] = pressed(b, point);
    return [
      left + ((x - b.x) * 400) / b.width,
      top + ((y - b.y) * 160) / b.height,
    ] as const;
  };

  await drawOver(page, second);
  const start = await nativeInkStart(page, secondSel);
  expectNearArray(start, await pressedInView(DEFAULT_STROKE[0], 20, 30), 0.03);

  await renderDrawing.call("panTo", second, "50 50 400 160");
  await rendered(page);
  expectNearArray(await nativeInkStart(page, secondSel), start, 0.03);

  await page.locator("#visuals").evaluate((el) => {
    el.querySelector("figcaption")!.textContent += " Longer caption.".repeat(20);
    const chrome = document.createElement("aside");
    chrome.dataset["lfRuntime"] = "";
    el.prepend(chrome);
  });
  await page.setViewportSize({ width: 680, height: 720 });
  await rendered(page);
  expectNearArray(await nativeInkStart(page, secondSel), start, 0.03);

  const moved = DEFAULT_STROKE.map(
    ([x, y]) => [x - 30 / 400, y - 20 / 160] as const,
  ) as [Point, Point, Point];
  await strokeOver(page, second, moved);
  const again = await pressedInView(moved[0], 50, 50);
  await sendDrawing(page, "the second anonymous sketch");
  const event = await lastEvent(served);
  const drawing = event["drawing"] as DrawingPayload;
  expect(event["anchor"]).toEqual({ element: "visuals" });
  expect(drawing.box).toEqual([400, 160]);
  expect(drawing.frame).toEqual({
    root: "figure",
    path: [{ tag: "svg", index: 1, siblings: 3 }],
  });
  expectNearArray(drawing.strokes[0]![0]!, start, 0.03);
  expectNearArray(drawing.strokes[1]![0]!, again, 0.03);

  await page.reload({ waitUntil: "load" });
  await waitUntilReady(page);
  const posted = `${POSTED}[data-lf-thread="${String(event["id"])}"]`;
  expectNearArray(await nativeInkStart(page, secondSel, posted), start, 0.03);
});

for (const change of ["remove", "insert"] as const) {
  test(`a missing native frame cannot retarget another SVG (${change})`, async ({
    page,
    serve,
  }) => {
    await openServed(page, serve, NATIVE_FRAME_PAGE);
    await drawOver(page, page.locator("#visuals svg").nth(1));
    await expect(page.locator(PENDING)).toHaveCount(1);
    const before = await markBox(page, PENDING);
    await page.locator("#visuals").evaluate((el, mode) => {
      const svg = el.querySelectorAll("svg")[1]!;
      if (mode === "remove") svg.remove();
      else el.prepend(svg.cloneNode(true));
    }, change);
    await page.setViewportSize({ width: 1000, height: 720 });
    await rendered(page);
    await expect(page.locator(PENDING)).toHaveCount(0);
    await expect(page.locator(".lf-drawing-parked")).toHaveCount(1);
    const after = await markBox(page, ".lf-drawing-parked");
    expectNearArray([after.width, after.height], [before.width, before.height], 0.03);
    await page.getByRole("button", { name: "Remove drawing" }).click();
    await expect(page.locator(MARK)).toHaveCount(0);
  });
}

test("native image frames follow object-fit and object-position", async ({
  page,
  serve,
}) => {
  const source =
    "data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' width='400' height='100'%3E%3Cpath d='M0 50H400' stroke='red'/%3E%3C/svg%3E";
  const served = await openServed(
    page,
    serve,
    leafPage(
      "positioned image",
      `<h1 id="title">Image</h1><figure id="visuals"><img src="${source}" alt="Horizontal reference line"></figure>`,
      {
        head:
          "<style>#visuals {margin:0;width:80vw} #visuals img {display:block;width:100%;height:400px;" +
          "object-fit:contain;object-position:calc(100% - 10px) calc(100% - 20px)}</style>",
      },
    ),
  );
  const image = page.locator("#visuals img");
  await image.evaluate((el: HTMLImageElement) => el.decode());
  const box = await boxOf(image);
  const [x, y] = [Math.round(box.x + 100), Math.round(box.y + 100)];
  await page.mouse.move(x, y);
  await page.keyboard.press("w");
  await trace(page, [
    [x, y],
    [x + 50, y + 10],
  ]);
  await expect(page.locator(PENDING)).toHaveCount(1);
  await page.setViewportSize({ width: 680, height: 720 });
  await rendered(page);
  const current = await boxOf(image);
  const relation = await markRelation(page, PENDING, "#visuals img");
  const [oldScale, newScale] = [box.width / 400, current.width / 400];
  const localX = (x - box.x + 10) / oldScale;
  const localY = (y - box.y - (400 - 100 * oldScale - 20)) / oldScale;
  expectNearArray(
    relation.slice(0, 2),
    [localX * newScale - 10, localY * newScale + 400 - 100 * newScale - 20],
    0.03,
  );
  await sendDrawing(page, "the positioned image");
  const drawing = (await lastEvent(served))["drawing"] as DrawingPayload;
  expect(drawing.box).toEqual([400, 100]);
  expect(drawing.frame?.path).toEqual([{ tag: "img", index: 0, siblings: 1 }]);
});

test(
  "native frames resolve CSS positions in supported engines",
  { tag: ["@firefox", "@webkit"] },
  async ({ page, serve }) => {
    const source =
      "data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' width='400' height='100'%3E%3C/svg%3E";
    await openServed(
      page,
      serve,
      leafPage(
        "Native offsets",
        `<h1>Offsets</h1><img id="pixels" src="${source}" alt="Reference" style="width:300px;height:200px">`,
      ),
    );
    const results = await renderDrawing.call("frames", page.locator("#pixels"));
    expect(results.length).toBeGreaterThan(0);
    for (const r of results) {
      const cover = r.fit === "cover";
      const [fx, fy] = cover ? [-500, 0] : [0, 125];
      const expected = r.position.startsWith("min")
        ? [Math.min(fx, 30), Math.max(0, fy - 20)]
        : r.position.startsWith("clamp")
          ? [Math.max(10, Math.min(fx / 2, 30)), Math.max(-20, Math.min(fy / 2, 20))]
          : [fx - 10, fy - 20];
      expectNearArray(r.origin, expected, 0.03, r);
      expectNearArray(r.scale, cover ? [2, 2] : [0.75, 0.75], 1e-6, r);
      expect(r.size).toEqual([400, 100]);
      expect(r.repeatMutations).toBe(0);
    }
  },
);

for (const change of ["wrap", "grow"] as const) {
  test(`drawing ink keeps its coordinates when its target changes size (${change})`, async ({
    page,
    serve,
  }) => {
    await openServed(page, serve, WORDS_PAGE);
    const line = page.locator("#line");
    await line.evaluate((el: HTMLElement) => {
      const range = document.createRange();
      range.selectNodeContents(el);
      el.style.width = `${range.getBoundingClientRect().width + 0.5}px`;
    });
    const drawnAt = await boxOf(line);
    await drawOver(page, line);
    await expect(page.locator(PENDING)).toHaveCount(1);
    const relation = await markRelation(page, PENDING, "#line");
    await line.evaluate((el: HTMLElement, mode) => {
      if (mode === "wrap")
        el.style.width = `${Number.parseFloat(el.style.width) - 1}px`;
      else el.style.paddingBottom = "40px";
    }, change);
    await rendered(page);
    expect((await boxOf(line)).height).toBeGreaterThan(drawnAt.height + 10);
    expectNearArray(await markRelation(page, PENDING, "#line"), relation, 0.02);
  });
}

test("a drawing says the words it stands over and the box it was drawn in", async ({
  page,
  serve,
}) => {
  const served = await openServed(page, serve, WORDS_PAGE);
  const line = page.locator("#line");
  await line.scrollIntoViewIfNeeded();
  const start = await wordBox(line, "bravo charlie");
  await page.mouse.move(start.x + 2, start.y + start.height / 2);
  await page.keyboard.press("w");
  await expectDrawMode(page);
  const field = page.locator(FIELD);

  const sent = async (what: string) => {
    await expect(field).toBeFocused();
    await sending(page, what, () => field.press("ControlOrMeta+Enter"));
    await page.keyboard.press("Escape");
    await expect(page.locator(".lf-margin-preview")).toBeHidden();
    return lastEvent(served);
  };

  await strike(page, "#line", "bravo charlie");
  await expect(field).toBeFocused();
  await strike(page, "#line", "foxtrot");
  await expect(page.locator(`${PENDING} path`)).toHaveAttribute("d", /^M[^M]*M[^M]*$/);
  const firstEvent = await sent("the drawing over two runs of words");
  expect(firstEvent["anchor"]).toEqual({ element: "line" });
  const firstDrawing = firstEvent["drawing"] as DrawingPayload;
  expect(firstDrawing.strokes).toHaveLength(2);
  expect(firstDrawing.excerpt).toBe("bravo charlie delta echo foxtrot");
  const lineBox = await boxOf(line);
  expectNearArray(firstDrawing.box, [lineBox.width, lineBox.height], 0.01);

  await strike(page, "#line", "delta", 3);
  expect(((await sent("the underline"))["drawing"] as DrawingPayload).excerpt).toBe(
    "delta",
  );

  const para = page.locator("#para");
  await para.scrollIntoViewIfNeeded();
  const whole = (await para.innerText()).split(/\s+/).filter(Boolean).join(" ");
  const first = await wordBox(para, "Arrow");
  const paraBox = await boxOf(para);
  expect(paraBox.height, "the paragraph must wrap").toBeGreaterThan(3 * first.height);
  await trace(page, [
    [first.x + 2, first.y + first.height / 2],
    [paraBox.x + paraBox.width - 2, paraBox.y + paraBox.height - first.height / 2],
  ]);
  const capture = ((await sent("the arrow"))["drawing"] as DrawingPayload).excerpt;
  expect(typeof capture).toBe("string");
  expect(capture!.startsWith("Arrow ")).toBe(true);
  expect(whole.startsWith(capture!.replace(/…$/, ""))).toBe(true);

  await page.locator("#under").scrollIntoViewIfNeeded();
  expect(
    await page.evaluate(() => {
      const under = document.querySelector("#under")!.getBoundingClientRect();
      const rows = document.createRange();
      rows.selectNodeContents(document.querySelector("#pit")!);
      return [...rows.getClientRects()].some(
        (r) => r.bottom > under.top && r.top < under.bottom,
      );
    }),
    "the control: a hidden row must share the ring's coordinates",
  ).toBe(true);
  const u = await boxOf(page.locator("#under"));
  await trace(page, [
    [u.x + 2, u.y + 2],
    [u.x + u.width - 2, u.y + 2],
    [u.x + u.width - 2, u.y + u.height - 2],
    [u.x + 2, u.y + u.height - 2],
    [u.x + 2, u.y + 4],
  ]);
  expect(
    ((await sent("the ring under cut-away rows"))["drawing"] as DrawingPayload).excerpt,
  ).toBe("India juliet kilo.");
});

test("an active stroke keeps its start when its pane scrolls", async ({
  page,
  serve,
}) => {
  await openServed(page, serve, SWATCH_PAGE);
  await page.locator("#pane").evaluate((el) => {
    el.scrollTop = 600;
  });
  await rendered(page);
  const swatch = page.locator("#swatch");
  const box = await boxOf(swatch);
  const [x, y] = [box.x + 40, box.y + 50];
  await page.mouse.move(x, y);
  await page.keyboard.press("w");
  await page.mouse.down();
  await page.mouse.move(x + 50, y + 10);
  await expect(page.locator(".lf-drawing-active")).toHaveCount(1);
  const readStart = async () => {
    const [px, py] = await screenPathStart(page, ".lf-drawing-active path");
    const rect = await boxOf(swatch);
    return [px - rect.x, py - rect.y] as const;
  };
  const before = await readStart();
  await page.locator("#pane").evaluate((el) => {
    el.scrollTop += 30;
  });
  await rendered(page);
  expectNear((await boxOf(swatch)).y, box.y - 30, 0.02);
  await page.mouse.move(x + 70, y + 20);
  await rendered(page);
  expectNearArray(await readStart(), before, 0.02);
  await page.mouse.up();
});

test("a keyboard send reaches Send while the stroke still owes its press", async ({
  page,
  serve,
}) => {
  const served = await openServed(page, serve, TARGETS_PAGE);
  const [x, y] = [40, Math.min(page.viewportSize()!.height - 80, 420)];
  await expectEmptyAt(page, x, y);
  await page.mouse.move(x, y);
  await page.keyboard.press("w");
  await expectDrawMode(page);
  await page.mouse.down();
  await page.mouse.move(x + 70, y - 60, { steps: 8 });
  await page.mouse.move(x + 130, y + 30, { steps: 8 });
  await page.evaluate(() => {
    const schedule = globalThis.setTimeout;
    const held: TimerHandler[] = [];
    (window as unknown as Record<string, () => boolean>)["__releaseHeldTimers"] =
      () => {
        globalThis.setTimeout = schedule;
        for (const cb of held.splice(0)) schedule(cb, 0);
        return true;
      };
    globalThis.setTimeout = ((cb: TimerHandler, delay?: number, ...rest: unknown[]) =>
      delay
        ? schedule(cb, delay, ...rest)
        : (held.push(cb), -1)) as unknown as typeof setTimeout;
  });
  await page.mouse.up();
  await expect(page.locator(DRAFT_SUBMIT)).toHaveAttribute("aria-disabled", "false");
  // Wait only for the server's answer because applying it needs the held timers.
  const before = (await readTraffic(page)).sends;
  await page.keyboard.press("ControlOrMeta+Enter");
  await expect.poll(async () => (await readTraffic(page)).sends > before).toBe(true);
  await expect.poll(async () => (await readTraffic(page)).answered).toBe(true);
  expect(
    await page.evaluate(() =>
      (window as unknown as Record<string, () => boolean>)["__releaseHeldTimers"]?.(),
    ),
  ).toBe(true);
  const event = await lastEvent(served);
  expect(event["kind"]).toBe("comment");
  expect((event["drawing"] as DrawingPayload).strokes.length).toBeGreaterThan(0);
});

test("a margin start uses the addressable element alongside it as context", async ({
  page,
  serve,
}) => {
  const served = await openServed(page, serve, TARGETS_PAGE);
  const box = await boxOf(page.locator("#prose"));
  const y = box.y + box.height / 2;
  const x = page.viewportSize()!.width - 16;
  await page.evaluate((top) => {
    const hidden = document.createElement("p");
    hidden.id = "hidden-draw-target";
    hidden.dataset["lfProjection"] = "prose";
    hidden.dataset["lfItem"] = "hidden";
    hidden.style.cssText = `position:fixed;left:${innerWidth - 80}px;top:${top - 10}px;width:40px;height:20px;visibility:hidden`;
    document.querySelector("main")!.append(hidden);
  }, y);
  await expectEmptyAt(page, x, y);

  await page.mouse.move(x, y);
  await page.keyboard.press("w");
  await expect(page.locator("[data-lf-aimed]")).toHaveCount(0);
  await trace(
    page,
    [
      [x, y],
      [box.x + box.width * 0.75, y - 30],
      [box.x + box.width * 0.35, y + 20],
    ],
    8,
  );
  await expect(page.locator(FIELD)).toBeFocused();
  await sending(page, "the margin drawing", () =>
    page.locator(DRAFT_SUBMIT).evaluate((b: HTMLElement) => b.click()),
  );
  const event = await lastEvent(served);
  expect(event["anchor"]).toEqual({ element: "prose" });
  expect("text" in event).toBe(false);
  await expect(
    page.locator(`${POSTED}[data-lf-thread="${String(event["id"])}"]`),
  ).toHaveCount(1);
});

test("a click draws nothing and Escape leaves Draw mode", async ({ page, serve }) => {
  const served = await openServed(page, serve, TARGETS_PAGE);
  const target = page.locator("#prose");
  await target.evaluate((el) =>
    el.addEventListener("click", () => {
      (el as HTMLElement).dataset["activated"] = "";
    }),
  );
  const [px, py] = await center(target);
  await page.mouse.move(px, py);
  await page.keyboard.press("w");
  await expect(page.locator(".lf-live")).toContainText("w or Escape exit Draw mode");

  await page.mouse.click(px, py);
  await expectDrawMode(page);
  await expect(page.locator(MARK)).toHaveCount(0);
  await expect(page.locator(FIELD)).toBeHidden();
  expect(await target.getAttribute("data-activated")).toBeNull();
  expect((await lastEvent(served))["kind"]).toBe("version");

  await page.mouse.move(px, py);
  await page.mouse.down();
  await page.keyboard.press("Escape");
  await page.mouse.up();
  await expectDrawMode(page, false);
  await expect(page.locator(".lf-live")).toContainText("Draw mode off");
  expect(await target.getAttribute("data-activated")).toBeNull();
});

test("z in Draw mode takes back the last stroke though its box is away", async ({
  page,
  serve,
}) => {
  await openServed(page, serve, TARGETS_PAGE);
  const ink = page.locator(`${PENDING}, .lf-drawing-parked`);
  await drawOver(page, page.locator("#prose"));
  await expect(ink).toHaveCount(1);
  await expect(page.locator(FIELD)).toBeFocused();
  await page.keyboard.press("Escape");
  await expect(page.locator(FIELD)).toBeHidden();
  await expectDrawMode(page);
  await expect(ink).toHaveCount(1);
  await page.keyboard.press("z");
  await expect(ink).toHaveCount(0);
  await expect(page.locator(".lf-live")).toContainText("Last stroke undone");
  await page.keyboard.press("Escape");
  await expectDrawMode(page, false);
  await expect(page.locator(".lf-live")).toContainText("Draw mode off");
});

for (const [how, write] of [
  ["a tap where Reply stands", (reply: Locator) => reply.tap()],
  ["c on a thread", (reply: Locator) => reply.page().keyboard.press("c")],
  ["Enter on a thread", (reply: Locator) => reply.page().keyboard.press("Enter")],
] as const)
  test(`${how} ends Draw mode and writes the reply`, async ({ browser, serve }) => {
    const { page, touch } = await openMobileDraw(browser, serve, TARGETS_PAGE);
    const box = await boxOf(page.locator("#prose"));
    const [x, y] = [box.x + 20, box.y + box.height / 2];
    await touch("touchStart", [1, [x, y]]);
    for (let n = 1; n < 12; n += 1) await touch("touchMove", [1, [x + 10 * n, y]]);
    await touch("touchEnd");
    await page.locator(FIELD).tap();
    await page.keyboard.type("Too loud");
    await page.keyboard.press("ControlOrMeta+Enter");
    const reply = page.locator('.lf-fp-field leaf-text[name="reply"]');
    await expect(reply).toBeVisible();
    await expect(page.locator(".lf-fp-view[data-lf-thread-view]")).toBeFocused();
    // Sending leaves the mode on, for the next circle.
    await expectDrawMode(page);
    await write(reply);
    await expectDrawMode(page, false);
    await expect(reply).toBeFocused();
    await page.keyboard.type("Thanks");
    await expect(reply).toHaveJSProperty("value", "Thanks");
  });

test("two fingers pan and zoom in Draw mode while one draws", async ({
  browser,
  serve,
}) => {
  const filler = Array.from(
    { length: 8 },
    (_, n) => `<p>Paragraph ${n}. ${"Filler. ".repeat(30)}</p>`,
  ).join("");
  const { page, touch } = await openMobileDraw(
    browser,
    serve,
    TARGETS_PAGE.replace("</main>", `${filler}</main>`),
  );
  const fingers = async (...paths: readonly (readonly Point[])[]) => {
    await touch("touchStart", ...paths.map((p, i) => [i + 1, p[0]!] as const));
    for (let s = 1; s < paths[0]!.length; s += 1) {
      await touch("touchMove", ...paths.map((p, i) => [i + 1, p[s]!] as const));
    }
    await touch("touchEnd");
  };

  const readView = () =>
    page.evaluate(() => ({
      scale: visualViewport!.scale,
      top: visualViewport!.pageTop,
    }));
  const still = await readView();
  const box = await boxOf(page.locator("#prose"));
  const [x, y] = [box.x + 20, box.y + box.height / 2];
  await fingers(Array.from({ length: 12 }, (_, n) => [x + 10 * n, y + 2 * n] as const));
  await expect(page.locator(".lf-live")).toContainText("Drawing captured");
  await expect(page.locator(MARK)).toHaveCount(1);
  expect(await readView()).toEqual(still);

  await fingers(
    Array.from({ length: 12 }, (_, n) => [150, 700 - 30 * n] as const),
    Array.from({ length: 12 }, (_, n) => [240, 700 - 30 * n] as const),
  );
  await page.waitForFunction(
    (minTop) => visualViewport!.pageTop > minTop,
    still.top + 100,
  );
  await expect(page.locator(".lf-drawing-active")).toHaveCount(0);
  await expect(page.locator(MARK)).toHaveCount(1);

  await page.locator(".lf-live").evaluate((live) => {
    const win = window as Window & { __lfSaid?: (string | null)[] };
    win.__lfSaid = [];
    new MutationObserver(() => win.__lfSaid!.push(live.textContent)).observe(live, {
      childList: true,
      characterData: true,
      subtree: true,
    });
  });
  await fingers(
    Array.from({ length: 12 }, (_, n) => [180 - 12 * n, 500] as const),
    Array.from({ length: 12 }, (_, n) => [210 + 12 * n, 500] as const),
  );
  await page.waitForFunction(() => visualViewport!.scale > 1.5);
  await page.waitForFunction(() =>
    (window as Window & { __lfSaid?: (string | null)[] }).__lfSaid?.some((s) =>
      s?.includes("Stroke canceled"),
    ),
  );
  await expect(page.locator(MARK)).toHaveCount(1);
  await expectDrawMode(page);
});

for (const spread of [true, false]) {
  test(`a second finger takes back the stroke the first began (spread=${spread})`, async ({
    browser,
    serve,
  }) => {
    const { page, touch } = await openMobileDraw(browser, serve, TARGETS_PAGE);
    const box = await boxOf(page.locator("#prose"));
    const [x, y] = [box.x + 20, box.y + box.height / 2];
    await touch("touchStart", [1, [x, y]]);
    for (let n = 1; n < 8; n += 1)
      await touch("touchMove", [1, [x + 10 * n, y + 2 * n]]);
    const first: Point = [x + 70, y + 14];
    const second: Point = [first[0] + 40, first[1] + 60];
    await touch("touchStart", [1, first], [2, second]);
    for (let n = 1; n < (spread ? 10 : 1); n += 1) {
      await touch(
        "touchMove",
        [1, [first[0] - 8 * n, first[1] - 8 * n]],
        [2, [second[0] + 8 * n, second[1] + 8 * n]],
      );
    }
    await touch("touchEnd");

    await expect(page.locator(".lf-live")).toContainText("Stroke canceled");
    if (spread) await page.waitForFunction(() => visualViewport!.scale > 1.2);
    await rendered(page);
    await expect(page.locator(MARK)).toHaveCount(0);
    await expect(page.locator(".lf-live")).not.toContainText("Drawing captured");
    await expectDrawMode(page);
  });
}

test("Draw mode leaves chrome controls usable and keeps Design mode separate", async ({
  page,
  serve,
}) => {
  await openServed(page, serve, TARGETS_PAGE);
  await page.keyboard.press("l");
  await expect(page.locator(DESIGN_LEGEND).first()).toBeAttached();
  await expectDrawMode(page, false);
  await page.keyboard.press("l");
  await expect(page.locator(DESIGN_LEGEND)).toHaveCount(0);

  await page.keyboard.press("w");
  const exit = modeExit(page);
  await expect(exit).toBeVisible();
  await page.locator(".lf-fp-icon").click();
  await panelSettled(page, true, "threads");
  await expectDrawMode(page, false);
  await expect(page.locator(MARK)).toHaveCount(0);
  await page.locator(".lf-fp-close").click();
  await panelSettled(page, false);

  await page.keyboard.press("w");
  await expect(exit).toBeVisible();
  await exit.click();
  await expectDrawMode(page, false);
  await openThreads(page);
});

test("Draw mode stands a comment box down and keeps its words", async ({
  page,
  serve,
}) => {
  await openServed(page, serve, LONG_PAGE);
  await resized(page, 1600, 900);
  const passage = page.locator("#p30");
  await passage.scrollIntoViewIfNeeded();
  await passage.click({ clickCount: 3 });
  await page.locator(FIELD).click();
  const box = page.locator(".lf-anchored-comment-box-draft");
  await expect(box).toHaveCount(1);
  await writeField(box.locator("leaf-text"), "held through ink");
  await page.keyboard.press("Shift+Tab");
  await expect(box).toHaveCount(1);
  await page.keyboard.press("w");
  await expectDrawMode(page);
  await expect(box).toHaveCount(0);
  await page.keyboard.press("w");
  await expectDrawMode(page, false);
  await passage.click({ clickCount: 3 });
  await expect(page.locator(FIELD)).toHaveJSProperty("value", "held through ink");
});

test("words selected before a stroke leave the first letters to its comment", async ({
  page,
  serve,
}) => {
  await openServed(page, serve, TARGETS_PAGE);
  await page.locator("#prose").click({ clickCount: 3 });
  await expect(page.locator(FIELD)).toHaveCount(1);
  await drawOver(page, page.locator("#fig"));
  await expect(page.locator(PENDING)).toHaveCount(1);
  await expect(page.locator(FIELD)).toBeFocused();
  await page.keyboard.type("wide");
  await expect(page.locator(FIELD)).toHaveJSProperty("value", "wide");
});

test(
  "words selected while a stroke's comment waits to stand stay selected",
  { tag: "@webkit" },
  async ({ page, serve }) => {
    await openServed(page, serve, TARGETS_PAGE);
    await page.locator("#prose").click({ clickCount: 3 });
    const hides = await page.addStyleTag({
      content: ".lf-anchored-comment-box { display: none !important }",
    });
    await drawOver(page, page.locator("#fig"));
    await expect(page.locator(FIELD)).toHaveCount(1);
    await page.evaluate(() =>
      getSelection()!.selectAllChildren(document.querySelector("#t")!),
    );
    await hides.evaluate((style) => (style as HTMLElement).remove());
    await expect(page.locator(FIELD)).toBeVisible();
    await rendered(page);
    await expect(page.locator(FIELD)).not.toBeFocused();
    expect(await page.evaluate(() => getSelection()!.toString())).toBe("Targets");
  },
);

test("words a long press selects while a comment waits to stand stay selected", async ({
  browser,
  browserName,
  serve,
}) => {
  test.skip(browserName !== "chromium", "only Chromium takes a held touch from a test");
  const context = await browser.newContext(devices["Pixel 7"]);
  const page = await context.newPage();
  await openServed(page, serve, TARGETS_PAGE);
  const hides = await page.addStyleTag({
    content: ".lf-anchored-comment-box { display: none !important }",
  });
  await page.locator("#fig").click({ modifiers: ["Alt"] });
  await expect(page.locator(FIELD)).toHaveCount(1);
  const [x, y] = await center(page.locator("#t"));
  const touch = await context.newCDPSession(page);
  await touch.send("Input.dispatchTouchEvent", {
    type: "touchStart",
    touchPoints: [{ x, y }],
  });
  // The browser selects the words under the finger and takes the touch from the page.
  await page.evaluate(() =>
    getSelection()!.selectAllChildren(document.querySelector("#t")!),
  );
  await touch.send("Input.dispatchTouchEvent", {
    type: "touchCancel",
    touchPoints: [],
  });
  await hides.evaluate((style) => (style as HTMLElement).remove());
  await expect(page.locator(FIELD)).toBeVisible();
  await rendered(page);
  await expect(page.locator(FIELD)).not.toBeFocused();
  expect(await page.evaluate(() => getSelection()!.toString())).toBe("Targets");
});

test("Draw mode leaves an inline thread's reply usable, and writing in it ends the mode", async ({
  page,
  serve,
}) => {
  const served = await serve(THREAD_DIFF_PAGE);
  await served.appendEvent({
    kind: "comment",
    author: "user",
    revision: 1,
    anchor: { element: "cd-q" },
    text: "Can we discuss this line?",
  });
  await openPage(page, served.baseUrl);
  const reply = textField(page, { name: "Reply", exact: true });
  await reply.scrollIntoViewIfNeeded();
  await page.keyboard.press("w");
  await expectDrawMode(page);
  await reply.hover();
  expect(await cursorAt(page, ...(await center(reply)))).not.toBe("crosshair");
  await reply.click();
  await expect(reply).toBeFocused();
  await expectDrawMode(page, false);
  await expect(page.locator(MARK)).toHaveCount(0);
});

const OWN_WORDS_PAGE = leafPage(
  "Terrace",
  '<h1 id="t">Terrace</h1><p id="lede">The long border runs down the south side.</p>' +
    '<lf-group id="q" label="Which layout?"><h2 id="q-h">Which layout?</h2>' +
    '<lf-options id="layout"><lf-option id="straight">Straight</lf-option><lf-option id="arm">Arm</lf-option></lf-options></lf-group>' +
    '<p><label>Notes <input id="notes" value="half" /></label></p>',
);
for (const by of ["mouse", "finger", "keyboard"] as const)
  test.describe(`going to write by ${by}`, () => {
    test.use({ hasTouch: by === "finger" });

    test(
      "in a question's own words ends Draw and leaves the ring's comment as it was",
      { tag: ["@firefox", "@webkit"] },
      async ({ page, serve }) => {
        const served = await openServed(page, serve, OWN_WORDS_PAGE);
        const own = textField(page, { name: "Something else", exact: true });
        const go = async () => {
          if (by === "mouse") await own.click();
          else if (by === "finger") await own.tap();
          else {
            await page.keyboard.press("Escape");
            await page.keyboard.press("q");
            await page.keyboard.press("3");
          }
          await expectDrawMode(page, false);
          await expect(own).toBeFocused();
        };
        await drawOver(page, page.locator("#lede"));
        // After a finger's stroke the box waits for a tap.
        if (by === "finger") await page.locator(FIELD).tap();
        await expect(page.locator(FIELD)).toBeFocused();
        await page.keyboard.type("too plain");
        await go();
        await page.keyboard.type("the arm");
        await expect(own).toHaveJSProperty("value", "the arm");
        await expect(page.locator(`${PENDING}, .lf-drawing-parked`)).toHaveCount(1);

        // Words half written there go on from their end.
        await page.keyboard.press("Escape");
        await drawOver(page, page.locator("#lede"));
        await expect(page.locator(FIELD)).toHaveJSProperty("value", "too plain");
        await go();
        await page.keyboard.type(", wider");
        await sending(page, "the answer", () =>
          page.keyboard.press("ControlOrMeta+Enter"),
        );
        expect(await lastEvent(served)).toMatchObject({ kind: "action" });
        await expect(page.locator("#layout lf-option[data-lf-gen]")).toContainText(
          "the arm, wider",
        );
      },
    );
  });

test("a press on a field in Draw mode writes there, and a drag from it draws", async ({
  page,
  serve,
}) => {
  await openServed(page, serve, OWN_WORDS_PAGE);
  const notes = page.locator("#notes");
  await drawOver(page, notes);
  await expect(page.locator(MARK)).toHaveCount(1);
  await expectDrawMode(page);
  await expect(page.locator(FIELD)).toBeFocused();
  await notes.click();
  await expectDrawMode(page, false);
  await page.keyboard.type(" done");
  await expect(notes).toHaveValue("half done");
});

for (const [mode, says] of [
  ["draw", "Draw"],
  ["design", "Design"],
] as const)
  test(`${says} chosen from the Leaf menu while writing on the page stays on`, async ({
    page,
    serve,
  }) => {
    await openServed(page, serve, OWN_WORDS_PAGE);
    const own = textField(page, { name: "Something else", exact: true });
    for (const box of [own, page.locator("#notes")]) {
      await box.click();
      await page.keyboard.type("so");
      await (await panelControl(page, `command:${mode}.mode.enter`)).click();
      await rendered(page);
      await expect(page.locator(".lf-fp-mode")).toHaveText(says);
      await modeExit(page).click();
      await expect(page.locator(".lf-fp-mode")).toBeHidden();
    }
  });

test("a Send pressed in Draw mode sends the words half written in its box", async ({
  page,
  serve,
}) => {
  await openServed(page, serve, OWN_WORDS_PAGE);
  await writeField(textField(page, { name: "Something else", exact: true }), "the arm");
  await page.keyboard.press("Escape");
  await page.keyboard.press("Escape");
  await page.keyboard.press("w");
  await expectDrawMode(page);
  await sending(page, "the answer", () =>
    page.locator("#layout").getByRole("button", { name: "Answer" }).click(),
  );
  await expectDrawMode(page, false);
  await expect(page.locator("#layout lf-option[data-lf-gen]")).toContainText("the arm");
});

test("Draw mode captures widget controls without answering them", async ({
  page,
  serve,
}) => {
  await openServed(
    page,
    serve,
    leafPage(
      "Drawing over a choice",
      '<lf-group id="route-q" label="Choose a route"><h1 id="route-h">Choose a route</h1>' +
        '<lf-options id="route"><lf-option id="trail">Trail</lf-option><lf-option id="street">Street</lf-option></lf-options></lf-group>',
    ),
  );
  const option = page.locator("#trail");
  const control = option.locator(".lf-pick");
  await control.scrollIntoViewIfNeeded();
  const [px, py] = await center(control);
  await page.mouse.move(px, py);
  await page.keyboard.press("w");
  await page.mouse.click(px, py);
  await expectDrawMode(page);
  expect(await option.getAttribute("selected")).toBeNull();
  await expect(page.locator(MARK)).toHaveCount(0);
  expect(await cursorAt(page, px, py)).toBe("crosshair");
  await strokeOver(page, control);
  await expect(page.locator(MARK)).toHaveCount(1);
  expect(await option.getAttribute("selected")).toBeNull();
});

test("Edit on a draft works in a pointer mode and ends it", async ({ page, serve }) => {
  await openServed(
    page,
    serve,
    leafPage(
      "Drawing beside a document editor",
      '<h1>Review the draft</h1><lf-draft id="draft"><pre>Original words.</pre></lf-draft>',
    ),
  );
  const draft = page.locator("#draft");
  for (const [mode, key, stands] of [
    ["draw", "w", "html[data-lf-draw-mode]"],
    ["design", "l", DESIGN_LEGEND],
  ] as const) {
    await page.keyboard.press(key);
    await expect(page.locator(stands).first()).toBeAttached();
    const edit = draft.getByRole("button", { name: "Edit", exact: true });
    await edit.hover();
    expect(await cursorAt(page, ...(await center(edit)))).not.toBe("crosshair");
    await edit.click();
    await expect(page.locator(FIELD)).toBeHidden();
    const editor = draft.locator("leaf-text");
    await expect(editor).toBeFocused();
    await expect(page.locator(stands)).toHaveCount(0);
    await writeField(editor, `Revised words in ${mode} mode.`);
    await sending(page, `document edit in ${mode} mode`, () =>
      pressDraftControl(page, "save", "draft"),
    );
    await expect(draft.locator(".lf-draft-body")).toHaveText(
      `Revised words in ${mode} mode.`,
    );
  }
});

test("an active stroke re-resolves a replaced target", async ({ page, serve }) => {
  const served = await openServed(page, serve, TARGETS_PAGE);
  const target = page.locator("#prose");
  const box = await boxOf(target);
  const [sx, sy] = [box.x + 30, box.y + box.height / 2];
  await page.mouse.move(sx, sy);
  await page.keyboard.press("w");
  await page.mouse.down();
  await target.evaluate((el) => {
    const next = el.cloneNode(true) as HTMLElement;
    next.dataset["replaced"] = "";
    el.replaceWith(next);
  });
  await page.mouse.move(sx + 120, sy, { steps: 8 });
  await page.mouse.up();

  await expect(page.locator(PENDING)).toHaveCount(1);
  await writeField(page.locator(FIELD), "The replaced target still owns this.");
  await sendDrawing(page, "the replacement drawing");
  const strokes = ((await lastEvent(served))["drawing"] as DrawingPayload).strokes;
  expect(strokes).toHaveLength(1);
  expect(strokes[0]!.length).toBeGreaterThanOrEqual(2);
  expect(
    strokes[0]!.every(([cx, cy]) => typeof cx === "number" && typeof cy === "number"),
  ).toBe(true);
});

for (const late of ["drawing", "text"] as const) {
  test(`ink and words written apart reach both comment boxes (late=${late})`, async ({
    context,
    page: local,
    serve,
  }) => {
    const served = await openServed(local, serve, TARGETS_PAGE);
    const other = await openPage(await context.newPage(), served.url);
    const words = "Leave this paragraph.";
    const draw = (p: Page) => drawOver(p, p.locator("#prose"));
    const typeComment = async (p: Page) => {
      await chooseCommentTarget(p, "#prose");
      await writeField(p.locator(FIELD), words);
    };
    const [first, second] =
      late === "drawing" ? [draw, typeComment] : [typeComment, draw];

    await holdRoutes(local, "**/api/draft", async (held) => {
      await first(local);
      await held;
      await second(other);
      await storedDrafts(other);
    });

    for (const tab of [local, other]) {
      await expect(tab.locator(FIELD)).toHaveJSProperty("value", words);
      await expect(tab.locator(`${PENDING} path`)).toHaveCount(1);
    }
    await other.getByRole("button", { name: "Remove drawing" }).click();
    const records = Object.values(await storedDrafts(other));
    expect(records).toHaveLength(1);
    const record = records[0] as { text?: string; payload?: { drawing?: unknown } };
    expect(record.text).toBe(words);
    expect(record.payload?.drawing).toBeNull();
    await expect(local.locator(`${PENDING} path`)).toHaveCount(0);
  });
}

test("an unsent drawing survives reload before it has words", async ({
  page,
  serve,
}) => {
  const served = await openServed(page, serve, TARGETS_PAGE);
  await drawOver(page, page.locator("#prose"));
  await expect(page.locator(PENDING)).toHaveCount(1);
  await expect(page.locator(FIELD)).toHaveJSProperty("value", "");
  await page.reload({ waitUntil: "load" });
  await waitUntilReady(page);
  await expect(page.locator(PENDING)).toHaveCount(1);
  await expect(page.locator(FIELD)).toBeVisible();
  await expect(page.locator(FIELD)).toHaveJSProperty("value", "");
  expect((await lastEvent(served))["kind"]).toBe("version");
});

test("a drawing can be sent without words", async ({ page, serve }) => {
  const served = await openServed(page, serve, TARGETS_PAGE);
  await drawOver(page, page.locator("#prose"));
  const field = page.locator(FIELD);
  await expect(field).toHaveJSProperty("value", "");
  await expect(field).toBeFocused();
  await expect(page.locator(DRAFT_SUBMIT)).toHaveAttribute("aria-disabled", "false");
  await sendDrawing(page, "the drawing-only comment");
  const event = await lastEvent(served);
  expect(event["kind"]).toBe("comment");
  expect("text" in event).toBe(false);
  expect((event["drawing"] as DrawingPayload).strokes.length).toBeGreaterThan(0);
  const thread = page.getByRole("dialog", { name: /Thread for/ });
  await expect(thread).toBeVisible();
  await expect(thread.locator(".lf-drawing-reference")).toHaveText("Drawing comment");
  await expect(page.locator("#prose")).not.toHaveAttribute("data-lf-mark");
});

test("an inline thread keeps drawing context on the page", async ({ page, serve }) => {
  const served = await serve(THREAD_DIFF_PAGE);
  await served.appendEvent({
    kind: "comment",
    author: "user",
    revision: 1,
    anchor: { element: "cd-q" },
    drawing: {
      strokes: [
        [
          [-20, 74],
          [50, 10],
          [120, 74],
        ],
      ],
      box: [640.5, 96],
      viewport: [1280, 720],
      scheme: "light",
    },
  });
  await openPage(page, served.baseUrl);
  await expect(page.locator("#cd-q .lf-drawing-reference")).toHaveText(
    "Drawing comment",
  );
  await expect(page.locator(POSTED)).toHaveCount(1);
  await expect(page.locator("#cd-q")).not.toHaveAttribute("data-lf-mark");
});

const BAND_STROKE: readonly [Point, Point, Point] = [
  [0.2, 0.4],
  [0.4, 0.4],
  [0.7, 0.4],
];

async function openDataDiff(page: Page, serve: ServeFixture) {
  const served = await serve(DATA_REVISION_DIFF_PAGE);
  await served.setData("drawing-patch", DATA_REVISION_DIFF);
  await openPage(page, served.url);
  await drawOver(
    page,
    page.locator("lf-diff [data-line-type='change-deletion'][data-lf-item]").first(),
  );
  return served;
}

test("an unsent drawing stays where it was when its data revision changes", async ({
  page,
  serve,
}) => {
  const served = await openDataDiff(page, serve);
  await expect(page.locator(PENDING)).toHaveCount(1);
  const before = await markBox(page, PENDING);
  await served.setData("drawing-patch", UPDATED_DATA_REVISION_DIFF);
  await told(page);
  await expect(page.locator(PENDING)).toHaveCount(0);
  await expect(page.locator(".lf-drawing-parked")).toHaveCount(1);
  const after = await markBox(page, ".lf-drawing-parked");
  for (const side of ["x", "width", "height"] as const)
    expectNear(after[side], before[side], 1);
  expectNear(after.y + after.scrollY, before.y + before.scrollY, 1);
  await expect(page.locator(FIELD)).toBeVisible();
  await page.getByRole("button", { name: "Remove drawing" }).click();
  await expect(page.locator(MARK)).toHaveCount(0);
});

test("a posted drawing stands down without a false page reference", async ({
  page,
  serve,
}) => {
  const served = await openDataDiff(page, serve);
  await expect(page.locator(FIELD)).toBeFocused();
  await sendDrawing(page, "the data-anchored drawing");
  await expect(page.locator(POSTED)).toHaveCount(1);
  await served.setData("drawing-patch", UPDATED_DATA_REVISION_DIFF);
  await told(page);
  await expect(page.locator(POSTED)).toHaveCount(0);
  const comments = (await served.readEvents()).filter((e) => e.kind === "comment");
  expect(comments).toHaveLength(1);
  await modeExit(page).click();
  const refs = (await openPanelThread(page, String(comments[0]!["id"]))).locator(
    ".lf-drawing-reference",
  );
  await expect(refs.first()).toHaveText("Drawing comment");
  expect([...new Set(await refs.allTextContents())]).toEqual(["Drawing comment"]);
});

test("a drawing leaves with the version that changes its row, and its thread opens the one it was on", async ({
  page,
  serve,
}) => {
  const served = await serve(cutList("Plinth rail"));
  await openPage(page, served.baseUrl);
  await drawOver(page, page.locator("#plinth"));
  await sendDrawing(page, "the struck row");
  const id = String((await lastEvent(served))["id"]);
  await modeExit(page).click();
  const link = (await openPanelThread(page, id)).locator(".lf-drawing-reference a");
  await expect(link).toHaveText("Drawing comment");
  await link.click();
  await expect(page).toHaveURL(/#plinth$/);
  await rendered(page);
  const before = await markRelation(page, POSTED, "#plinth");

  await served.publish(2, cutList("Plinth rail", "Side panel, oak"), "another row");
  await waitForRevision(page, 2);
  await expect(page.locator(POSTED)).toHaveCount(1);
  const lead = '<p id="lead">Cut these first.</p>';
  await served.publish(3, cutList("Plinth rail", "Side panel, oak", lead), "move it");
  await waitForRevision(page, 3);
  await rendered(page);
  expectNearArray(await markRelation(page, POSTED, "#plinth"), before, 1);

  await served.publish(4, cutList("Leg", "Side panel, oak", lead), "swap the row");
  await waitForRevision(page, 4);
  await expect(page.locator(POSTED)).toHaveCount(0);
  await expect(page.locator(".lf-margin-cluster")).toBeVisible();
  const thread = await openPanelThread(page, id);
  const old = thread.getByRole("link", { name: "See it on version 1" });
  await expect(old).toBeVisible();
  for (let i = 0; i < 20 && !(await old.evaluate((el) => el.matches(":focus"))); i++)
    await page.keyboard.press("Tab");
  await expect(old).toBeFocused();
  await page.keyboard.press("Enter");
  await page.waitForURL(/\/revisions\/r1-.*pin/);
  await waitUntilReady(page);
  await rendered(page);
  await expect(page.locator("#plinth")).toContainText("Plinth rail");
  expectNearArray(await markRelation(page, POSTED, "#plinth"), before, 1);
});

test("a resolved thread's link opens the version with its drawing on it", async ({
  page,
  serve,
}) => {
  const served = await serve(cutList("Plinth rail"));
  await openPage(page, served.baseUrl);
  await drawOver(page, page.locator("#plinth"));
  await sendDrawing(page, "swap this for a leg");
  await modeExit(page).click();
  const drawn = await markRelation(page, POSTED, "#plinth");
  const thread = String((await lastEvent(served))["id"]);
  await served.appendEvent({ kind: "resolve", author: "agent", thread, revision: 1 });
  await told(page);
  await expect(page.locator(POSTED)).toHaveCount(0);

  await served.publish(2, cutList("Leg"), "swap the row");
  await waitForRevision(page, 2);
  const card = await openPanelThread(page, thread);
  await card.getByRole("link", { name: "See it on version 1" }).click();
  await page.waitForURL(/\/revisions\/r1-.*pin#plinth$/);
  await waitUntilReady(page);
  await rendered(page);
  expectNearArray(await markRelation(page, POSTED, "#plinth"), drawn, 1);
});

test("a margin marker marks what a drawing that came off was drawn on", async ({
  page,
  serve,
}) => {
  const served = await serve(cutList("Plinth rail"));
  await openPage(page, served.baseUrl);
  await drawOver(page, page.locator("#plinth"));
  await sendDrawing(page, "the struck row");
  await modeExit(page).click();
  const marker = page.locator(".lf-margin-marker");
  const marked = page.locator("#plinth[data-lf-mark]");
  await marker.hover();
  await rendered(page);
  await expect(marked).toHaveCount(0);
  await page.mouse.move(2, 2);

  await served.publish(2, cutList("Leg"), "swap the row");
  await waitForRevision(page, 2);
  await expect(marked).toHaveCount(0);
  await marker.hover();
  await expect(marked).toHaveCount(1);
  await page.mouse.move(2, 2);
  await expect(marked).toHaveCount(0);
  await marker.focus();
  await expect(marked).toHaveCount(1);
});

test("a drawing leaves with the version that draws its picture's file again", async ({
  page,
  serve,
}) => {
  const chart = (height: number) =>
    '<svg xmlns="http://www.w3.org/2000/svg" width="400" height="200">' +
    `<rect width="80" height="${height}"/></svg>`;
  const html = leafPage(
    "sales",
    '<h1 id="title">Sales</h1><img id="own" alt="By month" src="page/chart.svg">' +
      '<figure id="held"><img alt="By month" src="page/chart.svg"></figure>' +
      '<p id="end">End.</p>',
  );
  const served = await serve(html, { files: { "page/chart.svg": chart(60) } });
  await openPage(page, served.baseUrl);
  await drawOver(page, page.locator("#own"));
  await sendDrawing(page, "why so low?");
  await modeExit(page).click();
  await drawOver(page, page.locator("#held img"));
  await sendDrawing(page, "and here?");
  await modeExit(page).click();
  await expect(page.locator(POSTED)).toHaveCount(2);

  await served.publish(2, html, "the same picture");
  await waitForRevision(page, 2);
  await expect(page.locator(POSTED)).toHaveCount(2);

  fs.writeFileSync(path.join(served.pageDir, "page", "chart.svg"), chart(180));
  await told(page);
  await expect(page.locator(POSTED)).toHaveCount(0);
});

test("an older version leaves out a drawing made on a later one", async ({
  page,
  serve,
}) => {
  const served = await serve(cutList("Plinth rail"));
  await served.publish(2, cutList("Leg"), "swap the row");
  await openPage(page, served.baseUrl);
  await drawOver(page, page.locator("#plinth"));
  await sendDrawing(page, "the struck leg");
  await expect(page.locator(POSTED)).toHaveCount(1);
  const id = String((await lastEvent(served))["id"]);
  await openPage(page, served.versionUrl(1));
  const link = (await openPanelThread(page, id)).locator(".lf-drawing-reference a");
  await expect(link).toHaveText("See it on version 2");
  await expect(page.locator(POSTED)).toHaveCount(0);
});

test("a drawing stays on its element when a reply moves its thread to another", async ({
  page,
  serve,
}) => {
  const served = await serve(cutList("Plinth rail"));
  await openPage(page, served.baseUrl);
  await drawOver(page, page.locator("#plinth"));
  await sendDrawing(page, "the struck row");
  await modeExit(page).click();
  const before = await markBox(page, POSTED);
  const id = String((await lastEvent(served))["id"]);
  await served.appendEvent({
    kind: "reply",
    author: "agent",
    parent: id,
    revision: 1,
    text: "Here instead.",
    anchor: { element: "end" },
  });
  await told(page);
  await rendered(page);
  expect(await markBox(page, POSTED)).toEqual(before);
});

test("page mode keeps visible native ink and exact drawing comment", async ({
  page,
  serve,
}) => {
  const served = await openServed(
    page,
    serve,
    leafPage(
      "Page ink",
      '<h1>Page ink</h1><p id="subject" style="height:160px">Draw the bend beside these words.</p>',
    ).replace("<body>", '<body data-annotations="page">'),
  );
  await drawOver(page, page.locator("#subject"));
  const pending = page.locator(PENDING);
  await expect(pending).toHaveCount(1);
  expect(
    await pending.evaluate(
      (el) =>
        el.getBoundingClientRect().width > 0 &&
        getComputedStyle(el.querySelector("path")!).strokeWidth === "3px",
    ),
  ).toBe(true);
  const editor = page.locator(FIELD);
  await expect(editor).toBeFocused();
  await writeField(editor, "The bend I mean");
  await sendDrawing(page, "the exact page-owned drawing");
  const event = await lastEvent(served);
  expect(event["kind"]).toBe("comment");
  expect(event["anchor"]).toEqual({ element: "subject" });
  expect((event["drawing"] as DrawingPayload).strokes.length).toBeGreaterThan(0);
  await expect(page.locator(PENDING)).toHaveCount(0);
  await expect(page.locator(POSTED)).toHaveCount(0);
  await expect(
    page.locator(`${PANEL_THREAD} .lf-msg`).filter({ hasText: "The bend I mean" }),
  ).toBeVisible();
  await expect(page.locator(".lf-margin-cluster, .lf-margin-preview")).toHaveCount(0);
  await expect(page.locator('[data-lf-command="annotations.toggle"]')).toHaveCount(0);
});

for (const transform of ["rotate(90deg)", "ancestor scale(.5)"] as const) {
  test(`drawing ink follows its target's transform (${transform})`, async ({
    page,
    serve,
  }) => {
    await openServed(page, serve, CLIPPED_DRAWING_PAGE);
    const target = page.locator("#pixels");
    await target.evaluate((el: HTMLElement) => {
      el.style.transformOrigin = "0 0";
    });
    await drawOver(page, target, BAND_STROKE);
    await expect(page.locator(PENDING)).toHaveCount(1);
    const box = await boxOf(target);
    const [px, py] = pressed(box, [0.2, 0.4]);
    const [x, y] = [px - box.x, py - box.y];
    const transformed = transform.startsWith("ancestor")
      ? page.locator("#viewport")
      : target;
    await renderDrawing.call(
      "transformTo",
      transformed,
      transform.replace(/^ancestor /, ""),
    );
    await rendered(page);
    const expected = transform.includes("scale")
      ? [box.x + x / 2, box.y + y / 2]
      : [box.x - y, box.y + x];
    // 0.05 px accommodates Firefox's 1/60 px layout unit.
    expectNearArray(await screenPathStart(page, `${PENDING} path`), expected, 0.05);
  });
}

test("a drawing captured on a scaled SVG keeps its local feature", async ({
  page,
  serve,
}) => {
  const served = await openServed(
    page,
    serve,
    CLIPPED_DRAWING_PAGE.replace(
      '<div id="pixels">Captured pixels</div>',
      '<svg id="pixels" viewBox="0 0 180 100" role="img" aria-label="Sample"><rect width="180" height="100" fill="var(--lf-paper)"/></svg>',
    ),
  );
  const target = page.locator("#pixels");
  await target.evaluate((el: SVGElement) => {
    el.style.transformOrigin = "0 0";
    el.style.transform = "scale(.5)";
  });
  await drawOver(page, target);
  await expect(page.locator(PENDING)).toHaveCount(1);
  const scaled = await boxOf(target);
  const [px, py] = pressed(scaled, DEFAULT_STROKE[0]);
  const [fx, fy] = [(px - scaled.x) / scaled.width, (py - scaled.y) / scaled.height];
  await sendDrawing(page, "the drawing on the scaled SVG");
  const drawing = (await lastEvent(served))["drawing"] as DrawingPayload;
  expectNearArray(drawing.box, [180, 100], 0.02);
  expectNearArray(drawing.strokes[0]![0]!, [180 * fx, 100 * fy], 0.02);

  await renderDrawing.call("transformTo", target, "none");
  await rendered(page);
  const box = await boxOf(target);
  expectNearArray(
    await screenPathStart(page, `${POSTED} path`),
    [box.x + box.width * fx, box.y + box.height * fy],
    0.02,
  );
});

test("drawing ink follows pixels inside their ancestor viewport", async ({
  page,
  serve,
}) => {
  await openServed(page, serve, CLIPPED_DRAWING_PAGE);
  const target = page.locator("#pixels");
  await drawOver(page, target, BAND_STROKE);
  const mark = page.locator(PENDING);
  await expect(mark).toHaveCount(1);
  await expect(page.locator(FIELD)).toBeFocused();

  for (const pan of [-100, 180]) {
    await renderDrawing.call("transformTo", target, `translateX(${pan}px)`);
    await rendered(page);
    const [viewport, pixels] = [
      await boxOf(page.locator("#viewport")),
      await boxOf(target),
    ];
    const left = Math.min(viewport.x, pixels.x) - 4;
    const top = pixels.y + pixels.height * 0.4 - 4;
    const clip = {
      x: left,
      y: top,
      width: Math.max(viewport.x + viewport.width, pixels.x + pixels.width) + 4 - left,
      height: 8,
    };
    const shown = await page.screenshot({ clip, animations: "disabled" });
    await mark.evaluate((el: HTMLElement) => {
      el.style.visibility = "hidden";
    });
    const bare = await page.screenshot({ clip, animations: "disabled" });
    await mark.evaluate((el: HTMLElement) => {
      el.style.visibility = "";
    });
    const diff = await diffBounds(page, shown, bare, clip.width);
    expect(diff, "the visible part of the stroke must remain").not.toBeNull();
    expect(diff![0] + left).toBeGreaterThanOrEqual(viewport.x - 1);
    expect(diff![2] + left).toBeLessThanOrEqual(viewport.x + viewport.width + 1);
    expect(diff![1] + top).toBeGreaterThanOrEqual(viewport.y - 1);
    expect(diff![3] + top).toBeLessThanOrEqual(viewport.y + viewport.height + 1);
    expectNear(
      diff![0] + left,
      Math.max(viewport.x, pixels.x + pixels.width * 0.2 - 1.5),
      1,
    );
    expectNear(
      diff![2] + left,
      Math.min(viewport.x + viewport.width, pixels.x + pixels.width * 0.7 + 1.5),
      1,
    );
  }
});

for (const [what, first, html] of [
  [
    "a shape in a figure",
    "#drift",
    '<figure id="plan"><svg viewBox="0 0 600 120">' +
      '<rect id="drift" x="200" y="60" width="160" height="58" fill="thistle"/></svg></figure>',
  ],
  [
    "a chart's bar",
    "#flowering [data-lf-plot=bar] rect",
    '<lf-chart id="flowering" data-height="160"><pre>{ariaLabel: "Flowering", marks: [Plot.barY([3, 2])]}</pre></lf-chart>',
  ],
  [
    "a picture in a clipped card",
    "#photo",
    '<div class="card"><img id="photo" alt="A border" src="data:image/svg+xml,' +
      "%3Csvg xmlns='http://www.w3.org/2000/svg' width='400' height='100'%3E%3C/svg%3E\"></div>",
  ],
  [
    "words that scroll sideways",
    "#wide",
    '<div class="sideways"><p id="wide">Each plant in one long line.</p></div>',
  ],
] as const)
  test(`a second ring stays below ${what}, drafted and sent`, async ({
    page,
    serve,
  }) => {
    await openServed(page, serve, secondRingPage(html));
    await drawOver(page, page.locator(first).first(), [
      [0.1, 0.6],
      [0.2, 0.3],
      [0.3, 0.6],
    ]);
    await expect(page.locator(PENDING)).toHaveCount(1);
    const row = page.locator("#row");
    await strokeOver(page, row);
    await expect(page.locator(`${PENDING} path`)).toHaveAttribute(
      "d",
      /^M[^M]*M[^M]*$/,
    );
    const inkOnRow = async (selector: string) => {
      await rendered(page);
      const clip = await boxOf(row);
      const mark = page.locator(selector);
      const shown = await page.screenshot({ clip, animations: "disabled" });
      await mark.evaluate((el: SVGElement) => (el.style.visibility = "hidden"));
      const bare = await page.screenshot({ clip, animations: "disabled" });
      await mark.evaluate((el: SVGElement) => (el.style.visibility = ""));
      return diffBounds(page, shown, bare, clip.width);
    };
    expect(await inkOnRow(PENDING), "the draft's second ring").not.toBeNull();
    await sendDrawing(page, "both rings");
    expect(await inkOnRow(POSTED), "the sent second ring").not.toBeNull();
  });

for (const [label, long, touch, viewport] of [
  ["short-touch", false, true, undefined],
  ["scrolled-desktop", true, false, undefined],
  ["scrolled-capped", true, false, { width: 1000, height: 700 }],
] as const) {
  test(`sent drawing keeps its reference in the transcript after the text (${label})`, async ({
    browser,
    serve,
  }) => {
    const served = await serve(
      leafPage(
        "Drawing feedback",
        '<h1>Review</h1><p id="target">Evidence to annotate.</p>',
      ),
    );
    const page = await browser.newPage({
      hasTouch: touch,
      isMobile: touch,
      ...(viewport ? { viewport } : {}),
    });
    await openPage(page, served.url);
    await drawOver(page, page.locator("#target"));
    const field = page.locator(FIELD);
    await writeField(
      field,
      long ? "A line of drawing feedback.\n".repeat(60) : "still a gap here!",
    );
    await rendered(page);
    const before = await field.evaluate((node) => ({
      fromEnd: node.scrollHeight - node.clientHeight - node.scrollTop,
      words:
        node.getBoundingClientRect().top +
        Number.parseFloat(getComputedStyle(node).paddingTop),
    }));
    await sendDrawing(page, "the drawing comment");
    const card = page.locator(".lf-margin-preview");
    await expect(card).toBeVisible();
    await rendered(page);
    const body = card.locator(".lf-msg-body").first();
    const r = await body.evaluate((el) => {
      const ref = el.querySelector(".lf-drawing-reference")!.getBoundingClientRect();
      const txt = el.querySelector(".lf-msg-text")!.getBoundingClientRect();
      return {
        h: el.clientHeight,
        s: el.scrollHeight,
        tb: txt.bottom,
        rt: ref.top,
        rb: ref.bottom,
        bb: el.getBoundingClientRect().bottom,
      };
    });
    const detail = JSON.stringify(r);
    expect(r.s, detail).toBeLessThanOrEqual(r.h + 1);
    expect(r.rt, detail).toBeGreaterThanOrEqual(r.tb);
    expect(r.rb, detail).toBeLessThanOrEqual(r.bb + 1);
    if (!long) {
      const words = await body.locator(".lf-msg-text").evaluate((node) => {
        const range = document.createRange();
        range.selectNodeContents(node);
        return range.getClientRects()[0]!.top;
      });
      expectNear(words, before.words, 1);
    }
    const transcript = card.locator(".lf-thread-transcript");
    const scrolled = await transcript.evaluate(
      (n) => n.scrollHeight > n.clientHeight + 1,
    );
    expect(scrolled).toBe(long);
    const after = await transcript.evaluate((n) => ({
      limit: n.scrollHeight - n.clientHeight,
      fromEnd: n.scrollHeight - n.clientHeight - n.scrollTop,
    }));
    expectNear(after.fromEnd, Math.min(before.fromEnd, after.limit), 1);
    if (long) {
      await resized(page, 1280, 600);
      await rendered(page);
      const refBox = await boxOf(body.locator(".lf-drawing-reference"));
      const vpBox = await boxOf(transcript);
      expect(refBox.y).toBeGreaterThanOrEqual(vpBox.y - 1);
      expect(refBox.y + refBox.height).toBeLessThanOrEqual(vpBox.y + vpBox.height + 1);
    }
  });
}

test("a sent drawing keeps its pasted photo outside the text viewport", async ({
  page,
  serve,
}) => {
  await openServed(
    page,
    serve,
    leafPage("Drawing with photo", '<h1>Review</h1><p id="target">Evidence.</p>'),
  );
  await drawOver(page, page.locator("#target"));
  const field = page.locator(FIELD);
  await pasteImage(field, solidPng(640, 480, [0, 128, 128]));
  await writeField(field, "The photo shows the gap.");
  await sendDrawing(page, "the drawing and photo");
  const card = page.locator(".lf-margin-preview");
  await rendered(page);
  expect(
    await card
      .locator(".lf-msg-text")
      .first()
      .evaluate((n) => n.scrollHeight <= n.clientHeight + 1),
  ).toBe(true);
  const photo = card.getByRole("button", { name: "View image", exact: true });
  await expect
    .poll(() =>
      photo.evaluate((node) => {
        const b = node.getBoundingClientRect();
        return node.contains(
          document.elementFromPoint(b.x + b.width / 2, b.y + b.height / 2),
        );
      }),
    )
    .toBe(true);
  await page.mouse.click(...(await center(photo)));
  await expect(
    page.getByRole("dialog", { name: "Image viewer", exact: true }),
  ).toBeVisible();
});

test("a stroke from another tab leaves a picture uploading", async ({
  context,
  page,
  serve,
}) => {
  const served = await openServed(page, serve, TARGETS_PAGE);
  await drawOver(page, page.locator("#prose"));
  const ink = page.locator(`${PENDING} path`);
  await expect(ink).toHaveCount(1);
  const box = page.locator(FIELD);
  let both = "";
  await holdRoutes(page, "**/api/media", async (held) => {
    await dispatchPaste(box, SAMPLE_PNG);
    await held;
    const drawn = await ink.getAttribute("d");
    expect(drawn).toBeTruthy();

    const other = await openPage(await context.newPage(), served.url);
    await drawOver(other, other.locator("#prose"), [
      [0.3, 0.3],
      [0.5, 0.7],
      [0.7, 0.3],
    ]);
    await expect(ink).not.toHaveAttribute("d", drawn!);
    both = (await ink.getAttribute("d")) ?? "";
    expect(both).toBeTruthy();
  });
  await expect(box).not.toHaveAttribute("aria-busy", "true");
  const shelf = page.locator(".lf-compose-media img");
  await expect(shelf).toHaveCount(1);
  for (let i = 0; i < 2; i += 1) {
    await page.keyboard.press("ControlOrMeta+z");
    await expect(shelf).toHaveCount(0);
    await expect(ink).toHaveAttribute("d", both);
  }
});

test("undo passes over a stroke another tab drew on since", async ({
  context,
  page,
  serve,
}) => {
  const served = await openServed(page, serve, TARGETS_PAGE);
  const prose = page.locator("#prose");
  const box = page.locator(FIELD);
  const ink = page.locator(`${PENDING} path`);
  await drawOver(page, prose);
  await expect(box).toBeFocused();
  await page.keyboard.type("note");
  await strokeOver(page, prose, [
    [0.2, 0.3],
    [0.4, 0.7],
    [0.6, 0.3],
  ]);
  await expect(box).toBeFocused();
  await expect(box).toHaveJSProperty("value", "note");
  const drawn = await ink.getAttribute("d");

  const other = await openPage(await context.newPage(), served.url);
  await drawOver(other, other.locator("#prose"), [
    [0.3, 0.3],
    [0.5, 0.7],
    [0.7, 0.3],
  ]);
  await expect(ink).not.toHaveAttribute("d", drawn!);
  const all = await ink.getAttribute("d");
  await page.bringToFront();
  await expect(box).toBeFocused();
  // This tab's second stroke is no longer the drawing's last change, so ⌘Z leaves the
  // drawing alone, and the next press goes on to the words.
  await page.keyboard.press("ControlOrMeta+z");
  await expect(box).toHaveJSProperty("value", "note");
  await page.keyboard.press("ControlOrMeta+z");
  await expect(box).toHaveJSProperty("value", "");
  await expect(ink).toHaveAttribute("d", all!);
});

test("drawing strokes keep their pixels across resize, addition, send, and replay", async ({
  page,
  serve,
}) => {
  const served = await openServed(page, serve, TARGETS_PAGE);
  const prose = page.locator("#prose");
  const wide = page.viewportSize()!;
  const added: readonly [Point, Point, Point] = [
    [0.3, 0.3],
    [0.5, 0.7],
    [0.7, 0.3],
  ];
  const local = (box: Box, point: Point): Point => {
    const [x, y] = pressed(box, point);
    return [x - box.x, y - box.y];
  };

  await drawOver(page, prose);
  await expect(page.locator(PENDING)).toHaveCount(1);
  const originalPath = await page.locator(`${PENDING} path`).getAttribute("d");
  expect(originalPath).toBeTruthy();
  const drawnAt = await boxOf(prose);
  const originalRelation = await markRelation(page, PENDING, "#prose");

  await page.setViewportSize({ width: 420, height: wide.height });
  await rendered(page);
  const narrow = await boxOf(prose);
  expect(narrow.width).toBeLessThan(0.8 * drawnAt.width);
  expect(narrow.height, "the paragraph must reflow").toBeGreaterThan(drawnAt.height);
  expectNearArray(await markRelation(page, PENDING, "#prose"), originalRelation, 0.02);

  await strokeOver(page, prose, added);
  const path = await page.locator(`${PENDING} path`).getAttribute("d");
  expect(path).toBeTruthy();
  expectNear(
    (await markRelation(page, PENDING, "#prose"))[2],
    Math.max(local(drawnAt, DEFAULT_STROKE[2])[0], local(narrow, added[2])[0]) -
      Math.min(local(drawnAt, DEFAULT_STROKE[0])[0], local(narrow, added[0])[0]),
    0.02,
  );
  expect(path!.startsWith(`${originalPath!} M`)).toBe(true);

  await page.getByRole("button", { name: "Undo last stroke" }).click();
  await expect(page.locator(`${PENDING} path`)).toHaveAttribute("d", originalPath!);
  await strokeOver(page, prose, added);
  await sendDrawing(page, "the resized drawing");

  const event = await lastEvent(served);
  const drawing = event["drawing"] as DrawingPayload;
  expect(drawing.strokes).toHaveLength(2);
  expectNearArray(drawing.strokes[0]![0]!, local(drawnAt, DEFAULT_STROKE[0]), 0.02);
  expectNearArray(drawing.strokes[1]![0]!, local(narrow, added[0]), 0.02);
  const posted = `${POSTED}[data-lf-thread="${String(event["id"])}"]`;
  await expect(page.locator(posted)).toHaveCount(1);
  const relation = await markRelation(page, posted, "#prose");

  await page.setViewportSize(wide);
  await rendered(page);
  expectNearArray(await markRelation(page, posted, "#prose"), relation, 0.02);
  await page.reload();
  await waitUntilReady(page);
  await expect(page.locator(posted)).toHaveCount(1);
  expectNearArray(await markRelation(page, posted, "#prose"), relation, 0.02);
});

test("a stroke in empty space belongs to the nearest element", async ({
  page,
  serve,
}) => {
  const served = await openServed(page, serve, TARGETS_PAGE);
  const box = await boxOf(page.locator("#fig"));
  const [x, y] = [box.x + 40, box.y + box.height + 50];
  await expectEmptyAt(page, x, y);
  const scrollWidth = await page.evaluate(() => document.documentElement.scrollWidth);

  await page.mouse.move(x, y);
  await page.keyboard.press("w");
  expect(await cursorAt(page, x, y)).toBe("crosshair");
  await trace(
    page,
    [
      [x, y],
      [x + 90, y - 30],
      [x + 150, y + 20],
    ],
    8,
  );

  const pending = page.locator(`${PENDING} path`);
  await expect(pending).toHaveCount(1);
  const field = page.locator(FIELD);
  await expect(field).toBeFocused();
  await expect(page.locator(PANEL)).not.toHaveAttribute("data-lf-open", /./);

  await page.reload({ waitUntil: "load" });
  await waitUntilReady(page);
  await expect(page.locator(MARK)).toHaveCount(1);
  await expect(field).toBeFocused();
  await page.keyboard.press("Escape");
  await page.mouse.move(x, y);
  await page.keyboard.press("w");
  await trace(
    page,
    [
      [x, y],
      [x + 60, y + 30],
    ],
    8,
  );
  await expect(pending).toHaveAttribute("d", /^M[^M]*M[^M]*$/);
  await trace(
    page,
    [
      [x, y - 20],
      [x + 40, y + 40],
    ],
    8,
  );
  await expect(pending).toHaveAttribute("d", /^M[^M]*M[^M]*M[^M]*$/);
  await page.getByRole("button", { name: "Undo last stroke" }).click();
  await expect(pending).toHaveAttribute("d", /^M[^M]*M[^M]*$/);

  await expect(field).toHaveJSProperty("value", "");
  await sending(page, "the drawing beside the figure", () =>
    page.locator(DRAFT_SUBMIT).evaluate((b: HTMLElement) => b.click()),
  );
  const event = await lastEvent(served);
  expect(event["kind"]).toBe("comment");
  expect(event["anchor"]).toEqual({ element: "fig" });
  expect("text" in event).toBe(false);
  const drawing = event["drawing"] as DrawingPayload;
  expect("at" in drawing).toBe(false);
  expect(drawing.strokes).toHaveLength(2);
  await expect(
    page.locator(`${POSTED}[data-lf-thread="${String(event["id"])}"]`),
  ).toHaveCount(1);
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(
    scrollWidth,
  );
});

test("an Alt-drag draws on the item it began on, with no mode to leave", async ({
  page,
  serve,
}) => {
  const served = await openServed(page, serve, MAP_CHOICE_PAGE);
  const trail = page.locator("#map-trail");
  const field = page.locator(FIELD);
  const aimed = page.locator("[data-lf-aimed]");
  await trail.scrollIntoViewIfNeeded();
  const box = await boxOf(trail);
  const [px, py] = pressed(box, [0.5, 0.5]);
  const live = page.locator(".lf-drawing-active");
  await page.mouse.move(px, py);
  await page.keyboard.down("Alt");
  await expect(aimed).toHaveCount(1);

  await test.step("a hand that slips while pressing still comments", async () => {
    await page.mouse.down();
    await page.mouse.move(px + 5, py);
    await page.mouse.up();
    await expect(field).toBeFocused();
    await expect(page.locator(MARK)).toHaveCount(0);
  });

  await test.step("a drag draws, and the aim stays on the item it began on", async () => {
    // From just inside its edge, so the pointer has left it before it has dragged.
    const top = Math.ceil(box.y) + 3;
    await page.mouse.move(px, top);
    await page.mouse.down();
    await page.mouse.move(px, top - 60, { steps: 30 });
    await expect(live).toHaveCount(1);
    await rendered(page);
    expect(
      await aimed.evaluateAll((marked) =>
        marked.map((mark) => mark.closest("[id]")?.id),
      ),
    ).toEqual(["map-trail"]);
    // The browser draws the cursor of the element that holds the pointer.
    expect(await cursorAt(page, px, top)).toBe("crosshair");
    await page.mouse.up();
    await page.keyboard.up("Alt");
    await expect(page.locator(PENDING)).toHaveCount(1);
    await expect(field).toBeFocused();
    await expectDrawMode(page, false);
    await page.keyboard.type("This one");
    await sendDrawing(page, "the drawing");
    const sent = await lastEvent(served);
    expect(sent["anchor"]).toEqual({ element: "map-trail" });
    expect((sent["drawing"] as DrawingPayload).strokes).toHaveLength(1);
    expect(await trail.getAttribute("selected")).toBeNull();
  });

  await test.step("strokes join the open box wherever they start, and one drawn with it put away starts its own", async () => {
    const heading = page.locator("#map-ask-h");
    const strokes = async (on: Locator, from: Point) => {
      const [x, y] = pressed(await boxOf(on), from);
      await page.keyboard.down("Alt");
      await trace(page, [
        [x, y],
        [x + 40, y],
      ]);
      await page.keyboard.up("Alt");
      await expect(field).toBeFocused();
    };
    await strokes(heading, [0.1, 0.5]);
    await strokes(page.locator("#map-trail"), [0.3, 0.5]);
    await expect(page.locator(".lf-live")).toHaveText(/Stroke added to the drawing/);
    await expect(page.locator(PANEL)).not.toContainText("Draft kept");
    await page.keyboard.press("Escape");
    await strokes(page.locator("#map-street"), [0.3, 0.5]);
    await sendDrawing(page, "the drawing on the other item");
    const sent = await lastEvent(served);
    expect(sent["anchor"]).toEqual({ element: "map-street" });
    expect((sent["drawing"] as DrawingPayload).strokes).toHaveLength(1);
    const kept = Object.values(await storedDrafts(page));
    expect(kept.map((draft) => draft?.payload)).toEqual([
      expect.objectContaining({
        anchor: { element: "map-ask-h" },
        drawing: expect.objectContaining({
          strokes: [expect.any(Array), expect.any(Array)],
        }),
      }),
    ]);
  });
});

test(
  "a comment follows the rings that began it, and its box comes to the newest",
  { tag: "@webkit" },
  async ({ page, serve }) => {
    const served = await openServed(
      page,
      serve,
      leafPage(
        "job card",
        '<h1 id="title">Jobs</h1><div id="card"><i id="due">Due 5 January</i>' +
          '<i id="timer">15 minutes</i></div><p id="note">Shown on a phone</p>',
        {
          head:
            "<style>#card { position: relative; height: 200px }" +
            "#card i { position: absolute; left: 100px; width: 120px; height: 24px }" +
            "#due { top: 60px } #timer { top: 90px } #note { margin-top: 1500px }</style>",
        },
      ),
    );
    const field = page.locator(FIELD);
    const ink = page.locator(`${PENDING} path`);
    const ONE = /^M[^M]*$/;
    const TWO = /^M[^M]*M[^M]*$/;
    // WebKit logs an error for a preview the next change to the drawing replaces as it loads.
    const previewed = () =>
      expect(page.locator(".lf-compose-drawing canvas")).toHaveAttribute(
        "data-lf-drawing-context",
        "ready",
      );
    const ring = async (on: Locator, below = 0) => {
      const [x, y] = await center(on);
      const points = Array.from({ length: 17 }, (_, at): Point => {
        const turn = (at / 16) * 2 * Math.PI;
        return [x + 64 * Math.sin(turn), y + below - 22 * Math.cos(turn)];
      });
      await page.keyboard.down("Alt");
      await trace(page, points, 2);
      await page.keyboard.up("Alt");
      await expect(field).toBeFocused();
      await previewed();
      return points[8]!;
    };
    const pressOff = async (ring: Point) => {
      await page.mouse.click(...ring);
      await expect(ink).toHaveAttribute("d", ONE);
      await previewed();
    };

    await test.step("a press takes off the ring that missed, and the comment goes to the one that hit", async () => {
      const missed = await ring(page.locator("#timer"), -30);
      await page.keyboard.type("Too close");
      // This ring starts on the due date, above the time it goes round, and ends within a
      // few pixels of the one that missed.
      await ring(page.locator("#timer"));
      await expect(ink).toHaveAttribute("d", TWO);
      await pressOff(missed);
      await expect(field).toBeFocused();
      await page.keyboard.type(" to the date");
      for (const _ of [1, 2]) await page.keyboard.press("ControlOrMeta+z");
      await expect(ink).toHaveAttribute("d", TWO);
      await previewed();
      await expect(field).toBeFocused();
      await expect(field).toHaveJSProperty("value", "Too close");
      await pressOff(missed);
      await expect(field).toBeFocused();
      await page.keyboard.type(" to the date");
      await sendDrawing(page, "the ring that hit");
      const sent = await lastEvent(served);
      expect(sent["anchor"]).toEqual({ element: "timer" });
      expect(sent["text"]).toBe("Too close to the date");
      expect((sent["drawing"] as DrawingPayload).strokes).toHaveLength(1);
      expect(await storedDrafts(page)).toEqual({});
    });

    await test.step("the comment a missed ring began goes with the ring drawn after it", async () => {
      await page.keyboard.press("Escape");
      const missed = await ring(page.locator("#due"));
      await page.keyboard.type("Too short");
      await page.mouse.click(...missed);
      await expect(page.locator(PENDING)).toHaveCount(0);
      await ring(page.locator("#timer"));
      await sendDrawing(page, "the ring drawn again");
      const sent = await lastEvent(served);
      expect(sent["anchor"]).toEqual({ element: "timer" });
      expect(sent["text"]).toBe("Too short");
    });

    const about = page.locator(".lf-comment-about");

    await test.step("a comment opened on a heading stays on it, and says so", async () => {
      await page.keyboard.press("Escape");
      const [x, y] = await center(page.locator("#title"));
      await page.keyboard.down("Alt");
      await page.mouse.click(x, y);
      await page.keyboard.up("Alt");
      await expect(field).toBeFocused();
      await page.keyboard.type("Shorter");
      await expect(about).toHaveCount(0);
      const missed = await ring(page.locator("#due"));
      await expect(about).toHaveText("On heading · Jobs");
      await ring(page.locator("#timer"));
      await pressOff(missed);
      await expect(about).toHaveText("On heading · Jobs");
      await sendDrawing(page, "the heading's drawing");
      expect((await lastEvent(served))["anchor"]).toEqual({ element: "title" });
    });

    await test.step("a ring left on an item with a draft of its own names what the comment is about", async () => {
      await page.keyboard.press("Escape");
      await ring(page.locator("#timer"));
      await page.keyboard.type("Kept for later");
      await page.keyboard.press("Escape");
      const missed = await ring(page.locator("#due"));
      await page.keyboard.type("Too close");
      await ring(page.locator("#timer"));
      await pressOff(missed);
      await expect(about).toHaveText("On i · Due 5 January");
      await sendDrawing(page, "the named item's drawing");
      expect((await lastEvent(served))["anchor"]).toEqual({ element: "due" });
      expect(
        Object.values(await storedDrafts(page)).map((draft) => draft?.text),
      ).toEqual(["Kept for later"]);
    });

    await test.step("the box comes to a ring drawn far from it, and the page stays", async () => {
      await page.keyboard.press("Escape");
      await ring(page.locator("#due"));
      await page.keyboard.type("Same date");
      await page.locator("#note").scrollIntoViewIfNeeded();
      await expect(field).not.toBeInViewport();
      const scrolled = () => page.evaluate(() => scrollY);
      const from = await scrolled();
      const [x, y] = await ring(page.locator("#note"));
      await expect(ink).toHaveAttribute("d", TWO);
      await expect(field).toBeInViewport();
      await expect(about).toHaveText("On i · Due 5 January");
      await page.keyboard.type(" as here");
      await expect(field).toHaveJSProperty("value", "Same date as here");
      expect(await scrolled()).toBe(from);
      // Pointing at a ring offers the press once the pointer has left the one it drew.
      await page.mouse.move(x + 100, y + 60);
      await page.mouse.move(x, y);
      await expect(page.getByText("Remove this stroke")).toBeVisible();
      // Taking that ring off leaves the box where the user is, as putting it back does.
      await pressOff([x, y]);
      await expect(field).toBeInViewport();
      await expect(about).toHaveText("On i · Due 5 January");
      await page.keyboard.press("ControlOrMeta+z");
      await expect(ink).toHaveAttribute("d", TWO);
      await previewed();
      expect(await scrolled()).toBe(from);
      // The card stands where the comment was filed, so sending goes there.
      await field.press("Enter");
      await expect(page.locator("#due")).toBeInViewport();
      expect((await lastEvent(served))["anchor"]).toEqual({ element: "due" });
    });

    await test.step("a comment with rings far apart reopens where the user presses", async () => {
      await page.keyboard.press("Escape");
      await ring(page.locator("#due"));
      await page.keyboard.type("Same again");
      await page.locator("#note").scrollIntoViewIfNeeded();
      await ring(page.locator("#note"));
      await page.keyboard.press("Escape");
      await expect(field).toHaveCount(0);
      await page.evaluate(() => scrollTo(0, 0));
      await rendered(page);
      const [x, y] = await center(page.locator("#due"));
      await page.keyboard.down("Alt");
      await page.mouse.click(x, y);
      await page.keyboard.up("Alt");
      await expect(field).toBeFocused();
      await expect(field).toBeInViewport();
      await expect(about).toHaveCount(0);
      await page.keyboard.type("!");
      await expect(field).toHaveJSProperty("value", "Same again!");
      expect(await page.evaluate(() => scrollY)).toBe(0);
      await previewed();
    });
  },
);

test("a second ring in a diff leaves the comment box and the lines in place", async ({
  page,
  serve,
}) => {
  const lines = Array.from({ length: 8 }, (_, n) => `+line ${n + 1}`).join("\n");
  const served = await openServed(
    page,
    serve,
    leafPage(
      "Review",
      `<lf-diff id="patch"><pre>diff --git a/app.py b/app.py\n--- a/app.py\n+++ b/app.py\n@@ -0,0 +1,8 @@\n${lines}\n</pre></lf-diff>`,
    ),
  );
  const field = page.locator("lf-diff").locator(FIELD);
  const line = (n: number) =>
    page.locator(`lf-diff [data-lf-item-label="app.py · new line ${n}"]`);
  const ring = async (n: number) => {
    const { x, y, height } = await boxOf(line(n));
    await page.keyboard.down("Alt");
    await trace(
      page,
      Array.from({ length: 17 }, (_, at): Point => {
        const turn = (at / 16) * 2 * Math.PI;
        return [x + 60 + 40 * Math.sin(turn), y + height / 2 - 9 * Math.cos(turn)];
      }),
      2,
    );
    await page.keyboard.up("Alt");
    await expect(field).toBeFocused();
  };
  await ring(3);
  await page.keyboard.type("Too close");
  const before = await boxOf(line(6));
  await ring(6);
  await expect(page.locator(`${PENDING} path`)).toHaveAttribute("d", /M[^M]*M/);
  await rendered(page);
  expect(await boxOf(line(6))).toEqual(before);
  await sendDrawing(page, "both rings");
  expect((await lastEvent(served))["anchor"]).toMatchObject({
    shown: { label: "app.py · new line 3" },
  });
});

test("a draw press uses the exact target under its start", async ({ page, serve }) => {
  const served = await openServed(page, serve, MAP_CHOICE_PAGE);
  const trail = page.locator("#map-trail");
  await trail.scrollIntoViewIfNeeded();
  const box = await boxOf(trail);
  const [px, py] = [Math.round(box.x + box.width * 0.5), Math.ceil(box.y)];
  const target = await page.evaluate(
    ([x, y]) => document.elementFromPoint(x, y)?.closest("lf-option")?.id ?? null,
    [px, py] as const,
  );
  expect(["map-street", "map-trail"]).toContain(target);
  await page.mouse.move(px, py);
  await page.keyboard.press("w");
  await expect(page.locator("[data-lf-aimed]")).toHaveCount(0);
  await trace(
    page,
    [
      [px, py],
      [px + 80, py],
    ],
    8,
  );
  await writeField(page.locator(FIELD), "The seam I pointed at.");
  await sendDrawing(page, "the seam drawing");

  expect((await lastEvent(served))["anchor"]).toEqual({ element: target });
  expect(await page.locator("#map-street").getAttribute("selected")).toBeNull();
  expect(await page.locator("#map-trail").getAttribute("selected")).toBeNull();
});

test("hiding annotations hides sent ink and no other", async ({ page, serve }) => {
  await openServed(page, serve, TARGETS_PAGE);
  await drawOver(page, page.locator("#prose"));
  await sendDrawing(page, "the drawing");
  const posted = page.locator(POSTED);
  await expect(posted).toHaveCount(1);
  await page.keyboard.press("Escape");

  await page.locator("body").focus();
  await page.keyboard.press("g");
  await page.keyboard.press("Shift+H");
  await expect(posted).toHaveCount(0);
  await page.reload();
  await waitUntilReady(page);
  await expect(page.locator(".lf-chrome")).toHaveAttribute(
    "data-lf-annotations-hidden",
    "",
  );
  await expect(posted).toHaveCount(0);

  await drawOver(page, page.locator("#prose"));
  await expect(page.locator(PENDING)).toBeVisible();
  await expect(posted).toHaveCount(0);
  await page.keyboard.press("Escape");
  await page.keyboard.press("Escape");
  await page.locator("body").focus();
  await page.keyboard.press("g");
  await page.keyboard.press("Shift+H");
  await expect(posted).toHaveCount(1);
});
