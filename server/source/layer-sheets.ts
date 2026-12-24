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
import { type PackageSnapshot, readPackageFiles } from "./layer";
import { registryError } from "./registry";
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
const utf8LenientDecoder = new TextDecoder("utf-8", { fatal: false });

export interface LayerFileResource {
  readonly data: Uint8Array;
  readonly mime: string;
}

interface PackageSheetBytes {
  readonly root: string;
  readonly files: ReadonlyMap<string, Uint8Array>;
}

const besidePath = (importerRel: string, target: string): string => {
  const slash = importerRel.lastIndexOf("/");
  const dir = slash >= 0 ? importerRel.slice(0, slash) : "";
  return posixNormPath(dir ? `${dir}/${target}` : target);
};

const extractPackageImportTargets = (
  cssBytes: Uint8Array,
  relPath: string,
  root: string,
): Array<string> => {
  const text = utf8LenientDecoder.decode(cssBytes);
  if (!text.toLowerCase().includes("@import")) return [];
  const { parts } = readPackageCss(text, `${root}/${relPath}`);
  const targets: Array<string> = [];
  for (const part of parts) {
    if (typeof part === "string") continue;
    const parsed = parsePackageImport(part, `${root}/${relPath}`);
    if (Result.isSuccess(parsed)) {
      targets.push(besidePath(relPath, parsed.success.target));
    }
  }
  return targets;
};

const expandPackageSheet = (
  pkg: PackageSheetBytes,
  relPath: string,
  importers: ReadonlyArray<string> = [],
): Result.Result<string, string> => {
  const opened = [...importers, relPath];
  const sourcePath = `${pkg.root}/${relPath}`;
  const raw = pkg.files.get(relPath);
  if (raw === undefined) {
    return Result.fail(`${sourcePath} is missing`);
  }
  const decoded = decodeUtf8Strict(raw);
  if (Result.isFailure(decoded)) {
    return Result.fail(`${sourcePath} must be UTF-8`);
  }
  const { syntaxErrors, parts } = readPackageCss(decoded.success, sourcePath);
  if (syntaxErrors.length > 0) {
    return Result.fail(syntaxErrors[0]!.text);
  }
  const out: Array<string> = [];
  for (const part of parts) {
    if (typeof part === "string") {
      out.push(part);
      continue;
    }
    const parsed = parsePackageImport(part, sourcePath);
    if (Result.isFailure(parsed)) return Result.fail(parsed.failure);
    const { target: importName, layer } = parsed.success;
    const target = besidePath(relPath, importName);
    if (!pkg.files.has(target)) {
      return Result.fail(
        `${sourcePath} imports ${JSON.stringify(importName)}, which is no file in ${pkg.root}`,
      );
    }
    const cycleStart = opened.indexOf(target);
    if (cycleStart >= 0) {
      const cycle = [...opened.slice(cycleStart), target]
        .map((p) => `${pkg.root}/${p}`)
        .join(" -> ");
      return Result.fail(`stylesheets import each other: ${cycle}`);
    }
    const nested = expandPackageSheet(pkg, target, opened);
    if (Result.isFailure(nested)) return nested;
    out.push(layer ? `@layer ${layer} {\n${nested.success}}\n` : nested.success);
  }
  const serialized = out.join("");
  return Result.succeed(serialized.endsWith("\n") ? serialized : `${serialized}\n`);
};

