/** Real-browser `<lf-table>` checks (layout, focus, `ResizeObserver`, engine quirks).
 *  Pure state-machine tests live in `tests/runtime/lf-table-story.test.mjs`. */
import type { Page } from "playwright/test";
import { appendComment, boxOf, saveSource } from "../../harness/actions.ts";
import { expect, test } from "../../harness/fixtures.ts";
import { leafPage } from "../../harness/serve.ts";
import {
  nextControl,
  openPage,
  resized,
  sending,
  tabOnto,
  told,
  waitForRevision,
  wordPoint,
} from "../../harness/waits.ts";
import { drainBrowserErrors } from "../../harness/watches.ts";
import { cardAtRest, marginCard } from "../threads/support.ts";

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
    await expect(page.locator(`#${row}`)).toHaveAttribute(
      "data-lf-table-row",
      standing,
    );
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

test(
  "a table settled in words takes one line, and a link to a row opens it",
  { tag: "@firefox" },
  async ({ page, serve }) => {
    const open = branches(...FOUR).replace(
      '<lf-table id="branches"',
      '<p><a id="go" href="#tax">The tax branch</a></p>$&',
    );
    const served = await serve(open, { packages: ["table"] });
    await openPage(page, served.baseUrl);
    await expectQuestions(page, 1);
    const settled = open
      .replace('answers="Delete, Keep"', 'answers="Delete, Keep" settled')
      .replace(/<tr id="\w+"/g, '$& data-answer="Delete"');
    await served.publish(2, settled, "You said to delete them all");
    await waitForRevision(page, 2);

    const fold = page.locator("#branches .lf-table-settled");
    await expect(fold).toHaveText("Settled: 4 Delete");
    await expectQuestions(page, 0);
    await expect(page.locator("#tax")).toBeHidden();
    expect((await boxOf(page.locator("#branches"))).height).toBe(
      (await boxOf(fold)).height,
    );

    await page.locator("#go").click();
    await expect(page.locator("#tax")).toBeVisible();
    await expect(fold).toHaveAttribute("aria-expanded", "true");
    await stands(page, { tax: ["answered", "Delete"], pdf: ["answered", "Delete"] });
  },
);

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
  await tabOnto(page.locator("#nav"));
  await page.keyboard.press("ArrowDown");
  await expect(page.locator("#pdf")).toBeFocused();
  await page.locator("#b").check();
  await expect(page.locator("#csv")).toHaveAttribute("tabindex", "0");
  await table.getByRole("link", { name: "2 left" }).click();
  await expect(page.locator("#csv")).toBeFocused();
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
