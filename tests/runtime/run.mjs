/* `pnpm run test:runtime [file …]`: the runtime test files named, under Node in the
   world `dom.mjs` builds, or every one in tests/runtime/ where none is named.

   The tests load each module's `.ts` source, so a compiled `.js` that a hand edit made
   differ from its `.ts` would go untested while the page ran it. Before testing, this
   compiles stale outputs and refuses a hand-edited one, as pytest and `leaf-dev` do
   (`build/typescript.mjs`, `--ensure`).

   Each test file gets the suite's deadline, which bounds a hang (a wait whose event
   never comes) and names the file that hung. It is far past any file's time on a
   loaded runner, so it never times the work a test waits for. */
import { spawnSync } from "node:child_process";
import process from "node:process";

import { ensureTypescriptOutputs } from "../../build/typescript.mjs";

try {
  await ensureTypescriptOutputs();
} catch (error) {
  console.error(error.message);
  process.exit(1);
}

const TEST_DEADLINE_MS = 10 * 60 * 1000;

const named = process.argv.slice(2).filter((argument) => argument !== "--");
const { status } = spawnSync(
  process.execPath,
  [
    "--import",
    "./tests/runtime/dom.mjs",
    "--test",
    `--test-timeout=${TEST_DEADLINE_MS}`,
    ...(named.length ? named : ["tests/runtime/*.test.mjs"]),
  ],
  { stdio: "inherit" },
);
process.exit(status ?? 1);
