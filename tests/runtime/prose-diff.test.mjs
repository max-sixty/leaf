/* Structured rendered-Markdown diffing (packages/diff/widgets/prose-diff.ts):
   reflow invariance, table column preservation, valid inline tag reconstruction,
   style/href marks, nested lists/details, code block line diffing, and unchanged-block
   folding. */
import assert from "node:assert/strict";
import test from "node:test";
import { Html, Schema } from "/vendor/effect-ui.js";
import { widgetProps } from "/runtime/effect-widget.js";
import { walkSource } from "/runtime/readings/authored-tree.js";
import { mountTree } from "./mount-tree.mjs";
import { afterDraw } from "/runtime/readings/effect-root.js";
import { adoptRegistry } from "/runtime/state/registry.js";
import {
  readApplicationPresentation,
  whenApplicationPresented,
} from "/runtime/state/semantic-state.js";
import { defineTestWidget } from "./test-widgets.mjs";
import "./boot.mjs";
import temml from "/vendor/temml.esm.js";
import {
  buildFoldedProseTree,
  diffProseFragments,
} from "../../packages/diff/widgets/prose-diff.js";
import { ProseDiff } from "../../packages/diff/widgets/lf-prose-diff.js";

/** @param {string} html */
function frag(html) {
  const tpl = document.createElement("template");
  tpl.innerHTML = html;
  return tpl.content;
}

/** @param {ReturnType<typeof diffProseFragments>} result */
function containerOf(result) {
  const box = document.createElement("div");
  for (const block of result.blocks) box.append(block.node);
  return box;
}

test("ignores Markdown hard-wrap reflow inside prose paragraphs", () => {
  const before = frag(
    "<p>At the end of each turn, sparkjoy asks the model whether to compact and, if so, compacts the session.</p>",
  );
  const after = frag(
    "<p>At the end of each turn, sparkjoy asks the model whether to compact and, if so,\ncompacts the session.</p>",
  );
  const res = diffProseFragments(before, after, document);
  assert.equal(res.changedBlocks, 0);
  assert.equal(res.unchangedBlocks, 1);
  const box = containerOf(res);
  assert.equal(box.querySelectorAll("del, ins").length, 0);
});

test("keeps repeated-word table headers aligned without shifting columns", () => {
  const before = frag(`
    <table>
      <thead><tr>
        <th>model</th>
        <th>a cached read, per 1M tokens</th>
        <th>a cache write, in cached reads</th>
        <th>an output token, in cached reads</th>
        <th>a compaction's fixed cost</th>
        <th>most efficient threshold, X*(0.5)</th>
      </tr></thead>
      <tbody><tr>
        <td>Opus 5.5</td><td>$0.20</td><td>40</td><td>100</td><td>$0.95</td><td>380k</td>
      </tr></tbody>
    </table>
  `);
  const after = frag(`
    <table>
      <thead><tr>
        <th>Model</th>
        <th>Cached read (per 1M tokens)</th>
        <th>Cache write (in cached reads)</th>
        <th>Output token (in cached reads)</th>
        <th>Fixed compaction cost</th>
        <th>Most efficient threshold, X*(0.5)</th>
      </tr></thead>
      <tbody><tr>
        <td>Opus 5.5</td><td>$0.20</td><td>40</td><td>100</td><td>$0.95</td><td>380k</td>
      </tr></tbody>
    </table>
  `);
  const res = diffProseFragments(before, after, document);
  assert.equal(res.changedBlocks, 1);
  const box = containerOf(res);
  assert.equal(box.querySelectorAll("thead tr th").length, 6);
  assert.equal(box.querySelectorAll("tbody tr td").length, 6);
  assert.equal(box.querySelectorAll("tbody del, tbody ins").length, 0);
});

test("marks formatting swaps and href-only link changes with valid nesting", () => {
  const before = frag(
    `<p>Mark this as <em>important</em> and read <a href="https://example.com/v1">the guide</a>.</p>`,
  );
  const after = frag(
    `<p>Mark this as <strong>important</strong> and read <a href="https://example.com/v2">the guide</a>.</p>`,
  );
  const res = diffProseFragments(before, after, document);
  assert.equal(res.changedBlocks, 1);
  const box = containerOf(res);
  const attrs = [...box.querySelectorAll(".lf-prose-diff-attr")];
  assert.equal(attrs.length, 2);
  assert.equal(attrs[0]?.querySelector("strong")?.textContent, "important");
  assert.equal(attrs[0]?.querySelector("em"), null);
  assert.equal(
    attrs[1]?.querySelector("a")?.getAttribute("href"),
    "https://example.com/v2",
  );
});

