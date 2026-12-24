/**
 * Pure-JS CSS Syntax Level 3 parser trial built on `@csstools/css-tokenizer` and
 * `@csstools/css-parser-algorithms`.
 *
 * Implements Leaf's four CSS entry points (`parseStylesheet`, `parseRuleList`,
 * `parseDeclarationList`, `parseBlocksContents`) with 1-based `(line, column)`
 * locations, `cssSyntaxErrors`, `cssDropErrors`, URL extraction, and byte-for-byte
 * URL rewriting with CSS surrogate handling.
 */
import {
  type CommentNode,
  type ComponentValue,
  isCommentNode,
  isFunctionNode,
  isSimpleBlockNode,
  isTokenNode,
  isWhitespaceNode,
  parseListOfComponentValues,
  type WhitespaceNode,
} from "@csstools/css-parser-algorithms";
import {
  isTokenAtKeyword,
  isTokenColon,
  isTokenDelim,
  isTokenIdent,
  isTokenOpenCurly,
  isTokenSemicolon,
  isTokenString,
  isTokenURL,
  type ParseError,
  ParseErrorMessage,
  TokenType,
  tokenize,
} from "@csstools/css-tokenizer";

export interface CssLocation {
  readonly line: number;
  readonly column: number;
}

export interface CssParseOptions {
  readonly skipComments?: boolean;
  readonly skipWhitespace?: boolean;
  readonly lineStarts?: ReadonlyArray<number>;
}

export type CssNode =
  | {
      readonly type: "qualified-rule";
      readonly prelude: ReadonlyArray<ComponentValue>;
      readonly content: ReadonlyArray<ComponentValue>;
      readonly start: number;
      readonly end: number;
      readonly location: CssLocation;
    }
  | {
      readonly type: "at-rule";
      readonly name: string;
      readonly lowerName: string;
      readonly prelude: ReadonlyArray<ComponentValue>;
      readonly content: ReadonlyArray<ComponentValue> | null;
      readonly start: number;
      readonly end: number;
      readonly location: CssLocation;
    }
  | {
      readonly type: "declaration";
      readonly name: string;
      readonly lowerName: string;
      readonly value: ReadonlyArray<ComponentValue>;
      readonly important: boolean;
      readonly start: number;
      readonly end: number;
      readonly location: CssLocation;
    }
  | {
      readonly type: "whitespace";
      readonly node: WhitespaceNode;
      readonly location: CssLocation;
    }
  | {
      readonly type: "comment";
      readonly node: CommentNode;
      readonly location: CssLocation;
    }
  | {
      readonly type: "error";
      readonly message: string;
      readonly location: CssLocation;
    };

export type CssParseError = Extract<CssNode, { readonly type: "error" }>;

export interface CssUrlRef {
  readonly value: string;
  readonly kind: "url" | "string";
  readonly start: number;
  readonly end: number;
}

export interface CssReading {
  readonly text: string;
  readonly declarations: boolean;
  readonly references: ReadonlyArray<CssUrlRef>;
  readonly errors: ReadonlyArray<CssParseError>;
  readonly broken: boolean;
}

/** Precompute 0-based start offsets of every line, matching CSS Syntax L3 newlines. */
export function buildLineIndex(source: string): ReadonlyArray<number> {
  const starts: Array<number> = [0];
  for (let i = 0; i < source.length; i++) {
    const ch = source.charCodeAt(i);
    if (ch === 0x0a || ch === 0x0c) starts.push(i + 1);
    else if (ch === 0x0d) {
      if (source.charCodeAt(i + 1) === 0x0a) i++;
      starts.push(i + 1);
    }
  }
  return starts;
}

/** Convert a 0-based UTF-16 offset to a 1-based `(line, column)` location. */
export function locationAt(
  lineStarts: ReadonlyArray<number>,
  offset: number,
): CssLocation {
  const clamped = Math.max(0, offset);
  let lo = 0;
  let hi = lineStarts.length - 1;
  while (lo < hi) {
    const mid = (lo + hi + 1) >> 1;
    if ((lineStarts[mid] ?? 0) <= clamped) lo = mid;
    else hi = mid - 1;
  }
  return { line: lo + 1, column: clamped - (lineStarts[lo] ?? 0) + 1 };
}

