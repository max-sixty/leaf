/** A tab finds its server again after the server restarts, refuses another page served
 *  at its port, preserves user work after its session ends, and revalidates pages
 *  reopened from the browser's store. */
import { spawn } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import type { Route } from "playwright/test";
import {
  openThreads,
  overPlainHttp,
  pageComment,
  panelField,
  writeField,
} from "../harness/actions.ts";
import { expect, test as base } from "../harness/fixtures.ts";
import { QUESTION_PAGE } from "../harness/pages.ts";
import {
  LONG_PAGE,
  runLeaf,
  type ServeFixture,
  startServer,
} from "../harness/serve.ts";
import {
  compareWith,
  openPage,
  panelView,
  refuse,
  roundTrip,
  told,
  waitUntilReady,
} from "../harness/waits.ts";
import { consumeBrowserErrors, drainBrowserErrors } from "../harness/watches.ts";
import { claimPage } from "./margin/helpers.ts";
import { expectPanelSays } from "./projection/helpers.ts";
import { pagePath, setVisibility } from "./startup/helpers.ts";

type RestartableServe = ServeFixture & {
  restartAt(
    pageDir: string,
    port: number,
  ): Promise<{ readonly baseUrl: string; stop(): Promise<void> }>;
};

/** Extend `serve` so restarted servers stop AFTER `watchedBrowser` drains watches. */
const test = base.extend<{ serve: RestartableServe }>({
  serve: async ({ isolatedSession, serve }, use) => {
    const extraStops: Array<() => Promise<void>> = [];
    const extended: RestartableServe = Object.assign(serve, {
      async restartAt(pageDir: string, port: number) {
        const started = await startServer(
          pageDir,
          isolatedSession.env,
          "persistent",
          port,
        );
        extraStops.push(started.stop);
        return started;
      },
    });
    try {
      await use(extended);
    } finally {
      for (const stop of extraStops.slice().reverse()) await stop();
    }
  },
});

test.use({ watchShifts: false });

function allFilesUnder(dir: string): string[] {
  return fs.readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const full = path.join(dir, entry.name);
    return entry.isDirectory() ? allFilesUnder(full) : entry.isFile() ? [full] : [];
  });
}

test("a page hears again when its server comes back", async ({
  isolatedSession,
  page,
  serve,
}) => {
  const served = await serve(LONG_PAGE, { lifetime: "persistent" });
  await claimPage(served.pageDir, isolatedSession.env);
  await openPage(page, served.url);

  const status = page.locator(".lf-fp-icon");
  const offline = /Page offline/;
  const port = Number(new URL(served.baseUrl).port);
  await served.stop();
  await expect(status).toHaveAttribute("aria-label", offline);

  await serve.restartAt(served.pageDir, port);
  served.appendEvent({ kind: "comment", author: "user", revision: 1, text: "Back." });
  await told(page);
  await expect(status).not.toHaveAttribute("aria-label", offline);
  await openThreads(page);
  await expect(page.locator(".lf-fp-thread", { hasText: "Back." })).toHaveCount(1);
  await consumeBrowserErrors(page, { chromiumOnly: true, text: "net::ERR" });
});

