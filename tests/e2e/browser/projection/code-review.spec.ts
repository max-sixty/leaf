/** PR review package, diffs, call diffs, and text-document sources: their identities,
 *  navigation, filtering, and drafts kept when a source changes. */
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import type * as Anchors from "../../../in_page/anchors.ts";
import type * as ProjectionCodeReview from "../../../in_page/projection_code_review.ts";
import { openPanelThread, postUserEvent } from "../../harness/actions.ts";
import { expect, test } from "../../harness/fixtures.ts";
import { inPage } from "../../harness/in-page.ts";
import { leafPage, runLeaf } from "../../harness/serve.ts";
import { LEAF_COMMAND, REPO_ROOT } from "../../harness/session.ts";
import {
  openPage,
  panelSettled,
  rendered,
  resized,
  roundTrip,
  select,
  sending,
  told,
  waitUntilReady,
} from "../../harness/waits.ts";
import { consumeBrowserErrors } from "../../harness/watches.ts";
import {
  rootOverflow,
  setData,
  suggestionControl,
  writePageFiles,
  writeText,
} from "./helpers.ts";

test.use({ watchShifts: false });

const anchorsInPage = inPage<typeof Anchors>("tests/in_page/anchors.js");
const codeReviewInPage = inPage<typeof ProjectionCodeReview>(
  "tests/in_page/projection_code_review.js",
);

const [LEAF_EXEC, ...LEAF_PREFIX] = LEAF_COMMAND;

interface CallNode {
  readonly key: string;
  readonly label: string;
  readonly status: string;
  readonly kind: string;
  readonly children: readonly CallNode[];
  readonly file?: string;
  readonly line?: number;
}

interface CallDiffJson {
  readonly mode: string;
  readonly from: string;
  readonly to: string;
  readonly trees: readonly { readonly entry: string; readonly tree: CallNode }[];
  readonly message?: string;
}

interface ReviewWindow extends Window {
  folded?: Promise<void>;
  firstCallsHeight?: number;
}

interface WatchPlaceWindow extends Window {
  lfPlace?: (node: Element) => unknown;
  lfWordsJudged?: () => Promise<void>;
}

function callNode(
  label: string,
  file?: string,
  line?: number,
  options?: {
    readonly status?: string;
    readonly children?: readonly CallNode[];
    readonly kind?: string;
  },
): CallNode {
  return {
    key: label,
    label,
    status: options?.status ?? "same",
    kind: options?.kind ?? "call",
    children: options?.children ?? [],
    ...(file !== undefined ? { file } : {}),
    ...(line !== undefined ? { line } : {}),
  };
}

function callDiff(...roots: readonly CallNode[]): CallDiffJson {
  return {
    mode: "diff",
    from: "main",
    to: "feature",
    trees: roots.map((root) => ({ entry: root.key, tree: root })),
  };
}

function lineKey(filePath: string, side: "old" | "new", words: string): string {
  return JSON.stringify([filePath, side, words]);
}

function newFilePatch(filePath: string, lines: number): string {
  const body = Array.from({ length: lines }, (_, i) => `+line ${i + 1}\n`).join("");
  return (
    `diff --git a/${filePath} b/${filePath}\nnew file mode 100644\n--- /dev/null\n` +
    `+++ b/${filePath}\n@@ -0,0 +1,${lines} @@\n${body}`
  );
}

function patchManifest(patch: string, env: NodeJS.ProcessEnv): unknown {
  const stdout = execFileSync(
    LEAF_EXEC,
    [...LEAF_PREFIX, "package", "run", "diff", "patch_manifest.py"],
    {
      cwd: REPO_ROOT,
      env,
      input: patch,
      encoding: "utf8",
    },
  );
  return JSON.parse(stdout);
}

async function commentId(
  readEvents: () => Promise<{ readonly kind: string; readonly [key: string]: unknown }[]>,
  text: string,
): Promise<string> {
  const match = (await readEvents()).find(
    (event) => event.kind === "comment" && event["text"] === text,
  );
  if (!match || typeof match["id"] !== "string") {
    throw new Error(`no comment matching ${JSON.stringify(text)}`);
  }
  return match["id"];
}

test("page state and browser share accepted decisions and bound source revisions", async ({
  isolatedSession,
  page,
  serve,
}) => {
  const authored = leafPage(
    "construction parity",
    '<h1 id="title">Review</h1>' +
      '<lf-suggestion id="change"><lf-old>Retry twice.</lf-old>' +
      "<lf-new>Retry three times.</lf-new></lf-suggestion>" +
      '<lf-text-document id="current" source="instructions"></lf-text-document>' +
      '<lf-text-document id="reviewed" source="reviewed-instructions" label="Reviewed"></lf-text-document>',
  );
  const served = await serve(authored);
  const reviewedRev = await setData(
    served.pageDir,
    "reviewed-instructions",
    "Reviewed instructions.\n",
    isolatedSession.env,
  );
  await setData(
    served.pageDir,
    "instructions",
    "Earlier instructions.\n",
    isolatedSession.env,
  );
  const currentRev = await setData(
    served.pageDir,
    "instructions",
    "Current instructions.\n",
    isolatedSession.env,
  );

  await openPage(page, served.baseUrl);
  await suggestionControl(page, "change", "accept").click();
  await roundTrip(page);
  await expect(page.locator("#change lf-old")).toBeHidden();
  await expect(page.locator("#change lf-new")).toBeVisible();

  const inspection = JSON.parse(
    await runLeaf(["page", "state", served.pageDir], isolatedSession.env),
  ) as {
    state: readonly { widget: string; verb: string; detail: unknown }[];
    data_bindings: Record<string, { consumers: readonly { widget: string }[] }>;
  };
  const decisions = inspection.state.filter((entry) => entry.widget === "change");
  expect(decisions).toHaveLength(1);
  expect([decisions[0]!.verb, decisions[0]!.detail]).toEqual([
    "decide",
    { outcome: "accept" },
  ]);

  for (const [identity, source, value, rev] of [
    ["current", "instructions", "Current instructions.\n", currentRev],
    ["reviewed", "reviewed-instructions", "Reviewed instructions.\n", reviewedRev],
  ] as const) {
    expect(inspection.data_bindings[source]?.consumers.map((c) => c.widget)).toEqual([
      identity,
    ]);
    const widget = page.locator(`#${identity}`);
    await expect(widget.locator("code")).toHaveText(value);
    const datum = widget.locator("[data-lf-datum]");
    await expect(datum).toHaveAttribute("data-lf-source", source);
    await expect(datum).toHaveAttribute("data-lf-source-revision", rev);
  }
  await expect(page.locator("#reviewed figcaption")).toHaveText("Reviewed");
  await expect(page.locator("#current figcaption")).toHaveText("instructions");

  const movedRev = await setData(
    served.pageDir,
    "instructions",
    "Moved instructions.\n",
    isolatedSession.env,
  );
  await told(page);
  await expect(page.locator("#current code")).toHaveText("Moved instructions.\n");
  for (const [selector, source, text, rev] of [
    ["#current", "instructions", "Moved instructions.\n", movedRev],
    ["#reviewed", "reviewed-instructions", "Reviewed instructions.\n", reviewedRev],
  ] as const) {
    const projection = page.locator(`${selector} [data-lf-datum]`);
    await expect(projection).toHaveAttribute("data-lf-source", source);
    await expect(projection).toHaveAttribute("data-lf-source-revision", rev);
    await expect(projection.locator("code")).toHaveText(text);
  }
});

