/** Code blocks and document readers: line references, wrapping, notes, and
 *  excerpts in `lf-code`, and switching `lf-text-document` between rendered and
 *  source readings across live updates, search, tabs, and offline export. */
import fs from "node:fs";
import path from "node:path";
import { pathToFileURL } from "node:url";
import type { Frame, Locator, Page } from "playwright/test";
import type * as Anchors from "../../../in_page/anchors.ts";
import type * as WidgetTrips from "../../../in_page/widget_trips.ts";
import type * as WidgetsCodeAndDocuments from "../../../in_page/widgets_code_and_documents.ts";
import {
  expectCommentNotes,
  openDevtools,
  openPanelThread,
  selectWords,
  writeField,
} from "../../harness/actions.ts";
import { expect, test } from "../../harness/fixtures.ts";
import { inPage } from "../../harness/in-page.ts";
import {
  leafPage,
  runLeaf,
  type ServedPage,
  type ServeFixture,
} from "../../harness/serve.ts";
import { REPO_ROOT, SERVED_TIMEOUT_MS } from "../../harness/session.ts";
import {
  allowClipboard,
  contentFrameOf,
  copiedText,
  heldFrames,
  holdMatching,
  holdRoutes,
  openPage,
  rendered,
  resized,
  roundTrip,
  scrollSettled,
  select,
  sending,
  told,
  waitForRevision,
  waitUntilReady,
  wordBox,
} from "../../harness/waits.ts";
import { confirmingResizeNotices } from "../../harness/watches.ts";
import { expectNear } from "../margin/helpers.ts";
import { commentNote } from "../navigation/helpers.ts";
import { readiness } from "../startup/helpers.ts";
import { boxOf } from "./helpers.ts";

test.use({ watchShifts: false });

const anchorsInPage = inPage<typeof Anchors>("tests/in_page/anchors.js");
const widgetTrips = inPage<typeof WidgetTrips>("tests/in_page/widget_trips.js");
const widgetsCodeAndDocuments = inPage<typeof WidgetsCodeAndDocuments>(
  "tests/in_page/widgets_code_and_documents.js",
);

interface DocsWindow extends Window {
  __lfFrameScrollStill?: { at: number; frames: number };
  tops?: number[];
  drawnRuns?: number[];
  opened?: [number, number][];
  linesAsked?: number;
  order?: string[];
  firstDocument?: Element;
  __sameDocument?: boolean;
  heldDraws?: (() => void)[];
  earlier?: boolean;
  steps?: number;
  rowRecords?: MutationRecord[];
}

const ROWS = "#log .lf-text-document-run > *";
const RENDERED_DOCS = "lf-text-document[data-lf-rendered]:has(.lf-text-document-run)";

const LONG_RULES = Array.from(
  { length: 40 },
  (_, i) => `Paragraph ${i + 1} of the quoted rules.`,
).join("\n\n");
const SHOW_ALL_RULES = `Show all ${LONG_RULES.split("\n").length} lines`;

const DOCUMENT_IN: Readonly<Record<"tab" | "details", string>> = {
  tab:
    '<lf-tabs id="docs" list="side"><lf-tab id="tab-long" label="Long">{document}' +
    '</lf-tab><lf-tab id="tab-other" label="Other"><p>The other tab.</p></lf-tab></lf-tabs>',
  details: "<details open><summary>Long</summary>{document}</details>",
};

const DOCUMENT_PAGE = leafPage(
  "A document",
  '<h1>Documents</h1><lf-text-document id="doc" source="doc-text" preview="markdown"></lf-text-document>',
);

const docTab = (scope: Locator | Page, name: string) =>
  scope.getByRole("tab", { name, exact: true });

const docPanel = (scope: Locator, name: "Preview" | "Source") =>
  scope.getByRole("tabpanel", { name, exact: true });

const documentTabs = (count: number, extraAttrs = "") =>
  `<lf-tabs id="docs" list="side">${Array.from(
    { length: count },
    (_, at) =>
      `<lf-tab id="tab-${at}" label="Doc ${at}"><lf-text-document id="doc-${at}" source="text-${at}"${extraAttrs ? ` ${extraAttrs}` : ""}></lf-text-document></lf-tab>`,
  ).join("")}</lf-tabs>`;

async function submitDraftComment(
  page: Page,
  text: string,
  what: string,
): Promise<void> {
  await writeField(page.locator(".lf-anchored-comment-box-draft leaf-text"), text);
  await sending(page, what, () => page.keyboard.press("ControlOrMeta+Enter"));
}

const readLineNumber = (row: Locator) =>
  row.evaluate((el) => {
    const number = getComputedStyle(el, "::before");
    const words = document.createRange();
    words.selectNodeContents(el);
    return {
      content: number.content,
      end: Number.parseFloat(number.left) + Number.parseFloat(number.width),
      words: words.getBoundingClientRect().left - el.getBoundingClientRect().left,
    };
  });

const countTokensIn = (page: Page, selector: string) =>
  page.evaluate((sel: string) => {
    const box = document.querySelector(sel)!;
    let count = 0;
    for (const [name, highlight] of CSS.highlights) {
      if (name.startsWith("lf-token-")) {
        for (const range of highlight)
          if (box.contains(range.startContainer)) count += 1;
      }
    }
    return count;
  }, selector);

async function selectWordIn(page: Page, locator: Locator, word: string): Promise<void> {
  const box = await wordBox(locator, word);
  const y = box.y + box.height / 2;
  await select(page, [box.x, y], [box.right, y]);
}

async function scrollSettledFrame(frame: Frame): Promise<void> {
  await frame.evaluate(() => delete (window as DocsWindow).__lfFrameScrollStill);
  const handle = await frame.waitForFunction(
    () => {
      const box = document.scrollingElement;
      if (!box) return false;
      const win = window as DocsWindow;
      const at = box.scrollTop;
      const held = win.__lfFrameScrollStill;
      win.__lfFrameScrollStill =
        held && held.at === at ? { at, frames: held.frames + 1 } : { at, frames: 0 };
      return win.__lfFrameScrollStill.frames >= 3;
    },
    undefined,
    { timeout: SERVED_TIMEOUT_MS },
  );
  await handle.dispose();
}

async function drawnNumbers(
  page: Page,
  documentId: string,
): Promise<[number, string][]> {
  const cdp = await openDevtools(page);
  const snapshot = (await cdp.send("DOMSnapshot.captureSnapshot", {
    computedStyles: [],
  })) as {
    strings: string[];
    documents: {
      nodes: { parentIndex: number[]; nodeName: number[]; attributes: number[][] };
      layout: { nodeIndex: number[]; text: number[] };
    }[];
  };
  const { strings } = snapshot;
  const { nodes, layout } = snapshot.documents[0]!;
  const parents = nodes.parentIndex;
  const names = nodes.nodeName.map((n) => strings[n]!);
  const attrs = nodes.attributes.map((pairs) =>
    Object.fromEntries(
      Array.from({ length: pairs.length / 2 }, (_, i) => [
        strings[pairs[i * 2]!]!,
        strings[pairs[i * 2 + 1]!]!,
      ]),
    ),
  );
  const within = (node: number): boolean => {
    for (let cur = node; cur >= 0; cur = parents[cur]!) {
      if (attrs[cur]?.["id"] === documentId) return true;
    }
    return false;
  };
  const runs = new Set(
    attrs
      .map((held, i) =>
        (held["class"] ?? "").split(/\s+/).includes("lf-text-document-run") && within(i)
          ? i
          : -1,
      )
      .filter((i) => i >= 0),
  );
  const line = new Map<number, number>();
  for (let node = 0; node < parents.length; node += 1) {
    if (runs.has(parents[node]!) && names[node] === "DIV")
      line.set(node, line.size + 1);
  }
  const result: [number, string][] = [];
  for (let i = 0; i < layout.nodeIndex.length; i += 1) {
    const textIdx = layout.text[i]!;
    if (textIdx < 0) continue;
    const node = layout.nodeIndex[i]!;
    const parent = parents[node]!;
    if (names[node] === "::before" && line.has(parent)) {
      result.push([line.get(parent)!, strings[textIdx]!]);
    }
  }
  return result;
}

const runsLeftToRight = (locator: Locator) =>
  locator.evaluate((element) => {
    const lefts: number[] = [];
    const at = new Range();
    const texts = document.createTreeWalker(element, NodeFilter.SHOW_TEXT);
    for (
      let text = texts.nextNode() as Text | null;
      text;
      text = texts.nextNode() as Text | null
    ) {
      for (let i = 0; i < text.data.length; i += 1) {
        if (!text.data[i]!.trim()) continue;
        at.setStart(text, i);
        at.setEnd(text, i + 1);
        lefts.push(at.getBoundingClientRect().left);
      }
    }
    return (
      lefts.length > 1 && lefts.every((left, i) => i === 0 || left > lefts[i - 1]!)
    );
  });

const fillerParagraphs = (name: string, count: number) =>
  Array.from(
    { length: count },
    (_, n) =>
      `<p id="${name}-${n}">The handler change, described at length, paragraph ${n}.</p>`,
  ).join("");

test("a markdown document switches between rendered content and exact source", async ({
  isolatedSession,
  page,
  serve,
}) => {
  const text =
    "# A rendered document\r\n\r" +
    "Read [the details](https://example.com/details).\n\n" +
    "- First item, which its editor\n  wrapped\n- Second item\n\n" +
    "| Name | Value |\n| --- | --- |\n| Outcome | **Ready** |\n";
  const served = await serve(
    leafPage(
      "Document readings",
      '<h1>Document readings</h1><lf-text-document id="document" source="document-text" preview="markdown" label="Notes"></lf-text-document>',
    ),
  );
  // JSON-encode so Python's text-mode stdin doesn't normalize `\r\n` / `\r` under `--raw`.
  await runLeaf(
    ["data", "set", served.pageDir, "document-text", "--file", "-"],
    isolatedSession.env,
    { input: JSON.stringify(text) },
  );
  await openPage(page, served.url);

  const doc = page.locator("#document");
  const preview = docTab(doc, "Preview");
  const source = docTab(doc, "Source");
  await expect(preview).toHaveAttribute("aria-selected", "true");

  const strip = doc.locator(".lf-tabstrip");
  await expect(strip).toHaveCSS("border-top-left-radius", "0px");
  await expect(strip).toHaveCSS("border-top-right-radius", "0px");
  const readUnderlined = () =>
    strip.evaluate((el) =>
      [...el.querySelectorAll(".lf-tab-name")].map((name) => {
        const s = getComputedStyle(name);
        return (
          Number.parseFloat(s.borderBottomWidth) > 0 && s.borderBottomColor === s.color
        );
      }),
    );
  expect(await readUnderlined()).toEqual([true, false]);
  expect(await widgetsCodeAndDocuments.call("aimedSection", strip)).toBe("document");

  await expect(doc.getByRole("heading", { name: "A rendered document" })).toBeVisible();
  await expect(doc.getByRole("link", { name: "the details" })).toHaveAttribute(
    "href",
    "https://example.com/details",
  );
  const items = doc.getByRole("listitem");
  await expect(items).toHaveText([
    "First item, which its editor wrapped",
    "Second item",
  ]);
  await expect(doc.getByRole("cell")).toHaveText(["Outcome", "Ready"]);
  await items.first().click({ clickCount: 3 });
  expect(await page.evaluate(() => (getSelection()?.toString() ?? "").trim())).toBe(
    "First item, which its editor wrapped",
  );

  await source.click();
  await expect(source).toHaveAttribute("aria-selected", "true");
  expect(await readUnderlined()).toEqual([false, true]);
  await expect(doc.locator("pre")).toBeVisible();
  expect(await doc.locator("code").textContent()).toBe(text);

  const rows = doc.locator(".lf-text-document-run > *");
  expect(await rows.allTextContents()).toEqual(
    text.match(/[^\r\n]*(?:\r\n|\r|\n)|[^\r\n]+/g),
  );
  const number = await readLineNumber(rows.first());
  expect(number.content).toBe('counter(lf-line) / ""');
  expect(number.end).toBeGreaterThan(0);
  expect(number.end).toBeLessThan(number.words);

  await source.press("ArrowLeft");
  await expect(preview).toBeFocused();
  await expect(preview).toHaveAttribute("aria-selected", "true");
  await expect(doc.getByRole("heading", { name: "A rendered document" })).toBeVisible();
  await preview.press("End");
  await expect(source).toBeFocused();
  await expect(source).toHaveAttribute("aria-selected", "true");

  await preview.click();
  await doc.getByRole("cell", { name: "Outcome" }).click({ modifiers: ["Alt"] });
  await submitDraftComment(page, "Is this row ready?", "the comment on the row");
  await doc.getByRole("columnheader", { name: "Name" }).click({ modifiers: ["Alt"] });
  await submitDraftComment(
    page,
    "Is this whole table right?",
    "the comment on the table",
  );
  const anchors = (await served.readEvents())
    .filter((e) => e.kind === "comment")
    .map((e) => {
      const a = e["anchor"] as Record<string, unknown>;
      return [a["datum"], a["quote"]];
    });
  expect(anchors).toEqual([
    ["preview", "Outcome Ready"],
    ["preview", "Name Value Outcome Ready"],
  ]);
});

