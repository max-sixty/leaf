/** Theme tokens, typography, motion preferences, code-block wrapping, safe-area
 *  insets, scheme contrast, and touch target geometry across themes and devices. */
import type { Locator, Page } from "playwright/test";
import type * as ControlsThemeAndDevice from "../../../in_page/controls_theme_and_device.ts";
import type * as MotionTiming from "../../../in_page/motion_timing.ts";
import type * as RenderedWords from "../../../in_page/rendered_words.ts";
import type * as ShownGeometry from "../../../in_page/shown_geometry.ts";
import {
  boxOf,
  marginControl,
  openThreads,
  writeField,
} from "../../harness/actions.ts";
import { expect, test } from "../../harness/fixtures.ts";
import { inPage } from "../../harness/in-page.ts";
import { samplePng } from "../../harness/rings.ts";
import { leafPage, LONG_PAGE } from "../../harness/serve.ts";
import {
  heldFrames,
  openPage,
  panelMenu,
  panelSettled,
  rendered,
  resized,
  rootOverflow,
  scrollSettled,
  tabOnto,
} from "../../harness/waits.ts";
import { pageWidgets, widgetFixture } from "../../harness/widget-fixture.ts";
import { SHADOW_VISUAL_REGISTRY } from "../widgets/helpers.ts";

test.use({ watchShifts: false });

const controlsTheme = inPage<typeof ControlsThemeAndDevice>(
  "tests/in_page/controls_theme_and_device.js",
);
const motionTiming = inPage<{
  readonly motionTime: (property: string) => ReturnType<typeof MotionTiming.motionTime>;
}>("tests/in_page/motion_timing.js");
const renderedWords = inPage<typeof RenderedWords>("tests/in_page/rendered_words.js");
const shownGeometry = inPage<typeof ShownGeometry>("tests/in_page/shown_geometry.js");

function faceOf(locator: Locator) {
  return locator.evaluate((el) => {
    const s = getComputedStyle(el);
    return {
      paddingTop: s.paddingTop,
      paddingLeft: s.paddingLeft,
      height: s.height,
      borderTopWidth: s.borderTopWidth,
      borderTopColor: s.borderTopColor,
      borderTopLeftRadius: s.borderTopLeftRadius,
      backgroundColor: s.backgroundColor,
      color: s.color,
    };
  });
}

function rgbContrast(one: readonly number[], other: readonly number[]): number {
  const luminance = (rgb: readonly number[]) =>
    rgb
      .map((ch) => ch / 255)
      .map((c) => (c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4))
      .reduce((sum, c, i) => sum + c * [0.2126, 0.7152, 0.0722][i]!, 0);
  const [hi, lo] = [luminance(one), luminance(other)].sort((x, y) => y - x);
  return (hi! + 0.05) / (lo! + 0.05);
}

async function contrastOf(
  page: Page,
  selector: string,
  property: "color" | "borderTopColor",
) {
  const [fg, bg] = await page.evaluate(
    ([sel, prop]: readonly [string, "color" | "borderTopColor"]) => {
      const canvas = document.createElement("canvas");
      canvas.width = canvas.height = 1;
      const context = canvas.getContext("2d", { willReadFrequently: true })!;
      const painted = (color: string) => {
        context.fillStyle = color;
        context.fillRect(0, 0, 1, 1);
        return [...context.getImageData(0, 0, 1, 1).data].slice(0, 3);
      };
      const element = document.querySelector(sel)!;
      let ground: Element | null = element;
      while (
        ground &&
        getComputedStyle(ground).backgroundColor === "rgba(0, 0, 0, 0)"
      ) {
        ground = ground.parentElement;
      }
      return [
        painted(getComputedStyle(element)[prop]),
        painted(getComputedStyle(ground!).backgroundColor),
      ] as const;
    },
    [selector, property] as const,
  );
  return rgbContrast(fg, bg);
}

test("type scale follows root font size with whole-pixel badges and ui theme resets body margin", async ({
  page,
  serve,
}) => {
  const readSizes = () =>
    page.evaluate(() => {
      const get = (id: string) => {
        const style = getComputedStyle(document.getElementById(id)!);
        return Number.parseFloat(id === "badge" ? style.inlineSize : style.fontSize);
      };
      return { prose: get("prose"), code: get("code"), badge: get("badge") };
    });

  // Reading theme scale and checkbox keyboard toggle.
  const readingServed = await serve(
    leafPage(
      "Readable controls",
      '<h1>Readable controls</h1><p id="prose">Body words.</p>' +
        '<h4 id="sub">Subheading</h4>' +
        '<pre id="code">const answer = 42;</pre>' +
        '<span id="badge" style="display:inline-block;inline-size:var(--lf-key-badge-size)">A</span>' +
        '<label><input type="checkbox">Include notes</label>',
    ),
  );
  await openPage(page, readingServed.url);
  const before = await readSizes();
  expect(before).toEqual({ prose: 17, code: 13.5, badge: 16 });
  expect(
    await page
      .locator("#sub")
      .evaluate((el) => Number.parseFloat(getComputedStyle(el).fontSize)),
  ).toBeGreaterThanOrEqual(before.prose);
  await page.addStyleTag({ content: ":root { font-size: 20px; }" });
  const after = await readSizes();
  expect(Math.abs(after.prose - before.prose * 1.25)).toBeLessThanOrEqual(1 / 60);
  expect(Math.abs(after.code - before.code * 1.25)).toBeLessThanOrEqual(1 / 60);
  expect(after.badge).toBe(20);
  const choice = page.getByRole("checkbox", { name: "Include notes" });
  await choice.press("Space");
  await expect(choice).toBeChecked();

  // Layoutless UI theme drops UA body margin, yields to `@layer base`, and scales type/badges.
  const uiServed = await serve(
    leafPage(
      "UI controls",
      '<h1>UI controls</h1><p id="prose">Working words.</p>' +
        '<pre id="code"><code>const answer = 42;</code></pre>' +
        '<span id="badge" style="display:inline-block;inline-size:var(--lf-key-badge-size)">B</span>' +
        '<label><input type="checkbox">Include notes</label>',
      { layout: null },
    ),
    { packages: ["ui"], reading: false },
  );
  await openPage(page, uiServed.url);
  const margins = () =>
    page.evaluate(() => {
      const s = getComputedStyle(document.body);
      return [s.marginTop, s.marginRight, s.marginBottom, s.marginLeft];
    });
  expect(await margins()).toEqual(["0px", "0px", "0px", "0px"]);
  expect((await page.locator("main").boundingBox())?.x).toBe(0);
  const uiBefore = await readSizes();
  expect(uiBefore).toEqual({ prose: 14, code: 13, badge: 16 });
  await page.addStyleTag({
    content: ":root { font-size: 20px; } @layer base { body { margin: 12px; } }",
  });
  expect(await margins()).toEqual(["12px", "12px", "12px", "12px"]);
  const uiAfter = await readSizes();
  expect(uiAfter.prose).toBe(uiBefore.prose * 1.25);
  expect(uiAfter.code).toBe(uiBefore.code * 1.25);
  expect(uiAfter.badge).toBe(20);
  const uiChoice = page.getByRole("checkbox", { name: "Include notes" });
  await uiChoice.press("Space");
  await expect(uiChoice).toBeChecked();
});

