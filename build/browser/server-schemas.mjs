/**
 * Print or export the server-owned JSON Schemas that `contract-types.mjs`,
 * `protocol.mjs`, and `dev/ts/lib/docs.ts` read: the kernel's `leaf:` references,
 * the served state (`server/serving/served-state.ts`), a verb, a widget
 * declaration, the layer record, and every record `defineRecord` declares in a
 * module of `server/`. Runs under Bun.
 */
import { glob, readFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import { Schema } from "effect";
import { servedStateJsonSchema } from "../../server/serving/served-state.ts";
import { LAYER_RECORD_SCHEMA } from "../../server/source/layer.ts";
import {
  ElementDeclarationSchema,
  KERNEL_PROTOCOL,
  VerbSpecSchema,
} from "../../server/source/registry.ts";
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

  const records = [
    ...declaredRecords().values(),
    { kind: "layer", since: KERNEL_PROTOCOL, schema: LAYER_RECORD_SCHEMA },
  ].sort((a, b) => (a.kind < b.kind ? -1 : 1));

  return {
    references: LEAF_RESOURCES,
    served: servedStateJsonSchema(),
    verb: toJsonSchema(VerbSpecSchema),
    widget: toJsonSchema(ElementDeclarationSchema),
    records: Object.fromEntries(
      records.map(({ kind, since, schema }) => [
        kind,
        { since, schema: toJsonSchema(schema) },
      ]),
    ),
  };
};

if (import.meta.main) {
  console.log(JSON.stringify(await readServerSchemas()));
}
