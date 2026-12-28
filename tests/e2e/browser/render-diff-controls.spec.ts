/** Diff controls: worktree columns and search, file-view selection and reload,
 *  refusal/return lifecycle, fold-all and filter navigation, path truncation and print,
 *  manifest evidence checks, resolved and inline threads, file-tree standalone and
 *  search behavior, and evidence disclosure motion. */
import type { Locator } from "playwright/test";
import type * as Aims from "../../in_page/aims.ts";
import type * as DiffHolds from "../../in_page/diff_holds.ts";
import { openDevtools, saveSource } from "../harness/actions.ts";
import { expect, test } from "../harness/fixtures.ts";
import { inPage } from "../harness/in-page.ts";
import { leafPage, patchManifest, runLeaf } from "../harness/serve.ts";
import { SERVED_TIMEOUT_MS } from "../harness/session.ts";
import {
  holdMatching,
  oneFrame,
  openPage,
  pressVisible,
  rendered,
  resized,
  scrollSettled,
  sending,
  told,
  waitUntilReady,
} from "../harness/waits.ts";
import { consumeBrowserErrors } from "../harness/watches.ts";
import { lineKey } from "./drafts/helpers.ts";
import { appendAgentReply, appendComment, expectClose } from "./threads/support.ts";

const aimsInPage = inPage<typeof Aims>("tests/in_page/aims.js");
const diffHolds = inPage<typeof DiffHolds>("tests/in_page/diff_holds.js");
const ALL_ENGINES = { tag: ["@firefox", "@webkit"] };
const SCROLLING_TREE = "<style>#files { --lf-file-tree-height: 90px; }</style>";

const escapeHtml = (s: string) =>
  s
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;");

const singleLinePatch = (paths: readonly string[], body = "-old\n+new\n") =>
  paths
    .map(
      (p) => `diff --git a/${p} b/${p}\n--- a/${p}\n+++ b/${p}\n@@ -1 +1 @@\n${body}`,
    )
    .join("");

const ONE_FILE_PATCH = singleLinePatch(["app.py"]);

interface CallNode {
  readonly key: string;
  readonly label: string;
  readonly status: string;
  readonly kind: string;
  readonly children: readonly CallNode[];
}

const callNode = (label: string, children: readonly CallNode[] = []): CallNode => ({
  key: label,
  label,
  status: "same",
  kind: "call",
  children,
});

const callDiff = (...roots: readonly CallNode[]) => ({
  mode: "diff",
  from: "main",
  to: "feature",
  trees: roots.map((root) => ({ entry: root.key, tree: root })),
});

const readPathParts = (head: Locator) =>
  head.evaluate((el) => {
    const pathEl = el.querySelector(".lf-diff-path")!;
    const room = pathEl.getBoundingClientRect();
    return [...pathEl.querySelectorAll(".lf-diff-dir, .lf-diff-base")].map((part) => {
      const words = new Range();
      words.selectNodeContents(part);
      const own = part.getBoundingClientRect();
      return {
        text: part.textContent ?? "",
        shown: getComputedStyle(part).opacity !== "0",
        whole: [...words.getClientRects()].every(
          (ink) =>
            ink.left >= Math.max(own.left, room.left) - 0.5 &&
            ink.right <= Math.min(own.right, room.right) + 0.5,
        ),
      };
    });
  });

test(
  "worktree summaries share columns without cramping their evidence",
  ALL_ENGINES,
  async ({ page, serve }) => {
    const served = await serve(
      leafPage(
        "Worktree columns",
        '<h1>Worktree columns</h1><lf-worktree-diffs id="trees">' +
          '<lf-worktree id="short" label="Small change" path="/work/short" status="changed" files="1" additions="1" deletions="1">' +
          '<div id="evidence"><p>Evidence can use the complete worktree width.</p></div></lf-worktree>' +
          '<lf-worktree id="long" label="A longer change" path="/work/long" status="changed" files="123" additions="12345" deletions="1234" binary-files="2"><p>More evidence.</p></lf-worktree>' +
          '<lf-worktree id="unknown" label="Missing checkout" path="/work/missing" status="unavailable"><p>No snapshot.</p></lf-worktree>' +
          '<lf-worktree id="clean" label="Clean checkout" path="/work/clean" status="clean" files="0" additions="0" deletions="0"><p>Nothing changed.</p></lf-worktree>' +
          "</lf-worktree-diffs>",
      ),
      { packages: ["diff"] },
    );
    await openPage(page, served.url);

    for (const width of [1280, 720, 640, 390] as const) {
      await test.step(`width ${width}`, async () => {
        await resized(page, width, 900);
        const reading = await page.locator("#trees").evaluate((node) => {
          type R = {
            left: number;
            right: number;
            top: number;
            bottom: number;
            width: number;
            height: number;
          };
          const box = (n: Element | null) =>
            n ? (n.getBoundingClientRect().toJSON() as R) : null;
          return {
            width: node.clientWidth,
            rows: [...node.querySelectorAll("lf-worktree")].map((host) => {
              const summary = host.querySelector(".lf-worktree-summary")!;
              return {
                box: box(summary)!,
                label: box(summary.querySelector(".lf-worktree-identity"))!,
                line: Number.parseFloat(getComputedStyle(summary).lineHeight),
                status: box(summary.querySelector(".lf-worktree-status")),
                stats: [...summary.querySelector(".lf-worktree-stats")!.children].map(
                  (n) => ({
                    ...box(n)!,
                    content: n.scrollWidth,
                  }),
                ),
              };
            }),
          };
        });

        const { rows } = reading;
        expect(rows).toHaveLength(4);
        expect(rows.map((r) => r.status !== null)).toEqual([false, false, true, true]);
        for (const row of rows) {
          expect(row.box.left).toBeGreaterThanOrEqual(0);
          expect(row.box.left).toBeLessThan(row.box.right);
          expect(row.box.right).toBeLessThanOrEqual(width);
          if (row.status) expect(row.label.right).toBeLessThanOrEqual(row.status.left);
          for (const stat of row.stats) {
            expect(stat.right).toBeLessThanOrEqual(row.box.right);
            expect(stat.content).toBeLessThanOrEqual(stat.width + 1);
          }
          for (let i = 0; i + 1 < row.stats.length; i += 1) {
            expect(row.stats[i]!.right).toBeLessThan(row.stats[i + 1]!.left);
          }
        }
        if (reading.width > 608) {
          if (width === 1280)
            expect(rows.every((r) => r.label.height <= r.line)).toBe(true);
          expectClose(rows[2]!.status!.left, rows[3]!.status!.left, 0.5);
          expect(rows[0]!.stats[0]!.left).toBeGreaterThan(rows[2]!.status!.right);
          expect(rows[0]!.stats).toHaveLength(3);
          for (let i = 0; i < 3; i += 1) {
            expectClose(rows[0]!.stats[i]!.left, rows[1]!.stats[i]!.left, 0.5);
          }
        } else {
          expect(rows[0]!.stats[0]!.top).toBeGreaterThanOrEqual(rows[0]!.label.bottom);
        }

        const summary = page.locator("#short .lf-worktree-summary");
        await summary.click();
        try {
          await expect(page.locator("#evidence")).toBeVisible();
          expect(
            (await page.locator("#evidence").boundingBox())!.width,
          ).toBeGreaterThan((await page.locator("#short").boundingBox())!.width * 0.8);
        } finally {
          await summary.click();
        }
      });
    }
  },
);

test("page search reads a worktree's label and branch apart", async ({
  page,
  serve,
}) => {
  const served = await serve(
    leafPage(
      "Worktree identity",
      '<h1>Worktree identity</h1><lf-worktree-diffs id="trees">' +
        '<lf-worktree id="drafts" label="retain-drafts" branch="codex/retain-drafts" path="/workspace/leaf.retain-drafts" status="changed" files="2" additions="2" deletions="2">' +
        "<p>Keep reply drafts keyed by thread.</p></lf-worktree></lf-worktree-diffs>",
    ),
    { packages: ["diff"] },
  );
  await openPage(page, served.url);
  await expect(page.locator("#drafts .lf-worktree-ref")).toHaveText(
    "codex/retain-drafts",
  );
  await page.keyboard.press("/");
  await page
    .getByRole("searchbox", { name: "Search page text" })
    .fill("retain-drafts codex/retain-drafts");
  await expect(page.locator(".lf-page-search-status")).toHaveText("1 of 1");
});

