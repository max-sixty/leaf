/**
 * Layer package snapshot reading, `layer.json` record resolution, and candidate
 * page vocabulary / `leaf page reference` composition
 * (`src/leaf/source/{package,layer,vocabulary}.py`, `src/leaf/source/registry/storage.py`).
 *
 * Uses Effect `FileSystem`, `Path`, and `Config` directly (zero `node:*` imports).
 * `readPackage` produces one ordered `PackageSnapshot` from which registry
 * declarations, widget module paths, instructions, and (in Stage 2C) stylesheets
 * all derive cleanly.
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
import { expandHome, isAbsentError, pluginRoot, statIfExists } from "../storage/files";
import {
  composeRegistry,
  HTML_NAME,
  KERNEL_PROTOCOL,
  MODULES,
  type PageRegistry,
  parseRegistryDeclarations,
  RegistryError,
  type RegistryObject,
  registryError,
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
const LAYER_WIDGET_ENTRY_RE = /^widgets\/lf-[^/]*\.js$/;
const PAGE_WIDGET_ENTRY_RE = /^lf-.*\.js$/;

const utf8FatalDecoder = new TextDecoder("utf-8", { fatal: true });

export interface LayerRecord {
  readonly packages: ReadonlyArray<string>;
}

/** One ordered snapshot of a package's files (`src/leaf/source/package.py:Package`). */
export interface PackageSnapshot {
  readonly root: string;
  readonly name: string;
  readonly files: ReadonlyMap<string, Uint8Array>;
  readonly fault: string | null;
}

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
  return kind === "leaf-layer" && /^[0-9]+$/.test(protocol) ? Number(protocol) : null;
};

/**
 * Read `<pageDir>/layer.json` (`registry.storage.layer_record`).
 *
 * Returns `null` when absent or carrying no `leaf-layer/<protocol>` format.
 * Checks protocol before any other field (`newer-layer` / `foreign-layer`), and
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
      registryError("layer-unavailable", undefined, "", {
        error: `${layerPath} is not a JSON record: ${error instanceof Error ? error.message : String(error)}`,
      }).toRefusedError(),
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
    const values = { page: pageDir, leaf: root, protocol: KERNEL_PROTOCOL };
    const error =
      recorded > KERNEL_PROTOCOL
        ? registryError("newer-layer", undefined, "", values)
        : registryError("foreign-layer", undefined, "", { ...values, recorded });
    return yield* error.toRefusedError();
  }

  const packages = parsed["packages"];
  if (
    !Array.isArray(packages) ||
    !packages.every((item) => Predicate.isString(item) && item.length > 0) ||
    new Set(packages).size !== packages.length
  ) {
    return yield* registryError("layer-unavailable", undefined, "", {
      error: `${layerPath}: \`packages\` must be a list of unique non-empty strings`,
    }).toRefusedError();
  }

  return { packages: [...packages] };
});

// --- Package snapshot reading & selection ---

const sortByName = <T extends { readonly name: string }>(
  items: ReadonlyArray<T>,
): Array<T> =>
  [...items].sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0));

const readPackageDir = Effect.fnUntraced(function* (
  root: string,
  relDir: string,
  flat: boolean,
): Effect.fn.Return<
  {
    readonly entries: ReadonlyArray<readonly [string, Uint8Array]>;
    readonly fault: string | null;
  },
  PlatformError.PlatformError,
  FileSystem.FileSystem | Path.Path
> {
  const fs = yield* FileSystem.FileSystem;
  const pathService = yield* Path.Path;
  const dirPath = pathService.join(root, relDir);
  const rawEntries = yield* fs
    .readDirectoryEntries(dirPath)
    .pipe(Effect.catchIf(isAbsentError, () => Effect.succeed([] as const)));

  const entries: Array<readonly [string, Uint8Array]> = [];
  let fault: string | null = null;
  const recordFault = (msg: string): void => {
    fault ??= msg;
  };

  for (const entry of sortByName(rawEntries)) {
    const fullPath = pathService.join(dirPath, entry.name);
    const relPath = `${relDir}/${entry.name}`;
    const targetType =
      entry.type === "SymbolicLink"
        ? (yield* statIfExists(fullPath))?.type
        : entry.type;

    if (targetType === "File") {
      if (flat && !INSTRUCTIONS_FILE_RE.test(entry.name)) {
        recordFault(`${fullPath} must be named <audience>.md`);
      }
      if (!entry.name.endsWith(".ts")) {
        entries.push([relPath, yield* fs.readFile(fullPath)]);
      }
      continue;
    }

    if (flat) {
      recordFault(`${fullPath} must be a file`);
      continue;
    }

    if (entry.type === "Directory") {
      const nested = yield* readPackageDir(root, relPath, false);
      entries.push(...nested.entries);
      if (nested.fault !== null) {
        recordFault(nested.fault);
      }
      continue;
    }

    recordFault(`${fullPath} must be a file or real directory`);
  }

  return { entries, fault };
});

/**
 * Read one package into an ordered `PackageSnapshot` (`src/leaf/source/package.py:read_package`).
 * Skips `.ts` sources compiled beside `.js` modules and records the first shape fault.
 */
