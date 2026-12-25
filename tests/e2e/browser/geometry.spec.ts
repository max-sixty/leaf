/** Visible geometry keeps the platform's hidden and boxless states distinct. */
import type * as Geometry from "../../in_page/geometry.ts";
import { expect, test } from "../harness/fixtures.ts";
import { inPage } from "../harness/in-page.ts";
import { leafPage } from "../harness/serve.ts";
import { openPage } from "../harness/waits.ts";

const geometry = inPage<typeof Geometry>("tests/in_page/geometry.js");

test("hidden boxes keep native bounds until tabs reveal", async ({ page, serve }) => {
  const served = await serve(
    leafPage(
      "Hidden and boxless bounds",
      `
<h1>Evidence</h1>
<lf-tabs id="evidence-views">
  <lf-tab id="summary" label="Summary"><p>The current summary.</p></lf-tab>
  <lf-tab id="outer" label="Evidence">
    <lf-tabs id="saved-views">
      <lf-tab id="overview" label="Overview"><p>Evidence overview.</p></lf-tab>
      <lf-tab id="inner" label="Saved">
        <p id="destination">Saved evidence becomes readable here.</p>
      </lf-tab>
    </lf-tabs>
  </lf-tab>
</lf-tabs>
<div id="contents" style="display: contents"><p>Visible boxless evidence.</p></div>
<div id="zero" style="width: 0; height: 0; white-space: nowrap">Overflowing words.</div>
<div id="holder" style="display: contents"><p id="held">Shown beside a shut panel.</p>
  <div hidden="until-found"><p style="height: 900px">Words nobody sees yet.</p></div></div>
<div id="auto-holder" style="display: contents; content-visibility: auto">
  <p id="auto-held">Shown in a wrapper that names a skip it has no box to make.</p></div>
<div id="floats-holder" style="display: contents"><div style="height: 0">
  <span id="floated" style="float: left; width: 150px; height: 30px">Floated.</span>
</div></div>
<div style="clear: both"></div>
<div id="disclosure-holder" style="display: contents">
  <details style="display: contents"><summary id="disclosure-summary">Contents</summary>
    <p style="height: 900px">An entry the closed disclosure hides.</p></details></div>
`,
    ),
  );
  await openPage(page, served.url);

  const boxes = page.locator(
    "#outer, #inner, #destination, #contents, #zero, #holder, #held, #auto-holder," +
      " #auto-held, #floats-holder, #floated, #disclosure-holder, #disclosure-summary",
  );
  const before = await geometry.all("shownBoxes", boxes);
  for (const key of ["outer", "inner", "destination"] as const) {
    const box = before[key];
    expect(box, JSON.stringify(before)).toBeDefined();
    if (box) {
      expect(box.width, JSON.stringify(before)).toBe(box.nativeWidth);
      expect(box.height, JSON.stringify(before)).toBe(box.nativeHeight);
    }
  }
  await expect(page.locator("#outer")).toHaveAttribute("hidden", "");
  await expect(page.locator("#inner")).toHaveAttribute("hidden", "");
  expect(before["destination"]?.visible).toBe(false);
  expect(before["contents"]?.nativeWidth).toBe(0);
  expect(before["contents"]?.nativeHeight).toBe(0);
  expect(before["contents"]?.width ?? 0).toBeGreaterThan(0);
  expect(before["contents"]?.height ?? 0).toBeGreaterThan(0);
  expect(before["zero"]?.width).toBe(0);
  expect(before["zero"]?.nativeWidth).toBe(0);
  expect(before["zero"]?.height).toBe(0);
  expect(before["zero"]?.nativeHeight).toBe(0);

  // A boxless wrapper shows as what its contents draw: a shut panel and a closed
  // disclosure's entries draw nothing, a box of no height draws the floats it holds,
  // and a skip the wrapper names does nothing without a box to make it.
  for (const [holder, held] of [
    ["holder", "held"],
    ["auto-holder", "auto-held"],
    ["floats-holder", "floated"],
    ["disclosure-holder", "disclosure-summary"],
  ] as const) {
    expect(before[holder]?.height, `${holder}: ${JSON.stringify(before)}`).toBe(
      before[held]?.height,
    );
    expect(
      before[holder]?.height ?? 0,
      `${holder}: ${JSON.stringify(before)}`,
    ).toBeGreaterThan(0);
  }

  await page.getByRole("tab", { name: "Evidence", exact: true }).click();
  await page.getByRole("tab", { name: "Saved", exact: true }).click();
  await expect(page.locator("#destination")).toBeVisible();
  const after = await geometry.all("shownBoxes", boxes);
  for (const key of ["outer", "inner", "destination", "contents"] as const) {
    expect(after[key]?.width ?? 0).toBeGreaterThan(0);
    expect(after[key]?.height ?? 0).toBeGreaterThan(0);
  }
});