for (const touch of [false, true]) {
  test(`native choices keep small marks in label-sized targets (${touch ? "touch" : "mouse"})`, async ({
    browser,
    serve,
  }) => {
    const served = await serve(
      leafPage(
        "Preview settings",
        '<h1>Preview settings</h1><div role="group" aria-labelledby="detail">' +
          '<span id="detail">Detail</span>' +
          '<label><input type="radio" name="detail" value="summary" checked><span>Summary</span></label>' +
          '<label><input type="radio" name="detail" value="full"><span>Full detail</span></label></div>' +
          '<label id="notes"><span>Include notes</span><input type="checkbox" name="notes"></label>' +
          '<div id="rich"><label><input type="checkbox" name="hq">' +
          "Use <strong>high quality</strong> for every image in this report</label></div>" +
          '<div id="grid-choices"><label id="grid-choice">' +
          '<input type="radio" name="grid-pick" value="a" checked>Alpha</label>' +
          '<label id="grid-choice-tall"><input type="radio" name="grid-pick" value="b">' +
          "Beta with enough words to wrap across multiple lines so its sibling stretches</label></div>" +
          '<label id="pill"><input type="radio" name="pill" value="day" checked>Day</label>',
        {
          head: `<style>
            #rich { inline-size: 12em; }
            #notes { display: flex; justify-content: space-between; }
            #notes input { margin: 0; }
            #grid-choices { display: grid; grid-template-columns: repeat(2, 220px); }
            #pill { padding: 4px 12px; }
          </style>`,
        },
      ),
    );
    const context = await browser.newContext({ hasTouch: touch });
    const page = await openPage(await context.newPage(), served.url);

    const full = page.getByRole("radio", { name: "Full detail" });
    const face = page.locator("label").filter({ has: full });
    const before = await face.boundingBox();
    const words = face.getByText("Full detail");
    if (touch) await words.tap();
    else await words.click();
    await expect(full).toBeChecked();
    expect(await face.boundingBox()).toEqual(before);

    const baselines = await page
      .getByRole("group", { name: "Detail" })
      .evaluate((group) =>
        window.lfUnwatched(() =>
          [...group.querySelectorAll("span")].map((span) => {
            const marker = span.appendChild(document.createElement("i"));
            marker.style.display = "inline-block";
            const top = marker.getBoundingClientRect().top;
            marker.remove();
            return top;
          }),
        ),
      );
    expect(Math.max(...baselines) - Math.min(...baselines)).toBeLessThan(0.5);

    const [markLeft, continuationLeft] = await page
      .locator("#rich label")
      .evaluate((label) => {
        const range = document.createRange();
        range.selectNodeContents(label.lastChild!);
        const lines = range.getClientRects();
        return [
          label.querySelector("input")!.getBoundingClientRect().left,
          lines[lines.length - 1]!.left,
        ] as const;
      });
    expect(continuationLeft).toBe(markLeft);

    await full.press("ArrowLeft");
    const summary = page.getByRole("radio", { name: "Summary", exact: true });
    await expect(summary).toBeChecked();
    await expect(summary).toBeFocused();
    expect(await face.boundingBox()).toEqual(before);
    expect(
      await page
        .locator("label")
        .filter({ has: summary })
        .evaluate((el) => getComputedStyle(el).outlineStyle),
    ).toBe("solid");

    const [leftInset, rightInset] = await page.locator("#notes").evaluate((label) => {
      const box = label.getBoundingClientRect();
      return [
        label.firstElementChild!.getBoundingClientRect().left - box.left,
        box.right - label.lastElementChild!.getBoundingClientRect().right,
      ] as const;
    });
    expect(leftInset).toBe(rightInset);

    const notesWords = page.getByText("Include notes", { exact: true });
    if (touch) await notesWords.tap();
    else await notesWords.click();
    await expect(page.getByRole("checkbox", { name: "Include notes" })).toBeChecked();

    const readings = await page.locator("main label:not(#pill)").evaluateAll((labels) =>
      labels.map((label) => {
        const style = getComputedStyle(label);
        const box = label.getBoundingClientRect();
        const mark = label.querySelector("input")!.getBoundingClientRect();
        return {
          height: box.height,
          floor: Number.parseFloat(style.getPropertyValue("--lf-target-min")),
          mark: mark.height,
          border: style.borderStyle,
          background: style.backgroundColor,
        };
      }),
    );
    for (const r of readings) {
      expect(r.height).toBeGreaterThanOrEqual(r.floor - 0.5);
      expect(r.mark).toBeLessThan(r.floor);
      expect(r.border).toBe("none");
      expect(r.background).toBe("rgba(0, 0, 0, 0)");
    }

    for (const label of [face, page.locator("#pill")]) {
      const centered = await label.evaluate((el) => {
        const box = el.getBoundingClientRect();
        const mark = el.querySelector("input")!.getBoundingClientRect();
        return Math.abs((mark.top + mark.bottom) / 2 - (box.top + box.bottom) / 2);
      });
      expect(centered).toBeLessThanOrEqual(1.5);
    }

    const gridChoice = await page.locator("#grid-choices").evaluate((grid) => {
      const short = grid.querySelector("#grid-choice")!;
      const tall = grid.querySelector("#grid-choice-tall")!;
      const shortBox = short.getBoundingClientRect();
      return {
        justifySelf: getComputedStyle(short).justifySelf,
        width: shortBox.width,
        shortHeight: shortBox.height,
        shortMarkTop: short.querySelector("input")!.getBoundingClientRect().top,
        tallMarkTop: tall.querySelector("input")!.getBoundingClientRect().top,
      };
    });
    expect(gridChoice.justifySelf).toBe("auto");
    expect(Math.abs(gridChoice.width - 220)).toBeLessThanOrEqual(0.5);
    expect(gridChoice.shortHeight).toBeGreaterThan(before!.height + 10);
    expect(
      Math.abs(gridChoice.shortMarkTop - gridChoice.tallMarkTop),
    ).toBeLessThanOrEqual(0.5);
  });
}

test("a forced palette still marks a suggestion's new words until it is decided", async ({
  page,
  serve,
}) => {
  const served = await serve(
    leafPage(
      "Edits",
      "<h1>Edits</h1>" +
        '<p>Doors open at <lf-suggestion id="phrase"><lf-old>nine</lf-old><lf-new>ten</lf-new></lf-suggestion>.</p>' +
        '<lf-suggestion id="block"><lf-old><p>Before</p></lf-old><lf-new><p>After</p></lf-new></lf-suggestion>',
    ),
  );
  await openPage(page, served.url);
  await page.emulateMedia({ forcedColors: "active" });
  const phrase = page.locator("#phrase lf-new");
  await expect(phrase).toHaveCSS("border-bottom-style", "solid");
  await expect(page.locator("#block lf-new")).toHaveCSS("outline-style", "solid");

  await marginControl(page, "suggestion:phrase", "accept").click();
  await expect(phrase).toHaveCSS("border-bottom-style", "none");
});

test("stylesheet motion inputs drive CSS and Web Animations and collapse cleanly under reduced motion", async ({
  browser,
  serve,
}) => {
  const served = await serve(
    leafPage(
      "Motion inputs",
      '<h1>Motion inputs</h1><p id="subject">A visible arrival.</p>' +
        '<lf-suggestion id="edit"><lf-old><p>Before</p></lf-old>' +
        "<lf-new><p>After</p></lf-new></lf-suggestion>",
      {
        head: `<style>:root {
          --lf-motion-flash: calc(.7s + 30ms);
          --lf-motion-fold: 170ms;
          --lf-motion-agent-arrival: .91s;
        }</style>`,
      },
    ),
  );
  const context = await browser.newContext({ reducedMotion: "no-preference" });
  const page = await openPage(await context.newPage(), served.url);

  const css = await page.evaluate(() => {
    const chrome = document.querySelector(".lf-chrome")!;
    const arrival = document.createElement("button");
    arrival.className = "lf-margin-face";
    arrival.dataset["lfAgentArrival"] = "1";
    chrome.append(arrival);
    const cssArrival = getComputedStyle(arrival).animationDuration;
    const cssFold = [
      ...new Set(
        getComputedStyle(document.querySelector("lf-old")!).transitionDuration.split(
          ", ",
        ),
      ),
    ].join(", ");
    arrival.remove();
    return { cssArrival, cssFold };
  });
  expect(css).toEqual({ cssArrival: "0.91s", cssFold: "0.17s" });
  expect(await controlsTheme.call("flashDuration", page.locator("#subject"))).toBe(730);
  expect(await motionTiming.call("motionTime", page, "--lf-motion-fold")).toBe(170);
  expect(await motionTiming.call("motionTime", page, "--lf-motion-agent-arrival")).toBe(
    910,
  );

  await page.emulateMedia({ reducedMotion: "reduce" });
  const reduced = await page.evaluate(() => {
    const chrome = document.querySelector(".lf-chrome")!;
    const style = document.createElement("style");
    style.textContent =
      ".lf-chrome details::details-content { transition: block-size 1s ease; }";
    document.head.append(style);
    const arrival = document.createElement("button");
    arrival.className = "lf-margin-face";
    arrival.dataset["lfAgentArrival"] = "1";
    const busy = document.createElement("button");
    busy.setAttribute("aria-busy", "true");
    const fold = document.createElement("details");
    fold.innerHTML = "<summary>More</summary><p>Body</p>";
    chrome.append(arrival, busy, fold);
    const arrivalStyle = getComputedStyle(arrival);
    const busyStyle = getComputedStyle(busy);
    const foldTransition = getComputedStyle(
      fold,
      "::details-content",
    ).transitionProperty;
    const out = {
      name: arrivalStyle.animationName,
      duration: Number.parseFloat(arrivalStyle.animationDuration),
      busyDelay: busyStyle.animationDelay,
      foldTransition,
    };
    arrival.remove();
    busy.remove();
    fold.remove();
    style.remove();
    return out;
  });
  expect(reduced.name).not.toBe("none");
  expect(reduced.duration).toBeGreaterThan(0);
  expect(reduced.duration).toBeLessThanOrEqual(0.001);
  expect(reduced.busyDelay).toBe("0.2s");
  expect(reduced.foldTransition).toBe("none");
});

