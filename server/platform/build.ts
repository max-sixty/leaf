/**
 * Puts `server/main.ts` in one file, with its bytecode beside it. Bun otherwise reads and
 * compiles Leaf's source again for every command and hook, which is over half the time a
 * short one takes. It also joins the browser runtime's modules (`join-runtime.ts`), so a
 * page served to a phone opens sooner.
 *
 * An installed copy's first command runs this with the folder of the user's cache to
 * write to (`compiled.ts`), since bytecode serves only the Bun that made it (another
 * reads the JavaScript instead). leaf.page's image and a pull request's CI run it with
 * none, and it writes into the copy it is in, over `start.js`.
 */
import * as fs from "node:fs";
import * as path from "node:path";
import { compiledFolder } from "./compiled";
import { joinRuntime } from "./join-runtime";

const root = path.resolve(import.meta.dirname, "../..");
const cached = process.argv[2];
const to = cached ?? root;
const copyLink = "copy";

if (cached !== undefined) {
  fs.symlinkSync(root, path.join(cached, copyLink));
  const beside = path.dirname(cached);
  for (const folder of fs.readdirSync(beside).map((name) => path.join(beside, name))) {
    const link = path.join(folder, copyLink);
    // Its copy of Leaf has been updated or removed.
    if (!fs.existsSync(link) || compiledFolder(fs.readlinkSync(link)) !== folder)
      fs.rmSync(folder, { recursive: true, force: true });
  }
}

// leaf.page's image comes with the copy its pages were published with.
const kernel = path.join(to, "dist/kernel");
if (!fs.existsSync(kernel)) {
  process.chdir(path.join(root, "browser"));
  await joinRuntime(kernel);
}

const { outputs } = await Bun.build({
  entrypoints: [path.join(root, "server/main.ts")],
  target: "bun",
  format: "cjs",
  bytecode: true,
  tsconfig: path.join(root, "server/vendor/tsconfig.json"),
  // Large, and only a render check loads it.
  external: ["playwright-core"],
  // A folder as deep as every module of Leaf's that finds its files from its own.
  define: { "import.meta.dirname": JSON.stringify(import.meta.dirname) },
});
const platform = path.join(to, "server/platform");
fs.mkdirSync(platform, { recursive: true });
// `start.js` last and whole, since commands run it from the moment it is there.
for (const [kind, file] of [
  ["bytecode", "start.js.jsc"],
  ["entry-point", "start.js"],
] as const) {
  const output = outputs.find((each) => each.kind === kind);
  if (!output) throw new Error(`Bun made no ${kind}, as for a module with import.meta`);
  const made = path.join(platform, `${file}.tmp`);
  fs.writeFileSync(made, new Uint8Array(await output.arrayBuffer()), { flush: true });
  fs.renameSync(made, path.join(platform, file));
}
