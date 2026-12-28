/** Opaque samples use ordinary native delivery and reconnect after a reload. */
import crypto from "node:crypto";
import type { Frame, Locator, Page, Route } from "playwright/test";
import type * as FrameVisibility from "../../in_page/frame_visibility.ts";
import type * as RenderSampleDelivery from "../../in_page/render_sample_delivery.ts";
import type * as SampleLoads from "../../in_page/sample_loads.ts";
import { pageComment, writeField } from "../harness/actions.ts";
import { expect, test } from "../harness/fixtures.ts";
import { inPage } from "../harness/in-page.ts";
import {
  interactionLogged,
  type Observation,
  readObservations,
  setFullTrace,
} from "../harness/interaction-log.ts";
import { leafPage } from "../harness/serve.ts";
import { HANDOVER_DEADLINE_MS } from "../harness/session.ts";
import {
  contentFrameOf,
  oneFrame,
  openPage,
  scrollSettled,
  waitForRevision,
} from "../harness/waits.ts";
import {
  confirmingResizeNotices,
  consumeBrowserErrors,
  httpErrorConsole,
  takeBrowserErrors,
} from "../harness/watches.ts";
import { failedLoad } from "../journeys/site-helpers.ts";

const PANEL = ".lf-floating-panel";

const frameVisibility = inPage<typeof FrameVisibility>(
  "tests/in_page/frame_visibility.js",
);
const renderSampleDelivery = inPage<typeof RenderSampleDelivery>(
  "tests/in_page/render_sample_delivery.js",
);
const sampleLoads = inPage<typeof SampleLoads>("tests/in_page/sample_loads.js");

interface SampleRecord extends Observation {
  readonly template?: string;
  readonly phase?: string;
  readonly allocation?: number;
  readonly sample?: string | null;
  readonly revision?: number;
  readonly host?: number;
  readonly elapsed?: number;
  readonly leafDocument?: string | null;
  readonly reloading?: boolean;
  readonly document?: string | null;
  readonly reason?: string;
  readonly page?: string;
  readonly error?: {
    readonly name?: string;
    readonly message?: string;
    readonly stack?: string;
  };
}

function showThread(sample: Locator, value: string): Promise<void> {
  return sample.evaluate((el, target: string) => {
    el.dispatchEvent(
      new CommandEvent("command", {
        command: "--show-thread",
        source: Object.assign(document.createElement("button"), { value: target }),
      }),
    );
  }, value);
}

async function interactionRecords(
  page: Page,
  pageDir: string,
  document: Page | Frame = page,
): Promise<SampleRecord[]> {
  const checkpoint = crypto.randomBytes(16).toString("hex");
  await Promise.all([
    interactionLogged(page, (entry) => entry["checkpoint"] === checkpoint),
    renderSampleDelivery.call("checkpoint", document, checkpoint),
  ]);
  return readObservations(pageDir) as SampleRecord[];
}

async function expectSampleReady(sample: Locator): Promise<void> {
  await expect(sample.frameLocator("iframe").locator("body")).toHaveAttribute(
    "data-lf-presented",
    "1",
  );
  await expect(sample.locator(".lf-sample-status")).toHaveText("");
}

async function sampleRecords(
  page: Page,
  pageDir: string,
  waitPhase?: string,
): Promise<SampleRecord[]> {
  await interactionRecords(page, pageDir);

  const read = () =>
    (readObservations(pageDir) as SampleRecord[]).filter(
      (row) => row.type === "sample" && row.template === "practice-source",
    );

  if (waitPhase !== undefined) {
    await expect.poll(() => read().some((row) => row.phase === waitPhase)).toBe(true);
  }
  return read();
}

test("sample startup exception keeps its name, stack, and document", async ({
  isolatedSession,
  page,
  serve,
}) => {
  setFullTrace(isolatedSession.env);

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
      files: {
        "page/startup-fault.js":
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
  const failure = records.find((row) => row.phase === "failed")!;
  expect(failure.sample).toBeTruthy();
  expect(failure.error?.name).toBe("TypeError");
  expect(failure.error?.message).toBe("Sample startup failed");
  expect(failure.error?.stack).toContain("startPractice");
  expect(failure.error?.stack).toContain(failure.sample);
  expect(records.at(-1)?.sample).toBe(failure.sample);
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
    await oneFrame(page);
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
        Boolean(
          document.querySelector("#practice > .lf-sample-view")?.matches(":modal"),
        ),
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
        Boolean(
          document.querySelector("#practice > .lf-sample-view")?.matches(":modal"),
        ),
      ),
    )
    .toBe(false);
  await expect(sample.locator("dialog.lf-sample-view")).toHaveJSProperty("open", true);
  const returnedBox = await after.boundingBox();
  if (!returnedBox) throw new Error("missing #after bounding box after return");
  expect(Math.abs(returnedBox.y - top)).toBeLessThanOrEqual(1);
});

