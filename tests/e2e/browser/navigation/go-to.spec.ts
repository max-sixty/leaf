/** Go-to addresses: the `g` sequence's generated hints, the Page Map's destinations,
 *  and the links and new tabs they open. */
import fs from "node:fs";
import path from "node:path";
import type { Locator, Page } from "playwright/test";
import type * as Focus from "../../../in_page/focus.ts";
import type * as NavigationGoTo from "../../../in_page/navigation_go_to.ts";
import type * as Notices from "../../../in_page/notices.ts";
import type * as Revealing from "../../../in_page/revealing.ts";
import type * as ThreadReading from "../../../in_page/thread_reading.ts";
import {
  openPanelThread,
  openQuestions,
  pageComment,
  panelField,
  postUserEvent,
  saveSource,
} from "../../harness/actions.ts";
import { expect, test } from "../../harness/fixtures.ts";
import { inPage } from "../../harness/in-page.ts";
import { PANEL_PAGE } from "../../harness/pages.ts";
import { leafPage, LONG_PAGE } from "../../harness/serve.ts";
import {
  addressCode,
  allowClipboard,
  copiedText,
  expectPanelSays,
  heldFrames,
  observeLiveRegion,
  oneFrame,
  openPage,
  panelControl,
  panelSettled,
  panelTab,
  pressVisible,
  rendered,
  resized,
  scrollSettled,
  told,
} from "../../harness/waits.ts";
import { lineKey } from "../drafts/helpers.ts";
import { commentOn, openNewPage } from "../margin/helpers.ts";
import { appendAgentReply, appendComment, LANDING_WORDS } from "../threads/support.ts";
import {
  addressCodes,
  ADDRESSED_PAGE,
  anchoredComment,
  BINDING_BADGE_PAGE,
  CHIPS,
  CONTROL_LABEL_PAGE,
  expectWalkPosition,
  goToAddress,
  ROUTE_CHIPS,
  withDeckKeys,
} from "./helpers.ts";

test.use({ watchShifts: false });

const focusInPage = inPage<typeof Focus>("tests/in_page/focus.js");
const goToInPage = inPage<typeof NavigationGoTo>("tests/in_page/navigation_go_to.js");
const noticesInPage = inPage<typeof Notices>("tests/in_page/notices.js");
const revealingInPage = inPage<typeof Revealing>("tests/in_page/revealing.js");
const threadReading = inPage<typeof ThreadReading>("tests/in_page/thread_reading.js");

const CROWDED_PAGE = leafPage(
  "crowded",
  `
<h1 id="t">Crowded</h1>
<p id="notes">Claims rest on sources<a id="fn1" href="#s1">1</a><a id="fn2" href="#s2">2</a><a
id="fn3" href="#s3">3</a> and are checked below.</p>
<details id="dsc"><summary id="dsc-head"><a id="lk-sum" href="#s1">The sources</a></summary>
<p id="s1">One.</p><p id="s2">Two.</p><p id="s3">Three.</p></details>
`,
);

const FOOTED_PAGE = leafPage(
  "footed",
  '<h1 id="t">Footed</h1>\n' +
    Array.from(
      { length: 9 },
      (_, i) =>
        `<p id="p${i}"><a id="lk${i}" href="#t">Source ${i}</a> says so, at some length, with ` +
        "words enough to carry the paragraph onto a second line. ".repeat(2) +
        "</p>",
    ).join("\n"),
);

const DENSE_LINKS = leafPage(
  "dense links",
  '<h1 id="top">Dense</h1>' +
    Array.from(
      { length: 120 },
      (_, i) =>
        `<p><a id="lk${i}" href="#top">Link number ${i} on a dense page</a></p>`,
    ).join(""),
);

const SLOTTED_STRIP = leafPage(
  "slotted links",
  '<h1 id="t">Slotted</h1><div id="strip">' +
    '<p style="margin: 0; block-size: 120px">Prose before the links.</p>' +
    Array.from(
      { length: 10 },
      (_, n) =>
        `<p style="margin: 0; line-height: 40px"><a id="link${n}" href="#t">Link ${n}</a></p>`,
    ).join("") +
    "</div>",
);

const THREE_LINE_PATCH =
  "diff --git a/app.py b/app.py\n--- a/app.py\n+++ b/app.py\n" +
  "@@ -1,2 +1,2 @@\n-old\n+new\n same\n";

const chipFor = (page: Page, target: string) =>
  page.locator(`${CHIPS}[data-lf-go-to-target="${target}"]`);

async function armGoTo(page: Page): Promise<void> {
  await page.keyboard.press("g");
  await expect(page.locator(CHIPS).first()).toBeVisible();
}

/** Walk the armed map aloud, each hint once, returning `[routeLabel, code]` pairs in order
 *  without collapsing repeated announcements. */
async function heardList(page: Page): Promise<readonly (readonly [string, string])[]> {
  await rendered(page);
  const live = page.locator(".lf-live");
  await expect(live).toHaveText(/^Go to — \d+ visible target/);
  const count = await page.locator(CHIPS).count();
  const heard: string[] = [];
  for (let i = 0; i < count; i += 1) {
    await page.keyboard.press("Tab");
    await expect(live).toHaveText(/^Hint \S+: /);
    if (heard.length > 0) {
      await expect(live).not.toHaveText(heard.at(-1)!);
    }
    heard.push((await live.textContent()) ?? "");
  }
  return heard.map((one) => {
    const match = /^Hint (\S+): (.+?)\.? Enter.*$/.exec(one);
    expect(match, `unexpected live text: ${one}`).not.toBeNull();
    return [match![2]!, match![1]!] as const;
  });
}

/** Walk the armed map aloud, each hint once, returning `{ routeLabel: code }`. */
async function heardRoutes(page: Page): Promise<Record<string, string>> {
  return Object.fromEntries(await heardList(page));
}

test("external link marks survive text redraw, unrelated revisions, and detached shadow-stage arrival", async ({
  page,
  serve,
}) => {
  const source = leafPage(
    "kept link",
    '<h1 id="t">Links</h1><p id="holder">Read <a id="ext" ' +
      'href="https://example.com/source">the source</a> first.</p>' +
      '<p id="other">Other words.</p>',
  );
  const served = await serve(source);
  await openPage(page, served.baseUrl);

  await test.step("redrawing link words and an unrelated revision preserve the element and mark", async () => {
    const link = page.locator("#ext");
    await expect(link).toHaveAttribute("data-lf-external", "");
    await expect(page.locator("#ext ~ *")).toHaveCount(0);
    await link.evaluate((el) =>
      el.replaceChildren(document.createTextNode("the cited source")),
    );
    await rendered(page);
    await expect(link).toHaveAttribute("data-lf-external", "");

    await page.evaluate(() => {
      (window as Window & { keptLink?: Element | null }).keptLink =
        document.getElementById("ext");
    });
    await saveSource(
      served,
      page,
      source.replace("Other words.", "Revised other words."),
    );
    await expect(page.locator("#other")).toHaveText("Revised other words.");
    expect(
      await page.evaluate(
        () =>
          (window as Window & { keptLink?: Element | null }).keptLink ===
          document.getElementById("ext"),
      ),
    ).toBe(true);
    await expect(link).toHaveAttribute("data-lf-external", "");
  });

  await test.step("a shadow stage populated while detached marks its external link on arrival", async () => {
    await goToInPage.call(
      "stageLinkBeforeHost",
      page,
      "https://example.com/staged",
      "staged source",
    );
    await expect(page.getByRole("link", { name: "staged source" })).toHaveAttribute(
      "data-lf-external",
      "",
    );
  });
});

