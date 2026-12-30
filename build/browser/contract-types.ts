/** Derive structural TypeScript records from the kernel's admission schema for each
 * event record (`$events.kinds` in browser/runtime/kernel-registry.json), which the page
 * protocol holds, and the state the server serves the runtime
 * (`server/serving/served-state.ts`), which it doesn't; the values of each page-wide
 * declaration an author writes (`$authored`); and the data contracts (`$data.contracts`)
 * and widget verbs (`verbs`) that `browser/registry.json` and each package's
 * `registry.json` declare. The kernel's types go
 * in `browser/types/kernel.ts`, which `server/` reads, and the rest in `contract.ts`.
 * Value constraints (patterns, ranges, and conditional clauses) stay with the schemas'
 * readers. Kernel event detail stays open: each widget's registry owns its verb detail.
 *
 * The served state refers to its own definitions as `#/$defs/<Name>`, each of which
 * becomes `Served<Name>`, to itself as `#`, and to the schemas
 * `server/source/schema.ts` names by `leaf:` reference: `leaf:event/<kind>` and `leaf:message/<kind>` become that kind's `EventMap`
 * entry, and `leaf:event` an `Event`. A reference may point
 * to one property, as `leaf:event/comment#/properties/anchor` does. An object closed
 * with `unevaluatedProperties` reads as closed, as one with `additionalProperties: false`
 * does.
 *
 * `protocolSchemas` reads those schemas, with `layer.json`'s, as one value: the
 * types are generated from it, and `protocol.ts` compares logged events and `layer.json`
 * with the baseline.
 */
