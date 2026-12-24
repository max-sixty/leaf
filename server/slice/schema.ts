/**
 * Wire and on-disk schemas for Leaf's Gate 0C Effect v4 vertical slice.
 *
 * `browser/runtime/kernel-registry.json` remains the single canonical source of
 * `$events.protocol` and the comment event grammar (`attempt`, `anchor`, and
 * required event fields). Closed payloads enforce `onExcessProperty: "error"`.
 */
import { Schema } from "effect";
import kernelRegistry from "../../browser/runtime/kernel-registry.json" with { type: "json" };

export const KERNEL_PROTOCOL: number = kernelRegistry.$events.protocol;
export const LAYER_FORMAT = `leaf-layer/${KERNEL_PROTOCOL}` as const;

export const CLOSED_PARSE_OPTIONS = { onExcessProperty: "error" } as const;

export const PositiveInt = Schema.Int.check(Schema.isGreaterThanOrEqualTo(1));
export const NonNegativeInt = Schema.Int.check(Schema.isGreaterThanOrEqualTo(0));

export const AttemptId = Schema.String.check(
  Schema.isPattern(/^[A-Za-z0-9_-]{16,128}$/, {
    message: "attempt must be 16-128 URL-safe base64/identifier characters",
  }),
);

const CommentAnchorFields = Schema.Struct({
  element: Schema.optionalKey(Schema.NullOr(Schema.String)),
  quote: Schema.optionalKey(Schema.String),
  prefix: Schema.optionalKey(Schema.String),
  suffix: Schema.optionalKey(Schema.String),
  detached: Schema.optionalKey(Schema.Literal(true)),
  name: Schema.optionalKey(Schema.String),
});

export const CommentAnchor = CommentAnchorFields.check(
  Schema.makeFilter((anchor) => {
    const hasElement = typeof anchor.element === "string" && anchor.element.length > 0;
    const hasQuote = typeof anchor.quote === "string" && anchor.quote.length > 0;
    if (!hasElement && !hasQuote) {
      return "anchor must name a non-empty element or quote";
    }
    if (anchor.detached === true && anchor.quote === undefined) {
      return "detached anchor requires quote";
    }
    if (anchor.name !== undefined && !hasElement) {
      return "named anchor requires element";
    }
    return undefined;
  }),
);
export type CommentAnchor = typeof CommentAnchor.Type;

/**
 * Comment event as written to `events.jsonl`: `seq` is omitted on disk because
 * a record's `seq` is its 1-based physical line number (`src/leaf/log/event_log.py`).
 */
export const StoredCommentEvent = Schema.Struct({
  id: Schema.NonEmptyString,
  ts: Schema.NonEmptyString,
  author: Schema.NonEmptyString,
  kind: Schema.Literal("comment"),
  attention: Schema.Boolean,
  revision: PositiveInt,
  text: Schema.NonEmptyString,
  anchor: Schema.optionalKey(CommentAnchor),
  attempt: Schema.optionalKey(AttemptId),
});
export type StoredCommentEvent = typeof StoredCommentEvent.Type;

/**
 * Full comment event as exposed by readers and HTTP responses (`src/leaf/events.md`).
 */
export const CommentEvent = Schema.Struct({
  ...StoredCommentEvent.fields,
  seq: PositiveInt,
});
export type CommentEvent = typeof CommentEvent.Type;

/**
 * `layer.json` record (`src/leaf/source/registry/storage.py`).
 */
export const LayerRecord = Schema.Struct({
  format: Schema.NonEmptyString,
  packages: Schema.Array(Schema.NonEmptyString),
});
export type LayerRecord = typeof LayerRecord.Type;

/**
 * Browser submission body for `POST /api/events`.
 * Server-owned envelope fields (`id`, `ts`, `seq`, `author`, `attention`) are
 * excluded and rejected when decoded with `onExcessProperty: "error"`.
 */
