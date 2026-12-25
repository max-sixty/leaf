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

const SHIPPED_CONSUMERS = propertyConsumers(
  SHIPPED_CSS_FILES.map((file) => fs.readFileSync(file, "utf8")),
);
const MASK_ONLY_PROPERTIES = maskOnlyFromConsumers(SHIPPED_CONSUMERS);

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

// 5. leaf-css/theme-lifts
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
            // Insets on two opposite sides, such as a highlight above and a lip below,
            // mould the whole box rather than edge one side of it.
            const insets = [...val.matchAll(INSET_SHADOW_RE)].map((m) => [
              Number(m[1]),
              Number(m[2]),
            ]);
            hasEdge ||= insets.some(([x, y]) => {
              const across = Math.abs(x) >= 2;
              if (across === Math.abs(y) >= 2) return false;
              return !insets.some(([u, v]) => (across ? u * x : v * y) < 0);
            });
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

// 13. leaf-css/prefer-dvh
const HEIGHT_PROP_RE = /^(?:min-|max-)?(?:height|block-size)$/;

function containsFullVh(tokens) {
  for (const token of tokens) {
    if (token.type === "dimension" && token.lowerUnit === "vh" && token.value === 100) {
      return true;
    }
    if (token.type === "function" && containsFullVh(token.arguments)) return true;
    if (token.type === "block" && containsFullVh(token.content)) return true;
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
        const val = declValueText(node, sourceCode);
        if (containsFullVh(parseValueTokens(val))) {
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
const SUPPRESSED_OUTLINE_RE = /^(?:none|0(?:px)?)$/i;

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
        )
          return;
        const val = declValueText(node, sourceCode);
        if (prop !== "outline-color" && SUPPRESSED_OUTLINE_RE.test(val)) return;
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

export const cssPlugin = { rules: cssRules };
