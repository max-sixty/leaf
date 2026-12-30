/**
 * Persisted JSON record handle for `<pageDir>/drafts.json`.
 *
 * Kept separate from `drafts-store.ts` (which stays free of `server/storage/`
 * so `worker/src/` can import its schemas) and from `../serving/drafts.ts` so
 * lower layers (`../source/revisions.ts`) decode `drafts.json` through the
 * same `DRAFTS_RECORD.readStrict` decoder the drafts store uses.
 */
import { defineRecord } from "../storage/records";
import { DraftsStoreSchema } from "./drafts-store";

export const DRAFTS_RECORD = defineRecord({
  kind: "drafts",
  schema: DraftsStoreSchema,
});
