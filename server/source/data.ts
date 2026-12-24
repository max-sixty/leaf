/**
 * Page-bound external data publications, data contracts, JMESPath resource
 * extraction, bound-file sources, and `dataVersion`.
 *
 * Pure per-call readings with zero process-global caches. Uses a self-contained
 * pure-TS JMESPath evaluator covering the selector/projection/filter/pipe/
 * multiselect subset used by Leaf contracts.
 */
import {
  DateTime,
  Effect,
  Equal,
  FileSystem,
  Path,
  type PlatformError,
  Predicate,
  Result,
  Schema,
} from "effect";
import { RefusedError } from "../platform/refusals";
import { DATA_DIR, isAbsentError } from "../storage/files";
import { canonicalJsonString, defineRecord } from "../storage/records";
import { sha256Hex } from "../storage/state-home";
import { FILE_CONTRACT, boundPaths, labels, readBound } from "./file-bindings";
import type { LfElementRecord, SourceDocument } from "./html";
import { DATA_SOURCE_NAME, type RegistryObject } from "./registry";
import {
  type JsonSchema,
  SchemaRecursionError,
  type SchemaPathSegment,
  jsonValidator,
} from "./schema";
import { SERVED_MEDIA_RE } from "./urls";

const DATA_SOURCE_RE = new RegExp(`^${DATA_SOURCE_NAME}$`);

const DataSourceSchema = Schema.Struct({
  contract: Schema.String,
  run: Schema.String,
  updated: Schema.String,
  value: Schema.Unknown,
});

export type DataSourcePublication = typeof DataSourceSchema.Type;

export const DATA_SOURCE_RECORD = defineRecord<DataSourcePublication>({
  kind: "data-source",
  since: 16,
  schema: DataSourceSchema,
});

export interface DataSourceEntry {
  readonly contract: string;
  readonly revision: string;
  readonly run: string;
  readonly updated: string;
  readonly value?: unknown;
  readonly error?: string;
}

export interface StoredData {
  readonly version: string;
  readonly sources: Readonly<Record<string, DataSourceEntry>>;
}

export class DataContractError extends Schema.TaggedError<
  DataContractError,
  { readonly brand: unique symbol }
>()("DataContractError", {
  message: Schema.String,
}) {}

const formatQuoted = (value: string): string => {
  if (value.includes("'") && !value.includes('"')) return JSON.stringify(value);
  const escaped = value
    .replaceAll("\\", "\\\\")
    .replaceAll("'", "\\'")
    .replaceAll("\n", "\\n")
    .replaceAll("\r", "\\r")
    .replaceAll("\t", "\\t");
  return `'${escaped}'`;
};

const escapeAscii = (raw: string): string =>
  raw.replace(
    /[^\x00-\x7f]/g,
    (ch) => `\\u${ch.charCodeAt(0).toString(16).padStart(4, "0")}`,
  );

/**
 * ASCII-escaped JSON with `", "` and `": "` separators preserving key insertion
 * order, used for deterministic `dataVersion` and `authoredDigest` hashes.
 */
export const asciiJsonString = (value: unknown): string => {
  if (Array.isArray(value)) return `[${value.map(asciiJsonString).join(", ")}]`;
  if (Predicate.isObject(value)) {
    return `{${Object.entries(value)
      .map(([k, v]) => `${escapeAscii(JSON.stringify(k))}: ${asciiJsonString(v)}`)
      .join(", ")}}`;
  }
  if (typeof value === "string") return escapeAscii(JSON.stringify(value));
  return JSON.stringify(value);
};

/** Source value revision digest: first 16 hex chars of SHA-256 over canonical JSON. */
export const valueRevision = (value: unknown): string =>
  sha256Hex(`${canonicalJsonString(value)}\n`).slice(0, 16);

// ============================================================================
// Pure-TS JMESPath evaluator (for `$data.contracts.*.resources`)
// Supports identifiers, quoted identifiers, `.` sub-expressions, `[index]`,
// slices `[start:stop:step]`, flatten `[]`, list wildcard `[*]`, object
// wildcard `.*`, filter `[?expr]`, pipe `|`, multi-select `[...]` / `{...}`,
// `@`, raw strings `'...'`, JSON literals `` `...` ``, `!`, `&&`, `||`, and
// comparisons (`==`, `!=`, `<`, `<=`, `>`, `>=`). Functions (`fn(...)`) are
// intentionally rejected with a clear error rather than silently returning null.
// ============================================================================

type JTokenKind =
  | "ident"
  | "qident"
  | "raw"
  | "literal"
  | "number"
  | "dot"
  | "star"
  | "lbracket"
  | "rbracket"
  | "flatten"
  | "filter"
  | "lbrace"
  | "rbrace"
  | "lparen"
  | "rparen"
  | "comma"
  | "colon"
  | "pipe"
  | "at"
  | "not"
  | "and"
  | "or"
  | "cmp"
  | "eof";

interface JToken {
  readonly kind: JTokenKind;
  readonly value: string;
}

class JmesPathError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "JmesPathError";
  }
}

