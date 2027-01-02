/** Playgrounds: first paint from authored defaults, the working state and contributor
 *  drafts, sending a choice, quoted playgrounds, and their layout in a workspace. */
import fs from "node:fs";
import path from "node:path";
import type { Locator, Page, Route } from "playwright/test";
import type * as Keyboard from "../../../in_page/keyboard.ts";
import type * as ReadingRegions from "../../../in_page/reading_regions.ts";
import type * as Recorder from "../../../in_page/recorder.ts";
import type * as WorkLists from "../../../in_page/work_lists.ts";
import {
  appendComment,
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
import { markEdges, parseRgb, samplePng, tokenColor } from "../../harness/rings.ts";
import { leafPage, type ServedPage, type ServeFixture } from "../../harness/serve.ts";
import {
  contentFrameOf,
  dwelt,
  expectNear,
  holdMatching,
  holdRoutes,
  marginsLaidOut,
  oneFrame,
  openPage,
  PREVIEW,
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
  wordBox,
  wordPoint,
} from "../../harness/waits.ts";
import {
  consumeBrowserErrors,
  httpErrorConsole,
  drainBrowserErrors,
  takeBrowserErrors,
} from "../../harness/watches.ts";
import { pressSampleControl } from "../sample-reading-helpers.ts";
import { LINE_END } from "../aim/helpers.ts";
import { claimPage } from "../margin/helpers.ts";
import { OVERLAID_KEYBOARD } from "../on-screen-keyboard.ts";
import { cardPlaygroundPage, displayed, rep } from "./helpers.ts";

const keyboardInPage = inPage<typeof Keyboard>("tests/in_page/keyboard.js");
const readingRegions = inPage<typeof ReadingRegions>(
  "tests/in_page/reading_regions.js",
);
const recorder = inPage<typeof Recorder>("tests/in_page/recorder.js");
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
  readonly summary?: string;
  readonly detail: ActionDetail;
}

const CHOSEN = "data-lf-playground-chosen";
const FIELD = "data-lf-playground-field-";
const SUBMIT = "[data-lf-playground-submit]";
const RECORD = ".lf-playground-sent";
const SENT = "Sent";
const UNSENT = "Not sent yet";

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
${rep(9, (n) => `<label>Note ${n} <input name="n${n}"></label>`)}<button type="submit">Apply</button></form><p>The preview.</p></lf-playground>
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
    // It scrolls the settings, and never the page under them.
    const form = playground.locator("form");
    expect(await form.evaluate((el) => el.scrollTop)).toBeGreaterThan(0);
    await swipe(0.9, [0, 400]);
    expect(await page.evaluate(() => scrollY)).toBe(0);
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
  await tabOnto(slider);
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
test("on a phone the settings leave the preview most of the window, and Leaf's button its place", async ({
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
<form>${rows}<footer><button type="submit">Send</button></footer></form><p>The preview.</p></lf-playground>`,
    ),
  );
  const page = await browser.newPage({
    viewport: { width: 402, height: 620 },
    hasTouch: true,
  });
  await openPage(page, served.url);
  const settings = await boxOf(page.locator("#many > form"));
  expect(settings.y).toBeGreaterThan(620 * 0.6);
  expect(settings.y + settings.height).toBeCloseTo(620, 0);

  // Leaf's button stands beside Send, and no room is left empty under either.
  const send = await boxOf(page.getByRole("button", { name: "Send" }));
  const leaf = await boxOf(page.locator("#many lf-icon .lf-fp-icon"));
  expect(leaf.x).toBeGreaterThanOrEqual(send.x + send.width);
  expect(620 - (send.y + send.height)).toBeLessThan(send.height);
  await page.locator("#many lf-icon .lf-fp-icon").tap();
  await expect(page.locator(".lf-floating-panel")).toHaveAttribute("data-lf-open");
  await page.getByText("The preview.").tap();

  // Each setting can stand whole over the buttons.
  for (const name of ["s0", "s6", "s11"]) {
    await page.locator(`#many [name=${name}]`).focus();
    await rendered(page);
    const field = await boxOf(page.locator(`#many [name=${name}]`));
    expect(field.y).toBeGreaterThanOrEqual(settings.y);
    expect(field.y + field.height).toBeLessThanOrEqual(send.y);
  }
});

test(
  "on a phone a setting brings what it changed into view, and leaves what is in view",
  { tag: ["@firefox", "@webkit"] },
  async ({ browser, browserName, serve }) => {
    const served = await serve(
      leafPage(
        "Poster",
        `<h1>Poster</h1><lf-playground id="poster" label="Which poster?" controls="top">
<form><fieldset>
  <label id="ink"><input type="checkbox" name="ink"> Blue heading</label>
  <label id="foot"><input type="checkbox" name="foot"> Blue foot</label>
  <label id="tall"><input type="checkbox" name="tall"> Tall picture</label>
</fieldset><footer><button>Print it</button></footer></form>
<div><h2 id="heading">Spring fair</h2><small id="count">1 foot</small><div id="picture"></div><div class="room"></div><p id="by">By the river, past the boathouse, where the coaches stop and the band plays until the lanterns are lit</p></div></lf-playground>`,
        {
          head:
            "<style>.room { block-size: 1500px } #picture { block-size: 80px; background: gold }" +
            " #poster:has([name=tall]:checked) #picture { block-size: 200px }" +
            " #poster:has([name=ink]:checked) #heading," +
            " #poster:has([name=foot]:checked) :is(#by, #count) { color: rgb(0, 0, 255) }</style>",
        },
      ),
    );
    const page = await browser.newPage({
      viewport: { width: 390, height: 664 },
      hasTouch: true,
      isMobile: browserName !== "firefox",
    });
    await openPage(page, served.url);
    const press = async (id: string) => {
      await page.locator(id).evaluate((label) => {
        const form = label.closest("form")!;
        form.scrollTop +=
          label.getBoundingClientRect().top - form.getBoundingClientRect().top - 20;
      });
      await rendered(page);
      const { x, y, height } = await boxOf(page.locator(id));
      await page.touchscreen.tap(x + 30, y + height / 2);
    };
    await press("#ink");
    await expect(page.locator("#heading")).toHaveCSS("color", "rgb(0, 0, 255)");
    await scrollSettled(page);
    expect(await page.evaluate(() => scrollY)).toBe(0);
    // Of two changes too far apart to show at once, it goes to the larger.
    await press("#foot");
    await expect
      .poll(async () => {
        const { y, height } = await boxOf(page.locator("#by"));
        return y >= 0 && y + height <= (await boxOf(page.locator("#poster > form"))).y;
      })
      .toBe(true);

    // The user is reading the larger, so the page stays, though the other is out of sight.
    await scrollSettled(page);
    const reading = await page.evaluate(() => scrollY);
    await press("#foot");
    await expect(page.locator("#by")).not.toHaveCSS("color", "rgb(0, 0, 255)");
    await scrollSettled(page);
    expect(await page.evaluate(() => scrollY)).toBe(reading);

    // Of what it makes larger and what that pushes along, the page goes to the first.
    await press("#tall");
    await expect
      .poll(async () => {
        const { y, height } = await boxOf(page.locator("#picture"));
        return y >= 0 && y + height <= (await boxOf(page.locator("#poster > form"))).y;
      })
      .toBe(true);

    // A page the finger has just sent on goes where the finger sent it.
    const went = await page.evaluate(() => {
      const foot = document.querySelector<HTMLInputElement>("[name=foot]")!;
      const wait = new Promise<number>((resolve) =>
        addEventListener(
          "scroll",
          () =>
            requestAnimationFrame(() => {
              foot.dispatchEvent(new PointerEvent("pointerdown", { bubbles: true }));
              foot.click();
              const at = scrollY;
              let frames = 0;
              const settle = () =>
                ++frames < 20 ? requestAnimationFrame(settle) : resolve(scrollY - at);
              settle();
            }),
          { once: true },
        ),
      );
      scrollBy({ top: 40, behavior: "instant" });
      return wait;
    });
    expect(went).toBe(0);
  },
);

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
      // The settings show one setting over the buttons, so the user scrolls the next into
      // sight first, here by wheel. Until the user's next input, Leaf brings the field the
      // keyboard rose for back after every scroll (off-flow.ts, `revealOnShrink`), so it
      // undoes the scroll a tap would make to reach a field behind the buttons.
      const next = await box("[name=s5]");
      const buttons = await box("footer");
      await page.mouse.move(next.x + next.width / 2, buttons.y - 1);
      await page.mouse.wheel(0, next.y + next.height - buttons.y + 1);
      await expect
        .poll(async () => {
          const shown = await box("[name=s5]");
          return shown.y + shown.height <= (await box("footer")).y;
        })
        .toBe(true);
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
    expect(setting.read).toBeLessThanOrEqual(Math.floor(874 * 0.44) / 2);
    // The page can scroll to a field in its own flow.
    const inPage = await tapped("#try");
    expect(inPage.read).toBeCloseTo(inPage.stands, 0);
  },
);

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
  const wanted = {
    accent: "#8b4a5f",
    compact: true,
    radius: 17,
    title: "Ridge note; alert",
    tone: "bold",
  };
  // The edit is sent frames after the key, so `roundTrip` could return before it.
  await expect
    .poll(() => lastValues(served), { message: "the typed settings were never saved" })
    .toEqual([wanted]);

  // Each committed edit records the settings, asking nothing of the agent.
  const tunes = (await served.readEvents()).slice(before) as unknown as ActionEvent[];
  expect(new Set(tunes.map((e) => e.verb))).toEqual(new Set(["tune"]));
  expect(tunes.some((e) => e.attention)).toBe(false);
  const instruction =
    "Use a 17px radius, compact spacing set to on, a bold tone, #8b4a5f accents, and the title Ridge note; alert.";
  expect(await fieldValues(pg)).toEqual(wanted);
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
  await expect(pg.locator(RECORD)).toContainText(`${UNSENT} Another title`);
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
  // A script's own fields: one its button shows, and one a frame made.
  const made = '<span id="slot"></span><button id="show" type="button">Show</button>';
  const makes = `<script>
    const made = Object.assign(document.createElement("input"), { type: "password", name: "made" });
    document.querySelector("#slot").append(made);
    document.querySelector("#show").onclick = () => { made.type = "text"; };
    const frame = document.body.appendChild(document.createElement("iframe"));
    const framed = frame.contentDocument.createElement("input");
    document.querySelector("#slot").append(Object.assign(framed, { type: "password", name: "framed" }));
    frame.remove();
  </script>`;
  const served = await openLiveDoc(
    serve,
    page,
    "Sign in",
    `<h1>Sign in</h1>${account}${ask("token", "", secret("pin") + made)}${makes}`,
  );
  const typed: Record<string, string> = Object.fromEntries(
    [...Object.keys(kinds), "codes", "made", "framed"].map((name) => [
      name,
      `hunter-${name}`,
    ]),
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

  await page.locator("#show").click();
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

const DINNER_ASKS = [
  "sent",
  "edited",
  "withdrawn",
  "unsent",
  "renamed",
  "enlarged",
  "invalidated",
  "invalidated-sent",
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
    const kept = ["renamed", "enlarged", "invalidated", "invalidated-sent"].includes(
      name,
    );
    const field = name === "renamed" ? `${name}-${turn}` : name;
    const control = (attrs: string) =>
      name === "enlarged" && !first
        ? `<textarea ${attrs}></textarea>`
        : `<input ${attrs}>`;
    const byId = `<label>${name} by id ${control(`id="${name}-field" name="${field}-id"`)}</label>`;
    if (name === (first ? "joining" : "leaving")) return `<p>${byId}</p>`;
    const again = name.startsWith("invalidated") && !first ? "invalidated" : "";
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
  test(
    `only words the agent lacks outlive their form (${arrives})`,
    // WebKit calls Back from `about:blank` a "replace" (records/document-arrival.js).
    arrives === "while away" ? { tag: "@webkit" } : {},
    async ({ page, serve }) => {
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
        if (["sent", "edited", "invalidated-sent"].includes(ask)) await send(ask);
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
        (await box.evaluate((el) => (el as HTMLInputElement).value))
          .split("\n\n")
          .sort();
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

      const stay = of("enlarged", "invalidated", "bob");
      const ann = of("ann");
      expect(await shown()).toEqual(
        Object.fromEntries(
          Object.keys(typed)
            .filter((k) => !(k in ann))
            .map((k) => [k, stay[k] ?? ""]),
        ),
      );
      const sent = of("sent", "invalidated-sent");
      const unsent = Object.fromEntries(
        Object.entries(typed).filter(([k]) => !(k in sent)),
      );
      expect(await boxLines()).toEqual(
        asLines(
          Object.fromEntries(Object.entries(unsent).filter(([k]) => !(k in stay))),
        ),
      );
      await fill("invalidated-sent", "Curry for invalidated-sent");
      await page.getByRole("heading", { name: "Dinners" }).click();
      await roundTrip(page);
      await publish(served, page, 3, dinnerAsks(null), "no questions");
      await roundTrip(page);
      expect(await boxLines()).toEqual(
        asLines({ ...unsent, ...of("invalidated-sent") }),
      );
      await consumeBrowserErrors(page, { code: "words-left-screen" });
    },
  );
}

test("a choice changed as a rewrite of its sent form waits outlives it", async ({
  page,
  serve,
}) => {
  const kitchenPage = (
    options: readonly string[],
    checked: string,
    tap = "",
    again = "",
  ) => {
    const worktops = options
      .map(
        (each) =>
          `<label><input type="radio" name="worktop" value="${each}"${each === checked ? " checked" : ""}> ${each}</label>`,
      )
      .join("");
    return leafPage(
      "Kitchens",
      `<h1>Kitchens</h1><lf-group id="kitchen-ask"><h2>Which kitchen?</h2><lf-playground id="kitchen" ${again}><form>${worktops}<label>Tap <input name="tap" value="${tap}"></label><button>Send</button></form><output name="summary">Build it.</output></lf-playground></lf-group>`,
    );
  };
  const served = await openLive(
    serve,
    page,
    kitchenPage(["laminate", "ash", "oak", "quartz"], "laminate"),
  );
  const form = page.locator("#kitchen");
  const tap = form.getByLabel("Tap", { exact: true });
  const worktop = (name: string) => form.getByRole("radio", { name });
  await tap.fill("brass");
  await worktop("quartz").check();
  await sending(page, "the kitchen", () => btn(form, "Send").click());
  await tap.press("End");
  const { revision } = await served.publish(
    2,
    kitchenPage(["laminate", "oak", "quartz"], "oak", "brass", "invalidated"),
    "oak",
  );
  await sending(page, "unsent change", () => tap.fill("copper"));
  await tap.blur();
  await waitForRevision(page, revision);
  for (let pass = 0; pass < 2; pass += 1) {
    await expect(worktop("oak")).toBeChecked();
    await expect(tap).toHaveValue("copper");
    await reloadReady(page);
  }
});

test("a slider set past a new version's end stands at that end, and one that takes a word's place at its start", async ({
  page,
  serve,
}) => {
  const look = (max: number, size: string) =>
    leafPage(
      "Look",
      `<h1>Look</h1><lf-playground id="look" label="How round?"><form><label>Radius <input type="range" name="radius" min="0" max="${max}" value="4"></label><label>Size ${size}</label><button>Send</button></form></lf-playground>`,
    );
  const words =
    '<select name="size"><option value="small">Small</option><option value="large">Large</option></select>';
  const served = await openLive(serve, page, look(20, words));
  const radius = page.getByLabel("Radius");
  const size = page.getByLabel("Size");
  await sending(page, "the radius", () => radius.fill("14"));
  await sending(page, "the size", () => size.selectOption("large"));
  const { revision } = await served.publish(
    2,
    look(10, '<input type="range" name="size" min="0" max="20" value="6">'),
    "10 at most, and sizes by number",
  );
  await waitForRevision(page, revision);
  for (let pass = 0; pass < 2; pass += 1) {
    await expect(radius).toHaveValue("10");
    await expect(size).toHaveValue("6");
    if (!pass) await reloadReady(page);
  }
  await sending(page, "the answer", () => btn(page.locator("#look"), "Send").click());
  const sent = (await served.readEvents()).filter((e) => e["verb"] === "choose").at(-1);
  expect(sent?.["detail"]).toEqual({
    values: { radius: 10, size: 6 },
    changed: ["radius"],
  });
});

test("a sent form with one setting asked again keeps the rest", async ({
  page,
  serve,
}) => {
  const source = (invalidated = "") =>
    leafPage(
      "Kitchen",
      `<h1>Kitchen</h1><lf-group id="ask"><h2>Which kitchen?</h2>
<lf-playground id="kitchen"><form><p id="taps"${invalidated}><label>Tap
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

  await publish(served, page, 2, source(" invalidated"), "the brass tap costs more");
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
      packers: form.getByLabel("Packers", { exact: true }),
      lift: form.getByLabel("Tail lift", { exact: true }),
      note: form.getByLabel("Note", { exact: true }),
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
    const note = page.getByLabel("Note", { exact: true });
    const packers = page.getByLabel("Packers", { exact: true });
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
    await sending(page, "the lift", () =>
      page.getByLabel("Tail lift", { exact: true }).check(),
    );
    expect(await lastValues(served)).toEqual([{ note: "Back gate", lift: true }]);
    await sending(page, "the reset", () => btn(page, "Reset", true).click());
    await expect(packers).toHaveValue("5");
    await expect(note).toHaveValue("None");
    expect(await lastValues(served)).toEqual([{}]);
  },
);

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
  const note = page.getByLabel("Note", { exact: true });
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
    await expect(page.locator(RECORD)).toContainText(SENT);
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
  // The quantity is recorded as the frames after its key pass.
  await expect
    .poll(async () => {
      await context.clock.runFor(20);
      return (await readTraffic(other)).sends;
    })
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

test("comment markers pass under the buttons the settings scroll beneath", async ({
  page,
  serve,
}) => {
  const settings = Array.from(
    { length: 12 },
    (_, i) =>
      `<p id="note-${i}">What setting ${i} does</p><label>Setting ${i} <input name="s${i}" value="${i}"></label>`,
  ).join("");
  const served = await serve(
    leafPage(
      "Many settings",
      `<h1>Many settings</h1><lf-playground id="many" label="Which settings?" controls="rail"><form>
${settings}<footer><button>Use these settings</button><button type="reset">Reset</button></footer></form>
<div>Preview</div></lf-playground>`,
    ),
  );
  for (let i = 0; i < 12; i += 1)
    await appendComment(served, `Why ${i}?`, { anchor: { element: `note-${i}` } });
  await openPage(page, served.url);
  for (const [width, height] of [
    [1400, 700],
    [390, 844],
  ] as const) {
    await resized(page, width, height);
    const form = page.locator("#many > form");
    for (const top of [0, 40, 80, 120]) {
      await form.evaluate(
        (el, to) => el.scrollTo({ top: to, behavior: "instant" }),
        top,
      );
      await marginsLaidOut(page);
      const over = () =>
        page.locator("#many > form > footer").evaluate((foot) => {
          const at = foot.getBoundingClientRect();
          return [...document.querySelectorAll(".lf-margin-entry")].filter((entry) => {
            const box = entry.getBoundingClientRect();
            const y = (Math.max(box.top, at.top) + Math.min(box.bottom, at.bottom)) / 2;
            return (
              box.bottom > at.top + 2 &&
              box.top < at.bottom &&
              entry.contains(document.elementFromPoint((box.left + box.right) / 2, y))
            );
          }).length;
        });
      await expect.poll(over, `${width} px, scrolled ${top}`).toBe(0);
    }
  }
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
      "border: 1px solid var(--lf-rule); border-radius: var(--lf-r)";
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

test("unthemed rail playgrounds style buttons and checkboxes with Leaf faces", async ({
  page,
  serve,
}) => {
  const served = await serve(
    leafPage(
      "Unthemed rail",
      `<main class="layout-workspace"><header><h1>Unthemed rail</h1></header>
<lf-playground id="unthemed-rail" label="Unthemed choices" controls="rail">
  <form>
    <fieldset>
      <label id="chk-wrap"><input id="chk-box" type="checkbox" name="grid"> Show grid</label>
    </fieldset>
    <footer>
      <button>Use this</button>
      <output name="summary">Grid: <output for="grid"></output>.</output>
    </footer>
  </form>
  <form>
    <fieldset>
      <button type="button" id="rail-trigger">Replay</button>
    </fieldset>
  </form>
  <div>Preview</div>
</lf-playground></main>`,
    ),
    { reading: false, packages: ["default", "playground"] },
  );
  await openPage(page, served.url);

  const [card, rule, ink, field, accent] = await Promise.all([
    tokenColor(page, "--lf-card"),
    tokenColor(page, "--lf-rule"),
    tokenColor(page, "--lf-ink"),
    tokenColor(page, "--lf-field"),
    tokenColor(page, "--lf-accent"),
  ]);

  const trigger = page.locator("#rail-trigger");
  await expect(trigger).toHaveCSS("border-radius", "6px");
  await expect(trigger).toHaveCSS("border-top-color", rule);
  await expect(trigger).toHaveCSS("background-color", card);
  await expect(trigger).toHaveCSS("color", ink);

  const checkbox = page.locator("#chk-box");
  const wrap = page.locator("#chk-wrap");
  await expect(checkbox).toHaveCSS("appearance", "none");
  await expect(checkbox).toHaveCSS("background-color", field);
  await wrap.click();
  await expect(checkbox).toBeChecked();
  await expect(checkbox).toHaveCSS("background-color", accent);

  // Keyboard focus draws one ring on the label rather than doubling on the input.
  await page.locator("#unthemed-rail button:has-text('Use this')").focus();
  await page.keyboard.press("Shift+Tab");
  await expect(checkbox).toBeFocused();
  await expect(checkbox).toHaveCSS("outline-style", "none");
  await expect(wrap).toHaveCSS("outline-style", "solid");
});

test("scene trigger buttons wear a framed face beside scene radios and stack on a phone", async ({
  page,
  serve,
}) => {
  const playgroundMarkup = (id: string, controls: "top" | "rail") => `
<lf-playground id="${id}" label="Choose a surface (${controls})" controls="${controls}" data-width="available">
  <form>
    <fieldset>
      <button id="${id}-preset" commandfor="${id}" command="--set" value="tone=bold">Bold preset</button>
    </fieldset>
    <fieldset>
      <fieldset id="${id}-tone"><legend>Tone</legend>
        <label><input type="radio" name="tone" value="calm" checked> Calm</label>
        <label><input type="radio" name="tone" value="bold"> Bold</label>
      </fieldset>
    </fieldset>
    <footer>
      <button>Use this</button>
      <button type="reset" id="${id}-reset">Reset</button>
    </footer>
  </form>
  <form>
    <fieldset>
      <fieldset id="${id}-scenario"><legend>Scenario</legend>
        <label><input type="radio" name="scenario" value="a" checked> Default</label>
        <label><input type="radio" name="scenario" value="b"> Busy</label>
      </fieldset>
      <fieldset id="${id}-events"><legend>Events</legend>
        <button type="button" id="${id}-trigger">Fire event</button>
        <button type="button" id="${id}-disabled" disabled>Disabled</button>
      </fieldset>
    </fieldset>
  </form>
  <p>Preview</p>
</lf-playground>`;

  await openDoc(
    serve,
    page,
    "View triggers",
    `<div style="container-type: inline-size">${playgroundMarkup("pg-top", "top")}${playgroundMarkup("pg-rail", "rail")}</div>`,
  );
  await resized(page, 1280, 900);

  const [card, rule, ink, field] = await Promise.all([
    tokenColor(page, "--lf-card"),
    tokenColor(page, "--lf-rule"),
    tokenColor(page, "--lf-ink"),
    tokenColor(page, "--lf-field"),
  ]);

  for (const id of ["pg-top", "pg-rail"] as const) {
    await test.step(`desktop alignment and framed face (${id})`, async () => {
      const scenarioLegend = page.locator(`#${id}-scenario > legend`);
      const eventsLegend = page.locator(`#${id}-events > legend`);
      const radioLabel = page.locator(`#${id}-scenario > label`).first();
      const trigger = page.locator(`#${id}-trigger`);
      const disabled = page.locator(`#${id}-disabled`);
      const reset = page.locator(`#${id}-reset`);
      const preset = page.locator(`#${id}-preset`);

      await trigger.scrollIntoViewIfNeeded();
      await rendered(page);

      const [sLegBox, eLegBox, radioBox, trigBox] = await Promise.all([
        boxOf(scenarioLegend),
        boxOf(eventsLegend),
        boxOf(radioLabel),
        boxOf(trigger),
      ]);
      expectNear(eLegBox.y, sLegBox.y, 1);
      expectNear(eLegBox.x, trigBox.x, 1);
      expectNear(trigBox.height, radioBox.height + 6, 1);
      expectNear(trigBox.y + trigBox.height, radioBox.y + radioBox.height + 3, 1);

      // Resting framed neutral face.
      await expect(trigger).toHaveCSS("border-radius", "6px");
      await expect(trigger).toHaveCSS("border-top-color", rule);
      await expect(trigger).toHaveCSS("background-color", card);
      await expect(trigger).toHaveCSS("color", ink);

      // Hover and active responses on the enabled trigger.
      await page.mouse.move(
        trigBox.x + trigBox.width / 2,
        trigBox.y + trigBox.height / 2,
      );
      await expect(trigger).toHaveCSS("background-color", field);
      const hoverBorder = await trigger.evaluate(
        (el) => getComputedStyle(el).borderTopColor,
      );
      expect(hoverBorder).not.toBe(rule);

      await page.mouse.down();
      const active = await trigger.evaluate((el) => ({
        matchesActive: el.matches(":active"),
        bg: getComputedStyle(el).backgroundColor,
        border: getComputedStyle(el).borderTopColor,
      }));
      await page.mouse.up();
      expect(active.matchesActive).toBe(true);
      expect(active.bg).not.toBe(card);
      expect(active.bg).not.toBe(field);
      expect(active.border).not.toBe(rule);
      expect(active.border).not.toBe(hoverBorder);

      // Disabled trigger stays dimmed and ignores hover.
      await expect(disabled).toHaveCSS("opacity", "0.5");
      const disBox = await boxOf(disabled);
      await page.mouse.move(disBox.x + disBox.width / 2, disBox.y + disBox.height / 2);
      await expect(disabled).toHaveCSS("background-color", card);

      // Reset and presets stay quiet.
      await page.mouse.move(2, 2);
      await expect(reset).toHaveCSS("border-top-color", "rgba(0, 0, 0, 0)");
      await expect(reset).toHaveCSS("background-color", "rgba(0, 0, 0, 0)");
      await expect(preset).toHaveCSS("border-top-color", "rgba(0, 0, 0, 0)");
      await expect(preset).toHaveCSS("background-color", "rgba(0, 0, 0, 0)");
    });
  }

  await test.step("stacks cleanly at phone width", async () => {
    await resized(page, 390, 844);
    for (const id of ["pg-top", "pg-rail"] as const) {
      const scenario = page.locator(`#${id}-scenario`);
      const events = page.locator(`#${id}-events`);
      await events.scrollIntoViewIfNeeded();
      await rendered(page);
      const [sBox, eBox] = await Promise.all([boxOf(scenario), boxOf(events)]);
      expect(eBox.y).toBeGreaterThanOrEqual(sBox.y + sBox.height - 1);
      expect(eBox.x + eBox.width).toBeLessThanOrEqual(390);
    }
    expect(
      await page.evaluate(
        () => document.documentElement.scrollWidth - window.innerWidth,
      ),
    ).toBe(0);
  });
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
  // The user picks by the choice's words, which stand over the radio in Firefox, and
  // before the option's ⓘ.
  await page.locator("#second-a").click({ position: { x: 12, y: 8 } });
  await expect(page.locator("#second-a input")).toBeChecked();
  await expect(page.locator("#first-a input")).toBeChecked();
  expect(await fieldValues(page.locator("#first"))).toEqual({ mode: "a" });
  expect(await fieldValues(page.locator("#second"))).toEqual({ mode: "a" });
});

