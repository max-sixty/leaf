/** Live samples: inline interactive samples sharing parent state and undo,
 *  playground focus rings around sample frames, and annotation modes over live samples. */
import type * as ControlsLiveSamples from "../../../in_page/controls_live_samples.ts";
import {
  boxOf,
  openCaptureArea,
  openPanelThread,
  undo,
} from "../../harness/actions.ts";
import { expect, test } from "../../harness/fixtures.ts";
import { inPage } from "../../harness/in-page.ts";
import { currentLocationRing, tokenColor } from "../../harness/rings.ts";
import { leafPage } from "../../harness/serve.ts";
import {
  contentFrameOf,
  openPage,
  putPreviewAway,
  rendered,
  resized,
  scrollSettled,
  sending,
} from "../../harness/waits.ts";
import { consumeBrowserErrors, takeBrowserErrors } from "../../harness/watches.ts";
import { pressSampleControl } from "../sample-reading-helpers.ts";

test.use({ watchShifts: false });

const controlsLiveSamples = inPage<typeof ControlsLiveSamples>(
  "tests/in_page/controls_live_samples.js",
);

const LIVE_SAMPLES_PAGE = leafPage(
  "Independent practice pages",
  `
<h1 id="host-heading">Practice without changing this page</h1>
<lf-sample id="first-practice" label="First practice">
  <template id="first-source" data-sample>
    <h1 id="child-heading">A practice decision</h1>
    <lf-group id="child-ask" label="Which approach?"><h2 id="child-ask-h">Which approach?</h2>
      <lf-options id="child-options">
        <lf-option id="child-a">First approach</lf-option>
        <lf-option id="child-b">Second approach</lf-option>
      </lf-options>
    </lf-group>
  </template>
</lf-sample>
`,
);

const REPLY_SAMPLE = `<lf-sample id="reply-practice" label="Practice in a reply">
  <template id="reply-practice-source" data-sample>
    <h1 id="reply-child-heading">Practice from a reply</h1>
    <lf-group id="reply-child-ask" label="Which approach?"><h2 id="reply-child-ask-h">Which approach?</h2>
      <lf-options id="reply-child-options">
        <lf-option id="reply-child-a">First approach</lf-option>
        <lf-option id="reply-child-b">Second approach</lf-option>
      </lf-options>
    </lf-group>
  </template>
</lf-sample>`;

test("inline interactive sample choices use parent state and undo while quoted siblings stay inert", async ({
  page,
  serve,
}) => {
  const served = await serve(
    leafPage(
      "Inline samples",
      `
      <h1>Delivery</h1>
      <lf-sample id="working" interactive label="Working choices">
        <lf-options id="delivery">
          <lf-option id="standard">Standard</lf-option>
          <lf-option id="express">Express</lf-option>
        </lf-options>
      </lf-sample>
      <lf-sample id="quoted" label="Quoted choices">
        <lf-options id="quoted-delivery">
          <lf-option id="quoted-standard">Standard</lf-option>
        </lf-options>
      </lf-sample>
    `,
    ),
  );
  await openPage(page, served.url);

  const sample = page.locator("#working");
  const labelOf = (selector: string) =>
    page.locator(selector).evaluate((el) => getComputedStyle(el, "::before").content);
  expect(await labelOf("#working")).toBe('"sample"');
  expect(await labelOf("#quoted")).toBe('"quoted"');
  await expect(sample.locator("iframe")).toHaveCount(0);
  await expect(page.locator("#quoted").getByRole("checkbox")).toHaveCount(0);

  const choice = sample.locator("#express").getByRole("checkbox");
  await sending(page, "inline choice", () => choice.click());
  await expect(choice).toHaveAttribute("aria-checked", "true");
  const events = await served.readEvents();
  expect(
    events.some((event) => event.kind === "action" && event["widget"] === "delivery"),
  ).toBe(true);

  await undo(page);
  await expect(choice).toHaveAttribute("aria-checked", "false");
});

