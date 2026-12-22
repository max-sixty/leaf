/* A data body's text, the lines a module draws and numbers: leading blank lines and
   trailing whitespace are the <pre>'s layout, and each case pins one such edge. */

import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";

import { bodyText } from "/runtime/lib/data-body.js";

const { cases } = JSON.parse(
  readFileSync(new URL("../body_text_cases.json", import.meta.url)),
);

// A Markdown body's reading as Source (records/page-markdown.js, `markdownSource`).
async function bodySource(source) {
  const { markdownSource, pageLinks } =
    await import("/runtime/records/page-markdown.js");
  const { markdownBodyFragment } = await import("/runtime/lib/markdown.js");
  return markdownSource(markdownBodyFragment(source, pageLinks), "md");
}

// A Markdown body as the page draws it.
async function drawnBody(source) {
  await import("./boot.mjs");
  const { mountTree } = await import("./mount-tree.mjs");
  const { afterDraw } = await import("/runtime/readings/effect-root.js");
  const body = document.createElement("div");
  document.body.append(body);
  const tree = mountTree(body, await bodySource(source));
  await afterDraw(() => {});
  return {
    body,
    close: () => {
      tree.close();
      body.remove();
    },
  };
}

test("a data body's text drops its <pre>'s layout and the browser's whitespace alone", () => {
  for (const [body, text] of cases) {
    const widget = document.createElement("lf-code");
    const pre = document.createElement("pre");
    pre.textContent = body;
    widget.append(pre);
    assert.equal(bodyText(widget), text, JSON.stringify(body));
  }
});

test("an agent's message holding HTML places each tag where Python checked it", async () => {
  const { renderAuthoredMarkdown, renderedWords } =
    await import("/runtime/lib/markdown.js");
  const cases = JSON.parse(
    readFileSync(new URL("../message_html_cases.json", import.meta.url)),
  );
  for (const { source, elements, words } of cases) {
    const markup = renderAuthoredMarkdown(source);
    const body = document.createElement("template");
    body.innerHTML = markup;
    assert.equal(renderedWords(markup).replace(/\s+/g, " ").trim(), words, source);
    assert.deepEqual(
      [...body.content.querySelectorAll("*")].map(
        (element) =>
          element.localName +
          (element.id
            ? `#${element.id}`
            : element.classList[0]
              ? `.${element.classList[0]}`
              : ""),
      ),
      elements,
      source,
    );
  }
});

