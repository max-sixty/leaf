/** The anchored comment box shows the actual page beneath a drawing, frozen beside
 *  the draft. */
import type { Locator, Page } from "playwright/test";
import type * as RenderDrawingContext from "../../in_page/render_drawing_context.ts";
import type * as WidgetPreparation from "../../in_page/widget_preparation.ts";
import { expect, test } from "../harness/fixtures.ts";
import { inPage } from "../harness/in-page.ts";
import { leafPage, runLeaf, type ServeFixture } from "../harness/serve.ts";
import { holdRoutes, openPage, rendered } from "../harness/waits.ts";
import { drawOver } from "../harness/actions.ts";

test.use({ watchShifts: false });

const renderDrawingContext = inPage<typeof RenderDrawingContext>(
  "tests/in_page/render_drawing_context.js",
);
const widgetPreparation = inPage<typeof WidgetPreparation>(
  "tests/in_page/widget_preparation.js",
);

const RENDERER = "**/vendor/snapdom.esm.js";
const RED_SVG =
  '<svg width="320" height="160"><rect width="320" height="160" fill="rgb(239,82,76)" /></svg>';
const CONTEXT_PAGE = leafPage(
  "drawing context",
  '<h1 id="title">Review the highlighted area</h1>' +
    '<div id="subject">Words underneath the drawing</div>',
  {
    head:
      "<style>#subject { width: 320px; height: 160px; padding: 0; " +
      "background: rgb(239, 82, 76); color: black; }</style>",
  },
);

declare global {
  interface Window {
    drawingStyleCards: Set<string>;
    finishOldEncoding?: () => void;
    createdPreviewUrls: string[];
    revokedPreviewUrls: string[];
    lfUnwatched<T>(act: () => T): T;
  }
}

async function openContext(page: Page, serve: ServeFixture) {
  await openPage(page, (await serve(CONTEXT_PAGE)).url);
  const preview = page.locator(".lf-compose-drawing canvas");
  return {
    subject: page.locator("#subject"),
    preview,
    captured: () => expect(preview).toHaveAttribute("data-lf-drawing-context", "ready"),
    inspect: page.getByRole("button", { name: /^Inspect drawing, 1 stroke/ }),
    viewer: page.getByRole("dialog", { name: "Image viewer" }),
  };
}

/** What a canvas or image draws: its size, its picture, and how many of its pixels are
 *  the subject's red, blue, and the draft's green ink. */
function drawn(target: Locator) {
  return target.evaluate((el: HTMLCanvasElement | HTMLImageElement) => {
    const canvas = document.createElement("canvas");
    canvas.width = el instanceof HTMLImageElement ? el.naturalWidth : el.width;
    canvas.height = el instanceof HTMLImageElement ? el.naturalHeight : el.height;
    const { width, height } = canvas;
    const context = canvas.getContext("2d")!;
    context.drawImage(el, 0, 0);
    const picture = canvas.toDataURL();
    const { data } = context.getImageData(0, 0, width, height);
    const seen = { red: 0, blue: 0, ink: 0 };
    for (let i = 0; i < data.length; i += 4) {
      const [r, g, b] = [data[i]!, data[i + 1]!, data[i + 2]!];
      if (r > 200 && g < 120 && b < 120) seen.red += 1;
      if (r < 20 && g < 20 && b > 200) seen.blue += 1;
      if (g > r + 30 && g > b) seen.ink += 1;
    }
    return { ...seen, size: [width, height], picture };
  });
}

function pixels(canvas: Locator, x: number, fromFoot: number, rows: number) {
  return canvas.evaluate(
    (el: HTMLCanvasElement, [left, up, high]) => [
      ...el.getContext("2d")!.getImageData(left, up ? el.height - up : 0, 1, high).data,
    ],
    [x, fromFoot, rows] as const,
  );
}

function expectColor(pixel: readonly number[], color: readonly number[]): void {
  color.forEach((value, i) =>
    expect(Math.abs(pixel[i]! - value)).toBeLessThanOrEqual(1),
  );
}

