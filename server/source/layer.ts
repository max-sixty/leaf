/**
 * Layer package snapshot reading, `layer.json` record resolution, and candidate
 * page vocabulary / `leaf page reference` composition.
 *
 * Uses Effect `FileSystem` and `Path` directly (zero `node:*` imports).
 * `readPackage` reads only vocabulary inputs (`registry.json`, `widgets/`, and
 * `instructions/*.md`), skipping unrelated stylesheets and `vendor/` so
 * `leaf page reference` checks only registries, data contracts, and
 * `$instructions`. Callers that assemble served layer files (`leaf page inspect`,
 * `layer-sheets.ts`) validate and read stylesheets, `icon.svg`, and `vendor/`
 * on demand via `readPackageFiles`.
 */
import {
  Effect,
  FileSystem,
  Path,
  type PlatformError,
  Predicate,
  Result,
  Schema,
} from "effect";
import { Toml } from "effect/encoding";
import type { ChildProcessSpawner } from "effect/process";
import MarkdownIt from "markdown-it";
import { readGit } from "../platform/detached";
import { fileCtimeMs, homeDir } from "../platform/fs-ops";
import {
  RefusedError,
  type StructuredFinding,
  formatLocalIsoFromMs,
  formatQuoted,
  toStructuredFinding,
} from "../platform/refusals";
import { tsToJsName } from "../platform/ts-names";
import { readEnv, shellQuote } from "../platform/util";
import {
  atomicReplaceFiles,
  expandHome,
  isAbsentError,
  lstatIfExists,
  metadataStamp,
  pluginRoot,
  statIfExists,
} from "../storage/files";
import { stateHomeRoot } from "../storage/state-home";
import {
  composeRegistry,
  findingsToRefusedError,
  formatFindingsMessage,
  HTML_NAME,
  HTML_NAME_RE,
  KERNEL_PROTOCOL,
  protocolOrder,
  MODULES,
  type PageRegistry,
  declarationFindings,
  parseRegistryDeclarations,
  type RegistryFinding,
  registryFinding,
  type RegistryObject,
} from "./registry";
import { decodeUtf8Strict } from "./urls";

export const LAYER_FILE = "layer.json";

export const INSTRUCTIONS_DIR = "instructions";

const INSTRUCTIONS_FILE_RE = new RegExp(`^${HTML_NAME}\\.md$`);
const LAYER_WIDGET_ENTRY_RE = /^widgets\/lf-[^/]*\.js$/;
const PAGE_WIDGET_ENTRY_RE = /^lf-.*\.(?:js|ts)$/;

export const LAYER_RECORD_SCHEMA = Schema.Struct({
  packages: Schema.UniqueArray(Schema.NonEmptyString),
});

export type LayerRecord = typeof LAYER_RECORD_SCHEMA.Type;

/**
 * Validated package inventory recording present relative paths in deterministic
 * order and reading text only for composition inputs (`registry.json` and
 * `instructions/<audience>.md`).
 */
export interface PackageSnapshot {
  readonly root: string;
  readonly name: string;
  readonly files: ReadonlyArray<string>;
  readonly sources?: ReadonlyMap<string, string> | undefined;
  readonly registryText: string | undefined;
  readonly instructions: ReadonlyArray<readonly [audience: string, text: string]>;
  readonly bytes?: ReadonlyMap<string, Uint8Array>;
}

export interface SelectablePackage {
  readonly name: string;
  readonly root: string;
  readonly installed: boolean;
}

export interface ComposedPage extends PageRegistry {
  readonly instructions: Readonly<Record<string, Readonly<Record<string, string>>>>;
  readonly packages: ReadonlyArray<PackageSnapshot>;
}

const inspectEntry = Effect.fnUntraced(function* (
  targetPath: string,
): Effect.fn.Return<
  { readonly stands: boolean; readonly type: FileSystem.File.Type | undefined },
  PlatformError.PlatformError,
  FileSystem.FileSystem
> {
  const linkInfo = yield* lstatIfExists(targetPath);
  if (linkInfo === undefined) {
    return { stands: false, type: undefined };
  }
  if (linkInfo.type !== "SymbolicLink") {
    return { stands: true, type: linkInfo.type };
  }
  const target = yield* statIfExists(targetPath);
  return { stands: true, type: target?.type };
});

export const utf8Text = (
  fullPath: string,
  bytes: Uint8Array,
): Effect.Effect<string, RefusedError> =>
  Effect.fromResult(decodeUtf8Strict(bytes)).pipe(
    Effect.mapError(() => new RefusedError({ reason: `${fullPath} must be UTF-8` })),
  );

const readUtf8File = (fullPath: string) =>
  FileSystem.FileSystem.use((fs) => fs.readFile(fullPath)).pipe(
    Effect.flatMap((bytes) => utf8Text(fullPath, bytes)),
  );

// --- Layer record (`layer.json`) ---

const parseLayerFormat = (formatValue: unknown): string | null => {
  if (!Predicate.isString(formatValue)) {
    return null;
  }
  const slash = formatValue.lastIndexOf("/");
  if (slash === -1) {
    return null;
  }
  const kind = formatValue.slice(0, slash);
  const protocol = formatValue.slice(slash + 1);
  return kind === "leaf-layer" && /^[0-9]+\.[0-9]+$/.test(protocol) ? protocol : null;
};

/**
 * Read `<pageDir>/layer.json`.
 *
 * Returns `null` when absent or carrying no `leaf-layer/<protocol>` format.
 * Checks protocol before any other field (`newer-protocol` / `older-protocol`), and
 * refuses corrupt JSON or non-unique / malformed `packages` with `layer-unavailable`.
 */
export const readLayerRecord = Effect.fn("layer.readLayerRecord")(function* (
  pageDir: string,
): Effect.fn.Return<
  LayerRecord | null,
  RefusedError | PlatformError.PlatformError,
  FileSystem.FileSystem | Path.Path
> {
  const fs = yield* FileSystem.FileSystem;
  const pathService = yield* Path.Path;
  const layerPath = pathService.join(pageDir, LAYER_FILE);

  const text = yield* fs
    .readFileString(layerPath)
    .pipe(Effect.catchIf(isAbsentError, () => Effect.undefined));
  if (text === undefined) {
    return null;
  }

  const parsed = yield* Effect.try({
    try: (): unknown => JSON.parse(text),
    catch: (error) =>
      wrapLayerUnavailable(
        `${layerPath} is not a JSON record: ${error instanceof Error ? error.message : String(error)}`,
      ),
  });

  if (!Predicate.isObject(parsed)) {
    return null;
  }
  const recorded = parseLayerFormat(parsed["format"]);
  if (recorded === null) {
    return null;
  }
  if (recorded !== KERNEL_PROTOCOL) {
    const root = yield* pluginRoot();
    const finding =
      protocolOrder(recorded, KERNEL_PROTOCOL) > 0
        ? registryFinding("newer-protocol", {
            page: pageDir,
            leaf: root,
            protocol: KERNEL_PROTOCOL,
            recorded,
          })
        : registryFinding("older-protocol", {
            page: pageDir,
            leaf: root,
            protocol: KERNEL_PROTOCOL,
            recorded,
          });
    return yield* findingsToRefusedError([finding]);
  }

  const decoded = Schema.decodeUnknownResult(LAYER_RECORD_SCHEMA)({
    packages: parsed["packages"],
  });
  if (Result.isFailure(decoded)) {
    return yield* wrapLayerUnavailable(
      `${layerPath}: \`packages\` must be a list of unique non-empty strings`,
    );
  }

  return { packages: [...decoded.success.packages] };
});

