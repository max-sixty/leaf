/* Inline prose alignment (browser/runtime/lib/text-alignment.ts): lossless
   reconstruction, phrase-level semantic coalescing without over-coalescing real
   unchanged phrases, and deterministic capping on large rewrites. */
import assert from "node:assert/strict";
import test from "node:test";
import {
  alignInlineText,
  alignText,
  sentenceUnits,
} from "../../browser/runtime/shared/text-alignment.js";

/** @param {import("../../browser/runtime/shared/text-alignment.ts").TextRun[]} runs */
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
  assert.equal(
    format(
      alignText(
        "Retry once. Retry once. Then stop.",
        "Retry once. Retry twice. Then stop.",
      ),
    ),
    "Retry once. Retry [-once-][+twice+]. Then stop.",
  );
  assert.equal(
    format(
      alignInlineText(
        "Each section names a feature and provides a live example.",
        "Each section names a feature and provides a live example, including focused replays of its motion.",
      ),
    ),
    "Each section names a feature and provides a live example[+, including focused replays of its motion+].",
  );
  const [hugeBefore, hugeAfter] = pairs.at(-1);
  assert.deepEqual(
    alignText(hugeBefore, hugeAfter).map((run) => run.kind),
    ["delete", "insert"],
  );
});