test("a comment on a markdown table taller than the window stands in sight", async ({
  page,
  serve,
}) => {
  const rows = Array.from(
    { length: 80 },
    (_, i) => `| r${i + 1} | value ${i + 1} |\n`,
  ).join("");
  const served = await serve(
    leafPage(
      "A tall table",
      '<h1>A tall table</h1><lf-text-document id="document" source="document-text" preview="markdown" label="Notes"></lf-text-document>',
    ),
  );
  await served.setData(
    "document-text",
    `Before.\n\n| Name | Value |\n| --- | --- |\n${rows}\nAfter.\n`,
  );
  await openPage(page, served.url);
  await resized(page, 1440, 900);

  const table = page.locator("#document table");
  const row = table.getByRole("row").nth(70);
  await row.scrollIntoViewIfNeeded();
  await rendered(page);
  await row
    .getByRole("cell")
    .first()
    .click({ modifiers: ["Alt"] });
  const field = page.locator(".lf-anchored-comment-box-draft leaf-text");
  await expect(field).toBeFocused();
  await rendered(page);
  let at = await boxOf(row);
  let box = await boxOf(field);
  expect((await boxOf(table)).y).toBeLessThan(-900);
  expectNear(box.y, at.y, 2 * at.height);

  await submitDraftComment(page, "Is this row right?", "the comment on the row");
  const comments = (await served.readEvents()).filter((e) => e.kind === "comment");
  expect(comments).toHaveLength(1);
  expect(comments[0]!["anchor"]).toMatchObject({
    datum: "preview",
    quote: "r70 value 70",
  });

  const card = page.locator(".lf-margin-preview");
  await expect(card).toBeVisible();
  await rendered(page);
  at = await boxOf(row);
  expectNear((await boxOf(card)).y, at.y, 2 * at.height);
  const clusters = await page
    .locator(".lf-margin-cluster")
    .evaluateAll((els) => els.map((el) => el.getBoundingClientRect().top));
  expect(clusters.some((top) => Math.abs(top - at.y) <= at.height)).toBe(true);
  await page.keyboard.press("Escape");
  await expect(card).toBeHidden();

  await page.keyboard.press("s");
  await expect(page.locator(".lf-select-mode-hint").first()).toBeVisible();
  const [code, hintTop, visibleTop] = await page.evaluate(() => {
    const hint = document.querySelectorAll<HTMLElement>(".lf-select-mode-hint")[2]!;
    let clip = document.querySelector("#document table")!.parentElement;
    while (clip && !/auto|scroll|clip|hidden/.test(getComputedStyle(clip).overflowY)) {
      clip = clip.parentElement;
    }
    return [
      hint.dataset["lfHintCode"]!,
      hint.getBoundingClientRect().top,
      Math.max(0, clip ? clip.getBoundingClientRect().top : 0),
    ] as const;
  });
  expect(hintTop).toBeGreaterThanOrEqual(visibleTop - 4);
  expect(hintTop).toBeLessThanOrEqual(visibleTop + 48);
  await page.keyboard.type(code);
  await expect(field).toBeFocused();
  await expect(field).toHaveAttribute("aria-label", /^Comment on “Name Value r1/);
  await rendered(page);
  expect((await boxOf(table)).y).toBeLessThan(0);
  box = await boxOf(field);
  expect(box.y).toBeGreaterThanOrEqual(0);
  expect(box.y + box.height).toBeLessThanOrEqual(900);
});

test("a picture in a markdown preview is a target named by its path", async ({
  browser,
  serve,
}) => {
  const served = await serve(
    leafPage(
      "A chart",
      '<h1>A chart</h1><lf-text-document id="document" source="document-text" preview="markdown" label="Notes"></lf-text-document>',
    ),
  );
  await served.setData(
    "document-text",
    "See the chart ![A chart](chart.svg) and again ![The same chart](chart.svg).\n",
  );
  const context = await browser.newContext({ viewport: { width: 1200, height: 900 } });
  await context.route("**/chart.svg", (route) =>
    route.fulfill({
      contentType: "image/svg+xml",
      body: '<svg xmlns="http://www.w3.org/2000/svg" width="120" height="60"><rect width="120" height="60" fill="teal"/></svg>',
    }),
  );
  const page = await openPage(await context.newPage(), served.url);

  for (const name of ["A chart", "The same chart"]) {
    await page
      .locator("#document")
      .getByRole("img", { name })
      .click({ modifiers: ["Alt"] });
    await submitDraftComment(
      page,
      `Is ${name.toLowerCase()} right?`,
      `the comment on ${name.toLowerCase()}`,
    );
    await page.keyboard.press("Escape");
  }
  const anchors = (await served.readEvents())
    .filter((e) => e.kind === "comment")
    .map((e) => {
      const a = e["anchor"] as Record<string, unknown>;
      return {
        datum: a["datum"] ?? null,
        identity: a["identity"] ?? null,
        quote: a["quote"] ?? null,
      };
    });
  expect(anchors).toEqual([
    { datum: "picture:chart.svg", identity: "picture:chart.svg", quote: null },
    { datum: "picture:chart.svg#2", identity: "picture:chart.svg#2", quote: null },
  ]);
});

test("a written markdown passage reads rendered over its exact source", async ({
  page,
  serve,
}) => {
  const text = "**Fixed** a crash when `--config` names \\<missing> files.\n";
  const served = await serve(
    leafPage(
      "Written passage",
      '<h1>Written passage</h1><lf-text-document id="passage" label="CHANGELOG.md" preview="markdown"><pre>\n' +
        text.replaceAll("<", "&lt;").replaceAll(">", "&gt;") +
        "</pre></lf-text-document>",
    ),
  );
  await openPage(page, served.url);

  const doc = page.locator("#passage");
  await expect(doc.locator("figcaption")).toHaveText("CHANGELOG.md");
  await expect(doc.locator("strong")).toHaveText("Fixed");
  await expect(doc.locator(".lf-text-document-preview code")).toHaveText("--config");
  await expect(doc.locator(".lf-text-document-preview")).toContainText(
    "names <missing> files.",
  );

  const [view, rendering] = await doc.evaluate((host) => [
    host.querySelector("lf-tab:not([hidden])")!.getBoundingClientRect().height,
    host.querySelector(".lf-text-document-preview")!.getBoundingClientRect().height,
  ]);
  expect(Math.abs(view! - rendering!)).toBeLessThan(1);

  const insets = await doc.locator(".lf-text-document-preview").evaluate((box) => {
    const p = box.querySelector("p")!.getBoundingClientRect();
    const f = box.getBoundingClientRect();
    const s = getComputedStyle(box);
    return [
      p.top - f.top,
      f.bottom - p.bottom,
      Number.parseFloat(s.paddingTop),
      Number.parseFloat(s.paddingBottom),
    ];
  });
  expect(insets.slice(0, 2)).toEqual(insets.slice(2));
  await docTab(doc, "Source").click();
  expect(await doc.locator(".lf-text-document-listing code").textContent()).toBe(text);
});

test("a written markdown source takes its preview's height", async ({
  page,
  serve,
}) => {
  const links = Array.from(
    { length: 12 },
    (_, i) => `[#${800 + i}]: https://example.com/pull/${800 + i}\n`,
  ).join("");
  const text = `## 2.4.0\n\n- Fixed a crash when \`--config\` is missing ([#800]).\n\n${links}`;
  const served = await serve(
    leafPage(
      "Release notes",
      `<h1>Release notes</h1><lf-text-document id="notes" label="CHANGELOG.md" preview="markdown"><pre>\n${text}</pre></lf-text-document><p id="after">After the notes.</p>`,
    ),
  );
  await openPage(page, served.url);

  const doc = page.locator("#notes");
  const readMetrics = () =>
    page.evaluate(() => [
      document.getElementById("notes")!.getBoundingClientRect().height,
      document.getElementById("after")!.getBoundingClientRect().top,
    ]);
  const preview = await readMetrics();
  await docTab(doc, "Source").click();
  expect(await readMetrics()).toEqual(preview);

  const [clientH, scrollH, overflowY] = await doc
    .locator("lf-tab:not([hidden])")
    .evaluate(
      (tab) =>
        [tab.clientHeight, tab.scrollHeight, getComputedStyle(tab).overflowY] as const,
    );
  expect(clientH).toBeLessThan(scrollH);
  expect(overflowY).toBe("auto");
  await expect(doc.getByRole("button", { name: /^Show all/ })).toBeHidden();

  let first: number[] = [];
  await holdRoutes(page, "**/widgets/lf-text-document.js", async (held) => {
    await page.reload({ waitUntil: "commit" });
    await page.locator("#after").waitFor({ state: "attached" });
    await held;
    first = await readMetrics();
  });
  await waitUntilReady(page);
  await expect(docTab(doc, "Source")).toHaveAttribute("aria-selected", "true");
  expect(await readMetrics()).toEqual(first);
});

for (const [label, preview] of [
  ["preview", "markdown"],
  ["listing", null],
] as const) {
  test(`a document longer than its bound scrolls and shows whole on a press (${label})`, async ({
    page,
    serve,
  }) => {
    const served = await serve(
      leafPage(
        "Long quote",
        `<h1>Long quote</h1><lf-text-document id="rules" label="RULES.md"${preview ? ` preview="${preview}"` : ""}><pre>\n${LONG_RULES}\n</pre></lf-text-document><p id="after">After the rules.</p>`,
      ),
    );
    await openPage(page, served.url);

    const doc = page.locator("#rules");
    const shown = doc.locator(
      preview ? "lf-tab:not([hidden])" : ".lf-text-document-listing > pre",
    );
    const bound = await page.evaluate(
      () => Number.parseFloat(getComputedStyle(document.documentElement).fontSize) * 28,
    );
    const [clientH, scrollH] = await shown.evaluate(
      (box) => [box.clientHeight, box.scrollHeight] as const,
    );
    expect(clientH).toBeLessThanOrEqual(bound + 1);
    expect(bound + 1).toBeLessThan(scrollH);
    await expect(shown).toHaveCSS("overflow-y", "auto");

    const press = doc.getByRole("button", { name: SHOW_ALL_RULES });
    const shownBox = await boxOf(shown);
    expect((await boxOf(press)).y).toBeGreaterThanOrEqual(shownBox.y + shownBox.height);

    await press.focus();
    await expect(press).toBeFocused();
    await expect(press).toBeVisible();
    await page.keyboard.press("Enter");
    await expect(press).toBeHidden();
    await expect(shown).toBeFocused();
    const whole = await shown.evaluate(
      (box) => [box.clientHeight, box.scrollHeight] as const,
    );
    expect(whole[0]).toBe(whole[1]);
    expect(whole[0]).toBeGreaterThan(2 * bound);

    if (!preview) return;
    await docTab(doc, "Source").click();
    await expect(press).toBeHidden();
    const held = await doc
      .locator("lf-tab:not([hidden])")
      .evaluate((t) => [t.clientHeight, t.scrollHeight] as const);
    expect(held[0]).toBe(held[1]);
    expect(held[0]).toBeGreaterThan(bound);
  });
}

for (const by of ["press", "key"] as const) {
  test(`showing a whole document leaves its lines where they were (${by})`, async ({
    page,
    serve,
  }) => {
    const filler = Array.from(
      { length: 40 },
      (_, n) => `<p>Paragraph ${n} of the page.</p>`,
    ).join("");
    const served = await serve(
      leafPage(
        "Long quote",
        `<h1>Long quote</h1>${filler}<lf-text-document id="rules" label="RULES.md"><pre>\n${LONG_RULES}\n</pre></lf-text-document>${filler}`,
      ),
    );
    const readParagraph8Top = (listing: Locator) =>
      listing.evaluate((pre) => {
        const words = document.createTreeWalker(pre, NodeFilter.SHOW_TEXT);
        while (words.nextNode()) {
          const text = words.currentNode as Text;
          const start = text.data.indexOf("Paragraph 8 ");
          if (start < 0) continue;
          const range = document.createRange();
          range.setStart(text, start);
          range.setEnd(text, start + 9);
          return range.getBoundingClientRect().top;
        }
        throw new Error("missing Paragraph 8");
      });

    for (const [readLabel, read] of [
      ["unread", 0],
      ["read-on", 100],
    ] as const) {
      for (const [topLabel, top] of [
        ["in-the-window", 200],
        ["below-the-edge", 40],
        ["cut-by-the-edge", -60],
        ["half-above", -200],
      ] as const) {
        await test.step(`${readLabel} / ${topLabel}`, async () => {
          await page.goto("about:blank");
          await openPage(page, served.url);
          const doc = page.locator("#rules");
          const listing = doc.locator(".lf-text-document-listing > pre");
          await page.mouse.move(5, 300);
          await page.mouse.wheel(0, (await boxOf(listing)).y - top);
          await scrollSettled(page);
          expectNear((await boxOf(listing)).y, top, 2);
          if (read) {
            await listing.hover({ position: { x: 40, y: 100 } });
            await page.mouse.wheel(0, read);
            await scrollSettled(page);
            await expect(listing).toHaveJSProperty("scrollTop", read);
          }
          const press = doc.getByRole("button", { name: SHOW_ALL_RULES });
          if (by === "key") await press.focus();
          else await press.hover();
          await rendered(page);
          const before = await readParagraph8Top(listing);
          if (by === "key") await page.keyboard.press("Enter");
          else await press.click();
          await expect(press).toBeHidden();
          await rendered(page);
          await scrollSettled(page);
          expectNear(await readParagraph8Top(listing), before, 2);
        });
      }
    }
  });
}

test("a long document reloaded on its source offers the press", async ({
  page,
  serve,
}) => {
  const served = await serve(
    leafPage(
      "Long quote",
      `<h1>Long quote</h1><lf-text-document id="rules" label="RULES.md" preview="markdown"><pre>\n${LONG_RULES}\n</pre></lf-text-document><p id="after">After the rules.</p>`,
    ),
  );
  await openPage(page, served.url);
  const doc = page.locator("#rules");
  await docTab(doc, "Source").click();
  await page.reload();
  await waitUntilReady(page);
  const press = doc.getByRole("button", { name: SHOW_ALL_RULES });
  await expect(press).toBeVisible();
  const afterTop = () =>
    page.locator("#after").evaluate((el) => el.getBoundingClientRect().top);
  const before = await afterTop();
  await docTab(doc, "Preview").click();
  await rendered(page);
  await expect(press).toBeVisible();
  expect(await afterTop()).toBe(before);
});

test("a short document takes its text's height", async ({ page, serve }) => {
  const served = await serve(
    leafPage(
      "Short file",
      '<h1>Short file</h1><lf-text-document id="config" label="config.toml"><pre><code class="language-toml">a = 1\nb = 2\n</code></pre></lf-text-document>',
    ),
  );
  await openPage(page, served.url);
  const [preH, codeH, clearance] = await page
    .locator("#config .lf-text-document-listing > pre")
    .evaluate(
      (pre) =>
        [
          pre.getBoundingClientRect().height,
          pre.querySelector("code")!.getBoundingClientRect().height,
          Number.parseFloat(
            getComputedStyle(pre).getPropertyValue("--lf-text-scroll-clearance"),
          ),
        ] as const,
    );
  expectNear(preH, codeH + clearance, 1);
  await expect(page.getByRole("button", { name: /^Show all/ })).toHaveCount(0);
});

test("a widget document updates both readings and keeps the selected view", async ({
  page,
  serve,
}) => {
  const companion = path.join(
    REPO_ROOT,
    "examples",
    "developer",
    "feature-gallery.page",
  );
  const declaration = (
    JSON.parse(
      fs.readFileSync(path.join(companion, "registry.json"), "utf8"),
    ) as Record<string, unknown>
  )["lf-document-gallery"];
  const served = await serve(
    leafPage(
      "Widget document",
      '<h1>Widget document</h1><lf-document-gallery id="producer"></lf-document-gallery>' +
        '<lf-text-document id="document" for="producer" preview="markdown" label="Release note"></lf-text-document>',
    ),
    {
      files: {
        "page/registry.json": JSON.stringify({ "lf-document-gallery": declaration }),
        "page/widgets/lf-document-gallery.js": fs.readFileSync(
          path.join(companion, "widgets", "lf-document-gallery.js"),
          "utf8",
        ),
      },
    },
  );
  await openPage(page, served.url);

  const doc = page.locator("#document");
  const source = docTab(doc, "Source");
  const preview = docTab(doc, "Preview");
  const update = page.getByRole("button", { name: "Update document", exact: true });
  await expect(doc.getByRole("heading", { name: "Release note 1" })).toBeVisible();
  await source.click();
  await update.click();
  await expect(source).toHaveAttribute("aria-selected", "true");
  await expect(doc.locator("code")).toHaveText(
    "# Release note 2\n\nThe library opens on **Sunday**.\n",
  );
  await source.press("Home");
  await expect(preview).toHaveAttribute("aria-selected", "true");
  await expect(doc.getByRole("heading", { name: "Release note 2" })).toBeVisible();
  await update.click();
  await expect(preview).toHaveAttribute("aria-selected", "true");
  await expect(doc.getByRole("heading", { name: "Release note 3" })).toBeVisible();
  await preview.press("End");
  await expect(doc.locator("code")).toHaveText(
    "# Release note 3\n\nThe library opens on **Sunday**.\n",
  );
});

