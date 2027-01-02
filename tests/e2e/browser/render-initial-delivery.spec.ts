/** Authored reading and native interaction precede progressive widget rendering. */
import path from "node:path";
import { pathToFileURL } from "node:url";
import type * as RenderInitialDelivery from "../../in_page/render_initial_delivery.ts";
import type * as VersionPicker from "../../in_page/version_picker.ts";
import { expect, test } from "../harness/fixtures.ts";
import { inPage } from "../harness/in-page.ts";
import { addTestWidgetPackage, leafPage, runLeaf } from "../harness/serve.ts";
import {
  holdRoutes,
  openPage,
  resized,
  told,
  waitUntilReady,
} from "../harness/waits.ts";
import { consumeBrowserErrors } from "../harness/watches.ts";

const renderInitialDelivery = inPage<typeof RenderInitialDelivery>(
  "tests/in_page/render_initial_delivery.js",
);
const versionPicker = inPage<typeof VersionPicker>("tests/in_page/version_picker.js");

interface ProbeWindow extends Window {
  captureProbeRuns?: number;
  captureOption?: HTMLElement | null;
}

function initialSource(): string {
  return leafPage(
    "First presentation",
    '<h1>Report</h1><p><a id="early-link" href="#evidence">Read the evidence</a></p>' +
      '<lf-toc id="contents" open></lf-toc>' +
      '<section id="evidence"><h2>Evidence</h2><p id="prose">Read the counts.</p>' +
      '</section><lf-activity id="feed"></lf-activity>' +
      '<p><lf-tally id="left" for="queue" next></lf-tally></p>' +
      '<section id="queue"><lf-group id="decision" label="Ship it?"><h2 id="decision-h">Ship it?</h2>' +
      '<lf-options id="choice"><lf-option id="yes">Ship it</lf-option>' +
      "</lf-options></lf-group></section>",
  );
}

test("reading precedes modules and widgets restore their view", async ({
  page,
  serve,
}) => {
  const served = await serve(initialSource());
  await openPage(page, served.baseUrl);
  // A phone's width keeps the contents an in-flow disclosure; a wide column fixes
  // it as the reading map, which has no toggle (toc.css).
  await resized(page, 390, 844);
  await page.locator("#feed .lf-activity-toggle").click();
  await expect(page.locator("#feed .lf-activity-row")).toHaveCount(1);

  await holdRoutes(page, "**/widgets/lf-*.js", async (held) => {
    await Promise.all([held, page.reload({ waitUntil: "commit" })]);
    await expect(page.locator("main")).toBeVisible();
    await expect(page.locator("#early-link")).toBeVisible();
    await expect(page.locator("#choice")).toHaveAttribute("inert", "");
    await expect(page.locator("#yes")).toBeVisible();
  });
  await waitUntilReady(page);

  await expect(page.locator("main")).toBeVisible();
  await expect(page.locator("#left .lf-tally-count")).toHaveText("1 left to answer");
  await expect(page.locator("#left .lf-tally-next")).toBeEnabled();
  await expect(page.locator("#feed .lf-activity-row")).toBeVisible();
  await expect(page.locator("#feed .lf-activity-toggle")).toHaveAttribute(
    "aria-expanded",
    "true",
  );
  // The reload returns focus to the control the user last pressed.
  await expect(page.locator("#feed .lf-activity-toggle")).toBeFocused();
  const summary = page.locator("#contents summary");
  await summary.press("Enter");
  await expect(page.locator("#contents details")).not.toHaveAttribute("open", "");
  await summary.press("Enter");
  await expect(page.locator('#contents a[href="#evidence"]')).toBeVisible();
  await page.locator("#feed .lf-activity-toggle").click();
  await expect(page.locator("#feed .lf-activity-row")).toBeHidden();
});

test("a browser that blocks scripts shows the page's words, and says what is missing", async ({
  browser,
  serve,
}) => {
  const source = initialSource().replace(
    "</main>",
    '<input aria-label="Name"><div id="box" contenteditable>Draft</div>' +
      "<button>Apply</button></main>",
  );
  const served = await serve(source);
  const page = await browser.newPage({ javaScriptEnabled: false });
  await page.goto(served.url);
  await expect(page.getByRole("note")).toContainText("blocking the page’s scripts");
  await expect(page.getByRole("heading", { name: "Report" })).toBeVisible();
  await expect(page.locator("#prose")).toBeVisible();
  await expect(page.locator("#yes")).toBeVisible();
  // Nothing here could keep what a control took.
  await expect(page.getByLabel("Name")).toBeDisabled();
  await expect(page.getByRole("button", { name: "Apply" })).toBeDisabled();
  const box = (await page.locator("#box").boundingBox())!;
  await page.mouse.click(box.x + 5, box.y + 5);
  await page.keyboard.type("more");
  await expect(page.locator("#box")).toHaveText("Draft");
  await page.close();
});