const tokenizeJmesPath = (input: string): Array<JToken> => {
  const tokens: Array<JToken> = [];
  let i = 0;
  const len = input.length;

  while (i < len) {
    const ch = input[i]!;
    if (ch === " " || ch === "\t" || ch === "\n" || ch === "\r") {
      i++;
      continue;
    }
    const two = input.slice(i, i + 2);
    if (two === "[]") {
      tokens.push({ kind: "flatten", value: "[]" });
      i += 2;
      continue;
    }
    if (two === "[?") {
      tokens.push({ kind: "filter", value: "[?" });
      i += 2;
      continue;
    }
    if (two === "||") {
      tokens.push({ kind: "or", value: "||" });
      i += 2;
      continue;
    }
    if (two === "&&") {
      tokens.push({ kind: "and", value: "&&" });
      i += 2;
      continue;
    }
    if (two === "==" || two === "!=" || two === "<=" || two === ">=") {
      tokens.push({ kind: "cmp", value: two });
      i += 2;
      continue;
    }
    if (ch === "<" || ch === ">") {
      tokens.push({ kind: "cmp", value: ch });
      i++;
      continue;
    }
    const singles: Readonly<Record<string, JTokenKind>> = {
      ".": "dot",
      "*": "star",
      "[": "lbracket",
      "]": "rbracket",
      "{": "lbrace",
      "}": "rbrace",
      "(": "lparen",
      ")": "rparen",
      ",": "comma",
      ":": "colon",
      "|": "pipe",
      "@": "at",
      "!": "not",
    };
    const singleKind = singles[ch];
    if (singleKind !== undefined) {
      tokens.push({ kind: singleKind, value: ch });
      i++;
      continue;
    }
    if (ch === '"') {
      let end = i + 1;
      while (end < len && input[end] !== '"') {
        if (input[end] === "\\") end++;
        end++;
      }
      if (end >= len) throw new JmesPathError("Unclosed quoted identifier");
      try {
        const decoded = JSON.parse(input.slice(i, end + 1)) as string;
        tokens.push({ kind: "qident", value: decoded });
      } catch {
        throw new JmesPathError("Invalid escape in quoted identifier");
      }
      i = end + 1;
      continue;
    }
    if (ch === "'") {
      let out = "";
      let end = i + 1;
      while (end < len && input[end] !== "'") {
        if (input[end] === "\\" && end + 1 < len && (input[end + 1] === "'" || input[end + 1] === "\\")) {
          out += input[end + 1]!;
          end += 2;
        } else {
          out += input[end]!;
          end++;
        }
      }
      if (end >= len) throw new JmesPathError("Unclosed raw string literal");
      tokens.push({ kind: "raw", value: out });
      i = end + 1;
      continue;
    }
    if (ch === "`") {
      let raw = "";
      let end = i + 1;
      while (end < len && input[end] !== "`") {
        if (input[end] === "\\" && input[end + 1] === "`") {
          raw += "`";
          end += 2;
        } else {
          raw += input[end]!;
          end++;
        }
      }
      if (end >= len) throw new JmesPathError("Unclosed JSON literal");
      tokens.push({ kind: "literal", value: raw });
      i = end + 1;
      continue;
    }
    if (
      (ch >= "0" && ch <= "9") ||
      (ch === "-" && i + 1 < len && input[i + 1]! >= "0" && input[i + 1]! <= "9")
    ) {
      let end = i + (ch === "-" ? 1 : 0);
      while (end < len && input[end]! >= "0" && input[end]! <= "9") end++;
      tokens.push({ kind: "number", value: input.slice(i, end) });
      i = end;
      continue;
    }
    if ((ch >= "A" && ch <= "Z") || (ch >= "a" && ch <= "z") || ch === "_") {
      let end = i + 1;
      while (
        end < len &&
        ((input[end]! >= "A" && input[end]! <= "Z") ||
          (input[end]! >= "a" && input[end]! <= "z") ||
          (input[end]! >= "0" && input[end]! <= "9") ||
          input[end] === "_")
      ) {
        end++;
      }
      tokens.push({ kind: "ident", value: input.slice(i, end) });
      i = end;
      continue;
    }
    throw new JmesPathError(`Unexpected character ${JSON.stringify(ch)} at ${i}`);
  }
  tokens.push({ kind: "eof", value: "" });
  return tokens;
};

type JNode =
  | { readonly kind: "field"; readonly name: string }
  | { readonly kind: "current" }
  | { readonly kind: "literal"; readonly value: unknown }
  | { readonly kind: "sub"; readonly left: JNode; readonly right: JNode }
  | { readonly kind: "index"; readonly expr: JNode; readonly index: number }
  | {
      readonly kind: "slice";
      readonly expr: JNode;
      readonly start: number | null;
      readonly stop: number | null;
      readonly step: number | null;
    }
  | { readonly kind: "project"; readonly expr: JNode; readonly right: JNode | null; readonly mode: "list" | "flatten" | "object" }
  | { readonly kind: "filter"; readonly expr: JNode; readonly test: JNode; readonly right: JNode | null }
  | { readonly kind: "pipe"; readonly left: JNode; readonly right: JNode }
  | { readonly kind: "or"; readonly left: JNode; readonly right: JNode }
  | { readonly kind: "and"; readonly left: JNode; readonly right: JNode }
  | { readonly kind: "not"; readonly expr: JNode }
  | { readonly kind: "cmp"; readonly op: string; readonly left: JNode; readonly right: JNode }
  | { readonly kind: "mlist"; readonly items: ReadonlyArray<JNode> }
  | { readonly kind: "mhash"; readonly pairs: ReadonlyArray<readonly [string, JNode]> };

