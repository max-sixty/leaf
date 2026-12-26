/**
 * Canonical authored fixture reading, companion data/media/files resolution,
 * seed admission, and page preparation shared by `leaf-dev preview` and
 * `leaf-dev site`.
 *
 * Uses `server/`'s source, revision capture, data, media, transaction, and
 * observation modules directly in-process over `dev/ts/lib/leaf-assets.ts` and
 * `dev/ts/lib/process.ts`. Product documents (`docs/*.html`) and the generated
 * corpus (`examples/corpus.html`) delegate their composition to `leaf_dev.docs`
 * and `leaf_dev.corpus`.
 */
import {
  cpSync,
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  realpathSync,
  statSync,
  writeFileSync,
} from "node:fs";
import path from "node:path";
import { Effect, Equal, FileSystem, Path, Result, Schema } from "effect";
import type { CliError } from "effect/cli";
import type { ChildProcessSpawner } from "effect/process";
import type { FileLock } from "../../../server/platform/file-lock.ts";
import {
  errorMessage,
  type ExitStatusError,
} from "../../../server/platform/refusals.ts";
import { authoredFiles } from "../../../server/records/activation.ts";
import { readEvents } from "../../../server/records/events.ts";
import { appendObservations } from "../../../server/records/observations.ts";
import { workingDataBindings } from "../../../server/records/page-data.ts";
import { withPageTransaction } from "../../../server/records/transaction.ts";
import { mediaName } from "../../../server/serving/media.ts";
import { readData } from "../../../server/source/data.ts";
import { parseSourceDocument } from "../../../server/source/html.ts";
import {
  HTML_NAME_RE,
  readLayerPackagesRaw,
  readPageCandidate,
} from "../../../server/source/layer.ts";
import {
  captureCandidateArtifact,
  listRevisions,
  type RevisionCache,
} from "../../../server/source/revisions.ts";
import { MEDIA_DIR, MEDIA_TYPES } from "../../../server/source/urls.ts";
import { asUserError, tryUser, userError } from "./cli.ts";
import { assetsCheckout, pinnedAssets, pinnedCopy } from "./leaf-assets.ts";
import { runChecked } from "./process.ts";
import { REPO_ROOT } from "./repo.ts";

export const WORKED_EXAMPLES = "examples";
export const DEVELOPER_GALLERIES = path.join(WORKED_EXAMPLES, "developer");
export const PRODUCT_DOCS = "docs";
const CORPUS = path.join(WORKED_EXAMPLES, "corpus.html");
export const DEFAULT_PACKAGES = path.join(REPO_ROOT, WORKED_EXAMPLES, "layer.json");
const PAGE_FILES_DIR = "files";

const SOURCE_DIRS = [
  WORKED_EXAMPLES,
  DEVELOPER_GALLERIES,
  path.join("tests", "fixtures", "pages"),
] as const;
const PRIOR_VERSION_RE = /\.v([1-9][0-9]*)$/;
const textEncoder = new TextEncoder();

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
}

export interface PreparedPage {
  readonly dataSources: number;
  readonly versions: number;
}

export type LeafRunner = (
  args: ReadonlyArray<string>,
  inputText?: string,
) => Effect.Effect<
  string,
  CliError.UserError | ExitStatusError,
  ChildProcessSpawner.ChildProcessSpawner
>;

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

// --- Filesystem & companion path utilities ---

export const isFile = (target: string): boolean =>
  statSync(target, { throwIfNoEntry: false })?.isFile() ?? false;

export const isDir = (target: string): boolean =>
  statSync(target, { throwIfNoEntry: false })?.isDirectory() ?? false;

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
  const entries = readdirSync(dir, { recursive: true, withFileTypes: true });
  const files: Array<string> = [];
  for (const entry of entries) {
    const full = path.join(entry.parentPath, entry.name);
    if (entry.isFile() || (entry.isSymbolicLink() && isFile(full))) {
      files.push(full);
    }
  }
  return files.sort((a, b) => {
    const ra = path.relative(dir, a).split(path.sep).join("/");
    const rb = path.relative(dir, b).split(path.sep).join("/");
    return ra < rb ? -1 : ra > rb ? 1 : 0;
  });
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