test("releasing a drawing and its preview read only the drawn card", async ({
  isolatedSession,
  page,
  serve,
}) => {
  const lines = Array.from(
    { length: 40 },
    (_, n) => `${String(n).padStart(2, "0")} alpha bravo charlie delta echo`,
  ).join("\n");
  const cards = Array.from(
    { length: 40 },
    (_, n) =>
      `<article class="card" id="card-${n}"><h3>Card ${n}</h3><p>Card ${n} summary</p>` +
      `<details open><summary>Transcript</summary><pre><code>${lines}</code></pre></details></article>`,
  ).join("");
  const served = await serve(leafPage("long drawing", `<section>${cards}</section>`));
  // Something waiting on the user that stands at no place on the page.
  await runLeaf(
    [
      "thread",
      "create",
      served.pageDir,
      "--title",
      "Drawing review",
      "--question",
    ].concat("--text=Does the drawing cover the right card?"),
    isolatedSession.env,
  );
  await openPage(page, served.url);
  expect(await renderDrawingContext.call("threadsOnUser", page)).toBe(1);

  const cardsRead = () => page.evaluate(() => [...window.drawingStyleCards]);
  await holdRoutes(page, RENDERER, async (held) => {
    // The transcript's block, which both engines scroll whole into view: Firefox scrolls
    // an inline box such as its code to its first line, leaving the rest below the window.
    const target = page.locator("#card-20 pre");
    await target.scrollIntoViewIfNeeded();
    const box = (await target.boundingBox())!;
    const x = box.x + box.width / 2;
    await page.mouse.move(x, box.y + box.height * 0.1);
    await page.keyboard.press("w");
    await expect(page.locator("html")).toHaveAttribute("data-lf-draw-mode", "");
    await page.mouse.down();
    await page.mouse.move(x, box.y + box.height * 0.5, { steps: 8 });
    await page.mouse.move(x, box.y + box.height * 0.9, { steps: 8 });
    await page.evaluate(() => {
      const original = window.getComputedStyle;
      window.drawingStyleCards = new Set();
      window.getComputedStyle = function (element, pseudo) {
        const card = element.closest?.("article.card");
        if (card) window.drawingStyleCards.add(card.id);
        return original.call(this, element, pseudo);
      };
    });
    await page.mouse.up();
    await held;
    const before = await cardsRead();
    expect(before).toContain("card-20");
    expect(before.length, String(before)).toBeLessThanOrEqual(2);
    await rendered(page);
  });
  await expect(page.locator(".lf-compose-drawing canvas")).toHaveAttribute(
    "data-lf-drawing-context",
    "ready",
  );
  const after = await cardsRead();
  expect(after.length, String(after)).toBeLessThanOrEqual(2);
});

for (const [colorScheme, touch] of [
  ["light", false],
  ["dark", true],
] as const) {
  test(`drawing preview contains page content and freezes it (${colorScheme}, touch=${touch})`, async ({
    browser,
    serve,
  }) => {
    const page = await browser.newPage({
      colorScheme,
      hasTouch: touch,
      viewport: { width: touch ? 390 : 1280, height: 900 },
    });
    const { subject, preview, captured, inspect, viewer } = await openContext(
      page,
      serve,
    );
    if (!touch) await subject.evaluate((el) => (el.style.width = "600px"));
    await drawOver(page, subject);
    await captured();
    const field = page.locator(".lf-response-control");
    if (touch) await expect(field).not.toBeFocused();
    else await expect(field).toBeFocused();
    const first = await drawn(preview);
    expect(first.red, "the page underneath the strokes").toBeGreaterThan(1000);
    expect(first.ink, "the green draft ink over the page").toBeGreaterThan(20);

    const shelf = page.locator(".lf-anchored-comment-box .lf-compose-media");
    expect(
      await shelf.evaluate((el) => el.scrollWidth <= el.clientWidth),
      "both drawing controls must fit",
    ).toBe(true);
    for (const name of ["Undo last stroke", "Remove drawing"]) {
      const button = shelf.getByRole("button", { name });
      await expect(button).toBeVisible();
      if (!touch) continue;
      // Each control is a small mark on the drawing's corner whose press reaches the
      // finger's 44px floor beyond what it paints, up to the window's edge, past which
      // no finger presses.
      const reaches = await button.evaluate((el) => {
        const box = el.getBoundingClientRect();
        const within = (at: number, end: number) => Math.min(Math.max(at, 0), end - 1);
        return [-21, 21].every((dx) =>
          [-21, 21].every(
            (dy) =>
              document.elementFromPoint(
                within(box.x + box.width / 2 + dx, innerWidth),
                within(box.y + box.height / 2 + dy, innerHeight),
              ) === el,
          ),
        );
      });
      expect(reaches, `${name} must take a press across the finger's reach`).toBe(true);
    }

    await subject.evaluate((el) => (el.style.background = "blue"));
    if (touch) await field.tap();
    await page.keyboard.type("A comment about this area");
    await rendered(page);
    expect(await drawn(preview)).toEqual(first);

    // Inspection reads the captured pixels, not the page's blue replacement. The wide
    // desktop stroke retains useful native pixels, even on a narrow window.
    if (touch) {
      await inspect.tap();
    } else {
      expect(first.size[0]).toBeGreaterThan(320);
      await page.setViewportSize({ width: 390, height: 900 });
      // Until the box is placed for the narrow window the button stands outside it, and
      // a key pressed there lets go of it (panel/page-keys/controller.js).
      await rendered(page);
      await inspect.focus();
      await page.keyboard.press("Enter");
    }
    const image = viewer.locator("img.pswp__img");
    await expect(image).toBeVisible();
    expect((await drawn(image)).picture, "the frozen page and ink").toBe(first.picture);
    if (!touch) {
      for (const name of ["Fit image", "Zoom to actual size"]) {
        await page.keyboard.press("z");
        await expect(viewer.getByRole("button", { name })).toBeVisible();
      }
    }
    await page.keyboard.press("Escape");
    await expect(viewer).toBeHidden();
    await expect(inspect).toBeFocused();
    await expect(field).toHaveJSProperty("value", "A comment about this area");
    expect(await drawn(preview)).toEqual(first);
  });
}

