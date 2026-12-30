/**
 * Canonical pure-JS package linting over Leaf's CSS, JS, and custom-property
 * contract rules.
 *
 * Pure TypeScript functions: zero Effect, zero `node:*`.
 */
import { Result } from "effect";
import type { SourceFinding } from "../platform/refusals";
import { getOrInsert } from "../platform/util";
import { analyzeCss, extractCssImportSpecifiers } from "./css";
import { type CssLintOptions, lintCss, motionVarsFromCss } from "./css-lint";
import { type JsLintOptions, lintJs } from "./js-lint";
import { parseRegistryDeclarations, type RegistryObject } from "./registry";
import {
  collectSetProperties,
  formatUnsetPropertyFinding,
  hasProperty,
  type PropertySet,
  unguardedReads,
} from "./styles";
import { besidePath, isVendorPath } from "./urls";

const PACKAGE_PAGE_SIDE_ENTRIES = [
  "defaults.css",
  "widget-shadow.css",
  "theme.css",
] as const;

const utf8LenientDecoder = new TextDecoder("utf-8", { fatal: false });

export interface PackageLintInput {
  readonly root: string;
  readonly bytes: ReadonlyMap<string, Uint8Array>;
  readonly sources?: ReadonlyMap<string, string> | undefined;
  readonly registryText?: string | undefined;
}

export interface BrowserLintDefaults {
  readonly shippedMotionVars: ReadonlySet<string>;
  readonly layoutClasses: ReadonlyArray<string>;
}

export interface PackageLintContext {
  readonly pageSide: ReadonlySet<string>;
  readonly shadowSheets: ReadonlySet<string>;
  readonly chromeSheets: ReadonlySet<string>;
  readonly motionVars: ReadonlySet<string>;
  readonly layoutClasses: ReadonlyArray<string>;
  readonly boundEnd: ReadonlySet<string>;
}

/**
 * Each sheet of `entries` held in `files`, plus every in-package sheet those
 * transitively `@import`.
 */
export const packageImportedSheets = (
  files: ReadonlyMap<string, Uint8Array>,
  root: string,
  entries: ReadonlyArray<string>,
): ReadonlySet<string> => {
  const found = new Set<string>();
  const pending = entries.filter((entry) => files.has(entry));
  while (pending.length > 0) {
    const rel = pending.pop()!;
    if (found.has(rel)) continue;
    found.add(rel);
    const data = files.get(rel);
    if (data === undefined) continue;
    const text = utf8LenientDecoder.decode(data);
    for (const specifier of extractCssImportSpecifiers(text, `${root}/${rel}`)) {
      const target = besidePath(rel, specifier);
      if (files.has(target) && !found.has(target)) {
        pending.push(target);
      }
    }
  }
  return found;
};

/** Collect sheet roles, motion vars, and `scrollable: "end"` tags for one package. */
export const packageLintContext = (
  pkg: PackageLintInput,
  defaults?: BrowserLintDefaults,
  preparsedDeclarations?: RegistryObject,
): PackageLintContext => {
  const sortedPaths = [...pkg.bytes.keys()].sort();
  const cssTexts: Array<string> = [];
  for (const rel of sortedPaths) {
    if (rel.endsWith(".css") && !isVendorPath(rel)) {
      cssTexts.push(utf8LenientDecoder.decode(pkg.bytes.get(rel)!));
    }
  }

  const rawRegistryText =
    pkg.registryText ??
    (pkg.bytes.has("registry.json")
      ? utf8LenientDecoder.decode(pkg.bytes.get("registry.json")!)
      : undefined);
  const parsedDecls =
    preparsedDeclarations !== undefined
      ? Result.succeed(preparsedDeclarations)
      : rawRegistryText !== undefined
        ? parseRegistryDeclarations(rawRegistryText, `${pkg.root}/registry.json`)
        : Result.succeed<RegistryObject>({});
  const declarations = Result.isSuccess(parsedDecls) ? parsedDecls.success : {};
  const boundEnd = new Set<string>();
  for (const [tag, entry] of Object.entries(declarations)) {
    if (
      !tag.startsWith("$") &&
      typeof entry === "object" &&
      entry !== null &&
      (entry as Record<string, unknown>)["scrollable"] === "end"
    ) {
      boundEnd.add(tag);
    }
  }

  return {
    pageSide: packageImportedSheets(pkg.bytes, pkg.root, PACKAGE_PAGE_SIDE_ENTRIES),
    shadowSheets: packageImportedSheets(pkg.bytes, pkg.root, ["widget-shadow.css"]),
    chromeSheets: packageImportedSheets(pkg.bytes, pkg.root, ["chrome.css"]),
    motionVars:
      cssTexts.length > 0
        ? motionVarsFromCss(cssTexts, defaults?.shippedMotionVars ?? new Set())
        : new Set(),
    layoutClasses: defaults?.layoutClasses ?? [],
    boundEnd,
  };
};

