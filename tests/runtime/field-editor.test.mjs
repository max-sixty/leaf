/* The field's own keys, in a comment box, whose owner reserves Return, and in a field that
   edits a body in place: what Return writes, and a seeded fuzzer that holds every other
   key to what a plain text box would record. */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import process from "node:process";
import test from "node:test";
import { setImmediate } from "node:timers/promises";

import { placedMarkdownTokens, renderMarkdown } from "/runtime/shared/markdown.js";
import { fieldState } from "/runtime/annotations/composing/field-editor.js";
import { EditorView, keymap } from "/vendor/codemirror.esm.js";

import { random } from "./seeded.mjs";

/** Press Enter with the caret after `code` in `source`, returning the press's result
 * and the words after it. */
async function enterAfterCode(source, readOnly) {
  const caret = source.indexOf("code") + "code".length;
  const state = fieldState(
    { base: source, text: source, anchor: caret, head: caret, steps: [] },
    {
      typed: (insert) => insert(),
      returned: () => true,
      revealed: () => {},
      focused: () => {},
      readOnly,
      attributes: {},
    },
  );
  const enter = state
    .facet(keymap)
    .flat()
    .find(({ key }) => key === "Enter");
  assert.ok(enter?.run);
  let dispatched = 0;
  const view = {
    state,
    dispatch(transaction) {
      dispatched++;
      view.state = transaction.state;
    },
  };
  const handled = enter.run(view);
  assert.equal(dispatched, handled ? 1 : 0);
  return { handled, words: view.state.doc.toString() };
}

for (const readOnly of [false, true])
  test(`Enter ${readOnly ? "refuses a read-only" : "begins a line in an editable"} code fence`, async () => {
    const source = "```\n    code\n```";
    const { handled, words } = await enterAfterCode(source, readOnly);
    assert.equal(handled, !readOnly);
    assert.equal(words, readOnly ? source : "```\n    code\n\n```");
  });

test("read-only fields keep paragraph and list words when Return is pressed", async () => {
  for (const source of ["hello world", "- hello"]) {
    for (const key of ["Enter", "Shift-Enter"]) {
      const state = fieldState(
        {
          base: source,
          text: source,
          anchor: source.length,
          head: source.length,
          steps: [],
        },
        {
          typed: (insert) => insert(),
          returned: () => true,
          revealed: () => {},
          focused: () => {},
          readOnly: true,
          attributes: {},
        },
      );
      const view = {
        state,
        dispatch(transaction) {
          view.state = transaction.state ?? view.state.update(transaction).state;
        },
      };
      for (const binding of state.facet(keymap).flat())
        if (binding.key === key && binding.run?.(view)) break;
      assert.equal(view.state.doc.toString(), source, `${key} in ${source}`);
    }
  }
});

/** A draft's field, its keys pressed as the editor's bindings take them and its typing
 * and pastes as CodeMirror dispatches them, in a view that knows no layout: a vertical
 * step keeps the column on the line beside, carrying it as CodeMirror carries its goal,
 * and stays put at the draft's ends. The field is a comment box's, whose owner reserves
 * Return, or with `body` a draft's. */
async function draftField(source, caret = source.length, body = false) {
  const { EditorSelection } = await import("/vendor/codemirror.esm.js");
  const view = {
    state: fieldState(
      { base: source, text: source, anchor: caret, head: caret, steps: [] },
      {
        typed: (insert) => insert(),
        returned: () => body,
        revealed: () => {},
        focused: () => {},
        readOnly: false,
        attributes: {},
      },
    ),
    dispatch(...specs) {
      for (const spec of specs)
        view.state = spec.state ?? view.state.update(spec).state;
    },
    lineBlockAt(at) {
      const line = view.state.doc.lineAt(at);
      return { from: line.from, to: line.to, top: line.number, height: 1 };
    },
    moveToLineBoundary(range, forward) {
      const line = view.state.doc.lineAt(range.head);
      return EditorSelection.cursor(forward ? line.to : line.from);
    },
    coordsAtPos: () => null,
    moveVertically(range, forward) {
      const { doc } = view.state;
      const line = doc.lineAt(range.head);
      if (line.number === (forward ? doc.lines : 1))
        return EditorSelection.cursor(forward ? line.to : line.from);
      const goal = range.goalColumn ?? range.head - line.from;
      const next = doc.line(line.number + (forward ? 1 : -1));
      return EditorSelection.cursor(
        Math.min(next.from + goal, next.to),
        0,
        undefined,
        goal,
      );
    },
  };
  /** @param {string} key, a Mac's own as `Cmd-Backspace` */
  const press = (key) =>
    view.state
      .facet(keymap)
      .flat()
      .filter((binding) => binding.key === key || binding.mac === key)
      .some((binding) => binding.run?.(view));
  /** @param {string} text @param {string} userEvent */
  const put = (text, userEvent) => {
    const { from, to } = view.state.selection.main;
    view.dispatch({
      changes: { from, to, insert: text },
      selection: { anchor: from + text.length },
      userEvent,
    });
  };
  return {
    view,
    press,
    // Keys as the browser tests write them: Enter as `↵`, Shift+Enter as `⏎`,
    // Backspace as `⌫`, the vertical arrows as `↑` and `↓`, and undo as `↶`.
    /** @param {string} keys */
    type(keys) {
      const named = {
        "↵": "Enter",
        "⏎": "Shift-Enter",
        "⌫": "Backspace",
        "↑": "ArrowUp",
        "↓": "ArrowDown",
        "↶": "Mod-z",
      };
      for (const key of keys)
        if (named[key]) press(named[key]);
        else put(key, "input.type");
      return view.state.doc.toString();
    },
    /** @param {string} text */
    paste(text) {
      put(text, "input.paste");
      return view.state.doc.toString();
    },
  };
}

