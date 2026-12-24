/**
 * Canonical pure-JS CSS convention and selector-cost linter shared by
 * `leaf package check` and repository checks.
 *
 * Built over `@csstools/css-tokenizer` and `@csstools/css-parser-algorithms` via
 * `server/source/css.ts` with exact 1-based source line numbers.
 * Pure TypeScript functions: zero Effect, zero `node:*`.
 */
import {
  type ComponentValue,
  isFunctionNode,
  isSimpleBlockNode,
  isTokenNode,
  isWhitespaceNode,
  walk as walkCssValues,
} from "@csstools/css-parser-algorithms";
import { TokenType } from "@csstools/css-tokenizer";
import {
  buildLineIndex,
  type CssBlockItem,
  type CssDeclaration,
  type CssLocation,
  type CssRuleNode,
  componentStartOffset,
  cssDeclarations,
  isDelim,
  isIdent,
  isTokenType,
  meaningfulValues,
  parseCssBlockContents,
  parseStylesheet,
  serializeComponentValues,
  tokenizeCss,
} from "./css";
import type { SourceFinding } from "./urls";

const MOTION_PROPERTY_RE =
  /^(?:animation(?:-(?:delay|duration|name|timing-function))?|transition(?:-(?:delay|duration|property|timing-function))?)$/;
const NO_MOTION_RE = /^(?:none|0(?:m?s)?)(?:\s*,\s*(?:none|0(?:m?s)?))*$/i;
const HOVER_PAINT_RE =
  /^(?:color|background(?:-color|-image)?|border(?:-[a-z-]+)?-color|border|box-shadow|outline(?:-color)?|text-decoration(?:-color)?|filter|fill|stroke)$/;
const NO_HOVER_RE = /\bnot\s*\(\s*hover\s*:\s*hover\s*\)|^(?!.*\bnot\b).*hover: none/;
const SIZE_FEATURE_RE = /^(?:(?:min|max)-)?(?:width|height|inline-size|block-size)$/;
const TYPOGRAPHY_RE = /^(?:font|(?:letter-spacing|line-height)$)/;
const SHADOW_PSEUDO_RE = /^::(?:details-content|placeholder|file-selector-button)\b/;
const FROM_END_RE = /^:(?:nth-last-child|nth-last-of-type|last-of-type)\b/;
const DEFINED_RE = /(?<!:):defined\b/i;
const WS_RE = /\s+/g;
const NAMED_WIDGET_RE = /(?<![\w-])lf-|:host\b/;
const LAYOUT_CLASS_RE = /\.(layout-[a-z-]+)/g;

// --- Selectors ---

interface Part {
  readonly text: string;
  readonly pseudo: string;
  readonly lists: ReadonlyArray<Selector>;
}

interface Compound {
  readonly join: string;
  readonly parts: ReadonlyArray<Part>;
}

type Selector = ReadonlyArray<Compound>;

const MATCHES_PSEUDOS: ReadonlySet<string> = new Set(["is", "where"]);
const TAKES_SELECTORS: ReadonlySet<string> = new Set([
  "is",
  "where",
  "not",
  "nth-child",
  "nth-last-child",
  "has",
  "host",
  "host-context",
  "slotted",
]);
const OWN_THROUGH_NOT: ReadonlySet<string> = new Set(["is", "where", "not"]);
const ROOT_SELECTOR_NAMES: ReadonlySet<string> = new Set([
  ":root",
  "html",
  ".lf-chrome",
]);

const isSelectorErrorToken = (cv: ComponentValue): boolean =>
  isTokenNode(cv) &&
  (cv.value[0] === TokenType.BadString ||
    cv.value[0] === TokenType.BadURL ||
    cv.value[0] === TokenType.CloseCurly ||
    cv.value[0] === TokenType.CloseSquare ||
    cv.value[0] === TokenType.CloseParen ||
    cv.value[0] === TokenType.EOF);

const splitCommas = (
  cvs: ReadonlyArray<ComponentValue>,
): Array<Array<ComponentValue>> => {
  const groups: Array<Array<ComponentValue>> = [[]];
  for (const cv of cvs) {
    if (isTokenType(cv, TokenType.Comma)) {
      groups.push([]);
    } else {
      groups[groups.length - 1]!.push(cv);
    }
  }
  return groups;
};

const serializeNormalized = (cvs: ReadonlyArray<ComponentValue>): string =>
  serializeComponentValues(cvs).replace(WS_RE, " ").trim();

