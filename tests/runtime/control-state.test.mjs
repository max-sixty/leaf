/* What a control holds of the user's edits, as another document reads it back and puts
   it back (base/document-inputs.js). An editable box takes its words back into the nodes
   Leaf's root drew in it, which the root goes on patching as revisions arrive, and its
   caret lands where it stood in those words. */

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

test("an editable box takes its words back into the nodes it drew", () => {
  const box = editableBox("<p>Notes</p><p>Two</p>");
  const drawn = [...box.children];
  inputs.putControlState(box, {
    markup: "<p>Notes for Monday</p><p>Two</p><p>Three</p>",
  });
  assert.equal(box.innerHTML, "<p>Notes for Monday</p><p>Two</p><p>Three</p>");
  assert.deepEqual([...box.children].slice(0, 2), drawn);
  box.remove();
});

test("a caret in an editable box lands where it stood in its words", () => {
  const box = editableBox("<p>Notes <b>for</b> Monday</p>");
  box.focus();
  inputs.putCaret(box, [7, 12, "backward"]);
  assert.deepEqual(inputs.readCaret(box), [7, 12, "backward"]);
  assert.equal(getSelection().toString(), "or Mo");
  box.remove();
});
