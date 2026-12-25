/** Select mode's target map: how it nests in Design mode and replaces Draw mode, and how
 *  it follows the scrollers its targets stand in. */
import type { Page } from "playwright/test";
import { PANEL_THREAD, writeField } from "../../harness/actions.ts";
import { expect, test } from "../../harness/fixtures.ts";
import { leafPage } from "../../harness/serve.ts";
import { openPage, rendered, sending } from "../../harness/waits.ts";
import { rep } from "../widgets/helpers.ts";
import {
  chooseByKeyboard,
  COMMENT_FIELD,
  expectDesignMode,
  lastComment,
  legendFor,
  modeExit,
  openSource,
  SELECT_HINT,
  walkTargets,
} from "./helpers.ts";

test.use({ watchShifts: false });

// Each mode once and each route once: the route reaches the same picker whatever mode it
// stands in.
for (const [mode, route] of [
  ["content", "keyboard"],
  ["design", "pointer"],
  ["draw", "pointer"],
] as const) {
  test(`Select mode selects in the current comment mode (${mode}, ${route})`, async ({
    page,
    serve,
  }) => {
    const served = await openSource(
      page,
      serve,
      leafPage("Comment modes", '<h1>Modes</h1><p id="subject">Pick this passage.</p>'),
    );
    if (mode !== "content") await page.keyboard.press(mode === "design" ? "l" : "w");
    await page.keyboard.press("s");
    const hints = page.locator(SELECT_HINT);
    await expect(hints.first()).toBeVisible();
    if (mode === "draw")
      await expect(page.locator("html")).not.toHaveAttribute("data-lf-draw-mode", "");
    if (mode === "design") {
      const tag = legendFor(page, "subject").locator(".lf-legend-tag");
      await expect(tag).toBeHidden();
      await page.keyboard.press("Escape");
      await expect(hints).toHaveCount(0);
      await expectDesignMode(page);
      await expect(tag).toBeVisible();
      await page.keyboard.press("s");
      await expect(hints.first()).toBeVisible();
    }
    if (route === "keyboard") await chooseByKeyboard(page, "Pick this passage.");
    else await page.locator("#subject").click();
    await expect(hints).toHaveCount(0);
    if (mode === "design") await expectDesignMode(page);
    await writeField(page.locator(COMMENT_FIELD), "Keep this passage aligned.");
    await sending(page, "the selected element comment", () =>
      page.keyboard.press("ControlOrMeta+Enter"),
    );
    const event = await lastComment(served);
    expect(event.anchor).toEqual({ element: "subject" });
    expect(event["about"]).toBe(mode === "design" ? "design" : undefined);
    if (mode === "design") {
      await page.keyboard.press("Escape");
      await expect(page.locator(PANEL_THREAD)).toHaveCount(0);
      await expectDesignMode(page);
      await page.keyboard.press("Escape");
      await expectDesignMode(page, false);
    }
  });
}

test("Escape from Select mode inside Design mode leaves Design mode", async ({
  page,
  serve,
}) => {
  await openSource(
    page,
    serve,
    leafPage(
      "targets",
      '<h1 id="t">Targets</h1><p id="prose">A paragraph with a few words in it.</p>',
    ),
  );
  await page.keyboard.press("l");
  await expectDesignMode(page);
  const mode = page.locator(".lf-fp-mode");
  await expect(mode).toHaveText("Design");
  await page.keyboard.press("s");
  const hints = page.locator(SELECT_HINT);
  await expect(hints.first()).toBeVisible();
  await expect(mode).not.toHaveText("Design");
  // The legend stands under the hints, its tags stepping aside for them.
  const legend = page.locator(".lf-legend");
  await expect(legend).toHaveClass(/lf-picking/);
  await page.keyboard.press("Escape");
  await expect(hints).toHaveCount(0);
  await expectDesignMode(page);
  await expect(mode).toHaveText("Design");
  await expect(legend).not.toHaveClass(/lf-picking/);
});

/** Give each element `hosts` names an open shadow root whose box scrolls what is slotted
 *  into it, as a page's own component might. */
