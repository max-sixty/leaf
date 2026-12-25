/** Shared fixtures, in-page readers, and helpers for `tests/e2e/browser/anchors/`. */
import fs from "node:fs";
import path from "node:path";
import type { JSHandle, Locator, Page } from "playwright/test";
import type * as ThreadsInPanel from "../../../../dev/leaf_dev/in_page/threads_in_panel.ts";
import type * as AnchoredBox from "../../../in_page/anchored_box.ts";
import type * as Anchors from "../../../in_page/anchors.ts";
import type * as CurrentLocation from "../../../in_page/current_location.ts";
import type * as DiffHolds from "../../../in_page/diff_holds.ts";
import type * as Focus from "../../../in_page/focus.ts";
import type * as Landing from "../../../in_page/landing.ts";
import type * as PageWords from "../../../in_page/page_words.ts";
import type * as RenderAnchors from "../../../in_page/render_anchors.ts";
import type * as ThreadReading from "../../../in_page/thread_reading.ts";
import { PANEL_THREAD, selectionField } from "../../harness/actions.ts";
import { expect } from "../../harness/fixtures.ts";
import { inPage } from "../../harness/in-page.ts";
import { leafPage, runLeaf, type ServedPage } from "../../harness/serve.ts";
import { PROBE_POLL_MS, REPO_ROOT } from "../../harness/session.ts";
import { panelSettled, rendered } from "../../harness/waits.ts";
import { painted } from "../projection/helpers.ts";
import { pageWidgets, widgetFixture } from "../widgets/helpers.ts";

export { lineKey, solidPng } from "../drafts/helpers.ts";
export { userComment } from "../navigation/helpers.ts";
export { suggestionControl } from "../projection/helpers.ts";
export { pageWidgets, widgetFixture } from "../widgets/helpers.ts";

export const PANEL = ".lf-floating-panel";

export const renderAnchors = inPage<typeof RenderAnchors>(
  "tests/in_page/render_anchors.js",
);
export const anchorsInPage = inPage<typeof Anchors>("tests/in_page/anchors.js");
export const anchoredBoxInPage = inPage<typeof AnchoredBox>(
  "tests/in_page/anchored_box.js",
);
export const currentLocationInPage = inPage<typeof CurrentLocation>(
  "tests/in_page/current_location.js",
);
export const diffHoldsInPage = inPage<typeof DiffHolds>("tests/in_page/diff_holds.js");
export const focusInPage = inPage<typeof Focus>("tests/in_page/focus.js");
export const landingInPage = inPage<typeof Landing>("tests/in_page/landing.js");
export const pageWordsInPage = inPage<typeof PageWords>("tests/in_page/page_words.js");
const threadReadingInPage = inPage<typeof ThreadReading>(
  "tests/in_page/thread_reading.js",
);
const threadsInPanelInPage = inPage<typeof ThreadsInPanel>(
  "dev/leaf_dev/in_page/threads_in_panel.js",
);

export const escapeHtml = (text: string): string =>
  text.replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;");

export function readExample(name: string): {
  readonly html: string;
  readonly packages: readonly string[];
  readonly data?: Readonly<Record<string, unknown>>;
  readonly patch?: string;
} {
  const base = path.join(REPO_ROOT, "examples", name);
  const html = fs.readFileSync(`${base}.html`, "utf8");
  const packages = JSON.parse(
    fs.readFileSync(`${base}.layer.json`, "utf8"),
  ) as string[];
  const dataPath = `${base}.data.json`;
  const patchPath = `${base}.patch`;
  return {
    html,
    packages,
    ...(fs.existsSync(dataPath)
      ? { data: JSON.parse(fs.readFileSync(dataPath, "utf8")) as Record<string, unknown> }
      : {}),
    ...(fs.existsSync(patchPath)
      ? { patch: fs.readFileSync(patchPath, "utf8") }
      : {}),
  };
}

export async function patchManifest(
  patch: string,
  env: NodeJS.ProcessEnv,
): Promise<unknown> {
  return JSON.parse(
    await runLeaf(["package", "run", "diff", "patch_manifest.py"], env, {
      input: patch,
    }),
  ) as unknown;
}

export const CELLS_STYLE =
  "<style>.cells { display: grid; grid-template-columns: repeat(auto-fit, minmax(12rem, 1fr)); gap: 1rem; }</style>";

