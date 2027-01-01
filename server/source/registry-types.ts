/**
 * Structural TypeScript derivation from Leaf's JSON Schemas and package `registry.json`
 * declarations.
 *
 * Shared by both `build/browser/contract-types.ts` (kernel, served state and HTTP
 * API) and `leaf package types` / `leaf package init --widget`
 * (per-package `registry.d.ts` declarations for `state`, `RecordAction`, and data
 * contracts).
 */
import { Predicate } from "effect";
import {
  completeDeclarations,
  detailSchema,
  elementDeclaration,
  type ElementDeclaration,
  type RegistryObject,
  type VerbSpec,
  verbWriter,
} from "./registry";

export const ANNOTATIONS = new Set([
  "description",
  "title",
  "$schema",
  "$id",
  "$comment",
]);

export interface JsonSchemaObject {
  readonly $ref?: string;
  readonly $defs?: Readonly<Record<string, JsonSchema>>;
  readonly const?: unknown;
  readonly enum?: readonly unknown[];
  readonly allOf?: readonly JsonSchemaObject[];
  readonly anyOf?: readonly JsonSchemaObject[];
  readonly oneOf?: readonly JsonSchemaObject[];
  readonly not?: JsonSchemaObject;
  readonly type?: string | readonly string[];
  readonly prefixItems?: readonly JsonSchema[];
  readonly items?: JsonSchema;
  readonly maxItems?: number;
  readonly properties?: Readonly<Record<string, JsonSchema>>;
  readonly required?: readonly string[];
  readonly additionalProperties?: JsonSchema;
  readonly unevaluatedProperties?: boolean;
  readonly maxProperties?: number;
  readonly [key: string]: unknown;
}

export type JsonSchema = boolean | JsonSchemaObject;

interface DataContractEntry {
  readonly schema: JsonSchemaObject;
}

const defaultReference = (ref: string): string => {
  const [uri = "", pointer = ""] = ref.split("#");
  if (!uri) {
    if (pointer.startsWith("/$api/")) return `Api${pointer.slice("/$api/".length)}`;
    const [name, ...fields] = pointer.replace("/$defs/", "").split("/properties/");
    return `Served${name || "State"}${fields.map((field) => `[${JSON.stringify(field)}]`).join("")}`;
  }
  if (uri === "leaf:browser-command") return "BrowserCommand";
  const named =
    uri === "leaf:event"
      ? "Event"
      : `EventMap[${JSON.stringify(uri.replace(/^leaf:(event|message)\//, ""))}]`;
  const field = pointer.replace("/properties/", "");
  return field ? `Exclude<${named}[${JSON.stringify(field)}], undefined>` : named;
};

