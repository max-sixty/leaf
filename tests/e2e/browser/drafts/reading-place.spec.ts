/** Where the reader's place stays as the window changes width, a script scrolls,
 *  find-in-page scrolls to words or opens a fold, content settles or grows, and the
 *  reader pages through a landed section. */
import fs from "node:fs";
import path from "node:path";
import type { Locator, Page } from "playwright/test";
import type * as DraftsReadingPlace from "../../../in_page/drafts_reading_place.ts";
import type * as Landing from "../../../in_page/landing.ts";
import type * as WidgetPreparation from "../../../in_page/widget_preparation.ts";
import { expect, test } from "../../harness/fixtures.ts";
import { inPage } from "../../harness/in-page.ts";
import { currentLocationRing, ringFaults } from "../../harness/rings.ts";
import { leafPage } from "../../harness/serve.ts";
import { REPO_ROOT } from "../../harness/session.ts";
import {
  oneFrame,
  openPage,
  rendered,
  resized,
  scrollSettled,
} from "../../harness/waits.ts";
import { SEAT_DIFF, SEAT_FILLER } from "../threads/support.ts";
import { BOX, chooseCommentTarget, readCaret, withPage } from "./helpers.ts";

interface FindWindow extends Window {
  find?: (s: string) => boolean;
}

test.use({ watchShifts: false });

const draftsReadingPlace = inPage<typeof DraftsReadingPlace>(
  "tests/in_page/drafts_reading_place.js",
);
const landing = inPage<typeof Landing>("tests/in_page/landing.js");
const widgetPreparation = inPage<typeof WidgetPreparation>(
  "tests/in_page/widget_preparation.js",
);
const ROOT_PARTS_HTML = fs.readFileSync(
  path.join(REPO_ROOT, "tests", "fixtures", "pages", "root-parts.html"),
  "utf8",
);

const rep = (n: number, fn: (i: number) => string) =>
  Array.from({ length: n }, (_, i) => fn(i)).join("");
const wordSeq = (prefix: string, n: number) =>
  Array.from({ length: n }, (_, i) => `${prefix}${i}`).join(" ");
const pWords = (n: number, p: string, w: number) =>
  rep(n, (i) => `<p>${wordSeq(`${p}${i}w`, w)}</p>`);
const scrollTop = (page: Page) =>
  page.evaluate(() => document.scrollingElement!.scrollTop);
const expectNear = (a: number, b: number, tol: number, msg?: string) =>
  expect(Math.abs(a - b), msg).toBeLessThanOrEqual(tol);

async function setSize(page: Page, w: number, h = 800) {
  await resized(page, w, h);
  await rendered(page);
}
async function settleScroll(page: Page) {
  await scrollSettled(page);
  await rendered(page);
}
async function jumpHash(page: Page, hash: string) {
  await page.evaluate((h: string) => {
    location.hash = h;
  }, hash);
  await rendered(page);
}

const belowPadding = (page: Page, sel: string) =>
  page.evaluate(
    (s: string) =>
      document.querySelector(s)!.getBoundingClientRect().top -
      (Number.parseFloat(
        getComputedStyle(document.scrollingElement!).scrollPaddingTop,
      ) || 0),
    sel,
  );

const HELD_HELPERS =
  "(()=>{window.frames=n=>new Promise(d=>{const t=()=>n-->0?requestAnimationFrame(t):d();t()});" +
  "window.grow=()=>{const r=document.createElement('div');r.style.height='200px';document.querySelector('main').append(r)};" +
  "window.step=()=>document.scrollingElement.scrollBy(0,400)})()";

const HELD_MOVES: readonly (readonly [string, "settled" | "armed", number, string])[] =
  [
    ["same-frame", "settled", 400, "async()=>{await frames(1);grow();step()}"],
    ["first-frame", "settled", 400, "async()=>{grow();await frames(1);step()}"],
    ["next-frame", "settled", 400, "async()=>{grow();await frames(2);step()}"],
    [
      "1-frame-after-resize",
      "armed",
      400,
      "()=>addEventListener('resize',async()=>{await frames(1);grow();step()},{once:true})",
    ],
    [
      "2-frames-after-resize",
      "armed",
      400,
      "()=>addEventListener('resize',async()=>{await frames(2);grow();step()},{once:true})",
    ],
    [
      "smooth-with-growth",
      "armed",
      800,
      "()=>addEventListener('resize',async()=>{await frames(1);document.scrollingElement.scrollBy({top:800,behavior:'smooth'});for(let n=0;n<6;n++){await frames(1);grow()}},{once:true})",
    ],
    [
      "frame-after-first-scroll",
      "armed",
      400,
      "()=>addEventListener('resize',()=>addEventListener('scroll',async()=>{await frames(1);step()},{once:true}),{once:true})",
    ],
  ];

const edgeWordFn = (blocks: string) => `(step, band) => {
  const range = document.createRange();
  const top = (text, at, length) => {
    range.setStart(text, at); range.setEnd(text, at + length);
    const r = range.getClientRects()[0];
    return r && {top: r.top, middle: (r.top + r.bottom) / 2};
  };
  const list = [...document.querySelectorAll(${JSON.stringify(blocks)})];
  if (step === 'take') {
    for (const [block, p] of list.entries())
      for (const text of [...p.childNodes].filter((n) => n.nodeType === 3))
        for (const w of text.data.matchAll(/\\S+/g)) {
          const at = top(text, w.index, w[0].length);
          if (at && at.middle >= band) {
            window.__edgeWord = {block, node: [...p.childNodes].indexOf(text), at: w.index, length: w[0].length};
            return {below: at.top - band, within: at.top - p.getBoundingClientRect().top};
          }
        }
    return null;
  }
  const {block, node, at, length} = window.__edgeWord;
  return {below: top(list[block].childNodes[node], at, length).top - band};
}`;

