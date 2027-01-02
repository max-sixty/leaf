/** A detail dial: Skim folds all but the lede, gists, and their headings while keeping
 *  the reader's place; ⋯ unfolds one section; Everything opens every closed detail;
 *  and Read takes back exactly what the dial changed. */
import fs from "node:fs";
import path from "node:path";
import type { Locator, Page } from "playwright/test";
import { boxOf, center, commentOn } from "../../harness/actions.ts";
import { expect, test } from "../../harness/fixtures.ts";
import { leafPage } from "../../harness/serve.ts";
import { REPO_ROOT } from "../../harness/session.ts";
import {
  dwelt,
  oneFrame,
  openPage,
  pressVisible,
  PREVIEW,
  previewParts,
  rendered,
  resized,
  REST_MS,
  scrollSettled,
  tabOnto,
  waitUntilReady,
} from "../../harness/waits.ts";
import { KEPT_IN_VIEW } from "../navigation/helpers.ts";

test.use({ watchShifts: false });

interface DialWindow extends Window {
  lfFrames?: {
    begin(read: () => number | null): void;
    end(): { read: number | null }[];
  };
}

const FRAMES_SCRIPT = fs.readFileSync(
  path.join(REPO_ROOT, "dev", "scripts", "frames.js"),
  "utf8",
);
const INCIDENT_REPORT = fs.readFileSync(
  path.join(REPO_ROOT, "examples", "incident-report.html"),
  "utf8",
);
const SQUARE =
  '<svg viewBox="0 0 10 10" width="40" height="40"><rect width="10" height="10"/></svg>';
const SECTIONS = [
  "impact",
  "cause",
  "fix",
  "timeline",
  "method",
  "owners",
  "followups",
] as const;

function section(name: string, paragraphs: number): string {
  const title = name[0]!.toUpperCase() + name.slice(1);
  const body = Array.from(
    { length: paragraphs },
    (_, n) =>
      `<p id="${name}-${n}">${`Supporting detail for ${name}. `.repeat(30)}</p>`,
  ).join("");
  return (
    `<section id="${name}"><h2>${title}</h2>` +
    `<p class="gist" id="${name}-gist">The ${name} section concludes this.</p>` +
    `${body}<details id="${name}-more"><summary>Method</summary><p>How.</p></details></section>`
  );
}

const DIAL_PAGE = leafPage(
  "Dial",
  '<h1>Report</h1><p class="lf-lede">What happened.</p><lf-dial id="dial">' +
    SECTIONS.map((name) => section(name, 3)).join("") +
    "</lf-dial>",
);

const depth = (page: Page, label: string) =>
  pressVisible(page, page.locator("lf-dial .lf-dial-depth", { hasText: label }));

async function top(page: Page, selector: string): Promise<number> {
  await page.waitForFunction(() => document.getAnimations().length === 0);
  return page.locator(selector).evaluate((node) => node.getBoundingClientRect().top);
}

async function scrollToReadingLine(page: Page, selector: string): Promise<number> {
  await page.locator(selector).evaluate((p) => {
    document.scrollingElement!.scrollTop +=
      p.getBoundingClientRect().top - innerHeight * 0.25 + 10;
  });
  return top(page, selector);
}

const centerX = async (locator: Locator) => (await center(locator))[0];

const words = (count: number) => Array.from({ length: count }, () => "word").join(" ");

function incidentWithRows(options?: { readonly disclosures?: boolean }): string {
  let source = INCIDENT_REPORT.replace(
    /<figure class="gist" id="incident-impact-chart">[\s\S]*?<\/figure>/,
    "",
  );
  const rows = Array.from({ length: 80 }, (_, i) => `row ${i + 1}\n`).join("");
  let block = `<pre id="rows">${rows}</pre>`;
  if (options?.disclosures) {
    block = `<details><summary>Supplemental rows</summary>${block}</details>`;
    source = source
      .replace(
        '<section id="incident-cause">',
        '<details><summary>Diagnostic details</summary><p style="height:650px">Expanded notes</p></details><section id="incident-cause">',
      )
      .replace("</main>", '<p style="height:2600px">Further reading</p></main>');
  }
  return source.replace(/(<p id="incident-cause-1">[\s\S]*?<\/p>)/, `$1${block}`);
}

async function readRowsAt(page: Page, offset: number): Promise<number> {
  await page.locator("#rows").evaluate((el, off) => {
    scrollBy({ top: el.getBoundingClientRect().top - off, behavior: "instant" });
  }, offset);
  await rendered(page);
  return top(page, "#rows");
}

