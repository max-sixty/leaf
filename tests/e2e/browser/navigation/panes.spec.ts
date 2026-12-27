/** Reading keys and the reader's place in workspace panes and bounded blocks, across
 *  scroll behaviors, drags and revisions. */
import fs from "node:fs";
import path from "node:path";
import type { Locator, Page } from "playwright/test";
import type * as Focus from "../../../in_page/focus.ts";
import type * as Landing from "../../../in_page/landing.ts";
import type * as RenderFloatingPanel from "../../../in_page/render_floating_panel.ts";
import { openThreads, writeField } from "../../harness/actions.ts";
import { expect, test } from "../../harness/fixtures.ts";
import { inPage } from "../../harness/in-page.ts";
import { regionsSideBySide } from "../../harness/pages.ts";
import { ringFaults, ringsDrawn } from "../../harness/rings.ts";
import { leafPage, type ServedPage, type ServeFixture } from "../../harness/serve.ts";
import { REPO_ROOT } from "../../harness/session.ts";
import {
  holdRoutes,
  marginsLaidOut,
  openPage,
  paneScrollBehavior,
  panelSettled,
  panelView,
  rendered,
  resized,
  roundTrip,
  scrollSettled,
  waitForRevision,
} from "../../harness/waits.ts";
import {
  executableRevision,
  painted,
  suggestionControl,
} from "../projection/helpers.ts";
import {
  anchoredComment,
  commentNote,
  goToPassage,
  KEPT_IN_VIEW,
  pageAtRest,
  READING_REGIONS_PAGE,
  wheelTo,
  WT_MERGE_HTML,
  WT_MERGE_OPTIONS,
} from "./helpers.ts";

test.use({ watchShifts: false });

const focusInPage = inPage<typeof Focus>("tests/in_page/focus.js");
const landingInPage = inPage<typeof Landing>("tests/in_page/landing.js");
const renderFloatingPanel = inPage<typeof RenderFloatingPanel>(
  "tests/in_page/render_floating_panel.js",
);

interface PaneWindow extends Window {
  lineShown?: boolean;
}

const FIXTURE_PAGES_DIR = path.join(REPO_ROOT, "tests", "fixtures", "pages");

/** Serve a versioned fixture matching `dev/leaf_dev/page_fixtures.py`: stamp v1, admit
 *  its revision-1 seed log, publish v2, and acknowledge the seeded events. */
async function serveVersionedFixture(
  serve: ServeFixture,
  stem: "review-queue" | "current-proposed-comparison",
): Promise<ServedPage> {
  const v1 = fs.readFileSync(
    path.join(FIXTURE_PAGES_DIR, "versions", `${stem}.v1.html`),
    "utf8",
  );
  const v2 = fs.readFileSync(path.join(FIXTURE_PAGES_DIR, `${stem}.html`), "utf8");
  const served = await serve(v1);
  const lines = fs
    .readFileSync(path.join(FIXTURE_PAGES_DIR, `${stem}.jsonl`), "utf8")
    .trim()
    .split("\n")
    .filter(Boolean);
  for (const line of lines) {
    const {
      id: _id,
      author: _author,
      ts: _ts,
      ...payload
    } = JSON.parse(line) as Record<string, unknown>;
    await served.postEvent(payload);
  }
  await served.publish(2, v2, "Draft as authored");
  const events = await served.readEvents();
  const last = events.at(-1);
  if (last) {
    served.appendEvent({
      kind: "ack",
      author: "page",
      attention: false,
      through: last.seq,
    });
  }
  return served;
}

const NESTED_PROPOSAL_PAGE = leafPage(
  "nested proposal",
  `
<h1 id="title">Workshop</h1>
<lf-suggestion id="nested-change">
  <lf-old><p>Keep the practice walk indoors.</p></lf-old>
  <lf-new>
    <p>Take the practice walk outside.</p>
    <lf-group id="route-ask" label="Which route should the walk follow?">
      <h4 id="route-ask-h">Which route should the walk follow?</h4>
      <lf-options id="route">
        <lf-option id="route-garden">Through the garden</lf-option>
        <lf-option id="route-river">Along the river</lf-option>
      </lf-options>
    </lf-group>
  </lf-new>
</lf-suggestion>
`,
);

const CUT_SHORT_PAGE = READING_REGIONS_PAGE.replace(
  "<header><h1>Reading workspace</h1></header>",
  '<header style="position: static"><h1>Reading workspace</h1><p>' +
    Array.from(
      { length: 12 },
      () => "A header long enough to wrap to many lines at a phone's width.",
    ).join(" ") +
    "</p></header>",
);

const BOUNDED_LOG_FILLER = Array.from(
  { length: 40 },
  (_, n) => `<p>Filler paragraph ${n}, long enough to occupy a line of reading.</p>`,
).join("");

const askGroup = (name: string) =>
  `<lf-group id="${name}" label="Decide ${name}"><h3 id="${name}-h">Decide ${name}</h3>` +
  `<lf-options id="${name}-o"><lf-option id="${name}-a">Yes</lf-option>` +
  `<lf-option id="${name}-b">No</lf-option></lf-options></lf-group>`;

const DECISION_WORDS = Array.from(
  { length: 7 },
  (_, n) => `<p style="min-height: 200px">Paragraph ${n} between the decisions.</p>`,
).join("");

function boundedLogPage(named: boolean): string {
  const entries = Array.from(
    { length: 60 },
    (_, n) => `<p>Entry ${n}: the deploy copied shard ${n} to the new key format.</p>`,
  ).join("");
  const name = named ? ' id="log"' : "";
  return leafPage(
    "bounded log",
    `<h1 id="t">Deploy</h1>${BOUNDED_LOG_FILLER}<section id="deploy">` +
      `<div${name} class="log" data-bound="end">${entries}</div></section>` +
      BOUNDED_LOG_FILLER,
  );
}

function scrolledPast(
  page: Page,
  selector: string,
  prev: number,
  dir: ">" | "<" = ">",
) {
  return page.waitForFunction(
    ({ sel, bound, moved }: { sel: string; bound: number; moved: ">" | "<" }) => {
      const now = document.querySelector(sel)!.scrollTop;
      return moved === ">" ? now > bound : now < bound;
    },
    { sel: selector, bound: prev, moved: dir },
  );
}

async function stepped(
  page: Page,
  key: string,
  selector: string,
  dir: ">" | "<" = ">",
): Promise<void> {
  const before = await page.locator(selector).evaluate((el) => el.scrollTop);
  await page.keyboard.press(key);
  await scrolledPast(page, selector, before, dir);
  await scrollSettled(page, selector === "html" ? null : selector);
}

async function centreLog(page: Page, log: Locator): Promise<number> {
  await log.evaluate((el) => {
    const at = el.getBoundingClientRect();
    document.scrollingElement!.scrollBy({
      top: at.top + at.height / 2 - innerHeight / 2,
      behavior: "instant",
    });
  });
  await scrollSettled(page);
  return page.evaluate(() => document.scrollingElement!.scrollTop);
}

function readStepBelow(page: Page): Promise<number> {
  return page.evaluate(() => {
    const band =
      Number.parseFloat(
        getComputedStyle(document.scrollingElement!).scrollPaddingTop,
      ) || 0;
    return (
      document.querySelector("[data-read-step]")!.getBoundingClientRect().top - band
    );
  });
}

async function waitForPendingMark(page: Page): Promise<void> {
  await page.waitForFunction(
    () =>
      (CSS.highlights.get("lf-pending")?.size ?? 0) > 0 ||
      document.querySelector("[data-lf-mark~=pending]") !== null,
  );
}

async function leftStartBelow(
  page: Page,
  line: string = "left-start",
): Promise<number> {
  const box = (await page.locator(`#${line}`).boundingBox())!;
  const band = await landingInPage.call("band", page);
  return box.y - band.top;
}

async function cutShort(page: Page): Promise<number> {
  const left = page.locator("#left-reading");
  await resized(page, 520, 900);
  await paneScrollBehavior(left, "flow");
  await rendered(page);
  await page.evaluate(() => document.scrollingElement!.scrollTo(0, 0));
  await rendered(page);
  const box = (await page.locator("#left-start").boundingBox())!;
  await page.mouse.move(box.x + 10, box.y + 5);
  await page.mouse.wheel(0, 60);
  await scrolledPast(page, "html", 0);
  await scrollSettled(page);
  await rendered(page);
  const read = await leftStartBelow(page);
  await resized(page, 1200, 900);
  await paneScrollBehavior(left, "bounded");
  await rendered(page);
  expect(await leftStartBelow(page)).toBeLessThan(read - 40);
  return read;
}

test("reading keys chain at a document bound but stop at a task boundary", async ({
  browser,
  page,
  serve,
}) => {
  const content =
    '<div id="reader" data-bound="start">' +
    "<p>Run log line.</p>".repeat(100) +
    '</div><div style="height:1500px"></div>';

  for (const workspace of [false, true] as const) {
    await test.step(
      workspace ? "workspace task boundary" : "document bound",
      async () => {
        const source = workspace
          ? leafPage(
              "A bounded task",
              `<header><h1>Task</h1></header><lf-pane id="task" label="Task"><div>${content}</div></lf-pane>`,
              { layout: "workspace" },
            )
          : leafPage("A bounded document reader", `<h1>Reader</h1>${content}`);
        const served = await serve(source);
        const current = workspace ? await browser.newPage() : page;
        await openPage(current, served.url);
        const reader = current.locator("#reader");
        const outerSelector = workspace ? "#task > :not(header, footer)" : "html";
        const outer = current.locator(outerSelector);
        expect(
          await reader.evaluate((box) => box.scrollHeight > box.clientHeight),
        ).toBe(true);
        await reader.focus();
        await reader.evaluate((box) => {
          box.scrollTop = box.scrollHeight;
        });
        await stepped(current, "d", outerSelector);
        const before = await outer.evaluate((box) => box.scrollTop);
        await reader.evaluate((box) => {
          box.scrollTop = 0;
        });
        await current.keyboard.press("u");
        await scrolledPast(current, outerSelector, before, "<");
        if (workspace) {
          await outer.evaluate((box) => {
            box.scrollTop = box.scrollHeight;
          });
          await reader.evaluate((box) => {
            box.scrollTop = box.scrollHeight;
          });
          await current.keyboard.press("d");
          await scrollSettled(current, outerSelector);
          expect(
            await current.evaluate(() => document.scrollingElement!.scrollTop),
          ).toBe(0);
        }
      },
    );
  }
});

