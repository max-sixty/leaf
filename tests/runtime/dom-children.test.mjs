import "/runtime/stage-integration.js";
import assert from "node:assert/strict";
import test from "node:test";
import {
  leadChildren,
  setChildLists,
  setChildren,
  setRenderedChildren,
} from "/runtime/dom/dom-children.js";
import { installMoveSelection } from "/runtime/dom/dom-move.js";
import { shadowStage } from "/runtime/dom/shadow-stage.js";
import { placesFailure, showFailure } from "/runtime/lib/failure.js";

test("failure replacement replaces children and supports native recovery", () => {
  const host = document.createElement("test-widget");
  const initial = document.createElement("p");
  initial.textContent = "Before failure";
  setChildren(host, [initial]);
  showFailure(host, new Error("first failure"));
  assert.equal(host.textContent, "<test-widget> failed: first failure");
  const native = document.createElement("p");
  native.textContent = "Recovered native reading";
  setChildren(host, [native]);
  assert.equal(host.textContent, "Recovered native reading");
  showFailure(host, new Error("second failure"));
  assert.equal(host.textContent, "<test-widget> failed: second failure");
});

test("repeating an identical failure leaves its box in place across every placement path", () => {
  // Default replacement path: keeps the same node until message, source, or children change.
  const host = document.createElement("test-widget");
  showFailure(host, new Error("same failure"));
  const first = host.firstElementChild;
  showFailure(host, new Error("same failure"));
  assert.equal(host.firstElementChild, first);
  showFailure(host, new Error("same failure"), "");
  assert.equal(host.firstElementChild, first);

  // Adding a sibling beside the box or changing source/message replaces children again.
  host.append(document.createElement("span"));
  showFailure(host, new Error("same failure"));
  const replacedAfterSibling = host.firstElementChild;
  assert.notEqual(replacedAfterSibling, first);
  assert.equal(host.childNodes.length, 1);

  showFailure(host, new Error("same failure"), "line 1");
  const withSource = host.firstElementChild;
  assert.notEqual(withSource, replacedAfterSibling);
  showFailure(host, new Error("same failure"), "line 1");
  assert.equal(host.firstElementChild, withSource);

  showFailure(host, new Error("different failure"), "line 1");
  assert.notEqual(host.firstElementChild, withSource);

  // Recovering and failing again with the same message places a fresh box.
  host.replaceChildren();
  showFailure(host, new Error("different failure"), "line 1");
  assert.equal(host.firstElementChild?.className, "lf-error");

  // Custom placer path: skips re-invoking the placer while its box stands in place,
  // and re-invokes on recovery, new message, or new placer registration.
  const placedHost = document.createElement("test-widget");
  let calls = 0;
  let active = null;
  placesFailure(placedHost, (box) => {
    calls += 1;
    active?.remove();
    active = box;
    placedHost.append(box);
    return true;
  });
  showFailure(placedHost, new Error("placed failure"));
  const placedBox = active;
  showFailure(placedHost, new Error("placed failure"));
  assert.equal(calls, 1);
  assert.equal(active, placedBox);

  active.remove();
  showFailure(placedHost, new Error("placed failure"));
  assert.equal(calls, 2);
  assert.notEqual(active, placedBox);

  let secondPlacerCalls = 0;
  placesFailure(placedHost, (box) => {
    secondPlacerCalls += 1;
    active?.remove();
    active = box;
    placedHost.append(box);
    return true;
  });
  showFailure(placedHost, new Error("placed failure"));
  assert.equal(secondPlacerCalls, 1);

  // A placer that does not attach the box to a parent is still called on repeats.
  const detachedHost = document.createElement("test-widget");
  let detachedCalls = 0;
  placesFailure(detachedHost, () => {
    detachedCalls += 1;
    return true;
  });
  showFailure(detachedHost, new Error("handled elsewhere"));
  showFailure(detachedHost, new Error("handled elsewhere"));
  assert.equal(detachedCalls, 2);

  // Shadow stage path: keeps the exact box and data-lf-failed until restaged.
  const stagedHost = document.createElement("test-widget");
  document.body.append(stagedHost);
  const view = document.createElement("p");
  shadowStage(stagedHost, [view]);
  showFailure(stagedHost, new Error("stage failure"));
  const stagedBox = stagedHost.shadowRoot.querySelector(".lf-error");
  assert.ok(stagedBox);
  assert.equal(stagedHost.hasAttribute("data-lf-failed"), true);
  showFailure(stagedHost, new Error("stage failure"));
  assert.equal(stagedHost.shadowRoot.querySelector(".lf-error"), stagedBox);
  assert.equal(stagedHost.hasAttribute("data-lf-failed"), true);
  shadowStage(stagedHost, [view]);
  showFailure(stagedHost, new Error("stage failure"));
  const secondStagedBox = stagedHost.shadowRoot.querySelector(".lf-error");
  assert.ok(secondStagedBox);
  assert.notEqual(secondStagedBox, stagedBox);
  stagedHost.remove();
});

