/** Diffs (`lf-diff`): comments, filtering, refreshes that preserve reader inspection,
 *  file rows and paths, pinned headers, hunk and file walks, print wrapping, gutter
 *  columns, syntax highlighting deferral, author notes, and live text comparison. */
import fs from "node:fs";
import path from "node:path";
import { devices, type Locator, type Page } from "playwright/test";
import type { Anchor } from "../../../../browser/types/domain.js";
import type * as Anchors from "../../../in_page/anchors.ts";
import type * as DiffHolds from "../../../in_page/diff_holds.ts";
import type * as Landing from "../../../in_page/landing.ts";
import type * as WalkWords from "../../../in_page/walk_words.ts";
import type * as WidgetTrips from "../../../in_page/widget_trips.ts";
import {
  appendAgentReply,
  appendComment,
  openPanelThread,
  selectionField,
  textField,
  threadRow,
  writeField,
} from "../../harness/actions.ts";
import { expect, test } from "../../harness/fixtures.ts";
import { inPage } from "../../harness/in-page.ts";
import { readMark } from "../../harness/rings.ts";
import {
  execLeaf,
  leafPage,
  patchManifest,
  runLeaf,
  type ServedPage,
  type ServeFixture,
} from "../../harness/serve.ts";
import { HANDOVER_DEADLINE_MS } from "../../harness/session.ts";
import {
  expectNear,
  expectPanelSays,
  holdMatching,
  holdRoutes,
  oneFrame,
  openPage,
  pressVisible,
  PREVIEW,
  refuse,
  rendered,
  resized,
  rootOverflow,
  scrollSettled,
  select,
  sending,
  tabOnto,
  told,
  waitForRevision,
  waitUntilReady,
  wordPoint,
} from "../../harness/waits.ts";
import {
  confirmingResizeNotices,
  consumeBrowserErrors,
  ignoringResizeNotices,
} from "../../harness/watches.ts";
import { pageWidgets, widgetFixture } from "../../harness/widget-fixture.ts";
import { readSyntaxHighlights } from "../anchors/helpers.ts";
import { lineKey, panelSays } from "../drafts/helpers.ts";
import { displayed } from "./helpers.ts";

test.use({ watchShifts: false });

const anchorsInPage = inPage<typeof Anchors>("tests/in_page/anchors.js");
const diffHolds = inPage<typeof DiffHolds>("tests/in_page/diff_holds.js");
const landingInPage = inPage<typeof Landing>("tests/in_page/landing.js");
const walkWords = inPage<typeof WalkWords>("tests/in_page/walk_words.js");
const widgetTrips = inPage<typeof WidgetTrips>("tests/in_page/widget_trips.js");

type DiffWindow = Window & {
  lfFrames?: string[];
  retainedDiffHead?: Element;
  lfKept?: boolean;
  lfOutlet?: Element;
};

const focusDiff = (locator: Locator) =>
  locator.evaluate((node: HTMLElement) => {
    node.tabIndex = -1;
    node.focus();
  });

const serveCommentedLongDiff = (serve: ServeFixture, tail = "") =>
  serve(leafPage("Seated", `<h1>Seated</h1>${longDiff("patch")}${tail}`), {
    events: [
      {
        kind: "comment",
        author: "user",
        revision: 1,
        text: "Why this value?",
        anchor: {
          element: "patch",
          item: lineKey(LONG_DIFF_PATH, "new", "    let value_1 = 1;"),
        },
      },
    ],
  });

const setPatch = async (
  served: ServedPage,
  source: string,
  patch: string,
  env: NodeJS.ProcessEnv,
  asManifest = true,
) => served.setData(source, asManifest ? await patchManifest(patch, env) : patch);

async function openUnupgraded(page: Page, url: string): Promise<Page> {
  await confirmingResizeNotices(page, async () => {
    await page.goto(url, {
      waitUntil: "domcontentloaded",
      timeout: HANDOVER_DEADLINE_MS,
    });
    await page.waitForFunction(
      () => document.querySelector(".lf-floating-panel") !== null,
      undefined,
      { timeout: HANDOVER_DEADLINE_MS },
    );
    await oneFrame(page);
  });
  return page;
}

const waitDiffsRendered = (page: Page, count = 1) =>
  page.waitForFunction(
    (n: number) => document.querySelectorAll("lf-diff[data-lf-rendered]").length >= n,
    count,
  );

const LONG_DIFF_PATH = "src/deeply/nested/module/file.rs";
const LONG_DIFF_PATCH =
  `diff --git a/${LONG_DIFF_PATH} b/${LONG_DIFF_PATH}\n` +
  `--- a/${LONG_DIFF_PATH}\n+++ b/${LONG_DIFF_PATH}\n@@ -1 +1,81 @@\n fn main() {\n` +
  Array.from({ length: 80 }, (_, i) => `+    let value_${i} = ${i};\n`).join("");

const longDiff = (id: string) =>
  `<lf-diff id="${id}"><pre>${LONG_DIFF_PATCH}</pre></lf-diff>`;

const patchFile = (filePath: string, start: number, lines: readonly string[]) =>
  `diff --git a/${filePath} b/${filePath}\n--- a/${filePath}\n+++ b/${filePath}\n` +
  `@@ -${start},1 +${start},${lines.length + 1} @@\n context\n` +
  lines.map((line) => `+${line}\n`).join("");

const singleLineFiles = (...names: readonly string[]) =>
  names
    .map(
      (n) =>
        `diff --git a/${n} b/${n}\n--- a/${n}\n+++ b/${n}\n@@ -1 +1 @@\n-old\n+new\n`,
    )
    .join("");

const LONG_SENTENCE =
  "The comparison base is the merge-base with the default branch, or with its " +
  "upstream when the branch was pushed from a fork, so a review reads the same " +
  "way whichever remote it came from and nothing here depends on the checkout.";

const multiHunk = (start: number, was: string, now: string) =>
  `@@ -${start},5 +${start},5 @@\n def line_${start}():\n-    return ${was}\n+    return ${now}\n` +
  "     # first tail\n     # second tail\n     # third tail\n";

const MULTI_HUNK_PATCH =
  "diff --git a/app/handlers.py b/app/handlers.py\n--- a/app/handlers.py\n+++ b/app/handlers.py\n" +
  multiHunk(1, '"old first"', '"new first"') +
  multiHunk(40, '"old second"', '"new second"') +
  multiHunk(80, '"old third"', `"${LONG_SENTENCE}"`) +
  "diff --git a/app/routes.py b/app/routes.py\n--- a/app/routes.py\n+++ b/app/routes.py\n" +
  multiHunk(200, '"old route"', '"new route"');

const fillerParagraphs = (name: string, count: number) =>
  Array.from(
    { length: count },
    (_, n) =>
      `<p id='${name}-${n}'>The handler change, described at length, paragraph ${n}.</p>`,
  ).join("");

const LONG_LINE_DIFF_PAGE = leafPage(
  "patch",
  `<h1 id='t'>Review</h1>${fillerParagraphs("lead", 30)}` +
    '<lf-diff id="patch" source="review-patch"></lf-diff>' +
    fillerParagraphs("tail", 30),
);

const PANE_DIFF_PAGE = leafPage(
  "pane patch",
  "<header><h1 id='t'>Review</h1></header>" +
    '<lf-pane id="patch-pane" label="Patch"><header><h2>Patch</h2></header>' +
    '<lf-diff id="patch" source="review-patch"></lf-diff></lf-pane>',
  { layout: "workspace" },
);

const MANIFEST_DIFF_PAGE = leafPage(
  "manifest",
  "<h1 id='t'>Review</h1><lf-diff id='patch' source='review-patch' collapsed></lf-diff>",
);

