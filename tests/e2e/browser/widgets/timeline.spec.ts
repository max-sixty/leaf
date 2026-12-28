/** An authored timeline steps through its events by every route, lays its labels out
 *  clear of one another at any width with each label's stroke at its event's moment,
 *  and prints whole. The step is tab-local view state. */
import fs from "node:fs";
import path from "node:path";
import type { Page } from "playwright/test";
import { expect, test } from "../../harness/fixtures.ts";
import { leafPage } from "../../harness/serve.ts";
import {
  dwelt,
  oneFrame,
  openPage,
  rendered,
  rootOverflow,
  select,
  tabOnto,
  told,
  waitUntilReady,
} from "../../harness/waits.ts";
import { boxOf } from "./helpers.ts";

const RACE = `<h1>Race</h1>
<lf-timeline id="race" label="The race">
  <lf-lane label="Job A">
    <lf-event id="a-read" at="0" label="Reads balance: 100"></lf-event>
    <lf-event id="a-work" at="200" end="4200" label="Adds 50"></lf-event>
    <lf-event id="a-write" at="4200" label="Writes 150"></lf-event>
  </lf-lane>
  <lf-lane label="Job B">
    <lf-event id="b-read" at="1000" label="Reads balance: 100"></lf-event>
    <lf-event id="b-work" at="1200" end="5200" label="Subtracts 30 from the stale 100"></lf-event>
    <lf-event id="b-write" at="5200" label="Writes 70"></lf-event>
  </lf-lane>
  <lf-lane label="Balance">
    <lf-event id="balance-start" at="0" label="100"></lf-event>
    <lf-event id="balance-a" at="4200" label="150"></lf-event>
    <lf-event id="balance-b" at="5200" label="70: A's deposit is lost"></lf-event>
  </lf-lane>
</lf-timeline>`;

const RACE_RTL = leafPage("Race", `<div dir="rtl">${RACE}</div>`);

const HANDOVER = `<h1>Handover</h1>
<lf-timeline id="handover" label="A handover">
  <lf-lane label="Leaf">
    <lf-event id="hold" at="0" end="12600" label="Holds your question back"></lf-event>
    <lf-event id="post" at="12600" label="Posts the fork's answer"></lf-event>
    <lf-event id="carry" at="25000" label="Hook hands over the exchange"></lf-event>
  </lf-lane>
  <lf-lane label="Session">
    <lf-event id="command" at="0" end="25000"
      label="Runs the command your question waits behind, start to finish"></lf-event>
    <lf-event id="reply" at="45900" label="Reply posted"></lf-event>
  </lf-lane>
</lf-timeline>`;

const RUNS = `<h1>Race</h1>
<lf-timeline id="race" label="The race before and after the fix">
  <lf-run label="Before the fix">
    <lf-lane label="Job A">
      <lf-event id="before-a-work" at="0" end="4200" label="Adds 50"></lf-event>
      <lf-event id="before-a-write" at="4200" label="Writes 150"></lf-event>
    </lf-lane>
    <lf-lane label="Job B"><lf-event id="before-b-write" at="5200" label="Writes 70"></lf-event></lf-lane>
  </lf-run>
  <lf-run label="After the fix">
    <lf-lane label="Job A">
      <lf-event id="after-a-work" at="0" end="4200" label="Adds 50"></lf-event>
      <lf-event id="after-a-write" at="4200" label="Writes 150, unlocks"></lf-event>
    </lf-lane>
    <lf-lane label="Job B"><lf-event id="after-b-write" at="8500" label="Writes 120, unlocks"></lf-event></lf-lane>
  </lf-run>
</lf-timeline>`;

const SHORT_RUNS = RUNS.replace(
  'label="Before the fix"',
  'label="Before the fix" abbr="Before"',
)
  .replace('label="After the fix"', 'label="After the fix" abbr="After"')
  .replaceAll('label="Job A"', 'label="Job A" abbr="A"')
  .replaceAll('label="Job B"', 'label="Job B" abbr="B"');