const isCurlyBlock = (n: ComponentValue | undefined) =>
  isSimpleBlockNode(n) && isTokenOpenCurly(n.startToken);
const isSemicolon = (n: ComponentValue | undefined) =>
  isTokenNode(n) && isTokenSemicolon(n.value);
const isTrivia = (n: ComponentValue) => isWhitespaceNode(n) || isCommentNode(n);

function nodeStart(node: ComponentValue | undefined, fallback: number): number {
  const first = node?.tokens()[0];
  return first && first[2] >= 0 ? first[2] : fallback;
}

function nodeEnd(node: ComponentValue | undefined, fallback: number): number {
  if (!node) return fallback;
  const tokens = node.tokens();
  for (let i = tokens.length - 1; i >= 0; i--) {
    const tok = tokens[i];
    if (tok && tok[3] >= 0) return tok[3] + 1;
  }
  return fallback;
}

function tokenizeToValues(source: string, skipComments: boolean) {
  const tokenizerErrors: Array<ParseError> = [];
  const raw = tokenize(
    { css: source },
    {
      onParseError: (err) => {
        if (
          err.message === ParseErrorMessage.UnexpectedEOFInString ||
          err.message === ParseErrorMessage.UnexpectedEOFInURL
        ) {
          tokenizerErrors.push(err);
        }
      },
    },
  );
  const filtered = skipComments ? raw.filter((t) => t[0] !== TokenType.Comment) : raw;
  return { values: parseListOfComponentValues(filtered), tokenizerErrors };
}

function consumeAtRule(
  values: ReadonlyArray<ComponentValue>,
  index: number,
  lineStarts: ReadonlyArray<number>,
): { readonly node: CssNode; readonly nextIndex: number } {
  const first = values[index]!;
  const name =
    isTokenNode(first) && isTokenAtKeyword(first.value) ? first.value[4].value : "";
  const start = nodeStart(first, 0);
  const prelude: Array<ComponentValue> = [];
  let i = index + 1;
  let content: ReadonlyArray<ComponentValue> | null = null;
  let end = nodeEnd(first, start);

  while (i < values.length) {
    const cur = values[i]!;
    end = nodeEnd(cur, end);
    if (isSemicolon(cur)) {
      i++;
      break;
    }
    if (isSimpleBlockNode(cur) && isTokenOpenCurly(cur.startToken)) {
      content = cur.value;
      i++;
      break;
    }
    prelude.push(cur);
    i++;
  }
  return {
    node: {
      type: "at-rule",
      name,
      lowerName: name.toLowerCase(),
      prelude,
      content,
      start,
      end,
      location: locationAt(lineStarts, start),
    },
    nextIndex: i,
  };
}

function consumeQualifiedRule(
  values: ReadonlyArray<ComponentValue>,
  index: number,
  lineStarts: ReadonlyArray<number>,
  stopAtSemicolon: boolean,
): { readonly node: CssNode; readonly nextIndex: number } {
  const start = nodeStart(values[index], 0);
  const prelude: Array<ComponentValue> = [];
  let lastNonCommentOffset = start;

  for (let i = index; i < values.length; i++) {
    const cur = values[i]!;
    if (isSimpleBlockNode(cur) && isTokenOpenCurly(cur.startToken)) {
      return {
        node: {
          type: "qualified-rule",
          prelude,
          content: cur.value,
          start,
          end: nodeEnd(cur, start),
          location: locationAt(lineStarts, start),
        },
        nextIndex: i + 1,
      };
    }
    if (stopAtSemicolon && isSemicolon(cur)) {
      return {
        node: {
          type: "error",
          message: "Stop token reached before {} block for a qualified rule.",
          location: locationAt(lineStarts, nodeStart(cur, lastNonCommentOffset)),
        },
        nextIndex: i + 1,
      };
    }
    if (!isCommentNode(cur))
      lastNonCommentOffset = nodeStart(cur, lastNonCommentOffset);
    prelude.push(cur);
  }
  return {
    node: {
      type: "error",
      message: "EOF reached before {} block for a qualified rule.",
      location: locationAt(lineStarts, lastNonCommentOffset),
    },
    nextIndex: values.length,
  };
}