const FIRST_PAINT_PAGE = leafPage(
  "Diff first paint",
  "<h1>Diffs</h1>" +
    `<lf-diff id="code"><pre>${patchFile("src/app.py", 1200, ["x = 1", "y = 2"])}${patchFile("src/util.py", 1, ["z = 3"])}</pre></lf-diff>` +
    `<lf-diff id="single"><pre>${patchFile("src/only.py", 1, ["w = 0"])}</pre>` +
    `<lf-diff-note file="src/only.py" side="new" at="2">${"This authored explanation wraps within the reader. ".repeat(4)}</lf-diff-note></lf-diff>` +
    `<lf-diff id="prose" overflow="wrap"><pre>${patchFile("docs/guide.md", 1, [
      "A paragraph kept on one source line, long enough to wrap at every width the page is read at, with words of several lengths to break at.",
      "Spaces    run    between    these    words    before    the    line    ".repeat(
        3,
      ),
      `https://example.com/${"a".repeat(160)}`,
      ...Array.from({ length: 120 }, (_, i) => "a".repeat(30 + i)),
    ])}${patchFile("notes.txt", 1, ["Plain text wraps too, ".repeat(8)])}</pre></lf-diff>` +
    `<lf-diff id="folded" collapsed><pre>${patchFile("src/app.py", 1, ["x = 1"])}${patchFile("src/util.py", 1, ["z = 3"])}</pre></lf-diff>` +
    `<lf-diff id="file-view" view="file" collapsed><pre>${patchFile("docs/first.md", 1, ["The first file remains readable. ".repeat(12)])}` +
    "diff --git a/later.txt b/later.txt\nold mode 100644\nnew mode 100755\n</pre></lf-diff>" +
    `<lf-diff id="relative-font" overflow="wrap" style="--lf-code-size:1em"><pre>${patchFile("docs/font.md", 1, ["A wrapped row uses its inherited code font. ".repeat(12)])}</pre></lf-diff>` +
    "<p id='after'>After the diffs.</p>",
);

// The rules an author writes for their own disclosures and code.
const OWN_CODE_RULES =
  "<style>details { margin: 40px 0; padding: 12px; border: 3px solid }" +
  " pre { margin: 20px 0; padding: 16px; background: #112; color: #eee }" +
  " code { padding: 2px 5px; background: #ddd; font-size: 9px }</style>";
const notedDiffPage = (rules = "", beside = "") =>
  leafPage(
    "noted",
    `${rules}<h1>Review</h1><details id="mine"><summary>More</summary></details>` +
      `<lf-diff id="patch" collapsed><pre>${patchFile("src/app.py", 1, ["x = 1", "y = 2"])}${patchFile("src/util.py", 1, ["z = 3"])}</pre>` +
      '<lf-diff-note file="src/app.py" side="new" at="2">One.</lf-diff-note>' +
      `<lf-diff-note file="src/app.py" side="new" at="3">Two.</lf-diff-note></lf-diff>${beside}`,
  );

const LONG_ADDED_FILE =
  "diff --git a/long.py b/long.py\nnew file mode 100644\n--- /dev/null\n+++ b/long.py\n@@ -0,0 +1,300 @@\n" +
  Array.from({ length: 300 }, (_, i) => `+value_${i + 1} = ${i + 1}\n`).join("");

const HYDRATED_BEFORE = Array.from(
  { length: 30 },
  (_, n) => `value_${n} = ${n}\n`,
).join("");
const HYDRATED_PATCH =
  "diff --git a/app.py b/app.py\n--- a/app.py\n+++ b/app.py\n@@ -18,7 +18,7 @@\n" +
  " value_17 = 17\n value_18 = 18\n value_19 = 19\n-value_20 = 20\n+value_20 = 21\n" +
  " value_21 = 21\n value_22 = 22\n value_23 = 23\n";

async function boundDiff(page: Page, serve: ServeFixture, patch = MULTI_HUNK_PATCH) {
  const served = await serve(LONG_LINE_DIFF_PAGE);
  await served.setData("review-patch", patch);
  await openPage(page, served.url);
  await waitDiffsRendered(page);
  return served;
}

const readPinnedInBox = (page: Page, id: string) =>
  page.evaluate(async (boxId: string) => {
    const box = document.getElementById(boxId)!;
    box.scrollTop = 400;
    await new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)));
    const headTop = box
      .querySelector("lf-diff .lf-diff-file > details > summary")!
      .getBoundingClientRect().top;
    const edge = box.getBoundingClientRect().top + box.clientTop;
    return {
      scrolled: box.scrollTop,
      gap: headTop - (edge + Number.parseFloat(getComputedStyle(box).paddingTop)),
      scrollportGap: headTop - edge,
    };
  }, id);

async function diffLanding(page: Page) {
  const bandTop = (await landingInPage.call("band", page)).top;
  return page.evaluate((top: number) => {
    const diff = document.querySelector("lf-diff")!;
    const active = document.activeElement as HTMLElement | null;
    const at = active && diff.contains(active) && active !== diff ? active : null;
    const head =
      (at?.closest("details") ?? diff.querySelector("details"))?.querySelector(
        "summary",
      ) ?? null;
    return {
      stop: at?.localName ?? null,
      line: at?.dataset["line"] ?? null,
      path: head?.querySelector(".lf-diff-path")?.textContent ?? null,
      top: at ? Math.round(at.getBoundingClientRect().top) : null,
      headTop: head ? Math.round(head.getBoundingClientRect().top) : null,
      headBottom: head ? Math.round(head.getBoundingClientRect().bottom) : null,
      bandTop: Math.round(top),
    };
  }, bandTop);
}

const readDiffClipping = (page: Page) =>
  page.evaluate(() => {
    const rows: Array<{ row: Element; over: number }> = [];
    for (const code of document.querySelectorAll("lf-diff code[data-code]")) {
      const range = document.createRange();
      for (const row of code.querySelectorAll(".lf-diff-line > [data-line]")) {
        const s = getComputedStyle(row);
        const padLeft = Number.parseFloat(s.paddingLeft);
        const left = row.getBoundingClientRect().left + padLeft;
        const room = code.clientWidth - padLeft - Number.parseFloat(s.paddingRight);
        let right = left;
        const walker = document.createTreeWalker(row, NodeFilter.SHOW_TEXT);
        for (let n = walker.nextNode(); n; n = walker.nextNode()) {
          for (const run of (n as Text).data.matchAll(/\S+/g)) {
            range.setStart(n, run.index);
            range.setEnd(n, run.index + run[0].length);
            for (const r of range.getClientRects()) right = Math.max(right, r.right);
          }
        }
        rows.push({ row, over: Math.round(right - left - room) });
      }
    }
    const cut = rows.filter((e) => e.over > 0);
    const widest = cut.length ? cut.reduce((a, b) => (a.over > b.over ? a : b)) : null;
    return {
      rows: rows.length,
      cut: cut.length,
      worst: rows.reduce((m, e) => Math.max(m, e.over), 0),
      widest: widest ? (widest.row.textContent ?? "").slice(0, 70) : null,
    };
  });

const readDiffRowFill = (page: Page) =>
  page.evaluate(() => {
    const out = { rows: 0, short: 0, gap: 0, narrow: 0, scrolls: 0, files: 0 };
    for (const code of document.querySelectorAll("lf-diff code[data-code]")) {
      out.files += 1;
      if (code.scrollWidth > code.clientWidth) out.scrolls += 1;
      for (const row of code.querySelectorAll(".lf-diff-line > [data-line]")) {
        const painted = row.parentElement!.getBoundingClientRect().width;
        out.rows += 1;
        const gap = Math.round(row.scrollWidth - painted);
        if (gap > 1) {
          out.short += 1;
          out.gap = Math.max(out.gap, gap);
        }
        if (code.clientWidth - painted > 1) out.narrow += 1;
      }
    }
    return out;
  });

const readDiffRowPlacement = (page: Page) =>
  page.evaluate(() => {
    const lifts = [...document.querySelectorAll("lf-diff .lf-diff-file")].map((f) => {
      const row = f.querySelector(":scope > details, :scope > .lf-diff-metadata")!;
      return Math.round(
        row.getBoundingClientRect().top - f.getBoundingClientRect().top,
      );
    });
    return { files: lifts.length, lift: Math.min(...lifts), drop: Math.max(...lifts) };
  });

const readDiffPress = (page: Page) =>
  page.evaluate(() => {
    const file = document.querySelector("lf-diff .lf-diff-file")!;
    const box = file.querySelector(".lf-diff-file-comment")!.getBoundingClientRect();
    const head = file.querySelector("summary")!.getBoundingClientRect();
    const hit = document.elementFromPoint(
      box.left + box.width / 2,
      box.top + box.height / 2,
    );
    return {
      top: Math.round(box.top),
      bottom: Math.round(box.bottom),
      headTop: Math.round(head.top),
      fileBottom: Math.round(file.getBoundingClientRect().bottom),
      hit: hit?.closest(".lf-diff-file-comment")
        ? "comment"
        : hit
          ? `${hit.localName}.${hit.className}`
          : null,
    };
  });

const twoDiffPage = (serve: ServeFixture) =>
  serve(
    LONG_LINE_DIFF_PAGE.replace(
      '<lf-diff id="patch" source="review-patch"></lf-diff>',
      '<lf-diff id="patch" source="review-patch"></lf-diff><lf-diff id="manifest-patch" source="review-manifest"></lf-diff>',
    ),
  );

test("the page's rules for its own details and code stop at those widgets draw", async ({
  page,
  serve,
}) => {
  const beside =
    '<lf-text-document id="listing" label="config.toml"><pre>a = 1\nb = 2</pre></lf-text-document>' +
    '<lf-worktree-diffs id="trees"><lf-worktree id="tree" label="Change" path="/work/leaf"' +
    ' status="changed" files="1" additions="1" deletions="1"><p>Evidence.</p></lf-worktree></lf-worktree-diffs>';
  const faces = async (rules: string) => {
    await openPage(page, (await serve(notedDiffPage(rules, beside))).url);
    await page.locator(".lf-diff-head", { hasText: "app.py" }).click();
    await expect(page.locator("lf-diff [data-line]").first()).toBeVisible();
    await expect(page.locator("#listing .lf-text-document-run")).toBeVisible();
    return page.locator("main").evaluate((main) =>
      [
        ".lf-diff-body details",
        ".lf-diff-body details > pre",
        ".lf-diff-body details > pre > code",
        "#listing .lf-text-document-listing > pre",
        "#listing .lf-text-document-listing > pre > code",
        "#tree details",
        "#tree .lf-worktree-path > code",
      ].map((drawn) => {
        const { margin, padding, border, color, backgroundColor, fontSize } =
          getComputedStyle(main.querySelector(drawn)!);
        return { drawn, margin, padding, border, color, backgroundColor, fontSize };
      }),
    );
  };
  const plain = await faces("");
  expect(await faces(OWN_CODE_RULES)).toEqual(plain);
  await expect(page.locator("#mine")).toHaveCSS("margin-top", "40px");
});

test("a printed worktree's evidence stands clear of the next worktree", async ({
  page,
  serve,
}) => {
  const tree = (n: number) =>
    `<lf-worktree id="tree-${n}" label="Tree ${n}" path="/work/${n}" status="changed" files="1" additions="1" deletions="1">` +
    `<p>${"Evidence. ".repeat(60)}</p></lf-worktree>`;
  const served = await serve(
    leafPage(
      "Trees",
      `<h1>Trees</h1><lf-worktree-diffs id="trees">${[1, 2, 3].map(tree).join("")}</lf-worktree-diffs>`,
    ),
    { packages: ["diff"] },
  );
  await openPage(page, served.url);
  await page.emulateMedia({ media: "print" });
  for (const box of ["#tree-1", "#tree-1 .lf-worktree-disclosure"])
    await expect(page.locator(box)).toHaveCSS("display", "block");
  await expect(page.locator("#tree-1 p")).toBeVisible();
});

test("a closed file says how many notes it holds", async ({ page, serve }) => {
  await openPage(page, (await serve(notedDiffPage())).url);
  const row = (name: string) => page.locator(".lf-diff-head", { hasText: name });
  await expect(row("app.py").getByText("2 notes", { exact: true })).toBeVisible();
  await expect(row("util.py").getByText(/notes?$/u)).toHaveCount(0);
});

test("a version's folds reach only the files its reader left alone", async ({
  page,
  serve,
}) => {
  const names = ["closed", "reopened", "left"];
  const patch = `<pre>${names.map((name) => patchFile(`src/${name}.py`, 1, ["x = 1"])).join("")}</pre>`;
  const diffPage = (collapsed: string) =>
    leafPage("open", `<lf-diff id="patch"${collapsed}>${patch}</lf-diff>`);
  const served = await serve(diffPage(""));
  await openPage(page, served.baseUrl);
  const files = page.locator("#patch details");
  const opens = () =>
    files.evaluateAll((all) => all.map((file) => (file as HTMLDetailsElement).open));
  const head = (name: string) => page.locator(".lf-diff-head", { hasText: name });
  await expect.poll(opens).toEqual([true, true, true]);
  await head("closed.py").click();
  await head("reopened.py").click();
  await expect.poll(opens).toEqual([false, false, true]);
  await head("reopened.py").click();
  await expect.poll(opens).toEqual([false, true, true]);

  await served.publish(2, diffPage(" collapsed"), "fold the patch");
  await waitForRevision(page, 2);
  await expect.poll(opens).toEqual([false, true, false]);
  await served.publish(3, diffPage(""), "open the patch");
  await waitForRevision(page, 3);
  await expect.poll(opens).toEqual([false, true, true]);
});

test("a rewrite reads its deletions above its additions", async ({ page, serve }) => {
  const old = [
    "def upload(client, job, payload):",
    '    response = client.post("/objects", json=payload, timeout=10)',
    "    response.raise_for_status()",
    '    return response.json()["object_id"]',
  ];
  const next = [
    '"""Upload one artifact."""',
    "",
    "import time",
    "",
    "",
    "def upload(client, job, payload, max_attempts=2):",
    '    key = f"upload:{job.tenant_id}:{job.id}"',
    "    for attempt in range(max_attempts):",
    "        try:",
    "            response = client.post(",
    '                "/objects", json=payload,',
    '                headers={"Idempotency-Key": key}, timeout=10,',
    "            )",
    "            response.raise_for_status()",
    '            return response.json()["object_id"]',
    "        except TimeoutError:",
    "            if attempt + 1 == max_attempts:",
    "                raise",
    "            time.sleep(0.5 * 2**attempt)",
  ];
  const patch =
    `diff --git a/src/uploader.py b/src/uploader.py\n--- a/src/uploader.py\n+++ b/src/uploader.py\n` +
    `@@ -1,${old.length} +1,${next.length} @@\n` +
    old.map((l) => `-${l}\n`).join("") +
    next.map((l) => `+${l}\n`).join("");
  const served = await serve(
    leafPage("Rewrite", `<lf-diff id="rewrite"><pre>${patch}</pre></lf-diff>`),
  );
  await openPage(page, served.url);
  await waitDiffsRendered(page);

  const sides = await page.evaluate(() =>
    [...document.querySelectorAll<HTMLElement>("#rewrite [data-lf-item]")]
      .map((row) => row.dataset["lfItemLabel"]!.split(" · ")[1]!)
      .filter((line) => line !== "file"),
  );
  expect(sides).toEqual([
    ...Array.from({ length: 4 }, (_, i) => `old line ${i + 1}`),
    ...Array.from({ length: 19 }, (_, i) => `new line ${i + 1}`),
  ]);
});

for (const [label, width, height, touch] of [
  ["wide", 1280, 900, false],
  ["touch", 390, 844, true],
] as const) {
  test(`an inline patch stays readable until its drawing arrives (${label})`, async ({
    browser,
    browserName,
    serve,
  }) => {
    test.skip(
      touch && browserName === "firefox",
      "Playwright's Firefox emulates no phone",
    );
    const served = await serve(FIRST_PAINT_PAGE);
    const page = await browser.newPage({
      viewport: { width, height },
      hasTouch: touch,
      isMobile: touch,
    });
    await holdRoutes(page, "**/widgets/lf-diff.js", async (held) => {
      await page.goto(served.url, { waitUntil: "commit" });
      await held;
      await displayed(page);
      await page.waitForFunction(() => document.readyState !== "loading");
      const sources = page.locator("lf-diff pre");
      await expect(sources).toHaveCount(6);
      for (let i = 0; i < 6; i += 1) {
        await expect(sources.nth(i)).toBeVisible();
        await expect(sources.nth(i)).toContainText("diff --git");
      }
      await expect(page.locator("#single lf-diff-note")).toBeVisible();
    });
    await waitUntilReady(page);
    await waitDiffsRendered(page, 6);
    await expect(page.locator("#code [data-line]").last()).toContainText("z = 3");
    await expect(page.locator("#single lf-diff-note")).toBeVisible();
    const dockedNote = await page.locator("#single lf-diff-note").evaluate((n) => {
      const card = n.closest(".lf-code-note")!.getBoundingClientRect();
      const reader = n.closest("code")!.getBoundingClientRect();
      return {
        right: card.right,
        readerRight: reader.right,
      };
    });
    expect(dockedNote.right).toBeLessThanOrEqual(dockedNote.readerRight + 1);
    await expect(page.locator("#folded details[open]")).toHaveCount(0);
    await expect(page.locator("#file-view [data-line]").last()).toContainText(
      "The first file remains readable.",
    );
    await expect(page.locator("#file-view .lf-diff-fold:visible")).toHaveCount(1);
    await expect(page.locator("#relative-font [data-line]").last()).toContainText(
      "A wrapped row uses its inherited code font.",
    );

    const sizes = await page.evaluate(() => {
      const size = (el: Element) => getComputedStyle(el).fontSize;
      const code = (id: string) =>
        document.getElementById(id)!.querySelector("code[data-code]")!;
      return {
        text: size(document.getElementById("relative-font")!.parentElement!),
        relative: size(code("relative-font")),
        theme: size(code("code")),
      };
    });
    expect(sizes.relative).toBe(sizes.text);
    expect(sizes.relative).not.toBe(sizes.theme);

    const fileView = page.locator("#file-view details.lf-diff-fold").first();
    await expect(fileView).toHaveAttribute("open", "");
    await fileView.locator(":scope > summary").click();
    await rendered(page);
    await expect(fileView).not.toHaveAttribute("open", "");
  });
}

test("diff scrolls long lines unless told to wrap, and marks and colors them", async ({
  page,
  serve,
}) => {
  const words = "A changed line should stay within the reader's width. ".repeat(20);
  const line = `    ${words}and "ends" here`;
  const patch = `diff --git a/src/app.py b/src/app.py\n--- a/src/app.py\n+++ b/src/app.py\n@@ -1 +1 @@\n-    ${words}or "ends" here\n+${line}\n`;
  const served = await serve(
    leafPage(
      "Diff wrapping",
      `<lf-diff id="code"><pre>${patch}</pre></lf-diff><lf-diff id="wrap" overflow="wrap"><pre>${patch}</pre></lf-diff>`,
    ),
  );
  await openPage(page, served.url);
  await resized(page, 800, 900);
  await waitDiffsRendered(page, 2);

  expect(
    await page.evaluate(() =>
      [...document.querySelectorAll("lf-diff")].map(
        (d) =>
          d.querySelector('[data-line][data-line-type="change-addition"]')!.textContent,
      ),
    ),
  ).toEqual([line, line]);
  await expect(page.locator("#code [data-diff-span]")).toHaveText(["or", "and"]);
  await expect
    .poll(async () =>
      (await readSyntaxHighlights(page.locator("#code")))
        .map(({ text }) => text)
        .filter((text) => text.includes("ends")),
    )
    .toHaveLength(2);

  const readScrollModes = () =>
    page.evaluate(() =>
      Object.fromEntries(
        [...document.querySelectorAll("lf-diff")].map((d) => {
          const code = d.querySelector("code[data-code]")!;
          return [
            d.id,
            {
              scrolls: code.scrollWidth > code.clientWidth + 1,
              room: Math.round(
                code.getBoundingClientRect().bottom -
                  code.querySelector(".lf-diff-rows")!.getBoundingClientRect().bottom,
              ),
            },
          ];
        }),
      ),
    );
  const initial = await readScrollModes();
  expect([initial["code"]!.scrolls, initial["wrap"]!.scrolls]).toEqual([true, false]);
  expect(initial["code"]!.room).toBeGreaterThanOrEqual(8);
  expect(initial["wrap"]!.room).toBe(0);

  const readHangingRows = (locator: Locator) =>
    locator.evaluate((el) => {
      const range = document.createRange();
      range.selectNodeContents(el);
      const starts = new Map<number, number>();
      for (const r of range.getClientRects()) {
        if (!r.width || !r.height) continue;
        const top = Math.round(r.top);
        starts.set(top, Math.min(starts.get(top) ?? Infinity, r.left));
      }
      const glyph = document.createRange();
      const text = document.createTreeWalker(el, NodeFilter.SHOW_TEXT).nextNode()!;
      glyph.setStart(text, 0);
      glyph.setEnd(text, 1);
      const ch = glyph.getBoundingClientRect().width;
      const lefts = [...starts].sort(([a], [b]) => a - b).map(([, left]) => left);
      return lefts.map((left) => Math.round((left - lefts[0]!) / ch));
    });

  const rows = await readHangingRows(
    page.locator('#wrap [data-line][data-line-type="change-addition"]'),
  );
  expect(rows[0]).toBe(0);
  expect(rows.length).toBeGreaterThan(1);
  expect(new Set(rows.slice(1))).toEqual(new Set([6]));

  for (const [medium, diffId] of [
    ["screen", "wrap"],
    ["print", "code"],
    ["print", "wrap"],
  ] as const) {
    await page.emulateMedia({ media: medium });
    if (medium === "print" && diffId === "code") {
      const printRows = await readHangingRows(
        page.locator('#code [data-line][data-line-type="change-addition"]'),
      );
      expect(printRows[0]).toBe(0);
      expect(printRows.length).toBeGreaterThan(1);
      expect(new Set(printRows.slice(1))).toEqual(new Set([6]));
    }
    const alignment = await page
      .locator(`#${diffId} .lf-diff-line-comment`)
      .evaluateAll((buttons) =>
        buttons.map((button) => {
          const source = button.nextElementSibling!;
          const range = document.createRange();
          const ink = [...button.children]
            .filter((cell) => cell.textContent)
            .map(
              (cell) => (range.selectNodeContents(cell), range.getBoundingClientRect()),
            );
          range.selectNodeContents(source);
          const textRect = range.getBoundingClientRect();
          const row = button.parentElement!.getBoundingClientRect();
          return {
            top: Math.abs(Math.min(...ink.map((b) => b.top)) - textRect.top),
            gap:
              row.left +
              Number.parseFloat(getComputedStyle(source, "::before").left) -
              Math.max(...ink.map((b) => b.right)),
            hit: button.getBoundingClientRect().height,
            height: row.height,
          };
        }),
      );
    expect(Math.max(...alignment.map((r) => r.height))).toBeGreaterThan(38);
    expect(alignment.every((r) => r.top < 1 && r.gap >= 2 && r.hit === r.height)).toBe(
      true,
    );
  }

  await page.emulateMedia({ media: "screen" });
  await page
    .locator("lf-diff#code [data-lf-item-label='src/app.py · new line 1']")
    .hover();
  await page.locator("lf-diff#code .lf-diff-line-comment").last().click();
  await expect(page.locator(".lf-anchored-comment-box-draft")).toBeVisible();

  const opener = page.locator("lf-diff#code .lf-diff-line-comment").first();
  const wideGutter = (await opener.boundingBox())!.width;
  expect(
    await opener.evaluate((el) => getComputedStyle(el, "::before").content),
  ).not.toBe("none");

  await resized(page, 390, 844);
  const narrow = await readScrollModes();
  expect([narrow["code"]!.scrolls, narrow["wrap"]!.scrolls]).toEqual([true, false]);
  expect((await opener.boundingBox())!.width).toBeLessThan(wideGutter);
  expect(await opener.evaluate((el) => getComputedStyle(el, "::before").content)).toBe(
    "none",
  );

  await page.emulateMedia({ media: "print" });
  expect(
    await page
      .locator("lf-diff#code code[data-code]")
      .evaluate((el) => el.scrollWidth <= el.clientWidth + 1),
  ).toBe(true);
});

test("any box that scrolls starts the sticky header slot again", async ({
  page,
  serve,
}) => {
  const served = await serve(
    leafPage(
      "Scrolling boxes",
      `<h1>Scrolling boxes</h1><div id="box" class="lf-scroll">${longDiff("in-box")}</div>` +
        `<div id="inline" data-scrollable="start" style="max-height: 320px; overflow: auto">${longDiff("in-inline")}</div>` +
        `<div id="hidden" class="lf-scroll" style="max-height: 320px; overflow: hidden">${longDiff("in-hidden")}</div>` +
        `<div id="panel" class="tall"><p>Panel.</p></div>${"<p>Filler.</p>".repeat(60)}`,
      {
        head:
          "<style>:root:root { --lf-safe-top: 40px; } html { overflow-y: scroll; } " +
          "#box, .tall { max-height: 320px; overflow: auto; } #panel { position: sticky; top: var(--lf-top); }</style>",
      },
    ),
  );
  await openPage(page, served.url);
  await resized(page, 1600, 1000);
  await waitDiffsRendered(page, 3);

  const box = await readPinnedInBox(page, "box");
  const inline = await readPinnedInBox(page, "inline");
  const hidden = await readPinnedInBox(page, "hidden");
  expect([box.scrolled, inline.scrolled, hidden.scrolled]).toEqual([400, 400, 400]);
  expectNear(box.gap, 0, 1.5);
  expectNear(hidden.gap, 0, 1.5);
  expectNear(inline.scrollportGap, 0, 1.5);
  expect(
    await page.evaluate(() => ({
      panel: getComputedStyle(document.querySelector("#panel")!).top,
      root: getComputedStyle(document.documentElement).getPropertyValue("--lf-top"),
    })),
  ).toEqual({ panel: "40px", root: "40px" });
});

test("a pinned file name stands under a page box stuck at the same edge", async ({
  page,
  serve,
}) => {
  const served = await serve(
    leafPage(
      "Control over a diff",
      '<h1>Control over a diff</h1><button id="control" type="button" onclick="this.dataset.pressed = \'yes\'">Control</button>' +
        longDiff("patch") +
        "<p>Filler.</p>".repeat(40),
      {
        head: "<style>#control { position: sticky; top: var(--lf-top); z-index: 1; display: block; margin-inline-start: auto; }</style>",
      },
    ),
  );
  await openPage(page, served.url);
  await page.waitForFunction(() =>
    Boolean(document.querySelector("#patch .lf-diff-line")),
  );
  await page.evaluate(() =>
    scrollBy({
      behavior: "instant",
      top: document.querySelector("#patch")!.getBoundingClientRect().top + 400,
    }),
  );

  const box = (await page.locator("#control").boundingBox())!;
  const head = await page.evaluate(
    () =>
      document
        .querySelector("#patch .lf-diff-file > details > summary")!
        .getBoundingClientRect().top,
  );
  expect(Math.abs(head - box.y)).toBeLessThan(box.height);
  await page.mouse.click(box.x + box.width / 2, box.y + box.height / 2);
  expect(await page.locator("#control").getAttribute("data-pressed")).toBe("yes");
  expect(
    await page.evaluate(
      () =>
        document.querySelector<HTMLDetailsElement>("#patch .lf-diff-file > details")!
          .open,
    ),
  ).toBe(true);
});

test("a diff pins to its page tab panel or past an option card", async ({
  page,
  serve,
}) => {
  const served = await serve(
    leafPage(
      "Panel and option",
      `<lf-tabs id="tabs" flow="page"><lf-tab id="tab" label="Diff">${longDiff("in-tab")}</lf-tab></lf-tabs>` +
        '<lf-group id="ask" label="Which?"><h2 id="ask-h">Which?</h2><lf-options id="opts">' +
        `<lf-option id="opt-a" label="A"><strong>A</strong> ${longDiff("in-option")}</lf-option>` +
        `<lf-option id="opt-b" label="B"><strong>B</strong></lf-option></lf-options></lf-group>${"<p>Filler.</p>".repeat(60)}`,
      { head: "<style>#tab { max-height: 320px; overflow: auto; }</style>" },
    ),
  );
  await openPage(page, served.url);
  await resized(page, 1280, 900);
  await expect(page.locator("lf-tabs")).toHaveCSS("border-left-width", "0px");
  await waitDiffsRendered(page, 2);

  const tab = await readPinnedInBox(page, "tab");
  const option = await page.evaluate(async () => {
    const diff = document.getElementById("in-option")!;
    diff
      .querySelectorAll("[data-line]")[40]!
      .scrollIntoView({ block: "start", behavior: "instant" });
    await new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)));
    return {
      option: diff
        .querySelector(".lf-diff-file > details > summary")!
        .getBoundingClientRect().top,
      top: Number.parseFloat(
        getComputedStyle(document.documentElement).getPropertyValue("--lf-top"),
      ),
    };
  });
  expect(tab.scrolled).toBe(400);
  expectNear(tab.scrollportGap, 0, 1.5);
  expectNear(option.option, option.top, 1);
});

test("a file's comment opens inline where the file ends below the window", async ({
  page,
  serve,
}) => {
  const patch =
    "diff --git a/app.py b/app.py\n--- /dev/null\n+++ b/app.py\n@@ -0,0 +1,80 @@\n" +
    Array.from({ length: 80 }, (_, n) => `+line ${n}\n`).join("");
  const served = await serve(
    leafPage(
      "Long file",
      `<h1>Review</h1><lf-diff id="patch"><pre>${patch}</pre></lf-diff>`,
    ),
  );
  await openPage(page, served.url);
  await resized(page, 1200, 700);
  await page.locator("lf-diff .lf-diff-file-comment").click();
  const box = page.locator(
    'lf-diff .lf-anchored-comment-box[data-lf-presentation="inline"] .lf-anchored-comment-box-draft',
  );
  await expect(box).toHaveCount(1);
  await expect(box.locator("leaf-text")).toBeFocused();
  await expect(box.locator("leaf-text")).toBeInViewport();
});