function readLabelBoxes(page: Page, timeline: string = "#race") {
  return page.evaluate((selector) => {
    const host = document.querySelector(selector)!;
    const track = host.querySelector(".lf-timeline-ruler")!.getBoundingClientRect();
    const lanes = [...host.querySelectorAll(".lf-timeline-line")].map((lane) =>
      [...lane.querySelectorAll<HTMLElement>(".lf-timeline-event")].map((event) => {
        const label = event.querySelector<HTMLElement>(".lf-timeline-label")!;
        const words = label.querySelector<HTMLElement>(".lf-timeline-words")!;
        const length = label.querySelector("bdi");
        const mark = event.querySelector<HTMLElement>(".lf-timeline-mark")!;
        const box = label.getBoundingClientRect();
        const markBox = mark.getBoundingClientRect();
        const style = getComputedStyle(label);
        return {
          id: event.dataset["lfEvent"] ?? "",
          left: box.left,
          right: box.right,
          top: box.top,
          stroke: Number.parseFloat(style.borderLeftWidth)
            ? box.left
            : Number.parseFloat(style.borderRightWidth)
              ? box.right
              : null,
          moment:
            mark.dataset["lfKind"] === "instant"
              ? (markBox.left + markBox.right) / 2
              : markBox.left,
          whole: box.width + words.scrollWidth - words.clientWidth,
          clipped: words.scrollWidth > words.clientWidth,
          length: length ? length.getBoundingClientRect().right : null,
        };
      }),
    );
    return { left: track.left, right: track.right, lanes };
  }, timeline);
}

async function assertLabelsClear(page: Page, timeline: string = "#race") {
  const reading = await readLabelBoxes(page, timeline);
  for (const lane of reading.lanes) {
    for (const label of lane) {
      expect(label.stroke, JSON.stringify(label)).not.toBeNull();
      expect(Math.abs(label.stroke! - label.moment)).toBeLessThan(1);
      const room = Math.max(label.moment - reading.left, reading.right - label.moment);
      expect(!label.clipped || label.whole > room).toBe(true);
      expect(label.left).toBeGreaterThanOrEqual(reading.left - 0.5);
      expect(label.right).toBeLessThanOrEqual(reading.right + 0.5);
    }
    for (let i = 0; i < lane.length; i += 1) {
      const one = lane[i]!;
      for (const other of lane.slice(i + 1)) {
        if (Math.abs(one.top - other.top) < 1) {
          expect(one.right <= other.left || other.right <= one.left).toBe(true);
        }
      }
    }
  }
  return Object.fromEntries(reading.lanes.flat().map((l) => [l.id, l] as const));
}

