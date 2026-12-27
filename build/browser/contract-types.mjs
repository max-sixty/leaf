/** Derive structural TypeScript records from the kernel's admission schema for each
 * event record (`$events.kinds` in browser/runtime/kernel-registry.json), which the page
 * protocol holds, and the state the server serves the runtime
 * (`server/serving/served-state.ts`), which it doesn't; and the values of
 * each page-wide declaration an author writes (`$authored`), and package data
 * contracts (each package's `registry.json`, `$data.contracts`). Value constraints
 * (patterns, ranges, and conditional clauses) stay with the schemas' readers. Widget
 * detail stays open: the page's registry, rather than the kernel, owns it.
 *
 * The served state refers to its own definitions as `#/$defs/<Name>`, each of which
 * becomes `Served<Name>`, to its whole response as `#`, which becomes `ServedState`
 * (an event response carries one), and to the schemas `server/source/schema.ts` names
 * by `leaf:` reference: `leaf:event/<kind>` and `leaf:message/<kind>` become that
 * kind's `EventMap` entry, `leaf:event` an `Event`, and `leaf:verb` `ServedVerb`,
 * generated from `VerbSpecSchema` in `server/source/registry.ts`. A reference may point
 * to one property, as `leaf:event/comment#/properties/anchor` does. An object closed
 * with `unevaluatedProperties` reads as closed, as one with `additionalProperties: false`
 * does.
 *
 * `protocolSchemas` reads those schemas, with each `defineRecord`'s, as one value: the
 * types are generated from it, and `protocol.mjs` compares logged events and records
 * with the baseline.
 */
