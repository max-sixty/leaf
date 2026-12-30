/** Playgrounds: first paint from authored defaults, the working state and contributor
 *  drafts, sending a choice, quoted playgrounds, and their layout in a workspace. */
import fs from "node:fs";
import path from "node:path";
import type { Locator, Page, Route } from "playwright/test";
import type * as Aims from "../../../in_page/aims.ts";
import type * as Keyboard from "../../../in_page/keyboard.ts";
import type * as ReadingRegions from "../../../in_page/reading_regions.ts";
import type * as WorkLists from "../../../in_page/work_lists.ts";
import {
  boxOf,
  commentOn,
  dispatchTouch,
  openDevtools,
  openPanelThread,
  openQuestions,
  panelField,
  saveSource,
  textField,
  undo,
  writeField,
  showTasks,
} from "../../harness/actions.ts";
import { expect, test } from "../../harness/fixtures.ts";
import { inPage } from "../../harness/in-page.ts";
import { HELD_WIDGET, HELD_WIDGET_MODULE } from "../../harness/pages.ts";
import { markEdges, parseRgb, samplePng, tokenColour } from "../../harness/rings.ts";
import {
  leafPage,
  runLeaf,
  type ServedPage,
  type ServeFixture,
} from "../../harness/serve.ts";
import {
  allowClipboard,
  contentFrameOf,
  copiedText,
  dwelt,
  expectNear,
  holdMatching,
  holdRoutes,
  marginsLaidOut,
  openPage,
  pastADoublePress,
  PREVIEW,
  putPreviewAway,
  readTraffic,
  refuse,
  rendered,
  resized,
  roundTrip,
  scrollSettled,
  sending,
  tabOnto,
  told,
  waitForRevision,
  waitUntilReady,
} from "../../harness/waits.ts";
import {
  consumeBrowserErrors,
  httpErrorConsole,
  drainBrowserErrors,
  takeBrowserErrors,
} from "../../harness/watches.ts";
import { LINE_END } from "../aim/helpers.ts";
import { claimPage } from "../margin/helpers.ts";
import { OVERLAID_KEYBOARD } from "../on-screen-keyboard.ts";
import { cardPlaygroundPage, displayed, rep } from "./helpers.ts";

const aimsInPage = inPage<typeof Aims>("tests/in_page/aims.js");
const keyboardInPage = inPage<typeof Keyboard>("tests/in_page/keyboard.js");
const readingRegions = inPage<typeof ReadingRegions>(
  "tests/in_page/reading_regions.js",
);
const workListsInPage = inPage<typeof WorkLists>("tests/in_page/work_lists.js");

const PLAYGROUND_PAGE = cardPlaygroundPage("top", {
  lead: "<h1>Card playground</h1>",
});

// Edits `filters` via a script-driven field and writes the instruction. Fails on `broken-region`.
const FILTERS_PAGE = leafPage(
  "query configuration",
  `<lf-group id="query-ask" label="Choose the alert query"><h1 id="query-ask-h">Choose the alert query</h1>
<lf-playground id="query-config" controls="top"><form>
  <button id="preset-checkout-stream" commandfor="query-config" command="--set" value="stream=checkout">Checkout stream</button>
  <fieldset id="stream"><legend>Event stream</legend><label id="stream-checkout"><input type="radio" name="stream" value="checkout" checked /> Checkout</label><label id="stream-billing"><input type="radio" name="stream" value="billing" /> Billing</label></fieldset>
  <input type="hidden" name="filters" value='{"region":"eu-west-1"}' />
  <div id="query-editor"><label for="region-filter">Region filter</label><input id="region-filter" type="text" form=""></div>
  <button type="reset">Reset</button><button>Use these settings</button></form>
  <p>Preview</p>
  <output name="summary"><span id="task"></span></output>
</lf-playground></lf-group><script type="module">
  const form = document.querySelector("#query-config form");
  const editor = document.getElementById("region-filter");
  const say = (node, words) => { if (node.textContent !== words) node.textContent = words; };
  function draw() {
    const { region } = JSON.parse(form.elements.filters.value);
    if (editor.value !== region) editor.value = region;
    say(document.getElementById("task"), \`Implement \${form.elements.stream?.value ?? "every"} alerts for region \${region}.\`);
    if (region === "broken-region") throw new Error("The query preview cannot draw broken-region");
  }
  editor.addEventListener("input", () => {
    const { filters } = form.elements;
    filters.value = JSON.stringify({ region: editor.value });
    filters.dispatchEvent(new Event("input", { bubbles: true }));
  });
  form.addEventListener("input", ({ target }) => target !== editor && draw());
  draw();
</script>`,
);

interface PaintedWindow extends Window {
  shown?: string[];
}

interface ActionDetail {
  readonly values: Record<string, unknown>;
  readonly changed?: readonly string[];
  readonly says?: Readonly<Record<string, string>>;
}
interface ActionEvent {
  readonly id: string;
  readonly kind: "action";
  readonly verb: string;
  readonly widget: string;
  readonly revision: number;
  readonly attention: boolean;
  readonly detail: ActionDetail;
}

const CHOSEN = "data-lf-playground-chosen";
const FIELD = "data-lf-playground-field-";
const SUBMIT = "[data-lf-playground-submit]";
const SENT = "Sent to Claude";
const CHANGED = "Changed since you sent it to Claude";

const actions = async (served: ServedPage) =>
  (await served.readEvents()).filter(
    (e) => e.kind === "action",
  ) as unknown as ActionEvent[];
const lastAction = async (served: ServedPage) => (await actions(served)).at(-1)!;
const lastValues = async (served: ServedPage) =>
  (await actions(served)).map((each) => each.detail.values).slice(-1);
const btn = (scope: Page | Locator, name: string, exact = false) =>
  scope.getByRole("button", { name, exact });
const questions = async (page: Page) =>
  (await workListsInPage.call("workLists", page)).questions;

type OpenDocOptions = Parameters<typeof leafPage>[2] & Parameters<ServeFixture>[1];
async function openServed(
  serve: ServeFixture,
  page: Page,
  html: string,
  options?: Parameters<ServeFixture>[1],
) {
  const served = await serve(html, options);
  await openPage(page, served.url);
  return served;
}
async function openLive(
  serve: ServeFixture,
  page: Page,
  html: string,
  options?: Parameters<ServeFixture>[1],
) {
  const served = await serve(html, options);
  await openPage(page, served.baseUrl);
  return served;
}
const openDoc = (
  serve: ServeFixture,
  page: Page,
  title: string,
  body: string,
  options?: OpenDocOptions,
) => openServed(serve, page, leafPage(title, body, options), options);
const openLiveDoc = (
  serve: ServeFixture,
  page: Page,
  title: string,
  body: string,
  options?: OpenDocOptions,
) => openLive(serve, page, leafPage(title, body, options), options);
const openExample = async (serve: ServeFixture, page: Page, name: string) => {
  const served = await serve.authored(name);
  await openPage(page, served.url);
  return served;
};
const reloadReady = async (page: Page) => {
  await page.reload();
  await waitUntilReady(page);
};
const publish = async (
  served: ServedPage,
  page: Page,
  version: number,
  html: string,
  note: string,
) => waitForRevision(page, (await served.publish(version, html, note)).revision);

async function tunedValues(served: ServedPage, widget: string) {
  const made = await actions(served);
  for (const e of made) {
    expect(e.verb).toBe("tune");
    expect(e.attention).toBe(false);
  }
  return made.filter((e) => e.widget === widget).map((e) => e.detail.values);
}

const fieldValues = (pg: Locator) =>
  pg.evaluate((root) => {
    const out: Record<string, unknown> = {};
    for (const el of root.querySelectorAll<
      HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement
    >("input[name], select[name], textarea[name]")) {
      if (!el.form || !root.contains(el.form)) continue;
      if (el instanceof HTMLInputElement && el.type === "checkbox")
        out[el.name] = el.checked;
      else if (el instanceof HTMLInputElement && el.type === "radio") {
        if (el.checked) out[el.name] = el.value;
      } else if (
        el instanceof HTMLInputElement &&
        (el.type === "range" || el.type === "number")
      )
        out[el.name] = el.value === "" ? null : Number(el.value);
      else out[el.name] = el.value;
    }
    return out;
  });

const isInWindow = (loc: Locator) =>
  loc.evaluate((node) => {
    const b = node.getBoundingClientRect();
    return (
      b.top >= 0 && b.left >= 0 && b.bottom <= innerHeight && b.right <= innerWidth
    );
  });

const isClearOfIcon = (loc: Locator) =>
  loc.evaluate((node) => {
    const panel = document.querySelector(".lf-floating-panel");
    if (!panel) return false;
    const b = node.getBoundingClientRect();
    const p = panel.getBoundingClientRect();
    const apart =
      b.right <= p.left || b.left >= p.right || b.bottom <= p.top || b.top >= p.bottom;
    return (
      apart &&
      node.scrollWidth <= node.clientWidth &&
      node.scrollHeight <= node.clientHeight
    );
  });

const isUncovered = (loc: Locator) =>
  loc.evaluate((node) => {
    const b = node.getBoundingClientRect();
    const hit = document.elementFromPoint(b.left + b.width / 2, b.top + b.height / 2);
    return hit !== null && node.contains(hit);
  });

test.use({ watchShifts: false });

// iOS Safari zooms the page onto a field set under 16px as it takes focus, and leaves it
// zoomed. With a mouse, a field is the same size in a label and beside one.
test.describe("phone touch and field sizing", () => {
  test.use({ watchShifts: true });

  test("fields share one size, large enough to type in with a finger", async ({
    browser,
    serve,
  }) => {
    const served = await serve(
      leafPage(
        "Fields",
        `<h1>Fields</h1><lf-playground id="fields" label="What now?" controls="top">
<form><label>Title <input name="title" value="Deployed"></label>
<label>Releases <input type="number" name="n" value="2"></label>
<label for="note">Note</label><textarea id="note" name="note">Rolled back</textarea>
<button type="submit">Send</button></form><p>The preview.</p></lf-playground>`,
      ),
    );
    for (const hasTouch of [true, false]) {
      const context = await browser.newContext({
        viewport: { width: 390, height: 844 },
        hasTouch,
      });
      const page = await context.newPage();
      await openPage(page, served.url);
      const sizes = await page
        .locator("#fields :is(input, textarea)")
        .evaluateAll((fields) =>
          fields.map((field) => parseFloat(getComputedStyle(field).fontSize)),
        );
      expect(sizes).toHaveLength(3);
      expect(new Set(sizes).size).toBe(1);
      if (hasTouch) expect(sizes[0]).toBeGreaterThanOrEqual(16);
    }
  });

  // Chrome on Android moves a slider as a finger lands on it, and leaves it there when the
  // finger goes on to scroll the page.
  test("a scroll that begins on a slider leaves its setting alone, and a drag sets it", async ({
    browser,
    serve,
  }) => {
    const served = await serve(
      leafPage(
        "Budget",
        `<h1>Budget</h1><lf-playground id="alerts" label="Which budget?" controls="top">
<form><label>Budget <input type="range" name="budget" min="0" max="30" value="10"></label>
<button type="submit">Apply</button></form><p>The preview.</p></lf-playground>
<div style="block-size: 200vh"></div><script src="page/held.js"></script>`,
      ),
      { files: { "page/held.js": "" } },
    );
    const page = await browser.newPage({
      viewport: { width: 390, height: 844 },
      hasTouch: true,
      isMobile: true,
    });
    await openPage(page, served.url);
    const cdp = await openDevtools(page);
    const slider = page.getByRole("slider", { name: "Budget" });
    const playground = page.locator("#alerts");
    // From `from` along the slider, as a share of its width, a finger moves by `by`.
    const swipe = async (from: number, by: readonly [number, number]) => {
      const { x, y, width, height } = (await slider.boundingBox())!;
      const at = [x + width * from, y + height / 2] as const;
      await dispatchTouch(cdp, "touchStart", [at]);
      for (let step = 1; step <= 10; step++)
        await dispatchTouch(cdp, "touchMove", [
          [at[0] + (by[0] * step) / 10, at[1] + (by[1] * step) / 10],
        ]);
      await dispatchTouch(cdp, "touchEnd", []);
      await scrollSettled(page);
    };
    const holds = async (budget: string) => {
      await expect(slider).toHaveValue(budget);
      await expect(playground).toHaveAttribute(
        "data-lf-playground-field-budget",
        budget,
      );
    };

    await swipe(0.9, [0, -60]);
    expect(await page.evaluate(() => scrollY)).toBeGreaterThan(0);
    await holds("10");

    await swipe(1 / 3, [80, 0]);
    const dragged = await slider.inputValue();
    expect(Number(dragged)).toBeGreaterThan(10);
    await holds(dragged);
    await swipe(0.05, [0, -60]);
    await holds(dragged);

    await holdRoutes(page, "**/held.js", async (held) => {
      await Promise.all([held, page.reload({ waitUntil: "commit" })]);
      await holds(dragged);
      await swipe(0.05, [0, -60]);
    });
    await waitUntilReady(page);
    await holds(dragged);
  });
});

test("a hidden field holds what a page script edits", async ({ page, serve }) => {
  const start = FILTERS_PAGE.indexOf('  <fieldset id="stream">');
  const end = FILTERS_PAGE.indexOf('  <input type="hidden"');
  let source = FILTERS_PAGE.slice(0, start) + FILTERS_PAGE.slice(end);
  const presetStart = source.indexOf('  <button id="preset');
  const presetEnd = source.indexOf('  <input type="hidden"');
  source = source.slice(0, presetStart) + source.slice(presetEnd);

  const served = await openServed(serve, page, source);
  const playground = page.locator("#query-config");
  const field = page.getByRole("textbox", { name: "Region filter" });

  // An edit no event ends, as the caret still in its field, is recorded once input
  // pauses, so a reload keeps it.
  await field.fill("us-east-1");
  await expect
    .poll(
      async () =>
        (await actions(served))
          .filter((e) => e.verb === "tune")
          .map((e) => e.detail.values)
          .slice(-1),
      { message: "the paused edit was never recorded" },
    )
    .toEqual([{ filters: '{"region":"us-east-1"}' }]);
  await reloadReady(page);
  await expect(field).toHaveValue("us-east-1");
  await btn(playground, "Reset", true).click();
  await expect(field).toHaveValue("eu-west-1");

  // The press follows the edit at once, so it sends the words that edit wrote.
  await field.fill("ap-south-1");
  await sending(page, "script config", () =>
    btn(playground, "Use these settings").click(),
  );
  expect((await lastAction(served)).detail).toEqual({
    values: { filters: '{"region":"ap-south-1"}' },
    changed: ["filters"],
    says: { summary: "Implement every alerts for region ap-south-1." },
  });
  await undo(page);
  await expect(playground).not.toHaveAttribute(CHOSEN, /.*/);
  await expect(field).toHaveValue("ap-south-1");
});

test("playground controls take focus from editors and keep candidate focus", async ({
  browser,
  serve,
}) => {
  const source = FILTERS_PAGE.replace(
    '  <input type="hidden"',
    `  <label id="limit">Maximum results <input type="range" name="limit" min="1" max="6" value="4" /></label>\n  <input type="hidden"`,
  )
    .replace(
      `</div>\n  <button type="reset">Reset</button><button>Use these settings</button></form>`,
      `<label>Native range<input form="" id="native-range" type="range"></label>
<label>Region choice<select form="" id="native-select"><option>Europe</option><option>Asia</option></select></label>
<label>Include archived<input form="" id="native-checkbox" type="checkbox"></label>
<label>All regions<input form="" id="native-radio" type="radio"></label>
<label>Notes<textarea form="" id="native-textarea">Keep the stable release.</textarea></label>
<div id="native-editable" contenteditable="true" aria-label="Description"><span>Release report</span></div>
<button id="editor-button" type="button">Add filter</button></div>
<button type="reset">Reset</button><button>Use these settings</button></form><div>
<label>Candidate input<input id="candidate-input" value="Compare this focus ring"></label>
<button id="candidate-button" type="button">Candidate button</button>
<input id="candidate-input-button" type="button" value="Candidate input button">
<input id="candidate-input-submit" type="submit" value="Candidate submit">
<input id="candidate-input-reset" type="reset" value="Candidate reset">
<input id="candidate-input-image" type="image" alt="Candidate image button"></div>`,
    )
    .replace(
      "</head>",
      "<style>#candidate-input:focus {outline: 4px solid violet}</style></head>",
    );

  const served = await serve(source);
  const page = await browser.newPage({
    viewport: { width: 1600, height: 1000 },
    hasTouch: true,
  });
  await openPage(page, served.url);
  const slider = page.getByRole("slider", { name: "Maximum results" });
  const field = page.getByRole("textbox", { name: "Region filter" });
  const editors = [
    "#region-filter",
    "#native-range",
    "#native-select",
    "#native-checkbox",
    "#native-radio",
    "#native-textarea",
    "#native-editable span",
    "#editor-button",
  ];
  for (const route of ["click", "tap"] as const) {
    for (const sel of editors) {
      await test.step(`${route} ${sel}`, async () => {
        await page.locator(sel)[route]();
        if (sel === "#native-select") await page.keyboard.press("Escape");
        if (route === "tap") {
          const box = await boxOf(slider);
          await slider.tap({ position: { x: 2, y: box.height / 2 } });
          await expect(slider).toHaveValue("1");
          await slider.tap({ position: { x: box.width - 2, y: box.height / 2 } });
          await expect(slider).toHaveValue("6");
        } else {
          await slider.click();
          await page.keyboard.press("Home");
          await page.keyboard.press("ArrowRight");
          await expect(slider).toHaveValue("2");
          await expect(slider).toBeFocused();
        }
        await expect(field).toHaveValue("eu-west-1");
      });
    }
  }
  await btn(page, "Checkout stream", true).click();
  await page.keyboard.press("Tab");
  await page.keyboard.press("Tab");
  await expect(slider).toBeFocused();
  await page.keyboard.press("End");
  await expect(slider).toHaveValue("6");
  const candidates = [
    "#candidate-input",
    "#candidate-button",
    "#candidate-input-button",
    "#candidate-input-submit",
    "#candidate-input-reset",
    "#candidate-input-image",
  ];
  for (const sel of candidates) {
    await test.step(`candidate ${sel}`, async () => {
      const candidate = page.locator(sel);
      await candidate.click();
      // Pressing an option leaves focus in the preview, whose look for focus it may set.
      await page.locator("#stream-billing").click();
      await page.locator("#stream-checkout").click();
      expect(await candidate.evaluate((n) => n.matches(":focus"))).toBe(true);
      if (sel === "#candidate-input")
        await expect(candidate).toHaveCSS("outline-width", "4px");
    });
  }
});

// As in the browser that an app such as X opens on an iPhone.
test("on a short phone window the settings hold its lower half, and no more", async ({
  browser,
  serve,
}) => {
  const rows = Array.from(
    { length: 12 },
    (_, n) => `<label>Setting ${n} <input name="s${n}" value="${n}"></label>`,
  ).join("");
  const served = await serve(
    leafPage(
      "Settings",
      `<h1>Settings</h1><lf-playground id="many" label="Which settings?" controls="top">
<form>${rows}<button type="submit">Send</button></form><p>The preview.</p></lf-playground>`,
    ),
  );
  const page = await browser.newPage({
    viewport: { width: 402, height: 620 },
    hasTouch: true,
  });
  await openPage(page, served.url);
  const { y, height } = (await page.locator("#many > form").boundingBox())!;
  expect(y).toBeCloseTo(310, 0);
  expect(y + height).toBeCloseTo(620, 0);
});

test(
  "a phone's keyboard leaves the setting typed in and the preview in sight",
  { tag: "@webkit" },
  async ({ browser, serve }) => {
    const rows = rep(
      9,
      (n) => `<label>Setting ${n} <input name="s${n}" value="${n}"></label>`,
    );
    const served = await serve(
      leafPage(
        "Settings",
        `<h1>Settings</h1><lf-playground id="many" label="Which settings?" controls="top">
<form>${rows}<label><input type="radio" name="tone" value="calm"> Calm</label>
<footer><button>Send</button></footer></form>
<p>The preview. <input id="try" aria-label="Try it"></p></lf-playground>`,
      ),
    );
    const page = await browser.newPage({
      viewport: { width: 402, height: 714 },
      hasTouch: true,
    });
    await page.addInitScript(OVERLAID_KEYBOARD);
    await openPage(page, served.url);
    const box = (selector: string) => boxOf(page.locator(`#many ${selector}`));
    const cover = async (height: number, panned = 0) => {
      await page.evaluate(
        ([height, panned]) =>
          (
            window as unknown as { __cover: (height: number, panned: number) => void }
          ).__cover(height!, panned!),
        [height, panned],
      );
      await rendered(page);
    };

    await test.step("typing in the preview leaves the settings behind the keyboard", async () => {
      const boxes = async () => [
        await box("#try"),
        await box("> form"),
        await box("footer"),
      ];
      const before = await boxes();
      await page.locator("#try").tap();
      await cover(330);
      expect(await boxes()).toEqual(before);
      await cover(0);
    });

    await page.locator("#many [name=s4]").tap();
    for (const panned of [0, 200])
      await test.step(`typing in a setting, the window moved up ${panned}px`, async () => {
        await cover(330, panned);
        const typed = await box("[name=s4]");
        const buttons = await box("footer");
        const settings = await box("> form");
        expect(typed.y).toBeGreaterThanOrEqual(settings.y);
        expect(typed.y + typed.height).toBeLessThanOrEqual(buttons.y);
        expect(buttons.y + buttons.height).toBeLessThanOrEqual(714 - 330 + panned + 1);
        expect(settings.y - panned).toBeGreaterThan(714 / 4);
      });

    await test.step("a tap on another setting goes on typing there", async () => {
      await page.locator("#many [name=s5]").tap();
      await expect(page.locator("#many [name=s5]")).toBeFocused();
    });

    await test.step("a tap on an option's words picks it and goes on typing", async () => {
      await page.getByText("Calm").tap();
      await expect(page.getByRole("radio", { name: "Calm" })).toBeChecked();
      await expect(page.locator("#many [name=s5]")).toBeFocused();
    });

    await test.step("a tap on a button under the setting presses it", async () => {
      await page.getByRole("button", { name: "Send" }).tap();
      await expect
        .poll(async () => (await actions(served)).map(({ verb }) => verb))
        .toContain("choose");
      await expect(page.locator("#many [name=s5]")).not.toBeFocused();
    });
  },
);

// An iPhone scrolls the page, and undoes the settings' own scroll, to bring a field it
// reads below the middle of the room over the keyboard there. No other engine does, so
// this reads what the phone reads: where the field stands as it takes focus.
test(
  "a setting tapped on an iPhone stands where the phone moves nothing to show it",
  { tag: "@webkit" },
  async ({ browser, serve }) => {
    const rows = rep(9, (n) => `<label>Setting ${n} <input name="s${n}"></label>`);
    const served = await serve(
      leafPage(
        "Settings",
        `<h1>Settings</h1><lf-playground id="many" label="Which settings?" controls="top">
<form>${rows}<footer><button>Send</button></footer></form>
<p>The preview. <input id="try" aria-label="Try it"></p></lf-playground>`,
      ),
    );
    const page = await browser.newPage({
      viewport: { width: 402, height: 714 },
      screen: { width: 402, height: 874 },
      hasTouch: true,
      isMobile: browser.browserType().name() !== "firefox",
    });
    await page.addInitScript(() => {
      Object.defineProperty(navigator, "platform", { get: () => "iPhone" });
      addEventListener("focusin", ({ target }) => {
        const { top, height } = (target as Element).getBoundingClientRect();
        (window as unknown as { __read: number }).__read = top + height / 2;
      });
    });
    await openPage(page, served.url);
    const tapped = async (selector: string) => {
      const field = page.locator(`#many ${selector}`);
      await field.scrollIntoViewIfNeeded();
      await rendered(page);
      const { y, height } = await boxOf(field);
      await field.tap();
      const read = await page.evaluate(
        () => (window as unknown as { __read: number }).__read,
      );
      await rendered(page);
      expect((await boxOf(field)).y).toBeCloseTo(y, 0);
      return { stands: y + height / 2, read };
    };
    const setting = await tapped("[name=s4]");
    expect(setting.stands).toBeGreaterThan(300);
    expect(setting.read).toBeCloseTo(Math.floor(874 * 0.44) / 2, 0);
    // The page can scroll to a field in its own flow.
    const inPage = await tapped("#try");
    expect(inPage.read).toBeCloseTo(inPage.stands, 0);
  },
);

test("playground select keeps the same working configuration", async ({
  page,
  serve,
}) => {
  const start = FILTERS_PAGE.indexOf('  <fieldset id="stream">');
  const end = FILTERS_PAGE.indexOf('  <input type="hidden"');
  const source = `${FILTERS_PAGE.slice(0, start)}<label id="stream">Event stream <select name="stream"><option value="checkout" selected>Checkout</option><option value="billing">Billing</option><option value="audit; display: none">Audit</option></select></label>\n${FILTERS_PAGE.slice(end)}`;
  const served = await openServed(serve, page, source);
  const pg = page.locator("#query-config");
  const stream = pg.getByRole("combobox", { name: "Event stream" });
  await expect(stream).toHaveValue("checkout");
  await page.getByRole("textbox", { name: "Region filter" }).focus();
  await stream.click();
  await expect(stream).toBeFocused();
  await stream.press("Escape");
  await stream.press("b");
  await expect(stream).toHaveValue("billing");
  await expect(pg.locator("output[name=summary]")).toHaveText(
    "Implement billing alerts for region eu-west-1.",
  );
  await reloadReady(page);
  await expect(stream).toHaveValue("billing");
  await btn(pg, "Checkout stream").click();
  await expect(stream).toHaveValue("checkout");
  // The option is one field value, even when it looks like a CSS declaration.
  await stream.selectOption("audit; display: none");
  await expect(pg).toHaveAttribute(`${FIELD}stream`, "audit; display: none");
  await expect(pg).toBeVisible();
  await btn(pg, "Reset", true).click();
  await expect(pg).toHaveAttribute(`${FIELD}stream`, "checkout");
  await stream.selectOption("billing");
  await sending(page, "event stream", () => btn(pg, "Use these settings").click());
  await roundTrip(page);
  const choice = (await actions(served))
    .reverse()
    .find((e) => e.widget === "query-config" && e.verb === "choose");
  expect(choice?.detail.values["stream"]).toBe("billing");
  expect(choice?.detail.says?.["summary"]).toBe(
    "Implement billing alerts for region eu-west-1.",
  );
  await undo(page);
  await expect(stream).toHaveValue("billing");
});

test("a multiple select sends its block instruction and restores every option", async ({
  page,
  serve,
}) => {
  const served = await openDoc(
    serve,
    page,
    "Rollout regions",
    `<lf-group id="rollout-q" label="Which regions?"><lf-playground id="rollout" controls="top"><form>
<button id="preset-east" commandfor="rollout" command="--set" value="regions=ap-south&amp;regions=us-east">East</button>
<label id="regions">Regions <select name="regions" multiple><option value="eu-west" selected>EU West</option><option value="us-east">US East</option><option value="ap-south">AP South</option></select></label>
<button>Use these settings</button></form><p>Preview</p>
<output name="summary"><p>Roll out to <output for="regions"></output>.</p>
<ul><li>Keep the stable release available.</li><li>Watch error rates.</li></ul>
<p>Record these settings.<br>Show me the config diff.</p>
<pre>mode: stable
  </pre></output></lf-playground></lf-group>`,
  );
  const pg = page.locator("#rollout");
  const regions = pg.getByRole("listbox", { name: "Regions" });
  await regions.selectOption(["eu-west", "ap-south"]);
  await expect(pg.locator("output[name=summary] p").first()).toHaveText(
    "Roll out to eu-west, ap-south.",
  );
  await expect(pg).toHaveAttribute(`${FIELD}regions`, "eu-west ap-south");
  await sending(page, "chosen regions", () => btn(pg, "Use these settings").click());
  const choice = (await actions(served))
    .reverse()
    .find((e) => e.widget === "rollout" && e.verb === "choose");
  expect(choice?.detail.values).toEqual({ regions: ["eu-west", "ap-south"] });
  expect(choice?.detail.says?.["summary"]).toBe(
    "Roll out to eu-west, ap-south.\nKeep the stable release available.\nWatch error rates.\nRecord these settings.\nShow me the config diff.\nmode: stable",
  );
  await reloadReady(page);
  await expect(regions).toHaveValues(["eu-west", "ap-south"]);
  const east = btn(pg, "East", true);
  await sending(page, "preset regions", () => east.click());
  await expect(regions).toHaveValues(["us-east", "ap-south"]);
  await reloadReady(page);
  await expect(regions).toHaveValues(["us-east", "ap-south"]);
  await expect(east).toHaveAttribute("aria-pressed", "true");
});

test("playground preview stays readable until its controls load", async ({
  browser,
  serve,
}) => {
  const served = await serve(PLAYGROUND_PAGE);
  const page = await browser.newPage({ viewport: { width: 1280, height: 900 } });
  const card = page.locator("#playground-card");
  await holdRoutes(page, "**/widgets/lf-playground.js", async (held) => {
    await Promise.all([held, page.goto(served.url, { waitUntil: "commit" })]);
    await displayed(page);
    expect(await page.evaluate(() => !customElements.get("lf-playground"))).toBe(true);
    await expect(card).toBeVisible();
    await expect(card).toContainText("Card preview");
    await expect(card).toContainText("Open until dusk.");
  });
  await waitUntilReady(page);
  await expect(card).toHaveCSS("border-radius", "12px");
  await expect(card).toHaveCSS("border-top-color", "rgb(79, 118, 111)");
  await expect(page.locator("#card-playground")).toHaveAttribute(
    `${FIELD}tone`,
    "quiet",
  );
  expect(await card.evaluate((el) => getComputedStyle(el, "::before").content)).toBe(
    '"Field note"',
  );
});

test("a playground keeps one typed working state until the user chooses", async ({
  page,
  serve,
}) => {
  const served = await openServed(serve, page, PLAYGROUND_PAGE);
  const pg = page.locator("#card-playground");
  const card = page.locator("#playground-card");
  const out = page.locator("#card-instruction");
  const before = (await served.readEvents()).length;
  expect(await fieldValues(pg)).toEqual({
    accent: "#4f766f",
    compact: false,
    radius: 12,
    title: "Field note",
    tone: "quiet",
  });

  const radius = pg.getByRole("slider", { name: "Corner radius" });
  for (let i = 0; i < 5; i += 1) await radius.press("ArrowRight");
  await pg.getByRole("switch", { name: "Compact spacing" }).press("Space");
  await pg.getByRole("radio", { name: "Quiet", exact: true }).press("ArrowRight");
  await pg.getByLabel("Accent", { exact: true }).fill("#8B4A5F");
  await page.locator('input[name="title"]').fill("Ridge note; alert");
  await page.keyboard.press("Tab");
  await roundTrip(page);

  // Each committed edit records the settings, asking nothing of the agent.
  const tunes = (await served.readEvents()).slice(before) as unknown as ActionEvent[];
  expect(new Set(tunes.map((e) => e.verb))).toEqual(new Set(["tune"]));
  expect(tunes.some((e) => e.attention)).toBe(false);
  const wanted = {
    accent: "#8b4a5f",
    compact: true,
    radius: 17,
    title: "Ridge note; alert",
    tone: "bold",
  };
  const instruction =
    "Use a 17px radius, compact spacing set to on, a bold tone, #8b4a5f accents, and the title Ridge note; alert.";
  expect(await fieldValues(pg)).toEqual(wanted);
  expect(tunes.at(-1)?.detail.values).toEqual(wanted);
  await expect(pg).toHaveAttribute(`${FIELD}title`, "Ridge note; alert");
  await expect(card).toHaveCSS("border-radius", "17px");
  await expect(card).toHaveCSS("padding", "8px");
  expect(await card.evaluate((el) => getComputedStyle(el, "::before").content)).toBe(
    '"Ridge note; alert"',
  );
  await expect(out).toHaveText(instruction);

  await sending(page, "config", () => btn(pg, "Use these settings").click());
  const action = await lastAction(served);
  expect(action.verb).toBe("choose");
  expect(action.detail).toEqual({
    values: wanted,
    changed: ["radius", "compact", "tone", "accent", "title"],
    says: { summary: instruction },
  });

  const sentJson = JSON.stringify(action.detail.values);
  const send = pg.locator(SUBMIT);
  await expect(send).toHaveAttribute("aria-pressed", "true");
  await expect(pg).toHaveAttribute(CHOSEN, sentJson);

  await reloadReady(page);
  await expect(out).toContainText("17px radius");
  expect((await fieldValues(pg))["title"]).toBe("Ridge note; alert");
  // The playground keeps the words typed in its fields, so none join the page's draft.
  await expect(panelField(page)).toHaveJSProperty("value", "");
  await expect(send).toHaveAttribute("aria-pressed", "true");
  await expect(pg).toHaveAttribute(CHOSEN, sentJson);

  const title = pg.getByLabel("Title", { exact: true });
  await title.fill("Another title");
  await expect(send).toHaveAttribute("title", CHANGED);
  await expect(pg).not.toHaveAttribute(CHOSEN, /.*/);
  await title.fill("Ridge note; alert");
  await expect(pg).toHaveAttribute(CHOSEN, sentJson);

  const refuseEvent = (route: Route) =>
    route.fulfill({
      status: 400,
      json: { ok: false, final: true, error: "refused before append" },
    });
  await page.route("**/api/event", refuseEvent);
  await send.focus();
  await keyboardInPage.waitFor("undoOffered", page, [true]);
  await sending(page, "refused undo", () => page.keyboard.press("ControlOrMeta+z"));
  await expect(send).toHaveAttribute("aria-pressed", "true");
  await consumeBrowserErrors(page, httpErrorConsole(400));
  await page.unroute("**/api/event", refuseEvent);

  // The choice made before reload is theirs to take back from Questions.
  await sending(page, "Questions undo", async () => {
    const view = await openQuestions(page);
    await showTasks(page);
    const row = view.locator('.lf-fp-work-item[data-lf-key="widget:card-playground"]');
    await btn(row, "Undo").click();
  });
  expect((await served.readEvents()).at(-1)?.kind).toBe("undo");
  await expect(pg).not.toHaveAttribute(CHOSEN, /.*/);
  await expect(title).toHaveValue("Ridge note; alert");
});

test("a secret typed in a playground stays in its field", async ({
  isolatedSession,
  page,
  serve,
}) => {
  const ask = (name: string, scene: string, fields: string) =>
    `<lf-playground id="${name}" label="Which ${name}?">${scene}` +
    `<form>${fields}<button>Send</button></form></lf-playground>`;
  const kinds: Readonly<Record<string, string>> = {
    "scene-key": 'type="password"',
    key: 'type="password"',
    card: 'autocomplete="section-pay billing CC-Number"',
    csc: 'autocomplete="cc-csc"',
    otp: 'inputmode="numeric" autocomplete="one-time-code"',
    pin: 'type="password"',
  };
  const codes = '<textarea name="codes" autocomplete="one-time-code"></textarea>';
  const secret = (name: string) =>
    `<label>${name} <input ${kinds[name]} name="${name}"></label>`;
  const account = ask(
    "account",
    `<form>${secret("scene-key")}</form>`,
    '<label>Name <input name="who" autocomplete="cc-name"></label>' +
      ["key", "card", "csc", "otp"].map(secret).join("") +
      `<label>codes ${codes}</label>`,
  );
  const served = await openLiveDoc(
    serve,
    page,
    "Sign in",
    `<h1>Sign in</h1>${account}${ask("token", "", secret("pin"))}`,
  );
  const typed: Record<string, string> = Object.fromEntries(
    [...Object.keys(kinds), "codes"].map((name) => [name, `hunter-${name}`]),
  );

  const shown = () =>
    page
      .locator("lf-playground :is(input, textarea)")
      .evaluateAll((all) =>
        Object.fromEntries(
          all.map((f) => [(f as HTMLInputElement).name, (f as HTMLInputElement).value]),
        ),
      );

  const onlyInTheirFields = async (...said: string[]) => {
    let held = await page.evaluate(
      () =>
        JSON.stringify([{ ...sessionStorage }, { ...localStorage }, history.state]) +
        document.documentElement.outerHTML,
    );
    for (const rel of fs.readdirSync(served.pageDir, { recursive: true })) {
      const full = path.join(served.pageDir, String(rel));
      if (fs.statSync(full).isFile()) held += fs.readFileSync(full, "utf8");
    }
    expect(said.filter((each) => !each.includes("Ada"))).toEqual([]);
    held += said.join("");
    expect(Object.values(typed).filter((words) => held.includes(words))).toEqual([]);
  };

  await sending(page, "the settings", async () => {
    for (const [name, words] of Object.entries(typed)) {
      await page.locator(`[name=${name}]`).fill(words);
    }
    await page.locator("[name=who]").fill("Ada");
    await page.getByRole("heading", { name: "Sign in" }).click();
  });
  const asked = await served.postEvent({
    kind: "comment",
    revision: 1,
    text: "This one?",
    anchor: { element: "account" },
  });
  // The agent hears of the settings that stand along with the comment.
  const tuned = (await actions(served)).findLast((e) => e.widget === "account")!;
  const frozen = [asked.id, tuned.id].map((id) => served.freezeEvent(id));
  await onlyInTheirFields(JSON.stringify(await Promise.all(frozen)));

  for (const [name, values] of [
    ["account", { who: "Ada" }],
    ["token", {}],
  ] as const) {
    await sending(page, `the ${name}`, () =>
      btn(page.locator(`#${name}`), "Send").click(),
    );
    expect((await lastAction(served)).detail.values).toEqual(values);
  }
  expect(await shown()).toEqual({ ...typed, who: "Ada" });

  const copyPath = path.join(isolatedSession.dir, "copy.html");
  await served.run(["page", "export", served.pageDir, "--runtime", "-o", copyPath]);
  await onlyInTheirFields(fs.readFileSync(copyPath, "utf8"));

  await reloadReady(page);
  expect(await shown()).toEqual({
    ...Object.fromEntries(Object.keys(typed).map((k) => [k, ""])),
    who: "Ada",
  });
  await expect(panelField(page)).toHaveJSProperty("value", "");
  await onlyInTheirFields();
});

