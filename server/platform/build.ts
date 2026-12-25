/**
 * Builds `server/built/`: `server/main.ts` in one file, with its bytecode beside it.
 * Bun otherwise reads and compiles Leaf's source again for every command and hook,
 * which is over half the time a short one takes.
 *
 * Bytecode serves only the Bun that made it (another reads the JavaScript instead), so
 * each installed copy builds its own, once: `bin/leaf` starts this in the background
 * when a command finds none, and leaf.page's image runs it as it is made. A checkout's
 * files change, so it runs from source.
 */
import * as fs from "node:fs";
import * as path from "node:path";
import { bunMeetsFloor } from "./fast-entry";
import { LOCK_EX, LOCK_NB, openFlock } from "./flock";

const server = path.resolve(import.meta.dirname, "..");
const built = path.join(server, "built");
const under = `${built}.tmp`;
const { flock } = openFlock(process.platform as "darwin" | "linux");

// Of several builds at once, the one that takes this lock goes on, and holds it until its
// process ends.
const first = flock(fs.openSync(server, "r"), LOCK_EX | LOCK_NB) === 0;

if (first && bunMeetsFloor(Bun.version) && !fs.existsSync(built)) {
  fs.rmSync(under, { recursive: true, force: true });
  fs.mkdirSync(under);
  try {
    const { outputs } = await Bun.build({
      entrypoints: [path.join(server, "main.ts")],
      target: "bun",
      format: "cjs",
      bytecode: true,
      tsconfig: path.join(server, "vendor", "tsconfig.json"),
      // Each module goes on finding files from where its source stands.
      define: {
        "import.meta.dirname": "__dirname",
        "import.meta.filename": "__filename",
      },
    });
    if (!outputs.some((output) => output.kind === "bytecode")) {
      throw new Error("Bun made no bytecode, as for a module with import.meta.url");
    }
    for (const output of outputs) {
      const file = path.join(under, path.basename(output.path));
      fs.writeFileSync(file, new Uint8Array(await output.arrayBuffer()));
    }
    fs.renameSync(under, built);
  } finally {
    fs.rmSync(under, { recursive: true, force: true });
  }
}
