/**
 * Pure-JS CSS Syntax Level 3 readers over `@csstools/css-tokenizer` and
 * `@csstools/css-parser-algorithms`.
 *
 * All parsing and analysis stay plain TypeScript functions with exact 1-based
 * `(row, column)` source locations derived from token offsets and zero `node:*`
 * imports.
 */
import {
  type ComponentValue,
  type SimpleBlockNode,
  type TokenNode,
  isFunctionNode,
  isSimpleBlockNode,
  isTokenNode,
  isWhitespaceNode,
  parseListOfComponentValues,
} from "@csstools/css-parser-algorithms";
import {
  type CSSToken,
  ParseErrorMessage,
  type TokenAtKeyword,
  type TokenIdent,
  type TokenString,
  TokenType,
  isTokenAtKeyword,
  isTokenIdent,
  isTokenString,
  tokenize,
} from "@csstools/css-tokenizer";
import { Result, Schema } from "effect";

export interface CssLocation {
  readonly row: number;
  readonly column: number;
}

export const CssFindingSchema = Schema.Struct({
  code: Schema.Literals(["css-syntax", "css-dropped"]),
  severity: Schema.Literals(["error", "warning"]),
  values: Schema.Struct({
    sheet: Schema.String,
    row: Schema.Int,
    column: Schema.Int,
    message: Schema.String,
  }),
  text: Schema.String,
}).annotate({ identifier: "CssFinding" });
export type CssFinding = typeof CssFindingSchema.Type;

export const CssCountsSchema = Schema.Struct({
  bytes: Schema.Int,
  rules: Schema.Int,
  declarations: Schema.Int,
  inline_styles: Schema.Int,
  important: Schema.Int,
}).annotate({ identifier: "CssCounts" });
export type CssCounts = typeof CssCountsSchema.Type;

interface CssQualifiedRule {
  readonly type: "qualified-rule";
  readonly offset: number;
  readonly endOffset: number;
  readonly prelude: ReadonlyArray<ComponentValue>;
  readonly content: ReadonlyArray<ComponentValue>;
}

export interface CssAtRule {
  readonly type: "at-rule";
  readonly offset: number;
  readonly endOffset: number;
  readonly name: string;
  readonly lowerName: string;
  readonly prelude: ReadonlyArray<ComponentValue>;
  readonly content: ReadonlyArray<ComponentValue> | undefined;
  /** Where its `{` stands, or the end of the rule where it has none. */
  readonly contentOffset: number;
}

export interface CssDeclaration {
  readonly type: "declaration";
  readonly offset: number;
  readonly endOffset: number;
  readonly name: string;
  readonly lowerName: string;
  readonly value: ReadonlyArray<ComponentValue>;
  readonly important: boolean;
}

export interface CssParseError {
  readonly type: "error";
  readonly offset: number;
  readonly message: string;
}

export type CssRuleNode = CssQualifiedRule | CssAtRule | CssParseError;
export type CssBlockItem =
  | CssDeclaration
  | CssQualifiedRule
  | CssAtRule
  | CssParseError;
type OffsetError = { readonly offset: number; readonly message: string };

const textEncoder = new TextEncoder();

/**
 * Build a fast offset -> 1-based `(row, column)` mapper for `source`, handling
 * LF, CRLF, and CR line endings consistently.
 */
export const buildLineIndex = (source: string): ((offset: number) => CssLocation) => {
  let lineStarts: Array<number> | undefined;
  const index = (): Array<number> => {
    const lineStarts = [0];
    for (let i = 0; i < source.length; i++) {
      const ch = source.charCodeAt(i);
      if (ch === 0x0d) {
        if (source.charCodeAt(i + 1) === 0x0a) i++;
        lineStarts.push(i + 1);
      } else if (ch === 0x0a) {
        lineStarts.push(i + 1);
      }
    }
    return lineStarts;
  };
  return (rawOffset: number): CssLocation => {
    lineStarts ??= index();
    const offset = rawOffset < 0 ? source.length : Math.min(rawOffset, source.length);
    let lo = 0;
    let hi = lineStarts.length - 1;
    while (lo < hi) {
      const mid = (lo + hi + 1) >>> 1;
      if (lineStarts[mid]! <= offset) lo = mid;
      else hi = mid - 1;
    }
    return { row: lo + 1, column: offset - lineStarts[lo]! + 1 };
  };
};

export const componentStartOffset = (cv: ComponentValue): number => {
  if (isTokenNode(cv)) return cv.value[2];
  if (isSimpleBlockNode(cv)) return cv.startToken[2];
  if (isFunctionNode(cv)) return cv.name[2];
  if (isWhitespaceNode(cv)) return cv.value[0]?.[2] ?? -1;
  return -1;
};

const lastTokenEndOffset = (cv: ComponentValue): number => {
  if (isTokenNode(cv)) return cv.value[3];
  if (isSimpleBlockNode(cv) || isFunctionNode(cv)) return cv.endToken[3];
  if (isWhitespaceNode(cv)) return cv.value[cv.value.length - 1]?.[3] ?? -1;
  return -1;
};

