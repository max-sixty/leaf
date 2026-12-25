/**
 * Canonical Effect `Schema` types and `@<since>` record definitions for
 * sessions, claims, deliveries, completions, and the sandbox bridge.
 *
 * Shared state-home records (`SESSION_LIFECYCLE@69`, `PAGE_CLAIM@68`,
 * `SESSION_CHANGES@1`, `DELIVERY@83`, `COMPLETION@43`, `ANTIGRAVITY_APP@67`) keep their existing
 * wire formats and paths so mixed Python and Bun Leaf sessions interoperate
 * seamlessly. Per-session operational state (`SESSION_STATE`) lives at
 * `session-state@1`. Timestamps decode directly to `DateTime.Utc`.
 */
import { DateTime, Option, Schema, SchemaGetter } from "effect";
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

const NonNegativeInt = Schema.Int.pipe(Schema.check(Schema.isGreaterThanOrEqualTo(0)));
const PositiveInt = Schema.Int.pipe(Schema.check(Schema.isGreaterThanOrEqualTo(1)));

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
    openedAt: Schema.DateTimeUtc,
  }),
  Schema.Struct({
    kind: Schema.Literal("closed"),
    id: Schema.NullOr(Schema.String),
    openedAt: Schema.NullOr(Schema.DateTimeUtc),
    closedAt: Schema.DateTimeUtc,
  }),
]);
export type TurnState = typeof TurnStateSchema.Type;

const SessionOwnerWireSchema = Schema.Union([
  Schema.Struct({ pid: Schema.Int }),
  Schema.Struct({ antigravity: Schema.Int }),
  Schema.Struct({ app_server: Schema.Int }),
  Schema.Struct({ job: Schema.NonEmptyString }),
  Schema.Struct({ app: Schema.NonEmptyString }),
  Schema.Struct({ chat: Schema.Literal(true) }),
  Schema.Record(Schema.String, Schema.Never),
]);

const SessionLifecycleWireSchema = Schema.Struct({
  id: Schema.NonEmptyString,
  generation: Schema.NonEmptyString,
  revision: PositiveInt,
  began: AwareDateTimeUtc,
  ended: Schema.NullOr(AwareDateTimeUtc),
  provider: Schema.Boolean,
  turn: Schema.NullOr(Schema.String),
  turn_opened: Schema.NullOr(AwareDateTimeUtc),
  turn_closed: Schema.NullOr(AwareDateTimeUtc),
  owner: SessionOwnerWireSchema,
  transcript_path: Schema.optionalKey(Schema.String),
});

const SessionLifecycleDomainSchema = Schema.Struct({
  id: Schema.NonEmptyString,
  generation: Schema.NonEmptyString,
  revision: PositiveInt,
  beganAt: Schema.DateTimeUtc,
  endedAt: Schema.NullOr(Schema.DateTimeUtc),
  providerNamedTurns: Schema.Boolean,
  owner: SessionOwnerSchema,
  turn: TurnStateSchema,
  transcriptPath: Schema.optionalKey(Schema.String),
});

const decodeWireOwner = (wire: typeof SessionOwnerWireSchema.Type): SessionOwner => {
  if ("pid" in wire && typeof wire.pid === "number") {
    return { kind: "pid", pid: wire.pid };
  }
  if ("antigravity" in wire && typeof wire.antigravity === "number") {
    return { kind: "antigravity", pid: wire.antigravity };
  }
  if ("app_server" in wire && typeof wire.app_server === "number") {
    return { kind: "app-server", pid: wire.app_server };
  }
  if ("job" in wire && typeof wire.job === "string") {
    return { kind: "job", dir: wire.job };
  }
  if ("app" in wire && typeof wire.app === "string") {
    return { kind: "app", recordPath: wire.app };
  }
  if ("chat" in wire && wire.chat === true) {
    return { kind: "codex-chat" };
  }
  return { kind: "unowned" };
};