test("a rendered Markdown caret keeps its exact source position in long and structured bodies", async () => {
  const { renderMarkdown, markdownSourceOffset } =
    await import("/runtime/lib/markdown.js");
  for (const source of [
    Array.from({ length: 600 }, (_, i) => `**word${i}**`).join(" "),
    "# Heading\n\n- **first**\n- `word300` and [a link](https://example.com)\n\n> final words",
    "A **bold &amp; repeated word300** and `one & two`.",
    "- [x] **word300**\n- [ ] Next",
    "https://example.com before reader@example.com and word300.",
    "`AGENTS.md` and example.com before **word300** and https://AGENTS.md.",
    "<div>\n**word300**\n</div>",
    "| First | Second |\n| --- | --- |\n| other | **word300** |",
    "\\* literal, &amp; then word300 and *later*.",
    "```text\nword300\n```",
    "Run:\n\n    make word300\n\tlint",
    "Title **word300**\n===",
    "![word300](data:text/html,unsafe)",
    "- first\n\tcontinued **word300**",
    "1. first\n\tcontinued **word300**",
    "- first\n\t\tcontinued **word300**",
    "- &amp; first\n\tcontinued [word300](https://example.com)",
    "> first\n>\tcontinued **word300**",
    "First\r\n\r\n**word300**",
    "Intro **before**.\n\n| A | B |\n| --- | --- |\n| | **word300** |",
    "| | B |\n| --- | --- |\n| | **word300** |",
  ]) {
    const body = document.createElement("div");
    body.innerHTML = renderMarkdown(source, {}, false);
    const walker = document.createTreeWalker(body, NodeFilter.SHOW_TEXT);
    let matches = 0;
    for (let node; (node = walker.nextNode());) {
      const at = node.data.indexOf("word300");
      if (at < 0) continue;
      matches++;
      assert.equal(
        markdownSourceOffset(body, source, node, at + 2, false),
        source.indexOf("word300") + 2,
        source,
      );
    }
    assert.equal(matches, 1);
  }
  // A caret before an escaped first character stands before its backslash, which a
  // key there would otherwise split from the character it escapes, and one before
  // code's first character stays in the code, though the fence's language spells it.
  for (const [source, word, at] of [
    ["```py\nalpha()\n```", "alpha", 6],
    ["```sh\nsh run.sh\n```", "sh", 6],
    ["Run:\n\n    alpha()", "alpha", 10],
  ]) {
    const body = document.createElement("div");
    body.innerHTML = renderMarkdown(source, {}, false);
    const node = body.querySelector("code").firstChild;
    assert.equal(
      markdownSourceOffset(body, source, node, node.data.indexOf(word), false),
      at,
      source,
    );
  }
  for (const source of ["\\*word300", "Say **\\*word300**."]) {
    const body = document.createElement("div");
    body.innerHTML = renderMarkdown(source, {}, false);
    const walker = document.createTreeWalker(body, NodeFilter.SHOW_TEXT);
    for (let node; (node = walker.nextNode());) {
      const at = node.data.indexOf("*word300");
      if (at < 0) continue;
      const offset = markdownSourceOffset(body, source, node, at, false);
      assert.ok(
        offset !== null && offset <= source.indexOf("\\*"),
        `${source}: ${offset}`,
      );
    }
  }
  for (const source of ["First\nword300", "First  \nword300"]) {
    const body = document.createElement("div");
    body.innerHTML = renderMarkdown(source, {}, false);
    // A soft break reads as a file's space, inside the paragraph's one text.
    const node = body.querySelector("p").lastChild;
    const at = node.data.indexOf("word300");
    for (const offset of [0, 2])
      assert.equal(
        markdownSourceOffset(body, source, node, at + offset, false),
        source.indexOf("word300") + offset,
        source,
      );
  }
  // Characters adjacent to an entity map past the entity's spelling rather than matching
  // letters inside it (such as `s` inside `&rsquo;`).
  {
    const source = "sparkjoy&rsquo;s &ldquo;A&rdquo;";
    const body = document.createElement("div");
    body.innerHTML = renderMarkdown(source, {}, false);
    const node = body.querySelector("p").firstChild;
    assert.equal(node.data, "sparkjoy\u2019s \u201cA\u201d");
    assert.equal(markdownSourceOffset(body, source, node, 8, false), 8);
    assert.equal(markdownSourceOffset(body, source, node, 9, false), 15);
    assert.equal(markdownSourceOffset(body, source, node, 10, false), 16);
    assert.equal(markdownSourceOffset(body, source, node, 12, false), 24);
    assert.equal(markdownSourceOffset(body, source, node, 13, false), 25);
    assert.equal(markdownSourceOffset(body, source, node, 14, false), 32);
  }
});