async function atBand<T>(page: Page, expr: string, step: "take" | "read"): Promise<T> {
  const band = (await landing.call("band", page)).top;
  return page.evaluate(
    ([fn, s, b]: readonly [string, string, number]) => (0, eval)(`(${fn})`)(s, b) as T,
    [expr, step, band] as const,
  );
}

const landedAt = (sel: string, below: number) =>
  `(band) => document.querySelector(${JSON.stringify(sel)}).getBoundingClientRect().top - band - ${below}`;
const topBelow = (sel: string) =>
  `(_s, band) => document.querySelector(${JSON.stringify(sel)}).getBoundingClientRect().top - band`;

const TWO_COLUMNS =
  "<style>.cols{display:grid;grid-template-columns:1fr 1fr;gap:2rem}@media(width<900px){.cols{grid-template-columns:1fr}}</style>" +
  `<div class='cols'><div>${rep(30, (n) => `<p>Left column note ${n}, a passage long enough to quote.</p>`)}</div>` +
  `<div id='right'>${rep(30, (n) => `<p id='r${n}'>Right column passage ${n}, which the reader is reading now.</p>`)}</div></div>`;

const NAV_BESIDE_TEXT =
  "<style>.split{display:grid;grid-template-columns:220px 1fr;gap:2rem}@media(width<900px){.split{grid-template-columns:1fr}}</style>" +
  `<div class='split'><nav><ul>${rep(80, (n) => `<li id='n${n}'>Part ${n}</li>`)}</ul></nav>` +
  `<div>${rep(60, (n) => `<p id='t${n}'>${wordSeq(`t${n}w`, 40)}</p>`)}</div></div>`;

interface EdgeShape {
  readonly content: string;
  readonly pointer: string | null;
  readonly distance: string;
  readonly reading: string;
  readonly tolerance?: number;
  readonly start?: number;
  readonly setup?: string;
}

const svgBands = (count: number) =>
  `<svg id="edge" viewBox="0 0 100 ${count * 10}" style="display:block;width:100%;height:auto">` +
  `${rep(count, (n) => `<rect x="0" y="${n * 10}" width="100" height="10" fill="hsl(${n * 12} 60% 60%)"/>`)}</svg>`;
const FIGURE_DIST =
  "(b)=>{const r=document.getElementById('edge').getBoundingClientRect();return r.top-b+0.4*r.height}";
const FIGURE_READ =
  "(_s,b)=>{const r=document.getElementById('edge').getBoundingClientRect();return(b-r.top)/r.height}";
const FIGURE_CAPTION: EdgeShape = {
  content: `${pWords(6, "p", 150)}${svgBands(12)}<p>Figure 1. ${wordSeq("c", 30)}</p>`,
  pointer: "#edge",
  distance: FIGURE_DIST,
  reading: FIGURE_READ,
  tolerance: 0.01,
};

const EDGE_SHAPES: Readonly<Record<string, EdgeShape>> = {
  figure: {
    content: `${pWords(12, "p", 150)}${svgBands(30)}`,
    pointer: "#edge",
    distance: FIGURE_DIST,
    reading: FIGURE_READ,
    tolerance: 0.01,
  },
  "figure-above-caption": FIGURE_CAPTION,
  "figure-above-caption-from-narrow": { ...FIGURE_CAPTION, pointer: null, start: 600 },
  "box-clipping-what-hangs-past-it": {
    content:
      `<div id="article" style="overflow:hidden;position:relative">${pWords(10, "a", 120)}` +
      "<img alt='' style='display:block;height:40px;width:40px;margin-bottom:-12px' src='data:image/svg+xml,%3Csvg xmlns=%22http://www.w3.org/2000/svg%22/%3E'></div>",
    pointer: "#article",
    distance: landedAt("#article p:nth-of-type(5)", -60),
    reading: `(s, b) => (${edgeWordFn("#article p")})(s, b).below`,
  },
  "box-scrolling-alone": {
    content: `${pWords(6, "p", 60)}<div id="inner" tabindex="0" style="height:420px;overflow:auto">${pWords(30, "i", 40)}</div><p>${wordSeq("a", 60)}</p>`,
    setup: "document.getElementById('inner').scrollTop = 900",
    pointer: null,
    distance: landedAt("#inner", -200),
    reading:
      "(_s, b) => b - document.getElementById('inner').getBoundingClientRect().top",
  },
  "right-column": {
    content: TWO_COLUMNS,
    pointer: "#r10",
    distance: landedAt("#r10", 5),
    reading: topBelow("#r10"),
  },
  "nav-under-pointer": {
    content: NAV_BESIDE_TEXT,
    pointer: "#n3",
    distance: landedAt("#t12", 5),
    reading: `(s, b) => (${edgeWordFn(".split > div p")})(s, b).below`,
  },
  "nav-with-no-pointer": {
    content: NAV_BESIDE_TEXT,
    pointer: null,
    distance: landedAt("#t12", 5),
    reading: `(s, b) => (${edgeWordFn(".split > div p")})(s, b).below`,
  },
  "short-lines": {
    content: `<style>html{overflow-anchor:none}</style>${pWords(6, "s", 80)}<ul>${rep(60, (n) => `<li>Case ${n}</li><li>pending</li>`)}</ul>`,
    pointer: null,
    distance: landedAt("main li:nth-child(62)", 5),
    reading: topBelow("main li:nth-child(62)"),
  },
  "wide-exhibit-in-margin": {
    content: `${pWords(6, "o", 60)}<p id="long">${wordSeq("w", 200)}</p><div data-width="wide"><p id="wide">${wordSeq("x", 80)}</p></div>`,
    pointer: "#wide",
    distance: landedAt("#long", -150),
    reading: `(s, b) => (${edgeWordFn("#long")})(s, b).below`,
  },
};

