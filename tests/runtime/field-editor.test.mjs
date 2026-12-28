/* The field's own keys, in a comment box, whose owner reserves Return, and in a field that
   edits a body in place: Return begins a line only where the field can be edited, keys at
   the edge of a line's shown words act on the blocks the field shows, and a seeded fuzzer
   holds every key to what the field promises over generated drafts. */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import process from "node:process";
import test from "node:test";
import { setImmediate } from "node:timers/promises";

import { placedMarkdownTokens, renderMarkdown } from "/runtime/lib/markdown.js";
import { fieldState } from "/runtime/annotations/composing/field-editor.js";
import { differing } from "/runtime/lib/text-alignment.js";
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
      body: () => true,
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

const LEFT = "```\ncode\n```\nafter";
test("a fence is left by typing its marks, or by Return on its blank last line", async () => {
  for (const [name, keys, expected] of [
    ["marks ending the code's last line", "```⏎code```after", LEFT],
    ["marks, then Shift+Enter", "```⏎code```⏎after", LEFT],
    ["marks on their own line", "```⏎code⏎```after", LEFT],
    ["Return on a blank last line", "```⏎code⏎⏎after", LEFT],
    ["marks in a quote", "> ```⏎x```after", "> ```\n> x\n> ```\n> after"],
    ["Return in a quote", "> ```⏎x⏎⏎after", "> ```\n> x\n> ```\n> after"],
    ["marks in an item", "- ```⏎x```b", "- ```\n  x\n  ```\n  b"],
    ["Return in an item", "- ```⏎x⏎⏎b", "- ```\n  x\n  ```\n  b"],
    ["a shorter run stays code", "````⏎x```", "````\nx```"],
    ["Return before any code", "```⏎⏎a", "```\n\na"],
    ["marks amid a closed fence stay code", "```⏎a⏎b⏎```↑↑```", "```\na```\nb\n```"],
    ["going back through the closing marks", "```⏎a```⌫", "```\na\n``"],
    ["one undo takes Return back", "```⏎a⏎⏎↶", "```\na\n"],
    ["one undo takes the closing marks back", "```⏎a```↶", "```\na``"],
  ]) {
    const field = await draftField("");
    assert.equal(field.type(keys), expected, name);
  }
});

test("Shift+Enter begins each line in the containers the message reads it in", async () => {
  for (const [name, keys, expected] of [
    ["a fence in a quote", "> ```⏎x⏎```⏎after", "> ```\n> x\n> ```\n> after"],
    ["a fence in an item", "- a⏎```⏎x⏎```⏎more", "- a\n- ```\n  x\n  ```\n  more"],
    ["leaving a list", "- a⏎⏎b", "- a\n\nb"],
    ["leaving a quote", "> a⏎⏎b", "> a\n\nb"],
    ["leaving a nested quote", "> > a⏎⏎b", "> > a\n>\n> b"],
    ["outdenting a nested item", "1. a⏎b⏎⌫⌫⌫   1. c⏎⏎d", "1. a\n2. b\n   1. c\n3. d"],
    ["leaving a list, then its quote", "> - a⏎⏎⏎x", "> - a\n\nx"],
    ["continuing a task", "- [ ] a⏎b", "- [ ] a\n- [ ] b"],
    ["brackets that are words", "> a⏎[ ]⏎b", "> a\n> [ ]\n> b"],
    ["leaving a task list", "- [ ] a⏎⏎b", "- [ ] a\n\nb"],
  ]) {
    const field = await draftField("");
    assert.equal(field.type(keys), expected, name);
  }
  const split = await draftField("- one two", "- one ".length);
  assert.equal(split.type("⏎"), "- one \n- two", "splitting an item");
});

