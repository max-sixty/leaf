/**
 * Persisted JSON record handle for `<pageDir>/drafts.json`.
 *
 * Kept separate from `drafts-store.ts` (which stays free of `server/storage/`
 * so `worker/src/` can import its schemas) and from `../serving/drafts.ts` so
 * lower layers (`../source/revisions.ts`) decode `drafts.json` through the
 * same `DRAFTS_RECORD.readStrict` decoder the drafts store uses. The record keeps the
 * fields a later minor version of the page protocol added, since a Leaf that doesn't know
 * them writes the store back (`../source/layer-registry.md`, "Page protocol").
 */
import { Schema } from "effect";
import { defineRecord } from "../storage/records";
import { DraftsStoreSchema, StoredDraftSchema } from "./drafts-store";

const unknownFields = [Schema.Record(Schema.String, Schema.Unknown)] as const;

export const DRAFTS_RECORD = defineRecord({
  kind: "drafts",
  schema: Schema.StructWithRest(
    Schema.Struct({
      ...DraftsStoreSchema.fields,
      drafts: Schema.Record(
        Schema.String,
        Schema.StructWithRest(StoredDraftSchema, unknownFields),
      ),
    }),
    unknownFields,
  ),
});
