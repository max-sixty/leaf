/** How a page keeps its state current across real network boundaries: its news stream,
 *  hidden pages, durable server restarts, recovery past an unfinished paint, offline
 *  authored state, and reloads. */
import crypto from "node:crypto";
import type { Page, Route } from "playwright/test";
import type * as StartupFreshness from "../../../in_page/startup_freshness.ts";
import type * as TabDrafts from "../../../in_page/tab_drafts.ts";
import {
  openDevtools,
  openThreads,
  panelField,
  saveSource,
  setVisibility,
  writeField,
} from "../../harness/actions.ts";
import { expect, test } from "../../harness/fixtures.ts";
import { inPage } from "../../harness/in-page.ts";
import { leafPage, LONG_PAGE } from "../../harness/serve.ts";
import { HANDOVER_DEADLINE_MS, PROBE_POLL_MS } from "../../harness/session.ts";
import { fetchWholeState, openPage, readTraffic, told } from "../../harness/waits.ts";
import {
  consumeBrowserErrors,
  drainBrowserErrors,
  httpErrorConsole,
} from "../../harness/watches.ts";
import { widgetFixture } from "../../harness/widget-fixture.ts";
import { expectPreviewWords, pagePath, readFirstNews } from "./helpers.ts";

test.use({ watchShifts: false });

interface FreshnessWindow extends Window {
  __lfAsked?: {
    news: number;
    state: number;
    streams: Array<{ ended: boolean }>;
    heard: string[];
  };
  __originalDocument?: boolean;
  lfSameDocument?: boolean;
  __clockFail?: boolean;
}

const startupFreshness = inPage<typeof StartupFreshness>(
  "tests/in_page/startup_freshness.js",
);
const tabDrafts = inPage<typeof TabDrafts>("tests/in_page/tab_drafts.js");
const OFFLINE = /^(Not up to date|Page offline)/;
const TICK_MS = 2_000;

const COUNT_ASKS = `
window.__lfAsked = {news: 0, state: 0, streams: [], heard: []};
const nativeFetch = window.fetch.bind(window);
window.fetch = async (...args) => {
  const url = String(args[0] instanceof Request ? args[0].url : args[0]);
  if (url.includes("api/state")) window.__lfAsked.state += 1;
  if (!url.includes("api/stream")) return nativeFetch(...args);
  window.__lfAsked.news += 1;
  const stream = {ended: false};
  window.__lfAsked.streams.push(stream);
  const response = await nativeFetch(...args);
  if (!response.body) return response;
  const source = response.body.getReader(), decoder = new TextDecoder();
  let text = "";
  const body = new ReadableStream({
    async pull(controller) {
      const {done, value} = await source.read();
      if (done) return controller.close();
      text += decoder.decode(value, {stream: true});
      const events = text.split("\\n\\n");
      text = events.pop();
      for (const e of events) for (const m of e.matchAll(/"reading":"([^"]+)"/g)) window.__lfAsked.heard.push(m[1]);
      controller.enqueue(value);
    },
    cancel(reason) { stream.ended = true; return source.cancel(reason); },
  });
  return new Response(body, response);
};`;

const MARK_PROBES = `
const nativeFetch = window.fetch.bind(window);
window.fetch = (input, init = {}) => {
  if (!String(input).includes("registry.json") || init.cache !== "no-store") return nativeFetch(input, init);
  const headers = new Headers(init.headers);
  headers.set("Leaf-Test-Probe", "1");
  return nativeFetch(input, {...init, headers});
};`;

const trafficAsked = async (page: Page) => (await readTraffic(page)).asked;

const ranItsClock = (page: Page) =>
  page.evaluate((ms) => new Promise<void>((r) => setTimeout(r, ms)), TICK_MS + 500);

async function heard(page: Page, baseUrl: string): Promise<void> {
  const { reading } = await readFirstNews(baseUrl);
  await page.waitForFunction(
    (r: string) => (window as FreshnessWindow).__lfAsked?.heard.includes(r) ?? false,
    reading,
  );
  await ranItsClock(page);
}

