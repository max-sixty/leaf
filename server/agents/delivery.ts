/**
 * Handing the agent the user's updates, reading them again, and acks for every
 * harness.
 *
 * A delivery records `(id, batches[{ page, events[{ id, seq }] }])` under
 * `deliveries/<id>@1.json` (`DELIVERY`). Reading or acknowledging loads the
 * live page log under `withPageTransaction`, records pickup transport evidence
 * (`recordPickup`) before advancing the ack cursor (`recordAck`), and supports
 * transcript-confirmed acks (`confirmEntered`, `awaitingAck`).
 */
import {
  Context,
  type Duration,
  Effect,
  FileSystem,
  Layer,
  Option,
  Path,
  PlatformError,
  Predicate,
  Schema,
} from "effect";
import {
  FileLock,
  type FileLockError,
  type LockTimeoutError,
} from "../platform/file-lock";
import { randomHex } from "../platform/fs-ops";
import { RefusedError } from "../platform/refusals";
import { type WorkState, answerCommand } from "../records/activity";
import { writeRefusal } from "../records/admission";
import {
  type EventRecord,
  type FoldedMessage,
  requiresAgentAttention,
  unacknowledged,
} from "../records/events";
import { anchorContext, eventFacts } from "../records/facts";
import type { EventRefusedError } from "../records/findings";
import { agentInputs, answerRef } from "../records/tasks-workflows";
import {
  activeSummaries,
  spokenMessages,
  withdrawnIds as withdrawnEventIds,
} from "../records/threads";
import {
  type DuplicateEventIdError,
  type PageTransactionHandle,
  withPageTransaction,
} from "../records/transaction";
import { canonicalPath, isAbsentError } from "../storage/files";
import { pageStands, type RecordCorruptError } from "../storage/records";
import { StateHome } from "../storage/state-home";
import { Claims } from "./claims";
import { Harnesses, type HarnessInstance } from "./harnesses/index";
import type { HookPayload } from "./harnesses/types";
import { type PageWorkReading, changesSince, summaryHintForThread } from "./page-ops";
import { Presence } from "./presence";
import {
  DELIVERY,
  type DeliveryBatchRecord,
  type DeliveryRecord,
  type SessionLifecycle,
  sameSessionStamp,
} from "./schemas";
import { Sessions, isTurnClosed } from "./sessions";

// ============================================================================
// JSON block formatting & parsing
// ============================================================================

const BLOCK_OPEN = "```json\n";
const BLOCK_CLOSE = "\n```";

/** Inline JSON serialization without escaping non-ASCII (`json_block.json_value`). */
export const jsonValue = (value: unknown): string => JSON.stringify(value);

/** Fenced JSON block indented 1 space (`json_block.json_block`). */
export const jsonBlock = (value: unknown): string =>
  `${BLOCK_OPEN}${JSON.stringify(value, null, 1)}${BLOCK_CLOSE}`;

/**
 * Find the end index of a single valid JSON value starting at `start` in `text`,
 * or `-1` when incomplete/malformed.
 */
const scanJsonValueEnd = (text: string, start: number): number => {
  let i = start;
  const len = text.length;
  while (i < len && /\s/.test(text[i]!)) i += 1;
  if (i >= len) return -1;

  const ch = text[i]!;
  if (ch === "{") {
    let depth = 0;
    let inString = false;
    let escaped = false;
    for (let j = i; j < len; j += 1) {
      const c = text[j]!;
      if (inString) {
        if (escaped) escaped = false;
        else if (c === "\\") escaped = true;
        else if (c === '"') inString = false;
      } else if (c === '"') {
        inString = true;
      } else if (c === "{") {
        depth += 1;
      } else if (c === "}") {
        depth -= 1;
        if (depth === 0) return j + 1;
      }
    }
    return -1;
  }
  if (ch === "[") {
    let depth = 0;
    let inString = false;
    let escaped = false;
    for (let j = i; j < len; j += 1) {
      const c = text[j]!;
      if (inString) {
        if (escaped) escaped = false;
        else if (c === "\\") escaped = true;
        else if (c === '"') inString = false;
      } else if (c === '"') {
        inString = true;
      } else if (c === "[") {
        depth += 1;
      } else if (c === "]") {
        depth -= 1;
        if (depth === 0) return j + 1;
      }
    }
    return -1;
  }
  if (ch === '"') {
    let escaped = false;
    for (let j = i + 1; j < len; j += 1) {
      const c = text[j]!;
      if (escaped) escaped = false;
      else if (c === "\\") escaped = true;
      else if (c === '"') return j + 1;
    }
    return -1;
  }
  const closeIdx = text.indexOf(BLOCK_CLOSE, i);
  return closeIdx === -1 ? -1 : closeIdx;
};

const parseJsonSafe = (raw: string): Option.Option<unknown> => {
  try {
    return Option.some(JSON.parse(raw));
  } catch {
    return Option.none();
  }
};

/**
 * Parse a fenced JSON block that opens `text`, returning `[value, remainder]`,
 * or `undefined` if `text` does not begin with a complete JSON block.
 */
export const readJsonBlock = (text: string): readonly [unknown, string] | undefined => {
  if (!text.startsWith(BLOCK_OPEN)) return undefined;
  const end = scanJsonValueEnd(text, BLOCK_OPEN.length);
  if (end === -1) return undefined;
  if (!text.startsWith(BLOCK_CLOSE, end)) return undefined;
  const parsed = parseJsonSafe(text.slice(BLOCK_OPEN.length, end));
  if (Option.isNone(parsed)) return undefined;
  const rest = text.slice(end + BLOCK_CLOSE.length);
  return [parsed.value, rest.startsWith("\n") ? rest.slice(1) : rest] as const;
};

// ============================================================================
// Constants, Errors & Pure Presentation Helpers
// ============================================================================

const DELIVERY_ID_RE = /^[0-9a-f]{16}$/;
const DELIVERY_POINTER_RE = /<leaf-delivery id="([0-9a-f]{16})"/;

const INLINE_OPENING =
  "Leaf has new input for your turn. Read this complete delivery before answering.";

export const CUT_SHORT =
  "If your harness cut this output short, `leaf page state <page>` lists the answers " +
  "you owe, and `leaf page state <page> <message>` prints one thread whole.";

export class DeliveryRefusedError extends Schema.TaggedError<
  DeliveryRefusedError,
  { readonly brand: unique symbol }
>()("DeliveryRefusedError", {
  reason: Schema.String,
}) {
  override get message(): string {
    return this.reason;
  }
}

class PartlyReceivedError extends Schema.TaggedError<
  PartlyReceivedError,
  { readonly brand: unique symbol }
>()("PartlyReceivedError", {
  reason: Schema.String,
  batches: Schema.Array(Schema.Record(Schema.String, Schema.Unknown)),
}) {
  override get message(): string {
    return this.reason;
  }
}

export interface DeliveryBatch {
  readonly page: string;
  readonly replaced?: ReadonlyArray<string> | undefined;
  readonly on_hold?: ReadonlyArray<Readonly<Record<string, unknown>>> | undefined;
  readonly threads: ReadonlyArray<Readonly<Record<string, unknown>>>;
  readonly handling: Readonly<Record<string, string>>;
  readonly events: ReadonlyArray<Readonly<Record<string, unknown>>>;
}

export interface DeliveryPayload {
  readonly id: string;
  readonly batches: ReadonlyArray<DeliveryBatch>;
}

