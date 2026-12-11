/* What a control holds of the user's edits, as another document reads it back and puts
   it back (base/document-inputs.js): an editable box's caret lands where it stood in the
   box's words, a box keeps its own words where it stands inside a part of another box
   that isn't editable, a control is found again by what the page declares of it, and a
   state goes back only where its control keeps it and a box's author wrote the same. */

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

const pageOf = (markup) => {
  const page = document.createElement("main");
  page.innerHTML = markup;
  document.body.append(page);
  return page;
};

test("a caret in an editable box lands where it stood in its words", () => {
  const box = editableBox("<p>Notes <b>for</b> Monday</p>");
  box.focus();
  inputs.putCaret(box, [9, 15, "backward"]);
  assert.deepEqual(inputs.readCaret(box), [9, 15, "backward"]);
  assert.equal(getSelection().toString(), "or Mo");
  box.remove();
});

test("a caret on either side of an element's edge comes back on that side", () => {
  const box = editableBox(
    '<p>One</p><p>Two <span contenteditable="false">@Ada</span>three</p>',
  );
  box.focus();
  const [first, second] = box.querySelectorAll("p");
  const [one, two, ada, three] = [
    first.firstChild,
    second.firstChild,
    second.querySelector("span").firstChild,
    second.lastChild,
  ];
  for (const [node, offset] of [
    [one, 3],
    [two, 0],
    [ada, 4],
    [three, 0],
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

test("a caret in a box counts nothing Leaf placed in it", () => {
  const box = editableBox("<p>One</p>");
  box.focus();
  const words = box.querySelector("p").firstChild;
  getSelection().collapse(words, 2);
  const caret = inputs.readCaret(box);
  const notice = document.createElement("p");
  notice.setAttribute("data-lf-runtime", "");
  notice.textContent = "Leaf couldn't start.";
  box.prepend(notice);
  getSelection().collapse(words, 2);
  assert.deepEqual(inputs.readCaret(box), caret);
  getSelection().removeAllRanges();
  inputs.putCaret(box, caret);
  assert.equal(getSelection().anchorNode, words);
  assert.equal(getSelection().anchorOffset, 2);
  box.remove();
});

test("a box inside a part of another box that isn't editable holds its own words", () => {
  const outer = editableBox(
    '<p>Outer</p><section contenteditable="false"><div contenteditable="true">' +
      "<p>Inner</p></div></section>",
  );
  const inner = outer.querySelector("div");
  assert.deepEqual(
    inputs.controlsIn(outer.parentNode).list.filter((node) => outer.contains(node)),
    [outer, inner],
  );
  outer.remove();
});

test("a box whose parent's `contenteditable` says `inherit` is a box of its own", () => {
  const page = pageOf(
    '<div contenteditable="inherit"><div contenteditable="true"><p>Note</p></div></div>',
  );
  const box = page.querySelector('[contenteditable="true"]');
  assert.deepEqual(inputs.controlsIn(page).list, [box]);
  page.remove();
});

test("a control is named by its id, or by a name nothing else in its named owner shares", () => {
  const page = pageOf(
    '<form id="billing"><fieldset><input name="address"></fieldset></form>' +
      '<form id="shipping"><input name="address"></form>' +
      '<input id="town" name="where"><input name="traveller"><input name="traveller">' +
      '<input id="original" name="passenger"><input name="passenger">' +
      '<input type="radio" name="plan" value="team"><input type="radio" name="plan" value="scale">',
  );
  const controls = inputs.controlsIn(page);
  assert.deepEqual(
    controls.list.map((node) => controls.key(node)),
    [
      { owner: "billing", field: "address", name: "input" },
      { owner: "shipping", field: "address", name: "input" },
      { id: "town", name: "input" },
      // Two fields of one name, as a script adds beside the one the author wrote: neither
      // is named alone.
      null,
      null,
      // A field with an id is named by it, and its name still names neither field.
      { id: "original", name: "input" },
      null,
      { field: "plan", value: "team", name: "input" },
      { field: "plan", value: "scale", name: "input" },
    ],
  );
  const [billing, shipping] = controls.list;
  // The forms trade places, and the billing form loses its fieldset.
  page.innerHTML =
    '<form id="shipping"><input name="address"></form>' +
    '<form id="billing"><input name="address"></form>';
  const after = inputs.controlsIn(page);
  assert.equal(after.find(controls.key(billing)), after.list[1]);
  assert.equal(after.find(controls.key(shipping)), after.list[0]);
  assert.equal(after.find({ field: "passenger", name: "input" }), null);
  page.remove();
});

test("a field's state is the user's where it differs from the author's; a box's where they changed it", () => {
  const markup =
    '<input id="count" value="10"><input id="who">' +
    '<div id="note" contenteditable="true"><p>Monday</p></div>';
  const authored = inputs.controlsIn(pageOf(markup));
  const page = pageOf(markup);
  // A page's script writes both, as a button that steps a count and a drawing that
  // marks a box's words do.
  page.querySelector("#count").value = "11";
  page.querySelector("#note p").setAttribute("data-lf-external", "");
  const captured = inputs.captureControls(inputs.controlsIn(page), authored, null);
  assert.deepEqual(
    captured.map(([, record]) => record),
    [{ id: "count", name: "input", state: { value: "11" } }],
  );
});

test("a state goes back only where its control keeps it", () => {
  const page = pageOf('<input id="who" type="checkbox"><input name="note">');
  const read = () => inputs.controlsIn(page);
  const kept = { field: "note", name: "input", state: { value: "words" } };
  const unkept = { id: "who", name: "input", state: { value: "user words" } };
  const nameless = { state: { value: "Ada" }, label: "Extra traveller" };
  assert.deepEqual(inputs.putBack([unkept, kept, nameless], read, read()).unplaced, [
    unkept,
    nameless,
  ]);
  assert.equal(page.querySelector('[name="note"]').value, "words");
  page.remove();
});

test("words that go nowhere read as they stood: a field's whole, a box's line by line", () => {
  const code = { state: { value: "    return 42\n" }, label: "Code" };
  const note = {
    state: {
      markup:
        "<p><a>Original link</a></p><p>red<br>oaks</p>" +
        "<ul><li>one</li><li>two</li></ul><p>on <b>Monday</b></p>",
    },
  };
  assert.equal(
    inputs.wordsOf([code, note]),
    "Code:     return 42\n\n\nOriginal link\nred\noaks\none\ntwo\non Monday",
  );
});

test("a box's words go back only where its author wrote what they were written over", () => {
  const page = pageOf('<div id="note" contenteditable="true"><p>👎</p></div>');
  const read = () => inputs.controlsIn(page);
  const record = (wrote) => ({
    id: "note",
    name: "div",
    state: { markup: "<p>👍 yes</p>" },
    wrote,
  });
  const rewritten = record("<p>👍</p>");
  assert.deepEqual(inputs.putBack([rewritten], read, read()).unplaced, [rewritten]);
  assert.equal(page.querySelector("#note").innerHTML, "<p>👎</p>");
  assert.deepEqual(inputs.putBack([record("<p>👎</p>")], read, read()).unplaced, []);
  assert.equal(page.querySelector("#note").innerHTML, "<p>👍 yes</p>");
  page.remove();
});
