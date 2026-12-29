/** Rendered Markdown prose diff (`lf-prose-diff`): reflow invariance, table column
 *  alignment, formatting/link marks, atomic inline and display math typesetting,
 *  folding unchanged stretches, presses on folds, a file's own HTML and media, live
 *  data updates, focus continuity across redraws, and commenting on diff words. */
import fs from "node:fs";
import path from "node:path";
import { boxOf, panelField, writeField } from "../../harness/actions.ts";
import { expect, test } from "../../harness/fixtures.ts";
import { leafPage } from "../../harness/serve.ts";
import { exampleMediaDir } from "../../harness/session.ts";
import { openPage, rootOverflow, sending, wordPoint } from "../../harness/waits.ts";
import { consumeBrowserErrors } from "../../harness/watches.ts";

test.use({ watchShifts: false });

const BEFORE_MD = `${[
  "# Pricing overview",
  "Paragraph one stays the same.",
  "Paragraph two stays the same.",
  "Paragraph three stays the same.",
  "Paragraph four stays the same.",
  "At the end of each turn, sparkjoy asks the model whether to compact and, if so, compacts the session.",
  "Without sparkjoy, you need to judge the best time to compact and mark it *important*.",
  "| model | a cached read, per 1M tokens | a cache write, in cached reads | an output token, in cached reads |\n" +
    "| --- | --- | --- | --- |\n| Opus 5.5 | $0.20 | 40 | 100 |\n| Sonnet 5.5 | $0.10 | 40 | 100 |",
  "Closing paragraph stays the same.",
].join("\n\n")}\n`;

const AFTER_MD = BEFORE_MD.replace("and, if so, compacts", "and, if so,\ncompacts")
  .replace(
    "you need to judge the best time to compact and mark it *important*.",
    "you have to judge the right moment to compact and mark it **important**.",
  )
  .replace(
    "| model | a cached read, per 1M tokens | a cache write, in cached reads | an output token, in cached reads |",
    "| Model | Cached read (per 1M tokens) | Cache write (in cached reads) | Output token (in cached reads) |",
  );

const MATH_BEFORE_MD = `Threshold \`X*(0)\` minimizes cost using max over $\`x^2\`$ and $\`K\`$.

\`\`\`math
c(x) = h\\,x +
c_0
\`\`\`

\`\`\`math
J(X) = \\frac{g\\,F(X)}{X - K}
\`\`\`

\`\`\`python
def cost(x):
    return x
\`\`\`
`;

const MATH_AFTER_MD = `Threshold $\`X^*(0)\`$ minimizes cost using $\`\\max\`$ over $\`x^3\`$ and $\`K\`$.

\`\`\`math
c(x) = h\\,x + c_0
\`\`\`

\`\`\`math
J(X) = \\frac{g\\,F(X) + \\int_K^X c(x)\\,dx}{\\int_K^X \\eta(x)\\,dx}
\`\`\`

\`\`\`python
def cost(x):
    return x
\`\`\`
`;

const FOLDS_BEFORE = `${Array.from({ length: 10 }, (_, i) => `Paragraph ${i} stays.`).join("\n\n")}\n`;
const FOLDS_AFTER = FOLDS_BEFORE.replace("Paragraph 5 stays.", "Paragraph 5 changed.");

const OLD_PICTURE = "006a318b091c6d1d.png";
const NEW_PICTURE = "0150b6de0768161e.png";

const HTML_BEFORE = `<h2 id="setup">Setup</h2>

<details>
<summary>Installing</summary>

Run the old installer.

</details>

<pre><a id="install" name="install">npm install</a></pre>

![Old](/media/${OLD_PICTURE})
`;

const HTML_AFTER = HTML_BEFORE.replace("old installer", "new installer").replace(
  `![Old](/media/${OLD_PICTURE})`,
  `![New](/media/${NEW_PICTURE})`,
);

const IDS_BEFORE = `<figure><pre><code id="first">x = 1</code></pre></figure>

A formula <code class="language-math"><a id="install">x</a></code> beside words.
`;

const IDS_AFTER = IDS_BEFORE.replace('id="first">x = 1', 'id="second">x = 2');

