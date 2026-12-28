/** Board, suggestion, question, and widget composition tests. */
import fs from "node:fs";
import path from "node:path";
import { openPanelThread } from "../harness/actions.ts";
import { expect, test } from "../harness/fixtures.ts";
import { BOARD_PAGE, NESTED_PROPOSAL_PAGE } from "../harness/pages.ts";
import { leafPage } from "../harness/serve.ts";
import { openPage, roundTrip, told } from "../harness/waits.ts";
import { consumeBrowserErrors } from "../harness/watches.ts";
import { appendAgentReply, appendComment } from "./threads/support.ts";

test.use({ watchShifts: false });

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
  "bad-interval":
    '{ariaLabel: "merged", x: {type: "utc"}, marks: [Plot.ruleY([0]), ' +
    'Plot.rectY([{day: "2026-03-02", n: 3}], {x: "day", y: "n", interval: "day", title: (d) => d.day})]}',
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
  const emphasis = await page.evaluate(() => {
    const ranges = [...(CSS.highlights.get("lf-sug-ins") ?? [])].map((painted) => {
      const range = document.createRange();
      range.setStart(painted.startContainer, painted.startOffset);
      range.setEnd(painted.endContainer, painted.endOffset);
      return range;
    });
    const inserted = document.querySelector("#nested-change lf-new > p")!.firstChild!;
    const keyBadges = [...document.querySelectorAll("#route lf-option .lf-key-badge")];
    return {
      inserted: ranges.some((range) => range.intersectsNode(inserted)),
      badges: keyBadges.map((node) =>
        ranges.some((range) => range.intersectsNode(node)),
      ),
    };
  });
  expect(
    emphasis.inserted,
    "the proposal has to carry word-level insertion emphasis",
  ).toBe(true);
  expect(
    emphasis.badges,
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
    "bad-column": 'a mark reads "hour", a column no row has. The rows have week, hours',
    "bad-interval": `an interval reads "2026-03-02", a string where it takes a date`,
  };
  // Each refusal is the chart's own, so every bad body stands on one page.
  const source = leafPage(
    "bad charts",
    '<h1 id="t">Bad</h1>\n' +
      Object.entries(BAD_CHARTS)
        .map(
          ([chartId, body]) =>
            `<lf-chart id="${chartId}"><pre>\n${body}\n</pre></lf-chart>`,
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
    Object.keys(said).map((chartId) => [
      chartId,
      `<lf-chart id="${chartId}"> failed: `,
    ]),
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

// A host with no browser posts a message's widgets unrun, so the user's browser is the
// first to draw this one, as its thread opens.
test("a reply's widget that cannot draw is reported as its thread opens", async ({
  page,
  serve,
}) => {
  const said = '<lf-chart id="t-bad"> failed: ';
  const served = await serve(
    leafPage("bad reply", '<h1 id="t">Bad</h1><p>The numbers are in the thread.</p>'),
  );
  const root = appendComment(served, "What do the numbers look like?");
  appendAgentReply(served, root, "See this.", {
    markup: `<lf-chart id="t-bad">\n<pre>\n${BAD_CHARTS["bad-label"]}\n</pre></lf-chart>`,
  });
  await openPage(page, served.url);
  const reported = async () =>
    (await served.readEvents())
      .filter((event) => event.kind === "error")
      .map((event) => event.text);
  expect(await reported()).toEqual([]);
  const thread = await openPanelThread(page, root);
  await expect(thread.locator("#t-bad .lf-error")).toContainText("ariaLabel");
  await consumeBrowserErrors(page, said);
  await expect.poll(reported).toEqual([expect.stringContaining(said)]);
});