test("a focused reading surface preserves its passage on reflow", async ({
  page,
  serve,
}) => {
  const paragraphs = Array.from(
    { length: 12 },
    (_, number) =>
      `<p id="passage-${number}">Paragraph ${number}. ` +
      "The current passage stays readable when the viewport changes width. ".repeat(
        10,
      ) +
      "</p>",
  ).join("");
  const source = leafPage(
    "A focused reading surface",
    `<lf-pane id="reading" label="Reading"><div tabindex="0">${paragraphs}</div></lf-pane>`,
    { layout: "workspace" },
  );
  const served = await serve(source);
  await openPage(page, served.url);
  await resized(page, 1440, 900);
  const body = page.locator("#reading > div");
  await body.focus();
  await body.press("PageDown");
  await scrollSettled(page, "#reading > div");
  await rendered(page);
  const landmark = await body.evaluate((el) => {
    const top = el.getBoundingClientRect().top;
    return [...el.querySelectorAll("p")].find(
      (p) => p.getBoundingClientRect().top >= top,
    )!.id;
  });
  expect(await body.evaluate((el) => el.scrollTop)).toBeGreaterThan(0);
  await resized(page, 390, 900);
  await rendered(page);
  await expect(body).toBeFocused();
  const box = (await page.locator(`#${landmark}`).boundingBox())!;
  expect(box.y).toBeGreaterThanOrEqual(0);
  expect(box.y).toBeLessThan(900);
});

for (const workspace of [true, false] as const) {
  test(`reading keys follow the focused pane without moving its sibling (workspace=${workspace})`, async ({
    page,
    serve,
  }) => {
    let source = READING_REGIONS_PAGE;
    if (!workspace) {
      source = source
        .replace('class="layout-workspace"', 'class="layout-column"')
        .replace(
          "</head>",
          "<style>#reading-split lf-pane { block-size: 300px; }" +
            " #reading-split lf-pane > :not(header, footer)" +
            " { min-block-size: 0; overflow: auto; overscroll-behavior: contain; }" +
            "</style></head>",
        )
        .replace("</main>", '<div style="height:1500px"></div></main>');
    }
    const served = await serve(source);
    await openPage(page, served.url);
    if (!workspace) {
      expect(
        await page.evaluate(
          () =>
            document.scrollingElement!.scrollHeight >
            document.scrollingElement!.clientHeight,
        ),
      ).toBe(true);
    }
    const leftSel = "#left-reading > :not(header, footer)";
    const rightSel = "#right-reading > :not(header, footer)";
    const left = page.locator(leftSel);
    const right = page.locator(rightSel);
    const ranges = await page.evaluate(() =>
      Object.fromEntries(
        ["left-reading", "right-reading"].map((id) => {
          const body = document.querySelector(`#${id} > :not(header, footer)`)!;
          return [id, body.scrollHeight - body.clientHeight];
        }),
      ),
    );
    expect(Math.min(...Object.values(ranges))).toBeGreaterThan(300);

    await page.locator("#left-head").focus();
    await stepped(page, "d", leftSel);
    await scrollSettled(page);
    expect(await right.evaluate((el) => el.scrollTop)).toBe(0);
    expect(await page.evaluate(() => document.scrollingElement!.scrollTop)).toBe(0);
    const leftPosition = await left.evaluate((el) => el.scrollTop);

    await page.locator("#right-head").focus();
    await stepped(page, "d", rightSel);
    await scrollSettled(page);
    expect(await left.evaluate((el) => el.scrollTop)).toBe(leftPosition);
    expect(await page.evaluate(() => document.scrollingElement!.scrollTop)).toBe(0);

    await page.locator("#left-foot").focus();
    await page.keyboard.press(workspace ? "u" : "k");
    await scrolledPast(page, leftSel, leftPosition, "<");
    expect(await page.evaluate(() => document.scrollingElement!.scrollTop)).toBe(0);
  });
}

test("a click on a pane's words makes it the subject of every scroll key", async ({
  page,
  serve,
}) => {
  const leftBody = "#left-reading > :not(header, footer)";
  const rightBody = "#right-reading > :not(header, footer)";
  const served = await serve(READING_REGIONS_PAGE);
  await openPage(page, served.url);
  const readTops = () =>
    page.evaluate(() =>
      ["left-reading", "right-reading"].map(
        (id) => document.querySelector(`#${id} > :not(header, footer)`)!.scrollTop,
      ),
    );

  await page.locator("#left-start").click();
  await stepped(page, "j", leftBody);
  await stepped(page, "PageDown", leftBody);
  const [left, rightInit] = await readTops();
  expect(rightInit).toBe(0);

  await page.locator("#right-start").click();
  await stepped(page, "d", rightBody);
  expect((await readTops())[0]).toBe(left);

  await page.locator("#left-head").focus();
  await page.keyboard.press("Escape");
  expect(await page.evaluate(() => document.activeElement === document.body)).toBe(
    true,
  );
  await page.keyboard.press("u");
  await scrolledPast(page, leftBody, left!, "<");
  const [, right] = await readTops();
  await page.keyboard.press("g");
  await page.keyboard.press("Shift+g");
  await page.waitForFunction((sel: string) => {
    const body = document.querySelector(sel)!;
    return body.scrollHeight - body.clientHeight - body.scrollTop <= 2;
  }, leftBody);
  await page.keyboard.press("g");
  await page.keyboard.press("g");
  await page.waitForFunction(
    (sel: string) => document.querySelector(sel)!.scrollTop === 0,
    leftBody,
  );
  expect((await readTops())[1]).toBe(right);
});

for (const commented of [false, true] as const) {
  test(`the box waits for the press beside a pane the rail does not stand by (${commented ? "commented" : "empty"})`, async ({
    page,
    serve,
  }) => {
    const events = commented
      ? [anchoredComment("left-landmark", "stable semantic landmark")]
      : [];
    const served = await serve(READING_REGIONS_PAGE, { events });
    await openPage(page, served.url);
    if (commented) {
      await expect(page.locator(".lf-margin-cluster")).toHaveAttribute(
        "data-lf-place",
        "pin",
      );
    }
    await page.locator("#left-start").click();
    await expect(page.locator(".lf-anchored-comment-box")).toBeHidden();
    await expect(page.locator(".lf-anchored-comment-box-rest")).toBeHidden();
    await page.keyboard.press("c");
    await expect(page.locator(".lf-response-control")).toBeFocused();
  });
}

test("a walk from a pane reaches a question in view ahead of its words", async ({
  page,
  serve,
}) => {
  const served = await serve(
    leafPage(
      "a pane opening with options",
      '<header><h1 id="top">Queue</h1></header><div id="regions">' +
        '<lf-pane id="rail" label="Rail"><div><p>The words of the rail.</p>' +
        '</div></lf-pane><lf-pane id="detail" label="Detail"><div>' +
        '<lf-group id="first" label="First"><lf-options id="first-o">' +
        '<lf-option id="first-a">Take the first way</lf-option>' +
        '<lf-option id="first-b">Take the other way</lf-option></lf-options></lf-group>' +
        '<p id="after">The words after the first question run on for a line.</p>' +
        '<lf-group id="second" label="Second"><h3>Second</h3><lf-options id="second-o">' +
        '<lf-option id="second-a">Yes</lf-option>' +
        '<lf-option id="second-b">No</lf-option></lf-options></lf-group>' +
        "<div style='height: 1400px'></div></div></lf-pane></div>",
      { head: regionsSideBySide("regions", "1fr 3fr"), layout: "workspace" },
    ),
  );
  await openPage(page, served.url);
  await resized(page, 1440, 900);
  const detail = "#detail > :not(header, footer)";
  await paneScrollBehavior(page.locator("#detail"), "bounded");
  const box = (await page.locator(detail).boundingBox())!;
  await page.mouse.move(box.x + 300, box.y + 200);
  await page.mouse.wheel(0, 20);
  await scrolledPast(page, detail, 0);
  await scrollSettled(page, detail);
  await expect(page.locator("#first-o")).toBeInViewport();
  await page.keyboard.press("q");
  await expect(page.locator("#first")).toBeFocused();
});