export interface PresentedDelivery {
  readonly id: string;
  readonly ack: "confirmed" | "required";
  readonly acknowledge: string | null;
  readonly cut_short?: string | undefined;
  readonly batches: ReadonlyArray<Readonly<Record<string, unknown>>>;
}

/** Fenced `<leaf-delivery>` pointer block (`delivery.delivery_pointer_xml`). */
export const deliveryPointerXml = (deliveryId: string): string =>
  `\`\`\`xml\n<leaf-delivery id="${deliveryId}" operation="delivery read" />\n\`\`\``;

/** Extract a delivery id from a `<leaf-delivery id="...">` block, if present. */
export const pointedDeliveryId = (text: string): string | undefined => {
  const match = DELIVERY_POINTER_RE.exec(text);
  return match !== null ? match[1] : undefined;
};

/** Build pointer-mode hook context (`delivery.pointer_context`). */
export const pointerContext = (delivery: {
  readonly id: string;
  readonly batches: ReadonlyArray<{
    readonly page: string;
    readonly events: ReadonlyArray<unknown>;
  }>;
}): string => {
  const count = delivery.batches.reduce((sum, b) => sum + b.events.length, 0);
  const pages = delivery.batches.map((b) => b.page).join(", ");
  const updates = count === 1 ? "1 update" : `${count} updates`;
  const opening =
    `Leaf has ${updates} from the user on ${pages} for your turn. Read them with ` +
    `\`leaf delivery read ${delivery.id}\` before answering.`;
  return `${opening}\n\n${deliveryPointerXml(delivery.id)}`;
};

/** Wrap a delivery payload as an agent-facing object (`delivery.presented`). */
export const presented = (
  delivery: {
    readonly id: string;
    readonly batches: ReadonlyArray<Readonly<Record<string, unknown>>>;
  },
  acknowledge: string | null = null,
  options?: { readonly printed?: boolean | undefined },
): PresentedDelivery => ({
  id: delivery.id,
  ack: acknowledge ? "required" : "confirmed",
  acknowledge,
  ...(options?.printed ? { cut_short: CUT_SHORT } : {}),
  batches: delivery.batches,
});

/** Build inline hook context (`delivery.inline_context`). */
export const inlineContext = (delivery: {
  readonly id: string;
  readonly batches: ReadonlyArray<Readonly<Record<string, unknown>>>;
}): string => `${INLINE_OPENING}\n\n${jsonBlock(presented(delivery))}`;

/** Parse an inline delivery back out of model context (`delivery.inline_delivery`). */
export const inlineDelivery = (
  context: string,
): readonly [Readonly<Record<string, unknown>>, string] | undefined => {
  const marker = `${INLINE_OPENING}\n\n`;
  const idx = context.indexOf(marker);
  if (idx === -1) return undefined;
  const parsed = readJsonBlock(context.slice(idx + marker.length));
  if (parsed === undefined) return undefined;
  const [value, rest] = parsed;
  if (!Predicate.isObject(value)) return undefined;
  return [value as Readonly<Record<string, unknown>>, rest] as const;
};

// ============================================================================
// Pure Log & Pickup Inspection Helpers
// ============================================================================

type PickupPhase = "queued" | "opened" | "failed";

/** Select admitted pickups matching optional `phase` and `inputId`. */
export const selectPickups = (
  events: ReadonlyArray<EventRecord>,
  options: {
    readonly phase: "queued" | "opened" | null;
    readonly inputId?: string | undefined;
  },
): ReadonlyArray<EventRecord> =>
  events.filter((event) => {
    if (event.kind !== "pickup") return false;
    if (options.phase !== null && event["phase"] !== options.phase) return false;
    if (options.inputId !== undefined) {
      const ids = Array.isArray(event["events"]) ? event["events"] : [];
      if (!ids.includes(options.inputId)) return false;
    }
    return true;
  });

/** Input ids handed into `(session, turn)` by opened pickups. */
const handedIntoTurn = (
  events: ReadonlyArray<EventRecord>,
  session: string,
  turn: string | null,
): ReadonlyArray<string> => {
  const out: Array<string> = [];
  for (const pickup of selectPickups(events, { phase: "opened" })) {
    if (pickup["session"] === session && (pickup["turn"] ?? null) === turn) {
      const ids = Array.isArray(pickup["events"]) ? pickup["events"] : [];
      for (const id of ids) {
        if (typeof id === "string") out.push(id);
      }
    }
  }
  return out;
};

/** Start reading for `start` events and `reply.start` objects. */
const startItemOf = (event: EventRecord): string | undefined => {
  if (event.kind === "start" && typeof event["item"] === "string") {
    return event["item"];
  }
  if (event.kind === "reply" && Predicate.isObject(event["start"])) {
    const item = (event["start"] as { item?: unknown }).item;
    if (typeof item === "string") return item;
  }
  return undefined;
};

/**
 * Whether `session` has been reminded of an item in `items` since the item last
 * moved (`delivery.reminded`).
 */
export const reminded = (
  events: ReadonlyArray<EventRecord>,
  items: ReadonlySet<string>,
  session: string | null | undefined,
): boolean => {
  let named = 0;
  let moved = 0;
  let running = false;
  for (const event of events) {
    if (event.kind === "pickup") {
      if (event["phase"] === "opened") {
        const ids = Array.isArray(event["events"]) ? event["events"] : [];
        if (ids.some((id) => typeof id === "string" && items.has(id))) {
          if (!event["reminder"]) {
            moved = event.seq;
            running = false;
          } else if (event["session"] === session) {
            named = event.seq;
          }
        }
      }
    } else if (event.kind === "task_status") {
      if (typeof event["item"] === "string" && items.has(event["item"])) {
        moved = event.seq;
        running = false;
      }
    } else if (event.kind === "handover") {
      running = false;
    } else {
      const started = startItemOf(event);
      if (started !== undefined && items.has(started) && !running) {
        moved = event.seq;
        running = true;
      }
    }
  }
  return named > moved;
};

const turnMessageKey = (event: EventRecord): string => {
  if (event.kind === "edit" && typeof event["message"] === "string") {
    return event["message"];
  }
  return event.id;
};

const withdrawnIds = (events: ReadonlyArray<EventRecord>): ReadonlySet<string> => {
  const out = new Set<string>();
  for (const event of events) {
    if (event.kind === "undo" && typeof event["undoes"] === "string") {
      out.add(event["undoes"]);
    }
  }
  return out;
};

const formatQuotedWords = (words: ReadonlyArray<string>): string =>
  words.map((said) => `“${said.trim().replace(/\s+/g, " ")}”`).join(" and ");

/**
 * Quote what the user wrote, chose, sent, or took back in standing `inputs`
 * for wake/nudge messages (`delivery.quoted_input`).
 */