test("a link that leaves the page opens a new tab, and takes the external mark where it shows words", async () => {
  const { markdownFileFragment } = await import("/widgets/markdown-file.js");
  const { markdownSource, pageLinks } =
    await import("/runtime/records/page-markdown.js");
  /** @param {readonly import("../../browser/runtime/state/page-source.js").SourceNode[]} nodes
   * @returns {unknown[]} */
  const links = (nodes) =>
    nodes.flatMap((node) =>
      typeof node === "string"
        ? []
        : node.tag === "a"
          ? [[node.attrs.target, node.marks?.["data-lf-external"] === ""]]
          : links(node.children),
    );
  assert.deepEqual(
    links(
      await bodySource(
        "[text](https://example.com) [`code`](https://example.com) [](https://example.com) [![alt](/p.png)](https://example.com) [![alt](/p.png) label](https://example.com) [local](/x)",
      ),
    ),
    [
      ["_blank", true],
      ["_blank", true],
      ["_blank", false],
      ["_blank", false],
      ["_blank", true],
      [undefined, false],
    ],
  );
  const file = markdownFileFragment(
    '<a href="https://example.com">Docs</a><a href="https://example.com"><svg></svg></a><a href="https://example.com"></a>',
    pageLinks,
  );
  assert.deepEqual(links(markdownSource(file, "md")), [
    ["_blank", true],
    ["_blank", false],
    ["_blank", false],
  ]);
});

test("a caret in a file's HTML, or in Markdown that a fold of it wraps, finds its source", async () => {
  const { makeMarkdown, markdownSourceOffset } =
    await import("/runtime/lib/markdown.js");
  // The header's markup spells its visible word in an attribute, a comment and a style
  // before the line that shows it.
  const source = [
    '<p title="Gizmo" align="center">',
    "  <!-- Gizmo's logo -->",
    '  <img src="logo.svg" alt="">',
    "  <style>.Gizmo { color: red }</style>",
    "  Gizmo &amp; friends",
    "</p>",
    "",
    '<div title="a > b">',
    "&#65;&#66;cd &copy tail <span",
    ' title="tip">next</span>',
    "</div>",
    "",
    "<details>",
    "<summary>From source</summary>",
    "",
    "Run the build.",
    "",
    "</details>",
    "",
    "Last words.",
  ].join("\n");
  // The file's HTML draws as its tags say, less the style the preview's sanitizer takes
  // out (`markdownFileFragment`, whose sanitizer keeps it under happy-dom), and the fold
  // holds the paragraph inside it.
  const body = document.createElement("div");
  body.innerHTML = makeMarkdown(false, true).render(source, {
    links: {},
  });
  body.querySelector("style")?.remove();
  assert.ok(body.querySelector("details > p"));
  // A quoted `>` in an attribute ends no tag, a character reference stands for its
  // character, with or without its semicolon, and a caret where markup between two
  // texts spans lines stands on the line of the text it is in.
  for (const [word, caret, at] of [
    ["Gizmo", 2, source.indexOf("Gizmo &amp;") + 2],
    ["friends", 2, source.indexOf("friends") + 2],
    ["cd", 1, source.indexOf("cd &copy") + 1],
    ["tail ", 5, source.indexOf("tail ") + 5],
    ["next", 0, source.indexOf("next")],
    ["source", 2, source.indexOf("source") + 2],
    ["build", 2, source.indexOf("build") + 2],
    ["Last", 2, source.indexOf("Last") + 2],
  ]) {
    const walker = document.createTreeWalker(body, NodeFilter.SHOW_TEXT);
    let node = walker.nextNode();
    while (node && !node.data.includes(word)) node = walker.nextNode();
    assert.equal(
      markdownSourceOffset(body, source, node, node.data.indexOf(word) + caret, true),
      at,
      word,
    );
  }
});

