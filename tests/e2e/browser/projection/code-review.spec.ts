/** PR review package, diffs, call diffs, and text-document sources: their identities,
 *  navigation, filtering, and drafts kept when a source changes. */
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import type { Locator } from "playwright/test";
import type * as Anchors from "../../../in_page/anchors.ts";
import type * as ProjectionCodeReview from "../../../in_page/projection_code_review.ts";
import {
  openPanelThread,
  postUserEvent,
  selectionField,
  writeField,
} from "../../harness/actions.ts";
import { expect, test } from "../../harness/fixtures.ts";
import { inPage } from "../../harness/in-page.ts";
import {
  leafPage,
  patchManifest,
  runLeaf,
  type ServeFixture,
} from "../../harness/serve.ts";
import { REPO_ROOT } from "../../harness/session.ts";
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
  wordBox,
} from "../../harness/waits.ts";
import { consumeBrowserErrors } from "../../harness/watches.ts";
import { rootOverflow, suggestionControl, ticked } from "./helpers.ts";

test.use({ watchShifts: false });

const anchorsInPage = inPage<typeof Anchors>("tests/in_page/anchors.js");
const codeReviewInPage = inPage<typeof ProjectionCodeReview>(
  "tests/in_page/projection_code_review.js",
);

interface ServeCallsOptions {
  readonly title?: string;
  readonly callsId?: string;
  readonly callsSource?: string;
  readonly patchSource?: string;
  readonly collapsed?: boolean;
  readonly between?: string;
  readonly wrapPatch?: (patchTag: string) => string;
  readonly calls?: unknown;
  readonly patch?: unknown;
}

async function serveCalls(serve: ServeFixture, options: ServeCallsOptions = {}) {
  const callsId = options.callsId ?? "calls";
  const callsSource = options.callsSource ?? "calls-data";
  const patchSource = options.patchSource ?? "patch-data";
  const patchTag = `<lf-diff id="patch" source="${patchSource}"${options.collapsed ? " collapsed" : ""}></lf-diff>`;
  const body =
    `<h1 id="title">${options.title ?? "Calls"}</h1>` +
    `<lf-call-diff id="${callsId}" source="${callsSource}" for="patch"></lf-call-diff>` +
    (options.between ?? "") +
    (options.wrapPatch ? options.wrapPatch(patchTag) : patchTag);
  const served = await serve(leafPage(options.title ?? "Calls", body), {
    packages: ["diff"],
  });
  if (options.patch !== undefined) await served.setData(patchSource, options.patch);
  if (options.calls !== undefined) await served.setData(callsSource, options.calls);
  return served;
}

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

const valueDigest = (value: unknown): string =>
  crypto.createHash("md5").update(JSON.stringify(value)).digest("hex").slice(0, 16);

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