/** Derive a structural TypeScript type expression from a JSON Schema. */
export function typeOf(
  input: JsonSchema,
  referenceName: (ref: string) => string = defaultReference,
): string {
  if (input === false) return "never";
  if (input === true) return "unknown";
  const schema = Object.fromEntries(
    Object.entries(input).filter(([key]) => !ANNOTATIONS.has(key)),
  ) as JsonSchemaObject;
  if (Object.keys(schema).length === 0) return "unknown";
  if ("const" in schema) return JSON.stringify(schema.const);
  if (schema.enum) return schema.enum.map((item) => JSON.stringify(item)).join(" | ");
  if (schema.allOf) {
    const { allOf, ...rest } = schema;
    return typeOf(Object.assign(rest, ...allOf), referenceName);
  }
  if (schema.anyOf || schema.oneOf) {
    const { anyOf, oneOf, ...base } = schema;
    return (anyOf ?? oneOf ?? [])
      .map((branch) =>
        typeOf(
          {
            ...base,
            ...branch,
            properties: { ...base.properties, ...branch.properties },
            required: [...(base.required ?? []), ...(branch.required ?? [])],
          },
          referenceName,
        ),
      )
      .join(" | ");
  }
  if (schema.$ref) {
    const { $ref, ...rest } = schema;
    const named = referenceName($ref);
    return Object.keys(rest.properties ?? {}).length
      ? `${named} & ${typeOf({ type: "object", unevaluatedProperties: false, ...rest }, referenceName)}`
      : named;
  }
  if (Array.isArray(schema.type))
    return schema.type
      .map((type) => typeOf({ ...schema, type }, referenceName))
      .join(" | ");
  switch (schema.type) {
    case "string":
      return "string";
    case "integer":
    case "number":
      return "number";
    case "boolean":
      return "boolean";
    case "null":
      return "null";
    case "array":
      if (schema.prefixItems) {
        const tuple = schema.prefixItems.map((item) => typeOf(item, referenceName));
        if (schema.items !== false && schema.maxItems !== schema.prefixItems.length)
          tuple.push(`...(${typeOf(schema.items ?? {}, referenceName)})[]`);
        return `readonly [${tuple.join(", ")}]`;
      }
      return `ReadonlyArray<${typeOf(schema.items ?? {}, referenceName)}>`;
    case "object": {
      const fields = Object.entries(schema.properties ?? {}).map(
        ([name, value]) =>
          `${JSON.stringify(name)}${schema.required?.includes(name) ? "" : "?"}: ${typeOf(value, referenceName)};`,
      );
      // An object naming its fields reads as those fields: one left open for a
      // reference to extend, or for fields another Leaf writes, still has no others
      // this reader knows.
      if (
        schema.additionalProperties === undefined
          ? !schema.properties &&
            schema.unevaluatedProperties !== false &&
            schema.maxProperties !== 0
          : schema.additionalProperties !== false
      )
        fields.push(
          `[key: string]: ${typeOf(schema.additionalProperties ?? {}, referenceName)};`,
        );
      return `{ ${fields.join(" ")} }`;
    }
    default:
      return "unknown";
  }
}

/** Convert a hyphen/symbol-separated registry identifier to PascalCase. */
export const pascalCase = (name: string): string =>
  name
    .split(/[^a-zA-Z0-9]+/)
    .filter(Boolean)
    .map((part) => part.charAt(0).toUpperCase() + part.slice(1))
    .join("");

/** One verb as `VerbStateOf` and `ActionOf` (`browser/types/domain.ts`) read it:
 *  `detail` is what its state holds and `action` what the user may record. */
function verbType(entry: ElementDeclaration, verb: string, spec: VerbSpec): string {
  const schema = detailSchema(entry, spec) as JsonSchemaObject;
  const detail = typeOf(schema);
  const cleared = entry.question === verb ? ['{ "value": null; }'] : [];
  const action =
    verbWriter(spec) === "user" ? ` action: ${[detail, ...cleared].join(" | ")};` : "";
  if (spec.record?.kind === "position") {
    return `{ kind: "position"; detail: ${detail};${action} }`;
  }
  if (spec.unit !== "widget") {
    return `{ kind: "unit"; detail: ${detail};${action} }`;
  }
  const held = !spec.record
    ? [`Partial<${detail}>`, ...cleared]
    : [
        detail,
        ...(spec.text
          ? [`{ "value": ${typeOf(schema.properties?.["value"] ?? {})}; }`]
          : []),
        ...(spec.record.kind === "value" ? ['{ "value": null; }'] : cleared),
      ];
  return `{ kind: "widget"; detail: ${held.join(" | ")};${action} }`;
}

/** `[tag, verbsType]` entries for every element declaring verbs in `registry`. */
export function widgetVerbEntries(
  registry: Record<string, unknown>,
): Array<readonly [tag: string, verbs: string]> {
  const completed = completeDeclarations(structuredClone(registry) as RegistryObject);
  const entries: Array<readonly [string, string]> = [];
  for (const tag of Object.keys(completed)) {
    const entry = elementDeclaration(completed, tag);
    const verbEntries = Object.entries(entry?.verbs ?? {});
    if (entry && verbEntries.length > 0) {
      const verbs = verbEntries.map(
        ([verb, spec]) => `${JSON.stringify(verb)}: ${verbType(entry, verb, spec)};`,
      );
      entries.push([tag, `{ ${verbs.join(" ")} }`]);
    }
  }
  return entries;
}

