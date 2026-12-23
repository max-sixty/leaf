/* Where a line of code may wrap inside a word (`codePieces`): a word too long for a
   phone's row breaks between the parts of its names, and any other stays whole. */

import assert from "node:assert/strict";
import test from "node:test";
import { codePieces } from "/runtime/lib/syntax-tokens.js";

const pieces = (text, column) =>
  codePieces([{ text }], column).map((piece) => piece.map(({ text }) => text).join(""));

test("a long word breaks at the parts of its names, and a short one beside it doesn't", () => {
  assert.deepEqual(pieces("        .prefix(TEMP_INDEX_PREFIX)", 10), [
    "        .prefix(",
    "TEMP_",
    "INDEX_",
    "PREFIX)",
  ]);
  assert.deepEqual(pieces("std::io::copy(real_file, __name__.is_empty())", 10), [
    "std::",
    "io::",
    "copy(",
    "real_",
    "file, __name__.is_empty())",
  ]);
});

test("a word that fits a phone's row stays whole", () => {
  assert.deepEqual(pieces("by_key[idempotency_key] = 1", 2), [
    "by_key[idempotency_key] = 1",
  ]);
});

test("each token keeps its style on both sides of a break", () => {
  const tokens = [
    { text: "settle_", style: "a" },
    { text: "ledger_for_every", style: "b" },
    { text: "_region()", style: "c" },
  ];
  assert.deepEqual(codePieces(tokens, 10), [
    [{ text: "settle_", style: "a" }],
    [{ text: "ledger_", style: "b" }],
    [{ text: "for_", style: "b" }],
    [
      { text: "every", style: "b" },
      { text: "_", style: "c" },
    ],
    [{ text: "region()", style: "c" }],
  ]);
});