async function commentId(
  readEvents: () => Promise<
    { readonly kind: string; readonly [key: string]: unknown }[]
  >,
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
  const reviewedRev = await served.setData(
    "reviewed-instructions",
    "Reviewed instructions.\n",
  );
  await served.setData("instructions", "Earlier instructions.\n");
  const currentRev = await served.setData("instructions", "Current instructions.\n");

  await openPage(page, served.baseUrl);
  await suggestionControl(page, "change", "accept").click();
  await roundTrip(page);
  await expect(page.locator("#change lf-old")).toBeHidden();
  await expect(page.locator("#change lf-new")).toBeVisible();

  const inspection = JSON.parse(
    await runLeaf(["page", "state", served.pageDir], isolatedSession.env),
  ) as {
    state: readonly { widget: string; verb: string; detail: unknown }[];
    data: { dir: string };
    data_bindings: Record<string, { consumers: readonly { widget: string }[] }>;
  };
  const decisions = inspection.state.filter((entry) => entry.widget === "change");
  expect(decisions).toHaveLength(1);
  expect([decisions[0]!.verb, decisions[0]!.detail]).toEqual([
    "decide",
    { outcome: "accept" },
  ]);

  expect(inspection.data.dir).toBe("data");
  const dataDir = path.join(served.pageDir, inspection.data.dir);
  for (const [identity, source, value, rev] of [
    ["current", "instructions", "Current instructions.\n", currentRev],
    ["reviewed", "reviewed-instructions", "Reviewed instructions.\n", reviewedRev],
  ] as const) {
    expect(inspection.data_bindings[source]?.consumers.map((c) => c.widget)).toEqual([
      identity,
    ]);
    const matching = fs
      .readdirSync(dataDir)
      .filter(
        (name) =>
          name === `${source}.json` ||
          (name.startsWith(`${source}@`) && name.endsWith(".json")),
      );
    expect(matching).toHaveLength(1);
    const stored = JSON.parse(
      fs.readFileSync(path.join(dataDir, matching[0]!), "utf8"),
    ) as { value: unknown };
    expect(stored.value).toBe(value);
    const widget = page.locator(`#${identity}`);
    await expect(widget.locator("code")).toHaveText(value);
    const datum = widget.locator("[data-lf-datum]");
    await expect(datum).toHaveAttribute("data-lf-source", source);
    await expect(datum).toHaveAttribute("data-lf-source-revision", rev);
  }
  await expect(page.locator("#reviewed figcaption")).toHaveText("Reviewed");
  await expect(page.locator("#current figcaption")).toHaveText("instructions");

  const movedRev = await served.setData("instructions", "Moved instructions.\n");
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
  page,
  serve,
}) => {
  const themeCss = fs.readFileSync(
    path.join(REPO_ROOT, "examples", "pr-walkthrough.page", "theme.css"),
    "utf8",
  );
  const files = { "page/theme.css": themeCss };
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
    files,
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
  await served.setData("pr-1842", record);
  await openPage(page, served.url);
  await expect(page.locator("#agent-summary")).toHaveText(
    "The reviewer found one changed request path.",
  );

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
  await expect(description.getByRole("link", { name: "retry notes" })).toHaveAttribute(
    "target",
    "_blank",
  );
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
  await expect(card.locator(".pr-checks tr", { hasText: "Unit suite" })).toContainText(
    "passed",
  );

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

  await served.setData("pr-1842", {
    ...record,
    observedAt: "2026-08-30T16:18:00-07:00",
    diff: { files: 5, additions: 91, deletions: 19, commits: 4 },
    checks: { "Browser contract": "passed", "Unit suite": "passed" },
  });
  await told(page);
  await expect(
    card.locator("dt", { hasText: "Files" }).locator("xpath=following-sibling::dd[1]"),
  ).toHaveText("5");
  await expect(
    card.locator(".pr-checks tr", { hasText: "Browser contract" }),
  ).toContainText("passed");
  await expect(card.locator(".pr-observed lf-age")).toHaveAttribute(
    "datetime",
    "2026-08-30T16:18:00-07:00",
  );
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

test("PR review observed age refreshes without a data change", async ({
  page,
  serve,
}) => {
  const served = await serve(
    leafPage(
      "pull request clock",
      '<lf-pr-brief id="reviewed-pr" source="pr-1842"></lf-pr-brief>',
    ),
    { packages: [path.join(REPO_ROOT, "examples", "pr-walkthrough.page")] },
  );
  await served.setData("pr-1842", {
    repository: "acme/leaf",
    number: 1842,
    title: "Keep observed review evidence current",
    author: "mara",
    base: "main",
    head: "clocked-render",
    revision: "8f3b2cd",
    status: "open",
    description: "The description stays unchanged.",
    observedAt: new Date().toISOString(),
    diff: { files: 1, additions: 1, deletions: 0, commits: 1 },
    checks: { "Unit suite": "passed" },
  });

  await openPage(page, served.url);
  const observed = page.locator(".pr-observed");
  await expect(observed).toHaveText("Observed just now");

  // Only the browser's clock can be moved from here, and every state answer recalibrates
  // the page's measured offset against the server's real `now` (observeServerNow), which
  // would undo the jump. Refusing `/api/state` ensures the refresh happens without a data
  // change or server timestamp recalibration.
  await page.route("**/api/state*", (route) => route.abort());
  await page.clock.setFixedTime(new Date(Date.now() + 3 * 60 * 60 * 1000));
  await ticked(page);
  await expect(observed).toHaveText("Observed 3h ago");

  await page.locator("#reviewed-pr").evaluate(async (element) => {
    const parent = element.parentNode!;
    const next = element.nextSibling;
    element.remove();
    await new Promise((resolve) => setTimeout(resolve));
    parent.insertBefore(element, next);
    await new Promise((resolve) => setTimeout(resolve));
  });
  await page.clock.setFixedTime(new Date(Date.now() + 6 * 60 * 60 * 1000));
  await ticked(page);
  await expect(observed).toHaveText("Observed 6h ago");
});

test("native CallDiff JSON preserves spaced paths and exact patch destinations", async ({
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

  const served = await serveCalls(serve, {
    title: "native CallDiff",
    collapsed: true,
    calls: capture,
    patch,
  });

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
  expect(await widget.locator(".lf-call-root-location a").allInnerTexts()).toEqual(
    paths.map((p) => `${p}:1`),
  );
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
      await expect(page.locator(".lf-live")).toHaveText(`Opened ${exactText}.`);
    }
  }
});

test("long call names and paths wrap cleanly on a phone without sideways overflow", async ({
  browser,
  serve,
}) => {
  const word = "settlement_ledger_snapshot_exporter_for_every_region";
  const filePath = `services/${word}/adapters/${word}.py`;
  const served = await serveCalls(serve, {
    title: "long calls",
    patch: { files: [] },
    calls: {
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
  });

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
        for (
          let text = texts.nextNode() as Text | null;
          text;
          text = texts.nextNode() as Text | null
        ) {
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
  page,
  serve,
}) => {
  await test.step("source-backed patch updates which call location is a link", async () => {
    const served = await serveCalls(serve, {
      title: "source navigation",
      collapsed: true,
      between: '<div style="height: 1600px"></div>',
      patch:
        "diff --git a/app.py b/app.py\n--- a/app.py\n+++ b/app.py\n@@ -8 +8 @@\n-before()\n+after()\n",
      calls: callDiff(
        callNode("outside_patch()", "app.py", 1),
        callNode("after()", "app.py", 8, { status: "added" }),
      ),
    });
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

    await served.setData(
      "patch-data",
      "diff --git a/app.py b/app.py\n--- a/app.py\n+++ b/app.py\n@@ -1 +1 @@\n-outside()\n+outside_patch()\n",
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
          '<lf-diff id="patch-written"><pre>\ndiff --git a/written.py b/written.py\n--- a/written.py\n+++ b/written.py\n@@ -1 +1 @@\n-before()\n+after_written()\n</pre></lf-diff>',
      ),
      { packages: ["diff"] },
    );
    await served.setData("old", { text: "before()\n", name: "compared.py" });
    await served.setData("new", { text: "after_compared()\n", name: "compared.py" });
    await served.setData(
      "calls-data",
      callDiff(
        callNode("after_compared()", "compared.py", 1),
        callNode("after_written()", "written.py", 1),
      ),
    );
    await openPage(page, served.url);

    for (const id of ["compared", "written"]) {
      const target = `${id}.py:1`;
      await page.locator(`#calls-${id}`).getByRole("link", { name: target }).click();
      await expect(page.locator(`#patch-${id} :focus`)).toHaveCount(1);
      await expect(page.locator(".lf-live")).toHaveText(`Opened ${target}.`);
    }
  });
});