const parsePart = (written: ReadonlyArray<ComponentValue>): Part => {
  const text = serializeComponentValues(written);
  const first = written[0];
  const named = written[written.length - 1];
  if (
    first === undefined ||
    named === undefined ||
    !isTokenType(first, TokenType.Colon)
  ) {
    return { text, pseudo: "", lists: [] };
  }
  if (!isFunctionNode(named)) {
    const pseudo = isIdent(named) ? named.value[4].value.toLowerCase() : "";
    return { text, pseudo, lists: [] };
  }
  const pseudo = named.getName().toLowerCase();
  if (!TAKES_SELECTORS.has(pseudo)) {
    return { text, pseudo, lists: [] };
  }
  let taken: ReadonlyArray<ComponentValue> = named.value;
  if (pseudo.startsWith("nth-")) {
    const ofIndex = taken.findIndex(
      (cv) => isIdent(cv) && cv.value[4].value.toLowerCase() === "of",
    );
    taken = ofIndex >= 0 ? taken.slice(ofIndex + 1) : [];
  }
  return { text, pseudo, lists: parseSelectors(taken) };
};

const parseSelector = (cvs: ReadonlyArray<ComponentValue>): Selector => {
  const compounds: Array<Compound> = [];
  let join = "";
  let parts: Array<Part> = [];

  const close = (combinator: string): string => {
    if (parts.length > 0) {
      compounds.push({ join, parts });
      parts = [];
      return combinator;
    }
    return combinator !== " " ? combinator : join;
  };

  let i = 0;
  while (i < cvs.length) {
    const cv = cvs[i++]!;
    if (isWhitespaceNode(cv)) {
      join = close(" ");
    } else if (
      isTokenNode(cv) &&
      cv.value[0] === TokenType.Delim &&
      (cv.value[4].value === ">" ||
        cv.value[4].value === "+" ||
        cv.value[4].value === "~")
    ) {
      join = close(cv.value[4].value);
    } else if (!isSelectorErrorToken(cv)) {
      const written: Array<ComponentValue> = [cv];
      while (i < cvs.length) {
        const last = written[written.length - 1]!;
        if (!isDelim(last, ".") && !isTokenType(last, TokenType.Colon)) break;
        written.push(cvs[i++]!);
      }
      parts.push(parsePart(written));
    }
  }
  close("");
  return compounds;
};

const parseSelectors = (cvs: ReadonlyArray<ComponentValue>): Array<Selector> =>
  splitCommas(cvs)
    .map(parseSelector)
    .filter((sel) => sel.length > 0);

/** Parse one selector string into its compounds (`css_lint.py:selector_tree`). */
const selectorTree = (text: string): Selector => parseSelector(tokenizeCss(text).cvs);

const expandSelectors = (
  prelude: ReadonlyArray<ComponentValue>,
  parents: ReadonlyArray<string>,
): Array<string> => {
  const written = splitCommas(prelude)
    .map(serializeNormalized)
    .filter((text) => text.length > 0);
  if (parents.length === 0) return written;
  const alone = parents.length === 1 && selectorTree(parents[0]!).length === 1;
  const outer = alone ? parents[0]! : `:is(${parents.join(", ")})`;
  return written.map((one) =>
    one.includes("&") ? one.replaceAll("&", outer) : `${outer} ${one}`,
  );
};

function* everyPart(parts: ReadonlyArray<Part>): Generator<Part> {
  for (const part of parts) {
    yield part;
    for (const selector of part.lists) {
      for (const compound of selector) {
        yield* everyPart(compound.parts);
      }
    }
  }
}

const namesElement = (
  parts: ReadonlyArray<Part>,
  test: (part: Part) => boolean,
  options?: { readonly lists?: boolean; readonly anywhere?: boolean },
): boolean => {
  const allowLists = options?.lists ?? true;
  const anywhere = options?.anywhere ?? false;

  const named = (selector: Selector): boolean => {
    const slice = anywhere ? selector : selector.slice(-1);
    return slice.some((compound) => namesElement(compound.parts, test, options));
  };

  return parts.some(
    (part) =>
      test(part) ||
      (MATCHES_PSEUDOS.has(part.pseudo) &&
        (part.lists.length === 1 || (allowLists && part.lists.length > 0)) &&
        part.lists.every(named)),
  );
};

const isElementPart = (part: Part): boolean =>
  part.text.length > 0 && !"*&:".includes(part.text[0]!);

const isKeyPart = (part: Part): boolean =>
  part.text.length > 0 && ".#[".includes(part.text[0]!);