test("a password a page shows stays out of the record", async ({ page, serve }) => {
  const served = await openLiveDoc(
    serve,
    page,
    "Sign in",
    `<h1>Sign in</h1><lf-playground id="account" label="Which account?"><form>
<label>Password <input type="password" name="key"></label>
<button type="button" id="show">Show password</button>
<label>Name <input name="who"></label><button>Send</button></form></lf-playground>
<script>document.getElementById("show").onclick = () => {
  document.querySelector("[name=key]").type = "text"; };</script>`,
  );
  const key = page.locator("[name=key]");
  await key.pressSequentially("hunter");
  await sending(page, "the name", async () => {
    await btn(page, "Show password").click();
    await expect(key).toHaveAttribute("type", "text");
    await key.pressSequentially("2");
    await page.locator("[name=who]").fill("Ada");
    await page.getByRole("heading", { name: "Sign in" }).click();
  });
  await sending(page, "the account", () => btn(page, "Send").click());
  // A field that changes type puts the caret at its start in some browsers.
  await expect(key).toHaveValue(/^2?hunter2?$/);
  expect((await lastAction(served)).detail.values).toEqual({ who: "Ada" });
  expect(JSON.stringify(await served.readEvents())).not.toContain("hunter");
});

test("a revision keeps edits that the new fields can hold", async ({ page, serve }) => {
  const served = await openLive(serve, page, PLAYGROUND_PAGE);
  await page.getByRole("radio", { name: "Bold" }).check();
  const title = page.getByLabel("Title", { exact: true });
  await title.fill("Ridge note");
  await page.keyboard.press("Tab");
  await roundTrip(page);

  const match = PLAYGROUND_PAGE.match(/<label id="title">[\s\S]*?<\/label>/);
  expect(match).not.toBeNull();
  const revised = PLAYGROUND_PAGE.replace(match![0], `<div id="box">${match![0]}</div>`)
    .replaceAll("bold", "calm")
    .replaceAll("Bold", "Calm");
  await saveSource(served, page, revised);

  await expect(page.locator("#box")).toBeVisible();
  await expect(title).toHaveValue("Ridge note");
  await expect(panelField(page)).toHaveJSProperty("value", "");
  await expect(page.getByRole("radio", { name: "Quiet" })).toBeChecked();
  await expect(page.locator("#card-instruction")).toContainText("a quiet tone");
  await sending(page, "the revised card", () =>
    btn(page, "Use these settings").click(),
  );
  const choice = (await lastAction(served)).detail;
  expect(choice.values["title"]).toBe("Ridge note");
  expect(choice.values["tone"]).toBe("quiet");
  expect(choice.says?.["summary"]).toContain("a quiet tone");
});

const DINNER_ASKS = [
  "sent",
  "edited",
  "withdrawn",
  "unsent",
  "renamed",
  "enlarged",
  "restated",
  "restated-sent",
  "joining",
  "leaving",
] as const;

const dinnerForm = (ask: string, widget: string, fields: string, again = "") =>
  `<lf-group id="${ask}-ask"><h2>The ${ask} ask</h2>
<lf-playground id="${widget}" ${again}><form>${fields}<button>Send it</button></form>
<output name="summary">Cook these.</output></lf-playground></lf-group>`;

const dinnerAsks = (turn: "first" | "second" | null): string => {
  if (!turn) return leafPage("Dinners", "<h1>Dinners</h1>");
  const first = turn === "first";
  const ask = (name: string) => {
    const kept = ["renamed", "enlarged", "restated", "restated-sent"].includes(name);
    const field = name === "renamed" ? `${name}-${turn}` : name;
    const control = (attrs: string) =>
      name === "enlarged" && !first
        ? `<textarea ${attrs}></textarea>`
        : `<input ${attrs}>`;
    const byId = `<label>${name} by id ${control(`id="${name}-field" name="${field}-id"`)}</label>`;
    if (name === (first ? "joining" : "leaving")) return `<p>${byId}</p>`;
    const again = name.startsWith("restated") && !first ? "restated" : "";
    const fields =
      name === "joining" || name === "leaving"
        ? byId
        : byId + `<label>${name} by name ${control(`name="${field}-name"`)}</label>`;
    return dinnerForm(name, kept ? name : `${name}-${turn}`, fields, again);
  };
  const cards = (first ? ["ann", "bob"] : ["bob"])
    .map(
      (who) =>
        `<lf-card id="${who}" label="${who}"><label>${who} by id\n<input id="${who}-note" name="note"></label></lf-card>`,
    )
    .join("");
  return leafPage(
    "Dinners",
    `<h1>Dinners</h1>${DINNER_ASKS.map(ask).join("")}<lf-board id="cooks"><lf-column id="cooking" label="Cooking">${cards}\n</lf-column></lf-board>`,
  );
};

for (const arrives of ["live", "live after a reload", "while away"] as const) {
  test(`only words the agent lacks outlive their form (${arrives})`, async ({
    page,
    serve,
  }) => {
    const served = await openLive(serve, page, dinnerAsks("first"));
    const labels = page.locator("main label");
    const box = panelField(page);
    const shown = () =>
      labels.evaluateAll((all) =>
        Object.fromEntries(
          all.map((l) => [
            (l as HTMLLabelElement).innerText.trim().replace(/\s+/g, " "),
            ((l as HTMLLabelElement).control as HTMLInputElement).value,
          ]),
        ),
      );
    const fill = async (ask: string, words: string) => {
      for (const f of await labels
        .filter({ hasText: new RegExp(`^\\s*${ask} by`) })
        .all()) {
        await f.locator("input").fill(words);
      }
    };
    const send = (ask: string) =>
      sending(page, "choice", () => page.locator(`#${ask}-ask ${SUBMIT}`).click());
    for (const ask of [...DINNER_ASKS, "ann", "bob"]) {
      await fill(ask, `Curry for ${ask}`);
      if (["sent", "edited", "restated-sent"].includes(ask)) await send(ask);
      if (ask === "edited") await fill(ask, "Pasta instead");
    }
    await page.getByRole("heading", { name: "Dinners" }).click();
    await roundTrip(page);
    const typed = await shown();
    const of = (...asks: string[]): Record<string, string> =>
      Object.fromEntries(
        Object.entries(typed).filter(([k]) => asks.includes(k.split(" by ")[0]!)),
      );
    const boxLines = async () =>
      (await box.evaluate((el) => (el as HTMLInputElement).value)).split("\n\n").sort();
    const asLines = (words: Record<string, string>) =>
      Object.entries(words)
        .map(([l, each]) => `${l}: ${each}`)
        .sort();

    if (arrives === "live after a reload") {
      await reloadReady(page);
      expect(await shown()).toEqual(typed);
      await expect(box).toHaveJSProperty("value", "");
    }
    await send("withdrawn");
    await undo(page);
    if (arrives === "while away") {
      await page.goto("about:blank");
      await served.publish(2, dinnerAsks("second"), "the next questions");
      await page.goBack();
      await waitUntilReady(page);
    } else {
      await publish(served, page, 2, dinnerAsks("second"), "the next questions");
    }
    await roundTrip(page);

    const stay = of("enlarged", "restated", "bob");
    const ann = of("ann");
    expect(await shown()).toEqual(
      Object.fromEntries(
        Object.keys(typed)
          .filter((k) => !(k in ann))
          .map((k) => [k, stay[k] ?? ""]),
      ),
    );
    const sent = of("sent", "restated-sent");
    const unsent = Object.fromEntries(
      Object.entries(typed).filter(([k]) => !(k in sent)),
    );
    expect(await boxLines()).toEqual(
      asLines(Object.fromEntries(Object.entries(unsent).filter(([k]) => !(k in stay)))),
    );
    await fill("restated-sent", "Curry for restated-sent");
    await page.getByRole("heading", { name: "Dinners" }).click();
    await roundTrip(page);
    await publish(served, page, 3, dinnerAsks(null), "no questions");
    await roundTrip(page);
    expect(await boxLines()).toEqual(asLines({ ...unsent, ...of("restated-sent") }));
    await consumeBrowserErrors(page, { code: "words-left-screen" });
  });
}

const kitchens = (
  ids: readonly string[],
  options: readonly string[],
  checked: string,
  tap = "",
  again = "",
) =>
  leafPage(
    "Kitchens",
    `<h1>Kitchens</h1>${ids
      .map((id) => {
        const worktops = options
          .map(
            (each) =>
              `<label><input type="radio" name="worktop" value="${each}"${each === checked ? " checked" : ""}> ${each}</label>`,
          )
          .join("");
        return `<lf-group id="${id}-ask"><h2>Which ${id} kitchen?</h2><lf-playground id="${id}" ${again}><form>${worktops}<label>Tap <input name="tap" value="${tap}"></label><button>Send</button></form><output name="summary">Build it.</output></lf-playground></lf-group>`;
      })
      .join("")}`,
  );
const KITCHEN_OPTIONS = ["laminate", "ash", "oak", "quartz"];
const rewrittenKitchens = (ids: readonly string[]) =>
  kitchens(ids, ["laminate", "oak", "quartz"], "oak", "brass", "restated");
const kitchen = (page: Page, id: string) => {
  const form = page.locator(`#${id}`);
  return {
    tap: form.getByLabel("Tap"),
    worktop: (name: string) => form.getByRole("radio", { name }),
    send: async () => {
      await form.getByLabel("Tap").fill("brass");
      await form.getByRole("radio", { name: "quartz" }).check();
      await sending(page, `the ${id} kitchen`, () => btn(form, "Send").click());
    },
  };
};

test("a choice changed after sending outlives a rewrite of its form", async ({
  page,
  serve,
}) => {
  // What the user changes in each form once it is sent, and what each then shows.
  const cases = {
    untouched: { worktop: null, tap: null, shows: ["oak", "brass"] },
    offered: { worktop: "laminate", tap: null, shows: ["laminate", "brass"] },
    withdrawn: { worktop: "ash", tap: null, shows: ["oak", "brass"] },
    typed: { worktop: null, tap: "copper", shows: ["oak", "copper"] },
  } as const;
  const ids = Object.keys(cases);
  const served = await openLive(
    serve,
    page,
    kitchens(ids, KITCHEN_OPTIONS, "laminate"),
  );
  for (const [id, { worktop, tap }] of Object.entries(cases)) {
    const form = kitchen(page, id);
    await form.send();
    if (worktop)
      await sending(page, "unsent change", () => form.worktop(worktop).check());
    if (tap) await sending(page, "unsent change", () => form.tap.fill(tap));
    await form.tap.blur();
  }
  await publish(served, page, 2, rewrittenKitchens(ids), "oak");
  for (const when of ["as the version lands", "after a reload"]) {
    for (const [id, { shows }] of Object.entries(cases))
      await test.step(`${id}, ${when}`, async () => {
        const form = kitchen(page, id);
        await expect(form.worktop(shows[0])).toBeChecked();
        await expect(form.tap).toHaveValue(shows[1]);
      });
    await reloadReady(page);
  }
});

test("a choice changed as a rewrite of its sent form waits outlives it", async ({
  page,
  serve,
}) => {
  const served = await openLive(
    serve,
    page,
    kitchens(["kitchen"], KITCHEN_OPTIONS, "laminate"),
  );
  const { tap, worktop, send } = kitchen(page, "kitchen");
  await send();
  await tap.press("End");
  const { revision } = await served.publish(2, rewrittenKitchens(["kitchen"]), "oak");
  await sending(page, "unsent change", () => tap.fill("copper"));
  await tap.blur();
  await waitForRevision(page, revision);
  for (let pass = 0; pass < 2; pass += 1) {
    await expect(worktop("oak")).toBeChecked();
    await expect(tap).toHaveValue("copper");
    await reloadReady(page);
  }
});

test("a sent form with one setting asked again keeps the rest", async ({
  page,
  serve,
}) => {
  const source = (restated = "") =>
    leafPage(
      "Kitchen",
      `<h1>Kitchen</h1><lf-group id="ask"><h2>Which kitchen?</h2>
<lf-playground id="kitchen"><form><p id="taps"${restated}><label>Tap
<input name="tap" value="steel"></label></p>
<label>Letter <textarea name="letter">Dear both,</textarea></label>
<button>Send</button></form>
<output name="summary">Order it.</output></lf-playground></lf-group>`,
    );

  const served = await openLive(serve, page, source());
  const tap = page.getByLabel("Tap");
  const letter = page.getByLabel("Letter");
  const send = btn(page, "Send");
  await tap.fill("brass");
  await letter.fill("Dear Ana,\n\nThe quartz, please.");
  await sending(page, "the kitchen", () => send.click());
  await expect(send).toHaveAttribute("aria-pressed", "true");
  await expect(page.locator(".lf-fp-badge")).toHaveText("");

  await publish(served, page, 2, source(" restated"), "the brass tap costs more");
  for (let pass = 0; pass < 2; pass += 1) {
    await expect(tap).toHaveValue("brass");
    await expect(letter).toHaveValue("Dear Ana,\n\nThe quartz, please.");
    await expect(send).toHaveAttribute("aria-pressed", "false");
    await expect(page.locator(".lf-fp-badge")).toHaveText("1");
    await reloadReady(page);
  }
  await sending(page, "kitchen again", () => send.click());
  await expect(send).toHaveAttribute("aria-pressed", "true");
  await expect(page.locator(".lf-fp-badge")).toHaveText("");
});

test("a new version picks what a script had disabled, in boxes and in a list", async ({
  page,
  serve,
}) => {
  const kinds = ["boxes", "list"] as const;
  const source = (picked: string[], restated = "") => {
    const field = (kind: string) => {
      const options = ["walk", "kayak", "canyon"].map((outing) => {
        const on = picked.includes(outing);
        return kind === "boxes"
          ? `<label><input type="checkbox" name="outing" value="${outing}"${on ? " checked" : ""}> ${outing}</label>`
          : `<option${on ? " selected" : ""}>${outing}</option>`;
      });
      return kind === "boxes"
        ? options.join("")
        : `<label>Outings <select name="outing" multiple>${options.join("")}</select></label>`;
    };
    return leafPage(
      "Outings",
      `<h1>Outings</h1>${kinds
        .map(
          (kind) =>
            `<lf-playground id="${kind}" label="Which two of the ${kind}?"${restated}><form>${field(kind)}<button>Send</button></form><p class="count"></p></lf-playground>`,
        )
        .join("")}
<script type="module">
  for (const playground of document.querySelectorAll("lf-playground")) {
    const form = playground.querySelector("form");
    const draw = () => {
      const options = [...form.querySelectorAll("input, option")];
      const picked = options.filter((option) => option.checked || option.selected);
      for (const option of options)
        option.disabled = picked.length > 1 && !picked.includes(option);
      const count = playground.querySelector(".count");
      const says = picked.map((option) => option.value).join() || "none";
      if (count.textContent !== says) count.textContent = says;
    };
    form.addEventListener("input", draw);
    draw();
  }
</script>`,
    );
  };
  const served = await openLive(serve, page, source([]));
  const option = (kind: string, value: string) =>
    page.locator(`#${kind} :is([value=${value}], option:text-is("${value}"))`);
  await option("boxes", "kayak").check();
  await option("boxes", "canyon").check();
  await page.getByLabel("Outings").selectOption(["kayak", "canyon"]);
  for (const kind of kinds) {
    await expect(option(kind, "walk")).toHaveJSProperty("disabled", true);
    await sending(page, `the ${kind}`, () =>
      btn(page.locator(`#${kind}`), "Send").click(),
    );
  }

  const next = source(["walk", "kayak"], " restated");
  await publish(served, page, 2, next, "the canyon is shut");
  for (const when of ["as the version lands", "after a reload"]) {
    for (const kind of kinds)
      await test.step(`${kind}, ${when}`, async () => {
        await expect(page.locator(`#${kind} .count`)).toHaveText("walk,kayak");
        await expect(option(kind, "canyon")).toHaveJSProperty("disabled", true);
      });
    await reloadReady(page);
  }
});

test("words sent while the next version waits do not come back", async ({
  page,
  serve,
}) => {
  const source = (why: string, form = "") =>
    leafPage(
      "Dinners",
      `<h1>Dinners</h1>${form}<p><label>Why <input ${why}></label></p>`,
    );
  const form = dinnerForm(
    "dinner",
    "dinners",
    '<label>Dish <input name="dish"></label>',
  );
  const served = await openLive(serve, page, source("", form));
  const why = page.getByLabel("Why");
  await why.fill("Because");
  await page.locator("[name=dish]").fill("Curry on Friday");
  const { revision } = await served.publish(2, source('id="why"'), "no form");
  await told(page);
  await expect(page.locator("[name=dish]")).toHaveValue("Curry on Friday");
  await page.locator(SUBMIT).click();
  await waitForRevision(page, revision);
  await roundTrip(page);
  expect((await lastAction(served)).verb).toBe("choose");
  await expect(why).toHaveValue("Because");
  await expect(panelField(page)).toHaveJSProperty("value", "");
  await consumeBrowserErrors(page, { code: "words-left-screen" });
});

test("a slider's number reads as the words around it do", async ({ page, serve }) => {
  await openDoc(
    serve,
    page,
    "Rows",
    `<h1>Rows</h1><lf-playground id="rows" controls="rail" label="How many rows?"><form>
<label>Rows <input type="range" name="row" min="1" max="9" value="4"></label>
<p id="beside"><output for="row">4</output> ms</p><button>Use it</button></form>
<output name="summary">Draw <output for="row">4</output> rows.</output></lf-playground>`,
  );
  const look = (selector: string) =>
    page.locator(selector).evaluate((node) => {
      const { color, fontFamily, fontSize } = getComputedStyle(node);
      return { color, fontFamily, fontSize };
    });
  expect(await look("#beside output")).toEqual(await look("#beside"));
  expect(await look("#rows output output")).toEqual(await look("output[name=summary]"));
});

test("a slider stays where it is as its number changes", async ({ page, serve }) => {
  const scene = (id: string, controls = "") =>
    `<lf-playground id="${id}" label="Which?" ${controls}><form><label><input type="radio"
name="place" value="edge" checked> Edge</label><button>Use it</button></form>
<form class="scene"><label>It needs <output for="pair">992</output> px of your window
<input type="range" name="pair" min="480" max="1672" step="8" value="992"></label></form>
<p>The preview</p></lf-playground>`;
  await openDoc(
    serve,
    page,
    "Pairs",
    `<h1>Pairs</h1>${scene("own")}${scene("top", 'controls="top"')}
${scene("rail", 'controls="rail"')}`,
  );
  for (const id of ["own", "top", "rail"])
    await test.step(id, async () => {
      const form = page.locator(`#${id} > .scene`);
      const slider = form.getByRole("slider");
      const stood = await boxOf(slider);
      await slider.focus();
      for (const [key, shows] of [
        ["ArrowRight", "1000"],
        ["End", "1672"],
        ["Home", "480"],
      ] as const) {
        await page.keyboard.press(key);
        await expect(form.locator("output")).toHaveText(shows);
        expect(await boxOf(slider)).toEqual(stood);
      }
      // Leaf's layout stands it under its words, which run on one line.
      if (id !== "own") {
        const { height } = await boxOf(form.locator("output"));
        const under = stood.y - (await boxOf(form.locator("label"))).y;
        expect(under).toBeGreaterThanOrEqual(height);
        expect(under).toBeLessThan(2 * height);
      }
    });
});

test("a number beside a slider follows it after a save changes it", async ({
  page,
  serve,
}) => {
  const source = (rows: number, drawn?: string) =>
    leafPage(
      "Rows",
      `<h1>Rows</h1><lf-playground id="rows" label="How many rows?"><form>
<label>Rows <input type="range" name="row" min="1" max="9" value="${rows}"></label>
<output for="row" id="number">${rows}</output> <output for="row" id="words">${rows} rows tall</output>
<button>Use it</button></form><output name="summary">Draw <output for="row">${drawn ?? String(rows)}</output>
rows.</output></lf-playground>`,
    ).replace(
      "</body>",
      `<script>
  const draw = () => {
    const { value } = document.querySelector("[name=row]");
    const words = document.getElementById("words");
    if (words.textContent !== \`\${value} rows tall\`)
      words.textContent = \`\${value} rows tall\`;
  };
  document.addEventListener("input", draw);
  draw();
</script></body>`,
    );

  const served = await openLive(serve, page, source(3, ""));
  const slider = page.getByRole("slider", { name: "Rows" });
  const words = page.locator("#words");
  const says = async (rows: number) => {
    await expect(slider).toHaveValue(String(rows));
    await expect(page.locator("#number")).toHaveText(String(rows));
    await expect(page.locator("#rows output[name=summary]")).toHaveText(
      `Draw ${rows} rows.`,
    );
  };

  await says(3);
  await expect(words).toHaveText("3 rows tall");
  await publish(
    served,
    page,
    2,
    source(3, "").replace("<h1>Rows", "<h1>Rows again"),
    "a title",
  );
  await says(3);
  await expect(words).toHaveText("3 rows tall");
  await publish(served, page, 3, source(5), "five rows");
  await says(5);
  await expect(words).toHaveText("5 rows tall");
  await slider.press("ArrowRight");
  await says(6);
  await expect(words).toHaveText("6 rows tall");
  await publish(served, page, 4, source(2), "two rows");
  await says(6);
  await slider.press("ArrowRight");
  await says(7);
  await expect(words).toHaveText("7 rows tall");
});

for (const saved of [false, true])
  test(`words a page script writes in a playground stay its own${saved ? " as a save changes the page" : ""}`, async ({
    page,
    serve,
  }) => {
    // What each script writes past the words the page holds.
    const owns = { same: "", more: " or so" };
    const source = (shelves: number) => {
      const words = `${shelves} shelves for £${shelves}0`;
      return leafPage(
        "Shelves",
        `<h1>Shelves</h1>${Object.entries(owns)
          .map(
            ([
              id,
              own,
            ]) => `<lf-playground id="${id}" data-own="${own}" label="How many shelves?"><form>
<label><span class="said">${words}</span> <input type="range" name="count" min="1" max="9"
value="${shelves}"></label><label for="${id}-wood" class="said">${words}</label>
<select name="wood" id="${id}-wood"><option value="pine" class="said">${words}</option></select>
<p class="said">${words}</p><button class="said">${words}</button></form>
<output name="summary">Put up <b class="said">${words}</b>:
<output for="count" class="said">${words}</output>.</output></lf-playground>`,
          )
          .join("")}`,
      ).replace(
        "</body>",
        `<script>
  const price = () => {
    for (const shelves of document.querySelectorAll("lf-playground")) {
      const { value } = shelves.querySelector("[name=count]");
      const words = \`\${value} shelves for £\${value}0\${shelves.dataset.own}\`;
      for (const node of shelves.querySelectorAll(".said"))
        if (node.textContent !== words) node.textContent = words;
    }
  };
  document.addEventListener("input", price);
  price();
</script></body>`,
      );
    };

    const served = await openLive(serve, page, source(3));
    const says = async (shelves: number) => {
      for (const [id, own] of Object.entries(owns))
        await expect(page.locator(`#${id} .said`)).toHaveText(
          Array.from({ length: 7 }, () => `${shelves} shelves for £${shelves}0${own}`),
        );
    };

    await says(3);
    if (saved) {
      await publish(served, page, 2, source(5), "five shelves");
      await says(5);
    }
    const shelves = saved ? 5 : 3;
    await roundTrip(page);
    for (const [id, own] of Object.entries(owns))
      await test.step(id, async () => {
        await sending(page, "the shelves", () => page.locator(`#${id} button`).click());
        const words = `${shelves} shelves for £${shelves}0${own}`;
        expect((await lastAction(served)).detail.says?.["summary"]).toBe(
          `Put up ${words}: ${words}.`,
        );
      });
    for (const id of Object.keys(owns))
      await page.locator(`#${id} [name=count]`).press("ArrowRight");
    await says(shelves + 1);
  });

test("a revision changing an untouched field default updates the open tab", async ({
  page,
  serve,
}) => {
  const source = leafPage(
    "Revised draft",
    `<h1>Approve reply</h1>
<lf-group id="reply-q" label="Approve reply">
  <lf-playground id="reply-pg"><form>
    <label for="reply-body">Reply wording</label>
    <textarea id="reply-body" name="reply" rows="3">
Affected 43 customer workspaces.</textarea>
  <button>Record approved reply</button></form>
    <output name="summary">Record: <output for="reply"></output></output></lf-playground>
</lf-group>`,
  );
  const served = await openLive(serve, page, source);
  const playground = page.locator("#reply-pg");
  const reply = page.getByLabel("Reply wording", { exact: true });
  await expect(reply).toHaveValue("Affected 43 customer workspaces.");

  await saveSource(served, page, source.replace("43", "34"));
  await expect(reply).toHaveValue("Affected 34 customer workspaces.");
  await expect(playground.locator("output[for]")).toHaveText(
    "Affected 34 customer workspaces.",
  );

  await sending(page, "revised wording", () =>
    btn(playground, "Record approved reply").click(),
  );
  const action = await lastAction(served);
  expect(action.verb).toBe("choose");
  expect(action.detail).toEqual({
    values: { reply: "Affected 34 customer workspaces." },
    changed: [],
    says: { summary: "Record: Affected 34 customer workspaces." },
  });
});

test("an author can revise fields the user left alone", async ({ page, serve }) => {
  const dinners = (squid: string, soup: boolean, tart: boolean) =>
    leafPage(
      "Dinners",
      `<h1>Dinners</h1><lf-group id="week-q" label="Which dinners?">
<lf-playground id="week"><form>
  <label>Monday <input name="monday" value="Tomato soup"></label>
  <label>Tuesday <input name="tuesday" value="${squid}"></label>
  <label>Wednesday <input name="wednesday" value="Mushroom pie"></label>
  <label><input type="checkbox" name="soup"${soup ? " checked" : ""}> Soup</label>
  <label><input type="checkbox" name="tart"${tart ? " checked" : ""}> Tart</label>
<button>Send it</button></form><output name="summary">Cook these.</output></lf-playground></lf-group>`,
    );

  const served = await openLive(serve, page, dinners("Grilled squid", true, false));
  const week = page.locator("#week");
  const monday = page.getByLabel("Monday");
  const soup = page.getByRole("checkbox", { name: "Soup" });
  const tart = page.getByRole("checkbox", { name: "Tart" });
  const heading = page.getByRole("heading", { name: "Dinners" });

  for (const dish of ["Lentil soup", "Tomato soup"]) {
    await monday.fill(dish);
    await heading.click();
    await roundTrip(page);
  }
  await sending(page, "the checkbox edit", () => soup.uncheck());
  expect((await lastAction(served)).detail).toEqual({ values: { soup: false } });
  await monday.fill("Lentil soup");
  await heading.click();
  await roundTrip(page);

  await publish(
    served,
    page,
    2,
    dinners("Squid with peas", true, true),
    "a better squid and tart is on",
  );
  const expected = {
    monday: "Lentil soup",
    tuesday: "Squid with peas",
    wednesday: "Mushroom pie",
    soup: false,
    tart: true,
  };
  await expect(tart).toBeChecked();
  await expect(soup).not.toBeChecked();
  expect(await fieldValues(week)).toEqual(expected);
  await reloadReady(page);
  await expect(tart).toBeChecked();
  await expect(soup).not.toBeChecked();
  expect(await fieldValues(week)).toEqual(expected);

  await sending(page, "the dinners", () => btn(week, "Send it").click());
  const tunes = (await actions(served))
    .filter((e) => e.verb === "tune")
    .map((e) => e.detail.values);
  expect(tunes).toEqual([
    { monday: "Lentil soup" },
    {},
    { soup: false },
    { monday: "Lentil soup", soup: false },
  ]);
  const choice = (await lastAction(served)).detail;
  expect([choice.values, choice.changed]).toEqual([expected, ["monday", "soup"]]);
});

test("going back on what was sent outlasts an author who took it up", async ({
  isolatedSession,
  page,
  serve,
}) => {
  const source = (top: string) =>
    leafPage(
      "Worktop",
      `<h1>Worktop</h1><lf-playground id="worktop" label="Which worktop?">
<form>${["laminate", "quartz"]
        .map(
          (each) =>
            `<label><input type="radio" name="top" value="${each}"` +
            `${each === top ? " checked" : ""}> ${each[0]!.toUpperCase()}${each.slice(1)}</label>`,
        )
        .join("")}<button>Order it</button></form></lf-playground>`,
    );
  const served = await openLive(serve, page, source("laminate"));
  const laminate = page.getByLabel("Laminate");
  await page.getByLabel("Quartz").check();
  await sending(page, "the quartz", () => btn(page, "Order it").click());
  await sending(page, "the way back", () => laminate.check());

  await publish(served, page, 2, source("quartz"), "Quartz it is");
  await expect(laminate).toBeChecked();
  await reloadReady(page);
  await expect(laminate).toBeChecked();
  const state = JSON.parse(
    await runLeaf(["page", "state", served.pageDir], isolatedSession.env),
  ) as { state: { verb: string; detail: ActionDetail }[] };
  const held = Object.fromEntries(state.state.map((each) => [each.verb, each.detail]));
  expect(held["choose"]?.values).toEqual({ top: "quartz" });
  expect(held["tune"]?.values).toEqual({ top: "laminate" });
});

test("a script has the last word on what it works out", async ({ page, serve }) => {
  const source = (price: number) =>
    leafPage(
      "Order",
      `<h1>Order</h1><lf-playground id="order" label="How many?"><form id="order-form">
<label>Quantity <input type="number" name="qty" value="1"></label>
<label>Instead <input name="instead"></label><input type="hidden" name="total" value="">
<button>Order them</button></form></lf-playground><script>
  const { qty, instead, total } = document.getElementById("order-form").elements;
  const work = () => { total.value = String(qty.value * ${price}); };
  qty.addEventListener("input", () => { work(); if (instead.value) instead.value = ""; });
  work();
</script>`,
    );
  const served = await openLive(serve, page, source(10));
  const quantity = page.getByLabel("Quantity");
  const instead = page.getByLabel("Instead");
  const total = page.locator("[name=total]");
  await quantity.fill("3");
  await instead.fill("Two trays");
  await sending(page, "the order so far", () => page.keyboard.press("Tab"));
  const recorded = { qty: 3, instead: "Two trays", total: "30" };
  expect((await lastAction(served)).detail.values).toEqual(recorded);

  await saveSource(served, page, source(12));
  await expect(total).toHaveValue("36");
  await expect(quantity).toHaveValue("3");
  await expect(instead).toHaveValue("Two trays");
  await reloadReady(page);
  await expect(total).toHaveValue("36");
  await expect(instead).toHaveValue("Two trays");
  await sending(page, "the order", () => btn(page, "Order them").click());
  expect((await lastAction(served)).detail.values).toEqual({
    ...recorded,
    total: "36",
  });
});

test("what the user set by hand outlasts what a script makes of the rest", async ({
  context,
  page,
  serve,
}) => {
  const served = await openDoc(
    serve,
    page,
    "Trip",
    `<h1>Trip</h1><lf-playground id="trip" label="Where?"><form id="trip-form">
<label>Country <select name="country"><option>UK</option><option>France</option></select></label>
<label>City <select name="city"><option>London</option><option>Leeds</option></select></label>
<label>Note <input name="note" value="Dear London,"></label>
<input type="hidden" name="fare" value=""><input type="hidden" name="stops" value="[]">
<input type="hidden" name="days" value="1"><p id="days" style="inline-size: 100px; user-select: none">Days</p>
<button type="button" id="stop">Stop in Dijon</button><button>Go</button></form></lf-playground>
<script>
  const { country, city, note, fare, stops, days } =
    document.getElementById("trip-form").elements;
  const cities = { UK: ["London", "Leeds"], France: ["Paris", "Lyon"] };
  const put = (field, value) => {
    field.value = value;
    field.dispatchEvent(new Event("input", { bubbles: true }));
  };
  country.addEventListener("change", () => {
    city.replaceChildren(...cities[country.value].map((each) => new Option(each)));
    note.value = \`Dear \${city.value},\`;
    put(fare, "£90");
    put(stops, "[]");
  });
  document.getElementById("stop").addEventListener("click", () => put(stops, '["Dijon"]'));
  document.getElementById("days").addEventListener("pointermove", (event) => {
    if (event.buttons) put(days, String(Math.round(event.offsetX / 10)));
  });
</script>`,
  );
  const trip = {
    country: "France",
    city: "Lyon",
    // As the page started it, which the person writes again over the script's own.
    note: "Dear London,",
    fare: "£90",
    stops: '["Dijon"]',
    days: "4",
  };
  // As a person picks from a list, by an option's first letter.
  const choose = async (list: string, letter: string) => {
    await page.getByLabel(list).focus();
    await page.keyboard.press(letter);
  };
  const drag = async (to: number) => {
    const { x, y } = (await page.locator("#days").boundingBox())!;
    await page.mouse.move(x + 10, y + 5);
    await page.mouse.down();
    await page.mouse.move(x + to, y + 5);
    await page.mouse.up();
  };
  await drag(40);
  await choose("Country", "f");
  await choose("City", "l");
  await btn(page, "Stop in Dijon").click();
  for (const words of ["Dear all,", trip.note])
    await page.getByLabel("Note").fill(words);
  await sending(page, "the note", () => page.keyboard.press("Tab"));
  expect((await lastAction(served)).detail).toEqual({
    values: trip,
    scripted: ["fare"],
  });

  const shows = async (at: Page) =>
    expect
      .poll(() =>
        at
          .locator("#trip-form")
          .evaluate((form: HTMLFormElement) => Object.fromEntries(new FormData(form))),
      )
      .toEqual(trip);
  await test.step("on another device", async () =>
    shows(await openPage(await context.newPage(), served.url)));
  await test.step("after a reload, and values that arrive late", async () => {
    await reloadReady(page);
    await shows(page);
    const arrives = (says: boolean) =>
      page.getByLabel("Note").evaluate((note: HTMLInputElement, says) => {
        note.value = "Dear customer,";
        if (says) note.dispatchEvent(new Event("input", { bubbles: true }));
      }, says);
    // Going into a field and out of it asks nothing of the page's scripts.
    await page.getByLabel("Note").click();
    await page.keyboard.press("Tab");
    await arrives(true);
    await shows(page);
    await arrives(false);
    await drag(70);
    await sending(page, "the trip", () => btn(page, "Go").click());
    expect((await lastAction(served)).detail.values).toEqual({ ...trip, days: "7" });
  });
});