async function assertFoundKeepsPlace(page: Page, expectOffscreen: boolean) {
  await setSize(page, 1200, 800);
  const foundTop = () =>
    page.evaluate(() => document.getElementById("found")!.getBoundingClientRect().top);
  if (expectOffscreen) expect(await foundTop()).toBeGreaterThan(800);
  expect(await page.evaluate(() => (window as FindWindow).find!("Needle words"))).toBe(
    true,
  );
  await settleScroll(page);
  for (const w of [null, 600] as const) {
    if (w !== null) await setSize(page, w, 800);
    expect(await foundTop()).toBeGreaterThanOrEqual(0);
    expect(await foundTop()).toBeLessThan(800);
  }
}

for (const { id, unique, tall, control } of [
  { id: "unique", unique: true, tall: false, control: "editor" as const },
  { id: "tall-repeated", unique: false, tall: true, control: "editor" as const },
  { id: "checkbox", unique: false, tall: false, control: "checkbox" as const },
  { id: "button", unique: false, tall: false, control: "button" as const },
]) {
  test(`visible focused element is the reading place until scrolled away (${id})`, async ({
    page,
    serve,
  }) => {
    const ctx = (p: string) =>
      rep(
        35,
        (n) =>
          `<p>${p} paragraph ${unique ? n : ""} stays where the reader left it.</p>`,
      );
    const markup = {
      editor: `<textarea aria-label="Working draft"${tall ? ' style="height:1000px"' : ""}></textarea>`,
      checkbox: '<label><input type="checkbox">Working choice</label>',
      button: '<button type="button">Working action</button>',
    }[control];
    const served = await serve(
      leafPage(
        "Editing in a reading region",
        `<lf-pane id="editor-pane" label="Working text"><div>${ctx("Reading")}${markup}${ctx(unique ? "Following" : "Reading")}</div></lf-pane>`,
        { layout: "workspace" },
      ),
    );
    await openPage(page, served.url);
    await resized(page, 1366, 768);
    const [role, name] = {
      editor: ["textbox", "Working draft"] as const,
      checkbox: ["checkbox", "Working choice"] as const,
      button: ["button", "Working action"] as const,
    }[control];
    const field = page.getByRole(role, { name });
    await field.click();
    if (control === "editor") await page.keyboard.type("The reader is working here");
    await rendered(page);
    if (control !== "editor") {
      await field.press(control === "checkbox" ? "Space" : "Enter");
      await rendered(page);
    }
    const inView = async () => {
      const seen = await draftsReadingPlace.call("seen", field);
      return Boolean(seen && (tall ? seen.height > 10 : seen.whole));
    };
    expect(await inView()).toBe(true);

    await setSize(page, 390, 760);
    await expect(field).toBeFocused();
    if (control === "editor")
      await expect(field).toHaveValue("The reader is working here");
    expect(await inView()).toBe(true);
    if (control === "button") {
      await field.click();
      await rendered(page);
      await setSize(page, 1366, 768);
      await expect(field).toBeFocused();
      expect(await inView()).toBe(true);
    }

    await page.mouse.wheel(0, -10000);
    await page.waitForFunction(() => document.scrollingElement!.scrollTop === 0);
    await settleScroll(page);
    await expect(field).toBeFocused();
    expect(await inView()).toBe(false);
    await setSize(page, 1366, 768);
    await expect(field).toBeFocused();
    expect(await inView()).toBe(false);
  });
}

