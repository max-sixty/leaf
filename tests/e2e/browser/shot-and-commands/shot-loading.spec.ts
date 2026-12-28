/** What a screenshot comparison shows while its captures load, are read or are replaced. */
import fs from "node:fs";
import path from "node:path";
import type { Page, Route } from "playwright/test";
import { openDevtools } from "../../harness/actions.ts";
import { expect, test } from "../../harness/fixtures.ts";
import type { ServedPage } from "../../harness/serve.ts";
import {
  holdMatching,
  openPage,
  refuse,
  rendered,
  told,
  waitUntilReady,
} from "../../harness/waits.ts";
import { consumeBrowserErrors } from "../../harness/watches.ts";
import { expectNear, openNewPage } from "../margin/helpers.ts";
import {
  AFTER,
  BEFORE,
  boxOf,
  capture,
  imageOptions,
  INK,
  PALE,
  serveShots,
  shotOf,
  shotPage,
  view,
} from "./helpers.ts";

test.use({ watchShifts: false });

// A shot loads its own copies of its images off the document, where no load event reaches
// the page. This counts the copies that have loaded.
const IMAGE_LOADS = `(() => {
  window.lfCopiesLoaded = 0;
  const source = Object.getOwnPropertyDescriptor(HTMLImageElement.prototype, 'src');
  Object.defineProperty(HTMLImageElement.prototype, 'src', {
    ...source,
    set(value) {
      if (String(value).startsWith('blob:'))
        this.addEventListener('load', () => window.lfCopiesLoaded++, {once: true});
      source.set.call(this, value);
    },
  });
})()`;

const copiesLoaded = (page: Page, count: number) =>
  page.waitForFunction(
    (count) =>
      (window as Window & { lfCopiesLoaded?: number }).lfCopiesLoaded === count,
    count,
  );

// Presses Pixels the moment the page shows, ahead of any work the page starts only once
// it shows, and records the frame that follows. On a slow network a reader's press can
// land there too.
const PRESS_PIXELS = `new MutationObserver((records, observer) => {
  if (!document.body?.hasAttribute('data-lf-presented')) return;
  observer.disconnect();
  const shot = document.querySelector('lf-shot');
  shot.querySelector('.lf-shot-views [value="pixels"]').click();
  requestAnimationFrame(() => {
    window.lfNextFrame = {
      view: shot.dataset.lfShotMode,
      mask: shot.querySelector('.lf-shot-pixel-mask').style.getPropertyValue('--lf-shot-pixels'),
    };
  });
}).observe(document, {subtree: true, attributeFilter: ['data-lf-presented']});`;

/** Save the source without waiting for the page, which the test holds short of ready. */
const save = (served: ServedPage, html: string) =>
  fs.writeFileSync(path.join(served.pageDir, "index.html"), html);

