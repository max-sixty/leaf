/** A reading place names what the page shows at the reading line, in the column the
 *  reader is in, along with Back/Forward history, reading landmarks, aligning the
 *  current item, and restoring a remembered selection. */
import type { Page } from "playwright/test";
import type * as DiffHolds from "../../../in_page/diff_holds.ts";
import type * as Focus from "../../../in_page/focus.ts";
import type * as ReadingPlace from "../../../in_page/navigation_reading_place.ts";
import type * as ReadingRegions from "../../../in_page/reading_regions.ts";
import {
  openPanelThread,
  panelField,
  selectionField,
  writeField,
} from "../../harness/actions.ts";
import { expect, test } from "../../harness/fixtures.ts";
import { inPage } from "../../harness/in-page.ts";
import { leafPage, LONG_PAGE } from "../../harness/serve.ts";
import { PROBE_POLL_MS } from "../../harness/session.ts";
import {
  openPage,
  panelControl,
  panelSettled,
  panelView,
  pressVisible,
  rendered,
  resized,
  scrollSettled,
  select,
  told,
  waitForRevision,
  waitUntilReady,
  wordPoint,
} from "../../harness/waits.ts";
import { takeBrowserErrors } from "../../harness/watches.ts";
import { lineKey } from "../drafts/helpers.ts";
import { appendAgentReply, appendComment, waitNavIdle } from "../threads/support.ts";
import { pageWidgets, widgetFixture } from "../widgets/helpers.ts";
import { CHIPS, pageAtRest, PANEL, waitUntilPresented } from "./helpers.ts";

const reading = inPage<
  Omit<typeof ReadingPlace, "blockRead" | "placeRead"> & {
    blockRead: () => ReturnType<typeof ReadingPlace.blockRead>;
    placeRead: () => ReturnType<typeof ReadingPlace.placeRead>;
  }
>("tests/in_page/navigation_reading_place.js");
const readingIn = inPage<{
  blockRead: (within: Element) => string | null;
  placeRead: (within: Element) => { block: string | null; quote: string | null };
}>("tests/in_page/navigation_reading_place.js");
const diffHolds = inPage<typeof DiffHolds>("tests/in_page/diff_holds.js");
const focusInPage = inPage<typeof Focus>("tests/in_page/focus.js");
const readingRegions = inPage<typeof ReadingRegions>(
  "tests/in_page/reading_regions.js",
);

const times = (n: number, make: (n: number) => string) =>
  Array.from({ length: n }, (_, i) => make(i)).join("");
const sentences = (n: number, count: number) =>
  Array.from({ length: count }, (_, i) => `Sentence ${n}.${i} of this paragraph.`).join(
    " ",
  );
const topOf = (page: Page, id: string) =>
  page.locator(`#${id}`).evaluate((node) => node.getBoundingClientRect().top);
async function scrollTo(page: Page, top: number) {
  await page.evaluate((top) => window.scrollTo({ top, behavior: "instant" }), top);
  await scrollSettled(page);
}
async function scrollBy(page: Page, top: number) {
  await page.evaluate((top) => window.scrollBy({ top, behavior: "instant" }), top);
  await scrollSettled(page);
}

test("a revision keeps the line behind a modal dialog", async ({ page, serve }) => {
  const words = times(
    100,
    (n) =>
      `<p id="p${n}">Paragraph ${n} of the long page, with words enough to name.</p>`,
  );
  const head = "<style>html { overflow-anchor: none }</style>";
  const served = await serve(leafPage("A page behind a dialog", words, { head }));
  await openPage(page, served.baseUrl);
  await scrollBy(page, await topOf(page, "p50"));
  const before = await topOf(page, "p50");
  await page.keyboard.press("?");
  await expect(page.locator("dialog:modal")).toBeVisible();
  const added = times(9, (n) => `<p>Added ${n} above.</p>`);
  await served.publish(
    2,
    leafPage("A page behind a dialog", added + words, { head }),
    "Added words above.",
  );
  await waitForRevision(page, 2);
  await expect(page.locator("dialog:modal")).toBeVisible();
  expect(Math.abs((await topOf(page, "p50")) - before)).toBeLessThanOrEqual(1);
});

for (const [shows, filling] of [
  [
    "a figure",
    '<figure><svg width="600" height="2000"><rect width="600" height="2000"/></svg></figure>',
  ],
  ["blank space", '<div style="padding-top: 2000px"></div>'],
  [
    "a narrow card",
    '<div style="width: 40px; margin: 700px 230px 1300px"><p>Alone</p></div>',
  ],
] as const)
  test(`a reading in ${shows} measures no more on a longer page`, async ({
    page,
    serve,
  }) => {
    const calls: number[] = [];
    for (const length of [100, 400]) {
      const served = await serve(
        leafPage(
          "Paragraphs below",
          `<h1>Above</h1>${filling}` +
            times(length, (n) => `<p>Paragraph ${n} below the filling.</p>`),
        ),
      );
      await openPage(page, served.url);
      await scrollTo(page, 700);
      calls.push(await reading.call("callsRead", page));
    }
    expect(calls[1]).toEqual(calls[0]);
  });

const LINE = "A paragraph as wide as its column, with words enough to reach across it.";
for (const [shows, body, ids] of [
  [
    "a narrow card alone",
    '<div style="width: 340px; margin: 120px auto"><h1 id="title">Sign in</h1>' +
      '<p id="words">Use the address you gave us.</p></div>',
    ["title", "words"],
  ],
  [
    "a small table between paragraphs",
    `<p id="before">${LINE}</p><table>` +
      '<tr><th id="h1">Name</th><td id="d1">Small</td></tr>' +
      '<tr><th id="h2">Width</th><td id="d2">40 px</td></tr></table>' +
      `<p id="after">${LINE}</p>`,
    ["before", "h1", "d1", "h2", "d2", "after"],
  ],
  [
    "a wide table's narrow columns",
    '<table style="width: 1400px; table-layout: fixed"><tr>' +
      times(14, (n) => `<td id="c${n}">Col ${n}</td>`) +
      "</tr></table>",
    Array.from({ length: 14 }, (_, n) => `c${n}`),
  ],
  [
    "an icon and a number",
    '<svg id="icon" width="60" height="60" style="display: block; margin-left: 640px">' +
      '<circle cx="30" cy="30" r="28"/></svg>' +
      '<p id="number" style="width: 40px; margin: 90px 0 0 640px">4172</p>',
    ["icon", "number"],
  ],
] as const)
  test(
    `a page comment says ${shows} was on screen`,
    { tag: ["@firefox", "@webkit"] },
    async ({ page, serve }) => {
      const source = leafPage("Narrow things", body, {
        head: "<style>body { margin: 0 }</style>",
        layout: null,
      });
      const served = await serve(source);
      await openPage(page, served.url);
      await resized(page, 1500, 950);
      expect(await reading.call("sectionsInViewRead", page)).toEqual([...ids]);
    },
  );

test(
  "Back returns to the line in a narrow column a new version pushed down",
  { tag: ["@firefox", "@webkit"] },
  async ({ page, serve }) => {
    const column = (added: string) =>
      leafPage(
        "A narrow column",
        added +
          times(60, (n) => `<p id="p${n}">Paragraph ${n} of the narrow column.</p>`),
        {
          head: "<style>body { margin: 0 } main { width: 260px; margin: 0 40px }</style>",
          layout: null,
        },
      );
    const served = await serve(column(""));
    await openPage(page, served.baseUrl);
    await resized(page, 1500, 600);
    await scrollBy(page, (await topOf(page, "p30")) - 100);
    const before = await topOf(page, "p30");
    await page.goto("about:blank");
    await served.publish(
      2,
      column(times(9, (n) => `<p>Added ${n} above.</p>`)),
      "Added words above.",
    );
    await page.goBack();
    await waitUntilReady(page);
    await expect
      .poll(async () => Math.abs((await topOf(page, "p30")) - before))
      .toBeLessThanOrEqual(2);
  },
);

test("the edge holds the part of a tall picture it cuts", async ({ page, serve }) => {
  const picture = (id: string) =>
    `<svg id="${id}" viewBox="0 0 100 200" style="display:block;width:600px;height:1200px">` +
    '<rect width="100" height="200" fill="#ddd"/><text x="5" y="150">A label</text></svg>';
  const served = await serve(
    leafPage(
      "Tall pictures",
      `<div id="above"></div><figure>${picture("figured")}` +
        "<figcaption>What the picture shows.</figcaption></figure>" +
        `<p>${picture("inline")}</p><div style="height:2000px"></div>`,
      {
        head:
          "<style>html { overflow-anchor: none }" +
          " @media (width < 900px) { #above { height: 250px } }</style>",
      },
    ),
  );
  await openPage(page, served.url);
  for (const id of ["figured", "inline"]) {
    await resized(page, 1000, 700);
    await scrollSettled(page);
    await scrollBy(page, (await topOf(page, id)) + 300);
    await resized(page, 800, 700);
    await scrollSettled(page);
    expect(Math.abs((await topOf(page, id)) + 300), id).toBeLessThanOrEqual(2);
  }
});

test(
  "a reload keeps a line inside a wrapped paragraph",
  { tag: "@firefox" },
  async ({ page, serve }) => {
    const served = await serve(
      leafPage(
        "Long paragraphs",
        times(12, (n) => `<p id="p${n}">${sentences(n, 40)}</p>`),
      ),
    );
    await openPage(page, served.url);
    await resized(page, 390, 700);
    await scrollBy(page, (await topOf(page, "p6")) + 200);
    const before = await topOf(page, "p6");
    await page.reload();
    await waitUntilReady(page);
    await scrollSettled(page);
    expect(Math.abs((await topOf(page, "p6")) - before)).toBeLessThanOrEqual(1);
  },
);

test("a pointer beside the reading names the line at the edge", async ({
  page,
  serve,
}) => {
  const served = await serve(
    leafPage(
      "Beside the reading",
      "<style>.beside { position: absolute; left: 0; width: 150px }</style>" +
        '<div style="position: relative; padding-left: 200px">' +
        '<nav class="beside" style="top: 1500px">' +
        times(40, (n) => `<p>Route ${n} of the page.</p>`) +
        '</nav><p class="beside" style="top: 6500px">A note further down.</p>' +
        times(300, (n) => `<p id="p${n}">Paragraph ${n} of the page.</p>`) +
        "</div>",
    ),
  );
  await openPage(page, served.url);
  await resized(page, 1000, 700);
  const left = await page
    .locator(".beside")
    .first()
    .evaluate((node) => node.getBoundingClientRect().left);
  for (const top of [1800, 6000]) {
    await scrollTo(page, top);
    await page.mouse.click(left + 20, 550);
    await rendered(page);
    const { quote } = await reading.call("placeRead", page);
    expect(quote).toMatch(/^Paragraph /);
    const line = await page.getByText(String(quote), { exact: true }).boundingBox();
    expect(line?.y).toBeLessThan(150);
  }
});

test("a walk starts in the column the pointer is in", async ({ page, serve }) => {
  const served = await serve(
    leafPage(
      "Two columns",
      "<style>.pair { display: grid; grid-template-columns: 1fr 1fr }</style>" +
        '<div class="pair"><div><p id="left">Left words at the top.</p></div>' +
        '<div><p id="right" style="margin-top: 150px">Right words further down.</p>' +
        "</div></div>",
    ),
  );
  await openPage(page, served.url);
  await resized(page, 1000, 600);
  for (const side of ["right", "left"]) {
    await page.locator(`#${side}`).hover();
    await rendered(page);
    expect(await reading.call("blockRead", page)).toBe(side);
  }
});

/** The smaller type's lines start a little nearer the edge at some scrolls. */
test("a place stays in the reader's column beside one of smaller type", async ({
  page,
  serve,
}) => {
  const column = (side: string) =>
    times(40, (n) => `<p>${side} ${n} ${sentences(n, 6)}</p>`);
  const served = await serve(
    leafPage(
      "Two columns",
      "<style>.pair { display: grid; grid-template-columns: 1fr 1fr }" +
        " aside { font-size: 80% }</style>" +
        `<div class="pair"><div>${column("Left")}</div>` +
        `<aside>${column("Right")}</aside></div>`,
    ),
  );
  await openPage(page, served.url);
  await resized(page, 1000, 600);
  for (const [side, x] of [
    ["left", 300],
    ["right", 700],
  ] as const) {
    await page.mouse.move(x, 300);
    for (let top = 900; top < 1100; top += 25) {
      await scrollTo(page, top);
      const { quote } = await reading.call("placeRead", page);
      const sides = await page
        .locator("p", { hasText: String(quote).slice(0, 60) })
        .evaluateAll((all) =>
          all.map((p) => (p.closest("aside") ? "right" : "left") as string),
        );
      expect(sides, `at ${top}: ${quote}`).toContain(side);
    }
  }
});

test("a walk under a workspace's short title starts in its first pane", async ({
  page,
  serve,
}) => {
  const pane = (id: string) =>
    `<lf-pane id="${id}" label="${id}"><div class="scroll" id="${id}-body">` +
    `${times(60, () => "<p>Words of a long pane.</p>")}</div></lf-pane>`;
  const served = await serve(
    leafPage(
      "Two panes",
      "<style>#panes { display: grid; grid-template-columns: 1fr 1fr;" +
        " min-height: 0 } .scroll { overflow: auto; min-height: 0 }</style>" +
        '<header><h1 id="title">Desk</h1></header>' +
        `<div id="panes">${pane("first")}${pane("second")}</div>`,
      { layout: "workspace" },
    ),
  );
  await openPage(page, served.url);
  await resized(page, 1280, 800);
  await page.keyboard.press("j");
  await expect(page.locator("#first-body")).not.toHaveJSProperty("scrollTop", 0);
  await expect(page.locator("#second-body")).toHaveJSProperty("scrollTop", 0);
});

const READING_CONTROLS_PAGE = LONG_PAGE.replace(
  '<h1 id="t">',
  '<button id="first-control">First control</button><h1 id="t">',
).replace(
  "<p id='p41'>",
  '<p id="p41"><button id="next-control">Next reading control</button>',
);

const TWO_LINE_PATCH = `diff --git a/app.py b/app.py
--- a/app.py
+++ b/app.py
@@ -1,2 +1,2 @@
-a = 1
-b = 2
+a = 10
+b = 20
`;

const EXACT_ENDS_PAGE = leafPage(
  "Exact ends",
  "<h1>Exact ends</h1>" +
    '<p id="spaced">Tend · sandboxing keeps the runner apart from the host.</p>' +
    '<p id="marked"><em>Emphasis</em> and then the words after it carry on.</p>' +
    '<div style="height:1600px"></div>' +
    '<lf-group id="ask" label="Which route?"><h2>Which route?</h2>' +
    '<lf-options id="routes"><lf-option id="left">Left</lf-option>' +
    '<lf-option id="right">Right</lf-option></lf-options></lf-group>',
);

const ROUTED_PAGE = leafPage(
  "Routed by address",
  `
<h1 id="shown">Nothing yet</h1>
<p><a id="to-one" href="#one">One</a> <a id="to-lost" href="#lost">Lost</a>
<a id="to-astray" href="#astray">Astray</a></p>
<div style="height:1600px"></div>
<section id="one"><h2>One</h2></section>
<section id="two"><h2>Two</h2></section>
<section id="lost"><h2>Lost</h2></section>
<section id="astray"><h2>Astray</h2></section>
`,
  {
    head: `<script>
window.heard = [];
const elsewhere = { "#lost": "first", "#astray": "one" };
addEventListener("hashchange", (event) => {
  const { hash } = new URL(event.newURL);
  heard.push(\`\${new URL(event.oldURL).hash} \${hash}\`);
  if (hash in elsewhere) return void (location.hash = elsewhere[hash]);
  const [shown, view] = [document.querySelector("#shown"), hash || "Nothing yet"];
  if (shown.textContent !== view) shown.textContent = view;
});
</script>`,
  },
);

const TARGET_PAGE = leafPage(
  "Popups in CSS",
  `
<header style="position:sticky;top:0;height:80px;background:white">Head</header>
<p><a id="to-login" href="#login">Log in</a> <a id="to-help" href="#help">Help</a>
<a id="to-section" href="#section">Section</a></p>
<div id="login" class="popup"><p>Log in here</p><a id="close" href="#">Close</a></div>
<div id="help" class="popup"><p>Help is here</p></div>
<div style="height:1600px"></div>
<section id="section" tabindex="-1"><h2>Section</h2></section>
<div style="height:1600px"></div>
`,
  {
    head: `<style>.popup { display: none; } .popup:target { display: block; }
#section:target h2 { text-decoration: underline; }</style>`,
  },
);

const QUEUE_PAGE = leafPage(
  "Queue",
  `
<h1>Queue</h1>
<p><a id="to-first" href="#first">First</a></p>
<details name="queue" id="first"><summary>First</summary>
<p><a id="to-second" href="#second">Second</a></p></details>
<details name="queue" id="second"><summary>Second</summary><div style="height:1600px"></div>
<p><a id="to-end" href="#end">End</a></p></details>
<div style="height:1600px"></div><p id="end">The end.</p><div style="height:1600px"></div>
`,
);

const LINK_IN_REACH = leafPage(
  "Link in reach",
  `
<h1>Link in reach</h1>
<nav style="position:sticky;top:0"><a id="to-end" href="#end">End</a></nav>
<div style="height:5000px"></div>
<section id="end"><h2>End</h2><div style="height:1600px"></div></section>
`,
);

