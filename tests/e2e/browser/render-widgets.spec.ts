/** Board, suggestion, question, and widget composition tests. */
import fs from "node:fs";
import path from "node:path";
import { expect, test } from "../harness/fixtures.ts";
import { leafPage } from "../harness/serve.ts";
import { openPage, roundTrip, told } from "../harness/waits.ts";
import { consumeBrowserErrors } from "../harness/watches.ts";

test.use({ watchShifts: false });

const BOARD_PAGE = leafPage(
  "board",
  `
<h1 id="h">Sprint</h1>
<lf-board id="sprint">
  <lf-column id="col-todo" label="Todo">
    <lf-card id="card-heater" label="Heated perch"><strong>Heated perch</strong></lf-card>
    <lf-card id="card-baffle" label="Squirrel baffle"><strong>Squirrel baffle</strong></lf-card>
  </lf-column>
  <lf-column id="col-done" label="Done"></lf-column>
</lf-board>
`,
);

const NESTED_PROPOSAL_PAGE = leafPage(
  "nested proposal",
  `
<h1 id="title">Workshop</h1>
<lf-suggestion id="nested-change">
  <lf-old><p>Keep the practice walk indoors.</p></lf-old>
  <lf-new>
    <p>Take the practice walk outside.</p>
    <lf-group id="route-ask" label="Which route should the walk follow?">
      <h4 id="route-ask-h">Which route should the walk follow?</h4>
      <lf-options id="route">
        <lf-option id="route-garden">Through the garden</lf-option>
        <lf-option id="route-river">Along the river</lf-option>
      </lf-options>
    </lf-group>
  </lf-new>
</lf-suggestion>
`,
);

const BAD_CHARTS: Readonly<Record<string, string>> = {
  "bad-syntax": '{ariaLabel: "merged", marks: [}',
  "bad-label": "{marks: [Plot.ruleY([0])]}",
  "bad-mark": '{ariaLabel: "merged", marks: [Plot.barz([{n: 1}], {y: "n"})]}',
  "bad-drawn": 'Plot.plot({ariaLabel: "merged", marks: [Plot.ruleY([0])]})',
  "bad-height": '{ariaLabel: "merged", height: 200, marks: [Plot.ruleY([0])]}',
  "bad-offset":
    '{ariaLabel: "merged", marks: [Plot.text([{n: 1}], {y: "n", text: "n", dy: (d) => d.n})]}',
  "bad-inset":
    '{ariaLabel: "merged", marks: [Plot.barY([{n: 1}], {y: "n", inset: (d) => d.n})]}',
  "bad-column":
    '{ariaLabel: "merged", marks: [Plot.barY([{week: 1, hours: 3}, {week: 2, hours: 5}], ' +
    'Plot.groupX({y: "sum"}, {x: "week", y: "hour"}))]}',
};

test("a moved card keeps its title its sentence and its open detail", async ({
  page,
  serve,
}) => {
  const source = BOARD_PAGE.replace(
    "<strong>Heated perch</strong></lf-card>",
    '<small class="lf-tag">M</small> <strong>Heated perch</strong>' +
      " Wiring the south feeder. <strong>Blocked:</strong> the outlet is outdoors." +
      '<details id="heater-why"><summary>Why the south feeder</summary>' +
      "<p>It gets the morning sun.</p></details></lf-card>",
  );
  const served = await serve(source);
  await openPage(page, served.baseUrl);

  const card = page.locator("#card-heater");
  const bold = card.locator(":scope > strong").nth(1);
  expect(await bold.evaluate((el) => getComputedStyle(el).display)).toBe("inline");
  const titleTop = () =>
    card.evaluate(
      (el) =>
        el.querySelector("strong")!.getBoundingClientRect().top -
        el.getBoundingClientRect().top,
    );
  const before = await titleTop();
  const why = page.locator("#heater-why");
  await why.locator("summary").click();
  await expect(why).toHaveAttribute("open", "");

  fs.writeFileSync(
    path.join(served.pageDir, "index.html"),
    source.replace("Wiring the south feeder.", "Wired the south feeder."),
    "utf8",
  );
  await told(page);
  await expect(card).toContainText("Wired the south feeder.");
  await expect(why).toHaveAttribute("open", "");

  await card.locator(".lf-grip").focus();
  await page.keyboard.press("Enter");
  await page.keyboard.press("ArrowRight");
  await page.keyboard.press("Enter");
  await roundTrip(page);
  await expect(page.locator("#col-done #card-heater")).toHaveCount(1);
  await expect(card.locator(".lf-quiet")).toHaveText("my change");
  expect(await titleTop()).toBe(before);
  await expect(why).toHaveAttribute("open", "");
});

