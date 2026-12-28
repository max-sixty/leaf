/**
 * Runs an installed copy's compiled files (`compiled.ts`) in place of its source. Only
 * `start.js` imports this, since every module `server/main.ts` reaches names what it
 * imports in full (`build/vendor.mjs`).
 */
import * as fs from "node:fs";
import * as path from "node:path";
import { compiledFolder } from "./compiled";

/**
 * Run what was compiled from the copy this module is in, or return `false` where nothing
 * is yet. The first command to ask starts the build in the background, and commands run
 * from source until it is done, or for as long as this copy is installed where it fails.
 */
export const runCompiled = async () => {
  const folder = compiledFolder(path.resolve(import.meta.dirname, "../.."));
  if (folder === undefined) return false;
  const start = path.join(folder, "server/platform/start.js");
  if (fs.existsSync(start)) {
    await import(start);
    return true;
  }
  try {
    fs.mkdirSync(path.dirname(folder), { recursive: true });
    fs.mkdirSync(folder);
  } catch {
    // Another command started the build, or a sandbox lets this one write nothing there.
    return false;
  }
  const build = path.join(import.meta.dirname, "build.ts");
  Bun.spawn(
    [
      process.execPath,
      "--no-install",
      "--no-env-file",
      "--config=/dev/null",
      build,
      "cached",
    ],
    { detached: true, stdio: ["ignore", "ignore", "ignore"] },
  ).unref();
  return false;
};