const isCurlyBlock = (cv: ComponentValue): cv is SimpleBlockNode =>
  isSimpleBlockNode(cv) && cv.startToken[0] === TokenType.OpenCurly;

export const isTokenType = (cv: ComponentValue, type: TokenType): boolean =>
  isTokenNode(cv) && cv.value[0] === type;

const isSemicolon = (cv: ComponentValue): boolean =>
  isTokenType(cv, TokenType.Semicolon);

const isAtKeyword = (
  cv: ComponentValue,
): cv is TokenNode & { readonly value: TokenAtKeyword } =>
  isTokenNode(cv) && isTokenAtKeyword(cv.value);

export const isIdent = (
  cv: ComponentValue,
): cv is TokenNode & { readonly value: TokenIdent } =>
  isTokenNode(cv) && isTokenIdent(cv.value);

const isStringToken = (
  cv: ComponentValue,
): cv is TokenNode & { readonly value: TokenString } =>
  isTokenNode(cv) && isTokenString(cv.value);

export const isDelim = (cv: ComponentValue, ch: string): boolean =>
  isTokenNode(cv) && cv.value[0] === TokenType.Delim && cv.value[4].value === ch;

const isImportRule = (node: CssRuleNode | CssBlockItem): node is CssAtRule =>
  node.type === "at-rule" && node.lowerName === "import";

export const meaningfulValues = (
  cvs: ReadonlyArray<ComponentValue>,
): Array<ComponentValue> => cvs.filter((cv) => !isWhitespaceNode(cv));

const componentKindLabel = (cv: ComponentValue): string => {
  if (!isTokenNode(cv)) return cv.type;
  switch (cv.value[0]) {
    case TokenType.Delim:
    case TokenType.Colon:
    case TokenType.Semicolon:
    case TokenType.Comma:
      return "literal";
    case TokenType.BadString:
    case TokenType.BadURL:
    case TokenType.CloseCurly:
    case TokenType.CloseSquare:
    case TokenType.CloseParen:
      return "error";
    default:
      return cv.value[0];
  }
};

const lastSignificantOffset = (
  cvs: ReadonlyArray<ComponentValue>,
  fallback: number,
): number => {
  for (let i = cvs.length - 1; i >= 0; i--) {
    if (!isWhitespaceNode(cvs[i]!)) return componentStartOffset(cvs[i]!);
  }
  return fallback;
};

const BLOCK_ENDS: Partial<Record<TokenType, TokenType>> = {
  [TokenType.OpenCurly]: TokenType.CloseCurly,
  [TokenType.OpenSquare]: TokenType.CloseSquare,
  [TokenType.OpenParen]: TokenType.CloseParen,
  [TokenType.Function]: TokenType.CloseParen,
};

/** The tokens that close each block still open at the end of `tokens`. */
const closingTokens = (
  tokens: ReadonlyArray<CSSToken>,
  at: number,
): Array<CSSToken> => {
  const open: Array<TokenType> = [];
  for (const [type] of tokens) {
    const end = BLOCK_ENDS[type];
    if (end !== undefined) open.push(end);
    else if (type === open.at(-1)) open.pop();
  }
  return open.reverse().map((type) => [type, type[0]!, at, at, undefined] as CSSToken);
};

/**
 * Tokenize CSS once, stripping comments while preserving exact original source
 * offsets on every remaining token. `closing` is the text of what CSS leaves out at
 * the end of a sheet, whose open blocks the values here close.
 */
export const tokenizeCss = (css: string) => {
  const tokenizerErrors: Array<OffsetError> = [];
  const rawTokens = tokenize(
    { css },
    {
      onParseError: (err) => {
        // CSS EOF-recovers unclosed comments silently.
        if (err.message === ParseErrorMessage.UnexpectedEOFInComment) return;
        // UnexpectedNewLineInString also emits TokenType.BadString at the same offset;
        // BadString is reported by the token-tree check so we avoid duplicates.
        if (err.message === ParseErrorMessage.UnexpectedNewLineInString) return;
        // CSS reads a stray backslash as a delimiter, which drops only its own rule.
        if (err.message === ParseErrorMessage.InvalidEscapeSequenceAfterBackslash)
          return;
        tokenizerErrors.push({ offset: err.sourceStart, message: err.message });
      },
    },
  );
  const closing = closingTokens(rawTokens, css.length - 1);
  return {
    cvs: parseListOfComponentValues([
      ...rawTokens.filter(
        ([type]) => type !== TokenType.Comment && type !== TokenType.EOF,
      ),
      ...closing,
    ]),
    tokenizerErrors,
    closing: closing.map(([, text]) => text).join(""),
  };
};

