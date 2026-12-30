/** A table whose rows each take an answer: Done sends answered and left rows and
 *  closes the question until another answer arrives; Undo takes each back; a row says
 *  whether the agent has its answer; revisions
 *  preserve answers on their rows while `invalidated` rows ask again; filtered rows count
 *  as they stand; and every answer stays in the window at any width. */
import type { Page } from "playwright/test";
import { appendComment, boxOf, saveSource, undo } from "../../harness/actions.ts";
import { expect, test } from "../../harness/fixtures.ts";
import { leafPage } from "../../harness/serve.ts";
import {
  openPage,
  pastADoublePress,
  resized,
  sending,
  tabOnto,
  told,
  waitForRevision,
  wordPoint,
} from "../../harness/waits.ts";
import { drainBrowserErrors } from "../../harness/watches.ts";
import { claimPage, takeIn } from "../margin/helpers.ts";
import { cardAtRest, marginCard } from "../threads/support.ts";
import { nextControl } from "./helpers.ts";

type RowSpec = readonly [name: string, recommended: string | null];

const FOUR: readonly RowSpec[] = [
  ["csv", "Delete"],
  ["nav", "Delete"],
  ["tax", null],
  ["pdf", "Keep"],
];

function branches(...rows: readonly RowSpec[]): string {
  const drawn = rows
    .map(
      ([name, recommended], index) =>
        `<tr id="${name}"${recommended ? ` data-recommended="${recommended}"` : ""}><td>${name}</td><td>${index} commits</td></tr>`,
    )
    .join("");
  return leafPage(
    "Branches",
    '<lf-group id="ask"><h1>Which branches should I delete?</h1>' +
      '<lf-table id="branches" answers="Delete, Keep"><table>' +
      `<thead><tr><th>Branch</th><th>Unmerged</th></tr></thead><tbody>${drawn}</tbody></table></lf-table></lf-group>`,
  );
}

async function stands(
  page: Page,
  rows: Readonly<Record<string, readonly [standing: string, answer: string]>>,
): Promise<void> {
  for (const [row, [standing, answer]] of Object.entries(rows)) {
    await expect(page.locator(`#${row}`)).toHaveAttribute("data-lf-row", standing);
    const mark = standing === "left" ? ".lf-recommended" : "[aria-checked=true]";
    const marked = page
      .locator(`#${row} > [data-lf-answer]`)
      .filter({ has: page.locator(mark) });
    if (answer) await expect(marked).toHaveAttribute("data-lf-answer", answer);
    else await expect(marked).toHaveCount(0);
  }
}

const answer = (page: Page, row: string, value: string) =>
  page.locator(`#${row} [data-lf-answer=${value}]`);

const expectQuestions = (page: Page, count: number) =>
  expect(page.locator(".lf-fp-badge")).toHaveText(count ? String(count) : "");