test("comments on undrawn, separated, and restored diff lines resolve accurately", async ({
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
    await served.setData("patch-data", patch);
    await openPage(page, served.url);

    const head = '["app.py","file"]';
    await expect(page.locator(`#patch [data-lf-datum='${head}']`)).toBeVisible();
    const placed = async (key: string) => {
      const at = await anchorsInPage.call("resolved", page, {
        element: "patch",
        datum: key,
        source: "patch-data",
      });
      return (
        at && { status: at.status, on: at.element === "patch" ? "diff" : at.datum }
      );
    };

    const line = lineKey("app.py", "new", "added()");
    await expect(page.locator(`#patch [data-lf-datum='${line}']`)).toHaveCount(0);
    expect(await placed(line)).toEqual({ status: "fallback", on: head });
    expect(await placed(head)).toEqual({ status: "exact", on: head });
    expect(await placed(lineKey("other.py", "new", "added()"))).toEqual({
      status: "outdated",
      on: "diff",
    });

    await served.setData("patch-data", patch.replace("+added()", "+rewritten()"));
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

    await served.setData(
      "patch-data",
      makeManifest(
        "@@ -2,7 +2,6 @@\n line 2\n line 3\n line 4\n-line 5\n line 6\n line 7\n line 8\n",
      ),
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
      await served.setData("patch-data", makeManifest(hunk));
      await expect(page.locator("#patch")).toContainText(`changed ${near}`);
      const at = await anchorsInPage.call("resolved", page, anchor);
      expect([at?.status, at?.datum]).toEqual(["outdated", '["app.py","file"]']);
    }
  });
});

test("diff coordinates separate durable identity from source navigation and overlapping hunks", async ({
  page,
  serve,
}) => {
  const served = await serveCalls(serve, {
    title: "source coordinates",
    patch:
      "diff --git a/app.py b/app.py\n--- a/app.py\n+++ b/app.py\n" +
      "@@ -5,4 +8,4 @@\n shifted()\n-removed()\n+added()\n next()\n last()\n",
    calls: callDiff(
      callNode("shifted()", "app.py", 8),
      callNode("absent_new()", "app.py", 6),
      callNode("removed()", "app.py", 6, { status: "removed" }),
      callNode("added()", "app.py", 9, { status: "added" }),
      callNode("last()", "app.py", 11),
    ),
  });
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
    await expect(page.locator(".lf-live")).toHaveText(`Opened ${location}.`);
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
  expect(names.some((n) => n.includes("old line 6") && n.includes("app.py"))).toBe(
    true,
  );
  expect(names.some((n) => n.includes("new line 9") && n.includes("app.py"))).toBe(
    true,
  );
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

  await served.setData(
    "patch-data",
    "diff --git a/app.py b/app.py\n--- a/app.py\n+++ b/app.py\n" +
      "@@ -5 +8 @@\n same()\n@@ -5 +20 @@\n same()\n",
  );
  await served.setData(
    "calls-data",
    callDiff(callNode("same()", "app.py", 5, { status: "removed" })),
  );
  await told(page);
  await expect(links).toHaveCount(1);
  await expect(page.locator("#calls").getByRole("link")).toHaveCount(0);
  expect(await resolved(["app.py", "source", "old", 5])).toBe(head);
  expect(await resolved(["app.py", "new", "same()"])).toBe(head);
});

test("a diff line's comment follows the line an agent's reply quotes, once the user sees it", async ({
  isolatedSession,
  page,
  serve,
}) => {
  const line = (label: string) => `total = badge(${label})`;
  const html = (label: string) =>
    leafPage(
      "Badges",
      '<h1 id="title">Badges</h1><lf-diff id="patch"><script type="text/plain">\n' +
        "diff --git a/badges.py b/badges.py\n--- a/badges.py\n+++ b/badges.py\n" +
        `@@ -1,3 +1,3 @@\n import badge\n-${line("time")}\n+${line(label)}\n passed = 4\n` +
        "</script></lf-diff>",
    );
  const served = await serve(html("duration"), { packages: ["diff"] });
  await openPage(page, served.baseUrl);
  const row = (words: string) =>
    page.locator(`#patch [data-lf-datum='${lineKey("badges.py", "new", words)}']`);
  const draft = page.locator(".lf-response-control");
  const comments = async (at: Locator, words: string) => {
    const box = await wordBox(at, words);
    const middle = box.y + box.height / 2;
    await select(page, [box.x + 1, middle], [box.right - 1, middle]);
    await page.keyboard.press("c");
  };
  await comments(row(line("duration")), "duration");
  await writeField(draft, "Call this run_time.");
  await sending(page, "the comment", () => draft.press("ControlOrMeta+Enter"));
  const comment = await commentId(served.readEvents, "Call this run_time.");

  const passed = page.locator("#patch [data-lf-datum]", { hasText: "passed = 4" });
  await comments(passed, "passed");
  await writeField(draft, "Is this");
  fs.writeFileSync(path.join(served.pageDir, "index.html"), html("run_time"));
  await runLeaf(
    [
      ...["thread", "reply", served.pageDir, comment],
      ...["--quote", line("run_time"), "--text", "Done."],
    ],
    isolatedSession.env,
  );
  await told(page);
  const seat = page.locator(
    `#patch .lf-diff-thread-outlet:has([data-lf-thread="${comment}"])`,
  );
  await expect(page.getByText("A newer page is ready")).toBeVisible();
  await expect(seat).toHaveAttribute(
    "data-lf-thread-datum",
    lineKey("badges.py", "new", line("duration")),
  );

  await page.keyboard.press("Escape");
  await expect(row(line("run_time"))).toBeVisible();
  await expect(seat).toHaveAttribute(
    "data-lf-thread-datum",
    lineKey("badges.py", "new", line("run_time")),
  );
});

