/** Real-browser `<lf-filter>` and `NumberRange` checks (layout, scrolling menus,
 *  pointer/touch drags, engine quirks). Pure state-machine tests live in
 *  `tests/runtime/lf-filter-story.test.mjs`. */
import type { Locator, Page } from "playwright/test";
import { expect, test } from "../../harness/fixtures.ts";
import { leafPage } from "../../harness/serve.ts";
import {
  nextControl,
  openPage,
  rendered,
  resized,
  scrollSettled,
  select,
  told,
  waitForRevision,
  waitUntilReady,
  wordBox,
} from "../../harness/waits.ts";
import { consumeBrowserErrors } from "../../harness/watches.ts";

test(
  "the arrows go on through a filter's menu longer than it shows",
  { tag: ["@firefox", "@webkit"] },
  async ({ page, serve, browserName }) => {
    const rows = Array.from(
      { length: 60 },
      (_, i) =>
        `<details data-status="Status ${i}"><summary>Row ${i}</summary></details>`,
    ).join("");
    const served = await serve(
      leafPage("Statuses", `<lf-filter id="statuses" by="Status">${rows}</lf-filter>`),
    );
    await openPage(page, served.url);
    await page.getByRole("button", { name: "Filter by Status" }).focus();
    await page.keyboard.press("Enter");
    const menu = page.getByRole("group", { name: "Filter by Status" });
    const first = menu.getByRole("checkbox").first();
    await first.focus();
    const scrolled = () => menu.evaluate((box) => box.scrollTop);
    const press = async (key: string) => {
      const was = await scrolled();
      await page.keyboard.press(key);
      await expect.poll(scrolled).toBeGreaterThan(was);
      await scrollSettled(page);
      await rendered(page);
    };

    // Under Playwright, WebKit on a Mac scrolls nothing at an arrow key, on any page.
    const arrows = !(browserName === "webkit" && process.platform === "darwin");
    if (arrows) for (let i = 0; i < 6; i += 1) await press("ArrowDown");
    else await press("PageDown");
    await expect(first).not.toBeInViewport();
    await expect(menu.locator(":focus")).toHaveCount(1);
    await press("Space");
    await expect(menu.getByRole("checkbox", { checked: true })).toHaveCount(0);
    expect(await page.evaluate(() => scrollY)).toBe(0);

    const read = await scrolled();
    await page.keyboard.press(nextControl(browserName));
    await expect(
      menu.getByRole("checkbox").and(page.locator(":focus")),
    ).toBeInViewport();
    expect(await scrolled()).toBeGreaterThan(read / 2);
  },
);

test("a table's cells read apart, and each number in the language it is in", async ({
  page,
  serve,
}) => {
  const table = (cells: readonly string[][]) =>
    "<table><thead><tr><th>Preis</th><th>Nr.</th><th>Due</th></tr></thead><tbody>" +
    cells.map((row) => `<tr>${row.join("")}</tr>`).join("") +
    "</tbody></table>";
  const served = await serve(
    leafPage(
      "Invoices",
      `<lf-filter id="runs" numbers="Preis:€">${table([
        ['<td lang="de">1.200 €</td>', "<td>64</td>", "<td>2026-12-28</td>"],
        ['<td lang="de">3.400 €</td>', "<td>80</td>", "<td>2026-12-29</td>"],
        [
          '<td lang="de"><data value="1.250">1,25 €</data></td>',
          "<td>91</td>",
          "<td>2026-12-30</td>",
        ],
      ])}</lf-filter>` +
        '<div lang="de"><lf-filter id="round" numbers="Kosten:€"><ul>' +
        '<li data-kosten="12,50 €">Bus</li><li data-kosten="1.200 €">Bahn</li><li data-kosten="3.400 €">Flug</li></ul></lf-filter></div>' +
        '<lf-filter id="us" numbers="Size"><ul>' +
        '<li data-size="1.250">One</li><li data-size="2.500">Two</li><li data-size="1,5">Three</li></ul></lf-filter>',
    ),
  );
  await openPage(page, served.url);
  const ends = (name: string) => page.getByRole("textbox", { name });
  await expect(ends("Kosten from")).toHaveValue("12,50");
  await expect(ends("Kosten to")).toHaveValue("3.400,00");
  await expect(ends("Size from")).toHaveValue("1.250");
  await expect(ends("Size to")).toHaveValue("2.500");
  const preis = new Bars(page, "Preis, €");
  await preis.reads("1,250", "3.400,000", "3 of 3");
  await ends("Preis from").fill("1.200");
  await page.keyboard.press("Enter");
  await preis.reads("1.200,000", "3.400,000", "2 of 3");
  await ends("Preis from").fill("");
  await page.keyboard.press("Enter");

  const runs = page.locator("#runs");
  await runs.getByRole("searchbox", { name: "Find" }).fill("2026-12-28");
  await expect(runs.getByRole("status")).toHaveText("1 of 3");
  await expect(page.getByText("2026-12-29")).toBeHidden();
  await consumeBrowserErrors(page, "reads no number in “1,5”, under Size");
});