test(
  "reading step and thread walk glide across frames unless reduced motion is set",
  { tag: "@firefox" },
  async ({ browser, serve }) => {
    const served = await serve(LONG_PAGE);
    await served.postEvent({
      kind: "comment",
      revision: 1,
      text: "Check this paragraph.",
      anchor: { element: "p41", quote: "Paragraph 41." },
    });

    for (const key of ["d", "t"] as const) {
      const page = await openPage(await browser.newPage(), served.url);
      const passing = await heldFrames(page, async (step) => {
        await page.keyboard.press(key);
        await step(4);
        return page.evaluate(() => scrollY);
      });
      await scrollSettled(page);
      const landing = await page.evaluate(() => scrollY);
      expect(passing, key).toBeGreaterThan(0);
      expect(passing, key).toBeLessThan(landing);
      await page.context().close();

      const still = await openPage(await browser.newPage(), served.url);
      await still.emulateMedia({ reducedMotion: "reduce" });
      await heldFrames(still, async () => {
        await still.keyboard.press(key);
        const instant = await still.evaluate(() => scrollY);
        expect(Math.abs(instant - landing), key).toBeLessThanOrEqual(1);
      });
      await still.context().close();
    }
  },
);

test("coarse-pointer panel lists give 44px touch targets", async ({
  browser,
  serve,
}) => {
  const served = await serve(LONG_PAGE, { comments: 1 });
  const context = await browser.newContext({
    viewport: { width: 390, height: 844 },
    hasTouch: true,
  });
  const page = await openPage(await context.newPage(), served.url);
  expect(await page.evaluate(() => matchMedia("(pointer: coarse)").matches)).toBe(true);

  const expectHumane = async (locator: Locator, what: string) => {
    const count = await locator.count();
    expect(count, `no ${what} to aim at`).toBeGreaterThanOrEqual(1);
    for (let i = 0; i < count; i += 1) {
      const box = await locator.nth(i).boundingBox();
      expect(box, what).not.toBeNull();
      expect(box!.width, `${what} width`).toBeGreaterThanOrEqual(43.9);
      expect(box!.height, `${what} height`).toBeGreaterThanOrEqual(43.9);
    }
  };

  await openThreads(page);
  await expectHumane(page.locator(".lf-fp-thread:visible"), "Threads row");
  await page.locator(".lf-fp-close").tap();
  await panelSettled(page, false);
  const menu = await panelMenu(page);
  await expectHumane(menu.locator(".lf-fp-item:visible"), "menu row");
});

test("unbreakable tokens wrap within phone boxes and lists keep semantic markers over resets", async ({
  page,
  serve,
}) => {
  const served = await serve(
    leafPage(
      "Phone wrapping and markers",
      `<h1 id="h">Nothing to break on</h1>
<div class="cells" id="numbers">
  <dl id="m-token" class="lf-stat"><dt>Bucket key</dt><dd><strong>a_very_long_unbroken_identifier</strong></dd></dl>
</div>
<p id="p-token">The one it fails on is
gateway_middleware_authentication_token_bucket_refill_strategy.py, every time.</p>
<ol id="upper" type="A"><li>One</li></ol>
<ol id="lower" type="a"><li>One</li></ol>
<ol id="roman" type="i"><li>One</li></ol>
<ol id="plain" class="cleared"><li>One</li></ol>
<ul id="outer" class="cleared"><li>One<ul id="inner"><li>Two</li></ul></li></ul>`,
      {
        head:
          "<style>.cells { display: grid; grid-template-columns: repeat(auto-fit, minmax(12rem, 1fr)); gap: 1rem; }" +
          " @layer reset { .cleared { list-style: none } }</style>",
      },
    ),
  );
  await openPage(page, served.url);
  await resized(page, 420, 900);

  const overhang = (id: string) =>
    page.evaluate((targetId: string) => {
      const el = document.getElementById(targetId)!;
      const range = document.createRange();
      range.selectNodeContents(el);
      const style = getComputedStyle(el);
      return (
        range.getBoundingClientRect().right -
        (el.getBoundingClientRect().right - Number.parseFloat(style.paddingRight))
      );
    }, id);
  expect(await overhang("m-token")).toBeLessThanOrEqual(0);
  expect(await overhang("p-token")).toBeLessThanOrEqual(0);

  const markers = await page.evaluate(() =>
    Object.fromEntries(
      [...document.querySelectorAll("main :is(ol, ul)")].map((list) => [
        list.id,
        getComputedStyle(list).listStyleType,
      ]),
    ),
  );
  expect(markers).toEqual({
    upper: "upper-alpha",
    lower: "lower-alpha",
    roman: "lower-roman",
    plain: "decimal",
    outer: "disc",
    inner: "circle",
  });
});

