/**
 * Layer package reading, `layer.json` record resolution, and candidate page
 * vocabulary / `leaf page reference` composition
 * (`src/leaf/source/{package,layer,vocabulary}.py`, `src/leaf/source/registry/storage.py`).
 *
 * Uses Effect `FileSystem`, `Path`, and `Config` directly (zero `node:*` imports).
 * Pure vocabulary transforms live in `server/source/registry.ts`.
 */
import {
  Config,
  Effect,
  FileSystem,
  Option,
  Path,
  type PlatformError,
  Predicate,
} from "effect";
import { homeDir } from "../platform/fs-ops";
import { RefusedError } from "../platform/refusals";
import { pluginRoot } from "../storage/files";
import {
  completeDeclarations,
  composePageRegistry,
  HTML_NAME,
  KERNEL_PROTOCOL,
  kernelRegistry,
  mergeLayerDeclarations,
  MODULES,
  modulePaths,
  type PageRegistry,
  parseRegistryDeclarations,
  RegistryError,
  type RegistryObject,
  registryError,
  stampComposition,
} from "./registry";

export const LAYER_FILE = "layer.json";

const INSTRUCTIONS_DIR = "instructions";
const PACKAGE_FILES = [
  "theme.css",
  "widget-shadow.css",
  "defaults.css",
  "overrides.css",
  "chrome.css",
  "registry.json",
] as const;
const PACKAGE_DIRS = ["widgets", "vendor", INSTRUCTIONS_DIR] as const;
const KERNEL_FILES = [
  "shadow.css",
  "base.css",
  "elements.css",
  "layouts.css",
  "state.css",
  "styles/control-face.css",
  "styles/page-control-face.css",
  "styles/markup.css",
  "styles/parts.css",
  "styles/shadow-leading.css",
  "styles/components/inline-face.css",
  "styles/components/code-face.css",
  "styles/components/prose-face.css",
  "styles/vendor/page-controls.css",
  "registry.json",
  "icon.svg",
] as const;
const KERNEL_DIRS = ["widgets"] as const;

const HTML_NAME_RE = new RegExp(`^${HTML_NAME}$`);
const INSTRUCTIONS_FILE_RE = new RegExp(`^${HTML_NAME}\\.md$`);
const LAYER_WIDGET_ENTRY_RE = /^lf-[^/]*\.js$/;
const PAGE_WIDGET_ENTRY_RE = /^lf-.*\.js$/;

const utf8FatalDecoder = new TextDecoder("utf-8", { fatal: true });

export interface LayerRecord {
  readonly packages: ReadonlyArray<string>;
}

export interface PackageVocabulary {
  readonly root: string;
  readonly name: string;
  readonly registryBytes: Uint8Array | undefined;
  readonly widgets: ReadonlyArray<string>;
  readonly instructions: ReadonlyArray<readonly [string, Uint8Array]>;
  readonly fault: string | null;
}

export interface LayerVocabulary {
  readonly registry: RegistryObject;
  readonly widgets: ReadonlySet<string>;
  readonly instructions: Readonly<Record<string, Readonly<Record<string, string>>>>;
  readonly packages: ReadonlyArray<PackageVocabulary>;
}

const isAbsentError = (err: PlatformError.PlatformError): boolean =>
  err.reason._tag === "NotFound" || err.reason._tag === "BadResource";

const statIfExists = Effect.fnUntraced(function* (
  targetPath: string,
): Effect.fn.Return<
  FileSystem.File.Info | undefined,
  PlatformError.PlatformError,
  FileSystem.FileSystem
> {
  const fs = yield* FileSystem.FileSystem;
  return yield* fs
    .stat(targetPath)
    .pipe(Effect.catchIf(isAbsentError, () => Effect.undefined));
});

const lstatIfExists = Effect.fnUntraced(function* (
  targetPath: string,
): Effect.fn.Return<
  FileSystem.File.Info | undefined,
  PlatformError.PlatformError,
  FileSystem.FileSystem
> {
  const fs = yield* FileSystem.FileSystem;
  return yield* fs
    .lstat(targetPath)
    .pipe(Effect.catchIf(isAbsentError, () => Effect.undefined));
});