test("Done sends the rows answered and closes the question", async ({
  page,
  serve,
}) => {
  const served = await serve(branches(...FOUR), { packages: ["table"] });
  await openPage(page, served.baseUrl);
  await stands(page, {
    csv: ["left", "Delete"],
    nav: ["left", "Delete"],
    tax: ["left", ""],
    pdf: ["left", "Keep"],
  });

  // Enter agrees with a row and moves on; a digit gives another answer.
  await tabOnto(page.locator("#csv"));
  await page.keyboard.press("Enter");
  await expect(page.locator("#nav")).toBeFocused();
  await page.keyboard.press("2");
  await expect(page.locator("#nav")).toBeFocused();
  await stands(page, { csv: ["answered", "Delete"], nav: ["answered", "Keep"] });

  // Enter stays on a row with no recommendation.
  await page.keyboard.press("Enter");
  await expect(page.locator("#tax")).toBeFocused();
  await page.keyboard.press("Enter");
  await expect(page.locator("#tax")).toBeFocused();
  await stands(page, { tax: ["left", ""] });

  const foot = page.locator("#branches tfoot");
  await expect(foot).toContainText("2 answered: 1 Delete, 1 Keep");
  await expect(foot.getByRole("link", { name: "2 left" })).toHaveAttribute(
    "href",
    "#tax",
  );
  await expect(foot.getByRole("link", { name: "1 changed" })).toHaveAttribute(
    "href",
    "#nav",
  );

  const done = page.getByRole("button", { name: "Done" });
  const readLastDone = async () => {
    const event = (await served.readEvents()).at(-1);
    expect([event?.["verb"], event?.["attention"]]).toEqual(["done", true]);
    return event?.["detail"] as Record<string, unknown>;
  };

  await sending(page, "a Done partway", () => done.click());
  await pastADoublePress(page);
  await done.click();
  await expect(done).toHaveAttribute("aria-pressed", "true");
  await expect(foot).toContainText("Done: 1 Delete, 1 Keep");
  expect(await readLastDone()).toEqual({
    answered: { csv: "Delete", nav: "Keep" },
    changed: ["nav"],
    left: { tax: null, pdf: "Keep" },
  });
  await expectQuestions(page, 0);
  await expect(foot.getByRole("link", { name: "2 left" })).toBeVisible();

  // A row answered after Done takes the answers back, and Done sends them all again.
  const readLast = async (count: number) =>
    (await served.readEvents()).slice(-count).map((event) => event["detail"]);
  await sending(page, "a later answer", () => answer(page, "tax", "Keep").click());
  await stands(page, { tax: ["answered", "Keep"] });
  await expect(done).toHaveAttribute("aria-pressed", "false");
  await expectQuestions(page, 1);
  expect(await readLast(2)).toEqual([{ value: null }, { row: "tax", answer: "Keep" }]);
  await sending(page, "the last answer", () => answer(page, "pdf", "Keep").click());
  expect(await readLast(1)).toEqual([{ row: "pdf", answer: "Keep" }]);
  await sending(page, "Done again", () => done.click());
  expect((await readLastDone())["left"]).toEqual({});

  // Each undo leaves the table and the answers the agent has agreeing.
  await undo(page);
  await expect(done).toHaveAttribute("aria-pressed", "false");
  await undo(page);
  await undo(page);
  await stands(page, { tax: ["left", ""], pdf: ["left", "Keep"] });
  await expect(done).toHaveAttribute("aria-pressed", "false");
  await undo(page);
  await expect(done).toHaveAttribute("aria-pressed", "true");
  await expectQuestions(page, 0);
});

test("a row's second tick says the agent has its answer", async ({
  isolatedSession,
  page,
  serve,
}) => {
  const served = await serve(branches(...FOUR), { packages: ["table"] });
  await claimPage(served, isolatedSession.env);
  await openPage(page, served.baseUrl);
  const ONE = { drawn: "check", title: null, row: "answered" };
  const TWO = { drawn: "delivered", title: "Delivered", row: "answered, delivered" };
  const ticks = (row: string) =>
    page.locator(`#${row}`).evaluate((el) => {
      const mark = el.querySelector("[aria-checked=true]")!;
      return {
        drawn: mark.querySelector(".lf-picked")!.getAttribute("data-lf-symbol"),
        title: mark.getAttribute("title"),
        row: el.getAttribute("aria-description")!.replace(/ (Delete|Keep)/, ""),
      };
    });
  const give = (row: string, value: string) =>
    sending(page, `${row}'s answer`, () => answer(page, row, value).click());
  const done = () =>
    sending(page, "Done", () => page.getByRole("button", { name: "Done" }).click());

  await give("csv", "Delete");
  await give("nav", "Keep");
  await takeIn(page, served);
  expect([await ticks("csv"), await ticks("nav")]).toEqual([ONE, ONE]);
  await done();
  expect([await ticks("csv"), await ticks("nav")]).toEqual([ONE, ONE]);
  await takeIn(page, served);
  expect([await ticks("csv"), await ticks("nav")]).toEqual([TWO, TWO]);

  // A row changed after Done takes every answer back, which the agent hears.
  await give("nav", "Delete");
  expect([await ticks("csv"), await ticks("nav")]).toEqual([ONE, ONE]);
  await takeIn(page, served);
  expect([await ticks("csv"), await ticks("nav")]).toEqual([ONE, ONE]);
  await done();
  expect([await ticks("csv"), await ticks("nav")]).toEqual([ONE, ONE]);
  await takeIn(page, served);
  expect([await ticks("csv"), await ticks("nav")]).toEqual([TWO, TWO]);
});