const consumeAtRule = (
  atToken: TokenNode & { readonly value: TokenAtKeyword },
  cvs: ReadonlyArray<ComponentValue>,
  index: number,
): { readonly rule: CssAtRule; readonly nextIndex: number } => {
  const prelude: Array<ComponentValue> = [];
  let content: ReadonlyArray<ComponentValue> | undefined;
  let endOffset = atToken.value[3];
  let contentOffset: number | undefined;
  let i = index;
  while (i < cvs.length) {
    const cv = cvs[i++]!;
    const end = lastTokenEndOffset(cv);
    if (end >= 0) endOffset = end;
    if (isCurlyBlock(cv)) {
      content = cv.value;
      contentOffset = componentStartOffset(cv);
      break;
    }
    if (isSemicolon(cv)) break;
    prelude.push(cv);
  }
  const name = atToken.value[4].value;
  return {
    rule: {
      type: "at-rule",
      offset: atToken.value[2],
      endOffset,
      name,
      lowerName: name.toLowerCase(),
      prelude,
      content,
      contentOffset: contentOffset ?? endOffset,
    },
    nextIndex: i,
  };
};

const consumeQualifiedRule = (
  first: ComponentValue,
  cvs: ReadonlyArray<ComponentValue>,
  index: number,
  stopAtSemicolon: boolean,
): { readonly rule: CssQualifiedRule | CssParseError; readonly nextIndex: number } => {
  if (stopAtSemicolon && isSemicolon(first)) {
    return {
      rule: {
        type: "error",
        offset: componentStartOffset(first),
        message: "Unexpected ';' before rule block.",
      },
      nextIndex: index,
    };
  }
  if (isCurlyBlock(first)) {
    return {
      rule: {
        type: "qualified-rule",
        offset: componentStartOffset(first),
        endOffset: lastTokenEndOffset(first),
        prelude: [],
        content: first.value,
      },
      nextIndex: index,
    };
  }
  const prelude: Array<ComponentValue> = [first];
  let i = index;
  while (i < cvs.length) {
    const cv = cvs[i++]!;
    if (stopAtSemicolon && isSemicolon(cv)) {
      return {
        rule: {
          type: "error",
          offset: componentStartOffset(cv),
          message: "Unexpected ';' before rule block.",
        },
        nextIndex: i,
      };
    }
    if (isCurlyBlock(cv)) {
      return {
        rule: {
          type: "qualified-rule",
          offset: componentStartOffset(first),
          endOffset: lastTokenEndOffset(cv),
          prelude,
          content: cv.value,
        },
        nextIndex: i,
      };
    }
    prelude.push(cv);
  }
  return {
    rule: {
      type: "error",
      offset: lastSignificantOffset(prelude, componentStartOffset(first)),
      message: "Unexpected end of stylesheet before rule block.",
    },
    nextIndex: i,
  };
};

const parseRuleList = (cvs: ReadonlyArray<ComponentValue>): Array<CssRuleNode> => {
  const rules: Array<CssRuleNode> = [];
  let i = 0;
  while (i < cvs.length) {
    const cv = cvs[i++]!;
    if (
      isWhitespaceNode(cv) ||
      isTokenType(cv, TokenType.CDO) ||
      isTokenType(cv, TokenType.CDC)
    ) {
      continue;
    }
    const consumed = isAtKeyword(cv)
      ? consumeAtRule(cv, cvs, i)
      : consumeQualifiedRule(cv, cvs, i, false);
    i = consumed.nextIndex;
    rules.push(consumed.rule);
  }
  return rules;
};

const parseDeclarationFromSlice = (
  slice: ReadonlyArray<ComponentValue>,
  allowNestedCustomBlock: boolean,
  endOffset: number,
): CssDeclaration | CssParseError => {
  const first = slice[0]!;
  if (!isIdent(first)) {
    return {
      type: "error",
      offset: componentStartOffset(first),
      message: `Expected property name, got ${componentKindLabel(first)}.`,
    };
  }
  const name = first.value[4].value;

  let i = 1;
  while (i < slice.length && isWhitespaceNode(slice[i]!)) i++;
  if (i >= slice.length) {
    return {
      type: "error",
      offset: componentStartOffset(first),
      message: "Expected ':' after property name, got end of input.",
    };
  }
  const colon = slice[i]!;
  if (!isTokenType(colon, TokenType.Colon)) {
    return {
      type: "error",
      offset: componentStartOffset(colon),
      message: `Expected ':' after property name, got ${componentKindLabel(colon)}.`,
    };
  }
  i++;

  const value: Array<ComponentValue> = [];
  let state: "value" | "bang" | "important" = "value";
  let bangPosition = -1;
  let containsNonWhitespace = false;
  let containsCurlyBlock = false;
  for (; i < slice.length; i++) {
    const cv = slice[i]!;
    if (state === "value" && isDelim(cv, "!")) {
      state = "bang";
      bangPosition = value.length;
    } else if (
      state === "bang" &&
      isIdent(cv) &&
      cv.value[4].value.toLowerCase() === "important"
    ) {
      state = "important";
    } else if (!isWhitespaceNode(cv)) {
      state = "value";
      if (isCurlyBlock(cv) && containsNonWhitespace) containsCurlyBlock = true;
      else containsNonWhitespace = true;
    }
    value.push(cv);
  }

  const important = state === "important";
  if (important && bangPosition >= 0) value.splice(bangPosition);

  if (
    containsCurlyBlock &&
    containsNonWhitespace &&
    !(allowNestedCustomBlock && name.startsWith("--"))
  ) {
    return {
      type: "error",
      offset: componentStartOffset(colon),
      message: "Declaration cannot contain a '{}' block.",
    };
  }

  return {
    type: "declaration",
    offset: componentStartOffset(first),
    endOffset,
    name,
    lowerName: name.toLowerCase(),
    value,
    important,
  };
};