test("code blocks wrap long lines cleanly across layouts without root overflow", async ({
  page,
  serve,
}) => {
  const long = "const result = await fetchEverything({ retries: 3, timeout: 5000 });";
  const served = await serve(
    leafPage(
      "Code blocks and their holders",
      `<h1>Code blocks and their holders</h1>
<pre id="long"><code>${long} ${long}</code></pre>
<div class="row"><pre id="start"><code>npm start</code></pre><pre id="serve"><code>uv run serve</code></pre></div>
<div class="tracks"><pre id="tracked"><code>make release</code></pre><p>From the root.</p></div>
<div class="row"><div><h2>Run</h2><pre id="labeled"><code>retry(times=5, backoff=2)</code></pre></div></div>
<div class="fitted"><h2>Run</h2><pre id="fitted"><code>uv run leaf-dev probe --state reading</code></pre></div>
<table><thead><tr><th>Run</th><th>What it does</th></tr></thead><tbody>
<tr><td><pre id="celled"><code>uv run pytest -k squeeze</code></pre></td><td>Runs the squeeze tests.</td></tr>
</tbody></table>
<pre id="kept" style="white-space: pre"><code>${long} ${long}</code></pre>`,
      {
        head:
          "<style>.row { display: flex; gap: 16px; }" +
          " .tracks { display: grid; grid-template-columns: auto 1fr; gap: 16px; }" +
          " .fitted { width: fit-content; }</style>",
      },
    ),
  );
  await openPage(page, served.url);

  const readBlock = (id: string) =>
    page.locator(`#${id}`).evaluate((pre) => {
      const style = getComputedStyle(pre);
      const rows: DOMRect[] = [];
      const words = document.createTreeWalker(pre, NodeFilter.SHOW_TEXT);
      for (let node = words.nextNode(); node; node = words.nextNode()) {
        const range = document.createRange();
        range.selectNodeContents(node);
        rows.push(...[...range.getClientRects()].filter((r) => r.width > 1));
      }
      const tops = [...new Set(rows.map((r) => Math.round(r.top)))];
      const second = rows.find((r) => Math.round(r.top) === tops[1]);
      return {
        scrolls: pre.scrollWidth - pre.clientWidth,
        rows: tops.length,
        hang: second ? second.left - rows[0]!.left : 0,
        inside:
          pre.clientWidth -
          Number.parseFloat(style.paddingLeft) -
          Number.parseFloat(style.paddingRight),
        size: Number.parseFloat(style.fontSize),
      };
    });

  for (const width of [1280, 390] as const) {
    await resized(page, width, 844);
    const ids = ["long", "start", "serve", "tracked", "labeled", "fitted"] as const;
    const blocks = Object.fromEntries(
      await Promise.all(ids.map(async (id) => [id, await readBlock(id)] as const)),
    );
    const celled = await readBlock("celled");
    const kept = await readBlock("kept");
    for (const block of [...Object.values(blocks), celled]) {
      expect(block.scrolls).toBeLessThanOrEqual(1);
    }
    expect(blocks["long"]!.rows).toBeGreaterThan(1);
    expect(blocks["long"]!.hang).toBeGreaterThan(blocks["long"]!.size);
    for (const id of ["start", "serve", "tracked", "labeled", "fitted"] as const) {
      expect(blocks[id]!.rows, `${width}:${id}`).toBe(1);
    }
    expect(celled.inside).toBeGreaterThan(6 * celled.size);
    expect(kept.scrolls).toBeGreaterThan(1);
    expect(kept.rows).toBe(1);
    expect(await rootOverflow(page)).toBeLessThanOrEqual(0);
  }
});

test("wrapped code rows hang past each line's space or tab indent without altering text or selection", async ({
  page,
  serve,
}) => {
  const long =
    "compute(value, retries=3, timeout=5000, backoff=2.5, jitter=True, report=False)";
  const source = `def run(value):\n    return ${long}\n`;
  const served = await serve(
    leafPage(
      "Wrapped rows",
      `<h1>Wrapped rows</h1>
<pre id="code"><code class="language-python">${source}</code></pre>
<pre id="crossed">short <mark>marked
and on</mark> ${long}</pre>
<pre id="tabs"><code>\talpha
        beta
</code></pre>
<pre id="beside"><code class="language-python">print(1)</code>
</pre>
<pre id="narrow-tabs" style="tab-size: 4"><code>\t${long}
</code></pre>`,
    ),
  );
  await openPage(page, served.url);
  await resized(page, 390, 844);

  const lines = page.locator("#code [data-lf-pre-line]");
  await expect(lines).toHaveCount(2);
  const readLine = (locator: Locator) =>
    locator.evaluate((line) => {
      const range = document.createRange();
      range.selectNodeContents(line);
      const rows = [...range.getClientRects()].filter((r) => r.width > 1);
      const tops = [...new Set(rows.map((r) => Math.round(r.top)))];
      const second = rows.find((r) => Math.round(r.top) === tops[1]);
      const one = document.createRange();
      const words = document.createTreeWalker(line, NodeFilter.SHOW_TEXT);
      let text = words.nextNode() as Text | null;
      while (text && !/\S/.test(text.data)) text = words.nextNode() as Text | null;
      const at = text!.data.search(/\S/);
      one.setStart(text!, at);
      one.setEnd(text!, at + 1);
      return {
        rows: tops.length,
        hang: second
          ? (second.left - rows[0]!.left) / one.getBoundingClientRect().width
          : 0,
      };
    });

  const first = await readLine(lines.nth(0));
  const wrapped = await readLine(lines.nth(1));
  expect(first.rows).toBe(1);
  expect(wrapped.rows).toBeGreaterThan(1);
  expect(Math.abs(wrapped.hang - 6)).toBeLessThanOrEqual(0.1);

  expect(
    await page.locator("#code").evaluate((pre) => {
      const selection = getSelection()!;
      selection.selectAllChildren(pre);
      return [pre.textContent, selection.toString().replace(/\n?$/, "\n")];
    }),
  ).toEqual([source, source]);

  expect(
    await page.locator("#tabs").evaluate((pre) => {
      const starts: number[] = [];
      const words = document.createTreeWalker(pre, NodeFilter.SHOW_TEXT);
      for (
        let node = words.nextNode() as Text | null;
        node;
        node = words.nextNode() as Text | null
      ) {
        const at = node.data.search(/[a-z]/);
        if (at < 0) continue;
        const range = document.createRange();
        range.setStart(node, at);
        range.setEnd(node, at + 1);
        starts.push(Math.round(range.getBoundingClientRect().left));
      }
      return starts.length === 2 && starts[0] === starts[1];
    }),
  ).toBe(true);

  const narrow = await readLine(page.locator("#narrow-tabs [data-lf-pre-line]"));
  expect(Math.abs(narrow.hang - 6)).toBeLessThanOrEqual(0.1);

  expect(await controlsTheme.call("dressSelectedBlock", page.locator("#code"))).toEqual(
    {
      before: "line\nsecond",
      after: "line\nsecond",
      lines: 2,
    },
  );
  await expect(page.locator("#beside > code")).toHaveAttribute(
    "data-lf-syntax",
    "python",
  );
  await expect(page.locator("#beside [data-lf-pre-line]")).toHaveCount(0);
  const crossed = page.locator("#crossed");
  await expect(crossed.locator("[data-lf-pre-line]")).toHaveCount(0);
  expect(
    await crossed.evaluate((pre) => {
      const range = document.createRange();
      range.selectNodeContents(pre);
      const rows = [...range.getClientRects()].filter((r) => r.width > 1);
      const left = Math.min(...rows.map((r) => r.left));
      return rows.some((r) => r.left - left > 10);
    }),
  ).toBe(true);
});

test("safe-area insets keep panel and Send clear of edges and shade adapts to dark scheme", async ({
  page,
  serve,
}) => {
  const served = await serve(LONG_PAGE);
  await openPage(page, served.url);

  // `--lf-shade` resolves to a different painted ink under dark scheme.
  const paintedShade = () =>
    page.evaluate(() => {
      const probe = document.createElement("div");
      probe.style.color = "var(--lf-shade)";
      document.body.append(probe);
      const ink = getComputedStyle(probe).color;
      probe.remove();
      return ink;
    });
  const lightShade = await paintedShade();
  await page.emulateMedia({ colorScheme: "dark" });
  const darkShade = await paintedShade();
  expect(darkShade.trim()).toBeTruthy();
  expect(darkShade.trim()).not.toBe(lightShade.trim());
  await page.emulateMedia({ colorScheme: "light" });

  // Safe-area insets keep closed/open panel and visible Send inside the viewport insets.
  const insets = { left: 17, right: 31, bottom: 23 };
  await page.evaluate((vals) => {
    const root = document.documentElement.style;
    root.setProperty("--lf-safe-left", `${vals.left}px`);
    root.setProperty("--lf-safe-right", `${vals.right}px`);
    root.setProperty("--lf-inset-bottom", `${vals.bottom}px`);
  }, insets);

  for (const width of [500, 420] as const) {
    await resized(page, width, 700);
    for (const opened of [false, true]) {
      if (opened) await page.locator(".lf-fp-icon").click();
      await panelSettled(page, opened);
      const box = await page.evaluate(() => {
        const r = document.querySelector(".lf-floating-panel")!.getBoundingClientRect();
        return {
          left: r.left,
          right: r.right,
          bottom: r.bottom,
          width: innerWidth,
          height: innerHeight,
        };
      });
      expect(box.bottom).toBeLessThanOrEqual(box.height - insets.bottom);
      expect(box.left).toBeGreaterThanOrEqual(insets.left - 1);
      expect(box.right).toBeLessThanOrEqual(box.width - insets.right + 1);
    }
    await page.locator(".lf-fp-close").click();
    await panelSettled(page, false);
  }

  const commentBox = page.locator('.lf-fp-field leaf-text[name="comment"]');
  await commentBox.click();
  await writeField(commentBox, "Review this page");
  const send = await page.locator(".lf-fp-send:visible").boundingBox();
  expect(send).not.toBeNull();
  expect(send!.x + send!.width).toBeLessThanOrEqual(420 - insets.right + 1);
});

