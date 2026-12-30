/** Names hand-written code spells out stay the ones the other runtime spells.
 *
 * Runtime modules read what they can from the kernel registry itself
 * (`runtime/state/kernel-facts.js`), but a stylesheet's selector, the inline prepaint, a
 * package's own module (`references/extending-leaf.md`), a render check's probe and
 * the markup the server writes can only spell a name out. Each test here holds those spellings to their other
 * side:
 *
 * - each `$marks` attribute is still spelled somewhere, and no source spells another
 *   `data-lf-` name formed from its fact's name, which is what a renamed attribute
 *   leaves behind;
 * - each `data-lf-` attribute the server writes into a page or reads off one is one the
 *   browser spells too, so renaming it on either side alone fails here. A name two
 *   browser sources read, such as the served script's `data-lf-layer`, still passes
 *   while one of them keeps it: the check knows names, not which reader needs one;
 * - each stylesheet selector on a page-wide allocation names a value `$authored`
 *   declares. The runtime's readers of those values are typed by the same table
 *   (`AuthoredAllocations`, build/browser/contract-types.mjs);
 * - the phrasing content a suggestion slot's block test spells out is
 *   `$passages.phrasing`, which the runtime reads;
 * - the boxes whose marks stand at a control's gap (`element-marks.css`) are the
 *   presses the runtime's gestures read (`PRESSES`, dom/control-selectors.js), and the
 *   pane bodies that keep their own size (`elements.css`) are what the runtime reads as
 *   drawing (`DRAWING_TAGS`, lib/shown-box.js). */
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { existsSync } from "node:fs";
import { readFile } from "node:fs/promises";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import {
  isFunctionNode,
  isSimpleBlockNode,
  isTokenNode,
  walk,
} from "@csstools/css-parser-algorithms";
import {
  TokenType,
  isTokenDelim,
  isTokenIdent,
  isTokenString,
} from "@csstools/css-tokenizer";
import { buildSync } from "esbuild";
import { parseSync, Visitor } from "oxc-parser";
import {
  cssNodes,
  isDelim,
  isIdent,
  isTokenType,
  meaningfulValues,
  parseCssBlockContents,
  parseStylesheet,
  serializeComponentValues,
  tokenizeCss,
} from "../server/source/css.ts";

const root = fileURLToPath(new URL("../", import.meta.url));
// The `data-lf-` names the server writes only for itself: the inlined annotation
// sheet is named for the suite to find, and a static export's CSS reads what a script
// would have shown it from the marks its drawing writes (`static-export.js`).
const SERVER_ONLY = new Set([
  "data-lf-annotation-theme",
  "data-lf-defined",
  "data-lf-highlight",
]);

const registry = JSON.parse(
  await readFile(
    new URL("browser/runtime/kernel-registry.json", `file://${root}`),
    "utf8",
  ),
);

const tracked = (...patterns) =>
  execFileSync("git", ["ls-files", ...patterns], { cwd: root, encoding: "utf8" })
    .split("\n")
    .filter(
      (file) => file && !file.includes("/vendor/") && existsSync(`${root}${file}`),
    );
const server = tracked("server/*.ts", "server/*.js").filter(
  (file) => !file.endsWith(".test.ts"),
);
const browser = tracked(
  "browser/*.css",
  "browser/*.js",
  "browser/*.ts",
  "packages/*.css",
  "packages/*.js",
  "packages/*.ts",
).filter((file) => !file.startsWith("browser/types/") && !file.includes("/scripts/"));

// Each `data-lf-` name the files spell, as markup or a selector writes it or as an
// element's `dataset` reads it, with the files that spell it.
async function spelledNames(files) {
  const spelled = new Map();
  const add = (name, file) => spelled.set(name, [...(spelled.get(name) ?? []), file]);
  for (const file of files) {
    const text = await readFile(`${root}${file}`, "utf8");
    for (const [name] of text.matchAll(/data-lf-[a-z0-9]+(?:-[a-z0-9]+)*/g))
      add(name, file);
    for (const [, key] of text.matchAll(/\bdataset\??\.(lf[A-Z][A-Za-z0-9]*)/g))
      add(
        `data-${key.replace(/[A-Z]/g, (letter) => `-${letter.toLowerCase()}`)}`,
        file,
      );
  }
  return spelled;
}

test("hand-written sources spell each mark as `$marks` paints it", async () => {
  const { description: _, ...marks } = registry.$marks;
  const spelled = await spelledNames([...server, ...browser]);
  for (const [key, { attribute }] of Object.entries(marks)) {
    assert.ok(
      spelled.has(attribute),
      `no stylesheet or module spells ${key}'s ${attribute}`,
    );
    const stale = `data-lf-${key}`;
    if (stale !== attribute)
      assert.ok(
        !spelled.has(stale),
        `${spelled.get(stale)} spell ${stale}, but $marks paints ${key} as ${attribute}`,
      );
  }
});

