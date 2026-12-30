/** A heading the page gives an address offers a link to it (`records/block-controls.js`). */
import fs from "node:fs";
import path from "node:path";
import type { Page } from "playwright/test";
import { expect, test } from "../harness/fixtures.ts";
import { leafPage, postUserEvent } from "../harness/serve.ts";
import {
  allowClipboard,
  copiedText,
  expectPanelSays,
  marginsLaidOut,
  openPage,
  openTouchPage,
  panelMenu,
  resized,
  told,
} from "../harness/waits.ts";
import {
  dispatchTouch,
  openDevtools,
  PANEL_THREAD,
  selectWords,
} from "../harness/actions.ts";

const CHROME_ROOT = "body > div.lf-chrome";
const LINK = ".lf-chrome .lf-heading-link";
const SOURCE = leafPage(
  "Heading links",
  '<section id="rates%2Flimits"><h2>Rate limits <a id="plans" href="#words">by plan</a></h2>' +
    '<p id="words">The limits, by plan.</p></section>' +
    "<section><h2>Unaddressed</h2><p>Words.</p></section>",
);

function shown(page: Page): Promise<number> {
  return page
    .locator(LINK)
    .evaluateAll(
      (nodes) => nodes.filter((node) => getComputedStyle(node).opacity === "1").length,
    );
}

