/**
 * Pure-JS CSS custom-property provenance and unguarded `var()` analysis.
 *
 * CSS declarations are read from the comment-stripped `@csstools` syntax tree
 * and JS string/template tokens are scanned with `acorn.tokenizer` so comments
 * and `getPropertyValue()` reads never masquerade as definitions.
 *
 * Pure TypeScript functions: zero Effect, zero `node:*`.
 */
import {
  type ComponentValue,
  isFunctionNode,
  isSimpleBlockNode,
} from "@csstools/css-parser-algorithms";
import * as acorn from "acorn";
import {
  buildLineIndex,
  type CssBlockItem,
  type CssLocation,
  type CssRuleNode,
  componentStartOffset,
  cssDeclarations,
  isIdent,
  meaningfulValues,
  parseCssBlockContents,
  parseStylesheet,
} from "./css";
import type { SourceFinding } from "./urls";

export interface PropertySet {
  readonly names: ReadonlySet<string>;
  readonly prefixes: ReadonlyArray<string>;
}

const HAS_CUSTOM_PROP_RE = /--[A-Za-z0-9_]/;
const CUSTOM_PROP_RE = /^--[\w-]+$/;
const INLINE_DECL_RE = /(--[\w-]+)\s*:/g;
const PREFIX_RE = /(--[\w-]+)$/;

/**
 * Custom properties defined in one CSS stylesheet via `--name: ...` declarations
 * or `@property --name` rules (comments stripped; `@supports` preludes excluded).
 */
export const extractCssSetProperties = (css: string): ReadonlySet<string> => {
  const names = new Set<string>();
  if (!HAS_CUSTOM_PROP_RE.test(css)) return names;

  const walk = (nodes: ReadonlyArray<CssBlockItem | CssRuleNode>): void => {
    for (const node of nodes) {
      if (node.type === "declaration") {
        if (node.name.startsWith("--")) names.add(node.name);
      } else if (node.type === "at-rule") {
        if (node.lowerName === "property") {
          const first = meaningfulValues(node.prelude)[0];
          if (
            first !== undefined &&
            isIdent(first) &&
            first.value[4].value.startsWith("--")
          ) {
            names.add(first.value[4].value);
          }
        }
        if (node.content !== undefined) {
          walk(parseCssBlockContents(node.content));
        }
      } else if (node.type === "qualified-rule") {
        walk(parseCssBlockContents(node.content));
      }
    }
  };
  walk(parseStylesheet(css));
  return names;
};

/**
 * Custom properties written by one JS module, tokenized with `acorn` so JS
 * comments and `getPropertyValue("--...")` reads are excluded:
 * - any whole `--name` string or template token (covering `setProperty`,
 *   helpers, constants, `["--anchor-width", ...]`, `CSS.registerProperty`, and
 *   object keys like `.style({ "--prop": ... })`),
 * - inline CSS declarations (`--name:`) inside string or template tokens, and
 * - when `includePrefixes` is true, template literal prefixes right before
 *   `${...}` (`` `--lf-shot-${name}` ``). `browser/` omits prefixes because its
 *   dynamic templates include CSS anchor names (`--lf-a${id}`) that would
 *   otherwise mask unrelated unset `--lf-a*` tokens.
 */
export const extractJsSetProperties = (
  source: string,
  includePrefixes = false,
): PropertySet => {
  const names = new Set<string>();
  const prefixes = new Set<string>();
  if (!HAS_CUSTOM_PROP_RE.test(source)) {
    return { names, prefixes: [] };
  }

  let prev2Label = "";
  let prev2Value: unknown;
  let prev1Label = "";
  let prev1Value: unknown;

  try {
    for (const raw of acorn.tokenizer(source, {
      ecmaVersion: "latest",
      sourceType: "module",
      allowHashBang: true,
    })) {
      const label = raw.type.label;
      const value = (raw as { readonly value?: unknown }).value;

      if ((label === "string" || label === "template") && typeof value === "string") {
        const isPropertyRead =
          label === "string" &&
          prev1Label === "(" &&
          prev2Label === "name" &&
          prev2Value === "getPropertyValue";
        if (!isPropertyRead && CUSTOM_PROP_RE.test(value)) {
          names.add(value);
        }
        for (const match of value.matchAll(INLINE_DECL_RE)) {
          names.add(match[1]!);
        }
      } else if (
        includePrefixes &&
        label === "${" &&
        prev1Label === "template" &&
        typeof prev1Value === "string"
      ) {
        const prefixMatch = PREFIX_RE.exec(prev1Value);
        if (prefixMatch !== null) prefixes.add(prefixMatch[1]!);
      }

      prev2Label = prev1Label;
      prev2Value = prev1Value;
      prev1Label = label;
      prev1Value = value;
    }
  } catch {
    // Non-JS or unparsable fragments contribute whatever was tokenized cleanly.
  }

  return { names, prefixes: [...prefixes].sort() };
};