const noLayerError = (pageDir: string): RefusedError =>
  findingsToRefusedError([registryFinding("no-layer", { page: pageDir })]);

/** The page's layer record, or a refusal that says what a check of the page says. */
export const requireLayerRecord = Effect.fnUntraced(function* (pageDir: string) {
  const layer = yield* readLayerRecord(pageDir);
  if (layer === null) return yield* noLayerError(pageDir);
  return layer;
});

/**
 * Read `<pageDir>/layer.json`'s `packages` field even when the page is at an
 * older protocol, or `null` when absent.
 */
export const readLayerPackagesRaw = Effect.fn("layer.readLayerPackagesRaw")(function* (
  pageDir: string,
): Effect.fn.Return<
  ReadonlyArray<string> | null,
  PlatformError.PlatformError,
  FileSystem.FileSystem | Path.Path
> {
  const fs = yield* FileSystem.FileSystem;
  const pathService = yield* Path.Path;
  const text = yield* fs
    .readFileString(pathService.join(pageDir, LAYER_FILE))
    .pipe(Effect.catchIf(isAbsentError, () => Effect.undefined));
  if (text === undefined) return null;
  const parsed = yield* Effect.try(() => JSON.parse(text) as unknown).pipe(
    Effect.orElseSucceed(() => null),
  );
  if (!Predicate.isObject(parsed)) return null;
  const pkgs = parsed["packages"];
  if (Array.isArray(pkgs) && pkgs.every(Predicate.isString)) {
    return [...pkgs];
  }
  return null;
});

/** Atomically write `<pageDir>/layer.json` at the current `KERNEL_PROTOCOL`. */
export const writeLayerRecord = Effect.fn("layer.writeLayerRecord")(function* (
  pageDir: string,
  record: LayerRecord,
): Effect.fn.Return<
  void,
  PlatformError.PlatformError,
  FileSystem.FileSystem | Path.Path
> {
  const pathService = yield* Path.Path;
  const target = pathService.join(pageDir, LAYER_FILE);
  const encoded = new TextEncoder().encode(
    `${JSON.stringify({ format: `leaf-layer/${KERNEL_PROTOCOL}`, packages: [...record.packages] })}\n`,
  );
  yield* atomicReplaceFiles([{ path: target, data: encoded }]);
});

/** Ordered package roots (`browser/`, `packages/default`, plus resolved selections). */
export const layerRoots = Effect.fn("layer.layerRoots")(function* (
  selected: ReadonlyArray<string> = [],
  baseDir?: string,
): Effect.fn.Return<
  ReadonlyArray<string>,
  RefusedError | PlatformError.PlatformError,
  FileSystem.FileSystem | Path.Path
> {
  const pathService = yield* Path.Path;
  const root = yield* pluginRoot();
  const assetsDir = pathService.join(root, "browser");
  const defaultDir = pathService.join(root, "packages", "default");
  const extra = yield* resolvePackages(selected, baseDir ?? process.cwd());
  return [assetsDir, defaultDir, ...extra];
});

export interface PayloadProvenance {
  readonly path?: string;
  readonly commit?: string;
  readonly dirty?: boolean;
  readonly committed?: string;
  readonly installed?: string;
}

const COMMIT_NAME_RE = /^[0-9a-f]{7,40}$/;

const resolvePayloadRoot = Effect.fnUntraced(function* (explicitRoot?: string) {
  const fs = yield* FileSystem.FileSystem;
  const pathService = yield* Path.Path;
  return explicitRoot !== undefined
    ? yield* fs
        .realPath(explicitRoot)
        .pipe(Effect.orElseSucceed(() => pathService.resolve(explicitRoot)))
    : yield* pluginRoot();
});

/**
 * Describe the Leaf payload running this command (`leaf-distribution.json`,
 * `archived.txt` / install timestamp for non-git installs, or Git metadata for
 * checkouts).
 */
