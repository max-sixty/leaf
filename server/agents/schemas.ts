/**
 * Canonical Effect `Schema` types and `@<since>` record definitions for
 * sessions, claims, deliveries, completions, and the sandbox bridge.
 *
 * State-home records (`SESSION_LIFECYCLE@70`, `PAGE_CLAIM@68`,
 * `SESSION_CHANGES@1`, `DELIVERY@83`, `COMPLETION@43`,
 * `ANTIGRAVITY_ENDPOINT@1`) and per-session operational state
 * (`SESSION_STATE@3`) decode timestamps directly to `DateTime.Utc`.
 */
import { DateTime, Option, Schema } from "effect";
import { NonNegativeInt, PositiveInt } from "../platform/util";
import { defineRecord } from "../storage/records";

export const LIFECYCLE_SUFFIX = "lifecycle";
export const STATE_SUFFIX = "state.json";
export const CHANGES_SUFFIX = "changes";

const RFC3339_DATE_TIME_RE =
  /^\d{4}-\d{2}-\d{2}[Tt]\d{2}:\d{2}:\d{2}(?:\.\d+)?(?:[Zz]|[+-]\d{2}:\d{2})$/;

/** Parse an RFC 3339 date-time carrying an explicit UTC/offset suffix. */
export const parseAwareInstant = (value: string): Option.Option<DateTime.Utc> =>
  RFC3339_DATE_TIME_RE.test(value) ? DateTime.make(value) : Option.none();

const AwareDateTimeUtc = Schema.String.pipe(
  Schema.check(Schema.isPattern(RFC3339_DATE_TIME_RE)),
  Schema.decodeTo(Schema.DateTimeUtcFromString),
);

/** What keeps a harness session alive. */
const SessionOwnerSchema = Schema.Union([
  Schema.Struct({ kind: Schema.Literal("unowned") }),
  Schema.Struct({ kind: Schema.Literal("pid"), pid: Schema.Int }),
  Schema.Struct({ kind: Schema.Literal("job"), dir: Schema.NonEmptyString }),
  Schema.Struct({ kind: Schema.Literal("app"), recordPath: Schema.NonEmptyString }),
  Schema.Struct({ kind: Schema.Literal("codex-chat") }),
  Schema.Struct({ kind: Schema.Literal("antigravity"), pid: Schema.Int }),
  Schema.Struct({ kind: Schema.Literal("app-server"), pid: Schema.Int }),
]);
export type SessionOwner = typeof SessionOwnerSchema.Type;

/** Latest turn state of a session. */
const TurnStateSchema = Schema.Union([
  Schema.Struct({
    kind: Schema.Literal("unstarted"),
  }),
  Schema.Struct({
    kind: Schema.Literal("open"),
    id: Schema.NonEmptyString,
    openedAt: AwareDateTimeUtc,
  }),
  Schema.Struct({
    kind: Schema.Literal("closed"),
    id: Schema.NullOr(Schema.String),
    openedAt: Schema.NullOr(AwareDateTimeUtc),
    closedAt: AwareDateTimeUtc,
  }),
]);
export type TurnState = typeof TurnStateSchema.Type;

/**
 * Canonical session lifecycle record (`sessions/<key>@70.lifecycle`).
 *
 * Compare-and-swap transitions check `(generation, revision)` via
 * `sameSessionStamp`, never whole-object equality.
 */
const SessionLifecycleSchema = Schema.Struct({
  id: Schema.NonEmptyString,
  generation: Schema.NonEmptyString,
  revision: PositiveInt,
  beganAt: AwareDateTimeUtc,
  endedAt: Schema.NullOr(AwareDateTimeUtc),
  providerNamedTurns: Schema.Boolean,
  owner: SessionOwnerSchema,
  turn: TurnStateSchema,
  transcriptPath: Schema.optionalKey(Schema.String),
});
export type SessionLifecycle = typeof SessionLifecycleSchema.Type;

export interface SessionStamp {
  readonly generation: string;
  readonly revision: number;
}

/** Compare two session CAS tokens by `(generation, revision)`. */
export const sameSessionStamp = (
  left: SessionStamp | null | undefined,
  right: SessionStamp | null | undefined,
): boolean => {
  if (left === null || left === undefined || right === null || right === undefined) {
    return (left ?? null) === (right ?? null);
  }
  return left.generation === right.generation && left.revision === right.revision;
};

