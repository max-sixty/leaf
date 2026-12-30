/* A write from elsewhere into a file the editor holds, open or kept while another is
   open: what Undo does after it, and which lines it marks. */
import assert from "node:assert/strict";
import test from "node:test";

import { EditorView, historyKeymap } from "/vendor/file-editor.esm.js";
import { createEditor, followKept, mergeFileText } from "/widgets/editor.js";

/** An editor showing `text`, with its view for typing as the reader would. */
function editorOf(text) {
  const parent = document.body.appendChild(document.createElement("div"));
  const editor = createEditor(parent, { text });
  const view = EditorView.findFromDOM(parent.querySelector(".cm-editor"));
  assert.ok(view);
  return { editor, view };
}

/** Replace `from`..`to` with `insert` as the reader's own keystrokes do. */
const type = (view, from, to, insert) =>
  view.dispatch({ changes: { from, to, insert }, userEvent: "input.type" });

/** Press `key` once on `state`, Undo's unless named; the state after it, or null where
 * nothing is left to undo or redo. */
function undo(state, key = "Mod-z") {
  const command = historyKeymap
    .flatMap((binding) => [
      [binding.key, binding.run],
      [`Shift-${binding.key}`, binding.shift],
    ])
    .find(([name, run]) => name === key && run)?.[1];
  assert.ok(command);
  let next = null;
  command({
    state,
    dispatch(transaction) {
      next = transaction.state;
    },
  });
  return next;
}

/** Every text Undo walks `state` back through, from `state` itself. */
function undone(state) {
  const texts = [];
  for (let at = state; at; at = undo(at)) texts.push(at.doc.toString());
  return texts;
}

/** Every text Redo walks `state` on through, from `state` itself. */
function redone(state) {
  const texts = [];
  for (let at = state; at; at = undo(at, "Mod-y")) texts.push(at.doc.toString());
  return texts;
}

/** `text`, written elsewhere, taken into the open file and into one kept while another
 * is open: the state each leaves. */
const taken = (editor, view, text) => {
  const kept = followKept(editor.suspend(), text).state;
  editor.follow(text);
  return [view.state, kept];
};

test("Undo after a write on other lines takes back the reader's typing alone", () => {
  for (const [to, texts] of [
    // Above, below, both, and inserted above with a change below.
    ["new\none\nuser\nthree\n", ["new\none\ntwo\nthree\n"]],
    ["one\nuser\nthree\nnew\n", ["one\ntwo\nthree\nnew\n"]],
    ["ONE\nuser\nTHREE\n", ["ONE\ntwo\nTHREE\n"]],
    ["new\none\nuser\nTHREE!\n", ["new\none\ntwo\nTHREE!\n"]],
  ]) {
    const { editor, view } = editorOf("one\ntwo\nthree\n");
    type(view, 4, 7, "user");
    for (const state of taken(editor, view, to)) {
      assert.deepEqual(undone(state), [to, ...texts]);
      assert.deepEqual(redone(undo(state)), [...texts, to]);
    }
  }
});

test("Undo after a write elsewhere puts back a clause the reader cut", () => {
  const { editor, view } = editorOf("4.1\n4.2\n4.3\n4.4\n");
  view.dispatch({ changes: { from: 4, to: 8 }, userEvent: "delete.cut" });
  for (const state of taken(editor, view, "4.1\n4.3\nFOUR\n"))
    assert.deepEqual(undone(state), ["4.1\n4.3\nFOUR\n", "4.1\n4.2\n4.3\nFOUR\n"]);
});

test("Undo after a write on a line the reader typed in brings back that line, then takes back their typing", () => {
  const { editor, view } = editorOf("one\n\nthree\n");
  type(view, 0, 3, "user");
  for (const state of taken(editor, view, "agent\n\nthree\n"))
    assert.deepEqual(undone(state), [
      "agent\n\nthree\n",
      "user\n\nthree\n",
      "one\n\nthree\n",
    ]);
  // What they type at once beside it is a step of its own.
  type(view, 5, 5, "!");
  assert.deepEqual(undone(view.state).slice(0, 3), [
    "agent!\n\nthree\n",
    "agent\n\nthree\n",
    "user\n\nthree\n",
  ]);
});

test("Undo brings back a line the reader was typing in as another write took it out", () => {
  const start = "4.2 Delivery\n\n4.3 Waiting.\n\n5. Charges\n";
  const withMine = "4.2 Delivery\n\n4.3 Waiting. No more\n\n5. Charges\n";
  const removed = "4.2 Delivery\n\n5. Charges\n";
  const { editor, view } = editorOf(start);
  const at = start.indexOf("4.3 Waiting.") + "4.3 Waiting.".length;
  view.dispatch({
    changes: { from: at, to: at, insert: " No more" },
    selection: { anchor: at + " No more".length },
    userEvent: "input.type",
  });
  editor.follow(removed);
  const head = view.state.selection.main.head;
  type(view, head, head, " than this");
  assert.deepEqual(undone(view.state).slice(1), [removed, withMine, start]);
});

test("Each of two writes in a row on a line the reader typed in is a step of its own", () => {
  const { editor, view } = editorOf("one\n\nthree\n");
  type(view, 0, 3, "user");
  editor.follow("agent\n\nthree\n");
  editor.follow("agent\n\nTHREE\n");
  editor.follow("other\n\nTHREE\n");
  assert.deepEqual(undone(view.state), [
    "other\n\nTHREE\n",
    "agent\n\nTHREE\n",
    "user\n\nTHREE\n",
    "one\n\nTHREE\n",
  ]);
});

