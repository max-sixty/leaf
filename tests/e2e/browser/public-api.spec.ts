/** Public package API boundaries, output attribution, pending-task presentation, and
 *  shadow-tree tab reveal across the real browser loader. */
import fs from "node:fs";
import path from "node:path";
import type * as Landing from "../../in_page/landing.ts";
import type * as PublicApi from "../../in_page/public_api.ts";
import type * as WidgetPreparation from "../../in_page/widget_preparation.ts";
import { expect, test } from "../harness/fixtures.ts";
import { inPage } from "../harness/in-page.ts";
import { addTestWidgetPackage, execLeaf, leafPage } from "../harness/serve.ts";
import { REPO_ROOT } from "../harness/session.ts";
import { openPage, rendered, waitUntilReady } from "../harness/waits.ts";

const landing = inPage<typeof Landing>("tests/in_page/landing.js");
const publicApi = inPage<typeof PublicApi>("tests/in_page/public_api.js");
const widgetPreparation = inPage<typeof WidgetPreparation>(
  "tests/in_page/widget_preparation.js",
);

const OUTPUT_PROOF_MODULE = fs.readFileSync(
  path.join(REPO_ROOT, "tests", "fixtures", "widgets", "output-proof.js"),
  "utf8",
);

interface DetachedHeaderWindow extends Window {
  detachedHeader?: Element | null;
  releaseDrawing?: () => void;
}

test("a package reads the public API and nothing behind it", async ({
  page,
  serve,
}) => {
  const served = await serve(leafPage("Public API", "<p>A package page.</p>"));
  await openPage(page, served.url);

  await test.step("import boundary", async () => {
    const problem = await page.evaluate(async () => {
      const module = new Blob(
        [
          `import { setRuntimeRootStyle } from ${JSON.stringify(new URL("/runtime/widget-api.js", location.href).href)};`,
        ],
        { type: "text/javascript" },
      );
      const url = URL.createObjectURL(module);
      try {
        await import(url);
        return null;
      } catch (error) {
        const err = error as Error;
        return { name: err.name, message: err.message };
      } finally {
        URL.revokeObjectURL(url);
      }
    });
    expect(problem?.name).toBe("SyntaxError");
    expect(problem?.message).toContain("setRuntimeRootStyle");
  });

  await test.step("formatted words", async () => {
    const readings = await publicApi.call("formattedLines", page, {
      divs: "<div>Step one</div><div>Step two</div>",
      indented: "<div>Step one</div>\n  <div>Step two</div>",
      pre: "<p>Apply:</p><pre>a: 1\n  b: 2</pre>",
      preWrap: '<div style="white-space:pre-wrap">a: 1\n  b: 2</div>',
      preLine: '<div style="white-space:pre-line">a:  1  \n  b: 2</div>',
      table:
        "<table><tr><td>a</td><td>b</td></tr><tr><td>c</td><td>d</td></tr></table>",
      list: "<ul><li>Outer<ul><li>Inner</li></ul></li><li>Next</li></ul>",
      inline: '<div>Use <span data-lf-gen="1" data-lf-said>cpu</span>.</div>',
      br: "Line one<br>Line two",
      inlineDiv:
        '<div style="display:inline">Alpha</div><div style="display:inline">beta</div>',
      blockSpan:
        '<span style="display:block">Alpha</span><span style="display:block">beta</span>',
      ruby: "<p>Use <ruby>漢<rt>kan</rt></ruby> here.</p>",
      chrome: '<p>Apply <b>these settings</b><span class="lf-ui">1 comment</span>.</p>',
    });
    expect(
      Object.fromEntries(
        Object.entries(readings).map(([name, value]) => [name, value.lines]),
      ),
    ).toEqual(
      Object.fromEntries(
        Object.entries(readings).map(([name, value]) => [name, value.shown]),
      ),
    );
  });

  await test.step("landing room", async () => {
    const initial = (await landing.call("band", page)).top;
    await page.evaluate(() => {
      const make = (id: string, height: number) => {
        const header = document.createElement("div");
        header.id = id;
        header.style.cssText = `position:fixed; height:${height}px`;
        header.toggleAttribute("data-lf-root-header", true);
        document.querySelector("main")?.append(header);
      };
      make("package-header-one", 19);
      make("package-header-two", 31);
    });

    const added = async () => {
      await rendered(page);
      return (await landing.call("band", page)).top - initial;
    };

    expect(await added()).toBeCloseTo(50, 3);
    await page.locator("#package-header-one").evaluate((el: HTMLElement) => {
      el.style.height = "43px";
    });
    expect(await added()).toBeCloseTo(74, 3);
    await page.locator("#package-header-two").evaluate((el) => {
      (window as DetachedHeaderWindow).detachedHeader = el;
      el.remove();
    });
    expect(await added()).toBeCloseTo(43, 3);
    await page.evaluate(() => {
      const detached = (window as DetachedHeaderWindow).detachedHeader;
      if (detached) document.querySelector("main")?.append(detached);
    });
    expect(await added()).toBeCloseTo(74, 3);
    await page.locator("#package-header-one").evaluate((el) => {
      el.removeAttribute("data-lf-root-header");
    });
    expect(await added()).toBeCloseTo(31, 3);
    await page.locator("#package-header-two").evaluate((el) => {
      el.removeAttribute("data-lf-root-header");
    });
    expect(await added()).toBeCloseTo(0, 3);
  });
});