for (const reading of [true, false]) {
  test(`page controls ${reading ? "take Leaf faces under reading theme" : "stay native without a theme"}`, async ({
    page,
    serve,
  }) => {
    const served = await serve(
      leafPage(
        "Own controls",
        '<h1>Own controls</h1><p id="controls"></p>' +
          '<p><button id="own" type="button">Run all</button>' +
          ' <button id="own-submit" type="submit">Generate</button>' +
          ' <button id="own-done" type="submit" aria-pressed="true">Done</button>' +
          ' <label id="own-caption">Name <input id="own-field" type="text"></label>' +
          ' <select id="own-choice"><option>Draft</option></select></p>' +
          '<p><label id="own-direct"><input type="checkbox">Include notes</label>' +
          ' <label id="own-nested"><span><input id="own-mark" type="checkbox">' +
          "</span>Include images</label></p>" +
          '<form id="own-form"><button id="own-implicit">Apply</button>' +
          ' <button id="own-form-btn" type="button">Filter</button>' +
          ' <button id="own-form-cmd" commandfor="own-form" command="--set">Preset</button>' +
          ' <button id="own-form-out" form="">Outside</button></form>',
      ),
      { reading },
    );
    await openPage(page, served.url);
    await controlsTheme.call("addLeafControls", page);
    await controlsTheme.call("addLeafCommits", page);

    for (const [own, leaf] of [
      ["#own", "#press"],
      ["#own-submit", "#commit"],
      ["#own-implicit", "#commit"],
      ["#own-form-btn", "#press"],
      ["#own-form-cmd", "#press"],
      ["#own-form-out", "#press"],
      ["#own-done", "#done"],
      ["#own-field", "#field"],
    ] as const) {
      const drawn = await faceOf(page.locator(own));
      const iconFace = await faceOf(page.locator(leaf));
      if (!reading) {
        expect(drawn.paddingLeft).not.toBe(iconFace.paddingLeft);
      } else {
        expect(drawn).toEqual(iconFace);
      }
    }
    for (const own of ["#own", "#own-submit"] as const) {
      expect(
        await page.locator(own).evaluate((el) => getComputedStyle(el).textAlign),
      ).toBe("center");
    }

    const mark = page.locator("#own-mark");
    if (!reading) {
      expect(await mark.evaluate((el) => getComputedStyle(el).appearance)).toBe("auto");
      return;
    }

    const wordsBox = (selector: string) =>
      page.locator(selector).evaluate((el) => {
        const r = document.createRange();
        r.selectNodeContents(el.firstChild!);
        const box = r.getBoundingClientRect();
        return [box.top, box.height] as const;
      });
    const pressWords = await wordsBox("#own");
    const captionWords = await wordsBox("#own-caption");
    expect(Math.abs(captionWords[0] - pressWords[0])).toBeLessThanOrEqual(0.1);
    expect(Math.abs(captionWords[1] - pressWords[1])).toBeLessThanOrEqual(0.1);

    const buttonBox = (await page.locator("#own").boundingBox())!;
    const selectBox = (await page.locator("#own-choice").boundingBox())!;
    expect(Math.abs(selectBox.y - buttonBox.y)).toBeLessThanOrEqual(0.1);
    expect(Math.abs(selectBox.height - buttonBox.height)).toBeLessThanOrEqual(0.1);

    expect(await mark.evaluate((el) => getComputedStyle(el).appearance)).toBe("none");
    const nested = page.locator("#own-nested");
    const direct = page.locator("#own-direct");
    expect(await nested.evaluate((el) => getComputedStyle(el).paddingLeft)).toBe(
      await direct.evaluate((el) => getComputedStyle(el).paddingLeft),
    );
    await tabOnto(mark);
    await rendered(page);
    expect(await nested.evaluate((el) => getComputedStyle(el).outlineStyle)).toBe(
      "solid",
    );
    expect(await mark.evaluate((el) => getComputedStyle(el).outlineStyle)).toBe("none");
  });
}

test("shadow tree elements keep widget faces while markdown bodies and slots take the page face", async ({
  page,
  serve,
}) => {
  const served = await serve(
    leafPage(
      "Slotted",
      '<h1>Slotted</h1><p><button id="own" type="button">Run</button></p>' +
        '<lf-test-shadow-visual id="tree"></lf-test-shadow-visual>',
    ),
    {
      files: pageWidgets(SHADOW_VISUAL_REGISTRY, {
        "lf-test-shadow-visual.js": widgetFixture("shadow-visual"),
      }),
      reading: true,
    },
  );
  await openPage(page, served.url);
  const tree = page.locator("#tree");
  const frame = await tree.evaluate((host) => {
    const root = host.shadowRoot!;
    const makeBtn = (id: string) =>
      Object.assign(document.createElement("button"), {
        id,
        type: "button",
        textContent: "Run",
      });
    const span = document.createElement("span");
    span.append(makeBtn("nested"));
    const body = Object.assign(document.createElement("div"), {
      className: "lf-markdown-body",
    });
    body.append(makeBtn("drawn"));
    const disclosure = document.createElement("details");
    root.append(makeBtn("top"), span, body, disclosure, document.createElement("slot"));
    host.append(
      Object.assign(document.createElement("code"), { id: "code", textContent: "a/b" }),
    );
    return getComputedStyle(disclosure).getPropertyValue("--lf-block-frame").trim();
  });
  const stripHeight = ({ height: _h, ...rest }: Awaited<ReturnType<typeof faceOf>>) =>
    rest;
  const own = stripHeight(await faceOf(page.locator("#own")));
  const top = stripHeight(await faceOf(tree.locator("#top")));
  const nested = stripHeight(await faceOf(tree.locator("#nested")));
  const drawn = stripHeight(await faceOf(tree.locator("#drawn")));
  expect(top).toEqual(nested);
  expect(top.paddingLeft).not.toBe(own.paddingLeft);
  expect(drawn).toEqual(own);
  expect(["", "0"]).toContain(frame);
  expect(
    await page.locator("#code").evaluate((el) => getComputedStyle(el).overflowWrap),
  ).toBe("anywhere");
});

test("the panel keeps its edge over a page whose theme has no shadows", async ({
  page,
  serve,
}) => {
  const served = await serve(
    leafPage("Flat", "<h1>Flat</h1>", {
      head: `<style>
        :root, [part~="panel"] { --lf-paper: #fff; --lf-raise-1: none; --lf-raise-2: none; }
        body { background: #fff; }
      </style>`,
    }),
  );
  await openPage(page, served.url);
  const card = await boxOf(page.locator(".lf-fp-card"));
  const beside = card.x + card.width / 2;
  const { pixels } = await samplePng(page, await page.screenshot(), [
    [beside, card.y - 8],
    [beside, card.y - 1],
  ]);
  const [ground, edge] = pixels;
  expect(ground).toEqual([255, 255, 255]);
  expect(Math.max(...edge!)).toBeLessThan(220);
});

test("custom --lf-paper and --lf-ink recolor canvas and Leaf controls with and without reading theme", async ({
  page,
  serve,
}) => {
  for (const reading of [true, false]) {
    const served = await serve(
      leafPage("Night shift", '<h1>Night shift</h1><p id="controls"></p>', {
        head: "<style>:root { color-scheme: dark; --lf-paper: #101828; --lf-ink: #e2e8f0; }</style>",
      }),
      { reading },
    );
    await openPage(page, served.url);
    await controlsTheme.call("addLeafControls", page);
    expect(
      await page.evaluate(
        () => getComputedStyle(document.documentElement).backgroundColor,
      ),
    ).toBe("rgb(16, 24, 40)");
    expect(await contrastOf(page, "#press", "color")).toBeGreaterThanOrEqual(4.5);
    expect(await contrastOf(page, "#field", "borderTopColor")).toBeGreaterThanOrEqual(
      1.3,
    );
  }
});

