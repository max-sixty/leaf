/** Workspace and pane layout and bounded reading regions: which box scrolls, how a pane
 *  passes its height on, and where a bounded log keeps its reader. */
import fs from "node:fs";
import path from "node:path";
import { chromium, type Locator, type Page } from "playwright/test";
import type * as ReadingRegions from "../../../in_page/reading_regions.ts";
import type * as ShownGeometry from "../../../in_page/shown_geometry.ts";
import type * as WidgetsWorkspaces from "../../../in_page/widgets_workspaces_and_bounds.ts";
import { expect, test } from "../../harness/fixtures.ts";
import { inPage } from "../../harness/in-page.ts";
import {
  HELD_WIDGET,
  HELD_WIDGET_MODULE,
  mediaPath,
  regionsSideBySide,
  solidSvg,
} from "../../harness/pages.ts";
import { markEdges, parseRgb, tokenColour } from "../../harness/rings.ts";
import { leafPage, runLeaf, type ServeFixture } from "../../harness/serve.ts";
import { REPO_ROOT } from "../../harness/session.ts";
import {
  evaluateProbe,
  heldFrames,
  holdRoutes,
  openPage,
  paneScrollBehavior,
  rendered,
  resized,
  scrollSettled,
  sending,
  told,
  waitForRevision,
  waitUntilReady,
} from "../../harness/waits.ts";
import { withLaunchedWatchedBrowser } from "../../harness/watches.ts";
import { expectNear } from "../margin/helpers.ts";
import { expectQuestionsAnswered, saveSource } from "../projection/helpers.ts";
import {
  boxOf,
  cardPlaygroundPage,
  displayed,
  nextControl,
  pageWidgets,
  rep,
  widgetFixture,
} from "./helpers.ts";

// Disable trace DOM snapshots so Playwright's own snapshot walk does not read
// `scrollTop` on hidden-tab logs during `logs in a hidden tab open on their newest entries`.
test.use({
  watchShifts: false,
  trace: { mode: "retain-on-failure", snapshots: false },
});

const readingRegions = inPage<typeof ReadingRegions>(
  "tests/in_page/reading_regions.js",
);
const shownGeometry = inPage<typeof ShownGeometry>("tests/in_page/shown_geometry.js");
const workspacesInPage = inPage<typeof WidgetsWorkspaces>(
  "tests/in_page/widgets_workspaces_and_bounds.js",
);

interface WorkspaceWindow extends Window {
  followUntilInput?: (log: Element) => Promise<void>;
  firstUpdate?: Promise<{ before: number; after: number }>;
  lfAsked?: string[];
  lfFirstFrame?: number;
}

const scrollToEnd = (locator: Locator) =>
  locator.evaluate((el) => {
    el.scrollTop = el.scrollHeight;
  });

const isAtEnd = (el: Element) =>
  el.scrollHeight > el.clientHeight &&
  el.scrollHeight - el.scrollTop - el.clientHeight <= 2;

const waitForAtEnd = (page: Page, selector: string) =>
  expect.poll(() => page.locator(selector).evaluate(isAtEnd)).toBe(true);

// Observe the target's ResizeObserver delivery after mutating CSS on `resizeSelector`
// (or the container itself when null), reading the continuation cue in that same paint.
function resizeAndReadCue(
  container: Locator,
  resizeSelector: string | null,
  prop: "height" | "maxHeight",
  value: string,
) {
  return container.evaluate(
    (el, [sel, p, v]) =>
      new Promise<{ more: boolean; remaining: number }>((resolve) => {
        const target = sel ? el.querySelector<HTMLElement>(sel)! : (el as HTMLElement);
        let applied = false;
        const sizes = new ResizeObserver(() => {
          if (!applied) {
            requestAnimationFrame(() => {
              applied = true;
              target.style[p] = v;
            });
            return;
          }
          queueMicrotask(() => {
            sizes.disconnect();
            resolve({
              more: el.hasAttribute("data-lf-more-below"),
              remaining: el.scrollHeight - el.clientHeight - el.scrollTop,
            });
          });
        });
        sizes.observe(target);
      }),
    [resizeSelector, prop, value] as const,
  );
}

async function fillsTheWindow(block: Locator, fills: boolean): Promise<void> {
  await expect
    .poll(() =>
      block.evaluate((node) => {
        const bottom = node.getBoundingClientRect().bottom;
        const scroller = document.scrollingElement!;
        return (
          bottom <= innerHeight + 1 &&
          scroller.scrollHeight <= scroller.clientHeight + 1
        );
      }),
    )
    .toBe(fills);
}

const REVIEW_REGIONS =
  '<header><h1>Review queue</h1><p id="review-status"><span class="lf-tag warn">3 waiting</span></p></header>' +
  '<div id="review-regions">' +
  '<lf-pane id="queue" label="Items"><div><p>Queue start</p><div style="height: 1100px"></div><p>Queue end</p></div></lf-pane>' +
  '<lf-pane id="detail" label="Selected item"><div><p>Detail start</p><div style="height: 1100px"></div><p>Detail end</p></div></lf-pane>' +
  "</div><footer>2 items</footer>";

const WORKSPACE_PAGE = leafPage("workspace reading regions", REVIEW_REGIONS, {
  head: regionsSideBySide("review-regions"),
  layout: "workspace",
});

const PANE_BAND_PAGE = leafPage(
  "A pane that opens on its words",
  '<div id="band-regions">' +
    '<lf-pane id="band-queue" label="Queue"><ul><li>First ticket</li></ul></lf-pane>' +
    '<lf-pane id="band-detail" label="Detail"><div id="band-body">' +
    '<section id="band-ticket"><hgroup><p id="band-eyebrow">ESC-1 · sev 1</p>' +
    "<h2>The ticket's title</h2></hgroup><p>What happened.</p></section>" +
    "<section><h2>Another ticket</h2><p>Its account.</p></section>" +
    "</div></lf-pane></div>",
  { head: regionsSideBySide("band-regions", "1fr 2fr"), layout: "workspace" },
);

const LONG_PANE =
  '<lf-pane id="workspace-pane" label="Long reading"><div>' +
  '<p>Start</p><div style="height: 900px"></div><p id="pane-end">End</p></div></lf-pane>';

const SECTIONED_PANE_PAGE = leafPage(
  "a pane in a section",
  `<div id="cells"><section><h2>Section heading</h2>${LONG_PANE}</section>` +
    "<section><h2>Beside it</h2><p>A short cell.</p></section></div>",
  { head: regionsSideBySide("cells"), layout: "workspace" },
);

const THREE_PART_QUESTION_PAGE = leafPage(
  "a three-part question as the workspace",
  '<lf-group id="workspace-ask" label="Which release should go out?">' +
    '<h2 id="workspace-ask-h">Which release should go out?</h2>' +
    '<div id="ask-context" style="height: 900px">The context the user weighs.</div>' +
    '<lf-options id="workspace-options">' +
    '<lf-option id="workspace-ship">Ship it</lf-option>' +
    '<lf-option id="workspace-hold">Hold it</lf-option></lf-options></lf-group>',
  { layout: "workspace" },
);

const PLAYGROUND_WORKSPACE_PAGE = cardPlaygroundPage("rail", {
  layout: "workspace",
  before: '<p id="premise">The card leads the release page.</p>',
  after: '<p id="note">The release ships on Friday.</p>',
});

const ZONE_PACKAGE = {
  "lf-zone": {
    description: "A project package's differently named pane.",
    attributes: {
      properties: { label: { type: "string" } },
      required: ["id", "label"],
    },
    content: "markup",
    "reading-role": "pane",
  },
};

const NESTED_PANES_PAGE = leafPage(
  "a pane in a pane's body",
  '<div id="cells">' +
    '<lf-zone id="outer-zone" label="Zones"><div><lf-zone id="inner-zone" label="Inner zone"><div><p>A zone\'s reading.</p><div style="height: 900px"></div></div></lf-zone></div></lf-zone>' +
    '<lf-pane id="outer-pane" label="Panes"><div><lf-pane id="inner-pane" label="Inner pane"><div><p>A pane\'s reading.</p><div style="height: 900px"></div></div></lf-pane></div></lf-pane>' +
    "</div>",
  { head: regionsSideBySide("cells"), layout: "workspace" },
);

const FEED_PAGE = leafPage(
  "A feed that follows its newest entry",
  '<h1>Feed</h1>\n<div id="feed" data-bound="end"></div>',
);

const STREAMED_LOG =
  '<h1 id="t">Deploy</h1><div id="log" data-bound="end" tabindex="0">' +
  rep(30, (n) => `<p>Entry ${n}: <a href="#t">shard ${n}</a> copied.</p>`) +
  `<p style="white-space: nowrap">Copied: ${"shard-0 ".repeat(60)}</p></div>`;

// Follows the log until reader input: starts at top, sets 20px on capture scroll so Leaf
// hears it there before jumping to end (which fires scrollend next frame). On key/wheel,
// stops following and at that scrollend appends a line, recording scrollTop before/after.
const FOLLOWED_LOG_PAGE = leafPage("A log its page follows", STREAMED_LOG, {
  head: `<script>
window.followUntilInput = (log) => new Promise((ready) => {
  const follow = new AbortController();
  const options = { signal: follow.signal };
  window.addEventListener("scroll", (e) => { if (e.target === log) log.scrollTop = 20; }, { ...options, capture: true });
  log.addEventListener("scroll", () => { log.scrollTop = log.scrollHeight; ready(); }, options);
  const reader = () => {
    follow.abort();
    window.firstUpdate = new Promise((observed) => {
      log.addEventListener("scrollend", () => {
        const before = log.scrollTop;
        log.append(Object.assign(document.createElement("p"), { textContent: "New entry" }));
        queueMicrotask(() => observed({ before, after: log.scrollTop }));
      }, { once: true });
    });
  };
  for (const type of ["keydown", "wheel"])
    window.addEventListener(type, reader, { ...options, passive: true, capture: true });
  requestAnimationFrame(() => { log.scrollTop = 0; });
});
</script>`,
});

function revisedLog(first: number, last: number): string {
  const filler = rep(
    20,
    (n) => `<p>Filler paragraph ${n}, long enough to occupy a line of reading.</p>`,
  );
  const entries = rep(
    last - first,
    (i) =>
      `<p>Entry ${first + i}: the deploy copied shard ${first + i} to the new key format.</p>`,
  );
  return leafPage(
    "a revised log",
    `<h1 id="t">Deploy</h1>${filler}<div id="log" data-bound="end">${entries}</div>${filler}`,
  );
}