test("a link hint leaves a newer gesture where it is", async ({ page, serve }) => {
  const html = leafPage(
    "held link",
    `
<h1>Held link</h1>
<p><a id="internal" href="#arrival">Read the conclusion</a>.</p>
<p><button id="elsewhere" type="button">Elsewhere</button></p>
<div style="height: 1600px"></div>
<section id="holder"><h2 id="arrival">Conclusion</h2></section>
`,
  );
  await openPage(page, (await serve(html)).url);
  await revealingInPage.call("holdRevealOf", page.locator("#holder"));
  await goToAddress(page, "Link", "internal");
  await page.waitForURL(/#arrival$/);
  await revealingInPage.waitFor("revealStarted", page);
  await page.locator("#elsewhere").click();
  await revealingInPage.call("releaseReveal", page);
  await oneFrame(page);
  await oneFrame(page);
  await expect(page.locator("#elsewhere")).toBeFocused();
  await expect(page.locator("#arrival")).not.toBeInViewport();
});

test("generated hints include links revealed by a page widget", async ({
  page,
  serve,
}) => {
  const html = leafPage(
    "generated page links",
    `
<h1>Migration plan</h1>
<lf-toc id="contents"></lf-toc>
<section><h2>Prepare</h2><p>Take a snapshot.</p></section>
<div style="height: 700px"></div>
<section><h2 id="move">Move</h2><p>Shift one cohort at a time.</p></section>
<div style="height: 700px"></div>
<section><h2 id="verify">Verify</h2><p>Compare the totals.</p></section>
`,
    { layout: "column" },
  );
  await openPage(page, (await serve(html)).url);
  await resized(page, 1400, 900);
  const nav = page.getByRole("navigation", { name: "On this page" });
  const links = nav.getByRole("link");
  await expect(links).toHaveCount(4);
  await expect(links.first()).toHaveCSS("opacity", "0");

  await page.keyboard.press("g");
  const chips = page.locator(`${CHIPS}[data-lf-go-to-kind="Link"]`);
  await expect(chips).toHaveCount(4);
  const firstCode = (await chips.first().getAttribute("data-lf-hint-code"))!;
  expect(firstCode).toBeTruthy();
  await page.keyboard.press("Tab");
  await expect(page.locator(".lf-live")).toHaveText(
    `Hint ${firstCode}: Link, Migration plan. Enter go to target`,
  );
  const code = (await chips.nth(1).getAttribute("data-lf-hint-code"))!;
  expect(code).toBeTruthy();
  await page.keyboard.type(code);
  const prepare = page.getByRole("heading", { name: "Prepare", exact: true });
  await expect(prepare).toBeFocused();
  await expect(prepare).toBeInViewport();
});

test("go to skips targets whose chip corner is covered", async ({ page, serve }) => {
  const html = leafPage(
    "covered chip corners",
    `
<h1>Covered chip corners</h1>
<lf-toc id="contents"></lf-toc>
<section>
  <h2>First</h2>
  <details><summary id="wide-fold">Settled</summary><p>Detail.</p></details>
  <input id="wide-field" type="text" placeholder="Add another option..." />
  <div class="stage">
    <p class="under">Underlying prose beneath the round control's corner.</p>
    <button id="round-btn" type="button" aria-label="Choose"></button>
  </div>
</section>
<div style="height: 700px"></div>
<section><h2>Second</h2><p>More prose.</p></section>
`,
    {
      head: `<style>
  #wide-fold { display: block; width: 100%; }
  #wide-field { display: block; width: 100%; box-sizing: border-box; }
  .stage { position: relative; margin-top: 12px; }
  .under { margin: 0; padding: 12px; }
  #round-btn {
    position: absolute; top: 4px; right: 12px;
    width: 24px; height: 24px; padding: 0; border-radius: 50%;
  }
</style>`,
      layout: "column",
    },
  );
  await openPage(page, (await serve(html)).url);
  await resized(page, 960, 760);
  await page.keyboard.press("g");
  await expect(page.locator(`${CHIPS}[data-lf-go-to-kind="Link"]`)).toHaveCount(3);
  await expect(chipFor(page, "round-btn")).toHaveCount(1);
  await expect(chipFor(page, "wide-fold")).toHaveCount(0);
  await expect(chipFor(page, "wide-field")).toHaveCount(0);

  await page.keyboard.press("Escape");
  await resized(page, 1920, 900);
  await page.keyboard.press("g");
  await expect(chipFor(page, "wide-fold")).toHaveCount(1);
  await expect(chipFor(page, "wide-field")).toHaveCount(1);
  expect(
    await page.evaluate(
      () =>
        document.querySelector("#contents li a")!.getBoundingClientRect().right <
        document.getElementById("wide-fold")!.getBoundingClientRect().left,
    ),
  ).toBe(true);
});

test("generated hints fit the visible screen", async ({ page, serve }) => {
  const html = leafPage(
    "addresses at the edges",
    `
<h1 id="top">Addresses at the edges</h1>
<nav id="edges" aria-label="Edge links">
  <a id="left" href="#top">Left</a>
  <a id="right" href="#top">Right</a>
  <a id="bottom" href="#top">Bottom</a>
  <a id="at-top" href="#top">At the top</a>
  <a id="over-top" href="#top">Over the top</a>
  <a id="crowded-left" href="#top">Crowded left</a>
  <a id="crowded-neighbor" href="#top">Crowded neighbor</a>
</nav>
`,
    {
      head: `<style>
  #edges a { position: fixed; display: block; width: 1px; height: 20px;
    overflow: hidden; white-space: nowrap; }
  #left { left: 1px; top: 200px; }
  #right { left: calc(100vw - 1px); top: 280px; }
  #bottom { top: calc(100vh - 1px); }
  #at-top { left: 45vw; top: 1px; }
  #over-top { left: 60vw; top: -8px; }
  #crowded-left { left: 1px; top: 400px; }
  #crowded-neighbor { left: 80px; top: 400px; }
</style>`,
    },
  );
  await openPage(page, (await serve(html)).url);
  const overTop = page.locator("#over-top");
  await overTop.evaluate((link) => {
    (link as HTMLElement).style.top = "-18px";
    link.addEventListener("click", () => {
      (link as HTMLElement).dataset["activated"] = "true";
    });
  });
  await page.locator("#bottom").evaluate((link) => {
    const panel = document.querySelector(".lf-floating-panel")!.getBoundingClientRect();
    (link as HTMLElement).style.left = `${(panel.left + panel.right) / 2}px`;
  });

  await armGoTo(page);
  const reading = await page.evaluate(() => ({
    width: document.documentElement.clientWidth,
    height: document.documentElement.clientHeight,
    chips: [
      ...document.querySelectorAll<HTMLElement>(
        '.lf-go-to-hints .lf-go-to-hint[data-lf-hint-code][data-lf-go-to-kind="Link"]',
      ),
    ].map((chip) => ({
      route: chip.textContent,
      code: chip.dataset["lfHintCode"],
      target: chip.dataset["lfGoToTarget"],
      shown: chip.checkVisibility({ visibilityProperty: true }),
      ...(chip.getBoundingClientRect().toJSON() as DOMRect),
    })),
  }));
  expect(reading.chips).toHaveLength(7);
  expect(reading.chips.filter((c) => !c.shown).map((c) => c.target)).toEqual([
    "bottom",
  ]);
  for (const chip of reading.chips) {
    if (!chip.shown) continue;
    expect(chip.left).toBeGreaterThanOrEqual(0);
    expect(chip.left).toBeLessThan(chip.right);
    expect(chip.right).toBeLessThanOrEqual(reading.width);
    expect(chip.top).toBeGreaterThanOrEqual(0);
    expect(chip.top).toBeLessThan(chip.bottom);
    expect(chip.bottom).toBeLessThanOrEqual(reading.height);
    expect(chip.route).toBe(chip.code);
  }

  const underCode = await addressCode(page, "Link", "over-top");
  const underIndex = await page
    .locator(CHIPS)
    .evaluateAll(
      (chips, code: string) =>
        chips.findIndex((c) => (c as HTMLElement).dataset["lfHintCode"] === code),
      underCode,
    );
  for (let i = 0; i <= underIndex; i += 1) {
    await page.keyboard.press("Tab");
  }
  await expect(page.locator(".lf-live")).toHaveText(
    `Hint ${underCode}: Link, Over the top. Enter go to target`,
  );
  await page.keyboard.press("Enter");
  await expect(overTop).toHaveAttribute("data-activated", "true");
  await expect(page.locator("#top")).toBeFocused();

  await page.keyboard.press("g");
  const neighborCode = await addressCode(page, "Link", "crowded-neighbor");
  await page.keyboard.type(neighborCode);
  await expect(page.locator(CHIPS)).toHaveCount(0);
  await expect(page.locator("#top")).toBeFocused();

  const bottom = page.locator("#bottom");
  await bottom.evaluate((link) =>
    link.addEventListener("click", () => {
      (link as HTMLElement).dataset["activated"] = "true";
    }),
  );
  await page.keyboard.press("g");
  await page.keyboard.type(await addressCode(page, "Link", "bottom"));
  await expect(bottom).toHaveAttribute("data-activated", "true");
});

test("a transient notice does not move generated address hints", async ({
  page,
  serve,
}) => {
  await openPage(page, (await serve(ADDRESSED_PAGE)).url);
  await resized(page, 1920, 800);
  await page.evaluate(() => document.scrollingElement!.scrollTo(0, 0));
  await page.locator("#lk2").evaluate((node) => {
    Object.assign((node as HTMLElement).style, {
      position: "fixed",
      right: "18px",
      bottom: "18px",
    });
  });

  await page.keyboard.press("g");
  const fixedSelector = `${CHIPS}[data-lf-go-to-kind="Link"][data-lf-go-to-target="lk2"]`;
  const fixedHint = page.locator(fixedSelector);
  await expect(fixedHint).toBeVisible();
  const quietTop = await fixedHint.evaluate((el) => el.getBoundingClientRect().top);
  await page.keyboard.press("Escape");
  await expect(fixedHint).toHaveCount(0);

  await noticesInPage.call("say", page, "Moved to Done.");
  await expect(page.locator(".lf-fp-field leaf-text")).toHaveAttribute(
    "data-lf-says",
    "notice",
  );
  await page.keyboard.press("g");
  await expect(fixedHint).toBeVisible();
  expect(await fixedHint.evaluate((el) => el.getBoundingClientRect().top)).toBe(
    quietTop,
  );
  await expect(page.locator(".lf-fp-field leaf-text")).toHaveAttribute(
    "data-lf-says",
    "notice",
  );
});

test("adjacent footnote markers keep their codes without chips", async ({
  page,
  serve,
}) => {
  await openPage(page, (await serve(CROWDED_PAGE)).url);
  await resized(page, 1280, 800);
  await page.keyboard.press("g");
  await expect(page.locator(ROUTE_CHIPS)).toHaveCount(5);

  const shown = await addressCodes(page, ROUTE_CHIPS);
  const markers = new Set([
    await addressCode(page, "Link", "fn1"),
    await addressCode(page, "Link", "fn2"),
    await addressCode(page, "Link", "fn3"),
  ]);
  expect(shown).toHaveLength(2);
  expect(shown.filter((code) => markers.has(code))).toEqual([]);

  const walked = page.locator(`${ROUTE_CHIPS}.lf-current`);
  for (let i = 0; i < 5; i += 1) {
    await page.keyboard.press("Tab");
    if (
      (await walked.count()) > 0 &&
      markers.has((await walked.getAttribute("data-lf-hint-code")) ?? "")
    ) {
      break;
    }
  }
  await expect(walked).toBeVisible();
  expect(await addressCodes(page, ROUTE_CHIPS)).toHaveLength(3);
  await page.keyboard.type(await addressCode(page, "Link", "fn1"));
  await page.waitForURL(/#s1$/);
});

test("the walk's chip is drawn over the chips beside it", async ({ page, serve }) => {
  const rows = Array.from(
    { length: 12 },
    (_, at) => `<a href="#top">row ${at}</a>`,
  ).join("");
  const html = leafPage(
    "Short rows",
    `<style>#rows { position: absolute; left: 0 } #rows a { display: block; font-size: 10px; line-height: 12px }</style>` +
      `<h1 id="top">Short rows</h1><div id="rows">${rows}</div>`,
  );
  await openPage(page, (await serve(html)).url);
  await armGoTo(page);
  const shown = new Set(await addressCodes(page, ROUTE_CHIPS));
  const walked = page.locator(`${ROUTE_CHIPS}.lf-current`);
  for (let i = 0; i < 12; i += 1) {
    await page.keyboard.press("Tab");
    const code = await walked.getAttribute("data-lf-hint-code");
    if (code && !shown.has(code)) break;
  }
  const walkedCode = (await walked.getAttribute("data-lf-hint-code"))!;
  expect(shown.has(walkedCode)).toBe(false);
  await rendered(page);
  const rect = (await walked.boundingBox())!;
  const clip = {
    x: rect.x + 3,
    y: rect.y + 3,
    width: rect.width - 6,
    height: rect.height - 6,
  };
  const drawn = await page.screenshot({ clip });
  await page.addStyleTag({
    content: ".lf-key-hint:not(.lf-current) { visibility: hidden !important }",
  });
  expect(Buffer.compare(await page.screenshot({ clip }), drawn)).toBe(0);
});

for (const [id, drawing] of [
  [
    "drawn",
    '<svg id="drawing" width="400" height="120"><foreignObject x="80" y="40" ' +
      'width="200" height="40"><div xmlns="http://www.w3.org/1999/xhtml">' +
      '<a id="run" href="#top">$ wt merge</a></div></foreignObject></svg>',
  ],
  [
    "scaled",
    '<svg id="drawing" width="400" height="120" viewBox="0 0 200 60">' +
      '<foreignObject x="40" y="20" width="100" height="20"><div ' +
      'xmlns="http://www.w3.org/1999/xhtml" style="padding-left: 60px; font-size: 8px">' +
      '<a id="run" href="#top">merge</a></div></foreignObject></svg>',
  ],
] as const) {
  test(`a chip stands beside a link in an svg drawing's html (${id})`, async ({
    page,
    serve,
  }) => {
    await openPage(
      page,
      (
        await serve(
          leafPage("Drawn terminal", `<h1 id="top">Drawn terminal</h1>${drawing}`),
        )
      ).url,
    );
    await armGoTo(page);
    await rendered(page);
    const chips = await page.evaluate((selector: string) => {
      const run = document.getElementById("run")!.getBoundingClientRect();
      return [...document.querySelectorAll<HTMLElement>(selector)].map((chip) => {
        const r = chip.getBoundingClientRect();
        const gap = Math.hypot(
          Math.max(run.left - r.right, r.left - run.right, 0),
          Math.max(run.top - r.bottom, r.top - run.bottom, 0),
        );
        return [
          chip.dataset["lfGoToKind"],
          chip.dataset["lfGoToTarget"],
          Math.round(gap),
        ];
      });
    }, CHIPS);
    expect(chips.some(([, , gap]) => gap === 0)).toBe(true);
  });
}

test("narrowing the map leaves every kept chip where it stood", async ({
  page,
  serve,
}) => {
  const rows = Array.from({ length: 24 }, (_, at) =>
    at % 2 === 0
      ? `<li><a href="#top">link ${at}</a></li>`
      : `<li><details><summary>fold ${at}</summary>more</details></li>`,
  ).join("");
  const html = leafPage(
    "Dense rows",
    `<h1 id="top">Dense rows</h1><ul id="rows">${rows}</ul>`,
    {
      head:
        "<style>#rows{list-style:none;padding:0;margin:0}" +
        "#rows li,#rows a,#rows details,#rows summary{all:unset;display:block;" +
        "font:12px/14px monospace}</style>",
    },
  );
  await openPage(page, (await serve(html)).url);
  await resized(page, 1280, 800);
  await page.keyboard.press("g");
  await expect(page.locator(ROUTE_CHIPS)).toHaveCount(24);
  await rendered(page);

  const readSeats = () =>
    page.evaluate(
      (selector: string) =>
        Object.fromEntries(
          [...document.querySelectorAll<HTMLElement>(selector)]
            .filter((chip) => chip.checkVisibility({ visibilityProperty: true }))
            .map((chip) => {
              const r = chip.getBoundingClientRect();
              return [chip.dataset["lfHintCode"]!, [r.left, r.top]] as const;
            }),
        ),
      ROUTE_CHIPS,
    );

  const whole = await readSeats();
  expect(Object.keys(whole)).toHaveLength(24);

  const letter = Object.keys(whole).find((code) => code.length === 2)![0]!;
  await page.keyboard.press(letter);
  await rendered(page);
  const typed = await readSeats();
  expect(Object.keys(typed).length).toBeGreaterThan(0);
  expect(Object.keys(typed).every((code) => code.startsWith(letter))).toBe(true);
  expect(
    Object.fromEntries(Object.keys(typed).map((code) => [code, whole[code]])),
  ).toEqual(typed);

  await page.keyboard.press("Escape");
  await page.keyboard.press("f");
  await rendered(page);
  const folds = await readSeats();
  expect(Object.keys(folds)).toHaveLength(12);
  expect(
    Object.fromEntries(Object.keys(folds).map((code) => [code, whole[code]])),
  ).toEqual(folds);
});

test("generated hints follow the page while it moves", async ({ page, serve }) => {
  await openPage(page, (await serve(DENSE_LINKS)).url);
  await resized(page, 1280, 900);
  await armGoTo(page);
  await rendered(page);

  const travel = await page.evaluate(async () => {
    const sel = ".lf-go-to-hints .lf-go-to-hint[data-lf-hint-code]";
    const code = [...document.querySelectorAll<HTMLElement>(sel)]
      .map((chip) => chip.dataset["lfGoToTarget"])
      .find((id) => {
        if (!id) return false;
        const top = document.getElementById(id)!.getBoundingClientRect().top;
        return top > 300 && top < 500;
      })!;
    const chipTop = () => {
      const chip = document.querySelector(
        `.lf-go-to-hint[data-lf-go-to-target="${code}"]`,
      );
      return chip ? chip.getBoundingClientRect().top : null;
    };
    const targetTop = () => document.getElementById(code)!.getBoundingClientRect().top;
    const before = { chip: chipTop(), target: targetTop() };
    const moving: { chips: number; gap: number | null; scroll: number }[] = [];
    document.scrollingElement!.scrollTo({ top: 180, behavior: "smooth" });
    for (let frame = 0; frame < 8; frame += 1) {
      await new Promise((painted) =>
        requestAnimationFrame(() => setTimeout(painted, 0)),
      );
      if (frame >= 3) {
        const ct = chipTop();
        moving.push({
          chips: document.querySelectorAll(sel).length,
          gap: ct === null ? null : targetTop() - ct,
          scroll: document.scrollingElement!.scrollTop,
        });
      }
    }
    return { before, moving };
  });

  expect(travel.before.chip).not.toBeNull();
  expect(travel.moving.filter((seen) => !seen.chips)).toEqual([]);
  const resting = travel.before.target - travel.before.chip!;
  expect(
    travel.moving.every(
      (seen) => seen.gap !== null && Math.abs(seen.gap - resting) < 2,
    ),
  ).toBe(true);
});

test(
  "a key go to has no use for takes it down",
  { tag: "@firefox" },
  async ({ page, serve }) => {
    await openPage(page, (await serve(DENSE_LINKS)).url);
    await resized(page, 1280, 900);
    const body = page.locator("body");
    const chips = page.locator(CHIPS);
    const field = page.locator(".lf-fp-field leaf-text");

    const goTo = async () => {
      await page.keyboard.press("g");
      await expect(chips.first()).toBeVisible();
      await rendered(page);
      return page.evaluate(() => scrollY);
    };

    let at = await goTo();
    await page.keyboard.press("F2");
    await expect(body).not.toHaveAttribute("data-lf-go-to-active", "");
    await expect(chips).toHaveCount(0);
    await rendered(page);
    expect(await page.evaluate(() => scrollY)).toBe(at);
    await expect(field).not.toHaveAttribute("placeholder", /No g/);

    at = await goTo();
    await page.keyboard.press("ArrowDown");
    await expect(body).not.toHaveAttribute("data-lf-go-to-active", "");
    await page.waitForFunction((start: number) => scrollY > start, at);
    await scrollSettled(page);

    await goTo();
    await page.keyboard.press(";");
    await expect(body).not.toHaveAttribute("data-lf-go-to-active", "");
    await expect(chips).toHaveCount(0);
    await expect(field).toHaveAttribute("placeholder", /No g ; shortcut here/);
  },
);

test("go to's keys reach no listener of the page's", async ({ page, serve }) => {
  await openPage(page, (await serve(withDeckKeys(DENSE_LINKS))).url);
  await resized(page, 1280, 900);
  await page.evaluate(() => {
    const win = window as Window & { bodyHeard?: string[] };
    win.bodyHeard = [];
    document.body.addEventListener("keydown", (event) => {
      win.bodyHeard!.push(event.key);
      if (event.key !== "g") event.preventDefault();
    });
  });
  const chips = page.locator(CHIPS);
  await page.keyboard.press("g");
  await expect(chips.first()).toBeVisible();
  await rendered(page);
  await page.keyboard.type(await addressCode(page, "Link", "lk8"));
  await page.waitForURL(/#top$/);
  await page.keyboard.press("g");
  await expect(chips.first()).toBeVisible();
  await rendered(page);
  await page.keyboard.press(";");
  await expect(page.locator("body")).not.toHaveAttribute("data-lf-go-to-active", "");
  expect(
    await page.evaluate(() => {
      const win = window as Window & { bodyHeard?: string[]; deckHeard?: string[] };
      return [win.bodyHeard, win.deckHeard];
    }),
  ).toEqual([["g", "g"], []]);
});

test("go to chips stand only near the window and reseat on resize's first frame", async ({
  page,
  serve,
}) => {
  await openPage(page, (await serve(DENSE_LINKS)).url);

  await test.step("chips stand only near the window across scroll", async () => {
    await resized(page, 1280, 600);
    await page.keyboard.press("g");
    await expect(page.locator(CHIPS).first()).toBeVisible();
    const near = page.locator('.lf-go-to-hint[data-lf-go-to-target="lk0"]');
    const far = page.locator('.lf-go-to-hint[data-lf-go-to-target="lk110"]');
    await expect(near).toHaveCount(1);
    await expect(far).toHaveCount(0);
    await page.mouse.move(640, 300);
    await page.evaluate(() => document.getElementById("lk110")!.scrollIntoView());
    await scrollSettled(page);
    await expect(far).toHaveCount(1);
    await expect(near).toHaveCount(0);
    await page.keyboard.press("Escape");
    await page.evaluate(() => window.scrollTo(0, 0));
    await scrollSettled(page);
  });

  await test.step("a window resize seats chips in the first frame it draws", async () => {
    await resized(page, 1280, 900);
    await armGoTo(page);
    await rendered(page);
    const before = await page.evaluate(() => {
      const chipsOnTargets = () =>
        [
          ...document.querySelectorAll<HTMLElement>(
            ".lf-go-to-hints .lf-go-to-hint[data-lf-hint-code][data-lf-go-to-target]",
          ),
        ]
          .filter((chip) => chip.checkVisibility({ visibilityProperty: true }))
          .map((chip) => {
            const c = chip.getBoundingClientRect();
            const t = document
              .getElementById(chip.dataset["lfGoToTarget"]!)!
              .getBoundingClientRect();
            const off = Math.max(
              t.top - c.bottom,
              c.top - t.bottom,
              t.left - c.right,
              c.left - t.right,
              0,
            );
            return off <= c.height;
          });
      const win = window as Window & { lfSeated?: boolean[] };
      delete win.lfSeated;
      addEventListener(
        "resize",
        () =>
          requestAnimationFrame(() => {
            win.lfSeated = chipsOnTargets();
          }),
        { once: true },
      );
      return chipsOnTargets();
    });
    expect(before.every(Boolean)).toBe(true);
    await page.setViewportSize({ width: 420, height: 900 });
    await page.waitForFunction(
      () => (window as Window & { lfSeated?: boolean[] }).lfSeated !== undefined,
    );
    const seated = await page.evaluate(
      () => (window as Window & { lfSeated?: boolean[] }).lfSeated ?? [],
    );
    expect(seated.length).toBeGreaterThan(0);
    expect(seated.every(Boolean)).toBe(true);
  });
});

test("a map armed as a walk lands names what the landed page shows", async ({
  browser,
  serve,
}) => {
  const source = LONG_PAGE.replace(
    "<p id='p20'>Paragraph 20.",
    "<p id='p20'>Paragraph 20. <a href='#p20'>Mid</a>",
  ).replace(
    "<p id='p42'>Paragraph 42.",
    "<p id='p42'>Paragraph 42. <a id='near' href='#p42'>Near</a>",
  );
  const served = await serve(source, {
    events: [anchoredComment("p41", "Paragraph 41.")],
  });

  const hints = async (during: boolean) => {
    const page = await openPage(await browser.newPage(), served.url);
    await resized(page, 1440, 900);
    await page.locator("#p20 a").focus();
    await scrollSettled(page);
    await rendered(page);
    if (during) {
      await heldFrames(page, async () => {
        await page.keyboard.press("t");
        await page.keyboard.press("g");
      });
    } else {
      await page.keyboard.press("t");
      await scrollSettled(page);
      await rendered(page);
      await page.keyboard.press("g");
    }
    await scrollSettled(page);
    await rendered(page);
    await expect(page.locator(CHIPS).first()).toBeVisible();
    return page.evaluate(
      (sel: string) =>
        [...document.querySelectorAll<HTMLElement>(sel)]
          .map(
            (chip) => `${chip.dataset["lfGoToKind"]} ${chip.dataset["lfGoToTarget"]}`,
          )
          .sort(),
      CHIPS,
    );
  };

  const after = await hints(false);
  expect(after).toContain("Link near");
  expect(await hints(true)).toEqual(after);
});

test("go to follows the shadow scroller its slotted links scroll in", async ({
  page,
  serve,
}) => {
  await openPage(page, (await serve(SLOTTED_STRIP)).url);
  await page.evaluate(() => {
    document.getElementById("strip")!.attachShadow({ mode: "open" }).innerHTML =
      '<div id="box" style="block-size: 120px; overflow: auto"><slot></slot></div>';
  });
  await rendered(page);
  await armGoTo(page);

  const namedLinks = async () =>
    (
      await page
        .locator(CHIPS)
        .evaluateAll((chips) =>
          chips.map((c) => (c as HTMLElement).dataset["lfGoToTarget"] ?? ""),
        )
    )
      .filter((t) => t.startsWith("link"))
      .sort();

  await rendered(page);
  expect(await namedLinks()).toEqual([]);
  for (const [top, inView] of [
    [120, ["link0", "link1", "link2"]],
    [360, ["link6", "link7", "link8"]],
  ] as const) {
    await page.evaluate((y: number) => {
      document.getElementById("strip")!.shadowRoot!.getElementById("box")!.scrollTop =
        y;
    }, top);
    await expect(chipFor(page, inView[0])).toHaveCount(1);
    await rendered(page);
    expect(await namedLinks()).toEqual([...inView]);
  }
});

test("a page target's hint is never drawn on the panel", async ({ page, serve }) => {
  await openPage(page, (await serve(FOOTED_PAGE)).url);
  await resized(page, 900, 700);
  await armGoTo(page);

  const room = await page.evaluate(
    () =>
      document.scrollingElement!.scrollHeight - document.scrollingElement!.clientHeight,
  );
  const fouled: string[] = [];
  for (let i = 0; i <= 20; i += 1) {
    await page.evaluate(
      (top: number) => document.scrollingElement!.scrollTo(0, top),
      Math.round((room * i) / 20),
    );
    await rendered(page);
    const hits = await page.evaluate(() => {
      const bar = document.querySelector(".lf-floating-panel")!.getBoundingClientRect();
      const hit = (a: DOMRect, b: DOMRect) =>
        a.left < b.right && b.left < a.right && a.top < b.bottom && b.top < a.bottom;
      return [
        ...document.querySelectorAll(
          '.lf-go-to-hints .lf-go-to-hint[data-lf-hint-code][data-lf-go-to-kind="Link"]',
        ),
      ]
        .filter((chip) => hit(chip.getBoundingClientRect(), bar))
        .map(
          (chip) =>
            `${chip.textContent} at ${Math.round(document.scrollingElement!.scrollTop)}`,
        );
    });
    fouled.push(...hits);
  }
  expect(fouled).toEqual([]);
});

test("the g chord opens an empty page map", async ({ page, serve }) => {
  const html = leafPage(
    "Empty Page Map",
    "<h1>Empty Page Map</h1><p>No activity yet.</p>",
  );
  await openPage(page, (await serve(html)).url);
  await expect(page.locator(".lf-page-map-action")).toHaveCount(0);
  await page.keyboard.press("g");
  await page.keyboard.press("Shift+p");

  const sheet = page.locator(".lf-page-map-dialog");
  await expect(sheet).toBeVisible();
  await expect(
    sheet.getByRole("searchbox", {
      name: "Find an action, status or location in Page Map",
    }),
  ).toBeFocused();

  const header = sheet.locator(".lf-dialog-head");
  const close = header.getByRole("button", { name: "Close Page Map", exact: true });
  const cross = close.locator('svg[data-lf-symbol="cross"]');
  await expect(cross).toHaveCount(1);
  const headerBox = (await header.boundingBox())!;
  const inkEnd = await cross.evaluate((svg) => {
    const el = svg as unknown as SVGGraphicsElement;
    const box = el.getBBox();
    const at = el.getScreenCTM()!;
    return (
      at.a *
        (box.x + box.width + Number.parseFloat(getComputedStyle(svg).strokeWidth) / 2) +
      at.e
    );
  });
  expect(Math.abs(inkEnd - (headerBox.x + headerBox.width))).toBeLessThanOrEqual(1);
  await expect(sheet).toContainText("Nothing here yet");
  await expect(sheet.locator(".lf-page-map-action")).toHaveCount(0);
});

test("an armed go to names itself, Leaf's own controls, and menu-row keys without hinting its close controls", async ({
  page,
  serve,
}) => {
  const html = leafPage(
    "Own controls",
    '<h1 id="top">Own controls</h1><p><a id="one" href="#top">One</a></p>',
  );
  await openPage(page, (await serve(html)).url);

  await test.step("armed Go to names itself beside its exit control across filters", async () => {
    const field = page.locator(".lf-fp-field leaf-text");
    const name = page.locator(".lf-fp-mode");
    const leave = page.locator('.lf-fp-row > .lf-fp-exit[aria-label="Close Go to"]');
    await page.locator("body").focus();
    await armGoTo(page);
    await expect(name).toHaveText("Go to");
    await expect(leave).toBeVisible();
    await expect(field).toHaveAttribute("placeholder", / · Close esc$/);
    await expect(field).not.toHaveAttribute("placeholder", /Go-to/);

    await page.keyboard.press("h");
    await expect(page.locator(`${CHIPS}:visible`)).toHaveCount(1);
    await expect(name).toHaveText("Go to · hyperlinks");
    await expect(field).not.toHaveAttribute("placeholder", /Close/);
    await page.keyboard.press("Escape");
    await expect(name).toHaveText("Go to");
    await expect(field).toHaveAttribute("placeholder", / · Close esc$/);
    await page.keyboard.press("t");
    await expect(name).toHaveText("Go to · threads");
    await expect(field).toHaveAttribute("placeholder", "No visible threads");
    await leave.click();
    await expect(page.locator("body")).not.toHaveAttribute("data-lf-go-to-active", "");
    await expect(page.locator(".lf-live")).toHaveText("Go to cancelled");
    await expect(name).toBeHidden();
    await expect(leave).toHaveCount(0);
  });

  await test.step("Go to names Leaf's panel controls and tabs without hinting its close controls", async () => {
    const panel = page.locator(".lf-floating-panel");
    await page.keyboard.press("g");
    await page.keyboard.press("Shift+t");
    await expect(panel).toHaveAttribute("data-lf-open", "threads");
    await armGoTo(page);
    await expect(page.locator(".lf-fp-row > .lf-fp-exit")).toHaveAccessibleName(
      "Close Go to",
    );
    const routes = await heardRoutes(page);
    for (const expected of [
      "Link, One",
      "Control, Menu",
      "Control, Questions 0",
      "Control, Threads 0",
      "Field, Comment on the page",
    ]) {
      expect(routes).toHaveProperty(expected);
    }
    expect(routes["Field, Comment on the page"]).toBe("C");
    expect(
      Object.keys(routes).filter((r) => r.includes("Go to") || r.includes("esc")),
    ).toEqual([]);
    for (const [label, heard] of [
      ["Menu", "Menu"],
      ["Questions", "Questions 0"],
      ["Threads", "Threads 0"],
    ] as const) {
      const tab = (await page.locator(".lf-fp-tab", { hasText: label }).boundingBox())!;
      const chip = (await page
        .locator(`${CHIPS}[data-lf-hint-code="${routes[`Control, ${heard}`]}"]`)
        .boundingBox())!;
      const midX = chip.x + chip.width / 2;
      const midY = chip.y + chip.height / 2;
      expect(midX).toBeGreaterThan(tab.x + 2);
      expect(midY).toBeGreaterThan(tab.y + 2);
    }
    expect(routes["Control, Questions 0"]).toBe("Q");
    expect(routes["Control, Find a thread or message"]).toBe("/");

    await page.keyboard.press("Escape");
    await expect(page.locator("body")).not.toHaveAttribute("data-lf-go-to-active", "");
    await armGoTo(page);
    await page.keyboard.type(routes["Control, Menu"]!);
    await expect(panel).toHaveAttribute("data-lf-open", "menu");
    await expect(page.locator(".lf-fp-tab", { hasText: "Menu" })).toBeFocused();
    await page.keyboard.press("g");
    await page.keyboard.press("Shift+q");
    await expect(panel).toHaveAttribute("data-lf-open", "work-list");
  });

  await test.step("a menu row a Go to key runs wears that key", async () => {
    await page.locator(".lf-fp-tab", { hasText: "Menu" }).click();
    await page.locator(".lf-fp-item", { hasText: "Annotations" }).click();
    const row = page.locator(".lf-fp-item", { hasText: "Hide annotations" });
    await expect(row.locator(".lf-fp-end")).toHaveText(/^\s*g\s*H\s*$/);
    await page.keyboard.press("g");
    const chip = page.locator(`${CHIPS}[data-lf-hint-code="H"]`);
    await expect(chip).toBeVisible();
    const box = (await row.boundingBox())!;
    const at = (await chip.boundingBox())!;
    const midY = at.y + at.height / 2;
    expect(midY).toBeGreaterThanOrEqual(box.y);
    expect(midY).toBeLessThanOrEqual(box.y + box.height);
    await page.keyboard.press("Shift+h");
    await expect(page.locator("body")).not.toHaveAttribute("data-lf-go-to-active", "");
    await page.keyboard.press("g");
    await page.keyboard.press("Shift+q");
    await page.locator(".lf-fp-tab", { hasText: "Menu" }).click();
    await page.locator(".lf-fp-item", { hasText: "Annotations" }).click();
    await expect(
      page.locator(".lf-fp-item", { hasText: "Show annotations" }),
    ).toBeVisible();
  });
});

test("go to stands a jump wearing its key at each edge the page can reach", async ({
  page,
  serve,
}) => {
  await openPage(page, (await serve(LONG_PAGE)).url);
  const jumps = page.locator(".lf-page-jump");
  const keys = page.locator(`${CHIPS}[data-lf-go-to-kind="Page edge"]`);
  const atFoot = () =>
    page.evaluate(
      () => scrollY >= document.scrollingElement!.scrollHeight - innerHeight - 2,
    );

  const armed = async (...shown: string[]) => {
    await page.keyboard.press("g");
    await expect(keys).toHaveText(shown);
    await expect(jumps.locator("visible=true")).toHaveCount(shown.length);
    for (let i = 0; i < shown.length; i += 1) {
      const key = shown[i]!;
      const chip = (await keys
        .filter({ hasText: new RegExp(`^${key}$`) })
        .boundingBox())!;
      const jump = (await jumps.locator("visible=true").nth(i).boundingBox())!;
      expect(chip.x + chip.width).toBeLessThanOrEqual(jump.x);
      expect(
        Math.abs(chip.y + chip.height / 2 - (jump.y + jump.height / 2)),
      ).toBeLessThanOrEqual(1);
    }
  };

  await armed("G");
  await page.keyboard.press("Escape");
  await page.keyboard.press("d");
  await scrollSettled(page);
  await armed("g", "G");
  await goToInPage.call("recordSaidAndConfirmed", page);
  await heldFrames(page, async () => {
    await page.keyboard.press("Shift+g");
    expect(await atFoot()).toBe(true);
  });
  await expect(jumps.locator("visible=true")).toHaveCount(0);
  expect(await goToInPage.call("saidAndConfirmed", page)).toEqual([
    [["navigation.page.bottom", "Shift+g"]],
    1,
  ]);

  await scrollSettled(page);
  await armed("g");
  await goToInPage.call("recordSaidAndConfirmed", page);
  await jumps.locator("visible=true").click();
  expect(await page.evaluate(() => scrollY)).toBe(0);
  await expect(page.locator("body")).not.toHaveAttribute("data-lf-go-to-active", "");
  await expect(jumps.locator("visible=true")).toHaveCount(0);
  expect(await goToInPage.call("saidAndConfirmed", page)).toEqual([
    [["navigation.page.top", null]],
    0,
  ]);

  await scrollSettled(page);
  await page.keyboard.press("g");
  await expect(keys).toHaveText(["G"]);
  const live = page.locator(".lf-live");
  const total = await page.locator(CHIPS).count();
  const heard: string[] = [];
  let reached = false;
  for (let i = 0; i < total; i += 1) {
    await page.keyboard.press("Tab");
    await expect(live).toHaveText(/^Hint \S+: /);
    if (heard.length > 0) await expect(live).not.toHaveText(heard.at(-1)!);
    const text = (await live.textContent()) ?? "";
    heard.push(text);
    if (text.includes("Page edge")) {
      reached = true;
      break;
    }
  }
  expect(reached, `walk never reached page jump: ${JSON.stringify(heard)}`).toBe(true);
  await page.keyboard.press("Enter");
  await page.waitForFunction(
    () => scrollY >= document.scrollingElement!.scrollHeight - innerHeight - 2,
  );
  await expect(jumps.locator("visible=true")).toHaveCount(0);
});

test("a thread's jump wears the key that moves its messages while go to stands", async ({
  page,
  serve,
}) => {
  const served = await serve(PANEL_PAGE);
  const root = appendComment(served, `Opening turn. ${LANDING_WORDS}`, {
    anchor: { element: "how-store" },
  });
  for (let turn = 1; turn < 12; turn += 1) {
    served.appendEvent({
      kind: "reply",
      author: turn % 2 ? "agent" : "user",
      parent: root,
      text: `Turn ${turn}. ${LANDING_WORDS}`,
    });
  }
  await openPage(page, served.url);
  await resized(page, 1200, 880);
  await page.locator('[data-lf-margin-for="how-store"] .lf-margin-marker').click();
  const thread = page.locator(
    `.lf-margin-preview .lf-page-thread[data-lf-thread="${root}"]`,
  );
  const jump = thread.locator(
    '> .lf-thread-view > .lf-thread-jump[data-lf-jump="start"]',
  );
  await expect(jump).toBeVisible();
  await rendered(page);
  await page.keyboard.press("Escape");

  const armedChip = async () => {
    await page.keyboard.press("g");
    await expect(page.locator(CHIPS).first()).toBeVisible();
    const box = (await jump.boundingBox())!;
    const middle = box.y + box.height / 2;
    for (const chip of await page.locator(`${CHIPS}:visible`).all()) {
      const seat = await chip.boundingBox();
      if (
        seat &&
        Math.abs(seat.y + seat.height / 2 - middle) <= 1 &&
        box.x - 8 <= seat.x + seat.width &&
        seat.x + seat.width <= box.x
      ) {
        return (await chip.innerText()).trim();
      }
    }
    throw new Error("no chip beside the thread's jump");
  };

  expect(await armedChip()).toBe("g");
  await expect(page.locator('.lf-page-jump[data-lf-jump="start"]:visible')).toHaveCount(
    0,
  );
  await page.keyboard.press("p");
  await expect(page.locator("body")).not.toHaveAttribute("data-lf-go-to-active", "");
  await expect(jump).toBeVisible();
  const code = await armedChip();
  expect(code).toMatch(/^[a-z]+$/);
  expect(code).not.toBe("g");
});

test("go to names an arriving panel view and gives page-keyed controls their own keys", async ({
  page,
  serve,
}) => {
  const served = await serve(PANEL_PAGE);
  const root = appendComment(served, "Why forty?", { anchor: { element: "how-cap" } });
  await openPage(page, served.url);

  await test.step("Go to armed as a panel view replaces another names the arriving view stably", async () => {
    const panel = page.locator(".lf-floating-panel");
    await page.keyboard.press("g");
    await page.keyboard.press("Shift+q");
    await expect(panel).toHaveAttribute("data-lf-open", "work-list");
    await rendered(page);
    await page.keyboard.press("g");
    await page.keyboard.press("Shift+t");
    await page.evaluate(() => {
      const win = window as Window & { seenCodes?: string[] };
      win.seenCodes = [];
      const tick = () => {
        const codes = [
          ...document.querySelectorAll<HTMLElement>(
            ".lf-go-to-hint[data-lf-hint-code]",
          ),
        ]
          .filter((chip) => chip.checkVisibility({ visibilityProperty: true }))
          .map((chip) => chip.dataset["lfHintCode"]!)
          .sort()
          .join(" ");
        if (codes && win.seenCodes!.at(-1) !== codes) win.seenCodes!.push(codes);
        requestAnimationFrame(tick);
      };
      requestAnimationFrame(tick);
    });
    await page.keyboard.press("g");
    await expect(panel).toHaveAttribute("data-lf-open", "threads");
    await expect(page.locator(CHIPS).first()).toBeVisible();
    await rendered(page);
    const seen = await page.evaluate(
      () => (window as Window & { seenCodes?: string[] }).seenCodes ?? [],
    );
    expect(seen).toHaveLength(1);
    await heardRoutes(page);
    const view = (await page.locator(".lf-fp-view").boundingBox())!;
    const boxes = await page.locator(CHIPS).evaluateAll((chips) =>
      chips.map((c) => {
        const r = c.getBoundingClientRect();
        return { y: r.y, height: r.height };
      }),
    );
    expect(
      boxes.some(
        (b) =>
          b.y + b.height / 2 >= view.y && b.y + b.height / 2 <= view.y + view.height,
      ),
    ).toBe(true);
    await page.keyboard.press("Escape");
  });

  await test.step("Resolve wears r in its thread, a generated code from the page, and misses behind a filter", async () => {
    const view = await openPanelThread(page, root);
    await view.focus();

    const armedRoutes = async () => {
      await armGoTo(page);
      const routes = await heardRoutes(page);
      await page.keyboard.press("Escape");
      await expect(page.locator("body")).not.toHaveAttribute(
        "data-lf-go-to-active",
        "",
      );
      return routes;
    };

    const routes = await armedRoutes();
    expect(routes["Control, Resolve thread"]).toBe("r");
    expect(Object.values(routes)).toContain("o");
    const generated = Object.values(routes).filter((c) => /^[a-z]+$/.test(c));
    expect(
      generated.every(
        (c) => c === "r" || c === "o" || (!c.includes("r") && !c.includes("o")),
      ),
    ).toBe(true);

    await page.keyboard.press("g");
    await page.keyboard.press("p");
    const onPage = await armedRoutes();
    const resolveCode = onPage["Control, Resolve thread"]!;
    expect(resolveCode).toMatch(/^[a-z]+$/);
    expect(resolveCode).not.toBe("r");

    await view.focus();
    await armGoTo(page);
    await page.keyboard.press("h");
    await page.keyboard.press("r");
    await expect(page.locator("body")).not.toHaveAttribute("data-lf-go-to-active", "");
    await expect(
      page.locator(
        ".lf-fp-field .lf-compose-placeholder-words .lf-binding-sequence kbd",
      ),
    ).toHaveText(["g", "h", "r"]);
    expect(await threadReading.call("threadResolved", page, root)).toBe(false);

    await view.focus();
    await armGoTo(page);
    await page.keyboard.press("r");
    await expect(page.locator("body")).not.toHaveAttribute("data-lf-go-to-active", "");
    await threadReading.waitFor("threadResolved", page, [root]);
  });
});

test("the g chord selects a visible tab hint", async ({ page, serve }) => {
  await openPage(page, (await serve(CONTROL_LABEL_PAGE)).url);
  const tabs = page.locator("#projects .lf-tab-btn");
  await expect(tabs).toHaveCount(2);
  await expect(tabs.first()).toHaveAttribute("aria-selected", "true");

  await page.keyboard.press("g");
  await expect(page.locator(`${CHIPS}[data-lf-go-to-kind="Tab"]`)).toHaveCount(2);
  await page.keyboard.type(await addressCode(page, "Tab", "lf-tab-tab-bath"));

  await expect(tabs.nth(1)).toHaveAttribute("aria-selected", "true");
  await expect(tabs.nth(1)).toBeFocused();
  await expect(page.locator("#tab-bath")).not.toHaveAttribute("hidden", /.*/);
  await expect(page.locator("#tab-feeders")).toHaveAttribute("hidden", /.*/);
  await page.keyboard.press("ArrowLeft");
  await expect(tabs.first()).toBeFocused();
  await expectWalkPosition(page, null);
});

test("a message's controls wear chips only while they show", async ({
  page,
  serve,
}) => {
  const served = await serve(PANEL_PAGE);
  const root = appendComment(served, "Why forty?", { anchor: { element: "how-cap" } });
  appendAgentReply(
    served,
    root,
    "Forty is what the slowest device we ship on can hold.",
  );
  await openPage(page, served.url);
  const view = await openPanelThread(page, root);
  await focusInPage.call("releaseFocus", page);
  await page.mouse.move(4, 4);
  const react = view.locator(".lf-react-trigger");
  await expect(react).toHaveCSS("opacity", "0");
  await armGoTo(page);
  const routes = await heardRoutes(page);
  expect(routes).toHaveProperty("Control, Resolve thread");
  expect(routes).not.toHaveProperty("Control, Add reaction");

  await page.keyboard.press("Escape");
  await view.locator(".lf-msg").last().hover();
  await expect(react).toHaveCSS("opacity", "1");
  await armGoTo(page);
  expect(await heardRoutes(page)).toHaveProperty("Control, Add reaction");
});

test("a decision's picks keep their chips when go to arms on it", async ({
  page,
  serve,
}) => {
  await openPage(page, (await serve(BINDING_BADGE_PAGE)).url);
  await page.keyboard.press("q");
  await page.keyboard.press("Tab");
  await expect(page.locator("#c-heater .lf-key-badge")).toBeVisible();
  await page.keyboard.press("g");
  const routes = await heardRoutes(page);
  for (const name of ["Immersion heater", "Heated cable", "Break the ice"]) {
    expect(Object.keys(routes).some((r) => r.includes(name))).toBe(true);
  }
});

test("a copy control's code copies", async ({ browser, serve }) => {
  const html = leafPage(
    "Copy by code",
    '<h1 id="top">Copy by code</h1><pre id="run"><code>echo hello</code></pre>',
  );
  const served = await serve(html);
  const context = await browser.newContext();
  await allowClipboard(context);
  const page = await openPage(await context.newPage(), served.url);

  await page.evaluate(() => navigator.clipboard.writeText("kept"));
  await page.locator("#run").hover();
  await armGoTo(page);
  const routes = await heardRoutes(page);
  const copyCode = Object.entries(routes).find(([route]) =>
    route.includes("Copy"),
  )?.[1];
  expect(copyCode).toBeTruthy();
  await page.keyboard.press("Escape");

  const control = page.getByRole("button", { name: "Copy code", exact: true });
  const text = await copiedText(control, async () => {
    await page.keyboard.press("g");
    await page.keyboard.type(copyCode!);
  });
  expect(text.trim()).toBe("echo hello");
});

test("generated hints branch after the single-letter alphabet", async ({
  page,
  serve,
}) => {
  const links = Array.from(
    { length: 17 },
    (_, i) => `<a id="link-${i + 1}" href="#link-${i + 1}">link ${i + 1}</a>`,
  ).join("");
  const html = leafPage(
    "Dense links",
    `<h1>Dense links</h1><nav id="links">${links}</nav>`,
    {
      head: `<style>
  #links { display: grid; grid-template-columns: repeat(6, 1fr); gap: 8px; }
  #links a { display: block; padding: 6px; }
</style>`,
    },
  );
  await openPage(page, (await serve(html)).url);
  await armGoTo(page);
  const allCodes = await addressCodes(page);
  expect(allCodes).toContain("C");
  const codes = allCodes.filter((c) => c !== "C");
  expect(codes).toHaveLength(18);
  expect(new Set(codes).size).toBe(18);
  expect(codes.every((c) => /^[a-z]+$/.test(c))).toBe(true);
  for (const code of codes) {
    expect(codes.some((other) => other !== code && other.startsWith(code))).toBe(false);
  }

  const reserved = new Set(await goToInPage.call("namedLetters", page));
  expect(reserved.size).toBeGreaterThan(0);
  expect([...codes.join("")].some((ch) => reserved.has(ch))).toBe(false);
  const singleLetters = new Set(codes.filter((c) => c.length === 1));
  const branched = codes.filter((c) => c.length === 2);
  expect(singleLetters.size + branched.length).toBe(codes.length);
  expect(branched.length).toBeGreaterThan(1);
  expect(new Set(branched.map((c) => c[0])).size).toBe(1);

  const prefix = branched[0]![0]!;
  const expectedAlphabet = new Set(
    [..."abcdefghijklmnopqrstuvwxyz"].filter((ch) => !reserved.has(ch)),
  );
  expect(new Set([...singleLetters, prefix])).toEqual(expectedAlphabet);

  const continuingHint = page.locator(
    `${CHIPS}[data-lf-hint-code="${branched[0]}"] .lf-binding-sequence`,
  );
  const sequenceSize = await continuingHint.evaluate((sequence) => {
    const win = window as Window & {
      __lfContinuingHint?: Element;
      __lfContinuingKey?: Element | null;
    };
    win.__lfContinuingHint = sequence;
    win.__lfContinuingKey = sequence.querySelector("kbd");
    const box = sequence.getBoundingClientRect();
    return { width: box.width, height: box.height };
  });
  await page.keyboard.press(prefix);
  expect(await addressCodes(page)).toEqual(branched);
  const keptNodes = await continuingHint.evaluate((sequence) => {
    const win = window as Window & {
      __lfContinuingHint?: Element;
      __lfContinuingKey?: Element | null;
    };
    return (
      sequence === win.__lfContinuingHint &&
      sequence.querySelector("kbd") === win.__lfContinuingKey
    );
  });
  expect(keptNodes).toBe(true);
  const continuedSize = await continuingHint.evaluate((sequence) => {
    const box = sequence.getBoundingClientRect();
    return { width: box.width, height: box.height };
  });
  expect(Math.abs(continuedSize.width - sequenceSize.width)).toBeLessThanOrEqual(0.1);
  expect(Math.abs(continuedSize.height - sequenceSize.height)).toBeLessThanOrEqual(0.1);
  expect(
    await continuingHint
      .locator("kbd")
      .evaluateAll((keys) =>
        keys.map((k) => [
          k.textContent,
          (k as HTMLElement).dataset["lfSequenceStepState"],
        ]),
      ),
  ).toEqual([
    [prefix, "pressed"],
    [branched[0]![1], "neutral"],
  ]);
  await expect(continuingHint).toHaveCSS("gap", "1px");
});

test("go to skips a diff's line numbers and reaches a seated thread reply field directly", async ({
  page,
  serve,
}) => {
  const html = leafPage(
    "Diff routes",
    `<h1>Diff routes</h1><lf-diff id="patch"><pre>${THREE_LINE_PATCH}</pre></lf-diff>`,
  );
  const served = await serve(html);
  await openPage(page, served.url);

  await test.step("diff line numbers get no chip while the file's Fold and Control keep theirs", async () => {
    await expect(page.locator("lf-diff .lf-diff-line-comment")).toHaveCount(3);
    await armGoTo(page);
    const routes = (await heardList(page)).map(([label]) => label);
    expect(
      routes
        .filter((said) => said.includes("app.py"))
        .map((said) => said.split(",")[0]),
    ).toEqual(["Fold", "Control"]);
    expect(routes.filter((said) => said.includes(" line "))).toEqual([]);
    await page.keyboard.press("Escape");
  });

  await test.step("Go to reaches a seated thread's reply field directly", async () => {
    appendComment(served, "Check this line.", {
      anchor: { element: "patch", datum: lineKey("app.py", "new", "new") },
    });
    await told(page);
    const reply = page.locator("#patch .lf-thread-reply leaf-text");
    await expect(reply).toBeVisible();
    await armGoTo(page);
    const routes = await heardRoutes(page);
    const code = routes["Field, Reply"];
    expect(code).toBeTruthy();
    await page.keyboard.press("Escape");
    await page.keyboard.press("g");
    await page.keyboard.type(code!);
    await expect(page.locator("body")).not.toHaveAttribute("data-lf-go-to-active", "");
    await expect(reply).toBeFocused();
    await page.keyboard.type("Looks good");
    await expect(reply).toHaveJSProperty("value", "Looks good");
  });
});

test("go to hints the comment field and panel reply field", async ({ page, serve }) => {
  const served = await serve(PANEL_PAGE);
  const root = appendComment(served, "Why forty?", { anchor: { element: "how-cap" } });
  await openPage(page, served.url);

  await page.keyboard.press("t");
  const cardReply = page.locator(".lf-margin-preview leaf-text");
  await expect(cardReply).toBeVisible();
  await page.keyboard.press("g");
  await expect(
    page.locator(`${CHIPS}[data-lf-go-to-kind="Field"][data-lf-hint-code="c"]`),
  ).toBeVisible();
  await expect(
    page.locator(`${CHIPS}[data-lf-go-to-kind="Field"][data-lf-hint-code="C"]`),
  ).toBeVisible();
  await page.keyboard.press("c");
  await expect(cardReply).toBeFocused();
  await page.keyboard.type("Card note");
  await expect(cardReply).toHaveJSProperty("value", "Card note");
  await page.keyboard.press("Escape");
  await rendered(page);
  await page.keyboard.press("Escape");

  await openPanelThread(page, root);
  const panelReply = page.locator(".lf-fp-reply-outlet leaf-text");
  await expect(panelReply).toBeFocused();
  await page.keyboard.press("Escape");
  await expect(panelReply).not.toBeFocused();

  await page.keyboard.press("g");
  await expect(
    page.locator(`${CHIPS}[data-lf-go-to-kind="Field"][data-lf-hint-code="c"]`),
  ).toBeVisible();
  await expect(page.locator(`${CHIPS}[data-lf-hint-code="C"]`)).toHaveCount(0);
  await page.keyboard.press("c");
  await expect(page.locator("body")).not.toHaveAttribute("data-lf-go-to-active", "");
  await expect(panelReply).toBeFocused();
  await page.keyboard.type("Fits the cache");
  await expect(panelReply).toHaveJSProperty("value", "Card noteFits the cache");

  await page.keyboard.press("Escape");
  await rendered(page);
  await page.keyboard.press("Escape");
  await page.keyboard.press("w");
  await expect(page.locator("html")).toHaveAttribute("data-lf-draw-mode", "");
  await page.keyboard.press("g");
  const commentChip = page.locator(
    `${CHIPS}[data-lf-go-to-kind="Field"][data-lf-hint-code="C"]`,
  );
  await expect(commentChip).toBeVisible();
  const total = await page.locator(CHIPS).count();
  let reached = false;
  for (let i = 0; i < total; i += 1) {
    await page.keyboard.press("Tab");
    await rendered(page);
    if (await commentChip.evaluate((el) => el.classList.contains("lf-current"))) {
      reached = true;
      break;
    }
  }
  expect(reached).toBe(true);
  await page.keyboard.press("Enter");
  await expect(page.locator("html")).not.toHaveAttribute("data-lf-draw-mode", "");
  await expect(page.locator('.lf-fp-field leaf-text[name="comment"]')).toBeFocused();
});

test("a segmented choice's letter leaves its words clear", async ({ page, serve }) => {
  const choices = (["Quiet", "Soft", "Bold"] as const)
    .map(
      (tone) =>
        `<label><input type="radio" name="tone" value="${tone}"><span>${tone}</span></label>`,
    )
    .join("");
  const html = leafPage(
    "Tone",
    `<h1 id="t">Tone</h1><fieldset id="tone" class="lf-radio-group"><legend>Button tone</legend>${choices}</fieldset>`,
  );
  await openPage(page, (await serve(html)).url);
  await armGoTo(page);
  await rendered(page);
  const letters = await page
    .locator(CHIPS)
    .evaluateAll((nodes) =>
      nodes.map((n) => n.getBoundingClientRect().toJSON() as DOMRect),
    );
  for (const words of await page.locator("#tone label span").all()) {
    const box = await words.evaluate(
      (n) => n.getBoundingClientRect().toJSON() as DOMRect,
    );
    const near = letters.filter(
      (chip) =>
        chip.right > box.left - 40 &&
        chip.left < box.right &&
        chip.bottom > box.top - 40 &&
        chip.top < box.bottom,
    );
    expect(near.length).toBeGreaterThan(0);
    const overlapping = near.filter(
      (chip) =>
        Math.min(chip.right, box.right) - Math.max(chip.left, box.left) > 1 &&
        Math.min(chip.bottom, box.bottom) - Math.max(chip.top, box.top) > 1,
    );
    expect(overlapping).toEqual([]);
  }
});

test("go to hints native controls and questions arrange chooser", async ({
  page,
  serve,
}) => {
  const html = leafPage(
    "Native controls",
    `
<h1>Native controls</h1>
<lf-group id="pick-group" label="Pick a path">
  <lf-options id="pick">
    <lf-option id="opt-a" label="Alpha">Alpha</lf-option>
    <lf-option id="opt-b" label="Beta">Beta</lf-option>
  </lf-options>
</lf-group>
<div id="authored">
  <button id="plain-btn" type="button">Run check</button>
  <input id="submit-btn" type="submit" value="Save" />
  <label id="speed-wrap"><span>Speed
    <select id="speed-select">
      <option value="1">1×</option>
      <option value="2">2×</option>
    </select>
  </span></label>
  <label id="compact-wrap"><input id="compact-check" type="checkbox" /> Compact spacing</label>
  <label id="urgent-wrap"><input id="urgent-radio" type="radio" name="tone" value="urgent" /> Urgent</label>
  <span id="radius-label">Corner radius</span>
  <input id="radius-range" type="range" min="0" max="20" value="10" aria-labelledby="radius-label" />
  <span id="aria-switch" role="switch" aria-checked="false" tabindex="0">Notifications</span>
  <label id="ro-wrap">Read only <input id="ro-text" type="text" value="fixed" readonly /></label>
</div>
<script>
  window.__clicked = 0;
  document.getElementById("plain-btn").addEventListener("click", () => window.__clicked++);
  const sw = document.getElementById("aria-switch");
  sw.addEventListener("click", () => sw.setAttribute("aria-checked", "true"));
</script>
`,
  );
  await openPage(page, (await serve(html)).url);

  await armGoTo(page);
  const routes = await heardRoutes(page);
  for (const label of [
    "Control, Run check",
    "Control, Save",
    "Control, Speed",
    "Control, Compact spacing",
    "Control, Urgent",
    "Control, Corner radius",
    "Control, Notifications",
  ]) {
    expect(routes).toHaveProperty(label);
  }
  expect(Object.keys(routes).some((l) => l.includes("Read only"))).toBe(false);
  await expect(chipFor(page, "speed-wrap")).toHaveCount(0);
  await expect(chipFor(page, "compact-wrap")).toHaveCount(0);
  await page.keyboard.press("Escape");

  await goToAddress(page, "Control", "plain-btn");
  expect(
    await page.evaluate(() => (window as Window & { __clicked?: number }).__clicked),
  ).toBe(1);

  await goToAddress(page, "Control", "compact-check");
  await expect(page.locator("#compact-check")).toBeChecked();
  await goToAddress(page, "Control", "urgent-radio");
  await expect(page.locator("#urgent-radio")).toBeChecked();

  await goToAddress(page, "Control", "radius-range");
  await expect(page.locator("#radius-range")).toBeFocused();
  await expect(page.locator("#radius-range")).toHaveValue("10");

  await goToAddress(page, "Control", "speed-select");
  await expect(page.locator("#speed-select")).toBeFocused();
  await page.keyboard.press("Escape");
  if (
    await page.locator("#speed-select").evaluate((el) => el === document.activeElement)
  ) {
    await page.keyboard.press("Escape");
  }
  await expect(page.locator("#speed-select")).not.toBeFocused();

  await goToAddress(page, "Control", "aria-switch");
  await expect(page.locator("#aria-switch")).toHaveAttribute("aria-checked", "true");

  await page.keyboard.press("g");
  await page.keyboard.press("Shift+Q");
  const arrange = page.locator(".lf-fp-chooser select");
  await expect(arrange).toBeAttached();
  await armGoTo(page);
  const questionsRoutes = await heardRoutes(page);
  const arrangeCode = questionsRoutes["Control, Group questions"];
  expect(arrangeCode).toBeTruthy();
  await page.keyboard.press("Escape");
  await page.keyboard.press("g");
  await page.keyboard.type(arrangeCode!);
  await expect(arrange).toBeFocused();
});

test("generated hints are browsable without entering the paint layer", async ({
  page,
  serve,
}) => {
  const html = leafPage(
    "Browsable hints",
    `
<h1 id="top">Browsable hints</h1>
<p><a id="first" href="#top">First destination</a></p>
<p><a id="second" href="#arrival">Second destination</a></p>
<h2 id="arrival">Arrival</h2>
`,
  );
  await openPage(page, (await serve(html)).url);
  await page.keyboard.press("g");
  await expect(page.locator(CHIPS)).toHaveCount(4);
  for (const chip of await page.locator(CHIPS).all()) {
    await expect(chip).toBeVisible();
  }
  await expect(page.locator(".lf-go-to-hints")).toHaveAttribute("aria-hidden", "true");
  await expect(page.locator(".lf-live")).toContainText("4 visible targets");

  await page.keyboard.press("Tab");
  const firstCode = await addressCode(page, "Link", "first");
  await expectWalkPosition(page, null);
  await expect(page.locator(".lf-live")).toHaveText(
    `Hint ${firstCode}: Link, First destination. Enter go to target`,
  );
  await expect(chipFor(page, "first")).toHaveClass(/\blf-current\b/);

  await page.keyboard.press("Tab");
  await page.keyboard.press("Enter");
  await page.waitForURL(/#arrival$/);
  await expect(page.locator("#arrival")).toBeFocused();
  await expect(page.locator("#arrival")).toBeInViewport();
  await page.evaluate(() =>
    document.scrollingElement!.scrollTo({ top: 0, behavior: "instant" }),
  );
  await expect(page.locator(CHIPS)).toHaveCount(0);
});

test("a revision under an armed go to keeps its letters and walk", async ({
  page,
  serve,
}) => {
  const links = Array.from(
    { length: 5 },
    (_, i) => `<p><a id="l${i + 1}" href="#top">Destination ${i + 1}</a></p>`,
  ).join("");
  const heading = '<h1 id="top">Kept letters</h1>';
  const source = leafPage("Kept letters", heading + links);
  const served = await serve(source);
  await openPage(page, served.baseUrl);
  await page.keyboard.press("g");
  await expect(page.locator(ROUTE_CHIPS)).toHaveCount(5);
  const readCodes = () =>
    Promise.all([1, 2, 3, 4, 5].map((n) => addressCode(page, "Link", `l${n}`)));
  const codes = await readCodes();
  for (let i = 0; i < 3; i += 1) {
    await page.keyboard.press("Tab");
  }
  await expect(chipFor(page, "l3")).toHaveClass(/\blf-current\b/);

  const added = '<p>New words with <a id="new" href="#top">a new link</a>.</p>';
  await saveSource(served, page, source.replace(heading, heading + added));
  await expect(page.locator("#new")).toBeVisible();
  await rendered(page);
  expect(await readCodes()).toEqual(codes);
  await expect(chipFor(page, "l3")).toHaveClass(/\blf-current\b/);
  await page.keyboard.press("Tab");
  await expect(chipFor(page, "l4")).toHaveClass(/\blf-current\b/);
  await expect(page.locator(".lf-live")).toContainText("Destination 4");
});

test("a version that takes a control away leaves every other letter where it was read", async ({
  page,
  serve,
}) => {
  const question = (id: string, title: string) =>
    `<lf-group id="${id}"><h2>${title}</h2><lf-options id="${id}-pick">` +
    ["one", "two"]
      .map((n) => `<lf-option id="${id}-${n}" label="${n}"></lf-option>`)
      .join("") +
    "</lf-options></lf-group>";
  const passing =
    '<p>See <a id="gone" href="#top">the old note</a> and ' +
    '<a id="went" href="#top">an older one</a>.</p>';
  const coming =
    '<p>See <a id="come" href="#top">the new note</a>' +
    '<a id="went" href="#top" hidden>an older one</a>.</p>';
  const source = leafPage(
    "Letters stay",
    `<h1 id="top">Letters stay</h1>${passing}` +
      question("first", "Which engine?") +
      question("second", "Which port?"),
  );
  const served = await serve(source);
  await openPage(page, served.baseUrl);
  await armGoTo(page);
  // A control's chip names no id, so each chip is read by the box its seat is anchored to.
  const codes = () =>
    page.locator(CHIPS).evaluateAll((chips) => {
      const anchored = new Map(
        [
          ...document.querySelectorAll(
            "#gone, #went, #come, lf-option [role=checkbox]",
          ),
        ].map((target) => [
          getComputedStyle(target).anchorName,
          target.closest("[id]")!.id,
        ]),
      );
      return Object.fromEntries(
        chips.flatMap((chip) => {
          const seat = getComputedStyle(chip.parentElement!).positionAnchor;
          const target = anchored.get(seat);
          return target ? [[target, (chip as HTMLElement).dataset["lfHintCode"]!]] : [];
        }),
      );
    });
  const { gone, went, ...read } = await codes();
  expect(gone).toBeDefined();
  expect(went).toBeDefined();
  expect(Object.keys(read).sort()).toEqual([
    "first-one",
    "first-two",
    "second-one",
    "second-two",
  ]);

  // One control goes, one is hidden and one comes, so letters dealt afresh would each
  // move by one.
  await saveSource(served, page, source.replace(passing, coming));
  await expect(page.locator("#gone")).toHaveCount(0);
  await expect(chipFor(page, "come")).toBeVisible();
  const { come, ...now } = await codes();
  expect(now).toEqual(read);
  expect([...Object.values(read), gone, went]).not.toContain(come);
  await page.keyboard.type(read["first-two"]!);
  await expect(page.locator("#first-two [role=checkbox]")).toHaveAttribute(
    "aria-checked",
    "true",
  );
});

test("taking a hint leaves a pressed chip afterimage without delay", async ({
  page,
  serve,
}) => {
  const links = Array.from(
    { length: 21 },
    (_, i) =>
      `<p id="p${i + 1}"><a id="l${i + 1}" href="#p${i + 1}">Destination ${i + 1}</a></p>`,
  ).join("");
  const html = leafPage(
    "Hint confirm",
    `<h1>Hint confirm</h1>${links}<div style="height: 1600px"></div>`,
  );
  await openPage(page, (await serve(html)).url);

  interface ConfirmRecord {
    readonly code: string | undefined;
    readonly cx: number;
    readonly cy: number;
    readonly bottom: number;
    readonly caps: readonly { text: string | null; state: string | null; bg: string }[];
    readonly duration: number | null;
  }

  const watchConfirm = (layerSelector: string) =>
    page.evaluate((sel: string) => {
      const win = window as Window & {
        __lfConfirms?: ConfirmRecord[];
        __lfConfirmObs?: MutationObserver;
      };
      const layer = document.querySelector(sel)!;
      win.__lfConfirms = [];
      win.__lfConfirmObs?.disconnect();
      win.__lfConfirmObs = new MutationObserver((records) => {
        for (const record of records) {
          for (const node of record.addedNodes) {
            if (
              !(node instanceof HTMLElement) ||
              !node.classList.contains("lf-hint-confirm")
            ) {
              continue;
            }
            const rect = node.getBoundingClientRect();
            const caps = [...node.querySelectorAll("kbd")].map((cap) => ({
              text: cap.textContent,
              state: cap.getAttribute("data-lf-sequence-step-state"),
              bg: getComputedStyle(cap).backgroundColor,
            }));
            const anim = node.getAnimations()[0];
            const timing = anim?.effect?.getTiming?.();
            win.__lfConfirms!.push({
              code: node.dataset["lfHintConfirm"],
              cx: (rect.left + rect.right) / 2,
              cy: (rect.top + rect.bottom) / 2,
              bottom: rect.bottom,
              caps,
              duration: typeof timing?.duration === "number" ? timing.duration : null,
            });
          }
        }
      });
      win.__lfConfirmObs.observe(layer, { childList: true });
    }, layerSelector);

  const readConfirms = () =>
    page.evaluate(
      () => (window as Window & { __lfConfirms?: ConfirmRecord[] }).__lfConfirms ?? [],
    );

  await watchConfirm(".lf-go-to-hints");
  await page.keyboard.press("g");
  await expect(page.locator(CHIPS).first()).toBeVisible();
  const multi = (await page.locator(`${CHIPS}:visible`).evaluateAll((chips) => {
    const two = chips.find(
      (chip) => ((chip as HTMLElement).dataset["lfHintCode"]?.length ?? 0) === 2,
    ) as HTMLElement | undefined;
    if (!two) return null;
    const rect = two.getBoundingClientRect();
    return {
      code: two.dataset["lfHintCode"]!,
      cx: (rect.left + rect.right) / 2,
      cy: (rect.top + rect.bottom) / 2,
    };
  }))!;
  expect(multi).not.toBeNull();
  const okBg = await page.evaluate(() => {
    const probe = document.createElement("span");
    probe.style.backgroundColor = "var(--lf-ok)";
    document.body.append(probe);
    const bg = getComputedStyle(probe).backgroundColor;
    probe.remove();
    return bg;
  });

  await page.keyboard.type(multi.code);
  await expect(page.locator("body")).not.toHaveAttribute("data-lf-go-to-active", "");
  const confirms = await readConfirms();
  expect(confirms).toHaveLength(1);
  expect(confirms[0]!.code).toBe(multi.code);
  expect(Math.abs(confirms[0]!.cx - multi.cx)).toBeLessThanOrEqual(1);
  expect(Math.abs(confirms[0]!.cy - multi.cy)).toBeLessThanOrEqual(1);
  expect(confirms[0]!.duration).toBe(160);
  expect(confirms[0]!.caps.map((c) => [c.text, c.state, c.bg])).toEqual(
    [...multi.code].map((ch) => [ch, "pressed", okBg]),
  );
  await expect(page.locator(".lf-go-to-hints .lf-hint-confirm")).toHaveCount(0);

  await watchConfirm(".lf-go-to-hints");
  await page.keyboard.press("g");
  await expect(
    page.locator(`${CHIPS}[data-lf-go-to-kind="Page edge"][data-lf-hint-code="G"]`),
  ).toBeVisible();
  await page.keyboard.press("Shift+G");
  await expect(page.locator("body")).not.toHaveAttribute("data-lf-go-to-active", "");
  const edgeConfirms = await readConfirms();
  expect(edgeConfirms).toHaveLength(1);
  expect(edgeConfirms[0]!.code).toBe("G");
  await expect(page.locator(".lf-go-to-hints .lf-hint-confirm")).toHaveCount(0);

  await watchConfirm(".lf-go-to-hints");
  await page.keyboard.press("g");
  const commentChip = page.locator(
    `${CHIPS}[data-lf-go-to-kind="Field"][data-lf-hint-code="C"]`,
  );
  await expect(commentChip).toBeVisible();
  const commentSeat = await commentChip.evaluate((chip) => {
    const rect = chip.getBoundingClientRect();
    return { cx: (rect.left + rect.right) / 2, cy: (rect.top + rect.bottom) / 2 };
  });
  await page.keyboard.press("Shift+C");
  await expect(page.locator("body")).not.toHaveAttribute("data-lf-go-to-active", "");
  await expect(page.locator('.lf-fp-field leaf-text[name="comment"]')).toBeFocused();
  const commentConfirms = await readConfirms();
  expect(commentConfirms).toHaveLength(1);
  expect(commentConfirms[0]!.code).toBe("C");
  expect(Math.abs(commentConfirms[0]!.cx - commentSeat.cx)).toBeLessThanOrEqual(1);
  expect(Math.abs(commentConfirms[0]!.cy - commentSeat.cy)).toBeLessThanOrEqual(1);
  expect(commentConfirms[0]!.caps.map((c) => [c.text, c.state, c.bg])).toEqual([
    ["C", "pressed", okBg],
  ]);
  await expect(page.locator(".lf-go-to-hints .lf-hint-confirm")).toHaveCount(0);
  await page.keyboard.press("Escape");

  await watchConfirm(".lf-go-to-hints");
  await page.keyboard.press("g");
  await expect(page.locator(".lf-fp-mode")).toHaveText("Go to");
  await page.keyboard.press("p");
  await expect(page.locator("body")).not.toHaveAttribute("data-lf-go-to-active", "");
  expect(await readConfirms()).toEqual([]);

  await page.keyboard.press(".");
  await expect(page.locator(".lf-floating-panel")).toHaveAttribute(
    "data-lf-rest",
    "mark",
  );
  await watchConfirm(".lf-go-to-hints");
  await page.keyboard.press("g");
  await expect(page.locator(`${CHIPS}[data-lf-hint-code="C"]`)).toHaveCount(0);
  await page.keyboard.press("Shift+C");
  await expect(page.locator('.lf-fp-field leaf-text[name="comment"]')).toBeFocused();
  expect(await readConfirms()).toEqual([]);
  await page.keyboard.press("Escape");
  await page.keyboard.press(".");

  await page.keyboard.press("g");
  await page.keyboard.press("h");
  await expect(page.locator(".lf-fp-mode")).toHaveText("Go to · hyperlinks");
  await page.keyboard.press("x");
  await expect(page.locator("body")).not.toHaveAttribute("data-lf-go-to-active", "");
  await expect(page.locator(".lf-fp-field leaf-text")).toHaveAttribute(
    "placeholder",
    /No g h x shortcut here/,
  );
  await expect(
    page.locator(".lf-fp-field .lf-compose-placeholder-words .lf-binding-sequence kbd"),
  ).toHaveText(["g", "h", "x"]);
  await page.keyboard.press("g");
  await expect(page.locator(".lf-fp-field leaf-text")).not.toHaveAttribute(
    "placeholder",
    /No g h x shortcut here/,
  );
  await page.keyboard.press("Escape");

  await page.keyboard.press(".");
  await expect(page.locator(".lf-floating-panel")).toHaveAttribute(
    "data-lf-rest",
    "mark",
  );
  await page.keyboard.press("g");
  await page.keyboard.press("Shift+Z");
  await expect(page.locator("body")).not.toHaveAttribute("data-lf-go-to-active", "");
  await expect(page.locator(".lf-fp-peek")).toHaveAttribute("data-lf-shown", "");
  await expect(page.locator(".lf-fp-peek .lf-binding-sequence kbd")).toHaveText([
    "g",
    "Z",
  ]);
  await page.keyboard.press(".");
  await expect(page.locator(".lf-floating-panel")).not.toHaveAttribute(
    "data-lf-rest",
    "mark",
  );

  await page.evaluate(() =>
    document.scrollingElement!.scrollTo({ top: 0, behavior: "instant" }),
  );
  await scrollSettled(page);
  await watchConfirm(".lf-select-mode-hints");
  await page.keyboard.press("s");
  await expect(page.locator(".lf-select-mode-hint").first()).toBeVisible();
  const firstPick = (await page
    .locator(".lf-select-mode-hint:visible")
    .first()
    .getAttribute("data-lf-hint-code"))!;
  expect(firstPick).toBeTruthy();
  await page.keyboard.type(firstPick);
  const pickConfirms = await readConfirms();
  expect(pickConfirms).toHaveLength(1);
  expect(pickConfirms[0]!.code).toBe(firstPick);
  await expect(page.locator(".lf-select-mode-hints .lf-hint-confirm")).toHaveCount(0);
  await page.keyboard.press("Escape");

  await page.emulateMedia({ reducedMotion: "reduce" });
  await watchConfirm(".lf-go-to-hints");
  await page.keyboard.press("g");
  await expect(page.locator(CHIPS).first()).toBeVisible();
  await page.keyboard.type(await addressCode(page, "Link", "l1"));
  await expect(page.locator("body")).not.toHaveAttribute("data-lf-go-to-active", "");
  expect(await readConfirms()).toEqual([]);
});

test(
  "a jump stands while Go-to does only where the page has room to scroll",
  { tag: ["@firefox", "@webkit"] },
  async ({ page, serve }) => {
    const source = (height: number) =>
      leafPage(
        "Room to scroll",
        `<h1 id="top">Room to scroll</h1><p><a href="#top">A link</a></p>` +
          `<div style="height: ${height}px"></div>`,
      );
    const served = await serve(source(3000));
    await openPage(page, served.baseUrl);
    const jump = page.locator(".lf-page-jump");
    const chip = page.locator(`${CHIPS}[data-lf-go-to-kind="Page edge"]`);
    const revise = async (height: number) => {
      fs.writeFileSync(path.join(served.pageDir, "index.html"), source(height), "utf8");
      await told(page);
      await expect
        .poll(() =>
          page.evaluate(() => {
            const { scrollHeight, clientHeight } = document.scrollingElement!;
            return scrollHeight > clientHeight;
          }),
        )
        .toBe(height > 1000);
      await rendered(page);
    };

    await page.keyboard.press("g");
    await expect(jump).toHaveCount(1);
    await expect(chip).toHaveText("G");

    await revise(10);
    await expect(jump).toHaveCount(0);
    await expect(chip).toHaveCount(0);
    await expect(page.locator("body")).toHaveAttribute("data-lf-go-to-active", "");

    await revise(3000);
    await expect(jump).toHaveCount(1);
    await expect(chip).toHaveText("G");
  },
);

test(
  "the letters name what shows once the panel has gone quickly through its views",
  { tag: ["@firefox", "@webkit"] },
  async ({ page, serve }) => {
    const served = await serve(PANEL_PAGE, {
      events: ["Which shop?", "Why a minute?", "Who is on call?"].map((text) =>
        commentOn("how-store", text),
      ),
    });
    await openPage(page, served.url);
    const letters = page.locator(`${CHIPS}:visible`);
    await page.keyboard.press("g");
    await expect(letters).not.toHaveCount(0);
    await page.locator(".lf-fp-icon").click();
    await page.locator(".lf-fp-tab", { hasText: "Menu" }).click();
    await page.locator(".lf-fp-tab", { hasText: "Threads" }).click();
    await panelSettled(page, true, "threads");
    await expect(page.locator(".lf-fp-view").getByText("Which shop?")).toBeVisible();
    await rendered(page);
    const settled = (await letters.allTextContents()).sort();
    await page.evaluate(() => dispatchEvent(new Event("resize")));
    await rendered(page);
    expect(settled).toEqual((await letters.allTextContents()).sort());
  },
);

test(
  "the letters name a view that fades in at the last view's height",
  { tag: ["@firefox", "@webkit"] },
  async ({ page, serve }) => {
    const served = await serve(PANEL_PAGE, {
      events: Array.from({ length: 8 }, (_, at) =>
        commentOn("how-store", `Question ${at}`),
      ),
    });
    // Short enough that both views stand at the height the window leaves them.
    await page.setViewportSize({ width: 1200, height: 360 });
    await openPage(page, served.url);
    await page.locator(".lf-fp-icon").click();
    const view = page.locator(".lf-fp-view");
    const height = async () => (await view.boundingBox())?.height;
    const letters = page.locator(`${CHIPS}:visible`);
    await (await panelTab(page, "Menu")).click();
    await panelSettled(page, true, "menu");
    const menu = await height();
    await page.keyboard.press("g");
    await expect(letters).not.toHaveCount(0);
    await page.locator(".lf-fp-tab", { hasText: "Threads" }).click();
    await panelSettled(page, true, "threads");
    await expect(view.getByText("Question 7")).toBeVisible();
    await rendered(page);
    expect(await height()).toBe(menu);
    const settled = (await letters.allTextContents()).sort();
    await page.evaluate(() => dispatchEvent(new Event("resize")));
    await rendered(page);
    expect(settled).toEqual((await letters.allTextContents()).sort());
  },
);

test(
  "the jump to the bottom comes back as a Page Map a finger opened over Go-to closes",
  { tag: "@webkit" },
  async ({ browser, serve }) => {
    const served = await serve(LONG_PAGE, { events: [commentOn("p0", "A note")] });
    const page = await openNewPage(browser, served.url, {
      viewport: { width: 390, height: 760 },
      hasTouch: true,
      isMobile: true,
    });
    const jump = page.locator(".lf-page-jump");
    const chip = page.locator(`${CHIPS}[data-lf-go-to-kind="Page edge"]`);
    await page.keyboard.press("g");
    await expect(chip).toHaveText("G");

    await pressVisible(page, await panelControl(page, "map", "navigate"), {
      touch: true,
    });
    await expect(page.getByRole("dialog", { name: "Page Map" })).toBeVisible();
    await expect(jump).toHaveCount(0);
    await page.getByRole("button", { name: "Close Page Map" }).tap();
    await expect(jump).toHaveCount(1);
    await expect(chip).toHaveText("G");
  },
);

const FIELD = ".lf-fp-field leaf-text";
const armed = (page: Page) => page.locator("body[data-lf-go-to-active]");
/** Presses the middle of the field at once, whether or not Go-to has drawn its letters. */
async function goAndPress(page: Page, field: Locator): Promise<void> {
  const box = await field.boundingBox();
  if (!box) throw new Error("the field isn't drawn");
  await page.keyboard.press("g");
  await page.mouse.click(box.x + box.width / 2, box.y + box.height / 2);
}

test(
  "a press on the comment field while Go-to stands goes on to write there",
  { tag: ["@firefox", "@webkit"] },
  async ({ page, serve }) => {
    const served = await serve(LONG_PAGE);
    await openPage(page, served.url);
    const field = page.locator(FIELD);
    for (const drawn of [false, true]) {
      if (drawn) {
        await page.keyboard.press("Escape");
        await page.keyboard.press("g");
        await expect(page.locator(".lf-page-jump")).toHaveCount(1);
        // Forced, since the field says it takes no words while Go-to stands.
        await field.click({ force: true });
      } else await goAndPress(page, field);
      await expect(field).toBeFocused();
      await expect(armed(page)).toHaveCount(0);
    }
    await page.keyboard.type("go get him");
    await expect
      .poll(() => field.evaluate((box) => (box as HTMLTextAreaElement).value))
      .toBe("go get him");
    expect(await page.evaluate(() => scrollY)).toBe(0);
  },
);

test(
  "a press on a thread's reply while Go-to stands goes on to write there",
  { tag: ["@firefox", "@webkit"] },
  async ({ page, serve }) => {
    const served = await serve(PANEL_PAGE);
    const root = await postUserEvent(served.baseUrl, {
      kind: "comment",
      revision: 1,
      text: "Which shop?",
    });
    await openPage(page, served.url);
    const thread = await openPanelThread(page, root.id);
    await thread.focus();
    const field = page.locator(FIELD);
    await expect(field).toHaveAttribute("aria-label", /^Reply to/);
    await goAndPress(page, field);
    await expect(field).toBeFocused();
    await expect(armed(page)).toHaveCount(0);
    await expect(field).toHaveAttribute("aria-label", /^Reply to/);
  },
);

test(
  "Close in the comment field ends Go-to and leaves the open view and the field alone",
  { tag: ["@firefox", "@webkit"] },
  async ({ page, serve }) => {
    const served = await serve(PANEL_PAGE);
    await openPage(page, served.url);
    await openQuestions(page);
    for (const from of ["view", "page"]) {
      if (from === "page") {
        await page.keyboard.press("g");
        await page.keyboard.press("p");
        await expect(page.locator("body")).toBeFocused();
      }
      await page.keyboard.press("g");
      await expect(page.locator(CHIPS).first()).toBeVisible();
      await page.locator(".lf-fp-field .lf-compose-press").click();
      await expect(armed(page)).toHaveCount(0);
      await rendered(page);
      await expect(page.locator(FIELD)).not.toBeFocused();
      await expect(page.locator(".lf-fp-view")).toBeVisible();
    }
  },
);

for (const over of ["page", "Questions"] as const)
  test(
    `a press on the comment field over Go-to comments on the words it offers (${over})`,
    { tag: ["@firefox", "@webkit"] },
    async ({ page, serve }) => {
      const served = await serve(PANEL_PAGE);
      await openPage(page, served.url);
      if (over === "Questions") await openQuestions(page);
      await page
        .locator("#how-cap")
        .evaluate((words) => getSelection()?.selectAllChildren(words));
      const field = page.locator(FIELD);
      await expect(field).toHaveAttribute("data-lf-says", "selection");
      await page.keyboard.press("g");
      await expect(page.locator(CHIPS).first()).toBeVisible();
      await expect(field).toHaveAttribute("data-lf-says", "selection");
      await field.click({ force: true });
      const box = page.locator(".lf-response-control");
      await expect(armed(page)).toHaveCount(0);
      await expect(box).toBeFocused();
      await rendered(page);
      await expect(box).toBeFocused();
      await page.keyboard.type("go on");
      await expect
        .poll(() => box.evaluate((at) => (at as HTMLTextAreaElement).value))
        .toBe("go on");
    },
  );

test("a destination replaces the view standing, and the Page Map opens over it", async ({
  page,
  serve,
}) => {
  const served = await serve(PANEL_PAGE, { comments: 1 });
  await openPage(page, served.url);
  await resized(page, 420, 800);
  const goTo = async (key: string) => {
    await page.keyboard.press("g");
    await page.keyboard.press(`Shift+${key}`);
  };
  await goTo("q");
  await panelSettled(page, true, "work-list");
  await goTo("t");
  await panelSettled(page, true, "threads");
  await goTo("p");
  const map = page.getByRole("dialog", { name: "Page Map", exact: true });
  await expect(map.getByRole("searchbox")).toBeFocused();
  await page.keyboard.press("Escape");
  await expect(map).toBeHidden();
  await panelSettled(page, true, "threads");

  // From a thread, Versions opens over the menu, which Escape steps back to.
  const comment = (await served.readEvents()).find(({ kind }) => kind === "comment");
  await (await openPanelThread(page, comment!.id as string)).focus();
  await goTo("v");
  await panelSettled(page, true, "versions");
  await expect(page.locator(".lf-fp-head .lf-fp-back")).toHaveAccessibleName(
    "Back to Menu",
  );
  await page.keyboard.press("Escape");
  await panelSettled(page, true, "menu");
  await page.keyboard.press("Escape");
  await panelSettled(page, false);
});

test("go to filters keep the margin's questions and threads, and an empty one holds news back", async ({
  page,
  serve,
}) => {
  const served = await serve(ADDRESSED_PAGE, {
    events: [
      {
        kind: "comment",
        author: "user",
        revision: 1,
        id: "on-question",
        text: "A visible thread.",
        anchor: { element: "opts-decision" },
      },
    ],
  });
  // Answered, so the question waits on the user again rather than on the agent.
  appendAgentReply(served, "on-question", "Noted.", { responds: "on-question" });
  await openPage(page, served.url);
  await resized(page, 1280, 800);
  const live = page.locator(".lf-live");
  const shown = page.locator(`${CHIPS}:visible`);

  await test.step("m keeps the question's entry, t the thread's mark, which its code opens", async () => {
    await armGoTo(page);
    const question = await addressCode(page, "Margin entry", "opts-decision");
    const thread = await addressCode(page, "Control", "lf-margin-preview");
    await page.keyboard.press("m");
    expect(await addressCodes(page)).toEqual([question]);
    await page.keyboard.press("Escape");
    await page.keyboard.press("t");
    expect(await addressCodes(page)).toEqual([thread]);
    await page.keyboard.type(thread);
    await expect(page.locator(".lf-margin-thread")).toHaveCount(1);
    await page.keyboard.press("Escape");
    await goToAddress(page, "Margin entry", "opts-decision");
    await expect(page.locator("#opts-decision")).toBeFocused();
    await page.keyboard.press("Escape");
  });

  await test.step("a filter with no members stays empty through a resize, over waiting news", async () => {
    await page.mouse.move(640, 400);
    await page.mouse.wheel(0, 5000);
    await expect(page.locator("#lk1")).not.toBeInViewport();
    await scrollSettled(page);
    await page.keyboard.press("g");
    await page.keyboard.press("h");
    await expect(live).toHaveText("No visible hyperlinks");
    await expect(shown).toHaveCount(0);
    const said = await observeLiveRegion(page);
    const news = "Agent replied — open Threads";
    await noticesInPage.call("sayInBackground", page, news);
    await resized(page, 1200, 800);
    await expectPanelSays(page, "No visible hyperlinks");
    await expectPanelSays(page, news, false);
    await expect(shown).toHaveCount(0);
    await page.keyboard.press("Escape");
    await expect(shown.first()).toBeVisible();
    await expectPanelSays(page, news);
    await expect(live).toHaveText(news);
    await page.keyboard.press("Escape");
    await expect(live).toHaveText("Go to cancelled");
    expect((await said()).filter((words) => words === news)).toHaveLength(1);
  });
});

test("go to stands each hint where its target starts and takes the user there", async ({
  page,
  serve,
}) => {
  const served = await serve(ADDRESSED_PAGE, {
    events: [
      anchoredComment("p1", "passage under discussion"),
      anchoredComment("p1", "two separate remarks"),
    ],
  });
  await openPage(page, served.url);
  await resized(page, 1280, 800);
  /** The hint centred on the corner where `selector`'s words, or its box, start. */
  const hintAt = (selector: string, words: boolean) =>
    page.evaluate(
      ([at, chips, inWords]) => {
        const target = document.querySelector(at)!;
        const range = document.createRange();
        range.selectNodeContents(target);
        const start = (inWords ? range : target).getClientRects()[0]!;
        return [...document.querySelectorAll<HTMLElement>(chips)].find((chip) => {
          const box = chip.getBoundingClientRect();
          return (
            Math.abs(box.left + box.width / 2 - start.left) < 2 &&
            Math.abs(box.top + box.height / 2 - start.top) < 2
          );
        })?.dataset["lfHintCode"];
      },
      [selector, CHIPS, words] as const,
    );

  await test.step("a link that wraps, at its first line", async () => {
    await armGoTo(page);
    expect(
      await page.locator("#lk1").evaluate((link) => link.getClientRects().length),
    ).toBeGreaterThan(1);
    for (const link of ["lk1", "lk2"])
      expect(await hintAt(`#${link}`, false)).toBe(
        await addressCode(page, "Link", link),
      );
    await page.keyboard.press("Escape");
  });

  await test.step("a fold, which opens on arrival and toggles there", async () => {
    await armGoTo(page);
    const code = await addressCode(page, "Fold", "dsc-head");
    expect(await hintAt("#dsc-head", true)).toBe(code);
    await page.keyboard.type(code);
    await expect(page.locator("#dsc-head")).toBeFocused();
    await expect(page.locator("#dsc")).toHaveAttribute("open", "");
    await page.keyboard.press("Enter");
    await expect(page.locator("#dsc")).not.toHaveAttribute("open", "");
    await page.keyboard.press(" ");
    await expect(page.locator("#dsc")).toHaveAttribute("open", "");
  });

  await test.step("a margin entry, whose thread it opens", async () => {
    await armGoTo(page);
    const entries = page.locator(
      `${CHIPS}[data-lf-go-to-kind="Margin entry"][data-lf-go-to-target="p1"]`,
    );
    await expect(entries).toHaveCount(2);
    await page.keyboard.type(
      (await entries.first().getAttribute("data-lf-hint-code"))!,
    );
    await expect(page.locator(".lf-margin-thread .lf-page-thread")).toBeFocused();
    await page.keyboard.press("Escape");
    await expect(page.locator(".lf-margin-preview")).toBeHidden();
  });

  await test.step("an option's pick, which it presses", async () => {
    await page
      .locator("#opts-decision")
      .evaluate((group) => group.scrollIntoView({ block: "center" }));
    await scrollSettled(page);
    await armGoTo(page);
    const code = await hintAt("#opt-a > .lf-pick", false);
    expect(code, "the pick the widget built got no hint").toBeTruthy();
    await page.keyboard.type(code!);
    await expect(page.locator("#opt-a")).toHaveAttribute("selected", "");
  });

  await test.step("typed in a box, the same keys are words", async () => {
    await (await pageComment(page)).focus();
    await page.keyboard.type("gc1");
    await expect(panelField(page)).toHaveJSProperty("value", "gc1");
  });
});

test("a link that leaves the page keeps its author's words and target, or opens a new tab", async ({
  page,
  serve,
}) => {
  const other = await serve(leafPage("The other leaf", "<h1>The other leaf</h1>"));
  const href = other.baseUrl;
  const served = await serve(
    leafPage(
      "external links",
      `<h1 id="top">Links</h1>
<p>Read the <a id="named" href="${href}" aria-label="Leaf guide" aria-describedby="note">other
leaf</a>. <span id="note" hidden>curated source</span></p>
<p>Return to <a id="fragment" href="#top">the heading</a>, or
<a id="same-tab" href="${href}" target="_self">stay here</a>.</p>
<p><a id="picture" href="${href}"><img alt="Logo" src="data:image/gif;base64,R0lGODlhAQABAIAAAAAAAP///yH5BAEAAAAALAAAAAABAAEAAAIBRAA7" width="16" height="16"></a>
<a id="icon-label" href="${href}"><svg width="16" height="16"><circle cx="8" cy="8" r="6"/></svg> Docs</a></p>
<svg viewBox="0 0 40 20" aria-label="map"><a id="drawn" href="${href}"><text y="15">map</text></a></svg>`,
    ),
  );
  await openPage(page, served.url);
  const named = page.locator("#named");
  const reading = () =>
    page.evaluate(() =>
      ["named", "fragment", "same-tab", "picture", "icon-label", "drawn"].map((id) => {
        const link = document.getElementById(id)!;
        return [id, link.getAttribute("target"), link.hasAttribute("data-lf-external")];
      }),
    );
  // Only a link holding words wears the mark, and only an HTML one.
  expect(await reading()).toEqual([
    ["named", "_blank", true],
    ["fragment", null, false],
    ["same-tab", "_self", true],
    ["picture", "_blank", false],
    ["icon-label", "_blank", true],
    ["drawn", "_blank", false],
  ]);
  await expect(named).toHaveAccessibleName("Leaf guide");
  await expect(named).toHaveAccessibleDescription("curated source");

  const opened = async (press: () => Promise<unknown>) => {
    const opening = page.context().waitForEvent("page");
    await press();
    const tab = await opening;
    await tab.waitForURL((url) => url.origin === new URL(href).origin);
    await expect(tab.locator("h1")).toHaveText("The other leaf");
    await tab.close();
  };
  await opened(() => named.click());
  await opened(() => goToAddress(page, "Link", "named"));
  await expect(page.locator(".lf-live")).toHaveText("Opened Leaf guide in a new tab");
  await expect(named).toBeVisible();
});
