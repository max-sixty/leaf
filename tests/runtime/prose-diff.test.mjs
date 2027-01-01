/* What a prose diff (`lf-prose-diff`, packages/diff/widgets/) draws for each kind of
   change between two Markdown texts: reflows that draw no change, tables that keep
   their columns, formatting and link-target marks, sentences replaced whole, blocks
   only one text holds, code diffed by line, formulas and pictures diffed whole, and
   long unchanged stretches folded. Each case mounts the widget's component with its
   two texts and reads what it drew; one draws it from a page's data, as Leaf delivers
   it, for the stamp naming the text it shows. A story holds which folds stand open as
   the reader turns them. The browser suite holds raw HTML in a file, which this DOM's
   sanitizer reads differently, a focus kept across an edit, and the reader's presses
   on the folds (tests/e2e/browser/widgets/prose-diff.spec.ts). */
import assert from "node:assert/strict";
import test from "node:test";
import { Story } from "effect/ui/testing";
import { Component, Effect, Exit, Scope } from "/vendor/effect-ui.js";
import { Announce } from "/runtime/leaf.js";
import { acceptData } from "/runtime/host/data.js";
import { notifyDataSubscribers } from "./data-delivery.mjs";
import { readAtom } from "/runtime/base/state-atom.js";
import { errorsAtom } from "/runtime/transport/errors.js";
import "./boot.mjs";
import { walkSource } from "/runtime/readings/authored-tree.js";
import { mountRoot } from "/runtime/readings/effect-root.js";
import { afterDraw } from "./chrome-root.mjs";
import { documentContextFor } from "/runtime/base/document-context.js";
import { adoptRegistry } from "/runtime/state/registry.js";
import { whenApplicationPresented } from "/runtime/state/semantic-state.js";
import temml from "/vendor/temml.esm.js";
import { mountTree } from "./mount-tree.mjs";
import {
  FoldedProse,
  FoldedProseMessage,
  ProseDiff,
} from "../../packages/diff/widgets/lf-prose-diff.js";
import diffPackage from "../../packages/diff/registry.json" with { type: "json" };

let mounted = 0;
/** A text, or a document naming its text, as the reading Leaf hands the diff, or none.
 * @param {string | { name: string, text: string } | null} text */
const reading = (text) => (text === null ? undefined : { value: text, origin: null });

/** Draw the diff from `before` to `after` on an element with `attrs`, and read what it
 * drew.
 * @param {Parameters<typeof reading>[0]} before @param {Parameters<typeof reading>[0]} after
 * @param {Record<string, string>} [attrs] */
async function drawDiff(before, after, attrs) {
  const host = document.createElement("lf-prose-diff");
  document.body.append(host);
  const scope = Scope.makeUnsafe();
  const root = Effect.runSync(
    mountRoot(
      ProseDiff,
      { beforeText: reading(before), afterText: reading(after), attrs },
      host,
      {
        key: `prose-diff-${++mounted}`,
      },
    ).pipe(Effect.provideContext(documentContextFor(document)), Scope.provide(scope)),
  );
  await afterDraw(() => {});
  const read = () => ({
    body: /** @type {HTMLElement} */ (host.querySelector(".lf-prose-diff-body")),
    name: host.querySelector(".lf-prose-diff-name")?.textContent,
    summary: host.querySelector(".lf-prose-diff-summary")?.textContent,
    toggle: host.querySelector(".lf-prose-diff-toggle")?.getAttribute("aria-label"),
    waiting: host.querySelector(".lf-rows-empty")?.textContent,
  });
  return {
    ...read(),
    /** @param {string | null} nextBefore @param {string | null} nextAfter */
    revise: async (nextBefore, nextAfter) => {
      root.setProps({
        beforeText: reading(nextBefore),
        afterText: reading(nextAfter),
      });
      await afterDraw(() => {});
      return read();
    },
    close: () => {
      Effect.runSync(Scope.close(scope, Exit.void));
      host.remove();
    },
  };
}

/** Each case draws its own diff and takes it down after.
 * @param {Parameters<typeof reading>[0]} before @param {Parameters<typeof reading>[0]} after
 * @param {(drawn: Awaited<ReturnType<typeof drawDiff>>) => void | Promise<void>} check
 * @param {Record<string, string>} [attrs] */