test("reloading a picked file reopens it in a one-file view", async ({
  page,
  serve,
}) => {
  const extraLines = Array.from({ length: 40 }, (_, i) => `+line ${i}\n`).join("");
  const patch = ["app.py", "lib.py"]
    .map(
      (p) =>
        `diff --git a/${p} b/${p}\n--- a/${p}\n+++ b/${p}\n@@ -1 +1,41 @@\n-old\n+${p} new\n${extraLines}`,
    )
    .join("");
  const served = await serve(
    leafPage(
      "Pick a file",
      '<header id="mast">Review <a href="#decision">Decision</a></header><h1>Pick a file</h1>' +
        '<lf-file-tree id="files" for="patch"></lf-file-tree><p style="min-height:100vh">Review context</p>' +
        `<lf-diff id="patch" view="file"><pre>${escapeHtml(patch)}</pre></lf-diff>` +
        '<p id="decision" style="min-height:100vh">Decision</p>',
      {
        head:
          "<style>#mast { position: fixed; top: 0; height: 64px; background: white; z-index: 5; } " +
          "[id] { scroll-margin-top: 72px; } #patch { display: block; max-height: 240px; overflow-y: auto; }</style>",
      },
    ),
  );
  await openPage(page, served.url);

  const lines = page.locator("#patch [data-line]");
  const first = lines.filter({ hasText: "app.py new" });
  const picked = lines.filter({ hasText: "lib.py new" });
  await expect(first).toBeVisible();
  await expect(picked).toBeHidden();

  const files = page.locator("#files");
  const firstItem = files.getByRole("treeitem", { name: /^app\.py,/ });
  const item = files.getByRole("treeitem", { name: /^lib\.py,/ });
  await item.click();
  await expect(picked).toBeVisible();
  await page.waitForURL(/#patch:/);
  await scrollSettled(page);

  const header = page.locator("#patch .lf-diff-file:not([hidden]) summary").first();
  const mast = (await page.locator("#mast").boundingBox())!;
  expect((await header.boundingBox())!.y).toBeGreaterThanOrEqual(mast.y + mast.height);

  const pane = page.locator("#patch");
  await pane.evaluate((el) => {
    el.scrollTop = 400;
  });
  expect((await picked.boundingBox())!.y).toBeLessThan((await pane.boundingBox())!.y);
  await item.click();
  await expect(picked).toBeInViewport();
  await scrollSettled(page);
  const headerBox = (await header.boundingBox())!;
  expect((await picked.boundingBox())!.y).toBeGreaterThanOrEqual(
    headerBox.y + headerBox.height,
  );

  await page.getByRole("link", { name: "Decision" }).click();
  await page.waitForFunction(() => location.hash === "#decision");
  await scrollSettled(page);
  await page.reload();
  await waitUntilReady(page);
  await expect(picked).toBeVisible();
  await expect(first).toBeHidden();
  await expect(item).toHaveAttribute("aria-selected", "true");
  await expect(firstItem).not.toHaveAttribute("aria-selected", "true");

  const docUrl = page.url().split("#")[0]!;
  await page.goto("about:blank");
  await page.goto(`${docUrl}#patch:["app.py","file"]`);
  await waitUntilReady(page);
  await expect(first).toBeVisible();
  await expect(picked).toBeHidden();
  await expect(firstItem).toHaveAttribute("aria-selected", "true");
  await expect(item).not.toHaveAttribute("aria-selected", "true");
});

test("a patch that failed stays failed when its diff returns", async ({
  browser,
  serve,
}) => {
  const one = singleLinePatch(["a.txt"], "-x\n+y\n");
  for (const [label, bound] of [
    ["inline", false],
    ["bound", true],
  ] as const) {
    await test.step(label, async () => {
      const diff = bound
        ? '<lf-diff id="d-bad" source="bad-patch"></lf-diff>'
        : `<lf-diff id="d-bad"><pre>\n${one}${one}</pre></lf-diff>`;
      const served = await serve(leafPage("bad diff", `<h1 id="t">Bad</h1>\n${diff}`));
      if (bound) await served.setData("bad-patch", one + one);
      const page = await openPage(await browser.newPage(), served.url);

      await expect(page.locator("#d-bad .lf-error")).toContainText("repeats file path");
      const returned = await page.evaluate(async () => {
        const el = document.getElementById("d-bad")!;
        const parent = el.parentNode!;
        const next = el.nextSibling;
        el.remove();
        await new Promise((resolve) => setTimeout(resolve));
        parent.insertBefore(el, next);
        for (let i = 0; i < 3; i += 1) await new Promise(requestAnimationFrame);
        return el.querySelector(".lf-error")?.textContent ?? null;
      });
      expect(returned).toContain("repeats file path");

      let reported: string[] = [];
      await expect
        .poll(async () => {
          reported = (await served.readEvents())
            .filter((e) => e.kind === "error")
            .map((e) => String(e["text"]));
          return reported.length;
        })
        .toBeGreaterThanOrEqual(1);
      await consumeBrowserErrors(page, '<lf-diff id="d-bad"> failed: ');
      expect(reported).toHaveLength(1);

      if (bound) {
        await served.setData("bad-patch", one);
        await expect(page.locator("#d-bad [data-line]").last()).toContainText("y");
        await expect(page.locator("#d-bad .lf-error")).toHaveCount(0);
      }
    });
  }
});

test("a patch draws again on a return that cut its drawing short", async ({
  browser,
  serve,
}) => {
  const patch = singleLinePatch(["a.txt"]);
  for (const [label, bound] of [
    ["inline", false],
    ["bound", true],
  ] as const) {
    await test.step(label, async () => {
      const diff = bound
        ? '<lf-diff id="patch" source="patch-data"></lf-diff>'
        : `<lf-diff id="patch"><pre>${patch}</pre></lf-diff>`;
      const served = await serve(leafPage("Returning diff", diff));
      if (bound) await served.setData("patch-data", patch);
      const page = await browser.newPage();

      const held = await holdMatching(
        page,
        () => true,
        "**/vendor/pierre-diffs.esm.js",
      );
      try {
        const next = held.next();
        await page.goto(served.url);
        const route = await next;
        await page.evaluate(async () => {
          const el = document.getElementById("patch")!;
          const parent = el.parentNode!;
          const sibling = el.nextSibling;
          el.remove();
          await new Promise((resolve) => setTimeout(resolve));
          parent.insertBefore(el, sibling);
          await new Promise((resolve) => setTimeout(resolve));
        });
        await route.continue();
      } finally {
        await held.release();
      }
      await waitUntilReady(page);
      await expect(page.locator("#patch [data-line]").last()).toContainText("new");
    });
  }
});

test("phone diff headers keep distinguishing parent folder readable", async ({
  browser,
  browserName,
  serve,
}) => {
  test.skip(browserName === "firefox", "Playwright's Firefox emulates no phone");

  const names = ["dispatch", "improving-instructions", "todos"] as const;
  const patch = singleLinePatch(
    names.map((name) => `.claude/skills/${name}/CLAUDE.md`),
    "-old = True\n+new = True\n",
  );
  const served = await serve(
    leafPage(
      "Identify sources",
      '<h1>Identify sources</h1><lf-diff id="patch" source="patch-data" collapsed></lf-diff>',
    ),
  );
  await served.setData("patch-data", patch);
  const page = await openPage(
    await browser.newPage({
      viewport: { width: 360, height: 800 },
      hasTouch: true,
      isMobile: true,
    }),
    served.url,
  );
  await page.evaluate(() => document.fonts.ready);

  const held = await holdMatching(page, () => true, "**/vendor/pierre-diffs.esm.js");
  try {
    const headers = page.locator("#patch .lf-diff-head");
    await expect(headers).toHaveCount(3);
    for (const [i, name] of names.entries()) {
      const head = headers.nth(i);
      const reading = await head.evaluate((el) => {
        const folders = el.querySelector(".lf-diff-dir")!;
        const parent = [...folders.querySelectorAll("wbr")].at(-1)!
          .previousSibling as Text;
        const base = el.querySelector(".lf-diff-base")!;
        const end = new Range();
        end.setStart(parent, Math.max(0, parent.length - 6));
        end.setEnd(parent, parent.length);
        return {
          text: parent.data,
          left: end.getBoundingClientRect().left,
          start: folders.getBoundingClientRect().left,
          base: base.textContent,
          baseCut: base.scrollWidth > base.clientWidth,
        };
      });
      expect(reading.text).toBe(`${name}/`);
      expect(reading.left).toBeGreaterThanOrEqual(reading.start - 0.5);
      expect(reading.base).toBe("CLAUDE.md");
      expect(reading.baseCut).toBe(false);

      const pendingRenderer = name === "dispatch" ? held.next() : null;
      await head.tap();
      const file = head.locator("..");
      await expect(file).toHaveAttribute("open", "");
      if (pendingRenderer) {
        const route = await pendingRenderer;
        await oneFrame(page);
        await route.continue();
      }
      await expect(file.locator("[data-line]").last()).toContainText("new = True");
      await head.tap();
      await expect(file).not.toHaveAttribute("open", "");
    }
  } finally {
    await held.release();
  }
});

test("one press folds every shown file and the page shows between them", async ({
  page,
  serve,
}) => {
  const patch = singleLinePatch(["src/f0.py", "src/f1.py", "src/f2.py"]);
  const served = await serve(
    leafPage(
      "Fold all",
      `<h1>Fold all</h1><lf-diff id="patch" collapsed><pre>${escapeHtml(patch)}</pre></lf-diff>`,
    ),
  );
  await openPage(page, served.url);

  const diff = page.locator("#patch");
  const folds = diff.locator("details.lf-diff-fold");
  const editor = diff.locator(".lf-diff-search input");
  const press = diff.locator(".lf-diff-fold-all");
  const readPaint = () =>
    diff.evaluate((node) => {
      const s = getComputedStyle(node);
      return [s.backgroundColor, s.color] as const;
    });
  const pagePaint = await readPaint();
  expect(pagePaint[0]).toBe("rgba(0, 0, 0, 0)");
  await folds.first().locator("summary").click();
  await rendered(page);
  expect(await readPaint()).toEqual(pagePaint);

  await expect(press).toHaveAccessibleName("Expand all files");
  await press.click();
  for (let i = 0; i < 3; i += 1) await expect(folds.nth(i)).toHaveAttribute("open", "");
  await rendered(page);
  await expect(folds.locator("[data-line]")).toHaveCount(6);
  await expect(press).toHaveAccessibleName("Collapse all files");

  await editor.fill("f1");
  await expect(press).toHaveAccessibleName("Collapse the files shown");
  await editor.press("Tab");
  await expect(press).toBeFocused();
  await page.keyboard.press("Enter");
  await expect(folds.nth(1)).not.toHaveAttribute("open", "");
  await expect(press).toHaveAccessibleName("Expand the files shown");

  const count = diff.locator(".lf-diff-progress");
  const place = await count.boundingBox();
  await editor.fill("none");
  await expect(count).toHaveText("0 of 3");
  await expect(press).toHaveAttribute("inert", "");
  expect(await count.boundingBox()).toEqual(place);
  await expect(diff.getByText("Nothing matches.")).toBeVisible();

  await editor.fill("");
  await expect(diff.getByText("Nothing matches.")).toHaveCount(0);
  await expect(press).not.toHaveAttribute("inert", "");
  await expect(folds.nth(0)).toHaveAttribute("open", "");
  await expect(folds.nth(2)).toHaveAttribute("open", "");
  await expect(press).toHaveAccessibleName("Expand all files");
});

test("diff filter steps and opens the first matching file", async ({ page, serve }) => {
  const patch =
    singleLinePatch(["src/f0.py", "src/f1.py", "src/f2.py"]) +
    "diff --git a/src/logo.bin b/src/logo.bin\nnew file mode 100644\nBinary files /dev/null and b/src/logo.bin differ\n";
  const served = await serve(
    leafPage(
      "Filter keyboard",
      `<h1>Filter keyboard</h1><lf-diff id="patch" collapsed><pre>${escapeHtml(patch)}</pre></lf-diff>`,
    ),
  );
  await openPage(page, served.url);

  const diff = page.locator("#patch");
  const folds = diff.locator("details.lf-diff-fold");
  const summaries = folds.locator("summary");
  const editor = diff.locator(".lf-diff-search input");

  await summaries.nth(0).focus();
  await page.keyboard.press("/");
  await expect(editor).toBeFocused();
  await page.keyboard.type("src/f1");
  await expect(editor).toHaveValue("src/f1");
  await page.keyboard.press("ArrowDown");
  await expect(summaries.nth(1)).toBeFocused();
  await expect(folds.nth(1)).not.toHaveAttribute("open", "");

  await page.keyboard.press("/");
  await expect(editor).toBeFocused();
  await expect(editor).toHaveValue("src/f1");
  await page.keyboard.press("Enter");
  await expect(folds.nth(1)).toHaveAttribute("open", "");
  await expect(folds.nth(1).locator("[data-line]")).toHaveCount(2);
  await expect(folds.nth(1).locator("[data-lf-hunk-head]").first()).toBeFocused();

  await page.keyboard.press("/");
  await expect(editor).toBeFocused();
  await page.keyboard.press("Enter");
  await expect(folds.nth(1)).toHaveAttribute("open", "");
  await expect(folds.nth(1).locator("[data-lf-hunk-head]").first()).toBeFocused();

  await page.keyboard.press("/");
  await editor.fill("logo.bin");
  await page.keyboard.press("Enter");
  await expect(diff.locator(".lf-diff-metadata")).toBeFocused();

  await page.keyboard.press("/");
  await editor.fill("none");
  await rendered(page);
  await page.keyboard.press("ArrowDown");
  await expect(editor).toBeFocused();
  await page.keyboard.press("Enter");
  await expect(editor).toBeFocused();

  await page.keyboard.press("Escape");
  await expect(editor).toHaveValue("");
  await expect(editor).toBeFocused();
  await page.keyboard.press("Escape");
  await expect(diff).toBeFocused();
});

test("a phone tells files apart by the ends of their names", async ({
  browser,
  serve,
}) => {
  const paths = ["branch_diff", "unified_diff"].map(
    (name) =>
      `src/commands/picker/snapshots/wt__commands__picker__items__tests__${name}.snap`,
  );
  const served = await serve(
    leafPage(
      "Long names",
      `<lf-diff id="patch" collapsed><pre>${escapeHtml(singleLinePatch(paths))}</pre></lf-diff>`,
    ),
  );
  const page = await openPage(
    await browser.newPage({ viewport: { width: 390, height: 844 } }),
    served.url,
  );
  await page.evaluate(() => document.fonts.ready);

  const heads = page.locator("#patch .lf-diff-head");
  await expect(heads).toHaveCount(paths.length);
  await heads.first().click();
  await expect(page.locator("#patch details").first()).toHaveAttribute("open", "");
  for (let i = 0; i < paths.length; i += 1) {
    const shown = await heads
      .nth(i)
      .locator(".lf-diff-base")
      .evaluate((base) => {
        const words = new Range();
        words.selectNodeContents(base);
        const ink = words.getBoundingClientRect();
        const box = base.getBoundingClientRect();
        return { cut: ink.width > box.width, end: ink.right <= box.right + 1 };
      });
    expect(shown).toEqual({ cut: true, end: true });
  }
});

test(
  "a phone shows the part of a path that differs",
  ALL_ENGINES,
  async ({ browser, serve }) => {
    const pairs: readonly (readonly [string, string])[] = [
      ["lib/local_connection_adapter.py", "lib/remote_connection_adapter.py"],
      ["lib/check_connection_adapter_1.py", "lib/check_connection_adapter_2.py"],
      ["lib/load_connection_adapter.py", "lib/local_connection_adapter.py"],
      ["lib/local/connection_session.py", "lib/remote/connection_session.py"],
      ["lib/local/connection_adapter_test.py", "lib/remote/connection_adapter_test.py"],
    ];
    const alike = ["dashboard", "reporting"].map(
      (folder) => `web/components/admin/${folder}/panels/index.ts`,
    );
    const patch = [...pairs, ...alike.map((p): readonly [string, string] => [p, p])]
      .map(
        ([before, after]) =>
          `diff --git a/${before} b/${after}\n` +
          (before !== after
            ? `similarity index 50%\nrename from ${before}\nrename to ${after}\n`
            : "") +
          `--- a/${before}\n+++ b/${after}\n@@ -1 +1 @@\n-old\n+new\n`,
      )
      .join("");
    const served = await serve(
      leafPage(
        "Alike names",
        `<lf-diff id="patch" collapsed><pre>${escapeHtml(patch)}</pre></lf-diff>`,
      ),
    );
    const page = await openPage(
      await browser.newPage({ viewport: { width: 390, height: 844 } }),
      served.url,
    );
    await page.evaluate(() => document.fonts.ready);

    const paths = page.locator("#patch .lf-diff-path");
    await expect(paths).toHaveCount(pairs.length + alike.length);
    const readShown = (el: Locator, side: string | null = null) =>
      el.evaluate((pathEl, sideSel: string | null) => {
        const parts = [
          ...pathEl.querySelectorAll(".lf-diff-dir, .lf-diff-base"),
        ].filter((part) => !sideSel || Boolean(part.closest(sideSel)));
        return parts
          .map((part) => {
            const box = part.getBoundingClientRect();
            const texts = document.createTreeWalker(part, NodeFilter.SHOW_TEXT);
            const all: [string, boolean][] = [];
            while (texts.nextNode()) {
              const node = texts.currentNode as Text;
              for (let at = 0; at < node.length; at += 1) {
                const ink = new Range();
                ink.setStart(node, at);
                ink.setEnd(node, at + 1);
                const { left, right } = ink.getBoundingClientRect();
                all.push([
                  ink.toString(),
                  left >= box.left - 0.5 && right <= box.right + 0.5,
                ]);
              }
            }
            return all
              .filter(
                ([, whole], at) =>
                  whole && all[at - 1]?.[1] !== false && all[at + 1]?.[1] !== false,
              )
              .map(([letter]) => letter)
              .join("");
          })
          .join("|");
      }, side);

    for (const [at, [beforePath]] of pairs.entries()) {
      const before = await readShown(paths.nth(at), ".lf-diff-source-path");
      const after = await readShown(paths.nth(at), ".lf-diff-destination-path");
      expect(before).not.toBe(after);
      expect(before.replaceAll("|", ""), "a path that fits proves nothing").not.toBe(
        beforePath,
      );
    }
    const one = await readShown(paths.nth(pairs.length));
    const other = await readShown(paths.nth(pairs.length + 1));
    expect(one).not.toBe(other);
    expect(one.endsWith("|index.ts") && other.endsWith("|index.ts")).toBe(true);
  },
);

test("printed diff rows hold their whole paths", async ({ browser, serve }) => {
  const paths = [
    "plugins/worktrunk/skills/worktrunk/references/configuration/hooks/README.md",
    "src/picker/snapshots/wt__commands__picker__items__tests__unified_diff.snap",
  ] as const;
  const served = await serve(
    leafPage(
      "Printed paths",
      `<lf-diff id="patch"><pre>${escapeHtml(singleLinePatch(paths))}</pre></lf-diff>`,
    ),
  );
  // A5's printable width under the print dialog's default margins.
  const page = await openPage(
    await browser.newPage({ viewport: { width: 483, height: 800 } }),
    served.url,
  );
  await page.evaluate(() => document.fonts.ready);

  const heads = page.locator("#patch .lf-diff-head");
  await expect(heads).toHaveCount(paths.length);
  for (let i = 0; i < paths.length; i += 1) {
    const parts = await readPathParts(heads.nth(i));
    expect(parts.every((part) => part.shown && part.whole)).toBe(false);
  }
  await page.emulateMedia({ media: "print" });
  await oneFrame(page);
  for (const [i, expectedPath] of paths.entries()) {
    const parts = await readPathParts(heads.nth(i));
    expect(parts.map((part) => part.text).join("")).toBe(expectedPath);
    expect(parts.every((part) => part.shown && part.whole)).toBe(true);
  }
});

test("closed manifest rows judge their evidence before showing metadata", async ({
  isolatedSession,
  page,
  serve,
}) => {
  const patch =
    "diff --git a/original.py b/copied.py\nsimilarity index 75%\n" +
    "copy from original.py\ncopy to copied.py\nold mode 100644\nnew mode 100755\n" +
    "--- a/original.py\n+++ b/copied.py\n@@ -1 +1 @@\n-old = True\n+new = True\n";
  const corruptions: Record<string, string> = {
    copy: patch.replace("copy from original.py", "copy from wrong.py"),
    move: patch.replace("copy from original.py\n", ""),
    mode: patch.replace("old mode 100644\n", ""),
    hunk: patch
      .replace("@@ -1 +1 @@", "@@ -2 +2 @@")
      .replace("+new = True", "+new = True\n+lost"),
  };
  const ids = ["valid", ...Object.keys(corruptions)];
  const served = await serve(
    leafPage(
      "Closed evidence",
      "<h1>Closed evidence</h1>" +
        ids
          .map(
            (name) =>
              `<lf-diff id="${name}" source="source-${name}" collapsed></lf-diff>`,
          )
          .join(""),
    ),
  );
  const baseManifest = await patchManifest(patch, isolatedSession.env);
  for (const name of ids) {
    const manifest = structuredClone(baseManifest);
    if (name !== "valid") manifest.files[0]!["patch"] = corruptions[name];
    await served.setData(`source-${name}`, manifest);
  }
  await openPage(page, served.url);
  await rendered(page);

  for (const name of Object.keys(corruptions)) {
    const host = page.locator(`#${name}`);
    await expect(host.locator(".lf-error")).toContainText("Couldn't be shown");
    await expect(
      host.locator(".lf-diff-stat, .lf-diff-evidence, .lf-diff-source-path"),
    ).toHaveCount(0);
  }
  await consumeBrowserErrors(
    page,
    ...Object.keys(corruptions).map((name) => `<lf-diff id="${name}"> failed: `),
  );

  const good = page.locator("#valid");
  await expect(good.locator("summary")).toContainText("copied");
  await expect(good.locator("summary")).toContainText("+1");
  await expect(good.locator("details")).not.toHaveAttribute("open", "");
  await expect(good.locator("[data-line]")).toHaveCount(0);
  expect(
    await page.evaluate(() =>
      performance
        .getEntriesByType("resource")
        .some((e) => e.name.includes("pierre-diffs.esm.js")),
    ),
    "checking closed evidence must not load the textual renderer",
  ).toBe(false);
  await good.locator("summary").click();
  await expect(good.locator("[data-line]").last()).toContainText("new = True");
});

test("resolved file threads share the file disclosure edge", async ({
  page,
  serve,
}) => {
  const served = await serve(
    leafPage(
      "Resolved file conversations",
      `<h1>Review app.py</h1><lf-diff id="patch" collapsed><pre>${escapeHtml(ONE_FILE_PATCH)}</pre></lf-diff>`,
    ),
  );
  await openPage(page, served.url);

  const diff = page.locator("#patch");
  await diff.locator(".lf-diff-file-comment").click();
  const field = diff.locator("leaf-text");
  await field.press("A");
  await sending(page, "the file comment", () => field.press("ControlOrMeta+Enter"));

  const thread = diff.locator(".lf-page-thread");
  await thread.getByRole("button", { name: "Resolve thread", exact: true }).focus();
  await sending(page, "the resolution", () => page.keyboard.press("Enter"));
  const summary = diff.locator(".lf-resolved-summary");
  await expect(summary).toHaveText("Resolved · A");

  for (const width of [1440, 390] as const) {
    await resized(page, width, 900);
    await rendered(page);
    const geometry = await summary.evaluate((el) => {
      const file = el
        .closest(".lf-diff-file")!
        .querySelector(":scope > details > summary")!;
      const marker = (node: Element) => {
        const box = node.getBoundingClientRect();
        const arrow = getComputedStyle(node, "::before");
        return {
          left: box.left + Number.parseFloat(getComputedStyle(node).paddingLeft),
          size: arrow.fontSize,
          content: arrow.content,
        };
      };
      return { file: marker(file), resolved: marker(el) };
    });
    expectClose(geometry.file.left, geometry.resolved.left, 0.5);
    expect([geometry.file.size, geometry.file.content]).toEqual([
      geometry.resolved.size,
      geometry.resolved.content,
    ]);
  }

  await page.emulateMedia({ media: "print" });
  expect(
    await summary.evaluate((el) =>
      [
        el.closest(".lf-diff-file")!.querySelector(":scope > details > summary")!,
        el,
      ].map((node) => {
        const arrow = getComputedStyle(node, "::before");
        return arrow.display === "none" || arrow.visibility === "hidden";
      }),
    ),
  ).toEqual([true, true]);
  await page.emulateMedia({ media: "screen" });

  await summary.click();
  await expect(thread).toBeVisible();
  const reopen = thread.getByRole("button", { name: "Reopen", exact: true });
  await expect(reopen).toBeVisible();
  const [headCenter, actionCenter] = await reopen.evaluate((button) => {
    const head = button
      .closest(".lf-page-thread")!
      .querySelector(".lf-msg-head")!
      .getBoundingClientRect();
    const action = button.getBoundingClientRect();
    return [head.top + head.height / 2, action.top + action.height / 2] as const;
  });
  expectClose(headCenter, actionCenter, 0.5);
  await sending(page, "the reopening", () => reopen.click());
  await expect(summary).toHaveCount(0);
  await expect(
    thread.getByRole("button", { name: "Resolve thread", exact: true }),
  ).toBeVisible();
});

test("a file conversation ends the list past files the filter hides", async ({
  page,
  serve,
}) => {
  const patch = singleLinePatch(["app/models.py", "app/views.py", "docs/guide.md"]);
  const served = await serve(
    leafPage(
      "File conversations in a filtered list",
      `<h1>Review the change</h1><lf-diff id="patch" collapsed><pre>${escapeHtml(patch)}</pre></lf-diff>`,
    ),
  );
  await openPage(page, served.url);

  const diff = page.locator("#patch");
  await diff.locator(".lf-diff-file-comment").first().click();
  const field = diff.locator("leaf-text");
  await field.press("A");
  await sending(page, "the file comment", () => field.press("ControlOrMeta+Enter"));
  await expect(diff.locator(".lf-page-thread")).toBeVisible();

  const read = () =>
    diff.evaluate((el) => {
      const files = [...el.querySelectorAll<HTMLElement>(".lf-diff-file")];
      const outlet = files[0]!
        .querySelector(".lf-diff-file-thread-outlet")!
        .getBoundingClientRect().bottom;
      return files.map((file) => {
        const head = file.querySelector(":scope > details")!;
        const box = head.getBoundingClientRect();
        return {
          shown: !file.hidden,
          top: box.top,
          bottom: box.bottom,
          outlet,
          corner: getComputedStyle(head).borderTopLeftRadius,
        };
      });
    });
  const corner = await diff.evaluate((d) =>
    getComputedStyle(d).getPropertyValue("--lf-r").trim(),
  );
  const [, views1, guide1] = await read();
  expectClose(views1!.top - views1!.outlet, 8, 0.5);
  expect(views1!.corner).toBe(corner);
  expectClose(guide1!.top, views1!.bottom - 1, 0.5);
  expect(guide1!.corner).toBe("0px");

  await diff.getByLabel("Find a file").fill("d");
  await rendered(page);
  const [models2, views2, guide2] = await read();
  expect([models2!.shown, views2!.shown, guide2!.shown]).toEqual([true, false, true]);
  expectClose(guide2!.top - guide2!.outlet, 8, 0.5);
  expect(guide2!.corner).toBe(corner);
});

test("a line reply wraps without ResizeObserver feedback", async ({
  browser,
  serve,
}) => {
  const patch = `diff --git a/uploader.py b/uploader.py
--- a/uploader.py
+++ b/uploader.py
@@ -1,4 +1,16 @@
-def upload(client, job, payload):
-    response = client.post("/objects", json=payload, timeout=10)
-    response.raise_for_status()
-    return response.json()["object_id"]
+import time
+
+def upload(client, job, payload, max_attempts=3):
+    key = f"upload:{job.tenant_id}:{job.id}"
+    for attempt in range(max_attempts):
+        try:
+            response = client.post(
+                "/objects", json=payload,
+                headers={"Idempotency-Key": key}, timeout=10,
+            )
+            response.raise_for_status()
+            return response.json()["object_id"]
+        except TimeoutError:
+            if attempt + 1 == max_attempts:
+                raise
+            time.sleep(0.5 * 2**attempt)
`;
  const served = await serve(
    leafPage(
      "Live patch review",
      '<h1>Review</h1><details id="review" open><summary>Patch review</summary>' +
        `<lf-diff id="patch"><pre>${escapeHtml(patch)}</pre></lf-diff></details>`,
      {
        head: "<style>main { width: 492px; max-width: calc(100% - 48px); padding: 0; }</style>",
      },
    ),
  );
  const commentId = appendComment(
    served,
    "Tenant-scoped key computed once before the loop looks right.",
    {
      anchor: {
        element: "patch",
        datum: lineKey(
          "uploader.py",
          "new",
          '    key = f"upload:{job.tenant_id}:{job.id}"',
        ),
      },
    },
  );
  const reply =
    "I’m recording the tenant-scoped key and two-attempt default as your final " +
    "review decision. The selected code will lead the page, with the unrun " +
    "tests and Thursday rollout conditions still clear.";
  appendAgentReply(served, commentId, reply);

  const page = await openPage(
    await browser.newPage({ viewport: { width: 540, height: 720 } }),
    served.url,
  );
  const diff = page.locator("#patch");
  const outlet = diff.locator(".lf-diff-thread-outlet > [data-lf-thread-surface]");
  await expect(outlet).toContainText(reply);
  const code = diff.getByRole("region", { name: "uploader.py", exact: true });
  const before = (await outlet.boundingBox())!;

  const box = (await code.boundingBox())!;
  await page.mouse.move(box.x + box.width / 2, box.y + 12);
  await page.mouse.wheel(40, 0);
  await page.waitForFunction(
    () =>
      document.getElementById("patch")!.querySelector("code[data-code]")!.scrollLeft >
      0,
  );
  await rendered(page);
  const after = (await outlet.boundingBox())!;
  const codeBox = (await code.boundingBox())!;
  expectClose(after.width, before.width, 1);
  expect(after.x).toBeGreaterThanOrEqual(codeBox.x - 1);
  expect(after.x + after.width).toBeLessThanOrEqual(codeBox.x + codeBox.width + 1);

  const summary = diff.locator("summary").first();
  await summary.focus();
  await page.keyboard.press("Enter");
  await expect(code).toBeHidden();
  await page.keyboard.press("Enter");
  await expect(outlet).toContainText(reply);
  await resized(page, 390, 844);
  await expect(outlet).toBeVisible();
  await resized(page, 900, 600);
  await expect(outlet).toBeVisible();
  await rendered(page);

  await page.locator("#review > summary").click();
  await expect(code).toBeHidden();
  const hiddenReply = "The review is ready.";
  appendAgentReply(served, commentId, hiddenReply);
  await expect(outlet).toContainText(hiddenReply);
  await rendered(page);
  await page.locator("#review > summary").click();
  await expect(outlet).toBeVisible();
  await rendered(page);
  expect((await outlet.boundingBox())!.width).toBeLessThanOrEqual(
    (await code.boundingBox())!.width,
  );
});

test("file tree reads standalone data without a diff package", async ({
  page,
  serve,
}) => {
  const others = Array.from({ length: 20 }, (_, n) => ({
    path: `vendor_${String(n).padStart(2, "0")}.py`,
  }));
  const served = await serve(
    leafPage(
      "Explore project files",
      '<h1>Project files</h1><a href="#project-files">Back to files</a>' +
        '<lf-file-tree id="project-files" source="project"></lf-file-tree>',
      { head: "<style>#project-files { --lf-file-tree-height:240px; }</style>" },
    ),
    { packages: ["file-tree"] },
  );
  await served.setData("project", {
    files: [
      { path: "README.md" },
      { path: "src/main.py", status: "added", additions: 2 },
      ...others,
    ],
  });
  await openPage(page, served.url);

  const tree = page.locator("#project-files");
  const added = tree.getByRole("treeitem", { name: /main\.py/ });
  await expect(added).toHaveAccessibleName("main.py, new +2");
  expectClose((await tree.boundingBox())!.height, 240, 0.01);

  const row = tree.getByRole("treeitem", { name: /README\.md/ });
  await expect(row).toBeVisible();
  await row.click();
  await expect(row).toHaveAttribute("aria-selected", "true");

  await served.setData("project", {
    files: [
      { path: "README.md", status: "modified" },
      { path: "src/main.py", status: "added", additions: 5 },
      ...others,
    ],
  });
  await expect(added).toHaveAccessibleName("main.py, new +5");
  await expect(row).toHaveAttribute("aria-selected", "true");

  const search = tree.getByRole("textbox");
  await page.getByRole("link", { name: "Back to files" }).click();
  await expect(search).toBeFocused();
  await search.fill("main");
  await expect(tree.getByRole("treeitem", { name: /README\.md/ })).toHaveCount(0);
  await search.fill("no-such-file");
  await expect(tree.getByRole("treeitem")).toHaveCount(0);
  await expect(tree).toContainText("Nothing matches.");
  await search.fill("");
  await expect(row).toBeVisible();
  await search.fill("main");
  await search.press("Escape");
  await expect(search).toHaveValue("");
});

test("file tree search leaves an input method its keys", async ({ page, serve }) => {
  const others = Array.from({ length: 12 }, (_, n) => `part-${n}.py`);
  const files = ["日本.py", "日記.py", ...others].map((path) => ({ path }));
  const served = await serve(
    leafPage(
      "Search files",
      '<h1>Search files</h1><lf-file-tree id="files" source="project"></lf-file-tree>',
      { head: SCROLLING_TREE },
    ),
  );
  await served.setData("project", { files });
  await openPage(page, served.url);
  const tree = page.locator("#files");
  const search = tree.getByRole("textbox");
  await search.focus();

  const ime = await openDevtools(page);
  const press = async (key: string, does: () => Promise<unknown>) => {
    const code = key.length > 1 ? key : `Key${key.toUpperCase()}`;
    await ime.send("Input.dispatchKeyEvent", {
      type: "rawKeyDown",
      key,
      code,
      windowsVirtualKeyCode: 229,
    });
    await does();
    await ime.send("Input.dispatchKeyEvent", { type: "keyUp", key, code });
  };
  const compose = (text: string) =>
    ime.send("Input.imeSetComposition", {
      text,
      selectionStart: text.length,
      selectionEnd: text.length,
    });

  await press("n", () => compose("ｎ"));
  await press("i", () => compose("日"));
  await press("Enter", () => ime.send("Input.insertText", { text: "日" }));
  await expect(search).toHaveValue("日");
  await expect(tree.getByRole("treeitem")).toHaveCount(2);
  await press("n", () => compose("ｎ"));
  await press("Escape", () => compose(""));
  await expect(search).toHaveValue("日");
  await expect(tree.getByRole("treeitem")).toHaveCount(2);
  await expect(tree.locator("[aria-selected=true]")).toHaveCount(0);

  await page.keyboard.press("Enter");
  await expect(tree.locator("[aria-selected=true]")).toHaveCount(1);
});

test("file tree search Enter opens matched file", async ({ page, serve }) => {
  const patch = ["docs/beta.py", "src/alpha.py", "tests/alpha.py"]
    .map((p) => singleLinePatch([p], `-old\n+${p} new\n`))
    .join("");
  const served = await serve(
    leafPage(
      "Search files",
      '<h1>Search files</h1><lf-file-tree id="files" for="patch"></lf-file-tree>' +
        `<lf-diff id="patch" view="file"><pre>${escapeHtml(patch)}</pre></lf-diff>`,
      { head: SCROLLING_TREE },
    ),
  );
  await openPage(page, served.url);

  const lines = page.locator("#patch [data-line]");
  const srcAlpha = lines.filter({ hasText: "src/alpha.py new" });
  const testsAlpha = lines.filter({ hasText: "tests/alpha.py new" });
  await expect(lines.filter({ hasText: "docs/beta.py new" })).toBeVisible();

  const tree = page.locator("#files");
  const search = tree.getByRole("textbox", { name: "Find a file", exact: true });
  await search.fill("alpha");
  await search.press("Enter");
  await expect(srcAlpha).toBeVisible();
  await expect(search).toHaveValue("alpha");
  await expect(search).toHaveAttribute("placeholder", "Find…");
  await expect(search).toBeFocused();

  await page.keyboard.press("ArrowDown");
  await page.keyboard.press("Enter");
  await expect(testsAlpha).toBeVisible();

  await search.fill("src");
  await expect(search).toHaveAttribute("aria-activedescendant", /src%2Falpha\.py$/);
  await search.fill("no-such-file");
  await expect(tree.getByRole("treeitem")).toHaveCount(0);
  await page.keyboard.press("Enter");
  await search.fill("src");
  await page.keyboard.press("ArrowDown");
  await expect(search).toHaveAttribute("aria-activedescendant", /src%2F$/);
  await page.keyboard.press("Enter");
  await expect(tree.locator('[data-item-path="src/"]')).toHaveAttribute(
    "aria-selected",
    "true",
  );

  await page.keyboard.press("Escape");
  await expect(search).toHaveValue("");
  await rendered(page);
  await expect(testsAlpha).toBeVisible();
});

test("Tab from a file tree's search goes to the file it found", async ({
  page,
  serve,
}) => {
  const served = await serve(
    leafPage(
      "Find a file",
      '<h1>Find a file</h1><lf-file-tree id="files" source="project"></lf-file-tree>',
      { head: SCROLLING_TREE },
    ),
    { packages: ["file-tree"] },
  );
  await openPage(page, served.url);
  await served.setData("project", {
    files: ["alpha", "beta", "gamma"].map((name) => ({ path: `src/${name}.py` })),
  });
  const rows = page.locator("#files").getByRole("treeitem");
  await expect(rows).toHaveCount(4);
  await page.locator("#files").getByRole("textbox").fill("gamma");
  await expect(rows).toHaveCount(2);
  await page.keyboard.press("Tab");
  await expect(rows).toHaveCount(4);
  await expect(rows.filter({ hasText: "gamma.py" })).toBeFocused();
  await consumeBrowserErrors(page, { code: "words-left-screen", words: "gamma" });
});

test(
  "a tap after opening a found file lands where the finger aimed",
  { tag: "@webkit" },
  async ({ browser, browserName, serve }) => {
    test.skip(browserName === "firefox", "Playwright's Firefox emulates no phone");

    const kept = Array.from({ length: 29 }, (_, i) => ` kept ${i + 1}\n`).join("");
    const patch = ["alpha", "beta", "gamma"]
      .map((name) => {
        const p = `src/${name}.py`;
        return `diff --git a/${p} b/${p}\n--- a/${p}\n+++ b/${p}\n@@ -1,30 +1,30 @@\n${kept}-old\n+${p} new\n`;
      })
      .join("");
    const served = await serve(
      leafPage(
        "Find a file",
        '<h1>Find a file</h1><lf-file-tree id="files" for="patch"></lf-file-tree>' +
          `<lf-diff id="patch"><pre>${escapeHtml(patch)}</pre></lf-diff>`,
        { head: "<style>#files { --lf-file-tree-height: 130px; }</style>" },
      ),
    );
    const page = await openPage(
      await browser.newPage({
        viewport: { width: 390, height: 844 },
        hasTouch: true,
        isMobile: true,
      }),
      served.url,
    );

    const rows = page.locator("#files").getByRole("treeitem");
    await expect(rows).toHaveCount(4);
    await page.locator("#files").getByRole("textbox").tap();
    await page.keyboard.type("gamma");
    await expect(rows).toHaveCount(2);
    await rows.filter({ hasText: "gamma.py" }).tap();

    const line = page.getByRole("button", {
      name: "Comment on src/gamma.py · old and new line 2 2",
    });
    await expect(line).toBeInViewport();
    await scrollSettled(page);
    const stood = await page.evaluate(() => scrollY);
    await pressVisible(page, line, { touch: true });
    await expect(page.locator(".lf-response-control")).toBeFocused();
    expect(await page.evaluate(() => scrollY)).toBe(stood);
  },
);

test("a file tree names its row keys only on its own rows", async ({ page, serve }) => {
  const served = await serve(
    leafPage(
      "Two file lists",
      "<h1>Two file lists</h1>" +
        '<lf-file-tree id="first" source="project" label="First"></lf-file-tree>' +
        '<lf-file-tree id="second" source="project" label="Second"></lf-file-tree>' +
        '<div role="tree" aria-label="Outline"><div role="treeitem" tabindex="0">Overview</div></div>',
    ),
    { packages: ["file-tree"] },
  );
  await served.setData("project", {
    files: [{ path: "README.md" }, { path: "src/main.py" }],
  });
  await openPage(page, served.url);

  const first = page.locator("#first");
  const second = page.locator("#second");
  await first.getByRole("treeitem", { name: /README\.md/ }).click();
  await expect(first.getByRole("tree")).toHaveAttribute("aria-keyshortcuts", /Enter/);
  await second.getByRole("treeitem", { name: /README\.md/ }).click();
  await expect(second.getByRole("tree")).toHaveAttribute("aria-keyshortcuts", /Enter/);
  await expect(first.getByRole("tree")).not.toHaveAttribute(
    "aria-keyshortcuts",
    /Enter/,
  );

  await page.getByRole("treeitem", { name: "Overview" }).focus();
  await page.keyboard.press("?");
  await expect(page.getByRole("option").first()).toBeVisible();
  await expect(
    page.getByRole("option", { name: "Open file or toggle folder" }),
  ).toHaveCount(0);
});

test("a file tree reads whole beside a small patch", async ({ page, serve }) => {
  const longPath = "docs/releases/artifact-uploader.md";
  const kept = "src/artifacts/uploader.py";
  const gone = "src/artifacts/legacy.py";
  const text =
    `diff --git a/${longPath} b/${longPath}\nnew file mode 100644\n--- /dev/null\n+++ b/${longPath}\n@@ -0,0 +1,2 @@\n+one\n+two\n` +
    `diff --git a/${gone} b/${gone}\ndeleted file mode 100644\n--- a/${gone}\n+++ /dev/null\n@@ -1 +0,0 @@\n-old\n` +
    `diff --git a/${kept} b/${kept}\n--- a/${kept}\n+++ b/${kept}\n@@ -1 +1,2 @@\n-old\n+new\n+newer\n` +
    "diff --git a/tests/old.py b/tests/new.py\nsimilarity index 100%\nrename from tests/old.py\nrename to tests/new.py\n" +
    "diff --git a/tests/run.sh b/tests/run.sh\nold mode 100644\nnew mode 100755\n";
  const served = await serve(
    leafPage(
      "Narrow tree",
      '<div style="width:188px"><lf-file-tree id="files" for="patch"></lf-file-tree></div>' +
        `<lf-diff id="patch"><pre>${text}</pre></lf-diff>`,
    ),
    { packages: ["diff", "file-tree"] },
  );
  await openPage(page, served.url);

  const tree = page.locator("#files");
  const row = tree.locator('[role="treeitem"][data-item-type="file"]');
  await expect(row.locator('[data-item-section="content"] > :first-child')).toHaveText([
    "artifact-uploader.md",
    "legacy.py",
    "uploader.py",
    "new.py",
    "run.sh",
  ]);
  const shown = await row.evaluateAll((rows) =>
    rows.map((el) => {
      const said = [
        ...el.querySelectorAll<HTMLElement>(
          '[data-item-section="decoration"] > span > span',
        ),
      ].map((span) => span.innerText);
      const box = el.getBoundingClientRect();
      const words = new Range();
      words.selectNodeContents(el.querySelector('[data-item-section="content"]')!);
      return [
        said.join(" "),
        [...words.getClientRects()].every(
          (ink) =>
            ink.top >= box.top - 1 &&
            ink.bottom <= box.bottom + 1 &&
            ink.right <= box.right + 1,
        ),
      ] as const;
    }),
  );
  expect(shown).toEqual([
    ["new +2", true],
    ["deleted −1", true],
    ["+2 −1", true],
    ["renamed", true],
    ["changed", true],
  ]);
  const last = (await row.last().boundingBox())!;
  const box = (await tree.boundingBox())!;
  expectClose(box.y + box.height, last.y + last.height, 1);
});

test("a file tree offers search only where its list scrolls", async ({
  page,
  serve,
}) => {
  const listing = (count: number) => ({
    files: Array.from({ length: count }, (_, n) => ({
      path: `src/file_${String(n).padStart(2, "0")}.py`,
    })),
  });
  const served = await serve(
    leafPage(
      "Search in a tree",
      '<p><a id="go" href="#short">Files</a></p>' +
        '<lf-file-tree id="long" source="long" label="Long"></lf-file-tree>' +
        '<lf-file-tree id="empty" source="empty"></lf-file-tree>' +
        '<lf-file-tree id="near" source="near" label="Near"></lf-file-tree>' +
        '<lf-file-tree id="short" source="short" label="Short"></lf-file-tree>',
      { head: "<style>#near { --lf-file-tree-height: 110px; }</style>" },
    ),
    { packages: ["file-tree"] },
  );
  for (const [name, count] of [
    ["empty", 0],
    ["near", 3],
    ["short", 3],
    ["long", 40],
  ] as const) {
    await served.setData(name, listing(count));
  }
  await openPage(page, served.baseUrl);

  const short = page.locator("#short");
  const long = page.locator("#long");
  await expect(short.getByRole("treeitem", { name: "file_02.py" })).toBeVisible();
  await expect(short.getByRole("textbox", { name: "Find in Short" })).toBeHidden();
  const near = page.locator("#near");
  await expect(near.getByRole("textbox", { name: "Find in Near" })).toBeHidden();
  expect((await near.boundingBox())!.height).toBe((await short.boundingBox())!.height);

  const empty = page.locator("#empty");
  expectClose(
    (await empty.boundingBox())!.height,
    (await empty.getByText("No files.").boundingBox())!.height,
    1,
  );

  await page.locator("#go").click();
  await expect(short.getByRole("treeitem").first()).toBeFocused();
  await page.keyboard.press("2");
  const field = short.getByRole("textbox", { name: "Find in Short" });
  await expect(field).toBeFocused();
  await expect(short.getByRole("treeitem", { name: "file_01.py" })).toHaveCount(0);
  await page.keyboard.press("Escape");
  await expect(field).toBeHidden();

  const search = long.getByRole("textbox", { name: "Find in Long" });
  await expect(search).toBeVisible();
  await search.fill("file_07");
  await expect(long.getByRole("treeitem", { name: "file_07.py" })).toBeVisible();
  await expect(long.getByRole("treeitem", { name: "file_08.py" })).toHaveCount(0);
  await expect(search).toBeVisible();

  const row = short.getByRole("treeitem", { name: "file_02.py" });
  const before = (await row.boundingBox())!;
  await served.setData("short", listing(40));
  await told(page);
  await expect(short.getByRole("treeitem", { name: "file_09.py" })).toBeVisible();
  const after = (await row.boundingBox())!;
  expect([after.x, after.y]).toEqual([before.x, before.y]);
});

test("a call tree's fold toggle takes a finger above a one-line summary", async ({
  isolatedSession,
  page,
  serve,
}) => {
  const served = await serve(
    leafPage(
      "Call toggle",
      '<lf-call-diff id="calls" source="calls" for="patch"></lf-call-diff>' +
        '<lf-diff id="patch" source="patch-data" collapsed></lf-diff>',
    ),
    { packages: ["diff"] },
  );
  await served.setData("calls", callDiff(callNode("root", [callNode("step")])));
  await served.setData(
    "patch-data",
    await patchManifest(ONE_FILE_PATCH, isolatedSession.env),
  );
  await page.setViewportSize({ width: 390, height: 844 });
  const cdp = await openDevtools(page);
  await cdp.send("Emulation.setTouchEmulationEnabled", { enabled: true });
  await openPage(page, served.url);
  const widget = page.locator("#calls");
  const toggle = widget.locator(".lf-call-toggle");
  await expect(toggle).toBeVisible();
  // One line of summary leaves the tools row only as tall as the toggle's face, so
  // the row's own padding has to hold the reach that `lf-call-diff`'s clip would cut.
  const summary = widget.locator(".lf-call-summary");
  expect(
    await summary.evaluate(
      (el) =>
        el.getBoundingClientRect().height / parseFloat(getComputedStyle(el).lineHeight),
    ),
  ).toBeLessThan(1.5);
  const measured = await aimsInPage.all("flooredAims", widget, {
    selectors: ".lf-call-toggle",
    deadline: SERVED_TIMEOUT_MS,
  });
  expect(measured.floor).toBe(44);
  expect(measured.seen).toBe(1);
  expect(measured.short).toEqual([]);
});

// Explicitly scrubs native CSS transitions on ::details-content.
test.describe("evidence fold transitions", () => {
  test.use({ watchShifts: false });

  test(
    "evidence close folds room but retires controls immediately",
    { tag: "@firefox" },
    async ({ browser, isolatedSession, serve }) => {
      for (const kind of ["call", "file"] as const) {
        await test.step(kind, async () => {
          const tag = kind === "call" ? "lf-call-diff" : "lf-diff";
          const attrs = kind === "call" ? 'for="patch"' : "";
          const extra =
            kind === "call"
              ? '<lf-diff id="patch" source="patch-data" collapsed></lf-diff>'
              : "";
          const served = await serve(
            leafPage(
              "Fold evidence",
              `<h1>Review</h1><div style="height:1100px"></div><${tag} id="evidence" source="change" ${attrs}></${tag}><button id="after">Continue review</button>${extra}`,
            ),
            { packages: ["diff"] },
          );
          const content =
            kind === "call"
              ? callDiff(
                  callNode(
                    "root",
                    Array.from({ length: 12 }, (_, i) => callNode(`step ${i}`)),
                  ),
                )
              : await patchManifest(
                  "diff --git a/app.py b/app.py\n--- a/app.py\n+++ b/app.py\n@@ -1,12 +1,12 @@\n" +
                    Array.from({ length: 12 }, (_, i) => `-old${i}\n+new${i}\n`).join(
                      "",
                    ),
                  isolatedSession.env,
                );
          await served.setData("change", content);
          if (kind === "call") {
            await served.setData(
              "patch-data",
              await patchManifest(ONE_FILE_PATCH, isolatedSession.env),
            );
          }
          const page = await openPage(await browser.newPage(), served.url);
          await page.emulateMedia({ reducedMotion: "no-preference" });

          const details = page.locator("#evidence details").first();
          const summary = details.locator("summary");
          await expect(summary).toBeVisible();
          await details.evaluate((d: HTMLElement) => {
            const b = document.createElement("button");
            b.textContent = "Inspect evidence";
            d.append(b);
            d.style.setProperty("--lf-motion-fold", "1000000s");
            d.classList.add("held-evidence");
            const style = document.createElement("style");
            style.textContent =
              ".held-evidence:not([open])::details-content {transition-delay:-500000s}";
            document.head.append(style);
          });
          const inside = details.locator("button", { hasText: "Inspect evidence" });
          await inside.focus();
          await expect(inside).toBeFocused();

          const height = () =>
            details.evaluate((d) => d.getBoundingClientRect().height);
          const isOpen = () => details.evaluate((d: HTMLDetailsElement) => d.open);
          const detailsStyle = (prop: "contentVisibility" | "transitionProperty") =>
            details.evaluate(
              (d, p) => getComputedStyle(d, "::details-content")[p],
              prop,
            );

          await page
            .locator("#after")
            .evaluate((b) => b.scrollIntoView({ block: "end" }));
          await scrollSettled(page);
          const full = await height();
          const animated = await page.evaluate(
            () =>
              CSS.supports("block-size", "calc-size(auto, size)") &&
              CSS.supports("interactivity", "inert"),
          );

          await summary.click();
          await expect(details).not.toHaveAttribute("open", "");
          await page.evaluate(() => new Promise(requestAnimationFrame));
          const middle = await height();
          expect(middle).toBeLessThan(full);

          await inside.evaluate((b: HTMLElement) => b.focus());
          await expect(inside).not.toBeFocused();
          await page.keyboard.press("Tab");
          await expect(page.locator("#after")).toBeFocused();

          await summary.click();
          expect(await isOpen()).toBe(true);
          expectClose(await height(), full, 1);

          await summary.press("Enter");
          expect(await isOpen()).toBe(false);
          const closed = await height();
          expect(closed).toBeLessThan(full);
          if (animated) expect(middle).toBeGreaterThan(closed + 1);
          expect(await detailsStyle("contentVisibility")).toBe("hidden");

          await summary.press("Enter");
          expectClose(await height(), full, 1);

          await page.emulateMedia({ reducedMotion: "reduce" });
          expect(await detailsStyle("transitionProperty")).toBe("none");
          await summary.click();
          expect(await isOpen()).toBe(false);
          expect(await height()).toBeLessThan(full);
          expect(await detailsStyle("contentVisibility")).toBe("hidden");
          await details.evaluate((d: HTMLDetailsElement) => {
            d.open = true;
          });
          expectClose(await height(), full, 1);
        });
      }
    },
  );
});

test("a diff's line numbers stay readable under a pointer, in a long line and beside a conversation", async ({
  browser,
  serve,
}) => {
  const patch =
    "diff --git a/config.py b/config.py\n--- a/config.py\n+++ b/config.py\n@@ -998,3 +998,3 @@\n" +
    ` before = True\n-enabled = False\n+enabled = True\n after = True  # ${"long-source-value".repeat(20)}\n`;
  const served = await serve(
    leafPage(
      "Config change",
      `<h1>Config change</h1><lf-diff id="patch"><pre>${escapeHtml(patch)}</pre></lf-diff>`,
    ),
  );
  for (const phone of [false, true]) {
    await test.step(phone ? "phone" : "desktop", async () => {
      const page = await browser.newPage({
        viewport: { width: phone ? 390 : 1280, height: 844 },
        hasTouch: phone,
        isMobile: phone,
      });
      await openPage(page, served.url);
      const diff = page.locator("#patch");
      const buttons = diff.locator(".lf-diff-line-comment");
      await expect(buttons).toHaveCount(4);
      const plus = (at: number) =>
        buttons.nth(at).evaluate((button) => {
          const { content, opacity } = getComputedStyle(button, "::before");
          const { width, height } = button.getBoundingClientRect();
          return { content, opacity, width, height };
        });
      const resting = await plus(0);
      if (phone) {
        // A phone's gutter has no room for the mark beside its numbers.
        expect(resting.content).toBe("none");
      } else {
        expect(resting.opacity).toBe("0");
        await diff.locator(".lf-diff-line > [data-line]").first().hover();
        expect(await plus(0)).toEqual({ ...resting, opacity: "1" });
        await diff.locator(".lf-diff-line > [data-line]").nth(1).hover();
        expect((await plus(0)).opacity).toBe("0");
        expect((await plus(1)).opacity).toBe("1");
      }

      const reader = diff.locator("code[data-code]");
      const conversationFits = async () => {
        const port = (await reader.boundingBox())!;
        const box = (await diff.locator("[data-lf-thread-surface]").boundingBox())!;
        expect(box.x).toBeGreaterThanOrEqual(port.x);
        expect(box.x + box.width).toBeLessThanOrEqual(port.x + port.width + 1);
      };
      await buttons.nth(2).click();
      await expect(diff.locator(".lf-response-control")).toBeFocused();
      await conversationFits();
      await reader.evaluate((node) => {
        node.scrollLeft = 200;
      });
      // The pinned numbers take their ground once the scrollport marks its reach.
      await expect(reader).toHaveAttribute("data-lf-more-before", "");
      await conversationFits();
      const pinned = await reader.evaluate((code) => {
        const number = code.querySelector(".lf-diff-line-number")!;
        return {
          scrolled: code.scrollLeft,
          from: number.getBoundingClientRect().left - code.getBoundingClientRect().left,
          ground: getComputedStyle(number).backgroundColor,
        };
      });
      expect(pinned.scrolled).toBeGreaterThan(0);
      expectClose(pinned.from, 0, 0.5);
      expect(pinned.ground).not.toBe("rgba(0, 0, 0, 0)");
      await page.context().close();
    });
  }
});

test("worktrees keep what the reader opened through revisions, a rebuild and a reload", async ({
  page,
  serve,
}) => {
  const patch = escapeHtml(singleLinePatch(["app.py", "tests.py"]));
  const source = leafPage(
    "Review worktrees",
    `<h1>Review worktrees</h1><lf-worktree-diffs id="trees">
<lf-worktree id="drafts" label="retain-drafts" path="/workspace/drafts" status="changed" files="2" additions="2" deletions="2" open>
<p>Keep reply drafts.</p><details id="snapshot"><summary>Snapshot details</summary><p>Taken at noon.</p></details>
<lf-diff id="patch"><pre>${patch}</pre></lf-diff></lf-worktree>
<lf-worktree id="missing" label="missing checkout" path="/workspace/missing" status="unavailable"><p>The checkout could not be read.</p></lf-worktree>
<lf-worktree id="clean" label="clean" path="/workspace/clean" status="clean"><p>No changes.</p></lf-worktree>
</lf-worktree-diffs><lf-worktree-diffs id="empty"></lf-worktree-diffs>
<lf-file-tree id="files" for="patch"></lf-file-tree>`,
  );
  const served = await serve(source, { packages: ["diff", "file-tree"] });
  await openPage(page, served.baseUrl);
  const overview = page.locator("#trees .lf-worktree-overview");
  for (const words of ["3 worktrees", "2 files", "+2", "−2", "1 not counted"])
    await expect(overview).toContainText(words);
  await expect(page.locator("#empty")).toHaveText("No worktrees");

  const row = page.locator("#drafts .lf-worktree-disclosure");
  const summary = row.locator(":scope > summary");
  const missing = page.locator("#missing .lf-worktree-summary");
  const diff = page.locator("#patch");
  const search = diff.getByLabel("Find a file");
  await expect(search).toHaveAttribute("placeholder", "Find…");
  const file = diff.locator("details", {
    has: page.locator(":scope > summary", { hasText: "app.py" }),
  });
  await page.locator("#snapshot > summary").click();
  await search.fill("app.py");
  await file.locator("summary").click();
  const nested = async () => {
    await expect(search).toHaveValue("app.py");
    await expect(file).not.toHaveAttribute("open");
    await expect(page.getByText("Taken at noon.")).toBeVisible();
  };
  await nested();

  // Closing one row leaves its reading inside it, and Tab and Enter open the next on
  // its own.
  await summary.click();
  await expect(search).toBeHidden();
  await page.keyboard.press("Tab");
  await expect(missing).toBeFocused();
  await expect(missing).toContainText("Unavailable");
  await expect(missing).not.toContainText("0 files");
  await page.keyboard.press("Enter");
  await expect(page.getByText("The checkout could not be read.")).toBeVisible();
  await summary.click();
  await nested();
  await page.locator("#clean .lf-worktree-summary").click();

  const revised = source
    .replace("could not be read", "is away for now")
    .replace("Keep reply drafts.", "Keep reply drafts safely.");
  await saveSource(served, page, revised);
  await expect(page.getByText("Keep reply drafts safely.")).toBeVisible();
  await expect(page.getByText("The checkout is away for now.")).toBeVisible();
  await nested();

  // Picking a file opens the worktree around it as well as the file.
  await summary.click();
  await expect(row).not.toHaveAttribute("open");
  await page
    .locator("#files")
    .getByRole("treeitem", { name: /^app\.py,/ })
    .click();
  await expect(row).toHaveAttribute("open", "");
  await expect(file.locator("[data-line]", { hasText: "new" })).toBeVisible();

  // A changed attribute rebuilds the rows, and each keeps the reader's choice: closing
  // one the author opened, and opening one the author closed.
  await summary.click();
  const kept = async () => {
    await expect(row).not.toHaveAttribute("open");
    await expect(page.getByText("The checkout is away for now.")).toBeVisible();
    await expect(page.getByText("No changes.")).toBeVisible();
  };
  await saveSource(
    served,
    page,
    revised.replace('path="/workspace/missing"', 'path="/workspace/gone"'),
  );
  await expect(page.locator("#missing")).toContainText("/workspace/gone");
  await kept();
  await page.reload();
  await waitUntilReady(page);
  await kept();
});

test("a file tree and its diff keep one selection by pointer, key and step, through new data", async ({
  isolatedSession,
  page,
  serve,
}) => {
  const manifest = (first: string, second: string) =>
    patchManifest(
      singleLinePatch(["src/importer.py"], `-old\n+${first}\n`) +
        singleLinePatch(["tests/importer.py"], `-old\n+${second}\n`),
      isolatedSession.env,
    );
  const served = await serve(
    leafPage(
      "Browse patch files",
      '<h1>Review the importer</h1><lf-file-tree id="files" for="patch"></lf-file-tree>' +
        '<lf-diff id="patch" source="change" view="file" collapsed></lf-diff>',
    ),
  );
  await served.setData("change", await manifest("keep_names", "assert keep_names"));
  await openPage(page, served.url);
  const tree = page.locator("#files");
  const row = (at: string) => tree.locator(`[data-item-path="${at}"]`);
  const [first, second] = [row("src/importer.py"), row("tests/importer.py")];
  const folds = page.locator("#patch .lf-diff-fold");
  const shows = async (at: 0 | 1, words: string) => {
    await expect(folds.nth(at)).toBeVisible();
    await expect(folds.nth(1 - at)).toBeHidden();
    await expect(folds.nth(at).locator("pre")).toContainText(words);
    for (const [index, item] of [first, second].entries())
      await expect(item).toHaveAttribute("aria-selected", String(index === at));
  };

  // The selected file opens again once its patch was closed.
  await first.click();
  await folds.first().locator("summary").click();
  await expect(folds.first()).not.toHaveAttribute("open");
  await first.click();
  await expect(folds.first()).toHaveAttribute("open", "");
  await expect(first).toBeFocused();

  // The arrows walk folders and files, and Space and Enter fold a folder as a press does.
  const folder = tree.getByRole("treeitem", { name: "src", exact: true });
  await page.keyboard.press("ArrowLeft");
  await expect(folder).toBeFocused();
  for (const [key, expanded] of [
    ["ArrowLeft", "false"],
    ["ArrowRight", "true"],
    [" ", "false"],
    ["Enter", "true"],
  ] as const) {
    await page.keyboard.press(key);
    await expect(folder).toHaveAttribute("aria-expanded", expanded);
  }
  for (let i = 0; i < 3; i += 1) await page.keyboard.press("ArrowDown");
  await expect(second).toBeFocused();
  await page.keyboard.press("Enter");
  await shows(1, "assert keep_names");
  await folds.nth(1).locator("summary").press("{");
  await shows(0, "keep_names");

  // A step taken while new data is still drawing stands once it has drawn.
  await diffHolds.call("holdDiffs", page);
  await served.setData("change", await manifest("new_names", "assert new_names"));
  await diffHolds.waitFor("holds", page, [1]);
  await folds.first().locator("summary").press("}");
  await diffHolds.call("releaseDiffs", page);
  await shows(1, "assert new_names");

  // New data replaces the tree's files, and data taken away leaves it none.
  await served.setData(
    "change",
    await patchManifest(singleLinePatch(["src/reader.py"]), isolatedSession.env),
  );
  await expect(row("src/reader.py")).toBeVisible();
  await expect(second).toHaveCount(0);
  await runLeaf(["data", "clear", served.pageDir, "change"], isolatedSession.env);
  await expect(tree.getByRole("treeitem")).toHaveCount(0);
});

test(
  "a narrow rename keeps both file names whole before either folder",
  { tag: "@webkit" },
  async ({ page, serve }) => {
    const before = "legacy/worktrunk/skills/worktrunk/reference/original.py";
    const after = "plugins/worktrunk/skills/worktrunk/reference/config.py";
    const patch =
      `diff --git a/${before} b/${after}\nsimilarity index 50%\n` +
      `rename from ${before}\nrename to ${after}\n--- a/${before}\n+++ b/${after}\n` +
      "@@ -1 +1 @@\n-old()\n+new()\n";
    const served = await serve(
      leafPage(
        "Rename allocation",
        `<lf-diff id="patch"><pre>${escapeHtml(patch)}</pre></lf-diff>`,
        { layout: null },
      ),
    );
    await openPage(page, served.url);
    const head = page.locator("#patch .lf-diff-head");
    const read = () =>
      head.evaluate((el) => {
        const path = el.querySelector(".lf-diff-path")!;
        const arrow = path.querySelector(".lf-diff-arrow")!;
        const margins = getComputedStyle(arrow);
        const names = [...path.querySelectorAll(".lf-diff-base")].map((base) => {
          const words = new Range();
          words.selectNodeContents(base);
          const { left, right, width } = base.getBoundingClientRect();
          return { left, right, width, whole: words.getBoundingClientRect().width };
        });
        const { left, right, width } = arrow.getBoundingClientRect();
        return {
          names,
          arrow: { left, right },
          folders: [...path.querySelectorAll(".lf-diff-dir")].map(
            (dir) => dir.getBoundingClientRect().width,
          ),
          fits:
            names.reduce((sum, name) => sum + name.whole, 0) +
              width +
              parseFloat(margins.marginLeft) +
              parseFloat(margins.marginRight) <=
            path.getBoundingClientRect().width,
        };
      });

    const fitted = new Set<boolean>();
    for (const width of [280, 390, 800, 280]) {
      await resized(page, width, 900);
      const { names, arrow, folders, fits } = await read();
      fitted.add(fits);
      for (const name of names)
        expect(name.width).toBeGreaterThan(fits ? name.whole - 0.5 : 0);
      if (!fits) expect(folders.every((folder) => folder === 0)).toBe(true);
      expect(arrow.left).toBeGreaterThan(names[0]!.right);
      expect(names[1]!.left).toBeGreaterThan(arrow.right);
    }
    expect([...fitted], "a width that fits both names and one that doesn't").toEqual([
      false,
      true,
    ]);
  },
);