test("a page with a recording keeps no copy of it from earlier saves", async ({
  page,
  serve,
}) => {
  const cdp = await openDevtools(page);
  const source = (save: number) =>
    leafPage(
      "Recorded",
      `<h1>Recorded</h1><p id="stamp">Save ${save}.</p><video controls></video>`,
    );
  const served = await serve(source(0));
  await openPage(page, served.baseUrl);
  const documents = async () => {
    await cdp.send("HeapProfiler.collectGarbage");
    return (await cdp.send("Memory.getDOMCounters")).documents;
  };
  const save = async (count: number) => {
    await saveSource(served, page, source(count));
    await expect(page.locator("#stamp")).toHaveText(`Save ${count}.`);
  };
  await save(1);
  const kept = await documents();
  for (let count = 2; count <= 6; count += 1) await save(count);
  await expect.poll(documents).toBeLessThanOrEqual(kept);
});

test("a page shows its next save after the browser has collected its memory @firefox @webkit", async ({
  page,
  serve,
}) => {
  const source = (save: number) =>
    leafPage("Saved", `<h1>Saved</h1><p id="stamp">Save ${save}.</p>`);
  const served = await serve(source(0));
  await openPage(page, served.baseUrl);
  for (const count of [1, 2]) {
    await page.requestGC();
    await saveSource(served, page, source(count));
    await expect(page.locator("#stamp")).toHaveText(`Save ${count}.`);
  }
});

test("a quiet page hears changes on its news and pauses its stream while hidden", async ({
  page,
  serve,
}) => {
  const served = await serve(LONG_PAGE);
  await page.addInitScript(COUNT_ASKS);
  await openPage(page, served.url);
  await openThreads(page);

  const asked = await trafficAsked(page);
  await ranItsClock(page);
  expect(await trafficAsked(page)).toBe(asked);
  expect(await page.evaluate(() => (window as FreshnessWindow).__lfAsked?.news)).toBe(
    1,
  );

  await served.appendEvent({
    kind: "comment",
    author: "user",
    revision: 1,
    text: "News.",
  });
  await told(page);
  expect(await trafficAsked(page)).toBe(asked + 1);
  const notice = page.locator(".lf-fp-joined .lf-thread-news");
  await expectPreviewWords(notice, "1 new thread");
  await expect(page.locator(".lf-rows-empty")).toBeHidden();
  await notice.click();
  await expect(page.locator(".lf-fp-thread", { hasText: "News." })).toHaveCount(1);
  await page.keyboard.press("Escape");

  const askedBeforeHide = await trafficAsked(page);
  await setVisibility(page, "hidden");
  await page.waitForFunction(
    () => (window as FreshnessWindow).__lfAsked?.streams.at(-1)?.ended === true,
  );
  await served.appendEvent({
    kind: "comment",
    author: "user",
    revision: 1,
    text: "While away.",
  });
  await ranItsClock(page);
  expect(await page.evaluate(() => (window as FreshnessWindow).__lfAsked?.news)).toBe(
    1,
  );
  expect(await trafficAsked(page)).toBe(askedBeforeHide);

  await Promise.all([
    page.waitForRequest("**/api/stream"),
    setVisibility(page, "visible"),
  ]);
  await told(page);
  expect(await trafficAsked(page)).toBe(askedBeforeHide + 1);
  await openThreads(page);
  await expect(page.locator(".lf-fp-thread", { hasText: "While away." })).toHaveCount(
    1,
  );
});

