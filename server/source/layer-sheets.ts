/**
 * Composed layer stylesheet and served-file assembly over Stage 2D's validated
 * `PackageSnapshot`s (`src/leaf/source/layer.py`, `src/leaf/source/package.py`).
 *
 * Reads widget, vendor, icon, and stylesheet bytes lazily only for callers that
 * need served layer files (`leaf page inspect` and future server delivery),
 * keeping `leaf page reference` free of stylesheet I/O.
 */
import { Effect, FileSystem, Path, type PlatformError, Result } from "effect";
import kernelRegistry from "../../browser/runtime/kernel-registry.json";
import { type RefusedError } from "../platform/refusals";
import {
  canonicalPath,
  isAbsentError,
  isWithinDir,
  pluginRoot,
  statIfExists,
} from "../storage/files";
import { parsePackageImport, readPackageCss, restyleChromeCss } from "./css";
import { type PackageSnapshot, readPackageFiles, wrapLayerUnavailable } from "./layer";
import { decodeUtf8Strict, posixNormPath, resourceType } from "./urls";

const PACKAGE_ASSET_FILES = [
  "theme.css",
  "widget-shadow.css",
  "defaults.css",
  "overrides.css",
  "chrome.css",
] as const;
const PACKAGE_ASSET_DIRS = ["vendor"] as const;
const KERNEL_ASSET_FILES = [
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

const DOCUMENT_LAYER_ORDER =
  "@layer reset, lf-reset, lf-theme, base, lf-base, lf-layouts, lf-overrides, lf-state;\n";
const SHADOW_LAYER_ORDER =
  "@layer lf-reset, lf-base, lf-layouts, lf-shadow, lf-overrides, lf-state;\n";
const DRAWN_TEXT = ":where(.lf-msg-body, .lf-summary-text, .lf-markdown-body)";
const DRAWN_SCOPE = `${DRAWN_TEXT}, ${DRAWN_TEXT} [data-lf-authored]`;
const DRAWN_LIMIT = ".lf-chrome, :scope [data-lf-gen]";
const DRAWN_PHRASING = ".lf-phrasing";

const textEncoder = new TextEncoder();

export interface LayerFileResource {
  readonly data: Uint8Array;
  readonly mime: string;
}

interface PackageSheetRoot {
  readonly root: string;
  readonly canonicalRoot: string;
  readonly presentSheets: ReadonlySet<string>;
}

const besidePath = (importerRel: string, target: string): string => {
  const slash = importerRel.lastIndexOf("/");
  const dir = slash >= 0 ? importerRel.slice(0, slash) : "";
  return posixNormPath(dir ? `${dir}/${target}` : target);
};

const readSheetBytes = Effect.fnUntraced(function* (
  pkg: PackageSheetRoot,
  relPath: string,
): Effect.fn.Return<
  Uint8Array | undefined,
  PlatformError.PlatformError,
  FileSystem.FileSystem | Path.Path
> {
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
      return yield* wrapLayerUnavailable(`${sourcePath} is missing`);
    }
    const decoded = decodeUtf8Strict(raw);
    if (Result.isFailure(decoded)) {
      return yield* wrapLayerUnavailable(`${sourcePath} must be UTF-8`);
    }
    const { syntaxErrors, parts } = readPackageCss(decoded.success, sourcePath);
    if (syntaxErrors.length > 0) {
      return yield* wrapLayerUnavailable(syntaxErrors[0]!.text);
    }
    const out: Array<string> = [];
    for (const part of parts) {
      if (typeof part === "string") {
        out.push(part);
        continue;
      }
      const parsed = parsePackageImport(part, sourcePath);
      if (Result.isFailure(parsed)) {
        return yield* wrapLayerUnavailable(parsed.failure);
      }
      const { target: importName, layer } = parsed.success;
      const target = besidePath(relPath, importName);
      if ((yield* readSheetBytes(pkg, target)) === undefined) {
        return yield* wrapLayerUnavailable(
          `${sourcePath} imports ${JSON.stringify(importName)}, which is no file in ${pkg.root}`,
        );
      }
      const cycleStart = opened.indexOf(target);
      if (cycleStart >= 0) {
        const cycle = [...opened.slice(cycleStart), target]
          .map((p) => `${pkg.root}/${p}`)
          .join(" -> ");
        return yield* wrapLayerUnavailable(`stylesheets import each other: ${cycle}`);
      }
      const nested = yield* expandPackageSheet(pkg, target, opened);
      out.push(layer ? `@layer ${layer} {\n${nested}}\n` : nested);
    }
    const serialized = out.join("");
    return serialized.endsWith("\n") ? serialized : `${serialized}\n`;
  });

const composeLayerSheets = Effect.fnUntraced(function* (
  inputs: ReadonlyArray<PackageSheetRoot>,
): Effect.fn.Return<
  ReadonlyMap<string, string>,
  RefusedError | PlatformError.PlatformError,
  FileSystem.FileSystem | Path.Path
> {
  const [kernel, ...packages] = inputs;
  if (kernel === undefined || !kernel.presentSheets.has("base.css")) {
    return yield* wrapLayerUnavailable("the incoming layer has no base.css");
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
        return yield* wrapLayerUnavailable(restyled.failure);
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

/**
 * Load served layer files (`/theme.css`, `/shadow.css`, `/chrome.css`,
 * `/widgets/*`, `/vendor/*`, `/icon.svg`) from already-validated
 * `PackageSnapshot`s (`src/leaf/source/layer.py:selected_layer`).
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
    const presentSheets = new Set<string>();

    const assetFiles = yield* readPackageFiles(
      pkg.root,
      idx === 0 ? KERNEL_ASSET_FILES : PACKAGE_ASSET_FILES,
      idx === 0 ? [] : PACKAGE_ASSET_DIRS,
    ).pipe(
      Effect.catchTag("RefusedError", (error) =>
        Effect.fail(wrapLayerUnavailable(error.reason)),
      ),
    );

    for (const rel of [...assetFiles, ...pkg.files]) {
      const isWidgetOrVendor = rel.startsWith("widgets/") || rel.startsWith("vendor/");
      const isSheet = rel.endsWith(".css");
      const isKernelIcon = idx === 0 && rel === "icon.svg";
      if (isSheet) presentSheets.add(rel);
      if (isWidgetOrVendor) {
        const logical = `/${rel}`;
        const data = yield* fs.readFile(pathService.join(pkg.root, rel));
        files.set(logical, { data, mime: resourceType(logical) });
      }
      if (isKernelIcon) {
        const data = yield* fs.readFile(pathService.join(pkg.root, rel));
        files.set("/icon.svg", { data, mime: "image/svg+xml" });
      }
    }

    sheetInputs.push({
      root: pkg.root,
      canonicalRoot: yield* canonicalPath(pkg.root),
      presentSheets,
    });
  }

  const sheets = yield* composeLayerSheets(sheetInputs);
  for (const [logical, cssText] of sheets) {
    files.set(logical, { data: textEncoder.encode(cssText), mime: "text/css" });
  }

  return files;
});

/**
 * Public module paths declared in `$public-modules`
 * (`resource_urls.PUBLIC_MODULES`).
 */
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