test("a preset under the pointer or the keys shows the settings and the preview as a press would leave them", async ({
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
<fieldset><button id="${controls}-loud" commandfor="${controls}" command="--set" value="size=large&amp;weight=light&amp;gap=7">Loud</button></fieldset>
<fieldset><legend>Size</legend><label><input type="radio" name="size" value="small" checked> Small <small>Fits a card</small></label><label><input type="radio" name="size" value="large"> Large <small>Fills a page</small></label></fieldset>
<fieldset><legend>Weight</legend><label><input type="radio" name="weight" value="light" checked> Light</label><label><input type="radio" name="weight" value="bold"> Bold</label></fieldset>
<fieldset><legend>Face</legend><label><input type="radio" name="face" value="sans" checked> Sans</label><label><input type="radio" name="face" value="serif"> Serif</label></fieldset>
<label for="${controls}-gap">Gap <output for="gap"></output><input id="${controls}-gap" type="range" name="gap" min="1" max="9" value="4"></label>
<button id="${controls}-plain" commandfor="${controls}" command="--set" value="face=serif">Plain</button><button>Use these settings</button></form>
<form><fieldset><legend>Width</legend><label><input type="radio" name="width" value="wide" checked> Wide</label><label><input type="radio" name="width" value="phone"> Phone</label></fieldset></form><p>Preview</p></lf-playground></lf-group>`,
      )
      .join("") +
      `<style>@container style(--lf-playground-field-size: large) { lf-playground > p { font-size: 30px; } }</style>`,
  );
  for (const controls of placed)
    await test.step(`controls ${controls}`, async () => {
      const pg = page.locator(`#${controls}`);
      const preset = btn(pg, "Loud", true);
      const accent = await tokenColor(page, "--lf-accent");
      // The options drawn as selected, by the edge a selected one has, those to be sent
      // whose words wear its ink, those faded, the words under Size, the slider's number,
      // how large the preview is, and what the form holds.
      const read = () =>
        pg.evaluate((root, accent) => {
          const labels = [...root.querySelectorAll("form fieldset > label")].map(
            (label) => ({
              name: label.childNodes[1]?.textContent?.trim(),
              style: getComputedStyle(label),
            }),
          );
          return {
            selected: labels
              .filter(({ style }) => !style.borderTopColor.endsWith(", 0)"))
              .map(({ name }) => name),
            inked: labels
              .filter(({ style }) => style.color === accent)
              .map(({ name }) => name),
            faded: labels
              .filter(({ style }) => style.opacity !== "1")
              .map(({ name }) => name),
            words: root.querySelector("[data-lf-playground-shown]")?.textContent,
            gap: root.querySelector("form output")?.textContent,
            large:
              getComputedStyle(root.querySelector(":scope > p")!).fontSize === "30px",
            held: new URLSearchParams(
              [...new FormData(root.querySelector("form")!)].map(
                ([name, value]): [string, string] => [name, String(value)],
              ),
            ).toString(),
          };
        }, accent);
      const atRest = {
        selected: ["Small", "Light", "Sans", "Wide"],
        inked: ["Small", "Light", "Sans"],
        faded: [],
        words: "Fits a card",
        gap: "4",
        large: false,
        held: "size=small&weight=light&face=sans&gap=4",
      };
      const aimed = {
        ...atRest,
        inked: ["Large", "Light", "Sans"],
        words: "Fills a page",
        gap: "7",
        large: true,
      };
      await expect.poll(read, { message: "on arrival" }).toEqual(atRest);
      // Words the user has selected in an option stay so as its marks come and go.
      const selected = () => page.evaluate(() => getSelection()?.toString());
      await pg
        .locator("label", { hasText: "Large" })
        .evaluate((label) =>
          getSelection()?.setBaseAndExtent(
            label.childNodes[1]!,
            1,
            label.childNodes[1]!,
            6,
          ),
        );
      await preset.hover();
      await expect.poll(read, { message: "pointer on Loud" }).toEqual(aimed);
      expect(await selected()).toBe("Large");
      await page.mouse.move(0, 0);
      await expect.poll(read, { message: "pointer left" }).toEqual(atRest);
      expect(await selected()).toBe("Large");
      await tabOnto(preset);
      await expect.poll(read, { message: "Tab on Loud" }).toEqual(aimed);
      await page.keyboard.press("Tab");
      await expect.poll(read, { message: "Tab moved on" }).toEqual(atRest);
      await preset.click();
      const pressed = {
        ...aimed,
        selected: ["Large", "Light", "Sans", "Wide"],
        held: "size=large&weight=light&face=sans&gap=7",
      };
      await expect.poll(read, { message: "after Loud applied" }).toEqual(pressed);
      // Pressing the next preset takes focus from the last one.
      await btn(pg, "Plain", true).click();
      await expect.poll(read, { message: "after Plain applied" }).toEqual({
        ...pressed,
        selected: ["Large", "Light", "Serif", "Wide"],
        inked: ["Large", "Light", "Serif"],
        held: "size=large&weight=light&face=serif&gap=7",
      });
    });
});