export const readPackage = Effect.fn("layer.readPackage")(function* (
  root: string,
  options?: {
    readonly names?: ReadonlyArray<string>;
    readonly directories?: ReadonlyArray<string>;
  },
): Effect.fn.Return<
  PackageSnapshot,
  PlatformError.PlatformError,
  FileSystem.FileSystem | Path.Path
> {
  const fs = yield* FileSystem.FileSystem;
  const pathService = yield* Path.Path;
  const rootInfo = yield* inspectEntry(root);
  if (rootInfo.stands && rootInfo.type !== "Directory") {
    return {
      root,
      name: pathService.basename(root),
      files: new Map(),
      fault: `${root} must be a directory`,
    };
  }

  const names = options?.names ?? PACKAGE_FILES;
  const directories = options?.directories ?? PACKAGE_DIRS;

  const [fileResults, dirResults] = yield* Effect.all(
    [
      Effect.forEach(
        names,
        (name) =>
          Effect.gen(function* () {
            const fullPath = pathService.join(root, name);
            const info = yield* inspectEntry(fullPath);
            if (info.type === "File") {
              return {
                entry: [name, yield* fs.readFile(fullPath)] as const,
                fault: null,
              };
            }
            return {
              entry: null,
              fault: info.stands ? `${fullPath} must be a file` : null,
            };
          }),
        { concurrency: "unbounded" },
      ),
      Effect.forEach(
        directories,
        (dirName) =>
          Effect.gen(function* () {
            const dirPath = pathService.join(root, dirName);
            const info = yield* inspectEntry(dirPath);
            if (info.stands && info.type !== "Directory") {
              return {
                entries: [] as ReadonlyArray<readonly [string, Uint8Array]>,
                fault: `${dirPath} must be a directory`,
              };
            }
            if (info.type !== "Directory") {
              return {
                entries: [] as ReadonlyArray<readonly [string, Uint8Array]>,
                fault: null,
              };
            }
            return yield* readPackageDir(root, dirName, dirName === INSTRUCTIONS_DIR);
          }),
        { concurrency: "unbounded" },
      ),
    ],
    { concurrency: "unbounded" },
  );

  const files = new Map<string, Uint8Array>();
  let fault: string | null = null;
  for (const res of fileResults) {
    if (res.fault !== null) fault ??= res.fault;
    if (res.entry !== null) files.set(res.entry[0], res.entry[1]);
  }
  for (const res of dirResults) {
    if (res.fault !== null) fault ??= res.fault;
    for (const [relPath, bytes] of res.entries) {
      files.set(relPath, bytes);
    }
  }

  return { root, name: pathService.basename(root), files, fault };
});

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

/**
 * Package instructions grouped by sorted audience, then by package in layer
 * precedence order. Whitespace-only files contribute nothing.
 */
export const composedInstructions = (
  packages: ReadonlyArray<PackageSnapshot>,
): Readonly<Record<string, Readonly<Record<string, string>>>> => {
  const parts: Record<string, Record<string, string>> = {};
  const prefix = `${INSTRUCTIONS_DIR}/`;
  for (const pkg of packages) {
    for (const [relPath, bytes] of pkg.files) {
      if (!relPath.startsWith(prefix)) {
        continue;
      }
      const text = decodeUtf8(bytes, `${pkg.root}/${relPath}`).trim();
      if (text.length === 0) {
        continue;
      }
      const fileName = relPath.slice(prefix.length);
      const audience = fileName.endsWith(".md") ? fileName.slice(0, -3) : fileName;
      (parts[audience] ??= {})[pkg.name] = `${text}\n`;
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
    for (const relPath of pkg.files.keys()) {
      if (LAYER_WIDGET_ENTRY_RE.test(relPath)) {
        found.add(relPath);
      }
    }
  }
  return [...found].sort();
};

const wrapLayerUnavailable = (reason: string): RefusedError =>
  registryError("layer-unavailable", undefined, "", { error: reason }).toRefusedError();

/**
 * Resolve and read all ordered `PackageSnapshot`s for `record` relative to `pageDir`
 * (kernel `browser/`, bundled `default`, then each selected package).
 */
export const readLayerPackages = Effect.fn("layer.readLayerPackages")(function* (
  record: LayerRecord,
  pageDir: string,
): Effect.fn.Return<
  ReadonlyArray<PackageSnapshot>,
  RefusedError | PlatformError.PlatformError,
  FileSystem.FileSystem | Path.Path
> {
  const pathService = yield* Path.Path;
  const root = yield* pluginRoot();
  const assetsDir = pathService.join(root, "browser");
  const defaultPackageDir = pathService.join(root, "packages", "default");

  const extraRoots = yield* resolvePackages(record.packages, pageDir).pipe(
    Effect.catchTag("RefusedError", (error) =>
      Effect.fail(wrapLayerUnavailable(error.reason)),
    ),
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
      return yield* wrapLayerUnavailable(pkg.fault);
    }
  }
  return packages;
});