test("following a link reveals a row without losing the search", async ({
  page,
  serve,
}) => {
  const served = await serve(
    leafPage(
      "Reading list",
      '<a href="#notes">Go to notes</a>' +
        '<lf-filter id="reading"><p id="notes">Field notes</p>' +
        "<p>Flight log</p></lf-filter>",
    ),
  );
  await openPage(page, served.url);

  const search = page.getByRole("searchbox", { name: "Find", exact: true });
  await search.fill("flight");
  const notes = page.getByText("Field notes");
  await expect(notes).toBeHidden();
  await page.getByRole("link", { name: "Go to notes" }).click();
  await expect(notes).toBeVisible();
  // The link shows the row at once, and the filter lets it go as it next draws.
  await expect(notes).not.toHaveAttribute("data-lf-filter-hidden");
  await expect(search).toHaveValue("flight");
  await search.click();
  await search.fill("log");
  await expect(notes).toBeHidden();
});

test("a search pressed as a link lands keeps the words typed next", async ({
  page,
  serve,
}) => {
  const served = await serve(
    leafPage(
      "Reading list",
      '<a href="#notes">Go to notes</a>' +
        '<lf-filter id="reading"><p id="notes">Field notes</p>' +
        "<p>Flight log</p></lf-filter>",
    ),
  );
  await openPage(page, served.url);
  const search = page.getByRole("searchbox", { name: "Find", exact: true });
  await search.fill("flight");
  const notes = page.getByText("Field notes");
  await expect(notes).toBeHidden();

  const held = await page.evaluateHandle(() => {
    const heard = Promise.withResolvers<void>();
    const release = Promise.withResolvers<void>();
    const listen = window.addEventListener.bind(window);
    Object.assign(window, {
      addEventListener: (type: string, hear: EventListener, options?: object) =>
        listen(
          type,
          type === "hashchange"
            ? (event) => {
                heard.resolve();
                void release.promise.then(() => hear(event));
              }
            : hear,
          options,
        ),
    });
    return { heard: heard.promise, release: release.resolve };
  });
  await page.getByRole("link", { name: "Go to notes" }).click();
  await held.evaluate(({ heard }) => heard);
  await search.click();
  await held.evaluate(({ release }) => release());
  await scrollSettled(page);
  await page.keyboard.type(" log");
  await expect(search).toHaveValue("flight log");
  await expect(notes).toBeHidden();
});