test("a wheel or a press on words gives a pane the reading keys and the walk", async ({
  page,
  serve,
}) => {
  const rail = "#rail > :not(header, footer)";
  const detail = "#detail > :not(header, footer)";
  const served = await serve(
    leafPage(
      "a rail beside its detail",
      '<header><h1 id="top">Queue</h1></header><div id="regions">' +
        '<lf-pane id="rail" label="Rail"><div><a href="#top">Top</a>' +
        '<p id="rail-words" style="min-height: 6000px">The words of the rail.</p>' +
        '</div></lf-pane><lf-pane id="detail" label="Detail"><div>' +
        `${askGroup("first")}${DECISION_WORDS}${askGroup("second")}` +
        "<div style='height: 1400px'></div></div></lf-pane></div>",
      { head: regionsSideBySide("regions", "1fr 3fr"), layout: "workspace" },
    ),
  );
  await openPage(page, served.url);
  await resized(page, 1440, 900);
  await paneScrollBehavior(page.locator("#detail"), "bounded");

  const top = (selector: string) =>
    page.locator(selector).evaluate((el) => el.scrollTop);
  const box = (await page.locator(detail).boundingBox())!;
  await page.mouse.move(box.x + 300, box.y + 300);
  await page.mouse.wheel(0, 900);
  await scrolledPast(page, detail, 0);
  await scrollSettled(page, detail);
  expect(await page.evaluate(() => document.activeElement === document.body)).toBe(
    true,
  );
  await stepped(page, "j", detail);
  expect(await top(rail)).toBe(0);
  const first = (await page.locator("#first").boundingBox())!;
  const detailBox = (await page.locator(detail).boundingBox())!;
  expect(first.y + first.height).toBeLessThanOrEqual(detailBox.y);
  await page.keyboard.press("q");
  await expect(page.locator("#second")).toBeFocused();
  await scrollSettled(page, detail);

  await page.locator("#rail-words").click();
  await expect(page.locator(rail)).toBeFocused();
  const at = await top(detail);
  await stepped(page, "j", rail);
  expect(await top(detail)).toBe(at);
});

test(
  "an aside the page's own CSS scrolls keeps the reader's place and takes their keys",
  { tag: "@firefox" },
  async ({ page, serve }) => {
    const item = (name: string, n: number) =>
      `<li id="${name}${n}">Check ${n} <button>Done</button></li>`;
    const items = (name: string, count: number) =>
      Array.from({ length: count }, (_, n) => item(name, n)).join("");
    const source = (added: string) =>
      leafPage(
        "a checklist beside a log",
        `<article id="body">${"<p>Body paragraph.</p>".repeat(150)}</article>` +
          `<aside id="checks"><h2>Checks</h2><ul>${added}${items("c", 60)}</ul></aside>`,
        { head: KEPT_IN_VIEW, layout: null },
      );
    const served = await serve(source(""));
    await openPage(page, served.baseUrl);
    await resized(page, 900, 600);
    const line = page.locator("#c40");
    const asideAt = () => page.locator("#checks").evaluate((node) => node.scrollTop);
    const pageAt = () => page.evaluate(() => scrollY);
    await page.evaluate(() => scrollTo(0, 1500));
    await line.evaluate((node) => node.scrollIntoView({ block: "center" }));
    await scrollSettled(page);
    const before = (await line.boundingBox())!.y;
    await served.publish(2, source(items("new", 6)), "add six checks above");
    await waitForRevision(page, 2);
    await scrollSettled(page);
    expect(Math.abs((await line.boundingBox())!.y - before)).toBeLessThanOrEqual(2);

    const stood = await pageAt();
    const goesUp = async (act: () => Promise<void>) => {
      const from = await asideAt();
      await act();
      await expect.poll(asideAt).toBeLessThan(from);
      await scrollSettled(page, "#checks");
      expect(await pageAt()).toBe(stood);
    };
    const key = (name: string) => () => page.keyboard.press(name);
    await line.click({ position: { x: 4, y: 4 } });
    await goesUp(key("k"));
    await line.getByRole("button").click();
    // The button leaves the aside's view on the way, and the keys stay with the aside.
    for (const name of ["u", "u", "k"]) await goesUp(key(name));

    const kept = await asideAt();
    await page.mouse.move(100, 300);
    for (const act of [() => page.mouse.wheel(0, 100), key("j")]) {
      const from = await pageAt();
      await act();
      await expect.poll(pageAt).toBeGreaterThan(from);
      await scrollSettled(page);
    }
    expect(await asideAt()).toBe(kept);
  },
);

test("a press on a formula in a pane gives that pane the reading keys", async ({
  page,
  serve,
}) => {
  const rail = "#rail > :not(header, footer)";
  const detail = "#detail > :not(header, footer)";
  const served = await serve(
    leafPage(
      "a formula in a rail",
      '<header><h1 id="top">Queue</h1></header><div id="regions">' +
        '<lf-pane id="rail" label="Rail"><div>' +
        '<p id="rail-words">The cost is <code id="rail-formula" class="language-math">' +
        "c(x) = h x + c_0</code> per read.</p>" +
        '<div style="height: 6000px"></div></div></lf-pane>' +
        '<lf-pane id="detail" label="Detail"><div>' +
        '<p style="min-height: 6000px">The words of the detail.</p>' +
        "</div></lf-pane></div>",
      { head: regionsSideBySide("regions", "1fr 3fr"), layout: "workspace" },
    ),
  );
  await openPage(page, served.url);
  await resized(page, 1440, 900);
  const math = page.locator("#rail-formula math");
  await expect(math).toBeVisible();
  const box = (await math.boundingBox())!;
  await page.mouse.click(box.x + box.width / 2, box.y + box.height / 2);
  await expect(page.locator(rail)).toBeFocused();
  await stepped(page, "j", rail);
  expect(await page.locator(detail).evaluate((el) => el.scrollTop)).toBe(0);
});

test("the page hands a step it cannot take to its largest pane and takes it back", async ({
  page,
  serve,
}) => {
  const rail = "#rail > :not(header, footer)";
  const short = "#short > :not(header, footer)";
  const long = "#long > :not(header, footer)";
  const served = await serve(
    leafPage(
      "a rail, two panes and a footer",
      '<header><h1>Queue</h1></header><div id="regions">' +
        '<lf-pane id="rail" label="Rail"><div><a href="#long">Long</a>' +
        '<p style="min-height: 8000px">The words of the rail.</p></div></lf-pane>' +
        '<lf-pane id="short" label="Short"><div><a href="#long">Long</a>' +
        '<p style="min-height: 1200px">The words of the short pane.</p></div>' +
        '</lf-pane><lf-pane id="long" label="Long"><div>' +
        `${askGroup("first")}${DECISION_WORDS}${askGroup("second")}` +
        "<div style='height: 1400px'></div></div></lf-pane></div>",
      { head: regionsSideBySide("regions", "1fr 2fr 2fr"), layout: "workspace" },
    ).replace("</main>", "</main><footer><p>A site footer.</p></footer>"),
  );
  await openPage(page, served.url);
  await resized(page, 1440, 900);
  await paneScrollBehavior(page.locator("#long"), "bounded");

  const top = (selector: string) =>
    page.locator(selector).evaluate((el) => el.scrollTop);
  const still = async () => {
    expect([await top(rail), await top(short)]).toEqual([0, 0]);
  };

  const shortBox = (await page.locator(short).boundingBox())!;
  const longBox = (await page.locator(long).boundingBox())!;
  expect(Math.abs(shortBox.width - longBox.width)).toBeLessThanOrEqual(1);
  expect(await top("html")).toBe(0);
  await stepped(page, "d", "html");
  const atEnd = await top("html");
  expect(
    await page.evaluate((end: number) => {
      const root = document.scrollingElement!;
      return root.scrollHeight - root.clientHeight - end <= 2;
    }, atEnd),
  ).toBe(true);
  expect(await top(long)).toBe(0);

  await stepped(page, "d", long);
  await still();
  const read = await top(long);
  await stepped(page, "u", "html", "<");
  expect(await top("html")).toBe(0);
  expect(await top(long)).toBe(read);
  await stepped(page, "u", long, "<");
  await still();

  await stepped(page, "d", "html");
  await stepped(page, "d", long);
  await stepped(page, "d", long);
  await still();
  const first = (await page.locator("#first").boundingBox())!;
  expect(first.y + first.height).toBeLessThanOrEqual(
    (await page.locator(long).boundingBox())!.y,
  );
  await page.keyboard.press("q");
  await expect(page.locator("#second")).toBeFocused();
});

test("of two panes the same size on screen the one with more to scroll takes the step", async ({
  page,
  serve,
}) => {
  const served = await serve(
    leafPage(
      "a rail and two panes",
      '<header><h1>Queue</h1></header><div id="regions">' +
        '<lf-pane id="rail" label="Rail"><div>' +
        '<p style="min-height: 8000px">The words of the rail.</p></div></lf-pane>' +
        '<lf-pane id="short" label="Short"><div>' +
        '<p style="min-height: 1200px">The words of the short pane.</p></div>' +
        '</lf-pane><lf-pane id="long" label="Long"><div>' +
        '<p style="min-height: 3000px">The words of the long pane.</p></div>' +
        "</lf-pane></div>",
      { head: regionsSideBySide("regions", "1fr 2fr 2fr"), layout: "workspace" },
    ),
  );
  await openPage(page, served.url);
  await resized(page, 1440, 900);
  await paneScrollBehavior(page.locator("#long"), "bounded");
  await stepped(page, "j", "#long > :not(header, footer)");
  expect(
    await page.evaluate(() =>
      [
        document.scrollingElement!,
        ...["#rail", "#short"].map((id) => document.querySelector(`${id} > div`)!),
      ].map((box) => box.scrollTop),
    ),
  ).toEqual([0, 0, 0]);
});