const LINKS_BY_A_PANEL = leafPage(
  "Links by a panel",
  `
<h1>Links by a panel</h1>
<p><a id="above" href="#end">End</a></p>
<div style="height:300px"></div>
<div id="panel" tabindex="0"><p>The panel starts.</p><div style="height:1200px"></div>
<p><a id="inside" href="#end">End</a></p><div style="height:3000px"></div>
<h2 id="end">End</h2><div style="height:1600px"></div></div>
`,
);

const FOCUSES_ITS_TARGET = leafPage(
  "Focuses its target",
  `
<h1>Focuses its target</h1>
<section id="one" tabindex="-1"><h2>One</h2><p><a id="to-two" href="#two">Two</a></p></section>
<div style="height:1600px"></div>
<section id="two" tabindex="-1"><h2>Two</h2></section>
`,
  {
    head: `<script>
addEventListener("hashchange", () => document.querySelector(location.hash).focus());
</script>`,
  },
);

const NAMES_ITS_PLACE = leafPage(
  "Names its place",
  `
<h1>Report</h1>
<p><button id="push" onclick="history.pushState(null, '', '#far')">Push</button>
<button id="replace" onclick="history.replaceState(null, '', '#also')">Replace</button>
<button id="keep" onclick="history.replaceState({ read: 1 }, '', location.href)">Keep</button>
<a id="follow" href="#also">Also far</a></p>
<div style="height:3000px"></div>
<section id="far"><h2>Far</h2></section>
<details id="fold"><summary>More</summary><section id="also"><h2>Also far</h2></section></details>
`,
);

const UNNAMED_PROSE = `
<h1>Unnamed prose</h1>
<div><p>The passage without a name carries the words to select and more after them.</p></div>
<div style="height:1600px"></div>
<lf-group id="ask" label="Which route?"><h2>Which route?</h2>
<lf-options id="routes"><lf-option id="left">Left</lf-option>
<lf-option id="right">Right</lf-option></lf-options></lf-group>
`;

const ITEMS_FILES = pageWidgets(
  {
    "lf-items": {
      description: "Items drawn one at a time, each part addressed by item/part.",
      attributes: { properties: {}, required: ["id"] },
      content: "empty",
      example: '<lf-items id="items"></lf-items>',
    },
    "lf-item-link": {
      description: "A button that travels to one part of the items it refers to.",
      attributes: {
        properties: {
          for: { type: "string" },
          key: { type: "string", minLength: 1 },
        },
        required: ["id", "for", "key"],
      },
      content: "empty",
      refers: { for: {} },
      example: '<lf-item-link id="jump" for="items" key="a/1"></lf-item-link>',
    },
  },
  {
    "lf-items.js": widgetFixture("reveal-items.js"),
    "lf-item-link.js": widgetFixture("item-link.js"),
  },
);

const ARRIVAL_HOLD_FILES = pageWidgets(
  {
    "lf-arrival-hold": {
      description: "A widget whose deferred work waits for the page.",
      attributes: { properties: {}, required: ["id"] },
      content: "empty",
      example: '<lf-arrival-hold id="example"></lf-arrival-hold>',
    },
  },
  { "lf-arrival-hold.js": widgetFixture("arrival-hold.js") },
);

const RESTORE_SELECTION_PAGE = leafPage(
  "restore selection",
  `
<h1>Selected words</h1>
<section id="passages">
  <details id="selected-details" open><summary>The selected passage</summary>
    <p id="remembered">The amber passage keeps <strong>its own identity</strong>.</p>
  </details>
  <p id="other">The violet passage belongs to another subject.</p>
</section>
<textarea id="native" aria-label="Native editor">Editor words</textarea>
<div style="height: 1400px"></div><p id="away">Another reading place.</p>
<a id="away-link" href="#remembered">Back to the passage</a>
`,
);

const ALIGN_CURRENT_PAGE = leafPage(
  "Align the current item",
  '<h1>Keep the same reading place</h1><div style="height:700px"></div>' +
    '<lf-group id="align-ask" label="Which plan should we keep?"><h2 id="align-ask-h">Which plan should we keep?</h2>' +
    '<lf-options id="align-options"><lf-option id="align-yes">Yes</lf-option>' +
    '<lf-option id="align-no">No</lf-option></lf-options></lf-group>' +
    '<h2 id="align-heading" tabindex="0">The current heading</h2>' +
    '<p id="remembered">The amber passage keeps <strong>its own identity</strong>.</p>' +
    '<textarea id="native" aria-label="Native editor">Editor words</textarea>' +
    '<a href="#align-heading">A Go-to destination</a><div style="height:1400px"></div>',
);

const ALIGN_ROW = "command:reading.align.top";

const DIFF_PAGE = leafPage(
  "diff",
  `
<h1 id="t">Diff</h1>
<lf-diff id="patch"><pre>
diff --git a/gateway/limits.py b/gateway/limits.py
--- a/gateway/limits.py
+++ b/gateway/limits.py
@@ -38,2 +38,3 @@ class Limiter:
     def bucket_key(self, request):
-        return request.remote_addr
\\ No newline at end of file
+        if request.token:
+            return f"tok:{request.token.id}"
diff --git a/gateway/config.yaml b/gateway/config.yaml
--- a/gateway/config.yaml
+++ b/gateway/config.yaml
@@ -4,2 +4,2 @@ ratelimit:
-  burst: 20
+  burst: 40
   window: 60
diff --git a/deploy/Dockerfile b/deploy/Dockerfile
--- a/deploy/Dockerfile
+++ b/deploy/Dockerfile
@@ -9 +9 @@ COPY gateway /srv/gateway
-RUN pip install -r requirements.txt
+RUN pip install --no-cache-dir -r requirements.txt
</pre></lf-diff>
`,
);

const allChipCodes = (page: Page) =>
  page
    .locator(CHIPS)
    .evaluateAll((nodes) =>
      nodes.map((n) => (n as HTMLElement).dataset["lfHintCode"] ?? ""),
    );

const readEntry = (page: Page) =>
  page.evaluate(() => ({
    length: history.length,
    key: navigation.currentEntry?.key ?? null,
    url: location.href,
    scroll: scrollY,
  }));

async function rememberSelection(
  page: Page,
  scrollDelta: number,
  includeActive = false,
): Promise<void> {
  await page.evaluate(
    ([dy, withActive]: readonly [number, boolean]) => {
      const sel = getSelection()!;
      (window as Window & { beforeAlign?: unknown[] }).beforeAlign = [
        sel.anchorNode,
        sel.anchorOffset,
        sel.focusNode,
        sel.focusOffset,
        ...(withActive ? [document.activeElement] : []),
      ];
      window.scrollBy(0, dy);
    },
    [scrollDelta, includeActive] as const,
  );
}

async function expectSelectionKept(page: Page, includeActive = false): Promise<void> {
  expect(
    await page.evaluate((withActive: boolean) => {
      const sel = getSelection()!;
      const before = (window as Window & { beforeAlign?: unknown[] }).beforeAlign!;
      return [
        sel.anchorNode,
        sel.anchorOffset,
        sel.focusNode,
        sel.focusOffset,
        ...(withActive ? [document.activeElement] : []),
      ].every((v, i) => v === before[i]);
    }, includeActive),
  ).toBe(true);
}

async function expectAligned(
  page: Page,
  target: string,
  scroller: string | null = null,
  exactMargin = true,
): Promise<void> {
  await reading.waitFor("aligned", page, [target, scroller, exactMargin], {
    polling: PROBE_POLL_MS,
  });
}

async function expectBackwardSelection(page: Page): Promise<void> {
  expect(
    await page.evaluate(() => {
      const sel = getSelection()!;
      const probe = document.createRange();
      probe.setStart(sel.anchorNode!, sel.anchorOffset);
      return probe.compareBoundaryPoints(Range.START_TO_START, sel.getRangeAt(0)) > 0;
    }),
  ).toBe(true);
}

async function selectRememberedBackwards(page: Page): Promise<void> {
  const box = await page.locator("#remembered").evaluate((node) => {
    const range = document.createRange();
    range.selectNodeContents(node);
    const rect = range.getBoundingClientRect();
    return { left: rect.left, right: rect.right, y: rect.top + rect.height / 2 };
  });
  await select(page, [box.right - 1, box.y], [box.left, box.y]);
  await expect(page.locator(".lf-anchored-comment-box")).toBeVisible();
  await page.waitForFunction(
    () => getSelection()?.toString() === "The amber passage keeps its own identity.",
  );
  await expectBackwardSelection(page);
}