export const packageCssOptions = (
  rel: string,
  ctx: PackageLintContext,
): CssLintOptions => ({
  disallowMediaWidth: !ctx.chromeSheets.has(rel),
  checkSelectorSubjectKey: ctx.pageSide.has(rel),
  checkWidgetShadowScoped: ctx.shadowSheets.has(rel),
  motionVars: ctx.motionVars,
  layoutClasses: ctx.layoutClasses,
});

export const packageJsOptions = (
  rel: string,
  ctx: PackageLintContext,
): JsLintOptions => {
  const parts = rel.split("/");
  const base = parts[parts.length - 1] ?? "";
  const stem = base.endsWith(".js") ? base.slice(0, -3) : base;
  return {
    isBoundEndWidget:
      parts.length >= 2 && parts[0] === "widgets" && ctx.boundEnd.has(stem),
  };
};

/** Lint every CSS and JS file belonging to `pkg` (excluding `vendor/`). */
export const lintPackage = (
  pkg: PackageLintInput,
  defaults?: BrowserLintDefaults,
  preparsedDeclarations?: RegistryObject,
): Array<SourceFinding> => {
  const ctx = packageLintContext(pkg, defaults, preparsedDeclarations);
  const findings: Array<SourceFinding> = [];
  for (const rel of [...pkg.bytes.keys()].sort()) {
    if (isVendorPath(rel)) continue;
    const data = pkg.bytes.get(rel)!;
    const label = `${pkg.root}/${pkg.sources?.get(rel) ?? rel}`;
    if (rel.endsWith(".css")) {
      const css = utf8LenientDecoder.decode(data);
      findings.push(...analyzeCss(css, label).drops);
      findings.push(...lintCss(css, label, packageCssOptions(rel, ctx)));
    } else if (rel.endsWith(".js")) {
      const js = utf8LenientDecoder.decode(data);
      findings.push(...lintJs(js, label, packageJsOptions(rel, ctx)));
    }
  }
  return findings;
};

/**
 * `unset-property` advice for each custom property read with no fallback in
 * `pkg`'s own CSS sheets that neither `runtimeProps` nor `composedFiles` sets.
 */
export const unsetProperties = (
  pkg: PackageLintInput,
  composedFiles: ReadonlyMap<string, { readonly data: Uint8Array }>,
  runtimeProps: PropertySet,
): Array<SourceFinding> => {
  const composedSources: Array<{
    readonly kind: "css" | "js";
    readonly text: string;
  }> = [];
  for (const [logicalPath, resource] of composedFiles) {
    if (logicalPath.endsWith(".css")) {
      composedSources.push({
        kind: "css",
        text: utf8LenientDecoder.decode(resource.data),
      });
    } else if (logicalPath.endsWith(".js")) {
      composedSources.push({
        kind: "js",
        text: utf8LenientDecoder.decode(resource.data),
      });
    }
  }
  const composedProps = collectSetProperties(composedSources, true);
  const isSet = (name: string): boolean =>
    hasProperty(runtimeProps, name) || hasProperty(composedProps, name);

  const findings: Array<SourceFinding> = [];
  for (const [rel, data] of pkg.bytes) {
    if (!rel.endsWith(".css") || isVendorPath(rel)) continue;
    const css = utf8LenientDecoder.decode(data);
    const rowsByProperty = new Map<string, Array<number>>();
    for (const { name, row } of unguardedReads(css, isSet)) {
      getOrInsert(rowsByProperty, name, () => []).push(row);
    }
    const label = `${pkg.root}/${rel}`;
    for (const name of [...rowsByProperty.keys()].sort()) {
      findings.push(formatUnsetPropertyFinding(label, name, rowsByProperty.get(name)!));
    }
  }
  return findings;
};