test("body padding reset preserves safe-area head room without overflow or sticky double-counting", async ({
  page,
  serve,
}) => {
  const workspaceServed = await serve(
    leafPage(
      "Safe top",
      '<header><h1 id="title">Safe top</h1></header>' +
        '<div id="body"><p>Workspace body.</p></div>',
      {
        layout: "workspace",
        head: "<style>:root:root { --lf-safe-top: 40px; } body { margin: 0; padding: 0; }</style>",
      },
    ),
    { reading: false },
  );
  await openPage(page, workspaceServed.url);
  await resized(page, 1000, 600);
  const read = await page.evaluate(() => {
    const html = document.documentElement;
    const body = document.body.getBoundingClientRect();
    const main = document.querySelector("main")!.getBoundingClientRect();
    return {
      htmlPadTop: Number.parseFloat(getComputedStyle(html).paddingTop),
      bodyTop: Math.round(body.top),
      bodyBottom: Math.round(body.bottom),
      mainTop: Math.round(main.top),
      mainBottom: Math.round(main.bottom),
      scrollOverflow: html.scrollHeight - html.clientHeight,
    };
  });
  expect(read).toEqual({
    htmlPadTop: 40,
    bodyTop: 40,
    bodyBottom: 600,
    mainTop: 40,
    mainBottom: 600,
    scrollOverflow: 0,
  });

  const stickyServed = await serve(
    leafPage(
      "Safe top sticky",
      '<section style="--lf-top: calc(var(--lf-safe-top) + 36px)">' +
        '<h2 id="head" style="position: sticky; top: var(--lf-safe-top); height: 36px; margin: 0">Head</h2>' +
        '<p id="target">Target.</p>' +
        '<p style="height: 80px">Filler.</p>'.repeat(25) +
        "</section>",
      {
        head: "<style>:root:root { --lf-safe-top: 40px; } body { margin: 0; padding: 0; }</style>",
      },
    ),
    { reading: false },
  );
  await openPage(page, stickyServed.url);
  await resized(page, 1000, 600);
  await page.evaluate(() => window.scrollTo(0, 400));
  await rendered(page);
  expect({
    headTop: Math.round((await page.locator("#head").boundingBox())!.y),
    bandTop: Math.round(
      (await shownGeometry.call("visibleBandTop", page.locator("#target")))!,
    ),
  }).toEqual({ headTop: 40, bandTop: 76 });
});

const CODE_SURFACES = leafPage(
  "Code surfaces",
  `<h1>Code surfaces</h1>
<lf-code id="code" highlight="2"><pre><code class="language-python">def route(weather):
    return "terrace" if weather == "rain" else "courtyard"
</code></pre><lf-note at="1">Rain moves the party under cover.</lf-note></lf-code>
<pre id="plain"><code class="language-python">limit = 2  # doubled</code></pre>
<div style="color-scheme: dark"><pre id="panelled"><code>limit = 3</code></pre></div>
<lf-text-document id="doc" label="change.diff" class="language-diff"><pre>@@ -1,2 +1,2 @@
-limit = 1
+limit = 2
</pre></lf-text-document>
<lf-text-document id="notes" label="notes.md" preview="markdown"><pre># Rollout

The canary runs for a day.
</pre></lf-text-document>
<lf-diff id="patch" view="patch"><pre>diff --git a/x.py b/x.py
--- a/x.py
+++ b/x.py
@@ -1,1 +1,1 @@
-A = 1
+A = 2
</pre><lf-diff-note id="patch-note" file="x.py" side="new" at="1">The new value doubles it.</lf-diff-note></lf-diff>`,
);

function readCodeContrast(page: Page) {
  return page.evaluate(() => {
    const cx = document
      .createElement("canvas")
      .getContext("2d", { willReadFrequently: true })!;
    const paint = (layers: readonly string[]) => {
      for (const color of ["white", ...layers]) {
        cx.fillStyle = color;
        cx.fillRect(0, 0, 1, 1);
      }
      return [...cx.getImageData(0, 0, 1, 1).data.slice(0, 3)];
    };
    const luminance = (rgb: readonly number[]) =>
      rgb
        .map((raw) => {
          const c = raw / 255;
          return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
        })
        .reduce((sum, c, i) => sum + c * [0.2126, 0.7152, 0.0722][i]!, 0);
    const grounds = (element: Element): string[] => {
      const ground: string[] = [];
      for (let at: Element | null = element; at;) {
        ground.unshift(getComputedStyle(at).backgroundColor);
        const root = at.getRootNode();
        at =
          at.assignedSlot ??
          at.parentElement ??
          (root instanceof ShadowRoot ? root.host : null);
      }
      return ground;
    };
    const contrast = (
      element: Element,
      opts?: { pseudo?: string; card?: string; ink?: string },
    ) => {
      const ground = grounds(element);
      if (opts?.card) ground.push(getComputedStyle(element, opts.card).backgroundColor);
      const [a, b] = [
        paint([...ground, opts?.ink ?? getComputedStyle(element, opts?.pseudo).color]),
        paint(ground),
      ].map(luminance);
      return (
        Math.round(((Math.max(a!, b!) + 0.05) / (Math.min(a!, b!) + 0.05)) * 100) / 100
      );
    };
    const token = (element: Element, name: string) => {
      const probe = element.appendChild(document.createElement("span"));
      probe.style.color = `var(${name})`;
      const color = getComputedStyle(probe).color;
      probe.remove();
      return color;
    };
    const code = document.querySelector("#code")!;
    const diff = document.querySelector("#patch")!;
    const row = document.querySelector("#doc .lf-text-document-run > *")!;
    const readings: [string, number][] = [
      ...[...code.querySelectorAll<HTMLElement>(".lf-code-line")].map(
        (line): [string, number] => [
          `code line ${line.dataset["lfLine"]}'s number`,
          contrast(line, { pseudo: "::before" }),
        ],
      ),
      ["the highlighted line", contrast(code.querySelector("[data-lf-highlighted]")!)],
      [
        "the code note",
        contrast(document.querySelector("#code .lf-code-note")!, { card: "::before" }),
      ],
      ["the document caption", contrast(document.querySelector("#doc figcaption")!)],
      ["a document line's number", contrast(row, { pseudo: "::before" })],
      ["an added document line", contrast(row, { ink: token(row, "--lf-ok-ink") })],
      [
        "a removed document line",
        contrast(row, { ink: token(row, "--lf-danger-ink") }),
      ],
      ...[...diff.querySelectorAll(".lf-diff-line-number")].map(
        (num): [string, number] => [`diff number ${num.textContent}`, contrast(num)],
      ),
      ...[...diff.querySelectorAll<HTMLElement>('[data-line-type^="change-"]')].map(
        (line): [string, number] => [
          `${line.dataset["lineType"]} sign`,
          contrast(line, { pseudo: "::before" }),
        ],
      ),
      ...[...diff.querySelectorAll(".lf-diff-additions, .lf-diff-deletions")].map(
        (count): [string, number] => [count.className, contrast(count)],
      ),
      [
        "the diff note",
        contrast(document.querySelector("#patch .lf-code-note")!, { card: "::before" }),
      ],
    ];
    const canvases = Object.fromEntries(
      (
        [
          ["plain", document.querySelector("#plain")!],
          ["lf-code", code.querySelector(".lf-code-source")!],
          ["listing", document.querySelector("#doc .lf-text-document-listing > pre")!],
          [
            "source tab",
            document.querySelector("#notes lf-tab:has(> .lf-text-document-listing)")!,
          ],
          ["diff rows", diff.querySelector(".lf-diff-file > details")!],
        ] as const
      ).map(([name, el]) => [
        name,
        luminance(paint([getComputedStyle(el).backgroundColor])),
      ]),
    );
    const copies = Object.fromEntries(
      (
        [
          ["hovered", document.querySelector(".lf-block-controls .lf-code-copy")!],
          ["lf-code", code.querySelector('.lf-code-bar [aria-label="Copy code"]')!],
        ] as const
      ).map(([name, el]) => [name, luminance(paint(grounds(el)))]),
    );
    return {
      canvases,
      copies,
      panelled: luminance(
        paint([getComputedStyle(document.querySelector("#panelled")!).backgroundColor]),
      ),
      read: readings.length,
      unread: readings.filter(([, ratio]) => ratio < 4.5),
    };
  });
}