/** Parse one stylesheet into top-level rules without comments. */
export const parseStylesheet = (css: string): Array<CssRuleNode> =>
  parseRuleList(tokenizeCss(css).cvs);

/**
 * Parse `{}` block contents per CSS Syntax Level 3 / CSS Nesting: declarations,
 * nested qualified rules, nested at-rules, and parse errors.
 */
export const parseCssBlockContents = (
  cvs: ReadonlyArray<ComponentValue>,
): Array<CssBlockItem> => {
  const result: Array<CssBlockItem> = [];
  let i = 0;
  while (i < cvs.length) {
    const cv = cvs[i++]!;
    if (isWhitespaceNode(cv) || isSemicolon(cv)) continue;
    if (isAtKeyword(cv)) {
      const { rule, nextIndex } = consumeAtRule(cv, cvs, i);
      result.push(rule);
      i = nextIndex;
      continue;
    }
    if (isCurlyBlock(cv)) {
      result.push({
        type: "qualified-rule",
        offset: componentStartOffset(cv),
        endOffset: lastTokenEndOffset(cv),
        prelude: [],
        content: cv.value,
      });
      continue;
    }
    const slice: Array<ComponentValue> = [cv];
    let scan = i;
    let endedWithSemicolon = false;
    let endOffset = lastTokenEndOffset(cv);
    while (scan < cvs.length) {
      const next = cvs[scan++]!;
      const nextEnd = lastTokenEndOffset(next);
      if (nextEnd >= 0) endOffset = nextEnd;
      if (isSemicolon(next)) {
        endedWithSemicolon = true;
        break;
      }
      slice.push(next);
      if (isCurlyBlock(next)) break;
    }
    const decl = parseDeclarationFromSlice(slice, true, endOffset);
    if (decl.type === "declaration") {
      result.push(decl);
      i = scan;
    } else {
      const { rule, nextIndex } = consumeQualifiedRule(cv, cvs, i, true);
      result.push(rule);
      i = endedWithSemicolon ? Math.max(nextIndex, i) : nextIndex;
    }
  }
  return result;
};

/**
 * Parse a `style=""` declaration list (declarations and at-rules only, refusing
 * nested qualified rules like `& { color: red; }`).
 */
const parseDeclarationList = (
  cvs: ReadonlyArray<ComponentValue>,
): Array<CssDeclaration | CssAtRule | CssParseError> => {
  const items: Array<CssDeclaration | CssAtRule | CssParseError> = [];
  let i = 0;
  while (i < cvs.length) {
    const cv = cvs[i++]!;
    if (isWhitespaceNode(cv) || isSemicolon(cv)) continue;
    if (isAtKeyword(cv)) {
      const { rule, nextIndex } = consumeAtRule(cv, cvs, i);
      items.push(rule);
      i = nextIndex;
      continue;
    }
    const slice: Array<ComponentValue> = [cv];
    let endOffset = lastTokenEndOffset(cv);
    while (i < cvs.length) {
      const next = cvs[i++]!;
      const nextEnd = lastTokenEndOffset(next);
      if (nextEnd >= 0) endOffset = nextEnd;
      if (isSemicolon(next)) break;
      slice.push(next);
    }
    items.push(parseDeclarationFromSlice(slice, false, endOffset));
  }
  return items;
};

/**
 * A sheet that can't be read whole refuses. What only a browser drops is advice, by the
 * maintainer's decision: delivery reads such a sheet whole, so refusing it would
 * protect nothing of Leaf's.
 */
const formatCssFinding = (
  code: "css-syntax" | "css-dropped",
  sheet: string,
  loc: CssLocation,
  message: string,
): CssFinding => ({
  code,
  severity: code === "css-syntax" ? "error" : "warning",
  values: { sheet, row: loc.row, column: loc.column, message },
  text:
    code === "css-dropped"
      ? `${sheet} syntax error at ${loc.row}:${loc.column}, a declaration or rule a browser drops without a word: ${message}`
      : `${sheet} syntax error at ${loc.row}:${loc.column}: ${message}`,
});

const TOKEN_ERROR_MESSAGES: Readonly<Partial<Record<TokenType, string>>> = {
  [TokenType.BadString]: "Unterminated string",
  [TokenType.BadURL]: "Invalid url()",
  [TokenType.CloseCurly]: "Unmatched }",
  [TokenType.CloseSquare]: "Unmatched ]",
  [TokenType.CloseParen]: "Unmatched )",
};