for (const [label, preview, height] of [
  ["markdown-default-height", "markdown", null],
  ["html-authored-height", "html", 240],
] as const) {
  test(`document readings share one height, keep their scroll, and fit their text (${label})`, async ({
    page,
    serve,
  }) => {
    const paragraphs = Array.from(
      { length: 70 },
      (_, i) => `Evidence paragraph ${i}: a passage to inspect.`,
    );
    const longText =
      preview === "markdown"
        ? `# Document title\n\n${paragraphs.join("\n\n")}`
        : `<h1>Document title</h1>\n${paragraphs.map((p) => `<p>${p}</p>`).join("\n")}\n`;
    const shortText =
      preview === "markdown"
        ? "# Short document\n\nOne paragraph.\n"
        : "<h1>Short document</h1>\n<p>One paragraph.</p>\n";
    const served = await serve(
      leafPage(
        "Stable document readings",
        `<h1>Inspect evidence</h1><lf-text-document id="document" source="document-text" preview="${preview}" label="Evidence"></lf-text-document><p id="following">The following passage.</p>`,
        { head: height ? `<style>#document { --lf-bound: ${height}px; }</style>` : "" },
      ),
    );
    await served.setData("document-text", longText);
    await openPage(page, served.url);
    await resized(page, 1280, 1000);

    const doc = page.locator("#document");
    const previewTab = docTab(doc, "Preview");
    const sourceTab = docTab(doc, "Source");
    const sourcePanel = docPanel(doc, "Source");
    const previewPanel = docPanel(doc, "Preview");
    const activePanel = "#document [role=tabpanel]:not([hidden])";

    const readGeometry = () =>
      page.evaluate(() => {
        const box = (node: Element) => {
          const r = node.getBoundingClientRect();
          return [r.top + scrollY, r.height];
        };
        const owner = document.querySelector("#document")!;
        return [
          box(owner),
          box(owner.querySelector("figcaption")!),
          box(owner.querySelector('[role="tablist"]')!),
          box(document.querySelector("#following")!),
          scrollY,
        ];
      });

    const before = await readGeometry();
    const previewHeight = (await boxOf(previewPanel)).height;
    const bound =
      height ??
      (await page.evaluate(
        () =>
          Number.parseFloat(getComputedStyle(document.documentElement).fontSize) * 28,
      ));
    expectNear(previewHeight, bound, 1);

    let frame: Frame | undefined;
    let previewScroll: number;
    if (preview === "markdown") {
      await previewTab.click();
      await page.keyboard.press("Tab");
      await expect(previewPanel).toBeFocused();
      await rendered(page);
      await page.keyboard.press("PageDown");
      await page.waitForFunction(
        (sel) => document.querySelector(sel)!.scrollTop > 0,
        activePanel,
      );
      await scrollSettled(page, activePanel);
      const firstScroll = await previewPanel.evaluate((el) => el.scrollTop);
      await page.keyboard.press("PageDown");
      await page.waitForFunction(
        ([sel, at]: readonly [string, number]) =>
          document.querySelector(sel)!.scrollTop > at,
        [activePanel, firstScroll] as const,
      );
      await scrollSettled(page, activePanel);
      previewScroll = await previewPanel.evaluate((el) => el.scrollTop);
    } else {
      frame = await contentFrameOf(doc.locator("iframe"));
      await frame.getByRole("heading", { name: "Document title" }).click();
      await page.keyboard.press("PageDown");
      await frame.waitForFunction(() => document.scrollingElement!.scrollTop > 0);
      await scrollSettledFrame(frame);
      const firstScroll = await frame.evaluate(
        () => document.scrollingElement!.scrollTop,
      );
      await page.keyboard.press("PageDown");
      await frame.waitForFunction(
        (at: number) => document.scrollingElement!.scrollTop > at,
        firstScroll,
      );
      await scrollSettledFrame(frame);
      previewScroll = await frame.evaluate(() => document.scrollingElement!.scrollTop);
    }
    expect(await readGeometry()).toEqual(before);

    await sourceTab.click();
    await expect(sourcePanel).toBeVisible();
    expectNear((await boxOf(sourcePanel)).height, previewHeight, 1);
    expect(await readGeometry()).toEqual(before);
    await page.keyboard.press("Tab");
    await expect(sourcePanel).toBeFocused();
    await rendered(page);
    await page.keyboard.press("PageDown");
    await page.waitForFunction(
      (sel) => document.querySelector(sel)!.scrollTop > 0,
      activePanel,
    );
    await scrollSettled(page, activePanel);
    const sourceScroll = await sourcePanel.evaluate((el) => el.scrollTop);
    expect(sourceScroll).not.toBe(previewScroll);
    expect(await readGeometry()).toEqual(before);

    await previewTab.click();
    expect(
      preview === "markdown"
        ? await previewPanel.evaluate((el) => el.scrollTop)
        : await frame!.evaluate(() => document.scrollingElement!.scrollTop),
    ).toBe(previewScroll);
    await sourceTab.click();
    expect(await sourcePanel.evaluate((el) => el.scrollTop)).toBe(sourceScroll);
    expect(await readGeometry()).toEqual(before);

    await served.setData("document-text", shortText);
    await told(page);
    await rendered(page);
    expect(await doc.locator("code").textContent()).toBe(shortText);
    await sourceTab.press("Home");
    await expect(previewTab).toHaveAttribute("aria-selected", "true");
    if (preview === "markdown") {
      await expect(doc.getByRole("heading", { name: "Short document" })).toBeVisible();
      expect((await boxOf(previewPanel)).height).toBeLessThan(previewHeight / 2);
    } else {
      await expect(
        frame!.getByRole("heading", { name: "Short document" }),
      ).toBeVisible();
      expect(await readGeometry()).toEqual(before);
    }
    await rendered(page);
    const after = await readGeometry();
    await sourceTab.click();
    await expect(sourcePanel).toBeVisible();
    expect(await readGeometry()).toEqual(after);
  });
}

test("a document source follows appends only while its reader is at the end", async ({
  page,
  serve,
}) => {
  const served = await serve(
    leafPage(
      "Following source evidence",
      '<h1>Evidence</h1><lf-text-document id="document" source="document-text" preview="markdown" data-bound="end"></lf-text-document>',
      { head: "<style>#document { --lf-bound: 240px; }</style>" },
    ),
  );
  let text = `${Array.from({ length: 80 }, (_, i) => `Evidence line ${i}`).join("\n")}\n`;
  await served.setData("document-text", text);
  await openPage(page, served.url);

  const doc = page.locator("#document");
  const sourceTab = docTab(doc, "Source");
  await sourceTab.click();
  const source = docPanel(doc, "Source");
  const isAtEnd = () =>
    source.evaluate(
      (el) =>
        el.scrollHeight > el.clientHeight &&
        el.scrollHeight - el.scrollTop - el.clientHeight <= 2,
    );
  await expect.poll(isAtEnd).toBe(true);

  text += "A newly appended line\n";
  await served.setData("document-text", text);
  await told(page);
  await rendered(page);
  expect(await isAtEnd()).toBe(true);

  // Wheel rather than PageUp: under load Chromium can drop an animated key scroll on a just-focused box.
  const box = await boxOf(source);
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
  await page.mouse.wheel(0, -200);
  await page.waitForFunction(() => {
    const el = document.querySelector("#document [role=tabpanel]:not([hidden])")!;
    return el.scrollHeight - el.scrollTop - el.clientHeight > 20;
  });
  await scrollSettled(page, "#document [role=tabpanel]:not([hidden])");
  const position = await source.evaluate((el) => el.scrollTop);

  text += "Another newly appended line\n";
  await served.setData("document-text", text);
  await told(page);
  await rendered(page);
  expect(await source.evaluate((el) => el.scrollTop)).toBe(position);
  expect(await isAtEnd()).toBe(false);

  await source.evaluate((el) => {
    const win = window as DocsWindow;
    win.tops = [];
    el.addEventListener("scroll", () => win.tops!.push(el.scrollTop));
  });
  await docTab(doc, "Preview").click();
  await sourceTab.click();
  expect(await source.evaluate((el) => el.scrollTop)).toBe(position);
  await scrollSettled(page, "#document [role=tabpanel]:not([hidden])");
  const tops = await page.evaluate(() => (window as DocsWindow).tops!);
  expect(tops.length ? Math.max(...tops) : position).toBeLessThanOrEqual(position);
});

test("a hidden document preview opens at its fragment without resizing", async ({
  page,
  serve,
}) => {
  const served = await serve(
    leafPage(
      "Reveal document evidence",
      '<h1>Evidence</h1><p><a href="#document--preview">Read the preview</a></p>' +
        '<lf-text-document id="document" source="document-text" preview="markdown"></lf-text-document><p id="following">Following.</p>',
      { head: "<style>#document { --lf-bound: 240px; }</style>" },
    ),
  );
  await served.setData(
    "document-text",
    "# Document\n\n" + "A paragraph of evidence.\n\n".repeat(30),
  );
  await openPage(page, served.url);

  const doc = page.locator("#document");
  await docTab(doc, "Source").click();
  const readFollowing = () =>
    page
      .locator("#following")
      .evaluate((el) => el.getBoundingClientRect().top + scrollY);
  const following = await readFollowing();
  await page.getByRole("link", { name: "Read the preview" }).click();
  await expect(docTab(doc, "Preview")).toHaveAttribute("aria-selected", "true");
  const panel = docPanel(doc, "Preview");
  await expect(panel).toBeInViewport();
  expectNear((await boxOf(panel)).height, 240, 1);
  await expect(
    doc.getByRole("heading", { name: "Document", exact: true }),
  ).toBeVisible();
  expect(await readFollowing()).toBe(following);
});

test("a document in a tab set keeps its strip under its caption", async ({
  page,
  serve,
}) => {
  const served = await serve(
    leafPage(
      "Prompt and notes",
      '<lf-tabs id="sections" list="side"><lf-tab id="about" label="About">' +
        '<lf-tabs id="views"><lf-tab id="prompt" label="Prompt">' +
        '<lf-text-document id="document" label="prompt.md" preview="markdown"><pre>The prompt\'s first sentence.\n\nIts second paragraph.</pre></lf-text-document>' +
        '</lf-tab><lf-tab id="notes" label="Notes"><p>Notes.</p></lf-tab></lf-tabs></lf-tab>' +
        '<lf-tab id="method" label="Method"><p>Method.</p></lf-tab></lf-tabs>',
    ),
  );
  await openPage(page, served.url);
  const doc = page.locator("#document");
  await expect(
    docPanel(doc, "Preview").getByText("The prompt's first sentence."),
  ).toBeVisible();

  for (const width of [1280, 390]) {
    await test.step(`width=${width}`, async () => {
      await resized(page, width, 844);
      const read = await doc.evaluate((el) => {
        const caption = el.querySelector("figcaption")!.getBoundingClientRect();
        const strip = el.querySelector(".lf-tabstrip")!.getBoundingClientRect();
        const panel = el.querySelector("[role=tabpanel]:not([hidden])")!;
        const top = panel.getBoundingClientRect();
        return {
          caption: caption.bottom,
          strip: strip.top,
          panelOnTop: panel.contains(
            document.elementFromPoint(top.left + 24, top.top + 2),
          ),
        };
      });
      expectNear(read.strip, read.caption, 0.5, read);
      expect(read.panelOnTop).toBe(true);
    });
  }
});

test("a document in a tab nobody opened holds its whole text", async ({
  page,
  serve,
}) => {
  const lines = Array.from({ length: 300 }, (_, at) => `line ${at}`);
  const served = await serve(
    leafPage("Documents", documentTabs(3, 'class="language-python"')),
  );
  for (const at of [0, 1, 2]) {
    await served.setData(
      `text-${at}`,
      `${[...lines, `needle_${at} = ${at}`].join("\n")}\n`,
    );
  }
  await openPage(page, served.url);
  await expect(page.locator(RENDERED_DOCS)).toHaveCount(3);
  expect((await page.locator("#doc-2 code").textContent()) ?? "").toMatch(
    /needle_2 = 2\n$/,
  );

  const tab = docTab(page, "Doc 2");
  await expect(tab).toHaveAttribute("aria-selected", "false");
  await page.keyboard.press("/");
  await page.keyboard.type("needle_2");
  await expect(page.locator(".lf-page-search-status")).toHaveText("1 of 1");
  await page.keyboard.press("Enter");
  await expect(tab).toHaveAttribute("aria-selected", "true");
  const row = page.locator("#doc-2 .lf-text-document-run > *", {
    hasText: "needle_2 = 2",
  });
  await expect(row).toBeInViewport();
  const number = await readLineNumber(row);
  expect(number.content).toBe('counter(lf-line) / ""');
  expect(number.end).toBeGreaterThan(0);
  expect(number.end).toBeLessThan(number.words);

  await expect.poll(() => countTokensIn(page, "#doc-2 code")).toBeGreaterThan(0);
  expect(await countTokensIn(page, "#doc-1 code")).toBe(0);
});

test("searching a markdown document stays on its active reading", async ({
  page,
  serve,
}) => {
  const served = await serve(
    leafPage(
      "Markdown search",
      '<lf-tabs id="sections"><lf-tab id="intro" label="Intro"><p>Opening summary.</p></lf-tab>' +
        '<lf-tab id="essay" label="Essay"><lf-text-document id="doc" source="draft" preview="markdown" label="essay.md"></lf-text-document></lf-tab></lf-tabs>',
    ),
  );
  await served.setData(
    "draft",
    "# Draft\n\nWaiting for the full window **lets** reads climb to $0.151.\n",
  );
  await openPage(page, served.url);

  const doc = page.locator("#doc");
  const previewTab = docTab(doc, "Preview");
  const sourceTab = docTab(doc, "Source");
  const essayTab = docTab(page, "Essay");
  await expect(essayTab).toHaveAttribute("aria-selected", "false");

  await page.keyboard.press("/");
  await page.keyboard.type("lets");
  await expect(page.locator(".lf-page-search-status")).toHaveText("1 of 1");
  await page.keyboard.press("Enter");
  await expect(essayTab).toHaveAttribute("aria-selected", "true");
  await expect(previewTab).toHaveAttribute("aria-selected", "true");
  await expect(sourceTab).toHaveAttribute("aria-selected", "false");
  await page.keyboard.press("n");
  await rendered(page);
  await expect(previewTab).toHaveAttribute("aria-selected", "true");
  await expect(sourceTab).toHaveAttribute("aria-selected", "false");

  await sourceTab.click();
  await expect(sourceTab).toHaveAttribute("aria-selected", "true");
  await page.keyboard.press("/");
  await page.keyboard.type("lets");
  await expect(page.locator(".lf-page-search-status")).toHaveText("1 of 1");
  await page.keyboard.press("Enter");
  await expect(sourceTab).toHaveAttribute("aria-selected", "true");
  await page.keyboard.press("n");
  await rendered(page);
  await expect(sourceTab).toHaveAttribute("aria-selected", "true");
  await expect(previewTab).toHaveAttribute("aria-selected", "false");
});

