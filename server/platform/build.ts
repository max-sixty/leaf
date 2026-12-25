/**
 * Puts `server/main.ts` in one file, with its bytecode beside it, in place of `start.js`.
 * Bun otherwise reads and compiles Leaf's source again for every command and hook,
 * which is over half the time a short one takes.
 *
 * Bytecode serves only the Bun that made it (another reads the JavaScript instead), so
 * each installed copy builds its own. `bin/leaf` starts this in the background when
 * `start.js.jsc` is missing, and leaf.page's image runs it as it is made. A new version
 * brings its own `start.js`, so a bundle never outlives the source it was made from. A
 * checkout's files change, so it runs from source.
 */
import * as fs from "node:fs";
import * as path from "node:path";
import { bunMeetsFloor } from "./fast-entry";
import { LOCK_EX, LOCK_NB, openFlock } from "./flock";

// Every write goes to this folder, even once an update has put another in its place.
process.chdir(import.meta.dirname);
const server = path.resolve("..");
const { flock } = openFlock(process.platform as "darwin" | "linux");

// Of several builds at once, the one that takes this lock goes on, and holds it until its
// process ends.
const first = flock(fs.openSync(".", "r"), LOCK_EX | LOCK_NB) === 0;

if (first && bunMeetsFloor(Bun.version) && !fs.existsSync("start.js.jsc")) {
  try {
    // Fails before the work where this copy can't be written.
    fs.writeFileSync("start.js.tmp", "");
    const { outputs } = await Bun.build({
      entrypoints: [path.join(server, "main.ts")],
      target: "bun",
      format: "cjs",
      bytecode: true,
      tsconfig: path.join(server, "vendor", "tsconfig.json"),
      // Large, and only a render check loads it.
      external: ["playwright-core"],
      // Where the bundle stands when it runs, which finds Leaf's files as this folder does.
      define: { "import.meta.dirname": "module.path" },
    });
    for (const [kind, file] of [
      ["bytecode", "start.js.jsc"],
      ["entry-point", "start.js"],
    ]) {
      const output = outputs.find((each) => each.kind === kind);
      if (!output)
        throw new Error(`Bun made no ${kind}, as for a module with import.meta`);
      fs.writeFileSync("start.js.tmp", new Uint8Array(await output.arrayBuffer()), {
        flush: true,
      });
      fs.renameSync("start.js.tmp", file!);
    }
  } catch {
    // This copy goes on from source, and no command builds again.
    fs.rmSync("start.js.tmp", { force: true });
    fs.writeFileSync("start.js.jsc", "");
  }
}
