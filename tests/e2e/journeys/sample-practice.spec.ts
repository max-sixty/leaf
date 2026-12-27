/** A user practising in live samples: each sample's log, drafts and fixture history stay
 *  its own, Reset starts only it afresh, and Full view keeps what the user did in it. */
import type { Frame, Locator, Page } from "playwright/test";
import type * as RenderControls from "../../in_page/render_controls.ts";
import { PANEL_THREAD, writeField } from "../harness/actions.ts";
import { expect, test } from "../harness/fixtures.ts";
import { inPage } from "../harness/in-page.ts";
import { leafPage } from "../harness/serve.ts";
import {
  contentFrameOf,
  evaluateProbe,
  openPage,
  resized,
  rootOverflow,
  sending,
} from "../harness/waits.ts";

test.use({ watchShifts: false });

const renderControls = inPage<typeof RenderControls>(
  "tests/in_page/render_controls.js",
);

const PANEL = ".lf-floating-panel";
const QUESTION = `${PANEL_THREAD}[data-lf-thread="question"]`;

const historySample = (id: string) => `
<lf-sample id="${id}" label="${id} treatment" thread-target="panel:question" window>
  <template id="${id}-page" data-sample data-sample-events="history">
    <h1>Weekend service</h1><p id="timetable">Trains run hourly.</p>
    <lf-group id="ask" label="Which day?"><h2 id="ask-h">Which day?</h2>
      <lf-options id="days">
        <lf-option id="saturday">Saturday</lf-option>
        <lf-option id="sunday">Sunday</lf-option>
      </lf-options></lf-group>
  </template>
</lf-sample>`;

const HISTORY = `<script id="history" type="application/json">
  [{"id":"question","kind":"comment","anchor":{"element":"timetable"},
    "text":"Does Sunday keep this timetable?"},
   {"kind":"reply","author":"agent","parent":"question",
    "text":"Yes, both weekend days use the same hourly service."}]
</script>`;

const childOf = (sample: Locator): Promise<Frame> =>
  contentFrameOf(sample.locator("iframe"));
const control = (sample: Locator, name: string): Locator =>
  sample.getByRole("button", { name, exact: true });
const ready = (sample: Locator) =>
  expect(sample).toHaveAttribute("data-lf-load-state", "ready");

/** The kinds the log of the sample shown in `child` holds, beside the event that put
 *  its one revision live and what the user has read. */
async function childLog(page: Page, child: Frame): Promise<string[]> {
  const url = await child.evaluate(() => new URL("api/events", document.baseURI).href);
  const log = (await (await page.request.get(url)).json()) as {
    kind: string;
  }[];
  return log.map(({ kind }) => kind).filter((k) => k !== "activation" && k !== "read");
}

/** Write `words` in the page-comment box of the page `sample` shows, its panel closed.
 *  The panel stands at the foot of the child's window, which lands clear of the host's. */
async function draftIn(sample: Locator, words: string): Promise<Locator> {
  const child = await childOf(sample);
  await renderControls.call("landFoot", sample);
  if ((await child.locator(PANEL).getAttribute("data-lf-open")) !== null) {
    await child.locator(".lf-fp-close").click();
    await expect(child.locator(PANEL)).not.toHaveAttribute("data-lf-open", /.+/);
  }
  const box = child.locator('.lf-fp-field leaf-text[name="comment"]');
  await box.click();
  await writeField(box, words);
  await expect(box).toHaveJSProperty("value", words);
  return box;
}