test("timeline steps by every route and keeps the step", async ({ page, serve }) => {
  const served = await serve(leafPage("Race", RACE), { packages: ["timeline"] });
  await openPage(page, served.url);

  const position = page.locator("#race .lf-timeline-position");
  const rows = page.locator("#race .lf-timeline-step");
  await expect(position).toHaveText("6 steps");
  await expect(page.locator("#race .lf-timeline-playhead")).toHaveCount(0);
  await expect(rows).toHaveCount(6);

  const nextButton = page.getByRole("button", { name: "Next" });
  const before = await boxOf(nextButton);
  await nextButton.click();
  await expect(position).toHaveText("Step 1 of 6 · 0 s");
  expect(await boxOf(nextButton)).toEqual(before);

  await page.keyboard.press("ArrowLeft");
  await expect(position).toHaveText("6 steps");
  await expect(page.locator(".lf-live")).toHaveText("Whole timeline. 6 steps");
  await page.keyboard.press("ArrowRight");
  await page.keyboard.press("ArrowRight");
  await expect(position).toHaveText("Step 2 of 6 · 0.2 s");
  await page.keyboard.press("ArrowRight");
  await expect(position).toHaveText("Step 3 of 6 · 1 s");
  await expect(page.locator(".lf-live")).toHaveText(
    "Step 3 of 6. Job B: Reads balance: 100",
  );
  await page.keyboard.press("End");
  await expect(position).toHaveText("Step 6 of 6 · 5.2 s");
  await expect(nextButton).toHaveAttribute("aria-disabled", "true");

  const box = await boxOf(rows.nth(1).locator(".lf-timeline-step-event").first());
  const y = box.y + box.height / 2;
  await select(page, [box.x + 1, y], [box.x + box.width - 1, y]);
  expect(await page.evaluate(() => getSelection()?.toString() ?? "")).toContain(
    "Adds 50",
  );
  await expect(position).toHaveText("Step 6 of 6 · 5.2 s");
  await rows.nth(1).evaluate((row) => {
    const win = window as Window & { pressed?: number };
    win.pressed = 0;
    row.addEventListener("click", () => {
      win.pressed = (win.pressed ?? 0) + 1;
    });
  });
  await page.keyboard.press("Enter");
  await expect(position).toHaveText("Step 2 of 6 · 0.2 s");
  expect(
    await page.evaluate(() => (window as Window & { pressed?: number }).pressed),
  ).toBe(1);

  await rows.nth(3).click();
  await expect(position).toHaveText("Step 4 of 6 · 1.2 s");
  await page.locator('[data-lf-event="a-write"] .lf-timeline-mark').click();
  await expect(position).toHaveText("Step 5 of 6 · 4.2 s");
  const timeline = page.locator("#race");
  await expect(timeline).toBeFocused();
  expect(await timeline.evaluate((node) => node.matches(":focus-visible"))).toBe(false);
  await page.keyboard.press("ArrowRight");
  await expect(position).toHaveText("Step 6 of 6 · 5.2 s");
  await page.keyboard.press("ArrowLeft");
  await expect(position).toHaveText("Step 5 of 6 · 4.2 s");

  await rows.nth(1).click();
  await page.keyboard.press("ArrowRight");
  await expect(rows.nth(2)).toBeFocused();
  await expect(rows.nth(2)).toHaveAttribute("aria-current", "step");

  await page.reload();
  await waitUntilReady(page);
  await expect(position).toHaveText("Step 3 of 6 · 1 s");
});

test("the arrows carry focus down a step list longer than the window", async ({
  page,
  serve,
}) => {
  const served = await serve(leafPage("Race", RACE), { packages: ["timeline"] });
  await openPage(page, served.url);
  await page.setViewportSize({ width: 1200, height: 320 });
  await rendered(page);

  const rows = page.locator("#race .lf-timeline-step");
  await rows.first().click();
  for (let step = 1; step < 6; step += 1) {
    await page.keyboard.press("ArrowRight");
    await expect(rows.nth(step)).toHaveAttribute("aria-current", "step");
    await expect(rows.nth(step)).toBeFocused();
  }
  await page.keyboard.press("Home");
  await expect(rows.first()).toBeFocused();
});

test("the step list is one Tab stop, on the step the reader stands at", async ({
  page,
  serve,
}) => {
  const served = await serve(leafPage("Race", RACE), { packages: ["timeline"] });
  await openPage(page, served.url);

  const rows = page.locator("#race .lf-timeline-step");
  const next = page.getByRole("button", { name: "Next" });
  await tabOnto(next);
  await page.keyboard.press("Tab");
  await expect(rows.first()).toBeFocused();
  await page.keyboard.press("ArrowRight");
  await page.keyboard.press("ArrowRight");
  await expect(rows.nth(1)).toBeFocused();
  await page.keyboard.press("Tab");
  await expect(page.locator("#race :focus")).toHaveCount(0);
  await page.keyboard.press("Shift+Tab");
  await expect(rows.nth(1)).toBeFocused();
  await page.keyboard.press("Shift+Tab");
  await expect(next).toBeFocused();
});

test("leaving a comment on an event keeps the timeline at its step", async ({
  page,
  serve,
}) => {
  const served = await serve(leafPage("Race", RACE), { packages: ["timeline"] });
  await openPage(page, served.url);

  const position = page.locator("#race .lf-timeline-position");
  await page.locator("#race .lf-timeline-step").first().focus();
  await page.keyboard.press("End");
  await expect(position).toHaveText("Step 6 of 6 · 5.2 s");

  await page.keyboard.down("Alt");
  await page.locator('[data-lf-event="a-read"] .lf-timeline-label').click();
  await page.keyboard.up("Alt");
  const commentBox = page.locator(".lf-anchored-comment-box-draft");
  await expect(commentBox).toBeVisible();
  await expect(page.locator("#lf-anchored-comment-box-quote")).toContainText(
    "Job A: Reads balance",
  );
  await expect(position).toHaveText("Step 6 of 6 · 5.2 s");

  await page.keyboard.press("Escape");
  await expect(commentBox).toBeHidden();
  await expect(page.locator('[data-lf-event="a-read"]')).toBeFocused();
  await expect(position).toHaveText("Step 6 of 6 · 5.2 s");
});

