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
import { readShipped, readStrippedTs, type StripFault } from "../platform/shipped-js";
import { servedNames } from "../platform/ts-names";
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
  scopeThemeSelectors,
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
  type ComposedRegistry,
  type RegistryObject,
  WIDGET_NAME,
} from "./registry";
import { extractJsImports, parseProgramResult } from "./scripts";
import {
  JAVASCRIPT_SUFFIXES,
  besidePath,
  captureFinding,
  decodeUtf8Strict,
  dependencyReference,
  isVendorPath,
  posixExtname,
  resourceType,
} from "./urls";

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
const DRAWN_SCOPE = `(${DRAWN_TEXT}, ${DRAWN_TEXT} [data-lf-authored]) to (.lf-chrome, :scope [data-lf-gen])`;
const DRAWN_PHRASING = "(.lf-phrasing)";
export const THEME_SCOPE =
  "(:root, [data-lf-authored]:not(.lf-markdown-body)) to (.lf-chrome, [data-lf-gen], .lf-markdown-body)";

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

/** One package's stylesheets by path, with every in-package sheet they `@import`. */
interface PackageSheets {
  readonly root: string;
  readonly sheets: ReadonlyMap<string, Uint8Array>;
}

const refuse = (reason: string) => Result.fail(new RefusedError({ reason }));

/** `relPath` with each `@import` replaced by the sheet it names. */
const expandSheet = (
  pkg: PackageSheets,
  relPath: string,
  importers: ReadonlyArray<string> = [],
): Result.Result<string, RefusedError> =>
  Result.gen(function* () {
    const opened = [...importers, relPath];
    const sourcePath = `${pkg.root}/${relPath}`;
    const raw = pkg.sheets.get(relPath);
    if (raw === undefined) return yield* refuse(`${sourcePath} is missing`);
    const decoded = decodeUtf8Strict(raw);
    if (Result.isFailure(decoded)) return yield* refuse(`${sourcePath} must be UTF-8`);
    const { syntaxErrors, parts } = readPackageCss(decoded.success, sourcePath);
    if (syntaxErrors.length > 0) return yield* refuse(syntaxErrors[0]!.text);
    let out = "";
    for (const part of parts) {
      if (typeof part === "string") {
        out += part;
        continue;
      }
      const parsed = parsePackageImport(part, sourcePath);
      if (Result.isFailure(parsed)) return yield* refuse(parsed.failure);
      const { target: importName, layer } = parsed.success;
      const target = besidePath(relPath, importName);
      if (!pkg.sheets.has(target)) {
        return yield* refuse(
          `${sourcePath} imports ${JSON.stringify(importName)}, which is no file in ${pkg.root}`,
        );
      }
      const cycleStart = opened.indexOf(target);
      if (cycleStart >= 0) {
        const cycle = [...opened.slice(cycleStart), target]
          .map((p) => `${pkg.root}/${p}`)
          .join(" -> ");
        return yield* refuse(`stylesheets import each other: ${cycle}`);
      }
      const nested = yield* expandSheet(pkg, target, opened);
      out += layer ? `@layer ${layer} {\n${nested}}\n` : nested;
    }
    return out.endsWith("\n") ? out : `${out}\n`;
  });

/** Expand one runtime stylesheet's `@import` graph relative to `root`. */
export const expandCssSheet = Effect.fnUntraced(function* (
  root: string,
  relPath: string,
): Effect.fn.Return<
  string,
  RefusedError | PlatformError.PlatformError,
  FileSystem.FileSystem | Path.Path
> {
  const fs = yield* FileSystem.FileSystem;
  const pathService = yield* Path.Path;
  const sheets = new Map([
    [relPath, yield* fs.readFile(pathService.join(root, relPath))],
  ]);
  yield* collectImportedSheets(root, sheets);
  return yield* Effect.fromResult(expandSheet({ root, sheets }, relPath));
});