const ATTRS_BEFORE = `<p>Greet them with <span lang="ar" dir="rtl">مرحبا</span> on arrival.</p>

<table>
<tr><th scope="col" class="word">Word</th><th scope="col">Use</th></tr>
<tr valign="top"><td lang="fr" align="center">bonjour</td><td>on arrival</td></tr>
</table>

Pictures of a greeting on arrival:
`;

const ATTRS_AFTER =
  ATTRS_BEFORE.replaceAll("on arrival", "at the door").replace(
    "</table>",
    '<tr valign="top"><td lang="fr">salut</td><td>to friends</td></tr>\n</table>',
  ) + `![Twin](/media/${NEW_PICTURE})![Twin](/media/${NEW_PICTURE})\n`;

const TABLE_BEFORE = `<table>
<caption>Requests by region</caption>
<colgroup><col width="260"><col></colgroup>
<thead><tr><th>Place</th><th>Requests</th></tr></thead>
<tbody><tr><td>Dublin</td><td>120</td></tr></tbody>
<tbody><tr><td>Tokyo</td><td>200</td></tr><tr><td>Osaka</td><td>40</td></tr></tbody>
<tfoot><tr><td>Total</td><td>360</td></tr></tfoot>
</table>
`;

const TABLE_AFTER = TABLE_BEFORE.replace("by region", "by city")
  .replace("<td>40</td>", "<td>45</td>")
  .replace("<tfoot>", "<tbody><tr><td>Boston</td><td>310</td></tr></tbody>\n<tfoot>")
  .replace("<tfoot><tr><td>Total</td><td>360</td></tr></tfoot>\n", "");

