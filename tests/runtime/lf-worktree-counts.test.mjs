/* What a worktree's row and its collection's total count: the author's attributes, else
   its diffs' own totals, and nothing where either leaves a count unknown. */
import assert from "node:assert/strict";
import test from "node:test";
import "./boot.mjs";
import { resolveWorktreeCounts } from "../../packages/diff/widgets/lf-worktree.js";

const summary = (files, additions, deletions, binaryFiles = 0) => ({
  summary: { files, additions, deletions, binaryFiles },
});
const counts = (files, additions, deletions, binaryFiles = 0) => ({
  files,
  additions,
  deletions,
  binaryFiles,
});

for (const [name, attrs, expectedDiffs, reports, expected] of [
  [
    "written counts stand with no diff",
    { status: "changed", files: "2", additions: "3", deletions: "1" },
    0,
    [],
    counts(2, 3, 1),
  ],
  [
    "written counts win over a diff that failed",
    { status: "changed", files: "2", additions: "3", deletions: "1" },
    1,
    [{ summary: null }],
    counts(2, 3, 1),
  ],
  [
    "diffs' totals add up, and fill only what the author left out",
    { status: "changed", files: "9" },
    2,
    [summary(1, 4, 2), summary(2, 1, 0, 1)],
    counts(9, 5, 2, 1),
  ],
  [
    "a clean worktree counts nothing changed",
    { status: "clean" },
    0,
    [],
    counts(0, 0, 0),
  ],
  [
    "an unavailable worktree is unknown, whatever it says",
    { status: "unavailable", files: "2", additions: "3", deletions: "1" },
    0,
    [],
    null,
  ],
  [
    "a changed one with neither counts nor a diff is unknown",
    { status: "changed" },
    0,
    [],
    null,
  ],
  [
    "one whose diff is still drawing is unknown",
    { status: "changed" },
    2,
    [summary(1, 1, 1)],
    null,
  ],
  [
    "one whose diff failed is unknown",
    { status: "changed" },
    1,
    [{ summary: null }],
    null,
  ],
])
  test(name, () => {
    assert.deepEqual(resolveWorktreeCounts(attrs, expectedDiffs, reports), expected);
  });
