/** The record of what was on the user's screen and for how long
 *  (`browser/runtime/host/on-screen.ts`). */
import { createHash } from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { expect, test } from "../harness/fixtures.ts";
import { readObservations } from "../harness/interaction-log.ts";
import { leafPage } from "../harness/serve.ts";
import { openPage, panelControl, rendered } from "../harness/waits.ts";

const named = (words: string) =>
  createHash("md5").update(JSON.stringify(words)).digest("hex").slice(0, 16);

// A page that is left sends again what it hasn't yet heard the server took.
const stretchesOf = (pageDir: string) => [
  ...new Map(
    readObservations(pageDir)
      .filter(({ type }) => type === "on_screen")
      .map((row) => [row["sequence"], row]),
  ).values(),
];

const TOP = "The ferry leaves at noon.";
const MIDDLE = "The crossing takes an hour.";
const FOOT = "The last boat back is at six.";

test("each stretch at the page records the passages shown in it, and for how long", async ({
  page,
  serve,
}) => {
  const gap = '<div style="height: 300vh"></div>';
  const source = (top: string) =>
    leafPage(
      "Ferry",
      `<p id="top">${top}</p>${gap}<p>${MIDDLE}</p>${gap}<p id="foot">${FOOT}</p>`,
    );
  const served = await serve(source(TOP));
  const stretches = () => stretchesOf(served.pageDir);
  const words = (row = stretches().at(-1)!) =>
    (row["passages"] as { words: string; ms: number }[]).map(
      (passage) => passage.words,
    );

  await page.clock.install();
  await page.goto(served.baseUrl);
  await rendered(page);
  await page.clock.runFor(61_000);
  expect(stretches()).toEqual([]);

  // The first input past a minute ends the stretch, and is the next one's own.
  await page.mouse.click(5, 5);
  await expect.poll(stretches).toHaveLength(1);
  const [first] = stretches();
  expect(first).toMatchObject({ focused: true, revision: 1 });
  expect(first!["last_input_ms"]).toBeUndefined();
  expect(first!["ms"]).toBeGreaterThanOrEqual(60_000);
  expect(words()).toContain(named(TOP));
  expect(words()).not.toContain(named(FOOT));

  // Scrolling past the middle shows it for less than a glance.
  await page.locator("#foot").scrollIntoViewIfNeeded();
  await rendered(page);
  await page.clock.runFor(5000);
  await page.locator("#top").scrollIntoViewIfNeeded();
  await rendered(page);
  await page.clock.runFor(5000);

  // A revision ends it too, in the words the user saw.
  const later = "The ferry leaves at one.";
  fs.writeFileSync(path.join(served.pageDir, "index.html"), source(later));
  await expect.poll(stretches).toHaveLength(2);
  expect(stretches()[1]).toMatchObject({ revision: 1 });
  expect(stretches()[1]!["last_input_ms"]).toBeDefined();
  expect(words(stretches()[1])).toEqual(
    expect.arrayContaining([named(TOP), named(FOOT)]),
  );
  expect(words(stretches()[1])).not.toContain(named(MIDDLE));
  expect(words(stretches()[1])).not.toContain(named(later));

  await page.clock.runFor(5000);
  await page.goto("about:blank");
  await expect.poll(stretches).toHaveLength(3);
  expect(stretches()[2]).toMatchObject({ revision: 2 });
  expect(words(stretches()[2])).toContain(named(later));
  expect(words(stretches()[2])).not.toContain(named(TOP));
});

test("words that arrive under a dialog are not on screen until it closes", async ({
  page,
  serve,
}) => {
  const source = (words: string) => leafPage("Ferry", `<p id="top">${words}</p>`);
  const served = await serve(source(TOP));
  const shown = () =>
    readObservations(served.pageDir)
      .filter(({ type }) => type === "on_screen")
      .flatMap((row) => row["passages"] as { words: string }[])
      .map(({ words }) => words);
  await page.clock.install();
  await openPage(page, served.baseUrl);
  await page.clock.runFor(1000);
  await (await panelControl(page, "about")).click();
  await expect(page.getByRole("dialog", { name: "About this page" })).toBeVisible();
  await served.publish(2, source(MIDDLE), "While the dialog stands");
  await expect(page.locator("#top")).toHaveText(MIDDLE);
  await page.clock.runFor(5000);
  await served.publish(3, source(FOOT), "And again");
  await expect(page.locator("#top")).toHaveText(FOOT);
  await page.keyboard.press("Escape");
  await expect(page.getByRole("dialog", { name: "About this page" })).toHaveCount(0);
  await page.clock.runFor(5000);
  await page.goto("about:blank");
  await expect.poll(shown).toContain(named(FOOT));
  expect(shown()).toContain(named(TOP));
  expect(shown()).not.toContain(named(MIDDLE));
});

