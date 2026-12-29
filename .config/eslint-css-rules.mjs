/* Static Leaf-internal CSS design-system, reduced-motion ownership, and kernel boundary
 * rules enforced by ESLint (`@eslint/css`).
 *
 * Shared CSS convention and selector-cost rules (responsive queries, hover media,
 * stacking, `:has()` guards, selector keys, shadow scoping, layout isolation) live once
 * in `server/source/css-lint.ts` so bundled and author packages pass the exact same
 * gate (`leaf package check`, `leaf-dev lint`). */

import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import {
  isFunctionNode,
  isSimpleBlockNode,
  isTokenNode,
  isWhitespaceNode,
  parseCommaSeparatedListOfComponentValues,
  parseListOfComponentValues,
} from "@csstools/css-parser-algorithms";
import { TokenType, tokenize } from "@csstools/css-tokenizer";

const REPO_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const ASSETS_DIR = path.join(REPO_ROOT, "browser");
const PACKAGES_DIR = path.join(REPO_ROOT, "packages");

const relPosix = (filename) =>
  path.relative(REPO_ROOT, filename).split(path.sep).join("/");

// --- Shared @eslint/css language options ---
// `@eslint/css-tree` forwards `{ allowNestedRules }` on `@media` blocks but omits it on
// `@container`, `@supports`, `@scope` and `@starting-style`, and rejects CSS Values 5
// typed `attr(data-x type(<number>))`. Extending those two points lets strict parsing
// cover every shipped stylesheet with zero parse errors and zero `Raw` rule fallbacks.
export const cssLanguageOptions = {
  customSyntax: {
    atrule: {
      container: {
        parse: {
          prelude() {
            const children = this.createList();
            if (this.tokenType === 1 && this.lookupTypeNonSC(1) !== 21) {
              children.push(this.Identifier());
              this.skipSC();
            }
            children.push(this.Condition("container"));
            return children;
          },
          block(isStyleBlock = false, { allowNestedRules = false } = {}) {
            return this.Block(isStyleBlock, { allowNestedRules });
          },
        },
      },
      supports: {
        parse: {
          prelude() {
            return this.createSingleNodeList(this.Condition("supports"));
          },
          block(isStyleBlock = false, { allowNestedRules = false } = {}) {
            return this.Block(isStyleBlock, { allowNestedRules });
          },
        },
      },
      scope: {
        parse: {
          prelude() {
            return this.createSingleNodeList(this.Scope());
          },
          block(isStyleBlock = false, { allowNestedRules = false } = {}) {
            return this.Block(isStyleBlock, { allowNestedRules });
          },
        },
      },
      "starting-style": {
        parse: {
          prelude: null,
          block(isStyleBlock = false, { allowNestedRules = false } = {}) {
            return this.Block(isStyleBlock, { allowNestedRules });
          },
        },
      },
    },
    scope: {
      Value: {
        type() {
          return this.createSingleNodeList(this.Raw(null, false));
        },
      },
    },
  },
};

// --- CSS Syntax Level 3 token and component-value helpers (`@csstools`) ---

function tokenizeNoComments(css) {
  return tokenize({ css }).filter(
    ([type]) => type !== TokenType.Comment && type !== TokenType.EOF,
  );
}

function parseValues(css) {
  return parseListOfComponentValues(tokenizeNoComments(css));
}

function parseCommaValues(css) {
  return parseCommaSeparatedListOfComponentValues(tokenizeNoComments(css));
}

const isTok = (cv, type) => isTokenNode(cv) && cv.value[0] === type;
const isDelim = (cv, ch) => isTok(cv, TokenType.Delim) && cv.value[4].value === ch;
const isCurly = (cv) =>
  isSimpleBlockNode(cv) && cv.startToken[0] === TokenType.OpenCurly;
const isIdent = (cv, lower) =>
  isTok(cv, TokenType.Ident) &&
  (lower === undefined || cv.value[4].value.toLowerCase() === lower);
const meaningfulValues = (cvs) => cvs.filter((cv) => !isWhitespaceNode(cv));

/** Normalize CSS source by dropping comments and collapsing whitespace tokens outside strings. */
function normalizeWs(text) {
  let out = "";
  let pendingSpace = false;
  for (const [type, raw] of tokenize({ css: text })) {
    if (type === TokenType.EOF || type === TokenType.Comment) continue;
    if (type === TokenType.Whitespace) {
      if (out.length > 0) pendingSpace = true;
      continue;
    }
    if (pendingSpace) {
      out += " ";
      pendingSpace = false;
    }
    out += raw;
  }
  return out;
}

/** Walk every CSS declaration in `cvs` (including inside at-rule and nested blocks). */
function walkDeclarations(cvs, visit) {
  let i = 0;
  while (i < cvs.length) {
    const cv = cvs[i++];
    if (isWhitespaceNode(cv) || isTok(cv, TokenType.Semicolon)) continue;
    if (isTok(cv, TokenType.AtKeyword)) {
      while (i < cvs.length) {
        const next = cvs[i++];
        if (isCurly(next)) {
          walkDeclarations(next.value, visit);
          break;
        }
        if (isTok(next, TokenType.Semicolon)) break;
      }
      continue;
    }
    if (isCurly(cv)) {
      walkDeclarations(cv.value, visit);
      continue;
    }
    const slice = [cv];
    let hasCurly = false;
    while (i < cvs.length) {
      const next = cvs[i++];
      if (isTok(next, TokenType.Semicolon)) break;
      slice.push(next);
      if (isCurly(next)) {
        hasCurly = true;
        break;
      }
    }
    const meaningful = meaningfulValues(slice);
    const first = meaningful[0];
    const second = meaningful[1];
    if (
      !hasCurly &&
      first !== undefined &&
      isTok(first, TokenType.Ident) &&
      second !== undefined &&
      isTok(second, TokenType.Colon)
    ) {
      visit(first.value[4].value, slice.slice(slice.indexOf(second) + 1));
    } else if (hasCurly) {
      const last = slice.at(-1);
      if (last !== undefined && isCurly(last)) walkDeclarations(last.value, visit);
    }
  }
}