test("back between topics returns to the line", async ({ page, serve }) => {
  const overviewWords = Array.from(
    { length: 60 },
    (_, n) => `<p>Paragraph ${n} of the overview.</p>`,
  ).join("");
  const dial = SECTIONS.map((name) => section(name, 3)).join("");
  const served = await serve(
    leafPage(
      "Topics",
      `<h1>Topics</h1><lf-tabs id="topics" flow="page"><lf-tab id="overview" label="Overview">${overviewWords}` +
        `<p id="from">See <a id="to-cause" href="#cause">the cause</a>.</p>${overviewWords}</lf-tab>` +
        `<lf-tab id="detail" label="Detail"><lf-dial id="dial">${dial}</lf-dial></lf-tab></lf-tabs>`,
    ),
  );
  await openPage(page, served.url);
  await resized(page, 1280, 900);

  const link = page.locator("#to-cause");
  await page.locator("#from").evaluate((p) => {
    scrollBy({ top: p.getBoundingClientRect().top - 400, behavior: "instant" });
  });
  await scrollSettled(page);
  const left = (await boxOf(link)).y;

  for (let i = 0; i < 3; i += 1) {
    await link.click();
    const heading = page.locator("#cause h2");
    await expect(heading).toBeInViewport();
    await scrollSettled(page);
    const bar = await boxOf(page.locator(".lf-dial-bar"));
    expect((await boxOf(heading)).y).toBeGreaterThanOrEqual(bar.y + bar.height);
    await page.goBack();
    await expect(link).toBeInViewport();
    await scrollSettled(page);
    expect(Math.abs((await boxOf(link)).y - left)).toBeLessThanOrEqual(2);
  }
});

test("depths fold, keep the place, and restore", async ({ page, serve }) => {
  const served = await serve(DIAL_PAGE);
  await openPage(page, served.url);
  const folded = page.locator("[data-lf-dial-folded][hidden]");
  const markers = page.locator(".lf-dial-more");

  let reading = await scrollToReadingLine(page, "#cause-1");
  await depth(page, "Skim");
  const skimFace = page.locator("lf-dial .lf-dial-depth", { hasText: "Skim" });
  await expect(skimFace).toHaveAttribute("aria-checked", "true");
  await expect(folded).toHaveCount(4 * SECTIONS.length);
  for (const name of ["impact", "cause", "fix"]) {
    await expect(page.locator(`#${name} h2`)).toBeVisible();
    await expect(page.locator(`#${name}-gist`)).toBeVisible();
    await expect(page.locator(`#${name}-0`)).toBeHidden();
  }
  await expect(markers).toHaveCount(SECTIONS.length);
  expect(Math.abs((await top(page, "#cause-gist")) - reading)).toBeLessThan(2);
  expect(
    await page
      .locator("#cause .lf-dial-more")
      .evaluate(
        (m) =>
          m.getBoundingClientRect().bottom <=
          m.closest("section")!.getBoundingClientRect().bottom + 0.5,
      ),
  ).toBe(true);

  const skimInk = await skimFace.evaluate((r) => getComputedStyle(r).borderColor);
  await page.locator("#cause .lf-dial-more button").click();
  await expect(page.locator("#cause-0")).toBeVisible();
  await expect(page.locator("#impact-0")).toBeHidden();
  await expect(page.locator("#cause-0")).toBeFocused();
  expect(await skimFace.evaluate((r) => getComputedStyle(r).borderColor)).not.toBe(
    skimInk,
  );
  await depth(page, "Skim");
  await expect(page.locator("#cause-0")).toBeHidden();
  await expect(folded).toHaveCount(4 * SECTIONS.length);
  await expect(skimFace).toHaveCSS("border-color", skimInk);

  await depth(page, "Everything");
  await expect(folded).toHaveCount(0);
  await expect(page.locator("details[open]")).toHaveCount(SECTIONS.length);

  await depth(page, "Read");
  await expect(folded).toHaveCount(0);
  await expect(markers).toHaveCount(0);
  await expect(page.locator("details[open]")).toHaveCount(0);
  await expect(page.locator("main [hidden]")).toHaveCount(0);

  const read = page.getByRole("radio", { name: /^Read \d+m$/ });
  const skim = page.getByRole("radio", { name: /^Skim \d+m$/ });
  await read.focus();
  reading = await scrollToReadingLine(page, "#cause-1");
  await page.keyboard.press("ArrowLeft");
  await expect(skim).toBeFocused();
  await expect(skim).toHaveAttribute("aria-checked", "true");
  await expect(folded).toHaveCount(4 * SECTIONS.length);
  expect(Math.abs((await top(page, "#cause-gist")) - reading)).toBeLessThan(2);
  await page.keyboard.press("ArrowRight");
  await expect(read).toHaveAttribute("aria-checked", "true");
  await expect(folded).toHaveCount(0);
});

test("an opened gap and its place outlast a reload and back", async ({
  page,
  serve,
}) => {
  const served = await serve(
    DIAL_PAGE.replace("What happened.", '<a href="#owners-2">Owners</a>'),
  );
  await openPage(page, served.url);

  await depth(page, "Skim");
  await page.getByRole("link", { name: "Owners" }).click();
  await expect(page.locator("#owners-2")).toBeFocused();
  await page.locator("#cause .lf-dial-more button").click();
  await expect(page.locator("#cause-0")).toBeFocused();
  const reading = await scrollToReadingLine(page, "#owners-2");

  const assertReturned = async () => {
    await waitUntilReady(page);
    await expect(page.locator("#cause-0")).toBeVisible();
    await expect(page.locator("#owners-2")).toBeVisible();
    await expect(page.locator("#impact-0")).toBeHidden();
    expect(Math.abs((await top(page, "#owners-2")) - reading)).toBeLessThan(2);
  };

  await page.reload();
  await assertReturned();
  await page.goto("about:blank");
  await page.goBack();
  await assertReturned();

  await depth(page, "Skim");
  await expect(page.locator("#owners-2")).toBeHidden();
  await page.reload();
  await waitUntilReady(page);
  await expect(page.locator("[data-lf-dial-folded][hidden]")).toHaveCount(
    4 * SECTIONS.length,
  );
});

