/**
 * Prepare installation trees with a joined runtime (`leaf-dev site distribution`).
 *
 * The website's container installs a prepared payload: the tree with the browser
 * runtime joined into `dist/kernel/` (`server/platform/join-runtime.ts`), plus
 * `leaf-distribution.json` recording the producer provenance.
 */
import fs from "node:fs";
import path from "node:path";
import { Console, Effect } from "effect";
import { Command, Flag } from "effect/cli";
import { checkTypescriptOutputs } from "../../../../build/typescript.mjs";
import { payloadProvenance } from "../../../../server/source/layer.ts";
import { copyWorkingTree, PAYLOAD } from "../../lib/arms.ts";
import { asUserError, tryAsync, userError } from "../../lib/cli.ts";
import { runInherited } from "../../lib/process.ts";
import { REPO_ROOT } from "../../lib/repo.ts";

/** Build a new installation tree from this checkout, with its runtime joined. */
export const prepareDistribution = Effect.fn("site.distribution.prepare")(function* (
  output: string,
) {
  if (fs.existsSync(output)) {
    return yield* userError(`installation destination already exists: ${output}`);
  }
  yield* tryAsync(() => checkTypescriptOutputs(REPO_ROOT));
  yield* copyWorkingTree(output, PAYLOAD);
  yield* runInherited(
    "bun",
    [
      ...["--no-install", "--no-env-file", "--config=/dev/null"],
      path.join(output, "server", "platform", "join-runtime.ts"),
    ],
    { cwd: path.join(output, "browser") },
  );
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