function varReadsFromCvs(cvs) {
  const names = new Set();
  for (const cv of cvs) {
    if (isFunctionNode(cv)) {
      if (cv.getName().toLowerCase() === "var") {
        const first = cv.value.find(
          (a) => isTok(a, TokenType.Ident) && a.value[4].value.startsWith("--"),
        );
        if (first) names.add(first.value[4].value);
      }
      for (const n of varReadsFromCvs(cv.value)) names.add(n);
    } else if (isSimpleBlockNode(cv)) {
      for (const n of varReadsFromCvs(cv.value)) names.add(n);
    }
  }
  return names;
}

// --- Static repository facts read once (lazily for CSS-only tables) ---

function walkCssFiles(dir) {
  const out = [];
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    if (entry.name === "vendor") continue;
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) out.push(...walkCssFiles(full));
    else if (entry.name.endsWith(".css")) out.push(full);
  }
  return out.sort();
}

export const SHIPPED_CSS_FILES = [
  ...walkCssFiles(ASSETS_DIR),
  ...walkCssFiles(PACKAGES_DIR),
];

// Kernel idiom classes (`AUTHORED_CLASSES` in `server/source/html.ts`), derived
// from `browser/registry.json`.
const browserRegistry = JSON.parse(
  fs.readFileSync(path.join(ASSETS_DIR, "registry.json"), "utf8"),
);
const AUTHORED_CLASSES = new Set(
  Object.keys(browserRegistry).flatMap((key) =>
    [...key.matchAll(/\.(lf-[\w-]+)/g)].map((m) => m[1]),
  ),
);

// Custom element tags declared by bundled packages (`packages/*/registry.json`).
const PACKAGE_TAGS = new Set(
  fs
    .readdirSync(PACKAGES_DIR, { withFileTypes: true })
    .filter((d) => d.isDirectory())
    .flatMap((d) => {
      const reg = path.join(PACKAGES_DIR, d.name, "registry.json");
      if (!fs.existsSync(reg)) return [];
      return Object.keys(JSON.parse(fs.readFileSync(reg, "utf8"))).filter(
        (k) => !k.startsWith("$"),
      );
    }),
);

// Tokens declared in `browser/styles/tokens.css`, parsed lazily on first CSS rule run.
let cachedThemeTokens = null;
function getThemeTokens() {
  if (cachedThemeTokens === null) {
    const tokens = new Set();
    const css = fs.readFileSync(path.join(ASSETS_DIR, "styles/tokens.css"), "utf8");
    walkDeclarations(parseValues(css), (name) => {
      if (name.startsWith("--")) tokens.add(name);
    });
    const fonts = new Set([...tokens].filter((name) => name.startsWith("--lf-font-")));
    cachedThemeTokens = { tokens, fonts };
  }
  return cachedThemeTokens;
}

// Custom properties consumed exclusively by CSS alpha-mask properties across shipped
// stylesheets, transitively. Computed once lazily so cross-sheet mask helpers
// (such as `--lf-more-fade-*` consumed by `mask-image` in `controls.css`) are exempted
// cleanly by `leaf-css/theme-colours`.
const MASK_PROPERTIES = new Set([
  "mask",
  "mask-image",
  "-webkit-mask",
  "-webkit-mask-image",
]);

export const MOTION_PROPERTIES = new Set([
  "animation",
  "animation-delay",
  "animation-duration",
  "animation-name",
  "animation-timing-function",
  "transition",
  "transition-delay",
  "transition-duration",
  "transition-property",
  "transition-timing-function",
]);
export const SUPPRESSED_MOTION_RE =
  /^(?:none|0(?:m?s)?)(?:\s*,\s*(?:none|0(?:m?s)?))*$/i;
// Retained for `tests/runtime/css-rules.test.mjs`; rules below inspect the CSSTree AST.
export const REDUCED_MOTION_RE = /prefers-reduced-motion\s*:\s*reduce\b/;

function propertyConsumers(texts) {
  const consumers = new Map();
  for (const css of texts) {
    walkDeclarations(parseValues(css), (prop, valueCvs) => {
      const target = prop.startsWith("--") ? prop : prop.toLowerCase();
      for (const read of varReadsFromCvs(valueCvs)) {
        let set = consumers.get(read);
        if (!set) {
          set = new Set();
          consumers.set(read, set);
        }
        set.add(target);
      }
    });
  }
  return consumers;
}

function maskOnlyFromConsumers(consumers, seed = new Set()) {
  const maskOnly = new Set(seed);
  let changed = true;
  while (changed) {
    changed = false;
    for (const [prop, targets] of consumers) {
      if (maskOnly.has(prop)) continue;
      if ([...targets].every((t) => MASK_PROPERTIES.has(t) || maskOnly.has(t))) {
        maskOnly.add(prop);
        changed = true;
      }
    }
  }
  return maskOnly;
}

let cachedMaskOnlyProperties = null;
function getMaskOnlyProperties() {
  if (cachedMaskOnlyProperties === null) {
    const consumers = propertyConsumers(
      SHIPPED_CSS_FILES.map((file) => fs.readFileSync(file, "utf8")),
    );
    cachedMaskOnlyProperties = maskOnlyFromConsumers(consumers);
  }
  return cachedMaskOnlyProperties;
}

// --- CSS media-query AST helpers (`@eslint/css` CSSTree AST) ---

function conditionHasFeature(node, featureName) {
  if (!node) return false;
  if (node.type === "Feature") {
    return node.name.toLowerCase() === featureName;
  }
  if (node.type === "Condition" && Array.isArray(node.children)) {
    return node.children.some((child) => conditionHasFeature(child, featureName));
  }
  return false;
}

function mediaHasFeature(prelude, featureName) {
  if (!prelude?.children) return false;
  for (const child of prelude.children) {
    if (child.type !== "MediaQueryList") continue;
    for (const query of child.children) {
      if (
        query.type === "MediaQuery" &&
        conditionHasFeature(query.condition, featureName)
      ) {
        return true;
      }
    }
  }
  return false;
}