const collectTokenTreeErrors = (
  cvs: ReadonlyArray<ComponentValue>,
  out: Array<OffsetError>,
): void => {
  for (const cv of cvs) {
    if (isTokenNode(cv)) {
      const message = TOKEN_ERROR_MESSAGES[cv.value[0]];
      if (message !== undefined) out.push({ offset: cv.value[2], message });
    } else if (isSimpleBlockNode(cv) || isFunctionNode(cv)) {
      collectTokenTreeErrors(cv.value, out);
    }
  }
};

const collectSyntaxErrors = (
  css: string,
  sheet: string,
  topLevel: ReadonlyArray<CssBlockItem | CssRuleNode>,
  tokenizerErrors: ReadonlyArray<OffsetError>,
  lineIndex?: (offset: number) => CssLocation,
): ReadonlyArray<CssFinding> => {
  const rawErrors: Array<OffsetError> = [...tokenizerErrors];
  for (const node of topLevel) {
    if (node.type === "error") {
      rawErrors.push({ offset: node.offset, message: node.message });
    } else if (node.type === "declaration") {
      collectTokenTreeErrors(node.value, rawErrors);
    } else {
      collectTokenTreeErrors(node.prelude, rawErrors);
      if (node.content !== undefined) collectTokenTreeErrors(node.content, rawErrors);
    }
  }
  if (rawErrors.length === 0) return [];
  rawErrors.sort((a, b) => a.offset - b.offset);
  const toLoc = lineIndex ?? buildLineIndex(css);
  const seen = new Set<string>();
  const findings: Array<CssFinding> = [];
  for (const err of rawErrors) {
    const loc = toLoc(err.offset);
    const key = `${loc.row}:${loc.column}`;
    if (seen.has(key)) continue;
    seen.add(key);
    findings.push(formatCssFinding("css-syntax", sheet, loc, err.message));
  }
  return findings;
};

export interface CssUrlSpan {
  readonly start: number;
  readonly end: number;
  readonly value: string;
  readonly isUrlToken: boolean;
  /** Inclusive source span of the enclosing declaration or top-level `@import` to omit when unavailable. */
  readonly omitSpan?: readonly [start: number, end: number] | undefined;
}

const collectComponentUrlSpans = (
  cvs: ReadonlyArray<ComponentValue>,
  out: Array<CssUrlSpan>,
  omitSpan?: readonly [start: number, end: number],
): void => {
  let nestedImport = false;
  for (const cv of cvs) {
    if (nestedImport) {
      if (isSemicolon(cv)) nestedImport = false;
      continue;
    }
    if (isAtKeyword(cv) && cv.value[4].value.toLowerCase() === "import") {
      nestedImport = true;
      continue;
    }
    if (isTokenNode(cv) && cv.value[0] === TokenType.URL) {
      out.push({
        start: cv.value[2],
        end: cv.value[3],
        value: cv.value[4].value,
        isUrlToken: true,
        ...(omitSpan !== undefined ? { omitSpan } : {}),
      });
      continue;
    }
    if (isFunctionNode(cv)) {
      const fnName = cv.getName().toLowerCase();
      if (fnName === "url") {
        const first = meaningfulValues(cv.value)[0];
        if (first && isStringToken(first)) {
          out.push({
            start: first.value[2],
            end: first.value[3],
            value: first.value[4].value,
            isUrlToken: false,
            ...(omitSpan !== undefined ? { omitSpan } : {}),
          });
        }
        continue;
      }
      if (fnName === "image-set" || fnName === "-webkit-image-set") {
        for (const arg of cv.value) {
          if (isStringToken(arg)) {
            out.push({
              start: arg.value[2],
              end: arg.value[3],
              value: arg.value[4].value,
              isUrlToken: false,
              ...(omitSpan !== undefined ? { omitSpan } : {}),
            });
          }
        }
      }
      collectComponentUrlSpans(cv.value, out, omitSpan);
      continue;
    }
    if (isSimpleBlockNode(cv)) collectComponentUrlSpans(cv.value, out, omitSpan);
  }
};

const collectBlockUrlSpans = (
  items: ReadonlyArray<CssBlockItem | CssRuleNode>,
  allowImport: boolean,
  spans: Array<CssUrlSpan>,
): void => {
  for (const node of items) {
    if (node.type === "declaration") {
      const omitSpan: readonly [number, number] = [node.offset, node.endOffset];
      collectComponentUrlSpans(node.value, spans, omitSpan);
    } else if (node.type === "at-rule") {
      if (node.lowerName === "import") {
        if (!allowImport) continue;
        const omitSpan: readonly [number, number] = [node.offset, node.endOffset];
        const first = meaningfulValues(node.prelude)[0];
        if (first && isStringToken(first)) {
          spans.push({
            start: first.value[2],
            end: first.value[3],
            value: first.value[4].value,
            isUrlToken: false,
            omitSpan,
          });
        }
        collectComponentUrlSpans(node.prelude, spans, omitSpan);
      } else {
        collectComponentUrlSpans(node.prelude, spans);
        if (node.content !== undefined) {
          collectBlockUrlSpans(parseCssBlockContents(node.content), false, spans);
        }
      }
    } else if (node.type === "qualified-rule") {
      collectComponentUrlSpans(node.prelude, spans);
      collectBlockUrlSpans(parseCssBlockContents(node.content), false, spans);
    }
  }
};