for (const fold of ["tab", "details"] as const) {
  test(`opening a ${fold} again draws only the lines in view`, async ({
    page,
    serve,
  }) => {
    const served = await serve(
      leafPage(
        "Documents",
        DOCUMENT_IN[fold].replace(
          "{document}",
          '<lf-text-document id="log" source="log-text" class="language-python"></lf-text-document>',
        ),
      ),
    );
    await served.setData(
      "log-text",
      Array.from(
        { length: 4000 },
        (_, line) => `value_${line} = ${line}  # line ${line}\n`,
      ).join(""),
    );
    await openPage(page, served.url);

    await expect(
      page.locator("#log[data-lf-rendered]:has(.lf-text-document-run)"),
    ).toHaveCount(1);
    const runs = page.locator("#log .lf-text-document-run");
    expect(await runs.count()).toBeGreaterThan(20);
    const longControl =
      fold === "tab" ? docTab(page, "Long") : page.getByText("Long", { exact: true });
    const shutControl = fold === "tab" ? docTab(page, "Other") : longControl;
    await expect(runs.first().locator("> *").first()).toBeVisible();
    await shutControl.click();
    await expect(runs.first().locator("> *").first()).toBeHidden();
    await rendered(page);

    await page.evaluate(() => {
      const win = window as DocsWindow;
      const runEls = [...document.querySelectorAll("#log .lf-text-document-run")];
      win.drawnRuns = [];
      const frame = () => {
        win.drawnRuns!.push(
          runEls.filter((run) =>
            run.firstElementChild!.checkVisibility({ contentVisibilityAuto: true }),
          ).length,
        );
        if (win.drawnRuns!.length < 20) requestAnimationFrame(frame);
      };
      addEventListener("pointerdown", () => requestAnimationFrame(frame), {
        capture: true,
        once: true,
      });
    });
    await longControl.click();
    await page.waitForFunction(
      () => ((window as DocsWindow).drawnRuns?.length ?? 0) >= 20,
    );
    const drawn = await page.evaluate(() => (window as DocsWindow).drawnRuns!);
    expect(drawn.at(-1)!).toBeGreaterThan(0);
    expect(Math.max(...drawn)).toBe(drawn.at(-1));
  });
}

test(
  "a closed tab gives up its document's colour and wears it as it opens",
  { tag: "@firefox" },
  async ({ page, serve }) => {
    const served = await serve(
      leafPage("Documents", documentTabs(2, 'class="language-python"')),
    );
    const lines = Array.from(
      { length: 1000 },
      (_, line) => `value_${line} = 'text'  # line ${line}`,
    );
    for (const at of [0, 1])
      await served.setData(`text-${at}`, `${lines.join("\n")}\n`);
    await openPage(page, served.url);
    await expect(page.locator(RENDERED_DOCS)).toHaveCount(2);
    await page
      .locator("#doc-0 .lf-text-document-run > *")
      .nth(140)
      .evaluate((row) => row.scrollIntoView({ block: "start" }));
    await rendered(page);
    await expect.poll(() => countTokensIn(page, "#doc-0 code")).toBeGreaterThan(0);

    const expectReopenedColoured = async () => {
      await page.evaluate(() => {
        const win = window as DocsWindow;
        win.opened = [];
        const listing = document.querySelector("#doc-0 .lf-text-document-listing")!;
        const readRowsInView = (): [number, number] => {
          const box = document.querySelector("#doc-0 pre")!.getBoundingClientRect();
          const coloured = new Set<Element | null>();
          for (const [name, highlight] of CSS.highlights) {
            if (name.startsWith("lf-token-")) {
              for (const range of highlight)
                coloured.add(range.startContainer.parentElement);
            }
          }
          const rows = new Set<Element>();
          for (let y = box.top + 4; y < box.bottom; y += 12) {
            const row = document
              .elementFromPoint(box.left + box.width / 2, y)
              ?.closest(".lf-text-document-run > *");
            if (row) rows.add(row);
          }
          return [rows.size, [...rows].filter((row) => !coloured.has(row)).length];
        };
        const read = () => win.opened!.push(readRowsInView());
        const obs = new ResizeObserver(() => {
          if (!listing.checkVisibility()) return;
          obs.disconnect();
          read();
          const frame = () => {
            read();
            if (win.opened!.length < 4) requestAnimationFrame(frame);
          };
          requestAnimationFrame(frame);
        });
        obs.observe(listing);
      });
      await docTab(page, "Doc 0").click();
      await page.waitForFunction(
        () => ((window as DocsWindow).opened?.length ?? 0) >= 4,
      );
      const readings = await page.evaluate(() => (window as DocsWindow).opened!);
      expect(readings.some(([shown]) => shown > 0)).toBe(true);
      expect(readings.some(([, bare]) => bare > 0)).toBe(false);
    };

    await docTab(page, "Doc 1").click();
    await expect.poll(() => countTokensIn(page, "#doc-1 code")).toBeGreaterThan(0);
    await expect.poll(() => countTokensIn(page, "#doc-0 code")).toBe(0);
    await expectReopenedColoured();

    await docTab(page, "Doc 1").click();
    await expect.poll(() => countTokensIn(page, "#doc-0 code")).toBe(0);
    const grown = [
      ...lines.slice(0, 101),
      ...Array.from({ length: 200 }, (_, at) => `added_${at} = ${at}`),
      ...lines.slice(101),
    ];
    await served.setData("text-0", `${grown.join("\n")}\n`);
    await told(page);
    await expect(page.locator("#doc-0 code")).toContainText("added_199 = 199");
    await expectReopenedColoured();
  },
);

test("opening a closed tab reads none of its document's lines for tab stops", async ({
  page,
  serve,
}) => {
  const served = await serve(
    leafPage(
      "Documents",
      '<lf-tabs id="docs" list="side"><lf-tab id="tab-open" label="Open"><p>The open tab.</p></lf-tab>' +
        '<lf-tab id="tab-long" label="Long"><lf-text-document id="log" source="log-text" class="language-python"></lf-text-document></lf-tab></lf-tabs>',
    ),
  );
  await served.setData(
    "log-text",
    Array.from(
      { length: 2000 },
      (_, line) => `value_${line} = ${line}  # line ${line}\n`,
    ).join(""),
  );
  await openPage(page, served.url);

  await expect(
    page.locator("#log[data-lf-rendered]:has(.lf-text-document-run)"),
  ).toHaveCount(1);
  await page.evaluate(() => {
    const win = window as DocsWindow;
    const lines = new Set(document.querySelectorAll("#log .lf-text-document-run > *"));
    const read = Element.prototype.getAttribute;
    win.linesAsked = 0;
    Element.prototype.getAttribute = function (name: string) {
      if (name === "tabindex" && lines.has(this)) win.linesAsked! += 1;
      return read.call(this, name);
    };
  });
  await docTab(page, "Long").click();
  const listing = page.locator("#log pre");
  await expect(listing).toBeVisible();
  await expect(listing).toHaveAttribute("tabindex", "0");
  await expect(page.getByRole("button", { name: "Copy code" })).toHaveCount(1);
  await rendered(page);
  expect(await page.evaluate(() => (window as DocsWindow).linesAsked!)).toBe(0);
  await docTab(page, "Long").focus();
  await page.keyboard.press("Tab");
  await expect(page.locator("#tab-long")).toBeFocused();
  await page.keyboard.press("Tab");
  await expect(listing).toBeFocused();
});

test("Enter on a text document copies its words", async ({ page, serve }) => {
  const served = await serve(
    leafPage(
      "Copied document",
      '<lf-text-document id="doc" source="doc-text" class="language-python"></lf-text-document>',
    ),
  );
  const text = "first = 1\nsecond = 2\n";
  await served.setData("doc-text", text);
  await openPage(page, served.url);
  await allowClipboard(page.context());

  const listing = page.locator("#doc pre");
  await listing.focus();
  await expect(listing).toHaveAttribute("aria-keyshortcuts", "Enter");
  await page.keyboard.press("Enter");
  await expect(page.locator("#doc .lf-text-document-bar > *")).toHaveAccessibleName(
    "Code copied",
  );
  expect(await page.evaluate(() => navigator.clipboard.readText())).toBe(text);
  await expect(listing).toBeFocused();
});

test("the page presents without waiting for a closed tab's document", async ({
  page,
  serve,
}) => {
  const served = await serve(leafPage("Documents", documentTabs(3)));
  for (const at of [0, 1, 2])
    await served.setData(`text-${at}`, `document ${at}\n`.repeat(40));
  await page.addInitScript(() => {
    const win = window as DocsWindow;
    win.order = [];
    new MutationObserver((records) => {
      for (const { target, attributeName } of records) {
        if (attributeName === "data-lf-presented") win.order!.push("presented");
        else if (attributeName === "data-lf-source") {
          const doc = (target as Element).closest("lf-text-document");
          if (doc && !win.order!.includes(doc.id)) win.order!.push(doc.id);
        }
      }
    }).observe(document, {
      attributes: true,
      subtree: true,
      attributeFilter: ["data-lf-source", "data-lf-presented"],
    });
  });
  await openPage(page, served.url);
  await expect(page.locator(RENDERED_DOCS)).toHaveCount(3);
  await expect(page.locator("#doc-2 figure")).toHaveAttribute(
    "data-lf-source",
    "text-2",
  );
  expect(await page.evaluate(() => (window as DocsWindow).order!)).toEqual([
    "doc-0",
    "presented",
    "doc-1",
    "doc-2",
  ]);
});

test("comments on closed tabs' documents mark their lines once the page arrives", async ({
  page,
  serve,
}) => {
  const served = await serve(
    leafPage(
      "Documents",
      `<p id="intro">The plan keeps one file per tenant.</p>${documentTabs(3)}`,
    ),
  );
  const revisions: string[] = [];
  for (const at of [0, 1, 2]) {
    const lines = Array.from(
      { length: 40 },
      (_, line) => `line ${line} of document ${at}\n`,
    ).join("");
    revisions.push(await served.setData(`text-${at}`, lines));
  }
  const quotes = ["one file per tenant"];
  served.appendEvent({
    kind: "comment",
    author: "user",
    revision: 1,
    text: "Per tenant?",
    anchor: { element: "intro", quote: quotes[0] },
  });
  for (const at of [1, 2]) {
    const quote = `line ${5 + at} of document ${at}`;
    quotes.push(quote);
    served.appendEvent({
      kind: "comment",
      author: "user",
      revision: 1,
      text: `Is line ${5 + at} right?`,
      anchor: {
        element: `doc-${at}`,
        datum: "document",
        identity: "document",
        source: `text-${at}`,
        source_revision: revisions[at],
        quote,
      },
    });
  }
  await openPage(page, served.url);
  await expect(page.locator(RENDERED_DOCS)).toHaveCount(3);
  await rendered(page);
  const marked = await page.evaluate(() =>
    [...(CSS.highlights.get("lf-mark") ?? [])].map((r) => String(r)),
  );
  for (const quote of quotes) expect(marked).toContain(quote);
});

test("a listing's scroll mark changes nothing its rows inherit", async ({
  page,
  serve,
}) => {
  const served = await serve(
    leafPage("Log", '<lf-text-document id="log" source="log-text"></lf-text-document>'),
  );
  await served.setData("log-text", "a line\n".repeat(400));
  await openPage(page, served.url);
  const pre = page.locator("#log pre");
  await expect(pre).toHaveAttribute("data-lf-scrolls", "");

  const readInherited = () =>
    pre.evaluate((el) => {
      const style = getComputedStyle(el.querySelector("code")!);
      return Object.fromEntries(
        [...style].map((name) => [name, style.getPropertyValue(name)]),
      );
    });
  const marked = await readInherited();
  expect(marked).toHaveProperty("--lf-top-covered");
  await pre.evaluate((el) => el.removeAttribute("data-lf-scrolls"));
  const unmarked = await readInherited();
  expect(
    [...new Set([...Object.keys(marked), ...Object.keys(unmarked)])].filter(
      (n) => marked[n] !== unmarked[n],
    ),
  ).toEqual([]);
});

test("document views remember independently and follow live source updates", async ({
  page,
  serve,
}) => {
  const served = await serve(
    leafPage(
      "Independent document readings",
      '<h1>Documents</h1><lf-text-document id="first" source="first-text" preview="markdown"></lf-text-document>' +
        '<lf-text-document id="second" source="second-text" preview="markdown"></lf-text-document>',
    ),
  );
  await served.setData("first-text", "# First original\n");
  await served.setData("second-text", "# Second original\n");
  await openPage(page, served.url);

  const first = page.locator("#first");
  const second = page.locator("#second");
  const readDecisions = async () =>
    (await served.readEvents()).filter((e) =>
      ["action", "report", "undo"].includes(e.kind),
    );
  const before = await readDecisions();

  await docTab(first, "Source").click();
  await expect(docTab(second, "Preview")).toHaveAttribute("aria-selected", "true");
  await page.reload();
  await waitUntilReady(page);
  await expect(docTab(first, "Source")).toHaveAttribute("aria-selected", "true");
  await expect(docTab(second, "Preview")).toHaveAttribute("aria-selected", "true");

  const updated = "# First updated\n\nFresh **evidence**.\n";
  await served.setData("first-text", updated);
  await told(page);
  await rendered(page);
  expect(await first.locator("code").textContent()).toBe(updated);
  await expect(docTab(first, "Source")).toHaveAttribute("aria-selected", "true");
  await docTab(first, "Preview").click();
  await expect(first.getByRole("heading", { name: "First updated" })).toBeVisible();
  await expect(first.locator("strong")).toHaveText("evidence");
  await expect(second.getByRole("heading", { name: "Second original" })).toBeVisible();
  await roundTrip(page);
  expect(await readDecisions()).toEqual(before);
});