function conditionMatchesReducedMotion(node, negated) {
  if (!node) return false;
  if (node.type === "Feature") {
    if (negated || node.name.toLowerCase() !== "prefers-reduced-motion") return false;
    return (
      node.value === null ||
      (node.value.type === "Identifier" && node.value.name.toLowerCase() === "reduce")
    );
  }
  if (node.type === "Condition" && Array.isArray(node.children)) {
    const hasNot =
      node.children[0]?.type === "Identifier" &&
      node.children[0].name.toLowerCase() === "not";
    const nextNegated = hasNot ? !negated : negated;
    return node.children.some((child) =>
      conditionMatchesReducedMotion(child, nextNegated),
    );
  }
  return false;
}

function mediaMatchesReducedMotion(prelude) {
  if (!prelude?.children) return false;
  for (const child of prelude.children) {
    if (child.type !== "MediaQueryList") continue;
    for (const query of child.children) {
      if (query.type !== "MediaQuery" || !query.condition) continue;
      const negated = query.modifier?.toLowerCase() === "not";
      if (conditionMatchesReducedMotion(query.condition, negated)) return true;
    }
  }
  return false;
}

// --- Structured CSS value & selector helpers ---

/** Split `text` on any character in `separators` outside `()`, `[]`, `{}` and strings. */
export function splitTop(text, separators) {
  const parts = [];
  let current = "";
  const flush = () => {
    const piece = current.trim();
    if (piece) parts.push(piece);
    current = "";
  };
  for (const cv of parseValues(text)) {
    if (isWhitespaceNode(cv)) {
      if (separators.includes(" ")) flush();
      else current += cv.toString();
    } else if (isTok(cv, TokenType.Comma) && separators.includes(",")) {
      flush();
    } else if (isTok(cv, TokenType.Delim) && separators.includes(cv.value[4].value)) {
      flush();
    } else {
      current += cv.toString();
    }
  }
  flush();
  return parts;
}

function expandSelectorList(preludeText, parentSelectors) {
  const written = splitTop(normalizeWs(preludeText), ",");
  if (parentSelectors.length === 0) return written;
  const outer =
    parentSelectors.length === 1 && splitTop(parentSelectors[0], " >+~").length === 1
      ? parentSelectors[0]
      : `:is(${parentSelectors.join(", ")})`;
  return written.map((one) =>
    one.includes("&") ? one.replaceAll("&", outer) : `${outer} ${one}`,
  );
}

/**
 * Inspect ancestors of a CSS node (`Block`, `Rule`, `Declaration`, `Atrule`):
 * - `inKeyframes`: inside `@keyframes`
 * - `selectors`: expanded complex selectors of enclosing `Rule`s
 * - `media`: normalized `@media` preludes enclosing the node
 * - `mediaNodes`: enclosing `@media` CSSTree `Atrule` nodes
 * - `containers`: normalized `@container` preludes enclosing the node
 * - `scopes`: normalized `@scope` preludes enclosing the node
 * - `contexts`: raw rule preludes and `@scope` preludes (for `interface-font`)
 */
export function ancestorInfo(node, sourceCode) {
  const ancestors = sourceCode.getAncestors(node);
  const chain = [...ancestors, node];
  let inKeyframes = false;
  let selectors = [];
  const media = [];
  const mediaNodes = [];
  const containers = [];
  const scopes = [];
  const contexts = [];
  for (const item of chain) {
    if (item.type === "Atrule") {
      const kw = item.name.toLowerCase();
      if (kw === "keyframes") inKeyframes = true;
      else if (kw === "media" && item.prelude) {
        media.push(normalizeWs(sourceCode.getText(item.prelude)));
        mediaNodes.push(item);
      } else if (kw === "container" && item.prelude) {
        containers.push(normalizeWs(sourceCode.getText(item.prelude)));
      } else if (kw === "scope" && item.prelude) {
        const p = normalizeWs(sourceCode.getText(item.prelude));
        scopes.push(p);
        contexts.push(p);
      }
    } else if (item.type === "Rule" && item.prelude) {
      const raw = normalizeWs(sourceCode.getText(item.prelude));
      contexts.push(raw);
      selectors = expandSelectorList(raw, selectors);
    }
  }
  return { inKeyframes, selectors, media, mediaNodes, containers, scopes, contexts };
}

export function declValueText(decl, sourceCode) {
  return normalizeWs(sourceCode.getText(decl.value));
}

export function stripArguments(selector) {
  let out = "";
  for (const cv of parseValues(selector)) {
    if (isFunctionNode(cv)) {
      out += `${cv.name[1].slice(0, -1)}_`;
    } else if (
      isSimpleBlockNode(cv) &&
      (cv.startToken[0] === TokenType.OpenParen ||
        cv.startToken[0] === TokenType.OpenSquare)
    ) {
      out += "_";
    } else {
      out += cv.toString();
    }
  }
  return out.trim();
}

// --- Shared selector boundary helpers (reused by JS DOM query rules) ---

function selectorTypeNames(selectorText) {
  const out = new Set();
  function visit(cvs) {
    let prev = null;
    for (const cv of cvs) {
      if (
        isTok(cv, TokenType.Ident) &&
        !(prev && (isDelim(prev, ".") || isTok(prev, TokenType.Colon)))
      ) {
        out.add(cv.value[4].value.toLowerCase());
      }
      if (isFunctionNode(cv)) visit(cv.value);
      else if (isSimpleBlockNode(cv) && cv.startToken[0] === TokenType.OpenParen) {
        visit(cv.value);
      }
      prev = cv;
    }
  }
  visit(parseValues(selectorText));
  return out;
}

export function leaksPackageTag(selectorText) {
  const found = [];
  for (const name of selectorTypeNames(selectorText)) {
    if (PACKAGE_TAGS.has(name)) found.push(name);
  }
  return found.sort();
}

const KERNEL_ALLOWED_CLASS_PREFIXES = ["lf-", "layout-", "density-", "pswp", "cm-"];
const MARKED_IDIOMS = new Set(["lf-drawing"]);