test("replaces rewritten sentences whole without shredding across shared words", () => {
  const before = frag(
    "<p>The old cache eviction timer checked memory pressure in the background to flush cold entries of every worker before a timeout.</p>",
  );
  const after = frag(
    "<p>A new connection pool routes requests in the foreground to keep latency of every worker flat under a burst.</p>",
  );
  const res = diffProseFragments(before, after, document);
  const box = containerOf(res);
  assert.equal(box.querySelectorAll("del").length, 1);
  assert.equal(box.querySelectorAll("ins").length, 1);
});

test("marks a block only one text holds with a block-level del or ins around it", () => {
  // An inline `ins` around a paragraph splits into an empty marked line on each side.
  const before = frag(`
    <p>Stays.</p>
    <p>Dropped entirely, with nothing in common.</p>
    <ul><li>first</li><li>second</li></ul>
  `);
  const after = frag(`
    <p>Stays.</p>
    <table><tbody><tr><td>new</td></tr></tbody></table>
    <ul><li>first</li><li><p>a loose new item</p></li><li>second</li></ul>
  `);
  const box = containerOf(diffProseFragments(before, after, document));
  const del = box.querySelector(":scope > del.lf-prose-diff-block-del");
  assert.equal(del?.firstElementChild?.localName, "p");
  const ins = box.querySelector(":scope > ins.lf-prose-diff-block-ins");
  assert.equal(ins?.firstElementChild?.localName, "table");
  const item = box.querySelector("ul > li > ins.lf-prose-diff-block-ins");
  assert.equal(item?.firstElementChild?.localName, "p");
  for (const mark of box.querySelectorAll("del, ins")) {
    if (mark.querySelector("p, table, ul, ol, blockquote, pre, div")) {
      assert.match(mark.className, /^lf-prose-diff-block-(del|ins)$/);
    }
  }
});

test("diffs code blocks by line, nested list items, details auto-open, and strips ids", () => {
  const before = frag(`
    <h2 id="intro">Intro</h2>
    <ul>
      <li>Top item<ul><li>Old child</li></ul></li>
    </ul>
    <details>
      <summary>Details</summary>
      <pre><code class="language-js">const a = 1;\nconst b = 2;\n</code></pre>
    </details>
  `);
  const after = frag(`
    <h2 id="intro">Intro</h2>
    <ul>
      <li>Top item<ul><li>New child</li></ul></li>
    </ul>
    <details>
      <summary>Details</summary>
      <pre><code class="language-js">const a = 1;\nconst b = 3;\n</code></pre>
    </details>
  `);
  const res = diffProseFragments(before, after, document);
  assert.equal(res.changedBlocks, 2);
  assert.equal(res.unchangedBlocks, 1);
  const box = containerOf(res);
  assert.equal(box.querySelector("[id]"), null);
  assert.equal(box.querySelector("details")?.hasAttribute("open"), true);
  assert.equal(box.querySelector("pre del")?.textContent, "const b = 2;\n");
  assert.equal(box.querySelector("pre ins")?.textContent, "const b = 3;\n");
  assert.equal(box.querySelector("ul ul del")?.textContent, "Old");
  assert.equal(box.querySelector("ul ul ins")?.textContent, "New");
});

