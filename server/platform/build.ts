/**
 * Puts `server/main.ts` in one file, with its bytecode beside it, in place of `start.js`.
 * Bun otherwise reads and compiles Leaf's source again for every command and hook,
 * which is over half the time a short one takes. It also joins the browser runtime's
 * modules (`join-runtime.ts`), so a page served to a phone opens sooner.
 *
 * Bytecode serves only the Bun that made it (another reads the JavaScript instead), so
 * each copy builds its own. `bin/leaf` starts this in the background from Claude Code's
 * hooks, and leaf.page's image runs it as it is made. Any other copy runs from source.
 */
import * as fs from "node:fs";
import * as path from "node:path";
import { LOCK_EX, LOCK_NB, openFlock } from "./flock";
import { joinRuntime } from "./join-runtime";

// Every write goes to this folder, even once an update has put another in its place.
process.chdir(import.meta.dirname);
const server = path.resolve("..");
const { flock } = openFlock(process.platform as "darwin" | "linux");

// Of several builds at once, the one that takes this lock goes on, and holds it until its
// process ends.
const first = flock(fs.openSync(".", "r"), LOCK_EX | LOCK_NB) === 0;

if (first && !fs.existsSync("start.js.jsc")) {
  try {
    // Fails before the work where this copy can't be written.
    fs.writeFileSync("start.js.tmp", "");
    // leaf.page's image comes with the copy its pages were published with.
    if (!fs.existsSync("../../dist/kernel")) {
      process.chdir("../../browser");
      await joinRuntime().finally(() => process.chdir("../server/platform"));
    }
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
    // The bytecode last, since a copy that has it doesn't build again.
    for (const [kind, file] of [
      ["entry-point", "start.js"],
      ["bytecode", "start.js.jsc"],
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
