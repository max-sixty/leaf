/** What the render check's geometry sample, and the readings beside it, take from a page. */
import type * as RenderCheck from "../../../in_page/render_check.ts";
import { expect, test } from "../../harness/fixtures.ts";
import { inPage } from "../../harness/in-page.ts";
import { leafPage } from "../../harness/serve.ts";
import { evaluateProbe, openPage, resized } from "../../harness/waits.ts";
import { asFinding, type ProbeFinding, worded } from "./helpers.ts";

test.use({ watchShifts: false });

const renderCheck = inPage<typeof RenderCheck>("tests/in_page/render_check.js");

// The first drawing is wider than the column holds, so the fit takes its 14px labels
// to under half. The second is fitted by the same fraction, and its 28px labels survive
// it. The third keeps its natural size, with a step glyph the page sets at 9px. The
// fourth is fitted like the first, but none of its words is drawn: one label sits in
// <defs>, and the other's only run is a tspan out of the layout.
const DRAWN_LABELS_PAGE = leafPage(
  "drawn labels",
  `
<h1>Rollout</h1>
<div id="arrangement" style="display:flex; gap:16px"><p>Canary</p><p>Global</p></div>
<details><summary>Later</summary><div id="later-arrangement" style="display:flex; gap:16px"><p>Europe</p><p>Asia</p></div></details>
<figure id="squeezed">
  <svg class="lf-drawing" viewBox="0 0 1600 120" role="img" aria-label="Rollout stages">
    <text x="20" y="40">canary</text>
    <text x="560" y="40">region</text>
    <text x="1100" y="40">global</text>
  </svg>
</figure>
<figure id="large">
  <svg class="lf-drawing" viewBox="0 0 1600 120" role="img" aria-label="Rollout headline">
    <text x="20" y="60" font-size="28">canary</text>
    <text x="1100" y="60" font-size="28">global</text>
  </svg>
</figure>
<figure id="natural">
  <svg class="lf-drawing" width="200" viewBox="0 0 200 40" role="img" aria-label="Step one">
    <circle class="mark" cx="20" cy="20" r="7" />
    <text class="glyph" style="font-size: 9px" x="20" y="20">1</text>
    <text class="small" x="40" y="24">note</text>
  </svg>
</figure>
<figure id="undrawn">
  <svg class="lf-drawing" viewBox="0 0 1600 120" role="img" aria-label="Rollout key">
    <defs><text x="20" y="40">draft</text></defs>
    <rect class="mark" x="20" y="60" width="200" height="40" />
    <text x="20" y="40"><tspan display="none">paused</tspan></text>
  </svg>
</figure>
`,
);

test("the geometry sample reads layout and labels at the window's width, and changes nothing", async ({
  page,
  serve,
}) => {
  await openPage(page, (await serve(DRAWN_LABELS_PAGE, { packages: [] })).url);
  const read = async () => {
    const reading = await renderCheck.call("readGeometry", page);
    expect(reading).toMatchObject({
      unchanged: true,
      overflow: 0,
      threshold: 10,
    });
    for (const { at, path, rows } of reading.arrangements) {
      expect(rows).toBe("2");
      expect(at).toBe(`<div id=${await page.locator(path).getAttribute("id")}>`);
    }
    return { ...reading, arrangements: reading.arrangements.map((a) => a.at) };
  };
  const desktop = await read();
  await resized(page, 600, 900);
  const narrow = await read();

  expect(desktop.arrangements).toEqual(["<div id=arrangement>"]);
  expect(narrow.arrangements).toEqual(["<div id=arrangement>"]);
  const squeezed = "<svg> in <figure id=squeezed>";
  expect(desktop.drawings).toEqual([
    expect.objectContaining({ at: squeezed, labels: 3 }),
  ]);
  expect(narrow.drawings.map((d) => d.at).sort()).toEqual([
    "<svg> in <figure id=large>",
    squeezed,
  ]);
  expect(narrow.drawings[0]!.drawn!).toBeLessThan(desktop.drawings[0]!.drawn!);

  // What a closed disclosure arranges joins the sample once it opens.
  await page.getByText("Later", { exact: true }).click();
  await expect(page.locator("#later-arrangement")).toBeVisible();
  expect((await read()).arrangements).toEqual([
    "<div id=arrangement>",
    "<div id=later-arrangement>",
  ]);
});