test("a revision that draws a document anew keeps the view the user chose", async ({
  page,
  serve,
}) => {
  const served = await serve(DOCUMENT_PAGE);
  await served.setData("doc-text", "# Original\n");
  await openPage(page, `${served.baseUrl}#doc--preview`);

  const doc = page.locator("#doc");
  await docTab(doc, "Source").click();
  await expect(docTab(doc, "Source")).toHaveAttribute("aria-selected", "true");
  await doc.evaluate((el) => ((window as DocsWindow).firstDocument = el));
  await served.publish(
    2,
    DOCUMENT_PAGE.replace("<lf-text-document", "<section><lf-text-document").replace(
      "</lf-text-document>",
      "</lf-text-document></section>",
    ),
    "move the document into a section",
  );
  await waitForRevision(page, 2);
  expect(
    await page.evaluate(() => (window as DocsWindow).firstDocument!.isConnected),
  ).toBe(false);
  await expect(docTab(doc, "Source")).toHaveAttribute("aria-selected", "true");
});

test("an exported markdown document keeps its preview and source switch", async ({
  isolatedSession,
  page,
  serve,
}) => {
  const served = await serve(
    leafPage(
      "Offline document",
      '<h1>Offline document</h1><lf-text-document id="document" source="document-text" preview="markdown"></lf-text-document>',
    ),
  );
  const text = "# Captured heading\n\nA **captured** paragraph.\n";
  await served.setData("document-text", text);
  const out = path.join(isolatedSession.dir, "document.html");
  await runLeaf(
    ["page", "export", "--runtime", served.pageDir, "--out", out],
    isolatedSession.env,
  );
  await openPage(page, pathToFileURL(out).href);

  const doc = page.locator("#document");
  await expect(doc.getByRole("heading", { name: "Captured heading" })).toBeVisible();
  await expect(doc.locator("strong")).toHaveText("captured");
  const source = docTab(doc, "Source");
  await source.click();
  await expect(doc.locator("pre")).toBeVisible();
  expect(await doc.locator("code").textContent()).toBe(text);
  await source.press("Home");
  await expect(doc.getByRole("heading", { name: "Captured heading" })).toBeVisible();
  await page.keyboard.press("g");
  await rendered(page);
  await expect(page.locator("body")).not.toHaveAttribute("data-lf-go-to-active", /.*/);
  await page.keyboard.press("?");
  await rendered(page);
  await expect(page.getByRole("dialog")).toHaveCount(0);
  await expect(page.locator(".lf-floating-panel")).toBeHidden();
  await docTab(doc, "Preview").press("ArrowRight");
  await expect(source).toHaveAttribute("aria-selected", "true");
});

test("an HTML document previews its own styles and refreshes from its source", async ({
  page,
  serve,
}) => {
  const text =
    "<!doctype html><html><head><style>body { color: rgb(193, 2, 151); } h1 { font-size: 25px; }</style></head>" +
    '<body><h1>Isolated document</h1><p id="execution"></p><p id="isolation"></p><script>' +
    "document.querySelector('#execution').textContent = 'Script executed';" +
    "try { parent.document.querySelector('#leaf-title').textContent = 'Changed';" +
    "document.querySelector('#isolation').textContent = 'Parent document accessible';" +
    "} catch { document.querySelector('#isolation').textContent = 'Parent document denied'; }" +
    "</script></body></html>";
  const served = await serve(
    leafPage(
      "HTML evidence",
      '<h1 id="leaf-title">HTML evidence</h1><lf-text-document id="document" source="html-text" preview="html" label="HTML capture"></lf-text-document>',
    ),
  );
  await served.setData("html-text", text);
  await openPage(page, served.url);

  const doc = page.locator("#document");
  const frame = doc.frameLocator("iframe");
  const heading = frame.getByRole("heading", { name: "Isolated document" });
  await expect(heading).toBeVisible();
  await expect(heading).toHaveCSS("color", "rgb(193, 2, 151)");
  await expect(heading).toHaveCSS("font-size", "25px");
  await expect(frame.locator("#execution")).toHaveText("Script executed");
  await expect(frame.locator("#isolation")).toHaveText("Parent document denied");
  await expect(page.locator("#leaf-title")).toHaveText("HTML evidence");
  expect(
    await page.locator("#leaf-title").evaluate((el) => getComputedStyle(el).color),
  ).not.toBe("rgb(193, 2, 151)");

  const source = docTab(doc, "Source");
  await source.click();
  await expect(doc.locator("pre")).toBeVisible();
  expect(await doc.locator("code").textContent()).toBe(text);

  const held = await holdMatching(page, () => true, "**/preview-style.css");
  const updated = text
    .replace("Isolated document", "Updated document")
    .replace("</head>", '<link rel="stylesheet" href="/preview-style.css"></head>');
  let captured: Awaited<ReturnType<typeof anchorsInPage.call<"selectedPassage">>>;
  try {
    await served.setData("html-text", updated);
    const cssRoute = await held.next();
    expect(await readiness(page)).not.toBeNull();

    await served.setData("html-text", updated);
    const answer = await page.request.get(`${new URL(page.url()).origin}/api/state`);
    let snapshot: { revision: string; run: string };
    try {
      expect(answer.ok()).toBe(true);
      const body = (await answer.json()) as {
        data: { sources: Record<string, { revision: string; run: string }> };
      };
      snapshot = body.data.sources["html-text"]!;
    } finally {
      await answer.dispose();
    }
    const revision = snapshot.revision;
    await widgetsCodeAndDocuments.waitFor("holdsRun", page, [
      "html-text",
      snapshot.run,
    ]);
    expect(await readiness(page)).not.toBeNull();
    await expect(doc.locator("pre")).toHaveAttribute(
      "data-lf-source-revision",
      revision,
    );

    await selectWordIn(page, doc.locator("code"), "Updated document");
    expect(await page.evaluate(() => getSelection()?.toString() ?? "")).toContain(
      "Updated document",
    );
    captured = await anchorsInPage.call("selectedPassage", page);
    const read = await widgetsCodeAndDocuments.call("sourceReading", page, "html-text");
    expect(captured?.revision).toBe(revision);
    expect(read?.revision).toBe(revision);
    expect(captured?.source).toBe("html-text");
    expect(captured?.datum).toBe("source");

    await page.keyboard.press("c");
    const draftBox = page.locator(".lf-anchored-comment-box-draft leaf-text");
    await expect(draftBox).toBeFocused();
    await writeField(draftBox, "Comment captured while the preview loads.");
    await cssRoute.fulfill({
      status: 200,
      contentType: "text/css",
      body: "h1 { color: rgb(12, 93, 47); }",
    });
  } finally {
    await held.release();
  }

  await told(page);
  await rendered(page);
  await sending(page, "the source comment captured during preview loading", () =>
    page
      .locator(".lf-anchored-comment-box-draft leaf-text")
      .press("ControlOrMeta+Enter"),
  );
  const comment = (await served.readEvents()).find(
    (e) =>
      e.kind === "comment" && e["text"] === "Comment captured while the preview loads.",
  );
  expect(comment?.["anchor"]).toEqual(captured!.anchor);
  expect(await doc.locator("code").textContent()).toBe(updated);
  await source.press("Home");
  await expect(docTab(doc, "Preview")).toBeFocused();
  const updatedHeading = frame.getByRole("heading", { name: "Updated document" });
  await expect(updatedHeading).toBeVisible();
  await expect(updatedHeading).toHaveCSS("color", "rgb(12, 93, 47)");
});

test("a text document refresh keeps selection in unchanged text", async ({
  page,
  serve,
}) => {
  const codePair = [
    'first = "old"\nsecond = "selected"\n',
    'first = "new beginning"\n',
  ] as const;
  const cases = [
    ["#plain-document", "plain-text", ...codePair],
    ["#python-document", "python-text", ...codePair],
    [
      "#markdown-document .lf-text-document-preview",
      "markdown-text",
      'First, old.\n\n```python\nsecond = "selected"\n```\n',
      "First, new beginning.\n",
    ],
    [
      "#markdown-list .lf-text-document-preview",
      "markdown-list",
      '- First, old.\n- Second:\n\n  ```python\n  second = "selected"\n  ```\n',
      "- First, new beginning.\n",
    ],
  ] as const;
  const tags =
    '<lf-text-document id="plain-document" source="plain-text"></lf-text-document>' +
    '<lf-text-document id="python-document" source="python-text" class="language-python"></lf-text-document>' +
    '<lf-text-document id="markdown-document" source="markdown-text" label="NOTES.md" preview="markdown"></lf-text-document>' +
    '<lf-text-document id="markdown-list" source="markdown-list" label="LIST.md" preview="markdown"></lf-text-document>';
  const served = await serve(
    leafPage(
      "patch",
      `<h1 id="t">Review</h1>${fillerParagraphs("lead", 30)}${tags}${fillerParagraphs("tail", 30)}`,
    ),
  );
  for (const [, name, initial] of cases) await served.setData(name, initial);
  await openPage(page, served.url);

  for (const [selector, name, oldText, changed] of cases) {
    await test.step(name, async () => {
      const code = page.locator(`${selector} code`);
      await code.scrollIntoViewIfNeeded();
      await selectWordIn(page, code, "selected");
      const read = () =>
        page.evaluate(() => ({
          selection: getSelection()?.toString() ?? "",
          scroll: scrollY,
        }));
      const before = await read();
      expect(before.selection).toBe("selected");
      await served.setData(name, changed + oldText.slice(oldText.indexOf("\n") + 1));
      await told(page);
      await rendered(page);
      await expect(page.locator(selector)).toContainText(
        changed.replace(/^[-\n ]+|[-\n ]+$/g, ""),
      );
      expect(await read(), selector).toEqual(before);
    });
  }
});

test(
  "a text document update keeps a selection it carries into another run",
  { tag: "@firefox" },
  async ({ browserName, page, serve }) => {
    let lines = Array.from({ length: 278 }, (_, i) => `line ${i + 1}`);
    lines[127] = "selected passage";
    const served = await serve(
      leafPage(
        "Run edges",
        '<h1>Run log</h1><lf-text-document id="log" source="log-text"></lf-text-document>',
      ),
    );
    await served.setData("log-text", `${lines.join("\n")}\n`);
    await openPage(page, served.url);

    await selectWords(page, `${ROWS} >> nth=127`);
    const selected = await page.evaluate(() => getSelection()?.toString() ?? "");
    expect(selected).toContain("selected passage");

    for (const [added, edit] of [
      [1, ""],
      [0, ", edited"],
      [200, " twice"],
    ] as const) {
      const at = lines.findIndex((line) => line.startsWith("selected"));
      lines[at] = `${lines[at]!}${edit}`;
      lines = [
        ...Array.from({ length: added }, (_, i) => `added ${added} ${i}`),
        ...lines,
      ];
      await served.setData("log-text", `${lines.join("\n")}\n`);
      await told(page);
      await rendered(page);
      const row = page.locator(ROWS).nth(at + added);
      await expect(row).toHaveText(lines[at + added]!);
      const now = await page.evaluate(() => getSelection()?.toString() ?? "");
      if (!edit) {
        expect(now).toBe(selected);
      } else {
        expect(now).toContain("selected passage");
        const words = new Set(now.split(/\s+/));
        expect(words.has("line") || words.has("added")).toBe(false);
      }
      if (browserName === "chromium") {
        await row.evaluate((el) => el.scrollIntoView({ block: "center" }));
        await rendered(page);
        const drawn = await drawnNumbers(page, "log");
        expect(drawn.some(([n]) => n === at + added + 1)).toBe(true);
        expect(drawn.every(([n, text]) => text === String(n))).toBe(true);
      }
    }
  },
);

test("an excerpt shows and answers to its source line numbers", async ({
  page,
  serve,
}) => {
  const served = await serve(
    leafPage(
      "excerpt",
      `
<h1 id="t">Runs</h1>
<p id="lede">The loop that finds each run.</p>
<lf-code id="walk" lines="1505-1507,1550-1552" hi="1550"><pre><code class="language-rust">
fn merge_sort()
{
    let len = v.len();
    while end &gt; 0 {
        let mut start = end - 1;
        start -= 1;
</code></pre>
<lf-note at="1551">One run per pass.</lf-note>
<lf-note id="gap" at="1520">Setup, left out.</lf-note>
</lf-code>
<lf-code id="short" lines="10-11"><pre>
one
two
three
</pre>
<lf-note id="far" at="99">Past the end.</lf-note>
</lf-code>
<lf-code id="vast" lines="1-999999999999"><pre>
only
</pre></lf-code>`,
    ),
  );
  await openPage(page, served.url);

  const rows = page.locator("#walk .lf-code-source > *");
  await expect(rows).toHaveCount(8);
  expect(
    await rows.evaluateAll((rs) =>
      rs.map((r) =>
        r.classList.contains("lf-code-elided")
          ? [
              "elided",
              (r as HTMLElement).dataset["lfElided"],
              r.querySelector("lf-note")!.textContent,
            ]
          : r.classList.contains("lf-code-note")
            ? ["note"]
            : [getComputedStyle(r, "::before").content, r.hasAttribute("data-lf-hi")],
      ),
    ),
  ).toEqual([
    ['"1505"', false],
    ['"1506"', false],
    ['"1507"', false],
    ["elided", "42 lines", "Setup, left out."],
    ['"1550"', true],
    ['"1551"', false],
    ["note"],
    ['"1552"', false],
  ]);

  const short = page.locator("#short .lf-code-source > *");
  await expect(short).toHaveCount(4);
  expect(
    await short.evaluateAll((rs) =>
      rs.map((r) =>
        r.classList.contains("lf-code-note")
          ? r.querySelector("lf-note")!.id
          : getComputedStyle(r, "::before").content,
      ),
    ),
  ).toEqual(['"10"', '"11"', '"12"', "far"]);

  const vast = page.locator("#vast .lf-code-source > .lf-code-line");
  await expect(vast).toHaveCount(1);
  expect(await vast.evaluate((r) => getComputedStyle(r, "::before").content)).toBe(
    '"1"',
  );

  const [codeX, keyX, cardX] = await page.evaluate(() => {
    const start = (node: Element) => {
      const r = document.createRange();
      const first = node.firstChild!;
      r.setStart(first.firstChild ?? first, 0);
      return r.getBoundingClientRect().left;
    };
    const root = document.querySelector("#walk")!;
    const walker = document.createTreeWalker(
      root.querySelector('[data-lf-line="1551"]')!,
      NodeFilter.SHOW_TEXT,
    );
    let key: Range | null = null;
    for (
      let n = walker.nextNode() as Text | null;
      n && !key;
      n = walker.nextNode() as Text | null
    ) {
      const at = n.data.search(/\S/);
      if (at < 0) continue;
      key = document.createRange();
      key.setStart(n, at);
      key.setEnd(n, at + 1);
    }
    const note = root.querySelector(".lf-code-note")!;
    const card =
      note.getBoundingClientRect().left +
      Number.parseFloat(getComputedStyle(note, "::before").left);
    return [
      start(root.querySelector(".lf-code-line")!),
      key!.getBoundingClientRect().left,
      card,
    ] as const;
  });
  expect(keyX).toBeGreaterThan(codeX + 1);
  expect(Math.abs(cardX - keyX)).toBeLessThan(1);

  const [gutter, caption] = await page.evaluate(() =>
    [document.querySelector("#walk .lf-code-line")!, document.querySelector("#gap")!]
      .map((el) => el.getBoundingClientRect())
      .map((r) => [r.left, r.height] as const),
  );
  expect(caption![0]).toBeGreaterThan(codeX);
  expect(caption![1]).toBeLessThan(2 * gutter![1]);

  expect(await widgetTrips.call("ask", page, "walk", "1507-1550")).toBe("1507");
  expect(await widgetTrips.call("ask", page, "walk", "1520")).toBe("1508-1549");
  expect(await widgetTrips.call("ask", page, "walk", "3")).toBeNull();

  const [first, last] = await page.locator("#walk .lf-code-source").evaluate((pre) => {
    const walker = document.createTreeWalker(pre, NodeFilter.SHOW_TEXT, (n) =>
      (n as Text).data.trim() ? NodeFilter.FILTER_ACCEPT : NodeFilter.FILTER_SKIP,
    );
    const texts: Text[] = [];
    for (
      let n = walker.nextNode() as Text | null;
      n;
      n = walker.nextNode() as Text | null
    )
      texts.push(n);
    const glyph = (n: Text, at: number) => {
      const r = document.createRange();
      r.setStart(n, at);
      r.setEnd(n, at + 1);
      return r.getBoundingClientRect();
    };
    const a = glyph(texts[0]!, texts[0]!.data.search(/\S/));
    const b = glyph(texts.at(-1)!, texts.at(-1)!.data.trimEnd().length - 1);
    return [
      [a.left, a.top + a.height / 2],
      [b.right, b.top + b.height / 2],
    ] as const;
  });
  const excerpt =
    "fn merge_sort()\n{\n    let len = v.len();\nSetup, left out.\n" +
    "    while end > 0 {\n        let mut start = end - 1;\nOne run per pass.\n" +
    "        start -= 1;";
  for (const start of [first, [gutter![0] + 8, first[1]] as const]) {
    await page.evaluate(() => getSelection()?.removeAllRanges());
    await select(page, start, last);
    expect(await page.evaluate(() => getSelection()?.toString())).toBe(excerpt);
    expect((await anchorsInPage.call("selectedPassage", page))?.quote).toBe(
      excerpt.split(/\s+/).join(" "),
    );
  }
});