function classesInCvs(cvs, nested = true) {
  const out = [];
  let prev = null;
  for (const cv of cvs) {
    if (isTok(cv, TokenType.Ident) && prev && isDelim(prev, ".")) {
      out.push(cv.value[4].value);
    }
    if (nested) {
      if (isFunctionNode(cv)) out.push(...classesInCvs(cv.value, true));
      else if (isSimpleBlockNode(cv) && cv.startToken[0] === TokenType.OpenParen) {
        out.push(...classesInCvs(cv.value, true));
      }
    }
    prev = cv;
  }
  return out;
}

/**
 * Classes a selector prelude names that are neither Leaf's nor a library's, read one
 * compound at a time so variants beside an idiom class (`.lf-tag.warn`) and marks
 * inside `svg.lf-drawing` pass while siblings or unrelated classes fail. An idiom's
 * rules may name the bare words its entry tells an author to write with it, since
 * they reach nothing outside the idiom. The kernel's other classes for authors are
 * the Layouts' (`layout-column`, `layout-workspace`), and a library's names on an
 * element Leaf draws for that library stay the library's.
 */
export function coinedClasses(preludeText) {
  const names = [];
  for (const sel of splitTop(normalizeWs(preludeText), ",")) {
    const stripped = stripArguments(sel);
    const compounds = splitTop(sel, " >+~");
    const joins = [...stripped.matchAll(/\s*([>+~])\s*|\s+/g)].map((m) => m[1] ?? " ");
    let within = false;
    let at = false;
    for (let idx = 0; idx < compounds.length; idx++) {
      const combinator = idx > 0 ? joins[idx - 1] : null;
      within = within || (at && (combinator === " " || combinator === ">"));
      const cvs = parseValues(compounds[idx]);
      const own = new Set(classesInCvs(cvs, false));
      const hasIdiom = [...own].some((c) => AUTHORED_CLASSES.has(c));
      if (!within && !hasIdiom) {
        for (const name of classesInCvs(cvs, true)) {
          if (!KERNEL_ALLOWED_CLASS_PREFIXES.some((p) => name.startsWith(p))) {
            names.push(name);
          }
        }
      }
      at = [...own].some((c) => MARKED_IDIOMS.has(c));
    }
  }
  return names.sort();
}

// =============================================================================
// CSS Rules
// =============================================================================

// 1. leaf-css/property-prefix
const DEPENDENCY_PREFIXES = [
  "--pele-",
  "--trees-",
  "--pswp-",
  "--diffs-",
  "--plot-",
  "--divider-width",
  "--handle-size",
];

const propertyPrefixRule = {
  meta: { type: "problem", schema: [] },
  create(context) {
    const check = (node, name) => {
      if (!name.startsWith("--")) return;
      if (name.startsWith("--lf-")) return;
      if (DEPENDENCY_PREFIXES.some((p) => name.startsWith(p))) return;
      context.report({
        node,
        message: `Custom property \`${name}\` would meet a page's own names; start each Leaf property with \`--lf-\`.`,
      });
    };
    return {
      Declaration(node) {
        check(node, node.property);
      },
      Atrule(node) {
        if (node.name.toLowerCase() !== "property" || !node.prelude) return;
        const name = normalizeWs(context.sourceCode.getText(node.prelude));
        check(node, name);
      },
    };
  },
};

// 2. leaf-css/theme-colours
const NON_COLOUR_PROPERTIES = new Set([
  "animation",
  "animation-name",
  "container-name",
  "content",
  "counter-increment",
  "counter-reset",
  "font-family",
  "grid-area",
  "grid-template-areas",
  "transition",
  "transition-property",
  "will-change",
]);

function containsRawColour(cvs, lexer) {
  for (const cv of cvs) {
    if (isWhitespaceNode(cv)) continue;
    if (isTok(cv, TokenType.Hash)) return true;
    if (isTok(cv, TokenType.Ident)) {
      const lower = cv.value[4].value.toLowerCase();
      if (lower === "transparent" || lower === "currentcolor") continue;
      if (!lexer.matchType("system-color", lower).error) continue;
      if (!lexer.matchType("color", lower).error) return true;
      continue;
    }
    if (isFunctionNode(cv)) {
      if (cv.getName().toLowerCase() === "url") continue;
      const raw = cv.toString();
      if (!/currentcolor/i.test(raw) && !lexer.matchType("color", raw).error) {
        return true;
      }
      if (containsRawColour(cv.value, lexer)) return true;
      continue;
    }
    if (isSimpleBlockNode(cv)) {
      if (containsRawColour(cv.value, lexer)) return true;
    }
  }
  return false;
}

const themeColoursRule = {
  meta: { type: "problem", schema: [] },
  create(context) {
    const { sourceCode } = context;
    const { lexer } = sourceCode;
    let maskOnly = new Set();
    return {
      StyleSheet() {
        maskOnly = maskOnlyFromConsumers(
          propertyConsumers([sourceCode.text]),
          getMaskOnlyProperties(),
        );
      },
      Atrule(node) {
        if (node.name.toLowerCase() !== "media" || !node.prelude) return;
        if (mediaHasFeature(node.prelude, "prefers-color-scheme")) {
          context.report({
            node,
            message:
              "Use semantic colour tokens in styles/tokens.css instead of call-site `@media (prefers-color-scheme)` overrides.",
          });
        }
      },
      Declaration(node) {
        if (ancestorInfo(node, sourceCode).inKeyframes) return;
        const name = node.property.startsWith("--")
          ? node.property
          : node.property.toLowerCase();
        if (MASK_PROPERTIES.has(name) || NON_COLOUR_PROPERTIES.has(name)) return;
        if (maskOnly.has(name)) return;
        if (containsRawColour(parseValues(sourceCode.getText(node.value)), lexer)) {
          const val = declValueText(node, sourceCode);
          context.report({
            node,
            message: `Raw colour in \`${node.property}: ${val}\`; name a semantic colour token or derive from one with \`color-mix()\` / relative colour syntax.`,
          });
        }
      },
    };
  },
};

// 3. leaf-css/theme-radii
const RADIUS_KEYWORDS = new Set([
  "inherit",
  "initial",
  "unset",
  "revert",
  "revert-layer",
]);
const RADIUS_PROP_RE = /^border(?:-[a-z-]+)?-radius$/;