for (const region of [false, true]) {
  test(`page keeps place across width (${region ? "pane" : "page"})`, async ({
    browser,
    serve,
  }) => {
    const raw = rep(
      60,
      (n) =>
        `<p id="line-${n}">Line ${n} of the incident, long enough to rewrap when the window narrows to a phone.</p>`,
    );
    const lines = region
      ? `<lf-pane id="reading" label="Reading"><div>${raw}</div></lf-pane>`
      : raw;
    const question =
      '<lf-group id="ask" label="Which way?"><h2 id="ask-h">Which way?</h2><lf-options id="way">' +
      '<lf-option id="way-one" label="One"><strong>One</strong> the first way.</lf-option>' +
      '<lf-option id="way-two" label="Two"><strong>Two</strong> the second way.</lf-option></lf-options></lf-group>';
    const opening = rep(
      6,
      (n) =>
        `<p>Paragraph ${n} opens the page with enough words that it rewraps to more lines when the window narrows, pushing what follows further down.</p>`,
    );
    const served = await serve(
      leafPage("Keeping a place", `${opening}${question}${lines}`),
    );

    await withPage(browser, served.url, async (page) => {
      await setSize(page, 1280, 800);
      const reading = async (id: string) => {
        const band = (await landing.call("band", page)).top;
        const { top, bottom } = await page.locator(`#${id}`).evaluate((n) => {
          const r = n.getBoundingClientRect();
          return { top: r.top, bottom: r.bottom };
        });
        return { band, top, bottom, below: top - band };
      };
      await jumpHash(page, "line-30");
      const landed = await reading("line-30");
      await setSize(page, 700, 800);
      expectNear((await reading("line-30")).below, landed.below, 2);
      await setSize(page, 1280, 800);
      const widened = await reading("line-30");
      expectNear(widened.band, landed.band, 2);
      expectNear(widened.top, landed.top, 2);
      expectNear(widened.bottom, landed.bottom, 2);
    });

    await withPage(browser, served.url, async (topPage) => {
      await setSize(topPage, 1280, 1100);
      await topPage.locator("#way-one").evaluate((opt) => {
        (
          [opt, ...opt.querySelectorAll("*")].find(
            (n) => (n as HTMLElement).tabIndex >= 0,
          ) as HTMLElement
        ).focus();
      });
      await rendered(topPage);
      const activeBottom = () =>
        topPage.evaluate(() => {
          let n = document.activeElement;
          while (n?.shadowRoot?.activeElement) n = n.shadowRoot.activeElement;
          return n!.getBoundingClientRect().bottom;
        });
      expect(await scrollTop(topPage)).toBe(0);
      expect(await activeBottom()).toBeLessThan(1100);
      await setSize(topPage, 420, 1100);
      expect(await activeBottom()).toBeLessThan(1100);
    });
  });
}

test("page read from its top stays at its top when narrowing", async ({
  page,
  serve,
}) => {
  const served = await serve(ROOT_PARTS_HTML);
  await openPage(page, served.url);
  const heading = async () =>
    (await page
      .locator("#part-plan-stages h2")
      .evaluate((h) => h.getBoundingClientRect().top)) -
    (await landing.call("band", page)).top;
  await setSize(page, 1200, 800);
  expect(await scrollTop(page)).toBe(0);
  await setSize(page, 440, 800);
  expect(await scrollTop(page)).toBe(0);
  await expect(page.locator("main > header h1")).toBeInViewport({ ratio: 1 });

  await setSize(page, 1200, 800);
  await jumpHash(page, "part-plan-stages");
  const landed = await heading();
  expect(await scrollTop(page)).toBeGreaterThan(0);
  await setSize(page, 440, 800);
  expectNear(await heading(), landed, 2);
});

for (const wheel of [false, true]) {
  test(`heading above a flowing pane keeps its place across widths (${wheel ? "wheel-over-pane" : "landed"})`, async ({
    page,
    serve,
  }) => {
    const filler = rep(
      12,
      (n) =>
        `<p>Paragraph ${n} sets the scene in enough words to rewrap to more lines when the window narrows to a phone, pushing what follows further down.</p>`,
    );
    const lead = rep(
      3,
      (n) =>
        `<p>Lead ${n} introduces the pane below in enough words that it rewraps to more lines as the window narrows, moving the pane against the heading.</p>`,
    );
    const lines = rep(
      30,
      (n) =>
        `<p>Line ${n} of the incident, long enough to read as its own passage.</p>`,
    );
    const served = await serve(
      leafPage(
        "Heading above a pane",
        `${filler}<h2 id="section">The section the reader landed on</h2>${lead}<lf-pane id="reading" label="Reading"><div>${lines}</div></lf-pane>${filler}`,
      ),
    );
    await openPage(page, served.url);
    await setSize(page, 1280, 800);
    const below = async () => {
      const band = (await landing.call("band", page)).top;
      return page.evaluate((b: number) => {
        const pane = document.querySelector("#reading")!.getBoundingClientRect();
        return {
          heading: document.getElementById("section")!.getBoundingClientRect().top - b,
          paneShown: pane.top < innerHeight && pane.bottom > 0,
        };
      }, band);
    };
    await jumpHash(page, "section");
    if (wheel) {
      const box = (await page.locator("#reading p").first().boundingBox())!;
      await page.mouse.move(box.x + 20, Math.min(box.y + 5, 780));
      const before = await scrollTop(page);
      await page.mouse.wheel(0, -8);
      await page.waitForFunction(
        (was: number) => document.scrollingElement!.scrollTop < was,
        before,
      );
      await settleScroll(page);
    }
    const landed = await below();
    expect(landed.paneShown).toBe(true);
    for (const width of [390, 1280, 390, 1280]) {
      await setSize(page, width, 800);
      expectNear((await below()).heading, landed.heading, 2);
    }
  });
}