for (const shape of [
  "long-page",
  "site-header",
  "workspace",
  "workspace-footer",
] as const) {
  test(`a step up goes to a log only where the window holds main (${shape})`, async ({
    page,
    serve,
  }) => {
    const entries = Array.from(
      { length: 60 },
      (_, n) => `<p>Entry ${n}: a line of the deploy.</p>`,
    ).join("");
    const logMarkup = `<div id="log" data-bound="end">${entries}</div>`;
    const workspace = shape.startsWith("workspace");
    let source: string;
    if (workspace) {
      source = leafPage(
        "a log in a workspace",
        `<header><h1>Deploy</h1></header><lf-pane id="pane" label="Log"><div>${logMarkup}</div></lf-pane>`,
        { layout: "workspace" },
      );
    } else if (shape === "long-page") {
      source = leafPage(
        "a log atop a long page",
        `<h1>Deploy</h1>${logMarkup}${BOUNDED_LOG_FILLER}`,
      );
    } else {
      source = leafPage(
        "a log below a site header",
        `<h1>Deploy</h1>${logMarkup}<p>The deploy's last notes.</p>`,
      ).replace(
        "<main",
        '<header><p>A site header.</p><p style="height: 300px">Banner.</p></header><main',
      );
    }
    if (shape === "workspace-footer") {
      source = source.replace(
        "</main>",
        "</main><footer><p>A site footer.</p></footer>",
      );
    }
    const served = await serve(source);
    await openPage(page, served.url);
    await resized(page, 1440, 900);
    const log = page.locator("#log");
    await expect(log).toBeInViewport();
    if (shape === "site-header") {
      expect(
        await page.evaluate(() => {
          const { height, bottom } = document
            .querySelector("body > main")!
            .getBoundingClientRect();
          return height < innerHeight && bottom > innerHeight;
        }),
      ).toBe(true);
    }
    const end = await log.evaluate((el) => el.scrollHeight - el.clientHeight);
    expect(end).toBeGreaterThan(0);
    await page.waitForFunction(
      (limit: number) => document.getElementById("log")!.scrollTop >= limit - 2,
      end,
    );

    await page.keyboard.press("k");
    if (workspace) {
      await scrolledPast(page, "#log", end - 2, "<");
      await scrollSettled(page, "#log");
      expect(await page.evaluate(() => document.scrollingElement!.scrollTop)).toBe(0);
      return;
    }
    await stepped(page, "j", "html");
    await scrollSettled(page, "#log");
    expect(
      Math.abs((await log.evaluate((el) => el.scrollTop)) - end),
    ).toBeLessThanOrEqual(2);
  });
}

test("a closed threads panel hands the page back where the user was reading", async ({
  page,
  serve,
}) => {
  const paragraphs = Array.from(
    { length: 12 },
    (_, n) =>
      `<p id="p${n}" style="min-height: 12rem">Paragraph ${n} has <a href="#p${n}">a link</a>.</p>`,
  ).join("");
  const served = await serve(
    leafPage("A long page", `<h1>A long page</h1>${paragraphs}`),
  );
  await openPage(page, served.url);
  await resized(page, 1440, 900);
  await page.locator("#p8").evaluate((p) => p.scrollIntoView({ block: "start" }));
  await page.keyboard.press("g");
  await page.keyboard.press("Shift+t");
  await expect(page.locator(panelView("threads"))).toBeFocused();
  await page.keyboard.press("g");
  await page.keyboard.press("p");
  await page.keyboard.press("Tab");
  expect(
    await page.evaluate(() => {
      const at = document.activeElement!.getBoundingClientRect();
      return (
        document.activeElement!.matches("main a") &&
        at.top > 0 &&
        at.bottom < innerHeight
      );
    }),
  ).toBe(true);

  await openThreads(page);
  await page.locator(".lf-fp-close").click();
  await panelSettled(page, false);
  const top = await page.evaluate(() => document.scrollingElement!.scrollTop);
  await page.keyboard.press("d");
  await scrolledPast(page, "html", top);
});

test("a let-go never lands in a closed fold", async ({ page, serve }) => {
  const served = await serve(
    leafPage(
      "closed fold",
      "<h1>Fold</h1>" +
        Array.from({ length: 20 }, (_, i) => `<p>Before ${i}.</p>`).join("") +
        '<details id="fold"><summary>More</summary>' +
        "<p>Words inside a closed fold.</p></details>" +
        Array.from({ length: 60 }, (_, i) => `<p>After ${i}.</p>`).join(""),
    ),
  );
  await openPage(page, served.url);
  await resized(page, 1280, 800);
  await page.evaluate(() => {
    const fold = document.getElementById("fold")!;
    fold.scrollIntoView({ block: "start", behavior: "instant" });
    const summary = fold.querySelector("summary")!.getBoundingClientRect();
    document.scrollingElement!.scrollTop += summary.bottom + 2;
  });
  await scrollSettled(page);
  await page.keyboard.press("g");
  await page.keyboard.press("Shift+t");
  await expect(page.locator(panelView("threads"))).toBeFocused();
  await page.keyboard.press("Escape");
  await panelSettled(page, false);
  expect(await page.evaluate(() => document.activeElement === document.body)).toBe(
    true,
  );
});

test("a pane body's ring is drawn whole against the workspace edges", async ({
  page,
  serve,
}) => {
  const served = await serve(READING_REGIONS_PAGE);
  await openPage(page, served.url);
  await resized(page, 1440, 900);
  await paneScrollBehavior(page.locator("#left-reading"), "bounded");
  await page.locator("#left-head").focus();
  await page.keyboard.press("Tab");
  const body = page.locator("#left-reading > :not(header, footer)");
  await expect(body).toBeFocused();
  const drawn = await ringsDrawn(page);
  expect(drawn.length).toBeGreaterThan(0);
  expect(ringFaults(drawn, "the focused pane body")).toEqual([]);
});

test("a restored place holds for the return until someone else moves the box", async ({
  page,
  serve,
}) => {
  const served = await serve(CUT_SHORT_PAGE);
  await openPage(page, served.url);
  const body = page.locator("#left-reading > :not(header, footer)");

  const narrowed = async () => {
    await resized(page, 520, 900);
    await paneScrollBehavior(page.locator("#left-reading"), "flow");
    await rendered(page);
  };

  await test.step("move=none", async () => {
    const read = await cutShort(page);
    await narrowed();
    expect(Math.abs((await leftStartBelow(page)) - read)).toBeLessThanOrEqual(2);
  });

  for (const move of ["script", "fragment", "back"] as const) {
    await test.step(`move=${move}`, async () => {
      const read = await cutShort(page);
      if (move === "script") {
        await body.evaluate((el) => {
          el.scrollTop += 300;
        });
        const moved = await body.evaluate((el) => el.scrollTop);
        await scrollSettled(page);
        await rendered(page);
        await page.evaluate(() => {
          document
            .querySelector("#right-reading > div")!
            .append(
              Object.assign(document.createElement("p"), { textContent: "More." }),
            );
        });
        await rendered(page);
        expect(
          Math.abs((await body.evaluate((el) => el.scrollTop)) - moved),
        ).toBeLessThanOrEqual(2);
      } else {
        await page.evaluate(() => {
          location.hash = "left-landmark";
        });
        await rendered(page);
        await expect(page.locator("#left-landmark")).toBeInViewport();
        if (move === "back") {
          await page.evaluate(() => {
            location.hash = "left-end";
          });
          await rendered(page);
          await page.goBack();
          await rendered(page);
        }
      }
      await narrowed();
      expect(await leftStartBelow(page)).toBeLessThan(read - 100);
    });
  }
});

test(
  "a split drag keeps a pane's reading",
  { tag: "@webkit" },
  async ({ page, serve }) => {
    const source = READING_REGIONS_PAGE.replace(
      '<p id="left-start">Left start with enough words to preserve this landmark.</p>',
      `<p id='left-start'>${"Left start words rewrap as the pane narrows. ".repeat(60)}</p>`,
    ).replace("</style>", "#left-reading > div { overflow-anchor: none; }</style>");
    const served = await serve(source);
    await openPage(page, served.url);
    const left = page.locator("#left-reading > :not(header, footer)");
    await paneScrollBehavior(page.locator("#left-reading"), "bounded");
    const landmarkTop = () =>
      page.evaluate(
        () =>
          document.querySelector("#left-landmark")!.getBoundingClientRect().top -
          document.querySelector("#left-reading > div")!.getBoundingClientRect().top,
      );
    const box = (await left.boundingBox())!;
    await page.mouse.move(box.x + 50, box.y + 50);
    await renderFloatingPanel.call("watchScrollEnd", left);
    const delta = await left.evaluate(
      (el) =>
        (document.querySelector("#left-landmark") as HTMLElement).offsetTop -
        (el as HTMLElement).offsetTop -
        60,
    );
    await page.mouse.wheel(0, delta);
    await renderFloatingPanel.waitFor("scrollEnded", page);
    await pageAtRest(page);
    const before = await landmarkTop();
    await page.evaluate(async () => {
      const split = document.querySelector<HTMLElement>("#reading-split")!;
      for (let pct = 60; pct > 20; pct -= 4) {
        split.style.gridTemplateColumns = `${pct}fr ${100 - pct}fr`;
        await new Promise((r) => requestAnimationFrame(r));
      }
    });
    await pageAtRest(page);
    expect(Math.abs((await landmarkTop()) - before)).toBeLessThanOrEqual(1);
  },
);

test("a passage read in a flowing pane returns after the panes scroll alone", async ({
  page,
  serve,
}) => {
  const served = await serve(WT_MERGE_HTML, WT_MERGE_OPTIONS);
  await openPage(page, served.url);
  await resized(page, 390, 800);
  await rendered(page);
  await page.locator("#merge-steps-pane p").first().scrollIntoViewIfNeeded();
  await scrollSettled(page);
  await rendered(page);
  const box = (await page.locator("#merge-steps-pane").boundingBox())!;
  await page.mouse.move(box.x + 40, Math.min(box.y + 120, 700));
  const before = await page.evaluate(() => document.scrollingElement!.scrollTop);
  await page.mouse.wheel(0, 300);
  await scrolledPast(page, "html", before);
  await scrollSettled(page);
  await rendered(page);
  await page.evaluate(() => {
    const band =
      Number.parseFloat(
        getComputedStyle(document.scrollingElement!).scrollPaddingTop,
      ) || 0;
    const block = [
      ...document.querySelectorAll<HTMLElement>("#merge-steps-pane p"),
    ].find((p) => p.getBoundingClientRect().top >= band)!;
    block.dataset["readStep"] = "";
  });
  const below = await readStepBelow(page);
  await expect(page.locator("[data-read-step]")).toBeInViewport();
  for (const width of [1200, 390] as const) {
    await resized(page, width, 800);
    await rendered(page);
  }
  expect(Math.abs((await readStepBelow(page)) - below)).toBeLessThanOrEqual(2);
});

