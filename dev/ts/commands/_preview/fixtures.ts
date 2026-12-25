/**
 * Authored fixture reading, pinned asset lookup, companion data/media resolution,
 * TypeScript compilation, and page preparation for `leaf-dev preview`.
 *
 * Uses `server/`'s HTML, CSS, data, transaction, and observation modules directly
 * in-process. Product documents (`docs/*.html`) and the generated corpus
 * (`examples/corpus.html`) delegate their composition to their canonical Python
 * owners (`leaf_dev.docs` and `leaf_dev.corpus`) only when previewed.
 */
import { spawnSync } from "node:child_process";
import {
  cpSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  realpathSync,
  renameSync,
  rmSync,
  statSync,
  writeFileSync,
} from "node:fs";
import os from "node:os";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { Data, Effect, FileSystem, Path, Predicate, Result, Schema } from "effect";
import { FileLock } from "../../../../server/platform/file-lock.ts";
import { RefusedError } from "../../../../server/platform/refusals.ts";
import { readEnv, STDIN_PIPED_ENV } from "../../../../server/platform/util.ts";
import { authoredFiles } from "../../../../server/records/activation.ts";
import { readEvents } from "../../../../server/records/events.ts";
import { appendObservations } from "../../../../server/records/observations.ts";
import { workingDataBindings } from "../../../../server/records/page-data.ts";
import { withPageTransaction } from "../../../../server/records/transaction.ts";
import { analyzeCss } from "../../../../server/source/css.ts";
import { readData } from "../../../../server/source/data.ts";
import {
  linksWithRel,
  parseSourceDocument,
  type SourceDocument,
} from "../../../../server/source/html.ts";
import {
  HTML_NAME_RE,
  readLayerPackagesRaw,
  readPageCandidate,
} from "../../../../server/source/layer.ts";
import { listRevisions, RevisionCache } from "../../../../server/source/revisions.ts";
import {
  MEDIA_DIGEST,
  MEDIA_DIR,
  MEDIA_TYPES,
  resolveDependency,
} from "../../../../server/source/urls.ts";
import { sha256Hex } from "../../../../server/storage/state-home.ts";
import { REPO_ROOT } from "../../lib/repo.ts";

export const ASSETS_LOCK = ".config/leaf-assets.json";
const WORKED_EXAMPLES = "examples";
const DEVELOPER_GALLERIES = path.join(WORKED_EXAMPLES, "developer");
const PRODUCT_DOCS = "docs";
const CORPUS = path.join(WORKED_EXAMPLES, "corpus.html");
const SOURCE_DIRS = [
  WORKED_EXAMPLES,
  DEVELOPER_GALLERIES,
  path.join("tests", "fixtures", "pages"),
] as const;
export const DEFAULT_PACKAGES = path.join(REPO_ROOT, "examples", "layer.json");
const PAGE_FILES_DIR = "files";
const PRIOR_VERSION_RE = /\.v([1-9][0-9]*)$/;

export interface CaptureSpec {
  readonly file?: string | undefined;
  readonly asset?: string | undefined;
  readonly lines?: string | undefined;
  readonly format?: string | undefined;
}

export interface DataOperation {
  readonly kind: "capture" | "seed";
  readonly source: string;
  readonly value: unknown;
}

export interface PageFixture {
  readonly source: string;
  readonly boundFiles: string | null;
  readonly bindings: Readonly<Record<string, string>>;
  readonly packages: ReadonlyArray<string>;
  readonly media: string;
  readonly data: ReadonlyArray<DataOperation>;
  readonly versions: ReadonlyArray<string>;
  readonly seed: string | null;
  readonly runtime: string;
  readonly env?: Readonly<Record<string, string>> | undefined;
}

export interface PreparedPage {
  readonly dataSources: number;
  readonly versions: number;
}

export class PreviewError extends Data.TaggedError("PreviewError")<{
  readonly message: string;
  readonly cause?: unknown;
}> {}

/** A `leaf` CLI invocation exited nonzero after printing its diagnostic. */
export class LeafFailed extends Data.TaggedError("LeafFailed")<{
  readonly message: string;
  readonly returncode: number;
}> {}

export type PreviewFailure = PreviewError | LeafFailed;

export const formatError = (error: unknown): string => {
  if (error instanceof RefusedError) return error.reason;
  if (error instanceof PreviewError || error instanceof LeafFailed) {
    return error.message;
  }
  if (error instanceof Error) return error.message;
  return String(error);
};

export const toPreviewError = (cause: unknown): PreviewError =>
  cause instanceof PreviewError
    ? cause
    : new PreviewError({ message: formatError(cause), cause });

export const toPreviewFailure = (cause: unknown): PreviewFailure =>
  cause instanceof LeafFailed ? cause : toPreviewError(cause);

export type LeafRunner = (
  args: ReadonlyArray<string>,
  inputText?: string,
) => Effect.Effect<string, PreviewFailure>;

const CaptureSpecSchema = Schema.Struct({
  file: Schema.optionalKey(Schema.String),
  asset: Schema.optionalKey(Schema.String),
  lines: Schema.optionalKey(Schema.String),
  format: Schema.optionalKey(Schema.String),
});

const DataCompanionSchema = Schema.StructWithRest(
  Schema.Struct({
    $captures: Schema.optionalKey(Schema.Record(Schema.String, CaptureSpecSchema)),
  }),
  [Schema.Record(Schema.String, Schema.Unknown)],
);

export const isFile = (target: string): boolean => {
  try {
    return statSync(target).isFile();
  } catch {
    return false;
  }
};