const themeRadiiRule = {
  meta: { type: "problem", schema: [] },
  create(context) {
    const { sourceCode } = context;
    const declared = new Map();
    const radiusDecls = [];
    return {
      Declaration(node) {
        if (ancestorInfo(node, sourceCode).inKeyframes) return;
        if (node.property.startsWith("--")) {
          let list = declared.get(node.property);
          if (!list) {
            list = [];
            declared.set(node.property, list);
          }
          list.push(parseValues(sourceCode.getText(node.value)));
        } else if (RADIUS_PROP_RE.test(node.property.toLowerCase())) {
          radiusDecls.push(node);
        }
      },
      "StyleSheet:exit"() {
        const isRadiusVar = (name, seen) => {
          if (name.startsWith("--lf-r") || seen.has(name)) return true;
          const holders = declared.get(name);
          if (!holders || holders.length === 0) return false;
          const nextSeen = new Set(seen);
          nextSeen.add(name);
          return holders.every((cvs) => cvsOk(cvs, nextSeen));
        };
        const cvsOk = (cvs, seen) => {
          for (const cv of cvs) {
            if (isWhitespaceNode(cv)) continue;
            if (isDelim(cv, "/")) continue;
            if (isTok(cv, TokenType.Number) && cv.value[4].value === 0) continue;
            if (
              isTok(cv, TokenType.Dimension) &&
              (cv.value[4].value === 0 ||
                (cv.value[4].unit.toLowerCase() === "px" && cv.value[4].value >= 999))
            ) {
              continue;
            }
            if (
              isTok(cv, TokenType.Percentage) &&
              (cv.value[4].value === 0 ||
                cv.value[4].value === 50 ||
                cv.value[4].value === 100)
            ) {
              continue;
            }
            if (
              isTok(cv, TokenType.Ident) &&
              RADIUS_KEYWORDS.has(cv.value[4].value.toLowerCase())
            ) {
              continue;
            }
            if (
              isFunctionNode(cv) &&
              ["var", "calc", "min", "max", "clamp"].includes(
                cv.getName().toLowerCase(),
              )
            ) {
              const names = varReadsFromCvs([cv]);
              if (names.size === 0 || ![...names].some((n) => isRadiusVar(n, seen))) {
                return false;
              }
              continue;
            }
            return false;
          }
          return true;
        };
        for (const node of radiusDecls) {
          const cvs = parseValues(sourceCode.getText(node.value));
          if (!cvsOk(cvs, new Set())) {
            const val = declValueText(node, sourceCode);
            context.report({
              node,
              message: `Raw corner radius in \`${node.property}: ${val}\`; use a \`--lf-r*\` token (styles/tokens.css), \`0\`, \`50%\`, or \`999px\`.`,
            });
          }
        }
      },
    };
  },
};

// 4. leaf-css/theme-motion
function hasRawMotion(cvs) {
  for (const cv of cvs) {
    if (isTok(cv, TokenType.Dimension)) {
      const unit = cv.value[4].unit.toLowerCase();
      if ((unit === "ms" || unit === "s") && cv.value[4].value !== 0) {
        return true;
      }
    }
    if (isFunctionNode(cv)) {
      if (cv.getName().toLowerCase() === "cubic-bezier") return true;
      if (hasRawMotion(cv.value)) return true;
    }
  }
  return false;
}

const themeMotionRule = {
  meta: {
    type: "problem",
    schema: [{ type: "object", properties: { allowTokens: { type: "boolean" } } }],
  },
  create(context) {
    const allowTokens = Boolean(context.options[0]?.allowTokens);
    const { sourceCode } = context;
    return {
      Declaration(node) {
        if (ancestorInfo(node, sourceCode).inKeyframes) return;
        const isCustom = node.property.startsWith("--");
        if (isCustom) {
          if (allowTokens) return;
        } else if (!MOTION_PROPERTIES.has(node.property.toLowerCase())) {
          return;
        }
        if (hasRawMotion(parseValues(sourceCode.getText(node.value)))) {
          const val = declValueText(node, sourceCode);
          context.report({
            node,
            message: `Raw motion timing or curve in \`${node.property}: ${val}\`; name a \`--lf-motion-*\` token.`,
          });
        }
      },
    };
  },
};

// 5. leaf-css/theme-lifts
const RAISE_TOKENS = new Set(["--lf-raise-1", "--lf-raise-2", "--lf-raise-3"]);

function boxShadowHasPositiveBlur(layers) {
  for (const layer of layers) {
    if (layer.some((cv) => isIdent(cv, "inset"))) continue;
    const lengths = layer.filter(
      (cv) =>
        isTok(cv, TokenType.Dimension) ||
        (isTok(cv, TokenType.Number) && cv.value[4].value === 0),
    );
    if (lengths.length >= 3 && lengths[2].value[4].value > 0) return true;
  }
  return false;
}

const themeLiftsRule = {
  meta: { type: "problem", schema: [] },
  create(context) {
    const { sourceCode } = context;
    return {
      Declaration(node) {
        if (node.property.toLowerCase() !== "box-shadow") return;
        if (ancestorInfo(node, sourceCode).inKeyframes) return;
        const layers = parseCommaValues(sourceCode.getText(node.value));
        const allCvs = layers.flat();
        for (const name of varReadsFromCvs(allCvs)) {
          if (RAISE_TOKENS.has(name)) return;
        }
        if (boxShadowHasPositiveBlur(layers)) {
          const val = declValueText(node, sourceCode);
          context.report({
            node,
            message: `Elevation shadow \`${val}\` spells its own blur instead of naming \`--lf-raise-1\`, \`--lf-raise-2\`, or \`--lf-raise-3\`.`,
          });
        }
      },
    };
  },
};

// 7. leaf-css/interface-font
const OWN_FACE_ALLOWED = {
  font: (v) => v === "inherit",
  "font-family": (v) => v === "inherit" || v === "var(--lf-mono)",
  "font-size": (v) =>
    v === "inherit" ||
    v === "0" ||
    v === "var(--lf-code-size)" ||
    v === "max(var(--lf-entry-floor), 1em)",
  "font-weight": (v) => ["inherit", "bolder", "400", "500", "600"].includes(v),
  "line-height": (v) =>
    ["inherit", "0", "1", "var(--lf-ui-lh)", "var(--lf-code-line)"].includes(v),
};