test("drawing preview reads shadow content and scrolled area", async ({
  page,
  serve,
}) => {
  const { subject, preview, captured } = await openContext(page, serve);
  await subject.evaluate((el) => {
    el.style.background = "transparent";
    const root = el.attachShadow({ mode: "open" });
    root.innerHTML =
      '<div style="height:160px; overflow:auto">' +
      '<div style="height:160px;background:blue">Hidden above</div>' +
      '<div style="height:160px;background:rgb(239,82,76)">Visible detail</div></div>';
    root.firstElementChild!.scrollTop = 160;
  });
  await drawOver(page, subject);
  await captured();
  const { red, blue } = await drawn(preview);
  expect(red).toBeGreaterThan(1000);
  expect(blue, "the preview must preserve the content viewport's scroll").toBe(0);
});

test("drawing preview keeps fixed content after root scroll", async ({
  page,
  serve,
}) => {
  const { subject, preview, captured } = await openContext(page, serve);
  await subject.evaluate((el) => {
    document.body.style.height = "2000px";
    Object.assign(el.style, { position: "fixed", left: "50px", top: "100px" });
    // An unrelated rendering island must never participate in this capture.
    const other = document.createElement("canvas");
    other.toDataURL = () => {
      throw new Error("unrelated canvas captured");
    };
    document.body.append(other);
    window.scrollTo(0, 500);
  });
  await drawOver(page, subject);
  await captured();
  expect((await drawn(preview)).red).toBeGreaterThan(1000);
});

test("drawing preview failure keeps ink and reports missing context", async ({
  page,
  serve,
}) => {
  const { subject, preview, inspect, viewer } = await openContext(page, serve);
  await page.route(RENDERER, (route) =>
    route.fulfill({
      contentType: "text/javascript",
      body: "export function snapdom() { throw new Error('capture refused'); }",
    }),
  );
  await drawOver(page, subject);
  await expect(preview).toHaveAttribute("data-lf-drawing-context", "unavailable");
  await expect(
    page.getByText("Page preview unavailable", { exact: true }),
  ).toBeVisible();
  await expect(inspect).toHaveAccessibleName(
    "Inspect drawing, 1 stroke; page preview unavailable",
  );
  // A keyboard arrival opens the control's tooltip; a script's focus does not.
  await inspect.focus();
  await page.keyboard.press("Tab");
  await page.keyboard.press("Shift+Tab");
  await expect(inspect).toBeFocused();
  const card = page.locator(".lf-preview");
  await expect(card).toContainText("Inspect drawing");
  await expect(card).toContainText("Capture refused");
  await expect(card).not.toContainText("Page preview unavailable");
  await inspect.click();
  await expect(viewer.locator("img.pswp__img")).toBeVisible();
  await expect(viewer.locator(".lf-media-viewer-caption")).toHaveText(
    "Drawing only; page preview unavailable.",
  );
  await page.keyboard.press("Escape");
  await expect(inspect).toBeFocused();
  expect((await drawn(preview)).ink, "the drawing must stay visible").toBeGreaterThan(
    0,
  );
});

