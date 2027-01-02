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

test("where every answer begins with an amount, a digit picks that whole amount or nothing", () => {
  const all = (/** @type {readonly (readonly [string, string])[]} */ ...rows) => {
    const titles = rows.map(([title]) => title);
    assert.deepEqual(
      of(...titles),
      rows.map(([, digit]) => digit),
      titles.join(", "),
    );
  };
  all(["½ tablet", ""], ["1 tablet", "1"], ["1½ tablets", ""], ["2 tablets", "2"]);
  all(["1 ½ cups", ""], ["1/2 cup", ""], ["2.5 cups", ""], ["1 cup", "1"]);
  all(["0.5 mg", ""], ["1.0 mg", "1"], ["1.5 mg", ""], ["2.0 mg", "2"]);
  all(["3 nights", "3"], ["4 nights", "4"], ["10 nights", ""], ["1 000 nights", ""]);
  all(["−1", ""], ["$1", "1"], ["5%", "5"], ["1 pack", ""]);
  all(["2小时", "2"], ["4小时", "4"]);
  all(["10 mg", ""], ["25 mg", ""], ["50 mg", ""]);
  assert.deepEqual(
    answerDigits([
      { title: "½ tablet" },
      { title: "1 tablet" },
      { title: "Something else", aside: true },
    ]),
    [undefined, "1", undefined],
  );
  assert.deepEqual(answerDigits([{ title: "Something else", aside: true }]), ["1"]);
});

test("where an answer begins with no amount, digits go by place", () => {
  for (const titles of [
    ["Keep the 2 files separate", "Merge them", "Delete both"],
    ["React 18", "React 19", "Vue 3"],
    ["9 am", "10 am", "11 am"],
    ["7:30", "8:00", "9:15"],
    ["After 1 minute", "After 5 minutes", "After an hour"],
    ["2–4 weeks", "4-6 weeks", "6 to 8 weeks"],
    ["2FA", "4K", "3D"],
    ["v2", "v3", "v4"],
    ["2-step sign-in", "3 steps", "4 steps"],
    ["2 tablets", "4 tablets", "As needed"],
  ])
    assert.deepEqual(of(...titles), ["1", "2", "3"], titles.join(", "));
});

test("an answer in words has the digit among its keys, unless another is named by it", () => {
  const keyed = (/** @type {string} */ title, /** @type {string[]} */ ...keys) => ({
    title,
    keys,
  });
  assert.deepEqual(answerDigits([keyed("اثنان", "٢"), keyed("三", "３")]), ["2", "3"]);
  assert.deepEqual(answerDigits([keyed("Three", "3"), keyed("3")]), ["1", "3"]);
});
