/** The anchored comment box shows the actual page beneath a drawing, frozen beside
 *  the draft. */
import type { Locator, Page, Route } from "playwright/test";
import type * as Landing from "../../in_page/landing.ts";
import type * as RenderDrawingContext from "../../in_page/render_drawing_context.ts";
import type * as WidgetPreparation from "../../in_page/widget_preparation.ts";
import { expect, test } from "../harness/fixtures.ts";
import { inPage } from "../harness/in-page.ts";
import { runLeaf } from "../harness/page-doors.ts";
import { leafPage } from "../harness/serve.ts";
import { openPage, rendered } from "../harness/waits.ts";

test.use({ watchShifts: false });

const landing = inPage<typeof Landing>("tests/in_page/landing.js");
const renderDrawingContext = inPage<typeof RenderDrawingContext>(
  "tests/in_page/render_drawing_context.js",
);
const widgetPreparation = inPage<typeof WidgetPreparation>(
  "tests/in_page/widget_preparation.js",
);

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

const DEFAULT_STROKE: readonly [number, number][] = [
  [0.22, 0.62],
  [0.5, 0.25],
  [0.78, 0.62],
];

interface DrawingStyleWindow extends Window {
  drawingStyleCards?: Set<string>;
}

interface PreviewEncodingWindow extends Window {
  finishOldEncoding?: () => void;
  createdPreviewUrls?: string[];
  revokedPreviewUrls?: string[];
  lfUnwatched?: <T>(act: () => T) => T;
}

function pressedPoint(
  box: { readonly x: number; readonly y: number; readonly width: number; readonly height: number },
  point: readonly [number, number],
): readonly [number, number] {
  return [
    Math.round(box.x + box.width * point[0]),
    Math.round(box.y + box.height * point[1]),
  ];
}

async function cursorAt(page: Page, x: number, y: number): Promise<string> {
  return page.evaluate(
    ([px, py]: readonly [number, number]) => {
      let at = document.elementFromPoint(px, py);
      while (at?.shadowRoot) {
        const inner = at.shadowRoot.elementFromPoint(px, py);
        if (!inner || inner === at) break;
        at = inner;
      }
      if (!at) throw new Error(`no element at (${px}, ${py})`);
      return getComputedStyle(at).cursor;
    },
    [x, y] as const,
  );
}

async function drawOver(
  page: Page,
  locator: Locator,
  points: readonly [number, number][] = DEFAULT_STROKE,
  steps: number = 8,
): Promise<readonly [number, number]> {
  await locator.scrollIntoViewIfNeeded();
  const initialBox = await locator.boundingBox();
  if (!initialBox) throw new Error("draw target has no bounding box");
  const start = pressedPoint(initialBox, points[0]!);
  await page.mouse.move(start[0], start[1]);
  await page.keyboard.press("w");
  await expect(page.locator("html")).toHaveAttribute("data-lf-draw-mode", "");
  expect(await cursorAt(page, start[0], start[1])).toBe("crosshair");
  await expect(page.locator("[data-lf-aimed]")).toHaveCount(0);

  await locator.scrollIntoViewIfNeeded();
  const box = await locator.boundingBox();
  if (!box) throw new Error("draw target has no bounding box");
  const p0 = pressedPoint(box, points[0]!);
  const p1 = pressedPoint(box, points[1]!);
  const p2 = pressedPoint(box, points[2]!);
  await page.mouse.move(p0[0], p0[1]);
  await page.mouse.down();
  await page.mouse.move(p1[0], p1[1], { steps });
  await page.mouse.move(p2[0], p2[1], { steps });
  await page.mouse.up();
  return p0;
}

async function tabOnto(target: Locator): Promise<void> {
  const page = target.page();
  await target.focus();
  await landing.call("landOn", target);
  let back = "Tab";
  await page.keyboard.press("Shift+Tab");
  if (await page.evaluate(() => document.activeElement === document.body)) {
    await target.focus();
    back = "Shift+Tab";
    await page.keyboard.press("Tab");
  }
  for (let i = 0; i < 4; i += 1) {
    await page.keyboard.press(back);
    const onTarget = await target.evaluate(
      (node) => (node.getRootNode() as Document | ShadowRoot).activeElement === node,
    );
    if (onTarget) break;
  }
  await expect(target).toBeFocused();
}