test("folds long runs of unchanged blocks outside 1-block context", () => {
  const before = frag(
    Array.from({ length: 10 }, (_, i) => `<p>Paragraph ${i} stays.</p>`).join(""),
  );
  const after = frag(
    Array.from({ length: 10 }, (_, i) =>
      i === 5 ? `<p>Paragraph ${i} changed.</p>` : `<p>Paragraph ${i} stays.</p>`,
    ).join(""),
  );
  const res = diffProseFragments(before, after, document);
  const folded = buildFoldedProseTree(res.blocks, document, 1, 3);
  const box = document.createElement("div");
  box.append(folded);
  const folds = [...box.querySelectorAll("details.lf-prose-diff-fold")];
  // Blocks 0..3 (4 blocks) folded, 4-5-6 shown, blocks 7..9 (3 blocks) folded
  assert.equal(folds.length, 2);
  assert.equal(folds[0]?.querySelector("summary")?.textContent, "4 unchanged sections");
  assert.equal(folds[1]?.querySelector("summary")?.textContent, "3 unchanged sections");
  assert.equal(box.querySelectorAll(":scope > p").length, 3);

  // Restoring open folds by data-lf-fold-key preserves reader-expanded sections across edits elsewhere.
  const firstKey = folds[0]?.dataset.lfFoldKey;
  assert.ok(firstKey);
  const afterEdit = frag(
    Array.from({ length: 10 }, (_, i) =>
      i === 5 ? `<p>Paragraph ${i} changed again.</p>` : `<p>Paragraph ${i} stays.</p>`,
    ).join(""),
  );
  const res2 = diffProseFragments(before, afterEdit, document);
  const folded2 = buildFoldedProseTree(
    res2.blocks,
    document,
    1,
    3,
    new Set([firstKey]),
  );
  const box2 = document.createElement("div");
  box2.append(folded2);
  const folds2 = [...box2.querySelectorAll("details.lf-prose-diff-fold")];
  assert.equal(folds2.length, 2);
  assert.equal(folds2[0]?.open, true);
  assert.equal(folds2[1]?.open, false);
});

test("folds a top-level list's unchanged items, keeping its numbering", () => {
  const items = (changed = -1) =>
    Array.from(
      { length: 9 },
      (_, i) => `<li>Item ${i + 1}${i === changed ? " edited" : ""}.</li>`,
    ).join("");
  /** @param {string} before @param {string} after */
  const folded = (before, after) => {
    const res = diffProseFragments(frag(before), frag(after), document);
    const box = document.createElement("div");
    box.append(buildFoldedProseTree(res.blocks, document, 1, 3));
    return box;
  };
  /** Each top-level child: a fold's item numbers, or a block's tag, start and size. */
  const shape = (/** @type {Element} */ box) =>
    [...box.children].map((child) =>
      child.localName === "details"
        ? `fold ${[...child.querySelectorAll("li")].map((li) => li.textContent?.match(/\d+/)?.[0]).join(",")}`
        : `${child.localName}${child.hasAttribute("start") ? `@${child.getAttribute("start")}` : ""} ${child.children.length}`,
    );

  // An unchanged list beside a change shows only its nearest item.
  const beside = folded(
    `<ol>${items()}</ol><p>Old closing.</p>`,
    `<ol>${items()}</ol><p>New closing.</p>`,
  );
  assert.deepEqual(shape(beside), ["fold 1,2,3,4,5,6,7,8", "ol@9 1", "p 2"]);
  // A list with one changed item folds the items away from it on both sides.
  const within = folded(`<ol>${items()}</ol>`, `<ol>${items(4)}</ol>`);
  assert.deepEqual(shape(within), ["fold 1,2,3", "ol@4 3", "fold 7,8,9"]);
  const foldedLists = within.querySelectorAll("details ol");
  assert.equal(foldedLists[0]?.hasAttribute("start"), false);
  assert.equal(foldedLists[1]?.getAttribute("start"), "7");
});

test("detects indentation-only changes in code blocks nested in lists and blockquotes", () => {
  const before = frag(`
    <ul>
      <li>
        <p>First line wraps cleanly here.</p>
        <pre><code>def f():\n    return 1\n</code></pre>
      </li>
    </ul>
    <blockquote>
      <pre><code>key:\n  val: 1\n</code></pre>
    </blockquote>
  `);
  const after = frag(`
    <ul>
      <li>
        <p>First line wraps\ncleanly here.</p>
        <pre><code>def f():\n        return 1\n</code></pre>
      </li>
    </ul>
    <blockquote>
      <pre><code>key:\n    val: 1\n</code></pre>
    </blockquote>
  `);
  const res = diffProseFragments(before, after, document);
  assert.equal(res.changedBlocks, 2);
  const box = containerOf(res);
  // Reflow-only sibling paragraph inside the list item still produces zero diff marks.
  assert.equal(box.querySelectorAll("li > p del, li > p ins").length, 0);
  // Both nested code blocks report the indentation diff.
  assert.equal(box.querySelector("li pre del")?.textContent, "    return 1\n");
  assert.equal(box.querySelector("li pre ins")?.textContent, "        return 1\n");
  assert.equal(box.querySelector("blockquote pre del")?.textContent, "  val: 1\n");
  assert.equal(box.querySelector("blockquote pre ins")?.textContent, "    val: 1\n");
});