test("a paste keeps a fence's marks and its containers", async () => {
  for (const [name, source, pasted, expected] of [
    ["after the opening marks", "```", "one\ntwo", "```\none\ntwo"],
    ["after the opening marks, one word", "```", "one", "```\none"],
    ["after a language", "```python", "x = 1", "```python\nx = 1"],
    ["after the closing marks", "```\ncode\n```", "after", "```\ncode\n```\nafter"],
    ["among the words on the opening line", "```a b ", "c", "```a b c"],
    ["in the code", "```\ncode", " more", "```\ncode more"],
    ["in a quote", "> ```", "one\ntwo", "> ```\n> one\n> two"],
    ["in an item", "- ```", "one\ntwo", "- ```\n  one\n  two"],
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
});

// Every draft of one or two blocks built from these parts, written as the blocks a user
// means the message to hold: prose, or code entered by typing or a paste and left by
// each way out, in a quote, a list item or neither. Each is typed, and its sent message
// held to the blocks it meant. Each way into code meets each way out and each block
// after it, and a failure, named by its keys in the notation of the tables above, is
// small enough to join one of them.
const LEAVE = ["```", "```⏎", "⏎```⏎", "⏎⏎"];
const PROSE = { kind: "prose", text: "it says:" };
const CODE = [false, true].flatMap((pasted) =>
  ["", "py"].flatMap((lang) =>
    [["Read access to code"], ["Read access to code", "x = 1", "echo hi"]].map(
      (lines) => ({ kind: "code", lang, lines, pasted }),
    ),
  ),
);
const DRAFTS = ["", "> ", "- "].flatMap((container) => {
  const last = [PROSE, ...CODE];
  const left = CODE.flatMap((code) => LEAVE.map((leave) => ({ ...code, leave })));
  return [
    ...last.map((block) => ({ container, blocks: [block] })),
    ...[PROSE, ...left].flatMap((block) =>
      last.map((next) => ({ container, blocks: [block, next] })),
    ),
  ];
});

/** The keys that write `draft` (`draftField`, `type`), and the pastes between them. */
function keysOf({ container, blocks }) {
  /** @type {({keys: string} | {paste: string})[]} */
  const steps = [{ keys: container }];
  blocks.forEach((block, at) => {
    const next = blocks[at + 1];
    if (block.kind === "prose") {
      steps.push({ keys: `${block.text}${next ? "⏎" : ""}` });
      return;
    }
    steps.push({ keys: `\`\`\`${block.lang}` });
    if (block.pasted) steps.push({ paste: block.lines.join("\n") });
    else steps.push({ keys: block.lines.map((line) => `⏎${line}`).join("") });
    if (!next) return;
    // Backticks typed after closing marks lengthen them, so a new block starts a line.
    const leave = block.leave === "```" && next.kind === "code" ? "```⏎" : block.leave;
    steps.push({ keys: leave });
  });
  return steps;
}

// Prose one block after another reads as lines of one: in a paragraph, or in list
// items Shift+Enter began.
/** @param {{kind: string, text: string}[]} blocks */
const joined = (blocks) =>
  blocks.reduce((out, block) => {
    const before = out.at(-1);
    if (block.kind === "prose" && before?.kind === "prose")
      before.text += `\n${block.text}`;
    else out.push({ ...block });
    return out;
  }, []);

/** The blocks the message renders `source` as, inside its quote or list items. */
function sentBlocks(source, renderMarkdown) {
  const body = document.createElement("div");
  body.innerHTML = renderMarkdown(source);
  for (const br of body.querySelectorAll("br")) br.replaceWith("\n");
  const holders = body.querySelectorAll(":scope > blockquote, :scope > ul > li");
  const blocks = [];
  for (const holder of holders.length ? holders : [body]) {
    // A tight list item holds its words with no paragraph around them.
    for (const node of holder.childNodes) {
      const code = node.nodeName === "PRE";
      const text = code ? node.textContent.replace(/\n$/, "") : node.textContent.trim();
      if (code || text) blocks.push({ kind: code ? "code" : "prose", text });
    }
  }
  return joined(blocks);
}

test("what a draft's keys meant is what its message holds", async () => {
  const { renderMarkdown } = await import("/runtime/lib/markdown.js");
  for (const draft of DRAFTS) {
    const steps = keysOf(draft);
    const keys = steps
      .map((step) =>
        "paste" in step ? `[paste ${JSON.stringify(step.paste)}]` : step.keys,
      )
      .join("");
    const field = await draftField("");
    let source = "";
    try {
      for (const step of steps)
        source = "paste" in step ? field.paste(step.paste) : field.type(step.keys);
    } catch (error) {
      assert.fail(`${keys}\nthrew ${error.stack}`);
    }
    const sent = JSON.stringify(sentBlocks(source, renderMarkdown));
    const meant = JSON.stringify(
      joined(
        draft.blocks.map((block) =>
          block.kind === "code"
            ? { kind: "code", text: block.lines.join("\n") }
            : block,
        ),
      ),
    );
    if (sent !== meant)
      assert.fail(
        `${keys}\nleft ${JSON.stringify(source)}\nsent ${sent}\nmeant ${meant}`,
      );
  }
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
    // Return begins the next item, from any of an item's lines, and Shift+Enter a line of
    // the same one.
    ["in an item", "- Alpha ▏bravo", enter("Enter"), "- Alpha \n- ▏bravo"],
    ["in a numbered item", "1. Alpha▏", enter("Enter"), "1. Alpha\n2. ▏"],
    ["in a done task", "- [x] Alpha▏", enter("Enter"), "- [x] Alpha\n- [ ] ▏"],
    ["on an item's second line", "- A\n  B▏", enter("Enter"), "- A\n  B\n- ▏"],
    ["on an empty item", "- A\n- ▏", enter("Enter"), "- A\n\n▏"],
    ["Shift+Enter in an item", "- A▏\n- B", enter("Shift-Enter"), "- A\n  ▏\n- B"],
    // Before an item's first words there is no line of it to break, so both begin an item.
    ["Shift+Enter at an item's words", "- ▏A", enter("Shift-Enter"), "- \n- ▏A"],
    ["Shift+Enter in a line", "Alpha ▏bravo.", enter("Shift-Enter"), "Alpha \n▏bravo."],
    // Before a heading's words the line goes above its `#`, and the caret with it.
    ["at a heading's words", "A\n\n# ▏Title", enter("Enter"), "A\n\n▏\n# Title"],
    ["at a quoted heading's", "> # ▏Title", enter("Enter"), "> ▏\n> # Title"],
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

// Generate the line from the block the writer means. Comparing two readings of
// the same Markdown would miss a mistake they share, and checking only the finished
// word would miss a second bullet that flashes while typing `- *but*`.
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
      // Until the space, the marker itself is words.
      for (const ch of marker) {
        const source = field.type(ch);
        assert.equal(drawn(field), Number(ch === " "), JSON.stringify(source));
      }
      const start = before + marker;
      assert.equal(field.view.state.doc.toString(), start);
      const opened = field.view.state;
      const bodies = ["Para", "+1", "1.5", "#1", "*but*"];
      if (marker && !marker.startsWith("#")) bodies.push("- again", "1. x");
      for (const body of bodies) {
        field.view.state = opened;
        let was = start;
        for (const ch of body) {
          const source = field.type(ch);
          assert.equal(source, was + ch);
          assert.equal(drawn(field), Number(Boolean(marker)), JSON.stringify(source));
          const typed = field.view.state;
          assert.equal(field.type("⌫"), was, JSON.stringify(source));
          field.view.state = typed;
          was = source;
        }
      }
    }
  }
  // Splitting at the first word adds an empty item above it. Count the bullets
  // too, since a dash read as part of the paragraph would take the same space.
  for (const [marker, split] of [
    ["- ", "- \n- "],
    ["1. ", "1. \n2. "],
    ["- [x] ", "- \n- [x] "],
  ]) {
    const source = `Prose\n${marker}Start\n- `;
    const field = await draftField(source, source.indexOf("Start"));
    const after = field.type("⏎");
    const { state } = field.view;
    assert.equal(after, `Prose\n${split}Start\n- `);
    assert.equal(state.selection.main.head, after.indexOf("Start"));
    assert.equal(
      previewInfo(state).boxes.filter((box) => box.cls.includes("lf-md-listed")).length,
      3,
      after,
    );
  }
  const carried = await draftField("- a");
  assert.equal(carried.type("⏎- again"), "- a\n- - again");
  assert.equal(drawn(carried), 1);
  // An item pasted into an item stays its list's.
  assert.equal(
    (await draftField("- first\n  Next", 7, true)).paste("one\n- two"),
    "- firstone\n- two\n  Next",
  );
  // Return with a task's first words selected takes them, and its box stays with the
  // words after.
  const task = await draftField("- [x] Foo Bar", 6, true);
  task.view.dispatch({ selection: { anchor: 6, head: 9 } });
  assert.equal(task.type("↵"), "- \n- [x]  Bar");
  // An item left for the next line of its own keeps the space that makes it one.
  assert.equal((await draftField("- > ")).type("⏎x"), "- \n  x");
});

