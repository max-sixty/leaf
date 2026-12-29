/* A Markdown file's reading for its preview (`markdownFileFragment`, the default
   package's widgets/markdown-file.js) draws the file's front matter as a table and reads
   the rest as CommonMark does, and writes the host's links and pictures after the
   rendering, so a host that moves a picture into an element of its own, as a Leaf page
   does with its media, gets that element in the picture's place. */
import assert from "node:assert/strict";
import test from "node:test";

import { markdownSourceOffset } from "/runtime/lib/markdown.js";
import { markdownFileFragment, yaml } from "/widgets/markdown-file.js";

test("a host's picture stands where the file's picture stood", () => {
  const fragment = markdownFileFragment("Before ![Chart](chart.png) after.", {
    picture: (image) => {
      const press = image.ownerDocument.createElement("button");
      press.append(image);
      return press;
    },
  });
  assert.equal(
    fragment.firstElementChild?.innerHTML,
    'Before <button><img src="chart.png" alt="Chart"></button> after.',
  );
});

test("a file's `__words__` are bold, where a draft's or a message's stay as typed", () => {
  assert.equal(
    markdownFileFragment("Read __this__ first.", {}).firstElementChild?.innerHTML,
    "Read <strong>this</strong> first.",
  );
});

// A file's blocks, each by its tag, a table's rows by the words of their cells.
function drawn(source) {
  const body = document.createElement("div");
  body.append(markdownFileFragment(source, {}));
  const rows = [...body.querySelectorAll(":scope > table > tbody > tr")].map((row) =>
    [...row.children].map((cell) => cell.textContent),
  );
  return { body, blocks: [...body.children].map((block) => block.localName), rows };
}

test("a file's front matter is a table of its values as written", () => {
  const { body, blocks, rows } = drawn(
    [
      "---",
      'name: "review"',
      "description: >-",
      "  Reads a change: its `<b>` tags",
      "  and its words.",
      "version: 1.0",
      "updated: 2026-12-29",
      "tools: [Read, Grep]",
      "metadata:",
      "  type: skill",
      "---",
      "# Review",
    ].join("\r\n"),
  );
  assert.deepEqual(blocks, ["table", "h1"]);
  assert.deepEqual(rows.slice(0, 4), [
    ["name", "review"],
    ["description", "Reads a change: its `<b>` tags and its words."],
    ["version", "1.0"],
    ["updated", "2026-12-29"],
  ]);
  assert.deepEqual(
    [...body.querySelectorAll("td li")].map((item) => item.textContent),
    ["Read", "Grep"],
  );
  assert.equal(body.querySelector("td table th")?.textContent, "type");
});

test("front matter that doesn't parse shows as the code it is", () => {
  const { body, blocks } = drawn("---\nuse: when: now\n---\n\n# Title\n");
  assert.deepEqual(blocks, ["pre", "h1"]);
  assert.equal(body.querySelector("pre")?.textContent, "use: when: now\n");
});

test("a rule at the top of a file stays a rule", () => {
  for (const source of [
    "---\n\nNote: an excerpt.\n\n---\n",
    "---\nJust words.\n\n---\n",
    "---\nname: never closed\n",
  ])
    assert.equal(drawn(source).blocks[0], "hr", source);
});

test("a caret in front matter stands on its word in the file", () => {
  for (const [value, cell] of [
    ["Reads <a> change", "td"],
    ["Reads: a: change", "pre code"],
  ]) {
    const source = `---\ndescription: ${value}\n---\n\n# Title\n`;
    const words = drawn(source).body.querySelector(cell).firstChild;
    assert.equal(
      markdownSourceOffset(
        words.getRootNode(),
        source,
        words,
        words.data.indexOf("change"),
        yaml,
      ),
      source.indexOf("change"),
    );
  }
});
