/**
 * Composed layer stylesheet and served-file assembly over validated
 * `PackageSnapshot`s.
 *
 * Reads widget, vendor, icon, and stylesheet bytes lazily only for callers that
 * need served layer files (`leaf page inspect` and future server delivery),
 * keeping `leaf page reference` free of stylesheet I/O.
 */
import { Effect, FileSystem, Path, type PlatformError, Result } from "effect";
import kernelRegistry from "../../browser/runtime/kernel-registry.json";
import { RefusedError, type SourceFinding } from "../platform/refusals";
import {
  canonicalPath,
  isAbsentError,
  isWithinDir,
  pluginRoot,
  statIfExists,
} from "../storage/files";
import {
  extractCssImportSpecifiers,
  parsePackageImport,
  readPackageCss,
  restyleChromeCss,
} from "./css";
import { jsSyntaxFinding } from "./js-lint";
import {
  layerWidgets,
  packageLayer,
  type PackageSnapshot,
  parsePackageDeclarations,
  readPackage,
  readPackageFiles,
} from "./layer";
import {
  composeRegistry,
  findingsToRefusedError,
  MODULES,
  quoteSingle,
  type RegistryObject,
  WIDGET_NAME,
} from "./registry";
import { extractJsImports, parseProgramResult } from "./scripts";
import {
  besidePath,
  captureFinding,
  decodeUtf8Strict,
  dependencyReference,
  isVendorPath,
  posixExtname,
  resourceType,
} from "./urls";

const JAVASCRIPT_SUFFIXES: ReadonlySet<string> = new Set([".js", ".mjs"]);
const WIDGET_MODULE_RE = new RegExp(`^widgets/${WIDGET_NAME}\\.js$`);

const PACKAGE_ASSET_FILES = [
  "theme.css",
  "widget-shadow.css",
  "defaults.css",
  "overrides.css",
  "chrome.css",
] as const;
const PACKAGE_ASSET_DIRS = ["vendor"] as const;
export const KERNEL_ASSET_FILES = [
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
  "icon.svg",
] as const;

export const DOCUMENT_LAYER_ORDER =
  "@layer reset, lf-reset, lf-theme, base, lf-base, lf-layouts, lf-overrides, lf-state;\n";
const SHADOW_LAYER_ORDER =
  "@layer lf-reset, lf-base, lf-layouts, lf-shadow, lf-overrides, lf-state;\n";
const DRAWN_TEXT = ":where(.lf-msg-body, .lf-summary-text, .lf-markdown-body)";
const DRAWN_SCOPE = `${DRAWN_TEXT}, ${DRAWN_TEXT} [data-lf-authored]`;
const DRAWN_LIMIT = ".lf-chrome, :scope [data-lf-gen]";
const DRAWN_PHRASING = ".lf-phrasing";

const textEncoder = new TextEncoder();
const utf8LenientDecoder = new TextDecoder("utf-8", { fatal: false });

export interface LayerFileResource {
  readonly data: Uint8Array;
  readonly mime: string;
}

/** A package with every contract file read, so what a check passed is what is published. */
export type PackageBytes = PackageSnapshot & {
  readonly bytes: ReadonlyMap<string, Uint8Array>;
};

interface PackageSheetRoot {
  readonly root: string;
  readonly canonicalRoot: string;
  readonly presentSheets: ReadonlySet<string>;
  readonly bytes?: ReadonlyMap<string, Uint8Array>;
}

const readSheetBytes = Effect.fnUntraced(function* (
  pkg: PackageSheetRoot,
  relPath: string,
): Effect.fn.Return<
  Uint8Array | undefined,
  PlatformError.PlatformError,
  FileSystem.FileSystem | Path.Path
> {
  if (pkg.bytes !== undefined) return pkg.bytes.get(relPath);
  const fs = yield* FileSystem.FileSystem;
  const pathService = yield* Path.Path;
  if (relPath.startsWith("..") || relPath.startsWith("/")) return undefined;
  const resolved = yield* fs
    .realPath(pathService.join(pkg.root, relPath))
    .pipe(Effect.catchIf(isAbsentError, () => Effect.undefined));
  if (resolved === undefined || !isWithinDir(resolved, pkg.canonicalRoot)) {
    return undefined;
  }
  const info = yield* statIfExists(resolved);
  return info?.type === "File" ? yield* fs.readFile(resolved) : undefined;
});