for (const overscroll of ["auto", "contain"] as const) {
  test(`a wheel in a box is no choice of the page around it (overscroll=${overscroll})`, async ({
    browserName,
    page,
    serve,
  }) => {
    const lines = Array.from(
      { length: 60 },
      (_, n) =>
        `<p id="log-${n}">Log line ${n}, long enough to read as its own passage.</p>`,
    ).join("");
    const opening = Array.from(
      { length: 20 },
      (_, n) => `<p>Opening paragraph ${n} sets the scene before the log.</p>`,
    ).join("");
    const source = leafPage(
      "A box in a page",
      "<style>@media (width < 700px) {" +
        " #log { block-size: auto !important; overflow: visible !important; } }</style>" +
        `${opening}<div id="log" data-bound="start"` +
        ` style="block-size: 320px; overscroll-behavior: ${overscroll}">${lines}` +
        "</div><div id='room' style='height: 1200px'></div>",
    );
    const served = await serve(source);
    await openPage(page, served.url);
    await resized(page, 1200, 800);
    await rendered(page);
    const log = page.locator("#log");
    await log.scrollIntoViewIfNeeded();
    await page.mouse.move(600, 400);
    await page.mouse.wheel(0, 900);
    await scrolledPast(page, "html", 0);
    await scrollSettled(page);
    await rendered(page);
    const box = (await log.boundingBox())!;
    await page.mouse.move(box.x + 30, box.y + 60);
    await page.mouse.wheel(0, 600);
    await scrolledPast(page, "#log", 0);
    await scrollSettled(page);
    await rendered(page);
    if (overscroll === "contain") {
      test.skip(
        browserName !== "chromium",
        "Playwright's Firefox wheel passes overscroll-behavior by",
      );
      await log.evaluate((el) => {
        el.scrollTop = el.scrollHeight;
      });
      await scrollSettled(page);
      await rendered(page);
      await page.mouse.wheel(0, 300);
      await scrollSettled(page);
      await rendered(page);
    }
    const read = await page.evaluate(() => {
      const rect = document.getElementById("log")!.getBoundingClientRect();
      return [...document.querySelectorAll("#log p")].find(
        (p) => p.getBoundingClientRect().top >= rect.top,
      )!.id;
    });
    const before = await page.evaluate(() => document.scrollingElement!.scrollTop);
    await page.evaluate(() => {
      document.getElementById("room")!.style.height = "0px";
    });
    await scrolledPast(page, "html", before, "<");
    await scrollSettled(page);
    await rendered(page);
    await resized(page, 390, 800);
    await rendered(page);
    await expect(page.locator(`#${read}`)).toBeInViewport();
  });
}

test("workspace scroll behavior changes keep each pane's reading", async ({
  page,
  serve,
}) => {
  const served = await serve(READING_REGIONS_PAGE);
  await openPage(page, served.url);
  const left = page.locator("#left-reading > :not(header, footer)");
  const right = page.locator("#right-reading > :not(header, footer)");
  await paneScrollBehavior(page.locator("#left-reading"), "bounded");
  await left.evaluate((el) => {
    el.scrollTop = 180;
  });
  await right.evaluate((el) => {
    el.scrollTop = 380;
  });
  await page.locator("#right-subject").focus();

  await resized(page, 520, 900);
  await paneScrollBehavior(page.locator("#left-reading"), "flow");
  await expect(page.locator("#right-subject")).toBeFocused();
  await resized(page, 1200, 900);
  await paneScrollBehavior(page.locator("#left-reading"), "bounded");
  const readings = [
    await left.evaluate((el) => el.scrollTop),
    await right.evaluate((el) => el.scrollTop),
  ] as const;
  expect(readings[0]).toBeGreaterThan(100);
  expect(readings[1]).toBeGreaterThan(250);
  expect(Math.abs(readings[0] - readings[1])).toBeGreaterThan(100);
  await expect(page.locator("#right-subject")).toBeFocused();
});

test("a tall local comment survives its pane's scroll behavior and return", async ({
  page,
  serve,
}) => {
  const source = READING_REGIONS_PAGE.replace(
    '<footer><button id="left-foot">',
    '<footer style="min-height: 220px"><button id="left-foot">',
  );
  const served = await serve(source);
  await openPage(page, served.url);
  const left = page.locator("#left-reading > :not(header, footer)");
  const right = page.locator("#right-reading > :not(header, footer)");
  const target = page.locator("#left-end");
  await paneScrollBehavior(page.locator("#left-reading"), "bounded");

  await left.evaluate((body) => {
    body.scrollTop = body.scrollHeight;
  });
  await right.evaluate((body) => {
    body.scrollTop = 320;
  });
  await target.click({ clickCount: 3 });
  const field = page.locator(".lf-response-control");
  await expect(field).toBeVisible();
  await field.click();
  await expect(field).toBeFocused();
  await waitForPendingMark(page);

  const readSibling = () =>
    right.evaluate((body) => ({
      scroll: body.scrollTop,
      box: body.getBoundingClientRect().toJSON(),
    }));
  const siblingBefore = await readSibling();
  const draft = Array.from(
    { length: 20 },
    (_, i) => `Line ${i + 1}: keep this unsent pane comment available through reflow.`,
  ).join("\n");
  await writeField(field, draft);
  await expect(field).toHaveJSProperty("value", draft);
  await expect(
    page.getByRole("button", { name: "Comment", exact: true }),
  ).toBeVisible();
  expect(await readSibling()).toEqual(siblingBefore);
  await rendered(page);
  expect(
    await field.evaluate((box) => {
      box.scrollTop = box.scrollHeight;
      return box.scrollTop + box.clientHeight >= box.scrollHeight - 1;
    }),
  ).toBe(true);

  await resized(page, 520, 900);
  await paneScrollBehavior(page.locator("#left-reading"), "flow");
  await expect(field).toBeFocused();
  await expect(field).toHaveJSProperty("value", draft);
  await expect(
    page.getByRole("button", { name: "Comment", exact: true }),
  ).toBeVisible();

  await resized(page, 1200, 900);
  await paneScrollBehavior(page.locator("#left-reading"), "bounded");
  await expect(field).toBeFocused();
  await expect(field).toHaveJSProperty("value", draft);
  expect(
    Math.abs((await right.evaluate((body) => body.scrollTop)) - siblingBefore.scroll),
  ).toBeLessThanOrEqual(1);

  await page.keyboard.press("Escape");
  await expect(page.locator(".lf-anchored-comment-box-draft")).toBeHidden();
  await expect(page.locator(".lf-live")).toContainText("Draft kept");
  await page.keyboard.press("g");
  await page.keyboard.press("i");
  await expect(field).toBeFocused();
  await expect(field).toHaveJSProperty("value", draft);
  expect(await painted(page, "lf-pending")).toContain("Left end");
});

test("a key pressed with nothing focused keeps the place read in a pane", async ({
  page,
  serve,
}) => {
  const served = await serve(READING_REGIONS_PAGE);
  await openPage(page, served.url);
  await resized(page, 1200, 900);
  await paneScrollBehavior(page.locator("#left-reading"), "bounded");
  const leftSel = "#left-reading > :not(header, footer)";
  const box = (await page.locator(leftSel).boundingBox())!;
  await page.mouse.move(box.x + 50, box.y + 50);
  await page.mouse.wheel(0, 240);
  await scrolledPast(page, leftSel, 0);
  await scrollSettled(page, leftSel);
  const landmark = page.locator("#left-landmark");
  const read = (await landmark.boundingBox())!.y;

  await page.keyboard.press("Shift");
  await resized(page, 520, 900);
  await paneScrollBehavior(page.locator("#left-reading"), "flow");
  await rendered(page);
  expect(
    await page.evaluate(() => document.scrollingElement!.scrollTop),
  ).toBeGreaterThan(0);
  expect(Math.abs((await landmark.boundingBox())!.y - read)).toBeLessThanOrEqual(3);
});

test("a wheel reading without focus becomes the bounded pane subject", async ({
  page,
  serve,
}) => {
  const source = READING_REGIONS_PAGE.replace(
    '<div style="height: 320px"></div>',
    '<div style="height: 60px"></div>',
  );
  const served = await serve(source);
  await openPage(page, served.url);
  await resized(page, 520, 900);
  await paneScrollBehavior(page.locator("#left-reading"), "flow");
  const rightLandmark = page.locator("#right-landmark");
  await rightLandmark.scrollIntoViewIfNeeded();
  await page.evaluate(() => {
    (document.activeElement as HTMLElement | null)?.blur();
  });
  const box = (await rightLandmark.boundingBox())!;
  await page.mouse.move(box.x + 8, box.y + 8);
  const start = page.locator("#right-start");
  const goal = await page.evaluate(
    () => -document.querySelector("#right-start")!.getBoundingClientRect().height - 10,
  );
  await wheelTo(page, start, goal);
  const hidden = await page.evaluate(
    () => document.querySelector("#right-start")!.getBoundingClientRect().bottom,
  );
  expect(hidden).toBeLessThanOrEqual(0);
  const relative = await page.evaluate(() => {
    const landmark = document.querySelector("#right-landmark")!;
    const root = document.scrollingElement!;
    return (
      landmark.getBoundingClientRect().top -
      (Number.parseFloat(getComputedStyle(root).scrollPaddingTop) || 0)
    );
  });

  await resized(page, 1200, 900);
  await paneScrollBehavior(page.locator("#left-reading"), "bounded");
  const right = page.locator("#right-reading > :not(header, footer)");
  expect(await right.evaluate((el) => el.scrollTop)).toBeGreaterThan(0);
  const after = await page.evaluate(() => {
    const landmark = document.querySelector("#right-landmark")!;
    const scroller = document.querySelector("#right-reading > :not(header, footer)")!;
    return (
      landmark.getBoundingClientRect().top -
      scroller.getBoundingClientRect().top -
      (Number.parseFloat(getComputedStyle(scroller).scrollPaddingTop) || 0)
    );
  });
  expect(Math.abs(after - relative)).toBeLessThanOrEqual(3);
});