function hasInterfaceName(cvs) {
  let prev = null;
  for (const cv of cvs) {
    if (isFunctionNode(cv)) {
      if (cv.getName().toLowerCase() === "not") {
        prev = cv;
        continue;
      }
      if (hasInterfaceName(cv.value)) return true;
    } else if (isSimpleBlockNode(cv)) {
      if (cv.startToken[0] === TokenType.OpenParen && hasInterfaceName(cv.value)) {
        return true;
      }
    } else if (isTok(cv, TokenType.Ident)) {
      const name = cv.value[4].value;
      if (name.startsWith("lf-")) {
        const isClass = prev !== null && isDelim(prev, ".");
        if (!isClass || !AUTHORED_CLASSES.has(name)) return true;
      }
    } else if (isTok(cv, TokenType.Hash)) {
      if (cv.value[4].value.startsWith("lf-")) return true;
    }
    prev = cv;
  }
  return false;
}

function isInterfaceContext(contexts) {
  return contexts.some((ctx) => hasInterfaceName(parseValues(ctx)));
}

function declNamesAFont(decl, sourceCode) {
  if (decl.property.toLowerCase() !== "font") return false;
  const cvs = meaningfulValues(parseValues(sourceCode.getText(decl.value)));
  if (cvs.length !== 1 || !isFunctionNode(cvs[0])) return false;
  if (cvs[0].getName().toLowerCase() !== "var") return false;
  const args = meaningfulValues(cvs[0].value);
  if (args.length !== 1 || !isTok(args[0], TokenType.Ident)) return false;
  return getThemeTokens().fonts.has(args[0].value[4].value);
}

const interfaceFontRule = {
  meta: { type: "problem", schema: [] },
  create(context) {
    const { sourceCode } = context;
    return {
      Block(block) {
        const info = ancestorInfo(block, sourceCode);
        if (info.inKeyframes || !isInterfaceContext(info.contexts)) return;
        const decls = block.children.filter((c) => c.type === "Declaration");
        const hasNamedFont = decls.some((d) => declNamesAFont(d, sourceCode));
        for (const decl of decls) {
          const prop = decl.property.toLowerCase();
          if (!Object.hasOwn(OWN_FACE_ALLOWED, prop)) continue;
          if (declNamesAFont(decl, sourceCode)) continue;
          const val = declValueText(decl, sourceCode);
          const beside = prop === "font-weight" && hasNamedFont;
          if (beside || !OWN_FACE_ALLOWED[prop](val)) {
            context.report({
              node: decl,
              message: `Interface rule sets \`${decl.property}: ${val}\` instead of naming a declared \`--lf-font-*\` token (styles/tokens.css).`,
            });
          }
        }
      },
    };
  },
};

// 8. leaf-css/font-size-token
const PICKED_FONT_KEYWORDS = new Set([
  "xx-small",
  "x-small",
  "small",
  "medium",
  "large",
  "x-large",
  "xx-large",
  "xxx-large",
  "initial",
  "caption",
  "icon",
  "menu",
  "message-box",
  "small-caption",
  "status-bar",
  "smaller",
  "larger",
]);

const fontSizeTokenRule = {
  meta: { type: "problem", schema: [] },
  create(context) {
    const { sourceCode } = context;
    const declared = new Map();
    const sizeDecls = [];
    return {
      Declaration(node) {
        if (ancestorInfo(node, sourceCode).inKeyframes) return;
        const prop = node.property;
        const lower = prop.toLowerCase();
        if (prop.startsWith("--")) {
          let list = declared.get(prop);
          if (!list) {
            list = [];
            declared.set(prop, list);
          }
          list.push(node);
        }
        if (lower === "font" || lower === "font-size" || prop.includes("font-size")) {
          sizeDecls.push(node);
        }
      },
      "StyleSheet:exit"() {
        const themeTokens = getThemeTokens().tokens;
        const reported = new Set();
        const report = (node) => {
          if (reported.has(node)) return;
          reported.add(node);
          context.report({
            node,
            message: `Font size \`${node.property}: ${declValueText(node, sourceCode)}\` neither names a token of styles/tokens.css nor scales the size it inherits.`,
          });
        };
        const scan = (node, rawCvs, isFont, through) => {
          const cvs = meaningfulValues(rawCvs);
          for (let idx = 0; idx < cvs.length; idx++) {
            const cv = cvs[idx];
            if (isFont && idx > 0 && isDelim(cvs[idx - 1], "/")) {
              continue; // line-height in `font` shorthand
            }
            if (
              (isTok(cv, TokenType.Dimension) &&
                cv.value[4].unit.toLowerCase() !== "em") ||
              (isTok(cv, TokenType.Ident) &&
                PICKED_FONT_KEYWORDS.has(cv.value[4].value.toLowerCase()))
            ) {
              report(node);
            } else if (isFunctionNode(cv) && cv.getName().toLowerCase() === "var") {
              const args = meaningfulValues(cv.value);
              const first = args[0];
              const varName =
                first && isTok(first, TokenType.Ident)
                  ? first.value[4].value
                  : undefined;
              const comma = args.findIndex((t) => isTok(t, TokenType.Comma));
              if (comma !== -1) {
                scan(node, args.slice(comma + 1), isFont, through);
              }
              if (!varName || themeTokens.has(varName) || through.has(varName)) {
                continue;
              }
              const holders = declared.get(varName);
              if (!holders || holders.length === 0) {
                report(node);
                continue;
              }
              const nextThrough = new Set(through);
              nextThrough.add(varName);
              for (const holder of holders) {
                scan(
                  holder,
                  parseValues(sourceCode.getText(holder.value)),
                  isFont,
                  nextThrough,
                );
              }
            } else if (isFunctionNode(cv)) {
              scan(node, cv.value, false, through);
            }
          }
        };
        for (const node of sizeDecls) {
          scan(
            node,
            parseValues(sourceCode.getText(node.value)),
            node.property.toLowerCase() === "font",
            new Set([node.property]),
          );
        }
      },
    };
  },
};