async function serveLiveProgress(serve: ServeFixture, env: NodeJS.ProcessEnv) {
  const read = (file: string) =>
    fs.readFileSync(path.join(REPO_ROOT, "examples", file), "utf8");
  const packages = JSON.parse(read("live-progress.layer.json")) as string[];
  const data = JSON.parse(read("live-progress.data.json")) as { "release-log": string };
  const served = await serve(read("live-progress.html"), {
    packages,
    reading: packages.includes("reading"),
  });
  const manifest = await runLeaf(["package", "run", "diff", "patch_manifest.ts"], env, {
    input: read("live-progress.patch"),
  });
  await served.setData("release-patch", JSON.parse(manifest));
  await served.setData("release-log", data["release-log"]);
  return served;
}

for (const { id, source } of [
  { id: "workspace", source: WORKSPACE_PAGE },
  {
    id: "mixed-views",
    source: leafPage(
      "views of two layouts",
      `<lf-tabs id="views"><lf-tab id="try" label="Try"><div class="layout-workspace">${REVIEW_REGIONS}</div></lf-tab>` +
        '<lf-tab id="why" label="Why"><article class="layout-column"><p>Why.</p></article></lf-tab></lf-tabs>',
      { head: regionsSideBySide("review-regions"), layout: null },
    ),
  },
  {
    id: "no-layout",
    source: leafPage(
      "an author's own app",
      '<section><div style="height: 1100px"></div></section>',
      {
        head: "<style>body { margin: 0; } main { height: 100vh; min-height: 500px; display: grid; grid-template-rows: minmax(0, 1fr); } section { overflow: auto; }</style>",
        layout: null,
      },
    ),
  },
] as const) {
  test(`root scrollbar appears only when page overflows (${id})`, async ({
    browserName,
    cpuThrottle,
    serve,
  }) => {
    test.skip(
      browserName !== "chromium",
      "uses Chromium's classic 15px ::-webkit-scrollbar gutter",
    );
    const served = await serve(source);
    await withLaunchedWatchedBrowser(
      () => chromium.launch({ ignoreDefaultArgs: ["--hide-scrollbars"] }),
      { watchShifts: false, cpuThrottle },
      async (watched) => {
        const page = await watched.newPage();
        await page.addInitScript(`(() => {
          const sheet = new CSSStyleSheet();
          sheet.replaceSync('html::-webkit-scrollbar { width: 15px; }');
          document.adoptedStyleSheets = [...document.adoptedStyleSheets, sheet];
        })()`);
        await openPage(page, served.url);

        await resized(page, 1200, 900);
        expect(
          await page.evaluate(() => {
            const root = document.documentElement;
            return (
              root.scrollHeight === root.clientHeight &&
              root.clientWidth === window.innerWidth
            );
          }),
        ).toBe(true);

        await resized(page, 1200, 420);
        expect(
          await page.evaluate(() => {
            const root = document.documentElement;
            root.scrollTop = root.scrollHeight;
            return (
              root.scrollHeight > root.clientHeight &&
              root.clientWidth < window.innerWidth &&
              root.scrollTop > 0
            );
          }),
        ).toBe(true);
      },
    );
  });
}

for (const { id, captured } of [
  { id: "block", captured: false },
  { id: "text-document", captured: true },
] as const) {
  test(`a bounded document reader chains wheel at its edge (${id})`, async ({
    page,
    serve,
  }) => {
    const content = captured
      ? '<lf-text-document id="reader" source="capture" label="Run log" data-bound="start"></lf-text-document>'
      : `<div id="reader" data-bound="start">${"<p>Run log line</p>".repeat(100)}</div>`;
    const served = await serve(
      leafPage(
        "Bounded reader in a document",
        `<h1>Run log</h1>${content}<div style="height:1500px"></div>`,
      ),
    );
    if (captured) await served.setData("capture", "Run log line\n".repeat(100));
    await openPage(page, served.url);
    if (captured) {
      const capture = page.locator("#reader");
      const caption = capture.locator("figcaption");
      await expect(caption).toBeVisible();
      expect(await capture.evaluate((el) => el.scrollHeight === el.clientHeight)).toBe(
        true,
      );
      expect(
        await caption.evaluate(
          (el) =>
            Math.abs(
              el.getBoundingClientRect().width -
                el.parentElement!.getBoundingClientRect().width,
            ) <= 2,
        ),
      ).toBe(true);
    }
    const reader = page.locator(captured ? "#reader pre" : "#reader");
    expect(await reader.evaluate((el) => el.scrollHeight > el.clientHeight)).toBe(true);
    await reader.evaluate((el) => {
      el.scrollTop = el.scrollHeight;
    });
    await reader.hover();
    const before = await page.evaluate(() => document.scrollingElement!.scrollTop);
    await page.mouse.wheel(0, 400);
    await page.waitForFunction(
      (prev) => document.scrollingElement!.scrollTop > prev,
      before,
    );
  });
}

test("a root workspace bounds independent regions and flows when it cannot fit", async ({
  page,
  serve,
}) => {
  const served = await serve(WORKSPACE_PAGE);
  await openPage(page, served.url);
  await resized(page, 1920, 720);
  const workspace = page.locator("main");
  const queuePane = page.locator("#queue");
  const queue = page.locator("#queue > :not(header, footer)");
  const detail = page.locator("#detail > :not(header, footer)");

  await paneScrollBehavior(queuePane, "bounded");
  await fillsTheWindow(workspace, true);
  const pad = await workspace.evaluate((el) => {
    const s = getComputedStyle(el);
    return {
      top: Number.parseFloat(s.paddingTop),
      bottom: Number.parseFloat(s.paddingBottom),
    };
  });
  expect(pad.top).toBeGreaterThan(0);
  expect(pad.top).toBe(pad.bottom);
  expect(pad.bottom).toBeLessThanOrEqual(16);

  expect(
    await workspace.evaluate((el) => {
      const box = el.getBoundingClientRect();
      return [box.left, box.width];
    }),
  ).toEqual([0, 1920]);
  const header = await page.evaluate(() => {
    const t = document.querySelector("main > header h1")!.getBoundingClientRect();
    const s = document.getElementById("review-status")!.getBoundingClientRect();
    return { oneRow: s.top < t.bottom && s.left >= t.right };
  });
  expect(header.oneRow).toBe(true);
  expect(await page.evaluate(() => document.scrollingElement!.scrollTop)).toBe(0);

  const readings = await page.evaluate(() => {
    const body = (id: string) =>
      document.querySelector(`#${id} > :not(header, footer)`)!;
    const q = body("queue");
    const d = body("detail");
    return {
      queue: [q.clientHeight, q.scrollHeight] as const,
      detail: [d.clientHeight, d.scrollHeight] as const,
    };
  });
  expect(readings.queue[1]).toBeGreaterThan(readings.queue[0]);
  expect(readings.detail[1]).toBeGreaterThan(readings.detail[0]);
  await expect(queue).toHaveAttribute("data-lf-more-below", "");
  await expect(detail).toHaveAttribute("data-lf-more-below", "");

  await queue.evaluate((el) => {
    el.scrollTop = 300;
  });
  await page.waitForFunction(
    () => document.querySelector("#queue > :not(header, footer)")!.scrollTop > 0,
  );
  expect(await detail.evaluate((el) => el.scrollTop)).toBe(0);

  await queuePane.evaluate((owner) =>
    window.lfUnwatched(() => {
      const parent = owner.parentNode!;
      const next = owner.nextSibling;
      owner.remove();
      parent.insertBefore(owner, next);
    }),
  );
  await paneScrollBehavior(queuePane, "bounded");
  await expect(queue).toHaveAttribute("data-lf-more-below", "");
  await scrollToEnd(queue);
  await expect(queue).not.toHaveAttribute("data-lf-more-below", /.*/);

  const grew = await resizeAndReadCue(queue, ":scope > div", "height", "1300px");
  expect(grew.remaining).toBeGreaterThan(100);
  expect(grew.more).toBe(true);
  await expect(queue).toHaveAttribute("data-lf-more-below", "");

  await resized(page, 1280, 420);
  await paneScrollBehavior(queuePane, "flow");
  await fillsTheWindow(workspace, false);
  const flow = await page.evaluate(() => ({
    queue: document
      .querySelector("#queue")!
      .getBoundingClientRect()
      .toJSON() as DOMRect,
    detail: document
      .querySelector("#detail")!
      .getBoundingClientRect()
      .toJSON() as DOMRect,
  }));
  expect(flow.detail.left).toBeGreaterThanOrEqual(flow.queue.right - 1);
  expect(flow.queue.height).toBeGreaterThan(1100);
  await expect(queue).not.toHaveAttribute("data-lf-more-below", /.*/);
  await expect(detail).not.toHaveAttribute("data-lf-more-below", /.*/);

  await resized(page, 1280, 720);
  await paneScrollBehavior(queuePane, "bounded");
  await fillsTheWindow(workspace, true);
});

for (const { id, opening, closing } of [
  {
    id: "page-tab",
    opening: '<lf-tabs id="holder" flow="page"><lf-tab id="work" label="Review">',
    closing:
      '</lf-tab><lf-tab id="open" label="Open items"><ul><li>Merge it</li></ul></lf-tab></lf-tabs>',
  },
  {
    id: "question-group",
    opening:
      '<lf-group id="holder" label="Which item ships first?"><h2>Which item ships first?</h2>',
    closing: "</lf-group>",
  },
] as const) {
  test(`a grid of panes told the height holds its panes as the body does (${id})`, async ({
    page,
    serve,
  }) => {
    const served = await serve(
      WORKSPACE_PAGE.replace(
        '<div id="review-regions">',
        `${opening}<div id="review-regions">`,
      ).replace("<footer>", `${closing}<footer>`),
    );
    await openPage(page, served.url);
    await resized(page, 1920, 720);
    await paneScrollBehavior(page.locator("#queue"), "bounded");
    await fillsTheWindow(page.locator("main"), true);
    const readings = await page.evaluate(() => {
      const box = (el: Element) => el.getBoundingClientRect();
      const body = (paneId: string) =>
        document.querySelector(`#${paneId} > :not(header, footer)`)!;
      const holder = document.getElementById("holder")!;
      const grid = document.getElementById("review-regions")!;
      return {
        holder: [holder.clientHeight, holder.scrollHeight] as const,
        queue: [body("queue").clientHeight, body("queue").scrollHeight] as const,
        detail: [body("detail").clientHeight, body("detail").scrollHeight] as const,
        frame: getComputedStyle(grid).borderTopWidth,
        tops: ["queue", "detail"].map((id) => box(document.getElementById(id)!).top),
        gridEnd: box(grid).bottom,
        holderEnd: box(holder).bottom,
      };
    });
    expect(readings.holder[1]).toBeLessThanOrEqual(readings.holder[0] + 1);
    expect(readings.queue[1]).toBeGreaterThan(readings.queue[0]);
    expect(readings.detail[1]).toBeGreaterThan(readings.detail[0]);
    expect(readings.frame).toBe("1px");
    expect(readings.holderEnd - readings.gridEnd).toBeLessThan(24);
    expect(readings.tops[0]).toBe(readings.tops[1]);
  });
}