test("a diff gutter numbers each file in its own column", async ({ page, serve }) => {
  const addedBody = Array.from(
    { length: 12 },
    (_, i) => `+x_${i + 1} = ${i + 1}\n`,
  ).join("");
  const deletedBody = Array.from(
    { length: 12 },
    (_, i) => `-old_${i + 1} = ${i + 1}\n`,
  ).join("");
  const patch =
    "diff --git a/notes.txt b/notes.txt\n--- a/notes.txt\n+++ b/notes.txt\n" +
    "@@ -1,4 +1,6 @@\n line 1\n line 2\n+added a\n+added b\n line 3\n line 4\n" +
    "@@ -13,5 +15,5 @@ line 12\n line 13\n line 14\n-line 15\n+line 15 changed\n line 16\n line 17\n" +
    `diff --git a/added.py b/added.py\nnew file mode 100644\n--- /dev/null\n+++ b/added.py\n@@ -0,0 +1,12 @@\n${addedBody}` +
    `diff --git a/deleted.py b/deleted.py\ndeleted file mode 100644\n--- a/deleted.py\n+++ /dev/null\n@@ -1,12 +0,0 @@\n${deletedBody}`;
  const served = await serve(
    leafPage(
      "Gutter",
      `<h1>Gutter</h1><lf-diff id="patch"><pre>${patch}</pre>` +
        '<lf-diff-note id="added-note" file="added.py" side="new" at="1">Explains the added line.</lf-diff-note></lf-diff>' +
        '<lf-diff id="hydrated" source="hydrated-manifest"></lf-diff>' +
        '<lf-diff id="cmp" before="cmp-before" after="cmp-after"></lf-diff>',
    ),
  );
  await served.setData("hydrated-manifest", {
    files: [
      {
        path: "insert.py",
        patch:
          "diff --git a/insert.py b/insert.py\n--- a/insert.py\n+++ b/insert.py\n@@ -2,0 +3,2 @@\n+ins_1 = 1\n+ins_2 = 2\n",
        before: "l1\nl2\nl3\nl4\nl5\n",
      },
    ],
  });
  await served.setData("cmp-before", "");
  await served.setData("cmp-after", "a\nb\n");
  await openPage(page, served.url);
  await waitDiffsRendered(page, 3);

  const reading = await page.evaluate(() => {
    const inspect = (sel: string) => {
      const file = document.querySelector(sel)!;
      const rows = file.querySelector(".lf-diff-rows")!;
      const buttons = [...file.querySelectorAll(".lf-diff-line-comment")];
      const range = document.createRange();
      const addBtn =
        buttons.find(
          (b) =>
            (b.nextElementSibling as HTMLElement | null)?.dataset["lineType"] ===
            "change-addition",
        ) ?? buttons[0]!;
      const addRow = addBtn.parentElement!.getBoundingClientRect();
      const addSource = addBtn.nextElementSibling!;
      const inkRight = Math.max(
        ...[...addBtn.children]
          .filter((c) => c.textContent)
          .map(
            (c) => (range.selectNodeContents(c), range.getBoundingClientRect().right),
          ),
      );
      const glyph = document
        .createTreeWalker(addSource, NodeFilter.SHOW_TEXT)
        .nextNode()!;
      range.setStart(glyph, 0);
      range.setEnd(glyph, 1);
      const glyphRect = range.getBoundingClientRect();
      const last = buttons.at(-1)!;
      const plus = getComputedStyle(last, "::before");
      range.selectNodeContents([...last.children].find((c) => c.textContent)!);
      return {
        ch: glyphRect.width,
        glyphLeft: glyphRect.left,
        cells: buttons.map((b) => [...b.children].map((c) => c.textContent ?? "")),
        edges: buttons.map((b) =>
          [...b.children].map((c) => c.getBoundingClientRect().right),
        ),
        gutterWidth: buttons[0]!.getBoundingClientRect().width,
        codeAt: Number.parseFloat(
          getComputedStyle(rows).getPropertyValue("--lf-diff-code-at"),
        ),
        signGap:
          addRow.left +
          Number.parseFloat(getComputedStyle(addSource, "::before").left) -
          inkRight,
        rowLeft: addRow.left,
        plusGap:
          range.getBoundingClientRect().left -
          (last.getBoundingClientRect().left +
            Number.parseFloat(plus.left) +
            Number.parseFloat(plus.width)),
      };
    };
    return {
      notes: inspect('#patch .lf-diff-file[data-lf-path="notes.txt"]'),
      added: inspect('#patch .lf-diff-file[data-lf-path="added.py"]'),
      deleted: inspect('#patch .lf-diff-file[data-lf-path="deleted.py"]'),
      hydrated: inspect("#hydrated .lf-diff-file"),
      noteCardLeft: (() => {
        const card = document.querySelector("#added-note")!.closest(".lf-code-note")!;
        return (
          card.getBoundingClientRect().left -
          card.parentElement!.getBoundingClientRect().left +
          Number.parseFloat(getComputedStyle(card, "::before").left)
        );
      })(),
    };
  });

  const { notes, added, deleted } = reading;
  expect(notes.cells.map((pair) => pair.join(":")).join(" ")).toBe(
    "1:1 2:2 :3 :4 3:5 4:6 13:15 14:16 15: :17 16:18 17:19",
  );
  for (const edge of notes.edges) expect(edge).toEqual(notes.edges[0]);

  const expectedSingle = Array.from({ length: 12 }, (_, i) => [String(i + 1)]);
  expect(added.cells).toEqual(expectedSingle);
  expect(deleted.cells).toEqual(expectedSingle);
  for (const edge of added.edges) expectNear(edge[0]!, added.edges[0]![0]!, 0.5);

  const saved = 3 * added.ch;
  expectNear(notes.gutterWidth - added.gutterWidth, saved, 1.0);
  expectNear(notes.codeAt - added.codeAt, saved, 1.0);
  expectNear(deleted.gutterWidth, added.gutterWidth, 0.5);
  expectNear(added.signGap, notes.signGap, 0.5);
  expectNear(added.glyphLeft, added.rowLeft + added.codeAt, 0.5);
  expectNear(reading.noteCardLeft, added.codeAt, 0.5);
  expect(added.plusGap).toBeGreaterThan(2);

  expect(reading.hydrated.cells.map((pair) => pair.join(":"))).toEqual([":3", ":4"]);
  await page.locator('#hydrated [data-lf-expand="both"]').first().click();
  await expect(page.locator("#hydrated .lf-diff-line-comment")).toHaveCount(4);
  const hydratedAfter = await page.evaluate(() => {
    const btn = document.querySelector("#hydrated .lf-diff-line-comment")!;
    return { width: btn.getBoundingClientRect().width, cols: btn.children.length };
  });
  expect(hydratedAfter.cols).toBe(2);
  expectNear(hydratedAfter.width, reading.hydrated.gutterWidth, 0.5);

  const cmpButtons = page.locator("#cmp .lf-diff-line-comment");
  const readCmpCells = () =>
    cmpButtons.evaluateAll((buttons) =>
      buttons.map((b) => [...b.children].map((c) => c.textContent ?? "").join(":")),
    );
  expect(await readCmpCells()).toEqual(["1", "2"]);
  await served.setData("cmp-before", "zero\n");
  await told(page);
  await rendered(page);
  await expect(cmpButtons).toHaveCount(3);
  expect(await readCmpCells()).toEqual(["1:", ":1", ":2"]);
  await served.setData("cmp-before", "");
  await told(page);
  await rendered(page);
  await expect(cmpButtons).toHaveCount(2);
  expect(await readCmpCells()).toEqual(["1", "2"]);
});

test("hidden lines open above a patch whose other hunks were left out", async ({
  page,
  serve,
}) => {
  const served = await serve(LONG_LINE_DIFF_PAGE);
  // The hunks left out added a line above the first shown and took one after it, so
  // the two sides count a different number of lines hidden above it.
  const line = (n: number) => `value_${n} = ${n}`;
  const hunk = (at: number, from: number) =>
    `@@ -${at},3 +${from},3 @@\n ${line(at)}\n-${line(at + 1)}\n+changed_${at}\n ${line(at + 2)}\n`;
  await served.setData("review-patch", {
    files: [
      {
        path: "app.py",
        before: Array.from({ length: 60 }, (_, n) => `${line(n + 1)}\n`).join(""),
        patch: `diff --git a/app.py b/app.py\n--- a/app.py\n+++ b/app.py\n${hunk(10, 11)}${hunk(40, 40)}`,
      },
    ],
  });
  await openPage(page, served.url);
  await waitDiffsRendered(page);
  await page.locator('[data-lf-diff-gap="before:10"] [data-lf-expand="both"]').click();
  await expect(page.locator("lf-diff [data-line]", { hasText: line(5) })).toBeVisible();
});

test("inline diff lines and files can start comments", async ({ page, serve }) => {
  const served = await serve(
    leafPage(
      "Inline review",
      `<h1>Review</h1><lf-diff id="patch"><pre>${singleLineFiles("app.py")}</pre></lf-diff>`,
    ),
  );
  await openPage(page, served.url);

  const file = page
    .locator("lf-diff .lf-diff-file")
    .filter({ has: page.locator('[data-lf-item=\'["app.py","file"]\']') });
  const line = page.locator("lf-diff [data-lf-item-label='app.py · new line 1']");
  await expect(file.locator(".lf-diff-file-comment")).toHaveCount(1);
  await expect(line).toHaveCount(1);
  await expect(page.locator("lf-diff .lf-diff-line-comment")).toHaveCount(2);

  await file.locator(".lf-diff-file-comment").click();
  await expect(page.locator(".lf-anchored-comment-box-draft")).toBeVisible();
  await writeField(
    page.locator(".lf-anchored-comment-box-draft leaf-text"),
    "File note",
  );
  await sending(page, "inline file comment", () =>
    page.keyboard.press("ControlOrMeta+Enter"),
  );

  await line.hover();
  const press = page.locator("lf-diff .lf-diff-line-comment").last();
  await press.click();
  await expect(page.locator(".lf-anchored-comment-box-draft")).toBeVisible();
  await expect(line).toHaveAttribute("data-lf-mark", /\bpending\b/);

  const band = (await readMark(line))!;
  expect(band).not.toBeNull();
  expect([1, 1.5]).toContain(band.width);
  expect(band.brackets).toBe(true);
  expect(band.offset + band.width).toBeLessThanOrEqual(0);
  const plus = await press.evaluate((el) => {
    const s = getComputedStyle(el, "::before");
    return [s.left, s.top, s.bottom].map(Number.parseFloat);
  });
  expect(Math.min(...plus)).toBeGreaterThanOrEqual(-band.offset);

  await writeField(
    page.locator(".lf-anchored-comment-box-draft leaf-text"),
    "Line note",
  );
  await sending(page, "inline line comment", () =>
    page.keyboard.press("ControlOrMeta+Enter"),
  );

  const comments = (await served.readEvents()).filter((e) => e.kind === "comment");
  expect(comments.map((e) => e["anchor"])).toMatchObject([
    { element: "patch", item: '["app.py","file"]' },
    { element: "patch", item: lineKey("app.py", "new", "new") },
  ]);
});

test("filtering a diff keeps its field and toolbar controls fixed", async ({
  isolatedSession,
  page,
  serve,
}) => {
  const served = await serve(MANIFEST_DIFF_PAGE);
  const patchOf = (count: number) =>
    singleLineFiles(...Array.from({ length: count }, (_, i) => `src/file-${i}.py`));
  await setPatch(served, "review-patch", patchOf(12), isolatedSession.env);
  await openPage(page, served.url);

  const diff = page.locator("#patch");
  const search = diff.locator(".lf-diff-search input");
  const progress = diff.locator(".lf-diff-progress");
  const rows = diff.locator(".lf-diff-file:not([hidden])");
  const foot = () => diff.evaluate((host) => host.getBoundingClientRect().bottom);
  const readGeometry = () =>
    diff.evaluate((host) =>
      Object.fromEntries(
        [".lf-diff-search", ".lf-diff-progress"].map((sel) => {
          const node = host.querySelector(sel);
          if (!node) return [sel, null];
          const { x, y, width, height } = node.getBoundingClientRect();
          return [sel, { x, y, width, height }];
        }),
      ),
    );

  for (const width of [390, 1280] as const) {
    await resized(page, width, 844);
    for (const total of [12, 2] as const) {
      await setPatch(served, "review-patch", patchOf(total), isolatedSession.env);
      await told(page);
      await expect(rows).toHaveCount(total);
      const baseLabel = `${total} files`;
      await expect(progress).toHaveText(baseLabel);
      await search.scrollIntoViewIfNeeded();
      await rendered(page);
      const before = await readGeometry();
      const footBefore = await foot();
      for (const [query, matches] of [
        ["file-0.py", 1],
        ["no-such-file", 0],
        ["", total],
      ] as const) {
        await search.fill(query);
        await expect(rows).toHaveCount(matches);
        await expect(progress).toHaveText(
          matches === total ? baseLabel : `${matches} of ${total}`,
        );
        await rendered(page);
        expect(await readGeometry()).toEqual(before);
        await expect(search).toBeFocused();
        // What follows the diff isn't pulled up into the window as rows go.
        expect(await foot()).toBeGreaterThanOrEqual(Math.min(footBefore, 844));
      }
      await search.fill("file-0.py");
      await diff.getByRole("button", { name: /^Clear/ }).click();
      await expect(search).toHaveValue("");
      await expect(search).toBeFocused();
      await expect(rows).toHaveCount(total);
      expect(await readGeometry()).toEqual(before);
      expect(await foot()).toBe(footBefore);
    }
  }

  await setPatch(served, "review-patch", patchOf(1), isolatedSession.env);
  await told(page);
  await expect(rows).toHaveCount(1);
  await expect(diff.locator(".lf-diff-search")).toHaveCount(0);
});

test("clearing a filter that hid a step's file says no place again", async ({
  isolatedSession,
  page,
  serve,
}) => {
  const served = await serve(MANIFEST_DIFF_PAGE);
  const patch = singleLineFiles(
    ...Array.from({ length: 30 }, (_, i) => `src/file-${i}.py`),
  );
  await served.setData("review-patch", await patchManifest(patch, isolatedSession.env));
  await openPage(page, served.url);

  const diff = page.locator("#patch");
  const shown = diff.locator(".lf-diff-file:not([hidden])");
  await expect(shown).toHaveCount(30);
  await focusDiff(diff);
  await page.keyboard.press("}");
  await page.keyboard.press("}");
  await expectPanelSays(page, "File 2 of 30");

  await diff.locator(".lf-diff-search input").focus();
  await page.keyboard.type("file-2.py");
  await expect(shown).toHaveCount(1);
  await expectPanelSays(page, "File 2 of 30", false);

  await page.keyboard.press("Escape");
  await expect(shown).toHaveCount(30);
  await rendered(page);
  expect(await panelSays(page)).not.toContain("File 2 of 30");
});

test("a diff refresh keeps the reader's inspection", async ({
  isolatedSession,
  page,
  serve,
}) => {
  const served = await serve(LONG_LINE_DIFF_PAGE);
  await setPatch(served, "review-patch", MULTI_HUNK_PATCH, isolatedSession.env);
  await openPage(page, served.url);

  await page.locator("lf-diff summary").last().click();
  const search = page.locator("lf-diff .lf-diff-search input");
  await search.fill("handlers");
  await page
    .locator("lf-diff [data-lf-item-label='app/handlers.py · new line 81']")
    .scrollIntoViewIfNeeded();
  await scrollSettled(page);

  const read = () =>
    page.evaluate(() => {
      const diff = document.querySelector("lf-diff")!;
      return {
        scroll: scrollY,
        files: [
          ...diff.querySelectorAll<HTMLElement>(".lf-diff-file:not([hidden])"),
        ].map((f) => f.dataset["lfPath"]),
        open: [
          ...diff.querySelectorAll<HTMLDetailsElement>("details.lf-diff-fold"),
        ].map((d) => d.open),
        focus: document.activeElement?.className,
        top: diff
          .querySelector("[data-lf-item-label='app/handlers.py · new line 81']")!
          .getBoundingClientRect().top,
      };
    });
  const before = await read();
  await setPatch(
    served,
    "review-patch",
    MULTI_HUNK_PATCH.replace("new route", "new routing"),
    isolatedSession.env,
  );
  await told(page);
  await rendered(page);
  await expect(search).toHaveValue("handlers");
  expect(await read()).toEqual(before);
});

test("a changed diff file keeps its sideways reader", async ({ page, serve }) => {
  const served = await boundDiff(page, serve);
  await page.locator("lf-diff summary").first().focus();
  for (const line of [1, 40, 80] as const) {
    await page.keyboard.press("]");
    await expect(
      page.locator(
        `lf-diff [data-lf-item-label='app/handlers.py · old line ${line} · new line ${line}']`,
      ),
    ).toBeFocused();
  }

  const read = () =>
    page.evaluate(() => ({
      scroll: scrollY,
      sideways: document
        .querySelector("lf-diff [data-lf-item-label='app/handlers.py · new line 81']")!
        .closest("code")!.scrollLeft,
      focus: (document.activeElement as HTMLElement | null)?.dataset["lfItem"] ?? null,
    }));
  await page
    .locator("lf-diff [data-lf-item-label='app/handlers.py · new line 81']")
    .evaluate((row) => (row.closest("code")!.scrollLeft = 200));
  await scrollSettled(page);
  const before = await read();
  expect(before.sideways).toBe(200);
  expect(before.focus).not.toBeNull();

  await served.setData(
    "review-patch",
    MULTI_HUNK_PATCH.replace("new first", "new beginning"),
  );
  await told(page);
  await rendered(page);
  expect(await read()).toEqual(before);
});

test("a diff refresh keeps a selection in unchanged lines", async ({
  isolatedSession,
  page,
  serve,
}) => {
  const served = await twoDiffPage(serve);
  await served.setData("review-patch", MULTI_HUNK_PATCH);
  await setPatch(served, "review-manifest", MULTI_HUNK_PATCH, isolatedSession.env);
  await openPage(page, served.url);

  for (const [diff, source, asManifest, edit] of [
    ["#patch", "review-patch", false, "inserted-line"],
    ["#manifest-patch", "review-manifest", true, "in-place"],
    ["#patch", "review-patch", false, "earlier-hunk"],
    ["#manifest-patch", "review-manifest", true, "earlier-hunk"],
  ] as const) {
    await test.step(`${diff} ${edit}`, async () => {
      const row = page.locator(
        `${diff} [data-lf-item-label='app/handlers.py · new line 41']`,
      );
      await row.scrollIntoViewIfNeeded();
      await rendered(page);
      const [start, end] = await row.evaluate(
        (el): readonly [readonly [number, number], readonly [number, number]] => {
          const walker = document.createTreeWalker(el, NodeFilter.SHOW_TEXT);
          for (let n = walker.nextNode(); n; n = walker.nextNode()) {
            const text = n as Text;
            const at = text.data.indexOf("second");
            if (at < 0) continue;
            const range = document.createRange();
            range.setStart(text, at);
            range.setEnd(text, at + 6);
            const b = range.getBoundingClientRect();
            return [
              [b.left, b.top + b.height / 2],
              [b.right, b.top + b.height / 2],
            ];
          }
          throw new Error("missing 'second'");
        },
      );
      await select(page, start, end);
      expect(await page.evaluate(() => getSelection()!.toString())).toBe("second");

      let patch = MULTI_HUNK_PATCH.replace("new first", "new beginning");
      if (edit === "earlier-hunk") {
        patch = patch.replace(
          "@@ -40,5",
          '@@ -20,2 +20,2 @@\n def line_20():\n-    return "old"\n+    return "new"\n@@ -40,5',
        );
      } else if (edit === "inserted-line") {
        patch = patch
          .replace("@@ -1,5 +1,5 @@", "@@ -1,5 +1,6 @@")
          .replace(
            '+    return "new beginning"\n',
            '+    return "new beginning"\n+    inserted = True\n',
          );
      }
      await setPatch(served, source, patch, isolatedSession.env, asManifest);
      await told(page);
      await rendered(page);
      expect(await page.evaluate(() => getSelection()!.toString())).toBe("second");

      const gutters = await page.locator(`${diff} .lf-diff-line`).evaluateAll((rows) =>
        rows.map((r) => {
          const comments = r.querySelectorAll(".lf-diff-line-comment");
          const line = comments[0]?.nextElementSibling as HTMLElement | null;
          const said = line?.dataset["lfItemLabel"] ?? "";
          const [oldNum, nowNum] = [...(comments[0]?.children ?? [])].map(
            (c) => c.textContent ?? "",
          );
          return (
            comments.length === 1 &&
            Boolean(line?.dataset["lfItem"]) &&
            (said.includes("new line") ? nowNum : oldNum) === said.split(" ").at(-1) &&
            (r as HTMLElement).dataset["lineType"] === line?.dataset["lineType"]
          );
        }),
      );
      expect(gutters.length).toBeGreaterThan(0);
      expect(gutters.every(Boolean)).toBe(true);
    });
  }
});