test(
  "every tab of a page hears its news",
  { tag: "@firefox" },
  async ({ browser, serve }) => {
    const served = await serve(LONG_PAGE);
    const context = await browser.newContext();
    await context.addInitScript(COUNT_ASKS);
    const tabs = [await context.newPage(), await context.newPage()];
    for (const tab of tabs) await openPage(tab, served.url);

    const words = "Words another device wrote.";
    const resp = await tabs[0]!.request.post(
      `${new URL(tabs[0]!.url()).origin}/api/draft`,
      {
        data: {
          context: "general",
          expect: [],
          record: { attempt: crypto.randomBytes(16).toString("hex"), text: words },
        },
      },
    );
    expect(
      resp.ok() && Boolean(((await resp.json()) as { written?: boolean }).written),
    ).toBe(true);
    await resp.dispose();

    for (const tab of tabs) {
      await tabDrafts.waitFor("holdsWords", tab, ["general", words], {
        polling: PROBE_POLL_MS,
      });
      expect(
        await tab.evaluate(() => (window as FreshnessWindow).__lfAsked?.news),
      ).toBe(1);
    }
  },
);

test("a durable server restart keeps the current editor and its selection", async ({
  page,
  serve,
}) => {
  const served = await serve(
    leafPage(
      "A durable draft",
      '<h1>A durable draft</h1><lf-draft id="draft"><pre>Original</pre></lf-draft>',
    ),
  );
  await openPage(page, served.url);

  await page.locator('#draft [data-lf-draft-action="edit"]').click();
  const editor = page.locator("#draft leaf-text");
  await writeField(editor, "An unfinished durable draft");
  await editor.press("Home");
  await editor.press("Shift+ArrowRight");
  await editor.press("Shift+ArrowRight");
  const readSel = () =>
    editor.evaluate((el) => {
      const i = el as HTMLInputElement;
      return [i.selectionStart, i.selectionEnd, i.selectionDirection];
    });
  const before = await readSel();
  await page.evaluate(() => {
    (window as FreshnessWindow).__originalDocument = true;
  });

  await page.route("**/api/state*", async (route) => {
    const response = await route.fetch();
    await route.fulfill({
      response,
      headers: { ...response.headers(), "Leaf-Server": "replacement-server" },
    });
  });
  await Promise.all([
    page.waitForResponse(
      (r) =>
        pagePath(r.url()) === "/api/state" &&
        r.headers()["leaf-server"] === "replacement-server",
    ),
    Promise.resolve(served.nudge()),
  ]);
  await told(page);
  expect(
    await page.evaluate(() => (window as FreshnessWindow).__originalDocument),
  ).toBe(true);
  await expect(editor).toBeFocused();
  expect(await readSel()).toEqual(before);
  await expect(editor).toHaveJSProperty("value", "An unfinished durable draft");
});

test("a presence read crossing freshness returns to the current lease", async ({
  page,
  serve,
}) => {
  const served = await serve(LONG_PAGE);
  const releaseInitial = await served.takeWaitLease();
  try {
    await page.addInitScript(COUNT_ASKS);
    await openPage(page, served.baseUrl);
    expect(await startupFreshness.call("listening", page)).toBe(true);
    await heard(page, served.baseUrl);

    const crossed: string[] = [];
    await page.route("**/api/state*", async (route) => {
      if (pagePath(route.request().url()) !== "/api/state" || crossed.length)
        return route.continue();
      const releaseTemp = await served.takeWaitLease();
      let response;
      try {
        const whole = await fetchWholeState<{ listening?: boolean; reading: string }>(
          route,
        );
        response = whole.response;
        expect(whole.body.listening).toBe(true);
        crossed.push(whole.body.reading);
      } finally {
        await releaseTemp();
      }
      await route.fulfill({ response });
    });

    await releaseInitial();
    await startupFreshness.waitFor("stoppedListening", page, {
      polling: PROBE_POLL_MS,
    });
    expect(crossed.length).toBeGreaterThan(0);
    await told(page);
  } finally {
    await releaseInitial();
  }
});