const expandPackageSheet = (
  pkg: PackageSheetRoot,
  relPath: string,
  importers: ReadonlyArray<string> = [],
): Effect.Effect<
  string,
  RefusedError | PlatformError.PlatformError,
  FileSystem.FileSystem | Path.Path
> =>
  Effect.gen(function* () {
    const opened = [...importers, relPath];
    const sourcePath = `${pkg.root}/${relPath}`;
    const raw = yield* readSheetBytes(pkg, relPath);
    if (raw === undefined) {
      return yield* new RefusedError({ reason: `${sourcePath} is missing` });
    }
    const decoded = decodeUtf8Strict(raw);
    if (Result.isFailure(decoded)) {
      return yield* new RefusedError({ reason: `${sourcePath} must be UTF-8` });
    }
    const { syntaxErrors, parts } = readPackageCss(decoded.success, sourcePath);
    if (syntaxErrors.length > 0) {
      return yield* new RefusedError({ reason: syntaxErrors[0]!.text });
    }
    const out: Array<string> = [];
    for (const part of parts) {
      if (typeof part === "string") {
        out.push(part);
        continue;
      }
      const parsed = parsePackageImport(part, sourcePath);
      if (Result.isFailure(parsed)) {
        return yield* new RefusedError({ reason: parsed.failure });
      }
      const { target: importName, layer } = parsed.success;
      const target = besidePath(relPath, importName);
      if ((yield* readSheetBytes(pkg, target)) === undefined) {
        return yield* new RefusedError({
          reason: `${sourcePath} imports ${JSON.stringify(importName)}, which is no file in ${pkg.root}`,
        });
      }
      const cycleStart = opened.indexOf(target);
      if (cycleStart >= 0) {
        const cycle = [...opened.slice(cycleStart), target]
          .map((p) => `${pkg.root}/${p}`)
          .join(" -> ");
        return yield* new RefusedError({
          reason: `stylesheets import each other: ${cycle}`,
        });
      }
      const nested = yield* expandPackageSheet(pkg, target, opened);
      out.push(layer ? `@layer ${layer} {\n${nested}}\n` : nested);
    }
    const serialized = out.join("");
    return serialized.endsWith("\n") ? serialized : `${serialized}\n`;
  });

/** Expand one package or runtime stylesheet's `@import` graph relative to `root`. */
export const expandCssSheet = (
  root: string,
  canonicalRoot: string,
  relPath: string,
): Effect.Effect<
  string,
  RefusedError | PlatformError.PlatformError,
  FileSystem.FileSystem | Path.Path
> => expandPackageSheet({ root, canonicalRoot, presentSheets: new Set() }, relPath);

