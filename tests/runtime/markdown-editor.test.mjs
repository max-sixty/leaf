/* The Markdown editor's GitHub reading (annotations/composing/markdown-editor.js), which
   Leaf's own fields don't use and its npm package does (libraries/markdown-editor/).
   What the reading shares with a message's, field-editor.test.mjs holds. */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";

import {
  markdownEditor,
  newLine,
} from "/runtime/annotations/composing/markdown-editor.js";
import { lineParts } from "/runtime/annotations/composing/field-editor-reading.js";
import { Compartment, EditorState, EditorView } from "/vendor/codemirror.esm.js";

import { random } from "./seeded.mjs";

const github = (doc, caret = doc.length) =>
  EditorState.create({
    doc,
    selection: { anchor: caret },
    extensions: [markdownEditor({ markdown: "github" })],
  });

/** What the preview draws of `state`: each decoration's source with its class, its tag or
 * its widget's name, a hidden range as `hide`, and each line's class. */
function drawn(state) {
  const found = [];
  for (const provider of state.facet(EditorView.decorations)) {
    const set = typeof provider === "function" ? provider({ state }) : provider;
    set.between(0, state.doc.length, (from, to, { spec, isReplace }) => {
      const name =
        spec.widget?.constructor.name ??
        spec.tagName ??
        spec.class ??
        (isReplace && "hide");
      const words =
        from === to && spec.class
          ? state.doc.lineAt(from).text
          : state.sliceDoc(from, to);
      found.push(`${name}: ${words}`);
    });
  }
  return found;
}

test("GitHub's Markdown is drawn as GitHub reads it", () => {
  for (const [name, source, shown, unshown = []] of [
    ["bold in underscores", "__init__ now\n\nz", ["strong: __init__"]],
    [
      "an underlined heading, over two lines",
      "Two\nlines\n===\n\nz",
      ["lf-md-heading lf-md-h1: Two", "lf-md-heading lf-md-h1: lines", "hide: ==="],
      ["lf-md-heading lf-md-h1: ==="],
    ],
    [
      "indented code",
      "a\n\n    one\n      two\n\nz",
      [
        "lf-md-code-block lf-md-code-first lf-md-code-pad-start:     one",
        "hide:     ",
        "lf-md-code-block lf-md-code-last lf-md-code-pad-end:       two",
      ],
    ],
    [
      "front matter",
      "---\nname: a\n---\n\nz",
      ["lf-md-code-block: name: a", "lf-md-unseen: ---"],
      ["lf-md-rule: ---"],
    ],
    [
      "a task, and a tag that is no task's box",
      "- [x] a\n- <kbd>b</kbd>\n\nz",
      ["TaskBox: [x]"],
      ["TaskBox: <kbd>", "TaskBox: </kbd>"],
    ],
    ["spaces GitHub draws as one", "a  b\n\nz", ["hide:  "]],
  ]) {
    const found = drawn(github(source));
    for (const part of shown)
      assert.ok(found.includes(part), `${name}: ${part} in ${found}`);
    for (const part of unshown) assert.ok(!found.includes(part), `${name}: ${part}`);
  }
});

test("the empty line a file ends with stands in no block but an open fence", () => {
  const { length } = drawn(github("| a |\n|---|\n| b |", 0));
  assert.equal(drawn(github("| a |\n|---|\n| b |\n", 0)).length, length);
  const state = github("```\na\n");
  assert.equal(lineParts(state, state.doc.line(3)).block?.token.type, "fence");
});

test("indented code shows its indent while the caret is in it", () => {
  const source = "a\n\n    one\n\nz";
  assert.ok(drawn(github(source)).includes("hide:     "));
  assert.ok(!drawn(github(source, source.indexOf("one"))).includes("hide:     "));
});

test("the spaces that lead a line show while the caret is among them", () => {
  const hides = (state) => drawn(state).filter((part) => /^hide: +$/.test(part)).length;
  assert.equal(hides(github("   ")), 0);
  assert.equal(hides(github("   a\n\nz")), 1);
});

test("lines between two rules are no front matter unless they hold a key", () => {
  assert.ok(drawn(github("---\n**a**\n\n---\n\nz")).includes("strong: **a**"));
});

test("a change of options draws the draft again", () => {
  const reading = new Compartment();
  let state = EditorState.create({
    doc: "__a__ ![](b.png)\n\nz",
    selection: { anchor: 18 },
    extensions: [reading.of(markdownEditor({ markdown: "github" }))],
  });
  const change = (options) =>
    (state = state.update({
      effects: reading.reconfigure(markdownEditor(options)),
    }).state);
  const pictures = () => {
    const found = [];
    for (const provider of state.facet(EditorView.decorations)) {
      const set = typeof provider === "function" ? provider({ state }) : provider;
      set.between(0, state.doc.length, (_from, _to, { spec }) => {
        if (spec.widget?.src) found.push(spec.widget.src);
      });
    }
    return found;
  };
  assert.deepEqual(pictures(), ["b.png"]);
  change({ markdown: "github", picture: (src) => `/files/${src}` });
  assert.deepEqual(pictures(), ["/files/b.png"]);
  assert.ok(drawn(state).includes("strong: __a__"));
  change({ markdown: "message" });
  assert.ok(!drawn(state).includes("strong: __a__"));
});

test("an underlined heading's words start at its line's start", () => {
  const state = github("Two\nlines\n===");
  assert.deepEqual(
    [1, 2].map((n) => lineParts(state, state.doc.line(n)).words),
    [0, 4],
  );
});

test("Return ends an empty item or quoted line, and keeps code in its block", () => {
  for (const [source, expected] of [
    ["> a\n> ", "> a\n\n"],
    ["- a\n- ", "- a\n\n"],
    ["> - a\n> - ", "> - a\n>\n> "],
    ["1. a\n   - b\n   - ", "1. a\n   - b\n2. "],
    ["- a\n", "- a\n\n"],
    ["a\n\n-", "a\n\n\n"],
    ["a\n\n    code", "a\n\n    code\n    "],
  ]) {
    const view = {
      state: github(source),
      dispatch(transaction) {
        view.state = transaction.state;
      },
    };
    assert.ok(newLine(view));
    assert.equal(view.state.doc.toString(), expected);
    assert.equal(view.state.selection.main.head, expected.length);
  }
});

test("every draft draws, wherever the caret is", () => {
  const lines = JSON.parse(
    readFileSync(new URL("../draft_fuzz_lines.json", import.meta.url), "utf8"),
  );
  lines.push(
    "===",
    "---",
    "    code",
    "<b>x</b> [x](y)",
    "<div>",
    "__a__ \\",
    "a  ",
    "~~~",
  );
  const next = random(20270101);
  const pick = (from) => from[Math.floor(next() * from.length)];
  for (let n = 0; n < 400; n++) {
    const source = Array.from({ length: 1 + Math.floor(next() * 7) }, () =>
      pick(lines),
    ).join("\n");
    let state = github(source, 0);
    for (let at = 0; at <= source.length; at += 1 + Math.floor(next() * 4))
      state = state.update({ selection: { anchor: at } }).state;
    assert.equal(state.doc.toString(), source);
  }
});
