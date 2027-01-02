/** A page whose script fetches its data and then draws it keeps the reader's place, in
 *  words or halfway down a chart, as that script is saved or its data corrected, and a
 *  reader who scrolls before it has drawn stays where they went. */
import fs from "node:fs";
import path from "node:path";
import { expect, test } from "../../harness/fixtures.ts";
import { leafPage } from "../../harness/serve.ts";
import { holdRoutes, openPage, rendered, waitUntilReady } from "../../harness/waits.ts";
import { drainBrowserErrors } from "../../harness/watches.ts";

const SOURCE = leafPage(
  "Vitals",
  `<h1>Vitals</h1>${"<p>How the ward takes its readings.</p>".repeat(30)}
<section id="vitals"><h2>Readings</h2><table><tbody id="rows"></tbody></table></section>`,
  { head: '<script type="module" src="/page/draw.js"></script>' },
);
const ROWS = JSON.stringify(
  Array.from({ length: 60 }, (_, row) => `Reading ${row}, taken on the ward`),
);
const draw = (
  cell: string,
) => `const rows = await (await fetch("/page/rows.json")).json();
document.getElementById("rows").replaceChildren(
  ...rows.map((words, row) => {
    const line = document.createElement("tr");
    line.id = "row-" + row;
    ${cell};
    return line;
  }),
);`;

const WORDS = "line.insertCell().textContent = words";
// Fields whose words, in an attribute, name no place.
const FIELDS =
  'Object.assign(line.insertCell().appendChild(document.createElement("input")), { ariaLabel: words })';

for (const [name, cell, scrolls] of [
  ["saving a page's script keeps the place in what it draws", WORDS, false],
  ["saving a page's script keeps the place in the fields it draws", FIELDS, false],
  ["a reader who scrolls before the page's script draws stays there", WORDS, true],
] as const)
  test(name, { tag: ["@firefox", "@webkit"] }, async ({ page, serve }) => {
    const DRAW = draw(cell);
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
  });

test(
  "correcting the line being read shows it where it stood",
  { tag: ["@firefox", "@webkit"] },
  async ({ page, serve }) => {
    const served = await serve(SOURCE, {
      files: { "page/draw.js": draw(WORDS), "page/rows.json": ROWS },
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

// Halfway down a tall chart no words are in the window; with a short one the text below it
// is, and doesn't stand for the chart.
for (const height of [2400, 600])
  test(
    `a reload returns to halfway down a chart ${height}px tall`,
    { tag: ["@firefox", "@webkit"] },
    async ({ page, serve }) => {
      const source = leafPage(
        "Tides",
        `<h1>Tides</h1>${"<p>How the tides were read.</p>".repeat(30)}
<figure id="chart"></figure>
${Array.from({ length: 60 }, (_, note) => `<p>Note ${note} on the tides.</p>`).join("")}`,
        { head: '<script type="module" src="/page/chart.js"></script>' },
      );
      const draw = `const { height } = await (await fetch("/page/chart.json")).json();
document.getElementById("chart").innerHTML =
  \`<svg width="600" height="\${height}"><rect width="600" height="\${height}"/></svg>\`;`;
      const served = await serve(source, {
        files: { "page/chart.js": draw, "page/chart.json": JSON.stringify({ height }) },
      });
      await openPage(page, served.baseUrl);
      const chart = page.locator("#chart svg");
      const top = () => chart.evaluate((at) => at.getBoundingClientRect().top);
      await chart.evaluate((at, by) => {
        scrollBy(0, at.getBoundingClientRect().top + by);
      }, height / 2);
      await rendered(page);
      const before = await top();

      await page.evaluate(() => Reflect.set(window, "held", true));
      fs.writeFileSync(
        path.join(served.pageDir, "page/chart.js"),
        `${draw}\n// Saved.`,
      );
      await page.waitForFunction(() => !Reflect.get(window, "held"));
      await expect(chart).toBeVisible();
      await waitUntilReady(page);
      await rendered(page);
      // The chart pushes down the text that stood in its room until it drew.
      drainBrowserErrors(page, { code: "moved-without-input" });
      expect(Math.abs((await top()) - before)).toBeLessThanOrEqual(2);
    },
  );