const resolveAssetCopy = (
  targetPath: string,
  assets?: string,
): Effect.Effect<
  string | null,
  CliError.UserError,
  FileLock | FileSystem.FileSystem | Path.Path | ChildProcessSpawner.ChildProcessSpawner
> => {
  if (assets === undefined) return pinnedCopy(targetPath);
  const checkout = assetsCheckout(targetPath);
  return Effect.succeed(
    checkout !== null
      ? path.join(assets, path.relative(checkout, path.resolve(targetPath)))
      : null,
  );
};

// --- Source catalog, composition, and companions ---

const isProductDocument = (filePath: string): boolean => {
  const resolved = path.resolve(filePath);
  const checkout = assetsCheckout(resolved);
  return (
    checkout !== null && path.dirname(resolved) === path.join(checkout, PRODUCT_DOCS)
  );
};

const corpusSourceRoot = (filePath: string): string | null => {
  const resolved = path.resolve(filePath);
  const suffix = `${path.sep}${CORPUS}`;
  if (!resolved.endsWith(suffix)) return null;
  return resolved.slice(0, -suffix.length);
};

const runLeafDevPython = (
  code: string,
  args: ReadonlyArray<string>,
): Effect.Effect<string, CliError.UserError, ChildProcessSpawner.ChildProcessSpawner> =>
  runChecked(
    "uv",
    ["run", "--frozen", "--project", REPO_ROOT, "python", "-c", code, ...args],
    { cwd: REPO_ROOT },
  );

/** Materialize a generated corpus fixture before reading its markup and companions. */
export const refreshComposition = (
  source: string,
): Effect.Effect<void, CliError.UserError, ChildProcessSpawner.ChildProcessSpawner> => {
  const root = corpusSourceRoot(source);
  if (root === null) return Effect.void;
  return runLeafDevPython(
    "import sys; from pathlib import Path; from leaf_dev import corpus; corpus.generate(Path(sys.argv[1]))",
    [root],
  ).pipe(Effect.asVoid);
};

/** The authored markup installed for one version, composing product docs from their owners. */
const authoredMarkup = (
  source: string,
): Effect.Effect<
  string,
  CliError.UserError,
  ChildProcessSpawner.ChildProcessSpawner
> => {
  const resolved = path.resolve(source);
  if (!isProductDocument(resolved)) {
    return tryUser(() => readFileSync(resolved, "utf8"));
  }
  return runLeafDevPython(
    "import sys; from pathlib import Path; from leaf_dev import docs; " +
      "p = Path(sys.argv[1]); " +
      "sys.stdout.write(docs.compose(p, p.read_text(encoding='utf-8')))",
    [resolved],
  );
};

/** Composition inputs besides `source` and the asset pin, plus discovery trees. */
export const compositionInputs = (
  source: string,
): Effect.Effect<
  readonly [ReadonlyArray<string>, ReadonlyArray<string>],
  CliError.UserError,
  ChildProcessSpawner.ChildProcessSpawner
> =>
  Effect.gen(function* () {
    const resolved = path.resolve(source);
    const corpusRoot = corpusSourceRoot(resolved);
    if (corpusRoot !== null) {
      const out = yield* runLeafDevPython(
        "import json, sys; from pathlib import Path; from leaf_dev import corpus; " +
          "ins, trees = corpus.composition_inputs(Path(sys.argv[1])); " +
          "print(json.dumps([[str(p) for p in ins], [str(p) for p in trees]]))",
        [corpusRoot],
      );
      return JSON.parse(out) as [Array<string>, Array<string>];
    }
    if (isProductDocument(resolved)) {
      const out = yield* runLeafDevPython(
        "import json, sys; from pathlib import Path; from leaf_dev import docs; " +
          "print(json.dumps([str(p) for p in docs.inputs(Path(sys.argv[1]))]))",
        [resolved],
      );
      return [JSON.parse(out) as Array<string>, []] as const;
    }
    return [[], []] as const;
  });