export const INLINE_PAGE = leafPage(
  "inline",
  `<h1 id="t">Inline</h1>
<lf-group id="opts-decision" label="How should sessions work?"><h2 id="opts-decision-h">How should sessions work?</h2>
<lf-options id="opts">
  <lf-option id="opt-a" label="Keep the store"><strong>Keep the store</strong> Sessions stay where they are,
  which costs a replica and buys revocation for free.</lf-option>
  <lf-option id="opt-b" label="Signed tokens"><strong>Signed tokens</strong> No store at all, until revocation
  quietly puts one back.</lf-option>
</lf-options></lf-group>
<p id="p">A paragraph carrying <strong>bold text</strong> and <em>emphasis</em> inside it,
so that a selection across the middle of it lands in more than one text node.</p>
<p id="p2">A neighbouring block, so a selection reaching across the boundary between
them has a break in what the user sees and none in what the document holds.</p>
<p id="compound">The setup is in the runbook and the rollback is one flag. When the
shadow index is ready we set up the comparison job and roll back the old one.</p>
<p id="cap">${"Capped. ".repeat(50).slice(0, 399)}&#128512;</p>
${Array.from({ length: 6 }, (_, i) => `<p id="f${i}">Filler ${i}. ${"Words. ".repeat(20)}</p>`).join("\n")}
<p id="q">A passage far enough down the page that an anchored comment box opened on it leaves the
first paragraph uncovered, which is what lets a test click a highlight up there.</p>
<figure id="fig"><svg viewBox="0 0 120 40" width="120" height="40" role="img"
aria-label="sample"><rect x="2" y="2" width="116" height="36" fill="none"
stroke="currentColor"></rect></svg><figcaption>A sample, for element anchors.</figcaption></figure>`,
);

export const DIFF_PAGE = leafPage(
  "diff",
  `<h1 id="t">Diff</h1>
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
@@ -71,4 +73,6 @@ class Limiter:
     def reset(self, key):
-        """Drop one bucket.
-        Called on logout."""
+        """Drop one bucket, prefix and all.
+
+        Called on logout, and once per renamed key.
+        """
         self.buckets.pop(key, None)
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
</pre></lf-diff>`,
);

export const CODE_PAGE = leafPage(
  "code",
  `<h1 id="t">Code</h1>
<section id="walk">
<p id="lede">The key changes shape:</p>
<lf-code id="walk-code" hi="2"><pre><code class="language-python">
def bucket_key(request):
    if request.token:
        return f"tok:{request.token.id}"
    return "anon"
</code></pre>
<lf-note at="2">A token id shaped like an address would collide.</lf-note>
</lf-code>
<pre><code class="language-bash"># apply the migration, then run the marked suite
cd gateway &amp;&amp; alembic upgrade head</code></pre>
<lf-code id="plain-code"><pre>
$ leaf page check ./page --render
v1.html: renders clean
</pre></lf-code>
</section>`,
);

export const EDGE_PAGE = leafPage(
  "edge",
  `<h1 id="t">Edge</h1>
<section id="edge">
<p>First pass: when the deploy fails again in the night, the run is retried until it lands. Nothing else moves.</p>
<p>Second pass: when the deploy fails again in the night, the run is retried until it lands.</p>
</section>
<section id="tail">
<p>Rollout resumes once the queue drains completely.</p>
</section>`,
);

export const TWO_FILE_MANIFEST = {
  files: [
    {
      path: "first.py",
      patch: `diff --git a/first.py b/first.py
--- a/first.py
+++ b/first.py
@@ -1 +1 @@
-return "old first"
+return "new first"
`,
    },
    {
      path: "second.py",
      patch: `diff --git a/second.py b/second.py
--- a/second.py
+++ b/second.py
@@ -1 +1 @@
-return "old second"
+return "new second"
`,
    },
  ],
};

export const LATE_STAGE = {
  description: "A project widget that stages its authored children when asked.",
  attributes: { properties: {}, required: ["id"] },
  content: "markup",
  shadow: true,
  example: '<lf-late-stage id="example"><p>Words.</p></lf-late-stage>',
};

const VERBATIM_STAGE = { ...LATE_STAGE, verbatim: true };

