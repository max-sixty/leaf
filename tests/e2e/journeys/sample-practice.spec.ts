/** A user practising in live samples: each sample's log, drafts and fixture history stay
 *  its own, host commands and Reset change only it, and Full view keeps what the user
 *  did in it. */
import type { Frame, Locator, Page } from "playwright/test";
import type * as RenderControls from "../../in_page/render_controls.ts";
import { PANEL_THREAD, writeField } from "../harness/actions.ts";
import { expect, test } from "../harness/fixtures.ts";
import { inPage } from "../harness/in-page.ts";
import { leafPage } from "../harness/serve.ts";
import {
  contentFrameOf,
  evaluateProbe,
  holdMatching,
  openPage,
  rendered,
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

/** Reports its fixture's failure to the host when its document's address asks. */
const STARTUP_FAILURE = `<script type="module">
if (new URL(location.href).searchParams.has('startup-failure'))
  window.dispatchEvent(new CustomEvent('lf-startup-failed', {
    detail: {reason: 'Practice could not start'},
  }));
</script>`;

const childOf = (sample: Locator): Promise<Frame> =>
  contentFrameOf(sample.locator("iframe"));
const control = (sample: Locator, name: string): Locator =>
  sample.getByRole("button", { name, exact: true });
const ready = (sample: Locator) =>
  expect(sample).toHaveAttribute("data-lf-load-state", "ready");

const scrolledTo = (page: Page) => page.evaluate(() => window.scrollY);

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
  const before = await scrolledTo(page);
  await reset.click();
  await expect(reset).toBeEnabled();
  await expect(reset).toBeFocused();
  await ready(first);
  const fresh = await childOf(first);
  await expect(fresh.locator(QUESTION)).toBeVisible();
  expect(await scrolledTo(page)).toBe(before);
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

test("host commands and Reset change a child without moving the host's reader", async ({
  page,
  serve,
}) => {
  const served = await serve(
    leafPage(
      "Contained practice",
      `<h1>Contained practice</h1>
<div id="host-controls" style="position: fixed; top: 90px; left: 20px; z-index: 2">
  <button id="show-page" type="button" commandfor="practice" command="--show-thread" value="page:question">Show page conversation</button>
  <button id="show-panel" type="button" commandfor="practice" command="--show-thread" value="panel:question">Show panel conversation</button>
  <button id="reset-child" type="button">Restart conversation</button>
</div>
<div style="height: 1100px"></div>${historySample("practice")}
<div style="height: 1400px"></div>`,
      {
        head: `${HISTORY}<script type="module">
  document.querySelector('#reset-child').addEventListener('click', () => {
    document.querySelector('#practice .lf-sample-controls button')?.click();
  });
</script>`,
      },
    ),
  );
  await openPage(page, served.url);
  await resized(page, 1400, 720);
  const sample = page.locator("#practice");
  // Wide enough for the child's page to draw a thread in its margin rather than its panel.
  await sample.evaluate((el) => {
    el.style.width = "1100px";
  });
  await evaluateProbe(page, "startNearWork");
  await ready(sample);
  const frame = sample.locator("iframe");
  for (const position of ["offscreen", "partial"] as const) {
    await frame.evaluate((el, at) => {
      scrollTo({
        top: at === "offscreen" ? 0 : scrollY + el.getBoundingClientRect().top - 350,
        behavior: "instant",
      });
    }, position);
    const box = (await frame.boundingBox())!;
    if (position === "offscreen") expect(box.y).toBeGreaterThan(720);
    else {
      expect(box.y).toBeLessThan(720);
      expect(box.y + box.height).toBeGreaterThan(720);
    }
    const changes =
      position === "offscreen"
        ? ["show-page", "show-panel"]
        : ["show-page", "show-panel", "reset-child"];
    for (const id of changes) {
      const button = page.locator(`#${id}`);
      const before = await scrolledTo(page);
      await button.click();
      await ready(sample);
      const child = sample.frameLocator("iframe");
      if (id === "show-page") {
        await expect(
          child
            .locator(".lf-margin-preview")
            .getByText("Does Sunday keep this timetable?", { exact: true }),
        ).toBeVisible();
        await expect(child.locator(PANEL_THREAD)).toHaveCount(0);
      } else {
        await expect(child.locator(QUESTION)).toBeVisible();
      }
      await expect(button).toBeFocused();
      expect(await scrolledTo(page), `${id} ${position}`).toBe(before);
    }
  }
});

test("Reset holds its keyboard stop through loading and failure, and never takes it back", async ({
  page,
  serve,
}) => {
  const served = await serve(
    leafPage(
      "Practice reset",
      `<h1>Practice reset</h1>
<button id="onward" type="button">Continue reading</button>
<lf-sample id="practice" label="Practice page">
  <template id="practice-source" data-sample><p>Start again here.</p>${STARTUP_FAILURE}</template>
</lf-sample>`,
    ),
  );
  await openPage(page, served.url);
  const sample = page.locator("#practice");
  const reset = control(sample, "Reset");
  const onward = page.locator("#onward");
  await ready(sample);
  const navigations = await holdMatching(
    page,
    (request) =>
      request.isNavigationRequest() &&
      /\/api\/samples\/[^/]+\/$/.test(new URL(request.url()).pathname),
    "**/api/samples/**",
  );
  await onward.focus();
  await page.keyboard.press("Tab");
  await expect(reset).toBeFocused();
  const before = await scrolledTo(page);

  await page.keyboard.press("Enter");
  const replacement = await navigations.next();
  await expect(reset).toBeDisabled();
  await expect(reset).toBeFocused();
  await page.keyboard.press("Space");
  await page.keyboard.press("Enter");
  await rendered(page, ["updatesSettled"]);
  expect(navigations.pending).toBe(0);
  await expect(reset).toBeFocused();
  expect(await scrolledTo(page)).toBe(before);

  await page.keyboard.press("Shift+Tab");
  await expect(onward).toBeFocused();
  await replacement.continue();
  await expect(reset).toBeEnabled();
  await expect(onward).toBeFocused();

  await page.keyboard.press("Tab");
  await page.keyboard.press("Space");
  const failing = await navigations.next();
  // A redirect keeps native document delivery: Chromium refuses the loopback resources
  // of a synthetic response's opaque origin.
  await failing.fulfill({
    status: 307,
    headers: { Location: `${failing.request().url()}?startup-failure` },
  });
  await expect(sample.getByRole("status")).toHaveText("Practice could not start");
  await expect(reset).toBeEnabled();
  await expect(reset).toBeFocused();
  expect(await scrolledTo(page)).toBe(before);
  await navigations.release();
  await page.keyboard.press("Enter");
  await ready(sample);
  await expect(reset).toBeFocused();
});