test("filter renders every field as a multiselect menu in authored order", async ({
  page,
  serve,
}) => {
  const fourValues = Array.from(
    { length: 4 },
    (_, i) => `<p data-status="S${i + 1}" data-kind="K${i + 1}">Item ${i + 1}</p>`,
  ).join("");
  const fiveValues = Array.from(
    { length: 5 },
    (_, i) =>
      `<p data-reason="R${i + 1}" data-kind="K${i + 1 <= 3 ? 1 : 2}">Row ${i + 1}</p>`,
  ).join("");
  const served = await serve(
    leafPage(
      "Filter controls",
      `<lf-filter id="four" by="Status, Kind">${fourValues}</lf-filter>` +
        `<lf-filter id="five" by="Reason, Kind">${fiveValues}</lf-filter>`,
    ),
  );
  await openPage(page, served.url);

  const four = page.locator("#four");
  await expect(four.getByRole("radiogroup")).toHaveCount(0);
  await expect(four.getByRole("button", { name: "Filter by Status" })).toBeVisible();
  await expect(four.getByRole("button", { name: "Filter by Kind" })).toBeVisible();

  const five = page.locator("#five");
  await expect(five.getByRole("radiogroup")).toHaveCount(0);
  const search = five.getByRole("searchbox", { name: "Find", exact: true });
  const reasonBtn = five.getByRole("button", { name: "Filter by Reason" });
  const kindBtn = five.getByRole("button", { name: "Filter by Kind" });
  await expect(reasonBtn).toBeVisible();
  await expect(kindBtn).toBeVisible();
  // At rest, menu triggers show only their field label (no misleading count).
  expect((await reasonBtn.innerText()).trim()).toBe("Reason");

  const searchBox = await search.boundingBox();
  const reasonBox = await reasonBtn.boundingBox();
  const kindBox = await kindBtn.boundingBox();
  if (!searchBox || !reasonBox || !kindBox) {
    throw new Error("filter controls missing bounding box");
  }
  expect(searchBox.x).toBeLessThan(reasonBox.x);
  expect(reasonBox.x).toBeLessThan(kindBox.x);

  const kindXBefore = kindBox.x;
  await reasonBtn.click();
  const menu = five.getByRole("group", { name: "Filter by Reason" });
  await expect(menu).toBeVisible();
  expect(await menu.locator(".lf-filter-menu-val").allInnerTexts()).toEqual([
    "R1",
    "R2",
    "R3",
    "R4",
    "R5",
  ]);
  await menu.getByRole("checkbox", { name: /R1/ }).click();
  await menu.getByRole("checkbox", { name: /R2/ }).click();
  await expect(five.getByText("2 of 5")).toBeVisible();
  await expect(five.getByText("Row 1")).toBeVisible();
  await expect(five.getByText("Row 2")).toBeVisible();
  await expect(five.getByText("Row 3")).toBeHidden();

  // Active trigger shows selection count while `data-lf-room` keeps 0px horizontal shift.
  const activeReason = five.getByRole("button", { name: "Reason (2 selected)" });
  await expect(activeReason).toHaveAttribute("aria-pressed", "true");
  const kindBoxAfter = await kindBtn.boundingBox();
  if (!kindBoxAfter) throw new Error("kind button missing bounding box");
  expect(Math.abs(kindBoxAfter.x - kindXBefore)).toBeLessThan(0.5);

  await menu.getByRole("button", { name: "Clear" }).click();
  await expect(five.getByText("5 of 5")).toBeVisible();
});

test("filter wraps lf-options with a selection choice, held rows, keyboard, and done", async ({
  page,
  serve,
}) => {
  const optionsHtml = `
    <a href="#opt-4">Jump to Delta</a>
    <lf-group id="pick-group" label="Choose packages">
      <lf-filter id="pick-filter" by="Reason, Kind">
        <header class="cols"><span>Name</span><span>Reason</span></header>
        <lf-options id="pick-list" multiple no-other>
          <lf-option id="opt-1" selected data-reason="unused" data-kind="app">Alpha</lf-option>
          <lf-option id="opt-2" data-reason="installed" data-kind="app">Beta</lf-option>
          <lf-option id="opt-3" selected data-reason="unused" data-kind="cli">Gamma</lf-option>
          <lf-option id="opt-4" data-reason="borderline" data-kind="cli">Delta</lf-option>
        </lf-options>
      </lf-filter>
    </lf-group>
  `;
  const served = await serve(leafPage("Selectable filter", optionsHtml));
  await openPage(page, served.url);
  const flt = page.locator("#pick-filter");

  // Direct <lf-options> is filtered via FilterShare (sibling header stays visible and uncounted).
  await expect(flt.getByText("4 of 4 · 2 selected")).toBeVisible();
  await expect(flt.locator("header.cols")).toBeVisible();
  await expect(flt.getByRole("button", { name: "Filter by Reason" })).toBeVisible();
  const unselected = flt.getByRole("radio", { name: "Unselected" });
  await expect(unselected).toBeVisible();

  // Filtering to Unselected shows the two unticked rows; hidden options leave 0px height.
  await unselected.click();
  await expect(unselected).toBeChecked();
  await expect(flt.getByText("2 of 4 · 2 selected")).toBeVisible();
  await expect(page.locator("#opt-1")).toBeHidden();
  await expect(page.locator("#opt-2")).toBeVisible();
  await expect(page.locator("#opt-3")).toBeHidden();
  await expect(page.locator("#opt-4")).toBeVisible();
  expect(
    await page.locator("#opt-1").evaluate((el) => el.getBoundingClientRect().height),
  ).toBe(0);

  // Digit key 1 must not toggle filtered-out #opt-1.
  await page.locator("#opt-2 .lf-pick").focus();
  await page.keyboard.press("1");
  await expect(flt.getByText("2 of 4 · 2 selected")).toBeVisible();
  await expect(page.locator("#opt-1")).toHaveAttribute("selected", "");

  // Ticking Beta while in Unselected updates selected count without ejecting the row.
  await page.locator("#opt-2 .lf-pick").click();
  await expect(flt.getByText("2 of 4 · 3 selected")).toBeVisible();
  await expect(page.locator("#opt-2")).toBeVisible();

  // ArrowDown skips hidden #opt-3 and moves straight from #opt-2 to #opt-4.
  await page.locator("#opt-2 .lf-pick").focus();
  await page.keyboard.press("ArrowDown");
  await expect(page.locator("#opt-4 .lf-pick")).toBeFocused();

  // Arrow back to All, filter to unused, and reveal #opt-4 via anchor link.
  await unselected.focus();
  await page.keyboard.press("ArrowLeft");
  await expect(flt.getByText("3 of 4 · 3 selected")).toBeVisible();
  await page.keyboard.press("ArrowLeft");
  await expect(flt.getByRole("radio", { name: "All" })).toBeChecked();
  await flt.getByRole("button", { name: "Filter by Reason" }).click();
  await flt.getByRole("checkbox", { name: /unused/ }).click();
  await expect(flt.getByText("2 of 4 · 3 selected")).toBeVisible();
  await expect(page.locator("#opt-4")).toBeHidden();
  await page.getByRole("link", { name: "Jump to Delta" }).click();
  await expect(page.locator("#opt-4")).toBeVisible();

  // Reloading with kept filter criteria keeps sibling header visible from first render.
  await page.reload();
  await waitUntilReady(page);
  await expect(flt.locator("header.cols")).toBeVisible();
  await expect(flt.getByText("2 of 4 · 3 selected")).toBeVisible();
  await expect(page.locator("#opt-4")).toBeHidden();

  // Done still records the group's selection normally.
  const done = page.getByRole("button", { name: "Done" });
  await done.click();
  await expect(done).toHaveAttribute("aria-pressed", "true");
});