test("Return continues a list or quote, and ends it on an empty line", async () => {
  for (const [name, keys, expected] of [
    ["an item", "- a⏎b", "- a\n- b"],
    ["a numbered item", "1. a⏎b", "1. a\n2. b"],
    ["a task", "- [x] a⏎b", "- [x] a\n- [ ] b"],
    ["an empty item", "- a⏎⏎b", "- a\n\nb"],
    ["an empty numbered item", "1. a⏎⏎b", "1. a\n\nb"],
    ["an empty task", "- [ ] a⏎⏎b", "- [ ] a\n\nb"],
    ["an empty nested item", "1. a⏎⌫⌫⌫   - b⏎⏎c", "1. a\n   - b\n2. c"],
    ["an empty item in a quote", "> - a⏎⏎b⏎⏎c", "> - a\n>\n> b\n\nc"],
    ["leaving a list", "- a⏎⌫⌫b", "- a\nb"],
    ["a nested item", "- a⏎⌫⌫  - b⏎c", "- a\n  - b\n  - c"],
    ["an item in a quote", "> - a⏎b", "> - a\n> - b"],
    ["an item's later line", "- a⏎⌫⌫  b⏎c", "- a\n  b\n  c"],
    ["an item's empty later line", "- a⏎⌫⌫  b⏎⏎c", "- a\n  b\n\nc"],
    ["below an item's code", "- ```⏎a⏎```⏎⏎b", "- ```\n  a\n  ```\n\nb"],
    ["a quote", "> a⏎b", "> a\n> b"],
    ["an empty quoted line", "> a⏎⏎b", "> a\n\nb"],
    ["an empty quoted line of code", "> ```⏎⏎a", "> ```\n> \n> a"],
    ["leaving a quote", "> a⏎⌫⌫b", "> a\nb"],
    ["spaces", "  a⏎b", "  a\nb"],
    ["a blank line", "- a⏎⌫⌫⏎⏎  b", "- a\n\n\n  b"],
    ["a quote in an item", "- > a⏎b", "- > a\n- > b"],
    ["a heading", "# a⏎b", "# a\nb"],
    ["code", "```⏎a⏎⏎b```⏎c", "```\na\n\nb```\nc"],
    ["code in an item", "- ```⏎a⏎b", "- ```\n  a\n  b"],
    ["a dash in a quote's indented code", ">     - ⏎a", ">     - \n> a"],
    ["an item's words in code", "```⏎- a⏎b", "```\n- a\nb"],
    ["words after closing marks", "```⏎a⏎```b", "```\na\n```b"],
  ]) {
    const comment = await draftField("");
    assert.equal(comment.type(keys), expected, name);
    const draft = await draftField("", 0, true);
    assert.equal(
      draft.type(keys.replaceAll("⏎", "↵")),
      expected,
      `${name}, in a draft`,
    );
  }
  const split = await draftField("- one two", "- one ".length);
  assert.equal(split.type("⏎"), "- one \n- two", "splitting an item");
  const below = await draftField("> - a\n> \nb", "> - a\n> ".length);
  assert.equal(below.type("⏎"), "> - a\n\n\nb", "an empty quoted line under an item");
});

// A line can be added below whatever a draft ends in. Code that no line closes takes every
// line below it, so it is left out.
test("Return alone leads out of every list and quote", async () => {
  const nested = ["- a\n\n  b", "> - a\n>   b", "- a\n  - b\n    ```\n    c\n    ```"];
  for (const source of [...ENUMERATED_DRAFTS, ...nested]) {
    const field = await draftField(source, source.length, true);
    const { view } = field;
    const last = () => view.state.doc.line(view.state.doc.lines).text;
    for (let presses = 0; presses === 0 || last(); presses++) {
      assert.ok(presses < 6, `still in a block: ${JSON.stringify(source)}`);
      field.press("Enter");
    }
    field.type("x");
    const { boxes } = previewInfo(view.state);
    const inside = boxes.filter(({ to }) => to >= view.state.doc.length);
    assert.deepEqual(inside, [], JSON.stringify(view.state.doc.toString()));
  }
});

test("a paste keeps its containers", async () => {
  for (const [name, source, pasted, expected] of [
    ["after the opening marks", "```", "one\ntwo", "```one\ntwo"],
    ["in the code", "```\ncode", " more", "```\ncode more"],
    ["in a quote", "> ```\n> ", "one\ntwo", "> ```\n> one\n> two"],
    ["in an item", "- ```\n  ", "one\ntwo", "- ```\n  one\n  two"],
    ["from a line break, in a quote", "> ```\n> a", "\nb", "> ```\n> a\n> b"],
    ["a whole fence, in a quote", "> ", "```\na\n```", "> ```\n> a\n> ```"],
    ["a whole fence, in an item", "- ", "```\na\n```", "- ```\n  a\n  ```"],
    // Prose keeps its own markers, so a pasted item stays the item it was.
    ["prose, in an item", "1. x", "\n2. y", "1. x\n2. y"],
  ]) {
    const field = await draftField(source);
    assert.equal(field.paste(pasted), expected, name);
  }
  for (const [name, source, from, expected] of [
    ["over a selection, in a quote", "> ```\n> xxx", 8, "> ```\n> a\n> b"],
    // A paste that starts before a line's markers carries none of them.
    ["over a whole draft", "> ```\n> x", 0, "a\nb"],
    ["before a quote's marker", "> ```\n> x", 6, "> ```\na\nb> x"],
  ]) {
    const field = await draftField(source);
    field.view.dispatch({
      selection: {
        anchor: from,
        head: name.startsWith("over") ? source.length : from,
      },
    });
    assert.equal(field.paste("a\nb"), expected, name);
  }
});