test("a diff of a file and its committed text follows the typing", async ({
  isolatedSession,
  page,
  serve,
}) => {
  const text = Array.from({ length: 12 }, (_, i) => `Line ${i + 1}\n`).join("");
  const filePath = path.join(isolatedSession.dir, "notes.md");
  fs.writeFileSync(filePath, text, "utf8");
  const served = await serve(
    leafPage(
      "Changes",
      '<h1>Changes</h1><lf-file-editor id="notes-file" source="notes"></lf-file-editor>' +
        '<lf-diff id="changes" before="committed" for="notes-file"></lf-diff>' +
        '<lf-diff id="plain" before="plain-before" after="plain-after"></lf-diff>' +
        '<lf-diff id="written" before="plain-before" after="plain-after"><pre>unread</pre></lf-diff>',
    ),
  );
  await runLeaf(
    ["file", "bind", served.pageDir, "notes", filePath],
    isolatedSession.env,
  );
  await served.setData("committed", { name: "notes.md", text });
  await served.setData("plain-before", "one\n");
  await served.setData("plain-after", "one\n");

  await openPage(page, served.baseUrl);
  const [diff, plain] = [page.locator("#changes"), page.locator("#plain")];
  await expect(diff.locator(".lf-rows-empty")).toHaveText("No changes.");
  await expect(plain.locator(".lf-rows-empty")).toHaveText("No changes.");

  await served.setData("plain-after", "two\n");
  await expect(plain.locator(".lf-diff-head")).toContainText("(unnamed file)");
  await expect(plain.locator(".lf-diff-line")).toHaveCount(2);
  await consumeBrowserErrors(page, "a diff comparing two texts holds no patch <pre>");

  await page.locator("lf-file-editor .cm-line", { hasText: "Line 6" }).click();
  await page.keyboard.press("End");
  const edited = text.replace("Line 6", "Line 6 edited");
  const saved = page.waitForResponse(
    (r) =>
      r.request().method() === "POST" &&
      r.url().endsWith("/api/files/notes") &&
      (r.request().postDataJSON() as { text?: string })?.text === edited,
  );
  await page.keyboard.type(" edited");
  await saved;

  await expect(diff.locator(".lf-diff-head")).toContainText("notes.md");
  await expect(diff.locator(".lf-diff-line")).toHaveCount(8);
  expect(
    await diff.evaluate((d) =>
      [...d.querySelectorAll<HTMLElement>("[data-lf-item]")]
        .map((r) => r.dataset["lfItemLabel"]!.replace("notes.md · ", ""))
        .filter((l) => l !== "file"),
    ),
  ).toEqual([
    ...[3, 4, 5].map((n) => `old line ${n} · new line ${n}`),
    "old line 6",
    "new line 6",
    ...[7, 8, 9].map((n) => `old line ${n} · new line ${n}`),
  ]);
  await expect(diff.locator(".lf-diff-separator-count")).toHaveText([
    "2 more lines",
    "3 more lines",
  ]);
  await diff.locator(".lf-diff-expand").first().click();
  await expect(diff.locator(".lf-diff-line")).toHaveCount(10);
  await expect(
    diff.locator("[data-lf-item-label='notes.md · old line 1 · new line 1']"),
  ).toContainText("Line 1");
  expect(fs.readFileSync(filePath, "utf8")).toBe(edited);
});

test("a diff whose text cannot be read shows no rows as current and draws as itself once it returns", async ({
  page,
  serve,
}) => {
  const served = await serve(
    leafPage(
      "Changes",
      '<h1>Changes</h1><lf-note-source id="notes"></lf-note-source>' +
        '<lf-diff id="changes" before="committed" for="notes"></lf-diff>',
    ),
    {
      files: pageWidgets(
        {
          "lf-note-source": {
            description: "A text the test can make unreadable and mend.",
            attributes: { properties: {}, required: ["id"] },
            content: "empty",
            outputs: { text: { contract: "text-document" } },
          },
        },
        { "lf-note-source.js": widgetFixture("breakable-note") },
      ),
    },
  );
  await served.setData("committed", { name: "notes.md", text: "one\n" });
  await openPage(page, served.baseUrl);

  const diff = page.locator("#changes");
  await expect(diff).toHaveAttribute("data-lf-rendered", "");
  await expect(diff.locator(".lf-diff-line", { hasText: "two" })).toBeVisible();
  const face = await diff
    .locator(".lf-diff-head")
    .evaluate((h) => getComputedStyle(h).display);

  const said = page.locator(".lf-fp-field leaf-text[data-lf-says='error']");
  await page.locator("#notes .break").click();
  await expect(diff).toHaveAttribute("data-lf-failed", "");
  await expect(diff.locator(".lf-diff-line", { hasText: "two" })).toHaveCount(0);
  await expect(diff.locator(".lf-error")).toHaveCount(0);
  await expect(said).toContainText("cannot be copied");
  await consumeBrowserErrors(page, "cannot be copied");

  await page.locator("#notes .mend").click();
  await expect(diff).toHaveAttribute("data-lf-rendered", "");
  await expect(said).toHaveCount(0);
  await expect(diff.locator(".lf-diff-line", { hasText: "two" })).toBeVisible();
  expect(
    await diff.locator(".lf-diff-head").evaluate((h) => getComputedStyle(h).display),
  ).toBe(face);
});

test(
  "a patch shows its lines before their colors",
  { tag: "@webkit" },
  async ({ page, serve }) => {
    const patch = (value: string) =>
      "diff --git a/notes.md b/notes.md\n--- a/notes.md\n+++ b/notes.md\n@@ -1 +1 @@\n-# Old **shade**\n+# New **shade**\n" +
      `diff --git a/app.py b/app.py\n--- a/app.py\n+++ b/app.py\n@@ -1,2 +1,2 @@\n def shade():\n-    return "amber"\n+    return "${value}"\n`;
    const served = await serve(
      leafPage(
        "Colors",
        '<h1 id="t">Colors</h1><lf-diff id="patch" source="review-patch" overflow="wrap"></lf-diff>',
      ),
    );
    await served.setData("review-patch", patch("violet"));

    const held = await holdMatching(
      page,
      (req) => /\/vendor\/syntax\/(python|markdown)\.js/.test(req.url()),
      "**/vendor/syntax/*.js",
    );
    const files = page.locator("lf-diff .lf-diff-rows");
    const line = page.locator("lf-diff [data-lf-item-label='app.py · new line 2']");
    try {
      const [r1P, r2P] = [held.next(), held.next()];
      await openUnupgraded(page, served.url);
      await expect(files).toHaveCount(2);
      const [r1, r2] = await Promise.all([r1P, r2P]);
      expect(await readSyntaxHighlights(page.locator("lf-diff"))).toEqual([]);

      const word = await wordPoint(line, "violet");
      await page.mouse.dblclick(word.x, word.y);
      await expect(page.locator(".lf-anchored-comment-box")).toBeVisible();
      expect(await page.evaluate(() => getSelection()!.toString())).toBe("violet");

      await r1.continue();
      await r2.continue();
    } finally {
      await held.release();
    }

    // The colors land over the words the user has selected.
    await expect
      .poll(async () =>
        (await readSyntaxHighlights(line)).map(({ text }) => text).join(""),
      )
      .toContain("violet");
    expect(await readSyntaxHighlights(files.nth(0))).not.toEqual([]);
    expect(await page.evaluate(() => getSelection()!.toString())).toBe("violet");

    // A revision's rows never show without them.
    await page.evaluate(() => {
      const win = window as DiffWindow;
      win.lfFrames = [];
      const frame = () => {
        const rows = document.querySelectorAll("lf-diff .lf-diff-rows")[1]!;
        const colored = [...CSS.highlights].some(
          ([name, highlight]) =>
            name.startsWith("lf-syntax-") &&
            [...highlight].some(
              ({ startContainer: at }) =>
                rows.contains(at) &&
                /"(violet|green)"/.test(rows.textContent) &&
                /violet|green/.test((at as Text).data),
            ),
        );
        win.lfFrames!.push(String(colored));
        requestAnimationFrame(frame);
      };
      frame();
    });
    await served.setData("review-patch", patch("green"));
    await told(page);
    await expect(line).toContainText("green");
    await rendered(page);
    expect(
      await page.evaluate(() => [...new Set((window as DiffWindow).lfFrames)]),
    ).toEqual(["true"]);
  },
);

test("a patch's far files are colored as the reader nears them, and End reaches its foot", async ({
  page,
  serve,
}) => {
  const body = Array.from({ length: 40 }, (_, i) => `+value_${i} = ${i}\n`).join("");
  const patch = Array.from(
    { length: 12 },
    (_, i) =>
      `diff --git a/m${i}.py b/m${i}.py\nnew file mode 100644\n--- /dev/null\n+++ b/m${i}.py\n@@ -0,0 +1,40 @@\n${body}`,
  ).join("");
  const served = await serve(
    leafPage(
      "Long",
      '<lf-diff id="patch" source="review-patch"></lf-diff>' +
        '<lf-diff id="wrapped" source="review-patch" overflow="wrap"></lf-diff><p id="foot">Foot</p>',
    ),
  );
  await served.setData("review-patch", patch);
  for (const at of [3, 9, 11])
    await appendComment(
      served,
      "Why this many values, and who reads them? ".repeat(6),
      {
        anchor: { element: "patch", item: lineKey(`m${at}.py`, "new", "value_7 = 7") },
      },
    );
  await openPage(page, served.url);

  const files = page.locator("#patch .lf-diff-rows");
  await expect.poll(() => readSyntaxHighlights(files.nth(0))).not.toHaveLength(0);
  await expect(files.nth(10)).toContainText("value_39 = 39");
  expect(
    await files
      .nth(10)
      .evaluate((rows) => rows.checkVisibility({ contentVisibilityAuto: true })),
  ).toBe(false);
  expect(await readSyntaxHighlights(files.nth(10))).toEqual([]);

  const height = () => page.evaluate(() => document.documentElement.scrollHeight);
  const before = await height();
  // Firefox posts a notice as Leaf marks the scrollers in rows first drawn
  // (dom/reach.js), and delivers their sizes on the next frame.
  await ignoringResizeNotices(page, async () => {
    await page.keyboard.press("End");
    await scrollSettled(page);
    await expect(page.locator("#foot")).toBeInViewport();
    await files.nth(10).scrollIntoViewIfNeeded();
    await rendered(page);
  });
  await expect.poll(() => readSyntaxHighlights(files.nth(10))).not.toHaveLength(0);
  expect(await height()).toBe(before);
});

test(
  "the browser's find brings a far line of a diff into view",
  { tag: "@webkit" },
  async ({ page, serve }) => {
    const body = Array.from({ length: 300 }, (_, i) => `+value_${i} = ${i}\n`).join("");
    const served = await serve(
      leafPage(
        "Long",
        // The browser skips the whole diff only while it stands out of view.
        "<p>Words.</p>".repeat(60) +
          `<lf-diff id="patch"><pre>diff --git a/m.py b/m.py\nnew file mode 100644\n--- /dev/null\n+++ b/m.py\n@@ -0,0 +1,300 @@\n${body}</pre></lf-diff>`,
      ),
    );
    await openPage(page, served.url);
    const line = page.locator("#patch").getByText("value_280 = 280", { exact: true });
    await expect(line).not.toBeInViewport();
    await page.evaluate(() =>
      (window as Window & { find?: (words: string) => boolean }).find?.("value_280"),
    );
    await expect(line).toBeInViewport();
  },
);

test("the author's patch stands until its lines are drawn", async ({ page, serve }) => {
  const served = await serve(
    leafPage(
      "Patch",
      `<lf-diff id="patch"><pre>${singleLineFiles("app.py")}</pre></lf-diff>`,
    ),
  );
  const held = await holdMatching(page, () => true, "**/vendor/pierre-diffs.esm.js");
  const written = page.locator("lf-diff > pre");
  try {
    const next = held.next();
    await openUnupgraded(page, served.url);
    const route = await next;
    await expect(written).toBeVisible();
    await expect(written).toContainText("+new");
    await route.continue();
  } finally {
    await held.release();
  }
  await expect(page.locator("lf-diff .lf-diff-rows")).toContainText("new");
  await expect(written).toHaveCount(0);
});

test("hidden lines open without dropping the words selected in a plain file", async ({
  page,
  serve,
}) => {
  const served = await serve(
    leafPage("Hidden", '<lf-diff id="patch" source="review-patch"></lf-diff>'),
  );
  await served.setData("review-patch", {
    files: [{ path: "app.py", patch: HYDRATED_PATCH, before: HYDRATED_BEFORE }],
  });
  const held = await holdMatching(page, () => true, "**/vendor/syntax/python.js");
  const rows = page.locator("lf-diff .lf-diff-rows");
  try {
    const next = held.next();
    await openUnupgraded(page, served.url);
    const route = await next;
    const word = await wordPoint(
      rows.locator("[data-line]").filter({ hasText: "value_20 = 21" }),
      "value_20",
    );
    await page.mouse.dblclick(word.x, word.y);
    await route.continue();
  } finally {
    await held.release();
  }
  await waitUntilReady(page);
  await rows.getByRole("button", { name: "Show all" }).first().press("Enter");
  await expect(rows).toContainText("value_3 = 3");
  expect(await page.evaluate(() => getSelection()!.toString())).toBe("value_20");
  await expect.poll(() => readSyntaxHighlights(rows)).not.toHaveLength(0);
});

test("a file whose colors never come stays readable", async ({ page, serve }) => {
  const served = await serve(
    leafPage("Plain", '<lf-diff id="patch" source="review-patch"></lf-diff>'),
  );
  await served.setData("review-patch", {
    files: [
      { path: "LICENSE", patch: singleLineFiles("LICENSE") },
      { path: "app.py", patch: HYDRATED_PATCH, before: HYDRATED_BEFORE },
    ],
  });
  await page.route("**/vendor/syntax/python.js", refuse);
  await openPage(page, served.url);

  const files = page.locator("lf-diff .lf-diff-rows");
  await expect(files.nth(0)).toContainText("new");
  await expect(files.nth(1)).toContainText("value_20 = 21");
  await files.nth(1).getByRole("button", { name: "Show all" }).first().click();
  await expect(files.nth(1)).toContainText("value_3 = 3");
  await expect(page.locator("lf-diff .lf-error")).toHaveCount(0);
  await consumeBrowserErrors(page, "python.js");
});

test("a step into a file a revision removes ends there", async ({ page, serve }) => {
  const served = await serve(
    leafPage(
      "Steps",
      `<h1 id='t'>Steps</h1>${"<p>Before the patch.</p>".repeat(30)}` +
        '<lf-diff id="patch" source="review-patch" collapsed></lf-diff>' +
        "<p>After the patch.</p>".repeat(30),
    ),
  );
  await served.setData("review-patch", singleLineFiles("a.py", "b.py"));
  await openPage(page, served.url);

  const heads = page.locator("lf-diff summary");
  await expect(heads).toHaveCount(2);
  await diffHolds.call("holdDiffs", page);
  await heads.first().focus();
  await page.keyboard.press("]");
  await diffHolds.waitFor("holds", page, [1]);

  await served.setData("review-patch", singleLineFiles("b.py"));
  await told(page);
  await expect(heads).toHaveCount(1);
  await diffHolds.call("releaseDiffs", page);
  await rendered(page);

  await page.evaluate(() => {
    const title = document.getElementById("t")!;
    title.tabIndex = -1;
    title.focus();
    window.scrollTo(0, 0);
  });
  await scrollSettled(page);

  await served.setData("review-patch", singleLineFiles("a.py", "b.py"));
  await told(page);
  await expect(
    page.locator("lf-diff [data-lf-item-label='a.py · new line 1']"),
  ).toHaveCount(1);
  await rendered(page);
  await scrollSettled(page);
  expect(await page.evaluate(() => [scrollY, document.activeElement?.id])).toEqual([
    0,
    "t",
  ]);
});

test("a patch that drops the file a reviewer walks hands them to the next", async ({
  page,
  serve,
}) => {
  const served = await serve(
    leafPage("Walk", '<lf-diff id="patch" source="review-patch"></lf-diff>'),
  );
  await served.setData("review-patch", singleLineFiles("a.py", "b.py", "c.py"));
  await openPage(page, served.url);

  const focusedFile = () =>
    page.evaluate(
      () =>
        (document.activeElement?.closest(".lf-diff-file") as HTMLElement | null)
          ?.dataset["lfPath"] ?? null,
    );

  const heads = page.locator("lf-diff summary");
  await expect(heads).toHaveCount(3);
  await heads.first().focus();
  await page.keyboard.press("]");
  await expect(page.locator(".lf-live")).toContainText("Hunk 1 of 1: a.py");
  expect(await focusedFile()).toBe("a.py");

  await served.setData("review-patch", singleLineFiles("b.py", "c.py"));
  await told(page);
  await expect(heads).toHaveCount(2);
  await expect(heads.first()).toBeFocused();
  await page.keyboard.press("]");
  await expect(page.locator(".lf-live")).toContainText("Hunk 1 of 1: b.py");
  expect(await focusedFile()).toBe("b.py");
});

test("a diff recovers from each failure on the next good source", async ({
  isolatedSession,
  page,
  serve,
}) => {
  const served = await serve(LONG_LINE_DIFF_PAGE);
  const good = await patchManifest(MULTI_HUNK_PATCH, isolatedSession.env);
  await served.setData("review-patch", good);
  await openPage(page, served.url);

  const failedFile = structuredClone(good);
  failedFile.files[0]!["patch"] = "invalid diff";
  const repeatedPath = MULTI_HUNK_PATCH + MULTI_HUNK_PATCH;
  const error = page.locator("lf-diff .lf-error");

  for (const bad of [failedFile, repeatedPath, repeatedPath] as const) {
    await served.setData("review-patch", bad);
    await told(page);
    await rendered(page);
    await expect(error).toHaveCount(1);
    await expect(error).toBeVisible();
    await expect(error).toHaveCSS("border-top-style", "solid");
    await served.setData("review-patch", good);
    await told(page);
    await rendered(page);
    await expect(error).toHaveCount(0);
    await expect(
      page.locator("lf-diff [data-lf-item-label='app/handlers.py · new line 2']"),
    ).toContainText("new first");
  }

  const errors = await consumeBrowserErrors(
    page,
    "failed: empty diff",
    "failed: unified diff repeats file path",
  );
  const lines = errors.map((e) => String(e.values["text"] ?? "").split("\n")[0] ?? "");
  expect(lines.filter((l) => l.includes("failed: empty diff"))).toHaveLength(1);
  expect(
    lines.filter((l) => l.includes("failed: unified diff repeats file path")),
  ).toHaveLength(2);
});