test("a box opened in a diff takes the sentence typed after it while another stands open", async ({
  page,
  serve,
}) => {
  const words = "Read the whole run before you name it";
  const served = await serve(
    leafPage(
      "Badges",
      '<h1 id="title">Badges</h1><p id="about">The badge says how long the run took.</p>' +
        '<lf-diff id="patch"><script type="text/plain">\n' +
        "diff --git a/badges.py b/badges.py\n--- a/badges.py\n+++ b/badges.py\n" +
        "@@ -1,2 +1,2 @@\n import badge\n-passed = 3\n+passed = 4\n</script></lf-diff>",
    ),
    { packages: ["diff"] },
  );
  await openPage(page, served.baseUrl);
  const box = page.locator(".lf-anchored-comment-box .lf-response-control");
  const file = page.locator("#patch summary", { hasText: "badges.py" });
  // The box on the paragraph, left open with the user on the diff's file before it in the
  // page's Tab order.
  const leaveBoxOpen = async () => {
    const word = await wordBox(page.locator("#about"), "badge");
    const middle = word.y + word.height / 2;
    await select(page, [word.x + 1, middle], [word.right - 1, middle]);
    await page.keyboard.press("c");
    await expect(box).toBeFocused();
    await page.keyboard.press("Shift+Tab");
    await expect(file).toBeFocused();
    await expect(box).toBeVisible();
  };
  const typesAtOnce = async () => {
    await page.keyboard.press("c");
    await page.keyboard.type(words);
    const seated = page.locator("#patch .lf-response-control");
    await expect(seated).toBeFocused();
    await expect(seated).toHaveJSProperty("value", words);
  };

  await test.step("on a file", async () => {
    await leaveBoxOpen();
    await typesAtOnce();
  });
  await test.step("on a line", async () => {
    await page.keyboard.press("Escape");
    await leaveBoxOpen();
    await page.keyboard.press("]");
    await expect(file).not.toBeFocused();
    await typesAtOnce();
  });
  const said = (await served.readEvents()).filter(({ author }) => author === "user");
  expect(said.filter(({ kind }) => kind !== "read")).toEqual([]);
});