/** Combine custom properties and prefixes across typed CSS and JS source files. */
export const collectSetProperties = (
  sources: ReadonlyArray<{ readonly kind: "css" | "js"; readonly text: string }>,
  includeJsPrefixes = false,
): PropertySet => {
  const names = new Set<string>();
  const prefixes = new Set<string>();
  for (const { kind, text } of sources) {
    if (kind === "css") {
      for (const name of extractCssSetProperties(text)) names.add(name);
    } else {
      const extracted = extractJsSetProperties(text, includeJsPrefixes);
      for (const name of extracted.names) names.add(name);
      for (const prefix of extracted.prefixes) prefixes.add(prefix);
    }
  }
  return { names, prefixes: [...prefixes].sort() };
};

export const mergePropertySets = (a: PropertySet, b: PropertySet): PropertySet => {
  const names = new Set<string>(a.names);
  for (const name of b.names) names.add(name);
  const prefixes = [...new Set([...a.prefixes, ...b.prefixes])].sort();
  return { names, prefixes };
};

export const hasProperty = (props: PropertySet, name: string): boolean =>
  props.names.has(name) || props.prefixes.some((prefix) => name.startsWith(prefix));

/**
 * Each `var(--name)` in a declaration's value that computes to nothing, as
 * `{ name, row }`: one with no fallback whose name `isSet` refuses.
 *
 * A fallback is read only when its own `var()`'s primary name is unset, since a
 * browser substitutes it only then. Rule preludes (such as `@supports (color:
 * var(--probe))`) test syntax rather than reading the property and are skipped.
 */
export const unguardedReads = (
  css: string,
  isSet: (name: string) => boolean,
): Array<{ readonly name: string; readonly row: number }> => {
  const found: Array<{ readonly name: string; readonly row: number }> = [];
  let toLoc: ((offset: number) => CssLocation) | undefined;
  const lineOf = (offset: number): number => {
    toLoc ??= buildLineIndex(css);
    return toLoc(offset).row;
  };

  const visitValues = (cvs: ReadonlyArray<ComponentValue>): void => {
    for (const cv of cvs) {
      if (isFunctionNode(cv) && cv.getName().toLowerCase() === "var") {
        const args = meaningfulValues(cv.value);
        const first = args[0];
        if (first !== undefined && isIdent(first)) {
          const name = first.value[4].value;
          if (isSet(name)) continue;
          if (args.length === 1) {
            found.push({ name, row: lineOf(componentStartOffset(cv)) });
            continue;
          }
        }
        visitValues(cv.value);
      } else if (isSimpleBlockNode(cv) || isFunctionNode(cv)) {
        visitValues(cv.value);
      }
    }
  };

  for (const declaration of cssDeclarations(parseStylesheet(css))) {
    visitValues(declaration.value);
  }
  return found;
};

/** Format one `unset-property` advice finding. */
export const formatUnsetPropertyFinding = (
  sheet: string,
  property: string,
  rows: ReadonlyArray<number>,
): SourceFinding => ({
  code: "unset-property",
  severity: "advice",
  values: { sheet, property, rows: [...rows] },
  text:
    `${sheet} reads ${property} with no fallback on line${rows.length > 1 ? "s" : ""} ` +
    `${rows.join(", ")}, and no sheet or module in Leaf, the package or its layer sets it, ` +
    "so each declaration reading it computes to nothing; read a theme token " +
    '(extending-leaf.md, "Themes, styling, and Leaf\'s chrome"), set the property, or give a fallback',
});
