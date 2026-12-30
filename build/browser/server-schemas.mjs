/**
 * Print or export the server-owned JSON Schemas that `contract-types.mjs`,
 * `protocol.mjs`, and `dev/ts/lib/docs.ts` read: the kernel's `leaf:` references,
 * the served state (`server/serving/served-state.ts`), a widget declaration, the
 * layer record, and every record `defineRecord` declares in a module of `server/`.
 * Runs under Bun.
 */
import { glob, readFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import { Schema } from "effect";
import { servedStateJsonSchema } from "../../server/serving/served-state.ts";
import { LAYER_RECORD_SCHEMA } from "../../server/source/layer.ts";
import { ElementDeclarationSchema } from "../../server/source/registry.ts";
import { LEAF_RESOURCES } from "../../server/source/schema.ts";
import { declaredRecords } from "../../server/storage/records.ts";

const toJsonSchema = (schema) => {
  const { schema: json, definitions } = Schema.toJsonSchemaDocument(schema, {
    onExcessProperty: "error",
  });
  return Object.keys(definitions).length ? { ...json, $defs: definitions } : json;
};

export const readServerSchemas = async () => {
  const server = fileURLToPath(new URL("../../server/", import.meta.url));
  for await (const file of glob("**/*.ts", { cwd: server }))
    if (
      !/^vendor\/|\.test\.ts$/.test(file) &&
      (await readFile(server + file, "utf8")).includes("defineRecord")
    )
      await import(server + file);

  const layer = toJsonSchema(LAYER_RECORD_SCHEMA);
  const records = [
    ...[...declaredRecords().values()].map(({ kind, schema }) => [
      kind,
      toJsonSchema(schema),
    ]),
    ["layer", layer],
  ].sort(([a], [b]) => (a < b ? -1 : 1));

  return {
    references: LEAF_RESOURCES,
    served: servedStateJsonSchema(),
    widget: toJsonSchema(ElementDeclarationSchema),
    layer,
    records: Object.fromEntries(records),
  };
};

if (import.meta.main) {
  console.log(JSON.stringify(await readServerSchemas()));
}