test("clicking a playground control drops the sample frame ring and a key restores it", async ({
  page,
  serve,
}) => {
  const served = await serve(
    leafPage(
      "Ring playground",
      `
<h1>Ring playground</h1>
<lf-group id="ring-ask" label="Which ring?">
<h2 id="ring-ask-h">Which ring?</h2>
<lf-playground id="ring-playground" controls="top">
  <form>
    <fieldset id="ring"><legend>Ring</legend>
      <label><input type="radio" name="ring" value="thin" checked> Thin</label>
      <label><input type="radio" name="ring" value="thick"> Thick</label>
    </fieldset>
  <button>Use these settings</button></form>
  <lf-sample id="ring-sample" label="ring sample">
    <template id="ring-page" data-sample>
      <button id="child-button" type="button">The current location</button>
    </template>
  </lf-sample>
  <output name="summary">Use the <output for="ring"></output> ring.</output>
</lf-playground>
</lf-group>
`,
    ),
  );
  await openPage(page, served.url);

  const frame = page.locator("#ring-sample iframe");
  const childButton = page.frameLocator("#ring-sample iframe").locator("#child-button");
  await childButton.focus();
  await page.keyboard.press("Shift");
  await expect(frame).toHaveCSS("outline-style", "solid");
  await page.getByText("Thick", { exact: true }).click();
  await expect(childButton).toBeFocused();
  await expect(frame).toHaveCSS("outline-style", "none");
  await page.keyboard.press("Shift");
  await expect(frame).toHaveCSS("outline-style", "solid");
});

test("page-marking modes intercept presses over a live sample while keeping wheel scrolling", async ({
  browserName,
  page,
  serve,
}) => {
  const served = await serve(
    leafPage(
      "Live sample",
      `<h1>Using</h1>${REPLY_SAMPLE}${"<p>Words after the sample.</p>".repeat(60)}`,
    ),
  );
  await openPage(page, served.url);

  const child = page.frameLocator("lf-sample iframe");
  await expect(child.locator("body")).toHaveAttribute("data-lf-presented", "1");
  const pick = child.locator("#reply-child-a");
  const checkbox = pick.getByRole("checkbox");
  const box = page.locator(".lf-anchored-comment-box-draft");

  const overPick = async () => {
    await page.evaluate(() => scrollTo({ top: 0, behavior: "instant" }));
    await rendered(page);
    const at = await pick.boundingBox();
    if (!at) throw new Error("missing sample option bounding box");
    const x = Math.round(at.x + at.width / 2);
    const y = Math.round(at.y + at.height / 2);
    await page.mouse.move(x, y);
    return [x, y] as const;
  };

  const modes: readonly [string, () => Promise<unknown>][] = [
    ["draw", () => page.keyboard.press("w")],
    ["design", () => page.keyboard.press("l")],
    ["select", () => page.keyboard.press("s")],
    ["area", () => openCaptureArea(page)],
  ];

  for (const [, enter] of modes) {
    await page.locator("body").focus();
    await enter();
    await overPick();
    await page.mouse.wheel(0, 200);
    await expect.poll(() => page.evaluate(() => scrollY)).toBeGreaterThan(0);
    await scrollSettled(page);
    const [x, y] = await overPick();
    await page.mouse.down();
    await page.mouse.move(x + 40, y + 20, { steps: 4 });
    await page.mouse.up();
    await expect(box).toBeVisible();
    await expect(checkbox).toHaveAttribute("aria-checked", "false");
    for (let i = 0; i < 3; i += 1) {
      await page.keyboard.press("Escape");
    }
    await expect(box).toBeHidden();
  }

  // Page search marks nothing by press, so clicking inside the sample checks the option.
  await page.keyboard.press("/");
  await expect(page.getByRole("searchbox", { name: "Search page text" })).toBeFocused();
  await overPick();
  await page.mouse.down();
  await page.mouse.up();
  await expect(checkbox).toHaveAttribute("aria-checked", "true");
  await page.keyboard.press("Escape");

  if (browserName === "firefox") {
    await consumeBrowserErrors(page, "scroll-linked positioning effect");
  }
});

