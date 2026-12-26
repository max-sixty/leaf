/**
 * Prove the branch's tests catch the bug its change removes (`leaf-dev suite bugback`).
 *
 * Runs the named pytest node ids on the working tree (uncommitted edits included) as a
 * control, then again with every non-test path since the merge base reverted, reporting
 * each test as `caught`, `blind`, or another outcome (`error`, `control failed`, etc.).
 */
import path from "node:path";
import { Console, Effect } from "effect";
import { Argument, Command } from "effect/cli";
import { userError } from "../../lib/cli.ts";
import { mergeBase, REPO_ROOT } from "../../lib/repo.ts";
import { runDirectory, tryUser } from "../../lib/runs.ts";
import {
  checkout,
  collect,
  git,
  type Outcome,
  relativeTo,
  runSelection,
  snapshot,
} from "./runs.ts";

// Paths the revert keeps as the working tree has them: tests, tooling, and manifests.
const KEPT = [
  "tests",
  "dev",
  "pyproject.toml",
  "uv.lock",
  "package.json",
  "pnpm-lock.yaml",
  "pnpm-workspace.yaml",
] as const;

export const runBugback = Effect.fn(function* (
  selection: ReadonlyArray<string>,
  root: string = REPO_ROOT,
) {
  const kept = [".", ...KEPT.map((p) => `:(exclude)${p}`)];
  const base = yield* tryUser(() => mergeBase(root));
  const changed = yield* tryUser(
    () =>
      git(root, "diff", "--name-only", base, "--", ...kept) +
      git(root, "ls-files", "--others", "--exclude-standard", "--", ...kept),
  );
  if (!changed)
    return yield* userError(
      `the working tree changes nothing outside ${KEPT.join(", ")} since ${base.slice(0, 12)}`,
    );
  yield* Console.log(`base ${base.slice(0, 10)}\n`);
  const { outDir, scratch } = yield* runDirectory(root, "bugback");
  const candidate = path.join(scratch, "snapshot");
  const tree = path.join(scratch, "checkout");
  yield* tryUser(() => {
    snapshot(root, candidate);
    checkout(root, candidate, tree);
  });
  const out = (name: string) => path.join(outDir, name);
  const items = yield* collect(tree, selection, out("collect.log"));
  const control = yield* runSelection(tree, selection, items, out("control"));
  yield* tryUser(() => git(tree, "restore", `--source=${base}`, "--", ...kept));
  const reverted = yield* runSelection(tree, selection, items, out("reverted"), [
    "--continue-on-collection-errors",
  ]);
  // Report before cleanup so a removal failure cannot hide the verdicts.
  return yield* reportBugback(root, items, control, reverted, outDir);
}, Effect.scoped);

const reportBugback = (
  root: string,
  items: ReadonlyArray<string>,
  control: ReadonlyMap<string, Outcome>,
  reverted: ReadonlyMap<string, Outcome>,
  outDir: string,
): Effect.Effect<boolean> => {
  const verdict = (item: string): string => {
    const ctrl = control.get(item)!.result;
    if (ctrl !== "passed") return `control ${ctrl}`;
    const rev = reverted.get(item)!.result;
    return rev === "failed" ? "caught" : rev === "passed" ? "blind" : rev;
  };
  const verdicts = items.map((item) => [item, verdict(item)] as const);
  const lines = [
    "| test | verdict |",
    "|---|---|",
    ...verdicts.map(([item, v]) => `| \`${item}\` | ${v} |`),
    "",
  ];
  for (const [name, outcomes] of [
    ["control", control],
    ["reverted", reverted],
  ] as const) {
    for (const item of items) {
      const first = outcomes.get(item)!.message.trim().split("\n")[0];
      if (first) lines.push(`- ${name}, \`${item}\`: ${first}`);
    }
  }
  lines.push(`\nlogs: ${relativeTo(root, outDir)}/`);
  return Console.log(lines.join("\n")).pipe(
    Effect.as(verdicts.every(([, v]) => v === "caught")),
  );
};

export const bugbackCommand = Command.make(
  "bugback",
  { selection: Argument.String("selection").pipe(Argument.variadic({ min: 1 })) },
  Effect.fn(function* ({ selection }) {
    if (!(yield* runBugback(selection))) process.exitCode = 1;
  }),
).pipe(
  Command.withShortDescription(
    "Prove the branch's tests catch the bug its change removes.",
  ),
  Command.withDescription(
    "Prove tests go red with the branch's change reverted.\n\n" +
      "Runs SELECTION, pytest node ids, on the working tree, uncommitted edits " +
      "included, and again with every non-test path since the merge base with " +
      "origin/main reverted, and reports per test whether it was caught. Exits 1 " +
      "unless every test is caught.",
  ),
);