test("a page whose every script a policy blocks says why it is blank", async ({
  page,
  serve,
}) => {
  const served = await serve(initialSource());
  const { pathname } = new URL(served.url);
  let policy = "script-src 'none'";
  await page.route(
    (url) => url.pathname === pathname,
    async (route) => {
      const response = await route.fetch();
      const headers = { ...response.headers(), "content-security-policy": policy };
      await route.fulfill({ response, headers });
    },
  );
  const said = () =>
    page.evaluate(() => {
      const line = getComputedStyle(document.documentElement, "::before");
      return line.visibility === "visible" ? line.content : "none";
    });
  await page.goto(served.url);
  await expect.poll(said).toContain("its scripts didn’t run");
  await consumeBrowserErrors(page, (problem) =>
    /content.security.policy/i.test(String(problem.values["text"] ?? "")),
  );
  policy = "";
  await page.goto(served.url);
  await expect(page.getByRole("heading", { name: "Report" })).toBeVisible();
  expect(await said()).toBe("none");
});

test("a registry that never arrives releases every authored tab", async ({
  page,
  serve,
}) => {
  const source = initialSource().replace(
    "</main>",
    '<lf-tabs id="fallback-views">' +
      '<lf-tab id="first-panel" label="First"><p>First authored panel.</p></lf-tab>' +
      '<lf-tab id="second-panel" label="Second"><p>Second authored panel.</p></lf-tab>' +
      "</lf-tabs></main>",
  );
  const served = await serve(source);
  await page.route("**/registry.json", (route) => route.abort());
  // `_leaf-recovered` stops startup recovery from reloading itself against this server.
  const recoveryUrl = `${served.url}${served.url.includes("?") ? "&" : "?"}_leaf-recovered`;
  await page.goto(recoveryUrl, { waitUntil: "load" });

  await expect(
    page.getByText("Leaf couldn’t start. Reload to try again."),
  ).toBeVisible();
  await expect(page.locator("#prose")).toBeVisible();
  await expect(page.locator("#first-panel")).toBeVisible();
  await expect(page.locator("#second-panel")).toBeVisible();
  const label = await page.evaluate(() => {
    const panel = document.getElementById("second-panel");
    if (!panel) throw new Error("missing #second-panel");
    return getComputedStyle(panel, "::before").content;
  });
  expect(label).toBe('"Second"');
  await expect(page.locator("body")).not.toHaveAttribute("data-lf-presented", "1");

  await page.keyboard.press("Tab");
  await expect(page.getByRole("button", { name: "Reload" })).toBeFocused();
  await page.keyboard.press("Tab");
  await expect(page.locator("#early-link")).toBeFocused();
  await consumeBrowserErrors(
    page,
    "registry.json",
    "net::ERR_FAILED",
    "Failed to fetch",
    "NetworkError when attempting to fetch resource",
  );
});

test("page scripts run once after the root draws while the registry loads", async ({
  page,
  serve,
}) => {
  const script = `<script>
    window.captureProbeRuns = (window.captureProbeRuns || 0) + 1;
    window.captureOption = document.getElementById('yes');
  </script>`;
  const source = initialSource().replace("</body>", `${script}</body>`);
  const served = await serve(source);

  await holdRoutes(page, "**/registry.json", async (held) => {
    // Once the runtime's modules have run, whose listener reports the fault.
    await Promise.all([
      held,
      page.goto(served.baseUrl, { waitUntil: "domcontentloaded" }),
    ]);
    await page.evaluate(() => {
      window.dispatchEvent(
        new ErrorEvent("error", {
          message: "Nonfatal authored capture probe",
          error: new Error("Nonfatal authored capture probe"),
        }),
      );
    });
    await expect(page.locator("html")).toHaveAttribute(
      "data-lf-startup-error",
      /Nonfatal authored capture probe/,
    );
    await expect(page.locator("html")).toHaveAttribute("data-lf-interactive", "");
    await expect(page.locator("main")).toBeVisible();
    expect(
      await page.evaluate(() => (window as ProbeWindow).captureProbeRuns),
    ).toBeUndefined();
  });

  await expect(page.locator("body")).toHaveAttribute("data-lf-upgraded", "1");
  await expect
    .poll(() => page.evaluate(() => (window as ProbeWindow).captureProbeRuns))
    .toBe(1);
  await expect(page.locator("main")).toBeVisible();
  expect(await renderInitialDelivery.call("chosen", page, "choice")).toEqual([]);

  await served.publish(
    2,
    source.replace("Read the counts.", "Read the revised counts."),
    "Revise surrounding prose",
  );
  await expect(page.locator("#prose")).toHaveText("Read the revised counts.");
  const retained = await page.evaluate(() => {
    const win = window as ProbeWindow;
    return (
      win.captureProbeRuns === 1 && win.captureOption === document.getElementById("yes")
    );
  });
  expect(retained).toBe(true);
  await consumeBrowserErrors(page, "Nonfatal authored capture probe");
});