const isRarePart = (part: Part): boolean =>
  isKeyPart(part) ||
  part.text === "html" ||
  part.text === "body" ||
  part.text === ":root" ||
  (isElementPart(part) && part.text.includes("-"));

const isFiledPart = (part: Part): boolean =>
  isElementPart(part) || part.pseudo.startsWith("host");

const isFilterPart = (part: Part): boolean =>
  isFiledPart(part) &&
  part.text !== "html" &&
  part.text !== "body" &&
  part.text !== "main";

const isListedSubject = (parts: ReadonlyArray<Part>): boolean =>
  !namesElement(parts, isFiledPart, { lists: false }) &&
  parts.some(
    (part) =>
      MATCHES_PSEUDOS.has(part.pseudo) &&
      part.lists.length > 0 &&
      (part.lists.length === 1
        ? isListedSubject(part.lists[0]![part.lists[0]!.length - 1]!.parts)
        : part.lists.every((each) =>
            namesElement(each[each.length - 1]!.parts, isFiledPart, { lists: false }),
          )),
  );

const readsFocus = (parts: ReadonlyArray<Part>): boolean => {
  for (const part of everyPart(parts)) {
    if (part.pseudo.startsWith("focus")) return true;
  }
  return false;
};

function* ownParts(
  parts: ReadonlyArray<Part>,
  through: ReadonlySet<string>,
): Generator<Part> {
  for (const part of parts) {
    yield part;
    if (through.has(part.pseudo)) {
      for (const selector of part.lists) {
        yield* ownParts(selector[selector.length - 1]!.parts, through);
      }
    }
  }
}

interface HasUse {
  readonly head: ReadonlyArray<Part>;
  readonly parts: ReadonlyArray<Part>;
  readonly has: Part;
  readonly shown: string;
  readonly after: ReadonlyArray<Compound>;
}

function* collectHasUses(
  selector: Selector,
  head: ReadonlyArray<Part> = [],
  others: ReadonlyArray<Part> = [],
  after: ReadonlyArray<Compound> = [],
  shown = "",
): Generator<HasUse> {
  const last = selector[selector.length - 1]!;
  for (const compound of selector) {
    const isSubject = compound === last;
    const before = isSubject ? head : [];
    const beside = isSubject ? others : [];
    const then = isSubject ? after : [...after, last];
    const written = compound.parts.map((p) => p.text).join("");
    const text = (isSubject ? shown : "") || written;
    for (let at = 0; at < compound.parts.length; at++) {
      const part = compound.parts[at]!;
      const asked = [...before, ...compound.parts.slice(0, at)];
      if (part.pseudo === "has") {
        yield {
          head: asked,
          parts: [...beside, ...compound.parts],
          has: part,
          shown: text,
          after: then,
        };
        continue;
      }
      const rest = [
        ...beside,
        ...compound.parts.slice(0, at),
        ...compound.parts.slice(at + 1),
      ];
      for (const inner of part.lists) {
        yield* collectHasUses(inner, asked, rest, then, text);
      }
    }
  }
}

const isHasOnRoot = (use: HasUse): boolean => {
  const names = new Set<string>();
  for (const part of ownParts(use.parts, MATCHES_PSEUDOS)) {
    names.add(part.text);
  }
  for (const rootName of ROOT_SELECTOR_NAMES) {
    if (names.has(rootName)) return true;
  }
  return (
    names.has("body") &&
    !use.has.lists.every(
      (asked) =>
        asked.length === 1 &&
        asked[0]!.join === ">" &&
        namesElement(asked[0]!.parts, isRarePart, { anywhere: true }),
    )
  );
};

const isUnguardedChildHas = (use: HasUse): boolean =>
  use.after.length > 0 &&
  use.has.lists.some((asked) => asked[0]!.join === ">") &&
  !namesElement(use.parts, isRarePart, { anywhere: true }) &&
  !use.head.some(
    (part) =>
      part.pseudo === "has" && !part.lists.some((asked) => asked[0]!.join.length > 0),
  );

interface RawFault {
  readonly code: CssLintCode;
  readonly values: Record<string, unknown>;
}

