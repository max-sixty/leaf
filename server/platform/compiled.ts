/**
 * Where an installed copy of Leaf keeps what `build.ts` compiles from it: a folder of the
 * user's cache, laid out as the copy is. Nothing is written into the copy itself, since
 * Codex stops running a plugin's hooks once any file of the plugin changes, until the
 * user approves them again.
 *
 * Claude Code and Codex install into `plugins/cache/`, and put each update in a folder
 * they have just made, Codex at the path the last one had. So the folder's inode and
 * creation time name the source it holds. Any other copy runs from source, since a
 * `git pull` could change it in place.
 */
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";

/** The folder for what is compiled from the copy at `root`, whether or not it is there. */
export const compiledFolder = (root: string) => {
  if (!root.includes("/plugins/cache/")) return undefined;
  const installed = fs.statSync(root, { throwIfNoEntry: false });
  if (installed === undefined) return undefined;
  const cache = Bun.env["XDG_CACHE_HOME"] || path.join(os.homedir(), ".cache");
  const name = `${installed.ino}-${installed.birthtimeMs}`;
  return path.resolve(cache, "leaf/compiled", name);
};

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