export const installProvenance = Effect.fn("layer.installProvenance")(
  function* (options?: {
    readonly includePath?: boolean | undefined;
    readonly root?: string | undefined;
    readonly identityOnly?: boolean | undefined;
  }): Effect.fn.Return<
    PayloadProvenance,
    PlatformError.PlatformError,
    FileSystem.FileSystem | Path.Path | ChildProcessSpawner.ChildProcessSpawner
  > {
    const fs = yield* FileSystem.FileSystem;
    const pathService = yield* Path.Path;
    const root = yield* resolvePayloadRoot(options?.root);
    const out: {
      path?: string;
      commit?: string;
      dirty?: boolean;
      committed?: string;
      installed?: string;
    } = options?.includePath ? { path: root } : {};

    const distPath = pathService.join(root, "leaf-distribution.json");
    const distStat = yield* statIfExists(distPath);
    if (distStat?.type === "File") {
      const distText = yield* fs
        .readFileString(distPath)
        .pipe(Effect.catchIf(isAbsentError, () => Effect.undefined));
      if (distText !== undefined) {
        const parsed = yield* Effect.try(() => JSON.parse(distText) as unknown).pipe(
          Effect.orElseSucceed(() => null),
        );
        if (Predicate.isObject(parsed) && Predicate.isObject(parsed["producer"])) {
          const producer = parsed["producer"];
          if (Predicate.isString(producer["commit"])) out.commit = producer["commit"];
          if (Predicate.isBoolean(producer["dirty"])) out.dirty = producer["dirty"];
          if (Predicate.isString(producer["committed"])) {
            out.committed = producer["committed"];
          }
          if (Predicate.isString(producer["installed"])) {
            out.installed = producer["installed"];
          }
          return out;
        }
      }
    }

    const gitMarker = yield* lstatIfExists(pathService.join(root, ".git"));
    if (gitMarker === undefined) {
      const archivePath = pathService.join(root, "server", "source", "archived.txt");
      const archiveText = yield* fs
        .readFileString(archivePath)
        .pipe(Effect.catchIf(isAbsentError, () => Effect.undefined));
      if (archiveText !== undefined) {
        const [commit, committed] = archiveText.trim().split(/\s+/);
        if (
          commit !== undefined &&
          committed !== undefined &&
          COMMIT_NAME_RE.test(commit)
        ) {
          out.commit = commit.slice(0, 12);
          out.committed = committed;
          out.dirty = false;
          return out;
        }
      }
      const sourceCtimeMs = yield* fileCtimeMs(
        pathService.join(root, "server", "source", "layer.ts"),
      );
      if (sourceCtimeMs !== undefined) {
        out.dirty = false;
        out.installed = formatLocalIsoFromMs(
          Math.trunc(sourceCtimeMs / 1000) * 1000,
        ).replace(/\.\d{3}(?=[+-]|Z$)/, "");
        const dirName = pathService.basename(root);
        if (COMMIT_NAME_RE.test(dirName)) {
          out.commit = dirName;
        }
      }
      return out;
    }

    const identity = yield* readGit(root, [
      "rev-parse",
      "--show-toplevel",
      "--short=12",
      "HEAD",
    ]);
    if (!identity.ok) return out;
    const lines = identity.stdout.trim().split(/\r?\n/);
    if (lines.length !== 2) return out;
    const toplevel = yield* fs
      .realPath(lines[0]!)
      .pipe(Effect.orElseSucceed(() => lines[0]!));
    const canonRoot = yield* fs.realPath(root).pipe(Effect.orElseSucceed(() => root));
    if (toplevel !== canonRoot) return out;

    out.commit = lines[1]!;
    if (options?.identityOnly) return out;
    const codexMarker = yield* statIfExists(
      pathService.join(root, ".codex-marketplace-install.json"),
    );
    const [committed, dirty] = yield* Effect.all(
      [
        readGit(root, ["show", "--no-patch", "--format=%cI", "HEAD"]),
        codexMarker?.type === "File"
          ? Effect.succeed(false)
          : readGit(root, [
              "status",
              "--porcelain",
              "--untracked-files=all",
              "--",
              ".",
            ]).pipe(
              Effect.map((status) =>
                status.ok ? status.stdout.length > 0 : undefined,
              ),
            ),
      ],
      { concurrency: "unbounded" },
    );
    if (committed.ok && committed.stdout.trim().length > 0) {
      out.committed = committed.stdout.trim();
    }
    if (dirty !== undefined) {
      out.dirty = dirty;
    }
    return out;
  },
);

/**
 * Format one-line payload provenance label,
 * e.g. `abc123def456+, committed 2026-...` or `abc123def456, installed 2026-...`.
 */
export const provenanceLabel = (provenance: PayloadProvenance): string => {
  const commit = provenance.commit;
  if (!commit) {
    return provenance.installed !== undefined
      ? `installed ${provenance.installed}`
      : "unknown source";
  }
  const label = `${commit}${provenance.dirty ? "+" : ""}`;
  if (provenance.committed !== undefined) {
    return `${label}, committed ${provenance.committed}`;
  }
  if (provenance.installed !== undefined) {
    return `${label}, installed ${provenance.installed}`;
  }
  return label;
};

/**
 * Whether two commits of the checkout at `root` hold the same code for a running Leaf to
 * load, as where only pages or the tests beside the code changed between them. False
 * where Git can't say, as in an install without `.git`, which may stand in another
 * checkout, or in a checkout that lacks one of the commits.
 */
const sameCode = Effect.fnUntraced(function* (
  root: string,
  before: string,
  after: string,
) {
  const fs = yield* FileSystem.FileSystem;
  const pathService = yield* Path.Path;
  if (!(yield* fs.exists(pathService.join(root, ".git")))) return false;
  return (yield* readGit(root, [
    ...["diff", "--quiet", before, after, "--"],
    ...["server", "browser", "packages", ":(exclude,glob)**/*.test.ts"],
  ])).ok;
});

/**
 * Whether `recorded`, the provenance a server or an adapter stored as it started, is of
 * the Leaf this process runs: the same checkout or install, at a commit with the same
 * code (`sameCode`). Uncommitted edits don't count, since the record can't say whether
 * they changed after that process started. `payloadRoot` is another Leaf to ask about.
 */
export const isRunningLeaf = Effect.fn("layer.isRunningLeaf")(function* (
  recorded: {
    readonly path?: unknown;
    readonly commit?: unknown;
    readonly installed?: unknown;
  },
  payloadRoot?: string,
): Effect.fn.Return<
  boolean,
  PlatformError.PlatformError,
  FileSystem.FileSystem | Path.Path | ChildProcessSpawner.ChildProcessSpawner
> {
  if (typeof recorded.path !== "string") return false;
  const root = yield* resolvePayloadRoot(payloadRoot);
  if (recorded.path !== root) return false;
  const { commit, installed } = yield* installProvenance({
    root,
    identityOnly: true,
  });
  const before = recorded.commit ?? undefined;
  if (before !== commit) {
    return (
      Predicate.isString(before) &&
      commit !== undefined &&
      (yield* sameCode(root, before, commit))
    );
  }
  if (commit === undefined && installed !== undefined) {
    return recorded.installed === installed;
  }
  return true;
});

/** `$XDG_CONFIG_HOME/leaf/config.toml` (`~/.config/leaf/config.toml`). */
export const settingsPath = Effect.fnUntraced(function* (): Effect.fn.Return<
  string,
  never,
  Path.Path
> {
  const pathService = yield* Path.Path;
  const baseDir =
    (yield* readEnv("XDG_CONFIG_HOME")) ?? pathService.join(homeDir(), ".config");
  return pathService.join(baseDir, "leaf", "config.toml");
});

export interface MachineSettings {
  readonly host?: string | undefined;
  readonly instructions?: string | undefined;
  readonly full_trace?: boolean | undefined;
}

/** Read and validate `~/.config/leaf/config.toml`. */
export const readMachineSettings = Effect.fn("layer.readMachineSettings")(function* (
  explicitPath?: string,
): Effect.fn.Return<
  MachineSettings,
  RefusedError | PlatformError.PlatformError,
  FileSystem.FileSystem | Path.Path
> {
  const fs = yield* FileSystem.FileSystem;
  const target = explicitPath ?? (yield* settingsPath());
  const text = yield* fs
    .readFileString(target)
    .pipe(Effect.catchIf(isAbsentError, () => Effect.undefined));
  if (text === undefined) return {};

  const parsedResult = Toml.parse(text);
  if (Result.isFailure(parsedResult)) {
    return yield* new RefusedError({
      reason: `${target}: ${parsedResult.failure.message}`,
    });
  }
  const parsed = parsedResult.success;

  const out: { host?: string; instructions?: string; full_trace?: boolean } = {};
  if ("host" in parsed) {
    if (!Predicate.isString(parsed["host"])) {
      return yield* new RefusedError({
        reason: `${target}: host takes a string, not ${JSON.stringify(parsed["host"])}`,
      });
    }
    out.host = parsed["host"];
  }
  if ("instructions" in parsed) {
    if (!Predicate.isString(parsed["instructions"])) {
      return yield* new RefusedError({
        reason: `${target}: instructions takes a string, not ${JSON.stringify(parsed["instructions"])}`,
      });
    }
    out.instructions = parsed["instructions"];
  }
  if ("full_trace" in parsed) {
    if (!Predicate.isBoolean(parsed["full_trace"])) {
      return yield* new RefusedError({
        reason: `${target}: full_trace takes true or false, not ${JSON.stringify(parsed["full_trace"])}`,
      });
    }
    out.full_trace = parsed["full_trace"];
  }
  return out;
});