export const isDir = (target: string): boolean => {
  try {
    return statSync(target).isDirectory();
  } catch {
    return false;
  }
};

/** Resolve `target` through symlinks when possible, falling back to `path.resolve`. */
export const safeRealPath = (target: string): string => {
  try {
    return realpathSync(target);
  } catch {
    const resolved = path.resolve(target);
    const parent = path.dirname(resolved);
    if (parent !== resolved && existsSync(parent)) {
      try {
        return path.join(realpathSync(parent), path.basename(resolved));
      } catch {
        return resolved;
      }
    }
    return resolved;
  }
};

/** Walk all files beneath `dir`, sorted by POSIX relative path (empty if `dir` is absent). */
export const walkFiles = (dir: string): Array<string> => {
  if (!isDir(dir)) return [];
  const out: Array<string> = [];
  const visit = (current: string): void => {
    const entries = readdirSync(current, { withFileTypes: true }).sort((a, b) =>
      a.name < b.name ? -1 : a.name > b.name ? 1 : 0,
    );
    for (const entry of entries) {
      const full = path.join(current, entry.name);
      if (entry.isDirectory()) {
        visit(full);
      } else if (entry.isFile() || (entry.isSymbolicLink() && isFile(full))) {
        out.push(full);
      }
    }
  };
  visit(dir);
  return out;
};

/** Replace file stem suffix (e.g. `foo.html` -> `foo.data.json`). */
export const withSuffix = (filePath: string, suffix: string): string => {
  const ext = path.extname(filePath);
  const base = ext ? filePath.slice(0, -ext.length) : filePath;
  return `${base}${suffix}`;
};

export const fileStem = (filePath: string): string =>
  path.basename(filePath, path.extname(filePath));

const seedLog = (source: string): string => withSuffix(source, ".jsonl");
export const dataFile = (source: string): string => withSuffix(source, ".data.json");
export const pageFiles = (source: string): string => withSuffix(source, ".page");
const boundFiles = (source: string): string => withSuffix(source, ".files");
const bindingsFile = (source: string): string => withSuffix(source, ".files.json");

// --- Pinned assets (`max-sixty/leaf-assets`) ---

export const assetsCacheDir: Effect.Effect<string> = Effect.gen(function* () {
  const explicit = yield* readEnv("LEAF_ASSETS_CACHE");
  if (explicit) return path.resolve(explicit);
  const xdg = yield* readEnv("XDG_CACHE_HOME");
  const base = xdg && xdg.length > 0 ? xdg : path.join(os.homedir(), ".cache");
  return path.join(base, "leaf-dev", "leaf-assets");
});

/** Nearest ancestor checkout holding `.config/leaf-assets.json`, or `null`. */
export const assetsCheckout = (target: string): string | null => {
  let current = path.dirname(path.resolve(target));
  while (true) {
    if (isFile(path.join(current, ASSETS_LOCK))) return current;
    const parent = path.dirname(current);
    if (parent === current) return null;
    current = parent;
  }
};

const runCmd = (
  cmd: string,
  args: ReadonlyArray<string>,
  options: {
    readonly cwd?: string;
    readonly input?: string | Uint8Array;
    readonly env?: Readonly<Record<string, string | undefined>>;
  } = {},
): string => {
  const baseEnv: Record<string, string | undefined> = {
    ...(options.env ?? process.env),
  };
  if (options.input !== undefined) {
    baseEnv[STDIN_PIPED_ENV] = "1";
  } else {
    delete baseEnv[STDIN_PIPED_ENV];
  }
  const res = spawnSync(cmd, args, {
    cwd: options.cwd,
    input: options.input,
    env: baseEnv as NodeJS.ProcessEnv,
    encoding: "utf8",
    maxBuffer: 64 * 1024 * 1024,
  });
  if (res.status !== 0) {
    const detail = `${res.stdout ?? ""}${res.stderr ?? ""}`.trim();
    throw new Error(detail || `${cmd} ${args.join(" ")} failed`);
  }
  return res.stdout ?? "";
};

/** Return the cached asset tree pinned by `checkoutRoot`, downloading on a miss. */
const pinnedAssets = (
  checkoutRoot: string = REPO_ROOT,
): Effect.Effect<string, PreviewError, FileLock> =>
  Effect.gen(function* () {
    const lockText = yield* Effect.try({
      try: () => readFileSync(path.join(checkoutRoot, ASSETS_LOCK), "utf8"),
      catch: (cause) =>
        new PreviewError({
          message: `could not read ${path.join(checkoutRoot, ASSETS_LOCK)}: ${formatError(cause)}`,
          cause,
        }),
    });
    const locked = JSON.parse(lockText) as { repository: string; revision: string };
    const cacheRoot = yield* assetsCacheDir;
    const target = path.join(cacheRoot, locked.revision);
    if (isDir(target)) return target;

    mkdirSync(cacheRoot, { recursive: true });
    const fileLock = yield* FileLock;
    yield* fileLock
      .withLock(path.join(cacheRoot, `${locked.revision}.lock`), () =>
        Effect.try({
          try: () => {
            if (isDir(target)) return;
            const url = `https://github.com/${locked.repository}.git`;
            const raw = mkdtempSync(path.join(cacheRoot, ".fetch-"));
            try {
              const payload = path.join(raw, "payload");
              const gitDir = path.join(raw, "repository.git");
              mkdirSync(payload, { recursive: true });
              runCmd("git", ["init", "--bare", gitDir], { cwd: raw });
              runCmd("git", ["fetch", "--depth", "1", url, locked.revision], {
                cwd: gitDir,
              });
              const archive = path.join(raw, "assets.tar");
              runCmd(
                "git",
                [
                  "-c",
                  `core.attributesFile=${os.devNull}`,
                  "-c",
                  "core.autocrlf=false",
                  "archive",
                  "--worktree-attributes",
                  `--output=${archive}`,
                  locked.revision,
                ],
                { cwd: gitDir },
              );
              runCmd("tar", ["-xf", archive, "-C", payload], { cwd: raw });
              renameSync(payload, target);
            } finally {
              rmSync(raw, { recursive: true, force: true });
            }
          },
          catch: (cause) =>
            new PreviewError({
              message: `could not fetch https://github.com/${locked.repository}.git at ${locked.revision}: ${formatError(cause)}`,
              cause,
            }),
        }),
      )
      .pipe(Effect.mapError(toPreviewError));
    return target;
  });