const parseJmesPath = (expression: string): JNode => {
  if (expression.trim().length === 0) {
    throw new JmesPathError("Empty expression");
  }
  const tokens = tokenizeJmesPath(expression);
  let pos = 0;

  const peek = (): JToken => tokens[pos]!;
  const consume = (expected?: JTokenKind): JToken => {
    const tok = tokens[pos]!;
    if (expected !== undefined && tok.kind !== expected) {
      throw new JmesPathError(
        `Expected ${expected}, got ${tok.kind} (${JSON.stringify(tok.value)})`,
      );
    }
    pos++;
    return tok;
  };

  const parsePipe = (): JNode => {
    let left = parseOr();
    while (peek().kind === "pipe") {
      consume("pipe");
      left = { kind: "pipe", left, right: parseOr() };
    }
    return left;
  };

  const parseOr = (): JNode => {
    let left = parseAnd();
    while (peek().kind === "or") {
      consume("or");
      left = { kind: "or", left, right: parseAnd() };
    }
    return left;
  };

  const parseAnd = (): JNode => {
    let left = parseCmp();
    while (peek().kind === "and") {
      consume("and");
      left = { kind: "and", left, right: parseCmp() };
    }
    return left;
  };

  const parseCmp = (): JNode => {
    const left = parseNot();
    if (peek().kind === "cmp") {
      const op = consume("cmp").value;
      return { kind: "cmp", op, left, right: parseNot() };
    }
    return left;
  };

  const parseNot = (): JNode => {
    if (peek().kind === "not") {
      consume("not");
      return { kind: "not", expr: parseNot() };
    }
    return parsePostfix(parsePrimary());
  };

  const parseProjectionRhs = (): JNode | null => {
    const tok = peek();
    if (
      tok.kind === "dot" ||
      tok.kind === "lbracket" ||
      tok.kind === "flatten" ||
      tok.kind === "filter"
    ) {
      return parsePostfix({ kind: "current" });
    }
    return null;
  };

  const parseDotRhs = (): JNode => {
    const tok = peek();
    if (tok.kind === "ident" || tok.kind === "qident") {
      consume();
      return { kind: "field", name: tok.value };
    }
    if (tok.kind === "lbracket") return parseMultiSelectList();
    if (tok.kind === "lbrace") return parseMultiSelectHash();
    throw new JmesPathError(`Unexpected token after '.': ${tok.kind}`);
  };

  const parsePostfix = (initial: JNode): JNode => {
    let node = initial;
    while (true) {
      const tok = peek();
      if (tok.kind === "dot") {
        consume("dot");
        if (peek().kind === "star") {
          consume("star");
          return {
            kind: "project",
            expr: node,
            right: parseProjectionRhs(),
            mode: "object",
          };
        }
        node = { kind: "sub", left: node, right: parseDotRhs() };
        continue;
      }
      if (tok.kind === "flatten") {
        consume("flatten");
        return {
          kind: "project",
          expr: node,
          right: parseProjectionRhs(),
          mode: "flatten",
        };
      }
      if (tok.kind === "filter") {
        consume("filter");
        const test = parsePipe();
        consume("rbracket");
        return {
          kind: "filter",
          expr: node,
          test,
          right: parseProjectionRhs(),
        };
      }
      if (tok.kind === "lbracket") {
        consume("lbracket");
        if (peek().kind === "star") {
          consume("star");
          consume("rbracket");
          return {
            kind: "project",
            expr: node,
            right: parseProjectionRhs(),
            mode: "list",
          };
        }
        if (peek().kind === "number" || peek().kind === "colon") {
          let start: number | null = null;
          if (peek().kind === "number") {
            start = Number.parseInt(consume("number").value, 10);
          }
          if (peek().kind === "rbracket") {
            consume("rbracket");
            if (start === null) throw new JmesPathError("Empty index");
            node = { kind: "index", expr: node, index: start };
            continue;
          }
          consume("colon");
          let stop: number | null = null;
          if (peek().kind === "number") {
            stop = Number.parseInt(consume("number").value, 10);
          }
          let step: number | null = null;
          if (peek().kind === "colon") {
            consume("colon");
            if (peek().kind === "number") {
              step = Number.parseInt(consume("number").value, 10);
            }
          }
          consume("rbracket");
          if (step === 0) throw new JmesPathError("Slice step cannot be 0");
          const sliced: JNode = { kind: "slice", expr: node, start, stop, step };
          const rhs = parseProjectionRhs();
          return rhs === null
            ? sliced
            : { kind: "project", expr: sliced, right: rhs, mode: "list" };
        }
        throw new JmesPathError(`Unexpected token in bracket: ${peek().kind}`);
      }
      break;
    }
    return node;
  };

  const parseMultiSelectList = (): JNode => {
    consume("lbracket");
    const items: Array<JNode> = [];
    if (peek().kind === "rbracket") {
      throw new JmesPathError("Empty multi-select list");
    }
    items.push(parsePipe());
    while (peek().kind === "comma") {
      consume("comma");
      items.push(parsePipe());
    }
    consume("rbracket");
    return { kind: "mlist", items };
  };

  const parseMultiSelectHash = (): JNode => {
    consume("lbrace");
    const pairs: Array<readonly [string, JNode]> = [];
    if (peek().kind === "rbrace") {
      throw new JmesPathError("Empty multi-select hash");
    }
    const readPair = () => {
      const keyTok = peek();
      if (keyTok.kind !== "ident" && keyTok.kind !== "qident") {
        throw new JmesPathError(`Expected key in multi-select hash, got ${keyTok.kind}`);
      }
      consume();
      consume("colon");
      pairs.push([keyTok.value, parsePipe()]);
    };
    readPair();
    while (peek().kind === "comma") {
      consume("comma");
      readPair();
    }
    consume("rbrace");
    return { kind: "mhash", pairs };
  };

  const parsePrimary = (): JNode => {
    const tok = peek();
    if (tok.kind === "ident") {
      consume("ident");
      if (peek().kind === "lparen") {
        throw new JmesPathError(
          `JMESPath function '${tok.value}(...)' is not supported in Leaf resource expressions`,
        );
      }
      return { kind: "field", name: tok.value };
    }
    if (tok.kind === "qident") {
      consume("qident");
      return { kind: "field", name: tok.value };
    }
    if (tok.kind === "at") {
      consume("at");
      return { kind: "current" };
    }
    if (tok.kind === "raw") {
      consume("raw");
      return { kind: "literal", value: tok.value };
    }
    if (tok.kind === "literal") {
      consume("literal");
      try {
        return { kind: "literal", value: JSON.parse(tok.value) };
      } catch {
        throw new JmesPathError(`Invalid JSON literal: ${tok.value}`);
      }
    }
    if (tok.kind === "star") {
      consume("star");
      return {
        kind: "project",
        expr: { kind: "current" },
        right: parseProjectionRhs(),
        mode: "object",
      };
    }
    if (tok.kind === "flatten") {
      consume("flatten");
      return {
        kind: "project",
        expr: { kind: "current" },
        right: parseProjectionRhs(),
        mode: "flatten",
      };
    }
    if (tok.kind === "filter") {
      consume("filter");
      const test = parsePipe();
      consume("rbracket");
      return {
        kind: "filter",
        expr: { kind: "current" },
        test,
        right: parseProjectionRhs(),
      };
    }
    if (tok.kind === "lbracket") {
      // `[0]`, `[*]`, `[:2]` on current vs multi-select list `[a, b]`
      const next = tokens[pos + 1];
      if (
        next !== undefined &&
        (next.kind === "star" || next.kind === "number" || next.kind === "colon")
      ) {
        return parsePostfix({ kind: "current" });
      }
      return parseMultiSelectList();
    }
    if (tok.kind === "lbrace") return parseMultiSelectHash();
    if (tok.kind === "lparen") {
      consume("lparen");
      const inner = parsePipe();
      consume("rparen");
      return inner;
    }
    throw new JmesPathError(`Unexpected token ${tok.kind} (${JSON.stringify(tok.value)})`);
  };

  const ast = parsePipe();
  if (peek().kind !== "eof") {
    throw new JmesPathError(`Unexpected trailing token ${JSON.stringify(peek().value)}`);
  }
  return ast;
};