test("a workspace reaches the window foot and leaves nothing to scroll", async ({
  page,
  serve,
}) => {
  const served = await serve(WORKSPACE_PAGE);
  await openPage(page, served.url);
  await resized(page, 1200, 900);
  await page.evaluate(() =>
    document.body.append(document.createElement("extension-root")),
  );
  const geometry = await page.evaluate(() => ({
    mainBottom: document.querySelector("main")!.getBoundingClientRect().bottom,
    windowBottom: innerHeight,
    paneBottom: document.querySelector("#queue")!.getBoundingClientRect().bottom,
    footerTop: document.querySelector("main > footer")!.getBoundingClientRect().top,
  }));
  expectNear(geometry.mainBottom, geometry.windowBottom, 1);
  expect(geometry.footerTop - geometry.paneBottom).toBeLessThanOrEqual(1);
  expect(
    await page.evaluate(
      () => document.scrollingElement!.scrollHeight <= innerHeight + 1,
    ),
  ).toBe(true);

  const mainAtFoot = () =>
    page
      .locator("main")
      .evaluate((n) => Math.abs(n.getBoundingClientRect().bottom - innerHeight) <= 1);
  const panel = page.locator(".lf-floating-panel");
  await expect(panel).toHaveAttribute("data-lf-rest", "mark");
  await page.locator("body").focus();
  await page.keyboard.press(".");
  await expect(panel).toHaveAttribute("data-lf-rest", "row");
  expect(await mainAtFoot()).toBe(true);
  await page.keyboard.press(".");
  await expect(panel).toHaveAttribute("data-lf-rest", "mark");
  expect(await mainAtFoot()).toBe(true);
});

test("a flowing workspace keeps its header over what a Next lands on", async ({
  page,
  serve,
}) => {
  const item = (key: string) =>
    `<lf-tab id="t-${key}" label="${key}"><lf-group id="${key}-decision" label="Pick the ${key}">` +
    `<h2 id="${key}-decision-h">Pick the ${key}</h2><div style="height: 900px"></div>` +
    `<lf-options id="${key}"><lf-option id="${key}-a">Alpha</lf-option></lf-options></lf-group></lf-tab>`;

  const served = await serve(
    leafPage(
      "A phone queue",
      '<header><h1>Which alerts should still page?</h1><p id="status">' +
        '<lf-tally id="left" for="queue" next></lf-tally>' +
        '<span class="lf-tag warn">7 mostly noise</span></p></header>' +
        `<lf-tabs id="queue" list="side">${item("first")}${item("second")}</lf-tabs>` +
        '<lf-tabs id="views"><lf-tab id="v-one" label="One">' +
        '<div id="v-long" style="height: 1600px"></div></lf-tab>' +
        '<lf-tab id="v-two" label="Two"><p>Two</p></lf-tab></lf-tabs>',
      { layout: "workspace" },
    ),
  );
  await openPage(page, served.url);
  await resized(page, 390, 844);

  const bar = page.locator("#queue > .lf-tabbar");
  const atRest = (await boxOf(bar)).y;
  await page.evaluate(() => scrollTo(0, 40));
  expect(Math.abs((await boxOf(bar)).y - atRest)).toBeLessThan(2);
  await page.evaluate(() => scrollTo(0, 0));

  const button = page.locator("#left").getByRole("button", { name: "Next question" });
  const before = await boxOf(button);
  await button.click();
  await expect(page.locator("#first-decision")).toBeFocused();
  await button.click();
  const second = page.locator("#second-decision");
  await expect(second).toBeFocused();
  await scrollSettled(page);
  expect(
    await page.evaluate(() => document.scrollingElement!.scrollTop),
  ).toBeGreaterThan(0);
  expect(await boxOf(button)).toEqual(before);
  const header = await boxOf(page.locator("main > header"));
  expect((await boxOf(second)).y).toBeGreaterThanOrEqual(header.y + header.height);

  await page
    .locator("#v-long")
    .evaluate((el) => el.scrollIntoView({ block: "center" }));
  await scrollSettled(page);
  const strip = await boxOf(page.locator("#views > .lf-tabstrip"));
  expect(strip.y).toBeGreaterThanOrEqual(header.y + header.height - 1);
  expect(await evaluateProbe<unknown[]>(page, "misplacedBoxes")).toEqual([]);
});

test("a pane opens on its first words through a bare wrapper", async ({
  page,
  serve,
}) => {
  const served = await serve(PANE_BAND_PAGE);
  await openPage(page, served.url);
  await resized(page, 1440, 900);
  await rendered(page);
  const above = await page.evaluate(() => {
    const body = document.getElementById("band-body")!;
    const top =
      body.getBoundingClientRect().top +
      Number.parseFloat(getComputedStyle(body).paddingTop);
    return document.getElementById("band-eyebrow")!.getBoundingClientRect().top - top;
  });
  expect(Math.abs(above)).toBeLessThan(1);
});

test("a table at a pane top is under no sticky header", async ({ page, serve }) => {
  const served = await serve(
    leafPage(
      "Pane table",
      '<header><h1>Pane table</h1></header><lf-pane id="p1" label="Detail">' +
        "<header><h2>Detail</h2></header><div><p>Lead paragraph.</p>" +
        '<table id="t1"><tbody><tr><td id="c1">one</td><td>1</td></tr>' +
        `<tr><td>two</td><td>2</td></tr></tbody></table>${"<p>Filler.</p>".repeat(40)}</div></lf-pane>`,
      { layout: "workspace" },
    ),
  );
  await openPage(page, served.url);
  await resized(page, 1280, 720);
  const body = page.locator("#p1 > div");
  const cell = page.locator("#c1");
  const band = (await shownGeometry.call("shownBandTop", body))!;
  const cellTop = await cell.evaluate((el) => el.getBoundingClientRect().top);
  await body.evaluate(
    (el, by) => {
      el.scrollTop += by;
    },
    cellTop - band - 5,
  );
  await rendered(page);
  const read = await workspacesInPage.call("cellUnderBand", body, "c1");
  expectNear(read.cell, read.band! + 5, 1);
  expectNear(read.shown!, read.cell, 0.5);
});

test("a pane inside a plain section of a workspace flows", async ({ page, serve }) => {
  const served = await serve(SECTIONED_PANE_PAGE);
  await openPage(page, served.url);
  await resized(page, 1280, 720);
  const pane = page.locator("#workspace-pane");
  await paneScrollBehavior(pane, "flow");
  const read = await readingRegions.call("readingOf", pane);
  expect([read.behavior, read.scrollerId]).toEqual(["flow", "cells"]);
  await fillsTheWindow(page.locator("main"), true);
  expect(
    (await readingRegions.call("readingOf", page.locator("#pane-end"))).scrollerId,
  ).toBe("cells");
});

test("a package pane is held where an lf-pane is", async ({ browser, serve }) => {
  const page = await browser.newPage({ viewport: { width: 1280, height: 720 } });
  const served = await serve(
    NESTED_PANES_PAGE.replace(
      "<p>A pane's reading.</p>",
      `<p>A pane's reading.</p>${HELD_WIDGET}`,
    ),
    { files: pageWidgets(ZONE_PACKAGE, {}) },
  );

  const scrollBehaviors = async () => {
    for (const tag of ["zone", "pane"] as const) {
      await paneScrollBehavior(page.locator(`#outer-${tag}`), "bounded");
      await paneScrollBehavior(page.locator(`#inner-${tag}`), "flow");
    }
  };

  await holdRoutes(page, HELD_WIDGET_MODULE, async (held) => {
    await Promise.all([held, page.goto(served.url, { waitUntil: "commit" })]);
    await page.locator("#outer-zone").waitFor({ state: "visible" });
    await displayed(page);
    expect(await page.locator("body").getAttribute("data-lf-presented")).toBeNull();
    await scrollBehaviors();
  });
  await waitUntilReady(page);
  await scrollBehaviors();
});

test("a question filling a workspace gives its height to the children that fill it", async ({
  browser,
  page,
  serve,
}) => {
  const firstServed = await serve(THREE_PART_QUESTION_PAGE);
  await openPage(page, firstServed.url);
  await resized(page, 1280, 720);
  const geometry = await page.evaluate(() => ({
    context: document.querySelector("#ask-context")!.getBoundingClientRect().bottom,
    options: document
      .querySelector("#workspace-options")!
      .getBoundingClientRect()
      .toJSON() as DOMRect,
  }));
  expect(geometry.options.top).toBeGreaterThanOrEqual(geometry.context - 1);
  expect(geometry.options.height).toBeGreaterThan(40);

  const ask = page.locator("#workspace-ask");
  expect(await ask.evaluate((node) => node.scrollHeight > node.clientHeight)).toBe(
    true,
  );
  await scrollToEnd(ask);
  const [optionsEnd, askEnd] = await page.evaluate(() => [
    document.querySelector("#workspace-options")!.getBoundingClientRect().bottom,
    document.querySelector("#workspace-ask")!.getBoundingClientRect().bottom,
  ]);
  expect(optionsEnd).toBeLessThanOrEqual(askEnd! + 1);
  await resized(page, 1280, 1400);
  expect(await ask.evaluate((node) => node.scrollHeight <= node.clientHeight)).toBe(
    true,
  );
  expectNear(
    (await boxOf(page.locator("#workspace-options"))).height,
    geometry.options.height,
    1,
  );

  const secondServed = await serve(PLAYGROUND_WORKSPACE_PAGE);
  const secondPage = await browser.newPage();
  await openPage(secondPage, secondServed.url);
  await resized(secondPage, 1280, 720);
  await expect(secondPage.locator("#card-playground-ask")).toHaveCSS("display", "flex");
  await expect(secondPage.locator("#card-playground > form")).toHaveCSS(
    "overflow-y",
    "auto",
  );
  await fillsTheWindow(secondPage.locator("main"), true);
  const [askBox, premiseBox, playgroundBox, noteBox] = await Promise.all([
    boxOf(secondPage.locator("#card-playground-ask")),
    boxOf(secondPage.locator("#premise")),
    boxOf(secondPage.locator("#card-playground")),
    boxOf(secondPage.locator("#note")),
  ]);
  expectNear(noteBox.height, premiseBox.height, 1);
  const belowPlayground = noteBox.y - (playgroundBox.y + playgroundBox.height);
  expect(belowPlayground).toBeGreaterThanOrEqual(0);
  expect(belowPlayground).toBeLessThan(24);
  const belowNote = askBox.y + askBox.height - (noteBox.y + noteBox.height);
  expect(belowNote).toBeGreaterThanOrEqual(0);
  expect(belowNote).toBeLessThan(24);
});