test("prose diff renders coalesced Markdown, preserves tables, typesets math, folds unchanged, and accepts comments", async ({
  page,
  serve,
}) => {
  const served = await serve(
    leafPage(
      "Prose diff",
      "<h1>Prose diff</h1>" +
        '<lf-prose-diff id="readme-diff" before="before-doc" after="after-doc"></lf-prose-diff>' +
        '<lf-prose-diff id="math-diff" before="math-before" after="math-after"></lf-prose-diff>',
    ),
  );
  await served.setData("before-doc", { name: "README.md", text: BEFORE_MD });
  await served.setData("after-doc", { name: "README.md", text: AFTER_MD });
  await served.setData("math-before", { name: "cost-model.md", text: MATH_BEFORE_MD });
  await served.setData("math-after", { name: "cost-model.md", text: MATH_AFTER_MD });

  await openPage(page, served.baseUrl);

  // Inline and display math diff atomically and finish typesetting before readiness.
  const mathDiff = page.locator("#math-diff");
  await expect(mathDiff.locator(".lf-prose-diff-summary")).toHaveText(
    "2 changed blocks",
  );
  await expect(mathDiff.locator("pre del, pre ins")).toHaveCount(0);
  const drawn = await mathDiff.evaluate((el) =>
    [...el.querySelectorAll<HTMLElement>("code.language-math")].map((code) => {
      const math = code.firstElementChild?.shadowRoot?.querySelector("math");
      return {
        parent: code.parentElement?.localName ?? null,
        mode: code.dataset["lfFormula"] ?? null,
        display: math?.getAttribute("display") ?? null,
        text: (code.textContent ?? "").trim(),
      };
    }),
  );
  expect(drawn).toEqual([
    { parent: "ins", mode: "inline", display: null, text: "X^*(0)" },
    { parent: "ins", mode: "inline", display: null, text: "\\max" },
    { parent: "del", mode: "inline", display: null, text: "x^2" },
    { parent: "ins", mode: "inline", display: null, text: "x^3" },
    { parent: "p", mode: "inline", display: null, text: "K" },
    {
      parent: "pre",
      mode: "display",
      display: "block",
      text: "c(x) = h\\,x + c_0",
    },
    {
      parent: "pre",
      mode: "display",
      display: "block",
      text: "J(X) = \\frac{g\\,F(X)}{X - K}",
    },
    {
      parent: "pre",
      mode: "display",
      display: "block",
      text: "J(X) = \\frac{g\\,F(X) + \\int_K^X c(x)\\,dx}{\\int_K^X \\eta(x)\\,dx}",
    },
  ]);

  await page.emulateMedia({ media: "print" });
  const signs = await mathDiff.locator(".lf-prose-diff-block").evaluateAll((blocks) =>
    blocks.map((block) => {
      const { content } = getComputedStyle(block, "::before");
      return [block.localName, content, getComputedStyle(block).borderBottomStyle];
    }),
  );
  expect(signs).toEqual([
    ["del", '"−"', "solid"],
    ["ins", '"+"', "solid"],
  ]);
  await page.emulateMedia({ media: "screen" });

  const codeBlock = mathDiff.locator("pre > code.language-python");
  await expect(codeBlock).toHaveAttribute("data-lf-syntax", "python");
  expect(
    await codeBlock.evaluate((code) =>
      [...(CSS.highlights.get("lf-syntax-syn-keyword") ?? [])].some(
        (r) =>
          code.contains(r.startContainer) &&
          (r.startContainer.textContent ?? "").slice(r.startOffset, r.endOffset) ===
            "def",
      ),
    ),
  ).toBe(true);

  const diff = page.locator("#readme-diff");
  await expect(diff).toHaveAttribute("data-lf-rendered", "");
  await expect(diff.locator(".lf-prose-diff-name")).toHaveText("README.md");
  await expect(diff.locator(".lf-prose-diff-summary")).toHaveText("2 changed blocks");

  const folds = diff.locator("details.lf-prose-diff-fold");
  await expect(folds).toHaveCount(1);
  await expect(folds.first().locator("summary")).toHaveText("5 unchanged sections");
  await expect(folds.first()).not.toHaveAttribute("open", "");

  const toggle = diff.locator(".lf-prose-diff-toggle");
  await toggle.click();
  await expect(folds.first()).toHaveAttribute("open", "");
  await toggle.click();
  await expect(folds.first()).not.toHaveAttribute("open", "");

  // Opening a fold directly persists across a live update to another block.
  await folds.first().locator("summary").click();
  await expect(folds.first()).toHaveAttribute("open", "");
  await expect(toggle).toHaveAttribute("aria-label", "Collapse unchanged section");
  await served.setData("after-doc", {
    name: "README.md",
    text: AFTER_MD.replace("right moment", "ideal moment"),
  });
  await expect(
    diff
      .locator(".lf-prose-diff-body > p", { hasText: "Without sparkjoy" })
      .locator("ins"),
  ).toHaveText(["have", "ideal moment"]);
  await expect(folds.first()).toHaveAttribute("open", "");
  await expect(toggle).toHaveAttribute("aria-label", "Collapse unchanged section");

  await served.setData("after-doc", { name: "README.md", text: AFTER_MD });
  await expect(
    diff
      .locator(".lf-prose-diff-body > p", { hasText: "Without sparkjoy" })
      .locator("ins"),
  ).toHaveText(["have", "right moment"]);
  await expect(folds.first()).toHaveAttribute("open", "");
  await toggle.click();
  await expect(folds.first()).not.toHaveAttribute("open", "");

  const reflowP = diff.locator(".lf-prose-diff-body > p", {
    hasText: "At the end of each turn",
  });
  await expect(reflowP.locator("del, ins")).toHaveCount(0);
  const editedP = diff.locator(".lf-prose-diff-body > p", {
    hasText: "Without sparkjoy",
  });
  await expect(editedP.locator("del")).toHaveText(["need", "best time"]);
  await expect(editedP.locator("ins")).toHaveText(["have", "right moment"]);
  await expect(editedP.locator(".lf-prose-diff-attr strong")).toHaveText("important");

  await expect(diff.locator("table thead th")).toHaveCount(4);
  await expect(diff.locator("table tbody tr").first().locator("td")).toHaveCount(4);
  await expect(diff.locator("table tbody del, table tbody ins")).toHaveCount(0);

  // Rendered prose words in light DOM accept normal word-selection comments. A drag from a
  // new word takes it whole and leaves the word it replaced, which stands flush before it.
  // A drag to the sentence's last word takes its full stop, whatever edits it crosses.
  const from = await wordPoint(editedP.locator("ins").first(), "have");
  const to = await wordPoint(editedP, "important");
  await page.mouse.move(from.x, from.y);
  await page.mouse.down();
  await page.mouse.move(to.x, to.y, { steps: 4 });
  await page.mouse.up();
  await writeField(
    page.locator(".lf-anchored-comment-box-draft leaf-text"),
    "Tighten this phrasing",
  );
  await sending(page, "prose diff comment", () =>
    page.keyboard.press("ControlOrMeta+Enter"),
  );
  const comments = (await served.readEvents()).filter((e) => e.kind === "comment");
  expect(comments).toHaveLength(1);
  expect(comments[0]?.["text"]).toBe("Tighten this phrasing");
  expect(comments[0]?.["anchor"]).toMatchObject({
    quote: expect.stringMatching(/^have to judge .* important\.$/s),
  });

  // Updating `after` to match `before` updates live to "No changes".
  await served.setData("after-doc", { name: "README.md", text: BEFORE_MD });
  await expect(diff.locator(".lf-prose-diff-summary")).toHaveText("No changes");
  await expect(
    diff.locator(".lf-prose-diff-body del, .lf-prose-diff-body ins"),
  ).toHaveCount(0);
});