test("releasing a drawing and its preview read only the drawn card", async ({
  browser,
  isolatedSession,
  serve,
}) => {
  const lines = Array.from(
    { length: 40 },
    (_, number) => `${String(number).padStart(2, "0")} alpha bravo charlie delta echo`,
  ).join("\n");
  const cards = Array.from(
    { length: 40 },
    (_, number) =>
      `<article class="card" id="card-${number}"><h3>Card ${number}</h3>` +
      `<p>Card ${number} summary</p><details open><summary>Transcript</summary>` +
      `<pre><code>${lines}</code></pre></details></article>`,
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
      "--text",
      "Does the drawing cover the right card?",
      "--question",
    ],
    isolatedSession.env,
  );
  const context = await browser.newContext({ viewport: { width: 1200, height: 900 } });
  const page = await context.newPage();
  await openPage(page, served.url);
  expect(await renderDrawingContext.call("threadsOnUser", page)).toBe(1);

  const rendererRoute = Promise.withResolvers<Route>();
  let released = false;
  await page.route("**/vendor/snapdom.esm.js", (route) => {
    if (!released) {
      rendererRoute.resolve(route);
      return;
    }
    return route.continue();
  });

  let held: Route | undefined;
  try {
    // The transcript's block, which both engines scroll whole into view: Firefox scrolls
    // an inline box such as its code to its first line, leaving the rest below the window.
    const target = page.locator("#card-20 pre");
    await target.scrollIntoViewIfNeeded();
    const box = await target.boundingBox();
    if (!box) throw new Error("missing #card-20 pre bounding box");
    const x = box.x + box.width / 2;
    await page.mouse.move(x, box.y + box.height * 0.1);
    await page.keyboard.press("w");
    await expect(page.locator("html")).toHaveAttribute("data-lf-draw-mode", "");
    await page.mouse.down();
    await page.mouse.move(x, box.y + box.height * 0.5, { steps: 8 });
    await page.mouse.move(x, box.y + box.height * 0.9, { steps: 8 });
    await page.evaluate(() => {
      const original = window.getComputedStyle;
      const win = window as DrawingStyleWindow;
      win.drawingStyleCards = new Set();
      window.getComputedStyle = function (element: Element, pseudo?: string | null) {
        const card = element.closest?.("article.card");
        if (card) win.drawingStyleCards!.add(card.id);
        return original.call(this, element, pseudo);
      };
    });
    await page.mouse.up();
    held = await rendererRoute.promise;
    const beforeRenderer = await page.evaluate(() => [
      ...((window as DrawingStyleWindow).drawingStyleCards ?? []),
    ]);
    await rendered(page);
    released = true;
    await held.continue();
    held = undefined;
    await expect(page.locator(".lf-compose-drawing canvas")).toHaveAttribute(
      "data-lf-drawing-context",
      "ready",
    );
    expect(beforeRenderer).toContain("card-20");
    expect(beforeRenderer.length, String(beforeRenderer)).toBeLessThanOrEqual(2);
    const afterCapture = await page.evaluate(() => [
      ...((window as DrawingStyleWindow).drawingStyleCards ?? []),
    ]);
    expect(afterCapture.length, String(afterCapture)).toBeLessThanOrEqual(2);
  } finally {
    released = true;
    if (held) await held.continue().catch(() => {});
  }
});

