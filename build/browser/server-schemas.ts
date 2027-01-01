/**
 * Export the server-owned JSON Schemas that `contract-types.ts`, `protocol.ts`,
 * and `dev/ts/lib/docs.ts` read: the served state (`server/serving/served-state.ts`),
 * HTTP API contracts (`server/serving/api-schemas.ts`), a widget declaration,
 * the layer record, every record `defineRecord` declares in a module of `server/`, and
 * what a page saves through the widgets Leaf ships. Runs under Bun.
 */
import { glob, readdir, readFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import { Effect, Schema } from "effect";
import { BunServices } from "@effect/platform-bun";
import { apiContractJsonSchemas } from "../../server/serving/api-schemas.ts";
import { servedStateJsonSchema } from "../../server/serving/served-state.ts";
import { composeLayerRegistry } from "../../server/source/layer-sheets.ts";
import { LAYER_RECORD_SCHEMA, readLayerPackages } from "../../server/source/layer.ts";
import {
  type ComposedRegistry,
  composedElements,
  ElementDeclarationSchema,
  visualParts,
} from "../../server/source/registry.ts";
import { declaredRecords } from "../../server/storage/records.ts";

type JsonSchemaRecord = Record<string, unknown>;

const toJsonSchema = (schema: Schema.Top): JsonSchemaRecord => {
  const { schema: json, definitions } = Schema.toJsonSchemaDocument(schema, {
    onExcessProperty: "error",
  });
  return Object.keys(definitions).length
    ? { ...json, $defs: definitions }
    : { ...json };
};

export interface ServerSchemas {
  readonly served: ReturnType<typeof servedStateJsonSchema>;
  readonly api: ReturnType<typeof apiContractJsonSchemas>;
  readonly widget: JsonSchemaRecord;
  readonly layer: JsonSchemaRecord;
  readonly records: Readonly<Record<string, JsonSchemaRecord>>;
  readonly widgets: Readonly<Record<string, JsonSchemaRecord>>;
  readonly contracts: Readonly<Record<string, JsonSchemaRecord>>;
}

/** What a page saves through the widgets Leaf ships, read from the vocabulary that all of
 * its packages compose. */
const shippedVocabulary = async () => {
  const root = fileURLToPath(new URL("../../", import.meta.url));
  const packages = (await readdir(`${root}packages`, { withFileTypes: true }))
    .filter((entry) => entry.isDirectory())
    .map(({ name }) => name)
    .sort();
  const registry = (await Effect.runPromise(
    readLayerPackages({ packages }, root).pipe(
      Effect.flatMap(composeLayerRegistry),
      Effect.provide(BunServices.layer),
    ),
  )) as ComposedRegistry;
  return {
    widgets: Object.fromEntries(
      composedElements(registry).map(([tag, { attributes }]) => [
        tag,
        {
          attributes,
          verbs: registry.$states[tag] ?? {},
          parts: visualParts({ tag }, registry).prefixes,
        },
      ]),
    ),
    contracts: Object.fromEntries(
      Object.entries(registry.$data.contracts).map(([name, { schema, records }]) => [
        name,
        { schema, records: records ?? null },
      ]),
    ),
  };
};

export const readServerSchemas = async (): Promise<ServerSchemas> => {
  const server = fileURLToPath(new URL("../../server/", import.meta.url));
  for await (const file of glob("**/*.ts", { cwd: server }))
    if (
      !/^vendor\/|\.test\.ts$/.test(file) &&
      (await readFile(server + file, "utf8")).includes("defineRecord")
    )
      await import(server + file);

  const layer = toJsonSchema(LAYER_RECORD_SCHEMA);
  const records: Array<[string, JsonSchemaRecord]> = [
    ...[...declaredRecords().values()].map(
      ({ kind, schema }): [string, JsonSchemaRecord] => [kind, toJsonSchema(schema)],
    ),
    ["layer", layer],
  ];
  records.sort(([a], [b]) => (a < b ? -1 : 1));

  return {
    served: servedStateJsonSchema(),
    api: apiContractJsonSchemas(),
    widget: toJsonSchema(ElementDeclarationSchema),
    layer,
    records: Object.fromEntries(records),
    ...(await shippedVocabulary()),
  };
};
