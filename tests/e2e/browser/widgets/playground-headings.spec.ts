/** The headings Leaf draws over a playground's presets, choices and view. */
import type { Page } from "playwright/test";
import { expect, test } from "../../harness/fixtures.ts";
import { leafPage } from "../../harness/serve.ts";
import { openPage } from "../../harness/waits.ts";

const PRESETS = `<fieldset id="presets"><button id="loud" commandfor="pg" command="--set" value="size=large">Loud</button></fieldset>`;
const SIZE = `<fieldset id="size"><legend>Size</legend>
<label><input type="radio" name="size" value="small" checked> Small</label>
<label><input type="radio" name="size" value="large"> Large</label></fieldset>`;
const FOOTER = `<footer><button>Use it</button><button type="reset">Reset</button></footer>`;
const WINDOW = `<fieldset id="window"><legend>Window</legend>
<label><input type="radio" name="window" value="wide" checked> Wide</label>
<label><input type="radio" name="window" value="phone"> Phone</label></fieldset>`;

const playground = (controls: string, forms: string, attrs = "") =>
  leafPage(
    "Headings",
    `<h1>Headings</h1><div style="container-type: inline-size"><lf-playground id="pg" label="Which?" controls="${controls}" data-width="available"${attrs}>
${forms}<p>The preview.</p></lf-playground></div>`,
  );

/** The heading each form and each fieldset straight in it shows, in reading order. */
const headings = (page: Page) =>
  page.locator("#pg > form, #pg > form > fieldset").evaluateAll((boxes) =>
    boxes.flatMap((box) => {
      const { content, display } = getComputedStyle(box, "::before");
      const words = /^"(.+?)"/.exec(content)?.[1];
      return words && display !== "none" ? [`${box.id}: ${words}`] : [];
    }),
  );

for (const controls of ["top", "rail"])
  test(`a ${controls} playground heads its parts and names their groups`, async ({
    page,
    serve,
  }) => {
    const served = await serve(
      playground(
        controls,
        `<form id="sent">${PRESETS}<fieldset id="settings">${SIZE}</fieldset>${FOOTER}</form>
<form id="unsent"><fieldset id="seen-in">${WINDOW}</fieldset></form>`,
      ),
    );
    await openPage(page, served.url);
    const drawn = ["sent: Choices", "presets: Presets", "unsent: View"];
    expect(await headings(page)).toEqual(drawn);
    const group = (name: string) => page.getByRole("group", { name, exact: true });
    await expect(group("Presets")).toHaveAttribute("id", "presets");
    await expect(group("Choices")).toHaveAttribute("id", "settings");
    await expect(group("View")).toHaveAttribute("id", "seen-in");
    await expect(group("Size")).toHaveAttribute("id", "size");

    await page.setViewportSize({ width: 390, height: 844 });
    expect(await headings(page)).toEqual(drawn);
    await page.emulateMedia({ media: "print" });
    expect(await headings(page)).toEqual(drawn);
  });

// With no one fieldset round them, the settings' heading and name are their form's, and
// the author's own groups keep theirs.
test("settings an author groups under legends of their own keep them under Choices", async ({
  page,
  serve,
}) => {
  const served = await serve(
    playground(
      "top",
      `<form id="sent">${PRESETS}
<fieldset id="type"><legend>Type</legend>${SIZE}</fieldset>
<fieldset id="spacing"><legend>Spacing</legend><label>Gap <input type="range" name="gap"></label></fieldset>
${FOOTER}</form>`,
    ),
  );
  await openPage(page, served.url);
  expect(await headings(page)).toEqual(["sent: Choices", "presets: Presets"]);
  await expect(page.getByRole("form", { name: "Choices", exact: true })).toHaveCount(1);
  for (const name of ["Type", "Spacing"]) {
    await expect(page.getByRole("group", { name, exact: true })).toHaveCount(1);
    await expect(page.getByText(name, { exact: true })).toBeVisible();
  }
});

test("a playground that sends nothing heads none of its settings", async ({
  page,
  serve,
}) => {
  const served = await serve(
    playground(
      "top",
      `<form id="look"><fieldset>${SIZE}</fieldset></form>
<form id="unsent"><fieldset>${WINDOW}</fieldset></form>`,
      " settled",
    ),
  );
  await openPage(page, served.url);
  expect(await headings(page)).toEqual([]);
  await expect(page.getByRole("group", { name: "Size", exact: true })).toHaveCount(1);
  await expect(page.getByRole("group", { name: "View", exact: true })).toHaveCount(0);
});

// The headings stand in a gutter of their own, so the first setting starts level with its
// heading, however the author groups the settings.
test("in a wide bar the settings stand beside their heading", async ({
  page,
  serve,
}) => {
  const words = `<label id="words">Size <input name="size"></label>`;
  for (const [settings, first] of [
    [`<fieldset>${SIZE}</fieldset>`, "#size"],
    [`<fieldset id="type"><legend>Type</legend>${words}</fieldset>`, "#words"],
    [SIZE, "#size"],
    [words, "#words"],
  ] as const) {
    const served = await serve(
      playground("top", `<form>${PRESETS}${settings}${FOOTER}</form>`),
    );
    await openPage(page, served.url);
    const box = async (selector: string) =>
      (await page.locator(selector).boundingBox())!;
    const [presets, loud, part, setting] = [
      await box("#presets"),
      await box("#loud"),
      await box("#presets + *"),
      await box(first),
    ];
    expect(setting.x).toBe(loud.x);
    // Nearer than the line a heading over the settings would take.
    expect(part.y - presets.y - presets.height).toBeLessThan(12);
    expect(loud.x - presets.x).toBeGreaterThan(80);
    // No script can read where a pseudo-element stands, so compare the gutter's pixels
    // with and without its words.
    const gutter = () =>
      page.screenshot({
        clip: {
          x: presets.x,
          y: presets.y + presets.height + 2,
          width: loud.x - presets.x - 4,
          height: 26,
        },
      });
    const shown = await gutter();
    const hidden = await page.addStyleTag({
      content: "#pg > form::before { color: transparent !important }",
    });
    expect((await gutter()).equals(shown)).toBe(false);
    await hidden.evaluate((style) => (style as Element).remove());
  }
});

// In a workspace the column is as tall as the window, which the presets must not take up.
test("a tall rail keeps its presets just over its choices", async ({ page, serve }) => {
  const served = await serve(
    leafPage(
      "Rail",
      `<header><h1>Rail</h1></header><lf-playground id="pg" label="Which?" controls="rail">
<form>${PRESETS}<fieldset id="settings">${SIZE}</fieldset>${FOOTER}</form><div>The preview.</div></lf-playground>`,
      { layout: "workspace" },
    ),
  );
  await openPage(page, served.url);
  const box = async (selector: string) => (await page.locator(selector).boundingBox())!;
  const [form, presets, loud] = [
    await box("#pg > form"),
    await box("#presets"),
    await box("#loud"),
  ];
  expect(form.height).toBeGreaterThan(400);
  expect(presets.height).toBeLessThan(3 * loud.height);
});
