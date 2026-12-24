/**
 * Pure domain folds and JSONL framing for the Gate 0C vertical slice.
 *
 * Every function here is plain synchronous TypeScript with zero Effect
 * wrappers, matching `notes/effect-server-transition.md`.
 */
import { Result } from "effect";
import {
  CLOSED_PARSE_OPTIONS,
  KERNEL_PROTOCOL,
  decodeStoredCommentResult,
  encodeStoredCommentSync,
  type CommentAnchor,
  type CommentEvent,
  type SliceState,
  type SliceThread,
  type StoredCommentEvent,
} from "./schema.ts";

/**
 * Serialize one stored event (without `seq`) as a single physical JSONL line.
 * Escapes U+2028, U+2029, and U+0085 to match `src/leaf/log/event_log.py:jsonl_line`.
 */
export function serializeEventLine(event: StoredCommentEvent): string {
  const raw = JSON.stringify(encodeStoredCommentSync(event));
  return raw
    .replaceAll("\u2028", "\\u2028")
    .replaceAll("\u2029", "\\u2029")
    .replaceAll("\u0085", "\\u0085");
}

/**
 * Parse `events.jsonl` into `CommentEvent` records numbered by their 1-based
 * physical line number (`seq`), splitting strictly on `\n` and tolerating empty
 * lines or a torn trailing fragment (`src/leaf/base/event_reader.py`).
 */
export function parseEventLines(raw: string): ReadonlyArray<CommentEvent> {
  const lines = raw.split("\n");
  if (lines.length > 0 && lines[lines.length - 1] === "") {
    lines.pop();
  }
  const events: Array<CommentEvent> = [];
  for (let index = 0; index < lines.length; index++) {
    const line = lines[index];
    if (line === undefined || line.trim().length === 0) {
      continue;
    }
    let parsed: unknown;
    try {
      parsed = JSON.parse(line);
    } catch {
      continue;
    }
    const decoded = decodeStoredCommentResult(parsed, CLOSED_PARSE_OPTIONS);
    if (Result.isFailure(decoded)) {
      continue;
    }
    events.push({
      ...decoded.success,
      seq: index + 1,
    });
  }
  return events;
}

/**
 * Canonical attempt payload fingerprint for idempotency comparison, excluding
 * server-assigned envelope fields and `revision` for message kinds
 * (`src/leaf/log/event_log.py:_attempt_payload`).
 */
export function attemptPayloadKey(input: {
  readonly kind: "comment";
  readonly text: string;
  readonly anchor?: CommentAnchor | undefined;
  readonly attempt?: string | undefined;
}): string {
  const anchor =
    input.anchor === undefined
      ? null
      : {
          detached: input.anchor.detached ?? null,
          element: input.anchor.element ?? null,
          name: input.anchor.name ?? null,
          prefix: input.anchor.prefix ?? null,
          quote: input.anchor.quote ?? null,
          suffix: input.anchor.suffix ?? null,
        };
  return JSON.stringify({
    attempt: input.attempt ?? null,
    kind: input.kind,
    text: input.text,
    anchor,
  });
}

/**
 * Pure fold from admitted comment events to thread views (`src/leaf/log/events.py`).
 */
export function buildThreads(
  events: ReadonlyArray<CommentEvent>,
): ReadonlyArray<SliceThread> {
  const threads: Array<SliceThread> = [];
  for (const event of events) {
    threads.push({
      id: event.id,
      anchor: event.anchor ?? null,
      root: event,
      messages: [event],
      resolved: null,
    });
  }
  return threads;
}

/**
 * Pure deterministic reading token derived from protocol, revision, and log tip.
 */
export function computeReadingToken(
  protocol: number,
  revision: number,
  events: ReadonlyArray<CommentEvent>,
): string {
  const last = events[events.length - 1];
  const eventSeq = last?.seq ?? 0;
  const lastId = last?.id ?? "empty";
  return `p${protocol}:r${revision}:s${eventSeq}:${lastId}`;
}

/**
 * Pure state projection served by `GET /api/state` and tracked by `/api/news`.
 */
export function projectState(
  events: ReadonlyArray<CommentEvent>,
  options?: {
    readonly protocol?: number;
    readonly revision?: number;
  },
): SliceState {
  const protocol = options?.protocol ?? KERNEL_PROTOCOL;
  const revision = options?.revision ?? 1;
  const threads = buildThreads(events);
  const eventSeq = events[events.length - 1]?.seq ?? 0;
  return {
    protocol,
    revision,
    event_seq: eventSeq,
    reading: computeReadingToken(protocol, revision, events),
    threads,
  };
}