const collectTopLevelUrlSpans = (
  topLevel: ReadonlyArray<CssBlockItem | CssRuleNode>,
  inline: boolean,
): Array<CssUrlSpan> => {
  const spans: Array<CssUrlSpan> = [];
  collectBlockUrlSpans(topLevel, !inline, spans);
  return spans;
};

/**
 * Extract every URL span (`url(...)`, `image-set(...)`, top-level `@import`)
 * with its exact source offsets for delivery rebasing.
 */
export const extractCssUrlSpans = (
  css: string,
  inline = false,
): ReadonlyArray<CssUrlSpan> => {
  const { cvs } = tokenizeCss(css);
  const topLevel: ReadonlyArray<CssBlockItem | CssRuleNode> = inline
    ? parseDeclarationList(cvs)
    : parseRuleList(cvs);
  return collectTopLevelUrlSpans(topLevel, inline);
};

/**
 * Analyze one stylesheet or inline `style=""` attribute in a single tokenize +
 * parse pass, returning counts, browser-dropped advice, delivery-blocking
 * syntax errors, and URL references (`url(...)`, `image-set(...)`, top-level
 * `@import`).
 */
export const analyzeCss = (css: string, sheet: string, inline = false) => {
  const { cvs, tokenizerErrors } = tokenizeCss(css);
  const topLevel: ReadonlyArray<CssBlockItem | CssRuleNode> = inline
    ? parseDeclarationList(cvs)
    : parseRuleList(cvs);

  let toLoc: ((offset: number) => CssLocation) | undefined;
  const locate = (offset: number): CssLocation => {
    toLoc ??= buildLineIndex(css);
    return toLoc(offset);
  };

  let rules = 0;
  let declarations = 0;
  let important = 0;
  const seenDrops = new Set<string>();
  const drops: Array<CssFinding> = [];

  const walk = (nodes: ReadonlyArray<CssBlockItem | CssRuleNode>): void => {
    for (const node of nodes) {
      if (node.type === "error") {
        const loc = locate(node.offset);
        const key = `${loc.row}:${loc.column}:${node.message}`;
        if (!seenDrops.has(key)) {
          seenDrops.add(key);
          drops.push(formatCssFinding("css-dropped", sheet, loc, node.message));
        }
      } else if (node.type === "declaration") {
        declarations++;
        if (node.important) important++;
      } else {
        rules++;
        if (node.content !== undefined) walk(parseCssBlockContents(node.content));
      }
    }
  };
  walk(topLevel);

  const syntaxErrors = collectSyntaxErrors(
    css,
    sheet,
    topLevel,
    tokenizerErrors,
    toLoc,
  );

  const references =
    syntaxErrors.length === 0
      ? collectTopLevelUrlSpans(topLevel, inline).map((span) => span.value)
      : [];

  return {
    counts: {
      bytes: textEncoder.encode(css).byteLength,
      rules,
      declarations,
      inline_styles: inline ? 1 : 0,
      important,
    },
    drops,
    syntaxErrors,
    references,
  };
};

/** The text of parsed values, without the comments that stood among them. */
export const serializeComponentValues = (cvs: ReadonlyArray<ComponentValue>): string =>
  cvs.join("");

/** `css` with each comment emptied, which still keeps the tokens round it apart. */
const emptyComments = (css: string): string =>
  tokenize({ css })
    .map(([type, text]) => (type === TokenType.Comment ? "/**/" : text))
    .join("");

/**
 * Cleanly parsed package sheets by source text, bounded with LRU eviction so a
 * persistent page server's memory stays flat across repeated stylesheet edits.
 * Sheets with syntax errors name `sheet`, so they stay uncached.
 */
const PARSED_SHEETS_LIMIT = 256;
const parsedSheets = new Map<string, ReturnType<typeof readPackageCss>>();

/**
 * Parse a package stylesheet for composition: its syntax errors, and its top-level
 * `@import` rules among the source text between them. The text ends every rule it
 * holds, since the composer writes other sheets after it.
 */