test(
  "Escape from a row's thread goes back to the row",
  { tag: "@webkit" },
  async ({ page, serve }) => {
    const served = await serve(branches(...FOUR), { packages: ["table"] });
    await openPage(page, served.baseUrl);
    const card = page.locator(".lf-margin-preview");

    await tabOnto(page.locator("#csv"));
    await page.keyboard.press("ArrowDown");
    await expect(page.locator("#nav")).toBeFocused();
    await page.keyboard.press("c");
    await expect(page.locator(".lf-response-control")).toBeFocused();
    await page.keyboard.type("only if cheap");
    await sending(page, "the comment on the row", () => page.keyboard.press("Enter"));
    await expect(card.locator(".lf-page-thread")).toBeFocused();

    await page.keyboard.press("Escape");
    await expect(card).toBeHidden();
    await expect(page.locator("#nav")).toBeFocused();
    await page.keyboard.press("2");
    await stands(page, { nav: ["answered", "Keep"] });
    await page.keyboard.press("ArrowDown");
    await expect(page.locator("#tax")).toBeFocused();
    await page.keyboard.press("1");
    await stands(page, { tax: ["answered", "Delete"] });

    await page.keyboard.press("t");
    await expect(card.locator(".lf-page-thread")).toBeFocused();
    await page.keyboard.press("Escape");
    await expect(card).toBeHidden();
    await expect(page.locator("#nav")).toBeFocused();
    await page.keyboard.press("ArrowUp");
    await expect(page.locator("#csv")).toBeFocused();

    await page.keyboard.press("t");
    await expect(card.locator(".lf-page-thread")).toBeFocused();
    await page.evaluate(() => {
      document.body.style.paddingBottom = "4000px";
      scrollTo(0, 3000);
    });
    await page.keyboard.press("Escape");
    await expect(card).toBeHidden();
    await expect(page.locator("#nav")).not.toBeFocused();
  },
);

test(
  "Escape goes back to the row once its thread has moved to other words",
  { tag: ["@firefox", "@webkit"] },
  async ({ page, serve }) => {
    const source = branches(...FOUR);
    const served = await serve(source, { packages: ["table"] });
    const root = await appendComment(served, "Is it merged?", {
      anchor: { element: "nav" },
    });
    await openPage(page, served.baseUrl);
    await page.keyboard.press("t");
    await expect(marginCard(page, root)).toBeFocused();
    await cardAtRest(page);
    const words = "Merged branches go to the archive.";
    await saveSource(
      served,
      page,
      source.replace("</lf-group>", `</lf-group><p id="archive">${words}</p>`),
    );
    await expect(page.locator("#archive")).toBeAttached();
    await served.appendEvent({
      kind: "reply",
      author: "agent",
      agent: "Claude",
      parent: root,
      revision: 2,
      text: "Yes, see the note.",
      anchor: { element: "archive", quote: words },
    });
    await told(page);
    await cardAtRest(page);
    drainBrowserErrors(page, { code: "moved-without-input" });

    await page.keyboard.press("Escape");
    await expect(page.locator("#nav")).toBeFocused();
    await page.keyboard.press("2");
    await stands(page, { nav: ["answered", "Keep"] });
  },
);

