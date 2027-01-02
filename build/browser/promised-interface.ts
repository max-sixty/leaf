/** What the page protocol holds of the interface a page's own widgets call
 * (`$promised` in `browser/runtime/kernel-registry.json`), read from the public
 * declarations the build has just written (`public-types.ts`).
 *
 * A call breaks when a parameter or an option is renamed, retyped or newly required, and
 * keeps working when an optional one is added. That is what `protocol.ts` already says of
 * a saved record's fields, so a function is written here as the schema of its parameters
 * and its result, and a type as the schema of its members. Any other type is held as its
 * text, so a change to it that no caller would notice is still refused.
 *
 * Effect UI's exports and the styling names are held by name alone. So is what a type
 * declared in another file holds.
 */
import path from "node:path";
import { parseSync } from "oxc-parser";
import kernel from "../../browser/runtime/kernel-registry.json" with { type: "json" };
import type { JsonSchemaObject } from "../../server/source/registry-types.ts";
import { PUBLIC_TYPES_DIR } from "../dependency-outputs.mjs";

export interface PromisedNames {
  readonly modules: Readonly<Record<string, readonly string[]>>;
  readonly styling: readonly string[];
}

const { properties, classes, attributes } = kernel["$public-styling"];
const publicStyling = new Set([...properties, ...classes, ...attributes]);

interface Node {
  readonly type: string;
  readonly start: number;
  readonly end: number;
  readonly [key: string]: any;
}
interface Declarations {
  readonly source: string;
  readonly body: readonly Node[];
}

export function promisedInterface(
  { modules, styling }: PromisedNames,
  outputs: ReadonlyMap<string, Uint8Array>,
): Record<string, JsonSchemaObject> {
  const parsed = new Map<string, Declarations>();
  const read = (file: string): Declarations => {
    const known = parsed.get(file);
    if (known) return known;
    const source = Buffer.from(outputs.get(file)!).toString("utf8");
    const body = parseSync(file, source).program.body as readonly Node[];
    const found = { source, body };
    parsed.set(file, found);
    return found;
  };
  const named = (body: readonly Node[], name: string): Node[] =>
    body.flatMap((statement) => {
      const declared = statement["declaration"] ?? statement;
      const all: Node[] = declared.declarations ?? [declared];
      return all.filter((node) => node["id"]?.name === name);
    });

  const typeSchema = (file: string, node: Node, within: readonly string[]): any => {
    const { source, body } = read(file);
    const type: Node = node.type === "TSTypeAnnotation" ? node["typeAnnotation"] : node;
    if (type.type === "TSFunctionType") return callSchema(file, type, within);
    if (/^TS(?:ParenthesizedType|TypeAliasDeclaration)$/.test(type.type))
      return typeSchema(file, type["typeAnnotation"], within);
    // A schema class extends a constant that holds all its members.
    if (type.type === "ClassDeclaration" && !type["body"].body.length)
      return typeSchema(
        file,
        named(body, type["superClass"].name)[0]!["id"].typeAnnotation,
        within,
      );
    const members: readonly Node[] | undefined =
      type.type === "TSTypeLiteral"
        ? type["members"]
        : type.type === "TSInterfaceDeclaration" && !type["extends"].length
          ? type["body"].body
          : undefined;
    if (
      members?.every((member) => /^TS(?:Property|Method)Signature$/.test(member.type))
    ) {
      const nameOf = ({ key }: Node): string => key.name ?? String(key.value);
      return {
        type: "object",
        properties: Object.fromEntries(
          members.map((member) => [
            nameOf(member),
            member.type === "TSMethodSignature"
              ? callSchema(file, member, within)
              : typeSchema(file, member["typeAnnotation"], within),
          ]),
        ),
        required: members.filter((member) => !member["optional"]).map(nameOf),
      };
    }
    const reference: string | undefined =
      type.type === "TSTypeReference" ? type["typeName"].name : undefined;
    if (reference !== undefined && !within.includes(reference)) {
      const [declared] = named(body, reference);
      if (
        declared &&
        !declared["typeParameters"] &&
        (declared.type === "TSTypeAliasDeclaration" ||
          (declared.type === "TSInterfaceDeclaration" && !declared["extends"].length))
      )
        return typeSchema(file, declared, [...within, reference]);
    }
    return {
      const: source
        .slice(type.start, type.end)
        .replace(/\/\*[^]*?\*\//g, "")
        .replace(/import\("[^"]*"\)\./g, "")
        .replace(/\s+/g, " "),
    };
  };

  const callSchema = (file: string, call: Node, within: readonly string[]): any => {
    const params: readonly Node[] = call["params"];
    const annotation = (param: Node): Node | undefined =>
      param["typeAnnotation"] ?? param["argument"]?.typeAnnotation;
    return {
      properties: {
        ...Object.fromEntries(
          params.map((param, i) => [
            param.type === "RestElement" ? `...${i + 1}` : `${i + 1}`,
            annotation(param) ? typeSchema(file, annotation(param)!, within) : {},
          ]),
        ),
        ...(call["returnType"] && {
          result: typeSchema(file, call["returnType"], within),
        }),
      },
      required: params.flatMap((param, i) =>
        param["optional"] || param.type === "RestElement" ? [] : [`${i + 1}`],
      ),
    };
  };

  const exported = (file: string, name: string): JsonSchemaObject | undefined => {
    const { body } = read(file);
    for (const statement of body)
      for (const { local, exported: as } of (statement["specifiers"] as Node[]) ?? [])
        if (statement.type === "ExportNamedDeclaration" && as.name === name) {
          const from = statement["source"]?.value as string | undefined;
          if (from === undefined) return exported(file, local.name);
          return exported(
            path.posix
              .join(path.posix.dirname(file), from)
              .replace(/(?:\.d)?\.js$/, ".d.ts"),
            local.name,
          );
        }
    const found = named(body, name);
    if (!found.length) return undefined;
    const schemas = found.map((node) =>
      node["params"]
        ? callSchema(file, node, [name])
        : typeSchema(file, node["id"].typeAnnotation ?? node, [name]),
    );
    return schemas.length === 1 ? schemas[0] : { allOf: schemas };
  };

  const entries = Object.entries(modules).flatMap(([url, names]) =>
    names.map((name): readonly [string, JsonSchemaObject] => {
      const file = `${PUBLIC_TYPES_DIR}${url.replace(/\.js$/, ".d.ts")}`;
      if (url.startsWith("/vendor/"))
        return [
          `${url} ${name}`,
          new RegExp(`\\b${name}\\b`).test(read(file).source) ? {} : missing(url, name),
        ];
      return [`${url} ${name}`, exported(file, name) ?? missing(url, name)];
    }),
  );
  return Object.fromEntries([
    ...entries,
    ...styling.map((name): readonly [string, JsonSchemaObject] => [
      name,
      publicStyling.has(name) ? {} : missing("$public-styling", name),
    ]),
  ]);
}

const missing = (url: string, name: string): never => {
  throw new Error(
    `$promised in browser/runtime/kernel-registry.json names ${name}, which ${url} no longer has. Keep it beside what replaced it. Before 1.0 it may leave $promised instead.`,
  );
};