test("a formatted paste arrives as Markdown, and any other as its plain text", async () => {
  const { pastedMarkdown } =
    await import("/runtime/annotations/composing/field-editor-paste.js");
  const list = "<ul><li>Soup</li><li>Bread<ul><li>rye</li></ul></li></ul>";
  const items = "Soup\nBread\nrye";
  for (const [name, source, html, plain, expected] of [
    [
      "a paragraph",
      "",
      'Open <strong>daily</strong> in <em>May</em>, see <a href="https://a.example/">menu</a>',
      "Open daily in May, see menu",
      "Open **daily** in *May*, see [menu](https://a.example/)",
    ],
    ["a list", "", list, "* Soup\n* Bread\n  * rye", "- Soup\n- Bread\n  - rye"],
    [
      "a numbered list",
      "",
      '<ol start="3"><li>c</li><li>d</li></ol>',
      "c\nd",
      "3. c\n4. d",
    ],
    ["a list after words", "We sell:", list, items, null],
    [
      "a paragraph after words",
      "See ",
      '<p><code>npm i</code> in <a href="https://a.example/">the guide</a></p>',
      "npm i in the guide",
      "`npm i` in [the guide](https://a.example/)",
    ],
    ["a list into a new item", "- ", list, items, "Soup\n- Bread\n  - rye"],
    [
      "a numbered line into a new item",
      "- ",
      "<p>3. Preheat to <strong>200°C</strong></p><ul><li>Fan off</li></ul>",
      "3. Preheat to 200°C\n\nFan off",
      "3. Preheat to **200°C**\n\n- Fan off",
    ],
    [
      "names and line breaks",
      "",
      "<p>Set <em>a_b</em> to a_b*2<br>now</p><p>2 [x]</p>",
      "Set a_b to a_b*2\nnow\n\n2 [x]",
      "Set *a_b* to a_b*2\nnow\n\n2 [x]",
    ],
    [
      "Google Docs' wrapper",
      "",
      '<b style="font-weight:normal"><p>See <a href="https://a.example/">menu</a></p></b>',
      "See menu",
      "See [menu](https://a.example/)",
    ],
    [
      "a link within this page",
      "",
      `See <a href="${location.href.split("#")[0]}#menu">the menu</a>`,
      "See the menu",
      "See [the menu](#menu)",
    ],
    ["a heading's words", "", "<h2>The menu</h2>", "The menu", null],
    ["an item's words", "", "<ul><li>Soup</li></ul>", "Soup", null],
    [
      "Google Docs' heading",
      "",
      '<b style="font-weight:normal"><h2>The menu</h2></b>',
      "The menu",
      null,
    ],
    [
      "a heading with a link to itself",
      "",
      '<h2><a href="#menu"><svg></svg></a>The menu</h2><p>Soup</p>',
      "The menu\nSoup",
      "## The menu\n\nSoup",
    ],
    [
      "code with links",
      "",
      '<p><em>Now</em> <code>f(<a href="https://a.example/">Path</a>)</code></p>',
      "Now f(Path)",
      "*Now* `f(Path)`",
    ],
    [
      "a block of code",
      "",
      '<pre><code>f(<a href="https://a.example/">Path</a>)</code></pre>',
      "f(Path)",
      null,
    ],
    [
      "a terminal's lines",
      "",
      "<p><b>git</b> diff</p><p>a  b</p>",
      "git diff\na  b",
      null,
    ],
    [
      "an editor's colored code",
      "",
      '<div><span style="color:red">x</span></div>',
      "x",
      null,
    ],
    [
      "a spreadsheet's cells",
      "",
      "<table><tr><td><a href='#'>1</a></td></tr></table>",
      "1",
      null,
    ],
    ["into a code block", "```\n", list, items, null],
    [
      "code whose lines are boxes or end in a break",
      "",
      "<p>Run <em>both</em>:</p><pre><code><div>  npm i<br></div><div>npx tide</div></code></pre><p>Done</p>",
      "Run both:\n\n  npm i\nnpx tide\n\nDone",
      "Run *both*:\n\n```\n  npm i\nnpx tide\n```\n\nDone",
    ],
    [
      "GitHub's code",
      "",
      "<p>Run:</p><pre><span># both</span>\nnpm i</pre><p>Done</p>",
      "Run:\n\n# both\nnpm i\nDone",
      "Run:\n\n```\n# both\nnpm i\n```\n\nDone",
    ],
    [
      "an email's lines",
      "",
      '<div>See <a href="https://a.example/">menu</a></div><div><br></div><p>1 Quay</p><div></div><p>Tern</p>',
      "See menu\r\n\r\n1 Quay\r\nTern",
      "See [menu](https://a.example/)\n\n1 Quay\nTern",
    ],
    [
      "a quote's lines",
      "",
      "<blockquote><div>1 Quay</div><div>Tern</div></blockquote><div>Yes</div>",
      "1 Quay\nTern\nYes",
      "> 1 Quay\n> Tern\n\nYes",
    ],
    [
      "WebKit's no-break spaces",
      "",
      "We open\u00a0<strong>every day</strong>\u00a0now",
      "We open every day now",
      "We open **every day** now",
    ],
    ["other words than its plain text", "", "<em>Soup</em> (new tab)", "Soup", null],
  ]) {
    const { state } = (await draftField(source)).view;
    assert.equal(pastedMarkdown(state, html, plain), expected, name);
  }
  const at = async (source, anchor, head, html, plain) => {
    const { state } = (await draftField(source)).view;
    return pastedMarkdown(
      state.update({ selection: { anchor, head } }).state,
      html,
      plain,
    );
  };
  assert.equal(
    await at("Before words", 0, 0, list, items),
    null,
    "a list before words",
  );
  assert.equal(
    await at("- a\n- b", 0, 7, list, items),
    "- Soup\n- Bread\n  - rye",
    "a list over a list",
  );
  assert.equal(
    await at("`git x`", 5, 5, "<p><strong>now</strong></p>", "now"),
    null,
    "into inline code",
  );
  assert.equal(
    await at("    echo ", 9, 9, "<p><strong>now</strong></p>", "now"),
    null,
    "into indented code",
  );
});

// What a draft's body shows.
/** @param {string} source */
const shown = (source) => renderMarkdown(source, {});

function marked(source) {
  return {
    text: source.replace("▏", ""),
    caret: source.indexOf("▏"),
  };
}

// Compare the body the user will save and the editing position. The reference
// uses ordinary Markdown blocks with the intended contents and caret.
async function checkDraftEdit(source, action, expected, label = "") {
  const { text, caret } = marked(source);
  const field = await draftField(text, caret, true);
  if (typeof action === "string") field.paste(action);
  else action(field);
  const { doc, selection } = field.view.state;
  const result = marked(expected);
  const at = selection.main.head;
  assert.deepEqual(
    {
      body: shown(doc.toString()),
      beforeCaret: doc.sliceString(doc.lineAt(at).from, at),
      afterCaret: doc.sliceString(at),
      selected: !selection.main.empty,
    },
    {
      body: shown(result.text),
      beforeCaret: result.text.slice(
        result.text.lastIndexOf("\n", result.caret - 1) + 1,
        result.caret,
      ),
      afterCaret: result.text.slice(result.caret),
      selected: false,
    },
    `${label} ${JSON.stringify(source)}`.trimStart(),
  );
  return field;
}

test("a line begun in a draft is the line its body shows", async () => {
  const enter =
    (/** @type {string[]} */ ...keys) =>
    (field) => {
      for (const key of keys) assert.ok(field.press(key), key);
    };
  for (const [name, source, action, expected] of [
    ["mid-line", "Alpha ▏bravo.", enter("Enter"), "Alpha \n▏bravo."],
    ["at a paragraph's end", "Alpha.▏", enter("Enter"), "Alpha.\n▏"],
    ["twice", "Alpha.▏", enter("Enter", "Enter"), "Alpha.\n\n▏"],
    ["within bold words", "**Alpha ▏bravo**", enter("Enter"), "**Alpha \n▏bravo**"],
    ["below an indented line", "Dear:\n  1 Elm▏", enter("Enter"), "Dear:\n  1 Elm\n▏"],
    ["in a quote", "> Alpha▏", enter("Enter"), "> Alpha\n> ▏"],
    ["in an item", "- Alpha ▏bravo", enter("Enter"), "- Alpha \n- ▏bravo"],
    ["in a numbered item", "1. Alpha▏", enter("Enter"), "1. Alpha\n2. ▏"],
    ["in a done task", "- [x] Alpha▏", enter("Enter"), "- [x] Alpha\n- [ ] ▏"],
    ["on an empty item", "- A\n- ▏", enter("Enter"), "- A\n\n▏"],
    ["Shift+Enter in an item", "- A▏", enter("Shift-Enter"), "- A\n- ▏"],
    ["Shift+Enter in a line", "Alpha ▏bravo.", enter("Shift-Enter"), "Alpha \n▏bravo."],
    ["among a heading's words", "# Ti▏tle", enter("Enter"), "# Ti\n▏tle"],
    ["at a heading's end", "# Title▏\n\nA", enter("Enter"), "# Title\n▏\n\nA"],
  ]) {
    const field = await checkDraftEdit(source, action, expected, name);
    const lines = marked(expected).text.split("\n").length;
    assert.equal(field.view.state.doc.lines, lines, name);
  }
});