function consumeDeclaration(
  values: ReadonlyArray<ComponentValue>,
  index: number,
  lineStarts: ReadonlyArray<number>,
): { readonly node: CssNode; readonly nextIndex: number } {
  const first = values[index]!;
  const start = nodeStart(first, 0);
  const skipToSemi = (from: number) => {
    let j = from;
    while (j < values.length && !isSemicolon(values[j])) j++;
    return j < values.length ? j + 1 : j;
  };
  if (!isTokenNode(first) || !isTokenIdent(first.value)) {
    return {
      node: {
        type: "error",
        message: "Expected <ident> for declaration name.",
        location: locationAt(lineStarts, start),
      },
      nextIndex: skipToSemi(index),
    };
  }
  const name = first.value[4].value;
  let i = index + 1;
  while (i < values.length && isTrivia(values[i]!)) i++;
  const colon = values[i];
  if (!isTokenNode(colon) || !isTokenColon(colon.value)) {
    return {
      node: {
        type: "error",
        message: "Expected ':' after declaration name.",
        location: locationAt(lineStarts, colon ? nodeStart(colon, start) : start),
      },
      nextIndex: skipToSemi(i),
    };
  }
  i++;
  const rawValue: Array<ComponentValue> = [];
  let end = nodeEnd(colon, start);
  while (i < values.length && !isSemicolon(values[i])) {
    rawValue.push(values[i]!);
    end = nodeEnd(values[i], end);
    i++;
  }
  if (i < values.length && isSemicolon(values[i])) {
    end = nodeEnd(values[i], end);
    i++;
  }
  let trimEnd = rawValue.length;
  while (trimEnd > 0 && isTrivia(rawValue[trimEnd - 1]!)) trimEnd--;
  const last = rawValue[trimEnd - 1];
  let important = false;
  let value: ReadonlyArray<ComponentValue> = rawValue;
  if (
    trimEnd >= 2 &&
    isTokenNode(last) &&
    isTokenIdent(last.value) &&
    last.value[4].value.toLowerCase() === "important"
  ) {
    let bang = trimEnd - 2;
    while (bang >= 0 && isTrivia(rawValue[bang]!)) bang--;
    const bangNode = rawValue[bang];
    if (
      isTokenNode(bangNode) &&
      isTokenDelim(bangNode.value) &&
      bangNode.value[4].value === "!"
    ) {
      important = true;
      value = rawValue.slice(0, bang);
    }
  }
  return {
    node: {
      type: "declaration",
      name,
      lowerName: name.toLowerCase(),
      value,
      important,
      start,
      end,
      location: locationAt(lineStarts, start),
    },
    nextIndex: i,
  };
}

type ParseMode = "stylesheet" | "rules" | "declarations" | "block";

function looksLikeDeclaration(
  values: ReadonlyArray<ComponentValue>,
  index: number,
): boolean {
  const cur = values[index]!;
  if (!isTokenNode(cur) || !isTokenIdent(cur.value)) return false;
  let look = index + 1;
  while (look < values.length && isTrivia(values[look]!)) look++;
  const colon = values[look];
  if (!isTokenNode(colon) || !isTokenColon(colon.value)) return false;
  if (cur.value[4].value.startsWith("--")) return true;
  for (let scan = look + 1; scan < values.length; scan++) {
    if (isSemicolon(values[scan])) return true;
    if (isCurlyBlock(values[scan])) return false;
  }
  return true;
}

