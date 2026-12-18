/**
 * The Python a test calls a module of `tests/in_page/` through.
 *
 * Each exported function of `tests/in_page/name.ts` gets a Python function of the same
 * name in snake case, in `tests/in_page/name.py`, which runs it in the page
 * (`call` in tests/browser_sources.py). A function whose first parameter is an element
 * takes a Playwright Locator or ElementHandle for it; any other takes the Page or Frame
 * to run in. Parameter and return types carry over where Python has the same type
 * (strings, numbers, booleans, string literals, null, arrays and unions of them), and
 * are `Any` elsewhere, so `ty` refuses a call to a function the module no longer
 * exports, a call with the wrong arguments, and a Page where an element belongs.
 * The function's doc comment becomes its docstring.
 *
 * `build/typescript.mjs` writes these beside the JavaScript it compiles, and checks
 * them the same way.
 */
import { parseSync } from "oxc-parser";

const ELEMENT = /^(Element|Node|(HTML|SVG|MathML)\w*Element)$/;

const snake = (name) => name.replace(/[A-Z]/g, (letter) => `_${letter.toLowerCase()}`);

/** The Python annotation for a TypeScript type node, or `Any`. */
function annotation(node) {
  switch (node?.type) {
    case "TSStringKeyword":
      return "str";
    case "TSNumberKeyword":
      return "float";
    case "TSBooleanKeyword":
      return "bool";
    case "TSNullKeyword":
    case "TSUndefinedKeyword":
    case "TSVoidKeyword":
      return "None";
    case "TSLiteralType":
      return typeof node.literal.value === "string"
        ? `Literal[${JSON.stringify(node.literal.value)}]`
        : typeof node.literal.value === "boolean"
          ? `Literal[${node.literal.value ? "True" : "False"}]`
          : "float";
    case "TSTypeLiteral":
      return "dict[str, Any]";
    case "TSArrayType":
      return `list[${annotation(node.elementType)}]`;
    case "TSTypeOperator":
      return node.operator === "readonly" ? annotation(node.typeAnnotation) : "Any";
    case "TSUnionType": {
      const members = [...new Set(node.types.map(annotation))];
      if (members.includes("Any")) return "Any";
      const literals = members.filter((member) => member.startsWith("Literal["));
      const others = members.filter((member) => !member.startsWith("Literal["));
      return [
        ...(literals.length
          ? [`Literal[${literals.map((member) => member.slice(8, -1)).join(", ")}]`]
          : []),
        ...others,
      ].join(" | ");
    }
    case "TSTypeReference":
      if (node.typeName.name === "Promise" && node.typeArguments?.params.length === 1)
        return annotation(node.typeArguments.params[0]);
      return "Any";
    default:
      return "Any";
  }
}

const isElement = (parameter) =>
  parameter.typeAnnotation?.typeAnnotation.type === "TSTypeReference" &&
  ELEMENT.test(parameter.typeAnnotation.typeAnnotation.typeName.name ?? "");

/** A Python parameter for a TypeScript one. */
function parameter(node) {
  const optional = node.type === "AssignmentPattern" || node.optional;
  const target = node.type === "AssignmentPattern" ? node.left : node;
  if (target.type !== "Identifier")
    throw new Error("an in-page function names each parameter: destructure inside it");
  const type = annotation(target.typeAnnotation?.typeAnnotation);
  return {
    name: snake(target.name),
    text: optional
      ? `${snake(target.name)}: ${type === "Any" || type.includes("None") ? type : `${type} | None`} = None`
      : `${snake(target.name)}: ${type}`,
  };
}

/** The exported functions of a module: `export function` and `export const` arrows. */
function exported(program) {
  const functions = [];
  for (const statement of program.body) {
    if (statement.type !== "ExportNamedDeclaration" || !statement.declaration) continue;
    const declaration = statement.declaration;
    if (declaration.type === "FunctionDeclaration")
      functions.push({ statement, name: declaration.id.name, fn: declaration });
    else if (declaration.type === "VariableDeclaration")
      for (const { id, init } of declaration.declarations)
        if (
          init?.type === "ArrowFunctionExpression" ||
          init?.type === "FunctionExpression"
        )
          functions.push({ statement, name: id.name, fn: init });
  }
  return functions;
}

/** The doc comment just before `start`, as plain lines. */
function doc(comments, source, start) {
  const comment = comments.findLast((comment) => comment.end <= start);
  if (
    !comment ||
    comment.type !== "Block" ||
    !comment.value.startsWith("*") ||
    source.slice(comment.end, start).trim()
  )
    return [];
  const [first, ...rest] = comment.value
    .replace(/^\*/, "")
    .split("\n")
    .map((line, index) => (index ? line.replace(/^\s*\*/, "") : line).trimEnd());
  const indent = Math.min(
    ...rest.filter((line) => line.trim()).map((line) => line.match(/^ */)[0].length),
  );
  return [first.trim(), ...rest.map((line) => line.slice(indent))]
    .join("\n")
    .trim()
    .split("\n");
}

/** `head(items)` on one line where it fits in 88 columns at `indent`, and otherwise
 * one item a line, as ruff would format it. */
function fitted(head, items, tail, indent) {
  const line = `${indent}${head}(${items.join(", ")})${tail}`;
  if (line.length <= 88) return [line];
  return [
    `${indent}${head}(`,
    ...items.map((item) => `${indent}    ${item},`),
    `${indent})${tail}`,
  ];
}

/** The Python module that calls each function `source`, the module `name`, exports. */
export function pythonCallers(source, name, banner) {
  const module = name.replace(/^.*\//, "").replace(/\.ts$/, "");
  const { program, comments, errors } = parseSync(name, source);
  if (errors.length) throw new Error(`${name}: ${errors[0].message}`);
  const lines = [];
  for (const { statement, name: exportName, fn } of exported(program)) {
    const parameters = fn.params.map(parameter);
    const element = fn.params.length > 0 && isElement(fn.params[0]);
    const [first, ...rest] = element ? parameters : [null, ...parameters];
    const target = element ? `${first.name}: Element` : "page: Document";
    const returns = annotation(fn.returnType?.typeAnnotation);
    const text = doc(comments, source, statement.start);
    lines.push(
      "",
      "",
      ...fitted(
        `def ${snake(exportName)}`,
        [target, ...rest.map((parameter) => parameter.text)],
        ` -> ${returns}:`,
        "",
      ),
    );
    if (text.length === 1) lines.push(`    """${text[0]}"""`);
    else if (text.length)
      lines.push(
        `    """${text[0]}`,
        ...text.slice(1).map((line) => (line ? `    ${line}` : "")),
        '    """',
      );
    lines.push(
      ...fitted(
        "return call",
        [
          element ? first.name : "page",
          JSON.stringify(module),
          JSON.stringify(exportName),
          ...rest.map((parameter) => parameter.name),
        ],
        "",
        "    ",
      ),
    );
  }
  const body = lines.join("\n");
  const typing = ["Any", "Literal"].filter((name) =>
    new RegExp(`\\b${name}\\b`).test(body),
  );
  return [
    banner,
    `"""Run the functions of ${module}.ts in a page."""`,
    "",
    ...(typing.length ? [`from typing import ${typing.join(", ")}`, ""] : []),
    `from browser_sources import ${[
      ...["Document", "Element"].filter((name) =>
        new RegExp(`: ${name}\\b`).test(body),
      ),
      "call",
    ].join(", ")}`,
    body,
    "",
  ].join("\n");
}
