/**
 * The browser's door onto the page event log.
 *
 * Validates browser event shapes before taking the page transaction, strips
 * server-owned envelope fields (`browser_discard`), admits and appends atomically
 * under `withPageTransaction`, detects `attempt-conflict` (409), and notifies
 * the pluggable `WakeNotifier` service on admitted attention/messages.
 */
import { Effect, type FileSystem, type Path, Predicate } from "effect";
import type { FileLock } from "../platform/file-lock";
import {
  RefusedError,
  type SourceFinding,
  type StructuredFinding,
  localNowIso,
  toStructuredFinding,
} from "../platform/refusals";
import { browserCommandError } from "../records/admission";
import { type EventRecord, requiresAgentAttention } from "../records/events";
import { EventRefusedError, makeFinding } from "../records/findings";
import { withPageTransaction } from "../records/transaction";
import {
  kernelEventKinds,
  kernelEventOwnership,
  kindsDeclaring,
} from "../source/registry";
import type { RevisionCache } from "../source/revisions";
import { servedEvent } from "./served-page";
import { WakeNotifier } from "./services";

export type EventWireFinding = SourceFinding | StructuredFinding;

export interface EventRejectionBody {
  readonly ok: false;
  readonly error: string;
  readonly findings: ReadonlyArray<EventWireFinding>;
  readonly final: true;
  readonly attempt?: unknown;
}

export interface EventAcceptedBody {
  readonly ok: true;
  readonly event: EventRecord;
}

export interface EventFaultBody {
  readonly ok: false;
  readonly error: string;
  readonly attempt?: unknown;
}

export type EventEndpointResponse =
  | readonly [status: 200, body: EventAcceptedBody]
  | readonly [status: number, body: EventRejectionBody];

const attemptField = (
  event: Readonly<Record<string, unknown>>,
): { readonly attempt?: unknown } => {
  const attempt = event["attempt"];
  return attempt !== undefined && attempt !== null && attempt !== "" ? { attempt } : {};
};

/** A final rejection proving this execution appended no event. */
export const eventRejection = (
  event: Readonly<Record<string, unknown>>,
  refusal:
    | EventRefusedError
    | RefusedError
    | {
        readonly reason: string;
        readonly findings?: ReadonlyArray<EventWireFinding>;
      },
  status = 400,
): readonly [number, EventRejectionBody] => {
  const findings =
    refusal instanceof EventRefusedError
      ? [toStructuredFinding(refusal.finding)]
      : "findings" in refusal && refusal.findings !== undefined
        ? refusal.findings
        : [];
  const message =
    refusal instanceof EventRefusedError ? refusal.message : refusal.reason;
  return [
    status,
    {
      ok: false,
      error: message,
      findings,
      final: true,
      ...attemptField(event),
    },
  ];
};

/** Non-final 500 fault keeping retryability intact. */
export const eventFault = (
  event: Readonly<Record<string, unknown>>,
  error: string,
): readonly [500, EventFaultBody] => [
  500,
  {
    ok: false,
    error,
    ...attemptField(event),
  },
];

/**
 * Attach full/patched `state` and `needs_reply` to an event response.
 */
export const withState = (
  answer: EventAcceptedBody | EventRejectionBody,
  wholeState: Readonly<Record<string, unknown>>,
  sentState: Readonly<Record<string, unknown>>,
): Readonly<Record<string, unknown>> => {
  if (answer.ok) {
    const activity = wholeState["activity"];
    const answers =
      Predicate.isObject(activity) && Array.isArray(activity["answers"])
        ? activity["answers"]
        : [];
    return {
      ...answer,
      needs_reply: answers.includes(answer.event.id),
      state: sentState,
    };
  }
  return { ...answer, state: sentState };
};

export interface AcceptEventOptions {
  /** Runs immediately after `appendAdmitted` commits and releases `events.jsonl`, before wake/titling/state-fold. */
  readonly onAppended?: Effect.Effect<void> | undefined;
}

/**
 * Validate and append one browser event.
 */
export const acceptEvent = Effect.fn("eventEndpoint.acceptEvent")(function* (
  pageDir: string,
  rawEvent: Readonly<Record<string, unknown>>,
  options?: AcceptEventOptions,
): Effect.fn.Return<
  EventEndpointResponse,
  never,
  FileSystem.FileSystem | Path.Path | FileLock | RevisionCache | WakeNotifier
> {
  const contracts = kernelEventKinds();
  const browserKinds = Object.entries(contracts)
    .filter(([, spec]) => spec.browser !== undefined)
    .map(([name]) => name)
    .sort();

  const kind = rawEvent["kind"];
  if (!Predicate.isString(kind) || !browserKinds.includes(kind)) {
    const finding = makeFinding("unknown-kind", { kinds: browserKinds });
    return eventRejection(rawEvent, {
      reason: finding.text,
      findings: [toStructuredFinding(finding)],
    });
  }

  const event: Record<string, unknown> = { ...rawEvent };
  for (const field of kernelEventOwnership().browser_discard) {
    delete event[field];
  }
  event["author"] = kind === "error" ? "page" : "user";

  const now = yield* localNowIso;
  const shapeError = browserCommandError(kind, event, now);
  if (shapeError !== null) {
    return eventRejection(event, {
      reason: shapeError.text,
      findings: [toStructuredFinding(shapeError)],
    });
  }

  const wake = yield* WakeNotifier;
  const messageKinds = kindsDeclaring("message");

  const outcome = yield* withPageTransaction(pageDir, {}, (tx) =>
    tx.appendAdmitted(event),
  ).pipe(Effect.result);

  if (outcome._tag === "Failure") {
    const err = outcome.failure;
    if (err._tag === "EventRefusedError") {
      const isConflict = err.finding.code === "attempt-conflict";
      return eventRejection(event, err, isConflict ? 409 : 400);
    }
    if (err._tag === "RefusedError") {
      return eventRejection(event, err, 400);
    }
    return yield* Effect.die(err);
  }

  const { record: admitted, appended } = outcome.success;
  if (appended) {
    if (options?.onAppended !== undefined) {
      yield* options.onAppended;
    }
    if (requiresAgentAttention(admitted)) {
      yield* wake.wakePage(pageDir, admitted);
    }
    if (messageKinds.has(kind)) {
      yield* wake.nameAdmittedThread(pageDir, admitted.id);
    }
  }
  return [200, { ok: true, event: servedEvent(admitted) }] as const;
});