const encodeWireOwner = (owner: SessionOwner): typeof SessionOwnerWireSchema.Type => {
  switch (owner.kind) {
    case "unowned":
      return {};
    case "pid":
      return { pid: owner.pid };
    case "antigravity":
      return { antigravity: owner.pid };
    case "app-server":
      return { app_server: owner.pid };
    case "job":
      return { job: owner.dir };
    case "app":
      return { app: owner.recordPath };
    case "codex-chat":
      return { chat: true };
  }
};

const decodeWireTurn = (wire: typeof SessionLifecycleWireSchema.Type): TurnState => {
  if (wire.turn_closed !== null) {
    return {
      kind: "closed",
      id: wire.turn,
      openedAt: wire.turn_opened,
      closedAt: wire.turn_closed,
    };
  }
  if (wire.turn !== null && wire.turn.length > 0 && wire.turn_opened !== null) {
    return { kind: "open", id: wire.turn, openedAt: wire.turn_opened };
  }
  return { kind: "unstarted" };
};

/**
 * Canonical session lifecycle record (`sessions/<key>@69.lifecycle`).
 *
 * Bidirectional codec between the algebraic in-memory `SessionLifecycle`
 * domain type and the `@69` wire JSON shape (`src/leaf/base/sessions.py`).
 * Compare-and-swap transitions check `(generation, revision)` via
 * `sameSessionStamp`, never whole-object equality.
 */
const SessionLifecycleSchema = SessionLifecycleWireSchema.pipe(
  Schema.decodeTo(SessionLifecycleDomainSchema, {
    decode: SchemaGetter.transform((wire) => ({
      id: wire.id,
      generation: wire.generation,
      revision: wire.revision,
      beganAt: wire.began,
      endedAt: wire.ended,
      providerNamedTurns: wire.provider,
      owner: decodeWireOwner(wire.owner),
      turn: decodeWireTurn(wire),
      ...(wire.transcript_path !== undefined
        ? { transcriptPath: wire.transcript_path }
        : {}),
    })),
    encode: SchemaGetter.transform((domain) => ({
      id: domain.id,
      generation: domain.generation,
      revision: domain.revision,
      began: domain.beganAt,
      ended: domain.endedAt,
      provider: domain.providerNamedTurns,
      turn: domain.turn.kind === "unstarted" ? null : domain.turn.id,
      turn_opened: domain.turn.kind === "unstarted" ? null : domain.turn.openedAt,
      turn_closed: domain.turn.kind === "closed" ? domain.turn.closedAt : null,
      owner: encodeWireOwner(domain.owner),
      ...(domain.transcriptPath !== undefined
        ? { transcript_path: domain.transcriptPath }
        : {}),
    })),
  }),
);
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
  since: 69,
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

const AntigravityEndpointSchema = Schema.Struct({
  address: Schema.NonEmptyString,
  token: Schema.String,
  pid: Schema.Int,
  exe: Schema.optionalKey(Schema.String),
  appData: Schema.optionalKey(Schema.String),
});
export type AntigravityEndpoint = typeof AntigravityEndpointSchema.Type;

/** Where the Python Leaf kept a session's endpoint (`sessions/<key>@66.antigravity`). */
export const ANTIGRAVITY_ENDPOINT = defineRecord({
  kind: "antigravity",
  since: 66,
  schema: Schema.Struct({
    address: Schema.NonEmptyString,
    token: Schema.String,
    pid: Schema.Int,
    exe: Schema.optionalKey(Schema.String),
    app_data: Schema.optionalKey(Schema.String),
  }),
  mode: 0o600,
});

/**
 * Unified per-session operational state (`sessions/<key>.state@1.json`, mode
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
  antigravityEndpoint: Schema.optional(AntigravityEndpointSchema),
  lastWake: Schema.optional(LastWakeSchema),
  wokenByPage: Schema.optional(Schema.Record(Schema.String, PageWakeCountSchema)),
  nudgeBackoff: Schema.optional(Schema.Record(Schema.String, NudgeBackoffSchema)),
});
export type SessionState = typeof SessionStateSchema.Type;

export const SESSION_STATE = defineRecord({
  kind: "session-state",
  since: 1,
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
