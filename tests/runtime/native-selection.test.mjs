/* When a placement reads the page selection to hold it (dom/native-selection.js,
   `holdSelection`). It reads only while the page may hold one, since in Chromium a read
   where the page holds none lays the page out. It always reads once an input has made
   a selection, even before that selection's `selectionchange` arrives. */
import assert from "node:assert/strict";
import test from "node:test";
import { holdSelection, selectEnds } from "/runtime/dom/native-selection.js";

const task = () => new Promise((resolve) => setTimeout(resolve, 0));

// A connected paragraph, and the count of the selection reads placements make.
function page(t) {
  const node = document.createElement("p");
  node.textContent = "Words a reader selects";
  document.body.replaceChildren(node);
  const read = globalThis.getSelection;
  const counted = { reads: 0 };
  globalThis.getSelection = () => {
    counted.reads += 1;
    return read.call(window);
  };
  t.after(() => {
    globalThis.getSelection = read;
    getSelection()?.removeAllRanges();
  });
  return { node, text: /** @type {Text} */ (node.firstChild), counted };
}

// The page holds no selection, and a placement has read as much since the last input.
async function nothingSelected(node) {
  getSelection().removeAllRanges();
  await task();
  holdSelection([node]);
}

// Every engine tells of a new selection in a task after the one that made it; happy-dom
// tells at once, so `make` runs with that word held back.
function untold(make) {
  const withhold = (event) => event.stopImmediatePropagation();
  document.addEventListener("selectionchange", withhold, { capture: true });
  try {
    make();
  } finally {
    document.removeEventListener("selectionchange", withhold, { capture: true });
  }
}

test("a placement reads the selection only while the page may hold one", async (t) => {
  const { node, counted } = page(t);
  await nothingSelected(node);
  counted.reads = 0;
  assert.equal(holdSelection([node]), null);
  assert.equal(counted.reads, 0);
  // A press may make one once its handlers have run, so its task's placements read,
  // and the first placement after it reads once more before the reads stop.
  window.dispatchEvent(new Event("pointerdown"));
  holdSelection([node]);
  holdSelection([node]);
  assert.equal(counted.reads, 2);
  await task();
  holdSelection([node]);
  holdSelection([node]);
  assert.equal(counted.reads, 3);
  // A script's selection is heard at its selectionchange.
  document.dispatchEvent(new Event("selectionchange"));
  holdSelection([node]);
  assert.equal(counted.reads, 4);
});

for (const [input, route] of [
  ["pointerdown", "a press"],
  ["keydown", "a key"],
  ["selectstart", "a long press"],
])
  test(`words ${route} selects are held before selectionchange tells of them`, async (t) => {
    const { node, text } = page(t);
    await nothingSelected(node);
    window.dispatchEvent(new Event(input));
    // The input's handlers place nodes before it has selected anything.
    assert.equal(holdSelection([node]), null);
    // Its default action selects, and a task the input posted runs before the
    // selection's selectionchange.
    untold(() => getSelection().setBaseAndExtent(text, 0, text, 5));
    await task();
    assert.equal(typeof holdSelection([node]), "function");
  });

test("words Leaf selects are held before selectionchange tells of them", async (t) => {
  const { node, text } = page(t);
  await nothingSelected(node);
  untold(() => selectEnds([text, 0], [text, 5]));
  assert.equal(typeof holdSelection([node]), "function");
});