test("a reader opens folds one at a time and all at once and sees a file's HTML, media, attributes, and table parts", async ({
  page,
  serve,
}) => {
  const mediaDir = exampleMediaDir();
  const served = await serve(
    leafPage(
      "Prose diff folds",
      '<lf-prose-diff id="folds-diff" before="folds-before" after="folds-after"></lf-prose-diff>' +
        '<lf-prose-diff id="html-diff" before="html-before" after="html-after"></lf-prose-diff>' +
        '<lf-prose-diff id="ids-diff" before="ids-before" after="ids-after"></lf-prose-diff>' +
        '<lf-prose-diff id="attrs-diff" before="attrs-before" after="attrs-after"></lf-prose-diff>' +
        '<lf-prose-diff id="table-diff" before="table-before" after="table-after"></lf-prose-diff>' +
        '<p id="install">The page\'s own install notes.</p>',
    ),
    {
      files: {
        [`media/${OLD_PICTURE}`]: fs.readFileSync(path.join(mediaDir, OLD_PICTURE)),
        [`media/${NEW_PICTURE}`]: fs.readFileSync(path.join(mediaDir, NEW_PICTURE)),
      },
    },
  );
  for (const [name, text] of [
    ["folds-before", FOLDS_BEFORE],
    ["folds-after", FOLDS_AFTER],
    ["html-before", HTML_BEFORE],
    ["html-after", HTML_AFTER],
    ["ids-before", IDS_BEFORE],
    ["ids-after", IDS_AFTER],
    ["attrs-before", ATTRS_BEFORE],
    ["attrs-after", ATTRS_AFTER],
    ["table-before", TABLE_BEFORE],
    ["table-after", TABLE_AFTER],
  ] as const) {
    await served.setData(name, { name: "notes.md", text });
  }
  await openPage(page, served.url);

  // Each fold opens and closes on its own, and the toggle follows.
  const foldsDiff = page.locator("#folds-diff");
  const folds = foldsDiff.locator("details.lf-prose-diff-fold");
  const summaries = folds.locator(":scope > summary");
  const toggle = foldsDiff.locator(".lf-prose-diff-toggle");
  await expect(summaries).toHaveText(["4 unchanged sections", "3 unchanged sections"]);

  const expectFolds = async (label: string, ...states: boolean[]) => {
    for (let i = 0; i < states.length; i += 1) {
      if (states[i]) await expect(folds.nth(i)).toHaveAttribute("open", "");
      else await expect(folds.nth(i)).not.toHaveAttribute("open", "");
    }
    await expect(toggle).toHaveAttribute("aria-label", label);
  };
  await expectFolds("Expand all 2 unchanged sections", false, false);
  await summaries.nth(0).click();
  await expectFolds("Expand all 2 unchanged sections", true, false);
  await summaries.nth(1).click();
  await expectFolds("Collapse all 2 unchanged sections", true, true);
  await summaries.nth(0).click();
  await expectFolds("Expand all 2 unchanged sections", false, true);
  await toggle.click();
  await expectFolds("Collapse all 2 unchanged sections", true, true);
  await toggle.click();
  await expectFolds("Expand all 2 unchanged sections", false, false);

  // A file's own HTML and media draw on both sides, without ids.
  const htmlBody = page.locator("#html-diff .lf-prose-diff-body");
  await expect(page.locator("#html-diff .lf-prose-diff-summary")).toHaveText(
    "2 changed blocks",
  );
  await expect(htmlBody.locator(":scope > h2")).toHaveText("Setup");
  await expect(htmlBody.locator("[id], a[name]")).toHaveCount(0);
  await expect(page.locator("[id='install']")).toHaveText(
    "The page's own install notes.",
  );
  await expect(htmlBody.locator("pre a")).toHaveText("npm install");
  const details = htmlBody.locator(":scope > details");
  await expect(details).toHaveAttribute("open", "");
  await expect(details.locator("del")).toHaveText("old");
  await expect(details.locator("ins")).toHaveText("new");
  for (const [mark, pic, words] of [
    ["del", OLD_PICTURE, "View image: Old"],
    ["ins", NEW_PICTURE, "View image: New"],
  ] as const) {
    const opener = htmlBody.locator(
      `${mark}.lf-prose-diff-media > button.lf-media-open`,
    );
    await expect(opener).toHaveAttribute("aria-label", words);
    await expect(opener).toHaveAttribute(
      "data-lf-media-url",
      new RegExp(`/media/${pic.replaceAll(".", "\\.")}$`),
    );
  }

  // A file's ids draw on neither side of a change.
  const idsDiff = page.locator("#ids-diff");
  await expect(idsDiff.locator(".lf-prose-diff-summary")).toHaveText("1 changed block");
  await expect(
    idsDiff.locator(".lf-prose-diff-body [id], .lf-prose-diff-body a[name]"),
  ).toHaveCount(0);
  await expect(page.locator("[id='install']")).toHaveText(
    "The page's own install notes.",
  );

  // Rebuilt changes preserve attributes and duplicate pictures each open on their own.
  const attrsBody = page.locator("#attrs-diff .lf-prose-diff-body");
  const greeting = attrsBody.locator("p > span");
  await expect(greeting).toHaveText("مرحبا");
  await expect(greeting).toHaveAttribute("lang", "ar");
  await expect(greeting).toHaveAttribute("dir", "rtl");
  await expect(attrsBody.locator("th.word[scope=col]")).toHaveText("Word");
  await expect(
    attrsBody.locator("tr[valign=top] > td[lang=fr][align=center]"),
  ).toHaveText("bonjour");
  await expect(attrsBody.locator("tr[valign=top] > td[lang=fr] > ins")).toHaveText(
    "salut",
  );
  const openers = page.locator("#attrs-diff button.lf-media-open");
  await expect(openers).toHaveCount(2);
  await expect(openers.locator("img")).toHaveCount(2);

  // A table keeps every part it holds, and a change in any shows.
  await expect(page.locator("#table-diff .lf-prose-diff-summary")).toHaveText(
    "1 changed block",
  );
  const parts = await page
    .locator("#table-diff .lf-prose-diff-body > table")
    .evaluate((table) => {
      const read = (node: Node): string =>
        [...node.childNodes]
          .map((child) => {
            if (child.nodeType === Node.TEXT_NODE) return (child as Text).data;
            const el = child as Element;
            if (el.localName === "del") return `[-${el.textContent}-]`;
            if (el.localName === "ins") return `[+${el.textContent}+]`;
            return read(el) + (el.matches("td, th") ? " " : "");
          })
          .join("");
      return [...table.children].map((part) => [
        part.localName,
        part.localName === "colgroup"
          ? (part.firstElementChild?.getAttribute("width") ?? "")
          : read(part).trim(),
      ]);
    });
  expect(parts).toEqual([
    ["caption", "Requests by [-region-][+city+]"],
    ["colgroup", "260"],
    ["thead", "Place Requests"],
    ["tbody", "Dublin 120"],
    ["tbody", "Tokyo 200 Osaka [-40-][+45+]"],
    ["tbody", "[+Boston+] [+310+]"],
    ["tfoot", "[-Total-] [-360-]"],
  ]);
});