/** Trimmed `instructions` from machine settings, or `null` when unset/blank. */
export const userInstructions = Effect.fn("layer.userInstructions")(
  function* (): Effect.fn.Return<
    string | null,
    RefusedError | PlatformError.PlatformError,
    FileSystem.FileSystem | Path.Path
  > {
    const cfg = yield* readMachineSettings();
    const trimmed = (cfg.instructions ?? "").trim();
    return trimmed.length > 0 ? trimmed : null;
  },
);

// --- Package snapshot reading & selection ---

const sortByName = <T extends { readonly name: string }>(
  items: ReadonlyArray<T>,
): Array<T> =>
  [...items].sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0));

/** Map relative filenames to their served paths (`.ts` -> `.js`, skipping `.d.ts`),
 *  returning `served -> disk` and refusing any `.js` / `.ts` sibling clash under `root`. */
export const servedModules = (
  root: string,
  files: ReadonlyArray<string>,
): Effect.Effect<ReadonlyMap<string, string>, RefusedError> => {
  const resolved = new Map<string, string>();
  for (const file of files) {
    const served = file.endsWith(".ts") ? tsToJsName(file) : file;
    if (served === undefined) continue;
    const existing = resolved.get(served);
    if (existing !== undefined && existing !== file) {
      const ts = file.endsWith(".ts") ? file : existing;
      return Effect.fail(
        new RefusedError({
          reason: `${root}/${served} and ${root}/${ts} both exist; keep one`,
        }),
      );
    }
    resolved.set(served, file);
  }
  return Effect.succeed(resolved);
};

const readPackageDir = Effect.fnUntraced(function* (
  root: string,
  relDir: string,
  flat: boolean,
): Effect.fn.Return<
  {
    readonly files: ReadonlyArray<string>;
    readonly sources: ReadonlyMap<string, string>;
    readonly instructions: ReadonlyArray<readonly [string, string]>;
  },
  RefusedError | PlatformError.PlatformError,
  FileSystem.FileSystem | Path.Path
> {
  const fs = yield* FileSystem.FileSystem;
  const pathService = yield* Path.Path;
  const dirPath = pathService.join(root, relDir);
  const rawEntries = yield* fs
    .readDirectoryEntries(dirPath)
    .pipe(Effect.catchIf(isAbsentError, () => Effect.succeed([] as const)));
  const allowTs = !flat && relDir !== "vendor" && !relDir.startsWith("vendor/");

  const files: Array<string> = [];
  const sources = new Map<string, string>();
  const instructions: Array<readonly [string, string]> = [];

  for (const entry of sortByName(rawEntries)) {
    const fullPath = pathService.join(dirPath, entry.name);
    const relPath = `${relDir}/${entry.name}`;
    const targetType =
      entry.type === "SymbolicLink"
        ? (yield* statIfExists(fullPath))?.type
        : entry.type;

    if (targetType === "File") {
      if (flat) {
        if (!INSTRUCTIONS_FILE_RE.test(entry.name)) {
          return yield* new RefusedError({
            reason: `${fullPath} must be named <audience>.md`,
          });
        }
        files.push(relPath);
        const text = (yield* readUtf8File(fullPath)).trim();
        if (text.length > 0) {
          instructions.push([entry.name.slice(0, -3), `${text}\n`]);
        }
      } else if (allowTs || !entry.name.endsWith(".ts")) {
        files.push(relPath);
      }
      continue;
    }

    if (flat) {
      return yield* new RefusedError({ reason: `${fullPath} must be a file` });
    }

    if (entry.type === "Directory") {
      const nested = yield* readPackageDir(root, relPath, false);
      files.push(...nested.files);
      for (const [served, disk] of nested.sources) sources.set(served, disk);
      continue;
    }

    return yield* new RefusedError({
      reason: `${fullPath} must be a file or real directory`,
    });
  }

  if (!allowTs) return { files, sources, instructions };
  const mapped = yield* servedModules(root, files);
  for (const [served, disk] of mapped) {
    if (disk !== served) sources.set(served, disk);
  }
  return { files: [...mapped.keys()], sources, instructions };
});

const readPackageFilesWithSources = Effect.fnUntraced(function* (
  root: string,
  names: ReadonlyArray<string>,
  directories: ReadonlyArray<string>,
): Effect.fn.Return<
  {
    readonly files: ReadonlyArray<string>;
    readonly sources: ReadonlyMap<string, string>;
  },
  RefusedError | PlatformError.PlatformError,
  FileSystem.FileSystem | Path.Path
> {
  const pathService = yield* Path.Path;
  const files: Array<string> = [];
  const sources = new Map<string, string>();

  for (const name of names) {
    const fullPath = pathService.join(root, name);
    let info = yield* inspectEntry(fullPath);
    let diskName = name;
    if (!info.stands && name.endsWith(".js")) {
      diskName = `${name.slice(0, -3)}.ts`;
      info = yield* inspectEntry(pathService.join(root, diskName));
    }
    if (info.type === "File") {
      files.push(name);
      if (diskName !== name) sources.set(name, diskName);
    } else if (info.stands) {
      return yield* new RefusedError({ reason: `${fullPath} must be a file` });
    }
  }

  for (const dirName of directories) {
    const dirPath = pathService.join(root, dirName);
    const info = yield* inspectEntry(dirPath);
    if (info.stands && info.type !== "Directory") {
      return yield* new RefusedError({ reason: `${dirPath} must be a directory` });
    }
    if (info.type === "Directory") {
      const sub = yield* readPackageDir(root, dirName, false);
      files.push(...sub.files);
      for (const [served, disk] of sub.sources) sources.set(served, disk);
    }
  }

  return { files, sources };
});

