/**
 * The shape of a page's drafts store, apart from the store itself
 * (`../serving/drafts.ts`), so that leaf.page's Worker (`worker/server/protocol.ts`)
 * and lower server layers (`../source/revisions.ts`) can read it too.
 */
import * as Schema from "effect/Schema";

export const AttemptSchema = Schema.String.check(Schema.isMinLength(1)).check(
  Schema.isMaxLength(128),
);

/** Where one generation's words stand in a joined draft (`browser/runtime/lib/draft-parts.ts`). */
export const DraftPartsSchema = Schema.Array(
  Schema.Struct({
    attempt: AttemptSchema,
    start: Schema.Natural,
    end: Schema.Natural,
  }),
);

const StoredDraftSchema = Schema.Struct({
  attempt: AttemptSchema,
  text: Schema.String,
  parts: Schema.optionalKey(DraftPartsSchema),
  payload: Schema.optionalKey(Schema.Record(Schema.String, Schema.Unknown)),
  held: Schema.optionalKey(Schema.String),
  heldAttempt: Schema.optionalKey(AttemptSchema),
  version: Schema.Finite.check(Schema.isInt()).check(Schema.isGreaterThanOrEqualTo(0)),
});

export type StoredDraftRecord = typeof StoredDraftSchema.Type;

export const DraftsStoreSchema = Schema.Struct({
  store: Schema.String.check(Schema.isMinLength(1)),
  version: Schema.Finite.check(Schema.isInt()).check(Schema.isGreaterThanOrEqualTo(0)),
  drafts: Schema.Record(Schema.String, StoredDraftSchema),
  cancelled: Schema.Record(Schema.String, Schema.Literal(true)),
});

export type DraftsStore = typeof DraftsStoreSchema.Type;

/** The store and version a hosted save replaces. */
export const DraftsHostReplacesSchema = Schema.Struct({
  store: DraftsStoreSchema.fields.store,
  version: DraftsStoreSchema.fields.version,
});

export type DraftsHostReplaces = typeof DraftsHostReplacesSchema.Type;