const selectorFaults = (
  selector: Selector,
  scopedInput: boolean,
  keyed: boolean,
): Array<RawFault> => {
  if (selector.length === 0) return [];
  const faults: Array<RawFault> = [];
  const uses = [...collectHasUses(selector)];
  const subject = selector[selector.length - 1]!.parts;
  const ancestors: Array<ReadonlyArray<Part>> = [];
  for (let i = 0; i + 1 < selector.length; i++) {
    const nextJoin = selector[i + 1]!.join;
    if (nextJoin !== "+" && nextJoin !== "~") {
      ancestors.push(selector[i]!.parts);
    }
  }
  const filtered = ancestors.some((each) =>
    namesElement(each, isFilterPart, { anywhere: true }),
  );

  // css-has-typed-subject
  if (
    uses.some((use) =>
      use.after.some((then) => !namesElement(then.parts, isElementPart)),
    ) ||
    (uses.length > 0 && subject.some((part) => SHADOW_PSEUDO_RE.test(part.text)))
  ) {
    faults.push({ code: "css-has-typed-subject", values: { kind: "after-has" } });
  }
  if (
    uses.some(
      (use) =>
        use.after.length > 0 &&
        use.has.lists.some((asked) => {
          const tail = asked[asked.length - 1]!.parts;
          return tail.length === 1 && tail[0]!.text === "*" && tail[0]!.pseudo === "";
        }),
    )
  ) {
    faults.push({ code: "css-has-typed-subject", values: { kind: "any-argument" } });
  }
  if (uses.some(isHasOnRoot)) {
    faults.push({ code: "css-has-typed-subject", values: { kind: "root-has" } });
  }
  if (uses.some(isUnguardedChildHas)) {
    faults.push({
      code: "css-has-typed-subject",
      values: { kind: "unguarded-child-has" },
    });
  }

  // css-highlight-keyed
  if (
    subject.some((part) => part.pseudo === "highlight") &&
    !filtered &&
    !namesElement(subject, isFilterPart, { lists: false })
  ) {
    faults.push({ code: "css-highlight-keyed", values: {} });
  }

  // css-focus-ancestor-type
  if (
    ancestors.some(readsFocus) &&
    !namesElement(subject, isRarePart, { anywhere: true })
  ) {
    faults.push({ code: "css-focus-ancestor-type", values: {} });
  }

  // css-from-end-position
  if (
    [...ownParts(subject, OWN_THROUGH_NOT)].some((part) =>
      FROM_END_RE.test(part.text),
    ) &&
    !filtered &&
    !namesElement(subject, isRarePart, { anywhere: true })
  ) {
    faults.push({ code: "css-from-end-position", values: {} });
  }

  // css-no-has-focus
  if (uses.some((use) => use.after.length > 0 && readsFocus([use.has]))) {
    faults.push({ code: "css-no-has-focus", values: {} });
  }

  // css-has-sibling-subject
  if (
    uses.some(
      (use) =>
        use.has.lists.some((asked) => asked[0]!.join === "~") &&
        !namesElement(use.parts, isRarePart, { anywhere: true }),
    )
  ) {
    faults.push({ code: "css-has-sibling-subject", values: {} });
  }

  // css-has-named-anchor
  let scoped = scopedInput;
  if (!scoped) {
    outer: for (const compound of selector) {
      for (const part of everyPart(compound.parts)) {
        if (part.pseudo === "scope") {
          scoped = true;
          break outer;
        }
      }
    }
  }
  const seenAnchors = new Set<string>();
  for (const use of uses) {
    if (namesElement(use.head, isElementPart)) continue;
    const unguardedSubject =
      use.after.length === 0 &&
      use.has.lists.some((asked) =>
        asked.some((each) => !namesElement(each.parts, isElementPart)),
      );
    if (!scoped && !unguardedSubject) continue;
    if (seenAnchors.has(use.shown)) continue;
    seenAnchors.add(use.shown);
    faults.push({
      code: "css-has-named-anchor",
      values: { anchor: use.shown, scoped },
    });
  }

  // css-selector-subject-key
  if (
    keyed &&
    !ancestors.some((each) =>
      namesElement(each, isFilterPart, { lists: false, anywhere: true }),
    )
  ) {
    if (isListedSubject(subject)) {
      faults.push({
        code: "css-selector-subject-key",
        values: { kind: "listed-subject" },
      });
    }
    if (selector[selector.length - 1]!.join === "~") {
      faults.push({
        code: "css-selector-subject-key",
        values: { kind: "sibling-unfiltered" },
      });
    }
  }

  return faults;
};

const scopeFaults = (start: Selector): Array<RawFault> => {
  const faults: Array<RawFault> = [];
  const uses = [...collectHasUses(start)];
  if (uses.some((use) => !namesElement(use.parts, isKeyPart))) {
    faults.push({
      code: "css-has-typed-subject",
      values: { kind: "scope-unkeyed-has" },
    });
  }
  if (uses.some(isHasOnRoot)) {
    faults.push({ code: "css-has-typed-subject", values: { kind: "root-has" } });
  }
  if (uses.some((use) => readsFocus([use.has]))) {
    faults.push({ code: "css-no-has-focus", values: {} });
  }
  return faults;
};