test(
  "a theme draws every code surface in its named scheme with readable contrast",
  { tag: "@firefox" },
  async ({ page, serve }) => {
    const served = await serve(CODE_SURFACES);
    await openPage(page, served.url);

    await page.locator("#panelled").hover();
    await rendered(page);
    const panelledCopy = (await readCodeContrast(page)).copies["hovered"]!;
    expect(panelledCopy).toBeLessThan(0.1);

    await page.locator("#plain").hover();
    await rendered(page);
    const light = await readCodeContrast(page);
    expect(light.read).toBeGreaterThanOrEqual(15);
    for (const [name, lum] of Object.entries(light.canvases)) {
      expect(lum, `light canvas ${name}`).toBeGreaterThan(0.9);
    }
    expect(light.unread).toEqual([]);
    expect(light.panelled).toBeLessThan(0.05);

    await page.evaluate(() =>
      document.documentElement.style.setProperty("--lf-code-scheme", "dark"),
    );
    await page.locator("h1").first().hover();
    await page.locator("#plain").hover();
    await rendered(page);
    const dark = await readCodeContrast(page);
    for (const [name, lum] of Object.entries(dark.canvases)) {
      expect(lum, `dark canvas ${name}`).toBeLessThan(0.05);
    }
    expect(dark.unread).toEqual([]);
    for (const [name, lum] of Object.entries(dark.copies)) {
      expect(lum, `dark copy ${name}`).toBeLessThan(0.1);
    }

    const unreadSyntax = await renderedWords.call("unreadSyntax", page);
    expect(unreadSyntax).toEqual([]);
  },
);

test("stacked authored disclosures give 44px touch targets with vertically centered summaries", async ({
  browser,
  serve,
}) => {
  const served = await serve(
    leafPage(
      "Disclosures",
      `<h1>Disclosures</h1>
<details id="first"><summary>What the log says</summary><p>Nothing.</p></details>
<details id="second"><summary>What the drawing says</summary><p>Little.</p></details>`,
    ),
  );
  const context = await browser.newContext({
    viewport: { width: 390, height: 844 },
    hasTouch: true,
  });
  const page = await openPage(await context.newPage(), served.url);
  expect(await page.evaluate(() => matchMedia("(pointer: coarse)").matches)).toBe(true);
  for (const name of ["first", "second"] as const) {
    const geometry = await page.locator(`#${name} > summary`).evaluate((summary) => {
      const box = summary.getBoundingClientRect();
      const range = document.createRange();
      range.selectNodeContents(summary);
      const words = range.getBoundingClientRect();
      return {
        height: box.height,
        centerOffset: words.y + words.height / 2 - (box.y + box.height / 2),
      };
    });
    expect(geometry.height, `#${name} summary height`).toBeGreaterThanOrEqual(43.9);
    expect(
      Math.abs(geometry.centerOffset),
      `#${name} summary vertical centering`,
    ).toBeLessThanOrEqual(1);
  }
});

test("a finger on the edge of a page's own radio picks it", async ({
  browser,
  serve,
}) => {
  const served = await serve(
    leafPage(
      "Quiz",
      '<h1>Quiz</h1><fieldset class="lf-radio-group"><legend>Tone</legend>' +
        '<label id="warm"><input type="radio" name="tone"> Warm</label>' +
        '<label id="cool"><input type="radio" name="tone"> Cool</label></fieldset>',
    ),
  );
  const context = await browser.newContext({
    viewport: { width: 390, height: 844 },
    hasTouch: true,
  });
  const page = await openPage(await context.newPage(), served.url);
  const { x, y, width, height } = await boxOf(page.locator("#cool"));
  const radio = page.getByRole("radio", { name: "Cool" });
  for (const at of [y + 1, y + height - 1, y + height + 2]) {
    await page.getByRole("radio", { name: "Warm" }).check({ force: true });
    await page.touchscreen.tap(x + width / 2, at);
    await expect(radio, `tapped at ${at - y} of ${height}`).toBeChecked();
  }
});

for (const theme of ["ui", "reading"] as const)
  test(`a page's own text box wears the field's border (${theme})`, async ({
    page,
    serve,
  }) => {
    const served = await serve(
      leafPage(
        "Notes",
        '<h1>Notes</h1><input id="line"><textarea id="box"></textarea>',
      ),
      { reading: theme === "reading", packages: [theme, "default"] },
    );
    await openPage(page, served.url);
    const face = (id: string) =>
      page.locator(id).evaluate((field) => {
        const { borderTop, borderRadius, backgroundColor } = getComputedStyle(field);
        return [borderTop, borderRadius, backgroundColor];
      });
    expect(await face("#box")).toEqual(await face("#line"));
  });

const TAILWIND_BASE_RESET =
  "@layer base { *, ::before, ::after { margin: 0; padding: 0; border: 0 solid; }" +
  " button, input { background: transparent; border-radius: 0; font: inherit;" +
  " color: inherit; } }";

test("a page's reset leaves Leaf's controls their faces", async ({ page, serve }) => {
  const body =
    '<h1>Retention</h1><p id="own">Words.</p><p id="controls"></p>' +
    '<lf-group id="window-q" label="How long?">' +
    '<lf-options id="window"><lf-option id="short" label="30 days"><strong>30 days</strong> ' +
    'In budget.</lf-option><lf-option id="long" label="90 days"><strong>90 days</strong> ' +
    "Covers the hold.</lf-option></lf-options></lf-group>";
  const readFaces = () =>
    page.evaluate(() =>
      Object.fromEntries(
        ["press", "field", "window", "short"].map((id) => {
          const style = getComputedStyle(document.getElementById(id)!);
          return [
            id,
            [
              style.paddingTop,
              style.paddingLeft,
              style.borderTopWidth,
              style.borderTopLeftRadius,
              style.backgroundColor,
              style.fontFamily,
            ],
          ];
        }),
      ),
    );

  const plainServed = await serve(leafPage("Retention", body), { reading: false });
  await openPage(page, plainServed.url);
  await controlsTheme.call("addLeafControls", page);
  const expected = await readFaces();
  expect(expected["press"]![0]).not.toBe("0px");
  expect(expected["short"]![2]).not.toBe("0px");

  const resetServed = await serve(
    leafPage("Retention", body, { head: `<style>${TAILWIND_BASE_RESET}</style>` }),
    { reading: false },
  );
  await openPage(page, resetServed.url);
  await controlsTheme.call("addLeafControls", page);
  expect(await readFaces()).toEqual(expected);
  expect(
    await page.evaluate(
      () => getComputedStyle(document.getElementById("own")!).marginTop,
    ),
    "the reset still clears the page's own elements",
  ).toBe("0px");

  // An author's own layer outranks the theme's look.
  const themedServed = await serve(
    leafPage("Retention", body, {
      head: "<style>@layer base { h1 { font-size: 80px; } }</style>",
    }),
  );
  await openPage(page, themedServed.url);
  expect(
    await page.evaluate(() => getComputedStyle(document.querySelector("h1")!).fontSize),
    "a page's own layer lost to the theme",
  ).toBe("80px");
});