// The field draws Markdown and records what was typed, so a message typed in it is the
// one a plain text box would hold. Return begins a line in a draft, and Shift+Enter in a
// comment, whose Return sends.
test("a message is recorded as it was typed", async () => {
  for (const typed of [
    "Look in C:\\temp\\\nThen\n\nmatch \\d+ twice, as `a` *b* **c** __d__ ~~e~~ \\*f\\*",
    "&amp; <b>x</b> <!-- y --> [z](https://a.example) $`x^2`$ https://b.example",
    "  Two spaces first.  Two between, two last  \n\n\nand a gap  ",
    "#tag -5 1.5 >3 a|b\n===\n| a | b |\n| - | - |\n| c | d |",
  ])
    for (const [body, key] of /** @type {const} */ ([
      [true, "↵"],
      [false, "⏎"],
    ])) {
      const field = await draftField("\nBelow", 0, body);
      assert.equal(field.type(typed.replaceAll("\n", key)), `${typed}\nBelow`);
    }
});

test("a key at a line's spaces takes or moves one character", async () => {
  for (const [source, key, expected] of [
    ["Alpha▏ bravo", "Enter", "Alpha\n▏ bravo"],
    ["Alpha\n  ▏", "Enter", "Alpha\n  \n▏"],
    ["Alpha:\n  ▏  go", "Enter", "Alpha:\n  \n▏  go"],
    ["Alpha▏  \nBravo", "Delete", "Alpha▏ \nBravo"],
    ["Alpha  ▏\nBravo", "Delete", "Alpha  ▏Bravo"],
    ["Alpha\n  ▏  \nBravo", "Delete", "Alpha\n  ▏ \nBravo"],
    ["Alpha \n▏", "Backspace", "Alpha ▏"],
    ["Alpha:\n    ▏go", "Backspace", "Alpha:\n   ▏go"],
  ]) {
    const { text, caret } = marked(source);
    const field = await draftField(text, caret, true);
    field.press(key);
    const { doc, selection } = field.view.state;
    const { head } = selection.main;
    assert.equal(`${doc.sliceString(0, head)}▏${doc.sliceString(head)}`, expected);
  }
});

test("Cmd+Backspace with no words before the caret takes the line's markers", async () => {
  for (const [source, expected] of [
    ["- ▏one", "▏one"],
    ["- a\n  - ▏b", "- a\n▏b"],
    ["> # ▏Title", "▏Title"],
    ["- [ ] ▏task", "▏task"],
  ]) {
    const { text, caret } = marked(source);
    const field = await draftField(text, caret);
    field.press("Cmd-Backspace");
    const { doc, selection } = field.view.state;
    const { head } = selection.main;
    assert.equal(`${doc.sliceString(0, head)}▏${doc.sliceString(head)}`, expected);
  }
});

test("Mod+] and Mod+[ indent the selected lines and take the indent off", async () => {
  for (const [source, key, expected] of [
    ["- a\n- ▏", "Mod-]", "- a\n  - ▏"],
    ["- a\n- one ▏two", "Mod-]", "- a\n  - one ▏two"],
    ["- a\n  - ▏b", "Mod-[", "- a\n- ▏b"],
    ["- ▏a", "Mod-[", "- ▏a"],
    ["Alpha▏", "Mod-]", "  Alpha▏"],
  ]) {
    const { text, caret } = marked(source);
    const field = await draftField(text, caret);
    // Taken even with no indent to take off, since the browser goes back a page on it.
    assert.ok(field.press(key), source);
    const { doc, selection } = field.view.state;
    const { head } = selection.main;
    assert.equal(`${doc.sliceString(0, head)}▏${doc.sliceString(head)}`, expected);
  }
  const field = await draftField("- a\n- b\n- c", 4);
  field.view.dispatch({ selection: { anchor: 4, head: 11 } });
  field.press("Mod-]");
  assert.equal(field.view.state.doc.toString(), "- a\n  - b\n  - c");
});

// How many boxes and headings the last line stands in, by what it holds. Each list's marker
// counts once its space is typed, and a `#` too. Words alone join the quote or item above.
// Generate this from what the writer means: comparing two readings of the same Markdown
// would miss a mistake they share, and checking only the finished word would miss a second
// bullet that flashes while typing `- *but*`.
function standsIn(before, line) {
  const [markers] = /^(?:(?:[-*+]|1[.)]) )*/.exec(line);
  const rest = line.slice(markers.length);
  const heading = Number(/^#{1,2} /.test(rest));
  if (markers || heading) return markers.split(" ").length - 1 + heading;
  // The start of a marker stands as typed, in the quote but in no item.
  const begun = /^(?:[-*+]|\d+[.)]?)$/.test(rest);
  return Number(before === "> a\n" || (before === "- a\n" && !begun));
}
test("line starts draw as typed, letter by letter", async () => {
  const drawn = ({ view: { state } }) => {
    const last = state.doc.line(state.doc.lines);
    const { boxes, lines } = previewInfo(state);
    return (
      boxes.filter(({ from, to }) => from <= last.from && last.from <= to).length +
      Number(/lf-md-heading/.test(lines.get(last.from) ?? ""))
    );
  };
  const markers = ["- ", "* ", "+ ", "1. ", "1) ", "# ", "## "];
  for (const before of ["", "Para\n", "Para\n  ", "- a\n", "- a\n\n", "> a\n"]) {
    for (const marker of ["", ...markers]) {
      const field = await draftField(before);
      const check = (line) => {
        const source = field.type(line.at(-1));
        assert.equal(source, before + line);
        assert.equal(drawn(field), standsIn(before, line), JSON.stringify(source));
      };
      for (let at = 1; at <= marker.length; at++) check(marker.slice(0, at));
      const opened = field.view.state;
      const bodies = ["Para", "+1", "1.5", "#1", "*but*"];
      if (marker && !marker.startsWith("#")) bodies.push("- again", "1. x");
      for (const body of bodies) {
        field.view.state = opened;
        for (let at = 1; at <= body.length; at++) {
          const line = marker + body.slice(0, at);
          check(line);
          const typed = field.view.state;
          assert.equal(field.type("⌫"), before + line.slice(0, -1));
          field.view.state = typed;
        }
      }
    }
  }
  // Splitting at the first word adds an empty item above it. Count the bullets
  // too, since a dash read as part of the paragraph would take the same space.
  for (const [marker, split] of [
    ["- ", "- \n- "],
    ["1. ", "1. \n2. "],
    ["- [x] ", "- [x] \n- [ ] "],
  ]) {
    const source = `Prose\n\n${marker}Start\n- `;
    const field = await draftField(source, source.indexOf("Start"));
    const after = field.type("⏎");
    const { state } = field.view;
    assert.equal(after, `Prose\n\n${split}Start\n- `);
    assert.equal(state.selection.main.head, after.indexOf("Start"));
    assert.equal(
      previewInfo(state).boxes.filter((box) => box.cls.includes("lf-md-listed")).length,
      3,
      after,
    );
  }
  const carried = await draftField("- a");
  assert.equal(carried.type("⏎- again"), "- a\n- - again");
  assert.equal(drawn(carried), 2);
  // An item pasted into an item stays its list's.
  assert.equal(
    (await draftField("- first\n  Next", 7, true)).paste("one\n- two"),
    "- firstone\n- two\n  Next",
  );
});