const composeLayerSheets = Effect.fnUntraced(function* (
  inputs: ReadonlyArray<PackageSheetRoot>,
): Effect.fn.Return<
  ReadonlyMap<string, string>,
  RefusedError | PlatformError.PlatformError,
  FileSystem.FileSystem | Path.Path
> {
  const [kernel, ...packages] = inputs;
  if (kernel === undefined || !kernel.presentSheets.has("base.css")) {
    return yield* new RefusedError({ reason: "the incoming layer has no base.css" });
  }

  const sheet = (pkg: PackageSheetRoot, name: string) =>
    pkg.presentSheets.has(name) ? expandPackageSheet(pkg, name) : Effect.succeed("");

  const place = (
    target: Array<string>,
    tier: string,
    pkg: PackageSheetRoot,
    name: string,
  ) =>
    pkg.presentSheets.has(name)
      ? expandPackageSheet(pkg, name).pipe(
          Effect.map((css) => {
            target.push(`@layer ${tier} {\n${css}}\n`);
          }),
        )
      : Effect.void;

  const theme: Array<string> = [DOCUMENT_LAYER_ORDER];
  const parts: Array<string> = [];
  const shadow: Array<string> = [
    yield* sheet(kernel, "styles/shadow-leading.css"),
    SHADOW_LAYER_ORDER,
  ];
  const chrome: Array<string> = [];

  yield* place(theme, "lf-theme", kernel, "styles/markup.css");
  yield* place(theme, "lf-theme", kernel, "base.css");

  const inlineFace = yield* sheet(kernel, "styles/components/inline-face.css");
  const drawnFaces =
    inlineFace +
    (yield* sheet(kernel, "styles/components/code-face.css")) +
    (yield* sheet(kernel, "styles/components/prose-face.css"));
  const pageControls = yield* sheet(kernel, "styles/vendor/page-controls.css");
  const drawnControls =
    (yield* sheet(kernel, "styles/page-control-face.css")) + pageControls;

  if (drawnFaces) {
    parts.push(
      `@layer lf-base {\n@layer lf-reading-face {\n@scope (${DRAWN_SCOPE}) to (${DRAWN_LIMIT}) {\n${drawnFaces}}\n}\n}\n`,
    );
  }
  if (inlineFace) {
    parts.push(
      `@layer lf-base {\n@layer lf-reading-face {\n@scope (${DRAWN_PHRASING}) {\n${inlineFace}}\n}\n}\n`,
    );
  }
  if (drawnControls) {
    parts.push(
      `@layer lf-base {\n@scope (${DRAWN_SCOPE}) to (${DRAWN_LIMIT}) {\n${drawnControls}}\n}\n`,
    );
  }
  yield* place(parts, "lf-base", kernel, "styles/control-face.css");
  yield* place(parts, "lf-base", kernel, "styles/parts.css");
  yield* place(parts, "lf-base", kernel, "elements.css");
  yield* place(shadow, "lf-reset", kernel, "styles/control-face.css");

  if (drawnFaces) {
    shadow.push(
      `@layer lf-shadow {\n@layer lf-reading-face {\n@scope (${DRAWN_SCOPE}) to (${DRAWN_LIMIT}) {\n${drawnFaces}}\n}\n}\n`,
    );
  }
  if (inlineFace) {
    shadow.push(
      `@layer lf-shadow {\n@layer lf-reading-face {\n@scope (${DRAWN_PHRASING}) {\n${inlineFace}}\n}\n}\n`,
    );
  }
  if (pageControls) {
    shadow.push(
      `@layer lf-shadow {\n@scope (${DRAWN_SCOPE}) to (${DRAWN_LIMIT}) {\n${pageControls}}\n}\n`,
    );
  }
  yield* place(shadow, "lf-shadow", kernel, "shadow.css");

  for (const pkg of packages) {
    yield* place(theme, "lf-theme", pkg, "theme.css");
    yield* place(parts, "lf-base", pkg, "widget-shadow.css");
    yield* place(shadow, "lf-shadow", pkg, "widget-shadow.css");
    yield* place(parts, "lf-base", pkg, "defaults.css");
    for (const name of ["theme.css", "defaults.css"] as const) {
      if (pkg.presentSheets.has(name)) {
        const css = yield* expandPackageSheet(pkg, name);
        shadow.push(
          `@layer lf-shadow {\n@scope (.lf-thread-transcript) {\n${css}}\n}\n`,
        );
      }
    }
    yield* place(parts, "lf-overrides", pkg, "overrides.css");
    if (pkg.presentSheets.has("chrome.css")) {
      const restyled = restyleChromeCss(
        yield* expandPackageSheet(pkg, "chrome.css"),
        `${pkg.root}/chrome.css`,
      );
      if (Result.isFailure(restyled)) {
        return yield* new RefusedError({ reason: restyled.failure });
      }
      chrome.push(restyled.success);
    }
  }

  const stateCss = yield* sheet(kernel, "state.css");
  parts.push(yield* sheet(kernel, "layouts.css"), stateCss);
  shadow.push(stateCss);

  return new Map<string, string>([
    ["/theme.css", [...theme, ...parts].join("")],
    ["/shadow.css", shadow.join("")],
    ["/chrome.css", chrome.join("")],
  ]);
});

