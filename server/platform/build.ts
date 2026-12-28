/**
 * Puts `server/main.ts` in one file, with its bytecode beside it. Bun otherwise reads and
 * compiles Leaf's source again for every command and hook, which is over half the time a
 * short one takes. It also joins the browser runtime's modules (`join-runtime.ts`), so a
 * page served to a phone opens sooner.
 *
 * An installed copy's first command runs `build.ts cached`, which writes to a folder of
 * the user's cache (`compiled.ts`), since bytecode serves only the Bun that made it
 * (another reads the JavaScript instead). leaf.page's image and a pull request's CI run
 * it with no argument, and it writes into the copy it is in, over `start.js`.
 */
import * as fs from "node:fs";
import * as path from "node:path";
import { compiledFolder } from "./compiled";
import { joinRuntime } from "./join-runtime";

const root = path.resolve(import.meta.dirname, "../..");
const cached = process.argv[2] === "cached" ? compiledFolder(root) : undefined;
const to = cached ?? root;

if (cached !== undefined) {
  // Drop what was compiled from copies that have been updated or removed since.
  const all = path.dirname(cached);
  for (const link of fs.globSync("*/copy", { cwd: all })) {
    const folder = path.join(all, path.dirname(link));
    if (compiledFolder(fs.readlinkSync(path.join(all, link))) !== folder)
      fs.rmSync(folder, { recursive: true, force: true });
  }
  fs.symlinkSync(root, path.join(cached, "copy"));
}

// leaf.page's image comes with the copy its pages were published with.
const kernel = path.join(to, "dist/kernel");
if (!fs.existsSync(kernel)) {
  process.chdir(path.join(root, "browser"));
  await joinRuntime(kernel);
}

const platform = path.join(to, "server/platform");
await Bun.build({
  entrypoints: [path.join(root, "server/main.ts")],
  outdir: platform,
  naming: "start.js.tmp",
  target: "bun",
  format: "cjs",
  bytecode: true,
  tsconfig: path.join(root, "server/vendor/tsconfig.json"),
  // Large, and only a render check loads it.
  external: ["playwright-core"],
  // A folder as deep as every module of Leaf's that finds its files from its own.
  define: { "import.meta.dirname": JSON.stringify(import.meta.dirname) },
});
// `start.js` last, since commands run it from the moment it is there.
for (const file of ["start.js.jsc", "start.js"])
  fs.renameSync(
    path.join(platform, file.replace("start.js", "start.js.tmp")),
    path.join(platform, file),
  );