export const PostCommentRequest = Schema.Struct({
  kind: Schema.Literal("comment"),
  revision: PositiveInt,
  text: Schema.NonEmptyString,
  anchor: Schema.optionalKey(CommentAnchor),
  attempt: Schema.optionalKey(AttemptId),
});
export type PostCommentRequest = typeof PostCommentRequest.Type;

export const SliceThread = Schema.Struct({
  id: Schema.NonEmptyString,
  anchor: Schema.NullOr(CommentAnchor),
  root: CommentEvent,
  messages: Schema.Array(CommentEvent),
  resolved: Schema.Null,
});
export type SliceThread = typeof SliceThread.Type;

export const SliceState = Schema.Struct({
  protocol: PositiveInt,
  revision: PositiveInt,
  event_seq: NonNegativeInt,
  reading: Schema.NonEmptyString,
  threads: Schema.Array(SliceThread),
});
export type SliceState = typeof SliceState.Type;

export const PostCommentResponse = Schema.Struct({
  ok: Schema.Literal(true),
  event: CommentEvent,
  appended: Schema.Boolean,
  state: SliceState,
});
export type PostCommentResponse = typeof PostCommentResponse.Type;

export const DraftsCursor = Schema.Struct({
  store: Schema.String,
  version: NonNegativeInt,
});

/**
 * SSE `event: news` data payload (`src/leaf/serving/news.py`).
 */
export const NewsPayload = Schema.Struct({
  reading: Schema.NonEmptyString,
  event_seq: NonNegativeInt,
  drafts: DraftsCursor,
});
export type NewsPayload = typeof NewsPayload.Type;

export class AttemptConflictError extends Schema.TaggedError<
  AttemptConflictError,
  { readonly brand: unique symbol }
>()(
  "AttemptConflictError",
  {
    attempt: Schema.String,
    message: Schema.String,
  },
  { httpApiStatus: 409 },
) {}

export class InvalidEventError extends Schema.TaggedError<
  InvalidEventError,
  { readonly brand: unique symbol }
>()(
  "InvalidEventError",
  {
    message: Schema.String,
  },
  { httpApiStatus: 400 },
) {}

export class PageNotInitializedError extends Schema.TaggedError<
  PageNotInitializedError,
  { readonly brand: unique symbol }
>()(
  "PageNotInitializedError",
  {
    pageDir: Schema.String,
    message: Schema.String,
  },
  { httpApiStatus: 404 },
) {}

export class IncompatibleProtocolError extends Schema.TaggedError<
  IncompatibleProtocolError,
  { readonly brand: unique symbol }
>()(
  "IncompatibleProtocolError",
  {
    expected: Schema.Int,
    actual: Schema.String,
    message: Schema.String,
  },
  { httpApiStatus: 409 },
) {}

export class PageStorageError extends Schema.TaggedError<
  PageStorageError,
  { readonly brand: unique symbol }
>()(
  "PageStorageError",
  {
    operation: Schema.String,
    message: Schema.String,
  },
  { httpApiStatus: 500 },
) {}

export type SliceError =
  | AttemptConflictError
  | InvalidEventError
  | PageNotInitializedError
  | IncompatibleProtocolError
  | PageStorageError;

// Reusable codecs compiled once at module load.
export const decodeStoredCommentResult = Schema.decodeUnknownResult(StoredCommentEvent);
export const encodeStoredCommentSync = Schema.encodeSync(StoredCommentEvent);
export const decodeLayerRecordEffect = Schema.decodeUnknownEffect(
  Schema.fromJsonString(LayerRecord),
);
export const encodeLayerRecordSync = Schema.encodeSync(
  Schema.fromJsonString(LayerRecord),
);
export const encodeNewsPayloadSync = Schema.encodeSync(
  Schema.fromJsonString(NewsPayload),
);
export const decodeNewsPayloadSync = Schema.decodeUnknownSync(
  Schema.fromJsonString(NewsPayload),
);
export const decodePostCommentEffect = Schema.decodeUnknownEffect(PostCommentRequest);
