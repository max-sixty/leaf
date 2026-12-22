/* Inline prose alignment (browser/runtime/lib/text-alignment.ts): lossless
   reconstruction, phrase-level semantic coalescing without over-coalescing real
   unchanged phrases, and deterministic capping on large rewrites. */
import assert from "node:assert/strict";
import test from "node:test";
import {
  alignInlineText,
  alignText,
  mergeEdits,
  sentenceUnits,
  withEdits,
} from "../../browser/runtime/lib/text-alignment.js";

/** @param {import("../../browser/runtime/lib/text-alignment.ts").TextRun[]} runs */
const format = (runs) =>
  runs
    .map((run) =>
      run.kind === "same"
        ? run.text
        : run.kind === "delete"
          ? `[-${run.text}-]`
          : `[+${run.text}+]`,
    )
    .join("");

test("word alignment coalesces multi-word replacements and incidental bridges without swallowing phrases", () => {
  assert.equal(
    format(alignText("the best time to", "the right moment to")),
    "the [-best time-][+right moment+] to",
  );
  assert.equal(
    format(
      alignInlineText(
        "Without sparkjoy, you need to judge the best time to compact and wait for /compact to run. Or Claude Code defaults to compacting at a set size or once the session sits idle, whether or not the context is still valuable:",
        "Without sparkjoy, you have to judge the right moment to compact and wait for /compact to finish. Otherwise, Claude Code compacts automatically at a fixed size or once a session sits idle, regardless of whether the context is still useful:",
      ),
    ),
    "Without sparkjoy, you [-need-][+have+] to judge the [-best time-][+right moment+] to compact and wait for /compact to [-run-][+finish+]. [-Or-][+Otherwise,+] Claude Code [-defaults to compacting-][+compacts automatically+] at a [-set-][+fixed+] size or once [-the-][+a+] session sits idle, [-whether or not-][+regardless of whether+] the context is still [-valuable-][+useful+]:",
  );
  assert.equal(
    format(
      alignText(
        "at a turn end, on the model's decision (min 250k)",
        "at a turn end, if the model says to (from 250k)",
      ),
    ),
    "at a turn end, [-on-][+if+] the [-model's decision-][+model says to+] ([-min-][+from+] 250k)",
  );
});

test("every granularity is lossless, merges adjacent runs and caps large rewrites deterministically", () => {
  const graphemes = new Intl.Segmenter(undefined, { granularity: "grapheme" });
  const pairs = [
    ["", ""],
    ["one line", "one longer line"],
    ["first\nsecond  line", "first\nsecond line\nthird"],
    ["l’écran est prêt 😀", "l’écran était prêt 🟢"],
    ["迁移完成。再次迁移。", "迁移完成。回滚完成。"],
    ["Retry once. Retry once. Then stop.", "Retry once. Retry twice. Then stop."],
    [
      "shared " +
        Array.from({ length: 2500 }, (_, i) => `old-${i}`).join(" ") +
        " ending",
      "shared " +
        Array.from({ length: 2500 }, (_, i) => `new-${i}`).join(" ") +
        " ending",
    ],
  ];
  for (const [before, after] of pairs) {
    for (const runs of [
      alignText(before, after),
      alignText(before, after, sentenceUnits),
      alignText(before, after, graphemes),
      alignInlineText(before, after),
    ]) {
      const rebuiltBefore = runs
        .filter((run) => run.kind !== "insert")
        .map((run) => run.text)
        .join("");
      const rebuiltAfter = runs
        .filter((run) => run.kind !== "delete")
        .map((run) => run.text)
        .join("");
      assert.equal(rebuiltBefore, before);
      assert.equal(rebuiltAfter, after);
      for (let i = 1; i < runs.length; i++)
        assert.notEqual(runs[i].kind, runs[i - 1].kind);
    }
  }
  const [hugeBefore, hugeAfter] = pairs.at(-1);
  assert.deepEqual(
    alignText(hugeBefore, hugeAfter).map((run) => run.kind),
    ["delete", "insert"],
  );
});

test("another writer's edits land beside the words the user changed and never on them", () => {
  const was = "Hi all, prices go up. We put in a board. See you soon.";
  const joined = (/** @type {string} */ now, /** @type {string} */ own) =>
    withEdits(own, mergeEdits(was, now, own).edits);
  const without = was.replace("We put in a board. ", "");
  assert.equal(joined(without, was), without);
  assert.equal(joined(without, `Hello. ${was} Jo`), `Hello. ${without} Jo`);
  assert.equal(
    joined(without, was.replace("a board", "a new board")),
    was.replace("a board", "a new board"),
  );
  assert.equal(
    joined(was.replace("up.", "up by ten."), was.replace("prices go up", "rent stays")),
    was.replace("prices go up", "rent stays"),
  );
  assert.equal(joined(`${was} Bye.`, `${was} Jo`), `${was} Jo Bye.`);
  assert.equal(joined(without, without), without);
  assert.equal(joined(`${was} Bye.`, `${was} Bye. Jo`), `${was} Bye. Jo`);
  // The user deletes the line both added, which stays deleted.
  const both = mergeEdits(was, `${was} Bye.`, `${was} Bye.`);
  assert.equal(both.was, `${was} Bye.`);
  // Words added to a sentence change it, and a new sentence beside it doesn't.
  const but = was.replace("We put", "But We put");
  assert.equal(joined(without, but), but);
  assert.equal(
    joined(without, was.replace("We put", "New line. We put")),
    without.replace("See you", "New line. See you"),
  );
  assert.equal(
    mergeEdits("See you soon", "Call me later", "See you soon at the desk").edits
      .length,
    0,
  );
  const long = Array.from({ length: 1000 }, (_, i) => `Word${i}.`).join(" ");
  const ends = long.replace("Word1. ", "").replace("Word990. ", "");
  assert.equal(
    withEdits(
      long.replace("Word500", "mine"),
      mergeEdits(long, ends, long.replace("Word500", "mine")).edits,
    ),
    ends.replace("Word500", "mine"),
  );
});
