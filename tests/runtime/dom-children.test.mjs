import assert from "node:assert/strict";
import test from "node:test";
import { useBoot } from "./boot.mjs";
import {
  setChildLists,
  setChildren,
  setRenderedChildren,
} from "/runtime/dom/dom-children.js";
import { installMoveSelection } from "/runtime/dom/dom-move.js";
import { mountShadowRoot } from "/runtime/shadow-root.js";

useBoot();

test("staging again keeps the renderer's sheets and dresses the stage once", () => {
  const host = document.createElement("test-widget");
  document.body.append(host);
  const view = document.createElement("p");
  view.textContent = "Good reading";
  mountShadowRoot(host, [view]);
  const rendererSheet = new CSSStyleSheet();
  rendererSheet.replaceSync("p { color: red }");
  // An embedded renderer owns its sheet; restaging adds Leaf's apparatus without
  // losing the renderer's face or accumulating copies on later draws.
  host.shadowRoot.adoptedStyleSheets = [rendererSheet];
  for (const words of ["first box", "second box"]) {
    const box = document.createElement("p");
    box.textContent = words;
    mountShadowRoot(host, [box]);
    assert.equal(box.isConnected, true);
    assert.equal(view.isConnected, false);
    mountShadowRoot(host, [view]);
    assert.equal(
      host.shadowRoot.adoptedStyleSheets.filter((sheet) => sheet === rendererSheet)
        .length,
      1,
    );
    assert.ok(host.shadowRoot.adoptedStyleSheets.length > 1);
    assert.equal(host.shadowRoot.adoptedStyleSheets[0], rendererSheet);
    assert.notEqual(host.shadowRoot.adoptedStyleSheets.at(-1), rendererSheet);
    assert.equal(host.shadowRoot.querySelectorAll("style[data-lf-gen]").length, 1);
    assert.equal(host.shadowRoot.querySelectorAll("p").length, 1);
    assert.equal(view.isConnected, true);
  }
  host.remove();
});

test("child reordering works without moveBefore and accepts new nodes", () => {
  const nativeMove = Element.prototype.moveBefore;
  Element.prototype.moveBefore = undefined;
  try {
    const parent = document.createElement("div");
    const a = document.createElement("input");
    const b = document.createElement("input");
    parent.append(a, b);
    setChildren(parent, [b, a]);
    assert.deepEqual([...parent.children], [b, a]);
    const c = document.createElement("input");
    setChildren(parent, [c, a, b]);
    assert.deepEqual([...parent.children], [c, a, b]);
  } finally {
    Element.prototype.moveBefore = nativeMove;
  }
});

// happy-dom has no moveBefore, the browser's move that keeps a node's native state, so
// this one records each node it moves. A node removed first, by a list it left before
// the list it joins placed it, arrives from a detached tree and cannot take it.
test("a node changing lists moves straight across, keeping its native state", () => {
  const nativeMove = Element.prototype.moveBefore;
  const kept = [];
  Element.prototype.moveBefore = function (node, before) {
    kept.push(node);
    return this.insertBefore(node, before);
  };
  try {
    const row = document.createElement("div");
    const menu = document.createElement("div");
    // The field's old group leaves the lists as the field moves to the menu.
    const group = document.createElement("section");
    const field = document.createElement("input");
    const other = document.createElement("input");
    group.append(field);
    row.append(group, other);
    document.body.replaceChildren(row, menu);
    setChildLists([
      [row, [other]],
      [menu, [field]],
    ]);
    assert.deepEqual([...row.childNodes], [other]);
    assert.deepEqual([...menu.childNodes], [field]);
    assert.deepEqual(kept, [field]);
    setChildLists([
      [row, [field, other]],
      [menu, []],
    ]);
    assert.deepEqual([...row.childNodes], [field, other]);
    assert.deepEqual(kept, [field, field]);
  } finally {
    Element.prototype.moveBefore = nativeMove;
  }
});

test("a reorder moves only the nodes that left the run in place", () => {
  const nativeMove = Element.prototype.moveBefore;
  const moved = [];
  Element.prototype.moveBefore = function (node, before) {
    moved.push(node);
    return this.insertBefore(node, before);
  };
  try {
    const parent = document.createElement("div");
    const [a, b, c, d] = ["a", "b", "c", "d"].map((id) => {
      const node = document.createElement("p");
      node.id = id;
      return node;
    });
    parent.append(a, b, c, d);
    document.body.replaceChildren(parent);
    setChildren(parent, [b, c, d, a]);
    assert.deepEqual([...parent.children], [b, c, d, a]);
    assert.deepEqual(moved, [a]);
  } finally {
    Element.prototype.moveBefore = nativeMove;
  }
});