// --- Declarations, motion variables, layout classes, and queries ---

const isMotionDeclaration = (
  declaration: CssDeclaration,
  motionVars: ReadonlySet<string>,
): boolean =>
  MOTION_PROPERTY_RE.test(declaration.lowerName) || motionVars.has(declaration.name);

/** Custom properties consumed transitively by any CSS motion property. */
export const motionVarsFromCss = (
  texts: ReadonlyArray<string>,
  seed: ReadonlySet<string> = new Set(),
): ReadonlySet<string> => {
  const readers: Array<{
    readonly declaration: CssDeclaration;
    readonly reads: ReadonlyArray<string>;
  }> = [];
  for (const text of texts) {
    for (const declaration of cssDeclarations(parseStylesheet(text))) {
      const reads: Array<string> = [];
      walkCssValues(declaration.value as Array<ComponentValue>, ({ node }) => {
        if (isFunctionNode(node) && node.getName().toLowerCase() === "var") {
          const ident = node.value.find(isIdent);
          if (ident !== undefined) reads.push(ident.value[4].value);
        }
      });
      if (reads.length > 0) readers.push({ declaration, reads });
    }
  }
  const found = new Set<string>(seed);
  let size = -1;
  while (size !== found.size) {
    size = found.size;
    for (const { declaration, reads } of readers) {
      if (isMotionDeclaration(declaration, found)) {
        for (const name of reads) found.add(name);
      }
    }
  }
  return found;
};

/**
 * Extract Layout class names (`.layout-[a-z-]+`) owned by `browser/layouts.css`
 * from its comment-stripped CSS serialization.
 */
export const extractLayoutClasses = (layoutsCss: string): Array<string> => {
  const serialized = serializeComponentValues(tokenizeCss(layoutsCss).cvs);
  return [
    ...new Set([...serialized.matchAll(LAYOUT_CLASS_RE)].map((m) => m[1]!)),
  ].sort();
};

const isParenBlock = (cv: ComponentValue): boolean =>
  isSimpleBlockNode(cv) && cv.startToken[0] === TokenType.OpenParen;

const queryFaults = (
  tokens: ReadonlyArray<ComponentValue>,
  atRule: string,
  byWidth: boolean,
  lineOf: (offset: number) => number,
): Array<{ readonly line: number; readonly values: Record<string, unknown> }> => {
  const found: Array<{
    readonly line: number;
    readonly values: Record<string, unknown>;
  }> = [];
  for (const block of tokens) {
    if (!isSimpleBlockNode(block) || block.startToken[0] !== TokenType.OpenParen) {
      continue;
    }
    if (block.value.some(isParenBlock)) {
      found.push(...queryFaults(block.value, atRule, byWidth, lineOf));
      continue;
    }
    const feature = block.value.find(
      (cv) => isIdent(cv) && SIZE_FEATURE_RE.test(cv.value[4].value.toLowerCase()),
    );
    if (feature === undefined || !isIdent(feature)) continue;
    const name = feature.value[4].value.toLowerCase();
    const featureLine = lineOf(componentStartOffset(feature));
    if (
      !byWidth &&
      atRule !== "container" &&
      (name.endsWith("width") || name.endsWith("inline-size"))
    ) {
      found.push({ line: featureLine, values: { kind: "media-width", feature: name } });
    }
    if (
      (name.startsWith("min-") || name.startsWith("max-")) &&
      block.value.some((cv) => isTokenType(cv, TokenType.Colon))
    ) {
      found.push({
        line: featureLine,
        values: { kind: "legacy-feature", feature: name },
      });
    }
    walkCssValues(block.value as Array<ComponentValue>, ({ node: cv }) => {
      if (isTokenNode(cv) && cv.value[0] === TokenType.Dimension) {
        const lowerUnit = cv.value[4].unit.toLowerCase();
        if (lowerUnit !== "rem" && lowerUnit !== "em") {
          found.push({
            line: lineOf(componentStartOffset(cv)),
            values: { kind: "unit", unit: cv.value[1] },
          });
        }
      }
    });
  }
  return found;
};