test("a shot keeps its reserved frame while images load", async ({
  browser,
  serve,
}) => {
  const focus = 'density="2" focus="20 30 200 80"';
  const heldPair = [
    capture(600, 300, [200, 214, 230]),
    capture(600, 300, [230, 210, 200]),
  ] as const;
  const [peer, failing] = [
    capture(600, 300, [190, 204, 220]),
    capture(600, 300, [220, 200, 190]),
  ];
  const served = await serveShots(
    serve,
    shotPage(
      "Held shots",
      shotOf("held", heldPair, focus) + shotOf("failed", [peer, failing], focus),
    ),
    [...heldPair, peer, failing],
  );
  const page = await browser.newPage({ viewport: { width: 1200, height: 900 } });
  await page.addInitScript(IMAGE_LOADS);
  const routes = new Map<string, Route>();
  const release = Promise.withResolvers<void>();
  await page.route("**/media/*.png", async (route) => {
    routes.set(
      route
        .request()
        .url()
        .replace(/^.*(?=\/media\/)/, ""),
      route,
    );
    await release.promise;
  });
  try {
    await page.goto(served.url, { waitUntil: "domcontentloaded" });
    const shots = page.locator("lf-shot");
    await expect(shots.locator(".lf-shotframe img")).toHaveCount(4);
    await expect.poll(() => routes.size).toBe(4);

    // One capture of the pair loads while the other is held: the pair shows neither.
    await routes.get(peer.src)!.continue();
    await copiesLoaded(page, 1);
    await rendered(page, ["updatesSettled"]);
    const places = () =>
      shots.evaluateAll((all) =>
        all.map((shot) =>
          [shot, ...shot.querySelectorAll(".lf-shotframe")].map((node) => {
            const { x, y, width, height } = node.getBoundingClientRect();
            return [x + scrollX, y + scrollY, width, height] as const;
          }),
        ),
      );
    const reserved = await places();
    // The 600 × 300 captures at 2×: each frame takes the focus's 80 px and its edges, not
    // the captures' 150, and the pair's frames stand side by side.
    for (const [, before, after] of reserved) {
      expectNear(before![3], 82, 1, reserved);
      for (const side of [1, 2, 3] as const)
        expectNear(after![side], before![side], 1, reserved);
    }
    expect(
      await shots
        .locator("img")
        .evaluateAll((images) =>
          images.every((image) => (image as HTMLImageElement).naturalWidth === 0),
        ),
    ).toBe(true);
    await expect(shots.locator(".lf-error")).toHaveCount(0);

    // The held capture fails: the shot says so, its views still usable and its focus kept.
    const failed = page.locator("#failed");
    const failedView = failed.getByRole("radio").first();
    await failedView.focus();
    await refuse(routes.get(failing.src)!);
    const refusal = failed.locator(".lf-error");
    await expect(refusal).toContainText("a screenshot didn't load");
    await consumeBrowserErrors(page, "a screenshot didn't load");
    await expect(failedView).toBeFocused();
    await view(failed, "Pair").click();
    await expect(failed).toHaveAttribute("data-lf-shot-mode", "pair");
    await expect(refusal).toContainText("a screenshot didn't load");

    const held = page.locator("#held");
    const heldView = held.getByRole("radio").first();
    await heldView.focus();
    for (const { src } of heldPair) await routes.get(src)!.continue();
    release.resolve();
    await page.unroute("**/media/*.png");
    await waitUntilReady(page);
    await expect(heldView).toBeFocused();
    await expect(held.locator(".lf-shotframe").first()).toBeVisible();
    await expect(held.locator(".lf-shotframe img").first()).toHaveJSProperty(
      "naturalWidth",
      600,
    );
    const complete = await places();
    for (const [i, drawn] of complete[0]!.entries())
      for (const [side, at] of drawn.entries())
        expectNear(at, reserved[0]![i]![side]!, 1, { reserved, complete });
  } finally {
    release.resolve();
    await page.unroute("**/media/*.png").catch(() => undefined);
  }
});