test("options in a filter wider than the column are as wide as the filter", async ({
  page,
  serve,
}) => {
  const served = await serve(
    leafPage(
      "Wide filter",
      '<lf-group id="ask" label="Which one?">' +
        '<lf-filter id="wide"><lf-options id="picks">' +
        '<lf-option id="one">One</lf-option><lf-option id="two">Two</lf-option>' +
        "</lf-options></lf-filter></lf-group>",
      { head: "<style>#wide { width: 1000px; max-width: none }</style>" },
    ),
  );
  await openPage(page, served.url);
  await resized(page, 1600, 900);

  const whole = await page
    .locator("#wide")
    .evaluate((el) => el.getBoundingClientRect().width);
  const picksWidth = await page
    .locator("#picks")
    .evaluate((el) => el.getBoundingClientRect().width);
  expect(whole).toBeGreaterThan(900);
  expect(Math.abs(picksWidth - whole)).toBeLessThanOrEqual(1);
});

test("a filtered list of names takes its ends from the names that show", async ({
  page,
  serve,
}) => {
  const served = await serve(
    leafPage(
      "Filtered names",
      '<lf-group id="ask" label="Which one?">' +
        '<lf-filter id="names"><lf-options id="picks" no-other>' +
        '<lf-option id="one">Alder</lf-option><lf-option id="two">Birch oak</lf-option>' +
        '<lf-option id="three">Cedar oak</lf-option><lf-option id="four">Elm</lf-option>' +
        "</lf-options></lf-filter></lf-group>",
    ),
  );
  await openPage(page, served.url);

  const readEnds = (selector: string) =>
    page.locator(selector).evaluate((option) => {
      const s = getComputedStyle(option);
      return [s.marginTop, s.borderTopLeftRadius, s.borderBottomLeftRadius];
    });
  const first = await readEnds("#one");
  const last = await readEnds("#four");

  await page.locator("#names").getByRole("searchbox").fill("oak");
  await expect(page.locator("#names [data-lf-filter-hidden]")).toHaveCount(2);
  expect(await readEnds("#two")).toEqual(first);
  expect(await readEnds("#three")).toEqual(last);
});

test(
  "the words typed after a search is cleared go in the search",
  { tag: ["@firefox", "@webkit"] },
  async ({ page, serve }) => {
    const served = await serve(
      leafPage(
        "Names",
        `<p id="note">A note beside the names.</p>
        <lf-filter id="names"><ul><li>Oak</li><li>Cedar</li></ul></lf-filter>`,
      ),
    );
    await openPage(page, served.url);
    const search = page.getByRole("searchbox", { name: "Find", exact: true });
    await search.fill("oak");
    await page.locator("#note").click();
    await expect(search).not.toBeFocused();

    await page.getByRole("button", { name: "Clear entry" }).click();
    await page.keyboard.type("cedar");
    await expect(search).toHaveValue("cedar");
  },
);

