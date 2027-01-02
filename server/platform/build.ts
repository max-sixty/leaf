/**
 * Puts `server/main.ts` in one file, with its bytecode beside it. Bun otherwise reads and
 * compiles Leaf's source again for every command and hook, which is over half the time a
 * short one takes. It also joins the browser runtime's modules (`join-runtime.ts`), so a
 * page served to a phone opens sooner, and strips the types from the scripts Leaf ships,
 * so a page server needn't load the stripper, which would hold about 30 MB.
 *
 * An installed copy's first command runs `build.ts cached`, which writes to a folder of
 * the user's cache (`compiled.ts`), since bytecode serves only the Bun that made it
 * (another reads the JavaScript instead). That run comes once for each update, so it also
 * deletes the copies that earlier updates replaced (`dropReplacedCopies`). leaf.page's
 * image and a pull request's CI run it with no argument, and it writes into the copy it is
 * in, over `start.js`.
 *
 * `build.ts executable` instead writes one program that holds Bun and Leaf's server over
 * that copy's `bin/leaf`, and the copy then runs with no Bun installed. CI compiles and
 * tries it each night; no user gets it yet. It lacks what `bin/leaf` does besides starting
 * Leaf, such as passing a sandboxed command to the bridge or a session's follower and
 * watch to its process, and `leaf package run` can't run a package's TypeScript.
 */
import * as fs from "node:fs";
import * as path from "node:path";
import type * as Amaro from "amaro";
import { compiledFolder, strippedFile } from "./compiled";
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

if (cached !== undefined) {
  const { transformSync } = (await import("../vendor/amaro.js")) as typeof Amaro;
  fs.mkdirSync(path.join(cached, "stripped"));
  const scripts = "{browser,packages,server/render/render-probes}/**/*.ts";
  for (const file of fs.globSync(scripts, { cwd: root })) {
    if (file.endsWith(".d.ts")) continue;
    const source = fs.readFileSync(path.join(root, file), "utf8");
    const { code } = transformSync(source, { mode: "strip-only" });
    // Whole before a server can find it, since a full disk can cut a write short.
    const stripped = strippedFile(cached, source);
    fs.writeFileSync(`${stripped}.tmp`, code);
    fs.renameSync(`${stripped}.tmp`, stripped);
  }
}

const platform = path.join(to, "server/platform");
const server = {
  entrypoints: [path.join(root, "server/main.ts")],
  target: "bun",
  format: "cjs",
  bytecode: true,
  tsconfig: path.join(root, "server/vendor/tsconfig.json"),
} satisfies Bun.BuildConfig;
if (process.argv[2] === "executable") {
  await Bun.build({
    ...server,
    compile: { outfile: path.join(root, "bin/leaf") },
    // The copy can be moved, so the program finds this folder from where it is itself.
    banner: `
      const filename = require("node:path").resolve(process.execPath, "../../server/platform/start.js");
      globalThis.leafModule = {
        dirname: require("node:path").dirname(filename),
        filename,
        url: require("node:url").pathToFileURL(filename).href,
      };`,
    define: { "import.meta": "globalThis.leafModule" },
  });
} else {
  await Bun.build({
    ...server,
    outdir: platform,
    naming: "start.js.tmp",
    // Large, and only a render check or on-demand TypeScript stripping loads them.
    external: ["playwright-core", "amaro"],
    // A folder as deep as every module of Leaf's that finds its files from its own.
    define: { "import.meta.dirname": JSON.stringify(import.meta.dirname) },
  });
  // `start.js` last, since commands run it from the moment it is there.
  for (const file of ["start.js.jsc", "start.js"])
    fs.renameSync(
      path.join(platform, file.replace("start.js", "start.js.tmp")),
      path.join(platform, file),
    );
}

// Last, since the first build after many updates has thousands of files to delete.
if (cached !== undefined) dropReplacedCopies();

/**
 * Delete each copy of Leaf that Claude Code has replaced and nothing uses. Claude Code
 * marks a replaced copy (`.orphaned_at`) and keeps it for 14 days, at about 70 MB a copy.
 * It marks a copy it is still installing too, and that one has no `.in_use/` yet, where
 * each Claude Code process that loads a copy holds a lease (`.in_use/<pid>`). A page
 * server or bridge can outlive that lease, and its arguments name its copy.
 *
 * Claude Code documents none of this. The session that started this build should hold a
 * lease on this copy, so where none does, leases can't be trusted and nothing is deleted.
 */
function dropReplacedCopies() {
  if (!isLeased(root)) return;
  const copies = path.dirname(root);
  const unleased = fs
    .globSync("*/.in_use", { cwd: copies })
    .map((leases) => path.join(copies, path.dirname(leases)))
    .filter(
      (copy) => fs.existsSync(path.join(copy, ".orphaned_at")) && !isLeased(copy),
    );
  // After the leases, so that a process whose session has just ended is seen here.
  const ps = Bun.spawnSync(["ps", "-axww", "-o", "args="]);
  if (!ps.success) return;
  const running = ps.stdout.toString();
  const unused = unleased.filter(
    (copy) => !running.includes(`/${path.basename(copy)}/`),
  );
  // `rm` goes on past a file it can't delete.
  if (unused.length > 0) Bun.spawnSync(["rm", "-rf", ...unused]);
}

function isLeased(copy: string) {
  return fs.globSync(".in_use/*", { cwd: copy }).some((lease) => {
    try {
      return process.kill(Number(path.basename(lease)), 0);
    } catch (error) {
      return (error as NodeJS.ErrnoException).code !== "ESRCH";
    }
  });
}