function parseValues(
  values: ReadonlyArray<ComponentValue>,
  lineStarts: ReadonlyArray<number>,
  mode: ParseMode,
  options: CssParseOptions,
): ReadonlyArray<CssNode> {
  const skipComments = options.skipComments ?? false;
  const skipWhitespace = options.skipWhitespace ?? false;
  const out: Array<CssNode> = [];
  let i = 0;

  while (i < values.length) {
    const cur = values[i]!;
    if ((mode === "declarations" || mode === "block") && isSemicolon(cur)) {
      i++;
      continue;
    }
    if (isWhitespaceNode(cur)) {
      if (!skipWhitespace) {
        out.push({
          type: "whitespace",
          node: cur,
          location: locationAt(lineStarts, nodeStart(cur, 0)),
        });
      }
      i++;
      continue;
    }
    if (isCommentNode(cur)) {
      if (!skipComments) {
        out.push({
          type: "comment",
          node: cur,
          location: locationAt(lineStarts, nodeStart(cur, 0)),
        });
      }
      i++;
      continue;
    }
    if (
      mode === "stylesheet" &&
      isTokenNode(cur) &&
      (cur.value[0] === TokenType.CDO || cur.value[0] === TokenType.CDC)
    ) {
      i++;
      continue;
    }
    const step =
      isTokenNode(cur) && isTokenAtKeyword(cur.value)
        ? consumeAtRule(values, i, lineStarts)
        : mode === "declarations" ||
            (mode === "block" && looksLikeDeclaration(values, i))
          ? consumeDeclaration(values, i, lineStarts)
          : consumeQualifiedRule(values, i, lineStarts, mode === "block");
    out.push(step.node);
    i = step.nextIndex;
  }
  return out;
}

function parseEntry(
  input: string | ReadonlyArray<ComponentValue>,
  mode: ParseMode,
  options: CssParseOptions,
): ReadonlyArray<CssNode> {
  if (typeof input === "string") {
    const lineStarts = buildLineIndex(input);
    const { values } = tokenizeToValues(input, options.skipComments ?? false);
    return parseValues(values, lineStarts, mode, options);
  }
  return parseValues(input, options.lineStarts ?? [0], mode, options);
}

export const parseStylesheet = (source: string, options: CssParseOptions = {}) =>
  parseEntry(source, "stylesheet", options);
export const parseRuleList = (
  input: string | ReadonlyArray<ComponentValue>,
  options: CssParseOptions = {},
) => parseEntry(input, "rules", options);
export const parseDeclarationList = (
  input: string | ReadonlyArray<ComponentValue>,
  options: CssParseOptions = {},
) => parseEntry(input, "declarations", options);
export const parseBlocksContents = (
  input: string | ReadonlyArray<ComponentValue>,
  options: CssParseOptions = {},
) => parseEntry(input, "block", options);

function collectComponentErrors(
  values: ReadonlyArray<ComponentValue>,
  lineStarts: ReadonlyArray<number>,
  out: Array<CssParseError>,
): void {
  for (const cv of values) {
    if (isTokenNode(cv)) {
      const tok = cv.value;
      const msg =
        tok[0] === TokenType.BadString
          ? "Bad string token"
          : tok[0] === TokenType.BadURL
            ? "Bad URL token"
            : tok[0] === TokenType.CloseParen ||
                tok[0] === TokenType.CloseSquare ||
                tok[0] === TokenType.CloseCurly
              ? `Unmatched ${tok[1]}`
              : null;
      if (msg)
        out.push({
          type: "error",
          message: msg,
          location: locationAt(lineStarts, tok[2]),
        });
    } else if (isSimpleBlockNode(cv) || isFunctionNode(cv)) {
      collectComponentErrors(cv.value, lineStarts, out);
    }
  }
}

/** Syntax errors that prevent Leaf from reading a sheet whole (`styles.py:css_syntax`). */
export function cssSyntaxErrors(
  source: string,
  declarations = false,
): ReadonlyArray<CssParseError> {
  const lineStarts = buildLineIndex(source);
  const { values, tokenizerErrors } = tokenizeToValues(source, true);
  const nodes = parseValues(
    values,
    lineStarts,
    declarations ? "declarations" : "stylesheet",
    {
      skipComments: true,
    },
  );
  const errors: Array<CssParseError> = tokenizerErrors.map((err) => ({
    type: "error",
    message: err.message,
    location: locationAt(lineStarts, err.sourceStart),
  }));
  for (const node of nodes) {
    if (node.type === "error") errors.push(node);
    else if (node.type === "qualified-rule") {
      collectComponentErrors(node.prelude, lineStarts, errors);
      collectComponentErrors(node.content, lineStarts, errors);
    } else if (node.type === "at-rule") {
      collectComponentErrors(node.prelude, lineStarts, errors);
      if (node.content) collectComponentErrors(node.content, lineStarts, errors);
    } else if (node.type === "declaration") {
      collectComponentErrors(node.value, lineStarts, errors);
    }
  }
  return errors;
}