export function lateStageFiles(options?: {
  readonly onConnect?: boolean;
  readonly verbatim?: boolean;
  readonly extraRegistry?: Readonly<Record<string, unknown>>;
  readonly extraWidgets?: Readonly<Record<string, string>>;
}): Record<string, string> {
  return pageWidgets(
    {
      "lf-late-stage": options?.verbatim ? VERBATIM_STAGE : LATE_STAGE,
      ...options?.extraRegistry,
    },
    {
      "lf-late-stage.js": widgetFixture(
        options?.onConnect ? "stage-at-connect" : "late-stage",
      ),
      ...options?.extraWidgets,
    },
  );
}

export async function commentIds(served: ServedPage): Promise<string[]> {
  return (await served.readEvents())
    .filter((e) => e.kind === "comment")
    .map((e) => String(e["id"]));
}

export async function expectOpenThreads(page: Page, count: number): Promise<void> {
  await threadReadingInPage.waitFor("holdsOpenThreads", page, [count], {
    polling: PROBE_POLL_MS,
  });
}

export async function threadHead(page: Page, threadId: string): Promise<Locator> {
  await threadReadingInPage.waitFor("threadRow", page, [threadId], {
    polling: PROBE_POLL_MS,
  });
  await threadsInPanelInPage.call("choose", page);
  await renderAnchors.call("openWithoutTravel", page, threadId);
  const view = page.locator(`${PANEL_THREAD}[data-lf-thread="${threadId}"]`);
  await expect(view).toBeVisible();
  await panelSettled(page, true, "thread");
  return view.locator(".lf-thread-quote-head");
}

export async function showOnPage(page: Page, key = false): Promise<void> {
  const door = page
    .locator(".lf-fp-aux")
    .getByRole("button", { name: "Show on page", exact: true });
  if (key) {
    await door.focus();
    await page.keyboard.press("Enter");
  } else {
    await door.click();
  }
}

export async function strandedQuotes(page: Page): Promise<string[]> {
  const stranded: string[] = [];
  for (const threadId of await threadReadingInPage.call("threadIds", page)) {
    const quote = await threadHead(page, threadId);
    if ((await quote.count()) && (await quote.getAttribute("data-lf-detached")) !== null) {
      stranded.push(await quote.innerText());
    }
  }
  await page.locator(".lf-fp-close").click();
  await panelSettled(page, false);
  return stranded;
}

export async function openSelectedComment(page: Page): Promise<void> {
  const field = selectionField(page);
  await expect(field).toBeVisible();
  await field.click();
}

export async function selectedCommentMarksChosenStart(
  page: Page,
  chosen: JSHandle<Range>,
): Promise<boolean> {
  await openSelectedComment(page);
  await rendered(page);
  return chosen.evaluate((range) => {
    const paintedRange = [...(CSS.highlights.get("lf-pending") ?? [])][0];
    return (
      paintedRange instanceof Range &&
      paintedRange.compareBoundaryPoints(Range.START_TO_START, range) === 0
    );
  });
}

export const pendingText = (page: Page): Promise<string> => painted(page, "lf-pending");

export async function waitForPendingMark(page: Page): Promise<void> {
  await page.waitForFunction(
    () =>
      (CSS.highlights.get("lf-pending")?.size ?? 0) > 0 ||
      document.querySelector("[data-lf-mark~=pending]") !== null,
  );
}

export async function anchoredCommentBoxQuote(page: Page): Promise<string> {
  return (await page.locator("#lf-anchored-comment-box-quote").textContent()) ?? "";
}

export async function markPoint(
  page: Page,
  name: string,
  index = 0,
): Promise<readonly [number, number]> {
  const box = await page.evaluate(
    ([highlightName, at]: readonly [string, number]) => {
      const range = [...(CSS.highlights.get(highlightName) ?? [])][at] as
        | Range
        | undefined;
      if (!range) throw new Error(`missing highlight ${highlightName}[${at}]`);
      const rect = range.getClientRects()[0];
      if (!rect) throw new Error(`empty highlight rect ${highlightName}[${at}]`);
      return {
        x: rect.left + rect.width / 2,
        y: rect.top + rect.height / 2,
        w: innerWidth,
        h: innerHeight,
      };
    },
    [name, index] as const,
  );
  expect(
    box.x >= 0 && box.x < box.w && box.y >= 0 && box.y < box.h,
    `the ${name} mark at index ${index} is offscreen at (${box.x}, ${box.y})`,
  ).toBe(true);
  return [box.x, box.y];
}

