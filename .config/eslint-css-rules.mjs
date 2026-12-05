/* Static CSS design-system and performance rules enforced by ESLint (`@eslint/css`).
 *
 * Each rule replaces a single-file check previously run only in pytest, so regressions
 * surface in editors and on commit via pre-commit. Cross-file/cross-artifact contracts
 * (undefined `var()` reads across sheets, duplicate rules between `chrome.css` and
 * `base.css`, reference-doc token sync) stay in `tests/model/`. */

import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const REPO_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const ASSETS_DIR = path.join(REPO_ROOT, "browser");
const PACKAGES_DIR = path.join(REPO_ROOT, "packages");

const relPosix = (file) => path.relative(REPO_ROOT, file).split(path.sep).join("/");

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

// --- Static repository facts read once at config load ---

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

const IMPORT_RE = /@import\s+(?:url\(\s*)?["']([^"']+)["']\s*\)?[^;]*;/g;

function importedSheets(entryFile) {
  const seen = new Set();
  const queue = [path.resolve(entryFile)];
  const result = [];
  while (queue.length > 0) {
    const current = queue.shift();
    if (seen.has(current) || !fs.existsSync(current)) continue;
    seen.add(current);
    result.push(current);
    const text = stripComments(fs.readFileSync(current, "utf8"));
    for (const match of text.matchAll(IMPORT_RE)) {
      const target = path.resolve(path.dirname(current), match[1]);
      if (!seen.has(target)) queue.push(target);
    }
  }
  return result;
}

