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
import {
  type Directive,
  parseSync,
  type Span,
  type Statement,
  Visitor,
} from "oxc-parser";
import { ensureTypescriptOutputs } from "../../../build/typescript.mjs";
import { readShippedBrowserFacts } from "../../../server/pages/packages.ts";
import { analyzeCss, buildLineIndex } from "../../../server/source/css.ts";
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
const E2E_TS_FILE_RE = /^tests\/e2e\/.*\.ts$/;
const SLEEP_RE =
  /^(?:await|yield\*)\s+(?:\w+\.withLive\(\s*)?(?:\w+\.)*(?:sleep|waitForTimeout)\(/;
const ASSERTION_RE = /^(?:(?:await|yield\*)\s+)?(?:expect|assert)\b/;
const LITERAL_TIMEOUT_RE = /^[\d_.\s()+\-*/]*[1-9][\d_.\s()+\-*/]*$/;
const TIMEOUT_KEYS = new Set(["timeout", "timeoutMs"]);
const DEADLINE_FIRST_METHODS = new Set([
  "setDefaultTimeout",
  "setDefaultNavigationTimeout",
]);

// Temporary exception for the single in-flight line fixed in PR #12135 (remove once #12135 merges).
const IN_FLIGHT_TIMEOUT_FILE = "tests/e2e/browser/chrome-contracts.spec.ts";
const IN_FLIGHT_TIMEOUT_CALL =
  'expect(page.locator(".lf-writing-beacon")).toBeHidden({ timeout: 1000 })';

/**
 * No assertion or returned value follows a sleep, past assignments, in the same block,
 * as `test_no_assertion_rests_on_a_sleep` holds the Python tests (`tests/AGENTS.md`,
 * "Absences").
 */
export const lintNoSleepAssertions = (
  source: string,
  rel: string,
): Array<SourceFinding> => {
  const findings: Array<SourceFinding> = [];
  const locate = buildLineIndex(source);
  const words = (node: Span): string => source.slice(node.start, node.end);
  const check = (block: ReadonlyArray<Directive | Statement>): void => {
    for (const [index, sleep] of block.entries()) {
      if (!SLEEP_RE.test(words(sleep))) continue;
      const next = block
        .slice(index + 1)
        .find(
          (node) =>
            node.type !== "VariableDeclaration" &&
            !(
              node.type === "ExpressionStatement" &&
              node.expression.type === "AssignmentExpression"
            ),
        );
      const rests =
        next?.type === "ReturnStatement"
          ? next.argument !== null
          : next !== undefined && ASSERTION_RE.test(words(next));
      if (!rests) continue;
      const line = locate(sleep.start).row;
      findings.push({
        code: "test-no-sleep-assertion",
        severity: "error",
        at: rel,
        values: { line },
        text: `${rel}:${line}: an assertion rests on ${words(sleep)} Wait for the operation's completion or a later ordered event`,
      });
    }
  };
  new Visitor({
    Program: ({ body }) => check(body),
    BlockStatement: ({ body }) => check(body),
  }).visit(parseSync(rel, source).program);
  findings.sort((a, b) => Number(a.values["line"]) - Number(b.values["line"]));
  return findings;
};

/**
 * No E2E test or harness helper spells a nonzero literal timeout/deadline, as
 * `test_a_wait_takes_the_suites_deadline` holds Python tests (`tests/AGENTS.md`,
 * "Results do not depend on execution speed"). Zero asks without waiting; named
 * suite constants (`SERVED_TIMEOUT_MS`, `HANDOVER_DEADLINE_MS`) bound hangs.
 */
export const lintLiteralTimeouts = (
  source: string,
  rel: string,
): Array<SourceFinding> => {
  const findings: Array<SourceFinding> = [];
  const locate = buildLineIndex(source);
  const words = (node: Span): string => source.slice(node.start, node.end);
  const isLiteral = (node: Span): boolean => LITERAL_TIMEOUT_RE.test(words(node));
  const record = (node: Span): void => {
    const line = locate(node.start).row;
    findings.push({
      code: "test-literal-timeout",
      severity: "error",
      at: rel,
      values: { line },
      text: `${rel}:${line}: literal timeout ${words(node)} — use SERVED_TIMEOUT_MS, HANDOVER_DEADLINE_MS, or 0`,
    });
  };

  new Visitor({
    CallExpression(node) {
      if (rel === IN_FLIGHT_TIMEOUT_FILE && words(node) === IN_FLIGHT_TIMEOUT_CALL) {
        return;
      }
      const callee =
        node.callee.type === "ChainExpression" ? node.callee.expression : node.callee;
      const firstArg = node.arguments[0];
      if (
        callee.type === "MemberExpression" &&
        !callee.computed &&
        firstArg !== undefined &&
        firstArg.type !== "SpreadElement" &&
        isLiteral(firstArg)
      ) {
        const method = words(callee.property);
        if (
          DEADLINE_FIRST_METHODS.has(method) ||
          (words(callee.object) === "test" && method === "setTimeout")
        ) {
          record(node);
          return;
        }
      }
      for (const arg of node.arguments) {
        if (arg.type !== "ObjectExpression") continue;
        for (const prop of arg.properties) {
          if (prop.type !== "Property" || prop.computed) continue;
          const key =
            prop.key.type === "Identifier"
              ? prop.key.name
              : prop.key.type === "Literal" && typeof prop.key.value === "string"
                ? prop.key.value
                : null;
          if (key !== null && TIMEOUT_KEYS.has(key) && isLiteral(prop.value)) {
            record(prop);
          }
        }
      }
    },
    AssignmentPattern(node) {
      if (
        node.left.type === "Identifier" &&
        TIMEOUT_KEYS.has(node.left.name) &&
        isLiteral(node.right)
      ) {
        record(node);
      }
    },
  }).visit(parseSync(rel, source).program);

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
      const rel = toPosix(path.relative(root, p));
      return TS_TEST_FILE_RE.test(rel) || E2E_TS_FILE_RE.test(rel);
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
    } else if (ext === ".ts") {
      const isTest = TS_TEST_FILE_RE.test(rel);
      const isE2e = E2E_TS_FILE_RE.test(rel);
      if (isTest || isE2e) {
        const ts = readFileSync(full, "utf8");
        if (isTest) findings.push(...lintNoSleepAssertions(ts, rel));
        if (isE2e) findings.push(...lintLiteralTimeouts(ts, rel));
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