test(
  "a page that owes a reload onto an updated Leaf outlasts its server and reloads once it is back",
  { tag: ["@firefox", "@webkit"] },
  async ({ isolatedSession, page, serve }) => {
    const served = await serve(LONG_PAGE, { lifetime: "persistent" });
    await claimPage(served.pageDir, isolatedSession.env);
    await openPage(page, served.url);
    const box = await pageComment(page);
    await page.keyboard.type("Words begun before the update");
    await page.clock.install();
    const opened = await page.evaluate(() => performance.timeOrigin);

    // Every answer names another runtime until the page loads again.
    let updated = true;
    page.on("request", (request) => {
      if (request.isNavigationRequest()) updated = false;
    });
    const anotherLeaf = async (route: Route) => {
      if (!updated) return route.fallback();
      const response = await route.fetch().catch(() => null);
      if (!response) return refuse(route);
      return route.fulfill({
        response,
        headers: { ...response.headers(), "Leaf-Runtime": "0123456789abcdef" },
      });
    };
    await page.route(/\/api\/state|\/registry\.json$/, anotherLeaf);
    await served.postEvent({ kind: "comment", revision: 1, text: "Wake." });
    const ready = page.locator('.lf-fp-peek[data-lf-shown][data-lf-kind="ready"]');
    await expect(ready).toHaveCount(0);
    await page.clock.fastForward(4000);
    await expect(ready).toContainText("Leaf updated");

    const port = Number(new URL(served.baseUrl).port);
    await served.stop();
    await page.keyboard.press("Escape");
    await expect(ready).toHaveCount(0);
    await expect(page.locator(".lf-fp-icon")).toHaveAttribute(
      "aria-label",
      /Page offline/,
    );
    expect(await page.evaluate(() => performance.timeOrigin)).toBe(opened);

    const reloaded = page.waitForEvent("load");
    await serve.restartAt(served.pageDir, port);
    await reloaded;
    await waitUntilReady(page);
    await expect(box).toHaveJSProperty("value", "Words begun before the update");
    drainBrowserErrors(page, "net::ERR", "Could not connect", "Connection reset");
  },
);

test("a page on another machine says when the tab itself is offline", async ({
  browser,
  isolatedSession,
  serve,
}) => {
  const served = await serve(LONG_PAGE, { lifetime: "persistent" });
  await claimPage(served.pageDir, isolatedSession.env);
  const { context, url } = await overPlainHttp(browser, served.url);
  try {
    const page = await openPage(await context.newPage(), url);
    const status = page.locator(".lf-fp-icon");
    const port = Number(new URL(served.baseUrl).port);
    await context.setOffline(true);
    await served.stop();
    await expect(status).toHaveAttribute("aria-label", /You’re offline/);

    // Back on the network with the server still gone, it's the page that is offline.
    await context.setOffline(false);
    await expect(status).toHaveAttribute(
      "aria-label",
      /Page offline — ask Claude to bring it back/,
    );

    await serve.restartAt(served.pageDir, port);
    await expect(status).not.toHaveAttribute("aria-label", /offline/);
    await page.close();
    drainBrowserErrors(page, { chromiumOnly: true, text: "net::ERR" });
  } finally {
    await context.close();
  }
});

test("a tab keeps its words from another page served at its address", async ({
  page,
  serve,
}) => {
  const comments = async (
    readEvents: () => Promise<readonly Record<string, unknown>[]>,
  ) =>
    (await readEvents())
      .filter((e) => e["kind"] === "comment")
      .map((e) => String(e["text"]));
  const twoVersions = async (markup: string) => {
    const served = await serve(markup, { lifetime: "persistent" });
    await served.publish(2, markup.replace("</main>", "<p>Later.</p></main>"), "two");
    return served;
  };

  const first = await twoVersions(LONG_PAGE);
  const port = Number(new URL(first.baseUrl).port);
  await openPage(page, first.baseUrl);
  await first.stop();
  const second = await twoVersions(QUESTION_PAGE);
  await second.stop();

  const words = "For the first page.";
  await page.evaluate(() => document.title);
  const answers: Array<readonly [string, number]> = [];
  page.on("response", (answer) => {
    const type = answer.request().resourceType();
    const pathname = new URL(answer.url()).pathname;
    if ((type === "fetch" || type === "xhr") && pathname !== "/favicon.ico")
      answers.push([pathname, answer.status()]);
  });
  const answered = (expectedPath: string, holding = "") =>
    page.waitForResponse(
      (a) =>
        pagePath(a.url()) === expectedPath &&
        (a.request().postData() ?? "").includes(holding),
    );

  const [other] = await Promise.all([
    serve.restartAt(second.pageDir, port),
    answered("/api/state"),
  ]);
  await Promise.all([
    answered("/api/interaction", words),
    writeField(await pageComment(page), words),
  ]);
  await Promise.all([
    answered("/api/event", words),
    page.keyboard.press("ControlOrMeta+Enter"),
  ]);
  await compareWith(page, 1);
  await expectPanelSays(page, "v1 not loaded");
  expect(answers.filter(([, status]) => status !== 409)).toEqual([]);
  expect(
    allFilesUnder(second.pageDir).filter((f) =>
      fs.readFileSync(f).includes(Buffer.from(words)),
    ),
  ).toEqual([]);
  await expect(page.locator(".lf-fp-icon")).toHaveAttribute(
    "aria-label",
    /Hit a problem/,
  );

  await other.stop();
  await serve.restartAt(first.pageDir, port);
  await expect
    .poll(async () => comments(() => first.readEvents()), {
      message: "the comment never reached its own page",
    })
    .toEqual([words]);
  expect(await comments(() => second.readEvents())).toEqual([]);
  await told(page);
  await consumeBrowserErrors(
    page,
    { chromiumOnly: true, text: "Failed to load resource" },
    "Leaf interaction log rejected",
  );
});

