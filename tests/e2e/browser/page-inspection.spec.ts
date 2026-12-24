/** A reader can inspect and copy a page without changing the page being inspected.
 *
 *  Migrated from `tests/browser/test_page_inspection.py`. */
import type { Route } from "playwright/test";
import { expect, test } from "../harness/fixtures.ts";
import { leafPage } from "../harness/serve.ts";
import {
  allowClipboard,
  copiedText,
  openPage,
  panelControl,
  panelMenu,
  panelView,
  refuse,
  waitForRevision,
} from "../harness/waits.ts";
import { consumeBrowserErrors, httpErrorConsole } from "../harness/watches.ts";

interface DiagnosticsReport {
  readonly basis: { readonly revision: number };
  readonly css: { readonly page: { readonly declarations: number } };
  readonly current_view: {
    readonly revision: number;
    readonly observed_at: string;
    readonly unavailable?: unknown;
    readonly identity: {
      readonly url: string;
      readonly delivery: { readonly runtime: string };
      readonly layer: { readonly identity: string };
      readonly browser: { readonly user_agent: string };
    };
    readonly checks: {
      readonly reading: {
        readonly checks: { readonly horizontal_overflow_px: number };
      };
    } | null;
  };
}

interface FocusTraceWindow extends Window {
  __lfFocusEvents?: string[];
}

test("page diagnostics reads and copies the opening view", async ({ page, serve }) => {
  const source = leafPage(
    "Inspection",
    '<h1 id="heading">Inspect this page</h1>' +
      '<details id="evidence"><summary>Evidence</summary><p>Kept closed</p></details>' +
      '<p id="last">The page stays in place.</p>',
    { head: "<style>#last { color: var(--lf-muted); }</style>" },
  );
  const served = await serve(source, { packages: [] });
  await openPage(page, served.url);
  await allowClipboard(page.context());

  const requests: string[] = [];
  page.on("request", (request) => {
    requests.push(request.url());
  });
  const readMainState = () =>
    page.locator("main").evaluate((el) => ({
      html: el.innerHTML,
      top: el.getBoundingClientRect().top,
      scroll: window.scrollY,
    }));
  const before = await readMainState();
  const initialInspectResources = await page.evaluate(
    () =>
      performance
        .getEntriesByType("resource")
        .filter((entry) => entry.name.includes("api/inspect")).length,
  );
  expect(initialInspectResources).toBe(0);

  await (await panelControl(page, "inspection")).click();
  const dialog = page.getByRole("dialog", { name: "About this page", exact: true });
  await expect(dialog).toBeVisible();
  await expect(dialog).toContainText("Source captured for r1");
  await expect(page.locator("#evidence")).not.toHaveAttribute("open", "");
  await expect(
    dialog.getByRole("button", { name: "Close About this page", exact: true }),
  ).toBeFocused();
  expect(requests.filter((url) => url.includes("api/inspect"))).toHaveLength(1);

  const diagnostics = dialog.getByRole("button", {
    name: "Copy diagnostics",
    exact: true,
  });
  const report = JSON.parse(await copiedText(diagnostics)) as DiagnosticsReport;
  expect(report.basis.revision).toBe(1);
  expect(report.css.page.declarations).toBe(1);
  expect(report.current_view.revision).toBe(1);
  expect(report.current_view.observed_at).toBeTruthy();
  const identity = report.current_view.identity;
  expect(identity.delivery.runtime).toBeTruthy();
  expect(identity.layer.identity).toBeTruthy();
  expect(identity.url).not.toContain("t=");
  expect(identity.browser.user_agent).toBe(
    await page.evaluate(() => navigator.userAgent),
  );
  expect(
    report.current_view.checks,
    String(report.current_view.unavailable ?? ""),
  ).not.toBeNull();
  expect(report.current_view.checks?.reading.checks.horizontal_overflow_px).toBe(0);

  await page.keyboard.press("Escape");
  await expect(dialog).not.toBeVisible();
  await expect(page.locator(".lf-fp-leaf")).toBeFocused();
  expect(await readMainState()).toEqual(before);

  await (await panelControl(page, "inspection")).click();
  await expect(dialog).toContainText("Source captured for r1");
  await expect(
    dialog.getByRole("button", { name: "Copy diagnostics", exact: true }),
  ).toBeVisible();
  expect(requests.filter((url) => url.includes("api/inspect"))).toHaveLength(2);

  await test.step("Leaf version", async () => {
    const version = dialog.getByLabel("Leaf version", { exact: true });
    const dirty = version.locator("dt", { hasText: "Dirty" }).locator("+ dd");
    if ((await dirty.count()) > 0) {
      expect(["Yes", "No"]).toContain(await dirty.textContent());
    }
    const servedRuntime = version
      .locator("dt", { hasText: "Runtime" })
      .locator("+ dd .lf-inspection-fact-value");
    await expect(servedRuntime).toHaveText(identity.delivery.runtime);
    await servedRuntime.hover();
    const copyRuntime = version.getByRole("button", {
      name: "Copy Runtime",
      exact: true,
    });
    expect(await copiedText(copyRuntime)).toBe(identity.delivery.runtime);
  });

  await test.step("page version", async () => {
    const copied = await copiedText(
      dialog.getByRole("button", { name: "Copy Page version", exact: true }),
    );
    expect(copied.startsWith("Page version")).toBe(true);
    expect(copied).toContain("revision: r1");
  });

  await test.step("rendering environment", async () => {
    const pre = dialog.locator('[aria-label="rendering environment"]');
    await expect(pre.locator("code.language-json")).not.toHaveAttribute(
      "data-lf-syntax",
      "json",
    );
    await dialog.getByText("Rendering environment", { exact: true }).click();
    await expect(pre.locator("code.language-json")).toHaveAttribute(
      "data-lf-syntax",
      "json",
    );
    const copyEnv = dialog.getByRole("button", {
      name: "Copy rendering environment",
      exact: true,
    });
    const preBox = await pre.boundingBox();
    const copyBox = await copyEnv.boundingBox();
    expect(preBox).not.toBeNull();
    expect(copyBox).not.toBeNull();
    if (preBox && copyBox) {
      expect(copyBox.x).toBeGreaterThanOrEqual(preBox.x);
      expect(copyBox.y).toBeGreaterThanOrEqual(preBox.y);
      expect(copyBox.x + copyBox.width).toBeLessThanOrEqual(preBox.x + preBox.width);
    }
    const copiedEnv = JSON.parse(await copiedText(copyEnv)) as {
      delivery: { runtime: string };
    };
    expect(copiedEnv.delivery.runtime).toBeTruthy();
  });

  await page.keyboard.press("Escape");
  await expect(dialog).not.toBeVisible();
});

