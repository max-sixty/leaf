/** Bundled package widget-quality sweeps and restored values in complete gallery views. */
import fs from "node:fs";
import path from "node:path";
import { expect, test } from "../harness/fixtures.ts";
import { execLeaf, leafPage } from "../harness/serve.ts";
import { REPO_ROOT } from "../harness/session.ts";
import { rendered, waitUntilReady } from "../harness/waits.ts";

const GALLERY_COMPANION_DIR = path.join(
  REPO_ROOT,
  "examples",
  "developer",
  "feature-gallery.page",
);

const BUNDLED_PACKAGES = fs
  .readdirSync(path.join(REPO_ROOT, "packages"), { withFileTypes: true })
  .filter((entry) => entry.isDirectory())
  .map((entry) => entry.name)
  .sort();

const INITIAL_DRAWING_PAGE = `
<h1 id="title">First drawing</h1>
<lf-group id="drawing-q" label="How should the field note look?"><lf-playground id="drawing" controls="top">
  <form>
    <label id="field-note-title">Title <input name="title" value="Field note"></label>
    <label id="radius">Corner radius, px <input type="range" name="radius" min="0" max="24" value="12"></label>
    <label id="compact"><input type="checkbox" name="compact" role="switch"> Compact spacing</label>
    <fieldset id="tone"><legend>Tone</legend>
      <label id="tone-quiet"><input type="radio" name="tone" value="quiet" checked> Quiet</label>
      <label id="tone-bold"><input type="radio" name="tone" value="bold"> Bold</label>
    </fieldset>
  <button>Use these settings</button></form>
  <p id="drawing-words">The actual preview, with its own words.</p>
  <output name="summary">Build <output for="title"></output> with
    <output for="radius"></output>px corners and
    <output for="tone"></output> emphasis.</output>
</lf-playground></lf-group>
<lf-margin-entry-gallery id="faces-one"></lf-margin-entry-gallery>
<lf-margin-entry-gallery id="faces-two"></lf-margin-entry-gallery>
<p id="after">Reading after the widgets stays in place.</p>
`;

for (const width of [1200, 390] as const) {
  test(`complete views restore native values in wrapped layouts (width=${width})`, async ({
    browser,
    serve,
  }) => {
    const head =
      '<link rel="stylesheet" href="/page/theme.css">' +
      (width === 390
        ? "<style>:root { --lf-sans: Georgia, serif; --lf-mono: Courier, monospace; }</style>"
        : "");
    const served = await serve(
      leafPage("First drawing", INITIAL_DRAWING_PAGE, { head }),
      { pageFilesDir: GALLERY_COMPANION_DIR },
    );
    const page = await browser.newPage({
      viewport: { width, height: 900 },
      hasTouch: width === 390,
    });

    const checkUpgraded = async (
      navigate: () => Promise<unknown>,
      expectedTitle: string,
    ) => {
      await navigate();
      await waitUntilReady(page);
      await expect(page.locator("main")).toBeVisible();
      await expect(page.locator("#drawing-words")).toHaveText(
        "The actual preview, with its own words.",
      );
      await expect(page.locator("#drawing input")).toHaveCount(5);
      await expect(page.getByRole("textbox", { name: "Title" })).toHaveValue(
        expectedTitle,
      );
      await expect(page.locator("output[name=summary]")).toContainText(expectedTitle);
      // Each of the page's two galleries draws its own projection, under ids of its own.
      for (const id of ["faces-one", "faces-two"]) {
        await expect(
          page.locator(`#${id} .margin-entry-gallery-projection`),
        ).toHaveCount(1);
      }
      const ids = await page
        .locator("lf-margin-entry-gallery [id]")
        .evaluateAll((nodes) => nodes.map((node) => node.id));
      expect(ids).toHaveLength(2);
      expect(new Set(ids).size).toBe(2);
    };

    await checkUpgraded(
      () => page.goto(served.url, { waitUntil: "load" }),
      "Field note",
    );
    const title = "A longer title that wraps the actual instruction in a phone column";
    const field = page.getByRole("textbox", { name: "Title" });
    await field.click();
    // On an iPhone, which a touch page on a Mac reads as, a field taking focus stands
    // midway down the window until the next frame (dom/on-screen-keyboard.js, `holdPage`).
    await rendered(page);
    await field.fill(title);
    await page.getByRole("radio", { name: "Bold", exact: true }).check();

    // The blur records the title and the press then records Bold; the press's record
    // waits for the first's answer, so a reload before the log holds it leaves it unsent.
    await expect
      .poll(
        async () => {
          const tunes = (await served.readEvents())
            .filter((event) => event["verb"] === "tune")
            .map(
              (event) =>
                (event["detail"] as { values?: Record<string, unknown> } | undefined)
                  ?.values,
            );
          return tunes.at(-1)?.["tone"];
        },
        { message: "the press on Bold was never recorded" },
      )
      .toBe("bold");

    await checkUpgraded(() => page.reload({ waitUntil: "load" }), title);
    await expect(page.getByRole("radio", { name: "Bold", exact: true })).toBeChecked();
  });
}

for (const pkg of BUNDLED_PACKAGES) {
  test(`bundled widgets meet the widget quality checks (${pkg})`, async ({
    browserName,
    isolatedSession: session,
  }) => {
    test.skip(
      browserName !== "chromium",
      "package check --render launches its own Chromium via LEAF_BROWSER_EXECUTABLE",
    );
    const packageDir = path.join(REPO_ROOT, "packages", pkg);
    const ran = await execLeaf(
      ["package", "check", packageDir, "--render"],
      session.env,
    );
    const report = JSON.parse(ran.stdout) as {
      browser: { ran: string[] };
      findings: unknown[];
    };
    expect(report.browser.ran).toEqual(["widget quality"]);
    expect(report.findings).toEqual([]);
  });
}
