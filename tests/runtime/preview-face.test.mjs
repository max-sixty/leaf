/* What the preview's face draws of a reading and of the fit its owner gives it
   (annotations/preview-face.js): its blocks in order, each held as the fit says, and
   each word as its kind says. Where the face stands and how much of it a room holds
   are the owner's, measured in a browser (tests/browser/controls/test_previews.py). */
import assert from "node:assert/strict";
import test from "node:test";
import { Locator, Scene } from "@effect/ui/testing";
import { Effect } from "/vendor/effect-ui.js";
import { PreviewFace, whole } from "/runtime/annotations/preview-face.js";
import { Adopt } from "/runtime/readings/effect-root.js";
import { leafSays } from "/runtime/base/voice.js";

const listed = {
  name: "3 threads",
  keys: [["g", "t"]],
  detail: [],
  list: {
    items: ["One · Your turn", "Two · Agent's turn", "Three · Resolved"],
    more: (/** @type {number} */ count) => `and ${count} more`,
  },
};

// Each block the face draws, in order, as its class, its words and the marks a fit
// gives it: hidden, clamped to some lines, or cut.
/** @param {Locator.Node} root */
const blocks = (root) =>
  Locator.all(root, Locator.attr("class", /^lf-preview-(name|detail|more)/)).map(
    (block) => {
      const words = Locator.query(block, Locator.className("lf-preview-word")) ?? block;
      return [
        block.attrs?.class?.replace(/lf-preview-/g, ""),
        Locator.textOf(words),
        /visibility:\s*hidden/.test(block.attrs?.style ?? "") ? "hidden" : "shown",
        words.attrs?.["data-lf-clamp"] !== undefined
          ? (/--lf-preview-lines:\s*(\d+)/.exec(words.attrs?.style ?? "")?.[1] ?? "?")
          : null,
        words.attrs?.["data-lf-cut"] !== undefined,
      ];
    },
  );

// What `read` returns of the scene of the face drawing `reading` held by `fit`.
/** @template T @param {object} reading @param {object} fit
 * @param {(s: any) => T} read @returns {T} */
const drawn = (reading, fit, read = (s) => s.root) =>
  Effect.gen(function* () {
    return read(yield* Scene.make(PreviewFace, { reading, fit }));
  }).pipe(Effect.scoped, Effect.runSync);

test("a reading drawn whole keeps every block, its count saying the most it can", () => {
  const [root, keys] = drawn(listed, whole(listed), (s) => [
    s.root,
    s.get(Locator.className("lf-preview-keys")),
  ]);
  assert.deepEqual(blocks(root), [
    ["name", "3 threads", "shown", null, false],
    ["detail item", "One · Your turn", "shown", null, false],
    ["detail item", "Two · Agent's turn", "shown", null, false],
    ["detail item", "Three · Resolved", "shown", null, false],
    ["more", "and 3 more", "shown", null, false],
  ]);
  // Each press is one chip group, named by its keys, beside the name's words.
  assert.equal(keys.attrs?.["aria-label"], "g then t");
});

test("a fit hides the blocks past those it keeps and says how many it hid", () => {
  const fit = { kept: 2, clamp: null, cut: null, more: "and 2 more", counts: true };
  assert.deepEqual(blocks(drawn(listed, fit)), [
    ["name", "3 threads", "shown", null, false],
    ["detail item", "One · Your turn", "shown", null, false],
    ["detail item", "Two · Agent's turn", "hidden", null, false],
    ["detail item", "Three · Resolved", "hidden", null, false],
    ["more", "and 2 more", "shown", null, false],
  ]);
});

test("a fit clamps the block the room ends in, a name by its words, and cuts the last", () => {
  const read = { name: "A name", keys: [], detail: ["First", "Second"], list: null };
  const clamped = { kept: 1, clamp: { at: 0, lines: 2 }, cut: null, more: null };
  assert.deepEqual(blocks(drawn(read, { ...clamped, counts: true })), [
    ["name", "A name", "shown", "2", false],
    ["detail", "First", "hidden", null, false],
    ["detail", "Second", "hidden", null, false],
  ]);
  const cut = { kept: 2, clamp: { at: 1, lines: 1 }, cut: 1, more: null };
  assert.deepEqual(blocks(drawn(read, { ...cut, counts: true })), [
    ["name", "A name", "shown", null, false],
    ["detail", "First", "shown", "1", true],
    ["detail", "Second", "hidden", null, false],
  ]);
});

test("each word draws as its kind says, and a node the declarer gives stands in place", () => {
  const node = document.createElement("b");
  const read = {
    name: null,
    keys: [],
    detail: [
      ["Said by ", leafSays("Leaf"), [" and ", "nested"]],
      (/** @type {import("@effect/ui/html").Html.H<never>} */ h) =>
        h.span.attr("data-lf-turn", "user").children("Your turn"),
      node,
    ],
    list: null,
  };
  const [said, turn, adopted] = drawn(read, whole(read), (s) =>
    // The node is the declarer's, which the face moves into a box of its own.
    s.expectMount(Adopt({ nodes: [node] })).all(Locator.className("lf-preview-detail")),
  );
  assert.equal(Locator.textOf(said), "Said by Leaf and nested");
  assert.equal(
    Locator.get(said, Locator.attr("data-lf-voice", "leaf")).children?.[0]?.text,
    "Leaf",
  );
  assert.equal(Locator.get(turn, Locator.attr("data-lf-turn", "user")).tag, "span");
  assert.equal(adopted?.tag, "span");
});

// A package's declaration is its own, and what it throws is reported where its author
// sees it, so the face draws the rest rather than ending for every preview after.
test("a word of no kind and a count that throws draw nothing, and the rest draws", async () => {
  const reported = [];
  const report = globalThis.reportError;
  globalThis.reportError = (error) => reported.push(String(error));
  try {
    const read = {
      name: "Counted",
      keys: [],
      detail: [{ strings: ["a Lit template"] }, "Still drawn"],
      list: {
        items: ["One"],
        more: () => {
          throw new Error("no count");
        },
      },
    };
    assert.deepEqual(blocks(drawn(read, whole(read))), [
      ["name", "Counted", "shown", null, false],
      ["detail", "", "shown", null, false],
      ["detail", "Still drawn", "shown", null, false],
      ["detail item", "One", "shown", null, false],
      ["more", "", "shown", null, false],
    ]);
    await Promise.resolve();
    assert.equal(reported.length, 2, reported.join("\n"));
  } finally {
    globalThis.reportError = report;
  }
});