test("a widget that fills a height fills a question below its heading", async ({
  isolatedSession,
  page,
  serve,
}) => {
  const beforeSvg = solidSvg(600, 300, "#d2dceb");
  const afterSvg = solidSvg(600, 300, "#ebd7cd");
  const beforeSrc = mediaPath(beforeSvg);
  const afterSrc = mediaPath(afterSvg);
  const widgets = {
    shot: `<lf-shot id="shot" alt="the navigation rail" before="${beforeSrc}" after="${afterSrc}"></lf-shot>`,
    document:
      '<lf-text-document id="document" label="Notes"><pre>One line.</pre></lf-text-document>',
    editor: '<lf-file-editor id="editor" source="notes"></lf-file-editor>',
    tree: '<lf-file-tree id="tree" for="editor" label="Files"></lf-file-tree>',
  } as const;
  const tabs = Object.entries(widgets)
    .map(
      ([name, markup]) =>
        `<lf-tab id="tab-${name}" label="${name}"><lf-group id="ask-${name}"` +
        ` label="About the ${name}"><h2>About the ${name}</h2>${markup}</lf-group></lf-tab>`,
    )
    .join("");
  const served = await serve(
    leafPage(
      "filling widgets",
      `<header><h1>Filling widgets</h1></header><lf-tabs id="all" flow="page">${tabs}</lf-tabs>`,
      { layout: "workspace" },
    ),
    {
      files: { [beforeSrc]: beforeSvg, [afterSrc]: afterSvg },
      packages: ["file-editor", "file-tree"],
    },
  );
  const notesPath = path.join(isolatedSession.dir, "notes.txt");
  fs.writeFileSync(notesPath, "One line.\n", "utf8");
  await runLeaf(
    ["file", "bind", served.pageDir, "notes", notesPath],
    isolatedSession.env,
  );
  await openPage(page, served.baseUrl);
  await resized(page, 1280, 900);

  for (const name of Object.keys(widgets)) {
    await test.step(name, async () => {
      await page.getByRole("tab", { name, exact: true }).click();
      const widget = page.locator(`#${name}`);
      await expect(widget).toHaveAttribute("data-lf-rendered", "");
      await rendered(page);
      const group = page.locator(`#ask-${name}`);
      expect(
        await group.evaluate((node) => node.scrollHeight <= node.clientHeight),
      ).toBe(true);
      const box = await boxOf(widget);
      const ask = await boxOf(group);
      expect(box.height).toBeGreaterThan(600);
      const gap = ask.y + ask.height - (box.y + box.height);
      expect(gap).toBeGreaterThanOrEqual(0);
      expect(gap).toBeLessThan(24);
    });
  }
});

for (const container of [
  "views",
  "pane",
  "plain",
  "workspace-footer",
  "pane-footer",
] as const) {
  test(`a workspace's last reading region ends at the workspace's end (${container})`, async ({
    page,
    serve,
  }) => {
    let reading =
      '<p>Start</p><div style="height:1200px"></div><button id="reading-end">Finish review</button>';
    let content: string;
    let frame = "#frame";
    let scroller = "#reading";
    if (container.endsWith("footer")) {
      const [body, button] = reading.split("<button");
      const footer = `<footer style="text-align:center"><button${button}</footer>`;
      if (container === "workspace-footer") {
        content = `<section id="reading">${body}</section>${footer}`;
        frame = "main";
      } else {
        content = `<lf-pane id="frame" label="Review"><div id="reading">${body}</div>${footer}</lf-pane>`;
      }
    } else if (container === "views") {
      content =
        '<lf-tabs id="outer" flow="page"><lf-tab id="review" label="Review">' +
        `<lf-tabs id="frame" list="side"><lf-tab id="reading" label="Experiment">${reading}` +
        '</lf-tab><lf-tab id="other" label="Other"><p>Other result</p></lf-tab>' +
        "</lf-tabs></lf-tab></lf-tabs>";
    } else if (container === "pane") {
      reading = reading
        .replace(
          '<button id="reading-end">',
          '<lf-group id="release-ask" label="What should the review record?"><h2 id="release-ask-h">What should the review record?</h2>' +
            "<p>Comment on the code before making your final call. A selection records your review decision; it does not deploy code or mark tests as passed.</p>" +
            "<p>Ship with changes keeps the retry budget within the deadline. Update the acceptance checks before beginning rollout.</p>" +
            '<lf-options id="release-options" closed>' +
            '<lf-option id="ship-written" label="Ship as written"><strong>Ship as written</strong> <p>Keep the supplied retry policy and require passing tests.</p></lf-option>' +
            '<lf-option id="ship-changes" label="Ship with changes"><strong>Ship with changes</strong> <p>Reduce the retry budget and update acceptance checks before rollout.</p></lf-option>' +
            '<lf-option id="hold-release" label="Hold"><strong>Hold</strong> <p>Keep the proposal unapproved and do not begin rollout. Resolve deadline or exception-contract concerns and gather test evidence before revisiting.</p></lf-option>' +
            '</lf-options></lf-group><button id="reading-end">',
        )
        .replace("<p>Start</p>", '<p><a href="#release-ask">Record decision</a></p>');
      content = `<lf-pane id="frame" label="Review"><div id="reading">${reading}</div></lf-pane>`;
    } else {
      content = `<div id="frame">${reading}</div>`;
      scroller = "#frame";
    }

    const served = await serve(
      leafPage("Review results", `<header><h1>Review results</h1></header>${content}`, {
        layout: "workspace",
      }),
    );
    await openPage(page, served.url);

    if (container === "pane") {
      await resized(page, 900, 500);
      await page.locator("body").focus();
      await page.keyboard.press(".");
      await expect(page.locator(".lf-floating-panel")).toHaveAttribute(
        "data-lf-rest",
        "row",
      );
      await page.getByRole("link", { name: "Record decision" }).click();
      await scrollSettled(page, scroller);
      await page.getByRole("checkbox", { name: /Ship with changes/ }).focus();
      await page.keyboard.press("ArrowDown");
      await page.keyboard.press("Space");
      await expect(
        page.getByRole("checkbox", { name: /selected: Hold/ }),
      ).toBeChecked();
      await scrollSettled(page, scroller);
      const landing = await page.evaluate(() => ({
        option: document.querySelector("#hold-release")!.getBoundingClientRect().bottom,
        panel: document.querySelector(".lf-fp-row")!.getBoundingClientRect().top,
      }));
      expect(landing.option).toBeLessThanOrEqual(landing.panel + 1);
    }

    for (const [width, height] of [
      [1440, 1000],
      [695, 988],
    ] as const) {
      await resized(page, width, height);
      if (width >= 704) await scrollToEnd(page.locator(scroller));
      await page.evaluate(() => {
        document.scrollingElement!.scrollTop = document.scrollingElement!.scrollHeight;
      });
      const geometry = await page.evaluate((selector) => {
        const main = document.querySelector("main")!;
        const target = document.querySelector(selector)!;
        const end = document.getElementById("reading-end")!.getBoundingClientRect();
        const outer = document.getElementById("outer");
        const style = getComputedStyle(outer ?? document.documentElement);
        const outside = outer ? Number.parseFloat(style.paddingBottom) : 0;
        const ringRoom =
          Number.parseFloat(style.getPropertyValue("--lf-focus-region-gap")) +
          Number.parseFloat(style.getPropertyValue("--lf-focus-ring-w"));
        const mainBox = main.getBoundingClientRect();
        const mainEnd =
          target === main
            ? mainBox.bottom
            : mainBox.bottom - Number.parseFloat(getComputedStyle(main).paddingBottom);
        return {
          frameBottom: target.getBoundingClientRect().bottom,
          outside,
          ringRoom,
          mainEnd,
          mainBottom: mainBox.bottom,
          endBottom: end.bottom,
          height: innerHeight,
        };
      }, frame);
      expect(geometry.outside).toBeLessThanOrEqual(geometry.ringRoom);
      expectNear(geometry.frameBottom + geometry.outside, geometry.mainEnd, 1);
      expectNear(geometry.mainBottom, height, 1);
      expect(geometry.endBottom).toBeLessThanOrEqual(geometry.frameBottom + 1);
    }
  });
}