test("a field starts where a script leaves it and is the user's once set", async ({
  page,
  serve,
}) => {
  const cases = [
    { id: "classic-sent", script: "<script>", sends: true },
    { id: "classic-reset", script: "<script>", sends: false },
    { id: "module-sent", script: '<script type="module">', sends: true },
    { id: "module-reset", script: '<script type="module">', sends: false },
  ];
  const source = leafPage(
    "Vans",
    `<h1>Vans</h1>${cases
      .map(
        ({
          id,
          script,
        }) => `<lf-playground id="${id}" label="Which van?"><form id="${id}-form">
<label>Packers <input type="number" name="packers"></label>
<label><input type="checkbox" name="lift"> Tail lift</label>
<label>Note <input name="note"></label>
<output name="summary">Book <output for="packers"></output> packers, with the tail lift
<output for="lift"></output>.</output>
<button>Book it</button><button type="reset">Reset</button></form>
<p class="cost"></p></lf-playground>${script}{
  const form = document.getElementById("${id}-form");
  const { packers, lift } = form.elements;
  packers.addEventListener("input", () => {
    document.querySelector("#${id} .cost").textContent = \`£\${packers.value * 100}\`;
  });
  packers.value = 5;
  packers.dispatchEvent(new Event("input", { bubbles: true }));
  lift.checked = true;
}</script>`,
      )
      .join("")}`,
  );
  const served = await openLive(serve, page, source);
  const van = ({ id }: (typeof cases)[number]) => {
    const form = page.locator(`#${id}`);
    return {
      form,
      packers: form.getByLabel("Packers"),
      lift: form.getByLabel("Tail lift"),
      note: form.getByLabel("Note"),
    };
  };
  const shows = async (
    each: (typeof cases)[number],
    number: string,
    ticked: boolean,
    words: string,
    cost: string,
  ) => {
    const { form, packers, lift } = van(each);
    await expect(packers).toHaveValue(number);
    await expect(lift).toBeChecked({ checked: ticked });
    await expect(form.locator("output[name=summary]")).toContainText(words);
    await expect(form.locator(".cost")).toHaveText(cost);
  };
  const eachCase = async (
    when: string,
    check: (each: (typeof cases)[number]) => Promise<void>,
  ) => {
    for (const each of cases) await test.step(`${each.id}, ${when}`, () => check(each));
  };

  const filled = ["5", true, "Book 5 packers, with the tail lift on.", "£500"] as const;
  const theirs = { packers: null, lift: false };
  await eachCase("as the page opens", (each) => shows(each, ...filled));
  await publish(
    served,
    page,
    2,
    source.replace("<h1>Vans<", "<h1>The vans<"),
    "Titled",
  );
  await eachCase("once a version lands", async (each) => {
    const { form, packers, lift } = van(each);
    await shows(each, ...filled);
    if (each.sends) {
      await sending(page, "script form", () => btn(form, "Book it").click());
      const sent = (await lastAction(served)).detail;
      expect(sent.values).toEqual({ packers: 5, lift: true, note: "" });
      expect(sent.changed).toEqual([]);
    }
    await sending(page, "no lift", () => lift.uncheck());
    await packers.fill("");
    await sending(page, "no packers", () => packers.press("Tab"));
    expect((await lastAction(served)).detail.values).toEqual(theirs);
  });
  await reloadReady(page);
  await eachCase("after a reload", async (each) => {
    const { form, note } = van(each);
    await shows(each, "", false, "packers, with the tail lift off.", "£0");
    await note.fill("Side door");
    await sending(page, "the note", () => note.press("Tab"));
    expect((await lastAction(served)).detail.values).toEqual({
      ...theirs,
      note: "Side door",
    });
    if (!each.sends) {
      await sending(page, "the reset", () => btn(form, "Reset", true).click());
      await shows(each, ...filled);
      expect((await lastAction(served)).detail.values).toEqual({});
    }
  });
});

test("a script that resets a form at load leaves what the user set, sent or not", async ({
  page,
  serve,
}) => {
  const ids = ["sent", "unsent"] as const;
  const served = await openLiveDoc(
    serve,
    page,
    "Vans",
    `<h1>Vans</h1>${ids
      .map(
        (id) => `<lf-playground id="${id}" label="Which van?"><form>
<label>Packers <input type="number" name="packers" value="4"></label>
<label>Note <input name="note"></label>
<button>Book it</button><button type="reset">Reset</button></form></lf-playground>`,
      )
      .join("")}
<script>for (const form of document.querySelectorAll("lf-playground form")) form.reset();</script>`,
  );
  const packers = (id: string) => page.locator(`#${id}`).getByLabel("Packers");
  const note = (id: string) => page.locator(`#${id}`).getByLabel("Note");
  for (const id of ids) {
    await packers(id).fill("9");
    await note(id).fill("Side door");
    await sending(page, "both settings", () => note(id).press("Tab"));
  }
  await sending(page, "the form", () => btn(page.locator("#sent"), "Book it").click());
  const before = await actions(served);
  for (let pass = 0; pass < 2; pass += 1) {
    await reloadReady(page);
    for (const id of ids)
      await test.step(`${id}, after reload ${pass + 1}`, async () => {
        await expect(packers(id)).toHaveValue("9");
        await expect(note(id)).toHaveValue("Side door");
      });
  }
  await roundTrip(page);
  expect(await actions(served)).toEqual(before);
  for (const id of ids)
    await sending(page, "the reset", () => page.locator(`#${id} [type=reset]`).click());
  await expect(packers("unsent")).toHaveValue("4");
  expect(await lastValues(served)).toEqual([{}]);
});

test("a new script's value fills only what the user left alone", async ({
  page,
  serve,
}) => {
  const source = (packers: number, boxes: number) =>
    leafPage(
      "Van",
      `<h1>Van</h1><lf-playground id="van" label="Which van?"><form id="van-form">
<label>Packers <input type="number" name="packers"></label>
<label>Boxes <input type="number" name="boxes"></label>
<label><input type="checkbox" name="lift"> Tail lift</label>
<button>Book it</button></form></lf-playground><script>
  const { packers, boxes, lift } = document.getElementById("van-form").elements;
  packers.value = ${packers};
  boxes.value = ${boxes};
  lift.checked = true;
</script>`,
    );
  const served = await openLive(serve, page, source(5, 20));
  const packers = page.getByLabel("Packers");
  const boxes = page.getByLabel("Boxes");
  const lift = page.getByLabel("Tail lift");
  await packers.fill("3");
  await sending(page, "the form", () => btn(page, "Book it").click());
  expect((await lastAction(served)).detail.values).toEqual({
    packers: 3,
    boxes: 20,
    lift: true,
  });
  await sending(page, "no lift", () => lift.uncheck());
  await publish(served, page, 2, source(8, 30), "More to move");
  for (let pass = 0; pass < 2; pass += 1) {
    await waitUntilReady(page);
    await expect(packers).toHaveValue("3");
    await expect(lift).not.toBeChecked();
    await expect(boxes).toHaveValue("30");
    await page.reload();
  }
  await waitUntilReady(page);
  expect((await lastAction(served)).detail.values).toEqual({
    packers: 3,
    lift: false,
  });
});

/** A form that one of the page's scripts fills as it loads, before another arrives,
 *  which runs `late`. */
function serveSlowVan(serve: ServeFixture, late = ""): Promise<ServedPage> {
  return serve(
    leafPage(
      "Van",
      `<h1>Van</h1><lf-playground id="van" label="Which van?"><form id="van-form">
<label>Packers <input type="number" name="packers"></label>
<label>Note <input name="note"></label>
<label><input type="checkbox" name="lift"> Tail lift</label>
<output name="summary">Book <output for="packers"></output> packers.</output>
<button>Book it</button><button type="reset">Reset</button></form></lf-playground>
<script>
  const { packers } = document.getElementById("van-form").elements;
  packers.value = 5;
  packers.dispatchEvent(new Event("input", { bubbles: true }));
</script><script src="page/held.js"></script>`,
    ),
    { files: { "page/held.js": late } },
  );
}

test(
  "words typed while a page script loads are the user's",
  {
    tag: "@firefox",
  },
  async ({ page, serve }) => {
    const served = await serveSlowVan(
      serve,
      'document.querySelector("[name=note]").value = "None";',
    );
    await openPage(page, served.baseUrl);
    const note = page.getByLabel("Note");
    const packers = page.getByLabel("Packers");
    await page.route("**/api/event", refuse);
    await note.fill("Side door");
    await holdRoutes(page, "**/held.js", async (held) => {
      await Promise.all([held, page.reload({ waitUntil: "commit" })]);
      await expect(packers).toHaveValue("5");
      await expect(note).toHaveValue("Side door");
      await page.unroute("**/api/event", refuse);
      await note.fill("Back gate");
      await note.press("Tab");
      await expect
        .poll(() => lastValues(served), {
          message: "the later words were never saved alone",
        })
        .toEqual([{ note: "Back gate" }]);
    });
    await waitUntilReady(page);
    await expect(note).toHaveValue("Back gate");
    await expect(page.locator("output[name=summary]")).toContainText("Book 5 packers.");
    await sending(page, "the lift", () => page.getByLabel("Tail lift").check());
    expect(await lastValues(served)).toEqual([{ note: "Back gate", lift: true }]);
    await sending(page, "the reset", () => btn(page, "Reset", true).click());
    await expect(packers).toHaveValue("5");
    await expect(note).toHaveValue("None");
    expect(await lastValues(served)).toEqual([{}]);
  },
);

for (const reloads of ["after", "before"] as const) {
  test(`a setting undone before the server has it stays undone, reloading ${reloads} the answer`, async ({
    page,
    serve,
  }) => {
    const served = await openDoc(
      serve,
      page,
      "Van",
      `<lf-playground id="van" label="Which van?"><form id="van-form">
<button type="button" id="side" commandfor="van" command="--set" value="note=Side%20door">Side door</button>
<label>Note <input name="note" value="Front"></label>
<button>Book it</button></form></lf-playground>`,
    );
    const note = page.getByLabel("Note");
    const kinds = async () => (await served.readEvents()).map((each) => each.kind);
    const pressAndUndo = async () => {
      await btn(page, "Side door").click();
      await expect(note).toHaveValue("Side door");
      await keyboardInPage.waitFor("undoOffered", page, [true]);
      await page.keyboard.press("ControlOrMeta+z");
      await expect(note).toHaveValue("Front");
    };
    if (reloads === "after") {
      await holdRoutes(page, "**/api/event", pressAndUndo);
      await expect.poll(async () => (await kinds()).at(-1)).toBe("undo");
    } else {
      await page.route("**/api/event", refuse);
      await pressAndUndo();
    }
    const before = await kinds();
    await page.unroute("**/api/event", refuse);
    await reloadReady(page);
    await expect(note).toHaveValue("Front");
    // Whatever the page still held as the user's would be recorded once they pause.
    await note.fill("Back gate");
    await expect.poll(() => lastValues(served)).toEqual([{ note: "Back gate" }]);
    expect(await kinds()).toEqual([...before, "action"]);
  });
}

for (const fails of ["hangs", "throws", "is missing"] as const) {
  test(`a page script that fails leaves the form working (${fails})`, async ({
    page,
    serve,
  }) => {
    const served = await serveSlowVan(serve);
    await openPage(page, served.baseUrl);
    const note = page.getByLabel("Note");
    const lift = page.getByLabel("Tail lift");
    await note.fill("Side door");
    await sending(page, "the note", () => note.press("Tab"));

    const unanswered: Route[] = [];
    const failRoute = async (route: Route) => {
      if (fails === "throws") {
        await route.fulfill({
          contentType: "text/javascript",
          body: "throw new Error('no')",
        });
      } else if (fails === "is missing") {
        await route.fulfill({ status: 404, body: "" });
      } else {
        unanswered.push(route);
      }
    };

    const verbs = async () => (await actions(served)).map((each) => each.verb);
    const disposable = await page.route("**/held.js", failRoute);
    try {
      await page.reload({ waitUntil: "commit" });
      await expect(note).toHaveValue("Side door");
      await expect(page.getByLabel("Packers")).toHaveValue("5");
      await lift.check();
      await expect
        .poll(verbs, { message: "the lift was never saved" })
        .toEqual(["tune", "tune"]);
      await btn(page, "Book it").click();
      await expect
        .poll(verbs, { message: "it was never sent" })
        .toEqual(["tune", "tune", "choose"]);
      expect(await lastValues(served)).toEqual([
        { packers: 5, note: "Side door", lift: true },
      ]);
    } finally {
      // Firefox reports a script that never came, once the test has ended.
      for (const route of unanswered.splice(0)) {
        await route
          .fulfill({ contentType: "text/javascript", body: "" })
          .catch(() => {});
      }
      await disposable.dispose();
    }
    takeBrowserErrors(page);
  });
}

test(
  "settings put back elsewhere while the page loads end on what they started on",
  { tag: ["@firefox", "@webkit"] },
  async ({ page, serve }) => {
    const served = await serveSlowVan(serve);
    await openPage(page, served.baseUrl);
    const lift = page.getByLabel("Tail lift");
    // Markup leaves this empty, and an inline script starts it on 5.
    const packers = page.getByLabel("Packers");
    await sending(page, "the settings", async () => {
      await packers.fill("8");
      await lift.check();
    });
    expect(await lastValues(served)).toEqual([{ packers: 8, lift: true }]);
    // The playground starts once the page's scripts have run.
    await holdRoutes(page, "**/held.js", async (held) => {
      await Promise.all([held, page.reload({ waitUntil: "commit" })]);
      await expect(lift).toBeChecked();
      const body = page.locator("body");
      await expect(body).toHaveAttribute("data-lf-reading", /./);
      const before = (await body.getAttribute("data-lf-reading"))!;
      await served.postEvent({
        kind: "action",
        revision: 1,
        widget: "van",
        verb: "tune",
        detail: { values: {} },
      });
      await expect(body).not.toHaveAttribute("data-lf-reading", before);
    });
    await waitUntilReady(page);
    await expect(lift).not.toBeChecked();
    await expect(packers).toHaveValue("5");
    await packers.fill("6");
    await btn(page, "Reset").click();
    await expect(packers).toHaveValue("5");
  },
);

test("words added or sent while a page script loads keep what the form shows", async ({
  page,
  serve,
}) => {
  const served = await serveSlowVan(serve);
  await openPage(page, served.baseUrl);
  const note = page.getByLabel("Note");
  await note.fill("Side door");
  await sending(page, "the note", () => note.press("Tab"));

  await test.step("appending to a saved note while a script loads", async () => {
    await holdRoutes(page, "**/held.js", async (held) => {
      await Promise.all([held, page.reload({ waitUntil: "commit" })]);
      await expect(note).toHaveValue("Side door");
      await note.press(LINE_END);
      await note.pressSequentially(", by noon");
    });
    await waitUntilReady(page);
    await expect(note).toHaveValue("Side door, by noon");
    await note.press("Tab");
    await expect
      .poll(() => lastValues(served), { message: "the added words were never saved" })
      .toEqual([{ note: "Side door, by noon" }]);
  });

  await test.step("sending the form while a script loads", async () => {
    const sent = { packers: 5, note: "Side door, by noon", lift: false };
    await holdRoutes(page, "**/held.js", async (held) => {
      await Promise.all([held, page.reload({ waitUntil: "commit" })]);
      await expect(page.getByLabel("Packers")).toHaveValue("5");
      await btn(page, "Book it").click();
      await expect
        .poll(() => lastValues(served), {
          message: "what the form showed was never sent",
        })
        .toEqual([sent]);
      await expect(note).toHaveValue("Side door, by noon");
    });
    await waitUntilReady(page);
    await expect(btn(page, "Book it")).toHaveAttribute("title", SENT);
    const detail = (await lastAction(served)).detail;
    expect([detail.changed, detail.says?.["summary"]]).toEqual([
      ["note"],
      "Book 5 packers.",
    ]);
  });
});

test("a change from another tab leaves the words being typed", async ({
  context,
  serve,
}) => {
  const served = await serve(
    leafPage(
      "Order",
      `<h1>Order</h1><lf-playground id="order" label="How many?"><form id="order-form">
<label>Quantity <input type="number" name="qty" value="1"></label>
<label>Instead <input name="instead"></label>
<button>Order them</button></form></lf-playground><script>
  const { qty, instead } = document.getElementById("order-form").elements;
  qty.addEventListener("input", () => { if (instead.value) instead.value = ""; });
</script>`,
    ),
  );
  await context.clock.install();
  const first = await openPage(await context.newPage(), served.url);
  const other = await openPage(await context.newPage(), served.url);
  const instead = first.getByLabel("Instead");
  const quantity = first.getByLabel("Quantity");
  // The note saves a second after its last letter. The clock all but stands until this
  // tab has the quantity, since a save made without it would put the quantity back.
  await context.clock.pauseAt(Date.now() + 1_000);
  await instead.pressSequentially("Two trays");
  for (let i = 0; i < 5; i += 1) await first.keyboard.press("ArrowLeft");
  await other.getByLabel("Quantity").fill("3");
  const beforeSends = (await readTraffic(other)).sends;
  await other.keyboard.press("Tab");
  await expect
    .poll(async () => (await readTraffic(other)).sends)
    .toBeGreaterThan(beforeSends);
  await expect.poll(async () => (await readTraffic(other)).answered).toBe(true);
  await expect
    .poll(
      async () => {
        await first.clock.runFor(1);
        return quantity.inputValue();
      },
      { message: "this tab never showed the other's quantity" },
    )
    .toBe("3");
  await context.clock.resume();
  await expect(instead).toHaveValue("Two trays");
  await first.keyboard.type("big ");
  await expect(instead).toHaveValue("Two big trays");
});

test("a script may clear what the user picked as they press a preset", async ({
  page,
  serve,
}) => {
  const served = await openDoc(
    serve,
    page,
    "Trip",
    `<h1>Trip</h1><lf-playground id="trip" label="Where?"><form id="trip-form">
<label>Country <input name="country" value="France"></label>
<label>City <input name="city"></label>
<button id="japan" commandfor="trip" command="--set" value="country=Japan">Go to Japan</button>
<button>Go there</button></form></lf-playground><script>
  const { country, city } = document.getElementById("trip-form").elements;
  country.addEventListener("input", () => { if (city.value) city.value = ""; });
</script>`,
  );
  await page.getByLabel("City").fill("Paris");
  await btn(page, "Go to Japan").click();
  await expect(page.getByLabel("Country")).toHaveValue("Japan");
  await sending(page, "the trip", () => btn(page, "Go there").click());
  expect((await lastAction(served)).detail.values).toEqual({
    country: "Japan",
    city: "",
  });
});

test("a choice names the fields that differ from the page", async ({ page, serve }) => {
  const menu = (tart: string) => {
    const dishes = (
      [
        ["soup", " checked"],
        ["squid", " checked"],
        ["tart", tart],
      ] as const
    )
      .map(
        ([n, c]) =>
          `<label id="${n}"><input type="checkbox" name="${n}"${c}> ${n[0]!.toUpperCase()}${n.slice(1)}</label>`,
      )
      .join("");
    return leafPage(
      "Winter menu",
      `<lf-group id="menu-q"><h2 id="menu-h">Which dishes stay?</h2><lf-playground id="menu"><form>${dishes}
<fieldset id="cheese"><legend>Cheese</legend><label id="cheese-keep"><input type="radio" name="cheese" value="keep"> Keep</label><label id="cheese-drop"><input type="radio" name="cheese" value="drop"> Drop</label></fieldset>
<label id="covers">Covers <input name="covers"></label>
<button id="as-planned" commandfor="menu" command="--set" value="soup=true">Soup as planned</button>
<button>Send my menu</button></form><p>Preview</p><output name="summary">Print the menu.</output></lf-playground></lf-group>`,
    );
  };
  const served = await openLive(serve, page, menu(""));
  const pg = page.locator("#menu");
  const sent = async () => {
    await sending(page, "menu", () => btn(pg, "Send my menu").click());
    return (await lastAction(served)).detail;
  };
  const untouched = await sent();
  expect(untouched.changed).toEqual([]);
  expect(untouched.values["cheese"]).toBeNull();
  await page.getByRole("checkbox", { name: "Soup" }).click();
  expect((await sent()).changed).toEqual(["soup"]);
  await page.getByRole("checkbox", { name: "Tart" }).click();
  expect((await sent()).changed).toEqual(["soup", "tart"]);
  await btn(pg, "Soup as planned", true).click();
  expect((await sent()).changed).toEqual(["tart"]);
  // The agent takes the user's answer into the page, so it is the page's value now.
  await saveSource(served, page, menu(" checked"));
  await expect(page.locator("#tart input[checked]")).toBeAttached();
  await page.locator("#cheese-keep").click();
  expect((await sent()).changed).toEqual(["cheese"]);
});

test("a page reports a preview that cannot draw an edit", async ({ page, serve }) => {
  const served = await openServed(serve, page, FILTERS_PAGE);
  const field = page.getByRole("textbox", { name: "Region filter" });
  const output = page.locator("#query-config output[name=summary]");
  await expect(output).toHaveText("Implement checkout alerts for region eu-west-1.");
  await sending(page, "draw failure", () => field.fill("broken-region"));
  await expect(output).toHaveText(
    "Implement checkout alerts for region broken-region.",
  );
  const failure = "The query preview cannot draw broken-region";
  expect(
    (await served.readEvents()).some(
      (event) =>
        event.kind === "error" &&
        typeof event["text"] === "string" &&
        event["text"].includes(failure),
    ),
  ).toBe(true);
  // The browser reports the uncaught failure, and Leaf reports it to the agent.
  const seen: ReturnType<typeof takeBrowserErrors> = [];
  await expect
    .poll(() => {
      seen.push(...takeBrowserErrors(page));
      return seen.length;
    })
    .toBeGreaterThanOrEqual(2);
  expect(seen).toHaveLength(2);
  for (const problem of seen) {
    expect(String(problem.values["text"] ?? "").split("\n")[0]).toContain(failure);
  }
});

test("an artifact that changes height leaves the stage where it stands", async ({
  page,
  serve,
}) => {
  await openDoc(
    serve,
    page,
    "Stage",
    `<lf-group id="stage-ask" label="Choose a density"><h1 id="stage-ask-h">Choose a density</h1>
<lf-playground id="stage-playground" controls="top"><form>
<label id="rows">Rows <input type="range" name="rows" min="1" max="8" value="4" /></label>
<fieldset id="mode"><legend>Mode</legend><label id="mode-a"><input type="radio" name="mode" value="a" checked> A</label><label id="mode-b"><input type="radio" name="mode" value="b"> B</label></fieldset>
<button>Use these settings</button></form><div id="first">First</div><div id="artifact" style="height: 200px">Artifact</div>
<output name="summary">Use the chosen density.</output></lf-playground></lf-group>`,
    { layout: "workspace" },
  );
  await resized(page, 1280, 900);
  const first = page.locator("#first");
  const before = (await boxOf(first)).y;
  await page.locator("#artifact").evaluate((n) => {
    (n as HTMLElement).style.height = "40px";
  });
  expect((await boxOf(first)).y).toBe(before);
});

test("a recorded setting leaves the preview beside the rail where it stands", async ({
  page,
  serve,
}) => {
  await openDoc(
    serve,
    page,
    "Rail",
    `<h1>Rail</h1><lf-playground id="rail" label="How many rows?" controls="rail" data-width="available">
<form><label>Rows <input type="range" name="rows" max="8" value="4"></label>
<button>Use these settings</button></form>
<div id="first">First</div><div id="second">Second</div></lf-playground>`,
  );
  await resized(page, 1280, 900);
  const words = page.locator("#rail > .lf-quiet");
  const tops = async () => [
    (await boxOf(page.locator("#rail > form"))).y,
    (await boxOf(page.locator("#first"))).y,
  ];
  await expect(words).toHaveCount(0);
  const before = await tops();
  expect(before[0]).toBe(before[1]);
  const first = await boxOf(page.locator("#first"));
  const second = await boxOf(page.locator("#second"));
  expect(second.y).toBeGreaterThan(first.y + first.height);
  await sending(page, "the setting", async () => {
    await page.getByLabel("Rows", { exact: true }).press("ArrowRight");
    await page.getByLabel("Rows", { exact: true }).blur();
  });
  await expect(words).toHaveCount(1);
  expect(await tops()).toEqual(before);
  await reloadReady(page);
  await expect(words).toHaveCount(1);
  expect(await tops()).toEqual(before);
});

test("built code reader design comment keeps its identity after revision", async ({
  page,
  serve,
}) => {
  const served = await serve.authored("code-comparison");
  const html = fs.readFileSync(path.join(served.pageDir, "index.html"), "utf8");
  await openPage(page, served.baseUrl);
  await page.getByRole("tab", { name: "Comment on the code" }).click();
  await page.locator("#target-reader-heading").scrollIntoViewIfNeeded();
  await page.keyboard.press("l");
  await page.locator("#target-reader-heading").click();
  const field = page.locator(".lf-response-control");
  await writeField(field, "Keep the heading aligned with the reader's first line.");
  const send = page.locator(".lf-anchored-comment-box .lf-compose-submit");
  // Over the draft's words, Send takes a press only after the pointer rests
  // in its corner. Move there before click's actionability check.
  const corner = await boxOf(send);
  await page.mouse.move(corner.x + corner.width / 2, corner.y + corner.height / 2);
  await expect(
    page.locator(".lf-anchored-comment-box .lf-compose-field"),
  ).toHaveAttribute("data-lf-send-armed", "");
  await sending(page, "design comment", () => send.click());
  const events = await served.readEvents();
  const event = [...events].reverse().find((e) => e.kind === "comment")!;
  expect(event["about"]).toBe("design");
  expect(event["anchor"]).toEqual({ element: "target-reader-heading" });
  expect(events.filter((e) => e.kind === "action")).toEqual([]);
  const revised = html.replace("Code sample", "Revised reader treatment");
  await publish(served, page, 2, revised, "Align the reader treatment");
  await expect(page.locator("#target-reader-heading")).toHaveText(
    "Revised reader treatment",
  );
  const head = (await openPanelThread(page, String(event["id"]))).locator(
    ".lf-thread-quote-head",
  );
  await expect(head).toContainText("target-reader-heading");
  await expect(head).not.toHaveAttribute("data-lf-detached", "");
});

test("a press in flight reads as sent, and a second one leaves it so", async ({
  page,
  serve,
}) => {
  const served = await openServed(serve, page, PLAYGROUND_PAGE);
  const choose = page.locator("#card-playground [data-lf-playground-submit]");
  await holdRoutes(page, "**/api/event", async (held) => {
    await Promise.all([held, choose.press("Enter")]);
    await expect(choose).toHaveAttribute("aria-pressed", "true");
    await expect(choose).toBeFocused();
    await choose.press("Enter");
    await expect(choose).toHaveAttribute("aria-pressed", "true");
  });
  await roundTrip(page);
  await choose.click();
  await roundTrip(page);
  await expect(choose).toHaveAttribute("aria-pressed", "true");
  expect((await actions(served)).map((e) => e.verb)).toEqual(["choose"]);
});

test("a playground's fields wear Leaf's border on a page without a theme", async ({
  page,
  serve,
}) => {
  const served = await serve(
    leafPage(
      "Badge",
      `<h1>Badge</h1><lf-playground id="badge" label="Which badge?" controls="top"><form>
<select name="tone" aria-label="Tone"><option>Green</option></select>
<input name="words" aria-label="Words">
<input type="number" name="size" aria-label="Size">
<textarea name="notes" aria-label="Notes"></textarea>
<input name="off" aria-label="Off" disabled>
<input type="button" value="Shuffle"><button>Use this</button></form></lf-playground>`,
    ),
    { reading: false, packages: ["default", "playground"] },
  );
  await openPage(page, served.url);
  const faces = await page.locator("#badge > form").evaluate((form) => {
    const face = (element: Element) => {
      const { borderTopWidth, borderTopStyle, borderTopColor, borderRadius } =
        getComputedStyle(element);
      return [borderTopWidth, borderTopStyle, borderTopColor, borderRadius].join(" ");
    };
    const plain = document.createElement("div");
    plain.style.cssText =
      "border: 1px solid var(--lf-border); border-radius: var(--lf-r)";
    form.append(plain);
    const wearing = [...form.querySelectorAll("input, select, textarea")]
      .filter((field) => face(field) === face(plain))
      .map((field) => field.getAttribute("name") ?? field.getAttribute("type"));
    plain.remove();
    return wearing;
  });
  expect(faces).toEqual(["tone", "words", "size", "notes", "off"]);
  await expect(page.getByLabel("Off")).toHaveCSS("opacity", "0.5");
  // Its text box is as wide as its `cols`, give or take how a system rounds a digit's
  // width, and as tall as its `rows` inside that border.
  const notes = page.getByLabel("Notes");
  const box = () =>
    notes.evaluate((el) => [el.clientWidth, el.clientHeight, el.scrollHeight]);
  const empty = await box();
  await notes.fill(`${"0".repeat(19)}\n${"0".repeat(19)}`);
  expect(await box()).toEqual(empty);
});

test("playgrounds keep their own radios from the first paint", async ({
  page,
  serve,
}) => {
  const mk = (id: string, checked: string) => {
    const radios = ["a", "b"]
      .map(
        (v) =>
          `<label id="${id}-${v}"><input type="radio" name="mode" value="${v}"${v === checked ? " checked" : ""}> ${v}</label>`,
      )
      .join("");
    return `<lf-group id="${id}-q" label="Which mode?"><lf-playground id="${id}" controls="top"><form><fieldset><legend>Mode</legend>${radios}</fieldset><label id="${id}-kept"><input type="radio" name="kept" value="x" form="outer"> Kept apart</label><button>Use these settings</button></form><p>Preview</p><output name="summary" id="${id}-task">Use <output for="mode"></output>.</output></lf-playground></lf-group>`;
  };
  await openDoc(
    serve,
    page,
    "Two playgrounds",
    `<form id="outer"></form>${mk("first", "a")}${mk("second", "b")}`,
  );
  for (const [id, checked] of [
    ["first", "a"],
    ["second", "b"],
  ] as const) {
    await expect(page.locator(`#${id}-${checked} input`)).toBeChecked();
    await expect(page.locator(`#${id}-task`)).toHaveText(`Use ${checked}.`);
    expect(await fieldValues(page.locator(`#${id}`))).toEqual({ mode: checked });
  }
  // The user picks by the choice's words, which stand over the radio in Firefox.
  await page.locator("#second-a").click();
  await expect(page.locator("#second-a input")).toBeChecked();
  await expect(page.locator("#first-a input")).toBeChecked();
  expect(await fieldValues(page.locator("#first"))).toEqual({ mode: "a" });
  expect(await fieldValues(page.locator("#second"))).toEqual({ mode: "a" });
});

test("reset and a preset rewrite the fields they set", async ({ page, serve }) => {
  await openDoc(
    serve,
    page,
    "Number and colour",
    `<lf-group id="tuned-q" label="Which number and colour?"><lf-playground id="tuned" controls="top"><form>
<button id="preset-plum" commandfor="tuned" command="--set" value="accent=#8b4a5f">Plum</button>
<label id="count">Count <input type="number" name="count" value="5"></label>
<label id="accent">Accent <input type="color" name="accent" value="#4f766f"></label>
<button type="reset">Reset</button><button>Use these settings</button></form><p>Preview</p>
<output name="summary">Use <output for="count"></output>.</output></lf-playground></lf-group>`,
  );
  const pg = page.locator("#tuned");
  const count = pg.getByRole("spinbutton", { name: "Count" });
  await count.fill("");
  await btn(pg, "Reset", true).click();
  await expect(count).toHaveValue("5");
  const plum = btn(pg, "Plum", true);
  const accent = pg.getByLabel("Accent", { exact: true });
  await plum.click();
  await expect(accent).toHaveValue("#8b4a5f");
  expect(await fieldValues(pg)).toEqual({ count: 5, accent: "#8b4a5f" });

  await accent.fill("#123456");
  await plum.dblclick();
  await expect(accent).toHaveValue("#8b4a5f");
  await undo(page);
  await expect(accent).toHaveValue("#123456");
  await plum.focus();
  for (let i = 0; i < 4; i += 1) await page.keyboard.down("Enter");
  await page.keyboard.up("Enter");
  await expect(accent).toHaveValue("#8b4a5f");
  await undo(page);
  await expect(accent).toHaveValue("#123456");
});

test("a preset under the pointer or the keys fades all it leaves out", async ({
  page,
  serve,
}) => {
  const placed = ["top", "rail"] as const;
  await openDoc(
    serve,
    page,
    "Preset marks",
    placed
      .map(
        (
          controls,
        ) => `<lf-group id="${controls}-q" label="Which tone?"><lf-playground id="${controls}" controls="${controls}"><form>
<button id="${controls}-loud" commandfor="${controls}" command="--set" value="size=large&amp;weight=light&amp;caps=true">Loud</button>
<fieldset><legend>Size</legend><label><input type="radio" name="size" value="small" checked> Small</label><label><input type="radio" name="size" value="large"> Large</label></fieldset>
<fieldset><legend>Weight</legend><label><input type="radio" name="weight" value="light" checked> Light</label><label><input type="radio" name="weight" value="bold"> Bold</label></fieldset>
<fieldset><legend>Face</legend><label><input type="radio" name="face" value="sans" checked> Sans</label><label><input type="radio" name="face" value="serif"> Serif</label></fieldset>
<label><input type="checkbox" name="caps"> Capitals</label><label><input type="checkbox" name="numbers" checked> Page numbers</label>
<div><label for="${controls}-gap">Gap</label><output for="gap"></output><input id="${controls}-gap" type="range" name="gap" min="1" max="9" value="4"></div>
<button id="${controls}-plain" commandfor="${controls}" command="--set" value="face=sans">Plain</button><button>Use these settings</button></form><p>Preview</p>
<output name="summary">Use <output for="size"></output>.</output></lf-playground></lf-group>`,
      )
      .join(""),
  );
  for (const controls of placed)
    await test.step(`controls ${controls}`, async () => {
      const pg = page.locator(`#${controls}`);
      const preset = btn(pg, "Loud", true);
      const readFaded = () =>
        pg.evaluate((root) =>
          [...root.querySelectorAll("form :is(legend, label, div > output)")]
            .filter((each) => {
              let at: Element | null = each;
              while (at && getComputedStyle(at).opacity === "1") at = at.parentElement;
              return at !== null;
            })
            .map((each) => each.textContent?.trim() ?? ""),
        );
      const leftOut = [
        "Small",
        "Bold",
        "Face",
        "Sans",
        "Serif",
        "Page numbers",
        "Gap",
        "4",
      ];
      await expect.poll(readFaded, { message: "on arrival" }).toEqual([]);
      await pg.evaluate((root) => {
        const words = [...root.querySelectorAll("form label")].find(
          (l) => l.textContent?.trim() === "Large",
        )?.lastChild;
        if (!words) throw new Error("missing Large text node");
        getSelection()?.setBaseAndExtent(words, 1, words, 6);
      });
      await preset.hover();
      await expect.poll(readFaded, { message: "pointer on Loud" }).toEqual(leftOut);
      expect(await page.evaluate(() => getSelection()?.toString())).toBe("Large");
      await page.mouse.move(0, 0);
      await expect.poll(readFaded, { message: "pointer left" }).toEqual([]);
      expect(await page.evaluate(() => getSelection()?.toString())).toBe("Large");
      await tabOnto(preset);
      await expect.poll(readFaded, { message: "Tab on Loud" }).toEqual(leftOut);
      await page.keyboard.press("Tab");
      await expect.poll(readFaded, { message: "Tab moved on" }).toEqual([]);
      await preset.click();
      await expect(pg.getByRole("radio", { name: "Large" })).toBeChecked();
      await expect(pg.getByRole("checkbox", { name: "Capitals" })).toBeChecked();
      await expect.poll(readFaded, { message: "after Loud applied" }).toEqual(leftOut);
      // Pressing the next preset takes focus from the last one, and leaves the fade.
      await btn(pg, "Plain", true).click();
      await expect
        .poll(readFaded, { message: "after Plain applied" })
        .toEqual([
          "Size",
          "Small",
          "Large",
          "Weight",
          "Light",
          "Bold",
          "Serif",
          "Capitals",
          "Page numbers",
          "Gap",
          "4",
        ]);
    });
});

test("a playground field written in the preview stands beside its item", async ({
  page,
  serve,
}) => {
  const served = await openExample(serve, page, "alert-thresholds");
  const playground = page.locator("#alert-playground");
  const latency = page.locator("#alert-latency-settings");
  const evidence = await boxOf(page.locator("#alert-latency-evidence"));
  const settings = await boxOf(latency);
  expect(settings.x).toBeGreaterThan(evidence.x + evidence.width - 1);
  expect(Math.abs(settings.y - evidence.y)).toBeLessThan(1);

  await latency.getByRole("radio", { name: "over 1,200 ms" }).click();
  await latency.getByRole("radio", { name: "Ticket" }).click();
  const values = await fieldValues(playground);
  expect(values["latency-threshold"]).toBe("1200ms");
  expect(values["latency-route"]).toBe("ticket");
  expect(values["budget"]).toBe(10);
  await expect(page.locator("#alert-latency-replay tr.chosen th")).toHaveText(
    "over 1,200 ms",
  );
  await expect(page.locator('[data-total="oncall"] strong')).toHaveText("18");
  await expect(page.locator("#alert-instruction")).toContainText(
    "payments-p99-latency over 1200ms, route ticket",
  );

  // A press on a control in the preview takes focus as any control's does, so the
  // keyboard goes on from the control last pressed rather than an earlier one.
  const rate = page.locator("#alert-rate-settings");
  await rate.getByRole("radio", { name: "over 2%" }).click();
  await latency.getByRole("radio", { name: "Page" }).click();
  await page.keyboard.press("ArrowRight");
  const updated = await fieldValues(playground);
  expect([updated["rate-threshold"], updated["latency-route"]]).toEqual([
    "2%",
    "ticket",
  ]);

  await sending(page, "the alert settings", () =>
    btn(playground, "Apply these settings").click(),
  );
  expect((await lastAction(served)).detail.values["latency-route"]).toBe("ticket");
});

test(
  "alert-thresholds keeps the live totals clear of the sticky bar",
  { tag: ["@firefox", "@webkit"] },
  async ({ page, serve }) => {
    await openExample(serve, page, "alert-thresholds");
    const totals = page.locator(".alert-totals");
    const budgetOut = page.locator("#alert-budget output");
    await expect(budgetOut).toHaveText("10");
    await page.locator("#alert-budget input").evaluate((el: HTMLInputElement) => {
      el.value = "15";
      el.dispatchEvent(new Event("input", { bubbles: true }));
    });
    await expect(budgetOut).toHaveText("15");

    for (const [width, height] of [
      [1440, 900],
      [690, 686],
      [402, 714],
    ] as const) {
      await resized(page, width, height);
      await page.locator("#alert-webhooks").scrollIntoViewIfNeeded();
      await page.evaluate(() => window.scrollBy(0, 200));
      await scrollSettled(page);
      expect(await isUncovered(totals), `${width}x${height}`).toBe(true);
    }

    // In a short landscape viewport, the combined band stays unpinned so it does not
    // fill the screen.
    await resized(page, 754, 332);
    expect(
      await page
        .locator(".alert-sticky")
        .evaluate((el) => getComputedStyle(el).position),
    ).toBe("static");
  },
);

test("a preset sets data a page script draws as one gesture", async ({
  page,
  serve,
}) => {
  const served = await openExample(serve, page, "shadow-scale");
  const playground = page.locator("#shadow-playground");
  const soft = btn(playground, "Soft", true);
  const deep = btn(playground, "Deep", true);
  const flat = btn(playground, "Flat", true);
  const layers = playground.locator("#layer-count");
  const scale = async () => {
    const { resting, raised, overlay } = await fieldValues(playground);
    return { resting, raised, overlay };
  };
  await expect(soft).toHaveAttribute("aria-pressed", "true");
  await expect(layers).toHaveText("3 of 4");
  const softScale = await scale();

  const tunes = async () =>
    (await actions(served))
      .filter((e) => e.verb === "tune")
      .map((e) => e.detail.values);

  await deep.click();
  await expect(deep).toHaveAttribute("aria-pressed", "true");
  await expect(soft).toHaveAttribute("aria-pressed", "false");
  await expect(layers).toHaveText("2 of 4");
  await expect
    .poll(async () => (await tunes()).length, { message: "Deep never recorded" })
    .toBe(1);
  const deepScale = await scale();
  expect((await tunes())[0]).toEqual(deepScale);

  await flat.focus();
  await page.keyboard.press("Enter");
  await expect(flat).toHaveAttribute("aria-pressed", "true");
  await expect(layers).toHaveText("1 of 4");
  await expect
    .poll(async () => (await tunes()).length, { message: "Flat never recorded" })
    .toBe(2);

  await undo(page);
  await expect(deep).toHaveAttribute("aria-pressed", "true");
  expect(await scale()).toEqual(deepScale);
  await undo(page);
  await expect(soft).toHaveAttribute("aria-pressed", "true");
  await expect(layers).toHaveText("3 of 4");
  expect(await scale()).toEqual(softScale);

  // The key press that adds the last layer the scale allows leaves focus on Add
  // layer, which now says it has nothing to do, rather than dropping it to the body.
  const add = btn(playground, "Add layer");
  await add.focus();
  await page.keyboard.press("Enter");
  await expect(layers).toHaveText("4 of 4");
  await expect(add).toBeFocused();
  await expect(add).toHaveAttribute("aria-disabled", "true");

  // A layer added below a soft one stops where its sliders do.
  await deep.click();
  await btn(playground, "Raised").click();
  await btn(playground, "Layer 3").click();
  const blur = playground.getByRole("slider", { name: "Blur" });
  await blur.fill("60");
  await add.click();
  await expect(blur).toHaveValue("80");
  const raised = JSON.parse(String((await scale()).raised)) as number[][];
  expect(raised.at(-1)?.[2]).toBe(80);

  // The scale is numbers alone, so the words sent with it say which one was picked.
  const says = async () =>
    (await actions(served)).filter((e) => e.verb === "choose").at(-1)?.detail.says;
  await btn(playground, "Save scale").click();
  await expect.poll(says).toEqual({
    summary: "Use the scale I set by hand for the card’s three shadows.",
  });
  await flat.click();
  await btn(playground, "Save scale").click();
  await expect
    .poll(says)
    .toEqual({ summary: "Use the Flat scale for the card’s three shadows." });
});

for (const saved of [true, false])
  test(`the page's new shadow for one height shows beside another the user set${saved ? " and saved" : ""}`, async ({
    page,
    serve,
  }) => {
    const served = await serve.authored("shadow-scale");
    const html = fs.readFileSync(path.join(served.pageDir, "index.html"), "utf8");
    await openPage(page, served.baseUrl);
    const playground = page.locator("#shadow-playground");
    const card = (name: string) =>
      btn(playground, name)
        .locator(".decision-card")
        .evaluate((el) => getComputedStyle(el).boxShadow);
    await btn(playground, "Overlay").click();
    const opacity = playground.getByRole("slider", { name: "Opacity" });
    await opacity.focus();
    await page.keyboard.press("End");
    await expect(opacity).toHaveValue("30");
    if (saved) await btn(playground, "Save scale").click();
    // The card's shadow eases to a new one.
    const set = /^rgba\(14, 13, 10, 0\.3\) 0px 1px 3px/;
    await expect.poll(() => card("Overlay")).toMatch(set);
    const raised = await card("Raised");

    const now = "[[0,1,2,0,5],[0,4,6,0,5],[0,10,12,0,4]]";
    expect(html).toContain(`value="${now}"`);
    await publish(
      served,
      page,
      2,
      html.replaceAll(now, "[[0,2,4,0,12],[0,8,16,0,12]]"),
      "a stronger Raised",
    );
    await expect.poll(() => card("Raised")).not.toBe(raised);
    expect(await card("Overlay")).toMatch(set);
  });

test("a quoted playground shows its markup with its fields disabled", async ({
  page,
  serve,
}) => {
  const source = PLAYGROUND_PAGE.replace(
    '<lf-group id="card-playground-ask" label="How should the card look?">',
    '<lf-sample id="playground-example" label="card playground">',
  ).replace("</lf-group>", "</lf-sample>");
  await openServed(serve, page, source);
  const playground = page.locator("#card-playground");

  await expect(playground.locator("button:enabled")).toHaveCount(0);
  await expect(playground.locator("input")).toHaveCount(6);
  await expect(playground.locator("input:enabled")).toHaveCount(0);
  await expect(playground.getByRole("slider", { name: "Corner radius" })).toHaveValue(
    "12",
  );
  await expect(playground.locator("#playground-card")).toBeVisible();
  await expect(playground.locator("#playground-card")).toHaveCSS(
    "border-radius",
    "12px",
  );
  await expect(playground.locator("#card-instruction")).toContainText("12px radius");
  expect((await fieldValues(playground))["compact"]).toBe(false);
  expect(
    (await readingRegions.call("readingOf", playground.locator("#playground-card")))
      .region,
  ).toBeNull();
  await expect(playground.locator("[data-lf-reading-role]")).toHaveCount(0);
});

test("a comment names the playground member it points at", async ({ page, serve }) => {
  const served = await openDoc(
    serve,
    page,
    "Pick a word",
    `<lf-group id="word-ask" label="Which word should a box say?"><h2 id="word-ask-h">Which word should a box say?</h2>
<lf-playground id="word-playground" controls="top">
  <form id="word-playground-settings">
  <button id="match-existing" commandfor="word-playground" command="--set" value="word=existing">Match existing</button>
<fieldset id="word"><legend>At rest</legend><label id="word-existing"><input type="radio" name="word" value="existing" checked /> Reply, and Comment beside a target</label><label id="word-verb"><input type="radio" name="word" value="verb" /> Reply, Comment</label></fieldset><button>Use these settings</button></form>
    <fieldset id="shape"><legend>Shape</legend>
      <div id="shape-round"><label><input form="word-playground-settings" type="radio" name="shape" value="round" checked /> Round</label>
        <p>A round box.</p>
      </div>
      <div id="shape-square"><label><input form="word-playground-settings" type="radio" name="shape" value="square" /> Square</label>
        <p>A square box.</p>
      </div>
    </fieldset>
  <output name="summary">
    Say <output for="word"></output>.
  </output>
</lf-playground></lf-group>`,
  );
  const aimed = page.locator("[data-lf-aimed]");
  await page.keyboard.down("Alt");
  for (const [member, reach] of [
    ["word-verb", () => page.getByText("Reply, Comment", { exact: true }).hover()],
    ["shape-square", () => page.getByText("A square box.", { exact: true }).hover()],
    ["word", () => page.getByText("At rest", { exact: true }).hover()],
    ["match-existing", () => page.locator("#match-existing").hover()],
  ] as const) {
    await test.step(member, async () => {
      await reach();
      await expect(aimed).toHaveCount(1);
      expect(await aimed.evaluate((el) => el.closest("[id]")?.id)).toBe(member);
    });
  }
  await page.keyboard.up("Alt");

  await page.getByText("Reply, Comment", { exact: true }).hover();
  await page.keyboard.down("Alt");
  await page.mouse.down();
  await page.mouse.up();
  await page.keyboard.up("Alt");
  const field = textField(page, { name: /^Comment on .* · Reply, Comment$/ });
  await expect(field).toBeFocused();
  await page.keyboard.type("Could this say less?");
  await sending(page, "option comment", () => page.keyboard.press("Enter"));
  const sent = (await served.readEvents()).at(-1)!;
  expect([sent.kind, sent["anchor"]]).toEqual(["comment", { element: "word-verb" }]);
  await expect(page.getByRole("radio", { name: "Reply, Comment" })).not.toBeChecked();
});

test("a choice made while the settings hold a retired field reads as chosen", async ({
  page,
  serve,
}) => {
  const served = await openExample(serve, page, "notification-playground");
  const playground = page.locator("#notification-playground");
  const choose = playground.locator(SUBMIT);
  const values = await fieldValues(playground);
  await served.postEvent({
    kind: "action",
    revision: 1,
    widget: "notification-playground",
    verb: "tune",
    detail: { values: { ...values, retired: "kept" } },
    // A tune answers nothing until the choice that follows it.
  });
  await told(page);

  // The folded panel's icon may stand over the submit's inline end in a
  // workspace; a pointer press at the button's visible middle reaches it all the same.
  await choose.click();
  await expect(choose).toHaveAttribute("data-lf-playground-submit", "chosen");
  await roundTrip(page);
  await expect(choose).toHaveAttribute("data-lf-playground-submit", "chosen");
  expect((await lastAction(served)).detail.values).toEqual(values);

  await test.step("the sent segment, checkbox and preset stay marked when controls change", async () => {
    const calm = page.locator("#tone-calm");
    const urgent = page.locator("#tone-urgent");
    const routine = page.locator("#preset-routine-release");
    const owner = page.locator("#show-owner");
    const compact = page.locator("#compact");
    await expect(calm).toHaveAttribute("data-lf-playground-sent", "");
    await expect(routine).toHaveAttribute("data-lf-playground-sent", "");
    await expect(owner).toHaveAttribute("data-lf-playground-sent", "");
    await expect(compact).not.toHaveAttribute("data-lf-playground-sent");

    await urgent.click();
    await expect(choose).toHaveAttribute("data-lf-playground-submit", "edited");
    await expect(choose).toHaveAttribute("aria-pressed", "false");
    await expect(calm).toHaveAttribute("data-lf-playground-sent", "");
    await expect(urgent).not.toHaveAttribute("data-lf-playground-sent");
    await expect(routine).toHaveAttribute("data-lf-playground-sent", "");
    await expect(routine).toHaveAttribute("aria-pressed", "false");
    expect(
      await choose.evaluate((el) => getComputedStyle(el, "::before").content),
    ).not.toBe("none");
    expect(
      await calm.evaluate((el) => getComputedStyle(el, "::before").content),
    ).not.toBe("none");

    await owner.click();
    await compact.click();
    await expect(owner).toHaveAttribute("data-lf-playground-sent", "");
    await expect(compact).not.toHaveAttribute("data-lf-playground-sent");
  });
});

test("sent options inside another widget stay marked, and touch controls keep their aim floor", async ({
  browser,
  page,
  serve,
}) => {
  await test.step("an option inside lf-motion keeps its sent mark across Reset", async () => {
    const served = await serve.authored("motion-playground");
    await openPage(page, served.url);
    const pg = page.locator("#panel-motion");
    const crisp = page.locator("#timing-crisp label");
    const send = pg.locator(SUBMIT);
    await crisp.click();
    await sending(page, "the crisp timing", () => send.click());
    await expect(send).toHaveAttribute("data-lf-playground-submit", "chosen");
    await expect(crisp).toHaveAttribute("data-lf-playground-sent", "");

    await sending(page, "resetting the timing", () => btn(pg, "Reset").click());
    await expect(send).toHaveAttribute("data-lf-playground-submit", "edited");
    await expect(crisp).toHaveAttribute("data-lf-playground-sent", "");
  });

  await test.step("sent preset, segment and edited submit button keep the 44px touch reach", async () => {
    const served = await serve.authored("notification-playground");
    const phone = await browser.newPage({
      viewport: { width: 390, height: 844 },
      hasTouch: true,
      isMobile: browser.browserType().name() !== "firefox",
    });
    try {
      await openPage(phone, served.url);
      const pg = phone.locator("#notification-playground");
      const preset = pg.locator("#preset-needs-attention");
      const urgent = pg.locator("#tone-urgent");
      const send = pg.locator(SUBMIT);
      await preset.click();
      await sending(phone, "the preset choice", () => send.click());
      await expect(send).toHaveAttribute("data-lf-playground-submit", "chosen");
      await sending(phone, "resetting on phone", () => btn(pg, "Reset").click());
      await expect(send).toHaveAttribute("data-lf-playground-submit", "edited");
      for (const control of [send, preset, urgent]) {
        await control.scrollIntoViewIfNeeded();
        await rendered(phone);
        const rect = await aimsInPage.call("aimRect", control);
        expect(rect.height).toBeGreaterThanOrEqual(43.5);
      }
    } finally {
      await phone.close();
    }
  });
});

test("a nested playground keeps its controls to itself", async ({ page, serve }) => {
  await openDoc(
    serve,
    page,
    "Nested playgrounds",
    `<h1>Nested playgrounds</h1>
<lf-group id="outer-ask" label="How round is the outer card?">
<h2 id="outer-ask-h">How round is the outer card?</h2>
<lf-playground id="outer" controls="top">
  <form><label>Outer radius <input type="range" name="radius" min="0" max="28"
    value="12"></label><button>Use this radius</button></form>
  <article id="outer-preview"><p>Outer preview.</p>
    <button id="outer-try" type="button">Try the card</button>
    <lf-group id="inner-ask" label="How round is the inner card?">
    <h3 id="inner-ask-h">How round is the inner card?</h3>
    <lf-playground id="inner" controls="top">
      <form><label>Inner radius <input type="range" name="radius" min="0" max="28"
        value="4"></label>
        <label><input type="checkbox" name="compact"> Inner compact</label><button>Use these settings</button></form>
      <article id="inner-preview"><p>Inner preview.</p></article>
      <output name="summary" id="inner-out">Inner <output for="radius"></output>px
      </output>
    </lf-playground>
    </lf-group></article>
  <output name="summary" id="outer-out">Outer <output for="radius"></output>px
  </output>
</lf-playground>
</lf-group>`,
  );
  await expect(page.locator("#outer-out")).toContainText("Outer 12px");
  await expect(page.locator("#inner-out")).toContainText("Inner 4px");
  const inner = page.getByRole("slider", { name: "Inner radius" });
  await inner.focus();
  for (let i = 0; i < 3; i += 1) await inner.press("ArrowRight");
  await expect(page.locator("#inner-out")).toContainText("Inner 7px");
  await expect(page.locator("#outer-out")).toContainText("Outer 12px");

  // A press on the nested slider is the nested playground's: the outer playground,
  // whose preview the user was in, doesn't hold its preview's place against it.
  await page.locator("#outer-try").focus();
  const box = await boxOf(inner);
  await page.mouse.click(box.x + box.width - 2, box.y + box.height / 2);
  await expect(page.locator("#inner-out")).toContainText("Inner 28px");
  await expect(page.locator("#outer-out")).toContainText("Outer 12px");
  await expect(inner).toBeFocused();

  // So does a press on its checkbox, which takes the user and its check.
  await page.locator("#outer-try").focus();
  const compact = page.getByRole("checkbox", { name: "Inner compact" });
  await compact.click();
  await expect(compact).toBeChecked();
  await expect(compact).toBeFocused();
});

test("fieldset.lf-radio-group draws capsules outside control bars", async ({
  page,
  serve,
}) => {
  await openDoc(
    serve,
    page,
    "Kernel radio capsules",
    `<h1>Kernel radio capsules</h1>
<fieldset id="standalone" class="lf-radio-group"><legend>Palette</legend>
  <label id="pal-light"><input type="radio" name="palette" value="light" checked> Light</label>
  <label id="pal-dark"><input type="radio" name="palette" value="dark"> Dark</label></fieldset>
<lf-playground id="stage-pg" settled><form><div id="stage-wrap">
  <fieldset id="stage-capsule" class="lf-radio-group"><legend>Density</legend>
    <label id="dens-cozy"><input type="radio" name="density" value="cozy" checked> Cozy</label>
    <label id="dens-compact"><input type="radio" name="density" value="compact"> Compact</label></fieldset>
  <fieldset id="stage-native"><legend>Native</legend>
    <label id="nat-a"><input type="radio" name="native" value="a" checked> A</label>
    <label id="nat-b"><input type="radio" name="native" value="b"> B</label></fieldset>
</div></form></lf-playground>`,
  );
  await resized(page, 1280, 720);
  const light = page.locator("#pal-light");
  const dark = page.locator("#pal-dark");
  const before = [await boxOf(light), await boxOf(dark)] as const;
  await expect(light.locator("input")).toHaveCSS("opacity", "0");
  await expect(page.locator("#dens-cozy input")).toHaveCSS("opacity", "0");
  await expect(page.locator("#nat-a input")).toHaveCSS("opacity", "1");

  await dark.click();
  await expect(dark.locator("input")).toBeChecked();
  const after = [await boxOf(light), await boxOf(dark)] as const;
  expectNear(before[0].width, after[0].width, 0.5);
  expectNear(before[1].width, after[1].width, 0.5);

  await page.locator("#standalone legend").click();
  await page.keyboard.press("Tab");
  await expect(dark.locator("input")).toBeFocused();
  await expect(dark).toHaveCSS("outline-style", "solid");
  await expect(dark.locator("input")).toHaveCSS("outline-style", "none");

  await light.hover();
  await page.keyboard.down("Alt");
  await expect(light).toHaveAttribute("data-lf-aimed", "");
  await rendered(page);
  for (const [id, token] of [
    ["pal-light", "--lf-mark-ink"],
    ["pal-dark", "--lf-ok"],
  ] as const) {
    const sides = await markEdges(page, id, parseRgb(await tokenColour(page, token)));
    expect(Math.max(...sides.left), id).toBeGreaterThan(0);
    expect(Math.max(...sides.right), id).toBeGreaterThan(0);
    const corners = await page.locator(`#${id}`).evaluate((box) => {
      const s = getComputedStyle(box);
      return [
        s.borderTopLeftRadius,
        s.borderTopRightRadius,
        s.borderBottomLeftRadius,
        s.borderBottomRightRadius,
      ];
    });
    expect(new Set(corners).size, `${id}: ${corners.join(",")}`).toBe(1);
  }
  await page.keyboard.up("Alt");
});

// A page as its author would write it with no Leaf, whose form is wrapped in a playground.
const PLAIN_PAGE = `<!doctype html><html lang="en"><head><title>Studio plan</title><style>
  body { margin: 0; }
  main { display: grid; grid-template-columns: 1fr 300px; }
  main > form { padding: 20px; background: #efe; }
  main > form button[type="submit"] { padding: 9px 20px; }
</style></head><body><lf-playground id="plan" label="Which plan?"><main>
  <section><p>Total <strong id="total"></strong></p></section>
  <form id="plan-form" action="/subscribe" method="post">
    <label>Email <input name="email" id="email" required></label>
    <label>Seats <input type="range" name="seats" min="1" max="9" value="3"></label>
    <output for="seats"></output>
    <fieldset disabled><label>Code <input name="code" value="none"></label></fieldset>
    <label><input type="checkbox" name="extras" value="alerts"> Alerts</label>
    <label><input type="checkbox" name="extras" value="cards" checked> Cards</label>
    <button type="submit" name="plan" value="team">Choose Team</button>
    <button type="submit" name="plan" value="solo">Choose Solo</button>
    <button type="submit" formmethod="dialog">Cancel</button>
    <button type="reset">Start again</button>
  </form><label>Note <input name="note" form="plan-form"></label>
</main></lf-playground><script>
  const form = document.getElementById("plan-form");
  const say = (node, words) => { if (node.textContent !== words) node.textContent = words; };
  const draw = () => {
    const seats = new FormData(form).get("seats");
    say(document.getElementById("total"), \`£\${seats * 8}\`);
    say(form.querySelector("output"), \`\${seats} seats\`);
  };
  form.addEventListener("input", draw);
  form.addEventListener("reset", () => setTimeout(draw));
  form.addEventListener("submit", (e) => e.preventDefault());
  draw();
</script></body></html>`;

test("a page's own form records what the form would send", async ({ page, serve }) => {
  const served = await openServed(serve, page, PLAIN_PAGE);
  const playground = page.locator("#plan");
  const email = page.getByLabel("Email", { exact: true });
  const team = page.locator('button[value="team"]');
  const solo = page.locator('button[value="solo"]');
  const total = page.locator("#total");
  const seats = page.getByRole("slider", { name: "Seats" });
  const form = page.locator("#plan-form");
  const main = page.locator("main");
  expect((await boxOf(main)).width).toBe(page.viewportSize()!.width);
  expect((await boxOf(form)).width).toBe(300);
  await expect(total).toHaveText("£24");
  expect(await questions(page)).toHaveLength(1);
  const size = await boxOf(team);

  // The browser holds back a form with an empty required field, and Cancel sends none.
  await team.click();
  await expect(email).toBeFocused();
  await btn(page, "Cancel").click();
  await email.fill("ada@example.com");
  await seats.press("ArrowRight");
  await expect(total).toHaveText("£32");
  await expect(form.locator("output")).toHaveText("4 seats");
  expect((await actions(served)).filter((e) => e.verb === "choose")).toEqual([]);

  // Enter in a field presses the first submit button.
  await sending(page, "the plan", () => email.press("Enter"));
  expect((await lastAction(served)).detail).toEqual({
    values: {
      email: "ada@example.com",
      seats: 4,
      extras: ["cards"],
      note: "",
      plan: "team",
    },
    changed: ["email", "seats"],
    says: { plan: "Choose Team" },
  });
  await expect(team).toHaveAttribute("aria-pressed", "true");
  await expect(solo).toHaveAttribute("aria-pressed", "false");
  await expect(team).toHaveAccessibleName("Choose Team");
  const after = await boxOf(team);
  expectNear(after.height, size.height, 1);
  expectNear(after.width, size.width, 1);
  // A second Enter in the field is not a press on the answer that stands.
  await email.press("Enter");
  await expect(team).toHaveAttribute("aria-pressed", "true");

  // The reader's settings, and what the page's script draws from them, outlast a reload.
  await reloadReady(page);
  await expect(total).toHaveText("£32");
  await expect(form.locator("output")).toHaveText("4 seats");
  await expect(team).toHaveAttribute("aria-pressed", "true");

  // Words typed after the answer aren't sent with it. The answer stands, its button is
  // there to press again, and nothing moves.
  const where = await boxOf(solo);
  await email.fill("grace@example.com");
  await expect(team).toHaveAttribute("aria-pressed", "false");
  await expect(team).toHaveAttribute("title", CHANGED);
  expect(await boxOf(solo)).toEqual(where);
  await expect(playground).not.toHaveAttribute(CHOSEN, /.*/);
  await sending(page, "the newer words", () => team.click());
  await expect(team).toHaveAttribute("title", SENT);
  expect((await lastAction(served)).detail.values["email"]).toBe("grace@example.com");

  await sending(page, "the other plan", () => solo.click());
  expect((await lastAction(served)).detail.values["plan"]).toBe("solo");
  await expect(solo).toHaveAttribute("aria-pressed", "true");
  await expect(team).toHaveAttribute("aria-pressed", "false");
  expect(await questions(page)).toEqual([]);
  await undo(page);
  await expect(team).toHaveAttribute("aria-pressed", "true");
  await expect(solo).toHaveAttribute("aria-pressed", "false");
  await btn(page, "Start again").click();
  await expect(total).toHaveText("£24");
  await expect(playground).toHaveAttribute(`${FIELD}email`, "");
});

const TICKET_PAGE = leafPage(
  "One ticket",
  `<h1>One ticket</h1><lf-playground id="ticket" label="What about the ferry times?">
<form id="ticket-form">
  <label>This week <input type="radio" name="when" value="now"></label>
  <label>Never <input type="radio" name="when" value="never"></label>
  <label>Pounds <input type="number" name="pounds" min="500" max="5000"></label>
  <label>Note <textarea name="note"></textarea></label>
  <output name="summary">Do it <output for="when"></output> for
    <output for="pounds"></output>: <output for="note"></output></output>
  <button>Send it</button>
  <button type="reset">Start again</button>
</form></lf-playground>`,
);

test("the reset button resets, and Undo steps back through that and each change", async ({
  page,
  serve,
}) => {
  const served = await openServed(serve, page, TICKET_PAGE);
  const words = page.locator("#ticket output[name=summary]");
  const note = page.getByLabel("Note");
  const send = btn(page, "Send it");

  const says = (state: string) =>
    expect(send).toHaveAttribute("data-lf-playground-submit", state);

  await says("");
  await page.getByLabel("This week").check();
  await note.fill("Before the clocks change");
  await expect(words).toContainText("Do it now for : Before the clocks change");
  await sending(page, "the first answer", () => send.click());
  await expect(send).toHaveAttribute("title", SENT);
  await says("chosen");
  await expect(btn(page, "Start again")).toBeVisible();

  const sentMark = (label: string) =>
    page
      .locator("label", { hasText: label })
      .evaluate((el) => el.hasAttribute("data-lf-playground-sent"));

  // The sent option keeps its sent mark across another pick and across Reset.
  expect([await sentMark("This week"), await sentMark("Never")]).toEqual([true, false]);
  await page.getByLabel("Never").check();
  await says("edited");
  expect([await sentMark("This week"), await sentMark("Never")]).toEqual([true, false]);
  await undo(page);
  await says("chosen");
  await expect(page.getByLabel("This week")).toBeChecked();

  // A reset clears what the user typed and clears the radio group, while the sent option
  // and the edited submit button keep their sent marks; pressed twice it still has.
  await btn(page, "Start again").dblclick();
  await expect(note).toHaveValue("");
  await says("edited");
  expect([await sentMark("This week"), await sentMark("Never")]).toEqual([true, false]);
  expect(
    await send.evaluate((el) => getComputedStyle(el, "::before").content),
  ).not.toBe("none");
  await undo(page);
  await expect(note).toHaveValue("Before the clocks change");
  await says("chosen");

  // A second answer steps back to the first by the undo key, with the newer words still
  // in their box and the button marked as edited since the standing send.
  await note.fill("Before the ferry changes over");
  await expect(send).toHaveAttribute("title", CHANGED);
  await sending(page, "the second answer", () => send.click());
  await expect(send).toHaveAttribute("title", SENT);
  expect((await lastAction(served)).detail.values).toEqual({
    when: "now",
    pounds: null,
    note: "Before the ferry changes over",
  });
  await undo(page);
  await expect(note).toHaveValue("Before the ferry changes over");
  await expect(send).toHaveAttribute("title", CHANGED);
  await says("edited");
  expect([await sentMark("This week"), await sentMark("Never")]).toEqual([true, false]);
  await sending(page, "second again", () => send.click());

  // Undo then steps back through the words and the second answer.
  await undo(page);
  await says("edited");
  await undo(page);
  await says("chosen");
  await expect(note).toHaveValue("Before the clocks change");
});

test("a number box records what it shows", async ({ page, serve }) => {
  const served = await openServed(
    serve,
    page,
    TICKET_PAGE.replace(
      "<label>Note",
      '<label>Beds <input type="number" name="beds" value="4"></label><label>Note',
    ),
  );
  const recorded = async () => {
    const values = (await lastAction(served)).detail.values;
    // A box on its own number isn't recorded.
    return [values["pounds"] ?? null, "beds" in values ? values["beds"] : 4] as const;
  };

  const pounds = page.getByLabel("Pounds");
  const beds = page.getByLabel("Beds");
  await pounds.focus();
  for (const typed of ["3", "35", "359", "3590"]) {
    await page.keyboard.press(typed.at(-1)!);
    await rendered(page);
    await expect(pounds).toHaveValue(typed);
  }
  await sending(page, "the number", () => page.keyboard.press("Tab"));
  expect(await recorded()).toEqual([3590, 4]);
  for (const box of [pounds, beds]) {
    await box.focus();
    await page.keyboard.press("ControlOrMeta+a");
    await sending(page, "the emptied box", async () => {
      await page.keyboard.press("Delete");
      await page.keyboard.press("Tab");
    });
  }
  expect(await recorded()).toEqual([null, null]);
  await reloadReady(page);
  await expect(pounds).toHaveValue("");
  await expect(beds).toHaveValue("");
});

test("a number out of range is held back by the browser", async ({ page, serve }) => {
  const served = await openServed(
    serve,
    page,
    TICKET_PAGE.replace("<button>", '<button name="act" value="send">'),
  );
  const pounds = page.getByLabel("Pounds");
  const button = page.locator('#ticket [name="act"]');
  const sent = async () =>
    (await actions(served))
      .filter((e) => e.verb === "choose")
      .map((e) => e.detail.values["pounds"]);
  // Questions comes first, since a digit gives the answer only until one stands.
  const routes = [
    [
      "Questions",
      3500,
      async () => {
        await (await openQuestions(page)).locator(".lf-fp-work-line").press("Enter");
        await page.keyboard.press("1");
      },
    ],
    ["mouse", 3600, () => button.click()],
    ["Enter", 3700, () => pounds.press("Enter")],
  ] as const;
  for (const [route, amount, send] of routes)
    await test.step(route, async () => {
      const before = await sent();
      await pounds.fill("35");
      await sending(page, "digits", send);
      await expect(pounds).toBeFocused();
      expect(
        await pounds.evaluate(
          (box) =>
            (box as HTMLInputElement).validity.rangeUnderflow &&
            Boolean((box as HTMLInputElement).validationMessage),
        ),
      ).toBe(true);
      expect(await sent()).toEqual(before);
      await pounds.fill(String(amount));
      await sending(page, "the answer", send);
      await expect(button).toHaveAttribute("aria-pressed", "true");
      expect(await sent()).toEqual([...before, amount]);
    });
});

for (const answers of [1, 4] as const) {
  test(`a phone keeps each button that sends in reach (answers=${answers})`, async ({
    page,
    serve,
  }) => {
    const words = [
      "Approve it with the changes I described",
      "Hold it until the spring term starts",
      "Send it back to the person who wrote it",
      "Close it without doing anything more",
    ].slice(0, answers);
    const buttons = words
      .map((w) => `<button name="act" value="${w}">${w}</button>`)
      .join("");
    const settings = rep(
      9,
      (n) =>
        `<label>Setting ${n} <input type="range" name="s${n}" max="9" value="5"></label>`,
    );
    await openDoc(
      serve,
      page,
      "Phone",
      `<h1>Phone</h1><lf-playground id="phone" label="What now?" controls="rail">
<form>${settings}<footer><output name="summary">Set <output for="s0"></output> and tell me which
setting changed the look most.</output>${buttons}<button type="reset">Start
again</button></footer></form><form><label>Theme <input name="theme"></label></form>
<div>${"<p>The preview runs past the window.</p>".repeat(30)}</div></lf-playground>`,
    );
    const form = page.locator("#phone > form").first();
    const sends = form.locator(SUBMIT);
    const viewports = [
      [390, 844],
      [390, 660],
      [320, 568],
    ] as const;

    const inReach = async (phase: string) => {
      const boxes: { x: number; y: number; width: number; height: number }[] = [];
      for (const [width, height] of viewports) {
        await test.step(`${phase} ${width}x${height}`, async () => {
          await resized(page, width, height);
          await page.locator("#phone > div").evaluate((node) => node.scrollIntoView());
          await form.evaluate((el) => el.scrollTo(0, 0));
          const first = await boxOf(form.locator("label").first());
          const strip = await boxOf(form.locator("footer"));
          expect(first.y + first.height).toBeLessThanOrEqual(strip.y);
          for (const at of [0, 0.5, 1]) {
            await form.evaluate(
              (el, fraction) => el.scrollTo(0, fraction * el.scrollHeight),
              at,
            );
            await scrollSettled(page);
            for (const button of [
              ...(await sends.all()),
              form.locator("[type=reset]"),
            ]) {
              expect(await isInWindow(button)).toBe(true);
              expect(await isUncovered(button)).toBe(true);
              expect(await isClearOfIcon(button)).toBe(true);
              boxes.push(await boxOf(button));
            }
          }
        });
      }
      return boxes;
    };

    const before = await inReach("before");
    await sending(page, "the answer", () => sends.first().dblclick());
    await expect(sends.first()).toHaveAttribute("aria-pressed", "true");
    expect(await inReach("after")).toEqual(before);
  });
}

test(
  "a phone's settings cover a comment's mark with its words",
  { tag: "@webkit" },
  async ({ page, serve }) => {
    // Many settings hold the window's lower half, and one leaves the words there clear.
    const forms = [
      { id: "many", settings: 9, covered: true },
      { id: "one", settings: 1, covered: false },
    ];
    await openDoc(
      serve,
      page,
      "Phone",
      `<h1>Phone</h1>${forms
        .map(({ id, settings }) => {
          const fields = rep(
            settings,
            (n) => `<label>Setting ${n} <input type="range" name="s${n}"></label>`,
          );
          const preview = rep(30, (n) => `<p id="${id}-${n}">Paragraph ${n}.</p>`);
          return `<lf-playground id="${id}" label="What now for ${id}?" controls="top">
<form>${fields}<button>Use these</button></form><div>${preview}</div></lf-playground>`;
        })
        .join("")}`,
      { events: forms.map(({ id }) => commentOn(`${id}-12`)) },
    );
    await resized(page, 390, 844);
    for (const { id, covered } of forms)
      for (const [y, shown] of [
        [200, true],
        [560, !covered],
      ] as const)
        await test.step(`${id}, words at ${y}px`, async () => {
          const words = page.locator(`#${id}-12`);
          const mark = page
            .locator(
              `.lf-margin-cluster[data-lf-margin-for="${id}-12"] .lf-margin-entry`,
            )
            .first();
          await words.evaluate(
            (p, targetY) => scrollBy(0, p.getBoundingClientRect().top - targetY),
            y,
          );
          await scrollSettled(page);
          await marginsLaidOut(page);
          expect(await isUncovered(words)).toBe(shown);
          expect(await isUncovered(mark)).toBe(shown);
        });
  },
);

test(
  "the row of buttons stays still as the choice is sent",
  { tag: "@webkit" },
  async ({ page, serve }) => {
    const output = "<output name='summary'>Set <output for='s0'></output></output>";
    const rows = {
      "lone-told": `${output}<button>Save</button>`,
      lone: "<button>Save</button>",
      "two-told":
        `${output}<button name="act" value="yes">Approve</button>` +
        '<button name="act" value="no">Hold</button>',
    };
    const settings = rep(
      9,
      (n) =>
        `<label>Setting ${n} <input type="range" name="s${n}" max="9" value="5"></label>`,
    );
    await openDoc(
      serve,
      page,
      "Rows",
      `<h1>Rows</h1>${Object.entries(rows)
        .map(
          ([
            id,
            footer,
          ]) => `<lf-playground id="${id}" label="What now for ${id}?" controls="rail">
<form>${settings}<footer>${footer}<button type="reset">Reset</button>
</footer></form><div>${"<p>The preview runs past the window.</p>".repeat(30)}</div></lf-playground>`,
        )
        .join("")}`,
    );
    const ids = Object.keys(rows);
    const send = (id: string) =>
      page.locator(`#${id} [data-lf-playground-submit]`).first();
    const boxes = async () => {
      const found: Record<string, number[][][]> = {};
      for (const [width, height] of [
        [320, 568],
        [390, 844],
        [1440, 900],
      ] as const) {
        await resized(page, width, height);
        for (const id of ids) {
          await page.locator(`#${id} > div`).evaluate((node) => node.scrollIntoView());
          await scrollSettled(page);
          (found[id] ??= []).push(
            await page.locator(`#${id} footer button`).evaluateAll((buttons) =>
              buttons.map((node) => {
                const box = node.getBoundingClientRect();
                return [box.x, box.y, box.width].map(Math.round);
              }),
            ),
          );
        }
      }
      return found;
    };

    const before = await boxes();
    for (const id of ids) {
      await sending(page, `the ${id} answer`, () => send(id).click());
      await expect(send(id)).toHaveAttribute("aria-pressed", "true");
    }
    expect(await boxes(), "once sent").toEqual(before);
    for (const id of ids) {
      await page.locator(`#${id}`).getByLabel("Setting 0").focus();
      await scrollSettled(page);
      await page.keyboard.press("ArrowRight");
      await expect(send(id)).toHaveAttribute("aria-pressed", "false");
    }
    // A key ends the hold on the setting just changed, which would undo a script's scroll.
    await page.keyboard.press("Shift");
    expect(await boxes(), "once changed").toEqual(before);
  },
);

test("a page's own check holds the form back as the browser does", async ({
  page,
  serve,
}) => {
  const served = await openServed(
    serve,
    page,
    TICKET_PAGE.replace(
      "</body>",
      `<script>const { note } = document.querySelector("form").elements;
  const check = () => note.setCustomValidity(note.value ? "" : "Say why");
  note.addEventListener("input", check);
  check();</script></body>`,
    ),
  );
  const send = btn(page, "Send it");
  const note = page.getByLabel("Note");
  await send.click();
  await expect(note).toBeFocused();
  await expect(note).toHaveJSProperty("validationMessage", "Say why");
  await roundTrip(page);
  expect(await actions(served)).toEqual([]);
  await note.fill("It rains");
  await sending(page, "the form", () => send.click());
  expect((await lastAction(served)).detail.values["note"]).toBe("It rains");
});

test("sent means every field the form has is in the answer", async ({
  page,
  serve,
}) => {
  const source = (...names: string[]) =>
    leafPage(
      "Parts",
      `<h1>Parts</h1><lf-playground id="card" label="Which parts?">
<form>${names
        .map(
          (name) =>
            `<label><input type="checkbox" name="${name}" checked> ${name}</label>`,
        )
        .join(
          "",
        )}<button>Save</button><button type="reset">Start again</button></form></lf-playground>`,
    );
  const served = await openLive(serve, page, source("lid", "cup"));
  const playground = page.locator("#card");
  const save = btn(page, "Save", true);
  const choices = async () =>
    (await actions(served))
      .filter((each) => each.verb === "choose")
      .map((each) => each.detail.values);

  await sending(page, "the choice", () => save.click());
  await expect(save).toHaveAttribute("title", SENT);

  await publish(served, page, 2, source("lid", "cup", "reminders"), "a third part");
  const added = page.getByRole("checkbox", { name: "reminders" });
  await expect(added).toBeChecked();
  await expect(save).toHaveAttribute("title", CHANGED);
  await expect(playground).not.toHaveAttribute(CHOSEN, /.*/);
  expect(await questions(page)).toEqual([]);
  await sending(page, "all three", () => save.click());
  expect((await choices()).at(-1)).toEqual({
    lid: true,
    cup: true,
    reminders: true,
  });
  await expect(save).toHaveAttribute("title", SENT);

  await publish(served, page, 3, source("lid", "reminders"), "no cup");
  await expect(page.getByRole("checkbox", { name: "cup" })).toHaveCount(0);
  await expect(save).toHaveAttribute("title", SENT);
  await page
    .locator("#card form")
    .evaluate((form) => (form as HTMLFormElement).requestSubmit());
  await roundTrip(page);
  expect(await choices()).toHaveLength(2);

  await added.uncheck();
  await expect(save).toHaveAttribute("title", CHANGED);
  await undo(page);
  await expect(added).toBeChecked();
  await expect(save).toHaveAttribute("title", SENT);
  await added.uncheck();
  await sending(page, "the unticked part", () => save.click());
  expect((await choices()).at(-1)).toEqual({ lid: true, reminders: false });
});

const WITHDRAWN = {
  select: {
    sent: '<select name="friday" aria-label="Friday"><option>Tacos</option><option selected>Curry</option><option>Pizza</option></select>',
    revised:
      '<select name="friday" aria-label="Friday"><option>Tacos</option><option selected>Fajitas</option><option>Pizza</option></select>',
    pick: (week: Locator) => week.getByLabel("Friday").selectOption("Pizza"),
    picked: "Pizza",
  },
  radios: {
    sent: '<label><input type="radio" name="friday" value="curry" checked> Curry</label><label><input type="radio" name="friday" value="pizza"> Pizza</label>',
    revised:
      '<label><input type="radio" name="friday" value="fajitas" checked> Fajitas</label><label><input type="radio" name="friday" value="pizza"> Pizza</label>',
    pick: (week: Locator) => week.getByLabel("Pizza").check(),
    picked: "pizza",
  },
  group: {
    sent: '<label><input type="checkbox" name="friday" value="rice" checked> Rice</label><label><input type="checkbox" name="friday" value="naan" checked> Naan</label><label><input type="checkbox" name="friday" value="dal"> Dal</label>',
    revised:
      '<label><input type="checkbox" name="friday" value="rice" checked> Rice</label><label><input type="checkbox" name="friday" value="dal"> Dal</label>',
    pick: (week: Locator) => week.getByLabel("Dal").check(),
    picked: ["rice", "dal"],
  },
  slider: {
    sent: '<input type="range" name="friday" aria-label="Friday" max="9" value="8">',
    revised: '<input type="range" name="friday" aria-label="Friday" max="5" value="4">',
    pick: (week: Locator) => week.getByLabel("Friday").press("ArrowRight"),
    picked: 5,
  },
} as const;
test("an author can take away what was sent", async ({ page, serve }) => {
  const source = (version: "sent" | "revised") =>
    leafPage(
      "Dinners",
      `<h1>Dinners</h1>${Object.entries(WITHDRAWN)
        .map(
          ([id, form]) =>
            `<lf-playground id="${id}" label="Which ${id} dinners?"><form>${form[version]}<label>Note <input name="note"></label><button>Save</button></form></lf-playground>`,
        )
        .join("")}`,
    );
  const served = await openLive(serve, page, source("sent"));
  const save = (id: string) => page.locator(`#${id} button`).first();
  for (const id of Object.keys(WITHDRAWN)) {
    await page.locator(`#${id}`).getByLabel("Note").fill("Fajitas on Friday, please");
    await sending(page, `the ${id} dinners`, () => save(id).click());
  }
  await page.getByRole("heading", { name: "Dinners" }).click();
  await publish(served, page, 2, source("revised"), "fajitas on Friday");
  for (const id of Object.keys(WITHDRAWN))
    await expect(save(id), `${id} as the version lands`).toHaveAttribute(
      "title",
      CHANGED,
    );
  await reloadReady(page);
  for (const [id, { pick, picked }] of Object.entries(WITHDRAWN))
    await test.step(id, async () => {
      await expect(save(id)).toHaveAttribute("title", CHANGED);
      await sending(page, "shown form", () => save(id).click());
      await expect(save(id)).toHaveAttribute("title", SENT);
      await pick(page.locator(`#${id}`));
      await expect(save(id)).toHaveAttribute("title", CHANGED);
      await sending(page, "the new pick", () => save(id).click());
      expect((await lastAction(served)).detail.values).toEqual({
        friday: picked,
        note: "Fajitas on Friday, please",
      });
    });
});

test("withdrawing one option keeps the user's other picks, sent or not", async ({
  page,
  serve,
}) => {
  const regions = ["us-east", "eu-west", "ap-south"] as const;
  const ids = ["sent", "unsent"] as const;
  const source = (offered: readonly string[]) => {
    const ticks = offered
      .map(
        (at) =>
          `<label><input type="checkbox" name="ticked" value="${at}"> ${at}</label>`,
      )
      .join("");
    const options = offered.map((at) => `<option>${at}</option>`).join("");
    return leafPage(
      "Regions",
      `<h1>Regions</h1>${ids
        .map(
          (id) =>
            `<lf-playground id="${id}" label="Which ${id}?"><form>${ticks}<select name="listed" aria-label="Listed" multiple>${options}</select><button>Send them</button></form></lf-playground>`,
        )
        .join("")}`,
    );
  };
  const served = await openLive(serve, page, source(regions));
  const listed = (id: string) => page.locator(`#${id}`).getByLabel("Listed");
  for (const id of ids) {
    for (const region of ["us-east", "ap-south"])
      await page.locator(`#${id}`).getByLabel(region).check();
    await listed(id).selectOption(["us-east", "ap-south"]);
  }
  const send = btn(page.locator("#sent"), "Send them");
  await sending(page, "both", () => send.click());
  await page.getByRole("heading", { name: "Regions" }).click();
  await roundTrip(page);

  for (const [idx, offered] of [
    regions.slice(0, 2),
    regions.slice(0, 1),
    regions.slice(0, 2),
  ].entries()) {
    await publish(served, page, idx + 2, source(offered), `offers ${offered.length}`);
    for (const when of ["as it lands", "after a reload"]) {
      for (const id of ids)
        await test.step(`${id}, version ${idx + 2} ${when}`, async () => {
          const boxes = page.locator(`#${id}`).getByRole("checkbox");
          await expect(boxes).toHaveCount(offered.length);
          expect(
            await Promise.all((await boxes.all()).map((b) => b.isChecked())),
          ).toEqual(offered.map((at) => at === "us-east"));
          await expect(listed(id)).toHaveValues(["us-east"]);
        });
      await expect(send).toHaveAttribute("title", CHANGED);
      await reloadReady(page);
    }
  }
});

test("a select whose sent option the author withdraws goes back to its start", async ({
  page,
  serve,
}) => {
  const source = (none: string) =>
    leafPage(
      "Friday",
      `<h1>Friday</h1><lf-playground id="friday" label="What for Friday?"><form><select name="dish" aria-label="Dish">${none}<option selected>Curry</option></select><button>Save</button></form></lf-playground>`,
    );
  const served = await openLive(serve, page, source('<option value="">None</option>'));
  await page.getByLabel("Dish").selectOption("");
  await sending(page, "none", () => btn(page, "Save").click());
  await publish(served, page, 2, source(""), "drops none");
  await expect(page.getByLabel("Dish")).toHaveValue("Curry");
});

test("a settled form says nothing is unsent", async ({ page, serve }) => {
  const source = (attrs: string, fields: string) =>
    leafPage(
      "Shifts",
      `<h1>Shifts</h1><lf-playground id="shifts" label="Which shifts?"${attrs}><form>${fields}<output name="summary">Book <output for="day"></output>.</output><button>Save</button><button type="reset">Start again</button></form></lf-playground>`,
    );
  const asked = source(
    "",
    '<label>Day <input name="day" value="Monday"></label><label>Desk <input name="desk" value="Oak"></label><label>Till <input name="till" value="noon"></label><label>Early <input type="radio" name="slot" value="early" checked></label><label>Late <input type="radio" name="slot" value="late"></label>',
  );
  // One renamed, one left out, one added and one the author has set since.
  const ended = source(
    " settled",
    '<label>Day <input name="day" value="Friday"></label><label>Hall <input name="hall" value="Oak"></label><label>Tea <input name="tea" value="green"></label><label>Early <input type="radio" name="slot" value="early" checked></label><label>Late <input type="radio" name="slot" value="late"></label>',
  );
  const served = await openLive(serve, page, asked);
  const pg = page.locator("#shifts");
  const save = pg.locator("form > button").first();
  const quiet = async () => {
    await expect(page.locator("[data-lf-playground-sent]")).toHaveCount(0);
    await expect(save).toHaveAttribute("data-lf-playground-submit", "");
    await expect(save).not.toHaveAttribute("title", /Changed/);
  };
  await page.getByLabel("Day").fill("Tuesday");
  await sending(page, "the shifts", () => save.click());
  await page.getByRole("heading", { name: "Shifts" }).click();
  await page.getByLabel("Desk").fill("Elm");
  await expect(page.locator("label[data-lf-playground-sent]")).toHaveCount(1);
  await expect(save).toHaveAttribute("data-lf-playground-submit", "edited");
  await expect(save).toHaveAttribute("data-lf-playground-sent", "");
  await expect(save).toHaveAttribute("title", /Changed/);
  await page.getByLabel("Desk").fill("Oak");
  await page.getByRole("heading", { name: "Shifts" }).click();
  await publish(served, page, 2, ended, "settled");
  await expect(page.getByLabel("Hall")).toHaveValue("Oak");
  await quiet();
  await reloadReady(page);
  await quiet();
  await page.getByLabel("Tea").fill("black");
  await quiet();
  await sending(page, "one more answer", () => save.click());
  await expect(save).toHaveAttribute("aria-pressed", "true");
  expect((await lastAction(served)).detail.values["tea"]).toBe("black");
});

const LONG_NAME = 'Thursday: what can "he" cook?';
const LONG_NAME_ATTR = LONG_NAME.replaceAll('"', "&quot;");
// A form whose script sets its fields itself and sends no event for them. `set` gives it
// a round of values, and it answers the user's own change and the press with the next.
const SILENT_PAGE = leafPage(
  "Stalls",
  `<h1>Stalls</h1><lf-playground id="stall" label="Which stall?"><form id="stall-form">
  <label>Tables <input type="number" name="tables"></label>
  <label>Backup <select name="backup"><option value=""></option><option>A1</option><option>B1</option></select></label>
  <label><input type="checkbox" name="power"> Power</label>
  <label><input type="radio" name="row" value="near"> Near</label>
  <label><input type="radio" name="row" value="far"> Far</label>
  <label>Sign <input name="sign"></label>
  <label>Thursday <input name="${LONG_NAME_ATTR}"></label>
  <label id="gone">Gone <input name="gone"></label><span id="rows"></span>
  <input type="hidden" name="total" value="">
  <output name="summary">Book it for £<output for="total"></output>.</output>
  <button name="act" value="book">Book it</button></form></lf-playground>
<script>
  const form = document.getElementById("stall-form");
  const rounds = [["A1", true, "near", "Prints", "10"], ["B1", false, "far", "Maps", "30"]];
  let round = 0;
  var on = "";
  function set() {
    const [backup, power, row, words, total] = rounds[round++ % 2];
    const { elements } = form;
    elements.backup.value = backup;
    elements.power.checked = power;
    for (const radio of elements.row) radio.checked = radio.value === row;
    elements.sign.value = elements[${JSON.stringify(LONG_NAME)}].value = words;
    elements.total.value = total;
    rows(\`\${words} A\`, \`\${words} B\`);
  }
  function rows(...guests) {
    document.getElementById("gone")?.remove();
    document.getElementById("rows").innerHTML = guests
      .map((guest) => \`<input name="guest" title="\${guest}">\`)
      .join("");
    form.elements.guest.forEach((field, at) => { field.value = guests[at]; });
  }
  document.addEventListener("input", () => on === "input" && set());
  form.addEventListener("submit", () => on === "submit" && set());
  if (sessionStorage.drawn) rows("", "");
</script>`,
);
const ROUNDS = (
  [
    ["A1", true, "near", "Prints", "10"],
    ["B1", false, "far", "Maps", "30"],
  ] as const
).map(([backup, power, row, words, total]) => ({
  backup,
  power,
  row,
  sign: words,
  [LONG_NAME]: words,
  guest: [`${words} A`, `${words} B`],
  total,
  act: "book",
}));

test("a form sends what the browser would, including fields shadowing form members", async ({
  page,
  serve,
}) => {
  const names = ["method", "elements", "reset", "requestSubmit"] as const;
  const shadowed = names.map((n) => `<label>${n} <input name="${n}"></label>`).join("");
  const served = await openDoc(
    serve,
    page,
    "Box",
    `<h1>Box</h1><lf-playground id="box" label="Which box?"><form id="box-form">
<label><input type="checkbox" name="food" value="veg" checked disabled> Veg</label>
<label><input type="checkbox" name="food" value="fruit" checked> Fruit</label>
<label><input type="radio" name="day" value="mon" checked disabled> Monday</label>
<label><input type="radio" name="day" value="tue"> Tuesday</label>
<select name="size" size="3" aria-label="Size"><option>Small</option><option>Big</option></select>
<button>Order it</button></form></lf-playground>
<label>Leave it at <input name="porch" form="box-form" value="The porch"></label>
<lf-playground id="t" label="Which test?"><form>${shadowed}
<button>Send it</button></form></lf-playground>`,
  );

  await test.step("disabled controls, unselected listbox, and external form=", async () => {
    await page.getByLabel("Leave it at").fill("The back door");
    await sending(page, "the box", () => btn(page, "Order it").click());
    expect((await lastAction(served)).detail.values).toEqual({
      food: ["fruit"],
      day: null,
      size: null,
      porch: "The back door",
    });
  });

  await test.step("fields named as HTMLFormElement members", async () => {
    const url = page.url();
    await page.getByLabel("method").fill("Taste it");
    await btn(page, "Send it").focus();
    await sending(page, "the test", () => page.keyboard.press("1"));
    expect(page.url()).toBe(url);
    expect((await lastAction(served)).detail.values).toEqual({
      method: "Taste it",
      elements: "",
      reset: "",
      requestSubmit: "",
    });
  });
});

test("a select a page's script disables keeps its value", async ({ page, serve }) => {
  const served = await openDoc(
    serve,
    page,
    "Shelf",
    `<h1>Shelf</h1><lf-playground id="shelf" label="Which shelf?"><form id="shelf-form">
<label><input type="radio" name="design" value="old"> Old</label>
<label><input type="radio" name="design" value="new"> New</label>
<fieldset id="tune"><select name="edge" aria-label="Edge"><option>Square</option><option>Round</option></select></fieldset>
<button>Build it</button></form></lf-playground>
<script>
  const form = document.getElementById("shelf-form");
  form.addEventListener("change", () => {
    document.getElementById("tune").disabled = form.elements.design.value === "old";
  });
</script>`,
  );
  await page.getByLabel("Edge").selectOption("Round");
  await page.getByRole("radio", { name: "Old" }).click();
  await expect(page.getByLabel("Edge")).toBeDisabled();
  await page.getByRole("radio", { name: "New" }).click();
  await expect(page.getByLabel("Edge")).toBeEnabled();
  await expect(page.getByLabel("Edge")).toHaveValue("Round");
  await sending(page, "the shelf", () => btn(page, "Build it").click());
  expect((await lastAction(served)).detail.values).toEqual({
    design: "new",
    edge: "Round",
  });
});

test("a preset with an empty value clears a pick", async ({ page, serve }) => {
  await openDoc(
    serve,
    page,
    "Tile",
    `<h1>Tile</h1><lf-playground id="tile" label="Which tile?"><form>
<button id="undecided" commandfor="tile" command="--set" value="edge=&amp;glaze=">Undecided</button>
<select name="edge" aria-label="Edge"><option value="" disabled selected>Choose</option><option>Round</option></select>
<label><input type="radio" name="glaze" value="matt" required>Matt</label>
<label><input type="radio" name="glaze" value="gloss">Gloss</label>
<button>Build it</button></form></lf-playground>`,
  );
  const preset = btn(page, "Undecided");
  await expect(preset).toHaveAttribute("aria-pressed", "true");
  await page.getByLabel("Edge").selectOption("Round");
  await page.getByRole("radio", { name: "Gloss" }).click();
  await expect(preset).toHaveAttribute("aria-pressed", "false");
  await preset.click();
  await expect(page.getByLabel("Edge")).toHaveValue("");
  await expect(page.getByRole("radio", { checked: true })).toHaveCount(0);
  await expect(preset).toHaveAttribute("aria-pressed", "true");
});

test("a select whose pick a page's script takes away holds none", async ({
  page,
  serve,
}) => {
  const takes = {
    disabled: "edge.options[0].disabled = true",
    emptied: "edge.replaceChildren()",
  };
  const served = await openDoc(
    serve,
    page,
    "Shelves",
    `<h1>Shelves</h1>${Object.entries(takes)
      .map(
        ([
          id,
          take,
        ]) => `<lf-playground id="${id}" label="Which shelf?"><form id="${id}-form">
<label><input type="radio" name="design" value="old"> Old</label>
<select name="edge" aria-label="Edge"><option>Square</option><option>Round</option></select>
<button>Build it</button></form></lf-playground>
<script>{
  const form = document.getElementById("${id}-form");
  form.addEventListener("change", () => {
    const { design, edge } = form.elements;
    if (design.checked) ${take};
  });
}</script>`,
      )
      .join("")}`,
  );
  for (const id of Object.keys(takes))
    await test.step(id, async () => {
      const shelf = page.locator(`#${id}`);
      await shelf.getByRole("radio", { name: "Old" }).click();
      await sending(page, "the shelf", () => btn(shelf, "Build it").click());
      expect((await lastAction(served)).detail.values).toEqual({
        design: "old",
        edge: null,
      });
    });
});

test("what a page's own button sets is undone in one step", async ({ page, serve }) => {
  const served = await openDoc(
    serve,
    page,
    "Poster",
    `<h1>Poster</h1><lf-playground id="poster" label="Which poster?"><form>
<label>Title <input name="title" value="Evening"></label>
<label>Ink <select name="ink"><option>Red</option><option>Blue</option></select></label>
<label>Margin <input name="margin" type="range" min="0" max="9" value="3"></label>
<button>Print it</button></form></lf-playground>
<button id="own">Use the quartet's</button>
<script>
  document.getElementById("own").addEventListener("click", () => {
    for (const [name, value] of [["title", "Quartet"], ["ink", "Blue"], ["margin", "7"]]) {
      const field = document.querySelector("#poster form").elements[name];
      field.value = value;
      for (const type of ["input", "change"])
        field.dispatchEvent(new Event(type, { bubbles: true }));
    }
  });
</script>`,
  );
  const held = () =>
    page
      .locator("#poster form")
      .evaluate((form: HTMLFormElement) => Object.fromEntries(new FormData(form)));
  await page.getByLabel("Title").fill("Dusk");
  await page.getByLabel("Title").blur();
  await expect.poll(async () => (await actions(served)).length).toBe(1);
  await sending(page, "the poster", () => btn(page, "Use the quartet's").click());
  expect(await held()).toEqual({ title: "Quartet", ink: "Blue", margin: "7" });
  await undo(page);
  await expect.poll(held).toEqual({ title: "Dusk", ink: "Red", margin: "3" });
});

test("one press a script answers is undone in one step", async ({ page, serve }) => {
  const served = await openDoc(
    serve,
    page,
    "Letter",
    `<h1>Letter</h1><lf-playground id="letter" label="Your letter"><form>
<label>Words <textarea name="words">Keep the dust down.</textarea></label>
<fieldset><legend>Dust</legend>
<label><input type="radio" name="dust" value="take"> Take it</label>
<label><input type="radio" name="dust" value="refuse"> Refuse it</label></fieldset>
<label><input type="checkbox" name="thanks"> Add thanks</label>
<button>Use it</button></form></lf-playground>
<script>
  const form = document.querySelector("#letter form");
  form.addEventListener("change", ({ target }) => {
    if (target.value === "take") form.words.value = "Hang a sheet.";
    if (target.name === "thanks" && target.checked) form.words.value += " Thanks.";
  });
</script>`,
  );
  const words = page.getByLabel("Words");
  const start = "Keep the dust down.";
  for (const [name, after] of [
    ["Take it", "Hang a sheet."],
    ["Add thanks", `${start} Thanks.`],
  ] as const) {
    const before = (await actions(served)).length;
    await sending(page, "the letter", () => page.getByText(name).click());
    await expect(words).toHaveValue(after);
    expect((await actions(served)).length).toBe(before + 1);
    await undo(page);
    await expect(words).toHaveValue(start);
    await expect(page.getByLabel(name)).not.toBeChecked();
  }
});

for (const when of ["input", "submit", "neither"] as const) {
  test(`the agent gets what the form holds at the press (when=${when})`, async ({
    page,
    serve,
  }) => {
    const served = await openServed(serve, page, SILENT_PAGE);
    const playground = page.locator("#stall");
    const book = btn(playground, "Book it");
    const takeBack = async () => {
      await undo(page);
      await expect(playground).not.toHaveAttribute(CHOSEN, /.*/);
    };
    // A digit in Questions gives the form's answer only while none stands, so each round starts
    // with the one before it taken back.
    for (const [round, [send, turn]] of (
      [
        ["the button", 0],
        ["the button", 1],
        ["Questions", 0],
        ["Questions", 1],
      ] as const
    ).entries()) {
      if (round) await takeBack();
      await test.step(`${send}, round ${turn + 1}`, async () => {
        const baseSent = ROUNDS[turn]!;
        await page.evaluate((mode) => {
          (globalThis as unknown as { on: string }).on = mode;
        }, when);
        if (when === "input") {
          await page.getByLabel("Tables").fill(String(turn + 2));
        } else if (when === "neither") {
          await page.evaluate(() => {
            (globalThis as unknown as { set: () => void }).set();
          });
        }
        await sending(page, "the answer", async () => {
          if (send === "Questions") {
            await (
              await openQuestions(page)
            )
              .locator(".lf-fp-work-line")
              .press("Enter");
            await page.keyboard.press("1");
          } else {
            await btn(page, "Book it").click();
          }
        });
        await page.evaluate(() => {
          (globalThis as unknown as { on: string }).on = "";
        });
        const detail = (await lastAction(served)).detail;
        const sent = {
          ...baseSent,
          tables: when === "input" ? turn + 2 : null,
        };
        expect(detail.values).toEqual(sent);
        expect(detail.says?.["summary"]).toBe(`Book it for £${sent.total}.`);
        for (const key of ["backup", "row", "total"]) {
          expect(detail.changed).toContain(key);
        }
        await page.keyboard.press("Escape");
        await expect(book).toHaveAttribute("aria-pressed", "true");
        expect(JSON.parse((await playground.getAttribute(CHOSEN))!)).toEqual(sent);
        for (const name of ["backup", "row", "sign", "total"] as const) {
          await expect(playground).toHaveAttribute(`${FIELD}${name}`, sent[name]);
        }
        const shown = await page.evaluate(() =>
          Object.fromEntries(
            new FormData(document.getElementById("stall-form") as HTMLFormElement),
          ),
        );
        expect({
          backup: shown["backup"],
          row: shown["row"],
          total: shown["total"],
        }).toEqual({
          backup: sent.backup,
          row: sent.row,
          total: sent.total,
        });
      });
    }

    // The script draws its fields again after a reload, and Leaf fills them in with the rest.
    await page.evaluate(() => {
      sessionStorage["drawn"] = "1";
    });
    await reloadReady(page);
    await expect(page.locator("[name=guest]").first()).toHaveValue("Maps A");
    await expect(page.locator("[name=total]")).toHaveValue("30");
    await expect(book).toHaveAttribute("aria-pressed", "true");
  });
}

test("a digit round a form answers it only where it would send nothing they have yet to set", async ({
  page,
  serve,
}) => {
  const answers = ["refund", "fix", "escalate", "close"]
    .map(
      (word) =>
        `<button name="act" value="${word}">${word[0]!.toUpperCase()}${word.slice(1)}</button>`,
    )
    .join("");
  const note = '<label>Note <textarea name="note"></textarea></label>';
  const slider = '<label>Pounds <input type="range" name="pounds" value="5"></label>';
  const asks = {
    ticket: note + answers,
    budget: slider + answers,
    survey: note + "<button>Send my answers</button>",
    approve: "<button>Approve</button>",
    mixed: note + "<button>Send my note</button>" + answers,
  };
  const served = await openDoc(
    serve,
    page,
    "Five questions",
    "<h1>Five questions</h1>" +
      Object.entries(asks)
        .map(
          ([name, form]) =>
            `<lf-group id="${name}-ask"><h2>The ${name}?</h2><lf-playground id="${name}"><form>${form}</form></lf-playground></lf-group>`,
        )
        .join(""),
  );
  const goTo = async (name: string) => {
    const rows = (await openQuestions(page)).locator(".lf-fp-work-line");
    await rows.filter({ hasText: `The ${name}?` }).press("Enter");
    await expect(page.locator(`#${name}-ask`)).toBeFocused();
  };

  for (const name of ["budget", "survey", "mixed"]) {
    await goTo(name);
    await page.keyboard.press("1");
  }
  await roundTrip(page);
  expect(await actions(served)).toEqual([]);
  await goTo("approve");
  await sending(page, "the approval", () => page.keyboard.press("1"));
  expect((await lastAction(served)).widget).toBe("approve");

  // A digit gives the answer the page's own button gives.
  const third = page.locator('#ticket [value="escalate"]');
  await goTo("ticket");
  await sending(page, "the third answer", () => page.keyboard.press("3"));
  expect((await lastAction(served)).detail).toEqual({
    values: { note: "", act: "escalate" },
    changed: [],
    says: { act: "Escalate" },
  });
  await expect(third).toHaveAttribute("aria-pressed", "true");
  expect(await questions(page)).toHaveLength(3);
  await sending(page, "the undo", () => page.keyboard.press("ControlOrMeta+z"));
  await expect(third).toHaveAttribute("aria-pressed", "false");
  expect(await questions(page)).toHaveLength(4);

  // In the form the digit gives the answer beside the settings it goes with.
  await page.getByLabel("Pounds").focus();
  await sending(page, "budget answer", () => page.keyboard.press("2"));
  expect((await lastAction(served)).detail.values).toEqual({
    pounds: 5,
    act: "fix",
  });
  await page.locator('#mixed [value="refund"]').focus();
  await sending(page, "mixed answer", () => page.keyboard.press("2"));
  expect((await lastAction(served)).detail.values).toEqual({ note: "", act: "refund" });
});

test("a digit sends only what the form would", async ({ page, serve }) => {
  const served = await openDoc(
    serve,
    page,
    "Release",
    `<h1>Release</h1>
<p><label>Hours <input name="hours" form="later-form" value="4"></label></p>
<lf-playground id="ship" label="Ship it?"><form>
  <button id="yes" name="act" value="ship">Ship</button>
  <button name="act" value="wait">Wait</button></form></lf-playground>
<lf-playground id="later" label="Delay it?"><form id="later-form">
  <button name="act" value="delay">Delay</button></form></lf-playground>
<lf-playground id="read" label="Agree it?"><form>
  <label><input type="checkbox" required> I have read it</label>
  <button name="act" value="agree">Agree</button></form></lf-playground>
<script>document.getElementById("yes").disabled = true;</script>`,
  );
  // What the author hears of the box, which has no name on purpose.
  await consumeBrowserErrors(page, "which has no name");
  const card = (await openQuestions(page)).locator(".lf-fp-work-item");
  // On its card a digit gives nothing the button shut on the page would, nor what goes
  // with a field the card doesn't show.
  for (const asked of ["Ship it?", "Delay it?", "Agree it?"]) {
    await card.filter({ hasText: asked }).focus();
    await page.keyboard.press("1");
  }
  await page.keyboard.press("Escape");
  await btn(page.locator("#ship"), "Wait").focus();
  await page.keyboard.press("1");
  await roundTrip(page);
  expect(await actions(served)).toEqual([]);
  await sending(page, "the answer", () => page.keyboard.press("2"));
  expect((await lastAction(served)).detail.values).toEqual({ act: "wait" });
});

test("an answer goes by the words its button shows", async ({ page, serve }) => {
  const served = await openDoc(
    serve,
    page,
    "Dinners",
    `<h1>Dinners</h1><style>
  #monday:not([aria-pressed="true"]) .back, #monday[aria-pressed="true"] .to { display: none }
  #friday small { display: block }
  [hidden] { display: none }
</style><div id="dinners">
<lf-playground id="swap" label="Swap Monday’s dinner?"><form>
  <button id="monday" name="swap" value="rice">Swap for <span class="to">rice</span><span
    class="back">potatoes</span></button></form></lf-playground>
<lf-playground id="order" label="And Friday’s?"><form>
  <button id="friday" name="cook" value="us">Pizza<small>from
    scratch</small></button>
  <button aria-label="Order pizza" name="cook" value="them">☎</button></form></lf-playground>
</div>`,
  );
  const monday = page.locator("#monday");
  const says = page.locator(".lf-live");

  await page.locator("#friday").focus();
  for (const [key, words] of [
    ["1", "Pizza from scratch"],
    ["2", "Order pizza"],
  ] as const) {
    await sending(page, words, () => page.keyboard.press(key));
    expect((await lastAction(served)).detail.says).toEqual({ cook: words });
  }

  // Each press records the words it was made on, and the button then shows its others.
  await monday.focus();
  await sending(page, "the swap", () => page.keyboard.press("1"));
  const answer = {
    values: { swap: "rice" },
    changed: [],
    says: { swap: "Swap for rice" },
  };
  expect((await lastAction(served)).detail).toEqual(answer);
  await expect(monday).toHaveText("Swap for potatoes", { useInnerText: true });
  await expect(page.locator("#dinners .lf-key-badge")).toHaveCount(0);
  await undo(page);
  await expect(says).toContainText("Undone: Swap for rice");
});

test("a button stays pressed until something changes", async ({ page, serve }) => {
  const output = '<output name="summary">Set <output for="size"></output></output>';
  // Where each form writes its sentence, and how wide its button is.
  const cards = {
    plain: { width: "auto", sentence: "" },
    details: {
      width: "100%",
      sentence: `<details><summary>Task</summary>${output}</details>`,
    },
    inline: { width: "auto", sentence: output },
  };
  const served = await openDoc(
    serve,
    page,
    "Cards",
    `<h1>Cards</h1>${Object.entries(cards)
      .map(
        ([
          id,
          { width, sentence },
        ]) => `<style>#${id}-save { width: ${width}; background: #222; color: #fff }</style>
<lf-playground id="${id}" label="Which ${id} size?"><form>
<label>Size <input name="size" value="3"></label>
<div style="display: flex; flex-wrap: wrap"><button id="${id}-save">Save</button><button type="reset">Start again</button></div>
${sentence}</form></lf-playground><p class="after">After</p>`,
      )
      .join("")}`,
  );
  const readBoxes = () =>
    page.evaluate(() =>
      [...document.querySelectorAll('[id$="-save"], .after')].map((at) => {
        const b = at.getBoundingClientRect();
        return [b.x, b.y, b.height, b.width].map(Math.round);
      }),
    );
  const before = await readBoxes();
  const save = page.locator("#plain-save");
  const size = page.locator("#plain").getByLabel("Size", { exact: true });
  // Done's pressed face stands over the page's own.
  const wears = async (button: Locator, pressed: boolean) => {
    await expect(button).toHaveAttribute("aria-pressed", String(pressed));
    await page.mouse.move(0, 0);
    expect(
      (await button.evaluate((n) => getComputedStyle(n).color)) ===
        "rgb(255, 255, 255)",
    ).toBe(!pressed);
    expect(await readBoxes()).toEqual(before);
  };
  const log: string[] = [];
  const reads = async (pressed: boolean, ...added: string[]) => {
    log.push(...added);
    await roundTrip(page);
    await wears(save, pressed);
    const recorded = (await served.readEvents())
      .filter((e) => (e.kind === "action" || e.kind === "undo") && e["verb"] !== "tune")
      .map((e) => String(e["verb"] ?? e.kind));
    expect(recorded).toEqual(log);
  };

  await reads(false);
  await save.focus();
  await sending(page, "the size", async () => {
    await page.keyboard.press("Enter");
    await page.keyboard.press("Enter");
  });
  await expect(save).toBeFocused();
  await reads(true, "choose");
  await reloadReady(page);
  await reads(true);
  await save.click();
  await reads(true);
  await undo(page);
  await reads(false, "undo");
  await save.focus();
  await sending(page, "the size again", async () => {
    await page.keyboard.down("Enter");
    await page.keyboard.down("Enter");
    await page.keyboard.up("Enter");
  });
  await reads(true, "choose");
  await size.press("Enter");
  await reads(true);
  await size.fill("4");
  await expect(save).toHaveAttribute("title", CHANGED);
  await sending(page, "the new size", () => save.dblclick());
  await reads(true, "choose");
  // A change made between two quick presses is sent.
  await sending(page, "the fifth size", async () => {
    await size.fill("5");
    await save.click();
    await size.fill("6");
    await save.click();
  });
  await reads(true, "choose", "choose");
  expect((await lastAction(served)).detail.values).toEqual({ size: "6" });

  // The other forms press and release in the boxes they stood in.
  for (const id of ["details", "inline"])
    await test.step(`the ${id} form keeps its boxes`, async () => {
      const button = page.locator(`#${id}-save`);
      await sending(page, `the ${id} size`, () => button.click());
      await roundTrip(page);
      await wears(button, true);
      await undo(page);
      await roundTrip(page);
      await wears(button, false);
    });
});

test("a text box grows with its words", async ({ page, serve }) => {
  const forms = [
    { controls: "", style: "", fits: true },
    { controls: 'controls="top"', style: "", fits: true },
    { controls: 'controls="rail"', style: "", fits: true },
    { controls: 'controls="top"', style: "wide", fits: true },
    { controls: "", style: "wide", fits: true },
    { controls: "", style: "box-sizing: border-box; padding: 8px", fits: true },
    { controls: "", style: "height: 60px", fits: false },
    { controls: "", style: "width: 100%", fits: true },
  ];
  await openDoc(
    serve,
    page,
    "Roll back",
    `<h1>Roll back</h1>${forms
      .map(({ controls, style }, at) => {
        const asks = style === "wide" ? 'cols="60"' : `style="${style}"`;
        return `<lf-playground id="roll-${at}" label="Roll back ${at}?" ${controls} data-width="available"><form>
<label>Condition <textarea name="condition" rows="3" ${asks}></textarea></label>
<label>By <input name="by"></label><button>Roll back to 4.11</button></form></lf-playground>`;
      })
      .join("")}`,
  );
  for (const [w, h] of [
    [1280, 800],
    [390, 844],
  ] as const) {
    await resized(page, w, h);
    for (const [at, { controls, style, fits }] of forms.entries())
      await test.step(`${controls || "plain"}, ${style || "default"}, ${w}px`, async () => {
        const box = page.locator(`#roll-${at}`).getByLabel("Condition");
        const readSize = () =>
          box.evaluate((el) => {
            const t = el as HTMLTextAreaElement;
            return [
              t.offsetWidth,
              t.offsetHeight,
              t.scrollHeight - t.clientHeight,
            ] as const;
          });
        const readLine = () =>
          box.evaluate((el) => Number.parseFloat(getComputedStyle(el).lineHeight));
        const readBeside = () =>
          box.evaluate((el) => {
            const t = el as HTMLTextAreaElement;
            const one = t.getBoundingClientRect();
            const two = (
              t.form!.elements.namedItem("by") as HTMLElement
            ).getBoundingClientRect();
            return [two.x - one.x, two.y - one.y] as const;
          });

        await box.fill("");
        const [width, height] = await readSize();
        const apart = await readBeside();
        if (controls) {
          expect(width).toBeGreaterThan(100);
          expect(height).toBeGreaterThanOrEqual(3 * (await readLine()));
        }
        if (fits) {
          // Three lines typed into it leave it, and the box beside it, as they were.
          await box.fill("Only if\nDana agrees\nby noon");
          expect(await readSize()).toEqual([width, height, 0]);
          expect(await readBeside()).toEqual(apart);
        }
        await box.fill("Only if Dana hasn't confirmed the fix by noon. ".repeat(12));
        const [after, taller, hidden] = await readSize();
        expect(after).toBe(width);
        if (controls) {
          expect(
            await box.evaluate(
              (el) =>
                el.getBoundingClientRect().right <=
                (el as HTMLTextAreaElement).form!.getBoundingClientRect().right + 1,
            ),
          ).toBe(true);
        }
        expect([taller > height, hidden <= 1]).toEqual([fits, fits]);
        expect(
          await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth),
        ).toBe(true);
      });
  }
});