/**
 * Validate and list selected files and subdirectories inside one package root
 * without reading file contents (mapping `.ts` widget and runtime sources to
 * served `.js` paths, ignoring `.d.ts`, and leaving `vendor/` plain JS/assets).
 * Used by `layer-sheets.ts` to validate and discover stylesheets, `icon.svg`,
 * and `vendor/` only for commands that assemble served layer files.
 */
export const readPackageFiles = Effect.fn("layer.readPackageFiles")(function* (
  root: string,
  names: ReadonlyArray<string>,
  directories: ReadonlyArray<string>,
): Effect.fn.Return<
  ReadonlyArray<string>,
  RefusedError | PlatformError.PlatformError,
  FileSystem.FileSystem | Path.Path
> {
  return (yield* readPackageFilesWithSources(root, names, directories)).files;
});

/**
 * Validate and inventory one package's vocabulary inputs (`registry.json`,
 * `widgets/`, and `instructions/*.md`) into an ordered `PackageSnapshot`.
 * Leaves stylesheets and `vendor/` untouched so `leaf page reference` never
 * checks unrelated asset files.
 */
export const readPackage = Effect.fn("layer.readPackage")(function* (
  root: string,
): Effect.fn.Return<
  PackageSnapshot,
  RefusedError | PlatformError.PlatformError,
  FileSystem.FileSystem | Path.Path
> {
  const pathService = yield* Path.Path;
  const rootInfo = yield* inspectEntry(root);
  if (rootInfo.stands && rootInfo.type !== "Directory") {
    return yield* new RefusedError({ reason: `${root} must be a directory` });
  }

  const base = yield* readPackageFilesWithSources(root, ["registry.json"], ["widgets"]);
  const files = [...base.files];
  const registryText = files.includes("registry.json")
    ? yield* readUtf8File(pathService.join(root, "registry.json"))
    : undefined;

  const instrPath = pathService.join(root, INSTRUCTIONS_DIR);
  const instrInfo = yield* inspectEntry(instrPath);
  if (instrInfo.stands && instrInfo.type !== "Directory") {
    return yield* new RefusedError({ reason: `${instrPath} must be a directory` });
  }
  const instructions: Array<readonly [string, string]> = [];
  if (instrInfo.type === "Directory") {
    const sub = yield* readPackageDir(root, INSTRUCTIONS_DIR, true);
    files.push(...sub.files);
    instructions.push(...sub.instructions);
  }

  return {
    root,
    name: pathService.basename(root),
    files,
    ...(base.sources.size > 0 ? { sources: base.sources } : {}),
    registryText,
    instructions,
  };
});

/** Select one installed snapshot or bundled package with `name`. */
export const namedPackage = Effect.fn("layer.namedPackage")(function* (
  name: string,
  bundledPackagesDir?: string,
  installedPackagesDir?: string,
): Effect.fn.Return<
  string | undefined,
  RefusedError | PlatformError.PlatformError,
  FileSystem.FileSystem | Path.Path
> {
  const fs = yield* FileSystem.FileSystem;
  const pathService = yield* Path.Path;
  const bundledDir =
    bundledPackagesDir ?? pathService.join(yield* pluginRoot(), "packages");
  const installedDir = installedPackagesDir ?? (yield* installedNamesDir());
  const installedLink = pathService.join(installedDir, name);
  const linkInfo = yield* lstatIfExists(installedLink);
  if (linkInfo?.type === "SymbolicLink") {
    const resolved = yield* fs
      .realPath(installedLink)
      .pipe(Effect.catchIf(isAbsentError, () => Effect.undefined));
    if (resolved !== undefined) {
      const targetInfo = yield* statIfExists(resolved);
      if (targetInfo?.type === "Directory") {
        return resolved;
      }
    }
    const rawTarget = yield* fs
      .readLink(installedLink)
      .pipe(Effect.catchIf(isAbsentError, () => Effect.succeed(installedLink)));
    const snapshot = pathService.resolve(pathService.dirname(installedLink), rawTarget);
    return yield* new RefusedError({
      reason: `installed package '${name}' has lost ${snapshot}; install it again`,
    });
  }
  const bundled = pathService.join(bundledDir, name);
  const bundledInfo = yield* statIfExists(bundled);
  return bundledInfo?.type === "Directory" ? bundled : undefined;
});

const installedNamesDir = Effect.fnUntraced(function* () {
  const pathService = yield* Path.Path;
  return pathService.join(yield* stateHomeRoot(), "packages", "names");
});

const installedNames = Effect.fnUntraced(function* () {
  const fs = yield* FileSystem.FileSystem;
  return yield* fs
    .readDirectory(yield* installedNamesDir())
    .pipe(Effect.catchIf(isAbsentError, () => Effect.succeed([])));
});

/** Every bundled and installed package this machine can select, sorted by name. */
export const selectablePackages = Effect.fn("layer.selectablePackages")(
  function* (): Effect.fn.Return<
    ReadonlyArray<SelectablePackage>,
    PlatformError.PlatformError,
    FileSystem.FileSystem | Path.Path
  > {
    const fs = yield* FileSystem.FileSystem;
    const pathService = yield* Path.Path;
    const bundledDir = pathService.join(yield* pluginRoot(), "packages");
    const installedDir = yield* installedNamesDir();
    const names = [
      ...(yield* fs.readDirectory(bundledDir)),
      ...(yield* installedNames()),
    ];
    const result: Array<SelectablePackage> = [];
    for (const name of [...new Set(names)].sort()) {
      const root = yield* namedPackage(name, bundledDir, installedDir).pipe(
        Effect.catchTag("RefusedError", () => Effect.undefined),
      );
      if (root === undefined) continue;
      result.push({
        name,
        root,
        installed: root !== pathService.join(bundledDir, name),
      });
    }
    return result;
  },
);

const DEFAULT_PACKAGE_NAME = "default";

// File-mode Markdown dialect for `instructions/author.md` summaries.
const authorMarkdown = new MarkdownIt({ html: true, linkify: true });

/** First top-level paragraph of `instructions/author.md`, on one line. */
export const extractAuthorDescription = (markdown: string): string => {
  const tokens = authorMarkdown.parse(markdown, {});
  const open = tokens.findIndex((t) => t.type === "paragraph_open" && t.level === 0);
  return open < 0 ? "" : tokens[open + 1]!.content.trim().replace(/\s+/g, " ");
};

/** One unselected optional package available to add via `leaf page init --package`. */
export const AvailablePackageSchema = Schema.Struct({
  name: Schema.String.annotateKey({ description: "selectable package name" }),
  installed: Schema.Boolean.annotateKey({
    description: "true when resolved from the user's package store",
  }),
  description: Schema.String.annotateKey({
    description: "first paragraph of instructions/author.md",
  }),
  entries: Schema.Array(Schema.String).annotateKey({
    description: "declared registry keys",
  }),
  contracts: Schema.Array(Schema.String).annotateKey({
    description: "declared $data.contracts ids",
  }),
}).annotate({ identifier: "AvailablePackage" });

