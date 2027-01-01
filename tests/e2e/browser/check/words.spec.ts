/** Words the check calls covered, and code it calls too faint to read. */
import type { Page } from "playwright/test";
import type * as RenderedWords from "../../../in_page/rendered_words.ts";
import { expect, test } from "../../harness/fixtures.ts";
import { inPage } from "../../harness/in-page.ts";
import { leafPage, LONG_PAGE } from "../../harness/serve.ts";
import { evaluateProbe, openPage } from "../../harness/waits.ts";

test.use({ watchShifts: false });

const renderedWords = inPage<typeof RenderedWords>("tests/in_page/rendered_words.js");

interface CoveredWords {
  readonly at: string;
  readonly under: string;
  readonly words: string;
  readonly covered: string;
}

const coveredWords = (page: Page, options?: object) =>
  evaluateProbe<CoveredWords[]>(page, "coveredWords", ...(options ? [options] : []));

/** The findings that name `a` and `b`, whichever covers the other. */
const between = (found: readonly CoveredWords[], a: string, b: string) =>
  found.filter((f) => [f.at, f.under].sort().join() === [a, b].sort().join());

const endingWith = (markup: string) =>
  LONG_PAGE.replace("</main>", `${markup}\n</main>`);

// A control hung out of the flow is let cover words. `relative` keeps a box its place in
// the flow, so nudging a control a pixel exempts it from nothing.
test("a control in the flow that covers words is reported", async ({ page, serve }) => {
  const served = await serve(
    endingWith(
      "<p id='under'>A paragraph with something standing on it.</p>" +
        "<span role='button' id='over' style='position: relative; display: block; margin-top: -28px'>Covering words</span>",
    ),
  );
  await openPage(page, served.url);
  await page
    .locator("#over")
    .evaluate((element) => element.setAttribute("data-lf-offer", ""));
  await page.locator("#under").scrollIntoViewIfNeeded();
  expect(
    between(await coveredWords(page), "<p id=under>", "<span id=over>"),
  ).not.toHaveLength(0);
});

test("rows may scroll under a sticky heading, and words at rest on others may not", async ({
  page,
  serve,
}) => {
  const rows = Array.from(
    { length: 20 },
    (_, at) => `<p style="margin: 0">Row ${at}</p>`,
  );
  const served = await serve(
    endingWith(
      `<div id="list" style="height: 120px; overflow: auto">
<h2 style="position: sticky; top: 0; background: white"><span>Heading</span></h2>
${rows.join("")}<p style="margin: -1.4em 0 0">Over the last row</p></div>
<p style="margin: 0">Before the note</p>
<p style="position: sticky; top: 0; margin: -1.4em 0 0">Note at rest</p>`,
    ),
  );
  await openPage(page, served.url);
  const coveredAt = async (top: number) => {
    await page.locator("#list").evaluate((list, top) => {
      list.scrollTop = top;
    }, top);
    return (await coveredWords(page)).map((f) => [f.words, f.covered]);
  };
  const atRest = ["Before the note", "Note at rest"];
  expect(await coveredAt(200)).toEqual([atRest]);
  expect(await coveredAt(10_000)).toEqual([["Row 19", "Over the last row"], atRest]);
});

// The reading goes down the page rather than through the document, so words written far
// apart and drawn in one place still meet.
test("the page's last words lifted over its first are reported", async ({
  page,
  serve,
}) => {
  const served = await serve(
    endingWith("<p id='over' style='position: relative'>Covering words</p>"),
  );
  await openPage(page, served.url);
  await page.evaluate(() => {
    const over = document.getElementById("over")!;
    const first = document.getElementById("p0")!.getBoundingClientRect().top;
    over.style.top = `${first - over.getBoundingClientRect().top}px`;
  });
  expect(
    between(await coveredWords(page), "<p id=p0>", "<p id=over>"),
  ).not.toHaveLength(0);
});

test("bare text slotted into a closed shadow disclosure covers nothing", async ({
  page,
  serve,
}) => {
  const served = await serve(
    leafPage(
      "Worker disclosure",
      `<h1>Worker disclosure</h1><div id="worker">Remit inside the disclosure.</div>
<p id="following" style="margin: 0">Words following the worker.</p>`,
    ),
  );
  await openPage(page, served.url);
  await page.locator("#worker").evaluate((worker) => {
    worker.attachShadow({ mode: "open" }).innerHTML =
      "<details><summary>Worker</summary><slot></slot></details>";
  });
  const overlaps = async (options?: object) =>
    between(await coveredWords(page, options), "<div id=worker>", "<p id=following>");
  // Chromium can supply rectangles for the bare text even while its slot is hidden.
  expect(await overlaps({ holdHidden: false })).not.toHaveLength(0);
  expect(await overlaps()).toEqual([]);
});

const codeBlock = (
  id: string,
) => `<pre id="${id}"><code class="language-python"># the ceiling doubles per approval
def ceiling(limit, approvals):
    return "over" if approvals > 12 else limit
</code></pre>`;

