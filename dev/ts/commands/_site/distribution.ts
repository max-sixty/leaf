/**
 * Prepare installation trees with a compiled kernel (`leaf-dev site distribution`).
 *
 * The website's container installs a prepared payload: the tree with the browser
 * runtime compiled into `dist/kernel/` by `build/runtime-bundle.mjs`, plus
 * `leaf-distribution.json` recording the producer provenance.
 */
import fs from "node:fs";
import path from "node:path";
import { Console, Effect } from "effect";
import { Command, Flag } from "effect/cli";
import { checkTypescriptOutputs } from "../../../../build/typescript.mjs";
import { payloadProvenance } from "../../../../server/source/layer.ts";
import { userError } from "../../lib/cli.ts";
import { runChecked, runInherited } from "../../lib/process.ts";
import { REPO_ROOT } from "../../lib/repo.ts";
import { asUserError, tryAsync } from "./common.ts";

/** Paths shipped in a Leaf plugin/website installation payload (shared with `arms.py`). */
const PAYLOAD: ReadonlyArray<string> = JSON.parse(
  fs.readFileSync(path.join(REPO_ROOT, ".config", "distribution-payload.json"), "utf8"),
) as Array<string>;

const copyWorking = Effect.fn("site.distribution.copyWorking")(function* (
  paths: ReadonlyArray<string>,
  dest: string,
  root: string = REPO_ROOT,
) {
  const raw = yield* runChecked(
    "git",
    [
      "-C",
      root,
      "ls-files",
      "-z",
      "--cached",
      "--others",
      "--exclude-standard",
      "--",
      ...paths,
    ],
    { cwd: root },
  );
  const seen = new Set<string>();
  for (const name of raw.split("\0")) {
    if (!name || seen.has(name)) continue;
    seen.add(name);
    const source = path.join(root, name);
    const stat = fs.lstatSync(source, { throwIfNoEntry: false });
    if (!stat || (!stat.isFile() && !stat.isSymbolicLink())) continue;
    const target = path.join(dest, name);
    fs.mkdirSync(path.dirname(target), { recursive: true });
    if (stat.isSymbolicLink()) {
      fs.symlinkSync(fs.readlinkSync(source), target);
    } else {
      fs.copyFileSync(source, target);
      fs.chmodSync(target, stat.mode);
    }
  }
});

/** Build a new installation tree from this checkout, with its kernel compiled. */
export const prepareDistribution = Effect.fn("site.distribution.prepare")(function* (
  output: string,
) {
  if (fs.existsSync(output)) {
    return yield* userError(`installation destination already exists: ${output}`);
  }
  yield* tryAsync(() => checkTypescriptOutputs(REPO_ROOT));
  fs.mkdirSync(output, { recursive: true });
  yield* copyWorking(PAYLOAD, output, REPO_ROOT);
  const bundleCode = yield* runInherited(
    "node",
    [
      path.join(REPO_ROOT, "build", "runtime-bundle.mjs"),
      path.join(output, "browser"),
      path.join(output, "dist", "kernel"),
    ],
    { cwd: REPO_ROOT },
  );
  if (bundleCode !== 0) {
    return yield* userError(`build/runtime-bundle.mjs exited ${bundleCode}`);
  }
  const producer = yield* payloadProvenance({ root: REPO_ROOT }).pipe(
    Effect.mapError(asUserError),
  );
  fs.writeFileSync(
    path.join(output, "leaf-distribution.json"),
    `${JSON.stringify({ producer })}\n`,
    "utf8",
  );
});

export const distributionCommand = Command.make(
  "distribution",
  {
    output: Flag.String("output").pipe(
      Flag.withDescription("New installation-tree directory; must not already exist."),
    ),
  },
  Effect.fn(function* ({ output }) {
    yield* prepareDistribution(path.resolve(output));
    yield* Console.log(`✓ Prepared installation → ${output}`);
  }),
).pipe(
  Command.withDescription("Build a prepared, compiler-free plugin installation tree."),
);