import { execFileSync } from "node:child_process";
import { glob, readFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";

export const ANNOTATIONS = new Set([
  "description",
  "title",
  "$schema",
  "$id",
  "$comment",
  "default",
]);

function reference(ref) {
  const [uri, pointer = ""] = ref.split("#");
  if (!uri) {
    if (!pointer) return "ServedState";
    const [name, ...fields] = pointer.replace("/$defs/", "").split("/properties/");
    return `Served${name}${fields.map((field) => `[${JSON.stringify(field)}]`).join("")}`;
  }
  const named =
    uri === "leaf:verb"
      ? "ServedVerb"
      : uri === "leaf:event"
        ? "Event"
        : `EventMap[${JSON.stringify(uri.replace(/^leaf:(event|message)\//, ""))}]`;
  const field = pointer.replace("/properties/", "");
  return field ? `Exclude<${named}[${JSON.stringify(field)}], undefined>` : named;
}

function typeOf(input, referenceName = reference) {
  if (input === false) return "never";
  if (input === true) return "unknown";
  const schema = Object.fromEntries(
    Object.entries(input).filter(([key]) => !ANNOTATIONS.has(key)),
  );
  if (Object.keys(schema).length === 0) return "unknown";
  if ("const" in schema) return JSON.stringify(schema.const);
  if (schema.enum) return schema.enum.map(JSON.stringify).join(" | ");
  if (schema.allOf) {
    const { allOf, ...rest } = schema;
    const parts = [...(Object.keys(rest).length ? [rest] : []), ...allOf]
      .map((part) =>
        typeof part === "object" && part !== null
          ? Object.fromEntries(
              Object.entries(part).filter(([key]) => !ANNOTATIONS.has(key)),
            )
          : part,
      )
      .filter(
        (part) =>
          typeof part !== "object" || part === null || Object.keys(part).length > 0,
      );
    if (parts.length === 0) return "unknown";
    if (parts.length === 1) return typeOf(parts[0], referenceName);
    return parts.map((part) => typeOf(part, referenceName)).join(" & ");
  }
  if (schema.anyOf || schema.oneOf) {
    const { anyOf, oneOf, ...base } = schema;
    return (anyOf ?? oneOf)
      .map((branch) =>
        typeOf(
          {
            ...base,
            ...branch,
            ...(base.properties || branch.properties
              ? { properties: { ...base.properties, ...branch.properties } }
              : {}),
            ...(base.required || branch.required
              ? { required: [...(base.required ?? []), ...(branch.required ?? [])] }
              : {}),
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

function eventTypes(events) {
  const kinds = Object.entries(events.kinds);
  const owned = new Set(Object.values(events.ownership).flat());
  const records = kinds.map(
    ([kind, { record }]) => `${JSON.stringify(kind)}: ${typeOf(record)};`,
  );
  const browser = kinds
    .filter(([, contract]) => contract.browser)
    .map(([kind, contract]) => {
      // Server-owned fields leave every branch of the record, not only its top level:
      // a branch naming one (an edit's `author`) would otherwise put it back.
      const unowned = (schema) => ({
        ...schema,
        ...(schema.properties && {
          properties: Object.fromEntries(
            Object.entries(schema.properties).filter(([key]) => !owned.has(key)),
          ),
        }),
        ...(schema.required && {
          required: schema.required.filter((key) => !owned.has(key)),
        }),
        ...Object.fromEntries(
          ["anyOf", "oneOf"]
            .filter((key) => schema[key])
            .map((key) => [key, schema[key].map(unowned)]),
        ),
      });
      const record = unowned(contract.record);
      const properties = { ...record.properties };
      // The browser contract may forbid fields the agent is allowed to write.
      const forbidden = contract.browser.not;
      for (const branch of forbidden?.anyOf ?? (forbidden ? [forbidden] : []))
        if (Object.keys(branch).length === 1 && branch.required?.length === 1)
          properties[branch.required[0]] = false;
      for (const [key, value] of Object.entries(contract.browser.properties ?? {}))
        properties[key] = { ...properties[key], ...value };
      const required = [
        ...new Set([...record.required, ...contract.browser.required]),
      ].filter((key) => !owned.has(key));
      return `${JSON.stringify(kind)}: ${typeOf({ ...record, properties, required })};`;
    });
  // The kinds each `$events.kinds` classification names (`runtime/state/kernel-facts.js`
  // carries the same classifications as values).
  const classified = Object.entries({
    MessageKind: "message",
    UndoableKind: "undoable",
    WidgetKind: "verb_writer",
  }).map(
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
function authoredTypes({ allocations }) {
  const table = (declared) =>
    `{ ${Object.entries(declared)
      .map(
        ([name, values]) =>
          `${JSON.stringify(name)}: ${values.map((value) => JSON.stringify(value)).join(" | ")};`,
      )
      .join(" ")} }`;
  return `export type AuthoredAllocations = ${table(allocations)};\n`;
}

function servedTypes(schema, verb) {
  const { $defs, ...state } = schema;
  const definitions = Object.entries({ ...$defs, Verb: verb }).map(
    ([name, definition]) => `export type Served${name} = ${typeOf(definition)};`,
  );
  return `${definitions.join("\n")}\nexport type ServedState = ${typeOf(state)};\n`;
}

// The schemas whose home is `server/`: `leaf:` references (`server/source/schema.ts`),
// `VerbSpecSchema` and `ElementDeclarationSchema` (`server/source/registry.ts`), and
// every `@<since>` record declared via `defineRecord` (`build/browser/server-schemas.mjs`).
function serverSchemas(root) {
  const rootDir = fileURLToPath(root);
  return JSON.parse(
    execFileSync(
      "bun",
      [
        "--no-install",
        "--no-env-file",
        "--config=/dev/null",
        path.join(rootDir, "build/browser/server-schemas.mjs"),
      ],
      {
        cwd: rootDir,
        encoding: "utf8",
      },
    ),
  );
}

/** Every schema the generated types and the page protocol read (`protocol.mjs`): the
 * kernel event records and browser commands (`$events`), `$authored`, the served state, the
 * verb (`verbs`), and each persisted record with the `since` that numbers its shape. */
export async function protocolSchemas(root) {
  const read = async (file) => JSON.parse(await readFile(new URL(file, root), "utf8"));
  const { $events, $authored } = await read("browser/runtime/kernel-registry.json");
  const { references, served, verb, records, widget } = serverSchemas(root);
  return {
    protocol: $events.protocol,
    events: { ownership: $events.ownership, kinds: $events.kinds },
    authored: $authored,
    served,
    verb,
    widget,
    // The anchored comment box's draft (`$events.draft`) beside the server's records.
    records: {
      ...records,
      draft: {
        since: $events.draft.since,
        schema: written($events.draft.schema, references),
      },
    },
  };
}

// `schema` with each `leaf:` reference written in, any properties beside it added to
// the target's, so the baseline holds the parts of a draft, such as its drawing, that
// the draft takes from the comment record at the draft's own format.
function written(schema, references) {
  if (typeof schema !== "object" || schema === null) return schema;
  if (Array.isArray(schema)) return schema.map((item) => written(item, references));
  const { $ref, ...rest } = Object.fromEntries(
    Object.entries(schema).map(([key, value]) => [key, written(value, references)]),
  );
  if (!$ref) return rest;
  const [uri, pointer] = $ref.split("#");
  const { $id, ...target } = pointer
    .split("/")
    .slice(1)
    .reduce((value, key) => value[key], references[uri]);
  return {
    ...target,
    ...rest,
    properties: { ...target.properties, ...rest.properties },
  };
}

// Package data schemas are the contract for both their producers and widgets.
// Local definitions retain their contract's namespace, so two packages can call a
// definition "node" without creating a second browser vocabulary for either.
async function packageDataTypes(root) {
  const typeName = (name) =>
    name
      .split(/[^a-zA-Z0-9]+/)
      .map((part) => part.charAt(0).toUpperCase() + part.slice(1))
      .join("");
  const files = [];
  for await (const file of glob("packages/*/registry.json", {
    cwd: fileURLToPath(root),
  }))
    files.push(file);
  const declarations = [],
    contracts = [];
  for (const file of files.sort()) {
    const registry = JSON.parse(await readFile(new URL(file, root), "utf8"));
    for (const [contract, { schema }] of Object.entries(
      registry.$data?.contracts ?? {},
    )) {
      const name = `Data${typeName(contract)}`;
      const names = new Map([["#", name]]);
      for (const key of Object.keys(schema.$defs ?? {}))
        names.set(`#/$defs/${key}`, `${name}${typeName(key)}`);
      const named = (ref) => names.get(ref) ?? reference(ref);
      for (const [key, definition] of Object.entries(schema.$defs ?? {}))
        declarations.push(
          `export type ${names.get(`#/$defs/${key}`)} = ${typeOf(definition, named)};`,
        );
      const { $defs, ...value } = schema;
      declarations.push(`export type ${name} = ${typeOf(value, named)};`);
      contracts.push(`${JSON.stringify(contract)}: ${name};`);
    }
  }
  return `${declarations.join("\n")}\nexport interface DataContracts { ${contracts.join(" ")} }\n`;
}

export async function contractTypes(root, { events, authored, served, verb, widget }) {
  return `/* Generated from kernel-registry.json, served-state.ts and VerbSpecSchema by build/browser/contract-types.mjs. */\n${eventTypes(events)}${authoredTypes(authored)}${servedTypes(served, verb)}export type WidgetDeclaration = ${typeOf(widget)};\n${await packageDataTypes(root)}`;
}
