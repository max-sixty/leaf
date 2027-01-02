/** Which digit gives each answer of a question (`lib/keys.ts`, `answerDigits`). */
import assert from "node:assert/strict";
import test from "node:test";
import { answerDigits } from "/runtime/lib/keys.js";

const of = (/** @type {readonly string[]} */ ...titles) =>
  answerDigits(titles.map((title) => ({ title }))).map((digit) => digit ?? "");

test("beside an answer named by a digit, no digit picks another number, and words take what follows", () => {
  for (const [titles, digits] of [
    ["0 1 2 3 4 5 6 7 8 9 10", "0 1 2 3 4 5 6 7 8 9 -"],
    ["2 4 8 16", "2 4 8 -"],
    ["0 5 10", "0 5 -"],
    ["1 2 3 5 8 13", "1 2 3 5 8 -"],
    ["2 4 8 Other", "2 4 8 9"],
    ["2 4 More Done", "2 4 5 6"],
    ["Yes No Other", "1 2 3"],
    ["5 4 3 2 1 Unsure", "5 4 3 2 1 6"],
    ["Skip 2 Maybe 3", "1 2 4 3"],
    ["None 1 2", "3 1 2"],
    ["10 20 Other", "1 2 3"],
    ["8 9 Other", "8 9 -"],
    ["3 3", "3 -"],
    ["1.2.3 1.3.0 2.0.0", "1 2 3"],
    ["0.5 1.5 Other", "1 2 3"],
    ["٢ ٤ ٨ ١٦ غير", "2 4 8 - 9"],
    ["𝟚 ４ Other", "2 4 5"],
  ])
    assert.deepEqual(
      of(...titles.split(" ")),
      digits.split(" ").map((digit) => (digit === "-" ? "" : digit)),
      titles,
    );
});

test("an answer's number is the first in its title, whatever words stand round it", () => {
  for (const [titles, digits] of /** @type {const} */ ([
    [
      ["½ tablet", "1 tablet", "1½ tablets", "2 tablets"],
      ["", "1", "", "2"],
    ],
    [
      ["1 tablet", "1 ½ tablets", "1/2 tablet", "2.5 tablets"],
      ["1", "", "", ""],
    ],
    [
      ["3 nights", "4 nights", "5 nights", "10 nights"],
      ["3", "4", "5", ""],
    ],
    [
      ["Every 2 hours", "Every 4 hours", "As needed"],
      ["2", "4", "5"],
    ],
    [
      ["每2小时", "每4小时"],
      ["2", "4"],
    ],
    [
      ["−1", "0", "1"],
      ["", "0", "1"],
    ],
    [
      ["10 mg", "25 mg", "50 mg"],
      ["1", "2", "3"],
    ],
    [
      ["Ask GPT-4", "Stay on lz4", "Roll back to v1.2"],
      ["1", "2", "3"],
    ],
  ]))
    assert.deepEqual(of(...titles), digits, titles.join(", "));
});

test("an answer in words has the digit among its keys, unless another is named by it", () => {
  const keyed = (/** @type {string} */ title, /** @type {string[]} */ ...keys) => ({
    title,
    keys,
  });
  assert.deepEqual(
    answerDigits([keyed("3 out of 10", "3"), keyed("4 out of 10", "F4", "4")]),
    ["3", "4"],
  );
  assert.deepEqual(answerDigits([keyed("اثنان", "٢"), keyed("三", "３")]), ["2", "3"]);
  assert.deepEqual(answerDigits([keyed("Three", "3"), keyed("3")]), ["1", "3"]);
});