test(
  "a pane shorter than its footer keeps its body and its controls in reach",
  { tag: ["@firefox", "@webkit"] },
  async ({ browserName, page, serve }) => {
    const options = rep(
      9,
      (i) => `<p><button id="choice-${i}">Choice ${i}</button></p>`,
    );
    const about = "<p>What the question is about.</p>".repeat(12);
    const served = await serve(
      leafPage(
        "Stacked regions",
        "<header><h1>Stacked regions</h1></header>" +
          '<div id="regions"><lf-pane id="code" label="Code">' +
          '<div><p>Code</p></div><footer><button id="run">Run</button></footer>' +
          `</lf-pane><lf-pane id="notes" label="Notes"><div>${about}</div>` +
          `<footer>${options}</footer></lf-pane></div>`,
        {
          head: "<style>#regions { display: grid; grid-template-rows: 110px minmax(0, 1fr); }</style>",
          layout: "workspace",
        },
      ),
    );
    await openPage(page, served.url);
    const notes = page.locator("#notes");
    const last = page.locator("#choice-8");
    const overflow = (el: Locator) =>
      el.evaluate((node) => node.scrollHeight - node.clientHeight);

    await resized(page, 900, 900);
    expect(await overflow(notes)).toBe(0);
    await expect(last).toBeInViewport({ ratio: 1 });
    await resized(page, 900, 500);
    expect(await overflow(page.locator("#code"))).toBe(0);
    await expect(notes.locator("p").first()).toBeInViewport({ ratio: 1 });
    await expect(last).not.toBeInViewport();

    await page.locator("#run").click();
    for (let i = 0; i < 12; i += 1) {
      await page.keyboard.press(nextControl(browserName));
      if (await last.evaluate((el) => el === document.activeElement)) break;
    }
    await expect(last).toBeFocused();
    await expect(last).toBeInViewport({ ratio: 1 });
    await page.locator("#notes > footer").hover();
    await page.mouse.wheel(0, -2000);
    await expect(last).not.toBeInViewport();
    await page.locator("#choice-0").hover();
    await page.mouse.wheel(0, 2000);
    await expect(last).toBeInViewport({ ratio: 1 });
  },
);

test("a comment in a pane leaves its grammar whole", async ({ page, serve }) => {
  const served = await serve(
    leafPage(
      "a comment in a pane",
      '<lf-pane id="workspace-pane" label="Only a paragraph">' +
        '<p id="only">A paragraph that is the whole body of its pane.</p></lf-pane>',
      { layout: "workspace" },
    ),
  );
  await openPage(page, served.url);
  await resized(page, 1000, 720);
  await paneScrollBehavior(page.locator("#workspace-pane"), "bounded");
  await page.locator("#only").click({ clickCount: 3 });
  await page.locator(".lf-response-control").click();
  await page.keyboard.type("A thread on the paragraph.");
  await sending(page, "the comment on the paragraph", () =>
    page.keyboard.press("ControlOrMeta+Enter"),
  );
  await page.keyboard.press("Escape");
  const row = page.locator('.lf-margin-lane [data-lf-margin-for="only"]');
  await expect(row).toHaveCount(1);
  await expect(row).toHaveAttribute("data-lf-place", "pin");
  await expect(page.locator("#workspace-pane .lf-margin-cluster")).toHaveCount(0);
  await expect(page.locator("#workspace-pane > *")).toHaveCount(1);
  await paneScrollBehavior(page.locator("#workspace-pane"), "bounded");
});

test("regions inside a bounded pane body flow within the body that scrolls", async ({
  page,
  serve,
}) => {
  const served = await serve(
    leafPage(
      "regions inside a pane body",
      '<lf-pane id="host" label="Host"><div id="host-body"><p>Host start</p>' +
        '<section><lf-pane id="inner-pane" label="Inner pane"><div><p>Start</p><div style="height: 900px"></div><p>End</p></div></lf-pane></section>' +
        '<lf-pane id="loose-pane" label="Loose pane"><div><p>Start</p><div style="height: 900px"></div><p>End</p></div></lf-pane>' +
        "</div></lf-pane>",
      { layout: "workspace" },
    ),
  );
  await openPage(page, served.url);
  await resized(page, 1280, 720);
  await paneScrollBehavior(page.locator("#host"), "bounded");
  for (const inner of ["#inner-pane", "#loose-pane"]) {
    await paneScrollBehavior(page.locator(inner), "flow");
  }
  const fits = (locator: Locator) =>
    locator.evaluate((body) => body.scrollHeight <= body.clientHeight);
  const readings = Object.fromEntries(
    await Promise.all(
      (["inner-pane", "loose-pane"] as const).map(async (id) => [
        id,
        {
          scrollBehavior: (
            await readingRegions.call("readingOf", page.locator(`#${id} > div`))
          ).behavior,
          scroller: (await readingRegions.call("readingOf", page.locator(`#${id}`)))
            .scrollerId,
          fits: await fits(page.locator(`#${id} > div`)),
        },
      ]),
    ),
  );
  expect(readings).toEqual({
    "inner-pane": { scrollBehavior: "flow", scroller: "host-body", fits: true },
    "loose-pane": { scrollBehavior: "flow", scroller: "host-body", fits: true },
  });
  expect(await fits(page.locator("#host-body"))).toBe(false);
});

test("a release page is wide and keeps the log on its newest line", async ({
  browser,
  isolatedSession,
  serve,
}) => {
  const served = await serveLiveProgress(serve, isolatedSession.env);
  const page = await browser.newPage({ viewport: { width: 1600, height: 1000 } });
  await openPage(page, served.baseUrl);
  const bodyIds = ["lp-current-state", "lp-checks", "lp-log", "lp-release"] as const;
  const ids = [
    ...bodyIds,
    "lp-rollback-region",
    "lp-status",
    "lp-checks-table",
    "lp-lede",
  ] as const;

  const readBoxes = () =>
    page.evaluate((allIds) => {
      const num = (v: string) => Number.parseFloat(v);
      const read: Record<string, Record<string, number>> = Object.fromEntries(
        allIds.map((id) => [
          id,
          document.getElementById(id)!.getBoundingClientRect().toJSON(),
        ]),
      );
      const main = document.querySelector("main")!;
      const ms = getComputedStyle(main);
      const mb = main.getBoundingClientRect();
      const left = mb.left + num(ms.paddingLeft);
      const right = mb.right - num(ms.paddingRight);
      read["main"] = { left, right, width: right - left };
      const track = document.querySelector("#lp-rail")!;
      const tb = track.getBoundingClientRect();
      const ts = getComputedStyle(track);
      read["track"] = {
        right: tb.right,
        width: tb.width,
        clientHeight: track.clientHeight,
        scrollHeight: track.scrollHeight,
        contentWidth: tb.width - num(ts.paddingLeft) - num(ts.paddingRight),
        contentRight: tb.right - num(ts.paddingRight),
      };
      return read;
    }, ids);

  const wide = await readBoxes();
  const pageBox = wide["main"]!;
  expect(pageBox["width"]).toBeGreaterThan(1080);
  expectNear(wide["lp-lede"]!["left"]!, pageBox["left"]!, 1);
  expectNear(wide["lp-status"]!["left"]!, pageBox["left"]!, 1);
  expectNear(wide["lp-status"]!["right"]!, pageBox["right"]!, 1);
  for (const edge of ["left", "right"] as const) {
    expect(new Set(bodyIds.map((i) => Math.round(wide[i]![edge]!)))).toEqual(
      new Set([Math.round(wide[bodyIds[0]]![edge]!)]),
    );
  }
  expectNear(wide["lp-current-state"]!["left"]!, pageBox["left"]!, 1);
  expectNear(wide["track"]!["right"]!, pageBox["right"]!, 1);
  expect(wide["track"]!["scrollHeight"]).toBeLessThanOrEqual(
    wide["track"]!["clientHeight"]! + 1,
  );
  expectNear(wide["lp-rollback-region"]!["right"]!, wide["track"]!["contentRight"]!, 1);
  expect(wide["lp-log"]!["right"]).toBeLessThan(wide["lp-rollback-region"]!["left"]!);
  expect(wide["lp-checks-table"]!["width"]).toBeGreaterThan(
    wide["lp-checks"]!["width"]! - 48,
  );

  const listing = page.locator("#lp-live-log pre");
  expect(
    await listing.evaluate(isAtEnd),
    "the bounded log should open on its newest line",
  ).toBe(true);
  expect(await page.evaluate(() => scrollY)).toBe(0);
  await page.locator("#lp-live-log").scrollIntoViewIfNeeded();
  await expect(page.locator("#lp-live-log figcaption")).toBeInViewport();

  await resized(page, 900, 600);
  const short = await readBoxes();
  expect(short["track"]!["scrollHeight"]).toBeLessThanOrEqual(
    short["track"]!["clientHeight"]! + 1,
  );

  await resized(page, 560, 900);
  const narrow = await readBoxes();
  expect(narrow["lp-rollback-region"]!["top"]).toBeGreaterThanOrEqual(
    narrow["lp-release"]!["bottom"]!,
  );
  expect(narrow["track"]!["width"]).toBe(narrow["lp-log"]!["width"]);
  expect(narrow["lp-rollback-region"]!["width"]).toBe(narrow["track"]!["contentWidth"]);

  await page.emulateMedia({ media: "print" });
  expect(await listing.evaluate((pre) => getComputedStyle(pre).maxHeight)).toBe("none");
});

test("a bound at its end follows a rebuilt feed until the user scrolls back", async ({
  page,
  serve,
}) => {
  const served = await serve(FEED_PAGE);
  await openPage(page, served.baseUrl);
  const rebuild = (count: number) =>
    page.evaluate((n) => {
      document
        .getElementById("feed")!
        .replaceChildren(
          ...Array.from({ length: n }, (_, i) =>
            Object.assign(document.createElement("p"), { textContent: `entry ${i}` }),
          ),
        );
    }, count);
  await rebuild(60);
  await waitForAtEnd(page, "#feed");
  await rebuild(90);
  await waitForAtEnd(page, "#feed");

  const resizedEnd = await resizeAndReadCue(
    page.locator("#feed"),
    null,
    "maxHeight",
    "200px",
  );
  expect(resizedEnd.remaining).toBeLessThanOrEqual(2);
  expect(resizedEnd.more).toBe(false);

  await page.locator("#feed").evaluate((feed) => {
    feed.scrollTop = 200;
  });
  await page.waitForFunction(() => document.getElementById("feed")!.scrollTop === 200);
  await rebuild(120);
  await page.evaluate(() => new Promise((r) => requestAnimationFrame(r)));
  expect(await page.locator("#feed").evaluate((feed) => feed.scrollTop)).toBe(200);
});

