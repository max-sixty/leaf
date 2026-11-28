/* Prototype probe (not for main as it stands): where a revision that edits a kept
   widget's members puts them relative to the box defineWidget draws in. A revision
   places the authored members after the runtime's leading nodes
   (dom/dom-children.js, `order`), so a box that stands first stays first, and one that
   stands last ends up between the old members and one the revision adds at the end. */
import "/runtime/stage-integration.js";
import assert from "node:assert/strict";
import test from "node:test";
import { SourcePairs, patchTree } from "/runtime/dom/dom-children.js";
import { under } from "/runtime/lib/shadow-tree.js";

const main = (markup) => {
  const node = document.createElement("main");
  node.innerHTML = markup;
  return node;
};

/** @param {"first" | "last"} at @param {string} beforeMembers @param {string} afterMembers */
function revise(at, beforeMembers, afterMembers) {
  const before = main(`<test-owner id="o">${beforeMembers}</test-owner>`);
  const after = main(`<test-owner id="o">${afterMembers}</test-owner>`);
  const live = before.cloneNode(true);
  document.body.replaceChildren(live);
  const pairs = new SourcePairs();
  const pair = (source, node) => {
    pairs.pair(source, node);
    [...source.childNodes].forEach((child, i) => pair(child, node.childNodes[i]));
  };
  pair(before, live);
  const owner = live.querySelector("test-owner");
  const box = document.createElement("div");
  box.setAttribute("data-lf-gen", "1");
  if (at === "first") owner.prepend(box);
  else owner.append(box);
  patchTree(before, after, {
    pairs,
    contains: under,
    declared: (node) => node.localName === "test-owner",
    reaches: () => true,
    traversed: () => false,
    same: (held, wanted) => held.isEqualNode(wanted),
    sameValue: (held, wanted) => held === wanted,
    diffWork: Infinity,
    touched: () => {},
    generated: (node) => node instanceof Element && node.hasAttribute("data-lf-gen"),
    arrive: (node) => document.importNode(node, true),
  });
  return [...owner.children].map((child) => child.id || "box");
}

const two = '<p id="a">A</p><p id="b">B</p>';

test("a revision's member patch keeps a leading box first", () => {
  assert.deepEqual(revise("first", two, two + '<p id="c">C</p>'), ["box", "a", "b", "c"]);
  assert.deepEqual(revise("first", two, '<p id="z">Z</p>' + two), ["box", "z", "a", "b"]);
  assert.deepEqual(revise("first", two, '<p id="b">B</p><p id="a">A</p>'), [
    "box",
    "b",
    "a",
  ]);
});

test("a revision's member patch leaves a trailing box among the members", () => {
  assert.deepEqual(revise("last", two, two + '<p id="c">C</p>'), ["a", "b", "box", "c"]);
});
