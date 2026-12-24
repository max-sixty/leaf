/** Opaque samples use ordinary native delivery and reconnect after a reload. */
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import type { Frame, Locator, Page } from "playwright/test";
import type * as FrameVisibility from "../../in_page/frame_visibility.ts";
import type * as RenderSampleDelivery from "../../in_page/render_sample_delivery.ts";
import { expect, test } from "../harness/fixtures.ts";
import { inPage } from "../harness/in-page.ts";
import { leafPage } from "../harness/serve.ts";
import { HANDOVER_DEADLINE_MS } from "../harness/session.ts";
import { openPage } from "../harness/waits.ts";
import {
  confirmingResizeNotices,
  consumeBrowserErrors,
} from "../harness/watches.ts";

const frameVisibility = inPage<typeof FrameVisibility>(
  "tests/in_page/frame_visibility.js",
);
const renderSampleDelivery = inPage<typeof RenderSampleDelivery>(
  "tests/in_page/render_sample_delivery.js",
);

const MODULE_LOAD_FAILED =
  /^\[JavaScript Warning: "Loading failed for the module with source “([^”]+)”/;
const CORS_LOAD_FAILED =
  /^\[JavaScript (?:Error: "Cross-Origin Request Blocked: .*? the remote resource at (\S+)\. \(Reason|Warning: "Module source URI is not allowed in this document: “([^”]+)”)/;

interface SampleRecord {
  readonly type?: string;
  readonly template?: string;
  readonly phase?: string;
  readonly sample?: string;
  readonly error?: {
    readonly name?: string;
    readonly message?: string;
    readonly stack?: string;
  };
}

function failedLoad(problem: {
  readonly values: Readonly<Record<string, unknown>>;
}): string | null {
  const text = typeof problem.values["text"] === "string" ? problem.values["text"] : "";
  if (text.startsWith("Failed to load resource:")) {
    return typeof problem.values["url"] === "string" ? problem.values["url"] : null;
  }
  const moduleMatch = MODULE_LOAD_FAILED.exec(text);
  if (moduleMatch?.[1]) return moduleMatch[1];
  const corsMatch = CORS_LOAD_FAILED.exec(text);
  return corsMatch?.[1] ?? corsMatch?.[2] ?? null;
}

async function expectSampleReady(sample: Locator): Promise<void> {
  await expect(sample.frameLocator("iframe").locator("body")).toHaveAttribute(
    "data-lf-presented",
    "1",
  );
  await expect(sample.locator(".lf-sample-status")).toHaveText("");
}

async function contentFrameOf(iframe: Locator): Promise<Frame> {
  const handle = await iframe.elementHandle();
  try {
    const frame = await handle.contentFrame();
    if (!frame) throw new Error("iframe has no contentFrame");
    return frame;
  } finally {
    await handle.dispose();
  }
}

async function sampleRecords(
  page: Page,
  pageDir: string,
  waitPhase: string,
): Promise<SampleRecord[]> {
  const checkpoint = crypto.randomBytes(16).toString("hex");
  await Promise.all([
    page.waitForResponse((response) => {
      if (!response.url().endsWith("/api/interaction") || !response.ok()) return false;
      const body = response.request().postDataJSON() as {
        entries?: Array<{ checkpoint?: string }>;
      } | null;
      return Boolean(body?.entries?.some((entry) => entry.checkpoint === checkpoint));
    }),
    renderSampleDelivery.call("checkpoint", page, checkpoint),
  ]);

  const read = (): SampleRecord[] => {
    const file = path.join(pageDir, "observations.jsonl");
    if (!fs.existsSync(file)) return [];
    return fs
      .readFileSync(file, "utf8")
      .split("\n")
      .filter((line) => line.trim().length > 0)
      .map((line) => JSON.parse(line) as SampleRecord)
      .filter(
        (row) => row.type === "sample" && row.template === "practice-source",
      );
  };

  await expect
    .poll(() => read().some((row) => row.phase === waitPhase))
    .toBe(true);
  return read();
}

test("sample startup exception keeps its name, stack, and document", async ({
  isolatedSession,
  page,
  serve,
}) => {
  const configDir = path.join(isolatedSession.env["XDG_CONFIG_HOME"]!, "leaf");
  fs.mkdirSync(configDir, { recursive: true });
  fs.writeFileSync(path.join(configDir, "config.toml"), "full_trace = true\n", "utf8");

  const served = await serve(
    leafPage(
      "Child startup failure",
      `
<lf-sample id="practice">
  <template id="practice-source" data-sample>
    <h1>Practice</h1>
    <script defer crossorigin="anonymous" src="/page/startup-fault.js"></script>
  </template>
</lf-sample>
<p id="heard"></p>
<script>
  document.addEventListener("lf-sample-failed", ({ target, detail }) => {
    const heard = document.getElementById("heard");
    heard.dataset.sample = detail.sample === target ? target.id : "";
    heard.textContent = detail.failure;
  });
</script>`,
    ),
    {
      pageFiles: {
        "startup-fault.js":
          "function startPractice() { throw new TypeError('Sample startup failed'); } startPractice();",
      },
    },
  );
  await openPage(page, served.url);

  const sample = page.locator("#practice");
  await expect(sample.locator(".lf-sample-failure")).toContainText(
    "Sample startup failed",
  );
  await expect(sample.locator("iframe")).not.toHaveAttribute("src", /.*/);
  // The page's own script hears the failure from the sample's element, as an author's
  // would (skills/leaf/references/live-samples.md).
  const heard = page.locator("#heard");
  await expect(heard).toHaveText("Sample startup failed");
  await expect(heard).toHaveAttribute("data-sample", "practice");

  const records = await sampleRecords(page, served.pageDir, "failed");
  const failure = records.find((row) => row.phase === "failed");
  expect(failure).toBeDefined();
  expect(failure?.error?.name).toBe("TypeError");
  expect(failure?.error?.message).toBe("Sample startup failed");
  expect(failure?.error?.stack).toContain("startPractice");
  expect(failure?.error?.stack).toContain(failure?.sample ?? "");
  expect(records.at(-1)?.sample).toBe(failure?.sample);
  await consumeBrowserErrors(page, "Sample startup failed");
});

test("a sample whose entry module fails to load reports its failure", async ({
  browser,
  serve,
}) => {
  const served = await serve(
    leafPage(
      "Failed sample entry",
      `
<lf-sample id="practice" label="Practice">
  <template id="practice-source" data-sample><h1>Practice page</h1></template>
</lf-sample>`,
    ),
  );
  const context = await browser.newContext({
    viewport: { width: 1200, height: 900 },
  });
  await context.route("**/leaf.js*", (route) => {
    if (route.request().frame().parentFrame() === null) {
      return route.continue();
    }
    return route.abort();
  });
  const page = await context.newPage();
  await confirmingResizeNotices(page, async () => {
    await page.goto(served.url, {
      waitUntil: "load",
      timeout: HANDOVER_DEADLINE_MS,
    });
    await page.locator(".lf-floating-panel").waitFor({
      state: "attached",
      timeout: HANDOVER_DEADLINE_MS,
    });
  });

  const sample = page.locator("#practice");
  await expect(sample.locator(".lf-sample-failure")).toContainText(
    "entry module did not load",
  );
  await expect(sample.locator("iframe")).not.toHaveAttribute("src", /.*/);
  await consumeBrowserErrors(page, (problem) =>
    (failedLoad(problem) ?? "").endsWith("/leaf.js"),
  );
});

test("a sample its server no longer holds comes back at the next touch", async ({
  page,
  serve,
}) => {
  const served = await serve(
    leafPage(
      "Forgotten sample",
      `
<h1>Containing page</h1>
<lf-sample id="practice" label="Practice">
  <template id="practice-source" data-sample>
    <h1 id="practice-h">Practice page</h1>
    <lf-group id="colour-ask"><h2 id="colour-h">Which colour?</h2>
      <lf-options id="colour">
        <lf-option id="red">Red</lf-option>
        <lf-option id="blue">Blue</lf-option>
      </lf-options>
    </lf-group>
  </template>
</lf-sample>
`,
    ),
  );
  await openPage(page, served.url);

  const sample = page.locator("#practice");
  await expectSampleReady(sample);
  const frame = sample.locator("iframe");
  const first = await frame.evaluate((el: HTMLIFrameElement) => el.src);
  const released = await page.request.post(`${first}api/release`, { data: {} });
  try {
    expect(released.ok()).toBe(true);
  } finally {
    await released.dispose();
  }

  const child = page.frameLocator("#practice iframe");
  await child.locator("#practice-h").hover();
  await expect(frame).not.toHaveJSProperty("src", first);
  await expectSampleReady(sample);
  await Promise.all([
    page.waitForResponse(
      (answer) => answer.url().includes("/api/event") && answer.ok(),
    ),
    child.locator("#red").click(),
  ]);
  await consumeBrowserErrors(page, "404");
});

test("a sample promises to keep nothing", async ({ page, serve }) => {
  const served = await serve(
    leafPage(
      "Practice",
      `
<h1>Containing page</h1>
<lf-sample id="practice" label="Practice">
  <template id="practice-source" data-sample>
    <h1 id="practice-h">Practice page</h1>
    <p id="words">Words to comment on.</p>
    <lf-group id="colour-ask"><h2 id="colour-h">Which colour?</h2>
      <lf-options id="colour">
        <lf-option id="red">Red</lf-option>
        <lf-option id="blue">Blue</lf-option>
      </lf-options>
    </lf-group>
  </template>
</lf-sample>
`,
    ),
  );
  await openPage(page, served.url);

  await expectSampleReady(page.locator("#practice"));
  const child = page.frameLocator("#practice iframe");
  await Promise.all([
    page.waitForResponse(
      (answer) => answer.url().includes("/api/event") && answer.ok(),
    ),
    child.locator("#red").click(),
  ]);
  await expect(child.locator(".lf-fp-field leaf-text")).toHaveAttribute(
    "placeholder",
    /^No agent\b(?!;)/,
  );
  await child.locator("#words").dblclick();
  await page.keyboard.press("c");
  await page.keyboard.type("A comment here");
  await Promise.all([
    page.waitForResponse(
      (answer) => answer.url().includes("/api/event") && answer.ok(),
    ),
    page.keyboard.press("ControlOrMeta+Enter"),
  ]);
  await expect(child.getByText("No agent", { exact: true }).first()).toBeVisible();
  await expect(child.getByText(/saved/)).toHaveCount(0);
});

test("full view keeps the sample's room in the page", async ({ page, serve }) => {
  const served = await serve(
    leafPage(
      "Held sample",
      `
<h1>Containing page</h1>
<lf-sample id="practice" label="Practice">
  <template id="practice-source" data-sample><h1>Practice page</h1></template>
</lf-sample>
<p id="after">The paragraph after the sample.</p>
`,
    ),
  );
  await openPage(page, served.url);

  const sample = page.locator("#practice");
  await expectSampleReady(sample);
  const after = page.locator("#after");
  const initialBox = await after.boundingBox();
  if (!initialBox) throw new Error("missing #after bounding box");
  const top = initialBox.y;

  await sample.getByRole("button", { name: "Full view", exact: true }).click();
  await expect(sample.locator("dialog.lf-sample-view")).toHaveJSProperty("open", true);
  await expect
    .poll(() =>
      page.evaluate(() =>
        Boolean(document.querySelector("#practice > .lf-sample-view")?.matches(":modal")),
      ),
    )
    .toBe(true);
  const modalBox = await after.boundingBox();
  if (!modalBox) throw new Error("missing #after bounding box in modal view");
  expect(Math.abs(modalBox.y - top)).toBeLessThanOrEqual(1);

  await sample.getByRole("button", { name: "Return to page", exact: true }).click();
  await expect
    .poll(() =>
      page.evaluate(() =>
        Boolean(document.querySelector("#practice > .lf-sample-view")?.matches(":modal")),
      ),
    )
    .toBe(false);
  await expect(sample.locator("dialog.lf-sample-view")).toHaveJSProperty("open", true);
  const returnedBox = await after.boundingBox();
  if (!returnedBox) throw new Error("missing #after bounding box after return");
  expect(Math.abs(returnedBox.y - top)).toBeLessThanOrEqual(1);
});

test("a page cache round trip keeps the sample connected", async ({
  page,
  serve,
}) => {
  const served = await serve(
    leafPage(
      "Cached sample",
      `
<h1>Containing page</h1>
<div style="height: 150vh"></div>
<lf-sample id="practice" label="Practice">
  <template id="practice-source" data-sample><h1>Practice page</h1></template>
</lf-sample>
`,
    ),
  );
  await openPage(page, served.url);

  const sample = page.locator("#practice");
  await expectSampleReady(sample);
  const child = await contentFrameOf(sample.locator("iframe"));
  await child.evaluate(() => {
    for (const type of ["pagehide", "pageshow"]) {
      window.dispatchEvent(new PageTransitionEvent(type, { persisted: true }));
    }
  });
  await expectSampleReady(sample);
  await sample.scrollIntoViewIfNeeded();
  await frameVisibility.waitFor("visibleIs", child, [true]);
});

test("canceled native departure keeps fault reporting", async ({ page, serve }) => {
  const served = await serve(
    leafPage(
      "Canceled departure",
      '<h1>Still here</h1><button id="activate">Activate</button>' +
        '<button id="fail">Report a fault</button>',
    ),
  );
  await openPage(page, served.url);

  await page.locator("#activate").click();
  await page.evaluate(() => {
    window.addEventListener("beforeunload", (event) => {
      event.preventDefault();
      event.returnValue = "";
    });
    const fail = document.querySelector<HTMLButtonElement>("#fail");
    if (!fail) throw new Error("missing #fail");
    fail.onclick = () => {
      throw new Error("live fault after canceled departure");
    };
  });

  const dialogSeen = Promise.withResolvers<string>();
  page.once("dialog", async (dialog) => {
    const kind = dialog.type();
    await dialog.dismiss();
    dialogSeen.resolve(kind);
  });
  await page.evaluate(() => {
    location.reload();
  });
  expect(await dialogSeen.promise).toBe("beforeunload");

  await expect(page.getByRole("heading", { name: "Still here" })).toBeVisible();
  await page.locator("#fail").click();

  // Wait for both the `pageerror` and window `error` reports of the fault.
  const seen = [];
  while (seen.length < 2) {
    seen.push(
      ...(await consumeBrowserErrors(page, "live fault after canceled departure")),
    );
  }
  expect(seen).toHaveLength(2);
});