/** @param {Element} root */
function assertAllFormulasTypeset(root) {
  const formulas = [...root.querySelectorAll("code.language-math")];
  assert.ok(formulas.length > 0);
  for (const code of formulas) {
    temml.renderToString(code.textContent ?? "", {
      displayMode: code.parentElement?.localName === "pre",
      wrap: "tex",
      throwOnError: true,
    });
  }
}

test("diffs inline code.language-math atomically without splitting formulas", () => {
  const before = frag(`
    <p>Context starts at <code class="language-math">K</code> and grows by <code class="language-math">g</code>.</p>
    <p>Use <code>X*(0)</code>, max, <code>β = 0.75</code>, <code>x</code>, and <code class="language-math">x^2</code> beside <code class="language-math">y = 2</code>.</p>
    <p>Threshold <code class="language-math">K</code> stays.</p>
    <p>Icon \uE000 becomes a formula.</p>
    <table>
      <thead><tr><th>Most efficient threshold, X*(0.5)</th></tr></thead>
      <tbody><tr><td><code>c(x) = h x + c_0</code></td></tr></tbody>
    </table>
  `);
  const after = frag(`
    <p>Context begins at <code class="language-math">K</code> and grows by <code class="language-math">g</code>.</p>
    <p>Use <code class="language-math">X^*(0)</code>, <code class="language-math">\\max</code>, <code class="language-math">\\beta = 0.75</code>, <code class="language-math">x</code>, and <code class="language-math">x^3</code> beside <code class="language-math">y = 2</code>.</p>
    <p>Threshold <strong><code class="language-math">K</code></strong> stays.</p>
    <p>Icon <code class="language-math">a</code> becomes a formula.</p>
    <table>
      <thead><tr><th>Most efficient threshold, <code class="language-math">X^*(0.5)</code></th></tr></thead>
      <tbody><tr><td><code class="language-math">c(x) = h\\,x + c_0</code></td></tr></tbody>
    </table>
  `);
  const res = diffProseFragments(before, after, document);
  assert.equal(res.changedBlocks, 5);
  const box = containerOf(res);
  assertAllFormulasTypeset(box);

  const [p1, p2, p3, p4, table] = [...box.children];
  // Unchanged inline formulas in a changed sentence stay bare without diff marks.
  assert.deepEqual(
    [...p1.querySelectorAll("code.language-math")].map((el) => [
      el.parentElement?.localName,
      el.textContent,
    ]),
    [
      ["p", "K"],
      ["p", "g"],
    ],
  );
  // Plain text, plain code, and changed formulas replace whole units; unchanged y = 2 stays intact.
  assert.deepEqual(
    [...p2.querySelectorAll("del")].map((el) => el.innerHTML),
    [
      "<code>X*(0)</code>",
      "max",
      "<code>β = 0.75</code>",
      "<code>x</code>",
      '<code class="language-math">x^2</code>',
    ],
  );
  assert.deepEqual(
    [...p2.querySelectorAll("ins")].map((el) => el.innerHTML),
    [
      '<code class="language-math">X^*(0)</code>',
      '<code class="language-math">\\max</code>',
      '<code class="language-math">\\beta = 0.75</code>',
      '<code class="language-math">x</code>',
      '<code class="language-math">x^3</code>',
    ],
  );
  const yFormula = [...p2.querySelectorAll("code.language-math")].find(
    (el) => el.textContent === "y = 2",
  );
  assert.equal(yFormula?.parentElement?.localName, "p");

  // Formatting swap around an unchanged formula marks .lf-prose-diff-attr.
  assert.equal(
    p3.querySelector(".lf-prose-diff-attr strong > code.language-math")?.textContent,
    "K",
  );
  // A formula replacing a literal PUA character (\uE000) does not collide with its sentinel.
  assert.equal(p4.querySelector("del")?.textContent, "\uE000");
  assert.equal(p4.querySelector("ins > code.language-math")?.textContent, "a");

  // Table header and cell formulas stay whole.
  assert.equal(table.querySelector("th del")?.textContent, "X*(0.5)");
  assert.equal(
    table.querySelector("th ins > code.language-math")?.textContent,
    "X^*(0.5)",
  );
  assert.equal(table.querySelector("td del > code")?.textContent, "c(x) = h x + c_0");
  assert.equal(
    table.querySelector("td ins > code.language-math")?.textContent,
    "c(x) = h\\,x + c_0",
  );
});