test("a settled form with no submit button records its settings and asks nothing", async ({
  page,
  serve,
}) => {
  let source = PLAIN_PAGE.replace(/<button type="submit"[\s\S]*?<\/button>/g, "");
  source = source.replace('<lf-playground id="plan"', "$& settled");
  source = source.replace(
    "<output",
    '<button id="big" commandfor="plan" command="--set" value="seats=9">Big team</button><output',
  );
  const served = await openServed(serve, page, source);
  const url = page.url();
  expect(await questions(page)).toEqual([]);
  await btn(page, "Big team").click();
  await expect(page.locator("#total")).toHaveText("£72");
  await expect
    .poll(() => tunedValues(served, "plan"), {
      message: "the preset was never recorded",
    })
    .toEqual([{ seats: 9 }]);
  await reloadReady(page);
  await expect(page.locator("#total")).toHaveText("£72");
  await btn(page, "Start again").click();
  await expect(page.locator("#total")).toHaveText("£24");
  await page.getByLabel("Email", { exact: true }).fill("ada@example.com");
  await page.getByLabel("Email", { exact: true }).press("Enter");
  expect(page.url()).toBe(url);
  await expect
    .poll(async () => (await tunedValues(served, "plan")).at(-1), {
      message: "the settings were never recorded",
    })
    .toEqual({ email: "ada@example.com" });
  expect(await questions(page)).toEqual([]);
});