test("the frame shows while keys go to the sample", async ({ page, serve }) => {
  const served = await serve(LIVE_SAMPLES_PAGE);
  await openPage(page, served.url);

  const sample = page.locator("#first-practice");
  await expect(sample).toHaveAttribute("data-lf-load-state", "ready");
  const edge = sample.locator(".lf-sample-frame");
  const resting = await edge.evaluate((el) => getComputedStyle(el).borderLeftColor);
  const ringInk = await tokenColor(page, "--lf-ok");
  expect(resting).not.toBe(ringInk);
  const child = await contentFrameOf(sample.locator("iframe"));

  await child.locator("#child-heading").click();
  await expect(edge).toHaveCSS("border-left-color", ringInk);
  await expect(edge).not.toHaveCSS("box-shadow", "none");
  await rendered(page);
  expect(await currentLocationRing(page)).toBeNull();

  await page.locator("#host-heading").click();
  await expect(edge).toHaveCSS("border-left-color", resting);

  await sample.getByRole("button", { name: "Expand", exact: true }).focus();
  await page.keyboard.press("Tab");
  await expect(edge).toHaveCSS("border-left-color", ringInk);
  await rendered(page);
  expect(await currentLocationRing(page)).toBeTruthy();

  await child.locator("#child-heading").click();
  await rendered(page);
  expect(await currentLocationRing(page)).toBeNull();
  await expect(edge).toHaveCSS("border-left-color", ringInk);

  await page.keyboard.press("Tab");
  await rendered(page);
  expect(await currentLocationRing(page)).toBeTruthy();

  await page.keyboard.press("Shift+Tab");
  await expect(
    sample.getByRole("button", { name: "Expand", exact: true }),
  ).toBeFocused();
  await expect(edge).toHaveCSS("border-left-color", resting);
});

test(
  "a press inside a full view sample leaves the sample its width",
  { tag: "@webkit" },
  async ({ page, serve }) => {
    const served = await serve(LIVE_SAMPLES_PAGE);
    await openPage(page, served.url);

    const sample = page.locator("#first-practice");
    await expect(sample).toHaveAttribute("data-lf-load-state", "ready");
    const frame = sample.locator("iframe");
    const child = await contentFrameOf(frame);
    await sample.getByRole("button", { name: "Expand", exact: true }).click();
    const { width } = await boxOf(frame);

    await child.locator("#child-heading").click();
    await expect(frame).toBeFocused();
    await rendered(page);
    expect((await boxOf(frame)).width).toBe(width);
  },
);