/**
 * Inspect `targetPath` in one `lstat` call, following with `stat` only when
 * `targetPath` is a symbolic link (`lstat` already settles regular files and
 * real directories).
 */
const inspectEntry = Effect.fnUntraced(function* (
  targetPath: string,
): Effect.fn.Return<
  {
    readonly stands: boolean;
    readonly type: FileSystem.File.Type | undefined;
  },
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
const expandHome = (rawPath: string, pathService: Path.Path): string => {
  if (rawPath === "~") return homeDir();
  if (rawPath.startsWith("~/")) return pathService.join(homeDir(), rawPath.slice(2));
  return rawPath;
};

/** Pure path to `$XDG_STATE_HOME/leaf/packages` (without creating or chmodding it). */
const packageStorePath = Effect.fnUntraced(function* (): Effect.fn.Return<
  string,
  never,
  Path.Path
> {
  const pathService = yield* Path.Path;
  const xdgState = yield* Config.option(Config.String("XDG_STATE_HOME")).pipe(
    Effect.orElseSucceed(() => Option.none<string>()),
  );
  const stateBase =
    Option.isSome(xdgState) && xdgState.value.length > 0
      ? xdgState.value
      : pathService.join(homeDir(), ".local", "state");
  return pathService.join(stateBase, "leaf", "packages");
});

const decodeUtf8 = (bytes: Uint8Array, fullPath: string): string => {
  try {
    return utf8FatalDecoder.decode(bytes);
  } catch {
    throw new RefusedError({ reason: `${fullPath} must be UTF-8` });
  }
};

// --- Layer record (`layer.json`) ---

const parseLayerFormat = (formatValue: unknown): number | null => {
  if (!Predicate.isString(formatValue)) {
    return null;
  }
  const slash = formatValue.lastIndexOf("/");
  if (slash === -1) {
    return null;
  }
  const kind = formatValue.slice(0, slash);
  const protocol = formatValue.slice(slash + 1);
  if (kind !== "leaf-layer" || !/^[0-9]+$/.test(protocol)) {
    return null;
  }
  return Number(protocol);
};

/**
 * Read `<pageDir>/layer.json` (`registry.storage.layer_record`).
 *
 * Returns `null` when `layer.json` is absent or holds no `leaf-layer/<protocol>`
 * format. Refuses higher protocols (`newer-layer`), lower protocols (`foreign-layer`),
 * and corrupt JSON or invalid `packages` (`layer-unavailable`) cleanly as `RefusedError`.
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
    catch: (error) => {
      const message = error instanceof Error ? error.message : String(error);
      return registryError("layer-unavailable", undefined, "", {
        error: `${layerPath} is not a JSON record: ${message}`,
      }).toRefusedError();
    },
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
    const values = {
      page: pageDir,
      leaf: root,
      protocol: KERNEL_PROTOCOL,
    };
    const error =
      recorded > KERNEL_PROTOCOL
        ? registryError("newer-layer", undefined, "", values)
        : registryError("foreign-layer", undefined, "", { ...values, recorded });
    return yield* error.toRefusedError();
  }

  const packages = parsed["packages"];
  if (
    !Array.isArray(packages) ||
    !packages.every((item) => Predicate.isString(item) && item.length > 0)
  ) {
    return yield* registryError("layer-unavailable", undefined, "", {
      error: `${layerPath}: \`packages\` must be a list of non-empty strings`,
    }).toRefusedError();
  }

  return { packages: [...packages] };
});

// --- Package reading & selection ---

const walkPackageTree = Effect.fnUntraced(function* (
  root: string,
  relDir: string,
  recordWidgets: boolean,
  widgets: Array<string>,
  faults: Array<string>,
): Effect.fn.Return<
  void,
  PlatformError.PlatformError,
  FileSystem.FileSystem | Path.Path
> {
  const fs = yield* FileSystem.FileSystem;
  const pathService = yield* Path.Path;
  const dirPath = pathService.join(root, relDir);
  const entries = yield* fs
    .readDirectoryEntries(dirPath)
    .pipe(Effect.catchIf(isAbsentError, () => Effect.succeed([] as const)));
  const sorted = [...entries].sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0));

  for (const entry of sorted) {
    const fullPath = pathService.join(dirPath, entry.name);
    const relPath = `${relDir}/${entry.name}`;
    if (entry.type === "File") {
      if (recordWidgets && !entry.name.endsWith(".ts")) {
        widgets.push(relPath);
      }
      continue;
    }
    if (entry.type === "Directory") {
      yield* walkPackageTree(root, relPath, recordWidgets, widgets, faults);
      continue;
    }
    if (entry.type === "SymbolicLink") {
      const target = yield* statIfExists(fullPath);
      if (target?.type === "File") {
        if (recordWidgets && !entry.name.endsWith(".ts")) {
          widgets.push(relPath);
        }
        continue;
      }
    }
    faults.push(`${fullPath} must be a file or real directory`);
  }
});

/**
 * Read one package's vocabulary inputs (`registry.json`, `widgets/`, `instructions/`)
 * and check its directory/file shapes (`src/leaf/source/package.py:read_package`).
 */
export const readPackage = Effect.fn("layer.readPackage")(function* (
  root: string,
  options?: {
    readonly names?: ReadonlyArray<string>;
    readonly directories?: ReadonlyArray<string>;
  },
): Effect.fn.Return<
  PackageVocabulary,
  PlatformError.PlatformError,
  FileSystem.FileSystem | Path.Path
> {
  const fs = yield* FileSystem.FileSystem;
  const pathService = yield* Path.Path;
  let names = options?.names ?? PACKAGE_FILES;
  let directories = options?.directories ?? PACKAGE_DIRS;
  const faults: Array<string> = [];
  const widgets: Array<string> = [];
  const instructions: Array<readonly [string, Uint8Array]> = [];
  let registryBytes: Uint8Array | undefined;

  const rootInfo = yield* inspectEntry(root);
  if (rootInfo.stands && rootInfo.type !== "Directory") {
    faults.push(`${root} must be a directory`);
    names = [];
    directories = [];
  }

  const fileChecks = yield* Effect.forEach(
    names,
    (name) =>
      Effect.gen(function* () {
        const fullPath = pathService.join(root, name);
        const info = yield* inspectEntry(fullPath);
        if (info.type === "File") {
          const bytes =
            name === "registry.json" ? yield* fs.readFile(fullPath) : undefined;
          return { fault: undefined, bytes };
        }
        return {
          fault: info.stands ? `${fullPath} must be a file` : undefined,
          bytes: undefined,
        };
      }),
    { concurrency: "unbounded" },
  );
  for (const check of fileChecks) {
    if (check.fault !== undefined) {
      faults.push(check.fault);
    }
    if (check.bytes !== undefined) {
      registryBytes = check.bytes;
    }
  }

  const dirChecks = yield* Effect.forEach(
    directories,
    (dirName) =>
      Effect.gen(function* () {
        const dirPath = pathService.join(root, dirName);
        const dirInfo = yield* inspectEntry(dirPath);
        const localFaults: Array<string> = [];
        const localWidgets: Array<string> = [];
        const localInstructions: Array<readonly [string, Uint8Array]> = [];
        if (dirInfo.stands && dirInfo.type !== "Directory") {
          localFaults.push(`${dirPath} must be a directory`);
          return { localFaults, localWidgets, localInstructions };
        }
        if (dirInfo.type !== "Directory") {
          return { localFaults, localWidgets, localInstructions };
        }
        if (dirName === INSTRUCTIONS_DIR) {
          const entries = yield* fs
            .readDirectoryEntries(dirPath)
            .pipe(Effect.catchIf(isAbsentError, () => Effect.succeed([] as const)));
          const sorted = [...entries].sort((a, b) =>
            a.name < b.name ? -1 : a.name > b.name ? 1 : 0,
          );
          for (const entry of sorted) {
            const fullPath = pathService.join(dirPath, entry.name);
            const info =
              entry.type === "SymbolicLink" ? yield* statIfExists(fullPath) : undefined;
            const isFile = entry.type === "File" || info?.type === "File";
            if (!isFile) {
              localFaults.push(`${fullPath} must be a file`);
              continue;
            }
            if (!INSTRUCTIONS_FILE_RE.test(entry.name)) {
              localFaults.push(`${fullPath} must be named <audience>.md`);
            }
            if (!entry.name.endsWith(".ts")) {
              const bytes = yield* fs.readFile(fullPath);
              localInstructions.push([`${INSTRUCTIONS_DIR}/${entry.name}`, bytes]);
            }
          }
        } else {
          yield* walkPackageTree(
            root,
            dirName,
            dirName === "widgets",
            localWidgets,
            localFaults,
          );
        }
        return { localFaults, localWidgets, localInstructions };
      }),
    { concurrency: "unbounded" },
  );
  for (const check of dirChecks) {
    faults.push(...check.localFaults);
    widgets.push(...check.localWidgets);
    instructions.push(...check.localInstructions);
  }

  return {
    root,
    name: pathService.basename(root),
    registryBytes,
    widgets,
    instructions,
    fault: faults[0] ?? null,
  };
});

/** Look up one bare package name: installed symlink first, then bundled package. */
const namedPackage = Effect.fn("layer.namedPackage")(function* (
  name: string,
  bundledPackagesDir: string,
): Effect.fn.Return<
  string | undefined,
  RefusedError | PlatformError.PlatformError,
  FileSystem.FileSystem | Path.Path
> {
  const fs = yield* FileSystem.FileSystem;
  const pathService = yield* Path.Path;
  const store = yield* packageStorePath();
  const installedLink = pathService.join(store, "names", name);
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
  const bundled = pathService.join(bundledPackagesDir, name);
  const bundledInfo = yield* statIfExists(bundled);
  return bundledInfo?.type === "Directory" ? bundled : undefined;
});

/** Resolve package selection strings in order (`src/leaf/source/layer.py:resolve_packages`). */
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
  const resolved: Array<string> = [];

  for (const value of selected) {
    if (HTML_NAME_RE.test(value)) {
      const named = yield* namedPackage(value, bundledPackagesDir);
      if (named === undefined) {
        return yield* new RefusedError({
          reason:
            `unknown package '${value}'; \`leaf package list\` prints the names ` +
            `this machine can select, or use './${value}' for a project-relative package path`,
        });
      }
      if (named !== defaultPackageDir) {
        resolved.push(named);
      }
      continue;
    }
    if (pathService.isAbsolute(value)) {
      return yield* new RefusedError({
        reason:
          `package '${value}' is absolute; use a bundled name, ` +
          "explicit project-relative path, or ~ path so the page " +
          "does not publish a machine path",
      });
    }
    const expanded = expandHome(value, pathService);
    const target = pathService.isAbsolute(expanded)
      ? expanded
      : pathService.resolve(baseDir, expanded);
    if ((yield* lstatIfExists(target)) === undefined) {
      return yield* new RefusedError({
        reason: `package '${value}' is not a directory`,
      });
    }
    resolved.push(target);
  }
  return resolved;
});

