/**
 * Run Leaf's canonical CSS and JS linter across repository files.
 *
 * Bundled packages (`packages/*`) run through the exact same option builders that
 * `leaf package check` runs on external author packages (`server/source/package-lint.ts`).
 * Repository-only runtime allowlists, authored HTML `<style>` block checks, and the git
 * file walk live here so installed `leaf` carries no dev-only machinery.
 */
import { execFileSync } from "node:child_process";
import { readdirSync, readFileSync, statSync } from "node:fs";
import path from "node:path";
import { BunServices } from "@effect/platform-bun";
import { Console, Effect } from "effect";
import { Argument, Command } from "effect/cli";
import { ensureTypescriptOutputs } from "../../../build/typescript.mjs";
import { readShippedBrowserFacts } from "../../../server/pages/packages.ts";
import { analyzeCss } from "../../../server/source/css.ts";
import { lintCss } from "../../../server/source/css-lint.ts";
import { lintJs } from "../../../server/source/js-lint.ts";
import { readPackageBytes } from "../../../server/source/layer-sheets.ts";
import {
  type PackageLintContext,
  packageCssOptions,
  packageImportedSheets,
  packageJsOptions,
  packageLintContext,
} from "../../../server/source/package-lint.ts";
import type { SourceFinding } from "../../../server/source/urls.ts";
import { userError } from "../lib/cli.ts";
import { REPO_ROOT } from "../lib/repo.ts";

const STYLE_TAG_RE = /<style[^>]*>([\s\S]*?)<\/style>/gi;

// Runtime-internal owners allowed to call the low-level platform primitives directly.
const ALLOW_FOCUS = new Set([
  // The one placement.
  "browser/runtime/dom/focus.js",
  // The text field's own `focus()`, which the placement calls, hands on to the
  // editor its shadow tree holds.
  "browser/runtime/annotations/composing/text-field.js",
  // The shared CodeMirror adapter places its own native editor.
  "browser/runtime/annotations/editor-view.js",
]);
const ALLOW_REVEAL = new Set([
  // Asks for the browser's own reveal only to pan the window to what an on-screen keyboard
  // covers at the page's end. A framed page's window is never covered, so nothing moves
  // the page around it.
  "browser/runtime/readings/landing-scroll.js",
]);
const ALLOW_SCROLL_ASSIGN = new Set([
  // A carried node's offsets, kept in a record under their own names until its
  // replacement takes them.
  "browser/runtime/records/carry.js",
]);
const ALLOW_RENDERING_GLOBALS = new Set([
  // Owns the frame-pass scheduler and size observer wrappers.
  "browser/runtime/lib/frame-pass.js",
  // Counts pending rendering callbacks for Leaf's settled reading.
  "browser/runtime/base/rendering.js",
  // Prepaint runs before the module graph, so it cannot call the scheduler.
  "browser/runtime/prepaint.js",
]);
const BROWSER_PAGE_SIDE_ENTRIES = [
  "base.css",
  "shadow.css",
  "styles/markup.css",
  "layouts.css",
  "state.css",
];

const toPosix = (p: string): string => p.split(path.sep).join("/");

const isFile = (p: string): boolean => {
  try {
    return statSync(p).isFile();
  } catch {
    return false;
  }
};

/** Every tracked or unignored file in the repo (skips generated gitignored outputs). */
const authoredFiles = (root: string): Array<string> => {
  const out = execFileSync(
    "git",
    ["ls-files", "--cached", "--others", "--exclude-standard", "-z"],
    { cwd: root, maxBuffer: 64 * 1024 * 1024 },
  );
  const files: Array<string> = [];
  for (const raw of out.toString("utf8").split("\0")) {
    if (!raw) continue;
    const full = path.join(root, raw);
    if (isFile(full)) files.push(full);
  }
  return files.sort();
};

const runEffect = <A, E>(
  effect: Effect.Effect<A, E, BunServices.BunServices>,
): Promise<A> => Effect.runPromise(effect.pipe(Effect.provide(BunServices.layer)));

/** Leaf's own sheets that style the page, by repository path. */
const readBrowserPageSide = (root: string): ReadonlySet<string> => {
  const browserRoot = path.join(root, "browser");
  if (!statSync(browserRoot, { throwIfNoEntry: false })?.isDirectory()) {
    return new Set();
  }
  const sheets = new Map<string, Uint8Array>(
    readdirSync(browserRoot, { recursive: true, encoding: "utf8" })
      .filter((rel) => rel.endsWith(".css"))
      .map((rel) => [toPosix(rel), readFileSync(path.join(browserRoot, rel))]),
  );
  const found = packageImportedSheets(sheets, browserRoot, BROWSER_PAGE_SIDE_ENTRIES);
  return new Set([...found].map((rel) => `browser/${rel}`));
};

