/** Code that a page's own scripts start on the document's events. Leaf runs the scripts
 *  after both events have passed (browser/runtime/records/leaf-root.ts). */
import { expect, test } from "../../harness/fixtures.ts";
import { leafPage } from "../../harness/serve.ts";
import { openPage } from "../../harness/waits.ts";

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

test("a page's scripts hear the document's own events once each", async ({
  page,
  serve,
}) => {
  const served = await serve(
    leafPage("Starts on load", "<p>Words.</p>", { head: HEAD }),
  );
  await openPage(page, served.url);
  await expect
    .poll(() => page.evaluate(() => Reflect.get(window, "heard")))
    .toEqual([
      "parsed",
      "parsed, on the window",
      "loaded",
      "onload",
      "a module that waited",
    ]);
});