test("a diff file keeps focus when its evidence changes kind", async ({
  isolatedSession,
  page,
  serve,
}) => {
  const rename =
    "diff --git a/old.py b/app/handlers.py\nsimilarity index 100%\nrename from old.py\nrename to app/handlers.py\n";
  const served = await twoDiffPage(serve);
  await served.setData("review-patch", rename);
  await setPatch(served, "review-manifest", MULTI_HUNK_PATCH, isolatedSession.env);
  await openPage(page, served.url);

  for (const [diff, source, asManifest, startsAsRename] of [
    ["#patch", "review-patch", false, true],
    ["#manifest-patch", "review-manifest", true, false],
  ] as const) {
    await test.step(diff, async () => {
      const regular = MULTI_HUNK_PATCH;
      const [initial, other] = startsAsRename ? [rename, regular] : [regular, rename];
      const owner = (await page
        .locator(`${diff} .lf-diff-file`)
        .first()
        .elementHandle())!;
      const comment = (await page
        .locator(`${diff} .lf-diff-file-comment`)
        .first()
        .elementHandle())!;
      const readOwner = () =>
        owner.evaluate((n) => {
          const top = n.getBoundingClientRect().top;
          return {
            connected: n.isConnected,
            focused: n.contains(document.activeElement),
            top,
            above: top - n.closest("lf-diff")!.getBoundingClientRect().top,
          };
        });
      const setSource = async (patch: string, manifest = asManifest) => {
        await setPatch(served, source, patch, isolatedSession.env, manifest);
        await told(page);
        await rendered(page);
      };
      try {
        if (startsAsRename) {
          await page.locator(`${diff} .lf-diff-file-comment`).first().click();
          await page.keyboard.press("Escape");
          expect((await readOwner()).focused).toBe(true);
        } else {
          await page.locator(`${diff} summary`).first().click();
          await page.keyboard.press("ArrowRight");
        }
        await scrollSettled(page);
        const start = await readOwner();
        let room = start.above;
        const line2 = page.locator(
          `${diff} [data-lf-item-label='app/handlers.py · new line 2']`,
        );
        for (const patch of [other, initial] as const) {
          await setSource(patch);
          const now = await readOwner();
          expect([
            now.connected,
            await comment.evaluate((n) => n.isConnected),
            now.focused,
          ]).toEqual([true, true, true]);
          room = Math.max(room, now.above);
          expectNear(now.top, start.top, room + 1);
          if (patch === regular) await expect(line2).toContainText("new first");
        }
        if (!startsAsRename) {
          await page.keyboard.press("]");
          await page.waitForFunction(
            (file) =>
              file.contains(document.activeElement) &&
              "line" in (document.activeElement as HTMLElement).dataset,
            owner,
          );
        } else {
          await setSource(regular);
        }
        const summary = page.locator(`${diff} summary`).first();
        // Verify closed-file refresh keeps evidence current, including across raw/manifest forms.
        const closedSteps: readonly (readonly [string, boolean])[] = startsAsRename
          ? [
              ["new beginning", true],
              ["new start", false],
            ]
          : [["new beginning", true]];
        for (const [words, manifest] of closedSteps) {
          await summary.click();
          await setSource(regular.replace("new first", words), manifest);
          await summary.click();
          await expect(line2).toContainText(words);
        }
      } finally {
        await owner.dispose();
        await comment.dispose();
      }
    });
  }
});

test("a file row a revision brings reads its cut path", async ({
  browser,
  isolatedSession,
  serve,
}) => {
  const filePath =
    "plugins/worktrunk/skills/worktrunk/reference/config/deeply/handlers.py";
  const rename = `diff --git a/old.py b/${filePath}\nsimilarity index 100%\nrename from old.py\nrename to ${filePath}\n`;
  const served = await serve(LONG_LINE_DIFF_PAGE);
  await setPatch(served, "review-patch", rename, isolatedSession.env);
  const page = await openPage(
    await browser.newPage({ viewport: { width: 390, height: 844 } }),
    served.url,
  );
  await expect(page.locator("lf-diff .lf-diff-metadata")).toHaveCount(1);

  await setPatch(
    served,
    "review-patch",
    MULTI_HUNK_PATCH.replaceAll("app/handlers.py", filePath),
    isolatedSession.env,
  );
  await told(page);
  await rendered(page);
  const head = page.locator("lf-diff .lf-diff-head").first();
  await page.mouse.move(2, 2);
  await head.hover();
  await expect(page.locator(PREVIEW)).toHaveText(filePath);

  await head.evaluate((node) => {
    (window as DiffWindow).retainedDiffHead = node;
  });
  for (const source of ["legacy/original.py", "legacy/previous.py"] as const) {
    const changed =
      `diff --git a/${source} b/${filePath}\nsimilarity index 50%\nrename from ${source}\nrename to ${filePath}\n` +
      `--- a/${source}\n+++ b/${filePath}\n@@ -1 +1 @@\n-old()\n+new()\n`;
    await setPatch(served, "review-patch", changed, isolatedSession.env);
    await told(page);
    await rendered(page);
    await page.mouse.move(2, 2);
    await head.hover();
    await expect(page.locator(PREVIEW)).toHaveText(`${source} → ${filePath}`);
    expect(
      await head.evaluate((node) => node === (window as DiffWindow).retainedDiffHead),
    ).toBe(true);
  }
});

test(
  "a diff revision leaves a line thread where it stands",
  { tag: "@webkit" },
  async ({ isolatedSession, page, serve }) => {
    const patch = (p: string, body: string) =>
      `diff --git a/${p} b/${p}\n--- a/${p}\n+++ b/${p}\n${body}`;
    const first = patch("a.py", "@@ -1,3 +1,3 @@\n one\n-old\n+new\n three\n");
    const served = await serve(LONG_LINE_DIFF_PAGE);
    const root = await appendComment(served, "Why?", {
      anchor: { element: "patch", item: lineKey("a.py", "new", "new") },
    });
    await appendAgentReply(served, root, "Here is the plan.", {
      markup:
        '<lf-sample id="plan" label="Plan"><template id="plan-page" data-sample><p>The plan</p></template></lf-sample>',
    });
    await setPatch(served, "review-patch", first, isolatedSession.env);
    await openPage(page, served.url);

    const outlet = page.locator("lf-diff .lf-diff-thread-outlet");
    await expect(outlet.locator("[data-lf-load-state=ready]")).toBeVisible();
    const sample = outlet.locator("iframe").contentFrame().locator("html");
    await sample.evaluate(() => ((window as DiffWindow).lfKept = true));
    await outlet.evaluate((node) => ((window as DiffWindow).lfOutlet = node));

    const redrawn =
      patch("0.py", "@@ -1 +1 @@\n-x\n+y\n") +
      first.replace("+1,3 @@\n one\n-old\n", "+1,4 @@\n one\n-old\n+added\n");
    await setPatch(served, "review-patch", redrawn, isolatedSession.env);
    await told(page);
    await rendered(page);
    await expect(
      page.locator("lf-diff [data-lf-item-label='a.py · new line 3']"),
    ).toHaveText("new");
    expect(await outlet.evaluate((n) => n === (window as DiffWindow).lfOutlet)).toBe(
      true,
    );
    expect(await sample.evaluate(() => (window as DiffWindow).lfKept)).toBe(true);
  },
);

test(
  "tapping line numbers and a file comment below an open box opens each target",
  { tag: "@webkit" },
  async ({ browser, serve }) => {
    const lines = (p: string) =>
      `diff --git a/${p} b/${p}\n--- a/${p}\n+++ b/${p}\n@@ -1,12 +1,12 @@\n` +
      Array.from({ length: 12 }, (_, i) => ` kept ${i + 1}\n`).join("");
    const served = await serve(
      leafPage(
        "Patch",
        `<h1>Patch</h1><lf-diff id="patch"><pre>${lines("a.py")}${lines("b.py")}</pre></lf-diff><p>After it.</p>`,
      ),
    );
    const page = await openPage(
      await browser.newPage({ viewport: { width: 390, height: 844 }, hasTouch: true }),
      served.url,
    );
    const quote = page.locator("#lf-anchored-comment-box-quote");
    const numbers = page.locator(".lf-diff-line-comment");
    for (const line of [5, 6, 5, 2, 12, 5] as const) {
      await pressVisible(page, numbers.nth(line - 1), { touch: true });
      await expect(quote).toHaveText(`§ a.py · old line ${line} · new line ${line}`);
    }
    // Tapping a file comment below the open empty box switches to that file.
    await pressVisible(page, page.locator(".lf-diff-file-comment").nth(1), {
      touch: true,
    });
    await expect(quote).toHaveText("§ b.py · file");

    // Reopening line 5 and typing a draft preserves it across switching to line 6 and back.
    await pressVisible(page, numbers.nth(4), { touch: true });
    const field = page.locator(".lf-anchored-comment-box leaf-text");
    await writeField(field, "Why keep this?");
    await pressVisible(page, numbers.nth(5), { touch: true });
    await expect(quote).toHaveText("§ a.py · old line 6 · new line 6");
    await expect(field).toHaveJSProperty("value", "");
    await pressVisible(page, numbers.nth(4), { touch: true });
    await expect(quote).toHaveText("§ a.py · old line 5 · new line 5");
    await expect(field).toHaveJSProperty("value", "Why keep this?");
  },
);

test("a diff refresh leaves an inline reply to its thread owner", async ({
  browser,
  isolatedSession,
  serve,
}) => {
  for (const [label, asManifest, changesKind] of [
    ["raw-kind-change", false, true],
    ["manifest-edit", true, false],
  ] as const) {
    await test.step(label, async () => {
      const patch = singleLineFiles("a.py");
      const nextPatch = changesKind
        ? "diff --git a/old.py b/a.py\nsimilarity index 100%\nrename from old.py\nrename to a.py\n"
        : patch.replace("+new\n", "+newer\n");
      const served = await serve(LONG_LINE_DIFF_PAGE);
      await setPatch(served, "review-patch", patch, isolatedSession.env, asManifest);
      const page = await openPage(await browser.newPage(), served.url);

      await page
        .getByRole("button", { name: "Comment on a.py · new line 1", exact: true })
        .click();
      await writeField(
        page.locator(".lf-anchored-comment-box-draft leaf-text"),
        "Please clarify this.",
      );
      await sending(page, "a line comment", () =>
        page.keyboard.press("ControlOrMeta+Enter"),
      );

      const reply = page.locator(
        "lf-diff .lf-diff-thread-outlet .lf-thread-reply leaf-text",
      );
      const draft = "An unsent reader draft";
      await writeField(reply, draft);
      await page.keyboard.press("Home");
      for (let i = 0; i < 3; i += 1) await page.keyboard.press("ArrowRight");
      for (let i = 0; i < 4; i += 1) await page.keyboard.press("Shift+ArrowRight");

      const readState = (loc: Locator) =>
        loc.evaluate((el) => {
          const input = el as HTMLInputElement;
          return {
            scroll: scrollY,
            value: input.value,
            start: input.selectionStart,
            end: input.selectionEnd,
          };
        });
      const before = await readState(reply);
      expect(before.end! - before.start!).toBe(4);

      await setPatch(
        served,
        "review-patch",
        nextPatch,
        isolatedSession.env,
        asManifest,
      );
      await told(page);
      await rendered(page);
      const current = page.locator(".lf-thread-reply leaf-text:focus");
      await expect(current).toHaveJSProperty("value", draft);
      expect(await readState(current)).toEqual(before);
    });
  }
});

test("a file opened while a newer source draws shows the newer lines", async ({
  isolatedSession,
  page,
  serve,
}) => {
  const filePatch = (p: string, word: string) =>
    `diff --git a/${p} b/${p}\n--- a/${p}\n+++ b/${p}\n@@ -1 +1 @@\n-old\n+${word}\n`;
  const manifestFor = (word: string) =>
    patchManifest(
      filePatch("a.py", word) + filePatch("b.py", word),
      isolatedSession.env,
    );

  const served = await serve(MANIFEST_DIFF_PAGE);
  await served.setData("review-patch", await manifestFor("first"));
  await openPage(page, served.url);

  const a = page.locator("lf-diff summary").nth(0);
  const b = page.locator("lf-diff summary").nth(1);
  await a.click();
  await expect(
    page.locator("lf-diff [data-lf-item-label='a.py · new line 1']"),
  ).toHaveText("first");

  await diffHolds.call("holdDiffs", page);
  await served.setData("review-patch", await manifestFor("latest"));
  await diffHolds.waitFor("holds", page, [1]);
  await b.click();
  await diffHolds.waitFor("holds", page, [2]);
  await diffHolds.call("releaseDiffs", page);

  await expect(
    page.locator("lf-diff [data-lf-item-label='b.py · new line 1']"),
  ).toHaveText("latest");
  await expect(
    page.locator("lf-diff [data-lf-item-label='a.py · new line 1']"),
  ).toHaveText("latest");
});

test("a diff row fills to the end of its line and to the end of a narrow box", async ({
  page,
  serve,
}) => {
  await boundDiff(page, serve);
  const filled = await readDiffRowFill(page);
  expect(filled.rows).toBeGreaterThan(20);
  expect(filled.scrolls).toBeGreaterThan(0);
  expect([filled.short, filled.narrow]).toEqual([0, 0]);

  await page
    .locator("lf-diff [data-lf-item-label='app/routes.py · new line 201']")
    .evaluate((row, phrase: string) => {
      const walker = document.createTreeWalker(row, NodeFilter.SHOW_TEXT);
      const nodes: Text[] = [];
      const starts: number[] = [];
      let flat = "";
      for (let n = walker.nextNode(); n; n = walker.nextNode()) {
        starts.push(flat.length);
        nodes.push(n as Text);
        flat += (n as Text).data;
      }
      const start = flat.indexOf(phrase);
      const at = (offset: number): [Text, number] => {
        const index = starts.findLastIndex((v) => v <= offset);
        return [nodes[index]!, offset - starts[index]!];
      };
      const range = document.createRange();
      range.setStart(...at(start));
      range.setEnd(...at(start + phrase.length));
      const selection = getSelection()!;
      selection.removeAllRanges();
      selection.addRange(range);
      document.dispatchEvent(new MouseEvent("mouseup", { bubbles: true }));
    }, "new route");
  await selectionField(page).click();
  await writeField(
    page.locator(".lf-anchored-comment-box-draft leaf-text"),
    "A remark of the ordinary length a reviewer writes, long enough that the line it " +
      "would make unwrapped runs well past the longest line in this file, which is the " +
      "whole of what the column is supposed to be measuring.",
  );
  await sending(page, "the comment on the short file's line", () =>
    page.keyboard.press("ControlOrMeta+Enter"),
  );
  await expect(page.locator("lf-diff .lf-diff-thread-outlet")).toBeVisible();

  const remarked = await readDiffRowFill(page);
  expect(remarked.scrolls).toBe(filled.scrolls);
  expect([remarked.short, remarked.narrow]).toEqual([0, 0]);
});

test("print wraps diff lines and keeps file headers in place", async ({
  page,
  serve,
}) => {
  await boundDiff(
    page,
    serve,
    `${MULTI_HUNK_PATCH}\ndiff --git a/old.py b/new.py\nsimilarity index 100%\nrename from old.py\nrename to new.py\n`,
  );
  await expect(page.locator("lf-diff .lf-diff-metadata")).toBeVisible();

  const cut = await readDiffClipping(page);
  expect(cut.rows).toBeGreaterThan(20);
  expect(cut.cut).toBeGreaterThan(0);
  expect(cut.worst).toBeGreaterThan(300);
  expect(cut.widest!.trim().startsWith('return "The comparison base')).toBe(true);
  expect(await readDiffRowPlacement(page)).toEqual({ files: 3, lift: 0, drop: 0 });

  await page.emulateMedia({ media: "print" });
  const printed = await readDiffClipping(page);
  const onPaper = await readDiffRowPlacement(page);
  const numbers = await page
    .locator("lf-diff .lf-diff-line-comment")
    .evaluateAll((buttons) =>
      buttons.map((b) => ({
        number: b.textContent ?? "",
        visible: b.checkVisibility(),
        plus: getComputedStyle(b, "::before").display,
      })),
    );
  expect(numbers).toHaveLength(printed.rows);
  expect(
    numbers.every((n) => {
      const parts = n.number.trim().split(/\s+/).filter(Boolean);
      return (
        n.visible &&
        parts.length > 0 &&
        parts.every((p) => /^\d+$/.test(p)) &&
        n.plus === "none"
      );
    }),
  ).toBe(true);

  await page.emulateMedia({ media: "screen" });
  expect(printed.rows).toBe(cut.rows);
  expect(printed.cut).toBe(0);
  expect(onPaper).toEqual({ files: 3, lift: 0, drop: 0 });
});

test("a diff keeps the file named while its hunks go past and lands below that name", async ({
  page,
  serve,
}) => {
  await boundDiff(page, serve);
  await page.emulateMedia({ reducedMotion: "reduce" });

  const slot = await page.evaluate(() =>
    Number.parseFloat(
      getComputedStyle(document.documentElement).getPropertyValue("--lf-top"),
    ),
  );
  expect((await diffLanding(page)).headTop!).toBeGreaterThan(slot);

  await page.evaluate(() => {
    document.querySelector("lf-diff details")!.scrollIntoView({ block: "start" });
    window.scrollBy(0, 200);
  });
  expect((await diffLanding(page)).headTop).toBe(slot);

  const press = await readDiffPress(page);
  expectNear(press.top, press.headTop + 5, 2);
  expect(press.hit).toBe("comment");

  await page.evaluate((s: number) => {
    const file = document
      .querySelector("lf-diff .lf-diff-file")!
      .getBoundingClientRect();
    window.scrollBy(0, file.bottom - s + 15);
  }, slot);
  const leaving = await readDiffPress(page);
  expect(leaving.fileBottom).toBeLessThan(slot);
  expect(leaving.bottom).toBeLessThanOrEqual(leaving.fileBottom);
  await page.evaluate(() => window.scrollTo(0, 0));

  await walkWords.call("hear", page);
  await focusDiff(page.locator("lf-diff"));
  await page.keyboard.press("]");
  expect((await diffLanding(page)).line).toBe("1");
  await expect(page.locator(".lf-live")).toContainText("Hunk 1 of 3");

  await page.keyboard.press("]");
  const landed = await diffLanding(page);
  await expect(page.locator(".lf-live")).toContainText("Hunk 2 of 3");
  expect([landed.line, landed.path, landed.headTop]).toEqual([
    "40",
    "app/handlers.py",
    slot,
  ]);
  expect(landed.top!).toBeGreaterThanOrEqual(landed.headBottom!);

  await page.keyboard.press("}");
  await expect(page.locator(".lf-live")).toContainText("File 2 of 2");
  await page.keyboard.press("{");
  await expect(page.locator(".lf-live")).toContainText("File 1 of 2");
  expect(await walkWords.call("heard", page)).toEqual([
    "Hunk 1 of 3",
    "Hunk 2 of 3",
    "File 2 of 2",
    "File 1 of 2",
  ]);
});

test("Tab onto a seat under the pinned file name brings it out", async ({
  page,
  serve,
}) => {
  const served = await serveCommentedLongDiff(serve, "<p>.</p>".repeat(40));
  await openPage(page, served.url);
  await resized(page, 1280, 720);

  const reply = page.locator(
    "lf-diff .lf-diff-thread-outlet .lf-thread-reply leaf-text",
  );
  await expect(reply).toBeVisible();
  await reply.evaluate((el: HTMLElement) => {
    scrollBy({ top: el.getBoundingClientRect().top, behavior: "instant" });
    el.focus({ preventScroll: true });
    const head = document.querySelector("#patch .lf-diff-file > details > summary")!;
    scrollBy({
      top: el.getBoundingClientRect().bottom - head.getBoundingClientRect().bottom - 6,
      behavior: "instant",
    });
  });
  await scrollSettled(page);

  expect(
    await page
      .locator("lf-diff .lf-diff-thread-outlet .lf-compose-dictate")
      .evaluate((el) => {
        const head = document.querySelector(
          "#patch .lf-diff-file > details > summary",
        )!;
        return el.getBoundingClientRect().top < head.getBoundingClientRect().bottom;
      }),
  ).toBe(true);

  await page.keyboard.press("Tab");
  await rendered(page);
  const read = await page.evaluate(() => {
    const head = document.querySelector("#patch .lf-diff-file > details > summary")!;
    const focused = document.activeElement;
    return {
      beside: Boolean(focused?.matches(".lf-diff-thread-outlet .lf-compose-dictate")),
      top: focused?.getBoundingClientRect().top ?? 0,
      head: head.getBoundingClientRect().bottom,
    };
  });
  expect(read.beside).toBe(true);
  expect(read.top).toBeGreaterThanOrEqual(read.head);
});