export const lintRepoFiles = async (
  root: string,
  rawPaths: ReadonlyArray<string>,
): Promise<Array<SourceFinding>> => {
  const browserPageSide = readBrowserPageSide(root);
  const defaults = await runEffect(readShippedBrowserFacts());
  const pkgContexts = new Map<string, PackageLintContext>();
  const pkgCtx = async (name: string): Promise<PackageLintContext> => {
    let ctx = pkgContexts.get(name);
    if (ctx === undefined) {
      const pkg = await runEffect(readPackageBytes(path.join(root, "packages", name)));
      ctx = packageLintContext(pkg, defaults);
      pkgContexts.set(name, ctx);
    }
    return ctx;
  };

  let targets: Array<string>;
  if (rawPaths.length === 0) {
    targets = authoredFiles(root).filter((p) => /\.(css|js|mjs|html)$/.test(p));
  } else {
    const seen = new Set<string>();
    targets = [];
    for (const raw of rawPaths) {
      let full = path.resolve(root, raw);
      if (!isFile(full)) continue;
      const rel = toPosix(path.relative(root, full));
      if (rel.startsWith("../")) continue;
      if (
        full.endsWith(".ts") &&
        (rel.startsWith("browser/") || rel.startsWith("packages/"))
      ) {
        const compiled = `${full.slice(0, -3)}.js`;
        if (isFile(compiled)) full = compiled;
      }
      if (!seen.has(full)) {
        seen.add(full);
        targets.push(full);
      }
    }
  }

  const findings: Array<SourceFinding> = [];
  for (const full of targets) {
    const rel = toPosix(path.relative(root, full));
    const parts = rel.split("/");
    const ext = path.extname(full);

    if (ext === ".css") {
      if (rel.startsWith("browser/styles/vendor/")) {
        if (browserPageSide.has(rel)) {
          findings.push(
            ...lintCss(readFileSync(full, "utf8"), rel, {
              checkSelectorSubjectKey: true,
              onlyRules: new Set(["css-selector-subject-key"]),
              layoutClasses: defaults.layoutClasses,
            }),
          );
        }
        continue;
      }
      if (parts.includes("vendor")) continue;
      const css = readFileSync(full, "utf8");
      if (rel.startsWith("browser/") || rel.startsWith("packages/")) {
        findings.push(...analyzeCss(css, rel).drops);
      }
      if (rel.startsWith("browser/")) {
        findings.push(
          ...lintCss(css, rel, {
            disallowMediaWidth: rel === "browser/layouts.css",
            isLayoutsCss: rel === "browser/layouts.css",
            isPackage: false,
            checkSelectorSubjectKey: browserPageSide.has(rel),
            motionVars: defaults.shippedMotionVars,
            layoutClasses: defaults.layoutClasses,
          }),
        );
      } else if (rel.startsWith("packages/") && parts.length >= 3) {
        const pkgName = parts[1]!;
        const pkgRel = parts.slice(2).join("/");
        findings.push(
          ...lintCss(css, rel, packageCssOptions(pkgRel, await pkgCtx(pkgName))),
        );
      } else if (rel.startsWith("docs/") || rel.startsWith("examples/")) {
        findings.push(
          ...lintCss(css, rel, {
            isPackage: false,
            onlyRules: new Set(["css-responsive-query", "css-no-defined-pseudo"]),
            layoutClasses: defaults.layoutClasses,
          }),
        );
      }
    } else if (
      ext === ".html" &&
      (rel.startsWith("docs/") || rel.startsWith("examples/"))
    ) {
      const html = readFileSync(full, "utf8");
      STYLE_TAG_RE.lastIndex = 0;
      for (const match of html.matchAll(STYLE_TAG_RE)) {
        const body = match[1] ?? "";
        const bodyOffset = (match.index ?? 0) + match[0].indexOf(body);
        let prefixLines = 0;
        for (let i = 0; i < bodyOffset; i++) {
          if (html.charCodeAt(i) === 0x0a) prefixLines++;
        }
        const blockFindings = lintCss(body, rel, {
          isPackage: false,
          onlyRules: new Set(["css-responsive-query", "css-no-defined-pseudo"]),
          layoutClasses: defaults.layoutClasses,
        });
        for (const f of blockFindings) {
          const line =
            typeof f.values["line"] === "number"
              ? f.values["line"] + prefixLines
              : prefixLines + 1;
          findings.push({
            ...f,
            values: { ...f.values, line },
            text: f.text.replace(
              `${rel}:${String(f.values["line"])}:`,
              `${rel}:${line}:`,
            ),
          });
        }
      }
    } else if (ext === ".js" || ext === ".mjs") {
      if (parts.includes("vendor")) continue;
      const js = readFileSync(full, "utf8");
      if (rel.startsWith("browser/")) {
        findings.push(
          ...lintJs(js, rel, {
            isPackage: false,
            allowFocus: ALLOW_FOCUS.has(rel),
            allowReveal: ALLOW_REVEAL.has(rel),
            allowScrollAssign: ALLOW_SCROLL_ASSIGN.has(rel),
            allowRenderingGlobals: ALLOW_RENDERING_GLOBALS.has(rel),
          }),
        );
      } else if (rel.startsWith("packages/") && parts.length >= 3) {
        const pkgName = parts[1]!;
        const pkgRel = parts.slice(2).join("/");
        findings.push(
          ...lintJs(js, rel, packageJsOptions(pkgRel, await pkgCtx(pkgName))),
        );
      } else if (rel.includes(".page/widgets/") && rel.startsWith("examples/")) {
        findings.push(
          ...lintJs(js, rel, {
            isPackage: false,
            onlyRules: new Set(["js-top-level-await", "js-children-spread"]),
          }),
        );
      } else {
        findings.push(
          ...lintJs(js, rel, {
            isPackage: false,
            onlyRules: new Set(["js-children-spread"]),
          }),
        );
      }
    }
  }
  return findings;
};

export default Command.make(
  "lint",
  { paths: Argument.Path("paths").pipe(Argument.variadic()) },
  Effect.fn(function* ({ paths }) {
    yield* Effect.tryPromise({
      try: () => ensureTypescriptOutputs(REPO_ROOT),
      catch: (cause) => userError(String(cause), cause),
    });
    const findings = yield* Effect.promise(() =>
      lintRepoFiles(
        REPO_ROOT,
        paths.map((raw) => path.resolve(raw)),
      ),
    );
    for (const { code, text } of findings) yield* Console.error(`[${code}] ${text}`);
    if (findings.length > 0) process.exitCode = 1;
  }),
).pipe(
  Command.withDescription(
    "Check repository CSS, JS, TS (via compiled JS), and authored HTML style blocks.",
  ),
);