const declarationFaults = (
  declaration: CssDeclaration,
  hover: boolean,
  media: ReadonlyArray<string>,
  motionVars: ReadonlySet<string>,
): Array<RawFault> => {
  const faults: Array<RawFault> = [];
  const name = declaration.lowerName;
  const value = serializeNormalized(declaration.value);

  const noHover = media.some((query) =>
    query.split(",").some((branch) => NO_HOVER_RE.test(branch)),
  );
  const unguarded =
    hover &&
    !media.some((query) => query.includes("hover: hover") && !query.includes("not"));

  if (unguarded && HOVER_PAINT_RE.test(name)) {
    if (value !== "none" && value !== "transparent") {
      faults.push({
        code: "css-hover-media",
        values: { kind: "hover-paint", property: name, value },
      });
    }
  } else if (
    (unguarded || noHover) &&
    isMotionDeclaration(declaration, motionVars) &&
    !NO_MOTION_RE.test(value)
  ) {
    faults.push({
      code: "css-hover-media",
      values: {
        kind: noHover ? "no-hover-motion" : "hover-motion",
        property: declaration.name,
        value,
      },
    });
  }

  if (name === "z-index") {
    const items = meaningfulValues(declaration.value);
    const single = items.length === 1 ? items[0] : undefined;
    if (
      single !== undefined &&
      isTokenNode(single) &&
      single.value[0] === TokenType.Number
    ) {
      const numeric = single.value[4].value;
      if (!(numeric >= -1 && numeric <= 5)) {
        faults.push({
          code: "css-page-layer-z-index",
          values: { value: single.value[1] },
        });
      }
    }
  }

  return faults;
};

// --- Finding formatting ---

type CssLintCode =
  | "css-responsive-query"
  | "css-layout-isolation"
  | "css-page-layer-z-index"
  | "css-hover-media"
  | "css-has-typed-subject"
  | "css-highlight-keyed"
  | "css-focus-ancestor-type"
  | "css-from-end-position"
  | "css-no-has-focus"
  | "css-has-sibling-subject"
  | "css-has-named-anchor"
  | "css-selector-subject-key"
  | "css-widget-shadow-scoped"
  | "css-no-defined-pseudo";