test("a diff conversation's reply rests as the margin card's field", async ({
  page,
  serve,
}) => {
  const served = await serveCommentedLongDiff(serve);
  await openPage(page, served.url);
  await resized(page, 1280, 720);

  const thread = page.locator("lf-diff .lf-diff-thread-outlet .lf-page-thread");
  const reply = textField(thread, { name: "Reply", exact: true });
  await expect(reply).toBeVisible();
  const resting = await reply.evaluate((field) => {
    const box = field.parentElement!;
    const style = getComputedStyle(box);
    return {
      height: box.getBoundingClientRect().height,
      line:
        Number.parseFloat(style.getPropertyValue("--lf-control-height")) +
        2 * Number.parseFloat(style.getPropertyValue("--lf-thread-pad")),
      framed: style.borderTopColor !== "rgba(0, 0, 0, 0)",
      rule: style.backgroundImage,
      mic: getComputedStyle(box.querySelector(".lf-compose-dictate")!).display,
      card: getComputedStyle(field.closest(".lf-page-thread")!).backgroundColor,
      code: getComputedStyle(field.closest("pre")!).backgroundColor,
    };
  });
  expect(resting.height).toBe(resting.line);
  expect(resting.framed).toBe(false);
  expect(resting.rule).toContain("gradient");
  expect(resting.mic).not.toBe("none");
  expect(resting.card).toBe(resting.code);

  await thread.locator(".lf-msg-body").first().click();
  await page.keyboard.press("c");
  await expect(reply).toBeFocused();
  await page.keyboard.insertText("Keep this draft open");
  await page.keyboard.press("Escape");
  await expect(reply).not.toBeFocused();
  await expect(reply).toHaveJSProperty("value", "Keep this draft open");
});

test("a file closed from its middle leaves its row where it was pressed", async ({
  browser,
  serve,
}) => {
  const names = ["long.py", "next.py", "last.py"] as const;
  const patch = names
    .map(
      (name) =>
        `diff --git a/${name} b/${name}\n--- a/${name}\n+++ b/${name}\n@@ -1,90 +1,90 @@\n` +
        Array.from({ length: 90 }, (_, i) => `-old ${i + 1}\n`).join("") +
        Array.from({ length: 90 }, (_, i) => `+new ${i + 1}\n`).join(""),
    )
    .join("");
  for (const source of ["page", "pane"] as const) {
    await test.step(source, async () => {
      const served = await serve(
        source === "page" ? LONG_LINE_DIFF_PAGE : PANE_DIFF_PAGE,
      );
      await served.setData("review-patch", patch);
      const page = await openPage(
        await browser.newPage({ viewport: { width: 1024, height: 560 } }),
        served.url,
      );
      await rendered(page);

      const rows = page.locator("lf-diff summary.lf-diff-head");
      await expect(rows).toHaveCount(names.length);
      const tops = () =>
        rows.evaluateAll((all) => all.map((r) => r.getBoundingClientRect().top));

      for (const by of ["pointer", "key", "script"] as const) {
        await page
          .locator("lf-diff [data-line]", { hasText: "new 45" })
          .first()
          .evaluate((line) => line.scrollIntoView({ block: "center" }));
        await scrollSettled(page, source === "pane" ? "lf-diff" : null);
        await rendered(page);

        const pinned = await tops();
        expect(pinned[1]! - pinned[0]!).toBeGreaterThan(1000);
        // Where the next file stands as the browser says this one closed.
        const nextAtClose = rows.evaluateAll(
          ([row, next]) =>
            new Promise<number>((resolve) =>
              row!.parentElement!.addEventListener(
                "toggle",
                () => resolve(next!.getBoundingClientRect().top),
                { once: true },
              ),
            ),
        );
        if (by === "pointer") {
          await rows.first().click({ position: { x: 60, y: 10 } });
        } else if (by === "key") {
          await rows.first().focus();
          await page.keyboard.press("Enter");
        } else {
          await rows.first().evaluate((row: HTMLElement) => row.click());
        }
        await expect(page.locator("lf-diff details").first()).not.toHaveAttribute(
          "open",
          "",
        );
        await rendered(page);
        const closed = await tops();
        expectNear(closed[0]!, pinned[0]!, 1);
        expect(closed[1]! - closed[0]!).toBeGreaterThan(0);
        expect(closed[1]! - closed[0]!).toBeLessThan(60);
        expectNear(await nextAtClose, closed[1]!, 1);
        await expect(rows.first()).toBeFocused();

        await page.keyboard.press("Enter");
        await expect(page.locator("lf-diff details").first()).toHaveAttribute(
          "open",
          "",
        );
        await rendered(page);
        expectNear((await tops())[0]!, closed[0]!, 1);
      }
    });
  }
});

test(
  "commenting from a pinned file row leaves the reader at their lines",
  { tag: "@webkit" },
  async ({ browser, serve }) => {
    for (const [label, width, height] of [
      ["desk", 1728, 999],
      ["phone", 390, 844],
    ] as const) {
      await test.step(label, async () => {
        const served = await serve(LONG_LINE_DIFF_PAGE);
        await served.setData("review-patch", LONG_ADDED_FILE);
        const page = await openPage(
          await browser.newPage({ viewport: { width, height } }),
          served.url,
        );
        await rendered(page);

        const row = page.locator("lf-diff summary.lf-diff-head");
        const line = page.locator("lf-diff [data-line]", { hasText: "value_150 " });
        await line.evaluate((el) => el.scrollIntoView({ block: "center" }));
        await scrollSettled(page);
        await rendered(page);

        const tops = async () =>
          [
            await row.evaluate((at) => at.getBoundingClientRect().top),
            await line.evaluate((at) => at.getBoundingClientRect().top),
          ] as const;
        const field = page.locator("lf-diff .lf-diff-file-thread-outlet leaf-text");
        const comment = async () => {
          const press = (await page
            .locator("lf-diff .lf-diff-file-comment")
            .boundingBox())!;
          await page.mouse.click(press.x + press.width / 2, press.y + press.height / 2);
          await expect(field).toBeFocused();
          await expect(field).toBeInViewport({ ratio: 1 });
          const [name, box] = [
            (await row.boundingBox())!,
            (await field.boundingBox())!,
          ];
          expect(box.y).toBeGreaterThanOrEqual(name.y + name.height);
          expect(box.y).toBeLessThan(name.y + name.height + 24);
        };

        const before = await tops();
        await comment();
        const atOpen = await tops();
        expectNear(atOpen[0], before[0], 1);
        expectNear(atOpen[1], before[1], 1);
        await page.keyboard.press("Escape");
        await expect(field).toHaveCount(0);
        const atClose = await tops();
        expectNear(atClose[0], before[0], 1);
        expectNear(atClose[1], before[1], 1);
        await comment();
        await page.keyboard.insertText("Why so long?");
        await sending(page, "the file comment", () =>
          page.keyboard.press("ControlOrMeta+Enter"),
        );
        await expect(
          page.locator("lf-diff .lf-diff-file-thread-outlet").getByText("Why so long?"),
        ).toBeInViewport({ ratio: 1 });
        await rendered(page);
        const afterSend = await tops();
        expectNear(afterSend[0], before[0], 1);
        expectNear(afterSend[1], before[1], 1);

        // Read past the file's end, its Comment reaches down into its conversation, which
        // stands over it there.
        await page.evaluate(() =>
          (document.activeElement as HTMLElement | null)?.blur(),
        );
        await page
          .locator("lf-diff .lf-diff-file-thread-outlet")
          .evaluate((at) => at.scrollIntoView({ block: "start" }));
        await scrollSettled(page);
        await rendered(page);
        expect(
          await page.locator("lf-diff .lf-diff-file-comment").evaluate((press) => {
            const { x, bottom, width } = press.getBoundingClientRect();
            const top = document.elementFromPoint(x + width / 2, bottom - 2);
            return top !== null && press.contains(top);
          }),
        ).toBe(false);
      });
    }
  },
);

test(
  "a finger's comment on a file opens clear of the keyboard",
  { tag: "@webkit" },
  async ({ browser, serve }) => {
    const served = await serve(LONG_LINE_DIFF_PAGE);
    await served.setData("review-patch", LONG_ADDED_FILE);
    const page = await openPage(
      await browser.newPage({
        viewport: { width: 390, height: 844 },
        hasTouch: true,
        isMobile: true,
      }),
      served.url,
    );
    await rendered(page);
    const last = page.locator("lf-diff [data-line]", { hasText: "value_300 " });
    await last.evaluate((el) => {
      el.scrollIntoView({ block: "end" });
      scrollBy(0, 200);
    });
    await scrollSettled(page);
    await rendered(page);

    await page.locator("lf-diff .lf-diff-file-comment").tap();
    const field = page.locator("lf-diff .lf-diff-file-thread-outlet leaf-text");
    await expect(field).toBeFocused();
    const name = (await page.locator("lf-diff summary.lf-diff-head").boundingBox())!;
    const box = (await field.boundingBox())!;
    expect(box.y).toBeGreaterThanOrEqual(name.y + name.height);
    expect(box.y).toBeLessThan(name.y + name.height + 24);
  },
);

test("a press in a file conversation lands where it aims", async ({ page, serve }) => {
  const item = JSON.stringify(["long.py", "file"]);
  const served = await serve(LONG_LINE_DIFF_PAGE, {
    events: Array.from({ length: 6 }, (_, n) => ({
      kind: "comment",
      author: "user" as const,
      revision: 1,
      text: `Earlier point ${n}`,
      anchor: { element: "patch", item },
    })),
  });
  await served.setData("review-patch", LONG_ADDED_FILE);
  await openPage(page, served.url);
  await page.setViewportSize({ width: 1024, height: 560 });
  await rendered(page);

  const outlet = page.locator("lf-diff .lf-diff-file-thread-outlet");
  const threads = outlet.locator(".lf-page-thread");
  const line = page.locator("lf-diff [data-line]", { hasText: "value_150 " });

  const pressResolve = async () => {
    const thread = threads.first();
    await thread.evaluate((at) => at.scrollIntoView({ block: "center" }));
    await scrollSettled(page);
    await rendered(page);
    expect(
      await outlet.evaluate((at) => at.getBoundingClientRect().bottom),
    ).toBeGreaterThan(560);
    const button = thread.getByRole("button", { name: "Resolve thread", exact: true });
    const box = (await button.boundingBox())!;
    await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
    await page.mouse.down();
    await oneFrame(page);
    const heldBox = (await button.boundingBox())!;
    for (const k of ["x", "y", "width", "height"] as const)
      expectNear(heldBox[k], box[k], 1);
    await sending(page, "the resolution", () => page.mouse.up());
  };

  await expect(threads).toHaveCount(6);
  await pressResolve();
  await line.evaluate((el) => el.scrollIntoView({ block: "center" }));
  await scrollSettled(page);
  await rendered(page);
  const press = (await page.locator("lf-diff .lf-diff-file-comment").boundingBox())!;
  await page.mouse.click(press.x + press.width / 2, press.y + press.height / 2);
  await page.keyboard.insertText("One more");
  await sending(page, "the file comment", () =>
    page.keyboard.press("ControlOrMeta+Enter"),
  );
  await expect(outlet.getByText("One more")).toBeInViewport({ ratio: 1 });
  await page.evaluate(() => (document.activeElement as HTMLElement | null)?.blur());
  await pressResolve();
});

test("a line a link named stays marked until the reader acts", async ({
  page,
  serve,
}) => {
  const served = await serve(
    LONG_LINE_DIFF_PAGE.replace(
      "<h1 id='t'>Review</h1>",
      "<h1 id='t'>Review</h1><p id='p'><a id='go' href='#patch:[\"long.py\",\"source\",\"new\",42]'>line 42</a></p>",
    ),
  );
  await served.setData("review-patch", LONG_ADDED_FILE);
  await openPage(page, served.url);

  const line = page.locator("lf-diff [data-line]", { hasText: "value_42 " });
  const readGround = (loc: Locator) =>
    loc.evaluate((el) => getComputedStyle(el).backgroundColor);
  const plain = await readGround(line);
  await page.locator("#go").click();
  await expect(line).toBeFocused();
  await expect(line).toBeInViewport({ ratio: 1 });
  const handle = (await line.elementHandle())!;
  try {
    await page.waitForFunction((el) => el.getAnimations().length === 0, handle);
  } finally {
    await handle.dispose();
  }
  expect(await readGround(line)).not.toBe(plain);

  await page.mouse.wheel(0, 60);
  await scrollSettled(page);
  expect(await readGround(line)).not.toBe(plain);

  const other = page.locator("lf-diff [data-line]", { hasText: "value_50 " });
  expect(await readGround(other)).toBe(plain);
  await other.click();
  await expect(line).toHaveCSS("background-color", plain);
});

test("a diff in a pane pins the file name at the pane top and lands below it", async ({
  page,
  serve,
}) => {
  const served = await serve(PANE_DIFF_PAGE);
  await served.setData("review-patch", MULTI_HUNK_PATCH);
  await openPage(page, served.url);
  await page.setViewportSize({ width: 1024, height: 560 });
  await waitDiffsRendered(page);
  await page.emulateMedia({ reducedMotion: "reduce" });

  const readScrollport = () =>
    page.evaluate(() => {
      const body = document.querySelector("lf-diff")!;
      return {
        top: Math.round(body.getBoundingClientRect().top),
        scrolls: body.scrollHeight > body.clientHeight,
        window: document.scrollingElement!.scrollTop,
      };
    });
  const pane = await readScrollport();
  expect(pane.scrolls).toBe(true);

  await page.evaluate(() => (document.querySelector("lf-diff")!.scrollTop = 200));
  expect((await diffLanding(page)).headTop).toBe(pane.top);
  await page.evaluate(() => (document.querySelector("lf-diff")!.scrollTop = 0));

  await focusDiff(page.locator("lf-diff"));
  await page.keyboard.press("]");
  await page.keyboard.press("]");
  await expect(page.locator(".lf-live")).toContainText("Hunk 2 of 3");
  const landed = await diffLanding(page);
  expect([landed.line, landed.headTop]).toEqual(["40", pane.top]);
  expect(landed.top!).toBeGreaterThanOrEqual(landed.headBottom!);
  expect((await readScrollport()).window).toBe(0);

  const rowRing = await page.evaluate(() => {
    const el = document.activeElement!;
    const frame = el.closest("code")!;
    const s = getComputedStyle(el);
    const out = Number.parseFloat(s.outlineOffset) + Number.parseFloat(s.outlineWidth);
    const box = el.getBoundingClientRect();
    const edge = frame.getBoundingClientRect();
    return {
      drawn: s.outlineStyle === "solid" && s.outlineWidth === "2px",
      top: Math.round(box.top - out),
      sideways: frame.scrollLeft,
      inside: {
        top: box.top - out >= edge.top,
        left: box.left - out >= edge.left,
        bottom: box.bottom + out <= edge.bottom,
      },
    };
  });
  expect(
    rowRing.drawn && rowRing.inside.top && rowRing.inside.bottom && rowRing.inside.left,
  ).toBe(true);
  expect(rowRing.sideways).toBe(0);
  expect(rowRing.top).toBeGreaterThanOrEqual(landed.headBottom!);

  const host = page.locator("lf-diff");
  await host.evaluate((node: HTMLElement) => {
    node.blur();
    node.focus();
  });
  await expect(host).toBeFocused();
  const hostRing = await page.evaluate(() => {
    const el = document.querySelector("lf-diff")!;
    const band = getComputedStyle(
      el.closest('[data-lf-reading-role="pane"]')!,
      "::after",
    );
    return {
      focus: el.matches(":focus-visible"),
      own: getComputedStyle(el).outlineStyle,
      bandStyle: band.outlineStyle,
      bandWidth: band.outlineWidth,
      bandInset:
        Number.parseFloat(band.outlineOffset) + Number.parseFloat(band.outlineWidth),
    };
  });
  expect([
    hostRing.focus,
    hostRing.own,
    hostRing.bandStyle,
    hostRing.bandWidth,
  ]).toEqual([true, "none", "solid", "2px"]);
  expect(hostRing.bandInset).toBeLessThanOrEqual(0);
});

test(
  "horizontal wheel reaches the diff reader",
  { tag: "@webkit" },
  async ({ browserName, page, serve }) => {
    const hosts =
      browserName === "webkit" ? (["narrow", "wide"] as const) : (["wide"] as const);
    const patch =
      "diff --git a/reading.py b/reading.py\n--- a/reading.py\n+++ b/reading.py\n@@ -1 +1 @@\n" +
      '-return "The previous release remains available for inspection."\n' +
      '+return "The current release remains available for inspection."\n';
    const served = await serve(
      leafPage(
        "Nested patch reader",
        "<h1>Review</h1>" +
          hosts
            .map(
              (h) =>
                `<div id="reader-${h}" class="reader"><lf-diff id="patch-${h}"><pre>${patch}</pre></lf-diff></div>`,
            )
            .join(""),
        {
          head:
            "<style>.reader { width: 500px; overflow: auto; } " +
            "#patch-wide { width: 1000px; max-inline-size: none; } #patch-narrow { width: 300px; }</style>",
        },
      ),
    );
    await openPage(page, served.url);
    await resized(page, 1000, 900);

    for (const host of hosts) {
      await test.step(host, async () => {
        const wideHost = host === "wide";
        const code = page.locator(`#patch-${host} code[data-code]`);
        const reader = wideHost ? page.locator(`#reader-${host}`) : code;
        await reader.scrollIntoViewIfNeeded();
        expect(await reader.evaluate((el) => el.scrollWidth > el.clientWidth)).toBe(
          true,
        );
        if (wideHost)
          expect(await code.evaluate((el) => el.scrollWidth === el.clientWidth)).toBe(
            true,
          );
        const box = (await code.boundingBox())!;
        await page.mouse.move(box.x + 120, box.y + 25);
        await page.mouse.wheel(200, 0);
        await page.waitForFunction((h: string) => {
          const target =
            h === "wide"
              ? document.querySelector("#reader-wide")!
              : document.querySelector(`#patch-${h} code[data-code]`)!;
          return target.scrollLeft > 0;
        }, host);
        expect(await reader.evaluate((el) => el.scrollLeft)).toBeGreaterThan(0);
      });
    }
  },
);

test("a diff hunk landing preserves sideways reading", async ({ page, serve }) => {
  const served = await serve(
    leafPage(
      "Sideways patch",
      '<h1>Review</h1><div id="sideways"><lf-diff id="patch" source="review-patch"></lf-diff></div>',
      {
        head: "<style>#sideways { width: 500px; overflow: auto; } #patch { width: 1000px; max-inline-size: none; }</style>",
      },
    ),
  );
  await served.setData("review-patch", MULTI_HUNK_PATCH);
  await openPage(page, served.url);
  await page.keyboard.press("Tab");

  const sideways = page.locator("#sideways");
  for (const left of [0, 150] as const) {
    await page.locator("#patch summary").first().focus();
    await sideways.evaluate((el, x: number) => (el.scrollLeft = x), left);
    expect(await sideways.evaluate((el) => el.scrollLeft)).toBe(left);
    await page.keyboard.press("]");
    await expect(page.locator(".lf-live")).toContainText("Hunk 1 of 3");
    await scrollSettled(page);
    expect(await sideways.evaluate((el) => el.scrollLeft)).toBe(left);
  }
});