test("script scroll moves a held page across settle and resize timings", async ({
  browser,
  serve,
}) => {
  const heldServed = await serve(
    leafPage(
      "Held page",
      rep(
        200,
        (n) =>
          `<p>Line ${n} of a long page, long enough to read as a passage of its own.</p>`,
      ),
    ),
  );
  const withHeld = (fn: (page: Page) => Promise<void>) =>
    withPage(browser, heldServed.url, async (page) => {
      await setSize(page, 1280, 800);
      await page.mouse.move(400, 400);
      await page.mouse.wheel(0, 2000);
      await page.waitForFunction(() => document.scrollingElement!.scrollTop > 1500);
      await settleScroll(page);
      await page.evaluate(HELD_HELPERS);
      await fn(page);
    });

  let restored = 0;
  await withHeld(async (control) => {
    await setSize(control, 390, 800);
    restored = await scrollTop(control);
  });

  for (const [move, when, by, script] of HELD_MOVES) {
    await test.step(move, () =>
      withHeld(async (page) => {
        if (when === "armed") await page.evaluate(`(${script})()`);
        await setSize(page, 390, 800);
        if (when === "settled") await page.evaluate(`(${script})()`);
        await settleScroll(page);
        const moved = await scrollTop(page);
        expect(moved).toBeGreaterThan(restored + by - 100);
        await page.evaluate(() => {
          document
            .querySelector("main")!
            .append(
              Object.assign(document.createElement("p"), { textContent: "More." }),
            );
        });
        await rendered(page);
        expectNear(await scrollTop(page), moved, 2);
        const line = await page.evaluate(() => {
          const band =
            Number.parseFloat(
              getComputedStyle(document.scrollingElement!).scrollPaddingTop,
            ) || 0;
          const p = [...document.querySelectorAll("main p")].find(
            (el) => el.getBoundingClientRect().top >= band,
          )!;
          p.id = "read-line";
          return p.getBoundingClientRect().top - band;
        });
        await setSize(page, 1280, 800);
        const after = await belowPadding(page, "#read-line");
        expect(after).toBeGreaterThanOrEqual(0);
        expect(after).toBeLessThanOrEqual(line + 60);
      }),
    );
  }
});

test("bounded box holds its place while layout settles", async ({ page, serve }) => {
  const served = await serve(
    leafPage(
      "Held box",
      '<h1>Held box</h1><lf-pane id="log-pane" label="Log"><section id="log" style="height:400px;overflow:auto;overflow-anchor:none"><div id="late"></div>' +
        `${rep(80, (n) => `<p id="line-${n}">Line ${n} of the bounded log.</p>`)}</section></lf-pane>${"<p>After the log.</p>".repeat(40)}`,
    ),
  );
  await openPage(page, served.url);
  await setSize(page, 1200, 800);
  const box = (await page.locator("#log").boundingBox())!;
  await page.mouse.move(box.x + 40, box.y + 100);
  await page.mouse.wheel(0, 900);
  await settleScroll(page);
  const readLine = (id: string | null) =>
    page.evaluate((targetId: string | null) => {
      const top = document.getElementById("log")!.getBoundingClientRect().top;
      const line = targetId
        ? document.getElementById(targetId)!
        : [...document.querySelectorAll("#log p")].find(
            (p) => p.getBoundingClientRect().top >= top - 1,
          )!;
      return { id: line.id, below: line.getBoundingClientRect().top - top };
    }, id);
  const read = await readLine(null);
  await page.evaluate(() => {
    addEventListener(
      "resize",
      async () => {
        for (let n = 0; n < 2; n += 1)
          await new Promise((r) => requestAnimationFrame(r));
        document.getElementById("late")!.style.height = "200px";
      },
      { once: true },
    );
  });
  await setSize(page, 700, 800);
  await settleScroll(page);
  expectNear((await readLine(read.id)).below, read.below, 2);
});

test("script scroll as content grows above ends the hold", async ({ page, serve }) => {
  const served = await serve(
    leafPage(
      "Content grows above",
      `${rep(30, (n) => `<p>Lead paragraph ${n} has enough words to rewrap at a phone width and push what follows further down the page.</p>`)}` +
        `<section id="read"><h2>The section the reader reads</h2>${rep(40, (n) => `<p>Body paragraph ${n} has enough words to rewrap at a phone width and push what follows further down the page.</p>`)}</section>`,
    ),
  );
  await openPage(page, served.url);
  await setSize(page, 390, 800);
  await jumpHash(page, "read");
  const box = (await page.locator("#read p").first().boundingBox())!;
  await page.mouse.move(box.x + 20, box.y + 5);
  await page.mouse.wheel(0, 8);
  await settleScroll(page);
  await setSize(page, 1200, 800);
  const held = await belowPadding(page, "#read h2");
  await page.evaluate(
    () =>
      new Promise<void>((done) =>
        requestAnimationFrame(() => {
          const late = Object.assign(document.createElement("div"), {
            style: "height:300px",
          });
          const section = document.getElementById("read")!;
          section.parentNode!.insertBefore(late, section);
          document.scrollingElement!.scrollBy(0, 800);
          done();
        }),
      ),
  );
  await settleScroll(page);
  expect(await belowPadding(page, "#read h2")).toBeLessThan(held - 300);
  await setSize(page, 390, 800);
  expect(await belowPadding(page, "#read h2")).toBeLessThan(held - 300);
});

const EVERY_ENGINE = { tag: ["@firefox", "@webkit"] };

