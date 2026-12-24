/** Filtering grouped content, selectable option lists, and custom FilterShare hosts. */
import fs from "node:fs";
import path from "node:path";
import { expect, test } from "../../harness/fixtures.ts";
import { leafPage } from "../../harness/serve.ts";
import { REPO_ROOT } from "../../harness/session.ts";
import { openPage, resized, waitUntilReady } from "../../harness/waits.ts";

const FEATURE_GALLERY = path.join(
  REPO_ROOT,
  "examples",
  "developer",
  "feature-gallery.html",
);
const WIDGET_FIXTURES = path.join(REPO_ROOT, "tests", "fixtures", "widgets");

test("filter combines fields and search without closing rows", async ({
  page,
  serve,
}) => {
  const sample = fs
    .readFileSync(FEATURE_GALLERY, "utf8")
    .match(/<lf-filter id="bg-filter"[\s\S]*?<\/lf-filter>/);
  expect(sample).not.toBeNull();
  const served = await serve(leafPage("Changes", sample![0]));
  await openPage(page, served.url);

  await page.getByText("Preview a reply").click();
  const reply = page.getByText("Check the formatting before posting.");
  await expect(reply).toBeVisible();

  await page.getByRole("button", { name: "Filter by Status" }).click();
  await page.getByRole("checkbox", { name: /Merged/ }).click();
  await expect(page.getByText("2 of 4")).toBeVisible();
  await expect(reply).toBeHidden();
  const branches = page.getByRole("heading", { name: "Worktrunk branches" });
  await expect(branches).toBeVisible();

  const search = page.getByRole("searchbox", { name: "Search" });
  await search.fill("reviews");
  await expect(page.getByText("1 of 4")).toBeVisible();
  await expect(page.getByText("Keep comments in view")).toBeVisible();
  await expect(branches).toBeHidden();

  await page.getByRole("button", { name: "Filter by Repository" }).click();
  await page.getByRole("checkbox", { name: /Worktrunk/ }).click();
  await expect(page.getByText("No matches")).toBeVisible();
  await search.fill("checkout");
  await expect(page.getByText("1 of 4")).toBeVisible();
  await expect(page.getByText("List open worktrees")).toBeVisible();

  // The open Repository menu stands over Reset, so the user puts it away first.
  await page.getByRole("button", { name: "Repository (1 selected)" }).click();
  await page.getByRole("button", { name: "Reset" }).click();
  await expect(search).toHaveValue("");
  await expect(reply).toBeVisible();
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

  const search = page.getByRole("searchbox", { name: "Search" });
  await search.fill("flight");
  const notes = page.getByText("Field notes");
  await expect(notes).toBeHidden();
  await page.getByRole("link", { name: "Go to notes" }).click();
  await expect(notes).toBeVisible();
  await expect(search).toHaveValue("flight");
  await search.fill("log");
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
      `<lf-filter id="four" by="status kind">${fourValues}</lf-filter>` +
        `<lf-filter id="five" by="reason kind">${fiveValues}</lf-filter>`,
    ),
  );
  await openPage(page, served.url);

  const four = page.locator("#four");
  await expect(four.getByRole("radiogroup")).toHaveCount(0);
  await expect(four.getByRole("button", { name: "Filter by Status" })).toBeVisible();
  await expect(four.getByRole("button", { name: "Filter by Kind" })).toBeVisible();

  const five = page.locator("#five");
  await expect(five.getByRole("radiogroup")).toHaveCount(0);
  const search = five.getByRole("searchbox", { name: "Search" });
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