test("each depth's time counts the words and pictures it shows", async ({
  page,
  serve,
}) => {
  const picture = '<img alt="The hit rate" width="40" height="30">';
  const served = await serve(
    leafPage(
      "Dial",
      `<h1>Report</h1><lf-dial id="dial"><section><h2>Cause</h2><p class="gist">${words(475)}</p><p>${words(714)}</p>` +
        `<figure>${picture.repeat(3)}</figure><details><summary>Method</summary><p>${words(952)}</p></details></section></lf-dial>`,
    ),
  );
  await openPage(page, served.url);
  await expect(page.locator("lf-dial .lf-dial-time")).toHaveText(["2m", "6m", "10m"]);
});

test("each gap keeps its fold after a gist is closed", async ({ page, serve }) => {
  const served = await serve(
    leafPage(
      "Dial",
      '<h1>Report</h1><lf-dial id="dial"><section><h2>Cause</h2><p class="gist">The cache missed.</p>' +
        '<p id="a1">The key changed.</p><p id="a2">The hit rate fell.</p>' +
        '<details open><summary>Key numbers</summary><p class="gist">Every checkout read the database.</p></details>' +
        '<p id="a3">The replicas fell behind.</p><p id="a4">Retries doubled.</p>' +
        '<p class="gist"><a href="#a4">Read about retries</a>.</p></section></lf-dial>',
    ),
  );
  await openPage(page, served.url);

  await depth(page, "Skim");
  const gaps = page.getByRole("button", { name: "Show the rest" });
  await expect(gaps).toHaveCount(2);
  await page.locator("summary").click();
  await gaps.first().click();
  for (const id of ["#a1", "#a2"]) await expect(page.locator(id)).toBeVisible();
  await expect(page.locator("#a1")).toBeFocused();
  for (const id of ["#a3", "#a4"]) await expect(page.locator(id)).toBeHidden();
  await expect(gaps).toHaveCount(1);

  await page.getByRole("link", { name: "Read about retries" }).click();
  await expect(page.locator("#a4")).toBeFocused();
  await expect(page.locator("#a3")).toBeVisible();
  await expect(gaps).toHaveCount(0);
});

test(
  "a turn that glides keeps the place in every engine",
  { tag: ["@firefox", "@webkit"] },
  async ({ page, serve }) => {
    const served = await serve(INCIDENT_REPORT);
    await openPage(page, served.url);
    await page.emulateMedia({ reducedMotion: "no-preference" });
    await resized(page, 1440, 900);

    const reading = await scrollToReadingLine(page, "#incident-cause-1");
    await depth(page, "Skim");
    await expect(page.locator("#incident-cause-1")).toBeHidden();
    const gist = await top(page, "#incident-cause-gist");
    expect(Math.abs(gist - reading)).toBeLessThanOrEqual(1);
    await depth(page, "Read");
    await expect(page.locator("#incident-cause-1")).toBeVisible();
    expect(
      Math.abs((await top(page, "#incident-cause-gist")) - gist),
    ).toBeLessThanOrEqual(1);
  },
);

test("a turn that glides brings a margin marker along", async ({ page, serve }) => {
  const served = await serve(INCIDENT_REPORT, {
    events: [commentOn("incident-fix-gist")],
  });
  await openPage(page, served.url);
  await page.emulateMedia({ reducedMotion: "no-preference" });
  await resized(page, 1440, 900);

  await page.locator("#incident-fix-gist").evaluate((gist) => {
    scrollBy({
      top: gist.getBoundingClientRect().top - innerHeight * 0.3,
      behavior: "instant",
    });
  });
  await rendered(page);
  const mark = '[data-lf-margin-for="incident-fix-gist"] .lf-margin-marker';
  const beside = async () => {
    const gist = await top(page, "#incident-fix-gist");
    await rendered(page);
    return (await top(page, mark)) - gist;
  };

  const stood = await beside();
  for (const label of ["Skim", "Read"]) {
    await depth(page, label);
    expect(Math.abs((await beside()) - stood), label).toBeLessThanOrEqual(2);
  }
});