test("comment spanning two diff lines anchors both lines, places its outlet below the end line, and tracks data changes", async ({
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
    served.setData(
      "patch-data",
      "diff --git a/AGENTS.md b/AGENTS.md\n--- a/AGENTS.md\n+++ b/AGENTS.md\n" +
        `@@ -10,2 +10,${lines.length + 1} @@\n Text in the tree says what holds now.\n` +
        `-Old wording.\n${lines.map((l) => `+${l}\n`).join("")}`,
    );

  await show(wrapped);
  await openPage(page, served.url);

  const first = lineKey("AGENTS.md", "new", wrapped[0]);
  const last = lineKey("AGENTS.md", "new", wrapped[1]);
  const startBox = await wordBox(
    page.locator(`#patch [data-lf-datum='${first}']`),
    "reach",
  );
  const endBox = await wordBox(
    page.locator(`#patch [data-lf-datum='${last}']`),
    "it points to.",
  );
  await select(
    page,
    [startBox.x + 1, startBox.y + startBox.height / 2],
    [endBox.right - 1, endBox.y + endBox.height / 2],
  );
  await page.keyboard.press("c");
  const draft = page.locator(".lf-response-control");
  await writeField(draft, "Too obvious?");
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
  ).toEqual(["reach a reader who has only", "that text and the files it points to."]);

  const outlet = page.locator(
    `#patch .lf-diff-thread-outlet[data-lf-thread-datum='${last}']`,
  );
  await expect(outlet).toBeVisible();
  const lineBox = (await page
    .locator(`#patch [data-lf-datum='${last}']`)
    .boundingBox())!;
  const outletBox = (await outlet.boundingBox())!;
  expect(outletBox.y).toBeGreaterThanOrEqual(lineBox.y + lineBox.height - 1);

  const status = (await openPanelThread(page, String(comment["id"]))).locator(
    ".lf-anchor-status",
  );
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

  const served = await serveCalls(serve, {
    title: "renamed source paths",
    collapsed: true,
    patch: await patchManifest(patch, isolatedSession.env),
    calls: callDiff(
      callNode("removed_b()", "b.py", 2, { status: "removed" }),
      callNode("removed_a()", "a.py", 2, { status: "removed" }),
      callNode("new_a()", "a.py", 1, { status: "added" }),
      callNode("added_b()", "b.py", 2, { status: "added" }),
    ),
  });
  await openPage(page, served.url);

  await expect(page.locator("#patch .lf-diff-head").nth(0)).toContainText(
    "a.py → b.py",
  );
  await expect(page.locator("#patch .lf-diff-head").nth(1)).toContainText(
    "b.py → c.py",
  );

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
  await served.setData(
    "patch-data",
    await patchManifest(longPreimage, isolatedSession.env),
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
  await served.setData(
    "patch-data",
    await patchManifest(ambiguous, isolatedSession.env),
  );
  await told(page);
  await expect(header).toContainText("a.py → c.py");
  await expect(header).toHaveAttribute("data-identity-probe", "held");
  await expect(header).toBeFocused();
  const statAfter = (await header.locator(".lf-diff-stat").boundingBox())!;
  expect(Math.abs(statAfter.x - statBefore.x)).toBeLessThanOrEqual(0.5);
  expect(Math.abs(statAfter.y - statBefore.y)).toBeLessThanOrEqual(0.5);

  const removed = page
    .locator("#calls")
    .getByRole("link", { name: "a.py:2", exact: true });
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
    await served.setData(
      "patch-data",
      await patchManifest(copyPatch, isolatedSession.env),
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

  await served.setData(
    "patch-data",
    await patchManifest(copied("b.py"), isolatedSession.env),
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
    page,
    serve,
  }) => {
    const served = await serveCalls(serve, {
      title: "call diff folds",
      callsId: "kept-calls",
      callsSource: "kept-call-diff",
      patchSource: "review-patch",
      calls: callDiff(
        callNode("first()", "app.py", 1, {
          children: [callNode("one()", "app.py", 2)],
        }),
        callNode("second()", "app.py", 10),
      ),
    });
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
    expect(await page.evaluate(() => (window as ReviewWindow).firstCallsHeight)).toBe(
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
  page,
  serve,
}) => {
  const served = await serveCalls(serve, {
    title: "call diff returns",
    callsId: "returning-calls",
    callsSource: "returning-call-diff",
    patchSource: "review-patch",
    patch: newFilePatch("utils.py", 3),
  });
  const first = callNode("work()", "app.py", 1);
  const second = callNode("work()", "app.py", 20);
  const helper = callNode("helper()", "utils.py", 2);
  const other = callNode("other()", "utils.py", 3);

  const capture = (...roots: readonly CallNode[]) =>
    served.setData("returning-call-diff", callDiff(...roots));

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

test("call diff keeps focus across reorders and root transfers, and marks removed call comments outdated", async ({
  page,
  serve,
}) => {
  const served = await serveCalls(serve, {
    title: "call diff order",
    callsId: "request-calls",
    callsSource: "request-call-diff",
    patchSource: "review-patch",
    patch:
      newFilePatch("gateway/limits.py", 22) +
      newFilePatch("utils.py", 3) +
      newFilePatch("app.py", 10),
  });
  const first = callNode("Limiter.first(self)", "gateway/limits.py", 10, {
    children: [callNode("one()", "gateway/limits.py", 11, { status: "added" })],
  });
  const calls = [
    callNode("two()", "gateway/limits.py", 21, { status: "added" }),
    callNode("three()", "gateway/limits.py", 22, { status: "added" }),
  ];
  const second = callNode("Limiter.second(self)", "gateway/limits.py", 20);

  const capture = (...roots: readonly CallNode[]) =>
    served.setData("request-call-diff", callDiff(...roots));

  await capture(first, { ...second, children: calls });
  await openPage(page, served.url);
  const widget = page.locator("#request-calls");
  const groups = widget.locator(".lf-call-group");
  await expect(groups).toHaveCount(2);

  const root = widget.locator(".lf-call-location", { hasText: "gateway/limits.py:20" });
  await root.focus();
  await capture({ ...second, children: calls }, first);
  await told(page);
  await expect(
    groups.first().locator(".lf-call-group-summary .lf-call-body"),
  ).toHaveText("Limiter.second(self)");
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
  await capture({ ...firstWork, children: [unfocused, shared] }, secondWork, thirdWork);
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
  await writeField(draft, "Keep this helper");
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
    "outdated",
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
  await writeField(draft, "Remove this log");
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
    "outdated",
  );
});

for (const quoteAnchor of [true, false]) {
  test(`source replacement preserves focused draft and original anchor (${quoteAnchor ? "passage" : "whole-datum"})`, async ({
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
    const originalRevision = await served.setData("document", "Original source words.");
    await openPage(page, served.url);
    await resized(page, 1024, 900);

    if (quoteAnchor) {
      const words = await wordBox(
        page.locator("#source .lf-text-document-run > *"),
        "Original source words.",
      );
      const y = words.y + words.height / 2;
      await select(page, [words.x + 1, y], [words.right - 1, y]);
    } else {
      await page.locator("#source [data-lf-datum]").click({ modifiers: ["Alt"] });
    }

    const quote = page.locator("#lf-anchored-comment-box-quote");
    await expect(quote).toContainText(
      quoteAnchor ? "Original source words." : "§ text document",
    );
    const draft = page.locator(".lf-response-control");
    await writeField(draft, "Keep this comment about the original source.");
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
    const originalBar = (await page.locator(".lf-anchored-comment-box").boundingBox())!;

    await served.setData("document", "Replacement source words.");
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
    expect(comment["anchor"]).toMatchObject(expectedAnchor);

    if (quoteAnchor) {
      const head = (await openPanelThread(page, String(comment["id"]))).locator(
        ".lf-thread-quote-head",
      );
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

    const status = (await openPanelThread(page, String(comment["id"]))).locator(
      ".lf-anchor-status",
    );
    await expect(status).toHaveCount(0);
  });
}

test("large diff filters, navigates lazy files, and inline diff omits search on a single file", async ({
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
      files: ["src/first.py", "src/second file.py", "tests/third.py"].map(
        (filePath, i) => ({
          path: filePath,
          patch:
            `diff --git a/${filePath} b/${filePath}\n--- a/${filePath}\n+++ b/${filePath}\n` +
            (i === 0 && firstExtra
              ? `@@ -1 +1,2 @@\n-return "old"\n+return "new"\n${firstExtra}`
              : '@@ -1 +1 @@\n-return "old"\n+return "new"\n'),
        }),
      ),
    });

    await served.setData("review-patch", makeManifest());
    await openPage(page, served.url);
    const diff = page.locator("#patch");
    const progress = diff.locator(".lf-diff-progress");
    const summaries = diff.locator("summary");
    await expect(progress).toHaveText("3 files");
    await expect(summaries).toHaveCount(3);
    await expect(diff.locator("[data-line]")).toHaveCount(0);

    await served.setData("review-patch", makeManifest('+return "newer"\n'));
    await told(page);
    await summaries.nth(1).click();
    await summaries.nth(2).click();
    await expect(diff.locator("[data-line]")).toHaveCount(4);

    const shown = await diff.locator("[data-lf-datum]").evaluateAll((nodes) =>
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
    await expect(summaries).toHaveCount(3);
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
    const reported = await consumeBrowserErrors(page, {
      code: "words-left-screen",
      words: "second",
      place,
    });
    expect(reported).toHaveLength(1);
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
  page,
  serve,
}) => {
  const served = await serveCalls(serve, {
    title: "reveal replaces projection",
    wrapPatch: (patchTag) => `<div id="holder">${patchTag}</div>`,
    calls: callDiff(
      callNode("changed()", "app.py", 1, {
        children: [callNode("added()", "app.py", 2, { status: "added" })],
      }),
    ),
    patch:
      "diff --git a/app.py b/app.py\n--- a/app.py\n+++ b/app.py\n@@ -1 +1,2 @@\n changed()\n+added()\n",
  });
  await openPage(page, served.url);
  await expect(page.locator("#calls .lf-call-group")).toHaveAttribute("open", "");

  await page.locator("#patch").evaluate((source) => {
    let revealed = false;
    source.parentElement!.addEventListener("beforematch", () => {
      const row = source.querySelector(`[data-lf-datum-label='app.py · new line 2']`);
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
  await expect(page.locator(".lf-live")).toHaveText("Opened app.py:2.");
  const rebuilt = page.locator(
    "lf-diff [data-lf-datum-label='app.py · new line 2'][data-rebuilt]",
  );
  await expect(rebuilt).toBeInViewport();
  await expect(rebuilt).toBeFocused();

  await hideHolder();
  await page.locator("#calls .lf-call-location").last().click();
  await expect(page.locator(".lf-live")).toHaveText("app.py:2 is not in the patch.");
});

test("call diff projects stable commentable rows", async ({ page, serve }) => {
  const capture = callDiff(
    callNode("Limiter.bucket_key(self, request)", "gateway/limits.py", 38, {
      children: [
        callNode("if request.token", "gateway/limits.py", 40, {
          status: "added",
          kind: "branch",
        }),
      ],
    }),
  );
  const patch = `diff --git a/gateway/limits.py b/gateway/limits.py
--- a/gateway/limits.py
+++ b/gateway/limits.py
@@ -38,3 +38,5 @@ class Limiter:
 class Limiter:
-    def bucket_key(self, request):
-        return request.remote_addr
+    def bucket_key(self, request):
+        if request.token:
+            return f"tok:{request.token.id}"
+        return f"ip:{request.remote_addr}"
`;
  const served = await serveCalls(serve, {
    title: "Request call change",
    callsId: "request-calls",
    callsSource: "request-call-diff",
    patchSource: "review-patch",
    collapsed: true,
    between: '<pre id="code-surface">reference code surface</pre>',
    calls: capture,
    // A second file, so the diff draws the filter a reveal clears.
    patch: {
      files: [
        { path: "gateway/limits.py", patch },
        { path: "gateway/README.md", patch: newFilePatch("gateway/README.md", 1) },
      ],
    },
  });

  await openPage(page, served.url);
  const widget = page.locator("#request-calls");
  const lines = widget.locator(".lf-call-line");

  await expect(lines).toHaveCount(3);
  await expect(widget.locator(".lf-call-summary")).toHaveText(
    "1 call tree · 1 added · 0 removed",
  );
  // Generated counts stay marked `data-lf-gen="1"` so version diffs skip them.
  await expect(widget.locator(".lf-call-summary")).toHaveAttribute("data-lf-gen", "1");
  await expect(widget.locator(".lf-call-group-count")).toHaveAttribute(
    "data-lf-gen",
    "1",
  );
  const groups = widget.locator(".lf-call-group");
  await expect(groups).toHaveCount(1);
  const group = groups.first();
  const summary = group.locator(":scope > summary");
  const rootLocation = widget
    .locator(".lf-call-root-location .lf-call-location")
    .first();
  await expect(rootLocation).toHaveText("gateway/limits.py:38");
  await expect(rootLocation).toBeVisible();
  await expect(summary.locator("a, button")).toHaveCount(0);
  expect(await group.evaluate((el) => getComputedStyle(el).backgroundColor)).toBe(
    await page
      .locator("#code-surface")
      .evaluate((el) => getComputedStyle(el).backgroundColor),
  );
  await expect(group).toHaveAttribute("open", "");
  await expect(widget.locator(".lf-call-toggle")).toHaveAttribute(
    "aria-label",
    "Collapse call tree",
  );
  await expect(lines.nth(0)).toHaveAttribute("data-lf-meta", "");
  await expect(lines.nth(0).locator(".lf-call-body")).toHaveText(
    "Call diff: main → feature",
  );
  await resized(page, 900, 900);
  expect(
    await lines.nth(0).evaluate((line) => line.scrollWidth <= line.clientWidth),
  ).toBe(true);

  // Ordinary buttons keep the same ink on tinted document and shadow surfaces.
  for (const control of [".lf-call-toggle", ".lf-diff-file-comment"]) {
    const [before, tinted] = await page
      .locator(control)
      .first()
      .evaluate((button) => {
        const parent = button.parentElement!;
        const prior = parent.style.color;
        const orig = getComputedStyle(button).color;
        parent.style.color = "rgb(200, 0, 100)";
        const after = getComputedStyle(button).color;
        parent.style.color = prior;
        return [orig, after] as const;
      });
    expect(before, control).toBe(tinted);
  }

  await widget.locator(".lf-call-toggle").click();
  await expect(group).not.toHaveAttribute("open", "");
  await expect(widget.locator(".lf-call-toggle")).toHaveAttribute(
    "aria-label",
    "Expand call tree",
  );
  await widget.locator(".lf-call-toggle").click();
  await expect(group).toHaveAttribute("open", "");
  await expect(widget.locator(".lf-call-toggle")).toHaveAttribute(
    "aria-label",
    "Collapse call tree",
  );

  const fileHeader = page.locator("#patch .lf-diff-file summary").first();
  await expect(fileHeader).toHaveAttribute(
    "data-lf-datum",
    '["gateway/limits.py","file"]',
  );
  await expect(fileHeader).toHaveAttribute(
    "data-lf-datum-label",
    "gateway/limits.py · file",
  );
  await expect(lines.nth(1)).toHaveAttribute("data-lf-root", "");
  await expect(lines.nth(1)).toHaveAttribute("data-lf-projection", "");
  await expect(lines.nth(1)).toHaveAttribute("data-lf-datum", /.+/);
  await expect(lines.nth(2)).toHaveAttribute("data-lf-status", "added");
  await expect(lines.nth(2).locator(".lf-call-marker")).toHaveText("+");
  await expect(lines.nth(2)).toHaveAttribute(
    "data-lf-datum-label",
    "added call if request.token at gateway/limits.py:40",
  );
  await expect(lines.nth(2).locator(".lf-call-location")).toHaveText(
    "gateway/limits.py:40",
  );
  expect(
    await lines
      .nth(2)
      .locator(".lf-call-marker")
      .evaluate((el) => getComputedStyle(el).userSelect),
  ).toBe("none");

  const selected = await lines
    .nth(2)
    .locator(".lf-call-body")
    .evaluate((body) => {
      const range = document.createRange();
      range.selectNodeContents(body);
      const selection = getSelection()!;
      selection.removeAllRanges();
      selection.addRange(range);
      Reflect.set(body.closest(".lf-call-line")!, "__callIdentity", true);
      return selection.toString();
    });
  expect(selected).toBe("└─ if request.token");
  await expect(selectionField(page)).toBeVisible();

  const updated = {
    ...callDiff(
      capture.trees[0]!.tree,
      callNode("Limiter.secondary(self)", "gateway/limits.py", 50, {
        children: [
          callNode("return True", "gateway/limits.py", 51, { status: "added" }),
        ],
      }),
    ),
    to: "feature-2",
  };
  await served.setData("request-call-diff", updated);
  await told(page);
  await expect(groups).toHaveCount(2);
  // A row of a tree the capture left as it was names that tree still, even when the
  // capture's own metadata (`to`) moves.
  await expect(lines.nth(2)).toHaveAttribute(
    "data-lf-value",
    valueDigest(updated.trees[0]!.tree),
  );
  await expect(group).toHaveAttribute("open", "");
  await expect(groups.nth(1)).toHaveAttribute("open", "");
  await expect(widget.locator(".lf-call-toggle")).toHaveAttribute(
    "aria-label",
    "Collapse all 2 call trees",
  );
  await expect(lines.nth(2).locator(".lf-call-location")).toHaveText(
    "gateway/limits.py:40",
  );
  expect(
    await lines.nth(2).evaluate((el) => Reflect.get(el, "__callIdentity") === true),
  ).toBe(true);
  expect(await page.evaluate(() => getSelection()!.toString())).toBe(selected);

  await selectionField(page).click();
  await expect(page.locator("#lf-anchored-comment-box-quote")).toContainText(
    `“${selected}”`,
  );
  await expect(page.locator(".lf-response-control")).toBeFocused();

  await page.keyboard.press("Escape");
  await expect(page.locator("#patch [data-line-type]")).toHaveCount(0);
  const entries = await page.evaluate(() => history.length);
  await summary.click();
  await expect(group).not.toHaveAttribute("open", "");
  await expect(rootLocation).toBeVisible();
  await rootLocation.click();
  await expect(group).not.toHaveAttribute("open", "");
  const context = page.locator(
    "lf-diff [data-lf-datum-label='gateway/limits.py · old line 38 · new line 38']",
  );
  await expect(context).toBeInViewport();
  await expect(page.locator(".lf-live")).toHaveText("Opened gateway/limits.py:38.");
  await expect(context).toBeFocused();
  await summary.click();
  await expect(group).toHaveAttribute("open", "");

  const search = page.locator("#patch .lf-diff-search input");
  await search.fill("nothing-matches");
  await expect(context).toBeHidden();
  await lines.nth(2).locator(".lf-call-location").click();
  await expect(search).toHaveValue("");
  const added = page.locator(
    "lf-diff [data-lf-datum-label='gateway/limits.py · new line 40']",
  );
  await expect(added).toBeInViewport();
  await expect(page.locator(".lf-live")).toHaveText("Opened gateway/limits.py:40.");
  await expect(added).toBeFocused();
  expect(await page.evaluate(() => history.length)).toBe(entries + 2);

  await served.setData(
    "review-patch",
    patch.replaceAll(" class Limiter:", " class Limiter:  # raw source"),
  );
  await told(page);
  await expect(context).toContainText("class Limiter:  # raw source");
  await rootLocation.click();
  await expect(context).toBeInViewport();
  await expect(page.locator(".lf-live")).toHaveText("Opened gateway/limits.py:38.");

  // Native tab order exposes source navigation even with the call tree closed.
  await summary.click();
  await expect(group).not.toHaveAttribute("open", "");
  await page.keyboard.press("Shift+Tab");
  await expect(rootLocation).toBeFocused();
  expect(await rootLocation.evaluate((node) => node.matches(":focus-visible"))).toBe(
    true,
  );
  await page.keyboard.press("Enter");
  await expect(context).toBeFocused();
  await expect(group).not.toHaveAttribute("open", "");
  await expect(context).toBeInViewport();
  await summary.click();
  await expect(group).toHaveAttribute("open", "");
  await rendered(page);
  await page.keyboard.press("Space");
  await expect(group).not.toHaveAttribute("open", "");
  await rendered(page);
  await page.keyboard.press("Enter");
  await expect(group).toHaveAttribute("open", "");

  await page.evaluate(() => getSelection()!.removeAllRanges());
  await lines.nth(2).click({ modifiers: ["Alt"] });
  await expect(page.locator(".lf-response-control")).toBeFocused();
  await writeField(
    page.locator(".lf-anchored-comment-box-draft leaf-text"),
    "Review this added call.",
  );
  await page.keyboard.press("ControlOrMeta+Enter");
  await roundTrip(page);
  const firstCommentId = await commentId(
    () => served.readEvents(),
    "Review this added call.",
  );
  await expect(
    (await openPanelThread(page, firstCommentId)).locator(".lf-thread-quote-head"),
  ).toHaveText("§ added call if request.token at gateway/limits.py:40");

  await served.setData(
    "review-patch",
    "diff --git a/gateway/limits.py b/gateway/limits.py\n" +
      "--- a/gateway/limits.py\n+++ b/gateway/limits.py\n" +
      "@@ -100 +102 @@\n shifted_call()\n",
  );
  await served.setData(
    "request-call-diff",
    callDiff(callNode("shifted_call()", "gateway/limits.py", 102)),
  );
  await told(page);
  const shifted = page.locator(
    "lf-diff [data-lf-datum-label='gateway/limits.py · old line 100 · new line 102']",
  );
  await rootLocation.click();
  await expect(shifted).toBeInViewport();
  await expect(page.locator(".lf-live")).toHaveText("Opened gateway/limits.py:102.");

  await resized(page, 390, 900);
  expect(await rootOverflow(page)).toBe(0);
});

test("a call opens its patch line in another tab, and either takes a reaction", async ({
  page,
  serve,
}) => {
  const file = "src/summary.rs";
  const served = await serveCalls(serve, {
    calls: callDiff(
      callNode("handle(request)", file, 3, {
        children: [callNode("summarize(request)", file, 1)],
      }),
    ),
    patch: { files: [{ path: file, patch: newFilePatch(file, 3) }] },
  });
  await openPage(page, served.url);
  const link = page.locator("#calls").getByRole("link", { name: `${file}:1` });
  const line = page.locator(`#patch [data-lf-datum-label='${file} · new line 1']`);
  const opened = page.url();

  await test.step("the platform's own ways to open a tab leave this one where it was", async () => {
    for (const press of [
      () => link.click({ modifiers: ["ControlOrMeta"] }),
      () => link.click({ button: "middle" }),
    ]) {
      const [tab] = await Promise.all([page.context().waitForEvent("page"), press()]);
      await expect(tab).toHaveURL(`${opened.split("#")[0]}#patch`);
      await tab.close();
      expect(page.url()).toBe(opened);
    }
  });

  const reactsTo = async (target: Locator, element: string) => {
    const datum = (await target.getAttribute("data-lf-datum"))!;
    await page.keyboard.press("e");
    await expect(
      page.locator('[data-lf-margin-entry-owner="responses"]:visible').first(),
    ).toBeVisible();
    await sending(page, "the reaction", () => page.keyboard.press("1"));
    const reaction = (await served.readEvents()).findLast(
      (event) => event.kind === "comment" && event["emoji"],
    )!;
    expect(reaction["anchor"]).toMatchObject({ element, datum });
    return (reaction["anchor"] as { value?: string }).value ?? null;
  };

  await test.step("a call's reaction names the value it showed as well as its place", async () => {
    await link.focus();
    const call = link.locator("xpath=ancestor::*[@data-lf-datum][1]");
    const value = await call.getAttribute("data-lf-value");
    expect(value).not.toBeNull();
    expect(await reactsTo(call, "calls")).toBe(value);
  });

  await test.step("the line's address holds its key, and its reaction only that", async () => {
    await link.focus();
    await page.keyboard.press("Enter");
    await expect(line).toBeFocused();
    const key = `["${file}","source","new",1]`.replaceAll('"', "%22");
    expect(page.url().endsWith(`#patch:${key}`), page.url()).toBe(true);
    expect(await reactsTo(line, "patch")).toBeNull();
  });
});
