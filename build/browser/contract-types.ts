/** Derive structural TypeScript records from the kernel's admission schema for each
 * event record (`$events.kinds` in browser/runtime/kernel-registry.json), which the page
 * protocol holds, and the state the server serves the runtime
 * (`server/serving/served-state.ts`), which it doesn't; and the values of each page-wide
 * declaration an author writes (`$authored`). The kernel's types go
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
 * `protocolSchemas` reads those schemas as one value: the types are generated from it, and
 * `protocol.ts` compares what of it a page saves (`saved`) with the baseline.
 */
import { readFile } from "node:fs/promises";
import {
  type JsonSchema,
  type JsonSchemaObject,
  typeOf,
} from "../../server/source/registry-types.ts";
import { readServerSchemas, type ServerSchemas } from "./server-schemas.ts";

interface EventContract {
  readonly record: JsonSchemaObject;
  readonly browser?: JsonSchemaObject;
  readonly message?: boolean;
  readonly undoable?: boolean;
  readonly [key: string]: unknown;
}

interface EventsSection {
  readonly ownership: Readonly<Record<string, readonly string[]>>;
  readonly kinds: Readonly<Record<string, EventContract>>;
}

interface AuthoredSection {
  readonly allocations: Readonly<Record<string, readonly string[]>>;
}

/** What a page saves, at one page protocol: each event's record, `layer.json`,
 * `drafts.json` with the comment box's payload in it, and, through Leaf's own widgets
 * and packages, each tag's attributes, what each of its verbs records, the prefixes of
 * the parts its comments name, and each data contract's schema and item key. */
export interface SavedSchemas {
  readonly protocol: string;
  readonly events: Readonly<Record<string, JsonSchemaObject>>;
  readonly layer: JsonSchemaObject;
  readonly drafts: JsonSchemaObject;
  readonly draft: JsonSchemaObject;
  readonly widgets: ServerSchemas["widgets"];
  readonly contracts: ServerSchemas["contracts"];
  /** What the page's own widgets call (`promised-interface.ts`). */
  readonly interface: Readonly<Record<string, JsonSchemaObject>>;
}

/** The part of it that is read from schemas. The rest comes from the declarations a
 * build writes. */
export type RecordedSchemas = Omit<SavedSchemas, "interface">;

/** What the baseline holds of it (`protocol.ts`, `heldSchemas`). */
export type HeldSchemas = Pick<
  SavedSchemas,
  "protocol" | "events" | "layer" | "drafts"
> &
  Partial<SavedSchemas>;

export interface ProtocolSchemas {
  readonly saved: RecordedSchemas;
  readonly events: EventsSection;
  readonly authored: AuthoredSection;
  readonly served: JsonSchemaObject;
  readonly api: ServerSchemas["api"];
  readonly widget: JsonSchemaObject;
}

interface KernelRegistryFile {
  readonly $events: EventsSection & {
    readonly protocol: string;
    readonly draft: { readonly schema: JsonSchemaObject };
  };
  readonly $authored: AuthoredSection;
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

/** Every schema the generated types and the page protocol read (`protocol.ts`): what a page
 * saves, the kernel event records and browser commands (`$events`), `$authored`, the
 * served state, HTTP API contracts, and a widget declaration. */
export async function protocolSchemas(): Promise<ProtocolSchemas> {
  const { $events, $authored } = JSON.parse(
    await readFile(new URL("browser/runtime/kernel-registry.json", rootURL), "utf8"),
  ) as KernelRegistryFile;
  const { served, api, layer, widget, records, widgets, contracts } =
    await readServerSchemas();
  const drafts = records["drafts"];
  if (!drafts) throw new Error("server-schemas did not export a drafts record schema");
  return {
    saved: {
      protocol: $events.protocol,
      events: Object.fromEntries(
        Object.entries($events.kinds).map(([kind, { record }]) => [kind, record]),
      ),
      layer,
      drafts,
      draft: $events.draft.schema,
      widgets,
      contracts,
    },
    events: { ownership: $events.ownership, kinds: $events.kinds },
    authored: $authored,
    served,
    api,
    widget,
  };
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
 * contracts and a widget declaration. */
export function contractTypes({
  served,
  api,
  widget,
}: Pick<ProtocolSchemas, "served" | "api" | "widget">): string {
  return `/* Generated from served-state.ts, api-schemas.ts and VerbSpecSchema by build/browser/contract-types.ts. */\nimport type { BrowserCommand, Event, EventMap } from "./kernel.js";\nexport type * from "./kernel.js";\n${servedTypes(served)}${apiTypes(api)}export type WidgetDeclaration = ${typeOf(widget)};\n`;
}
