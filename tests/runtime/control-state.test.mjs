/* What a control holds of the user's edits, as another document reads it back and puts
   it back (base/document-inputs.js): an editable box's caret lands where it stood in the
   box's words, a box keeps its own words where it stands inside a part of another box
   that isn't editable, and a control without an id is found again by its place inside
   its nearest named owner. */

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

test("a box inside a part of another box that isn't editable holds its own words", () => {
  const outer = editableBox(
    '<p>Outer</p><section contenteditable="false"><div contenteditable="true">' +
      "<p>Inner</p></div></section>",
  );
  const inner = outer.querySelector("div");
  assert.deepEqual(inputs.controlState(inner), { markup: "<p>Inner</p>" });
  assert.deepEqual(
    inputs
      .controlsIn(outer.parentNode, null)
      .list.filter((node) => outer.contains(node)),
    [outer, inner],
  );
  outer.remove();
});

test("a control keeps its place among those its nearest named owner holds", () => {
  const page = document.createElement("main");
  page.innerHTML =
    '<form id="billing"><fieldset id="extra"><input name="address"></fieldset>' +
    '<input name="address"></form><form id="shipping"><input name="address"></form>';
  document.body.append(page);
  const controls = inputs.controlsIn(page, null);
  const [, billing, shipping] = controls.list;
  assert.deepEqual(controls.key(billing), {
    owner: "billing",
    at: ['input[name="address"]', 0],
    revision: null,
    name: "input",
  });
  // The forms trade places, the billing form loses its fieldset, and its field gains an
  // id of its own.
  page.innerHTML =
    '<form id="shipping"><input name="address"></form>' +
    '<form id="billing"><input id="street" name="address"></form>';
  const after = inputs.controlsIn(page, null);
  const byId = (id) => page.querySelector(`#${id}`);
  assert.equal(after.find(controls.key(billing), byId), after.list[1]);
  assert.equal(after.find(controls.key(shipping), byId), after.list[0]);
  page.remove();
});

test("a place names a control only in the revision it was read in", () => {
  const page = document.createElement("main");
  page.innerHTML = '<input name="purpose"><input id="fruit">';
  document.body.append(page);
  const read = inputs.controlsIn(page, 3);
  const [purpose, fruit] = read.list;
  const byId = (id) => page.querySelector(`#${id}`);
  assert.equal(inputs.controlsIn(page, 3).find(read.key(purpose), byId), purpose);
  assert.equal(inputs.controlsIn(page, 4).find(read.key(purpose), byId), null);
  // An id names its control in any revision.
  assert.equal(inputs.controlsIn(page, 4).find(read.key(fruit), byId), fruit);
  page.remove();
});

test("a box whose parent's `contenteditable` says `inherit` is a box of its own", () => {
  const page = document.createElement("main");
  page.innerHTML =
    '<div contenteditable="inherit"><div contenteditable="true"><p>Note</p></div></div>';
  document.body.append(page);
  const box = page.querySelector('[contenteditable="true"]');
  assert.deepEqual(inputs.controlsIn(page, null).list, [box]);
  page.remove();
});