const composeLayerSheets = (
  inputs: ReadonlyArray<PackageSheetBytes>,
): Result.Result<ReadonlyMap<string, string>, string> => {
  const [kernel, ...packages] = inputs;
  if (kernel === undefined || !kernel.files.has("base.css")) {
    return Result.fail("the incoming layer has no base.css");
  }

  let error: string | undefined;
  const sheet = (pkg: PackageSheetBytes, name: string): string => {
    if (error !== undefined || !pkg.files.has(name)) return "";
    const expanded = expandPackageSheet(pkg, name);
    if (Result.isFailure(expanded)) {
      error = expanded.failure;
      return "";
    }
    return expanded.success;
  };

  const place = (
    target: Array<string>,
    tier: string,
    pkg: PackageSheetBytes,
    name: string,
  ): void => {
    if (pkg.files.has(name)) {
      const css = sheet(pkg, name);
      if (error === undefined) target.push(`@layer ${tier} {\n${css}}\n`);
    }
  };

  const theme: Array<string> = [DOCUMENT_LAYER_ORDER];
  const parts: Array<string> = [];
  const shadow: Array<string> = [
    sheet(kernel, "styles/shadow-leading.css"),
    SHADOW_LAYER_ORDER,
  ];
  const chrome: Array<string> = [];

  place(theme, "lf-theme", kernel, "styles/markup.css");
  place(theme, "lf-theme", kernel, "base.css");

  const inlineFace = sheet(kernel, "styles/components/inline-face.css");
  const drawnFaces =
    inlineFace +
    sheet(kernel, "styles/components/code-face.css") +
    sheet(kernel, "styles/components/prose-face.css");
  const pageControls = sheet(kernel, "styles/vendor/page-controls.css");
  const drawnControls = sheet(kernel, "styles/page-control-face.css") + pageControls;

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
  place(parts, "lf-base", kernel, "styles/control-face.css");
  place(parts, "lf-base", kernel, "styles/parts.css");
  place(parts, "lf-base", kernel, "elements.css");
  place(shadow, "lf-reset", kernel, "styles/control-face.css");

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
  place(shadow, "lf-shadow", kernel, "shadow.css");

  for (const pkg of packages) {
    place(theme, "lf-theme", pkg, "theme.css");
    place(parts, "lf-base", pkg, "widget-shadow.css");
    place(shadow, "lf-shadow", pkg, "widget-shadow.css");
    place(parts, "lf-base", pkg, "defaults.css");
    for (const name of ["theme.css", "defaults.css"] as const) {
      if (pkg.files.has(name)) {
        const css = sheet(pkg, name);
        if (error === undefined) {
          shadow.push(
            `@layer lf-shadow {\n@scope (.lf-thread-transcript) {\n${css}}\n}\n`,
          );
        }
      }
    }
    place(parts, "lf-overrides", pkg, "overrides.css");
    if (pkg.files.has("chrome.css") && error === undefined) {
      const restyled = restyleChromeCss(
        sheet(pkg, "chrome.css"),
        `${pkg.root}/chrome.css`,
      );
      if (Result.isFailure(restyled)) error = restyled.failure;
      else chrome.push(restyled.success);
    }
  }

  const stateCss = sheet(kernel, "state.css");
  parts.push(sheet(kernel, "layouts.css"), stateCss);
  shadow.push(stateCss);

  if (error !== undefined) return Result.fail(error);
  return Result.succeed(
    new Map<string, string>([
      ["/theme.css", [...theme, ...parts].join("")],
      ["/shadow.css", shadow.join("")],
      ["/chrome.css", chrome.join("")],
    ]),
  );
};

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
  const sheetInputs: Array<PackageSheetBytes> = [];

  for (let idx = 0; idx < packages.length; idx++) {
    const pkg = packages[idx]!;
    const pkgBytes = new Map<string, Uint8Array>();

    const assetFiles = yield* readPackageFiles(
      pkg.root,
      idx === 0 ? KERNEL_ASSET_FILES : PACKAGE_ASSET_FILES,
      idx === 0 ? [] : PACKAGE_ASSET_DIRS,
    ).pipe(
      Effect.catchTag("RefusedError", (error) =>
        Effect.fail(
          registryError("layer-unavailable", undefined, "", {
            error: error.reason,
          }).toRefusedError(),
        ),
      ),
    );

    for (const rel of [...assetFiles, ...pkg.files]) {
      const isWidgetOrVendor = rel.startsWith("widgets/") || rel.startsWith("vendor/");
      const isSheet = rel.endsWith(".css");
      const isKernelIcon = idx === 0 && rel === "icon.svg";
      if (!isWidgetOrVendor && !isSheet && !isKernelIcon) continue;

      const data = yield* fs.readFile(pathService.join(pkg.root, rel));
      if (isSheet) pkgBytes.set(rel, data);
      if (isWidgetOrVendor) {
        const logical = `/${rel}`;
        files.set(logical, { data, mime: resourceType(logical) });
      }
      if (isKernelIcon) {
        files.set("/icon.svg", { data, mime: "image/svg+xml" });
      }
    }

    // Follow relative `@import` targets inside the package root.
    const canonicalRoot = yield* canonicalPath(pkg.root);
    const queue = [...pkgBytes.keys()];
    for (let i = 0; i < queue.length; i++) {
      const sheetRel = queue[i]!;
      const data = pkgBytes.get(sheetRel);
      if (data === undefined) continue;
      for (const target of extractPackageImportTargets(data, sheetRel, pkg.root)) {
        if (pkgBytes.has(target) || target.startsWith("..") || target.startsWith("/")) {
          continue;
        }
        const resolved = yield* fs
          .realPath(pathService.join(pkg.root, target))
          .pipe(Effect.catchIf(isAbsentError, () => Effect.undefined));
        if (resolved === undefined || !isWithinDir(resolved, canonicalRoot)) {
          continue;
        }
        const info = yield* statIfExists(resolved);
        if (info?.type === "File") {
          pkgBytes.set(target, yield* fs.readFile(resolved));
          queue.push(target);
        }
      }
    }

    sheetInputs.push({ root: pkg.root, files: pkgBytes });
  }

  const sheets = composeLayerSheets(sheetInputs);
  if (Result.isFailure(sheets)) {
    return yield* registryError("layer-unavailable", undefined, "", {
      error: sheets.failure,
    }).toRefusedError();
  }
  for (const [logical, cssText] of sheets.success) {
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
