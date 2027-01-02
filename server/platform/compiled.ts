/**
 * Compiled-copy cache location and canonical kernel input rules/hashing shared
 * by `build.ts`, `join-runtime.ts`, and `shipped-js.ts` (`serving/runtime.ts`).
 *
 * Kept free of `effect` imports so `build.ts` and `run-compiled.ts` run on bare
 * Bun without `node_modules` or `--tsconfig-override`.
 *
 * Where an installed copy of Leaf keeps what `build.ts` compiles from it: a folder of the
 * user's cache, laid out as the copy is. Nothing is written into the copy itself, since
 * Codex stops running a plugin's hooks once any file of the plugin changes, until the
 * user approves them again.
 *
 * Claude Code and Codex install into `plugins/cache/`, and Antigravity into
 * `~/.gemini/config/plugins/`. Each puts an update in a folder it has just made, Codex and
 * Antigravity at the path the last one had. So the folder's inode and creation time name
 * the source it holds. Any other copy runs from source, since a `git pull` could change it
 * in place.
 */
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { tsToJsName } from "./ts-names";

export const KERNEL_REGISTRY = "runtime/kernel-registry.json";

export const KERNEL_TOP_FILES = ["leaf.js", "leaf.ts", KERNEL_REGISTRY] as const;

export const KERNEL_FOLDERS = ["runtime", "vendor", "widgets"] as const;

const isRegularFile = (filePath: string): boolean =>
  fs.statSync(filePath, { throwIfNoEntry: false })?.isFile() === true;

/** SHA-256 hex digest of raw bytes, shared by sync and `FileSystem`-backed kernel hashing. */
export const sha256Bytes = (data: Uint8Array): string => {
  const hasher = new Bun.CryptoHasher("sha256");
  hasher.update(data);
  return hasher.digest("hex");
};

/**
 * Record one candidate relative path under `browser/` in `inputs`, mapping its
 * served logical `.js` (or registry) path to its source file (`.js` wins over `.ts`,
 * `vendor/` excludes `.ts`, and `.d.ts` is ignored).
 */
export const recordKernelInput = (
  inputs: Map<string, string>,
  rel: string,
  folder?: (typeof KERNEL_FOLDERS)[number],
): void => {
  const logical =
    rel === KERNEL_REGISTRY || rel.endsWith(".js")
      ? rel
      : folder === "vendor"
        ? undefined
        : tsToJsName(rel);
  if (logical !== undefined && (rel.endsWith(".js") || !inputs.has(logical))) {
    inputs.set(logical, rel);
  }
};

/** The folder for what is compiled from the copy at `root`, whether or not it is there. */
export const compiledFolder = (root: string) => {
  if (!/\/(plugins\/cache|\.gemini\/config\/plugins)\//.test(root)) return undefined;
  const installed = fs.statSync(root, { throwIfNoEntry: false });
  if (installed === undefined) return undefined;
  const cache = Bun.env["XDG_CACHE_HOME"] || path.join(os.homedir(), ".cache");
  const name = `${installed.ino}-${installed.birthtimeMs}`;
  return path.resolve(cache, "leaf/compiled", name);
};

/**
 * Where `build.ts` puts the JavaScript of one of a copy's TypeScript files, in the folder
 * of what is compiled from that copy. The name is the source's hash, so a file that
 * changed has none.
 */
export const strippedFile = (folder: string, source: string) =>
  path.join(folder, "stripped", `${sha256Bytes(new TextEncoder().encode(source))}.js`);

/**
 * Map every kernel input under `browserDir` from its served logical path
 * (`leaf.js`, `runtime/kernel-registry.json`, and modules under `runtime/`,
 * `vendor/`, `widgets/`) to its on-disk source path (`.js` if present, else `.ts`).
 */
export const kernelInputs = (browserDir: string): Map<string, string> => {
  const inputs = new Map<string, string>();
  for (const candidate of KERNEL_TOP_FILES) {
    if (isRegularFile(path.join(browserDir, candidate))) {
      recordKernelInput(inputs, candidate);
    }
  }
  for (const folder of KERNEL_FOLDERS) {
    const dir = path.join(browserDir, folder);
    if (!fs.existsSync(dir)) continue;
    for (const entry of fs.readdirSync(dir, { encoding: "utf8", recursive: true })) {
      const rel = `${folder}/${entry.split(path.sep).join("/")}`;
      if (isRegularFile(path.join(browserDir, rel))) {
        recordKernelInput(inputs, rel, folder);
      }
    }
  }
  return inputs;
};

/**
 * Canonical SHA-256 hashes of `kernelInputs(browserDir)`, used by `joinRuntime`.
 * Effect callers (`serving/runtime.ts`) use `hashKernelInputsFromFs` in `shipped-js.ts`
 * so `LoadedCopyLayer` hashes its held in-memory copy instead of disk.
 */
export const hashKernelInputs = (
  browserDir: string,
  sources: ReadonlyMap<string, string> = kernelInputs(browserDir),
): Record<string, string> =>
  Object.fromEntries(
    [...sources.entries()]
      .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))
      .map(([logical, source]) => [
        logical,
        sha256Bytes(fs.readFileSync(path.join(browserDir, source))),
      ]),
  );