// --- Pure composition over read PackageVocabulary values ---

/**
 * Package instructions grouped by sorted audience, then by package in layer
 * precedence order. Whitespace-only files contribute nothing.
 */
export const composedInstructions = (
  packages: ReadonlyArray<PackageVocabulary>,
): Readonly<Record<string, Readonly<Record<string, string>>>> => {
  const parts: Record<string, Record<string, string>> = {};
  for (const pkg of packages) {
    for (const [relPath, bytes] of pkg.instructions) {
      const text = decodeUtf8(bytes, `${pkg.root}/${relPath}`).trim();
      if (text.length === 0) {
        continue;
      }
      const fileName = relPath.slice(`${INSTRUCTIONS_DIR}/`.length);
      const audience = fileName.endsWith(".md") ? fileName.slice(0, -3) : fileName;
      const byPackage = (parts[audience] ??= {});
      byPackage[pkg.name] = `${text}\n`;
    }
  }
  const sorted: Record<string, Record<string, string>> = {};
  for (const audience of Object.keys(parts).sort()) {
    sorted[audience] = parts[audience]!;
  }
  return sorted;
};

/** Merge kernel + package registries, resolve `$modules`, complete defaults, and stamp. */
export const composeVocabulary = (
  packages: ReadonlyArray<PackageVocabulary>,
): LayerVocabulary => {
  const merged = kernelRegistry();
  for (const pkg of packages) {
    if (pkg.registryBytes === undefined) {
      continue;
    }
    const text = decodeUtf8(pkg.registryBytes, `${pkg.root}/registry.json`);
    const declarations = parseRegistryDeclarations(text, `${pkg.root}/registry.json`);
    mergeLayerDeclarations(merged, declarations);
  }
  const widgetPaths = new Set<string>();
  const widgetNames = new Set<string>();
  for (const pkg of packages) {
    for (const relPath of pkg.widgets) {
      widgetPaths.add(relPath);
      widgetNames.add(relPath.slice("widgets/".length));
    }
  }
  merged[MODULES] = modulePaths(merged, widgetPaths, ["widgets"]);
  completeDeclarations(merged);
  stampComposition(merged);

  return {
    registry: merged,
    widgets: widgetNames,
    instructions: composedInstructions(packages),
    packages,
  };
};