test("PR review package keeps the author's brief distinct, formatted, and stable through updates", async ({
  isolatedSession,
  page,
  serve,
}) => {
  const themeCss = fs.readFileSync(
    path.join(REPO_ROOT, "examples", "pr-walkthrough.page", "theme.css"),
    "utf8",
  );
  const pageFilesDir = writePageFiles(
    isolatedSession.dir,
    { "theme.css": themeCss },
    "pr-brief",
  );
  const authored = leafPage(
    "pull request brief",
    `
<h1 id="title">Review packet</h1>
<p id="agent-summary">The reviewer found one changed request path.</p>
<lf-pr-brief id="reviewed-pr" source="pr-1842"></lf-pr-brief>
`,
    { head: '<style>@import url("/page/theme.css");</style>' },
  );
  const served = await serve(authored, {
    packages: ["./examples/pr-walkthrough.page"],
    pageFilesDir,
  });

  const record = {
    repository: "acme/leaf",
    number: 1842,
    title: "Preserve request identity through retries",
    author: "mara",
    base: "main",
    head: "retry-ledger",
    revision: "8f3b2cd",
    status: "open",
    description:
      "**Retries** now retain the accepted request id.\n\n" +
      "This keeps receipts attached after a lost response and preserves " +
      "`Vec<T>` exactly; see the [retry notes](https://example.com/retry).\n\n" +
      "> Reviewed against the retry ledger.\n\n" +
      "Unsafe destinations stay words: [script](javascript:alert(1)), " +
      "[inline data](data:text/html,boom), [local file](file:///tmp/secret), " +
      "and [custom handler](editor://open/project).\n\n" +
      '<span id="external-html">Raw HTML stays text.</span>',
    observedAt: "2026-08-30T16:12:00-07:00",
    diff: { files: 4, additions: 86, deletions: 19, commits: 3 },
    checks: { "Browser contract": "running", "Unit suite": "passed" },
  };
  await setData(served.pageDir, "pr-1842", record, isolatedSession.env);
  await openPage(page, served.url);

  const card = page.locator("#reviewed-pr article.pr-brief");
  await expect(card).toHaveAttribute("data-lf-projection", "");
  await expect(card).toHaveAttribute("data-lf-datum", "acme/leaf#1842");
  await expect(card).toContainText("acme/leaf · PR #1842");
  await expect(card).toContainText("Preserve request identity through retries");
  await expect(card).toContainText("Opened by mara");
  await expect(card).toContainText("main → retry-ledger · revision 8f3b2cd");
  await expect(card.locator(".pr-description h4")).toHaveText("Author's description");

  const description = card.locator(".pr-description > div");
  const paragraphs = description.locator(":scope > p");
  expect(await paragraphs.count()).toBeGreaterThanOrEqual(2);
  const firstBox = (await paragraphs.nth(0).boundingBox())!;
  const secondBox = (await paragraphs.nth(1).boundingBox())!;
  expect(secondBox.y).toBeGreaterThan(firstBox.y + firstBox.height);

  const spacing = await card.evaluate((el) => {
    const desc = el.querySelector(".pr-description")!;
    const body = desc.querySelector(":scope > div")!;
    return {
      heading: getComputedStyle(desc.querySelector("h4")!).marginBlockStart,
      checks: getComputedStyle(el.querySelector(".pr-checks")!).marginBlockStart,
      observed: getComputedStyle(el.querySelector(".pr-observed")!).marginBlockStart,
      first: getComputedStyle(body.firstElementChild!).marginBlockStart,
      last: getComputedStyle(body.lastElementChild!).marginBlockEnd,
    };
  });
  expect(spacing).toEqual({
    heading: "0px",
    checks: "0px",
    observed: "0px",
    first: "0px",
    last: "0px",
  });

  await expect(description.locator("strong")).toHaveText("Retries");
  await expect(description.locator("code")).toHaveText("Vec<T>");
  await expect(
    description.getByRole("link", { name: "retry notes" }),
  ).toHaveAttribute("target", "_blank");
  await expect(description.locator("blockquote")).toContainText(
    "Reviewed against the retry ledger.",
  );
  await expect(description).toContainText(
    '<span id="external-html">Raw HTML stays text.</span>',
  );
  await expect(description.locator("#external-html")).toHaveCount(0);
  await expect(
    description.locator(
      'a[href^="javascript:"], a[href^="data:"], a[href^="file:"], a[href^="editor:"]',
    ),
  ).toHaveCount(0);
  await expect(description).toContainText(
    "Unsafe destinations stay words: script, inline data, local file, and custom handler.",
  );
  await expect(card.locator("table.pr-checks")).toHaveCount(1);
  await expect(
    card.locator(".pr-checks th", { hasText: "Browser contract" }),
  ).toHaveJSProperty("scope", "row");
  await expect(
    card.locator(".pr-checks tr", { hasText: "Browser contract" }),
  ).toContainText("running");
  await expect(
    card.locator(".pr-checks tr", { hasText: "Unit suite" }),
  ).toContainText("passed");

  const projectedFace = await card.evaluate((el) => ({
    thAlign: getComputedStyle(el.querySelector("table.pr-checks th")!).textAlign,
    codeBg: getComputedStyle(el.querySelector(".pr-description code")!).backgroundColor,
  }));
  expect(projectedFace.thAlign).toBe("start");
  expect(projectedFace.codeBg).not.toBe("rgba(0, 0, 0, 0)");

  const selected = await description.evaluate((body) => {
    const walker = document.createTreeWalker(body, NodeFilter.SHOW_TEXT);
    const phrase = "accepted request id";
    let text = walker.nextNode() as Text | null;
    while (text && !text.data.includes(phrase)) {
      text = walker.nextNode() as Text | null;
    }
    if (!text) throw new Error(`missing ${phrase}`);
    const start = text.data.indexOf(phrase);
    const range = document.createRange();
    range.setStart(text, start);
    range.setEnd(text, start + phrase.length);
    const selection = getSelection()!;
    selection.removeAllRanges();
    selection.addRange(range);
    Reflect.set(body.closest(".pr-brief")!, "__reviewIdentity", true);
    return selection.toString();
  });
  expect(selected).toBe("accepted request id");

  await setData(
    served.pageDir,
    "pr-1842",
    {
      ...record,
      observedAt: "2026-08-30T16:18:00-07:00",
      diff: { files: 5, additions: 91, deletions: 19, commits: 4 },
      checks: { "Browser contract": "passed", "Unit suite": "passed" },
    },
    isolatedSession.env,
  );
  await told(page);
  await expect(
    card.locator("dt", { hasText: "Files" }).locator("xpath=following-sibling::dd[1]"),
  ).toHaveText("5");
  await expect(
    card.locator(".pr-checks tr", { hasText: "Browser contract" }),
  ).toContainText("passed");
  expect(
    await card.evaluate((el) => Reflect.get(el, "__reviewIdentity") === true),
  ).toBe(true);
  expect(await page.evaluate(() => getSelection()!.toString())).toBe(selected);

  await page
    .locator('.lf-fp-field leaf-text[name="comment"][data-lf-says="selection"]')
    .click();
  await expect(page.locator("#lf-anchored-comment-box-quote")).toContainText(
    `“${selected}”`,
  );
  await expect(page.locator(".lf-response-control")).toBeFocused();

  await resized(page, 390, 900);
  expect(await rootOverflow(page)).toBe(0);
  await page.emulateMedia({ media: "print" });
  await expect(description).toBeVisible();
  await page.emulateMedia({ media: "screen" });
});

test("native CallDiff JSON preserves spaced paths and exact patch destinations", async ({
  isolatedSession,
  page,
  serve,
}) => {
  const capture = JSON.parse(
    fs.readFileSync(
      path.join(REPO_ROOT, "tests", "fixtures", "calldiff-spaces.json"),
      "utf8",
    ),
  ) as CallDiffJson;
  const patch = JSON.parse(
    fs.readFileSync(
      path.join(REPO_ROOT, "tests", "fixtures", "calldiff-spaces.patch.json"),
      "utf8",
    ),
  ) as unknown;

  const served = await serve(
    leafPage(
      "native CallDiff",
      '<h1 id="title">Calls</h1>' +
        '<lf-call-diff id="calls" source="calls-data" for="patch"></lf-call-diff>' +
        '<lf-diff id="patch" source="patch-data" collapsed></lf-diff>',
    ),
    { packages: ["diff"] },
  );
  await setData(served.pageDir, "calls-data", capture, isolatedSession.env);
  await setData(served.pageDir, "patch-data", patch, isolatedSession.env);

  await openPage(page, served.url);
  const widget = page.locator("#calls");
  await expect(widget.locator(".lf-call-summary")).toHaveText(
    "2 call trees · 2 added · 2 removed",
  );
  const paths = capture.trees.map((entry) => entry.tree.file!);
  expect(
    await page.locator("#patch .lf-diff-head .lf-diff-base").allInnerTexts(),
  ).toEqual(paths.map((p) => p.split("/").at(-1)));
  expect(
    await page.locator("#patch .lf-diff-metadata .lf-diff-base").allInnerTexts(),
  ).toEqual(["label name.txt", "label  name.txt"]);
  expect(
    await widget.locator(".lf-call-root-location a").allInnerTexts(),
  ).toEqual(paths.map((p) => `${p}:1`));
  await expect(
    widget.getByRole("button", { name: "Collapse all 2 call trees" }),
  ).toBeVisible();

  for (const tree of capture.trees) {
    for (const node of [tree.tree, ...tree.tree.children]) {
      const filePath = node.file!;
      const lineNum = node.line!;
      const side = node.status === "removed" ? "old" : "new";
      const status = node.status === "same" ? "unchanged" : node.status;
      const selector =
        status === "unchanged"
          ? ".lf-call-root-location a"
          : `.lf-call-line[data-lf-status="${status}"] a`;
      const exactText = `${filePath}:${lineNum}`;
      const escaped = exactText.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
      const link = widget
        .locator(selector)
        .filter({ hasText: new RegExp(`^${escaped}$`) });
      await link.click();
      const lineLabel =
        lineNum === 1 ? "old line 1 · new line 1" : `${side} line ${lineNum}`;
      const target = page.locator(
        `#patch [data-lf-datum-label='${filePath} · ${lineLabel}']`,
      );
      await expect(target).toBeFocused();
      await expect(target).toBeInViewport();
      await expect(page.locator(".lf-live")).toHaveText(
        `Opened ${exactText} in the exact patch`,
      );
    }
  }
});