// Markdown reads a `-` under a line of words as a heading's underline, with its space or
// without.
test("a marker typed under a line of words restyles that line only once it's finished", async () => {
  const heading = ({ view: { state } }) =>
    /lf-md-heading/.test(previewInfo(state).lines.get(0) ?? "");
  for (const after of ["", "\nMore"]) {
    const draft = `Notes\n${after}`;
    const item = await draftField(draft, "Notes\n".length);
    for (const ch of "- milk") {
      const source = item.type(ch);
      assert.ok(!heading(item), JSON.stringify(source));
    }
    for (const [line, finished] of [
      ["--", false],
      ["---", true],
      ["==", false],
      ["===", true],
    ]) {
      const field = await draftField(draft, "Notes\n".length);
      const source = field.type(line);
      assert.equal(heading(field), finished, JSON.stringify(source));
      // Left unfinished, the line reads as it will be sent.
      field.view.dispatch({ selection: { anchor: 0 } });
      assert.ok(heading(field), JSON.stringify(source));
    }
  }
  // So does a marker with its space.
  for (const [line, underlines] of /** @type {const} */ ([
    ["- ", true],
    ["1. ", false],
  ])) {
    const field = await draftField("Notes\n");
    field.type(line);
    const boxes = () => previewInfo(field.view.state).boxes.length;
    assert.equal(boxes(), 1, line);
    field.view.dispatch({ selection: { anchor: 0 } });
    assert.equal(boxes(), 0, line);
    assert.equal(heading(field), underlines, line);
  }
  // The caret alone decides it, whatever brought it to the line and wherever it is there.
  const opened = await draftField("Notes\n-");
  for (const [anchor, restyled] of /** @type {const} */ ([
    [7, false],
    [6, false],
    [5, true],
    [6, false],
  ])) {
    opened.view.dispatch({ selection: { anchor } });
    assert.equal(heading(opened), restyled, String(anchor));
  }
});

test("a last line with no words adds nothing that only a word would make", async () => {
  // A `\` is a line break once a word follows it, and four spaces begin code.
  for (const [draft, seen] of [
    ["Look in C:\\temp\\\n", []],
    ["Alpha\n\n    ", []],
    ["Look in C:\\temp\\\nb", ["\\"]],
  ]) {
    const { ranges, lines } = previewInfo((await draftField(draft)).view.state);
    assert.deepEqual(
      ranges
        .filter(({ replace }) => replace)
        .map(({ from, to }) => draft.slice(from, to)),
      seen,
      JSON.stringify(draft),
    );
    assert.doesNotMatch([...lines.values()].join(" "), /lf-md-code/);
  }
});

test("a field hides the spaces its lines start with, but while the caret is among them", async () => {
  const hidden = ({ view: { state } }) =>
    previewInfo(state).ranges.filter(({ replace }) => replace).length;
  const field = await draftField("if x:\n");
  assert.equal(field.type("   "), "if x:\n   ");
  assert.equal(hidden(field), 0);
  assert.equal(field.type("go"), "if x:\n   go");
  assert.equal(hidden(field), 1);
  // In a list item they stand in the gap beside the line's words, so none are hidden.
  assert.equal(hidden(await draftField("- item\n  more")), 0);
});

test("an underlined heading and indented code draw as GitHub reads them", async () => {
  const draft = "Two\nlines\n===\n\n    one\n      two\n\nEnd";
  const field = await draftField(draft);
  const { lines, ranges } = previewInfo(field.view.state);
  const classes = draft.split("\n").map((_, n) => {
    const { from } = field.view.state.doc.line(n + 1);
    return lines.get(from) ?? "";
  });
  assert.deepEqual(
    classes.map((cls) => /lf-md-(?:h1|code-block)/.exec(cls)?.[0]),
    [
      ...["lf-md-h1", "lf-md-h1", undefined, undefined],
      ...["lf-md-code-block", "lf-md-code-block", undefined, undefined],
    ],
  );
  const hidden = ranges.filter(({ replace }) => replace);
  assert.deepEqual(
    hidden.map(({ from, to }) => draft.slice(from, to)),
    ["===", "    ", "    "],
  );
  // The spaces that make a line code show while the caret is among them, and no other
  // line's do.
  for (const [anchor, shown] of [
    [draft.indexOf("one") + 1, 0],
    [draft.indexOf("one") - 2, 1],
  ]) {
    field.view.dispatch({ selection: { anchor } });
    const { ranges } = previewInfo(field.view.state);
    assert.equal(ranges.filter(({ replace }) => replace).length, 3 - shown);
  }
});

// The rules every key keeps, over drafts built from every Markdown block:
// - Record: the draft holds what a plain text box would, with the caret where it would
//   stand. Return may also write the marker of a list's next item.
// - Undo: one Undo gives back the words and the selection, and undoing every step gives
//   back the draft.
// - Leave: whatever block a draft ends in, Return alone leads to a line outside it, once a
//   code block has its closing line. Until it has, the block shows that it hasn't.
//
// `LEAF_FUZZ_DRAFTS` raises the random fuzzer's draft count and `LEAF_FUZZ_SEED` picks
// another run (`pnpm run fuzz:editor`). The lines a draft is drawn from are shared with
// the browser stage (`tests/e2e/journeys/drafts/draft-fuzz.spec.ts`).
const FUZZ_LINES = JSON.parse(
  readFileSync(new URL("../draft_fuzz_lines.json", import.meta.url), "utf8"),
);
const FUZZ_KEYS = [
  ...["Enter", "Enter", "Shift-Enter", "Backspace", "Backspace", "Backspace", "Delete"],
  ...["Delete", "type:x", "type:Q", "type: "],
  ...["type:-", "type:#", "type:>", "type:*", "type:[", "type:\\", "type:~", "type:|"],
  ...["type:`", "paste:a\nb", "paste:p\n\nq", "paste:word\n---"],
];

/** Read decorations and block wrappers directly from `livePreview`. */
function previewInfo(state) {
  /** @type {Map<number, string>} */
  const lines = new Map();
  /** @type {{ from: number, to: number, cls: string, replace: boolean }[]} */
  const ranges = [];
  for (const provider of state.facet(EditorView.decorations)) {
    const set = typeof provider === "function" ? provider({ state }) : provider;
    set.between(0, state.doc.length, (from, to, val) => {
      const s = val.spec;
      if (from === to && !s.widget) {
        if (s.class)
          lines.set(from, (lines.get(from) ? `${lines.get(from)} ` : "") + s.class);
      } else if (!s.widget)
        ranges.push({
          from,
          to,
          cls: s.class ?? "",
          replace: Boolean(val.isReplace),
        });
    });
  }
  /** @type {{ from: number, to: number, cls: string }[]} */
  const boxes = [];
  for (const provider of state.facet(EditorView.blockWrappers)) {
    const set = typeof provider === "function" ? provider({ state }) : provider;
    set.between(0, state.doc.length, (from, to, val) => {
      boxes.push({ from, to, cls: val.attributes?.class ?? "" });
    });
  }
  return { lines, ranges, boxes };
}