test("closing a drawing preview retires its pending encoding", async ({
  page,
  serve,
}) => {
  const { subject, preview, captured, inspect, viewer } = await openContext(
    page,
    serve,
  );
  await drawOver(page, subject);
  await captured();
  await rendered(page);
  await preview.evaluate((canvas: HTMLCanvasElement) => {
    const encode = canvas.toBlob.bind(canvas);
    canvas.toBlob = (callback) => {
      Reflect.deleteProperty(canvas, "toBlob");
      encode((blob) => {
        window.finishOldEncoding = () => callback(blob);
      });
    };
    const { createObjectURL, revokeObjectURL } = URL;
    window.createdPreviewUrls = [];
    window.revokedPreviewUrls = [];
    URL.createObjectURL = (blob) => {
      const url = createObjectURL(blob);
      window.createdPreviewUrls.push(url);
      return url;
    };
    URL.revokeObjectURL = (url) => {
      window.revokedPreviewUrls.push(url);
      revokeObjectURL(url);
    };
  });
  const urls = () =>
    page.evaluate(() => [window.createdPreviewUrls, window.revokedPreviewUrls]);
  const close = viewer.getByRole("button", { name: "Close image viewer" });
  const image = viewer.locator("img.pswp__img");

  await inspect.click();
  await expect(viewer.getByText("Preparing image…")).toBeVisible();
  await page.waitForFunction(() => Boolean(window.finishOldEncoding));
  expect(await widgetPreparation.call("preparationsSettled", page)).toBe(false);
  await close.click();
  await expect(page.locator("#lf-media-viewer .lf-media-viewer-stage > *")).toHaveCount(
    0,
  );
  await expect(inspect).toBeFocused();
  expect(
    await widgetPreparation.call("preparationsSettled", page),
    "the closed drawing still holds rendering",
  ).toBe(true);

  await inspect.click();
  await expect(image).toHaveAttribute("src", /^blob:/);
  const previous = await image.getAttribute("src");
  // Reopen in the same turn as the native close, before its queued notification.
  await page.locator("[data-lf-media-canvas]").evaluate((trigger: HTMLElement) =>
    window.lfUnwatched(() => {
      document.querySelector<HTMLDialogElement>("#lf-media-viewer")!.close();
      trigger.click();
    }),
  );
  await expect(image).toBeVisible();
  const current = (await image.getAttribute("src"))!;
  expect(current).toMatch(/^blob:/);
  expect(current).not.toBe(previous);
  await page.evaluate(() => window.finishOldEncoding!());
  await rendered(page);
  await expect(image).toHaveAttribute("src", current);
  await expect(close).toBeFocused();
  expect(await urls()).toEqual([[previous, current], [previous]]);
  expect(
    await image.evaluate(async (img) => (await fetch(img.getAttribute("src")!)).ok),
  ).toBe(true);
  await page.keyboard.press("Escape");
  await expect(viewer).toBeHidden();
  await expect(inspect).toBeFocused();
  expect(await urls()).toEqual([
    [previous, current],
    [previous, current],
  ]);
});

test("drawing preview crops fixed SVG after root scroll", async ({ page, serve }) => {
  const { subject, preview, captured } = await openContext(page, serve);
  await subject.evaluate((el, svg) => {
    document.body.style.height = "2000px";
    el.innerHTML = svg;
    el.querySelector("svg")!.style.cssText = "position:fixed;left:50px;top:100px";
    window.scrollTo(0, 500);
  }, RED_SVG);
  await drawOver(page, subject.locator("svg"));
  await captured();
  expectColor(await pixels(preview, 0, 0, 1), [239, 82, 76, 255]);
});

