/* A placement reads the page selection to hold it (dom/native-selection.js,
   `holdSelection`), except where an earlier read found none in the script running now,
   since in Chromium each such read lays the page out. A later run of script reads
   again, and so does a placement after Leaf's own write. */
import assert from "node:assert/strict";
import test from "node:test";
import { holdSelection, selectEnds } from "/runtime/dom/native-selection.js";

// The script running now ends, and its microtasks run.
const runEnds = () => new Promise((resolve) => setTimeout(resolve, 0));

// A connected paragraph with no selection on the page, and the count of the selection
// reads placements make from here.
async function page(t) {
  const node = document.createElement("p");
  node.textContent = "Words a reader selects";
  document.body.replaceChildren(node);
  getSelection().removeAllRanges();
  await runEnds();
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

test("placements read the selection once in a run of script that finds none", async (t) => {
  const { node, counted } = await page(t);
  for (let widget = 0; widget < 3; widget++) assert.equal(holdSelection([node]), null);
  assert.equal(counted.reads, 1);
  await runEnds();
  holdSelection([node]);
  assert.equal(counted.reads, 2);
});

test("words selected after a run that found none are held in the next", async (t) => {
  const { node, text } = await page(t);
  assert.equal(holdSelection([node]), null);
  await runEnds();
  // This selection stands for an input's default action, which runs between runs of
  // script.
  getSelection().setBaseAndExtent(text, 0, text, 5);
  assert.equal(typeof holdSelection([node]), "function");
});

test("words selected inside an open shadow tree are put back when its host moves", async (t) => {
  const { node } = await page(t);
  const host = document.createElement("div");
  host.attachShadow({ mode: "open" }).innerHTML = "<p>Words inside a shadow tree</p>";
  node.append(host);
  const text = /** @type {Text} */ (host.shadowRoot.querySelector("p").firstChild);
  await runEnds();
  getSelection().setBaseAndExtent(text, 6, text, 12);
  const restore = holdSelection([host]);
  assert.equal(typeof restore, "function");
  // Chromium drops a selection inside a host's shadow tree as the host moves.
  getSelection().removeAllRanges();
  document.body.append(host);
  restore();
  const [range] = getSelection().getComposedRanges({ shadowRoots: [host.shadowRoot] });
  assert.deepEqual(
    [range.startContainer, range.startOffset, range.endContainer, range.endOffset],
    [text, 6, text, 12],
  );
});

test("a caret inside a closed shadow tree is left to its element as it moves", async (t) => {
  const { node } = await page(t);
  const host = document.createElement("div");
  const root = host.attachShadow({ mode: "closed" });
  root.innerHTML = "<p>Words in an editor</p>";
  node.append(host);
  const text = /** @type {Text} */ (root.querySelector("p").firstChild);
  await runEnds();
  getSelection().setBaseAndExtent(text, 3, text, 3);
  assert.equal(holdSelection([node]), null);
});

test("words Leaf selects are held in the same run of script", async (t) => {
  const { node, text } = await page(t);
  assert.equal(holdSelection([node]), null);
  selectEnds([text, 0], [text, 5]);
  assert.equal(typeof holdSelection([node]), "function");
});