test("a field shows the spaces its lines start with", async () => {
  const hidden = ({ view: { state } }) =>
    previewInfo(state).ranges.filter(({ replace }) => replace).length;
  const field = await draftField("if x:\n");
  assert.equal(field.type("   go"), "if x:\n   go");
  assert.equal(hidden(field), 0);
  // In a list item they place the line under its words.
  assert.equal(hidden(await draftField("- item\n  more")), 1);
});

// The rules every key keeps, over drafts built from every Markdown block:
// - Record: the draft holds what a plain text box would, with the caret where it would
//   stand. A fence's closing marks may take a line break before or after them, and Return
//   may write and take whitespace and markers besides.
// - Undo: one Undo gives back the words and the selection.
// - Lines: Return changes the number of lines on either side of the caret by at most one.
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

/** @typedef {{ ch: string, fmt: string }} StyledChar */
/** @typedef {{ path: string[], kind: string, gap: string | null, chars: StyledChar[], text: string }} RenderedBlock */

/** Build S(source): leaf blocks parsed from production `renderMarkdown` HTML. */
function renderedBlocks(source) {
  const root = document.createElement("div");
  root.innerHTML = renderMarkdown(source, {});
  /** @type {RenderedBlock[]} */
  const blocks = [];

  /** @param {Node} node @param {string} fmt @param {StyledChar[]} out */
  function collectInline(node, fmt, out) {
    if (node.nodeType === 3) {
      for (const ch of node.data) out.push({ ch, fmt });
      return;
    }
    if (node.nodeType !== 1) return;
    const el = /** @type {HTMLElement} */ (node);
    const tag = el.tagName;
    if (tag === "BR") {
      out.push({ ch: "\n", fmt });
      return;
    }
    if (tag === "IMG") {
      out.push({
        ch: "\uFFFC",
        fmt: `${fmt}|img:${el.getAttribute("src") ?? ""}|${el.getAttribute("alt") ?? ""}`,
      });
      return;
    }
    if (tag === "INPUT" && el.classList.contains("task-list-item-checkbox")) return;
    /** @type {Record<string, string>} */
    const inlineTags = {
      STRONG: "strong",
      EM: "em",
      S: "s",
      DEL: "s",
      CODE: "code",
    };
    const tagFmt =
      inlineTags[tag] ?? (tag === "A" ? `a:${el.getAttribute("href") ?? ""}` : null);
    const nextFmt = tagFmt
      ? fmt
        ? [...fmt.split(","), tagFmt].sort().join(",")
        : tagFmt
      : fmt;
    for (const child of el.childNodes) collectInline(child, nextFmt, out);
  }

  /** @param {string[]} path @param {string} kind @param {string | null} gap @param {Iterable<Node>} nodes */
  function pushInline(path, kind, gap, nodes) {
    /** @type {StyledChar[]} */
    const chars = [];
    for (const node of nodes) collectInline(node, "", chars);
    while (kind === "li-inline" && chars.length && chars.at(-1).ch === "\n")
      chars.pop();
    const text = chars.map((c) => c.ch).join("");
    if (kind === "li-inline" && !text.trim()) return;
    blocks.push({
      path: [...path],
      kind: kind === "li-inline" ? "p" : kind,
      gap,
      chars,
      text,
    });
  }

  /** @param {HTMLElement} el @param {string[]} path */
  function walk(el, path) {
    /** @type {Node[]} */
    let pending = [];
    const flush = (/** @type {string | null} */ gap) => {
      if (!pending.length) return;
      pushInline(path, "li-inline", gap, pending);
      pending = [];
    };
    for (const child of el.childNodes) {
      if (child.nodeType === 3) {
        if (child.data.trim() || pending.length) pending.push(child);
        continue;
      }
      if (child.nodeType !== 1) continue;
      const node = /** @type {HTMLElement} */ (child);
      const tag = node.tagName;
      const gap = node.getAttribute("data-lf-gap");
      if (tag === "BLOCKQUOTE") {
        flush(el.getAttribute?.("data-lf-gap") ?? null);
        walk(node, [...path, "quote"]);
      } else if (tag === "UL" || tag === "OL") {
        flush(el.getAttribute?.("data-lf-gap") ?? null);
        for (const li of node.children) {
          if (li.tagName !== "LI") continue;
          let step = tag === "UL" ? "bullet" : "ordered";
          if (li.classList.contains("task-list-item")) {
            const box = li.querySelector(
              ":scope > input.task-list-item-checkbox, :scope > p > input.task-list-item-checkbox",
            );
            step = box?.hasAttribute("checked") ? "task:x" : "task: ";
          }
          const before = blocks.length;
          walk(/** @type {HTMLElement} */ (li), [...path, step]);
          if (blocks.length === before)
            blocks.push({
              path: [...path, step],
              kind: "p",
              gap: li.getAttribute("data-lf-gap"),
              chars: [],
              text: "",
            });
        }
      } else if (tag === "P") {
        flush(el.getAttribute?.("data-lf-gap") ?? null);
        pushInline(path, "p", gap, node.childNodes);
      } else if (/^H[1-6]$/.test(tag)) {
        flush(el.getAttribute?.("data-lf-gap") ?? null);
        pushInline(path, tag.toLowerCase(), gap, node.childNodes);
      } else if (tag === "PRE") {
        flush(el.getAttribute?.("data-lf-gap") ?? null);
        const text = node.textContent.replace(/\n$/, "");
        blocks.push({
          path: [...path],
          kind: "code",
          gap,
          chars: [...text].map((ch) => ({ ch, fmt: "pre" })),
          text,
        });
      } else if (tag === "HR") {
        flush(el.getAttribute?.("data-lf-gap") ?? null);
        blocks.push({ path: [...path], kind: "hr", gap, chars: [], text: "" });
      } else if (tag === "TABLE") {
        flush(el.getAttribute?.("data-lf-gap") ?? null);
        /** @type {StyledChar[]} */
        const chars = [];
        for (const row of node.querySelectorAll("tr")) {
          if (chars.length) chars.push({ ch: "\n", fmt: "" });
          let first = true;
          for (const cell of row.querySelectorAll("th, td")) {
            if (!first) chars.push({ ch: "\t", fmt: "" });
            first = false;
            collectInline(cell, "", chars);
          }
        }
        blocks.push({
          path: [...path],
          kind: "table",
          gap,
          chars,
          text: chars.map((c) => c.ch).join(""),
        });
      } else if (/^(SPAN|STRONG|EM|S|DEL|CODE|A|BR|IMG|INPUT)$/.test(tag)) {
        pending.push(node);
      } else {
        flush(el.getAttribute?.("data-lf-gap") ?? null);
        blocks.push({
          path: [...path],
          kind: "html",
          gap,
          chars: [],
          text: node.outerHTML,
        });
      }
    }
    flush(el.getAttribute?.("data-lf-gap") ?? null);
  }

  walk(root, []);
  return blocks;
}