test("lists that already stand as given are left alone, the selection unread", (t) => {
  const parent = document.createElement("div");
  const [a, b] = ["a", "b"].map((id) => {
    const node = document.createElement("p");
    node.id = id;
    return node;
  });
  parent.append(a, b);
  document.body.replaceChildren(parent);
  // The selection's holder, as Leaf installs it at boot (dom/native-selection.js),
  // whose read lays out the page in Chromium.
  let holds = 0;
  installMoveSelection(() => {
    holds += 1;
    return null;
  });
  t.after(() => installMoveSelection(() => null));
  const watch = new MutationObserver(() => {});
  watch.observe(parent, { childList: true });
  setChildren(parent, [a, b]);
  assert.equal(holds, 0);
  assert.deepEqual(watch.takeRecords(), []);
  // A list that differs is placed as before, holding the selection across a move.
  setChildren(parent, [b, a]);
  assert.deepEqual([...parent.children], [b, a]);
  assert.equal(holds, 1);
  setChildren(parent, [b]);
  assert.deepEqual([...parent.children], [b]);
  watch.disconnect();
});

// Draws `markup` as `parent`'s children, as a message's rendered markup is drawn again
// (records/thread/messages.js).
function drawMarkup(/** @type {Element} */ parent, /** @type {string} */ markup) {
  const parsed = document.createElement("template");
  parsed.innerHTML = markup;
  setRenderedChildren(parent, parsed.content.childNodes);
}

// A moved element is laid out afresh, and Firefox then anchors its scrolling on
// whatever ends the viewport: once a redraw that removed a section above a reader at
// the end had moved the two sections after it, everything they typed below lifted the
// page. The whitespace that stood after the section may move instead.
test("a redraw removing a section moves none of the sections after it", () => {
  const words = document.createElement("div");
  document.body.replaceChildren(words);
  drawMarkup(
    words,
    '<p id="a">A</p>\n\n<section id="gone">G</section>\n\n<section id="b">B</section>\n\n<section id="c">C</section>\n',
  );
  const nativeMove = Element.prototype.moveBefore;
  const moved = [];
  Element.prototype.moveBefore = function (node, before) {
    moved.push(node);
    return this.insertBefore(node, before);
  };
  const after =
    '<p id="a">A</p>\n\n<section id="b">B</section>\n\n<section id="c">C</section>\n';
  try {
    drawMarkup(words, after);
  } finally {
    Element.prototype.moveBefore = nativeMove;
  }
  assert.deepEqual(
    moved.filter((node) => node.nodeType === Node.ELEMENT_NODE),
    [],
  );
  assert.equal(words.innerHTML, after);
});

test("a link drawn into a sentence moves none of the words around it", () => {
  const words = document.createElement("div");
  document.body.replaceChildren(words);
  drawMarkup(words, "See <b>this</b> now.");
  const nodes = [...words.childNodes];
  const nativeMove = Element.prototype.moveBefore;
  const moved = [];
  Element.prototype.moveBefore = function (node, before) {
    moved.push(node);
    return this.insertBefore(node, before);
  };
  try {
    drawMarkup(words, 'See <a href="/a">A</a><b>this</b> now.');
  } finally {
    Element.prototype.moveBefore = nativeMove;
  }
  assert.deepEqual(moved, []);
  assert.deepEqual(
    [...words.childNodes].filter((node) => nodes.includes(node)),
    nodes,
  );
});

test("rendered markup redrawn keeps the nodes an edit leaves and its rewritten words' node", () => {
  const words = document.createElement("div");
  document.body.replaceChildren(words);
  const draw = (/** @type {string} */ markup) => drawMarkup(words, markup);
  draw("<p>First.</p>\n<p>Second, being read.</p>\n<p>Third.</p>");
  const [first, second, third] = words.children;
  // An edit grows the first paragraph: the browser's scroll anchor in the second, and
  // a selection in the third, stand in nodes the redraw keeps, and the first keeps its
  // node with its words rewritten.
  const grown = "<p>First, grown.</p>\n<p>Second, being read.</p>\n<p>Third.</p>";
  draw(grown);
  assert.equal(words.innerHTML, grown);
  assert.deepEqual([...words.children], [first, second, third]);
  // A paragraph that goes takes only itself.
  draw("<p>First, grown.</p>\n<p>Third.</p>");
  assert.deepEqual([...words.children], [first, third]);
  // A link keeps its node as the words around it change, and is another one once it
  // leads elsewhere, so a press on a focused link never follows a new address.
  draw('<p>See <a href="/b">Guide</a>.</p>');
  const link = words.querySelector("a");
  draw('<p>Now see <a href="/b">Guide</a>.</p>');
  assert.equal(words.querySelector("a"), link);
  draw('<p>Now see <a href="/c">Guide</a>.</p>');
  assert.notEqual(words.querySelector("a"), link);
});

test("rendered markup whose every paragraph changed keeps each paragraph by its place", () => {
  // Completing a Markdown reference definition turns a reference in every paragraph
  // into a link. Pairing the paragraphs costs the square of how many changed, so past a
  // bound they pair by place alone.
  const words = document.createElement("div");
  document.body.replaceChildren(words);
  const said = Array.from({ length: 600 }, (_, at) => at);
  drawMarkup(
    words,
    said.map((at) => `<p>Paragraph ${at} says [reference].</p>`).join("\n"),
  );
  const linked = said
    .map((at) => `<p>Paragraph ${at} says <a href="https://example.com">it</a>.</p>`)
    .join("\n");
  const before = [...words.children];
  drawMarkup(words, linked);
  assert.equal(words.innerHTML, linked);
  assert.deepEqual([...words.children], before);
});
