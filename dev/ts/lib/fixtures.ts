/**
 * Single-page authored fixture reading, companion data/media/files resolution,
 * seed admission, and page preparation.
 *
 * Uses `server/`'s source, revision capture, data, media, transaction, and
 * observation modules directly in-process, composing product documents
 * (`docs/*.html`) through `dev/ts/lib/docs.ts`. Corpus composition builds on
 * this module in `dev/ts/lib/corpus.ts`, and `dev/ts/lib/page-fixtures.ts`
 * exposes the unified facade for callers.
 */
import {
  cpSync,
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  statSync,
  writeFileSync,
} from "node:fs";
import path from "node:path";
import { Effect, Equal, type FileSystem, type Path, Result, Schema } from "effect";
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
  readLayerPackagesRaw,
  readPageCandidate,
  requirePageCandidate,
} from "../../../server/source/layer.ts";
import { HTML_NAME_RE } from "../../../server/source/registry.ts";
import {
  captureCandidateArtifact,
  latestRevision,
  type RevisionCache,
} from "../../../server/source/revisions.ts";
import { MEDIA_DIR, MEDIA_TYPES } from "../../../server/source/urls.ts";
import { admitEventBatch, collectMissingMedia } from "./arm-records.ts";
import { asUserError, tryUser, userError } from "./cli.ts";
import { composeProductDoc, PRODUCT_DOCS, WORKED_EXAMPLES } from "./docs.ts";
import { assetsCheckout, pinnedAssets, pinnedCopy } from "./leaf-assets.ts";
import { fileStem, resolvePath, toPosix, withSuffix } from "./paths.ts";
import { REPO_ROOT } from "./repo.ts";

export { PRODUCT_DOCS, WORKED_EXAMPLES };

export const DEVELOPER_GALLERIES = path.join(WORKED_EXAMPLES, "developer");
export const CORPUS = path.join(WORKED_EXAMPLES, "corpus.html");
export const DEFAULT_PACKAGES = path.join(REPO_ROOT, WORKED_EXAMPLES, "layer.json");
export const PAGE_FILES_DIR = "files";

export const SOURCE_DIRS = [
  WORKED_EXAMPLES,
  DEVELOPER_GALLERIES,
  path.join("tests", "fixtures", "pages"),
] as const;
const PRIOR_VERSION_RE = /\.v([1-9][0-9]*)$/;
const textEncoder = new TextEncoder();

interface CaptureSpec {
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

interface PageFixture {
  readonly source: string;
  readonly boundFiles: string | null;
  readonly bindings: Readonly<Record<string, string>>;
  readonly packages: ReadonlyArray<string>;
  readonly media: string;
  readonly data: ReadonlyArray<DataOperation>;
  readonly versions: ReadonlyArray<string>;
  readonly seed: string | null;
}

interface PreparedPage {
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

export const isFile = (target: string): boolean => {
  try {
    return statSync(target, { throwIfNoEntry: false })?.isFile() ?? false;
  } catch {
    // Bun throws ENOTDIR even with throwIfNoEntry: false when a tracked directory is replaced by a file.
    return false;
  }
};

export const isDir = (target: string): boolean =>
  statSync(target, { throwIfNoEntry: false })?.isDirectory() ?? false;

/** Copy `from` to `to` recursively, dereferencing symlinks and optionally filtering by basename. */
export const copyTree = (
  from: string,
  to: string,
  filter: (name: string) => boolean = () => true,
): void =>
  cpSync(from, to, {
    recursive: true,
    dereference: true,
    filter: (source) => source === from || filter(path.basename(source)),
  });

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
    const ra = toPosix(path.relative(dir, a));
    const rb = toPosix(path.relative(dir, b));
    return ra < rb ? -1 : ra > rb ? 1 : 0;
  });
};

export const seedLog = (source: string): string => withSuffix(source, ".jsonl");
export const dataFile = (source: string): string => withSuffix(source, ".data.json");
export const pageFiles = (source: string): string => withSuffix(source, ".page");
export const boundFiles = (source: string): string => withSuffix(source, ".files");
export const bindingsFile = (source: string): string =>
  withSuffix(source, ".files.json");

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

// --- Source catalog and companions ---

export const isProductDocument = (filePath: string): boolean => {
  const resolved = path.resolve(filePath);
  const checkout = assetsCheckout(resolved);
  return (
    checkout !== null && path.dirname(resolved) === path.join(checkout, PRODUCT_DOCS)
  );
};

/** The authored markup installed for one version, composing product docs from their owners. */
export const authoredMarkup = (
  source: string,
  assets?: string,
): Effect.Effect<
  string,
  CliError.UserError,
  FileLock | FileSystem.FileSystem | Path.Path | ChildProcessSpawner.ChildProcessSpawner
