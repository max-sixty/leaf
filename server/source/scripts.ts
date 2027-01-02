/**
 * Pure-JS JavaScript import reader using `acorn`.
 *
 * Extracts static `import` / `export ... from` declarations and static-literal
 * dynamic `import("...")` expressions, keeping raw un-decoded specifiers so
 * escaped paths cannot smuggle past URL checks.
 */
import * as acorn from "acorn";

export interface AstNode {
  readonly type: string;
  readonly start: number;
  readonly end: number;
  readonly [key: string]: unknown;
}

export const isAstNode = (value: unknown): value is AstNode =>
  typeof value === "object" &&
  value !== null &&
  typeof (value as { readonly type?: unknown }).type === "string" &&
  typeof (value as { readonly start?: unknown }).start === "number" &&
  typeof (value as { readonly end?: unknown }).end === "number";

const isStringLiteral = (node: unknown): node is AstNode & { readonly value: string } =>
  isAstNode(node) && node.type === "Literal" && typeof node.value === "string";

interface JsParseError {
  readonly line: number;
  readonly column: number;
  readonly message: string;
}

/** A parsed script, or where its syntax error stands. */
export type ParseProgramResult =
  | { readonly program: AstNode; readonly error?: undefined }
  | { readonly program?: undefined; readonly error: JsParseError };

const acornErrorInfo = (error: unknown): JsParseError => {
  const loc =
    typeof error === "object" &&
    error !== null &&
    "loc" in error &&
    typeof (error as { loc?: unknown }).loc === "object" &&
    (error as { loc?: unknown }).loc !== null
      ? (error as { loc: { line?: unknown; column?: unknown } }).loc
      : undefined;
  const line =
    typeof loc?.line === "number" && Number.isInteger(loc.line) && loc.line >= 1
      ? loc.line
      : 1;
  const column =
    typeof loc?.column === "number" && Number.isInteger(loc.column) && loc.column >= 0
      ? loc.column + 1
      : 1;
  const rawMessage = error instanceof Error ? error.message : String(error);
  const message = rawMessage.replace(/\s*\(\d+:\d+\)$/, "");
  return { line, column, message };
};

export const parseProgramResult = (source: string): ParseProgramResult => {
  const options: acorn.Options = {
    ecmaVersion: "latest",
    sourceType: "module",
    allowHashBang: true,
  };
  let moduleError: unknown;
  try {
    const parsed: unknown = acorn.parse(source, options);
    if (isAstNode(parsed)) return { program: parsed };
  } catch (error) {
    moduleError = error;
  }
  try {
    const parsed: unknown = acorn.parse(source, { ...options, sourceType: "script" });
    if (isAstNode(parsed)) return { program: parsed };
  } catch {
    // Report the module parse error since Leaf browser modules are ES modules.
  }
  return { error: acornErrorInfo(moduleError ?? new Error("syntax error")) };
};

/** Direct AST child entries (`[fieldKey, childNode]`) of `node` in document order. */
export const astChildren = (node: AstNode): Array<readonly [string, AstNode]> => {
  const children: Array<readonly [string, AstNode]> = [];
  for (const key of Object.keys(node)) {
    if (key === "type" || key === "start" || key === "end") continue;
    const value = node[key];
    if (Array.isArray(value)) {
      for (const item of value) {
        if (isAstNode(item)) children.push([key, item]);
      }
    } else if (isAstNode(value)) {
      children.push([key, value]);
    }
  }
  return children;
};

/**
 * Extract literal import/export specifier spans `[start, end]` from JavaScript
 * source in document order for static imports, re-exports, and literal dynamic
 * `import("...")` expressions.
 */
export const extractJsImportSpans = (
  source: string,
  { program }: ParseProgramResult = parseProgramResult(source),
): ReadonlyArray<readonly [start: number, end: number]> => {
  if (program === undefined) return [];

  const found: Array<readonly [number, number]> = [];
  const stack: Array<AstNode> = [program];
  while (stack.length > 0) {
    const node = stack.pop()!;
    if (
      node.type === "ImportDeclaration" ||
      node.type === "ExportNamedDeclaration" ||
      node.type === "ExportAllDeclaration" ||
      node.type === "ImportExpression"
    ) {
      if (isStringLiteral(node.source)) {
        found.push([node.source.start, node.source.end]);
      }
    }

    const children = astChildren(node);
    for (let i = children.length - 1; i >= 0; i--) {
      stack.push(children[i]![1]);
    }
  }

  found.sort((a, b) => a[0] - b[0] || b[1] - a[1]);
  return found;
};

/**
 * Extract literal import/export specifiers from JavaScript source in document
 * order that name a file (`/`, `./`, `../`) or `http(s):` URL, leaving package
 * names, other schemes (such as `node:`), and escaped or computed specifiers
 * to the browser.
 */
export const extractJsImports = (
  source: string,
  parsed = parseProgramResult(source),
): ReadonlyArray<string> => {
  const found: Array<string> = [];
  for (const [start, end] of extractJsImportSpans(source, parsed)) {
    let specifier = source.slice(start + 1, end - 1);
    const absolute = URL.parse(specifier);
    if (
      absolute !== null &&
      (absolute.protocol === "http:" || absolute.protocol === "https:")
    ) {
      specifier = absolute.href;
    } else if (
      !specifier.startsWith("/") &&
      !specifier.startsWith("./") &&
      !specifier.startsWith("../")
    ) {
      continue;
    }
    found.push(specifier);
  }
  return found;
};
