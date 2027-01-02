/** A formula's LaTeX, typeset as MathML the browser draws, reads as its source. */
import fs from "node:fs";
import path from "node:path";
import type * as Anchors from "../../in_page/anchors.ts";
import {
  boxOf,
  exportBundle,
  openPanelThread,
  openQuestions,
  openThreads,
  PANEL_THREAD,
  showTasks,
} from "../harness/actions.ts";
import { expect, test } from "../harness/fixtures.ts";
import { inPage } from "../harness/in-page.ts";
import { leafPage, runLeaf } from "../harness/serve.ts";
import { REPO_ROOT } from "../harness/session.ts";
import {
  openPage,
  rendered,
  select,
  sending,
  told,
  wordBox,
} from "../harness/waits.ts";
import { consumeBrowserErrors } from "../harness/watches.ts";

const anchors = inPage<typeof Anchors>("tests/in_page/anchors.js");

const terms = (count: number) =>
  Array.from({ length: count }, (_, n) => `a_{${n + 1}} x^{${n + 1}}`).join(" + ");
const LONG = terms(30);
const FOURTEEN = terms(14);

const display = (id: string, latex: string) =>
  `<pre id="${id}"><code class="language-math">${latex.replaceAll("&", "&amp;")}</code></pre>`;

const FORMULAS = leafPage(
  "Formulas",
  '<h1>Cost</h1><p id="cost">Each request costs <code class="language-math">' +
    "c(x) = h x + c_0</code> cached reads, over the run.</p>" +
    '<pre id="objective"><code class="language-math">' +
    "J(X) =\n\\frac{\\int_K^X c(x)\\,dx}{X - K}</code></pre>" +
    `<p id="series">The series runs <code class="language-math">${LONG}</code>.</p>`,
);

test(
  "a long formula wraps among words",
  { tag: "@webkit" },
  async ({ page, serve }) => {
    const served = await serve(FORMULAS);
    await openPage(page, served.url);
    const beyond = await page
      .locator("#series")
      .evaluate((p) => p.scrollWidth - p.clientWidth);
    expect(beyond).toBe(0);
  },
);

test(
  "a formula is drawn as MathML and quoted by its LaTeX",
  { tag: "@firefox" },
  async ({ page, serve }) => {
    const served = await serve(FORMULAS);
    await openPage(page, served.url);

    const drawn = await page.evaluate(() =>
      [...document.querySelectorAll("code.language-math")].map((code) => {
        const math = code.firstElementChild?.shadowRoot?.querySelector("math");
        return math
          ? {
              display: math.getAttribute("display"),
              height: math.getBoundingClientRect().height,
            }
          : null;
      }),
    );
    expect(drawn.map((formula) => formula && formula.display)).toEqual([
      null,
      "block",
      null,
    ]);
    expect(drawn.every((formula) => formula !== null && formula.height > 0)).toBe(true);
    expect(
      await page.evaluate(() => {
        const p = document.getElementById("series")!;
        return p.scrollWidth <= p.clientWidth;
      }),
    ).toBe(true);

    const cost = page.locator("#cost");
    const start = await wordBox(cost, "costs");
    const startY = start.y + start.height / 2;
    const formula = await page.locator("#cost code").boundingBox();
    if (!formula) throw new Error("missing #cost code bounding box");
    const end = await wordBox(cost, "cached");
    for (const [x, quote] of [
      [formula.x + formula.width / 2, "costs c(x) = h x + c_0"],
      [end.right - 1, "costs c(x) = h x + c_0 cached"],
    ] as const) {
      await page.evaluate(() => getSelection()?.removeAllRanges());
      await select(page, [start.x + 1, startY], [x, startY]);
      const anchor = await anchors.call("selectedPassage", page);
      expect(anchor?.quote).toBe(quote);
    }

    await page.evaluate(() => getSelection()?.removeAllRanges());
    await page.mouse.click(formula.x + formula.width / 2, startY);
    expect(await anchors.call("selectedPassage", page)).toBeNull();
  },
);