for (const { scheme, touch } of [
  { scheme: "light" as const, touch: false },
  { scheme: "dark" as const, touch: true },
]) {
  test(`drawing preview contains page content and freezes it (scheme=${scheme}, touch=${touch})`, async ({
    browser,
    serve,
  }) => {
    const served = await serve(CONTEXT_PAGE);
    const context = await browser.newContext({
      colorScheme: scheme,
      hasTouch: touch,
      viewport: { width: touch ? 390 : 1280, height: 900 },
    });
    const page = await context.newPage();
    await openPage(page, served.url);

    const target = page.locator("#subject");
    if (!touch) {
      await target.evaluate((el: HTMLElement) => {
        el.style.width = "600px";
      });
    }
    await drawOver(page, target);
    const preview = page.locator(".lf-compose-drawing canvas");
    await expect(preview).toHaveAttribute("data-lf-drawing-context", "ready");
    await expect(page.locator(".lf-response-control")).toBeFocused();
    const pixels = await preview.evaluate((canvas: HTMLCanvasElement) => {
      const data = canvas
        .getContext("2d")!
        .getImageData(0, 0, canvas.width, canvas.height).data;
      let red = 0;
      let ink = 0;
      for (let i = 0; i < data.length; i += 4) {
        const r = data[i]!;
        const g = data[i + 1]!;
        const b = data[i + 2]!;
        if (r > 200 && g < 120 && b < 120) red += 1;
        if (g > r + 30 && g > b) ink += 1;
      }
      return { red, ink, picture: canvas.toDataURL() };
    });
    expect(
      pixels.red,
      "the picture must show the page underneath the strokes",
    ).toBeGreaterThan(1000);
    expect(
      pixels.ink,
      "the picture must include the green draft ink over the page",
    ).toBeGreaterThan(20);

    const shelf = page.locator(".lf-anchored-comment-box .lf-compose-media");
    expect(
      await shelf.evaluate((el) => el.scrollWidth <= el.clientWidth),
      "both drawing controls must fit",
    ).toBe(true);
    for (const label of ["Undo last stroke", "Remove drawing"]) {
      const button = shelf.getByRole("button", { name: label });
      await expect(button).toBeVisible();
      if (touch) {
        // Each control is a small mark on the drawing's corner whose press reaches
        // the finger's 44px floor beyond what it paints, up to the window's edge,
        // past which no finger presses.
        const reaches = await button.evaluate((el) => {
          const box = el.getBoundingClientRect();
          const x = box.x + box.width / 2;
          const y = box.y + box.height / 2;
          const within = (at: number, end: number) => Math.min(Math.max(at, 0), end - 1);
          return [
            [-21, -21],
            [21, -21],
            [-21, 21],
            [21, 21],
          ].every(
            ([dx, dy]) =>
              document.elementFromPoint(
                within(x + dx!, innerWidth),
                within(y + dy!, innerHeight),
              ) === el,
          );
        });
        expect(reaches, `${label} must take a press across the finger's reach`).toBe(
          true,
        );
      }
    }

    await target.evaluate((el: HTMLElement) => {
      el.style.background = "blue";
    });
    await page.keyboard.type("A comment about this area");
    await rendered(page);
    expect(await preview.evaluate((canvas: HTMLCanvasElement) => canvas.toDataURL())).toBe(
      pixels.picture,
    );

    // Inspection reads the captured pixels, not the page's blue replacement. The
    // wide desktop stroke retains useful native pixels, even on a narrow window.
    if (!touch) {
      expect(await preview.evaluate((canvas: HTMLCanvasElement) => canvas.width)).toBeGreaterThan(
        320,
      );
      await page.setViewportSize({ width: 390, height: 900 });
      await rendered(page);
    }
    const inspect = page.getByRole("button", { name: "Inspect drawing, 1 stroke" });
    if (touch) {
      await inspect.tap();
    } else {
      await inspect.focus();
      await page.keyboard.press("Enter");
    }
    const viewer = page.getByRole("dialog", { name: "Image viewer" });
    const image = viewer.locator("img.pswp__img");
    await expect(image).toBeVisible();
    const viewedPicture = await image.evaluate((img: HTMLImageElement) => {
      const canvas = document.createElement("canvas");
      canvas.width = img.naturalWidth;
      canvas.height = img.naturalHeight;
      canvas.getContext("2d")!.drawImage(img, 0, 0);
      return canvas.toDataURL();
    });
    expect(viewedPicture, "inspection must show the frozen page and ink").toBe(
      pixels.picture,
    );
    if (!touch) {
      await page.keyboard.press("z");
      await expect(viewer.getByRole("button", { name: "Fit image" })).toBeVisible();
      await page.keyboard.press("z");
      await expect(
        viewer.getByRole("button", { name: "Zoom to actual size" }),
      ).toBeVisible();
    }
    await page.keyboard.press("Escape");
    await expect(viewer).not.toBeVisible();
    await expect(inspect).toBeFocused();
    await expect(page.locator(".lf-response-control")).toHaveJSProperty(
      "value",
      "A comment about this area",
    );
    expect(await preview.evaluate((canvas: HTMLCanvasElement) => canvas.toDataURL())).toBe(
      pixels.picture,
    );
  });
}

