/** What the harness's page watch records as a problem, and what it doesn't. */
import { expect, test } from "../../harness/fixtures.ts";
import { leafPage, LONG_PAGE } from "../../harness/serve.ts";
import { openPage } from "../../harness/waits.ts";
import { consumeBrowserErrors, takeBrowserErrors } from "../../harness/watches.ts";

test.use({ watchShifts: false });

const RESIZE_NOTICE = `dispatchEvent(new ErrorEvent("error", {
  message: "ResizeObserver loop completed with undelivered notifications.",
}));`;

/** A page script that runs `every` on each load, and `first` on the first alone. */
const onLoads = (every: string, first: string) => `
addEventListener("DOMContentLoaded", () => {
  const seen = Number(sessionStorage.getItem("lf-test-resize-loads") || 0);
  sessionStorage.setItem("lf-test-resize-loads", String(seen + 1));
  ${every}
  if (seen === 0) { ${first} }
});`;

test("an authored message that imitates a failed request stays a console error", async ({
  page,
}) => {
  const text =
    "Failed to load resource: the server responded with a status of 404 (Not Found)";
  await page.evaluate(
    `console.error(${JSON.stringify(text)})\n//# sourceURL=http://page/author.js`,
  );
  expect(await consumeBrowserErrors(page, text)).toEqual([
    { code: "console-error", at: "", values: { text, url: "http://page/author.js" } },
  ]);
});

// Firefox says a module import failed to load where a reload cut it off, which fails no
// user. An import the browser could not complete is still a problem.
test(
  "a module import a navigation cuts off is no problem",
  { tag: "@firefox" },
  async ({ browserName, page, serve }) => {
    test.skip(browserName !== "firefox", "only Firefox reports a cut-off import");
    await openPage(page, (await serve(leafPage("Cut off", "<p>Words.</p>"))).url);
    const load = (path: string) =>
      page.evaluate((path) => {
        const boot = document.querySelector<HTMLElement>("script[data-lf-entry]")!
          .dataset["lfEntry"]!;
        import(new URL(path, new URL(boot, location.href)).href).catch(() => {});
      }, path);
    // A module the page hasn't loaded, left unanswered, so the reload cuts it off.
    const held = "runtime/validation.js?cut-off";
    await page.route(
      (url) => url.href.endsWith(held),
      () => {},
      { times: 1 },
    );
    const asked = page.waitForRequest((request) => request.url().endsWith(held));
    await load(held);
    await asked;
    await page.reload();
    await page.route("**/runtime/not-served.js", (route) => route.abort(), {
      times: 1,
    });
    await load("runtime/not-served.js");
    const problems = await consumeBrowserErrors(page, "Loading failed for the module");
    expect(problems).toHaveLength(1);
    expect(problems[0]!.values["text"]).toContain("not-served.js");
  },
);

// A navigation that raised a ResizeObserver notice is made again to confirm it.
test("a notice one load raised is forgiven, and one after it is not", async ({
  page,
  serve,
}) => {
  await page.addInitScript(onLoads("", RESIZE_NOTICE));
  await openPage(page, (await serve(LONG_PAGE)).url);
  await page.evaluate(RESIZE_NOTICE);
  expect(takeBrowserErrors(page)).toEqual([
    {
      code: "resize-loop",
      at: "",
      values: {
        text: "ResizeObserver loop completed with undelivered notifications.",
      },
    },
  ]);
});

test("a problem both the load and its confirmation raise counts once", async ({
  page,
  serve,
}) => {
  await page.addInitScript(
    onLoads(
      'console.error("raised on every load");',
      `console.error("raised on the first load"); ${RESIZE_NOTICE}`,
    ),
  );
  await openPage(page, (await serve(LONG_PAGE)).url);
  expect(
    takeBrowserErrors(page)
      .map((e) => e.values["text"])
      .sort(),
  ).toEqual(["raised on every load", "raised on the first load"]);
});

test("a notice that recurs on the confirming load is reported", async ({
  page,
  serve,
}) => {
  await page.addInitScript(onLoads(RESIZE_NOTICE, ""));
  await openPage(page, (await serve(LONG_PAGE)).url);
  expect(
    takeBrowserErrors(page).map((e) => [e.code, e.values["confirmation"]]),
  ).toEqual([["resize-loop", "recurred"]]);
});