test("long call names and paths wrap cleanly on a phone without sideways overflow", async ({
  browser,
  isolatedSession,
  serve,
}) => {
  const word = "settlement_ledger_snapshot_exporter_for_every_region";
  const filePath = `services/${word}/adapters/${word}.py`;
  const served = await serve(
    leafPage(
      "long calls",
      '<lf-call-diff id="calls" source="calls-data" for="patch"></lf-call-diff>' +
        '<lf-diff id="patch" source="patch-data"></lf-diff>',
    ),
    { packages: ["diff"] },
  );
  await setData(
    served.pageDir,
    "calls-data",
    {
      mode: "diff",
      from: "main",
      to: "head",
      trees: [
        {
          entry: `${word}(ledger)`,
          tree: {
            key: "root",
            label: `${word}(ledger)`,
            status: "same",
            file: filePath,
            line: 7,
            children: [
              {
                key: "call",
                label: `${word}()`,
                status: "added",
                file: filePath,
                line: 1234567,
                children: [],
              },
            ],
          },
        },
      ],
    },
    isolatedSession.env,
  );
  await setData(served.pageDir, "patch-data", { files: [] }, isolatedSession.env);

  const context = await browser.newContext({ viewport: { width: 390, height: 844 } });
  const page = await context.newPage();
  await openPage(page, served.url);
  const calls = page.locator("#calls");
  await expect(calls.locator(".lf-call-group-summary .lf-call-body")).toHaveText(
    `${word}(ledger)`,
  );
  await expect(calls.locator(".lf-call-location")).toHaveText([
    `${filePath}:7`,
    `${filePath}:1234567`,
  ]);
  expect(
    await calls
      .locator(
        ".lf-call-group-summary .lf-call-body, .lf-call-location, .lf-call-group-body",
      )
      .evaluateAll((els) => els.map((el) => el.scrollWidth - el.clientWidth)),
  ).toEqual([0, 0, 0, 0]);

  const rows = await calls
    .locator(".lf-call-body, .lf-call-location")
    .evaluateAll((els) =>
      els.map((el) => {
        const at = new Range();
        const byRow = new Map<number, string>();
        const texts = document.createTreeWalker(el, NodeFilter.SHOW_TEXT);
        for (let text = texts.nextNode() as Text | null; text; text = texts.nextNode() as Text | null) {
          for (let i = 0; i < text.data.length; i += 1) {
            at.setStart(text, i);
            at.setEnd(text, i + 1);
            const top = Math.round(at.getBoundingClientRect().top);
            byRow.set(top, (byRow.get(top) ?? "") + text.data[i]!);
          }
        }
        return [...byRow.values()];
      }),
    );
  const ends = rows.flatMap((name) =>
    name.slice(0, -1).map((row) => row.trimEnd().at(-1)!),
  );
  expect(ends.length).toBeGreaterThan(0);
  for (const ch of ends) {
    expect(["_", "(", "/"]).toContain(ch);
  }
});

test("call locations link only into lines the patch holds, including compared and inline diffs", async ({
  isolatedSession,
  page,
  serve,
}) => {
  await test.step("source-backed patch updates which call location is a link", async () => {
    const served = await serve(
      leafPage(
        "source navigation",
        '<h1 id="title">Calls</h1>' +
          '<lf-call-diff id="calls" source="calls-data" for="patch"></lf-call-diff>' +
          '<div style="height: 1600px"></div>' +
          '<lf-diff id="patch" source="patch-data" collapsed></lf-diff>',
      ),
      { packages: ["diff"] },
    );
    await setData(
      served.pageDir,
      "patch-data",
      "diff --git a/app.py b/app.py\n--- a/app.py\n+++ b/app.py\n@@ -8 +8 @@\n-before()\n+after()\n",
      isolatedSession.env,
    );
    await setData(
      served.pageDir,
      "calls-data",
      callDiff(
        callNode("outside_patch()", "app.py", 1),
        callNode("after()", "app.py", 8, { status: "added" }),
      ),
      isolatedSession.env,
    );
    await openPage(page, served.url);

    const calls = page.locator("#calls");
    await expect(calls.locator(".lf-call-location:visible")).toHaveText([
      "app.py:1",
      "app.py:8",
    ]);
    await expect(calls.getByRole("link")).toHaveText(["app.py:8"]);
    await calls.getByRole("link").click();
    await expect(
      page.getByRole("button", { name: "Comment on app.py · new line 8" }),
    ).toBeInViewport();

    await setData(
      served.pageDir,
      "patch-data",
      "diff --git a/app.py b/app.py\n--- a/app.py\n+++ b/app.py\n@@ -1 +1 @@\n-outside()\n+outside_patch()\n",
      isolatedSession.env,
    );
    await told(page);
    await expect(calls.getByRole("link")).toHaveText(["app.py:1"]);
  });

  await test.step("compared (before/after) and inline written diffs accept call-diff links", async () => {
    const served = await serve(
      leafPage(
        "inline and compared diffs",
        '<h1 id="title">Calls</h1>' +
          '<lf-call-diff id="calls-compared" source="calls-data" for="patch-compared"></lf-call-diff>' +
          '<lf-diff id="patch-compared" before="old" after="new"></lf-diff>' +
          '<lf-call-diff id="calls-written" source="calls-data" for="patch-written"></lf-call-diff>' +
          '<lf-diff id="patch-written"><pre>\ndiff --git a/app.py b/app.py\n--- a/app.py\n+++ b/app.py\n@@ -1 +1 @@\n-before()\n+after()\n</pre></lf-diff>',
      ),
      { packages: ["diff"] },
    );
    await setData(
      served.pageDir,
      "old",
      { text: "before()\n", name: "app.py" },
      isolatedSession.env,
    );
    await setData(
      served.pageDir,
      "new",
      { text: "after()\n", name: "app.py" },
      isolatedSession.env,
    );
    await setData(
      served.pageDir,
      "calls-data",
      callDiff(callNode("after()", "app.py", 1)),
      isolatedSession.env,
    );
    await openPage(page, served.url);

    for (const id of ["calls-compared", "calls-written"]) {
      await page.locator(`#${id}`).getByRole("link", { name: "app.py:1" }).click();
      await expect(page.locator(".lf-live")).toHaveText(
        "Opened app.py:1 in the exact patch",
      );
    }
  });
});