const composeLayerSheets = (
  inputs: ReadonlyArray<PackageSheets>,
): Result.Result<ReadonlyMap<string, string>, RefusedError> =>
  Result.gen(function* () {
    const [kernel, ...packages] = inputs;
    if (kernel === undefined || !kernel.sheets.has("base.css")) {
      return yield* refuse("the incoming layer has no base.css");
    }

    const sheet = (pkg: PackageSheets, name: string) =>
      pkg.sheets.has(name) ? expandSheet(pkg, name) : Result.succeed("");
    const layered = (tier: string, css: string): string =>
      css && `@layer ${tier} {\n${css}}\n`;
    const scoped = (scope: string, css: string): string =>
      css && `@scope ${scope} {\n${css}}\n`;

    const theme: Array<string> = [DOCUMENT_LAYER_ORDER];
    const parts: Array<string> = [];
    const shadow: Array<string> = [
      yield* sheet(kernel, "styles/shadow-leading.css"),
      SHADOW_LAYER_ORDER,
    ];
    const chrome: Array<string> = [];

    theme.push(
      layered("lf-theme", yield* sheet(kernel, "styles/markup.css")),
      layered("lf-theme", yield* sheet(kernel, "base.css")),
    );

    const inlineFace = yield* sheet(kernel, "styles/components/inline-face.css");
    const drawnFaces =
      inlineFace +
      (yield* sheet(kernel, "styles/components/code-face.css")) +
      (yield* sheet(kernel, "styles/components/prose-face.css"));
    const readingFaces =
      layered("lf-reading-face", scoped(DRAWN_SCOPE, drawnFaces)) +
      layered("lf-reading-face", scoped(DRAWN_PHRASING, inlineFace));
    const pageControls = yield* sheet(kernel, "styles/vendor/page-controls.css");
    const controlFace = yield* sheet(kernel, "styles/control-face.css");

    parts.push(
      layered("lf-base", readingFaces),
      layered(
        "lf-base",
        scoped(
          DRAWN_SCOPE,
          (yield* sheet(kernel, "styles/page-control-face.css")) + pageControls,
        ),
      ),
      layered("lf-base", controlFace),
      layered("lf-base", yield* sheet(kernel, "styles/parts.css")),
      layered("lf-base", yield* sheet(kernel, "elements.css")),
    );
    shadow.push(
      layered("lf-reset", controlFace),
      layered("lf-shadow", readingFaces),
      layered("lf-shadow", scoped(DRAWN_SCOPE, pageControls)),
      layered("lf-shadow", yield* sheet(kernel, "shadow.css")),
    );

    for (const pkg of packages) {
      const scopedTheme = scoped(
        THEME_SCOPE,
        scopeThemeSelectors(yield* sheet(pkg, "theme.css")),
      );
      const shadowCss = yield* sheet(pkg, "widget-shadow.css");
      const defaultsCss = yield* sheet(pkg, "defaults.css");
      theme.push(layered("lf-theme", scopedTheme));
      parts.push(
        layered("lf-base", shadowCss),
        layered("lf-base", defaultsCss),
        layered("lf-overrides", yield* sheet(pkg, "overrides.css")),
      );
      shadow.push(
        layered("lf-shadow", shadowCss),
        layered("lf-shadow", scoped("(.lf-thread-transcript)", scopedTheme)),
        layered("lf-shadow", scoped("(.lf-thread-transcript)", defaultsCss)),
      );
      const chromeCss = yield* sheet(pkg, "chrome.css");
      const restyled = restyleChromeCss(chromeCss, `${pkg.root}/chrome.css`);
      if (Result.isFailure(restyled)) return yield* refuse(restyled.failure);
      chrome.push(restyled.success);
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

/** Add to `sheetBytes` every in-package sheet its sheets `@import`, recursively. */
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

/** Read a module or asset file, refusing non-UTF-8 or unstrippable TypeScript. */
export const readModuleJs = (
  target: string,
): Effect.Effect<
  Uint8Array,
  RefusedError | PlatformError.PlatformError,
  FileSystem.FileSystem
> =>
  Effect.mapError(
    target.endsWith(".ts") && !target.endsWith(".d.ts")
      ? readStrippedTs(target)
      : readShipped(target),
    (error) => {
      const { reason } = error;
      if (reason._tag !== "Unknown") return error;
      const file = String(reason.pathOrDescriptor);
      if (reason.method === "decodeUtf8") {
        return refuseFinding(captureFinding("script-not-utf8", { file }));
      }
      if (reason.method !== "stripTypeScript") return error;
      const at = reason.cause as StripFault;
      return refuseFinding(
        jsSyntaxFinding(file, at.startLine ?? 1, (at.startColumn ?? 0) + 1, at.message),
      );
    },
  );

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
    const diskRel = snapshot.sources?.get(rel) ?? rel;
    bytes.set(rel, yield* readModuleJs(pathService.join(root, diskRel)));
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
  const pathService = yield* Path.Path;
  const files = new Map<string, LayerFileResource>();
  const sheetInputs: Array<PackageSheets> = [];

  for (let idx = 0; idx < packages.length; idx++) {
    const pkg = packages[idx]!;
    const isKernel = idx === 0;
    const sheets = new Map<string, Uint8Array>();
    const rels = yield* packageAssetRels(pkg, isKernel, true);

    for (const rel of rels) {
      const asset = servedLayerAsset(rel, isKernel);
      const isSheet = rel.endsWith(".css");
      if (asset === undefined && !isSheet) continue;
      const diskRel = pkg.sources?.get(rel) ?? rel;
      const data =
        pkg.bytes?.get(rel) ??
        (yield* readModuleJs(pathService.join(pkg.root, diskRel)));
      if (isSheet) sheets.set(rel, data);
      if (asset !== undefined) files.set(asset.logical, { data, mime: asset.mime });
    }
    if (pkg.bytes === undefined) yield* collectImportedSheets(pkg.root, sheets);
    sheetInputs.push({ root: pkg.root, sheets });
  }

  const composed = yield* Effect.fromResult(composeLayerSheets(sheetInputs));
  for (const [logical, cssText] of composed) {
    files.set(logical, { data: textEncoder.encode(cssText), mime: "text/css" });
  }

  return files;
});

const refuseFinding = (finding: SourceFinding): RefusedError =>
  new RefusedError({ reason: finding.text, findings: [finding] });

const browserModules = (pkg: PackageSnapshot): Array<string> =>
  pkg.files.filter((rel) => /^(widgets|vendor)\//.test(rel)).map((rel) => `/${rel}`);

/**
 * Refuse a module of `pkg` that doesn't parse, or imports by a relative path a file that
 * isn't served or by any path a file of Leaf's that `$public-modules` leaves out, and one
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
  // The kernel leads the layer, and a page's modules can't import its widgets.
  const imported = new Set<string>();
  for (const each of layer.slice(1, -1)) {
    const assetFiles =
      each.bytes !== undefined
        ? [...each.bytes.keys()]
        : [
            ...each.files,
            ...(yield* readPackageFiles(each.root, [], PACKAGE_ASSET_DIRS)),
          ];
    for (const rel of assetFiles) {
      if (/^(widgets|vendor)\//.test(rel)) imported.add(`/${rel}`);
    }
  }
  const own = new Set(browserModules(pkg));
  const publicModules = yield* readPublicModules();
  const served = new Set([...(yield* layerServedPaths(layer)), ...publicModules]);
  const leafRoot = yield* pluginRoot();
  // Leaf builds its own packages' vendored bundles, which may share one of its private
  // ones, as the diff viewer's does the highlighter's.
  const isLeafBuilt = (rel: string): boolean =>
    isVendorPath(rel) && isWithinDir(pkg.root, pathService.join(leafRoot, "packages"));
  const isLeafPrivate = Effect.fnUntraced(function* (target: string) {
    // A package that ships a vendored file under a name of Leaf's replaces Leaf's.
    if (!/^\/(runtime|vendor)\//.test(target)) return false;
    if (publicModules.has(target) || imported.has(target) || own.has(target))
      return false;
    const file = pathService.join(leafRoot, "browser", target);
    return (
      (yield* statIfExists(file)) !== undefined ||
      (yield* statIfExists(file.replace(/\.js$/, ".ts"))) !== undefined
    );
  });

  for (const [rel, data] of pkg.bytes) {
    const logical = `/${rel}`;
    if (!own.has(logical) || !JAVASCRIPT_SUFFIXES.has(posixExtname(rel))) continue;
    const sourceRel = pkg.sources?.get(rel) ?? rel;
    const modulePath = pathService.join(pkg.root, sourceRel);
    const decoded = decodeUtf8Strict(data);
    if (Result.isFailure(decoded)) {
      return yield* refuseFinding(
        captureFinding("script-not-utf8", { file: modulePath }),
      );
    }
    if (!isVendorPath(rel)) {
      const parsed = parseProgramResult(decoded.success);
      if (parsed.error !== undefined) {
        return yield* refuseFinding(
          jsSyntaxFinding(
            modulePath,
            parsed.error.line,
            parsed.error.column,
            parsed.error.message,
          ),
        );
      }
    }
    for (const specifier of extractJsImports(decoded.success)) {
      const target = yield* Effect.fromResult(
        dependencyReference(specifier, `/${sourceRel}`, { module: true }),
      ).pipe(Effect.mapError(refuseFinding));
      if (target === null) continue;
      if (!isLeafBuilt(rel) && (yield* isLeafPrivate(target)))
        return yield* refuseFinding(
          captureFinding("module-private", { file: modulePath, specifier }),
        );
      // An absolute address can name a module of another package the page selects, and a
      // vendored library may import a file it can do without.
      if (specifier.startsWith(".") && !isVendorPath(rel) && !served.has(target))
        return yield* refuseFinding(
          captureFinding("module-missing", { file: modulePath, specifier }),
        );
      imported.add(target);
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
        "imports them. A widget's module is `widgets/<tag>.js` or `widgets/<tag>.ts`:\n" +
        unloaded.map((rel) => `  - ${rel}`).join("\n"),
    });
  }
});

/** The merged, validated registry of a layer no page adds declarations to. */
export const composeLayerRegistry = (
  layer: ReadonlyArray<PackageSnapshot>,
): Effect.Effect<ComposedRegistry, RefusedError> => {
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
  readonly registry: ComposedRegistry;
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
      const fileNames = entries
        .filter((entry) => entry.type === "File")
        .map((entry) => entry.name);
      for (const name of servedNames(fileNames)) {
        if (name.endsWith(".js")) {
          result.add(`${prefix}${name}`);
        }
      }
    }
    return result;
  },
);
