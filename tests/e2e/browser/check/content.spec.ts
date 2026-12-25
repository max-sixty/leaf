/** What the pages the check reads draw: workspace rows, diagrams, a pane's changes,
 *  scrollers shown late, a project's own widget and the catalog's idioms. */
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import type * as RenderCheck from "../../../in_page/render_check.ts";
import { reviseSource } from "../../harness/actions.ts";
import { expect, test } from "../../harness/fixtures.ts";
import { inPage } from "../../harness/in-page.ts";
import { addTestWidgetPackage, leafPage } from "../../harness/serve.ts";
import {
  REPO_ROOT,
  VENV_PYTHON,
} from "../../harness/session.ts";
import {
  compareWith,
  openPage,
  paneScrollBehavior,
  resized,
  waitForRevision,
} from "../../harness/waits.ts";

test.use({ watchShifts: false });

const renderCheck = inPage<typeof RenderCheck>("tests/in_page/render_check.js");

// Rows in a full-height workspace's body split its height, and a pane's footer stays in
// its row while the body above it scrolls. A window too short for the workspace hands
// the scroll to the page.
test("recursive rows share the window and keep a pane's footer in view", async ({
  page,
  serve,
}) => {
  const served = await serve(
    leafPage(
      "recursive rows",
      `
  <div id="rows">
    <lf-pane id="upper" label="Upper"><div><p>Upper body</p><div style="height:600px"></div></div><footer style="height:120px">Tall actions</footer></lf-pane>
    <div id="lower">
      <lf-pane id="lower-left" label="Lower left"><div><p>Left body</p></div></lf-pane>
      <lf-pane id="lower-right" label="Lower right"><div><p>Right body</p></div></lf-pane>
    </div>
  </div>
`,
      {
        head: `<style>
#rows { display: grid; gap: var(--lf-sp-4); }
#lower { display: grid; grid-template-columns: 1fr 1fr; gap: var(--lf-sp-4); }
</style>`,
        layout: "workspace",
      },
    ),
  );
  await openPage(page, served.url);
  await resized(page, 1200, 700);
  const upper = page.locator("#upper");
  const boxes = () =>
    page.evaluate(() => {
      const box = (selector: string) => {
        const { top, bottom, height } = document
          .querySelector(selector)!
          .getBoundingClientRect();
        return { top, bottom, height };
      };
      return {
        upper: box("#upper"),
        lower: box("#lower"),
        footer: box("#upper > footer"),
        workspace: box("main"),
      };
    });
  await paneScrollBehavior(upper, "bounded");
  const bounded = await boxes();
  expect(bounded.lower.top).toBeGreaterThanOrEqual(bounded.upper.bottom - 1);
  expect(bounded.footer.bottom).toBeLessThanOrEqual(bounded.upper.bottom + 1);
  expect(bounded.workspace.bottom).toBeLessThanOrEqual(700);
  expect(
    Math.abs(bounded.upper.height - bounded.lower.height),
  ).toBeLessThanOrEqual(1);

  await resized(page, 1200, 420);
  await paneScrollBehavior(upper, "flow");
  const flow = await boxes();
  expect(flow.lower.top).toBeGreaterThanOrEqual(flow.upper.bottom - 1);
  expect(flow.upper.height).toBeGreaterThan(720);
});