test("comments on undrawn, separated, and restored diff lines resolve accurately", async ({
  isolatedSession,
  page,
  serve,
}) => {
  await test.step("undrawn collapsed diff line stands on file head and marks outdated on rewrite", async () => {
    const served = await serve(
      leafPage(
        "undrawn lines",
        '<h1 id="title">Patch</h1><lf-diff id="patch" source="patch-data" collapsed></lf-diff>',
      ),
      { packages: ["diff"] },
    );
    const patch =
      "diff --git a/app.py b/app.py\n--- a/app.py\n+++ b/app.py\n" +
      "@@ -5,4 +8,4 @@\n shifted()\n-removed()\n+added()\n next()\n last()\n";
    await setData(served.pageDir, "patch-data", patch, isolatedSession.env);
    await openPage(page, served.url);

    const head = '["app.py","file"]';
    await expect(page.locator(`#patch [data-lf-datum='${head}']`)).toBeVisible();
    const placed = async (key: string) => {
      const at = await anchorsInPage.call("resolved", page, {
        element: "patch",
        datum: key,
        source: "patch-data",
      });
      return at && { status: at.status, on: at.element === "patch" ? "diff" : at.datum };
    };

    const line = lineKey("app.py", "new", "added()");
    await expect(page.locator(`#patch [data-lf-datum='${line}']`)).toHaveCount(0);
    expect(await placed(line)).toEqual({ status: "fallback", on: head });
    expect(await placed(head)).toEqual({ status: "exact", on: head });
    expect(await placed(lineKey("other.py", "new", "added()"))).toEqual({
      status: "outdated",
      on: "diff",
    });

    await setData(
      served.pageDir,
      "patch-data",
      patch.replace("+added()", "+rewritten()"),
      isolatedSession.env,
    );
    await told(page);
    expect(await placed(line)).toEqual({ status: "outdated", on: head });
    expect(await placed(head)).toEqual({ status: "exact", on: head });
  });

  await test.step("removed line put back moves comment to file head whether near or hidden in context", async () => {
    const served = await serve(
      leafPage(
        "restored line",
        '<h1 id="title">Patch</h1><lf-diff id="patch" source="patch-data"></lf-diff>',
      ),
      { packages: ["diff"] },
    );
    const before = Array.from({ length: 40 }, (_, i) => `line ${i + 1}`);
    const beforeText = `${before.join("\n")}\n`;
    const makeManifest = (hunk: string) => ({
      files: [
        {
          path: "app.py",
          patch: `diff --git a/app.py b/app.py\n--- a/app.py\n+++ b/app.py\n${hunk}`,
          before: beforeText,
        },
      ],
    });

    await setData(
      served.pageDir,
      "patch-data",
      makeManifest(
        "@@ -2,7 +2,6 @@\n line 2\n line 3\n line 4\n-line 5\n line 6\n line 7\n line 8\n",
      ),
      isolatedSession.env,
    );
    await openPage(page, served.url);
    const anchor = {
      element: "patch",
      datum: lineKey("app.py", "old", "line 5"),
      source: "patch-data",
    };
    expect((await anchorsInPage.call("resolved", page, anchor))?.status).toBe("exact");

    for (const [near, hunk] of [
      [
        6,
        "@@ -4,7 +4,7 @@\n line 4\n line 5\n line 6\n-line 7\n+changed 6\n line 8\n line 9\n line 10\n",
      ],
      [
        35,
        "@@ -33,7 +33,7 @@\n line 33\n line 34\n line 35\n-line 36\n+changed 35\n line 37\n line 38\n line 39\n",
      ],
    ] as const) {
      await setData(
        served.pageDir,
        "patch-data",
        makeManifest(hunk),
        isolatedSession.env,
      );
      await expect(page.locator("#patch")).toContainText(`changed ${near}`);
      const at = await anchorsInPage.call("resolved", page, anchor);
      expect([at?.status, at?.datum]).toEqual(["outdated", '["app.py","file"]']);
    }
  });
});

test("diff coordinates separate durable identity from source navigation and overlapping hunks", async ({
  isolatedSession,
  page,
  serve,
}) => {
  const served = await serve(
    leafPage(
      "source coordinates",
      '<h1 id="title">Call locations</h1>' +
        '<lf-call-diff id="calls" source="calls-data" for="patch"></lf-call-diff>' +
        '<lf-diff id="patch" source="patch-data"></lf-diff>',
    ),
    { packages: ["diff"] },
  );
  await setData(
    served.pageDir,
    "patch-data",
    "diff --git a/app.py b/app.py\n--- a/app.py\n+++ b/app.py\n" +
      "@@ -5,4 +8,4 @@\n shifted()\n-removed()\n+added()\n next()\n last()\n",
    isolatedSession.env,
  );
  await setData(
    served.pageDir,
    "calls-data",
    callDiff(
      callNode("shifted()", "app.py", 8),
      callNode("absent_new()", "app.py", 6),
      callNode("removed()", "app.py", 6, { status: "removed" }),
      callNode("added()", "app.py", 9, { status: "added" }),
      callNode("last()", "app.py", 11),
    ),
    isolatedSession.env,
  );
  await openPage(page, served.url);

  const resolved = async (key: readonly unknown[]) => {
    const at = await anchorsInPage.call("resolved", page, {
      element: "patch",
      datum: JSON.stringify(key),
    });
    return at?.datum ?? null;
  };

  const head = '["app.py","file"]';
  expect(await resolved(["app.py", "new", "absent()"])).toBe(head);
  expect(await resolved(["app.py", "new", "last()"])).toBe(
    lineKey("app.py", "new", "last()"),
  );
  expect(await resolved(["app.py", "old", "last()"])).toBe(head);
  expect(await resolved(["app.py", "file", "extra"])).toBeNull();

  const links = page.locator("#calls .lf-call-location:visible");
  const expectedLines = [
    "old line 5 · new line 8",
    null,
    "old line 6",
    "new line 9",
    "old line 8 · new line 11",
  ] as const;
  for (let i = 0; i < expectedLines.length; i += 1) {
    const link = links.nth(i);
    const line = expectedLines[i];
    if (line === null) {
      await expect(link.and(page.getByRole("link"))).toHaveCount(0);
      continue;
    }
    const location = await link.innerText();
    await link.click();
    const target = page.locator(`#patch [data-lf-datum-label='app.py · ${line}']`);
    await expect(target).toBeFocused();
    await expect(target).toBeInViewport();
    await expect(page.locator(".lf-live")).toHaveText(
      `Opened ${location} in the exact patch`,
    );
  }

  const keys = [
    lineKey("app.py", "old", "removed()"),
    lineKey("app.py", "new", "added()"),
  ];
  for (const key of keys) {
    await postUserEvent(served.baseUrl, {
      kind: "comment",
      revision: 1,
      text: "About this line",
      anchor: { element: "patch", datum: key },
    });
  }
  await told(page);
  const notes = page.locator(".lf-mark-note");
  await expect(notes).toHaveCount(2);
  const names = await notes.evaluateAll((els) =>
    els.map((el) => el.getAttribute("aria-label") ?? ""),
  );
  expect(names.some((n) => n.includes("old line 6") && n.includes("app.py"))).toBe(true);
  expect(names.some((n) => n.includes("new line 9") && n.includes("app.py"))).toBe(true);
  for (const key of keys) {
    expect(
      await page
        .locator(`#patch [data-lf-datum='${key}']`)
        .evaluate((line) =>
          (
            (line as Element & { ariaDetailsElements?: Element[] | null })
              .ariaDetailsElements ?? []
          ).some((note) => note.matches(".lf-mark-note")),
        ),
    ).toBe(true);
  }

  await setData(
    served.pageDir,
    "patch-data",
    "diff --git a/app.py b/app.py\n--- a/app.py\n+++ b/app.py\n" +
      "@@ -5 +8 @@\n same()\n@@ -5 +20 @@\n same()\n",
    isolatedSession.env,
  );
  await setData(
    served.pageDir,
    "calls-data",
    callDiff(callNode("same()", "app.py", 5, { status: "removed" })),
    isolatedSession.env,
  );
  await told(page);
  await expect(links).toHaveCount(1);
  await expect(page.locator("#calls").getByRole("link")).toHaveCount(0);
  expect(await resolved(["app.py", "source", "old", 5])).toBe(head);
  expect(await resolved(["app.py", "new", "same()"])).toBe(head);
});