/** What a plain text box holding `source`, with `selection` in it, holds after `key`, and
 * where its caret stands. */
function inPlainBox(source, { from, to, empty }, key) {
  let [start, end, put] = [from, to, ""];
  if (key.startsWith("type:")) put = key.slice(5);
  else if (key === "Enter" || key === "Shift-Enter") put = "\n";
  else if (empty && key === "Backspace") start = Math.max(0, from - 1);
  else if (empty) end = Math.min(source.length, from + 1);
  return {
    text: source.slice(0, start) + put + source.slice(end),
    caret: start + put.length,
  };
}

// A line that holds only markers or an indent, and what Return may leave of one, or write
// after its line break: an empty line, quote marks, bullets or numbers, and an item's indent.
const BARE =
  /^(?:[ \t]+|[ \t]*(?:(?:>[ \t]*|(?:[-+*]|\d{1,9}[.)])[ \t]+))+(?:\[[ xX]\][ \t]+)?)$/;
const BEGINS = /^(?:[> ]*\n)? *(?:(?:>|[-+*]|\d{1,9}[.)]) +)*(?:\[ \] )?$/;
const BEGINNING = /^(?:[ \t]|>|[-+*]|\d{1,9}[.)])/m;

/** Press `key` in `field` and hold the step to the rules above. */
function checkStep(field, key, label, fail) {
  const { view } = field;
  const before = view.state;
  if (key.startsWith("type:")) field.type(key.slice(5));
  else if (key.startsWith("paste:")) field.paste(key.slice(6));
  else field.press(key);
  const after = view.state;
  const [was, now] = [before.doc.toString(), after.doc.toString()];
  const { main } = before.selection;

  if (now !== was) {
    field.press("Mod-z");
    const undone = view.state;
    if (undone.doc.toString() !== was || !undone.selection.main.eq(main))
      fail("undo", `${label}: ${JSON.stringify(undone.doc.toString())}`);
    view.state = after;
  }
  if (key.startsWith("paste:")) return;

  const line = before.doc.lineAt(main.from);
  if (key.endsWith("Enter") && main.empty && BARE.test(line.text)) {
    const [above, below] = [was.slice(0, line.from), was.slice(line.to)];
    if (
      now.startsWith(above) &&
      now.endsWith(below) &&
      BEGINS.test(now.slice(above.length, now.length - below.length))
    )
      return;
  }

  // A line under a quote's or an item's words goes on with them, with no marker of its own.
  const block = was
    .slice(0, line.to)
    .split(/\n[ \t]*\n/)
    .at(-1);
  const plain = inPlainBox(was, main, key);
  const { head } = after.selection.main;
  const wrote = now.slice(plain.caret, head);
  const rest = now.slice(0, plain.caret) + now.slice(head);
  if (
    rest === plain.text &&
    (!wrote || (key.endsWith("Enter") && BEGINS.test(wrote) && BEGINNING.test(block)))
  )
    return;
  fail("record", `${label}: ${JSON.stringify(was)} -> ${JSON.stringify(now)}`);
}

/** Add a line below the block `field`'s draft ends in, as a person would: close a code
 * block that is open, then press Return until a word typed stands outside every block. */
function checkLeave(field, label, fail) {
  const { view } = field;
  const text = () => view.state.doc.toString();
  const end = () => view.dispatch({ selection: { anchor: view.state.doc.length } });
  end();
  const open = openFence(text());
  if (open) {
    const { lines } = previewInfo(view.state);
    if (![...lines.values()].some((cls) => cls.includes("lf-md-code-unclosed")))
      fail("leave", `${label}: ${JSON.stringify(text())} looks closed`);
    field.press("Shift-Enter");
    field.type(open.token.markup);
  }
  for (let presses = 0; presses < 9; presses++) {
    field.press("Shift-Enter");
    const last = placedMarkdownTokens(`${text()}Zed`).filter(
      ({ token }) => token.level === 0 && token.type === "paragraph_open",
    );
    if (last.some(({ from }) => from === text().length)) return;
  }
  fail("leave", `${label}: no way out of ${JSON.stringify(text())}`);
}
/** The code block that takes the next word typed at the end of `source`, for want of a
 * closing line. */
const openFence = (source) =>
  placedMarkdownTokens(/(?:^|\n)[\s>]*$/.test(source) ? `${source}x` : source).find(
    ({ token, to, markers }) =>
      token.type === "fence" && to >= source.length && markers.length < 2,
  );

// Deterministic bounded-exhaustive shapes spanning every block grammar form, container
// nesting, gap count, and inline mark so every combination is guaranteed to run.
const ENUMERATED_DRAFTS = [
  "",
  "Alpha bravo",
  "Para.\n- Start\n- ",
  "Alpha.\n\nBravo.",
  "Alpha.\n\n\nBravo.",
  "Alpha\\\nBravo",
  "Alpha  \nBravo",
  "Alpha\\\n",
  "Some **bold** words",
  "Use *em* and `code` and [link](/u) now",
  "Fish &amp; chips and ~~struck~~ text",
  "# Heading one",
  "## Heading two\n\nBody text",
  "Alpha.\n\n# Heading below",
  "- First\n- Second\n- Third",
  "- First\n\n- Second\n\n- Third",
  "1. One\n2. Two\n3. Three",
  "1. One\n\n2. Two",
  "- [ ] Open task\n- [x] Done task",
  "- [ ] **Bold** task\n- [ ] `code` task",
  "- Outer\n  - Inner\n    - Deep",
  "- First\n- Second\n  - Child",
  "- First\n\n  Second para\n  - Nested child",
  "> Quoted line",
  "> First\n>\n> Second\n>\n> Third",
  "> > Deep quote\n> >\n> > Second deep",
  "> > Deep\nLazy next",
  "> First\n> \n> Third",
  "> - Quoted first\n> - Quoted second",
  "> - Quoted first\n>\n> - Quoted second",
  "- > Bullet quote",
  "- # Bullet heading",
  "> # Quoted heading",
  "    indented words",
  "```\ncode line\n```",
  "Para.\n\n---\n\nAfter rule",
  "| a | b |\n| - | - |\n| 1 | 2 |",
  "<div>raw html</div>\n\nAfter html",
  "[ref]: /target\n\nSee [ref].",
];