test("tab walks into and out of a full view sample", async ({
  browserName,
  page,
  serve,
}) => {
  const served = await serve(LIVE_SAMPLES_PAGE);
  await openPage(page, served.url);

  const sample = page.locator("#first-practice");
  const frame = sample.locator("iframe");
  const child = await contentFrameOf(frame);
  const edge = sample.locator(".lf-sample-frame");
  const ringInk = await tokenColor(page, "--lf-ok");

  await expect(sample.locator(".lf-sample-view")).toHaveRole("group");
  await pressSampleControl(sample, "Expand");
  await expect(sample.locator(".lf-sample-view")).toHaveRole("dialog");
  const view = sample.locator("dialog.lf-sample-view");
  await expect(
    sample.getByRole("button", { name: "Collapse", exact: true }),
  ).toBeFocused();

  const readAt = () =>
    view.evaluate((el) => {
      let cur: Element | null = document.activeElement;
      while (cur?.shadowRoot?.activeElement) cur = cur.shadowRoot.activeElement;
      if (cur === document.body) return "browser";
      if (!el.contains(cur)) return "page";
      return cur?.localName === "iframe" ? "frame" : "view";
    });

  let entered = false;
  let left = false;
  for (let i = 0; i < 40; i += 1) {
    await page.keyboard.press("Tab");
    const at = await readAt();
    expect(at, "Tab left Full view for the page beneath").not.toBe("page");
    const inChild = at === "frame" && (await child.evaluate(() => document.hasFocus()));
    if (inChild) {
      await expect(edge).toHaveCSS("border-left-color", ringInk);
      await rendered(page);
      expect(await currentLocationRing(page)).toBeTruthy();
      entered = true;
    }
    if (entered && at === "view") {
      left = true;
      break;
    }
    // Firefox's `<dialog>.showModal()` stalls forward Tab after any trailing iframe
    // (the dialog's last focusable stop); walk back out with Shift+Tab below so
    // Firefox still proves keyboard exit from the sample to the view's controls.
    if (browserName === "firefox" && entered && !inChild) break;
  }
  expect(entered, "Tab never entered the sample's own page").toBe(true);
  if (browserName === "firefox") {
    for (let i = 0; i < 40 && !left; i += 1) {
      await page.keyboard.press("Shift+Tab");
      const at = await readAt();
      expect(at, "Shift+Tab left Full view for the page beneath").not.toBe("page");
      if (at === "view") left = true;
    }
  }
  expect(left, "Tab never came back out of the sample to the view's controls").toBe(
    true,
  );
  // Chromium wraps forward onto Reset (which opens a preview); Firefox backs onto
  // Collapse (no preview).
  if (browserName !== "firefox") await putPreviewAway(page);
  await page.keyboard.press("Escape");
  await expect(
    sample.getByRole("button", { name: "Expand", exact: true }),
  ).toBeFocused();

  await controlsLiveSamples.call("standOnLastStop", child);
  await expect(frame).toBeFocused();
  await page.keyboard.press("Tab");
  await expect(frame).not.toBeFocused();
});

test("reading keys page on from a sample to its page", async ({ page, serve }) => {
  const filler = Array.from(
    { length: 60 },
    (_, i) => `<p id="line-${i}">Line ${i} of a long child page.</p>`,
  ).join("");
  const served = await serve(
    leafPage(
      "Sample reading keys",
      `
<h1>Sample reading keys</h1>
<div style="height: 300px"></div>
<lf-sample id="block" label="A block sample">
  <template id="block-page" data-sample>
    <p id="child-text">A short child page.</p>
  </template>
</lf-sample>
<lf-sample id="window" label="A window sample" window>
  <template id="window-page" data-sample>${filler}</template>
</lf-sample>
<div style="height: 2400px"></div>
`,
    ),
  );
  await openPage(page, served.url);
  await page.emulateMedia({ reducedMotion: "reduce" });
  await resized(page, 1200, 800);

  const block = page.locator("#block");
  await expect(block).toHaveAttribute("data-lf-load-state", "ready");
  const child = await contentFrameOf(block.locator("iframe"));
  expect(
    await child.evaluate(() => document.scrollingElement!.scrollHeight <= innerHeight),
  ).toBe(true);

  await child.locator("#child-text").click();
  await page.keyboard.press("d");
  await expect(page.locator(":root")).not.toHaveJSProperty("scrollTop", 0);
  const below = await page.evaluate(() => scrollY);
  await page.keyboard.press("u");
  await expect.poll(() => page.evaluate(() => scrollY)).toBeLessThan(below);

  const windowSample = page.locator("#window");
  await expect(windowSample).toHaveAttribute("data-lf-load-state", "ready");
  await pressSampleControl(windowSample, "Expand");
  const inside = await contentFrameOf(windowSample.locator("iframe"));
  await inside.locator("#line-59").click();
  await inside.evaluate(() => scrollTo(0, document.scrollingElement!.scrollHeight));
  const at = await page.evaluate(() => scrollY);
  await page.keyboard.press("d");
  await rendered(inside);
  await rendered(page);
  expect(await page.evaluate(() => scrollY)).toBe(at);
});