const pinnedCopy = (
  targetPath: string,
): Effect.Effect<string | null, PreviewError, FileLock> =>
  Effect.gen(function* () {
    const checkout = assetsCheckout(targetPath);
    if (checkout === null) return null;
    const assets = yield* pinnedAssets(checkout);
    return path.join(assets, path.relative(checkout, path.resolve(targetPath)));
  });

// --- TypeScript compilation (`build/typescript.mjs`) ---

const typescriptBuildPath: Effect.Effect<string> = Effect.map(
  readEnv("LEAF_TYPESCRIPT_BUILD"),
  (envPath) => envPath || path.join(REPO_ROOT, "build", "typescript.mjs"),
);

interface TypescriptBuildModule {
  readonly typescriptModules: (directory?: string) => Promise<Array<string>>;
  readonly typescriptOutputs: (directory?: string) => Promise<Map<string, Buffer>>;
  readonly staleCompiledModules: (
    outputs: Map<string, Buffer>,
    directory?: string,
  ) => Promise<Array<string>>;
}

const loadTypescriptBuild: Effect.Effect<TypescriptBuildModule, PreviewError> =
  Effect.gen(function* () {
    const buildPath = yield* typescriptBuildPath;
    return yield* Effect.tryPromise({
      try: () => import(pathToFileURL(buildPath).href) as Promise<TypescriptBuildModule>,
      catch: (cause) =>
        new PreviewError({
          message: `could not load ${buildPath}: ${formatError(cause)}`,
          cause,
        }),
    });
  });

/** Compile changed `.ts` modules in `runtime` to their sibling `.js` files. */
export const compileTypescript = (
  runtime: string = REPO_ROOT,
): Effect.Effect<void, PreviewError> =>
  Effect.gen(function* () {
    if (!isFile(path.join(runtime, "build", "typescript.mjs"))) return;
    const mod = yield* loadTypescriptBuild;
    yield* Effect.tryPromise({
      try: async () => {
        const outputs = await mod.typescriptOutputs(runtime);
        const stale = await mod.staleCompiledModules(outputs, runtime);
        for (const name of stale) {
          rmSync(path.join(runtime, name), { force: true });
        }
        for (const [name, expected] of outputs) {
          const dest = path.join(runtime, name);
          let existing: Buffer | undefined;
          try {
            existing = readFileSync(dest);
          } catch {
            existing = undefined;
          }
          if (existing !== undefined && Buffer.compare(existing, expected) === 0) {
            continue;
          }
          writeFileSync(dest, expected);
        }
      },
      catch: toPreviewError,
    });
  });

/** Resolved `.ts` source modules that `build/typescript.mjs` compiles in `runtime`. */
export const typescriptModules = (
  runtime: string = REPO_ROOT,
): Effect.Effect<Array<string>, PreviewError> =>
  Effect.gen(function* () {
    if (!isFile(path.join(runtime, "build", "typescript.mjs"))) return [];
    const mod = yield* loadTypescriptBuild;
    return yield* Effect.tryPromise({
      try: async () =>
        (await mod.typescriptModules(runtime)).map((rel) =>
          safeRealPath(path.join(runtime, rel)),
        ),
      catch: toPreviewError,
    });
  });

// --- Source catalog, companions, and product/corpus composition ---

const isProductDocument = (filePath: string): boolean => {
  const resolved = path.resolve(filePath);
  const checkout = assetsCheckout(resolved);
  return checkout !== null && path.dirname(resolved) === path.join(checkout, PRODUCT_DOCS);
};

const corpusSourceRoot = (filePath: string): string | null => {
  const resolved = path.resolve(filePath);
  const suffix = `${path.sep}${CORPUS}`;
  if (!resolved.endsWith(suffix)) return null;
  return resolved.slice(0, -suffix.length);
};

const runLeafDevPython = (code: string, args: ReadonlyArray<string>): string =>
  runCmd("uv", ["run", "--frozen", "--project", REPO_ROOT, "python", "-c", code, ...args], {
    cwd: REPO_ROOT,
  });

/** Materialize a generated corpus fixture before reading its markup and companions. */
export const refreshComposition = (source: string): Effect.Effect<void, PreviewError> =>
  Effect.try({
    try: () => {
      const root = corpusSourceRoot(source);
      if (root === null) return;
      runLeafDevPython(
        "import sys; from pathlib import Path; from leaf_dev import corpus; corpus.generate(Path(sys.argv[1]))",
        [root],
      );
    },
    catch: toPreviewError,
  });