// --- Candidate page registry & `leaf page reference` ---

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

const parsePackageDeclarations = (
  packages: ReadonlyArray<PackageSnapshot>,
): ReadonlyArray<RegistryObject> => {
  const result: Array<RegistryObject> = [];
  for (const pkg of packages) {
    const bytes = pkg.files.get("registry.json");
    if (bytes === undefined) {
      continue;
    }
    const sourcePath = `${pkg.root}/registry.json`;
    result.push(parseRegistryDeclarations(decodeUtf8(bytes, sourcePath), sourcePath));
  }
  return result;
};

/**
 * Read the page's candidate vocabulary, its own declarations, and its layer
 * instructions from one resolved snapshot (`src/leaf/source/vocabulary.py`).
 */
export const readPageCandidate = Effect.fn("layer.readPageCandidate")(function* (
  pageDir: string,
): Effect.fn.Return<
  | (PageRegistry & {
      readonly instructions: Readonly<Record<string, Readonly<Record<string, string>>>>;
    })
  | null,
  RefusedError | PlatformError.PlatformError,
  FileSystem.FileSystem | Path.Path
> {
  const record = yield* readLayerRecord(pageDir);
  if (record === null) {
    return null;
  }
  const packages = yield* readLayerPackages(record, pageDir);

  const [layerDeclarations, instructions] = yield* Effect.try({
    try: () =>
      [parsePackageDeclarations(packages), composedInstructions(packages)] as const,
    catch: (error) => {
      if (error instanceof RegistryError || error instanceof RefusedError) {
        return wrapLayerUnavailable(error.message);
      }
      throw error;
    },
  });

  const fs = yield* FileSystem.FileSystem;
  const pathService = yield* Path.Path;
  const pageRegistryPath = pathService.join(pageDir, "page", "registry.json");
  const [rawPageRegistry, pageWidgets] = yield* Effect.all(
    [
      fs
        .readFileString(pageRegistryPath)
        .pipe(Effect.catchIf(isAbsentError, () => Effect.undefined)),
      readPageWidgetPaths(pageDir),
    ],
    { concurrency: "unbounded" },
  );

  const candidate = yield* Effect.try({
    try: () => {
      const pageDeclarations =
        rawPageRegistry !== undefined
          ? parseRegistryDeclarations(rawPageRegistry, pageRegistryPath)
          : {};
      const origin =
        Object.keys(pageDeclarations).length > 0
          ? pageRegistryPath
          : pathService.join(pageDir, LAYER_FILE);

      const composed = composeRegistry({
        layerDeclarations,
        pageDeclarations,
        packageNames: record.packages,
        widgetPaths: [...layerWidgets(packages), ...pageWidgets],
        source: origin,
      });

      const moduleValues = new Set(
        Object.values(composed.registry[MODULES] as Record<string, string>),
      );
      const unnamed = pageWidgets.filter((p) => !moduleValues.has(p)).sort();
      if (unnamed.length > 0) {
        throw registryError("unnamed-module", origin, "", { modules: unnamed });
      }
      return composed;
    },
    catch: (error) => {
      if (error instanceof RegistryError) {
        return error.toRefusedError();
      }
      throw error;
    },
  });

  return { ...candidate, instructions };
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
  const candidate = yield* readPageCandidate(pageDir);
  if (candidate === null) {
    return yield* new RefusedError({
      reason: `no ${LAYER_FILE} in ${pageDir}; run \`leaf page init\` first`,
    });
  }
  return {
    ...candidate.registry,
    $instructions: candidate.instructions,
  };
});