test("a setting tried is never marked as on its way to the agent", async ({
  isolatedSession,
  page,
  serve,
}) => {
  const served = await serve(PLAYGROUND_PAGE);
  await claimPage(served, isolatedSession.env);
  await openPage(page, served.url);
  await resized(page, 1440, 900);
  const pg = page.locator("#card-playground");
  const marks = page.locator(
    ["Queued", "Delivered", "Sent"]
      .flatMap((word) => [`[aria-label^="${word}"]`, `[title^="${word}"]`])
      .join(),
  );
  const radius = pg.getByRole("slider", { name: "Corner radius" });
  await sending(page, "the slider", () => radius.press("ArrowRight"));
  const tune = await lastAction(served);
  expect(tune).toMatchObject({ verb: "tune", attention: false });
  await expect(marks.filter({ visible: true })).toHaveCount(0);

  // The agent hears of it with the next message, which leaves it unmarked too.
  await served.pickUp([tune.id]);
  await told(page);
  await expect(marks.filter({ visible: true })).toHaveCount(0);
  await expect(radius).toHaveValue("13");

  // The settings are marked once the user sends them.
  const preset = pg.locator("#preset-dense");
  const compact = pg.locator("#compact");
  const bold = pg.locator("#tone-bold");
  await sending(page, "the dense preset", () => preset.click());
  const send = btn(pg, "Use these settings");
  await sending(page, "the settings", () => send.click());
  await expect(marks.filter({ visible: true })).not.toHaveCount(0);
  await expect(send).toHaveAttribute("title", /^Sent to /);
  for (const marked of [preset, compact, bold]) {
    await expect(marked).toHaveAttribute("data-lf-playground-sent", "");
    await expect(marked).not.toHaveAttribute("data-lf-playground-delivered");
  }

  // The button and sent controls show delivery once the agent has the answer, and keep
  // their delivered marks across edits and Reset.
  await served.pickUp([(await lastAction(served)).id]);
  await told(page);
  await expect(send).toHaveAttribute("title", /^Delivered to /);
  for (const marked of [send, preset, compact, bold])
    await expect(marked).toHaveAttribute("data-lf-playground-delivered", "");

  await sending(page, "a setting changed since", () => radius.press("ArrowRight"));
  await expect(send).toHaveAttribute("data-lf-playground-submit", "edited");
  await expect(send).toHaveAttribute("title", /^Changed since /);
  for (const marked of [send, preset, compact, bold])
    await expect(marked).toHaveAttribute("data-lf-playground-delivered", "");

  await sending(page, "resetting after delivery", () => btn(pg, "Reset").click());
  await expect(send).toHaveAttribute("data-lf-playground-submit", "edited");
  for (const marked of [preset, compact, bold]) {
    await expect(marked).toHaveAttribute("data-lf-playground-sent", "");
    await expect(marked).toHaveAttribute("data-lf-playground-delivered", "");
  }
  await expect(send).toHaveAttribute("data-lf-playground-delivered", "");
});

