/* Structured rendered-Markdown diffing (packages/diff/widgets/prose-diff.ts):
   reflow invariance, table column preservation, valid inline tag reconstruction,
   style/href marks, nested lists/details, code block line diffing, and unchanged-block
   folding. */
import assert from "node:assert/strict";
import test from "node:test";
import {
  buildFoldedProseTree,
  diffProseFragments,
} from "../../packages/diff/widgets/prose-diff.js";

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