// Asking about what a box the browser skips holds makes the browser style it, and a page
// of long documents in tabs is almost all such content.
test("the label reading asks nothing inside what the browser skips", async ({
  page,
  serve,
}) => {
  const rows = Array.from({ length: 20 }, (_, n) => n);
  const held = rows.map((n) => `<div><p>Row ${n}</p><p>More ${n}</p></div>`).join("");
  const served = await serve(
    leafPage(
      "Skipped content",
      `<h1 id="t">Skipped content</h1>
<div id="folded" hidden="until-found">${held}</div>
<div id="flat" hidden="until-found">${rows.map((n) => `<p>Line ${n}</p>`).join("")}</div>
<details id="shut"><summary>More</summary>${held}</details>
<div id="away" style="content-visibility: auto; margin-top: 4000px">${held}</div>`,
    ),
  );
  await openPage(page, served.url);
  expect(
    await renderCheck.call("askedOfSkipped", page, ["folded", "shut", "away"], "flat"),
  ).toEqual({ skipped: true, inside: [], flat: 1 });
});

test("the label reading reads what a box draws beside a child it does not", async ({
  page,
  serve,
}) => {
  const drawing = (words: string) =>
    '<svg viewBox="0 0 1000 100" style="width:250px;font-size:20px">' +
    `<text x="10" y="30">${words}</text></svg>`;
  const served = await serve(
    leafPage(
      "Drawn beside",
      `<h1 id="t">Drawn beside</h1>
<section style="content-visibility: auto"><span hidden>Note</span><figure>${drawing("Auto label")}</figure></section>
<details><p>Folded</p><summary>${drawing("Summary label")}</summary></details>
<details><p><i>Folded</i></p><summary style="display: contents">${drawing("Contents label")}</summary></details>`,
    ),
  );
  await openPage(page, served.url);
  expect(
    await page
      .locator("main svg")
      .evaluateAll((drawings) =>
        drawings.map((d) => d.checkVisibility({ contentVisibilityAuto: true })),
      ),
    "each drawing must be drawn",
  ).toEqual([true, true, true]);
  const { drawings } = await evaluateProbe<{ drawings: { words: string }[] }>(
    page,
    "shrunkLabelReading",
  );
  expect(drawings.map((d) => d.words).sort()).toEqual([
    "Auto label",
    "Contents label",
    "Summary label",
  ]);
});

test("the label reading takes an SVG's own shrunk labels alone", async ({
  page,
  serve,
}) => {
  const served = await serve(
    leafPage(
      "Mixed drawing namespaces",
      `<svg id="drawing" viewBox="0 0 1000 100" style="width:250px;font-size:20px"><text x="10" y="30">SVG label</text><g></g></svg>
<svg id="barely-scaled" viewBox="0 0 100 40" style="width:95px;font-size:8.2px"><text x="5" y="20">Small intentional</text></svg>`,
    ),
  );
  await openPage(page, served.url);
  await page.locator("#drawing").evaluate((drawing) => {
    const label = document.createElement("text");
    label.textContent = "HTML template content";
    drawing.querySelector("g")!.append(label);
  });
  expect(await evaluateProbe(page, "shrunkLabelReading")).toMatchObject({
    threshold_px: 10,
    drawings: [
      { at: "<svg id=drawing>", labels: 1, words: "SVG label", set: 20, drawn: 5 },
    ],
  });
});

test("a label that labels no control is reported", async ({ page, serve }) => {
  const served = await serve(
    leafPage(
      "Labels",
      `<h1>Labels</h1>
<label id="astray" for="email-field">Email</label><input id="email">
<label id="beside">Fax</label><input id="fax">
<label for="city">City</label><input id="city">
<label>Country <input></label>
<label hidden>Unused</label>
<label style="visibility: hidden">Unseen</label>
<label id="size-name">Size</label>
<div role="listbox" aria-labelledby="other size-name" tabindex="0"></div>`,
    ),
  );
  await openPage(page, served.url);
  const found = await evaluateProbe<ProbeFinding[]>(page, "deadLabels");
  expect(found).toEqual([
    { code: "dead-label", at: "<label id=astray>", words: "Email" },
    { code: "dead-label", at: "<label id=beside>", words: "Fax" },
  ]);
  const [astray] = worded(found.map(asFinding));
  expect(astray!.text).toBe('<label id=astray> says "Email" but labels no control');
});

test("words that nothing gives a font are reported, until the page or a theme sets one", async ({
  page,
  serve,
}) => {
  const words = "<h1>Hosts</h1><table><tr><td>Fly</td><td>$5</td></tr></table>";
  const read = async (html: string, reading: boolean) => {
    await openPage(page, (await serve(leafPage("Hosts", html), { reading })).url);
    return evaluateProbe<ProbeFinding[]>(page, "unstyledWords");
  };
  expect(await read(words, false)).toEqual([
    { code: "unstyled-words", at: "<h1>", others: 2 },
  ]);
  expect(
    await read(`<style>body { font: 1rem system-ui }</style>${words}`, false),
  ).toEqual([]);
  expect(await read(words, true)).toEqual([]);
});