const codeDiff = (id: string) => `<lf-diff id="${id}"><pre>
diff --git a/gateway/limits.py b/gateway/limits.py
--- a/gateway/limits.py
+++ b/gateway/limits.py
@@ -1,2 +1,3 @@
 def ceiling(limit, approvals):
-    return limit
+    # the ceiling doubles per approval
+    return "over" if approvals > 12 else limit
</pre></lf-diff>`;

/** Each code token painted too faint to read, as its color scheme and declared ink. */
async function unreadSyntax(page: Page): Promise<string[]> {
  const found: string[] = [];
  for (const colorScheme of ["light", "dark"] as const) {
    await page.emulateMedia({ colorScheme });
    // The scheme's colors land through transitions; read where they end.
    await evaluateProbe(page, "finishMoving");
    for (const { style, ratio } of await renderedWords.call("unreadSyntax", page)) {
      expect(ratio).toBeLessThan(4.5);
      found.push(`${colorScheme} ${/--lf-syn-\w+/.exec(style)?.[0]}`);
    }
  }
  return found.sort();
}

/** How many syntax tokens each place draws. */
const tokensIn = async (page: Page, block: string, diff: string) => {
  // A diff colors a file as the reader nears it.
  await page.locator(diff).scrollIntoViewIfNeeded();
  await expect(page.locator(`${diff} [data-lf-syn]`).first()).toBeVisible();
  return page.evaluate(
    ([block, diff]) => {
      const root = document.querySelector(block!)!;
      const inks: string[] = [];
      for (const [name, highlight] of CSS.highlights)
        if (name.startsWith("lf-syntax-"))
          for (const range of highlight)
            if (root.contains(range.startContainer))
              inks.push(name.slice("lf-syntax-".length));
      return {
        blockInks: inks,
        diffInks: [
          ...document.querySelectorAll<HTMLElement>(`${diff} [data-lf-syn]`),
        ].map((span) => span.style.color),
      };
    },
    [block, diff],
  );
};

// A theme may use the surrounding ink for a comment. A faint keyword, a string on a
// tinted line, and a number in a dark diff still need a finding, and so does a faint
// name that shares its style and ground with a readable one before it.
test("code the user cannot tell from its block is reported, on every ground", async ({
  page,
  serve,
}) => {
  const served = await serve(
    LONG_PAGE.replace(
      "</head>",
      `<style>
#code-diff { --lf-syn-number: #1c1b18; }
@media (prefers-color-scheme: light) {
  #snippet { --lf-syn-comment: var(--lf-ink); }
  #snippet { --lf-syn-keyword: #8b8577; }
  #snippet-faint-name { --lf-syn-name: #8b8577; }
  #tinted { --lf-warn-tint: #6f6a60; }
}
</style>
</head>`,
    ).replace(
      "</main>",
      `${codeBlock("snippet")}${codeBlock("snippet-faint-name")}
<lf-code id="tinted" highlight="2"><pre><code class="language-python">
first = "on the block's own color"
second = "on the band"
</code></pre></lf-code>
${codeDiff("code-diff")}
</main>`,
    ),
  );
  await openPage(page, served.url);

  await test.step("every faulty surface is drawn as tokens", async () => {
    const { blockInks, diffInks } = await tokensIn(page, "#snippet", "#code-diff");
    expect(blockInks).toEqual(
      expect.arrayContaining(["syn-comment", "syn-keyword", "syn-string"]),
    );
    await expect(page.locator("#snippet [data-lf-syn]")).toHaveCount(0);
    expect(diffInks).toContain("var(--lf-syn-number)");
    await expect(
      page.locator('#code-diff [data-lf-syn][style*="syn-comment"]').first(),
    ).toHaveCSS("font-style", "normal");
    const [readable, faint] = await page.evaluate(() =>
      ["#snippet", "#snippet-faint-name"].map((selector) => {
        const block = document.querySelector(selector)!;
        const range = [...CSS.highlights.get("lf-syntax-syn-name")!].find(
          (r) =>
            block.contains(r.startContainer) &&
            (r.startContainer as Text).data.slice(r.startOffset, r.endOffset) ===
              "ceiling",
        )!;
        return {
          ink: getComputedStyle(
            range.startContainer.parentElement!,
            "::highlight(lf-syntax-syn-name)",
          ).color,
          ground: getComputedStyle(block).backgroundColor,
        };
      }),
    );
    expect(faint!.ground).toBe(readable!.ground);
    expect(faint!.ink).not.toBe(readable!.ink);
  });

  expect(await unreadSyntax(page)).toEqual([
    "dark --lf-syn-number",
    "light --lf-syn-keyword",
    "light --lf-syn-name",
    "light --lf-syn-string",
  ]);
});

test("Leaf's own code colors read on every ground", async ({ page, serve }) => {
  const served = await serve(
    endingWith(`${codeBlock("snippet")}${codeDiff("default-diff")}`),
  );
  await openPage(page, served.url);
  const { blockInks, diffInks } = await tokensIn(page, "#snippet", "#default-diff");
  expect(blockInks).not.toHaveLength(0);
  expect(diffInks).not.toHaveLength(0);
  expect(await unreadSyntax(page)).toEqual([]);
});
