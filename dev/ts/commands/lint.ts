/**
 * Run Leaf's canonical CSS and JS linter across repository files.
 *
 * Bundled packages (`packages/*`) run through the exact same option builders that
 * `leaf package check` runs on external author packages (`server/source/package-lint.ts`).
 * Repository-only runtime allowlists, authored HTML `<style>` block checks, and the git
 * file walk live here so installed `leaf` carries no dev-only machinery.
 */
import { readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import { Console, Effect } from "effect";
import { Argument, Command } from "effect/cli";
import { readShippedBrowserFacts } from "../../../server/pages/packages.ts";
import type { SourceFinding } from "../../../server/platform/refusals.ts";
import { stripTypeScript } from "../../../server/platform/render-host.ts";
import { isShippedAssetPath } from "../../../server/platform/ts-names.ts";
import { analyzeCss } from "../../../server/source/css.ts";
import { lintCss } from "../../../server/source/css-lint.ts";
import {
  parseSourceDocument,
  type SourceDocument,
} from "../../../server/source/html.ts";
import { lintJs } from "../../../server/source/js-lint.ts";
import { readPackageBytes } from "../../../server/source/layer-sheets.ts";
import {
  type PackageLintContext,
  packageCssOptions,
  packageImportedSheets,
  packageJsOptions,
  packageLintContext,
} from "../../../server/source/package-lint.ts";
import { asUserError } from "../lib/cli.ts";
import { isDir, isFile } from "../lib/fixtures.ts";
import { toPosix } from "../lib/paths.ts";
import { runChecked } from "../lib/process.ts";
import { REPO_ROOT } from "../lib/repo.ts";

const allStyleBlocks = (
  doc: SourceDocument,
): ReadonlyArray<{ readonly css: string; readonly line: number }> => [
  ...doc.styleBlocks,
  ...doc.samples.flatMap((sample) => allStyleBlocks(sample.document)),
];

// Runtime-internal owners allowed to call the low-level platform primitives directly.
const ALLOW_FOCUS = new Set([
  // The one placement.
  "browser/runtime/dom/focus.ts",
  // The text field's own `focus()`, which the placement calls, hands on to the
  // editor its shadow tree holds.
  "browser/runtime/annotations/composing/text-field.ts",
  // The shared CodeMirror adapter places its own native editor.
  "browser/runtime/annotations/editor-view.ts",
]);
const ALLOW_REVEAL = new Set([
  // Asks for the browser's own reveal only to pan the window to what an on-screen keyboard
  // covers at the page's end. A framed page's window is never covered, so nothing moves
  // the page around it.
  "browser/runtime/readings/landing-scroll.ts",
]);
const ALLOW_SCROLL_ASSIGN = new Set([
  // A carried node's offsets, kept in a record under their own names until its
  // replacement takes them.
  "browser/runtime/records/form-preservation.ts",
]);
// Example widgets whose page-wide key listener is no shortcut, so `withKeys`, whose keys
// report only where the user stands, can't carry it.
const ALLOW_PAGE_KEYS = new Set([
  // Escape lets go of a pointer drag wherever focus is, and ends the press the drawing's
  // mount holds, so moving on doesn't pick the drag back up.
  "examples/seating.page/widgets/lf-seating.js",
  // While the letters' modal is open, letter keys and Undo stop before the page beneath
  // hears them, even where a press left focus nowhere.
  "examples/rehearsal.page/widgets/lf-rehearsal.js",
]);
const ALLOW_RENDERING_GLOBALS = new Set([
  // Owns the frame-pass scheduler and size observer wrappers.
  "browser/runtime/shared/frame-pass.ts",
  // Counts pending rendering callbacks for Leaf's settled reading.
  "browser/runtime/base/rendering.ts",
  // Prepaint runs before the module graph, so it cannot call the scheduler.
  "browser/runtime/prepaint.ts",
]);
const isBrowserTs = (rel: string): boolean =>
  isShippedAssetPath(rel) ||
  /^(?:tests\/in_page|dev\/in_page|tests\/fixtures\/widgets)\//.test(rel);
const BROWSER_PAGE_SIDE_ENTRIES = [
  "base.css",
  "shadow.css",
  "styles/markup.css",
  "layouts.css",
  "state.css",
];

/** Every tracked or unignored file in the repo (skips generated gitignored outputs). */
const authoredFiles = (root: string) =>
  runChecked("git", ["ls-files", "--cached", "--others", "--exclude-standard", "-z"], {
    cwd: root,
  }).pipe(
    Effect.map((out) => {
      const files: Array<string> = [];
      for (const raw of out.split("\0")) {
        if (!raw) continue;
        const full = path.join(root, raw);
        if (isFile(full)) files.push(full);
      }
      return files.sort();
    }),
  );

/** Leaf's own sheets that style the page, by repository path. */
const readBrowserPageSide = (root: string): ReadonlySet<string> => {
  const browserRoot = path.join(root, "browser");
  if (!isDir(browserRoot)) {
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

export const lintRepoFiles = Effect.fn("lint.lintRepoFiles")(function* (
  root: string,
  rawPaths: ReadonlyArray<string>,
) {
  const browserPageSide = readBrowserPageSide(root);
  const defaults = yield* readShippedBrowserFacts().pipe(Effect.mapError(asUserError));
  const pkgContexts = new Map<string, PackageLintContext>();
  const pkgCtx = (dir: string) =>
    Effect.gen(function* () {
      let ctx = pkgContexts.get(dir);
      if (ctx === undefined) {
        const pkg = yield* readPackageBytes(path.join(root, dir)).pipe(
          Effect.mapError(asUserError),
        );
        ctx = packageLintContext(pkg, defaults);
        pkgContexts.set(dir, ctx);
      }
      return ctx;
    });

  let targets: Array<string>;
  if (rawPaths.length === 0) {
    targets = (yield* authoredFiles(root)).filter((p) =>
      /\.(css|js|mjs|ts|html)$/.test(p),
    );
  } else {
    const seen = new Set<string>();
    targets = [];
    for (const raw of rawPaths) {
      const full = path.resolve(root, raw);
      if (!isFile(full)) continue;
      const rel = toPosix(path.relative(root, full));
      if (rel.startsWith("../")) continue;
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
          ...lintCss(
            css,
            rel,
            packageCssOptions(pkgRel, yield* pkgCtx(`packages/${pkgName}`)),
          ),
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
      for (const block of allStyleBlocks(parseSourceDocument(html))) {
        const prefixLines = block.line - 1;
        const blockFindings = lintCss(block.css, rel, {
          isPackage: false,
          onlyRules: new Set(["css-responsive-query", "css-no-defined-pseudo"]),
          layoutClasses: defaults.layoutClasses,
        });
        for (const f of blockFindings) {
          const line =
            typeof f.values["line"] === "number"
              ? f.values["line"] + prefixLines
              : block.line;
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
    } else if (ext === ".js" || ext === ".mjs" || ext === ".ts") {
      if (parts.includes("vendor")) continue;
      if (ext === ".ts" && !isBrowserTs(rel)) continue;
      const raw = readFileSync(full, "utf8");
      const js = ext === ".ts" ? stripTypeScript(raw) : raw;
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
        const pkgRel = parts.slice(2).join("/").replace(/\.ts$/, ".js");
        findings.push(
          ...lintJs(
            js,
            rel,
            packageJsOptions(pkgRel, yield* pkgCtx(`packages/${pkgName}`)),
          ),
        );
      } else if (rel.includes(".page/widgets/") && rel.startsWith("examples/")) {
        const pageDir = rel.slice(0, rel.indexOf("/widgets/"));
        const pageRel = rel.slice(pageDir.length + 1).replace(/\.ts$/, ".js");
        findings.push(
          ...lintJs(js, rel, {
            ...packageJsOptions(pageRel, yield* pkgCtx(pageDir)),
            allowPageKeys: ALLOW_PAGE_KEYS.has(rel),
          }),
        );
      } else if (rel.startsWith("examples/")) {
        // A page script places focus, reveals and schedules frames as a widget does.
        findings.push(
          ...lintJs(js, rel, {
            onlyRules: new Set([
              "js-children-spread",
              "js-placement",
              "js-rendering-global",
            ]),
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
});

export default Command.make(
  "lint",
  { paths: Argument.Path("paths").pipe(Argument.variadic()) },
  Effect.fn(function* ({ paths }) {
    const findings = yield* lintRepoFiles(
      REPO_ROOT,
      paths.map((raw) => path.resolve(raw)),
    );
    for (const { code, text } of findings) yield* Console.error(`[${code}] ${text}`);
    if (findings.length > 0) process.exitCode = 1;
  }),
).pipe(
  Command.withDescription(
    "Check repository CSS, JS, browser/package TS (stripped in memory), and authored HTML style blocks.",
  ),
);