/** Two explorers of the same fields, and a script that logs each key as it runs. */
const ringExplorers = (script: string, key: string, points: number) =>
  leafPage(
    "Rings",
    `<h1>Rings</h1>${["first", "second"]
      .map(
        (ring) => `<lf-playground id="${ring}" settled><form>
<label><input type="checkbox" name="replica"> Replica</label>
<fieldset><legend>Load</legend><label><input type="radio" name="load" value="even" checked> Even</label><label><input type="radio" name="load" value="skewed"> Skewed</label></fieldset>
<label>Key <input name="key" value="${key}"></label>
<label>Hash <select name="hash"><option>md5</option><option>fnv</option></select></label>
<label>Points <input type="number" name="points" value="${points}"></label>
<label>Servers <input type="number" name="servers" value="4"></label></form>
<button id="${ring}-busy" commandfor="${ring}" command="--set" value="servers=9">Busy</button>
<p>Ring ${ring}</p></lf-playground>`,
      )
      .join("")}<p id="drawn"></p><script>
  document.getElementById("drawn").textContent = "${script}: " +
    [...document.querySelectorAll("lf-playground")].map(r => r.getAttribute("data-lf-playground-field-key")).join(", ");
</script>`,
  );

test("an explorer's settings show on the user's other device", async ({
  browser,
  page,
  serve,
}) => {
  const served = await openLive(serve, page, ringExplorers("one", "user:1", 128));
  const first = page.locator("#first");
  await first.getByLabel("Points").fill("64");
  await first.getByLabel("Hash").selectOption("fnv");
  await expect
    .poll(async () => (await tunedValues(served, "first")).slice(-1), {
      message: "the settings were never recorded",
    })
    .toEqual([{ points: 64, hash: "fnv" }]);

  const phone = await browser.newPage({ viewport: { width: 390, height: 844 } });
  await openPage(phone, served.baseUrl);
  const there = phone.locator("#first");
  await expect(there.getByLabel("Points")).toHaveValue("64");
  await expect(there.getByLabel("Hash")).toHaveValue("fnv");
  await there.getByRole("checkbox", { name: "Replica" }).check();
  await expect(first.getByRole("checkbox", { name: "Replica" })).toBeChecked();
  await expect(first.getByLabel("Points")).toHaveValue("64");
});

for (const then of [
  "",
  ", after a reload",
  ", but for one taken back",
  ", but for one unticked",
  ", with one unticked and restored",
])
  test(`settings that reach the server late leave the words typed on another device${then}`, async ({
    browser,
    page,
    serve,
  }) => {
    const served = await openDoc(
      serve,
      page,
      "Shed",
      `<lf-playground id="shed" label="Which shed?"><form>
<label><input type="checkbox" name="lit"> Lit</label>
<label><input type="checkbox" name="wide"> Wide</label>
<label>Note <input name="note"></label>
<button>Build it</button></form></lf-playground>`,
    );
    const phone = await (await browser.newContext()).newPage();
    await openPage(phone, served.baseUrl);
    const note = page.getByLabel("Note");
    await note.fill("Side");
    await expect(phone.getByLabel("Note")).toHaveValue("Side");

    await phone.route("**/api/event", refuse);
    for (const name of ["Lit", "Wide"]) {
      await phone.getByLabel(name).check();
      await expect
        .poll(async () => (await readTraffic(phone)).sends, {
          message: `${name} was never sent`,
        })
        .toBeGreaterThan(0);
    }
    await sending(page, "the note", () => note.fill("Side door"));
    const reloads = then.includes("reload");
    if (reloads) await reloadReady(phone);
    const wide = !then.includes("but for");
    if (then.includes("unticked")) await phone.getByLabel("Wide").uncheck();
    if (/back|restored/.test(then)) await phone.keyboard.press("ControlOrMeta+z");
    await expect(phone.getByLabel("Wide")).toBeChecked({ checked: wide });
    await phone.unroute("**/api/event", refuse);

    const all = { lit: true, ...(wide && { wide }), note: "Side door" };
    await expect.poll(() => lastValues(served)).toEqual([all]);
    for (const device of [page, phone]) {
      await expect(device.getByLabel("Note")).toHaveValue("Side door");
      await expect(device.getByLabel("Lit")).toBeChecked();
      await expect(device.getByLabel("Wide")).toBeChecked({ checked: wide });
    }
    if (!reloads) await consumeBrowserErrors(phone, httpErrorConsole(400));
  });

const ORDERS = leafPage(
  "Orders",
  `<h1>Orders</h1><lf-playground id="orders" label="Packing" settled><form>${["Arch", "Jars", "Urns"].map((name) => `<label>${name} <select name="${name.toLowerCase()}"><option>To pack</option><option>Ready</option></select></label>`).join("")}</form></lf-playground>`,
);
const order = (page: Page, name: string) =>
  page.locator(`select[name="${name.toLowerCase()}"]`);
const keptActs = (page: Page) =>
  page.evaluate(() =>
    Object.keys(localStorage)
      .filter((key) => key.includes("lf-unsent-act:"))
      .join(),
  );
async function markOffline(page: Page, name: string, state = "Ready") {
  const before = await keptActs(page);
  await order(page, name).selectOption(state);
  await page.getByRole("heading", { name: "Orders" }).click();
  await expect.poll(() => keptActs(page)).not.toBe(before);
}
async function undoMark(page: Page, name: string, state = "To pack") {
  await page.keyboard.press("ControlOrMeta+z");
  await expect(order(page, name)).toHaveValue(state);
}

for (const undoes of [false, true])
  for (const leaves of ["reloads", "closes"])
    test(`marks made without a signal last as the tab ${leaves} (undoes=${undoes})`, async ({
      page,
      serve,
    }) => {
      const served = await openLive(serve, page, ORDERS);
      await sending(page, "the jars", () => order(page, "Jars").selectOption("Ready"));
      await roundTrip(page);
      await page.route("**/api/**", refuse);
      await markOffline(page, "Arch");
      if (undoes) {
        await markOffline(page, "Jars", "To pack");
        await undoMark(page, "Jars", "Ready");
      }
      await expect(order(page, "Arch")).toHaveValue("Ready");
      const again = leaves === "closes" ? await page.context().newPage() : page;
      if (leaves === "closes") {
        await page.close();
        await openPage(again, served.url);
      } else {
        await page.unroute("**/api/**", refuse);
        await reloadReady(page);
      }
      const marked = { arch: "Ready", jars: "Ready" };
      await expect.poll(() => lastValues(served)).toEqual([marked]);
      for (const name of ["Arch", "Jars"])
        await expect(order(again, name)).toHaveValue("Ready");
    });

const setTo = (label: string, value: string | boolean) => async (page: Page) => {
  const field = page.getByLabel(label);
  if (typeof value === "boolean") return field.setChecked(value);
  await field.fill(value);
  await field.blur();
};
const undone = (page: Page) => page.keyboard.press("ControlOrMeta+z");
for (const [name, here, there, want] of [
  ["words typed in it", setTo("Note", "Al"), [setTo("Note", "Bo")], { note: "Bo" }],
  ["it emptied", setTo("Note", ""), [setTo("Note", "Bo")], { note: "Bo" }],
  [
    "one tick of two",
    setTo("Lit", true),
    [setTo("Lit", true), setTo("Wide", true)],
    { note: "Side", lit: true, wide: true },
  ],
  [
    "two changes taken back",
    setTo("Note", "Al"),
    [setTo("Lit", true), setTo("Lit", false), setTo("Wide", true), undone, undone],
    { note: "Al", lit: true },
  ],
] as const)
  test(
    `what is set with no signal stands over another device's change to the same field (${name})`,
    { tag: ["@firefox", "@webkit"] },
    async ({ browser, page, serve }) => {
      const served = await openDoc(
        serve,
        page,
        "Shed",
        `<lf-playground id="shed" label="Which shed?"><form>
<label><input type="checkbox" name="lit"> Lit</label>
<label><input type="checkbox" name="wide"> Wide</label>
<label>Note <input name="note"></label>
<button>Build it</button></form></lf-playground>`,
      );
      await setTo("Note", "Side")(page);
      await expect.poll(() => lastValues(served)).toEqual([{ note: "Side" }]);
      const phone = await (await browser.newContext()).newPage();
      await openPage(phone, served.baseUrl);
      await expect(phone.getByLabel("Note")).toHaveValue("Side");

      await phone.context().setOffline(true);
      for (const act of there) {
        const before = await keptActs(phone);
        await act(phone);
        await expect.poll(() => keptActs(phone)).not.toBe(before);
      }
      await sending(page, "the other device's change", () => here(page));
      const theirs = await lastValues(served);
      await phone.context().setOffline(false);

      await expect.poll(() => lastValues(served)).toEqual([want]);
      const shows = async (values: Record<string, unknown>) => {
        const all = { lit: false, wide: false, note: "", ...values };
        for (const device of [page, phone])
          await expect.poll(() => fieldValues(device.locator("#shed"))).toEqual(all);
      };
      await shows(want);
      // The words set here give way to the other device's later ones, and come back.
      drainBrowserErrors(page, { code: "words-left-screen", words: "Al" });
      await undo(phone);
      await shows(theirs[0]!);
      takeBrowserErrors(phone);
    },
  );

for (const [field, change, theirs] of [
  ["the same field", setTo("Note", "Bo"), { note: "Bo" }],
  ["another field", setTo("Lit", true), { note: "Side", lit: true }],
] as const)
  for (const undoes of ["the only change", "the later of two"] as const)
    for (const leaves of ["stays", "reloads"] as const)
      test(
        `what is taken back before the server answers stays so (the other device set ${field}, ${undoes} taken back, the tab ${leaves})`,
        { tag: ["@firefox", "@webkit"] },
        async ({ browser, page, serve }) => {
          const served = await openDoc(
            serve,
            page,
            "Shed",
            `<lf-playground id="shed" label="Which shed?"><form>
<label><input type="checkbox" name="lit"> Lit</label>
<label><input type="checkbox" name="wide"> Wide</label>
<label>Note <input name="note"></label>
<button>Build it</button></form></lf-playground>`,
          );
          await setTo("Note", "Side")(page);
          await expect.poll(() => lastValues(served)).toEqual([{ note: "Side" }]);
          const phone = await (await browser.newContext()).newPage();
          await openPage(phone, served.baseUrl);
          await expect(phone.getByLabel("Note")).toHaveValue("Side");
          const later = undoes === "the later of two";
          const want = { ...theirs, ...(later && { note: "Al" }) };
          await holdRoutes(phone, "**/api/event", async () => {
            for (const act of [
              setTo("Note", "Al"),
              ...(later ? [setTo("Wide", true)] : []),
            ]) {
              const before = await keptActs(phone);
              await act(phone);
              await expect.poll(() => keptActs(phone)).not.toBe(before);
            }
            await sending(page, "the other device's change", () => change(page));
            await told(phone);
            await phone.keyboard.press("ControlOrMeta+z");
            await expect(phone.getByLabel("Wide")).not.toBeChecked();
            await expect(phone.getByLabel("Note")).toHaveValue(
              later ? "Al" : theirs.note,
            );
            if (leaves === "reloads") await phone.reload({ waitUntil: "commit" });
          });
          if (leaves === "reloads") await waitUntilReady(phone);
          await roundTrip(phone);
          await expect.poll(() => lastValues(served)).toEqual([want]);
          // Anything the form still held as the user's would be recorded once they pause.
          await setTo("Wide", true)(phone);
          await expect
            .poll(() => lastValues(served))
            .toEqual([{ ...want, wide: true }]);
          for (const device of [phone, page]) takeBrowserErrors(device);
        },
      );

for (const earlier of ["", ", after an earlier change"])
  test(`a change whose undo is refused stands${earlier}`, async ({ page, serve }) => {
    const served = await openDoc(
      serve,
      page,
      "Shed",
      `<lf-playground id="shed" label="Which shed?"><form>
<label><input type="checkbox" name="wide"> Wide</label>
<label>Note <input name="note"></label>
<button>Build it</button></form></lf-playground>`,
    );
    const held = await holdMatching(page, () => true);
    try {
      const acts = [];
      if (earlier) {
        await setTo("Note", "Al")(page);
        acts.push(await held.next());
      }
      const before = await keptActs(page);
      await setTo("Wide", true)(page);
      await expect.poll(() => keptActs(page)).not.toBe(before);
      if (!earlier) acts.push(await held.next());
      await page.keyboard.press("ControlOrMeta+z");
      await expect(page.getByLabel("Wide")).not.toBeChecked();
      await acts[0]!.continue();
      if (earlier) await (await held.next()).continue();
      const undo = await held.next();
      expect(undo.request().postDataJSON().kind).toBe("undo");
      await undo.fulfill({ json: { ok: false, final: true, error: "refused undo" } });
    } finally {
      await held.release();
    }
    await expect(page.getByLabel("Wide")).toBeChecked();
    // Anything the form still held as the user's would be recorded once they pause.
    await setTo("Note", "Bo")(page);
    await expect.poll(() => lastValues(served)).toEqual([{ note: "Bo", wide: true }]);
    const acts = (await actions(served)).map(({ detail }) => detail.values);
    expect(acts).toEqual([
      ...(earlier ? [{ note: "Al" }] : []),
      { ...(earlier && { note: "Al" }), wide: true },
      { note: "Bo", wide: true },
    ]);
  });

test("a tab reloaded with its first change admitted and its second on the way keeps both", async ({
  page,
  serve,
}) => {
  const served = await openDoc(
    serve,
    page,
    "Shed",
    `<lf-playground id="shed" label="Which shed?"><form>
<label><input type="checkbox" name="wide"> Wide</label>
<label>Note <input name="note"></label>
<button>Build it</button></form></lf-playground>`,
  );
  const held = await holdMatching(page, () => true);
  await setTo("Note", "Al")(page);
  const first = await held.next();
  const before = await keptActs(page);
  await setTo("Wide", true)(page);
  await expect.poll(() => keptActs(page)).not.toBe(before);
  await first.continue();
  await held.next();
  await page.reload({ waitUntil: "commit" });
  await held.release();
  await waitUntilReady(page);
  await expect.poll(() => lastValues(served)).toEqual([{ note: "Al", wide: true }]);
  await expect(page.getByLabel("Note")).toHaveValue("Al");
  await expect(page.getByLabel("Wide")).toBeChecked();
});

test("an untick stands though the server refuses it after it took the tick", async ({
  browser,
  page,
  serve,
}) => {
  const served = await openDoc(
    serve,
    page,
    "Shed",
    `<lf-playground id="shed" label="Which shed?"><form>
<label><input type="checkbox" name="lit"> Lit</label>
<label><input type="checkbox" name="wide"> Wide</label>
<label>Note <input name="note"></label>
<button>Build it</button></form></lf-playground>`,
  );
  await setTo("Note", "Side")(page);
  await expect.poll(() => lastValues(served)).toEqual([{ note: "Side" }]);
  const phone = await (await browser.newContext()).newPage();
  await openPage(phone, served.baseUrl);
  await expect(phone.getByLabel("Note")).toHaveValue("Side");
  const held = await holdMatching(phone, () => true);
  const change = async (label: string, value: boolean) => {
    const before = await keptActs(phone);
    await setTo(label, value)(phone);
    await expect.poll(() => keptActs(phone)).not.toBe(before);
  };
  await change("Lit", true);
  const tick = await held.next();
  await change("Wide", true);
  await tick.continue();
  const wide = await held.next();
  await change("Lit", false);
  await sending(page, "the other device's note", () => setTo("Note", "Bo")(page));
  await wide.continue();
  await held.release();
  await expect.poll(() => lastValues(served)).toEqual([{ note: "Bo", wide: true }]);
  for (const device of [phone, page]) {
    await expect(device.getByLabel("Lit")).not.toBeChecked();
    takeBrowserErrors(device);
  }
});

test("another device's change to a setting whose undo was refused stands", async ({
  browser,
  page,
  serve,
}) => {
  const served = await openDoc(
    serve,
    page,
    "Shed",
    `<lf-playground id="shed" label="Which shed?"><form>
<label><input type="checkbox" name="lit"> Lit</label>
<label><input type="checkbox" name="wide"> Wide</label>
<label>Note <input name="note"></label>
<button>Build it</button></form></lf-playground>`,
  );
  await setTo("Note", "Side")(page);
  await expect.poll(() => lastValues(served)).toEqual([{ note: "Side" }]);
  const phone = await (await browser.newContext()).newPage();
  await openPage(phone, served.baseUrl);
  await expect(phone.getByLabel("Note")).toHaveValue("Side");
  const held = await holdMatching(phone, () => true);
  await setTo("Wide", true)(phone);
  const tick = await held.next();
  await phone.keyboard.press("ControlOrMeta+z");
  await expect(phone.getByLabel("Wide")).not.toBeChecked();
  await tick.continue();
  await (
    await held.next()
  ).fulfill({ json: { ok: false, final: true, error: "refused undo" } });
  await expect(phone.getByLabel("Wide")).toBeChecked();
  await expect(page.getByLabel("Wide")).toBeChecked();

  await setTo("Note", "Al")(phone);
  const note = await held.next();
  await sending(page, "the untick", () => setTo("Wide", false)(page));
  await note.continue();
  await held.release();
  await expect.poll(() => lastValues(served)).toEqual([{ note: "Al" }]);
  for (const device of [phone, page]) {
    await expect(device.getByLabel("Wide")).not.toBeChecked();
    takeBrowserErrors(device);
  }
});

test("a setting that comes with a new version shows on the other device", async ({
  browser,
  page,
  serve,
}) => {
  const version = (size: number) =>
    leafPage(
      "Look",
      `<h1>Look</h1><lf-playground id="look" label="Which look?" settled><form>
<label>Size <input type="number" name="size" value="${size}"></label>
<label><input type="radio" name="width" value="desktop" checked> Desktop</label>
<label><input type="radio" name="width" value="phone"> Phone</label>
</form></lf-playground>`,
    );
  const served = await serve(version(12));
  await openPage(page, served.baseUrl);
  const other = await browser.newPage();
  await openPage(other, served.baseUrl);
  // The other device hears of the pick and the version at once, as its signal comes back.
  await other.context().setOffline(true);
  await page.getByRole("radio", { name: "Phone" }).check();
  await served.publish(2, version(7), "start on another size");
  await expect
    .poll(() => tunedValues(served, "look"), { message: "the pick was never recorded" })
    .toEqual([{ width: "phone" }]);
  await other.context().setOffline(false);
  await waitForRevision(other, 2);
  await expect(other.getByLabel("Size")).toHaveValue("7");
  await told(other);
  await expect(other.getByRole("radio", { name: "Phone" })).toBeChecked();
  await consumeBrowserErrors(other, {
    chromiumOnly: true,
    text: "Failed to load resource: net::ERR_INTERNET_DISCONNECTED",
  });
});

test("undo takes back one change in an explorer", async ({ page, serve }) => {
  await openLive(serve, page, ringExplorers("one", "user:1", 128));
  const says = page.locator(".lf-live");
  const first = page.locator("#first");
  const replica = first.getByRole("checkbox", { name: "Replica" });
  const skewed = first.getByRole("radio", { name: "Skewed" });
  const hashField = first.getByLabel("Hash");
  for (const change of [
    () => replica.check(),
    () => skewed.check(),
    async () => {
      await hashField.selectOption("fnv");
    },
  ]) {
    await sending(page, "a setting", change);
  }
  await undo(page);
  await expect(says).toContainText("Undone: Changed your choice");
  await expect(hashField).toHaveValue("md5");
  await expect(skewed).toBeChecked();
  await reloadReady(page);
  await undo(page);
  await expect(skewed).not.toBeChecked();
  await expect(replica).toBeChecked();
});

test("Enter and a reworded sentence leave the answer that stands", async ({
  page,
  serve,
}) => {
  const source = TICKET_PAGE.replaceAll("textarea", "input").replace(
    "<button>Send it</button>",
    '<button name="act" value="approve">Approve</button>' +
      '<button name="act" value="hold">Hold</button>',
  );
  const served = await openLive(serve, page, source);
  const playground = page.locator("#ticket");
  const note = page.getByLabel("Note");
  await sending(page, "the answer", () => btn(page, "Hold").click());
  await note.fill("Ask first");
  await sending(page, "the newer note", () => note.press("Enter"));
  const values = (await lastAction(served)).detail.values;
  expect([values["act"], values["note"]]).toEqual(["hold", "Ask first"]);

  await btn(page, "Hold").focus();
  await publish(served, page, 2, source.replace("Do it", "Now do it"), "reworded");
  await expect(playground.locator("output[name=summary]")).toContainText("Now do it");
  await expect(playground).toHaveAttribute(CHOSEN, /hold/);
});

test("an explorer keeps what the user set as its page reloads", async ({
  page,
  serve,
}) => {
  const served = await openLive(serve, page, ringExplorers("one", "user:1", 128));
  const first = page.locator("#first");
  const second = page.locator("#second");
  await first.getByRole("checkbox", { name: "Replica" }).check();
  await first.getByRole("radio", { name: "Skewed" }).check();
  await first.getByLabel("Key").fill("cart:42");
  await first.getByLabel("Hash").selectOption("fnv");
  await btn(first, "Busy").click();
  await second.getByLabel("Key").fill("cart:7");
  const settings = {
    replica: true,
    load: "skewed",
    key: "cart:42",
    hash: "fnv",
    points: 128,
    servers: 9,
  };
  const others = { replica: false, load: "even", hash: "md5", servers: 4 };
  expect(await fieldValues(first)).toEqual(settings);

  await reloadReady(page);
  await expect(page.locator("#drawn")).toHaveText("one: cart:42, cart:7");
  expect(await fieldValues(first)).toEqual(settings);
  expect(await fieldValues(second)).toEqual({
    ...others,
    key: "cart:7",
    points: 128,
  });

  // A revision waits while the user is in a field.
  await page.getByRole("heading", { name: "Rings" }).click();
  await publish(served, page, 2, ringExplorers("two", "user:2", 16), "an answer");
  await expect(page.locator("#drawn")).toHaveText("two: cart:42, cart:7");
  expect(await fieldValues(first)).toEqual({ ...settings, points: 16 });
  expect(await fieldValues(second)).toEqual({
    ...others,
    key: "cart:7",
    points: 16,
  });

  await roundTrip(page);
  const { points: _ignored, ...changed } = settings;
  expect((await tunedValues(served, "first")).at(-1)).toEqual(changed);
  expect((await tunedValues(served, "second")).at(-1)).toEqual({ key: "cart:7" });
  expect(await questions(page)).toEqual([]);
});

test("a second form keeps what the user set and the choice leaves it out", async ({
  page,
  serve,
}) => {
  const cards = (script: string, zoom: number) =>
    leafPage(
      "Cards",
      "<h1>Cards</h1>" +
        (["explorer", "sender"] as const)
          .map(
            (kind) => `<lf-group id="${kind}-q" label="Which ${kind} card?">
<lf-playground id="${kind}"${kind === "explorer" ? " settled" : ""}>
<form>
  <label>Theme <select id="${kind}-theme" name="theme"><option>light</option><option>dark</option></select></label>
  <label><input type="checkbox" name="grid"> Grid</label>
  <label>Caption <input name="caption" value="A card"></label>
  <label>Zoom <input type="number" name="zoom" value="${zoom}"></label>
</form>
<form><label>Radius <input type="number" name="radius" value="4"></label>
  ${kind === "explorer" ? "" : "<button>Use these settings</button>"}<button type="reset">Reset</button></form>
<p id="${kind}-says"><output for="theme"></output>, <output for="grid"></output>,
  <output for="caption"></output>, <output for="zoom"></output></p>
<output name="summary">Use radius <output for="radius"></output>.</output>
</lf-playground></lf-group>`,
          )
          .join("") +
        `<script>window.script = '${script}';</script>`,
    );

  const served = await openLive(serve, page, cards("one", 100));
  const kinds = {
    explorer: page.locator("#explorer"),
    sender: page.locator("#sender"),
  };

  const stands = async (kind: "explorer" | "sender", caption: string, zoom: number) => {
    const pg = kinds[kind];
    await expect(page.locator(`#${kind}-says`)).toHaveText(
      `dark, on, ${caption}, ${zoom}`,
    );
    await expect(pg).toHaveAttribute(`${FIELD}theme`, "dark");
    await expect(pg.getByLabel("Theme")).toHaveValue("dark");
    await expect(pg.getByLabel("Grid")).toBeChecked();
    await expect(pg.getByLabel("Caption")).toHaveValue(caption);
    await expect(pg.getByLabel("Zoom")).toHaveValue(String(zoom));
  };
  for (const [kind, pg] of Object.entries(kinds)) {
    await pg.getByLabel("Theme").selectOption("dark");
    await pg.getByLabel("Grid").check();
    await pg.getByLabel("Caption").fill(`The ${kind}`);
    await pg.getByLabel("Radius").fill("8");
  }
  await page.getByRole("heading", { name: "Cards" }).click();
  await roundTrip(page);
  await reloadReady(page);
  await stands("explorer", "The explorer", 100);
  await stands("sender", "The sender", 100);
  await expect(panelField(page)).toHaveJSProperty("value", "");
  await publish(served, page, 2, cards("two", 50), "an answer");
  await stands("explorer", "The explorer", 50);
  await stands("sender", "The sender", 50);
  await btn(kinds.sender, "Reset", true).click();
  await stands("sender", "The sender", 50);
  await sending(page, "card", () => btn(kinds.sender, "Use these settings").click());
  const made = await actions(served);
  expect(made.at(-1)?.verb).toBe("choose");
  expect(made.at(-1)?.detail.values).toEqual({ radius: 4 });
  const settings = Object.fromEntries(
    made.slice(0, -1).map((e) => [e.widget, e.detail.values]),
  );
  const seen = { theme: "dark", grid: true };
  expect(settings["sender"]).toEqual({ ...seen, caption: "The sender" });
  expect(settings["explorer"]).toEqual({ ...seen, caption: "The explorer", radius: 8 });
});

test("an explorer's settings outlast a change to the page's script", async ({
  page,
  serve,
}) => {
  const source = (unit: string) =>
    leafPage(
      "Fares",
      `<h1>Fares</h1><lf-playground id="fares" label="Fares" settled><form>
<label>Riders <input type="range" name="riders" id="riders" min="0" max="9" value="2"></label>
<label>Stops <input type="number" name="stops" value="3"></label>
<label>Night <input type="checkbox" name="night"></label>
<label>Line <input name="line" value="Harbour"></label></form><p id="total"></p></lf-playground>
<script type="module">
  const form = document.querySelector("#fares form");
  const draw = () => {
    const total = document.getElementById("total");
    const words = \`\${form.elements.riders.value * form.elements.stops.value} ${unit}\`;
    if (total.textContent !== words) total.textContent = words;
  };
  form.addEventListener("input", draw);
  draw();
</script>`,
    );
  const served = await openLive(serve, page, source("tickets"));
  const riders = page.getByLabel("Riders");
  const total = page.locator("#total");
  await expect(total).toHaveText("6 tickets");
  await riders.press("ArrowRight");
  await page.getByLabel("Stops").fill("5");
  await page.getByLabel("Night").check();
  await page.getByLabel("Line").fill("Hill");
  await expect(total).toHaveText("15 tickets");
  const kept = async () => {
    await waitUntilReady(page);
    await expect(total).toHaveText("15 fares");
    await expect(riders).toHaveValue("3");
    await expect(page.getByLabel("Stops")).toHaveValue("5");
    await expect(page.getByLabel("Night")).toBeChecked();
    await expect(page.getByLabel("Line")).toHaveValue("Hill");
  };
  await page.getByLabel("Night").focus();
  await publish(served, page, 2, source("fares"), "two");
  await kept();
  await page.reload();
  await kept();
  expect((await tunedValues(served, "fares")).at(-1)).toEqual({
    riders: 3,
    stops: 5,
    night: true,
    line: "Hill",
  });
});

for (const controls of ["top", "rail"] as const) {
  test(`Leaf's own layout keeps the form and its send in view (${controls})`, async ({
    page,
    serve,
  }) => {
    const settings = rep(
      24,
      (n) =>
        `<label>Setting ${n} <input type="range" name="s${n}" value="5" max="9"></label>`,
    );
    const outputs = rep(23, (i) => `<output for='s${i + 1}'></output>`, ", ");
    await openDoc(
      serve,
      page,
      "Tall preview",
      `<h1>Tall preview</h1><lf-group id="tall-q" label="Which settings?">
<lf-playground id="tall" controls="${controls}" data-width="available"><form>${settings}<footer><button>Use these settings</button><button type='reset'>Reset</button><output name="summary">Set <output for='s0'></output> then ${outputs}.</output></footer></form><div>${"<p>The preview runs past the window.</p>".repeat(60)}</div></lf-playground></lf-group>`,
    );
    const form = page.locator("#tall > form");
    const sentence = page.locator("#tall output[name=summary]");
    const send = btn(page, "Use these settings");
    const more = page.locator("#tall footer [popovertarget]").first();
    let box = { x: 0, y: 0, width: 0, height: 0 };
    let lastHeight = 0;
    for (const [width, height] of [
      [1280, 800],
      [390, 844],
    ] as const) {
      lastHeight = height;
      await resized(page, width, height);
      await page.mouse.move(width / 3, height - 60);
      await page.mouse.wheel(0, 1500);
      await scrollSettled(page);
      box = await boxOf(form);
      expect(box.y).toBeGreaterThanOrEqual(0);
      expect(box.y + box.height).toBeLessThanOrEqual(height);
      for (const part of [send, more]) {
        expect(await isInWindow(part)).toBe(true);
        expect(await isUncovered(part)).toBe(true);
      }
      expect(
        await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth),
      ).toBe(true);
      await page.getByLabel("Setting 23", { exact: true }).press("ArrowRight");
      await more.click();
      expect(await isInWindow(sentence)).toBe(true);
      expect(await isUncovered(sentence.locator("output").last())).toBe(true);
      await more.click();
    }
    expect((await boxOf(page.locator("#tall > div"))).y).toBeLessThan(box.y);
    expect(box.height).toBeLessThanOrEqual(lastHeight / 2 + 1);
  });
}

test("a rail keeps its settings even and its scene above them", async ({
  page,
  serve,
}) => {
  const served = await serve(
    leafPage(
      "Rail",
      `<h1>Rail</h1><lf-playground id="rail" label="Which inbox?" controls="rail" data-width="available"><form><fieldset id="design"><legend>Design</legend>
<label><input type="radio" name="design" value="deck" checked>Focus deck<small>One question at a time</small></label>
<label><input type="radio" name="design" value="split">Triage split in two panes<small>A list beside the question</small></label>
<label><input type="radio" name="design" value="brief">Living brief</label></fieldset>
<footer><button>Pick this inbox design</button><button type="reset">Reset</button></footer></form>
<form><fieldset><legend>Preview width</legend><label><input type="radio" name="width" value="wide" checked>Desktop</label><label><input type="radio" name="width" value="phone">Phone</label></fieldset></form>
<div id="preview">Preview</div></lf-playground>`,
    ),
  );
  await page.clock.install();
  await openPage(page, served.url);
  await resized(page, 1280, 800);
  const group = await boxOf(page.locator("#design"));
  const edges = await page.locator("#design > label").evaluateAll((labels) => {
    const byRow = new Map<number, DOMRect[]>();
    for (const l of labels) {
      const r = l.getBoundingClientRect();
      const k = Math.round(r.top);
      byRow.set(k, [...(byRow.get(k) ?? []), r]);
    }
    return [...byRow.values()].map((row) => Math.max(...row.map((b) => b.right)));
  });
  expect(edges.length).toBeGreaterThan(1);
  // Each row ends at the track's padding.
  for (const edge of edges) expectNear(edge, group.x + group.width - 3, 1);

  const send = await boxOf(btn(page, "Pick this inbox design", true));
  const reset = await boxOf(btn(page, "Reset", true));
  expect(send.x + send.width).toBeLessThanOrEqual(reset.x);
  expect(reset.y).toBeLessThan(send.y + send.height);
  expect(send.y).toBeLessThan(reset.y + reset.height);

  const scene = await boxOf(page.locator("#rail > form ~ form"));
  const settings = await boxOf(page.locator("#rail > form:first-of-type"));
  const preview = await boxOf(page.locator("#rail > #preview"));
  expect(scene.y + scene.height).toBeLessThanOrEqual(Math.min(settings.y, preview.y));
  expect(scene.x + scene.width).toBeGreaterThanOrEqual(settings.x + settings.width - 1);
  const split = page.getByRole("radio", {
    name: "Triage split in two panes A list beside the question",
  });
  const option = page.locator("#design > label").nth(1);
  const tip = page.locator(PREVIEW);
  await option.hover();
  await dwelt(page);
  await expect(tip).toHaveText("A list beside the question");
  await option.click();
  await expect(split).toBeChecked();
  await expect(tip).toHaveCount(0);
  await page.keyboard.press("Tab");
  await page.keyboard.press("Tab");
  await expect(page.locator("#rail [type=reset]")).toBeFocused();
  await expect(tip).toContainText("Reset");
});

test("Tab brings each setting out from under the buttons", async ({ page, serve }) => {
  const fields = rep(
    12,
    (n) => `<label>Setting ${n} <input name="s${n}" value="${n}"></label>`,
  );
  await openDoc(
    serve,
    page,
    "Columns",
    `<h1>Columns</h1>${["rail", "top"]
      .map(
        (
          controls,
        ) => `<lf-playground id="${controls}" label="Which?" controls="${controls}"
data-width="available"><form>${fields}<footer><button>Use these</button>
<button type="reset">Reset</button><output name="summary">Set
<output for="s0"></output> first.</output></footer></form><p>Preview</p></lf-playground>`,
      )
      .join("")}`,
  );
  for (const [controls, width, height] of [
    ["rail", 1280, 800],
    ["top", 390, 844],
  ] as const)
    await test.step(`controls ${controls}, ${width}x${height}`, async () => {
      await resized(page, width, height);
      const column = page.locator(`#${controls}`);
      await column.getByLabel("Setting 0", { exact: true }).focus();
      for (let n = 0; n < 12; n += 1) {
        await expect(column.getByLabel(`Setting ${n}`, { exact: true })).toBeFocused();
        expect(await isUncovered(page.locator(":focus")), `Setting ${n}`).toBe(true);
        await page.keyboard.press("Tab");
        await scrollSettled(page);
      }
      await expect(btn(column, "Use these")).toBeFocused();
    });
});

for (const [source, control] of [
  ["p-values", "#heads"],
  ["shadow-scale", ".ws-add"],
] as const) {
  test(`a published page's small controls take a finger (${source})`, async ({
    page,
    serve,
  }) => {
    await openExample(serve, page, source);
    await resized(page, 390, 844);
    const box = await boxOf(page.locator(control));
    expect(Math.min(box.width, box.height)).toBeGreaterThanOrEqual(24);
  });
}

test("the words the agent gets open from the buttons, and move nothing", async ({
  page,
  serve,
}) => {
  const served = await serve(
    leafPage(
      "Radius",
      `<h1>Radius</h1><lf-playground id="radius" label="Which radius?" controls="top">
<form><label>Radius <input name="radius" value="4"></label>
<footer><button>Use it</button><button type="reset">Reset</button>
<output name="summary">Round it by <output for="radius"></output> px.</output></footer>
</form><p>The preview.</p></lf-playground>`,
    ),
  );
  await openPage(page, served.url);
  const bar = page.locator("#radius > form");
  const words = page.locator("#radius output[name=summary]");
  const more = bar.locator("footer [popovertarget][aria-expanded]");
  await page.getByLabel("Radius", { exact: true }).fill("9");
  await expect(words).toBeHidden();
  const [bounds, button] = [await bar.boundingBox(), await more.boundingBox()];
  await more.click();
  await expect(words).toHaveText("Round it by 9 px.");
  await expect(words).toBeVisible();
  await expect(page.getByText("With the value of every choice.")).toBeVisible();
  await expect(more).toHaveAttribute("aria-expanded", "true");
  expect([await bar.boundingBox(), await more.boundingBox()]).toEqual([bounds, button]);
  await allowClipboard(page.context());
  expect(await copiedText(bar.getByRole("button", { name: "Copy" }))).toBe(
    "Round it by 9 px.",
  );
  await page.keyboard.press("Escape");
  await expect(words).toBeHidden();
  await expect(more).toBeFocused();
  await page.emulateMedia({ media: "print" });
  await expect(words).toBeVisible();
  await expect(more).toBeHidden();
  await page.emulateMedia({ media: null });
  // Shut, they are sent whole.
  await page.getByRole("button", { name: "Use it" }).click();
  await expect
    .poll(async () =>
      (await served.readEvents()).findLast(({ verb }) => verb === "choose"),
    )
    .toMatchObject({ detail: { says: { summary: "Round it by 9 px." } } });
});