test(
  "a page's jump as it changes its length becomes the reader's place",
  EVERY_ENGINE,
  async ({ browser, serve }) => {
    const lines = (from: number, count: number) =>
      rep(
        count,
        (n) =>
          `<p id="line-${from + n}">Line ${from + n} has words enough that it rewraps to more lines when the window narrows to a phone's width.</p>`,
      );
    const served = await serve(
      leafPage(
        "Jumps that change the page",
        `${lines(0, 60)}<details id="older"><summary>Older lines</summary><p id="found">The line inside the fold.</p>${lines(60, 20)}</details>${lines(80, 40)}`,
      ),
    );
    const jumps: Record<string, () => string> = {
      "a script adds a paragraph as it jumps": () => {
        const added = document.createElement("p");
        added.textContent = "Added by the page. ".repeat(80);
        document.getElementById("line-45")!.after(added);
        document.getElementById("line-40")!.scrollIntoView();
        return "line-40";
      },
      "a fold opens under a jump to what it holds": () => {
        document.querySelector<HTMLDetailsElement>("#older")!.open = true;
        document.getElementById("found")!.scrollIntoView();
        return "found";
      },
    };
    for (const [name, jump] of Object.entries(jumps))
      await test.step(name, () =>
        withPage(browser, served.url, async (page) => {
          await setSize(page, 1200, 800);
          await page.mouse.move(400, 400);
          await page.mouse.wheel(0, 600);
          await page.waitForFunction(() => document.scrollingElement!.scrollTop > 500);
          await settleScroll(page);
          const target = `#${await page.evaluate(jump)}`;
          await settleScroll(page);
          const read = await belowPadding(page, target);
          await setSize(page, 600, 800);
          expectNear(await belowPadding(page, target), read, 4);
        }),
      );
  },
);

test(
  "a narrowed window keeps the pane the reader was last taken to",
  EVERY_ENGINE,
  async ({ browser, serve }) => {
    const pane = (id: string) =>
      `<lf-pane id="${id}" label="${id}"><div>${rep(
        40,
        (n) =>
          `<p id="${id}-${n}">The ${id} pane's line ${n} has words enough that it rewraps to more lines when the window narrows to a phone's width.</p>`,
      )}</div></lf-pane>`;
    const served = await serve(
      leafPage("Two panes", `<h1>Two panes</h1>${pane("first")}${pane("second")}`, {
        layout: "workspace",
      }),
    );
    const changes: Record<string, () => unknown> = {
      "a picture loads late in the pane read first": () => {
        const picture = new Image();
        const drawing =
          '<svg xmlns="http://www.w3.org/2000/svg" width="400" height="600"/>';
        picture.src = `data:image/svg+xml,${encodeURIComponent(drawing)}`;
        document.getElementById("first-2")!.before(picture);
        return picture.decode().then(() => "second-15");
      },
      "a line joins the pane read first": () => {
        const line = document.createElement("p");
        line.textContent = "A line that joined.";
        document.getElementById("first-2")!.before(line);
        return "second-15";
      },
      // As the browser's own find moves a pane onto its match, in one jump.
      "a jump takes the reader back to the pane read first": () => {
        document.getElementById("first-30")!.scrollIntoView();
        return "first-30";
      },
    };
    for (const [name, change] of Object.entries(changes))
      await test.step(name, () =>
        withPage(browser, served.url, async (page) => {
          await setSize(page, 1200, 900);
          for (const id of ["first", "second"]) {
            const line = page.locator(`#${id}-15`);
            const box = (await page.locator(`#${id}`).boundingBox())!;
            await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
            await page.mouse.wheel(0, (await line.boundingBox())!.y - box.y - 60);
            await expect(line).toBeInViewport();
            await settleScroll(page);
          }
          const target = `#${await page.evaluate(change)}`;
          await settleScroll(page);
          await setSize(page, 600, 900);
          await expect(page.locator(target)).toBeInViewport();
        }),
      );
  },
);

test(
  "words found in a closed fold become the reader's place",
  { tag: "@firefox" },
  async ({ browserName, page, serve }) => {
    test.skip(
      browserName !== "firefox",
      "Firefox's window.find opens hidden=until-found folds as its find bar does",
    );
    const filler = rep(
      40,
      (n) => `<p>Paragraph ${n} has words enough to rewrap as the window changes.</p>`,
    );
    const served = await serve(
      leafPage(
        "Found in a fold",
        `${filler}<div hidden="until-found"><h2 id="found">Needle words</h2>${filler}</div>${filler}`,
      ),
    );
    await openPage(page, served.url);
    await assertFoundKeepsPlace(page, false);
  },
);

test("words found on screen become the reader's place", async ({ page, serve }) => {
  const filler = rep(
    60,
    (n) => `<p>Paragraph ${n} has words enough to rewrap as the window changes.</p>`,
  );
  const served = await serve(
    leafPage("Found on screen", `${filler}<h2 id="found">Needle words</h2>${filler}`),
  );
  await openPage(page, served.url);
  await assertFoundKeepsPlace(page, true);
});

test("paging down from a landed section keeps the paged passage", async ({
  page,
  serve,
}) => {
  const served = await serve(
    leafPage(
      "Paging a section",
      `<style>html{overflow-anchor:none}</style>${rep(10, (n) => `<p>Opening paragraph ${n}, words enough to rewrap as the window changes.</p>`)}` +
        `<section id="landed"><h2>The landed section</h2>${rep(80, (n) => `<p>Section paragraph ${n} carries its own words, long enough to quote as a landmark and to rewrap at a phone's width, as paragraph ${n} does.</p>`)}</section>`,
    ),
  );
  await openPage(page, served.url);
  await setSize(page, 390, 800);
  await jumpHash(page, "landed");
  await page.keyboard.press("PageDown");
  await page.waitForFunction(() => document.scrollingElement!.scrollTop > 0);
  await settleScroll(page);
  const expr = edgeWordFn("main p");
  const read = await atBand<{ below: number; within: number }>(page, expr, "take");
  expect(read.within).toBeGreaterThan(0);
  for (const width of [1200, 390]) {
    await setSize(page, width, 800);
    expectNear(
      (await atBand<{ below: number }>(page, expr, "read")).below,
      read.below,
      4,
    );
  }
});

