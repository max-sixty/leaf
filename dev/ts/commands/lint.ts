/**
 * Run Leaf's canonical CSS and JS linter across repository files.
 *
 * Bundled packages (`packages/*`) run through the exact same option builders that
 * `leaf package check` runs on external author packages (`server/source/package-lint.ts`).
 * Repository-only runtime allowlists, authored HTML `<style>` block checks, and the git
 * file walk live here so installed `leaf` carries no dev-only machinery.
 */
import { readdirSync, readFileSync, statSync } from "node:fs";
import path from "node:path";
import { Console, Effect } from "effect";
import { Argument, Command } from "effect/cli";
import { parseSync } from "oxc-parser";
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
import { asUserError, tryAsync } from "../lib/cli.ts";
import { runChecked } from "../lib/process.ts";
import { REPO_ROOT } from "../lib/repo.ts";

const STYLE_TAG_RE = /<style[^>]*>([\s\S]*?)<\/style>/gi;
const TS_TEST_FILE_RE = /^(?:server|worker\/server|tests\/e2e)\/.*\.(?:test|spec)\.ts$/;
const SLEEP_CALL_NAMES = new Set(["sleep", "waitForTimeout"]);
const SLEEP_WRAPPER_NAMES = new Set(["withLive", "runPromise", "runSync"]);

interface AstNode {
  readonly type: string;
  readonly start?: number;
  readonly end?: number;
  readonly [key: string]: unknown;
}

const isAstNode = (value: unknown): value is AstNode =>
  typeof value === "object" &&
  value !== null &&
  typeof (value as { readonly type?: unknown }).type === "string";

const unwrapExpr = (node: unknown): AstNode | null => {
  let cur: unknown = node;
  while (isAstNode(cur)) {
    if (
      cur.type === "AwaitExpression" ||
      cur.type === "YieldExpression" ||
      cur.type === "ParenthesizedExpression" ||
      cur.type === "ChainExpression" ||
      cur.type === "TSAsExpression" ||
      cur.type === "TSNonNullExpression" ||
      cur.type === "TSSatisfiesExpression"
    ) {
      cur = cur["argument"] ?? cur["expression"];
      continue;
    }
    return cur;
  }
  return null;
};

const isSleepExpr = (node: unknown): boolean => {
  const expr = unwrapExpr(node);
  if (expr === null || expr.type !== "CallExpression") return false;
  const callee = unwrapExpr(expr["callee"]);
  if (callee === null) return false;
  const args = Array.isArray(expr["arguments"]) ? expr["arguments"] : [];
  if (callee.type === "Identifier") {
    const name = String(callee["name"]);
    if (SLEEP_CALL_NAMES.has(name)) return true;
    if (name === "pipe" && args.length > 0) return isSleepExpr(args[0]);
    return false;
  }
  if (
    callee.type === "MemberExpression" &&
    !callee["computed"] &&
    isAstNode(callee["property"]) &&
    callee["property"].type === "Identifier"
  ) {
    const prop = String(callee["property"]["name"]);
    if (SLEEP_CALL_NAMES.has(prop)) return true;
    if (prop === "pipe") {
      return isSleepExpr(callee["object"]) || (args.length > 0 && isSleepExpr(args[0]));
    }
    if (SLEEP_WRAPPER_NAMES.has(prop) && args.length === 1) {
      return isSleepExpr(args[0]);
    }
  }
  return false;
};

const isSleepStmt = (stmt: AstNode): boolean =>
  stmt.type === "ExpressionStatement" && isSleepExpr(stmt["expression"]);

const isAssignmentStmt = (stmt: AstNode): boolean =>
  stmt.type === "VariableDeclaration" ||
  (stmt.type === "ExpressionStatement" &&
    unwrapExpr(stmt["expression"])?.type === "AssignmentExpression");

const rootCallIdent = (node: unknown): string | null => {
  let cur = unwrapExpr(node);
  while (cur !== null) {
    if (cur.type === "CallExpression") {
      cur = unwrapExpr(cur["callee"]);
    } else if (cur.type === "MemberExpression") {
      cur = unwrapExpr(cur["object"]);
    } else if (cur.type === "Identifier") {
      return String(cur["name"]);
    } else {
      return null;
    }
  }
  return null;
};

const isAssertStmt = (stmt: AstNode): boolean => {
  if (stmt.type === "ReturnStatement") return stmt["argument"] != null;
  if (stmt.type !== "ExpressionStatement") return false;
  const expr = unwrapExpr(stmt["expression"]);
  if (expr === null || expr.type !== "CallExpression") return false;
  const root = rootCallIdent(expr);
  return root === "expect" || root === "assert";
};

const lineAt = (source: string, offset: number): number => {
  let line = 1;
  const limit = Math.min(offset, source.length);
  for (let i = 0; i < limit; i++) {
    if (source.charCodeAt(i) === 0x0a) line++;
  }
  return line;
};