test("Markdown body readings share file dialect, safe destinations and native structure", async () => {
  const { renderMarkdown, renderInlineMarkdown, renderedWords } =
    await import("/runtime/lib/markdown.js");
  const body = document.createElement("div");
  // A message reads a `---` under a line as a rule and a line's leading spaces as
  // typed, where a file reads a heading and code.
  body.innerHTML = renderMarkdown(
    "<div>\n**bold**\n</div>\n\n<div>\nHeading\n---\n\n    leading spaces",
  );
  assert.equal(
    body.innerHTML,
    '<p data-lf-gap="0">&lt;div&gt;<br><strong>bold</strong><br>&lt;/div&gt;</p>\n<p data-lf-gap="1">&lt;div&gt;<br>Heading</p>\n<hr data-lf-gap="0">\n<p data-lf-gap="1">    leading spaces</p>\n',
  );
  // Each line of a message's own paragraph shows the spaces it starts with.
  body.innerHTML = renderMarkdown("if x:\n    go **on**\n\n  - item\n    more");
  assert.equal(
    body.querySelector("p").innerHTML,
    "if x:<br>    go <strong>on</strong>",
  );
  assert.equal(body.querySelector("li").innerHTML, "item<br>more");
  body.innerHTML = renderMarkdown("- [x] Done\n- [ ] Todo");
  assert.deepEqual(
    [...body.querySelectorAll("input")].map((input) => [input.disabled, input.checked]),
    [
      [true, true],
      [true, false],
    ],
  );
  body.innerHTML = renderInlineMarkdown(
    "[**bad**](javascript:alert(1)) ![alt](data:text/html,boom) [good](https://example.com)",
  );
  assert.equal(body.textContent, "bad alt good");
  assert.deepEqual(
    [...body.querySelectorAll("a")].map((node) => node.getAttribute("href")),
    ["https://example.com"],
  );
  assert.equal(body.querySelector("img"), null);
  body.innerHTML = renderInlineMarkdown(
    "![**alt** `code` &amp; more [details](https://example.com)](https://example.com/image.svg)",
  );
  assert.equal(body.querySelector("img").alt, "alt code & more details");
  body.innerHTML = renderInlineMarkdown(
    "![A ![B &amp; `code`](https://example.com/b.svg) C](https://example.com/a.svg)",
  );
  assert.equal(body.querySelector("img").alt, "A B & code C");
  // An option the user added draws its words so (lf-options-addition.js), and the file
  // reads the same cases (`test_added_option_file_words_match_browser_cases`).
  const added = JSON.parse(
    readFileSync(new URL("../option_markdown_cases.json", import.meta.url)),
  );
  for (const { source, words } of added)
    assert.equal(
      renderedWords(renderInlineMarkdown(source)).replace(/\s+/g, " ").trim(),
      words,
      source,
    );
  assert.equal(renderInlineMarkdown("first\nsecond", {}, false), "first\nsecond");
  // Formatting whitespace must not add a second line in space-preserving messages;
  // excerpts still read the semantic break as separation between the words.
  for (const source of ["first\nsecond", "first  \nsecond"]) {
    assert.equal(renderInlineMarkdown(source), "first<br>second");
    assert.equal(renderedWords(renderInlineMarkdown(source)), "first\nsecond");
  }
});

test("a draft's answer reads its words as its body draws them, as a file", async () => {
  const { readAtom } = await import("/runtime/base/state-atom.js");
  const { inlineText } = await import("/runtime/lib/inline.js");
  const { widgetMetaAtom } = await import("/runtime/state/widget-output.js");
  await import("../../packages/default/widgets/lf-draft.js");
  const source = "Title\n=====\n\nRun:\n\n    make";
  const drawn = await drawnBody(source);
  try {
    const collapsed = (text) => text.replace(/\s+/g, " ").trim();
    assert.equal(collapsed(drawn.body.textContent), "Title Run: make");
    assert.equal(
      collapsed(inlineText(readAtom(widgetMetaAtom("lf-draft")).answerWords(source))),
      collapsed(drawn.body.textContent),
    );
  } finally {
    drawn.close();
  }
});