/** Rules and declarations a browser drops (`styles.py:css_drops`). */
export function cssDropErrors(
  source: string,
  declarations = false,
): ReadonlyArray<CssParseError> {
  const lineStarts = buildLineIndex(source);
  const seen = new Map<string, CssParseError>();
  const walk = (nodes: ReadonlyArray<CssNode>): void => {
    for (const node of nodes) {
      if (node.type === "error") {
        const key = `${node.location.line}:${node.location.column}:${node.message}`;
        if (!seen.has(key)) seen.set(key, node);
      } else if (
        (node.type === "qualified-rule" || node.type === "at-rule") &&
        node.content !== null
      ) {
        walk(
          parseBlocksContents(node.content, {
            skipComments: true,
            skipWhitespace: true,
            lineStarts,
          }),
        );
      }
    }
  };
  walk(
    declarations
      ? parseDeclarationList(source, { skipComments: true })
      : parseStylesheet(source, { skipComments: true }),
  );
  return [...seen.values()];
}

function collectUrlRefsFromValues(
  values: ReadonlyArray<ComponentValue>,
  out: Array<CssUrlRef>,
): void {
  let nestedImport = false;
  for (const cv of values) {
    if (nestedImport) {
      if (isSemicolon(cv)) nestedImport = false;
      continue;
    }
    if (
      isTokenNode(cv) &&
      isTokenAtKeyword(cv.value) &&
      cv.value[4].value.toLowerCase() === "import"
    ) {
      nestedImport = true;
      continue;
    }
    if (isTokenNode(cv) && isTokenURL(cv.value)) {
      out.push({
        value: cv.value[4].value,
        kind: "url",
        start: cv.value[2],
        end: cv.value[3] + 1,
      });
    } else if (isFunctionNode(cv)) {
      const lower = cv.getName().toLowerCase();
      if (lower === "url") {
        const first = cv.value.find((item) => !isTrivia(item));
        if (first && isTokenNode(first) && isTokenString(first.value)) {
          out.push({
            value: first.value[4].value,
            kind: "string",
            start: first.value[2],
            end: first.value[3] + 1,
          });
        }
      } else if (lower === "image-set" || lower === "-webkit-image-set") {
        for (const arg of cv.value) {
          if (isTokenNode(arg) && isTokenString(arg.value)) {
            out.push({
              value: arg.value[4].value,
              kind: "string",
              start: arg.value[2],
              end: arg.value[3] + 1,
            });
          } else {
            collectUrlRefsFromValues([arg], out);
          }
        }
      } else {
        collectUrlRefsFromValues(cv.value, out);
      }
    } else if (isSimpleBlockNode(cv)) {
      collectUrlRefsFromValues(cv.value, out);
    }
  }
}

/** Extract every URL a stylesheet loads (`styles.py:_css_references`). */
export function extractCssUrls(
  nodes: ReadonlyArray<CssNode>,
): ReadonlyArray<CssUrlRef> {
  const out: Array<CssUrlRef> = [];
  for (const node of nodes) {
    if (node.type === "at-rule") {
      if (node.lowerName === "import") {
        const first = node.prelude.find((item) => !isTrivia(item));
        if (first && isTokenNode(first) && isTokenString(first.value)) {
          out.push({
            value: first.value[4].value,
            kind: "string",
            start: first.value[2],
            end: first.value[3] + 1,
          });
        }
      }
      collectUrlRefsFromValues(node.prelude, out);
      if (node.lowerName !== "import" && node.content)
        collectUrlRefsFromValues(node.content, out);
    } else if (node.type === "qualified-rule") {
      collectUrlRefsFromValues(node.prelude, out);
      collectUrlRefsFromValues(node.content, out);
    } else if (node.type === "declaration") {
      collectUrlRefsFromValues(node.value, out);
    }
  }
  return out;
}