/** What a package's `registry.json` declares. */
export const packageDeclarations = (pkg: {
  readonly root: string;
  readonly registryText: string | undefined;
}) =>
  Effect.fromResult(
    parseRegistryDeclarations(pkg.registryText ?? "{}", `${pkg.root}/registry.json`),
  ).pipe(Effect.mapError(findingsToRefusedError));

/** What one selectable package declares, and its author's word on when to select it. */
export const summarizePackage = Effect.fnUntraced(function* ({
  installed,
  name,
  root,
}: SelectablePackage) {
  const pkg = yield* readPackage(root);
  const declarations = yield* packageDeclarations(pkg);
  const data = declarations["$data"];
  const contracts = Predicate.isObject(data) ? data["contracts"] : undefined;
  return {
    name,
    installed,
    description: extractAuthorDescription(
      new Map(pkg.instructions).get("author") ?? "",
    ),
    entries: Object.keys(declarations).filter((key) => !key.startsWith("$")),
    contracts: Object.keys(contracts ?? {}),
  };
});

/**
 * Every optional package this machine can select, without those that can't be read,
 * since a page that selects none of them must still work.
 */
export const optionalPackages = Effect.fn("layer.optionalPackages")(function* () {
  const optional = (yield* selectablePackages()).filter(
    ({ name }) => name !== DEFAULT_PACKAGE_NAME,
  );
  const summaries = yield* Effect.forEach(
    optional,
    (each) => summarizePackage(each).pipe(Effect.catch(() => Effect.undefined)),
    { concurrency: "unbounded" },
  );
  return summaries.filter(Predicate.isNotUndefined);
});

/** Resolve package selection strings in order. */
export const resolvePackages = Effect.fn("layer.resolvePackages")(function* (
  selected: ReadonlyArray<string>,
  baseDir: string,
): Effect.fn.Return<
  ReadonlyArray<string>,
  RefusedError | PlatformError.PlatformError,
  FileSystem.FileSystem | Path.Path
> {
  const pathService = yield* Path.Path;
  const root = yield* pluginRoot();
  const bundledPackagesDir = pathService.join(root, "packages");
  const defaultPackageDir = pathService.join(bundledPackagesDir, "default");
  const installedDir = yield* installedNamesDir();
  const resolved: Array<string> = [];

  const outcomes = yield* Effect.forEach(
    selected,
    (value) =>
      Effect.result(
        Effect.gen(function* () {
          if (HTML_NAME_RE.test(value)) {
            const named = yield* namedPackage(value, bundledPackagesDir, installedDir);
            if (named === undefined) {
              return yield* new RefusedError({
                reason:
                  `unknown package '${value}'; \`leaf package list\` prints the names ` +
                  `this machine can select, or write './${value}' for a package directory here`,
              });
            }
            return named === defaultPackageDir ? null : named;
          }
          if (pathService.isAbsolute(value)) {
            return yield* new RefusedError({
              reason:
                `package '${value}' is absolute; write it relative to this directory (./dir or ` +
                "../dir) or to home (~/dir), so the page does not publish a machine path",
            });
          }
          const expanded = expandHome(value, pathService);
          const target = pathService.isAbsolute(expanded)
            ? expanded
            : pathService.resolve(baseDir, expanded);
          if ((yield* lstatIfExists(target)) === undefined) {
            return yield* new RefusedError({
              reason: `package '${value}' is not a directory: nothing is at ${target}`,
            });
          }
          return target;
        }),
      ),
    { concurrency: "unbounded" },
  );

  for (const outcome of outcomes) {
    if (Result.isFailure(outcome)) return yield* outcome.failure;
    if (outcome.success !== null) resolved.push(outcome.success);
  }
  return resolved;
});

/**
 * Package instructions grouped by sorted audience, then by package in layer
 * precedence order.
 */
export const composedInstructions = (
  packages: ReadonlyArray<PackageSnapshot>,
): Readonly<Record<string, Readonly<Record<string, string>>>> => {
  const parts: Record<string, Record<string, string>> = {};
  for (const pkg of packages) {
    for (const [audience, text] of pkg.instructions) {
      (parts[audience] ??= {})[pkg.name] = text;
    }
  }
  const sorted: Record<string, Record<string, string>> = {};
  for (const audience of Object.keys(parts).sort()) {
    sorted[audience] = parts[audience]!;
  }
  return sorted;
};

/** Page-root-relative widget entry modules (`widgets/lf-*.js`) across `packages`. */
export const layerWidgets = (
  packages: ReadonlyArray<PackageSnapshot>,
): Array<string> => {
  const found = new Set<string>();
  for (const pkg of packages) {
    for (const relPath of pkg.files) {
      if (LAYER_WIDGET_ENTRY_RE.test(relPath)) {
        found.add(relPath);
      }
    }
  }
  return [...found].sort();
};

const wrapLayerUnavailable = (reason: string): RefusedError =>
  findingsToRefusedError([registryFinding("layer-unavailable", { error: reason })]);

/** Whether the package at `root` is one this Leaf ships. */
export const isShippedPackage = Effect.fnUntraced(function* (root: string) {
  const pathService = yield* Path.Path;
  const plugin = yield* pluginRoot();
  return (
    root === pathService.join(plugin, "browser") ||
    pathService.dirname(root) === pathService.join(plugin, "packages")
  );
});

/**
 * Metadata-only fingerprint of every file in the selected packages Leaf doesn't
 * ship. A process keeps the shipped `browser/` and bundled `packages/` it started
 * with, so it never checks those again. A name nothing is installed under is Leaf's own.
 */
export const packageStamp = Effect.fn("layer.packageStamp")(function* (
  selected: ReadonlyArray<string>,
  pageDir: string,
): Effect.fn.Return<
  string,
  PlatformError.PlatformError,
  FileSystem.FileSystem | Path.Path
> {
  const installed = new Set(yield* installedNames());
  const unshipped = selected.filter(
    (value) => !HTML_NAME_RE.test(value) || installed.has(value),
  );
  if (unshipped.length === 0) return `sel:${selected.join(",")}`;
  const extraResult = yield* Effect.result(resolvePackages(unshipped, pageDir));
  if (Result.isFailure(extraResult)) {
    if (extraResult.failure._tag === "RefusedError") {
      return `err:${selected.join(",")}:${extraResult.failure.reason}`;
    }
    return yield* extraResult.failure;
  }

  const roots = yield* Effect.filter(extraResult.success, (root) =>
    Effect.map(isShippedPackage(root), (shipped) => !shipped),
  );
  if (roots.length === 0) {
    return `sel:${selected.join(",")}`;
  }

  const dirs = roots.map((path) => ({ prefix: path, path }));
  return `sel:${selected.join(",")}|${yield* metadataStamp({ dirs })}`;
});