test("a Markdown body draws the words, blocks, links and line gaps Python reads", async () => {
  const markdownCases = JSON.parse(
    readFileSync(new URL("../markdown_body_cases.json", import.meta.url)),
  );
  for (const { source, words, blocks, links, code, gaps } of markdownCases) {
    const drawn = await drawnBody(source);
    try {
      const { body } = drawn;
      // A line break reads as the space between its words, as passages read one.
      const read = body.cloneNode(true);
      for (const br of read.querySelectorAll("br")) br.replaceWith(" ");
      assert.equal(read.textContent.replace(/\s+/g, " ").trim(), words, source);
      assert.deepEqual(
        [...body.children].map((block) => block.localName),
        blocks,
        source,
      );
      assert.deepEqual(
        [...body.querySelectorAll("a")].map((link) => ({
          text: link.textContent,
          href: link.getAttribute("href"),
        })),
        links,
        source,
      );
      if (code !== undefined)
        assert.deepEqual(
          [...body.querySelectorAll("code")].map((span) => span.textContent),
          code,
          source,
        );
      // The lines each block stands below what it follows, and after the last one.
      if (gaps !== undefined)
        assert.equal(
          [...body.querySelectorAll("[data-lf-gap]")]
            .map(
              (block) =>
                `${block.localName}:${block.getAttribute("data-lf-gap")}` +
                (block.hasAttribute("data-lf-trail")
                  ? `/${block.getAttribute("data-lf-trail")}`
                  : ""),
            )
            .join(" "),
          gaps,
          source,
        );
    } finally {
      drawn.close();
    }
  }
});

test("bare file names in Markdown stay text while explicit links remain links", async () => {
  const { renderMarkdown, renderInlineMarkdown } =
    await import("/runtime/lib/markdown.js");
  const source =
    "Edit setup.py and notes.md, then run install.sh. Visit https://example.com, <https://example.org>, or [docs](https://docs.example.com).";
  for (const html of [renderMarkdown(source), renderInlineMarkdown(source)]) {
    const body = document.createElement("div");
    body.innerHTML = html;
    assert.deepEqual(
      [...body.querySelectorAll("a")].map((link) => [
        link.textContent,
        link.getAttribute("href"),
      ]),
      [
        ["https://example.com", "https://example.com"],
        ["https://example.org", "https://example.org"],
        ["docs", "https://docs.example.com"],
      ],
    );
  }
});