test("an unfinished widget paint does not block recovery once /api/state answers again", async ({
  page,
  serve,
}) => {
  const served = await serve(LONG_PAGE);
  await openPage(page, served.url);
  await startupFreshness.call("drawUnfinishedPaint", page);
  await page.route("**/api/state*", (route) =>
    route.fulfill({ status: 503, body: "" }),
  );
  served.nudge();
  await expect(page.locator(".lf-live")).toHaveText(OFFLINE);
  await startupFreshness.waitFor("paintedTimes", page, [2], {
    polling: PROBE_POLL_MS,
  });
  await page.unroute("**/api/state*");
  await Promise.all([
    page.waitForRequest("**/api/state*"),
    Promise.resolve(served.nudge()),
  ]);
  await told(page);
  await expect(panelField(page)).not.toHaveAttribute("placeholder", OFFLINE);
  await expect(page.locator(".lf-fp-peek[data-lf-shown]")).toHaveCount(0);
  await consumeBrowserErrors(page, httpErrorConsole(503));
});

test("a page asks its source before reloading, and retries a failed startup module once", async ({
  browser,
  page,
  serve,
}) => {
  const served = await serve(LONG_PAGE);

  // 1. Foreign Leaf-Layer probes registry.json once per reading and reloads only when the source moves.
  await openPage(page, served.url);
  await page.evaluate(() => {
    (window as FreshnessWindow).lfSameDocument = true;
  });
  let reads = 0;
  let probes = 0;
  let movedPending = false;
  const foreign = (route: Route) => {
    reads += 1;
    return route.fulfill({
      status: 200,
      headers: { "Content-Type": "application/json", "Leaf-Layer": "another-layer" },
      body: "{}",
    });
  };
  const source = async (route: Route) => {
    probes += 1;
    if (!movedPending) return route.continue();
    movedPending = false;
    const response = await route.fetch();
    await route.fulfill({
      response,
      headers: { ...response.headers(), "Leaf-Layer": "re-vendored" },
    });
  };
  await page.route("**/registry.json", source);
  await page.route("**/api/state", foreign);
  try {
    for (let i = 0; i < 3; i += 1) {
      await served.appendEvent({
        kind: "comment",
        author: "user",
        revision: 1,
        text: `Note ${i}.`,
      });
      await expect.poll(() => reads).toBeGreaterThanOrEqual(i + 1);
      if (i === 0)
        await expect(panelField(page)).toHaveAttribute(
          "placeholder",
          /^Leaf is updating/,
        );
    }
    expect(await page.evaluate(() => (window as FreshnessWindow).lfSameDocument)).toBe(
      true,
    );
    await expect.poll(() => probes).toBeGreaterThanOrEqual(reads);
    expect(probes).toBeLessThanOrEqual(reads);

    movedPending = true;
    await served.appendEvent({
      kind: "comment",
      author: "user",
      revision: 1,
      text: "The source moved.",
    });
    await page.waitForFunction(
      () => (window as FreshnessWindow).lfSameDocument === undefined,
      undefined,
      { timeout: HANDOVER_DEADLINE_MS },
    );
  } finally {
    await page.unroute("**/api/state", foreign);
    await page.unroute("**/registry.json", source);
  }

  // 2. A failed startup module or stylesheet asks its server once more, then stops asking if still broken.
  for (const { lost, fails } of [
    { lost: "vendor/effect.js", fails: "once" as const },
    { lost: "vendor/effect.js", fails: "every time" as const },
    { lost: "theme.css", fails: "once" as const },
  ]) {
    const retryPage = await browser.newPage(
      fails === "every time"
        ? { viewport: { width: 390, height: 844 }, hasTouch: true }
        : undefined,
    );
    if (fails === "every time") await retryPage.clock.install();
    await retryPage.addInitScript(MARK_PROBES);
    const documents: string[] = [];
    const failed: string[] = [];
    const rounds: string[] = [];
    let probed = false;
    retryPage.on("request", (req) => {
      if (req.resourceType() === "document") documents.push(req.url());
      else if (documents.length > 1 && "leaf-test-probe" in req.headers())
        rounds.push(req.url());
    });
    // The first document's every request fails, its modulepreload's and its import's
    // alike, since an import may ask again after a failed preload.
    const lose = (route: Route) => {
      if (documents.length > 1 && fails === "once") return route.continue();
      failed.push(route.request().url());
      return route.abort("internetdisconnected");
    };
    const probe = (route: Route) => {
      if ("leaf-test-probe" in route.request().headers() && !probed) {
        probed = true;
        return route.abort("internetdisconnected");
      }
      return route.continue();
    };
    await retryPage.route(`**/${lost}`, lose);
    await retryPage.route("**/registry.json", probe);
    await retryPage.goto(served.url, { waitUntil: "load" });
    await expect.poll(() => documents.length).toBeGreaterThanOrEqual(2);
    if (fails === "once") {
      await expect(retryPage.locator("body")).toHaveAttribute("data-lf-upgraded", "1");
      await expect(retryPage.locator("html")).toHaveAttribute(
        "data-lf-interactive",
        "",
      );
    } else {
      await expect(
        retryPage.getByText("Leaf couldn’t start. Reload to try again."),
      ).toBeVisible();
      for (let i = 0; i < 3; i += 1) await retryPage.clock.runFor(1_000);
      expect(rounds).toEqual([]);
    }
    expect(documents).toHaveLength(2);
    expect(documents[1]).toContain("_leaf-recovered");
    expect(await retryPage.evaluate(() => location.href)).not.toContain(
      "_leaf-recovered",
    );
    await retryPage.unroute(`**/${lost}`, lose);
    if (fails === "every time") {
      await Promise.all([
        retryPage.waitForNavigation({ waitUntil: "commit" }),
        retryPage.getByRole("button", { name: "Reload" }).tap(),
      ]);
      await expect(retryPage.locator("body")).toHaveAttribute("data-lf-upgraded", "1");
      await expect(retryPage.locator("html")).toHaveAttribute(
        "data-lf-interactive",
        "",
      );
      await expect(retryPage.getByRole("status")).toHaveCount(0);
      expect(documents).toHaveLength(3);
      expect(documents[2]).not.toContain("_leaf-recovered");
    }
    await retryPage.unroute("**/registry.json", probe);
    await retryPage.close();
    drainBrowserErrors(
      retryPage,
      { chromiumOnly: true, text: "net::ERR_INTERNET_DISCONNECTED" },
      ...(lost.endsWith(".js") ? [lost] : []),
    );
  }
});

