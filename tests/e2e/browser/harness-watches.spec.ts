/** Non-vacuous proof that every page/context creation path (`page`,
 *  `page.context().newPage()`, `browser.newContext()`, `browser.newPage()`) is
 *  watched, catches console errors, page exceptions, and `write_watch.js` findings,
 *  fails teardown when left unconsumed, closes contexts cleanly, and keeps
 *  `/__lf_in_page/` working across catch-all routes and `page.unrouteAll()`. */
import type * as Keyboard from "../../in_page/keyboard.ts";
import type * as Landing from "../../in_page/landing.ts";
import type * as PanelMotion from "../../in_page/panel_motion.ts";
import { expect, test } from "../harness/fixtures.ts";
import { inPage } from "../harness/in-page.ts";
import { leafPage } from "../harness/serve.ts";
import { rendered, waitUntilReady } from "../harness/waits.ts";
import {
  bindWatchedBrowser,
  consumeBrowserErrors,
  createWatchedBrowser,
  wrapWorkerBrowser,
} from "../harness/watches.ts";

const landing = inPage<typeof Landing>("tests/in_page/landing.js");
const keyboard = inPage<typeof Keyboard>("tests/in_page/keyboard.js");
const panelMotion = inPage<typeof PanelMotion>("tests/in_page/panel_motion.js");

const PLAIN_DOC = `data:text/html,${encodeURIComponent(
  '<!doctype html><html lang="en"><head><title>watch-check</title></head><body><div id="box" data-same="1">hello</div></body></html>',
)}`;

const SIMPLE_PAGE = leafPage(
  "harness check",
  `<h1 id="h">Harness check</h1><p id="p">One paragraph.</p>`,
);

test("default page fixture watches console errors, page exceptions, and unchanged writes", async ({
  page,
}) => {
  await page.goto(PLAIN_DOC);

  await page.evaluate(() => {
    console.error("injected-console-failure");
  });
  const consoleProblems = await consumeBrowserErrors(page, "injected-console-failure");
  expect(consoleProblems).toHaveLength(1);
  expect(consoleProblems[0]?.code).toBe("console-error");

  await page.evaluate(() => {
    setTimeout(() => {
      throw new Error("injected-uncaught-exception");
    }, 0);
  });
  const exceptionProblems = await consumeBrowserErrors(page, {
    code: "page-exception",
  });
  expect(exceptionProblems).toHaveLength(1);

  await page.evaluate(() => {
    const box = document.getElementById("box");
    if (!box) throw new Error("missing #box");
    box.setAttribute("data-same", "1");
  });
  const writeProblems = await consumeBrowserErrors(page, {
    code: "unchanged-write",
    what: "data-same",
    node: ["div#box"],
  });
  expect(writeProblems).toHaveLength(1);
});

test("teardown fails when an injected console error or watch finding is left unconsumed", async ({
  watchedBrowser,
}) => {
  const watched = createWatchedBrowser(watchedBrowser.unwatched, {
    watchShifts: false,
    cpuThrottle: null,
  });
  const page = await watched.newPage();
  await page.goto(PLAIN_DOC);
  await page.evaluate(() => {
    console.error("unconsumed-console-error");
    document.getElementById("box")?.setAttribute("data-same", "1");
  });

  await expect(watched.finish({ drainWatches: true })).rejects.toThrow(
    /unconsumed-console-error[\s\S]*unchanged-write/,
  );
});

test("teardown fails where Leaf leaves words side by side on different baselines", async ({
  watchedBrowser,
  serve,
}) => {
  const served = await serve(SIMPLE_PAGE);
  const row = (id: string, align: string, words: string) =>
    `<div id="${id}" class="lf-ui ${id}" style="display: flex; gap: 8px; width: 300px; align-items: ${align}">` +
    `<span style="font-size: 20px">Name</span>${words}</div>`;
  const small = '<span style="font-size: 12px">now</span>';
  const badge = '<b style="font-size: 12px; background: #ccc">3</b>';
  const lines = '<span style="font-size: 12px">one<br>two</span>';
  for (const [rows, problem] of [
    [row("centered", "center", small), /baseline-split at div\.lf-ui\.centered\]/],
    [
      row("level", "baseline", small) +
        row("badge", "center", badge) +
        row("lines", "center", lines),
      null,
    ],
  ] as const) {
    const watched = createWatchedBrowser(watchedBrowser.unwatched, {
      watchShifts: false,
      cpuThrottle: null,
    });
    const page = await watched.newPage();
    await page.goto(served.url);
    await waitUntilReady(page);
    await page.evaluate((html) => {
      document.querySelector("h1")?.insertAdjacentHTML("afterend", html);
    }, rows);
    const finished = expect(watched.finish({ drainWatches: true }));
    await (problem
      ? finished.rejects.toThrow(problem)
      : finished.resolves.toBe(undefined));
  }
});