test("timeline labels stay clear at any width and on paper", async ({
  page,
  serve,
}) => {
  const served = await serve(leafPage("Race", RACE), { packages: ["timeline"] });
  await openPage(page, served.url);

  await assertLabelsClear(page);
  await expect(page.locator("#race .lf-axis-tick[data-lf-major]")).toHaveText([
    "0 s",
    "1 s",
    "2 s",
    "3 s",
    "4 s",
    "5 s",
  ]);
  const { lanes } = await readLabelBoxes(page, "#race");
  expect(lanes.some((lane) => new Set(lane.map((l) => l.top)).size < lane.length)).toBe(
    true,
  );

  const chart = page.locator("#race .lf-timeline-chart");
  const before = await boxOf(chart);
  await page.getByRole("button", { name: "Next" }).click();
  expect(await boxOf(chart)).toEqual(before);
  await assertLabelsClear(page);

  await page.setViewportSize({ width: 390, height: 900 });
  await rendered(page);
  await assertLabelsClear(page);

  await page.setViewportSize({ width: 1280, height: 900 });
  await page.emulateMedia({ media: "print" });
  await expect(chart).toBeVisible();
  await expect(page.locator("#race .lf-timeline-step").first()).toBeVisible();
  await expect(page.getByRole("button", { name: "Next" })).toBeHidden();
  await page.setViewportSize({ width: 700, height: 900 });
  await rendered(page);
  await assertLabelsClear(page);
});

test("time runs left to right on a right-to-left page", async ({ page, serve }) => {
  const served = await serve(
    leafPage("Race", RACE.replace("<lf-timeline", '<lf-timeline dir="rtl"')),
    { packages: ["timeline"] },
  );
  await openPage(page, served.url);

  const labels = await assertLabelsClear(page);
  expect(labels["a-read"]!.moment).toBeLessThan(labels["a-write"]!.moment);
  expect((await boxOf(page.getByRole("button", { name: "Previous" }))).x).toBeLessThan(
    (await boxOf(page.getByRole("button", { name: "Next" }))).x,
  );
});

test("a label with no room beside its mark keeps its stroke there", async ({
  page,
  serve,
}) => {
  const served = await serve(leafPage("Handover", HANDOVER), {
    packages: ["timeline"],
  });
  await openPage(page, served.url);

  let labels = await assertLabelsClear(page, "#handover");
  expect([labels["carry"]!.clipped, labels["command"]!.clipped]).toEqual([
    false,
    false,
  ]);

  await page.setViewportSize({ width: 390, height: 900 });
  await rendered(page);
  labels = await assertLabelsClear(page, "#handover");
  expect([labels["carry"]!.clipped, labels["command"]!.clipped]).toEqual([true, true]);
  expect(labels["command"]!.length!).toBeLessThanOrEqual(labels["command"]!.right);
});

test("a tall timeline's gridlines reach its last lane", async ({ page, serve }) => {
  const lanes = Array.from(
    { length: 60 },
    (_, n) =>
      `<lf-lane label="Worker ${n}"><lf-event id="w${n}" at="${n * 100}" end="${n * 100 + 2000}" label="Job ${n}"></lf-event></lf-lane>`,
  ).join("");
  const served = await serve(
    leafPage(
      "Tall",
      `<h1>Tall</h1><lf-timeline id="tall" label="Workers">${lanes}</lf-timeline>`,
    ),
    { packages: ["timeline"] },
  );
  await openPage(page, served.url);
  await page.getByRole("button", { name: "Next" }).click();

  const reading = await page.evaluate(() => {
    const tall = document.querySelector("#tall")!;
    const box = (node: Element) => node.getBoundingClientRect();
    return {
      chart: box(tall.querySelector(".lf-timeline-chart")!),
      ruler: box(tall.querySelector(".lf-timeline-ruler")!),
      playhead: box(tall.querySelector(".lf-timeline-playhead-line")!),
      lines: [...tall.querySelectorAll(".lf-axis-gridline")].map(box),
    };
  });
  expect(reading.chart.height).toBeGreaterThan(2000);
  expect(reading.lines.length).toBeGreaterThan(0);
  for (const line of reading.lines) {
    expect(Math.abs(line.top - reading.ruler.bottom)).toBeLessThan(0.5);
    expect(Math.abs(line.bottom - reading.chart.bottom)).toBeLessThan(0.5);
  }
  expect(Math.abs(reading.playhead.bottom - reading.chart.bottom)).toBeLessThan(0.5);
});