/** Canonical comparison key for a rendered leaf block (ignoring gap and list numbers). */
const blockSignature = (/** @type {RenderedBlock} */ b) =>
  JSON.stringify([
    b.path,
    b.kind,
    b.text.replace(/[ \t]+/g, " ").trim(),
    b.chars.filter((c) => !/\s/.test(c.ch)),
  ]);

/** Flattened non-whitespace character+format stream across all leaf blocks. */
/** Read decorations and block wrappers directly from `livePreview`. */
function previewInfo(state) {
  /** @type {Map<number, string>} */
  const lines = new Map();
  /** @type {{ from: number, to: number, cls: string, tag: string, replace: boolean }[]} */
  const ranges = [];
  /** @type {{ from: number, to: number, name: string, shown?: string }[]} */
  const widgets = [];
  for (const provider of state.facet(EditorView.decorations)) {
    const set = typeof provider === "function" ? provider({ state }) : provider;
    set.between(0, state.doc.length, (from, to, val) => {
      const s = val.spec;
      if (from === to && !s.widget) {
        if (s.class)
          lines.set(from, (lines.get(from) ? `${lines.get(from)} ` : "") + s.class);
      } else if (s.widget) {
        widgets.push({
          from,
          to,
          name: s.widget.constructor.name,
          shown: s.widget.shown,
        });
      } else {
        ranges.push({
          from,
          to,
          cls: s.class ?? "",
          tag: s.tagName ?? "",
          replace: Boolean(val.isReplace),
        });
      }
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
  return { lines, ranges, widgets, boxes };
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

// Text without what Return may write and take of its own: whitespace and markers.
const unmarked = (text) => text.replace(/[\s>#+*`~\d.)[\]xX-]/g, "");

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

  const plain = inPlainBox(was, main, key);
  const left = `${label}: ${JSON.stringify(was)} -> ${JSON.stringify(now)}`;
  if (key === "Enter" || key === "Shift-Enter") {
    if (main.empty && now === was) fail("Return did nothing", left);
    if (![plain.text, was].map(unmarked).includes(unmarked(now))) fail("record", left);
    const around = ({ doc, selection }) => {
      const at = doc.lineAt(selection.main.head).number;
      return [at, doc.lines - at];
    };
    const [above, below] = around(before.update(before.replaceSelection("")).state);
    const [top, bottom] = around(after);
    if (Math.abs(top - above) > 1 || Math.abs(bottom - below) > 1) fail("lines", left);
    return;
  }
  const { head } = after.selection.main;
  if (now === plain.text && head === plain.caret) return;
  const { from, to, insert } = differing(plain.text, now);
  const line = plain.text.slice(from, main.from + 1);
  const fence =
    key.startsWith("type:") &&
    from === to &&
    /^\n[\s>]*$/.test(insert) &&
    /^(?:`{3,}|~{3,}|.)$/.test(line);
  if (!fence) fail("record", left);
}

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

test("blank lines stand outside a list", async () => {
  // Blank lines between loose list items stand outside `.lf-md-item` block wrappers.
  for (const loose of [
    "- First\n\n- Second",
    "- First\n\n\n- Second",
    "1. One\n\n2. Two",
  ]) {
    const f = await draftField(loose, 0, true);
    const { boxes } = previewInfo(f.view.state);
    const doc = f.view.state.doc;
    for (let ln = 1; ln <= doc.lines; ln++) {
      const line = doc.line(ln);
      if (line.text.trim()) continue;
      const wrapped = boxes.some(
        (b) => /\blf-md-item\b/.test(b.cls) && b.from <= line.from && line.to <= b.to,
      );
      assert.equal(
        wrapped,
        false,
        `blank line ${ln} in ${JSON.stringify(loose)} must not be wrapped by .lf-md-item`,
      );
    }
  }
});

test("typing multi-block documents from empty undoes key by key and renders as meant", async () => {
  const { isolateHistory } = await import("/vendor/codemirror.esm.js");
  const typedDocuments = [
    {
      name: "heading, paragraph of two lines and inline marks, bullet list with nesting",
      keys: "# Plan↵↵**Bold** and *em* and `code` and [link](/u)↵next line↵↵- first↵⌫⌫  - nested↵↵second↵↵Closing",
      target:
        "# Plan\n\n**Bold** and *em* and `code` and [link](/u)\nnext line\n\n- first\n  - nested\n- second\n\nClosing",
    },
    {
      name: "ordered list, task list, blockquote, and fenced code",
      keys: "1. one↵two↵↵- [ ] todo↵done↵↵> quoted↵second quote↵↵```py⏎x = 1```after",
      target:
        "1. one\n2. two\n\n- [ ] todo\n- [ ] done\n\n> quoted\n> second quote\n\n```py\nx = 1\n```\n\nafter",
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
    const gotBlocks = renderedBlocks(f.view.state.doc.toString()).map(blockSignature);
    const wantBlocks = renderedBlocks(target).map(blockSignature);
    assert.deepEqual(
      gotBlocks,
      wantBlocks,
      `empty-start document ${name}:\ngot: ${JSON.stringify(f.view.state.doc.toString())}`,
    );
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