export async function holdSelection(
  page: Page,
  start: readonly [number, number],
  end: readonly [number, number],
  steps = 8,
): Promise<void> {
  await page.mouse.move(Math.floor(start[0]), Math.floor(start[1]));
  await page.mouse.down();
  await page.mouse.move(end[0], end[1], { steps });
}

export async function threadAPressOpened(page: Page): Promise<string | null> {
  try {
    await page.waitForFunction(
      () => document.activeElement?.closest(".lf-page-thread") != null,
    );
  } catch {
    return null;
  }
  return page.evaluate(
    () =>
      (document.activeElement?.closest(".lf-page-thread") as HTMLElement | null)
        ?.innerText ?? null,
  );
}

export const markedRanges = (page: Page, name = "lf-mark"): Promise<string> =>
  page.evaluate((highlightName: string) =>
    [...(CSS.highlights.get(highlightName) ?? [])].map(String).join("|"),
  name);

export async function restOn(
  page: Page,
  box: { readonly left: number; readonly top: number; readonly height: number },
): Promise<boolean> {
  await page.mouse.move(2, 2);
  await rendered(page);
  await page.mouse.move(box.left - 20, box.top - 20);
  await page.mouse.move(box.left + 4, box.top + box.height / 2, { steps: 2 });
  await rendered(page);
  return page.evaluate(() => document.querySelector("[data-lf-over-mark]") !== null);
}

export async function wordAt(
  page: Page,
  id: string,
  word: string,
): Promise<{ readonly x: number; readonly right: number; readonly y: number }> {
  return page.evaluate(
    ([holderId, target]: readonly [string, string]) => {
      const holder = document.getElementById(holderId);
      if (!holder) throw new Error(`missing #${holderId}`);
      const walker = document.createTreeWalker(
        holder.shadowRoot ?? holder,
        NodeFilter.SHOW_TEXT,
      );
      for (let node = walker.nextNode(); node; node = walker.nextNode()) {
        const text = node as Text;
        const at = text.data.indexOf(target);
        if (at < 0 || text.parentElement?.localName === "style") continue;
        const range = document.createRange();
        range.setStart(text, at);
        range.setEnd(text, at + target.length);
        const box = range.getBoundingClientRect();
        return { x: box.x, right: box.right, y: box.y + box.height / 2 };
      }
      throw new Error(`missing word ${target} inside #${holderId}`);
    },
    [id, word] as const,
  );
}

export interface SyntaxTokenReading {
  readonly name: string;
  readonly style: string;
  readonly text: string;
  readonly color: string;
  readonly fontStyle: string;
}

export function readSyntaxHighlights(locator: Locator): Promise<SyntaxTokenReading[]> {
  return locator.evaluate((el) => {
    const found: Array<SyntaxTokenReading & { node: Text; start: number }> = [];
    for (const [name, highlight] of CSS.highlights) {
      if (!name.startsWith("lf-syntax-")) continue;
      const style = `var(--lf-${name.slice("lf-syntax-".length)})`;
      for (const range of highlight) {
        if (!el.contains(range.startContainer)) continue;
        const node = range.startContainer as Text;
        const holder = node.parentElement!;
        found.push({
          name,
          style,
          text: node.data.slice(range.startOffset, range.endOffset),
          color: getComputedStyle(holder, `::highlight(${name})`).color,
          fontStyle: getComputedStyle(holder).fontStyle,
          node,
          start: range.startOffset,
        });
      }
    }
    found.sort((a, b) =>
      a.node === b.node
        ? a.start - b.start
        : a.node.compareDocumentPosition(b.node) & Node.DOCUMENT_POSITION_FOLLOWING
          ? -1
          : 1,
    );
    return found.map(({ name, style, text, color, fontStyle }) => ({
      name,
      style,
      text,
      color,
      fontStyle,
    }));
  });
}

export async function waitForDiffRendered(page: Page): Promise<void> {
  await page.waitForFunction(
    () => document.querySelector("lf-diff[data-lf-rendered]") !== null,
  );
}