export const quotedInput = (
  events: ReadonlyArray<EventRecord>,
  inputs: ReadonlyArray<EventRecord>,
): string => {
  const byId = new Map<string, EventRecord>();
  for (const event of events) byId.set(event.id, event);
  const withdrawn = withdrawnIds(events);

  const standingMap = new Map<string, string>();
  for (const event of events) {
    if (event.author !== "user") continue;
    const msgKey = turnMessageKey(event);
    if (withdrawn.has(event.id) || withdrawn.has(msgKey)) continue;
    const key =
      "answered" in event && typeof event["widget"] === "string"
        ? `widget:${event["widget"]}`
        : `msg:${msgKey}`;
    standingMap.set(key, event.id);
  }
  const standing = new Set(standingMap.values());

  const said: Array<string> = [];
  for (const event of inputs) {
    if (!standing.has(event.id)) continue;
    const targetId = typeof event["undoes"] === "string" ? event["undoes"] : event.id;
    const acted = byId.get(targetId) ?? event;
    const meaning = Predicate.isObject(acted["meaning"])
      ? (acted["meaning"] as Record<string, unknown>)
      : undefined;
    const facts = Predicate.isObject(acted["facts"])
      ? (acted["facts"] as Record<string, unknown>)
      : {};
    if ("sent" in facts) continue;

    const parts: Array<readonly [string, string]> = [];
    if (typeof event["text"] === "string" && event["text"].length > 0) {
      parts.push(["wrote", formatQuotedWords([event["text"]])]);
    } else if (meaning === undefined) {
      continue;
    } else {
      const state = Predicate.isObject(meaning["state"])
        ? (meaning["state"] as Record<string, unknown>)
        : {};
      if (state["record"] && !("answer" in meaning)) continue;

      const eventFacts = Predicate.isObject(event["facts"])
        ? (event["facts"] as Record<string, unknown>)
        : {};
      const words = Array.isArray(eventFacts["words"])
        ? eventFacts["words"].filter((w): w is string => typeof w === "string")
        : [];
      const says = Predicate.isObject(facts["says"])
        ? Object.values(facts["says"] as Record<string, unknown>).filter(
            (v): v is string => typeof v === "string",
          )
        : [];
      const actionObj = Predicate.isObject(meaning["action"])
        ? (meaning["action"] as Record<string, unknown>)
        : {};

      if (words.length > 0 && meaning["rewrite"] !== undefined) {
        parts.push(["wrote", formatQuotedWords(words)]);
      } else if (actionObj["chosen"] && says.length > 0) {
        parts.push(["chose", formatQuotedWords(says)]);
        const own = Array.isArray(facts["own_words"])
          ? facts["own_words"].filter((w): w is string => typeof w === "string")
          : [];
        if (own.length > 0) parts.push(["wrote", formatQuotedWords(own)]);
      } else {
        const act: Record<string, unknown> = {
          widget: acted["widget"],
          verb: acted["verb"],
          detail: acted["detail"],
        };
        if ("says" in facts) act["says"] = facts["says"];
        if ("picked" in facts) act["picked"] = facts["picked"];
        parts.push(["sent", JSON.stringify(act)]);
      }
    }

    for (const [verb, quoted] of parts) {
      if (quoted.length === 0) continue;
      const did = event.kind === "undo" ? "took back" : verb;
      said.push(`the user ${did} ${quoted}`);
    }
  }

  const line = said.join("; ");
  return line.length === 0 ? "" : `${line[0]!.toUpperCase()}${line.slice(1)}`;
};

/** Filter a delivery batch to events that should wake a hook/session. */
export const wakeInputs = (
  batch: ReadonlyArray<EventRecord>,
  work: WorkState,
): ReadonlyArray<EventRecord> => {
  const inputs = agentInputs(work.durable);
  return batch.filter((event) => {
    if (!requiresAgentAttention(event)) return false;
    if (
      (event.kind === "comment" || event.kind === "reply" || event.kind === "edit") &&
      !inputs.has(event.id)
    ) {
      return false;
    }
    return true;
  });
};

/** Read what stands in place of `named` events in `events` right now. */
const asTheyStand = (
  events: ReadonlyArray<EventRecord>,
  work: WorkState,
  named: ReadonlyArray<EventRecord>,
): ReadonlyArray<EventRecord> => {
  if (named.length === 0) return [];
  const byId = new Map<string, EventRecord>();
  for (const e of events) byId.set(e.id, e);
  const ids = new Set(named.map((e) => e.id));
  const withdrawn = withdrawnEventIds(events);

  const place = (event: EventRecord): string => {
    if (event.kind === "action") {
      const widget = typeof event["widget"] === "string" ? event["widget"] : "";
      const key = typeof event["key"] === "string" ? event["key"] : event.id;
      return `action:${widget}:${key}`;
    }
    return `msg:${turnMessageKey(event)}`;
  };

  const about = (event: EventRecord): ReadonlySet<string> => {
    const targetId = typeof event["undoes"] === "string" ? event["undoes"] : event.id;
    const acted = byId.get(targetId) ?? event;
    const set = new Set<string>(work.durable.memberships.get(event.id) ?? []);
    if (typeof acted["widget"] === "string") set.add(acted["widget"]);
    return set;
  };

  const standing = new Map<string, EventRecord>();
  for (const event of events) {
    const p = place(event);
    if (!withdrawn.has(event.id) && !withdrawn.has(turnMessageKey(event))) {
      standing.set(p, event);
    }
  }

  const subjects = new Set<string>();
  const places = new Set<string>();
  for (const event of named) {
    for (const s of about(event)) subjects.add(s);
    places.add(place(event));
  }

  const firstSeq = named[0]!.seq;
  for (const item of work.answers) {
    const ev = byId.get(item.input);
    if (ev !== undefined && ev.seq > firstSeq) {
      const evAbout = about(ev);
      for (const s of evAbout) {
        if (subjects.has(s)) {
          places.add(place(ev));
          break;
        }
      }
    }
  }

  const withdrawals = events.filter(
    (e) =>
      typeof e["undoes"] === "string" &&
      (ids.has(e["undoes"]) || places.has(`msg:${e["undoes"]}`)),
  );
  const out: Array<EventRecord> = [...withdrawals];
  for (const p of places) {
    const ev = standing.get(p);
    if (ev !== undefined) out.push(ev);
  }
  return out;
};

/** Events that ride alongside deliverable input without waking on their own. */
const goesAlong = (
  events: ReadonlyArray<EventRecord>,
  toldSeq: number,
): ReadonlyArray<EventRecord> => {
  const advice = events.filter(
    (e) => e.seq > toldSeq && e.kind === "render" && e["attention"] !== true,
  );
  return [...changesSince(events, toldSeq), ...advice];
};

const buildBatchThreads = (
  work: WorkState,
  batch: ReadonlyArray<EventRecord>,
  options: {
    readonly whole?: boolean | undefined;
    readonly besideLine?: boolean | undefined;
  },
): ReadonlyArray<Readonly<Record<string, unknown>>> => {
  const seen = new Set<string>();
  const digests: Array<Readonly<Record<string, unknown>>> = [];
  const allSummaries = activeSummaries(work.durable.events, work.durable.threads);
  for (const event of batch) {
    const tids = work.durable.memberships.get(event.id) ?? [];
    for (const tid of tids) {
      if (seen.has(tid)) continue;
      seen.add(tid);
      const thread = work.durable.threads.get(tid);
      if (thread === undefined) continue;
      const hint = summaryHintForThread(work, tid);
      const spoken = spokenMessages(thread);
      const summaries = allSummaries.get(tid) ?? [];
      const msgs = options.whole ? spoken : spoken.slice(-12);
      const anchor = anchorContext(thread);
      digests.push({
        id: thread.id,
        title: thread.title,
        resolved: thread.resolved,
        ...(anchor !== null ? { anchor } : {}),
        ...(summaries.length > 0 ? { summaries } : {}),
        ...(hint !== undefined ? { summary_hint: hint } : {}),
        messages: msgs.map((m) => ({
          id: m.id,
          seq: m.seq,
          author: m.author,
          kind: m.kind,
          ...(typeof m["text"] === "string" ? { text: m["text"] } : {}),
          ...(typeof m["emoji"] === "string" ? { emoji: m["emoji"] } : {}),
        })),
      });
    }
  }
  return digests;
};