test("a filter's clear stays whole beside a long field name", async ({
  page,
  serve,
}) => {
  const field = "team that owns the service and answers for it when it breaks at night";
  const data = `data-${field.replaceAll(" ", "-")}`;
  const served = await serve(
    leafPage(
      "Services",
      `<lf-filter id="services" by="${field}">` +
        `<p ${data}="Payments">Checkout</p>` +
        `<p ${data}="Search">Index</p></lf-filter>`,
    ),
  );
  await openPage(page, served.url);
  await resized(page, 390, 844);

  await page.getByRole("button", { name: /^Filter by/ }).click();
  const clear = page.getByRole("button", { name: "Clear", exact: true });
  await expect(clear).toBeVisible();
  const rects = await clear.evaluate((el) => {
    const words = document.createRange();
    words.selectNodeContents(el);
    return words.getClientRects().length;
  });
  expect(rects).toBe(1);
});

/** Ten runs of 2 to 11 minutes, each a dollar and a half dearer than the last, and
 *  one that hasn't started. `more` adds runs of other lengths at the dearest's price. */
function runsPage(...more: number[]): string {
  const durations = [...Array.from({ length: 10 }, (_, i) => i + 2), ...more];
  const rows = durations
    .map(
      (n) =>
        `<tr id="run-${n}"><td>Run ${n}</td><td>${n % 2 ? "api" : "web"}</td>` +
        `<td>${n} min</td><td>$${(Math.min(n - 1, 10) * 1.5).toFixed(2)}</td></tr>`,
    )
    .join("");
  return leafPage(
    "Runs",
    '<p><a href="#run-11">The longest run</a></p>' +
      '<lf-filter id="runs" by="Repo" numbers="Duration:min, Cost:$"><table>' +
      "<thead><tr><th>Run</th><th>Repo</th><th>Duration</th><th>Cost</th></tr></thead>" +
      `<tbody>${rows}<tr><td>Queued</td><td>api</td><td></td><td></td></tr></tbody>` +
      "</table></lf-filter>",
  );
}

/** A field of numbers in the filter `#runs`, whose bars stand a minute apart. */
class Bars {
  readonly page: Page;
  readonly field: Locator;
  readonly plot: Locator;

  constructor(page: Page, name: string = "Duration, min") {
    this.page = page;
    this.field = page.locator("#runs").getByRole("group", { name, exact: true });
    this.plot = this.field.locator(".lf-filter-plot");
  }

  async at(bar: number): Promise<readonly [number, number]> {
    const box = await this.plot.locator("> i").nth(bar).boundingBox();
    if (!box) throw new Error(`bar ${bar} missing bounding box`);
    return [box.x + box.width / 2, box.y + box.height / 2];
  }

  async drag(start: number, ...through: number[]): Promise<void> {
    const [x, y] = await this.at(start);
    await this.page.mouse.move(x, y);
    await this.page.mouse.down();
    for (const bar of through) {
      const [nextX, nextY] = await this.at(bar);
      await this.page.mouse.move(nextX, nextY, { steps: 4 });
    }
  }

  async reads(start: string, end: string, rows: string): Promise<void> {
    await expect(this.field.getByRole("textbox", { name: "from" })).toHaveValue(start);
    await expect(this.field.getByRole("textbox", { name: "to" })).toHaveValue(end);
    await expect(this.page.locator("#runs").getByRole("status")).toHaveText(rows);
  }
}

test(
  "Undo takes back words typed in Search",
  { tag: "@firefox" },
  async ({ page, serve }) => {
    const served = await serve(runsPage());
    await openPage(page, served.url);
    const search = page.getByRole("searchbox", { name: "Find", exact: true });
    await search.focus();
    await page.keyboard.insertText("api");
    await expect(page.getByRole("status")).toHaveText("6 of 11");
    await page.keyboard.press("ControlOrMeta+z");
    await expect(search).toHaveValue("");
  },
);