const EDGE_FILLER = rep(
  40,
  (n) => `<p>Filler paragraph ${n} keeps the page long enough to scroll freely.</p>`,
);
for (const [shape, spec] of Object.entries(EDGE_SHAPES)) {
  test(`width change keeps landing-edge shape (${shape})`, async ({ page, serve }) => {
    const served = await serve(
      leafPage("What stands at the edge", `<h1>Edge</h1>${spec.content}${EDGE_FILLER}`),
    );
    await openPage(page, served.url);
    await setSize(page, spec.start ?? 1200, 800);
    if (spec.setup) await page.evaluate(spec.setup);
    const band = (await landing.call("band", page)).top;
    const distance = await page.evaluate(
      ([expr, b]: readonly [string, number]) => (0, eval)(`(${expr})`)(b) as number,
      [spec.distance, band] as const,
    );
    if (spec.pointer) {
      const box = (await page.locator(spec.pointer).boundingBox())!;
      await page.mouse.move(box.x + 10, 400);
      await page.mouse.wheel(0, distance);
    } else {
      await page.evaluate(
        (d: number) => document.scrollingElement!.scrollBy(0, d),
        distance,
      );
    }
    await settleScroll(page);
    const read = await atBand<number>(page, spec.reading, "take");
    for (const width of [600, 1200, 800, 1200]) {
      await setSize(page, width, 800);
      expectNear(
        await atBand<number>(page, spec.reading, "read"),
        read,
        spec.tolerance ?? 3,
        `${shape}@${width}`,
      );
    }
  });
}

async function assertKeyboardFocus(page: Page, control: Locator): Promise<void> {
  // The focused destination declares a visible treatment, stands whole in the window,
  // is not covered, and wears an uncut keyboard ring. Chrome never gives a host that
  // delegates focus `:focus-visible`, so `leaf-text` keys on `:focus`.
  await expect(control).toBeFocused();
  const focus = await control.evaluate((node) => {
    const box = node.getBoundingClientRect();
    const hit = (node.getRootNode() as Document | ShadowRoot).elementFromPoint(
      box.left + box.width / 2,
      box.top + box.height / 2,
    );
    const shown = node.localName === "leaf-text" ? ":focus" : ":focus-visible";
    return {
      focusVisible: node.matches(shown),
      unobscured: Boolean(hit && (hit === node || node.contains(hit))),
      inViewport:
        box.top >= 0 &&
        box.left >= 0 &&
        box.bottom <= innerHeight &&
        box.right <= innerWidth,
    };
  });
  expect(
    focus,
    `the keyboard destination has no visible, reachable focus treatment: ${JSON.stringify(focus)}`,
  ).toEqual({
    focusVisible: true,
    unobscured: true,
    inViewport: true,
  });
  const ring = await currentLocationRing(page);
  expect(ring, "the focused destination paints no keyboard ring").not.toBeNull();
  const faults = ringFaults([ring!], "the focused destination");
  expect(faults, faults.join("\n")).toEqual([]);
}

for (const height of [600, 760] as const) {
  test(`a comment editor seated in a widget stays in view as the window changes (height=${height})`, async ({
    page,
    serve,
  }) => {
    // A focused comment editor that a widget seats in its own outlet, here beside a
    // diff's file row, stays whole in view with its caret as narrowing the window reflows
    // the page above it, while the reader hasn't scrolled. Once the reader scrolls it
    // away, the next reflow keeps their scroll rather than pulling the editor back.
    const served = await serve(
      leafPage(
        "diff",
        `<h1 id="title">Review</h1>${SEAT_FILLER}<lf-diff id="patch" source="review-patch"></lf-diff>${SEAT_FILLER}`,
      ),
    );
    await served.setData("review-patch", {
      files: [{ path: "app.py", patch: SEAT_DIFF }],
    });
    await openPage(page, served.url);
    await resized(page, 1366, 768);
    await chooseCommentTarget(page, 'lf-diff [data-lf-datum=\'["app.py","file"]\']');
    const seated = page.locator(`lf-diff .lf-diff-file-thread-outlet ${BOX}`);
    const field = page.locator(BOX);
    await expect(seated).toBeFocused();
    await page.keyboard.type("Keep the destinations together");
    await page.keyboard.press("Shift+ArrowLeft");
    const caret = await readCaret(field);
    await assertKeyboardFocus(page, field);

    // Narrowing rewraps the screens of reading above the diff, which would carry the
    // editor far below the window at the old offset; the reader has not scrolled.
    await resized(page, 390, height);
    await expect(field).toHaveJSProperty("value", "Keep the destinations together");
    expect(await readCaret(field)).toEqual(caret);
    await assertKeyboardFocus(page, field);
    await expect(seated).toBeFocused();

    // Native scrolling can leave the same editor focused. The next reflow must
    // keep that newer reading instead of pulling the draft back into view. The pointer
    // comes back into the narrowed window first: outside it, Chromium scrolls the page
    // without sending it the wheel.
    await page.mouse.move(195, 300);
    await page.mouse.wheel(0, -10000);
    await page.waitForFunction(() => document.scrollingElement!.scrollTop === 0);
    await scrollSettled(page);
    await expect(field).toBeFocused();
    expect(
      await field.evaluate((node) => node.getBoundingClientRect().top > innerHeight),
    ).toBe(true);

    await resized(page, 420, height);
    expect(await scrollTop(page)).toBe(0);
    await expect(field).toBeFocused();
    await expect(field).toHaveJSProperty("value", "Keep the destinations together");
  });
}