test("a long file name wraps beside the control that opens the folds", async ({
  browser,
  serve,
}) => {
  const name = `services/${"settlement_ledger_exporter_".repeat(4)}/runbook.md`;
  const served = await serve(
    leafPage(
      "Prose diff with a long name",
      '<lf-prose-diff id="diff" before="before" after="after"></lf-prose-diff>',
    ),
  );
  await served.setData("before", { name, text: BEFORE_MD });
  await served.setData("after", { name, text: AFTER_MD });

  const context = await browser.newContext({ viewport: { width: 390, height: 844 } });
  const page = await context.newPage();
  await openPage(page, served.url);

  const head = page.locator("#diff .lf-prose-diff-head");
  await expect(head.locator(".lf-prose-diff-name")).toHaveText(name);
  expect(await rootOverflow(page)).toBe(0);
  const title = await boxOf(head.locator(".lf-prose-diff-title"));
  const control = await boxOf(head.locator(".lf-prose-diff-toggle"));
  const frame = await boxOf(head);
  expect(title.x + title.width).toBeLessThanOrEqual(control.x);
  expect(control.x + control.width).toBeLessThanOrEqual(frame.x + frame.width);
});

test("a diff on a card draws and leaves the card whole", async ({ page, serve }) => {
  const served = await serve(
    leafPage(
      "Prose diff on a card",
      '<lf-board id="review-board"><lf-column id="review-column" label="Review">' +
        '<lf-card id="review-card" label="Readme review"><strong>Readme review</strong>' +
        '<lf-prose-diff id="card-diff" before="card-before" after="card-after"></lf-prose-diff>' +
        "</lf-card></lf-column></lf-board>",
    ),
  );
  await served.setData("card-before", { name: "readme.md", text: "Before text.\n" });
  await served.setData("card-after", { name: "readme.md", text: "After text.\n" });
  await openPage(page, served.url);

  await expect(page.locator("#card-diff ins")).toHaveText(["After text."]);
  await expect(page.locator("#review-card")).not.toHaveAttribute("data-lf-failed", "");
  await expect(page.locator("#review-card .lf-error")).toHaveCount(0);
});