test("comment spanning two diff lines anchors both lines, places its outlet below the end line, and tracks data changes", async ({
  isolatedSession,
  page,
  serve,
}) => {
  const served = await serve(
    leafPage(
      "cross-line comment",
      '<h1 id="title">Wording</h1><lf-diff id="patch" source="patch-data"></lf-diff>',
    ),
    { packages: ["diff"] },
  );
  const wrapped = [
    "Instructions must reach a reader who has only",
    "that text and the files it points to.",
  ] as const;

  const show = (lines: readonly string[]) =>
    setData(
      served.pageDir,
      "patch-data",
      "diff --git a/AGENTS.md b/AGENTS.md\n--- a/AGENTS.md\n+++ b/AGENTS.md\n" +
        `@@ -10,2 +10,${lines.length + 1} @@\n Text in the tree says what holds now.\n` +
        `-Old wording.\n${lines.map((l) => `+${l}\n`).join("")}`,
      isolatedSession.env,
    );

  await show(wrapped);
  await openPage(page, served.url);

  const first = lineKey("AGENTS.md", "new", wrapped[0]);
  const last = lineKey("AGENTS.md", "new", wrapped[1]);
  const [start, end] = await page.locator("#patch").evaluate(
    (diff, [k1, k2]: [string, string]): [[number, number], [number, number]] => {
      const point = (key: string, word: string, after: number): [number, number] => {
        const text = diff.querySelector(`[data-lf-datum='${key}']`)!;
        const walk = document.createTreeWalker(text, NodeFilter.SHOW_TEXT);
        for (let node = walk.nextNode() as Text | null; node; node = walk.nextNode() as Text | null) {
          const at = node.data.indexOf(word);
          if (at < 0) continue;
          const range = document.createRange();
          range.setStart(node, at + after * word.length);
          const box = range.getBoundingClientRect();
          return [box.left + 1 - after * 2, box.top + box.height / 2];
        }
        throw new Error(`word ${word} not found`);
      };
      return [point(k1, "reach", 0), point(k2, "it points to.", 1)];
    },
    [first, last] as [string, string],
  );

  await select(page, start, end);
  await page.keyboard.press("c");
  const draft = page.locator(".lf-response-control");
  await writeText(draft, "Too obvious?");
  await sending(page, "the comment across two lines", () =>
    draft.press("ControlOrMeta+Enter"),
  );

  const comment = (await served.readEvents()).find((e) => e.kind === "comment")!;
  const anchor = comment["anchor"] as Record<string, unknown>;
  const words = "reach a reader who has only that text and the files it points to.";
  expect({
    element: anchor["element"],
    from: anchor["from"],
    datum: anchor["datum"],
    quote: anchor["quote"],
  }).toEqual({ element: "patch", from: first, datum: last, quote: words });

  await page.waitForFunction(() => (CSS.highlights.get("lf-mark")?.size ?? 0) > 0);
  expect(
    await page.evaluate(() => [...CSS.highlights.get("lf-mark")!].map(String)),
  ).toEqual([
    "reach a reader who has only",
    "that text and the files it points to.",
  ]);

  const outlet = page.locator(
    `#patch .lf-diff-thread-outlet[data-lf-thread-datum='${last}']`,
  );
  await expect(outlet).toBeVisible();
  const lineBox = (await page.locator(`#patch [data-lf-datum='${last}']`).boundingBox())!;
  const outletBox = (await outlet.boundingBox())!;
  expect(outletBox.y).toBeGreaterThanOrEqual(lineBox.y + lineBox.height - 1);

  const status = (
    await openPanelThread(page, String(comment["id"]))
  ).locator(".lf-anchor-status");
  await expect(status).toHaveCount(0);

  for (const changed of [
    ["Guidance must reach a reader who has only", wrapped[1]],
    [wrapped[0], "the words of", wrapped[1]],
  ]) {
    await show(changed);
    await expect(status).toHaveText("Earlier data");
    const at = await anchorsInPage.call(
      "resolved",
      page,
      anchor as Parameters<typeof Anchors.resolved>[0],
    );
    expect([at?.status, at?.datum]).toEqual(["outdated", last]);
    await show(wrapped);
    await expect(status).toHaveCount(0);
  }
});

test("call diff source paths do not alias durable rename or copy coordinates", async ({
  isolatedSession,
  page,
  serve,
}) => {
  const served = await serve(
    leafPage(
      "renamed source paths",
      '<h1 id="title">Renamed calls</h1>' +
        '<lf-call-diff id="calls" source="calls-data" for="patch"></lf-call-diff>' +
        '<lf-diff id="patch" source="patch-data" collapsed></lf-diff>',
    ),
    { packages: ["diff"] },
  );

  let patch = "";
  for (const [prev, curr] of [
    ["a.py", "b.py"],
    ["b.py", "c.py"],
  ] as const) {
    patch +=
      `diff --git a/${prev} b/${curr}\nsimilarity index 50%\nrename from ${prev}\nrename to ${curr}\n` +
      `--- a/${prev}\n+++ b/${curr}\n@@ -1,2 +1,2 @@\n context()\n-removed_${prev[0]}()\n+added_${curr[0]}()\n`;
  }
  patch +=
    "diff --git a/a.py b/a.py\nnew file mode 100644\n--- /dev/null\n+++ b/a.py\n@@ -0,0 +1 @@\n+new_a()\n";

  await setData(
    served.pageDir,
    "patch-data",
    patchManifest(patch, isolatedSession.env),
    isolatedSession.env,
  );
  await setData(
    served.pageDir,
    "calls-data",
    callDiff(
      callNode("removed_b()", "b.py", 2, { status: "removed" }),
      callNode("removed_a()", "a.py", 2, { status: "removed" }),
      callNode("new_a()", "a.py", 1, { status: "added" }),
      callNode("added_b()", "b.py", 2, { status: "added" }),
    ),
    isolatedSession.env,
  );
  await openPage(page, served.url);

  await expect(page.locator("#patch .lf-diff-head").nth(0)).toContainText("a.py → b.py");
  await expect(page.locator("#patch .lf-diff-head").nth(1)).toContainText("b.py → c.py");

  const links = page.locator("#calls .lf-call-location:visible");
  const expectedKeys = [
    lineKey("c.py", "old", "removed_b()"),
    lineKey("b.py", "old", "removed_a()"),
    lineKey("a.py", "new", "new_a()"),
    lineKey("b.py", "new", "added_b()"),
  ];
  for (let i = 0; i < expectedKeys.length; i += 1) {
    const key = expectedKeys[i]!;
    await links.nth(i).click();
    const line = page.locator(`#patch [data-lf-datum='${key}']`);
    await expect(line).toBeFocused();
    await expect(line).toBeInViewport();
    await page.keyboard.press("c");
    await expect(page.locator("#lf-anchored-comment-box-quote")).toContainText(
      (JSON.parse(key) as string[])[0]!,
    );
    await expect(page.locator(".lf-response-control")).toBeFocused();
    await page.keyboard.press("Escape");
  }

  const standsOn = async (key: readonly unknown[]) => {
    const at = await anchorsInPage.call("resolved", page, {
      element: "patch",
      datum: JSON.stringify(key),
    });
    expect(at).not.toBeNull();
    return at!;
  };
  expect((await standsOn(["b.py", "old", "removed_a()"])).words).toBe("removed_a()");

  const header = page.locator("#patch .lf-diff-head").nth(1);
  await header.evaluate((node) => {
    (node as HTMLElement).dataset["identityProbe"] = "held";
    (node as HTMLElement).focus();
  });
  const statBefore = (await header.locator(".lf-diff-stat").boundingBox())!;

  const longPreimage = patch
    .replace("a/b.py b/c.py", "a/legacy/very/long/original.py b/c.py")
    .replace("rename from b.py", "rename from legacy/very/long/original.py")
    .replace("--- a/b.py", "--- a/legacy/very/long/original.py");
  await setData(
    served.pageDir,
    "patch-data",
    patchManifest(longPreimage, isolatedSession.env),
    isolatedSession.env,
  );
  await told(page);
  await expect(header).toContainText("legacy/very/long/original.py → c.py");
  const statLong = (await header.locator(".lf-diff-stat").boundingBox())!;
  expect(Math.abs(statLong.x - statBefore.x)).toBeLessThanOrEqual(0.5);
  expect(Math.abs(statLong.y - statBefore.y)).toBeLessThanOrEqual(0.5);

  const ambiguous = patch
    .replace("a/b.py b/c.py", "a/a.py b/c.py")
    .replace("rename from b.py", "rename from a.py")
    .replace("--- a/b.py", "--- a/a.py");
  await setData(
    served.pageDir,
    "patch-data",
    patchManifest(ambiguous, isolatedSession.env),
    isolatedSession.env,
  );
  await told(page);
  await expect(header).toContainText("a.py → c.py");
  await expect(header).toHaveAttribute("data-identity-probe", "held");
  await expect(header).toBeFocused();
  const statAfter = (await header.locator(".lf-diff-stat").boundingBox())!;
  expect(Math.abs(statAfter.x - statBefore.x)).toBeLessThanOrEqual(0.5);
  expect(Math.abs(statAfter.y - statBefore.y)).toBeLessThanOrEqual(0.5);

  const removed = page.locator("#calls").getByRole("link", { name: "a.py:2", exact: true });
  await expect(links.nth(1)).toHaveText("a.py:2");
  await expect(removed).toHaveCount(0);
  expect((await standsOn(["a.py", "source", "old", 2])).element).toBe("patch");
  expect((await standsOn(["c.py", "old", "removed_b()"])).words).toBe("removed_b()");

  const copied = (dest: string) =>
    `diff --git a/a.py b/${dest}\nsimilarity index 50%\ncopy from a.py\ncopy to ${dest}\n` +
    `--- a/a.py\n+++ b/${dest}\n@@ -1,2 +1,2 @@\n context()\n-removed_a()\n+copied_${dest[0]}()\n`;
  const original =
    "diff --git a/a.py b/a.py\n--- a/a.py\n+++ b/a.py\n@@ -1,2 +1,2 @@\n context()\n-removed_a()\n+changed_a()\n";

  for (const copyPatch of [
    original + copied("b.py"),
    copied("b.py") + copied("c.py"),
  ]) {
    await setData(
      served.pageDir,
      "patch-data",
      patchManifest(copyPatch, isolatedSession.env),
      isolatedSession.env,
    );
    await told(page);
    await expect(removed).toHaveCount(0);
    expect((await standsOn(["a.py", "source", "old", 2])).element).toBe("patch");
    expect((await standsOn(["b.py", "old", "removed_a()"])).words).toBe("removed_a()");
    await page.getByRole("button", { name: "Comment on b.py", exact: true }).click();
    await expect(page.locator("#lf-anchored-comment-box-quote")).toContainText(
      "§ b.py · file",
    );
    await page.keyboard.press("Escape");
  }

  await setData(
    served.pageDir,
    "patch-data",
    patchManifest(copied("b.py"), isolatedSession.env),
    isolatedSession.env,
  );
  await told(page);
  await links.nth(1).click();
  await expect(
    page.locator("#patch [data-lf-datum-label='b.py · old line 2']"),
  ).toBeFocused();
});