test("diffs display math blocks atomically and ignores line-wrap reflows without comments", () => {
  const before = frag(`
    <pre><code class="language-math">c(x) = h\\,x +\nc_0\n</code></pre>
    <pre><code class="language-math">15\\% +\n5\\%\n</code></pre>
    <pre><code class="language-math">a % keep\n+ b\n</code></pre>
    <pre><code class="language-math">J(X) = \\frac{g\\,F(X)}{X - K}\n</code></pre>
    <pre><code>y = m x + b\n</code></pre>
  `);
  const after = frag(`
    <pre><code class="language-math">c(x) = h\\,x + c_0\n</code></pre>
    <pre><code class="language-math">15\\% + 5\\%\n</code></pre>
    <pre><code class="language-math">a % keep + b\n</code></pre>
    <pre><code class="language-math">J(X) = \\frac{g\\,F(X) + \\int_K^X c(x)\\,dx}{\\int_K^X \\eta(x)\\,dx}\n</code></pre>
    <pre><code class="language-math">y = m x + b\n</code></pre>
  `);
  const res = diffProseFragments(before, after, document);
  assert.deepEqual(
    res.blocks.map((block) => block.changed),
    [false, false, true, true, true],
  );
  const box = containerOf(res);
  assert.equal(box.querySelector("pre.lf-prose-diff-pre"), null);
  assertAllFormulasTypeset(box);

  // Changed display math wraps whole before/after <pre><code class="language-math"> blocks.
  const changedEq = res.blocks[3].node;
  assert.equal(changedEq.className, "lf-prose-diff-replaced");
  assert.equal(
    changedEq.querySelector("del.lf-prose-diff-block-del > pre > code.language-math")
      ?.textContent,
    "J(X) = \\frac{g\\,F(X)}{X - K}\n",
  );
  assert.equal(
    changedEq.querySelector("ins.lf-prose-diff-block-ins > pre > code.language-math")
      ?.textContent,
    "J(X) = \\frac{g\\,F(X) + \\int_K^X c(x)\\,dx}{\\int_K^X \\eta(x)\\,dx}\n",
  );

  // Converting plain <pre><code> to <pre><code class="language-math"> with identical text is a change.
  const codeToMath = res.blocks[4].node;
  assert.equal(
    codeToMath.querySelector("del.lf-prose-diff-block-del > pre > code")?.className,
    "",
  );
  assert.equal(
    codeToMath.querySelector("ins.lf-prose-diff-block-ins > pre > code.language-math")
      ?.textContent,
    "y = m x + b\n",
  );
});