test("a heading copies the link to the section it opens", async ({ page, serve }) => {
  const served = await serve(SOURCE);
  await allowClipboard(page.context());
  await openPage(page, served.baseUrl);

  // A pointer over the heading shows its link, which takes the pointer onto it.
  await page.locator("section[id] > h2").hover();
  await expect(page.locator(LINK)).toHaveCount(1);
  expect(await shown(page)).toBe(1);
  await expect(page.locator(LINK)).toHaveAccessibleName("Copy link to section");
  const link = `${page.url().split("#")[0]}#rates%252Flimits`;
  // The page's own address, which carries no access key (bootstrap.js), and a
  // fragment that names the section.
  expect(await copiedText(page.locator(LINK))).toBe(link);
  await page.evaluate((href) => {
    location.href = href;
  }, link);
  await expect(page.locator("section[id]")).toBeFocused();

  // A heading the page gave no address has no link.
  await page.locator("section:not([id]) > h2").hover();
  await expect(page.locator(LINK)).toHaveCount(1);

  // Being on the section shows no mark, since a route such as `q` lands there to act
  // on it. Enter copies its link and shows the mark with its result, and the command
  // reference names it.
  await page.evaluate(() => navigator.clipboard.writeText(""));
  await page.locator("section[id]").focus();
  expect(await shown(page)).toBe(0);
  // The command can draw a fresh button, so hear its copy on the chrome.
  const chrome = page.locator(CHROME_ROOT);
  expect(await copiedText(chrome, () => page.keyboard.press("Enter"))).toBe(link);
  expect(await shown(page)).toBe(1);

  await page.evaluate(() => navigator.clipboard.writeText(""));
  await page.keyboard.press("?");
  const command = page
    .locator(".lf-command-reference")
    .getByRole("option", { name: /^Copy link to section\b/ });
  expect(await copiedText(chrome, () => command.click())).toBe(link);

  // On the words inside the section, and on a link in its heading, Enter is theirs.
  await page.keyboard.press("Escape");
  await page.evaluate(() => navigator.clipboard.writeText(""));
  await page.evaluate(() => {
    const p = document.getElementById("words");
    if (!p) throw new Error("missing #words");
    p.tabIndex = -1;
    p.focus();
  });
  await page.keyboard.press("Enter");
  await page.locator("#plans").focus();
  await page.keyboard.press("Enter");
  await expect(page).toHaveURL(/#words$/);
  expect(await page.evaluate(() => navigator.clipboard.readText())).toBe("");

  // A revision that takes the section's address away takes its link with it.
  fs.writeFileSync(
    path.join(served.pageDir, "index.html"),
    SOURCE.replace(' id="rates%2Flimits"', ""),
    "utf8",
  );
  await told(page);
  await page.mouse.move(2, 2);
  await page.locator("h2").first().hover();
  await expect(page.locator(LINK)).toHaveCount(0);
});

test(
  "a refused copy says so in passing and leaves no error",
  { tag: "@firefox" },
  async ({ page, serve }) => {
    const served = await serve(SOURCE);
    await page.addInitScript(() => {
      navigator.clipboard.writeText = () => Promise.reject(new Error("refused"));
    });
    await openPage(page, served.baseUrl);
    await page.locator("section[id] > h2").hover();
    await page.locator(LINK).click();
    await expectPanelSays(page, "Link not copied");
    await expectPanelSays(page, "Link not copied", false);
    await expect((await panelMenu(page)).locator('[data-lf-row="errors"]')).toHaveCount(
      0,
    );
  },
);

test("a tap shows a heading's link and a second tap copies it", async ({
  browser,
  browserName,
  serve,
}) => {
  test.skip(browserName === "firefox", "Playwright's Firefox emulates no phone");

  const served = await serve(SOURCE);
  const context = await browser.newContext({
    viewport: { width: 390, height: 844 },
    hasTouch: true,
    isMobile: true,
  });
  await allowClipboard(context);
  const page = await context.newPage();
  await openPage(page, served.baseUrl);
  await page.evaluate(() => navigator.clipboard.writeText(""));

  const heading = page.locator("section[id] > h2");
  // Where the link shows: right after the heading's last words, since a phone's
  // gutter has no room for it. Read once while the user is on the heading, then left.
  await heading.evaluate((h: HTMLElement) => {
    h.tabIndex = -1;
    h.focus();
  });
  await expect(page.locator(LINK)).toHaveCount(1);
  const linkBox = await page.locator(LINK).boundingBox();
  if (!linkBox) throw new Error("heading link missing bounding box");
  await page.evaluate(() => {
    (document.activeElement as HTMLElement | null)?.blur();
  });
  await expect(page.locator(LINK)).toHaveCount(0);

  // The tap lands where the link will show. Showing the link copies nothing.
  await page.touchscreen.tap(
    linkBox.x + linkBox.width / 2,
    linkBox.y + linkBox.height / 2,
  );
  await expect(page.locator(LINK)).toHaveCount(1);
  expect(await shown(page)).toBe(1);
  expect(await page.evaluate(() => navigator.clipboard.readText())).toBe("");
  await expect(page.locator(LINK)).toHaveAccessibleName("Copy link to section");

  const control = page.locator(LINK);
  const expected = `${page.url().split("#")[0]}#rates%252Flimits`;
  expect(await copiedText(control, () => control.tap())).toBe(expected);
});

// Safari on an iPhone sends a tap no click where a control comes into view before it.
test("a tap on a link or commented words in a heading doesn't show the heading's own link", async ({
  browser,
  browserName,
  serve,
}) => {
  test.skip(browserName !== "chromium", "Only Chromium holds a finger down here");

  const served = await serve(SOURCE);
  const { id } = await postUserEvent(served.baseUrl, {
    kind: "comment",
    revision: 1,
    text: "Which limits?",
    anchor: { element: "rates%2Flimits", quote: "Rate limits" },
  });
  const page = await openTouchPage(browser, served.baseUrl, { isMobile: true });
  await page.evaluate((link) => {
    const seen = window as unknown as { __linkShown: boolean };
    seen.__linkShown = false;
    new MutationObserver(() => {
      seen.__linkShown ||= document.querySelector(link) !== null;
    }).observe(document.body, { subtree: true, childList: true });
  }, LINK);
  await page.locator("#plans").tap();
  await expect(page).toHaveURL(/#words$/);

  const heading = page.locator("section[id] > h2");
  const box = (await heading.boundingBox())!;
  const cdp = await openDevtools(page);
  await dispatchTouch(cdp, "touchStart", [[box.x + 20, box.y + box.height / 2]]);
  await expect(heading).toHaveAttribute("data-lf-over-mark");
  await dispatchTouch(cdp, "touchEnd", []);
  await expect(page.locator(`${PANEL_THREAD}[data-lf-thread="${id}"]`)).toBeVisible();
  expect(
    await page.evaluate(
      () => (window as unknown as { __linkShown: boolean }).__linkShown,
    ),
  ).toBe(false);
});

test("a finger that lands on a heading to scroll the page leaves the heading as it was", async ({
  browser,
  browserName,
  serve,
}) => {
  test.skip(browserName !== "chromium", "Only Chromium takes a finger's drag here");

  const served = await serve(
    leafPage(
      "Links",
      '<section id="a"><h2>First</h2><p>Words.</p></section>' +
        '<div style="height: 3000px"></div>',
    ),
  );
  const context = await browser.newContext({
    viewport: { width: 390, height: 844 },
    hasTouch: true,
    isMobile: true,
  });
  const page = await context.newPage();
  await openPage(page, served.baseUrl);
  const box = (await page.locator("h2").boundingBox())!;
  const at = (up: number) => [[box.x + 20, box.y + box.height / 2 - up]] as const;
  const cdp = await openDevtools(page);
  await dispatchTouch(cdp, "touchStart", at(0));
  for (const up of [20, 40, 60, 80]) await dispatchTouch(cdp, "touchMove", at(up));
  await expect.poll(() => page.evaluate(() => scrollY)).toBeGreaterThan(0);
  await dispatchTouch(cdp, "touchEnd", []);
  await told(page);
  await expect(page.locator("h2")).not.toBeFocused();
  await expect(page.locator(LINK)).toHaveCount(0);
});

test("each shown link stands by its heading", async ({ page, serve }) => {
  const source = leafPage(
    "Links",
    '<section id="a"><h2>First</h2><p>Words.</p></section>' +
      '<section id="b"><h2>Second</h2><p>Words.</p></section>' +
      '<section id="c"><h2 id="named">Named</h2><p>Words.</p>' +
      '<p class="lf-tag">Tag</p></section>' +
      '<section id="d"><h2>Fourth</h2><p>Words.</p></section>' +
      '<section id="e"><h2 id="late">Late</h2><p>Words.</p></section>',
    {
      head:
        "<style>#named { anchor-name: --mine; } .lf-tag { position: absolute;" +
        " position-anchor: --mine; top: anchor(bottom); left: anchor(right); }" +
        " #late.anchored { anchor-name: --late; }</style>",
    },
  );
  const served = await serve(source);
  await openPage(page, served.baseUrl);
  const links = page.locator(LINK);

  const standing = () =>
    page.evaluate((selector) => {
      return [...document.querySelectorAll(selector)]
        .filter((link) => getComputedStyle(link).opacity === "1")
        .map((link) => {
          const box = link.getBoundingClientRect();
          const middle = (box.top + box.bottom) / 2;
          const heading = [...document.querySelectorAll("h2")].find((h) => {
            const at = h.getBoundingClientRect();
            return (
              at.top <= middle &&
              middle <= at.bottom &&
              box.right <= at.left + 0.5 &&
              at.left - box.right < 48
            );
          });
          return heading?.textContent ?? null;
        })
        .sort();
    }, LINK);

  const tag = await page.locator(".lf-tag").boundingBox();
  await page.locator("#named").hover();
  await expect(links).toHaveCount(1);
  expect(await standing()).toEqual(["Named"]);
  expect(await page.locator(".lf-tag").boundingBox()).toEqual(tag);

  await page.evaluate(() => {
    const h = document.querySelector<HTMLElement>("#a > h2");
    if (!h) throw new Error("missing #a > h2");
    h.tabIndex = -1;
    h.focus();
  });
  await page.locator("#b > h2").hover();
  await expect(links).toHaveCount(2);
  expect(await standing()).toEqual(["First", "Second"]);

  // A press leaves focus in the link's button, which keeps it shown when the pointer
  // moves on to another heading.
  const secondIndex = await page.evaluate((selector) => {
    const h = document.querySelector("#b > h2");
    if (!h) throw new Error("missing #b > h2");
    const at = h.getBoundingClientRect();
    return [...document.querySelectorAll(selector)].findIndex((link) => {
      const box = link.getBoundingClientRect();
      const middle = (box.top + box.bottom) / 2;
      return at.top <= middle && middle <= at.bottom;
    });
  }, LINK);
  await page.locator(LINK).nth(secondIndex).click();
  await page.locator("#named").hover();
  expect(await standing()).toEqual(["Named", "Second"]);
  await page.mouse.move(2, 2);
  expect(await standing()).toEqual(["Second"]);
  expect(await page.locator(".lf-tag").boundingBox()).toEqual(tag);

  // Words selected in a heading under the pointer bring the anchored comment box,
  // which names the heading while its link shows. The link the pointer then shows
  // for an earlier heading stands by that heading, not by the one the box named.
  await page.mouse.click(2, 2);
  await selectWords(page, "#d > h2");
  expect(await standing()).toEqual(["Fourth"]);
  await page.locator("#a > h2").hover();
  expect(await standing()).toEqual(["First"]);

  // A rule of the author's that starts naming a heading after its link first showed,
  // here through a class the page's script adds, keeps its name and outranks the
  // runtime's sheet, so the link stands by the heading under a name beside it.
  await page.locator("#late").hover();
  expect(await standing()).toEqual(["Late"]);
  await page.mouse.move(2, 2);
  await page.evaluate(() => {
    document.querySelector("#late")?.classList.add("anchored");
  });
  await page.locator("#late").hover();
  expect(await standing()).toEqual(["Late"]);
  const names = await page
    .locator("#late")
    .evaluate((h) => getComputedStyle(h).anchorName);
  expect(names.split(", ")).toContain("--late");
});

test("enter copies a link no pointer has shown", async ({ page, serve }) => {
  const source = leafPage(
    "A decision's link",
    '<lf-group id="q" label="Which store?"><h3 id="q-h">Which store?</h3><lf-options id="c">' +
      '<lf-option id="a">Redis</lf-option><lf-option id="b">Postgres</lf-option>' +
      "</lf-options></lf-group>",
  );
  const served = await serve(source);
  await allowClipboard(page.context());
  await openPage(page, served.baseUrl);

  await page.keyboard.press("q");
  await expect(page.locator("#q")).toBeFocused();
  const expected = `${page.url().split("#")[0]}#q`;
  const chrome = page.locator(CHROME_ROOT);
  expect(await copiedText(chrome, () => page.keyboard.press("Enter"))).toBe(expected);
});

test("a heading's link takes its heading's scheme from its first showing", async ({
  page,
  serve,
}) => {
  const source = leafPage(
    "Dark heading",
    '<div style="color-scheme: dark; background: #1b1b1a">' +
      '<section id="panelled"><h2>Panelled</h2><p>Words.</p></section></div>',
  );
  const served = await serve(source);
  await openPage(page, served.baseUrl);

  await page.locator("#panelled > h2").hover();
  await expect(page.locator(LINK)).toHaveCount(1);
  expect(await shown(page)).toBe(1);
  const scheme = await page
    .locator(LINK)
    .evaluate((node) => getComputedStyle(node).colorScheme);
  expect(scheme, `the first link drew in the ${JSON.stringify(scheme)} scheme`).toBe(
    "dark",
  );
});

test("a heading's link follows the last line when narrow and stacks below pins", async ({
  browser,
  serve,
}) => {
  const source = leafPage(
    "Narrow section with pin",
    // A section rather than a group, whose Comment mark (`<ThreadMark />`) would carry
    // the comment on it in place of a margin pin.
    '<section id="q-narrow">' +
      '<h3 style="line-height: 1">How should a failed network fetch for a bundled widget module behave? (F9)</h3>' +
      "<p>Fallback content stays readable beside the error.</p>" +
      "</section>" +
      '<p style="margin: 0">Directly above the tight heading.</p>' +
      '<div style="display: flex">' +
      '<h3 id="tight" style="width: 48px; flex: none; margin: 0">Hi</h3>' +
      '<div style="flex: 1">Neighbour content beside the narrow heading.</div>' +
      "</div>" +
      '<p style="margin: 0">Directly below the tight heading.</p>',
  );
  const served = await serve(source, {
    events: [
      {
        kind: "comment",
        author: "user",
        revision: 1,
        id: "c-narrow",
        text: "Which is simpler?",
        anchor: { element: "q-narrow" },
      },
      {
        kind: "comment",
        author: "user",
        revision: 1,
        id: "c-tight",
        text: "Note on tight section",
        anchor: { element: "tight" },
      },
    ],
  });
  const context = await browser.newContext({
    viewport: { width: 680, height: 800 },
  });
  const page = await context.newPage();
  await openPage(page, served.baseUrl);
  await marginsLaidOut(page);

  const pinCluster = page.locator('.lf-margin-cluster[data-lf-margin-for="q-narrow"]');
  const pinMarker = pinCluster.locator(".lf-margin-marker");
  await expect(pinCluster).toHaveAttribute("data-lf-place", "pin");

  const lastLine = (selector: string) =>
    page.evaluate((sel) => {
      const h = document.querySelector(sel);
      if (!h) throw new Error(`missing ${sel}`);
      const r = document.createRange();
      r.selectNodeContents(h);
      const rects = [...r.getClientRects()].filter((b) => b.width && b.height);
      const last = rects.at(-1);
      if (!last) throw new Error(`no line rects for ${sel}`);
      return { top: last.top, bottom: last.bottom, right: last.right };
    }, selector);

  // Hovering the wrapped narrow heading places the link right after its last line,
  // clear of both the words and the top-right pin.
  const heading = page.locator("#q-narrow > h3");
  await heading.hover({ position: { x: 20, y: 12 } });
  const link = page.locator(`${LINK}.lf-heading-link-shown`);
  await expect(link).toHaveCount(1);
  const linkBox = await link.boundingBox();
  const pinBox = await pinMarker.boundingBox();
  if (!linkBox || !pinBox) throw new Error("missing link or pin bounding box");
  const lineNarrow = await lastLine("#q-narrow > h3");
  expect(linkBox.x - lineNarrow.right).toBeGreaterThanOrEqual(3.5);
  expect(linkBox.x - lineNarrow.right).toBeLessThan(8);
  expect(linkBox.x + linkBox.width).toBeLessThanOrEqual(pinBox.x - 3.5);
  const linkMidY = linkBox.y + linkBox.height / 2;
  const lineMidY = (lineNarrow.top + lineNarrow.bottom) / 2;
  expect(Math.abs(linkMidY - lineMidY)).toBeLessThanOrEqual(2);

  // A heading focused at desktop width stands in the left gutter; narrowing the window
  // re-measures that already-shown link after the wrapped last line.
  await page.mouse.move(2, 2);
  await expect(link).toHaveCount(0);
  await resized(page, 1280, 800);
  await page.evaluate(() => {
    const h = document.querySelector<HTMLElement>("#q-narrow > h3");
    if (!h) throw new Error("missing #q-narrow > h3");
    h.tabIndex = -1;
    h.focus();
  });
  await expect(link).toHaveCount(1);
  const h3Wide = await heading.boundingBox();
  const linkWide = await link.boundingBox();
  if (!h3Wide || !linkWide) throw new Error("missing wide bounding box");
  expect(linkWide.x + linkWide.width).toBeLessThanOrEqual(h3Wide.x + 0.5);

  await resized(page, 680, 800);
  const linkNarrow = await link.boundingBox();
  if (!linkNarrow) throw new Error("missing narrow link bounding box");
  const lineAfterResize = await lastLine("#q-narrow > h3");
  expect(linkNarrow.x - lineAfterResize.right).toBeGreaterThanOrEqual(3.5);
  expect(linkNarrow.x - lineAfterResize.right).toBeLessThan(8);
  const resizedMidY = linkNarrow.y + linkNarrow.height / 2;
  const resizedLineMidY = (lineAfterResize.top + lineAfterResize.bottom) / 2;
  expect(Math.abs(resizedMidY - resizedLineMidY)).toBeLessThanOrEqual(2);

  // Even when a very narrow heading leaves no room beside its pin and the two overlap,
  // the root-lane margin pin stacks above the heading link and wins pointer hits.
  await page.keyboard.press("Escape");
  await expect(link).toHaveCount(0);
  const tightH3 = page.locator("#tight");
  await tightH3.scrollIntoViewIfNeeded();
  await tightH3.evaluate((h: HTMLElement) => {
    h.tabIndex = -1;
    h.focus();
  });
  await expect(link).toHaveCount(1);
  const tightPin = page.locator(
    '.lf-margin-cluster[data-lf-margin-for="tight"] .lf-margin-marker',
  );
  const tightBox = await tightPin.boundingBox();
  const tightLinkBox = await link.boundingBox();
  if (!tightBox || !tightLinkBox) throw new Error("missing tight bounding box");

  const overlapLeft = Math.max(tightBox.x, tightLinkBox.x);
  const overlapRight = Math.min(
    tightBox.x + tightBox.width,
    tightLinkBox.x + tightLinkBox.width,
  );
  const overlapTop = Math.max(tightBox.y, tightLinkBox.y);
  const overlapBottom = Math.min(
    tightBox.y + tightBox.height,
    tightLinkBox.y + tightLinkBox.height,
  );
  expect(overlapLeft).toBeLessThan(overlapRight);
  expect(overlapTop).toBeLessThan(overlapBottom);

  const overlapX = (overlapLeft + overlapRight) / 2;
  const overlapY = (overlapTop + overlapBottom) / 2;
  const hit = await page.evaluate(
    ([x, y]: readonly [number, number]) => {
      const stack = document.elementsFromPoint(x, y);
      const pinIndex = stack.findIndex((e) => Boolean(e.closest(".lf-margin-cluster")));
      const linkIndex = stack.findIndex((e) => Boolean(e.closest(".lf-heading-link")));
      return { pinIndex, linkIndex };
    },
    [overlapX, overlapY] as const,
  );
  expect(hit.pinIndex).toBeGreaterThanOrEqual(0);
  expect(hit.linkIndex).toBeGreaterThanOrEqual(0);
  expect(hit.pinIndex).toBeLessThan(hit.linkIndex);
});