test.describe("shift-watched call-diff fold persistence", () => {
  test.use({ watchShifts: true });

  test("call-diff roots closed by the reader stay closed before first paint on reload", async ({
    isolatedSession,
    page,
    serve,
  }) => {
    const served = await serve(
      leafPage(
        "call diff folds",
        '<h1 id="title">Request call change</h1>' +
          '<lf-call-diff id="kept-calls" source="kept-call-diff" for="patch"></lf-call-diff>' +
          '<lf-diff id="patch" source="review-patch"></lf-diff>',
      ),
      { packages: ["diff"] },
    );
    await setData(
      served.pageDir,
      "kept-call-diff",
      callDiff(
        callNode("first()", "app.py", 1, {
          children: [callNode("one()", "app.py", 2)],
        }),
        callNode("second()", "app.py", 10),
      ),
      isolatedSession.env,
    );
    await openPage(page, served.url);
    const groups = page.locator("#kept-calls .lf-call-group");
    await expect(groups).toHaveCount(2);

    const fold = async (group: ReturnType<typeof groups.first>) => {
      await group.evaluate((g) => {
        (window as ReviewWindow).folded = new Promise<void>((resolve) =>
          g.addEventListener("toggle", () => setTimeout(resolve), { once: true }),
        );
      });
      await group.locator(":scope > summary").click();
      await page.evaluate(() => (window as ReviewWindow).folded);
    };

    await page.addInitScript(() => {
      new MutationObserver(() => {
        for (const group of document.querySelectorAll(".lf-call-group")) {
          getComputedStyle(group).display;
        }
      }).observe(document, { childList: true, subtree: true });
      const firstFrame = () => {
        const calls = document.getElementById("kept-calls");
        if (calls?.querySelector(".lf-call-group")) {
          (window as ReviewWindow).firstCallsHeight =
            calls.getBoundingClientRect().height;
        } else {
          requestAnimationFrame(firstFrame);
        }
      };
      requestAnimationFrame(firstFrame);
    });

    await fold(groups.first());
    await expect(groups.first()).not.toHaveAttribute("open", "");
    await page.reload();
    await waitUntilReady(page);
    await expect(groups).toHaveCount(2);
    await expect(groups.first()).not.toHaveAttribute("open", "");
    await expect(groups.nth(1)).toHaveAttribute("open", "");
    expect(
      await page.evaluate(() => (window as ReviewWindow).firstCallsHeight),
    ).toBe(
      await page
        .locator("#kept-calls")
        .evaluate((el) => el.getBoundingClientRect().height),
    );

    await fold(groups.first());
    await expect(groups.first()).toHaveAttribute("open", "");
    await page.reload();
    await waitUntilReady(page);
    await expect(groups.first()).toHaveAttribute("open", "");
  });
});

test("returning closed call-diff root stays closed unless the user's focused row moves into it", async ({
  isolatedSession,
  page,
  serve,
}) => {
  const served = await serve(
    leafPage(
      "call diff returns",
      '<h1 id="title">Request call change</h1>' +
        '<lf-call-diff id="returning-calls" source="returning-call-diff" for="patch"></lf-call-diff>' +
        '<lf-diff id="patch" source="review-patch"></lf-diff>',
    ),
    { packages: ["diff"] },
  );
  await setData(
    served.pageDir,
    "review-patch",
    newFilePatch("utils.py", 3),
    isolatedSession.env,
  );
  const first = callNode("work()", "app.py", 1);
  const second = callNode("work()", "app.py", 20);
  const helper = callNode("helper()", "utils.py", 2);
  const other = callNode("other()", "utils.py", 3);

  const capture = (...roots: readonly CallNode[]) =>
    setData(
      served.pageDir,
      "returning-call-diff",
      callDiff(...roots),
      isolatedSession.env,
    );

  await capture({ ...first, children: [helper] }, { ...second, children: [other] });
  await openPage(page, served.url);
  const widget = page.locator("#returning-calls");
  const groups = widget.locator(".lf-call-group");
  await expect(groups).toHaveCount(2);

  await groups.nth(1).evaluate((group) => {
    (window as ReviewWindow).folded = new Promise<void>((resolve) =>
      group.addEventListener("toggle", () => setTimeout(resolve), { once: true }),
    );
  });
  await groups.nth(1).locator(":scope > summary").click();
  await page.evaluate(() => (window as ReviewWindow).folded);

  await capture(
    { ...first, children: [helper] },
    { ...second, children: [other, helper] },
  );
  await told(page);
  await expect(groups.nth(1).locator(".lf-call-group-body .lf-call-line")).toHaveCount(
    2,
  );
  await expect(groups.nth(1).locator(":scope > summary")).toBeFocused();
  await expect(groups.nth(1)).not.toHaveAttribute("open", "");

  await capture({ ...first, children: [helper] });
  await told(page);
  await expect(groups).toHaveCount(1);

  await capture({ ...first, children: [helper] }, { ...second, children: [other] });
  await told(page);
  await expect(groups).toHaveCount(2);
  await expect(groups.nth(1)).not.toHaveAttribute("open", "");

  await capture({ ...first, children: [helper] });
  await told(page);
  await expect(groups).toHaveCount(1);
  const location = widget.locator(".lf-call-location", { hasText: "utils.py:2" });
  await location.focus();

  await capture(first, { ...second, children: [helper] });
  await told(page);
  await expect(groups).toHaveCount(2);
  await expect(groups.nth(1)).toHaveAttribute("open", "");
  await expect(location).toBeVisible();
  await expect(location).toBeFocused();
});

