/** Code that a page's own scripts start on the document's events, which have usually
 *  passed when Leaf runs the scripts (browser/runtime/records/leaf-root.ts). */
import type { Page } from "playwright/test";
import { expect, test } from "../../harness/fixtures.ts";
import { leafPage } from "../../harness/serve.ts";
import { openPage, waitUntilReady } from "../../harness/waits.ts";

const HEAD = `<script>
  window.heard = [];
  const says = (word) => () => window.heard.push(word);
  document.addEventListener("DOMContentLoaded", says("parsed"));
  addEventListener("DOMContentLoaded", says("parsed, on the window"));
  addEventListener("load", says("loaded"));
</script>
<script>window.onload = () => window.heard.push("onload");</script>
<script type="module">
  await new Promise((done) => addEventListener("load", done, { once: true }));
  window.heard.push("a module that waited");
</script>`;

const heard = (page: Page) => page.evaluate(() => Reflect.get(window, "heard"));

test("a page's scripts hear the document's own events once each", async ({
  page,
  serve,
}) => {
  const served = await serve(
    leafPage("Starts on load", "<p>Words.</p>", { head: HEAD }),
  );
  await openPage(page, served.url);
  expect(await heard(page)).toEqual([
    "parsed",
    "parsed, on the window",
    "loaded",
    "onload",
    "a module that waited",
  ]);
});

test("a page whose file is still on its way hears load once, when it has loaded", async ({
  page,
  serve,
}) => {
  const style = Promise.withResolvers<void>();
  await page.route("**/page/print.css*", async (route) => {
    await style.promise;
    await route.fulfill({ contentType: "text/css", body: "" });
  });
  const served = await serve(
    leafPage("Still loading", "<p>Words.</p>", {
      head: `<link rel="stylesheet" media="print" href="/page/print.css">${HEAD}`,
    }),
    { files: { "page/print.css": "" } },
  );
  await page.goto(served.url, { waitUntil: "domcontentloaded" });
  await expect.poll(() => heard(page)).toEqual(["parsed", "parsed, on the window"]);
  style.resolve();
  await waitUntilReady(page);
  await expect
    .poll(() => heard(page))
    .toEqual([
      "parsed",
      "parsed, on the window",
      "loaded",
      "onload",
      "a module that waited",
    ]);
});