async function withDiff(before, after, check, attrs) {
  const drawn = await drawDiff(before, after, attrs);
  try {
    await check(drawn);
  } finally {
    drawn.close();
  }
}

/** The words of each element `selector` finds under `root`.
 * @param {ParentNode} root @param {string} selector */
const marks = (root, selector) =>
  [...root.querySelectorAll(selector)].map((el) => el.textContent);

/** The words under `root`, each `del` in `[-…-]` and each `ins` in `[+…+]`, with runs of
 * whitespace as one space. @param {Node} root @returns {string} */
const wdiff = (root) =>
  [...root.childNodes]
    .map((node) =>
      !(node instanceof Element)
        ? (node.textContent ?? "")
        : node.localName === "del"
          ? `[-${node.textContent}-]`
          : node.localName === "ins"
            ? `[+${node.textContent}+]`
            : ` ${wdiff(node)} `,
    )
    .join("")
    .replace(/\s+/g, " ")
    .trim();

/** Each body row under `root`, its cells' words (`wdiff`) between bars.
 * @param {ParentNode} root */
const rows = (root) =>
  [...root.querySelectorAll("tbody tr")].map((tr) =>
    [...tr.children].map(wdiff).join(" | "),
  );

test("a hard-wrapped reflow of a paragraph draws no change", () =>
  withDiff(
    "At the end of each turn, sparkjoy asks the model whether to compact and, if so, compacts the session.\n",
    "At the end of each turn, sparkjoy asks the model whether to compact and, if so,\ncompacts the session.\n",
    ({ body, summary }) => {
      assert.equal(summary, "No changes");
      assert.equal(body.querySelectorAll("del, ins").length, 0);
      assert.equal(
        body.querySelector(":scope > p")?.textContent?.includes("if so"),
        true,
      );
    },
  ));

test("a table whose headers are reworded keeps its columns and its unchanged rows", () => {
  const table = (/** @type {string[]} */ heads) =>
    [
      `| ${heads.join(" | ")} |`,
      `| ${heads.map(() => "---").join(" | ")} |`,
      "| Opus 5.5 | $0.20 | 40 | 100 | $0.95 | 380k |",
    ].join("\n") + "\n";
  return withDiff(
    table([
      "model",
      "a cached read, per 1M tokens",
      "a cache write, in cached reads",
      "an output token, in cached reads",
      "a compaction's fixed cost",
      "most efficient threshold, X*(0.5)",
    ]),
    table([
      "Model",
      "Cached read (per 1M tokens)",
      "Cache write (in cached reads)",
      "Output token (in cached reads)",
      "Fixed compaction cost",
      "Most efficient threshold, X*(0.5)",
    ]),
    ({ body, summary }) => {
      assert.equal(summary, "1 changed block");
      assert.equal(body.querySelectorAll("thead tr th").length, 6);
      assert.equal(body.querySelectorAll("tbody tr td").length, 6);
      assert.equal(body.querySelectorAll("tbody del, tbody ins").length, 0);
      assert.ok(body.querySelector("thead del, thead ins"));
    },
  );
});

test("words that stand directly in raw HTML, beside blocks or alone, show their changes", async () => {
  for (const [before, after, drawn] of [
    ["<div>one two</div>", "<div>one three</div>", "one two → one three"],
    [
      "<details>one two</details>",
      "<details>one three</details>",
      "one two → one three",
    ],
    [
      "<details><summary>More</summary>one two</details>",
      "<details><summary>More</summary>one three</details>",
      "Moreone two → Moreone three",
    ],
    [
      "<ul><li>Item<p>Its paragraph.</p>one two</li></ul>",
      "<ul><li>Item<p>Its paragraph.</p>one three</li></ul>",
      "ItemIts paragraph.one two → ItemIts paragraph.one three",
    ],
    [
      "<p>First.</p>\none two",
      "<p>First.</p>\none three",
      "First. one two → First. one three",
    ],
  ])
    await withDiff(before, after, ({ body, summary }) => {
      assert.equal(summary, "1 changed block", before);
      // Each side's words: all that is drawn but the other side's marks.
      const side = (/** @type {string} */ other) => {
        const copy = /** @type {HTMLElement} */ (body.cloneNode(true));
        for (const mark of copy.querySelectorAll(other)) mark.remove();
        return copy.textContent?.replace(/\s*\n\s*/g, "");
      };
      assert.equal(`${side("ins")} → ${side("del")}`, drawn);
      for (const fold of body.querySelectorAll("details"))
        assert.ok(fold.hasAttribute("open"), "a changed disclosure opens");
    });
});