const isJmesFalse = (value: unknown): boolean => {
  if (value === null || value === undefined || value === false) return true;
  if (typeof value === "string") return value.length === 0;
  if (Array.isArray(value)) return value.length === 0;
  if (Predicate.isObject(value)) return Object.keys(value).length === 0;
  return false;
};

const sliceArray = (
  arr: ReadonlyArray<unknown>,
  start: number | null,
  stop: number | null,
  step: number | null,
): Array<unknown> => {
  const s = step ?? 1;
  const len = arr.length;
  const clamp = (val: number, min: number, max: number) =>
    Math.max(min, Math.min(max, val));
  const adjust = (val: number, min: number, max: number) =>
    clamp(val < 0 ? len + val : val, min, max);

  const out: Array<unknown> = [];
  if (s > 0) {
    const lo = start === null ? 0 : adjust(start, 0, len);
    const hi = stop === null ? len : adjust(stop, 0, len);
    for (let i = lo; i < hi; i += s) out.push(arr[i]);
  } else {
    const lo = start === null ? len - 1 : adjust(start, -1, len - 1);
    const hi = stop === null ? -1 : adjust(stop, -1, len - 1);
    for (let i = lo; i > hi; i += s) out.push(arr[i]);
  }
  return out;
};

const evalJmesNode = (node: JNode, data: unknown): unknown => {
  switch (node.kind) {
    case "current":
      return data;
    case "literal":
      return node.value;
    case "field":
      if (Predicate.isObject(data) && !Array.isArray(data) && Object.hasOwn(data, node.name)) {
        return (data as Record<string, unknown>)[node.name];
      }
      return null;
    case "sub": {
      const base = evalJmesNode(node.left, data);
      if (base === null || base === undefined) return null;
      return evalJmesNode(node.right, base);
    }
    case "index": {
      const base = evalJmesNode(node.expr, data);
      if (!Array.isArray(base)) return null;
      const idx = node.index < 0 ? base.length + node.index : node.index;
      return idx >= 0 && idx < base.length ? base[idx] : null;
    }
    case "slice": {
      const base = evalJmesNode(node.expr, data);
      if (!Array.isArray(base)) return null;
      return sliceArray(base, node.start, node.stop, node.step);
    }
    case "project": {
      const base = evalJmesNode(node.expr, data);
      let items: Array<unknown>;
      if (node.mode === "object") {
        if (!Predicate.isObject(base) || Array.isArray(base)) return null;
        items = Object.values(base);
      } else if (node.mode === "flatten") {
        if (!Array.isArray(base)) return null;
        items = [];
        for (const item of base) {
          if (Array.isArray(item)) items.push(...item);
          else items.push(item);
        }
      } else {
        if (!Array.isArray(base)) return null;
        items = [...base];
      }
      if (node.right === null) return items;
      const projected: Array<unknown> = [];
      for (const item of items) {
        const res = evalJmesNode(node.right, item);
        if (res !== null && res !== undefined) projected.push(res);
      }
      return projected;
    }
    case "filter": {
      const base = evalJmesNode(node.expr, data);
      if (!Array.isArray(base)) return null;
      const matched = base.filter((item) => !isJmesFalse(evalJmesNode(node.test, item)));
      if (node.right === null) return matched;
      const projected: Array<unknown> = [];
      for (const item of matched) {
        const res = evalJmesNode(node.right, item);
        if (res !== null && res !== undefined) projected.push(res);
      }
      return projected;
    }
    case "pipe":
      return evalJmesNode(node.right, evalJmesNode(node.left, data));
    case "or": {
      const l = evalJmesNode(node.left, data);
      return !isJmesFalse(l) ? l : evalJmesNode(node.right, data);
    }
    case "and": {
      const l = evalJmesNode(node.left, data);
      return isJmesFalse(l) ? l : evalJmesNode(node.right, data);
    }
    case "not":
      return isJmesFalse(evalJmesNode(node.expr, data));
    case "cmp": {
      const l = evalJmesNode(node.left, data);
      const r = evalJmesNode(node.right, data);
      if (node.op === "==") return Equal.equals(l, r);
      if (node.op === "!=") return !Equal.equals(l, r);
      if (typeof l !== "number" || typeof r !== "number") return null;
      if (node.op === "<") return l < r;
      if (node.op === "<=") return l <= r;
      if (node.op === ">") return l > r;
      return l >= r;
    }
    case "mlist":
      return data === null || data === undefined
        ? null
        : node.items.map((item) => evalJmesNode(item, data));
    case "mhash": {
      if (data === null || data === undefined) return null;
      const obj: Record<string, unknown> = {};
      for (const [key, expr] of node.pairs) {
        obj[key] = evalJmesNode(expr, data);
      }
      return obj;
    }
  }
};