for (const watched of [true, false] as const) {
  test(`a page whose session ended keeps what the user did (${watched ? "watched" : "hidden"})`, async ({
    isolatedSession,
    page,
    serve,
  }) => {
    const served = await serve(QUESTION_PAGE, { lifetime: "persistent" });
    const dummy = spawn(process.execPath, ["-e", "setTimeout(() => {}, 300000)"], {
      stdio: "ignore",
    });
    const exited = new Promise<void>((resolve) => dummy.once("exit", () => resolve()));
    try {
      await claimPage(served.pageDir, {
        ...isolatedSession.env,
        CLAUDE_CODE_SESSION_ID: `s-ended-${watched}`,
        CLAUDE_PID: String(dummy.pid!),
        LEAF_DELIVERS: String(dummy.pid!),
      });
      await openPage(page, served.url);
      const port = Number(new URL(served.baseUrl).port);
      if (!watched) await setVisibility(page, "hidden");
      dummy.kill("SIGKILL");
      await exited;
      if (watched) {
        await told(page);
        await expect(panelField(page)).toHaveAttribute("placeholder", /^No agent\b/);
      }
      await served.stop();
      if (!watched) await setVisibility(page, "visible");

      const offline = /Page offline — ask Claude to bring it back/;
      const icon = page.locator(".lf-fp-icon");
      await expect(icon).toHaveAttribute("aria-label", offline);
      await page.locator("#br-steel .lf-pick").click();
      await expectPanelSays(page, "Waiting to send");
      expect(
        await page.evaluate(() =>
          dispatchEvent(new Event("beforeunload", { cancelable: true })),
        ),
      ).toBe(false);

      await writeField(await pageComment(page), "Sent while the page was closed.");
      await page.keyboard.press("ControlOrMeta+Enter");
      await expect(page.locator(`${panelView("thread")} .lf-msg-sending`)).toHaveText(
        "Waiting to send",
      );
      await expect(page.locator(".lf-thread-name-pending")).toHaveCount(0);
      await expect(icon).toHaveAttribute("aria-label", offline);
      await expect(page.locator(".lf-fp-error-dot[data-lf-shown]")).toHaveCount(0);

      await serve.restartAt(served.pageDir, port);
      await expect
        .poll(async () =>
          (await served.readEvents())
            .map((e) => e.kind)
            .filter((k) => k === "action" || k === "comment"),
        )
        .toEqual(["action", "comment"]);
      await expect(icon).not.toHaveAttribute("aria-label", offline);
      await consumeBrowserErrors(page, { chromiumOnly: true, text: "net::ERR" });
    } finally {
      dummy.kill("SIGKILL");
    }
  });
}