test("a shot takes a view pressed as the page shows and keeps its divider", async ({
  browser,
  serve,
}) => {
  const served = await serveShots(serve, shotPage("Press a view", shotOf("pressed")));
  const page = await browser.newPage();
  await page.addInitScript(PRESS_PIXELS);
  await openPage(page, served.baseUrl);
  const next = await page.waitForFunction(
    () => (window as Window & { lfNextFrame?: unknown }).lfNextFrame,
  );
  expect(await next.jsonValue()).toEqual({ view: "pixels", mask: "" });
  const shot = page.locator("lf-shot");
  await expect(view(shot, "Pixels")).toHaveAttribute("aria-checked", "true");
  await expect(shot.locator(".lf-shotpixels")).toBeVisible();
  await expect(shot.locator(".lf-shot-pixel-mask")).toHaveCSS(
    "--lf-shot-pixels",
    /^url\(/,
  );
  await view(shot, "Slider").click();
  const comparison = shot.locator(".lf-shotcomparison");
  await expect(comparison).toHaveAttribute("data-lf-position", "50");
  const handle = comparison.getByRole("slider");
  await handle.press("Home");
  await handle.press("ArrowRight");
  await expect(comparison).toHaveAttribute("data-lf-position", "1");
  await view(shot, "Pixels").click();
  await view(shot, "Slider").click();
  await expect(comparison).toHaveAttribute("data-lf-position", "1");
});

test("a shot masks the pair that replaced the one it was masking", async ({
  browser,
  serve,
}) => {
  const source = shotPage("Replace a capture", shotOf("replaced"));
  const served = await serveShots(serve, source);
  const page = await browser.newPage();
  // Each mask waits for its release, so the old one is still running as the capture is
  // replaced. The page's readings wait behind it, so it never reads as ready here.
  await page.addInitScript(`window.lfHeldMasks = [];
    const encode = OffscreenCanvas.prototype.convertToBlob;
    OffscreenCanvas.prototype.convertToBlob = function (...args) {
      return new Promise((resolve) =>
        window.lfHeldMasks.push(() => resolve(encode.apply(this, args))));
    };`);
  await page.addInitScript(PRESS_PIXELS);
  await page.goto(served.baseUrl);
  type Masks = Window & { lfHeldMasks: (() => void)[] };
  const maskHeld = () =>
    page.waitForFunction(() => (window as unknown as Masks).lfHeldMasks.length === 1);
  const releaseMask = () =>
    page.evaluate(() => (window as unknown as Masks).lfHeldMasks.shift()!());
  const shot = page.locator("lf-shot");
  const mask = shot.locator(".lf-shot-pixel-mask");
  await maskHeld();
  save(served, source.replace(AFTER.src, BEFORE.src));
  await expect(shot.locator(".lf-shotpixels img")).toHaveAttribute(
    "src",
    new RegExp(BEFORE.src),
  );
  await releaseMask();
  await maskHeld();
  await expect(mask).not.toHaveAttribute("style", /--lf-shot-pixels/);
  await releaseMask();
  await expect(mask).toHaveCSS("--lf-shot-pixels", /^url\(/);
});

test("a shot lets go of the captures an agent has replaced", async ({
  browserName,
  page,
  serve,
}) => {
  test.skip(browserName !== "chromium", "only DevTools collects garbage on request");
  const next = [
    capture(1200, 400, [200, 214, 230]),
    capture(1200, 400, [230, 210, 200]),
  ] as const;
  const source = shotPage("Retaken captures", shotOf("retaken"));
  const served = await serveShots(serve, source, [BEFORE, AFTER, ...next]);
  await page.addInitScript(() => {
    const copies: WeakRef<HTMLImageElement>[] = [];
    Object.assign(window, { lfCopies: copies });
    const src = Object.getOwnPropertyDescriptor(HTMLImageElement.prototype, "src")!;
    Object.defineProperty(HTMLImageElement.prototype, "src", {
      ...src,
      set(value) {
        if (String(value).startsWith("blob:")) copies.push(new WeakRef(this));
        src.set!.call(this, value);
      },
    });
  });
  await page.clock.install();
  await openPage(page, served.baseUrl);
  save(served, source.replace(BEFORE.src, next[0].src).replace(AFTER.src, next[1].src));
  await told(page);
  const shown = page.locator("#retaken .lf-shotframe img").first();
  await expect(shown).toHaveJSProperty("naturalWidth", 1200);
  const cdp = await openDevtools(page);
  const held = async () => {
    await cdp.send("HeapProfiler.collectGarbage");
    return page.evaluate(() =>
      (window as unknown as { lfCopies: WeakRef<HTMLImageElement>[] }).lfCopies.map(
        (copy) => copy.deref() !== undefined,
      ),
    );
  };
  expect(await held()).toEqual([true, true, true, true]);
  await page.clock.fastForward("10:00");
  await expect.poll(held).toEqual([false, false, false, false]);
});

// Firefox can hand back a stale decode of an image an element drew before.
test("a shot keeps the reader's inspection as its captures are replaced and refused", async ({
  browser,
  serve,
}) => {
  const large = [
    capture(1200, 1000, [220, 230, 240]),
    capture(1200, 1000, [240, 230, 220]),
  ] as const;
  const pageOf = (pair: readonly [typeof BEFORE, typeof AFTER], attrs?: string) =>
    shotPage("Replaced captures", shotOf("replaced", pair, attrs));
  const served = await serveShots(serve, pageOf([BEFORE, AFTER]), [
    BEFORE,
    AFTER,
    ...large,
  ]);
  const page = await openNewPage(browser, served.baseUrl);
  const restate = async (...state: Parameters<typeof pageOf>) => {
    save(served, pageOf(...state));
    await told(page);
  };
  const shot = page.locator("#replaced");
  const slider = view(shot, "Slider");
  const comparison = shot.locator(".lf-shotcomparison");
  await slider.click();
  await imageOptions(shot).click();
  await shot.getByRole("button", { name: "100%", exact: true }).click();
  const divider = shot.getByRole("slider");
  await divider.press("Home");
  await divider.press("ArrowRight");
  await slider.focus();
  await page.evaluate(() => {
    const kept = [
      document.activeElement!,
      document.querySelector(".lf-shotframe")!,
      document.querySelector(".lf-shotframe img")!,
    ];
    Object.assign(window, { lfKept: kept });
  });
  const expectKept = async () =>
    expect(
      await page.evaluate(() =>
        (window as unknown as { lfKept: Element[] }).lfKept.map((node, i) =>
          i === 0 ? node === document.activeElement : node.isConnected,
        ),
      ),
    ).toEqual([true, true, true]);

  await restate([AFTER, BEFORE]);
  await expect(
    shot.locator('.lf-shotframe[data-lf-state="before"] img'),
  ).toHaveAttribute("src", new RegExp(`${AFTER.src}$`));
  await expectKept();
  await expect(slider).toHaveAttribute("aria-checked", "true");
  await expect(comparison).toHaveAttribute("data-lf-position", "1");
  await expect(
    shot.getByRole("button", { name: "100%", exact: true, includeHidden: true }),
  ).toHaveAttribute("aria-pressed", "true");

  const refusal = shot.locator(".lf-error");
  let error = "focus 500,200 200×200 CSS px falls outside its captured images";
  await restate([AFTER, BEFORE], 'focus="500 200 200 200"');
  await expect(refusal).toContainText(error);
  await consumeBrowserErrors(page, error);
  await expect(slider).toBeFocused();
  const focused = 'density="2" focus="300 200 200 200"';
  await restate(large, focused);
  await expect(refusal).toHaveCount(0);
  await expect(slider).toBeFocused();
  // Taken at 2×, the 1200 px captures stand 600 CSS px wide at 100%.
  await expect
    .poll(() =>
      shot
        .locator(".lf-shotframe img")
        .evaluateAll((images) =>
          (images as HTMLImageElement[]).map((image) => [
            image.naturalWidth,
            image.naturalHeight,
            image.getBoundingClientRect().width,
          ]),
        ),
    )
    .toEqual([
      [1200, 1000, 600],
      [1200, 1000, 600],
    ]);

  const pixels = view(shot, "Pixels");
  await pixels.click();
  const mask = shot.locator(".lf-shot-pixel-mask");
  await expect(mask).toHaveCSS("--lf-shot-pixels", /^url\(/);
  const painted = () =>
    shot.evaluate((node) => ({
      ground: node.querySelector<HTMLImageElement>(".lf-shotpixels img")!.src,
      mask: node
        .querySelector<HTMLElement>(".lf-shot-pixel-mask")!
        .style.getPropertyValue("--lf-shot-pixels"),
    }));
  const previous = await painted();
  // The next pair's mask waits for its release, so a refusal arrives as it encodes.
  interface HeldMasks extends Window {
    lfHeldMasks: (() => void)[];
    lfReleaseMasks: () => void;
  }
  await page.evaluate(() => {
    const held = window as unknown as HeldMasks;
    const encode = OffscreenCanvas.prototype.convertToBlob;
    held.lfHeldMasks = [];
    OffscreenCanvas.prototype.convertToBlob = async function (...args) {
      const blob = await encode.apply(this, args);
      await new Promise<void>((resolve) => held.lfHeldMasks.push(resolve));
      return blob;
    };
    held.lfReleaseMasks = () => {
      OffscreenCanvas.prototype.convertToBlob = encode;
      for (const release of held.lfHeldMasks) release();
    };
  });
  save(served, pageOf([large[0], large[0]], focused));
  await page.waitForFunction(
    () => (window as unknown as HeldMasks).lfHeldMasks.length === 1,
  );
  expect(await painted()).toEqual({
    ground: expect.stringMatching(new RegExp(`${large[0].src}$`)),
    mask: "",
  });
  save(served, pageOf([large[0], large[0]], 'density="2" focus="900 200 200 200"'));
  error = "focus 900,200 200×200 CSS px falls outside its captured images";
  await expect(refusal).toContainText(error);
  await consumeBrowserErrors(page, error);
  expect(await painted()).toEqual({ ground: "", mask: "" });
  await page.evaluate(() => (window as unknown as HeldMasks).lfReleaseMasks());

  await restate([large[0], large[0]], focused);
  await expect(refusal).toHaveCount(0);
  await expect(pixels).toBeFocused();
  await expect(pixels).toHaveAttribute("aria-checked", "true");
  await expect(mask).toHaveCSS("--lf-shot-pixels", /^url\(/);
  const corrected = await painted();
  expect(corrected.mask).not.toBe(previous.mask);
  expect(corrected.ground).toBe(
    await shot
      .locator('.lf-shotframe[data-lf-state="after"] img')
      .evaluate((image) => (image as HTMLImageElement).src),
  );
});

test("a shot shows its images until a new pair loads and ignores a superseded one", async ({
  browser,
  serve,
}) => {
  const stale = [
    capture(1200, 400, [200, 214, 230]),
    capture(1200, 400, [230, 210, 200]),
  ] as const;
  const source = shotPage("Replace a pair", shotOf("replaced"));
  const served = await serveShots(serve, source, [BEFORE, AFTER, ...stale]);
  const page = await browser.newPage();
  await page.addInitScript(IMAGE_LOADS);
  await openPage(page, served.baseUrl);
  const shot = page.locator("#replaced");
  const shown = () =>
    shot
      .locator(".lf-shotframe img")
      .evaluateAll((images) =>
        images.map((image) => [
          image.getAttribute("src"),
          (image as HTMLImageElement).naturalWidth,
        ]),
      );
  const first = await shown();
  expect(first).toEqual([
    [expect.stringContaining(BEFORE.src), 600],
    [expect.stringContaining(AFTER.src), 600],
  ]);
  const images = await holdMatching(page, () => true, `**${stale[1].src}`);
  try {
    save(served, shotPage("Replace a pair", shotOf("replaced", stale)));
    const late = await images.next();
    await copiesLoaded(page, 3);
    await rendered(page, ["updatesSettled"]);
    expect(await shown()).toEqual(first);
    // Replaced again before the held image loads.
    save(served, source);
    await told(page);
    await rendered(page, ["updatesSettled"]);
    const box = await boxOf(shot);
    await late.continue();
    await copiesLoaded(page, 4);
    await rendered(page);
    expect(await shown()).toEqual(first);
    expect(await boxOf(shot)).toEqual(box);
  } finally {
    await images.release();
  }
});

test("a shot opens outlined where its author asks until the reader turns it off", async ({
  browser,
  serve,
}) => {
  const patched = capture(600, 300, PALE, {
    at: [420, 200],
    size: [60, 40],
    rgb: INK,
  });
  const served = await serveShots(
    serve,
    shotPage(
      "Opens outlined",
      shotOf("asked", [BEFORE, patched], "outlines") + shotOf("plain", [BEFORE, AFTER]),
    ),
    [BEFORE, patched, AFTER],
  );
  const context = await browser.newContext({ viewport: { width: 1200, height: 900 } });
  // The other pair's image loads late, which holds every reading.
  const release = Promise.withResolvers<void>();
  await context.route(`**${AFTER.src}`, async (route) => {
    await release.promise;
    await route.continue();
  });
  try {
    const page = await context.newPage();
    // When both pairs were first drawn, and when and over what each capture was read.
    await page.addInitScript(`(() => {
    const seen = window.lfReadings = {drawn: null, reads: []};
    const boxes = () => [...document.querySelectorAll('lf-shot')].map(shot => {
      const {x, y, width, height} = shot.getBoundingClientRect();
      return [x + scrollX, y + scrollY, width, height];
    });
    const frame = () => {
      if (document.querySelectorAll('.lf-shotframe img[src]').length === 4)
        seen.drawn ??= document.timeline.currentTime;
      else requestAnimationFrame(frame);
    };
    requestAnimationFrame(frame);
    const {prototype} = OffscreenCanvasRenderingContext2D;
    const read = prototype.getImageData;
    prototype.getImageData = function (...args) {
      seen.reads.push({at: document.timeline.currentTime, boxes: boxes()});
      return read.apply(this, args);
    };
  })()`);
    interface Readings {
      readonly drawn: number;
      readonly reads: readonly { at: number; boxes: readonly number[][] }[];
    }
    const readings = () =>
      page.evaluate(
        () => (window as unknown as Window & { lfReadings: Readings }).lfReadings,
      );
    await page.goto(served.url, { waitUntil: "commit" });
    const [asked, plain] = [page.locator("#asked"), page.locator("#plain")];
    await expect(asked.locator(".lf-shotframe img[src]")).toHaveCount(2);
    await page.evaluate(async () => {
      for (let frame = 0; frame < 5; frame += 1)
        await new Promise(requestAnimationFrame);
    });
    expect((await readings()).reads).toEqual([]);
    release.resolve();
    await expect(asked.locator(".lf-shotdiff > span").first()).toBeVisible();
    await expect(plain.locator(".lf-shotdiff")).toHaveCount(0);
    const seen = await readings();
    // Only the pair that asks is read, after a frame drew both, and nothing moves as its
    // outlines arrive.
    expect(seen.reads).toHaveLength(2);
    const settled = [await boxOf(asked), await boxOf(plain)].map(
      ({ x, y, width, height }) => [x, y, width, height],
    );
    for (const { at, boxes } of seen.reads) {
      expect(at).toBeGreaterThan(seen.drawn);
      for (const [i, box] of boxes.entries())
        for (const [side, value] of box.entries())
          expectNear(value, settled[i]![side]!, 0.5, { seen, settled });
    }

    // The reader's own choice stands over a reload.
    await waitUntilReady(page);
    await imageOptions(asked).click();
    const outlines = asked.getByRole("checkbox", {
      name: "Outline changes",
      exact: true,
    });
    await expect(outlines).toBeChecked();
    await outlines.uncheck();
    await expect(asked.locator(".lf-shotdiff")).toHaveCount(0);
    await page.reload();
    await waitUntilReady(page);
    await expect(asked.locator(".lf-shotframe img").first()).toBeVisible();
    await expect(asked.locator(".lf-shotdiff")).toHaveCount(0);
  } finally {
    release.resolve();
  }
});

// Safari 27 gives every image at a URL the size the page last drew one of them.
test("a shot measures and compares its images where the browser misreports a drawn one's size", async ({
  browser,
  serve,
}) => {
  const served = await serveShots(serve, shotPage("Misreported", shotOf("pair")));
  const page = await browser.newPage();
  await page.addInitScript(`for (const side of ['naturalWidth', 'naturalHeight']) {
    const real = Object.getOwnPropertyDescriptor(HTMLImageElement.prototype, side).get;
    Object.defineProperty(HTMLImageElement.prototype, side, {
      get() {
        return real.call(this) / (this.src.endsWith(${JSON.stringify(AFTER.src)}) ? 2 : 1);
      },
    });
  }`);
  await openPage(page, served.baseUrl);
  await expect(view(page.locator("#pair"), "Pixels")).toBeVisible();
});