const GAP = `<label>Gap <input type="range" name="gap" value="4" max="9"></label>`;
const TONE = `<fieldset><legend>Tone</legend><label><input type="radio" name="tone" value="loud"> Loud</label></fieldset>`;
test("a bar's buttons stand at the end of its settings, in no row of their own", async ({
  page,
  serve,
}) => {
  const bars = {
    "a section of sliders": `<fieldset>${GAP}</fieldset>`,
    "a section of questions": `<fieldset>${TONE}</fieldset>`,
    "a section with markup of its own": `<fieldset><div>${GAP}</div></fieldset>`,
    "one question": TONE,
  };
  const bar = (at: number, form: string) =>
    `<lf-playground id="bar-${at}" label="Which?" controls="top"><form>${form}</form><p>The preview.</p></lf-playground>`;
  await openDoc(
    serve,
    page,
    "Bars",
    `<h1>Bars</h1>${Object.values(bars)
      .map((markup, at) =>
        bar(at, `${markup}\n<footer><button>Use it</button></footer>`),
      )
      .join("")}<lf-playground id="buttons" label="Which?" controls="top"><form><footer>
<button>Approve the plan</button><button>Request changes</button><button>Hold for later</button>
</footer></form><p>The preview.</p></lf-playground>`,
  );
  for (const [at, settings] of Object.keys(bars).entries())
    await test.step(settings, async () => {
      const form = page.locator(`#bar-${at} form`);
      const field = await boxOf(form.locator("> fieldset"));
      const send = await boxOf(form.getByRole("button", { name: "Use it" }));
      expect(send.x).toBeGreaterThan(field.x + 100);
      expect(send.y).toBeLessThan(field.y + field.height);
    });
  await test.step("buttons alone share one row", async () => {
    const boxes = await Promise.all(
      (await page.locator("#buttons footer > button").all()).map(boxOf),
    );
    expect(new Set(boxes.map((each) => each.y)).size).toBe(1);
  });
});

test("a narrow pane of a workspace keeps the preview over its choices", async ({
  page,
  serve,
}) => {
  const served = await serve(
    leafPage(
      "Bench",
      `<header><h1>Bench</h1></header><div style="--lf-full-height: 1; display: grid; container-type: size; inline-size: 30rem; flex: 1">
<lf-playground id="pane" label="Which?" controls="top"><form><fieldset>${GAP.repeat(24)}</fieldset><footer><button>Use it</button></footer></form>
<div id="seen">${"<p>The preview.</p>".repeat(60)}</div></lf-playground></div>`,
      { layout: "workspace" },
    ),
  );
  await openPage(page, served.url);
  const [pane, seen, form] = [
    (await page.locator("#pane").boundingBox())!,
    (await page.locator("#seen").boundingBox())!,
    (await page.locator("#pane > form").boundingBox())!,
  ];
  expect(seen.height).toBeGreaterThan(300);
  expect(form.y).toBeGreaterThanOrEqual(seen.y + seen.height);
  expect(form.y + form.height).toBeLessThanOrEqual(pane.y + pane.height);
});

test("a preset pressed again still stands", async ({ page, serve }) => {
  const served = await serve(
    leafPage(
      "Reminder",
      `<h1>Reminder</h1><lf-playground id="remind" label="When?" controls="top"><form>
<fieldset>
<button id="late" commandfor="remind" command="--set" value="days=1">Late</button>
<button id="early" commandfor="remind" command="--set" value="days=7">Early</button>
</fieldset><label>Days before <input type="number" name="days" value="2"></label>
<footer><button>Use it</button><button type="reset">Reset</button></footer></form><p>The preview.</p></lf-playground>`,
    ),
  );
  await openPage(page, served.url);
  const days = page.getByRole("spinbutton", { name: "Days before" });
  const late = page.getByRole("button", { name: "Late" });
  const early = page.getByRole("button", { name: "Early" });
  await days.fill("5");
  await late.click();
  await expect(days).toHaveValue("1");
  // What was typed just before the press stands.
  await undo(page);
  await expect(days).toHaveValue("5");

  await late.click();
  await early.click();
  await pastADoublePress(page);
  await early.click();
  await expect(days).toHaveValue("7");
  await expect(early).toHaveAttribute("aria-pressed", "true");
});

test("what an option or a preset holds is drawn with it picked, and the rest as it stands", async ({
  page,
  serve,
}) => {
  const sample = '<span class="sample">Aa</span>';
  const served = await serve(
    leafPage(
      "Type",
      `<h1>Type</h1><style>
.sample { color: rgb(0, 0, 0); }
@container style(--lf-playground-field-ink: red) { .sample { color: rgb(200, 0, 0); } }
@container style(--lf-playground-field-weight: bold) { .sample { font-weight: 700; } }
</style><lf-playground id="type" label="Which type?"><form>
<button id="loud" commandfor="type" command="--set" value="ink=red&amp;weight=bold">Loud ${sample}</button>
<label id="black"><input type="radio" name="ink" value="black" checked> Black ${sample}</label>
<input type="radio" id="ink-red" name="ink" value="red"><label id="red" for="ink-red"> Red ${sample}</label>
<label id="light"><b><input type="radio" name="weight" value="light" checked> Light</b> ${sample}</label>
<label id="bold" style="--lf-playground-field-ink: red"><input type="radio" name="weight" value="bold"> Bold ${sample}</label>
<button>Use it</button></form>
<p id="proposed">${sample}</p></lf-playground>`,
    ),
  );
  await openPage(page, served.url);
  const drawn = () =>
    page.locator(".sample").evaluateAll((all) =>
      Object.fromEntries(
        all.map((each) => {
          const { color, fontWeight } = getComputedStyle(each);
          const red = color === "rgb(200, 0, 0)" ? "red" : "black";
          return [each.parentElement!.id, `${red} ${fontWeight}`];
        }),
      ),
    );
  const start = {
    loud: "red 700",
    black: "black 400",
    red: "red 400",
    light: "black 400",
    // The author's own setting stands beside the option's.
    bold: "red 700",
    proposed: "black 400",
  };
  expect(await drawn()).toEqual(start);
  await page.getByRole("radio", { name: "Red" }).click();
  await expect.poll(drawn).toEqual({ ...start, light: "red 400", proposed: "red 400" });
});

// An agent answers a press in the page, and on a phone everything else after the buttons is
// under the settings or a window further down.
test("on a phone, words after the button stay in view with it", async ({
  browser,
  serve,
}) => {
  const rows = Array.from(
    { length: 12 },
    (_, n) => `<label>Setting ${n} <input name="s${n}" value="${n}"></label>`,
  ).join("");
  const served = await serve(
    leafPage(
      "Settings",
      `<h1>Settings</h1><lf-playground id="many" label="Which settings?" controls="rail">
<form>${rows}<footer><button>Save</button><button type="reset">Reset</button>
<p id="came-of-it">Saved to settings.json.</p><p>${"Still open. ".repeat(80)}</p></footer></form>
<p>The preview.</p></lf-playground>`,
    ),
  );
  const context = await browser.newContext({
    viewport: { width: 390, height: 844 },
    hasTouch: true,
  });
  const page = await context.newPage();
  await openPage(page, served.url);
  await expect(page.getByRole("button", { name: "Save" })).toBeInViewport({ ratio: 1 });
  await expect(page.locator("#came-of-it")).toBeInViewport({ ratio: 1 });
  await expect(page.locator("#many input").first()).toBeInViewport({ ratio: 1 });
});

const PICTURES = ".lf-playground-picture";

/** A setting whose options carry words, and the script and markup that draw it. */
const lookPage = (preview: string, script = "", head = "") =>
  leafPage(
    "Look",
    `<h1>Look</h1><style>${head}</style>
<lf-playground id="look" label="Which look?" controls="top"><form>
<fieldset><legend>Tone</legend>${["calm", "loud", "plain"]
      .map(
        (tone, at) =>
          `<label id="${tone}"><input type="radio" name="tone" value="${tone}" ${at ? "" : "checked"}>${tone} <small>${tone} means this</small></label>`,
      )
      .join("")}</fieldset>
<label>Size <input type="range" name="size" min="10" max="40" value="20"></label>
<button>Use it</button></form>${preview}</lf-playground>
<div style="block-size: 200vh"></div>
<script>
  const form = document.querySelector("#look form"), { tone, size } = form.elements;
  ${script}
</script>`,
  );

const GOLD =
  '#look[data-lf-playground-field-tone="loud"] #said { background: gold } #look[data-lf-playground-field-tone="plain"] #said { font-weight: 900 }';

// The script works one field out from another.
const DRAWS = `
  const said = document.querySelector("#said");
  const draw = () => {
    const words = tone.value + " at " + size.value;
    if (said.textContent !== words) said.textContent = words;
  };
  form.addEventListener("input", ({ target }) => {
    if (target.name === "tone") size.value = { calm: 10, loud: 30, plain: 40 }[tone.value];
    draw();
  });
  draw();`;

test("aiming at an option pictures it alone, aiming at the legend shows all, and both leave the page as it was", async ({
  page,
  serve,
}) => {
  const served = await serve(
    lookPage('<p id="said"></p><p id="beside">Words beside it</p>', DRAWS, GOLD),
  );
  await page.clock.install();
  await openPage(page, served.url);
  const size = page.getByLabel("Size");
  await size.focus();
  await sending(page, "the size", async () => {
    await page.keyboard.press("ArrowRight");
    await page.clock.runFor(2000);
  });
  await page.evaluate(() => scrollTo({ top: 40, behavior: "instant" }));
  await scrollSettled(page);
  const standing = () =>
    page.evaluate(() => {
      const look = document.querySelector("#look")!;
      return {
        fields: look
          .getAttributeNames()
          .filter((name) => name.startsWith("data-lf-playground-field"))
          .map((name) => [name, look.getAttribute(name)]),
        form: [...new FormData(look.querySelector("form")!)],
        focus: document.activeElement!.getAttribute("name"),
        scroll: scrollY,
        said: document.querySelector("#said")!.textContent,
      };
    });
  const before = await standing();
  expect(before.said).toBe("calm at 21");
  expect(before.focus).toBe("size");
  expect(before.scroll).toBeGreaterThan(0);
  const recorded = await served.readEvents();
  expect(JSON.stringify(recorded)).toContain('"size":21');

  const pictures = page.locator(PICTURES);
  const visible = pictures.filter({ visible: true });
  const pointed = page.locator(".lf-playground-outcome[data-lf-pointed]");
  const loud = page.locator("#loud");
  const away = () => page.locator("h1").hover();
  await loud.hover();
  await dwelt(page);
  await expect(visible).toHaveCount(1);
  await expect(pointed).toContainText("loud means this");
  const loudShot = (await visible.first().screenshot()).toString("base64");
  await page.locator("#plain").hover();
  await expect(visible).toHaveCount(1);
  await expect(pointed).toContainText("plain means this");
  expect((await visible.first().screenshot()).toString("base64")).not.toBe(loudShot);
  // Hovering the setting's <legend> shows every option side by side.
  await page.locator("#look fieldset legend").hover();
  await expect(visible).toHaveCount(3);
  await expect(pointed).toHaveCount(0);
  const shots = [];
  for (const picture of await visible.all())
    shots.push((await picture.screenshot()).toString("base64"));
  expect(new Set(shots).size).toBe(3);
  expect(await standing()).toEqual(before);

  await page.keyboard.press("Escape");
  await expect(pictures).toHaveCount(0);
  await away();
  await dwelt(page);
  await loud.hover();
  await dwelt(page);
  await expect(visible).toHaveCount(1);
  await away();
  await dwelt(page);
  await expect(pictures).toHaveCount(0);

  expect(await standing()).toEqual(before);
  await page.clock.runFor(5000);
  await roundTrip(page);
  expect(await served.readEvents()).toEqual(recorded);

  // Tab reaches an option as the pointer does, and Escape leaves the reader on it.
  const calm = page.getByRole("radio", { name: "calm" });
  await tabOnto(calm);
  await expect(visible).toHaveCount(1);
  await expect(pointed).toContainText("calm means this");
  // The keyboard hears that a tooltip stands as the page next draws.
  await rendered(page);
  await page.keyboard.press("Escape");
  await expect(pictures).toHaveCount(0);
  await expect(calm).toBeFocused();
  // Put away, they stay away while the reader steps through the setting's options.
  await page.keyboard.press("ArrowRight");
  await expect(page.getByRole("radio", { name: "loud" })).toBeFocused();
  await dwelt(page);
  await expect(pictures).toHaveCount(0);
});

test("Escape puts the pictures away before it closes the panel", async ({
  page,
  serve,
}) => {
  const served = await serve(lookPage('<p id="said"></p>', DRAWS, GOLD));
  await openPage(page, served.url);
  const questions = await openQuestions(page);
  await page.locator("#loud").hover();
  await expect(page.locator(PICTURES)).toHaveCount(3);
  await expect(page.locator(PICTURES).filter({ visible: true })).toHaveCount(1);
  await page.keyboard.press("Escape");
  await expect(page.locator(PICTURES)).toHaveCount(0);
  await expect(questions).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(questions).toBeHidden();
});

test("pictures hang under the settings with a thread open on one of them", async ({
  page,
  serve,
}) => {
  const served = await serve(lookPage('<p id="said"></p>', DRAWS, GOLD), {
    events: [commentOn("loud")],
  });
  await openPage(page, served.url);
  await page.keyboard.press("t");
  await expect(page.locator(".lf-page-thread")).toBeVisible();
  await page.locator("#loud").hover();
  const shown = page.locator(".lf-playground-pictures");
  await expect(shown).toBeVisible();
  const [pictures, form, setting] = [
    await boxOf(shown),
    await boxOf(page.locator("#look form")),
    await boxOf(page.locator("#look fieldset")),
  ];
  // Under the form by the gap between them.
  expectNear(pictures.y, form.y + form.height, 8);
  expectNear(pictures.x, setting.x, 1);
});

test("pictures beside a rail stand level with their setting, inside the window", async ({
  page,
  serve,
}) => {
  const served = await serve(
    lookPage(
      '<p id="said" style="min-block-size: 200vh"></p>',
      DRAWS,
      `${GOLD} fieldset { margin-block-start: 200px }`,
    ).replace('controls="top"', 'controls="rail"'),
  );
  await openPage(page, served.url);
  const shown = page.locator(".lf-playground-pictures");
  // Where they don't fit below the setting's top, they stand on its foot.
  for (const [edge, height, top] of [
    ["top", 900, 0],
    ["top", 900, 150],
    ["bottom", 560, 0],
  ] as const) {
    await page.setViewportSize({ width: 1280, height });
    await page.evaluate((top) => scrollTo({ top, behavior: "instant" }), top);
    await scrollSettled(page);
    await page.locator("#loud").hover();
    await expect(shown).toBeVisible();
    const edgeOf = (at: Locator) =>
      at.evaluate((node, edge) => node.getBoundingClientRect()[edge], edge);
    expectNear(await edgeOf(shown), await edgeOf(page.locator("#look fieldset")), 1);
    const { bottom, right } = await shown.evaluate((node) =>
      node.getBoundingClientRect(),
    );
    expect(bottom).toBeLessThanOrEqual(height);
    expect(right).toBeLessThanOrEqual(
      (await page.locator("#look form").boundingBox())!.x,
    );
    await page.locator("#look button").first().hover();
    await expect(shown).toHaveCount(0);
  }
});

const WATCHES = {
  "as it hears that Leaf has drawn the page": `
    const look = document.querySelector("#look");
    const draw = () => {
      const words = look.getAttribute("data-lf-playground-field-tone");
      const said = document.querySelector("#said");
      if (said.textContent !== words) said.textContent = words;
    };
    const watch = new MutationObserver(draw);
    document.addEventListener("lf-page-interface", () => {
      watch.observe(document.querySelector("#look"), { attributes: true });
      draw();
    });`,
  "in an observer of the playground": `
    const look = document.querySelector("#look");
    new MutationObserver(() => {
      const words = look.getAttribute("data-lf-playground-field-tone");
      const said = document.querySelector("#said");
      if (said.textContent !== words) said.textContent = words;
    }).observe(look, { attributes: true });`,
};
for (const [how, script] of Object.entries(WATCHES))
  test(`a script that draws ${how} has its options pictured`, async ({
    page,
    serve,
  }) => {
    const served = await serve(
      lookPage(
        `<p id="said"></p>
        <div hidden><lf-sample id="page" label="A page"><template data-sample id="inner"><h1>A page</h1></template></lf-sample></div>`,
        script,
      ),
    );
    await openPage(page, served.url);
    await page.locator("#loud").hover();
    for (const [at, words] of ["calm", "loud", "plain"].entries())
      await expect(
        page.locator(PICTURES).nth(at).frameLocator("iframe").locator("#said"),
      ).toHaveText(words);
    await expect(page.locator(PICTURES).filter({ visible: true })).toHaveCount(1);
  });

test(
  "a script that saves the settings saves nothing the user only pointed at",
  { tag: "@webkit" },
  async ({ page, serve }) => {
    const served = await serve(
      lookPage(
        '<p id="said"></p>',
        `${DRAWS}
      const save = () => {
        localStorage.setItem("tone", tone.value);
        sessionStorage.size = size.value;
      };
      form.addEventListener("input", () => {
        save();
        said.title = localStorage.tone + sessionStorage.getItem("size");
      });`,
        GOLD,
      ),
    );
    await openPage(page, served.url);
    const saved = () => page.evaluate(() => [localStorage.tone, sessionStorage.size]);
    await page.locator("#loud").click();
    expect(await saved()).toEqual(["loud", "30"]);
    await page.locator("#calm").hover();
    await expect(page.locator(PICTURES).filter({ visible: true })).toHaveCount(1);
    for (const [at, words] of ["calm10", "loud30", "plain40"].entries())
      await expect(
        page.locator(PICTURES).nth(at).frameLocator("iframe").locator("#said"),
      ).toHaveAttribute("title", words);
    expect(await saved()).toEqual(["loud", "30"]);
  },
);

test("a playground in a live sample shows an option's words on hover, without pictures", async ({
  page,
  serve,
}) => {
  await openDoc(
    serve,
    page,
    "A sample",
    `<lf-sample id="look-sample" label="look sample"><template id="look-page" data-sample>
<h1>Look</h1><style>${GOLD}</style>
<lf-playground id="look" label="Which look?" controls="top" settled><form>
<fieldset><legend>Tone</legend><label id="calm"><input type="radio" name="tone" value="calm" checked>Calm <small>Quiet words</small></label><label id="loud"><input type="radio" name="tone" value="loud">Loud <small>Gold words</small></label></fieldset>
<button>Use it</button></form><p id="said">Words</p></lf-playground>
</template></lf-sample>`,
  );
  const sample = page.frameLocator("#look-sample iframe");
  await sample.locator("#loud").hover();
  await expect(sample.locator(".lf-preview")).toContainText("Gold words");
  await expect(sample.locator(PICTURES)).toHaveCount(0);
});

test("an option shows alone and roomy by default, flips to the legend strip and back without reloading or drifting scrolled frames, and data-pictures=all shows all on option hover", async ({
  page,
  serve,
}) => {
  const tallStyle = `${GOLD} #said { margin-block-start: 110vh; block-size: 380px; inline-size: 320px; }`;
  const pageHtml = lookPage('<p id="said"></p>', DRAWS, tallStyle).replace(
    "</fieldset>",
    `</fieldset><fieldset id="all-set" data-pictures="all"><legend>Shade</legend>
      <label id="shade-a"><input type="radio" name="shade" value="a" checked> A <small>a</small></label>
      <label id="shade-b"><input type="radio" name="shade" value="b"> B <small>b</small></label>
      <label id="shade-c"><input type="radio" name="shade" value="c"> C <small>c</small></label>
    </fieldset>`,
  );
  const withShade = pageHtml.replace(
    GOLD,
    `${GOLD} #look[data-lf-playground-field-shade="b"] #said { border: 6px solid navy } #look[data-lf-playground-field-shade="c"] #said { border: 6px solid teal }`,
  );
  const served = await serve(withShade);
  await openPage(page, served.url);
  const visible = page.locator(PICTURES).filter({ visible: true });
  const outcomes = page.locator(".lf-playground-outcome").filter({ visible: true });

  await page.locator("#loud").hover();
  await expect(visible).toHaveCount(1);
  await expect(outcomes).toContainText(["loud means this"]);
  const oneBox = (await visible.first().boundingBox())!;
  expect(oneBox.height).toBeGreaterThan(220);
  // Narrow preview (320px) stays capped at 1x instead of blowing up to 42rem.
  const oneScale = await visible
    .first()
    .locator("iframe")
    .evaluate((el) => (el as HTMLElement).style.transform);
  expect(oneScale).toContain("scale(1)");

  // Mark open iframes and confirm both flip directions reuse them and keep #said framed.
  await page.evaluate(() => {
    document.querySelectorAll(".lf-playground-picture > iframe").forEach((el, i) => {
      el.setAttribute("data-mark", String(i));
    });
  });
  const marks = () =>
    page.evaluate(() =>
      [...document.querySelectorAll(".lf-playground-picture > iframe")].map((el) =>
        el.getAttribute("data-mark"),
      ),
    );
  const loudShot = () =>
    visible
      .filter({ has: page.locator("iframe[data-mark='1']") })
      .first()
      .evaluate((el) => {
        const frame = el.querySelector("iframe")!;
        const rect = frame
          .contentDocument!.getElementById("said")!
          .getBoundingClientRect();
        const m = new DOMMatrixReadOnly(getComputedStyle(frame).transform);
        const topInFrame = m.a * rect.top + m.f;
        return {
          scrollY: frame.contentWindow!.scrollY,
          // #said sits just inside the top ROOM margin, never drifted by scrollY.
          topInFrame,
          inView: topInFrame >= -2 && topInFrame <= 40,
        };
      });
  const first = await loudShot();
  expect(first.scrollY).toBeGreaterThan(200);
  expect(first.inView).toBe(true);

  await page.locator("#look fieldset legend").first().hover();
  await expect(visible).toHaveCount(3);
  await expect(outcomes).toContainText([
    "calm means this",
    "loud means this",
    "plain means this",
  ]);
  const stripBox = (await visible.first().boundingBox())!;
  expect(stripBox.height).toBeLessThanOrEqual(224);
  expect(stripBox.width).toBeLessThan(oneBox.width);
  expect(await marks()).toEqual(["0", "1", "2"]);
  expect((await loudShot()).inView).toBe(true);

  await page.locator("#loud").hover();
  await expect(visible).toHaveCount(1);
  expect(await marks()).toEqual(["0", "1", "2"]);
  expect((await loudShot()).inView).toBe(true);

  await page.locator("#shade-b").hover();
  await expect(visible).toHaveCount(3);
  expect((await visible.first().boundingBox())!.height).toBeLessThanOrEqual(224);
});

test("a preset shows alone up to the preview's width, and a non-standing option with no visible change shows no picture", async ({
  page,
  serve,
}) => {
  const html = leafPage(
    "Presets",
    `<style>
  #p .stage { inline-size: 900px; display: grid; gap: 12px; }
  #p #top-row { block-size: 160px; background: #eee; }
  #p #bottom-row { block-size: 40px; background: #eee; }
  #p[data-lf-playground-field-mode="b"] #top-row { background: gold; }
  #p[data-lf-playground-field-note="yes"] #bottom-row { background: navy; color: white; }
</style>
<lf-playground id="p" label="Pick?" controls="top">
  <form>
    <fieldset>
      <button id="pa" commandfor="p" command="--set" value="mode=a&amp;note=no">Keep A</button>
      <button id="pb" commandfor="p" command="--set" value="mode=b&amp;note=no">Try B</button>
    </fieldset>
    <fieldset>
      <fieldset id="note-set"><legend>Note</legend>
        <label id="note-no"><input type="radio" name="note" value="no" checked> No</label>
        <label id="note-noop"><input type="radio" name="note" value="noop"> Still no <small>No visible change</small></label>
        <label id="note-yes"><input type="radio" name="note" value="yes"> Yes</label>
      </fieldset>
      <label id="mode-field">Mode
        <select name="mode"><option value="a" selected>A</option><option value="b">B</option></select>
      </label>
    </fieldset>
    <footer><button>Use</button><button type="reset">Reset</button></footer>
  </form>
  <div class="stage"><div id="top-row">Top</div><div id="bottom-row">Bottom</div></div>
</lf-playground>`,
  );
  await page.setViewportSize({ width: 1440, height: 900 });
  const served = await serve(html);
  await openPage(page, served.url);
  const visible = page.locator(PICTURES).filter({ visible: true });

  await page.locator("#pb").hover();
  await expect(visible).toHaveCount(1);
  const presetBox = (await visible.first().boundingBox())!;
  expect(presetBox.width).toBeGreaterThan(800);
  const presetScale = await visible
    .first()
    .locator("iframe")
    .evaluate((el) => (el as HTMLElement).style.transform);
  expect(presetScale).toMatch(/^scale\(1\)(?:\s|$)/);

  // Hovering a non-standing option whose change is invisible hides the picture and falls
  // back to its <small> words; hovering a sibling with a visible change opens it again.
  await page.locator("#note-yes").hover();
  await expect(visible).toHaveCount(1);
  await page.locator("#note-noop").hover();
  await expect(visible).toHaveCount(0);
  await expect(page.locator(PREVIEW)).toHaveText("No visible change");
  await page.locator("#note-yes").hover();
  await expect(visible).toHaveCount(1);
});

test("when no preset stands, each preset frames against live settings, and a narrow choice sizes to its own width", async ({
  page,
  serve,
}) => {
  const html = leafPage(
    "Live compare",
    `<style>
  #p .stage { inline-size: 900px; display: grid; gap: 16px; }
  #p[data-lf-playground-field-view="phone"] .stage { inline-size: 360px; }
  #p #first-row { block-size: 80px; background: #eee; }
  #p #spacer { block-size: 1700px; background: #f8f8f8; }
  #p #last-row { block-size: 80px; background: #eee; }
  #p[data-lf-playground-field-top="gold"] #first-row { background: gold; }
  #p[data-lf-playground-field-tail="navy"] #last-row { background: navy; color: white; }
</style>
<lf-playground id="p" label="Which layout?" controls="rail">
  <form>
    <fieldset>
      <button id="p-top" commandfor="p" command="--set" value="top=gold">Gold top</button>
      <button id="p-tail" commandfor="p" command="--set" value="tail=navy">Navy last</button>
      <button id="p-noop" commandfor="p" command="--set" value="top=other">Same look</button>
    </fieldset>
    <fieldset id="all-presets" data-pictures="all">
      <button id="p-all-top" commandfor="p" command="--set" value="top=gold">All gold</button>
      <button id="p-all-tail" commandfor="p" command="--set" value="tail=navy">All navy</button>
    </fieldset>
    <fieldset>
      <fieldset><legend>Top</legend>
        <label><input type="radio" name="top" value="plain" checked> Plain</label>
        <label><input type="radio" name="top" value="gold"> Gold</label>
        <label><input type="radio" name="top" value="other"> Other</label>
      </fieldset>
      <fieldset><legend>Tail</legend>
        <label><input type="radio" name="tail" value="plain" checked> Plain</label>
        <label><input type="radio" name="tail" value="navy"> Navy</label>
      </fieldset>
      <fieldset id="sc-view"><legend>View</legend>
        <label id="v-wide"><input type="radio" name="view" value="wide" checked> Wide</label>
        <label id="v-phone"><input type="radio" name="view" value="phone"> Phone</label>
      </fieldset>
    </fieldset>
    <footer><button>Use</button></footer>
  </form>
  <div class="stage"><div id="first-row">First</div><div id="spacer"></div><div id="last-row">Last</div></div>
</lf-playground>`,
  );
  await page.setViewportSize({ width: 1440, height: 900 });
  const served = await serve(html);
  await openPage(page, served.url);
  const visible = page.locator(PICTURES).filter({ visible: true });

  // No preset stands initially; Navy last compares against live settings and scrolls to #last-row.
  await page.locator("#p-tail").hover();
  await expect(visible).toHaveCount(1);
  await expect(page.locator(".lf-playground-live")).toHaveCount(1);
  const tailView = await visible.first().evaluate((el) => {
    const frame = el.querySelector("iframe")!;
    const rect = frame
      .contentDocument!.getElementById("last-row")!
      .getBoundingClientRect();
    const m = new DOMMatrixReadOnly(getComputedStyle(frame).transform);
    const topInFrame = m.a * rect.top + m.f;
    const botInFrame = m.a * rect.bottom + m.f;
    return {
      scrollY: frame.contentWindow!.scrollY,
      inView: topInFrame >= 0 && botInFrame <= el.clientHeight + 2,
    };
  });
  expect(tailView.scrollY).toBeGreaterThan(1000);
  expect(tailView.inView).toBe(true);

  // A preset that changes nothing visible against live settings shows no picture.
  await page.locator("#p-noop").hover();
  await expect(visible).toHaveCount(0);

  // A data-pictures="all" setting where no preset is currently selected skips the live copy.
  await page.locator("#p-all-top").hover();
  await expect(visible).toHaveCount(2);
  await expect(page.locator(".lf-playground-live")).toHaveCount(0);

  // View -> Phone sizes to Phone's 360 px width rather than Wide's 900 px width.
  await page.locator("#v-phone").hover();
  await expect(visible).toHaveCount(1);
  const phoneBox = (await visible.first().boundingBox())!;
  expect(phoneBox.width).toBeGreaterThan(340);
  expect(phoneBox.width).toBeLessThan(460);

  // Pressing a preset by keyboard (Enter) updates live settings so Tab to the next
  // preset compares against the newly standing state rather than the stale live copy.
  await page.mouse.move(10, 10);
  await expect(visible).toHaveCount(0);
  await tabOnto(page.locator("#p-top"));
  await expect(visible).toHaveCount(1);
  await page.keyboard.press("Enter");
  await expect(visible).toHaveCount(0);
  await page.keyboard.press("Tab");
  await expect(page.locator("#p-tail")).toBeFocused();
  await expect(visible).toHaveCount(1);
  const afterEnterTail = await visible.first().evaluate((el) => {
    const frame = el.querySelector("iframe")!;
    const rect = frame
      .contentDocument!.getElementById("last-row")!
      .getBoundingClientRect();
    const m = new DOMMatrixReadOnly(getComputedStyle(frame).transform);
    const topInFrame = m.a * rect.top + m.f;
    const botInFrame = m.a * rect.bottom + m.f;
    return {
      scrollY: frame.contentWindow!.scrollY,
      inView: topInFrame >= 0 && botInFrame <= el.clientHeight + 2,
    };
  });
  expect(afterEnterTail.scrollY).toBeGreaterThan(1000);
  expect(afterEnterTail.inView).toBe(true);
});

test("flipping from a rail legend strip to a single option on a low setting takes the taller side above", async ({
  page,
  serve,
}) => {
  const html = leafPage(
    "Low rail",
    `<style>
  #low .stage { inline-size: 720px; block-size: 620px; background: #eee; }
  #low[data-lf-playground-field-low="b"] .stage { background: gold; }
  #low #pad-fs { margin-block-start: 500px; }
</style>
<lf-playground id="low" label="Which?" controls="rail">
  <form>
    <fieldset>
      <fieldset id="pad-fs"><legend>Low setting</legend>
        <label id="low-a"><input type="radio" name="low" value="a" checked> A</label>
        <label id="low-b"><input type="radio" name="low" value="b"> B</label>
      </fieldset>
    </fieldset>
    <footer><button>Use</button></footer>
  </form>
  <div class="stage">Stage</div>
</lf-playground>`,
  );
  await page.setViewportSize({ width: 1440, height: 900 });
  const served = await serve(html);
  await openPage(page, served.url);
  const visible = page.locator(PICTURES).filter({ visible: true });

  // Open the strip first via the legend (which hangs below at ~220 px), then move to the
  // option: the single card must flip to the taller space above instead of staying cramped below.
  await page.locator("#pad-fs > legend").hover();
  await expect(visible).toHaveCount(2);
  await page.locator("#low-b").hover();
  await expect(visible).toHaveCount(1);
  const oneBox = (await visible.first().boundingBox())!;
  const fsBox = (await page.locator("#pad-fs").boundingBox())!;
  expect(oneBox.height).toBeGreaterThan(400);
  expectNear(oneBox.y + oneBox.height, fsBox.y + fsBox.height, 45);
});

test("the pictures follow the page as its agent revises it", async ({
  page,
  serve,
}) => {
  const look = (words: string) => lookPage(`<p id="said">${words}</p>`, "", GOLD);
  const served = await openLive(serve, page, look("Draft words"));
  await saveSource(served, page, look("Final words"));
  await expect(page.locator("#said")).toHaveText("Final words");
  await page.locator("#loud").hover();
  await expect(
    page.locator(PICTURES).nth(1).frameLocator("iframe").locator("#said"),
  ).toHaveText("Final words");
});

test("an option's picture shows what a press on it would leave", async ({
  page,
  serve,
}) => {
  const served = await serve(lookPage('<p id="said"></p>', DRAWS));
  await openPage(page, served.url);
  const said = page.locator("#said");
  await page.locator("#loud").click();
  await page.getByLabel("Size").press("ArrowRight");
  await expect(said).toHaveText("loud at 31");
  await page.locator("#calm").hover();
  await expect(page.locator(PICTURES)).toHaveCount(3);
  for (const [at, words] of ["calm at 10", "loud at 31", "plain at 40"].entries())
    await expect(
      page.locator(PICTURES).nth(at).frameLocator("iframe").locator("#said"),
    ).toHaveText(words);
  await page.locator("#calm").click();
  await expect(said).toHaveText("calm at 10");
});

test("a scene form shows option words on hover, without pictures", async ({
  page,
  serve,
}) => {
  const sceneForm = `<form><fieldset><fieldset id="case"><legend>Case</legend>
<label id="case-a"><input type="radio" name="case" value="a" checked> Case A</label>
<label id="case-b"><input type="radio" name="case" value="b"> Case B <small>case b means this</small></label>
</fieldset></fieldset></form>`;
  const served = await serve(
    lookPage(
      '<p id="said">preview</p>',
      "",
      `${GOLD} #look[data-lf-playground-field-case="b"] #said { font-style: italic }`,
    )
      .replace('controls="top"', 'controls="rail"')
      .replace("</form>", `</form>${sceneForm}`),
  );
  await page.clock.install();
  await openPage(page, served.url);
  const pictures = page.locator(PICTURES);
  await page.locator("#case-b").hover();
  await dwelt(page);
  await expect(page.locator(".lf-preview")).toContainText("case b means this");
  await expect(pictures).toHaveCount(0);

  await page.locator("#case-a").hover();
  await dwelt(page);
  await expect(pictures).toHaveCount(0);

  await page.locator("#loud").hover();
  await dwelt(page);
  await expect(pictures.filter({ visible: true })).toHaveCount(1);

  await page.locator("#case-b").hover();
  await dwelt(page);
  await expect(pictures).toHaveCount(0);
  await page.locator("#case-b").click();
  await expect(page.locator("#look")).toHaveAttribute(
    "data-lf-playground-field-case",
    "b",
  );
});

// A script that draws its preview over as it hears a setting would lose all of this.
test("aiming at the legend leaves alone what the reader has in the page", async ({
  page,
  serve,
}) => {
  const served = await serve(
    lookPage(
      '<div id="said"></div>',
      `const draw = () => {
        document.body.className = tone.value;
        document.querySelector("#said").innerHTML = "<p>" + tone.value + "</p>"
          + "<ul id=list><li>One<li>Two<li>Three<li>Four<li>Five</ul>"
          + "<details><summary>More</summary>Told</details><div id=note contenteditable>Note</div>";
      };
      form.addEventListener("input", () => {
        globalThis.heard += 1;
        if (document.body.className !== tone.value) draw();
      });
      draw();
      globalThis.heard = 0;`,
      `#list { block-size: 40px; overflow: auto } .loud #said { background: gold }
      .plain #said { font-weight: 900 }`,
    ).replace(
      "<button>Use it</button>",
      `<label>Price <input name="price" type="number" step="any"></label>
      <label>Headline <input name="headline" value="Review the copy"></label>
      <button>Use it</button>`,
    ),
  );
  await page.clock.install();
  await openPage(page, served.url);
  await page.getByText("More").click();
  await page.locator("#note").fill("My note");
  await page.locator("#list").evaluate((list) => (list.scrollTop = 30));
  await page.evaluate(() => {
    Object.assign(globalThis, { heard: 0, moved: 0 });
    new MutationObserver((all) => {
      (globalThis as unknown as { moved: number }).moved += all.length;
    }).observe(document.querySelector("#said")!, {
      characterData: true,
      childList: true,
      subtree: true,
    });
  });
  const pictures = page.locator(PICTURES);
  const pictured = async () => {
    await page.locator("h1").hover();
    await dwelt(page);
    await expect(pictures).toHaveCount(0);
    await page.locator("#look fieldset legend").hover();
    await dwelt(page);
    await expect(pictures.first()).toBeVisible();
  };

  await pictured();
  const shots = [];
  for (const picture of await pictures.all())
    shots.push((await picture.screenshot()).toString("base64"));
  expect(new Set(shots).size).toBe(3);
  expect(
    await page.evaluate(() => {
      const { heard, moved } = globalThis as unknown as Record<string, number>;
      return {
        heard,
        moved,
        scrolled: document.querySelector("#list")!.scrollTop,
        open: document.querySelector("details")!.open,
        note: document.querySelector("#note")!.textContent,
        body: document.body.classList.contains("calm"),
      };
    }),
  ).toEqual({
    heard: 0,
    moved: 0,
    scrolled: 30,
    open: true,
    note: "My note",
    body: true,
  });

  // The reader goes on typing where they were.
  const price = page.getByLabel("Price");
  await price.pressSequentially("1.00");
  await pictured();
  await page.keyboard.type("5");
  await expect(price).toHaveValue("1.005");
  const headline = page.getByLabel("Headline");
  await headline.focus();
  await headline.evaluate((input: HTMLInputElement) => input.setSelectionRange(12, 15));
  await pictured();
  await page.keyboard.type("y!");
  await expect(headline).toHaveValue("Review the cy!");
});