test("compared runs line up on one axis under one playhead and show short-form legends", async ({
  page,
  serve,
}) => {
  const shortRuns = SHORT_RUNS.replaceAll('id="', 'id="short-').replace(
    "<h1>Race</h1>",
    "",
  );
  const served = await serve(leafPage("Race", `${RUNS}\n${shortRuns}`), {
    packages: ["timeline"],
  });
  await openPage(page, served.url);

  const nextButton = page.locator("#race").getByRole("button", { name: "Next" });
  await nextButton.click();
  const reading = await page.evaluate(() => {
    const race = document.querySelector("#race")!;
    const box = (sel: string) => race.querySelector(sel)!.getBoundingClientRect();
    const mark = (id: string) => box(`[data-lf-event="${id}"] .lf-timeline-mark`);
    const rects = (sel: string) =>
      [...race.querySelectorAll(sel)].map((el) => el.getBoundingClientRect());
    return {
      before: mark("before-a-write"),
      after: mark("after-a-write"),
      beforeEnd: mark("before-b-write"),
      afterEnd: mark("after-b-write"),
      playhead: box(".lf-timeline-playhead-line"),
      lanes: rects(".lf-timeline-lane"),
      runs: rects(".lf-timeline-run"),
    };
  });
  expect(Math.abs(reading.before.x - reading.after.x)).toBeLessThan(0.5);
  expect(reading.afterEnd.x).toBeGreaterThan(reading.beforeEnd.x + 50);
  expect(reading.playhead.top).toBeLessThanOrEqual(reading.lanes[0]!.top);
  expect(reading.playhead.bottom).toBeGreaterThanOrEqual(
    reading.lanes.at(-1)!.bottom - 0.5,
  );
  const [beforeRun, afterRun] = reading.runs;
  expect(beforeRun!.bottom).toBeLessThanOrEqual(reading.lanes[0]!.top + 0.5);
  expect(reading.lanes[1]!.bottom).toBeLessThanOrEqual(afterRun!.top + 0.5);
  expect(afterRun!.bottom).toBeLessThanOrEqual(reading.lanes[2]!.top + 0.5);
  await assertLabelsClear(page);

  const columns = await page.evaluate(() => {
    const steps = document.querySelector("#race .lf-timeline-steps")!;
    const x = (el: Element) => Math.round(el.getBoundingClientRect().left);
    return {
      heads: Object.fromEntries(
        [...steps.querySelectorAll(".lf-timeline-steps-run")].map((h) => [
          h.textContent ?? "",
          x(h),
        ]),
      ),
      cells: [...steps.querySelectorAll(".lf-timeline-step-cell")].map(
        (c): [string, number, number] => [
          c.querySelector(":scope > .lf-quiet:first-child")?.textContent ?? "",
          x(c),
          Math.round(c.getBoundingClientRect().top),
        ],
      ),
    };
  });
  expect(Object.keys(columns.heads)).toEqual(["Before the fix", "After the fix"]);
  expect(columns.heads["Before the fix"]!).toBeLessThan(
    columns.heads["After the fix"]!,
  );
  for (const [run, left] of columns.cells) expect(left).toBe(columns.heads[run]);
  const [first, second] = columns.cells;
  expect([first![0], second![0], first![2]]).toEqual([
    "Before the fix",
    "After the fix",
    second![2],
  ]);

  await nextButton.click();
  await page.keyboard.press("ArrowRight");
  await expect(page.locator(".lf-live")).toHaveText(
    "Step 3 of 4. Before the fix · Job B: Writes 70",
  );

  // Short forms (`abbr`) stand beside their full labels in a visible legend and stay
  // expanded for listeners in step rows.
  const legend = page.locator("#short-race .lf-timeline-forms");
  await expect(legend).toBeVisible();
  await expect(legend.locator("dt")).toHaveText(["Before", "After", "A", "B"]);
  await expect(legend.locator("dd")).toHaveText([
    "Before the fix",
    "After the fix",
    "Job A",
    "Job B",
  ]);
  const quietLanes = page.locator(
    "#short-race .lf-timeline-step-lane > .lf-quiet:first-child",
  );
  await expect(quietLanes.first()).toBeAttached();
  expect(new Set(await quietLanes.allTextContents())).toEqual(
    new Set(["Job A", "Job B"]),
  );
  const quietCells = page.locator(
    "#short-race .lf-timeline-step-cell > .lf-quiet:first-child",
  );
  await expect(quietCells.first()).toBeAttached();
  expect(new Set(await quietCells.allTextContents())).toEqual(
    new Set(["Before the fix", "After the fix"]),
  );
});