export const jmespathSearch = (
  expression: string,
  value: unknown,
): Result.Result<unknown, JmesPathError> =>
  Result.try({
    try: () => evalJmesNode(parseJmesPath(expression), value),
    catch: (error) =>
      error instanceof JmesPathError
        ? error
        : new JmesPathError(
            error instanceof Error ? error.message : String(error),
          ),
  });

// ============================================================================
// Data contracts
// ============================================================================

const isValidResourceUrl = (url: string): boolean => {
  if (SERVED_MEDIA_RE.test(url)) return true;
  if (/\s/.test(url)) return false;
  const parsed = URL.parse(url);
  return (
    parsed !== null &&
    (parsed.protocol === "http:" || parsed.protocol === "https:") &&
    parsed.host.length > 0
  );
};

/**
 * Extract declared media URLs from a validated data payload via JMESPath.
 * Fails with `DataContractError` on bad syntax, non-string selections, or
 * invalid URLs.
 */
export const resourceUrls = (
  value: unknown,
  declaration: Readonly<Record<string, unknown>>,
): Result.Result<ReadonlySet<string>, DataContractError> => {
  const urls = new Set<string>();
  const expressions = Array.isArray(declaration["resources"])
    ? (declaration["resources"] as ReadonlyArray<string>)
    : [];
  for (const expression of expressions) {
    const selectedResult = jmespathSearch(expression, value);
    if (Result.isFailure(selectedResult)) {
      return Result.fail(
        new DataContractError({
          message: `resource expression ${formatQuoted(expression)}: ${selectedResult.failure.message}`,
        }),
      );
    }
    const selected = selectedResult.success;
    if (selected === null || selected === undefined) continue;
    const list = typeof selected === "string" ? [selected] : selected;
    if (!Array.isArray(list) || list.some((item) => typeof item !== "string")) {
      return Result.fail(
        new DataContractError({
          message: `resource expression ${formatQuoted(expression)} must select URL strings`,
        }),
      );
    }
    for (const url of list as ReadonlyArray<string>) {
      if (!isValidResourceUrl(url)) {
        return Result.fail(
          new DataContractError({
            message: `resource expression ${formatQuoted(expression)}: ${formatQuoted(url)} must be a canonical /media/ URL or an HTTP(S) URL`,
          }),
        );
      }
      urls.add(url);
    }
  }
  return Result.succeed(urls);
};

const formatJsonPath = (path: ReadonlyArray<SchemaPathSegment>): string => {
  let out = "$";
  for (const seg of path) {
    out += typeof seg === "number" ? `[${seg}]` : `.${seg}`;
  }
  return out;
};

/**
 * Validate one produced data value against its contract declaration in
 * `registry`: schema, `resources`, and `records` uniqueness.
 */
export const payloadError = (
  producer: string,
  contract: string,
  value: unknown,
  registry: RegistryObject,
): string | null => {
  const dataSection = Predicate.isObject(registry["$data"])
    ? (registry["$data"] as Readonly<Record<string, unknown>>)
    : undefined;
  const contracts = Predicate.isObject(dataSection?.["contracts"])
    ? (dataSection!["contracts"] as Readonly<Record<string, unknown>>)
    : {};
  const declaration = Object.hasOwn(contracts, contract)
    ? contracts[contract]
    : undefined;
  if (!Predicate.isObject(declaration)) {
    const declared = Object.keys(contracts).sort();
    return `${producer} uses undeclared contract ${formatQuoted(contract)}; available contracts are ${JSON.stringify(declared)}`;
  }

  const validation = Result.try({
    try: () => jsonValidator(declaration["schema"] as JsonSchema)(value),
    catch: (error) => error,
  });
  if (Result.isFailure(validation)) {
    if (validation.failure instanceof SchemaRecursionError) {
      return `${producer} contract ${formatQuoted(contract)} could not validate its value: a recursive reference did not terminate`;
    }
    throw validation.failure;
  }
  const validationError = validation.success;

  if (validationError !== null) {
    return `${producer} value is invalid for contract ${formatQuoted(contract)} at ${formatJsonPath(validationError.path)}: ${validationError.message}`;
  }

  const urls = resourceUrls(value, declaration);
  if (Result.isFailure(urls)) {
    return `${producer} contract ${formatQuoted(contract)}: ${urls.failure.message}`;
  }

  const records = Predicate.isObject(declaration["records"])
    ? (declaration["records"] as Readonly<Record<string, unknown>>)
    : undefined;
  if (records !== undefined && Predicate.isObject(value) && !Array.isArray(value)) {
    const itemsField = String(records["items"]);
    const keyField = String(records["key"]);
    const items = (value as Record<string, unknown>)[itemsField];
    if (items !== undefined && items !== null) {
      if (!Array.isArray(items)) {
        return `${producer} contract ${formatQuoted(contract)} record field ${formatQuoted(itemsField)} must be an array`;
      }
      const keys = new Set<string>();
      const duplicates = new Set<string>();
      for (let i = 0; i < items.length; i++) {
        const item = items[i];
        const key =
          Predicate.isObject(item) && !Array.isArray(item)
            ? (item as Record<string, unknown>)[keyField]
            : undefined;
        if (typeof key !== "string" || key.length === 0) {
          return `${producer} contract ${formatQuoted(contract)} record ${i} needs a non-empty string ${formatQuoted(keyField)}`;
        }
        if (keys.has(key)) duplicates.add(key);
        keys.add(key);
      }
      if (duplicates.size > 0) {
        return `${producer} contract ${formatQuoted(contract)} record keys must be unique; repeated ${JSON.stringify([...duplicates].sort())}`;
      }
    }
  }
  return null;
};

