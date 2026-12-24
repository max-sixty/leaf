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

export const parseProgram = (source: string): AstNode | undefined => {
  const options: acorn.Options = {
    ecmaVersion: "latest",
    sourceType: "module",
    allowHashBang: true,
    allowReturnOutsideFunction: true,
  };
  let parsed: unknown;
  try {
    parsed = acorn.parse(source, options);
  } catch {
    try {
      parsed = acorn.parse(source, { ...options, sourceType: "script" });
    } catch {
      return undefined;
    }
  }
  return isAstNode(parsed) ? parsed : undefined;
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
 * Extract literal import/export specifiers from JavaScript source in document
 * order that name a file (`/`, `./`, `../`) or `http(s):` URL, leaving package
 * names, other schemes (such as `node:`), and escaped or computed specifiers
 * to the browser.
 */
export const extractJsImports = (source: string): ReadonlyArray<string> => {
  const program = parseProgram(source);
  if (program === undefined) return [];

  const found: Array<readonly [number, number, string]> = [];
  const recordLiteral = (lit: AstNode & { readonly value: string }): void => {
    let specifier = source.slice(lit.start + 1, lit.end - 1);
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
      return;
    }
    found.push([lit.start, lit.end, specifier]);
  };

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
        recordLiteral(node.source);
      }
    }

    // Push child nodes in reverse order so document-order traversal stays
    // stack-safe on deeply nested bundles.
    const children = astChildren(node);
    for (let i = children.length - 1; i >= 0; i--) {
      stack.push(children[i]![1]);
    }
  }

  found.sort((a, b) => a[0] - b[0] || b[1] - a[1]);
  return found.map(([, , specifier]) => specifier);
};