test("call diff keeps focus across reorders and root transfers, and falls back removed call comments", async ({
  isolatedSession,
  page,
  serve,
}) => {
  const served = await serve(
    leafPage(
      "call diff order",
      '<h1 id="title">Request call change</h1>' +
        '<lf-call-diff id="request-calls" source="request-call-diff" for="patch"></lf-call-diff>' +
        '<lf-diff id="patch" source="review-patch"></lf-diff>',
    ),
    { packages: ["diff"] },
  );
  await setData(
    served.pageDir,
    "review-patch",
    newFilePatch("gateway/limits.py", 22) +
      newFilePatch("utils.py", 3) +
      newFilePatch("app.py", 10),
    isolatedSession.env,
  );
  const first = callNode("Limiter.first(self)", "gateway/limits.py", 10, {
    children: [callNode("one()", "gateway/limits.py", 11, { status: "added" })],
  });
  const calls = [
    callNode("two()", "gateway/limits.py", 21, { status: "added" }),
    callNode("three()", "gateway/limits.py", 22, { status: "added" }),
  ];
  const second = callNode("Limiter.second(self)", "gateway/limits.py", 20);

  const capture = (...roots: readonly CallNode[]) =>
    setData(
      served.pageDir,
      "request-call-diff",
      callDiff(...roots),
      isolatedSession.env,
    );

  await capture(first, { ...second, children: calls });
  await openPage(page, served.url);
  const widget = page.locator("#request-calls");
  const groups = widget.locator(".lf-call-group");
  await expect(groups).toHaveCount(2);

  const root = widget.locator(".lf-call-location", { hasText: "gateway/limits.py:20" });
  await root.focus();
  await capture({ ...second, children: calls }, first);
  await told(page);
  await expect(groups.first().locator(".lf-call-group-summary .lf-call-body")).toHaveText(
    "Limiter.second(self)",
  );
  await expect(root).toBeFocused();

  const row = widget.locator(".lf-call-location", { hasText: "gateway/limits.py:22" });
  await row.focus();
  await capture({ ...second, children: [...calls].reverse() }, first);
  await told(page);
  await expect(
    groups.first().locator(".lf-call-group-body .lf-call-body").first(),
  ).toHaveText("├─ three()");
  await expect(row).toBeFocused();

  const firstWork = callNode("work()", "app.py", 1);
  const secondWork = callNode("work()", "app.py", 20);
  const thirdWork = callNode("work()", "app.py", 60);
  const unfocused = callNode("other_helper()", "utils.py", 3);
  const shared = callNode("helper()", "utils.py", 2);
  await capture(
    { ...firstWork, children: [unfocused, shared] },
    secondWork,
    thirdWork,
  );
  await told(page);
  await expect(groups).toHaveCount(3);
  for (const group of [groups.nth(1), groups.nth(2)]) {
    await group.locator(":scope > summary").click();
    await expect(group).not.toHaveAttribute("open", "");
  }
  const location = widget.locator(".lf-call-location", { hasText: "utils.py:2" });
  await location.focus();

  for (const [destination, roots] of [
    [
      "app.py:20",
      [
        firstWork,
        { ...secondWork, children: [shared] },
        { ...thirdWork, children: [unfocused] },
      ],
    ],
    [
      "app.py:40",
      [
        callNode("work()", "app.py", 30),
        callNode("work()", "app.py", 40, { children: [shared] }),
        { ...thirdWork, children: [unfocused] },
      ],
    ],
  ] as const) {
    await capture(...roots);
    await told(page);
    await expect(
      location
        .locator("xpath=ancestor::details/preceding-sibling::*[1]")
        .locator(".lf-call-location"),
    ).toHaveText(destination);
    await expect(location).toBeFocused();
    await expect(groups.last()).not.toHaveAttribute("open", "");
  }

  await page.keyboard.press("c");
  const draft = page.locator(".lf-response-control");
  await writeText(draft, "Keep this helper");
  await sending(page, "the call comment", () => draft.press("ControlOrMeta+Enter"));
  const helperId = await commentId(() => served.readEvents(), "Keep this helper");
  await expect(
    (await openPanelThread(page, helperId)).locator(".lf-anchor-status"),
  ).toHaveCount(0);
  const helperAnchor = (await served.readEvents()).find((e) => e["id"] === helperId)![
    "anchor"
  ] as Parameters<typeof Anchors.resolved>[0];

  await capture(
    callNode("work()", "app.py", 31),
    callNode("work()", "app.py", 41, { children: [{ ...shared, line: 9 }] }),
    { ...thirdWork, line: 61, children: [{ ...unfocused, line: 10 }] },
  );
  await told(page);
  expect((await anchorsInPage.call("resolved", page, helperAnchor))?.status).toBe(
    "fallback",
  );

  await page.locator(".lf-fp-close").click();
  await panelSettled(page, false);
  const log = callNode("log()", "app.py", 10);
  await capture(
    callNode("run()", "app.py", 1, {
      children: [log, callNode("save()", "app.py", 15), { ...log, line: 20 }],
    }),
  );
  await told(page);
  await widget.locator(".lf-call-location", { hasText: "app.py:10" }).focus();
  await page.keyboard.press("c");
  await writeText(draft, "Remove this log");
  await sending(page, "the duplicate call comment", () =>
    draft.press("ControlOrMeta+Enter"),
  );
  await capture(
    callNode("run()", "app.py", 1, {
      children: [
        { ...log, status: "removed" },
        callNode("save()", "app.py", 14),
        { ...log, line: 19 },
      ],
    }),
  );
  await told(page);
  const removedId = await commentId(() => served.readEvents(), "Remove this log");
  const removedAnchor = (await served.readEvents()).find((e) => e["id"] === removedId)![
    "anchor"
  ] as Parameters<typeof Anchors.resolved>[0];
  expect((await anchorsInPage.call("resolved", page, removedAnchor))?.status).toBe(
    "fallback",
  );
});

for (const quoteAnchor of [true, false]) {
  test(`source replacement preserves focused draft and original anchor (${quoteAnchor ? "passage" : "whole-datum"})`, async ({
    isolatedSession,
    page,
    serve,
  }) => {
    const served = await serve(
      leafPage(
        "source comment draft",
        '<div><h1 id="title">Review</h1><lf-text-document id="source" source="document"></lf-text-document></div>',
        { layout: null },
      ),
    );
    const originalRevision = await setData(
      served.pageDir,
      "document",
      "Original source words.",
      isolatedSession.env,
    );
    await openPage(page, served.url);
    await resized(page, 1024, 900);

    if (quoteAnchor) {
      const words = await page
        .locator("#source .lf-text-document-run > *")
        .evaluate((row) => {
          const range = document.createRange();
          range.selectNodeContents(row);
          const rect = range.getBoundingClientRect();
          return {
            left: rect.left,
            right: rect.right,
            top: rect.top,
            height: rect.height,
          };
        });
      const y = words.top + words.height / 2;
      await select(page, [words.left + 1, y], [words.right - 1, y]);
    } else {
      await page.locator("#source [data-lf-datum]").click({ modifiers: ["Alt"] });
    }

    const quote = page.locator("#lf-anchored-comment-box-quote");
    await expect(quote).toContainText(
      quoteAnchor ? "Original source words." : "§ text document",
    );
    const draft = page.locator(".lf-response-control");
    await writeText(draft, "Keep this comment about the original source.");
    await expect(draft).toBeFocused();
    expect(
      await page.evaluate(
        () =>
          (CSS.highlights.get("lf-pending")?.size ?? 0) +
          document.querySelectorAll(
            "#source[data-lf-mark~=pending], #source [data-lf-mark~=pending]",
          ).length,
      ),
    ).toBeGreaterThan(0);
    const originalBar = (await page
      .locator(".lf-anchored-comment-box")
      .boundingBox())!;

    await setData(
      served.pageDir,
      "document",
      "Replacement source words.",
      isolatedSession.env,
    );
    await told(page);
    await expect(page.locator("#source code")).toHaveText("Replacement source words.");
    await expect(draft).toBeFocused();
    await expect(draft).toHaveJSProperty(
      "value",
      "Keep this comment about the original source.",
    );
    await expect(quote).toContainText(
      quoteAnchor ? "“Original source words.”" : "§ text document",
    );
    expect(await page.evaluate(() => CSS.highlights.get("lf-pending")?.size ?? 0)).toBe(
      0,
    );
    await expect(
      page.locator("#source[data-lf-mark~=pending], #source [data-lf-mark~=pending]"),
    ).toHaveCount(quoteAnchor ? 0 : 1);

    const bar = page.locator(".lf-anchored-comment-box");
    await expect(bar).toHaveAttribute("data-lf-placement", /(top|bottom)-start/);
    await rendered(page);
    const before = (await bar.boundingBox())!;
    const datum = (await page.locator("#source [data-lf-datum]").boundingBox())!;
    expect(Math.abs(before.x - originalBar.x)).toBeLessThanOrEqual(1);

    await sending(page, "the draft about the replaced source", () =>
      draft.press("ControlOrMeta+Enter"),
    );
    const comment = (await served.readEvents()).find((e) => e.kind === "comment")!;
    const expectedAnchor: Record<string, unknown> = {
      element: "source",
      datum: "document",
      source: "document",
      source_revision: originalRevision,
      identity: "document",
      ...(quoteAnchor
        ? { quote: "Original source words.", prefix: "document", suffix: "" }
        : {}),
    };
    expect(comment["anchor"]).toEqual(expectedAnchor);

    if (quoteAnchor) {
      const head = (
        await openPanelThread(page, String(comment["id"]))
      ).locator(".lf-thread-quote-head");
      await expect(head).toHaveAttribute("data-lf-detached", "");
      await expect(page.locator(".lf-margin-marker")).toHaveCount(0);
      return;
    }

    const card = page.locator(".lf-margin-preview");
    await expect(card).toHaveCSS("opacity", "1");
    await rendered(page);
    expect(Math.abs((await card.boundingBox())!.x - before.x)).toBeLessThanOrEqual(1);
    await expect(card.locator(".lf-page-thread")).toBeFocused();
    await page.keyboard.press("Escape");
    await page.keyboard.press("Escape");
    await expect(card).toBeHidden();

    await page.locator(".lf-margin-marker").click();
    await expect(card).toHaveCSS("opacity", "1");
    await rendered(page);
    const reopened = (await card.boundingBox())!;
    const clear = await codeReviewInPage.call(
      "roomBelow",
      page.locator("#source [data-lf-datum]").first(),
    );
    expect(datum.x).toBeLessThan(reopened.x + reopened.width);
    expect(reopened.x).toBeLessThan(datum.x + datum.width);
    expect(reopened.y).toBeGreaterThan(datum.y);
    expect(reopened.y).toBeLessThan(datum.y + datum.height + clear + 2);

    const status = (
      await openPanelThread(page, String(comment["id"]))
    ).locator(".lf-anchor-status");
    await expect(status).toHaveCount(0);
  });
}