test("an agent reply runs its live sample in the thread", async ({ page, serve }) => {
  const served = await serve(
    leafPage("Reply host", '<h1 id="host">Session store</h1>'),
  );
  const question = (
    await served.postEvent({
      kind: "comment",
      revision: 1,
      text: "What would the alternative look like?",
    })
  ).id;
  await served.postReply({ responds: question }, `Try it here:\n\n${REPLY_SAMPLE}`);

  await openPage(page, served.url);
  const sample = (await openPanelThread(page, question)).locator("#reply-practice");
  await expect(sample.frameLocator("iframe").locator("body")).toHaveAttribute(
    "data-lf-presented",
    "1",
  );
  await expect(sample.locator(".lf-sample-status")).toHaveText("");

  const child = await contentFrameOf(sample.locator("iframe"));
  await expect(child.locator("#reply-child-heading")).toHaveText(
    "Practice from a reply",
  );
  await sending(child, "the sample choice", () =>
    child.locator("#reply-child-b .lf-pick").click(),
  );
  await expect(child.locator("#reply-child-b .lf-pick")).toHaveAttribute(
    "aria-checked",
    "true",
  );
  expect(
    (await served.readEvents()).filter((event) => event.kind === "action"),
  ).toEqual([]);
  expect(takeBrowserErrors(page)).toEqual([]);
});