/** The vocabulary of `layer` with `$layer: { packages }` attached. */
export const layerVocabulary = (
  record: LayerRecord,
  vocabulary: LayerVocabulary,
): RegistryObject => ({
  ...vocabulary.registry,
  $layer: { packages: [...record.packages] },
});

/** Page-root-relative widget entry modules (`widgets/lf-*.js`) supplied by `vocabulary`. */
export const layerWidgets = (vocabulary: LayerVocabulary): Array<string> =>
  [...vocabulary.widgets]
    .filter((name) => LAYER_WIDGET_ENTRY_RE.test(name))
    .map((name) => `widgets/${name}`)
    .sort();

/**
 * Resolve and compose the vocabulary for `record` relative to `pageDir`.
 * Refuses unavailable or broken packages with a `layer-unavailable` `RefusedError`.
 */
export const selectedVocabulary = Effect.fn("layer.selectedVocabulary")(function* (
  record: LayerRecord,
  pageDir: string,
): Effect.fn.Return<
  LayerVocabulary,
  RefusedError | PlatformError.PlatformError,
  FileSystem.FileSystem | Path.Path
> {
  const pathService = yield* Path.Path;
  const root = yield* pluginRoot();
  const assetsDir = pathService.join(root, "browser");
  const defaultPackageDir = pathService.join(root, "packages", "default");

  const wrapUnavailable = (reason: string): RefusedError =>
    registryError("layer-unavailable", undefined, "", { error: reason }).toRefusedError();

  const extraRoots = yield* resolvePackages(record.packages, pageDir).pipe(
    Effect.catchTag("RefusedError", (error) => Effect.fail(wrapUnavailable(error.reason))),
  );
  const roots = [assetsDir, defaultPackageDir, ...extraRoots];

  const packages = yield* Effect.forEach(
    roots,
    (pkgRoot) =>
      pkgRoot === assetsDir
        ? readPackage(pkgRoot, { names: KERNEL_FILES, directories: KERNEL_DIRS })
        : readPackage(pkgRoot),
    { concurrency: "unbounded" },
  );
  for (const pkg of packages) {
    if (pkg.fault !== null) {
      return yield* wrapUnavailable(pkg.fault);
    }
  }

  return yield* Effect.try({
    try: () => composeVocabulary(packages),
    catch: (error) => {
      if (error instanceof RegistryError || error instanceof RefusedError) {
        return wrapUnavailable(error.message);
      }
      throw error;
    },
  });
});