test("filter wraps lf-options with selection toggles, held rows, keyboard, and done", async ({
  page,
  serve,
}) => {
  const optionsHtml = `
    <a href="#opt-4">Jump to Delta</a>
    <lf-group id="pick-group" label="Choose packages">
      <lf-filter id="pick-filter" by="reason kind">
        <header class="cols"><span>Name</span><span>Reason</span></header>
        <lf-options id="pick-list" multiple closed>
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
  const unselected = flt.getByRole("button", { name: "Unselected" });
  await expect(unselected).toBeVisible();

  // Filtering to Unselected shows the two unticked rows; hidden options leave 0px height.
  await unselected.click();
  await expect(unselected).toHaveAttribute("aria-pressed", "true");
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

  // Toggle Unselected back off, filter to unused, and reveal #opt-4 via anchor link.
  await unselected.click();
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

test("filter over rows ignores nested lf-options inside rows", async ({
  page,
  serve,
}) => {
  const nestedHtml = `
    <lf-filter id="f-details" by="status">
      <details data-status="Open"><summary>First row</summary>
        <lf-group id="g1" label="Ship it?"><lf-options id="q1">
          <lf-option id="a1">Yes</lf-option><lf-option id="b1">No</lf-option>
        </lf-options></lf-group>
      </details>
      <details data-status="Done"><summary>Second row</summary><p>plain</p></details>
    </lf-filter>
    <lf-filter id="f-groups" by="status">
      <lf-group id="g2" data-status="Open">
        <h3>First decision</h3>
        <lf-options id="q2"><lf-option id="a2">Ship</lf-option><lf-option id="b2">Hold</lf-option></lf-options>
      </lf-group>
      <lf-group id="g3" data-status="Done">
        <h3>Second decision</h3>
        <lf-options id="q3"><lf-option id="a3">Keep</lf-option></lf-options>
      </lf-group>
    </lf-filter>
  `;
  const served = await serve(leafPage("Nested questions", nestedHtml));
  await openPage(page, served.url);

  const fd = page.locator("#f-details");
  await expect(fd.getByRole("status")).toHaveText("2 of 2");
  await expect(fd.getByRole("button", { name: "Filter by Status" })).toBeVisible();
  await expect(fd.getByRole("button", { name: "Selected" })).toHaveCount(0);
  await fd.getByRole("searchbox", { name: "Search" }).fill("second");
  await expect(fd.getByRole("status")).toHaveText("1 of 2");
  await expect(fd.locator("details").nth(0)).toBeHidden();
  await expect(fd.locator("details").nth(1)).toBeVisible();

  const fg = page.locator("#f-groups");
  await expect(fg.getByRole("status")).toHaveText("2 of 2");
  await expect(fg.getByRole("button", { name: "Filter by Status" })).toBeVisible();
  await expect(fg.getByRole("button", { name: "Selected" })).toHaveCount(0);
  await fg.getByRole("button", { name: "Filter by Status" }).click();
  await fg.getByRole("checkbox", { name: /Done/ }).click();
  await expect(fg.getByRole("status")).toHaveText("1 of 2");
  await expect(page.locator("#g2")).toBeHidden();
  await expect(page.locator("#g3")).toBeVisible();
});

test("filter with two direct lf-options keeps selection filter across reload", async ({
  page,
  serve,
}) => {
  const twoGroupsHtml = `
    <lf-group id="two-groups" label="Pick items">
      <lf-filter id="two-filter" by="kind">
        <lf-options id="a" multiple closed>
          <lf-option id="a1" selected data-kind="app">A1</lf-option>
          <lf-option id="a2" data-kind="app">A2</lf-option>
        </lf-options>
        <lf-options id="b" multiple closed>
          <lf-option id="b1" selected data-kind="cli">B1</lf-option>
          <lf-option id="b2" data-kind="cli">B2</lf-option>
        </lf-options>
      </lf-filter>
    </lf-group>
  `;
  const served = await serve(leafPage("Two groups", twoGroupsHtml));
  await openPage(page, served.url);

  const flt = page.locator("#two-filter");
  await expect(flt.getByText("4 of 4 · 2 selected")).toBeVisible();

  const unselected = flt.getByRole("button", { name: "Unselected" });
  await unselected.click();
  await expect(flt.getByText("2 of 4 · 2 selected")).toBeVisible();
  await expect(page.locator("#a1")).toBeHidden();
  await expect(page.locator("#b1")).toBeHidden();
  await expect(page.locator("#a2")).toBeVisible();
  await expect(page.locator("#b2")).toBeVisible();

  // Reloading with Unselected kept must hide selected items in every direct group.
  await page.reload();
  await waitUntilReady(page);
  await expect(flt.getByRole("button", { name: "Unselected" })).toHaveAttribute(
    "aria-pressed",
    "true",
  );
  await expect(flt.getByText("2 of 4 · 2 selected")).toBeVisible();
  await expect(page.locator("#a1")).toBeHidden();
  await expect(page.locator("#b1")).toBeHidden();
  await expect(page.locator("#a2")).toBeVisible();
  await expect(page.locator("#b2")).toBeVisible();

  // Ticking b2 after reload still holds it in place (snapshot froze once both groups reported).
  await page.locator("#b2 .lf-pick").click();
  await expect(flt.getByText("2 of 4 · 3 selected")).toBeVisible();
  await expect(page.locator("#b2")).toBeVisible();
});

test("custom runtime filter widget composes with lf-options via FilterShare", async ({
  page,
  serve,
}) => {
  const customDecl = {
    description: "Filter child options by minimum size in KB.",
    flow: true,
    example:
      '<lf-min-size id="s"><lf-options id="o" multiple closed><lf-option id="a" data-size="100">A</lf-option></lf-options></lf-min-size>',
  };
  const customJs = fs.readFileSync(
    path.join(WIDGET_FIXTURES, "min-size-filter.js"),
    "utf8",
  );
  const body = `
    <lf-group id="size-group" label="Choose large items">
      <lf-min-size id="size-filter">
        <lf-options id="size-opts" multiple closed>
          <lf-option id="small" selected data-size="12">Small (12 KB)</lf-option>
          <lf-option id="medium" data-size="150">Medium (150 KB)</lf-option>
          <lf-option id="large" selected data-size="800">Large (800 KB)</lf-option>
        </lf-options>
      </lf-min-size>
    </lf-group>
  `;
  const served = await serve(leafPage("Custom FilterShare", body), {
    files: {
      "page/registry.json": JSON.stringify({ "lf-min-size": customDecl }),
      "page/widgets/lf-min-size.js": customJs,
    },
  });
  await openPage(page, served.url);

  await expect(page.getByText("3 shown · 2 picked")).toBeVisible();
  await page.getByRole("button", { name: "Only >= 100 KB" }).click();
  await expect(page.getByText("2 shown · 2 picked")).toBeVisible();
  await expect(page.locator("#small")).toBeHidden();
  await expect(page.locator("#medium")).toBeVisible();
  await expect(page.locator("#large")).toBeVisible();

  await page.locator("#medium .lf-pick").click();
  await expect(page.getByText("2 shown · 3 picked")).toBeVisible();
});

test("a row revealed in a nested filter leaves the outer filter alone", async ({
  page,
  serve,
}) => {
  const served = await serve(
    leafPage(
      "Nested filters",
      `<h1>Nested filters</h1>
<p><a href="#inner-a">Go to inner a</a></p>
<lf-filter id="outer" by="status">
  <section data-status="Open"><h3>Outer one</h3>
    <lf-filter id="inner" by="kind">
      <p id="inner-a" data-kind="a">Inner a</p>
      <p data-kind="b">Inner b</p>
    </lf-filter>
  </section>
  <section data-status="Done"><h3>Outer two</h3><p>Plain</p></section>
</lf-filter>`,
    ),
  );
  await openPage(page, served.url);

  const outer = page.locator("#outer");
  const inner = page.locator("#inner");
  await outer.getByRole("button", { name: "Filter by Status" }).click();
  await outer.getByRole("checkbox", { name: /Open/ }).click();
  await expect(outer.getByRole("status").first()).toHaveText("1 of 2");
  await inner.getByRole("button", { name: "Filter by Kind" }).click();
  await inner.getByRole("checkbox", { name: /\bb\b/ }).click();
  await expect(inner.locator("[data-lf-filter-hidden]")).toHaveCount(1);
  await page.getByRole("link", { name: "Go to inner a" }).click();
  await expect(inner.locator("[data-lf-filter-hidden]")).toHaveCount(0);
  await expect(outer.getByRole("status").first()).toHaveText("1 of 2");
  await expect(page.getByText("Outer two")).toBeHidden();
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
        '<lf-filter id="names"><lf-options id="picks" closed>' +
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

test("a filter's clear stays whole beside a long field name", async ({
  page,
  serve,
}) => {
  const field = "team-that-owns-the-service-and-answers-for-it-when-it-breaks-at-night";
  const served = await serve(
    leafPage(
      "Services",
      `<lf-filter id="services" by="${field}">` +
        `<p data-${field}="Payments">Checkout</p>` +
        `<p data-${field}="Search">Index</p></lf-filter>`,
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