test.describe("history, landmarks, alignment, and remembered selection", () => {
  test.use({ watchShifts: false });

  test("restoring a reading start paints its continuation before the frame", async ({
    page,
    serve,
  }) => {
    const html = leafPage(
      "Restore reading",
      '<lf-pane id="reading-pane" label="Reading">' +
        '<div id="reading" style="height:200px;overflow:auto">' +
        '<div style="height:1200px">Reading to restore</div></div></lf-pane>',
    );
    await openPage(page, (await serve(html)).url);
    const box = page.locator("#reading");
    await expect(box).toHaveAttribute("data-lf-more-below", "");
    await reading.call("scrollAwayFrom", box);
    await expect(box).not.toHaveAttribute("data-lf-more-below", "");
    expect(await reading.call("restoreAsTheBoxResizes", page)).toEqual({
      top: 0,
      more: true,
    });
  });

  test("a dialog popover exposes its reading region only while open", async ({
    page,
    serve,
  }) => {
    const html = leafPage(
      "Dialog popover region",
      '<dialog id="pop" popover><lf-pane id="pop-pane" label="Items">' +
        '<div id="pop-list" style="height:100px;overflow-y:auto">' +
        '<div style="height:600px">Items</div></div></lf-pane></dialog>',
    );
    await openPage(page, (await serve(html)).url);
    const body = page.locator("#pop-list");

    const read = async () => {
      const r = await readingRegions.call("readingOf", body);
      return { behavior: r.behavior, scroller: r.scroller, listed: r.listed };
    };
    const closed = { behavior: "flow", scroller: "page", listed: false };
    expect(await read()).toEqual(closed);
    await page.evaluate(() =>
      (document.getElementById("pop") as HTMLElement).showPopover(),
    );
    expect(await read()).toEqual({
      behavior: "bounded",
      scroller: "own",
      listed: true,
    });
    await page.evaluate(() =>
      (document.getElementById("pop") as HTMLElement).hidePopover(),
    );
    expect(await read()).toEqual(closed);
  });

  test("page map cancellation returns to its opener without moving the reading", async ({
    page,
    serve,
  }) => {
    const html = leafPage(
      "Map return",
      '<div style="height:900px"></div><button id="reading-control">Reading control</button>' +
        '<div style="height:900px"></div>' +
        '<div id="reading" style="height:350px;overflow:auto">' +
        '<div style="height:900px"></div><button id="nested-control">Nested control</button>' +
        '<div style="height:900px"></div></div>',
    );
    await openPage(page, (await serve(html)).url);
    const readScroll = () =>
      page.evaluate(() => ({
        page: document.scrollingElement!.scrollTop,
        nested: document.querySelector<HTMLElement>("#reading")!.scrollTop,
      }));

    for (const [id, route] of [
      ["reading-control", "Close"],
      ["nested-control", "Escape"],
    ] as const) {
      await test.step(`${id} via ${route}`, async () => {
        const opener = page.locator(`#${id}`);
        await opener.focus();
        await opener.scrollIntoViewIfNeeded();
        const before = await readScroll();
        await page.keyboard.press("g");
        await page.keyboard.press("Shift+p");
        const sheet = page.getByRole("dialog", { name: "Page Map", exact: true });
        await expect(sheet).toBeVisible();
        if (route === "Escape") {
          await page.keyboard.press("Escape");
        } else {
          await sheet.getByRole("button", { name: "Close Page Map" }).click();
        }
        await expect(sheet).toBeHidden();
        await expect(opener).toBeFocused();
        expect(await readScroll()).toEqual(before);
      });
    }
  });

  test("followed links focus SVG shapes and tint only what they land on", async ({
    page,
    serve,
  }) => {
    const prose = Array.from(
      { length: 12 },
      (_, i) => `<p id='p${i}'>Paragraph ${i}. ${"Filler. ".repeat(40)}</p>`,
    ).join("");
    const html = leafPage(
      "Links and arrivals",
      `<h1>Links and arrivals</h1>
<p><a id="to-shape" href="#loop">See the loop</a>, the <a id="to-finding" href="#p7">finding</a>, under <a id="to-results" href="#results">its results</a>.</p>
<svg role="img" aria-label="A loop beside a line" viewBox="0 0 200 80" width="200">
  <circle id="loop" cx="40" cy="40" r="30" fill="none" stroke="currentColor"></circle>
  <line x1="90" y1="40" x2="190" y2="40" stroke="currentColor"></line>
</svg>
<section id="results"><h2 id="results-h">Results</h2>${prose}</section>`,
    );
    await openPage(page, (await serve(html)).url);

    await test.step("a link to a shape in an authored picture focuses it", async () => {
      await page.locator("#to-shape").click();
      await expect(page.locator("#loop")).toBeFocused();
      await page.goBack();
    });

    await test.step("a followed link tints its paragraph and a section link tints only its heading", async () => {
      const waitTinted = (id: string) =>
        page.waitForFunction(
          (elId: string) =>
            document
              .getElementById(elId)!
              .getAnimations()
              .some((played) =>
                (played.effect as KeyframeEffect)
                  .getKeyframes()
                  .some((frame) => "backgroundColor" in frame),
              ),
          id,
        );
      await page.locator("#to-finding").click();
      await expect(page.locator("#p7")).toBeFocused();
      await waitTinted("p7");
      await page.goBack();
      await page.locator("#to-results").click();
      await waitTinted("results-h");
      expect(
        await page.evaluate(() =>
          document
            .getElementById("results")!
            .getAnimations()
            .some((played) =>
              (played.effect as KeyframeEffect)
                .getKeyframes()
                .some((frame) => "backgroundColor" in frame),
            ),
        ),
      ).toBe(false);
    });
  });

  test("history returns the working place as well as the viewport", async ({
    page,
    serve,
  }) => {
    const html = leafPage(
      "Return to the source",
      `
<h1>Return to the source</h1>
<section id="source" style="min-height:900px">
  <h2>Source</h2><a id="reference" href="#destination">Read the destination</a>
</section>
<section id="middle" style="min-height:900px"><h2>Middle</h2></section>
<section id="destination" style="min-height:900px"><h2>Destination</h2></section>
`,
    );
    await openPage(page, (await serve(html)).url);
    await page.locator("#reference").click();
    await expect(page.locator("#destination")).toBeFocused();
    await scrollSettled(page);
    await page.goBack();
    await expect(page.locator("#reference")).toBeFocused();
    await page.waitForFunction(() => scrollY < 100);
    await page.goForward();
    await expect(page.locator("#destination")).toBeFocused();
    await page.goBack();
    await expect(page.locator("#reference")).toBeFocused();
    await page.keyboard.press("c");
    await expect(page.locator(".lf-response-control")).toHaveAttribute(
      "aria-label",
      "Comment on a · Read the destination",
    );
  });

  test(
    "back after a reload returns to the place the entry left",
    { tag: "@firefox" },
    async ({ page, serve }) => {
      const html = leafPage(
        "Return across a reload",
        "<h1>Return across a reload</h1>" +
          times(
            40,
            (n) =>
              `<p>Reading paragraph ${n} carries on long enough to name a place.</p>`,
          ) +
          '<p><a id="reference" href="#destination">Read the destination</a></p>' +
          times(60, (n) => `<p>Middle paragraph ${n}.</p>`) +
          '<section id="destination" style="min-height:900px"><h2>Destination</h2></section>',
      );
      await openPage(page, (await serve(html)).url);
      await page.locator("#reference").scrollIntoViewIfNeeded();
      await page.evaluate(() => window.scrollBy({ top: 120, behavior: "instant" }));
      await scrollSettled(page);
      const readTo = await page.evaluate(() => scrollY);
      await page.locator("#reference").click();
      await expect(page.locator("#destination")).toBeFocused();
      await scrollSettled(page);
      await page.reload();
      await waitUntilReady(page);
      await page.goBack();
      await expect(page.locator("#reference")).toBeFocused();
      await page.waitForFunction((top: number) => Math.abs(scrollY - top) <= 2, readTo);
    },
  );

  for (const walk of ["first t", "t between seats", "q between asks"] as const) {
    test(`a walk to a stop already on screen is a back step (${walk})`, async ({
      page,
      serve,
    }) => {
      const body =
        walk === "first t"
          ? "<p id=a>The first passage.</p><p id=b>The second passage.</p>"
          : walk === "t between seats"
            ? '<lf-diff id="patch" source="review-patch"></lf-diff>'
            : ([1, 2] as const)
                .map(
                  (n) =>
                    `<lf-group id="ask-${n}" label="Which route?"><h2>Which route?</h2>` +
                    `<lf-options id="routes-${n}"><lf-option id="left-${n}">Left</lf-option>` +
                    `<lf-option id="right-${n}">Right</lf-option></lf-options></lf-group>`,
                )
                .join("");
      const served = await serve(
        leafPage("Stops on screen", `<h1>Stops</h1>${body}`),
        walk === "first t"
          ? {
              events: [
                {
                  kind: "comment",
                  author: "user",
                  revision: 1,
                  text: "First.",
                  anchor: { element: "a", quote: "first passage" },
                },
                {
                  kind: "comment",
                  author: "user",
                  revision: 1,
                  text: "Second.",
                  anchor: { element: "b", quote: "second passage" },
                },
              ],
            }
          : undefined,
      );
      if (walk === "t between seats") {
        await served.setData("review-patch", TWO_LINE_PATCH);
        for (const words of ["a = 10", "b = 20"] as const) {
          appendComment(served, `About ${words}.`, {
            anchor: {
              element: "patch",
              datum: lineKey("app.py", "new", words),
              source: "review-patch",
              data_revision: 1,
            },
          });
        }
      }
      await openPage(page, served.url);
      const key = walk === "q between asks" ? "q" : "t";
      const scope = walk === "t between seats" ? "lf-diff" : ".lf-margin-preview";
      const threads = (await served.readEvents())
        .filter((e) => e.kind === "comment")
        .map((e) => String(e["id"]));
      const stops =
        key === "q"
          ? [page.locator("#ask-1"), page.locator("#ask-2")]
          : threads.map((thread) =>
              page.locator(`${scope} .lf-page-thread[data-lf-thread="${thread}"]`),
            );

      const entries = await page.evaluate(() => history.length);
      const loaded = await page.evaluate(() => navigation.currentEntry?.index);
      await page.keyboard.press(key);
      await expect(stops[0]!).toBeFocused();
      expect(await page.evaluate(() => history.length)).toBe(entries + 1);
      if (walk === "first t") {
        await waitNavIdle(page);
        await page.goBack();
        await expect(page.locator(".lf-margin-preview")).toBeHidden();
        expect(await page.evaluate(() => navigation.currentEntry?.index)).toBe(loaded);
        return;
      }
      await page.keyboard.press(key);
      await expect(stops[1]!).toBeFocused();
      expect(await page.evaluate(() => history.length)).toBe(entries + 2);
      await waitNavIdle(page);
      await page.goBack();
      await expect(stops[0]!).toBeFocused();
    });
  }

  test("history returns only a visible caret", async ({ page, serve }) => {
    const html = leafPage(
      "Return to prose",
      `
<h1>Return to prose</h1>
<details id="source-fold" open><summary>The source</summary>
<p id="source">Read this source passage before the question.</p></details>
<div style="height:1600px"></div>
<lf-group id="question" label="Where should we build?"><h2 id="question-h">Where should we build?</h2>
<lf-options id="places"><lf-option id="here">Here</lf-option>
<lf-option id="there">There</lf-option></lf-options></lf-group>
`,
    );
    await openPage(page, (await serve(html)).url);
    const readCaret = () =>
      page.evaluate(() => {
        const s = getSelection();
        return s?.focusNode
          ? { at: s.focusNode.parentElement?.id ?? null, offset: s.focusOffset }
          : null;
      });

    for (const closeSource of [false, true] as const) {
      await test.step(
        closeSource ? "disclosure closed" : "disclosure open",
        async () => {
          await page.locator("#source").click();
          const before = await readCaret();
          expect(before?.at).toBe("source");
          await page.keyboard.press("q");
          await expect(page.locator("#question")).toBeFocused();
          if (closeSource) {
            await page.locator("#source-fold > summary").click();
          }
          await page.goBack();
          await page.waitForFunction(() => document.activeElement === document.body);
          expect(await readCaret()).toEqual(closeSource ? null : before);
        },
      );
    }
  });

  test(
    "history returns exact caret ends and selections with trailing space",
    { tag: "@firefox" },
    async ({ page, serve }) => {
      await openPage(page, (await serve(EXACT_ENDS_PAGE)).url);

      const caretOffset = (block: string) =>
        page.evaluate((id: string) => {
          const s = getSelection();
          if (!s?.rangeCount || !s.isCollapsed) return null;
          const el = document.getElementById(id)!;
          if (!el.contains(s.focusNode)) return null;
          const r = document.createRange();
          r.setStart(el, 0);
          r.setEnd(s.focusNode!, s.focusOffset);
          return r.toString().length;
        }, block);

      for (const [block, expected] of [
        ["spaced", 4],
        ["marked", 8],
      ] as const) {
        await test.step(`caret in ${block}`, async () => {
          await page.evaluate((id: string) => {
            const at = document.getElementById(id)!;
            if (id === "spaced") getSelection()!.collapse(at.firstChild!, 4);
            else getSelection()!.collapse(at, 1);
          }, block);
          expect(await caretOffset(block)).toBe(expected);
          await page.keyboard.press("q");
          await expect(page.locator("#ask")).toBeFocused();
          await waitNavIdle(page);
          await page.goBack();
          // `q` left the caret standing, so only focus says that the return is done.
          await expect(page.locator("#ask")).not.toBeFocused();
          await waitNavIdle(page);
          expect(await caretOffset(block)).toBe(expected);
        });
      }

      await test.step("selection with trailing space", async () => {
        await page.evaluate(() => {
          const text = document.getElementById("spaced")!.firstChild as Text;
          const at = text.data.indexOf("keeps");
          getSelection()!.setBaseAndExtent(text, at, text, at + "keeps the ".length);
        });
        expect(await page.evaluate(() => getSelection()?.toString())).toBe(
          "keeps the ",
        );
        await page.keyboard.press("q");
        await expect(page.locator("#ask")).toBeFocused();
        await waitNavIdle(page);
        await page.goBack();
        await page.waitForFunction(() => getSelection()?.toString() === "keeps the ");
      });
    },
  );

  test(
    "a page that routes by its address hears every step",
    { tag: ["@firefox", "@webkit"] },
    async ({ page, serve }) => {
      const served = await serve(ROUTED_PAGE);
      await openPage(page, served.baseUrl);

      const steps: readonly [() => Promise<unknown>, readonly string[], string][] = [
        [() => page.locator("#to-one").click(), [" #one"], "#one"],
        [() => page.locator("#to-one").click(), [], "#one"],
        [
          () =>
            page.evaluate(() => {
              location.hash = "two";
              (window as unknown as { heard: string[] }).heard.push(
                "the script goes on",
              );
            }),
          ["the script goes on", "#one #two"],
          "#two",
        ],
        [() => page.goBack(), ["#two #one"], "#one"],
        [() => page.goBack(), ["#one "], "Nothing yet"],
        [() => page.goForward(), [" #one"], "#one"],
        [() => page.goForward(), ["#one #two"], "#two"],
        [
          () => page.locator("#to-astray").click(),
          ["#two #astray", "#astray #one"],
          "#one",
        ],
        [() => page.goBack(), ["#one #astray", "#astray #one"], "#one"],
        [() => page.goBack(), ["#one #astray", "#astray #one"], "#one"],
        [
          async () => {
            await page.evaluate(() => history.pushState(null, "", "#two"));
            await page.locator("#to-lost").click();
          },
          ["#two #lost", "#lost #first"],
          "#first",
        ],
        [() => page.goBack(), ["#first #lost", "#lost #first"], "#first"],
        [() => page.goBack(), ["#first #lost", "#lost #first"], "#first"],
      ];

      for (const [step, expectedHeard, expectedShown] of steps) {
        await step();
        await page.waitForFunction(
          (count: number) =>
            (window as unknown as { heard: string[] }).heard.length >= count,
          expectedHeard.length,
        );
        await waitNavIdle(page);
        expect(
          await page.evaluate(() =>
            (window as unknown as { heard: string[] }).heard.splice(0),
          ),
        ).toEqual([...expectedHeard]);
        await expect(page.locator("#shown")).toHaveText(expectedShown);
      }
      await rendered(page);
      await expect(page.locator("#lost")).not.toBeFocused();
    },
  );

  test(
    "a followed link moves the page's target",
    { tag: ["@firefox", "@webkit"] },
    async ({ browser, browserName, page, serve }) => {
      const served = await serve(TARGET_PAGE);
      const fresh = await openPage(await browser.newPage(), `${served.baseUrl}#login`);
      await expect(fresh.locator("#login")).toBeVisible();

      await openPage(page, served.baseUrl);
      const login = page.locator("#login");
      const help = page.locator("#help");
      const section = page.locator("#section");

      await page.locator("#to-login").click();
      await expect(login).toBeVisible();
      await page.locator("#to-help").click();
      await expect(help).toBeVisible();
      await expect(login).toBeHidden();
      await page.goBack();
      await page.waitForURL(/#login$/);
      await waitNavIdle(page);
      await rendered(page);
      expect(await page.evaluate(() => scrollY)).toBeLessThan(200);
      if (browserName !== "chromium") {
        await expect(login).toBeVisible();
        await expect(help).toBeHidden();
      }
      await page.locator("#to-login").click();
      await expect(login).toBeVisible();
      await page.locator("#close").click();
      await expect(login).toBeHidden();

      await page.locator("#to-section").click();
      await expect(section).toBeFocused();
      await expect(section.locator("h2")).toHaveCSS(
        "text-decoration-line",
        "underline",
      );
      await scrollSettled(page);
      await rendered(page);
      expect((await section.boundingBox())!.y).toBeGreaterThanOrEqual(80);
    },
  );

  test(
    "back to a popup returns to the place read with it open",
    { tag: ["@firefox", "@webkit"] },
    async ({ page, serve }) => {
      const served = await serve(TARGET_PAGE);
      await openPage(page, served.baseUrl);
      await page.locator("#to-login").click();
      await expect(page.locator("#login")).toBeVisible();
      await rendered(page);
      await scrollSettled(page);
      await page.evaluate(() => window.scrollTo(0, 900));
      await page
        .locator("#to-section")
        .evaluate((link) => (link as HTMLElement).click());
      await expect(page.locator("#section")).toBeFocused();
      await scrollSettled(page);
      expect(await page.evaluate(() => scrollY)).toBeGreaterThan(1300);
      await page.goBack();
      await page.waitForURL(/#login$/);
      await waitNavIdle(page);
      await rendered(page);
      expect(Math.abs((await page.evaluate(() => scrollY)) - 900)).toBeLessThan(200);
    },
  );

  test(
    "a link the page cancels lands nothing",
    { tag: ["@firefox", "@webkit"] },
    async ({ page, serve }) => {
      const served = await serve(TARGET_PAGE);
      await openPage(page, `${served.baseUrl}#section`);
      await page.evaluate(() => {
        navigation.addEventListener("navigate", (event) => {
          if (event.sourceElement?.id === "to-section") event.preventDefault();
        });
      });
      await scrollSettled(page);
      await page.evaluate(() => window.scrollTo(0, 0));
      await page.locator("#to-section").click();
      await rendered(page);
      expect(await page.evaluate(() => scrollY)).toBe(0);

      const helpLink = page.locator("#to-help");
      await helpLink.focus();
      await helpLink.press("Enter");
      await expect(page.locator("#help")).toBeVisible();
      await page.locator("#to-section").click();
      await rendered(page);
      await page.goBack();
      await page.waitForURL(/#section$/);
      await waitNavIdle(page);
      await rendered(page);
      await expect(helpLink).toBeFocused();
    },
  );

  test(
    "links the page handles itself land nothing later",
    { tag: ["@firefox", "@webkit"] },
    async ({ page, serve }) => {
      const served = await serve(TARGET_PAGE);
      await openPage(page, served.baseUrl);
      await page.evaluate(() => {
        navigation.addEventListener("navigate", (event) => {
          if (event.sourceElement) event.intercept({ handler() {} });
        });
      });
      await page.locator("#to-section").click();
      await page.waitForFunction(() => location.hash === "#section");
      await rendered(page);
      await page.locator("#to-help").click();
      await page.waitForFunction(() => location.hash === "#help");
      await rendered(page);
      await page.evaluate(() => window.scrollTo(0, 0));
      await page.goBack();
      await page.waitForFunction(() => location.hash === "#section");
      await waitNavIdle(page);
      await rendered(page);
      await scrollSettled(page);
      await expect(page.locator("#section")).not.toBeFocused();
      expect(await page.evaluate(() => scrollY)).toBeLessThan(200);
    },
  );

  test(
    "back opens the disclosure its address names and keeps one the reader left open",
    { tag: ["@firefox", "@webkit"] },
    async ({ page, serve }) => {
      const served = await serve(QUEUE_PAGE);

      await test.step("Back and Forward toggle mutually exclusive disclosures by address", async () => {
        await openPage(page, served.baseUrl);
        const first = page.locator("#first");
        const second = page.locator("#second");
        await page.locator("#to-first").click();
        await expect(first).toHaveAttribute("open", "");
        await page.locator("#to-second").click();
        await expect(second).toHaveAttribute("open", "");
        await expect(first).not.toHaveAttribute("open", "");
        await page.goBack();
        await expect(first).toHaveAttribute("open", "");
        await page.goForward();
        await expect(second).toHaveAttribute("open", "");
      });

      await test.step("Back keeps a disclosure the reader opened over the address's own", async () => {
        await openPage(page, served.baseUrl);
        await page.locator("#to-first").click();
        await expect(page.locator("#first")).toHaveAttribute("open", "");
        await page.locator("#second > summary").click();
        const link = page.locator("#to-end");
        await link.click();
        await expect(page.locator("#end")).toBeInViewport();
        await page.goBack();
        await expect(link).toBeInViewport();
        await waitNavIdle(page);
        await expect(link).toBeInViewport();
        await expect(page.locator("#second")).toHaveAttribute("open", "");
      });
    },
  );

  test(
    "back from a link returns to where the user was reading",
    { tag: "@webkit" },
    async ({ page, serve }) => {
      const served = await serve(LINK_IN_REACH);
      await openPage(page, served.baseUrl);
      for (const readTo of [0, 200, 3000] as const) {
        await test.step(`readTo=${readTo}`, async () => {
          await page.evaluate((top: number) => window.scrollTo(0, top), readTo);
          await scrollSettled(page);
          const box = (await page.locator("#to-end").boundingBox())!;
          await page.mouse.click(box.x + box.width / 2, box.y + box.height / 2);
          await expect(page.locator("#end h2")).toBeInViewport();
          await waitNavIdle(page);
          await page.goBack();
          await page.waitForFunction(
            (top: number) =>
              navigation.transition === null && Math.abs(scrollY - top) <= 2,
            readTo,
          );
        });
      }
    },
  );

  test(
    "back returns past a place that takes focus",
    { tag: ["@firefox", "@webkit"] },
    async ({ browser, serve }) => {
      const served = await serve(LINKS_BY_A_PANEL);
      for (const focused of [true, false] as const) {
        for (const [link, readTo] of [
          ["above", 20],
          ["inside", 1300],
        ] as const) {
          await test.step(`focused=${focused} link=${link}`, async () => {
            const page = await openPage(
              await browser.newPage(),
              `${served.baseUrl}#panel`,
            );
            await page.evaluate((top: number) => window.scrollTo(0, top), readTo);
            await scrollSettled(page);
            const pressed = page.locator(`#${link}`);
            if (!focused) {
              await pressed.evaluate((a) =>
                a.addEventListener("mousedown", (e) => e.preventDefault()),
              );
              await page.evaluate(() =>
                (document.activeElement as HTMLElement | null)?.blur(),
              );
            }
            await pressed.evaluate((a) =>
              a.addEventListener("click", () => {
                (window as Window & { held?: Element | null }).held =
                  document.activeElement;
              }),
            );
            const box = (await pressed.boundingBox())!;
            await page.mouse.click(box.x + box.width / 2, box.y + box.height / 2);
            await expect(page.locator("#end")).toBeInViewport();
            await waitNavIdle(page);
            await page.goBack();
            await page.waitForFunction(
              () => navigation.transition === null && location.hash === "#panel",
            );
            await rendered(page);
            await scrollSettled(page);
            expect(
              Math.abs((await page.evaluate(() => scrollY)) - readTo),
            ).toBeLessThanOrEqual(2);
            await page.waitForFunction(
              () =>
                document.activeElement ===
                (window as Window & { held?: Element | null }).held,
            );
          });
        }
      }
    },
  );

  test(
    "back leaves focus where the page moved it",
    { tag: "@firefox" },
    async ({ page, serve }) => {
      const served = await serve(FOCUSES_ITS_TARGET);
      await openPage(page, `${served.baseUrl}#one`);
      await page.locator("#to-two").click();
      await expect(page.locator("#two")).toBeFocused();
      await waitNavIdle(page);
      await page.goBack();
      await page.waitForFunction(
        () => navigation.transition === null && location.hash === "#one",
      );
      await rendered(page);
      await expect(page.locator("#one")).toBeFocused();
    },
  );

  test(
    "a page's own history writes leave the reader in place",
    { tag: ["@firefox", "@webkit"] },
    async ({ page, serve }) => {
      const served = await serve(NAMES_ITS_PLACE);
      await openPage(page, served.baseUrl);
      for (const [press, address] of [
        ["#push", "#far"],
        ["#replace", "#also"],
        ["#keep", "#also"],
      ] as const) {
        await page.locator(press).click();
        await waitNavIdle(page);
        expect(await page.evaluate(() => [location.hash, scrollY])).toEqual([
          address,
          0,
        ]);
      }
      await page.locator("#follow").click();
      await expect(page.locator("#also")).toBeFocused();
    },
  );

  test("history returns a selection in unnamed prose across a revision", async ({
    page,
    serve,
  }) => {
    const served = await serve(leafPage("Unnamed prose", UNNAMED_PROSE));
    await openPage(page, served.baseUrl);
    await page.evaluate(() => {
      const text = [...document.querySelectorAll("p")].find((p) =>
        p.textContent?.includes("without a name"),
      )!.firstChild as Text;
      const at = text.data.indexOf("words to select");
      getSelection()!.setBaseAndExtent(text, at, text, at + "words to select".length);
    });
    await page.keyboard.press("q");
    await expect(page.locator("#ask")).toBeFocused();
    await waitNavIdle(page);
    await page.goBack();
    await page.waitForFunction(() => getSelection()?.toString() === "words to select");

    await waitNavIdle(page);
    await page.goForward();
    await expect(page.locator("#ask")).toBeFocused();
    // The return puts the entry's selection back once the browser has applied the
    // traversal (records/history.js), so clearing it any earlier is undone, and the
    // selection then holds the revision, whose first paragraph it changes.
    await waitNavIdle(page);
    await page.evaluate(() => getSelection()?.removeAllRanges());
    await expect(page.getByText("“words to select”")).toHaveCount(0);
    await served.publish(
      2,
      leafPage(
        "Unnamed prose",
        UNNAMED_PROSE.replace(
          "<p>The passage",
          "<p>New words come first, and the words to see. The passage",
        ),
      ),
      "words before the selection",
    );
    await told(page);
    await expect(page.getByText("New words come first")).toBeAttached();
    await waitNavIdle(page);
    await page.goBack();
    await page.waitForFunction(() => {
      const s = getSelection();
      if (!s || s.toString() !== "words to select") return false;
      const anchor = s.anchorNode as Text;
      return anchor.data.slice(s.anchorOffset - 9, s.anchorOffset) === "ries the ";
    });
  });

  test("history returns a widget's named control across a revision", async ({
    page,
    serve,
  }) => {
    const pageHtml = leafPage(
      "Named control",
      '<h1>Named control</h1><lf-code id="snippet"><pre><code class="language-python">' +
        "first = 1\nsecond = 2</code></pre></lf-code>" +
        '<div style="height:1600px"></div><lf-group id="ask" label="Which route?"><h2>Which route?</h2>' +
        '<lf-options id="routes"><lf-option id="left">Left</lf-option>' +
        '<lf-option id="right">Right</lf-option></lf-options></lf-group>',
    );
    const served = await serve(pageHtml);
    await openPage(page, served.baseUrl);
    const source = page.locator('#snippet pre[data-lf-carry="source"]');
    await source.focus();
    await expect(source).toBeFocused();
    await page.keyboard.press("q");
    await expect(page.locator("#ask")).toBeFocused();
    await served.publish(
      2,
      pageHtml.replace("second = 2", "second = 3"),
      "a new line of code",
    );
    await told(page);
    await expect(page.locator("#snippet")).toContainText("second = 3");
    await waitNavIdle(page);
    await page.goBack();
    await expect(source).toBeFocused();
  });

  test("a url naming a widget key reaches its part", async ({ page, serve }) => {
    const html = leafPage(
      "Items",
      `
<header id="mast">Review</header>
<h1 id="top">Items</h1>
<p><a id="to-part" href="#items:a/2">Part 2 of item a</a></p>
<lf-item-link id="jump" for="items" key="b/1"></lf-item-link>
<lf-items id="items"></lf-items>
<div style="height:1600px"></div>
`,
      {
        head:
          "<style>#mast { position: fixed; inset: 0 0 auto; height: 64px; " +
          "background: white; z-index: 1 } main { padding-top: 64px } " +
          "#items { scroll-margin-top: 64px }</style>",
      },
    );
    const served = await serve(html, { files: ITEMS_FILES });
    const part = (item: string, num: number) =>
      page.locator(`#items [data-item="${item}"][data-part="${num}"]`);
    const landed = async (item: string, num: number) => {
      const target = part(item, num);
      await expect(target).toBeInViewport();
      await scrollSettled(page);
      const mastBottom = await page
        .locator("#mast")
        .evaluate((el) => el.getBoundingClientRect().bottom);
      const y = (await target.boundingBox())!.y;
      expect(y).toBeGreaterThanOrEqual(mastBottom);
      expect(y).toBeLessThan(200);
    };

    await openPage(page, `${served.baseUrl}#items:b/3`);
    await landed("b", 3);

    const link = page.locator("#to-part");
    await page.locator("#top").scrollIntoViewIfNeeded();
    await scrollSettled(page);
    const stood = (await link.boundingBox())!.y;
    await link.click();
    await page.waitForURL(/#items:a\/2$/);
    await expect(part("a", 2)).toBeFocused();
    await landed("a", 2);

    // Back draws the part again and returns the reader to the link they pressed.
    await page.goBack();
    await page.waitForURL(/#items:b\/3$/);
    await expect(part("b", 3)).toBeVisible();
    await waitNavIdle(page);
    await scrollSettled(page);
    expect(Math.abs((await link.boundingBox())!.y - stood)).toBeLessThan(2);
    await page.goForward();
    await page.waitForURL(/#items:a\/2$/);
    await landed("a", 2);

    await page.locator("#top").scrollIntoViewIfNeeded();
    await page.locator("#jump button").click();
    await page.waitForURL(/#items:b\/1$/);
    await expect(part("b", 1)).toBeFocused();
    await page.reload();
    await expect(part("b", 1)).toBeInViewport();
  });

  test("a reload keeps what the user picked since a url named a part", async ({
    page,
    serve,
  }) => {
    const served = await serve(
      leafPage("Items", '<h1 id="top">Items</h1><lf-items id="items"></lf-items>'),
      { files: ITEMS_FILES },
    );
    await openPage(page, `${served.baseUrl}#items:b/3`);
    const part = page.locator('#items [data-item="b"][data-part="3"]');
    await expect(part).toBeVisible();
    await page.reload();
    await expect(part).toBeVisible();
    await page.getByRole("button", { name: "Item a" }).click();
    await expect(part).toHaveCount(0);
    await page.reload();
    await waitUntilReady(page);
    expect(page.url().endsWith("#items:b/3")).toBe(true);
    await expect(page.locator('#items [data-item="a"][data-part="3"]')).toBeVisible();
    await expect(part).toHaveCount(0);
  });

  test("a reload keeps the tab chosen since a url named a part in another", async ({
    page,
    serve,
  }) => {
    const html = leafPage(
      "Items in a tab",
      '<h1 id="top">Items</h1><section><lf-tabs id="views">' +
        '<lf-tab id="one" label="One"><p>One.</p></lf-tab>' +
        '<lf-tab id="two" label="Two"><lf-items id="items"></lf-items></lf-tab>' +
        "</lf-tabs></section>",
    );
    const served = await serve(html, { files: ITEMS_FILES });
    await openPage(page, `${served.baseUrl}#items:b/3`);
    const one = page.getByRole("tab", { name: "One", exact: true });
    await expect(page.locator('#items [data-item="b"][data-part="3"]')).toBeVisible();
    await one.click();
    await expect(one).toHaveAttribute("aria-selected", "true");
    await page.reload();
    await waitUntilReady(page);
    expect(page.url().endsWith("#items:b/3")).toBe(true);
    await expect(one).toHaveAttribute("aria-selected", "true");
  });

  test("back across root tabs draws the key the entry names", async ({
    page,
    serve,
  }) => {
    const html = leafPage(
      "Items in tabs",
      '<lf-tabs id="views"><lf-tab id="first" label="First">' +
        '<p><a id="to-part" href="#items:b/3">Part 3 of item b</a></p>' +
        '<lf-items id="items"></lf-items><div style="height:1600px"></div>' +
        '</lf-tab><lf-tab id="second" label="Second"><p>Elsewhere.</p>' +
        "</lf-tab></lf-tabs>",
    );
    const served = await serve(html, { files: ITEMS_FILES });
    await openPage(page, served.baseUrl);
    const b3 = page.locator('#items [data-item="b"][data-part="3"]');
    await page.locator("#to-part").click();
    await expect(b3).toBeInViewport();
    const pressed = page.locator('#items [data-show="a"]');
    await pressed.click();
    await expect(b3).toHaveCount(0);
    await scrollSettled(page);
    const stood = (await pressed.boundingBox())!.y;
    await page
      .locator("#views")
      .getByRole("tab", { name: "Second", exact: true })
      .click();
    await page.waitForURL(/#second$/);
    await page.goBack();
    await page.waitForURL(/#items:b\/3$/);
    await expect(b3).toBeVisible();
    await waitNavIdle(page);
    await scrollSettled(page);
    expect(Math.abs((await pressed.boundingBox())!.y - stood)).toBeLessThan(2);
  });

  for (const meanwhile of ["", " after a reload", " after a version redraws the diff"])
    test(
      `back returns to the list a second link was pressed in${meanwhile}`,
      { tag: ["@firefox", "@webkit"] },
      async ({ page, serve }) => {
        const line = (n: number) =>
          encodeURIComponent(JSON.stringify(["a.py", "source", "new", n]));
        const patch =
          "diff --git a/a.py b/a.py\nnew file mode 100644\n--- /dev/null\n+++ b/a.py\n" +
          `@@ -0,0 +1,200 @@\n${times(200, (n) => `+line ${n + 1}\n`)}`;
        const faults = (diff: string) =>
          leafPage(
            "Faults",
            `<h1 id="top">Faults</h1>${times(20, (n) => `<p>Before ${n}.</p>`)}` +
              `<p id="list"><a href="#patch:${line(20)}">First</a> ` +
              `<a href="#patch:${line(180)}">Second</a></p>` +
              `${times(30, (n) => `<p>After ${n}.</p>`)}` +
              diff,
          );
        const diff = `<lf-diff id="patch"><pre>${patch}</pre></lf-diff>`;
        const served = await serve(faults(diff), { packages: ["default", "diff"] });
        await openPage(page, served.baseUrl);
        const list = page.locator("#list");
        const row = (n: number) =>
          page.locator(`#patch [data-lf-datum-label="a.py · new line ${n}"]`);
        await list.getByRole("link", { name: "First" }).click();
        await expect(row(20)).toBeInViewport();
        await list.scrollIntoViewIfNeeded();
        await scrollSettled(page);
        const stood = await list.evaluate((node) => node.getBoundingClientRect().top);
        await list.getByRole("link", { name: "Second" }).click();
        await expect(row(180)).toBeInViewport();
        await waitNavIdle(page);
        if (meanwhile.includes("reload")) await page.reload();
        if (meanwhile.includes("version")) {
          await served.publish(2, faults(`<section>${diff}</section>`), "in a section");
          await waitForRevision(page, 2);
        }
        await waitUntilReady(page);
        await expect(row(180)).toBeInViewport();
        await page.goBack();
        await waitNavIdle(page);
        await scrollSettled(page);
        expect(page.url()).toContain(line(20));
        // WebKit scrolls to whole pixels.
        const stands = await list.evaluate((node) => node.getBoundingClientRect().top);
        expect(Math.abs(stands - stood)).toBeLessThan(2);
      },
    );

  for (const hidden of [true, false])
    test(
      `back goes to the place where the block read is gone (hidden since=${hidden})`,
      { tag: ["@firefox", "@webkit"] },
      async ({ page, serve }) => {
        const lines = (id: string) =>
          times(30, (n) => `<p id="${id}-${n}">${id} ${n}.</p>`);
        const plan = (read: string) =>
          leafPage(
            "Plan",
            '<h1>Plan</h1><p><a href="#place">Place</a></p><section><lf-tabs id="views">' +
              '<lf-tab id="one" label="One"><p>One.</p></lf-tab><lf-tab id="two" label="Two">' +
              `${lines("before")}<p id="place">The place.</p></lf-tab></lf-tabs></section>` +
              `${lines("between")}${read}${lines("after")}<p id="end">End.</p>${lines("last")}`,
          );
        const served = await serve(
          plan(
            '<section id="read"><p>Read here.</p><p><a href="#end">End</a></p></section>',
          ),
        );
        await openPage(page, served.baseUrl);
        const place = page.locator("#place");
        await page.getByRole("link", { name: "Place" }).click();
        await expect(place).toBeInViewport();
        await scrollSettled(page);
        const landed = (await place.boundingBox())!.y;
        await page
          .locator("#read")
          .evaluate((node) => node.scrollIntoView({ block: "start" }));
        await scrollSettled(page);
        await page.getByRole("link", { name: "End" }).click();
        await expect(page.locator("#end")).toBeInViewport();
        if (hidden) await page.getByRole("tab", { name: "One" }).click();
        await page.locator("#last-9").scrollIntoViewIfNeeded();
        await served.publish(2, plan(""), "without the block read");
        await waitForRevision(page, 2);

        await page.goBack();
        await expect(place).toBeVisible();
        await waitNavIdle(page);
        await scrollSettled(page);
        expect(Math.abs((await place.boundingBox())!.y - landed)).toBeLessThan(12);
      },
    );

  test("a trip that puts a thread away leaves an entry naming none", async ({
    page,
    serve,
  }) => {
    const html = leafPage(
      "Items at the foot",
      '<h1 id="top">Items at the foot</h1>' +
        '<lf-item-link id="jump" for="items" key="a/4"></lf-item-link>' +
        times(30, (n) => `<p>Reading context ${n}.</p>`) +
        '<lf-items id="items"></lf-items>',
    );
    const served = await serve(html, { files: ITEMS_FILES });
    const root = appendComment(served, "Where?");
    for (let n = 0; n < 3; n += 1) {
      appendAgentReply(
        served,
        root,
        `Reply ${n}. ${"More of the explanation. ".repeat(30)}`,
      );
    }
    const sep = served.baseUrl.includes("?") ? "&" : "?";
    await openPage(page, `${served.baseUrl}${sep}thread=${root}`);
    const thread = page.locator(`${panelView("thread")}[data-lf-thread="${root}"]`);
    await expect(thread).toBeFocused();
    await page.locator("#jump button").focus();
    await page.keyboard.press("Enter");
    await expect(page.locator('#items [data-item="a"][data-part="4"]')).toBeFocused();
    await expect(thread).toBeHidden();
    await waitNavIdle(page);
    expect(page.url()).not.toContain("thread=");
  });

  test("rename and revision reload during an in-flight navigation keep their own entry semantics", async ({
    page,
    serve,
  }) => {
    const served = await serve(leafPage("Renames", "<h1>Renames</h1>"));

    await test.step("a rename waiting on a navigation is dropped when a newer navigation moves on", async () => {
      await openPage(page, served.url);
      await reading.call("renameDuringNavigation", page);
      expect(page.url().endsWith("#other")).toBe(true);
    });

    await test.step("a revision reload during a navigation carries its revision mark", async () => {
      await openPage(page, served.url);
      const reqPromise = page.waitForRequest((req) => req.isNavigationRequest());
      await reading.call("reloadDuringNavigation", page, "2");
      const req = await reqPromise;
      expect(req.url()).toContain("_leaf-revision=2");
    });
  });

  for (const [route, large, focusable] of [
    ["click", false, true],
    ["Tab", false, true],
    ["click", true, false],
  ] as const) {
    test(`back returns the passage chosen between trips (${route}, large=${large}, focusable=${focusable})`, async ({
      page,
      serve,
    }) => {
      const stop = focusable ? ' tabindex="0"' : "";
      const elsewhere = `<p id="elsewhere"${stop}>This independent paragraph has no thread.</p>`;
      const first = large
        ? `<section id="first"><p>The first discussion concerns the importer.</p><div style="height:1800px"></div></section>${elsewhere}`
        : `<p id="first">The first discussion concerns the importer.</p>${elsewhere}`;
      const html = leafPage(
        "A fresh reading stop",
        "<h1>Reading before the conversations</h1>" +
          '<p id="origin" tabindex="0">The reading before the thread walk.</p>' +
          `<div style="height:1800px"></div>${first}` +
          '<div style="height:1800px"></div>' +
          '<p id="second">The second discussion concerns the rollout.</p>' +
          '<div style="height:900px"></div>',
      );
      const served = await serve(html);
      const roots = (["first", "second"] as const).map((target) =>
        appendComment(served, `A question about ${target}.`, {
          anchor: { element: target },
        }),
      );
      await openPage(page, served.url);
      await page.locator("#origin").click();
      const entries = await page.evaluate(() => history.length);
      await page.keyboard.press("t");
      await expect(
        page.locator(`.lf-margin-preview [data-lf-thread="${roots[0]}"]`),
      ).toBeFocused();
      await scrollSettled(page);
      expect(await page.evaluate(() => history.length)).toBe(entries + 1);

      if (route === "Tab") {
        await page.keyboard.press("g");
        await page.keyboard.press("p");
        await page.keyboard.press("Tab");
      } else {
        await page.locator("#elsewhere").click();
      }
      if (focusable) {
        await expect(page.locator("#elsewhere")).toBeFocused();
      } else {
        await page.waitForFunction(() =>
          Boolean(getSelection()?.focusNode?.parentElement?.closest("#elsewhere")),
        );
      }
      await scrollSettled(page);
      expect(
        await page.locator("#first").evaluate((el) => {
          const r = el.getBoundingClientRect();
          return r.bottom > 60 && r.top < innerHeight - 60;
        }),
      ).toBe(true);
      const chosenTop = await page.evaluate(() => scrollY);
      await page.keyboard.press("t");
      await expect(
        page.locator(`.lf-margin-preview [data-lf-thread="${roots[1]}"]`),
      ).toBeFocused();
      await scrollSettled(page);
      expect(await page.evaluate(() => history.length)).toBe(entries + 2);

      if (focusable) {
        const preview = page.locator(".lf-margin-preview");
        await expect(preview).toHaveCSS("opacity", "1");
        await preview.evaluate((el) => {
          el.addEventListener("transitionrun", (event) => {
            if (
              (event as TransitionEvent).propertyName === "opacity" &&
              (el as HTMLElement).inert
            ) {
              el.getAnimations().forEach((a) => a.pause());
            }
          });
        });
      }
      await page.goBack();
      await page.waitForFunction(
        (top: number) => Math.abs(scrollY - top) <= 2,
        chosenTop,
      );
      if (focusable) {
        await expect(page.locator("#elsewhere")).toBeFocused();
      } else {
        await page.waitForFunction(() =>
          Boolean(getSelection()?.focusNode?.parentElement?.closest("#elsewhere")),
        );
      }
      await waitNavIdle(page);
      if (focusable) {
        await page.waitForFunction(() => {
          const preview = document.querySelector<HTMLElement>(".lf-margin-preview");
          return (
            Boolean(preview?.inert) &&
            preview!.getAnimations().some((a) => a.playState === "paused")
          );
        });
      }
      await page.goForward();
      await waitNavIdle(page);
      expect(
        await page.evaluate(
          (id: string) =>
            document.activeElement?.id === "second" ||
            document.activeElement?.closest<HTMLElement>("[data-lf-thread]")?.dataset[
              "lfThread"
            ] === id,
          roots[1]!,
        ),
      ).toBe(true);
      await waitNavIdle(page);
      await page.goBack();
      await page.waitForFunction(
        (top: number) => Math.abs(scrollY - top) <= 2,
        chosenTop,
      );
      await waitNavIdle(page);
      await page.goBack();
      await expect(page.locator("#origin")).toBeFocused();
      await page.waitForFunction(() => scrollY < 100);
    });
  }

  test("a reading finds words drawn outside their block's box", async ({
    page,
    serve,
  }) => {
    const source = leafPage(
      "Words outside their block",
      "<style>@media (width < 800px) { #drawn { position: absolute; top: 200px; left: 0 } }</style>" +
        '<div style="position: relative"><div style="height: 1400px"></div>' +
        '<p id="carrier">The carrier paragraph sits far below the window.' +
        '<span id="drawn">These positioned words are drawn in the window.</span></p></div>' +
        times(5, (n) => `<p>Later paragraph ${n} below the carrier.</p>`),
    );
    await openPage(page, (await serve(source)).url);
    await resized(page, 1000, 600);
    await rendered(page);
    expect(await reading.call("blockRead", page)).toBeNull();
    await resized(page, 700, 600);
    await rendered(page);
    expect(await reading.call("blockRead", page)).toBe("carrier");
  });

  test("a reading stays accurate after an immediate jump and after a restyle", async ({
    page,
    serve,
  }) => {
    const source = leafPage(
      "A long page",
      '<div style="height: 30000px">' +
        times(
          300,
          (n) =>
            `<p id="p${n}">Paragraph ${n} of the long page, with words enough to name.</p>`,
        ) +
        "</div>",
    );
    await openPage(page, (await serve(source)).url);
    await resized(page, 1000, 600);
    await rendered(page);

    await test.step("jump then read in the same task reads the landed words", async () => {
      await reading.call("blockRead", page);
      await rendered(page);
      const landed = await reading.call("jumpThenRead", page.locator("#p250"));
      expect(landed.block).toBe("p250");
      expect(landed.quote?.startsWith("Paragraph 250 ")).toBe(true);
    });

    await test.step("restyle with scroll anchoring keeps the reading on p150", async () => {
      await page.evaluate(() => {
        const target = document.getElementById("p150")!;
        window.scrollTo({
          top: target.getBoundingClientRect().top + scrollY,
          behavior: "instant",
        });
      });
      await rendered(page);
      expect(await reading.call("blockRead", page)).toBe("p150");
      await page.evaluate(() => {
        document.getElementById("p10")!.style.marginTop = "2000px";
      });
      await rendered(page);
      expect(await reading.call("blockRead", page)).toBe("p150");
    });
  });

  test("a reading after a scroll reads the words a sticky box holds", async ({
    page,
    serve,
  }) => {
    const source = leafPage(
      "A page with contents",
      '<nav style="position: sticky; top: 0; float: left; width: 180px"><ol>' +
        times(3, (n) => `<li id="toc${n}">Part ${n}</li>`) +
        '</ol></nav><div style="margin-left: 200px">' +
        times(
          300,
          (n) =>
            `<p id="p${n}">Paragraph ${n} of the long page, with words enough to name.</p>`,
        ) +
        "</div>",
    );
    await openPage(page, (await serve(source)).url);
    await resized(page, 1000, 600);
    await rendered(page);
    expect(await reading.call("sectionsInViewRead", page)).toContain("toc0");
    await page.evaluate(() => {
      const target = document.getElementById("p200")!;
      window.scrollTo({
        top: target.getBoundingClientRect().top + scrollY,
        behavior: "instant",
      });
    });
    await rendered(page);
    const seen = await reading.call("sectionsInViewRead", page);
    expect(seen).toContain("toc0");
    expect(seen).toContain("p200");
  });

  test("a reading after a scroll reads a sticky box anywhere its block lets it move", async ({
    page,
    serve,
  }) => {
    const source = leafPage(
      "Sticky boxes",
      '<section style="height: 3000px"><span>' +
        '<p id="wrapped" style="position: sticky; top: 100px; margin: 0">' +
        "Sticky words inside an inline wrapper, held in the window by sticking.</p>" +
        "</span></section>" +
        '<div id="pane" data-bound="start" style="height: 300px; overflow: auto">' +
        '<p id="heading" style="position: sticky; top: 0; margin: 0; background: white">' +
        "Sticky words standing directly in the pane, at its top as it scrolls.</p>" +
        times(
          60,
          (n) =>
            `<p id="row${n}">Row ${n} of the pane, with words enough to name a place.</p>`,
        ) +
        "</div>",
    );
    await openPage(page, (await serve(source)).url);
    await resized(page, 1000, 600);
    await rendered(page);
    expect(await reading.call("sectionsInViewRead", page)).toContain("wrapped");
    await page.evaluate(() => window.scrollTo({ top: 1000, behavior: "instant" }));
    await rendered(page);
    expect(await reading.call("sectionsInViewRead", page)).toContain("wrapped");
    await page.evaluate(() =>
      document.getElementById("pane")!.scrollIntoView({ behavior: "instant" }),
    );
    await rendered(page);
    expect(await reading.call("sectionsInViewRead", page)).toContain("heading");
    await page.evaluate(() => {
      document.getElementById("pane")!.scrollTop = 1500;
    });
    await rendered(page);
    expect(await reading.call("sectionsInViewRead", page)).toContain("heading");
  });

  test("a reading finds words placed against a box outside the pane holding them", async ({
    page,
    serve,
  }) => {
    const source = leafPage(
      "Placed words",
      '<section style="transform: translateZ(0); height: 5000px; display: flow-root">' +
        '<div style="overflow: auto; height: 200px; margin-top: 3000px">' +
        '<p id="placed" style="position: fixed; top: 100px; left: 0; margin: 0">' +
        "Words positioned against their containing block, drawn in the window.</p>" +
        "</div></section>",
    );
    await openPage(page, (await serve(source)).url);
    await resized(page, 1000, 600);
    await rendered(page);
    expect(await reading.call("sectionsInViewRead", page)).toEqual(["placed"]);
  });

  test("a reading after a scroll reads words the browser skipped until then", async ({
    page,
    serve,
  }) => {
    const source = leafPage(
      "A page that skips what it holds",
      '<p id="first">The first paragraph, far above the words the scroll reaches.</p>' +
        '<div style="height: 10000px"></div>' +
        '<div id="skipper" style="content-visibility: auto;' +
        ' contain-intrinsic-size: 200px; height: 200px">' +
        '<p id="target">Words the browser draws once a scroll brings them near.</p>' +
        '</div><div style="height: 1000px"></div>',
    );
    await openPage(page, (await serve(source)).url);
    await resized(page, 1000, 600);
    await rendered(page);
    expect((await reading.call("placeRead", page)).block).toBe("first");
    await page.evaluate(() => {
      const box = document.getElementById("skipper")!;
      window.scrollTo({
        top: box.getBoundingClientRect().top + scrollY - 50,
        behavior: "instant",
      });
    });
    await page.waitForFunction(() =>
      document
        .getElementById("target")!
        .checkVisibility({ contentVisibilityAuto: true }),
    );
    await rendered(page);
    expect(await reading.call("placeRead", page)).toEqual({
      block: "target",
      quote: "Words the browser draws once a scroll brings them near.",
    });
  });

  test("a place in a long document names the line at its top", async ({
    page,
    serve,
  }) => {
    const served = await serve(
      leafPage(
        "A long document",
        '<lf-text-document id="log" source="log-text"></lf-text-document>',
        { head: "<style>#log { --lf-bound: 400px; }</style>" },
      ),
    );
    const text = times(
      1500,
      (i) => `Line ${String(i).padStart(4, "0")} names the place a reader stands.\n`,
    );
    await served.setData("log-text", text);
    await openPage(page, served.url);
    await resized(page, 1280, 900);
    await rendered(page);
    const pre = page.locator("#log pre");
    for (const line of [300, 512, 700, 1000, 1280] as const) {
      await reading.call("lineToTop", pre, line);
      await scrollSettled(page, "#log pre");
      expect(await reading.call("lineToTop", pre, line)).toBe(false);
      await scrollSettled(page, "#log pre");
      await rendered(page);
      const place = await readingIn.call("placeRead", pre);
      expect(place.quote?.startsWith(`Line ${String(line).padStart(4, "0")} `)).toBe(
        true,
      );
    }
  });

  test("a reading after a disclosure opens reads what it shows", async ({
    page,
    serve,
  }) => {
    const source = leafPage(
      "A disclosure",
      '<details id="fold" style="height: 200px">' +
        '<summary aria-label="More"></summary>' +
        '<p id="held">Words the disclosure shows once it opens, in a box that keeps its' +
        " size.</p></details>" +
        '<div style="height: 1000px"></div>',
    );
    await openPage(page, (await serve(source)).url);
    await resized(page, 1000, 600);
    await rendered(page);
    expect(await reading.call("sectionsInViewRead", page)).not.toContain("held");
    await page.evaluate(() => {
      (document.getElementById("fold") as HTMLDetailsElement).open = true;
    });
    await rendered(page);
    expect(await reading.call("sectionsInViewRead", page)).toContain("held");
  });

  test("a reading after a rearrangement reads it anew", async ({ page, serve }) => {
    const source = leafPage(
      "A rearranged page",
      '<section id="area" style="position: relative; height: 5000px">' +
        '<p id="incoming" style="position: absolute; top: 1800px; margin: 0">' +
        "Words a view swap brings into the window from far below it.</p>" +
        '<p id="standing" style="position: absolute; top: 350px; margin: 0">' +
        "Words that stay where they stood through the swap.</p>" +
        '<p id="past" style="position: absolute; top: 1100px; margin: 0">' +
        "Words just below the window, which stay too.</p>" +
        '<p id="later" style="position: absolute; top: 2500px; margin: 0">' +
        "Words a second swap brings into the window from further below.</p>" +
        "</section>",
    );
    await openPage(page, (await serve(source)).url);
    await resized(page, 1000, 600);
    await rendered(page);
    expect(await reading.call("blockRead", page)).toBe("standing");
    await reading.call("relayout", page.locator("#incoming"), "translateY(-1700px)");
    expect(await reading.call("blockRead", page)).toBe("incoming");
    expect(
      await reading.call(
        "relayoutThenRead",
        page.locator("#later"),
        "translateY(-2300px)",
      ),
    ).toContain("later");
  });

  test("a reading in a scaled pane follows its scroll", async ({ page, serve }) => {
    const source = leafPage(
      "A scaled pane",
      '<div id="pane" data-bound="start" style="height: 200px; width: 700px;' +
        ' overflow: auto; transform: scale(0.5); transform-origin: top left">' +
        '<div style="height: 1200px; position: relative">' +
        '<p id="p0" style="position: absolute; top: 0; margin: 0">' +
        "The first words in the scaled pane, before it scrolls.</p>" +
        '<p id="p9" style="position: absolute; top: 900px; margin: 0">' +
        "The last words in the scaled pane, after it scrolls.</p>" +
        "</div></div>",
    );
    await openPage(page, (await serve(source)).url);
    await resized(page, 1000, 600);
    await rendered(page);
    const pane = page.locator("#pane");
    expect(await readingIn.call("blockRead", pane)).toBe("p0");
    await page.evaluate(() => {
      document.getElementById("pane")!.scrollTop = 900;
    });
    await rendered(page);
    expect(await readingIn.call("blockRead", pane)).toBe("p9");
  });

  for (const separated of [false, true] as const) {
    test(`reading landmarks use drawn segments in mixed blocks (separated=${separated})`, async ({
      page,
      serve,
    }) => {
      const visible = "These are the actual visible words of the mixed paragraph.";
      const earlier = separated
        ? "<span>These earlier visible words stand above the concealed space.</span>"
        : "";
      const served = await serve(
        leafPage(
          "A drawn reading landmark",
          '<h1 id="origin">Reading before the mixed paragraph begins.</h1>' +
            `<p id="mixed">${earlier}<span id="concealed" ` +
            'style="visibility:hidden;display:block;height:1400px">' +
            "These concealed words are not what the reader can see.</span>" +
            `<span id="visible">${visible}</span></p>` +
            '<div style="height:1800px"></div>' +
            '<p id="destination">The distant discussion after the reading place.</p>' +
            '<div style="height:900px"></div>',
        ),
      );
      const root = appendComment(served, "A question about the distant passage.", {
        anchor: { element: "destination" },
      });
      await openPage(page, served.url);
      if (separated) {
        await page.evaluate(() => window.scrollTo({ top: 500, behavior: "instant" }));
        await scrollSettled(page);
      }

      const visibleTop = async () => (await page.locator("#visible").boundingBox())!.y;

      expect(await reading.call("sectionsInViewRead", page)).not.toContain("mixed");
      expect((await reading.call("placeRead", page)).quote).toBe(
        separated ? null : "Reading before the mixed paragraph begins.",
      );
      await page.locator("#visible").click();
      await scrollSettled(page);
      expect((await reading.call("placeRead", page)).quote).toBe(visible);
      const chosenTop = await visibleTop();
      const chosenScroll = await page.evaluate(() => scrollY);
      await page.keyboard.press("t");
      await expect(
        page.locator(`.lf-margin-preview [data-lf-thread="${root}"]`),
      ).toBeFocused();
      await scrollSettled(page);
      await page.goBack();
      await page.waitForFunction(
        (top: number) => Math.abs(scrollY - top) <= 2,
        chosenScroll,
      );
      expect((await reading.call("placeRead", page)).quote).toBe(visible);
      expect(Math.abs((await visibleTop()) - chosenTop)).toBeLessThanOrEqual(2);
    });
  }

  test("reading place names a projected datum", async ({ page, serve }) => {
    const record =
      "The projected record is the first visible passage the reader should keep. ";
    const html = leafPage(
      "Projected reading places",
      '<lf-projecting id="source"><p id="paragraph">' +
        '<span style="display:block;height:1100px">Earlier paragraph words.</span>' +
        `<span id="record" style="display:block">${record.repeat(4)}</span>` +
        '<span style="display:block">' +
        "The later continuation follows the record and must not take its place." +
        '</span></p></lf-projecting><div style="height:900px"></div>' +
        '<lf-projecting id="row-data"><pre id="rows">' +
        times(
          80,
          (n) =>
            `<span id="row-${n}" style="display:block">The same words occur on every independently addressed row.</span>`,
        ) +
        '</pre></lf-projecting><div style="height:900px"></div>',
    );
    const served = await serve(html, {
      files: {
        "page/registry.json": JSON.stringify({
          "lf-projecting": {
            description: "A widget that draws what its author wrote.",
            attributes: { properties: {} },
            example: '<lf-projecting id="example"></lf-projecting>',
          },
        }),
        "page/widgets/lf-projecting.js": widgetFixture("authored-wrapper.js"),
      },
    });
    await openPage(page, served.url);

    await test.step("a passage inside a paragraph", async () => {
      await page.evaluate(() => {
        const el = document.querySelector<HTMLElement>("#record")!;
        el.dataset["lfGen"] = "1";
        el.dataset["lfProjection"] = "";
        el.dataset["lfDatum"] = "record";
        window.scrollBy(0, el.getBoundingClientRect().top - 80);
      });
      await scrollSettled(page);
      const place = await reading.call("notePlace", page);
      expect(place.datum).toBe("record");
      expect(place.quote?.startsWith(record)).toBe(true);
    });

    await test.step("a row among repeated words", async () => {
      await page.evaluate(() => {
        for (const row of document.querySelector("#rows")!.children) {
          const el = row as HTMLElement;
          el.dataset["lfProjection"] = "";
          el.dataset["lfDatum"] = el.id;
        }
        window.scrollBy(
          0,
          document.querySelector("#row-40")!.getBoundingClientRect().top - 100,
        );
      });
      await scrollSettled(page);
      const place = await reading.call("notePlace", page);
      expect(place.datum).toBeTruthy();
      expect(place.quote?.startsWith("The same words")).toBe(true);
      expect(place.datumTop).not.toBeNull();
      await page.evaluate(() => {
        document.querySelector<HTMLElement>("#row-0")!.style.height = "400px";
        window.scrollTo({ top: 0, behavior: "instant" });
      });
      await scrollSettled(page);
      await reading.call("restoreNotedPlace", page);
      await scrollSettled(page);
      const afterY = (await page.locator(`#${place.datum}`).boundingBox())!.y;
      expect(Math.abs(afterY - place.datumTop!)).toBeLessThanOrEqual(2);
    });
  });

  test("reading restore leaves a concealed landmark alone", async ({ page, serve }) => {
    const words = "The review result whose position the reader saved earlier.";
    const cases: readonly (readonly ["display" | "visibility", boolean])[] = [
      ["display", false],
      ["display", true],
      ["visibility", false],
      ["visibility", true],
    ];
    const landmarks = cases
      .map(
        ([conceal, quote]) =>
          `<div style="height:1600px"></div><section id="landmark-${conceal}-${quote ? 1 : 0}" style="display:contents"><p>${words}</p></section>`,
      )
      .join("");
    await openPage(
      page,
      (
        await serve(
          leafPage(
            "Concealed reading landmark",
            `<h1>Review</h1>${landmarks}<div style="height:2000px"></div>`,
          ),
        )
      ).url,
    );
    for (const [conceal, quote] of cases) {
      await test.step(`${conceal} quote=${quote}`, async () => {
        const result = await reading.call(
          "restoreConcealed",
          page.locator(`#landmark-${conceal}-${quote ? 1 : 0}`),
          words,
          conceal,
          quote,
        );
        expect(Math.abs(result.visible - result.band)).toBeLessThanOrEqual(2);
        expect(result.before).toBe(result.after);
      });
    }
  });

  test("back returns from a question the walk travelled to", async ({
    page,
    serve,
  }) => {
    const filler = times(60, (n) => `<p>Filler paragraph ${n}.</p>`);
    const html = leafPage(
      "Back from an ask",
      `
<h1 id="h">Back from an ask</h1>
<section id="near"><p>A question sits at the top.</p></section>
<lf-group id="first-decision" label="Where should the feeders go?"><h2 id="first-decision-h">Where should the feeders go?</h2>
<lf-options id="first">
  <lf-option id="fi-hedge" label="Along the hedge"><strong>Along the hedge</strong></lf-option>
  <lf-option id="fi-lawn" label="Out on the lawn"><strong>Out on the lawn</strong></lf-option>
</lf-options></lf-group>
<section id="above">${filler}</section>
<lf-group id="second-decision" label="Who fills them?"><h2 id="second-decision-h">Who fills them?</h2>
<lf-options id="second">
  <lf-option id="se-rota" label="A rota"><strong>A rota</strong></lf-option>
  <lf-option id="se-camera" label="Whoever the camera calls"><strong>Whoever the camera calls</strong></lf-option>
</lf-options></lf-group>
<section id="below">${filler}</section>
`,
    );
    const served = await serve(html);
    appendComment(served, "A question about the filler.", {
      anchor: { element: "above" },
    });
    await openPage(page, served.url);
    await page.evaluate(() =>
      document.scrollingElement!.scrollTo({ top: 1e6, behavior: "instant" }),
    );
    const readingTop = await page.evaluate(() => document.scrollingElement!.scrollTop);
    expect(readingTop).toBeGreaterThan(2000);

    const entry = () => page.evaluate(() => navigation.currentEntry!.index);
    const backTo = async (top: number) => {
      await waitNavIdle(page);
      await page.goBack();
      await page.waitForFunction(
        (goal: number) => Math.abs(document.scrollingElement!.scrollTop - goal) <= 2,
        top,
      );
    };

    const card = page.locator(".lf-margin-thread .lf-page-thread");
    let start = await entry();
    await page.keyboard.press("t");
    await page.waitForFunction(() =>
      Boolean(document.activeElement?.closest("[data-lf-thread]")),
    );
    await scrollSettled(page);
    const threadTop = await page.evaluate(() => document.scrollingElement!.scrollTop);
    expect(threadTop).toBeLessThan(readingTop - 1000);
    await page.keyboard.press("q");
    await expect(page.locator("#second-decision")).toBeFocused();
    await expect(card).toBeHidden();
    await scrollSettled(page);
    expect(await entry()).toBe(start + 2);
    await backTo(threadTop);
    await expect(page.locator("#above")).toBeInViewport();
    await expect(card).toBeVisible();
    await backTo(readingTop);

    start = await entry();
    await page.keyboard.press("Shift+q");
    await expect(page.locator("#second-decision")).toBeFocused();
    await page.waitForFunction(
      (top: number) => document.scrollingElement!.scrollTop < top - 1000,
      readingTop,
    );
    await scrollSettled(page);
    const landed = await page.evaluate(() => document.scrollingElement!.scrollTop);
    expect(landed).toBeLessThan(readingTop - 1000);
    expect(await entry()).toBe(start + 1);

    await page.keyboard.press("1");
    await expect(page.locator("#se-rota[selected]")).toHaveCount(1);
    await page.keyboard.press("Shift+q");
    await expect(page.locator("#first-decision")).toBeFocused();
    await page.waitForFunction(
      (top: number) => document.scrollingElement!.scrollTop < top - 1000,
      landed,
    );
    await scrollSettled(page);
    expect(
      await page.evaluate(() => document.scrollingElement!.scrollTop),
    ).toBeLessThan(landed - 1000);
    expect(await entry()).toBe(start + 2);
    await backTo(landed);
    await page.waitForFunction(() =>
      Boolean(document.activeElement?.closest("#second-decision")),
    );
    await backTo(readingTop);
  });

  test("back returns from a question whose context the arrival brings in", async ({
    page,
    serve,
  }) => {
    const context = times(8, (n) => `<p>Context paragraph ${n}.</p>`);
    const filler = times(40, (n) => `<p>Filler paragraph ${n}.</p>`);
    const html = leafPage(
      "Back from a draft",
      `
<h1 id="h">Back from a draft</h1>
<section id="above">${filler}</section>
<lf-group id="invitation" label="The invitation">
<h2 id="context">The invitation</h2>
${context}
<lf-draft id="note" required><pre>The sample workshop is in the blue room.</pre></lf-draft>
</lf-group>
<section id="below">${filler}</section>
`,
    );
    await openPage(page, (await serve(html)).url);
    await page.evaluate(() =>
      document.scrollingElement!.scrollBy({
        top: document.getElementById("note")!.getBoundingClientRect().top - 70,
        behavior: "instant",
      }),
    );
    expect(
      await page.evaluate(
        () => document.getElementById("context")!.getBoundingClientRect().bottom < 0,
      ),
    ).toBe(true);
    const readingTop = await page.evaluate(() => document.scrollingElement!.scrollTop);
    const entries = await page.evaluate(() => history.length);

    await page.keyboard.press("q");
    await expect(page.locator("#invitation")).toBeFocused();
    await scrollSettled(page);
    expect(
      await page.evaluate(() => document.scrollingElement!.scrollTop),
    ).toBeLessThan(readingTop - 100);
    expect(await page.evaluate(() => history.length)).toBe(entries + 1);
    await page.goBack();
    await page.waitForFunction(
      (top: number) => Math.abs(document.scrollingElement!.scrollTop - top) <= 2,
      readingTop,
    );
  });

  test("align current item keeps question control, heading, selection, and history", async ({
    page,
    serve,
  }) => {
    await openPage(page, (await serve(ALIGN_CURRENT_PAGE)).url);
    await page.keyboard.press("q");
    await expect(page.locator("#align-ask")).toBeFocused();
    await page.locator("#align-yes").getByRole("checkbox").focus();
    await expect(page.locator("#align-yes").getByRole("checkbox")).toBeFocused();
    await page.evaluate(() => window.scrollBy(0, -180));
    const hist = await readEntry(page);

    await page.keyboard.press("?");
    const reference = page.locator(".lf-command-reference");
    await expect(reference).toBeVisible();
    await page.getByRole("combobox", { name: "Search commands" }).fill("g z");
    const alignment = reference.locator(
      '[role=option][data-lf-command="reading.align.top"]',
    );
    await expect(alignment.locator(".lf-binding-sequence > kbd")).toHaveText([
      "g",
      "z",
    ]);
    await alignment.click();
    await expect(reference).toBeHidden();
    await expectAligned(page, "#align-ask", null, false);
    await expect(page.locator("#align-yes").getByRole("checkbox")).toBeFocused();
    await page.evaluate(() => window.scrollBy(0, -180));
    await page.keyboard.press("g");
    await page.keyboard.press("z");
    await expectAligned(page, "#align-ask");
    await expect(page.locator("#align-yes").getByRole("checkbox")).toBeFocused();
    const afterAlign = await readEntry(page);
    expect([afterAlign.length, afterAlign.key, afterAlign.url]).toEqual([
      hist.length,
      hist.key,
      hist.url,
    ]);

    await page.locator("#align-heading").focus();
    await page.keyboard.press("g");
    await page.keyboard.press("z");
    await expectAligned(page, "#align-heading");
    await expect(page.locator("#align-heading")).toBeFocused();

    await page.locator("#remembered").scrollIntoViewIfNeeded();
    await selectRememberedBackwards(page);
    await rememberSelection(page, -120, true);
    await page.keyboard.press("g");
    await page.keyboard.press("z");
    await expectAligned(page, "#remembered");
    await expectSelectionKept(page, true);
    await page.locator("#native").focus();
    await page.keyboard.type("gz");
    await expect(page.locator("#native")).toHaveValue("gzEditor words");
  });

  test("align current item uses bounded reading region and preserves horizontal position", async ({
    page,
    serve,
  }) => {
    const source = leafPage(
      "Bounded alignment",
      "<h1>Outside reading</h1><p>Unrelated page words remain where they were.</p>" +
        '<div id="inspection" data-bound="start" style="height:300px;overflow:auto;scroll-padding-top:36px">' +
        '<div style="height:300px;width:1400px"></div>' +
        '<h2 id="nested-heading" tabindex="0">An inspection heading</h2>' +
        '<p id="nested-reading">A bounded paragraph stays with its own reading region.</p>' +
        '<div style="height:900px"></div></div><div style="height:900px"></div>',
    );
    await openPage(page, (await serve(source)).url);
    await page.locator("#nested-heading").focus();
    await page.locator("#inspection").evaluate((box) => {
      box.scrollTop = 180;
      box.scrollLeft = 90;
    });
    const rootY = await page.evaluate(() => scrollY);
    await page.keyboard.press("g");
    await page.keyboard.press("z");
    await expectAligned(page, "#nested-heading", "#inspection");
    expect(await page.locator("#inspection").evaluate((box) => box.scrollLeft)).toBe(
      90,
    );
    expect(await page.evaluate(() => scrollY)).toBe(rootY);
    await expect(page.locator("#nested-heading")).toBeFocused();

    const point = await wordPoint(page.locator("#nested-reading"), "bounded");
    await page.mouse.click(point.x, point.y);
    await page.keyboard.press("g");
    await page.keyboard.press("z");
    await expectAligned(page, "#nested-reading", "#inspection");
  });

  test("align from touch menu reserves z and stays in empty threads without following page caret", async ({
    browser,
    serve,
  }) => {
    const served = await serve(ALIGN_CURRENT_PAGE);
    const context = await browser.newContext({
      viewport: { width: 390, height: 844 },
      hasTouch: true,
    });
    const page = await openPage(await context.newPage(), served.url);

    await test.step("g z in empty Threads ignores an old page caret", async () => {
      await page.locator("#remembered").scrollIntoViewIfNeeded();
      const point = await wordPoint(page.locator("#remembered"), "amber");
      await page.mouse.click(point.x, point.y);
      await page.keyboard.press("g");
      await page.keyboard.press("Shift+t");
      await panelSettled(page, true, "threads");
      const threads = page.locator(panelView("threads"));
      await expect(threads).toBeFocused();
      await page.waitForFunction(() => Boolean(getSelection()?.isCollapsed));
      const before = await readEntry(page);
      await page.keyboard.press("g");
      await page.keyboard.press("z");
      await expect(threads).toBeFocused();
      expect(await readEntry(page)).toEqual(before);
      await page.keyboard.press("Escape");
      await panelSettled(page, false);
    });

    await test.step("touch menu Align reserves z in Go to and preserves selection", async () => {
      await page.keyboard.press("q");
      await page.locator("#align-yes").getByRole("checkbox").focus();
      await expect(page.locator("#align-yes").getByRole("checkbox")).toBeFocused();
      await page.evaluate(() => window.scrollBy(0, -160));
      const control = await panelControl(page, ALIGN_ROW, "navigate");
      await expect(control).toBeEnabled();
      await pressVisible(page, control, { touch: true });
      await expectAligned(page, "#align-ask", null, false);

      await page.locator("#align-heading").focus();
      await page.keyboard.press("g");
      await expect(page.locator(CHIPS).first()).toBeVisible();
      const codes = await allChipCodes(page);
      expect(codes.length).toBeGreaterThan(0);
      expect(codes.every((c) => !c.includes("z"))).toBe(true);
      await page.keyboard.press("Escape");

      const point = await wordPoint(page.locator("#remembered"), "amber");
      await page.mouse.dblclick(point.x, point.y);
      await rememberSelection(page, -80);
      await pressVisible(page, await panelControl(page, ALIGN_ROW, "navigate"), {
        touch: true,
      });
      await expectAligned(page, "#remembered");
      await expectSelectionKept(page);
      await page.locator("#native").focus();
      await page.keyboard.type("gz");
      await expect(page.locator("#native")).toHaveValue("gzEditor words");
    });
  });

  test("the menu keeps its place when a revision shortens the words it held", async ({
    browser,
    serve,
  }) => {
    const source = leafPage(
      "A shortened passage",
      '<h1>Keep the same reading place</h1><div style="height:700px"></div>' +
        '<p id="remembered">The amber passage keeps <strong>its own identity</strong>.</p>' +
        '<div style="height:1400px"></div>',
    );
    const served = await serve(source);
    const context = await browser.newContext({ hasTouch: true });
    const page = await openPage(await context.newPage(), served.baseUrl);
    await page
      .locator("#remembered")
      .evaluate((el) => el.scrollIntoView({ block: "center", behavior: "instant" }));
    const point = await wordPoint(page.locator("#remembered"), "keeps");
    await page.mouse.click(point.x, point.y);
    const held = await page.evaluate(() => {
      const s = getSelection()!;
      (window as Window & { held?: Node | null }).held = s.focusNode;
      return s.focusOffset;
    });
    expect(held).toBeGreaterThan(0);
    const control = await panelControl(page, ALIGN_ROW, "navigate");
    const stamp = await served.publish(
      2,
      source.replace("The amber passage keeps ", "Amber "),
      "Shorten the passage",
    );
    await waitForRevision(page, stamp.revision);
    expect(
      await page.evaluate(() => {
        const node = (window as Window & { held?: Node | null }).held;
        return node instanceof Text && node.isConnected ? node.length : Infinity;
      }),
    ).toBeLessThan(held);
    await control.click();
    await expectAligned(page, "#remembered");
  });

  test("align in the panel stays there without travel", async ({ page, serve }) => {
    const served = await serve(ALIGN_CURRENT_PAGE, {
      events: Array.from({ length: 8 }, (_, i) => ({
        kind: "comment",
        author: "user" as const,
        revision: 1,
        text: `Note ${i}`,
        anchor: { element: "remembered", quote: "amber" },
      })),
    });
    const roots = (await served.readEvents())
      .filter((e) => e.kind === "comment")
      .map((e) => String(e["id"]));
    appendAgentReply(
      served,
      roots[4]!,
      "Choose the follow-up.\n\n" +
        '<lf-group id="reply-ask" label="Which follow-up should be ready?">\n' +
        '<h3 id="reply-ask-h">Which follow-up should be ready?</h3>' +
        '<lf-options id="reply-options"><lf-option id="reply-yes">Ready</lf-option>' +
        '<lf-option id="reply-no">Wait</lf-option></lf-options></lf-group>',
    );
    await openPage(page, served.url);

    await test.step("a row in Threads", async () => {
      await page.keyboard.press("g");
      await page.keyboard.press("Shift+t");
      await panelSettled(page, true, "threads");
      const row = page.locator(".lf-fp-thread").nth(4);
      await row.focus();
      await rendered(page);
      const before = await readEntry(page);
      await page.keyboard.press("g");
      await page.keyboard.press("z");
      await rendered(page);
      await expect(row).toBeFocused();
      await panelSettled(page, true, "threads");
      expect(await readEntry(page)).toEqual(before);
    });

    await test.step("a question in a reply", async () => {
      const view = await openPanelThread(page, roots[4]!);
      const control = view.locator('lf-option[id="reply-yes"]').getByRole("checkbox");
      await control.focus();
      const before = await readEntry(page);
      await page.keyboard.press("g");
      await page.keyboard.press("z");
      await rendered(page);
      await expect(control).toBeFocused();
      expect(await readEntry(page)).toEqual(before);
    });
  });

  test("a nearest landing asks whether its box is already shown", async ({
    page,
    serve,
  }) => {
    const source = leafPage(
      "Room",
      '<button id="fixed" style="position:fixed;left:20px;top:1200px">Fixed</button>' +
        '<div style="height:100px"></div><div style="transform:translateZ(0)">' +
        '<button id="carried" style="position:fixed;left:20px;top:1300px">Carried' +
        '</button></div><div style="height:2000px"></div>' +
        '<div style="overflow-x:clip;height:20px"><div id="box" style="height:100px"></div></div>' +
        '<div style="height:2000px"></div><div id="tall" style="height:5000px"></div>' +
        '<div style="height:1200px"></div>' +
        '<div id="pane" style="height:300px;overflow:auto">' +
        '<div id="whole" style="height:250px"></div><div style="height:600px"></div>' +
        '</div><div style="height:1600px"></div>' +
        '<div id="short-pane" style="height:250px;overflow:auto">' +
        '<div style="height:100px"></div><div id="long" style="height:300px"></div>' +
        '<div style="height:600px"></div></div><div style="height:1600px"></div>' +
        '<button id="edge" style="position:relative">Edge</button>' +
        '<div style="height:1600px"></div>' +
        '<button id="pinned" style="position:fixed;top:500px;right:4px">Pinned</button>' +
        '<div id="mirror" style="width:400px;height:60px;overflow-x:auto;' +
        'overflow-y:hidden;transform:scaleX(-1)">' +
        '<div style="width:1200px;height:40px;position:relative">' +
        '<button id="mirrored" style="position:absolute;left:300px;top:8px;width:96px">' +
        "Mirrored</button></div></div>" +
        '<div style="height:1600px"></div>' +
        '<div id="group" style="overflow:clip;border:1px solid;width:300px">' +
        '<button id="row" style="display:block;width:100%;margin:0">First row</button>' +
        '<button style="display:block;width:100%">Second row</button></div>' +
        '<div style="height:1600px"></div>',
    );
    await openPage(page, (await serve(source)).url);
    await page.setViewportSize({ width: 1280, height: 900 });

    await test.step("a fixed box", async () => {
      expect(await reading.call("landFixed", page)).toBe(100);
    });

    await test.step("a fixed box a transformed box holds", async () => {
      const r = await reading.call("landCarried", page);
      expect(r.before).toBeGreaterThan(900);
      expect(r.y).toBeGreaterThan(0);
      expect(r.seen).toBe(true);
      expect(r.bottom).toBeLessThanOrEqual(r.band + 1);
    });

    await test.step("what the window shows", async () => {
      const r = await reading.call("landPartlyShown", page);
      expect(r.readings).toEqual([
        [true, false],
        [false, false],
      ]);
      expect(r.landed).toBe(true);
      expect(Math.abs(r.top - r.band)).toBeLessThanOrEqual(1);
    });

    await test.step("a box whole in a pane below the window", async () => {
      const r = await reading.call("landWholeInPane", page);
      expect(r.before.bottom).toBeGreaterThan(r.band);
      expect(r.before.shown).toBe(false);
      expect(r.bottom).toBeLessThanOrEqual(r.band + 1);
      expect(r.after).toBe(true);
    });

    await test.step("a box longer than its pane", async () => {
      const r = await reading.call("landLongerThanPane", page);
      expect(r.before.seen).toBe(150);
      expect(r.before.shown).toBe(false);
      expect(r.pane).toBe(100);
      expect(r.seen).toBe(250);
      expect(r.top).toBe(r.before.top);
      expect(r.after).toBe(true);
    });

    await test.step("a ring's room past a side no scroll reaches", async () => {
      const r = await reading.call("ringAtUnreachableEdge", page);
      expect(Math.abs(r.gap - 4)).toBeLessThanOrEqual(0.5);
      expect(r.room).toBeGreaterThan(r.gap);
      expect(r.across).toBe(0);
      expect(r.shown).toBe(true);
    });

    await test.step("a ring's room past a fixed box on a page that scrolls across", async () => {
      const r = await reading.call("ringPastFixedBox", page);
      expect(Math.abs(r.gap - 4)).toBeLessThanOrEqual(0.5);
      expect(r.across).toBeGreaterThan(0);
      expect(r.shown).toBe(true);
    });

    await test.step("a negative margin, beside the panel", async () => {
      const r = await reading.call("landBesideThePanel", page);
      expect(r.margin).toBeLessThan(0);
      expect(r.band).toBeLessThan(r.vh);
      expect(r.bottom).toBeGreaterThan(r.band);
      expect(r.whole).toBe(true);
      expect(r.shown).toBe(true);
      expect(r.moved).toBe(0);
    });

    await test.step("a ring's room a clipping group hides", async () => {
      const r = await reading.call("landInClippingGroup", page);
      expect(r.room).toBeGreaterThan(4);
      expect(r.shown).toBe(true);
      expect(r.moved).toBe(0);
    });

    await test.step("a ring's room past a mirrored pane's edge it scrolls toward", async () => {
      const r = await reading.call("landInMirroredPane", page);
      expect(Math.abs(r.before.gap - 4)).toBeLessThanOrEqual(0.5);
      expect(r.before.shown).toBe(false);
      expect(r.scrolled).toBeGreaterThan(0);
      expect(Math.abs(r.gap - r.room)).toBeLessThanOrEqual(1);
      expect(r.shown).toBe(true);
    });
  });

  test("nested panes land a tall item's opening and closing edges through outer scrollers", async ({
    page,
    serve,
  }) => {
    const lines = "A line in the current item.\n".repeat(80);
    const source = leafPage(
      "A tall item two panes deep",
      '<h1>Read the opening</h1><div style="height:700px"></div>' +
        '<div id="outer" data-bound="start" style="height:300px;overflow:auto">' +
        '<div style="height:200px"></div>' +
        '<div id="inner" data-bound="start" style="height:250px;overflow:auto;scroll-padding-top:24px">' +
        `<pre id="tall" tabindex="0" style="margin:0">${lines}</pre>` +
        '<div style="height:600px"></div></div><div style="height:1000px"></div></div>' +
        '<div id="outer-reading" data-bound="start" style="height:300px;overflow:auto">' +
        '<div style="height:300px"></div>' +
        '<div id="inner-reading" data-bound="start" style="height:250px;overflow:auto">' +
        `<pre id="tall-ending" style="margin:0">${lines}</pre>` +
        '<div style="height:400px"></div></div><div style="height:500px"></div></div>' +
        '<div style="height:3000px"></div>',
    );
    await openPage(page, (await serve(source)).url);
    await resized(page, 1440, 900);
    await page.emulateMedia({ reducedMotion: "reduce" });

    await test.step("g z on a tall item two panes deep lands its opening", async () => {
      await page
        .locator("#tall")
        .evaluate((el) => (el as HTMLElement).focus({ preventScroll: true }));
      await page.evaluate(() => {
        const outer = document.querySelector("#outer")!;
        window.scrollTo({
          top: outer.getBoundingClientRect().top + scrollY + 100,
          behavior: "instant",
        });
        document.querySelector("#inner")!.scrollTop = 300;
      });
      await scrollSettled(page);
      expect((await page.locator("#tall").boundingBox())!.y).toBeLessThan(0);
      const hist = await readEntry(page);
      await page.keyboard.press("g");
      await page.keyboard.press("z");
      await scrollSettled(page);
      await expectAligned(page, "#tall");
      expect(await page.locator("#inner").evaluate((b) => b.scrollTop)).toBe(0);
      await expect(page.locator("#tall")).toBeFocused();
      const afterHist = await readEntry(page);
      expect([afterHist.length, afterHist.key]).toEqual([hist.length, hist.key]);
    });

    await test.step("end landing reveals a tall item's closing edge through outer scrollers", async () => {
      const r = await reading.call("landEnd", page.locator("#tall-ending"), [
        "#inner-reading",
        "#outer-reading",
      ]);
      expect(r.height).toBeGreaterThan(600);
      expect(r.offsets.every((offset) => offset > 0)).toBe(true);
      expect(
        r.bands.every((band) => band.top <= r.ending && r.ending <= band.bottom + 1),
      ).toBe(true);
    });
  });

  for (const [alignment, quarterTurn] of [
    ["nearest", "enclosing"],
    ["start", "owning"],
  ] as const) {
    test(`vertical landing crosses a quarter turn without changing horizontal reading (${alignment}, ${quarterTurn})`, async ({
      page,
      serve,
    }) => {
      const targetMarkup =
        '<p id="quarter-target" tabindex="0" style="width:120px;height:30px;margin:0 0 0 40px">Opening words</p>' +
        '<div style="width:600px;height:1200px"></div>';
      const inner =
        '<div id="quarter-inner" data-bound="start" ' +
        'style="width:180px;height:180px;overflow:auto;margin-left:40px;' +
        'transform:translateY(180px) rotate(-90deg);transform-origin:left top">' +
        targetMarkup +
        '</div><div style="width:600px;height:1200px"></div>';
      const source = leafPage(
        "Vertical travel through a quarter turn",
        '<h1>Reveal the reading place</h1><div style="height:900px"></div>' +
          '<div id="quarter-port" data-bound="start" ' +
          'style="width:300px;height:300px;overflow:auto;' +
          'transform:translateX(300px) rotate(90deg);transform-origin:left top">' +
          (quarterTurn === "owning" ? targetMarkup : inner) +
          '</div><div style="height:1600px"></div>',
      );
      await openPage(page, (await serve(source)).url);
      await page.emulateMedia({ reducedMotion: "reduce" });
      const target = page.locator("#quarter-target");
      const before = await reading.call("scrollAcrossAndFocus", target);
      expect(before.top).toBeGreaterThan(before.height);
      expect(before.axes).toEqual(quarterTurn === "owning" ? [0] : [1, 0]);
      expect(before.offsets.every(([left]) => left! > 0)).toBe(true);
      await reading.call("landBy", target, alignment);
      const after = await reading.call("landingRead", target);
      expect(after.rect.top).toBeGreaterThanOrEqual(after.band.top - 1);
      const extent = alignment === "start" ? after.rect.top + 1 : after.rect.bottom;
      expect(extent).toBeLessThanOrEqual(after.band.bottom + 1);
      expect(after.offsets).toEqual(before.offsets);
      expect(after.history).toEqual(before.history);
      await expect(target).toBeFocused();
    });
  }

  test("restore selection reveals backward passage, keeps Back place and native editing", async ({
    page,
    serve,
  }) => {
    await openPage(page, (await serve(RESTORE_SELECTION_PAGE)).url);

    await test.step("Back keeps the place read before disclosure reveal reshaped above it", async () => {
      await page.emulateMedia({ reducedMotion: "reduce" });
      await selectRememberedBackwards(page);
      await page.keyboard.press("Escape");
      await page.locator("#selected-details summary").click();
      await page.locator("#away").scrollIntoViewIfNeeded();
      const before = await page.evaluate(() => scrollY);
      const stood = await page
        .locator("#away")
        .evaluate((node) => node.getBoundingClientRect().top);
      await page.keyboard.press("g");
      await page.keyboard.press("v");
      await page.waitForFunction(() =>
        getSelection()?.toString().includes("amber passage"),
      );
      expect(await page.evaluate(() => scrollY)).toBeLessThan(before - 300);
      await page.goBack();
      await page.waitForFunction(
        (top: number) =>
          Math.abs(document.getElementById("away")!.getBoundingClientRect().top - top) <
          2,
        stood,
      );
      await waitNavIdle(page);
      await page.emulateMedia({ reducedMotion: "no-preference" });
      await page.evaluate(() => window.scrollTo({ top: 0, behavior: "instant" }));
      await scrollSettled(page);
    });

    await test.step("backward selection reserves v, restores across Back/native editing, and updates on Shift+ArrowRight", async () => {
      await selectRememberedBackwards(page);
      await page.keyboard.press("Escape");
      await page.locator("#selected-details summary").click();
      await page.locator("#away").scrollIntoViewIfNeeded();
      await page.keyboard.press("g");
      await expect(page.locator(CHIPS).first()).toBeVisible();
      const codes = await allChipCodes(page);
      expect(codes.length).toBeGreaterThan(0);
      expect(codes.every((c) => !c.includes("v"))).toBe(true);
      await page.keyboard.press("v");
      await expect(page.locator("#selected-details")).toHaveAttribute("open", "");
      await page.waitForFunction(
        () =>
          getSelection()?.toString() === "The amber passage keeps its own identity.",
      );
      await expectBackwardSelection(page);
      expect((await page.locator("#remembered").boundingBox())!.y).toBeLessThan(700);

      await page.goBack();
      await page.waitForFunction(() => scrollY > 700);
      await page.keyboard.press("g");
      await page.keyboard.press("v");
      await page.waitForFunction(
        () =>
          getSelection()?.toString() === "The amber passage keeps its own identity.",
      );

      const native = page.locator("#native");
      await native.focus();
      await native.selectText();
      await page.keyboard.type("gv");
      await expect(native).toHaveValue("gv");
      await page.keyboard.press("Escape");
      await page.locator("h1").click();
      await page.keyboard.press("g");
      await page.keyboard.press("v");
      await page.waitForFunction(
        () =>
          getSelection()?.toString() === "The amber passage keeps its own identity.",
      );
      await page.keyboard.press("Shift+ArrowRight");
      await page.waitForFunction(
        () => getSelection()?.toString() === "he amber passage keeps its own identity.",
      );
      await page.keyboard.press("Escape");
      await page.keyboard.press("g");
      await page.keyboard.press("v");
      await page.waitForFunction(
        () => getSelection()?.toString() === "he amber passage keeps its own identity.",
      );
      expect(takeBrowserErrors(page)).toEqual([]);
    });
  });

  test("restore selection rebinds revisions and refuses missing or ambiguous words", async ({
    page,
    serve,
  }) => {
    const served = await serve(RESTORE_SELECTION_PAGE);
    await openPage(page, served.baseUrl);
    await selectRememberedBackwards(page);
    await page.keyboard.press("Escape");

    const revised = RESTORE_SELECTION_PAGE.replace(
      "<strong>its own identity</strong>",
      "<em>its own identity</em>",
    );
    await served.publish(2, revised, "new inline markup");
    await told(page);
    await expect(page.locator("#remembered em")).toBeVisible();
    await page.keyboard.press("g");
    await page.keyboard.press("v");
    await page.waitForFunction(
      () => getSelection()?.toString() === "The amber passage keeps its own identity.",
    );
    await expectBackwardSelection(page);
    await page.keyboard.press("Escape");

    const missing = revised.replace(
      "The amber passage keeps <em>its own identity</em>.",
      "The original subject was removed.",
    );
    await served.publish(3, missing, "removed that passage");
    await told(page);
    await expect(page.locator("#remembered")).toHaveText(
      "The original subject was removed.",
    );
    await page.keyboard.press("g");
    await page.keyboard.press("v");
    await expect(panelField(page)).toHaveAttribute(
      "placeholder",
      "That selected passage is unavailable on this version",
    );
    expect(await page.evaluate(() => getSelection()?.toString())).toBe("");

    const duplicated = revised.replace(
      '<p id="remembered">The amber passage keeps <em>its own identity</em>.</p>',
      '<p id="remembered">The selected passage ' +
        "The amber passage keeps <em>its own identity</em>. " +
        "The violet passage belongs to another subject. The selected passage " +
        '<span id="copy">The amber passage keeps <em>its own identity</em>.</span> ' +
        "The violet passage belongs to another subject.</p>",
    );
    await served.publish(4, duplicated, "ambiguous repeated words");
    await told(page);
    await expect(page.locator("#copy")).toBeVisible();
    await page.keyboard.press("g");
    await page.keyboard.press("v");
    await expect(panelField(page)).toHaveAttribute(
      "placeholder",
      "That selected passage is unavailable on this version",
    );
    expect(await page.evaluate(() => getSelection()?.toString())).toBe("");
    expect(takeBrowserErrors(page)).toEqual([]);
  });

  test("restore selection has touch route and does not carry draft", async ({
    browser,
    serve,
  }) => {
    const served = await serve(RESTORE_SELECTION_PAGE);
    const context = await browser.newContext({
      viewport: { width: 390, height: 844 },
      hasTouch: true,
    });
    const page = await openPage(await context.newPage(), served.url);
    const point = await wordPoint(page.locator("#remembered"), "amber");
    await page.mouse.dblclick(point.x, point.y);
    await expect(selectionField(page)).toBeVisible();
    const selected = await page.evaluate(() => getSelection()?.toString() ?? "");
    expect(selected).toBeTruthy();
    await rendered(page);
    await page.keyboard.press("Escape");

    await page.locator("#other").click({ modifiers: ["Alt"] });
    const editor = page.locator(".lf-response-control");
    await writeField(editor, "Words about the violet subject");
    await page.keyboard.press("Escape");
    await page.locator("#away").scrollIntoViewIfNeeded();

    await page.locator(".lf-fp-icon").tap();
    await panelSettled(page, true, "threads");
    await page.keyboard.press("g");
    await page.keyboard.press("v");
    await page.waitForFunction(
      (expected: string) => getSelection()?.toString() === expected,
      selected,
    );
    await page.keyboard.press("Escape");
    await page.locator("#away").scrollIntoViewIfNeeded();
    await (await panelControl(page, "command:selection.restore", "navigate")).tap();
    await page.waitForFunction(
      (expected: string) => getSelection()?.toString() === expected,
      selected,
    );
    await expect(page.locator(PANEL)).not.toHaveAttribute("data-lf-open", /./);
    await page.keyboard.press("Escape");
    await page.keyboard.press("g");
    await page.keyboard.press("i");
    await expect(editor).toBeFocused();
    await expect(editor).toHaveJSProperty("value", "Words about the violet subject");
    await expect(editor).toHaveAttribute("aria-label", /violet/);
    await page.keyboard.type("gv");
    await expect(editor).toHaveJSProperty("value", "Words about the violet subjectgv");
    await page.keyboard.press("Escape");
    await page.keyboard.press("g");
    await page.keyboard.press("Shift+v");
    await expect(page.locator(panelView("versions"))).toBeVisible();
    expect(takeBrowserErrors(page)).toEqual([]);
  });

  test("restore selection reveals a filtered diff datum", async ({ page, serve }) => {
    await openPage(page, (await serve(DIFF_PAGE)).url);
    const line = page
      .locator("lf-diff [data-line]")
      .filter({ hasText: "window: 60" })
      .first();
    await line.scrollIntoViewIfNeeded();
    const point = await wordPoint(line, "window");
    await page.mouse.dblclick(point.x, point.y);
    const selected = await page.evaluate(() => getSelection()?.toString() ?? "");
    expect(selected).toBeTruthy();
    await expect(page.locator(".lf-anchored-comment-box")).toBeVisible();
    await page.keyboard.press("Escape");
    const search = page.locator('lf-diff input[name="diff-search"]');
    await writeField(search, "Dockerfile");
    await expect(line).not.toBeVisible();
    await page.locator("h1").click();
    await page.keyboard.press("g");
    await page.keyboard.press("v");
    await expect(line).toBeVisible();
    await expect(search).toHaveJSProperty("value", "");
    await page.waitForFunction(
      (expected: string) => getSelection()?.toString() === expected,
      selected,
    );
    expect(takeBrowserErrors(page)).toEqual([]);
  });

  for (const cancel of [false, true] as const) {
    test(`restore selection failed datum hydration leaves history untouched (cancel=${cancel})`, async ({
      page,
      serve,
    }) => {
      const authored = leafPage(
        "Selected data line",
        '<h1>Review</h1><lf-diff id="patch" source="review-patch">' +
          '</lf-diff><div style="height:1600px"></div><p id="away">Read here.</p>',
      );
      const patch =
        "diff --git a/app.py b/app.py\n--- a/app.py\n+++ b/app.py\n" +
        '@@ -1 +1 @@\n-return "old"\n+return "amber"\n';
      const served = await serve(authored);
      await served.setData("review-patch", patch);
      await openPage(page, served.baseUrl);
      const line = page.locator("lf-diff [data-lf-datum-label='app.py · new line 1']");
      await expect(line).toContainText("amber");
      const point = await wordPoint(line, "amber");
      await page.mouse.dblclick(point.x, point.y);
      await expect(page.locator(".lf-anchored-comment-box")).toBeVisible();
      await page.keyboard.press("Escape");
      await page.locator("lf-diff summary").click();

      await diffHolds.call("holdDiffs", page);
      await served.setData("review-patch", {
        files: [{ path: "app.py", patch: patch.replace("amber", "violet") }],
      });
      await told(page);
      await expect(line).toHaveCount(0);
      await page.locator("#away").scrollIntoViewIfNeeded();
      const before = await readEntry(page);
      await page.keyboard.press("g");
      await page.keyboard.press("v");
      await diffHolds.waitFor("holds", page, [1], { polling: PROBE_POLL_MS });
      expect([before.length, before.key]).toEqual(
        await readEntry(page).then((e) => [e.length, e.key]),
      );
      if (cancel) {
        await page.keyboard.press("Escape");
      }
      await diffHolds.call("releaseDiffs", page);
      await expect(line).toContainText("violet");
      if (!cancel) {
        await expect(panelField(page)).toHaveAttribute(
          "placeholder",
          /^That selected passage is unavailable on this version/,
        );
      }
      await rendered(page);
      expect([before.length, before.key]).toEqual(
        await readEntry(page).then((e) => [e.length, e.key]),
      );
      expect(await page.evaluate(() => getSelection()?.toString())).toBe("");
      expect(takeBrowserErrors(page)).toEqual([]);
    });
  }

  test("restore selection across views keeps the source history entry", async ({
    page,
    serve,
  }) => {
    const html = leafPage(
      "Return across views",
      '<h1>Review two views</h1><lf-tabs id="views">' +
        '<lf-tab id="first" label="First"><p id="remembered">' +
        "The amber passage keeps <strong>its own identity</strong>.</p>" +
        '<div style="height:3000px"></div></lf-tab>' +
        '<lf-tab id="second" label="Second"><div style="height:1800px"></div>' +
        '<p id="away">Read this other view.</p><div style="height:1300px"></div>' +
        "</lf-tab></lf-tabs>",
    );
    await openPage(page, (await serve(html)).url);
    await selectRememberedBackwards(page);
    await page.keyboard.press("Escape");
    await page.getByRole("tab", { name: "Second", exact: true }).click();
    await page.locator("#away").click();
    const before = await readEntry(page);
    expect(before.url.endsWith("#second")).toBe(true);
    await page.keyboard.press("g");
    await page.keyboard.press("v");
    await page.waitForFunction(() =>
      getSelection()?.toString().includes("amber passage"),
    );
    await expect(page.getByRole("tab", { name: "First", exact: true })).toHaveAttribute(
      "aria-selected",
      "true",
    );
    expect(await page.evaluate(() => location.hash)).toBe("#first");
    expect(await page.evaluate(() => history.length)).toBe(before.length + 1);

    await page.goBack();
    await expect(
      page.getByRole("tab", { name: "Second", exact: true }),
    ).toHaveAttribute("aria-selected", "true");
    expect(page.url()).toBe(before.url);
    await page.waitForFunction(
      (offset: number) => Math.abs(scrollY - offset) < 2,
      before.scroll,
    );
    expect((await readEntry(page)).key).toBe(before.key);

    await page.goForward();
    await expect(page.getByRole("tab", { name: "First", exact: true })).toHaveAttribute(
      "aria-selected",
      "true",
    );
    await page.waitForFunction(() =>
      getSelection()?.toString().includes("amber passage"),
    );
    expect(takeBrowserErrors(page)).toEqual([]);
  });

  test("restore selection tracks late native adjustment and retires write provenance", async ({
    browser,
    serve,
  }) => {
    const served = await serve(RESTORE_SELECTION_PAGE);
    const context = await browser.newContext({
      viewport: { width: 1200, height: 900 },
      hasTouch: true,
    });
    const page = await openPage(await context.newPage(), served.url);
    const point = await wordPoint(page.locator("#remembered"), "identity");
    await page.mouse.dblclick(point.x, point.y);
    await expect(selectionField(page)).toBeVisible();
    const initial = await page.evaluate(() => getSelection()?.toString() ?? "");
    expect(initial).toBeTruthy();
    expect(initial).not.toBe("amber");
    await page.evaluate(async () => {
      const word = document.querySelector("#remembered")!.firstChild as Text;
      const changed = new Promise<void>((resolve) =>
        document.addEventListener("selectionchange", () => resolve(), { once: true }),
      );
      getSelection()!.setBaseAndExtent(word, 4, word, 9);
      await changed;
    });
    await page.keyboard.press("Escape");
    await page.keyboard.press("g");
    await page.keyboard.press("v");
    await page.waitForFunction(() => getSelection()?.toString() === "amber");

    for (const end of [17, 9] as const) {
      await page.evaluate(async (offset: number) => {
        const changed = new Promise<void>((resolve) =>
          document.addEventListener("selectionchange", () => resolve(), { once: true }),
        );
        getSelection()!.extend(
          document.querySelector("#remembered")!.firstChild!,
          offset,
        );
        await changed;
      }, end);
    }
    await page.keyboard.press("Escape");
    await page.keyboard.press("g");
    await page.keyboard.press("v");
    await page.waitForFunction(() => getSelection()?.toString() === "amber");
    expect(takeBrowserErrors(page)).toEqual([]);
  });

  test("closing a surface leaves the next tab where the user is reading", async ({
    page,
    serve,
  }) => {
    await openPage(page, (await serve(READING_CONTROLS_PAGE)).url);
    const threads = page.locator(panelView("threads"));
    const reference = page.locator(".lf-command-reference");
    const pageMap = page.getByRole("dialog", { name: "Page Map", exact: true });

    const surfaces: readonly [string, () => Promise<void>][] = [
      [
        "threads",
        async () => {
          await page.keyboard.press("g");
          await page.keyboard.press("Shift+t");
          await expect(threads).toBeFocused();
          await page.keyboard.press("Escape");
          await panelSettled(page, false);
        },
      ],
      [
        "reference",
        async () => {
          await page.keyboard.press("?");
          await expect(reference).toBeVisible();
          await page.keyboard.press("Escape");
          await expect(reference).toBeHidden();
        },
      ],
      [
        "page map by Escape",
        async () => {
          await page.keyboard.press("g");
          await page.keyboard.press("Shift+p");
          await expect(pageMap).toBeVisible();
          await page.keyboard.press("Escape");
          await expect(pageMap).toBeHidden();
        },
      ],
      [
        "page map by its Close",
        async () => {
          await page.keyboard.press("g");
          await page.keyboard.press("Shift+p");
          await expect(pageMap).toBeVisible();
          await pageMap.getByRole("button", { name: "Close Page Map" }).click();
          await expect(pageMap).toBeHidden();
        },
      ],
    ];

    for (const [surface, close] of surfaces) {
      await test.step(surface, async () => {
        await focusInPage.call("releaseFocus", page);
        await page.evaluate(() => document.getElementById("p40")!.scrollIntoView());
        await pageAtRest(page);
        const before = await page.evaluate(() => document.scrollingElement!.scrollTop);
        await close();
        expect(
          await page.evaluate(() => document.activeElement === document.body),
        ).toBe(true);
        expect(await page.evaluate(() => document.scrollingElement!.scrollTop)).toBe(
          before,
        );
        await page.keyboard.press("Tab");
        await expect(page.locator("#next-control")).toBeFocused();
        expect(
          await page.evaluate(
            () => document.querySelectorAll("main [tabindex]").length,
          ),
        ).toBe(0);
        await page.keyboard.press("Escape");
      });
    }
  });

  test(
    "a landing that moves nothing stops a scroll still under way",
    { tag: "@firefox" },
    async ({ page, serve }) => {
      const filler = times(3, (n) => `<p>Filler paragraph ${n}.</p>`);
      const rows = times(
        200,
        (n) =>
          `<p>Line ${n} of the incident, long enough to read as its own passage.</p>`,
      );
      const source = leafPage(
        "Landing during a scroll",
        `${filler}<h2 id="section"><span id="named">The section</span> the reader landed on</h2>` +
          `<div id="log" data-bound="start" style="height: 400px">${rows}</div>${filler.repeat(20)}`,
      );
      await openPage(page, (await serve(source)).url);
      await page.emulateMedia({ reducedMotion: "no-preference" });
      await resized(page, 1280, 800);
      await page.evaluate(() => {
        location.hash = "section";
      });
      await scrollSettled(page);
      await rendered(page);
      const pageTop = await page.evaluate(() => document.scrollingElement!.scrollTop);
      await page.evaluate(async () => {
        const log = document.getElementById("log")!;
        log.scrollTo({ top: log.scrollHeight, behavior: "smooth" });
        const frame = () => new Promise<void>((r) => requestAnimationFrame(() => r()));
        while (log.scrollTop < 20) await frame();
        location.hash = "named";
      });
      await scrollSettled(page);
      await rendered(page);
      const after = await page.evaluate(() => {
        const log = document.getElementById("log")!;
        return {
          log: log.scrollTop,
          limit: log.scrollHeight - log.clientHeight,
          page: document.scrollingElement!.scrollTop,
        };
      });
      expect(Math.abs(after.page - pageTop)).toBeLessThanOrEqual(2);
      expect(after.log).toBeLessThan(after.limit - 200);
    },
  );

  test(
    "history returns a selection across lines of a diff",
    { tag: "@firefox" },
    async ({ page, serve }) => {
      const served = await serve(
        leafPage(
          "Selection across lines",
          '<h1 id="title">Wording</h1><lf-diff id="patch" source="patch-data"></lf-diff>' +
            '<div style="height:1600px"></div>' +
            '<lf-group id="ask" label="Which route?"><h2>Which route?</h2>' +
            '<lf-options id="routes"><lf-option id="left">Left</lf-option>' +
            '<lf-option id="right">Right</lf-option></lf-options></lf-group>',
        ),
        { packages: ["diff"] },
      );
      await served.setData(
        "patch-data",
        "diff --git a/AGENTS.md b/AGENTS.md\n--- a/AGENTS.md\n+++ b/AGENTS.md\n" +
          "@@ -10,2 +10,3 @@\n Text in the tree says what holds now.\n" +
          "-Old wording.\n+Instructions must reach a reader who has only\n" +
          "+that text and the files it points to.\n",
      );
      await openPage(page, served.url);
      const first = lineKey(
        "AGENTS.md",
        "new",
        "Instructions must reach a reader who has only",
      );
      const last = lineKey("AGENTS.md", "new", "that text and the files it points to.");
      await page.locator("#patch").evaluate(
        (diff, [k1, k2]: readonly [string, string]) => {
          const at = (
            key: string,
            word: string,
            after: number,
          ): readonly [Text, number] => {
            const line = diff.querySelector(`[data-lf-datum='${key}']`)!;
            const walk = document.createTreeWalker(line, NodeFilter.SHOW_TEXT);
            for (let node = walk.nextNode(); node; node = walk.nextNode()) {
              const t = node as Text;
              const i = t.data.indexOf(word);
              if (i >= 0) return [t, i + after * word.length];
            }
            throw new Error(`missing ${word} in ${key}`);
          };
          const [from, to] = [at(k1, "reach", 0), at(k2, "files", 1)];
          getSelection()!.setBaseAndExtent(from[0], from[1], to[0], to[1]);
        },
        [first, last] as const,
      );
      const words = await reading.call("selectedWords", page);
      expect(words).toBeTruthy();
      expect(words!.startsWith("reach")).toBe(true);
      expect(words!.endsWith("files")).toBe(true);
      await page.keyboard.press("q");
      await expect(page.locator("#ask")).toBeFocused();
      await waitNavIdle(page);
      await page.goBack();
      await reading.waitFor("selects", page, [words!], { polling: PROBE_POLL_MS });
    },
  );

  test("a visit whose address drops its fragment doesn't land on it later", async ({
    browser,
    serve,
  }) => {
    const html = leafPage(
      "Late landing",
      '<h1 id="top">Late landing</h1><lf-arrival-hold id="hold"></lf-arrival-hold>' +
        '<div style="height:2600px"></div>' +
        '<p id="target">The fragment target.</p><div style="height:1600px"></div>',
    );
    const served = await serve(html, { files: ARRIVAL_HOLD_FILES });

    for (const how of ["push", "replace"] as const) {
      await test.step(how, async () => {
        const page = await browser.newPage();
        await page.goto(`${served.url}#target`);
        await waitUntilPresented(page);
        await page.waitForFunction(
          () =>
            typeof (window as Window & { __arrived?: unknown }).__arrived ===
            "function",
        );
        await page.evaluate((method: "push" | "replace") => {
          history[`${method}State`](null, "", location.pathname + location.search);
          window.scrollTo({ top: 0, behavior: "instant" });
          (window as unknown as { __arrived: () => void }).__arrived();
        }, how);
        await waitUntilReady(page);
        await scrollSettled(page);
        expect(await page.evaluate(() => scrollY)).toBeLessThan(50);
      });
    }
  });

  test("a traversal left before its part is drawn doesn't travel to it", async ({
    page,
    serve,
  }) => {
    const html = leafPage(
      "Items",
      `
<h1 id="top">Items</h1>
<p><a id="to-part" href="#items:a/2">Part 2 of item a</a></p>
<lf-item-link id="jump" for="items" key="b/1"></lf-item-link>
<lf-items id="items"></lf-items>
<div style="height:1600px"></div>
`,
    );
    const served = await serve(html, { files: ITEMS_FILES });
    await openPage(page, served.baseUrl);
    await page.locator("#to-part").click();
    await page.waitForURL(/#items:a\/2$/);
    await page.locator("#top").scrollIntoViewIfNeeded();
    await page.locator("#jump button").click();
    await page.waitForURL(/#items:b\/1$/);
    await expect(page.locator('#items [data-item="b"][data-part="1"]')).toBeFocused();
    await waitNavIdle(page);
    await page.evaluate(() => {
      (window as Window & { __holdReveal?: boolean }).__holdReveal = true;
    });
    await page.goBack();
    await page.waitForFunction(
      () =>
        ((window as Window & { __reveals?: (() => void)[] }).__reveals?.length ?? 0) ===
        1,
    );
    await page.evaluate(() => {
      history.pushState(null, "", location.pathname + location.search);
      window.scrollTo({ top: 0, behavior: "instant" });
      (window as unknown as { __reveals: (() => void)[] }).__reveals[0]!();
    });
    await expect(page.locator('#items [data-item="a"][data-part="2"]')).toBeAttached();
    await scrollSettled(page);
    expect(await page.evaluate(() => scrollY)).toBeLessThan(50);
  });

  test("a box put back keeps the reader's first scroll", async ({ page, serve }) => {
    const served = await serve(
      leafPage("A box put back", "<h1>Box</h1><section></section><aside></aside>"),
    );
    await openPage(page, served.url);
    expect(await reading.call("putBoxBack", page)).toBe(260);
  });
});