test("a table's new and dropped rows and columns are marked whole, and a changed cell by word", () =>
  withDiff(
    [
      "| Name | Cost |",
      "| --- | --- |",
      "| alpha | one dollar |",
      "| beta | two |",
      "| gamma | three |",
      "",
      "| Key | Value |",
      "| --- | --- |",
      "| a | 1 |",
    ].join("\n") + "\n",
    [
      "| Name | Cost |",
      "| --- | --- |",
      "| alpha | one euro |",
      "| gamma | three |",
      "| delta | four |",
      "",
      "| Key | Kind | Value |",
      "| --- | --- | --- |",
      "| a | int | 1 |",
    ].join("\n") + "\n",
    ({ body, summary }) => {
      assert.equal(summary, "2 changed blocks");
      const [prices, columns] = [...body.querySelectorAll(":scope > table")];
      assert.deepEqual(rows(prices), [
        "alpha | one [-dollar-][+euro+]",
        "[-beta-] | [-two-]",
        "gamma | three",
        "[+delta+] | [+four+]",
      ]);
      assert.deepEqual(
        [...columns.querySelectorAll("tr")].map((tr) =>
          [...tr.children].map(wdiff).join(" | "),
        ),
        ["Key | [+Kind+] | Value", "a | [+int+] | 1"],
      );
    },
  ));

test("a formatting swap and a link's new target mark the words they cover", () =>
  withDiff(
    "Mark this as *important* and read [the guide](https://example.com/v1).\n",
    "Mark this as **important** and read [the guide](https://example.com/v2).\n",
    ({ body, summary }) => {
      assert.equal(summary, "1 changed block");
      assert.equal(body.querySelectorAll("del, ins").length, 0);
      const attrs = [...body.querySelectorAll(".lf-prose-diff-attr")];
      assert.equal(attrs.length, 2);
      assert.equal(attrs[0]?.querySelector("strong")?.textContent, "important");
      assert.equal(attrs[0]?.querySelector("em"), null);
      assert.equal(
        attrs[1]?.querySelector("a")?.getAttribute("href"),
        "https://example.com/v2",
      );
    },
  ));

test("a rewritten sentence is replaced whole rather than shredded across shared words", () =>
  withDiff(
    "The old cache eviction timer checked memory pressure in the background to flush cold entries of every worker before a timeout.\n",
    "A new connection pool routes requests in the foreground to keep latency of every worker flat under a burst.\n",
    ({ body }) => {
      assert.equal(body.querySelectorAll("del").length, 1);
      assert.equal(body.querySelectorAll("ins").length, 1);
    },
  ));

test("a block only one text holds has every word marked, inside its own elements", () =>
  // An inline `ins` around a paragraph splits into an empty marked line on each side.
  withDiff(
    "Stays.\n\nDropped entirely, with nothing in common.\n\n- first\n- second\n\n1. gone one\n2. gone two\n",
    "Stays.\n\n| new |\n| --- |\n| row |\n\n- first\n- > a quoted new item\n- second\n\n---\n\n```py\nx = 1\ny = 2\n```\n",
    ({ body, summary }) => {
      // A whole list counts each of its items, as an edited one does.
      assert.equal(summary, "7 changed blocks");
      assert.deepEqual(
        [...body.children]
          .slice(0, 5)
          .map((block) => `${block.localName}: ${wdiff(block)}`),
        [
          "p: Stays.",
          "p: [-Dropped entirely, with nothing in common.-]",
          "table: [+new+] [+row+]",
          "ul: first [+a quoted new item+] second",
          "ol: [-gone one-] [-gone two-]",
        ],
      );
      assert.equal(
        body.querySelector("ul > li > blockquote > p > ins")?.textContent,
        "a quoted new item",
      );
      // A rule holds no words, so its mark goes around it.
      assert.ok(body.querySelector(":scope > ins > hr"));
      // A code block's lines are marked one by one inside its code, which keeps its
      // language, so the page boxes each line as it does a changed block's.
      assert.deepEqual(marks(body, ":scope > pre > code.language-py > ins"), [
        "x = 1\n",
        "y = 2\n",
      ]);
      assert.equal(
        body.querySelector(":is(del, ins) :is(p, table, ul, ol, blockquote, pre, div)"),
        null,
      );
    },
  ));