const WORDS_CASES = {
  "that runs a whole Leaf page": lookPage(
    '<lf-sample id="page" label="A page"><template data-sample id="inner"><h1>A page</h1></template></lf-sample>',
    "",
    '#look[data-lf-playground-field-tone="loud"] { background: gold }',
  ),
  "that looks the same with each option": lookPage("<p>The same</p>"),
  "that a script draws later": lookPage(
    '<p id="said">Not yet</p>',
    `form.addEventListener("input", () => setTimeout(() => {
      const said = document.querySelector("#said"), next = tone.value;
      if (said.textContent !== next) said.textContent = next;
    }, 50));`,
  ),
  "too big to draw quickly": lookPage(
    `<div id="said">${"<i>word</i> ".repeat(2000)}</div>`,
    "",
    GOLD,
  ),
};
for (const [name, source] of Object.entries(WORDS_CASES))
  test(`the option's words show for a preview ${name}`, async ({ page, serve }) => {
    const served = await serve(source);
    await page.clock.install();
    await openPage(page, served.url);
    await page.locator("#loud").hover();
    await dwelt(page);
    await expect(page.locator(PREVIEW)).toHaveText("loud means this");
    await expect(page.locator(PICTURES)).toHaveCount(0);
  });

const distinctPictures = async (page: Page, pictures: Locator) => {
  const shots = new Set<string>();
  for (const picture of await pictures.all()) {
    const box = (await picture.boundingBox())!;
    // Inset past the picture frame's current/hovered border so only the preview pixels compare.
    const shot = await page.screenshot({
      clip: {
        x: box.x + 4,
        y: box.y + 4,
        width: box.width - 8,
        height: box.height - 8,
      },
    });
    shots.add(shot.toString("base64"));
  }
  return shots.size;
};

const PRESET_DISTINCTION_CASES = [
  {
    name: "pictures combine two changes across a wide row when neither separates every option alone",
    style: ".row { display: flex; gap: 360px; }",
    presets: [
      "edge=firm&amp;fill=none",
      "edge=firm&amp;fill=ink",
      "edge=soft&amp;fill=none",
      "edge=soft&amp;fill=ink",
    ],
    expected: 4,
  },
  {
    name: "pictures frame what distinguishes every option instead of a partial change above it",
    style: ".row { display: flex; flex-direction: column; gap: 400px; }",
    presets: [
      "edge=firm&amp;fill=none",
      "edge=soft&amp;fill=ink",
      "edge=soft&amp;fill=blue",
      "edge=soft&amp;fill=violet",
    ],
    expected: 4,
  },
  {
    name: "a distant change above the anchor does not push the anchor out of the frame",
    style: ".row { display: flex; flex-direction: column; gap: 400px; }",
    presets: [
      "edge=firm&amp;fill=none",
      "edge=soft&amp;fill=ink",
      "edge=firm&amp;fill=blue",
      "edge=soft&amp;fill=blue",
    ],
    expected: 3,
  },
  {
    name: "a distinguishing change above an anchor taller than the frame still joins the frame",
    style:
      ".row { display: flex; flex-direction: column; gap: 100px; } #early { margin-top: 300px; } #main { height: 400px; }",
    presets: [
      "edge=firm&amp;fill=none",
      "edge=soft&amp;fill=ink",
      "edge=firm&amp;fill=blue",
      "edge=soft&amp;fill=blue",
    ],
    expected: 4,
  },
  {
    name: "a tinted tall wrapper does not hide a distinguishing child lower down",
    style:
      '.row { padding-top: 900px; } #early { display: none; } #pick[data-lf-playground-field-edge="soft"] .row { background: #fdf3dc; }',
    presets: [
      "edge=firm&amp;fill=none",
      "edge=soft&amp;fill=none",
      "edge=soft&amp;fill=ink",
      "edge=soft&amp;fill=blue",
    ],
    expected: 4,
  },
] as const;

for (const { name, style, presets, expected } of PRESET_DISTINCTION_CASES)
  test(name, async ({ page, serve }) => {
    const served = await serve(
      leafPage(
        "Presets",
        `<h1>Presets</h1>
<style>
  .row { padding: 16px; }
  .swatch { width: 32px; height: 32px; border: 2px solid #ccc; background: #eee; }
  ${style}
  #pick[data-lf-playground-field-edge="firm"] #early { border-color: #666; }
  #pick[data-lf-playground-field-fill="ink"] #main { background: #222; }
  #pick[data-lf-playground-field-fill="blue"] #main { background: #2f5480; }
  #pick[data-lf-playground-field-fill="violet"] #main { background: #6b46c1; }
</style>
<lf-playground id="pick" label="Which preset?" controls="rail"><form>
<fieldset data-pictures="all">
  ${presets
    .map(
      (value, i) =>
        `<button id="p-${i}" commandfor="pick" command="--set" value="${value}">${String.fromCharCode(65 + i)}</button>`,
    )
    .join("\n  ")}
</fieldset>
<fieldset><legend>Edge</legend>
  <label><input type="radio" name="edge" value="firm" checked> Firm</label>
  <label><input type="radio" name="edge" value="soft"> Soft</label>
</fieldset>
<fieldset><legend>Fill</legend>
  <label><input type="radio" name="fill" value="none" checked> None</label>
  <label><input type="radio" name="fill" value="ink"> Ink</label>
  <label><input type="radio" name="fill" value="blue"> Blue</label>
  <label><input type="radio" name="fill" value="violet"> Violet</label>
</fieldset>
<footer><button>Use it</button></footer></form>
<div class="row"><div class="swatch" id="early"></div><div class="swatch" id="main"></div></div>
</lf-playground>`,
      ),
    );
    await page.setViewportSize({ width: 960, height: 800 });
    await openPage(page, served.url);
    await page.locator("#p-1").hover();
    const pictures = page.locator(PICTURES);
    await expect(pictures).toHaveCount(4);
    await expect(pictures.first()).toBeVisible();
    expect(await distinctPictures(page, pictures)).toBe(expected);
  });

test("a finger on an option sets it, under words that stand on the page", async ({
  browser,
  serve,
}) => {
  const served = await serve(lookPage('<p id="said"></p>', DRAWS, GOLD));
  const page = await browser.newPage({
    viewport: { width: 390, height: 844 },
    hasTouch: true,
  });
  await page.clock.install();
  await openPage(page, served.url);
  await expect(page.getByText("loud means this")).toBeVisible();
  await page.locator("#loud").tap();
  await dwelt(page);
  await expect(page.locator("#said")).toHaveText("loud at 30");
  await expect(page.locator(PICTURES)).toHaveCount(0);
});

// Each save leaves the page to keep the words and what the log held as they were typed.
test("words typed as a save lands survive a reload where the tab's storage has room for one copy", async ({
  page,
  serve,
}) => {
  await openDoc(
    serve,
    page,
    "Van",
    `<h1>Van</h1><lf-playground id="van" label="Van" controls="top"><form>
<label id="story">Story <textarea name="story"></textarea></label>
<button>Book it</button></form><p>Preview</p></lf-playground>`,
  );
  const story = page.getByLabel("Story");
  const long = "Two short. ".repeat(2000);
  const posts: Route[] = [];
  await page.route("**/api/event", (route) => void posts.push(route));
  await story.fill(long);
  await expect.poll(() => posts.length).toBe(1);
  // Leaves the store less room than another copy of the words takes.
  await page.evaluate((room) => {
    let filler = "x".repeat(1 << 18);
    for (let n = 0; filler; n += 1)
      try {
        sessionStorage.setItem(`filler-${n}`, filler);
      } catch {
        filler = filler.slice(filler.length >> 1).slice(1);
      }
    sessionStorage.setItem("filler-0", "x".repeat((1 << 18) - room));
  }, long.length / 2);
  await story.press("End");
  await story.pressSequentially("Ribbon");
  await posts[0]!.continue();
  await expect.poll(async () => (await readTraffic(page)).acked).toBe(1);
  await story.pressSequentially(" ran out");
  await page.route("**/api/event", refuse);
  await reloadReady(page);
  await expect(story).toHaveValue(`${long}Ribbon ran out`);
});

test("a playground records an edit made while loading or as the page leaves", async ({
  page,
  serve,
}) => {
  const served = await openServed(
    serve,
    page,
    PLAYGROUND_PAGE.replace("</main>", `${HELD_WIDGET}</main>`),
  );
  const title = page.locator('input[name="title"]');
  const titles = async () =>
    (await actions(served))
      .filter((event) => event.verb === "tune")
      .map((event) => event.detail.values["title"]);

  // An edit the pause hadn't recorded when the page reloads records as it leaves.
  await title.fill("Leaving note");
  await reloadReady(page);
  await expect(title).toHaveValue("Leaving note");
  expect((await titles()).slice(-1)).toEqual(["Leaving note"]);

  // An edit made while the page starts, before presentation finishes, records as well.
  await holdRoutes(page, HELD_WIDGET_MODULE, async (held) => {
    await Promise.all([held, page.reload({ waitUntil: "commit" })]);
    await expect(page.locator("#card-playground")).toHaveAttribute(
      "data-lf-rendered",
      "",
    );
    await title.fill("Loading note");
    await page.keyboard.press("Tab");
  });
  await waitUntilReady(page);
  await expect
    .poll(async () => (await titles()).slice(-1), {
      message: "the edit made while the page started was never recorded",
    })
    .toEqual(["Loading note"]);

  // Leaving records nothing else, even when a logged out-of-range value draws as default.
  const values = {
    ...(await fieldValues(page.locator("#card-playground"))),
    radius: 40,
  };
  const lastEvent = (await served.readEvents()).at(-1)!;
  await served.postEvent({
    kind: "action",
    revision: lastEvent["revision"],
    widget: "card-playground",
    verb: "tune",
    detail: { values },
  });
  const recorded = (await titles()).length;
  const radius = page.getByRole("slider", { name: "Corner radius" });
  await expect(radius).toHaveValue("12");
  for (let i = 0; i < 2; i += 1) {
    await reloadReady(page);
    await expect(radius).toHaveValue("12");
  }
  await title.fill("Last note");
  await reloadReady(page);
  await expect
    .poll(async () => (await titles()).slice(-1), {
      message: "the edit left for the last leave was never recorded",
    })
    .toEqual(["Last note"]);
  expect((await titles()).length, "leaving recorded more than its edit").toBe(
    recorded + 1,
  );
});

test("playground keeps a page script's edits until reset or a new choice", async ({
  page,
  serve,
}) => {
  const served = await openServed(serve, page, FILTERS_PAGE);
  const playground = page.locator("#query-config");
  const submit = playground.locator(SUBMIT);
  const field = page.getByRole("textbox", { name: "Region filter" });
  const reflected = async () => ({
    stream: await playground.getAttribute(`${FIELD}stream`),
    filters: JSON.parse((await playground.getAttribute(`${FIELD}filters`))!) as {
      region: string;
    },
  });

  await field.fill("us-east-1");
  await expect(playground.locator("output[name=summary]")).toHaveText(
    "Implement checkout alerts for region us-east-1.",
  );
  await field.press("ArrowLeft");
  const billing = playground.getByRole("radio", { name: "Billing", exact: true });
  const option = playground.locator("#stream-billing");
  await option.click();
  await expect(billing).toBeFocused();
  await expect(field).toHaveValue("us-east-1");
  expect((await reflected()).filters.region).toBe("us-east-1");

  await field.fill("eu-north-1");
  await btn(playground, "Checkout stream").click();
  await expect(btn(playground, "Checkout stream")).toBeFocused();
  await expect(field).toHaveValue("eu-north-1");
  expect(await reflected()).toEqual({
    stream: "checkout",
    filters: { region: "eu-north-1" },
  });

  await undo(page);
  await expect(billing).toBeChecked();
  await expect(field).toHaveValue("eu-north-1");
  await btn(playground, "Reset", true).click();
  await expect(field).toHaveValue("eu-west-1");
  await field.fill("chosen-region");

  // Programmatic activation leaves focus in the field; hold only the choose request.
  const held = await holdMatching(
    page,
    (req) => (req.postDataJSON() as { verb?: string } | null)?.verb === "choose",
  );
  try {
    const [chooseRoute] = await Promise.all([
      held.next(),
      btn(playground, "Use these settings").evaluate((button: HTMLButtonElement) =>
        button.click(),
      ),
    ]);
    await expect(submit).toHaveAttribute("data-lf-playground-submit", "chosen");
    await field.fill("unsent-region");
    await expect(submit).toHaveAttribute("data-lf-playground-submit", "edited");
    await field.press("ArrowLeft");
    await chooseRoute.continue();
  } finally {
    await held.release();
  }
  await roundTrip(page);

  const choice = [...(await actions(served))]
    .reverse()
    .find((e) => e.widget === "query-config" && e.verb === "choose")!;
  expect(choice.detail.values).toEqual({
    stream: "checkout",
    filters: '{"region":"chosen-region"}',
  });
  await expect(field).toHaveValue("unsent-region");
  await expect(submit).toHaveAttribute("data-lf-playground-submit", "edited");
  await expect(field).toBeFocused();
  expect(await field.evaluate((input: HTMLInputElement) => input.selectionStart)).toBe(
    "unsent-region".length - 1,
  );

  served.nudge();
  await told(page);
  await expect(field).toHaveValue("unsent-region");
  await field.blur();
  await roundTrip(page);

  // Another tab's settings and choice replace the working values here.
  for (const [verb, detail] of [
    ["tune", { values: choice.detail.values }],
    ["choose", choice.detail],
  ] as const) {
    await served.postEvent({
      kind: "action",
      revision: choice.revision,
      widget: "query-config",
      verb,
      detail,
    });
  }
  await expect(field).toHaveValue("chosen-region");
  await consumeBrowserErrors(page, {
    code: "words-left-screen",
    words: "unsent-region",
    place: ["input#region-filter"],
  });
  await expect(submit).toHaveAttribute("data-lf-playground-submit", "chosen");
  await option.click();
  await expect(submit).toHaveAttribute("data-lf-playground-submit", "edited");
  await roundTrip(page);
  await undo(page);
  await expect(billing).not.toBeChecked();
  await expect(field).toHaveValue("chosen-region");
  await expect(submit).toHaveAttribute("data-lf-playground-submit", "chosen");
  await reloadReady(page);
  await expect(field).toHaveValue("chosen-region");
  await expect(submit).toHaveAttribute("data-lf-playground-submit", "chosen");

  // A refused choice leaves the configuration the user sent in the controls.
  await page.route("**/api/event", async (route) => {
    const body = route.request().postDataJSON() as { verb?: string } | null;
    if (body?.verb !== "choose") {
      await route.continue();
      return;
    }
    await route.fulfill({
      status: 400,
      json: { ok: false, final: true, error: "refused before append" },
    });
  });
  await field.fill("refused-region");
  await sending(page, "the refused query configuration", () => submit.click());
  await expect(field).toHaveValue("refused-region");
  await expect(submit).toHaveAttribute("data-lf-playground-submit", "edited");
  await consumeBrowserErrors(page, httpErrorConsole(400));
});

test("a short workspace shows more below its playground regions", async ({
  page,
  serve,
}) => {
  const cuePixels = async (body: Locator) => {
    const box = await boxOf(body);
    const clip = {
      x: Math.floor(box.x),
      y: Math.floor(box.y + box.height - 12),
      width: Math.floor(box.width),
      height: 12,
    };
    const marked = await page.screenshot({ clip });
    const had = await body.evaluate((el) => {
      const present = el.hasAttribute("data-lf-more-below");
      el.removeAttribute("data-lf-more-below");
      return present;
    });
    const bare = await page.screenshot({ clip });
    await body.evaluate(
      (el, restore) => el.toggleAttribute("data-lf-more-below", restore),
      had,
    );
    const points = Array.from(
      { length: clip.width * clip.height },
      (_, i): [number, number] => [i % clip.width, Math.floor(i / clip.width)],
    );
    const a = (await samplePng(page, marked, points, clip.width)).pixels;
    const b = (await samplePng(page, bare, points, clip.width)).pixels;
    return a.filter((p, i) => p.some((v, c) => Math.abs(v - b[i]![c]!) > 24)).length;
  };

  const served = await serve.authored("notification-playground");
  const html = fs.readFileSync(path.join(served.pageDir, "index.html"), "utf8");
  await served.publish(
    served.version + 1,
    html.replaceAll("<footer>", "<div>").replaceAll("</footer>", "</div>"),
    "No footer",
  );
  await openPage(page, served.baseUrl);
  await resized(page, 1100, 530);
  const playground = page.locator("#notification-playground");
  const controls = playground.locator("> form");
  expect(await controls.evaluate((el) => el.scrollHeight > el.clientHeight + 1)).toBe(
    true,
  );
  await expect(controls).toHaveAttribute("data-lf-more-below", "");

  // Scroll the first cut-off control so its label sits under the bottom fade band.
  await controls.evaluate((el) => {
    const foot = el.getBoundingClientRect().top + el.clientTop + el.clientHeight;
    const cut = [...el.querySelectorAll(":scope > *")].find(
      (child) => child.getBoundingClientRect().bottom > foot,
    );
    if (!cut) throw new Error("no control extends past the controls pane foot");
    el.scrollTop += Math.max(0, cut.getBoundingClientRect().top - foot + 20);
  });
  await expect(controls).toHaveAttribute("data-lf-more-below", "");
  expect(await cuePixels(controls)).toBeGreaterThan(100);

  // Focusing a control inside the region lifts the cue so its ring is not faded.
  const slider = playground.getByRole("slider", {
    name: "Concurrent release events",
  });
  await slider.press("ArrowRight");
  await page.keyboard.press("Tab");
  await expect(playground.getByRole("slider", { name: "Corner radius" })).toBeFocused();
  expect(await cuePixels(controls)).toBe(0);

  await controls.evaluate((el) => {
    el.scrollTop = el.scrollHeight;
  });
  await expect(controls).not.toHaveAttribute("data-lf-more-below", /.*/);
});

test("a playground name explains itself to the pointer and the keyboard and pins its card", async ({
  serve,
  watchedBrowser,
}) => {
  const source = leafPage(
    "Option details",
    `<lf-group id="detail-ask" label="How should panel width behave?">
  <h2>How should panel width behave?</h2>
  <lf-playground id="detail-playground" data-width="available" controls="top">
    <form>
      <fieldset id="persist">
        <legend><lf-gloss>When leaving a thread<span popover>Controls whether wide mode persists across navigation.</span></lf-gloss></legend>
        <label id="persist-close"><input type="radio" name="persist" value="close" checked /> <lf-gloss>Reset on panel close<span popover>Returns to 540px on reopen.</span></lf-gloss></label>
        <label id="persist-sticky"><input type="radio" name="persist" value="sticky" /> <lf-gloss>Sticky for session<span popover>Remembers wide width until you press Fit.</span></lf-gloss></label>
        <label id="persist-thread"><input type="radio" name="persist" value="thread" /> Reset on thread switch</label>
      </fieldset>
      <label id="compact"><input type="checkbox" name="compact" /> <lf-gloss>Compact padding<span popover>Tightens vertical spacing.</span></lf-gloss></label>
      <label id="theme-field" for="theme"><lf-gloss>Theme<span popover>Sets the preview colour scheme.</span></lf-gloss></label>
      <select id="theme" name="theme">
        <option value="light" selected>Light</option>
        <option value="dark">Dark</option>
      </select>
    <button>Use these settings</button></form>
    <p>Active: <output for="persist"></output></p>
    <output name="summary">Use <output for="persist"></output>.</output>
  </lf-playground>
</lf-group>`,
  );
  const served = await serve(source);
  const page = await watchedBrowser.newPage({ nativeFrames: true });
  await openPage(page, served.url);
  await resized(page, 1280, 800);
  const playground = page.locator("#detail-playground");
  const preview = page.locator(PREVIEW);
  const card = playground.locator(".lf-gloss-popover:popover-open");
  const gloss = (words: string) =>
    playground.locator("lf-gloss").filter({ hasText: words });

  // Each label still names its own field, including `for="theme"`.
  expect(
    await page.evaluate(() =>
      [
        ...document.querySelectorAll<HTMLLabelElement>("#detail-playground form label"),
      ].map((label) => (label.control as HTMLInputElement | null)?.name),
    ),
  ).toEqual(["persist", "persist", "persist", "compact", "theme"]);

  // Hovering shows the tooltip and moving onto it keeps it open.
  await gloss("Reset on panel close").hover();
  await dwelt(page);
  await expect(preview).toContainText("Returns to 540px on reopen.");
  await expect(card).toHaveCount(0);
  await preview.hover();
  await dwelt(page);
  await expect(preview).toContainText("Returns to 540px on reopen.");

  // Clicking pins the card below the name without toggling the radio; clicking inside does not toggle either.
  const sticky = gloss("Sticky for session");
  await sticky.click();
  await expect(card).toHaveText("Remembers wide width until you press Fit.");
  await expect(sticky.locator(".lf-gloss-mark")).toHaveAttribute(
    "aria-expanded",
    "true",
  );
  const stickyBox = await boxOf(sticky);
  expect((await boxOf(card)).y).toBeGreaterThanOrEqual(stickyBox.y + stickyBox.height);
  await card.click();
  await expect(card).toHaveCount(1);
  await expect(page.getByRole("radio").first()).toBeChecked();
  await expect(page.locator('input[value="sticky"]')).not.toBeChecked();

  // Pinned card stays while pointer reads another name.
  await gloss("Reset on panel close").hover();
  await dwelt(page);
  await expect(card).toHaveText("Remembers wide width until you press Fit.");

  // Clicking another name swaps the card leaving its checkbox untouched; second click or Escape closes it.
  const compact = gloss("Compact padding");
  await compact.click();
  await expect(card).toHaveText("Tightens vertical spacing.");
  await expect(page.locator('input[name="compact"]')).not.toBeChecked();
  await compact.click();
  await expect(card).toHaveCount(0);
  await sticky.click();
  await expect(card).toHaveCount(1);
  await page.keyboard.press("Escape");
  await expect(card).toHaveCount(0);

  // Escape dismisses a hovered tooltip.
  await gloss("Reset on panel close").hover();
  await dwelt(page);
  await expect(preview).toContainText("Returns to 540px on reopen.");
  await putPreviewAway(page);

  // Keyboard Tab shows tooltip; Enter pins and unpins keeping focus on the name.
  const legend = btn(playground, "Explain “When leaving a thread”");
  await page.mouse.move(2, 2);
  await tabOnto(legend);
  await expect(preview).toContainText(
    "Controls whether wide mode persists across navigation.",
  );
  await page.keyboard.press("Enter");
  await expect(card).toHaveText(
    "Controls whether wide mode persists across navigation.",
  );
  await expect(legend).toHaveAttribute("aria-expanded", "true");
  await page.keyboard.press("Enter");
  await expect(card).toHaveCount(0);
  await expect(legend).toBeFocused();
});

test("playground candidates keep previews operable and submit one choice", async ({
  browser,
  page,
  serve,
}) => {
  const source = leafPage(
    "Choose the notification",
    `<lf-group id="candidates-q" label="Which notification?">
<lf-playground id="candidates" controls="top">
  <form id="candidates-settings"><label id="radius">Corner radius <input type="range" name="radius" min="0" max="24" value="10" /></label><button type="reset">Reset</button><button>Use these settings</button></form>
    <fieldset id="format"><legend>Notification</legend>
      <div id="format-banner"><label><input form="candidates-settings" type="radio" name="format" value="banner" checked /> Banner</label>
        <p>Checkout deployed.</p>
      </div>
      <div id="format-strip"><label><input form="candidates-settings" type="radio" id="format-strip-input" name="format" value="strip" /> Status strip</label>
        <label for="format-strip-input"><p>Checkout · deployed · 18 checks passed</p></label>
        <label>Preview title <input id="preview-title" value="Checkout"></label>
        <details><summary>Open preview</summary><p>Preview details</p></details>
      </div>
    </fieldset>
  <output name="summary">Build the <output for="format"></output>.</output>
</lf-playground></lf-group>`,
  );
  const served = await openServed(serve, page, source);
  const playground = page.locator("#candidates");
  const strip = page.locator("#format-strip-input");
  const preview = page.locator("#preview-title");
  const before = (await served.readEvents()).length;

  await page.getByText("Open preview", { exact: true }).click();
  await expect(page.getByText("Preview details", { exact: true })).toBeVisible();
  await preview.fill("Release complete");
  expect(await fieldValues(playground)).toEqual({
    radius: 10,
    format: "banner",
  });
  await page.getByRole("radio", { name: "Banner", exact: true }).press("ArrowRight");
  await expect(strip).toBeChecked();
  await expect(preview).toHaveValue("Release complete");
  await roundTrip(page);
  expect(
    ((await served.readEvents()).slice(before) as unknown as ActionEvent[]).map(
      (event) => [event.verb, event.detail.values],
    ),
  ).toEqual([["tune", { format: "strip" }]]);

  await reloadReady(page);
  await expect(strip).toBeChecked();
  await btn(page, "Reset", true).click();
  await expect(page.getByRole("radio", { name: "Banner", exact: true })).toBeChecked();
  await page
    .getByText("Checkout · deployed · 18 checks passed", { exact: true })
    .click();
  await expect(strip).toBeChecked();
  await page.keyboard.press("ArrowLeft");
  await expect(page.getByRole("radio", { name: "Banner", exact: true })).toBeChecked();
  await page.keyboard.press("ArrowRight");
  await sending(page, "the selected candidate", () =>
    btn(page, "Use these settings").click(),
  );
  expect((await lastAction(served)).detail).toEqual({
    values: { radius: 10, format: "strip" },
    changed: ["format"],
    says: { summary: "Build the strip." },
  });

  // Quoting the candidate playground disables external `form=` inputs while showing them.
  const quoted = source
    .replace(
      '<lf-playground id="candidates" controls="top">',
      '<lf-sample id="quoted-candidates" label="Notification comparison">' +
        '<lf-playground id="candidates" controls="top">',
    )
    .replace("</lf-playground>", "</lf-playground></lf-sample>");
  const quotedPage = await browser.newPage();
  await openServed(serve, quotedPage, quoted);
  await expect(quotedPage.getByRole("radio")).toHaveCount(2);
  await expect(quotedPage.locator("#candidates input[name]:enabled")).toHaveCount(0);
  await expect(quotedPage.getByText("Banner", { exact: true })).toBeVisible();
  await expect(quotedPage.getByText("Status strip", { exact: true })).toBeVisible();
  await expect(
    quotedPage.getByText("Checkout · deployed · 18 checks passed", { exact: true }),
  ).toBeVisible();
});

test("a sample child wears the playground's values from its first paint", async ({
  page,
  serve,
}) => {
  const LOUD = "rgb(200, 0, 0)";
  const FALLBACK = "rgb(12, 34, 56)";
  await openDoc(
    serve,
    page,
    "sample playground",
    `
<style>
  #tone label span { color: ${FALLBACK}; }
  @container style(--lf-playground-field-tone: loud) { #tone label span { color: ${LOUD}; } }
</style>
<h1>Tone playground</h1>
<p id="host-note">The page around the playground.</p>
<lf-group id="tone-ask" label="Which tone?"><h2 id="tone-ask-h">Which tone?</h2>
  <lf-playground id="tone-playground" controls="top">
    <form><fieldset id="tone"><legend>Tone</legend>
      <label><input type="radio" name="tone" value="quiet" checked> <span>Quiet</span></label>
      <label id="tone-loud"><input type="radio" name="tone" value="loud"> <span>Loud</span></label>
      <label id="tone-none"><input type="radio" name="tone" value=""> <span>None</span></label>
    </fieldset><button>Use these settings</button></form>
    <lf-sample id="tone-sample" label="tone sample"><template id="tone-page" data-sample>
      <style>
        :root[data-lf-playground-field-tone="loud"] #child-note,
        :root[data-lf-playground-field-tone="loud"] #child-draft p { color: ${LOUD}; }
        @container style(--lf-playground-field-tone: loud) { #child-prop { color: ${LOUD}; } }
      </style>
      <h1>Child page</h1>
      <p id="child-note">The page the candidate restyles.</p>
      <p id="child-prop">The property the candidate restyles.</p>
      <lf-draft id="child-draft"><pre>A draft the candidate restyles too.</pre></lf-draft>
    </template></lf-sample>
    <output name="summary">Use the <output for="tone"></output> tone.</output>
  </lf-playground></lf-group>`,
  );
  const sample = page.locator("#tone-sample");
  const child = page.frameLocator("#tone-sample iframe");
  const root = child.locator(":root");
  await expect(root).toHaveAttribute(`${FIELD}tone`, "quiet");
  await page.getByRole("radio", { name: "Quiet", exact: true }).press("ArrowRight");
  await expect(root).toHaveAttribute(`${FIELD}tone`, "loud");
  await expect(child.locator("#child-note")).toHaveCSS("color", LOUD);
  await expect(child.locator("#child-prop")).toHaveCSS("color", LOUD);
  await expect(page.locator("#tone-loud span")).toHaveCSS("color", LOUD);
  await expect(page.locator("#tone-none span")).toHaveCSS("color", FALLBACK);
  await expect(page.locator("#host-note")).not.toHaveCSS("color", LOUD);

  // The next child notes the color its words show in each frame, while its parent's first
  // answer, which carries the port and the values, waits as it would on a busy machine.
  await page.addInitScript(() => {
    if (window === top) return;
    const shown: string[] = [];
    (window as PaintedWindow).shown = shown;
    const look = () => {
      for (const words of document.querySelectorAll(
        "#child-note, #child-prop, #child-draft p",
      ))
        if (words.checkVisibility({ visibilityProperty: true, opacityProperty: true }))
          shown.push(getComputedStyle(words).color);
      requestAnimationFrame(look);
    };
    requestAnimationFrame(look);
    const held = new WeakSet<Event>();
    addEventListener(
      "message",
      (event) => {
        if (event.source !== parent || !event.ports.length || held.has(event)) return;
        event.stopImmediatePropagation();
        const { data, source, ports } = event;
        // Firefox refuses a sandboxed frame's parent as a new event's `source`, and
        // Chromium delivers nothing when an event it dispatched is dispatched again.
        let later: MessageEvent = event;
        try {
          later = new MessageEvent("message", { data, source, ports: [...ports] });
        } catch {
          // Firefox refuses a sandboxed frame's parent as `source`; keep `event`.
        }
        held.add(later);
        let frames = 12;
        const wait = () => {
          frames -= 1;
          if (frames) requestAnimationFrame(wait);
          else dispatchEvent(later);
        };
        requestAnimationFrame(wait);
      },
      true,
    );
  });
  await btn(sample, "Reset", true).click();
  await expect(root).toHaveAttribute(`${FIELD}tone`, "loud");
  await expect(sample).toHaveAttribute("data-lf-load-state", "ready");
  const frame = await contentFrameOf(sample.locator("iframe"));
  await frame.waitForFunction(() => (window as PaintedWindow).shown!.length > 0);
  expect(
    await frame.evaluate(() => [...new Set((window as PaintedWindow).shown)]),
  ).toEqual([LOUD]);
});

test("a press on a playground's control leaves the user in its sample", async ({
  page,
  serve,
}) => {
  await openDoc(
    serve,
    page,
    "focus playground",
    `
<h1>Ring playground</h1>
<lf-group id="ring-ask" label="Which ring?"><h2 id="ring-ask-h">Which ring?</h2>
  <lf-playground id="ring-playground" controls="top">
    <form>
      <button id="ring-wide" commandfor="ring-playground" command="--set" value="width=4">Wide</button>
      <fieldset id="ring"><legend>Ring</legend>
        <label id="ring-thin"><input type="radio" name="ring" value="thin" checked> Thin</label>
        <label><input type="radio" name="ring" value="thick"> Thick</label>
      </fieldset>
      <label>Width <input type="range" name="width" min="1" max="4" value="2"></label>
      <label><input type="checkbox" name="dim" role="switch"> Dim</label>
      <button type="reset">Reset</button><button>Use these settings</button>
    </form>
    <lf-sample id="ring-sample" label="ring sample"><template id="ring-page" data-sample>
      <p>The page the candidate restyles.</p>
      <button id="child-button" type="button">The current location</button>
    </template></lf-sample>
    <output name="summary">Use the <output for="ring"></output> ring.</output>
  </lf-playground></lf-group>`,
  );
  const playground = page.locator("#ring-playground");
  const child = page.frameLocator("#ring-sample iframe");
  const inChild = child.locator("#child-button");
  const holdsUser = () =>
    inChild.evaluate((el) => el.matches(":focus") && document.hasFocus());

  await inChild.focus();
  await playground.getByRole("switch", { name: "Dim" }).click();
  expect(await fieldValues(playground)).toMatchObject({ dim: true });
  expect(await holdsUser(), "after the switch").toBe(true);
  await btn(playground, "Wide", true).click();
  expect(await fieldValues(playground)).toMatchObject({ width: 4 });
  expect(await holdsUser(), "after the preset").toBe(true);
  await playground.locator("form button[type=reset]").click();
  expect(await fieldValues(playground)).toMatchObject({ width: 2, dim: false });
  expect(await holdsUser(), "after Reset").toBe(true);

  // A sample whose page has nothing focused holds no one, so the press takes the user to
  // the control.
  await child.getByText("The page the candidate").click();
  await page.locator("#ring-thin").click();
  await expect(page.getByRole("radio", { name: "Thin", exact: true })).toBeFocused();
});

test("annotated playground figures keep captions inline above examples and leave nested mockups alone", async ({
  page,
  serve,
}) => {
  await page.setViewportSize({ width: 1280, height: 900 });
  await openDoc(
    serve,
    page,
    "annotated playground",
    `
<style>
  .demo-box { background: var(--lf-card); padding: var(--lf-sp-2); border-radius: var(--lf-r); }
  #fig-hidden { display: none; }
</style>
<h1>Annotated playground</h1>
<lf-playground id="ann-pg" settled controls="top" data-width="available">
  <form id="ann-form">
    <fieldset id="tone"><legend>Tone</legend>
      <label><input type="radio" name="tone" value="calm" checked> Calm</label>
      <label><input type="radio" name="tone" value="bold"> Bold</label>
    </fieldset>
  </form>
  <figure id="fig-hidden"><figcaption><strong>Hidden A</strong></figcaption><div class="demo-box">A</div></figure>
  <figure id="fig-wide">
    <figcaption id="cap-wide">
      <strong id="cap-title">Answer spanner</strong>
      <span class="lf-tag">Proposed</span>
      <p id="cap-desc">Spans the full playground width inline beside the title and tag without stopping at the 720px reading measure.</p>
    </figcaption>
    <div class="demo-box" id="box-wide">
      <figure id="nested-fig">
        <figcaption><strong>Inner mockup</strong><p id="nested-desc">Stays block inside the mocked preview.</p></figcaption>
        <div>Mocked content</div>
      </figure>
    </div>
    <small id="trailing-note">Trailing note stays muted outside the card.</small>
  </figure>
  <figure id="fig-copy">
    <figcaption><strong>Copy sample</strong></figcaption>
    <h3>Heading in example</h3>
    <p id="example-para">A paragraph inside a prose comparison keeps body size.</p>
  </figure>
</lf-playground>`,
  );

  const readings = await page.evaluate(() => {
    const form = document.getElementById("ann-form")!;
    const cap = document.getElementById("cap-wide")!;
    const title = document.getElementById("cap-title")!;
    const desc = document.getElementById("cap-desc")!;
    const box = document.getElementById("box-wide")!;
    const nestedDesc = document.getElementById("nested-desc")!;
    const trailing = document.getElementById("trailing-note")!;
    const examplePara = document.getElementById("example-para")!;
    return {
      capWidth: Math.round(cap.getBoundingClientRect().width),
      gapBelowForm: Math.round(
        cap.getBoundingClientRect().top - form.getBoundingClientRect().bottom,
      ),
      gapAboveBox: Math.round(
        box.getBoundingClientRect().top - cap.getBoundingClientRect().bottom,
      ),
      sameFirstLine:
        Math.abs(
          title.getBoundingClientRect().top - desc.getBoundingClientRect().top,
        ) <= 6,
      nestedDescDisplay: getComputedStyle(nestedDesc).display,
      trailingDisplay: getComputedStyle(trailing).display,
      trailingFontSize: parseFloat(getComputedStyle(trailing).fontSize),
      exampleParaFontSize: parseFloat(getComputedStyle(examplePara).fontSize),
    };
  });

  expect(readings.capWidth).toBeGreaterThan(800);
  expect(readings.gapBelowForm).toBeGreaterThan(0);
  expect(readings.gapAboveBox).toBeGreaterThan(0);
  expect(readings.sameFirstLine).toBe(true);
  expect(readings.nestedDescDisplay).toBe("block");
  expect(readings.trailingDisplay).toBe("block");
  expect(readings.exampleParaFontSize).toBeGreaterThan(readings.trailingFontSize);

  // On a narrow viewport where the sole form moves to the bottom deck, the first visible
  // example still stands clear of the playground's top edge.
  await page.setViewportSize({ width: 390, height: 844 });
  const phoneTopGap = await page.evaluate(() => {
    const pg = document.getElementById("ann-pg")!;
    const cap = document.getElementById("cap-wide")!;
    return Math.round(cap.getBoundingClientRect().top - pg.getBoundingClientRect().top);
  });
  expect(phoneTopGap).toBeGreaterThan(0);
});
