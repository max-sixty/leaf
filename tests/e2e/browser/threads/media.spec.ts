/** Images and captures in threads: pasting and previewing images, image links in the
 *  report, and the screenshot tool that attaches a region of the page. */
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { pathToFileURL } from "node:url";
import type { Browser, Locator, Page } from "playwright/test";
import type * as RaisedErrors from "../../../../dev/in_page/raised_errors.ts";
import type * as WidgetPreparation from "../../../in_page/widget_preparation.ts";
import {
  appendComment,
  dispatchTouch,
  drawOver,
  modeExit,
  openCaptureArea,
  openDevtools,
  openPanelThread,
  pageComment,
  PANEL_THREAD,
  panelField,
  pasteImage,
  pastePngFromClipboard,
  storedDrafts,
  writeField,
} from "../../harness/actions.ts";
import { expect, test } from "../../harness/fixtures.ts";
import { inPage } from "../../harness/in-page.ts";
import { samplePng } from "../../harness/rings.ts";
import {
  leafPage,
  LONG_PAGE,
  runLeaf,
  type ServedPage,
  type ServeFixture,
} from "../../harness/serve.ts";
import { exampleMediaDir } from "../../harness/session.ts";
import {
  addressCode,
  contentFrameOf,
  expectDesignMode,
  expectPanelSays,
  holdRoutes,
  oneFrame,
  openPage,
  panelControl,
  panelSettled,
  pressVisible,
  PREVIEW,
  rendered,
  resized,
  scrollSettled,
  sending,
  told,
  waitUntilReady,
} from "../../harness/waits.ts";
import { seriousAxeViolations } from "../../harness/axe.ts";
import { consumeBrowserErrors } from "../../harness/watches.ts";
import { seatPatch } from "./support.ts";
import { widgetFiles } from "../../harness/widget-fixture.ts";

test.use({ watchShifts: false });

const raisedErrors = inPage<typeof RaisedErrors>("dev/in_page/raised_errors.js");
const widgetPreparation = inPage<typeof WidgetPreparation>(
  "tests/in_page/widget_preparation.js",
);

const SAMPLE_PNG = "051bee487bfb5d13.png";
const OTHER_PNG = "006a318b091c6d1d.png";
const PAIR_PNG = "298268218fde4619.png";
// What an upload of `SAMPLE_PNG` is named.
const SAMPLE_UPLOAD = "051bee487bfb5d13.1800x746.png";
const SAMPLE_MARKDOWN = `![Attached image](/media/${SAMPLE_UPLOAD})`;
const examplePng = (name: string) =>
  fs.readFileSync(path.join(exampleMediaDir(), name));
const mediaName = (data: Uint8Array, ext: string) =>
  `${crypto.createHash("sha256").update(data).digest("hex").slice(0, 16)}${ext}`;

const SHOT_SRC = {
  before: `/media/${OTHER_PNG}`,
  after: `/media/${PAIR_PNG}`,
} as const;
const shotFiles = (): Readonly<Record<string, Uint8Array>> => ({
  [`media/${OTHER_PNG}`]: examplePng(OTHER_PNG),
  [`media/${PAIR_PNG}`]: examplePng(PAIR_PNG),
});
const DIAGRAM_SVG = Buffer.from(
  '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 400 200"><rect width="400" height="200" fill="#cde"/></svg>',
);
const DIAGRAM = mediaName(DIAGRAM_SVG, ".svg");

const NATIVE_FRAME_PAGE = leafPage(
  "anonymous visual frames",
  '<h1 id="title">Sketches</h1><figure id="visuals">' +
    '<svg viewBox="20 30 400 160"><path d="M20 110 H420" stroke="blue" /></svg>' +
    '<svg viewBox="20 30 400 160"><path d="M20 110 H420" stroke="red" /></svg>' +
    "<figcaption>Two independently framed sketches.</figcaption></figure>",
  {
    head: "<style>#visuals{width:80vw;margin:0}#visuals svg{display:block;width:100%;height:auto}</style>",
  },
);

const CAPTURE_PAGE = leafPage(
  "Capture a page region",
  '<h1>Capture a page region</h1><section id="capture-target" aria-label="Area to inspect">' +
    '<lf-capture-art id="capture-art"></lf-capture-art>' +
    '<p id="capture-copy">The green area and blue diagram belong to this passage.</p></section>',
  {
    head:
      "<style>#capture-target{margin-top:700px;margin-bottom:700px;position:relative;width:min(600px,100%);height:300px;background:rgb(10,150,30)}" +
      "#capture-art{display:block;position:absolute;left:20px;top:30px;width:160px;height:100px}" +
      "#capture-copy{position:absolute;left:20px;right:20px;top:190px}</style>",
  },
);

const RENDERER_FAILING_ONCE =
  'import * as r from "./snapdom.esm.js?draws";let f=false;export const snapdom=(...a)=>{if(f)return r.snapdom(...a);f=true;throw new Error("the renderer failed")};';

interface MediaWindow extends Window {
  finishDecode?: () => void;
  finishOldDecode?: () => void;
  emptyFrames?: number;
  afterC?: boolean;
}

const viewerOf = (p: Page) => p.getByRole("dialog", { name: "Image viewer" });
const btn = (s: Page | Locator, name: string | RegExp, exact = false) =>
  s.getByRole("button", { name, exact });

async function attachOn(page: Page, act: () => Promise<unknown>): Promise<void> {
  const up = page.waitForResponse((r) => r.url().endsWith("/api/media"));
  await act();
  await up;
}

async function closeEsc(page: Page, target: Locator): Promise<void> {
  await page.keyboard.press("Escape");
  await expect(target).toBeHidden();
}

async function dragMouse(
  page: Page,
  x0: number,
  y0: number,
  x1: number,
  y1: number,
  steps?: number,
): Promise<void> {
  await page.mouse.move(x0, y0);
  await page.mouse.down();
  await page.mouse.move(x1, y1, steps ? { steps } : undefined);
}

async function pasteSolid(
  field: Locator,
  width: number,
  height: number,
): Promise<void> {
  await attachOn(field.page(), () =>
    pastePngFromClipboard(field.page(), width, height),
  );
  await expect(field).not.toHaveAttribute("aria-busy", "true");
}

const openSized = async (
  browser: Browser,
  url: string,
  width: number,
  height: number,
  extra: Record<string, unknown> = {},
) => openPage(await browser.newPage({ viewport: { width, height }, ...extra }), url);

async function openCapturePage(browser: Browser, serve: ServeFixture, touch = false) {
  const served = await serve(CAPTURE_PAGE, {
    files: widgetFiles(
      "lf-capture-art",
      {
        description: "A project-supplied tree.",
        attributes: { properties: {}, required: ["id"] },
        content: "empty",
        shadow: true,
        example: '<lf-capture-art id="example"></lf-capture-art>',
      },
      "capture-art",
    ),
  });
  const [width, height] = touch ? [390, 844] : [1200, 900];
  const page = await openSized(browser, served.url, width, height, {
    deviceScaleFactor: 2,
    hasTouch: touch,
    isMobile: touch,
  });
  await page.locator("#capture-target").scrollIntoViewIfNeeded();
  await scrollSettled(page);
  await page.evaluate(() => scrollTo(0, Math.round(scrollY)));
  await scrollSettled(page);
  expect(await page.evaluate(() => scrollY)).toBeGreaterThan(0);
  return { page, served };
}

async function openReplyDraft(
  page: Page,
  serve: ServeFixture,
  files?: Readonly<Record<string, string | Uint8Array>>,
) {
  const served = await serve(LONG_PAGE, files ? { files } : undefined);
  const thread = await appendComment(served, "Can you show me the fault?");
  await openPage(page, served.url);
  await page.keyboard.press("t");
  await expect(page.locator(PANEL_THREAD)).toBeVisible();
  return { served, thread, box: panelField(page) };
}

for (const editor of ["comment", "reply"] as const) {
  test(`a draft's image closes back to the draft (${editor})`, async ({
    page,
    serve,
  }) => {
    let box: Locator;
    if (editor === "comment") {
      const served = await serve(LONG_PAGE);
      await openPage(page, served.url);
      box = await pageComment(page);
    } else {
      ({ box } = await openReplyDraft(page, serve));
    }
    await writeField(box, "See the fault");
    await pasteImage(box, examplePng(SAMPLE_PNG));
    const thumb = btn(page, "View image", true);
    const viewer = viewerOf(page);
    for (const dismiss of [
      () => page.keyboard.press("Escape"),
      () => btn(viewer, "Close image viewer").click(),
      () => page.mouse.click(8, 400),
    ]) {
      // A pointer's press leaves the user writing: the close puts them back in the
      // words, where the next letters go.
      await thumb.click();
      await expect(viewer.locator("img.pswp__img")).toBeVisible();
      await dismiss();
      await expect(viewer).toBeHidden();
      await expect(box).toBeFocused();
      await page.keyboard.type(" here");
      await expect(box).toHaveJSProperty("value", "See the fault here");
      for (let i = 0; i < " here".length; i++) await page.keyboard.press("Backspace");
      await expect(box).toHaveJSProperty("value", "See the fault");
    }
    // A keyboard's press stood on the picture, and the close comes back to it.
    await thumb.focus();
    await page.keyboard.press("Enter");
    await expect(viewer.locator("img.pswp__img")).toBeVisible();
    await page.keyboard.press("Escape");
    await expect(viewer).toBeHidden();
    await expect(thumb).toBeFocused();
    // A step to another picture still closes back to the words the press left them in.
    await box.focus();
    await pasteImage(box, examplePng(OTHER_PNG));
    await btn(page, "View image, 1 of 2", true).click();
    await expect(viewer.locator("img.pswp__img")).toBeVisible();
    await page.keyboard.press("ArrowRight");
    await expect(viewer.locator(".lf-media-viewer-place")).toHaveText("2/2");
    await page.keyboard.press("Escape");
    await expect(viewer).toBeHidden();
    await expect(box).toBeFocused();
  });
}

