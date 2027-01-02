/** Real-browser `<lf-table>` checks (layout, focus, `ResizeObserver`, engine quirks).
 *  Pure state-machine tests live in `tests/runtime/lf-table-story.test.mjs`. */
import type { Page } from "playwright/test";
import {
  appendComment,
  boxOf,
  saveSource,
  storedDrafts,
} from "../../harness/actions.ts";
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

// The rows share one Tab stop, so a user left at nothing by a row finds the arrows dead and
// Done the next Tab, where the Enter meant for a row sends the answers.
test(
  "a comment goes back to the row it was made from",
  { tag: ["@firefox", "@webkit"] },
  async ({ page, serve }) => {
    const served = await serve(branches(...FOUR), { packages: ["table"] });
    await openPage(page, served.baseUrl);
    const view = page.locator(".lf-fp-view");
    const comment = async (close = () => page.keyboard.press("Escape")) => {
      await page.keyboard.press("c");
      await page.keyboard.type("only if cheap");
      await sending(page, "the comment", () => page.keyboard.press("Enter"));
      await expect(view).toBeFocused();
      await close();
      await expect(view).toBeHidden();
    };

    await test.step("from an answer clicked, which comments on the page", async () => {
      await answer(page, "nav", "Keep").locator(".lf-table-mark").click();
      await stands(page, { nav: ["answered", "Keep"] });
      await comment();
      await expect(page.locator("#nav")).toBeFocused();
      await page.keyboard.press("ArrowDown");
      await expect(page.locator("#tax")).toBeFocused();
    });

    await test.step("from an answer keyed, in a window with no room for a card", async () => {
      await resized(page, 600, 800);
      await page.keyboard.press("1");
      await stands(page, { tax: ["answered", "Delete"] });
      await comment();
      await expect(page.locator("#tax")).toBeFocused();
      await page.keyboard.press("ArrowDown");
      await expect(page.locator("#pdf")).toBeFocused();
    });

    await test.step("by the thread's ✕", async () => {
      await comment(() => page.locator(".lf-fp-close").click());
      await expect(page.locator("#pdf")).toBeFocused();
      await page.keyboard.press("ArrowUp");
      await expect(page.locator("#tax")).toBeFocused();
    });

    await test.step("by the ✕ of a thread's card, in a window with room for one", async () => {
      await resized(page, 1200, 800);
      await page.keyboard.press("ArrowUp");
      await expect(page.locator("#nav")).toBeFocused();
      await page.keyboard.press("c");
      await page.keyboard.type("only if cheap");
      await sending(page, "the comment", () => page.keyboard.press("Enter"));
      await page.locator(".lf-margin-preview-close").click();
      await expect(page.locator("#nav")).toBeFocused();
    });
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
  // It takes the place of the ring, which is wider than the key.
  expect(
    await navAgree.evaluate(
      (key) => getComputedStyle(key.parentElement!, "::before").opacity,
    ),
  ).toBe("0");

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
  await expect(page.locator(".lf-table-count")).toHaveText("None left: press Done");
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

test("a row answered in a comment settles without moving the marks, and the user can still change it", async ({
  page,
  serve,
}) => {
  // Each row has two lines of facts, beside which the word for a settled row has room.
  const source = branches(...FOUR).replaceAll(" commits<", " commits<br>by Ana<");
  const served = await serve(source, { packages: ["table"] });
  await openPage(page, served.baseUrl);
  for (const row of ["nav", "pdf"]) {
    await sending(page, `${row} kept`, () => answer(page, row, "Keep").click());
  }
  const count = page.locator(".lf-table-count");
  const done = page.getByRole("button", { name: "Done" });
  await sending(page, "Done with rows left", () => done.click());
  await expect(count).toHaveText("Sent, 2 left");

  // The agent settles the row the user never pressed, and their Done stands.
  const settled = source.replace('<tr id="tax"', '<tr id="tax" settled');
  await saveSource(served, page, settled);
  await expect(count).toHaveText("Sent, 1 left");
  await expect(done).toHaveAttribute("aria-pressed", "true");
  await stands(page, { tax: ["settled", ""] });
  await expectQuestions(page, 0);
  await sending(page, "the last row", () => answer(page, "csv", "Keep").click());
  await expect(count).toHaveText("None left: press Done");

  // Marks that no Done has sent keep the question open, though no row is left.
  await expectQuestions(page, 1);
  await sending(page, "Done with no row left", () => done.click());
  await expect(count).toHaveText("Sent, none left");
  await expectQuestions(page, 0);

  // Words replace a press, which leaves no mark of the user's on the row, and the Done that
  // sent it no longer stands. The other marks do.
  const replaced = settled.replace('<tr id="nav"', '<tr id="nav" invalidated settled');
  await saveSource(served, page, replaced);
  await stands(page, {
    csv: ["answered", "Keep"],
    nav: ["settled", ""],
    tax: ["settled", ""],
    pdf: ["answered", "Keep"],
  });
  await expect(done).toHaveAttribute("aria-pressed", "false");
  await expect(count).toHaveText("None left: press Done");
  await expectQuestions(page, 1);

  // A settled table asks for nothing, and its Done still sends a change of mind.
  await saveSource(
    served,
    page,
    replaced.replace('<lf-table id="branches"', '<lf-table id="branches" settled'),
  );
  await expect(count).toHaveText("None left");
  await expectQuestions(page, 0);
  await sending(page, "a press on a settled row", () =>
    answer(page, "tax", "Delete").click(),
  );
  await stands(page, { tax: ["answered", "Delete"] });
  await sending(page, "Done on a settled table", () => done.click());
  await expect(count).toHaveText("Sent, none left");
  await sending(page, "the press again", () => answer(page, "tax", "Delete").click());
  await stands(page, { tax: ["settled", ""] });
  // The ring's key follows the count, whose words changed as Done was taken back and as
  // the table settled.
  drainBrowserErrors(page, {
    code: "moved-without-input",
    node: ["#text", "span.lf-table-key"],
  });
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
  await table.getByRole("link", { name: "Next row left" }).click();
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

    await done.focus();
    await page.keyboard.press(nextControl(browserName));
    await expect(page.getByRole("link", { name: "Next row left" })).toBeFocused();
  },
);

// Firefox loses rows that stack only as it lays out the sheet (browser-support.md), and
// Playwright can't print from it, so this reads the layout its paper takes.
test(
  "Firefox's paper stacks a table that had its columns",
  { tag: "@firefox" },
  async ({ browserName, page, serve }) => {
    test.skip(browserName !== "firefox", "another engine prints what the sheet stacks");
    const served = await serve(branches(...FOUR), { packages: ["table"] });
    await openPage(page, served.baseUrl);
    const row = page.locator("#csv");
    await expect(row).toHaveCSS("display", "table-row");
    await page.emulateMedia({ media: "print" });
    await expect(row).not.toHaveCSS("display", "table-row");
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

    const filtered = branches(...FOUR).replace(
      "</head>",
      "<style>#tax { display: none }</style></head>",
    );
    const served = await serve(filtered, { packages: ["table"] });
    const context = await browser.newContext({
      viewport: { width: 390, height: 844 },
      hasTouch: true,
      isMobile: true,
    });
    const page = await context.newPage();
    await openPage(page, served.baseUrl);

    await sending(page, "an answer", () => answer(page, "csv", "Delete").tap());
    const box = await boxOf(page.getByRole("link", { name: "Next row left" }));
    expect(Math.round(Math.min(box.width, box.height))).toBeGreaterThanOrEqual(44);
    await page.touchscreen.tap(box.x + 2, box.y + box.height - 2);
    await expect(page).toHaveURL(/#nav$/);

    // On the narrowest phone the words give way to the controls.
    const done = page.getByRole("button", { name: "Done" });
    const { width } = await boxOf(done);
    await sending(page, "Done", () => done.tap());
    await expect(page.locator(".lf-table-count")).toHaveText(
      "Sent, 2 left \u00b7 1 hidden",
    );
    await page.setViewportSize({ width: 320, height: 700 });
    await expect.poll(async () => (await boxOf(done)).width).toBe(width);
    const next = await boxOf(page.getByRole("link", { name: "Next row left" }));
    expect(next.x + next.width).toBeLessThanOrEqual(320);
  },
);

for (const [device, size] of [
  ["desk", { width: 1280, height: 800 }],
  ["phone", { width: 390, height: 844 }],
] as const)
  test(
    `a long table's bar stays in sight and clear of the row the user goes to, on a ${device}`,
    { tag: ["@firefox", "@webkit"] },
    async ({ page, serve }) => {
      const rows = Array.from({ length: 40 }, (_, i): RowSpec => [`b${i}`, "Delete"]);
      // A page gives its cells room, which the bar takes none of.
      const source = branches(...rows).replace(
        "</head>",
        "<style>td { padding: 20px 8px }</style></head>",
      );
      const served = await serve(source, { packages: ["table"] });
      await page.setViewportSize(size);
      await openPage(page, served.baseUrl);
      const bar = page.locator(".lf-table-bar");
      await expect(bar).toBeInViewport({ ratio: 1 });
      const table = await boxOf(page.locator("#branches"));
      const inside = await boxOf(bar);
      expect(inside.x + inside.width).toBeLessThanOrEqual(table.x + table.width);
      const clear = async (row: string) => {
        await expect(page.locator(`#${row}`)).toBeFocused();
        await expect
          .poll(async () => {
            const [at, under] = [
              await boxOf(page.locator(`#${row}`)),
              await boxOf(bar),
            ];
            return at.y >= 0 && at.y + at.height <= under.y + 1;
          })
          .toBe(true);
      };

      await tabOnto(page.locator("#b0"));
      for (let i = 1; i <= 25; i++) {
        await page.keyboard.press("ArrowDown");
        await clear(`b${i}`);
      }
      await sending(page, "an answer", () => page.keyboard.press("Enter"));
      await clear("b26");
      await expect(page.locator(".lf-table-count")).toHaveText("39 left");

      await page.evaluate(() => scrollTo(0, 0));
      await page.getByRole("link", { name: "Next row left" }).click();
      await clear("b27");

      // A press on the track goes to the row it marks, and Enter on the last row comes
      // round to the first left rather than to Done.
      const track = await boxOf(page.locator(".lf-table-track"));
      await page.mouse.click(
        track.x + (track.width * 20.5) / 40,
        track.y + track.height / 2,
      );
      await clear("b20");
      await page.keyboard.press("End");
      await sending(page, "the last answer", () => page.keyboard.press("Enter"));
      await clear("b0");

      // The table's own foot is where the bar ends.
      await page.evaluate(() => scrollTo(0, document.documentElement.scrollHeight));
      const last = await boxOf(page.locator("#b39"));
      const foot = await boxOf(bar);
      expect(Math.abs(foot.y - (last.y + last.height))).toBeLessThanOrEqual(1);
    },
  );

const longTable = (rows: number, cell = "") =>
  branches(
    ...Array.from({ length: rows }, (_, i): RowSpec => [`b${i}`, "Delete"]),
  ).replaceAll(/<td>(\d+ commits)<\/td>/gu, `<td>$1${cell}</td>`);

for (const [where, style, box] of [
  ["the page", "body, main, lf-group, lf-table { margin: 0; padding: 0 }", ""],
  ["a box that scrolls", "", ' data-scrollable="start"'],
] as const)
  test(
    `the last row can be answered where the table ends ${where}`,
    { tag: ["@firefox", "@webkit"] },
    async ({ page, serve }) => {
      const source = longTable(40)
        .replace("</head>", `<style>${style}</style></head>`)
        .replace("<lf-table", `<div${box}><lf-table`)
        .replace("</lf-table>", "</lf-table></div>");
      const served = await serve(source, { packages: ["table"] });
      await openPage(page, served.baseUrl);
      await tabOnto(page.locator("#b0"));
      await page.keyboard.press("End");
      await expect(page.locator("#b39")).toBeFocused();
      await expect
        .poll(async () => {
          const row = await boxOf(page.locator("#b39"));
          return row.y + row.height - (await boxOf(page.locator(".lf-table-bar"))).y;
        })
        .toBeLessThanOrEqual(1);
      const mark = answer(page, "b39", "Keep").locator(".lf-table-mark");
      await sending(page, "the last row's answer", () => mark.click());
      await stands(page, { b39: ["answered", "Keep"] });
    },
  );

test(
  "a link Tab reaches in a row stands clear of the bar",
  { tag: ["@firefox", "@webkit"] },
  async ({ browserName, page, serve }) => {
    const source = longTable(30, ' <a href="https://example.org/">receipt</a>');
    const served = await serve(source, { packages: ["table"] });
    await page.setViewportSize({ width: 1200, height: 800 });
    await openPage(page, served.baseUrl);
    await tabOnto(page.locator("#b0"));
    const bar = page.locator(".lf-table-bar");
    for (let i = 0; i < 20; i++) {
      await page.keyboard.press(nextControl(browserName));
      const link = page.locator(`#b${i} a`);
      await expect(link).toBeFocused();
      const { y, height } = await boxOf(link);
      expect(y + height, `row ${i}`).toBeLessThanOrEqual((await boxOf(bar)).y);
    }
  },
);

test("rows bound to data are marked one at a time by key, and the marks and reasons come back", async ({
  page,
  serve,
}) => {
  const served = await serve(
    leafPage(
      "Outputs",
      '<lf-group id="ask"><h1>Is this reply good?</h1>' +
        '<lf-table id="replies" answers="Good, Bad" source="replies"></lf-table></lf-group>',
    ),
    { packages: ["table"] },
  );
  await served.setData(
    "replies",
    ["one", "two", "three", "four"].map((name) => ({
      id: `a-${name}`,
      body: `Reply ${name}`,
    })),
  );
  const shown = page.locator(".lf-one-card:visible");
  const marked = page.locator('.lf-one-answer[aria-pressed="true"]');
  const why = page.locator("lf-table leaf-text");
  const press = page.keyboard.press.bind(page.keyboard);
  await openPage(page, served.baseUrl);

  // A key marks the row, changes the mark and clears it, and stays there.
  await expect(shown).toContainText("Reply one");
  await press("1");
  await expect(marked).toContainText("Good");
  await press("2");
  await expect(marked).toContainText("Bad");
  await press("2");
  await expect(marked).toHaveCount(0);
  await press("2");

  // In the field everything typed is words.
  await press("Tab");
  await expect(why).toBeFocused();
  await page.keyboard.type("18 months is made up");
  await expect(marked).toContainText("Bad");
  await press("Enter");
  await expect(shown).toContainText("Reply two");

  // One undo takes the mark with its reason, and gives the words back on their row.
  await press("ControlOrMeta+z");
  await expect(shown).toContainText("Reply one");
  await expect(marked).toHaveCount(0);
  await expect(why).toHaveJSProperty("value", "18 months is made up");
  await press("2");

  // The arrows go through every row, and a reason can be emptied.
  await press("ArrowRight");
  await expect(shown).toContainText("Reply two");
  await press("1");
  await press("Tab");
  await page.keyboard.type("dull");
  await press("Enter");
  await expect(shown).toContainText("Reply three");
  await press("ArrowLeft");
  await expect(why).toHaveJSProperty("value", "dull");
  await press("Tab");
  await press("ControlOrMeta+A");
  await press("Backspace");
  await press("Escape");
  await press("Enter");

  await expect(shown).toContainText("Reply three");
  await press("2");
  await press("Tab");
  await page.keyboard.type("curt");
  await storedDrafts(page);
  await expect
    .poll(async () => (await served.readEvents()).at(-1)?.detail)
    .toEqual({ row: "a-three", answer: "Bad" });
  await page.reload();
  // The tab keeps the row, and the words typed there.
  await expect(shown).toContainText("Reply three");
  await expect(why).toHaveJSProperty("value", "curt");

  // A cleared row keeps its words in the field, and Done sends none of them.
  await page.getByRole("button", { name: "Forward" }).click();
  await expect(shown).toContainText("Reply four");
  await press("1");
  await press("Tab");
  await page.keyboard.type("unsure");
  await page.locator(".lf-one-answer", { hasText: "Good" }).click();
  await expect(marked).toHaveCount(0);
  await sending(page, "Done", () =>
    page.getByRole("button", { name: "Done" }).press("Enter"),
  );
  await expect
    .poll(async () => (await served.readEvents()).find(({ verb }) => verb === "done"))
    .toMatchObject({
      detail: {
        answered: { "a-one": "Bad", "a-two": "Good", "a-three": "Bad" },
        reasons: { "a-one": "18 months is made up", "a-three": "curt" },
        left: { "a-four": null },
      },
    });

  // Paper holds every row with its answer and reason.
  await why.click();
  await press("ControlOrMeta+A");
  await press("Backspace");
  await page.emulateMedia({ media: "print" });
  await expect(page.locator(".lf-one-said:visible")).toHaveText([
    "Bad: 18 months is made up",
    "Good",
    "Bad: curt",
    "Not answered",
  ]);
});