test("editor tokens retain native constructs and exact source syntax after parser joining", async () => {
  const { placedMarkdownTokens } = await import("/runtime/lib/markdown.js");
  const source =
    "***nested*** and `code` [**label**](https://example.com) ~~gone~~ H~2~O \\*";
  const constructs = placedMarkdownTokens(source).filter(
    ({ token }) => token.nesting === 1 && token.type !== "paragraph_open",
  );
  assert.deepEqual(
    constructs.map(({ token, from, to, content }) => [
      token.type,
      source.slice(from, to),
      source.slice(...content),
    ]),
    [
      ["em_open", "***nested***", "**nested**"],
      ["strong_open", "**nested**", "nested"],
      ["link_open", "[**label**](https://example.com)", "**label**"],
      ["strong_open", "**label**", "label"],
      ["s_open", "~~gone~~", "gone"],
    ],
  );
  for (const automatic of [
    "reader@example.com",
    "before reader@example.com",
    "**one** and reader@example.com",
    "***one*** and reader@example.com",
    "*one* and reader@example.com",
    "~~one~~ and reader@example.com",
  ]) {
    const link = placedMarkdownTokens(automatic).find(
      ({ token }) => token.type === "link_open",
    );
    assert.equal(automatic.slice(...link.content), automatic.trim().split(" ").at(-1));
    assert.equal(link.to, automatic.length);
  }
  for (const automatic of ["**one** and reader@example.com foo@example.com"]) {
    const links = placedMarkdownTokens(automatic).filter(
      ({ token }) => token.type === "link_open",
    );
    for (const link of links) {
      const words = automatic.slice(...link.content);
      assert.match(words, /^(?:reader@example\.com|foo@example\.com)$/);
      assert.equal(link.content[0], automatic.indexOf(words));
      assert.equal(link.content[1], link.content[0] + words.length);
    }
    assert.equal(links.length, automatic.includes("foo@example.com") ? 2 : 1);
  }
  for (const [automatic, expected] of [
    ["**one** and reader@xn--9ca.com", "reader@xn--9ca.com"],
    ["**one** and http://example.com/%E2%9C%93", "http://example.com/%E2%9C%93"],
    ["- [x] reader@example.com", "reader@example.com"],
    ["- [ ] reader@example.com", "reader@example.com"],
    ["https://example.com/a%20b", "https://example.com/a%20b"],
    // The parser links a scheme after any character but a scheme's own; these are
    // ones linkify-it's search wouldn't start a link after.
    ["x `https://example.com", "https://example.com"],
    ["URL=https://example.com", "https://example.com"],
    ["参见https://example.com/a", "https://example.com/a"],
  ]) {
    const link = placedMarkdownTokens(automatic).find(
      ({ token }) => token.type === "link_open",
    );
    assert.equal(automatic.slice(...link.content), expected);
    assert.equal(link.content[0], automatic.indexOf(expected));
    assert.equal(link.content[1], automatic.indexOf(expected) + expected.length);
  }
  // Emphasis after a `*` bullet starts at its own mark, not the bullet's, on an item's
  // first line and on a later line inside a quote.
  for (const [source, expected] of [
    ["* *e*", "*e*"],
    ["> * **b** w", "**b**"],
    ["> * a\n>   *e*", "*e*"],
  ]) {
    const emphasis = placedMarkdownTokens(source).find(({ token }) =>
      /^(em|strong)_open$/.test(token.type),
    );
    assert.equal(source.slice(emphasis.from, emphasis.to), expected, source);
  }
  // Each span the message shows otherwise, and what it shows there.
  const spelling = "**a &amp; b** \\* &#123; c\\\nd";
  assert.deepEqual(
    placedMarkdownTokens(spelling)
      .flatMap(({ spelled = [] }) => spelled)
      .map(([from, to, shown]) => [spelling.slice(from, to), shown]),
    [
      ["&amp;", "&"],
      ["\\*", "*"],
      ["&#123;", "{"],
      ["\\", ""],
    ],
  );
  // A task item's box stands on its brackets.
  const task = "- [x] done";
  const box = placedMarkdownTokens(task).find(
    ({ token }) => token.type === "html_inline",
  );
  assert.equal(task.slice(box.from, box.to), "[x]");
});

test("a message's fence shows the words on its opening line, and a file's reads them as its info", async () => {
  const { renderMarkdown } = await import("/runtime/lib/markdown.js");
  const code = (source, message) => {
    const body = document.createElement("div");
    body.innerHTML = renderMarkdown(source, {}, message);
    const block = body.querySelector("pre code");
    return [block.className, block.textContent];
  };
  for (const [source, message, expected] of [
    ["```py\nx\n```", true, ["language-py", "x\n"]],
    ["```  py  \nx\n```", true, ["language-py", "x\n"]],
    ["```read this\nx\n```", true, ["", "read this\nx\n"]],
    ["```read this\nx", true, ["", "read this\nx"]],
    ["> ```read this\n> x", true, ["", "read this\nx"]],
    ["```read this", true, ["", "read this\n"]],
    ["```word", true, ["", "word\n"]],
    ["```word\n```", true, ["", "word\n"]],
    ["```\nx\n```", true, ["", "x\n"]],
    ["```read this\nx\n```", false, ["language-read", "x\n"]],
    ["```word", false, ["language-word", ""]],
  ])
    assert.deepEqual(code(source, message), expected, source);
});