test("a page cache round trip keeps the sample connected", async ({ page, serve }) => {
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

test("a sample in its own tab keeps its frame's sandbox", async ({
  context,
  page,
  serve,
}) => {
  const served = await serve(
    leafPage(
      "Sample in a tab",
      '<h1>Sample in a tab</h1><lf-sample id="practice" label="Practice">' +
        '<template id="practice-source" data-sample><h1>Practice</h1></template>' +
        "</lf-sample>",
    ),
  );
  await openPage(page, served.url);
  await expect(page.locator("#practice")).toHaveAttribute(
    "data-lf-load-state",
    "ready",
  );
  const frame = page.locator("#practice iframe");
  const child = await contentFrameOf(frame);
  const sandbox = await frame.getAttribute("sandbox");

  const tab = await context.newPage();
  const answer = await tab.goto(child.url());
  expect(answer?.headers()["content-security-policy"]).toBe(`sandbox ${sandbox}`);
  expect(await tab.evaluate(() => self.origin)).toBe("null");
});

for (const surface of ["panel", "page"] as const) {
  test(`a sample's thread request yields to the draft its panel view would take (${surface})`, async ({
    browser,
    serve,
  }) => {
    const served = await serve(
      leafPage(
        "Independent sample startup",
        '<h1>Independent sample startup</h1><p id="outer">Parent passage.</p>' +
          '<lf-sample id="practice" label="Practice" window style="width: 1100px">' +
          '<template id="practice-source" data-sample data-sample-events="history">' +
          '<h1>Practice</h1><p id="inner">Child passage.</p>' +
          "</template></lf-sample>",
        {
          head: `<script id="history" type="application/json">
            [{"id":"saved-thread","kind":"comment","anchor":{"element":"inner"},
              "text":"A saved child conversation."}]
          </script>`,
        },
      ),
    );
    const page = await browser.newPage({ viewport: { width: 1400, height: 900 } });
    await page.goto(served.url, { waitUntil: "load" });
    const sample = page.locator("#practice");
    await expect(sample).toHaveAttribute("data-lf-load-state", "ready");
    const child = await contentFrameOf(sample.locator("iframe"));
    await expect(child.locator("body")).toHaveAttribute("data-lf-presented", "1");
    await expect(child.locator("html")).not.toHaveAttribute("inert", /.*/);

    await page.evaluate(() => scrollTo(0, document.scrollingElement!.scrollHeight));
    await scrollSettled(page);
    const outerBox = await pageComment(page);
    await writeField(outerBox, "Parent draft");
    await page.keyboard.press("Escape");

    const innerBox = child.locator('.lf-fp-field leaf-text[name="comment"]');
    await innerBox.click();
    await expect(innerBox).toBeFocused();
    await writeField(innerBox, "Child draft");
    await page.keyboard.press("Escape");

    await renderSampleDelivery.call("watchThreadRequest", child);
    await showThread(sample, `${surface}:saved-thread`);
    await renderSampleDelivery.waitFor("threadRequestIs", child, ["received"]);
    await renderSampleDelivery.waitFor("threadRequestIs", child, ["answered"]);

    await expect(outerBox).toHaveJSProperty("value", "Parent draft");
    await expect(innerBox).toHaveJSProperty("value", "Child draft");
    if (surface === "panel") {
      await expect(child.locator(PANEL)).not.toHaveAttribute("data-lf-open", /./);
      return;
    }
    await expect(
      child
        .locator(".lf-page-thread")
        .getByText("A saved child conversation.", { exact: true }),
    ).toBeVisible();
  });
}

test("samples keep native loaders, forms, popups, nested samples, and reload", async ({
  isolatedSession,
  page,
  serve,
}) => {
  setFullTrace(isolatedSession.env);
  const served = await serve(
    leafPage(
      "Native sample delivery",
      `
<h1>Containing page</h1>
<lf-sample id="practice" label="Practice" window>
  <template id="practice-source" data-sample>
    <h1>Practice page</h1>
    <link rel="stylesheet" href="/page/native.css">
    <img src="/page/native.svg" alt="Native resource">
    <form id="form"><button id="submit">Submit</button></form>
    <button id="popup">Open window</button>
    <lf-sample id="nested" label="Nested practice" window>
      <template id="nested-source" data-sample><h1>Nested page</h1></template>
    </lf-sample>
    <script type="module" src="/page/native.js"></script>
  </template>
</lf-sample>
`,
    ),
    {
      files: {
        "page/native.css": "h1 { color: rgb(12, 34, 56); }",
        "page/native.svg":
          '<svg xmlns="http://www.w3.org/2000/svg" width="20" height="20"><rect width="20" height="20"/></svg>',
        "page/native.js": `
window.nativeModuleUrl = import.meta.url;
window.nativeXhr = () => new Promise((resolve, reject) => {
  const xhr = new XMLHttpRequest();
  xhr.open('GET', new URL('native.css', import.meta.url));
  xhr.onload = () => resolve({status: xhr.status, text: xhr.responseText});
  xhr.onerror = reject;
  xhr.send();
});
window.nativeImage = () => new Promise((resolve, reject) => {
  const image = new Image();
  image.onload = () => resolve(image.naturalWidth);
  image.onerror = reject;
  image.src = new URL('native.svg', import.meta.url);
});
document.querySelector('#form').addEventListener('submit', event => {
  event.preventDefault();
  window.submitted = true;
});
document.querySelector('#popup').addEventListener('click', () => {
  window.open('about:blank', '_blank');
});
`,
      },
    },
  );
  await openPage(page, served.baseUrl);
  const sample = page.locator("#practice");
  await sample.locator("iframe").waitFor({ state: "attached" });
  const child = await contentFrameOf(sample.locator("iframe"));
  await child.waitForFunction(
    () => Boolean(document.body?.hasAttribute("data-lf-presented")),
    undefined,
    { timeout: HANDOVER_DEADLINE_MS },
  );
  await expect(sample).toHaveAttribute("data-lf-load-state", "ready");

  const initial = await sampleRecords(page, served.pageDir, "loaded");
  expect(new Set(initial.map((row) => row.phase))).toEqual(
    new Set([
      "queued",
      "allocating",
      "allocated",
      "admission",
      "loading",
      "loaded",
      "connected",
      "upgraded",
    ]),
  );
  expect(new Set(initial.map((row) => row.allocation))).toEqual(new Set([1]));

  const childRecords = await interactionRecords(page, served.pageDir, child);
  const childPage = childRecords
    .filter((row) => row.type === "test-checkpoint")
    .at(-1)!.page!;
  expect(
    new Set(initial.filter((row) => row.sample != null).map((row) => row.sample)),
  ).toEqual(new Set([childPage]));
  expect(new Set(initial.map((row) => row.revision))).toEqual(new Set([1]));
  expect(new Set(initial.map((row) => row.host)).size).toBe(1);
  const elapsed = initial.map((row) => row.elapsed!);
  expect(elapsed.every((v) => v >= 0)).toBe(true);
  expect(elapsed).toEqual([...elapsed].sort((a, b) => a - b));
  expect(initial.find((row) => row.phase === "admission")?.leafDocument).toBe("1");

  type NativeWin = Window & {
    nativeModuleUrl?: string;
    nativeXhr?: () => Promise<{ status: number; text: string }>;
    nativeImage?: () => Promise<number>;
    submitted?: boolean;
  };
  await child.waitForFunction(() => Boolean((window as NativeWin).nativeXhr));
  expect(
    await child.evaluate(() => (window as NativeWin).nativeModuleUrl ?? ""),
  ).toMatch(/^http:/);
  expect(await child.evaluate(() => (window as NativeWin).nativeXhr!())).toEqual({
    status: 200,
    text: "h1 { color: rgb(12, 34, 56); }",
  });
  expect(await child.evaluate(() => (window as NativeWin).nativeImage!())).toBe(20);
  await expect(child.locator("h1").first()).toHaveCSS("color", "rgb(12, 34, 56)");

  await child.locator("#submit").click();
  expect(await child.evaluate(() => Boolean((window as NativeWin).submitted))).toBe(
    true,
  );
  const [popup] = await Promise.all([
    page.waitForEvent("popup"),
    child.locator("#popup").click(),
  ]);
  await popup.close();

  const nested = child.locator("#nested");
  await expect(nested).toHaveAttribute("data-lf-load-state", "ready");
  const grandchild = await contentFrameOf(nested.locator("iframe"));
  await expect(grandchild.locator("h1")).toHaveText("Nested page");

  const childObs = await interactionRecords(page, served.pageDir, child);
  const nestedIdentity = childObs.find(
    (row) =>
      row.type === "sample" &&
      row.template === "nested-source" &&
      row.phase === "upgraded",
  )!.sample!;
  const grandchildObs = await interactionRecords(page, served.pageDir, grandchild);
  const grandchildPage = grandchildObs
    .filter((row) => row.type === "test-checkpoint")
    .at(-1)!.page!;
  expect(nestedIdentity).toBe(grandchildPage);
  expect(grandchildPage.startsWith(`${childPage}/api/samples/`)).toBe(true);

  await renderSampleDelivery.call(
    "postComment",
    child,
    "Keep through reload",
    "native-reload-comment",
  );
  // Reload again as soon as parsing finishes, before waiting for presentation.
  for (let i = 0; i < 2; i += 1) {
    await Promise.all([
      child.waitForNavigation({ waitUntil: "domcontentloaded" }),
      child.evaluate(() => location.reload()),
    ]);
  }
  await child.waitForFunction(() =>
    Boolean(document.body?.hasAttribute("data-lf-presented")),
  );
  await expect(child.locator("h1").first()).toHaveText("Practice page");
  await child.waitForFunction(() => Boolean((window as NativeWin).nativeXhr));
  await expect(sample).toHaveAttribute("data-lf-load-state", "ready");
  expect((await child.evaluate(() => (window as NativeWin).nativeXhr!())).status).toBe(
    200,
  );
  expect(
    await renderSampleDelivery.call("servedHolds", child, "Keep through reload"),
  ).toBe(true);

  const reloaded = await sampleRecords(page, served.pageDir);
  const documents = reloaded.filter((row) => row.phase === "connected");
  expect(documents[0]!.reloading).toBe(false);
  expect(documents.at(-1)!.reloading).toBe(true);
  expect(documents[0]!.document).not.toBe(documents.at(-1)!.document);
  expect(new Set(reloaded.map((row) => row.allocation))).toEqual(new Set([1]));
  expect(reloaded.filter((row) => row.phase === "upgraded").at(-1)!.document).toBe(
    documents.at(-1)!.document,
  );

  await renderSampleDelivery.call("failThreadCommand", child);
  const [commandError] = await Promise.all([
    sample.evaluate(
      (el) =>
        new Promise<{ name: string; message: string; stack: string }>((resolve) => {
          el.addEventListener(
            "error",
            (event) => {
              const err = (event as ErrorEvent).error as Error;
              resolve({ name: err.name, message: err.message, stack: err.stack ?? "" });
            },
            { once: true },
          );
        }),
    ),
    showThread(sample, "fault"),
  ]);
  expect(commandError.name).toBe("RangeError");
  expect(commandError.message).toBe("Sample command failed");
  expect(commandError.stack).toContain("rejectSampleCommand");
  await consumeBrowserErrors(page, "Sample command failed");

  // A revision that takes the sample away ends its lifetime, destroying its child.
  await served.publish(
    2,
    leafPage("Native sample delivery", "<h1>Containing page</h1>"),
    "take the sample away",
  );
  await waitForRevision(page, 2);
  let destroyed: SampleRecord[] = [];
  await expect
    .poll(async () => {
      destroyed = await sampleRecords(page, served.pageDir);
      return destroyed.at(-1)?.phase;
    })
    .toBe("retired");
  expect(destroyed.at(-2)?.phase).toBe("destroyed");
  expect(destroyed.at(-1)?.phase).toBe("retired");
  expect(destroyed.at(-1)?.reason).toBe("destroyed");

  const persisted = await interactionRecords(page, served.pageDir);
  expect(persisted.some((row) => row.page === grandchildPage)).toBe(true);
});

test("reload swap retires pending sample faults", async ({
  isolatedSession,
  page,
  serve,
}) => {
  setFullTrace(isolatedSession.env);
  const served = await serve(
    leafPage(
      "Reload during startup",
      '<h1>Parent</h1><lf-sample id="practice" window>' +
        '<template id="practice-source" data-sample><h1>Practice</h1></template>' +
        "</lf-sample>",
    ),
  );
  await openPage(page, served.url);
  const sample = page.locator("#practice");
  await expect(sample).toHaveAttribute("data-lf-load-state", "ready");
  const child = await contentFrameOf(sample.locator("iframe"));
  const documentUrl = child.url();

  const stylesheetMatcher = (url: URL) =>
    url.href.startsWith(`${documentUrl}revisions/`) &&
    url.pathname.endsWith("/theme.css");
  const stylesheets: Route[] = [];
  await page.route(stylesheetMatcher, (route) => {
    stylesheets.push(route);
  });
  await Promise.all([
    child.waitForNavigation({ waitUntil: "commit" }),
    child.evaluate(() => location.reload()),
  ]);
  await expect.poll(() => stylesheets.length).toBeGreaterThanOrEqual(1);
  await page.unroute(stylesheetMatcher);

  const destination: Route[] = [];
  await page.route(documentUrl, (route) => {
    destination.push(route);
  });
  await child.evaluate(() => location.reload());
  await expect.poll(() => destination.length).toBeGreaterThanOrEqual(1);

  // Old realm remains alive while the server holds the destination.
  expect(
    await child.evaluate(
      () =>
        new Promise<boolean>((resolve) =>
          setTimeout(() => resolve(document.body.isConnected), 0),
        ),
    ),
  ).toBe(true);
  expect(await sample.evaluate((el) => el.isConnected)).toBe(true);
  expect(
    (await sampleRecords(page, served.pageDir)).filter((row) => row.phase === "failed"),
  ).toEqual([]);

  await Promise.all([
    child.waitForNavigation({ waitUntil: "domcontentloaded" }),
    destination[0]!.continue(),
  ]);
  await page.unroute(documentUrl);

  await expect(sample).toHaveAttribute("data-lf-load-state", "ready");
  await expect(child.locator("body")).toHaveAttribute("data-lf-presented", "1");
  await expect(
    child.getByRole("heading", { name: "Practice", exact: true }),
  ).toBeVisible();

  const records = await sampleRecords(page, served.pageDir);
  expect(new Set(records.map((row) => row.allocation))).toEqual(new Set([1]));
  expect(
    records.filter((row) => row.phase === "failed" || row.phase === "retired"),
  ).toEqual([]);
  expect(records.filter((row) => row.phase === "departed")).toHaveLength(2);
  expect(records.filter((row) => row.phase === "connected")).toHaveLength(3);
  expect(takeBrowserErrors(page)).toEqual([]);
});

for (const status of [404, 200] as const) {
  test(
    `sample document without bootstrap retires and can reset (${status})`,
    { tag: status === 200 ? "@webkit" : [] },
    async ({ isolatedSession, page, serve }) => {
      setFullTrace(isolatedSession.env);
      const served = await serve(
        leafPage(
          "Sample document failure",
          '<h1>Sample document failure</h1><lf-sample id="practice">' +
            '<template id="practice-source" data-sample><h1>Practice</h1></template>' +
            "</lf-sample>",
        ),
      );
      const held: Route[] = [];
      const navigation = /\/api\/samples\/[^/]+\/$/;
      await page.route(navigation, (route) => {
        held.push(route);
      });
      await page.goto(served.url, { waitUntil: "domcontentloaded" });
      const sample = page.locator("#practice");
      await expect.poll(() => held.length).toBeGreaterThanOrEqual(1);
      const failedUrl = held[0]!.request().url();
      await held[0]!.fulfill({
        status,
        contentType: "text/html",
        body: "<html><body>Unavailable</body></html>",
      });

      await expect(sample.locator(".lf-sample-status")).toHaveText(
        "The sample document did not start Leaf",
      );
      await expect(sample).toHaveAttribute("data-lf-load-state", "failed");
      const reset = sample.getByRole("button", { name: "Reset", exact: true });
      await expect(reset).toBeEnabled();

      const revoked = await page.request.get(`${failedUrl}api/state`);
      try {
        expect(revoked.status()).toBe(404);
      } finally {
        await revoked.dispose();
      }

      const records = await sampleRecords(page, served.pageDir);
      expect(records.map((row) => row.phase)).toEqual([
        "queued",
        "allocating",
        "allocated",
        "admission",
        "failed",
        "retired",
      ]);
      expect(records[3]!.status).toBe(status);
      expect(records[3]!.leafDocument).toBeNull();
      expect(records[4]!.error?.message).toBe("The sample document did not start Leaf");
      expect(records[5]!.reason).toBe("failure");

      await page.unroute(navigation);
      await reset.click();
      await expect(sample).toHaveAttribute("data-lf-load-state", "ready");
      await expect(sample.frameLocator("iframe").getByRole("heading")).toHaveText(
        "Practice",
      );

      const replacement = await sampleRecords(page, served.pageDir);
      const completed = replacement.filter((row) => row.phase === "upgraded").at(-1)!;
      expect(completed.host).not.toBe(records[0]!.host);
      expect(completed.allocation).toBe(1);
      expect(completed.document).toBeTruthy();

      if (status === 404) {
        await consumeBrowserErrors(page, httpErrorConsole(404));
      }
    },
  );
}

for (const navigation of ["form", "script"] as const) {
  test(
    `sample native departure keeps destination and reset (${navigation})`,
    { tag: navigation === "form" ? "@webkit" : [] },
    async ({ isolatedSession, page, serve }) => {
      setFullTrace(isolatedSession.env);
      const served = await serve(
        leafPage(
          "Native departure",
          `
<h1>Containing page</h1>
<lf-sample id="practice" label="Practice" window>
  <template id="practice-source" data-sample>
    <h1>Practice page</h1>
    <form action="https://docs.example.invalid/reference.html" method="get">
      <input name="q" value="term"><button>Search docs</button>
    </form>
  </template>
</lf-sample>
`,
        ),
      );
      await openPage(page, served.url);
      await page.route("https://docs.example.invalid/**", (route) =>
        route.fulfill({
          contentType: "text/html",
          body: "<!doctype html><h1>External reference</h1>",
        }),
      );

      const sample = page.locator("#practice");
      await expect(sample).toHaveAttribute("data-lf-load-state", "ready");
      const child = await contentFrameOf(sample.locator("iframe"));
      const previous = child.url();

      await renderSampleDelivery.call("holdThreadCommand", child);
      await showThread(sample, "pending");
      await renderSampleDelivery.waitFor("threadCommandWaits", child);
      expect(takeBrowserErrors(page)).toEqual([]);

      const held: Route[] = [];
      await page.route(`${previous}api/interaction`, (route) => {
        held.push(route);
      });
      await child.getByRole("heading").click();
      await expect.poll(() => held.length).toBeGreaterThanOrEqual(1);
      const heldRoute = held[0]!;

      const failedRequest = page.waitForEvent(
        "requestfailed",
        (req) => req === heldRoute.request(),
      );
      if (navigation === "form") {
        await child.getByRole("button", { name: "Search docs" }).click();
      } else {
        await child.evaluate(() => {
          location.assign("https://docs.example.invalid/reference.html");
        });
      }
      await failedRequest;
      await heldRoute.abort();

      await expect(child.getByRole("heading")).toHaveText("External reference");
      const departedRecords = await sampleRecords(page, served.pageDir);
      const departedRecord = departedRecords.find((row) => row.phase === "departed")!;
      expect(departedRecord.document).toBe(
        departedRecords.find((row) => row.phase === "upgraded")!.document,
      );

      await expect(sample).toHaveAttribute("data-lf-load-state", "idle");
      await showThread(sample, "");

      const reset = sample.getByRole("button", { name: "Reset", exact: true });
      await expect(reset).toBeEnabled();
      await sample.getByRole("button", { name: "Full view", exact: true }).click();
      await expect(child.getByRole("heading")).toHaveText("External reference");
      await sample.getByRole("button", { name: "Return to page", exact: true }).click();

      await reset.click();
      await expect(sample).toHaveAttribute("data-lf-load-state", "ready");
      await expect(sample.frameLocator("iframe").getByRole("heading")).toHaveText(
        "Practice page",
      );
      const replacement = await contentFrameOf(sample.locator("iframe"));

      const resetRecords = await sampleRecords(page, served.pageDir, "retired");
      expect(resetRecords.find((row) => row.phase === "retired")?.reason).toBe(
        "destroyed",
      );
      const completed = resetRecords.filter((row) => row.phase === "upgraded").at(-1)!;
      expect(completed.host).not.toBe(departedRecord.host);
      expect(completed.allocation).toBe(1);
      expect(completed.document).not.toBe(departedRecord.document);

      const departedUrl = new URL(previous);
      const escapedOriginPath = `${departedUrl.host}${departedUrl.pathname}`.replace(
        /[.*+?^${}()|[\]\\]/g,
        "\\$&",
      );
      const cancellationError = new RegExp(
        `^.*${escapedOriginPath}\\S* due to access control checks\\.$`,
      );
      const departureErrors = takeBrowserErrors(page);
      for (const err of departureErrors) {
        const line = String(err.values["text"] ?? "").split("\n")[0] ?? "";
        expect(line).toMatch(cancellationError);
      }

      // A fresh header forces a new preflight rather than reusing a cached one.
      expect(
        await replacement.evaluate(async (prev: string) => {
          const response = await fetch(new URL("api/state", prev), {
            headers: { "X-Leaf-Revocation-Probe": "fresh" },
          });
          return response.status;
        }, previous),
      ).toBe(404);
      await consumeBrowserErrors(page, httpErrorConsole(404));
    },
  );
}

test("a reload reapplies a sample thread target", async ({ page, serve }) => {
  const served = await serve(
    leafPage(
      "Reloading sample",
      `
<h1>Containing page</h1>
<button id="show-panel" type="button" commandfor="practice" command="--show-thread" value="panel">Show panel</button>
<lf-sample id="practice" label="Practice" window>
  <template id="practice-source" data-sample><h1>Practice page</h1></template>
</lf-sample>
`,
    ),
  );
  await openPage(page, served.url);
  const sample = page.locator("#practice");
  await expectSampleReady(sample);
  const child = await contentFrameOf(sample.locator("iframe"));

  await renderSampleDelivery.call("holdThreadCommand", child);
  await page.locator("#show-panel").click();
  await renderSampleDelivery.waitFor("threadCommandWaits", child);

  await sampleLoads.call("hear", page);
  const before = await sample.elementHandle();
  try {
    await Promise.all([
      child.waitForNavigation({ waitUntil: "domcontentloaded" }),
      child.evaluate(() => location.reload()),
    ]);
    await sampleLoads.waitFor("heardReady", page);
    expect(await sample.evaluate((el, prev) => el === prev, before)).toBe(true);
    expect(await sampleLoads.call("firstReadyFrom", sample)).toBe(true);
  } finally {
    await before?.dispose();
  }
  await expectSampleReady(sample);
  await expect(child.locator(PANEL)).toHaveAttribute("data-lf-open", "threads");
  expect(takeBrowserErrors(page)).toEqual([]);
});

test("a block sample switched to a window scrolls inside", async ({ page, serve }) => {
  const filler = Array.from(
    { length: 80 },
    (_, i) => `<p>Line ${i} of a long page.</p>`,
  ).join("");
  const served = await serve(
    leafPage(
      "Block sample",
      `<lf-sample id="practice" label="Practice">
        <template id="practice-source" data-sample><h1>Practice page</h1>${filler}</template>
      </lf-sample>`,
    ),
  );
  await openPage(page, served.url);
  const sample = page.locator("#practice");
  await expectSampleReady(sample);
  const root = sample.frameLocator("iframe").locator(":root");
  await expect(root).toHaveCSS("overflow-y", "hidden");

  await sample.getByRole("button", { name: "Full view", exact: true }).click();
  await expect(root).not.toHaveCSS("overflow-y", "hidden");
  const box = (await sample.locator("iframe").boundingBox())!;
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
  await page.mouse.wheel(0, 300);
  await expect(root).toHaveJSProperty("scrollTop", 300);

  await sample.getByRole("button", { name: "Return to page", exact: true }).click();
  await expect(root).toHaveCSS("overflow-y", "hidden");
});