test("a pane comment stays in its reading region", async ({ page, serve }) => {
  const source = READING_REGIONS_PAGE.replace(
    '<footer><button id="left-foot">',
    '<footer style="min-height: 220px"><button id="left-foot">',
  );
  const root = "pane-comment";
  const served = await serve(source, {
    events: [anchoredComment("left-start", "enough words to preserve", root)],
  });
  served.appendEvent({
    kind: "reply",
    author: "agent",
    parent: root,
    revision: 1,
    text: Array.from(
      { length: 20 },
      (_, i) =>
        `Pane consideration ${i}: enough explanation to require local scrolling.`,
    ).join("\n\n"),
  });
  await openPage(page, served.url);
  const cluster = page.locator('[data-lf-margin-for="left-start"].lf-margin-cluster');
  await expect(cluster).toHaveCount(1);
  await marginsLaidOut(page);
  await expect(cluster).toHaveAttribute("data-lf-place", "pin");
  const placement = await cluster.evaluate((el) => ({
    inLane: Boolean(el.closest(".lf-margin-lane")),
    inPage: Boolean(el.closest("main")),
    cluster: el.getBoundingClientRect().toJSON() as DOMRect,
    body: document
      .querySelector("#left-reading > :not(header, footer)")!
      .getBoundingClientRect()
      .toJSON() as DOMRect,
    sibling: document
      .querySelector("#right-reading")!
      .getBoundingClientRect()
      .toJSON() as DOMRect,
  }));
  expect(placement.inLane && !placement.inPage).toBe(true);
  expect(placement.cluster.left).toBeGreaterThanOrEqual(placement.body.left);
  expect(placement.cluster.right).toBeLessThanOrEqual(placement.body.right + 6);
  expect(placement.cluster.right).toBeLessThanOrEqual(placement.sibling.left);

  await (await commentNote(page, "#left-start")).press("Enter");
  const preview = page.locator(".lf-margin-preview");
  await expect(preview).toBeVisible();
  await expect(preview).toHaveAttribute("data-lf-thread-placement", /.+/);
  const previewGeometry = await preview.evaluate((el) => {
    const card = el.getBoundingClientRect();
    const history = el.querySelector(".lf-thread-transcript")!;
    const body = document
      .querySelector("#left-reading > :not(header, footer)")!
      .getBoundingClientRect();
    return {
      card: card.toJSON() as DOMRect,
      body: body.toJSON() as DOMRect,
      scrollHeight: history.scrollHeight,
      clientHeight: history.clientHeight,
    };
  });
  expect(previewGeometry.card.top).toBeGreaterThanOrEqual(previewGeometry.body.top);
  expect(previewGeometry.card.bottom).toBeLessThanOrEqual(previewGeometry.body.bottom);
  expect(previewGeometry.scrollHeight).toBeGreaterThan(previewGeometry.clientHeight);
  const history = preview.locator(".lf-thread-transcript");
  await history.evaluate((el) => {
    el.scrollTop = el.scrollHeight;
  });
  expect(await history.evaluate((el) => el.scrollTop)).toBeGreaterThan(0);
  await page.keyboard.press("Escape");
  await expect(preview).toBeHidden();
  await page.keyboard.press("t");
  await expect(preview).toBeVisible();
  await expect(preview.locator(".lf-page-thread")).toBeFocused();
});

for (const [install, gesture] of [
  ["patch", "wheel"],
  ["patch", "reveal"],
  ["patch", "untouched"],
  ["patch", "focus"],
  ["reload", "wheel"],
] as const) {
  test(`revision restoration yields to input while a diagram loads (${install}, ${gesture})`, async ({
    page,
    serve,
  }) => {
    const source = READING_REGIONS_PAGE.replace(
      '<button id="left-head">',
      '<label>Draft <input id="reading-draft"></label><button id="left-head">',
    )
      .replace(
        "</head>",
        "<style>#reading-split lf-pane { block-size: 420px; }" +
          " #reading-split lf-pane > :not(header, footer)" +
          " { min-block-size: 0; overflow: auto; }</style></head>",
      )
      .replace(
        '<main class="layout-workspace">',
        '<main class="layout-column"><lf-tabs id="reading-tabs" flow="page">' +
          '<lf-tab id="first-tab" label="First">',
      )
      .replace(
        "</main>",
        '</lf-tab><lf-tab id="second-tab" label="Second">' +
          '<lf-pane id="other-reading" label="Other reading">' +
          '<div><p id="other-start">Another reading with enough words to preserve its landmark.</p>' +
          '<div style="height: 1000px"></div></div></lf-pane></lf-tab></lf-tabs></main>',
      );
    const served = await serve(source);
    await openPage(page, served.baseUrl);
    await page.locator("#reading-draft").fill("kept draft");
    const leftSel = "#left-reading > :not(header, footer)";
    const left = page.locator(leftSel);
    await left.evaluate((el) => {
      el.scrollTop = 300;
    });
    await page
      .locator("#reading-draft")
      .evaluate((el) => (el as HTMLInputElement).setSelectionRange(4, 4));
    const typing = install === "patch";
    if (!typing) {
      await page.locator("#left-head").focus();
    }
    let revised = source
      .replace('<p id="left-start">', '<p>Added context.</p><p id="left-start">')
      .replace(
        '<p id="left-end">',
        '<lf-diagram id="late-diagram"><pre>graph LR; A --&gt; B</pre></lf-diagram><p id="left-end">',
      );
    const before = await page
      .locator("#left-landmark")
      .evaluate((el) => el.getBoundingClientRect().top);
    if (install === "reload") {
      revised = executableRevision(revised, "new renderer");
    }

    let scroll = 0;
    let wheeled = 0;
    await holdRoutes(page, "**/vendor/pele.esm.js", async (held) => {
      await served.publish(2, revised, "Add a diagram");
      await held;
      const draft = page.locator("#reading-draft");
      if (typing) {
        await expect(draft).toBeFocused();
        expect(
          await draft.evaluate((el) => (el as HTMLInputElement).selectionStart),
        ).toBe(4);
      }
      if (gesture === "wheel") {
        await left.hover();
        await page.mouse.wheel(0, 220);
        await scrolledPast(page, leftSel, 150);
        if (install === "patch") {
          await scrolledPast(page, leftSel, 300);
          await scrollSettled(page, leftSel);
        }
      } else if (gesture === "focus") {
        await page.locator("#right-head").click();
      } else if (gesture === "reveal") {
        await page.getByRole("tab", { name: "Second", exact: true }).click();
      }
      scroll = await left.evaluate((el) => el.scrollTop);
      wheeled = await page
        .locator("#left-landmark")
        .evaluate((el) => el.getBoundingClientRect().top);
    });

    await waitForRevision(page, 2);
    await expect(page.locator("#late-diagram svg")).toHaveCount(1);
    await expect(page.locator("#reading-draft")).toHaveValue("kept draft");
    await expect(
      page.getByRole("tab", {
        name: gesture === "reveal" ? "Second" : "First",
        exact: true,
      }),
    ).toHaveAttribute("aria-selected", "true");
    if (gesture === "wheel" && install === "patch") {
      const now = await page
        .locator("#left-landmark")
        .evaluate((el) => el.getBoundingClientRect().top);
      expect(Math.abs(now - wheeled)).toBeLessThanOrEqual(2);
    } else if (gesture === "wheel") {
      expect(
        Math.abs((await left.evaluate((el) => el.scrollTop)) - scroll),
      ).toBeLessThanOrEqual(1);
    } else if (gesture === "focus") {
      await expect(page.locator("#right-head")).toBeFocused();
    } else if (gesture === "untouched") {
      const now = await page
        .locator("#left-landmark")
        .evaluate((el) => el.getBoundingClientRect().top);
      expect(Math.abs(now - before)).toBeLessThanOrEqual(2);
    }
    if (typing && (gesture === "wheel" || gesture === "untouched")) {
      await expect(page.locator("#reading-draft")).toBeFocused();
      expect(
        await page
          .locator("#reading-draft")
          .evaluate((el) => (el as HTMLInputElement).selectionStart),
      ).toBe(4);
    }
  });
}

test("revision carries apparatus when an arriving element takes focus", async ({
  page,
  serve,
}) => {
  const source = READING_REGIONS_PAGE.replace(
    '<button id="left-head">',
    '<label>Draft <input id="reading-draft"></label>' +
      '<label>Flag <input id="reading-flag" type="checkbox"></label>' +
      '<details id="reading-detail"><summary>Context</summary>Kept open</details>' +
      '<div id="reading-inner" style="height: 60px; overflow: auto">' +
      '<div style="height: 600px">Scrollable evidence</div></div>' +
      '<button id="left-head">',
  );
  const served = await serve(source);
  await openPage(page, served.baseUrl);
  await page.locator("#reading-flag").check();
  await page.locator("#reading-detail summary").click();
  await page.locator("#reading-draft").fill("kept draft");
  await page.locator("#reading-inner").evaluate((el) => {
    el.scrollTop = 220;
  });
  await page.evaluate(() => {
    customElements.define(
      "page-focus-transfer",
      class extends HTMLElement {
        connectedCallback() {
          document.getElementById("right-head")?.focus();
        }
      },
    );
  });
  const revised = source
    .replace('<p id="left-start">', '<p>Added context.</p><p id="left-start">')
    .replace("</main>", "<page-focus-transfer></page-focus-transfer></main>");
  await served.publish(2, revised, "Update reading with a focus handoff");
  await waitForRevision(page, 2);

  await expect(page.locator("#right-head")).toBeFocused();
  await expect(page.locator("#reading-draft")).toHaveValue("kept draft");
  await expect(page.locator("#reading-flag")).toBeChecked();
  await expect(page.locator("#reading-detail")).toHaveAttribute("open", "");
  expect(await page.locator("#reading-inner").evaluate((el) => el.scrollTop)).toBe(220);
});