test("a backward hunk step from the diff itself opens one file and lands in it", async ({
  isolatedSession,
  page,
  serve,
}) => {
  const served = await serve(MANIFEST_DIFF_PAGE);
  await setPatch(served, "review-patch", MULTI_HUNK_PATCH, isolatedSession.env);
  await openPage(page, served.url);
  await waitDiffsRendered(page);
  await focusDiff(page.locator("lf-diff"));
  expect(await page.evaluate(() => document.activeElement?.localName)).toBe("lf-diff");

  await page.keyboard.press("[");
  await page.waitForFunction(() => {
    const at = document.activeElement as HTMLElement | null;
    return Boolean(at && at.dataset["line"] !== undefined);
  });
  const landed = await diffLanding(page);
  expect([landed.line, landed.path]).toEqual(["200", "app/routes.py"]);
  expect(
    await page.evaluate(
      () => document.querySelectorAll("lf-diff details[open]").length,
    ),
  ).toBe(1);
});

test(
  "a phone keeps the diff file name and the sticky header height",
  { tag: "@webkit" },
  async ({ browser, browserName, serve }) => {
    test.skip(browserName === "firefox", "Playwright's Firefox emulates no phone");
    const { defaultBrowserType: _, ...iphoneOptions } = devices["iPhone 15"];
    const filePath = "plugins/worktrunk/skills/worktrunk/reference/config.md";

    for (const renamed of [false, true] as const) {
      await test.step(renamed ? "renamed" : "modified", async () => {
        const previous = renamed
          ? "legacy/worktrunk/skills/worktrunk/reference/original.md"
          : filePath;
        const renameLines = renamed
          ? `similarity index 50%\nrename from ${previous}\nrename to ${filePath}\n`
          : "";
        const patch =
          `diff --git a/${previous} b/${filePath}\n${renameLines}` +
          `--- a/${previous}\n+++ b/${filePath}\n@@ -1 +1 @@\n-old\n+new\n`;
        const served = await serve(
          leafPage(
            "Phone header",
            `<h1>Review</h1><lf-diff id="patch"><pre>${patch}</pre></lf-diff>`,
          ),
        );
        const page = await openPage(await browser.newPage(iphoneOptions), served.url);
        await waitDiffsRendered(page);

        const head = await page.evaluate(() => {
          const landingRoom = (el: Element) =>
            Number.parseFloat(getComputedStyle(el).scrollMarginTop);
          const summary = document.querySelector("lf-diff summary")!;
          const pathEl = summary.querySelector(".lf-diff-path")!;
          const arrowRect = pathEl
            .querySelector(".lf-diff-arrow")
            ?.getBoundingClientRect();
          const pathRect = pathEl.getBoundingClientRect();
          return {
            height: summary.getBoundingClientRect().height,
            // What a landing keeps above a line past what it keeps above the page's title.
            reserved:
              landingRoom(summary.parentElement!.querySelector("[data-line]")!) -
              landingRoom(document.querySelector("h1")!),
            bases: [...pathEl.querySelectorAll(".lf-diff-base")].map((base) => ({
              text: base.textContent ?? "",
              cut: base.scrollWidth > base.clientWidth,
              width: base.getBoundingClientRect().width,
            })),
            arrow: arrowRect
              ? { x: arrowRect.x, right: arrowRect.right, width: arrowRect.width }
              : null,
            path: { x: pathRect.x, right: pathRect.right },
          };
        });

        expectNear(head.height, head.reserved, 0.5);
        expect(head.bases.map((b) => b.text)).toEqual(
          renamed ? ["original.md", "config.md"] : ["config.md"],
        );
        if (renamed) {
          for (const base of head.bases) expect(base.width).toBeGreaterThan(40);
          expect(head.arrow!.width).toBeGreaterThan(0);
          expect(head.path.x).toBeLessThan(head.arrow!.x);
          expect(head.arrow!.right).toBeLessThan(head.path.right);
        } else {
          expect(head.bases[0]!.cut).toBe(false);
        }

        const headRow = page.locator("lf-diff .lf-diff-head");
        await headRow.dispatchEvent("pointerenter");
        await expect(headRow).toHaveAttribute(
          "title",
          renamed ? `${previous} → ${filePath}` : filePath,
        );
      });
    }
  },
);

test("a file row says its whole path only while it cuts it", async ({
  page,
  serve,
}) => {
  const filePath =
    "plugins/worktrunk/skills/worktrunk/reference/config/deeply/nested/file.md";
  const served = await serve(
    leafPage(
      "Cut paths",
      `<h1>Review</h1><lf-diff id="patch"><pre>${singleLineFiles(filePath, "src/next.rs")}</pre></lf-diff>`,
    ),
  );
  await openPage(page, served.url);
  await resized(page, 390, 844);

  const long = page.locator("lf-diff .lf-diff-head").nth(0);
  const short = page.locator("lf-diff .lf-diff-head").nth(1);
  await long.hover();
  await expect(page.locator(PREVIEW)).toHaveText(filePath);
  await short.hover();
  expect(await short.getAttribute("title")).toBeNull();

  await resized(page, 1400, 844);
  await page.mouse.move(2, 2);
  await long.hover();
  await expect(long).not.toHaveAttribute("title");
});

test("a table in a note keeps its words whole and a long note stays within a phone reader", async ({
  browser,
  serve,
}) => {
  const note =
    "<table><thead><tr><th>Region</th><th>Processor</th><th>Settled</th><th>Outstanding</th></tr></thead>" +
    "<tbody><tr><td>europe_west</td><td>Adyen</td><td>1,234,567.89</td><td>-98,765,432.10</td></tr></tbody></table>";
  const longProse =
    "This authored explanation is wider than a phone viewport and wraps within the reader even beside a long source line. ".repeat(
      2,
    );
  const served = await serve(
    leafPage(
      "Table in a note",
      `<lf-diff id="patch"><pre>${singleLineFiles("app.py")}</pre>` +
        `<lf-diff-note id="note" file="app.py" side="new" at="1">${note}</lf-diff-note></lf-diff>` +
        `<lf-diff id="wide-line"><pre>${patchFile("wide.py", 1, [`long_line = "${"x".repeat(120)}"`])}</pre>` +
        `<lf-diff-note id="long-note" file="wide.py" side="new" at="2">${longProse}</lf-diff-note></lf-diff>`,
    ),
  );
  const page = await openPage(
    await browser.newPage({ viewport: { width: 390, height: 844 } }),
    served.url,
  );
  await waitDiffsRendered(page, 2);
  const rows = await page.locator("#note :is(th, td)").evaluateAll((cells) =>
    cells.map((cell) => {
      const words = new Range();
      words.selectNodeContents(cell);
      return words.getClientRects().length;
    }),
  );
  expect(rows).toEqual(Array.from({ length: 8 }, () => 1));
  const longNote = await page.locator("#long-note").evaluate((el) => {
    const card = el.closest(".lf-code-note")!.getBoundingClientRect();
    const code = el.closest("code")!;
    const reader = code.getBoundingClientRect();
    return {
      scrollWidth: code.scrollWidth,
      clientWidth: code.clientWidth,
      cardRight: card.right,
      readerRight: reader.right,
    };
  });
  expect(longNote.scrollWidth).toBeGreaterThan(longNote.clientWidth);
  expect(longNote.cardRight).toBeLessThanOrEqual(longNote.readerRight + 1);
  expect(await rootOverflow(page)).toBe(0);
});

test("a printed note covers none of its file's lines", async ({ page, serve }) => {
  const served = await serve(
    leafPage(
      "A note on paper",
      `<lf-diff id="patch"><pre>${singleLineFiles("app.py")}</pre>` +
        '<lf-diff-note id="note" file="app.py" side="new" at="1">Explain it.</lf-diff-note></lf-diff>',
    ),
  );
  await openPage(page, served.url);
  await waitDiffsRendered(page, 1);
  await page.emulateMedia({ media: "print" });
  const covered = await page.locator("lf-diff [data-line]").evaluateAll(
    (lines) =>
      lines.filter((line) => {
        const { left, top, width, height } = line.getBoundingClientRect();
        const over = document.elementFromPoint(left + width / 2, top + height / 2);
        return over?.closest(".lf-code-note");
      }).length,
  );
  expect(covered).toBe(0);
});

test("author notes follow source lines and survive a source refresh", async ({
  isolatedSession,
  page,
  serve,
}) => {
  const source = leafPage(
    "Annotated patch",
    '<lf-diff id="patch" source="review-patch" collapsed>' +
      '<lf-diff-note id="old-note" file="app.py" side="old" at="2">Explain the old line.</lf-diff-note>' +
      '<lf-diff-note id="new-note" file="app.py" side="new" at="2">Explain the new line.</lf-diff-note>' +
      '<lf-diff-note id="context-note" file="app.py" side="new" at="1">Explain the context.</lf-diff-note></lf-diff>',
  );
  const patch =
    "diff --git a/app.py b/app.py\n--- a/app.py\n+++ b/app.py\n@@ -1,2 +1,2 @@\n context\n-old line\n+new line\n";
  const served = await serve(source);
  await served.setData("review-patch", await patchManifest(patch, isolatedSession.env));
  await openPage(page, served.url);

  const note = page.locator("#new-note");
  await expect(note).toBeHidden();
  await page.locator("lf-diff summary").focus();
  await page.keyboard.press("Enter");
  await expect(note).toBeVisible();
  await expect(page.locator("lf-diff [data-line]")).toHaveCount(3);

  const placement = await page.locator("lf-diff-note").evaluateAll((notes) =>
    notes.map((el) => {
      const card = el.closest(".lf-code-note")!.getBoundingClientRect();
      const reader = el.closest("code")!.getBoundingClientRect();
      return {
        id: el.id,
        item:
          el
            .closest(".lf-code-note")
            ?.previousElementSibling?.querySelector<HTMLElement>("[data-lf-item]")
            ?.dataset["lfItemLabel"] ?? null,
        width: card.width,
        right: card.right,
        readerWidth: reader.width,
        readerRight: reader.right,
      };
    }),
  );
  expect(Object.fromEntries(placement.map((r) => [r.id, r.item]))).toEqual({
    "old-note": "app.py · old line 2",
    "new-note": "app.py · new line 2",
    "context-note": "app.py · old line 1 · new line 1",
  });
  for (const row of placement) {
    expect(row.width).toBeLessThan(row.readerWidth / 2);
    expect(row.right).toBeLessThanOrEqual(row.readerRight + 1);
  }

  const captured = await anchorsInPage.call("contentsReading", note);
  expect([captured.element, captured.quote, captured.exact]).toEqual([
    "new-note",
    "Explain the new line.",
    true,
  ]);

  const created = await execLeaf(
    [
      "thread",
      "create",
      served.pageDir,
      "--title",
      "Note anchor",
      "--element",
      "new-note",
      "--quote",
      "Explain the new line.",
      "--text",
      "About the note.",
    ],
    isolatedSession.env,
  );
  expect(created.exitCode, created.stderr).toBe(0);
  expect(created.stderr.trim()).toBe("");
  const anchor = (JSON.parse(created.stdout) as { anchor: Anchor }).anchor;
  expect(anchor).toEqual({
    element: "new-note",
    quote: "Explain the new line.",
    prefix: "",
    suffix: "",
  });
  expect((await anchorsInPage.call("resolved", page, anchor))?.exact).toBe(true);

  await setPatch(
    served,
    "review-patch",
    patch.replace(
      "@@ -1,2 +1,2 @@\n context\n-old line\n+new line",
      "@@ -1 +1 @@\n-context\n+changed context",
    ),
    isolatedSession.env,
  );
  await told(page);
  await rendered(page);
  await expect(page.locator(".lf-code-note:has(> #new-note)")).toHaveAttribute(
    "data-lf-unmatched",
    "app.py · new 2 — line unavailable",
  );
  await expect(note).toBeVisible();
});

test("clicking a diff line keeps diff keys and Tab order", async ({ page, serve }) => {
  const twoFiles =
    "diff --git a/alpha.py b/alpha.py\n--- a/alpha.py\n+++ b/alpha.py\n@@ -1,2 +1,2 @@\n a = 1\n-b = 2\n+b = 3\n" +
    "diff --git a/beta.py b/beta.py\n--- a/beta.py\n+++ b/beta.py\n@@ -1,2 +1,2 @@\n x = 1\n-y = 2\n+y = 3\n";
  const served = await serve(
    leafPage(
      "Two files",
      `<h1>Two files</h1><button id="before">Before</button><lf-diff id="patch"><pre>${twoFiles}</pre></lf-diff>`,
    ),
    { packages: ["diff"] },
  );
  await openPage(page, served.url);
  await waitDiffsRendered(page);

  const alphaFile = page.locator('#patch .lf-diff-file[data-lf-path="alpha.py"]');
  const betaFile = page.locator('#patch .lf-diff-file[data-lf-path="beta.py"]');
  expect(
    await alphaFile
      .locator("code.lf-text-scroller")
      .evaluate(
        (el) => el.scrollWidth <= el.clientWidth && !el.hasAttribute("tabindex"),
      ),
  ).toBe(true);

  const line = alphaFile.locator("[data-line]").first();
  await line.click();
  await expect(line).toBeFocused();
  expect(await line.evaluate((node) => node.matches(":focus-visible"))).toBe(false);

  await page.keyboard.press("}");
  await expect(betaFile.locator("summary")).toBeFocused();
  await betaFile.locator("[data-line]").first().click();
  await page.keyboard.press("]");
  await expect(betaFile.locator("[data-lf-hunk-head]").first()).toBeFocused();
  await betaFile.locator("[data-line]").first().click();
  await page.keyboard.press("[");
  await expect(alphaFile.locator("[data-lf-hunk-head]").first()).toBeFocused();
  await betaFile.locator("[data-line]").first().click();
  await page.keyboard.press("{");
  await expect(alphaFile.locator("summary")).toBeFocused();
  await alphaFile.locator("[data-line]").first().click();
  await page.keyboard.press("/");
  await expect(page.locator("#patch .lf-search-input")).toBeFocused();

  const [start, end] = await page.evaluate(
    (): readonly [readonly [number, number], readonly [number, number]] => {
      const range = document.createRange();
      range.selectNodeContents(
        document.querySelector('#patch [data-lf-path="alpha.py"] [data-line]')!,
      );
      const box = range.getBoundingClientRect();
      return [
        [box.left, box.top + box.height / 2],
        [box.right, box.top + box.height / 2],
      ];
    },
  );
  await select(page, start, end);
  expect(await page.evaluate(() => getSelection()!.toString())).toContain("a = 1");

  await page.locator("#before").focus();
  await page.keyboard.press("Tab");
  await expect(page.locator("#patch .lf-search-input")).toBeFocused();
});

test("a comment by key goes on the diff line pressed", async ({ page, serve }) => {
  const served = await serve(FIRST_PAINT_PAGE);
  await openPage(page, served.url);
  await waitDiffsRendered(page);
  const line = page.locator("lf-diff [data-line]").nth(1);
  await line.click();
  await page.keyboard.press("c");
  const box = page.locator(".lf-response-control");
  await writeField(box, "Why this?");
  await sending(page, "the comment", () => box.press("ControlOrMeta+Enter"));
  const comment = (await served.readEvents()).find((event) => event.kind === "comment");
  expect((comment!["anchor"] as Anchor).item).toBe(
    await line.getAttribute("data-lf-item"),
  );
});

test("a diff in a thread message is not commentable and reclaims gutter width", async ({
  page,
  serve,
}) => {
  const patch =
    "diff --git a/app.py b/app.py\n--- a/app.py\n+++ b/app.py\n@@ -1 +1 @@\n-old = 1\n+new = 2\n";
  const served = await serve(
    leafPage(
      "Thread diff",
      `<h1 id="title">Thread diff</h1><lf-diff id="page-patch"><pre>\n${patch}</pre></lf-diff>`,
    ),
    { packages: ["ui", "diff"] },
  );
  const root = await appendComment(served, "Show the patch here.");
  await appendAgentReply(
    served,
    root,
    `Patch:\n\n<lf-diff id="msg-patch">\n\n<pre>\n${patch}</pre>\n\n</lf-diff>`,
  );
  await openPage(page, served.url);
  await expect(page.locator("#page-patch[data-lf-rendered]")).toHaveCount(1);

  const view = await openPanelThread(page, root);
  await expect(view.locator("#msg-patch[data-lf-rendered]")).toHaveCount(1);
  const metrics = await page.evaluate(() => {
    const read = (sel: string) => {
      const diff = document.querySelector(sel)!;
      return {
        fileComments: diff.querySelectorAll(".lf-diff-file-comment").length,
        lineComments: diff.querySelectorAll(".lf-diff-line-comment").length,
        gutterWidth: diff.querySelector(".lf-diff-line-number")!.getBoundingClientRect()
          .width,
      };
    };
    return { page: read("#page-patch"), message: read("#msg-patch") };
  });
  expect(metrics.page.fileComments).toBe(1);
  expect(metrics.page.lineComments).toBeGreaterThan(0);
  expect([metrics.message.fileComments, metrics.message.lineComments]).toEqual([0, 0]);
  expect(metrics.message.gutterWidth).toBeLessThan(metrics.page.gutterWidth - 15);
});

test("fragment link to note in unrendered diff file lands on first click", async ({
  page,
  serve,
}) => {
  const twoFiles =
    patchFile("src/alpha.py", 1, ["alpha = 1"]) +
    patchFile(
      "src/beta.py",
      1,
      Array.from({ length: 69 }, (_, i) => `beta_${i + 1} = ${i + 1}`),
    );
  const collapsedFile = patchFile(
    "src/gamma.py",
    1,
    Array.from({ length: 69 }, (_, i) => `gamma_${i + 1} = ${i + 1}`),
  );
  const served = await serve(
    leafPage(
      "Cross-file diff note links",
      '<p><a id="to-file-note" href="#file-note">Beta line 48 note</a> · ' +
        '<a id="to-collapsed-note" href="#collapsed-note">Gamma line 48 note</a></p>' +
        `<div id="patch-body" style="max-height: 360px; overflow: auto"><lf-diff id="file-patch" view="file"><pre>${twoFiles}</pre>` +
        '<lf-diff-note id="file-note" file="src/beta.py" side="new" at="48">Explains line 48 in beta.py.</lf-diff-note></lf-diff></div>' +
        `<div id="collapsed-body" style="max-height: 360px; overflow: auto"><lf-diff id="collapsed-patch" collapsed><pre>${collapsedFile}</pre>` +
        '<lf-diff-note id="collapsed-note" file="src/gamma.py" side="new" at="48">Explains line 48 in gamma.py.</lf-diff-note></lf-diff></div>',
    ),
    { packages: ["diff"] },
  );
  await openPage(page, served.url);
  await waitDiffsRendered(page, 2);

  for (const [linkId, bodyId, diffId, filePath, noteId] of [
    ["to-file-note", "patch-body", "file-patch", "src/beta.py", "file-note"],
    [
      "to-collapsed-note",
      "collapsed-body",
      "collapsed-patch",
      "src/gamma.py",
      "collapsed-note",
    ],
  ] as const) {
    await test.step(linkId, async () => {
      await diffHolds.call("holdDiffs", page);
      await page.locator(`#${linkId}`).click();
      await diffHolds.waitFor("holds", page, [1]);
      expect(
        await page.evaluate((id: string) => document.activeElement?.id !== id, noteId),
      ).toBe(true);
      await diffHolds.call("releaseDiffs", page);

      await expect(
        page.locator(`#${diffId} [data-lf-item-label='${filePath} · new line 48']`),
      ).toBeVisible();
      await rendered(page);
      const note = page.locator(`#${noteId}`);
      const metrics = await page.evaluate(
        ([bId, nId]: readonly [string, string]) => {
          const body = document.getElementById(bId)!;
          const noteEl = document.getElementById(nId)!;
          const bodyBox = body.getBoundingClientRect();
          const noteBox = noteEl.getBoundingClientRect();
          return {
            scrollTop: body.scrollTop,
            inBox:
              noteBox.top >= bodyBox.top - 1 && noteBox.bottom <= bodyBox.bottom + 1,
            focused: document.activeElement === noteEl,
            item:
              noteEl
                .closest(".lf-code-note")
                ?.previousElementSibling?.querySelector<HTMLElement>("[data-lf-item]")
                ?.dataset["lfItemLabel"] ?? null,
          };
        },
        [bodyId, noteId] as const,
      );
      expect(metrics.scrollTop).toBeGreaterThan(0);
      expect(metrics.inBox).toBe(true);
      expect(metrics.item).toBe(`${filePath} · new line 48`);
      expect(metrics.focused).toBe(true);
      await expect(note).toBeInViewport();
    });
  }
});

