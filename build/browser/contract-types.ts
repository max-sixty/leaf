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
  dataContractDeclarations,
  type JsonSchema,
  type JsonSchemaObject,
  typeOf,
  widgetVerbEntries,
} from "../../server/source/registry-types.ts";
import { readServerSchemas, type ServerSchemas } from "./server-schemas.ts";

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

// Package data contracts and widget verbs. Local `$defs` on a
// data contract retain that contract's namespace, so two packages can call a definition
// "node" without creating a second browser vocabulary for either.
async function registryContractTypes(): Promise<string> {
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
    const emitted = dataContractDeclarations(registry.$data?.contracts ?? {});
    declarations.push(...emitted.declarations);
    contracts.push(...emitted.entries);
    widgetVerbs.push(
      ...widgetVerbEntries(registry).map(
        ([tag, verbs]) => `${JSON.stringify(tag)}: ${verbs};`,
      ),
    );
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
  return `/* Generated from served-state.ts, api-schemas.ts, VerbSpecSchema and package registries by build/browser/contract-types.ts. */\nimport type { BrowserCommand, Event, EventMap } from "./kernel.js";\nexport type * from "./kernel.js";\n${servedTypes(served)}${apiTypes(api)}export type WidgetDeclaration = ${typeOf(widget)};\n${await registryContractTypes()}`;
}