test("an edited block stays paired with its earlier version beside blocks added and dropped", () =>
  withDiff(
    "- Open the order.\n- Archive orders.\n- Print the receipt. Save a copy.\n- Check the total twice.\n",
    "- Open the order.\n- Print the invoice.\n- Print all labels.\n- Print the receipt.\n- Check the total.\n",
    ({ body, summary }) => {
      // The head counts each changed item, not the list that holds them.
      assert.equal(summary, "5 changed blocks");
      assert.deepEqual([...body.querySelectorAll("li")].map(wdiff), [
        "Open the order.",
        "[-Archive orders.-]",
        "[+Print the invoice.+]",
        "[+Print all labels.+]",
        "Print the receipt.[- Save a copy.-]",
        "Check the total[- twice-].",
      ]);
    },
  ));

test("an item reads the same in a tight list and a loose one", () =>
  // A blank line between two items makes the list loose, wrapping every item's words in
  // a paragraph.
  withDiff(
    "- Open the file.\n- Check the spelling.\n",
    "- Save a backup.\n\n- Open the file.\n- Check the spelling carefully.\n",
    ({ body }) => {
      assert.deepEqual([...body.querySelectorAll("li")].map(wdiff), [
        "[+Save a backup.+]",
        "Open the file.",
        "Check the spelling[+ carefully+].",
      ]);
      // The two items both texts hold draw in the later text's paragraphs, as the new
      // one does.
      assert.equal(body.querySelectorAll("ul > li > p").length, 3);
    },
  ));

test("a table row inserted above a row whose first cell changed leaves that row paired", () =>
  withDiff(
    "| Name | Cost |\n| --- | --- |\n| alpha | one |\n| beta | two dollars |\n",
    "| Name | Cost |\n| --- | --- |\n| alpha | one |\n| new | nine |\n| Beta | two dollars |\n",
    ({ body }) => {
      assert.deepEqual(rows(body), [
        "alpha | one",
        "[+new+] | [+nine+]",
        "[-beta-][+Beta+] | two dollars",
      ]);
    },
  ));

test("a changed cell beside a new column is not read as the new column's cell changed", () =>
  // Pairing "20 USD" with the new Shipping column's "5 USD" would read as a change of
  // shipping cost.
  withDiff(
    "| Item | Cost |\n| --- | --- |\n| A | 20 USD |\n",
    "| Item | Shipping | Cost |\n| --- | --- | --- |\n| A | 5 USD | 25 USD |\n",
    ({ body }) => {
      assert.deepEqual(rows(body), ["A | [-20 USD-] | [+5 USD+] | [+25 USD+]"]);
    },
  ));

test("the head names the diff by its label, or else by the current text's name", async () => {
  const before = { name: "excerpts/old/SKILL.md", text: "Before text\n" };
  const after = { name: "excerpts/new/SKILL.md", text: "After text\n" };
  await withDiff(before, after, ({ name }) => {
    assert.equal(name, "excerpts/new/SKILL.md");
  });
  await withDiff(before, after, ({ name }) => assert.equal(name, "Honest prose"), {
    label: "Honest prose",
  });
});

test("code diffs by line, and a nested list item by word", () =>
  withDiff(
    "## Intro\n\n- Top item\n  - Old child\n\n```js\nconst a = 1;\nconst b = 2;\n```\n",
    "## Intro\n\n- Top item\n  - New child\n\n```js\nconst a = 1;\nconst b = 3;\n```\n",
    ({ body, summary }) => {
      assert.equal(summary, "2 changed blocks");
      assert.equal(body.querySelector(":scope > h2")?.textContent, "Intro");
      assert.deepEqual(marks(body, "pre del"), ["const b = 2;\n"]);
      assert.deepEqual(marks(body, "pre ins"), ["const b = 3;\n"]);
      assert.equal(
        body.querySelector("pre")?.textContent,
        "const a = 1;\nconst b = 2;\nconst b = 3;\n",
      );
      assert.deepEqual(marks(body, "ul ul del"), ["Old"]);
      assert.deepEqual(marks(body, "ul ul ins"), ["New"]);
    },
  ));

