/**
 * Canonical Effect `Schema` types and unversioned record definitions for
 * sessions, claims, deliveries, completions, and the sandbox bridge.
 *
 * State-home records (`SESSION_LIFECYCLE`, `PAGE_CLAIM`, `SESSION_CHANGES`,
 * `DELIVERY`, `COMPLETION`, `ANTIGRAVITY_ENDPOINT`) and per-session operational
 * state (`SESSION_STATE`) decode timestamps directly to `DateTime.Utc`.
 */
import { Schema } from "effect";
import { ServedCall } from "../records/served-readings";
import { isRfc3339 } from "../platform/rfc3339";
import { NonNegativeInt, PositiveInt } from "../platform/util";
import { defineRecord, tolerantOptional } from "../storage/records";

export const LIFECYCLE_SUFFIX = "lifecycle";
export const STATE_SUFFIX = "state.json";
export const CHANGES_SUFFIX = "changes";

const AwareDateTimeUtc = Schema.String.pipe(
  Schema.check(
    Schema.makeFilter(isRfc3339, {
      expected: "an RFC 3339 date-time with timezone offset",
    }),
  ),
  Schema.decodeTo(Schema.DateTimeUtcFromString),
);

/** What keeps a harness session alive. */
const SessionOwnerSchema = Schema.Union([
  Schema.Struct({ kind: Schema.Literal("unowned") }),
  Schema.Struct({ kind: Schema.Literal("pid"), pid: Schema.Int }),
  Schema.Struct({ kind: Schema.Literal("job"), dir: Schema.NonEmptyString }),
  // A saved conversation, which outlives `pid`, the process running it. The process
  // leaves it out once it says it has ended the session.
  Schema.Struct({
    kind: Schema.Literal("conversation"),
    pid: Schema.optional(Schema.Int),
  }),
  Schema.Struct({ kind: Schema.Literal("app"), recordPath: Schema.NonEmptyString }),
  Schema.Struct({ kind: Schema.Literal("codex-chat") }),
  // A thread in Codex's background process, which Codex replaces as it updates.
  Schema.Struct({
    kind: Schema.Literal("codex-thread"),
    lockPath: Schema.NonEmptyString,
  }),
  Schema.Struct({ kind: Schema.Literal("antigravity"), pid: Schema.Int }),
  Schema.Struct({ kind: Schema.Literal("t3-code"), stateDir: Schema.NonEmptyString }),
  Schema.Struct({ kind: Schema.Literal("app-server"), pid: Schema.Int }),
]);
export type SessionOwner = typeof SessionOwnerSchema.Type;

/** The terminal process that runs a session, where its owner names one. */
export const terminalPid = (
  owner: SessionOwner | null | undefined,
): number | undefined =>
  owner?.kind === "pid" || owner?.kind === "conversation" ? owner.pid : undefined;

/** Whether two owners name different terminal processes, as where a second terminal has
 *  resumed the session. */
export const inOtherTerminal = (
  left: SessionOwner | null | undefined,
  right: SessionOwner | null | undefined,
): boolean => {
  const [one, other] = [terminalPid(left), terminalPid(right)];
  return one !== undefined && other !== undefined && one !== other;
};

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
    /** Cut short, by the user's interrupt, a request that failed or its process's end. */
    cut: Schema.optionalKey(Schema.Literal(true)),
  }),
]);
export type TurnState = typeof TurnStateSchema.Type;

/**
 * Canonical session lifecycle record (`sessions/<key>.lifecycle`).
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
  /** The turns that were cut short, whose starts ended with them. */
  cutTurns: Schema.optionalKey(Schema.Array(Schema.String)),
  /** Those of them that a subagent or fork was working past as the latest turn opened,
   *  whose starts stand until the harness shows the session at rest. */
  outlivedTurns: Schema.optionalKey(Schema.Array(Schema.String)),
  transcriptPath: Schema.optionalKey(Schema.String),
  /** The folder Claude Code runs the conversation in, whatever folder a command ran in. */
  folder: Schema.optionalKey(Schema.String),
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

/** The worktrees and branches a session names as its own (`sessions/<key>.changes`). */
export const SESSION_CHANGES = defineRecord({
  kind: "session-changes",
  schema: SessionChangesSchema,
  mode: 0o600,
});

const AntigravityEndpointSchema = Schema.Struct({
  pid: Schema.Int,
  address: Schema.optionalKey(Schema.NonEmptyString),
  token: Schema.optionalKey(Schema.String),
  exe: Schema.optionalKey(Schema.String),
  appData: Schema.optionalKey(Schema.String),
  sidecar: Schema.optionalKey(Schema.Boolean),
});
export type AntigravityEndpoint = typeof AntigravityEndpointSchema.Type;