const link = (name: string, words: string = "") =>
  `Consult [${name}](https://example.com/${name}).${words}`;
const doc = (...paragraphs: readonly string[]) =>
  `${["List of documents.", ...paragraphs, "End."].join("\n\n")}\n`;
const ALPHA = link("Alpha");
const BRAVO = link("Bravo");
const CHARLIE = link("Charlie");

test("a link or button in focus stays itself as the text changes around it", async ({
  page,
  serve,
}) => {
  const served = await serve(
    leafPage(
      "Prose diff focus",
      '<lf-prose-diff id="links-diff" before="links-before" after="links-after"></lf-prose-diff>',
    ),
  );
  const writeText = (name: string, text: string) =>
    served.setData(name, { name: "readme.md", text });

  await writeText("links-before", doc());
  await writeText("links-after", doc(ALPHA));
  await openPage(page, served.baseUrl);
  const diff = page.locator("#links-diff");
  const bravos = diff.getByRole("link", { name: "Bravo", exact: true });

  const focusThrough = async (
    original: readonly string[],
    behind: string,
    updated: readonly string[],
    arrived: () => Promise<void>,
  ) => {
    await writeText("links-after", doc(...original));
    const names = [...original.join("").matchAll(/\[(\w+)\]/g)].map((m) => m[1]!);
    await expect(diff.locator("a[href]")).toHaveText(names);
    await diff.getByRole("link", { name: behind, exact: true }).focus();
    await page.keyboard.press("Tab");
    await expect(page.locator(":focus")).toHaveText("Bravo");
    await page.evaluate(() => {
      (globalThis as { focusedLink?: Element | null }).focusedLink =
        document.activeElement;
    });
    await writeText("links-after", doc(...updated));
    await arrived();
    return page.evaluate(() => {
      const focused = document.activeElement;
      const links = [...document.querySelectorAll("#links-diff a[href]")];
      return [
        focused === (globalThis as { focusedLink?: Element | null }).focusedLink,
        focused?.textContent ?? null,
        focused?.getAttribute("href") ?? null,
        focused ? links.indexOf(focused) : -1,
      ];
    });
  };

  const bravo = ["Bravo", "https://example.com/Bravo"];

  // Paragraph arrives before it.
  expect(
    await focusThrough([ALPHA, BRAVO], "Alpha", [ALPHA, CHARLIE, BRAVO], () =>
      expect(diff.getByRole("link", { name: "Charlie" })).toBeVisible(),
    ),
  ).toEqual([true, ...bravo, 2]);

  // Its own paragraph gains words.
  expect(
    await focusThrough(
      [ALPHA, BRAVO, CHARLIE],
      "Alpha",
      [ALPHA, link("Bravo", " Revised guidance."), CHARLIE],
      () => expect(diff.getByText("Revised guidance.")).toBeVisible(),
    ),
  ).toEqual([true, ...bravo, 1]);

  // A copy of its paragraph arrives before it.
  expect(
    await focusThrough(
      [ALPHA, BRAVO, CHARLIE, BRAVO],
      "Charlie",
      [ALPHA, BRAVO, BRAVO, CHARLIE, BRAVO],
      () => expect(bravos).toHaveCount(3),
    ),
  ).toEqual([true, ...bravo, 4]);

  // Paragraph arrives before it as its own gains words -> focus drops rather than landing on Charlie.
  await focusThrough(
    [ALPHA, BRAVO],
    "Alpha",
    [ALPHA, CHARLIE, link("Bravo", " See revised guidance.")],
    () => expect(diff.getByText("See revised guidance.")).toBeVisible(),
  );
  await expect(diff.locator(":is(a, button):focus")).toHaveCount(0);

  // Equal count swap with reworded own paragraph -> focus drops.
  await focusThrough(
    [ALPHA, BRAVO],
    "Alpha",
    [link("Bravo", " Revised."), CHARLIE],
    () => expect(diff.getByRole("link", { name: "Charlie" })).toBeVisible(),
  );
  await expect(diff.locator(":is(a, button):focus")).toHaveCount(0);

  const form = (name: string, words: string = "") =>
    `<form action="https://example.com/${name}"><button>Show ${name}${words}</button></form>`;
  const catalog = (...books: readonly (readonly [string, string])[]) =>
    `<form id="catalog" action="https://example.com/choice">${books
      .map(
        ([book, words]) =>
          `<button name="book" value="${book}">Show ${book}${words}</button>`,
      )
      .join("")}</form>`;
  const pressThrough = async (
    original: readonly string[],
    updated: readonly string[],
  ) => {
    await writeText("links-after", doc(...original));
    const bravoButton = diff.getByRole("button", { name: "Show bravo", exact: true });
    await expect(bravoButton).toBeVisible();
    await bravoButton.focus();
    await page.keyboard.press("Shift+Tab");
    await page.keyboard.press("Tab");
    await expect(bravoButton).toBeFocused();
    await writeText("links-after", doc(...updated));
    await expect(diff.getByRole("button", { name: "Show bravo notes" })).toBeVisible();
  };

  await pressThrough([form("bravo")], [form("charlie"), form("bravo", " notes")]);
  await expect(diff.locator(":is(a, button):focus")).toHaveCount(0);

  await pressThrough(
    [form("bravo"), form("delta")],
    [form("charlie"), form("bravo", " notes")],
  );
  await expect(diff.locator(":is(a, button):focus")).toHaveCount(0);

  await pressThrough(
    [catalog(["bravo", ""], ["delta", ""])],
    [catalog(["charlie", ""], ["bravo", " notes"])],
  );
  await expect(diff.locator(":is(a, button):focus")).toHaveCount(0);
});