async function addShadowPanes(page: Page, ...hosts: string[]): Promise<void> {
  await page.evaluate((ids) => {
    for (const id of ids)
      document.getElementById(id)!.attachShadow({ mode: "open" }).innerHTML =
        '<div id="box" style="block-size: 120px; overflow: auto"><slot></slot></div>';
  }, hosts);
  await rendered(page);
}

/** Scroll `host`'s shadow box to `top` as the page's own script does, whose scroll events
 *  stay inside the shadow tree, then hear every target the picker's walk reaches. */
async function heardAfterScrolling(
  page: Page,
  host: string,
  top: number,
): Promise<string[]> {
  await page.evaluate(
    ([id, at]) =>
      new Promise((ended) => {
        const box = document.getElementById(id)!.shadowRoot!.getElementById("box")!;
        box.addEventListener("scrollend", ended, { once: true });
        box.scrollTop = at;
      }),
    [host, top] as const,
  );
  await rendered(page);
  return walkTargets(page);
}

test("Select mode follows the shadow scroller its targets scroll in", async ({
  page,
  serve,
}) => {
  await openSource(
    page,
    serve,
    leafPage(
      "slotted rows",
      '<h1 id="t">Slotted</h1><div id="strip">' +
        '<p id="before" style="margin: 0; block-size: 120px">Before the rows.</p>' +
        rep(
          10,
          (n) =>
            `<p id="row${n}" style="margin: 0; line-height: 40px">Row ${n} of the pane.</p>`,
        ) +
        "</div>",
    ),
  );
  await addShadowPanes(page, "strip");
  await page.keyboard.press("s");
  await expect(page.locator(SELECT_HINT).first()).toBeVisible();
  const heard = await heardAfterScrolling(page, "strip", 120 + 6 * 40);
  const paragraphs = heard.flatMap(
    (said) => /paragraph: ([^.]*)/.exec(said)?.[1] ?? [],
  );
  expect(paragraphs.toSorted()).toEqual([6, 7, 8].map((n) => `Row ${n} of the pane`));
});

test("Select mode offers a control whose label scrolls into view", async ({
  page,
  serve,
}) => {
  // A checkbox stands out of view in one component's box and its label in another's,
  // each below a block that fills its box. The label showing shows the checkbox's target.
  const filled = '<div style="block-size: 120px"></div>';
  await openSource(
    page,
    serve,
    leafPage(
      "labelled panes",
      '<h1 id="t">Settings</h1>' +
        `<div id="controls">${filled}<input type="checkbox" id="updates"></div>` +
        `<div id="labels">${filled}<label for="updates">Receive updates</label></div>`,
    ),
  );
  await addShadowPanes(page, "controls", "labels");
  await page.keyboard.press("l");
  await expectDesignMode(page);
  await page.keyboard.press("s");
  await expect(page.locator(SELECT_HINT).first()).toBeVisible();
  const heard = await heardAfterScrolling(page, "labels", 120);
  expect(
    heard.filter((said) => said.includes("control: Receive updates.")),
    JSON.stringify(heard),
  ).not.toEqual([]);
});

test.describe("on a phone", () => {
  test.use({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true });

  test("Select mode opened by a finger draws no letters, and one opened by a key does", async ({
    page,
    serve,
  }) => {
    const served = await serve(
      leafPage("Shapes", '<h1>Shapes</h1><p id="subject">Pick this passage.</p>'),
    );
    await openPage(page, served.url);
    const hints = page.locator(SELECT_HINT);
    await page.keyboard.press("s");
    await expect(hints.first()).toBeVisible();
    await page.keyboard.press("Escape");
    await expect(hints).toHaveCount(0);

    await page.locator(".lf-fp-leaf").tap();
    await page.locator(".lf-fp-tab", { hasText: "Menu" }).tap();
    await page.locator(".lf-fp-item", { hasText: "Annotations" }).tap();
    await page.locator(".lf-fp-item", { hasText: "Select mode" }).tap();
    await expect(modeExit(page)).toBeVisible();
    await rendered(page);
    await expect(hints).toHaveCount(0);
    await page.locator("#subject").tap();
    await writeField(page.locator(COMMENT_FIELD), "Shorter.");
    await expect(page.locator(COMMENT_FIELD)).toHaveJSProperty("value", "Shorter.");
  });
});