test("suggestion emphasis skips generated interface between changed words", async ({
  page,
  serve,
}) => {
  const served = await serve(NESTED_PROPOSAL_PAGE);
  await openPage(page, served.url);
  await page.locator('[data-lf-margin-for="route-ask"] .lf-margin-marker').click();
  await page.locator("#route .lf-pick").first().focus();
  const badges = page.locator("#route lf-option .lf-key-badge");
  await expect(
    page.locator("#route lf-option .lf-key-badge[data-lf-key-face]"),
  ).toHaveCount(2);
  await expect(badges).toHaveCount(2);
  await expect(badges.nth(0)).toHaveAttribute("data-lf-key-face", "1");
  await expect(badges.nth(1)).toHaveAttribute("data-lf-key-face", "2");

  // The emphasis is painted with static ranges, read here as live ones.
  const intersectsInserted = await page
    .locator("#nested-change lf-new > p")
    .evaluate((node) => {
      const ranges = [...(CSS.highlights.get("lf-sug-ins") ?? [])].map((painted) => {
        const range = document.createRange();
        range.setStart(painted.startContainer, painted.startOffset);
        range.setEnd(painted.endContainer, painted.endOffset);
        return range;
      });
      return ranges.some((range) => range.intersectsNode(node.firstChild!));
    });
  expect(
    intersectsInserted,
    "the proposal has to carry word-level insertion emphasis",
  ).toBe(true);

  const badgeOverlap = await badges.evaluateAll((nodes) => {
    const ranges = [...(CSS.highlights.get("lf-sug-ins") ?? [])].map((painted) => {
      const range = document.createRange();
      range.setStart(painted.startContainer, painted.startOffset);
      range.setEnd(painted.endContainer, painted.endOffset);
      return range;
    });
    return nodes.map((node) => ranges.some((range) => range.intersectsNode(node)));
  });
  expect(
    badgeOverlap,
    "the authored change's emphasis crossed into the question's generated key hints",
  ).toEqual([false, false]);
});

test("a body the module cannot draw says why beside its source", async ({
  page,
  serve,
}) => {
  const said: Record<string, string> = {
    "bad-label": "ariaLabel",
    "bad-mark": "Plot.barz is not a function",
    "bad-drawn": "rather than Plot.plot(...)",
    "bad-height": "as data-height on the element",
    "bad-offset": "marks[0] (text): dy is not a number",
    "bad-inset": "marks[0] (bar): insetTop is not a number",
    "bad-column":
      'a mark reads "hour", a column no row has. The rows have week, hours',
  };
  // Each refusal is the chart's own, so every bad body stands on one page.
  const source = leafPage(
    "bad charts",
    '<h1 id="t">Bad</h1>\n' +
      Object.entries(BAD_CHARTS)
        .map(
          ([chartId, body]) => `<lf-chart id="${chartId}"><pre>\n${body}\n</pre></lf-chart>`,
        )
        .join("\n"),
  );
  const served = await serve(source);
  await openPage(page, served.url);

  // The parser's own words, as this engine's parser says them.
  said["bad-syntax"] = await page.evaluate((body: string) => {
    try {
      // eslint-disable-next-line @typescript-eslint/no-implied-eval
      new Function(`return (\n${body}\n);`);
      return "";
    } catch (error) {
      return (error as Error).message;
    }
  }, BAD_CHARTS["bad-syntax"]!);

  const reports = Object.fromEntries(
    Object.keys(said).map((chartId) => [chartId, `<lf-chart id="${chartId}"> failed: `]),
  );
  for (const [chartId, words] of Object.entries(said)) {
    await expect(page.locator(`#${chartId} .lf-error`)).toContainText(words);
    const pre = page.locator(`#${chartId} > pre`);
    await expect(pre).toHaveText(BAD_CHARTS[chartId]!);
    await expect(pre).toBeVisible();
  }

  let reported: string[] = [];
  await expect
    .poll(
      async () => {
        const events = await served.readEvents();
        reported = events
          .filter((event) => event.kind === "error")
          .map((event) => String(event["text"] ?? ""));
        return reported.length;
      },
      { message: "not every refused chart reached the log as an error" },
    )
    .toBeGreaterThanOrEqual(Object.keys(said).length);

  await consumeBrowserErrors(page, ...Object.values(reports));
  for (const [chartId, words] of Object.entries(said)) {
    const prefix = reports[chartId]!;
    const mine = reported.filter((text) => text.startsWith(prefix));
    expect(mine, `${chartId}: ${JSON.stringify(reported)}`).toHaveLength(1);
    expect(mine[0], `${chartId}: ${JSON.stringify(reported)}`).toContain(words);
  }
  expect(reported).toHaveLength(Object.keys(said).length);
});