test("the browser spells each `data-lf-` attribute the server spells", async () => {
  const browserNames = await spelledNames(browser);
  const unread = [...(await spelledNames(server))].filter(
    ([name]) => !browserNames.has(name) && !SERVER_ONLY.has(name),
  );
  assert.deepEqual(
    unread.map(([name, files]) => `${name} (${[...new Set(files)].join(", ")})`),
    [],
    "no browser source spells these",
  );
  for (const name of SERVER_ONLY)
    assert.ok(!browserNames.has(name), `the browser reads ${name}; drop it here`);
});

function splitOnComma(cvs) {
  const groups = [[]];
  for (const cv of cvs) {
    if (isTokenType(cv, TokenType.Comma)) groups.push([]);
    else groups.at(-1).push(cv);
  }
  return groups;
}

const normalizeCvs = (cvs) => serializeComponentValues(cvs).replace(/\s+/g, " ").trim();

const qualifiedRules = (css) =>
  [...cssNodes(parseStylesheet(css))]
    .filter((node) => node.type === "qualified-rule")
    .map((rule) => ({
      prelude: rule.prelude,
      declarations: parseCssBlockContents(rule.content)
        .filter((item) => item.type === "declaration")
        .map((decl) => ({ name: decl.name, value: normalizeCvs(decl.value) })),
    }));

function readConstInit(filePath, source, varName) {
  const { program, errors } = parseSync(filePath, source, { sourceType: "module" });
  if (errors.length > 0) throw new Error(`${filePath}: ${errors[0].message}`);
  let found = null;
  new Visitor({
    VariableDeclarator(node) {
      if (node.id.type === "Identifier" && node.id.name === varName && node.init) {
        found = node.init;
      }
    },
  }).visit(program);
  while (
    found?.type === "TSAsExpression" ||
    found?.type === "TSSatisfiesExpression" ||
    found?.type === "ParenthesizedExpression"
  ) {
    found = found.expression;
  }
  return found;
}

function readStringArrayConst(filePath, source, varName) {
  const init = readConstInit(filePath, source, varName);
  assert.ok(init?.type === "ArrayExpression", `${filePath} no longer lists ${varName}`);
  return init.elements.map((el) => {
    assert.ok(
      el?.type === "Literal" && typeof el.value === "string",
      `${filePath} ${varName} holds a non-string element`,
    );
    return el.value;
  });
}

test("a suggestion slot's phrasing content is the kernel's", async () => {
  const sheet = await readFile(`${root}browser/elements.css`, "utf8");
  const notLists = [];
  for (const rule of qualifiedRules(sheet)) {
    walk([...rule.prelude], ({ node: cv }) => {
      if (!isFunctionNode(cv) || cv.getName().toLowerCase() !== "not") return;
      const items = splitOnComma(cv.value).map(meaningfulValues);
      const hasInlineMarker = items.some(
        (item) =>
          item.length === 2 &&
          isTokenType(item[0], TokenType.Colon) &&
          isFunctionNode(item[1]) &&
          item[1].getName().toLowerCase() === "where" &&
          normalizeCvs(item[1].value) === "[data-lf-inline]",
      );
      if (!hasInlineMarker) return;
      notLists.push(
        items.flatMap((item) =>
          item.length === 1 && isIdent(item[0]) ? [item[0].value[4].value] : [],
        ),
      );
    });
  }
  assert.ok(
    notLists.length > 0,
    "elements.css no longer asks whether a slot holds block content",
  );
  for (const spelled of notLists) {
    assert.deepEqual(spelled, registry.$passages.phrasing);
  }
});

// A selector as both runtimes compare it: one quote style, no spaces.
const selectorKey = (selector) => selector.replaceAll("'", '"').replaceAll(" ", "");

