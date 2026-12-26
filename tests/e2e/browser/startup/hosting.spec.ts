/** Where a page lives beyond its own tab: embedded at its own origin, arriving as a
 *  live sample in a frame, and showing its public session reference. */
import type { Locator, Page, Route } from "playwright/test";
import type * as SampleLoads from "../../../in_page/sample_loads.ts";
import { panelField } from "../../harness/actions.ts";
import { expect, test } from "../../harness/fixtures.ts";
import { inPage } from "../../harness/in-page.ts";
import { leafPage } from "../../harness/serve.ts";
import { PROBE_POLL_MS } from "../../harness/session.ts";
import {
  allowClipboard,
  contentFrameOf,
  copiedText,
  openPage,
  panelControl,
  rendered,
  waitUntilReady,
} from "../../harness/waits.ts";
import { consumeBrowserErrors, httpErrorConsole } from "../../harness/watches.ts";
import { readiness } from "./helpers.ts";

test.use({ watchShifts: false });

const sampleLoads = inPage<typeof SampleLoads>("tests/in_page/sample_loads.js");
const SAMPLE_DOCUMENT = /\/api\/samples\/([^/]+)\/$/;
const SAMPLE_REGISTRY = /\/api\/samples\/[^/]+\/revisions\/[^/]+\/registry\.json$/;
const NOT_LEAF = { status: 200, contentType: "text/html", body: "<p>Unavailable</p>" };
const liveSample = (id: string, attrs = "", content = "<p>Practice</p>") =>
  `<lf-sample id="${id}"${attrs}><template id="${id}-source" data-sample>${content}</template></lf-sample>`;

async function startNearWorkProbe(page: Page): Promise<void> {
  const loaded = await page.waitForFunction(
    () => globalThis.__leafRenderDriver.load("/probes/index.js"),
    undefined,
    { polling: PROBE_POLL_MS },
  );
  await loaded.dispose();
  await page.evaluate(() =>
    globalThis.__leafRenderDriver.call({ name: "startNearWork", args: [] }),
  );
}

async function aboutThisPage(page: Page): Promise<Locator> {
  await (await panelControl(page, "about")).click();
  const about = page.getByRole("dialog", { name: "About this page", exact: true });
  await expect(about).toBeVisible();
  return about;
}

const MOVED_BOARD =
  '<script id="moves" type="application/json">[' +
  '{"kind":"action","author":"user","widget":"board","verb":"move","detail":{"unit":"card-1","value":"done","rank":"a"}},' +
  '{"kind":"action","author":"user","widget":"board","verb":"move","detail":{"unit":"card-2","value":"done","rank":"b"}}]</script>' +
  liveSample(
    "practice",
    "",
    '<lf-board id="board"><lf-column id="ready" label="Ready">' +
      [1, 2, 3, 4]
        .map((c) => `<lf-card id="card-${c}" label="Card ${c}">Card ${c}</lf-card>`)
        .join("") +
      '</lf-column><lf-column id="done" label="Done"><lf-card id="card-5" label="Card 5">Card 5</lf-card></lf-column></lf-board>',
  ).replace("data-sample>", 'data-sample data-sample-events="moves">');

async function holdSampleDocuments(page: Page, url: string, documents = 1) {
  const held: Route[] = [];
  const allocations: Array<{ template: string; url: string }> = [];
  const enough = Promise.withResolvers<void>();
  page.on("response", (res) => {
    if (res.request().method() === "POST" && res.url().endsWith("/api/samples")) {
      const template = (res.request().postDataJSON() as { template?: string } | null)
        ?.template;
      void res.json().then(
        (body: { url?: string }) => {
          if (template && body.url) allocations.push({ template, url: body.url });
        },
        () => {},
      );
    }
  });
  await page.route(SAMPLE_DOCUMENT, (route) => {
    held.push(route);
    if (held.length >= documents) enough.resolve();
  });
  await page.goto(url, { waitUntil: "commit" });
  await enough.promise;

  return async (failing: readonly string[] = []) => {
    const templates = new Set(failing.map((id) => `${id}-source`));
    await expect
      .poll(() =>
        [...templates].every((t) => allocations.some((a) => a.template === t)),
      )
      .toBe(true);
    const broken = new Set(
      allocations
        .filter((a) => templates.has(a.template))
        .map((a) => SAMPLE_DOCUMENT.exec(a.url)?.[1])
        .filter((id): id is string => Boolean(id)),
    );
    await page.unroute(SAMPLE_DOCUMENT);
    for (const route of held.splice(0)) {
      const id = SAMPLE_DOCUMENT.exec(route.request().url())?.[1];
      if (id && broken.has(id)) await route.fulfill(NOT_LEAF);
      else await route.continue();
    }
  };
}

