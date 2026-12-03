import "/runtime/stage-integration.js";
import assert from "node:assert/strict";
import test from "node:test";
import {
  SourcePairs,
  leadChildren,
  patchRetains,
  patchTree,
  setChildLists,
  setChildren,
  setRenderedChildren,
  tree,
} from "/runtime/dom/dom-children.js";
import { under } from "/runtime/lib/shadow-tree.js";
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

function patch(beforeMarkup, afterMarkup = beforeMarkup) {
  const main = (markup) => {
    const node = document.createElement("main");
    node.innerHTML = markup;
    return node;
  };
  const before = main(beforeMarkup);
  const after = main(afterMarkup);
  const live = before.cloneNode(true);
  document.body.replaceChildren(live);
  const pairs = new SourcePairs();
  const pair = (source, node) => {
    pairs.pair(source, node);
    [...source.childNodes].forEach((child, i) => pair(child, node.childNodes[i]));
  };
  pair(before, live);
  const rules = {
    pairs,
    contains: under,
    declared: (node) => node.localName === "test-owner",
    reaches: () => false,
    traversed: () => false,
    same: (held, wanted) => held.isEqualNode(wanted),
    sameValue: (held, wanted) => held === wanted,
    diffWork: Infinity,
    touched: () => {},
    generated: () => false,
    holder: tree,
  };
  return {
    live,
    after,
    rules,
    retains: (node) => patchRetains(before, after, node, rules),
    install: () => patchTree(before, after, rules),
  };
}

test("a revision writes the author's inline style and keeps the runtime's", () => {
  const { live, install } = patch(
    '<p style="color: red; margin: 0">Words</p><p style="margin: 0">More</p>' +
      '<p style="margin: 0">Last</p>',
    '<p style="color: blue">Words</p><p style="margin: 0; color: blue">More</p>' +
      "<p>Last</p>",
  );
  const [first, second, last] = live.querySelectorAll("p");
  first.style.setProperty("--lf-runtime", "1px");
  // A value a script wrote yields to one the author newly declares.
  second.style.setProperty("color", "green");
  install();
  assert.equal(first.style.getPropertyValue("color"), "blue");
  assert.equal(first.style.getPropertyValue("margin-top"), "");
  assert.equal(first.style.getPropertyValue("--lf-runtime"), "1px");
  assert.equal(second.style.getPropertyValue("color"), "blue");
  assert.equal(last.hasAttribute("style"), false);
});

test("runtime chrome outside the authored patch survives; detached fields do not", () => {
  const { retains } = patch("<p>Before</p>", "<p>After</p>");
  const editor = document.createElement("textarea");
  assert.equal(retains(editor), false);
  document.body.append(editor);
  assert.equal(retains(editor), true);
});

test("an authored editor moved outside main still belongs to the patch", () => {
  const { live, retains, install } = patch('<textarea id="note"></textarea>', "");
  const editor = live.querySelector("textarea");
  document.body.append(editor);
  assert.equal(retains(editor), false);
  install();
  assert.equal(editor.isConnected, false);
});

test("an unchanged authored editor moved outside main follows unrelated revisions", () => {
  const { live, retains, install } = patch(
    '<textarea id="note"></textarea><p>Before</p>',
    '<textarea id="note"></textarea><p>After</p>',
  );
  const editor = live.querySelector("textarea");
  document.body.append(editor);
  assert.equal(retains(editor), true);
  install();
  assert.equal(editor.isConnected, true);
  assert.equal(live.querySelector("p").textContent, "After");
});