test("drawing preview reads shadow content and scrolled area", async ({
  page,
  serve,
}) => {
  const served = await serve(CONTEXT_PAGE);
  await openPage(page, served.url);
  const target = page.locator("#subject");
  await target.evaluate((el: HTMLElement) => {
    el.style.background = "transparent";
    const root = el.attachShadow({ mode: "open" });
    root.innerHTML =
      '<div style="height:160px; overflow:auto">' +
      '<div style="height:160px;background:blue">Hidden above</div>' +
      '<div style="height:160px;background:rgb(239,82,76)">Visible detail</div></div>';
    (root.firstChild as HTMLElement).scrollTop = 160;
  });
  await drawOver(page, target);
  const preview = page.locator(".lf-compose-drawing canvas");
  await expect(preview).toHaveAttribute("data-lf-drawing-context", "ready");
  const colors = await preview.evaluate((canvas: HTMLCanvasElement) => {
    const data = canvas
      .getContext("2d")!
      .getImageData(0, 0, canvas.width, canvas.height).data;
    let red = 0;
    let blue = 0;
    for (let i = 0; i < data.length; i += 4) {
      const r = data[i]!;
      const g = data[i + 1]!;
      const b = data[i + 2]!;
      if (r > 200 && g < 120 && b < 120) red += 1;
      if (r < 20 && g < 20 && b > 200) blue += 1;
    }
    return { red, blue };
  });
  expect(colors.red).toBeGreaterThan(1000);
  expect(colors.blue, "the preview must preserve the content viewport's scroll").toBe(0);
});