test(
  "a computer with no maths font downloads Leaf's for a formula alone",
  { tag: "@webkit" },
  async ({ page, serve }) => {
    // The computer running the test may have a maths font.
    await page.addInitScript(() => {
      const replaceSync = CSSStyleSheet.prototype.replaceSync;
      CSSStyleSheet.prototype.replaceSync = function (css) {
        replaceSync.call(this, css.replace(/local\("[^"]*"\), /g, ""));
      };
    });
    const downloads: string[] = [];
    page.on("request", (request) => {
      if (request.url().endsWith(".woff2")) downloads.push(request.url());
    });
    const plain = await serve(leafPage("Plain", "<h1>Proof</h1><p>None yet.</p>"));
    await openPage(page, plain.url);
    expect(downloads).toEqual([]);

    const formula = await serve(
      leafPage(
        "Formula",
        '<h1>Proof</h1><pre><code class="language-math">' +
          "\\left\\{\\begin{matrix} a \\\\ b \\\\ c \\\\ d \\end{matrix}\\right.</code></pre>",
      ),
    );
    await openPage(page, formula.url);
    expect(downloads).toHaveLength(1);
    await expect(page.locator("pre code math")).toHaveCSS("font-family", /^LeafMath,/);
  },
);

test("only an exported page with a formula carries the maths font, with its license", async ({
  isolatedSession,
  serve,
}) => {
  const font = fs
    .readFileSync(path.join(REPO_ROOT, "browser/vendor/stix-two-math.woff2"))
    .toString("base64");
  const license = "SIL OPEN FONT LICENSE Version 1.1";
  const exported = async (body: string, ...flags: string[]) => {
    // A package that Leaf doesn't ship, as the suite's own, might draw a formula.
    const served = await serve(leafPage("Export", `<h1>Cost</h1>${body}`), {
      packages: [],
    });
    const out = path.join(isolatedSession.dir, "export.html");
    await served.run(["page", "export", served.pageDir, "--out", out, ...flags]);
    return fs.readFileSync(out, "utf8");
  };
  const carried = (html: string) => [html.includes(font), html.includes(license)];
  const interactive = async (body: string) =>
    JSON.stringify(exportBundle(await exported(body, "--runtime"))).includes(font);

  const explained =
    "<p>Write <code>language-math</code>, or <code>$`x`$</code> in Markdown.</p>";
  expect(carried(await exported(explained))).toEqual([false, false]);
  expect(await interactive(explained)).toBe(false);

  const entity = '<p><code class="language&#45;math">\\sqrt{x}</code></p>';
  expect(carried(await exported(entity))).toEqual([true, true]);
  const markdown =
    '<lf-text-document id="notes" label="Notes" preview="markdown">' +
    "<pre>Takes $&#96;\\sqrt{x}&#96;$ days.</pre></lf-text-document>";
  expect(await interactive(markdown)).toBe(true);
  const script = '<script>document.querySelector("h1").title = "Cost";</script>';
  expect(await interactive(script)).toBe(true);
});

test(
  "a comment on one term of a formula names the term",
  { tag: ["@firefox", "@webkit"] },
  async ({ page, serve }) => {
    const served = await serve(FORMULAS);
    await openPage(page, served.url);
    const field = (name: string) => page.getByLabel(`Comment on “${name}”`);
    const highlight = async (name: string) => {
      // WebKit gets one `<math>` for each row a long formula could break into.
      const row = page.locator("#cost math").filter({ hasText: name }).first();
      const box = await wordBox(row, name);
      const y = box.y + box.height / 2;
      // `select` rounds its start down, and a press before the term takes the formula.
      await select(page, [box.x + 1, y], [box.right + 0.5, y]);
      await expect(field(name)).toBeVisible();
    };
    const write = async (name: string, words: string) => {
      await highlight(name);
      await page.keyboard.press("c");
      await expect(field(name)).toBeFocused();
      // The selection has gone, so the formula says what the comment is about.
      await expect(page.locator("#cost [data-lf-marked-drawing]")).toHaveAttribute(
        "data-lf-marked-drawing",
        "strong",
      );
      await page.keyboard.type(words);
      await page.keyboard.press("Escape");
    };

    // Each term of one formula has a draft of its own, which another term's leaves alone.
    await write("c", "Cost of what?");
    await write("h", "Per hour?");
    await page.reload();
    const sent = async () =>
      (await served.readEvents())
        .filter((event) => event.kind === "comment")
        .map(({ text, anchor }) => ({ text, anchor }));
    const said = (excerpt: string, text: string) => ({
      text,
      anchor: expect.objectContaining({
        element: "cost",
        quote: "c(x) = h x + c_0",
        shown: { excerpt },
      }),
    });
    for (const [name, words] of [
      ["c", "Cost of what?"],
      ["h", "Per hour?"],
    ] as const) {
      await highlight(name);
      await expect(field(name)).toHaveJSProperty("value", words);
      await page.keyboard.press("c");
      await expect(field(name)).toBeFocused();
      await page.keyboard.press("Enter");
      await expect.poll(async () => (await sent()).at(-1)).toEqual(said(name, words));
    }
    expect(await sent()).toHaveLength(2);
    await expect(page.locator("#cost [data-lf-marked-drawing]")).toHaveAttribute(
      "data-lf-marked-drawing",
      "strong",
    );

    // A press on the marked formula opens its thread, as one on marked words does.
    const card = page.locator(".lf-margin-preview .lf-page-thread");
    await page.keyboard.press("Escape");
    await page.keyboard.press("Escape");
    await expect(card).toBeHidden();
    await page.locator("#cost code").click();
    await expect(card).toBeVisible();
    // Both threads light the one formula, so each card says which term it is about.
    const term = card.locator(".lf-thread-quote");
    await expect(term).toBeVisible();
    await expect(term).toHaveText(/^[ch]$/);

    const box = await wordBox(page.locator("#objective math"), "J");
    const y = box.y + box.height / 2;
    await select(page, [box.x + 1, y], [box.right + 0.5, y]);
    await expect(field("J")).toBeVisible();
    await page.keyboard.press("c");
    await expect(field("J")).toBeFocused();
    await expect(page.locator("#objective [data-lf-marked-drawing]")).toHaveAttribute(
      "data-lf-marked-drawing",
      "strong",
    );

    // The room beside a display formula is no part of its mark.
    await page.keyboard.type("Of what?");
    await sending(page, "the display formula", () => page.keyboard.press("Enter"));
    await page.keyboard.press("Escape");
    await page.keyboard.press("Escape");
    await expect(card).toBeHidden();
    const block = await boxOf(page.locator("#objective"));
    await page.mouse.move(block.x + 20, y);
    await rendered(page);
    await expect(page.locator("[data-lf-over-mark]")).toHaveCount(0);
    await page.mouse.move(box.x + box.width / 2, y);
    await expect(page.locator("[data-lf-over-mark]")).toHaveCount(1);
  },
);

test(
  "a numbered formula has its number at the block's right edge",
  { tag: ["@firefox", "@webkit"] },
  async ({ browser, serve }) => {
    const served = await serve(
      leafPage(
        "Numbered formulas",
        "<h1>Cost</h1>" +
          display("short", "a = b \\tag{1}") +
          display("longer", "J(X) = \\frac{\\int_K^X c(x)\\,dx}{X - K} \\tag{2}") +
          display("rows", "\\begin{align} a &= b \\\\ c &= d \\end{align}") +
          display("wide", `${LONG} \\tag{3}`) +
          display("last", "a = b") +
          display("margin", `${FOURTEEN} \\tag{4}`) +
          display("plain", FOURTEEN),
      ),
    );
    const page = await openPage(
      await browser.newPage({ viewport: { width: 390, height: 844 }, hasTouch: true }),
      served.url,
    );
    const gaps = await page.evaluate(() =>
      [...document.querySelectorAll("pre > code")].flatMap((block) => {
        const pre = block.parentElement!;
        pre.scrollLeft = pre.scrollWidth;
        const room = parseFloat(getComputedStyle(block).paddingRight);
        const edge = pre.getBoundingClientRect().right - room;
        const root = block.querySelector("span")!.shadowRoot!;
        return [...root.querySelectorAll("mtr > :last-child > mtext")].map((number) =>
          Math.abs(edge - number.getBoundingClientRect().right),
        );
      }),
    );
    expect(gaps).toHaveLength(6);
    expect(Math.max(...gaps)).toBeLessThan(2);

    // One Tab stop takes the keyboard to a wide formula and scrolls it.
    const wide = page.locator("#wide");
    await wide.evaluate((el) => void (el.scrollLeft = 0));
    await page.locator("#rows").focus();
    await page.keyboard.press("Tab");
    await expect(wide).toBeFocused();
    for (let n = 0; n < 5; n++) await page.keyboard.press("ArrowRight");
    await expect.poll(() => wide.evaluate((el) => el.scrollLeft)).toBeGreaterThan(100);
    await page.keyboard.press("Tab");
    await expect(page.locator("#last")).toBeFocused();

    // A tap shows Copy over the end of a block's first line, clear of a number.
    const copy = page.locator(".lf-chrome .lf-code-copy");
    for (const id of ["wide", "short"]) {
      const block = page.locator(`#${id}`);
      await block.evaluate((el) => void (el.scrollLeft = el.scrollWidth));
      await block.tap();
      await expect(copy, id).toBeVisible();
      const { x, width } = (await block.locator("mtext").last().boundingBox())!;
      await expect
        .poll(async () => (await copy.boundingBox())?.x, { message: id })
        .toBeGreaterThan(x + width);
    }

    // Where the page has a margin, a numbered equation wider than the text takes the room
    // it needs there and shows whole, as one without a number does.
    await page.setViewportSize({ width: 1200, height: 844 });
    const text = (await page.locator("#short").boundingBox())!.width;
    for (const id of ["margin", "plain"]) {
      const block = page.locator(`#${id}`);
      await expect
        .poll(async () => (await block.boundingBox())!.width, { message: id })
        .toBeGreaterThan(text + 50);
      expect(await block.evaluate((el) => el.scrollWidth - el.clientWidth), id).toBe(0);
    }
  },
);

test(
  "a thread on a display formula is headed by its first row, in the room of three lines",
  { tag: ["@firefox", "@webkit"] },
  async ({ page, serve }) => {
    const rows = Array.from({ length: 9 }, (_, n) => `a_${n} &= \\frac{b_${n}}{2}`);
    // Each with the most lines of words its head may be as tall as: a first row, which a
    // fraction makes two, or what three lines have room for.
    const heads: [string, number][] = [
      ["a = b \\tag{1}", 2],
      ["\\begin {equation} a = b \\end {equation}", 2],
      [`\\begin{align} ${rows.join(" \\\\ ")} \\tag{3} \\end{align}`, 2.5],
      [`\\begin{gather} ${LONG} \\\\ = c \\end{gather}`, 2],
      ["\\begin{CD} A @>a>> B \\end{CD}", 2],
      [LONG, 2],
      [`\\begin{pmatrix} ${rows.join(" \\\\ ")} \\end{pmatrix}`, 3.5],
    ];
    const formulas = heads.map(([latex]) => latex);
    const served = await serve(
      leafPage(
        "Derivation",
        "<h1>Cost</h1>" + formulas.map((f, n) => display(`f${n}`, f)).join(""),
      ),
    );
    const on = (n: number, shown = {}) =>
      served.postEvent({
        kind: "comment",
        revision: 1,
        text: "Why?",
        anchor: { element: `f${n}`, quote: formulas[n]!, ...shown },
      });
    const threads = [];
    for (const n of formulas.keys()) threads.push(await on(n));
    const term = await on(2, { shown: { excerpt: "a8" } });
    await openPage(page, served.url);
    for (const [n, { id }] of threads.entries()) {
      const view = await openPanelThread(page, id);
      const quote = view.locator(".lf-thread-quote");
      await expect(quote.locator("math").first()).toBeVisible();
      await expect
        .poll(
          () =>
            quote.evaluate(
              (el) => el.clientHeight / parseFloat(getComputedStyle(el).lineHeight),
            ),
          { message: formulas[n]! },
        )
        .toBeLessThan(heads[n]![1]);
      expect(await view.evaluate((el) => el.scrollWidth - el.clientWidth)).toBe(0);
      await openThreads(page);
    }
    const view = await openPanelThread(page, term.id);
    await expect(view.locator(".lf-thread-quote")).toHaveText("a8");
  },
);

test(
  "a display formula takes its width in a table cell or flex row, and scrolls where it can't",
  { tag: ["@firefox", "@webkit"] },
  async ({ page, serve }) => {
    const cell = (formula: string) =>
      `<table><tr><td>${formula}</td><td>Words</td></tr></table>`;
    const row = (formula: string) =>
      `<div style="display: flex; gap: 8px"><p>Words</p>${formula}</div>`;
    const served = await serve(
      leafPage(
        "Formulas beside words",
        "<h1>Cost</h1>" +
          cell(display("cell", "a = b \\tag{7}")) +
          row(display("flex", "a = b + c \\tag{8}")) +
          cell(display("wide-cell", LONG)) +
          row(display("wide-flex", LONG)) +
          row(`<div>${display("wide-nested", LONG)}</div>`),
      ),
    );
    await openPage(page, served.url);
    const blocks = await page.evaluate(() =>
      [...document.querySelectorAll("pre")].map((pre) => {
        pre.scrollLeft = pre.scrollWidth;
        const code = pre.querySelector("code")!;
        const math = code.querySelector("span")!.shadowRoot!.querySelector("math")!;
        const room = parseFloat(getComputedStyle(code).paddingRight);
        const end = pre.getBoundingClientRect().right - room;
        return {
          id: pre.id,
          scrolls: pre.scrollWidth > pre.clientWidth,
          readable: pre.clientWidth > 60,
          clearOfCopy: room > 0 && math.getBoundingClientRect().right < end + 2,
        };
      }),
    );
    expect(blocks).toEqual([
      { id: "cell", scrolls: false, readable: true, clearOfCopy: true },
      { id: "flex", scrolls: false, readable: true, clearOfCopy: true },
      { id: "wide-cell", scrolls: true, readable: true, clearOfCopy: true },
      { id: "wide-flex", scrolls: true, readable: true, clearOfCopy: true },
      { id: "wide-nested", scrolls: true, readable: true, clearOfCopy: true },
    ]);
    expect(
      await page.evaluate(() => document.documentElement.scrollWidth - innerWidth),
    ).toBeLessThanOrEqual(0);
  },
);

test("travel reaches a comment on a formula alone", async ({ page, serve }) => {
  const served = await serve(
    leafPage(
      "Formula far down",
      '<h1>Cost</h1><div style="height: 300vh"></div>' +
        '<p id="cost">Each request costs <code class="language-math">' +
        "c(x) = h x + c_0</code> cached reads.</p>",
    ),
  );
  await served.postEvent({
    kind: "comment",
    revision: 1,
    text: "Per request?",
    anchor: { element: "cost", quote: "c(x) = h x + c_0" },
  });
  await openPage(page, served.baseUrl);
  const formula = page.locator("#cost code");
  await expect(formula).not.toBeInViewport();
  await page.keyboard.press("t");
  await expect(formula).toBeInViewport();
});

test("a formula temml refuses keeps its source and says why", async ({
  page,
  serve,
}) => {
  const served = await serve(
    leafPage(
      "Refused formula",
      '<p id="broken">Half of <code class="language-math">\\frac{a}{</code>.</p>',
    ),
  );
  await openPage(page, served.url);
  await consumeBrowserErrors(page, "Unexpected end of input");
  const code = page.locator("#broken code");
  expect(
    await code.evaluate((el: HTMLElement) => [
      el.innerHTML,
      el.dataset["lfFormula"] ?? null,
    ]),
  ).toEqual(["\\frac{a}{", null]);
});

test("echoed formulas typeset canonically and follow live revisions", async ({
  isolatedSession,
  page,
  serve,
}) => {
  const served = await serve(leafPage("Formula echoes", "<h1>Formula echoes</h1>"), {
    packages: ["default", "reading"],
    reading: true,
  });
  const media = JSON.parse(
    await runLeaf(
      ["page", "media", served.pageDir, path.join(REPO_ROOT, "browser", "icon.svg")],
      isolatedSession.env,
    ),
  ) as { files: readonly { path: string }[] };
  const imagePath = media.files[0]?.path;
  if (!imagePath) throw new Error("leaf page media returned no path");

  const body = `
      <h1>Formula echoes</h1>
      <lf-toc id="toc" open></lf-toc>
      <section id="sec-math">
        <h2>Rate <code class="language-math">x^2</code></h2>
        <figure id="fig-math">
          <img id="img-math" src="${imagePath}" alt="Curve">
          <figcaption>Compare <code class="language-math">x^2</code> with <code class="language-math">x^2</code></figcaption>
        </figure>
        <lf-group id="q-math">
          <h3>Keep <code class="language-math">\\alpha + \\beta</code>?</h3>
          <lf-options id="opt-math">
            <lf-option id="opt-yes">Use <code class="language-math">x^2</code></lf-option>
            <lf-option id="opt-no">Keep <code class="language-math">\\frac{a}{</code></lf-option>
          </lf-options>
        </lf-group>
      </section>
      <section id="sec-rev">
        <h2><code class="language-math">x^2</code></h2>
      </section>
    `;
  const stamped = await served.publish(
    2,
    leafPage("Formula echoes", body),
    "Formula echoes",
  );
  const { id: threadId } = await served.postEvent({
    kind: "comment",
    revision: stamped.revision,
    text: "```math\nE = mc^2\n```",
    anchor: { element: "fig-math" },
  });
  await openPage(page, served.baseUrl);
  // The malformed option formula reports once from its authored element, never again
  // from echoes.
  await consumeBrowserErrors(page, "Unexpected end of input");

  const mathInfo = (selector: string) =>
    page.evaluate(
      (sel: string) =>
        [...document.querySelectorAll<HTMLElement>(sel)].map((code) => ({
          text: code.textContent,
          formula: code.dataset["lfFormula"] ?? null,
          hasMath: Boolean(code.firstElementChild?.shadowRoot?.querySelector("math")),
          bg: getComputedStyle(code).backgroundColor,
        })),
      selector,
    );

  // 1. TOC heading echo typesets as MathML with transparent background and LaTeX text.
  const tocSel = '#toc a[href="#sec-math"] .lf-phrasing code.language-math';
  await expect(page.locator(`${tocSel}[data-lf-formula="inline"]`)).toHaveCount(1);
  expect(await mathInfo(tocSel)).toEqual([
    {
      text: "x^2",
      formula: "inline",
      hasMath: true,
      bg: "rgba(0, 0, 0, 0)",
    },
  ]);

  // 2. Repeated identical formulas in figure caption echo cleanly in MediaViewer.
  await page.locator("#img-math").click();
  const viewer = page.getByRole("dialog", { name: "Image viewer" });
  await expect(viewer).toBeVisible();
  const capSel = ".lf-media-viewer-caption .lf-phrasing code.language-math";
  await expect(page.locator(`${capSel}[data-lf-formula="inline"]`)).toHaveCount(2);
  const capEntries = await mathInfo(capSel);
  expect(capEntries).toHaveLength(2);
  expect(capEntries.every((e) => e.hasMath && e.text === "x^2")).toBe(true);
  await page.keyboard.press("Escape");
  await expect(viewer).toBeHidden();

  // 3. Threads list row echoes the message's inline formula as MathML.
  await openThreads(page);
  const row = page.locator(`.lf-fp-thread[data-lf-key="${threadId}"]`);
  const rowSel = `.lf-fp-thread[data-lf-key="${threadId}"] .lf-phrasing code.language-math`;
  await expect(row.locator('code.language-math[data-lf-formula="inline"]')).toHaveCount(
    1,
  );
  expect((await mathInfo(rowSel))[0]?.hasMath).toBe(true);
  await openPanelThread(page, threadId);
  await expect(
    page.locator(
      `${PANEL_THREAD} .lf-quote-label .lf-phrasing code.language-math[data-lf-formula="inline"]`,
    ),
  ).toHaveCount(2);

  // 4. The Questions row, which then names the answer in plain words.
  await page.locator(".lf-fp-exit").click();
  await openQuestions(page);
  const card = page.locator('.lf-fp-work-item[data-lf-key="widget:opt-math"]');
  await expect(
    card.locator(
      '.lf-fp-work-name .lf-phrasing code.language-math[data-lf-formula="inline"]',
    ),
  ).toHaveCount(1);
  await card.locator(".lf-fp-work-line").press("Enter");
  await page.keyboard.press("1");
  await openQuestions(page);
  await showTasks(page);
  await expect(card.locator(".lf-fp-said")).toHaveText("Answered: Use x^2");
  await page.locator(".lf-fp-exit").click();

  // 5. Live revisions on a trailing heading (`x^2` → `\frac{a}{b}` → plain
  // `<code>hello</code>`) leave no stale shadow root or `data-lf-formula` in the TOC
  // echo.
  const indexPath = path.join(served.pageDir, "index.html");
  const current = fs.readFileSync(indexPath, "utf8");
  fs.writeFileSync(
    indexPath,
    current.replace(
      '<h2><code class="language-math">x^2</code></h2>',
      '<h2><code class="language-math">\\frac{a}{b}</code></h2>',
    ),
    "utf8",
  );
  await told(page);
  await page.waitForFunction(() => {
    const code = document.querySelector<HTMLElement>(
      '#toc a[href="#sec-rev"] .lf-phrasing code.language-math',
    );
    return (
      code?.textContent === "\\frac{a}{b}" &&
      code.dataset["lfFormula"] === "inline" &&
      Boolean(code.firstElementChild?.shadowRoot?.querySelector("math"))
    );
  });

  const revised = fs.readFileSync(indexPath, "utf8");
  fs.writeFileSync(
    indexPath,
    revised.replace(
      '<h2><code class="language-math">\\frac{a}{b}</code></h2>',
      "<h2><code>hello</code></h2>",
    ),
    "utf8",
  );
  await told(page);
  await page.waitForFunction(() => {
    const code = document.querySelector<HTMLElement>(
      '#toc a[href="#sec-rev"] .lf-phrasing code',
    );
    return (
      code?.textContent === "hello" &&
      !code.classList.contains("language-math") &&
      !code.hasAttribute("data-lf-formula") &&
      !code.firstElementChild?.shadowRoot
    );
  });
});