/** The authored markup installed for one version, composing product docs from their owners. */
const authoredMarkup = (
  source: string,
  assets?: string | null,
): Effect.Effect<string, PreviewError> =>
  Effect.try({
    try: () => {
      const resolved = path.resolve(source);
      if (!isProductDocument(resolved)) {
        return readFileSync(resolved, "utf8");
      }
      return runLeafDevPython(
        "import sys; from pathlib import Path; from leaf_dev import docs; " +
          "p = Path(sys.argv[1]); a = Path(sys.argv[2]) if sys.argv[2] else None; " +
          "sys.stdout.write(docs.compose(p, p.read_text(encoding='utf-8'), assets=a))",
        [resolved, assets ?? ""],
      );
    },
    catch: toPreviewError,
  });

/** Composition inputs besides `source` and the asset pin, plus discovery trees. */
export const compositionInputs = (
  source: string,
): Effect.Effect<
  readonly [ReadonlyArray<string>, ReadonlyArray<string>],
  PreviewError
> =>
  Effect.try({
    try: (): readonly [ReadonlyArray<string>, ReadonlyArray<string>] => {
      const resolved = path.resolve(source);
      const corpusRoot = corpusSourceRoot(resolved);
      if (corpusRoot !== null) {
        const out = runLeafDevPython(
          "import json, sys; from pathlib import Path; from leaf_dev import corpus; " +
            "ins, trees = corpus.composition_inputs(Path(sys.argv[1])); " +
            "print(json.dumps([[str(p) for p in ins], [str(p) for p in trees]]))",
          [corpusRoot],
        );
        return JSON.parse(out) as [Array<string>, Array<string>];
      }
      if (isProductDocument(resolved)) {
        const out = runLeafDevPython(
          "import json, sys; from pathlib import Path; from leaf_dev import docs; " +
            "print(json.dumps([str(p) for p in docs.inputs(Path(sys.argv[1]))]))",
          [resolved],
        );
        return [JSON.parse(out) as Array<string>, []];
      }
      return [[], []];
    },
    catch: toPreviewError,
  });

const authoredSources = (
  root: string,
  directories: ReadonlyArray<string>,
): Array<string> => {
  const corpusPath = path.join(root, CORPUS);
  const found: Array<string> = [];
  for (const dir of directories) {
    const fullDir = path.join(root, dir);
    if (!isDir(fullDir)) continue;
    for (const name of readdirSync(fullDir).sort()) {
      if (!name.endsWith(".html")) continue;
      const full = path.join(fullDir, name);
      if (full !== corpusPath && isFile(full)) found.push(full);
    }
  }
  return found;
};

/** Resolve an example, developer gallery, regression fixture, product doc, or `corpus`. */
export const namedSource = (
  name: string,
  root: string = REPO_ROOT,
): Effect.Effect<string, PreviewError> =>
  Effect.gen(function* () {
    const stem = name.endsWith(".html") ? name.slice(0, -5) : name;
    const corpusPath = path.join(root, CORPUS);
    const all = [
      corpusPath,
      ...authoredSources(root, [...SOURCE_DIRS, PRODUCT_DOCS]),
    ];
    const found = all.filter((p) => fileStem(p) === stem);
    if (found.length > 1) {
      return yield* new PreviewError({
        message: `${stem} names more than one source: ${found.join(", ")}`,
      });
    }
    if (found.length === 0) {
      const names = [...new Set(all.map(fileStem))].sort();
      return yield* new PreviewError({
        message: `no source named ${stem}; available: ${names.join(", ")}`,
      });
    }
    const chosen = found[0]!;
    if (chosen === corpusPath) {
      yield* refreshComposition(chosen);
    }
    return chosen;
  });

/** Page-owned companion directories in copy order: pinned assets first, then local `.page/`. */
const pageFileTrees = (
  source: string,
  assets?: string | null,
): Effect.Effect<Array<string>, PreviewError, FileLock> =>
  Effect.gen(function* () {
    const companion = pageFiles(source);
    const checkout = assetsCheckout(companion);
    let stored: string | null = null;
    if (checkout !== null) {
      const assetRoot = assets ?? (yield* pinnedAssets(checkout));
      stored = path.join(assetRoot, path.relative(checkout, path.resolve(companion)));
    }
    return [stored, companion].filter(
      (tree): tree is string => tree !== null && isDir(tree),
    );
  });

const fileBindings = (source: string): Record<string, string> => {
  const companion = bindingsFile(source);
  if (!existsSync(companion)) return {};
  const filesDir = boundFiles(source);
  const bindings = JSON.parse(readFileSync(companion, "utf8")) as Record<
    string,
    string
  >;
  for (const [binding, rel] of Object.entries(bindings)) {
    if (!isFile(path.join(filesDir, rel))) {
      throw new Error(`${companion}: ${binding} names ${rel}, not in ${filesDir}`);
    }
  }
  return bindings;
};

const exampleVersions = (source: string): Array<string> => {
  const versionsDir = path.join(path.dirname(source), "versions");
  const stem = fileStem(source);
  const prefix = `${stem}.v`;
  const priors: Array<{ readonly num: number; readonly file: string }> = [];
  if (isDir(versionsDir)) {
    for (const name of readdirSync(versionsDir)) {
      if (!name.startsWith(prefix) || !name.endsWith(".html")) continue;
      const match = PRIOR_VERSION_RE.exec(name.slice(0, -5));
      if (match === null) continue;
      priors.push({ num: Number(match[1]), file: path.join(versionsDir, name) });
    }
  }
  priors.sort((a, b) => a.num - b.num);
  const numbers = priors.map((p) => p.num);
  const expected = priors.map((_, i) => i + 1);
  if (numbers.some((n, i) => n !== expected[i])) {
    throw new Error(
      `${path.basename(source)}: prior versions must run v1 to v${priors.length} without a gap, found [${numbers.join(", ")}]`,
    );
  }
  return [...priors.map((p) => p.file), source];
};