test("settings the user keeps come back whole, over a reload and a new version", async ({
  page,
  serve,
}) => {
  // A script writes a note for each style, which the user may clear.
  const html = (heading: string) =>
    leafPage(
      "Kept settings",
      `<h1>${heading}</h1><lf-group id="card-q" label="Which card?"><lf-playground id="card" controls="rail"><form>
<fieldset><fieldset><legend>Style</legend><label><input type="radio" name="style" value="plain" checked> Plain <small>No frame</small></label><label><input type="radio" name="style" value="framed"> <b aria-hidden="true">▢</b> Framed <small>A thin line</small></label></fieldset>
<fieldset><legend>Mood</legend><label><input type="radio" name="mood" value="calm"> Calm</label><label><input type="radio" name="mood" value="loud"> Loud</label></fieldset>
<label for="size">Size, <output for="size"></output> px<input id="size" type="range" name="size" min="10" max="30" value="12"></label>
<label><input type="checkbox" name="photo" checked> Photo</label>
<label for="note">Note<input id="note" name="note"></label></fieldset>
<footer><button>Use this card</button><button type="reset">Reset</button></footer></form>
<form><fieldset><legend>Window</legend><label><input type="radio" name="window" value="wide" checked> Wide</label><label><input type="radio" name="window" value="narrow"> Narrow</label></fieldset></form>
<p>Card at <output for="size"></output></p></lf-playground></lf-group>
<script>
  const [form] = document.querySelector("#card").children;
  form.addEventListener("input", ({ target }) => {
    if (target.name === "style")
      form.note.value = target.value === "framed" ? "In a thin line" : "";
  });
</script>`,
    );
  const served = await openLive(serve, page, html("Cards"));
  const pg = page.locator("#card");
  const keep = btn(pg, "Keep these settings");
  const stop = btn(pg, "Stop keeping these settings");
  const kept = pg.getByRole("group", { name: "Versions" }).getByRole("button");
  const shown = pg.locator(":scope > p");
  const held = () =>
    pg
      .locator("form")
      .evaluateAll((forms) =>
        forms
          .map((form) =>
            new URLSearchParams(
              [...new FormData(form as HTMLFormElement)].map(([name, value]) => [
                name,
                String(value),
              ]),
            ).toString(),
          )
          .join("&"),
      );
  const pick = (name: string) =>
    pg.locator("label:has([type=radio])").filter({ hasText: name }).click();
  await expect(kept).toHaveCount(0);

  const note = pg.getByRole("textbox", { name: "Note" });
  await pick("Framed");
  await expect(note).toHaveValue("In a thin line");
  await note.fill("");
  await pg.getByRole("slider").focus();
  for (let size = 12; size < 26; size++) await page.keyboard.press("ArrowRight");
  await sending(page, "the first kept", () => keep.click());
  await expect(kept).toHaveText(["Framed, Size, 26 px"]);
  await expect(stop).toBeVisible();

  await pick("Plain");
  await pick("Loud");
  await pick("Narrow");
  await pg.getByRole("slider").focus();
  await page.keyboard.press("Home");
  await pg.getByRole("checkbox").click();
  await expect(stop).toHaveCount(0);
  await sending(page, "the second kept", () => keep.click());
  await expect(kept).toHaveText([
    "Framed, Size, 26 px",
    "Loud, Size, 10 px, Photo: off",
  ]);
  const second = "style=plain&mood=loud&size=10&note=&window=narrow";
  expect(await held()).toBe(second);

  // Pointing at one or stepping onto it shows nothing, so nothing moves before a press.
  await kept.first().hover();
  await rendered(page);
  await expect(shown).toHaveText("Card at 10");
  await page.mouse.move(0, 0);
  await tabOnto(kept.first());
  await rendered(page);
  await expect(shown).toHaveText("Card at 10");

  // The mood the first had none of is unpicked, the note the user cleared stays clear of
  // what the script writes, and the window, which is how the preview is seen, stays.
  const first = "style=framed&size=26&photo=on&note=&window=narrow";
  await sending(page, "the first again", () => page.keyboard.press("Enter"));
  expect(await held()).toBe(first);
  await expect(shown).toHaveText("Card at 26");
  await expect(kept.first()).toHaveAttribute("aria-pressed", "true");

  await reloadReady(page);
  await saveSource(served, page, html("New cards"));
  await expect(page.getByRole("heading", { name: "New cards" })).toBeVisible();
  expect(await held()).toBe(first);
  await sending(page, "the second again", () => kept.last().click());
  expect(await held()).toBe(second);
  await sending(page, "the card", () => btn(pg, "Use this card").click());
  expect((await lastAction(served)).detail).toEqual({
    values: { style: "plain", mood: "loud", size: 10, photo: false, note: "" },
    changed: ["mood", "size", "photo"],
  });

  // Pressed on kept settings, the button stops keeping them, which Undo takes back.
  // The one that is sent stands first, as the version the agent has.
  const sent = "Sent Loud, Size, 10 px, Photo: off";
  const other = "Framed, Size, 26 px";
  await expect(kept).toHaveText([sent, other]);
  // Its button says whole, with each setting's name, what its one line may cut.
  await expect(kept.last()).toHaveAccessibleName(
    "Style: Framed · Size, 26 px · Photo: on",
  );
  await sending(page, "the first once more", () => kept.last().click());
  await sending(page, "one no longer kept", () => stop.click());
  await expect(kept).toHaveCount(1);
  expect(await held()).toBe(first);
  await undo(page);
  await expect(kept.last()).toHaveText(other);
  await sending(page, "it again no longer kept", () => stop.click());
  await pick("Calm");
  await sending(page, "a third kept", () => keep.click());
  await expect(kept.last()).toHaveText("Framed, Calm, Size, 26 px");
  await sending(page, "what was sent", () => kept.first().click());
  expect(await held()).toBe(second);
  await expect(kept.first()).toHaveText(sent);
});

// How far `box` goes from where it stood in any frame the browser paints during `act`.
const strays = async (page: Page, box: Locator, act: () => Promise<unknown>) => {
  const watch = await box.evaluateHandle((node) => {
    const from = node.getBoundingClientRect().top;
    const seen = { far: 0, going: true };
    // A message sent from a frame is heard once that frame is painted.
    const painted = new MessageChannel();
    painted.port1.onmessage = () => {
      seen.far = Math.max(seen.far, Math.abs(node.getBoundingClientRect().top - from));
    };
    const look = () => {
      painted.port2.postMessage(null);
      if (seen.going) requestAnimationFrame(look);
    };
    look();
    return seen;
  });
  await act();
  await rendered(page);
  await rendered(page);
  return watch.evaluate((seen) => {
    seen.going = false;
    return seen.far;
  });
};

test("the versions come beside the button without moving it, at the window's foot or not", async ({
  page,
  serve,
}) => {
  const parts = (count: number) =>
    rep(
      count,
      (at) =>
        `<fieldset><legend>Part ${at}</legend><label><input type="radio" name="p${at}" value="a" checked> Oak</label><label><input type="radio" name="p${at}" value="b"> Beech</label></fieldset>`,
    );
  const own = (css: string) =>
    `<lf-playground id="it" label="Which?"><form style="${css}"><div>${parts(2)}</div><div style="display: flex"><button>Use it</button><button type="reset">Reset</button></div></form></lf-playground>`;
  const leaf = (count: number) =>
    `<div style="container-type: inline-size"><lf-playground id="it" label="Which?" controls="rail"><form><fieldset>${parts(count)}</fieldset><footer><button>Use it</button></footer></form><div style="height: 1200px">Preview</div></lf-playground></div>`;
  const cases = {
    "a form at the window's foot": own(
      "position: fixed; inset: 0 auto 6rem 0; inline-size: 20rem; display: flex; flex-direction: column; justify-content: space-between",
    ),
    "a form at its own height": own(""),
    "Leaf's settings, with room": leaf(2),
    "Leaf's settings, scrolling": leaf(14),
  };
  for (const [width, height] of [
    [1280, 800],
    [390, 844],
  ] as const)
    for (const [name, html] of Object.entries(cases))
      await test.step(`${name}, ${width}`, async () => {
        await resized(page, width, height);
        await openDoc(serve, page, name, html);
        const pg = page.locator("#it");
        const send = btn(pg, "Use it");
        await send.scrollIntoViewIfNeeded();
        await scrollSettled(page);
        const far = await strays(page, send, () =>
          sending(page, name, () => send.click()),
        );
        await expect(pg.getByRole("group", { name: "Versions" })).toBeVisible();
        expect(far).toBeLessThan(1);
      });
});

test("an Undo as soon as a version comes back takes back that press alone", async ({
  page,
  serve,
}) => {
  await openDoc(
    serve,
    page,
    "Callback",
    `<lf-group id="call-q" label="When shall we call?"><lf-playground id="call"><form>
<label>Phone <input name="phone"></label><button>Call me</button></form></lf-playground></lf-group>`,
  );
  const phone = page.getByRole("textbox", { name: "Phone" });
  await sending(page, "no number", () =>
    page.getByRole("button", { name: "Call me" }).click(),
  );
  await sending(page, "the number", () => phone.fill("0770 900"));
  await page.locator(RECORD).click();
  await expect(phone).toHaveValue("");
  await undo(page);
  await expect(phone).toHaveValue("0770 900");
});

test("going back to a version moves nothing the user may press next, on a page that ends by it", async ({
  page,
  serve,
}) => {
  await openDoc(
    serve,
    page,
    "Tall and short",
    `<style>#tall > div { block-size: calc(var(--lf-playground-field-size) * 1px) }</style><h1>Tall and short</h1>
<lf-group id="tall-q" label="How tall?"><lf-playground id="tall" label="How tall?" controls="rail" data-width="available"><form><fieldset>
<fieldset><legend>Height</legend>${[900, 1200, 1600].map((px) => `<label><input type="radio" name="size" value="${px}" ${px === 1600 ? "checked" : ""}> ${px}</label>`).join("")}</fieldset>
</fieldset><footer><button>Use it</button></footer></form><div>Preview</div></lf-playground></lf-group>`,
  );
  const tall = page.locator("#tall");
  const versions = tall.getByRole("group", { name: "Versions" }).getByRole("button");
  const keep = btn(tall, "Keep these settings");
  for (const viewport of [
    { width: 1280, height: 800 },
    { width: 390, height: 844 },
  ])
    await test.step(`${viewport.width}x${viewport.height}`, async () => {
      await resized(page, viewport.width, viewport.height);
      for (const px of ["900", "1200", "1600"]) {
        await tall.locator("label").filter({ hasText: px }).click();
        if (await keep.isVisible()) await sending(page, px, () => keep.click());
      }
      await expect(versions).toHaveCount(3);
      await page.mouse.move(20, 300);
      await page.mouse.wheel(0, 5000);
      await scrollSettled(page);
      const places = () =>
        versions.evaluateAll((all) =>
          all.map((each) => Math.round(each.getBoundingClientRect().y)),
        );
      const stood = await places();
      for (const at of [0, 2, 1, 0]) {
        await versions.nth(at).click();
        await expect(versions.nth(at)).toHaveAttribute("aria-pressed", "true");
        await rendered(page);
        for (const [n, y] of (await places()).entries()) expectNear(y, stood[n]!, 2);
      }
    });
});

test("the notice of an undo covers neither the buttons nor the versions", async ({
  page,
  serve,
}) => {
  await openExample(serve, page, "course-page");
  const pg = page.locator("lf-playground");
  const send = pg.locator("[data-lf-playground-submit]");
  const notice = page.locator(".lf-fp-peek[data-lf-shown]");
  for (const [width, height, ...inks] of [
    [1440, 900, "Moss", "Black"],
    [390, 844, "Cobalt", "Pink"],
  ] as const)
    await test.step(`${width}x${height}`, async () => {
      await resized(page, width, height);
      for (const ink of inks) {
        await pg.locator("label").filter({ hasText: ink }).first().click();
        await sending(page, ink, () => send.click());
      }
      await undo(page);
      await expect(notice).toContainText("Undone");
      const over = await boxOf(notice);
      for (const each of [send, pg.locator(RECORD)]) {
        const { x, y, width: wide, height: tall } = await boxOf(each);
        expect(
          over.x >= x + wide ||
            over.x + over.width <= x ||
            over.y >= y + tall ||
            over.y + over.height <= y,
        ).toBe(true);
      }
    });
});

test("kept settings go by the page's words, or by number, and move no button", async ({
  page,
  serve,
}) => {
  await openDoc(
    serve,
    page,
    "Named",
    `<lf-group id="ink-q" label="Which ink?"><lf-playground id="ink" controls="top"><form><fieldset>
<label><input type="radio" name="ink" value="red" checked> Red</label><label><input type="radio" name="ink" value="blue"> <span>Blue<small>3 × 6 in</small></span></label>
<label><input type="checkbox" name="off_wed" aria-label="Wednesday"> W</label><label><input type="checkbox" name="off_fri"> Friday <small>A half day</small></label>
</fieldset><footer><button>Use this ink</button></footer></form><p>Preview</p></lf-playground></lf-group>
<lf-group id="bare-q" label="Which paper?"><lf-playground id="bare"><form>
<label><input type="radio" name="paper" value="thin" checked> Thin</label><button>Use this paper</button></form></lf-playground></lf-group>
<lf-group id="order-q" label="Which order?"><lf-playground id="order" controls="top"><form><input type="hidden" name="order" value="1"><button type="button" onclick="const { order } = form.elements; order.value += 1; order.dispatchEvent(new Event('input', { bubbles: true }))">Move</button>
<footer><button>Use this order</button></footer></form><p>Preview</p></lf-playground></lf-group>`,
  );
  const keepIn = (playground: Locator) => btn(playground, "Keep these settings");
  const keptIn = (playground: Locator) =>
    playground.getByRole("group", { name: "Versions" });
  const ink = page.locator("#ink");
  await ink.getByRole("radio", { name: "Blue" }).click();
  for (const day of ["Wednesday", "Friday"])
    await ink.getByRole("checkbox", { name: day }).click();
  const send = btn(ink, "Use this ink");
  const stood = await boxOf(send);
  await sending(page, "the ink", () => keepIn(ink).click());
  await expect(keptIn(ink).getByRole("button")).toHaveText([
    "Blue, Wednesday: on, Friday: on",
  ]);
  expect(await boxOf(send)).toEqual(stood);
  // Only Leaf's own layout has the button.
  await expect(page.locator("#bare").getByRole("button")).toHaveCount(1);

  // What the page has no words for is kept by number.
  const order = page.locator("#order");
  for (const names of [["Version 1"], ["Version 1", "Version 2"]]) {
    await btn(order, "Move").click();
    await sending(page, "the order", () => keepIn(order).click());
    await expect(keptIn(order).getByRole("button")).toHaveText(names);
  }
});

// Where a slider's thumb is drawn, as the value it stands at, and whether one slider is
// drawn there, over its own box. `progress` holds its move.
const thumbOf = async (page: Page, id: string, progress?: number) => {
  const slider = page.locator(`#${id}`);
  await slider.evaluate((node, at) => {
    const [move] = node.getAnimations();
    move?.pause();
    if (move && at !== undefined)
      move.currentTime = at * Number(move.effect!.getTiming().duration);
  }, progress);
  await oneFrame(page);
  await oneFrame(page);
  return slider.evaluate((node) => {
    const own = node as HTMLInputElement;
    const copies = own.parentElement!.querySelectorAll<HTMLInputElement>(
      "[data-lf-playground-slides]",
    );
    const box = (each: Element) => {
      const { left, top, width, height } = each.getBoundingClientRect();
      return [left, top, width, height].map(Math.round).join(" ");
    };
    const moving = copies.length === 1 && getComputedStyle(own).opacity === "0";
    return {
      value: Number(own.value),
      drawn: Number((moving ? copies[0]! : own).value),
      moving,
      whole: moving
        ? box(copies[0]!) === box(own)
        : !copies.length && getComputedStyle(own).opacity === "1",
    };
  });
};

