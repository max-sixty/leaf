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

/** What a browser reads a script as: its two grammars each allow what the other doesn't. */
export type ScriptUse = "module" | "classic";

/** A script with the grammar that read it, or where its syntax error stands. */
export type ParseProgramResult =
  | { readonly program: AstNode; readonly use: ScriptUse; readonly error?: undefined }
  | {
      readonly program?: undefined;
      readonly use?: undefined;
      readonly error: JsParseError;
    };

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

/** Parse `source` as the browser will use it, or by whichever grammar reads it where its
 *  use isn't known. What neither reads is reported as a module, as Leaf's own are. */
export const parseProgramResult = (
  source: string,
  known?: ScriptUse,
): ParseProgramResult => {
  let failed: unknown;
  for (const use of known !== undefined ? [known] : (["module", "classic"] as const)) {
    try {
      const program: unknown = acorn.parse(source, {
        ecmaVersion: "latest",
        sourceType: use === "module" ? "module" : "script",
        allowHashBang: true,
      });
      if (isAstNode(program)) return { program, use };
    } catch (error) {
      failed ??= error;
    }
  }
  return { error: acornErrorInfo(failed) };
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

type JsImportSpan = readonly [
  start: number,
  end: number,
  names: ReadonlyArray<string> | null,
  json: boolean,
];

const nameOf = (node: unknown): string =>
  isAstNode(node) ? String(node["name"] ?? node["value"]) : "";

/** The names a static import or re-export takes from the module it names. */
const takenNames = (node: AstNode): ReadonlyArray<string> =>
  ((node["specifiers"] ?? []) as ReadonlyArray<AstNode>).flatMap((taken) => {
    if (taken.type === "ImportDefaultSpecifier") return ["default"];
    if (taken.type === "ImportSpecifier") return [nameOf(taken["imported"])];
    return taken.type === "ExportSpecifier" ? [nameOf(taken["local"])] : [];
  });

const asksForJson = (node: AstNode): boolean =>
  ((node["attributes"] ?? []) as ReadonlyArray<AstNode>).some(
    ({ key, value }) => nameOf(key) === "type" && nameOf(value) === "json",
  );

/**
 * Extract literal import/export specifier spans `[start, end, names, json]` from
 * JavaScript source in document order for static imports and re-exports, with the names
 * each takes and whether it asks for JSON (`with { type: "json" }`), and for literal
 * dynamic `import("...")` expressions, whose `names` is null.
 */
export const extractJsImportSpans = (
  source: string,
  { program }: ParseProgramResult = parseProgramResult(source),
): ReadonlyArray<JsImportSpan> => {
  if (program === undefined) return [];

  const found: Array<JsImportSpan> = [];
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
        found.push([
          node.source.start,
          node.source.end,
          node.type === "ImportExpression" ? null : takenNames(node),
          asksForJson(node),
        ]);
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

/** `specifier` where it names a file (`/`, `./`, `../`) or `http(s):` URL, else null. */
export const fileSpecifier = (specifier: string): string | null => {
  const absolute = URL.parse(specifier);
  if (absolute !== null && /^https?:$/.test(absolute.protocol)) return absolute.href;
  return /^\.{0,2}\//.test(specifier) ? specifier : null;
};

/**
 * Extract literal import/export specifiers from JavaScript source in document
 * order that name a file (`/`, `./`, `../`) or `http(s):` URL, leaving package
 * names, other schemes (such as `node:`), and escaped or computed specifiers
 * to the browser.
 */
export const extractJsImports = (source: string): ReadonlyArray<string> =>
  extractJsImportSpans(source).flatMap(
    ([start, end]) => fileSpecifier(source.slice(start + 1, end - 1)) ?? [],
  );