test("drawing preview keeps fixed content after root scroll", async ({
  page,
  serve,
}) => {
  const served = await serve(CONTEXT_PAGE);
  await openPage(page, served.url);
  await page.locator("#subject").evaluate((el: HTMLElement) => {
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
  await drawOver(page, page.locator("#subject"));
  const preview = page.locator(".lf-compose-drawing canvas");
  await expect(preview).toHaveAttribute("data-lf-drawing-context", "ready");
  const red = await preview.evaluate((canvas: HTMLCanvasElement) => {
    const data = canvas
      .getContext("2d")!
      .getImageData(0, 0, canvas.width, canvas.height).data;
    let count = 0;
    for (let i = 0; i < data.length; i += 4) {
      if (data[i]! > 200 && data[i + 1]! < 120 && data[i + 2]! < 120) count += 1;
    }
    return count;
  });
  expect(
    red,
    "root scrolling must not move fixed page content out of its picture",
  ).toBeGreaterThan(1000);
});

test("drawing preview failure keeps ink and reports missing context", async ({
  page,
  serve,
}) => {
  const served = await serve(CONTEXT_PAGE);
  await openPage(page, served.url);
  await page.route("**/vendor/snapdom.esm.js", (route) =>
    route.fulfill({
      status: 200,
      contentType: "text/javascript",
      body: "export function snapdom() { throw new Error('capture refused'); }",
    }),
  );
  await drawOver(page, page.locator("#subject"));
  const preview = page.locator(".lf-compose-drawing canvas");
  await expect(preview).toHaveAttribute("data-lf-drawing-context", "unavailable");
  await expect(
    page.getByText("Page preview unavailable", { exact: true }),
  ).toBeVisible();
  const inspect = page.getByRole("button", {
    name: "Inspect drawing, 1 stroke; page preview unavailable",
  });
  await expect(inspect).toBeVisible();
  await tabOnto(inspect);
  const previewCard = page.locator(".lf-preview");
  await expect(previewCard).toBeVisible();
  await expect(previewCard).toContainText("Inspect drawing");
  await expect(previewCard).toContainText("Capture refused");
  expect(await previewCard.innerText()).not.toContain("Page preview unavailable");
  await inspect.click();
  const viewer = page.getByRole("dialog", { name: "Image viewer" });
  await expect(viewer.locator("img.pswp__img")).toBeVisible();
  await expect(viewer.locator(".lf-media-viewer-caption")).toHaveText(
    "Drawing only; page preview unavailable.",
  );
  await page.keyboard.press("Escape");
  await expect(inspect).toBeFocused();
  const hasInk = await preview.evaluate((canvas: HTMLCanvasElement) => {
    const data = canvas
      .getContext("2d")!
      .getImageData(0, 0, canvas.width, canvas.height).data;
    return data.some((value, index) => index % 4 === 3 && value > 0);
  });
  expect(
    hasInk,
    "a failed context capture must leave the user's drawing visible",
  ).toBe(true);
});

test("closing a drawing preview retires its pending encoding", async ({
  page,
  serve,
}) => {
  const served = await serve(CONTEXT_PAGE);
  await openPage(page, served.url);
  await drawOver(page, page.locator("#subject"));
  const preview = page.locator(".lf-compose-drawing canvas");
  await expect(preview).toHaveAttribute("data-lf-drawing-context", "ready");
  await rendered(page);
  await preview.evaluate((canvas: HTMLCanvasElement) => {
    const win = window as PreviewEncodingWindow;
    const encode = canvas.toBlob.bind(canvas);
    canvas.toBlob = (callback) => {
      delete (canvas as { toBlob?: unknown }).toBlob;
      encode((blob) => {
        win.finishOldEncoding = () => callback(blob);
      });
    };
    const create = URL.createObjectURL;
    win.createdPreviewUrls = [];
    URL.createObjectURL = (blob) => {
      const url = create(blob);
      win.createdPreviewUrls!.push(url);
      return url;
    };
    const revoke = URL.revokeObjectURL;
    win.revokedPreviewUrls = [];
    URL.revokeObjectURL = (url) => {
      win.revokedPreviewUrls!.push(url);
      revoke(url);
    };
  });

  const inspect = page.getByRole("button", { name: "Inspect drawing, 1 stroke" });
  const dialog = page.locator("#lf-media-viewer");
  const viewer = page.getByRole("dialog", { name: "Image viewer" });
  const close = viewer.getByRole("button", { name: "Close image viewer" });
  const image = viewer.locator("img.pswp__img");

  await inspect.click();
  await expect(viewer.getByText("Preparing image…")).toBeVisible();
  await page.waitForFunction(() =>
    Boolean((window as PreviewEncodingWindow).finishOldEncoding),
  );
  expect(await widgetPreparation.call("preparationsSettled", page)).toBe(false);
  await close.click();
  await expect(dialog.locator(".lf-media-viewer-stage > *")).toHaveCount(0);
  await expect(inspect).toBeFocused();
  expect(
    await widgetPreparation.call("preparationsSettled", page),
    "the closed drawing still holds rendering",
  ).toBe(true);

  await inspect.click();
  await expect(image).toBeVisible();
  const previousUrl = await image.getAttribute("src");
  expect(previousUrl?.startsWith("blob:")).toBe(true);
  // Reopen in the same turn as the native close, before its queued notification.
  await page.locator("[data-lf-media-canvas]").evaluate((trigger: HTMLElement) => {
    const run = () => {
      document.querySelector<HTMLDialogElement>("#lf-media-viewer")!.close();
      trigger.click();
    };
    const unwatched = (window as PreviewEncodingWindow).lfUnwatched;
    if (unwatched) unwatched(run);
    else run();
  });
  await expect(image).toBeVisible();
  const currentUrl = await image.getAttribute("src");
  expect(currentUrl?.startsWith("blob:")).toBe(true);
  expect(currentUrl).not.toBe(previousUrl);
  await page.evaluate(() => {
    (window as PreviewEncodingWindow).finishOldEncoding?.();
  });
  await rendered(page);
  await expect(image).toHaveAttribute("src", currentUrl!);
  await expect(close).toBeFocused();
  expect(
    await page.evaluate(() => (window as PreviewEncodingWindow).createdPreviewUrls),
  ).toEqual([previousUrl, currentUrl]);
  expect(
    await page.evaluate(() => (window as PreviewEncodingWindow).revokedPreviewUrls),
  ).toEqual([previousUrl]);
  expect(
    await image.evaluate(async (img: HTMLImageElement) => (await fetch(img.src)).ok),
  ).toBe(true);
  await page.keyboard.press("Escape");
  await expect(viewer).toBeHidden();
  await expect(inspect).toBeFocused();
  expect(
    await page.evaluate(() => (window as PreviewEncodingWindow).revokedPreviewUrls),
  ).toEqual([previousUrl, currentUrl]);
});

test("drawing preview crops fixed SVG after root scroll", async ({ page, serve }) => {
  const served = await serve(CONTEXT_PAGE);
  await openPage(page, served.url);
  await page.locator("#subject").evaluate((el: HTMLElement) => {
    document.body.style.height = "2000px";
    el.innerHTML =
      '<svg width="320" height="160" style="position:fixed;left:50px;top:100px">' +
      '<rect width="320" height="160" fill="rgb(239,82,76)" /></svg>';
    window.scrollTo(0, 500);
  });
  await drawOver(page, page.locator("#subject svg"));
  const preview = page.locator(".lf-compose-drawing canvas");
  await expect(preview).toHaveAttribute("data-lf-drawing-context", "ready");
  const pixel = await preview.evaluate((canvas: HTMLCanvasElement) => [
    ...canvas.getContext("2d")!.getImageData(0, 0, 1, 1).data,
  ]);
  const expected = [239, 82, 76, 255];
  expect(
    pixel.every((actual, i) => Math.abs(actual - expected[i]!) <= 1),
    "fixed SVG content must retain its viewport origin inside the crop",
  ).toBe(true);
});

test("drawing preview captures one frame after its renderer arrives", async ({
  page,
  serve,
}) => {
  const served = await serve(CONTEXT_PAGE);
  await openPage(page, served.url);
  const rendererRoute = Promise.withResolvers<Route>();
  let released = false;
  await page.route("**/vendor/snapdom.esm.js", (route) => {
    if (!released) {
      rendererRoute.resolve(route);
      return;
    }
    return route.continue();
  });

  let held: Route | undefined;
  try {
    const target = page.locator("#subject");
    await drawOver(page, target, [
      [0.25, 0.375],
      [0.5, 0.5],
      [0.75, 0.625],
    ]);
    held = await rendererRoute.promise;
    const preview = page.locator(".lf-compose-drawing canvas");
    expect(
      await preview.evaluate((canvas: HTMLCanvasElement) => [
        canvas.width,
        canvas.height,
      ]),
    ).toEqual([208, 88]);
    const pendingPicture = await preview.evaluate((canvas: HTMLCanvasElement) =>
      canvas.toDataURL(),
    );
    await page.getByRole("button", { name: "Inspect drawing, 1 stroke" }).click();
    const viewer = page.getByRole("dialog", { name: "Image viewer" });
    const image = viewer.locator("img.pswp__img");
    await expect(image).toBeVisible();
    await expect(viewer.locator(".lf-media-viewer-caption")).toHaveText(
      "Drawing only; page preview was not ready when opened.",
    );

    await target.evaluate((el: HTMLElement) => {
      el.style.transformOrigin = "0 0";
      el.style.transform = "scale(.5)";
    });
    released = true;
    await held.continue();
    held = undefined;
    await expect(preview).toHaveAttribute("data-lf-drawing-context", "ready");
    expect(
      await preview.evaluate((canvas: HTMLCanvasElement) => [
        canvas.width,
        canvas.height,
      ]),
      "the crop and ink must both use the subject's frame at capture",
    ).toEqual([128, 68]);
    const red = await preview.evaluate((canvas: HTMLCanvasElement) => {
      const data = canvas
        .getContext("2d")!
        .getImageData(0, 0, canvas.width, canvas.height).data;
      let count = 0;
      for (let i = 0; i < data.length; i += 4) {
        if (data[i]! > 200 && data[i + 1]! < 120 && data[i + 2]! < 120) count += 1;
      }
      return count;
    });
    expect(
      red,
      "the transformed page must still fill the contextual crop",
    ).toBeGreaterThan(8000);
    const openPicture = await image.evaluate((img: HTMLImageElement) => {
      const canvas = document.createElement("canvas");
      canvas.width = img.naturalWidth;
      canvas.height = img.naturalHeight;
      canvas.getContext("2d")!.drawImage(img, 0, 0);
      return canvas.toDataURL();
    });
    expect(openPicture, "late page capture must not replace an open inspection").toBe(
      pendingPicture,
    );
    await page.keyboard.press("Escape");
    await page.getByRole("button", { name: "Inspect drawing, 1 stroke" }).click();
    await expect(viewer.locator(".lf-media-viewer-caption")).toBeHidden();
    await expect(image).toBeVisible();
    expect(
      await image.evaluate((img: HTMLImageElement) => [
        img.naturalWidth,
        img.naturalHeight,
      ]),
    ).toEqual([128, 68]);
  } finally {
    released = true;
    if (held) await held.continue().catch(() => {});
  }
});

for (const backing of ["solid", "translucent", "gradient", "svg"] as const) {
  test(`drawing preview preserves the painted area (backing=${backing})`, async ({
    page,
    serve,
  }) => {
    const served = await serve(CONTEXT_PAGE);
    await openPage(page, served.url);
    let target = page.locator("#subject");
    await target.evaluate((el: HTMLElement, kind: string) => {
      if (kind === "solid") {
        el.style.background = "transparent";
        el.style.color = "white";
        el.parentElement!.style.background = "rgb(20,40,60)";
      } else if (kind === "translucent") {
        el.style.background = "rgba(255,0,0,.5)";
        el.parentElement!.style.background = "white";
      } else if (kind === "gradient") {
        el.style.background = "transparent";
        el.parentElement!.style.background = "linear-gradient(to right, red, blue)";
      } else {
        el.innerHTML =
          '<svg id="painted-svg" width="320" height="160">' +
          '<rect width="320" height="160" fill="rgb(239,82,76)" /></svg>';
      }
    }, backing);
    if (backing === "svg") {
      target = page.locator("#painted-svg");
    }
    await drawOver(page, target);
    const preview = page.locator(".lf-compose-drawing canvas");
    await expect(preview).toHaveAttribute("data-lf-drawing-context", "ready");
    // The lower context band is blank page paint. Keep clear of platform-dependent
    // glyph placement at the top and raster antialiasing at the crop boundary.
    const pixels = await preview.evaluate((canvas: HTMLCanvasElement) => [
      ...canvas.getContext("2d")!.getImageData(2, canvas.height - 3, 1, 3).data,
    ]);
    const pixel = pixels.slice(0, 4);
    if (backing === "solid") {
      expect(pixel).toEqual([20, 40, 60, 255]);
    } else if (backing === "translucent") {
      expect(pixel[0]).toBe(255);
      expect(pixel[3]).toBe(255);
      expect(Math.abs(pixel[1]! - 127)).toBeLessThanOrEqual(1);
      expect(Math.abs(pixel[2]! - 127)).toBeLessThanOrEqual(1);
      expect(
        pixels.at(-3)!,
        "the antialiased edge must contain page paint, without a bare white fringe",
      ).toBeLessThan(240);
      expect(
        pixels.at(-2)!,
        "the antialiased edge must contain page paint, without a bare white fringe",
      ).toBeLessThan(240);
    } else if (backing === "gradient") {
      expect(pixel[0]!).toBeGreaterThan(20);
      expect(pixel[2]!).toBeGreaterThan(20);
      expect(pixel[3]).toBe(255);
    } else {
      const expected = [239, 82, 76, 255];
      expect(
        pixel.every((actual, i) => Math.abs(actual - expected[i]!) <= 1),
      ).toBe(true);
    }
  });
}