export const authoredSources = (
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
): Effect.Effect<string, CliError.UserError, ChildProcessSpawner.ChildProcessSpawner> =>
  Effect.gen(function* () {
    const stem = name.endsWith(".html") ? name.slice(0, -5) : name;
    const corpusPath = path.join(root, CORPUS);
    const all = [corpusPath, ...authoredSources(root, [...SOURCE_DIRS, PRODUCT_DOCS])];
    const found = all.filter((p) => fileStem(p) === stem);
    if (found.length > 1) {
      return yield* userError(
        `${stem} names more than one source: ${found.join(", ")}`,
      );
    }
    if (found.length === 0) {
      const names = [...new Set(all.map(fileStem))].sort();
      return yield* userError(
        `no source named ${stem}; available: ${names.join(", ")}`,
      );
    }
    const chosen = found[0]!;
    if (chosen === corpusPath) {
      yield* refreshComposition(chosen);
    }
    return chosen;
  });

/** Page-owned companion directories in copy order: pinned/explicit assets first, then local `.page/`. */
const pageFileTrees = (
  source: string,
  options?: { readonly assets?: string | undefined },
): Effect.Effect<
  Array<string>,
  CliError.UserError,
  FileLock | FileSystem.FileSystem | Path.Path | ChildProcessSpawner.ChildProcessSpawner