// 9. leaf-css/ring-placement
const RING_KINDS = new Set([
  "0px",
  "var(--lf-focus-region-gap)",
  "var(--lf-focus-ring-gap)",
  "var(--lf-focus-ring-inset)",
]);
const RING_ALLOWED = {
  "--lf-ring-at": RING_KINDS,
  "outline-offset": new Set([
    ...RING_KINDS,
    "var(--lf-ring-at, 0px)",
    "var(--lf-ring-at, var(--lf-focus-ring-gap))",
    "var(--lf-band-gap)",
  ]),
};

const ringPlacementRule = {
  meta: { type: "problem", schema: [] },
  create(context) {
    const { sourceCode } = context;
    return {
      Declaration(node) {
        const prop = node.property.startsWith("--")
          ? node.property
          : node.property.toLowerCase();
        if (!Object.hasOwn(RING_ALLOWED, prop)) return;
        if (ancestorInfo(node, sourceCode).inKeyframes) return;
        const val = declValueText(node, sourceCode);
        if (!RING_ALLOWED[prop].has(val)) {
          context.report({
            node,
            message: `Ring offset \`${prop}: ${val}\` stands at a length of its own; use one of the ring-placement tokens (base.css).`,
          });
        }
      },
    };
  },
};

// 9. leaf-css/kernel-no-package-tag
const kernelNoPackageTagRule = {
  meta: { type: "problem", schema: [] },
  create(context) {
    const { sourceCode } = context;
    const check = (node, prelude) => {
      const leaked = leaksPackageTag(prelude);
      if (leaked.length > 0) {
        context.report({
          node,
          message: `Kernel CSS names bundled package tag(s) ${leaked.join(", ")} in \`${prelude}\`; style widgets by registry marks instead.`,
        });
      }
    };
    return {
      Rule(node) {
        if (!node.prelude || ancestorInfo(node, sourceCode).inKeyframes) return;
        check(node.prelude, normalizeWs(sourceCode.getText(node.prelude)));
      },
      Atrule(node) {
        if (node.name.toLowerCase() !== "scope" || !node.prelude) return;
        check(node.prelude, normalizeWs(sourceCode.getText(node.prelude)));
      },
    };
  },
};

// 10. leaf-css/kernel-no-coined-class
const kernelNoCoinedClassRule = {
  meta: { type: "problem", schema: [] },
  create(context) {
    const { sourceCode } = context;
    const check = (node, prelude) => {
      const coined = coinedClasses(prelude);
      if (coined.length > 0) {
        context.report({
          node,
          message: `Kernel CSS names non-Leaf class(es) ${coined.join(", ")} in \`${prelude}\`; use \`lf-\` classes (browser/AGENTS.md).`,
        });
      }
    };
    return {
      Rule(node) {
        if (!node.prelude || ancestorInfo(node, sourceCode).inKeyframes) return;
        check(node.prelude, normalizeWs(sourceCode.getText(node.prelude)));
      },
      Atrule(node) {
        if (node.name.toLowerCase() !== "scope" || !node.prelude) return;
        check(node.prelude, normalizeWs(sourceCode.getText(node.prelude)));
      },
    };
  },
};

// 11. leaf-css/no-rounded-side-edge
const SIDE_BORDER_RE =
  /^border-(?:left|right|top|bottom|inline-start|inline-end|block-start|block-end)(?:-width)?$/;

const pxLengthValue = (cv) => {
  if (isTok(cv, TokenType.Dimension) && cv.value[4].unit.toLowerCase() === "px") {
    return cv.value[4].value;
  }
  if (isTok(cv, TokenType.Number) && cv.value[4].value === 0) return 0;
  return null;
};

function hasThickPx(cvs) {
  return cvs.some(
    (cv) =>
      (isTok(cv, TokenType.Dimension) &&
        cv.value[4].unit.toLowerCase() === "px" &&
        cv.value[4].value >= 2) ||
      ((isFunctionNode(cv) || isSimpleBlockNode(cv)) && hasThickPx(cv.value)),
  );
}

function hasThickSideBorder(cvs) {
  if (cvs.some((cv) => isIdent(cv, "transparent"))) return false;
  return hasThickPx(cvs);
}

function hasInsetStripeShadow(layers) {
  for (const layer of layers) {
    if (!layer.some((cv) => isIdent(cv, "inset"))) continue;
    const lengths = [];
    for (const cv of layer) {
      const px = pxLengthValue(cv);
      if (px !== null) lengths.push(px);
    }
    if (
      lengths.length >= 2 &&
      (lengths.length < 3 || lengths[2] === 0) &&
      Math.abs(lengths[0]) >= 2 !== Math.abs(lengths[1]) >= 2
    ) {
      return true;
    }
  }
  return false;
}

function isZeroRadius(cvs) {
  const meaningful = meaningfulValues(cvs);
  if (meaningful.length === 0) return false;
  return meaningful.every(
    (cv) =>
      isDelim(cv, "/") ||
      ((isTok(cv, TokenType.Number) ||
        isTok(cv, TokenType.Dimension) ||
        isTok(cv, TokenType.Percentage)) &&
        cv.value[4].value === 0),
  );
}

const noRoundedSideEdgeRule = {
  meta: { type: "problem", schema: [] },
  create(context) {
    const { sourceCode } = context;
    return {
      Block(block) {
        if (ancestorInfo(block, sourceCode).inKeyframes) return;
        const decls = block.children.filter((c) => c.type === "Declaration");
        let hasEdge = false;
        let radiusNode = null;
        for (const decl of decls) {
          const prop = decl.property.toLowerCase();
          if (SIDE_BORDER_RE.test(prop)) {
            if (hasThickSideBorder(parseValues(sourceCode.getText(decl.value)))) {
              hasEdge = true;
            }
          } else if (prop === "box-shadow") {
            if (
              hasInsetStripeShadow(parseCommaValues(sourceCode.getText(decl.value)))
            ) {
              hasEdge = true;
            }
          } else if (
            RADIUS_PROP_RE.test(prop) &&
            !isZeroRadius(parseValues(sourceCode.getText(decl.value)))
          ) {
            radiusNode = decl;
          }
        }
        if (hasEdge && radiusNode) {
          context.report({
            node: radiusNode,
            message:
              "A box edged on one side with a thick border or inset stripe must not also be rounded (browser/AGENTS.md).",
          });
        }
      },
    };
  },
};