test("a code note can start, end, or stand inside a comment quote", async ({
  page,
  serve,
}) => {
  const first = "def alpha(value):";
  const second = "return value + 1";
  const note = "The note says hello world.";
  const third = "def beta(value):";
  const served = await serve(
    leafPage(
      "Code note quotation",
      `<h1>Code note quotation</h1><lf-code id="code"><pre><code class="language-python">${first}\n    ${second}\n${third}\n    return value + 2</code></pre><lf-note id="note" at="2">${note}</lf-note></lf-code>`,
    ),
  );
  await openPage(page, served.url);

  const point = (selector: string, words: string, end = false) =>
    page.locator(selector).evaluate(
      (root, [target, pickEnd]: readonly [string, boolean]) => {
        const nodes: Text[] = [];
        const walk = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
        for (
          let n = walk.nextNode() as Text | null;
          n;
          n = walk.nextNode() as Text | null
        )
          nodes.push(n);
        const start = nodes
          .map((n) => n.data)
          .join("")
          .indexOf(target);
        if (start < 0) throw new Error(`no ${JSON.stringify(target)}`);
        const finish = start + target.length;
        const range = document.createRange();
        let at = 0;
        for (const n of nodes) {
          const after = at + n.data.length;
          if (start >= at && start < after) range.setStart(n, start - at);
          if (finish > at && finish <= after) {
            range.setEnd(n, finish - at);
            break;
          }
          at = after;
        }
        const rects = nodes.flatMap((n) => {
          if (!range.intersectsNode(n)) return [];
          const part = document.createRange();
          part.setStart(n, n === range.startContainer ? range.startOffset : 0);
          part.setEnd(n, n === range.endContainer ? range.endOffset : n.length);
          return [...part.getClientRects()].filter((r) => r.width);
        });
        const { left, right, top, height } = pickEnd ? rects.at(-1)! : rects[0]!;
        return [pickEnd ? right - 1 : left + 1, top + height / 2] as const;
      },
      [words, end] as const,
    );

  const start1 = await point('#code [data-lf-line="1"]', first);
  const start2 = await point('#code [data-lf-line="2"]', second);
  const end3 = await point('#code [data-lf-line="3"]', third, true);
  const noteStart = await point("#note", note);
  const noteEnd = await point("#note", note, true);
  const whole = `${first}\n    ${second}\n${note}\n${third}`;
  const quote = page.locator("#lf-anchored-comment-box-quote");

  for (const [start, end, selected] of [
    [start1, end3, whole],
    [end3, start1, whole],
    [start2, noteEnd, `${second}\n${note}`],
    [noteStart, end3, `${note}\n${third}`],
    [noteStart, noteEnd, note],
  ] as const) {
    await select(page, start, end);
    expect(await page.evaluate(() => getSelection()?.toString())).toBe(selected);
    await page.keyboard.press("c");
    await expect(quote).toHaveText(`“${selected.split(/\s+/).join(" ")}”`);
    await page.keyboard.press("Escape");
    await expect(quote).toBeHidden();
  }

  const lines = await widgetsCodeAndDocuments.call("passageLines", page, {
    element: "code",
    quote: first,
  });
  expect(lines?.length).toBeGreaterThan(0);
  expect([...new Set(lines)]).toEqual(["1"]);
});

test("a code line longer than its block wraps under its own indent", async ({
  page,
  serve,
}) => {
  const call = `        return compute(${Array.from({ length: 40 }, (_, i) => `arg_${i}`).join(", ")})`;
  const digest = Array.from({ length: 100 }, (_, i) =>
    i.toString(16).padStart(2, "0"),
  ).join("");
  const served = await serve(
    leafPage(
      "wrap",
      `<h1 id="t">Wrap</h1><lf-code id="walk"><pre><code class="language-python">\ndef ceiling(limit):\n${call}\n${digest}\n</code></pre></lf-code>`,
    ),
  );
  await openPage(page, served.url);
  await expect(page.locator("#walk .lf-code-line")).toHaveCount(3);

  const reading = await page.evaluate(() => {
    const pre = document.querySelector("#walk .lf-code-source")!;
    const [first, ...longLines] = pre.querySelectorAll(".lf-code-line");
    const glyph = document.createRange();
    const text = document.createTreeWalker(first!, NodeFilter.SHOW_TEXT).nextNode()!;
    glyph.setStart(text, 0);
    glyph.setEnd(text, 1);
    const { left: codeX, width: ch } = glyph.getBoundingClientRect();
    const rows = (line: Element) => {
      const range = document.createRange();
      range.selectNodeContents(line);
      const starts = new Map<number, number>();
      for (const r of range.getClientRects()) {
        if (!r.width || !r.height) continue;
        const top = Math.round(r.top);
        starts.set(top, Math.min(starts.get(top) ?? Infinity, r.left));
      }
      return [...starts]
        .sort(([a], [b]) => a - b)
        .map(([, left]) => Math.round((left - codeX) / ch));
    };
    return {
      scrolls: pre.scrollWidth > pre.clientWidth,
      rows: longLines.map(rows),
      gutterSpans: longLines.map(
        (line) =>
          getComputedStyle(line, "::before").height ===
          `${line.getBoundingClientRect().height}px`,
      ),
    };
  });
  expect(reading.scrolls).toBe(false);
  const [callRows, digestRows] = reading.rows;
  expect(callRows![0]).toBe(0);
  expect(callRows!.length).toBeGreaterThan(1);
  expect([...new Set(callRows!.slice(1))]).toEqual([10]);
  expect(digestRows![0]).toBe(0);
  expect(digestRows!.length).toBeGreaterThan(1);
  expect([...new Set(digestRows!.slice(1))]).toEqual([2]);
  expect(reading.gutterSpans).toEqual([true, true]);

  const pre = page.locator("#walk .lf-code-source");
  const line = page.locator("#walk .lf-code-line").nth(1);
  const authored = await page.addStyleTag({
    content: "#walk .lf-code-line { white-space: pre; overflow-wrap: normal; }",
  });
  await expect(line).toHaveCSS("white-space", "pre");
  await pre.focus();
  await page.keyboard.press("w");
  await expect(line).toHaveCSS("white-space", "pre-wrap");
  await page.keyboard.press("w");
  await expect(line).toHaveCSS("white-space", "pre");
  await authored.evaluate((n) => {
    n.textContent =
      "#walk .lf-code-line { white-space: pre-wrap !important; overflow-wrap: anywhere !important; }";
  });
  await expect(line).toHaveCSS("white-space", "pre");
  await expect(line).toHaveCSS("overflow-wrap", "normal");

  await pre.evaluate((node) => (node.scrollLeft = 80));
  const horizontal = await pre.evaluate((node) => node.scrollLeft);
  expect(horizontal).toBeGreaterThan(0);
  await page.keyboard.press("w");
  await expect(line).toHaveCSS("white-space", "pre-wrap");
  await page.keyboard.press("w");
  await rendered(page);
  expect(await pre.evaluate((node) => node.scrollLeft)).toBe(horizontal);
  await page.emulateMedia({ media: "print" });
  await expect(line).toHaveCSS("white-space", "pre-wrap");
  await expect(line).toHaveCSS("overflow-wrap", "anywhere");
});

test("a long first word starts beside its line number", async ({ browser, serve }) => {
  const word = "reconcile_settlement_ledger_for_every_region_and_processor";
  const served = await serve(
    leafPage(
      "Long first word",
      `<lf-code id="walk"><pre><code class="language-python">\nif settled:\n            ${word}(ledger)\n</code></pre></lf-code>`,
    ),
  );
  const page = await openPage(
    await browser.newPage({ viewport: { width: 390, height: 844 } }),
    served.url,
  );
  const line = page.locator("#walk .lf-code-line").nth(1);
  await expect(line).toContainText(word);
  const rows = await line.evaluate((el) => {
    const at = new Range();
    const texts = document.createTreeWalker(el, NodeFilter.SHOW_TEXT);
    const tops: number[] = [];
    for (
      let t = texts.nextNode() as Text | null;
      t;
      t = texts.nextNode() as Text | null
    ) {
      for (let i = 0; i < t.data.length; i += 1) {
        if (!t.data[i]!.trim()) continue;
        at.setStart(t, i);
        at.setEnd(t, i + 1);
        tops.push(at.getBoundingClientRect().top);
      }
    }
    const { top } = el.getBoundingClientRect();
    return [tops[0]! - top < 12, tops.at(-1)! - top > 12];
  });
  expect(rows).toEqual([true, true]);
});

test("a deeply indented line keeps room for its words in a narrow frame", async ({
  page,
  serve,
}) => {
  const served = await serve(
    leafPage(
      "Deep line",
      `<div style="width: 230px"><lf-code id="deep"><pre><code class="language-rust">\n${" ".repeat(24)}while start > 0 && compare(&v[start], &v[start - 1]) {}\n</code></pre></lf-code></div>`,
    ),
  );
  await openPage(page, served.url);
  const line = page.locator("#deep .lf-code-line").first();
  expect(
    await line.evaluate(
      (el) => el.clientHeight / parseFloat(getComputedStyle(el).lineHeight),
    ),
  ).toBeLessThan(12);
});

test("a tap that shows a document's toolbar presses none of its marks", async ({
  browser,
  serve,
}) => {
  const served = await serve(
    leafPage(
      "capture",
      '<h1 id="t">Capture</h1><lf-text-document id="doc" label="capture.md" preview="markdown"><pre>first line\n\nsecond line</pre></lf-text-document>',
    ),
  );
  const context = await browser.newContext({
    viewport: { width: 390, height: 760 },
    hasTouch: true,
    isMobile: true,
  });
  await allowClipboard(context);
  const page = await openPage(await context.newPage(), served.url);

  await page.locator("#doc").getByRole("tab", { name: "Source" }).tap();
  const toolbar = page.locator("#doc .lf-text-document-bar");
  await expect(toolbar).toBeVisible();
  await expect(toolbar).toHaveCSS("opacity", "0");
  await page.evaluate(() => navigator.clipboard.writeText("cleared"));
  const box = await boxOf(toolbar.getByRole("button", { name: "Copy code" }));
  const [x, y] = [box.x + box.width / 2, box.y + box.height / 2];
  await page.touchscreen.tap(x, y);
  await expect(toolbar).not.toHaveCSS("opacity", "0");
  await rendered(page);
  expect(await page.evaluate(() => navigator.clipboard.readText())).toBe("cleared");
  await page.touchscreen.tap(x, y);
  await expect(toolbar.getByRole("button", { name: "Code copied" })).toHaveCount(1);
  expect(await page.evaluate(() => navigator.clipboard.readText())).not.toBe("cleared");
});

test("Enter on a code block in a note copies that code", async ({ page, serve }) => {
  const served = await serve(
    leafPage(
      "Note with code",
      '<h1 id="t">Brackets</h1><lf-code id="walk"><pre><code class="language-python">\ndef bracket(temp):\n    return "steel"\n</code></pre>' +
        '<lf-note id="hint" at="2">Try <pre><code>bracket(-1)</code></pre></lf-note></lf-code>',
    ),
  );
  await openPage(page, served.url);
  await allowClipboard(page.context());

  await page.locator("#hint pre").focus();
  expect(
    (
      await copiedText(page.locator(".lf-chrome .lf-code-copy"), () =>
        page.keyboard.press("Enter"),
      )
    ).trim(),
  ).toBe("bracket(-1)");
  await page.locator("#walk .lf-code-source").focus();
  const outer = page
    .locator("#walk .lf-code-bar")
    .getByRole("button", { name: "Copy code" });
  expect((await copiedText(outer, () => page.keyboard.press("Enter"))).trim()).toBe(
    'def bracket(temp):\n    return "steel"',
  );
});

