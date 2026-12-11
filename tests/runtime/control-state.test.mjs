/* What a control holds of the user's edits, as another document reads it back and puts
   it back (base/document-inputs.js): an editable box's caret lands where it stood in the
   box's words, and a box keeps its own words where it stands inside a part of another
   box that isn't editable. */

import assert from "node:assert/strict";
import test from "node:test";
import { inputs } from "/runtime/base/inputs.js";

const editableBox = (markup) => {
  const box = document.createElement("div");
  box.setAttribute("contenteditable", "true");
  box.innerHTML = markup;
  document.body.append(box);
  return box;
};

test("a caret in an editable box lands where it stood in its words", () => {
  const box = editableBox("<p>Notes <b>for</b> Monday</p>");
  box.focus();
  inputs.putCaret(box, [9, 14, "backward"]);
  assert.deepEqual(inputs.readCaret(box), [9, 14, "backward"]);
  assert.equal(getSelection().toString(), "or Mo");
  box.remove();
});

test("a caret at the start of a paragraph stays apart from the end of the one before", () => {
  const box = editableBox("<p>One</p><p>Two</p>");
  box.focus();
  const [one, two] = [...box.querySelectorAll("p")].map((p) => p.firstChild);
  for (const [node, offset] of [
    [one, 3],
    [two, 0],
  ]) {
    getSelection().collapse(node, offset);
    const caret = inputs.readCaret(box);
    getSelection().removeAllRanges();
    inputs.putCaret(box, caret);
    assert.equal(getSelection().anchorNode, node);
    assert.equal(getSelection().anchorOffset, offset);
  }
  box.remove();
});

test("a box inside a part of another box that isn't editable holds its own words", () => {
  const outer = editableBox(
    '<p>Outer</p><section contenteditable="false"><div contenteditable="true">' +
      "<p>Inner</p></div></section>",
  );
  const inner = outer.querySelector("div");
  assert.deepEqual(inputs.controlState(inner), { markup: "<p>Inner</p>" });
  assert.deepEqual(
    inputs.editables(outer.parentNode).filter((node) => outer.contains(node)),
    [outer, inner],
  );
  outer.remove();
});