test(
  "a preset and Reset move each slider's thumb, while its value is there at once",
  { tag: ["@firefox", "@webkit"] },
  async ({ page, serve }) => {
    const slider = (id: string, name: string, value: number) =>
      `<div><label for="${id}">${id}</label><input id="${id}" type="range" name="${name}" min="0" max="100" value="${value}"></div>`;
    await page.emulateMedia({ reducedMotion: "no-preference" });
    await openDoc(
      serve,
      page,
      "Card",
      `<lf-group id="ask"><h1 id="h">How should the card look?</h1><lf-playground id="card" controls="top"><form>
<fieldset><button id="dense" commandfor="card" command="--set" value="gap=80&amp;pad=70&amp;pad=10">Dense</button><button id="airy" commandfor="card" command="--set" value="gap=30">Airy</button></fieldset>
${slider("gap", "gap", 20)}${slider("first", "pad", 30)}${slider("second", "pad", 90)}${slider("twice", "twice", 40)}
<input type="text" aria-label="Notes"><button type="reset">Reset</button><button>Use this</button></form><p>Preview</p></lf-playground></lf-group>
<span data-by="gap">Gap</span><span data-by="first">First</span>
<style>:root { --lf-motion-fold: 60s; } #card div input { width: 100%; max-width: 15rem; margin: 9px; } #gap { anchor-name: --gap; }
[data-by] { position: absolute; position-anchor: --gap; inset: anchor(top) auto auto anchor(right); } [data-by="first"] { position-anchor: --first; }</style>
<script>
const { gap, twice } = document.querySelector("#card form").elements;
document.querySelector("#first").style.setProperty("anchor-name", "--first");
document.querySelector("#card form").addEventListener("input", ({ target }) => {
  if (target === gap) twice.value = gap.value * 2;
});
</script>`,
    );
    // Reset puts back a field with no name too, which the guide asks to name.
    await consumeBrowserErrors(page, "which has no name");
    const thumb = (id: string, progress?: number) => thumbOf(page, id, progress);
    const button = (name: string) => btn(page, name, true);
    // The page's own words, which stand at the end of the slider they name.
    const beside = () =>
      page.locator("[data-by]").evaluateAll((words) =>
        words.every((each) => {
          const at = each.getBoundingClientRect();
          const by = document
            .getElementById(each.getAttribute("data-by")!)!
            .getBoundingClientRect();
          return Math.hypot(at.left - by.right, at.top - by.top) < 1;
        }),
      );
    expect(await beside()).toBe(true);

    await button("Dense").click();
    expect(await beside()).toBe(true);
    // The last is set by the page's script as it hears the preset.
    for (const [id, drawn, value] of [
      ["gap", 20, 80],
      ["first", 30, 70],
      ["second", 90, 10],
      ["twice", 40, 100],
    ] as const)
      expect(await thumb(id, 0), id).toEqual({
        drawn,
        value,
        moving: true,
        whole: true,
      });

    // A second preset carries on from where the thumb is drawn.
    const midway = (await thumb("gap", 0.1)).drawn;
    expect(midway).toBeGreaterThan(20);
    expect(midway).toBeLessThan(80);
    await button("Airy").click();
    const second = await thumb("gap", 0);
    expect(second).toMatchObject({ value: 30, moving: true, whole: true });
    expect(second.drawn).toBeCloseTo(midway, 0);

    // A press on the slider under way takes the thumb there at once.
    await page.locator("#gap").click();
    expect(await thumb("gap")).toEqual({
      drawn: 50,
      value: 50,
      moving: false,
      whole: true,
    });

    await button("Reset").click();
    expect(await thumb("gap", 0)).toEqual({
      drawn: 50,
      value: 20,
      moving: true,
      whole: true,
    });
    await page.emulateMedia({ reducedMotion: "reduce" });
    await expect
      .poll(() => thumb("gap"))
      .toEqual({ drawn: 20, value: 20, moving: false, whole: true });
    expect(await beside()).toBe(true);
  },
);

test("a recommended preset whose words show under its setting is as wide as its name", async ({
  page,
  serve,
}) => {
  const preset = (id: string, name: string) =>
    `<button id="${id}" commandfor="paint" command="--set" value="tone=calm">${name} <small>Quiet, for a bedroom</small></button>`;
  await openDoc(
    serve,
    page,
    "Recommended preset",
    `<lf-playground id="paint" label="Which paint?" controls="top"><form>
<fieldset>${preset("advised", '<span class="lf-recommended">Calm</span>')}${preset("twin", "Calm")}</fieldset>
<fieldset><legend>Tone</legend><label><input type="radio" name="tone" value="calm"> Calm</label><label><input type="radio" name="tone" value="loud" checked> Loud</label></fieldset>
<button>Use this paint</button></form><p>Preview</p></lf-playground>`,
  );
  const width = async (id: string) =>
    (await page.locator(`#${id}`).boundingBox())!.width;
  await expect.poll(() => width("advised")).toBeCloseTo(await width("twin"), 0);
});

test("a preset under the pointer is neither sent nor left over an undo", async ({
  page,
  serve,
}) => {
  const served = await openDoc(
    serve,
    page,
    "Preset under the pointer",
    `<lf-group id="gap-q" label="How wide a gap?"><lf-playground id="gaps" controls="top"><form>
<button id="wide" commandfor="gaps" command="--set" value="gap=7">Wide</button>
<label for="gap">Gap</label><input id="gap" type="range" name="gap" min="1" max="9" value="4">
<button>Use this gap</button></form><p>Gap of <output for="gap"></output></p>
<output name="summary">Use <output for="gap"></output>.</output>
<output name="drawn"></output></lf-playground></lf-group>
<script>
  const host = document.getElementById("gaps");
  const gap = "data-lf-playground-field-gap";
  new MutationObserver(() => {
    host.querySelector('[name="drawn"]').textContent = "Drawn at " + host.getAttribute(gap);
  }).observe(host, { attributeFilter: [gap] });
</script>`,
  );
  const preview = page.locator("#gaps > p");
  const wide = btn(page, "Wide", true);
  await page.getByRole("slider").focus();
  await wide.hover();
  await expect(preview).toHaveText("Gap of 7");
  await expect(page.locator('[name="drawn"]')).toHaveText("Drawn at 7");
  await sending(page, "the gap", () => page.keyboard.press("1"));
  expect((await lastAction(served)).detail).toMatchObject({
    values: { gap: 4 },
    says: { summary: "Use 4.", drawn: "Drawn at 4" },
  });
  await expect(preview).toHaveText("Gap of 4");

  await page.mouse.move(0, 0);
  await sending(page, "Wide", () => wide.click());
  await expect(preview).toHaveText("Gap of 7");
  await undo(page);
  await expect(preview).toHaveText("Gap of 4");
  const { x, y } = await boxOf(wide);
  await page.mouse.move(x + 4, y + 4);
  await rendered(page);
  await expect(preview).toHaveText("Gap of 4");
});

test("Undo after a preset takes the preset back, not what was typed before it", async ({
  page,
  serve,
}) => {
  await openDoc(
    serve,
    page,
    "A field that joins the form from outside it",
    `<lf-group id="gap-q" label="How wide a gap?"><lf-playground id="gaps" controls="top"><form id="gap-form">
<button id="wide" commandfor="gaps" command="--set" value="gap=7">Wide</button>
<label for="gap">Gap</label><input id="gap" type="range" name="gap" min="1" max="9" value="4">
<button>Use this gap</button></form>
<label>Shop <input id="shop" name="shop" form="gap-form"></label></lf-playground></lf-group>`,
  );
  const shop = page.locator("#shop");
  await shop.fill("Harbour Books");
  await btn(page, "Wide", true).click();
  await expect(page.locator("#gap")).toHaveValue("7");
  await page.keyboard.press("ControlOrMeta+z");
  await expect(page.locator("#gap")).toHaveValue("4");
  await expect(shop).toHaveValue("Harbour Books");
});

test("a preset scrolled under a still pointer leaves the preview alone until the pointer moves @firefox", async ({
  page,
  serve,
}) => {
  await openDoc(
    serve,
    page,
    "Preset scrolled under the pointer",
    `<h1>A card</h1><p style="block-size: 400px">Above</p>
<lf-playground id="card" label="Which gap?"><form>
<button id="wide" commandfor="card" command="--set" value="gap=7"
  style="display: block; inline-size: 300px; block-size: 120px">Wide</button>
<label for="gap">Gap</label><input id="gap" type="range" name="gap" min="1" max="9" value="4">
<button>Use this gap</button></form><p>Gap of <output for="gap"></output></p></lf-playground>
<p style="block-size: 1500px">Below</p>`,
  );
  const preview = page.locator("#card > p");
  const wide = btn(page, "Wide", true);
  const box = await boxOf(wide);
  const [x, y] = [box.x + 40, box.y - 140];
  await page.mouse.move(x, y);
  await page.mouse.wheel(0, 200);
  await expect.poll(() => wide.evaluate((node) => node.matches(":hover"))).toBe(true);
  await rendered(page);
  await expect(preview).toHaveText("Gap of 4");
  await page.mouse.move(x + 3, y);
  await expect(preview).toHaveText("Gap of 7");
  await page.mouse.wheel(0, 200);
  await expect(preview).toHaveText("Gap of 4");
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
  const served = await openExample(serve, page, "course-page");
  const playground = page.locator("#look");
  const choose = playground.locator(SUBMIT);
  const prospectus = page.locator("#look-prospectus");
  await prospectus.click();
  // The scene form's window stays out of what the choice sends.
  const values = await fieldValues(playground.locator("form").first());
  await served.postEvent({
    kind: "action",
    revision: 1,
    widget: "look",
    verb: "tune",
    detail: { values: { ...values, retired: "kept" } },
    // A tune answers nothing until the choice that follows it.
  });
  await told(page);

  await choose.click();
  await expect(choose).toHaveAttribute("aria-pressed", "true");
  await roundTrip(page);
  await expect(choose).toHaveAttribute("aria-pressed", "true");
  expect((await lastAction(served)).detail.values).toEqual(values);
});