for (const motion of ["reduce", "no-preference"] as const) {
  test(
    `Skim holds the reading when a margin mark moves up (${motion})`,
    { tag: "@firefox" },
    async ({ page, serve }) => {
      const served = await serve(incidentWithRows(), {
        events: [commentOn("incident-fix-gist")],
      });
      await openPage(page, served.url);
      await page.emulateMedia({ reducedMotion: motion });
      await resized(page, 1440, 900);

      const reading = await readRowsAt(page, 150);
      await page.evaluate(FRAMES_SCRIPT);
      await page.evaluate(() => {
        const skim = [...document.querySelectorAll("lf-dial .lf-dial-depth")].find(
          (radio) => radio.textContent?.startsWith("Skim"),
        )!;
        const gist = document.querySelector("#incident-cause-gist")!;
        (window as DialWindow).lfFrames!.begin(() => {
          if (skim.getAttribute("aria-checked") !== "true") return null;
          const [, y = "0px"] = getComputedStyle(gist).translate.split(" ");
          return gist.getBoundingClientRect().top - Number.parseFloat(y);
        });
      });

      await depth(page, "Skim");
      await expect(page.locator("#rows")).toBeHidden();
      expect(
        Math.abs((await top(page, "#incident-cause-gist")) - reading),
      ).toBeLessThanOrEqual(1);
      await rendered(page);
      const sampled = await page.evaluate(() =>
        (window as DialWindow)
          .lfFrames!.end()
          .map((frame) => frame.read)
          .filter((v): v is number => Number.isFinite(v)),
      );
      expect(sampled.length).toBeGreaterThan(0);
      for (const value of sampled) {
        expect(Math.abs(value - reading)).toBeLessThanOrEqual(1);
      }

      const mark = page.locator(
        '[data-lf-margin-for="incident-fix-gist"] .lf-margin-marker',
      );
      if (motion === "reduce") {
        await mark.click();
      } else {
        await page.getByRole("button", { name: "Show the rest" }).last().focus();
        await page.keyboard.press("Tab");
        await expect(mark).toBeFocused();
        await page.keyboard.press("Enter");
      }
      const card = page.locator(".lf-margin-preview");
      await expect(card).toBeVisible();
      await expect(card).toBeInViewport();
    },
  );
}

for (const nested of [false, true] as const) {
  test(
    `Read stands a closed disclosure where its words were read (${nested ? "nested" : "flat"})`,
    { tag: nested ? [] : ["@firefox", "@webkit"] },
    async ({ page, serve }) => {
      let source = incidentWithRows({ disclosures: true });
      if (nested) {
        source = source
          .replace(
            "<details><summary>Supplemental rows</summary>",
            "<details><summary>Supplemental</summary><details><summary>Rows</summary>",
          )
          .replace("row 80\n</pre></details>", "row 80\n</pre></details></details>");
      }
      const served = await serve(source);
      await openPage(page, served.url);
      await resized(page, 1440, 900);
      const summary = 'summary:has-text("Supplemental")';

      await depth(page, "Everything");
      await readRowsAt(page, -700);
      await depth(page, "Read");
      await expect(page.locator("#rows")).toBeHidden();
      const closedTop = await top(page, summary);
      expect(closedTop).toBeGreaterThan(0);
      expect(closedTop).toBeLessThan(page.viewportSize()!.height / 3);

      await depth(page, "Everything");
      await readRowsAt(page, 180);
      const stood = await top(page, summary);
      expect(stood).toBeGreaterThan(0);
      await depth(page, "Read");
      await expect(page.locator("#rows")).toBeHidden();
      expect(Math.abs((await top(page, summary)) - stood)).toBeLessThanOrEqual(2);
    },
  );
}

test("pointing at a depth hangs each depth's page under its button and outlines gaps on Read", async ({
  page,
  serve,
}) => {
  const served = await serve(DIAL_PAGE);
  await page.clock.install();
  await openPage(page, served.url);

  const buttons = page.locator("lf-dial .lf-dial-depth");
  await expect(buttons.locator(".lf-dial-time")).toHaveText([/\d+m/, /\d+m/, /\d+m/]);
  const panel = page.locator(".lf-dial-hang-panel");
  const sheets = panel.locator(".lf-dial-hang-page");
  const frame = panel.locator(".lf-dial-hang-frame");
  const read = buttons.filter({ hasText: "Read" });

  await read.hover();
  await expect(panel).toHaveAttribute("data-lf-dial-open", "");
  await expect(page.locator(PREVIEW)).toHaveCount(0);
  await page.waitForFunction(() => document.getAnimations().length === 0);
  for (let i = 0; i < 3; i += 1) {
    expect(
      Math.abs((await centerX(sheets.nth(i))) - (await centerX(buttons.nth(i)))),
    ).toBeLessThanOrEqual(1);
  }
  const boxes = await Promise.all([0, 1, 2].map((i) => boxOf(sheets.nth(i))));
  expect(boxes[0]!.height).toBeLessThan(boxes[1]!.height);
  expect(boxes[1]!.height).toBeLessThanOrEqual(boxes[2]!.height);
  for (const box of boxes) expect(box.width).toBeCloseTo(boxes[0]!.width, 1);
  expect(Math.abs((await centerX(frame)) - (await centerX(read)))).toBeLessThanOrEqual(
    1,
  );

  await buttons.filter({ hasText: "Skim" }).hover();
  await expect(page.locator('[data-lf-dial-ghost="goes"]').first()).toBeAttached();

  const everything = buttons.filter({ hasText: "Everything" });
  await everything.hover();
  await page.mouse.down();
  await oneFrame(page);
  await oneFrame(page);
  await expect(panel).toHaveAttribute("data-lf-dial-open", "");
  await panel.evaluate((el) => {
    new MutationObserver(() => {
      if (!el.hasAttribute("data-lf-dial-open")) el.setAttribute("data-closed", "");
    }).observe(el, { attributes: true, attributeFilter: ["data-lf-dial-open"] });
  });
  await page.mouse.up();
  await expect(page.locator("details[open]")).toHaveCount(SECTIONS.length);
  await dwelt(page);
  await expect(panel).toHaveAttribute("data-lf-dial-open", "");
  await expect(panel).not.toHaveAttribute("data-closed", /.*/);
  await page.waitForFunction(() => document.getAnimations().length === 0);
  expect(
    Math.abs((await centerX(frame)) - (await centerX(everything))),
  ).toBeLessThanOrEqual(1);

  await page.keyboard.press("Escape");
  await expect(panel).not.toHaveAttribute("data-lf-dial-open", "");
  await expect(page.getByRole("radio", { name: /^Everything/ })).toBeFocused();

  await depth(page, "Skim");
  const gaps = page.locator(".lf-dial-more");
  await expect(gaps).toHaveCount(SECTIONS.length);
  await page.locator('lf-dial .lf-dial-depth[value="read"]').hover();
  await expect(panel).toHaveAttribute("data-lf-dial-open", "");
  await expect(gaps.and(page.locator('[data-lf-dial-ghost="comes"]'))).toHaveCount(
    SECTIONS.length,
  );
});