test("a range keeps the bars it covers and no other rows", async ({ page, serve }) => {
  // Style Duration narrow from initial load rather than injecting a stylesheet mid-test,
  // which shifts `span.lf-filter-range` passively once `Reset`'s input rendering closes.
  const served = await serve(
    runsPage().replace(
      "</head>",
      '<style>.lf-filter-number[aria-label="Duration, min"] { inline-size: 90px }</style></head>',
    ),
  );
  await openPage(page, served.url);
  const cost = new Bars(page, "Cost, $");
  await cost.drag(0, 1);
  await page.mouse.up();
  await cost.reads("1.50", "2.99", "1 of 11 · 1 has no Cost");
  await page.getByRole("button", { name: "Reset" }).click();

  const duration = new Bars(page);
  const [x, y] = await duration.at(6);
  const [nextX] = await duration.at(7);
  await page.mouse.click(x, y);
  await duration.reads("8", "8", "1 of 11 · 1 has no Duration");
  const half = (nextX - x) / 2;
  const [bar3X] = await duration.at(3);
  await page.mouse.move(x - half, y);
  await page.mouse.down();
  await page.mouse.move(bar3X - half, y, { steps: 4 });
  await page.mouse.up();
  await duration.reads("5", "8", "4 of 11 · 1 has no Duration");

  // Clicking a range box selects its number so typing replaces it rather than appending.
  await duration.field.getByRole("textbox", { name: "to" }).click();
  await page.keyboard.type("6");
  await page.keyboard.press("Enter");
  await duration.reads("5", "6", "2 of 11 · 1 has no Duration");
  await duration.field.getByRole("button", { name: "Clear Duration" }).click();
  await duration.reads("2", "11", "11 of 11");
});

test("a finger scrolls past the bars and filters sideways", async ({
  browser,
  browserName,
  serve,
}) => {
  test.skip(browserName === "firefox", "Playwright's Firefox emulates no phone");

  // More numbers than fit in half a phone's width could stand under these bars.
  const served = await serve(runsPage(40, 90, 600, 7000));
  const context = await browser.newContext({
    viewport: { width: 390, height: 500 },
    hasTouch: true,
    isMobile: true,
  });
  const page = await context.newPage();
  await openPage(page, served.url);
  const duration = new Bars(page);
  const names = duration.field.locator(".lf-filter-axis > span");
  await expect(names.nth(1)).toBeVisible();
  const boxes = await Promise.all(
    (await names.all()).map((name) => name.boundingBox()),
  );
  for (let i = 0; i + 1 < boxes.length; i += 1) {
    const a = boxes[i]!;
    const b = boxes[i + 1]!;
    expect(a.x + a.width, JSON.stringify(boxes)).toBeLessThan(b.x);
  }
  await duration.plot.scrollIntoViewIfNeeded();
  const cdp = await context.newCDPSession(page);
  try {
    const swipe = async (x: number, y: number, dx: number, dy: number) => {
      await cdp.send("Input.dispatchTouchEvent", {
        type: "touchStart",
        touchPoints: [{ x, y }],
      });
      for (let step = 1; step <= 8; step += 1) {
        const point = { x: x + (dx * step) / 8, y: y + (dy * step) / 8 };
        await cdp.send("Input.dispatchTouchEvent", {
          type: "touchMove",
          touchPoints: [point],
        });
      }
      await cdp.send("Input.dispatchTouchEvent", {
        type: "touchEnd",
        touchPoints: [],
      });
    };

    const swipeUp = async (x: number, y: number) => {
      const scrolled = await page.evaluate(() => scrollY);
      await swipe(x, y, 0, -120);
      const moved = await page.waitForFunction((from) => scrollY > from, scrolled);
      await moved.dispose();
      await scrollSettled(page);
    };
    // A vertical swipe's momentum can leave the bars mostly above the 500px viewport
    // (where `scrollIntoViewIfNeeded` is a no-op if the bottom edge still intersects);
    // center the plot before the next swipe.
    const center = async () => {
      await duration.plot.evaluate((el) =>
        el.scrollIntoView({ block: "center", behavior: "instant" }),
      );
      await scrollSettled(page);
    };

    await swipeUp(...(await duration.at(2)));
    await duration.reads("2", "7,000", "15 of 15");

    await center();
    const [startX, startY] = await duration.at(1);
    const [endX] = await duration.at(3);
    await swipe(startX, startY, endX - startX, 0);
    await duration.reads("3", "9", "7 of 15 · 1 has no Duration");

    // The same from a knob, where the hand is seldom level.
    const rightKnob = async (): Promise<[number, number]> => {
      await center();
      const [x, y] = await duration.at(3);
      const [nextX] = await duration.at(4);
      return [(x + nextX) / 2, y];
    };
    await swipeUp(...(await rightKnob()));
    await duration.reads("3", "9", "7 of 15 · 1 has no Duration");
    const [knobX, knobY] = await rightKnob();
    const [furtherX] = await duration.at(5);
    const [nearerX] = await duration.at(3);
    await swipe(knobX, knobY, furtherX - nearerX, 8);
    await duration.reads("3", "19", "9 of 15 · 1 has no Duration");

    const start = duration.field.getByRole("textbox", { name: "from" });
    const box = await start.boundingBox();
    if (!box) throw new Error("the first number is not drawn");
    await page.touchscreen.tap(box.x - 10, box.y + box.height / 2);
    await expect(start).toBeFocused();

    // Safari can end a quick scroll as it ends a tap, its pointercancel too late.
    await duration.plot.evaluate((el) => (el.style.touchAction = "none"));
    for (const drift of [0, furtherX - nearerX]) {
      const [x, y] = await duration.at(1);
      await swipe(x, y, drift, -120);
      await duration.reads("3", "19", "9 of 15 · 1 has no Duration");
    }
  } finally {
    await cdp.detach();
  }
});