test("a held place waits for a widget however long it prepares", async ({
  serve,
  watchedBrowser,
}) => {
  const served = await serve(
    leafPage(
      "Slow widget",
      '<h1>Slow widget</h1><lf-pane id="log-pane" label="Log"><section id="log" style="height:400px;overflow:auto;overflow-anchor:none"><div id="late"></div>' +
        `${rep(80, (n) => `<p id="line-${n}">Line ${n} of the bounded log.</p>`)}</section></lf-pane>`,
    ),
  );
  const page = await openPage(
    await watchedBrowser.newPage({ nativeFrames: true }),
    served.url,
  );
  await resized(page, 1200, 800);
  const box = (await page.locator("#log").boundingBox())!;
  await page.mouse.move(box.x + 40, box.y + 100);
  await page.mouse.wheel(0, 900);
  await expect
    .poll(() => page.locator("#log").evaluate((log) => log.scrollTop))
    .toBe(900);
  await settleScroll(page);
  const below = () =>
    page.evaluate(
      () =>
        document.getElementById("line-40")!.getBoundingClientRect().top -
        document.getElementById("log")!.getBoundingClientRect().top,
    );
  const read = await below();
  const late = (height: number) =>
    page.locator("#late").evaluate((node, px) => {
      node.style.height = `${px}px`;
    }, height);

  await widgetPreparation.call("prepare", page.locator("#log-pane"), "first");
  await resized(page, 700, 800);
  await rendered(page, ["updatesSettled"]);
  // A second preparation, begun as the first lands, holds the place as the first did.
  await widgetPreparation.call("prepare", page.locator("#log-pane"), "second");
  await widgetPreparation.call("finish", page, "first");
  await page.clock.fastForward(1500);
  await rendered(page, ["updatesSettled"]);
  await late(200);
  await widgetPreparation.call("finish", page, "second");
  await rendered(page);
  expectNear(await below(), read, 2);
  await late(300);
  await rendered(page);
  expectNear(await below(), read + 100, 2, "the place is held no longer than that");
});

test("a page that never settles lets the held place go after a while", async ({
  serve,
  watchedBrowser,
}) => {
  // A chart whose box breathes forever keeps the page's rendering from ever reading
  // settled. A width change restores the reader's place and holds it while the layout
  // settles, but no longer than a moment: well after, a script that scrolls as content
  // grows above the reader moved the page, and the next width change starts from
  // there rather than putting the held place back.
  const lead = rep(
    30,
    (n) =>
      `<p>Lead paragraph ${n} has enough words to rewrap at a phone width and push what follows further down the page.</p>`,
  );
  const body = rep(
    40,
    (n) =>
      `<p>Body paragraph ${n} has enough words to rewrap at a phone width and push what follows further down the page.</p>`,
  );
  const served = await serve(
    leafPage(
      "A page that never settles",
      "<style>@keyframes breathe { from { width: 60%; } to { width: 100%; } }" +
        " .breathe #breathing { animation: breathe 3s linear infinite alternate; }" +
        "</style>" +
        '<div id="breathing"><lf-chart id="spin" data-height="120"><pre>\n' +
        '{ ariaLabel: "Two teams", marks: [Plot.barY([{team: "a", n: 12},' +
        ' {team: "b", n: 19}], {x: "team", y: "n"})] }\n</pre></lf-chart></div>' +
        `${lead}<section id="read"><h2>The section the reader reads</h2>${body}</section>`,
    ),
  );
  const page = await openPage(
    await watchedBrowser.newPage({ nativeFrames: true }),
    served.url,
  );
  await page.evaluate(() => document.documentElement.classList.add("breathe"));

  const settle = async () => {
    // The page never reads settled, so its scrolls end, its preparations land, and
    // the held place is let go: the cap's second (`watchHolds`), then two frames.
    await scrollSettled(page);
    await rendered(page, ["preparationsSettled"]);
    await page.clock.fastForward(1500);
    await oneFrame(page);
    await oneFrame(page);
  };

  await resized(page, 390, 800);
  await settle();
  await page.evaluate(() => {
    location.hash = "read";
  });
  await settle();
  const box = (await page.locator("#read p").first().boundingBox())!;
  await page.mouse.move(box.x + 20, box.y + 5);
  await page.mouse.wheel(0, 8);
  await settle();
  await resized(page, 1200, 800);
  await settle();
  const held = await belowPadding(page, "#read h2");
  await page.evaluate(
    () =>
      new Promise<void>((done) => {
        requestAnimationFrame(() => {
          const late = document.createElement("div");
          late.style.height = "300px";
          const section = document.getElementById("read")!;
          section.parentNode!.insertBefore(late, section);
          document.scrollingElement!.scrollBy(0, 800);
          done();
        });
      }),
  );
  await settle();
  expect(
    await belowPadding(page, "#read h2"),
    "the script's scroll was undone",
  ).toBeLessThan(held - 300);
  await resized(page, 390, 800);
  await settle();
  expect(await belowPadding(page, "#read h2"), "the held place came back").toBeLessThan(
    held - 300,
  );
});