// --- Page candidate composition & `leaf page reference` ---

const readPageWidgetPaths = Effect.fnUntraced(function* (
  pageDir: string,
): Effect.fn.Return<
  ReadonlyArray<string>,
  PlatformError.PlatformError,
  FileSystem.FileSystem | Path.Path
> {
  const fs = yield* FileSystem.FileSystem;
  const pathService = yield* Path.Path;
  const widgetsDir = pathService.join(pageDir, "page", "widgets");
  const entries = yield* fs
    .readDirectoryEntries(widgetsDir)
    .pipe(Effect.catchIf(isAbsentError, () => Effect.succeed([] as const)));
  const found: Array<string> = [];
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
      found.push(`page/widgets/${entry.name}`);
    }
  }
  return found.sort();
});

const readPageCandidateWithLayer = Effect.fnUntraced(function* (
  pageDir: string,
  record: LayerRecord,
  layer: LayerVocabulary,
): Effect.fn.Return<
  PageRegistry,
  RefusedError | PlatformError.PlatformError,
  FileSystem.FileSystem | Path.Path
> {
  const fs = yield* FileSystem.FileSystem;
  const pathService = yield* Path.Path;
  const pageRegistryPath = pathService.join(pageDir, "page", "registry.json");
  const pageWidgets = yield* readPageWidgetPaths(pageDir);

  const rawPageRegistry = yield* fs
    .readFileString(pageRegistryPath)
    .pipe(Effect.catchIf(isAbsentError, () => Effect.undefined));

  return yield* Effect.try({
    try: () => {
      const declarations =
        rawPageRegistry !== undefined
          ? parseRegistryDeclarations(rawPageRegistry, pageRegistryPath)
          : {};
      const origin =
        Object.keys(declarations).length > 0
          ? pageRegistryPath
          : pathService.join(pageDir, LAYER_FILE);

      const candidate = composePageRegistry(
        layerVocabulary(record, layer),
        declarations,
        [...layerWidgets(layer), ...pageWidgets],
        { source: origin },
      );

      const moduleValues = new Set(
        Object.values(candidate.registry[MODULES] as Record<string, string>),
      );
      const unnamed = pageWidgets.filter((p) => !moduleValues.has(p)).sort();
      if (unnamed.length > 0) {
        throw registryError("unnamed-module", origin, "", { modules: unnamed });
      }
      return candidate;
    },
    catch: (error) => {
      if (error instanceof RegistryError) {
        return error.toRefusedError();
      }
      throw error;
    },
  });
});