export const dataCompanion = (
  source: string,
): { readonly captures: Record<string, CaptureSpec>; readonly literals: Record<string, unknown> } => {
  const companion = dataFile(source);
  if (!existsSync(companion)) return { captures: {}, literals: {} };
  const raw: unknown = JSON.parse(readFileSync(companion, "utf8"));
  const decoded = Schema.decodeUnknownResult(DataCompanionSchema)(raw);
  if (Result.isFailure(decoded)) {
    throw new Error(`${companion}: ${decoded.failure.message}`);
  }
  const obj = raw as Record<string, unknown>;
  const captures: Record<string, CaptureSpec> = {};
  const rawCaptures = obj["$captures"];
  if (Predicate.isObject(rawCaptures)) {
    for (const [name, entry] of Object.entries(rawCaptures)) {
      const spec = entry as CaptureSpec;
      if (typeof spec.file !== "string" && typeof spec.asset !== "string") {
        throw new Error(`${companion}: $captures.${name} must declare 'file' or 'asset'`);
      }
      captures[name] = spec;
    }
  }
  const literals: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(obj)) {
    if (key !== "$captures") literals[key] = value;
  }
  return { captures, literals };
};

export const captureFile = (
  source: string,
  spec: CaptureSpec,
): Effect.Effect<string, PreviewError, FileLock> =>
  Effect.gen(function* () {
    if (spec.asset !== undefined) {
      const pinned = yield* pinnedCopy(path.join(path.dirname(source), spec.asset));
      if (pinned === null) {
        return yield* new PreviewError({
          message: `asset capture '${spec.asset}' requires a checkout pinning assets`,
        });
      }
      return pinned;
    }
    return path.join(path.dirname(source), spec.file!);
  });

const patchManifest = (
  patch: string,
  runtime: string,
  env?: Readonly<Record<string, string>>,
): unknown => {
  const scriptsDir = path.join(runtime, "packages", "diff", "scripts");
  const scripts = readdirSync(scriptsDir).filter((name) =>
    name.startsWith("patch_manifest."),
  );
  if (scripts.length !== 1) {
    throw new Error(`expected one patch_manifest.* script in ${scriptsDir}`);
  }
  const out = runCmd(
    path.join(runtime, "bin", "leaf"),
    ["package", "run", "diff", scripts[0]!],
    { input: patch, ...(env !== undefined ? { env } : {}) },
  );
  return JSON.parse(out);
};

const splitLinesKeepEnds = (text: string): Array<string> =>
  text.match(/[^\r\n]*(?:\r\n|\n|\r)|[^\r\n]+/g) ?? [];

const capturedValue = (
  file: string,
  spec: CaptureSpec,
  runtime: string = REPO_ROOT,
  env?: Readonly<Record<string, string>>,
): unknown => {
  const text = readFileSync(file, "utf8");
  if (spec.format === "json") return JSON.parse(text);
  if (spec.format === "unified-diff") {
    if (spec.lines !== undefined) {
      throw new Error(
        `${file}: a unified-diff capture takes the whole patch, not lines ${spec.lines}`,
      );
    }
    return patchManifest(text, runtime, env);
  }
  if (spec.lines === undefined) return text;
  const [rawStart, rawEnd] = spec.lines.split(":");
  const start = Number.parseInt(rawStart ?? "", 10);
  const end = Number.parseInt(rawEnd ?? "", 10);
  const selected = splitLinesKeepEnds(text).slice(start - 1, end);
  if (selected.length !== end - start + 1) {
    throw new Error(`${file}: lines ${spec.lines} run past the file's end`);
  }
  return selected.join("");
};

const dataOperations = (
  source: string,
  runtime: string = REPO_ROOT,
  env?: Readonly<Record<string, string>>,
): Effect.Effect<Array<DataOperation>, PreviewError, FileLock> =>
  Effect.gen(function* () {
    const { captures, literals } = yield* Effect.try({
      try: () => dataCompanion(source),
      catch: toPreviewError,
    });
    const ops: Array<DataOperation> = [];
    for (const [name, spec] of Object.entries(captures)) {
      const file = yield* captureFile(source, spec);
      const value = yield* Effect.try({
        try: () => capturedValue(file, spec, runtime, env),
        catch: toPreviewError,
      });
      ops.push({ kind: "capture", source: name, value });
    }
    for (const [name, value] of Object.entries(literals)) {
      ops.push({ kind: "seed", source: name, value });
    }
    return ops;
  });

export const literalSeeds = (fixture: PageFixture): Array<DataOperation> =>
  fixture.data.filter((op) => op.kind !== "capture");

// --- Package & media resolution ---

const directoryManifestCandidates = (source: string): Array<string> => {
  const parent = path.dirname(source);
  const candidates = [path.join(parent, "layer.json")];
  const suffix = `${path.sep}${DEVELOPER_GALLERIES}`;
  if (path.resolve(parent).endsWith(suffix)) {
    candidates.push(path.join(path.dirname(parent), "layer.json"));
  }
  return candidates;
};