// 12. leaf-css/reduced-motion-owner
const reducedMotionOwnerRule = {
  meta: { type: "problem", schema: [] },
  create(context) {
    const { sourceCode } = context;
    const isState = relPosix(context.filename) === "browser/state.css";
    return {
      Declaration(node) {
        const info = ancestorInfo(node, sourceCode);
        if (info.inKeyframes) return;
        if (!info.mediaNodes.some((m) => mediaMatchesReducedMotion(m.prelude))) return;
        const prop = node.property.toLowerCase();
        if (prop !== "animation" && prop !== "animation-name") return;
        const cvs = parseValues(sourceCode.getText(node.value));
        if (cvs.some((cv) => isIdent(cv, "none"))) {
          const val = declValueText(node, sourceCode);
          context.report({
            node,
            message: `\`${prop}: ${val}\` under reduced motion suppresses \`animationend\`; let \`browser/state.css\` collapse duration to \`0.01ms\`.`,
          });
        }
      },
      Rule(node) {
        if (isState) return;
        const info = ancestorInfo(node, sourceCode);
        if (info.inKeyframes) return;
        if (
          !info.mediaNodes.some((m) =>
            mediaHasFeature(m.prelude, "prefers-reduced-motion"),
          )
        ) {
          return;
        }
        // Closed shadow `::part()` is the one platform boundary `state.css` cannot reach.
        if (
          info.selectors.length > 0 &&
          info.selectors.every((s) => s.includes("::part("))
        ) {
          return;
        }
        context.report({
          node: node.prelude ?? node,
          message:
            "Duplicate `@media (prefers-reduced-motion)` rule outside `browser/state.css`; `state.css` already answers reduced motion for light DOM.",
        });
      },
    };
  },
};

// 13. leaf-css/prefer-dvh
const HEIGHT_PROP_RE = /^(?:min-|max-)?(?:height|block-size)$/;

function containsFullVh(cvs) {
  for (const cv of cvs) {
    if (
      isTok(cv, TokenType.Dimension) &&
      cv.value[4].unit.toLowerCase() === "vh" &&
      cv.value[4].value === 100
    ) {
      return true;
    }
    if ((isFunctionNode(cv) || isSimpleBlockNode(cv)) && containsFullVh(cv.value)) {
      return true;
    }
  }
  return false;
}

const preferDvhRule = {
  meta: { type: "problem", schema: [] },
  create(context) {
    const { sourceCode } = context;
    return {
      Declaration(node) {
        const isCustom = node.property.startsWith("--");
        const lower = isCustom ? node.property : node.property.toLowerCase();
        if (!isCustom && !HEIGHT_PROP_RE.test(lower)) return;
        if (containsFullVh(parseValues(sourceCode.getText(node.value)))) {
          const val = declValueText(node, sourceCode);
          context.report({
            node,
            message: `Full viewport height \`100vh\` in \`${node.property}: ${val}\` overflows behind mobile browser toolbars; use \`100dvh\`.`,
          });
        }
      },
    };
  },
};

// 14. leaf-css/package-no-focus-outline
const OUTLINE_PROPS = new Set([
  "outline",
  "outline-style",
  "outline-width",
  "outline-color",
]);

function isSuppressedOutline(cvs) {
  const meaningful = meaningfulValues(cvs);
  if (meaningful.length !== 1) return false;
  const cv = meaningful[0];
  return (
    isIdent(cv, "none") ||
    (isTok(cv, TokenType.Number) && cv.value[4].value === 0) ||
    (isTok(cv, TokenType.Dimension) &&
      cv.value[4].unit.toLowerCase() === "px" &&
      cv.value[4].value === 0)
  );
}

const packageNoFocusOutlineRule = {
  meta: {
    type: "problem",
    schema: [
      {
        type: "object",
        properties: { allowSelectors: { type: "array", items: { type: "string" } } },
        additionalProperties: false,
      },
    ],
  },
  create(context) {
    const { sourceCode } = context;
    const allowed = new Set(context.options[0]?.allowSelectors ?? []);
    return {
      Declaration(node) {
        const prop = node.property.toLowerCase();
        if (!OUTLINE_PROPS.has(prop)) return;
        const info = ancestorInfo(node, sourceCode);
        if (info.inKeyframes) return;
        if (
          allowed.size > 0 &&
          info.selectors.length > 0 &&
          info.selectors.every((s) => allowed.has(s))
        ) {
          return;
        }
        const cvs = parseValues(sourceCode.getText(node.value));
        if (prop !== "outline-color" && isSuppressedOutline(cvs)) return;
        const val = declValueText(node, sourceCode);
        context.report({
          node,
          message: `Package stylesheet paints its own \`${prop}: ${val}\`; delegate focus to core via \`data-lf-focus-face\` instead (extending-leaf.md).`,
        });
      },
    };
  },
};

export const cssRules = {
  "property-prefix": propertyPrefixRule,
  "theme-colours": themeColoursRule,
  "theme-radii": themeRadiiRule,
  "theme-motion": themeMotionRule,
  "theme-lifts": themeLiftsRule,
  "interface-font": interfaceFontRule,
  "font-size-token": fontSizeTokenRule,
  "ring-placement": ringPlacementRule,
  "no-rounded-side-edge": noRoundedSideEdgeRule,
  "reduced-motion-owner": reducedMotionOwnerRule,
  "prefer-dvh": preferDvhRule,
  "kernel-no-package-tag": kernelNoPackageTagRule,
  "kernel-no-coined-class": kernelNoCoinedClassRule,
  "package-no-focus-outline": packageNoFocusOutlineRule,
};
