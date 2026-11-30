/* `pnpm run test:runtime [file …]`: the runtime test files named, under Node in the
   world `dom.mjs` builds, or every one in tests/runtime/ where none is named. */
import { spawnSync } from "node:child_process";
import process from "node:process";

const named = process.argv.slice(2).filter((argument) => argument !== "--");
const { status } = spawnSync(
  process.execPath,
  [
    "--import",
    "./tests/runtime/dom.mjs",
    "--test",
    ...(named.length ? named : ["tests/runtime/*.test.mjs"]),
  ],
  { stdio: "inherit" },
);
process.exit(status ?? 1);
