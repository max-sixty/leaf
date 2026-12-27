/** Drawing preview captures theme-colored SVG strokes inside an embedded sample. */
import { expect, test } from "../harness/fixtures.ts";
import { leafPage } from "../harness/serve.ts";
import { openPage } from "../harness/waits.ts";
import { boxOf } from "../browser/widgets/helpers.ts";

test.use({ watchShifts: false });

const SAMPLE_DRAWING_PAGE = leafPage(
  "sample drawing context",
  '<h1 id="title">Practice</h1><lf-sample id="practice" window>' +
    '<template id="practice-page" data-sample><h1>Field report</h1>' +
    '<figure id="routes"><svg class="lf-drawing" viewBox="0 0 600 170">' +
    '<path d="M30 80 Q150 0 285 80 T570 80" fill="none" ' +
    'stroke="var(--lf-accent)" stroke-width="8" />' +
    '<path d="M30 140 L280 140 L570 80" fill="none" ' +
    'stroke="var(--lf-muted)" stroke-width="4" />' +
    '<text x="320" y="155">Meadow route</text></svg>' +
    "<figcaption>Two routes</figcaption></figure></template></lf-sample>",
);

const LOOP_POINTS: readonly (readonly [number, number])[] = [
  [357, 90],
  [376, 82],
  [399, 83],
  [418, 98],
  [421, 119],
  [402, 132],
  [379, 130],
  [361, 116],
  [357, 90],
];

for (const scheme of ["light", "dark"] as const) {
  test(`drawing preview contains theme-colored SVG strokes inside a sample (${scheme})`, async ({
    browser,
    serve,
  }) => {
    const served = await serve(SAMPLE_DRAWING_PAGE);
    const page = await browser.newPage({ colorScheme: scheme });
    await openPage(page, served.url);
    const sample = page.frameLocator("#practice iframe");
    const svg = sample.locator("#routes svg");
    await svg.scrollIntoViewIfNeeded();
    const box = await boxOf(svg);
    const points = LOOP_POINTS.map(
      ([x, y]) =>
        [
          Math.round(box.x + (box.width * x) / 600),
          Math.round(box.y + (box.height * y) / 170),
        ] as const,
    );

    const [first, ...rest] = points;
    await page.mouse.click(...first!);
    await page.keyboard.press("w");
    await expect(sample.locator("html")).toHaveAttribute("data-lf-draw-mode", "");
    await page.mouse.move(...first!);
    await page.mouse.down();
    for (const [x, y] of rest) await page.mouse.move(x, y, { steps: 6 });
    await page.mouse.up();

    const preview = sample.locator(".lf-compose-drawing canvas");
    await expect(preview).toHaveAttribute("data-lf-drawing-context", "ready");
    // The colour as the browser paints it: a stepped token computes to `oklab()`.
    const color = await svg
      .locator("path")
      .nth(1)
      .evaluate((el) => {
        const context = document.createElement("canvas").getContext("2d")!;
        context.fillStyle = getComputedStyle(el).stroke;
        context.fillRect(0, 0, 1, 1);
        return [...context.getImageData(0, 0, 1, 1).data].slice(0, 3);
      });
    const matching = await preview.evaluate((canvas: HTMLCanvasElement, target) => {
      const pixels = canvas
        .getContext("2d")!
        .getImageData(0, 0, canvas.width, canvas.height).data;
      let count = 0;
      for (let at = 0; at < pixels.length; at += 4) {
        if (
          target.every((channel, index) => Math.abs(channel - pixels[at + index]!) <= 2)
        ) {
          count += 1;
        }
      }
      return count;
    }, color);
    expect(
      matching,
      "the sample preview must contain the muted route beneath the accent-colored ink",
    ).toBeGreaterThan(40);
  });
}