/** Recursively read every in-package CSS sheet `@import`'d by stylesheets in `sheetBytes`. */
export const collectImportedSheets = Effect.fnUntraced(function* (
  pkgRoot: string,
  sheetBytes: Map<string, Uint8Array>,
): Effect.fn.Return<
  void,
  PlatformError.PlatformError,
  FileSystem.FileSystem | Path.Path
> {
  const fs = yield* FileSystem.FileSystem;
  const pathService = yield* Path.Path;
  const canonicalRoot = yield* canonicalPath(pkgRoot);
  const queue = [...sheetBytes.keys()].filter((rel) => rel.endsWith(".css"));
  for (let i = 0; i < queue.length; i++) {
    const sheetRel = queue[i]!;
    const data = sheetBytes.get(sheetRel);
    if (data === undefined) continue;
    const targets = extractCssImportSpecifiers(
      utf8LenientDecoder.decode(data),
      `${pkgRoot}/${sheetRel}`,
    ).map((spec) => besidePath(sheetRel, spec));
    for (const target of targets) {
      if (sheetBytes.has(target) || target.startsWith("..") || target.startsWith("/")) {
        continue;
      }
      const resolved = yield* fs
        .realPath(pathService.join(pkgRoot, target))
        .pipe(Effect.catchIf(isAbsentError, () => Effect.undefined));
      if (resolved === undefined || !isWithinDir(resolved, canonicalRoot)) {
        continue;
      }
      const info = yield* statIfExists(resolved);
      if (info?.type === "File") {
        sheetBytes.set(target, yield* fs.readFile(resolved));
        queue.push(target);
      }
    }
  }
});

/**
 * Read one package's contract files once, including every in-package sheet its
 * sheets `@import`.
 */
export const readPackageBytes = Effect.fn("layerSheets.readPackageBytes")(function* (
  root: string,
): Effect.fn.Return<
  PackageBytes,
  RefusedError | PlatformError.PlatformError,
  FileSystem.FileSystem | Path.Path
> {
  const fs = yield* FileSystem.FileSystem;
  const pathService = yield* Path.Path;
  const snapshot = yield* readPackage(root);
  const assetFiles = yield* readPackageFiles(
    root,
    PACKAGE_ASSET_FILES,
    PACKAGE_ASSET_DIRS,
  );
  const allFiles = [...new Set([...snapshot.files, ...assetFiles])];
  const bytes = new Map<string, Uint8Array>();
  for (const rel of allFiles) {
    bytes.set(rel, yield* fs.readFile(pathService.join(root, rel)));
  }
  yield* collectImportedSheets(root, bytes);
  return { ...snapshot, files: [...bytes.keys()], bytes };
});

/**
 * Enumerate the relative asset paths contributed by `pkg`, shared by both
 * `layerServedPaths` and `composeLayerFiles` so served path discovery and
 * composition never drift.
 */
const packageAssetRels = Effect.fnUntraced(function* (
  pkg: PackageSnapshot,
  isKernel: boolean,
  includeSheets: boolean,
): Effect.fn.Return<
  ReadonlyArray<string>,
  RefusedError | PlatformError.PlatformError,
  FileSystem.FileSystem | Path.Path
> {
  if (pkg.bytes !== undefined) return [...pkg.bytes.keys()];
  const files = includeSheets
    ? isKernel
      ? KERNEL_ASSET_FILES
      : PACKAGE_ASSET_FILES
    : isKernel
      ? (["icon.svg"] as const)
      : ([] as const);
  const dirs = isKernel ? ([] as const) : PACKAGE_ASSET_DIRS;
  return [...(yield* readPackageFiles(pkg.root, files, dirs)), ...pkg.files];
});

