/** A changed data file reaches the open page: by a reload where the page's code read it
 *  only as it loaded, and with the page left as the user has it where nothing on the page
 *  read it, or where the code reads it again by itself. */
import fs from "node:fs";
import path from "node:path";
import { expect, test } from "../../harness/fixtures.ts";
import { leafPage } from "../../harness/serve.ts";
import { openPage, told } from "../../harness/waits.ts";

const TAGS = { tag: ["@firefox", "@webkit"] };
const READ = `const read = async () => {
  const words = await (await fetch("/page/words.json")).json();
  const shown = document.getElementById("words");
  if (shown.textContent !== words) shown.textContent = words;
};
await read();`;
const SOURCE = leafPage(
  "Words",
  `<h1>Words</h1><p id="words"></p>
<iframe id="a" src="/page/a/form.html"></iframe><iframe id="b" src="/page/b/form.html"></iframe>`,
  {
    head:
      "<style>#words { height: 2em }</style>" +
      '<script type="module" src="/page/words.js"></script>',
  },
);
const form =
  "<!doctype html><input><script>fetch('rows.json').catch(() => {})</script>";
const files = (script: string) => ({
  "page/words.js": script,
  "page/words.json": '"Dark"',
  "page/a/form.html": form,
  "page/a/rows.json": "[1]",
  "page/b/form.html": form,
  "page/b/rows.json": "[1]",
});

test(
  "a page that read a data file once shows its change",
  TAGS,
  async ({ page, serve }) => {
    const served = await serve(SOURCE, { files: files(READ) });
    await openPage(page, served.baseUrl);
    await expect(page.locator("#words")).toHaveText("Dark");
    fs.writeFileSync(path.join(served.pageDir, "page/words.json"), '"Deep shadows"');
    await expect(page.locator("#words")).toHaveText("Deep shadows");
  },
);

test(
  "a page that keeps reading a data file stays open as it changes",
  TAGS,
  async ({ page, serve }) => {
    const served = await serve(SOURCE, {
      files: files(`${READ}\nsetInterval(read, 200);`),
    });
    let reads = 0;
    page.on("request", (request) => {
      if (request.url().includes("/page/words.json")) reads++;
    });
    await openPage(page, served.baseUrl);
    const typed = page.frameLocator("#a").locator("input");
    await typed.fill("typed");
    await expect.poll(() => reads).toBeGreaterThan(5);
    for (const words of ["Half done", "Done"]) {
      fs.writeFileSync(
        path.join(served.pageDir, "page/words.json"),
        JSON.stringify(words),
      );
      await expect(page.locator("#words")).toHaveText(words);
      await told(page);
    }
    await expect(typed).toHaveValue("typed");
  },
);

test(
  "words typed in a preview survive a change to another's data",
  TAGS,
  async ({ page, serve }) => {
    const served = await serve(SOURCE, { files: files(READ) });
    await openPage(page, served.baseUrl);
    const typed = page.frameLocator("#b").locator("input");
    await typed.fill("typed");
    fs.writeFileSync(path.join(served.pageDir, "page/a/rows.json"), "[2]");
    await told(page);
    await expect(typed).toHaveValue("typed");
  },
);