test("a compared step row previews nothing", async ({ page, serve }) => {
  const served = await serve(leafPage("Race", RUNS), { packages: ["timeline"] });
  await page.clock.install();
  await openPage(page, served.url);

  const preview = page.locator(".lf-preview");
  const row = page.locator("#race .lf-timeline-step").first();
  await row.hover();
  await dwelt(page);
  await expect(preview).toHaveCount(0);
  await tabOnto(row);
  await dwelt(page);
  await expect(preview).toHaveCount(0);
});

test("timeline revision keeps position and updates labels, steps, and routes", async ({
  page,
  serve,
}) => {
  const served = await serve(
    leafPage("Race", `<details open><summary>Sequence</summary>${RACE}</details>`),
    { packages: ["timeline"] },
  );
  await openPage(page, served.baseUrl);
  const indexPath = path.join(served.pageDir, "index.html");
  const rewrite = (transform: (html: string) => string) => {
    fs.writeFileSync(indexPath, transform(fs.readFileSync(indexPath, "utf8")), "utf8");
  };

  await page.getByRole("button", { name: "Next", exact: true }).click();
  await page.keyboard.press("ArrowRight");
  const before = await boxOf(page.locator("#race .lf-timeline-next"));
  rewrite((html) => html.replace('label="Adds 50"', 'label="Adds 75"'));
  await told(page);
  await expect(
    page.locator('#race [data-lf-event="a-work"] .lf-timeline-label'),
  ).toHaveText("Adds 75 · 4 s");
  expect(await boxOf(page.locator("#race .lf-timeline-next"))).toEqual(before);

  await page.getByText("Sequence", { exact: true }).click();
  rewrite((html) =>
    html
      .replace(
        '<lf-event id="a-write"',
        '<lf-event id="a-check" at="300" label="Checks the amount"></lf-event><lf-event id="a-write"',
      )
      .replace(
        '<lf-event id="b-read"',
        '<lf-event id="b-wake" at="100" label="Wakes"></lf-event><lf-event id="b-read"',
      )
      .replace(
        "</main>",
        '<lf-timeline id="arriving" label="Arriving timeline"><lf-lane label="Arrival"><lf-event id="arriving-event" at="0" label="Arrives in revision"></lf-event></lf-lane></lf-timeline></main>',
      ),
  );
  await told(page);
  await page.getByText("Sequence", { exact: true }).click();
  const race = page.locator("#race");
  await expect(race.locator(".lf-timeline-step")).toHaveCount(8);
  await expect(race.locator(".lf-timeline-position")).toHaveText("Step 3 of 8 · 0.2 s");
  await expect(race.locator('[data-lf-event="a-work"] .lf-timeline-label')).toHaveText(
    "Adds 75 · 4 s",
  );

  const added = race.locator(".lf-timeline-step", { hasText: "Checks the amount" });
  await added.focus();
  await added.press("Enter");
  await expect(race.locator(".lf-timeline-position")).toHaveText("Step 4 of 8 · 0.3 s");
  await added.press("End");
  await expect(race.locator(".lf-timeline-position")).toHaveText("Step 8 of 8 · 5.2 s");
  await expect(page.locator("#arriving .lf-timeline-position")).toHaveText("1 step");

  await page.getByText("Sequence", { exact: true }).click();
  rewrite((html) => html.replaceAll('at="5200"', 'at="5400"'));
  await told(page);
  await page.getByText("Sequence", { exact: true }).click();
  await expect(race.locator(".lf-timeline-position")).toHaveText("8 steps");
});