test("a themed button laid out as a grid keeps its words at the start", async ({
  page,
  serve,
}) => {
  await openDoc(
    serve,
    page,
    "Grid buttons",
    `<style>
  .preset-btn {
    display: grid;
    align-content: start;
    inline-size: 220px;
    padding: 8px 10px;
    border: 1px solid var(--lf-border);
    text-align: start;
  }
</style>
<lf-playground id="pg" label="Choose">
  <form>
    <button type="button" id="preset-a" class="preset-btn" commandfor="pg" command="--set" value="mode=b">
      <strong>Short</strong><small>detail</small>
    </button>
    <label><input type="radio" name="mode" value="b" /> B</label>
    <button type="submit">Pick</button>
  </form>
</lf-playground>`,
  );
  const insetLeft = await page.locator("#preset-a").evaluate((el) => {
    const s = getComputedStyle(el);
    const title = el.querySelector("strong")!;
    return (
      title.getBoundingClientRect().left -
      el.getBoundingClientRect().left -
      parseFloat(s.borderLeftWidth) -
      parseFloat(s.paddingLeft)
    );
  });
  expect(Math.abs(insetLeft)).toBeLessThan(2);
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
    const sides = await markEdges(page, id, parseRgb(await tokenColor(page, token)));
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
    // The page's script writes the seats in words.
    says: { plan: "Choose Team", seats: "4 seats" },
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
  await expect(playground.locator(RECORD)).toContainText(UNSENT);
  expect(await boxOf(solo)).toEqual(where);
  await expect(playground).not.toHaveAttribute(CHOSEN, /.*/);
  await sending(page, "the newer words", () => team.click());
  await expect(playground.locator(RECORD)).not.toContainText(UNSENT);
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

test("a number out of range is held back by the browser", async ({ page, serve }) => {
  const served = await openServed(
    serve,
    page,
    TICKET_PAGE.replace("<button>", '<button name="act" value="send">'),
  );
  const pounds = page.getByLabel("Pounds", { exact: true });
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
    // What was sent takes its room from the settings over the buttons.
    for (const [at, box] of (await inReach("after")).entries())
      for (const side of ["x", "y", "width", "height"] as const)
        expectNear(box[side], before[at]![side], 1);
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
        [1440, 700],
      ] as const) {
        await resized(page, width, height);
        for (const id of ids) {
          await page.locator(`#${id} > div`).evaluate((node) => node.scrollIntoView());
          await scrollSettled(page);
          (found[id] ??= []).push(
            await page.locator(`#${id} footer > button`).evaluateAll((buttons) =>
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
    // A key ends the hold on what was just pressed, which would undo a script's scroll.
    await page.keyboard.press("Shift");
    expect(await boxes(), "once sent").toEqual(before);
    for (const id of ids) {
      await page.locator(`#${id}`).getByLabel("Setting 0", { exact: true }).focus();
      await scrollSettled(page);
      await page.keyboard.press("ArrowRight");
      await expect(send(id)).toHaveAttribute("aria-pressed", "false");
    }
    await page.keyboard.press("Shift");
    expect(await boxes(), "once changed").toEqual(before);
  },
);

test("an answer reads in the words the page plainly gives each field, or else by its name", async ({
  page,
  serve,
}) => {
  const mark = (name: string) =>
    `<label><input type="radio" name="${name}" value="p"> Pass</label>
<label><input type="radio" name="${name}" value="f" checked>
  <span><i aria-hidden="true">A bad answer</i> <b>Fail</b> <small>Doesn't hold up</small></span></label>`;
  const range = (attributes: string) =>
    `<input type="range" min="0" max="9" value="4" ${attributes}>`;
  // Each part of the form, and what it is recorded as.
  const parts: readonly (readonly [string, string])[] = [
    [
      `<fieldset><legend>Is it true?</legend>${mark("true")}</fieldset>`,
      "Is it true? Fail",
    ],
    [`<fieldset aria-label="Brief">${mark("brief")}</fieldset>`, "Brief: Fail"],
    [
      `<fieldset><legend>Is it kind?</legend>${mark("kind")}<label>Why? <input name="why" value="because"></label></fieldset>`,
      "Is it kind? Fail · Why? because",
    ],
    [
      `<fieldset><legend>Two in one</legend>${mark("one")}${mark("other")}</fieldset>`,
      "one: Fail · other: Fail",
    ],
    [
      `<fieldset><legend>Faults</legend><label><input type="checkbox" name="faults" value="l" checked> Too long</label>
<label><input type="checkbox" name="faults" value="v" checked> Vague</label></fieldset>`,
      "Faults: Too long, Vague",
    ],
    [
      `<label><span>Severity</span> <select name="severity"><option value="1">Minor</option></select></label>`,
      "Severity: Minor",
    ],
    [
      `<label>Priority <select name="priority"><option value="" disabled selected>Choose…</option><option>High</option></select></label>`,
      "",
    ],
    [`<label><input type="checkbox" name="again"> Ask again</label>`, "Ask again: off"],
    [
      `<label><input type="checkbox" name="agreed" value="yes" checked> I agree</label>`,
      "I agree: on",
    ],
    [`<label>Size <output></output> ${range('name="size"')}</label>`, "size: 4"],
    [
      `<label for="weight">Weight <output for="weight"></output> ${range('id="weight" name="weight"')}</label>`,
      "Weight: 4",
    ],
    [
      `<label>City <input name="city" list="cities" value="Rome"><datalist id="cities"><option>Paris</option><option>Oslo</option></datalist></label>`,
      "City: Rome",
    ],
    [
      `<label>From <input name="from" value="May"> to <input name="to" value="June"></label>`,
      "from: May · to: June",
    ],
    [
      `<label for="note">Note</label><textarea id="note" name="note">Slow</textarea>`,
      "Note: Slow",
    ],
    [`<textarea aria-label="Empty" name="empty"></textarea>`, ""],
  ];
  const served = await openDoc(
    serve,
    page,
    "Marks",
    `<lf-playground id="marks" label="How good is it?"><form>
${parts.map(([html]) => `<div>${html}</div>`).join("\n")}<button>Send</button></form></lf-playground>
<lf-playground id="one" label="Is it ready?"><form>${mark("ready")}<button>Send it</button></form></lf-playground>
<lf-playground id="laid" label="Shall we?" controls="top"><form>
<fieldset><label><input type="checkbox" name="agreed" value="yes" checked> I agree</label></fieldset>
<footer><button>Send that</button></footer></form></lf-playground>`,
  );
  const sent = async (id: string) => {
    await sending(page, id, () => page.locator(`#${id} ${SUBMIT}`).click());
    return (await lastAction(served)).summary?.split(" · ");
  };
  expect(await sent("marks")).toEqual(
    parts.flatMap(([, says]) => (says ? says.split(" · ") : [])),
  );
  expect(await sent("one")).toEqual(["Fail"]);
  expect(await sent("laid")).toEqual(["I agree: on"]);
});

test(
  "a form held back goes to the first setting without an answer, opens the fold or tab it is in, and says so",
  { tag: ["@firefox", "@webkit"] },
  async ({ page, serve }) => {
    const group = (id: string) => `<fieldset id="${id}"><legend>${id}</legend>
  <label>Yes <input type="radio" name="${id}" value="yes" required></label>
  <label>No <input type="radio" name="${id}" value="no" required></label></fieldset>`;
    const served = await openServed(
      serve,
      page,
      leafPage(
        "Two stalls",
        `<h1>Two stalls</h1><lf-playground id="stalls" label="Which stalls?"><form>
  <details id="first"><summary>First stall</summary>${group("Prints")}</details>
  <lf-tabs id="rest"><lf-tab id="about" label="About"><p>The second stall</p></lf-tab>
  <lf-tab id="second" label="Second stall">${group("Maps")}</lf-tab></lf-tabs>
  <div style="height: 200vh"></div>
  <button>Send it</button></form></lf-playground>
<script>
  // Asks whether the form is complete as the reader goes, which is no press.
  const form = document.querySelector("form");
  form.addEventListener("input", () => (form.dataset.complete = form.checkValidity()));
</script>`,
      ),
    );
    const send = btn(page, "Send it");
    const tip = page.locator(".lf-preview");
    for (const [id, reducedMotion] of [
      ["Prints", "no-preference"],
      ["Maps", "reduce"],
    ] as const) {
      await page.emulateMedia({ reducedMotion });
      await send.click();
      await expect(tip).toHaveText("Needs an answer");
      await expect(tip).toBeInViewport({ ratio: 1 });
      await expect(page.locator(`#${id} legend`)).toBeInViewport({ ratio: 1 });
      await expect(page.locator(`#${id} input`).first()).toBeFocused();
      await scrollSettled(page);
      await page.locator(`#${id}`).getByLabel("Yes").check();
      await expect(page.locator("form")).toHaveAttribute(
        "data-complete",
        String(id === "Maps"),
      );
      await expect(tip).toHaveCount(0);
    }
    expect((await actions(served)).filter((e) => e.verb === "choose")).toEqual([]);
    await sending(page, "the form", () => send.click());
    expect((await lastAction(served)).detail.values).toEqual({
      Prints: "yes",
      Maps: "yes",
    });
  },
);

test("a page's own check holds the form back in its own words", async ({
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
  await expect(page.locator(".lf-preview")).toHaveText("Say why");
  await roundTrip(page);
  expect(await actions(served)).toEqual([]);
  await note.fill("It rains");
  await sending(page, "the form", () => send.click());
  expect((await lastAction(served)).detail.values["note"]).toBe("It rains");
});

const LONG_NAME = 'Thursday: what can "he" cook?';
const LONG_NAME_ATTR = LONG_NAME.replaceAll('"', "&quot;");
// A form whose script sets its fields itself and sends no event for them. `set` gives it
// a round of values, answering each press with the next.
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
  form.addEventListener("submit", set);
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

test("one act of the user's is one step of Undo, however soon it is pressed", async ({
  page,
  serve,
}) => {
  await page.clock.install();
  const served = await openDoc(
    serve,
    page,
    "Floor plan",
    `<h1>Floor plan</h1><lf-playground id="plan" label="Which plan?"><form>
<label>Tables <input type="range" name="tables" min="0" max="20" value="4"></label>
<label>Guests <input type="number" name="guests" value="1"></label>
<label>Note <input name="note"></label>
<input type="hidden" name="seats" value="16"><input type="hidden" name="desk" value="0">
<button id="large" commandfor="plan" command="--set" value="tables=12">Large</button>
<button type="button" id="walk">Walk it over</button>
<button type="button" id="why">Move it and say why</button><button>Use it</button></form>
<p id="desk" tabindex="0" style="inline-size: 200px; user-select: none">Desk at 0</p></lf-playground>
<script>
  const { tables, seats, note, desk: field } = document.querySelector("#plan form").elements;
  const desk = document.getElementById("desk");
  const put = (at) => {
    field.value = String(at);
    field.dispatchEvent(new Event("input", { bubbles: true }));
  };
  field.addEventListener("input", () => { desk.textContent = "Desk at " + field.value; });
  tables.addEventListener("input", () => { seats.value = String(tables.value * 4); });
  desk.addEventListener("keydown", ({ key }) => {
    if (key === "ArrowRight") put(Number(field.value) + 1);
  });
  desk.addEventListener("pointermove", (event) => {
    if (event.buttons) put(Math.round(event.offsetX));
  });
  document.getElementById("walk").addEventListener("click", () => {
    const to = Number(field.value) + 5;
    const step = () => {
      put(Number(field.value) + 1);
      if (Number(field.value) < to) requestAnimationFrame(step);
    };
    step();
  });
  document.getElementById("why").addEventListener("click", () => {
    put(Number(field.value) + 1);
    note.focus();
  });
</script>`,
  );
  const desk = page.locator("#desk");
  const plan = page.locator("#plan");
  const slider = page.getByLabel("Tables");
  const note = page.getByLabel("Note");
  // As a key held down repeats, after a pause longer than an act takes to end.
  const holdKey = async (control: Locator, key: string) => {
    await control.focus();
    await page.keyboard.down(key);
    await page.clock.runFor(500);
    for (let i = 0; i < 3; i += 1) await page.keyboard.down(key);
    await page.keyboard.up(key);
  };
  // With a rest longer than the pause that records typed words.
  const drag = async (on: Locator) => {
    const { x, y, height } = await boxOf(on);
    await page.mouse.move(x + 20, y + height / 2);
    await page.mouse.down();
    await page.mouse.move(x + 60, y + height / 2);
    await page.clock.runFor(1_200);
    await page.mouse.move(x + 90, y + height / 2);
    await page.mouse.up();
  };
  const acts: Readonly<Record<string, () => Promise<unknown>>> = {
    "a key": () => desk.press("ArrowRight"),
    "a held key": () => holdKey(desk, "ArrowRight"),
    "a held key on a slider": () => holdKey(slider, "ArrowRight"),
    "a held key on a number": () => holdKey(page.getByLabel("Guests"), "ArrowUp"),
    "a drag that rests": () => drag(desk),
    words: () => note.pressSequentially("By the door"),
    "a slider's drag, as the words lose focus": () => drag(slider),
    "a key whose button goes to a field": async () => {
      const at = Number((await fieldValues(plan)).desk) + 1;
      await page.locator("#why").press("Enter");
      await expect(note).toBeFocused();
      await expect
        .poll(async () => (await lastAction(served)).detail.values.desk)
        .toBe(String(at));
    },
    "a press a script animates": async () => {
      const to = Number((await fieldValues(plan)).desk) + 5;
      await btn(page, "Walk it over").click();
      await expect(desk).toHaveText(`Desk at ${to}`);
    },
    "a preset a script answers": () => btn(page, "Large").click(),
  };
  const stood = [await fieldValues(plan)];
  for (const [name, act] of Object.entries(acts))
    await test.step(name, async () => {
      await act();
      stood.push(await fieldValues(plan));
      expect(stood.at(-1)).not.toEqual(stood.at(-2));
    });
  // The last is taken back at once, and each press after it takes back one act.
  for (const before of stood.slice(0, -1).reverse()) {
    await page.keyboard.press("ControlOrMeta+z");
    await expect.poll(() => fieldValues(plan)).toEqual(before);
  }
});

test(
  "a double-click on a choice's word selects it and leaves the answer as it was",
  { tag: ["@firefox", "@webkit"] },
  async ({ page, serve }) => {
    await openDoc(
      serve,
      page,
      "Frost",
      `<h1>Frost</h1><lf-playground id="frost" label="Which cover?"><form>
<fieldset><legend>Cover</legend>
<label id="fleece"><input type="radio" name="cover" value="fleece" checked> Fleece overnight</label>
<label id="glass"><input type="radio" name="cover" value="glass"> Glass cloches</label>
<label id="straw"><input type="radio" name="cover" value="straw"> Straw
  <small>Free from the farm</small></label></fieldset>
<label id="water"><input type="checkbox" name="water"> Water first</label>
<input type="radio" name="when" value="dusk" id="at-dusk"><label id="dusk" for="at-dusk">Before dusk</label>
<input type="hidden" name="cost" value="4"><button>Use it</button></form></lf-playground>
<script>
  const form = document.querySelector("#frost form");
  form.addEventListener("input", () => {
    form.elements.cost.value = form.elements.cover.value === "glass" ? "9" : "4";
  });
</script>`,
    );
    const held = () => fieldValues(page.locator("#frost"));
    const onWord = async (id: string, word: string, clickCount: number) => {
      const { x, y } = await wordPoint(page.locator(`#${id}`), word);
      await page.mouse.click(x, y, { clickCount });
    };
    const start = await held();
    for (const [id, word] of [
      ["glass", "Glass"],
      ["fleece", "Fleece"],
      ["water", "Water"],
      ["dusk", "Before"],
    ] as const)
      for (const clicks of [2, 3])
        await test.step(`${id}, ${clicks} clicks`, async () => {
          await onWord(id, word, clicks);
          // WebKit selects nothing on a third click in a label.
          if (clicks === 2)
            expect(await page.evaluate(() => getSelection()!.toString())).toContain(
              word,
            );
          await expect.poll(held).toEqual(start);
          await roundTrip(page);
          expect(await held()).toEqual(start);
        });
    await test.step("one click, and a quick one on another choice, pick", async () => {
      await onWord("glass", "Glass", 1);
      await expect(page.getByLabel("Glass cloches")).toBeChecked();
      await onWord("water", "Water", 1);
      await expect(page.getByLabel("Water first")).toBeChecked();
      await expect(page.getByLabel("Glass cloches")).toBeChecked();
    });
    await test.step("two clicks that select no word pick", async () => {
      const straw = page.locator("#straw");
      const word = await wordBox(straw, "Straw");
      await page.mouse.dblclick(word.x + word.width - 1, word.y + word.height / 2);
      // At a name's end Chromium selects the space after it, and the others the name.
      const selected = await page.evaluate(() => getSelection()!.toString().trim());
      await roundTrip(page);
      await expect(straw.getByRole("radio")).toBeChecked({ checked: !selected });
    });
  },
);

test("the agent gets what the form holds at the press (when=submit)", async ({
  page,
  serve,
}) => {
  const served = await openServed(serve, page, SILENT_PAGE);
  const playground = page.locator("#stall");
  const book = btn(playground, "Book it", true);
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
      await sending(page, "the answer", async () => {
        if (send === "Questions") {
          await (await openQuestions(page)).locator(".lf-fp-work-line").press("Enter");
          await page.keyboard.press("1");
        } else {
          await btn(page, "Book it").click();
        }
      });
      const detail = (await lastAction(served)).detail;
      const sent = {
        ...baseSent,
        tables: null,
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
${sentence}</form></lf-playground>`,
      )
      .join("")}`,
  );
  const readBoxes = () =>
    page.evaluate(() =>
      [...document.querySelectorAll<HTMLButtonElement>('[id$="-save"]')].map((at) => {
        const b = at.getBoundingClientRect();
        // The record of one form moves the forms after it, and no button in its own.
        const { y } = at.form!.getBoundingClientRect();
        return [b.x, b.y - y, b.height, b.width].map(Math.round);
      }),
    );
  const before = await readBoxes();
  const save = page.locator("#plain-save");
  const size = page.locator("#plain").getByLabel("Size", { exact: true });
  const wears = async (button: Locator, pressed: boolean) => {
    await expect(button).toHaveAttribute("aria-pressed", String(pressed));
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
  await expect(page.locator(RECORD)).toContainText(UNSENT);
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

  // The sent version says so once the user sends them, and as they point at it, whether the
  // agent has them.
  const send = btn(pg, "Use these settings");
  const record = pg.locator(RECORD);
  await expect(record).toHaveCount(0);
  await sending(page, "the settings", () => send.click());
  await expect(record).toContainText(/^Sent Corner radius: 13/);
  await served.pickUp([(await lastAction(served)).id]);
  await told(page);
  await record.hover();
  await expect(page.locator(PREVIEW)).toContainText(/^Delivered to /);

  await sending(page, "a setting changed since", () => radius.press("ArrowRight"));
  await expect(record).toContainText(/^Sent .*Not sent yet Corner radius/);
});

test("the sent version says what was sent and what has changed since, and comes back by a press", async ({
  page,
  serve,
}) => {
  const served = await openDoc(
    serve,
    page,
    "Shed",
    `<lf-playground id="shed" label="Which shed?"><form>
<fieldset><legend>Roof:</legend>
  <label><input type="radio" name="roof" value="r1" checked> Felt <small>Lasts ten years</small></label>
  <label><input type="radio" name="roof" value="r2"> Cedar</label></fieldset>
<fieldset><legend>Extras</legend>
  <label><input type="checkbox" name="lock" checked> Lock</label>
  <label><input type="checkbox" name="shelf"> Shelf</label></fieldset>
<label for="w">Width, <output for="w"></output> cm</label>
<input id="w" type="range" name="wide" min="100" max="300" step="10" value="200">
<label for="cost">Budget <output for="cost"></output><input id="cost" type="number" name="cost" value="90"></label>
<label>Note <input name="note"></label>
<input type="hidden" name="ref" value="a7">
<button>Build it</button><button type="reset">Start again</button></form>
<p>A shed</p></lf-playground>
<script type="module">
  const cost = document.querySelector("#cost");
  const say = () => (document.querySelector("output[for=cost]").textContent = "£" + cost.value + ".00");
  cost.addEventListener("input", say);
  say();
</script>`,
  );
  const shed = page.locator("#shed");
  const record = shed.locator(RECORD);
  const build = btn(shed, "Build it");
  const has = record.locator("span").first();
  const unsent = record.locator("span + span");

  // Nothing is said before the first send.
  await page.getByRole("radio", { name: "Cedar" }).check();
  await expect(record).toHaveCount(0);

  // What the user changed comes first, in the page's words; one left empty isn't said.
  await sending(page, "the shed", () => build.click());
  await expect(has).toHaveText("Sent Cedar");
  await expect(record).toHaveAccessibleName(
    /Roof: Cedar · Extras: Lock · Width, 200 cm · Budget: £90\.00/,
  );
  await expect(unsent).toHaveCount(0);

  await page.getByRole("radio", { name: "Felt" }).check();
  await page.getByRole("checkbox", { name: "Lock" }).uncheck();
  await expect(has).toContainText("Cedar");
  await expect(unsent).toHaveText("Not sent yet Felt, Lock: off");

  // The next send replaces it, and what the user has just changed comes first.
  await sending(page, "the other shed", () => build.click());
  const said = "Roof: Felt · Extras: none · Width, 200 cm · Budget: £90.00";
  await expect(record).toHaveAccessibleName(new RegExp(`to Claude ${said}$`));
  await expect(unsent).toHaveCount(0);
  expect((await lastAction(served)) as unknown).toMatchObject({
    summary: said,
    detail: { says: { cost: "£90.00" } },
  });

  // It stands as it was after a reload.
  await reloadReady(page);
  await expect(record).toHaveAccessibleName(new RegExp(`to Claude ${said}$`));

  // It says whole what its lines cut short, and to whom, as the pointer rests on it, and
  // brings what was sent back.
  await page.getByRole("radio", { name: "Cedar" }).check();
  await page
    .getByLabel("Note", { exact: true })
    .fill("By the far hedge, past the pond. ".repeat(9));
  await sending(page, "the note", () => build.click());
  await page.getByLabel("Note", { exact: true }).fill("");
  await page.getByRole("radio", { name: "Felt" }).check();
  await expect(unsent).toContainText("Felt");
  await record.hover();
  await expect(page.locator(PREVIEW)).toContainText(
    /to Claude.*(By the far hedge, past the pond. ){9}/,
  );
  await record.click();
  await expect(page.getByRole("radio", { name: "Cedar" })).toBeChecked();
  await expect(page.getByLabel("Note", { exact: true })).toHaveValue(/past the pond/);
  await expect(unsent).toHaveCount(0);
  await expect(build).toHaveAttribute("aria-pressed", "true");
});

test("settings that reach the server late leave the words typed on another device, after a reload", async ({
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
    await phone.getByLabel(name, { exact: true }).check();
    await expect
      .poll(async () => (await readTraffic(phone)).sends, {
        message: `${name} was never sent`,
      })
      .toBeGreaterThan(0);
  }
  await sending(page, "the note", () => note.fill("Side door"));
  await reloadReady(phone);
  await expect(phone.getByLabel("Wide", { exact: true })).toBeChecked({
    checked: true,
  });
  await phone.unroute("**/api/event", refuse);

  const all = { lit: true, wide: true, note: "Side door" };
  await expect.poll(() => lastValues(served)).toEqual([all]);
  for (const device of [page, phone]) {
    await expect(device.getByLabel("Note")).toHaveValue("Side door");
    await expect(device.getByLabel("Lit")).toBeChecked();
    await expect(device.getByLabel("Wide", { exact: true })).toBeChecked({
      checked: true,
    });
  }
});

const ORDERS = leafPage(
  "Orders",
  `<h1>Orders</h1><lf-playground id="orders" label="Packing" settled><form>${["Arch", "Jars"].map((name) => `<label>${name} <select name="${name.toLowerCase()}"><option>To pack</option><option>Ready</option></select></label>`).join("")}</form></lf-playground>`,
);
const order = (page: Page, name: string) =>
  page.locator(`select[name="${name.toLowerCase()}"]`);
const keptActs = (page: Page) =>
  page.evaluate(() =>
    Object.keys(localStorage)
      .filter((key) => key.includes("lf-unsent-act:"))
      .join(),
  );
async function markOffline(page: Page, name: string, state: string) {
  const before = await keptActs(page);
  await order(page, name).selectOption(state);
  await page.getByRole("heading", { name: "Orders" }).click();
  await expect.poll(() => keptActs(page)).not.toBe(before);
}
async function undoMark(page: Page, name: string, state: string) {
  await page.keyboard.press("ControlOrMeta+z");
  await expect(order(page, name)).toHaveValue(state);
}

test("marks made without a signal last as the tab closes (undoes=true)", async ({
  page,
  serve,
}) => {
  const served = await openLive(serve, page, ORDERS);
  await sending(page, "the jars", () => order(page, "Jars").selectOption("Ready"));
  await roundTrip(page);
  await page.route("**/api/**", refuse);
  await markOffline(page, "Arch", "Ready");
  await markOffline(page, "Jars", "To pack");
  await undoMark(page, "Jars", "Ready");
  await expect(order(page, "Arch")).toHaveValue("Ready");
  const again = await page.context().newPage();
  await page.close();
  await openPage(again, served.url);
  const marked = { arch: "Ready", jars: "Ready" };
  await expect.poll(() => lastValues(served)).toEqual([marked]);
  for (const name of ["Arch", "Jars"])
    await expect(order(again, name)).toHaveValue("Ready");
});

const setTo = (label: string, value: string | boolean) => async (page: Page) => {
  const field = page.getByLabel(label, { exact: true });
  if (typeof value === "boolean") return field.setChecked(value);
  await field.fill(value);
  await field.blur();
};

test(
  "what is set with no signal stands over another device's change to the same field (words typed in it)",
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
    const before = await keptActs(phone);
    await setTo("Note", "Bo")(phone);
    await expect.poll(() => keptActs(phone)).not.toBe(before);
    await sending(page, "the other device's change", () => setTo("Note", "Al")(page));
    const theirs = await lastValues(served);
    await phone.context().setOffline(false);

    await expect.poll(() => lastValues(served)).toEqual([{ note: "Bo" }]);
    const shows = async (values: Record<string, unknown>) => {
      const all = { lit: false, wide: false, note: "", ...values };
      for (const device of [page, phone])
        await expect.poll(() => fieldValues(device.locator("#shed"))).toEqual(all);
    };
    await shows({ note: "Bo" });
    // The words set here give way to the other device's later ones, and come back.
    drainBrowserErrors(page, { code: "words-left-screen", words: "Al" });
    await undo(phone);
    await shows(theirs[0]!);
    takeBrowserErrors(phone);
  },
);

test(
  "what is taken back before the server answers stays so (the other device set the same field, the later of two taken back, the tab reloads)",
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
    const want = { note: "Al" };
    await holdRoutes(phone, "**/api/event", async () => {
      for (const act of [setTo("Note", "Al"), setTo("Wide", true)]) {
        const before = await keptActs(phone);
        await act(phone);
        await expect.poll(() => keptActs(phone)).not.toBe(before);
      }
      await sending(page, "the other device's change", () => setTo("Note", "Bo")(page));
      await told(phone);
      await phone.keyboard.press("ControlOrMeta+z");
      await expect(phone.getByLabel("Wide", { exact: true })).not.toBeChecked();
      await expect(phone.getByLabel("Note")).toHaveValue("Al");
      await phone.reload({ waitUntil: "commit" });
    });
    await waitUntilReady(phone);
    await roundTrip(phone);
    await expect.poll(() => lastValues(served)).toEqual([want]);
    // Anything the form still held as the user's would be recorded once they pause.
    await setTo("Wide", true)(phone);
    await expect.poll(() => lastValues(served)).toEqual([{ ...want, wide: true }]);
    for (const device of [phone, page]) takeBrowserErrors(device);
  },
);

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
    const send = btn(page, "Use these settings");
    const reset = btn(page, "Reset");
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
      for (const part of [send, reset]) {
        expect(await isInWindow(part)).toBe(true);
        expect(await isUncovered(part)).toBe(true);
      }
      expect(
        await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth),
      ).toBe(true);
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
  const words = page.locator(
    "#design .lf-playground-words > [data-lf-playground-shown]",
  );
  await expect(words).toHaveText("One question at a time");
  await option.hover();
  await dwelt(page);
  await expect(words).toHaveText("A list beside the question");
  await option.click();
  await expect(split).toBeChecked();
  await expect(tip).toHaveCount(0);
  for (let step = 0; step < 2; step += 1) await page.keyboard.press("Tab");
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

test(
  "Tab brings each setting of the scene out from under the choices",
  { tag: ["@firefox", "@webkit"] },
  async ({ page, serve }) => {
    const scene = rep(
      7,
      (n) => `<label>Scene ${n} <input name="s${n}" value="${n}"></label>`,
    );
    await openDoc(
      serve,
      page,
      "Scene",
      `<h1>Scene</h1><lf-playground id="p" label="Which?" controls="top"><form>
<label>Size <input name="size"></label><button>Use this</button></form>
<form>${scene}</form><p>Preview</p></lf-playground>${rep(20, () => "<p>After</p>")}`,
    );
    // The bar stands over the scene, and on a phone under it, where Tab heads.
    for (const [width, height, key, order] of [
      [700, 500, "Shift+Tab", [6, 5, 4, 3, 2, 1, 0]],
      [390, 520, "Tab", [0, 1, 2, 3, 4, 5, 6]],
    ] as const)
      await test.step(`${width}x${height}`, async () => {
        await resized(page, width, height);
        await page.getByLabel(`Scene ${order[0]}`, { exact: true }).focus();
        for (const n of order.slice(1)) {
          await page.keyboard.press(key);
          await scrollSettled(page);
          const field = page.getByLabel(`Scene ${n}`, { exact: true });
          await expect(field).toBeFocused();
          expect(await isUncovered(field), `Scene ${n}`).toBe(true);
        }
      });
  },
);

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

test("the words the agent gets are sent whole, and stand in the record of what was sent", async ({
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
  const words = page.locator("#radius output[name=summary]");
  const send = page.getByRole("button", { name: "Use it" });
  await page.getByLabel("Radius", { exact: true }).fill("9");
  await expect(words).toHaveText("Round it by 9 px.");
  await expect(words).toBeHidden();
  await send.click();
  await expect
    .poll(async () =>
      (await served.readEvents()).findLast(({ verb }) => verb === "choose"),
    )
    .toMatchObject({ detail: { says: { summary: "Round it by 9 px." } } });
  await expect(page.locator(`#radius ${RECORD}`)).toHaveAccessibleName(
    "Sent to Claude Round it by 9 px. · Radius: 9",
  );
});

const GAP = `<label>Gap <input type="range" name="gap" value="4" max="9"></label>`;
const TONE = `<fieldset><legend>Tone</legend><label><input type="radio" name="tone" value="loud"> Loud</label></fieldset>`;
const PACE = `<fieldset><label><input type="radio" name="pace" value="slow"> Slow</label></fieldset>`;
const GRID = `<label><input type="checkbox" name="grid"> Show the grid</label>`;
const PLAY = `<button type="button">Play</button>`;
const PRESET = `<button type="button" command="--set" value="tone=loud">Loud</button>`;
const section = (settings: string, heading = "") =>
  `<fieldset>${heading && `<legend>${heading}</legend>`}${settings}</fieldset>`;
// Every kind of part a form can open or end its settings with, as the buttons stand beside
// the first row of a form with sections, and the last row of one with none.
const BARS = {
  sliders: section(GAP),
  questions: section(TONE),
  boxes: section(GRID),
  "a question with no name and a slider": section(PACE + GAP),
  "two sections": section(TONE) + section(GAP),
  "a section with a heading": section(TONE + GAP, "Type"),
  "a section with a long heading": section(TONE, "Type and the space round it"),
  "boxes with a heading": section(GRID, "Parts"),
  "buttons with a heading": section(PLAY, "Events"),
  "two sections with headings": section(TONE, "Type") + section(GAP, "Space"),
  "presets and a section": section(PRESET) + section(TONE),
  "presets with a heading": section(PRESET, "Starts") + section(TONE, "Type"),
  "presets and a question": section(PRESET) + TONE,
  "a slider, then a section": GAP + section(TONE),
  "a question, then a section": TONE + section(GAP),
  "a button, then a section": PLAY + section(GAP),
  "boxes, then a question": section(GRID) + TONE,
  "a hidden field, then a section": `<input type="hidden" name="at" value="1">${section(GAP)}`,
  "one question": TONE,
  "one question with no name": PACE,
  "one box": GRID,
  "a question and a button": TONE + PLAY,
  "a question and a box": TONE + GRID,
};
test(
  "a bar's buttons stand level with a row of its settings, in no row of their own",
  { tag: ["@firefox", "@webkit"] },
  async ({ page, serve }) => {
    const bar = (at: number, form: string) =>
      `<lf-playground id="bar-${at}" label="Which?" controls="top"><form>${form.replaceAll('command="--set"', `id="preset-${at}" commandfor="bar-${at}" command="--set"`)}</form><p>The preview.</p></lf-playground>`;
    await openDoc(
      serve,
      page,
      "Bars",
      `<h1>Bars</h1>${Object.values(BARS)
        .map((markup, at) =>
          bar(
            at,
            `${markup}\n<footer><button name="act" value="use">Use it</button><button name="act" value="change">Change it</button></footer>`,
          ),
        )
        .join(
          "",
        )}<lf-playground id="buttons" label="Which?" controls="top"><form><footer>
<button name="act" value="approve">Approve the plan</button><button name="act" value="change">Request changes</button><button name="act" value="hold">Hold for later</button>
</footer></form><p>The preview.</p></lf-playground>`,
    );
    const middle = async (each: Locator) => {
      const { y, height } = await boxOf(each);
      return y + height / 2;
    };
    for (const [at, settings] of Object.keys(BARS).entries())
      await test.step(settings, async () => {
        const form = page.locator(`#bar-${at} form`);
        const controls = form.locator(
          ":is(input[type=range], input[type=checkbox], label:has([type=radio]), button:not(footer *, .lf-playground-info))",
        );
        const rows = await Promise.all((await controls.all()).map(middle));
        const send = await middle(form.getByRole("button", { name: "Use it" }));
        expect(
          Math.min(...rows.map((row) => Math.abs(row - send))),
        ).toBeLessThanOrEqual(1);
      });
    await test.step("buttons alone share one row", async () => {
      const boxes = await Promise.all(
        (await page.locator("#buttons footer > button").all()).map(boxOf),
      );
      expect(new Set(boxes.map((each) => each.y)).size).toBe(1);
    });
  },
);

// Each kind of setting, by itself in a row with one whose options have words under them.
const radios = (name: string, legend: string, one = "", two = "") =>
  `<fieldset id="${name}">${legend}<label><input type="radio" name="${name}" value="1" checked> One${one}</label><label><input type="radio" name="${name}" value="2"> Two${two}</label></fieldset>`;
const boxes = (name: string, legend: string) =>
  `<fieldset id="${name}">${legend}<label><input type="checkbox" name="${name} head"> Head</label><label><input type="checkbox" name="${name} foot"> Foot</label></fieldset>`;
const SWATCH = `<i style="display: block; inline-size: 40px; block-size: 40px"></i>`;
const SETTINGS: Record<string, string> = {
  plain: radios("plain", "<legend>Plain</legend>"),
  worded: radios(
    "worded",
    "<legend>Worded</legend>",
    "<small>One line</small>",
    "<small>One line too</small>",
  ),
  drawn: radios("drawn", "<legend>Drawn</legend>", SWATCH, SWATCH),
  unnamed: radios("unnamed", ""),
  select: `<label id="select">Size <select name="select"><option>Small</option></select></label>`,
  text: `<label id="text">Title <input name="text"></label>`,
  area: `<label id="area">Notes <textarea name="area" rows="4"></textarea></label>`,
  slider: `<label id="slider">Gap, <output for="gap">4</output> px <input type="range" name="gap" id="gap" value="4" max="9"></label>`,
  color: `<label id="color">Ink <input type="color" name="color"></label>`,
  box: `<label id="box"><input type="checkbox" name="box"> Show the grid</label>`,
  boxes: boxes("boxes", "<legend>Parts</legend>"),
  "unnamed boxes": boxes("unnamed boxes", ""),
  button: `<button id="button" type="button">Play</button>`,
  reset: `<button id="reset" type="reset">Start again</button>`,
  buttons: `<fieldset id="buttons"><legend>Events</legend><button type="button">Play</button><button type="button">Stop</button></fieldset>`,
};
// The two with a control of more than one line.
const TALL = ["drawn", "area"];
test(
  "in a bar, settings of every kind keep their names on one line and their controls on the next",
  { tag: ["@firefox", "@webkit"] },
  async ({ page, serve }) => {
    const beside = (kind: string) =>
      radios(
        `${kind} beside`,
        "<legend>Beside</legend>",
        "<small>Short</small>",
        `<small>${"Words that run on under the options ".repeat(3)}</small>`,
      );
    await openDoc(
      serve,
      page,
      "Settings",
      `<h1>Settings</h1><lf-playground id="bar" settled controls="top" data-width="available"><form>${Object.entries(
        SETTINGS,
      )
        .map(([kind, markup]) => `<fieldset>${markup}${beside(kind)}</fieldset>`)
        .join("")}</form><p>The preview.</p></lf-playground>`,
    );
    /** Where a setting's name, its control, and the words under its options stand. The
     *  control of a radio group is the track its options stand on. */
    const read = (kind: string) =>
      page.locator(`[id="${kind}"]`).evaluate((el) => {
        const middle = ({ top, bottom }: DOMRect) => (top + bottom) / 2;
        const whole = el.getBoundingClientRect();
        const box = el.querySelector("[type=checkbox]")?.getBoundingClientRect();
        const legend = el.querySelector("legend")?.getBoundingClientRect();
        const field = el.querySelector(
          ":scope > :is(select, textarea, input:not([type=checkbox]))",
        );
        const text = document.createRange();
        if (field) text.selectNode(el.firstChild!);
        const name = legend ?? (field ? text.getBoundingClientRect() : undefined);
        const option = el
          .querySelector(":scope > :is(label, button)")
          ?.getBoundingClientRect();
        const words = el.querySelector(".lf-playground-words")?.getBoundingClientRect();
        const control = field?.getBoundingClientRect() ?? option ?? whole;
        const { height, bottom } = getComputedStyle(el, "::before");
        const end = whole.bottom - parseFloat(bottom);
        const track = el.querySelector(":scope > label > [type=radio]") && {
          top: end - parseFloat(height),
          left: option!.left - 3,
          above: option!.top - (end - parseFloat(height)),
          below: end - option!.bottom,
        };
        return {
          name: name && { middle: middle(name), left: name.left },
          top: track?.top ?? control.top,
          left: track?.left ?? (box ?? control).left,
          right: control.right,
          middle: middle(control),
          words: words && { top: words.top, left: words.left },
          track,
        };
      });
    for (const kind of Object.keys(SETTINGS))
      await test.step(kind, async () => {
        const [it, other] = await Promise.all([read(kind), read(`${kind} beside`)]);
        expect(it.right, "they stand side by side").toBeLessThan(other.left);
        const level = TALL.includes(kind) ? "top" : "middle";
        expectNear(it[level], other[level], 1);
        if (it.name) expectNear(it.name.middle, other.name!.middle, 1);
        if (it.words) expectNear(it.words.top, other.words!.top, 1);
        for (const { left, name, words, track } of [it, other]) {
          if (name) expectNear(name.left, left, 1);
          if (words) expectNear(words.left, left, 1);
          if (track) expectNear(track.above, 3, 0.5);
          if (track) expectNear(track.below, 3, 0.5);
        }
      });
  },
);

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

test("an option or a preset is drawn over what the page starts on, so picking another moves none", async ({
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
  const boxes = () =>
    page
      .locator("#type :is(label, button)")
      .evaluateAll((all) => all.map((each) => each.getBoundingClientRect().toJSON()));
  expect(await drawn()).toEqual(start);
  const stood = await boxes();
  await page.locator("#loud").hover();
  await expect.poll(drawn).toEqual({ ...start, proposed: "red 700" });
  expect(await boxes()).toEqual(stood);
  await page.getByRole("radio", { name: "Bold" }).click();
  await expect.poll(drawn).toEqual({ ...start, proposed: "black 700" });
  expect(await boxes()).toEqual(stood);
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

/** A setting whose options carry words, one of them recommended, and the script and markup
 *  that draw it. */
const lookPage = (preview: string, script = "", head = "") =>
  leafPage(
    "Look",
    `<h1>Look</h1><style>${head}</style>
<lf-playground id="look" label="Which look?" controls="top"><form>
<fieldset><legend>Tone</legend>${["calm", "loud", "plain"]
      .map(
        (tone, at) =>
          `<label id="${tone}"><input type="radio" name="tone" value="${tone}" ${at ? "" : "checked"}>${tone === "loud" ? '<span class="lf-recommended">loud</span>' : tone} <small>${tone} means this</small></label>`,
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

// The ⓘ Leaf draws after an option's name, which opens that option's picture.
const infoOf = (page: Page, option: string) =>
  page.locator(`#${option} + .lf-playground-info`);
// The one line of words under a setting, as it stands.
const wordsOf = (at: Locator) =>
  at.locator(".lf-playground-words > [data-lf-playground-shown]");
const SHOWN = ".lf-playground-pictures[data-lf-playground-drawn]";
const PICTURE = ".lf-playground-picture";

/** The two halves of the open picture say `now` over `then`. */
async function expectPictured(page: Page, now: string, then: string, at = "#said") {
  await expect(page.locator(SHOWN)).toBeVisible();
  for (const [half, words] of [now, then].entries())
    await expect(
      page.locator(PICTURE).nth(half).frameLocator("iframe").locator(at),
    ).toHaveText(words);
}

test("an option's ⓘ pictures what it would change beside what stands, a press keeps it open, and neither changes the page", async ({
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

  const shown = page.locator(SHOWN);
  const words = wordsOf(page.locator("#look fieldset").first());
  const away = () => page.locator("h1").hover();
  await expect(words).toHaveText("calm means this");
  // Pointing at the option says its words and opens nothing.
  await page.locator("#loud").hover();
  await rendered(page);
  await expect(words).toHaveText("loud means this");
  await expect(shown).toHaveCount(0);
  // Its ⓘ opens at once, with no wait.
  await infoOf(page, "loud").hover();
  await expectPictured(page, "calm at 21", "loud at 30");
  await infoOf(page, "plain").hover();
  await expectPictured(page, "calm at 21", "plain at 40");
  await expect(words).toHaveText("plain means this");
  await away();
  await expect(shown).toHaveCount(0);
  await expect(words).toHaveText("calm means this");
  expect(await standing()).toEqual(before);

  // A press keeps it open as the pointer leaves, and Escape puts it away.
  await infoOf(page, "loud").click();
  await away();
  await rendered(page);
  await expect(shown).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(shown).toHaveCount(0);
  // So does a press elsewhere.
  await infoOf(page, "loud").click();
  await away();
  await page.locator("#beside").click();
  await expect(shown).toHaveCount(0);

  await page.clock.runFor(5000);
  await roundTrip(page);
  expect(await served.readEvents()).toEqual(recorded);

  // Tab reaches an ⓘ as the pointer does, and Escape leaves the reader on it.
  await tabOnto(infoOf(page, "loud"));
  await expect(shown).toBeVisible();
  // The keyboard hears that a tooltip stands as the page next draws.
  await rendered(page);
  await page.keyboard.press("Escape");
  await expect(shown).toHaveCount(0);
  await expect(infoOf(page, "loud")).toBeFocused();
});

test("a page whose script imports Leaf's has its pictures while it is recorded", async ({
  page,
  serve,
}) => {
  const look = lookPage('<p id="said"></p>', DRAWS, GOLD);
  const served = await serve(
    look.replace(
      "<script>",
      '<script type="module">import { Focus } from "/runtime/leaf.js";',
    ),
  );
  await openPage(page, served.url);
  await recorder.call("recording", page);
  const shown = page.locator(SHOWN);
  // Chromium drew some of them all the same.
  for (const option of ["loud", "plain", "loud", "plain"]) {
    await infoOf(page, option).hover();
    await expect(shown).toBeVisible();
    await page.locator("h1").hover();
    await expect(shown).toBeHidden();
  }
});

test("Escape puts the picture away before it closes the panel", async ({
  page,
  serve,
}) => {
  const served = await serve(lookPage('<p id="said"></p>', DRAWS, GOLD));
  await openPage(page, served.url);
  const questions = await openQuestions(page);
  await infoOf(page, "loud").hover();
  await expect(page.locator(SHOWN)).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(page.locator(SHOWN)).toHaveCount(0);
  await expect(questions).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(questions).toBeHidden();
});

test("a picture stands against its own setting, clear of a rail's preview and inside the window", async ({
  page,
  serve,
}) => {
  const rail = lookPage(
    '<p id="said" style="min-block-size: 200vh"></p>',
    DRAWS,
    GOLD,
  ).replace('controls="top"', 'controls="rail"');
  const served = await serve(rail, { events: [commentOn("loud")] });
  await openPage(page, served.url);
  const shown = page.locator(SHOWN);
  const setting = page.locator("#look fieldset").first();
  // Under the setting, or over it where there is more room there.
  for (const [low, height] of [
    [0, 900],
    [500, 900],
    [0, 560],
  ] as const) {
    await page.setViewportSize({ width: 1440, height });
    await setting.evaluate((node, low) => {
      (node as HTMLElement).style.marginBlockStart = `${low}px`;
    }, low);
    await infoOf(page, "loud").hover();
    await expect(shown).toBeVisible();
    const [picture, of] = [await boxOf(shown), await boxOf(setting)];
    if (low) expectNear(picture.y + picture.height, of.y, 8);
    else expectNear(picture.y, of.y + of.height, 8);
    expect(picture.y + picture.height).toBeLessThanOrEqual(height);
    const preview = await boxOf(page.locator("#said"));
    expect(
      picture.x + picture.width <= preview.x || picture.x >= preview.x + preview.width,
    ).toBe(true);
    await page.locator("h1").hover();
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
    await infoOf(page, "loud").hover();
    await expectPictured(page, "calm", "loud");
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
    await infoOf(page, "calm").hover();
    await expect(page.locator(SHOWN)).toBeVisible();
    await expect(
      page.locator(PICTURE).nth(1).frameLocator("iframe").locator("#said"),
    ).toHaveAttribute("title", "calm10");
    expect(await saved()).toEqual(["loud", "30"]);
  },
);

test("a playground in a live sample says an option's words under its setting, with no ⓘ", async ({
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
  const words = sample.locator(".lf-playground-words > [data-lf-playground-shown]");
  await expect(words).toHaveText("Quiet words");
  await sample.locator("#loud").hover();
  await expect(words).toHaveText("Gold words");
  // A sample's page can't read the frames it would open, so its settings take no ⓘ.
  await expect(sample.locator(".lf-playground-info")).toHaveCount(0);
});

/** Where `at` stands in each half of the open picture, and how large each half is. */
const halvesOf = (page: Page, at: string) =>
  page.locator(PICTURE).evaluateAll(
    (halves, at) =>
      halves.map((half) => {
        const frame = half.querySelector("iframe")!;
        const box = frame.contentDocument!.querySelector(at)!.getBoundingClientRect();
        const drawn = new DOMMatrixReadOnly(getComputedStyle(frame).transform);
        return {
          scale: drawn.a,
          top: drawn.a * box.top + drawn.f,
          bottom: drawn.a * box.bottom + drawn.f,
          height: half.clientHeight,
        };
      }),
    at,
  );

test("a picture frames what its option changes, at one readable scale in both halves", async ({
  page,
  serve,
}) => {
  // The tall words far down the page change most, and a small count above them changes too.
  const served = await serve(
    lookPage(
      `<p id="count"></p><div style="block-size: 110vh"></div>
      <p id="said" style="inline-size: 320px"></p><p>After it</p>`,
      `const said = document.querySelector("#said");
      const draw = () => {
        const words = "These words stay as they are. " + (tone.value + " ").repeat(20);
        if (said.textContent === words) return;
        said.textContent = words;
        document.querySelector("#count").textContent = tone.value;
      };
      form.addEventListener("input", draw);
      draw();`,
    ),
  );
  await openPage(page, served.url);
  for (const option of ["loud", "plain"]) {
    await infoOf(page, option).hover();
    await expect(page.locator(SHOWN)).toBeVisible();
    await expect(
      page.locator(PICTURE).nth(1).frameLocator("iframe").locator("#said"),
    ).toContainText(option);
    const halves = await halvesOf(page, "#said");
    for (const { scale, top, bottom, height } of halves) {
      expect(scale).toBe(halves[0]!.scale);
      expect(scale).toBeGreaterThanOrEqual(0.6);
      expect(scale).toBeLessThanOrEqual(1);
      expect(top).toBeGreaterThanOrEqual(-40);
      expect(top).toBeLessThan(height / 2);
      expect(bottom).toBeGreaterThan(height / 2);
    }
    // Moving to the next ⓘ of the setting keeps the copies open.
    const open = await page.locator(`${PICTURE} > iframe`).evaluateAll((frames) => {
      const kept = frames.filter((frame) => "kept" in (frame as HTMLElement).dataset);
      for (const frame of frames) (frame as HTMLElement).dataset.kept ??= "";
      return kept.length;
    });
    expect(open).toBe(option === "loud" ? 0 : 2);
  }
});

test("only an option that would change what the preview shows has an ⓘ, known before the user points", async ({
  page,
  serve,
}) => {
  const choice = (name: string, values: string[]) =>
    `<fieldset id="${name}"><legend>${name}</legend>${values
      .map(
        (value, at) =>
          `<label id="${name}-${value}"><input type="radio" name="${name}" value="${value}" ${at ? "" : "checked"}>${value} <small>${value} means this</small></label>`,
      )
      .join("")}</fieldset>`;
  const html = leafPage(
    "Impacts",
    `<style>
  #p[data-lf-playground-field-row="gold"] #card { background: gold; }
  #p[data-lf-playground-field-edge="on"] #card { border: 4px solid gray; }
  #p[data-lf-playground-field-edge="on"][data-lf-playground-field-color="navy"] #card { border-color: navy; }
  #p[data-lf-playground-field-gap="wide"] #stage { gap: 40px; }
  #p[data-lf-playground-field-room="tall"] #next { padding-block-end: 30px; }
</style>
<lf-playground id="p" label="Pick?" controls="top"><form>
  ${choice("row", ["plain", "same", "gold"])}${choice("edge", ["off", "on"])}
  ${choice("color", ["gray", "navy"])}${choice("gap", ["close", "wide"])}
  ${choice("room", ["low", "tall"])}
  <button>Use</button></form>
  <div id="stage" style="display: grid"><p id="card">Row</p><p id="next">Next</p></div>
</lf-playground>`,
  );
  const served = await serve(html);
  await openPage(page, served.url);
  const offered = () =>
    page
      .locator(".lf-playground-info")
      .filter({ visible: true })
      .evaluateAll((all) => all.map((info) => info.previousElementSibling!.id));
  // The one that stands changes nothing, nor does one that looks the same, nor a color
  // for an edge that is off.
  await expect.poll(offered).toEqual(["row-gold", "edge-on", "gap-wide", "room-tall"]);
  // What stands decides, so the color has one once the edge is on.
  const before = await boxOf(page.locator("#color-navy"));
  await page.locator("#edge-on").click();
  await expect
    .poll(offered)
    .toEqual(["row-gold", "edge-off", "color-navy", "gap-wide", "room-tall"]);
  // An ⓘ that comes or goes moves nothing.
  expect(await boxOf(page.locator("#color-navy"))).toEqual(before);
  // A change of place alone is one too.
  await infoOf(page, "gap-wide").hover();
  await expect(page.locator(SHOWN)).toBeVisible();
  const [now, then] = await halvesOf(page, "#next");
  expect(then!.bottom).toBeLessThanOrEqual(then!.height);
  expect(now!.bottom).toBeLessThanOrEqual(now!.height);
});

test("the pictures follow the page as its agent revises it", async ({
  page,
  serve,
}) => {
  const look = (words: string) => lookPage(`<p id="said">${words}</p>`, "", GOLD);
  const served = await openLive(serve, page, look("Draft words"));
  await saveSource(served, page, look("Final words"));
  await expect(page.locator("#said")).toHaveText("Final words");
  await infoOf(page, "loud").hover();
  await expectPictured(page, "Final words", "Final words");
});

const MOVING_ON = {
  "a press on an option": (page: Page) => page.locator("#plain").click(),
  Escape: (page: Page) => page.keyboard.press("Escape"),
  "another ⓘ": (page: Page) => infoOf(page, "plain").click(),
};
for (const [how, moveOn] of Object.entries(MOVING_ON))
  test(`a picture the user has moved on from by ${how} doesn't open once its page has loaded`, async ({
    page,
    serve,
  }) => {
    const look = (words: string) =>
      lookPage(`<p id="said">${words}</p>`, 'new Image().src = "/slow.svg";', GOLD);
    let held = Promise.resolve();
    await page.route("**/slow.svg", async (route) => {
      await held;
      await route.fulfill({
        contentType: "image/svg+xml",
        body: '<svg xmlns="http://www.w3.org/2000/svg"/>',
      });
    });
    const served = await openLive(serve, page, look("Draft words"));
    await expect(infoOf(page, "loud")).toBeVisible();
    const { promise, resolve: release } = Promise.withResolvers<void>();
    held = promise;
    await saveSource(served, page, look("Final words"));
    await expect(page.locator("#said")).toHaveText("Final words");
    await infoOf(page, "loud").click();
    await moveOn(page);
    const opened = await page.evaluateHandle(() => {
      const seen: string[] = [];
      const pictures = document.querySelector(".lf-playground-pictures")!;
      new MutationObserver(() => {
        if (pictures.matches("[data-lf-playground-drawn]"))
          seen.push(pictures.querySelectorAll("small")[1]!.textContent);
      }).observe(pictures, { attributeFilter: ["data-lf-playground-drawn"] });
      return seen;
    });
    release();
    // The pictures work again, and the one left behind never opened.
    const next = how === "a press on an option" ? "calm" : "plain";
    await infoOf(page, next).hover();
    await expectPictured(page, "Final words", "Final words");
    expect(await opened.jsonValue()).toEqual([next]);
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
  await infoOf(page, "calm").hover();
  await expectPictured(page, "loud at 31", "calm at 10");
  await page.locator("#calm").click();
  await expect(said).toHaveText("calm at 10");
});

test("a scene form says its options' words and takes no ⓘ", async ({ page, serve }) => {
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
  await openPage(page, served.url);
  const shown = page.locator(SHOWN);
  await expect(page.locator("#case .lf-playground-info")).toHaveCount(0);
  await page.locator("#case-b").hover();
  await expect(wordsOf(page.locator("#case"))).toHaveText("case b means this");
  await expect(shown).toHaveCount(0);

  await infoOf(page, "loud").hover();
  await expect(shown).toBeVisible();

  await page.locator("#case-b").hover();
  await expect(shown).toHaveCount(0);
  await page.locator("#case-b").click();
  await expect(page.locator("#look")).toHaveAttribute(
    "data-lf-playground-field-case",
    "b",
  );
});

// A script that draws its preview over as it hears a setting would lose all of this.
test("opening an ⓘ leaves alone what the reader has in the page", async ({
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
  const shown = page.locator(SHOWN);
  const pictured = async () => {
    await page.locator("h1").hover();
    await expect(page.locator(SHOWN)).toHaveCount(0);
    await infoOf(page, "loud").hover();
    await expect(shown).toBeVisible();
  };

  await pictured();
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

// Previews no picture can show.
const UNPICTURED_CASES = {
  "that runs a whole Leaf page": lookPage(
    '<lf-sample id="page" label="A page"><template data-sample id="inner"><h1>A page</h1></template></lf-sample>',
    "",
    '#look[data-lf-playground-field-tone="loud"] { background: gold }',
  ),
  "in a frame": lookPage('<iframe srcdoc="<p>A frame</p>"></iframe>'),
  "too big to draw quickly": lookPage(
    `<div id="said">${"<i>word</i> ".repeat(2000)}</div>`,
    "",
    GOLD,
  ),
};
for (const [name, source] of Object.entries(UNPICTURED_CASES))
  test(`no option has an ⓘ for a preview ${name}, and the words still show`, async ({
    page,
    serve,
  }) => {
    const served = await serve(source);
    await openPage(page, served.url);
    const words = wordsOf(page.locator("#look fieldset").first());
    await expect(words).toHaveText("calm means this");
    await page.locator("#loud").hover();
    await expect(words).toHaveText("loud means this");
    // No frame ever opens to try an option in.
    await expect(page.locator(PICTURE)).toHaveCount(0);
    await expect(infoOf(page, "loud")).toHaveCount(0);
  });

test("a script that draws in the next frame has its options pictured", async ({
  page,
  serve,
}) => {
  const served = await serve(
    lookPage(
      '<p id="said">calm</p>',
      `form.addEventListener("input", () => requestAnimationFrame(() => {
        const said = document.querySelector("#said"), next = tone.value;
        if (said.textContent !== next) said.textContent = next;
      }));`,
    ),
  );
  await openPage(page, served.url);
  await infoOf(page, "plain").hover();
  await expectPictured(page, "calm", "plain");
  await expect(infoOf(page, "calm")).toBeHidden();
});

test("a picture a press keeps stays as the pointer crosses another ⓘ, and follows the settings", async ({
  page,
  serve,
}) => {
  const served = await serve(lookPage('<p id="said"></p>', DRAWS, GOLD));
  await openPage(page, served.url);
  await infoOf(page, "loud").click();
  await expectPictured(page, "calm at 20", "loud at 30");
  await infoOf(page, "plain").hover();
  await page.locator("#said").hover();
  await expectPictured(page, "calm at 20", "loud at 30");
  // A tool of the page's own sets a field with the picture open.
  await page.evaluate(() => {
    const size = document.querySelector<HTMLInputElement>("[name=size]")!;
    size.value = "25";
    size.dispatchEvent(new Event("input", { bubbles: true }));
  });
  await expectPictured(page, "calm at 25", "loud at 30");
  await page.keyboard.press("Escape");
  await expect(page.locator(SHOWN)).toHaveCount(0);
});

test("a second press of the ⓘ that kept a picture closes it", async ({
  page,
  serve,
}) => {
  const served = await serve(lookPage('<p id="said"></p>', DRAWS, GOLD));
  await openPage(page, served.url);
  const shown = page.locator(SHOWN);
  const loud = infoOf(page, "loud");
  await loud.click();
  await expect(shown).toBeVisible();
  await loud.click();
  await expect(shown).toHaveCount(0);
  await loud.click();
  await expect(shown).toBeVisible();
  await loud.focus();
  await page.keyboard.down("Enter");
  // Held, it repeats.
  await page.keyboard.down("Enter");
  await page.keyboard.up("Enter");
  await expect(shown).toHaveCount(0);
});

test("an ⓘ held down keeps its picture and words, whichever ⓘ was pressed before", async ({
  page,
  serve,
}) => {
  const served = await serve(lookPage('<p id="said"></p>', DRAWS, GOLD));
  await openPage(page, served.url);
  const shown = page.locator(SHOWN);
  const words = wordsOf(page.locator("#look fieldset").first());
  const loud = infoOf(page, "loud");
  await loud.click();
  await expect(shown).toBeVisible();
  await loud.click();
  await expect(shown).toHaveCount(0);
  await infoOf(page, "plain").hover();
  await expect(shown).toBeVisible();
  const said = await words.textContent();
  await page.mouse.down();
  await rendered(page);
  await expect(shown).toBeVisible();
  await expect(words).toHaveText(said!);
  await page.mouse.up();
  await expect(shown).toBeVisible();
});

test("an option's long words wrap under a setting in a bar, rather than widen it", async ({
  page,
  serve,
}) => {
  const long = "words that run on ".repeat(12);
  const served = await serve(
    lookPage("<p>Preview</p>").replace("calm means this", long),
  );
  await openPage(page, served.url);
  const setting = page.locator("#look fieldset").first();
  await expect(wordsOf(setting)).toHaveText(long.trim());
  const options = await setting
    .locator("label")
    .evaluateAll((labels) =>
      Math.max(...labels.map((label) => label.getBoundingClientRect().right)),
    );
  const { x, width } = (await boxOf(setting))!;
  expect(x + width).toBeLessThan(options + 40);
});

test(
  "focus Leaf places says no option's words, and leaving a setting by Tab ends its picture alone",
  { tag: ["@firefox", "@webkit"] },
  async ({ page, serve }) => {
    const served = await serve(
      lookPage('<p id="said">Words</p>', "", GOLD).replace(
        "<label>Size",
        `<fieldset id="case"><legend>Case</legend>${["low", "high"]
          .map(
            (value) =>
              `<label id="${value}"><input type="radio" name="case" value="${value}" required>${value} <small>${value} means that</small></label>`,
          )
          .join("")}</fieldset><label>Size`,
      ),
    );
    await openPage(page, served.url);
    const tone = wordsOf(page.locator("#look fieldset").first());
    const words = wordsOf(page.locator("#case"));
    await btn(page, "Use it").click();
    await expect(page.locator("#low input")).toBeFocused();
    await expect(page.locator(PREVIEW)).toContainText("Needs an answer");
    await rendered(page);
    await expect(words).toHaveCount(0);

    await expect(infoOf(page, "plain")).toBeVisible();
    await tabOnto(infoOf(page, "plain"));
    await expect(page.locator(SHOWN)).toBeVisible();
    await expect(tone).toHaveText("plain means this");
    await page.locator("#high").hover();
    await expect(words).toHaveText("high means that");
    await page.keyboard.press("Tab");
    await expect(page.locator(SHOWN)).toHaveCount(0);
    await expect(tone).toHaveText("calm means this");

    // A press takes focus from one setting as the pointer is on another.
    await infoOf(page, "plain").click();
    await expect(page.locator(SHOWN)).toBeVisible();
    await page.locator("#high").hover();
    await page.mouse.down();
    await rendered(page);
    await expect(words).toHaveText("high means that");
    await expect(tone).toHaveText("calm means this");
    await page.mouse.up();
    await expect(page.locator("#high input")).toBeChecked();
  },
);

// The engine says when a press takes focus from the option that had it.
test(
  "the words of an option stay as the mouse presses it, and follow the keys",
  { tag: ["@firefox", "@webkit"] },
  async ({ page, serve, browserName }) => {
    const served = await serve(lookPage('<p id="said"></p>', DRAWS, GOLD));
    await openPage(page, served.url);
    const words = wordsOf(page.locator("#look fieldset").first());
    const holds = async (option: string) => {
      await rendered(page);
      await expect(words).toHaveText(`${option} means this`);
    };
    const press = async (option: string) => {
      await page.mouse.down();
      await holds(option);
      await page.mouse.up();
      await expect(page.locator(`#${option} input`)).toBeChecked();
      await holds(option);
    };
    // The second press takes focus from the option the first one set.
    for (const option of ["loud", "plain"]) {
      await page.locator(`#${option}`).hover();
      await expect(words).toHaveText(`${option} means this`);
      await press(option);
    }
    // The keys take the line from the pointer, and a press where it still is takes it back.
    // WebKit on a Mac, as Safari does, leaves a radio the mouse presses without focus, so
    // the keys reach it by Tab there.
    if (browserName === "webkit" && process.platform === "darwin")
      await tabOnto(page.locator("#plain input"));
    await page.keyboard.press("ArrowUp");
    await expect(page.locator("#loud input")).toBeChecked();
    await expect(words).toHaveText("loud means this");
    await press("plain");
    await tabOnto(page.locator("#plain input"));
    await page.keyboard.press("ArrowUp");
    await expect(words).toHaveText("loud means this");
    await press("plain");
    // A press on an option closes the picture a press kept, and its words with it.
    await infoOf(page, "calm").click();
    await page.locator("#loud").hover();
    await press("loud");
    await page.locator("#plain").hover();
    await press("plain");
    // Let go elsewhere, a press sets nothing, and the line goes back.
    await page.locator("#calm").hover();
    await expect(words).toHaveText("calm means this");
    await page.mouse.down();
    await page.locator("h1").hover();
    await expect(words).toHaveText("plain means this");
    await page.mouse.up();
  },
);

test(
  "the words go from one option to the next with none between, and come as Tab lands on a setting with none picked",
  { tag: ["@firefox", "@webkit"] },
  async ({ page, serve }) => {
    const served = await serve(
      lookPage(
        '<p id="said">Words</p>',
        "",
        `${GOLD} #look[data-lf-playground-field-tone="calm"] #said { color: blue }`,
      ).replace("checked", ""),
    );
    await openPage(page, served.url);
    const setting = page.locator("#look fieldset").first();
    const words = wordsOf(setting);
    await expect(words).toHaveCount(0);
    await expect(infoOf(page, "calm")).toBeVisible();
    await tabOnto(page.locator("#calm input"));
    await expect(words).toHaveText("calm means this");
    // Past the ⓘ of each option, whose words come with it.
    await tabOnto(page.getByLabel("Size"));
    await expect(words).toHaveCount(0);

    await page.locator("#calm").click();
    const from = await boxOf(page.locator("#loud"));
    const to = await boxOf(page.locator("#plain"));
    const y = from.y + from.height / 2;
    await page.mouse.move(from.x + 4, y);
    await expect(words).toHaveText("loud means this");
    const said = await setting.evaluateHandle((el) => {
      const seen = new Set<string | undefined>();
      new MutationObserver(() =>
        seen.add(el.querySelector("[data-lf-playground-shown]")?.textContent),
      ).observe(el, { subtree: true, attributeFilter: ["data-lf-playground-shown"] });
      return seen;
    });
    await page.mouse.move(to.x + to.width - 4, y, { steps: 40 });
    await expect(words).toHaveText("plain means this");
    expect(await said.evaluate((seen) => [...seen])).toEqual(["plain means this"]);
    await page.locator("h1").hover();
    await expect(words).toHaveText("calm means this");
  },
);

test("an option pressed between two ⓘ is in the next one's picture", async ({
  page,
  serve,
}) => {
  // Loud sets the size, which the others leave as it is.
  const served = await serve(
    lookPage(
      '<p id="said"></p>',
      DRAWS.replace(
        "{ calm: 10, loud: 30, plain: 40 }[tone.value]",
        'tone.value === "loud" ? 33 : size.value',
      ),
    ),
  );
  await openPage(page, served.url);
  await infoOf(page, "plain").hover();
  await expectPictured(page, "calm at 20", "plain at 20");
  await page.locator("#loud").hover();
  await page.locator("#loud").click();
  await expect(page.locator("#said")).toHaveText("loud at 33");
  await infoOf(page, "plain").hover();
  await expectPictured(page, "loud at 33", "plain at 33");
});

test("a finger on an option sets it, under the words of the one that stands", async ({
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
  const words = wordsOf(page.locator("#look fieldset").first());
  await expect(words).toHaveText("calm means this");
  await expect(words).toBeVisible();
  await page.locator("#loud").tap();
  await dwelt(page);
  await expect(page.locator("#said")).toHaveText("loud at 30");
  await expect(words).toHaveText("loud means this");
  await expect(page.locator(SHOWN)).toHaveCount(0);
  // A finger opens an ⓘ with a tap.
  await infoOf(page, "plain").tap();
  await expect(page.locator(SHOWN)).toBeVisible();
  await expect(words).toHaveText("plain means this");
  // The words stay as the finger lands on that option, which puts the picture away.
  await page
    .locator("#plain")
    .dispatchEvent("pointerdown", { pointerType: "touch", isPrimary: true });
  await expect(page.locator(SHOWN)).toHaveCount(0);
  await expect(words).toHaveText("plain means this");
});

test("a finger on the middle of a short preset sets it", async ({ browser, serve }) => {
  const preset = (id: string, tone: string) =>
    `<button id="${id}" commandfor="look" command="--set" value="tone=${tone}">${id}</button>`;
  const served = await serve(
    lookPage('<p id="said"></p>', DRAWS, GOLD).replace(
      "<fieldset>",
      `<fieldset>${preset("Flat", "loud")}${preset("A", "plain")}${preset("B", "calm")}</fieldset><fieldset>`,
    ),
  );
  const page = await browser.newPage({
    viewport: { width: 390, height: 844 },
    hasTouch: true,
  });
  await openPage(page, served.url);
  await expect(infoOf(page, "Flat")).toBeVisible();
  for (const [name, said] of [
    ["Flat", "loud at 30"],
    ["A", "plain at 40"],
    ["B", "calm at 10"],
  ] as const) {
    await page.locator(`#${name}`).tap({ force: true });
    await expect(page.locator("#said")).toHaveText(said);
    await expect(page.locator(SHOWN)).toHaveCount(0);
  }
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

  // Leaving records nothing else, even when a logged value is past the slider's end, where it stands.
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
  await expect(radius).toHaveValue("28");
  for (let i = 0; i < 2; i += 1) {
    await reloadReady(page);
    await expect(radius).toHaveValue("28");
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
    await expect(submit).toHaveAttribute("aria-pressed", "true");
    await field.fill("unsent-region");
    await expect(submit).toHaveAttribute("aria-pressed", "false");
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
  await expect(submit).toHaveAttribute("aria-pressed", "false");
  await expect(field).toBeFocused();
  expect(await field.evaluate((input: HTMLInputElement) => input.selectionStart)).toBe(
    "unsent-region".length - 1,
  );

  served.nudge();
  await told(page);
  await expect(field).toHaveValue("unsent-region");
  await sending(page, "the unsent region", () => field.blur());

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
  await expect(submit).toHaveAttribute("aria-pressed", "true");
  await option.click();
  await expect(submit).toHaveAttribute("aria-pressed", "false");
  await roundTrip(page);
  await undo(page);
  await expect(billing).not.toBeChecked();
  await expect(field).toHaveValue("chosen-region");
  await expect(submit).toHaveAttribute("aria-pressed", "true");
  await reloadReady(page);
  await expect(field).toHaveValue("chosen-region");
  await expect(submit).toHaveAttribute("aria-pressed", "true");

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
  await expect(submit).toHaveAttribute("aria-pressed", "false");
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

  // The drawer's choices have no footer, so only the region's own fade marks what lies below.
  const served = await serve.authored("drawer");
  await openPage(page, served.baseUrl);
  await resized(page, 1100, 530);
  const playground = page.locator("#feel");
  const controls = playground.locator("> form").first();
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
  await playground.getByRole("slider", { name: "Opening time" }).focus();
  await page.keyboard.press("Tab");
  await expect(playground.getByRole("slider", { name: "Launch" })).toBeFocused();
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
      <label id="theme-field" for="theme"><lf-gloss>Theme<span popover>Sets the preview color scheme.</span></lf-gloss></label>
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

  // Hovering opens the card and moving onto it keeps it open.
  await gloss("Reset on panel close").hover();
  await dwelt(page);
  await expect(card).toHaveText("Returns to 540px on reopen.");
  await card.hover();
  await dwelt(page);
  await expect(card).toHaveText("Returns to 540px on reopen.");
  await page.mouse.move(2, 2);
  await dwelt(page);
  await expect(card).toHaveCount(0);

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

  // Escape dismisses a card the pointer opened.
  await gloss("Reset on panel close").hover();
  await dwelt(page);
  await expect(card).toHaveText("Returns to 540px on reopen.");
  await page.keyboard.press("Escape");
  await expect(card).toHaveCount(0);

  // Keyboard Tab opens the card; Enter pins it, and again puts it away, keeping focus on
  // the name.
  const legend = btn(playground, "Explain “When leaving a thread”");
  await page.mouse.move(2, 2);
  await tabOnto(legend);
  await expect(card).toHaveText(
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
  await pressSampleControl(sample, "Reset");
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

test("annotated playground figures set each example apart from its caption and the page, and leave nested mockups alone", async ({
  page,
  serve,
}) => {
  // The page has no theme, and the picture is the page's own white.
  const SHOT =
    "data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' width='400' height='100'%3E%3Crect width='400' height='100' fill='white'/%3E%3C/svg%3E";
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
        <img id="nested-shot" alt="" width="40" height="40" src="${SHOT}">
      </figure>
    </div>
    <small id="trailing-note">Trailing note stays muted outside the card.</small>
  </figure>
  <figure id="fig-copy">
    <figcaption><strong>Copy sample</strong></figcaption>
    <h3>Heading in example</h3>
    <p id="example-para">A paragraph inside a prose comparison keeps body size.</p>
  </figure>
  <figure id="fig-shot">
    <figcaption id="cap-shot"><strong>Screenshot</strong></figcaption>
    <img id="shot" alt="A panel" width="400" height="100" src="${SHOT}">
  </figure>
</lf-playground>`,
    { reading: false, packages: ["default", "playground"] },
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
    const shot = document.getElementById("shot")!;
    const capShot = document.getElementById("cap-shot")!;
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
      gapAboveShot:
        shot.getBoundingClientRect().top - capShot.getBoundingClientRect().bottom,
      shotEdge: getComputedStyle(shot).outlineStyle,
      nestedShotEdge: getComputedStyle(document.getElementById("nested-shot")!)
        .outlineStyle,
    };
  });

  expect(readings.capWidth).toBeGreaterThan(800);
  expect(readings.gapBelowForm).toBeGreaterThan(0);
  expect(readings.gapAboveBox).toBeGreaterThan(0);
  expect(readings.gapAboveShot).toBeGreaterThan(0);
  expect(readings.shotEdge).toBe("solid");
  expect(readings.nestedShotEdge).toBe("none");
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