test("a second press clears a row's answer", async ({ page, serve }) => {
  const served = await serve(branches(...FOUR), { packages: ["table"] });
  await openPage(page, served.baseUrl);
  const done = page.getByRole("button", { name: "Done" });
  const keep = answer(page, "csv", "Keep");

  await sending(page, "an answer", () => keep.click());
  await sending(page, "another", () => answer(page, "nav", "Keep").click());
  await sending(page, "Done", () => done.click());
  await expect(done).toHaveAttribute("aria-pressed", "true");

  await sending(page, "the answer cleared", () => keep.click());
  await stands(page, { csv: ["left", "Delete"], nav: ["answered", "Keep"] });
  await expect(done).toHaveAttribute("aria-pressed", "false");
  await expect(page.locator("#branches tfoot")).toContainText("1 answered: 1 Keep");

  await page.locator("#csv").focus();
  await sending(page, "the answer by its number", () => page.keyboard.press("2"));
  await stands(page, { csv: ["answered", "Keep"] });
  await sending(page, "cleared by its number", () => page.keyboard.press("2"));
  await stands(page, { csv: ["left", "Delete"] });
  await sending(page, "Done with what is left", () => done.click());
  const last = (await served.readEvents()).at(-1);
  expect((last?.["detail"] as Record<string, unknown>)["answered"]).toEqual({
    nav: "Keep",
  });

  // With the last answer cleared, the agent holds none.
  await sending(page, "the last answer cleared", () =>
    answer(page, "nav", "Keep").click(),
  );
  await expect(done).toHaveAttribute("aria-pressed", "false");
  await expectQuestions(page, 1);
  expect(
    (await served.readEvents()).filter(({ verb }) => verb === "done").at(-1)?.[
      "detail"
    ],
  ).toEqual({ value: null });
});

test("a row says what its answer rests on", async ({ page, serve }) => {
  const folded = branches(...FOUR).replace(
    "<td>1 commits</td>",
    "<td>1 commits<details><summary>Which</summary>Move the bar</details></td>",
  );
  const served = await serve(folded, { packages: ["table"] });
  await openPage(page, served.url);

  const row = page.locator("#nav");
  await expect(row).toHaveAccessibleName("nav, Unmerged: 1 commits");
  await expect(row).toHaveAccessibleDescription("recommended Delete");
  await expect(page.locator("#tax")).toHaveAccessibleDescription("");
  await sending(page, "an answer", () => answer(page, "nav", "Keep").click());
  await expect(row).toHaveAccessibleDescription("answered Keep");
  await expect(page.locator(".lf-live")).toHaveText("Keep: nav");
  await expect(page.locator("#branches").getByRole("status")).toHaveCount(0);
});

test("a key stands clear of the name under it, and Enter sits on the focused recommendation", async ({
  page,
  serve,
}) => {
  const padded = branches(...FOUR).replace(
    '<lf-table id="branches"',
    '<style>th, td { padding: 4px 10px }</style><lf-table id="branches"',
  );
  const served = await serve(padded, { packages: ["table"] });
  await openPage(page, served.url);

  const footKey = page.locator("#branches tfoot .lf-table-key");
  await expect(footKey).toBeVisible();

  await page.locator("#csv").focus();
  await page.keyboard.press("ArrowDown");
  for (const name of await page.locator("th.lf-table-answer").all()) {
    const key = await boxOf(name.locator(".lf-key-badge"));
    const wordsY = await name.evaluate((cell) => {
      const range = document.createRange();
      const text = [...cell.childNodes].find((node) => node.nodeType === 3);
      if (!text) throw new Error("missing answer header text node");
      range.selectNode(text);
      return range.getBoundingClientRect().y;
    });
    expect(key.y + key.height).toBeLessThanOrEqual(wordsY + 1);
  }

  // Enter's badge stands on the focused row's unanswered recommendation alone.
  const navAgree = answer(page, "nav", "Delete").locator(
    ".lf-key-badge[data-lf-key-face]",
  );
  await expect(navAgree).toBeVisible();
  await expect(
    page.locator("#branches tbody .lf-key-badge[data-lf-key-face]"),
  ).toHaveCount(1);

  // Moving to a row without a recommendation, or answering the row, clears Enter's badge.
  await page.keyboard.press("ArrowDown");
  await expect(page.locator("#tax")).toBeFocused();
  await expect(
    page.locator("#branches tbody .lf-key-badge[data-lf-key-face]"),
  ).toHaveCount(0);

  await page.keyboard.press("ArrowUp");
  await expect(navAgree).toBeVisible();
  await sending(page, "an answer on nav", () => page.keyboard.press("2"));
  await expect(
    page.locator("#branches tbody .lf-key-badge[data-lf-key-face]"),
  ).toHaveCount(0);

  // Stacked rows label recommendations inline, hide the foot key, and keep Enter clear of the word.
  await resized(page, 400, 900);
  await expect(footKey).toBeHidden();
  await sending(page, "cleared nav", () => page.keyboard.press("2"));
  await expect(navAgree).toBeVisible();
  const keyBox = await boxOf(navAgree);
  const wordBox = await boxOf(answer(page, "nav", "Delete").locator(".lf-table-word"));
  expect(keyBox.x + keyBox.width).toBeLessThanOrEqual(wordBox.x + 1);
});