test("No Undo or Redo mixes a write with typing the reader had taken back on its line", () => {
  const pressed = editorOf("one\n");
  type(pressed.view, 0, 3, "user");
  const kept = pressed.editor.suspend();
  const after = followKept({ ...kept, state: undo(kept.state) }, "agent\n").state;
  assert.deepEqual(redone(after), ["agent\n"]);
  assert.deepEqual(undone(after), ["agent\n", "one\n"]);

  const deleted = editorOf("one\n");
  type(deleted.view, 3, 3, " more");
  deleted.view.dispatch({ changes: { from: 3, to: 8 }, userEvent: "delete.backward" });
  deleted.editor.follow("agent\n");
  for (const text of undone(deleted.view.state).slice(1))
    assert.ok(!text.includes("agent"), text);
});

test("Undo after the reader takes the file's version gives their words back", () => {
  const { editor, view } = editorOf("one\n\nthree\n");
  type(view, 0, 3, "user");
  editor.choose("agent\n\nthree\n");
  assert.deepEqual(undone(view.state), [
    "agent\n\nthree\n",
    "user\n\nthree\n",
    "one\n\nthree\n",
  ]);
  // Words an earlier page kept were typed there, and Undo gives them back all the same.
  const recovered = editorOf("kept\n");
  recovered.editor.choose("agent\n");
  assert.deepEqual(undone(recovered.view.state), ["agent\n", "kept\n"]);
});

test("A merge takes in every line the reader left alone, and a line whole or not at all", () => {
  const list = (...lines) => `${lines.join("\n")}\n`;
  for (const [base, ours, theirs, text, clash] of [
    // Lines beside the one both changed are the other's to change.
    [
      list("- [ ] gate", "- [ ] signs", "- [ ] pavement", "- [ ] pump"),
      list("- [ ] gate", "- [ ] signs", "- [ ] pavement, kerb", "- [ ] pump"),
      list("- [ ] gate", "- [x] signs", "- [ ] path", "- [x] pump", "- [ ] lights"),
      list(
        "- [ ] gate",
        "- [x] signs",
        "- [ ] pavement, kerb",
        "- [x] pump",
        "- [ ] lights",
      ),
      true,
    ],
    [
      list("one", "two"),
      list("one!", "two"),
      list("one", "TWO"),
      list("one!", "TWO"),
      false,
    ],
    // A change that both made is no clash, as when the file already has the words that an
    // earlier page kept.
    [
      list("one", "two"),
      list("one!", "two"),
      list("one!", "TWO"),
      list("one!", "TWO"),
      false,
    ],
    // One of their changes joins the reader's line to the next, and another is further
    // along that next line, which stays as it was rather than taking half of theirs.
    [
      list("aaa", "bbb ccc ddd", "eee"),
      list("aaa!", "bbb ccc ddd", "eee"),
      list("aaa bbb", "ccc DDD", "EEE"),
      list("aaa!", "bbb ccc ddd", "EEE"),
      true,
    ],
  ]) {
    const merged = mergeFileText(base, ours, theirs);
    assert.deepEqual([merged.text, merged.clash], [text, clash]);
    // Over the base it gives back, the draft holds the reader's changes alone.
    assert.equal(mergeFileText(merged.base, merged.text, theirs).text, text);
    if (!clash) assert.equal(merged.base, theirs);
  }
});

/** Each line `state` marks as written elsewhere, as its mark and line number. */
function marked(state) {
  const marks = [];
  for (const set of state.facet(EditorView.decorations)) {
    if (typeof set === "function") continue;
    for (const at = set.iter(); at.value; at.next())
      if (at.value.spec.class?.startsWith("lf-written"))
        marks.push(`${at.value.spec.class} ${state.doc.lineAt(at.from).number}`);
  }
  return marks;
}

test("A write from elsewhere marks the lines it changed and no line beside them", () => {
  for (const [before, after, marks] of [
    // A line put in above one it left alone, as a list item or config key is.
    ["key: 1\nother: 2\n", "key: 1\nkey: 3\nother: 2\n", ["lf-written 2"]],
    ["one\ntwo\nthree\n", "new\none\ntwo\nthree\n", ["lf-written 1"]],
    // The diff inserts "wo\nt" after the "t" of "three".
    ["one\nthree\n", "one\ntwo\nthree\n", ["lf-written 2"]],
    // A line added at the end, after a final line break and without one.
    ["one\n", "one\ntwo\n", ["lf-written 2"]],
    ["one", "one\ntwo", ["lf-written 2"]],
    ["", "a\n", ["lf-written 1"]],
    // A change that ends at a line break, and one within a line.
    ["one\ntwo\n", "ONE\ntwo\n", ["lf-written 1"]],
    ["alpha\nbeta\ngamma\n", "alpha\nbeta2\ngamma\n", ["lf-written 2"]],
    // Lines taken away mark the gap, not the line after it; the diff takes "wo\nt".
    ["one\ntwo\nthree\n", "one\nthree\n", ["lf-written-gap 2"]],
    ["one\ntwo\n", "one\n", ["lf-written-gap 2"]],
    ["one\ntwo", "one", ["lf-written-gap-below 1"]],
    // A rewrapped paragraph keeps its count of lines, so it leaves no gap, though its
    // diff joins one line to the next and splits another.
    ["aaa\nbbb ccc\n", "aaa bbb\nccc\n", ["lf-written 1", "lf-written 2"]],
  ]) {
    const { editor, view } = editorOf(before);
    editor.follow(after);
    assert.equal(view.state.doc.toString(), after);
    assert.deepEqual(marked(view.state), marks, JSON.stringify([before, after]));
  }
});