// A draw can succeed while silently dropping a source's words.
test("diagrams keep their late state labels, sequence titles and declared parts", async ({
  page,
  serve,
}) => {
  const served = await serve(
    leafPage(
      "diagram semantics",
      `
<h1 id="title">Diagram semantics</h1>
<lf-diagram id="life"><pre>
stateDiagram-v2
  [*] --&gt; A
  A --&gt; B
  state "Preparing order" as A
  state A {
    Fetch --&gt; Build
  }
</pre></lf-diagram>
<lf-diagram id="exchange"><pre>
sequenceDiagram
  title Order handshake
  loop Retry
    User-&gt;&gt;Server: Submit order
  end
  Note right of Server: Checks order
</pre></lf-diagram>
<lf-diagram id="relationships"><pre>
erDiagram
  RUNNER ||--o{ JOB : runs
</pre></lf-diagram>
<lf-diagram id="identities"><pre>
flowchart TD
  123[Start] --&gt; Ω[Done]
</pre></lf-diagram>
`,
    ),
  );
  await openPage(page, served.url);
  await expect(page.locator("#life svg")).toContainText("Preparing order");
  await expect(page.locator("#exchange svg")).toContainText("Order handshake");
  const parts = (id: string) =>
    renderCheck.call("declaredParts", page.locator(`#${id}`));
  expect((await parts("life")).sort()).toEqual([
    "node:A",
    "node:B",
    "node:Build",
    "node:Fetch",
  ]);
  expect(await parts("exchange")).toEqual(["node:User", "node:Server"]);
  expect(await parts("identities")).toEqual(["node:123", "node:%CE%A9"]);

  const svg = (await page.locator("#exchange svg").elementHandle())!;
  for (const colorScheme of ["dark", "light"] as const) {
    await page.emulateMedia({ colorScheme });
    const paint = await page.evaluate(() => {
      const canvas = document.createElement("canvas");
      canvas.width = canvas.height = 1;
      const ctx = canvas.getContext("2d", { willReadFrequently: true })!;
      const luminance = (color: string) => {
        ctx.fillStyle = color;
        ctx.fillRect(0, 0, 1, 1);
        return [...ctx.getImageData(0, 0, 1, 1).data]
          .slice(0, 3)
          .map((c) => c / 255)
          .map((c) => (c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4))
          .reduce((sum, c, i) => sum + c * [0.2126, 0.7152, 0.0722][i]!, 0);
      };
      const paper = luminance(getComputedStyle(document.body).backgroundColor);
      return [
        ...document.querySelectorAll(
          ":is(#exchange, #relationships) svg :is(text, tspan)",
        ),
      ]
        .filter((e) => !e.children.length && e.textContent!.trim())
        .map((e) => {
          const text = luminance(getComputedStyle(e).fill);
          return {
            text: e.textContent!,
            contrast:
              (Math.max(paper, text) + 0.05) / (Math.min(paper, text) + 0.05),
          };
        });
    });
    expect(paint.map((p) => p.text)).toEqual(
      expect.arrayContaining(["User", "Server", "[Retry]", "Checks order", "runs"]),
    );
    expect(
      paint.filter((p) => p.contrast < 4.5),
      colorScheme,
    ).toEqual([]);
    // The change of scheme repaints the drawing rather than replacing it.
    expect(
      await svg.evaluate((e) => e === document.querySelector("#exchange svg")),
    ).toBe(true);
  }
});

// The pane's header and footer each own their words, and its opaque children's rendered
// data, unchanged between them, is on neither change's card.
test("a pane compares its words without its opaque children's rendered data", async ({
  page,
  serve,
}) => {
  const source = leafPage(
    "Patch reading",
    `<lf-pane id="files" label="Files"><header>Changed files</header>
<lf-file-tree id="tree" for="patch"></lf-file-tree></lf-pane>
<lf-pane id="code" label="Code"><header>Patch</header>
<div><svg id="drawing" viewBox="0 0 240 40"><text x="0" y="24">UNCHANGED DRAWING</text></svg>
<lf-diff id="patch" view="file"><pre>
diff --git a/config.txt b/config.txt
--- a/config.txt
+++ b/config.txt
@@ -1 +1 @@
-old
+new
</pre></lf-diff></div><footer>Tests not run</footer></lf-pane>`,
  );
  const served = await serve(source, { packages: ["diff", "file-tree"] });
  await openPage(page, served.baseUrl);
  await reviseSource(
    served,
    source
      .replace(">Patch</header>", ">xxx  </header>")
      .replace(">Tests not run</footer>", ">  yyy</footer>"),
  );
  await waitForRevision(page, 2);
  await compareWith(page, 1);
  await expect(page.locator("[data-lf-ins-block]")).toHaveText([/xxx/, /yyy/]);
  const card = page.locator("#lf-change-card");
  const changes = page.locator('.lf-margin-marker[data-lf-kinds~="change"]');
  await expect(changes).toHaveCount(2);
  for (const [at, was, now] of [
    [0, "Patch", "xxx"],
    [1, "Tests not run", "yyy"],
  ] as const) {
    await changes.nth(at).click();
    await expect(card.locator("del")).toHaveText(was);
    await expect(card.locator("ins")).toHaveText(now);
    await expect(card).not.toContainText("diff --git");
    await expect(card).not.toContainText("UNCHANGED DRAWING");
    await page.keyboard.press("Escape");
    await expect(card).toHaveCount(0);
  }
  await expect(page.locator("#code > header")).toHaveText("xxx");
});

const SCROLLER =
  '<div id="unfolded" class="lf-scroll"><div class="row">A row wider than the box that scrolls it.</div></div>';