test("a ruling stays on its row through a revision", async ({ page, serve }) => {
  const served = await serve(branches(...FOUR), { packages: ["table"] });
  await openPage(page, served.baseUrl);
  await sending(page, "the change", () => answer(page, "nav", "Keep").click());
  await sending(page, "the confirmation", () => answer(page, "pdf", "Keep").click());

  const pageTwo = branches(
    ["csv", "Keep"],
    ["nav", "Delete"],
    ["new", "Delete"],
    ["pdf", "Delete"],
  ).replace("<td>2 commits</td>", "");
  await served.publish(2, pageTwo, "look again");
  await waitForRevision(page, 2);
  await stands(page, {
    csv: ["left", "Keep"],
    nav: ["answered", "Keep"],
    new: ["left", "Delete"],
    pdf: ["answered", "Keep"],
  });
});

test("a version keeps the answer cell under a resting pointer", async ({
  page,
  serve,
}) => {
  const long = (source: string) =>
    source.replace("</head>", "<style>main { min-height: 200vh }</style></head>");
  const served = await serve(long(branches(...FOUR)), { packages: ["table"] });
  await openPage(page, served.baseUrl);
  await answer(page, "nav", "Keep").hover({ position: { x: 5, y: 5 } });
  await served.publish(
    2,
    long(branches(["new", "Delete"], ...FOUR)),
    "one more branch",
  );
  await waitForRevision(page, 2);
  await sending(page, "a press without moving the mouse", async () => {
    await page.mouse.down();
    await page.mouse.up();
  });
  await stands(page, { csv: ["left", "Delete"], nav: ["answered", "Keep"] });
});

test("rows marked invalidated ask again with the rest kept, and re-answering as before still waits for Done", async ({
  page,
  serve,
}) => {
  const served = await serve(branches(...FOUR), { packages: ["table"] });
  await openPage(page, served.url);
  for (const row of ["csv", "nav", "tax", "pdf"]) {
    await sending(page, `${row} kept`, () => answer(page, row, "Keep").click());
  }
  const done = page.getByRole("button", { name: "Done" });
  await sending(page, "Done with every row answered", () => done.click());
  await expectQuestions(page, 0);

  // Invalidating one row and answering it with the same value still leaves Done unsent.
  await served.publish(
    2,
    branches(...FOUR).replace('<tr id="csv"', '<tr id="csv" invalidated'),
    "one to look at again",
  );
  await openPage(page, served.versionUrl(2));
  await expect(done).toHaveAttribute("aria-pressed", "false");
  await expectQuestions(page, 1);
  await sending(page, "the same answer", () => answer(page, "csv", "Keep").click());
  await expect(page.locator(".lf-table-sum")).toContainText("4 answered: 4 Keep");
  await expect(done).toHaveAttribute("aria-pressed", "false");
  await expectQuestions(page, 1);
  await sending(page, "Done again", () => done.click());
  await expect(done).toHaveAttribute("aria-pressed", "true");
  await expectQuestions(page, 0);

  // Rewriting one row and replacing another, both invalidated, keeps the rest and lands
  // `q` + `Tab` on the first invalidated row.
  let revised = branches(...FOUR.slice(0, 3), ["late", "Delete"]);
  for (const row of ["nav", "late"]) {
    revised = revised.replace(`<tr id="${row}"`, `<tr id="${row}" invalidated`);
  }
  await served.publish(3, revised, "two to look at");
  await openPage(page, served.baseUrl);
  await expectQuestions(page, 1);
  await stands(page, {
    csv: ["answered", "Keep"],
    nav: ["left", "Delete"],
    tax: ["answered", "Keep"],
    late: ["left", "Delete"],
  });

  await page.keyboard.press("q");
  await expect(page.locator("#ask")).toBeFocused();
  await page.keyboard.press("Tab");
  await expect(page.locator("#nav")).toBeFocused();
  for (const row of ["nav", "late"]) {
    await sending(page, `${row} answered`, () => answer(page, row, "Delete").click());
  }
  await sending(page, "Done on v3", () => done.click());
  await expectQuestions(page, 0);
});