test("a reader hides a block's notes to read its code whole", async ({
  page,
  serve,
}) => {
  const served = await serve(
    leafPage(
      "notes",
      '<h1 id="t">Brackets</h1><lf-code id="walk"><pre><code class="language-python">\n' +
        'def bracket(temp):\n    if temp &lt; 0:\n        return "steel"\n    return "cedar"\n' +
        '</code></pre><lf-note id="freeze" at="2">Freezing is the only threshold that matters.</lf-note></lf-code>' +
        '<lf-code id="plain"><pre><code class="language-python">\nprint("no notes")\n</code></pre></lf-code>',
    ),
  );
  await openPage(page, served.url);

  const bar = page.locator("#walk .lf-code-bar");
  const toggle = bar.locator(".lf-code-notes-toggle");
  const note = page.locator("#freeze");
  const number = page.locator('#walk [data-lf-line="2"]');

  await expect(bar.locator(":scope > *")).toHaveCount(2);
  expect(
    await bar
      .locator(":scope > *")
      .evaluateAll((marks) => marks.map((m) => m.getAttribute("aria-label"))),
  ).toEqual(["Hide notes", "Copy code"]);
  await expect(page.locator("#plain .lf-code-bar > *")).toHaveCount(1);
  await expect(
    page.locator('#plain .lf-code-bar > [aria-label="Copy code"]'),
  ).toHaveCount(1);
  await expect(note).toBeVisible();
  await page.mouse.move(0, 0);
  await expect(bar).toHaveCSS("opacity", "0");
  const shown = await number.evaluate(
    (line) => getComputedStyle(line, "::before").color,
  );

  await page.locator("#walk .lf-code-source").hover();
  await expect(bar).toHaveCSS("opacity", "1");
  await toggle.click();
  await expect(toggle).toHaveAttribute("aria-label", "Show 1 note");
  await expect(note).toBeHidden();
  expect(
    await number.evaluate((line) => getComputedStyle(line, "::before").color),
  ).not.toBe(shown);

  await page.locator("#walk .lf-code-source").focus();
  await page.keyboard.press("n");
  await expect(toggle).toHaveAttribute("aria-label", "Hide notes");
  await expect(note).toBeVisible();

  await page.keyboard.press("n");
  await expect(note).toBeHidden();
  await allowClipboard(page.context());
  await page.locator("#walk .lf-code-source").hover();
  expect(await copiedText(bar.getByRole("button", { name: "Copy" }))).toBe(
    'def bracket(temp):\n    if temp < 0:\n        return "steel"\n    return "cedar"',
  );

  await page.reload();
  await waitUntilReady(page);
  await expect(page.locator("#walk .lf-code-notes-toggle")).toHaveAttribute(
    "aria-label",
    "Show 1 note",
  );
  await expect(page.locator("#freeze")).toBeHidden();
  await page.emulateMedia({ media: "print" });
  await expect(page.locator("#freeze")).toBeVisible();
});

test("a table in a code note scrolls inside its card", async ({ page, serve }) => {
  const served = await serve(
    leafPage(
      "A table in a note",
      '<h1>A table in a note</h1><lf-code id="code"><pre>def settle(entry):\n    if entry.open:\n        return entry.balance</pre>' +
        '<lf-note at="3">What it returned:<table id="table">' +
        "<tr><th>Before</th><th>After</th><th>Difference</th><th>Reference</th></tr>" +
        "<tr><td>1204</td><td>1320</td><td>116</td><td>invoice</td></tr></table></lf-note></lf-code>",
    ),
  );
  await openPage(page, served.url);
  await resized(page, 390, 844);

  const reading = await page.evaluate(() => {
    const spills = (box: Element) => box.scrollWidth - box.clientWidth;
    const rows = (cell: Element) => {
      const words = document.createRange();
      words.selectNodeContents(cell);
      return new Set([...words.getClientRects()].map((r) => Math.round(r.top))).size;
    };
    const table = document.querySelector("#table")!;
    return {
      block: spills(document.querySelector("#code .lf-code-source")!),
      table: spills(table),
      rows: [...table.querySelectorAll("th, td")].map(rows),
    };
  });
  expect(reading.block).toBeLessThanOrEqual(1);
  expect(reading.table).toBeGreaterThan(1);
  expect([...new Set(reading.rows)]).toEqual([1]);
});

test("code reads left to right on a right-to-left page", async ({ page, serve }) => {
  const note = "هذا السطر يغير الرصيد.";
  const patch =
    "diff --git a/src/run.py b/src/run.py\n--- a/src/run.py\n+++ b/src/run.py\n@@ -1 +1 @@\n-run(old):\n+run(new):\n";
  const served = await serve(
    leafPage(
      "Right to left",
      '<section dir="rtl" lang="ar"><p id="inline">نص <code>/etc/run()</code></p>' +
        '<pre id="plain"><code>run(ledger):</code></pre><pre id="bare">run(ledger):</pre>' +
        `<lf-code id="listing"><pre>run(ledger):</pre><lf-note at="1">${note}</lf-note></lf-code>` +
        `<lf-diff id="patch"><pre>${patch}</pre><lf-diff-note file="src/run.py" side="new" at="1">${note}</lf-diff-note></lf-diff>` +
        '<lf-call-diff id="calls" source="calls" for="patch"></lf-call-diff>' +
        '<lf-worktree-diffs id="trees"><lf-worktree id="tree" label="شجرة" path="/workspace/run" branch="fix/run()" status="changed" files="1" additions="3" deletions="2" open></lf-worktree></lf-worktree-diffs>' +
        '<lf-text-document id="log" source="log" label="run.py"></lf-text-document></section>',
    ),
    { packages: ["diff"] },
  );
  await served.setData("calls", {
    mode: "diff",
    from: "a",
    to: "b",
    trees: [
      {
        entry: "run()",
        tree: { key: "run", label: "run()", status: "added", children: [] },
      },
    ],
  });
  await served.setData("log", { name: "run.py", text: "run(ledger):\n" });
  await openPage(page, served.url);

  for (const selector of [
    "#inline code",
    "#plain",
    "#bare",
    "#listing .lf-code-line",
    "#patch .lf-diff-path",
    "#patch .lf-diff-head .lf-diff-stat",
    "#patch [data-line]",
    "#calls .lf-call-group-summary .lf-call-body",
    "#tree .lf-worktree-ref",
    "#tree .lf-worktree-path code",
    "#tree .lf-worktree-stats .lf-diff-additions",
    ROWS,
  ]) {
    expect(await runsLeftToRight(page.locator(selector).first()), selector).toBe(true);
  }

  for (const selector of ["#plain", ROWS]) {
    const indent = await page
      .locator(selector)
      .first()
      .evaluate((line) => {
        const words = new Range();
        words.selectNodeContents(line);
        return words.getBoundingClientRect().left - line.getBoundingClientRect().left;
      });
    expect(indent, selector).toBeGreaterThanOrEqual(0);
    expect(indent, selector).toBeLessThan(80);
  }

  for (const selector of ["#listing lf-note", "#patch lf-diff-note"]) {
    await expect(page.locator(selector)).toHaveCSS("direction", "rtl");
  }

  for (const selector of ["#listing", "#log .lf-text-document-listing"]) {
    const copy = await boxOf(
      page.locator(selector).getByRole("button", { name: "Copy" }),
    );
    const block = await boxOf(page.locator(selector));
    expect(copy.x, selector).toBeGreaterThan(block.x + block.width / 2);
  }
});

test("plain text script bodies render unescaped across widgets", async ({
  page,
  serve,
}) => {
  const html = leafPage(
    "Raw bodies",
    `
<h1 id="t">Raw bodies</h1>
<lf-code id="raw-code" class="language-typescript"><script type="text/plain">
function check<T>(x: number, y: number): boolean {
  return x < 10 && y > 0;
}
</script></lf-code>
<lf-chart id="raw-chart"><script type="text/plain">
{ariaLabel: "Values where x < 10 & y > 0", marks: [Plot.barY([{name: "A & B", value: 3}, {name: "C > D", value: 5}], {x: "name", y: "value", fill: "var(--lf-series-1)"})]}
</script></lf-chart>
<lf-diagram id="raw-diagram"><script type="text/plain">
flowchart LR
  accTitle: Raw arrows & labels
  accDescr: Input flows to Output
  In["x < 10 & y > 0"] --> Out["done"]
</script></lf-diagram>
<lf-draft id="raw-draft"><script type="text/plain">
**Keep** \`a < b & c > d\`.</script></lf-draft>
<lf-text-document id="raw-doc" label="notes.md" preview="markdown"><script type="text/plain">
# Notes

Check \`x < 10 && y > 0\`.
</script></lf-text-document>
<lf-diff id="raw-diff"><script type="text/plain">
diff --git a/check.ts b/check.ts
--- a/check.ts
+++ b/check.ts
@@ -1 +1 @@
-if (x < 10 && y > 0)
+if (x <= 10 && y >= 0)
</script></lf-diff>`,
  );
  const served = await serve(html);
  await openPage(page, served.baseUrl);

  const code = page.locator("#raw-code");
  await expect(code).toContainText("function check<T>(x: number, y: number): boolean");
  await expect(code).toContainText("return x < 10 && y > 0;");
  expect(await code.locator(".lf-code-line span[style]").count()).toBeGreaterThan(0);

  const chart = page.locator("#raw-chart svg");
  await expect(chart).toBeVisible();
  await expect(chart).toHaveAttribute("aria-label", "Values where x < 10 & y > 0");
  await expect(chart).toContainText("A & B");
  await expect(chart).toContainText("C > D");

  const diagram = page.locator("#raw-diagram svg");
  await expect(diagram).toBeVisible();
  await expect(diagram).toContainText("x < 10 & y > 0");
  await expect(diagram).toHaveAttribute("aria-label", "Raw arrows & labels");
  await expect(diagram.locator(":scope > title")).toHaveCount(0);

  const draft = page.locator("#raw-draft");
  await expect(draft.locator("strong")).toHaveText("Keep");
  await expect(draft.locator("code")).toHaveText("a < b & c > d");

  const doc = page.locator("#raw-doc");
  await expect(doc.getByRole("heading", { name: "Notes" })).toBeVisible();
  await expect(doc.locator(".lf-text-document-preview code")).toHaveText(
    "x < 10 && y > 0",
  );

  const diff = page.locator("#raw-diff");
  await expect(diff).toContainText("if (x < 10 && y > 0)");
  await expect(diff).toContainText("if (x <= 10 && y >= 0)");

  await page.evaluate(() => ((window as DocsWindow).__sameDocument = true));
  await served.publish(
    2,
    html.replace("return x < 10 && y > 0;", "return x < 20 && y > 1;"),
    "update raw script body",
  );
  await waitForRevision(page, 2);
  await expect(code).toContainText("return x < 20 && y > 1;");
  expect(await page.evaluate(() => (window as DocsWindow).__sameDocument)).toBe(true);
});

/** Hold the first draws of closed tabs' documents, which follow presentation one a task
 *  after a zero-delay timeout (lf-text-document.js, `drawLater`), until `drawNext`. */
const holdDraws = (page: Page) =>
  page.addInitScript(() => {
    const held: (() => void)[] = ((window as DocsWindow).heldDraws = []);
    const timeout = window.setTimeout;
    window.setTimeout = ((draw: () => void, ms?: number, ...rest: unknown[]) =>
      !ms &&
      document.body?.hasAttribute("data-lf-presented") &&
      String(draw).includes("[native code]") &&
      new Error().stack?.includes("lf-text-document.js")
        ? held.push(draw)
        : timeout(draw, ms, ...rest)) as typeof window.setTimeout;
  });

async function drawNext(page: Page): Promise<void> {
  await page.waitForFunction(() => (window as DocsWindow).heldDraws?.length);
  await page.evaluate(() => (window as DocsWindow).heldDraws!.shift()!());
}

/** Open a page whose held documents keep it from the readiness `openPage` waits for. */
const openHeld = (page: Page, url: string) =>
  confirmingResizeNotices(page, async () => {
    await page.goto(url);
    await page.waitForFunction(() => document.body.hasAttribute("data-lf-presented"));
  });

async function closedDocuments(serve: ServeFixture, count: number) {
  const served = await serve(leafPage("Documents", documentTabs(count)));
  for (let at = 0; at < count; at += 1) {
    const lines = Array.from(
      { length: 40 },
      (_, line) => `line ${line} of document ${at}\n`,
    ).join("");
    await served.setData(`text-${at}`, lines);
  }
  return served;
}

const watchRows = (page: Page) =>
  page.evaluate(() => {
    const records: MutationRecord[] = ((window as DocsWindow).rowRecords = []);
    new MutationObserver((more) => records.push(...more)).observe(
      document.querySelector("#log code")!,
      { childList: true, characterData: true, subtree: true },
    );
  });

/** What the listing's rows and runs took since the last reading. */
const readRowChanges = (page: Page) =>
  page.evaluate(() => {
    const code = document.querySelector("#log code");
    const edited = new Set<string>();
    const runs = new Set<Node>();
    let [added, removed] = [0, 0];
    for (const { target, addedNodes, removedNodes } of (
      window as DocsWindow
    ).rowRecords!.splice(0)) {
      if (target.parentElement === code) {
        added += addedNodes.length;
        removed += removedNodes.length;
        runs.add(target);
      } else if (target !== code) {
        const row = target instanceof Element ? target : target.parentElement;
        if (row?.isConnected) edited.add(row.textContent ?? "");
      }
    }
    return { edited: [...edited], added, removed, runs: runs.size };
  });

async function rewriteLog(
  served: ServedPage,
  page: Page,
  lines: readonly string[],
): Promise<void> {
  const text = `${lines.join("\n")}\n`;
  await served.setData("log-text", text);
  await told(page);
  await rendered(page);
  expect(await page.locator("#log code").textContent()).toBe(text);
}

async function showRow(page: Page, line: number): Promise<void> {
  await page
    .locator(ROWS)
    .nth(line - 1)
    .evaluate((row) => row.scrollIntoView({ block: "center" }));
  await rendered(page);
}

/** Every number drawn round `line` is its row's place. Only Chromium's layout tree
 *  tells the text a counter draws. */
async function expectNumbered(page: Page, line: number): Promise<void> {
  if (page.context().browser()!.browserType().name() !== "chromium") return;
  await showRow(page, line);
  const drawn = await drawnNumbers(page, "log");
  expect(drawn.map(([at]) => at)).toContain(line);
  expect(drawn).toEqual(drawn.map(([at]) => [at, String(at)]));
}

function readRowColours(page: Page): Promise<[string, number, number][][]> {
  return page.evaluate(() => {
    const rows = [...document.querySelectorAll("#log .lf-text-document-run > *")].slice(
      250,
      263,
    );
    const found: [string, number, number][][] = rows.map(() => []);
    for (const [name, highlight] of CSS.highlights) {
      for (const range of highlight) {
        const at = rows.indexOf(
          (range as Range).startContainer.parentElement as Element,
        );
        if (at >= 0) {
          found[at]!.push([name, range.startOffset, range.endOffset]);
        }
      }
    }
    return found.map((row) => row.sort((a, b) => a[1] - b[1]));
  });
}