> =>
  Effect.gen(function* () {
    const companion = pageFiles(source);
    const stored = yield* resolveAssetCopy(companion, options?.assets);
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
  if (numbers.some((n, i) => n !== i + 1)) {
    throw new Error(
      `${path.basename(source)}: prior versions must run v1 to v${priors.length} without a gap, found [${numbers.join(", ")}]`,
    );
  }
  return [...priors.map((p) => p.file), source];
};

export const dataCompanion = (
  source: string,
): {
  readonly captures: Record<string, CaptureSpec>;
  readonly literals: Record<string, unknown>;
} => {
  const companion = dataFile(source);
  if (!existsSync(companion)) return { captures: {}, literals: {} };
  const raw: unknown = JSON.parse(readFileSync(companion, "utf8"));
  const decoded = Schema.decodeUnknownResult(DataCompanionSchema)(raw);
  if (Result.isFailure(decoded)) {
    throw new Error(`${companion}: ${decoded.failure.message}`);
  }
  const { $captures: rawCaptures = {}, ...literals } = decoded.success;
  const captures: Record<string, CaptureSpec> = {};
  for (const [name, spec] of Object.entries(rawCaptures)) {
    if (typeof spec.file !== "string" && typeof spec.asset !== "string") {
      throw new Error(`${companion}: $captures.${name} must declare 'file' or 'asset'`);
    }
    captures[name] = spec;
  }
  return { captures, literals };
};

export const captureFile = (
  source: string,
  spec: CaptureSpec,
  options?: { readonly assets?: string | undefined },
): Effect.Effect<
  string,
  CliError.UserError,
  FileLock | FileSystem.FileSystem | Path.Path | ChildProcessSpawner.ChildProcessSpawner
> =>
  Effect.gen(function* () {
    if (spec.asset !== undefined) {
      const pinned = yield* resolveAssetCopy(
        path.join(path.dirname(source), spec.asset),
        options?.assets,
      );
      if (pinned === null) {
        return yield* userError(
          `asset capture '${spec.asset}' requires a checkout pinning assets`,
        );
      }
      return pinned;
    }
    return path.join(path.dirname(source), spec.file!);
  });

const patchManifest = (
  patch: string,
  runtime: string,
  runLeaf: LeafRunner,
): Effect.Effect<
  unknown,
  CliError.UserError | ExitStatusError,
  ChildProcessSpawner.ChildProcessSpawner
> =>
  Effect.gen(function* () {
    const scriptsDir = path.join(runtime, "packages", "diff", "scripts");
    const scripts = readdirSync(scriptsDir).filter((name) =>
      name.startsWith("patch_manifest."),
    );
    if (scripts.length !== 1) {
      return yield* userError(`expected one patch_manifest.* script in ${scriptsDir}`);
    }
    const out = yield* runLeaf(["package", "run", "diff", scripts[0]!], patch);
    return JSON.parse(out);
  });

const splitLinesKeepEnds = (text: string): Array<string> =>
  text.match(/[^\r\n]*(?:\r\n|\n|\r)|[^\r\n]+/g) ?? [];

const capturedValue = (
  file: string,
  spec: CaptureSpec,
  runtime: string,
  runLeaf: LeafRunner,
): Effect.Effect<
  unknown,
  CliError.UserError | ExitStatusError,
  ChildProcessSpawner.ChildProcessSpawner
> =>
  Effect.gen(function* () {
    const text = yield* tryUser(() => readFileSync(file, "utf8"));
    if (spec.format === "json") {
      return yield* tryUser(() => JSON.parse(text));
    }
    if (spec.format === "unified-diff") {
      if (spec.lines !== undefined) {
        return yield* userError(
          `${file}: a unified-diff capture takes the whole patch, not lines ${spec.lines}`,
        );
      }
      return yield* patchManifest(text, runtime, runLeaf);
    }
    if (spec.lines === undefined) return text;
    const [rawStart, rawEnd] = spec.lines.split(":");
    const start = Number.parseInt(rawStart ?? "", 10);
    const end = Number.parseInt(rawEnd ?? "", 10);
    const selected = splitLinesKeepEnds(text).slice(start - 1, end);
    if (selected.length !== end - start + 1) {
      return yield* userError(`${file}: lines ${spec.lines} run past the file's end`);
    }
    return selected.join("");
  });

const dataOperations = (
  source: string,
  runLeaf: LeafRunner,
  options?: {
    readonly runtime?: string | undefined;
    readonly assets?: string | undefined;
  },
): Effect.Effect<
  Array<DataOperation>,
  CliError.UserError | ExitStatusError,
  FileLock | FileSystem.FileSystem | Path.Path | ChildProcessSpawner.ChildProcessSpawner
> =>
  Effect.gen(function* () {
    const runtime = options?.runtime ?? REPO_ROOT;
    const { captures, literals } = yield* tryUser(() => dataCompanion(source));
    const ops: Array<DataOperation> = [];
    for (const [name, spec] of Object.entries(captures)) {
      const file = yield* captureFile(source, spec, { assets: options?.assets });
      const value = yield* capturedValue(file, spec, runtime, runLeaf);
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
): Effect.Effect<
  Array<string>,
  CliError.UserError,
  FileSystem.FileSystem | Path.Path
> =>
  Effect.gen(function* () {
    const pageDir = path.dirname(source);
    const recorded = yield* readLayerPackagesRaw(pageDir).pipe(
      Effect.mapError(asUserError),
    );
    if (recorded !== null) {
      return recorded.map((value) =>
        HTML_NAME_RE.test(value)
          ? value
          : path.relative(base, path.resolve(pageDir, value)).split(path.sep).join("/"),
      );
    }
    const manifest = sourceManifest(source) ?? DEFAULT_PACKAGES;
    return yield* tryUser(
      () => JSON.parse(readFileSync(manifest, "utf8")) as Array<string>,
    );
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
  assets?: string,
): Effect.Effect<
  string | null,
  CliError.UserError,
  FileLock | FileSystem.FileSystem | Path.Path | ChildProcessSpawner.ChildProcessSpawner
> => {
  const media = path.join(path.dirname(manifest), MEDIA_DIR);
  return isDir(media) ? Effect.succeed(media) : resolveAssetCopy(media, assets);
};

export const mediaSource = (
  source: string,
  options?: { readonly assets?: string | undefined },
): Effect.Effect<
  string,
  CliError.UserError,
  FileLock | FileSystem.FileSystem | Path.Path | ChildProcessSpawner.ChildProcessSpawner
> =>
  Effect.gen(function* () {
    const local = path.join(path.dirname(source), MEDIA_DIR);
    if (isDir(local)) return local;
    const manifest = mediaManifest(source);
    if (manifest === null) return local;
    return (yield* layerMedia(manifest, options?.assets)) ?? local;
  });

export const packageSelectionArgs = (packages: ReadonlyArray<string>): Array<string> =>
  packages.length > 0
    ? packages.flatMap((pkg) => ["--package", pkg])
    : ["--no-packages"];

export const readFixture = (
  source: string,
  options: {
    readonly runLeaf: LeafRunner;
    readonly runtime?: string | undefined;
    readonly assets?: string | undefined;
    readonly extraPackages?: ReadonlyArray<string> | undefined;
  },
): Effect.Effect<
  PageFixture,
  CliError.UserError | ExitStatusError,
  FileSystem.FileSystem | Path.Path | FileLock | ChildProcessSpawner.ChildProcessSpawner
> =>
  Effect.gen(function* () {
    const runtime = options.runtime ?? REPO_ROOT;
    const seed = seedLog(source);
    const bound = boundFiles(source);
    const bindings = yield* tryUser(() => fileBindings(source));
    const versions = yield* tryUser(() => exampleVersions(source));
    const basePackages = yield* sourcePackages(source, runtime);
    const packages =
      options.extraPackages !== undefined && options.extraPackages.length > 0
        ? [...basePackages, ...options.extraPackages]
        : basePackages;
    const media = yield* mediaSource(source, { assets: options.assets });
    const data = yield* dataOperations(source, options.runLeaf, {
      runtime,
      assets: options.assets,
    });
    return {
      source,
      boundFiles: isDir(bound) ? bound : null,
      bindings,
      packages,
      media,
      data,
      versions,
      seed: isFile(seed) ? seed : null,
    };
  });

// --- Media, authored inputs, data refresh, seed admission, and page preparation ---

export const copyMedia = (mediaDir: string, pageDir: string): void => {
  for (const full of walkFiles(mediaDir)) {
    const rel = path.relative(mediaDir, full);
    const target = path.join(pageDir, MEDIA_DIR, rel);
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
  options?: { readonly assets?: string | undefined },
): Effect.Effect<
  Map<string, Uint8Array>,
  CliError.UserError,
  FileSystem.FileSystem | Path.Path | FileLock | ChildProcessSpawner.ChildProcessSpawner
> =>
  Effect.gen(function* () {
    const trees = yield* pageFileTrees(source, options);
    const files = new Map<string, Uint8Array>();
    for (const tree of trees) {
      const treeFiles = yield* authoredFiles(source, tree).pipe(
        Effect.mapError(asUserError),
      );
      for (const [name, data] of treeFiles) files.set(name, data);
    }
    const markup = yield* authoredMarkup(source);
    files.set("index.html", textEncoder.encode(markup));
    return files;
  });

const localMissingMedia = (
  pageDir: string,
  documents: ReadonlyArray<string>,
): Effect.Effect<
  ReadonlyArray<string>,
  CliError.UserError,
  FileLock | FileSystem.FileSystem | Path.Path
> =>
  Effect.gen(function* () {
    const candidate = yield* readPageCandidate(pageDir).pipe(
      Effect.mapError(asUserError),
    );
    if (candidate === null) return [];
    const missing = new Set<string>();
    for (const html of documents) {
      const result = yield* captureCandidateArtifact(
        pageDir,
        parseSourceDocument(html),
        candidate,
      ).pipe(Effect.result);
      if (result._tag === "Failure" && result.failure._tag === "RefusedError") {
        for (const finding of result.failure.findings ?? []) {
          if (finding.code === "missing-media") {
            const ref = finding.values["ref"];
            if (typeof ref === "string" && ref.startsWith(`/${MEDIA_DIR}/`)) {
              missing.add(ref.slice(MEDIA_DIR.length + 2));
            }
          }
        }
      }
    }
    return [...missing];
  });

/**
 * Materialize missing `/media/<digest><ext>` references discovered by the server's
 * candidate artifact capture (`missing-media` findings) from `options.assets` or the
 * checkout's pinned asset tree.
 */
const importReferencedMedia = (
  pageDir: string,
  documents: ReadonlyArray<string>,
  runLeaf: LeafRunner,
  options: {
    readonly source: string;
    readonly assets?: string | undefined;
    readonly missingMedia?:
      | ((
          pageDir: string,
          documents: ReadonlyArray<string>,
        ) => Effect.Effect<
          ReadonlyArray<string>,
          CliError.UserError,
          | FileLock
          | FileSystem.FileSystem
          | Path.Path
          | ChildProcessSpawner.ChildProcessSpawner
        >)
      | undefined;
  },
): Effect.Effect<
  void,
  CliError.UserError | ExitStatusError,
  FileLock | FileSystem.FileSystem | Path.Path | ChildProcessSpawner.ChildProcessSpawner
> =>
  Effect.gen(function* () {
    const checkout = assetsCheckout(options.source);
    if (options.assets === undefined && checkout === null) return;
    const missing = yield* (options.missingMedia ?? localMissingMedia)(
      pageDir,
      documents,
    );
    if (missing.length === 0) return;

    const assetDir = options.assets ?? (yield* pinnedAssets(checkout!));
    const index = new Map<string, string>();
    for (const candidateFile of walkFiles(assetDir)) {
      const ext = path.extname(candidateFile).toLowerCase();
      if (!Object.hasOwn(MEDIA_TYPES, ext)) continue;
      index.set(mediaName(readFileSync(candidateFile), ext), candidateFile);
    }
    for (const name of missing) {
      const match = index.get(name);
      if (match !== undefined && !isFile(path.join(pageDir, MEDIA_DIR, name))) {
        yield* runLeaf(["page", "media", pageDir, match]);
      }
    }
  });

export const refreshMedia = (
  source: string,
  pageDir: string,
  runLeaf: LeafRunner,
  options?: { readonly assets?: string | undefined },
): Effect.Effect<
  void,
  CliError.UserError | ExitStatusError,
  FileLock | FileSystem.FileSystem | Path.Path | ChildProcessSpawner.ChildProcessSpawner
> =>
  Effect.gen(function* () {
    const media = yield* mediaSource(source, options);
    yield* tryUser(() => copyMedia(media, pageDir));
    const markup = yield* authoredMarkup(source);
    yield* importReferencedMedia(pageDir, [markup], runLeaf, {
      source,
      assets: options?.assets,
    });
  });

/** Publish changed authored captures (and optionally literal seeds) to `pageDir`. */
export const refreshData = (
  fixture: PageFixture,
  pageDir: string,
  runLeaf: LeafRunner,
  options: { readonly literals?: boolean } = {},
): Effect.Effect<
  void,
  CliError.UserError | ExitStatusError,
  | FileSystem.FileSystem
  | Path.Path
  | RevisionCache
  | ChildProcessSpawner.ChildProcessSpawner
> =>
  Effect.gen(function* () {
    const candidate = yield* readPageCandidate(pageDir).pipe(
      Effect.mapError(asUserError),
    );
    if (candidate === null) {
      return yield* userError(`no layer.json in ${pageDir}`);
    }
    const registry = candidate.registry;
    const stored = yield* readData(pageDir, registry).pipe(
      Effect.mapError(asUserError),
    );
    const events = yield* readEvents(pageDir).pipe(Effect.mapError(asUserError));
    const { bindings } = yield* workingDataBindings(pageDir, registry, events).pipe(
      Effect.mapError(asUserError),
    );
    for (const op of fixture.data) {
      if (op.kind !== "capture" && !options.literals) continue;
      const held = stored.sources[op.source];
      if (
        held === undefined ||
        !("value" in held) ||
        !Equal.equals(held.value, op.value) ||
        held.contract !== bindings.get(op.source)
      ) {
        yield* runLeaf(
          ["data", "set", pageDir, op.source, "--file", "-"],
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
  CliError.UserError,
  FileSystem.FileSystem | Path.Path | FileLock | RevisionCache
> =>
  withPageTransaction(pageDir, {}, (tx) =>
    Effect.gen(function* () {
      const newest = listRevisions(tx.events).at(-1) ?? 0;
      let admitted = 0;
      for (const event of events) {
        const rev = typeof event["revision"] === "number" ? event["revision"] : newest;
        if (options.stamped && rev > newest) break;
        yield* tx
          .appendAdmitted(event)
          .pipe(
            Effect.mapError((err) =>
              userError(
                `admitting ${options.log}: event ${JSON.stringify(event["id"])} refused: ${errorMessage(err)}`,
                err,
              ),
            ),
          );
        admitted += 1;
      }
      if (options.acknowledge && tx.events.length > 0) {
        const through = tx.events.at(-1)!.seq;
        if (through > tx.cursor) {
          yield* tx
            .appendAdmitted({ kind: "ack", author: "page", through })
            .pipe(
              Effect.mapError((err) =>
                userError(`admitting ${options.log}: ${errorMessage(err)}`, err),
              ),
            );
        }
      }
      return admitted;
    }),
  ).pipe(
    Effect.mapError((cause) =>
      cause._tag === "UserError"
        ? cause
        : userError(`admitting ${options.log}: ${errorMessage(cause)}`, cause),
    ),
  );

/** Build one complete page directory from an authored `PageFixture`. */
export const preparePage = (
  pageDir: string,
  fixture: PageFixture,
  runLeaf: LeafRunner,
  options?: {
    readonly assets?: string | undefined;
    readonly currentNote?: string | undefined;
    readonly composedMarkup?: string | undefined;
    readonly dress?: ((markup: string) => string) | undefined;
    readonly missingMedia?:
      | ((
          pageDir: string,
          documents: ReadonlyArray<string>,
        ) => Effect.Effect<
          ReadonlyArray<string>,
          CliError.UserError,
          | FileLock
          | FileSystem.FileSystem
          | Path.Path
          | ChildProcessSpawner.ChildProcessSpawner
        >)
      | undefined;
    readonly admitEvents?:
      | ((
          pageDir: string,
          events: ReadonlyArray<Record<string, unknown>>,
          opts: {
            readonly log: string;
            readonly stamped: boolean;
            readonly acknowledge: boolean;
          },
        ) => Effect.Effect<
          number,
          CliError.UserError,
          | FileSystem.FileSystem
          | Path.Path
          | FileLock
          | RevisionCache
          | ChildProcessSpawner.ChildProcessSpawner
        >)
      | undefined;
  },
): Effect.Effect<
  PreparedPage,
  CliError.UserError | ExitStatusError,
  | FileSystem.FileSystem
  | Path.Path
  | FileLock
  | RevisionCache
  | ChildProcessSpawner.ChildProcessSpawner
> =>
  Effect.gen(function* () {
    const selection = packageSelectionArgs(fixture.packages);
    yield* runLeaf(["page", "init", ...selection, pageDir]);
    for (const tree of yield* pageFileTrees(fixture.source, {
      assets: options?.assets,
    })) {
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
      const raw =
        options?.composedMarkup !== undefined && version === fixture.source
          ? options.composedMarkup
          : yield* authoredMarkup(version);
      markups.set(version, options?.dress ? options.dress(raw) : raw);
    }
    writeFileSync(
      path.join(pageDir, "index.html"),
      markups.get(fixture.source)!,
      "utf8",
    );
    if (isDir(fixture.media)) {
      cpSync(fixture.media, path.join(pageDir, MEDIA_DIR), { recursive: true });
    }
    yield* importReferencedMedia(pageDir, [...markups.values()], runLeaf, {
      source: fixture.source,
      assets: options?.assets,
      missingMedia: options?.missingMedia,
    });
    for (const op of fixture.data) {
      yield* runLeaf(
        ["data", "set", pageDir, op.source, "--file", "-"],
        JSON.stringify(op.value),
      );
    }
    const currentNote = options?.currentNote ?? "Draft as authored";
    const admit = options?.admitEvents ?? admitSeedEvents;
    const pending = fixture.seed !== null ? readEventLines(fixture.seed) : [];
    for (let order = 0; order < fixture.versions.length; order += 1) {
      const version = fixture.versions[order]!;
      const last = order === fixture.versions.length - 1;
      writeFileSync(path.join(pageDir, "index.html"), markups.get(version)!, "utf8");
      yield* runLeaf([
        "page",
        "stamp",
        pageDir,
        "--text",
        last ? currentNote : "Earlier draft",
      ]);
      if (fixture.seed !== null && (pending.length > 0 || last)) {
        const admitted = yield* admit(pageDir, pending, {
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
): Effect.Effect<
  void,
  CliError.UserError,
  FileSystem.FileSystem | Path.Path | FileLock
> =>
  appendObservations(pageDir, [
    {
      source: "developer",
      type: "run_context",
      purpose: options.purpose,
      run: safeRealPath(options.run),
      authored_source: safeRealPath(options.authoredSource),
    },
  ]).pipe(Effect.asVoid, Effect.mapError(asUserError));