test("words typed in a diff's form join the draft where a new text redraws it", async ({
  page,
  serve,
}) => {
  const served = await serve(
    leafPage(
      "Prose diff form",
      '<lf-prose-diff id="form-diff" before="form-before" after="form-after"></lf-prose-diff>',
    ),
  );
  const writeText = (name: string, text: string) =>
    served.setData(name, { name: "readme.md", text });
  const asking = (label: string, words: string) =>
    `${words}\n\n<form><label>${label} <input name="${label}" autocomplete="off"></label></form>\n`;

  await writeText("form-before", "Opening words.\n");
  await writeText("form-after", asking("City", "Opening words."));
  await openPage(page, served.baseUrl);

  const diff = page.locator("#form-diff");
  const draft = panelField(page);
  await diff.getByLabel("City").click();
  await page.keyboard.type("Paris");
  await writeText("form-after", asking("City", "Closing words."));
  await expect(diff).toContainText("Closing");
  await expect(diff.getByLabel("City")).toHaveValue("Paris");
  await expect(draft).toHaveJSProperty("value", "");

  await page.evaluate(() => (document.activeElement as HTMLElement | null)?.blur());
  await writeText("form-after", asking("Town", "Closing words."));
  await expect(diff.getByLabel("Town")).toHaveValue("");
  await expect(draft).toHaveJSProperty("value", "City: Paris");

  await writeText("form-after", asking("Town", "Last words."));
  await expect(diff).toContainText("Last");
  await expect(draft).toHaveJSProperty("value", "City: Paris");
  await consumeBrowserErrors(page, { code: "words-left-screen", words: "Paris" });
});