const buildHandlingClauses = (
  captured: ReadonlyArray<Readonly<Record<string, unknown>>>,
  digests: ReadonlyArray<Readonly<Record<string, unknown>>>,
  onHold: ReadonlyArray<Readonly<Record<string, unknown>>>,
  commandIds: ReadonlySet<string>,
): {
  readonly handling: Readonly<Record<string, string>>;
  readonly events: ReadonlyArray<Readonly<Record<string, unknown>>>;
} => {
  const clauses: Record<string, string> = {};
  const outEvents = captured.map((ev) => {
    const refs: Array<string> = [];
    if (typeof ev["id"] === "string" && commandIds.has(ev["id"])) {
      clauses["command"] =
        "Act on each widget command, then mark its status done with `leaf task status`.";
      refs.push("command");
    }
    if ("answer" in ev) {
      clauses["answer"] =
        "Reply to each item carrying an `answer` using its `answer.ref` (`leaf thread reply <ref>` or `leaf task status`).";
      refs.push("answer");
    }
    return refs.length > 0 ? { ...ev, handling: refs } : ev;
  });
  if (digests.some((d) => "summary_hint" in d)) {
    clauses["summary"] =
      "Consider folding the suggested earlier messages with `leaf thread summarize`.";
  }
  if (onHold.length > 0) {
    clauses["on_hold"] =
      "Check whether any `on_hold` task can now resume and update its status.";
  }
  return { handling: clauses, events: outEvents };
};

// ============================================================================
// Delivery Service (`Context.Service`)
// ============================================================================

type DeliveryInfraError =
  | RecordCorruptError
  | PlatformError.PlatformError
  | FileLockError
  | LockTimeoutError;

type DeliveryWriteError =
  | DeliveryInfraError
  | EventRefusedError
  | DuplicateEventIdError
  | RefusedError;

export interface DeliveryService {
  readonly batchData: (
    pageDir: string,
    txn: PageTransactionHandle,
    batch: ReadonlyArray<EventRecord>,
    options?: {
      readonly reading?: PageWorkReading | undefined;
      readonly whole?: boolean | undefined;
      readonly besideLine?: boolean | undefined;
      readonly ownerSession?: string | null | undefined;
    },
  ) => Effect.Effect<DeliveryBatch, RecordCorruptError | PlatformError.PlatformError>;
  readonly recordDelivery: (
    batches: ReadonlyArray<DeliveryBatch>,
  ) => Effect.Effect<DeliveryPayload, RecordCorruptError | PlatformError.PlatformError>;
  readonly recordedDelivery: (
    deliveryId: string,
  ) => Effect.Effect<
    DeliveryRecord,
    RefusedError | RecordCorruptError | PlatformError.PlatformError
  >;
  readonly pointedDelivery: (
    text: string,
  ) => Effect.Effect<
    DeliveryRecord | null,
    RecordCorruptError | PlatformError.PlatformError
  >;
  readonly retireGoneDeliveries: Effect.Effect<
    number,
    RecordCorruptError | PlatformError.PlatformError
  >;
  readonly readBatch: (
    txn: PageTransactionHandle,
    named: ReadonlyArray<EventRecord>,
    options?: { readonly ownerSession?: string | null | undefined },
  ) => Effect.Effect<DeliveryBatch, RecordCorruptError | PlatformError.PlatformError>;
  readonly readDelivery: (
    deliveryId: string,
  ) => Effect.Effect<DeliveryPayload, RefusedError | DeliveryInfraError>;
  readonly recordPickup: (
    txn: PageTransactionHandle,
    events: ReadonlyArray<EventRecord>,
    options?: {
      readonly phase?: PickupPhase | undefined;
      readonly session?: string | null | undefined;
      readonly turn?: string | null | undefined;
      readonly failure?: string | undefined;
      readonly reminder?: boolean | undefined;
    },
  ) => Effect.Effect<EventRecord | null, DeliveryWriteError>;
  readonly recordAck: (
    txn: PageTransactionHandle,
    through: number,
  ) => Effect.Effect<void, DeliveryWriteError>;
  readonly receivePassed: (
    txn: PageTransactionHandle,
    passed: ReadonlySet<string>,
  ) => Effect.Effect<void, DeliveryWriteError>;
  readonly awaitingAck: (
    pageDir: string,
    events: ReadonlyArray<EventRecord>,
    cursor: number,
  ) => Effect.Effect<
    ReadonlySet<string>,
    RecordCorruptError | PlatformError.PlatformError
  >;
  readonly deliverable: (
    txn: PageTransactionHandle,
    options?: {
      readonly reading?: PageWorkReading | undefined;
      readonly received?: boolean | undefined;
    },
  ) => Effect.Effect<
    ReadonlyArray<EventRecord>,
    RecordCorruptError | PlatformError.PlatformError
  >;
  readonly enteredBatches: (
    harness: HarnessInstance,
    payload: HookPayload,
  ) => Effect.Effect<ReadonlyArray<Readonly<Record<string, unknown>>>>;
  readonly confirmEntered: (
    harness: HarnessInstance,
    payload: HookPayload,
  ) => Effect.Effect<void, DeliveryInfraError>;
  readonly receiveBatch: <A, E, R>(
    txn: PageTransactionHandle,
    batch: {
      readonly events: ReadonlyArray<{ readonly id: string; readonly seq: number }>;
    },
    sessionId: string | null,
    confirm: boolean,
    body: (events: ReadonlyArray<EventRecord>) => Effect.Effect<A, E, R>,
    options?: { readonly deadline?: Duration.Input | undefined },
  ) => Effect.Effect<A, E | DeliveryRefusedError | DeliveryWriteError, R>;
  readonly receiveOne: (
    txn: PageTransactionHandle,
    batch: DeliveryBatch | DeliveryBatchRecord,
    sessionId: string | null,
    options?: {
      readonly expected?: SessionLifecycle | null | undefined;
      readonly confirm?: boolean | undefined;
      readonly unseen?: boolean | undefined;
      readonly reads?: boolean | undefined;
      readonly deadline?: Duration.Input | undefined;
    },
  ) => Effect.Effect<
    DeliveryBatch | DeliveryBatchRecord,
    DeliveryRefusedError | DeliveryWriteError
  >;
  readonly receive: (
    payload: DeliveryRecord | DeliveryPayload,
    sessionId: string | null,
    options?: {
      readonly unseen?: boolean | undefined;
      readonly reads?: boolean | undefined;
    },
  ) => Effect.Effect<
    ReadonlyArray<DeliveryBatch | DeliveryBatchRecord>,
    PartlyReceivedError | DeliveryRefusedError | RefusedError | DeliveryInfraError
  >;
  readonly receiveHeld: (
    payload: DeliveryPayload,
    sessionId: string,
    expected: SessionLifecycle | null,
    options?: {
      readonly deadline?: Duration.Input | undefined;
      readonly confirm?: boolean | undefined;
    },
  ) => Effect.Effect<ReadonlyArray<DeliveryBatch>>;
  readonly earlierPickup: (
    txn: PageTransactionHandle,
    named: ReadonlyArray<EventRecord>,
    sessionId: string,
  ) => Effect.Effect<
    readonly [ReadonlySet<string | null>, ReadonlyArray<string>],
    RecordCorruptError | PlatformError.PlatformError
  >;
  readonly receiveDelivery: (
    payload: DeliveryRecord | DeliveryPayload,
    options?: { readonly reads?: boolean | undefined },
  ) => Effect.Effect<
    ReadonlyArray<DeliveryBatch | DeliveryBatchRecord>,
    PartlyReceivedError | DeliveryRefusedError | RefusedError | DeliveryInfraError
  >;
  readonly cmdDeliveryRead: (
    deliveryId: string,
    options?: { readonly noAck?: boolean | undefined },
  ) => Effect.Effect<
    PresentedDelivery,
    RefusedError | DeliveryRefusedError | DeliveryInfraError
  >;
  readonly cmdDeliveryAck: (
    deliveryId: string,
  ) => Effect.Effect<
    { readonly id: string; readonly ack: "confirmed" },
    RefusedError | DeliveryRefusedError | PartlyReceivedError | DeliveryInfraError
  >;
}