test("page diagnostics retry keeps a way out while pending", async ({ page, serve }) => {
  const served = await serve(leafPage("Inspection", "<h1>Inspect</h1>"), {
    packages: [],
  });
  await openPage(page, served.url);

  const retryRoute = Promise.withResolvers<Route>();
  let attempts = 0;
  await page.route("**/api/inspect?*", (route) => {
    attempts += 1;
    if (attempts === 1) {
      return route.fulfill({
        status: 503,
        contentType: "application/json",
        body: '{"error":"Inspection paused"}',
      });
    }
    retryRoute.resolve(route);
    return undefined;
  });

  await (await panelControl(page, "inspection")).click();
  const dialog = page.getByRole("dialog", { name: "About this page", exact: true });
  await expect(dialog).toContainText("Inspection paused");
  await consumeBrowserErrors(page, httpErrorConsole(503));

  await dialog.getByRole("button", { name: "Retry source inspection" }).click();
  const pendingRetry = await retryRoute.promise;
  try {
    await expect(
      dialog.getByRole("button", { name: "Close About this page", exact: true }),
    ).toBeFocused();
    await expect(dialog).toContainText("Reading source…");
    await page.keyboard.press("Escape");
    await expect(dialog).not.toBeVisible();
    await expect(page.locator(".lf-fp-leaf")).toBeFocused();
  } finally {
    await refuse(pendingRetry);
  }
});