/** Collect failures by kind, each with its first case, and report them together. */
function failures() {
  /** @type {Map<string, { count: number, first: string }>} */
  const kinds = new Map();
  return {
    fail(kind, detail) {
      const entry = kinds.get(kind) ?? { count: 0, first: detail };
      entry.count++;
      kinds.set(kind, entry);
    },
    report: () =>
      assert.deepEqual(
        [...kinds].map(
          ([kind, { count, first }]) => `${kind}: ${count}, first ${first}`,
        ),
        [],
      ),
  };
}

test("every key at every caret records what a plain text box would", async () => {
  const { isolateHistory } = await import("/vendor/codemirror.esm.js");
  const { fail, report } = failures();
  const keys = ["Enter", "Shift-Enter", "Backspace", "Delete", "type:x", "type:-"];
  for (const body of [true, false])
    for (const source of ENUMERATED_DRAFTS)
      for (let caret = 0; caret <= source.length; caret++)
        for (const key of body ? keys : keys.slice(1)) {
          const field = await draftField(source, caret, body);
          field.view.dispatch({ annotations: isolateHistory.of("full") });
          const label = `${body ? "draft" : "comment"} @${caret} ${key}`;
          checkStep(field, key, label, fail);
        }
  report();
});

test("blank lines stand outside a list or an empty quote", async () => {
  // The words typed on one stand at the margin, so its caret does too.
  for (const loose of [
    "- First\n\n- Second",
    "- First\n\n\n- Second",
    "1. One\n\n2. Two",
    ">\n\nWords",
    "> > \n\n\nWords",
  ]) {
    const f = await draftField(loose, 0, true);
    const { boxes } = previewInfo(f.view.state);
    const doc = f.view.state.doc;
    for (let ln = 1; ln <= doc.lines; ln++) {
      const line = doc.line(ln);
      if (line.text.trim()) continue;
      const wrapped = boxes.some(
        (b) =>
          /\blf-md-(?:item|quote)\b/.test(b.cls) &&
          b.from <= line.from &&
          line.to <= b.to,
      );
      assert.equal(
        wrapped,
        false,
        `blank line ${ln} in ${JSON.stringify(loose)} stands in a box`,
      );
    }
  }
});

test("a list's inset shows only with its bullet or number", async () => {
  // Each line's own marker, `|` where it starts and ends.
  for (const marked of [
    "|- |milk\n|  - |oat\n|    1. |one\n  more\n|- |eggs",
    "|1. |nine\n   more\n|2. |ten",
    "> |- |milk\n> |  - |oat",
    "|- |> milk\n  more",
  ]) {
    const source = marked.replaceAll("|", "");
    const field = await draftField(source, 0, true);
    const { doc } = field.view.state;
    const markers = marked.split("\n").map((text, n) => {
      const [before, own] = text.split("|");
      const from = doc.line(n + 1).from + (before ?? "").length;
      return own === undefined ? null : { from, to: from + own.length };
    });
    for (let head = 0; head <= doc.length; head++) {
      field.view.dispatch({ selection: { anchor: head } });
      const { boxes, ranges } = previewInfo(field.view.state);
      markers.forEach((marker, n) => {
        const { from, to } = doc.line(n + 1);
        const at = `caret ${head}, line ${n + 1} of ${JSON.stringify(source)}`;
        const typed = marker !== null && marker.from <= head && head < marker.to;
        assert.equal(
          boxes.some(
            (b) => /\blf-md-item\b/.test(b.cls) && b.from <= to && from <= b.to,
          ),
          !typed,
          at,
        );
        if (marker)
          assert.equal(
            ranges.find((r) => r.from === marker.from && r.to === marker.to)?.cls,
            typed ? "lf-md-mark" : "lf-md-marker lf-md-item-marker lf-md-unseen",
            at,
          );
      });
    }
  }
  // Typed below an item, a line indented to go on with it stands in its inset, and a
  // nested item's as typed from its marker's start until the marker's space. Words with no
  // indent go on with the item too, as they do on GitHub.
  const field = await draftField("- milk\n");
  for (const [ch, items] of /** @type {const} */ ([
    [" ", 1],
    [" ", 1],
    ["-", 0],
    [" ", 2],
    ["o", 2],
  ])) {
    const source = field.type(ch);
    const { doc } = field.view.state;
    const { from } = doc.line(doc.lines);
    const { boxes } = previewInfo(field.view.state);
    assert.equal(
      boxes.filter(
        (b) => /\blf-md-item\b/.test(b.cls) && b.from <= from && from <= b.to,
      ).length,
      items,
      JSON.stringify(source),
    );
  }
  // Selecting the marker's start to replace it moves nothing.
  const begun = "- milk\n  -";
  const selecting = await draftField(begun, begun.length, true);
  const { boxes } = previewInfo(selecting.view.state);
  selecting.view.dispatch({
    selection: { anchor: begun.length, head: begun.length - 1 },
  });
  assert.deepEqual(previewInfo(selecting.view.state).boxes, boxes);
  // A dash in an item's code stays in the code's frame.
  const code = "- ```\n  a\n  -\n  ```";
  const fence = await draftField(code, code.indexOf("\n  ```"), true);
  assert.equal(
    previewInfo(fence.view.state).boxes.filter((b) => /\blf-md-item\b/.test(b.cls))
      .length,
    1,
  );
});

test("a document typed from empty records as meant, and undoes key by key", async () => {
  const { isolateHistory } = await import("/vendor/codemirror.esm.js");
  const typedDocuments = [
    {
      name: "heading, paragraph of two lines and inline marks, bullet list with nesting",
      keys: "# Plan↵↵**Bold** and *em* and `code` and [link](/u)↵next line↵↵- first↵⌫⌫  - nested↵⌫⌫⌫⌫- second↵⌫⌫↵Closing",
      target:
        "# Plan\n\n**Bold** and *em* and `code` and [link](/u)\nnext line\n\n- first\n  - nested\n- second\n\nClosing",
    },
    {
      name: "ordered list, task list, blockquote, and fenced code",
      keys: "1. one↵two↵⌫⌫⌫↵- [ ] todo↵done↵⌫⌫⌫⌫⌫⌫↵> quoted↵second quote↵⌫⌫↵```py⏎x = 1↵```↵after",
      target:
        "1. one\n2. two\n\n- [ ] todo\n- [ ] done\n\n> quoted\n> second quote\n\n```py\nx = 1\n```\nafter",
    },
  ];
  for (const { name, keys, target } of typedDocuments) {
    const f = await draftField("", 0, true);
    for (const ch of keys) {
      f.view.dispatch({ annotations: isolateHistory.of("full") });
      const before = f.view.state;
      f.type(ch);
      const after = f.view.state;
      if (after.doc.toString() !== before.doc.toString()) {
        f.press("Mod-z");
        assert.equal(
          f.view.state.doc.toString(),
          before.doc.toString(),
          `${name} undo after ${ch}`,
        );
        f.view.state = after;
      }
    }
    assert.equal(f.view.state.doc.toString(), target, name);
  }
});

