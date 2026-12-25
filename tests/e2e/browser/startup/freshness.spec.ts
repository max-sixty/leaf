/** How a page keeps its state current: its news stream, hidden pages, coalesced
 *  state reads and what ends one, offline authored state and recovery, and reloads. */
import { spawn } from "node:child_process";
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import readline from "node:readline";
import type { Page, Route } from "playwright/test";
import type * as StartupFreshness from "../../../in_page/startup_freshness.ts";
import type * as TabDrafts from "../../../in_page/tab_drafts.ts";
import { openThreads, panelField, writeField } from "../../harness/actions.ts";
import { expect, test } from "../../harness/fixtures.ts";
import { inPage } from "../../harness/in-page.ts";
import { leafPage, LONG_PAGE, runLeaf } from "../../harness/serve.ts";
import {
  HANDOVER_DEADLINE_MS,
  PROBE_POLL_MS,
  REPO_ROOT,
} from "../../harness/session.ts";
import { openPage, readTraffic, refuse, sending, told } from "../../harness/waits.ts";
import {
  consumeBrowserErrors,
  drainBrowserErrors,
  httpErrorConsole,
} from "../../harness/watches.ts";
import {
  expectPreviewWords,
  pagePath,
  readFirstNews,
  setVisibility,
  widgetFixture,
} from "./helpers.ts";

test.use({ watchShifts: false });

interface FreshnessWindow extends Window {
  __lfAsked?: {
    news: number;
    state: number;
    streams: Array<{ ended: boolean }>;
    heard: string[];
  };
  __lfOutlast?: (ms: number) => number[];
  __originalDocument?: boolean;
  lfSameDocument?: boolean;
  __clockFail?: boolean;
}

const startupFreshness = inPage<typeof StartupFreshness>(
  "tests/in_page/startup_freshness.js",
);
const tabDrafts = inPage<typeof TabDrafts>("tests/in_page/tab_drafts.js");
const OFFLINE = /^(Lost the connection|Page offline)/;
const TICK_MS = 2_000;
const KERNEL_PROTOCOL = (
  JSON.parse(
    fs.readFileSync(
      path.join(REPO_ROOT, "browser", "runtime", "kernel-registry.json"),
      "utf8",
    ),
  ) as {
    $events: { protocol: number };
  }
).$events.protocol;