for (const named of [false, true] as const) {
  test(`a new revision restores each pane's semantic landmark (${named ? "named-bodies" : "unnamed-bodies"})`, async ({
    page,
    serve,
  }) => {
    let source = READING_REGIONS_PAGE;
    if (named) {
      for (const side of ["left", "right"] as const) {
        source = source.replace(
          `<div>\n        <p id="${side}-start">`,
          `<div id="${side}-body">\n        <p id="${side}-start">`,
        );
      }
      expect(source.split('-body">').length - 1).toBe(2);
    }
    const served = await serve(source);
    await openPage(page, served.baseUrl);
    await paneScrollBehavior(page.locator("#left-reading"), "bounded");
    const left = page.locator("#left-reading > :not(header, footer)");
    const right = page.locator("#right-reading > :not(header, footer)");
    await left.evaluate((el) => {
      el.scrollTop = 300;
    });
    await right.evaluate((el) => {
      el.scrollTop = 360;
    });
    const measureLandmarks = () =>
      page.evaluate(() =>
        ["left-landmark", "right-landmark"].map((id) => {
          const landmark = document.getElementById(id)!;
          return (
            landmark.getBoundingClientRect().top -
            landmark.closest("lf-pane > :not(header, footer)")!.getBoundingClientRect()
              .top
          );
        }),
      );
    const before = await measureLandmarks();

    const revised = source
      .replace(
        '<p id="left-start">',
        '<p>New left material above the saved reading.</p><p id="left-start">',
      )
      .replace(
        '<p id="right-start">',
        '<p>New right material above the saved reading.</p><p id="right-start">',
      );
    await served.publish(2, revised, "add context above both readings");
    await waitForRevision(page, 2);
    const after = await measureLandmarks();
    expect(Math.abs(before[0]! - after[0]!)).toBeLessThan(2);
    expect(Math.abs(before[1]! - after[1]!)).toBeLessThan(2);
    expect(await left.evaluate((el) => el.scrollTop)).toBeGreaterThan(0);
    expect(await right.evaluate((el) => el.scrollTop)).toBeGreaterThan(0);
  });
}

test(
  "a revision that replaces a pane's body returns the reader to their place in it",
  { tag: "@firefox" },
  async ({ page, serve }) => {
    const served = await serve(READING_REGIONS_PAGE);
    await openPage(page, served.baseUrl);
    await paneScrollBehavior(page.locator("#left-reading"), "bounded");
    const body = page.locator("#left-reading > :not(header, footer)");
    await body.evaluate((el) => {
      el.scrollTop = 300;
    });
    await scrollSettled(page, "#left-reading > :not(header, footer)");
    const measureLandmark = () =>
      page.evaluate(() => {
        const landmark = document.getElementById("left-landmark")!;
        return (
          landmark.getBoundingClientRect().top -
          landmark.closest("lf-pane > :not(header, footer)")!.getBoundingClientRect()
            .top
        );
      });
    const before = await measureLandmark();
    const replaced = await body.elementHandle();
    const pane = page.locator("#left-reading");
    const held = await pane.elementHandle();

    try {
      const revised = READING_REGIONS_PAGE.replace(
        'label="Left reading"',
        'label="Left reading, renamed"',
      )
        .replace(
          '<div>\n        <p id="left-start">',
          '<section>\n        <p id="left-start">',
        )
        .replace(
          '<p id="left-end">Left end</p>\n      </div>',
          '<p id="left-end">Left end</p>\n      </section>',
        );
      expect(revised.split("<section>").length - 1).toBe(1);
      expect(revised.split("</section>").length - 1).toBe(1);
      await served.publish(2, revised, "rename the left pane and rewrite its body");
      await waitForRevision(page, 2);
      expect(await replaced!.evaluate((el) => el.isConnected)).toBe(false);
      expect(await held!.evaluate((el) => el.isConnected)).toBe(true);
      await expect(pane).toHaveAttribute("aria-label", "Left reading, renamed");
      expect(Math.abs((await measureLandmark()) - before)).toBeLessThanOrEqual(2);
      expect(await body.evaluate((el) => el.scrollTop)).toBeGreaterThan(0);
    } finally {
      await replaced?.dispose();
      await held?.dispose();
    }
  },
);