test("long runs of unchanged blocks fold, leaving one block beside each change", () => {
  const paragraphs = (/** @type {string} */ changed) =>
    Array.from({ length: 10 }, (_, i) =>
      i === 5 ? `Paragraph ${i} ${changed}.` : `Paragraph ${i} stays.`,
    ).join("\n\n") + "\n";
  return withDiff(paragraphs("stays"), paragraphs("changed"), ({ body, toggle }) => {
    // Blocks 0..3 fold, 4-5-6 show, blocks 7..9 fold.
    const folds = [...body.querySelectorAll(":scope > details.lf-prose-diff-fold")];
    assert.deepEqual(
      folds.map((fold) => fold.querySelector(":scope > summary")?.textContent),
      ["4 unchanged sections", "3 unchanged sections"],
    );
    assert.deepEqual(
      folds.map((fold) => fold.open),
      [false, false],
    );
    assert.deepEqual(marks(body, ":scope > p"), [
      "Paragraph 4 stays.",
      "Paragraph 5 stayschanged.",
      "Paragraph 6 stays.",
    ]);
    assert.deepEqual(marks(folds[1], "p"), [
      "Paragraph 7 stays.",
      "Paragraph 8 stays.",
      "Paragraph 9 stays.",
    ]);
    assert.equal(toggle, "Expand all 2 unchanged sections");
  });
});

test("a top-level list's unchanged items fold, and each part keeps its numbering", async () => {
  const items = (changed = -1) =>
    Array.from(
      { length: 9 },
      (_, i) => `${i + 1}. Item ${i + 1}${i === changed ? " edited" : ""}.`,
    ).join("\n") + "\n";
  /** Each top-level child: a fold's item numbers, or a block's tag, start and size.
   * @param {HTMLElement} body */
  const shape = (body) =>
    [...body.children].map((child) =>
      child.localName === "details"
        ? `fold ${[...child.querySelectorAll("li")].map((li) => li.textContent?.match(/\d+/)?.[0]).join(",")}`
        : `${child.localName}${child.hasAttribute("start") ? `@${child.getAttribute("start")}` : ""} ${child.children.length}`,
    );

  // An unchanged list beside a change shows only its nearest item.
  await withDiff(
    `${items()}\nOld closing.\n`,
    `${items()}\nNew closing.\n`,
    ({ body }) => {
      assert.deepEqual(shape(body), ["fold 1,2,3,4,5,6,7,8", "ol@9 1", "p 2"]);
    },
  );
  // A list with one changed item folds the items away from it on both sides.
  await withDiff(items(), items(4), ({ body }) => {
    assert.deepEqual(shape(body), ["fold 1,2,3", "ol@4 3", "fold 7,8,9"]);
    const foldedLists = body.querySelectorAll("details ol");
    assert.equal(foldedLists[0]?.hasAttribute("start"), false);
    assert.equal(foldedLists[1]?.getAttribute("start"), "7");
  });
});

test("an indent change in code inside a list or a quote shows, and a reflow beside it doesn't", () =>
  withDiff(
    "- First line wraps cleanly here.\n\n  ```\n  def f():\n      return 1\n  ```\n\n> ```\n> key:\n>   val: 1\n> ```\n",
    "- First line wraps\n  cleanly here.\n\n  ```\n  def f():\n          return 1\n  ```\n\n> ```\n> key:\n>     val: 1\n> ```\n",
    ({ body, summary }) => {
      assert.equal(summary, "2 changed blocks");
      assert.equal(body.querySelectorAll("li > p del, li > p ins").length, 0);
      assert.deepEqual(marks(body, "li pre del"), ["    return 1\n"]);
      assert.deepEqual(marks(body, "li pre ins"), ["        return 1\n"]);
      assert.deepEqual(marks(body, "blockquote pre del"), ["  val: 1\n"]);
      assert.deepEqual(marks(body, "blockquote pre ins"), ["    val: 1\n"]);
    },
  ));