export const SESSION_LIFECYCLE = defineRecord({
  kind: "session",
  since: 70,
  schema: SessionLifecycleSchema,
});

const PointedPagesSchema = Schema.Struct({
  turn: Schema.NonEmptyString,
  openedAt: AwareDateTimeUtc,
  pages: Schema.Record(Schema.String, Schema.Int),
});

const LastWakeSchema = Schema.Struct({
  at: AwareDateTimeUtc,
  ending: Schema.String,
});

const PageWakeCountSchema = Schema.Struct({
  newest: Schema.String,
  wakes: NonNegativeInt,
});

const NudgeBackoffSchema = Schema.Struct({
  ending: Schema.String,
  state: Schema.Literals(["nudged", "backoff", "failed"]),
  attempts: NonNegativeInt,
  retryAt: Schema.NullOr(Schema.Finite),
});
export type NudgeBackoff = typeof NudgeBackoffSchema.Type;

const SessionBranchSchema = Schema.Struct({
  repository: Schema.NonEmptyString,
  branch: Schema.NonEmptyString,
});

const SessionChangesSchema = Schema.Struct({
  session: Schema.NonEmptyString,
  worktrees: Schema.Array(Schema.String),
  branches: Schema.Array(SessionBranchSchema),
  seen: Schema.NullOr(Schema.String),
});
export type SessionChanges = typeof SessionChangesSchema.Type;

/** The worktrees and branches a session names as its own (`sessions/<key>@1.changes`). */
export const SESSION_CHANGES = defineRecord({
  kind: "session-changes",
  since: 1,
  schema: SessionChangesSchema,
  mode: 0o600,
});

const AntigravityEndpointRecordSchema = Schema.Struct({
  pid: Schema.Int,
  address: Schema.optionalKey(Schema.NonEmptyString),
  token: Schema.optionalKey(Schema.String),
  exe: Schema.optionalKey(Schema.String),
  appData: Schema.optionalKey(Schema.String),
  sidecar: Schema.optionalKey(Schema.Boolean),
});
export type AntigravityEndpointRecord = typeof AntigravityEndpointRecordSchema.Type;

export interface AntigravityEndpoint {
  readonly address: string;
  readonly token: string;
  readonly pid: number;
  readonly exe?: string | undefined;
  readonly appData?: string | undefined;
  readonly sidecar?: boolean | undefined;
}

/**
 * Per-PID Antigravity Language Server record (`antigravity/<pid>@1.json`,
 * mode `0o600`), published by Leaf's Desktop sidecar (`sidecars/leaf/state.mjs`)
 * and passively refreshed by any `leaf` CLI run inside Antigravity.
 */
export const ANTIGRAVITY_ENDPOINT = defineRecord({
  kind: "antigravity-endpoint",
  since: 1,
  schema: AntigravityEndpointRecordSchema,
  mode: 0o600,
});

/**
 * Unified per-session operational state (`sessions/<key>.state@3.json`, mode
 * `0o600`, serialized under `sessions/<key>.delivery.lock`).
 *
 * Optional fields use `Schema.optional` so setting any field to `undefined`
 * inside `Sessions.updateState` omits it cleanly on JSON encode.
 */
const SessionStateSchema = Schema.Struct({
  hooksRan: Schema.optional(Schema.Boolean),
  hookRoot: Schema.optional(Schema.String),
  pointed: Schema.optional(PointedPagesSchema),
  dialogSince: Schema.optional(AwareDateTimeUtc),
  queuedLines: Schema.optional(Schema.Array(Schema.String)),
  endpointAskedPid: Schema.optional(Schema.Int),
  lastWake: Schema.optional(LastWakeSchema),
  wokenByPage: Schema.optional(Schema.Record(Schema.String, PageWakeCountSchema)),
  nudgeBackoff: Schema.optional(Schema.Record(Schema.String, NudgeBackoffSchema)),
  /** The pages another session took from this one by a session's start (`claimFrom`). */
  movedPages: Schema.optional(Schema.Array(Schema.String)),
});
export type SessionState = typeof SessionStateSchema.Type;