interface DataBindingSeat {
  readonly ordinal: number;
  readonly record: Pick<LfElementRecord, "tag" | "line" | "attrs">;
  readonly input: string;
  readonly spec: Readonly<Record<string, unknown>>;
  readonly source: string;
}

/** Every seat one document binds (`data_contracts.data_bindings`). */
function* dataBindings(
  lfElements: ReadonlyArray<Pick<LfElementRecord, "tag" | "line" | "attrs">>,
  registry: RegistryObject,
): Generator<DataBindingSeat> {
  for (let ordinal = 0; ordinal < lfElements.length; ordinal++) {
    const rec = lfElements[ordinal]!;
    const entry = Object.hasOwn(registry, rec.tag) ? registry[rec.tag] : undefined;
    if (!Predicate.isObject(entry) || !Predicate.isObject(entry["inputs"])) continue;
    for (const [inputName, rawSpec] of Object.entries(
      entry["inputs"] as Readonly<Record<string, unknown>>,
    )) {
      if (!Predicate.isObject(rawSpec)) continue;
      const sourceAttr = rawSpec["source"];
      if (!Predicate.isString(sourceAttr)) continue;
      const source = rec.attrs[sourceAttr];
      if (source !== undefined && DATA_SOURCE_RE.test(source)) {
        yield { ordinal, record: rec, input: inputName, spec: rawSpec, source };
      }
    }
  }
}

export interface DataBindingConflictSeat {
  readonly contract: string;
  readonly document?: string;
  readonly tag: string;
  readonly widget?: string;
  readonly input: string;
  readonly line: number;
}

export interface DataBindingConflict {
  readonly source: string;
  readonly first: DataBindingConflictSeat;
  readonly then: DataBindingConflictSeat;
}

/**
 * Read concrete source -> contract bindings and intra-document contract
 * conflicts (`data_contracts.declared_data_bindings`).
 */
export const declaredDataBindings = (
  lfElements: ReadonlyArray<Pick<LfElementRecord, "tag" | "line" | "attrs">>,
  registry: RegistryObject,
  document?: string,
): {
  readonly bindings: Map<string, string>;
  readonly conflicts: ReadonlyArray<DataBindingConflict>;
} => {
  const bindings = new Map<string, string>();
  const seats = new Map<string, DataBindingConflictSeat>();
  const conflicts: Array<DataBindingConflict> = [];
  const seenConflicts = new Set<string>();

  for (const { record: rec, input, spec, source } of dataBindings(lfElements, registry)) {
    const contract = String(spec["contract"]);
    const seat: DataBindingConflictSeat = {
      contract,
      ...(document !== undefined ? { document } : {}),
      tag: rec.tag,
      ...(Object.hasOwn(rec.attrs, "id") ? { widget: rec.attrs["id"]! } : {}),
      input,
      line: rec.line,
    };
    const existing = bindings.get(source);
    if (existing !== undefined && existing !== contract) {
      const conflict: DataBindingConflict = {
        source,
        first: seats.get(source)!,
        then: seat,
      };
      const key = JSON.stringify(conflict);
      if (!seenConflicts.has(key)) {
        seenConflicts.add(key);
        conflicts.push(conflict);
      }
      continue;
    }
    bindings.set(source, contract);
    seats.set(source, seat);
  }
  return { bindings, conflicts };
};

export interface DataDocumentReading {
  readonly elements: ReadonlyArray<Pick<LfElementRecord, "tag" | "line" | "attrs">>;
  readonly document: string;
  readonly registry: RegistryObject;
}

export const mergeDataDocumentReadings = (
  documents: ReadonlyArray<DataDocumentReading>,
): {
  readonly bindings: Map<string, string>;
  readonly conflicts: ReadonlyArray<DataBindingConflict>;
} => {
  const bindings = new Map<string, string>();
  const conflicts: Array<DataBindingConflict> = [];
  for (const doc of documents) {
    const found = declaredDataBindings(doc.elements, doc.registry, doc.document);
    conflicts.push(...found.conflicts);
    for (const [source, contract] of found.bindings) {
      bindings.set(source, contract);
    }
  }
  return { bindings, conflicts };
};

export const dataDocumentReadings = (
  document: SourceDocument,
  label: string,
  registry: RegistryObject,
): Array<DataDocumentReading> => {
  const readings: Array<DataDocumentReading> = [];
  for (const sample of document.samples) {
    readings.push(
      ...dataDocumentReadings(
        sample.document,
        `${label} sample ${formatQuoted(sample.attrs["id"] ?? "<unnamed>")}`,
        registry,
      ),
    );
  }
  const declarations: Record<string, unknown> = {};
  for (const rec of document.lfElements) {
    const entry = Object.hasOwn(registry, rec.tag) ? registry[rec.tag] : undefined;
    if (Predicate.isObject(entry) && Predicate.isObject(entry["inputs"])) {
      declarations[rec.tag] = { inputs: entry["inputs"] };
    }
  }
  const elements: Array<Pick<LfElementRecord, "tag" | "line" | "attrs">> = [];
  for (const rec of document.lfElements) {
    const decl = declarations[rec.tag] as
      | { readonly inputs: Record<string, Record<string, unknown>> }
      | undefined;
    if (decl === undefined) continue;
    const wantedAttrs = new Set<string>(["id"]);
    for (const spec of Object.values(decl.inputs)) {
      if (Predicate.isString(spec["source"])) wantedAttrs.add(spec["source"]);
    }
    const attrs: Record<string, string> = {};
    for (const key of wantedAttrs) {
      if (Object.hasOwn(rec.attrs, key)) attrs[key] = rec.attrs[key]!;
    }
    elements.push({ tag: rec.tag, line: rec.line, attrs });
  }
  readings.push({ elements, document: label, registry: declarations });
  return readings;
};