/** @param {Element} root */
function assertAllFormulasWhole(root) {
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

/** Each element's child code under `root`'s `selector`: its parent's tag, its class and
 * its words. @param {ParentNode} root @param {string} selector */
const codes = (root, selector) =>
  [...root.querySelectorAll(selector)].map(
    (mark) =>
      [...mark.querySelectorAll(":scope > code")].map(
        (code) => `${code.className || "code"}:${code.textContent}`,
      )[0] ?? mark.textContent,
  );

test("an inline formula changes whole, and one unchanged in a changed sentence stays bare", () =>
  withDiff(
    [
      "Context starts at $`K`$ and grows by $`g`$.",
      "Use `X*(0)`, max, `β = 0.75`, `x`, and $`x^2`$ beside $`y = 2`$.",
      "Threshold $`K`$ stays.",
      "Icon \uE000 becomes a formula.",
      "| Most efficient threshold, X*(0.5) |\n| --- |\n| `c(x) = h x + c_0` |",
    ].join("\n\n") + "\n",
    [
      "Context begins at $`K`$ and grows by $`g`$.",
      "Use $`X^*(0)`$, $`\\max`$, $`\\beta = 0.75`$, $`x`$, and $`x^3`$ beside $`y = 2`$.",
      "Threshold **$`K`$** stays.",
      "Icon $`a`$ becomes a formula.",
      "| Most efficient threshold, $`X^*(0.5)`$ |\n| --- |\n| $`c(x) = h\\,x + c_0`$ |",
    ].join("\n\n") + "\n",
    ({ body, summary }) => {
      assert.equal(summary, "5 changed blocks");
      assertAllFormulasWhole(body);
      const [p1, p2, p3, p4, table] = [...body.children];
      // Unchanged formulas in a changed sentence stay bare, without marks.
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
      // Words, plain code and changed formulas are replaced as whole units; the
      // unchanged `y = 2` stays as it was.
      assert.deepEqual(codes(p2, "del"), [
        "code:X*(0)",
        "max",
        "code:β = 0.75",
        "code:x",
        "language-math:x^2",
      ]);
      assert.deepEqual(codes(p2, "ins"), [
        "language-math:X^*(0)",
        "language-math:\\max",
        "language-math:\\beta = 0.75",
        "language-math:x",
        "language-math:x^3",
      ]);
      const unchanged = [...p2.querySelectorAll("code.language-math")].find(
        (el) => el.textContent === "y = 2",
      );
      assert.equal(unchanged?.parentElement?.localName, "p");
      // A formatting swap around an unchanged formula marks it.
      assert.equal(
        p3.querySelector(".lf-prose-diff-attr strong > code.language-math")
          ?.textContent,
        "K",
      );
      // A formula replacing a private-use character doesn't take that character's place.
      assert.equal(p4.querySelector("del")?.textContent, "\uE000");
      assert.equal(p4.querySelector("ins > code.language-math")?.textContent, "a");
      // A table's header and cell formulas stay whole.
      assert.equal(table.querySelector("th del")?.textContent, "X*(0.5)");
      assert.equal(
        table.querySelector("th ins > code.language-math")?.textContent,
        "X^*(0.5)",
      );
      assert.equal(
        table.querySelector("td del > code")?.textContent,
        "c(x) = h x + c_0",
      );
      assert.equal(
        table.querySelector("td ins > code.language-math")?.textContent,
        "c(x) = h\\,x + c_0",
      );
    },
  ));

test("a display formula changes whole, and a reflow of one without comments draws no change", () => {
  const fence = (/** @type {string} */ language, /** @type {string} */ text) =>
    `\`\`\`${language}\n${text}\n\`\`\``;
  return withDiff(
    [
      fence("math", "c(x) = h\\,x +\nc_0"),
      fence("math", "15\\% +\n5\\%"),
      fence("math", "a % keep\n+ b"),
      fence("math", "J(X) = \\frac{g\\,F(X)}{X - K}"),
      fence("", "y = m x + b"),
    ].join("\n\n") + "\n",
    [
      fence("math", "c(x) = h\\,x + c_0"),
      fence("math", "15\\% + 5\\%"),
      fence("math", "a % keep + b"),
      fence(
        "math",
        "J(X) = \\frac{g\\,F(X) + \\int_K^X c(x)\\,dx}{\\int_K^X \\eta(x)\\,dx}",
      ),
      fence("math", "y = m x + b"),
    ].join("\n\n") + "\n",
    ({ body, summary }) => {
      assert.equal(summary, "3 changed blocks");
      assertAllFormulasWhole(body);
      const blocks = [...body.children];
      assert.deepEqual(
        blocks.map((block) => block.className === "lf-prose-diff-replaced"),
        [false, false, true, true, true],
      );
      // A changed display formula shows the whole formula before and after.
      assert.equal(
        blocks[3]?.querySelector("del.lf-prose-diff-block > pre > code.language-math")
          ?.textContent,
        "J(X) = \\frac{g\\,F(X)}{X - K}\n",
      );
      assert.equal(
        blocks[3]?.querySelector("ins.lf-prose-diff-block > pre > code.language-math")
          ?.textContent,
        "J(X) = \\frac{g\\,F(X) + \\int_K^X c(x)\\,dx}{\\int_K^X \\eta(x)\\,dx}\n",
      );
      // Code made a formula with the same words is a change.
      assert.equal(
        blocks[4]?.querySelector(":scope > pre > code:not([class]) > del")?.textContent,
        "y = m x + b\n",
      );
      assert.equal(
        blocks[4]?.querySelector("ins.lf-prose-diff-block > pre > code.language-math")
          ?.textContent,
        "y = m x + b\n",
      );
    },
  );
});

// The page's own media, which opens in the viewer, needs a page's address, so the
// browser suite draws it.
test("a picture changes whole by its source, and one whose words alone change is marked", () =>
  withDiff(
    [
      "Keep ![Same](same.png) and swap ![Old](old.png).",
      "Caption ![Before](chart.png) stays one image.",
      "- ![A](a.png) list caption one",
    ].join("\n\n") + "\n",
    [
      "Keep ![Same](same.png) and swap ![New](new.png).",
      "Caption ![After](chart.png) stays one image.",
      "- ![B](b.png) list caption two",
    ].join("\n\n") + "\n",
    ({ body, summary }) => {
      assert.equal(summary, "3 changed blocks");
      const [p1, p2, ul] = [...body.children];
      // An unchanged picture stays bare; a new source deletes the old and inserts the
      // new, framed as media.
      assert.equal(p1.querySelector(":scope > img")?.getAttribute("src"), "same.png");
      assert.equal(
        p1.querySelector("del.lf-prose-diff-media > img")?.getAttribute("src"),
        "old.png",
      );
      assert.equal(
        p1.querySelector("ins.lf-prose-diff-media > img")?.getAttribute("src"),
        "new.png",
      );
      // New words on the same source mark the one picture.
      assert.equal(p2.querySelectorAll("del, ins").length, 0);
      assert.equal(
        p2
          .querySelector(".lf-prose-diff-attr.lf-prose-diff-media > img")
          ?.getAttribute("alt"),
        "After",
      );
      // An item opening with a picture keeps its words inline after it.
      const li = ul.querySelector("li");
      assert.equal(
        li?.querySelector("del.lf-prose-diff-media > img")?.getAttribute("src"),
        "a.png",
      );
      assert.equal(
        li?.querySelector("ins.lf-prose-diff-media > img")?.getAttribute("src"),
        "b.png",
      );
      assert.equal(li?.textContent?.trim(), "list caption onetwo");
    },
  ));

test("texts taken away and given back draw the diff again", () =>
  withDiff("Before text\n", "After text\n", async (drawn) => {
    assert.equal(drawn.summary, "1 changed block");

    const cleared = await drawn.revise("Before text\n", null);
    assert.equal(cleared.waiting, "No text yet.");
    assert.equal(cleared.body?.childNodes.length, 0);

    const again = await drawn.revise("Before text\n", "After text\n");
    assert.equal(again.summary, "1 changed block");
    assert.deepEqual(marks(again.body, "del"), ["Before text"]);
    assert.deepEqual(marks(again.body, "ins"), ["After text"]);
  }));

let delivered = 0;
/** Set each source's text on the page's data, as Leaf delivers it, or the error its
 *  value failed with, given as `{ error }`.
 * @param {Record<string, string | { error: string }>} texts */
const deliver = async (texts) => {
  delivered++;
  acceptData(
    {
      version: `prose-${delivered}`,
      sources: Object.fromEntries(
        Object.entries(texts).map(([name, text]) => [
          name,
          typeof text === "string"
            ? {
                contract: "text-document",
                revision: `${name}-${delivered}`,
                value: { name: "README.md", text },
              }
            : { contract: "text-document", revision: `${name}-${delivered}`, ...text },
        ]),
      ),
    },
    delivered,
  );
  await notifyDataSubscribers();
  await afterDraw(() => {});
};

test("a diff drawn from the page's data shows each text delivered, and each text that fails says its reason", async () => {
  adoptRegistry({
    ...diffPackage,
    $modules: { "lf-prose-diff": "widgets/lf-prose-diff.js" },
  });
  await deliver({ "before-doc": "Before text\n", "after-doc": "After text\n" });
  const host = document.createElement("div");
  document.body.append(host);
  const template = document.createElement("template");
  template.innerHTML =
    '<lf-prose-diff id="pd" before="before-doc" after="after-doc"></lf-prose-diff>';
  const tree = mountTree(host, walkSource(template.content));
  try {
    await afterDraw(() => {});
    await whenApplicationPresented();
    await afterDraw(() => {});
    const diff = host.querySelector("lf-prose-diff");
    assert.equal(
      diff?.querySelector(".lf-prose-diff-summary")?.textContent,
      "1 changed block",
    );

    await deliver({ "before-doc": "Before text\n", "after-doc": "Later text\n" });
    await whenApplicationPresented();
    await afterDraw(() => {});
    assert.deepEqual(marks(diff ?? document, "ins"), ["Later text"]);

    // Each text that fails says its own reason, and each reason stands until its own
    // text returns, whichever returns first.
    const told = () =>
      readAtom(errorsAtom)
        .map(({ message }) => message)
        .filter((message) => message.includes("-doc"))
        .sort();
    const failed = async (texts) => {
      await deliver(texts);
      await whenApplicationPresented();
      await afterDraw(() => {});
      // The registry lets go of a reason no input reads once the draw is done.
      await new Promise((resolve) => setTimeout(resolve, 0));
    };
    await failed({
      "before-doc": { error: "unreadable" },
      "after-doc": { error: "offline" },
    });
    assert.deepEqual(told(), [
      "data source after-doc: offline",
      "data source before-doc: unreadable",
    ]);
    await failed({
      "before-doc": { error: "unreadable" },
      "after-doc": "Later text\n",
    });
    assert.deepEqual(told(), ["data source before-doc: unreadable"]);
    await failed({ "before-doc": "Before text\n", "after-doc": "Later text\n" });
    assert.deepEqual(told(), []);
    assert.deepEqual(marks(diff ?? document, "ins"), ["Later text"]);
  } finally {
    tree.close();
    host.remove();
  }
});

test("Expand all opens the folds shown, a reader's toggle turns one, and a fold the diff drops is forgotten", () =>
  Effect.gen(function* () {
    const fold = (/** @type {string} */ name) => ({ fold: name, count: 3, nodes: [] });
    const parts = [fold("intro"), fold("outro")];
    const given = (/** @type {object[]} */ shown) => ({
      title: null,
      changedBlocks: 1,
      parts: shown,
    });
    const s = yield* Story.make(FoldedProse, given(parts));
    const { ToggledFold, ClickedToggleAll } = FoldedProseMessage;

    s.send(ToggledFold({ fold: "intro", open: true }));
    assert.deepEqual(s.model, { open: ["intro"] });
    // The toggle a fold sends as the view opens it changes nothing.
    s.send(ToggledFold({ fold: "intro", open: true }));
    assert.deepEqual(s.model, { open: ["intro"] });

    // With one fold closed, the toggle opens every fold shown, and then closes them.
    s.send(ClickedToggleAll())
      .expectExact(Announce.make({ words: "Expanded all unchanged sections" }))
      .resolve(Announce, Component.noop);
    assert.deepEqual(s.model, { open: ["intro", "outro"] });
    s.send(ClickedToggleAll())
      .expectExact(Announce.make({ words: "Collapsed all unchanged sections" }))
      .resolve(Announce, Component.noop);
    assert.deepEqual(s.model, { open: [] });

    // A fold the texts stop showing is forgotten, so it comes back closed, and one they
    // keep stays as the reader left it.
    s.send(ToggledFold({ fold: "intro", open: true }));
    s.send(ToggledFold({ fold: "outro", open: true }));
    s.props(given([fold("intro")]));
    assert.deepEqual(s.model, { open: ["intro"] });
    s.props(given(parts));
    assert.deepEqual(s.model, { open: ["intro"] });
  }).pipe(Effect.scoped, Effect.runSync));
