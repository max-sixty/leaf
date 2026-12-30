/* The walk of what the browser draws (`drawnElements`, shared/shadow-tree.js) asks an
   undrawn element that holds nothing only whether it is drawn, since asking its style
   makes the browser style it, and a large page holds thousands, such as each widget's
   `<style>`. */

import assert from "node:assert/strict";
import test from "node:test";
import { drawnElements } from "/runtime/shared/shadow-tree.js";

// What the walk asks of each element: whether it is drawn, and its style outside that
// question, which happy-dom answers by reading styles itself (dom.mjs).
function watchQuestions(t) {
  const drawn = new Map();
  const styled = new Map();
  const count = (map, element) => map.set(element, (map.get(element) ?? 0) + 1);
  let checking = false;
  const check = Element.prototype.checkVisibility;
  const read = window.getComputedStyle;
  Element.prototype.checkVisibility = function (options) {
    count(drawn, this);
    checking = true;
    try {
      return check.call(this, options);
    } finally {
      checking = false;
    }
  };
  window.getComputedStyle = (element, pseudo) => {
    if (!checking) count(styled, element);
    return read.call(window, element, pseudo);
  };
  t.after(() => {
    Element.prototype.checkVisibility = check;
    window.getComputedStyle = read;
  });
  return { drawn, styled };
}

test("a walk asks an undrawn element that holds nothing only whether it is drawn", (t) => {
  const root = document.createElement("div");
  // happy-dom computes no initial `content-visibility`, so the box states its own.
  root.style.contentVisibility = "visible";
  root.innerHTML =
    '<style>p { margin: 0 }</style><span style="display: none">Badge</span>' +
    '<div style="display: none"><p>Folded</p></div>' +
    '<div style="display: contents"><p>Words</p></div>';
  document.body.append(root);
  t.after(() => root.remove());
  const [sheet, badge, folded, contents] = root.children;
  const { drawn, styled } = watchQuestions(t);

  assert.deepEqual(drawnElements(root), [root, contents.firstElementChild]);
  assert.equal(styled.get(sheet), undefined);
  assert.equal(styled.get(badge), undefined);
  assert.equal(drawn.get(badge), 1);
  // An undrawn element that holds others is asked its style, since one under
  // `display: contents` draws what it holds, but nothing it holds is asked anything.
  assert.equal(styled.get(folded), 1);
  assert.equal(drawn.get(folded.firstElementChild), undefined);
});