/**
 * Per-PID Antigravity Language Server record (`antigravity/<pid>.json`,
 * mode `0o600`), published by Leaf's Desktop sidecar (`sidecars/leaf/state.mjs`)
 * and passively refreshed when `Harnesses.fromEnv` runs inside Antigravity.
 */
export const ANTIGRAVITY_ENDPOINT = defineRecord({
  kind: "antigravity-endpoint",
  schema: AntigravityEndpointSchema,
  mode: 0o600,
});

/**
 * Unified per-session operational state (`sessions/<key>.state.json`, mode
 * `0o600`, serialized under `sessions/<key>.delivery.lock`).
 *
 * Optional fields use `tolerantOptional` so setting any field to `undefined`
 * inside `Sessions.updateState` omits it on JSON encode and an unreadable value
 * from another Leaf version falls back to `undefined` instead of discarding the
 * rest of the state.
 */
/** The call that waits for the user in the agent's own window: one a dialog asks about, or
 *  one the harness refused in `refused_turn`. */
const HeldCallSchema = Schema.Struct({
  call: ServedCall,
  refused_turn: Schema.optionalKey(Schema.NullOr(Schema.String)),
});
export type HeldCall = typeof HeldCallSchema.Type;

const LiveTurnStateSchema = Schema.Literals(["busy", "awaiting_user", "idle"]);

const SessionStateSchema = Schema.Struct({
  /** The last two calls dialogs asked about, and when (`askedCall` in `presence.ts`). */
  asks: tolerantOptional(
    Schema.Array(Schema.Struct({ at: AwareDateTimeUtc, call: ServedCall })),
  ),
  /** The last call the harness refused. */
  refused: tolerantOptional(HeldCallSchema),
  hooksRan: tolerantOptional(Schema.Boolean),
  hookRoot: tolerantOptional(Schema.String),
  pointed: tolerantOptional(PointedPagesSchema),
  /** What Codex last said of the thread's turn (`codex-observer.ts`), or that Claude Code
   *  asks the user to approve a plan (`plan-mode.ts`), and since when. */
  turnSaid: tolerantOptional(
    Schema.Struct({ state: LiveTurnStateSchema, since: AwareDateTimeUtc }),
  ),
  queuedLines: tolerantOptional(Schema.Array(Schema.String)),
  endpointAskedPid: tolerantOptional(Schema.Int),
  t3CliPath: tolerantOptional(Schema.NonEmptyString),
  lastWake: tolerantOptional(LastWakeSchema),
  wokenByPage: tolerantOptional(Schema.Record(Schema.String, PageWakeCountSchema)),
  nudgeBackoff: tolerantOptional(Schema.Record(Schema.String, NudgeBackoffSchema)),
  /** The pages another session took from this one by a session's start (`claimFrom`). */
  movedPages: tolerantOptional(Schema.Array(Schema.String)),
});
export type SessionState = typeof SessionStateSchema.Type;

export const SESSION_STATE = defineRecord({
  kind: "session-state",
  schema: SessionStateSchema,
  mode: 0o600,
});

/** Immutable page claim record (`claims/<page-key>.json`). */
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
  schema: PageClaimSchema,
});

/** A page claim paired explicitly with its claimant's lifecycle record. */
export interface ResolvedClaim {
  readonly claim: PageClaim;
  readonly session: SessionLifecycle | null;
}

const LiveTurnSchema = Schema.Struct({
  state: LiveTurnStateSchema,
  since: Schema.NonEmptyString,
  /** The turn was cut short, from a harness whose hooks don't say so. */
  cut: Schema.optionalKey(Schema.Literal(true)),
  /** When the process that runs the session started, in epoch milliseconds, until its
   *  state is newer than its first prompt. Only what judges a wake reads it. */
  starting: Schema.optionalKey(Schema.Finite),
});
export type LiveTurn = typeof LiveTurnSchema.Type;

const BridgeSessionRecordSchema = Schema.Struct({
  pid: Schema.Int,
});

export const BRIDGE_SESSION = defineRecord({
  kind: "bridge-session",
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
 * Recorded delivery index (`deliveries/<id>.json`) listing each page and its
 * `(id, seq)` log event references so `leaf delivery read` / `ack` can re-read
 * live state from disk.
 */
export const DELIVERY = defineRecord({
  kind: "delivery",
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
  handling: Schema.Record(Schema.String, Schema.String).annotateKey({
    description: "the clauses that say how to answer, by the ids events name them with",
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
 * (`sessions/<key>.completion.<id>`, mode `0o600`).
 */
export const COMPLETION = defineRecord({
  kind: "completion",
  schema: CompletionRecordSchema,
  mode: 0o600,
});