test("a timeline's unavailable arrow reaches no command around it", async ({
  page,
  serve,
}) => {
  const served = await serve(
    leafPage(
      "Deck with a timeline",
      `<h1>Deck with a timeline</h1>
<lf-deck id="deck">
  <section id="card-one"><h2>First card</h2>
    <lf-timeline id="tl" label="Two steps"><lf-lane label="Build">
      <lf-event id="e1" at="0" label="Compile"></lf-event>
      <lf-event id="e2" at="1000" label="Ship"></lf-event>
    </lf-lane></lf-timeline>
  </section>
  <section id="card-two"><h2>Second card</h2><p>The deck moved on.</p></section>
</lf-deck>`,
    ),
    { packages: ["timeline", "deck"] },
  );
  await openPage(page, served.url);

  const rows = page.locator("#tl .lf-timeline-step");
  await rows.last().click();
  await expect(rows.last()).toHaveAttribute("aria-current", "step");
  await expect(page.locator("#tl .lf-timeline-next")).toHaveAttribute(
    "aria-disabled",
    "true",
  );
  await page.keyboard.press("ArrowRight");
  await expect(rows.last()).toBeFocused();
  await oneFrame(page);
  await oneFrame(page);
  expect(
    await page.evaluate(() =>
      [...document.querySelectorAll("#deck > section")]
        .filter((card) => card.matches("[data-lf-view]:not([hidden])"))
        .map((card) => card.id),
    ),
  ).toEqual(["card-one"]);
});

test("narrowing a timeline to stack labels raises no resize loop", async ({
  page,
  serve,
}) => {
  const served = await serve(
    leafPage(
      "Resize loop",
      `<h1>Resize loop</h1><button id="toggle" type="button">Toggle width</button>
<div id="holder"><lf-timeline id="narrowing" label="Deployment steps"><lf-lane label="Pipeline">
  <lf-event id="ev-build" at="0" label="Build container image"></lf-event>
  <lf-event id="ev-stage" at="2200" label="Deploy canary to staging"></lf-event>
  <lf-event id="ev-prod" at="4500" label="Promote release to prod"></lf-event>
</lf-lane></lf-timeline></div>
<div style="height: 1000px">Keeps document.body taller than the viewport so timeline growth changes body height.</div>
<script>document.getElementById('toggle').addEventListener('click', () => document.getElementById('holder').classList.toggle('narrow'));</script>`,
      {
        head: "<style>#holder { width: 1100px; } #holder.narrow { width: 400px; }</style>",
      },
    ),
    { packages: ["timeline"] },
  );
  await openPage(page, served.url);

  const readRows = () =>
    page.evaluate(() =>
      [...document.querySelectorAll<HTMLElement>("#narrowing .lf-timeline-line")].map(
        (line) => Number(line.style.getPropertyValue("--lf-timeline-rows")),
      ),
    );
  const wideRows = await readRows();
  expect(wideRows).toEqual([1]);
  await assertLabelsClear(page, "#narrowing");

  await page.locator("#toggle").click();
  await rendered(page);
  expect((await readRows()).reduce((a, b) => a + b, 0)).toBeGreaterThan(
    wideRows.reduce((a, b) => a + b, 0),
  );
  await assertLabelsClear(page, "#narrowing");

  await page.locator("#toggle").click();
  await rendered(page);
  expect(await readRows()).toEqual(wideRows);
  await assertLabelsClear(page, "#narrowing");
});