test(
  "host.setAppearance applies data-* attributes and :root custom properties through updates, Reset, and clear, and setWindow measures after layout",
  { tag: "@firefox" },
  async ({ page, serve }) => {
    const served = await serve(
      leafPage(
        "Generated sample appearance",
        `<h1>Generated sample appearance</h1>
<div id="mount"></div>
<script type="module">
  import { mountSample } from "/runtime/leaf.js";
  const source = \`<!doctype html>
<html lang="en" data-authored="kept">
  <head><meta charset="utf-8"><title>Child</title></head>
  <body>
    <main class="layout-column">
      <style>
        :root { --card-accent: rgb(1, 2, 3); }
        #theme { color: var(--lf-accent); }
        #authored { color: var(--card-accent); }
        #fallback { color: var(--empty-prop, rgb(12, 34, 56)); }
        #child-override { --card-accent: rgb(0, 128, 0); color: var(--card-accent); }
        #quoted::before { content: var(--label); }
        @container style(--mode: bold) { #cq { font-weight: 700; } }
      </style>
      <p id="theme">Theme token</p>
      <p id="authored">Authored token</p>
      <p id="fallback">Fallback token</p>
      <p id="child-override">Descendant override</p>
      <p id="cq">Container query</p>
      <p id="quoted"></p>
    </main>
  </body>
</html>\`;
  const frame = document.createElement("iframe");
  frame.id = "generated";
  frame.style.width = "100%";
  document.querySelector("#mount").append(frame);
  const lifetime = new AbortController();
  const host = await mountSample(frame, { source, signal: lifetime.signal });
  host.setAppearance({
    attributes: {
      "data-theme": "dark",
      "data-authored": "overridden",
      class: "injected",
      lang: "fr",
      dir: "rtl",
      style: "display: none",
    },
    properties: {
      "--lf-accent": "rgb(200, 0, 0)",
      "--card-accent": "rgb(10, 20, 30)",
      "--empty-prop": "",
      "--mode": "bold",
      "--label": '"hello; } world"',
      color: "rgb(0, 255, 0)",
      "--bad} body { display: none": "1",
      "--bad-semi": "1; color: red",
      "--bad-brace": "1} body { display: none",
      "--bad-open": "1 { color: red",
      "--bad-comment": "1 /* unclosed",
    },
  });
  window.__sampleHost = host;
  await host.ready;
  frame.dataset.ready = "1";
</script>`,
      ),
    );
    await openPage(page, served.url);

    const frame = page.locator("#generated");
    await expect(frame).toHaveAttribute("data-ready", "1");
    const child = frame.contentFrame();
    const root = child.locator(":root");

    await expect(root).toHaveAttribute("data-theme", "dark");
    await expect(root).toHaveAttribute("data-authored", "overridden");
    await expect(root).toHaveAttribute("data-lf-sample-block", "");
    await expect(root).toHaveAttribute("lang", "en");
    await expect(root).not.toHaveAttribute("class", /.*/);
    await expect(root).not.toHaveAttribute("dir", /.*/);
    await expect(root).not.toHaveAttribute("style", /.*/);
    await expect(child.locator("#theme")).toHaveCSS("color", "rgb(200, 0, 0)");
    await expect(child.locator("#authored")).toHaveCSS("color", "rgb(10, 20, 30)");
    await expect(child.locator("#fallback")).toHaveCSS("color", "rgb(12, 34, 56)");
    await expect(child.locator("#child-override")).toHaveCSS("color", "rgb(0, 128, 0)");
    await expect(child.locator("#cq")).toHaveCSS("font-weight", "700");
    expect(
      await child
        .locator("#quoted")
        .evaluate((el) => getComputedStyle(el, "::before").content),
    ).toBe('"hello; } world"');
    await expect(child.locator("body")).toBeVisible();

    // Toggling between block and window measures the body after the head flush updates
    // `data-lf-sample-block` (which changes the body's bottom padding).
    const bodyHeight = () =>
      child
        .locator("body")
        .evaluate((el) => Math.ceil(el.getBoundingClientRect().height));
    const blockHeight = await bodyHeight();
    const windowReading = await page.evaluate(() =>
      (
        window as Window & {
          __sampleHost?: { setWindow(value: boolean): Promise<{ height: number }> };
        }
      ).__sampleHost!.setWindow(true),
    );
    await expect(root).not.toHaveAttribute("data-lf-sample-block", /.*/);
    const windowHeight = await bodyHeight();
    expect(windowReading.height).toBe(windowHeight);
    expect(windowHeight).not.toBe(blockHeight);

    const blockReading = await page.evaluate(() =>
      (
        window as Window & {
          __sampleHost?: { setWindow(value: boolean): Promise<{ height: number }> };
        }
      ).__sampleHost!.setWindow(false),
    );
    await expect(root).toHaveAttribute("data-lf-sample-block", "");
    expect(blockReading.height).toBe(blockHeight);

    // Live update: replaces properties and restores shell values for dropped data-* keys.
    await page.evaluate(() => {
      (
        window as Window & {
          __sampleHost?: {
            setAppearance(value: unknown): void;
            reset(): Promise<unknown>;
          };
        }
      ).__sampleHost!.setAppearance({
        attributes: { "data-theme": "warm" },
        properties: { "--card-accent": "rgb(40, 50, 60)" },
      });
    });
    await expect(root).toHaveAttribute("data-theme", "warm");
    await expect(root).toHaveAttribute("data-authored", "kept");
    await expect(child.locator("#authored")).toHaveCSS("color", "rgb(40, 50, 60)");
    await expect(child.locator("#theme")).not.toHaveCSS("color", "rgb(200, 0, 0)");
    await expect(child.locator("#cq")).not.toHaveCSS("font-weight", "700");

    // Reset keeps the current appearance across the new document.
    await page.evaluate(() =>
      (
        window as Window & { __sampleHost?: { reset(): Promise<unknown> } }
      ).__sampleHost!.reset(),
    );
    await expect(root).toHaveAttribute("data-theme", "warm");
    await expect(child.locator("#authored")).toHaveCSS("color", "rgb(40, 50, 60)");

    // Clearing removes host data-* attributes and the head <style> tag.
    await page.evaluate(() => {
      (
        window as Window & { __sampleHost?: { setAppearance(value: unknown): void } }
      ).__sampleHost!.setAppearance(undefined);
    });
    await expect(root).not.toHaveAttribute("data-theme", /.*/);
    await expect(root).toHaveAttribute("data-authored", "kept");
    await expect(child.locator("#authored")).toHaveCSS("color", "rgb(1, 2, 3)");
    await expect(child.locator("head style[data-eui]")).toHaveCount(0);
    expect(takeBrowserErrors(page)).toEqual([]);
  },
);