/** Where a package chosen by path is found, or null where each is chosen by name, which
 *  makes the same layer on every page. */
export const packagesBase = (
  packages: ReadonlyArray<string>,
  pageDir: string,
): string | null =>
  packages.every((value) => HTML_NAME_RE.test(value)) ? null : pageDir;

/** Words a refusal while reading a page's layer as that layer being unavailable. */
export const orLayerUnavailable = <A, E, R>(
  read: Effect.Effect<A, E | RefusedError, R>,
) =>
  Effect.mapError(read, (error) =>
    error instanceof RefusedError &&
    !error.findings?.some((f) => f.code === "layer-unavailable")
      ? wrapLayerUnavailable(error.reason)
      : error,
  );

/**
 * Resolve and inventory all ordered `PackageSnapshot`s for `record` relative to
 * `pageDir` (kernel `browser/`, bundled `default`, then each selected package),
 * preserving deterministic refusal order.
 */
export const readLayerPackages = Effect.fn("layer.readLayerPackages")(function* (
  record: LayerRecord,
  pageDir: string,
): Effect.fn.Return<
  ReadonlyArray<PackageSnapshot>,
  RefusedError | PlatformError.PlatformError,
  FileSystem.FileSystem | Path.Path
> {
  return yield* layerRoots(record.packages, pageDir).pipe(
    Effect.flatMap(Effect.forEach(readPackage)),
    orLayerUnavailable,
  );
});

/**
 * Run `read` with the packages a page records, or, where Leaf finds no package under one
 * of those names any more, with the rest. The page then draws and keeps its log without
 * what the lost package gave it, as it does once an update drops an element. Reading
 * the saved source (`readPageCandidate`) still refuses, which tells the agent, and so does
 * exporting, since whoever gets a copy couldn't tell that answers are missing from it.
 */
export const orWithoutLost = <A, E, R>(
  packages: ReadonlyArray<string>,
  pageDir: string,
  read: (packages: ReadonlyArray<string>) => Effect.Effect<A, E | RefusedError, R>,
) =>
  Effect.gen(function* () {
    const whole = yield* Effect.result(read(packages));
    if (Result.isSuccess(whole)) return whole.success;
    if (!(whole.failure instanceof RefusedError))
      return yield* Effect.fail(whole.failure);
    const found = yield* Effect.filter(packages, (value) =>
      Effect.map(Effect.result(resolvePackages([value], pageDir)), Result.isSuccess),
    );
    return yield* found.length < packages.length
      ? read(found)
      : Effect.fail(whole.failure);
  });

/**
 * The layer a page selecting `pkg` alone composes: kernel, bundled `default`,
 * then `pkg`, once.
 */
export const packageLayer = Effect.fn("layer.packageLayer")(function* (
  pkg: PackageSnapshot,
) {
  const base = yield* readLayerPackages({ packages: [] }, pkg.root);
  return [...base.filter((each) => each.root !== pkg.root), pkg];
});

// --- Shared composition boundary & candidate page vocabulary ---

const readPageWidgetPaths = Effect.fnUntraced(function* (
  pageDir: string,
): Effect.fn.Return<
  ReadonlyArray<string>,
  RefusedError | PlatformError.PlatformError,
  FileSystem.FileSystem | Path.Path
> {
  const fs = yield* FileSystem.FileSystem;
  const pathService = yield* Path.Path;
  const widgetsDir = pathService.join(pageDir, "page", "widgets");
  const entries = yield* fs
    .readDirectoryEntries(widgetsDir)
    .pipe(Effect.catchIf(isAbsentError, () => Effect.succeed([] as const)));
  const raw: Array<string> = [];
  for (const entry of entries) {
    if (!PAGE_WIDGET_ENTRY_RE.test(entry.name)) {
      continue;
    }
    const isFile =
      entry.type === "File" ||
      (entry.type === "SymbolicLink" &&
        (yield* statIfExists(pathService.join(widgetsDir, entry.name)))?.type ===
          "File");
    if (isFile) {
      raw.push(entry.name);
    }
  }
  return [...(yield* servedModules(widgetsDir, raw)).keys()]
    .map((name) => `page/widgets/${name}`)
    .sort();
});

export const parsePackageDeclarations = (
  packages: ReadonlyArray<PackageSnapshot>,
): Result.Result<ReadonlyArray<RegistryObject>, ReadonlyArray<RegistryFinding>> => {
  const result: Array<RegistryObject> = [];
  for (const pkg of packages) {
    if (pkg.registryText === undefined) continue;
    const parsed = parseRegistryDeclarations(
      pkg.registryText,
      `${pkg.root}/registry.json`,
    );
    if (Result.isFailure(parsed)) return Result.fail(parsed.failure);
    result.push(parsed.success);
  }
  return Result.succeed(result);
};

/**
 * What the declarations of each of `packages` that Leaf doesn't ship say with no effect
 * in `registry`. It is advice, whatever the package's own check refuses, since a page's
 * author may have no way to change a package they selected.
 */
export const packageAdvice = Effect.fn("layer.packageAdvice")(function* (
  packages: ReadonlyArray<PackageSnapshot>,
  registry: RegistryObject,
) {
  const found: Array<StructuredFinding> = [];
  for (const pkg of packages) {
    if (yield* isShippedPackage(pkg.root)) continue;
    const path = `${pkg.root}/registry.json`;
    const declared = parseRegistryDeclarations(pkg.registryText ?? "{}", path);
    if (Result.isFailure(declared)) continue;
    for (const finding of declarationFindings(declared.success, registry, path))
      found.push(toStructuredFinding({ ...finding, severity: "warning" }));
  }
  return found;
});

/**
 * Shared composition boundary over resolved `PackageSnapshot`s plus raw authored
 * page declarations and widget paths (zero filesystem I/O, no candidate-only
 * `unnamed-module` check), reusable by both live candidate reads and stored-
 * revision inspection.
 */