const COUNT_ASKS = `
window.__lfAsked = {news: 0, state: 0, streams: [], heard: []};
const nativeFetch = window.fetch.bind(window);
window.fetch = async (...args) => {
  const url = String(args[0] instanceof Request ? args[0].url : args[0]);
  if (url.includes("api/state")) window.__lfAsked.state += 1;
  if (!url.includes("api/news")) return nativeFetch(...args);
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

// Other tasks the browser runs while a state read begins can set timers of their own,
// such as the interaction log's flush sleep, so a timer counts as the read's bound only
// where firing it aborts the read.
const HELD_BOUNDS = `
window.__lfBounds = [];
let asking = false;
let reading = null;
const asked = new MessageChannel();
asked.port1.onmessage = () => { asking = false; };
const startTimer = window.setTimeout.bind(window);
window.setTimeout = (act, ms, ...args) => {
  if (asking) window.__lfBounds.push({ms, act});
  return startTimer(act, ms, ...args);
};
const boundedFetch = window.fetch.bind(window);
window.fetch = (...args) => {
  const [input, init] = args;
  if (String(input instanceof Request ? input.url : input).includes("api/state")) {
    asking = true; asked.port2.postMessage(null);
    reading = input instanceof Request ? input.signal : init?.signal;
  }
  return boundedFetch(...args);
};
window.__lfOutlast = (ms) => {
  if (!window.__lfBounds.length) throw new Error("no state read was given a bound");
  if (!reading) throw new Error("no state read was given an AbortSignal");
  const ended = [];
  for (const b of window.__lfBounds.filter((b) => b.ms <= ms)) {
    b.act();
    if (reading.aborted) { ended.push(b.ms); break; }
  }
  return ended;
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

async function takeWaitLease(pageDir: string): Promise<() => Promise<void>> {
  const script =
    'import fs from "node:fs"; import { Effect, Option } from "effect";' +
    'import { FileLock } from "./server/platform/file-lock.ts";' +
    'import { writeAllSync } from "./server/platform/fs-ops.ts";' +
    "await Effect.runPromise(Effect.scoped(Effect.gen(function* () {" +
    "const lock = yield* (yield* FileLock).takeLease(process.argv[1], { prepare: (fd) => Effect.sync(() => {" +
    "fs.ftruncateSync(fd, 0); writeAllSync(fd, new TextEncoder().encode(process.argv[2])); fs.fsyncSync(fd);" +
    "}) }); if (Option.isNone(lock)) process.exit(2);" +
    'process.stdout.write("locked\\n");' +
    'yield* Effect.promise(() => new Promise<void>((r) => { process.stdin.resume(); process.stdin.once("end", r); }));' +
    "})).pipe(Effect.provide(FileLock.layer)));";
  const child = spawn(
    "bun",
    ["-e", script, path.join(pageDir, "waiter.lock"), String(KERNEL_PROTOCOL)],
    { cwd: REPO_ROOT, stdio: ["pipe", "pipe", "inherit"] },
  );
  const exited = new Promise<number | null>((r) =>
    child.once("exit", (code) => r(code)),
  );
  const lines = readline.createInterface({ input: child.stdout });
  await new Promise<void>((resolve, reject) => {
    lines.once("line", (l) =>
      l.trim() === "locked" ? resolve() : reject(new Error(l)),
    );
    child.once("error", reject);
    void exited.then((c) => reject(new Error(`lease helper exited (${String(c)})`)));
  });
  lines.close();
  let released = false;
  return async () => {
    if (released) return;
    released = true;
    child.stdin.end();
    await exited;
  };
}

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

  served.appendEvent({ kind: "comment", author: "user", revision: 1, text: "News." });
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
  served.appendEvent({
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
    page.waitForRequest("**/api/news"),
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

test("a gesture's own news asks for no state and a durable server restart keeps the current editor", async ({
  page,
  serve,
}) => {
  const served = await serve(
    leafPage(
      "A pick and draft",
      '<h1>A pick and draft</h1><lf-group id="ask" label="Which?"><h2>Which?</h2>' +
        '<lf-options id="options"><lf-option id="one">First</lf-option><lf-option id="two">Second</lf-option></lf-options></lf-group>' +
        '<lf-draft id="draft"><pre>Original</pre></lf-draft>',
    ),
  );
  await page.addInitScript(COUNT_ASKS);
  await openPage(page, served.url);
  const asked = await trafficAsked(page);
  await sending(page, "the pick", () => page.locator("#two").click());
  await heard(page, served.baseUrl);
  expect(await trafficAsked(page)).toBe(asked);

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
  const releaseInitial = await takeWaitLease(served.pageDir);
  try {
    await page.addInitScript(COUNT_ASKS);
    await openPage(page, served.baseUrl);
    expect(await startupFreshness.call("listening", page)).toBe(true);
    await heard(page, served.baseUrl);

    const crossed: string[] = [];
    await page.route("**/api/state*", async (route) => {
      if (pagePath(route.request().url()) !== "/api/state" || crossed.length)
        return route.continue();
      const headers = { ...route.request().headers() };
      delete headers["leaf-held-basis"];
      const releaseTemp = await takeWaitLease(served.pageDir);
      let response;
      try {
        response = await route.fetch({ headers });
        const body = (await response.json()) as {
          listening?: boolean;
          reading: string;
        };
        expect(body.listening).toBe(true);
        crossed.push(body.reading);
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

test("status changes coalesce, state reads wait on live news, and recovery passes an unfinished paint", async ({
  browser,
  isolatedSession,
  page,
  serve,
}) => {
  const served = await serve(LONG_PAGE);
  await runLeaf(["page", "claim", served.pageDir], isolatedSession.env);

  // 1. Multiple status updates coalesce behind one in-flight /api/state read.
  await page.addInitScript(COUNT_ASKS);
  await openPage(page, served.url);
  const reads = () =>
    page.evaluate(() => (window as FreshnessWindow).__lfAsked?.state ?? 0);
  const before = await reads();
  const heldCoalesce: Route[] = [];
  const gates = [Promise.withResolvers<Route>(), Promise.withResolvers<Route>()];
  await page.route("**/api/state*", (route) => {
    heldCoalesce.push(route);
    gates[heldCoalesce.length - 1]?.resolve(route);
  });
  const created = JSON.parse(
    await runLeaf(
      [
        "task",
        "create",
        served.pageDir,
        "page",
        "--title",
        "Work on the page",
        "--status",
        "running",
        "--text",
        "first",
      ],
      isolatedSession.env,
    ),
  ) as { id: string };
  const firstCoalesce = await gates[0]!.promise;
  const older = (await (await firstCoalesce.fetch()).json()) as Record<string, unknown>;
  for (const label of ["second", "third"]) {
    await runLeaf(
      ["task", "status", served.pageDir, created.id, "running", "--text", label],
      isolatedSession.env,
    );
  }
  await heard(page, served.baseUrl);
  expect(await reads()).toBe(before + 1);
  await firstCoalesce.fulfill({ json: older });
  const trailing = await gates[1]!.promise;
  await trailing.fulfill({ json: await (await trailing.fetch()).json() });
  await expect(panelField(page)).toHaveAttribute("placeholder", /third/);
  await ranItsClock(page);
  expect(await reads()).toBe(before + 2);
  await page.unroute("**/api/state*");

  // 2. A slow state read waits while news stands, then goes offline when news fails.
  const slowPage = await browser.newPage();
  await slowPage.addInitScript(COUNT_ASKS + HELD_BOUNDS);
  await openPage(slowPage, served.url);
  await openThreads(slowPage);
  const heldSlow: Route[] = [];
  await slowPage.route("**/api/state*", (route) => {
    heldSlow.push(route);
  });
  served.appendEvent({ kind: "comment", author: "user", revision: 1, text: "Slow." });
  await expect.poll(() => heldSlow.length).toBeGreaterThanOrEqual(1);
  expect(
    await slowPage.evaluate(
      (ms) => (window as FreshnessWindow).__lfOutlast?.(ms),
      40_000,
    ),
  ).toEqual([]);
  await heldSlow[0]!.continue();
  await expectPreviewWords(
    slowPage.locator(".lf-fp-joined .lf-thread-news"),
    "1 new thread",
  );

  served.appendEvent({ kind: "comment", author: "user", revision: 1, text: "Gone." });
  await expect.poll(() => heldSlow.length).toBeGreaterThanOrEqual(2);
  await slowPage.route("**/api/news*", refuse);
  await setVisibility(slowPage, "hidden");
  await setVisibility(slowPage, "visible");
  await expect(panelField(slowPage)).toHaveAttribute("placeholder", OFFLINE);
  await slowPage.unroute("**/api/state*");
  for (const route of heldSlow.slice(1)) await route.continue().catch(() => {});

  // 3. An unfinished widget paint does not block recovery once /api/state answers again.
  const recoveryPage = await browser.newPage();
  await openPage(recoveryPage, served.url);
  await startupFreshness.call("drawUnfinishedPaint", recoveryPage);
  await recoveryPage.route("**/api/state*", (route) =>
    route.fulfill({ status: 503, body: "" }),
  );
  served.nudge();
  await expect(panelField(recoveryPage)).toHaveAttribute("placeholder", OFFLINE);
  await startupFreshness.waitFor("paintedTimes", recoveryPage, [2], {
    polling: PROBE_POLL_MS,
  });
  await recoveryPage.unroute("**/api/state*");
  await Promise.all([
    recoveryPage.waitForRequest("**/api/state*"),
    Promise.resolve(served.nudge()),
  ]);
  await told(recoveryPage);
  await expect(panelField(recoveryPage)).not.toHaveAttribute("placeholder", OFFLINE);
  await consumeBrowserErrors(recoveryPage, httpErrorConsole(503));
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
      served.appendEvent({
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
    served.appendEvent({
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
    { lost: "runtime/base/rendering.js", fails: "once" as const },
    { lost: "runtime/base/rendering.js", fails: "every time" as const },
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
      else if (documents.length > 1 && req.url().includes("/registry.json"))
        rounds.push(req.url());
    });
    const lose = (route: Route) => {
      if (failed.length > 0 && fails === "once") return route.continue();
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
      expect(failed).toHaveLength(1);
    } else {
      await expect(
        retryPage.getByText("Leaf couldn't start. Reload to try again."),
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
        "page/widgets/lf-failing-clock-probe.js": widgetFixture(
          "failing-clock-probe.js",
        ),
      },
    },
  );
  await openPage(page, served.url);
  await page.evaluate(() => {
    (window as FreshnessWindow).__clockFail = true;
  });
  await page.route("**/api/state*", async (route) => {
    const response = await route.fetch();
    const body = (await response.json()) as Record<string, unknown>;
    body["now"] = "2030-01-01T00:00:00Z";
    await route.fulfill({ response, json: body });
  });
  try {
    const before = await page.locator("body").getAttribute("data-lf-reading");
    served.nudge();
    await page.waitForFunction(
      (prev) => document.body.getAttribute("data-lf-reading") !== prev,
      before,
    );
    await expect(page.locator("body")).toHaveAttribute("data-lf-presented", "1");
    await expect(panelField(page)).not.toHaveAttribute("placeholder", OFFLINE);
  } finally {
    await page.unroute("**/api/state*");
  }
  await consumeBrowserErrors(page, "clock selector threw on calibration");
});