test("Return in a phone's search puts the keyboard away", async ({
  browser,
  browserName,
  serve,
}) => {
  test.skip(browserName === "firefox", "Playwright's Firefox emulates no phone");

  const served = await serve(runsPage(40, 90, 600, 7000));
  const context = await browser.newContext({
    viewport: { width: 390, height: 500 },
    hasTouch: true,
    isMobile: true,
  });
  const page = await context.newPage();
  await openPage(page, served.url);
  const search = page.getByRole("searchbox", { name: "Find", exact: true });
  await search.tap();
  await page.keyboard.type("7000");
  await expect(search).toBeFocused();
  await page.keyboard.press("Enter");
  await expect(search).not.toBeFocused();
  await expect(search).toHaveValue("7000");
});

test("a range of numbers outlasts a revision that redraws its bars", async ({
  page,
  serve,
}) => {
  // The revision adds two longer runs, so the bars grow by powers of ten instead of a
  // minute each. It waits for the drag under way, and the range set by it stands.
  const served = await serve(runsPage());
  await openPage(page, served.baseUrl);
  const duration = new Bars(page);
  await duration.drag(1, 3);
  await duration.reads("3", "5", "3 of 11 · 1 has no Duration");

  await served.publish(2, runsPage(40, 90), "add the long runs");
  await told(page);
  expect(
    await page
      .locator("meta[name=lf-revision][data-lf-runtime]")
      .getAttribute("content"),
    "the revision replaced the bars under the reader's hand",
  ).toBe("1");

  await page.mouse.up();
  await waitForRevision(page, 2);
  await duration.reads("3", "5", "3 of 13 · 1 has no Duration");
});

test("a filter reads a table and a list as the author wrote them", async ({
  page,
  serve,
}) => {
  // The table's rows are the filter's through a scroll box, and a card that holds a
  // table is still one row.
  const served = await serve(
    runsPage()
      .replace("<table>", '<div style="overflow-x: auto"><table>')
      .replace(
        "</table></lf-filter>",
        '</table></div></lf-filter><lf-filter id="fruit"><ul><li>Apple</li>' +
          "<li>Pear</li></ul><div>Quince<table><tbody><tr><td>Sour</td></tr>" +
          "<tr><td>Yellow</td></tr></tbody></table></div></lf-filter>",
      ),
  );
  await openPage(page, served.url);

  const runs = page.locator("#runs");
  const readWidths = () =>
    runs
      .locator("table")
      .evaluate((table) =>
        [...table.querySelectorAll("th")].map((th) => th.getBoundingClientRect().width),
      );
  const before = await readWidths();
  await runs.getByRole("button", { name: "Filter by Repo" }).click();
  await runs.getByRole("checkbox", { name: /web/ }).click();
  await expect(runs.getByRole("status")).toHaveText("5 of 11");
  await expect(page.locator("#run-11")).toBeHidden();
  expect(await readWidths()).toEqual(before);

  await page.keyboard.press("Escape");
  await page.getByRole("link", { name: "The longest run" }).click();
  await expect(page.locator("#run-11")).toBeVisible();

  const fruit = page.locator("#fruit");
  await fruit.getByRole("searchbox").fill("pear");
  await expect(fruit.getByRole("status")).toHaveText("1 of 3");
  await expect(fruit.getByText("Apple")).toBeHidden();
  await fruit.getByRole("searchbox").fill("sour");
  await expect(fruit.getByRole("status")).toHaveText("1 of 3");
  await expect(fruit.getByText("Yellow")).toBeVisible();
});