> =>
  Effect.gen(function* () {
    const resolved = path.resolve(source);
    const raw = yield* tryUser(() => readFileSync(resolved, "utf8"));
    if (!isProductDocument(resolved)) return raw;
    return yield* composeProductDoc(resolved, raw, { assets });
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

export const fileBindings = (source: string): Record<string, string> => {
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

export const exampleVersions = (source: string): Array<string> => {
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

export const dataOperations = (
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
          : toPosix(path.relative(base, path.resolve(pageDir, value))),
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
        `media/${toPosix(rel)} has different bytes in the preview; use a new filename to preserve historical revisions`,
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
    const markup = yield* authoredMarkup(source, options?.assets);
    files.set("index.html", textEncoder.encode(markup));
    return files;
  });

type MissingMediaFinder = (
  pageDir: string,
  documents: ReadonlyArray<string>,
) => Effect.Effect<
  ReadonlyArray<string>,
  CliError.UserError,
  FileLock | FileSystem.FileSystem | Path.Path | ChildProcessSpawner.ChildProcessSpawner
>;

type SeedAdmitter = (
  pageDir: string,
  events: ReadonlyArray<Record<string, unknown>>,
  options: {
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
>;

const localMissingMedia: MissingMediaFinder = (pageDir, documents) =>
  collectMissingMedia(pageDir, documents, {
    readPageCandidate,
    captureCandidateArtifact,
    parseSourceDocument,
    mediaDir: MEDIA_DIR,
  }).pipe(Effect.mapError(asUserError));

const MEDIA_REF_RE = new RegExp(`/${MEDIA_DIR}/([^\\s"'<>()\\\\?#]+)`, "g");

const hasUnresolvedMediaRef = (
  pageDir: string,
  documents: ReadonlyArray<string>,
): boolean => {
  const mediaPrefix = `/${MEDIA_DIR}/`;
  const checkText = (text: string): boolean => {
    if (!text.includes(mediaPrefix)) return false;
    let matched = false;
    for (const match of text.matchAll(MEDIA_REF_RE)) {
      matched = true;
      const name = match[1]!;
      if (
        name.includes("/") ||
        name.includes("..") ||
        !isFile(path.join(pageDir, MEDIA_DIR, name))
      ) {
        return true;
      }
    }
    return !matched;
  };
  for (const doc of documents) {
    if (checkText(doc)) return true;
  }
  for (const file of walkFiles(path.join(pageDir, "page"))) {
    if (file.endsWith(".css") && checkText(readFileSync(file, "utf8"))) return true;
  }
  return false;
};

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
    readonly missingMedia?: MissingMediaFinder | undefined;
  },
): Effect.Effect<
  void,
  CliError.UserError | ExitStatusError,
  FileLock | FileSystem.FileSystem | Path.Path | ChildProcessSpawner.ChildProcessSpawner
> =>
  Effect.gen(function* () {
    const checkout = assetsCheckout(options.source);
    if (options.assets === undefined && checkout === null) return;
    if (
      options.missingMedia === undefined &&
      !hasUnresolvedMediaRef(pageDir, documents)
    ) {
      return;
    }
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
    const markup = yield* authoredMarkup(source, options?.assets);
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
    const candidate = yield* requirePageCandidate(pageDir).pipe(
      Effect.mapError(asUserError),
    );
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

export const readEventLines = (filePath: string): Array<Record<string, unknown>> =>
  readFileSync(filePath, "utf8")
    .split("\n")
    .filter((line) => line.trim().length > 0)
    .map((line) => JSON.parse(line) as Record<string, unknown>);

/** Admit leading seed events directly in-process via `withPageTransaction`. */
const admitSeedEvents: SeedAdmitter = (pageDir, events, options) =>
  admitEventBatch(
    pageDir,
    events,
    { withPageTransaction, latestRevision },
    options,
  ).pipe(
    Effect.mapError((cause) =>
      userError(`admitting ${options.log}: ${errorMessage(cause)}`, cause),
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
    readonly missingMedia?: MissingMediaFinder | undefined;
    readonly admitEvents?: SeedAdmitter | undefined;
    readonly eachVersion?:
      | ((
          version: string,
        ) => Effect.Effect<
          void,
          CliError.UserError | ExitStatusError,
          ChildProcessSpawner.ChildProcessSpawner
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
          : yield* authoredMarkup(version, options?.assets);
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
      if (options?.eachVersion) {
        yield* options.eachVersion(version);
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
    readonly purpose: "user-review" | "author-preview" | "automated";
    readonly run: string;
    readonly authoredSource?: string;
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
      run: resolvePath(options.run),
      ...(options.authoredSource !== undefined
        ? { authored_source: resolvePath(options.authoredSource) }
        : {}),
    },
  ]).pipe(Effect.asVoid, Effect.mapError(asUserError));