/** Serialize a CSS string value, replacing NUL and lone surrogates with U+FFFD. */
export function serializeCssString(value: string): string {
  const safe = value.toWellFormed();
  let out = "";
  for (let i = 0; i < safe.length; i++) {
    const ch = safe[i]!;
    out +=
      ch === "\0"
        ? "\ufffd"
        : ch === '"'
          ? '\\"'
          : ch === "\\"
            ? "\\\\"
            : ch === "\n"
              ? "\\a "
              : ch === "\r"
                ? "\\d "
                : ch === "\f"
                  ? "\\c "
                  : ch;
  }
  return out;
}

/** Sanitize raw lone surrogates and CSS surrogate escapes to U+FFFD without breaking pairs. */
export function sanitizeCssSurrogates(source: string): string {
  const tokens = tokenize({ css: source });
  let out = "";
  let cursor = 0;
  for (const tok of tokens) {
    if (tok[0] === TokenType.EOF) break;
    if (tok[2] > cursor) out += source.slice(cursor, tok[2]).toWellFormed();
    const raw = tok[1];
    out +=
      tok[0] === TokenType.String ||
      tok[0] === TokenType.Ident ||
      tok[0] === TokenType.URL
        ? raw
            .replace(/\\0*d[89a-f][0-9a-f]{2}(?: |\t|\r\n|\n|\f)?/giu, "\ufffd")
            .toWellFormed()
        : raw.toWellFormed();
    cursor = tok[3] + 1;
  }
  return cursor < source.length ? out + source.slice(cursor).toWellFormed() : out;
}

export function readCss(source: string, declarations = false): CssReading {
  const errors = cssSyntaxErrors(source, declarations);
  const broken = errors.length > 0;
  const nodes = declarations ? parseDeclarationList(source) : parseStylesheet(source);
  return {
    text: source,
    declarations,
    references: broken ? [] : extractCssUrls(nodes),
    errors,
    broken,
  };
}

/**
 * Rewrite every loaded URL in `source` through `address`, keeping all untouched
 * comments and whitespace byte-for-byte. Returning `null` omits the containing
 * declaration or `@import` rule while preserving sibling declarations.
 */
export function rewriteCssUrls(
  source: string,
  address: (url: string) => string | null,
  declarations = false,
): string {
  const reading = readCss(source, declarations);
  if (reading.broken) return source.toWellFormed();

  const mapped = new Map<string, string | null>();
  for (const ref of reading.references) {
    if (!mapped.has(ref.value)) mapped.set(ref.value, address(ref.value));
  }
  const omitted = new Set(
    [...mapped].filter(([, target]) => target === null).map(([url]) => url),
  );

  let working = source;
  let refs = reading.references;
  if (omitted.size > 0) {
    const drops: Array<{ readonly start: number; readonly end: number }> = [];
    const lineStarts = buildLineIndex(source);
    const collectDrops = (nodes: ReadonlyArray<CssNode>): void => {
      for (const node of nodes) {
        if (
          node.type === "declaration" ||
          (node.type === "at-rule" && node.lowerName === "import")
        ) {
          if (extractCssUrls([node]).some((ref) => omitted.has(ref.value))) {
            drops.push({ start: node.start, end: node.end });
          }
        } else if (
          (node.type === "qualified-rule" || node.type === "at-rule") &&
          node.content !== null
        ) {
          collectDrops(parseBlocksContents(node.content, { lineStarts }));
        }
      }
    };
    collectDrops(declarations ? parseDeclarationList(source) : parseStylesheet(source));
    if (drops.length > 0) {
      drops.sort((a, b) => a.start - b.start);
      let rebuilt = "";
      let pos = 0;
      for (const range of drops) {
        if (range.start >= pos) {
          rebuilt += source.slice(pos, range.start);
          pos = range.end;
        }
      }
      working = rebuilt + source.slice(pos);
      refs = readCss(working, declarations).references;
    }
  }

  let result = "";
  let cursor = 0;
  for (const ref of refs) {
    const target = mapped.get(ref.value);
    if (target === undefined || target === null || target === ref.value) continue;
    const quoted = `"${serializeCssString(target)}"`;
    result +=
      working.slice(cursor, ref.start) +
      (ref.kind === "url" ? `url(${quoted})` : quoted);
    cursor = ref.end;
  }
  return (result + working.slice(cursor)).toWellFormed();
}