test(
  "a comment across a filter's rows stays on the rows the user saw",
  { tag: ["@firefox", "@webkit"] },
  async ({ page, serve }) => {
    const stock = (rows: readonly string[]) =>
      leafPage(
        "Stock",
        `<lf-filter id="stock"><ul>${rows.map((row) => `<li>${row}</li>`).join("")}</ul></lf-filter>`,
      );
    const served = await serve(
      stock(["Oak desk", "Pine shelf", "Oak", "Pine door", "Oak stool"]),
    );
    const marked = () =>
      page.evaluate(() =>
        [...(CSS.highlights.get("lf-mark") ?? [])].map(
          (range) => `${range} of ${range.startContainer.textContent}`,
        ),
      );
    await openPage(page, served.baseUrl);
    await page.getByRole("searchbox").fill("oak");
    await expect(page.getByText("Pine shelf")).toBeHidden();
    const from = await wordBox(page.getByText("Oak desk"), "Oak");
    const to = await wordBox(page.getByText("Oak stool"), "Oak");
    await select(
      page,
      [from.x + 1, from.y + from.height / 2],
      [to.right + 1, to.y + to.height / 2],
    );
    await page.keyboard.press("c");
    await page.keyboard.type("Sell these");
    await page.keyboard.press("Enter");
    await expect
      .poll(async () => (await served.readEvents()).at(-1))
      .toMatchObject({
        text: "Sell these",
        anchor: { quote: "Oak desk Oak Oak" },
      });

    await page.getByRole("searchbox").fill("");
    await expect(page.getByText("Pine shelf")).toBeVisible();
    await expect
      .poll(marked)
      .toEqual(["Oak desk of Oak desk", "Oak of Oak", "Oak of Oak stool"]);

    // The rows the filter hid, rewritten as the page stands, and then all of them sorted
    // the other way, as the page opens.
    await served.publish(
      2,
      stock(["Oak desk", "Elm shelf", "Oak", "Elm door", "Oak stool"]),
      "Correct the wood",
    );
    await expect(page.getByText("Elm door")).toBeVisible();
    await expect
      .poll(marked)
      .toEqual(["Oak desk of Oak desk", "Oak of Oak", "Oak of Oak stool"]);
    await page.goto("about:blank");
    await served.publish(
      3,
      stock(["Oak stool", "Elm door", "Oak", "Elm shelf", "Oak desk"]),
      "Sort the other way",
    );
    await openPage(page, served.baseUrl);
    await expect
      .poll(marked)
      .toEqual(["Oak of Oak stool", "Oak of Oak", "Oak desk of Oak desk"]);
  },
);

test(
  "a comment across a filter's rows keeps their cells beside a hidden column",
  { tag: ["@firefox", "@webkit"] },
  async ({ page, serve }) => {
    const stock = (rows: readonly (readonly string[])[]) =>
      leafPage(
        "Stock",
        `<lf-filter id="stock"><table><tbody>${rows
          .map(
            ([wood, what, sku, price]) =>
              `<tr><td>${wood}</td><td>${what}</td><td hidden>${sku}</td><td>${price}</td></tr>`,
          )
          .join("")}</tbody></table></lf-filter>`,
      );
    const rows = [
      ["Oak", "Desk", "A1", "$5"],
      ["Pine", "Shelf", "A2", "$5"],
      ["Oak", "Stool", "A3", "$5"],
      ["Oak", "Chair", "A4", "$9"],
    ] as const;
    const marked = () =>
      page.evaluate(() =>
        [...(CSS.highlights.get("lf-mark") ?? [])].map(
          (range) =>
            `${range} of ${range.startContainer.parentElement!.closest("tr")!.cells[1]!.textContent}`,
        ),
      );
    const served = await serve(stock(rows));
    await openPage(page, served.baseUrl);
    await page.getByRole("searchbox").fill("oak");
    await expect(page.getByText("Pine")).toBeHidden();
    const from = await wordBox(page.locator("tr", { hasText: "Desk" }).first(), "Oak");
    const to = await wordBox(page.getByText("$9"), "$9");
    await select(
      page,
      [from.x + 1, from.y + from.height / 2],
      [to.right + 1, to.y + to.height / 2],
    );
    await page.keyboard.press("c");
    await page.keyboard.type("Sell these");
    await page.keyboard.press("Enter");
    await expect
      .poll(async () => (await served.readEvents()).at(-1)?.text)
      .toBe("Sell these");
    const cells = ["Desk", "Stool", "Chair"].flatMap((what) => [
      `Oak of ${what}`,
      `${what} of ${what}`,
      `${what === "Chair" ? "$9" : "$5"} of ${what}`,
    ]);
    await page.goto("about:blank");
    await served.publish(2, stock([...rows].reverse()), "Sort the other way");
    await openPage(page, served.baseUrl);
    await expect.poll(async () => (await marked()).sort()).toEqual(cells.sort());
  },
);