test("a timeline reads on a phone whatever its names, runs, and dates", async ({
  browser,
  serve,
}) => {
  const unbroken =
    "https://example.com/a/9f86d081884c7d659a2feaa0c55ad015a3bf4f1b2b0b822cd1";
  const makeLanes = (prefix: string) =>
    ["Reconcile partly refunded orders ".repeat(4), unbroken]
      .map(
        (label, n) =>
          `<lf-lane label="${label}"><lf-event id="${prefix}${n}" at="0" end="4000" label="Starts"></lf-event></lf-lane>`,
      )
      .join("");
  const runs = Array.from(
    { length: 12 },
    (_, n) =>
      `<lf-run label="Run ${n}"><lf-lane label="Job"><lf-event id="run-${n}" at="${n * 90_000_000 + 0.5 * n + 100}" label="Finishes"></lf-event></lf-lane></lf-run>`,
  ).join("");
  const body = `<h1>Runs</h1>
<lf-timeline id="lanes" label="Lanes">${makeLanes("lane")}</lf-timeline>
<lf-timeline id="named" label="Named"><lf-run label="${unbroken}">${makeLanes("named")}</lf-run></lf-timeline>
<lf-timeline id="many" label="Many" start="2026-11-24T14:03:11">${runs}</lf-timeline>
<lf-timeline id="night" label="The night" start="2026-11-24T18:05:00">
  <lf-lane label="On call">
    <lf-event id="page" at="0" label="Paged"></lf-event>
    <lf-event id="fix" at="22000500.25" label="Fixed"></lf-event>
  </lf-lane>
</lf-timeline>`;

  const served = await serve(leafPage("Runs", body), { packages: ["timeline"] });
  const context = await browser.newContext({ viewport: { width: 360, height: 740 } });
  const page = await context.newPage();
  await openPage(page, served.url);
  expect(await rootOverflow(page)).toBeLessThanOrEqual(0);

  for (const selector of ["#lanes", "#named"]) {
    await assertLabelsClear(page, selector);
    expect(
      (await boxOf(page.locator(`${selector} .lf-timeline-ruler`))).width,
    ).toBeGreaterThan(360 / 3);
  }

  const lines = await page
    .locator("#many .lf-timeline-step-event")
    .evaluateAll((events) =>
      events.map(
        (e) => e.clientHeight / Number.parseFloat(getComputedStyle(e).lineHeight),
      ),
    );
  expect(lines).toHaveLength(12);
  expect(Math.max(...lines)).toBeLessThan(2.5);

  const rows = page.locator("#many .lf-timeline-step");
  await rows.first().click();
  for (const [key, row] of [
    ["End", rows.last()],
    ["ArrowLeft", rows.nth(10)],
    ["ArrowLeft", rows.nth(9)],
    ["Home", rows.first()],
  ] as const) {
    await page.keyboard.press(key);
    await expect(row).toBeFocused();
    await rendered(page);
    const time = await boxOf(row.locator(".lf-timeline-step-time"));
    const words = await boxOf(row.locator(".lf-timeline-step-cell"));
    expect(time.x).toBeGreaterThanOrEqual(0);
    expect(time.x + time.width).toBeLessThanOrEqual(words.x);
    expect(words.x + words.width).toBeLessThanOrEqual(360);
  }

  const night = page.locator("#night");
  const onward = night.getByRole("button", { name: "Next" });
  await onward.scrollIntoViewIfNeeded();
  const chart = night.locator(".lf-timeline-chart");
  const before = await boxOf(chart);
  await onward.click({ clickCount: 2 });
  await expect(night.locator(".lf-timeline-position")).toContainText("2026-11-25");
  expect(await boxOf(chart)).toEqual(before);
});

test(
  "a step's time reads number first on a right-to-left page",
  { tag: "@firefox" },
  async ({ page, serve }) => {
    const served = await serve(RACE_RTL, { packages: ["timeline"] });
    await openPage(page, served.url);
    const time = page.locator(".lf-timeline-step-time").nth(1);
    await expect(time).toHaveText("0.2 s");
    const [number, unit] = await time.evaluate((node) => {
      const words = document.createTreeWalker(node, NodeFilter.SHOW_TEXT).nextNode()!;
      return [0, words.textContent!.length - 1].map((at) => {
        const range = document.createRange();
        range.setStart(words, at);
        range.setEnd(words, at + 1);
        return range.getBoundingClientRect().left;
      });
    });
    expect(number).toBeLessThan(unit!);
  },
);