test("Escape puts the sheets away before the comment box behind them", async ({
  page,
  serve,
}) => {
  const served = await serve(DIAL_PAGE);
  await openPage(page, served.url);
  const box = page.locator("leaf-text:focus-within");
  const sheets = page.locator(".lf-dial-hang-panel[data-lf-dial-open]");

  await page.locator("#timeline-gist").click();
  await page.keyboard.press("c");
  await expect(box).toBeFocused();
  await page.locator('lf-dial .lf-dial-depth[value="read"]').hover();
  await expect(sheets).toHaveCount(1);

  await page.keyboard.press("Escape");
  await expect(sheets).toHaveCount(0);
  await expect(box).toBeFocused();
  await page.keyboard.press("Escape");
  await expect(box).toHaveCount(0);
});

test("the sheets hang once the pointer rests and never while it crosses", async ({
  page,
  serve,
}) => {
  const served = await serve(DIAL_PAGE);
  await page.clock.install();
  await openPage(page, served.url);

  const panel = page.locator(".lf-dial-hang-panel[data-lf-dial-open]");
  const depths = page.locator("lf-dial .lf-dial-depth");
  const [first, read, last] = await Promise.all([
    boxOf(depths.nth(0)),
    boxOf(depths.nth(1)),
    boxOf(depths.nth(2)),
  ]);
  const y = read.y + read.height / 2;
  const start = first.x - 40;
  const end = last.x + last.width + 40;

  await page.mouse.move(start, y);
  await rendered(page);
  await page.clock.pauseAt(Date.now() + 1000);
  let x = start;
  while (x < end) {
    x = Math.min(x + 8, end);
    await page.mouse.move(x, y);
    await page.clock.runFor(16);
    expect(await panel.count(), `x=${x}`).toBe(0);
  }
  expect(read.width / 0.5).toBeGreaterThan(100);
  await page.clock.runFor(REST_MS);
  expect(await panel.count()).toBe(0);
  await page.mouse.move(read.x + read.width / 2, y);
  await page.clock.runFor(Math.floor(REST_MS / 4));
  await page.clock.resume();
  await expect(panel).toHaveCount(1);
});