const formatCssLintText = (
  code: CssLintCode,
  v: Readonly<Record<string, unknown>>,
): string => {
  const sheet = String(v["sheet"]);
  const line = String(v["line"]);
  switch (code) {
    case "css-responsive-query": {
      const kind = String(v["kind"]);
      if (kind === "media-width") {
        return `${sheet}:${line}: query \`@container\` instead of viewport \`@media\` width (\`${String(v["feature"])}\`) so widgets and Layouts adapt to the box that holds them`;
      }
      if (kind === "legacy-feature") {
        return `${sheet}:${line}: use range syntax (such as \`(width >= ...)\`) instead of legacy \`${String(v["feature"])}\` in \`@${String(v["at_rule"])}\` queries`;
      }
      return `${sheet}:${line}: use font-relative \`rem\` or \`em\` units instead of \`${String(v["unit"])}\` in \`@${String(v["at_rule"])}\` size queries so breakpoints scale with text size`;
    }
    case "css-layout-isolation": {
      if (v["kind"] === "layout-class") {
        return `${sheet}:${line}: \`${String(v["subject"])}\` reads a Layout class outside \`layouts.css\`; adapt to theme tokens and \`@container\` queries instead`;
      }
      if (v["kind"] === "layout-typography") {
        return `${sheet}:${line}: \`layouts.css\` owns placement, not type (\`${String(v["subject"])}\`)`;
      }
      return `${sheet}:${line}: avoid \`:host-context()\` in \`${String(v["subject"])}\`; adapt to theme tokens and \`@container\` queries instead`;
    }
    case "css-page-layer-z-index":
      return `${sheet}:${line}: bare \`z-index: ${String(v["value"])}\` outside local stacking range \`-1..5\`; keep z-index inside a local stacking context (\`isolation: isolate\`) or use a \`--lf-z-*\` token`;
    case "css-hover-media": {
      const kind = String(v["kind"]);
      const property = String(v["property"]);
      const value = String(v["value"]);
      if (kind === "hover-paint") {
        return `${sheet}:${line}: hover paint \`${property}: ${value}\` stands outside \`@media (hover: hover)\`, so a touch tap leaves it painted`;
      }
      if (kind === "no-hover-motion") {
        return `${sheet}:${line}: motion \`${property}: ${value}\` under \`@media (hover: none)\` or \`not (hover: hover)\` keeps reveal transitions active on touch`;
      }
      return `${sheet}:${line}: hover motion \`${property}: ${value}\` stands outside \`@media (hover: hover)\`, so a sticky touch \`:hover\` keeps the motion active`;
    }
    case "css-has-typed-subject": {
      const kind = String(v["kind"]);
      const selector = String(v["selector"]);
      if (kind === "after-has") {
        return `${sheet}:${line}: name an element in the subject after \`:has()\` in \`${selector}\` so Chromium does not restyle the whole \`:has()\` subtree on attribute writes`;
      }
      if (kind === "any-argument") {
        return `${sheet}:${line}: name what \`:has()\` looks for instead of \`*\` in \`${selector}\`, or Firefox searches the whole box for the subject each time any element joins or leaves it`;
      }
      if (kind === "scope-unkeyed-has") {
        return `${sheet}:${line}: key \`@scope (${selector})\` by a class, id, or attribute, not by a type or \`:has()\` alone`;
      }
      if (kind === "root-has") {
        return `${sheet}:${line}: avoid \`:has()\` on \`:root\`, \`html\`, \`body\`, or \`.lf-chrome\` in \`${selector}\` (except a direct-child \`body:has(> .keyed)\`); carry the state on the styled container or \`.lf-chrome\` instead`;
      }
      return `${sheet}:${line}: \`:has(> …)\` before a later compound on an unkeyed container in \`${selector}\` needs a keyed container or an earlier descendant \`:has()\` guard`;
    }
    case "css-highlight-keyed":
      return `${sheet}:${line}: key \`::highlight()\` by an element or filtered ancestor in \`${String(v["selector"])}\``;
    case "css-focus-ancestor-type":
      return `${sheet}:${line}: focus state in an ancestor compound before a type-only subject in \`${String(v["selector"])}\` restyles every matching element on focus moves; key the subject with a class, id, attribute, or custom tag`;
    case "css-from-end-position":
      return `${sheet}:${line}: from-end positional pseudo in \`${String(v["selector"])}\` needs a keyed or custom subject or a filtered ancestor`;
    case "css-no-has-focus":
      return `${sheet}:${line}: \`:has()\` reads focus state only in the rule's subject compound, with nothing after it (\`.box:has(> .x:focus-visible)\`): \`${String(v["selector"])}\``;
    case "css-has-sibling-subject":
      return `${sheet}:${line}: name the element \`:has(~ …)\` is asked of by a class, id, attribute, or custom tag in \`${String(v["selector"])}\``;
    case "css-has-named-anchor":
      return v["scoped"] === true
        ? `${sheet}:${line}: name the element \`${String(v["anchor"])}\` asks \`:has()\` of by a type, class, id, or attribute before \`:has()\` so Firefox does not test every element as an anchor`
        : `${sheet}:${line}: name the element \`${String(v["anchor"])}\` asks \`:has()\` of, or an element in each compound inside \`:has()\`, so Firefox does not restyle unrelated siblings on writes`;
    case "css-selector-subject-key":
      return v["kind"] === "listed-subject"
        ? `${sheet}:${line}: subject of \`${String(v["selector"])}\` is keyed only through a list; split into separate selectors or name a key first`
        : `${sheet}:${line}: general sibling combinator in \`${String(v["selector"])}\` lacks a filtered ancestor key; name the siblings' parent`;
    case "css-widget-shadow-scoped":
      return `${sheet}:${line}: rule \`${String(v["selector"])}\` in \`widget-shadow.css\` must name an \`lf-\` element/class or \`:host\``;
    case "css-no-defined-pseudo":
      return `${sheet}:${line}: avoid \`:defined\` in \`${String(v["selector"])}\` — Leaf widgets render through \`Seat\` rather than custom-element upgrades; match \`[data-lf-rendered]\` instead`;
  }
};

export interface CssLintOptions {
  readonly disallowMediaWidth?: boolean;
  readonly isPackage?: boolean;
  readonly isLayoutsCss?: boolean;
  readonly checkSelectorSubjectKey?: boolean;
  readonly checkWidgetShadowScoped?: boolean;
  readonly onlyRules?: ReadonlySet<string>;
  readonly motionVars?: ReadonlySet<string>;
  readonly layoutClasses?: ReadonlyArray<string>;
}