// Reach leaves content the browser skips unasked, since asking about any box in it
// forces the browser to style the whole of it, and sweeps it once it is drawn.
for (const [where, holder, shows] of [
  [
    "a closed disclosure",
    `<details id="folded"><summary>Folded</summary>${SCROLLER}</details>`,
    "#folded > summary",
  ],
  [
    "a tab not chosen",
    `<lf-tabs id="views"><lf-tab id="tab-first" label="First"><p>The tab shown first.</p></lf-tab>
<lf-tab id="tab-wide" label="Wide">${SCROLLER}</lf-tab></lf-tabs>`,
    'role=tab[name="Wide"]',
  ],
] as const) {
  test(`a scroller in ${where} is reached once it is shown`, async ({
    page,
    serve,
  }) => {
    const served = await serve(
      leafPage("Hidden scroller", `<h1 id="t">Hidden scroller</h1>${holder}`, {
        head: "<style>#unfolded { width: 240px; overflow-x: auto; } .row { width: 700px; }</style>",
      }),
    );
    await openPage(page, served.url);
    const box = page.locator("#unfolded");
    await expect(box).not.toHaveAttribute("data-lf-scroll-direction");
    expect(await box.evaluate((box) => box.tabIndex)).toBe(-1);
    await page.locator(shows).click();
    await expect(box).toHaveAttribute("data-lf-scroll-direction", "ltr");
    expect(await box.evaluate((box) => box.scrollWidth > box.clientWidth)).toBe(true);
    await box.focus();
    await expect(box).toBeFocused();
  });
}

test("a project's own widget loads with the helper module and style it ships", async ({
  isolatedSession,
  page,
  serve,
}) => {
  const pkg = path.join(isolatedSession.dir, "project-package");
  addTestWidgetPackage(pkg, "lf-callout", { moduleFixture: "helper-label-callout.js" });
  fs.copyFileSync(
    path.join(REPO_ROOT, "tests", "fixtures", "widgets", "helper-label.js"),
    path.join(pkg, "widgets", "helper-label.js"),
  );
  fs.writeFileSync(
    path.join(pkg, "defaults.css"),
    "lf-callout { display: block; border: 1px solid var(--lf-rule); --lf-block-frame: 1; }\n",
  );
  const served = await serve(
    leafPage(
      "custom widget",
      `<h1 id="title">Project vocabulary</h1>
<lf-callout id="custom-note"><strong>Heads up</strong> This widget came from the project layer.</lf-callout>`,
    ),
    { packages: [pkg] },
  );
  await openPage(page, served.url);
  const widget = page.locator("#custom-note");
  await expect(widget).toHaveAttribute("data-helper", "project-owned helper");
  await expect(widget).toHaveCSS("display", "block");
  await expect(widget).toHaveCSS("border-top-width", "1px");
});

// An idiom is declared as a selector, which only a browser can answer. The sources are
// parsed rather than loaded, so an idiom stands because an example writes it rather than
// because a widget's rendering happens to match.
test("every idiom in the catalog stands in an authored example", async ({ page }) => {
  const { idioms, sources } = JSON.parse(
    execFileSync(
      VENV_PYTHON,
      [
        "-c",
        `
import json
from leaf.base import schema
from leaf.source.package import read_package
from leaf.source.registry.contract import is_element_name
from leaf.source.registry.validation import incoming_registry
from leaf_dev.example_data import ROOT, authored_sources
roots = (schema.ASSETS, schema.DEFAULT_PACKAGE, ROOT / "tests/fixtures/packages/work")
registry = incoming_registry([read_package(root) for root in roots])
print(json.dumps({
    "idioms": [k for k in registry if not k.startswith("$") and not is_element_name(k)],
    "sources": [path.read_text() for path in authored_sources()],
}))
`,
      ],
      { cwd: REPO_ROOT, encoding: "utf8", maxBuffer: 64 * 1024 * 1024 },
    ),
  ) as { idioms: string[]; sources: string[] };
  expect(idioms).not.toHaveLength(0);
  // An idiom that is no selector fails the evaluation, naming itself.
  const missing = await page.evaluate(
    ({ idioms, sources }) => {
      const parser = new DOMParser();
      const pages = sources.map((html) => parser.parseFromString(html, "text/html"));
      return idioms.filter((idiom) => !pages.some((doc) => doc.querySelector(idiom)));
    },
    { idioms, sources },
  );
  expect(missing, "no example holds these; see examples/AGENTS.md").toEqual([]);
});