test("an owner that registers its failure placer on every connection keeps one", () => {
  const host = document.createElement("test-widget");
  const asked = [];
  for (const connection of ["first", "second"])
    placesFailure(host, (box) => {
      asked.push(connection);
      host.append(box);
      return true;
    });
  showFailure(host, new Error("failed"));
  assert.deepEqual(asked, ["second"]);
});

test("a staged widget shows each failure in its stage and its next stage replaces it", () => {
  const host = document.createElement("test-widget");
  document.body.append(host);
  const view = document.createElement("p");
  view.textContent = "Good reading";
  shadowStage(host, [view]);
  const rendererSheet = new CSSStyleSheet();
  rendererSheet.replaceSync("p { color: red }");
  // An embedded renderer owns its sheet; restaging adds Leaf's apparatus without
  // losing the renderer's face or accumulating copies on later draws.
  host.shadowRoot.adoptedStyleSheets = [rendererSheet];
  for (const message of ["first failure", "second failure"]) {
    showFailure(host, new Error(message));
    const errors = host.shadowRoot.querySelectorAll(".lf-error");
    assert.deepEqual(
      [...errors].map((box) => box.textContent),
      [`<test-widget> failed: ${message}`],
    );
    assert.equal(view.isConnected, false);
    shadowStage(host, [view]);
    assert.equal(
      host.shadowRoot.adoptedStyleSheets.filter((sheet) => sheet === rendererSheet)
        .length,
      1,
    );
    assert.ok(host.shadowRoot.adoptedStyleSheets.length > 1);
    assert.equal(host.shadowRoot.adoptedStyleSheets[0], rendererSheet);
    assert.notEqual(host.shadowRoot.adoptedStyleSheets.at(-1), rendererSheet);
    assert.equal(host.shadowRoot.querySelectorAll("style[data-lf-gen]").length, 1);
    assert.equal(host.shadowRoot.querySelector(".lf-error"), null);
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

test("leading children that already stand as given are left alone, the selection unread", (t) => {
  const parent = document.createElement("div");
  const [a, b, tail] = ["a", "b", "tail"].map((id) => {
    const node = document.createElement("p");
    node.id = id;
    return node;
  });
  parent.append(a, b, tail);
  document.body.replaceChildren(parent);
  let holds = 0;
  installMoveSelection(() => {
    holds += 1;
    return null;
  });
  t.after(() => installMoveSelection(() => null));
  const watch = new MutationObserver(() => {});
  watch.observe(parent, { childList: true });
  leadChildren(parent, [a, b]);
  leadChildren(parent, []);
  assert.equal(holds, 0);
  assert.deepEqual(watch.takeRecords(), []);
  // A leading list that differs still reorders ahead of trailing siblings and holds selection.
  leadChildren(parent, [b, a]);
  assert.deepEqual([...parent.children], [b, a, tail]);
  assert.equal(holds, 1);
  watch.disconnect();
});

// Draws `markup` as `parent`'s children, as a message's rendered markup is drawn again
// (records/thread/messages.js).
function drawMarkup(
  /** @type {Element} */ parent,
  /** @type {string} */ markup,
  /** @type {{ bounded?: boolean }} */ options = {},
) {
  const parsed = document.createElement("template");
  parsed.innerHTML = markup;
  setRenderedChildren(parent, parsed.content.childNodes, options);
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
});

test("bounded rendered markup rewritten past the diff's bound is replaced", () => {
  // Completing a Markdown reference definition turns a reference in every paragraph
  // into a link. A diff over every paragraph costs the square of their number, so a
  // bounded caller's list past the bound is replaced, as `innerHTML` would replace it.
  const words = document.createElement("div");
  document.body.replaceChildren(words);
  const draw = (/** @type {string} */ markup) =>
    drawMarkup(words, markup, { bounded: true });
  const said = Array.from({ length: 2000 }, (_, at) => at);
  draw(said.map((at) => `<p>Paragraph ${at} says [reference].</p>`).join("\n"));
  const linked = said
    .map((at) => `<p>Paragraph ${at} says <a href="https://example.com">it</a>.</p>`)
    .join("\n");
  const before = words.firstElementChild;
  draw(linked);
  assert.equal(words.innerHTML, linked);
  assert.notEqual(words.firstElementChild, before);
});