for (const aim of ["PageUp", "PageUp on a link", "wheel", "wheel across"] as const) {
  test(
    `the next line after a scroll up leaves the reader where the page put them (${aim})`,
    { tag: "@firefox" },
    async ({ browserName, page, serve }) => {
      test.skip(
        browserName !== "firefox",
        "Firefox applies PageUp and wheel scrolls asynchronously after input",
      );
      const served = await serve(FOLLOWED_LOG_PAGE);
      await openPage(page, served.baseUrl);
      await page.emulateMedia({ reducedMotion: "no-preference" });
      await resized(page, 1280, 900);
      const log = page.locator("#log");
      await log.focus();
      const box = await boxOf(log);
      await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
      await page.evaluate(() =>
        (window as WorkspaceWindow).followUntilInput!(document.getElementById("log")!),
      );
      if (aim === "PageUp on a link") {
        await page.evaluate(() => {
          const link = Object.assign(document.createElement("a"), {
            href: "#t",
            textContent: "Aimed at",
          });
          document.getElementById("log")!.append(link);
          link.focus({ preventScroll: true });
        });
        await page.keyboard.press("PageUp");
      } else if (aim === "wheel across") {
        await page.mouse.wheel(300, 0);
      } else if (aim === "wheel") {
        await page.mouse.wheel(0, -300);
      } else {
        await page.keyboard.press(aim);
      }
      await page.waitForFunction(() =>
        Boolean((window as WorkspaceWindow).firstUpdate),
      );
      const update = await page.evaluate(
        () => (window as WorkspaceWindow).firstUpdate!,
      );
      expect(update.after).toBeLessThanOrEqual(update.before + 1);
      await scrollSettled(page, "#log", aim === "wheel across" ? "x" : "y");
      const stood = await log.evaluate((el) => ({
        short: el.scrollHeight - el.clientHeight - el.scrollTop,
        across: el.scrollLeft,
        room: el.clientHeight,
      }));
      if (aim === "wheel across") {
        expect(stood.across).toBeGreaterThan(0);
      } else {
        expect(stood.short).toBeGreaterThan(stood.room / 2);
      }
    },
  );
}

for (const aim of ["u", "wheel across"] as const) {
  test(
    `reading a streaming log follows ${aim} without losing its place`,
    { tag: "@firefox" },
    async ({ page, serve }) => {
      const served = await serve(leafPage("A log a stream feeds", STREAMED_LOG));
      await openPage(page, served.baseUrl);
      await page.emulateMedia({ reducedMotion: "no-preference" });
      await resized(page, 1280, 900);
      const log = page.locator("#log");
      await log.focus();
      const box = await boxOf(log);
      await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
      for (let trial = 0; trial < 3; trial += 1) {
        await log.evaluate((el) =>
          el.scrollTo({ top: el.scrollHeight, left: 0, behavior: "instant" }),
        );
        await scrollSettled(page, "#log");
        // Stream one entry per frame so the input contends with live arrivals without a wall-clock sleep.
        await page.evaluate((t) => {
          const win = window as Window & {
            lfStreamStarted?: Promise<void>;
            lfStreamDone?: Promise<void>;
          };
          let started!: () => void;
          win.lfStreamStarted = new Promise((r) => {
            started = r;
          });
          win.lfStreamDone = new Promise((done) => {
            const el = document.getElementById("log")!;
            let n = 0;
            const tick = () => {
              el.append(
                Object.assign(document.createElement("p"), {
                  textContent: `Streamed ${t}.${n}`,
                }),
              );
              n += 1;
              if (n === 4) started();
              if (n < 30) requestAnimationFrame(tick);
              else done();
            };
            requestAnimationFrame(tick);
          });
        }, trial);
        await page.evaluate(
          () =>
            (window as Window & { lfStreamStarted?: Promise<void> }).lfStreamStarted,
        );
        if (aim === "wheel across") await page.mouse.wheel(300, 0);
        else await page.keyboard.press(aim);
        await page.evaluate(
          () => (window as Window & { lfStreamDone?: Promise<void> }).lfStreamDone,
        );
        await scrollSettled(page, "#log", "x");
        await scrollSettled(page, "#log", "y");
        const { short, across, room } = await log.evaluate((el) => ({
          short: el.scrollHeight - el.clientHeight - el.scrollTop,
          across: el.scrollLeft,
          room: el.clientHeight,
        }));
        if (aim === "wheel across") {
          expect(across, `trial ${trial}`).toBeGreaterThan(0);
          expect(short, `trial ${trial}`).toBeLessThanOrEqual(2);
        } else {
          expect(short, `trial ${trial}`).toBeGreaterThan(room / 2);
        }
      }
    },
  );
}

test("a log follows text it gains and opens at its end once drawn", async ({
  page,
  serve,
}) => {
  const entries = "<p>Entry</p>".repeat(60);
  const lines = rep(60, (i) => `line ${i}`, "\n");
  const served = await serve(
    leafPage(
      "Logs that follow their ends",
      "<h1>Logs</h1>" +
        `<pre id="text-log" data-bound="end" style="max-block-size: 200px; overflow: auto">${lines}</pre>` +
        `<div id="undrawn" style="display: none"><div id="late-log" data-bound="end">${entries}</div></div>` +
        `<div id="keyed-log" data-bound="end" tabindex="0">${entries}</div>` +
        `<div id="wheeled-log" data-bound="end">${entries}</div>`,
    ),
  );
  await openPage(page, served.baseUrl);
  await resized(page, 1280, 900);

  await test.step("text", async () => {
    await waitForAtEnd(page, "#text-log");
    await page.evaluate(() => {
      const pre = document.getElementById("text-log")!;
      for (let i = 0; i < 10; i += 1) pre.append(`\nappended ${i}`);
    });
    await waitForAtEnd(page, "#text-log");
  });

  await test.step("drawn late", async () => {
    await rendered(page);
    await page.evaluate(() => {
      (document.getElementById("undrawn") as HTMLElement).style.display = "";
    });
    await waitForAtEnd(page, "#late-log");
  });

  await test.step("refilled after a key at its end", async () => {
    await waitForAtEnd(page, "#keyed-log");
    await page.locator("#keyed-log").focus();
    await heldFrames(page, async () => {
      await page.keyboard.press("End");
      await page.evaluate(async () => {
        const log = document.getElementById("keyed-log")!;
        const children = [...log.children];
        log.replaceChildren();
        await Promise.resolve();
        log.append(...children);
      });
    });
    await waitForAtEnd(page, "#keyed-log");
  });

  await test.step("refilled during a wheel across it", async () => {
    await waitForAtEnd(page, "#wheeled-log");
    await workspacesInPage.call("refillOnWheel", page.locator("#wheeled-log"));
    await page.locator("#wheeled-log").hover();
    await page.mouse.wheel(-300, 0);
    await workspacesInPage.waitFor("wheelScrollEnded", page);
    expect(await page.locator("#wheeled-log").evaluate(isAtEnd)).toBe(true);
  });
});

test(
  "a log that drops a line for each it gains follows its end until the reader scrolls back",
  { tag: ["@firefox", "@webkit"] },
  async ({ browserName, page, serve }) => {
    const served = await serve(
      leafPage(
        "Run log",
        '<h1>Run log</h1><lf-text-document id="log" source="log" data-bound="end" style="--lf-bound: 200px"></lf-text-document>',
      ),
    );
    let oldest = 1;
    let newest = 60;
    const lines = () =>
      rep(newest - oldest + 1, (i) => `line ${oldest + i} done`, "\n") + "\n";
    // One more line, with the first dropped as `tail -n 60` does or the file only growing.
    const publish = async (grows: boolean) => {
      newest += 1;
      if (!grows) oldest += 1;
      await served.setData("log", lines());
      await expect(page.locator("#log pre")).toContainText(`line ${newest} done`);
      await rendered(page);
    };
    await served.setData("log", lines());
    await openPage(page, served.baseUrl);
    const box = "#log pre";
    await waitForAtEnd(page, box);
    const line = (number: number) =>
      page.locator("#log .lf-text-document-run > *", {
        hasText: `line ${number} done`,
      });
    const top = async (number: number) => (await line(number).boundingBox())!.y;

    await test.step("fixed length", async () => {
      for (let update = 0; update < 2; update += 1) {
        await publish(false);
        expect(await page.locator(box).evaluate(isAtEnd)).toBe(true);
      }
    });

    // Chromium focuses the box that scrolls a log as the user selects its words.
    await test.step("while words in it are selected", async () => {
      const words = (await line(newest - 3).boundingBox())!;
      await page.mouse.move(words.x + 40, words.y + words.height / 2);
      await page.mouse.down();
      await page.mouse.move(words.x + 80, words.y + words.height / 2);
      await page.mouse.up();
      for (const grows of [false, false, true]) {
        await publish(grows);
        expect(await page.locator(box).evaluate(isAtEnd)).toBe(true);
      }
    });

    // WebKit anchors no scroll while the floating panel shows (browser-support.md, "An
    // anchored box ends scroll anchoring in WebKit").
    if (browserName === "webkit") return;
    await test.step("a reader who scrolled back", async () => {
      await page.locator(box).hover();
      await page.mouse.wheel(0, -300);
      await scrollSettled(page, box);
      const read = await page.locator(box).evaluate((log) => {
        const { top, bottom } = log.getBoundingClientRect();
        const shown = [...log.querySelectorAll(".lf-text-document-run > *")].find(
          (row) =>
            row.getBoundingClientRect().top > (top + bottom) / 2 && row.textContent,
        )!;
        return Number(/line (\d+)/.exec(shown.textContent!)![1]);
      });
      const at = await top(read);
      await publish(false);
      expect(Math.abs((await top(read)) - at)).toBeLessThan(1);
    });
  },
);

test("a declared inner scroller can be rebuilt without taking a nested bound", async ({
  page,
  serve,
}) => {
  const served = await serve(
    leafPage(
      "Nested bounded listings",
      '<h1>Logs</h1><div id="outer" data-bound="end">' +
        `<div id="inner" data-bound="start"><div id="nested-listing">${"<p>Nested entry</p>".repeat(30)}</div></div>` +
        '<div id="listing"></div></div>',
      { head: "<style>#outer, #inner { --lf-bound: 120px; }</style>" },
    ),
  );
  await openPage(page, served.url);
  await page.evaluate(() => {
    document.getElementById("nested-listing")!.setAttribute("data-lf-bound-box", "");
    document.getElementById("listing")!.setAttribute("data-lf-bound-box", "");
  });
  const hosts = ["outer", "inner"];
  expect(await readingRegions.call("regionBodies", page, hosts)).toEqual({
    outer: "listing",
    inner: "nested-listing",
  });
  const styles = await page.evaluate(() => {
    const read = (id: string) => {
      const el = document.getElementById(id)!;
      const cs = getComputedStyle(el);
      return {
        inner: el.hasAttribute("data-lf-bound-inner"),
        overflowY: cs.overflowY,
        maxBlockSize: cs.maxBlockSize,
        holds: cs.getPropertyValue("--lf-holds-height").trim(),
      };
    };
    return { outer: read("outer"), listing: read("listing") };
  });
  expect(styles).toEqual({
    outer: {
      inner: true,
      overflowY: "visible",
      maxBlockSize: "none",
      holds: "0",
    },
    listing: {
      inner: false,
      overflowY: "auto",
      maxBlockSize: "120px",
      holds: "1",
    },
  });

  await page.evaluate(() => {
    const box = document.createElement("div");
    box.id = "replacement";
    box.setAttribute("data-lf-bound-box", "");
    box.innerHTML = "<p>Arrived entry</p>".repeat(60);
    document.getElementById("listing")!.replaceWith(box);
  });
  await waitForAtEnd(page, "#replacement");
  expect(await readingRegions.call("regionBodies", page, hosts)).toEqual({
    outer: "replacement",
    inner: "nested-listing",
  });
});