test("secondary pages and direct browser.newContext/newPage paths are watched and closed", async ({
  browser,
  page,
  watchedBrowser,
}) => {
  const sibling = await page.context().newPage();
  await sibling.goto(PLAIN_DOC);
  await sibling.evaluate(() => {
    console.error("sibling-console-error");
    document.getElementById("box")?.setAttribute("data-same", "1");
  });
  const siblingProblems = await consumeBrowserErrors(sibling, "sibling-console-error", {
    code: "unchanged-write",
    what: "data-same",
    node: ["div#box"],
  });
  expect(siblingProblems).toHaveLength(2);

  const directContext = await browser.newContext();
  const directContextPage = await directContext.newPage();
  await directContextPage.goto(PLAIN_DOC);
  await directContextPage.evaluate(() => {
    console.error("direct-context-console-error");
  });
  const directContextProblems = await consumeBrowserErrors(
    directContextPage,
    "direct-context-console-error",
  );
  expect(directContextProblems).toHaveLength(1);

  const directPage = await browser.newPage();
  await directPage.goto(PLAIN_DOC);
  await directPage.evaluate(() => {
    console.error("direct-page-console-error");
  });
  const directPageProblems = await consumeBrowserErrors(
    directPage,
    "direct-page-console-error",
  );
  expect(directPageProblems).toHaveLength(1);

  // Verify unconsumed errors from `page.context().newPage()`, `browser.newContext()`,
  // and `browser.newPage()` all fail teardown and that teardown closes every context.
  const wrapped = wrapWorkerBrowser(watchedBrowser.unwatched);
  const { watched: isolated, unbind } = bindWatchedBrowser(wrapped, {
    watchShifts: false,
    cpuThrottle: null,
  });
  const beforeContexts = watchedBrowser.unwatched.contexts().length;
  const first = await wrapped.newPage();
  const second = await first.context().newPage();
  const extraContext = await wrapped.newContext();
  const third = await extraContext.newPage();
  expect(watchedBrowser.unwatched.contexts().length).toBe(beforeContexts + 2);

  await second.goto(PLAIN_DOC);
  await second.evaluate(() => {
    console.error("unconsumed-sibling-error");
  });
  await third.goto(PLAIN_DOC);
  await third.evaluate(() => {
    console.error("unconsumed-direct-context-error");
  });
  unbind();
  await expect(isolated.finish({ drainWatches: true })).rejects.toThrow(
    /unconsumed-sibling-error[\s\S]*unconsumed-direct-context-error/,
  );
  expect(watchedBrowser.unwatched.contexts().length).toBe(beforeContexts);
});

test("inPage survives catch-all routes and unrouteAll on a default watched page", async ({
  page,
  serve,
}) => {
  const served = await serve(SIMPLE_PAGE);
  await page.goto(served.url);
  await waitUntilReady(page);
  await rendered(page);

  const first = await landing.call("band", page);
  expect(first.bottom).toBeGreaterThan(first.top);

  const shadowed: string[] = [];
  await page.route("**/*", (route) => {
    if (route.request().url().includes("/__lf_in_page/")) {
      shadowed.push(route.request().url());
    }
    return route.continue();
  });
  // Load a distinct module so the browser issues a fresh network request.
  const commands = await keyboard.call("availableCommands", page);
  expect(commands["command.reference.open"]).toContain("?");
  expect(shadowed).toEqual([]);

  await page.unrouteAll();
  // Concurrent route registration on an unarmed page preserves Playwright LIFO order.
  const order: string[] = [];
  await Promise.all([
    page.route("**/favicon.ico?lf-order-check", (route) => {
      order.push("first");
      return route.fulfill({ status: 204 });
    }),
    page.route("**/favicon.ico?lf-order-check", (route) => {
      order.push("second");
      return route.fallback();
    }),
  ]);
  await page.evaluate(() =>
    fetch("/favicon.ico?lf-order-check", { cache: "no-store" }),
  );
  expect(order).toEqual(["second", "first"]);
  // Load a third distinct module to verify route re-installation after unrouteAll.
  const settled = await panelMotion.call("settled", page, false, null);
  expect(settled).toBe(true);
});
