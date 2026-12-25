/**
 * Handing the agent the user's updates, reading them again, and acks for every
 * harness.
 *
 * A delivery records `(id, batches[{ page, events[{ id, seq }] }])` under
 * `deliveries/<id>@83.json` (`DELIVERY`). Reading or acknowledging loads the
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
  type PlatformError,
  Predicate,
  Schema,
} from "effect";
import { actingOn, noteFindings } from "../platform/command-result";
import {
  FileLock,
  type FileLockError,
  type LockTimeoutError,
} from "../platform/file-lock";
import { randomHex } from "../platform/util";
import { Leases } from "../platform/leases";
import { RefusedError } from "../platform/refusals";
import { type WorkState, answerCommand } from "../records/activity";
import { writeRefusal } from "../records/admission";
import {
  type EventRecord,
  type FoldedMessage,
  type PageLog,
  requiresAgentAttention,
  unacknowledged,
} from "../records/events";
import {
  actionSummary,
  anchorContext,
  eventFacts,
  ownWords,
  rewrite,
} from "../records/facts";
import type { EventRefusedError } from "../records/findings";
import type { ThreadMarkupReading } from "../records/projection";
import {
  type QuestionRecord,
  answeredInWords,
  threadTopics,
} from "../records/questions";
import { answered, isOpen } from "../records/standing";
import { agentInputs, answerRef } from "../records/tasks-workflows";
import {
  ACTION_FIELDS,
  type ActiveSummary,
  type FoldedThread,
  activeSummaries,
  coordinateKey,
  eventCoordinate,
  progressCompletions,
  settle,
  spokenMessages,
  turnMessage,
  withdrawnIds,
} from "../records/threads";
import {
  type DuplicateEventIdError,
  type PageTransactionHandle,
  withPageTransaction,
} from "../records/transaction";
import { elementDeclaration, eventSpec } from "../source/registry";
import type { RevisionCache } from "../source/revisions";
import { canonicalPath, isAbsentError } from "../storage/files";
import { pageStands, type RecordCorruptError } from "../storage/records";
import { StateHome } from "../storage/state-home";
import { Claims } from "./claims";
import { Harnesses, type HarnessInstance } from "./harnesses/index";
import type { HookPayload } from "./harnesses/types";
import {
  type PageWorkReading,
  actionsInForce,
  agentFindings,
  changesSince,
  eventClauses,
} from "./page-ops";
import { Presence } from "./presence";
import {
  DELIVERY,
  type DeliveryBatchRecord,
  type DeliveryRecord,
  type SessionLifecycle,
  sameSessionStamp,
} from "./schemas";
import { Sessions, isTurnClosed, turnIdOf } from "./sessions";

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
 * JSON strings escape newlines as `\n`, so `indexOf("\n```")` locates the exact
 * closing fence.
 */