test("logs in a hidden tab open on their newest entries", async ({ page, serve }) => {
  const entry = "<p>Entry: the deploy copied a shard to the new key format.</p>";
  const source = (later: boolean) =>
    leafPage(
      "Logs in a hidden tab",
      '<h1>Deploy</h1><section><lf-tabs id="views">' +
        '<lf-tab id="summary" label="Summary"><p>Running.</p></lf-tab>' +
        `<lf-tab id="history" label="History"><div id="log" data-bound="end">${entry.repeat(30)}</div>` +
        `${later ? `<div id="later" data-bound="end">${entry.repeat(30)}</div>` : ""}</lf-tab></lf-tabs></section>`,
    );

  const served = await serve(source(false));
  await openPage(page, served.baseUrl);
  await resized(page, 1280, 900);
  const tabs = page.locator("#views");
  const summary = tabs.getByRole("tab", { name: "Summary", exact: true });
  const history = tabs.getByRole("tab", { name: "History", exact: true });

  await page.evaluate(() => {
    const win = window as WorkspaceWindow;
    win.lfAsked = [];
    const inLog = (el: unknown): el is Element =>
      el instanceof Element &&
      Boolean(
        document.getElementById("history")?.contains(el.closest("[data-lf-bound]")),
      );
    const style = window.getComputedStyle;
    window.getComputedStyle = function (el, ...rest) {
      if (inLog(el)) win.lfAsked!.push(`style ${el.localName}`);
      return style.call(this, el, ...rest);
    };
    for (const name of ["scrollTop", "scrollHeight", "clientHeight"] as const) {
      const read = Object.getOwnPropertyDescriptor(Element.prototype, name)!;
      Object.defineProperty(Element.prototype, name, {
        ...read,
        get() {
          if (inLog(this)) win.lfAsked!.push(`${name} ${(this as Element).localName}`);
          return read.get!.call(this) as number;
        },
      });
    }
  });

  const grow = (id: string, count: number) =>
    page.evaluate(
      ([targetId, n]) =>
        document.getElementById(targetId)!.append(
          ...Array.from({ length: n }, (_, i) =>
            Object.assign(document.createElement("p"), {
              textContent: `Arrived ${i}`,
            }),
          ),
        ),
      [id, count] as const,
    );
  await expect(summary).toHaveAttribute("aria-selected", "true");
  await served.publish(2, source(true), "a second log arrives");
  await waitForRevision(page, 2);
  for (let i = 0; i < 2; i += 1) {
    await expect(summary).toHaveAttribute("aria-selected", "true");
    await grow("log", 20);
    await grow("later", 20);
    await rendered(page);
    expect(
      await page.evaluate(() => (window as WorkspaceWindow).lfAsked!.splice(0)),
    ).toEqual([]);
    await history.click();
    await waitForAtEnd(page, "#log");
    await waitForAtEnd(page, "#later");
    await summary.click();
    await page.evaluate(() => (window as WorkspaceWindow).lfAsked!.splice(0));
  }
});

test("closed details region is not sampled until open", async ({ page, serve }) => {
  const served = await serve(
    leafPage(
      "Log in a disclosure",
      '<details id="history"><summary>History</summary>' +
        '<div id="log" data-bound="end"><p>Entry</p></div></details>',
    ),
  );
  await openPage(page, served.baseUrl);
  const closed = await readingRegions.call("regionIds", page);
  expect(closed.registered).toContain("lf-region:log:bound");
  expect(closed.sampled).not.toContain("lf-region:log:bound");
  await page.locator("#history summary").click();
  expect((await readingRegions.call("regionIds", page)).sampled).toContain(
    "lf-region:log:bound",
  );
});

test("a revision leaves a following log at its end and a reader on their line", async ({
  page,
  serve,
}) => {
  const served = await serve(revisedLog(10, 60));
  await openPage(page, served.baseUrl);
  await resized(page, 1280, 900);
  const log = page.locator("#log");
  await waitForAtEnd(page, "#log");
  await log.evaluate((el) => {
    const at = el.getBoundingClientRect();
    document.scrollingElement!.scrollBy({
      top: at.top + at.height / 2 - innerHeight / 2,
      behavior: "instant",
    });
  });
  await scrollSettled(page);

  await saveSource(served, page, revisedLog(10, 80));
  await expect(log.locator("p")).toHaveCount(70);
  await rendered(page);
  expect(
    await log.evaluate(isAtEnd),
    "the revision left the log above its newest entries",
  ).toBe(true);

  const reading = log.locator("p", { hasText: "Entry 30:" });
  await reading.evaluate((line) => {
    const scroller = document.getElementById("log")!;
    scroller.scrollTop +=
      line.getBoundingClientRect().top - scroller.getBoundingClientRect().top;
  });
  await scrollSettled(page, "#log");
  const offsetInLog = (line: Locator) =>
    line.evaluate(
      (el) =>
        el.getBoundingClientRect().top -
        document.getElementById("log")!.getBoundingClientRect().top,
    );
  const before = await offsetInLog(reading);
  await saveSource(served, page, revisedLog(0, 80));
  await expect(log.locator("p")).toHaveCount(80);
  await rendered(page);
  const after = await offsetInLog(log.locator("p", { hasText: "Entry 30:" }));
  expectNear(after, before, 2, "the reader lost their line");
  expect(await log.evaluate(isAtEnd)).toBe(false);
});

test("a revision that rebounds a log changes how it follows", async ({
  page,
  serve,
}) => {
  const source = (bound: string | null) => {
    const attr = bound ? ` data-bound="${bound}"` : "";
    const entries = rep(60, (n) => `<p>Entry ${n}</p>`);
    return leafPage(
      "A rebounded log",
      `<h1>Deploy</h1><div id="log"${attr}>${entries}</div>`,
      {
        head: "<style>#log { --lf-bound: 160px; }</style>",
      },
    );
  };
  const served = await serve(source("start"));
  await openPage(page, served.baseUrl);
  const log = page.locator("#log");
  const appendEntries = (count: number) =>
    log.evaluate((el, n) => {
      el.append(
        ...Array.from({ length: n }, (_, i) =>
          Object.assign(document.createElement("p"), { textContent: `Arrived ${i}` }),
        ),
      );
    }, count);
  const region = () => readingRegions.call("regionBody", page, "lf-region:log:bound");

  expect(await region()).toBe("log");
  await scrollToEnd(log);
  await scrollSettled(page, "#log");
  await appendEntries(10);
  await rendered(page);
  expect(
    await log.evaluate(isAtEnd),
    "a log bounded at its start followed its entries",
  ).toBe(false);

  await served.publish(2, source("end"), "bound the log at its end");
  await waitForRevision(page, 2);
  await expect(log).toHaveAttribute("data-lf-bound", "end");
  await scrollToEnd(log);
  await scrollSettled(page, "#log");
  await appendEntries(10);
  await waitForAtEnd(page, "#log");

  await served.publish(3, source(null), "unbound the log");
  await waitForRevision(page, 3);
  await expect(log).not.toHaveAttribute("data-lf-bound", /.*/);
  expect(await region()).toBeNull();

  await served.publish(4, source("end"), "bound the log again");
  await waitForRevision(page, 4);
  await expect(log).toHaveAttribute("data-lf-bound", "end");
  expect(await region()).toBe("log");
});

test("a log a widget bounds under a slow provider opens at its end", async ({
  page,
  serve,
}) => {
  const entry = {
    description: "A log under a provider that takes a while to build.",
    attributes: { properties: {}, required: ["id"] },
    content: "empty",
  };
  const served = await serve(
    leafPage("A slow log", '<lf-slow-log id="probe"></lf-slow-log>'),
    {
      files: pageWidgets(
        { "lf-slow-log": entry },
        { "lf-slow-log.js": widgetFixture("slow-provider-log.js") },
      ),
    },
  );
  await page.addInitScript(`(() => {
    let build;
    window.lfBuilt = new Promise((resolve) => { build = resolve; });
    const read = () => {
      const log = document.getElementById('log');
      if (!log || log.scrollHeight <= log.clientHeight)
        return requestAnimationFrame(read);
      window.lfFirstFrame = log.scrollHeight - log.scrollTop - log.clientHeight;
      build();
    };
    requestAnimationFrame(read);
  })()`);
  await openPage(page, served.url);
  await page.waitForFunction(
    () => (window as WorkspaceWindow).lfFirstFrame !== undefined,
  );
  expect(
    await page.evaluate(() => (window as WorkspaceWindow).lfFirstFrame!),
  ).toBeLessThanOrEqual(2);
});

test("a bound a revision gives a log's part takes its box from the log", async ({
  page,
  serve,
}) => {
  const source = (boundPart: boolean) => {
    const part = boundPart ? ' data-bound="start"' : "";
    return leafPage(
      "A log whose part takes a bound",
      `<h1>Logs</h1><div id="outer" data-bound="end">${"<p>Outer entry</p>".repeat(30)}` +
        `<div id="part"${part}><div id="listing">${"<p>Part entry</p>".repeat(30)}</div></div></div>`,
      { head: "<style>#outer, #part { --lf-bound: 160px; }</style>" },
    );
  };
  const served = await serve(source(false));
  await openPage(page, served.baseUrl);
  await page.evaluate(() =>
    document.getElementById("listing")!.setAttribute("data-lf-bound-box", ""),
  );
  await readingRegions.waitFor("regionBodiesAre", page, [{ outer: "listing" }]);
  await served.publish(2, source(true), "bound the part");
  await waitForRevision(page, 2);
  await readingRegions.waitFor("regionBodiesAre", page, [
    { outer: "outer", part: "listing" },
  ]);
  await page.waitForFunction(() => {
    const box = document.getElementById("listing")!;
    const above = box.scrollTop > 2;
    const below = box.scrollHeight - box.scrollTop - box.clientHeight > 2;
    return (
      (above || below) &&
      box.hasAttribute("data-lf-more-above") === above &&
      box.hasAttribute("data-lf-more-below") === below
    );
  });
});