test("block markers retain native source spans inside containers and fences", async () => {
  const { placedMarkdownTokens } = await import("/runtime/lib/markdown.js");
  for (const [source, expected] of [
    [
      "> - # Heading ##",
      [
        ["blockquote_open", ["> "]],
        ["list_item_open", ["- "]],
        ["heading_open", ["# ", "##"]],
      ],
    ],
    [
      "lead\r\n\r\n> # Heading",
      [
        ["blockquote_open", ["> "]],
        ["heading_open", ["# "]],
      ],
    ],
    ["````\n```\nbody\n````", [["fence", ["````", "````"]]]],
    ["~~~\n```\nbody\n~~~", [["fence", ["~~~", "~~~"]]]],
    ["```py\nbody\n```", [["fence", ["```py", "```"]]]],
    ["``` two words\nbody\n```", [["fence", ["```", "```"]]]],
    [
      "> 1. ~~~\n>    ```\n>    body",
      [
        ["blockquote_open", ["> ", "> ", "> "]],
        ["list_item_open", ["1. "]],
        ["fence", ["~~~"]],
      ],
    ],
  ]) {
    assert.deepEqual(
      placedMarkdownTokens(source)
        .filter(({ markers }) => markers)
        .map(({ token, markers }) => [
          token.type,
          markers.filter(([a, b]) => a < b).map(([a, b]) => source.slice(a, b)),
        ]),
      expected,
      source,
    );
  }
});

test("a list item records the indent its later lines stand at past its container's", async () => {
  const { placedMarkdownTokens } = await import("/runtime/lib/markdown.js");
  for (const [source, expected] of [
    ["- a", [2]],
    ["10. a", [4]],
    ["-   a", [4]],
    ["-      a", [2]],
    ["- ", [2]],
    ["  - a\n     - b", [4, 3]],
    ["- a\n  1. b", [2, 3]],
    ["- a\n  - b", [2, 2]],
    ["> - a\n>   > 2) b", [2, 3]],
  ])
    assert.deepEqual(
      placedMarkdownTokens(source)
        .filter(({ token }) => token.type === "list_item_open")
        .map(({ token }) => token.lfSource.indent),
      expected,
      source,
    );
});

test("walking an arriving Markdown widget leaves its authored body as written", async () => {
  const { registry } = await import("/runtime/state/registry.js");
  const { buildPageSource } = await import("/runtime/records/leaf-root.js");
  const { dataBody } = await import("/runtime/lib/data-body.js");
  registry["lf-source-contract"] = {
    content: "markdown",
  };
  try {
    const source = new DOMParser()
      .parseFromString(
        '<main><lf-source-contract id="source"><pre>```\n    code\n```\n\n**Words**  \n</pre></lf-source-contract></main>',
        "text/html",
      )
      .querySelector("main");
    const authored = source.innerHTML;
    const [host] = buildPageSource(source);
    assert.equal(
      source.innerHTML,
      authored,
      "presentation must not consume revision source",
    );
    assert.equal(
      dataBody(source.firstElementChild),
      "```\n    code\n```\n\n**Words**  \n",
    );
    const [body] = host.children.filter((child) => typeof child !== "string");
    assert.equal(body.attrs.class, "lf-markdown-body");
    const shown = body.children.filter((child) => typeof child !== "string");
    assert.deepEqual(
      shown.map((block) => block.tag),
      ["pre", "p"],
    );
    assert.equal(shown[0].markup, "<code>    code\n</code>");
    assert.deepEqual(shown[1].children[0].tag, "strong");
  } finally {
    delete registry["lf-source-contract"];
  }
});

