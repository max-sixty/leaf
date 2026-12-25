/**
 * Collect the server-owned JSON Schemas that `build/browser/contract-types.mjs`
 * and `build/browser/protocol.mjs` read: kernel `leaf:` references, `VerbSpecSchema`,
 * `ElementDeclarationSchema`, `LAYER_RECORD_SCHEMA`, and every `@<since>` record
 * declared via `defineRecord` across `server/`.
 *
 * Run under Bun with `--tsconfig-override=server/vendor/tsconfig.json`.
 */
import { readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { Schema } from "effect";
// Every server module that calls `defineRecord` (checked against `server/` below).
import "../../server/agents/schemas.ts";
import "../../server/records/reader.ts";
import "../../server/records/render-reading.ts";
import "../../server/serving/connections.ts";
import "../../server/serving/drafts.ts";
import "../../server/serving/service-record.ts";
import "../../server/source/data.ts";
import "../../server/source/file-bindings.ts";
import { LAYER_RECORD_SCHEMA } from "../../server/source/layer.ts";
import {
  ElementDeclarationSchema,
  KERNEL_PROTOCOL,
  VerbSpecSchema,
} from "../../server/source/registry.ts";
import { LEAF_RESOURCES } from "../../server/source/schema.ts";
import { declaredRecords } from "../../server/storage/records.ts";

const root = fileURLToPath(new URL("../../", import.meta.url));
const serverDir = path.join(root, "server");

const IMPORTED_RECORD_MODULES = new Set([
  "server/agents/schemas.ts",
  "server/records/reader.ts",
  "server/records/render-reading.ts",
  "server/serving/connections.ts",
  "server/serving/drafts.ts",
  "server/serving/service-record.ts",
  "server/source/data.ts",
  "server/source/file-bindings.ts",
]);

const DEFINE_RECORD_CALL_RE = /\bdefineRecord\s*(?:<[^()]*>)?\s*\(/;

function findRecordModules(directory) {
  const found = [];
  for (const entry of readdirSync(directory, { withFileTypes: true })) {
    if (entry.name === "vendor") continue;
    const full = path.join(directory, entry.name);
    if (entry.isDirectory()) {
      found.push(...findRecordModules(full));
      continue;
    }
    if (
      !entry.isFile() ||
      !entry.name.endsWith(".ts") ||
      entry.name.endsWith(".test.ts")
    ) {
      continue;
    }
    if (full === path.join(serverDir, "storage", "records.ts")) continue;
    if (DEFINE_RECORD_CALL_RE.test(readFileSync(full, "utf8"))) {
      found.push(path.relative(root, full).split(path.sep).join("/"));
    }
  }
  return found.sort();
}

const discovered = findRecordModules(serverDir);
const missing = discovered.filter((file) => !IMPORTED_RECORD_MODULES.has(file));
const extra = [...IMPORTED_RECORD_MODULES].filter((file) => !discovered.includes(file));
if (missing.length > 0 || extra.length > 0) {
  throw new Error(
    `build/browser/server-schemas.mjs record module list drifted: missing=[${missing.join(", ")}] extra=[${extra.join(", ")}]`,
  );
}

function toJsonSchema(schema) {
  const doc = Schema.toJsonSchemaDocument(Schema.toEncoded(schema), {
    onExcessProperty: "error",
  });
  return Object.keys(doc.definitions).length > 0
    ? { ...doc.schema, $defs: doc.definitions }
    : { ...doc.schema };
}

const entries = [
  ...[...declaredRecords().values()].map((record) => [
    record.kind,
    { since: record.since, schema: toJsonSchema(record.schema) },
  ]),
  ["layer", { since: KERNEL_PROTOCOL, schema: toJsonSchema(LAYER_RECORD_SCHEMA) }],
].sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0));

const verb = toJsonSchema(VerbSpecSchema);
const widget = toJsonSchema(ElementDeclarationSchema);

process.stdout.write(
  `${JSON.stringify({
    references: {
      ...LEAF_RESOURCES,
      "leaf:verb": { $id: "leaf:verb", ...verb },
    },
    records: Object.fromEntries(entries),
    widget,
  })}\n`,
);