test("a sample's choices, resolves and drafts stay its own, and Reset restores its history", async ({
  page,
  serve,
}) => {
  const served = await serve(
    leafPage(
      "History study",
      `<h1>History study</h1>${historySample("first")}${historySample("second")}`,
      { head: HISTORY },
    ),
  );
  await openPage(page, served.url);
  await evaluateProbe(page, "startNearWork");
  const first = page.locator("#first");
  const second = page.locator("#second");
  await ready(first);
  await ready(second);
  const parentLog = await served.readEvents();
  const child = await childOf(first);
  const other = await childOf(second);
  for (const frame of [child, other]) {
    await expect(frame.locator(QUESTION)).toBeVisible();
  }

  await sending(child, "the sample's resolve", () =>
    child.locator(".lf-fp-thread-controls .lf-resolve").click(),
  );
  await draftIn(first, "Discard this on reset.");
  await sending(child, "the sample's choice", () =>
    child.locator("#sunday .lf-pick").click(),
  );
  expect(await childLog(page, child)).toEqual([
    "comment",
    "reply",
    "resolve",
    "action",
  ]);
  expect(await childLog(page, other)).toEqual(["comment", "reply"]);
  await expect(other.locator("#sunday .lf-pick")).toHaveAttribute(
    "aria-checked",
    "false",
  );
  const kept = await draftIn(second, "Keep the other sample's draft.");

  const formerState = await child.evaluate(
    () => new URL("api/state", document.baseURI).href,
  );
  const reset = control(first, "Reset");
  await reset.scrollIntoViewIfNeeded();
  const before = await page.evaluate(() => scrollY);
  await reset.click();
  await expect(reset).toBeEnabled();
  await expect(reset).toBeFocused();
  await ready(first);
  const fresh = await childOf(first);
  await expect(fresh.locator(QUESTION)).toBeVisible();
  expect(await page.evaluate(() => scrollY)).toBe(before);
  expect(await childLog(page, fresh)).toEqual(["comment", "reply"]);
  await expect(fresh.locator("#sunday .lf-pick")).toHaveAttribute(
    "aria-checked",
    "false",
  );
  await fresh.locator(".lf-fp-close").click();
  await expect(
    fresh.locator('.lf-fp-field leaf-text[name="comment"]'),
  ).toHaveJSProperty("value", "");
  expect((await page.request.get(formerState)).status()).toBe(404);
  await expect(kept).toHaveJSProperty("value", "Keep the other sample's draft.");
  expect(await served.readEvents()).toEqual(parentLog);
});

test("Full view keeps the child's state, and Escape inside it closes the child's panel first", async ({
  page,
  serve,
}) => {
  const served = await serve(
    leafPage("Full practice", `<h1>Full practice</h1>${historySample("first")}`, {
      head: HISTORY,
    }),
  );
  await openPage(page, served.url);
  const sample = page.locator("#first");
  await ready(sample);
  const child = await childOf(sample);
  const childPath = new URL(child.url()).pathname;
  const full = control(sample, "Full view");
  const back = control(sample, "Return to page");
  await control(sample, "Reset").focus();
  await page.keyboard.press("Tab");
  await expect(full).toBeFocused();
  await page.keyboard.press("Enter");
  await expect(back).toBeFocused();
  await sending(child, "the full view choice", () =>
    child.locator("#sunday .lf-pick").click(),
  );
  const draft = await draftIn(sample, "Keep this draft.");
  await back.click();
  await expect(full).toBeFocused();
  await expect(draft).toHaveJSProperty("value", "Keep this draft.");

  await full.click();
  await resized(page, 390, 720);
  await expect(back).toBeInViewport();
  expect(await rootOverflow(page)).toBeLessThanOrEqual(1);
  await child.locator("h1").click();
  await page.keyboard.press("g");
  await page.keyboard.press("Shift+t");
  await expect(child.locator(PANEL)).toHaveAttribute("data-lf-open", "threads");
  await page.keyboard.press("Escape");
  await expect(child.locator(PANEL)).not.toHaveAttribute("data-lf-open", /.+/);
  await expect(back).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(full).toBeFocused();
  expect(new URL(child.url()).pathname).toBe(childPath);
  await expect(draft).toHaveJSProperty("value", "Keep this draft.");
  await expect(child.locator("#sunday .lf-pick")).toHaveAttribute(
    "aria-checked",
    "true",
  );

  await full.click();
  await control(sample, "Reset").click();
  await expect(
    sample.frameLocator("iframe").locator("#sunday .lf-pick"),
  ).toHaveAttribute("aria-checked", "false");
  await expect(back).toBeVisible();
});