test("Skim keeps what the author marks whatever it is", async ({ page, serve }) => {
  const chart =
    '<lf-chart class="gist" id="latency-chart"><pre>{ ariaLabel: "p99 by hour", marks: [Plot.lineY([1, 3, 2])] }</pre></lf-chart>';
  const served = await serve(
    leafPage(
      "Dial",
      '<h1>Report</h1><p class="lf-lede">What happened.</p><lf-dial id="dial">' +
        '<section id="cause"><h2 id="cause-heading">Cause</h2><p class="gist" id="cause-gist">The key changed.</p>' +
        `<p id="cause-0">How the key changed.</p><figure class="gist" id="key-figure">${SQUARE}<figcaption id="key-caption">The key, before and after.</figcaption></figure>` +
        `<figure id="cause-aside">${SQUARE}</figure><p id="cause-1">More detail.</p><button id="cause-copy" type="button">Copy the key</button>` +
        '<p id="shot-line">The dashboard then: <img class="gist" id="shot" alt="The dashboard" width="40" height="30"> at 3%.</p>' +
        '<p id="unmarked-line"><img alt="The cache" width="40" height="30"> The cache at 16:30.</p>' +
        '<ul><li><p class="gist" id="finding-gist">4.2 changed the key.</p><p id="finding-support">Found by diffing the releases.</p></li>' +
        '<li><img class="gist" alt="Run 3" width="40" height="30"> <a id="run-link" href="#key-figure">Run 3</a> <em id="run-rate">hit rate 3%</em></li></ul>' +
        '<aside id="cause-note"><p>The canary missed it.</p></aside>' +
        '<aside><p class="gist" id="aside-gist">No flag guarded the key.</p><p id="aside-support">Cache keys ship unflagged.</p></aside>' +
        `<details id="cause-raw" open><summary id="cause-raw-summary">Raw</summary><figure class="gist" id="cause-raw-figure">${SQUARE}</figure></details></section>` +
        `<section id="latency"><h2 id="latency-heading">Latency</h2><figure id="latency-figure"><h4>Before</h4>${SQUARE}<h4>After</h4>${SQUARE}<figcaption>p99 before and after.</figcaption></figure>${chart}<p id="latency-0">p99 doubled.</p></section>` +
        '<section id="demo"><h2 id="demo-heading">Demo</h2><video class="gist" id="demo-video" width="40" height="30"></video><canvas class="gist" id="demo-canvas" width="40" height="30"></canvas>' +
        '<figure><img class="gist" id="demo-shot" alt="The checkout" width="40" height="30"><figcaption id="demo-caption">The checkout after the fix.</figcaption></figure><p id="demo-0">Recorded on staging.</p></section>' +
        `<section id="views"><h2 id="views-heading">Views</h2><lf-tabs id="views-tabs"><lf-tab id="views-a" label="Before"><figure class="gist" id="views-figure">${SQUARE}</figure></lf-tab></lf-tabs><p id="views-0">Both views.</p></section>` +
        `<section id="method" style="border: 1px solid"><h2 id="method-heading">Method</h2><figure id="method-figure">${SQUARE}</figure><details id="method-raw"><summary>Raw</summary><h3>Runs</h3><figure class="gist" id="raw-figure">${SQUARE}</figure></details></section></lf-dial>`,
    ),
  );
  await openPage(page, served.url);

  await depth(page, "Skim");
  const kept =
    "#cause-heading #cause-gist #key-figure #key-caption #shot-line #finding-gist " +
    "#aside-gist #run-link #run-rate #cause-raw-summary #cause-raw-figure " +
    "#latency-heading #latency-chart #demo-heading #demo-video #demo-canvas " +
    "#demo-shot #demo-caption #views-heading #views-figure";
  const hidden =
    "#cause-0 #cause-aside #cause-1 #cause-copy #unmarked-line #finding-support " +
    "#cause-note #aside-support #latency-figure #latency-0 #demo-0 #views-0 " +
    "#method #method-heading #method-figure #method-raw";
  for (const selector of kept.split(" "))
    await expect(page.locator(selector)).toBeVisible();
  for (const selector of hidden.split(" "))
    await expect(page.locator(selector)).toBeHidden();
  await depth(page, "Everything");
  await expect(page.locator("#raw-figure")).toBeVisible();
  await depth(page, "Read");
  // A chart keeps its name in a hidden part of its own (lf-chart.ts).
  await expect(page.locator("main [hidden]:not(lf-chart *)")).toHaveCount(0);
});

test("Tab passes over what Skim folds, and stops on it once shown", async ({
  page,
  serve,
}) => {
  const chart =
    '<lf-chart id="trend"><pre>{ ariaLabel: "p99 by hour", marks: [Plot.lineY([1, 3, 2])] }</pre></lf-chart>';
  const cells = "<td>wide-unbroken-cell</td>".repeat(20);
  const served = await serve(
    leafPage(
      "Dial",
      '<h1>Report</h1><p class="lf-lede">What happened.</p><lf-dial id="dial">' +
        '<section id="cause"><h2>Cause</h2><p class="gist">The key changed.</p>' +
        `<p>Each release had its own key.</p>${chart}<table id="wide"><tbody><tr>${cells}</tr></tbody></table>` +
        '<button id="copy" type="button">Copy</button></section></lf-dial>',
    ),
  );
  await openPage(page, served.url);
  await tabOnto(page.locator("lf-dial .lf-dial-depth", { hasText: "Read" }));
  await page.keyboard.press("ArrowLeft");
  await expect(page.locator("#copy")).toBeHidden();

  await page.keyboard.press("Tab");
  await expect(page.locator(".lf-dial-unfold")).toBeFocused();
  await page.keyboard.press("Enter");
  await expect(page.locator("#trend")).toBeVisible();
  for (const id of ["trend", "wide", "copy"]) {
    await page.keyboard.press("Tab");
    await expect(page.locator(`#${id}`)).toBeFocused();
  }
});