test("large diff filters, navigates lazy files, and inline diff omits search on a single file", async ({
  isolatedSession,
  page,
  serve,
}) => {
  await test.step("lazy multi-file diff refreshes, filters with scoped Escape, navigates, and prints all files", async () => {
    const served = await serve(
      leafPage(
        "large diff review",
        '<h1 id="title">Review</h1><lf-diff id="patch" source="review-patch" collapsed></lf-diff>',
      ),
    );
    const makeManifest = (firstExtra: string = "") => ({
      files: ["src/first.py", "src/second file.py", "tests/third.py"].map((filePath, i) => ({
        path: filePath,
        patch:
          `diff --git a/${filePath} b/${filePath}\n--- a/${filePath}\n+++ b/${filePath}\n` +
          (i === 0 && firstExtra
            ? `@@ -1 +1,2 @@\n-return "old"\n+return "new"\n${firstExtra}`
            : '@@ -1 +1 @@\n-return "old"\n+return "new"\n'),
      })),
    });

    await setData(served.pageDir, "review-patch", makeManifest(), isolatedSession.env);
    await openPage(page, served.url);
    const diff = page.locator("#patch");
    const progress = diff.locator(".lf-diff-progress");
    const summaries = diff.locator("summary");
    await expect(progress).toHaveText("3 files");
    await expect(summaries).toHaveCount(3);
    await expect(diff.locator("[data-line]")).toHaveCount(0);

    await setData(
      served.pageDir,
      "review-patch",
      makeManifest('+return "newer"\n'),
      isolatedSession.env,
    );
    await told(page);
    await summaries.nth(1).click();
    await summaries.nth(2).click();
    await expect(diff.locator("[data-line]")).toHaveCount(4);

    const shown = await diff
      .locator("[data-lf-datum]")
      .evaluateAll((nodes) =>
        nodes.map((node) => {
          const ds = (node as HTMLElement).dataset;
          return `${(JSON.parse(ds["lfDatum"]!) as string[])[0]}|${ds["lfSource"]}`;
        }),
      );
    expect(new Set(shown)).toEqual(
      new Set([
        "src/first.py|review-patch",
        "src/second file.py|review-patch",
        "tests/third.py|review-patch",
      ]),
    );

    await summaries.nth(0).focus();
    await page.keyboard.press("/");
    const search = diff.locator(".lf-diff-search input");
    await expect(search).toBeFocused();
    await search.fill("second");
    await expect(summaries.nth(0)).toBeHidden();
    await expect(summaries.nth(1)).toBeVisible();
    await expect(summaries.nth(2)).toBeHidden();
    await expect(progress).toHaveText("1 of 3");

    await page.locator("#title").click();
    await expect(search).not.toBeFocused();
    await page.keyboard.press("Escape");
    await expect(search).toHaveValue("second");
    await expect(search).not.toBeFocused();

    await summaries.nth(1).focus();
    await page.keyboard.press("/");
    await expect(search).toBeFocused();
    await page.keyboard.press("Escape");
    await expect(search).toHaveValue("");
    await expect(search).toBeFocused();
    for (let i = 0; i < 3; i += 1) {
      await expect(summaries.nth(i)).toBeVisible();
    }
    await page.keyboard.press("Escape");
    await expect(page.locator("lf-diff")).toBeFocused();

    await page.keyboard.press("/");
    await search.fill("second");
    await expect(progress).toHaveText("1 of 3");

    await summaries.nth(1).focus();
    await page.keyboard.press("}");
    await expect(summaries.nth(1)).toBeFocused();
    await expect(diff.locator("details").nth(1)).toHaveAttribute("open", "");
    await expect(diff.locator("[data-line]")).toHaveCount(4);

    await resized(page, 390, 900);
    expect(await rootOverflow(page)).toBe(0);
    const place = await search.evaluate((field) =>
      (window as WatchPlaceWindow).lfPlace!(field),
    );
    await page.emulateMedia({ media: "print" });
    await page.evaluate(() => (window as WatchPlaceWindow).lfWordsJudged?.());
    await consumeBrowserErrors(page, {
      code: "words-left-screen",
      words: "second",
      place,
    });
    await expect(diff.locator(".lf-diff-tools")).toBeHidden();
    for (let i = 0; i < 3; i += 1) {
      await expect(summaries.nth(i)).toBeVisible();
    }
    await page.emulateMedia({ media: "screen" });
  });

  await test.step("inline diffs count and filter multiple files and omit search on one file", async () => {
    const served = await serve(
      leafPage(
        "diff evidence",
        `
<h1>Changed files</h1>
<lf-diff id="single"><pre>
diff --git a/src/only.py b/src/only.py
--- a/src/only.py
+++ b/src/only.py
@@ -1 +1 @@
-return "old"
+return "new"
</pre></lf-diff>
<lf-diff id="patch"><pre>
diff --git a/src/first.py b/src/first.py
--- a/src/first.py
+++ b/src/first.py
@@ -1 +1 @@
-return "old"
+return "new"
diff --git a/tests/second.py b/tests/second.py
--- a/tests/second.py
+++ b/tests/second.py
@@ -1 +1 @@
-assert old
+assert new
</pre></lf-diff>`,
      ),
    );
    await openPage(page, served.url);
    const diff = page.locator("#patch");
    await expect(page.locator("#single .lf-diff-search")).toHaveCount(0);
    await expect(diff.locator(".lf-diff-progress")).toHaveText("2 files");
    await diff.locator(".lf-diff-search input").fill("second");
    await expect(diff.locator(".lf-diff-progress")).toHaveText("1 of 2");
    await expect(diff.locator("summary").nth(0)).toBeHidden();
    await expect(diff.locator("summary").nth(1)).toBeVisible();
  });
});

test("datum travel resolves destination row rebuilt during beforematch reveal and reports removal", async ({
  isolatedSession,
  page,
  serve,
}) => {
  const served = await serve(
    leafPage(
      "reveal replaces projection",
      '<h1 id="title">Call change</h1>' +
        '<lf-call-diff id="calls" source="calls-data" for="patch"></lf-call-diff>' +
        '<div id="holder"><lf-diff id="patch" source="patch-data"></lf-diff></div>',
    ),
    { packages: ["diff"] },
  );
  await setData(
    served.pageDir,
    "calls-data",
    callDiff(
      callNode("changed()", "app.py", 1, {
        children: [callNode("added()", "app.py", 2, { status: "added" })],
      }),
    ),
    isolatedSession.env,
  );
  await setData(
    served.pageDir,
    "patch-data",
    "diff --git a/app.py b/app.py\n--- a/app.py\n+++ b/app.py\n@@ -1 +1,2 @@\n changed()\n+added()\n",
    isolatedSession.env,
  );
  await openPage(page, served.url);
  await expect(page.locator("#calls .lf-call-group")).toHaveAttribute("open", "");

  await page.locator("#patch").evaluate((source) => {
    let revealed = false;
    source.parentElement!.addEventListener("beforematch", () => {
      const row = source.querySelector(
        `[data-lf-datum-label='app.py · new line 2']`,
      );
      if (!row) return;
      if (revealed) {
        row.remove();
      } else {
        const next = row.cloneNode(true) as HTMLElement;
        next.dataset["rebuilt"] = "";
        row.replaceWith(next);
        revealed = true;
      }
    });
  });

  const hideHolder = () =>
    page.evaluate(() => {
      const holder = document.querySelector<HTMLElement>("#holder")!;
      holder.setAttribute("hidden", "until-found");
    });

  await hideHolder();
  await page.locator("#calls .lf-call-location").last().click();
  await expect(page.locator(".lf-live")).toHaveText(
    "Opened app.py:2 in the exact patch",
  );
  const rebuilt = page.locator(
    "lf-diff [data-lf-datum-label='app.py · new line 2'][data-rebuilt]",
  );
  await expect(rebuilt).toBeInViewport();
  await expect(rebuilt).toBeFocused();

  await hideHolder();
  await page.locator("#calls .lf-call-location").last().click();
  await expect(page.locator(".lf-live")).toHaveText(
    "app.py:2 is not present in the exact patch",
  );
});