import { glob, readFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import {
  completeDeclarations,
  detailSchema,
  elementDeclaration,
  type ElementDeclaration,
  type VerbSpec,
} from "../../server/source/registry.ts";
import { readServerSchemas, type ServerSchemas } from "./server-schemas.ts";

export const ANNOTATIONS = new Set([
  "description",
  "title",
  "$schema",
  "$id",
  "$comment",
]);

interface JsonSchemaObject {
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

type JsonSchema = boolean | JsonSchemaObject;

interface EventContract {
  readonly record: JsonSchemaObject;
  readonly browser?: JsonSchemaObject;
  readonly message?: boolean;
  readonly undoable?: boolean;
  readonly verb_writer?: boolean;
  readonly [key: string]: unknown;
}

interface EventsSection {
  readonly ownership: Readonly<Record<string, readonly string[]>>;
  readonly kinds: Readonly<Record<string, EventContract>>;
}

interface AuthoredSection {
  readonly allocations: Readonly<Record<string, readonly string[]>>;
}

export interface ProtocolSchemas {
  readonly protocol: number;
  readonly events: EventsSection;
  readonly layer: JsonSchemaObject;
  readonly drafts: JsonSchemaObject;
  readonly authored: AuthoredSection;
  readonly served: JsonSchemaObject;
  readonly api: ServerSchemas["api"];
  readonly widget: JsonSchemaObject;
}

interface KernelRegistryFile {
  readonly $events: EventsSection & { readonly protocol: number };
  readonly $authored: AuthoredSection;
}

interface PackageRegistryFile {
  readonly $data?: {
    readonly contracts?: Readonly<
      Record<string, { readonly schema: JsonSchemaObject }>
    >;
  };
  readonly [key: string]: unknown;
}

function reference(ref: string): string {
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
}

function typeOf(
  input: JsonSchema,
  referenceName: (ref: string) => string = reference,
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
      throw new Error(`Unsupported structural schema: ${JSON.stringify(schema)}`);
  }
}

function eventTypes(events: EventsSection): string {
  const kinds = Object.entries(events.kinds);
  const owned = new Set(Object.values(events.ownership).flat());
  const records = kinds.map(
    ([kind, { record }]) => `${JSON.stringify(kind)}: ${typeOf(record)};`,
  );
  const browser = kinds
    .filter((entry): entry is [string, EventContract & { browser: JsonSchemaObject }] =>
      Boolean(entry[1].browser),
    )
    .map(([kind, contract]) => {
      // Server-owned fields leave every branch of the record, not only its top level:
      // a branch naming one (an edit's `author`) would otherwise put it back.
      const unowned = (schema: JsonSchemaObject): JsonSchemaObject => ({
        ...schema,
        ...(schema.properties && {
          properties: Object.fromEntries(
            Object.entries(schema.properties).filter(([key]) => !owned.has(key)),
          ),
        }),
        ...(schema.required && {
          required: schema.required.filter((key) => !owned.has(key)),
        }),
        ...(schema.anyOf && { anyOf: schema.anyOf.map(unowned) }),
        ...(schema.oneOf && { oneOf: schema.oneOf.map(unowned) }),
      });
      const record = unowned(contract.record);
      const properties: Record<string, JsonSchema> = { ...record.properties };
      // The browser contract may forbid fields the agent is allowed to write.
      const forbidden = contract.browser.not;
      for (const branch of forbidden?.anyOf ?? (forbidden ? [forbidden] : [])) {
        const forbiddenField = branch.required?.[0];
        if (
          Object.keys(branch).length === 1 &&
          branch.required?.length === 1 &&
          forbiddenField !== undefined
        )
          properties[forbiddenField] = false;
      }
      for (const [key, value] of Object.entries(contract.browser.properties ?? {})) {
        const existing = properties[key];
        properties[key] =
          typeof existing === "object" && typeof value === "object"
            ? { ...existing, ...value }
            : value;
      }
      const required = [
        ...new Set([...(record.required ?? []), ...(contract.browser.required ?? [])]),
      ].filter((key) => !owned.has(key));
      return `${JSON.stringify(kind)}: ${typeOf({ ...record, properties, required })};`;
    });
  // The kinds each `$events.kinds` classification names (`runtime/state/kernel-facts.js`
  // carries the same classifications as values).
  const classifications = [
    ["MessageKind", "message"],
    ["UndoableKind", "undoable"],
    ["WidgetKind", "verb_writer"],
  ] as const;
  const classified = classifications.map(
    ([type, flag]) =>
      `export type ${type} = ${kinds
        .filter(([, contract]) => contract[flag])
        .map(([kind]) => JSON.stringify(kind))
        .join(" | ")};\n`,
  );
  return `${classified.join("")}export interface EventMap {\n${records.join("\n")}\n}\ntype Keys<T> = T extends unknown ? keyof T : never;\nexport type CompleteUnion<T, Whole = T> = T extends unknown ? T & Partial<Record<Exclude<Keys<Whole>, keyof T>, never>> : never;\nexport type Event = CompleteUnion<EventMap[keyof EventMap]>;\nexport interface BrowserCommandMap {\n${browser.join("\n")}\n}\nexport type BrowserCommand = CompleteUnion<BrowserCommandMap[keyof BrowserCommandMap]>;\n`;
}

// Each page-wide declaration an author writes (`$authored`), with the values the
// runtime may read from it, so a reader comparing against another value fails to
// type-check.
function authoredTypes({ allocations }: AuthoredSection): string {
  const table = (declared: Readonly<Record<string, readonly string[]>>) =>
    `{ ${Object.entries(declared)
      .map(
        ([name, values]) =>
          `${JSON.stringify(name)}: ${values.map((value) => JSON.stringify(value)).join(" | ")};`,
      )
      .join(" ")} }`;
  return `export type AuthoredAllocations = ${table(allocations)};\n`;
}

function servedTypes(schema: JsonSchemaObject): string {
  const { $defs = {}, ...state } = schema;
  const definitions = Object.entries($defs).map(
    ([name, definition]) => `export type Served${name} = ${typeOf(definition)};`,
  );
  return `${definitions.join("\n")}\nexport type ServedState = ${typeOf(state)};\n`;
}

function apiTypes({ requests, endpoints }: ServerSchemas["api"]): string {
  const declarations = Object.entries(requests).map(
    ([name, schema]) => `export type Api${name} = ${typeOf(schema)};`,
  );
  const contracts = Object.entries(endpoints).map(([route, { request, response }]) => {
    const members: string[] = [];
    if (request !== undefined) members.push(`"request": ${typeOf(request)};`);
    members.push(`"response": ${response !== undefined ? typeOf(response) : "void"};`);
    return `${JSON.stringify(route)}: { ${members.join(" ")} };`;
  });
  return `${declarations.join("\n")}\nexport interface ApiContracts { ${contracts.join(" ")} }\n`;
}

const rootURL = new URL("../../", import.meta.url);

/** Every schema the generated types and the page protocol read (`protocol.ts`): the
 * kernel event records and browser commands (`$events`), `$authored`, `layer.json`,
 * `drafts.json`, the served state, HTTP API contracts, and a widget declaration. */
export async function protocolSchemas(): Promise<ProtocolSchemas> {
  const { $events, $authored } = JSON.parse(
    await readFile(new URL("browser/runtime/kernel-registry.json", rootURL), "utf8"),
  ) as KernelRegistryFile;
  const { served, api, layer, widget, records } = await readServerSchemas();
  const drafts = records["drafts"];
  if (!drafts) throw new Error("server-schemas did not export a drafts record schema");
  return {
    protocol: $events.protocol,
    events: { ownership: $events.ownership, kinds: $events.kinds },
    layer,
    drafts,
    authored: $authored,
    served,
    api,
    widget,
  };
}

// The detail a verb's state holds: a verb with no record holds none until the user acts,
// a recorded verb holds only `{ value }` before an action (without `text` when declared),
// and a value record or question verb may hold `{ value: null }` when absent or cleared.
function verbType(entry: ElementDeclaration, verb: string, spec: VerbSpec): string {
  const schema = detailSchema(entry, spec) as JsonSchemaObject;
  const detail = typeOf(schema);
  if (spec.record?.kind === "position")
    return `{ kind: "position"; detail: ${detail}; }`;
  if (spec.unit !== "widget") return `{ kind: "unit"; detail: ${detail}; }`;
  const isQuestion = entry.question === verb;
  if (!spec.record) {
    const held = isQuestion
      ? `CompleteUnion<Partial<${detail}> | { "value": null; }>`
      : `Partial<${detail}>`;
    return `{ kind: "widget"; detail: ${held}; }`;
  }
  const extras: string[] = [];
  if (spec.text)
    extras.push(`{ "value": ${typeOf(schema.properties?.["value"] ?? {})}; }`);
  if (isQuestion || spec.record.kind === "value") extras.push('{ "value": null; }');
  const held = extras.length
    ? `CompleteUnion<${[detail, ...extras].join(" | ")}>`
    : detail;
  return `{ kind: "widget"; detail: ${held}; }`;
}

/** `WidgetVerbs` property lines for every element declaring verbs in `registry`. */
export function widgetVerbEntries(registry: Record<string, unknown>): string[] {
  const completed = completeDeclarations(registry);
  const entries: string[] = [];
  for (const tag of Object.keys(completed)) {
    const entry = elementDeclaration(completed, tag);
    const verbEntries = Object.entries(entry?.verbs ?? {});
    if (entry && verbEntries.length > 0) {
      const verbs = verbEntries.map(
        ([verb, spec]) => `${JSON.stringify(verb)}: ${verbType(entry, verb, spec)};`,
      );
      entries.push(`${JSON.stringify(tag)}: { ${verbs.join(" ")} };`);
    }
  }
  return entries;
}

// Package data contracts and widget verbs. Local `$defs` on a
// data contract retain that contract's namespace, so two packages can call a definition
// "node" without creating a second browser vocabulary for either.
async function registryContractTypes(): Promise<string> {
  const typeName = (name: string) =>
    name
      .split(/[^a-zA-Z0-9]+/)
      .map((part) => part.charAt(0).toUpperCase() + part.slice(1))
      .join("");
  const packageFiles: string[] = [];
  for await (const file of glob("packages/*/registry.json", {
    cwd: fileURLToPath(rootURL),
  }))
    packageFiles.push(file);
  const files = ["browser/registry.json", ...packageFiles.sort()];
  const declarations: string[] = [];
  const contracts: string[] = [];
  const widgetVerbs: string[] = [];
  for (const file of files) {
    const registry = JSON.parse(
      await readFile(new URL(file, rootURL), "utf8"),
    ) as PackageRegistryFile;
    for (const [contract, { schema }] of Object.entries(
      registry.$data?.contracts ?? {},
    )) {
      const name = `Data${typeName(contract)}`;
      const names = new Map<string, string>([["#", name]]);
      for (const key of Object.keys(schema.$defs ?? {}))
        names.set(`#/$defs/${key}`, `${name}${typeName(key)}`);
      const named = (ref: string) => names.get(ref) ?? reference(ref);
      for (const [key, definition] of Object.entries(schema.$defs ?? {}))
        declarations.push(
          `export type ${names.get(`#/$defs/${key}`)} = ${typeOf(definition, named)};`,
        );
      const { $defs: _, ...value } = schema;
      declarations.push(`export type ${name} = ${typeOf(value, named)};`);
      contracts.push(`${JSON.stringify(contract)}: ${name};`);
    }
    widgetVerbs.push(...widgetVerbEntries(registry));
  }
  return `${declarations.join("\n")}\nexport interface DataContracts { ${contracts.join(" ")} }\nexport interface WidgetVerbs { ${widgetVerbs.join(" ")} }\n`;
}

/** The event records, browser commands and authored declarations, which the kernel
 * registry alone states, so `server/` can type its own schemas by them. */
export function kernelTypes({
  events,
  authored,
}: Pick<ProtocolSchemas, "events" | "authored">): string {
  return `/* Generated from kernel-registry.json by build/browser/contract-types.ts. */\n${eventTypes(events)}${authoredTypes(authored)}`;
}

/** The types the browser reads: the kernel's, and those of the served state, HTTP API
 * contracts, a widget declaration, package data and shipped widgets' verbs. */
export async function contractTypes({
  served,
  api,
  widget,
}: Pick<ProtocolSchemas, "served" | "api" | "widget">): Promise<string> {
  return `/* Generated from served-state.ts, api-schemas.ts, VerbSpecSchema and package registries by build/browser/contract-types.ts. */\nimport type { BrowserCommand, CompleteUnion, Event, EventMap } from "./kernel.js";\nexport type * from "./kernel.js";\n${servedTypes(served)}${apiTypes(api)}export type WidgetDeclaration = ${typeOf(widget)};\n${await registryContractTypes()}`;
}