/** Run Leaf's canonical CSS rules on one stylesheet. */
export const lintCss = (
  css: string,
  sheet: string,
  options?: CssLintOptions,
): Array<SourceFinding> => {
  const disallowMediaWidth = options?.disallowMediaWidth ?? false;
  const isPackage = options?.isPackage ?? true;
  const isLayoutsCss = options?.isLayoutsCss ?? false;
  const checkSelectorSubjectKey = options?.checkSelectorSubjectKey ?? false;
  const checkWidgetShadowScoped = options?.checkWidgetShadowScoped ?? false;
  const onlyRules = options?.onlyRules;
  const motionVars = options?.motionVars ?? motionVarsFromCss([css]);
  const layoutClassRe =
    options?.layoutClasses !== undefined && options.layoutClasses.length > 0
      ? new RegExp(`\\b(${options.layoutClasses.join("|")})\\b`)
      : undefined;

  let toLoc: ((offset: number) => CssLocation) | undefined;
  const lineOf = (offset: number): number => {
    toLoc ??= buildLineIndex(css);
    return toLoc(offset).row;
  };

  const findings: Array<SourceFinding> = [];
  const add = (
    code: CssLintCode,
    line: number,
    values: Record<string, unknown>,
  ): void => {
    if (onlyRules !== undefined && !onlyRules.has(code)) return;
    const allValues = { sheet, line, ...values };
    findings.push({
      code,
      severity: "advice",
      values: allValues,
      text: formatCssLintText(code, allValues),
    });
  };

  const checkText = (text: string, line: number): void => {
    if (!isLayoutsCss && layoutClassRe !== undefined && layoutClassRe.test(text)) {
      add("css-layout-isolation", line, { kind: "layout-class", subject: text });
    }
    if (DEFINED_RE.test(text)) {
      add("css-no-defined-pseudo", line, { selector: text });
    }
  };

  const checkSelector = (
    text: string,
    line: number,
    scopes: ReadonlyArray<string>,
  ): void => {
    checkText(text, line);
    if (isPackage && text.includes(":host-context(")) {
      add("css-layout-isolation", line, { kind: "host-context", subject: text });
    }
    const tree = selectorTree(text);
    for (const fault of selectorFaults(
      tree,
      scopes.length > 0,
      checkSelectorSubjectKey,
    )) {
      const named = Object.hasOwn(fault.values, "anchor") ? {} : { selector: text };
      add(fault.code, line, { ...fault.values, ...named });
    }
    if (
      checkWidgetShadowScoped &&
      ![text, ...scopes].some((candidate) => NAMED_WIDGET_RE.test(candidate))
    ) {
      add("css-widget-shadow-scoped", line, { selector: text });
    }
  };

  const walk = (
    nodes: ReadonlyArray<CssBlockItem | CssRuleNode>,
    selectors: ReadonlyArray<string>,
    media: ReadonlyArray<string> = [],
    scopes: ReadonlyArray<string> = [],
  ): void => {
    const hover = selectors.some((text) => text.includes(":hover"));
    for (const node of nodes) {
      if (node.type === "error") continue;
      const line = lineOf(node.offset);
      if (node.type === "declaration") {
        for (const fault of declarationFaults(node, hover, media, motionVars)) {
          add(fault.code, line, fault.values);
        }
        if (isLayoutsCss && TYPOGRAPHY_RE.test(node.lowerName)) {
          add("css-layout-isolation", line, {
            kind: "layout-typography",
            subject: node.lowerName,
          });
        }
      } else if (node.type === "qualified-rule") {
        const inner = expandSelectors(node.prelude, selectors);
        for (const text of inner) {
          checkSelector(text, line, scopes);
        }
        walk(parseCssBlockContents(node.content), inner, media, scopes);
      } else if (!node.lowerName.endsWith("keyframes")) {
        const keyword = node.lowerName;
        const prelude = serializeNormalized(node.prelude);
        if (keyword === "media" || keyword === "import" || keyword === "container") {
          for (const fault of queryFaults(
            node.prelude,
            keyword,
            !disallowMediaWidth,
            lineOf,
          )) {
            add("css-responsive-query", fault.line, {
              at_rule: keyword,
              ...fault.values,
            });
          }
        }
        if (keyword === "scope") {
          checkText(prelude, line);
          const start = node.prelude.find(isParenBlock);
          if (start !== undefined && isSimpleBlockNode(start)) {
            for (const each of splitCommas(start.value)) {
              const text = serializeNormalized(each);
              for (const fault of scopeFaults(selectorTree(text))) {
                add(fault.code, line, { selector: text, ...fault.values });
              }
            }
          }
        }
        if (node.content !== undefined) {
          walk(
            parseCssBlockContents(node.content),
            selectors,
            keyword === "media" ? [...media, prelude] : media,
            keyword === "scope" ? [...scopes, prelude] : scopes,
          );
        }
      }
    }
  };

  walk(parseStylesheet(css), []);
  return findings;
};