test("cut/paste and copy/paste round-trip single-line and whole-block selections", async () => {
  const clipCases = [
    ["# Title\n\nBody text", 2, 7],
    ["# Title\n\nBody text", 0, 18],
    ["- one\n- two\n- three", 2, 5],
    ["- one\n- two\n- three", 0, 19],
    ["A **bold** word", 2, 10],
    ["A **bold** word", 4, 12],
    ["```\ncode\nline\n```", 4, 9],
    ["Alpha\n\nBravo", 0, 12],
    ["Alpha\n\nBravo", 0, 5],
    ["> quote line", 2, 12],
  ];
  for (const body of [true, false]) {
    for (const [source, from, to] of clipCases) {
      const clip = source.slice(from, to);
      // Cut then paste at the same caret restores source.
      const cutField = await draftField(source, from, body);
      cutField.view.dispatch({
        changes: { from, to, insert: "" },
        selection: { anchor: from },
        userEvent: "delete.cut",
      });
      cutField.paste(clip);
      assert.equal(
        cutField.view.state.doc.toString(),
        source,
        `cut+paste ${body ? "draft" : "comment"} ${JSON.stringify(source)} [${from},${to}]`,
      );
      // Copy then paste over the same selection restores source.
      const copyField = await draftField(source, from, body);
      copyField.view.dispatch({ selection: { anchor: from, head: to } });
      copyField.paste(clip);
      assert.equal(
        copyField.view.state.doc.toString(),
        source,
        `copy+paste ${body ? "draft" : "comment"} ${JSON.stringify(source)} [${from},${to}]`,
      );
    }
  }
});

test("the field's keys keep their promises over generated drafts", async () => {
  const { isolateHistory } = await import("/vendor/codemirror.esm.js");
  const start = Number(process.env.LEAF_FUZZ_SEED ?? 11);
  const next = random(start);
  /** @template T @param {T[]} list */
  const pick = (list) => list[Math.floor(next() * list.length)];
  const drafts = Number(process.env.LEAF_FUZZ_DRAFTS ?? 1500);
  const { fail, report } = failures();
  for (let n = 0; n < drafts; n++) {
    // Let the previous batch's DOM nodes be collected. WeakRef targets stay
    // alive through a whole JavaScript job, including its promise callbacks.
    if (n % 40 === 0) await setImmediate();
    const body = next() < 0.65;
    // Include empty starts alongside multi-line drafts.
    const length = next() < 0.05 ? 0 : 1 + Math.floor(next() * 7);
    const source = Array.from({ length }, () => pick(FUZZ_LINES)).join("\n");
    const caret = Math.floor(next() * (source.length + 1));
    const field = await draftField(source, caret, body);
    const { view } = field;
    const keys = [`@${caret}`];
    const named = () =>
      `seed ${start} draft ${n}, ${body ? "draft" : "comment"} ${JSON.stringify(source)}, ` +
      `keys ${JSON.stringify(keys)}`;
    for (let step = 0, steps = 1 + Math.floor(next() * 4); step < steps; step++) {
      if (step > 0 && next() < 0.35) {
        const docLen = view.state.doc.length;
        const anchor = Math.floor(next() * (docLen + 1));
        const head =
          docLen > 0 && next() < 0.35 ? Math.floor(next() * (docLen + 1)) : anchor;
        view.dispatch({ selection: { anchor, head } });
        keys.push(anchor === head ? `@${anchor}` : `@${anchor}..${head}`);
      }
      const key = pick(body ? FUZZ_KEYS : FUZZ_KEYS.filter((k) => k !== "Enter"));
      keys.push(key);
      view.dispatch({ annotations: isolateHistory.of("full") });
      try {
        checkStep(field, key, named(), fail);
      } catch (error) {
        assert.fail(`${named()} threw ${error.stack}`);
      }
    }
    if (n % 4 === 0)
      checkLeave(await draftField(view.state.doc.toString()), named(), fail);
    for (let was = null; was !== view.state.doc;) {
      was = view.state.doc;
      field.press("Mod-z");
    }
    if (view.state.doc.toString() !== source)
      fail("undo all", `${named()}: ${JSON.stringify(view.state.doc.toString())}`);
  }
  report();
});

test("an unchecked task item before inline markup places its whole checkbox", async () => {
  for (const source of [
    "- [ ] **bold**",
    "- [ ] *em*",
    "- [ ] `code`",
    "- [ ] [link](/u)",
  ]) {
    const box = placedMarkdownTokens(source).find(
      ({ token }) => token.type === "html_inline",
    );
    assert.ok(box, source);
    assert.equal(source.slice(box.from, box.to), "[ ]", source);
  }
});

test("a formula holds its dollars as the markers round its words", async () => {
  const source = "Cost $`c(x)`$ a request.";
  const placed = placedMarkdownTokens(source);
  const words = (/** @type {string} */ type) =>
    placed
      .filter(({ token }) => token.type === type)
      .map(({ from, to }) => source.slice(from, to));
  assert.deepEqual(words("code_inline"), ["$`c(x)`$"]);
  assert.deepEqual(words("text"), ["Cost ", " a request."]);
  assert.equal(
    placed.find(({ token }) => token.type === "code_inline")?.token.markup,
    "$`",
  );
});

test("non-enclosing highlights reveal syntax while enclosing highlights and pointer drags hold it collapsed", async () => {
  const source =
    "See [March 2026](https://example.com/1m-context-ga) and `/clear`.\n\n- Alpha\n- Beta";
  const linkStart = source.indexOf("[March");
  const itemStart = source.indexOf("- Alpha");
  const field = await draftField(source, 0, true);

  const marks = () =>
    previewInfo(field.view.state)
      .ranges.filter((r) => /\blf-md-mark\b/.test(r.cls))
      .map((r) => source.slice(r.from, r.to));

  // Adjacent highlight ending right before `[` does not reveal the unselected link.
  field.view.dispatch({ selection: { anchor: 0, head: linkStart } });
  assert.deepEqual(marks(), []);
  // Keyboard selection straddling `[` reveals the link's syntax before Backspace.
  field.view.dispatch({ selection: { anchor: 0, head: linkStart + 6 } });
  assert.deepEqual(marks(), ["[", "](https://example.com/1m-context-ga)"]);
  // Partial selection of `- ` reveals the list marker rather than treating it as enclosed.
  field.view.dispatch({
    selection: { anchor: itemStart, head: itemStart + 1 },
  });
  assert.deepEqual(marks(), ["- "]);
  // Enclosing selection (Cmd+A) collapses link, inline code, and list markers.
  field.view.dispatch({ selection: { anchor: 0, head: source.length } });
  assert.deepEqual(marks(), []);
  // Pointer drag starting from collapsed prose keeps syntax collapsed while straddling.
  field.view.dispatch({ selection: { anchor: 0 } });
  field.view.dispatch({
    selection: { anchor: 0, head: linkStart + 6 },
    userEvent: "select.pointer",
  });
  assert.deepEqual(marks(), []);
});
