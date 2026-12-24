/**
 * Canonical Effect `Schema` types and `@<since>` record definitions for
 * sessions, claims, deliveries, completions, and the sandbox bridge.
 *
 * All new unified records start at `@1`. `ANTIGRAVITY_APP` remains at `@67` so
 * `sidecars/leaf/state.mjs` stays compatible unchanged.
 */
import { DateTime, Option, Schema } from "effect";
import { defineRecord } from "../storage/records";

export const LIFECYCLE_SUFFIX = "lifecycle.json";
export const STATE_SUFFIX = "state.json";

const RFC3339_DATE_TIME_RE =
  /^\d{4}-\d{2}-\d{2}[Tt]\d{2}:\d{2}:\d{2}(?:\.\d+)?(?:[Zz]|[+-]\d{2}:\d{2})$/;

/** Parse an RFC 3339 date-time carrying an explicit UTC/offset suffix (`state.aware_instant`). */
export const parseAwareInstant = (value: string): Option.Option<DateTime.Utc> =>
  RFC3339_DATE_TIME_RE.test(value) ? DateTime.make(value) : Option.none();

const NonNegativeInt = Schema.Int.pipe(Schema.check(Schema.isGreaterThanOrEqualTo(0)));
const PositiveInt = Schema.Int.pipe(Schema.check(Schema.isGreaterThanOrEqualTo(1)));

/**
 * What keeps a harness session alive (7-variant discriminated union replacing
 * Python's untyped owner dicts).
 */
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

/**
 * Latest turn state of a session (discriminated union making invalid
 * `turn`/`turn_opened`/`turn_closed` combinations unrepresentable).
 */
const TurnStateSchema = Schema.Union([
  Schema.Struct({
    kind: Schema.Literal("unstarted"),
  }),
  Schema.Struct({
    kind: Schema.Literal("open"),
    id: Schema.NonEmptyString,
    openedAt: Schema.NonEmptyString,
  }),
  Schema.Struct({
    kind: Schema.Literal("closed"),
    id: Schema.NullOr(Schema.String),
    openedAt: Schema.NullOr(Schema.String),
    closedAt: Schema.NonEmptyString,
  }),
]);
export type TurnState = typeof TurnStateSchema.Type;

/**
 * Canonical session lifecycle record (`sessions/<key>.lifecycle@1.json`).
 *
 * Compare-and-swap transitions check `(generation, revision)` via
 * `sameSessionStamp`, never whole-object equality.
 */
const SessionLifecycleSchema = Schema.Struct({
  id: Schema.NonEmptyString,
  generation: Schema.NonEmptyString,
  revision: PositiveInt,
  beganAt: Schema.NonEmptyString,
  endedAt: Schema.NullOr(Schema.String),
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
  since: 1,
  schema: SessionLifecycleSchema,
});

const PointedPagesSchema = Schema.Struct({
  turn: Schema.NonEmptyString,
  openedAt: Schema.NonEmptyString,
  pages: Schema.Record(Schema.String, Schema.Int),
});

const LastWakeSchema = Schema.Struct({
  at: Schema.NonEmptyString,
  ending: Schema.String,
});
export type LastWake = typeof LastWakeSchema.Type;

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

const AntigravityEndpointSchema = Schema.Struct({
  address: Schema.NonEmptyString,
  token: Schema.String,
  pid: Schema.Int,
  exe: Schema.optionalKey(Schema.String),
  appData: Schema.optionalKey(Schema.String),
});
export type AntigravityEndpoint = typeof AntigravityEndpointSchema.Type;

/**
 * Unified per-session operational state (`sessions/<key>.state@1.json`, mode
 * `0o600`, serialized under `sessions/<key>.lock`).
 *
 * Consolidates Python's `SESSION_RUNTIME`, `QUEUED`, `CHANGES`,
 * `ANTIGRAVITY_ENDPOINT`, and mutable `CLAIM.wake` fields into one record.
 */
const SessionStateSchema = Schema.Struct({
  hooksRan: Schema.optionalKey(Schema.Boolean),
  hookRoot: Schema.optionalKey(Schema.String),
  statusCheckedAt: Schema.optionalKey(Schema.Finite),
  pointed: Schema.optionalKey(PointedPagesSchema),
  dialogSince: Schema.optionalKey(Schema.String),
  queuedLines: Schema.optionalKey(Schema.Array(Schema.String)),
  changes: Schema.optionalKey(SessionChangesSchema),
  antigravityEndpoint: Schema.optionalKey(AntigravityEndpointSchema),
  lastWake: Schema.optionalKey(LastWakeSchema),
  wokenByPage: Schema.optionalKey(Schema.Record(Schema.String, PageWakeCountSchema)),
  nudgeBackoff: Schema.optionalKey(Schema.Record(Schema.String, NudgeBackoffSchema)),
});
export type SessionState = typeof SessionStateSchema.Type;

export const SESSION_STATE = defineRecord({
  kind: "session-state",
  since: 1,
  schema: SessionStateSchema,
  mode: 0o600,
});

/**
 * Immutable page claim record (`claims/<page-key>@1.json`).
 *
 * Carries no mutable wake state and maintains no symlink-locator shadow index.
 */
const PageClaimSchema = Schema.Struct({
  page: Schema.NonEmptyString,
  ts: Schema.NonEmptyString,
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
  since: 1,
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

const DeliveryEventRefSchema = Schema.Struct({
  id: Schema.NonEmptyString,
  seq: Schema.Int,
});

const DeliveryBatchSchema = Schema.Struct({
  page: Schema.NonEmptyString,
  events: Schema.Array(DeliveryEventRefSchema),
});

const DeliveryRecordSchema = Schema.Struct({
  id: Schema.NonEmptyString,
  batches: Schema.Array(DeliveryBatchSchema),
});

export const DELIVERY = defineRecord({
  kind: "delivery",
  since: 1,
  schema: DeliveryRecordSchema,
});

const CompletionRecordSchema = Schema.Struct({
  request: Schema.Record(Schema.String, Schema.Unknown),
  deadline: Schema.Finite,
  reply: Schema.optionalKey(Schema.Record(Schema.String, Schema.Unknown)),
});

export const COMPLETION = defineRecord({
  kind: "completion",
  since: 1,
  schema: CompletionRecordSchema,
});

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

/**
 * Antigravity Desktop App language server PID written by Leaf's sidecar
 * (`sidecars/leaf/state.mjs`). Kept at `@67` for sidecar compatibility.
 */
const AntigravityAppRecordSchema = Schema.Struct({
  pid: Schema.Int,
});

export const ANTIGRAVITY_APP = defineRecord({
  kind: "antigravity-app",
  since: 67,
  schema: AntigravityAppRecordSchema,
  mode: 0o600,
});