// A moved element is laid out afresh, and Firefox then anchors its scrolling on
// whatever ends the viewport: once a revision that removed a section above a reader at
// the page's end had moved the two sections after it, everything they typed below
// lifted the page. The whitespace that stood after the section may move instead.
test("a revision removing a section moves none of the sections after it", () => {
  const { live, install } = patch(
    '<p id="a">A</p>\n\n<section id="gone">G</section>\n\n<section id="b">B</section>\n\n<section id="c">C</section>\n',
    '<p id="a">A</p>\n\n<section id="b">B</section>\n\n<section id="c">C</section>\n',
  );
  const nativeMove = Element.prototype.moveBefore;
  const moved = [];
  Element.prototype.moveBefore = function (node, before) {
    moved.push(node);
    return this.insertBefore(node, before);
  };
  try {
    install();
  } finally {
    Element.prototype.moveBefore = nativeMove;
  }
  assert.deepEqual(
    moved.filter((node) => node.nodeType === Node.ELEMENT_NODE),
    [],
  );
  assert.equal(
    live.innerHTML,
    '<p id="a">A</p>\n\n<section id="b">B</section>\n\n<section id="c">C</section>\n',
  );
});

test("both the logical and current physical source owners must retain a moved editor", () => {
  for (const removed of [null, "logical", "physical"]) {
    const field = '<textarea id="note"></textarea>';
    const outlet = '<div id="outlet"></div>';
    const { live, retains, install } = patch(
      `${outlet}${field}<p>Before</p>`,
      `${removed === "physical" ? "" : outlet}${removed === "logical" ? "" : field}<p>After</p>`,
    );
    const editor = live.querySelector("textarea");
    live.firstElementChild.append(editor);
    assert.equal(retains(editor), removed === null);
    install();
    assert.equal(editor.isConnected, removed === null);
  }
});

test("a generated editor in an unchanged authored container survives unrelated changes", () => {
  const { live, retains, install } = patch(
    '<div id="outlet"></div><p>Before</p>',
    '<div id="outlet"></div><p>After</p>',
  );
  const editor = document.createElement("textarea");
  editor.setAttribute("data-lf-runtime", "");
  editor.value = "Unsent reply";
  live.firstElementChild.append(editor);
  assert.equal(retains(editor), true);
  install();
  assert.equal(editor.isConnected, true);
  assert.equal(editor.value, "Unsent reply");
  assert.equal(live.querySelector("p").textContent, "After");
});

test("a generated editor directly under the patch root survives source sibling changes", () => {
  const { live, retains, install } = patch("<p>Before</p>", "<p>After</p>");
  const editor = document.createElement("textarea");
  live.append(editor);
  assert.equal(retains(editor), true);
  install();
  assert.equal(editor.isConnected, true);
  assert.equal(live.querySelector("p").textContent, "After");
});

test("a native shadow editor follows its containing owner's authored retention", () => {
  for (const changed of [false, true]) {
    const { live, retains } = patch(
      '<test-owner id="owner">Before</test-owner>',
      `<test-owner id="owner">${changed ? "After" : "Before"}</test-owner>`,
    );
    const root = live.firstElementChild.attachShadow({ mode: "open" });
    const editor = document.createElement("textarea");
    root.append(editor);
    assert.equal(retains(editor), !changed);
  }
});

test("a widget a revision keeps stands for the same live nodes inside it", () => {
  const { live, after, rules, install } = patch(
    '<test-owner id="o"><p>Kept words.</p></test-owner><p>Before</p>',
    '<test-owner id="o"><p>Kept words.</p></test-owner><p>After</p>',
  );
  const words = live.querySelector("test-owner p");
  // The controller moved its paragraph into a box of its own.
  const box = document.createElement("div");
  live.firstElementChild.append(box);
  box.append(words);
  install();
  const source = after.querySelector("test-owner p");
  assert.equal(rules.pairs.get(source), words);
  assert.equal(rules.pairs.get(source.firstChild), words.firstChild);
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

test("rendered markup redrawn keeps the nodes an edit leaves and its rewritten words' node", () => {
  const words = document.createElement("div");
  document.body.replaceChildren(words);
  /** @param {string} markup */
  const draw = (markup) => {
    const parsed = document.createElement("template");
    parsed.innerHTML = markup;
    setRenderedChildren(words, parsed.content.childNodes);
  };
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
  /** @param {string} markup */
  const draw = (markup) => {
    const parsed = document.createElement("template");
    parsed.innerHTML = markup;
    setRenderedChildren(words, parsed.content.childNodes, { bounded: true });
  };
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