test("diffs inline images by src, marks alt-only changes, and preserves media button wrappers", () => {
  const before = frag(`
    <p>Keep <img src="same.png" alt="Same"> and swap <img src="old.png" alt="Old">.</p>
    <p>Caption <img src="chart.png" alt="Before"> stays one image.</p>
    <p><button type="button" class="lf-media-open" data-lf-media-url="/media/a.png" aria-label="View image: A"><img src="/media/a.png" alt="A"></button></p>
    <ul><li><button type="button" class="lf-media-open" data-lf-media-url="/media/a.png"><img src="/media/a.png" alt="A"></button> list caption one</li></ul>
  `);
  const after = frag(`
    <p>Keep <img src="same.png" alt="Same"> and swap <img src="new.png" alt="New">.</p>
    <p>Caption <img src="chart.png" alt="After"> stays one image.</p>
    <p><button type="button" class="lf-media-open" data-lf-media-url="/media/b.png" aria-label="View image: B"><img src="/media/b.png" alt="B"></button></p>
    <ul><li><button type="button" class="lf-media-open" data-lf-media-url="/media/b.png"><img src="/media/b.png" alt="B"></button> list caption two</li></ul>
  `);
  const res = diffProseFragments(before, after, document);
  assert.equal(res.changedBlocks, 4);
  const [p1, p2, p3, ul] = res.blocks.map((block) => block.node);

  // Unchanged image stays bare; changed src deletes old and inserts new with media framing.
  assert.equal(p1.querySelector(":scope > img")?.getAttribute("src"), "same.png");
  assert.equal(
    p1.querySelector("del.lf-prose-diff-media > img")?.getAttribute("src"),
    "old.png",
  );
  assert.equal(
    p1.querySelector("ins.lf-prose-diff-media > img")?.getAttribute("src"),
    "new.png",
  );

  // Alt-only change on the same src marks the single image with .lf-prose-diff-attr.
  assert.equal(p2.querySelectorAll("del, ins").length, 0);
  assert.equal(
    p2
      .querySelector(".lf-prose-diff-attr.lf-prose-diff-media > img")
      ?.getAttribute("alt"),
    "After",
  );

  // Media-viewer button wrapper keeps its attributes on both deleted and inserted sides.
  const delBtn = p3.querySelector("del.lf-prose-diff-media > button");
  const insBtn = p3.querySelector("ins.lf-prose-diff-media > button");
  assert.equal(delBtn?.getAttribute("data-lf-media-url"), "/media/a.png");
  assert.equal(delBtn?.getAttribute("aria-label"), "View image: A");
  assert.equal(insBtn?.getAttribute("data-lf-media-url"), "/media/b.png");
  assert.equal(insBtn?.getAttribute("aria-label"), "View image: B");

  // List item starting with a media button keeps trailing text inline.
  const li = ul.querySelector("li");
  assert.equal(
    li?.querySelector("del.lf-prose-diff-media > button img")?.getAttribute("src"),
    "/media/a.png",
  );
  assert.equal(
    li?.querySelector("ins.lf-prose-diff-media > button img")?.getAttribute("src"),
    "/media/b.png",
  );
  assert.equal(li?.textContent?.trim(), "list caption onetwo");
});

test("ProseDiff RenderDiff emits Cleared on null input so re-selecting the same texts reacquires HoldPresentation", async () => {
  const before = "Before text";
  const after = "After text";
  const ProseDiffProbe = Html.component({
    name: "ProseDiffProbe",
    props: Schema.Struct({ ...widgetProps }),
    model: Schema.Struct({}),
    message: Schema.Never,
  }).make({
    init: () => ({}),
    update: {},
    view: (h) =>
      ProseDiff(h, {
        key: "pd",
        props: {
          id: "pd",
          beforeText: before,
          afterText: h.props.attrs?.mode === "clear" ? null : after,
        },
      }),
  });
  adoptRegistry({
    "lf-prose-diff": { content: "data" },
    $modules: { "lf-prose-diff": true },
  });
  defineTestWidget("lf-prose-diff", ProseDiffProbe);

  const host = document.createElement("div");
  document.body.append(host);
  const parse = (mode) => {
    const tpl = document.createElement("template");
    tpl.innerHTML = `<lf-prose-diff id="pd" mode="${mode}"></lf-prose-diff>`;
    return walkSource(tpl.content);
  };
  const tree = mountTree(host, parse("pair"));
  try {
    assert.equal(
      readApplicationPresentation().pending.includes("widget:pd:render"),
      true,
      "initial pair acquires HoldPresentation",
    );
    await whenApplicationPresented();
    await afterDraw(() => {});
    assert.equal(
      host.querySelector(".lf-prose-diff-summary")?.textContent,
      "1 changed block",
    );
    assert.equal(
      host.querySelector("lf-prose-diff")?.hasAttribute("data-lf-rendered"),
      true,
    );

    tree.revise(parse("clear"));
    await afterDraw(() => {});
    assert.equal(host.querySelector(".lf-prose-diff-body")?.childNodes.length, 0);

    tree.revise(parse("pair"));
    await afterDraw(() => {});
    assert.equal(
      readApplicationPresentation().pending.includes("widget:pd:render"),
      true,
      "re-selecting the same pair after clearing must reacquire HoldPresentation",
    );
    await whenApplicationPresented();
    await afterDraw(() => {});
    assert.equal(
      host.querySelector(".lf-prose-diff-summary")?.textContent,
      "1 changed block",
    );
  } finally {
    tree.close();
    host.remove();
  }
});