const isUserThreadReply = (event: EventRecord): boolean =>
  event.kind === "reply" && event.author === "user";

const isAbsentPlatformError = (err: unknown): boolean =>
  PlatformError.isPlatformError(err) && isAbsentError(err);

const batchToRecord = (
  batch: DeliveryBatch | DeliveryBatchRecord,
): Readonly<Record<string, unknown>> => ({ ...batch });

export class Delivery extends Context.Service<Delivery, DeliveryService>()(
  "leaf/server/agents/Delivery",
) {
  static readonly layer: Layer.Layer<
    Delivery,
    never,
    | FileSystem.FileSystem
    | Path.Path
    | FileLock
    | StateHome
    | Sessions
    | Harnesses
    | Claims
    | Presence
  > = Layer.effect(
    Delivery,
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem;
      const pathService = yield* Path.Path;
      const fileLock = yield* FileLock;
      const home = yield* StateHome;
      const sessions = yield* Sessions;
      const harnesses = yield* Harnesses;
      const claims = yield* Claims;
      const presence = yield* Presence;

      const withFsPath = <A, E>(
        eff: Effect.Effect<A, E, FileSystem.FileSystem | Path.Path>,
      ): Effect.Effect<A, E> =>
        eff.pipe(
          Effect.provideService(FileSystem.FileSystem, fs),
          Effect.provideService(Path.Path, pathService),
        );

      const withFsPathLock = <A, E>(
        eff: Effect.Effect<A, E, FileSystem.FileSystem | Path.Path | FileLock>,
      ): Effect.Effect<A, E> =>
        withFsPath(eff.pipe(Effect.provideService(FileLock, fileLock)));

      const batchData: DeliveryService["batchData"] = Effect.fn("Delivery.batchData")(
        function* (pageDir, txn, batch, options) {
          const canonical = yield* withFsPath(canonicalPath(pageDir));
          const reading =
            options?.reading ?? (yield* presence.readWork(canonical, txn.events));
          const work = reading.work;
          const owner =
            options?.ownerSession !== undefined
              ? options.ownerSession
              : (work.presence.claim_session ?? null);
          const factsMap = eventFacts(
            work.durable,
            batch as ReadonlyArray<FoldedMessage>,
          );
          const answersByInput = work.answerByInput;
          const captured: Array<Readonly<Record<string, unknown>>> = [];
          const commandIds = new Set<string>();

          for (const event of batch) {
            const known = factsMap.get(event.id) ?? { threads: [] };
            const entry: Record<string, unknown> = { ...event, ...known };
            delete entry["attempt"];
            delete entry["facts"];

            if (Predicate.isObject(event["meaning"])) {
              const meaning = event["meaning"] as Record<string, unknown>;
              if ("state" in meaning) {
                const { state: _state, ...rest } = meaning;
                entry["meaning"] = rest;
                if (requiresAgentAttention(event)) commandIds.add(event.id);
              }
            }

            const owed = answersByInput.get(event.id);
            if (owed !== undefined) {
              entry["answer"] = {
                ...owed,
                ref: answerRef(canonical, event.id, owner),
              };
            }

            if (isUserThreadReply(event)) {
              const threads = Array.isArray(known["threads"]) ? known["threads"] : [];
              const asked = work.durable.questions.all.filter(
                (q) => q.thread !== null && threads.includes(q.thread),
              );
              if (asked.length > 0) entry["waiting"] = asked;
            }

            captured.push(entry);
          }

          const onHold = work.durable.log.openOwnTasks
            .filter((t) => typeof t.waiting_on === "string" && t.waiting_on.length > 0)
            .map((t) => ({
              id: t.id,
              text: t.prompt.text,
              waiting_on: t.waiting_on,
            }));

          const digests = buildBatchThreads(work, batch, {
            whole: options?.whole,
            besideLine: options?.besideLine,
          });
          const handledResult = buildHandlingClauses(
            captured,
            digests,
            onHold,
            commandIds,
          );

          return {
            page: canonical,
            ...(onHold.length > 0 ? { on_hold: onHold } : {}),
            threads: digests,
            handling: handledResult.handling,
            events: handledResult.events,
          };
        },
      );

      const recordDelivery: DeliveryService["recordDelivery"] = Effect.fn(
        "Delivery.recordDelivery",
      )(function* (batches) {
        const id = randomHex(8);
        const list = [...batches];
        const named: Array<DeliveryBatchRecord> = list.map((b) => ({
          page: b.page,
          events: b.events
            .filter(
              (e): e is { readonly id: string; readonly seq: number } =>
                typeof e["id"] === "string" && typeof e["seq"] === "number",
            )
            .map((e) => ({ id: e.id, seq: e.seq })),
        }));
        yield* withFsPath(
          DELIVERY.write(home.deliveryPath(id), { id, batches: named }),
        );
        return { id, batches: list };
      });

      const recordedDelivery: DeliveryService["recordedDelivery"] = Effect.fn(
        "Delivery.recordedDelivery",
      )(function* (deliveryId) {
        if (!DELIVERY_ID_RE.test(deliveryId)) {
          return yield* new RefusedError({
            reason: `invalid delivery id ${JSON.stringify(deliveryId)}`,
          });
        }
        const record = yield* withFsPath(DELIVERY.read(home.deliveryPath(deliveryId)));
        if (record === undefined) {
          return yield* new RefusedError({
            reason:
              `unknown delivery ${JSON.stringify(deliveryId)}; ` +
              "`leaf page state <page>` lists the answers you owe",
          });
        }
        return record;
      });

      const pointedDelivery: DeliveryService["pointedDelivery"] = Effect.fn(
        "Delivery.pointedDelivery",
      )(function* (text) {
        const id = pointedDeliveryId(text);
        if (id === undefined) return null;
        const found = yield* withFsPath(DELIVERY.read(home.deliveryPath(id)));
        return found ?? null;
      });

      const retireGoneDeliveries: DeliveryService["retireGoneDeliveries"] = Effect.gen(
        function* () {
          const files = yield* withFsPath(DELIVERY.glob(home.deliveriesDir));
          let retired = 0;
          for (const file of files) {
            const record = yield* withFsPath(DELIVERY.read(file)).pipe(
              Effect.orElseSucceed(() => undefined),
            );
            if (record === undefined) continue;
            let anyStands = false;
            for (const batch of record.batches) {
              if (
                yield* pageStands(batch.page).pipe(
                  Effect.provideService(FileSystem.FileSystem, fs),
                )
              ) {
                anyStands = true;
                break;
              }
            }
            if (!anyStands) {
              yield* withFsPath(DELIVERY.remove(file));
              retired += 1;
            }
          }
          return retired;
        },
      );

      const readBatch: DeliveryService["readBatch"] = Effect.fn("Delivery.readBatch")(
        function* (txn, named, options) {
          const reading = yield* presence.readWork(txn.pageDir, txn.events);
          const merged = new Map<string, EventRecord>();
          for (const ev of goesAlong(txn.events, txn.cursor)) {
            merged.set(ev.id, ev);
          }
          for (const ev of asTheyStand(txn.events, reading.work, named)) {
            merged.set(ev.id, ev);
          }
          const replaced = named.filter((e) => !merged.has(e.id)).map((e) => e.id);
          const sorted = [...merged.values()].sort((a, b) => a.seq - b.seq);
          const data = yield* batchData(txn.pageDir, txn, sorted, {
            reading,
            ownerSession: options?.ownerSession,
          });
          return replaced.length > 0 ? { replaced, ...data } : data;
        },
      );

      const readDelivery: DeliveryService["readDelivery"] = Effect.fn(
        "Delivery.readDelivery",
      )(function* (deliveryId) {
        const record = yield* recordedDelivery(deliveryId);
        const batches: Array<DeliveryBatch> = [];
        for (const batch of record.batches) {
          const namedIds = new Set(batch.events.map((e) => e.id));
          const readOne = yield* withFsPathLock(
            withPageTransaction(batch.page, {}, (txn) =>
              Effect.gen(function* () {
                const events = txn.events.filter((e) => namedIds.has(e.id));
                if (events.length === 0) {
                  return yield* new DeliveryRefusedError({
                    reason: "its log has been replaced",
                  });
                }
                return yield* readBatch(txn, events);
              }),
            ),
          ).pipe(
            Effect.catchTag("DeliveryRefusedError", () => Effect.undefined),
            Effect.catchIf(isAbsentPlatformError, () => Effect.undefined),
          );
          if (readOne !== undefined) batches.push(readOne);
        }
        if (batches.length === 0) {
          return yield* new RefusedError({
            reason: `no page of delivery ${JSON.stringify(deliveryId)} can be read`,
          });
        }
        return { id: deliveryId, batches };
      });

      const recordPickup: DeliveryService["recordPickup"] = Effect.fn(
        "Delivery.recordPickup",
      )(function* (txn, events, options) {
        const phase = options?.phase ?? "opened";
        const resolved = yield* claims.read(txn.pageDir);
        const session =
          options?.session !== undefined
            ? options.session
            : (resolved?.claim.id ?? null);
        let turn = options?.turn ?? null;
        if (
          phase === "opened" &&
          options?.turn === undefined &&
          resolved !== null &&
          resolved.claim.id === session &&
          resolved.session !== null &&
          resolved.session.turn.kind !== "unstarted"
        ) {
          turn = resolved.session.turn.id;
        }

        const newest = new Map<string, readonly [unknown, unknown]>();
        for (const ev of txn.events) {
          if (ev.kind === "pickup") {
            const evPhase = ev["phase"];
            const ids = Array.isArray(ev["events"]) ? ev["events"] : [];
            for (const id of ids) {
              if (typeof id === "string") {
                newest.set(`${id}:${String(evPhase)}`, [ev["session"], ev["turn"]]);
              }
            }
          }
        }

        const seen = new Set<string>();
        const fresh: Array<string> = [];
        for (const ev of events) {
          if (seen.has(ev.id)) continue;
          seen.add(ev.id);
          if (!options?.reminder) {
            const prev = newest.get(`${ev.id}:${phase}`);
            if (prev !== undefined && prev[0] === session && prev[1] === turn) {
              continue;
            }
          }
          fresh.push(ev.id);
        }

        if (fresh.length === 0) return null;
        const { record } = yield* withFsPath(
          txn.appendAdmitted({
            kind: "pickup",
            author: "page",
            events: fresh,
            phase,
            session,
            turn,
            ...(options?.failure !== undefined ? { failure: options.failure } : {}),
            ...(options?.reminder ? { reminder: true } : {}),
          }),
        );
        return record;
      });

      const recordAck: DeliveryService["recordAck"] = Effect.fn("Delivery.recordAck")(
        function* (txn, through) {
          if (through <= txn.cursor) return;
          yield* withFsPath(
            txn.appendAdmitted({
              kind: "ack",
              author: "page",
              through,
            }),
          );
        },
      );

      const receivePassed: DeliveryService["receivePassed"] = Effect.fn(
        "Delivery.receivePassed",
      )(function* (txn, passed) {
        let through = txn.cursor;
        for (const event of txn.events) {
          if (passed.has(event.id)) {
            through = Math.max(through, event.seq);
          } else if (event.seq > txn.cursor && requiresAgentAttention(event)) {
            break;
          }
        }
        yield* recordAck(txn, through);
      });

      const enteredBatches: DeliveryService["enteredBatches"] = Effect.fn(
        "Delivery.enteredBatches",
      )(function* (harness, payload) {
        const contexts = yield* harnesses.enteredContext(
          harness,
          payload,
          INLINE_OPENING,
        );
        const batches: Array<Readonly<Record<string, unknown>>> = [];
        for (const ctx of contexts) {
          const parsed = inlineDelivery(ctx);
          if (parsed === undefined) continue;
          const [deliveryObj] = parsed;
          const rawBatches = deliveryObj["batches"];
          if (!Array.isArray(rawBatches)) continue;
          for (const b of rawBatches) {
            if (Predicate.isObject(b)) {
              batches.push(b as Readonly<Record<string, unknown>>);
            }
          }
        }
        return batches;
      });

      const awaitingAck: DeliveryService["awaitingAck"] = Effect.fn(
        "Delivery.awaitingAck",
      )(function* (pageDir, events, cursor) {
        const canonical = yield* withFsPath(canonicalPath(pageDir));
        const holder = yield* claims.holder(canonical);
        if (holder === null) return new Set<string>();

        const seqs = new Map<string, number>();
        for (const e of events) seqs.set(e.id, e.seq);

        const handed = new Set<string>();
        for (const pickup of selectPickups(events, { phase: "opened" })) {
          if (pickup["session"] !== holder.claim.id) continue;
          const ids = Array.isArray(pickup["events"]) ? pickup["events"] : [];
          for (const id of ids) {
            if (typeof id === "string" && (seqs.get(id) ?? 0) > cursor) {
              handed.add(id);
            }
          }
        }
        if (handed.size === 0) return new Set<string>();

        const harness = harnesses.fromClaim(holder.claim, holder.session);
        const spec = harness !== null ? harnesses.specFor(harness.name) : undefined;
        if (!isTurnClosed(holder.session)) {
          const [, turn] = yield* presence.claimantReading(canonical, events);
          const adapted = spec?.adapter === true;
          if (adapted ? turn.running : turn.ended === null) {
            const turnId =
              holder.session !== null && holder.session.turn.kind !== "unstarted"
                ? holder.session.turn.id
                : null;
            const inTurn = new Set(handedIntoTurn(events, holder.claim.id, turnId));
            return new Set([...handed].filter((id) => inTurn.has(id)));
          }
        }

        if (
          harness === null ||
          spec === undefined ||
          spec.adapter ||
          spec.deliveryAck !== "transcript"
        ) {
          return new Set<string>();
        }
        const transcriptPath = yield* harnesses.transcriptPath(harness);
        const shown = yield* enteredBatches(harness, {
          ...(transcriptPath !== undefined ? { transcript_path: transcriptPath } : {}),
        });
        const confirmed = new Set<string>();
        for (const b of shown) {
          if (b["page"] !== canonical) continue;
          const bEvents = Array.isArray(b["events"]) ? b["events"] : [];
          for (const ev of bEvents) {
            if (Predicate.isObject(ev) && typeof ev["id"] === "string") {
              if (handed.has(ev["id"])) confirmed.add(ev["id"]);
            }
          }
        }
        return confirmed;
      });

      const deliverable: DeliveryService["deliverable"] = Effect.fn(
        "Delivery.deliverable",
      )(function* (txn, options) {
        const received = options?.received ?? true;
        const cursor = txn.cursor;
        let pending = unacknowledged(txn.events, cursor);
        const held =
          pending.length > 0
            ? yield* awaitingAck(txn.pageDir, txn.events, cursor)
            : new Set<string>();
        if (held.size > 0) {
          pending = pending.filter((e) => !held.has(e.id));
        }

        let reading = options?.reading;
        let owed: Array<EventRecord> = [];
        if (received) {
          reading = reading ?? (yield* presence.readWork(txn.pageDir, txn.events));
          const passed = new Set<string>();
          for (const item of reading.work.answers) {
            if (item.seq <= cursor && item.answer.ref === undefined) {
              passed.add(item.input);
            }
          }
          if (passed.size > 0) {
            owed = txn.events.filter((e) => passed.has(e.id));
          }
        }

        if (pending.length === 0 && owed.length === 0) return [];
        const refusal = yield* withFsPath(writeRefusal(txn.pageDir)).pipe(
          Effect.catchTag("RefusedError", () => Effect.succeed(null)),
        );
        if (refusal !== null) return [];

        let told = cursor;
        for (const e of txn.events) {
          if (held.has(e.id) && e.seq > told) told = e.seq;
        }
        const along = reading !== undefined ? goesAlong(txn.events, told) : [];
        const merged = new Map<string, EventRecord>();
        for (const ev of [...along, ...owed, ...pending]) {
          merged.set(ev.id, ev);
        }
        return [...merged.values()].sort((a, b) => a.seq - b.seq);
      });

      const confirmEntered: DeliveryService["confirmEntered"] = Effect.fn(
        "Delivery.confirmEntered",
      )(function* (harness, payload) {
        const shown = yield* enteredBatches(harness, payload);
        if (shown.length === 0) return;

        const held = yield* claims.list(harness.session);
        for (const resolved of held) {
          const canonical = yield* withFsPath(canonicalPath(resolved.claim.page));
          const entered = new Set<string>();
          for (const b of shown) {
            if (b["page"] !== canonical) continue;
            const bEvents = Array.isArray(b["events"]) ? b["events"] : [];
            for (const ev of bEvents) {
              if (Predicate.isObject(ev) && typeof ev["id"] === "string") {
                entered.add(ev["id"]);
              }
            }
          }
          if (entered.size === 0) continue;

          yield* withFsPathLock(
            withPageTransaction(canonical, {}, (txn) =>
              fileLock.withLock(home.sessionLockPath(harness.session), () =>
                Effect.gen(function* () {
                  const current = yield* claims.read(canonical);
                  if (current === null) return;
                  if (!(yield* claims.namesSession(current.claim, harness.session))) {
                    return;
                  }
                  const handed = new Set<string>();
                  for (const pickup of selectPickups(txn.events, { phase: "opened" })) {
                    if (pickup["session"] !== harness.session) continue;
                    const ids = Array.isArray(pickup["events"]) ? pickup["events"] : [];
                    for (const id of ids) {
                      if (typeof id === "string") handed.add(id);
                    }
                  }
                  const unhanded = txn.events.filter(
                    (e) => e.seq > txn.cursor && entered.has(e.id) && !handed.has(e.id),
                  );
                  if (unhanded.length > 0) {
                    yield* recordPickup(txn, unhanded, { session: harness.session });
                  }
                  yield* receivePassed(txn, entered);
                }),
              ),
            ),
          ).pipe(
            Effect.catchTags({
              RefusedError: () => Effect.void,
              EventRefusedError: () => Effect.void,
              DuplicateEventIdError: () => Effect.void,
            }),
            Effect.catchIf(isAbsentPlatformError, () => Effect.void),
          );
        }
      });

      const receiveBatch: DeliveryService["receiveBatch"] = (
        txn,
        batch,
        sessionId,
        confirm,
        body,
        options,
      ) => {
        const inner = Effect.gen(function* () {
          const allowed = yield* claims.mayReceive(txn.pageDir, sessionId);
          if (!allowed) {
            return yield* new DeliveryRefusedError({
              reason:
                `delivery no longer owns its page: ${txn.pageDir}; another session ` +
                `or Leaf version holds it, and \`leaf page claim ${txn.pageDir}\` in ` +
                "an agent session takes it over",
            });
          }
          const refusal = yield* withFsPath(writeRefusal(txn.pageDir)).pipe(
            Effect.catchTag("RefusedError", () => Effect.succeed(null)),
          );
          if (refusal !== null) {
            return yield* new DeliveryRefusedError({ reason: refusal.text });
          }

          const expected = new Map<number, string>();
          for (const ev of batch.events) expected.set(ev.seq, ev.id);
          const delivered = new Map<number, EventRecord>();
          for (const ev of txn.events) delivered.set(ev.seq, ev);

          if (expected.size === 0) {
            return yield* new DeliveryRefusedError({
              reason: `delivery no longer matches its page log: ${txn.pageDir}`,
            });
          }
          const matched: Array<EventRecord> = [];
          let maxSeq = 0;
          for (const [seq, id] of expected) {
            const actual = delivered.get(seq);
            if (actual === undefined || actual.id !== id) {
              return yield* new DeliveryRefusedError({
                reason: `delivery no longer matches its page log: ${txn.pageDir}`,
              });
            }
            matched.push(actual);
            if (seq > maxSeq) maxSeq = seq;
          }

          const result = yield* body(matched);
          if (confirm) {
            yield* recordAck(txn, maxSeq);
          }
          return result;
        });

        return sessionId !== null
          ? fileLock.withLock(home.sessionLockPath(sessionId), () => inner, {
              deadline: options?.deadline,
            })
          : inner;
      };

      const receiveOne: DeliveryService["receiveOne"] = Effect.fn(
        "Delivery.receiveOne",
      )(function* (txn, batch, sessionId, options) {
        const confirm = options?.confirm ?? true;
        const unseen = options?.unseen ?? false;
        const reads = options?.reads ?? false;
        const batchRefs: Array<{ readonly id: string; readonly seq: number }> = [];
        for (const ev of batch.events) {
          const rec = ev as Readonly<Record<string, unknown>>;
          if (typeof rec["id"] === "string" && typeof rec["seq"] === "number") {
            batchRefs.push({ id: rec["id"], seq: rec["seq"] });
          }
        }

        const [resultBatch, passedIds] = yield* receiveBatch(
          txn,
          { events: batchRefs },
          sessionId,
          confirm,
          (matchedEvents) =>
            Effect.gen(function* () {
              let outBatch: DeliveryBatch | DeliveryBatchRecord = batch;
              let eventsToPickup: ReadonlyArray<EventRecord> = matchedEvents;
              if (reads) {
                const liveBatch = yield* readBatch(txn, matchedEvents, {
                  ownerSession: sessionId,
                });
                outBatch = liveBatch;
                const readIds = new Set(
                  liveBatch.events
                    .map((e) => e["id"])
                    .filter((id): id is string => typeof id === "string"),
                );
                const extra = txn.events.filter((e) => readIds.has(e.id));
                eventsToPickup = [...matchedEvents, ...extra];
              }

              let turn: string | null = null;
              if (sessionId !== null) {
                const observed = yield* sessions.readLifecycle(sessionId);
                if (observed === null) {
                  return yield* new DeliveryRefusedError({
                    reason: "the receiving session has ended",
                  });
                }
                if (isTurnClosed(observed) && !unseen) {
                  return yield* new DeliveryRefusedError({
                    reason: "the receiving provider turn has ended",
                  });
                }
                if (
                  options?.expected !== undefined &&
                  options.expected !== null &&
                  !sameSessionStamp(observed, options.expected)
                ) {
                  return yield* new DeliveryRefusedError({
                    reason: "the receiving turn has been replaced",
                  });
                }
                turn = observed.turn.kind !== "unstarted" ? observed.turn.id : null;
              }
              yield* recordPickup(txn, eventsToPickup, {
                session: sessionId,
                turn,
              });
              const ids = new Set(eventsToPickup.map((e) => e.id));
              return [outBatch, ids] as const;
            }),
          { deadline: options?.deadline },
        );

        if (reads) {
          yield* receivePassed(txn, passedIds);
        }
        return resultBatch;
      });

      const earlierPickup: DeliveryService["earlierPickup"] = Effect.fn(
        "Delivery.earlierPickup",
      )(function* (txn, named, sessionId) {
        const lifecycle = yield* sessions.readLifecycle(sessionId);
        if (lifecycle === null) return [new Set<string | null>(), []] as const;
        const currentTurn =
          lifecycle.turn.kind !== "unstarted" ? lifecycle.turn.id : null;
        const inputs = new Set(named.filter(requiresAgentAttention).map((e) => e.id));
        const turns = new Set<string | null>();
        for (const pickup of selectPickups(txn.events, { phase: "opened" })) {
          if (pickup["session"] !== sessionId) continue;
          const pTurn = typeof pickup["turn"] === "string" ? pickup["turn"] : null;
          if (pTurn === currentTurn) continue;
          const ids = Array.isArray(pickup["events"]) ? pickup["events"] : [];
          if (ids.some((id) => typeof id === "string" && inputs.has(id))) {
            turns.add(pTurn);
          }
        }
        if (turns.size === 0) return [turns, []] as const;
        const { work } = yield* presence.readWork(txn.pageDir, txn.events);
        const standingIds = new Set(
          asTheyStand(txn.events, work, named).map((e) => e.id),
        );
        const commands = work.answers
          .filter((a) => standingIds.has(a.input))
          .map((a) => answerCommand(a.answer, txn.pageDir));
        return [turns, commands] as const;
      });

      const receive: DeliveryService["receive"] = Effect.fn("Delivery.receive")(
        function* (payload, sessionId, options) {
          const batches: Array<DeliveryBatch | DeliveryBatchRecord> = [];
          const refusals: Array<string> = [];

          for (const batch of payload.batches) {
            const outcome = yield* withFsPathLock(
              withPageTransaction(batch.page, {}, (txn) =>
                receiveOne(txn, batch, sessionId, {
                  unseen: options?.unseen,
                  reads: options?.reads,
                }),
              ),
            ).pipe(
              Effect.map((ok) => ({ ok: true as const, value: ok })),
              Effect.catchTags({
                DeliveryRefusedError: (e) =>
                  Effect.succeed({ ok: false as const, error: e.reason }),
                RefusedError: (e) =>
                  Effect.succeed({ ok: false as const, error: e.reason }),
                EventRefusedError: (e) =>
                  Effect.succeed({ ok: false as const, error: e.message }),
                DuplicateEventIdError: (e) =>
                  Effect.succeed({ ok: false as const, error: e.message }),
              }),
              Effect.catchIf(isAbsentPlatformError, (e) =>
                Effect.succeed({ ok: false as const, error: String(e) }),
              ),
            );
            if (outcome.ok) {
              batches.push(outcome.value);
            } else {
              refusals.push(outcome.error);
            }
          }

          if (refusals.length > 0) {
            if (batches.length > 0) {
              return yield* new PartlyReceivedError({
                reason: refusals[0]!,
                batches: batches.map(batchToRecord),
              });
            }
            return yield* new DeliveryRefusedError({ reason: refusals[0]! });
          }
          return batches;
        },
      );

      const receiveHeld: DeliveryService["receiveHeld"] = Effect.fn(
        "Delivery.receiveHeld",
      )(function* (payload, sessionId, expected, options) {
        const recorded: Array<DeliveryBatch> = [];
        for (const batch of payload.batches) {
          const ok = yield* withFsPathLock(
            withPageTransaction(batch.page, { deadline: options?.deadline }, (txn) =>
              receiveOne(txn, batch, sessionId, {
                expected,
                confirm: options?.confirm ?? true,
                deadline: options?.deadline,
              }),
            ),
          ).pipe(
            Effect.as(true),
            Effect.orElseSucceed(() => false),
          );
          if (ok) recorded.push(batch);
        }
        return recorded;
      });

      const receiveDelivery: DeliveryService["receiveDelivery"] = Effect.fn(
        "Delivery.receiveDelivery",
      )(function* (payload, options) {
        const harness = yield* harnesses.fromEnv;
        if (harness !== null) {
          yield* harnesses.reconcileTurn(harness, {}, null);
          yield* sessions.openTurn(harness.session);
          const silent = yield* harnesses.hooksSilent(harness);
          return yield* receive(payload, harness.session, {
            unseen: silent,
            reads: options?.reads,
          });
        }
        return yield* receive(payload, null, { reads: options?.reads });
      });

      const cmdDeliveryRead: DeliveryService["cmdDeliveryRead"] = Effect.fn(
        "Delivery.cmdDeliveryRead",
      )(function* (deliveryId, options) {
        if (options?.noAck) {
          const data = yield* readDelivery(deliveryId);
          return presented(
            {
              id: data.id,
              batches: data.batches.map((b) => ({
                page: b.page,
                ...(b.replaced !== undefined ? { replaced: b.replaced } : {}),
                ...(b.on_hold !== undefined ? { on_hold: b.on_hold } : {}),
                threads: b.threads,
                handling: b.handling,
                events: b.events,
              })),
            },
            `Acknowledge this delivery with \`leaf delivery ack ${deliveryId}\` before handling its input.`,
            { printed: true },
          );
        }

        const record = yield* recordedDelivery(deliveryId);
        const batches = yield* receiveDelivery(record, { reads: true }).pipe(
          Effect.map((list) => list.map(batchToRecord)),
          Effect.catchTag("PartlyReceivedError", (err) => Effect.succeed(err.batches)),
        );
        return presented({ id: deliveryId, batches }, null, { printed: true });
      });

      const cmdDeliveryAck: DeliveryService["cmdDeliveryAck"] = Effect.fn(
        "Delivery.cmdDeliveryAck",
      )(function* (deliveryId) {
        const record = yield* recordedDelivery(deliveryId);
        yield* receiveDelivery(record);
        return { id: deliveryId, ack: "confirmed" as const };
      });

      return Delivery.of({
        batchData,
        recordDelivery,
        recordedDelivery,
        pointedDelivery,
        retireGoneDeliveries,
        readBatch,
        readDelivery,
        recordPickup,
        recordAck,
        receivePassed,
        awaitingAck,
        deliverable,
        enteredBatches,
        confirmEntered,
        receiveBatch,
        receiveOne,
        receive,
        receiveHeld,
        earlierPickup,
        receiveDelivery,
        cmdDeliveryRead,
        cmdDeliveryAck,
      });
    }),
  );
}