test("a pasted image's tile draws at its picture's size after a garbage collection", async ({
  page,
  serve,
}) => {
  const cdp = await openDevtools(page);
  // Each picture the upload decodes off the page waits for the test once decoded,
  // which collects garbage in that gap before the shelf draws the picture.
  await page.addInitScript(() => {
    const decode = HTMLImageElement.prototype.decode;
    const waiting: (() => void)[] = [];
    Object.assign(window, { decodesWaiting: waiting });
    HTMLImageElement.prototype.decode = function () {
      const decoding = decode.call(this);
      if (this.isConnected) return decoding;
      return decoding.then(() => new Promise<void>((done) => waiting.push(done)));
    };
  });
  await openPage(page, (await serve(LONG_PAGE)).url);
  await page.evaluate(() => {
    const sizes: number[][] = [];
    Object.assign(window, { tileSizes: sizes });
    const read = () => {
      const tile = document.querySelector(
        ".lf-fp-field .lf-compose-media-item > .lf-compose-media-open",
      );
      if (tile) {
        const { width, height } = tile.getBoundingClientRect();
        const last = sizes.at(-1);
        if (!last || last[0] !== width || last[1] !== height)
          sizes.push([width, height]);
      }
      requestAnimationFrame(read);
    };
    requestAnimationFrame(read);
  });
  const field = panelField(page);
  await field.click();
  await field.evaluate((target, encoded) => {
    const bytes = Uint8Array.from(atob(encoded), (ch) => ch.charCodeAt(0));
    const transfer = new DataTransfer();
    transfer.items.add(new File([bytes], "pasted.png", { type: "image/png" }));
    const paste = new ClipboardEvent("paste", { bubbles: true, cancelable: true });
    Object.defineProperty(paste, "clipboardData", { value: transfer });
    target.dispatchEvent(paste);
  }, examplePng(SAMPLE_PNG).toString("base64"));
  // The pasted file's picture, then the page's copy of it, which a tile drawn without
  // the decoded picture would fetch again: that fetch waits for two frames to pass.
  const refetched: string[] = [];
  cdp.on("Fetch.requestPaused", ({ requestId }) => refetched.push(requestId));
  for (const source of ["file", "media"]) {
    await expect
      .poll(() =>
        page.evaluate(
          () =>
            (window as unknown as { decodesWaiting: unknown[] }).decodesWaiting.length,
        ),
      )
      .toBeGreaterThan(0);
    if (source === "media")
      await cdp.send("Fetch.enable", { patterns: [{ urlPattern: "*/media/*.png" }] });
    await cdp.send("HeapProfiler.collectGarbage");
    await page.evaluate(() =>
      (window as unknown as { decodesWaiting: (() => void)[] }).decodesWaiting
        .splice(0)
        .forEach((done) => done()),
    );
  }
  await expect(field).not.toHaveAttribute("aria-busy", "true");
  await oneFrame(page);
  await oneFrame(page);
  for (const requestId of refetched)
    await cdp.send("Fetch.continueRequest", { requestId });
  await cdp.send("Fetch.disable");
  const image = page.locator(".lf-fp-field .lf-compose-media img");
  await expect(image).toHaveAttribute("src", /\/media\//);
  await rendered(page);
  const sizes = await page.evaluate(
    () => (window as unknown as { tileSizes: number[][] }).tileSizes,
  );
  const natural = await image.evaluate((img: HTMLImageElement) => [
    img.naturalWidth,
    img.naturalHeight,
  ]);
  expect(sizes).toHaveLength(1);
  expect(sizes[0]![0]! / sizes[0]![1]!).toBeCloseTo(natural[0]! / natural[1]!, 1);
});

test("undo takes back a reply's picture or its removal and keeps its words", async ({
  page,
  serve,
}) => {
  const { box } = await openReplyDraft(page, serve);
  const pics = page.locator(".lf-fp-field .lf-compose-media img");
  const png = examplePng(SAMPLE_PNG);
  await writeField(box, "Explain this");
  await pasteImage(box, png);
  await expect(pics).toHaveCount(1);
  await box.focus();
  await page.keyboard.press("ControlOrMeta+z");
  await expect(pics).toHaveCount(0);
  await expect(box).toHaveJSProperty("value", "Explain this");

  await pasteImage(box, png);
  await expect(pics).toHaveCount(1);
  await btn(page, "Remove image", true).click();
  await expect(pics).toHaveCount(0);
  await box.focus();
  await page.keyboard.press("ControlOrMeta+z");
  await expect(pics).toHaveCount(1);
  await expect(box).toHaveJSProperty("value", "Explain this");
});

test("undo of a reply's picture keeps one another tab added", async ({
  page,
  serve,
}) => {
  const { thread, box } = await openReplyDraft(page, serve, {
    [`media/${OTHER_PNG}`]: examplePng(OTHER_PNG),
  });
  const pics = page.locator(".lf-fp-field .lf-compose-media img");
  await writeField(box, "Explain this");
  await pasteImage(box, examplePng(SAMPLE_PNG));
  await expect(pics).toHaveCount(1);

  const key = `reply:${thread}`;
  const origin = new URL(page.url()).origin;
  let current: { attempt: string; text: string } | undefined;
  await expect
    .poll(async () => {
      current = (await storedDrafts(page))[key] as
        | { attempt: string; text: string }
        | undefined;
      return Boolean(current?.text.includes("051bee487bfb5d13"));
    })
    .toBe(true);
  const mine = current!.text;
  const put = await page.request.post(`${origin}/api/draft`, {
    data: {
      context: key,
      expect: [current!.attempt],
      record: {
        attempt: crypto.randomBytes(16).toString("hex"),
        text: `${mine}\n\n${mine.split("\n\n").at(-1)!.replace(SAMPLE_UPLOAD, OTHER_PNG)}`,
      },
    },
  });
  expect(((await put.json()) as { written?: boolean }).written).toBe(true);
  await put.dispose();

  await expect(pics).toHaveCount(2);
  await box.focus();
  await page.keyboard.press("ControlOrMeta+z");
  await expect(pics).toHaveCount(1);
  await expect(pics).toHaveAttribute("src", new RegExp(OTHER_PNG.replace(".", "\\.")));
  await expect(box).toHaveJSProperty("value", "Explain this");
});

test("original image link has a standalone target", async ({ browser, serve }) => {
  const served = await serve(
    leafPage(
      "Image",
      `<h1>Image</h1><a id="image" href="/media/${SAMPLE_PNG}"><img src="/media/${SAMPLE_PNG}" alt="Image"></a>` +
        `<a href="/page/another.png"><img src="/page/another.png" alt="Another"></a>`,
    ),
    {
      files: {
        [`media/${SAMPLE_PNG}`]: examplePng(SAMPLE_PNG),
        "page/another.png": examplePng(SAMPLE_PNG),
      },
    },
  );
  const page = await openSized(browser, served.url, 320, 720, { hasTouch: true });
  await page.locator("#image").click();
  const viewer = viewerOf(page);
  await expect(viewer).toBeVisible();
  await expect(viewer.locator(".lf-media-viewer-caption")).toBeHidden();
  await expect(viewer.locator(".lf-media-viewer-steps")).toBeVisible();

  const boxes = await Promise.all(
    (await viewer.locator(".lf-media-viewer-actions > *").all()).map(
      async (n) => (await n.boundingBox())!,
    ),
  );
  for (let i = 0; i < boxes.length; i += 1) {
    const a = boxes[i]!;
    expect(a.x + a.width).toBeLessThanOrEqual(320);
    for (let j = i + 1; j < boxes.length; j += 1) {
      const b = boxes[j]!;
      expect(
        a.x + a.width <= b.x ||
          b.x + b.width <= a.x ||
          a.y + a.height <= b.y ||
          b.y + b.height <= a.y,
        JSON.stringify(boxes),
      ).toBe(true);
    }
  }
  await btn(viewer, "Image details").tap();
  const details = viewer.getByRole("group", { name: "Image details" });
  await expect(details).toBeVisible();
  const orig = details.getByRole("link", { name: "Open original" });
  const ob = (await orig.boundingBox())!;
  expect(Math.min(ob.width, ob.height)).toBeGreaterThanOrEqual(43.5);
  await orig.focus();
  const popupPromise = page.waitForEvent("popup");
  await orig.press("Enter");
  const popup = await popupPromise;
  expect(popup.url()).toContain(`/media/${SAMPLE_PNG}`);
  await popup.close();

  await closeEsc(page, details);
  await expect(viewer).toBeVisible();
  await closeEsc(page, viewer);
  await expect(page.locator("#image")).toBeFocused();
});

test("Left and Right step through the images the page opens", async ({
  browser,
  serve,
}) => {
  const { before, after } = SHOT_SRC;
  const img = (s: string, alt: string) =>
    `<img src="${s}" width="120" height="60" alt="${alt}">`;
  const served = await serve(
    leafPage(
      "Images",
      `<h1>Images</h1><lf-shot id="pair" before="${before}" after="${after}" alt="the rail"></lf-shot>` +
        `<figure>${img(before, "Figure")}<figcaption>The figure</figcaption></figure>` +
        `<table><thead><tr><td></td><th scope="col">Light</th><th scope="col">Dark</th></tr></thead>` +
        `<tbody><tr><th scope="row">Before</th><td><a href="${after}">${img(after, "Light")}</a></td>` +
        `<td><a id="dark" href="${before}">${img(before, "Dark")}</a></td></tr></tbody></table>` +
        `<details><summary>Folded</summary>${img(after, "Folded")}</details>` +
        `<p><img id="solo" src="${after}" width="120" height="60" alt="Solo"></p>`,
    ),
    { files: shotFiles() },
  );
  const page = await openSized(browser, served.url, 520, 480);
  const viewer = viewerOf(page);
  const shown = viewer.locator("img.pswp__img");
  const place = viewer.locator(".lf-media-viewer-place");
  const caption = viewer.locator(".lf-media-viewer-caption");
  await page.locator("#pair a.lf-shot-open").first().click();
  await expect(shown).toHaveAttribute("alt", "Before: the rail");
  await expect(place).toHaveText("1/6");

  await page.evaluate(() => {
    const decode = HTMLImageElement.prototype.decode;
    HTMLImageElement.prototype.decode = function () {
      if (!this.closest(".lf-media-viewer-probe")) return decode.call(this);
      const d = Promise.withResolvers<void>();
      (window as MediaWindow).finishDecode = () => {
        HTMLImageElement.prototype.decode = decode;
        void decode.call(this).then(d.resolve);
      };
      return d.promise;
    };
  });
  await page.keyboard.press("ArrowRight");
  await page.waitForFunction(() => Boolean((window as MediaWindow).finishDecode));
  await expect(shown).toHaveAttribute("alt", "Before: the rail");
  await expect(place).toHaveText("1/6");
  await page.evaluate(() => (window as MediaWindow).finishDecode?.());
  await expect(shown).toHaveAttribute("alt", "After: the rail");
  await expect(place).toHaveText("2/6");

  for (const [words, at] of [
    ["The figure", "3/6"],
    ["Light · Before", "4/6"],
    ["Dark · Before", "5/6"],
  ] as const) {
    await page.keyboard.press("ArrowRight");
    await expect(caption).toHaveText(words);
    await expect(place).toHaveText(at);
  }
  await page.keyboard.press("ArrowRight");
  await expect(shown).toHaveAttribute("alt", "Solo");
  await expect(place).toHaveText("6/6");
  await page.keyboard.press("ArrowRight");
  await expect(place).toHaveText("1/6");
  await btn(viewer, "Previous image").click();
  await expect(shown).toHaveAttribute("alt", "Solo");

  const zoom = viewer.locator(".lf-media-viewer-zoom");
  await page.keyboard.press("z");
  await expect(zoom).toHaveText("Fit");
  const panned = viewer.locator(".pswp__zoom-wrap");
  const rest = await panned.evaluate((n) => getComputedStyle(n).transform);
  await page.keyboard.press("ArrowLeft");
  await expect(panned).not.toHaveCSS("transform", rest);
  await page.keyboard.press("z");
  await expect(zoom).toHaveText("100%");
  await page.keyboard.press("ArrowLeft");
  await expect(caption).toHaveText("Dark · Before");

  await page.evaluate(() => {
    const decode = HTMLImageElement.prototype.decode;
    HTMLImageElement.prototype.decode = function () {
      return this.closest(".lf-media-viewer-probe")
        ? new Promise(() => {})
        : decode.call(this);
    };
  });
  await page.keyboard.press("ArrowRight");
  await expect(place).toHaveText("5/6");
  await closeEsc(page, viewer);
  await expect(page.locator("#dark")).toBeFocused();
});

test(
  "an image grows from its place on the page and goes back to it as the viewer closes",
  { tag: ["@firefox", "@webkit"] },
  async ({ page, serve }) => {
    // A cropped picture, and moves that last a minute, so each reading places them.
    const served = await serve(
      leafPage(
        "Images",
        `<h1>Images</h1><p><img id="solo" src="${SHOT_SRC.after}" alt="Solo"></p>` +
          `<p><img id="next" src="${SHOT_SRC.before}" width="120" height="60" alt="Next"></p>` +
          `<div style="height:3000px"></div>`,
        {
          head: "<style>:root{--lf-motion-fold:60s}#solo{width:90px;height:90px;object-fit:cover}</style>",
        },
      ),
      { files: shotFiles() },
    );
    await page.emulateMedia({ reducedMotion: "no-preference" });
    await openPage(page, served.url);
    const solo = page.locator("#solo");
    const next = page.locator("#next");
    const viewer = viewerOf(page);
    const shown = viewer.locator("img.pswp__img");
    // The image on its way back, over the page.
    const back = page.locator(".lf-chrome > img:popover-open");
    const at = (moving: Locator, progress: number) =>
      moving.evaluate((image, progress) => {
        for (const played of document.getAnimations()) {
          if (played.effect?.getTiming().duration !== 60_000) continue;
          played.pause();
          played.currentTime = progress * 60_000;
        }
        const { x, y, width, height } = image.getBoundingClientRect();
        return { x, y, width, height };
      }, progress);
    const finish = (moving: Locator) =>
      moving.evaluate((image) => {
        for (const played of image.getAnimations()) played.finish();
      });
    type Place = Awaited<ReturnType<typeof at>>;
    const expectAt = (drawn: Place, place: Place) => {
      for (const side of ["x", "y", "width", "height"] as const)
        expect(drawn[side]).toBeCloseTo(place[side], 0);
    };
    const place = (await solo.boundingBox())!;

    await solo.click();
    await expect(shown).toBeVisible();
    await expect(btn(viewer, "Close image viewer")).toBeFocused();
    expectAt(await at(shown, 0), place);
    await expect(solo).toHaveCSS("filter", "opacity(0)");

    await test.step("a close on the way turns it back from where it is", async () => {
      const midway = await at(shown, 0.1);
      expect(midway.width).toBeGreaterThan(place.width);
      await page.keyboard.press("Escape");
      expect(await viewer.count()).toBe(0);
      expectAt(await at(back, 0), midway);
      await expect(solo).toHaveCSS("filter", "opacity(0)");
    });

    await test.step("the next key is the page's, and opening again ends the move", async () => {
      expect(await solo.evaluate((image) => image === document.activeElement)).toBe(
        true,
      );
      await page.keyboard.press("Enter");
      await expect(shown).toBeVisible();
      await expect(back).toHaveCount(0);
    });

    await test.step("the page's copy is out of sight until the image is home", async () => {
      await finish(shown);
      await rendered(page);
      const open = (await shown.boundingBox())!;
      expect(open.width).toBeGreaterThan(place.width);
      await expect(solo).toHaveCSS("filter", "opacity(0)");
      await page.keyboard.press("Escape");
      expectAt(await at(back, 0), open);
      expectAt(await at(back, 0.9999), place);
      await expect(solo).toHaveCSS("filter", "opacity(0)");
      await finish(back);
      await expect(back).toHaveCount(0);
      await expect(solo).toHaveCSS("filter", "none");
    });

    await test.step("an image stepped to goes to its own place, and a scroll ends it", async () => {
      await solo.click();
      await expect(shown).toBeVisible();
      await page.keyboard.press("ArrowRight");
      await expect(shown).toHaveAttribute("alt", "Next");
      await expect(solo).toHaveCSS("filter", "none");
      await expect(next).toHaveCSS("filter", "opacity(0)");
      await page.keyboard.press("Escape");
      expectAt(await at(back, 0.9999), (await next.boundingBox())!);
      await expect(next).toHaveCSS("filter", "opacity(0)");
      await page.mouse.wheel(0, 40);
      await expect(back).toHaveCount(0);
      await expect(next).toHaveCSS("filter", "none");
    });

    await test.step("a user who asked for less motion sees it close at once", async () => {
      await page.emulateMedia({ reducedMotion: "reduce" });
      await solo.click();
      await expect(shown).toBeVisible();
      await expect(solo).toHaveCSS("filter", "opacity(0)");
      await page.keyboard.press("Escape");
      expect(await back.count()).toBe(0);
      await expect(solo).toHaveCSS("filter", "none");
    });
  },
);

test("a step to a captioned image clamps in the top bar with details popover", async ({
  browser,
  serve,
}) => {
  const mkSvg = (fill: string) =>
    Buffer.from(
      `<svg xmlns="http://www.w3.org/2000/svg" width="900" height="1600"><rect width="900" height="1600" fill="${fill}"/></svg>`,
    );
  const [plain, captioned] = [mkSvg("teal"), mkSvg("olive")] as const;
  const names = [mediaName(plain, ".svg"), mediaName(captioned, ".svg")] as const;
  const longCaption = "What the second image shows, at length. ".repeat(12);
  const served = await serve(
    leafPage(
      "Images",
      `<h1>Images</h1><p><img id="plain" src="/media/${names[0]}" width="90" height="160" alt="Plain"></p>` +
        `<figure><img src="/media/${names[1]}" width="90" height="160" alt="Captioned">` +
        `<figcaption><strong>Second frame.</strong> ${longCaption}</figcaption></figure>`,
    ),
    { files: { [`media/${names[0]}`]: plain, [`media/${names[1]}`]: captioned } },
  );
  const page = await openSized(browser, served.url, 1280, 800);
  const viewer = viewerOf(page);
  const shown = viewer.locator("img.pswp__img");
  await page.locator("#plain").click();
  await expect(shown).toHaveAttribute("alt", "Plain");
  const headBefore = (await viewer.locator(".lf-media-viewer-head").boundingBox())!;
  await page.evaluate(() => {
    const w = window as MediaWindow;
    w.emptyFrames = 0;
    const f = () => {
      if (!document.querySelector(".lf-media-viewer .pswp__img")) w.emptyFrames! += 1;
      requestAnimationFrame(f);
    };
    requestAnimationFrame(f);
  });
  await page.keyboard.press("ArrowRight");
  await expect(shown).toHaveAttribute("alt", "Captioned");
  await rendered(page);
  const headAfter = (await viewer.locator(".lf-media-viewer-head").boundingBox())!;
  const imgBox = (await shown.boundingBox())!;
  const closeBox = (await btn(viewer, "Close image viewer").boundingBox())!;
  expect(Math.abs(headAfter.height - headBefore.height)).toBeLessThanOrEqual(1);
  expect(Math.abs(headAfter.width - 1280)).toBeLessThanOrEqual(1);
  expect(closeBox.x + closeBox.width).toBeLessThanOrEqual(1280);
  expect(await viewer.evaluate((el) => el.scrollWidth === el.clientWidth)).toBe(true);
  expect(imgBox.y).toBeGreaterThanOrEqual(headAfter.y + headAfter.height);
  expect(await page.evaluate(() => (window as MediaWindow).emptyFrames)).toBe(0);

  const caption = viewer.locator(".lf-media-viewer-caption");
  await expect(viewer.locator(".lf-media-viewer-title")).toHaveText("Second frame.");
  await caption.hover();
  await expect(page.locator(PREVIEW)).toHaveText(`Second frame. ${longCaption.trim()}`);
  await btn(viewer, "Image details").click();
  const details = viewer.getByRole("group", { name: "Image details" });
  await expect(details).toBeVisible();
  const detailsCap = details.locator(".lf-media-viewer-details-caption");
  await expect(detailsCap).toContainText("Second frame.");
  await expect(detailsCap).toContainText(longCaption.trim());

  await page.keyboard.press("ArrowLeft");
  await expect(shown).toHaveAttribute("alt", "Plain");
  await expect(detailsCap).toHaveCount(0);
  await expect(caption).not.toHaveAttribute("title", /./);
  await closeEsc(page, details);
  await page.keyboard.press("ArrowRight");
  await expect(shown).toHaveAttribute("alt", "Captioned");

  await resized(page, 390, 720);
  expect(await viewer.evaluate((el) => el.scrollWidth === el.clientWidth)).toBe(true);
  const nextBtn = btn(viewer, "Next image");
  const nextCap = (await nextBtn.boundingBox())!;
  expect(nextCap.x + nextCap.width).toBeLessThanOrEqual(390);
  await nextBtn.click();
  await expect(shown).toHaveAttribute("alt", "Plain");
  expect(Math.abs((await nextBtn.boundingBox())!.y - nextCap.y)).toBeLessThanOrEqual(1);
});

test("a step from an enlarged image to one that cannot show still steps", async ({
  browser,
  serve,
}) => {
  const broken = Buffer.from("not an image");
  const name = mediaName(broken, ".png");
  const served = await serve(
    leafPage(
      "Images",
      `<h1>Images</h1><p><img id="drawn" src="${SHOT_SRC.before}" width="120" height="60" alt="Drawn"></p>` +
        `<p><img src="/media/${name}" width="120" height="60" alt="Broken"></p>`,
    ),
    {
      files: {
        [SHOT_SRC.before.slice(1)]: examplePng(OTHER_PNG),
        [`media/${name}`]: broken,
      },
    },
  );
  const page = await openSized(browser, served.url, 520, 480);
  const viewer = viewerOf(page);
  const place = viewer.locator(".lf-media-viewer-place");
  const zoom = viewer.locator(".lf-media-viewer-zoom");
  await page.locator("#drawn").click();
  await expect(viewer.locator("img.pswp__img")).toBeVisible();
  await page.keyboard.press("z");
  await expect(zoom).toHaveText("Fit");
  await btn(viewer, "Next image").click();
  const stage = viewer.locator(".lf-media-viewer-stage");
  await expect(stage).toContainText("This image can’t be shown");
  await expect(stage.getByRole("link", { name: "Open original" })).toHaveAttribute(
    "href",
    new RegExp(`/media/${name.replace(".", "\\.")}$`),
  );
  await expect(place).toHaveText("2/2");
  await expect(zoom).toHaveText("100%");
  await expect(zoom).toHaveAttribute("aria-disabled", "true");
  await page.keyboard.press("ArrowLeft");
  await expect(place).toHaveText("1/2");
  await expect(viewer.locator("img.pswp__img")).toHaveAttribute("alt", "Drawn");
});

test("replacing a preview retires its pending decode", async ({ page, serve }) => {
  const links = Object.entries(SHOT_SRC)
    .map(
      ([n, s]) =>
        `<a id="${n}" href="${s}"><img src="${s}" width="180" height="90" alt="${n}"></a>`,
    )
    .join("");
  const served = await serve(leafPage("Images", `<h1>Images</h1>${links}`), {
    files: shotFiles(),
  });
  await openPage(page, served.url);
  await page.evaluate((src) => {
    const decode = HTMLImageElement.prototype.decode;
    HTMLImageElement.prototype.decode = function () {
      const dec = decode.call(this);
      if (
        !this.closest(".lf-media-viewer-probe") ||
        !new URL(this.src).pathname.endsWith(src)
      )
        return dec;
      return dec.then(() => {
        const p = Promise.withResolvers<void>();
        (window as MediaWindow).finishOldDecode = p.resolve;
        return p.promise;
      });
    };
  }, SHOT_SRC.before);
  const [first, second] = [page.locator("#before"), page.locator("#after")];
  const secondUrl = await second.evaluate((l) => (l as HTMLAnchorElement).href);
  const viewer = viewerOf(page);
  const image = viewer.locator("img.pswp__img");
  const close = btn(viewer, "Close image viewer");

  await first.click();
  await page.waitForFunction(() => Boolean((window as MediaWindow).finishOldDecode));
  await expect(image).toHaveCount(0);
  expect(await widgetPreparation.call("preparationsSettled", page)).toBe(false);

  await second.evaluate((l) => (l as HTMLAnchorElement).click());
  await expect(image).toHaveAttribute("src", secondUrl);
  await oneFrame(page);
  await page.waitForFunction(
    () =>
      (globalThis.__leafRenderDriver.renderingState() as Record<string, boolean>)[
        "updatesSettled"
      ] === true,
  );
  expect(await widgetPreparation.call("preparationsSettled", page)).toBe(true);
  await page.evaluate(() => (window as MediaWindow).finishOldDecode?.());
  await rendered(page);
  await expect(image).toHaveAttribute("src", secondUrl);
  await expect(image).toBeVisible();
  await expect(close).toBeFocused();
  await close.click();
  await expect(second).toBeFocused();
});

test("a capture in a table or reply table is named by its heads", async ({
  page,
  serve,
}) => {
  const cell = (id: string) =>
    `<td><a id="${id}" href="/media/${SAMPLE_PNG}"><img src="/media/${SAMPLE_PNG}" width="180" height="75" alt="Release output"></a></td>`;
  const served = await serve(
    leafPage(
      "Captures",
      "<h1>Captures</h1><table id=grid><thead><tr><td></td><th scope=col>Light</th><th scope=col>Dark</th></tr></thead>" +
        `<tbody><tr><th scope=row>Before</th>${cell("light-before")}${cell("dark-before")}</tr>` +
        `<tr><th scope=row>After</th>${cell("light-after")}${cell("dark-after")}</tr></tbody>` +
        `<tbody><tr><td></td><th>Light</th><th>Dark</th></tr><tr><th scope=row>Later</th>${cell("light-later")}${cell("dark-later")}</tr></tbody></table>` +
        "<table id=spanned><tbody><tr><td rowspan=2 colspan=2></td><th colspan=2>Light</th><th colspan=2>Dark</th></tr>" +
        "<tr><th>Before</th><th>After</th><th>Before</th><th>After</th></tr>" +
        `<tr><th scope=row rowspan=2>Phone</th><th scope=row>Portrait</th>${[0, 1, 2, 3].map((n) => cell(`portrait-${n}`)).join("")}</tr>` +
        `<tr><th scope=row>Landscape</th>${[0, 1, 2, 3].map((n) => cell(`landscape-${n}`)).join("")}</tr></tbody></table>`,
    ),
    { files: { [`media/${SAMPLE_PNG}`]: examplePng(SAMPLE_PNG) } },
  );
  const md = `[![Release output](/media/${SAMPLE_PNG})](/media/${SAMPLE_PNG})`;
  await appendComment(
    served,
    `| | Light | Dark |\n|---|---|---|\n| Before | ${md} | ${md} |`,
    { author: "agent" },
  );
  await openPage(page, served.url);
  const viewer = viewerOf(page);

  await test.step("page tables with spanning and repeated headers", async () => {
    for (const [link, caption] of [
      ["dark-before", "Dark · Before"],
      ["light-after", "Light · After"],
      ["dark-later", "Dark · Later"],
      ["portrait-0", "Light · Before · Phone · Portrait"],
      ["landscape-3", "Dark · After · Phone · Landscape"],
    ] as const) {
      await page.locator(`#${link}`).click();
      await expect(viewer.locator(".lf-media-viewer-caption")).toHaveText(caption);
      await closeEsc(page, viewer);
    }
  });

  await test.step("Markdown table in an agent message", async () => {
    await page.keyboard.press("t");
    const thread = page.locator(PANEL_THREAD);
    await expect(thread).toBeVisible();
    for (const [i, caption] of (["Light", "Dark"] as const).entries()) {
      await thread.locator(`a[href$="/media/${SAMPLE_PNG}"]`).nth(i).click();
      await expect(viewer.locator(".lf-media-viewer-caption")).toHaveText(caption);
      await closeEsc(page, viewer);
    }
  });
});

test("details callout shows metadata and dismisses before viewer", async ({
  browser,
  serve,
}) => {
  const served = await serve(
    leafPage(
      "Details",
      `<h1>Details</h1><table><thead><tr><td></td><th scope="col">Prototype B</th></tr></thead>` +
        `<tbody><tr><th scope="row">Desktop 1728px</th><td><img id="tbl-img" src="/media/${OTHER_PNG}" width="240" height="160" alt="Prototype B side list"></td></tr></tbody></table>` +
        `<p><img id="svg-img" src="/media/${DIAGRAM}" width="200" height="100" alt="Release flow"></p>`,
    ),
    {
      files: {
        [`media/${OTHER_PNG}`]: examplePng(OTHER_PNG),
        [`media/${DIAGRAM}`]: DIAGRAM_SVG,
      },
    },
  );
  const page = await openSized(browser, served.url, 640, 480);
  const viewer = viewerOf(page);
  await page.locator("#tbl-img").click();
  await expect(viewer.locator("img.pswp__img")).toBeVisible();
  await expect(viewer.locator(".lf-media-viewer-title")).toHaveText("Prototype B");
  await expect(viewer.locator(".lf-media-viewer-detail")).toHaveText("Desktop 1728px");

  const detailsBtn = btn(viewer, "Image details");
  await detailsBtn.click();
  const details = viewer.getByRole("group", { name: "Image details" });
  await expect(details).toBeVisible();
  await expect(detailsBtn).toHaveAttribute("aria-expanded", "true");
  for (const text of ["Prototype B", "Desktop 1728px"]) {
    await expect(details.locator(".lf-media-viewer-details-caption")).toContainText(
      text,
    );
  }
  for (const text of ["960 × 640 px", "(Fit)", "Prototype B side list", "PNG"]) {
    await expect(details).toContainText(text);
  }
  await page.keyboard.press("z");
  await expect(details).toContainText("100% (Actual)");
  await page.keyboard.press("z");
  await expect(details).toContainText("(Fit)");

  const violations = (await seriousAxeViolations(page)).filter(
    (v) =>
      !(
        v.id === "label-content-name-mismatch" &&
        v.nodes.every((n) => (n.html ?? "").includes('data-lf-command="image.zoom"'))
      ),
  );
  expect(violations).toEqual([]);

  await page.mouse.click(8, 240);
  await expect(details).toBeHidden();
  await expect(detailsBtn).toHaveAttribute("aria-expanded", "false");
  await expect(viewer).toBeVisible();

  await page.keyboard.press("ArrowRight");
  await expect(viewer.locator("img.pswp__img")).toHaveAttribute("alt", "Release flow");
  await detailsBtn.click();
  await expect(details).toBeVisible();
  await expect(details.locator(".lf-media-viewer-details-caption")).toHaveCount(0);
  await expect(details).not.toContainText("Resolution");
  for (const text of ["Fit", "Release flow", "SVG"])
    await expect(details).toContainText(text);
  await closeEsc(page, details);
  await expect(viewer).toBeVisible();
  await closeEsc(page, viewer);
});

test("an image-only anchored comment box names and lays out the draft it keeps", async ({
  page,
  serve,
}) => {
  const width = 390;
  const served = await serve(LONG_PAGE);
  await openPage(page, served.url);
  await resized(page, width, 844);
  await page.locator("#p1").click({ clickCount: 3 });
  const field = page.locator(".lf-response-control");
  await expect(field).toBeVisible();
  await field.click();
  await rendered(page);
  const bar = page.locator(".lf-anchored-comment-box");
  const before = [await bar.boundingBox(), await field.boundingBox()] as const;

  const pasted = 6;
  const kept = pasted - 1;
  await pasteImage(field, examplePng(SAMPLE_PNG), pasted);
  await expect(field).toHaveJSProperty("value", "");
  const shelf = page.locator(".lf-anchored-comment-box .lf-compose-media");
  await expect(shelf.locator("img")).toHaveCount(pasted);
  await rendered(page);
  expect([await bar.boundingBox(), await field.boundingBox()]).toEqual(before);
  const fb = before[1]!;
  for (const pic of await shelf.locator(".lf-compose-media-open").all()) {
    expect((await pic.boundingBox())!.y).toBeGreaterThanOrEqual(fb.y + fb.height);
  }
  expect(fb.x + fb.width).toBeLessThanOrEqual(width);
  expect(
    await shelf.evaluate((el) => ({
      display: getComputedStyle(el).display,
      overflowX: getComputedStyle(el).overflowX,
      scrolls: el.scrollWidth > el.clientWidth,
    })),
  ).toEqual({ display: "flex", overflowX: "auto", scrolls: true });

  await btn(shelf, `Remove image, 2 of ${pasted}`).click();
  await rendered(page);
  await expect(shelf).toBeVisible();
  await expect(shelf.locator(":scope > .lf-compose-media-item")).toHaveCount(kept);
  await expect(field).toBeFocused();
  await expect(shelf.locator("img")).toHaveCount(kept);
  const labels = (sel: string) =>
    shelf.locator(sel).evaluateAll((bs) => bs.map((b) => b.getAttribute("aria-label")));
  const remLabels = Array.from(
    { length: kept },
    (_, i) => `Remove image, ${i + 1} of ${kept}`,
  );
  const viewLabels = Array.from(
    { length: kept },
    (_, i) => `View image, ${i + 1} of ${kept}`,
  );
  expect(await labels(".lf-compose-media-remove")).toEqual(remLabels);
  expect(await labels(".lf-compose-media-open")).toEqual(viewLabels);

  await closeEsc(page, page.locator(".lf-anchored-comment-box-draft"));
  await page.locator("#p1").click({ clickCount: 3 });
  await expect(field).toBeVisible();
  await field.click();
  await expect(shelf.locator("img")).toHaveCount(kept);
  expect(await labels(".lf-compose-media-remove")).toEqual(remLabels);

  await sending(page, "the retained image draft", () =>
    page.keyboard.press("ControlOrMeta+Enter"),
  );
  const comments = (await served.readEvents()).filter((e) => e.kind === "comment");
  expect(comments).toHaveLength(1);
  expect(String(comments[0]!["text"]).split("\n")).toEqual(
    Array.from({ length: kept }, () => SAMPLE_MARKDOWN)
      .join("\n\n")
      .split("\n"),
  );
  await expect(page.locator(".lf-anchored-comment-box-draft")).toBeHidden();
});

for (const [id, placement, attach] of [
  [
    "below-its-passage",
    "bottom",
    (field: Locator) => pasteImage(field, examplePng(SAMPLE_PNG)),
  ],
  ["above-it-a-short-picture", "top", (field: Locator) => pasteSolid(field, 240, 8)],
] as const) {
  test(`a tap at the comment field's edge keeps its pictures and focus (${id})`, async ({
    browser,
    serve,
  }) => {
    const served = await serve(LONG_PAGE);
    const page = await openSized(browser, served.url, 900, 900, {
      hasTouch: true,
      isMobile: true,
    });
    let passage = page.locator("#p1");
    if (placement === "top") {
      passage = page.locator("#p20");
      await passage.evaluate((p) => {
        p.scrollIntoView({ block: "end" });
        scrollBy(0, 80);
      });
    }
    await passage.click({ clickCount: 3 });
    await page.locator('.lf-fp-field leaf-text[data-lf-says="selection"]').click();
    const field = page.locator(".lf-response-control");
    await field.click();
    await attach(field);
    const remove = btn(page, "Remove image", true);
    await expect(remove).toBeVisible();
    await rendered(page);
    await expect(page.locator(".lf-anchored-comment-box")).toHaveAttribute(
      "data-lf-placement",
      new RegExp(`^${placement}`),
    );
    const box = (await page
      .locator(".lf-anchored-comment-box .lf-compose-field")
      .boundingBox())!;
    const mark = (await remove.boundingBox())!;
    const x = mark.x + mark.width / 2;
    const y = placement === "bottom" ? box.y + box.height - 3 : box.y + 3;
    expect(x).toBeGreaterThan(box.x);
    expect(x).toBeLessThan(box.x + box.width);
    await page.touchscreen.tap(x, y);
    await rendered(page);
    await expect(
      page.locator(".lf-anchored-comment-box .lf-compose-media img"),
    ).toHaveCount(1);
    await expect(field).toBeFocused();
  });
}

for (const picture of ["drawn", "pasted"] as const) {
  test(`a box held at the window's top hangs its pictures inside the window (${picture})`, async ({
    page,
    serve,
  }) => {
    const served = await serve(NATIVE_FRAME_PAGE);
    await openPage(page, served.url);
    await resized(page, 1200, 1000);
    const sketch = page.locator("#visuals svg").nth(1);
    if (picture === "drawn") await drawOver(page, sketch);
    else {
      await sketch.click({ modifiers: ["Alt"], position: { x: 200, y: 100 } });
      const field = page.locator(".lf-response-control");
      await field.click();
      await pasteSolid(field, 240, 160);
    }
    expect(await page.evaluate(() => scrollY)).toBe(0);
    const bar = page.locator(".lf-anchored-comment-box");
    await expect(bar).toHaveAttribute("data-lf-placement", "top-start");
    const shelf = bar.locator(".lf-compose-media");
    const controls = shelf.getByRole("button");
    await expect(controls).toHaveCount(picture === "drawn" ? 3 : 2);
    for (const c of await controls.all()) await expect(c).toBeInViewport({ ratio: 1 });
    const fb = (await bar.locator(".lf-compose-field").boundingBox())!;
    expect(
      (await shelf.locator(".lf-compose-media-open").boundingBox())!.y,
    ).toBeGreaterThanOrEqual(fb.y + fb.height);
    await btn(shelf, /^Remove/).click();
    await expect(shelf).toBeHidden();
  });
}

test("capture leaves selected content visible through drag, and keyboard moves, resizes, and attaches the area", async ({
  browser,
  serve,
}) => {
  const { page } = await openCapturePage(browser, serve);

  await test.step("selected content stays unobscured through small and reversed drags", async () => {
    const target = (await page.locator("#capture-copy").boundingBox())!;
    const [left, top] = [Math.trunc(target.x) + 100, Math.trunc(target.y) + 4];
    const surface = await openCaptureArea(page);
    await page.mouse.move(left, top);
    await page.mouse.down();

    const shots: {
      dx: number;
      dy: number;
      clip: { x: number; y: number; width: number; height: number };
      shot: Buffer;
    }[] = [];
    for (const [dx, dy] of [
      [4, 4],
      [88, 44],
      [180, 90],
      [-88, -44],
    ] as const) {
      await page.mouse.move(left + dx, top + dy, { steps: 3 });
      const clip = (await surface.locator(".lf-region-selection").boundingBox())!;
      shots.push({ dx, dy, clip, shot: await page.screenshot({ clip }) });
    }
    await page.keyboard.press("Escape");
    await page.mouse.up();
    await expect(surface).toBeHidden();
    await expect(page.locator(".lf-compose-media-item")).toHaveCount(0);
    await rendered(page);
    for (const { dx, dy, clip, shot } of shots) {
      expect(
        shot.equals(await page.screenshot({ clip })),
        `Capture paint obscures selected content during ${dx}×${dy} drag`,
      ).toBe(true);
    }
  });

  await test.step("keyboard arrows draw, move, resize, and Enter attaches the area", async () => {
    const surface = await openCaptureArea(page);
    const selection = surface.locator(".lf-region-selection");
    await page.keyboard.press("Enter");
    await expect(surface).toBeVisible();
    await page.keyboard.press("ArrowLeft");
    await expect(selection).toBeVisible();
    const shown = (await selection.boundingBox())!;
    for (const key of [
      "ArrowRight",
      "ArrowDown",
      "Shift+ArrowRight",
      "Shift+ArrowUp",
    ]) {
      await page.keyboard.press(key);
    }
    const moved = (await selection.boundingBox())!;
    expect(moved.x).toBeCloseTo(shown.x + 10, 1);
    expect(moved.y).toBeCloseTo(shown.y + 10, 1);
    expect(moved.width).toBeCloseTo(shown.width + 10, 1);
    expect(moved.height).toBeCloseTo(shown.height - 10, 1);

    await attachOn(page, () => page.keyboard.press("Enter"));
    await expect(surface).toBeHidden();
    const attachment = page.locator(".lf-compose-media-item img");
    await expect(attachment).toHaveAttribute("src", /\/media\//);
    await expect(attachment).toHaveJSProperty(
      "naturalWidth",
      Math.round(moved.width * 2),
    );
    await expect(attachment).toHaveJSProperty(
      "naturalHeight",
      Math.round(moved.height * 2),
    );
  });
});

test("a capture of no target opens its comment in view and Escape puts it away", async ({
  page,
  serve,
}) => {
  const served = await serve(
    leafPage("Capture", "<p>Plain words that no target names.</p>"),
  );
  await openPage(page, served.url);
  const surface = await openCaptureArea(page);
  await page.keyboard.press("ArrowLeft");
  await attachOn(page, () => page.keyboard.press("Enter"));
  await expect(surface).toBeHidden();
  const field = page.locator(".lf-anchored-comment-box .lf-response-control");
  await expect(field).toBeFocused();
  await expect(field).toBeInViewport();
  await expect(page.locator(".lf-compose-media-item img")).toBeInViewport();
  await page.keyboard.press("Escape");
  await expect(field).toHaveCount(0);
});

test("a capture that fails to draw says so over the box, which keeps the words typed", async ({
  browser,
  serve,
}) => {
  const { page } = await openCapturePage(browser, serve);
  await page.route("**/snapdom.esm.js", (r) =>
    r.fulfill({ contentType: "text/javascript", body: RENDERER_FAILING_ONCE }),
  );
  const target = (await page.locator("#capture-target").boundingBox())!;
  const [left, top] = [Math.trunc(target.x) + 10, Math.trunc(target.y) + 10];
  const surface = await openCaptureArea(page);
  const drag = async () => {
    await dragMouse(page, left, top, left + 200, top + 120, 4);
    await page.mouse.up();
  };

  const field = page.locator(".lf-anchored-comment-box .lf-response-control");
  await holdRoutes(page, "**/snapdom.esm.js?draws", async (held) => {
    await drag();
    await held;
    await page.keyboard.type("Why green");
  });
  const cover = page.locator(".lf-anchored-comment-box .lf-compose-error");
  await expect(cover).toContainText("Not captured — the renderer failed");
  await expect(surface).toBeHidden();
  await page.keyboard.type("?");
  await expect(cover).toBeHidden();
  await expect(field).toBeFocused();
  await expect(field).toHaveJSProperty("value", "Why green?");
  await expect(page.locator(".lf-compose-media-item")).toHaveCount(0);

  await openCaptureArea(page);
  await attachOn(page, drag);
  await expect(surface).toBeHidden();
  const attachment = page.locator(".lf-compose-media-item img");
  await expect(attachment).toHaveAttribute("src", /\/media\//);
  await expect(attachment).toHaveJSProperty("naturalWidth", 400);
  await expect(attachment).toHaveJSProperty("naturalHeight", 240);
});

test("capture's keys claim the page until Escape puts it away", async ({
  browser,
  serve,
}) => {
  const { page } = await openCapturePage(browser, serve);
  await page.keyboard.press("?");
  await page
    .locator('.lf-command-reference [role=option][data-lf-command="capture.area.open"]')
    .click();
  const surface = page.getByRole("region", { name: "Capture area", exact: true });
  await expect(surface).toBeVisible();
  const area = surface.locator(".lf-region-selection");
  await expect(area).toBeHidden();
  await page.keyboard.press("ArrowLeft");
  await expect(area).toBeVisible();
  const width = (await area.boundingBox())!.width;
  await page.keyboard.press("Shift+ArrowRight");
  await expect
    .poll(async () => (await area.boundingBox())?.width ?? 0)
    .toBeGreaterThan(width);
  const mode = page.locator("html");
  await page.keyboard.press("w");
  await expect(mode).not.toHaveAttribute("data-lf-draw-mode", "");
  await closeEsc(page, surface);
  await page.keyboard.press("w");
  await expect(mode).toHaveAttribute("data-lf-draw-mode", "");
});

test("capture replaces draw mode and owns page input", async ({ page, serve }) => {
  const served = await serve(
    leafPage(
      "Capture while drawing",
      '<h1>Capture while drawing</h1><section id="capture-zone" style="margin-top:160px;height:300px;background:#eaf1ef">' +
        '<label><input type="checkbox" aria-label="Enable annotation"> Enable annotation</label>' +
        "<p>The capture gesture must not activate the checkbox or draw on this passage.</p></section>",
    ),
  );
  await openPage(page, served.url);
  const control = page.getByRole("checkbox", { name: "Enable annotation" });
  await control.check();
  await expect(control).toBeChecked();
  await control.uncheck();
  await page.keyboard.press("w");
  await expect(page.locator("html")).toHaveAttribute("data-lf-draw-mode", "");
  const before = await served.readEvents();

  for (const attach of [false, true] as const) {
    const surface = await openCaptureArea(page);
    const selection = surface.locator(".lf-region-selection");
    const box = (await control.boundingBox())!;
    const [left, top] = [box.x + box.width / 2, box.y + box.height / 2];

    await page.mouse.click(left, top);
    await rendered(page);
    await expect(surface).toBeVisible();
    await expect(selection).toBeHidden();
    await expect(control).not.toBeChecked();
    await expect(page.locator(".lf-drawing-mark")).toHaveCount(0);
    await expect(page.locator(".lf-response-control")).toBeHidden();

    await dragMouse(page, left, top, left + 180, top + 100, 5);
    const sel = (await selection.boundingBox())!;
    expect(sel.width).toBeCloseTo(180, 1);
    expect(sel.height).toBeCloseTo(100, 1);
    if (attach) {
      await attachOn(page, () => page.mouse.up());
      await expect(page.locator(".lf-compose-media-item img")).toBeVisible();
    } else {
      await page.keyboard.press("Escape");
      await page.mouse.up();
    }
    await rendered(page);
    await expect(surface).toBeHidden();
    await expect(page.locator("html")).not.toHaveAttribute("data-lf-draw-mode", "");
    await expect(page.locator(".lf-drawing-mark")).toHaveCount(0);
    await expect(control).not.toBeChecked();
    expect(await served.readEvents()).toEqual(before);
    if (!attach) {
      await page.keyboard.press("w");
      await expect(page.locator("html")).toHaveAttribute("data-lf-draw-mode", "");
    }
  }
});

test("a capture attaches to the box an error stood over", async ({ page, serve }) => {
  const served = await serve(LONG_PAGE);
  await openPage(page, served.url);
  const target = page.locator("#p3");
  await target.scrollIntoViewIfNeeded();
  await target.click({ clickCount: 3 });
  await page.keyboard.press("c");
  const box = page.locator(".lf-response-control");
  await writeField(box, "Words a refusal handed back.");
  await raisedErrors.call("raiseAbout", box, "Not taken — refused before append");
  const cover = page.locator(".lf-anchored-comment-box .lf-compose-error");
  await expect(cover).toBeVisible();
  await closeEsc(page, box);

  const surface = await openCaptureArea(page);
  const area = (await target.boundingBox())!;
  await dragMouse(page, area.x + 20, area.y + 5, area.x + 220, area.y + 60, 5);
  await attachOn(page, () => page.mouse.up());
  await expect(surface).toBeHidden();
  await expect(page.locator(".lf-compose-media-item img")).toBeVisible();
  await expect(cover).toBeHidden();
});

test("capture area anchors the page as it stands at confirmation", async ({
  browser,
  serve,
}) => {
  const source = leafPage(
    "Capture after the page changes",
    '<h1>Capture current content</h1><section id="capture-first" class="capture-zone">First area</section>' +
      '<section id="capture-second" class="capture-zone">Second area</section>',
    {
      head:
        "<style>.capture-zone{position:fixed;top:240px;width:180px;height:120px;background:rgb(10,150,30)}" +
        "#capture-first{left:100px}#capture-second{left:650px}" +
        "@media (max-width:1000px){#capture-first{left:650px}#capture-second{left:100px}}</style>",
    },
  );
  const served = await serve(source);
  const page = await openSized(browser, served.baseUrl, 1200, 900);
  const surface = await openCaptureArea(page);
  await resized(page, 900, 900);
  await served.publish(
    2,
    source.replace('id="capture-first"', 'id="capture-revised"'),
    "Replace the first capture area",
  );
  await told(page);
  // The version waits until the capture is over.
  await expect(page.locator("#capture-revised")).toHaveCount(0);
  await expect(surface).toBeVisible();
  const target = (await page.locator("#capture-second").boundingBox())!;
  await dragMouse(page, target.x + 20, target.y + 20, target.x + 100, target.y + 80);
  await attachOn(page, () => page.mouse.up());
  await expect(surface).toBeHidden();
  await expect(page.locator(".lf-compose-media-item img")).toBeVisible();
  const field = page.locator(".lf-anchored-comment-box leaf-text");
  await expect(field).toBeFocused();
  await sending(page, "the capture of the current page target", () =>
    field.press("ControlOrMeta+Enter"),
  );
  const comment = (await served.readEvents()).at(-1);
  expect(comment?.kind).toBe("comment");
  expect((comment?.["anchor"] as { element?: string } | undefined)?.element).toBe(
    "capture-second",
  );
  await expect(page.locator("#capture-revised")).toBeVisible();
});

test("capture in Design keeps the exact repeated control", async ({ page, serve }) => {
  const rows = ["api", "web", "worker"]
    .map((n) => `<p>${n} <button aria-label="Delete row">Remove</button></p>`)
    .join("");
  const served = await serve(
    leafPage("Capture a control", `<h1>Rows</h1><section id="rows">${rows}</section>`),
  );
  await openPage(page, served.url);
  await page.keyboard.press("l");
  const surface = await openCaptureArea(page, true);
  const t = (await btn(page, "Delete row", true).nth(1).boundingBox())!;
  await dragMouse(page, t.x, t.y, t.x + t.width, t.y + t.height);
  await attachOn(page, () => page.mouse.up());
  await expect(surface).toBeHidden();
  await expect(page.locator(".lf-compose-media-item img")).toBeVisible();
  await sending(page, "the capture of the middle repeated control", () =>
    page.locator(".lf-response-control").press("ControlOrMeta+Enter"),
  );
  const comment = (await served.readEvents()).findLast((e) => e.kind === "comment");
  const anchor = comment?.["anchor"] as
    | {
        element?: string;
        name?: string;
        quote?: string;
        prefix?: string;
        suffix?: string;
      }
    | undefined;
  expect(anchor?.element).toBe("rows");
  expect(anchor?.name).toBe("Delete row");
  expect(anchor?.quote).toBe("Remove");
  expect(`${anchor?.prefix ?? ""}${anchor?.suffix ?? ""}`).toContain("web");
});

test("the viewer's keys stand at its own scope", async ({ page, serve }) => {
  const served = await serve(
    leafPage(
      "Viewer keys",
      `<h1>Viewer keys</h1><p><img id="first" src="${SHOT_SRC.before}" width="120" height="60" alt="First"></p>` +
        `<p><img id="second" src="${SHOT_SRC.after}" width="120" height="60" alt="Second"></p>`,
    ),
    { files: shotFiles() },
  );
  await openPage(page, served.url);
  const viewer = viewerOf(page);
  await page.locator("#first").focus();
  await page.keyboard.press("Enter");
  await expect(viewer).toBeVisible();
  await expect(viewer.locator(".lf-media-viewer-place")).toHaveText("1/2");
  await expect(btn(viewer, "Next image", true)).toHaveAttribute(
    "aria-keyshortcuts",
    "ArrowRight",
  );
  await page.keyboard.press("ArrowRight");
  await expect(viewer.locator(".lf-media-viewer-place")).toHaveText("2/2");
  await page.keyboard.press("w");
  await expect(page.locator("html")).not.toHaveAttribute("data-lf-draw-mode", "");
  await closeEsc(page, viewer);
  await expect(page.locator("#second")).toBeFocused();
});

test(
  "c in the viewer comments on the image on screen",
  { tag: ["@firefox", "@webkit"] },
  async ({ page, serve }) => {
    const served = await serve(
      leafPage(
        "Viewer comments",
        `<h1>Viewer comments</h1><p><img id="first" src="${SHOT_SRC.before}" width="120" height="60" alt="First"></p>` +
          `<div style="height: 2000px"></div><p><img id="second" src="${SHOT_SRC.after}" width="120" height="60" alt="Second"></p>` +
          `<p id="discussed"><img id="third" src="${SHOT_SRC.before}" width="120" height="60" alt="Third"></p>` +
          `<dialog id="modal"><img id="fourth" src="${SHOT_SRC.after}" width="120" height="60" alt="Fourth"></dialog>`,
      ),
      { files: shotFiles() },
    );
    await appendComment(served, "Too dark", {
      anchor: { element: "discussed" },
    });
    await openPage(page, served.url);
    const viewer = viewerOf(page);
    const words = "only 1 of 2 looks right";

    await page.evaluate(() => {
      const { port1, port2 } = new MessageChannel();
      port1.onmessage = () => {
        (window as MediaWindow).afterC = Boolean(
          document.activeElement?.matches("leaf-text"),
        );
      };
      addEventListener(
        "keydown",
        (e) => {
          if (e.key === "c") port2.postMessage(null);
        },
        true,
      );
    });
    const commentFromViewer = async () => {
      await page.keyboard.press("c");
      await page.waitForFunction(() => (window as MediaWindow).afterC !== undefined);
      expect(await page.evaluate(() => (window as MediaWindow).afterC)).toBe(true);
      await page.keyboard.type(words);
      await expect(viewer).toBeHidden();
      await expect(page.locator("leaf-text:focus")).toHaveJSProperty("value", words);
    };

    await page.locator("#first").focus();
    await page.keyboard.press("Enter");
    await page.keyboard.press("ArrowRight");
    await expect(viewer.locator(".lf-media-viewer-place")).toHaveText("2/3");
    await commentFromViewer();
    expect((await storedDrafts(page))['comment:[["element","second"]]']?.text).toBe(
      words,
    );

    await page.keyboard.press("Escape");
    await page.evaluate(() =>
      (document.querySelector("#modal") as HTMLDialogElement).showModal(),
    );
    await page.locator("#fourth").click();
    await expect(viewer).toBeVisible();
    await page.keyboard.press("c");
    await rendered(page);
    await expect(viewer).toBeVisible();
    await closeEsc(page, viewer);

    await page.evaluate(() => {
      (document.querySelector("#modal") as HTMLDialogElement).close();
      delete (window as MediaWindow).afterC;
      HTMLImageElement.prototype.decode = () => new Promise(() => {});
    });
    await page.locator("#third").focus();
    await page.keyboard.press("Enter");
    await expect(viewer).toBeVisible();
    await expect(viewer.locator("img.pswp__img")).toHaveCount(0);
    await page.keyboard.press("?");
    const headingId = await page
      .locator(".lf-command-reference h3")
      .filter({ hasText: /^Image viewer$/ })
      .getAttribute("id");
    expect(headingId).toBeTruthy();
    await expect(
      page
        .locator(`[role=group][aria-labelledby="${headingId!}"]`)
        .filter({ hasText: "comment on the image" }),
    ).toBeVisible();
    await page.keyboard.press("Escape");
    await commentFromViewer();
    // The picture takes a thread of its own, past the one on the paragraph around it.
    expect((await storedDrafts(page))['comment:[["element","third"]]']?.text).toBe(
      words,
    );
  },
);

test(
  "Comment in the viewer passes over the threads rings are drawn in",
  { tag: ["@firefox", "@webkit"] },
  async ({ page, serve }) => {
    const served = await serve(
      leafPage(
        "Ringed pictures",
        `<h1>Ringed pictures</h1><p><img id="wall" src="${SHOT_SRC.before}" width="300" height="150" alt="Wall"></p>` +
          `<lf-shot id="pair" alt="the wall" before="${SHOT_SRC.before}" after="${SHOT_SRC.after}"></lf-shot>`,
      ),
      { files: shotFiles() },
    );
    const ring = (anchor: { element: string; part?: string }) =>
      served.appendEvent({
        kind: "comment",
        author: "user",
        revision: 1,
        text: "Is this rotten?",
        anchor,
        drawing: {
          strokes: [
            [
              [20, 20],
              [50, 40],
              [20, 20],
            ],
          ],
          box: [300, 150],
          viewport: [1280, 720],
          scheme: "light",
        },
      });
    await ring({ element: "wall" });
    const whole = await appendComment(served, "Which wall is this?", {
      anchor: { element: "wall" },
    });
    await ring({ element: "pair", part: "image:before" });
    await openPage(page, served.url);
    const fromViewer = async (picture: Locator, words: string) => {
      await picture.click();
      await viewerOf(page)
        .getByRole("button", { name: "Comment on the image" })
        .click();
      await page.keyboard.type(words);
      await sending(page, words, () => page.keyboard.press("Enter"));
      return (await served.readEvents()).at(-1)!;
    };

    // The thread on the whole picture stands behind the ring's.
    const reply = await fromViewer(page.locator("#wall"), "The north one?");
    expect([reply.kind, reply["parent"]]).toEqual(["reply", whole]);
    const pair = page.locator("#pair img").first();
    const own = await fromViewer(pair, "And the crack?");
    expect([own.kind, own["anchor"]]).toEqual([
      "comment",
      expect.objectContaining({ element: "pair", part: "image:before" }),
    ]);
    const next = await fromViewer(pair, "How long is it?");
    expect([next.kind, next["parent"]]).toEqual(["reply", own["id"]]);
  },
);

test(
  "a finger zooms an open image, comments on it, and closes it by a tap beside it",
  { tag: "@webkit" },
  async ({ browser, serve }) => {
    const served = await serve(
      leafPage(
        "Viewer taps",
        `<h1>Viewer taps</h1><p><img id="shot" src="${SHOT_SRC.before}" width="300" height="150" alt="First"></p>` +
          `<p><button id="under" style="width: 100%; height: 600px">Under the viewer</button></p>`,
      ),
      { files: shotFiles() },
    );
    const page = await openSized(browser, served.url, 390, 844, { hasTouch: true });
    const viewer = viewerOf(page);
    const zoom = viewer.locator(".lf-media-viewer-zoom");
    await page.locator("#shot").tap();
    const image = viewer.locator("img.pswp__img");
    await expect(image).toBeVisible();
    await image.tap();
    await expect(zoom).toHaveText("Fit");
    await zoom.tap();
    await expect(zoom).toHaveText("100%");
    // One place for every tap, since an image just opened is still growing.
    const { x, y, height } = (await image.boundingBox())!;
    const beside = () => page.touchscreen.tap(x + 20, y + height + 60);
    await beside();
    await expect(viewer).toBeHidden();
    await page.locator("#shot").tap();
    await expect(image).toBeVisible();
    const pressed = page.evaluate(
      () =>
        new Promise((resolve) => {
          document
            .querySelector("#under")!
            .addEventListener("click", () => resolve("under"));
          document
            .querySelector(".lf-media-viewer")!
            .addEventListener("close", () => setTimeout(resolve, 500, "nothing"));
        }),
    );
    await beside();
    await beside();
    await expect(viewer).toBeHidden();
    expect(await pressed).toBe("nothing");

    await page.locator("#shot").tap();
    await btn(viewer, "Comment on the image").tap();
    await expect(viewer).toBeHidden();
    await expect(page.locator("leaf-text:focus")).toBeVisible();
    await page.keyboard.type("Too dark");
    expect((await storedDrafts(page))['comment:[["element","shot"]]']?.text).toBe(
      "Too dark",
    );
  },
);

test("authored non-decorative images zoom by click and keyboard regardless of path", async ({
  page,
  serve,
}) => {
  const { before: shot, after } = SHOT_SRC;
  const pageShot = "/page/shot.png";
  const served = await serve(
    leafPage(
      "Standalone zoom",
      `<h1>Standalone zoom</h1><figure id="fig-hero"><img id="hero" src="${shot}" width="180" height="90" alt="System layout">` +
        `<figcaption>System layout caption</figcaption></figure>` +
        `<figure id="fig-page"><img id="page-fig" src="${pageShot}" width="120" height="60" alt="Page capture"></figure>` +
        `<table id="grid"><thead><tr><td></td><th scope="col">Light</th></tr></thead>` +
        `<tbody><tr><th scope="row">After</th><td><img id="cell-img" src="${after}" width="120" height="60" alt="After render"></td></tr></tbody></table>` +
        `<lf-group id="pick-q" label="Pick a design"><h2>Pick a design</h2><lf-options id="pick">` +
        `<lf-option id="opt-a" label="Option A"><strong>Option A</strong><img id="opt-img" src="${shot}" width="120" height="60" alt="Option A capture"></lf-option>` +
        `<lf-option id="opt-b" label="Option B"><strong>Option B</strong></lf-option></lf-options></lf-group>` +
        `<p><img id="page-bare" src="${pageShot}" width="60" height="30" alt="Page bare capture">` +
        `<img id="deco" src="${shot}" width="60" height="30" alt=""><img id="hidden" src="${shot}" width="60" height="30" alt="Ignored" aria-hidden="true">` +
        `<a id="other-link" href="#grid"><img id="in-other-link" src="${shot}" width="60" height="30" alt="Jump to grid"></a>` +
        `<button id="btn" type="button"><img id="in-btn" src="${shot}" width="60" height="30" alt="Action icon"></button>` +
        `<a id="self-link" href="${shot}"><img id="in-self-link" src="${shot}" width="60" height="30" alt="Legacy linked"></a></p>` +
        `<details id="det"><summary><img id="in-summary" src="${shot}" width="60" height="30" alt="Toggle details"></summary><p>Details body</p></details>` +
        `<label><input id="chk" type="checkbox"><img id="in-label" src="${shot}" width="60" height="30" alt="Toggle box"></label>` +
        `<lf-shot id="pair" view="slider" before="${shot}" after="${after}" alt="Before and after"></lf-shot>`,
    ),
    { files: { ...shotFiles(), "page/shot.png": examplePng(OTHER_PNG) } },
  );
  await openPage(page, served.url);
  const viewer = viewerOf(page);
  const hero = page.getByRole("img", { name: "System layout" });
  await expect(hero).toHaveAttribute("id", "hero");
  await expect(hero).toHaveAttribute("tabindex", "0");
  for (const zoomable of ["#hero", "#page-fig", "#page-bare", "#opt-img"]) {
    await expect(page.locator(zoomable)).toHaveCSS("cursor", "zoom-in");
  }
  await expect(
    page.locator(".lf-visual-action", { hasText: "Respond to image · After render" }),
  ).toHaveCount(1);

  for (const excluded of [
    "#deco",
    "#hidden",
    "#in-other-link",
    "#in-btn",
    "#in-summary",
    "#in-label",
  ]) {
    await expect(page.locator(excluded)).not.toHaveAttribute("tabindex", "0");
    await expect(page.locator(excluded)).not.toHaveCSS("cursor", "zoom-in");
  }
  await expect(page.locator("#pair img").first()).not.toHaveCSS("cursor", "zoom-in");

  const openAndClose = async (
    open: () => Promise<void>,
    caption?: string,
    returnTo?: Locator,
  ) => {
    await open();
    await expect(viewer).toBeVisible();
    if (caption)
      await expect(viewer.locator(".lf-media-viewer-caption")).toHaveText(caption);
    await closeEsc(page, viewer);
    if (returnTo) await expect(returnTo).toBeFocused();
  };
  await openAndClose(() => hero.click(), "System layout caption", hero);
  await openAndClose(() => page.locator("#page-fig").click());
  await openAndClose(() => page.locator("#page-bare").click());
  await openAndClose(
    async () => {
      await hero.focus();
      await page.keyboard.press("Enter");
    },
    undefined,
    hero,
  );
  await openAndClose(
    async () => {
      await page.keyboard.press("g");
      await page.keyboard.type(await addressCode(page, "Control", "hero"));
    },
    undefined,
    hero,
  );
  await openAndClose(() => page.locator("#cell-img").click(), "Light · After");
  await openAndClose(() => page.locator("#opt-img").click());
  await expect(page.locator("#opt-a")).not.toHaveAttribute("selected", "");

  for (const nonZoom of ["#deco", "#in-btn", "#in-other-link"]) {
    await page.locator(nonZoom).click();
    await expect(viewer).toBeHidden();
  }
  await page.locator("#in-summary").click();
  await expect(viewer).toBeHidden();
  await expect(page.locator("#det")).toHaveAttribute("open", "");
  await page.locator("#in-label").click();
  await expect(viewer).toBeHidden();
  await expect(page.locator("#chk")).toBeChecked();

  const selfLink = page.locator("#self-link");
  await openAndClose(() => selfLink.click(), undefined, selfLink);
  expect(await seriousAxeViolations(page)).toEqual([]);
});

test("a page that closes its menu at any click still opens its images", async ({
  page,
  serve,
}) => {
  const served = await serve(
    leafPage(
      "Spots",
      `<h1>Spots</h1><p id="menu">Menu</p><img id="map" src="${SHOT_SRC.before}" width="180" height="90" alt="Map">
      <script type="module">
        document.addEventListener("click", () => { document.querySelector("#menu").hidden = true; });
      </script>`,
    ),
    { files: shotFiles() },
  );
  await openPage(page, served.url);
  await page.locator("#map").click();
  await expect(page.locator("#menu")).toBeHidden();
  await expect(viewerOf(page)).toBeVisible();
});

test(
  "going back under the viewer lands where going back does",
  { tag: "@webkit" },
  async ({ page, serve }) => {
    const served = await serve(
      leafPage(
        "Image",
        `<h1>Image</h1><figure id="diagram"><a href="/media/${DIAGRAM}"><img src="/media/${DIAGRAM}" alt="Release flow"></a></figure>`,
      ),
      { files: { [`media/${DIAGRAM}`]: DIAGRAM_SVG } },
    );
    await openPage(page, served.url);
    const viewer = viewerOf(page);
    const link = page.locator("#diagram a");
    const back = async (viewing: boolean) => {
      await page.evaluate(() => {
        location.hash = "first";
        location.hash = "second";
      });
      await page.waitForURL(/#second$/);
      await link.focus();
      if (viewing) {
        await page.keyboard.press("Enter");
        await expect(viewer.locator("img.pswp__img")).toBeVisible();
      }
      await page.goBack();
      await page.waitForURL(/#first$/);
      await expect(viewer).toBeHidden();
      await rendered(page);
      return page.evaluate(() => [
        location.hash,
        scrollY,
        document.activeElement?.tagName ?? null,
        document.activeElement?.className ?? null,
      ]);
    };
    const plain = await back(false);
    expect(await back(true)).toEqual(plain);
  },
);

/** Pick a capture's corner a pixel or more inside `target`, on a whole pixel. */
async function cornerIn(target: Locator, inset: number) {
  const box = (await target.boundingBox())!;
  return [Math.trunc(box.x) + inset, Math.trunc(box.y) + inset] as const;
}

/** Drag out a capture and return its picture, with the bytes the page stored for it. */
async function captureArea(
  page: Page,
  served: ServedPage,
  from: readonly [number, number],
  to: readonly [number, number],
) {
  const surface = await openCaptureArea(page);
  await dragMouse(page, ...from, ...to, 5);
  await attachOn(page, () => page.mouse.up());
  await expect(surface).toBeHidden();
  const picture = page.locator(".lf-compose-media-item img");
  await expect(picture).toHaveAttribute("src", /\/media\//);
  const src = (await picture.getAttribute("src"))!;
  const file = new URL(src, page.url()).pathname.split("/").at(-1)!;
  return { src, file, png: fs.readFileSync(path.join(served.pageDir, "media", file)) };
}

test("a capture keeps the pixels of a scrolled page and a shadow tree, on the comment it anchors", async ({
  browser,
  serve,
}) => {
  const { page, served } = await openCapturePage(browser, serve);
  const [left, top] = await cornerIn(page.locator("#capture-target"), 10);
  const { src, file, png } = await captureArea(
    page,
    served,
    [left, top],
    [left + 360, top + 180],
  );
  expect(
    await samplePng(page, png, [
      [40, 80],
      [440, 280],
    ]),
  ).toEqual({
    width: 720,
    height: 360,
    pixels: [
      [30, 80, 240],
      [10, 150, 30],
    ],
  });
  const field = page.locator(".lf-anchored-comment-box leaf-text");
  await expect(field).toBeFocused();
  await writeField(field, "Inspect this captured diagram.");
  await sending(page, "the anchored screenshot comment", () =>
    field.press("ControlOrMeta+Enter"),
  );
  const sent = (await served.readEvents()).at(-1)!;
  expect(sent).toMatchObject({
    kind: "comment",
    anchor: { element: "capture-target" },
    text: expect.stringMatching(
      new RegExp(`^Inspect this captured diagram\\.[^]*/media/${file}`),
    ),
  });
  await page.reload();
  await waitUntilReady(page);
  const thread = await openPanelThread(page, String(sent.id));
  await expect(thread.locator(".lf-message-media img")).toHaveAttribute("src", src);
});

test("a capture draws a live sample, and says when an image near it could not be drawn", async ({
  browser,
  serve,
}) => {
  const served = await serve(
    leafPage(
      "Capture a live sample",
      '<h1>Capture a live sample</h1><lf-sample id="capture-sample" label="practice">' +
        '<template id="capture-sample-page" data-sample><h1>Practice</h1>' +
        '<section id="child-paint" style="height:200px;background:rgb(200,40,40)"></section>' +
        "</template></lf-sample>",
    ),
  );
  const page = await openSized(browser, served.url, 1200, 900, {
    deviceScaleFactor: 2,
  });
  const warnings: string[] = [];
  page.on("console", (message) => warnings.push(message.text()));
  await expect(page.locator("#capture-sample")).toHaveAttribute(
    "data-lf-load-state",
    "ready",
  );
  // Another origin without CORS: the user sees the image, and SnapDOM cannot read it.
  await page.evaluate(
    () =>
      new Promise((resolve) => {
        const image = document.createElement("img");
        image.id = "unreadable";
        image.src = new URL("icon.svg", location.href).href.replace(
          "127.0.0.1",
          "localhost",
        );
        image.onload = image.onerror = resolve;
        document.querySelector("#capture-sample")!.before(image);
      }),
  );
  const iframe = page.locator("#capture-sample iframe");
  const frame = (await iframe.boundingBox())!;
  const [left, top] = await cornerIn(page.locator("#unreadable"), 1);
  const { png } = await captureArea(
    page,
    served,
    [left, top],
    [Math.trunc(frame.x + frame.width) - 1, Math.trunc(frame.y) + 260],
  );
  const paint = (await (
    await contentFrameOf(iframe)
  )
    .locator("#child-paint")
    .boundingBox())!;
  const at = [
    Math.round((paint.x + 20 - left) * 2),
    Math.round((paint.y + 20 - top) * 2),
  ] as const;
  expect((await samplePng(page, png, [at])).pixels).toEqual([[200, 40, 40]]);
  expect(warnings.filter((text) => text.includes("cross-origin iframe"))).toEqual([]);
  await expectPanelSays(page, "An image near this area could not be drawn");
  await consumeBrowserErrors(page, "localhost", "ERR_FAILED");

  // SnapDOM goes on watching the page's mutations, and once threw as a removed link's
  // subtree changed. An uncaught error fails the test.
  await page.evaluate(() => {
    const link = document.createElement("a");
    link.href = "http://127.0.0.1:9/elsewhere";
    link.append(document.createElement("span"));
    document.querySelector("main")!.append(link);
  });
  await oneFrame(page);
  await page.evaluate(() => {
    const link = document.querySelector('main > a[href$="/elsewhere"]')!;
    link.firstElementChild!.setAttribute("data-moved", "");
    link.remove();
  });
  await oneFrame(page);
});

test("a capture draws a turned sample as the user sees it", async ({
  browser,
  serve,
}) => {
  // Turned a quarter, the sample shows down what its window holds across, so the top
  // half of its frame is the window's start half: its foot corner, then its top one.
  const corner = (inset: string, color: string) =>
    `<div style="position:fixed;inset:${inset};background:${color}"></div>`;
  const served = await serve(
    leafPage(
      "Capture a turned sample",
      '<h1>Capture a turned sample</h1><div id="turn"><lf-sample id="turned-sample" label="practice" window>' +
        `<template id="turned-sample-page" data-sample>${corner("0 50% 50% 0", "rgb(200,40,40)")}` +
        `${corner("50% 50% 0 0", "rgb(40,40,200)")}</template></lf-sample></div>`,
      { head: "<style>#turn{rotate:90deg;margin-block:150px}</style>" },
    ),
  );
  const page = await openSized(browser, served.url, 1280, 720);
  await expect(page.locator("#turned-sample")).toHaveAttribute(
    "data-lf-load-state",
    "ready",
  );
  const iframe = page.locator("#turned-sample iframe");
  const frame = (await iframe.boundingBox())!;
  const [left, top] = await cornerIn(iframe, 1);
  const { png } = await captureArea(
    page,
    served,
    [left, top],
    [Math.trunc(frame.x + frame.width) - 1, Math.trunc(frame.y + frame.height / 2)],
  );
  const at = (share: number) =>
    [
      Math.round(frame.x + frame.width * share - left),
      Math.round(frame.y + frame.height / 4 - top),
    ] as const;
  expect((await samplePng(page, png, [at(1 / 4), at(3 / 4)])).pixels).toEqual([
    [40, 40, 200],
    [200, 40, 40],
  ]);
});

test("a finger's drag captures on its lift, and a tap captures nothing", async ({
  browser,
  serve,
}) => {
  const { page, served } = await openCapturePage(browser, serve, true);
  const cdp = await openDevtools(page);
  await page.evaluate(() => {
    const touches: Event[] = [];
    Object.assign(window, { captureTouches: touches });
    window.addEventListener("touchstart", (event) => touches.push(event), {
      capture: true,
      passive: true,
    });
  });
  const lastTouchTaken = (back: number) =>
    page.evaluate(
      (n) =>
        (window as unknown as { captureTouches: Event[] }).captureTouches.at(-n)!
          .defaultPrevented,
      back,
    );
  const drag = async (dx: number, dy: number) => {
    const target = (await page.locator("#capture-target").boundingBox())!;
    const [x, y] = [Math.trunc(target.x) + 10, Math.trunc(target.y) + 20];
    await dispatchTouch(cdp, "touchStart", [[x, y]]);
    await dispatchTouch(cdp, "touchMove", [[x + dx, y + dy]]);
    await dispatchTouch(cdp, "touchEnd", []);
  };
  const before = await served.readEvents();
  const items = page.locator(".lf-compose-media-item");

  const openTouchCaptureArea = async (): Promise<Locator> => {
    await pressVisible(
      page,
      await panelControl(page, "command:capture.area.open", {
        touch: true,
      }),
      { touch: true },
    );
    const surface = page.getByRole("region", { name: "Capture area", exact: true });
    await expect(surface).toBeVisible();
    await expect(surface.locator(".lf-region-selection")).toBeHidden();
    await panelSettled(page, false);
    return surface;
  };

  let surface = await openTouchCaptureArea();
  await drag(3, 2);
  await rendered(page);
  await expect(surface).toBeVisible();
  await expect(surface.locator(".lf-region-selection")).toBeHidden();
  await modeExit(page).tap();
  await expect(surface).toBeHidden();
  // The capture takes its own touches whole, so none of them flings the page.
  expect([await lastTouchTaken(2), await lastTouchTaken(1)]).toEqual([true, false]);
  await expect(items).toHaveCount(0);

  surface = await openTouchCaptureArea();
  // The lift ends the capture, and the tap after it is a press of its own, before any
  // work the drag queued runs.
  await page.clock.install({ time: 0 });
  await page.clock.pauseAt(1);
  await attachOn(page, async () => {
    await drag(180, 130);
    await expect(surface).toBeHidden();
    // The picture is drawn after a frame, which the paused clock holds too.
    await page.clock.runFor(50);
  });
  // The upload's preview has the picture's size but no removal. The uploaded picture
  // replaces it, and moves its removal as it loads.
  const remove = btn(page, "Remove image", true);
  await expect(remove).toBeVisible();
  const picture = items.locator("img");
  await expect(picture).toHaveJSProperty("naturalWidth", 360);
  await expect(picture).toHaveJSProperty("naturalHeight", 260);
  await pressVisible(page, remove, { touch: true });
  await expect(items).toHaveCount(0);
  await page.clock.resume();
  await expect(items).toHaveCount(0);
  expect(await lastTouchTaken(1)).toBe(false);
  expect(await served.readEvents()).toEqual(before);
});

/** Open a comment on the first file of a diff, whose box stands in the widget's tree. */
async function openFileComment(page: Page, served: ServedPage) {
  await openPage(page, served.url);
  const comment = page.locator("lf-diff .lf-diff-file-comment").first();
  await comment.click();
  const bar = page.locator(
    'lf-diff .lf-anchored-comment-box[data-lf-presentation="inline"]',
  );
  const field = bar.locator("leaf-text");
  await expect(field).toBeFocused();
  return { comment, bar, field };
}
const fileDiffPage = (serve: ServeFixture) =>
  serve(
    leafPage(
      "File comment",
      `<h1>Review</h1><lf-diff id="patch"><pre>${seatPatch()}</pre></lf-diff>`,
    ),
  );

test("a picture in a diff's comment box keeps the box's layout and keyboard routes", async ({
  page,
  serve,
}) => {
  const served = await fileDiffPage(serve);
  const { bar, field } = await openFileComment(page, served);
  const { width } = (await field.boundingBox())!;
  await pasteImage(field, examplePng(SAMPLE_PNG));
  const view = btn(bar, "View image", true);
  const remove = btn(bar, "Remove image", true);
  await expect(view.locator("img")).toBeVisible();
  // The shelf takes a line above the field, with its whole removal inside the box.
  const [picture, words] = [(await view.boundingBox())!, (await field.boundingBox())!];
  expect(picture.y + picture.height).toBeLessThanOrEqual(words.y);
  expect(words.width).toBeCloseTo(width, 0);
  expect((await remove.boundingBox())!.y).toBeGreaterThanOrEqual(
    (await bar.boundingBox())!.y,
  );
  expect(
    await remove.evaluate((button) => {
      const box = button.getBoundingClientRect();
      const root = button.getRootNode() as ShadowRoot;
      return [box.top + 1, box.bottom - 1].every((y) =>
        button.contains(root.elementFromPoint(box.left + box.width / 2, y)),
      );
    }),
  ).toBe(true);

  await page.keyboard.press("Shift+Tab");
  await expect(remove).toBeFocused();
  await page.keyboard.press("Shift+Tab");
  await expect(view).toBeFocused();
  await page.keyboard.press("Enter");
  const viewer = viewerOf(page);
  await expect(viewer.locator("img.pswp__img")).toBeVisible();
  await closeEsc(page, viewer);
  await expect(view).toBeFocused();
  await page.keyboard.press("Tab");
  await page.keyboard.press("Enter");
  await expect(bar.locator(".lf-compose-media")).toBeHidden();
  await expect(field).toBeFocused();

  await pasteImage(field, examplePng(SAMPLE_PNG));
  await sending(page, "the image in a file comment", () =>
    field.press("ControlOrMeta+Enter"),
  );
  const sent = page.locator("#patch .lf-message-media img");
  await expect(sent).toBeVisible();
  const drawn = await sent.evaluate((image: HTMLImageElement) => {
    const box = image.getBoundingClientRect();
    return {
      height: box.height,
      ratio: box.width / box.height,
      natural: image.naturalWidth / image.naturalHeight,
      most: Math.min(innerHeight * 0.6, 480),
    };
  });
  expect(drawn.height).toBeLessThanOrEqual(drawn.most);
  expect(drawn.ratio).toBeCloseTo(drawn.natural, 1);
  await sent.click();
  await expect(viewer).toBeVisible();
});

test("a tap back into a diff's comment box after its picture was viewed goes on writing", async ({
  browser,
  serve,
}) => {
  const served = await fileDiffPage(serve);
  const context = await browser.newContext({
    viewport: { width: 390, height: 844 },
    hasTouch: true,
    isMobile: true,
  });
  const page = await context.newPage();
  const { comment, field } = await openFileComment(page, served);
  const post = async (words: string) => {
    await page.keyboard.type(words);
    await expect(field).toHaveJSProperty("value", words);
    await sending(page, "the file comment", () =>
      page.keyboard.press("ControlOrMeta+Enter"),
    );
    return (await served.readEvents()).at(-1)!;
  };
  const first = await post("Earlier file comment.");

  await comment.click();
  await expect(field).toBeFocused();
  await pasteImage(field, examplePng(SAMPLE_PNG));
  await btn(page, "View image", true).tap();
  const viewer = viewerOf(page);
  await expect(viewer).toBeVisible();
  await closeEsc(page, viewer);
  await field.tap();
  await expect(field).toBeFocused();
  const sent = await post("Image checked.");
  expect(sent).toMatchObject({
    kind: "comment",
    anchor: first["anchor"],
    text: `Image checked.\n\n${SAMPLE_MARKDOWN}`,
  });
  // A press the page took as one on the commented file would have entered Design mode.
  expect(sent).not.toHaveProperty("about");
  await expectDesignMode(page, false);
});

test("a pasted image survives the reply's reload and opens from the message sent", async ({
  page,
  serve,
}) => {
  const { served, thread: root, box } = await openReplyDraft(page, serve);
  const image = page.locator(".lf-fp-card .lf-compose-media-item img");
  const send = btn(page.locator(".lf-fp-field"), "Send", true);
  await pasteImage(box, examplePng(SAMPLE_PNG));
  await expect(box).toHaveJSProperty("value", "");
  await expect(image).toHaveAttribute("src", new RegExp(`/media/${SAMPLE_UPLOAD}$`));
  await expect(send).toHaveAttribute("aria-disabled", "false");

  await page.reload();
  await waitUntilReady(page);
  const thread = await openPanelThread(page, root);
  await expect(image).toBeVisible();
  // The draft holds the picture's Markdown beside the words, which leaves the caret
  // where the user put it.
  await writeField(box, "Fault here");
  await box.evaluate((field) => (field as HTMLTextAreaElement).setSelectionRange(6, 6));
  await box.pressSequentially("is ");
  await expect(box).toHaveJSProperty("value", "Fault is here");
  await sending(page, "the reply holding the pasted image", () => send.click());
  expect((await served.readEvents()).at(-1)).toMatchObject({
    kind: "reply",
    parent: root,
    text: `Fault is here\n\n${SAMPLE_MARKDOWN}`,
  });

  const open = thread.locator(
    ".lf-msg[data-lf-author=user] .lf-msg-body [data-lf-media-url]",
  );
  const url = page.url();
  const viewer = viewerOf(page);
  const shown = viewer.locator("img.pswp__img");
  await open.click();
  await expect(shown).toHaveAttribute("src", new RegExp(`/media/${SAMPLE_UPLOAD}$`));
  expect(await viewer.evaluate((dialog) => dialog.matches(":modal"))).toBe(true);
  expect(page.url()).toBe(url);
  await btn(viewer, "Close image viewer").click();
  await expect(viewer).toBeHidden();
  await expect(open).toBeFocused();

  // The browser says a dialog closed after the task that closed it. An image opened in
  // that task keeps its picture and the focus once the word of the last one arrives.
  await open.click();
  await expect(shown).toBeVisible();
  await open.evaluate(
    (trigger) =>
      new Promise((resolve) => {
        const dialog = document.querySelector<HTMLDialogElement>("#lf-media-viewer")!;
        dialog.addEventListener("close", resolve, { once: true });
        (window as Window & { lfUnwatched<T>(act: () => T): T }).lfUnwatched(() => {
          dialog.close();
          (trigger as HTMLElement).click();
        });
      }),
  );
  await expect(shown).toBeVisible();
  await expect(btn(viewer, "Close image viewer")).toBeFocused();
  await closeEsc(page, viewer);
  await expect(open).toBeFocused();
});

const REPORT = leafPage(
  "Screenshot report",
  `<h1>Screenshot report</h1><p>The release passed.</p><figure id="screenshot"><a href="/media/${SAMPLE_PNG}">` +
    `<img src="/media/${SAMPLE_PNG}" width="1800" height="746" alt="Release output with two highlighted changes"></a>` +
    `<figcaption>Release output after the fix.</figcaption></figure><figure id="diagram"><a href="/media/${DIAGRAM}">` +
    `<img src="/media/${DIAGRAM}" alt="Release flow"></a></figure>`,
);
const reportPage = (serve: ServeFixture) =>
  serve(REPORT, {
    files: {
      [`media/${SAMPLE_PNG}`]: examplePng(SAMPLE_PNG),
      [`media/${DIAGRAM}`]: DIAGRAM_SVG,
    },
  });

test("a linked image waits for the viewer's tools, then fits its stage", async ({
  page,
  serve,
}) => {
  await openPage(page, (await reportPage(serve)).url);
  await resized(page, 1440, 500);
  const viewer = viewerOf(page);
  const shown = viewer.locator("img.pswp__img");
  const zoom = btn(viewer, "Zoom to actual size", true);
  const stage = viewer.locator(".lf-media-viewer-stage");
  await holdRoutes(page, "**/photoswipe.esm.js", async (held) => {
    await page.locator("#screenshot a").click();
    await held;
    await expect(viewer.locator("img:visible")).toHaveCount(0);
    await expect(zoom).toBeDisabled();
    // Who reads the page from outside waits for the image, not the empty viewer.
    await rendered(page, ["updatesSettled"]);
    expect(await widgetPreparation.call("preparationsSettled", page)).toBe(false);
  });
  await expect(shown).toBeVisible();
  await expect(zoom).toBeEnabled();
  await expect(zoom).toHaveAttribute("aria-keyshortcuts", "z");
  const [room, image] = [(await stage.boundingBox())!, (await shown.boundingBox())!];
  expect(image.y).toBeGreaterThanOrEqual(room.y + 16);
  expect(image.y + image.height).toBeLessThanOrEqual(room.y + room.height - 15);
  await closeEsc(page, viewer);

  // An image that states no size fills the room it fits in, even a room narrower than
  // the 300px the browser gives such an image, and zooms past that fit.
  await resized(page, 320, 500);
  await page.locator("#diagram a").click();
  await expect(shown).toBeVisible();
  const drawn = (await shown.boundingBox())!;
  const spare = await stage.evaluate((el, { width, height }) => {
    const inset = getComputedStyle(el);
    const within = (...sides: string[]) =>
      sides.reduce((sum, side) => sum + parseFloat(side), 0);
    return Math.min(
      el.clientWidth - within(inset.paddingLeft, inset.paddingRight) - width,
      el.clientHeight - within(inset.paddingTop, inset.paddingBottom) - height,
    );
  }, drawn);
  expect(Math.abs(spare)).toBeLessThan(1);
  await expect(zoom).toBeEnabled();
});

for (const exported of [false, true])
  test(`a linked image zooms, pans and returns to the report (${exported ? "exported" : "served"})`, async ({
    isolatedSession,
    page,
    serve,
  }) => {
    const served = await reportPage(serve);
    if (exported) {
      const out = path.join(isolatedSession.dir, "report.html");
      await runLeaf(
        ["page", "export", served.pageDir, "--out", out, "--runtime"],
        isolatedSession.env,
      );
      await page.goto(pathToFileURL(out).href);
      await waitUntilReady(page);
    } else await openPage(page, served.url);
    const viewer = viewerOf(page);
    const shown = viewer.locator("img.pswp__img");
    const zoom = btn(viewer, "Zoom to actual size", true);
    const fit = btn(viewer, "Fit image", true);
    const link = page.locator("#screenshot a");
    const place = () => page.evaluate(() => [location.href, scrollY]);

    for (const width of [1440, 390]) {
      await page.setViewportSize({ width, height: 900 });
      await rendered(page);
      await link.scrollIntoViewIfNeeded();
      await link.focus();
      const before = await place();
      await page.keyboard.press("Enter");
      await zoom.click();
      await expect(fit).toBeVisible();
      await expect(shown).toHaveCSS("width", "1800px");
      const zoomed = (await shown.boundingBox())!;
      if (!exported && width === 1440) {
        // A key typed in the command search is the search's, not the viewer's.
        await page.keyboard.press("?");
        const help = page.getByRole("dialog", {
          name: "Keyboard shortcuts",
          exact: true,
        });
        const search = help.getByRole("combobox", { name: "Search commands" });
        await search.press("ArrowRight");
        await search.pressSequentially("z");
        await expect(search).toHaveJSProperty("value", "z");
        await rendered(page);
        expect(await shown.boundingBox()).toEqual(zoomed);
        await page.keyboard.press("Escape");
        await closeEsc(page, help);
      }
      await page.keyboard.press("ArrowRight");
      expect((await shown.boundingBox())!.x).toBeLessThan(zoomed.x);
      await page.keyboard.press("z");
      await expect(zoom).toBeVisible();
      if (exported) {
        // An exported page takes no comments, so its viewer has no `c`.
        await page.keyboard.press("c");
        await rendered(page);
        await expect(viewer).toBeVisible();
      }
      await closeEsc(page, viewer);
      await expect(link).toBeFocused();
      expect(await place()).toEqual(before);
    }

    // An image that fits whole at its own size can still be enlarged by the wheel, and
    // Fit puts it back.
    await page.setViewportSize({ width: 2200, height: 1600 });
    await link.click();
    await expect(shown).toBeVisible();
    await expect(zoom).toBeDisabled();
    await page.mouse.move(1100, 800);
    await page.keyboard.down("Control");
    await page.mouse.wheel(0, -300);
    await page.keyboard.up("Control");
    await expect(fit).toBeEnabled();
    await fit.click();
    await expect(shown).toHaveCSS("width", "1800px");
  });
