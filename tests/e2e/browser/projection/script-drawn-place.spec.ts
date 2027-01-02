/** A page whose script fetches its data and then draws it keeps the reader's place as
 *  that script is saved or its data corrected, and a reader who scrolls before it has
 *  drawn stays where they went. */
import fs from "node:fs";
import path from "node:path";
import { expect, test } from "../../harness/fixtures.ts";
import { leafPage } from "../../harness/serve.ts";
import { holdRoutes, openPage, rendered, waitUntilReady } from "../../harness/waits.ts";

const SOURCE = leafPage(
  "Vitals",
  `<h1>Vitals</h1>${"<p>How the ward takes its readings.</p>".repeat(30)}
<section id="vitals"><h2>Readings</h2><table><tbody id="rows"></tbody></table></section>`,
  { head: '<script type="module" src="/page/draw.js"></script>' },
);
const ROWS = JSON.stringify(
  Array.from({ length: 60 }, (_, row) => `Reading ${row}, taken on the ward`),
);
const DRAW = `const rows = await (await fetch("/page/rows.json")).json();
document.getElementById("rows").replaceChildren(
  ...rows.map((words, row) => {
    const line = document.createElement("tr");
    line.id = "row-" + row;
    line.insertCell().textContent = words;
    return line;
  }),
);`;

for (const scrolls of [false, true])
  test(
    scrolls
      ? "a reader who scrolls before the page's script draws stays there"
      : "saving a page's script keeps the place in what it draws",
    { tag: "@firefox" },
    async ({ page, serve }) => {
      const served = await serve(SOURCE, {
        files: { "page/draw.js": DRAW, "page/rows.json": ROWS },
      });
      await openPage(page, served.baseUrl);
      const row = page.locator("#row-30");
      await row.evaluate((line) => line.scrollIntoView({ block: "start" }));
      await rendered(page);
      const top = () => row.evaluate((line) => line.getBoundingClientRect().top);
      const before = await top();

      fs.writeFileSync(path.join(served.pageDir, "page/draw.js"), `${DRAW}\n// Saved.`);
      let reached = 0;
      await holdRoutes(page, "**/page/rows.json*", async (held) => {
        await served.publish(2, SOURCE, "Saved the script");
        await held;
        await waitUntilReady(page);
        if (!scrolls) return;
        await page.mouse.move(300, 300);
        await page.mouse.wheel(0, -200);
        await rendered(page);
        reached = await page.evaluate(() => scrollY);
      });
      await expect(row).toBeAttached();
      await rendered(page);
      if (scrolls) expect(await page.evaluate(() => scrollY)).toBe(reached);
      else expect(Math.abs((await top()) - before)).toBeLessThanOrEqual(2);
    },
  );

test(
  "correcting the line being read shows it where it stood",
  { tag: ["@firefox", "@webkit"] },
  async ({ page, serve }) => {
    const served = await serve(SOURCE, {
      files: { "page/draw.js": DRAW, "page/rows.json": ROWS },
    });
    await openPage(page, served.baseUrl);
    const row = page.locator("#row-30");
    await row.evaluate((line) => line.scrollIntoView({ block: "start" }));
    await rendered(page);
    const top = () => row.evaluate((line) => line.getBoundingClientRect().top);
    const before = await top();

    fs.writeFileSync(
      path.join(served.pageDir, "page/rows.json"),
      ROWS.replace("Reading 30, taken on the ward", "Withdrawn: the cuff had slipped"),
    );
    await expect(row).toHaveText("Withdrawn: the cuff had slipped");
    await waitUntilReady(page);
    await rendered(page);
    expect(Math.abs((await top()) - before)).toBeLessThanOrEqual(2);
  },
);