test("a forced palette frames only the chosen words", async ({ page, serve }) => {
  const served = await serve(
    leafPage(
      "Choices",
      '<h1>Choices</h1><lf-group id="g" label="Remove what?"><lf-filter id="f" by="Kind"><lf-options id="o" multiple>' +
        '<lf-option id="a" selected data-kind="app">Bear</lf-option><lf-option id="b" data-kind="cli">jnv</lf-option>' +
        "</lf-options></lf-filter></lf-group>" +
        '<fieldset class="lf-radio-group"><legend>Tone</legend><label><input type="radio" name="tone" checked> Warm</label>' +
        '<label><input type="radio" name="tone"> Cool</label></fieldset>',
    ),
  );
  await openPage(page, served.url);
  await page.emulateMedia({ forcedColors: "active" });
  const framed = () =>
    page.evaluate(() => {
      const canvas = getComputedStyle(document.documentElement).backgroundColor;
      const edge = (el: Element) => getComputedStyle(el).borderTopColor !== canvas;
      const words = [...document.querySelectorAll("#f .lf-btn")].filter((el) =>
        el.matches("[aria-checked], [aria-pressed]"),
      );
      return [
        ...words.filter((el) => edge(el)),
        ...[...document.querySelectorAll("fieldset > label")].filter(edge),
      ].map((el) => el.textContent!.trim());
    });
  expect(await framed()).toEqual(["All", "Done", "Warm"]);

  await page.getByRole("radio", { name: "Unselected" }).click();
  await page.getByRole("button", { name: "Filter by Kind" }).click();
  await page.getByRole("checkbox", { name: /cli/ }).click();
  expect(await framed()).toEqual(["Kind (1)", "Unselected", "Done", "Warm"]);
});

test("a forced palette shows a question is done and which native radio is on", async ({
  page,
  serve,
}) => {
  const options = (id: string) =>
    `<lf-group id="${id}" label="Remove ${id}?"><lf-options id="${id}-o" multiple><lf-option id="${id}-a" selected>Bear</lf-option></lf-options></lf-group>`;
  const served = await serve(
    leafPage(
      "Choices",
      `<h1>Choices</h1>${options("one")}${options("two")}` +
        '<label><input type="radio" name="tone" checked> Warm</label>' +
        '<label><input type="radio" name="tone"> Cool</label>',
    ),
  );
  await openPage(page, served.url);
  await page.locator("#one").getByRole("button", { name: "Done" }).click();
  await page.emulateMedia({ forcedColors: "active", reducedMotion: "reduce" });
  await rendered(page);
  const pixel = async (drawn: Locator, x: number, y: number) => {
    const shot = await drawn.screenshot({ scale: "css" });
    const { width, height } = await samplePng(page, shot, []);
    const at = [Math.round(width * x), Math.round(height * y)] as const;
    return (await samplePng(page, shot, [at])).pixels[0];
  };
  for (const [on, off, x, y] of [
    [
      page.locator("#one").getByRole("button", { name: "Done" }),
      page.locator("#two").getByRole("button", { name: "Done" }),
      0.1,
      0.5,
    ],
    [
      page.getByRole("radio", { name: "Warm" }),
      page.getByRole("radio", { name: "Cool" }),
      0.5,
      0.5,
    ],
  ] as const)
    expect(await pixel(on, x, y)).not.toEqual(await pixel(off, x, y));
});

test("a drawing's status boxes hold text contrast while bare status marks stay solid", async ({
  page,
  serve,
}) => {
  const tones = ["ok", "warn", "danger"] as const;
  const shapes = tones
    .map(
      (tone, index) =>
        `<rect id="box-${tone}" class="box ${tone}" x="${10 + index * 120}" y="10" width="108" height="56" rx="6" />` +
        `<text id="small-${tone}" class="small" x="${20 + index * 120}" y="32">Small</text>` +
        `<text id="ink-${tone}" class="small ${tone}" x="${20 + index * 120}" y="50">Toned</text>` +
        `<circle id="dot-${tone}" class="${tone}" cx="${20 + index * 16}" cy="84" r="4" />`,
    )
    .join("");
  const served = await serve(
    leafPage(
      "Drawing tones",
      `<h1>Drawing tones</h1><figure id="fig"><svg class="lf-drawing" viewBox="0 0 380 100" role="img" aria-label="Status boxes and dots">${shapes}</svg></figure>`,
    ),
  );
  await openPage(page, served.url);

  for (const colorScheme of ["light", "dark"] as const) {
    await page.emulateMedia({ colorScheme });
    const readings = await page.evaluate((names) => {
      const canvas = document.createElement("canvas");
      canvas.width = canvas.height = 1;
      const context = canvas.getContext("2d", { willReadFrequently: true })!;
      const rgb = (color: string) => {
        context.fillStyle = color;
        context.fillRect(0, 0, 1, 1);
        return [...context.getImageData(0, 0, 1, 1).data].slice(0, 3);
      };
      return names.map((tone) => {
        const box = getComputedStyle(document.getElementById(`box-${tone}`)!);
        const dot = getComputedStyle(document.getElementById(`dot-${tone}`)!);
        const small = getComputedStyle(document.getElementById(`small-${tone}`)!);
        const ink = getComputedStyle(document.getElementById(`ink-${tone}`)!);
        return {
          tone,
          boxFill: rgb(box.fill),
          boxStroke: box.stroke,
          dotFill: dot.fill,
          smallFill: rgb(small.fill),
          inkFill: rgb(ink.fill),
        };
      });
    }, tones);

    for (const r of readings) {
      expect(r.boxStroke, `${colorScheme} ${r.tone} box stroke`).toBe(r.dotFill);
      expect(
        rgbContrast(r.smallFill, r.boxFill),
        `${colorScheme} ${r.tone} small`,
      ).toBeGreaterThanOrEqual(4.5);
      expect(
        rgbContrast(r.inkFill, r.boxFill),
        `${colorScheme} ${r.tone} ink on box`,
      ).toBeGreaterThanOrEqual(4.5);
    }
  }
});

test(
  "a forced palette keeps the marks Leaf draws as fills",
  { tag: "@firefox" },
  async ({ page, serve }) => {
    const question = (id: string) =>
      `<lf-group id="${id}" label="Which ${id}?"><h2 id="${id}-h">Which ${id}?</h2><lf-options id="${id}-o"><lf-option id="${id}-a">Bear</lf-option><lf-option id="${id}-b">Otter</lf-option></lf-options></lf-group>`;
    const served = await serve(
      leafPage(
        "Fills",
        '<h1>Fills</h1><button id="own" style="background: var(--lf-ink); color: var(--lf-paper)">Own</button>' +
          question("first") +
          question("second"),
      ),
    );
    await openPage(page, served.url);
    await page.keyboard.press("q");
    const pips = page.locator(".lf-fp-field .lf-stop");
    await expect(pips).toHaveCount(2);
    await page.emulateMedia({ forcedColors: "active", reducedMotion: "reduce" });
    await rendered(page);

    const drawn = (at: Locator, part?: string) =>
      at.evaluate((el, pseudo) => {
        const { backgroundColor, color, forcedColorAdjust } = getComputedStyle(
          el,
          pseudo,
        );
        return { fill: backgroundColor, ink: color, palette: forcedColorAdjust };
      }, part);
    const paper = (await drawn(page.locator("body"))).fill;
    const bare = [paper, "rgba(0, 0, 0, 0)"];
    for (const pip of await pips.all())
      expect(bare, "each question's pip").not.toContain(
        (await drawn(pip, "::before")).fill,
      );
    const widths = await pips.evaluateAll((all) =>
      all.map((pip) => pip.getBoundingClientRect().width),
    );
    expect(widths[0], "the current one stands out").toBeGreaterThan(widths[1]! + 5);

    // The browser paints the canvas behind words on a fill, so words in that color would go.
    const count = await drawn(page.locator(".lf-fp-badge"));
    expect(count.palette).toBe("none");
    expect(bare).not.toContain(count.fill);
    expect(count.ink).toBe(paper);
    const own = await drawn(page.locator("#own"));
    expect(own.ink, "a page's own button keeps its words").not.toBe(paper);
  },
);