/** Read the page's candidate vocabulary and own declarations (`vocabulary.read_page_registry`). */
export const readPageRegistry = Effect.fn("layer.readPageRegistry")(function* (
  pageDir: string,
): Effect.fn.Return<
  PageRegistry | null,
  RefusedError | PlatformError.PlatformError,
  FileSystem.FileSystem | Path.Path
> {
  const record = yield* readLayerRecord(pageDir);
  if (record === null) {
    return null;
  }
  const layer = yield* selectedVocabulary(record, pageDir);
  return yield* readPageCandidateWithLayer(pageDir, record, layer);
});

/**
 * The candidate vocabulary with the layer's shared package instructions under
 * `$instructions` (audience -> package -> Markdown in layer precedence order),
 * resolved from one snapshot (`src/leaf/source/vocabulary.py:cmd_reference`).
 */
export const cmdReference = Effect.fn("layer.cmdReference")(function* (
  pageDir: string,
): Effect.fn.Return<
  RegistryObject,
  RefusedError | PlatformError.PlatformError,
  FileSystem.FileSystem | Path.Path
> {
  const record = yield* readLayerRecord(pageDir);
  if (record === null) {
    return yield* new RefusedError({
      reason: `no ${LAYER_FILE} in ${pageDir}; run \`leaf page init\` first`,
    });
  }
  const layer = yield* selectedVocabulary(record, pageDir);
  const candidate = yield* readPageCandidateWithLayer(pageDir, record, layer);
  return {
    ...candidate.registry,
    $instructions: layer.instructions,
  };
});