export const sourceManifestCandidates = (source: string): Array<string> => [
  withSuffix(source, ".layer.json"),
  ...directoryManifestCandidates(source),
];

export const sourceManifest = (source: string): string | null =>
  sourceManifestCandidates(source).find(isFile) ?? null;

export const sourcePackages = (
  source: string,
  base: string = REPO_ROOT,
): Effect.Effect<Array<string>, PreviewError, FileSystem.FileSystem | Path.Path> =>
  Effect.gen(function* () {
    const pageDir = path.dirname(source);
    const recorded = yield* readLayerPackagesRaw(pageDir).pipe(
      Effect.mapError(toPreviewError),
    );
    if (recorded !== null) {
      return recorded.map((value) =>
        HTML_NAME_RE.test(value)
          ? value
          : path.relative(base, path.resolve(pageDir, value)).split(path.sep).join("/"),
      );
    }
    const manifest = sourceManifest(source) ?? DEFAULT_PACKAGES;
    return yield* Effect.try({
      try: () => JSON.parse(readFileSync(manifest, "utf8")) as Array<string>,
      catch: toPreviewError,
    });
  });

export const mediaManifest = (source: string): string | null => {
  const found = directoryManifestCandidates(source).find(isFile);
  if (found !== undefined) return found;
  const checkout = assetsCheckout(path.resolve(source));
  if (checkout !== null) {
    return path.join(checkout, path.relative(REPO_ROOT, DEFAULT_PACKAGES));
  }
  return null;
};

const layerMedia = (
  manifest: string,
): Effect.Effect<string | null, PreviewError, FileLock> =>
  Effect.gen(function* () {
    const media = path.join(path.dirname(manifest), "media");
    if (isDir(media)) return media;
    return yield* pinnedCopy(media);
  });

export const mediaSource = (
  source: string,
): Effect.Effect<string, PreviewError, FileLock> =>
  Effect.gen(function* () {
    const local = path.join(path.dirname(source), "media");
    if (isDir(local)) return local;
    const manifest = mediaManifest(source);
    if (manifest === null) return local;
    return (yield* layerMedia(manifest)) ?? local;
  });

export const packageSelectionArgs = (packages: ReadonlyArray<string>): Array<string> =>
  packages.length > 0
    ? packages.flatMap((pkg) => ["--package", pkg])
    : ["--no-packages"];

export const readFixture = (
  source: string,
  options: {
    readonly runtime?: string;
    readonly env?: Readonly<Record<string, string>>;
    readonly base?: string;
  } = {},
): Effect.Effect<PageFixture, PreviewError, FileSystem.FileSystem | Path.Path | FileLock> =>
  Effect.gen(function* () {
    const runtime = options.runtime ?? REPO_ROOT;
    const base = options.base ?? REPO_ROOT;
    const seed = seedLog(source);
    const bound = boundFiles(source);
    const bindings = yield* Effect.try({
      try: () => fileBindings(source),
      catch: toPreviewError,
    });
    const versions = yield* Effect.try({
      try: () => exampleVersions(source),
      catch: toPreviewError,
    });
    const packages = yield* sourcePackages(source, base);
    const media = yield* mediaSource(source);
    const data = yield* dataOperations(source, runtime, options.env);
    return {
      source,
      boundFiles: isDir(bound) ? bound : null,
      bindings,
      packages,
      media,
      data,
      versions,
      seed: isFile(seed) ? seed : null,
      runtime,
      env: options.env,
    };
  });

// --- Media, authored inputs, data refresh, seed admission, and page preparation ---

export const copyMedia = (mediaDir: string, pageDir: string): void => {
  for (const full of walkFiles(mediaDir)) {
    const rel = path.relative(mediaDir, full);
    const target = path.join(pageDir, "media", rel);
    if (!existsSync(target)) {
      mkdirSync(path.dirname(target), { recursive: true });
      cpSync(full, target);
    } else if (Buffer.compare(readFileSync(target), readFileSync(full)) !== 0) {
      throw new Error(
        `media/${rel.split(path.sep).join("/")} has different bytes in the preview; use a new filename to preserve historical revisions`,
      );
    }
  }
};

/** Authored files installed for `source`: composed `index.html` and `.page/` companions. */
export const incomingFiles = (
  source: string,
): Effect.Effect<
  Map<string, Uint8Array>,
  PreviewError,
  FileSystem.FileSystem | Path.Path | FileLock
> =>
  Effect.gen(function* () {
    const trees = yield* pageFileTrees(source);
    const files = new Map<string, Uint8Array>();
    for (const tree of trees) {
      const treeFiles = yield* authoredFiles(source, tree).pipe(
        Effect.mapError(toPreviewError),
      );
      for (const [name, data] of treeFiles) files.set(name, data);
    }
    const markup = yield* authoredMarkup(source);
    files.set("index.html", new TextEncoder().encode(markup));
    return files;
  });

const mediaName = (data: Uint8Array, suffix: string): string =>
  sha256Hex(data).slice(0, MEDIA_DIGEST) + suffix.toLowerCase();

const EMPTY_PUBLIC_MODULES: ReadonlySet<string> = new Set();