test("a live page embeds at its own origin and cannot run its data", async ({
  page,
  serve,
}) => {
  const served = await serve(
    leafPage(
      "Boundaries",
      '<h1 id="h">Boundaries</h1><lf-group id="decision" label="Proceed?"><h2 id="decision-h">Proceed?</h2>' +
        '<lf-options id="pick"><lf-option id="yes">Proceed</lf-option><lf-option id="no">Wait</lf-option></lf-options></lf-group>',
      { head: '<script type="module">window.authoredModuleRan = true;</script>' },
    ),
  );
  await openPage(page, served.baseUrl);
  await page.waitForFunction(
    () =>
      (window as Window & { authoredModuleRan?: boolean }).authoredModuleRan === true,
  );
  expect(
    await page.evaluate(async () => {
      try {
        const target = "/api/state";
        await import(target);
        return "executed";
      } catch {
        return "blocked";
      }
    }),
  ).toBe("blocked");
  await consumeBrowserErrors(page, (p) => {
    const line = String(p.values["text"] ?? "").split("\n")[0] ?? "";
    return line.includes("MIME type") && line.includes("application/json");
  });

  await page.locator("body").evaluate((body, url: string) => {
    const frame = document.createElement("iframe");
    frame.id = "framed-leaf";
    frame.src = url;
    body.append(frame);
  }, page.url());
  const frame = page.frameLocator("#framed-leaf");
  await expect(frame.locator("body")).toHaveAttribute("data-lf-presented", "1");
  await expect(frame.locator("#h")).toHaveText("Boundaries");
  await frame.locator("#yes").click();
  await expect(page.locator("#yes")).toHaveAttribute("selected", "");
  expect(
    (await served.readEvents()).some(
      (e) =>
        e.kind === "action" &&
        e["widget"] === "pick" &&
        JSON.stringify(e["detail"]) === JSON.stringify({ value: ["yes"] }),
    ),
  ).toBe(true);
});

test("a website example shows its public session reference and keeps it across failed reads", async ({
  context,
  page,
  serve,
}) => {
  const served = await serve(
    leafPage("Website reference", "<h1>Website reference</h1>"),
  );
  await allowClipboard(context);
  await openPage(page, served.baseUrl);

  let mode: "ok" | "503" | "bad-json" = "ok";
  await page.route("**/api/state*", async (route) => {
    if (mode === "ok") {
      const response = await route.fetch();
      await route.fulfill({
        response,
        headers: { ...response.headers(), "Leaf-Session-Reference": "239383829012" },
      });
    } else if (mode === "503") {
      await route.fulfill({
        status: 503,
        body: "",
        headers: { "Leaf-Session-Reference": "239383829013" },
      });
    } else {
      await route.fulfill({
        status: 200,
        body: "{",
        headers: { "Leaf-Session-Reference": "239383829014" },
      });
    }
  });

  try {
    served.nudge();
    await expect(panelField(page)).not.toHaveAttribute("placeholder", /239383829012/);
    const about = await aboutThisPage(page);
    await expect(
      about.locator("dt:text-is('Session reference') + dd > span"),
    ).toHaveText("239383829012");
    expect(
      await copiedText(
        about.getByRole("button", { name: "Copy Session reference", exact: true }),
      ),
    ).toBe("239383829012");
    await page.keyboard.press("Escape");

    for (const [nextMode, statusWords, ref] of [
      ["503", /Page offline/, "239383829013"],
      ["bad-json", /Latest changes not shown/, "239383829014"],
    ] as const) {
      mode = nextMode;
      served.nudge();
      await expect(panelField(page)).toHaveAttribute("placeholder", statusWords);
      await expect(
        (await aboutThisPage(page)).locator(
          "dt:text-is('Session reference') + dd > span",
        ),
      ).toHaveText(ref);
      await page.keyboard.press("Escape");
    }
  } finally {
    await page.close();
  }
  await consumeBrowserErrors(page, httpErrorConsole(503), "read failed");
});

test("a sample the reader would see arrive holds presentation", async ({
  page,
  serve,
}) => {
  const served = await serve(
    leafPage("Sample arrival", `<h1>Containing page</h1>${liveSample("practice")}`),
  );
  const release = await holdSampleDocuments(page, served.url);
  await sampleLoads.call("hear", page);
  await release();
  await waitUntilReady(page);
  expect(await sampleLoads.call("presentedAtFirstReady", page)).toBe(false);
});