/**
 * Classify a package asset path into the served logical path + MIME type (if
 * served directly rather than composed into stylesheets), shared by both
 * `layerServedPaths` and `composeLayerFiles` so the two cannot drift.
 */
const servedLayerAsset = (
  rel: string,
  isKernel: boolean,
): { readonly logical: string; readonly mime: string } | undefined => {
  if (rel.startsWith("widgets/") || rel.startsWith("vendor/")) {
    const logical = `/${rel}`;
    return { logical, mime: resourceType(logical) };
  }
  if (isKernel && rel === "icon.svg") {
    return { logical: "/icon.svg", mime: "image/svg+xml" };
  }
  return undefined;
};

/**
 * Logical served paths a composed layer provides (`/theme.css`, `/shadow.css`,
 * `/chrome.css`, `/icon.svg`, `/widgets/*`, `/vendor/*`) without reading file
 * contents or parsing stylesheets.
 */
export const layerServedPaths = Effect.fn("layerSheets.layerServedPaths")(function* (
  packages: ReadonlyArray<PackageSnapshot>,
): Effect.fn.Return<
  ReadonlySet<string>,
  RefusedError | PlatformError.PlatformError,
  FileSystem.FileSystem | Path.Path
> {
  const paths = new Set<string>(["/theme.css", "/shadow.css", "/chrome.css"]);
  for (let idx = 0; idx < packages.length; idx++) {
    const pkg = packages[idx]!;
    const isKernel = idx === 0;
    const rels = yield* packageAssetRels(pkg, isKernel, false);
    for (const rel of rels) {
      const asset = servedLayerAsset(rel, isKernel);
      if (asset !== undefined) paths.add(asset.logical);
    }
  }
  return paths;
});

/**
 * Load served layer files (`/theme.css`, `/shadow.css`, `/chrome.css`,
 * `/widgets/*`, `/vendor/*`, `/icon.svg`) from validated `PackageSnapshot`s.
 */
export const composeLayerFiles = Effect.fn("layerSheets.composeLayerFiles")(function* (
  packages: ReadonlyArray<PackageSnapshot>,
): Effect.fn.Return<
  ReadonlyMap<string, LayerFileResource>,
  RefusedError | PlatformError.PlatformError,
  FileSystem.FileSystem | Path.Path
> {
  const fs = yield* FileSystem.FileSystem;
  const pathService = yield* Path.Path;
  const files = new Map<string, LayerFileResource>();
  const sheetInputs: Array<PackageSheetRoot> = [];

  for (let idx = 0; idx < packages.length; idx++) {
    const pkg = packages[idx]!;
    const isKernel = idx === 0;
    const presentSheets = new Set<string>();
    const rels = yield* packageAssetRels(pkg, isKernel, true);

    for (const rel of rels) {
      if (rel.endsWith(".css")) presentSheets.add(rel);
      const asset = servedLayerAsset(rel, isKernel);
      if (asset !== undefined) {
        const data =
          pkg.bytes?.get(rel) ?? (yield* fs.readFile(pathService.join(pkg.root, rel)));
        files.set(asset.logical, { data, mime: asset.mime });
      }
    }

    sheetInputs.push({
      root: pkg.root,
      canonicalRoot: yield* canonicalPath(pkg.root),
      presentSheets,
      ...(pkg.bytes !== undefined ? { bytes: pkg.bytes } : {}),
    });
  }

  const sheets = yield* composeLayerSheets(sheetInputs);
  for (const [logical, cssText] of sheets) {
    files.set(logical, { data: textEncoder.encode(cssText), mime: "text/css" });
  }

  return files;
});