test("monitoring evidence moves without stealing position or the summary", async ({
  isolatedSession,
  page,
  serve,
}) => {
  const served = await serveLiveProgress(serve, isolatedSession.env);
  await openPage(page, served.baseUrl);
  await expectQuestionsAnswered(page, "0/1");
  await sending(page, "the rollback pick", () =>
    page.locator("#lp-rollback-now").click(),
  );
  const pick = (await served.readEvents()).at(-1)!;
  expect([pick.kind, pick["widget"], pick["verb"]]).toEqual([
    "action",
    "lp-rollback",
    "choose",
  ]);
  expect(pick["detail"]).toEqual({ value: ["lp-rollback-now"] });
  await expectQuestionsAnswered(page, "1/1");

  const log = page.locator("#lp-live-log");
  const listing = log.locator("pre");

  await listing.evaluate((pre) => {
    pre.scrollTop = 120;
  });
  await page.waitForFunction(
    () => document.querySelector("#lp-live-log pre")!.scrollTop === 120,
  );
  const original = (await listing.textContent())!;
  await served.setData(
    "release-log",
    `${original.trimEnd()}\n14:24:49 observer  checkout remains healthy\n`,
  );
  await told(page);
  await expect(log).toContainText("14:24:49 observer  checkout remains healthy");
  expect(await listing.evaluate((pre) => pre.scrollTop)).toBe(120);

  await scrollToEnd(listing);
  await served.setData(
    "release-log",
    `${(await listing.textContent())!.trimEnd()}\n14:24:54 observer  sample=49 healthy\n`,
  );
  await told(page);
  await expect(log).toContainText("14:24:54 observer  sample=49 healthy");
  await waitForAtEnd(page, "#lp-live-log pre");

  let incorporated = fs.readFileSync(path.join(served.pageDir, "index.html"), "utf8");
  const revisions: readonly (readonly [string, string])[] = [
    [
      "Replacing <code>checkout-v1</code> · last checked at 14:24:44",
      "Expanding to 100% traffic · last checked at 14:25:10",
    ],
    ["<strong>Paused at 25%.</strong>", "<strong>Promoting to 100%.</strong>"],
    [
      "This time one is missing from the finance export: order 18427, which was partly refunded.",
      "The export now holds every order.",
    ],
    [
      '<dl id="lp-k-traffic" class="lf-metric"><dt>Traffic on v2</dt><dd><strong>25%</strong> <small>paused at 14:09</small></dd></dl>',
      '<dl id="lp-k-traffic" class="lf-metric"><dt>Target traffic</dt><dd><strong>100%</strong> <small>expanding</small></dd></dl>',
    ],
    [
      '<dl id="lp-k-checks" class="lf-metric"><dt>Checks passing</dt><dd><strong>4 of 5</strong> <small>finance export failing</small></dd></dl>',
      '<dl id="lp-k-checks" class="lf-metric"><dt>Checks passing</dt><dd><strong>5 of 5</strong> <small>all checks green</small></dd></dl>',
    ],
    [
      '<small class="lf-tag danger">blocked · now</small>',
      '<small class="lf-tag ok">done · 14:25</small>',
    ],
    ["The finance export is one row short.", "All five production checks pass."],
    [
      '<li id="lp-step-promote" class="lp-step"><span class="lp-step-num">4</span><div class="lp-step-head"><strong>Expand to 100%</strong><small class="lf-tag">planned</small>',
      '<li id="lp-step-promote" class="lp-step"><span class="lp-step-num">4</span><div class="lp-step-head"><strong>Expand to 100%</strong><small class="lf-tag warn">active · now</small>',
    ],
    [
      "The finance export is stopping the release.",
      "All five checks pass. Promotion is running.",
    ],
    [
      '<span class="lf-tag danger release-check-result" data-status="fail">Fail</span>',
      '<span class="lf-tag ok release-check-result" data-status="pass">Pass</span>',
    ],
    ['<td align="right">1,999 rows</td>', '<td align="right">2,000 rows</td>'],
  ];
  for (const [before, after] of revisions) {
    const escaped = before
      .trim()
      .split(/\s+/)
      .map((token) => token.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"))
      .join("\\s+");
    const pattern = new RegExp(
      escaped
        .replace(/>(?!$)/g, "\\s*>\\s*")
        .replace(/>$/g, "\\s*>")
        .replace(/(?<!^)</g, "\\s*<"),
    );
    expect(pattern.test(incorporated), before).toBe(true);
    incorporated = incorporated.replace(pattern, () => after);
  }
  const stamped = await served.publish(
    2,
    incorporated,
    "Pass the finance check and promote checkout-v2",
  );
  await waitForRevision(page, stamped.version);
  await expect(page.locator("#lp-lede")).toContainText("Expanding");
  await expect(page.locator("#lp-current-state")).toContainText("Promoting to 100%");
  await expect(page.locator("#lp-k-traffic dd strong")).toHaveText("100%");
  await expect(page.locator("#lp-k-checks dd strong")).toHaveText("5 of 5");
  await expect(page.locator("#lp-step-checks small")).toHaveText("done · 14:25");
  await expect(page.locator("#lp-step-promote small")).toHaveText("active · now");
  await expect(page.locator("#lp-checks-note")).toHaveText(
    "All five checks pass. Promotion is running.",
  );
  await expect(page.locator("#lp-check-finance .release-check-result")).toHaveText(
    "Pass",
  );
  await expect(log).toContainText("14:24:49 observer  checkout remains healthy");
});

test("focused pane keeps its inset ring above lifted body content", async ({
  browser,
  serve,
}) => {
  const source = leafPage(
    "Focused pane ring",
    '<header><h1>Focused pane ring</h1><button id="before" type="button">Start</button></header>' +
      '<lf-pane id="queue" label="Queue"><div id="queue-body">' +
      '<div id="pane-z3">Elevated pane content</div></div></lf-pane>',
    {
      head: "<style>#pane-z3 { position: relative; z-index: 3; height: 1100px; margin: -24px; background: #ffd6d6; }</style>",
      layout: "workspace",
    },
  );
  const served = await serve(source);
  const page = await browser.newPage({ viewport: { width: 1280, height: 800 } });
  await openPage(page, served.url);
  const body = page.locator("#queue-body");
  await paneScrollBehavior(page.locator("#queue"), "bounded");
  await page.locator("#before").click();
  for (let i = 0; i < 4; i += 1) {
    await page.keyboard.press("Tab");
    if (await body.evaluate((el) => el === document.activeElement)) break;
  }
  await expect(body).toBeFocused();
  await rendered(page);
  const ringInk = parseRgb(await tokenColour(page, "--lf-ok"));
  const edges = await markEdges(page, "queue-body", ringInk);
  for (const widths of Object.values(edges)) {
    expect(Math.min(...widths)).toBeGreaterThanOrEqual(1);
  }
});

test("the page end clears the bottom chrome around a workspace", async ({
  browser,
  serve,
}) => {
  const documentPage = await browser.newPage();
  const documentServed = await serve(
    leafPage(
      "a pane mid-document",
      `<h1>A document with a pane</h1><p>Before the pane.</p>${LONG_PANE}` +
        `${"<p>After the pane.</p>".repeat(30)}<p id="document-end">The document's last line.</p>`,
    ),
  );
  await openPage(documentPage, documentServed.url);
  await resized(documentPage, 1280, 720);
  await paneScrollBehavior(documentPage.locator("#workspace-pane"), "flow");
  expect(
    await documentPage.evaluate(() =>
      Number.parseFloat(getComputedStyle(document.body).paddingBottom),
    ),
  ).toBe(0);
  const docEnd = await workspacesInPage.call(
    "clearOfTheBottomChrome",
    documentPage.locator("#document-end"),
  );
  expect(docEnd.clear, JSON.stringify(docEnd)).toBe(true);
  await documentPage.close();

  const rootPage = await browser.newPage();
  await openPage(
    rootPage,
    (await serve(leafPage("a workspace", LONG_PANE, { layout: "workspace" }))).url,
  );
  await rootPage.locator("body").focus();
  await rootPage.keyboard.press(".");
  await expect(rootPage.locator(".lf-floating-panel")).toHaveAttribute(
    "data-lf-rest",
    "row",
  );
  await resized(rootPage, 1280, 420);
  await paneScrollBehavior(rootPage.locator("#workspace-pane"), "flow");
  const rootEnd = await workspacesInPage.call(
    "clearOfTheBottomChrome",
    rootPage.locator("#pane-end"),
  );
  expect(rootEnd.clear, JSON.stringify(rootEnd)).toBe(true);
  await resized(rootPage, 1280, 720);
  await paneScrollBehavior(rootPage.locator("#workspace-pane"), "bounded");
  await fillsTheWindow(rootPage.locator("main"), true);
  await rootPage.close();

  const gridPage = await browser.newPage();
  await openPage(
    gridPage,
    (
      await serve(
        leafPage(
          "a workspace grid of panes",
          `<div id="cells">${LONG_PANE}<lf-pane id="second-pane" label="Second"><div><p>Second</p></div></lf-pane></div>`,
          {
            head: "<style>#cells { display: grid; grid-template-columns: 1fr 1fr; }</style>",
            layout: "workspace",
          },
        ),
      )
    ).url,
  );
  await gridPage.locator("body").focus();
  await gridPage.keyboard.press(".");
  await expect(gridPage.locator(".lf-floating-panel")).toHaveAttribute(
    "data-lf-rest",
    "row",
  );
  for (const [width, height] of [
    [390, 844],
    [844, 390],
  ] as const) {
    await resized(gridPage, width, height);
    await paneScrollBehavior(gridPage.locator("#workspace-pane"), "flow");
    const end = await workspacesInPage.call(
      "clearOfTheBottomChrome",
      gridPage.locator("#pane-end"),
    );
    expect(end.clear, `${width}x${height} ${JSON.stringify(end)}`).toBe(true);
  }
  await resized(gridPage, 1280, 720);
  await paneScrollBehavior(gridPage.locator("#workspace-pane"), "bounded");
});
