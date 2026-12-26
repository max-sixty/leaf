/** On Linux the suite lays text out in the faces its fixed fontconfig names
 *  (`tests/fonts.conf`), so every Linux run measures the same text. */
import { openDevtools } from "../harness/actions.ts";
import { expect, test } from "../harness/fixtures.ts";
import { leafPage } from "../harness/serve.ts";
import { openPage } from "../harness/waits.ts";

const FACES = {
  "system-ui": ["DejaVu Sans", "DejaVuSans", "Oblique"],
  serif: ["DejaVu Serif", "DejaVuSerif", "Italic"],
  monospace: ["DejaVu Sans Mono", "DejaVuSansMono", "Oblique"],
} as const;

const STYLES = [
  ["normal", "normal"],
  ["bold", "normal"],
  ["normal", "italic"],
  ["bold", "italic"],
] as const;

test("linux browser resolves the fixed native fonts", async ({ page, serve }) => {
  test.skip(process.platform !== "linux", "Linux's fixed native font contract");

  const readings: {
    readonly id: string;
    readonly family: string;
    readonly postscript: string;
  }[] = [];
  const rules: string[] = [];

  for (const [name, [family, base, italic]] of Object.entries(FACES)) {
    for (const [weight, style] of STYLES) {
      const id = `${name}-${weight}-${style}`;
      const suffix =
        (weight === "bold" || style === "italic" ? "-" : "") +
        (weight === "bold" ? "Bold" : "") +
        (style === "italic" ? italic : "");
      readings.push({ id, family, postscript: `${base}${suffix}` });
      rules.push(
        `#${id} { font-family: ${name}; font-weight: ${weight}; font-style: ${style}; }`,
      );
    }
  }

  const served = await serve(
    leafPage(
      "Font contract",
      readings.map(({ id }) => `<p id="${id}">Native Leaf words 0123</p>`).join(""),
      { head: `<style>${rules.join("")}</style>` },
    ),
  );
  await openPage(page, served.url);

  const cdp = await openDevtools(page);
  try {
    await cdp.send("DOM.enable");
    await cdp.send("CSS.enable");
    const { root } = await cdp.send("DOM.getDocument");
    for (const { id, family, postscript } of readings) {
      const { nodeId } = await cdp.send("DOM.querySelector", {
        nodeId: root.nodeId,
        selector: `#${id}`,
      });
      const { fonts } = await cdp.send("CSS.getPlatformFontsForNode", { nodeId });
      const computed = await page
        .locator(`#${id}`)
        .evaluate((node) => getComputedStyle(node).fontFamily);
      expect(
        [...new Set(fonts.map((font) => font.familyName))],
        `${id}: ${computed}`,
      ).toEqual([family]);
      expect(
        fonts.every((font) => !font.isCustomFont),
        JSON.stringify(fonts),
      ).toBe(true);
      expect(
        [...new Set(fonts.map((font) => font.postScriptName))],
        JSON.stringify(fonts),
      ).toEqual([postscript]);
    }
  } finally {
    await cdp.detach();
  }
});
