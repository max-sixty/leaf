/** Non-vacuous proof that the TypeScript Playwright watch harness actually catches
 *  console errors, uncaught exceptions, and `write_watch.js` findings, fails teardown
 *  when left unconsumed, and allows expected faults to be consumed cleanly. */
import { expect, test } from "../harness/fixtures.ts";
import { consumeBrowserErrors, createWatchedBrowser } from "../harness/watches.ts";

const PLAIN_DOC = `data:text/html,${encodeURIComponent(
  '<!doctype html><html lang="en"><head><title>watch-check</title></head><body><div id="box" data-same="1">hello</div></body></html>',
)}`;

test("watches catch and consume console errors, page exceptions, and unchanged writes", async ({
  watchedBrowser,
}) => {
  const page = await watchedBrowser.newPage();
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
  browser,
}) => {
  const watched = createWatchedBrowser(browser, {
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