test("a filter that swaps rows of one height moves the count", async ({
  page,
  serve,
}) => {
  const swapped = branches(...FOUR).replace(
    '<lf-table id="branches"',
    "<style>body:has(#a:checked) :is(#csv, #tax)," +
      "body:has(#b:checked) :is(#nav, #pdf) { display: none }</style>" +
      '<label><input id="a" type="radio" name="which"> A</label>' +
      '<label><input id="b" type="radio" name="which"> B</label>' +
      '<lf-table id="branches"',
  );
  const served = await serve(swapped, { packages: ["table"] });
  await openPage(page, served.url);

  const table = page.locator("#branches");
  await page.locator("#a").check();
  await expect(table.locator("tfoot")).toContainText("2 hidden");
  await expect(page.locator("#nav")).toHaveAttribute("tabindex", "0");
  await page.locator("#b").check();
  await expect(page.locator("#csv")).toHaveAttribute("tabindex", "0");
  await table.getByRole("link", { name: "2 left" }).click();
  await expect(page.locator("#csv")).toBeFocused();
});

test("a hidden row counts as it stands", async ({ page, serve }) => {
  const served = await serve(
    branches(...FOUR).replace(
      '<lf-table id="branches"',
      "<style>body:has(#mine:checked) :is(#csv, #tax) { display: none }</style>" +
        '<label><input id="mine" type="checkbox"> Only mine</label><lf-table id="branches"',
    ),
    { packages: ["table"] },
  );
  await openPage(page, served.baseUrl);
  await sending(page, "an answer on a row about to hide", () =>
    answer(page, "csv", "Keep").click(),
  );
  await page.locator("#mine").check();
  await expect(page.locator("#csv")).toBeHidden();

  await tabOnto(page.locator("#nav"));
  await page.keyboard.press("ArrowDown");
  await expect(page.locator("#pdf")).toBeFocused();
  await page.keyboard.press("Enter");
  await expect(page.getByRole("button", { name: "Done" })).toBeFocused();

  const foot = page.locator("#branches tfoot");
  await expect(foot).toContainText("2 answered: 2 Keep");
  await expect(foot).toContainText("1 hidden");
  await expect(foot.getByRole("link", { name: "1 left" })).toHaveAttribute(
    "href",
    "#nav",
  );
  await expect(foot.getByRole("link", { name: "1 hidden" })).toHaveCount(0);
  await sending(page, "Done with rows hidden", () => page.keyboard.press("Enter"));
  expect((await served.readEvents()).at(-1)?.["detail"]).toEqual({
    answered: { csv: "Keep", pdf: "Keep" },
    changed: ["csv"],
    left: { nav: "Delete", tax: null },
  });
});

test(
  "Done opens the foot clear of the icon",
  { tag: "@webkit" },
  async ({ browserName, page, serve }) => {
    const source = branches(...FOUR).replace(
      "</head>",
      "<style>body, main, lf-group { margin: 0; padding: 0; max-width: none }" +
        " lf-table, table { width: 100%; max-width: none } h1 { margin-block-start: 1200px }</style></head>",
    );
    const served = await serve(source, { packages: ["table"] });
    await openPage(page, served.baseUrl);

    await page.keyboard.press(".");
    await expect(page.locator(".lf-floating-panel")).toHaveAttribute(
      "data-lf-rest",
      "mark",
    );
    const done = page.getByRole("button", { name: "Done", exact: true });
    await sending(page, "a first answer", () => answer(page, "csv", "Delete").click());
    for (const width of [1280, 700, 390]) {
      await resized(page, width, 900);
      await page.evaluate(() => scrollTo(0, document.documentElement.scrollHeight));
      const box = await boxOf(done);
      const hit = await done.evaluate(
        (el, [x, y]) => el.contains(document.elementFromPoint(x, y)),
        [box.x + box.width / 2, box.y + box.height / 2] as const,
      );
      expect(hit, `Done obscured at width ${width}`).toBe(true);
    }

    const counts = page.locator("#branches tfoot").locator(".lf-table-sum");
    let width = 700;
    await resized(page, width, 900);
    const lineHeight = (await boxOf(counts)).height;
    while ((await boxOf(counts)).height === lineHeight) {
      width -= 20;
      await resized(page, width, 900);
    }
    await resized(page, width + 20, 900);
    // Both in view, so the press doesn't scroll the page.
    await page.evaluate(() => scrollTo(0, document.documentElement.scrollHeight));
    const before = await boxOf(done);
    await sending(page, "an answer", () => answer(page, "nav", "Keep").click());
    await expect(counts).toContainText("1 changed");
    expect((await boxOf(counts)).height).toBeGreaterThan(lineHeight);
    expect(await boxOf(done)).toEqual(before);

    await done.focus();
    for (const link of ["1 changed", "2 left"]) {
      await page.keyboard.press(nextControl(browserName));
      await expect(page.getByRole("link", { name: link })).toBeFocused();
    }
  },
);