export const readJsonBlock = (text: string): readonly [unknown, string] | undefined => {
  if (!text.startsWith(BLOCK_OPEN)) return undefined;
  const closeIdx = text.indexOf(BLOCK_CLOSE, BLOCK_OPEN.length);
  if (closeIdx === -1) return undefined;
  const parsed = parseJsonSafe(text.slice(BLOCK_OPEN.length, closeIdx));
  if (Option.isNone(parsed)) return undefined;
  const rest = text.slice(closeIdx + BLOCK_CLOSE.length);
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

const formatQuotedWords = (words: ReadonlyArray<string>): string =>
  words.map((said) => `“${said.trim().replace(/\s+/g, " ")}”`).join(" and ");

/**
 * Quote what the user wrote, chose, sent, or took back in standing `inputs`
 * for wake/nudge messages (`delivery.quoted_input`), using canonical
 * `actionSummary`, `rewrite`, and `ownWords` from `server/records/facts.ts`.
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
    const msgKey = turnMessage(event);
    if (withdrawn.has(event.id) || withdrawn.has(msgKey)) continue;
    const key =
      event.answered !== undefined && typeof event["widget"] === "string"
        ? `widget:${event["widget"]}`
        : `msg:${msgKey}`;
    standingMap.set(key, event.id);
  }
  const standing = new Set(standingMap.values());

  const said: Array<string> = [];
  for (const event of inputs) {
    if (!standing.has(event.id)) continue;
    const acted = event.kind === "undo" ? (byId.get(event.undoes) ?? event) : event;
    const facts = Predicate.isObject(acted["facts"])
      ? (acted["facts"] as Record<string, unknown>)
      : {};
    if ("sent" in facts) continue;

    const parts: Array<readonly [string, string]> = [];
    if (typeof event["text"] === "string" && event["text"].length > 0) {
      parts.push(["wrote", formatQuotedWords([event["text"]])]);
    } else if (acted.kind !== "action") {
      continue;
    } else {
      const stateRecord = acted.meaning.state?.record;
      if (
        stateRecord !== null &&
        stateRecord !== undefined &&
        acted.meaning.answer === undefined
      ) {
        continue;
      }
      if (rewrite(acted) !== null) {
        const words = Array.isArray(event.facts?.words) ? event.facts.words : [];
        parts.push(["wrote", formatQuotedWords(words)]);
      } else {
        const summary = actionSummary(acted);
        if ("chosen" in summary && summary.chosen.length > 0) {
          const says = acted.facts?.says
            ? Object.values(acted.facts.says)
            : summary.chosen;
          if (says.length > 0) parts.push(["chose", formatQuotedWords(says)]);
          const own = ownWords(acted);
          if (own.length > 0) parts.push(["wrote", formatQuotedWords(own)]);
        } else {
          const act: Record<string, unknown> = {
            widget: acted.widget,
            verb: acted.verb,
            detail: acted.detail,
          };
          if (acted.facts?.says !== undefined) act["says"] = acted.facts.says;
          if (acted.facts?.picked !== undefined) act["picked"] = acted.facts.picked;
          parts.push(["sent", JSON.stringify(act)]);
        }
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

/**
 * Read what stands in place of `named` events in `events` right now
 * (`delivery.as_they_stand`), keyed by `eventCoordinate` / `InForce` for
 * actions and `turnMessage` for thread messages.
 */
const asTheyStand = (
  events: ReadonlyArray<EventRecord>,
  work: WorkState,
  named: ReadonlyArray<EventRecord>,
): ReadonlyArray<EventRecord> => {
  if (named.length === 0) return [];
  const byId = new Map<string, EventRecord>();
  for (const e of events) byId.set(e.id, e);
  const ids = new Set(named.map((e) => e.id));
  const withdrawn = withdrawnIds(events);

  const place = (event: EventRecord): string =>
    event.kind === "action"
      ? `action:${coordinateKey(eventCoordinate(event))}`
      : `msg:${turnMessage(event)}`;

  const about = (event: EventRecord): ReadonlySet<string> => {
    const acted = event.kind === "undo" ? (byId.get(event.undoes) ?? event) : event;
    const set = new Set<string>(work.durable.memberships.get(event.id) ?? []);
    if (acted.kind === "action" || acted.kind === "report") set.add(acted.widget);
    return set;
  };

  const { actions, unsent } = actionsInForce(events, work.durable.within);
  const standing = new Map<string, EventRecord>();
  for (const [coord, action] of actions) {
    if (!unsent.has(action.widget) || ids.has(action.id)) {
      standing.set(`action:${coord}`, action);
    }
  }
  for (const event of events) {
    if (event.kind === "action") continue;
    const msgKey = turnMessage(event);
    if (!withdrawn.has(event.id) && !withdrawn.has(msgKey)) {
      standing.set(`msg:${msgKey}`, event);
    }
  }

  const subjects = new Set<string>();
  const places = new Set<string>();
  for (const event of named) {
    for (const s of about(event)) subjects.add(s);
    places.add(place(event));
  }

  const firstSeq = named[0]!.seq;
  const owing = new Set(work.answers.map((item) => item.task));
  for (const wf of work.workflows) {
    if (wf.task === null || !owing.has(wf.task)) continue;
    const ev = byId.get(wf.input);
    if (ev !== undefined && ev.seq > firstSeq) {
      for (const s of about(ev)) {
        if (subjects.has(s)) {
          places.add(place(ev));
          break;
        }
      }
    }
  }

  const withdrawals = events.filter(
    (e) => e.kind === "undo" && (ids.has(e.undoes) || places.has(`msg:${e.undoes}`)),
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
  work: WorkState,
  toldSeq: number,
): ReadonlyArray<EventRecord> => {
  const advice = events.filter(
    (e) => e.seq > toldSeq && e.kind === "render" && e.attention !== true,
  );
  return [...changesSince(events, work, toldSeq), ...advice];
};

// ============================================================================
// Thread digests (`thread_context.batch_threads`) & question cross-references
// ============================================================================

const SHOWN_MESSAGES = 8;

const MESSAGE_FIELDS = [
  "id",
  "seq",
  "ts",
  "author",
  "agent",
  "text",
  "anchor",
  "ephemeral",
  "emoji",
  "drawing",
  "suggestion",
  "viewing",
  "edited",
  "withdrawn",
] as const;

const endsKept = <T extends Readonly<Record<string, unknown>>>(
  items: ReadonlyArray<T>,
  pin: ReadonlySet<string> = new Set(),
): Array<T> => {
  if (items.length <= SHOWN_MESSAGES) return [...items];
  const keep = new Set<number>([0]);
  for (let i = items.length - SHOWN_MESSAGES + 1; i < items.length; i += 1) {
    keep.add(i);
  }
  for (let i = 0; i < items.length; i += 1) {
    const id = items[i]!["id"];
    if (typeof id === "string" && pin.has(id)) keep.add(i);
  }
  return [...keep].sort((a, b) => a - b).map((i) => items[i]!);
};

const pickMessageFields = (
  message: FoldedMessage,
): Readonly<Record<string, unknown>> => {
  const out: Record<string, unknown> = {};
  const raw = message as Readonly<Record<string, unknown>>;
  for (const key of MESSAGE_FIELDS) {
    if (key in raw && raw[key] !== undefined) out[key] = raw[key];
  }
  return out;
};

export const summaryHint = (
  thread: FoldedThread,
  summaries: ReadonlyArray<ActiveSummary>,
): { readonly from: string; readonly through: string } | undefined => {
  const owner = new Map<string, string>();
  for (const s of summaries) {
    for (const mid of s.covers) owner.set(mid, s.id);
  }
  const turns = spokenMessages(thread).filter((m) => !m.ephemeral);
  const head = turns.slice(0, Math.max(0, turns.length - 2));
  let adjacent: string | undefined;
  let i = 0;
  while (i < head.length) {
    const fold = owner.get(head[i]!.id);
    const run: Array<FoldedMessage> = [];
    while (i < head.length && owner.get(head[i]!.id) === fold) {
      run.push(head[i]!);
      i += 1;
    }
    if (fold !== undefined) {
      adjacent = run[0]!.id;
    } else {
      const chars = run.reduce(
        (sum, m) => sum + (typeof m.text === "string" ? m.text.length : 0),
        0,
      );
      if (run.length >= 4 || (run.length >= 2 && chars >= 2000)) {
        return { from: adjacent ?? run[0]!.id, through: run[run.length - 1]!.id };
      }
    }
  }
  return undefined;
};

/** Waiting turns in `thread` up to `through` whose oldest has no later agent turn (`events.unlined`). */
const unlinedInThread = (
  thread: FoldedThread,
  through?: number,
): ReadonlyArray<EventRecord> => {
  const waiting = settle(thread).waiting.filter(
    (t) => through === undefined || t.seq <= through,
  );
  if (waiting.length === 0) return [];
  const oldestSeq = waiting[0]!.seq;
  const agentSpoke = thread.turns.some(
    (t) =>
      t.author === "agent" &&
      t.seq > oldestSeq &&
      (through === undefined || t.seq <= through),
  );
  return agentSpoke ? [] : waiting;
};

const settledByMessage = (
  records: ReadonlyArray<QuestionRecord>,
): Map<string, Array<{ readonly id: string; readonly text: string | null }>> => {
  const out = new Map<
    string,
    Array<{ readonly id: string; readonly text: string | null }>
  >();
  for (const record of records) {
    if (answeredInWords(record) && answered(record) && record.answer?.event) {
      const msgId = record.answer.event.id;
      const list = out.get(msgId) ?? [];
      list.push({ id: record.id, text: record.prompt.text });
      out.set(msgId, list);
    }
  }
  return out;
};

const waitingAboutWidget = (
  records: ReadonlyArray<QuestionRecord>,
  threads: ReadonlyMap<string, FoldedThread>,
  within: ReadonlyMap<string, ReadonlyArray<string>>,
): ((
  widget: string,
) => ReadonlyArray<{ readonly id: string; readonly text: string | null }>) => {
  const pageQuestions = records.filter(
    (r) => r.thread === null && r.source.kind === "widget",
  );
  const asked = records.filter(
    (r) => r.thread !== null && r.next_actor === "user" && answeredInWords(r),
  );
  const threadSubset = new Map<string, FoldedThread>();
  for (const r of asked) {
    const t = threads.get(r.thread!);
    if (t !== undefined) threadSubset.set(r.thread!, t);
  }
  const topics = threadTopics(threadSubset, pageQuestions, within);
  const byWidget = new Map<
    string,
    Array<{ readonly id: string; readonly text: string | null }>
  >();
  for (const record of asked) {
    const widgetIds = new Set(
      (topics.get(record.thread!) ?? []).map((about) => about.source.id),
    );
    for (const widget of widgetIds) {
      const list = byWidget.get(widget) ?? [];
      list.push({ id: record.id, text: record.prompt.text });
      byWidget.set(widget, list);
    }
  }
  return (widget) => [...(byWidget.get(widget) ?? [])];
};

const waitingInThread = (
  records: ReadonlyArray<QuestionRecord>,
  threads: ReadonlyMap<string, FoldedThread>,
): ((
  thread: string,
  beforeSeq: number,
) => ReadonlyArray<{ readonly id: string; readonly text: string | null }>) => {
  const asked = new Map<
    string,
    Array<readonly [number, { readonly id: string; readonly text: string | null }]>
  >();
  const messagesByThread = new Map<string, Map<string, FoldedMessage>>();
  for (const record of records) {
    if (record.source.kind !== "widget" || !isOpen(record)) continue;
    if (
      record.thread === null ||
      record.next_actor === null ||
      record.message === null
    ) {
      continue;
    }
    const threadObj = threads.get(record.thread);
    if (threadObj === undefined) continue;
    let msgs = messagesByThread.get(record.thread);
    if (msgs === undefined) {
      msgs = new Map(threadObj.msgs.map((m) => [m.id, m]));
      messagesByThread.set(record.thread, msgs);
    }
    const message = msgs.get(record.message);
    if (message === undefined) continue;
    const list = asked.get(record.thread) ?? [];
    list.push([
      message.seq,
      {
        id: record.id,
        text:
          record.prompt.text ||
          (typeof message.text === "string" ? message.text : null),
      },
    ]);
    asked.set(record.thread, list);
  }
  return (thread, beforeSeq) =>
    (asked.get(thread) ?? []).filter(([seq]) => seq < beforeSeq).map(([, q]) => q);
};

const buildBatchThreads = (
  events: ReadonlyArray<EventRecord>,
  captured: ReadonlyArray<Readonly<Record<string, unknown>>>,
  threads: ReadonlyMap<string, FoldedThread>,
  markup: ThreadMarkupReading,
  options: {
    readonly whole?: boolean | undefined;
    readonly besideLine?: boolean | undefined;
  },
): ReadonlyArray<Readonly<Record<string, unknown>>> => {
  const structure = markup.structure;
  const widgets = markup.threadByWidget;
  const named = new Set<string>();
  const actedIn = new Map<string, Set<string>>();
  const deliveredSeqs = new Set<number>();

  for (const event of captured) {
    if (typeof event["seq"] === "number") deliveredSeqs.add(event["seq"]);
    const tids = Array.isArray(event["threads"])
      ? (event["threads"] as ReadonlyArray<string>)
      : [];
    for (const tid of tids) named.add(tid);
    if (event["kind"] === "action" && typeof event["widget"] === "string") {
      const tid = widgets.get(event["widget"]);
      if (tid !== undefined) {
        const set = actedIn.get(tid) ?? new Set<string>();
        set.add(event["widget"]);
        actedIn.set(tid, set);
      }
    }
  }

  const actionsByThread = new Map<string, Array<Readonly<Record<string, unknown>>>>();
  for (const event of events) {
    if (
      event.kind === "action" &&
      !structure.withdrawn.has(event.id) &&
      !deliveredSeqs.has(event.seq)
    ) {
      const tid = widgets.get(event.widget);
      if (tid !== undefined) {
        const raw = event as Readonly<Record<string, unknown>>;
        const entry: Record<string, unknown> = {};
        for (const field of ACTION_FIELDS) {
          if (field in raw) entry[field] = raw[field];
        }
        const list = actionsByThread.get(tid) ?? [];
        list.push(entry);
        actionsByThread.set(tid, list);
      }
    }
  }

  const summariesFor = activeSummaries(events, threads);
  const whole = options.whole ?? false;
  const besideLine = options.besideLine ?? false;
  const carried: Array<Readonly<Record<string, unknown>>> = [];

  for (const tid of named) {
    const thread = threads.get(tid);
    if (thread === undefined) continue;
    let summaries = summariesFor.get(tid) ?? [];
    const prior = thread.msgs.filter((m) => !deliveredSeqs.has(m.seq));
    const inThread = captured.filter(
      (ev) => Array.isArray(ev["threads"]) && ev["threads"].includes(tid),
    );
    const resolveOnly =
      !whole && inThread.length > 0 && inThread.every((ev) => ev["kind"] === "resolve");

    const allActions = actionsByThread.get(tid) ?? [];
    let acted = allActions;
    let waiting: ReadonlyArray<EventRecord> = [];
    if (resolveOnly) {
      waiting = thread.answered_by !== null ? [] : settle(thread).waiting;
      const waitingActions = new Set(
        waiting.filter((t) => t.kind === "action").map((t) => t.id),
      );
      acted = acted.filter(
        (a) => typeof a["id"] === "string" && waitingActions.has(a["id"]),
      );
      summaries = [];
    }

    let shownMessages: ReadonlyArray<FoldedMessage>;
    let elidedMessages = 0;
    if (whole) {
      shownMessages = prior;
    } else {
      acted = endsKept(acted);
      const spokenFor = new Set<string>(actedIn.get(tid) ?? []);
      for (const a of acted) {
        if (typeof a["widget"] === "string") spokenFor.add(a["widget"]);
      }
      const pin = new Set<string>();
      for (const w of spokenFor) {
        const msgId = structure.messageByWidget.get(w);
        if (msgId !== undefined) pin.add(msgId);
      }
      const completed = new Set(progressCompletions(thread).keys());
      let visible: ReadonlyArray<FoldedMessage>;
      if (resolveOnly) {
        const waitingMsgs = new Set<string>(pin);
        for (const turn of waiting) {
          if (turn.kind !== "action") waitingMsgs.add(turnMessage(turn));
        }
        visible = prior.filter((m) => waitingMsgs.has(m.id));
      } else {
        const summarized = new Set<string>();
        for (const s of summaries) {
          for (const id of s.covers) summarized.add(id);
        }
        visible = prior.filter(
          (m) => !completed.has(m.id) && (!summarized.has(m.id) || pin.has(m.id)),
        );
      }
      shownMessages = endsKept(visible, pin);
      const nonCompletedPrior = prior.filter((m) => !completed.has(m.id)).length;
      elidedMessages = nonCompletedPrior - shownMessages.length;
    }

    const newest = inThread[inThread.length - 1];
    const newestSeq = typeof newest?.["seq"] === "number" ? newest["seq"] : undefined;
    const newestId = typeof newest?.["id"] === "string" ? newest["id"] : undefined;
    const forked =
      besideLine &&
      newestSeq !== undefined &&
      newestId !== undefined &&
      unlinedInThread(thread, newestSeq).some((t) => t.id === newestId);

    const hint = !resolveOnly && !forked ? summaryHint(thread, summaries) : undefined;
    const about = anchorContext(thread);

    carried.push({
      id: thread.id,
      title: thread.title,
      anchor: thread.anchor,
      resolved: thread.resolved !== null ? thread.resolved.author : null,
      elided: {
        messages: elidedMessages,
        actions: allActions.length - acted.length,
      },
      messages: shownMessages.map(pickMessageFields),
      summaries,
      ...(hint !== undefined ? { summary_hint: hint } : {}),
      actions: acted,
      ...(about !== null ? { about } : {}),
    });
  }
  return carried;
};

const applyHandlingClauses = (
  batch: {
    readonly page: string;
    readonly on_hold?: ReadonlyArray<Readonly<Record<string, unknown>>>;
    readonly threads: ReadonlyArray<Readonly<Record<string, unknown>>>;
    readonly events: ReadonlyArray<Readonly<Record<string, unknown>>>;
  },
  registry: PageWorkReading["registry"],
  commandIds: ReadonlySet<string>,
): {
  readonly handling: Readonly<Record<string, string>>;
  readonly events: ReadonlyArray<Readonly<Record<string, unknown>>>;
} => {
  const digests = new Map<string, Readonly<Record<string, unknown>>>();
  for (const thread of batch.threads) {
    if (typeof thread["id"] === "string") digests.set(thread["id"], thread);
  }
  const clauseIds = new Map<string, string>();
  const outEvents = batch.events.map((event) => {
    const tids = Array.isArray(event["threads"])
      ? (event["threads"] as ReadonlyArray<string>)
      : [];
    const digest = tids.map((tid) => digests.get(tid)).find((d) => d !== undefined);
    const read: Record<string, unknown> = {
      ...event,
      ...(batch.on_hold !== undefined ? { on_hold: batch.on_hold } : {}),
      ...(typeof event["id"] === "string" && commandIds.has(event["id"])
        ? { command: true }
        : {}),
      ...(digest !== undefined ? { thread: digest } : {}),
    };
    const clauses = eventClauses(read, registry);
    const refs = clauses.map((clause) => {
      let id = clauseIds.get(clause.text);
      if (id === undefined) {
        id = `h${clauseIds.size + 1}`;
        clauseIds.set(clause.text, id);
      }
      return id;
    });
    return refs.length > 0 ? { ...event, handling: refs } : event;
  });
  const handling: Record<string, string> = {};
  for (const [text, id] of clauseIds) handling[id] = text;
  return { handling, events: outEvents };
};

// ============================================================================
// Delivery Service (`Context.Service`)
// ============================================================================

export type DeliveryInfraError =
  | RecordCorruptError
  | PlatformError.PlatformError
  | FileLockError
  | LockTimeoutError;

export type DeliveryWriteError =
  | DeliveryInfraError
  | EventRefusedError
  | DuplicateEventIdError
  | RefusedError;

export interface DeliveryService {
  readonly batchData: (
    pageDir: string,
    log: PageLog,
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
    log: PageLog,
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
    | Leases
    | RevisionCache
    | StateHome
    | Sessions
    | Harnesses
    | Claims
    | Presence
  > = Layer.effect(
    Delivery,
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem;
      const fileLock = yield* FileLock;
      const leases = yield* Leases;
      const home = yield* StateHome;
      const sessions = yield* Sessions;
      const harnesses = yield* Harnesses;
      const claims = yield* Claims;
      const presence = yield* Presence;

      const withFsPathLock = Effect.provideContext(
        yield* Effect.context<
          FileSystem.FileSystem | Path.Path | FileLock | RevisionCache
        >(),
      );
      const withFsPath = withFsPathLock;

      const batchData: DeliveryService["batchData"] = Effect.fn("Delivery.batchData")(
        function* (pageDir, log, batch, options) {
          const canonical = yield* withFsPath(canonicalPath(pageDir));
          const reading =
            options?.reading ?? (yield* presence.readWork(canonical, log.events));
          const work = reading.work;
          const durable = work.durable;
          const registry = reading.registry;
          const claimHolder = yield* claims.read(canonical);
          const owner =
            options?.ownerSession !== undefined
              ? options.ownerSession
              : (work.presence.claim_session ?? null);
          const factsMap = eventFacts(durable, batch as ReadonlyArray<FoldedMessage>);
          const answersByInput = work.answerByInput;
          const questions = durable.questions.all;
          const settled = settledByMessage(questions);
          const aboutWidget = batch.some((e) => e.kind === "action")
            ? waitingAboutWidget(questions, durable.threads, durable.within)
            : null;
          const inThread = waitingInThread(questions, durable.threads);

          const speaking = new Set<string>();
          const speakingThreads = new Map<string, FoldedThread>();
          for (const event of batch) {
            const owed = answersByInput.get(event.id);
            if (event.author === "user" && owed?.kind === "reply") {
              speaking.add(event.id);
              const tids = (factsMap.get(event.id)?.["threads"] ??
                []) as ReadonlyArray<string>;
              for (const tid of tids) {
                const t = durable.threads.get(tid);
                if (t !== undefined) speakingThreads.set(tid, t);
              }
            }
          }
          const pageQuestions = questions.filter((q) => q.thread === null);
          const topics = threadTopics(speakingThreads, pageQuestions, durable.within);

          const captured: Array<Readonly<Record<string, unknown>>> = [];
          const commandIds = new Set<string>();

          for (const event of batch) {
            const known = factsMap.get(event.id) ?? { threads: [] };
            const tids = Array.isArray(known["threads"])
              ? (known["threads"] as ReadonlyArray<string>)
              : [];
            const entry: Record<string, unknown> = { ...event, ...known };
            delete entry["attempt"];
            delete entry["facts"];

            if (Predicate.isObject(event["meaning"])) {
              const meaning = event["meaning"] as Record<string, unknown>;
              if ("state" in meaning) {
                const stateObj = Predicate.isObject(meaning["state"])
                  ? (meaning["state"] as Record<string, unknown>)
                  : undefined;
                const origin =
                  stateObj !== undefined && typeof stateObj["origin"] === "string"
                    ? stateObj["origin"]
                    : undefined;
                const declaration =
                  origin !== undefined
                    ? elementDeclaration(registry, origin)
                    : undefined;
                if (
                  declaration !== undefined &&
                  (event.kind === "action" || event.kind === "report") &&
                  eventSpec(declaration, event)?.attention === true
                ) {
                  commandIds.add(event.id);
                }
                const { state: _state, ...rest } = meaning;
                entry["meaning"] = rest;
              }
            }

            const owed = answersByInput.get(event.id);
            if (owed !== undefined) {
              entry["answer"] = {
                ...owed,
                ref: answerRef(canonical, event.id, owner),
              };
            }

            const asked = tids.flatMap((tid) => inThread(tid, event.seq));
            const waiting =
              aboutWidget !== null && event.kind === "action"
                ? aboutWidget(event.widget)
                : isUserThreadReply(event)
                  ? asked
                  : [];
            if (waiting.length > 0) entry["waiting"] = waiting;

            if (isUserThreadReply(event)) {
              const settledList = settled.get(event.id);
              if (settledList !== undefined && settledList.length > 0) {
                entry["settled"] = settledList;
              }
            }

            if (speaking.has(event.id)) {
              const discussed = [
                ...tids.flatMap((tid) =>
                  (topics.get(tid) ?? [])
                    .filter((q) => q.next_actor === "agent")
                    .map((q) => ({ id: q.id, text: q.prompt.text })),
                ),
                ...asked,
              ];
              if (discussed.length > 0) entry["discussed"] = discussed;
            }

            captured.push(entry);
          }

          const onHold = durable.log.openOwnTasks
            .filter((t) => typeof t.waiting_on === "string" && t.waiting_on.length > 0)
            .map((t) => ({
              id: t.id,
              text: t.prompt.text,
              waiting_on: t.waiting_on,
            }));

          const besideLine =
            options?.besideLine !== undefined
              ? options.besideLine
              : claimHolder !== null &&
                claimHolder.claim.harness === "claude-code" &&
                (yield* leases.leaseSpeaksHere(
                  home.sessionLeasePath(claimHolder.claim.id, "fork-lane"),
                ));

          const digests = buildBatchThreads(
            log.events,
            captured,
            durable.threads,
            durable.thread,
            {
              whole: options?.whole,
              besideLine,
            },
          );
          const handledResult = applyHandlingClauses(
            {
              page: canonical,
              ...(onHold.length > 0 ? { on_hold: onHold } : {}),
              threads: digests,
              events: captured,
            },
            registry,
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
        for (const batch of record.batches) {
          yield* actingOn(batch.page);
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
          for (const ev of goesAlong(txn.events, reading.work, txn.cursor)) {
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
          yield* presence.readAhead(batch.page);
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
            Effect.catchTag("DeliveryRefusedError", (err) =>
              noteFindings(
                agentFindings.deliveryPageUnread(batch.page, err.reason),
              ).pipe(Effect.as(undefined)),
            ),
            Effect.catchIf(isAbsentError, (err) =>
              noteFindings(
                agentFindings.deliveryPageUnread(batch.page, err.message),
              ).pipe(Effect.as(undefined)),
            ),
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
            const turnId = turnIdOf(holder.session);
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
      )(function* (log, options) {
        const received = options?.received ?? true;
        const cursor = log.cursor;
        let pending = unacknowledged(log.events, cursor);
        const held =
          pending.length > 0
            ? yield* awaitingAck(log.pageDir, log.events, cursor)
            : new Set<string>();
        if (held.size > 0) {
          pending = pending.filter((e) => !held.has(e.id));
        }

        let reading = options?.reading;
        let owed: Array<EventRecord> = [];
        if (received) {
          reading = reading ?? (yield* presence.readWork(log.pageDir, log.events));
          const passed = new Set<string>();
          for (const item of reading.work.answers) {
            if (item.seq <= cursor && item.answer.ref === undefined) {
              passed.add(item.input);
            }
          }
          if (passed.size > 0) {
            owed = log.events.filter((e) => passed.has(e.id));
          }
        }

        if (pending.length === 0 && owed.length === 0) return [];
        const refusal = yield* withFsPath(writeRefusal(log.pageDir)).pipe(
          Effect.catchTag("RefusedError", () => Effect.succeed(null)),
        );
        if (refusal !== null) return [];

        let told = cursor;
        for (const e of log.events) {
          if (held.has(e.id) && e.seq > told) told = e.seq;
        }
        const along =
          reading !== undefined ? goesAlong(log.events, reading.work, told) : [];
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
            Effect.catchIf(isAbsentError, () => Effect.void),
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

      const earlierPickup = Effect.fn("Delivery.earlierPickup")(function* (
        txn: PageTransactionHandle,
        named: ReadonlyArray<EventRecord>,
        sessionId: string,
      ) {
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
          .map((a) => answerCommand(a.answer, txn.pageDir, true));
        return [turns, commands] as const;
      });

      const receive: DeliveryService["receive"] = Effect.fn("Delivery.receive")(
        function* (payload, sessionId, options) {
          const batches: Array<DeliveryBatch | DeliveryBatchRecord> = [];
          const refusals: Array<string> = [];
          const turns = new Set<string | null>();
          const answers: Array<string> = [];

          for (const batch of payload.batches) {
            if (options?.reads) yield* presence.readAhead(batch.page);
            const outcome = yield* withFsPathLock(
              withPageTransaction(batch.page, {}, (txn) =>
                Effect.gen(function* () {
                  const received = yield* receiveOne(txn, batch, sessionId, {
                    unseen: options?.unseen,
                    reads: options?.reads,
                  });
                  if (sessionId !== null) {
                    const ids = new Set(batch.events.map((e) => e["id"]));
                    const [earlier, owed] = yield* earlierPickup(
                      txn,
                      txn.events.filter((e) => ids.has(e.id)),
                      sessionId,
                    );
                    for (const turn of earlier) turns.add(turn);
                    answers.push(...owed);
                  }
                  return received;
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
              Effect.catchIf(isAbsentError, (e) =>
                Effect.succeed({ ok: false as const, error: e.message }),
              ),
            );
            if (outcome.ok) {
              batches.push(outcome.value);
            } else {
              refusals.push(outcome.error);
            }
          }

          if (turns.size > 0) {
            yield* noteFindings(
              agentFindings.deliveryRepeated(payload.id, [...turns], answers),
            );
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
          Effect.catchTag("PartlyReceivedError", (err) =>
            noteFindings(
              agentFindings.deliveryPartlyAcknowledged(deliveryId, err.reason),
            ).pipe(Effect.as(err.batches)),
          ),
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
        receiveDelivery,
        cmdDeliveryRead,
        cmdDeliveryAck,
      });
    }),
  );
}