const collectMediaRefs = (
  pageDir: string,
  documents: ReadonlyArray<string>,
): ReadonlySet<string> => {
  const mediaRefs = new Set<string>();
  const pageSheets = new Set<string>();
  const recordTarget = (specifier: string, base: string): void => {
    const resolved = resolveDependency(specifier, base, EMPTY_PUBLIC_MODULES);
    if (Result.isFailure(resolved) || resolved.success === null) return;
    if (resolved.success.startsWith(`/${MEDIA_DIR}/`)) {
      mediaRefs.add(resolved.success.slice(MEDIA_DIR.length + 2));
    } else if (
      resolved.success.startsWith("/page/") &&
      resolved.success.endsWith(".css")
    ) {
      pageSheets.add(resolved.success);
    }
  };
  const visitDoc = (doc: SourceDocument): void => {
    for (const sample of doc.samples) visitDoc(sample.document);
    for (const ref of doc.resourceRefs) recordTarget(ref, "/index.html");
    for (const link of linksWithRel(doc.links, "stylesheet")) {
      if (link.attrs.href) recordTarget(link.attrs.href, "/index.html");
    }
    for (const sheet of doc.deliveredSheets()) {
      for (const ref of analyzeCss(sheet.css, sheet.sheet, sheet.declarations).references) {
        recordTarget(ref, "/index.html");
      }
    }
  };
  for (const html of documents) visitDoc(parseSourceDocument(html));
  const visitedSheets = new Set<string>();
  const queue = [...pageSheets];
  while (queue.length > 0) {
    const logical = queue.pop()!;
    if (visitedSheets.has(logical)) continue;
    visitedSheets.add(logical);
    const full = path.join(pageDir, logical.slice(1));
    if (!isFile(full)) continue;
    const css = readFileSync(full, "utf8");
    for (const ref of analyzeCss(css, logical, false).references) {
      const resolved = resolveDependency(ref, logical, EMPTY_PUBLIC_MODULES);
      if (Result.isFailure(resolved) || resolved.success === null) continue;
      if (resolved.success.startsWith(`/${MEDIA_DIR}/`)) {
        mediaRefs.add(resolved.success.slice(MEDIA_DIR.length + 2));
      } else if (
        resolved.success.startsWith("/page/") &&
        resolved.success.endsWith(".css") &&
        !visitedSheets.has(resolved.success)
      ) {
        queue.push(resolved.success);
      }
    }
  }
  return mediaRefs;
};

/** Materialize missing `/media/<digest><ext>` references from the checkout's asset tree. */
const importReferencedMedia = (
  pageDir: string,
  documents: ReadonlyArray<string>,
  runLeaf: LeafRunner,
  options: { readonly source: string; readonly assets?: string | null | undefined },
): Effect.Effect<void, PreviewFailure, FileLock> =>
  Effect.gen(function* () {
    const checkout = assetsCheckout(options.source);
    if (!options.assets && checkout === null) return;
    const refs = collectMediaRefs(pageDir, documents);
    const missing = [...refs].filter(
      (name) => !isFile(path.join(pageDir, MEDIA_DIR, name)),
    );
    if (missing.length === 0) return;
    const assetDir = options.assets ?? (yield* pinnedAssets(checkout!));
    const index = new Map<string, string>();
    for (const candidate of walkFiles(assetDir)) {
      const ext = path.extname(candidate).toLowerCase();
      if (!(ext in MEDIA_TYPES)) continue;
      index.set(mediaName(readFileSync(candidate), ext), candidate);
    }
    for (const name of missing) {
      const candidate = index.get(name);
      if (candidate !== undefined) {
        yield* runLeaf(["page", "media", pageDir, candidate]);
      }
    }
  });

export const refreshMedia = (
  source: string,
  pageDir: string,
  runLeaf: LeafRunner,
  assets?: string | null,
): Effect.Effect<void, PreviewFailure, FileLock> =>
  Effect.gen(function* () {
    const media = yield* mediaSource(source);
    yield* Effect.try({
      try: () => copyMedia(media, pageDir),
      catch: toPreviewError,
    });
    const markup = yield* authoredMarkup(source, assets);
    yield* importReferencedMedia(pageDir, [markup], runLeaf, { source, assets });
  });

const sortedJson = (value: unknown): string => {
  if (Array.isArray(value)) return `[${value.map(sortedJson).join(",")}]`;
  if (value !== null && typeof value === "object") {
    const entries = Object.entries(value as Record<string, unknown>).sort(([a], [b]) =>
      a < b ? -1 : a > b ? 1 : 0,
    );
    return `{${entries.map(([k, v]) => `${JSON.stringify(k)}:${sortedJson(v)}`).join(",")}}`;
  }
  return JSON.stringify(value);
};

/** Publish changed authored captures (and optionally literal seeds) to `pageDir`. */
export const refreshData = (
  fixture: PageFixture,
  pageDir: string,
  runLeaf: LeafRunner,
  options: { readonly literals?: boolean } = {},
): Effect.Effect<
  void,
  PreviewFailure,
  FileSystem.FileSystem | Path.Path | RevisionCache
> =>
  Effect.gen(function* () {
    const candidate = yield* readPageCandidate(pageDir).pipe(
      Effect.mapError(toPreviewError),
    );
    if (candidate === null) {
      return yield* new PreviewError({ message: `no layer.json in ${pageDir}` });
    }
    const registry = candidate.registry;
    const stored = yield* readData(pageDir, registry).pipe(
      Effect.mapError(toPreviewError),
    );
    const events = yield* readEvents(pageDir).pipe(Effect.mapError(toPreviewError));
    const { bindings } = yield* workingDataBindings(pageDir, registry, events).pipe(
      Effect.mapError(toPreviewError),
    );
    for (const op of fixture.data) {
      if (op.kind !== "capture" && !options.literals) continue;
      const held = stored.sources[op.source];
      if (
        held === undefined ||
        !("value" in held) ||
        sortedJson(held.value) !== sortedJson(op.value) ||
        held.contract !== bindings.get(op.source)
      ) {
        yield* runLeaf(
          ["data", "set", pageDir, op.source],
          JSON.stringify(op.value),
        );
      }
    }
  });

