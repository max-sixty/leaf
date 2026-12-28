/** Package render quality errors, remembered tab panels, and runtime export fallback. */
import fs from "node:fs";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { gunzipSync, gzipSync } from "node:zlib";
import type { Page } from "playwright/test";
import { expect, test } from "../harness/fixtures.ts";
import { addTestWidgetPackage, execLeaf, leafPage, runLeaf } from "../harness/serve.ts";
import { REPO_ROOT } from "../harness/session.ts";
import { waitUntilReady } from "../harness/waits.ts";
import { consumeBrowserErrors } from "../harness/watches.ts";

interface CheckReport {
  readonly findings: readonly {
    readonly code: string;
    readonly severity: string;
    readonly text: string;
    readonly values?: Readonly<Record<string, unknown>>;
  }[];
}

const UNLINKED_MODULE = `
import { notExported } from '/runtime/widget-api.js';
export default notExported;
`;

const VIEW_HOLDERS = `
<h1 id="title">Views</h1>
<lf-tabs id="views">
  <lf-tab id="one" label="One"><p id="first">The first view is one line.</p></lf-tab>
  <lf-tab id="two" label="Two">
    <p id="second">The second view runs longer.</p>
    <p id="second-more">It holds a second paragraph, so it stands taller.</p>
  </lf-tab>
</lf-tabs>
<lf-tabs id="more">
  <lf-tab id="near" label="Near"><p id="near-words">Near.</p></lf-tab>
  <lf-tab id="far" label="Far">
    <p id="far-words">Far, and taller.</p>
    <p id="far-more">Another line.</p>
  </lf-tab>
</lf-tabs>
<p id="after">Text after the view holders.</p>
`;

const INITIAL_DRAWING_PAGE = `
<h1 id="drawing-title">First drawing</h1>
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
<p id="drawing-after">Reading after the widgets stays in place.</p>
`;

const EXPORT_BUNDLE =
  /(?<=<script type="application\/gzip" data-lf-export>)[^<]*(?=<\/script>)/;

function exportBundle(exported: string): { document: string } {
  const packed = EXPORT_BUNDLE.exec(exported);
  expect(packed).not.toBeNull();
  return JSON.parse(gunzipSync(Buffer.from(packed![0], "base64")).toString("utf8")) as {
    document: string;
  };
}

function withExportBundle(exported: string, bundle: { document: string }): string {
  const packed = gzipSync(Buffer.from(JSON.stringify(bundle), "utf8")).toString(
    "base64",
  );
  return exported.replace(EXPORT_BUNDLE, () => packed);
}

function shownPanels(page: Page): Promise<string[]> {
  return page.evaluate(() =>
    [...document.querySelectorAll("lf-tab")]
      .filter((panel) => panel.querySelector("p")?.checkVisibility())
      .map((panel) => panel.id),
  );
}

test("package render check refuses a failed async paint", async ({
  browserName,
  isolatedSession,
}) => {
  test.skip(
    browserName !== "chromium",
    "package check --render launches its own Chromium via LEAF_BROWSER_EXECUTABLE",
  );
  const pkg = path.join(isolatedSession.dir, "async-package");
  addTestWidgetPackage(pkg, "lf-async-panel", {
    moduleFixture: "failing-async-paint.js",
  });

  const result = await execLeaf(
    ["package", "check", pkg, "--render"],
    isolatedSession.env,
  );
  expect(result.exitCode).toBe(1);
  const report = JSON.parse(result.stdout) as CheckReport;
  const unreadable = report.findings.filter((f) => f.code === "unreadable-examples");
  expect(unreadable).toHaveLength(1);
  expect(String(unreadable[0]!.values?.["error"] ?? "")).toContain(
    "The instrument paint failed",
  );
});