test("Markdown paragraphs keep reading grain while annotations retain the authored host", async () => {
  const { registry } = await import("/runtime/state/registry.js");
  const { buildPageSource } = await import("/runtime/records/leaf-root.js");
  const { mountTree } = await import("./mount-tree.mjs");
  const { afterDraw } = await import("/runtime/readings/effect-root.js");
  const { annotationAt } = await import("/runtime/readings/anchor-resolution.js");
  const { blockAt, elementReading } = await import("/runtime/readings/passages.js");
  const { readAtom } = await import("/runtime/base/state-atom.js");
  registry["lf-seat-contract"] = {
    content: "markdown",
  };
  const page = document.createElement("div");
  document.body.append(page);
  const written = document.createElement("template");
  written.innerHTML =
    '<lf-seat-contract id="authored-seat"><pre>First **words**.\n\n- Second words.</pre></lf-seat-contract>';
  const tree = mountTree(page, buildPageSource(written.content));
  try {
    await afterDraw(() => {});
    const host = page.querySelector("#authored-seat");
    const first = host.querySelector("strong").firstChild;
    const second = host.querySelector("li").firstChild;
    assert.equal(blockAt(first), host.querySelector("p"));
    assert.equal(blockAt(second), host.querySelector("li"));
    assert.equal(annotationAt(first), host);
    assert.equal(annotationAt(second), host);
    assert.equal(elementReading(readAtom, host), "First words. Second words.");
    const authoredParagraph = document.createElement("p");
    authoredParagraph.textContent = "Ordinary prose.";
    assert.equal(annotationAt(authoredParagraph.firstChild), authoredParagraph);
  } finally {
    tree.close();
    page.remove();
    delete registry["lf-seat-contract"];
  }
});

test("a table cell's words stand in its own row, inside quotes and items", async () => {
  const { placedMarkdownTokens } = await import("/runtime/lib/markdown.js");
  for (const source of [
    ">\n| a |\n| - |\n| Total |",
    "> | a |\n> | - |\n> | Total |",
    "- x\n\n  | a |\n  | - |\n  | Total |",
    "```\nTotal\n```\n\n> | a |\n> | - |\n> | Total |",
  ]) {
    const words = placedMarkdownTokens(source, false).filter(
      ({ token }) => token.type === "text" && token.content === "Total",
    );
    assert.deepEqual(
      words.map(({ from }) => from),
      [source.lastIndexOf("Total")],
      source,
    );
  }
});

test("a table cell's words and a caret in them stand in its own cell, past the pipes it escapes", async () => {
  const { renderMarkdown, markdownSourceOffset, placedMarkdownTokens } =
    await import("/runtime/lib/markdown.js");
  for (const cells of [
    ["\\|", "\\|"],
    ["a\\|b\\|c", "d\\*e", "`f\\|g`", "\\`", "\\|"],
  ]) {
    let source = "|";
    const spans = cells.map((cell) => {
      const from = source.length + 1;
      source += ` ${cell} |`;
      return [from, from + cell.length];
    });
    source += `\n|${" - |".repeat(cells.length)}`;
    assert.deepEqual(
      placedMarkdownTokens(source, false)
        .filter(({ token }) => !token.nesting)
        .map(({ from, to }) => [from, to]),
      spans,
      source,
    );
    const body = document.createElement("div");
    body.innerHTML = renderMarkdown(source, {}, false);
    for (const [index, cell] of body.querySelectorAll("th").entries()) {
      const words = document.createTreeWalker(cell, NodeFilter.SHOW_TEXT).nextNode();
      const offset = markdownSourceOffset(
        body,
        source,
        words,
        words.data.length,
        false,
      );
      const [from, to] = spans[index];
      assert.ok(from < offset && offset <= to, `${source}: cell ${index} at ${offset}`);
    }
  }
});

test("a Markdown body edited from a formula into plain code draws the code's words", async () => {
  await import("./boot.mjs");
  const { mountTree } = await import("./mount-tree.mjs");
  const { afterDraw } = await import("/runtime/readings/effect-root.js");
  const body = document.createElement("div");
  document.body.append(body);
  const tree = mountTree(body, await bodySource("Value $`x^2`$ here."));
  try {
    await afterDraw(() => {});
    tree.revise(await bodySource("Value `x^3` here."));
    await afterDraw(() => {});
    assert.equal(body.querySelector("code").textContent, "x^3");
    tree.revise(await bodySource("Value $`x^4`$ here."));
    await afterDraw(() => {});
    assert.equal(body.querySelector("code").textContent, "x^4");
  } finally {
    tree.close();
    body.remove();
  }
});