/**
 * Check that no assertion (`expect`, `assert`, or non-empty `return`) immediately
 * follows a sleep (`Effect.sleep`, `Bun.sleep`, `waitForTimeout`, etc.) past
 * assignments in the same block — matching `test_no_assertion_rests_on_a_sleep`
 * (`tests/AGENTS.md`, "Absences").
 */
export const lintNoSleepAssertions = (
  source: string,
  rel: string,
): Array<SourceFinding> => {
  const parsed = parseSync(rel, source, { sourceType: "module" });
  const findings: Array<SourceFinding> = [];

  const checkBlock = (stmts: ReadonlyArray<unknown>): void => {
    for (let i = 0; i < stmts.length; i++) {
      const stmt = stmts[i];
      if (!isAstNode(stmt) || !isSleepStmt(stmt)) continue;
      let next: AstNode | undefined;
      for (let j = i + 1; j < stmts.length; j++) {
        const candidate = stmts[j];
        if (isAstNode(candidate) && !isAssignmentStmt(candidate)) {
          next = candidate;
          break;
        }
      }
      if (next !== undefined && isAssertStmt(next)) {
        const line = lineAt(source, stmt.start ?? 0);
        const sleepSnippet = source
          .slice(stmt.start ?? 0, stmt.end ?? 0)
          .split("\n", 1)[0]!
          .trim()
          .slice(0, 80);
        const afterSnippet = source
          .slice(next.start ?? 0, next.end ?? 0)
          .split("\n", 1)[0]!
          .trim()
          .slice(0, 80);
        findings.push({
          code: "test-no-sleep-assertion",
          severity: "error",
          at: rel,
          values: { line },
          text: `${rel}:${line}: assertion rests on sleep (${sleepSnippet}, then ${afterSnippet}); synchronize on the operation's completion or a later ordered event`,
        });
      }
    }
  };

  const walk = (node: unknown): void => {
    if (!isAstNode(node)) return;
    if (
      (node.type === "Program" || node.type === "BlockStatement") &&
      Array.isArray(node["body"])
    ) {
      checkBlock(node["body"]);
    } else if (node.type === "SwitchCase" && Array.isArray(node["consequent"])) {
      checkBlock(node["consequent"]);
    }
    for (const [key, value] of Object.entries(node)) {
      if (key === "type" || key === "start" || key === "end") continue;
      if (Array.isArray(value)) {
        for (const item of value) walk(item);
      } else if (isAstNode(value)) {
        walk(value);
      }
    }
  };

  walk(parsed.program);
  findings.sort((a, b) => Number(a.values["line"]) - Number(b.values["line"]));
  return findings;
};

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

export const lintRepoFiles = Effect.fn("lint.lintRepoFiles")(function* (
  root: string,
  rawPaths: ReadonlyArray<string>,
) {
  const browserPageSide = readBrowserPageSide(root);
  const defaults = yield* readShippedBrowserFacts().pipe(Effect.mapError(asUserError));
  const pkgContexts = new Map<string, PackageLintContext>();
  const pkgCtx = (name: string) =>
    Effect.gen(function* () {
      let ctx = pkgContexts.get(name);
      if (ctx === undefined) {
        const pkg = yield* readPackageBytes(path.join(root, "packages", name)).pipe(
          Effect.mapError(asUserError),
        );
        ctx = packageLintContext(pkg, defaults);
        pkgContexts.set(name, ctx);
      }
      return ctx;
    });

  let targets: Array<string>;
  if (rawPaths.length === 0) {
    targets = (yield* authoredFiles(root)).filter((p) => {
      if (/\.(css|js|mjs|html)$/.test(p)) return true;
      return TS_TEST_FILE_RE.test(toPosix(path.relative(root, p)));
    });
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
          ...lintCss(css, rel, packageCssOptions(pkgRel, yield* pkgCtx(pkgName))),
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
    } else if (ext === ".ts" && TS_TEST_FILE_RE.test(rel)) {
      findings.push(...lintNoSleepAssertions(readFileSync(full, "utf8"), rel));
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
          ...lintJs(js, rel, packageJsOptions(pkgRel, yield* pkgCtx(pkgName))),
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
});

export default Command.make(
  "lint",
  { paths: Argument.Path("paths").pipe(Argument.variadic()) },
  Effect.fn(function* ({ paths }) {
    yield* tryAsync(() => ensureTypescriptOutputs(REPO_ROOT));
    const findings = yield* lintRepoFiles(
      REPO_ROOT,
      paths.map((raw) => path.resolve(raw)),
    );
    for (const { code, text } of findings) yield* Console.error(`[${code}] ${text}`);
    if (findings.length > 0) process.exitCode = 1;
  }),
).pipe(
  Command.withDescription(
    "Check repository CSS, JS, TS (via compiled JS), and authored HTML style blocks.",
  ),
);