test("an off-screen block sample holds arrival until sized and hands off to startNearWork", async ({
  browser,
  page,
  serve,
}) => {
  const served = await serve(
    leafPage(
      "Sample below",
      `<h1>Containing page</h1><div style="height: 150vh"></div>${MOVED_BOARD}<p id="after">After the sample</p>`,
    ),
  );
  const openHeldBlock = async (target: Page) => {
    const held: Route[] = [];
    const seen = Promise.withResolvers<void>();
    await target.route(SAMPLE_REGISTRY, (route) => {
      held.push(route);
      seen.resolve();
    });
    await target.goto(served.url, { waitUntil: "commit" });
    await seen.promise;
    const frame = target.locator("#practice iframe");
    const child = await contentFrameOf(frame);
    await child.waitForLoadState("load");
    await rendered(target);
    return { frame, child, held };
  };

  const first = await openHeldBlock(page);
  expect(await readiness(page)).toBe("arrived");
  await page.unroute(SAMPLE_REGISTRY);
  for (const route of first.held) await route.continue();
  await waitUntilReady(page);
  const childHeight = await first.child.evaluate(() =>
    Math.ceil(document.body.getBoundingClientRect().height),
  );
  expect(await first.frame.evaluate((el) => el.clientHeight)).toBe(childHeight);

  const secondPage = await browser.newPage({ viewport: { width: 1200, height: 900 } });
  const second = await openHeldBlock(secondPage);
  await startNearWorkProbe(secondPage);
  await rendered(secondPage);
  expect(await readiness(secondPage)).toBeNull();
  expect(await second.frame.evaluate((el) => el.hasAttribute("data-lf-unseen"))).toBe(
    true,
  );
  await secondPage.unroute(SAMPLE_REGISTRY);
  for (const route of second.held) await route.continue();
});

test("an unshown window sample in a shut tab or clipped box marks unseen and settles on arrival", async ({
  page,
  serve,
}) => {
  const served = await serve(
    leafPage(
      "Unshown samples",
      `<h1>Containing page</h1><lf-tabs id="tabs"><lf-tab id="first" label="First"><p>First</p></lf-tab>` +
        `<lf-tab id="second" label="Second">${liveSample("in-tab", " window")}</lf-tab></lf-tabs>` +
        `<div style="max-height: 0; overflow: hidden">${liveSample("in-clip", " window")}</div>`,
    ),
  );
  const held: Route[] = [];
  const bothHeld = Promise.withResolvers<void>();
  await page.route(SAMPLE_REGISTRY, (route) => {
    held.push(route);
    if (held.length >= 2) bothHeld.resolve();
  });
  await page.goto(served.url, { waitUntil: "load" });
  await startNearWorkProbe(page);
  await waitUntilReady(page);
  await bothHeld.promise;

  for (const id of ["in-tab", "in-clip"]) {
    await expect(page.locator(`#${id} iframe`)).toHaveAttribute("data-lf-unseen", "");
  }
  await page.unroute(SAMPLE_REGISTRY);
  for (const route of held) await route.continue();
  for (const id of ["in-tab", "in-clip"]) {
    await waitUntilReady(await contentFrameOf(page.locator(`#${id} iframe`)));
    await expect(page.locator(`#${id}`)).toHaveAttribute("data-lf-load-state", "ready");
    await expect(page.locator(`#${id} iframe`)).not.toHaveAttribute(
      "data-lf-unseen",
      "",
    );
  }
});

test("a narrow window sample's status keeps its row as it arrives or fails", async ({
  page,
  serve,
}) => {
  const served = await serve(
    leafPage(
      "Sample arrival",
      `<h1>Containing page</h1>${liveSample("broken", " window")}${liveSample("practice", " window")}` +
        '<p><button id="after">After the samples</button></p>',
      { head: "<style>#broken, #practice { width: 180px }</style>" },
    ),
  );
  const release = await holdSampleDocuments(page, served.url, 2);
  await expect(page.locator("body")).toHaveAttribute("data-lf-presented", "1");
  await expect(page.locator(".lf-sample-status")).toHaveText([
    "Loading sample…",
    "Loading sample…",
  ]);
  const readPlaces = () =>
    page.evaluate(() =>
      ["#broken iframe", "#practice iframe", "#after"].map((s) => {
        const b = document.querySelector(s)!.getBoundingClientRect();
        return [b.left, b.top + scrollY, b.width, b.height];
      }),
    );
  const before = await readPlaces();

  await release(["broken"]);
  const status = page.locator("#broken .lf-sample-status");
  const summary = status.locator("details > summary");
  await expect(summary).toHaveText("The sample document did not start Leaf");
  await waitUntilReady(page);
  await expect(page.locator("#practice .lf-sample-status")).toHaveText("");
  expect(await readPlaces()).toEqual(before);

  const isClipped = () => summary.evaluate((el) => el.scrollWidth > el.clientWidth);
  expect(await isClipped()).toBe(true);
  await page.locator("#broken").getByRole("button", { name: "Full view" }).focus();
  await page.keyboard.press("Tab");
  await expect(summary).toBeFocused();
  await page.keyboard.press("Enter");
  await expect(status.locator("details")).toHaveAttribute("open", "");
  expect(await isClipped()).toBe(false);
  expect(await readPlaces()).toEqual(before);

  await summary.click();
  await expect(status.locator("details")).not.toHaveAttribute("open", "");
  await summary.click();
  await expect(status.locator("details")).toHaveAttribute("open", "");
  expect(await isClipped()).toBe(false);
  expect(await readPlaces()).toEqual(before);
});