/** Emit `Data<Contract>` type declarations for one contract map, keeping each contract's local `$defs` in its own prefix namespace. */
function dataContractDeclarations(
  contracts: Readonly<Record<string, DataContractEntry>>,
): readonly string[] {
  const declarations: string[] = [];
  for (const [contract, { schema }] of Object.entries(contracts)) {
    const name = `Data${pascalCase(contract)}`;
    const names = new Map<string, string>([["#", name]]);
    for (const key of Object.keys(schema.$defs ?? {})) {
      names.set(`#/$defs/${key}`, `${name}${pascalCase(key)}`);
    }
    const named = (ref: string) => names.get(ref) ?? defaultReference(ref);
    for (const [key, definition] of Object.entries(schema.$defs ?? {})) {
      declarations.push(
        `export type ${names.get(`#/$defs/${key}`)!} = ${typeOf(definition, named)};`,
      );
    }
    const { $defs: _, ...value } = schema;
    declarations.push(`export type ${name} = ${typeOf(value, named)};`);
  }
  return declarations;
}

const dataContractsOf = (
  registry: RegistryObject | undefined,
): Record<string, DataContractEntry> => {
  const data = registry?.["$data"];
  const raw = Predicate.isObject(data) ? data["contracts"] : undefined;
  if (!Predicate.isObject(raw)) return {};
  const result: Record<string, DataContractEntry> = {};
  for (const [name, entry] of Object.entries(raw)) {
    if (Predicate.isObject(entry) && Predicate.isObject(entry["schema"])) {
      result[name] = { schema: entry["schema"] as JsonSchemaObject };
    }
  }
  return result;
};

/** The names of the contracts that `registry`'s widgets read or publish. */
const usedContracts = (registry: RegistryObject): ReadonlySet<string> =>
  new Set(
    Object.keys(registry).flatMap((tag) => {
      const declaration = elementDeclaration(registry, tag);
      return [
        ...Object.values(declaration?.inputs ?? {}),
        ...Object.values(declaration?.outputs ?? {}),
      ].flatMap(({ contract }) => contract ?? []);
    }),
  );

// Opens the part of a `registry.d.ts` that only `leaf package types --with` writes.
const SUPPLIED =
  "/* Copied from the packages `leaf package types --with` named; run it again when one of them changes. */\n";

/** The part of a `registry.d.ts` that `suppliedTypes` wrote, or nothing. */
export const suppliedPart = (types: string): string => {
  const at = types.indexOf(SUPPLIED);
  return at < 0 ? "" : types.slice(at);
};

/** A type for each data contract that `registry`'s widgets read or publish and that
 *  `suppliers` declare, where neither `registry` nor `layer` does. */
export function suppliedTypes(
  registry: RegistryObject,
  layer: RegistryObject,
  suppliers: ReadonlyArray<RegistryObject>,
): string {
  const held = { ...dataContractsOf(layer), ...dataContractsOf(registry) };
  const supplied: Record<string, DataContractEntry> = Object.assign(
    {},
    ...suppliers.map(dataContractsOf),
  );
  const contracts: Record<string, DataContractEntry> = {};
  for (const contract of usedContracts(registry))
    if (supplied[contract] && !held[contract]) contracts[contract] = supplied[contract];
  const types = dataContractDeclarations(contracts);
  return types.length > 0 ? `${SUPPLIED}${types.join("\n")}\n` : "";
}

/** A package's `registry.d.ts`: a type for each data contract it declares or its widgets
 *  read or publish, and each widget's verbs under its tag's name. `layer` declares the
 *  contracts every package can use. Those of any other package are `suppliedTypes`, which
 *  follow. */
export function generatePackageTypes(
  registry: RegistryObject,
  layer?: RegistryObject,
): string {
  const contracts = dataContractsOf(registry);
  const shared = dataContractsOf(layer);
  for (const contract of usedContracts(registry))
    if (shared[contract]) contracts[contract] ??= shared[contract];
  return `${[
    "/* Generated from registry.json by `leaf package types` — do not edit by hand. */",
    ...dataContractDeclarations(contracts),
    ...widgetVerbEntries(registry).map(
      ([tag, verbs]) => `export type ${pascalCase(tag)} = ${verbs};`,
    ),
    "export {};",
  ].join("\n")}\n`;
}