test("native input survives progressive render, revision, and export", async ({
  browser,
  isolatedSession,
  page,
  serve,
}) => {
  const pkgDir = path.join(isolatedSession.dir, "progressive-pkg");
  addTestWidgetPackage(pkgDir, "lf-progressive-proof", {
    moduleFixture: "progressive-proof.js",
    declaration: {
      description: "A progressive widget retaining native authored children.",
      attributes: {
        properties: { label: { type: "string" } },
        required: ["id"],
      },
      content: "markup",
      shadow: true,
    },
  });

  const source = leafPage(
    "Progressive rendering",
    "<h1>Readable first</h1><p><label>Unnamed <textarea></textarea></label></p>" +
      "<details class='unnamed'><summary>Unnamed notes</summary><p>Opened early</p></details>" +
      '<lf-progressive-proof id="proof" label="first">' +
      '<p id="prose">Authored evidence.</p>' +
      '<details id="early-details"><summary>Early options</summary><p>Native reading</p></details>' +
      '<label>Early draft <input id="early-draft" value="authored"></label>' +
      '<label><input id="early-tick" type="checkbox"> Early choice</label>' +
      '<pre id="leading-code">\n\nAuthored code</pre>' +
      '<label>Authored area <textarea id="authored-area">\n\nAuthored area</textarea></label>' +
      '<details id="authored-default"><summary>Authored default</summary><p>Default reading</p></details>' +
      "</lf-progressive-proof>",
  );

  const served = await serve(source, { packages: [pkgDir] });
  await page.goto(served.baseUrl, { waitUntil: "commit" });
  await waitUntilReady(page);

  await expect(page.locator("#proof .proof-control")).toHaveText("first");
  await page.locator("#early-details summary").click();
  await page.locator("#early-tick").check();
  await page.locator("textarea:not([id])").fill("Unnamed words");
  await page.locator("details.unnamed summary").click();
  await page.locator("#early-draft").fill("Typed before upgrade");
  await page.locator("#early-draft").evaluate((el: HTMLInputElement) => {
    el.setSelectionRange(2, 7);
  });

  await expect(page.locator("#early-details")).toHaveAttribute("open", "");
  expect(
    await page.locator("#early-draft").evaluate((el: HTMLInputElement) => ({
      value: el.value,
      start: el.selectionStart,
      end: el.selectionEnd,
      focused: document.activeElement === el,
    })),
  ).toEqual({ value: "Typed before upgrade", start: 2, end: 7, focused: true });
  await expect(page.locator("#early-tick")).toBeChecked();
  await expect(page.locator("textarea:not([id])")).toHaveValue("Unnamed words");
  await expect(page.locator("details.unnamed")).toHaveAttribute("open", "");
  expect(await page.locator("#leading-code").textContent()).toBe("\nAuthored code");
  await expect(page.locator("#authored-area")).toHaveValue("\nAuthored area");

  // First revision replaces the owner: authored defaults update while user edits survive.
  const revised = source
    .replace('label="first"', 'label="revised"')
    .replace('<details id="authored-default">', '<details id="authored-default" open>')
    .replace("\n\nAuthored area", "\n\nRevised area");
  await served.publish(2, revised, "Revise widget inputs and defaults");
  await told(page);
  await versionPicker.call("openLatest", page);
  await expect(page.locator("#proof .proof-control")).toHaveText("revised");
  await expect(page.locator("#early-details")).toHaveAttribute("open", "");
  await expect(page.locator("#authored-default")).toHaveAttribute("open", "");
  await expect(page.locator("#early-draft")).toHaveValue("Typed before upgrade");
  await expect(page.locator("#early-tick")).toBeChecked();
  expect(await page.locator("#leading-code").textContent()).toBe("\nAuthored code");
  await expect(page.locator("#authored-area")).toHaveValue("\nRevised area");

  await page.locator("#early-draft").click();
  await page.locator("#early-draft").evaluate((el: HTMLInputElement) => {
    el.setSelectionRange(2, 7);
  });

  // Second revision rewrites slotted evidence: the widget redraws while typed input and caret survive.
  const revisedEvidence = revised.replace("Authored evidence.", "Revised evidence.");
  await served.publish(3, revisedEvidence, "Revise the slotted evidence");
  await told(page);
  await versionPicker.call("openLatest", page);
  await expect(page.locator("#prose")).toHaveText("Revised evidence.");
  await expect(page.locator("#proof .proof-control")).toHaveText("revised");
  expect(
    await page.locator("#early-draft").evaluate((el: HTMLInputElement) => ({
      value: el.value,
      start: el.selectionStart,
      end: el.selectionEnd,
    })),
  ).toEqual({ value: "Typed before upgrade", start: 2, end: 7 });

  // Export uses the ordinary render path without carrying this tab's transient edits.
  const exportPath = path.join(isolatedSession.dir, "proof.html");
  await runLeaf(
    ["page", "export", served.pageDir, "--out", exportPath, "--runtime"],
    isolatedSession.env,
  );
  const offline = await browser.newPage();
  await offline.goto(pathToFileURL(exportPath).href);
  await waitUntilReady(offline);
  await expect(offline.locator("#proof .proof-control")).toHaveText("revised");
  await expect(offline.locator("#prose")).toHaveText("Revised evidence.");
  await expect(offline.locator("#early-draft")).toHaveValue("authored");
  await expect(offline.locator("#early-tick")).not.toBeChecked();
});