test("drawing preview captures one frame after its renderer arrives", async ({
  page,
  serve,
}) => {
  const { subject, preview, captured, inspect, viewer } = await openContext(
    page,
    serve,
  );
  const image = viewer.locator("img.pswp__img");
  const caption = viewer.locator(".lf-media-viewer-caption");
  let pending = "";
  await holdRoutes(page, RENDERER, async (held) => {
    await drawOver(page, subject, [
      [0.25, 0.375],
      [0.5, 0.5],
      [0.75, 0.625],
    ]);
    await held;
    const { size, picture } = await drawn(preview);
    expect(size).toEqual([208, 88]);
    pending = picture;
    await inspect.click();
    await expect(image).toBeVisible();
    await expect(caption).toHaveText(
      "Drawing only; page preview was not ready when opened.",
    );
    await subject.evaluate((el) => {
      Object.assign(el.style, { transformOrigin: "0 0", transform: "scale(.5)" });
    });
  });
  await captured();
  const { size, red } = await drawn(preview);
  expect(size, "the crop and ink use the subject's frame at capture").toEqual([
    128, 68,
  ]);
  expect(red, "the transformed page still fills the crop").toBeGreaterThan(8000);
  expect((await drawn(image)).picture, "an open inspection keeps its picture").toBe(
    pending,
  );
  await page.keyboard.press("Escape");
  await inspect.click();
  await expect(caption).toBeHidden();
  await expect(image).toBeVisible();
  expect((await drawn(image)).size).toEqual([128, 68]);
});

for (const [backing, subjectStyle, mainStyle] of [
  ["solid", "background:transparent;color:white", "background:rgb(20,40,60)"],
  ["translucent", "background:rgba(255,0,0,.5)", "background:white"],
  [
    "gradient",
    "background:transparent",
    "background:linear-gradient(to right,red,blue)",
  ],
  ["svg", "", ""],
] as const) {
  test(`drawing preview preserves the painted area (backing=${backing})`, async ({
    page,
    serve,
  }) => {
    const { subject, preview, captured } = await openContext(page, serve);
    await subject.evaluate(
      (el, [own, main, svg]) => {
        el.style.cssText = own;
        el.parentElement!.style.cssText = main;
        if (svg) el.innerHTML = svg;
      },
      [subjectStyle, mainStyle, backing === "svg" ? RED_SVG : ""] as const,
    );
    await drawOver(page, backing === "svg" ? subject.locator("svg") : subject);
    await captured();
    // The lower context band is blank page paint. Keep clear of platform-dependent
    // glyph placement at the top and raster antialiasing at the crop boundary.
    const band = await pixels(preview, 2, 3, 3);
    if (backing === "solid") {
      expect(band.slice(0, 4)).toEqual([20, 40, 60, 255]);
    } else if (backing === "translucent") {
      expectColor(band, [255, 127, 127, 255]);
      const fringe = "the antialiased edge must contain page paint, not a white fringe";
      expect(Math.max(...band.slice(-3, -1)), fringe).toBeLessThan(240);
    } else if (backing === "gradient") {
      expect(Math.min(band[0]!, band[2]!)).toBeGreaterThan(20);
      expect(band[3]).toBe(255);
    } else {
      expectColor(band, [239, 82, 76, 255]);
    }
  });
}

test(
  "a picture shows what an on-screen content-visibility: auto box holds, and leaves the box alone",
  { tag: ["@firefox", "@webkit"] },
  async ({ page, serve }) => {
    const served = await serve(
      leafPage(
        "skipped content",
        '<section id="lazy"><div id="held">Held words</div></section>',
        {
          head:
            "<style>#lazy { content-visibility: auto; width: 320px; height: 160px; } " +
            "#held { height: 160px; background: rgb(239, 82, 76); }</style>",
        },
      ),
    );
    await openPage(page, served.url);
    const seen = await page.evaluate(async () => {
      const { snapdom } = await import(
        new URL("/vendor/snapdom.esm.js", location.href).href
      );
      const box = document.querySelector("#lazy")!;
      const held = document.querySelector("#held")!;
      const { x, y, width, height } = box.getBoundingClientRect();
      const reds: number[] = [];
      const shown: boolean[] = [];
      // WebKit left the contents out of some pictures and not others.
      for (let i = 0; i < 4; i += 1) {
        const image = await snapdom(document.body, {
          clip: { x: x + scrollX, y: y + scrollY, width, height },
          dpr: 1,
          invalidate: true,
          reconcile: false,
          plugins: [{ name: "plain", afterClone: () => {} }],
        });
        shown.push(
          await new Promise<boolean>((resolve) =>
            requestAnimationFrame(() =>
              resolve(held.checkVisibility({ contentVisibilityAuto: true })),
            ),
          ),
        );
        const canvas: HTMLCanvasElement = await image.toCanvas();
        const [r, g] = canvas.getContext("2d")!.getImageData(300, 140, 1, 1).data;
        reds.push(r! > 200 && g! < 120 ? 1 : 0);
      }
      return { reds, shown };
    });
    expect(seen).toEqual({ reds: [1, 1, 1, 1], shown: [true, true, true, true] });
  },
);