export const composePageFromSnapshots = (options: {
  readonly packages: ReadonlyArray<PackageSnapshot>;
  readonly packageNames: ReadonlyArray<string>;
  readonly rawPageRegistry?: string | undefined;
  readonly pageRegistryPath: string;
  readonly pageWidgets: ReadonlyArray<string>;
  readonly layerPath: string;
}): Effect.Effect<ComposedPage, RefusedError> =>
  Effect.gen(function* () {
    const parsedLayer = parsePackageDeclarations(options.packages);
    if (Result.isFailure(parsedLayer)) {
      return yield* wrapLayerUnavailable(formatFindingsMessage(parsedLayer.failure));
    }
    const layerDeclarations = parsedLayer.success;

    let pageDeclarations: RegistryObject = {};
    if (options.rawPageRegistry !== undefined) {
      const parsed = parseRegistryDeclarations(
        options.rawPageRegistry,
        options.pageRegistryPath,
      );
      if (Result.isFailure(parsed)) {
        return yield* findingsToRefusedError(parsed.failure);
      }
      pageDeclarations = parsed.success;
    }

    const origin =
      Object.keys(pageDeclarations).length > 0
        ? options.pageRegistryPath
        : options.layerPath;
    const composed = composeRegistry({
      layerDeclarations,
      pageDeclarations,
      packageNames: options.packageNames,
      widgetPaths: [...layerWidgets(options.packages), ...options.pageWidgets],
      source: origin,
    });
    if (Result.isFailure(composed)) {
      return yield* findingsToRefusedError(composed.failure);
    }

    return {
      ...composed.success,
      instructions: composedInstructions(options.packages),
      packages: options.packages,
    };
  });

/**
 * Read the page's live candidate vocabulary, its own declarations, and its
 * layer instructions from one resolved snapshot, enforcing the candidate-only
 * `unnamed-module` check on `page/widgets/lf-*.{js,ts}`.
 */
export const readPageCandidate = Effect.fn("layer.readPageCandidate")(function* (
  pageDir: string,
): Effect.fn.Return<
  ComposedPage | null,
  RefusedError | PlatformError.PlatformError,
  FileSystem.FileSystem | Path.Path
> {
  const record = yield* readLayerRecord(pageDir);
  if (record === null) {
    return null;
  }
  const packages = yield* readLayerPackages(record, pageDir);

  const pathService = yield* Path.Path;
  const pageRegistryPath = pathService.join(pageDir, "page", "registry.json");
  const layerPath = pathService.join(pageDir, LAYER_FILE);
  const [rawPageRegistry, pageWidgets] = yield* Effect.all(
    [
      readUtf8File(pageRegistryPath).pipe(
        Effect.catchTag("PlatformError", (error) =>
          isAbsentError(error) ? Effect.undefined : Effect.fail(error),
        ),
      ),
      readPageWidgetPaths(pageDir),
    ],
    { concurrency: "unbounded" },
  );

  const composed = yield* composePageFromSnapshots({
    packages,
    packageNames: record.packages,
    rawPageRegistry,
    pageRegistryPath,
    pageWidgets,
    layerPath,
  });

  const moduleValues = new Set(
    Object.values(composed.registry[MODULES] as Record<string, string>),
  );
  const unnamed = pageWidgets.filter((p) => !moduleValues.has(p)).sort();
  if (unnamed.length > 0) {
    return yield* findingsToRefusedError([
      registryFinding("unnamed-module", {
        registry: pageRegistryPath,
        modules: unnamed,
      }),
    ]);
  }

  return composed;
});

/** The page's live candidate vocabulary, or the same `no-layer` refusal when absent. */
export const requirePageCandidate = Effect.fnUntraced(function* (pageDir: string) {
  const candidate = yield* readPageCandidate(pageDir);
  if (candidate === null) return yield* noLayerError(pageDir);
  return candidate;
});

/** The result printed by `leaf page reference`. */
export const PageReferenceResult = Schema.StructWithRest(
  Schema.Struct({
    $layer: Schema.optionalKey(
      Schema.Struct({
        packages: Schema.Array(Schema.String),
      }),
    ).annotateKey({ description: "the page's selected packages" }),
    $modules: Schema.optionalKey(
      Schema.Record(Schema.String, Schema.String),
    ).annotateKey({
      description: "widget tags mapped to their module paths",
    }),
    $instructions: Schema.optionalKey(
      Schema.Record(Schema.String, Schema.Record(Schema.String, Schema.String)),
    ).annotateKey({
      description:
        "package instructions grouped by audience then package in layer order",
    }),
    $data: Schema.optionalKey(
      Schema.StructWithRest(
        Schema.Struct({
          contracts: Schema.Record(
            Schema.String,
            Schema.Record(Schema.String, Schema.Unknown),
          ),
        }),
        [Schema.Record(Schema.String, Schema.Unknown)],
      ),
    ).annotateKey({ description: "data contracts available to the page" }),
    "$available-packages": Schema.optionalKey(
      Schema.Array(AvailablePackageSchema),
    ).annotateKey({
      description:
        "unselected optional packages; name them beside the page's own packages in `leaf page init --package`",
    }),
  }),
  [Schema.Record(Schema.String, Schema.Unknown)],
);
export type PageReferenceResult = typeof PageReferenceResult.Type;

/**
 * The candidate vocabulary (without the sections only Leaf reads, such as `$events`)
 * with the layer's shared package instructions under `$instructions`
 * (audience -> package -> Markdown in layer precedence order), resolved from
 * one snapshot, plus unselected optional packages under `$available-packages`.
 * When `names` is non-empty, returns only those exact top-level keys and
 * refuses any unknown key (hinting `leaf page init --package ...` for tags
 * provided by bundled or installed packages).
 */
export const cmdReference = Effect.fn("layer.cmdReference")(function* (
  pageDir: string,
  names: ReadonlyArray<string> = [],
): Effect.fn.Return<
  PageReferenceResult,
  RefusedError | PlatformError.PlatformError,
  FileSystem.FileSystem | Path.Path
> {
  const candidate = yield* requirePageCandidate(pageDir);
  const {
    $events: _events,
    $keys: _keys,
    $states: _states,
    $passages: _passages,
    $names: _names,
    $authored: _authored,
    ...rest
  } = candidate.registry;
  const selected = candidate.registry.$layer.packages;
  const available = (yield* optionalPackages()).filter(
    ({ name }) => !selected.includes(name),
  );
  const reference: RegistryObject = {
    ...rest,
    $instructions: candidate.instructions,
    "$available-packages": available,
  };
  if (names.length === 0) {
    return reference as PageReferenceResult;
  }
  const unknown = names.filter((name) => !Object.hasOwn(reference, name));
  if (unknown.length > 0) {
    const lines = unknown.map((name) => {
      const providers = available.filter(({ entries }) => entries.includes(name));
      const cmds = providers.map((pkg) => {
        const flags = [...selected, pkg.name]
          .map((each) => `--package ${shellQuote(each)}`)
          .join(" ");
        return `\`leaf page init ${flags} ${shellQuote(pageDir)}\``;
      });
      return cmds.length > 0
        ? `${formatQuoted(name)} is not in this page's reference; add it with ${cmds.join(" or ")}`
        : `${formatQuoted(name)} is not in this page's reference`;
    });
    return yield* new RefusedError({ reason: lines.join("\n") });
  }
  return Object.fromEntries(
    names.map((name) => [name, reference[name]]),
  ) as PageReferenceResult;
});