test("diagnostics does not navigate a new revision", async ({ page, serve }) => {
  const source = leafPage(
    "Revision",
    "<h1>Before</h1>" +
      '<div id="arrangement" style="display:grid;grid-template-columns:1fr 1fr">' +
      "<p>First</p><p>Second</p></div>",
  );
  const served = await serve(source, { packages: [] });
  await openPage(page, served.baseUrl);

  await (await panelControl(page, "inspection")).click();
  const dialog = page.getByRole("dialog", { name: "About this page", exact: true });
  const show = dialog
    .getByRole("listitem")
    .filter({ hasText: "<div id=arrangement>:" })
    .getByRole("button", { name: "Show on page", exact: true });
  await expect(show).toHaveCount(1);

  await served.publish(2, source.replace("Before", "After"), "Revised heading");
  await waitForRevision(page, 2);

  await page.evaluate(() => {
    const win = window as FocusTraceWindow;
    win.__lfFocusEvents = [];
    document.querySelector(".lf-inspection-dialog")?.addEventListener(
      "click",
      () => {
        const push = (event: Event) => {
          win.__lfFocusEvents?.push(event.type);
        };
        document.addEventListener("focusin", push);
        document.addEventListener("focusout", push);
      },
      { capture: true, once: true },
    );
  });

  await show.click();
  await expect(dialog).toBeVisible();
  await expect(dialog).toContainText("This location changed");
  await expect(show).toBeFocused();
  expect(await page.evaluate(() => (window as FocusTraceWindow).__lfFocusEvents)).toEqual(
    [],
  );
  await page.keyboard.press("Escape");
});

test("page diagnostics focuses close and handles scripted close", async ({
  page,
  serve,
}) => {
  const served = await serve(leafPage("About modal", "<p>Body words.</p>"), {
    packages: [],
  });
  let attempts = 0;

  await openPage(page, served.url);
  await page.route("**/api/inspect?*", (route) => {
    attempts += 1;
    if (attempts === 1) {
      return route.fulfill({ status: 503, body: "temporary failure" });
    }
    return route.continue();
  });

  await (await panelControl(page, "inspection")).click();
  const dialog = page.getByRole("dialog", { name: "About this page", exact: true });
  const closeButton = dialog.getByRole("button", {
    name: "Close About this page",
    exact: true,
  });
  await expect(dialog).toBeVisible();
  await expect(
    dialog.getByRole("button", { name: "Retry source inspection" }),
  ).toBeVisible();
  await consumeBrowserErrors(page, httpErrorConsole(503));
  await expect(closeButton).toBeFocused();

  await closeButton.click();
  await expect(dialog).toHaveCount(0);

  await (await panelControl(page, "inspection")).click();
  await expect(dialog).toBeVisible();
  await expect(dialog.getByText("Source captured for", { exact: false })).toBeVisible();
  await page.evaluate(() => {
    document.querySelector<HTMLDialogElement>(".lf-inspection-dialog")?.close();
  });
  await expect(dialog).toHaveCount(0);
});

test("page diagnostics chunk load failure surfaces error and retries", async ({
  page,
  serve,
}) => {
  const served = await serve(leafPage("About chunk fallback", "<p>Body words.</p>"), {
    packages: [],
  });
  let chunkRequests = 0;

  await openPage(page, served.url);
  await page.route("**/runtime/panel/page-inspection.js", (route) => {
    chunkRequests += 1;
    if (chunkRequests === 1) {
      return refuse(route);
    }
    return route.continue();
  });

  await (await panelControl(page, "inspection")).click();
  await expect(page.locator(".lf-inspection-dialog")).toHaveCount(0);
  const errorsRow = (await panelMenu(page)).locator('[data-lf-row="errors"]');
  await expect(errorsRow.locator(".lf-fp-error-dot")).toBeVisible();
  await errorsRow.click();
  await expect(
    page.locator(panelView("errors")).locator(".lf-fp-error").first(),
  ).toContainText("About this page could not open");
  await page.keyboard.press("Escape");

  await (await panelControl(page, "inspection")).click();
  const dialog = page.getByRole("dialog", { name: "About this page", exact: true });
  await expect(dialog).toBeVisible();
  await dialog
    .getByRole("button", { name: "Close About this page", exact: true })
    .click();
  await expect(dialog).toHaveCount(0);
});