export interface DataBindingInventoryEntry {
  readonly contract: string;
  readonly consumers: ReadonlyArray<{
    readonly widget: string | null;
    readonly input: string;
  }>;
}

export const dataBindingInventory = (
  lfElements: ReadonlyArray<Pick<LfElementRecord, "tag" | "line" | "attrs">>,
  registry: RegistryObject,
): Record<string, DataBindingInventoryEntry> => {
  const map = new Map<
    string,
    {
      readonly contract: string;
      readonly consumers: Array<{ readonly widget: string | null; readonly input: string }>;
    }
  >();
  for (const { record: rec, input, spec, source } of dataBindings(lfElements, registry)) {
    let entry = map.get(source);
    if (entry === undefined) {
      entry = { contract: String(spec["contract"]), consumers: [] };
      map.set(source, entry);
    }
    entry.consumers.push({ widget: rec.attrs["id"] ?? null, input });
  }
  const out: Record<string, DataBindingInventoryEntry> = {};
  for (const source of [...map.keys()].sort()) {
    out[source] = map.get(source)!;
  }
  return out;
};

// ============================================================================
// Page data reading & bound-file sources
// ============================================================================

export const sourceFilePath = (
  pageDir: string,
  source: string,
  pathService: Path.Path,
): string => pathService.join(pageDir, DATA_DIR, `${source}.json`);

export const judgeDataReading = <
  T extends { readonly contract: string; readonly revision: string; readonly value?: unknown; readonly error?: string },
>(
  sourceName: string,
  reading: T,
  registry: RegistryObject,
): T => {
  if (!Object.hasOwn(reading, "value")) return reading;
  const err = payloadError(
    `source ${formatQuoted(sourceName)}`,
    reading.contract,
    reading.value,
    registry,
  );
  if (err === null) return reading;
  const { value: _v, ...rest } = reading;
  return { ...rest, error: err } as T;
};

/** Every published source name on disk, sorted (`data._source_names`). */
const sourceNames = Effect.fn("data.sourceNames")(function* (
  pageDir: string,
): Effect.fn.Return<
  ReadonlyArray<string>,
  PlatformError.PlatformError,
  FileSystem.FileSystem | Path.Path
> {
  const pathService = yield* Path.Path;
  const paths = yield* DATA_SOURCE_RECORD.glob(pathService.join(pageDir, DATA_DIR));
  return paths.map((p) => pathService.parse(p).name).sort();
});

/** Source -> contract map for publications plus granted bound files (`data.read_contracts`). */
export const readContracts = Effect.fn("data.readContracts")(function* (
  pageDir: string,
): Effect.fn.Return<
  Map<string, string>,
  PlatformError.PlatformError,
  FileSystem.FileSystem | Path.Path
> {
  const pathService = yield* Path.Path;
  const names = yield* sourceNames(pageDir);
  const contracts = new Map<string, string>();
  for (const name of names) {
    const pub = yield* DATA_SOURCE_RECORD.read(
      sourceFilePath(pageDir, name, pathService),
    ).pipe(Effect.catchTag("RecordCorruptError", () => Effect.undefined));
    if (pub !== undefined) contracts.set(name, pub.contract);
  }
  const bound = yield* boundPaths(pageDir);
  for (const binding of bound.keys()) {
    contracts.set(binding, FILE_CONTRACT);
  }
  return contracts;
});

/** Read one published source and judge it against `registry` (`data.read_source`). */
const readSource = Effect.fn("data.readSource")(function* (
  pageDir: string,
  source: string,
  registry: RegistryObject,
): Effect.fn.Return<
  DataSourceEntry | null,
  PlatformError.PlatformError,
  FileSystem.FileSystem | Path.Path
> {
  const pathService = yield* Path.Path;
  const pub = yield* DATA_SOURCE_RECORD.read(
    sourceFilePath(pageDir, source, pathService),
  ).pipe(Effect.catchTag("RecordCorruptError", () => Effect.undefined));
  if (pub === undefined) return null;
  const reading: DataSourceEntry = {
    contract: pub.contract,
    revision: valueRevision(pub.value),
    run: pub.run,
    updated: pub.updated,
    value: pub.value,
  };
  return judgeDataReading(source, reading, registry);
});

const fileStampKey = (
  filePath: string,
  label: string,
  stamp: ReadonlyArray<bigint | string>,
): string => {
  const fmtStamp =
    stamp.length === 1
      ? `(${typeof stamp[0] === "string" ? formatQuoted(stamp[0]) : stamp[0]!.toString()},)`
      : `(${stamp.map((x) => (typeof x === "string" ? formatQuoted(x) : x.toString())).join(", ")})`;
  return `(${formatQuoted(filePath)}, ${formatQuoted(label)}, ${fmtStamp})`;
};

const formatLocalIsoMillis = (epochMs: number): string => {
  const zoned = DateTime.setZone(
    DateTime.makeUnsafe(epochMs),
    DateTime.zoneMakeLocal(),
  );
  return DateTime.formatIsoOffset(zoned);
};

