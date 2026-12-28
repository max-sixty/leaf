/* What a control is, apart from the element that draws it (`sameControl`): the one a
   press, a place or focus goes on with once a version has drawn it anew. */

import assert from "node:assert/strict";
import test from "node:test";
import "./boot.mjs";

import { sameControl } from "/runtime/readings/control-name.js";

/** @param {string} markup */
const draw = (markup) => {
  document.body.innerHTML = markup;
};
const at = () => document.querySelector(".at");
/** The control `.at` is in `before`, as `after` has it.
 *  @param {string} before @param {string} after */
const across = (before, after) => {
  draw(before);
  const now = sameControl(at());
  assert.equal(now(), at());
  draw(after);
  return now();
};
const press = '<button class="at" data-lf-command="row.open">';

test("a control drawn anew is the one with its id, or its key in its owner", () => {
  for (const [before, after] of [
    ['<p id="a" class="at"></p>', '<section><p id="a" class="at"></p></section>'],
    [
      '<div id="w"><i data-lf-carry="k" class="at"></i></div>',
      '<div id="w"><b><i data-lf-carry="k" class="at"></i></b></div>',
    ],
    [`<div id="w">${press}</div>`, `<section><div id="w">${press}</div></section>`],
    [
      '<div id="w"><p id="a" class="at" data-lf-command="copy"></p></div>',
      '<div id="w"><div id="x"><p id="a" class="at" data-lf-command="copy"></p></div></div>',
    ],
  ])
    assert.equal(across(before, after), at());
});

test("a control nothing names, or that shares its key, is another once drawn anew", () => {
  const other = '<button data-lf-command="row.open"></button>';
  for (const [before, after] of [
    ['<div id="w"><button class="at">', '<div id="w"><button class="at">'],
    ['<p id="a" class="at"></p>', '<p id="b" class="at"></p>'],
    ['<p id="a" class="at"></p>', '<div id="a" class="at"></div>'],
    [`<div id="w">${press}</button>${other}</div>`, `<div id="w">${other}</div>`],
    [`<div id="w">${press}</button></div>`, `<div id="w">${other}${other}</div>`],
  ])
    assert.equal(across(before, after), null);
});