test("a reader on a file keeps their line as a file above leaves", async ({
  page,
  serve,
}) => {
  const patchOf = (...names: readonly string[]) =>
    names
      .map(
        (name) =>
          `diff --git a/${name}.py b/${name}.py\nnew file mode 100644\n--- /dev/null\n+++ b/${name}.py\n@@ -0,0 +1,60 @@\n` +
          Array.from({ length: 60 }, (_, i) => `+${name}_${i} = ${i}\n`).join(""),
      )
      .join("");
  const served = await serve(
    leafPage(
      "Three files",
      '<h1>Three files</h1><lf-diff id="patch" source="patch"></lf-diff>',
    ),
    { packages: ["diff"] },
  );
  await served.setData("patch", patchOf("alpha", "beta", "gamma"));
  await openPage(page, served.url);

  const files = page.locator("#patch .lf-diff-file");
  await expect(files).toHaveCount(3);
  await files.first().locator("[data-line]").first().click();
  await page.keyboard.press("}");
  await expect(files.nth(1).locator("summary")).toBeFocused();
  await rendered(page);

  const line = page.locator("#patch [data-line]", { hasText: "beta_9 = 9" });
  const before = (await line.boundingBox())!.y;
  await served.setData("patch", patchOf("beta", "gamma"));
  await expect(files).toHaveCount(2);
  await rendered(page);
  expectNear((await line.boundingBox())!.y, before, 1);
});

test("comments on code open with their starts beside the line numbers", async ({
  page,
  serve,
}) => {
  const indent = " ".repeat(16);
  const first =
    'log.warning("booking %s: its text was refused, so the next run has it", booking)';
  const filler = Array.from({ length: 60 }, (_, i) => `line_${i} = ${i}`);
  const patch = patchFile("reminders.py", 1, [
    ...filler,
    `${indent}${first}`,
    `${indent}release(connection, booking)`,
    `${indent}failed += 1`,
    ...filler,
  ]);
  const served = await serve(
    leafPage(
      "Review",
      `<h1>Review</h1><lf-diff id="patch"><pre>${patch}</pre></lf-diff>`,
    ),
  );
  const line = (text: string) => JSON.stringify(["reminders.py", "new", indent + text]);
  const on = (quote: string, item: string, from?: string) =>
    appendComment(served, "Which runs?", {
      anchor: {
        element: "patch",
        item: line(item),
        ...(from && { from: line(from) }),
        quote,
        prefix: "",
        suffix: "",
      },
    });
  const lines = await on(
    `${first} release(connection, booking) failed += 1`,
    "failed += 1",
    first,
  );
  const middle = await on("its text was", first);
  const end = await on("booking)", first);
  const short = await on("failed += 1", "failed += 1");
  // Narrower than the code's box, and wider than what the numbers leave of it.
  const wide = await on(first.slice(13, 53), first);
  await resized(page, 390, 700);
  await openPage(page, served.url);
  // Each opens from where the one before it left the code.
  for (const [root, starts] of [
    [lines, "failed"],
    [middle],
    [short, "failed"],
    [end],
    [wide, "booking %s"],
    [end],
    [lines, "failed"],
  ] as const) {
    await (await threadRow(page, root)).click();
    await rendered(page);
    await scrollSettled(page, "#patch code[data-code]");
    if (!starts) continue;
    const row = page.locator("#patch .lf-diff-line", { hasText: starts });
    const [start, numbers] = await row.evaluate((row, starts) => {
      const words = document.createTreeWalker(row, NodeFilter.SHOW_TEXT);
      while (!words.nextNode()!.textContent!.includes(starts));
      const range = document.createRange();
      const node = words.currentNode;
      range.setStart(node, node.textContent!.indexOf(starts));
      range.setEnd(node, range.startOffset + 1);
      return [
        range.getBoundingClientRect().left,
        row.querySelector(".lf-diff-line-number")!.getBoundingClientRect().right,
      ];
    }, starts);
    expect(start!).toBeGreaterThanOrEqual(numbers!);
  }
});

test("a listener hears whether a call was added or removed, and no tree drawing", async ({
  page,
  serve,
}) => {
  const served = await serve(
    leafPage(
      "Calls",
      '<h1 id="title">Calls</h1><lf-call-diff id="calls" source="calls" for="patch"></lf-call-diff>' +
        '<lf-diff id="patch"><pre>\ndiff --git a/a.py b/a.py\n--- a/a.py\n+++ b/a.py\n@@ -1 +1 @@\n-old\n+new\n</pre></lf-diff>',
    ),
    { packages: ["diff"] },
  );
  const call = (label: string, status: string) => ({
    key: label,
    label,
    status,
    children: [],
  });
  await served.setData("calls", {
    mode: "diff",
    from: "a",
    to: "b",
    trees: [
      {
        entry: "main",
        tree: {
          ...call("main()", "same"),
          children: [
            call("charge()", "added"),
            call("refund()", "removed"),
            call("log()", "same"),
          ],
        },
      },
    ],
  });
  await openPage(page, served.url);

  await expect(page.locator("#calls .lf-call-group-body")).toMatchAriaSnapshot(
    "- text: + charge() − refund() log()",
  );
});

test("a comment on a call says so once its capture no longer has the call", async ({
  page,
  serve,
}) => {
  const served = await serve(
    leafPage(
      "Calls",
      '<h1 id="title">Calls</h1><lf-call-diff id="calls" source="calls" for="patch"></lf-call-diff>' +
        '<lf-diff id="patch"><pre>\ndiff --git a/a.py b/a.py\n--- a/a.py\n+++ b/a.py\n@@ -1 +1 @@\n-old\n+new\n</pre></lf-diff>',
    ),
    { packages: ["diff"] },
  );
  const show = (...calls: readonly string[]) =>
    served.setData("calls", {
      mode: "diff",
      from: "a",
      to: "b",
      trees: [
        {
          entry: "main",
          tree: {
            key: "main",
            label: "main()",
            status: "same",
            children: calls.map((label) => ({
              key: label,
              label,
              status: "added",
              children: [],
            })),
          },
        },
      ],
    });
  await show("charge()", "refund()");
  await openPage(page, served.url);

  await page
    .locator("#calls .lf-call-line", { hasText: "refund()" })
    .click({ modifiers: ["Alt"] });
  const draft = page.locator(".lf-response-control");
  await writeField(draft, "Is this one needed?");
  await sending(page, "the comment on a call", () =>
    draft.press("ControlOrMeta+Enter"),
  );
  const comment = (await served.readEvents()).find((e) => e.kind === "comment")!;
  const status = (await openPanelThread(page, String(comment["id"]))).locator(
    ".lf-anchor-status",
  );
  await expect(status).toHaveCount(0);

  await show("charge()");
  await expect(page.locator("#calls")).not.toContainText("refund()");
  await expect(status).toHaveText("Earlier data");
  await show("charge()", "refund()");
  await expect(status).toHaveCount(0);
});

for (const source of ["push-1", "push-2"])
  test(`the author's next push keeps the reader's line and comments, ${source === "push-1" ? "as new data" : "under a source of its own"}`, async ({
    isolatedSession,
    page,
    serve,
  }) => {
    const FILE = "src/core.py";
    const first = Array.from({ length: 80 }, (_, n) => `value_${n} = load(${n})`);
    const next = [
      ...Array.from({ length: 12 }, (_, n) => `check_${n}()`),
      // A line comes to stand twice, one is reworded and one is gone.
      "value_41 = load(41)",
      ...first
        .filter((line) => line !== "value_44 = load(44)")
        .map((line) => line.replace("load(43)", "load(43, strict=True)")),
    ];
    const patch = (lines: readonly string[]) =>
      ["src/api.py", FILE].map((name) => patchFile(name, 1, lines)).join("");
    const review = (from: string) =>
      leafPage(
        "Review",
        `<h1>Review</h1><lf-diff id="patch" source="${from}"></lf-diff>`,
      );
    const served = await serve(review("push-1"));
    await served.setData("push-1", patch(first));
    const commentIds: string[] = [];
    for (const n of [42, 41, 43, 44]) {
      commentIds.push(
        await appendComment(served, `About ${n}`, {
          anchor: {
            element: "patch",
            item: lineKey(FILE, "new", first[n]!),
            source: "push-1",
            quote: first[n]!,
          },
        }),
      );
    }
    const [, ...gone] = commentIds;
    await openPage(page, served.baseUrl);
    const seats = page.locator("lf-diff .lf-diff-thread-outlet");
    await expect(seats).toHaveCount(4);
    const reading = page.locator("lf-diff [data-lf-item]", { hasText: first[40]! });
    const line = reading.last();
    await line.evaluate((node) => node.scrollIntoView({ block: "center" }));
    await scrollSettled(page);
    const stood = (await line.boundingBox())!.y;
    const tops = await line.evaluateHandle((node) => {
      const words = node.textContent;
      const seen: (number | null)[] = [];
      const look = () => {
        const rows = [...document.querySelectorAll("lf-diff [data-lf-item]")];
        const row = rows.findLast((each) => each.textContent === words);
        seen.push(row ? row.getBoundingClientRect().top : null);
        requestAnimationFrame(look);
      };
      requestAnimationFrame(look);
      return seen;
    });

    if (source === "push-1") await served.setData(source, patch(next));
    else {
      // The page hears of the new source and of the version that names it at once.
      const states = await holdMatching(page, () => true, "**/api/state*");
      await runLeaf(
        [
          ...["data", "set", served.pageDir, source, "--contract", "unified-diff"],
          ...[`--text=${patch(next)}`, "--raw"],
        ],
        isolatedSession.env,
      );
      await served.publish(2, review(source), "the author's next push");
      await states.release();
      await waitForRevision(page, 2);
    }
    await expect(
      page.locator("lf-diff [data-lf-item]", { hasText: "strict=True" }),
    ).toHaveCount(2);
    await told(page);
    await oneFrame(page);
    const moved = (await tops.jsonValue()).filter(
      (top) => top === null || Math.abs(top - stood) > 1,
    );
    expect(moved).toEqual([]);
    await expect(seats).toHaveCount(1);
    await expect(seats).toContainText("About 42");
    // The other three stand at the file's name, with the words they were about.
    for (const id of gone)
      await expect(await openPanelThread(page, id)).toContainText("Earlier data");
    if (source === "push-1") return;
    await openPage(page, served.versionUrl(1));
    await expect(
      page.locator("lf-diff [data-lf-item]", { hasText: first[44]! }),
    ).toHaveCount(2);
    await expect(seats).toHaveCount(4);
  });

test("hidden lines expand, persist, and reveal in a hydrated diff", async ({
  browser,
  page,
  serve,
}) => {
  const lineAt = (scope: Page | Locator, n: number) =>
    scope.locator(`[data-lf-item-label="app.py · old line ${n} · new line ${n}"]`);
  const threadOn25 = (scope: Page | Locator) =>
    scope.locator('[aria-label="Thread on app.py · old line 25 · new line 25"]');
  const before = Array.from(
    { length: 65 },
    (_, i) => `line_${i + 1} = ${i + 1}\n`,
  ).join("");
  const patchApp =
    "diff --git a/app.py b/app.py\n" +
    "--- a/app.py\n" +
    "+++ b/app.py\n" +
    "@@ -6,7 +6,7 @@\n" +
    " line_6 = 6\n" +
    " line_7 = 7\n" +
    " line_8 = 8\n" +
    "-line_9 = 9\n" +
    "+line_9 = 900\n" +
    " line_10 = 10\n" +
    " line_11 = 11\n" +
    " line_12 = 12\n" +
    "@@ -54,7 +54,7 @@\n" +
    " line_54 = 54\n" +
    " line_55 = 55\n" +
    " line_56 = 56\n" +
    "-line_57 = 57\n" +
    "+line_57 = 5700\n" +
    " line_58 = 58\n" +
    " line_59 = 59\n" +
    " line_60 = 60\n";
  // Simulates a patch whose preimage cannot apply cleanly (e.g. `git diff -w` or
  // textconv): the valid patch must still render its hunks without refusing the file.
  const patchWhitespace =
    "diff --git a/ws.py b/ws.py\n" +
    "--- a/ws.py\n" +
    "+++ b/ws.py\n" +
    "@@ -1,2 +1,2 @@\n" +
    " keep\n" +
    "-old\n" +
    "+new\n";
  const served = await serve(
    leafPage(
      "Hidden lines",
      '<h1>Review</h1><lf-diff id="patch" source="review-patch">' +
        '<lf-diff-note id="tail-note" file="app.py" side="new" at="64">' +
        "Explains line 64 outside the initial hunks.</lf-diff-note>" +
        "</lf-diff>",
    ),
  );
  await served.setData("review-patch", {
    files: [
      { path: "app.py", patch: patchApp, before },
      { path: "ws.py", patch: patchWhitespace, before: "keep   \nold\n" },
    ],
  });
  await openPage(page, served.url);

  const diff = page.locator("#patch");
  const appFile = diff.locator('.lf-diff-file[data-lf-path="app.py"]');
  const wsFile = diff.locator('.lf-diff-file[data-lf-path="ws.py"]');
  await expect(wsFile.locator(".lf-error")).toHaveCount(0);
  await expect(wsFile.locator("[data-line]")).toHaveCount(3);
  await expect(wsFile.locator(".lf-diff-expand")).toHaveCount(0);

  // Authored note on line 64 auto-expanded the trailing gap and reads under line 64.
  await expect(lineAt(appFile, 64)).toBeVisible();
  expect(
    await page
      .locator("#tail-note")
      .evaluate(
        (note) =>
          note.parentElement?.previousElementSibling?.querySelector<HTMLElement>(
            "[data-lf-item]",
          )?.dataset["lfItemLabel"] ?? null,
      ),
  ).toBe("app.py · old line 64 · new line 64");

  // Leading 5-line gap offers Show all alone; middle 41-line gap offers chunked actions.
  const seps = appFile.locator("[data-separator]");
  await expect(seps).toHaveCount(2);
  await expect(seps.nth(0).locator(".lf-diff-separator-count")).toHaveText(
    "5 more lines",
  );
  await expect(seps.nth(0).locator(".lf-diff-expand")).toHaveText(["Show all"]);
  await expect(seps.nth(1).locator(".lf-diff-separator-count")).toHaveText(
    "41 more lines",
  );
  await expect(seps.nth(1).locator(".lf-diff-expand")).toHaveText([
    "Show 20 ↓",
    "Show 20 ↑",
    "Show all",
  ]);

  // Keyboard-drive expansion via Tab: "Show 20 ↓" (Pierre's `up` = grow downward from
  // the upper hunk) leaves 21 lines, Tab onto "Show 20 ↑" (Pierre's `down` = grow
  // upward from the lower hunk) drops to 1 line and switches to "Show all" alone
  // (handing focus to "Show all" rather than dropping to body), and Enter on "Show all"
  // closes the separator and focuses line 33.
  await tabOnto(seps.nth(1).locator('[data-lf-expand="up"]'));
  await page.keyboard.press("Enter");
  await expect(lineAt(appFile, 25)).toBeVisible();
  await expect(seps.nth(1).locator(".lf-diff-separator-count")).toHaveText(
    "21 more lines",
  );
  await tabOnto(seps.nth(1).locator('[data-lf-expand="down"]'));
  await page.keyboard.press("Enter");
  await expect(seps.nth(1).locator(".lf-diff-separator-count")).toHaveText(
    "1 more line",
  );
  await expect(seps.nth(1).locator(".lf-diff-expand")).toHaveText(["Show all"]);
  await expect(seps.nth(1).locator('[data-lf-expand="both"]')).toBeFocused();
  await page.keyboard.press("Enter");
  await expect(seps).toHaveCount(1);
  const line33 = lineAt(appFile, 33);
  await expect(line33).toBeVisible();
  await expect(line33).toBeFocused();

  // `]` steps only across original hunk heads (6 and 54), not expanded lines.
  await tabOnto(appFile.locator("summary"));
  await page.keyboard.press("]");
  await expect(lineAt(appFile, 6)).toBeFocused();
  await page.keyboard.press("]");
  await expect(lineAt(appFile, 54)).toBeFocused();

  // Comment on an expanded line and verify reload restores expansion + inline thread.
  const line25 = lineAt(appFile, 25);
  await line25.hover();
  await appFile
    .locator("[aria-label='Comment on app.py · old and new line 25 25']")
    .click();
  await expect(page.locator(".lf-anchored-comment-box-draft")).toBeVisible();
  await writeField(
    page.locator(".lf-anchored-comment-box-draft leaf-text"),
    "Note on expanded line 25",
  );
  await sending(page, "expanded line comment", () =>
    page.keyboard.press("ControlOrMeta+Enter"),
  );
  await expect(threadOn25(appFile)).toContainText("Note on expanded line 25");

  await page.reload();
  await waitUntilReady(page);
  await expect(lineAt(page, 25)).toBeVisible();
  await expect(threadOn25(page)).toContainText("Note on expanded line 25");

  // Fresh tab (no saved expansion): the thread on line 25 auto-expands its gap and
  // seats inline, while the unthreaded leading gap stays collapsed until a trip to it.
  const fresh = await openPage(await browser.newPage(), served.url);
  await expect(lineAt(fresh, 25)).toBeVisible();
  const seat = threadOn25(fresh);
  await expect(seat).toContainText("Note on expanded line 25");
  await expect(lineAt(fresh, 2)).toHaveCount(0);

  // Resolving that thread remotely while the user is typing in its reply box keeps the
  // auto-expanded line, its inline seat, and the focused reply editor intact.
  const reply = seat.locator("leaf-text").first();
  await reply.click();
  await writeField(reply, "Still typing on line 25");
  const threadId = await seat
    .locator(".lf-page-thread")
    .first()
    .getAttribute("data-lf-thread");
  expect(threadId).toBeTruthy();
  await served.appendEvent({
    kind: "resolve",
    author: "agent",
    agent: "Codex",
    thread: threadId,
  });
  await told(fresh);
  await expect(lineAt(fresh, 25)).toBeVisible();
  await expect(seat).toBeVisible();
  await expect(reply).toBeFocused();
  await expect(reply).toHaveJSProperty("value", "Still typing on line 25");

  const line = lineKey("app.py", "new", "line_2 = 2");
  expect(
    (await widgetTrips.call("askDrawing", fresh, "patch", line, [line])).drawn,
  ).toEqual([line]);
  await expect(lineAt(fresh, 2)).toBeVisible();
});