export const SESSION_STATE = defineRecord({
  kind: "session-state",
  since: 3,
  schema: SessionStateSchema,
  mode: 0o600,
});

/** Immutable page claim record (`claims/<page-key>@68.json`). */
const PageClaimSchema = Schema.Struct({
  page: Schema.NonEmptyString,
  ts: AwareDateTimeUtc,
  id: Schema.NonEmptyString,
  generation: Schema.NonEmptyString,
  acquisition: Schema.NonEmptyString,
  harness: Schema.NonEmptyString,
  agent: Schema.String,
  cwd: Schema.String,
});
export type PageClaim = typeof PageClaimSchema.Type;

export const PAGE_CLAIM = defineRecord({
  kind: "claim",
  since: 68,
  schema: PageClaimSchema,
});

/** A page claim paired explicitly with its claimant's lifecycle record. */
export interface ResolvedClaim {
  readonly claim: PageClaim;
  readonly session: SessionLifecycle | null;
}

const LiveTurnSchema = Schema.Struct({
  state: Schema.Literals(["busy", "terminal", "idle"]),
  since: Schema.NonEmptyString,
});
export type LiveTurn = typeof LiveTurnSchema.Type;

const BridgeAddressRecordSchema = Schema.Struct({
  port: Schema.Int,
  token: Schema.NonEmptyString,
  pid: Schema.Int,
});
export type BridgeAddressRecord = typeof BridgeAddressRecordSchema.Type;

export const BRIDGE_ADDRESS = defineRecord({
  kind: "bridge",
  since: 1,
  schema: BridgeAddressRecordSchema,
  mode: 0o600,
});

const BridgeSessionRecordSchema = Schema.Struct({
  id: Schema.NonEmptyString,
  owner: SessionOwnerSchema,
});

export const BRIDGE_SESSION = defineRecord({
  kind: "bridge-session",
  since: 1,
  schema: BridgeSessionRecordSchema,
});

const DeliveryEventRefSchema = Schema.Struct({
  id: Schema.NonEmptyString,
  seq: Schema.Int,
});

const DeliveryBatchRecordSchema = Schema.Struct({
  page: Schema.NonEmptyString,
  events: Schema.Array(DeliveryEventRefSchema),
});
export type DeliveryBatchRecord = typeof DeliveryBatchRecordSchema.Type;

const DeliveryRecordSchema = Schema.Struct({
  id: Schema.NonEmptyString,
  batches: Schema.Array(DeliveryBatchRecordSchema),
});
export type DeliveryRecord = typeof DeliveryRecordSchema.Type;

/**
 * Recorded delivery index (`deliveries/<id>@83.json`) listing each page and its
 * `(id, seq)` log event references so `leaf delivery read` / `ack` can re-read
 * live state from disk.
 */
export const DELIVERY = defineRecord({
  kind: "delivery",
  since: 83,
  schema: DeliveryRecordSchema,
});

/** Output payload of `leaf delivery read`. */
export const DeliveryReadResultSchema = Schema.Struct({
  id: Schema.String.annotateKey({ description: "delivery id" }),
  ack: Schema.Literals(["confirmed", "required"]).annotateKey({
    description: "whether Leaf recorded the ack or the reader still must",
  }),
  acknowledge: Schema.NullOr(Schema.String).annotateKey({
    description: "acknowledgement instruction when ack is required",
  }),
  cut_short: Schema.optional(Schema.String).annotateKey({
    description: "recovery command when a harness truncates long output",
  }),
  batches: Schema.Array(Schema.Record(Schema.String, Schema.Unknown)).annotateKey({
    description: "per-page delivery batches as they now stand",
  }),
});

const CompletionRecordSchema = Schema.Struct({
  request: Schema.Record(Schema.String, Schema.Unknown),
  deadline: Schema.Finite,
  reply: Schema.optionalKey(Schema.Record(Schema.String, Schema.Unknown)),
});

/**
 * Page-server -> session hooks module / Pi extension completion relay record
 * (`sessions/<key>.completion@43.<id>`, mode `0o600`).
 */
export const COMPLETION = defineRecord({
  kind: "completion",
  since: 43,
  schema: CompletionRecordSchema,
  mode: 0o600,
});