const refuseFinding = (finding: SourceFinding): RefusedError =>
  new RefusedError({ reason: finding.text, findings: [finding] });

const browserModules = (pkg: PackageSnapshot): Array<string> =>
  pkg.files.filter((rel) => /^(widgets|vendor)\//.test(rel)).map((rel) => `/${rel}`);

/**
 * Refuse a module of `pkg` that imports what no page would give it, and one
 * named as a widget's that nothing loads.
 */
const checkPackageModules = Effect.fn("layerSheets.checkPackageModules")(function* (
  pkg: PackageBytes,
  layer: ReadonlyArray<PackageSnapshot>,
  registry: RegistryObject,
): Effect.fn.Return<
  void,
  RefusedError | PlatformError.PlatformError,
  FileSystem.FileSystem | Path.Path
> {
  const pathService = yield* Path.Path;
  const root = yield* pluginRoot();
  const publicModules = yield* readPublicModules();
  const sourceFiles = yield* readPackageFiles(
    pathService.join(root, "browser"),
    ["leaf.js"],
    ["runtime", "vendor"],
  );
  const compiledFiles = yield* readPackageFiles(
    pathService.join(root, "dist", "kernel"),
    ["leaf.js"],
    ["runtime"],
  );
  const vendor = sourceFiles
    .filter((rel) => rel.startsWith("vendor/"))
    .map((rel) => `/${rel}`);
  const privateModules = new Set(
    [...sourceFiles, ...compiledFiles].map((rel) => `/${rel}`),
  ).difference(new Set([...vendor, ...publicModules]));
  // The kernel leads the layer, and a page's modules can't import its widgets.
  const earlier: Array<string> = [];
  for (const each of layer.slice(1, -1)) {
    const assetFiles =
      each.bytes !== undefined
        ? [...each.bytes.keys()]
        : [
            ...each.files,
            ...(yield* readPackageFiles(each.root, [], PACKAGE_ASSET_DIRS)),
          ];
    for (const rel of assetFiles) {
      if (/^(widgets|vendor)\//.test(rel)) earlier.push(`/${rel}`);
    }
  }
  const available = new Set([
    ...publicModules,
    ...vendor,
    ...earlier,
    ...browserModules(pkg),
  ]);
  const imported = new Set(earlier);

  for (const [rel, data] of pkg.bytes) {
    const logical = `/${rel}`;
    if (!available.has(logical) || !JAVASCRIPT_SUFFIXES.has(posixExtname(rel)))
      continue;
    const modulePath = pathService.join(pkg.root, rel);
    const decoded = decodeUtf8Strict(data);
    if (Result.isFailure(decoded)) {
      return yield* refuseFinding(
        captureFinding("script-not-utf8", { file: modulePath }),
      );
    }
    if (!isVendorPath(rel)) {
      const parsed = parseProgramResult(decoded.success);
      if (parsed.error !== undefined) {
        const finding = jsSyntaxFinding(
          modulePath,
          parsed.error.line,
          parsed.error.column,
          parsed.error.message,
        );
        return yield* new RefusedError({
          reason: finding.text,
          findings: [finding],
        });
      }
    }
    for (const specifier of extractJsImports(decoded.success)) {
      const target = yield* Effect.fromResult(
        dependencyReference(specifier, logical, { module: true }),
      ).pipe(Effect.mapError(refuseFinding));
      if (target === null) continue;
      imported.add(target);
      if (privateModules.has(target)) {
        return yield* new RefusedError({
          reason: `${modulePath} imports private kernel module ${quoteSingle(specifier)}; use /runtime/widget-api.js`,
        });
      }
      if (!available.has(target)) {
        const { paths, prefixes } = kernelRegistry["$public-modules"];
        const allowed = [...paths, ...prefixes.map((prefix) => `${prefix}*.js`)];
        return yield* new RefusedError({
          reason:
            `${modulePath} imports ${quoteSingle(specifier)}, which is not provided by ` +
            `this package, any earlier composed package, or the kernel ` +
            `(public modules: ${allowed.join(", ")})`,
        });
      }
    }
  }

  const loaded = new Set(Object.values(registry[MODULES] as Record<string, string>));
  const unloaded = layerWidgets(layer).filter(
    (rel) => WIDGET_MODULE_RE.test(rel) && !loaded.has(rel) && !imported.has(`/${rel}`),
  );
  if (unloaded.length > 0) {
    return yield* new RefusedError({
      reason:
        "nothing loads these modules: no declared tag has the name and no module " +
        "imports them. A widget's module is `widgets/<tag>.js`:\n" +
        unloaded.map((rel) => `  - ${rel}`).join("\n"),
    });
  }
});

/** The merged, validated registry of a layer no page adds declarations to. */
export const composeLayerRegistry = (
  layer: ReadonlyArray<PackageSnapshot>,
): Effect.Effect<RegistryObject, RefusedError> => {
  const parsed = parsePackageDeclarations(layer);
  if (Result.isFailure(parsed)) {
    return Effect.fail(findingsToRefusedError(parsed.failure));
  }
  const registries = layer
    .filter((pkg) => pkg.registryText !== undefined)
    .map((pkg) => `${pkg.root}/registry.json`);
  const composed = composeRegistry({
    layerDeclarations: parsed.success,
    packageNames: [],
    widgetPaths: layerWidgets(layer),
    source: `merged registry (${registries.join(", ")})`,
  });
  return Result.isFailure(composed)
    ? Effect.fail(findingsToRefusedError(composed.failure))
    : Effect.succeed(composed.success.registry);
};

export interface PackageLayerComposition {
  readonly registry: RegistryObject;
  readonly files: ReadonlyMap<string, LayerFileResource>;
}

/** Validate a whole layer, and the modules of the packages of it in `checked`. */
export const checkLayer = Effect.fn("layerSheets.checkLayer")(function* (
  layer: ReadonlyArray<PackageSnapshot>,
  checked: ReadonlyArray<PackageBytes>,
): Effect.fn.Return<
  PackageLayerComposition,
  RefusedError | PlatformError.PlatformError,
  FileSystem.FileSystem | Path.Path
> {
  const registry = yield* composeLayerRegistry(layer);
  for (const pkg of checked) {
    const upTo = layer.findIndex((each) => each.root === pkg.root) + 1;
    yield* checkPackageModules(pkg, layer.slice(0, upTo), registry);
  }
  const files = yield* composeLayerFiles(layer);
  return { registry, files };
});

/** Validate one package on the layer a page selecting it alone composes. */
export const checkPackageLayer = Effect.fn("layerSheets.checkPackageLayer")(function* (
  pkg: PackageBytes,
) {
  return yield* checkLayer(yield* packageLayer(pkg), [pkg]);
});

/** Public module paths declared in `$public-modules`. */
export const readPublicModules = Effect.fn("layerSheets.readPublicModules")(
  function* (): Effect.fn.Return<
    ReadonlySet<string>,
    PlatformError.PlatformError,
    FileSystem.FileSystem | Path.Path
  > {
    const fs = yield* FileSystem.FileSystem;
    const pathService = yield* Path.Path;
    const root = yield* pluginRoot();
    const assetsDir = pathService.join(root, "browser");
    const spec = kernelRegistry["$public-modules"];
    const result = new Set<string>(spec.paths);
    for (const prefix of spec.prefixes) {
      const dir = pathService.join(assetsDir, prefix.replace(/^\/+/, ""));
      const entries = yield* fs
        .readDirectoryEntries(dir)
        .pipe(Effect.catchIf(isAbsentError, () => Effect.succeed([] as const)));
      for (const entry of entries) {
        if (entry.type === "File" && entry.name.endsWith(".js")) {
          result.add(`${prefix}${entry.name}`);
        }
      }
    }
    return result;
  },
);