const readFileAsSource = Effect.fnUntraced(function* (
  pageDir: string,
  binding: string,
  filePath: string,
  label: string,
  nowIso: string,
): Effect.fn.Return<DataSourceEntry, never, FileSystem.FileSystem | Path.Path> {
  const read = yield* readBound(pageDir, filePath, label).pipe(
    Effect.match({
      onSuccess: (ok) => ({ _tag: "ok" as const, ...ok }),
      onFailure: (error) => ({ _tag: "err" as const, error }),
    }),
  );
  if (read._tag === "err") {
    const errText = read.error.message;
    return {
      contract: FILE_CONTRACT,
      revision: valueRevision(errText),
      run: sha256Hex(fileStampKey(filePath, label, [errText])).slice(0, 16),
      updated: nowIso,
      error: errText,
    };
  }
  const value = {
    key: binding,
    name: label,
    text: read.snapshot.text,
    revision: read.snapshot.revision,
  };
  const { ino, mtimeMs, mtimeNs, ctimeNs, size } = read.stat;
  return {
    contract: FILE_CONTRACT,
    revision: valueRevision(value),
    run: sha256Hex(fileStampKey(filePath, label, [ino, mtimeNs, ctimeNs, size])).slice(
      0,
      16,
    ),
    updated: formatLocalIsoMillis(mtimeMs),
    value,
  };
});

/** Each granted bound file read as a `text-document` source (`data.file_sources`). */
const fileSources = Effect.fn("data.fileSources")(function* (
  pageDir: string,
  nowIso?: string,
): Effect.fn.Return<
  Map<string, DataSourceEntry>,
  PlatformError.PlatformError,
  FileSystem.FileSystem | Path.Path
> {
  const paths = yield* boundPaths(pageDir);
  const out = new Map<string, DataSourceEntry>();
  if (paths.size === 0) return out;
  const shown = labels(paths);
  const now = nowIso ?? (yield* DateTime.now.pipe(Effect.map(DateTime.formatIso)));
  for (const [binding, filePath] of paths) {
    out.set(
      binding,
      yield* readFileAsSource(pageDir, binding, filePath, shown.get(binding)!, now),
    );
  }
  return out;
});

/** Read one source (bound file overriding publication) (`data.source_reading`). */
export const sourceReading = Effect.fn("data.sourceReading")(function* (
  pageDir: string,
  source: string,
  registry: RegistryObject,
  nowIso?: string,
): Effect.fn.Return<
  DataSourceEntry | null,
  PlatformError.PlatformError,
  FileSystem.FileSystem | Path.Path
> {
  const paths = yield* boundPaths(pageDir);
  const boundPath = paths.get(source);
  if (boundPath !== undefined) {
    const shown = labels(paths);
    const now = nowIso ?? (yield* DateTime.now.pipe(Effect.map(DateTime.formatIso)));
    const entry = yield* readFileAsSource(
      pageDir,
      source,
      boundPath,
      shown.get(source)!,
      now,
    );
    return judgeDataReading(source, entry, registry);
  }
  return yield* readSource(pageDir, source, registry);
});

/**
 * Digest of all current sources' contracts, revisions, runs, errors, and
 * validity used to key `render-reading@57` and `drawn-visuals@74` caches.
 */
export const dataVersion = (
  sources: Readonly<Record<string, DataSourceEntry>>,
): string => {
  const summary: Record<string, ReadonlyArray<unknown>> = {};
  for (const [source, reading] of Object.entries(sources)) {
    summary[source] = [
      reading.contract,
      reading.revision ?? null,
      reading.run ?? null,
      reading.error ?? null,
      Object.hasOwn(reading, "value"),
    ];
  }
  return sha256Hex(asciiJsonString(summary)).slice(0, 16);
};

/** Read and judge all publications + bound files once per call (`data.read_data`). */
export const readData = Effect.fn("data.readData")(function* (
  pageDir: string,
  registry: RegistryObject | null,
  nowIso?: string,
): Effect.fn.Return<
  StoredData,
  PlatformError.PlatformError,
  FileSystem.FileSystem | Path.Path
> {
  if (registry === null) {
    return { version: dataVersion({}), sources: {} };
  }
  const names = yield* sourceNames(pageDir);
  const sources: Record<string, DataSourceEntry> = {};
  for (const name of names) {
    const entry = yield* readSource(pageDir, name, registry);
    if (entry !== null) sources[name] = entry;
  }
  const files = yield* fileSources(pageDir, nowIso);
  for (const [binding, entry] of files) {
    sources[binding] = judgeDataReading(binding, entry, registry);
  }
  return { version: dataVersion(sources), sources };
});

export const dataOf = (
  stored: StoredData,
  chosen: ReadonlySet<string>,
): StoredData => {
  const sources: Record<string, DataSourceEntry> = {};
  for (const [source, reading] of Object.entries(stored.sources)) {
    if (chosen.has(source)) sources[source] = reading;
  }
  return { version: dataVersion(sources), sources };
};

export const dataErrors = (stored: StoredData): ReadonlyArray<string> => {
  const errors: Array<string> = [];
  for (const reading of Object.values(stored.sources)) {
    if (reading.error !== undefined) errors.push(reading.error);
  }
  return errors;
};

/** Write one or more data publications atomically (`data.write_data`). */
export const writeData = Effect.fn("data.writeData")(function* (
  pageDir: string,
  publications: Readonly<Record<string, DataSourcePublication>>,
): Effect.fn.Return<
  void,
  PlatformError.PlatformError,
  FileSystem.FileSystem | Path.Path
> {
  const fs = yield* FileSystem.FileSystem;
  const pathService = yield* Path.Path;
  const dir = pathService.join(pageDir, DATA_DIR);
  yield* fs
    .makeDirectory(dir, { recursive: true })
    .pipe(Effect.catchIf(isAbsentError, () => Effect.void));
  for (const [source, pub] of Object.entries(publications)) {
    yield* DATA_SOURCE_RECORD.write(sourceFilePath(pageDir, source, pathService), pub);
  }
});

/** Helper turning a `DataContractError` into a `RefusedError`. */
export const dataRefused = (err: DataContractError): RefusedError =>
  new RefusedError({ reason: err.message });