test("a failing clock selector on calibration does not abort state application", async ({
  page,
  serve,
}) => {
  const served = await serve(
    LONG_PAGE.replace(
      "</main>",
      '<lf-failing-clock-probe id="probe"></lf-failing-clock-probe></main>',
    ),
    {
      files: {
        "page/registry.json": JSON.stringify({
          "lf-failing-clock-probe": {
            description: "A clock probe whose selector throws on demand.",
            attributes: { properties: {}, required: ["id"] },
            content: "empty",
            example: '<lf-failing-clock-probe id="probe"></lf-failing-clock-probe>',
          },
        }),
        "page/widgets/lf-failing-clock-probe.js": widgetFixture("failing-clock-probe"),
      },
    },
  );
  await openPage(page, served.url);
  await page.evaluate(() => {
    (window as FreshnessWindow).__clockFail = true;
  });
  await page.route(
    "**/api/state*",
    async (route) => {
      const response = await route.fetch();
      const body = (await response.json()) as Record<string, unknown>;
      body["now"] = "2030-01-01T00:00:00Z";
      await route.fulfill({ response, json: body });
    },
    { times: 1 },
  );
  const before = await page.locator("body").getAttribute("data-lf-reading");
  served.nudge();
  await page.waitForFunction(
    (prev) => document.body.getAttribute("data-lf-reading") !== prev,
    before,
  );
  await expect(page.locator("body")).toHaveAttribute("data-lf-presented", "1");
  await expect(panelField(page)).not.toHaveAttribute("placeholder", OFFLINE);
  await consumeBrowserErrors(page, "clock selector threw on calibration");
});