test("a dial in a page's body governs the body alone", async ({ page, serve }) => {
  const served = await serve(
    leafPage(
      "Dial",
      '<div id="body"><h1>Report</h1><p class="lf-lede">What happened.</p><lf-dial id="dial">' +
        SECTIONS.map((name) => section(name, 3)).join("") +
        '</lf-dial></div><aside id="route"><lf-toc id="contents"></lf-toc></aside>',
      { head: KEPT_IN_VIEW, layout: null },
    ),
  );
  await openPage(page, served.url);
  await resized(page, 1400, 900);

  const regions = page.locator("main > *");
  const across = () =>
    regions.evaluateAll((nodes) =>
      nodes.map((n) => [n.getBoundingClientRect().x, (n as HTMLElement).offsetWidth]),
    );
  const before = await across();
  await depth(page, "Skim");
  await expect(page.locator("#impact-0")).toBeHidden();
  await expect(page.locator("#contents")).toBeVisible();
  await expect(page.locator("#route [data-lf-dial-folded]")).toHaveCount(0);
  await expect(regions).toHaveCount(2);
  expect(await across()).toEqual(before);
});

test(
  "a phone's dial leaves no letters beside it",
  { tag: "@webkit" },
  async ({ browser, browserName, serve }) => {
    test.skip(browserName === "firefox", "Playwright's Firefox emulates no phone");

    const paragraphs = Array.from(
      { length: 12 },
      () => `<p>${"The heater shared a breaker with the lights. ".repeat(6)}</p>`,
    ).join("");
    const served = await serve(
      leafPage(
        "Outage",
        `<h1>Outage</h1><lf-dial id="depth"><section id="cause"><h2>Cause</h2><p class="gist">A frozen sensor.</p>${paragraphs}</section></lf-dial>`,
      ),
      { packages: ["reading", "detail"] },
    );
    const context = await browser.newContext({
      viewport: { width: 390, height: 844 },
      hasTouch: true,
      isMobile: true,
    });
    const page = await context.newPage();
    await openPage(page, served.url);
    await page.evaluate(() => scrollTo(0, 900));
    await rendered(page);

    const dial = page.locator("#depth").getByRole("radiogroup");
    const strip = await boxOf(page.locator(".lf-dial-bar"));
    const column = await boxOf(page.locator("#cause"));
    expect(strip.y).toBeGreaterThanOrEqual(0);
    expect(strip.x).toBeLessThanOrEqual(column.x);
    expect(strip.x + strip.width).toBeGreaterThanOrEqual(column.x + column.width);
    const skim = dial.getByRole("radio", { name: "Skim" });
    await pressVisible(page, skim, { touch: true });
    await expect(skim).toHaveAttribute("aria-checked", "true");
  },
);

test("a section without a gist folds whole", async ({ page, serve }) => {
  const served = await serve(
    leafPage(
      "Dial",
      '<hgroup id="title"><h1>Report</h1></hgroup>' +
        '<p class="lf-lede">What happened.</p><lf-dial id="dial">' +
        '<section id="cause"><h2>Cause</h2>' +
        '<p class="gist" id="cause-gist">The key changed ' +
        '(<a id="cause-link" href="#impact">see impact</a>).</p>' +
        '<section id="detail"><h3 id="detail-heading">Detail</h3>' +
        '<p id="detail-0">How the key changed.</p></section></section>' +
        '<section id="method"><h2 id="method-heading">Method</h2>' +
        '<p id="method-0">How we measured.</p></section>' +
        '<section id="impact"><header><h2 id="impact-heading">Impact</h2>' +
        '<p id="impact-byline">By the on-call team.</p></header>' +
        '<p class="gist">Checkout slowed.</p></section>' +
        '<h2 id="fix-heading">Fix</h2><p class="gist">Roll back.</p>' +
        '<h3 id="steps-heading">Steps</h3><p id="steps-0">First this.</p>' +
        '<h2 id="appendix-heading">Appendix</h2><p id="appendix-0">Raw.</p>' +
        "</lf-dial>",
    ),
  );
  await openPage(page, served.url);

  await depth(page, "Skim");
  for (const kept of [
    "#title h1",
    "#cause h2",
    "#cause-gist",
    "#impact-heading",
    "#fix-heading",
  ]) {
    await expect(page.locator(kept)).toBeVisible();
  }
  for (const folded of [
    "#detail-heading",
    "#method-heading",
    "#method-0",
    "#impact-byline",
    "#steps-heading",
    "#appendix-heading",
    "#appendix-0",
  ]) {
    await expect(page.locator(folded)).toBeHidden();
  }
  // One ⋯ for each gap: Cause's rest with Method, the byline, and Fix's rest.
  await expect(page.locator("main .lf-dial-more")).toHaveCount(3);
  const gap = page.locator("#cause .lf-dial-more button");
  expect(await previewParts(gap)).toEqual(["Show the rest", "Detail", "Method"]);
  expect(await previewParts(page.locator("#impact .lf-dial-more button"))).toEqual([
    "Show the rest",
  ]);
  // A top-level ⋯ sibling and authored link inside the flat dial keep Leaf's preview face.
  expect(await previewParts(page.locator("lf-dial > .lf-dial-more button"))).toEqual([
    "Show the rest",
    "Steps",
    "Appendix",
  ]);
  expect(await previewParts(page.locator("#cause-link"))).toContain("Impact");
  await gap.click();
  await expect(page.locator("#detail-heading")).toBeVisible();
  await expect(page.locator("#method-heading")).toBeVisible();
  await expect(page.locator("#appendix-heading")).toBeHidden();
  await depth(page, "Read");
  await expect(page.locator("main [hidden]")).toHaveCount(0);
});

