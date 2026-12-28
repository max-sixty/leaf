/**
 * Run Leaf's canonical CSS and JS linter across repository files.
 *
 * Bundled packages (`packages/*`) run through the exact same option builders that
 * `leaf package check` runs on external author packages (`server/source/package-lint.ts`).
 * Repository-only runtime allowlists, authored HTML `<style>` block checks, checks of the
 * suite's and the developer tools' own source, and the git file walk live here so installed `leaf` carries no dev-only machinery.
 */
import { readdirSync, readFileSync, statSync } from "node:fs";
import path from "node:path";
import { Console, Effect } from "effect";
import { Argument, Command } from "effect/cli";
import {
  type Directive,
  type Node,
  parseSync,
  type Span,
  type Statement,
  Visitor,
  visitorKeys,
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
const TS_TEST_FILE_RE = /\.(?:test|spec)\.ts$/;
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

const RUNTIME_GLOBALS = "browser/types/runtime-globals.ts";
// Playwright's calls that run a script, given as text or as a function, in the page.
const PAGE_SCRIPT_CALLS = new Set([
  "evaluate",
  "evaluateAll",
  "evaluateHandle",
  "waitForFunction",
  "addInitScript",
  "addScriptTag",
]);
const MODULE_FILE_RE = /\.m?js$/;

/**
 * What page code written as text names of the runtime: an import of a runtime module or a
 * render probe by its served path, or a name `runtime-globals.ts` declares, which is a
 * property Leaf hangs on a page's globals or elements (`lf…`) or an event it says.
 */
export const runtimeReach = (declarations: string): RegExp => {
  const properties = new Set<string>();
  const events = new Set<string>();
  new Visitor({
    TSInterfaceDeclaration({ id, body }) {
      const isEventMap = /^(?:Window|Document)EventMap$/.test(id.name);
      for (const member of body.body) {
        if (member.type !== "TSPropertySignature") continue;
        const { key } = member;
        if (key.type === "Identifier" && /^lf[A-Z]/.test(key.name)) {
          properties.add(key.name);
        } else if (isEventMap && key.type === "Literal") {
          events.add(String(key.value));
        }
      }
    },
  }).visit(parseSync(RUNTIME_GLOBALS, declarations).program);
  if (properties.size === 0 || events.size === 0) {
    throw new Error(`${RUNTIME_GLOBALS} declares no lf property or no event`);
  }
  return new RegExp(
    `(?:import\\s*\\(\\s*(?:new URL\\(\\s*)?["'\`]|(?:from|import)\\s*["'])/(?:runtime|probes)/` +
      `|\\.(?:${[...properties].join("|")})\\b` +
      `|["'\`](?:${[...events].join("|")})["'\`]`,
    "g",
  );
};

const runtimeReachFinding = (rel: string, line: number, name: string) =>
  ({
    code: "page-script-runtime-reach",
    severity: "error",
    at: rel,
    values: { line },
    text: `${rel}:${line}: page code names the runtime's ${name} where no type check reads it — put it in a typed module: tests/in_page/, dev/leaf_dev/in_page/ or tests/fixtures/widgets/`,
  }) satisfies SourceFinding;

/**
 * Page code a TypeScript module holds as text names nothing of the runtime's, since
 * nothing checks a name there: a rename passes every check, and the test then fails,
 * hangs or passes vacuously once it runs. A script given as a function is typed, so it
 * is left alone.
 *
 * Read are the scripts given to `PAGE_SCRIPT_CALLS` and the modules an object holds under
 * a `.js` name, as `serve`'s `files` does, through the names the module binds them to. A
 * page's own markup, a stand-in for a runtime module and a file a test writes for a
 * package it checks are authored content, which this leaves alone.
 */
export const lintPageScripts = (
  source: string,
  rel: string,
  reach: RegExp,
): Array<SourceFinding> => {
  const locate = buildLineIndex(source);
  const bound = new Map<string, Array<Node>>();
  const scripts: Array<Node> = [];
  new Visitor({
    VariableDeclarator({ id, init }) {
      if (id.type !== "Identifier" || init === null) return;
      bound.set(id.name, [...(bound.get(id.name) ?? []), init]);
    },
    CallExpression({ callee, arguments: [script] }) {
      if (
        script !== undefined &&
        callee.type === "MemberExpression" &&
        callee.property.type === "Identifier" &&
        PAGE_SCRIPT_CALLS.has(callee.property.name)
      ) {
        scripts.push(script);
      }
    },
    Property({ key, value }) {
      const name =
        key.type === "Literal"
          ? String(key.value)
          : key.type === "TemplateLiteral"
            ? key.quasis.at(-1)!.value.raw
            : "";
      if (MODULE_FILE_RE.test(name)) scripts.push(value);
    },
  }).visit(parseSync(rel, source).program);

  const findings = new Map<string, SourceFinding>();
  const seen = new Set<Node>();
  const read = (node: Node): void => {
    if (seen.has(node)) return;
    seen.add(node);
    switch (node.type) {
      case "ArrowFunctionExpression":
      case "FunctionExpression":
        return;
      case "Identifier":
        for (const value of bound.get(node.name) ?? []) read(value);
        return;
      case "Literal":
      case "TemplateLiteral": {
        const text =
          node.type === "Literal"
            ? String(node.value)
            : node.quasis.map(({ value }) => value.cooked ?? value.raw).join("\0");
        const line = locate(node.start).row;
        for (const [name] of text.matchAll(reach)) {
          findings.set(`${line} ${name}`, runtimeReachFinding(rel, line, name));
        }
      }
    }
    for (const key of visitorKeys[node.type] ?? []) {
      if (
        !("computed" in node && node.computed) &&
        ((node.type === "Property" && key === "key") ||
          (node.type === "MemberExpression" && key === "property"))
      ) {
        continue;
      }
      const child = (
        node as unknown as Record<string, Node | Array<Node | null> | null>
      )[key];
      for (const each of Array.isArray(child) ? child : [child]) if (each) read(each);
    }
  };
  for (const script of scripts) read(script);
  return [...findings.values()].sort(
    (a, b) => Number(a.values["line"]) - Number(b.values["line"]),
  );
};

/**
 * A page script written in JavaScript, such as a health watch, reads the runtime only
 * through one written in TypeScript (`tests/in_page/watch_runtime.ts`), and so does a
 * script a Python tool holds as text (`dev/leaf_dev/in_page/__init__.py`). The whole file
 * is read, less a JavaScript file's comments.
 */
export const lintUntypedPageCode = (
  source: string,
  rel: string,
  reach: RegExp,
): Array<SourceFinding> => {
  let code = source;
  if (rel.endsWith(".js")) {
    for (const { start, end } of parseSync(rel, source).comments) {
      const blank = source.slice(start, end).replace(/[^\n]/g, " ");
      code = code.slice(0, start) + blank + code.slice(end);
    }
  }
  const locate = buildLineIndex(code);
  return [...code.matchAll(reach)].map(({ 0: name, index }) =>
    runtimeReachFinding(rel, locate(index).row, name),
  );
};

const PAGE_SCRIPT_TS_FILE_RE = /^(?:tests\/e2e|dev\/ts)\/.*\.ts$/;
const UNTYPED_PAGE_CODE_RE =
  /^(?:(?:tests|dev\/leaf_dev)\/[^/]+\.js|dev\/leaf_dev\/.*\.py)$/;
const ALLOW_RUNTIME_REACH = new Set([
  // Reads the readiness the entry states, as `server/render/probes.ts` does in a typed
  // function.
  "dev/leaf_dev/render_probes.py",
]);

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
  const reach = runtimeReach(
    readFileSync(path.join(REPO_ROOT, RUNTIME_GLOBALS), "utf8"),
  );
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
      return (
        TS_TEST_FILE_RE.test(rel) ||
        PAGE_SCRIPT_TS_FILE_RE.test(rel) ||
        UNTYPED_PAGE_CODE_RE.test(rel)
      );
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

    if (UNTYPED_PAGE_CODE_RE.test(rel) && !ALLOW_RUNTIME_REACH.has(rel)) {
      findings.push(...lintUntypedPageCode(readFileSync(full, "utf8"), rel, reach));
    }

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
      const holdsPageScripts = PAGE_SCRIPT_TS_FILE_RE.test(rel);
      if (isTest || holdsPageScripts) {
        const ts = readFileSync(full, "utf8");
        if (isTest) findings.push(...lintNoSleepAssertions(ts, rel));
        if (isE2e) findings.push(...lintLiteralTimeouts(ts, rel));
        if (holdsPageScripts) findings.push(...lintPageScripts(ts, rel, reach));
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