test("a closed tab's document marks its data while later ones wait", async ({
  page,
  serve,
}) => {
  const served = await closedDocuments(serve, 4);
  await holdDraws(page);
  await openHeld(page, served.url);

  const waiting = page.locator("#doc-3 [data-lf-source]");
  await drawNext(page);
  await expect(page.locator("#doc-1 figure")).toHaveAttribute(
    "data-lf-source",
    "text-1",
  );
  await expect(waiting).toHaveCount(0);

  await docTab(page, "Doc 2").click();
  await drawNext(page);
  await expect(page.locator("#doc-2 figure")).toHaveAttribute(
    "data-lf-source",
    "text-2",
  );
  await expect(waiting).toHaveCount(0);

  await drawNext(page);
  await expect(page.locator("#doc-3 figure")).toHaveAttribute(
    "data-lf-source",
    "text-3",
  );
});

test("an unmounted closed document does not spend a deferred draw turn", async ({
  page,
  serve,
}) => {
  const served = await serve(
    leafPage("Documents", `<lf-group id="docs-group">${documentTabs(2)}</lf-group>`),
  );
  for (let at = 0; at < 2; at += 1) {
    await served.setData(`text-${at}`, `line 0 of document ${at}\n`);
  }
  await holdDraws(page);
  // Hold an outer widget (`lf-group`, which `lf-text-document` does not import) until
  // the nested documents mount inside its `SeatLoading` placeholder, then release it so
  // `SeatLoading` unmounts before presentation. `Readings.close()` must cancel its
  // queued `drawLater` entry so the first `drawNext` draws `#doc-1`.
  await confirmingResizeNotices(page, async () => {
    await holdRoutes(page, "**/widgets/lf-group.js", async (heldGroup) => {
      await page.goto(served.url, { waitUntil: "commit" });
      await heldGroup;
      await expect(page.locator("lf-text-document[data-lf-rendered]")).toHaveCount(2);
    });
    await page.waitForFunction(() => document.body.hasAttribute("data-lf-presented"));
  });

  await drawNext(page);
  await expect(page.locator("#doc-1 figure")).toHaveAttribute(
    "data-lf-source",
    "text-1",
  );
});

test(
  "a long text document draws the lines in view and keeps the rest whole",
  { tag: "@firefox" },
  async ({ browser, page, serve }) => {
    // Long tokens stand in every run but the last, which the drag to the bottom draws:
    // Firefox draws more lines than the size says over them, and the drag would stop
    // short, a limit Leaf accepts.
    const text = Array.from({ length: 1000 }, (_, idx) => {
      const i = idx + 1;
      const body =
        i % 7 === 0 && i <= 7 * 128
          ? Buffer.from(
              Array.from({ length: 240 }, (_, k) => (i * 31 + k * 101) % 256),
            ).toString("base64")
          : i % 3 === 0
            ? "wrapping words ".repeat(20)
            : "short";
      return `line ${i} ${body}\n`;
    }).join("");
    const served = await serve(
      leafPage(
        "Long evidence",
        '<h1>Run log</h1><lf-text-document id="log" source="log-text"></lf-text-document>',
      ),
    );
    await served.setData("log-text", text);
    await openPage(page, served.url);

    expect(await page.locator("#log code").textContent()).toBe(text);
    await expect(page.locator("#log .lf-text-document-run")).toHaveCount(8);
    const first = page.locator(ROWS).nth(0);
    let far = page.locator(ROWS).nth(879);
    // A run itself always has a box; the browser skips the lines inside it.
    const isDrawn = (line: Locator) =>
      line.evaluate((el) => el.checkVisibility({ contentVisibilityAuto: true }));
    expect(await isDrawn(first)).toBe(true);
    expect(await isDrawn(far)).toBe(false);
    const firstLeft = await first.evaluate((el) => el.getBoundingClientRect().left);

    // The last run, drawn and then skipped, meets a narrower window.
    const pre = page.locator("#log pre");
    const last = page.locator(ROWS).nth(999);
    const { width, height } = page.viewportSize()!;
    for (const shown of [true, false]) {
      await pre.evaluate((el, end) => {
        el.scrollTop = end ? el.scrollHeight : 0;
      }, shown);
      await expect.poll(() => isDrawn(last)).toBe(shown);
    }
    await resized(page, 560, height);
    await rendered(page);
    await pre.evaluate((el) => {
      el.scrollTop = el.scrollHeight;
    });
    await rendered(page);
    const below = await last.evaluate(
      (line) =>
        line.getBoundingClientRect().bottom -
        line.closest("pre")!.getBoundingClientRect().bottom,
    );
    expect(below).toBeLessThanOrEqual(1);
    await resized(page, width, height);
    await pre.evaluate((el) => {
      el.scrollTop = 0;
    });

    for (const [line, words] of [
      [840, "Where does this start?"],
      [880, "Why does it repeat?"],
    ] as const) {
      await selectWords(page, `${ROWS} >> nth=${line - 1}`);
      await submitDraftComment(page, words, `the comment on line ${line}`);
      await page.keyboard.press("Escape");
    }
    expectNear(
      await far.evaluate((el) => el.getBoundingClientRect().left),
      firstLeft,
      0.5,
    );

    // The open card keeps its passage's run drawn; a returning reader, whose new tab
    // opens at the top of the listing, finds it skipped.
    const returning = await openPage(await browser.newPage(), served.url);
    far = returning.locator(ROWS).nth(879);
    expect(await isDrawn(far)).toBe(false);
    await expect(await commentNote(returning, "#log pre")).toHaveText("2 comments");
    // Each travel jumps: a glide across the runs drew each one it passed, for seconds.
    // The second leaves while the first still holds the run drawn, as a held `t` does:
    // the frames that would release it are held.
    await returning.locator("#log pre").evaluate((el) => {
      (window as DocsWindow).steps = 0;
      el.addEventListener("scroll", () => {
        (window as DocsWindow).steps! += 1;
      });
    });
    await heldFrames(returning, async () => {
      await returning.keyboard.press("t");
      await returning.waitForFunction(() => ((window as DocsWindow).steps ?? 0) > 0);
      await returning.keyboard.press("t");
    });
    await expect(returning.locator(".lf-page-thread")).toBeFocused();
    await scrollSettled(returning, "#log pre");
    expect(await returning.evaluate(() => (window as DocsWindow).steps)).toBe(2);
    const landed = await far.evaluate((line) => {
      const box = line.closest("pre")!.getBoundingClientRect();
      const at = line.getBoundingClientRect();
      const hit = document.elementFromPoint(at.left + 30, at.top + 8);
      return {
        shown: at.top >= box.top && at.bottom <= box.bottom,
        hit:
          hit &&
          [
            ...line.closest("code")!.querySelectorAll(".lf-text-document-run > *"),
          ].indexOf(hit.closest(".lf-text-document-run > *")!) + 1,
        top: at.top - box.top,
      };
    });
    expect(landed).toEqual({ shown: true, hit: 880, top: landed.top });
  },
);

test("a comment on a closed tab's document never reads as earlier data", async ({
  page,
  serve,
}) => {
  const served = await closedDocuments(serve, 3);
  const revision = await served.setData(
    "text-2",
    "line 6 of document 2\nline 7 of document 2\n",
  );
  const comment = served.appendEvent({
    kind: "comment",
    author: "user",
    revision: 1,
    text: "Is line 7 right?",
    anchor: {
      element: "doc-2",
      datum: "document",
      identity: "document",
      source: "text-2",
      source_revision: revision,
      quote: "line 7 of document 2",
    },
  });
  await holdDraws(page);
  await page.addInitScript(() => {
    (window as DocsWindow).earlier = false;
    new MutationObserver(() => {
      for (const status of document.querySelectorAll(".lf-anchor-status"))
        if (status.textContent.includes("Earlier data"))
          (window as DocsWindow).earlier = true;
    }).observe(document, { childList: true, subtree: true, characterData: true });
  });
  await openHeld(page, served.url);

  await expectCommentNotes(page, "#doc-2", 1);
  const quote = (await openPanelThread(page, comment.id)).locator(".lf-thread-quote");
  await expect(quote).toBeVisible();
  await expect(page.locator("#doc-2 [data-lf-source]")).toHaveCount(0);
  await expect(quote).not.toContainText("Earlier data");

  for (let draws = 0; draws < 2; draws += 1) await drawNext(page);
  await expect(page.locator("#doc-2 figure")).toHaveAttribute(
    "data-lf-source",
    "text-2",
  );
  expect(await page.evaluate(() => (window as DocsWindow).earlier)).toBe(false);
});

test("travel to a comment past a document's bound scrolls to it", async ({
  browser,
  page,
  serve,
}) => {
  const served = await serve(
    leafPage(
      "Long quote",
      '<h1>Long quote</h1><lf-text-document id="rules" label="RULES.md" ' +
        `preview="markdown"><pre>\n${LONG_RULES}\n</pre></lf-text-document>` +
        '<p id="after">After the rules.</p>',
    ),
  );
  await openPage(page, served.url);

  const words = page.locator("#rules p", { hasText: "Paragraph 38 of" });
  await words.scrollIntoViewIfNeeded();
  await selectWords(page, "#rules p:nth-of-type(38)");
  await submitDraftComment(
    page,
    "Does this one still hold?",
    "the comment on a late paragraph",
  );
  await told(page);
  const root = (await served.readEvents()).find((e) => e.kind === "comment")!;
  await page.close();

  const fresh = await openPage(await browser.newPage(), served.url);
  const doc = fresh.locator("#rules");
  const shown = doc.locator("lf-tab:not([hidden])");
  expect(await shown.evaluate((tab) => tab.scrollTop)).toBe(0);
  const joined = fresh.url().includes("?") ? "&" : "?";
  await fresh.goto(`${fresh.url()}${joined}thread=${String(root["id"])}`);
  await waitUntilReady(fresh);
  await scrollSettled(fresh);
  await scrollSettled(fresh, "#rules lf-tab:not([hidden])");
  const landedWords = doc.locator("p", { hasText: "Paragraph 38 of" });
  expect(
    await landedWords.evaluate((p) => {
      const r = p.getBoundingClientRect();
      const box = p.closest("lf-tab")!.getBoundingClientRect();
      return (
        r.top >= Math.max(0, box.top) && r.bottom <= Math.min(innerHeight, box.bottom)
      );
    }),
  ).toBe(true);
  expect(await shown.evaluate((tab) => tab.scrollTop)).toBeGreaterThan(0);
  await expect(doc.getByRole("button", { name: SHOW_ALL_RULES })).toBeVisible();
});

test("a text document rewrite changes only the rows of the lines it changes", async ({
  page,
  serve,
}) => {
  const lines = Array.from({ length: 1000 }, (_, i) => `line ${i + 1}`);
  const served = await serve(
    leafPage(
      "Rewrites",
      '<h1>Run log</h1><lf-text-document id="log" source="log-text"></lf-text-document>',
    ),
  );
  await served.setData("log-text", `${lines.join("\n")}\n`);
  await openPage(page, served.url);
  await expect(page.locator("#log .lf-text-document-run")).toHaveCount(8);
  await watchRows(page);

  const edited = [...lines];
  edited[500] = "line 501, edited";
  // At the head of the third run, which the browser skips.
  const added = [...edited.slice(0, 256), "added line", ...edited.slice(256)];
  const removed = [...added.slice(0, 300), ...added.slice(301)];
  const grown = [
    ...removed.slice(0, 600),
    ...Array.from({ length: 100 }, (_, at) => `grown ${at}`),
    ...removed.slice(600),
  ];
  for (const [text, changes] of [
    [edited, { edited: ["line 501, edited\n"], added: 0, removed: 0, runs: 0 }],
    [added, { edited: [], added: 1, removed: 0, runs: 1 }],
    [removed, { edited: [], added: 0, removed: 1, runs: 1 }],
    [grown, { edited: [], added: 100, removed: 0, runs: 1 }],
  ] as const) {
    await rewriteLog(served, page, text);
    expect(await readRowChanges(page)).toEqual(changes);
  }

  // A run filled to twice its rows splits, and the text stays whole.
  const runsBefore = await page.locator("#log .lf-text-document-run").count();
  const split = [
    ...grown.slice(0, 600),
    ...Array.from({ length: 200 }, (_, at) => `split ${at}`),
    ...grown.slice(600),
  ];
  await rewriteLog(served, page, split);
  expect(await page.locator("#log .lf-text-document-run").count()).toBeGreaterThan(
    runsBefore,
  );

  // The added line and the last lines, past every change, are numbered as their places.
  for (const line of [257, split.length]) await expectNumbered(page, line);

  // Past the walk's cap: a line added at the top and every line indented.
  await readRowChanges(page);
  const indented = ["# added", ...split.map((line) => `    ${line}`)];
  await rewriteLog(served, page, indented);
  const changed = await readRowChanges(page);
  expect([changed.added, changed.removed], JSON.stringify(changed)).toEqual([1, 0]);

  // Past the cap again with every line in its place, so each run keeps its first
  // line and first row: the rows still count their places.
  await rewriteLog(
    served,
    page,
    indented.map((line) => `  ${line}`),
  );
  await expectNumbered(page, 1001);
});

test("a split run colours from its own grammar state", async ({
  browser,
  page,
  serve,
}) => {
  const lines = Array.from({ length: 600 }, (_, at) => `value_${at} = ${at}`);
  const served = await serve(
    leafPage(
      "Split colour",
      '<lf-text-document id="log" source="log-text" class="language-python"></lf-text-document>',
    ),
  );
  await served.setData("log-text", `${lines.join("\n")}\n`);
  await openPage(page, served.url);

  // 122 lines in the second run, which grows to 250 rows, with a string over lines
  // 250 to 260.
  const block = Array.from({ length: 122 }, (_, i) => {
    const at = 140 + i;
    if (at === 250) return 'doc = """opening';
    if (at === 260) return 'closing"""';
    if (at > 250 && at < 260) return `inside the string ${at}`;
    return `item_${at} = ${at}`;
  });
  const grown = [...lines.slice(0, 140), ...block, ...lines.slice(140)];
  await rewriteLog(served, page, grown);
  await showRow(page, 259);
  await expect
    .poll(async () => (await readRowColours(page))[8]!.length)
    .toBeGreaterThan(0);

  // Ten lines added below the split point: the run splits at line 256, and the new
  // text's first change, at line 328, falls in its second part.
  const split = [
    ...grown.slice(0, 328),
    ...Array.from({ length: 10 }, (_, at) => `added_${at} = ${at}`),
    ...grown.slice(328),
  ];
  await rewriteLog(served, page, split);

  const fresh = await openPage(await browser.newPage(), served.url);
  await showRow(fresh, 259);
  // Row 258 is a string's once its run is coloured from the state it starts in.
  await expect
    .poll(async () =>
      (await readRowColours(fresh))[8]!.some(([name]) => name.includes("string")),
    )
    .toBe(true);
  const expected = await readRowColours(fresh);
  await expect
    .poll(async () =>
      (await readRowColours(page))[8]!.some(([name]) => name.includes("string")),
    )
    .toBe(true);
  expect(await readRowColours(page)).toEqual(expected);
});