test("page check attributes invalid output to the overriding page implementation", async ({
  browserName,
  isolatedSession,
  serve,
}) => {
  test.skip(
    browserName !== "chromium",
    "page check --render launches its own Chromium via LEAF_BROWSER_EXECUTABLE",
  );
  const pkg = path.join(isolatedSession.dir, "output-package");
  addTestWidgetPackage(pkg, "lf-output-proof", {
    moduleFixture: "output-proof.js",
    declaration: {
      attributes: {
        type: "object",
        properties: { output: { type: "string" } },
        required: ["id"],
        additionalProperties: false,
      },
      outputs: { count: { contract: "count" } },
      example: `<lf-output-proof id="proof" output='${JSON.stringify({ count: 2 })}'>Output example.</lf-output-proof>`,
    },
    registryExtra: {
      $data: {
        contracts: {
          count: {
            description: "A measured count.",
            schema: {
              type: "object",
              properties: { count: { type: "integer" } },
              required: ["count"],
              additionalProperties: false,
            },
          },
        },
      },
    },
  });

  const served = await serve(
    leafPage(
      "Page output",
      `<lf-output-proof id="proof" output='${JSON.stringify({ count: "wrong" })}'>Output example.</lf-output-proof>`,
    ),
    {
      packages: [pkg],
      files: { "page/widgets/lf-output-proof.js": OUTPUT_PROOF_MODULE },
    },
  );

  const result = await execLeaf(
    ["page", "check", served.pageDir, "--render"],
    isolatedSession.env,
  );
  expect(result.exitCode).toBe(1);
  const report = JSON.parse(result.stdout) as {
    findings: readonly {
      readonly code?: string;
      readonly severity?: string;
      readonly values?: Readonly<Record<string, unknown>>;
    }[];
  };
  const failures = report.findings.filter((f) => f.code === "invalid-output");
  expect(failures).toHaveLength(1);
  expect(failures[0]!.severity).toBe("error");
  expect(failures[0]!.values?.["owner"]).toBe("page");
  expect(failures[0]!.values?.["module"]).toBe("/page/widgets/lf-output-proof.js");
  expect(String(failures[0]!.values?.["error"] ?? "")).toContain("$.count");
});

test("a widget's pending task holds the page until its drawing is in", async ({
  isolatedSession,
  page,
  serve,
}) => {
  const pkg = path.join(isolatedSession.dir, "pending-package");
  addTestWidgetPackage(pkg, "lf-pending-proof", {
    moduleFixture: "pending-proof.js",
  });

  const served = await serve(
    leafPage("Pending", '<lf-pending-proof id="proof">Drawing.</lf-pending-proof>'),
    { packages: [pkg] },
  );
  await page.goto(served.url);
  const readyToRelease = await page.waitForFunction(
    () => typeof (window as DetachedHeaderWindow).releaseDrawing === "function",
  );
  await readyToRelease.dispose();

  expect(
    await widgetPreparation.call("drawingsPending", page, "proof"),
    "the page must hold the widget's drawing",
  ).toBeGreaterThan(0);

  await page.evaluate(() => {
    (window as DetachedHeaderWindow).releaseDrawing?.();
  });
  await waitUntilReady(page);
  expect(await page.locator("#proof").textContent()).toBe("Drawn.");
  expect(await widgetPreparation.call("drawingsPending", page, "proof")).toBe(0);
});

test("shadow root tabs reveal switches panel and tab", async ({
  isolatedSession,
  page,
  serve,
}) => {
  const pkg = path.join(isolatedSession.dir, "shadow-stage-package");
  addTestWidgetPackage(pkg, "lf-shadow-stage", {
    moduleFixture: "authored-shadow-stage.js",
    declaration: {
      description: "A widget that stages its authored children in a shadow tree.",
      attributes: {
        type: "object",
        properties: {},
        required: ["id"],
        additionalProperties: false,
      },
      content: "markup",
      shadow: true,
      example: '<lf-shadow-stage id="example"><p>Words.</p></lf-shadow-stage>',
    },
  });

  const served = await serve(
    leafPage(
      "Shadow tabs",
      "<h1>Shadow</h1>" +
        '<lf-shadow-stage id="host"><lf-tabs id="inner-tabs">' +
        '<lf-tab id="shadow-a" label="Alpha"><p>Alpha body</p></lf-tab>' +
        '<lf-tab id="shadow-b" label="Beta"><p id="shadow-target">Beta body</p></lf-tab>' +
        "</lf-tabs></lf-shadow-stage>",
    ),
    { packages: ["ui", pkg] },
  );
  await openPage(page, served.url);

  const staged = await page.waitForFunction(() =>
    Boolean(document.querySelector("#host")?.shadowRoot?.querySelector("#shadow-b")),
  );
  await staged.dispose();

  const shadowA = page.locator("#shadow-a");
  const shadowB = page.locator("#shadow-b");
  await expect(shadowA).toBeVisible();
  await expect(shadowB).toHaveAttribute("hidden", "");
  await expect(shadowB).toBeHidden();

  await publicApi.call("reveal", page.locator("#shadow-target"));
  await expect(shadowB).toBeVisible();
  await expect(shadowA).toHaveAttribute("hidden", "");
  await expect(shadowA).toBeHidden();
  await expect(
    page.locator('#inner-tabs [role="tab"]').filter({ hasText: "Beta" }),
  ).toHaveAttribute("aria-selected", "true");
});
