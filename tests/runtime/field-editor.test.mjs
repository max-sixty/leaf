/* The field's own keys, whether its Markdown reads as a message or as the Markdown file
   a body displays: Return keeps code's indentation and native editability, keys at the
   edge of a line's shown words act on the blocks the field shows, and a seeded fuzzer
   holds every key to what the field promises over generated drafts. */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import process from "node:process";
import test from "node:test";
import { setImmediate } from "node:timers/promises";

import { placedMarkdownTokens, renderMarkdown } from "/runtime/lib/markdown.js";
import { fieldState } from "/runtime/annotations/composing/field-editor.js";
import { EditorView, keymap } from "/vendor/codemirror.esm.js";

import { random } from "./seeded.mjs";

/** Press Enter with the caret after `code` in `source`, returning the press's result
 * and the words after it. */
async function enterAfterCode(source, { message, readOnly = false }) {
  const caret = source.indexOf("code") + "code".length;
  const state = fieldState(
    { base: source, text: source, anchor: caret, head: caret, steps: [] },
    {
      typed: (insert) => insert(),
      returned: () => true,
      oneLine: () => false,
      message: () => message,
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

for (const message of [true, false]) {
  for (const readOnly of [false, true]) {
    test(`Enter ${readOnly ? "refuses a read-only" : "keeps indentation in an editable"} ${message ? "draft" : "file"} code fence`, async () => {
      const source = "```\n    code\n```";
      const { handled, words } = await enterAfterCode(source, {
        message,
        readOnly,
      });
      assert.equal(handled, !readOnly);
      assert.equal(words, readOnly ? source : "```\n    code\n    \n```");
    });
  }
}

test("Enter continues the indented code a Markdown body reads, as a file does", async () => {
  // The field reads its words as the body it edits does, where four spaces after a
  // blank line open code, so Return writes the code's next line rather than a break.
  const source = "Run:\n\n    code";
  assert.deepEqual(await enterAfterCode(source, { message: false }), {
    handled: true,
    words: "Run:\n\n    code\n    ",
  });
});

test("read-only fields keep paragraph and list words when Return is pressed", async () => {
  for (const [source, message] of [
    ["hello world", false],
    ["- hello", true],
  ]) {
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
          oneLine: () => false,
          message: () => message,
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
 * and stays put at the draft's ends. */
async function draftField(source, caret = source.length, message = true) {
  const { EditorSelection } = await import("/vendor/codemirror.esm.js");
  const view = {
    state: fieldState(
      { base: source, text: source, anchor: caret, head: caret, steps: [] },
      {
        typed: (insert) => insert(),
        returned: () => true,
        oneLine: () => false,
        message: () => message,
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
    moveByChar(range, forward) {
      const head = range.head + (forward ? 1 : -1);
      return EditorSelection.cursor(Math.max(0, Math.min(head, view.state.doc.length)));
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
  /** @param {string} key, Shift+Tab as `Shift-Tab` */
  const press = (key) => {
    const [name, shift] = key === "Shift-Tab" ? ["Tab", true] : [key, false];
    return view.state
      .facet(keymap)
      .flat()
      .filter((binding) => binding.key === name)
      .some((binding) => (shift ? binding.shift : binding.run)?.(view));
  };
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
    // Backspace as `⌫`, Delete as `⌦`, the vertical arrows as `↑` and `↓`, and undo as `↶`.
    /** @param {string} keys */
    type(keys) {
      const named = {
        "↵": "Enter",
        "⏎": "Shift-Enter",
        "⌫": "Backspace",
        "⌦": "Delete",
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
test("a fence is left by typing its marks, or by Down from the draft's last line", async () => {
  for (const [name, keys, expected] of [
    ["marks ending the code's last line", "```⏎code```after", LEFT],
    ["marks, then Shift+Enter", "```⏎code```⏎after", LEFT],
    ["marks on their own line", "```⏎code⏎```after", LEFT],
    ["Down from the code", "```⏎code↓after", LEFT],
    ["Down from a blank line", "```⏎code⏎↓after", LEFT],
    // A vertical step carries a goal column, and CodeMirror's selections compare it, so
    // the step that only dropped it at the draft's end took Down's press.
    ["Down after moving up", "```⏎x⏎code↑↓↓after", "```\nx\ncode\n```\nafter"],
    ["Down from the closing marks", "```⏎code⏎```↓after", LEFT],
    ["marks in a quote", "> ```⏎x```after", "> ```\n> x\n> ```\n> after"],
    ["Down in a quote", "> ```⏎x↓after", "> ```\n> x\n> ```\n> after"],
    ["marks in an item", "- ```⏎x```b", "- ```\n  x\n  ```\n  b"],
    ["Down in an item", "- ```⏎x↓b", "- ```\n  x\n  ```\n  b"],
    ["a shorter run stays code", "````⏎x```", "````\nx```"],
    ["blank lines stay in the code", "```⏎a⏎⏎⏎b", "```\na\n\n\nb"],
    ["marks amid a closed fence stay code", "```⏎a⏎b⏎```↑↑```", "```\na```\nb\n```"],
    ["going back through the closing marks", "```⏎a```⌫", "```\na\n``"],
    ["one undo takes Down back", "```⏎a↓↶", "```\na"],
    ["one undo takes the closing marks back", "```⏎a```↶", "```\na``"],
  ]) {
    const field = await draftField("");
    assert.equal(field.type(keys), expected, name);
  }
});

test("Down leaves the indented code a body reads", async () => {
  for (const [source, expected] of [
    ["Run:\n\n    code", "Run:\n\n    code\n\nafter"],
    ["> Run:\n>\n>     code\n>     ", "> Run:\n>\n>     code\n> \n> after"],
    // Code of only spaces, as Shift+Enter and four spaces leave it.
    ["Run:\n\n    ", "Run:\n\nafter"],
    ["    ", "    \n\nafter"],
  ]) {
    const field = await draftField(source, undefined, false);
    assert.equal(field.type("↓after"), expected, source);
  }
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

// Every draft of one or two blocks built from these parts, written as the blocks a user
// means the message to hold: prose, or code entered by typing or a paste and left by
// each way out, in a quote, a list item or neither. Each is typed, and its sent message
// held to the blocks it meant. Each way into code meets each way out and each block
// after it, and a failure, named by its keys in the notation of the tables above, is
// small enough to join one of them.
const LEAVE = ["```", "```⏎", "⏎```⏎", "```↓", "↓", "⏎↓", "↑↓↓"];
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
const shown = (source) => renderMarkdown(source, {}, false);

/** Press Return in `field`, as the draft's Enter binding takes it. */
const pressReturn = (field) =>
  field.view.state
    .facet(keymap)
    .flat()
    .filter((binding) => binding.key === "Enter")
    .some((binding) => binding.run?.(field.view));

test("Return beside a formatted paragraph's words keeps its markup with them", async () => {
  for (const [source, caret, typed] of [
    // Before the first word, the paragraph moves down one line and the caret stays before its markup.
    ["Alpha\n\n**Bravo**", 9, "Alpha\n\n\nX**Bravo**"],
    ["Alpha\n\n[Bravo](/b)", 8, "Alpha\n\n\nX[Bravo](/b)"],
    ["Alpha\n\n`Bravo`", 8, "Alpha\n\n\nX`Bravo`"],
    // After the last word, a new paragraph opens below.
    ["**Alpha**\n\nBravo", 7, "**Alpha**\n\nX\n\nBravo"],
    // A link with no words has no side to act past.
    ["[](/url)", 0, "\nX[](/url)"],
  ]) {
    const field = await draftField(source, caret, false);
    assert.ok(pressReturn(field), source);
    assert.equal(field.type("X"), typed, source);
    // Undo puts the caret back where it stood, inside the markup.
    const undone = await draftField(source, caret, false);
    pressReturn(undone);
    assert.equal(undone.type("↶"), source, source);
    assert.equal(undone.view.state.selection.main.head, caret, source);
  }
  // A selection's words go, and the markup around them stays whole across the break.
  const field = await draftField("[abcdef](/x)", 7, false);
  field.view.dispatch({ selection: { anchor: 4, head: 7 } });
  assert.ok(pressReturn(field));
  assert.equal(field.type("X"), "[abc\\\nX](/x)");
});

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
  const field = await draftField(text, caret, false);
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

for (const [inside, whole] of [
  ["[a&amp;▏bcde](u)", "[a&amp;bcde](u)"],
  ["[a&▏bcde](u)", "[a&bcde](u)"],
  ["![link▏](u)", "![link](u)"],
  ["![link▏](/long-target)", "![link](/long-target)"],
]) {
  test(`Return splits a heading after ${inside}`, async () => {
    await checkDraftEdit(`# A ${inside} B`, pressReturn, `# A ${whole}\n\n▏B`);
  });
}

for (const delimiter of ["\\", "  "]) {
  test(`pasting a heading after a ${JSON.stringify(delimiter)} hard break`, async () => {
    await checkDraftEdit(`A${delimiter}\n▏`, "word\n---", "A\n\nword\n---▏");
  });
}

test("pasting two lines into quoted indented code keeps the following code", async () => {
  await checkDraftEdit(
    ">     A\n>     ▏\n>     B",
    "x\nout",
    ">     A\n>     x\n>     out▏\n>     B",
  );
  const field = await checkDraftEdit(
    ">     A\n>     ▏replace tail\n>     B",
    (field) => {
      const { head } = field.view.state.selection.main;
      field.view.dispatch({ selection: { anchor: head + "replace".length, head } });
      field.paste("x\nout");
    },
    ">     A\n>     x\n>     out▏ tail\n>     B",
  );
  field.press("Mod-z");
  assert.equal(field.view.state.doc.toString(), ">     A\n>     replace tail\n>     B");
  const { anchor, head } = field.view.state.selection.main;
  assert.deepEqual([anchor, head], [21, 14]);
});

test("pasting in an item's code preserves the pasted indentation and following line", async () => {
  for (const [start, indent, original = indent, extra = "  "] of [
    ["- a\n\n", "      "],
    ["10. a\n\n", "        "],
    ["> - a\n>\n", ">       "],
    ["- a\n\n", "      ", "\t  ", "\t"],
    ["> A quote.\n>\n", ">     ", "> \t  "],
  ]) {
    const source = `${start}${indent}A\n${original}▏\n${indent}B`;
    await checkDraftEdit(
      source,
      `x\n${extra}out`,
      `${start}${indent}A\n${original}x\n${indent}${extra}out▏\n${indent}B`,
    );
  }
});

test("Return splits blocks and headings with a blank line; Shift+Enter writes a hard break", async () => {
  for (const [name, source, action, expected] of [
    ["Return splits a paragraph", "Alpha. ▏Bravo.", pressReturn, "Alpha.\n\n▏Bravo."],
    [
      "second Return adds one blank line",
      "Alpha. ▏Bravo.",
      (f) => {
        pressReturn(f);
        pressReturn(f);
      },
      "Alpha.\n\n\n▏Bravo.",
    ],
    [
      "Backspace after double Return removes the extra blank line",
      "Alpha. ▏Bravo.",
      (f) => {
        pressReturn(f);
        pressReturn(f);
        f.press("Backspace");
      },
      "Alpha.\n\n▏Bravo.",
    ],
    [
      "Return splits a list item",
      "- Alpha. ▏Bravo.",
      pressReturn,
      "- Alpha.\n- ▏Bravo.",
    ],
    [
      "Return splits an ordered list item",
      "1. Alpha. ▏Bravo.",
      pressReturn,
      "1. Alpha.\n2. ▏Bravo.",
    ],
    [
      "Return splits a task item into an open task",
      "- [x] Alpha. ▏Bravo.",
      pressReturn,
      "- [x] Alpha.\n- [ ] ▏Bravo.",
    ],
    [
      "Return splits a quoted paragraph",
      "> Alpha. ▏Bravo.",
      pressReturn,
      "> Alpha.\n>\n> ▏Bravo.",
    ],
    [
      "Return inside bold falls back to a hard break",
      "**Alpha ▏Bravo**",
      pressReturn,
      "**Alpha \\\n▏Bravo**",
    ],
    [
      "Shift+Enter writes a hard break in a list item",
      "- Alpha. ▏Bravo.",
      (f) => f.press("Shift-Enter"),
      "- Alpha. \\\n  ▏Bravo.",
    ],
    [
      "Shift+Enter then Return promotes the hard break to a paragraph break",
      "Alpha. ▏Bravo.",
      (f) => {
        f.press("Shift-Enter");
        pressReturn(f);
      },
      "Alpha.\n\n▏Bravo.",
    ],
    [
      "Return at a hard break's line end",
      "Alpha. ▏\\\nBravo.",
      pressReturn,
      "Alpha.\n\n▏Bravo.",
    ],
    [
      "Return after a quoted hard break carries >",
      "> Alpha. \\\n> ▏Bravo.",
      pressReturn,
      "> Alpha.\n>\n> ▏Bravo.",
    ],
    [
      "Return before a block-opening marker escapes it",
      "Alpha. ▏10. Bravo",
      pressReturn,
      "Alpha.\n\n▏10\\. Bravo",
    ],
    ["Return on an empty heading clears it", "# ▏", pressReturn, "▏"],
    [
      "Return at a heading's end opens a spaced paragraph",
      "# Title▏\n\nBody.",
      pressReturn,
      "# Title\n\n▏\n\nBody.",
    ],
    [
      "Return at a heading's start then Backspace keeps the heading",
      "Para.\n\n# ▏Title",
      (f) => {
        pressReturn(f);
        f.press("Backspace");
      },
      "Para.\n▏\n# Title",
    ],
    [
      "Return at a paragraph touching a heading adds one blank line",
      "# Title\n▏Body.",
      pressReturn,
      "# Title\n\n▏Body.",
    ],
    [
      "Return at a setext heading's end keeps its underline as the gap",
      "Title▏\n===\n\nBody.",
      (f) => {
        pressReturn(f);
        f.type("Intro.");
      },
      "Title\n===\nIntro.▏\n\nBody.",
    ],
    [
      "Return at a table's end opens a spaced paragraph",
      "| a | b |\n| - | - |\n| 1 | 2 |▏",
      pressReturn,
      "| a | b |\n| - | - |\n| 1 | 2 |\n\n▏",
    ],
    [
      "Return after a quoted closing fence leaves a quote gap",
      "> ```\n> x\n> ```▏",
      pressReturn,
      "> ```\n> x\n> ```\n>\n> ▏",
    ],
    [
      "Return after a closing fence in a list item leaves a gap",
      "- ```\n  x\n  ```▏",
      pressReturn,
      "- ```\n  x\n  ```\n\n  ▏",
    ],
    [
      "Shift+Enter at a paragraph's end continues the paragraph on the next line",
      "Alpha.▏\n\nBeta.",
      (f) => {
        f.press("Shift-Enter");
        f.type("Two");
      },
      "Alpha.  \nTwo▏\n\nBeta.",
    ],
    [
      "Shift+Enter at a paragraph's end then typo and Backspace stays on the new line",
      "Alpha.▏\n\nBeta.",
      (f) => {
        f.press("Shift-Enter");
        f.type("T");
        f.press("Backspace");
        f.type("Z");
      },
      "Alpha.  \nZ▏\n\nBeta.",
    ],
    [
      "Backspace on the only character after a mid-paragraph space break keeps the paragraph whole",
      "A  \nT▏\nmore",
      (f) => f.press("Backspace"),
      "A▏\nmore",
    ],
    [
      "Shift+Enter at a paragraph's end escapes block marks typed on the new line",
      "Alpha.▏\n\nBeta.",
      (f) => {
        f.press("Shift-Enter");
        f.type("=");
      },
      "Alpha.  \n\\=▏\n\nBeta.",
    ],
    [
      "Shift+Enter at a paragraph's end then Return promotes to a paragraph break",
      "Alpha.▏\n\nBeta.",
      (f) => {
        f.press("Shift-Enter");
        pressReturn(f);
      },
      "Alpha.\n\n▏\n\nBeta.",
    ],
    [
      "Shift+Enter before a directly following list falls back to a paragraph gap",
      "Intro:▏\n- a",
      (f) => {
        f.press("Shift-Enter");
        f.type("T");
      },
      "Intro:\n\nT▏\n\n- a",
    ],
    [
      "Shift+Enter at a list item's end adds a tight line inside the item",
      "- Alpha.▏\n- Beta.",
      (f) => {
        f.press("Shift-Enter");
        f.type("Two");
      },
      "- Alpha.  \n  Two▏\n- Beta.",
    ],
    [
      "Shift+Enter at a list item's end then Delete from line end restores the tight list",
      "- Alpha.▏\n- Beta.",
      (f) => {
        f.press("Shift-Enter");
        f.view.dispatch({ selection: { anchor: "- Alpha.".length } });
        f.press("Delete");
      },
      "- Alpha.▏\n- Beta.",
    ],
    [
      "Shift+Enter at a list item's end then Return opens a second paragraph in the item",
      "- Alpha.▏\n- Beta.",
      (f) => {
        f.press("Shift-Enter");
        pressReturn(f);
      },
      "- Alpha.\n\n  ▏\n- Beta.",
    ],
    [
      "Shift+Enter at a quoted paragraph's end continues the quote paragraph",
      "> Alpha.▏\n>\n> Beta.",
      (f) => {
        f.press("Shift-Enter");
        f.type("Two");
      },
      "> Alpha.  \n> Two▏\n>\n> Beta.",
    ],
    [
      "authored trailing spaces on a single blank gap before a paragraph still part typed words",
      "Alpha.  \n▏\nBeta.",
      (f) => f.type("Zed"),
      "Alpha.  \n\nZed▏\n\nBeta.",
    ],
    [
      "authored trailing spaces on a single blank gap before a heading still part typed words",
      "Alpha.  \n▏\n# Title",
      (f) => f.type("Zed"),
      "Alpha.  \n\nZed▏\n\n# Title",
    ],
  ])
    await checkDraftEdit(source, action, expected, name);
  for (const [name, source, from, to, expected] of [
    [
      "selection ending at a hard break",
      "Alpha Beta\\\nGamma",
      6,
      10,
      "Alpha\n\nGamma",
    ],
    [
      "selection of the trailing words after a break",
      "Alpha\\\nBeta",
      7,
      11,
      "Alpha\n\n",
    ],
  ]) {
    const field = await draftField(source, from, false);
    field.view.dispatch({ selection: { anchor: from, head: to } });
    assert.ok(pressReturn(field), name);
    assert.equal(field.view.state.doc.toString(), expected, name);
  }
});

test("Backspace over a hard break keeps the surrounding source when it still reads", async () => {
  for (const [source, expected] of [
    ["A \\\n▏B", "A ▏B"],
    ["A\\\n▏\\_part_", "A▏\\_part_"],
    ["- A\\\n  ▏  B", "- A▏  B"],
    ["- A\\\n  ▏\tB", "- A▏\tB"],
  ])
    await checkDraftEdit(source, (field) => field.press("Backspace"), expected);
  await checkDraftEdit("- A▏\\\n    B", (field) => field.press("Delete"), "- A▏  B");
});

test("keys at the edge of a line's shown words act on its block, not its markup", async () => {
  const LIST = "Intro.\n\n- first item\n- second item\n- third item";
  const SECOND = LIST.indexOf(" item\n- third") + 5;
  const CODE = "Before.\n\n```py\nx = 1\n```";
  for (const [name, source, caret, keys, expected] of [
    ["a typed line, then Backspace", "", 0, "Alpha↵one⌫⌫⌫⌫", "Alpha"],
    ["a tight line, then Backspace", "", 0, "Alpha⏎one⌫⌫⌫⌫", "Alpha"],
    // Backspace takes a block's marker, then joins it to the block before.
    ["a heading's marker", "Para.\n\n# Title", 9, "⌫", "Para.\n\nTitle"],
    ["then the gap", "Para.\n\n# Title", 9, "⌫⌫", "Para.Title"],
    ["from the line's start", "Para.\n\n# Title", 7, "⌫", "Para.\n\nTitle"],
    // Backspace un-bullets an item into a plain paragraph, then joins it above.
    [
      "an item's marker",
      LIST,
      LIST.indexOf("second"),
      "⌫",
      "Intro.\n\n- first item\n\nsecond item\n- third item",
    ],
    [
      "then the gap",
      LIST,
      LIST.indexOf("second"),
      "⌫⌫",
      "Intro.\n\n- first itemsecond item\n- third item",
    ],
    [
      "a numbered item's",
      "1. one\n2. two\n3. three",
      10,
      "⌫",
      "1. one\n\ntwo\n\n3. three",
    ],
    ["a heading's below a paragraph", "Para.\n# Title", 8, "⌫", "Para.\n\nTitle"],
    ["then typing joins its words", "Para.\n# Title", 8, "⌫Q", "Para.\n\nQTitle"],
    [
      "a heading directly above a paragraph",
      "# Title\nBody.",
      2,
      "⌫",
      "Title\n\nBody.",
    ],
    [
      "a heading between two paragraphs",
      "Para.\n# Title\nBody.",
      8,
      "⌫",
      "Para.\n\nTitle\n\nBody.",
    ],
    [
      "a setext heading above a paragraph",
      "Title\n===\nBody.",
      0,
      "⌫",
      "Title\n\nBody.",
    ],
    [
      "a quoted heading above a paragraph",
      "> # Title\n> Body.",
      4,
      "⌫",
      "> Title\n>\n> Body.",
    ],
    [
      "an item heading above a paragraph",
      "- # Title\n  Body.",
      4,
      "⌫",
      "- Title\n\n  Body.",
    ],
    ["loose bullet item 2nd", "- A\n\n- B", 7, "⌫", "- A\n\nB"],
    ["loose bullet item middle of 3", "- A\n\n- B\n\n- C", 7, "⌫", "- A\n\nB\n\n- C"],
    ["bullet after empty bullet", "- \n- B", 5, "⌫", "- \nB"],
    ["bullet after empty bullet twice", "- \n- B", 5, "⌫⌫", "B"],
    ["nested bullet un-bullets into parent item", "- A\n  - B", 8, "⌫", "- A\n\n  B"],
    [
      "multi-line bullet un-indents continuation",
      "- A\n- B1\n  B2",
      6,
      "⌫",
      "- A\n\nB1\nB2",
    ],
    ["trailing-newline bullet item 2nd", "- A\n- B\n", 6, "⌫", "- A\n\nB\n"],
    [
      "item holding nested child lifts both",
      "- A\n- B\n  - C",
      6,
      "⌫",
      "- A\n\nB\n- C",
    ],
    [
      "item holding second paragraph lifts both",
      "- A\n- B\n\n  more",
      6,
      "⌫",
      "- A\n\nB\n\nmore",
    ],
    [
      "nested item holding child lifts both",
      "- A\n  - x\n  - y\n    - z",
      14,
      "⌫",
      "- A\n  - x\n\n  y\n  - z",
    ],
    ["Home then Backspace keeps caret before words", "- A\n- B", 4, "⌫x", "- A\n\nxB"],
    ["empty 2nd para in item at EOF", "- A\n\n  ", 7, "⌫", "- A\n"],
    [
      "Shift+Enter then Enter twice mid-list",
      "- A  \n  \n- B",
      8,
      "↵↵",
      "- A\n\n\n- B",
    ],
    [
      "loose task item 2nd strips box then bullet",
      "- [ ] A\n\n- [ ] B",
      15,
      "⌫⌫",
      "- [ ] A\n\nB",
    ],
    ["after a backslash that shows", "- A\\\n- B", 7, "⌫", "- A\\\n\nB"],
    ["then joins it", "- A\\\n- B", 7, "⌫⌫", "- A\\B"],
    [
      "after a link's address",
      "- https://x.io/a\n- B",
      19,
      "⌫",
      "- https://x.io/a\n\nB",
    ],
    [
      "after words that read alone as a heading",
      "- [ ] # H\\\n- B",
      13,
      "⌫",
      "- [ ] # H\\\n\nB",
    ],
    ["not where the words would read as a rule", "# ___", 2, "⌫", "# ___"],
    ["a heading's closing marks with it", "# Title #", 2, "⌫", "Title"],
    [
      "a quote's, with its first paragraph's",
      "Before.\n\n> Quoted\n> words.\n>\n> More.",
      11,
      "⌫",
      "Before.\n\nQuoted\nwords.\n\n> More.",
    ],
    [
      "then the gap, into the paragraph above",
      "Before.\n\n> Quoted",
      11,
      "⌫⌫",
      "Before.Quoted",
    ],
    ["the innermost marker first", "> - item", 4, "⌫", "> item"],
    ["a task's box", "- [ ] task", 6, "⌫", "- task"],
    ["an item's above a paragraph", "- B\n\nC", 2, "⌫", "B\n\nC"],
    ["a later paragraph in a quote un-quotes first", "> a\n>\n> b", 8, "⌫", "> a\n\nb"],
    ["then joins the paragraph before", "> a\n>\n> b", 8, "⌫⌫", "> ab"],
    ["quote middle para un-quotes", "> A\n>\n> B\n>\n> C", 8, "⌫", "> A\n\nB\n\n> C"],
    [
      "quote multi-line 2nd para un-quotes whole",
      "> A\n>\n> B1\n> B2\n>\n> C",
      8,
      "⌫",
      "> A\n\nB1\nB2\n\n> C",
    ],
    [
      "nested quote 2nd para strips inner",
      "> > A\n> >\n> > B",
      14,
      "⌫",
      "> > A\n>\n> B",
    ],
    [
      "nested quote 2nd para twice strips outer",
      "> > A\n> >\n> > B",
      14,
      "⌫⌫",
      "> > A\n\nB",
    ],
    ["nested quote with lazy continuation", "> > Deep\nNext", 4, "⌫", "> Deep\nNext"],
    ["quote empty middle line un-quotes", "> A\n> \n> B", 6, "⌫", "> A\n\n> B"],
    ["quoted tight list item 2nd", "> - A\n> - B", 10, "⌫", "> - A\n>\n> B"],
    ["quoted loose list item 2nd", "> - A\n>\n> - B", 12, "⌫", "> - A\n>\n> B"],
    [
      "quoted multi-line list item 2nd",
      "> - A\n> - B1\n>   B2",
      10,
      "⌫",
      "> - A\n>\n> B1\n> B2",
    ],
    ["indented code first line un-indents", "    code", 4, "⌫", "code"],
    [
      "indented code after para un-indents",
      "Para.\n\n    code",
      11,
      "⌫",
      "Para.\n\ncode",
    ],
    ["indented code multi-line parts line 1", "    a\n    b", 4, "⌫", "a\n\n    b"],
    ["indented code empty clears", "    ", 4, "⌫", ""],
    ["quoted indented code un-indents", ">     code", 6, "⌫", "> code"],
    [
      "quoted fence first code line keeps fence",
      "> ```\n> x\n> ```",
      8,
      "⌫",
      "> ```\n> x\n> ```",
    ],
    ["a blank line the field draws goes first", "a\n\n\n\nb", 5, "⌫", "a\n\n\nb"],
    ["a new item goes whole", "- second\n- ", 11, "⌫", "- second"],
    ["an empty item above goes whole", "- \n\nWords", 4, "⌫", "Words"],
    ["a draft's only, empty item goes whole", "- ", 2, "⌫", ""],
    ["Delete on an empty quote line", "> \nTitle\n===", 2, "⌦", "Title\n==="],
    ["Delete before an empty quote above a rule", "A\n>\n---", 1, "⌦", "A\n\n---"],
    [
      "a line after a hard break goes with its last letter",
      "Alpha\\\nb",
      8,
      "⌫",
      "Alpha",
    ],
    ["keeping the break after it", "A\\\nB\\\nC", 4, "⌫", "A\\\nC"],
    ["Return on the empty line after a hard break", "Alpha\\\n", 7, "⏎X", "Alpha\n\nX"],
    ["Delete after a paragraph's last hard break", "Alpha\\\n", 6, "⌦", "Alpha"],
    // Delete does the same to the block after.
    [
      "Delete takes the next item's marker",
      LIST,
      SECOND,
      "⌦",
      "Intro.\n\n- first item\n- second item\n\nthird item",
    ],
    [
      "then joins it",
      LIST,
      SECOND,
      "⌦⌦",
      "Intro.\n\n- first item\n- second itemthird item",
    ],
    [
      "Delete lifts the quote below",
      "Before.\n\n> Quoted",
      7,
      "⌦",
      "Before.\n\nQuoted",
    ],
    ["then joins it", "Before.\n\n> Quoted", 7, "⌦⌦", "Before.Quoted"],
    ["Delete at a hard break", "Alpha\\\none", 5, "⌦", "Alphaone"],
    ["Delete before a new item", "- A\n- \n- C", 3, "⌦", "- A\n- C"],
    ["Delete on a first, empty item", "- \n- B", 2, "⌦", "- B"],
    ["Delete on an empty item above a space", "- \n ", 2, "⌦", " "],
    ["not where two lists would join", "1. a\n> \n1. b", 7, "⌦", "1. a\n> \n1. b"],
    [
      "Delete joins a paragraph's first line to a heading",
      "# A\nB\nC",
      3,
      "⌦",
      "# AB\nC",
    ],
    ["Backspace at a quoted item below an item", "- A\n> - B", 8, "⌫", "- A\n> B"],
    // Code, its fence and a rule stay whole.
    ["Backspace at code's first line", CODE, CODE.indexOf("x = 1"), "⌫", CODE],
    [
      "Delete at code's last line",
      "```\nx\n```\n\nAfter.",
      5,
      "⌦",
      "```\nx\n```\n\nAfter.",
    ],
    ["Backspace after code", "```\nx\n```\n\nAfter.", 11, "⌫", "```\nx\n```\n\nAfter."],
    ["Backspace at a fence's line", "```\nx\n```", 6, "⌫", "```\nx\n```"],
    ["Delete at a rule's end", "---\nText", 3, "⌦", "---\nText"],
    // A table's rows show their source at the caret, which keys edit as characters.
    ["Delete before a row's spaces", "| a |  \n| - |", 5, "⌦", "| a | \n| - |"],
    [
      "Backspace at an indented row",
      "| a |\n| - |\n  | 1 |",
      14,
      "⌫",
      "| a |\n| - |\n| 1 |",
    ],
    // A gap goes where the blocks around it read the same without it.
    ["Backspace on a gap above a rule", "Para\n\n---", 5, "⌫", "Para\n\n---"],
    ["Delete on a gap above a heading", "Para\n\n# Title", 5, "⌦", "Para\n# Title"],
    ["Backspace on a gap above a heading", "Para\n\n# Title", 5, "⌫", "Para\n# Title"],
    ["Backspace on one of two gaps", "A\n\n\nB", 2, "⌫", "A\n\nB"],
    [
      "Backspace below a setext heading",
      "Title\n===\n\nBody",
      11,
      "⌫",
      "Title\n===\n\nBody",
    ],
    [
      "a line of code in a quote joins the one above",
      "> ```\n> a\n> b\n> ```",
      12,
      "⌫",
      "> ```\n> ab\n> ```",
    ],
    // Return and Shift+Enter.
    ["Return at a heading's first word", "# Title", 2, "↵X", "X\n\n# Title"],
    [
      "Return at a heading's bold first word",
      "# **Title**",
      4,
      "↵X",
      "X\n\n# **Title**",
    ],
    [
      "Return before a heading's bold word",
      "# A **Title**",
      6,
      "↵",
      "# A\n\n**Title**",
    ],
    [
      "Return in an item's heading",
      "- # Abcd\n  tail",
      6,
      "↵",
      "- # Ab\n\n  cd\n\n  tail",
    ],
    ["Return in a quote's heading", "> # Abcd", 6, "↵", "> # Ab\n>\n> cd"],
    ["Return in an underlined heading", "Ab    cd\n---", 2, "↵", "Ab\n---\ncd"],
    [
      "Return in an item's underlined heading",
      "- A B\n  ---\n- C",
      4,
      "↵",
      "- A\n  ---\n  B\n- C",
    ],
    [
      "Return inside a heading's bold words",
      "# A **Title**",
      9,
      "↵",
      "# A **Title**\n\n",
    ],
    [
      "Return at the end of a heading's link words",
      "# A [link](/long-target) B",
      9,
      "↵",
      "# A [link](/long-target)\n\nB",
    ],
    [
      "Shift+Enter after a link's address",
      "See https://x.io/a text",
      18,
      "⏎",
      "See https://x.io/a  \n text",
    ],
    ["Return before a heading's spaces", "- # Ab    cd", 6, "↵", "- # Ab\n\n  cd"],
    ["Return at a quoted heading's", "> # Title", 4, "↵X", "> X\n>\n> # Title"],
    ["Return at a rule's start", "Para.\n\n---", 7, "↵X", "Para.\n\nX\n\n---"],
    ["Return among a rule's marks", "---", 1, "↵X", "---\n\nX"],
    [
      "Shift+Enter before a padded code span's first letter",
      "Use ` Alpha ` now.",
      6,
      "⏎",
      "Use \\\n` Alpha ` now.",
    ],
    [
      "Shift+Enter inside a code span",
      "Use `Alpha` now.",
      7,
      "⏎",
      "Use \\\n`Alpha` now.",
    ],
    [
      "Shift+Enter before an escaped character",
      "Say **\\*Hi** now.",
      7,
      "⏎",
      "Say \\\n**\\*Hi** now.",
    ],
    [
      "Shift+Enter inside an entity",
      "Fish &amp; chips",
      7,
      "⏎",
      "Fish &amp;\\\n chips",
    ],
    ["Return among a task's markers", "- [ ] task", 3, "↵", "- \n- [ ] task"],
    ["Return before a heading's closing marks", "# Hello #", 7, "↵", "# Hello #\n\n"],
    [
      "Return among the words of a heading that closes",
      "# Hello #",
      4,
      "↵",
      "# He #\n\nllo",
    ],
    ["Shift+Enter before marks the words show", "foo_bar_", 3, "⏎", "foo\\\n\\_bar_"],
    [
      "not where the heading's words would read as a table's header",
      "| xa | b |\n---",
      3,
      "↵",
      "| xa | b |\n---",
    ],
    [
      "Shift+Enter before a mark on a nested item's second line",
      "  - nested\n    q - x",
      16,
      "⏎",
      "  - nested\n    q\\\n     \\- x",
    ],
    [
      "Shift+Enter before a mark on a paragraph's indented line",
      "a\n    # q - b",
      9,
      "⏎",
      "a\n    # q\\\n \\- b",
    ],
    // Words typed on a gap stand as a paragraph of their own, including beside headings.
    ["typing on a gap", "Alpha.\n\nBravo.", 7, "Zed", "Alpha.\n\nZed\n\nBravo."],
    [
      "typing on a gap below a heading",
      "# Title\n\nBody.",
      8,
      "Zed",
      "# Title\n\nZed\n\nBody.",
    ],
    [
      "typing on a gap above a heading",
      "Alpha.\n\n# Title",
      7,
      "Zed",
      "Alpha.\n\nZed\n\n# Title",
    ],
    [
      "typing a heading on a gap",
      "Alpha.\n\nBravo.",
      7,
      "# T",
      "Alpha.\n\n# T\n\nBravo.",
    ],
    ["starting a bullet after a paragraph", "Alpha.\n\n", 8, "- a", "Alpha.\n\n- a"],
    ["starting a quote after a paragraph", "Alpha.\n\n", 8, "> q", "Alpha.\n\n> q"],
    ["starting a bullet inside a quote", "> a\n>\n> ", 8, "- b", "> a\n>\n> - b"],
    [
      "starting a bullet after a setext underline",
      "Title\n===\n",
      10,
      "- a",
      "Title\n===\n- a",
    ],
    ["typing on a quote's gap", "> a\n>\n> b", 5, "Z", "> a\n>\n> Z\n>\n> b"],
    ["typing an item on a gap", "A\n\nB", 2, "- item", "A\n\n- item\n\nB"],
    ["typing a heading's underline", "A\n\nB", 2, "=", "A\n\n=\n\nB"],
    ["typing an underline below the last paragraph", "A\n", 2, "=", "A\n\n="],
    [
      "typing left of indented code's indent",
      "    A\n\n    B",
      6,
      "x",
      "    A\nx\n\n    B",
    ],
    [
      "typing on a blank line in code",
      "    A\n    \n    B",
      10,
      "x",
      "    A\n    x\n    B",
    ],
    ["typing on a first, empty line", "\n", 0, "x", "x\n"],
    ["typing after a hard break at the draft's end", "A\\\n", 3, "x", "A\\\nx"],
    ["typing past a break's backslash", "A\\\nB", 2, " x y", "A x y\\\nB"],
    ["typing before a break of two spaces", "A  \nB", 1, " x y", "A x y  \nB"],
    ["typing two spaces at a wrapped line's end", "A\nB", 1, ".  X", "A.  X\nB"],
    ["typing a heading's mark after it", "A\\\n", 3, "=", "A\\\n\\="],
    ["typing an item's marker after it", "A\\\n", 3, "1. hi", "A\\\n1\\. hi"],
    ["typing a link after it", "A\\\n", 3, "[a](u)", "A\\\n[a](u)"],
  ]) {
    const field = await draftField(source, caret, false);
    assert.equal(field.type(keys), expected, name);
    if ([...keys].length === 1)
      assert.equal(field.type("↶"), source, `${name}, undone`);
  }
  // A message shows each line, so words typed on one stay there, and Backspace or
  // Delete beside a blank line takes it, joining the paragraphs around it.
  assert.equal((await draftField("a\n\nb", 2, true)).type("Z"), "a\nZ\nb");
  assert.equal((await draftField("a\n\nb", 3, true)).type("⌫"), "a\nb");
  assert.equal((await draftField("a\n\nb", 1, true)).type("⌦"), "a\nb");
  assert.equal((await draftField("a\n    \n# H", 6, true)).type("⌦"), "a\n# H");
  // A fence's empty first code line goes too, as after `>` and a paste whose last line
  // opens a fence, though a message then shows the fence's one word as its code: the
  // message showed it as code before the line was read as holding a word.
  for (const language of ["py", "c++"]) {
    const quoted = await draftField("", 0, true);
    quoted.type(">");
    quoted.paste(`See:\n\`\`\`${language}\n`);
    assert.equal(quoted.type("⌫"), `>See:\n> \`\`\`${language}`, language);
  }
  assert.equal((await draftField("```\n", 4, true)).type("⌫"), "```");
  // Where the rules take nothing, as below code, the key moves the caret over the edge.
  const below = await draftField("```\nx\n```\n\nAfter.", 11, false);
  below.type("⌫");
  assert.equal(below.view.state.selection.main.head, 10);
  // Pasted paragraphs stand apart from those beside the gap, as does a pasted heading
  // from a paragraph a hard break ends, and a pasted item after a hard break stays its
  // list's.
  assert.equal(
    (await draftField("A\n\nB", 2, false)).paste("one\n\ntwo"),
    "A\n\none\n\ntwo\n\nB",
  );
  assert.equal(
    (await draftField("A  \n", 4, false)).paste("word\n---"),
    "A  \n\nword\n---",
  );
  assert.equal(
    (await draftField("A\\\n", 3, false)).paste("B\n&copy;"),
    "A\\\nB\n&copy;",
  );
  assert.equal(
    (await draftField("- first\\\n  Next", 8, false)).paste("one\n- two"),
    "- firstone\n- two\\\n  Next",
  );
  // Return with a task's first words selected takes them, and its box stays with the
  // words after,
  const task = await draftField("- [x] Foo Bar", 6, false);
  task.view.dispatch({ selection: { anchor: 6, head: 9 } });
  assert.equal(task.type("⏎"), "- \n- [x]  Bar");
  // and with an entity selected takes the character it shows.
  const entity = await draftField("A&copy;B", 1, false);
  entity.view.dispatch({ selection: { anchor: 1, head: 7 } });
  assert.equal(entity.type("⏎"), "A\\\nB");
  // A list after a paragraph takes a blank line before the empty item opened above.
  const under = await draftField("Para\n- [x] Foo", 11, false);
  assert.equal(under.type("⏎"), "Para\n\n- \n- [x] Foo");
});

// Generate the line from the block the writer means. Comparing two readings of
// the same Markdown would miss a mistake they share, and checking only the finished
// word would miss a second bullet that flashes while typing `- *but*`.
test("message line starts keep their promises through typing and Backspace", async () => {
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
      if (marker) {
        field.view.state = opened;
        // A marker carried from the preceding item goes with its line.
        const left = before === "- a\n" && marker === "- " ? "- a" : before;
        assert.equal(field.type("⌫"), left, JSON.stringify(start));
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
  // Removing the marker from either side leaves the words on their own line.
  const table = "| a | b |\n| - | - |\n| c | d |";
  for (const marker of [...markers, "> "]) {
    const source = `First\n${marker}Middle\nLast`;
    for (const [key, at, left] of [
      ["Delete", 5, 5],
      ["Backspace", 6 + marker.length, 6],
    ]) {
      const field = await draftField(source, at);
      field.press(key);
      assert.equal(field.view.state.doc.toString(), "First\nMiddle\nLast", source);
      assert.equal(field.view.state.selection.main.head, left, source);
    }
    // A table takes any continuation as another row, even without pipes.
    const prefix = `${table}\n${marker}`;
    const below = await draftField(prefix + "Middle\nLast", prefix.length);
    assert.equal(below.type("⌫"), `${table}\n\nMiddle\nLast`, marker);
  }
  // Only the following item needs a gap. Without it "2." becomes prose.
  const numbered = await draftField("First\n1. Middle\n2. Next", 9);
  assert.equal(numbered.type("⌫"), "First\nMiddle\n\n2. Next");
  const carried = await draftField("- a");
  assert.equal(carried.type("⏎- again"), "- a\n- - again");
  assert.equal(drawn(carried), 1);
  assert.equal((await draftField("Para\n\n> ")).type("⌫"), "Para\n\n");
  assert.equal((await draftField("- > ")).type("⌫"), "- ");
  // An item left for the next line of its own keeps the space that makes it one.
  assert.equal((await draftField("- > ")).type("⏎x"), "- \n  x");
});

test("a message's draft shows the spaces its lines start with", async () => {
  const hidden = ({ view: { state } }) =>
    previewInfo(state).ranges.filter(({ replace }) => replace).length;
  const field = await draftField("if x:\n");
  assert.equal(field.type("   go"), "if x:\n   go");
  assert.equal(hidden(field), 0);
  assert.equal((await draftField("Para\n ")).type("⌫"), "Para\n");
  // In a list item they place the line under its words.
  assert.equal(hidden(await draftField("- item\n  more")), 1);
});

// The field redraws what an edit replaces, so Backspace and Delete on a message's
// blank lines replace only the line they take, though the edit the check weighs runs
// from the paragraph above.
test("a key taking a message's blank line replaces only that line", async () => {
  for (const [caret, key, expected] of [
    [14, "⌫", [[13, 14, ""]]],
    [11, "⌦", [[11, 12, ""]]],
  ]) {
    const field = await draftField("First line\n\n\n\n", caret, true);
    /** @type {[number, number, string][]} */
    const replaced = [];
    const { dispatch } = field.view;
    field.view.dispatch = (...specs) => {
      for (const spec of specs)
        spec.changes?.iterChanges((from, to, _a, _b, inserted) =>
          replaced.push([from, to, inserted.toString()]),
        );
      dispatch(...specs);
    };
    assert.equal(field.type(key), "First line\n\n\n", key);
    assert.deepEqual(replaced, expected, key);
  }
});

test("Shift+Tab un-bullets depth-1 items, un-quotes blockquotes, and stops at the margin in file drafts", async () => {
  const step = async (marked, message = false) => {
    const hasSel = marked.includes("«");
    const anchor = hasSel ? marked.indexOf("«") : marked.indexOf("▏");
    const head = hasSel ? marked.indexOf("»") - 1 : anchor;
    const text = marked.replace(/[▏«»]/g, "");
    const field = await draftField(text, anchor, message);
    if (hasSel) field.view.dispatch({ selection: { anchor, head } });
    const handled = field.press("Shift-Tab");
    const out = field.view.state.doc.toString();
    const sel = field.view.state.selection.main;
    const shown = sel.empty
      ? `${out.slice(0, sel.head)}▏${out.slice(sel.head)}`
      : `${out.slice(0, sel.from)}«${out.slice(sel.from, sel.to)}»${out.slice(sel.to)}`;
    return { handled, shown, undo: () => field.type("↶") };
  };
  const cases = [
    ["single depth-1 bullet end", "- one▏", false, true, "one▏"],
    ["single depth-1 bullet col0", "▏- one", false, true, "▏one"],
    [
      "ordered middle item inserts after gap",
      "1. A\n2. B▏\n3. C",
      false,
      true,
      "1. A\n\nB▏\n\n3. C",
    ],
    [
      "ordered middle item col0",
      "1. A\n▏2. B\n3. C",
      false,
      true,
      "1. A\n\n▏B\n\n3. C",
    ],
    ["nested item outdents first", "- A\n  - B▏", false, true, "- A\n- B▏"],
    [
      "task item un-bullets whole",
      "- [ ] A\n- [ ] Buy ▏milk",
      false,
      true,
      "- [ ] A\n\nBuy ▏milk",
    ],
    ["empty bullet", "- ▏", false, true, "▏"],
    [
      "2nd paragraph in item lifts with child",
      "- A\n\n  B▏\n  - C",
      false,
      true,
      "- A\n\nB▏\n- C",
    ],
    ["empty 2nd paragraph in item", "- A\n\n  ▏", false, true, "- A\n\n▏"],
    ["quote single", "> A▏", false, true, "A▏"],
    ["quote nested steps one level", "> > A▏", false, true, "> A▏"],
    ["quote continuation line 2", "> A\n> B▏", false, true, "A\nB▏"],
    ["quote lazy line 2 end", "> > Deep\nNext▏", false, true, "> Deep\nNext▏"],
    ["quote lazy line 2 col0", "> > Deep\n▏Next", false, true, "> Deep\n▏Next"],
    ["quote empty middle line", "> A\n> ▏\n> B", false, true, "> A\n▏\n> B"],
    [
      "quoted list item exits list first",
      "> - A\n> - B▏",
      false,
      true,
      "> - A\n>\n> B▏",
    ],
    ["heading in list keeps #", "- # Title▏", false, true, "# Title▏"],
    [
      "multi-line item selection",
      "1. «A\n2. B»\n3. C",
      false,
      true,
      "«A\n\nB»\n\n3. C",
    ],
    ["multi-line quote selection", "> «A\n>\n> B»", false, true, "«A\n\nB»"],
    ["file draft stops at plain margin", "plain▏", false, true, "plain▏"],
    ["message depth-1 bullet un-bullets", "- one▏", true, true, "one▏"],
    ["message plain text lets focus leave", "plain▏", true, false, "plain▏"],
    [
      "indented code inside item stays code",
      "- Item\n\n      ▏code",
      false,
      true,
      "- Item\n\n      ▏code",
    ],
    [
      "over-indented paragraph before item code stays intact",
      "- Item\n\n     ▏A\n\n      B",
      false,
      true,
      "- Item\n\n     ▏A\n\n      B",
    ],
    [
      "quoted over-indented paragraph before item code stays intact",
      "> - Item\n>\n>     ▏A\n>\n>      B",
      false,
      true,
      "> - Item\n>\n>     ▏A\n>\n>      B",
    ],
    [
      "later paragraph before item code unindents both cleanly",
      "- Item\n\n  ▏A\n\n      B",
      false,
      true,
      "- Item\n\n▏A\n\n    B",
    ],
    [
      "unwrapping quoted bullet before indented code preserves code kind",
      ">     A\n>     \n>*     ▏B",
      false,
      true,
      ">     A\n>     \n>*     ▏B",
    ],
  ];
  for (const [name, marked, message, handled, expected] of cases) {
    const got = await step(marked, message);
    assert.equal(got.handled, handled, `${name}: handled`);
    assert.equal(got.shown, expected, `${name}: result`);
    const plainBefore = marked.replace(/[▏«»]/g, "");
    if (expected.replace(/[▏«»]/g, "") !== plainBefore)
      assert.equal(got.undo(), plainBefore, `${name}: one undo`);
  }
});

// Rendered-block oracle `S(source, message)`, product-decoration regime reader, R1–R6
// editing invariants, bounded-exhaustive enumerator, format reachability walks,
// end-to-end typing from empty drafts, cut/paste round-trips, and seeded fuzzer.
//
// Definitions:
// - `S(source, message)` (`renderedBlocks`): leaf blocks parsed from production
//   `renderMarkdown` HTML in happy-dom (`{ path, kind, gap, chars, text }`), independent
//   of the editor's token walk.
// - `regime`: `"source"` when editing raw Markdown syntax (code, rules, tables, undrawn
//   HTML/ref-defs, revealed inline marks, line-opening markers, or message-mode newlines),
//   and `"shown"` when editing formatted prose as displayed.
// - R1 (Undo): every edit that changes text is reversed in one `Mod-z` (doc + selection).
// - R2 (Source typing): typing preserves unselected source and adds the typed character.
//   Plain word typing in non-settling source positions edits raw text.
// - R3 (Conservation): shown-regime edits preserve non-whitespace characters and inline
//   formats (structural keys conserve all; word typing adds one char; Backspace/Delete
//   never leaks markup or drops more than one word char; file edits never leak `\`).
// - R4 (Framing): untouched outer blocks strictly before/after an edit keep path, kind,
//   text, and inline formats. In a message a single edit changes the number of lines
//   on either side of the selection by at most one, apart from pasted line breaks.
// - R5 (Caret offset): shown-regime structural keys keep `shownNonWsBefore(caret)` fixed
//   and word typing advances it by 1.
// - R6 (Liveness / focus): Enter and Shift+Enter are never silent no-ops; Backspace and
//   Delete at a collapsed caret change the words or move the caret, except at the
//   draft's start and end; Shift+Tab at a plain margin stays in a file draft
//   (`handled=true`) and leaves a message (`false`).
//
// `LEAF_FUZZ_DRAFTS` raises the random fuzzer's draft count and `LEAF_FUZZ_SEED` picks
// another run (`pnpm run fuzz:editor`). The lines a draft is drawn from are shared with
// the browser stage (`tests/journeys/drafts/test_draft_fuzz.py`).
const FUZZ_LINES = JSON.parse(
  readFileSync(new URL("../draft_fuzz_lines.json", import.meta.url), "utf8"),
);
const FUZZ_KEYS = [
  ...["Enter", "Enter", "Shift-Enter", "Backspace", "Backspace", "Backspace", "Delete"],
  ...["Delete", "Tab", "Shift-Tab", "type:x", "type:Q", "type: "],
  ...["type:-", "type:#", "type:>", "type:*", "type:[", "type:\\", "type:~", "type:|"],
  ...["type:`", "paste:a\nb", "paste:p\n\nq", "paste:word\n---"],
];

/** @typedef {{ ch: string, fmt: string }} StyledChar */
/** @typedef {{ path: string[], kind: string, gap: string | null, chars: StyledChar[], text: string }} RenderedBlock */

/** Build S(source, message): leaf blocks parsed from production `renderMarkdown` HTML. */
function renderedBlocks(source, message) {
  const root = document.createElement("div");
  root.innerHTML = renderMarkdown(source, {}, message);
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
    const inlineTags = { STRONG: "strong", EM: "em", S: "s", DEL: "s", CODE: "code" };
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
const nonSpaceStream = (/** @type {RenderedBlock[]} */ blocks) =>
  blocks.flatMap((b) => b.chars.filter((c) => !/\s/.test(c.ch)));

const wordsOnly = (/** @type {StyledChar[]} */ s) =>
  s.map((c) => c.ch).filter((ch) => /[\p{L}\p{N}]/u.test(ch));

const sameStream = (/** @type {StyledChar[]} */ a, /** @type {StyledChar[]} */ b) =>
  a.length === b.length && a.every((c, i) => c.ch === b[i].ch && c.fmt === b[i].fmt);

const sameChars = (/** @type {StyledChar[]} */ a, /** @type {StyledChar[]} */ b) =>
  a.length === b.length && a.every((c, i) => c.ch === b[i].ch);

const streamDiff = (/** @type {StyledChar[]} */ a, /** @type {StyledChar[]} */ b) => {
  let pre = 0;
  while (
    pre < a.length &&
    pre < b.length &&
    a[pre].ch === b[pre].ch &&
    a[pre].fmt === b[pre].fmt
  )
    pre++;
  let suf = 0;
  while (
    suf < a.length - pre &&
    suf < b.length - pre &&
    a[a.length - 1 - suf].ch === b[b.length - 1 - suf].ch &&
    a[a.length - 1 - suf].fmt === b[b.length - 1 - suf].fmt
  )
    suf++;
  return {
    removed: a.slice(pre, a.length - suf),
    inserted: b.slice(pre, b.length - suf),
  };
};

const charDiff = (/** @type {StyledChar[]} */ a, /** @type {StyledChar[]} */ b) => {
  let pre = 0;
  while (pre < a.length && pre < b.length && a[pre].ch === b[pre].ch) pre++;
  let suf = 0;
  while (
    suf < a.length - pre &&
    suf < b.length - pre &&
    a[a.length - 1 - suf].ch === b[b.length - 1 - suf].ch
  )
    suf++;
  return {
    removed: a.slice(pre, a.length - suf),
    inserted: b.slice(pre, b.length - suf),
  };
};

/** Exact line span of the first and last non-empty top-level blocks in `source`, for R4 framing. */
function outerBlockLines(doc, source, message) {
  let firstEnd = doc.lines;
  let lastStart = 1;
  for (const { token, from, to } of placedMarkdownTokens(source, message)) {
    if (!token.block || token.level !== 0 || to <= from) continue;
    if (!source.slice(from, to).replace(/[\s>]/g, "")) continue;
    const startLine = doc.lineAt(from).number;
    const endLine = doc.lineAt(Math.max(from, to - 1)).number;
    if (firstEnd === doc.lines) firstEnd = endLine;
    lastStart = startLine;
  }
  return { firstEnd, lastStart };
}

/** Read decorations and block wrappers directly from `livePreview` and `joints`. */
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

/** Source position where a line's shown words begin, read from `livePreview` markers. */
function openingEnd(state, line, preview) {
  let end = line.from;
  let moved = true;
  while (moved) {
    moved = false;
    while (end < line.to && /[ \t]/.test(state.doc.sliceString(end, end + 1))) {
      end++;
      moved = true;
    }
    const lineCls = preview.lines.get(line.from) ?? "";
    for (const r of preview.ranges) {
      if (r.from <= end && r.to > end && r.to <= line.to) {
        const isMarker =
          /\blf-md-marker\b/.test(r.cls) || (r.replace && r.from === end);
        const isHeadingMark =
          /\blf-md-heading\b/.test(lineCls) &&
          /\blf-md-mark\b/.test(r.cls) &&
          state.doc.sliceString(r.from, r.to).startsWith("#");
        const isTaskMark =
          /\blf-md-mark\b/.test(r.cls) &&
          /^\[[ xX]\][ \t]?$/.test(state.doc.sliceString(r.from, r.to));
        if (isMarker || isHeadingMark || isTaskMark) {
          end = r.to;
          moved = true;
        }
      }
    }
    for (const w of preview.widgets) {
      if (w.name === "TaskBox" && w.from <= end && w.to > end && w.to <= line.to) {
        end = w.to;
        moved = true;
      }
    }
  }
  return end;
}

/** Non-whitespace shown characters before `pos`, read directly from `livePreview` + `joints`. */
function shownNonWsBefore(state, pos, preview = previewInfo(state)) {
  const doc = state.doc.toString();
  const hidden = new Uint8Array(doc.length);
  for (const r of preview.ranges) {
    if (r.replace || /\blf-md-(unseen|mark|marker)\b/.test(r.cls)) {
      for (let i = r.from; i < r.to; i++) hidden[i] = 1;
    }
  }
  /** @type {Map<number, string>} */
  const replaced = new Map();
  for (const w of preview.widgets) {
    if (w.from < w.to) {
      for (let i = w.from; i < w.to; i++) hidden[i] = 1;
      if (w.name === "Spelled" && w.shown) replaced.set(w.from, w.shown);
      else if (w.name === "Picture") replaced.set(w.from, "\uFFFC");
    }
  }
  let count = 0;
  for (let i = 0; i < pos; i++) {
    if (replaced.has(i)) {
      for (const ch of replaced.get(i)) if (!/\s/.test(ch)) count++;
    }
    if (hidden[i]) continue;
    if (!/\s/.test(doc[i])) count++;
  }
  return count;
}

const keyGroupOf = (/** @type {string} */ key) => {
  if (key.startsWith("paste:")) return "paste";
  if (key.startsWith("type:")) {
    const ch = key.slice(5);
    return /^[A-Za-z0-9 ]+$/.test(ch) ? "type-word" : "type-syntax";
  }
  return key;
};

/** Classify an edit step into regime + caret placement from `livePreview` decorations and `S`. */
function classifyStep(state, key, message, blocks) {
  const preview = previewInfo(state);
  const sel = state.selection.main;
  const line = state.doc.lineAt(sel.head);
  const lineCls = preview.lines.get(line.from) ?? "";
  const openEnd = openingEnd(state, line, preview);
  const lineWords = state.doc.sliceString(openEnd, line.to);
  const restBlank = !lineWords.trim();

  /** @type {"marker" | "blank-line" | "block-start" | "block-end" | "inside-words"} */
  let caretPlace;
  if (sel.head < openEnd) caretPlace = "marker";
  else if (restBlank) caretPlace = "blank-line";
  else if (sel.head === openEnd) caretPlace = "block-start";
  else if (sel.head === line.to) caretPlace = "block-end";
  else caretPlace = "inside-words";

  const isCodeLine = /\blf-md-code-block\b/.test(lineCls);
  const isRuleLine = /\blf-md-rule\b/.test(lineCls);
  const isTableLine = /\blf-md-table-row\b/.test(lineCls);
  const isHeadingLine = /\blf-md-heading\b/.test(lineCls);
  const isIndentedCodeStart =
    isCodeLine &&
    caretPlace === "block-start" &&
    preview.ranges.some((r) => r.replace && r.to === openEnd && r.from >= line.from);

  // Revealed inline marks (or setext underline) touching the selection, excluding block-opening marks,
  // plus raw multiline image syntax (which stays source without `.lf-md-mark`).
  const inRawImage = placedMarkdownTokens(state.doc.toString(), message).some(
    (p) =>
      p.token.type === "image" &&
      p.words === "" &&
      p.from <= sel.to &&
      p.to >= sel.from &&
      state.doc.sliceString(p.from, p.to).includes("\n"),
  );
  const touchesMark =
    inRawImage ||
    preview.ranges.some((r) => {
      if (!/\blf-md-mark\b/.test(r.cls) || /\blf-md-marker\b/.test(r.cls)) return false;
      if (isHeadingLine && r.to <= openEnd) return false;
      return r.from <= sel.to && r.to >= sel.from;
    }) ||
    preview.widgets.some(
      (w) =>
        w.name === "Picture" &&
        w.from === w.to &&
        w.from >= line.from &&
        w.from <= line.to,
    );

  // Whether the caret sits inside an inline code span, link, or heading inline construct.
  const inInlineSpan = preview.ranges.some(
    (r) =>
      (r.tag || /\blf-md-link\b/.test(r.cls)) && r.from <= sel.to && r.to >= sel.from,
  );
  const inLink = preview.ranges.some(
    (r) => /\blf-md-link\b/.test(r.cls) && r.from <= sel.to && r.to >= sel.from,
  );

  // Undrawn source lines (raw HTML blocks, reference definitions) have non-empty text not in any prose/heading of S.
  const nonEmptyToken = lineWords.trim().replace(/\s+/g, "");
  const shownText = blocks
    .filter((b) => b.kind === "p" || /^h[1-6]$/.test(b.kind))
    .map((b) => b.text.replace(/\s+/g, ""))
    .join("");
  const undrawn =
    !lineCls &&
    !restBlank &&
    nonEmptyToken.length > 0 &&
    !shownText.includes(nonEmptyToken) &&
    !touchesMark &&
    !inInlineSpan;

  const isStructural = key === "Tab" || key === "Shift-Tab";
  const isNewline = key === "Enter" || key === "Shift-Enter";
  const isDeletion = key === "Backspace" || key === "Delete";
  const deletedNewline =
    isDeletion &&
    ((sel.empty &&
      ((key === "Backspace" &&
        sel.head > 0 &&
        state.sliceDoc(sel.head - 1, sel.head) === "\n") ||
        (key === "Delete" &&
          sel.head < state.doc.length &&
          state.sliceDoc(sel.head, sel.head + 1) === "\n"))) ||
      (!sel.empty && state.sliceDoc(sel.from, sel.to).includes("\n")));

  /** @type {"source" | "shown"} */
  let regime = "shown";
  if (message && (isNewline || deletedNewline)) regime = "source";
  else if (isRuleLine || isTableLine || undrawn) regime = "source";
  else if (isCodeLine && !(key === "Backspace" && isIndentedCodeStart) && !isStructural)
    regime = "source";
  else if (touchesMark && !isStructural) regime = "source";
  else if (caretPlace === "marker" && !isStructural) regime = "source";

  return {
    regime,
    caretPlace,
    selected: !sel.empty,
    preview,
    openEnd,
    isCodeLine,
    isRuleLine,
    isTableLine,
    isHeadingLine,
    isIndentedCodeStart,
    inInlineSpan,
    inLink,
    undrawn,
    restBlank,
  };
}

// A list or task marker without words can read differently at the end of a draft,
// where the editor anticipates the next word (`field-editor-reading.ts`).
const BARE_ITEM = /(^|\n)[ \t>]*(?:[-+*]|\d{1,9}[.)])(?:[ \t]+\[[ xX]\])?[ \t]*(\n|$)/;

/** Check R1–R6 for a single executed step. */
function checkStepInvariants({
  field,
  before,
  after,
  key,
  message,
  handled,
  label,
  recordFailure,
}) {
  const was = before.doc.toString();
  const now = after.doc.toString();
  const beforeSel = before.selection.main;
  const blocksBefore = renderedBlocks(was, message);
  const info = classifyStep(before, key, message, blocksBefore);
  const keyGroup = keyGroupOf(key);

  // R1: One Undo restores BOTH source and selection (anchor + head).
  if (now !== was) {
    field.press("Mod-z");
    const undoneDoc = field.view.state.doc.toString();
    const undoneSel = field.view.state.selection.main;
    if (undoneDoc !== was)
      recordFailure(
        "R1 undo doc",
        `${label}: ${JSON.stringify(undoneDoc)} !== ${JSON.stringify(was)}`,
      );
    if (undoneSel.anchor !== beforeSel.anchor || undoneSel.head !== beforeSel.head)
      recordFailure(
        "R1 undo selection",
        `${label}: [${undoneSel.anchor},${undoneSel.head}] !== [${beforeSel.anchor},${beforeSel.head}]`,
      );
    field.view.state = after;
  }

  // R4: Count from each end so replacing a selection costs nothing and a split
  // between paired brackets can open one line on each side of the caret.
  if (message) {
    const above = (s) => s.doc.lineAt(s.selection.main.from).number - 1;
    const below = (s) => s.doc.lines - s.doc.lineAt(s.selection.main.to).number;
    const pasted = keyGroup === "paste" ? key.split("\n").length - 1 : 0;
    const top = above(after) - above(before) - pasted;
    const bottom = below(after) - below(before);
    if (Math.abs(top) > 1 || Math.abs(bottom) > 1)
      recordFailure(
        "R4 message lines",
        `${label}: ${top} above, ${bottom} below, left ${JSON.stringify(now)}`,
      );
  }

  // R6: Enter and Shift-Enter are never silent unhandled no-ops on an editable field.
  if (key === "Enter" || key === "Shift-Enter") {
    if (now === was) {
      // `keeps` may refuse Enter when splitting would reparse surrounding blocks (`field-editor-deletion.ts`).
      if (!handled)
        recordFailure(
          "R6 newline no-op",
          `${label}: ${key} left ${JSON.stringify(was)}`,
        );
      return;
    }
  }

  // Typing can change the meaning of existing source. A second backslash
  // can complete a link and hide its URL. Even then the source outside the
  // selection survives in order, including spaces and half-typed marks.
  const ch = key.slice(5);
  const plain = was.slice(0, beforeSel.from) + ch + was.slice(beforeSel.to);
  if (key.startsWith("type:") && now !== plain) {
    // The field may add line breaks, prefixes or escapes, and can put the
    // character before a hard break instead of after it.
    const kept = was.slice(0, beforeSel.from) + was.slice(beforeSel.to);
    let matched = 0;
    for (let i = 0; i < now.length; i++) if (now[i] === kept[matched]) matched++;
    if (matched !== kept.length || now.split(ch).length <= kept.split(ch).length)
      recordFailure(
        "R2 typing lost source",
        `${label}: ${JSON.stringify(was)} -> ${JSON.stringify(now)}`,
      );
  }

  // No-op checks on Backspace, Delete, Tab, Shift-Tab.
  if (now === was) {
    const edge = key === "Backspace" ? 0 : before.doc.length;
    if (
      (key === "Backspace" || key === "Delete") &&
      beforeSel.empty &&
      beforeSel.head !== edge &&
      after.selection.main.head === beforeSel.head
    )
      recordFailure("R6 dead key", `${label}: ${key} left ${JSON.stringify(was)}`);
    if (key === "Shift-Tab") {
      const inContainer = info.preview.boxes.some(
        (b) =>
          /\blf-md-(item|quote)\b/.test(b.cls) &&
          b.from <= beforeSel.from &&
          beforeSel.to <= b.to + 1,
      );
      // Shift+Tab at plain margin stops inside file drafts and lets focus leave messages (`field-editor.ts`).
      if (!inContainer && handled !== !message) {
        recordFailure(
          "R6 Shift-Tab plain margin handled",
          `${label}: expected handled=${!message}, got ${handled}`,
        );
      }
    }
    return;
  }

  // Pasted Markdown source may form new blocks or inline constructs (`field-editor-settling.ts`).
  if (keyGroup === "paste") return;

  const blocksAfter = renderedBlocks(now, message);

  // No non-syntax edit in a file draft may introduce a newly visible literal `\` in S
  // (e.g. a stranded or stacked backslash hard break).
  const visibleBackslashes = (/** @type {RenderedBlock[]} */ bs) =>
    nonSpaceStream(bs).filter((c) => c.ch === "\\").length;
  if (
    !message &&
    keyGroup !== "type-syntax" &&
    info.regime === "shown" &&
    now.split("\\").length > was.split("\\").length &&
    visibleBackslashes(blocksAfter) > visibleBackslashes(blocksBefore)
  ) {
    recordFailure("R3 leaked backslash", `${label}: ${JSON.stringify(now)}`);
  }

  // R2: Plain-text semantics in the source regime (excluding settling around fences,
  // hard breaks, and blank lines; `field-editor-settling.ts`).
  if (info.regime === "source") {
    if (keyGroup === "type-word" && !info.selected && !info.restBlank) {
      const lineText = before.doc.lineAt(beforeSel.head).text;
      const maySettle =
        info.isCodeLine ||
        /(?:\\| {2})$/.test(lineText) ||
        (before.doc.lineAt(beforeSel.head).number > 1 &&
          /(?:\\| {2})$/.test(
            before.doc.line(before.doc.lineAt(beforeSel.head).number - 1).text,
          ));
      if (!maySettle && now !== plain)
        recordFailure(
          "R2 source typing",
          `${label}: expected ${JSON.stringify(plain)}, got ${JSON.stringify(now)}`,
        );
    }
    return;
  }

  // --- Shown regime (R3, R4, R5) ---
  // Reference definitions are undrawn source whose neighbours can merge or split (`field-editor-preview.ts`).
  if (/^ {0,3}(?:>[ \t]*)*\[[^\]]*\]:/m.test(`${was}\n${now}`)) return;

  if (keyGroup === "type-syntax") {
    // Only count a loss if the words were visible before the key AND the
    // literal keystroke would keep them visible. Escaping a typed ">" can
    // preserve a link whose URL the literal ">" would expose.
    if (!info.selected && now !== plain) {
      const count = (blocks) => wordsOnly(nonSpaceStream(blocks)).length;
      const shown = count(blocksAfter);
      if (shown < count(blocksBefore) && shown < count(renderedBlocks(plain, message)))
        recordFailure(
          "R3 syntax-type lost word chars",
          `${label}: ${JSON.stringify(was)} -> ${JSON.stringify(now)}`,
        );
    }
    return;
  }

  if (BARE_ITEM.test(was) || BARE_ITEM.test(now)) return;

  const streamBefore = nonSpaceStream(blocksBefore);
  const streamAfter = nonSpaceStream(blocksAfter);
  const posBefore = shownNonWsBefore(before, beforeSel.head, info.preview);
  const posAfter = shownNonWsBefore(after, after.selection.main.head);

  // R3, R4, R5 for structural keys (Enter, Shift-Enter, Tab, Shift-Tab).
  if (
    key === "Enter" ||
    key === "Shift-Enter" ||
    key === "Tab" ||
    key === "Shift-Tab"
  ) {
    // Deleting a selection that cuts partway through markup follows source/first-block rules.
    if (info.selected) return;
    // Check R3: exact non-whitespace character + format conservation.
    let trailingBreak = false;
    if (!sameStream(streamBefore, streamAfter)) {
      const diff = streamDiff(streamBefore, streamAfter);
      const autolinkChanged =
        sameChars(streamBefore, streamAfter) &&
        diff.removed
          .concat(diff.inserted)
          .every((c) => c.fmt === "" || c.fmt.startsWith("a:"));
      // Inserting a blank line above four-space text turns it into indented code (CommonMark).
      const indentedCode =
        info.restBlank &&
        sameChars(streamBefore, streamAfter) &&
        diff.inserted.every((c) => c.fmt === "pre");
      // Trailing `\\\n` at EOF renders literal `\` until Return resolves the break (`field-editor-reading.ts`).
      trailingBreak =
        was.endsWith("\\\n") &&
        diff.inserted.length === 0 &&
        diff.removed.length === 1 &&
        diff.removed[0].ch === "\\";
      const besidePunctSameChars =
        /[!-/:-@[-`{-~]/.test(
          was.slice(Math.max(0, beforeSel.head - 1), beforeSel.head + 1),
        ) &&
        streamBefore
          .map((c) => c.ch)
          .sort()
          .join("") ===
          streamAfter
            .map((c) => c.ch)
            .sort()
            .join("");
      if (
        !autolinkChanged &&
        !indentedCode &&
        !trailingBreak &&
        !besidePunctSameChars
      ) {
        recordFailure(
          `R3 ${key} conservation`,
          `${label}: removed=${JSON.stringify(diff.removed)} inserted=${JSON.stringify(diff.inserted)} now=${JSON.stringify(now)}`,
        );
      }
    }
    // Check R5: shown caret offset unchanged (Return inside an inline span/heading may move past it;
    // resolving a trailing `\\\n` drops its previously literal `\`).
    if (
      posBefore !== (trailingBreak ? posAfter + 1 : posAfter) &&
      !info.inInlineSpan &&
      !info.isHeadingLine
    ) {
      recordFailure(
        `R5 ${key} caret offset`,
        `${label}: before=${posBefore} after=${posAfter} now=${JSON.stringify(now)}`,
      );
    }
    // Check R4: untouched outer blocks (strictly before / after the edit) keep path, kind, text, formats.
    if (blocksBefore.length >= 3 && blocksAfter.length >= 3) {
      const firstLine = before.doc.lineAt(beforeSel.from).number;
      const lastLine = before.doc.lineAt(beforeSel.to).number;
      const { firstEnd, lastStart } = outerBlockLines(before.doc, was, message);
      if (
        firstLine > firstEnd + 1 &&
        blockSignature(blocksBefore[0]) !== blockSignature(blocksAfter[0])
      ) {
        recordFailure(
          `R4 ${key} leading frame`,
          `${label}: ${blockSignature(blocksBefore[0])} -> ${blockSignature(blocksAfter[0])}`,
        );
      }
      if (
        lastLine < lastStart - 1 &&
        blockSignature(blocksBefore.at(-1)) !== blockSignature(blocksAfter.at(-1))
      ) {
        recordFailure(
          `R4 ${key} trailing frame`,
          `${label}: ${blockSignature(blocksBefore.at(-1))} -> ${blockSignature(blocksAfter.at(-1))}`,
        );
      }
    }
    return;
  }

  // R3 & R5 for word typing (`type:x`, `type:Q`, `type: `).
  if (keyGroup === "type-word") {
    if (info.selected) return;
    const besidePunct = /[!-/:-@[-`{-~]/.test(
      was.slice(Math.max(0, beforeSel.head - 1), beforeSel.head + 1),
    );
    const diff = info.inLink
      ? charDiff(streamBefore, streamAfter)
      : streamDiff(streamBefore, streamAfter);
    if (ch.trim()) {
      const inserted = diff.inserted.map((c) => c.ch).join("");
      const trailingBreak =
        was.endsWith("\\\n") &&
        diff.removed.length === 1 &&
        diff.removed[0].ch === "\\" &&
        inserted === ch;
      // A word on the line above an ordered list starting past 1 shows its number as
      // words, since such a list cannot interrupt a paragraph (CommonMark).
      const orderedAsWords =
        !diff.removed.length &&
        inserted.startsWith(ch) &&
        /^\d+[.)]$/.test(inserted.slice(ch.length));
      if (
        (diff.removed.length !== 0 || inserted !== ch) &&
        !trailingBreak &&
        !orderedAsWords &&
        !besidePunct
      ) {
        recordFailure(
          "R3 type-word conservation",
          `${label}: removed=${JSON.stringify(diff.removed)} inserted=${JSON.stringify(diff.inserted)} now=${JSON.stringify(now)}`,
        );
      }
      if (posAfter !== (trailingBreak ? posBefore : posBefore + 1) && !besidePunct) {
        recordFailure("R5 type-word caret", `${label}: ${posBefore} -> ${posAfter}`);
      }
    } else if (
      !(info.inLink
        ? sameChars(streamBefore, streamAfter)
        : sameStream(streamBefore, streamAfter))
    ) {
      // A literal space can split a URL or turn one into a link. The
      // characters must survive even where Markdown changes their format.
      const reparsed =
        (now === plain || info.caretPlace === "block-start") &&
        sameChars(streamBefore, streamAfter);
      if (!besidePunct && !reparsed)
        recordFailure(
          "R3 type-space conservation",
          `${label}: ${JSON.stringify(was)} -> ${JSON.stringify(now)}`,
        );
    }
    return;
  }

  // R3 & R5 for Backspace / Delete in shown regime.
  if (key === "Backspace" || key === "Delete") {
    if (info.selected) return;
    const diff = charDiff(streamBefore, streamAfter);
    const wBefore = wordsOnly(streamBefore);
    const wAfter = wordsOnly(streamAfter);
    let wPre = 0;
    while (
      wPre < wBefore.length &&
      wPre < wAfter.length &&
      wBefore[wPre] === wAfter[wPre]
    )
      wPre++;
    let wSuf = 0;
    while (
      wSuf < wBefore.length - wPre &&
      wSuf < wAfter.length - wPre &&
      wBefore[wBefore.length - 1 - wSuf] === wAfter[wAfter.length - 1 - wSuf]
    )
      wSuf++;
    const lostLetters = wBefore.slice(wPre, wBefore.length - wSuf);
    const gainedNonDigits = diff.inserted
      .map((c) => c.ch)
      .join("")
      .replace(/[\d.)]/g, "");
    const singleCharEdit =
      was.length - now.length === 1 &&
      !was
        .slice(
          Math.max(0, beforeSel.head - (key === "Backspace" ? 1 : 0)),
          beforeSel.head + (key === "Delete" ? 1 : 0),
        )
        .includes("\n");
    if (gainedNonDigits.length > 0 && !singleCharEdit) {
      recordFailure(
        `R3 ${key} showed markup`,
        `${label}: gained=${JSON.stringify(gainedNonDigits)} now=${JSON.stringify(now)}`,
      );
    }
    if (lostLetters.length > 1 && !singleCharEdit) {
      recordFailure(
        `R3 ${key} lost words`,
        `${label}: lost=${JSON.stringify(lostLetters.join(""))} now=${JSON.stringify(now)}`,
      );
    }
    // Structural deletion (no non-ws char removed) keeps shown caret offset unchanged.
    if (
      diff.removed.length === 0 &&
      diff.inserted.length === 0 &&
      posAfter !== posBefore
    ) {
      const afterPreview = previewInfo(after);
      const afterLine = after.doc.lineAt(after.selection.main.head);
      // Landing beside a Picture or Spelled entity widget reveals its source (`field-editor-preview.ts`).
      const revealedPicture = afterPreview.widgets.some(
        (w) =>
          w.name === "Picture" &&
          w.from === w.to &&
          w.from >= afterLine.from &&
          w.from <= afterLine.to,
      );
      const revealedSpelled =
        info.preview.widgets.filter((w) => w.name === "Spelled").length >
        afterPreview.widgets.filter((w) => w.name === "Spelled").length;
      // Joining directly beside raw inline punctuation (e.g. `~~` against `~`) can re-associate delimiters.
      const besidePunct = /[!-/:-@[-`{-~]/.test(
        was.slice(Math.max(0, beforeSel.head - 1), beforeSel.head + 1),
      );
      if (!revealedPicture && !revealedSpelled && !besidePunct)
        recordFailure(
          `R5 ${key} structural caret`,
          `${label}: ${posBefore} -> ${posAfter} now=${JSON.stringify(now)}`,
        );
    }
  }
}

/** Generate exact-oracle heading splits and container lifts (preserving nested children & caret). */
async function checkGeneratedEdit(n, next, label) {
  const word = () => `w${next().toString(36).slice(2, 8)}`;
  const [a, b, c] = [word(), word(), word()];
  const quote = "> ".repeat(Math.floor(next() * 3));
  const before = next() < 0.5 ? "" : "Before **words**.\n\n";
  const after = next() < 0.5 ? "" : "\n\nAfter `words`.";
  if (n % 2 === 0) {
    const image = next() < 0.5 ? "!" : "";
    const amp = next() < 0.5 ? "&" : "&amp;";
    const url = next() < 0.5 ? "/u" : `/${a}/${b}/${c}`;
    const style = next() < 0.5 ? "" : "**";
    const heading = quote + "#".repeat(1 + Math.floor(next() * 6));
    const labelAt = next() < 0.5 ? `a${amp}▏${b}` : `${a}${amp}▏b`;
    const span = `${style}${image}[${labelAt}](${url})${style}`;
    await checkDraftEdit(
      `${before}${heading} Start ${span} ${c}${after}`,
      pressReturn,
      `${before}${heading} Start ${marked(span).text}\n${quote.trimEnd()}\n${quote}▏${c}${after}`,
      label,
    );
    return;
  }
  // Un-bulleting a tight or loose item (with optional nested child) or un-quoting a later
  // paragraph lifts it with the caret preserved (Backspace at start, Shift+Tab at start or end).
  const gap = next() < 0.5 ? "\n" : `\n${quote.trimEnd()}\n`;
  const shiftTab = next() < 0.5;
  const key = (field) => field.press(shiftTab ? "Shift-Tab" : "Backspace");
  if (next() < 0.5) {
    const child = next() < 0.5 ? "" : `\n${quote}  - ${c}`;
    const liftedChild = child ? `\n${quote}- ${c}` : "";
    const atEnd = shiftTab && next() < 0.5;
    const opener = atEnd ? "- " : next() < 0.5 ? "▏- " : "- ▏";
    const body = atEnd ? `${b}▏` : b;
    const expectedBody = atEnd ? `${b}▏` : `▏${b}`;
    await checkDraftEdit(
      `${before}${quote}- ${a}${gap}${quote}${opener}${body}${child}${after}`,
      key,
      `${before}${quote}- ${a}\n${quote.trimEnd()}\n${quote}${expectedBody}${liftedChild}${after}`,
      label,
    );
  } else {
    const outer = "> ".repeat(1 + Math.floor(next() * 2));
    const kept = outer.slice(0, -2);
    const atEnd = shiftTab && next() < 0.5;
    const body = atEnd ? `${b}▏` : `▏${b}`;
    await checkDraftEdit(
      `${before}${outer}${a}\n${outer.trimEnd()}\n${outer}${body}${after}`,
      key,
      `${before}${outer}${a}\n${kept.trimEnd()}\n${kept}${body}${after}`,
      label,
    );
  }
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
  "Setext title\n===\n\nBody text",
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
  "    indented code",
  "Para.\n\n    indented code",
  ">     quoted code",
  "```\ncode line\n```",
  "Para.\n\n---\n\nAfter rule",
  "| a | b |\n| - | - |\n| 1 | 2 |",
  "<div>raw html</div>\n\nAfter html",
  "[ref]: /target\n\nSee [ref].",
];

test("bounded-exhaustive edits hold R1–R6 across block forms, carets, and modes", async () => {
  const { isolateHistory } = await import("/vendor/codemirror.esm.js");
  /** @type {Map<string, { count: number, first: string }>} */
  const failures = new Map();
  const recordFailure = (kind, detail) => {
    const entry = failures.get(kind) ?? { count: 0, first: detail };
    entry.count++;
    failures.set(kind, entry);
  };
  const sweepKeys = [
    "Enter",
    "Shift-Enter",
    "Backspace",
    "Delete",
    "Tab",
    "Shift-Tab",
    "type:x",
    "type:-",
  ];
  for (const message of [false, true]) {
    for (const source of ENUMERATED_DRAFTS) {
      const probe = await draftField(source, 0, message);
      const preview = previewInfo(probe.view.state);
      const doc = probe.view.state.doc;
      /** @type {Set<number>} */
      const carets = new Set([0, source.length]);
      for (let ln = 1; ln <= doc.lines; ln++) {
        const line = doc.line(ln);
        const open = openingEnd(probe.view.state, line, preview);
        if (open > line.from) carets.add(line.from);
        carets.add(open);
        if (line.to > open + 2) carets.add(Math.floor((open + line.to) / 2));
        carets.add(line.to);
      }
      for (const caret of carets) {
        for (const key of sweepKeys) {
          const field = await draftField(source, caret, message);
          field.view.dispatch({ annotations: isolateHistory.of("full") });
          const before = field.view.state;
          let handled = true;
          if (key.startsWith("type:")) field.type(key.slice(5));
          else handled = field.press(key);
          checkStepInvariants({
            field,
            before,
            after: field.view.state,
            key,
            message,
            handled,
            label: `enum ${message ? "message" : "file"} ${JSON.stringify(source)} @${caret} ${key}`,
            recordFailure,
          });
        }
      }
    }
  }
  assert.deepEqual(
    [...failures].map(
      ([kind, { count, first }]) => `${kind}: ${count}, first ${first}`,
    ),
    [],
  );
});

test("non-collapsed selections across hidden markup and blocks hold R1–R6", async () => {
  const { isolateHistory } = await import("/vendor/codemirror.esm.js");
  /** @type {Map<string, { count: number, first: string }>} */
  const failures = new Map();
  const recordFailure = (kind, detail) => {
    const entry = failures.get(kind) ?? { count: 0, first: detail };
    entry.count++;
    failures.set(kind, entry);
  };
  const selectionCases = [
    ["Some **bold** words", 2, 16, "SoZrds", "Sords"],
    ["Alpha bravo charlie", 6, 11, "Alpha Z charlie", "Alpha  charlie"],
    ["# Title\n\nBody text", 2, 11, "# Zdy text", "# dy text"],
    ["- one\n- two", 2, 9, "- Zwo", "- wo"],
    ["> Alpha\n>\n> Bravo", 2, 13, "> Zravo", "> ravo"],
  ];
  for (const message of [false, true]) {
    for (const [source, from, to, afterType, afterDel] of selectionCases) {
      for (const [key, expected] of [
        ["type:Z", afterType],
        ["Backspace", afterDel],
        ["Delete", afterDel],
        ["Enter", null],
        ["Shift-Enter", null],
        ["Tab", null],
        ["Shift-Tab", null],
      ]) {
        const field = await draftField(source, from, message);
        field.view.dispatch({
          selection: { anchor: from, head: to },
          annotations: isolateHistory.of("full"),
        });
        const before = field.view.state;
        let handled = true;
        if (key.startsWith("type:")) field.type(key.slice(5));
        else handled = field.press(key);
        const now = field.view.state.doc.toString();
        if (expected !== null && now !== expected)
          recordFailure(
            "selection result",
            `${message ? "message" : "file"} ${JSON.stringify(source)} [${from},${to}] ${key}: ${JSON.stringify(now)} !== ${JSON.stringify(expected)}`,
          );
        checkStepInvariants({
          field,
          before,
          after: field.view.state,
          key,
          message,
          handled,
          label: `sel ${message ? "message" : "file"} ${JSON.stringify(source)} [${from},${to}] ${key}`,
          recordFailure,
        });
      }
    }
  }
  assert.deepEqual(
    [...failures].map(
      ([kind, { count, first }]) => `${kind}: ${count}, first ${first}`,
    ),
    [],
  );
});

test("file-mode block splits, Enter/Shift+Enter round-trips with caret, and blank-line list margins", async () => {
  for (const [source, caret, expectBlocksDelta, backspaces] of [
    ["Alpha.Bravo.", 6, 1, 1],
    ["# HeadingWords", 9, 1, 1],
    ["- FirstSecond", 7, 1, 2],
    ["1. FirstSecond", 8, 1, 2],
    ["> FirstSecond", 7, 1, 2],
    ["Alpha\\\n", 7, 0, 0],
    ["Alpha\\\nBravo", 5, 1, 0],
  ]) {
    const f = await draftField(source, caret, false);
    const beforeBlocks = renderedBlocks(source, false);
    assert.ok(f.press("Enter"), `Enter handled on ${JSON.stringify(source)}`);
    const afterEnter = f.view.state.doc.toString();
    const afterBlocks = renderedBlocks(afterEnter, false);
    assert.equal(
      afterBlocks.length - beforeBlocks.length,
      expectBlocksDelta,
      `Enter block split on ${JSON.stringify(source)} -> ${JSON.stringify(afterEnter)}`,
    );
    assert.ok(
      !nonSpaceStream(afterBlocks).some((c) => c.ch === "\\"),
      `Enter left stray backslash in ${JSON.stringify(afterEnter)}`,
    );
    // Backspace after Enter rejoins plain/heading in 1 press and un-formats then rejoins list/quote in 2, restoring caret.
    if (backspaces > 0) {
      for (let i = 0; i < backspaces; i++) assert.ok(f.press("Backspace"));
      assert.equal(
        f.view.state.doc.toString(),
        source,
        `Enter+${backspaces}xBackspace round-trip on ${JSON.stringify(source)}`,
      );
      assert.equal(
        f.view.state.selection.main.head,
        caret,
        `Enter+${backspaces}xBackspace caret on ${JSON.stringify(source)}`,
      );
    }
  }
  // Shift+Enter + Backspace restores source and caret across prose, spaces, soft-break
  // joints, lists, quotes, and bare URLs (verifying `<br>` and preserved tail on URLs),
  // and line-end Shift+Enter stays tight.
  for (const [source, caret, expected, expectCaret, checkTight, checkBr] of [
    ["Alpha", 5, "Alpha", 5, true, false],
    ["Alpha.\n\nBeta.", 6, "Alpha.\n\nBeta.", 6, false, false],
    ["Alpha one two.", 5, "Alpha one two.", 5, false, false],
    ["Alpha one two.", 6, "Alpha one two.", 6, false, false],
    ["Alpha\none two.", 5, "Alpha one two.", 6, false, false],
    ["- First", 7, "- First", 7, true, false],
    ["- Alpha.\n- Beta.", 8, "- Alpha.\n- Beta.", 8, false, false],
    ["> Quote", 7, "> Quote", 7, true, false],
    ["https://example.org/a/b", 21, "https://example.org/a/b", 21, false, true],
    ["https://example.org/---", 20, "https://example.org/---", 20, false, true],
    ["https://example.org/a_part_", 21, "https://example.org/a_part_", 21, false, true],
    ["- https://foo.net/a/b tail", 19, "- https://foo.net/a/b tail", 19, false, true],
    [
      "10. https://foo.net/a_part_  tail",
      21,
      "10. https://foo.net/a_part_  tail",
      21,
      false,
      true,
    ],
    [
      "> - https://foo.net/a/b tail",
      21,
      "> - https://foo.net/a/b tail",
      21,
      false,
      true,
    ],
    ["- https://foo.net/a  tail", 21, "- https://foo.net/a  tail", 21, false, true],
  ]) {
    const round = await draftField(source, caret, false);
    const tail = source.slice(caret);
    assert.ok(round.press("Shift-Enter"));
    if (checkBr) {
      assert.match(renderMarkdown(round.view.state.doc.toString(), {}, false), /<br>/);
      const moved = round.view.state.sliceDoc(round.view.state.selection.main.head);
      assert.ok(moved === tail || moved === `\\${tail}`, moved);
    }
    assert.ok(round.press("Backspace"));
    assert.equal(
      round.view.state.doc.toString(),
      expected,
      `Shift+Enter+Backspace source on ${JSON.stringify(source)}`,
    );
    assert.equal(
      round.view.state.selection.main.head,
      expectCaret,
      `Shift+Enter+Backspace caret on ${JSON.stringify(source)}`,
    );
    if (checkTight) {
      const cont = await draftField(source, source.length, false);
      assert.ok(cont.press("Shift-Enter"));
      cont.type("Next");
      const blocks = renderedBlocks(cont.view.state.doc.toString(), false);
      assert.equal(
        blocks.length,
        1,
        `Shift+Enter tight line split block for ${JSON.stringify(source)}`,
      );
      assert.ok(
        blocks[0].text.includes("\nNext"),
        `Shift+Enter missing <br> for ${JSON.stringify(source)}`,
      );
      assert.ok(
        !blocks[0].text.includes("\\"),
        `Shift+Enter leaked backslash for ${JSON.stringify(source)}`,
      );
    }
  }
  // Blank lines between loose list items stand outside `.lf-md-item` block wrappers.
  for (const loose of [
    "- First\n\n- Second",
    "- First\n\n\n- Second",
    "1. One\n\n2. Two",
  ]) {
    const f = await draftField(loose, 0, false);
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

test("format reachability: Shift+Tab, Backspace, Tab, and syntax typing in both modes", async () => {
  const reachShapes = [
    "# Heading",
    "## Subheading",
    "Setext\n===",
    "- Bullet",
    "- First\n- Second",
    "- First\n\n- Second",
    "1. One\n2. Two",
    "- [ ] Open task",
    "- [x] Done task",
    "- Outer\n  - Inner",
    "- Outer\n  - Mid\n    - Deep",
    "> Quoted",
    "> First\n>\n> Second",
    "> > Nested quote",
    "> > First\n> >\n> > Second",
    "> - Quoted bullet",
    "> - First\n> - Second",
    "> - First\n>\n> - Second",
    "- > Bullet quote",
    "- # Bullet heading",
    "> # Quoted heading",
    "    indented code",
    "Para.\n\n    indented code",
    ">     quoted code",
    "- First\n\n  Second para",
    "- First\n\n  Second para\n  - Nested child",
  ];
  for (const message of [false, true]) {
    for (const source of reachShapes) {
      const probe = await draftField(source, 0, message);
      const preview = previewInfo(probe.view.state);
      const doc = probe.view.state.doc;
      const startBlocks = renderedBlocks(source, message);
      for (let ln = 1; ln <= doc.lines; ln++) {
        const line = doc.line(ln);
        const open = openingEnd(probe.view.state, line, preview);
        const words = probe.view.state.doc.sliceString(open, line.to).trim();
        if (!words || /^[=]+$/.test(words)) continue;
        const target = startBlocks.find((b) => b.text.includes(words));
        assert.ok(
          target,
          `oracle block for ${JSON.stringify(words)} in ${JSON.stringify(source)}`,
        );
        const depth = target.path.length;
        const nonPlain = target.kind !== "p" ? 1 : 0;
        const hasTask = target.path.some((p) => p.startsWith("task:"));
        // Shift+Tab walk: reaches path.length === 0 in <= depth presses, text intact.
        if (depth > 0) {
          const f = await draftField(source, open, message);
          let reached = false;
          for (let step = 0; !reached && step < depth; step++) {
            assert.ok(
              f.press("Shift-Tab"),
              `Shift-Tab handled on ${JSON.stringify(source)} line ${ln}`,
            );
            const bs = renderedBlocks(f.view.state.doc.toString(), message);
            if (bs.some((b) => b.path.length === 0 && b.text.includes(words)))
              reached = true;
          }
          assert.ok(
            reached,
            `Shift+Tab did not reach plain margin in ${depth} presses for ${JSON.stringify(source)} line ${ln}, got ${JSON.stringify(f.view.state.doc.toString())}`,
          );
          // One more Shift+Tab at depth 0: file mode keeps focus (handled=true), message lets focus leave (handled=false).
          const beforePlain = f.view.state.doc.toString();
          const atMargin = f.press("Shift-Tab");
          assert.equal(f.view.state.doc.toString(), beforePlain);
          assert.equal(
            atMargin,
            !message,
            `Shift-Tab at plain margin handled in ${message ? "message" : "file"}`,
          );
        }
        // Backspace walk: every non-nested depth-1/heading/code block reaches plain p with text intact;
        // nested items reduce depth by 1 on first Backspace.
        if (depth === 1 && !line.text.startsWith("  ")) {
          const f = await draftField(source, open, message);
          const budget = depth + nonPlain + (hasTask ? 1 : 0);
          let reached = false;
          for (let step = 0; !reached && step < budget; step++) {
            f.press("Backspace");
            const bs = renderedBlocks(f.view.state.doc.toString(), message);
            if (
              bs.some(
                (b) => b.path.length === 0 && b.kind === "p" && b.text.includes(words),
              )
            )
              reached = true;
          }
          assert.ok(
            reached,
            `Backspace did not reach plain p in ${budget} presses for ${JSON.stringify(source)} line ${ln}, got ${JSON.stringify(f.view.state.doc.toString())}`,
          );
        } else if (depth >= 2 && line.text.trimStart().startsWith("- ")) {
          const f = await draftField(source, open, message);
          f.press("Backspace");
          const bs = renderedBlocks(f.view.state.doc.toString(), message);
          assert.ok(
            bs.some((b) => b.path.length === depth - 1 && b.text.includes(words)),
            `Backspace on nested item reduced depth by 1 for ${JSON.stringify(source)} line ${ln}`,
          );
        } else if (depth === 0 && nonPlain > 0) {
          const f = await draftField(source, open, message);
          f.press("Backspace");
          const bs = renderedBlocks(f.view.state.doc.toString(), message);
          assert.ok(
            bs.some(
              (b) => b.path.length === 0 && b.kind === "p" && b.text.includes(words),
            ),
            `Backspace converted ${target.kind} to plain p for ${JSON.stringify(source)}`,
          );
        }
      }
    }
    // Syntax-typing reachability from plain paragraph.
    for (const [typed, expectPath, expectKind] of [
      ["- ", ["bullet"], "p"],
      ["1. ", ["ordered"], "p"],
      ["> ", ["quote"], "p"],
      ["# ", [], "h1"],
      ["### ", [], "h3"],
      ["- [ ] ", ["task: "], "p"],
      ["- [x] ", ["task:x"], "p"],
    ]) {
      const f = await draftField("Alpha", 0, message);
      f.type(typed);
      const bs = renderedBlocks(f.view.state.doc.toString(), message);
      assert.equal(bs.length, 1, `syntax ${JSON.stringify(typed)} block count`);
      assert.deepEqual(bs[0].path, expectPath, `syntax ${JSON.stringify(typed)} path`);
      assert.equal(bs[0].kind, expectKind, `syntax ${JSON.stringify(typed)} kind`);
      assert.equal(bs[0].text.trim(), "Alpha", `syntax ${JSON.stringify(typed)} text`);
    }
    // Tab nesting + Shift+Tab round-trip on second item.
    const nestField = await draftField("- First\n- Second", 10, message);
    assert.ok(nestField.press("Tab"));
    const nested = renderedBlocks(nestField.view.state.doc.toString(), message);
    assert.deepEqual(nested[1].path, ["bullet", "bullet"]);
    assert.ok(nestField.press("Shift-Tab"));
    assert.equal(nestField.view.state.doc.toString(), "- First\n- Second");
  }
});

test("typing multi-block documents from empty keeps R1 and matches rendered blocks", async () => {
  const { isolateHistory } = await import("/vendor/codemirror.esm.js");
  const typedDocuments = [
    {
      name: "heading, paragraph with hard break and inline marks, bullet list with nesting",
      keys: "# Plan↵**Bold** and *em* and `code` and [link](/u)⏎next line↵- first↵⇥nested↵⇤second↵↵Closing",
      target:
        "# Plan\n\n**Bold** and *em* and `code` and [link](/u)\\\nnext line\n\n- first\n  - nested\n- second\n\nClosing",
    },
    {
      name: "ordered list, task list, blockquote, and fenced code",
      keys: "1. one↵two↵↵- [ ] todo↵done↵↵> quoted↵second quote↵⌫```py⏎x = 1```after",
      target:
        "1. one\n2. two\n\n- [ ] todo\n- [ ] done\n\n> quoted\n>\n> second quote\n\n```py\nx = 1\n```\n\nafter",
    },
  ];
  for (const { name, keys, target } of typedDocuments) {
    const f = await draftField("", 0, false);
    for (const ch of keys) {
      f.view.dispatch({ annotations: isolateHistory.of("full") });
      const before = f.view.state;
      if (ch === "⇥") f.press("Tab");
      else if (ch === "⇤") f.press("Shift-Tab");
      else if (ch === "↵") f.press("Enter");
      else if (ch === "⏎") f.press("Shift-Enter");
      else if (ch === "⌫") f.press("Backspace");
      else f.type(ch);
      const after = f.view.state;
      if (after.doc.toString() !== before.doc.toString()) {
        // R1 holds at every keystroke typed from empty.
        f.press("Mod-z");
        assert.equal(
          f.view.state.doc.toString(),
          before.doc.toString(),
          `${name} undo after ${ch}`,
        );
        f.view.state = after;
      }
    }
    const gotBlocks = renderedBlocks(f.view.state.doc.toString(), false).map(
      blockSignature,
    );
    const wantBlocks = renderedBlocks(target, false).map(blockSignature);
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
  for (const message of [false, true]) {
    for (const [source, from, to] of clipCases) {
      const clip = source.slice(from, to);
      // Cut then paste at the same caret restores source.
      const cutField = await draftField(source, from, message);
      cutField.view.dispatch({
        changes: { from, to, insert: "" },
        selection: { anchor: from },
        userEvent: "delete.cut",
      });
      cutField.paste(clip);
      assert.equal(
        cutField.view.state.doc.toString(),
        source,
        `cut+paste ${message ? "message" : "file"} ${JSON.stringify(source)} [${from},${to}]`,
      );
      // Copy then paste over the same selection restores source.
      const copyField = await draftField(source, from, message);
      copyField.view.dispatch({ selection: { anchor: from, head: to } });
      copyField.paste(clip);
      assert.equal(
        copyField.view.state.doc.toString(),
        source,
        `copy+paste ${message ? "message" : "file"} ${JSON.stringify(source)} [${from},${to}]`,
      );
    }
  }
});

test("the field's keys keep their promises over generated drafts", async () => {
  const { isolateHistory } = await import("/vendor/codemirror.esm.js");
  const start = Number(process.env.LEAF_FUZZ_SEED ?? 11);
  const next = random(start);
  const nextStructured = random(start);
  /** @template T @param {T[]} list */
  const pick = (list) => list[Math.floor(next() * list.length)];
  const drafts = Number(process.env.LEAF_FUZZ_DRAFTS ?? 1500);
  /** @type {Map<string, { count: number, first: string }>} */
  const failures = new Map();
  const recordFailure = (kind, detail) => {
    const entry = failures.get(kind) ?? { count: 0, first: detail };
    entry.count++;
    failures.set(kind, entry);
  };

  for (let n = 0; n < drafts; n++) {
    if (n % 40 === 0) {
      // Let the previous batch's DOM nodes be collected. WeakRef targets stay
      // alive through a whole JavaScript job, including its promise callbacks.
      await setImmediate();
      await checkGeneratedEdit(n / 40, nextStructured, `seed ${start} draft ${n}`);
    }
    const message = next() < 0.35;
    // Include empty starts alongside multi-line drafts.
    const length = next() < 0.05 ? 0 : 1 + Math.floor(next() * 7);
    const source = Array.from({ length }, () => pick(FUZZ_LINES)).join("\n");
    const caret = Math.floor(next() * (source.length + 1));
    const field = await draftField(source, caret, message);
    const { view } = field;
    const keys = [`@${caret}`];
    const named = () =>
      `seed ${start} draft ${n}, ${message ? "message" : "file"} ${JSON.stringify(source)}, ` +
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
      const key = pick(FUZZ_KEYS);
      keys.push(key);
      view.dispatch({ annotations: isolateHistory.of("full") });
      const before = view.state;
      let handled = true;
      try {
        if (key.startsWith("type:")) field.type(key.slice(5));
        else if (key.startsWith("paste:")) field.paste(key.slice(6));
        else handled = field.press(key);
      } catch (error) {
        assert.fail(`${named()} threw ${error.stack}`);
      }
      checkStepInvariants({
        field,
        before,
        after: view.state,
        key,
        message,
        handled,
        label: named(),
        recordFailure,
      });
    }
  }

  assert.deepEqual(
    [...failures].map(
      ([kind, { count, first }]) => `${kind}: ${count}, first ${first}`,
    ),
    [],
  );
});

test("an unchecked task item before inline markup places its whole checkbox", async () => {
  for (const source of [
    "- [ ] **bold**",
    "- [ ] *em*",
    "- [ ] `code`",
    "- [ ] [link](/u)",
  ]) {
    const box = placedMarkdownTokens(source, false).find(
      ({ token }) => token.type === "html_inline",
    );
    assert.ok(box, source);
    assert.equal(source.slice(box.from, box.to), "[ ]", source);
  }
});

test("a file's formula holds its dollars as the markers round its words", async () => {
  const source = "Cost $`c(x)`$ a request.";
  const placed = placedMarkdownTokens(source, false);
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
  const field = await draftField(source, 0, false);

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
  field.view.dispatch({ selection: { anchor: itemStart, head: itemStart + 1 } });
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