test("the boxes whose marks stand at a control's gap are the runtime's presses", async () => {
  const { outputFiles } = buildSync({
    entryPoints: [`${root}browser/runtime/dom/control-selectors.ts`],
    bundle: true,
    write: false,
    format: "esm",
  });
  const { PRESSES } = await import(
    `data:text/javascript;base64,${Buffer.from(outputFiles[0].contents).toString("base64")}`
  );
  const sheet = await readFile(
    `${root}browser/styles/components/element-marks.css`,
    "utf8",
  );
  const gapRule = qualifiedRules(sheet).find((rule) =>
    rule.declarations.some(
      (decl) =>
        decl.name === "--lf-band-gap" &&
        decl.value ===
          "var(--lf-flush-at, var(--lf-ring-at, var(--lf-focus-ring-gap)))",
    ),
  );
  assert.ok(gapRule, "element-marks.css no longer lists the boxes at a control's gap");
  const spelled = splitOnComma(gapRule.prelude).map((sel) => {
    const parts = meaningfulValues(sel);
    assert.ok(
      parts.length === 2 &&
        isTokenType(parts[0], TokenType.Colon) &&
        isFunctionNode(parts[1]) &&
        parts[1].getName().toLowerCase() === "where",
      `unexpected selector in control-gap rule: ${normalizeCvs(sel)}`,
    );
    return normalizeCvs(parts[1].value);
  });
  assert.deepEqual(
    spelled.map(selectorKey).sort(),
    PRESSES.split(",").map(selectorKey).sort(),
  );
});

test("the pane bodies that keep their own size are the runtime's drawings", async () => {
  // Read from the source, since the module measures boxes as it loads.
  const module = await readFile(`${root}browser/runtime/lib/shown-box.ts`, "utf8");
  const drawingTags = readStringArrayConst(
    "browser/runtime/lib/shown-box.ts",
    module,
    "DRAWING_TAGS",
  );
  const sheet = await readFile(`${root}browser/elements.css`, "utf8");
  const paneRule = qualifiedRules(sheet).find((rule) =>
    rule.declarations.some(
      (decl) => decl.name === "container-type" && decl.value === "revert-layer",
    ),
  );
  assert.ok(
    paneRule,
    "elements.css no longer lists the pane bodies that keep their size",
  );
  let spelled = null;
  walk([...paneRule.prelude], ({ node: cv }) => {
    if (isFunctionNode(cv) && cv.getName().toLowerCase() === "is") {
      spelled = splitOnComma(cv.value)
        .map(meaningfulValues)
        .flatMap((item) =>
          item.length === 1 && isIdent(item[0]) ? [item[0].value[4].value] : [],
        );
    }
  });
  assert.ok(
    spelled,
    "elements.css no longer lists the pane bodies that keep their size",
  );
  assert.deepEqual(spelled, drawingTags);
});

test("focusBox mirrors build/styles.mjs PAGE_CONTROL for native choice labels", async () => {
  const styles = await readFile(`${root}build/styles.mjs`, "utf8");
  const focusBoxSource = await readFile(
    `${root}browser/runtime/dom/focus-box.ts`,
    "utf8",
  );
  const controlInit = readConstInit("build/styles.mjs", styles, "PAGE_CONTROL");
  assert.ok(
    controlInit?.type === "Literal" && typeof controlInit.value === "string",
    "build/styles.mjs no longer declares PAGE_CONTROL",
  );
  const parts = readStringArrayConst(
    "browser/runtime/dom/focus-box.ts",
    focusBoxSource,
    "PAGE_CONTROL_EXCLUDED",
  );
  assert.equal(`:not(${parts.join(", ")})`, controlInit.value);
});

const ATTR_MATCHER_PREFIXES = new Set(["~", "|", "^", "$", "*"]);

test("stylesheets select only the allocation values `$authored` declares", async () => {
  const { allocations } = registry.$authored;
  const sheets = browser.filter((file) => file.endsWith(".css"));
  const selected = [];
  for (const file of sheets) {
    const text = await readFile(`${root}${file}`, "utf8");
    walk(tokenizeCss(text).cvs, ({ node: cv }) => {
      if (!isSimpleBlockNode(cv) || cv.startToken[0] !== TokenType.OpenSquare) return;
      const parts = meaningfulValues(cv.value);
      if (parts.length < 3 || !isIdent(parts[0])) return;
      const attr = parts[0].value[4].value;
      if (!Object.hasOwn(allocations, attr)) return;
      let valIdx = -1;
      if (isDelim(parts[1], "=")) valIdx = 2;
      else if (
        parts.length >= 4 &&
        isTokenNode(parts[1]) &&
        isTokenDelim(parts[1].value) &&
        ATTR_MATCHER_PREFIXES.has(parts[1].value[4].value) &&
        isDelim(parts[2], "=")
      ) {
        valIdx = 3;
      }
      if (valIdx === -1) return;
      const valTok = parts[valIdx];
      if (
        !isTokenNode(valTok) ||
        (!isTokenString(valTok.value) && !isTokenIdent(valTok.value))
      ) {
        return;
      }
      const value = valTok.value[4].value;
      selected.push(attr);
      assert.ok(
        allocations[attr].includes(value),
        `${file} selects ${attr}="${value}", which $authored doesn't declare`,
      );
    });
  }
  assert.ok(selected.length, "no stylesheet selects a page-wide allocation");
});