test("review queue links are its only navigator and keep both readings", async ({
  page,
  serve,
}) => {
  const served = await serveVersionedFixture(serve, "review-queue");
  await openPage(page, served.versionUrl(2));
  await resized(page, 1100, 640);
  await paneScrollBehavior(page.locator("#review-detail"), "bounded");
  const queue = page.locator("#review-queue > :not(header, footer)");
  const detail = page.locator("#review-detail > :not(header, footer)");
  const links = queue.locator('nav[aria-label="Review items"] a');
  expect(await links.count()).toBe(8);
  expect(await page.getByRole("tab").count()).toBe(0);
  expect(
    await links.evaluateAll(
      (els) => new Set(els.map((el) => (el as HTMLAnchorElement).hash)).size,
    ),
  ).toBe(await page.locator("#review-items > section").count());

  const billing = links.filter({ hasText: "Billing reconciliation" });
  await billing.scrollIntoViewIfNeeded();
  await billing.focus();
  const queueBefore = await queue.evaluate((el) => el.scrollTop);
  const detailBefore = await detail.evaluate((el) => el.scrollTop);
  const eventsBefore = await served.readEvents();

  await page.keyboard.press("Enter");
  await page.waitForURL(/#review-billing$/);
  await expect(page.locator("#review-billing")).toBeInViewport();
  expect(await detail.evaluate((el) => el.scrollTop)).toBeGreaterThan(detailBefore);
  expect(await queue.evaluate((el) => el.scrollTop)).toBe(queueBefore);
  expect(await served.readEvents()).toEqual(eventsBefore);
});

for (const named of [true, false] as const) {
  test(`thread travel into a bounded log scrolls the log and the page no more (${named ? "named" : "anonymous"})`, async ({
    page,
    serve,
  }) => {
    const thread = "log-comment";
    const served = await serve(boundedLogPage(named), {
      events: [
        anchoredComment(
          "deploy",
          "the deploy copied shard 3 to the new key format",
          thread,
        ),
      ],
    });
    await openPage(page, served.url);
    await resized(page, 1400, 900);
    const log = page.locator(".log");
    const isPlaced = () =>
      page.evaluate(() => {
        const logEl = document.querySelector(".log")!;
        const passageEl = logEl.querySelectorAll("p")[3]!;
        const bar = document.querySelector(".lf-fp-row");
        const box = logEl.getBoundingClientRect();
        const text = passageEl.firstChild as Text;
        const words = document.createRange();
        words.setStart(text, text.data.indexOf("the deploy"));
        words.setEnd(text, text.data.length);
        const at = words.getBoundingClientRect();
        const foot = bar ? bar.getBoundingClientRect().top : innerHeight;
        return (
          at.top >= box.top &&
          at.bottom <= box.bottom &&
          at.top >= 0 &&
          at.bottom <= foot
        );
      });

    const before = await centreLog(page, log);
    expect(await isPlaced()).toBe(false);
    await goToPassage(page, thread);
    await scrollSettled(page, ".log");
    await scrollSettled(page);
    expect(await isPlaced()).toBe(true);
    const after = await page.evaluate(() => document.scrollingElement!.scrollTop);
    expect(Math.abs(after - before)).toBeLessThanOrEqual(1);

    await log.evaluate((el) => {
      el.scrollTop = el.scrollHeight;
    });
    await page.evaluate(() => document.scrollingElement!.scrollTo(0, 0));
    await scrollSettled(page);
    expect(await isPlaced()).toBe(false);
    await goToPassage(page, thread);
    await scrollSettled(page, ".log");
    await scrollSettled(page);
    expect(await isPlaced()).toBe(true);
  });
}

test("a thread walk lands immediately on a line the browser can skip", async ({
  page,
  serve,
}) => {
  const served = await serve(boundedLogPage(true), {
    events: [
      anchoredComment("deploy", "the deploy copied shard 3 to the new key format"),
    ],
  });
  await openPage(page, served.url);
  await page.evaluate(() => {
    const log = document.querySelector("#log")!;
    const child = log.children[3] as HTMLElement;
    child.style.contentVisibility = "auto";
    child.style.containIntrinsicSize = "auto 90px";
    window.addEventListener(
      "keydown",
      () =>
        requestAnimationFrame(() => {
          const line = log.children[3]!.getBoundingClientRect();
          const box = log.getBoundingClientRect();
          (window as PaneWindow).lineShown =
            line.top >= box.top && line.bottom <= box.bottom;
        }),
      { capture: true, once: true },
    );
  });
  await page.keyboard.press("t");
  await page.waitForFunction(() => (window as PaneWindow).lineShown !== undefined);
  expect(await page.evaluate(() => (window as PaneWindow).lineShown)).toBe(true);
  await scrollSettled(page);
  await expect(page.locator("#log p").nth(3)).toBeInViewport();
});

test("reading keys page the bounded log the user stands in", async ({
  page,
  serve,
}) => {
  const entries = Array.from(
    { length: 60 },
    (_, n) =>
      `<p>Entry ${n}: <a href="#t">shard ${n}</a> copied to the new key format.</p>`,
  ).join("");
  const served = await serve(
    leafPage(
      "bounded keys",
      `<h1 id="t">Deploy</h1>${BOUNDED_LOG_FILLER}<div id="log" ` +
        `data-bound="start">${entries}</div>${BOUNDED_LOG_FILLER}`,
    ),
  );
  await openPage(page, served.url);
  await resized(page, 1280, 900);
  const log = page.locator("#log");
  const before = await centreLog(page, log);
  await log.locator("a").first().focus();
  await page.keyboard.press("d");
  await scrolledPast(page, "#log", 100);
  await scrollSettled(page, "#log");
  await stepped(page, "u", "#log", "<");
  const after = await page.evaluate(() => document.scrollingElement!.scrollTop);
  expect(Math.abs(after - before)).toBeLessThanOrEqual(1);
});

test("the question walk lands a question in a bounded log at the log top", async ({
  page,
  serve,
}) => {
  const early = Array.from(
    { length: 8 },
    (_, n) => `<p>Early ${n}: a line before the question.</p>`,
  ).join("");
  const entries = Array.from(
    { length: 40 },
    (_, n) => `<p>Entry ${n}: the deploy copied shard ${n} to the new key format.</p>`,
  ).join("");
  const served = await serve(
    leafPage(
      "bounded ask",
      `<h1 id="t">Deploy</h1>${BOUNDED_LOG_FILLER}<div id="log" ` +
        `data-bound="end">${early}<lf-group id="q" label="Which shard next?"><h3 id="q-h">Which shard next?</h3>` +
        '<lf-options id="o"><lf-option id="o1">The first</lf-option>' +
        '<lf-option id="o2">The second</lf-option></lf-options></lf-group>' +
        `${entries}</div>${BOUNDED_LOG_FILLER}`,
    ),
  );
  await openPage(page, served.url);
  await resized(page, 1280, 900);
  const before = await centreLog(page, page.locator("#log"));
  await focusInPage.call("releaseFocus", page);
  await page.keyboard.press("q");
  await expect(page.locator("#q")).toBeFocused();
  await scrollSettled(page, "#log");
  await scrollSettled(page);
  const after = await page.evaluate(() => document.scrollingElement!.scrollTop);
  expect(Math.abs(after - before)).toBeLessThanOrEqual(1);
  const landed = await page.evaluate(() => {
    const q = document.getElementById("q")!;
    return (
      q.getBoundingClientRect().top -
      document.getElementById("log")!.getBoundingClientRect().top -
      Number.parseFloat(getComputedStyle(q).scrollMarginTop)
    );
  });
  expect(Math.abs(landed)).toBeLessThanOrEqual(2);
});

test("current and proposed results share one review and flow in order", async ({
  page,
  serve,
}) => {
  const served = await serveVersionedFixture(serve, "current-proposed-comparison");
  await openPage(page, served.versionUrl(2));
  const current = page.locator("#comparison-current");
  const proposed = page.locator("#comparison-proposed");

  await resized(page, 1200, 900);
  await paneScrollBehavior(current, "bounded");
  await expect(current).toBeVisible();
  await expect(proposed).toBeVisible();
  let curBox = (await current.boundingBox())!;
  let propBox = (await proposed.boundingBox())!;
  expect(curBox.x + curBox.width).toBeLessThanOrEqual(propBox.x + 1);
  expect(await page.locator("lf-options").count()).toBe(1);

  await resized(page, 420, 900);
  await paneScrollBehavior(current, "flow");
  curBox = (await current.boundingBox())!;
  propBox = (await proposed.boundingBox())!;
  const decision = (await page.locator("#comparison-policy-decision").boundingBox())!;
  expect(curBox.y + curBox.height).toBeLessThanOrEqual(propBox.y + 1);
  expect(propBox.y + propBox.height).toBeLessThanOrEqual(decision.y + 1);
});

test("a nested pane footer travels in the outer region that contains it", async ({
  page,
  serve,
}) => {
  const source = READING_REGIONS_PAGE.replace(
    '<p id="left-end">Left end</p>',
    `<section>
  <lf-pane id="nested-pane" label="Nested reading">
    <div><p>Nested body context stays in ordinary flow.</p></div>
    <footer><p id="nested-footer">Nested footer destination with enough words to anchor.</p></footer>
  </lf-pane>
</section>
<p id="left-end">Left end</p>`,
  );
  const served = await serve(source, {
    events: [anchoredComment("nested-footer", "footer destination")],
  });
  await openPage(page, served.url);
  const outer = page.locator("#left-reading > :not(header, footer)");
  const inner = page.locator("#nested-pane > :not(header, footer)");
  const sibling = page.locator("#right-reading > :not(header, footer)");
  await paneScrollBehavior(page.locator("#nested-pane"), "flow");
  expect(
    await outer.evaluate((el) => el.scrollHeight - el.clientHeight),
  ).toBeGreaterThan(300);
  expect(await inner.evaluate((el) => el.scrollTop)).toBe(0);

  await page.keyboard.press("t");
  await expect(page.locator("#nested-footer")).toBeInViewport();
  expect(await outer.evaluate((el) => el.scrollTop)).toBeGreaterThan(0);
  expect(await inner.evaluate((el) => el.scrollTop)).toBe(0);
  expect(await sibling.evaluate((el) => el.scrollTop)).toBe(0);
});

test("a choice inside a proposal survives its undo", async ({
  browser,
  page,
  serve,
}) => {
  const served = await serve(NESTED_PROPOSAL_PAGE);
  await openPage(page, served.url);
  const old = page.locator("#nested-change lf-old");
  await expect(old).toBeVisible();
  await page.locator("#route-river").click();
  await roundTrip(page);
  await suggestionControl(page, "nested-change", "accept").click();
  await roundTrip(page);
  await expect(page.locator("#nested-change")).toHaveAttribute(
    "data-lf-state",
    "accept",
  );
  await expect(old).toBeHidden();

  await suggestionControl(page, "nested-change", "undo").click();
  await roundTrip(page);

  await expect(page.locator("#nested-change")).not.toHaveAttribute(
    "data-lf-state",
    "accept",
  );
  await expect(page.locator("#nested-change lf-old")).toBeVisible();
  await expect(page.locator("#route lf-option[selected]")).toHaveAttribute(
    "id",
    "route-river",
  );

  const reopened = await browser.newPage();
  await openPage(reopened, served.url);
  await expect(reopened.locator("#nested-change lf-old")).toBeVisible();
  await expect(reopened.locator("#route lf-option[selected]")).toHaveAttribute(
    "id",
    "route-river",
  );
});

test("a pane frame comment preview is not confined to its body", async ({
  page,
  serve,
}) => {
  const served = await serve(READING_REGIONS_PAGE, {
    events: [anchoredComment("left-head", "Left header")],
  });
  await openPage(page, served.url);
  await resized(page, 1200, 900);
  await page.locator('[data-lf-margin-for="left-head"] .lf-margin-marker').click();
  const preview = page.locator(".lf-margin-preview");
  await expect(preview).toBeVisible();
  await expect(preview).toHaveAttribute("data-lf-thread-placement", /.+/);
  const geometry = await preview.evaluate((card) => {
    const box = card.getBoundingClientRect();
    const pane = document
      .querySelector("#left-reading > :not(header, footer)")!
      .getBoundingClientRect();
    return {
      box: box.toJSON() as DOMRect,
      pane: pane.toJSON() as DOMRect,
      viewport: { width: innerWidth, height: innerHeight },
    };
  });
  expect(geometry.box.left).toBeGreaterThanOrEqual(0);
  expect(geometry.box.right).toBeLessThanOrEqual(geometry.viewport.width);
  expect(
    geometry.box.left < geometry.pane.left ||
      geometry.box.right > geometry.pane.right ||
      geometry.box.top < geometry.pane.top ||
      geometry.box.bottom > geometry.pane.bottom,
  ).toBe(true);
});

test("a let-go keeps the user in the pane they read", async ({ page, serve }) => {
  await openPage(page, (await serve(READING_REGIONS_PAGE)).url);
  await resized(page, 1440, 900);
  await paneScrollBehavior(page.locator("#left-reading"), "bounded");

  await test.step("Threads opened over a pane hands it back the reading keys", async () => {
    await page.locator("#right-head").focus();
    await page.keyboard.press("g");
    await page.keyboard.press("Shift+t");
    await expect(page.locator(panelView("threads"))).toBeFocused();
    await page.keyboard.press("Escape");
    await panelSettled(page, false);
    await stepped(page, "d", "#right-reading > :not(header, footer)");
  });

  await test.step("a pane showing no words where it stands keeps them too", async () => {
    const left = "#left-reading > :not(header, footer)";
    await page.locator(left).evaluate((body) => {
      body.scrollTop = 400;
    });
    await page.locator("#left-head").focus();
    await page.keyboard.press("Escape");
    await stepped(page, "u", left, "<");
  });
});

test("a landing reads the pane in view once the last one flowed out of the window", async ({
  page,
  serve,
}) => {
  const flowing = READING_REGIONS_PAGE.replace(
    '<lf-pane id="left-reading"',
    '<section><lf-pane id="left-reading"',
  ).replace("    </lf-pane>\n  </div>", "    </lf-pane></section>\n  </div>");
  expect(flowing.split("</section>")).toHaveLength(2);
  await openPage(page, (await serve(flowing)).url);
  await resized(page, 1440, 900);
  const split = page.locator("#reading-split");
  await page.locator("#left-start").click();
  const remaining = () =>
    split.evaluate((box) => box.scrollHeight - box.clientHeight - box.scrollTop);
  while ((await remaining()) >= 1) await stepped(page, "d", "#reading-split");
  const bottom = await split.evaluate((box) => box.scrollTop);
  await page.keyboard.press("g");
  await page.keyboard.press("p");
  await page.keyboard.press("Tab");
  await expect(page.locator("#right-subject")).toBeFocused();
  expect(await split.evaluate((box) => box.scrollTop)).toBe(bottom);
});
