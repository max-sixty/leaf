/**
 * Compiled-copy cache location and canonical kernel input hashing shared by
 * `build.ts`, `join-runtime.ts`, and `serving/runtime.ts`.
 *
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

/** Map a transpilable `.ts` path (excluding `.d.ts`) to its logical `.js` path, or `undefined`. */
export const tsToJsName = (name: string): string | undefined =>
  name.endsWith(".ts") && !name.endsWith(".d.ts")
    ? `${name.slice(0, -3)}.js`
    : undefined;

export const KERNEL_REGISTRY = "runtime/kernel-registry.json";

const KERNEL_FOLDERS = ["runtime", "vendor", "widgets"] as const;

const isRegularFile = (filePath: string): boolean =>
  fs.statSync(filePath, { throwIfNoEntry: false })?.isFile() === true;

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
 * Map every kernel input under `browserDir` from its served logical path
 * (`leaf.js`, `runtime/kernel-registry.json`, and modules under `runtime/`,
 * `vendor/`, `widgets/`) to its on-disk source path (`.js` if present, else `.ts`).
 */
export const kernelInputs = (browserDir: string): Map<string, string> => {
  const inputs = new Map<string, string>();
  const record = (logical: string, source: string) => {
    if (source.endsWith(".js") || !inputs.has(logical)) inputs.set(logical, source);
  };
  for (const candidate of ["leaf.js", "leaf.ts", KERNEL_REGISTRY]) {
    if (!isRegularFile(path.join(browserDir, candidate))) continue;
    record(tsToJsName(candidate) ?? candidate, candidate);
  }
  for (const folder of KERNEL_FOLDERS) {
    const dir = path.join(browserDir, folder);
    if (!fs.existsSync(dir)) continue;
    for (const entry of fs.readdirSync(dir, { encoding: "utf8", recursive: true })) {
      const rel = `${folder}/${entry.split(path.sep).join("/")}`;
      if (!isRegularFile(path.join(browserDir, rel))) continue;
      const logical = rel.endsWith(".js")
        ? rel
        : folder === "vendor"
          ? undefined
          : tsToJsName(rel);
      if (logical !== undefined) record(logical, rel);
    }
  }
  return inputs;
};

/**
 * Canonical SHA-256 hashes of `kernelInputs(browserDir)`, shared by `joinRuntime`
 * and `serving/runtime.ts:readKernelIfCurrent`.
 */
export const hashKernelInputs = (
  browserDir: string,
  sources: ReadonlyMap<string, string> = kernelInputs(browserDir),
): Record<string, string> =>
  Object.fromEntries(
    [...sources.entries()]
      .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))
      .map(([logical, source]) => {
        const hasher = new Bun.CryptoHasher("sha256");
        hasher.update(fs.readFileSync(path.join(browserDir, source)));
        return [logical, hasher.digest("hex")];
      }),
  );