test("a page reopened from the browser's store waits for its server", async ({
  browser,
  browserName,
  serve,
}) => {
  test.skip(browserName !== "chromium", "tests Chromium's HTTP cache restore path");
  const served = await serve(QUESTION_PAGE, { lifetime: "persistent" });
  // Any route (page.route or an inPage helper) turns the browser's store off.
  const page = await browser.newPage();
  await page.goto(served.baseUrl, { waitUntil: "load" });
  // The first load's address held the page's key, which its entry in the history doesn't.
  await page.reload({ waitUntil: "load" });
  await waitUntilReady(page);
  await page.locator("#br-steel .lf-pick").click();
  await roundTrip(page);
  await page.goto("about:blank");

  const port = Number(new URL(served.baseUrl).port);
  await served.stop();
  await page.goBack({ waitUntil: "load" });
  const offline = /Not up to date/;
  const icon = page.locator(".lf-fp-icon");
  await expect(icon).toHaveAttribute("aria-label", offline);
  await page.locator("#br-cedar .lf-pick").dispatchEvent("click");
  await expect(page.locator('#bracket .lf-pick[aria-checked="true"]')).toHaveCount(0);

  await serve.restartAt(served.pageDir, port);
  await expect(icon).not.toHaveAttribute("aria-label", offline);
  await expect(page.locator("#br-steel .lf-pick")).toHaveAttribute(
    "aria-checked",
    "true",
  );
  expect(
    (await served.readEvents())
      .filter((e) => e.kind === "action")
      .map((e) => (e["detail"] as { value: unknown }).value),
  ).toEqual([["br-steel"]]);
  await consumeBrowserErrors(page, { chromiumOnly: true, text: "net::ERR" });
});

test("a page reopened from the browser's store shows its open thread", async ({
  browser,
  serve,
}) => {
  const words = "Which steel is this?";
  const served = await serve(QUESTION_PAGE);
  const root = served.appendEvent({
    kind: "comment",
    author: "user",
    revision: 1,
    text: words,
  }).id;
  const page = await browser.newPage();
  await page.goto(served.baseUrl, { waitUntil: "load" });
  await page.goto(`${page.url()}?thread=${root}`, { waitUntil: "load" });
  const thread = page.locator(".lf-msg", { hasText: words });
  await expect(thread).toBeVisible();
  await page.goto("about:blank");

  await page.goBack({ waitUntil: "load" });
  await waitUntilReady(page);
  expect(
    await page.evaluate(
      () =>
        (
          performance.getEntriesByType(
            "navigation",
          )[0] as PerformanceNavigationTiming & { deliveryType?: string }
        ).deliveryType,
    ),
  ).toBe("cache");
  await expect(thread).toBeVisible();
  await expect(page.locator(".lf-fp-error-dot[data-lf-shown]")).toHaveCount(0);
});

for (const [label, script] of [
  ["plain", ""],
  ["scripted", "<script>window.revised = true</script>"],
] as const) {
  test(`a page reopened from the browser's store takes the revision since (${label})`, async ({
    browser,
    isolatedSession,
    serve,
  }) => {
    const served = await serve(QUESTION_PAGE);
    // Any route (page.route or an inPage helper) turns the browser's store off.
    const page = await browser.newPage();
    await page.goto(served.baseUrl, { waitUntil: "load" });
    await page.reload({ waitUntil: "load" });
    await waitUntilReady(page);
    await page.goto("about:blank");

    const sourcePath = path.join(served.pageDir, "index.html");
    fs.writeFileSync(
      sourcePath,
      fs
        .readFileSync(sourcePath, "utf8")
        .replace("</head>", `${script}</head>`)
        .replace("<h1", '<p id="since">Freshly revised.</p><h1'),
      "utf8",
    );
    const activated = JSON.parse(
      await runLeaf(["page", "state", served.pageDir], isolatedSession.env),
    ) as {
      source: { error: unknown };
    };
    expect(activated.source.error).toBeNull();

    await page.goBack({ waitUntil: "load" });
    await expect(page.locator("#since")).toBeVisible();
    await waitUntilReady(page);
    await page.locator("#br-steel .lf-pick").click();
    await roundTrip(page);
    await expect(page.locator("#br-steel .lf-pick")).toHaveAttribute(
      "aria-checked",
      "true",
    );
  });
}