test("every answer stays in the window", async ({ page, serve }) => {
  const names = [
    "Branch",
    "Author",
    "Last commit",
    "Unmerged",
    "Files",
    "Worth knowing",
  ];
  const cells = [
    "quarterly-report-export",
    "Priya",
    "9 months ago",
    "1,240,300",
    "18",
    "The importer it replaces still runs",
  ];
  const served = await serve(
    leafPage(
      "Branches",
      '<lf-group id="ask"><h1>Which branches should I delete?</h1>' +
        '<lf-table id="branches" answers="Delete, Keep"><table><thead><tr>' +
        names.map((n) => `<th>${n}</th>`).join("") +
        '</tr></thead><tbody><tr id="csv" data-recommended="Delete">' +
        cells.map((c) => `<td>${c}</td>`).join("") +
        "</tr></tbody></table></lf-table></lf-group>",
    ),
    { packages: ["table"] },
  );
  await openPage(page, served.baseUrl);

  const keep = answer(page, "csv", "Keep");
  const forms = new Set<boolean>();
  for (const width of [400, 720, 760, 800, 840, 880, 920, 1000, 1200]) {
    await resized(page, width, 900);
    const box = await boxOf(keep);
    expect(box.x + box.width, `width ${width}`).toBeLessThanOrEqual(width);
    expect(
      await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth),
      `width ${width}`,
    ).toBe(true);
    forms.add(await page.locator("#branches thead").isVisible());
  }
  expect(forms).toEqual(new Set([true, false]));

  await resized(page, 400, 900);
  const commit = await wordPoint(page.locator("#csv td").nth(2), "ago");
  await page.mouse.dblclick(commit.x, commit.y);
  expect(await page.evaluate(() => (getSelection()?.toString() ?? "").trim())).toBe(
    "ago",
  );
  await page.keyboard.press("Escape");
  await resized(page, 1200, 900);

  await sending(page, "a press low in the cell", async () => {
    const box = await boxOf(keep);
    await keep.click({ position: { x: box.width / 2, y: box.height - 4 } });
  });
  await stands(page, { csv: ["answered", "Keep"] });
});

test(
  "a finger goes to the first row left",
  { tag: "@webkit" },
  async ({ browser, browserName, serve }) => {
    test.skip(browserName === "firefox", "Playwright's Firefox emulates no phone");

    const served = await serve(branches(...FOUR), { packages: ["table"] });
    const context = await browser.newContext({
      viewport: { width: 390, height: 844 },
      hasTouch: true,
      isMobile: true,
    });
    const page = await context.newPage();
    await openPage(page, served.baseUrl);

    await sending(page, "an answer", () => answer(page, "csv", "Delete").tap());
    const box = await boxOf(page.getByRole("link", { name: "3 left" }));
    const done = await boxOf(page.getByRole("button", { name: "Done", exact: true }));
    expect(Math.round(Math.min(box.width, box.height))).toBeGreaterThanOrEqual(44);
    expect(box.y).toBeGreaterThanOrEqual(done.y + done.height);
    await page.touchscreen.tap(box.x + 2, box.y + box.height - 2);
    await expect(page).toHaveURL(/#nav$/);
  },
);