test("render checks name the import a package module fails to link", async ({
  browserName,
  isolatedSession,
  serve,
}) => {
  test.skip(
    browserName !== "chromium",
    "package check --render launches its own Chromium via LEAF_BROWSER_EXECUTABLE",
  );
  const pkg = path.join(isolatedSession.dir, "unlinked-package");
  await runLeaf(
    ["package", "init", pkg, "--widget", "lf-unlinked"],
    isolatedSession.env,
  );
  fs.writeFileSync(
    path.join(pkg, "widgets", "lf-unlinked.js"),
    UNLINKED_MODULE,
    "utf8",
  );

  const result = await execLeaf(
    ["package", "check", pkg, "--render"],
    isolatedSession.env,
  );
  expect(result.exitCode).toBe(1);
  const report = JSON.parse(result.stdout) as CheckReport;
  const unreadable = report.findings.filter((f) => f.code === "unreadable-examples");
  expect(unreadable).toHaveLength(1);
  const error = String(unreadable[0]!.values?.["error"] ?? "");
  expect(error).toContain("<lf-unlinked");
  expect(error).not.toContain("no progress in");
  expect(error).toContain("/runtime/widget-api.js");
  expect(error).toContain("notExported");

  // On a page, the widget fails in its seat, and a second finding says where the import is.
  const served = await serve(
    leafPage(
      "Unlinked",
      '<lf-group id="ask" label="Go ahead?"><lf-unlinked id="unlinked"></lf-unlinked></lf-group>',
    ),
    { packages: [pkg] },
  );
  const checked = await execLeaf(
    ["page", "check", served.pageDir, "--render"],
    isolatedSession.env,
  );
  expect(checked.exitCode).toBe(1);
  const errors = (JSON.parse(checked.stdout) as CheckReport).findings
    .filter((f) => f.severity === "error")
    .map((f) => f.text);
  expect(errors).toHaveLength(2);
  expect(errors.filter((text) => text.includes("<lf-unlinked"))).toHaveLength(1);
  expect(
    errors.filter((text) => /\/widgets\/lf-unlinked\S*\.js:2:\d+/.test(text)),
  ).toHaveLength(1);
  for (const text of errors) {
    expect(text).toContain("/runtime/widget-api.js");
    expect(text).toContain("notExported");
  }
});

test("tab sets open on a fragment and restore each saved panel", async ({
  page,
  serve,
}) => {
  const served = await serve(leafPage("Views", VIEW_HOLDERS));
  await page.goto(`${served.url}#second-more`);
  await waitUntilReady(page);
  expect(await shownPanels(page)).toEqual(["two", "near"]);

  await page.getByRole("tab", { name: "Far" }).click();
  await page.reload();
  await waitUntilReady(page);
  expect(await shownPanels(page)).toEqual(["two", "far"]);
});

test("an export reveals its widgets and releases readable failure fallback", async ({
  browser,
  isolatedSession,
  page,
  serve,
}) => {
  const served = await serve(
    leafPage("Exported", VIEW_HOLDERS + INITIAL_DRAWING_PAGE, {
      head: '<link rel="stylesheet" href="/page/theme.css">',
    }),
    {
      pageFilesDir: path.join(
        REPO_ROOT,
        "examples",
        "developer",
        "feature-gallery.page",
      ),
    },
  );
  const exportedPath = path.join(isolatedSession.dir, "exported.html");
  await runLeaf(
    ["page", "export", served.pageDir, "--out", exportedPath, "--runtime"],
    isolatedSession.env,
  );

  const entryPattern =
    /(<script type="module" src=)"[^"]*"( data-lf-runtime><\/script>)/g;
  const source = fs.readFileSync(exportedPath, "utf8");
  const payload = exportBundle(source);
  const matches = [...payload.document.matchAll(entryPattern)];
  expect(matches).toHaveLength(1);

  const failedPath = path.join(isolatedSession.dir, "failed.html");
  fs.writeFileSync(
    failedPath,
    withExportBundle(source, {
      ...payload,
      document: payload.document.replace(entryPattern, '$1"missing.js"$2'),
    }),
    "utf8",
  );

  await page.goto(pathToFileURL(exportedPath).href, { waitUntil: "load" });
  await waitUntilReady(page);
  for (const id of ["views", "more", "drawing", "faces-one", "faces-two"]) {
    await expect(page.locator(`#${id}`)).toBeVisible();
  }
  await expect(page.locator("#drawing input")).toHaveCount(5);
  await expect(page.locator("#drawing output[name=summary]")).toContainText(
    "Field note",
  );
  for (const id of ["faces-one", "faces-two"]) {
    await expect(page.locator(`#${id} .margin-entry-gallery-projection`)).toHaveCount(
      1,
    );
  }
  await expect(page.locator("html")).not.toHaveAttribute("data-lf-live", "");

  const broken = await browser.newPage({ viewport: { width: 1200, height: 900 } });
  await broken.goto(pathToFileURL(failedPath).href, { waitUntil: "load" });
  await expect(broken.locator("html")).toHaveAttribute(
    "data-lf-startup-error",
    "entry module did not load",
  );
  await expect(broken.locator("main")).toBeVisible();
  await expect(broken.locator("#drawing-words")).toHaveText(
    "The actual preview, with its own words.",
  );
  expect(await shownPanels(broken)).toEqual(["one", "two", "near", "far"]);
  await consumeBrowserErrors(broken, "missing.js", "net::ERR_FAILED");

  // So does one the browser cannot unpack.
  const old = await browser.newPage();
  await old.addInitScript("delete window.DecompressionStream");
  await old.goto(pathToFileURL(exportedPath).href, { waitUntil: "load" });
  await expect(old.getByRole("heading", { name: "First drawing" })).toBeVisible();
  await consumeBrowserErrors(old, "DecompressionStream");
});