test(
  "docks in the top-right margin on wide reading columns and stays in flow elsewhere",
  { tag: ["@firefox", "@webkit"] },
  async ({ page, serve }) => {
    const served = await serve(DIAL_PAGE);
    await openPage(page, served.url);
    await resized(page, 1440, 900);

    const bar = page.locator(".lf-dial-bar");
    const readGeometry = () =>
      page.evaluate(() => {
        const dialBar = document.querySelector(".lf-dial-bar")!;
        const main = document.querySelector("main")!;
        const mainRect = main.getBoundingClientRect();
        const mainStyle = getComputedStyle(main);
        const proseLeft = mainRect.left + parseFloat(mainStyle.paddingLeft);
        const proseRight = mainRect.right - parseFloat(mainStyle.paddingRight);
        const rail = parseFloat(
          getComputedStyle(document.documentElement).getPropertyValue("--lf-rail"),
        );
        return {
          position: getComputedStyle(dialBar).position,
          bar: document
            .querySelector(".lf-dial-control")!
            .getBoundingClientRect()
            .toJSON(),
          proseLeft,
          proseRight,
          rail,
        };
      });

    const docked = await readGeometry();
    expect(docked.position).toBe("fixed");
    expect(docked.bar.left).toBeGreaterThanOrEqual(docked.proseRight + docked.rail);

    await page.evaluate(() => window.scrollTo(0, 1200));
    await rendered(page);
    expect((await boxOf(bar)).y).toBeCloseTo(docked.bar.y, 1);

    await resized(page, 1280, 800);
    const narrow = await readGeometry();
    expect(narrow.position).toBe("sticky");
    expect(narrow.bar.right).toBeLessThanOrEqual(narrow.proseRight + 1);

    await resized(page, 1440, 900);
    // A long code line runs into the margin, so the bar leaves it.
    await page.evaluate(() => {
      const code = document.createElement("pre");
      code.textContent = "word ".repeat(60);
      document.querySelector("#impact")!.append(code);
    });
    await rendered(page);
    expect((await boxOf(page.locator("#impact pre"))).width).toBeGreaterThan(
      docked.bar.left - docked.proseLeft,
    );
    expect((await readGeometry()).position).toBe("sticky");
    await page.locator("#impact pre").evaluate((code) => code.remove());
    await rendered(page);
    expect((await readGeometry()).position).toBe("fixed");

    await page.evaluate(() => {
      document.body.setAttribute("data-rail", "none");
    });
    await rendered(page);
    expect((await readGeometry()).position).toBe("sticky");

    await page.evaluate(() => {
      document.body.removeAttribute("data-rail");
      document.documentElement.removeAttribute("data-lf-interactive");
    });
    await rendered(page);
    expect((await readGeometry()).position).toBe("sticky");
  },
);

test("a wide table's column names stick below the dial", async ({ page, serve }) => {
  const rows = Array.from(
    { length: 40 },
    (_, n) =>
      `<tr id="r${n}"><th scope="row">Row ${n}</th><td>What changes</td><td>What it costs</td></tr>`,
  ).join("");
  const served = await serve(
    leafPage(
      "Choices",
      `<h1>Choices</h1><lf-dial id="dial"><lf-group id="choices"><h2>Which should I build?</h2><p class="gist">Forty rows.</p>` +
        `<lf-table id="rows" answers="Build, Park"><table><thead><tr><th>Name</th><th>Change</th><th>Cost</th></tr></thead><tbody>${rows}</tbody></table></lf-table></lf-group></lf-dial>`,
    ),
    { packages: ["reading", "detail", "table"] },
  );
  await openPage(page, served.url);
  for (const width of [1440, 1100]) {
    await resized(page, width, 900);
    await page.locator("#r12").evaluate((row) => {
      scrollBy({ top: row.getBoundingClientRect().top - 300, behavior: "instant" });
    });
    await rendered(page);
    const bar = await boxOf(page.locator(".lf-dial-bar"));
    const first = await boxOf(page.locator("#rows thead th").first());
    const last = await boxOf(page.locator("#rows thead th").last());
    expect(bar.y).toBeCloseTo(0, 1);
    expect(first.y).toBeCloseTo(bar.y + bar.height, 1);
    // No row shows beside the dial, above the names.
    expect(bar.x).toBeLessThanOrEqual(first.x + 1);
    expect(bar.x + bar.width).toBeGreaterThanOrEqual(last.x + last.width - 1);
  }
  const reading = await page.evaluate(() => scrollY);
  await page.getByRole("radio", { name: /^Read/ }).focus();
  await page.keyboard.press("Shift+Tab");
  await page.keyboard.press("Tab");
  await expect(page.getByRole("radio", { name: /^Read/ })).toBeFocused();
  await rendered(page);
  expect(await page.evaluate(() => scrollY)).toBeCloseTo(reading, 0);
});