export const readPackageCss = (
  css: string,
  sheet: string,
): {
  readonly syntaxErrors: ReadonlyArray<CssFinding>;
  readonly parts: ReadonlyArray<string | CssAtRule>;
} => {
  const held = parsedSheets.get(css);
  if (held !== undefined) {
    parsedSheets.delete(css);
    parsedSheets.set(css, held);
    return held;
  }
  const { cvs, tokenizerErrors, closing } = tokenizeCss(css);
  const rules = parseRuleList(cvs);
  const parts: Array<string | CssAtRule> = [];
  let from = 0;
  for (const rule of rules.filter(isImportRule)) {
    parts.push(emptyComments(css.slice(from, rule.offset)), rule);
    from = rule.endOffset + 1;
  }
  parts.push(emptyComments(css.slice(from)));
  const last = rules.at(-1);
  if (last === undefined || !isImportRule(last)) parts.push(closing);
  if (
    last?.type === "at-rule" &&
    last.content === undefined &&
    css[last.endOffset] !== ";" &&
    !isImportRule(last)
  ) {
    parts.push(";");
  }
  const syntaxErrors = collectSyntaxErrors(css, sheet, rules, tokenizerErrors);
  const parsed = { syntaxErrors, parts };
  if (syntaxErrors.length === 0) {
    if (parsedSheets.size >= PARSED_SHEETS_LIMIT) {
      const oldest = parsedSheets.keys().next().value;
      if (oldest !== undefined) parsedSheets.delete(oldest);
    }
    parsedSheets.set(css, parsed);
  }
  return parsed;
};

/** Parse one package `@import` rule: relative target path and optional `layer(name)`. */
export const parsePackageImport = (
  rule: CssAtRule,
  sourcePath: string,
): Result.Result<
  { readonly target: string; readonly layer: string | undefined },
  string
> => {
  const [rawTarget, ...conditions] = meaningfulValues(rule.prelude);
  let targetValue: string | undefined;
  if (rawTarget !== undefined) {
    if (
      isTokenNode(rawTarget) &&
      (rawTarget.value[0] === TokenType.String || rawTarget.value[0] === TokenType.URL)
    ) {
      targetValue = rawTarget.value[4].value;
    } else if (
      isFunctionNode(rawTarget) &&
      rawTarget.getName().toLowerCase() === "url"
    ) {
      const str = rawTarget.value.find(isStringToken);
      if (str !== undefined) targetValue = str.value[4].value;
    }
  }

  let layer: string | undefined;
  let unplaced = conditions;
  const firstCond = conditions[0];
  if (
    firstCond !== undefined &&
    isFunctionNode(firstCond) &&
    firstCond.getName().toLowerCase() === "layer"
  ) {
    const trimmed = serializeComponentValues(firstCond.value).trim();
    layer = trimmed.length > 0 ? trimmed : undefined;
    unplaced = conditions.slice(1);
  }

  if (targetValue === undefined || unplaced.length > 0) {
    const prelude = serializeComponentValues(rule.prelude).trim();
    return Result.fail(
      `${sourcePath}: \`@import ${prelude}\` takes a file's relative path and at most \`layer(name)\`; wrap the imported rules in @media or @supports inside that file`,
    );
  }
  return Result.succeed({ target: targetValue, layer });
};

const RESTYLE_GROUPS: ReadonlySet<string> = new Set([
  "media",
  "supports",
  "container",
  "layer",
  "starting-style",
]);

const LEGACY_PSEUDO_ELEMENTS: ReadonlySet<string> = new Set([
  "before",
  "after",
  "first-line",
  "first-letter",
]);

const IN_THEME_SCOPE = ":where(:scope, :scope *)";

const hasScopeAtKeyword = (cvs: ReadonlyArray<ComponentValue>): boolean => {
  for (const cv of cvs) {
    if (isAtKeyword(cv) && cv.value[4].value.toLowerCase() === "scope") return true;
    if ((isSimpleBlockNode(cv) || isFunctionNode(cv)) && hasScopeAtKeyword(cv.value)) {
      return true;
    }
  }
  return false;
};

/** Yield every node among `nodes` at any depth of nested rules. */
export function* cssNodes(nodes: ReadonlyArray<CssBlockItem>): Generator<CssBlockItem> {
  for (const node of nodes) {
    yield node;
    if ("content" in node && node.content !== undefined) {
      yield* cssNodes(parseCssBlockContents(node.content));
    }
  }
}

/** Yield every declaration among `nodes` at any depth of nested rules. */
export const cssDeclarations = (nodes: ReadonlyArray<CssBlockItem>) =>
  cssNodes(nodes).filter((node) => node.type === "declaration");

const collectPreludeClasses = (
  cvs: ReadonlyArray<ComponentValue>,
  out: Set<string>,
): void => {
  for (let i = 0; i < cvs.length; i++) {
    const cv = cvs[i]!;
    const next = cvs[i + 1];
    if (isDelim(cv, ".") && next !== undefined && isIdent(next)) {
      out.add(next.value[4].value);
    } else if (
      isFunctionNode(cv) ||
      (isSimpleBlockNode(cv) && cv.startToken[0] === TokenType.OpenParen)
    ) {
      collectPreludeClasses(cv.value, out);
    }
  }
};