test("words in a dialog of the page's own are on screen while it stands", async ({
  page,
  serve,
}) => {
  const dialog = `<dialog id="timetable"><p>${MIDDLE}</p></dialog>`;
  const served = await serve(leafPage("Ferry", `<p id="top">${TOP}</p>${dialog}`));
  await page.clock.install();
  await openPage(page, served.baseUrl);
  await page.evaluate(() =>
    document.querySelector<HTMLDialogElement>("#timetable")!.showModal(),
  );
  await rendered(page);
  await page.clock.runFor(5000);
  await page.goto("about:blank");
  const shown = () =>
    readObservations(served.pageDir)
      .filter(({ type }) => type === "on_screen")
      .flatMap((row) => row["passages"] as { words: string }[])
      .map(({ words }) => words);
  await expect.poll(shown).toContain(named(MIDDLE));
});

test("words a script draws later are recorded once they show", async ({
  page,
  serve,
}) => {
  const served = await serve(
    leafPage("Ferry", '<div id="board"></div><p id="notice"></p>'),
  );
  await page.clock.install();
  await openPage(page, served.baseUrl);
  await page.evaluate(
    ([drawn, filled]) => {
      const line = document.createElement("p");
      line.textContent = drawn!;
      document.getElementById("board")!.append(line);
      document.getElementById("notice")!.textContent = filled!;
    },
    [MIDDLE, FOOT],
  );
  await rendered(page);
  await page.clock.runFor(3000);
  await rendered(page);
  await page.clock.runFor(3000);
  await page.goto("about:blank");
  const shown = () =>
    readObservations(served.pageDir)
      .filter(({ type }) => type === "on_screen")
      .flatMap((row) => row["passages"] as { words: string }[])
      .map(({ words }) => words);
  await expect.poll(shown).toContain(named(MIDDLE));
  expect(shown()).toContain(named(FOOT));
});

test("words that change where they stand are recorded as they were first and last", async ({
  page,
  serve,
}) => {
  const served = await serve(
    leafPage("Ferry", `<ul><li><p>${TOP}</p></li></ul><p id="wait"></p>`),
  );
  await page.clock.install();
  await openPage(page, served.baseUrl);
  const say = async (words: string, ms: number) => {
    await page.evaluate((next) => {
      (document.querySelector("li p")!.firstChild as Text).data = next;
    }, words);
    await rendered(page);
    await page.clock.runFor(ms);
  };
  await rendered(page);
  await page.clock.runFor(3000);
  // A line still being typed out is on screen for less than a glance.
  await say("The cross", 50);
  await say(MIDDLE, 3000);
  const stretches = () => stretchesOf(served.pageDir);
  // However often a line changes, a page nobody touches adds one stretch.
  await page.evaluate(() => {
    let waited = 0;
    setInterval(() => {
      document.getElementById("wait")!.textContent = `Waiting for ${++waited} s`;
    }, 1000);
  });
  await page.clock.runFor(250_500);
  await rendered(page);
  await page.goto("about:blank");
  await expect.poll(stretches).toHaveLength(1);
  const shown = stretches().flatMap((row) => row["passages"] as { words: string }[]);
  const words = shown.map((passage) => passage.words);
  const last = "Waiting for 250 s";
  expect(words).toEqual(expect.arrayContaining([TOP, MIDDLE, last].map(named)));
  expect(words).not.toContain(named("The cross"));
});

test("a long table read to its end is recorded whole", async ({ page, serve }) => {
  const cell = (row: number, column: number) =>
    `Sailing ${row} by way of pier ${column}`;
  const numbers = (count: number) => Array.from({ length: count }, (_, i) => i);
  const rows = numbers(90)
    .map(
      (row) =>
        `<tr>${numbers(14)
          .map((column) => `<td>${cell(row, column)}</td>`)
          .join("")}</tr>`,
    )
    .join("");
  const served = await serve(leafPage("Sailings", `<table>${rows}</table>`));
  await page.goto(served.baseUrl);
  await rendered(page);
  const table = page.locator("table");
  for (const row of [0, 10, 20, 30, 40, 50, 60, 70, 80, 89]) {
    await table.locator("tr").nth(row).scrollIntoViewIfNeeded();
    await rendered(page);
    await page.waitForTimeout(300);
  }
  await page.goto("about:blank");

  const recorded = () => readObservations(served.pageDir);
  const shown = () =>
    new Set(
      recorded()
        .filter(({ type }) => type === "on_screen")
        .flatMap((row) => row["passages"] as { words: string }[])
        .map(({ words }) => words),
    );
  await expect.poll(() => shown().has(named(cell(89, 0)))).toBe(true);
  expect(shown()).toContain(named(cell(0, 0)));
  expect(shown()).toContain(named(cell(60, 0)));
  expect(recorded().filter(({ type }) => type === "interaction_omitted")).toEqual([]);
});