const readEventLines = (filePath: string): Array<Record<string, unknown>> =>
  readFileSync(filePath, "utf8")
    .split("\n")
    .filter((line) => line.trim().length > 0)
    .map((line) => JSON.parse(line) as Record<string, unknown>);

/** Admit leading seed events directly in-process via `withPageTransaction`. */
const admitSeedEvents = (
  pageDir: string,
  events: ReadonlyArray<Record<string, unknown>>,
  options: {
    readonly log: string;
    readonly stamped: boolean;
    readonly acknowledge: boolean;
  },
): Effect.Effect<
  number,
  PreviewError,
  FileSystem.FileSystem | Path.Path | FileLock | RevisionCache
> =>
  withPageTransaction(pageDir, {}, (tx) =>
    Effect.gen(function* () {
      const revisions = listRevisions(tx.events);
      const newest = revisions[revisions.length - 1] ?? 0;
      let admitted = 0;
      for (const event of events) {
        const rev = typeof event["revision"] === "number" ? event["revision"] : newest;
        if (options.stamped && rev > newest) break;
        yield* tx.appendAdmitted(event).pipe(
          Effect.mapError(
            (err) =>
              new PreviewError({
                message: `admitting ${options.log}: event ${JSON.stringify(event["id"])} refused: ${formatError(err)}`,
                cause: err,
              }),
          ),
        );
        admitted += 1;
      }
      if (options.acknowledge && tx.events.length > 0) {
        const lastSeq = tx.events[tx.events.length - 1]!.seq;
        yield* tx
          .appendAdmitted({ kind: "ack", author: "agent", through: lastSeq })
          .pipe(
            Effect.mapError(
              (err) =>
                new PreviewError({
                  message: `admitting ${options.log}: ${formatError(err)}`,
                  cause: err,
                }),
            ),
          );
      }
      return admitted;
    }),
  ).pipe(Effect.mapError(toPreviewError));

/** Build one complete page directory from an authored `PageFixture`. */
export const preparePage = (
  pageDir: string,
  fixture: PageFixture,
  runLeaf: LeafRunner,
  options: { readonly assets?: string | null } = {},
): Effect.Effect<
  PreparedPage,
  PreviewFailure,
  FileSystem.FileSystem | Path.Path | FileLock | RevisionCache
> =>
  Effect.gen(function* () {
    const selection = packageSelectionArgs(fixture.packages);
    yield* runLeaf(["page", "init", ...selection, pageDir]);
    for (const tree of yield* pageFileTrees(fixture.source, options.assets)) {
      cpSync(tree, path.join(pageDir, "page"), { recursive: true });
    }
    if (fixture.boundFiles !== null) {
      cpSync(fixture.boundFiles, path.join(pageDir, PAGE_FILES_DIR), {
        recursive: true,
      });
    }
    for (const [binding, rel] of Object.entries(fixture.bindings)) {
      yield* runLeaf([
        "file",
        "bind",
        pageDir,
        binding,
        path.join(pageDir, PAGE_FILES_DIR, rel),
      ]);
    }
    const markups = new Map<string, string>();
    for (const version of fixture.versions) {
      markups.set(version, yield* authoredMarkup(version, options.assets));
    }
    writeFileSync(path.join(pageDir, "index.html"), markups.get(fixture.source)!, "utf8");
    if (isDir(fixture.media)) {
      cpSync(fixture.media, path.join(pageDir, "media"), { recursive: true });
    }
    yield* importReferencedMedia(pageDir, [...markups.values()], runLeaf, {
      source: fixture.source,
      assets: options.assets,
    });
    for (const op of fixture.data) {
      yield* runLeaf(["data", "set", pageDir, op.source], JSON.stringify(op.value));
    }
    const pending =
      fixture.seed !== null ? readEventLines(fixture.seed) : [];
    for (let order = 0; order < fixture.versions.length; order += 1) {
      const version = fixture.versions[order]!;
      const last = order === fixture.versions.length - 1;
      writeFileSync(path.join(pageDir, "index.html"), markups.get(version)!, "utf8");
      yield* runLeaf([
        "page",
        "stamp",
        pageDir,
        "--text",
        last ? "Draft as authored" : "Earlier draft",
      ]);
      if (fixture.seed !== null && (pending.length > 0 || last)) {
        const admitted = yield* admitSeedEvents(pageDir, pending, {
          log: fixture.seed,
          stamped: !last,
          acknowledge: last,
        });
        pending.splice(0, admitted);
      }
    }
    return {
      dataSources: new Set(fixture.data.map((op) => op.source)).size,
      versions: fixture.versions.length,
    };
  });

/** Record a developer run's declared purpose in `pageDir/observations.jsonl`. */
export const recordRunContext = (
  pageDir: string,
  options: {
    readonly purpose: "user-review" | "author-preview";
    readonly run: string;
    readonly authoredSource: string;
  },
): Effect.Effect<void, PreviewError, FileSystem.FileSystem | Path.Path | FileLock> =>
  appendObservations(pageDir, [
    {
      source: "developer",
      type: "run_context",
      purpose: options.purpose,
      run: safeRealPath(options.run),
      authored_source: safeRealPath(options.authoredSource),
    },
  ]).pipe(Effect.asVoid, Effect.mapError(toPreviewError));