/** Extract every class selector name referenced in qualified rules and `@scope` preludes. */
export const cssSelectorClasses = (css: string): Set<string> => {
  const names = new Set<string>();
  for (const node of cssNodes(parseStylesheet(css))) {
    if (
      node.type === "qualified-rule" ||
      (node.type === "at-rule" && node.lowerName === "scope")
    ) {
      collectPreludeClasses(node.prelude, names);
    }
  }
  return names;
};

/**
 * Extract every valid relative `@import` specifier from `cssText`, ignoring
 * malformed `@import` rules.
 */
export const extractCssImportSpecifiers = (
  cssText: string,
  sourcePath: string,
): Array<string> => {
  if (!cssText.toLowerCase().includes("@import")) return [];
  const { parts } = readPackageCss(cssText, sourcePath);
  const targets: Array<string> = [];
  for (const part of parts) {
    if (typeof part === "string") continue;
    const parsed = parsePackageImport(part, sourcePath);
    if (Result.isSuccess(parsed)) {
      targets.push(parsed.success.target);
    }
  }
  return targets;
};

/** Scope a package's `chrome.css` into `.lf-chrome`. */
export const restyleChromeCss = (
  sheet: string,
  sourcePath: string,
): Result.Result<string, string> => {
  const { cvs } = tokenizeCss(sheet);
  if (hasScopeAtKeyword(cvs)) {
    return Result.fail(
      `${sourcePath} holds @scope; Leaf already scopes chrome.css to its chrome, so write its rules without one`,
    );
  }

  const sourceOf = ({ offset, endOffset }: CssQualifiedRule | CssAtRule): string =>
    sheet.slice(offset, endOffset + 1);
  const restyled = (nodes: ReadonlyArray<CssRuleNode>): string => {
    const parts: Array<string> = [];
    for (const node of nodes) {
      if (
        node.type === "error" ||
        (node.type === "qualified-rule" && node.prelude.some(isSemicolon))
      ) {
        continue;
      }
      if (node.type === "qualified-rule") {
        parts.push(
          `@scope (.lf-chrome) { :scope:not(#\\#):not(#\\#) { ${sourceOf(node)} } }`,
        );
      } else if (node.content !== undefined && RESTYLE_GROUPS.has(node.lowerName)) {
        const inner = restyled(parseRuleList(node.content));
        parts.push(`${sheet.slice(node.offset, node.contentOffset)}{${inner}}`);
      } else {
        parts.push(sourceOf(node));
      }
    }
    return parts.join("");
  };

  return Result.succeed(restyled(parseRuleList(cvs)));
};

const collectSelectorScopeOffsets = (
  cvs: ReadonlyArray<ComponentValue>,
  out: Array<number>,
): void => {
  const pushOne = (from: number, to: number): void => {
    let start = from;
    let end = to - 1;
    while (start <= end && isWhitespaceNode(cvs[start]!)) start++;
    while (end >= start && isWhitespaceNode(cvs[end]!)) end--;
    if (start > end) return;
    for (let i = start; i < end; i++) {
      if (!isTokenType(cvs[i]!, TokenType.Colon)) continue;
      const next = cvs[i + 1]!;
      if (
        isTokenType(next, TokenType.Colon) ||
        (isIdent(next) && LEGACY_PSEUDO_ELEMENTS.has(next.value[4].value.toLowerCase()))
      ) {
        out.push(componentStartOffset(cvs[i]!));
        return;
      }
    }
    out.push(lastTokenEndOffset(cvs[end]!) + 1);
  };

  let segStart = 0;
  for (let i = 0; i < cvs.length; i++) {
    if (isTokenType(cvs[i]!, TokenType.Comma)) {
      pushOne(segStart, i);
      segStart = i + 1;
    }
  }
  pushOne(segStart, cvs.length);
};

/**
 * Append `:where(:scope, :scope *)` to each top-level selector (and each nested
 * `@scope` start selector) so rules inside `THEME_SCOPE` still match `:root`,
 * `html`, ancestors crossing `[data-lf-authored]`, and narrower `@scope` blocks
 * with unchanged specificity.
 */
export const scopeThemeSelectors = (sheet: string): string => {
  const offsets: Array<number> = [];
  const walk = (nodes: ReadonlyArray<CssRuleNode>): void => {
    for (const node of nodes) {
      if (node.type === "qualified-rule") {
        collectSelectorScopeOffsets(node.prelude, offsets);
      } else if (node.type === "at-rule" && node.content !== undefined) {
        if (node.lowerName === "scope") {
          const first = meaningfulValues(node.prelude)[0];
          if (first !== undefined && isSimpleBlockNode(first)) {
            collectSelectorScopeOffsets(first.value, offsets);
          }
        } else if (RESTYLE_GROUPS.has(node.lowerName)) {
          walk(parseRuleList(node.content));
        }
      }
    }
  };
  walk(parseRuleList(tokenizeCss(sheet).cvs));

  let out = "";
  let cursor = 0;
  for (const at of offsets) {
    out += sheet.slice(cursor, at) + IN_THEME_SCOPE;
    cursor = at;
  }
  return out + sheet.slice(cursor);
};