function stripComments(text) {
  return text.replace(/\/\*[\s\S]*?\*\//g, "");
}

// Kernel idiom classes (`AUTHORED_CLASSES` in `src/leaf/source/structure.py`), derived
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

// Tokens declared in `browser/styles/tokens.css`.
const tokensCssText = stripComments(
  fs.readFileSync(path.join(ASSETS_DIR, "styles/tokens.css"), "utf8"),
);
const THEME_TOKENS = new Set(
  [...tokensCssText.matchAll(/(?<![\w-])(--[A-Za-z0-9_-]+)\s*:/g)].map((m) => m[1]),
);
const THEME_FONTS = new Set(
  [...THEME_TOKENS].filter((name) => name.startsWith("--lf-font-")),
);

// Custom properties consumed exclusively by CSS alpha-mask properties across shipped
// stylesheets, transitively. Computed once at config load so cross-sheet mask helpers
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
export const REDUCED_MOTION_RE = /prefers-reduced-motion\s*:\s*reduce\b/;

function propertyConsumers(texts) {
  const consumers = new Map();
  const declRe = /(?:^|[{;])\s*(--[A-Za-z0-9_-]+|[a-z-]+)\s*:\s*([^;{}]+)/gim;
  for (const raw of texts) {
    const text = stripComments(raw);
    for (const match of text.matchAll(declRe)) {
      const prop = match[1];
      const target = prop.startsWith("--") ? prop : prop.toLowerCase();
      for (const read of match[2].matchAll(/var\(\s*(--[A-Za-z0-9_-]+)/g)) {
        let set = consumers.get(read[1]);
        if (!set) {
          set = new Set();
          consumers.set(read[1], set);
        }
        set.add(target);
      }
    }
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

function motionVarsFromConsumers(consumers, seed = new Set()) {
  const motionVars = new Set(seed);
  let changed = true;
  while (changed) {
    changed = false;
    for (const [prop, targets] of consumers) {
      if (motionVars.has(prop)) continue;
      if ([...targets].some((t) => MOTION_PROPERTIES.has(t) || motionVars.has(t))) {
        motionVars.add(prop);
        changed = true;
      }
    }
  }
  return motionVars;
}

const SHIPPED_CONSUMERS = propertyConsumers(
  SHIPPED_CSS_FILES.map((file) => fs.readFileSync(file, "utf8")),
);
const MASK_ONLY_PROPERTIES = maskOnlyFromConsumers(SHIPPED_CONSUMERS);
const SHIPPED_MOTION_VARS = motionVarsFromConsumers(SHIPPED_CONSUMERS);

// Layout classes owned by `browser/layouts.css`.
const layoutsText = stripComments(
  fs.readFileSync(path.join(ASSETS_DIR, "layouts.css"), "utf8"),
);
export const LAYOUT_CLASSES = new Set(
  [...layoutsText.matchAll(/\.(layout-[a-z-]+)/g)].map((m) => m[1]),
);

// Page-side sheets checked by `leaf-css/selector-subject-key`.
const PACKAGE_STYLE_NAMES = ["defaults.css", "widget-shadow.css", "theme.css"];
const pageSideEntries = [
  path.join(ASSETS_DIR, "base.css"),
  path.join(ASSETS_DIR, "shadow.css"),
  path.join(ASSETS_DIR, "styles/markup.css"),
  path.join(ASSETS_DIR, "layouts.css"),
  path.join(ASSETS_DIR, "state.css"),
  ...fs
    .readdirSync(PACKAGES_DIR, { withFileTypes: true })
    .filter((d) => d.isDirectory())
    .flatMap((d) =>
      PACKAGE_STYLE_NAMES.map((name) => path.join(PACKAGES_DIR, d.name, name)).filter(
        (p) => fs.existsSync(p),
      ),
    ),
];
export const PAGE_SIDE_SHEETS = [
  ...new Set(pageSideEntries.flatMap((entry) => importedSheets(entry)).map(relPosix)),
];

// `packages/*/widget-shadow.css` and every sheet they `@import`.
const widgetShadowEntries = fs
  .readdirSync(PACKAGES_DIR, { withFileTypes: true })
  .filter((d) => d.isDirectory())
  .map((d) => path.join(PACKAGES_DIR, d.name, "widget-shadow.css"))
  .filter((p) => fs.existsSync(p));
export const WIDGET_SHADOW_SHEETS = [
  ...new Set(
    widgetShadowEntries.flatMap((entry) => importedSheets(entry)).map(relPosix),
  ),
];

// --- Lightweight CSS value & selector helpers ---

/**
 * Tokenize a CSS property value string into structured component values so normal
 * declarations and `--*` custom properties (which CSSTree stores as `Raw`) share one
 * parser.
 */
function parseValueTokens(input) {
  const text = stripComments(input);
  let i = 0;
  const len = text.length;

  function readList(stopChar) {
    const tokens = [];
    while (i < len) {
      const ch = text[i];
      if (stopChar && ch === stopChar) {
        i++;
        break;
      }
      if (/\s/.test(ch)) {
        i++;
        continue;
      }
      if (ch === '"' || ch === "'") {
        const start = i;
        const quote = ch;
        i++;
        while (i < len && text[i] !== quote) {
          if (text[i] === "\\") i++;
          i++;
        }
        if (i < len) i++;
        tokens.push({ type: "string", raw: text.slice(start, i) });
        continue;
      }
      if (ch === "#") {
        const start = i;
        i++;
        while (i < len && /[0-9A-Za-z_-]/.test(text[i])) i++;
        tokens.push({
          type: "hash",
          value: text.slice(start + 1, i),
          raw: text.slice(start, i),
        });
        continue;
      }
      if (ch === "(" || ch === "[" || ch === "{") {
        const close = ch === "(" ? ")" : ch === "[" ? "]" : "}";
        const start = i;
        i++;
        const content = readList(close);
        tokens.push({ type: "block", open: ch, content, raw: text.slice(start, i) });
        continue;
      }
      if (
        /[0-9]/.test(ch) ||
        ((ch === "+" || ch === "-") &&
          (/[0-9]/.test(text[i + 1] ?? "") ||
            (text[i + 1] === "." && /[0-9]/.test(text[i + 2] ?? "")))) ||
        (ch === "." && /[0-9]/.test(text[i + 1] ?? ""))
      ) {
        const start = i;
        if (ch === "+" || ch === "-") i++;
        while (i < len && /[0-9]/.test(text[i])) i++;
        if (text[i] === "." && /[0-9]/.test(text[i + 1] ?? "")) {
          i++;
          while (i < len && /[0-9]/.test(text[i])) i++;
        }
        if (
          (text[i] === "e" || text[i] === "E") &&
          (/[0-9]/.test(text[i + 1] ?? "") ||
            ((text[i + 1] === "+" || text[i + 1] === "-") &&
              /[0-9]/.test(text[i + 2] ?? "")))
        ) {
          i++;
          if (text[i] === "+" || text[i] === "-") i++;
          while (i < len && /[0-9]/.test(text[i])) i++;
        }
        const numEnd = i;
        const value = Number(text.slice(start, numEnd));
        if (text[i] === "%") {
          i++;
          tokens.push({ type: "percentage", value, raw: text.slice(start, i) });
        } else if (/[A-Za-z_-]/.test(text[i] ?? "")) {
          const unitStart = i;
          while (i < len && /[A-Za-z0-9_-]/.test(text[i])) i++;
          const unit = text.slice(unitStart, i);
          tokens.push({
            type: "dimension",
            value,
            unit,
            lowerUnit: unit.toLowerCase(),
            raw: text.slice(start, i),
          });
        } else {
          tokens.push({ type: "number", value, raw: text.slice(start, i) });
        }
        continue;
      }
      if (/[A-Za-z_-]/.test(ch) || ch.charCodeAt(0) >= 128) {
        const start = i;
        while (i < len && (/[A-Za-z0-9_-]/.test(text[i]) || text.charCodeAt(i) >= 128))
          i++;
        const name = text.slice(start, i);
        if (text[i] === "(") {
          i++;
          if (name.toLowerCase() === "url") {
            // Unquoted url(...) may contain characters like `/` and `:`.
            let depth = 1;
            while (i < len && depth > 0) {
              if (text[i] === '"' || text[i] === "'") {
                const q = text[i++];
                while (i < len && text[i] !== q) {
                  if (text[i] === "\\") i++;
                  i++;
                }
                if (i < len) i++;
              } else if (text[i] === "(") {
                depth++;
                i++;
              } else if (text[i] === ")") {
                depth--;
                i++;
              } else {
                i++;
              }
            }
            tokens.push({
              type: "function",
              name,
              lowerName: "url",
              arguments: [],
              raw: text.slice(start, i),
            });
          } else {
            const args = readList(")");
            tokens.push({
              type: "function",
              name,
              lowerName: name.toLowerCase(),
              arguments: args,
              raw: text.slice(start, i),
            });
          }
        } else {
          tokens.push({
            type: "ident",
            value: name,
            lowerValue: name.toLowerCase(),
            raw: name,
          });
        }
        continue;
      }
      tokens.push({ type: "literal", value: ch, raw: ch });
      i++;
    }
    return tokens;
  }

  return readList(null);
}

function varReadsFromTokens(tokens) {
  const names = new Set();
  for (const token of tokens) {
    if (token.type === "function") {
      if (token.lowerName === "var") {
        const first = token.arguments.find(
          (a) => a.type === "ident" && a.value.startsWith("--"),
        );
        if (first) names.add(first.value);
      }
      for (const n of varReadsFromTokens(token.arguments)) names.add(n);
    } else if (token.type === "block") {
      for (const n of varReadsFromTokens(token.content)) names.add(n);
    }
  }
  return names;
}

/** Split `text` on any character in `separators` outside `()`, `[]` and strings. */
export function splitTop(text, separators) {
  const parts = [];
  let depth = 0;
  let start = 0;
  let quote = null;
  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (quote) {
      if (ch === "\\") i++;
      else if (ch === quote) quote = null;
    } else if (ch === '"' || ch === "'") {
      quote = ch;
    } else if (ch === "(" || ch === "[") {
      depth++;
    } else if (ch === ")" || ch === "]") {
      depth--;
    } else if (depth === 0 && separators.includes(ch)) {
      const piece = text.slice(start, i).trim();
      if (piece) parts.push(piece);
      start = i + 1;
    }
  }
  const tail = text.slice(start).trim();
  if (tail) parts.push(tail);
  return parts;
}

function normalizeWs(text) {
  return stripComments(text).replace(/\s+/g, " ").trim();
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
  const containers = [];
  const scopes = [];
  const contexts = [];
  for (const item of chain) {
    if (item.type === "Atrule") {
      const kw = item.name.toLowerCase();
      if (kw === "keyframes") inKeyframes = true;
      else if (kw === "media" && item.prelude) {
        media.push(normalizeWs(sourceCode.getText(item.prelude)));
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
  return { inKeyframes, selectors, media, containers, scopes, contexts };
}

export function declValueText(decl, sourceCode) {
  return normalizeWs(sourceCode.getText(decl.value));
}

function simpleSelectors(compound) {
  const parts = [""];
  let depth = 0;
  for (const ch of compound) {
    if (
      depth === 0 &&
      ".#[:*&".includes(ch) &&
      parts.at(-1) !== "" &&
      parts.at(-1) !== ":"
    ) {
      parts.push("");
    }
    parts[parts.length - 1] += ch;
    if (ch === "(" || ch === "[") depth++;
    else if (ch === ")" || ch === "]") depth--;
  }
  return parts.filter(Boolean);
}

function pseudoArguments(pseudo) {
  const inner = pseudo.slice(pseudo.indexOf("(") + 1, -1);
  return splitTop(inner, ",").map((each) => splitTop(each, " >+~"));
}

function namesAnElement(compound) {
  return simpleSelectors(compound).some((part) => {
    if (/^[A-Za-z.#[&_\\-]/.test(part)) return true;
    if (part.startsWith(":is(") || part.startsWith(":where(")) {
      return pseudoArguments(part).every((each) => namesAnElement(each.at(-1)));
    }
    return false;
  });
}

function onlyHas(compound) {
  const alone = (part) =>
    part.startsWith(":has(") ||
    ((part.startsWith(":is(") ||
      part.startsWith(":where(") ||
      part.startsWith(":not(")) &&
      pseudoArguments(part).every((each) => each.length === 1 && onlyHas(each[0])));
  const parts = simpleSelectors(compound).filter((part) => part !== "*");
  return parts.length > 0 && parts.every(alone);
}

function scopeStartSelectors(preludeText) {
  const clean = normalizeWs(preludeText);
  const open = clean.indexOf("(");
  if (open === -1) return [];
  let depth = 0;
  for (let i = open; i < clean.length; i++) {
    if (clean[i] === "(") depth++;
    else if (clean[i] === ")") {
      depth--;
      if (depth === 0) {
        return splitTop(clean.slice(open + 1, i), ",");
      }
    }
  }
  return [];
}

export function stripArguments(selector) {
  let out = "";
  let depth = 0;
  let quote = null;
  for (const ch of selector.trim()) {
    if (quote) {
      if (ch === quote) quote = null;
    } else if (ch === '"' || ch === "'") {
      quote = ch;
    } else if (ch === "(" || ch === "[") {
      depth++;
      if (depth === 1) out += "_";
    } else if (ch === ")" || ch === "]") {
      depth--;
    } else if (depth === 0) {
      out += ch;
    }
  }
  return out;
}

// --- Shared selector boundary helpers (reused by JS DOM query rules) ---

function selectorTypeNames(selectorText) {
  const out = new Set();
  const tokens = parseValueTokens(selectorText);
  function visit(list) {
    let prev = null;
    for (const token of list) {
      if (
        token.type === "ident" &&
        !(prev && prev.type === "literal" && (prev.value === "." || prev.value === ":"))
      ) {
        out.add(token.value);
      }
      if (token.type === "function") visit(token.arguments);
      else if (token.type === "block" && token.open === "(") visit(token.content);
      prev = token;
    }
  }
  visit(tokens);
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

function classesInTokens(tokens, nested = true) {
  const out = [];
  let prev = null;
  for (const token of tokens) {
    if (
      token.type === "ident" &&
      prev &&
      prev.type === "literal" &&
      prev.value === "."
    ) {
      out.push(token.value);
    }
    if (nested) {
      if (token.type === "function")
        out.push(...classesInTokens(token.arguments, true));
      else if (token.type === "block" && token.open === "(")
        out.push(...classesInTokens(token.content, true));
    }
    prev = token;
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
  const selectors = splitTop(normalizeWs(preludeText), ",");
  for (const sel of selectors) {
    const stripped = stripArguments(sel);
    const compounds = splitTop(sel, " >+~");
    const joins = [...stripped.matchAll(/\s*([>+~])\s*|\s+/g)].map((m) => m[1] ?? " ");
    let within = false;
    let at = false;
    for (let idx = 0; idx < compounds.length; idx++) {
      const combinator = idx > 0 ? joins[idx - 1] : null;
      within = within || (at && (combinator === " " || combinator === ">"));
      const tokens = parseValueTokens(compounds[idx]);
      const own = new Set(classesInTokens(tokens, false));
      const hasIdiom = [...own].some((c) => AUTHORED_CLASSES.has(c));
      if (!within && !hasIdiom) {
        for (const name of classesInTokens(tokens, true)) {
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
  "--wa-",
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

function containsRawColour(tokens, lexer) {
  for (const token of tokens) {
    if (token.type === "hash") return true;
    if (token.type === "ident") {
      const lower = token.lowerValue;
      if (lower === "transparent" || lower === "currentcolor") continue;
      if (!lexer.matchType("system-color", lower).error) continue;
      if (!lexer.matchType("color", lower).error) return true;
      continue;
    }
    if (token.type === "function") {
      if (token.lowerName === "url") continue;
      if (
        !/currentcolor/i.test(token.raw) &&
        !lexer.matchType("color", token.raw).error
      ) {
        return true;
      }
      if (containsRawColour(token.arguments, lexer)) return true;
      continue;
    }
    if (token.type === "block") {
      if (containsRawColour(token.content, lexer)) return true;
    }
  }
  return false;
}

const themeColoursRule = {
  meta: { type: "problem", schema: [] },
  create(context) {
    const { sourceCode } = context;
    const { lexer } = sourceCode;
    let maskOnly = MASK_ONLY_PROPERTIES;
    return {
      StyleSheet() {
        maskOnly = maskOnlyFromConsumers(
          propertyConsumers([sourceCode.text]),
          MASK_ONLY_PROPERTIES,
        );
      },
      Atrule(node) {
        if (node.name.toLowerCase() !== "media" || !node.prelude) return;
        const prelude = normalizeWs(sourceCode.getText(node.prelude));
        if (prelude.includes("prefers-color-scheme")) {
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
        const val = declValueText(node, sourceCode);
        if (containsRawColour(parseValueTokens(val), lexer)) {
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
          list.push(parseValueTokens(declValueText(node, sourceCode)));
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
          return holders.every((tokens) => tokensOk(tokens, nextSeen));
        };
        const tokensOk = (tokens, seen) => {
          for (const token of tokens) {
            if (token.type === "literal" && token.value === "/") continue;
            if (token.type === "number" && token.value === 0) continue;
            if (
              token.type === "dimension" &&
              (token.value === 0 || (token.lowerUnit === "px" && token.value >= 999))
            )
              continue;
            if (
              token.type === "percentage" &&
              (token.value === 0 || token.value === 50 || token.value === 100)
            )
              continue;
            if (token.type === "ident" && RADIUS_KEYWORDS.has(token.lowerValue))
              continue;
            if (
              token.type === "function" &&
              ["var", "calc", "min", "max", "clamp"].includes(token.lowerName)
            ) {
              const names = varReadsFromTokens([token]);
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
          const val = declValueText(node, sourceCode);
          if (!tokensOk(parseValueTokens(val), new Set())) {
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
function hasRawMotion(tokens) {
  for (const token of tokens) {
    if (
      token.type === "dimension" &&
      (token.lowerUnit === "ms" || token.lowerUnit === "s") &&
      token.value !== 0
    ) {
      return true;
    }
    if (token.type === "function") {
      if (token.lowerName === "cubic-bezier") return true;
      if (hasRawMotion(token.arguments)) return true;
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
        const val = declValueText(node, sourceCode);
        if (hasRawMotion(parseValueTokens(val))) {
          context.report({
            node,
            message: `Raw motion timing or curve in \`${node.property}: ${val}\`; name a \`--lf-motion-*\` token.`,
          });
        }
      },
    };
  },
};

// 5. leaf-css/page-layer-z-index
const pageLayerZIndexRule = {
  meta: { type: "problem", schema: [] },
  create(context) {
    const { sourceCode } = context;
    const rel = relPosix(context.filename);
    return {
      Declaration(node) {
        if (node.property.toLowerCase() !== "z-index") return;
        const info = ancestorInfo(node, sourceCode);
        if (info.inKeyframes) return;
        const val = declValueText(node, sourceCode);
        const tokens = parseValueTokens(val);
        if (tokens.length !== 1 || tokens[0].type !== "number") return;
        const n = tokens[0].value;
        if (!Number.isInteger(n) || (n >= -1 && n <= 5)) return;
        if (
          rel === "browser/elements.css" &&
          info.selectors.every((s) => s === ":root > .lf-chrome")
        ) {
          return;
        }
        context.report({
          node,
          message: `Bare \`z-index: ${n}\` outside local stacking range \`-1..5\`; use a \`--lf-z-*\` token (styles/tokens.css) or stay within a local stacking context.`,
        });
      },
    };
  },
};

// 6. leaf-css/theme-lifts
const RAISE_TOKEN_RE = /var\(\s*--lf-raise-[123]\b/;

function boxShadowHasPositiveBlur(value) {
  for (const layer of splitTop(value, ",")) {
    const tokens = parseValueTokens(layer);
    if (tokens.some((t) => t.type === "ident" && t.lowerValue === "inset")) continue;
    const lengths = tokens.filter(
      (t) => t.type === "dimension" || (t.type === "number" && t.value === 0),
    );
    if (lengths.length >= 3 && lengths[2].value > 0) return true;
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
        const val = declValueText(node, sourceCode);
        if (RAISE_TOKEN_RE.test(val)) return;
        if (boxShadowHasPositiveBlur(val)) {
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

const AUTHORED_CLASS_RE = new RegExp(
  `\\.(?:${[...AUTHORED_CLASSES]
    .sort()
    .map((c) => c.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"))
    .join("|")})(?![\\w-])`,
  "g",
);

function isInterfaceContext(contexts) {
  let said = contexts.join(" ");
  let bare;
  while ((bare = said.replace(/:not\([^()]*\)/g, "")) !== said) said = bare;
  said = said.replace(AUTHORED_CLASS_RE, "");
  return /(?<![\w-])lf-/.test(said);
}

const FONT_VAR_RE = /^var\((--lf-font-[\w-]+)\)$/;

function declNamesAFont(decl, sourceCode) {
  if (decl.property.toLowerCase() !== "font") return false;
  const match = FONT_VAR_RE.exec(declValueText(decl, sourceCode));
  return Boolean(match && THEME_FONTS.has(match[1]));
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
        const reported = new Set();
        const report = (node) => {
          if (reported.has(node)) return;
          reported.add(node);
          context.report({
            node,
            message: `Font size \`${node.property}: ${declValueText(node, sourceCode)}\` neither names a token of styles/tokens.css nor scales the size it inherits.`,
          });
        };
        const scan = (node, tokens, isFont, through) => {
          for (let idx = 0; idx < tokens.length; idx++) {
            const token = tokens[idx];
            if (
              isFont &&
              idx > 0 &&
              tokens[idx - 1].type === "literal" &&
              tokens[idx - 1].value === "/"
            ) {
              continue; // line-height in `font` shorthand
            }
            if (
              (token.type === "dimension" && token.lowerUnit !== "em") ||
              (token.type === "ident" && PICKED_FONT_KEYWORDS.has(token.lowerValue))
            ) {
              report(node);
            } else if (token.type === "function" && token.lowerName === "var") {
              const args = token.arguments;
              const varName = args[0]?.value;
              const comma = args.findIndex(
                (t) => t.type === "literal" && t.value === ",",
              );
              if (comma !== -1) {
                scan(node, args.slice(comma + 1), isFont, through);
              }
              if (!varName || THEME_TOKENS.has(varName) || through.has(varName)) {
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
                  parseValueTokens(declValueText(holder, sourceCode)),
                  isFont,
                  nextThrough,
                );
              }
            } else if (token.type === "function") {
              scan(node, token.arguments, false, through);
            }
          }
        };
        for (const node of sizeDecls) {
          scan(
            node,
            parseValueTokens(declValueText(node, sourceCode)),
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

// 10. leaf-css/hover-media
// A tint, wash or ink that a rule draws under `:hover` stands under
// `@media (hover: hover)`: a finger leaves the control it tapped matching `:hover` until
// its next tap elsewhere, so an unguarded tint stays on the tapped control and reads as
// a state. A rule that pairs `:hover` with another state, such as a focus mark, splits
// its hover half out. A reveal (opacity, pointer events), a raise (z-index) and a rule
// that takes a paint away (`none`, `transparent`) are no tint, since a tap that leaves
// them standing shows nothing false.
//
// A transition or animation under `:hover` takes the same guard, and so does a custom
// property that a `transition*` or `animation*` value reads, such as
// `--lf-msg-control-fade`. On touch, a tapped control keeps matching `:hover`, so its
// transition stays on, and an element that mounts or unhides fades in again from its
// `@starting-style`. For the same reason, no transition or animation stands under
// `@media (hover: none)` or `not (hover: hover)`, where touch shows reveal controls at
// once.
const HOVER_PAINT_RE =
  /^(?:color|background(?:-color|-image)?|border(?:-[a-z-]+)?-color|border|box-shadow|outline(?:-color)?|text-decoration(?:-color)?|filter|fill|stroke)$/;

const isNoHoverMedia = (cond) =>
  splitTop(cond, ",").some(
    (branch) =>
      /\bnot\s*\(\s*hover\s*:\s*hover\s*\)/.test(branch) ||
      (branch.includes("hover: none") && !/\bnot\b/.test(branch)),
  );

const hoverMediaRule = {
  meta: { type: "problem", schema: [] },
  create(context) {
    const { sourceCode } = context;
    let motionVars = SHIPPED_MOTION_VARS;
    return {
      StyleSheet() {
        motionVars = motionVarsFromConsumers(
          propertyConsumers([sourceCode.text]),
          SHIPPED_MOTION_VARS,
        );
      },
      Block(block) {
        const info = ancestorInfo(block, sourceCode);
        if (info.inKeyframes) return;
        const hasHover = info.selectors.some((s) => s.includes(":hover"));
        const guarded = info.media.some(
          (cond) => cond.includes("hover: hover") && !cond.includes("not"),
        );
        const noHover = info.media.some(isNoHoverMedia);
        const unguardedHover = hasHover && !guarded;
        if (!unguardedHover && !noHover) return;
        for (const decl of block.children) {
          if (decl.type !== "Declaration") continue;
          const rawProp = decl.property;
          const prop = rawProp.toLowerCase();
          const val = declValueText(decl, sourceCode);
          if (
            unguardedHover &&
            HOVER_PAINT_RE.test(prop) &&
            val !== "none" &&
            val !== "transparent"
          ) {
            context.report({
              node: decl,
              message: `Hover paint \`${prop}: ${val}\` stands outside \`@media (hover: hover)\`, so a touch tap would leave it painted.`,
            });
            continue;
          }
          const isMotion =
            MOTION_PROPERTIES.has(prop) ||
            (rawProp.startsWith("--") && motionVars.has(rawProp));
          if (!isMotion || SUPPRESSED_MOTION_RE.test(val)) continue;
          if (noHover) {
            context.report({
              node: decl,
              message: `Motion \`${rawProp}: ${val}\` under \`@media (hover: none)\` or \`not (hover: hover)\` keeps reveal transitions active on touch and replays \`@starting-style\` fades on mount.`,
            });
          } else {
            context.report({
              node: decl,
              message: `Hover motion \`${rawProp}: ${val}\` stands outside \`@media (hover: hover)\`, so a sticky touch \`:hover\` keeps the motion active.`,
            });
          }
        }
      },
    };
  },
};

// 11. leaf-css/no-rounded-side-edge
const SIDE_BORDER_RE =
  /^border-(?:left|right|top|bottom|inline-start|inline-end|block-start|block-end)(?:-width)?$/;
const INSET_SHADOW_RE = /(?:^|,)\s*inset\s+(-?[\d.]+)(?:px)?\s+(-?[\d.]+)(?:px)?\s+0/g;
const ZERO_RADIUS_RE = /^(?:0(?:px)?\s*)+$/;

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
          const val = declValueText(decl, sourceCode);
          if (
            SIDE_BORDER_RE.test(prop) &&
            !val.includes("transparent") &&
            [...val.matchAll(/([\d.]+)px/g)].some((m) => Number(m[1]) >= 2)
          ) {
            hasEdge = true;
          } else if (prop === "box-shadow") {
            for (const m of val.matchAll(INSET_SHADOW_RE)) {
              if (Math.abs(Number(m[1])) >= 2 !== Math.abs(Number(m[2])) >= 2) {
                hasEdge = true;
              }
            }
          } else if (RADIUS_PROP_RE.test(prop) && !ZERO_RADIUS_RE.test(val)) {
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

// 12. leaf-css/has-typed-subject
// A `:has()` before a rule's subject requires a subject that names an element: a type,
// class, id or attribute. In Chromium, one rule anywhere whose `:has()` leads on to a
// subject naming none, as `.a:has(> b) > :not(c)`, `.a:has(> b) > *` and
// `.a:has(> b) :first-child` do, makes every write to an attribute another `:has()`
// reads restyle everything under the element whose `:has()` the write may change,
// whether or not the rule matched anything there. A pointer's hover and a margin row's
// selection are such writes. A pseudo-element Chromium draws in the element's own shadow
// tree, such as `::details-content`, `::placeholder` or `::file-selector-button`, names
// no element either; `::before`, `::after` and `::marker` stand for their element. A
// condition on the chrome root, `body` or `html` is re-evaluated on writes below it
// whatever the subject, which this rule doesn't catch.
//
// An `@scope` root is held to the same: `@scope (:has(> lf-toc))`, even under a
// container query that a page without a sidebar never meets, can make each style recalc
// in a Tab restyle the whole page. A root names its element by a class, id or attribute,
// not by a type alone: Chromium tests the root's `:has()` on every element of that type,
// so with `@scope (div:has(> lf-toc))` adding or removing a node inside any `div` can
// restyle the page. A root reaches only its subtree, never its later siblings.
const SHADOW_PSEUDO_RE = /::(details-content|placeholder|file-selector-button)\b/;

function isKeyedCompound(compound) {
  return simpleSelectors(compound).some((part) => {
    if (part[0] === "." || part[0] === "#" || part[0] === "[") return true;
    if (part.startsWith(":is(") || part.startsWith(":where(")) {
      return pseudoArguments(part).every((each) => isKeyedCompound(each.at(-1)));
    }
    return false;
  });
}

function hasUntypedAfterHas(selector) {
  const compounds = splitTop(selector, " >+~");
  const subject = compounds.at(-1);
  const before = compounds.slice(0, -1);
  if (before.some((c) => c.includes(":has(")) && !namesAnElement(subject)) return true;
  if (selector.includes(":has(") && SHADOW_PSEUDO_RE.test(subject)) return true;
  for (const compound of compounds) {
    for (const part of simpleSelectors(compound)) {
      if (
        part.startsWith(":is(") ||
        part.startsWith(":where(") ||
        part.startsWith(":not(")
      ) {
        const inner = part.slice(part.indexOf("(") + 1, -1);
        if (splitTop(inner, ",").some(hasUntypedAfterHas)) return true;
      }
    }
  }
  return false;
}

const hasTypedSubjectRule = {
  meta: { type: "problem", schema: [] },
  create(context) {
    const { sourceCode } = context;
    return {
      Atrule(node) {
        if (node.name.toLowerCase() !== "scope" || !node.prelude) return;
        for (const selector of scopeStartSelectors(sourceCode.getText(node.prelude))) {
          const compounds = splitTop(selector, " >+~");
          const subject = compounds.at(-1);
          const before = compounds.slice(0, -1);
          if (onlyHas(subject) && !before.some(namesAnElement)) {
            context.report({
              node,
              message: `Name an element in \`@scope (${selector})\` instead of a bare \`:has()\`.`,
            });
          } else if (
            compounds.some((c) => c.includes(":has(") && !isKeyedCompound(c))
          ) {
            context.report({
              node,
              message: `Key \`@scope (${selector})\` by a class, id, or attribute rather than a type alone.`,
            });
          }
        }
      },
      Rule(node) {
        const info = ancestorInfo(node, sourceCode);
        if (info.inKeyframes) return;
        for (const selector of info.selectors) {
          if (hasUntypedAfterHas(selector)) {
            context.report({
              node: node.prelude ?? node,
              message: `Name an element in the subject after \`:has()\` in \`${selector}\` (Chromium restyles everything under the \`:has()\` anchor otherwise).`,
            });
          }
        }
      },
    };
  },
};

// 13. leaf-css/no-has-focus
// No `:has()` reads where focus is, by `:focus`, `:focus-visible` or a mark
// `browser/runtime/dom/focus-paint.js` writes. In Chromium, a `:has()` reading focus
// makes each focus move restyle what lies under every element whose `:has()` the move
// might change, and the whole page wherever any rule, an author's included, puts a
// `:has()` before a subject naming no element (`leaf-css/has-typed-subject`).
//
// A rule for focus anywhere in a box reads the box's `data-lf-focus-within` or
// `data-lf-focus-visible-within` in the box's own compound. A rule for one control's
// focus reads the box that control names with `--lf-focus-box` (`browser/base.css`),
// which focus-paint.js marks `data-lf-control-focus` and
// `data-lf-control-focus-visible`.
//
// Reading such a mark in a compound before the subject has a cost of its own, which no
// rule here checks. Chromium answers a change to a state that a compound before the
// subject reads by restyling every element under the changed one that the subject could
// match, whether or not the rule matches there. Focus marks every ancestor of the focused
// element, `main` included, and Go-to marks `body`, so a subject naming only a type, as
// `td` or `a` does, restyles every cell or link on the page as focus enters `main`. What
// the box holds names a class only it carries (`packages/default/styles/toc.css`, the
// map's words), or asks the box for a property the box sets by a style query on a
// container the box names (`browser/styles/components/prose-face.css`, the sticky row
// names). The query leaves what the box holds alone only while no style under the
// container depends on it; once one does, Chromium restyles everything under the
// container when the property changes. An inherited property restyles everything the box
// holds when it changes, and so does an explicit `inherit` on each element between the
// box and its readers.
const READS_FOCUS_RE = /data-lf-[\w-]*focus|:focus/;

function hasArguments(selector) {
  const args = [];
  let at = selector.indexOf(":has(");
  while (at !== -1) {
    let depth = 0;
    let end = at + 4;
    for (; end < selector.length; end++) {
      const ch = selector[end];
      if (ch === "(" || ch === "[") depth++;
      else if (ch === ")" || ch === "]") {
        depth--;
        if (depth === 0) break;
      }
    }
    args.push(selector.slice(at + 5, end));
    at = selector.indexOf(":has(", at + 5);
  }
  return args;
}

const noHasFocusRule = {
  meta: { type: "problem", schema: [] },
  create(context) {
    const { sourceCode } = context;
    const checkSelector = (node, selector) => {
      if (hasArguments(selector).some((arg) => READS_FOCUS_RE.test(arg))) {
        context.report({
          node,
          message: `No \`:has()\` may read focus state (\`${selector}\`); name the box with \`--lf-focus-box\` and read its \`data-lf-control-focus\` marks.`,
        });
      }
    };
    return {
      Atrule(node) {
        if (node.name.toLowerCase() !== "scope" || !node.prelude) return;
        for (const sel of scopeStartSelectors(sourceCode.getText(node.prelude))) {
          checkSelector(node, sel);
        }
      },
      Rule(node) {
        const info = ancestorInfo(node, sourceCode);
        if (info.inKeyframes) return;
        for (const sel of info.selectors) checkSelector(node.prelude ?? node, sel);
      },
    };
  },
};

// 14. leaf-css/has-sibling-rare-subject
// A `:has()` that reads its element's later siblings, as `:has(~ b)` does, names that
// element by a class, id or attribute, a custom element's tag, `html` or `body`, or
// reaches it through a `:where()` whose ancestor does, as
// `aside:where(.layout-sidebar > *)` does. Chromium flags every later sibling of each
// element it asks such a `:has()` of, and on each write to an attribute some `:has()`
// reads walks back from a flagged element through every earlier sibling and restyles
// each one some `:has()` names as its subject. Asked of every child of `main`, as
// `:where(main > *):has(~ [data-lf-views="parts"])` would ask it, it makes each focus
// move restyle every block before the focused one; a style query on `main` answers the
// same question for far less.
function isRareCompound(compound) {
  return simpleSelectors(compound).some((part) => {
    if (part[0] === "." || part[0] === "#" || part[0] === "[") return true;
    if (part === "html" || part === "body" || part === ":root") return true;
    if (/^[A-Za-z]/.test(part) && part.includes("-")) return true;
    if (part.startsWith(":is(") || part.startsWith(":where(")) {
      const inner = part.slice(part.indexOf("(") + 1, -1);
      return splitTop(inner, ",").every((each) =>
        splitTop(each, " >+~").some(isRareCompound),
      );
    }
    return false;
  });
}

function hasUnkeyedSiblingWalk(selector) {
  for (const compound of splitTop(selector, " >+~")) {
    for (const part of simpleSelectors(compound)) {
      if (
        !(
          part.startsWith(":is(") ||
          part.startsWith(":where(") ||
          part.startsWith(":not(") ||
          part.startsWith(":has(")
        )
      ) {
        continue;
      }
      const args = splitTop(part.slice(part.indexOf("(") + 1, -1), ",");
      if (part.startsWith(":has(") && !isRareCompound(compound)) {
        if (args.some((each) => each.startsWith("~"))) return true;
      }
      for (const each of args) {
        if (hasUnkeyedSiblingWalk(each.replace(/^[~+>\s]+/, ""))) return true;
      }
    }
  }
  return false;
}

const hasSiblingRareSubjectRule = {
  meta: { type: "problem", schema: [] },
  create(context) {
    const { sourceCode } = context;
    return {
      Rule(node) {
        const info = ancestorInfo(node, sourceCode);
        if (info.inKeyframes) return;
        for (const sel of info.selectors) {
          if (hasUnkeyedSiblingWalk(sel)) {
            context.report({
              node: node.prelude ?? node,
              message: `Name the element \`:has(~ …)\` is asked of by a class, id, attribute, or custom tag in \`${sel}\`.`,
            });
          }
        }
      },
    };
  },
};

// 15. leaf-css/selector-subject-key
// A rule should cost only the elements it could style. Chromium files each rule under
// one id, class, attribute or type its subject names, and skips a rule at once for an
// element whose ancestors lack the key an ancestor compound names; a rule filed under
// none it matches against every element it restyles. A key counts alone, in an `:is()`
// or `:where()` of one selector, or in a nested rule's `&` when the rule it stands in has
// one selector. A list names none, so `:is(.a, .b)`, `:where(p, li)` and `&::after`
// under two selectors each cost every element a match, where Firefox, which files a list
// under each member, pays nothing for them. Write each member as a selector of its own,
// as `.a, .b`. Where a lighter member must keep the list's weight, name the key at no
// weight before the list, as `:where(.a):is(.a, .b[x])`, and in a nested rule under a
// list name one, as `&:where(.a)::after`. Or give the rule an ancestor that names one,
// as `:where(svg) :where(:not(foreignObject *))` does; `html`, `body` and `main` stand
// over every element, so they filter nothing. A subject that can name no key, such as
// `*` or a frame's edge trims (`browser/styles/components/rendered.css`), has no list to
// split, so this rule leaves it alone; write one only for what every element needs.
//
// The ancestor filter is a Bloom filter, so an ancestor's key passes over a rule only
// where its hash misses the bits the element's ancestors set: `[data-lf-turn="user"]`
// alone can match those bits on every row of a page, where naming `.lf-margin-face`
// beside it lets the filter reject the rule. Chromium's selector stats, not this rule,
// measure what a rule costs.
//
// A subject a general sibling combinator (`~`) leads to names an ancestor key too, or
// every element its key matches reads back over all its earlier siblings, which costs a
// code block's thousands of token or line spans the square of their count.
function compoundKeys(compound) {
  const head = compound.split("::")[0];
  return simpleSelectors(head).filter((part) => {
    if (/^[A-Za-z.#[]/.test(part) || part.startsWith(":host")) return true;
    if (part.startsWith(":is(") || part.startsWith(":where(")) {
      const args = pseudoArguments(part);
      return args.length === 1 && compoundKeys(args[0].at(-1)).length > 0;
    }
    return false;
  });
}

function isListedSubject(compound) {
  if (compoundKeys(compound).length > 0) return false;
  const head = compound.split("::")[0];
  return simpleSelectors(head).some((part) => {
    if (!(part.startsWith(":is(") || part.startsWith(":where("))) return false;
    const args = pseudoArguments(part);
    if (args.length > 1 && args.every((each) => compoundKeys(each.at(-1)).length > 0)) {
      return true;
    }
    return args.length === 1 && isListedSubject(args[0].at(-1));
  });
}

function ancestorCompounds(selector) {
  const compounds = splitTop(selector, " >+~");
  const joins = [...stripArguments(selector).matchAll(/\s*([>+~])\s*|\s+/g)].map(
    (m) => m[1] ?? " ",
  );
  const out = [];
  for (let i = 0; i < compounds.length - 1; i++) {
    if (joins[i] !== "+" && joins[i] !== "~") out.push(compounds[i]);
  }
  return out;
}

function isFilteredAncestor(compound) {
  return compoundKeys(compound).some(
    (part) => part !== "html" && part !== "body" && part !== "main",
  );
}

const selectorSubjectKeyRule = {
  meta: { type: "problem", schema: [] },
  create(context) {
    const { sourceCode } = context;
    return {
      Rule(node) {
        const info = ancestorInfo(node, sourceCode);
        if (info.inKeyframes) return;
        for (const sel of info.selectors) {
          const compounds = splitTop(sel, " >+~");
          const subject = compounds.at(-1);
          const hasFiltered = ancestorCompounds(sel).some(isFilteredAncestor);
          if (isListedSubject(subject) && !hasFiltered) {
            context.report({
              node: node.prelude ?? node,
              message: `Subject of \`${sel}\` is keyed only through a list; split into separate selectors or name a key first.`,
            });
          }
          const joins = [...stripArguments(sel).matchAll(/\s*([>+~])\s*|\s+/g)].map(
            (m) => m[1] ?? " ",
          );
          if (joins.at(-1) === "~" && !hasFiltered) {
            context.report({
              node: node.prelude ?? node,
              message: `General sibling combinator in \`${sel}\` lacks a filtered ancestor key; name the siblings' parent.`,
            });
          }
        }
      },
    };
  },
};

// 16. leaf-css/widget-shadow-scoped
const NAMED_WIDGET_RE = /(?<![\w-])lf-|:host\b/;

const widgetShadowScopedRule = {
  meta: { type: "problem", schema: [] },
  create(context) {
    const { sourceCode } = context;
    return {
      Rule(node) {
        const info = ancestorInfo(node, sourceCode);
        if (info.inKeyframes) return;
        // If any enclosing `@scope` names `lf-` or `:host`, every inner rule is scoped.
        if (info.scopes.some((s) => NAMED_WIDGET_RE.test(s))) return;
        // Check expanded selectors: if an enclosing rule already named `lf-` or `:host`,
        // every expanded selector includes it.
        for (const sel of info.selectors) {
          if (!NAMED_WIDGET_RE.test(sel)) {
            context.report({
              node: node.prelude ?? node,
              message: `Rule \`${sel}\` in a sheet shared with the document must name an \`lf-\` element/class or \`:host\`.`,
            });
          }
        }
      },
    };
  },
};

// 17. leaf-css/kernel-no-package-tag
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

// 18. leaf-css/kernel-no-coined-class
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

// 19. leaf-css/layout-style-isolation
const LAYOUT_CLASS_RE = new RegExp(`\\b(${[...LAYOUT_CLASSES].sort().join("|")})\\b`);

const layoutStyleIsolationRule = {
  meta: { type: "problem", schema: [] },
  create(context) {
    const { sourceCode } = context;
    const rel = relPosix(context.filename);
    const isLayouts = rel === "browser/layouts.css";
    const checkText = (node, text) => {
      if (!isLayouts && LAYOUT_CLASS_RE.test(text)) {
        context.report({
          node,
          message: `Layout class read outside \`browser/layouts.css\` in \`${text}\`.`,
        });
      }
    };
    return {
      Rule(node) {
        const info = ancestorInfo(node, sourceCode);
        if (info.inKeyframes) return;
        for (const sel of info.selectors) checkText(node.prelude ?? node, sel);
      },
      Atrule(node) {
        if (node.name.toLowerCase() !== "scope" || !node.prelude) return;
        checkText(node.prelude, normalizeWs(sourceCode.getText(node.prelude)));
      },
      Declaration(node) {
        if (!isLayouts || ancestorInfo(node, sourceCode).inKeyframes) return;
        const prop = node.property.toLowerCase();
        if (
          prop.startsWith("font") ||
          prop === "letter-spacing" ||
          prop === "line-height"
        ) {
          context.report({
            node,
            message: `\`browser/layouts.css\` owns placement, not type (\`${prop}\`).`,
          });
        }
      },
    };
  },
};

// 20. leaf-css/reduced-motion-owner
const reducedMotionOwnerRule = {
  meta: { type: "problem", schema: [] },
  create(context) {
    const { sourceCode } = context;
    const isState = relPosix(context.filename) === "browser/state.css";
    return {
      Declaration(node) {
        const info = ancestorInfo(node, sourceCode);
        if (info.inKeyframes) return;
        const reduced = info.media.some((m) => REDUCED_MOTION_RE.test(m));
        if (!reduced) return;
        const prop = node.property.toLowerCase();
        if (prop !== "animation" && prop !== "animation-name") return;
        const val = declValueText(node, sourceCode);
        if (/(?:^|\s)none(?:\s|$)/.test(val)) {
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
        if (!info.media.some((m) => m.includes("prefers-reduced-motion"))) return;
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

// 21. leaf-css/responsive-query
// Responsive size queries (`@media` and `@container`) use font-relative `rem`/`em`
// units and Media Queries Level 4 range syntax (`width >= 44rem`, `height >= 30rem`)
// so breakpoints stay aligned under zoom and browser text-size settings and read in one
// syntax across the codebase. With `{ disallowMediaWidth: true }` (Layouts and widget
// packages), viewport `@media` width/inline-size queries are also refused so components
// and Layouts adapt to the container holding them rather than the window (`browser/AGENTS.md`,
// `extending-leaf.md`). Viewport `height` / `block-size` stays allowed because
// `inline-size` containers cannot answer height queries.
const LEGACY_SIZE_FEATURE_RE = /^(?:min|max)-(?:width|height|inline-size|block-size)$/;
const SIZE_FEATURE_RE = /^(?:(?:min|max)-)?(?:width|height|inline-size|block-size)$/;
const INLINE_WIDTH_FEATURE_RE = /^(?:(?:min|max)-)?(?:width|inline-size)$/;
const ALLOWED_BREAKPOINT_UNITS = new Set(["rem", "em"]);

function collectDimensions(node, out = []) {
  if (!node || typeof node !== "object") return out;
  if (node.type === "Dimension") {
    out.push(node);
    return out;
  }
  if (Array.isArray(node.children)) {
    for (const child of node.children) collectDimensions(child, out);
  }
  return out;
}

const responsiveQueryRule = {
  meta: {
    type: "problem",
    schema: [
      {
        type: "object",
        properties: { disallowMediaWidth: { type: "boolean" } },
        additionalProperties: false,
      },
    ],
  },
  create(context) {
    const disallowMediaWidth = Boolean(context.options[0]?.disallowMediaWidth);

    function checkUnits(kind, nodes) {
      for (const node of nodes) {
        for (const dim of collectDimensions(node)) {
          if (!ALLOWED_BREAKPOINT_UNITS.has(dim.unit.toLowerCase())) {
            context.report({
              node: dim,
              message: `Use font-relative \`rem\` or \`em\` units instead of \`${dim.value}${dim.unit}\` in \`@${kind}\` size queries so breakpoints scale with text size.`,
            });
          }
        }
      }
    }

    function checkMediaWidth(node, kind, name) {
      if (
        disallowMediaWidth &&
        kind === "media" &&
        INLINE_WIDTH_FEATURE_RE.test(name)
      ) {
        context.report({
          node,
          message: `Query \`@container\` instead of viewport \`@media\` width (\`${name}\`) in widgets and Layouts so they adapt to the box that holds them.`,
        });
      }
    }

    return {
      Feature(node) {
        if (node.kind !== "media" && node.kind !== "container") return;
        const name = node.name.toLowerCase();
        if (!SIZE_FEATURE_RE.test(name)) return;
        checkMediaWidth(node, node.kind, name);
        if (LEGACY_SIZE_FEATURE_RE.test(name)) {
          context.report({
            node,
            message: `Use range syntax (such as \`(width >= ...)\` or \`(width <= ...)\`) instead of legacy \`${name}\` in \`@${node.kind}\` queries.`,
          });
        }
        checkUnits(node.kind, [node.value]);
      },
      FeatureRange(node) {
        if (node.kind !== "media" && node.kind !== "container") return;
        const operands = [node.left, node.middle, node.right].filter(Boolean);
        const feature = operands.find(
          (o) => o.type === "Identifier" && SIZE_FEATURE_RE.test(o.name.toLowerCase()),
        );
        if (!feature) return;
        const name = feature.name.toLowerCase();
        checkMediaWidth(node, node.kind, name);
        checkUnits(
          node.kind,
          operands.filter((o) => o !== feature),
        );
      },
    };
  },
};

// 22. leaf-css/has-named-anchor
// When a DOM write may have changed what a `:has()` answers, Firefox restyles each
// element round the write that it has asked the `:has()` of (its anchors), and what the
// rule's selector reaches from them, without asking the `:has()` again. Two forms make
// nearly every element an anchor, so that each write, such as a line a widget draws,
// restyles boxes the rule never styles, on every page that loads the sheet:
// - Inside `@scope`, a compound that asks `:has()` without naming its element by a
//   type, class, id or attribute before the `:has()`. Firefox treats `:scope`, written
//   or implied, as matching any element while it checks whether two elements may share
//   a style and while it works out what a write changed. A name written after the
//   `:has()` comes too late, since Firefox tests a compound's parts in order.
// - A subject that asks `:has()` without naming its element, where a compound of the
//   `:has()` names no element, as `:not(…)` or `*` alone doesn't. Firefox tests a
//   subject against every element the rule's ancestors admit, and such a compound lets
//   any written element be one the `:has()` reads. Where the `:has()` names an element
//   in every compound, most writes can't change its answer (one inserted between two
//   siblings it names still can), so an unnamed subject asking it restyles far less,
//   and this rule leaves it alone.
// Name the element at no weight where the rule's weight matters, as
// `:scope:where(lf-options):has(…)` does, or have the element's owner paint the fact on
// it, as delivery paints which of a box's children are panes (`data-lf-panes`,
// `revision_delivery.py`).

// Each `:has()` a compound asks: the compound reported, the part of it before the
// `:has()`, the `:has()`'s arguments, and whether the compound is the rule's subject.
// In an `:is()`, `:where()` or `:not()` argument, the last compound stands for the
// element of the compound around it, and the others for other elements.
function hasAnchors(compound, { before = "", subject, shown = compound }) {
  const found = [];
  const parts = simpleSelectors(compound.split("::")[0]);
  parts.forEach((part, i) => {
    const head = before + parts.slice(0, i).join("");
    if (part.startsWith(":has(")) {
      found.push({ shown, head, args: splitTop(part.slice(5, -1), ","), subject });
    } else if (/^:(is|where|not)\(/.test(part)) {
      for (const each of splitTop(part.slice(part.indexOf("(") + 1, -1), ",")) {
        const inner = splitTop(each, " >+~");
        found.push(...hasAnchors(inner.at(-1), { before: head, subject, shown }));
        for (const other of inner.slice(0, -1)) {
          found.push(...hasAnchors(other, { subject: false }));
        }
      }
    }
  });
  return found;
}

// Whether a selector names `:scope`, outside attribute selectors and strings.
const SCOPE_RE = /:scope\b/;
const namesScope = (selector) =>
  SCOPE_RE.test(selector.replace(/\[[^\]]*\]|"[^"]*"|'[^']*'/g, ""));

function unnamedHasAnchors(selector, scoped) {
  const compounds = splitTop(selector, " >+~");
  return compounds
    .flatMap((compound, i) =>
      hasAnchors(compound, { subject: i === compounds.length - 1 }),
    )
    .filter(({ head, args, subject }) => {
      // An `&` left in a rule standing directly in `@scope` is the scope's root.
      if (namesAnElement(head.replaceAll("&", ":scope"))) return false;
      if (scoped) return true;
      return (
        subject &&
        args.some((arg) =>
          splitTop(arg.replace(/^[>+~\s]+/, ""), " >+~").some(
            (each) => !namesAnElement(each),
          ),
        )
      );
    })
    .map(({ shown }) => shown);
}

const hasNamedAnchorRule = {
  meta: { type: "problem", schema: [] },
  create(context) {
    const { sourceCode } = context;
    return {
      Rule(node) {
        const info = ancestorInfo(node, sourceCode);
        if (info.inKeyframes) return;
        const inScope = sourceCode
          .getAncestors(node)
          .some(
            (each) => each.type === "Atrule" && each.name.toLowerCase() === "scope",
          );
        for (const sel of info.selectors) {
          const scoped = inScope || namesScope(sel);
          for (const anchor of new Set(unnamedHasAnchors(sel, scoped))) {
            context.report({
              node: node.prelude ?? node,
              message: scoped
                ? `Name the element \`${anchor}\` asks \`:has()\` of by a type, class, id or attribute before the \`:has()\`: Firefox treats \`:scope\` as any element, so every element can become an anchor that a write restyles.`
                : `Name the element \`${anchor}\` asks \`:has()\` of, or an element in each compound of the \`:has()\`: Firefox asks a subject's \`:has()\` of every element the rule's ancestors admit, and an unnamed compound lets every write restyle them.`,
            });
          }
        }
      },
    };
  },
};

export const cssRules = {
  "property-prefix": propertyPrefixRule,
  "theme-colours": themeColoursRule,
  "theme-radii": themeRadiiRule,
  "theme-motion": themeMotionRule,
  "reduced-motion-owner": reducedMotionOwnerRule,
  "page-layer-z-index": pageLayerZIndexRule,
  "theme-lifts": themeLiftsRule,
  "interface-font": interfaceFontRule,
  "font-size-token": fontSizeTokenRule,
  "ring-placement": ringPlacementRule,
  "hover-media": hoverMediaRule,
  "no-rounded-side-edge": noRoundedSideEdgeRule,
  "has-typed-subject": hasTypedSubjectRule,
  "no-has-focus": noHasFocusRule,
  "has-sibling-rare-subject": hasSiblingRareSubjectRule,
  "has-named-anchor": hasNamedAnchorRule,
  "selector-subject-key": selectorSubjectKeyRule,
  "widget-shadow-scoped": widgetShadowScopedRule,
  "kernel-no-package-tag": kernelNoPackageTagRule,
  "kernel-no-coined-class": kernelNoCoinedClassRule,
  "layout-style-isolation": layoutStyleIsolationRule,
  "responsive-query": responsiveQueryRule,
};

export const cssPlugin = { rules: cssRules };
