/**
 * The browser's door onto the page event log.
 *
 * Validates browser event shapes before taking the page transaction, strips
 * server-owned envelope fields (`browser_discard`), admits and appends atomically
 * under `withPageTransaction`, detects `attempt-conflict` (409), notifies
 * the pluggable `WakeNotifier` service on admitted attention/messages, and starts the
 * package script a press runs (`$verbs.runs`) where the server serving the page runs them.
 */
import { Effect, type FileSystem, type Path, Predicate, Result } from "effect";
import type { FileLock } from "../platform/file-lock";
import {
  RefusedError,
  findingToJson,
  localNowIso,
  toStructuredFinding,
} from "../platform/refusals";
import {
  type PageView,
  admitOneEvent,
  browserCommandError,
} from "../records/admission";
import { type EventRecord, requiresAgentAttention } from "../records/events";
import { makeFinding, personWords } from "../records/findings";
import { withPageTransaction } from "../records/transaction";
import {
  asksAgent,
  scriptRun,
  kernelEventKinds,
  kernelEventOwnership,
  kindsDeclaring,
} from "../source/registry";
import { type RevisionCache, loadRevision } from "../source/revisions";
import { type RunScript, browserWordsValue } from "./context";
import { servedEvent } from "./served-page";
import type {
  ServedEventResponse,
  ServedFinding,
  ServedState,
  ServedStateOrDelta,
} from "./served-state";
import { WakeNotifier } from "./services";

export interface EventRejectionBody {
  readonly ok: false;
  readonly error: string;
  readonly findings: ReadonlyArray<ServedFinding>;
  readonly final: true;
  readonly attempt?: unknown;
}

export interface EventAcceptedBody {
  readonly ok: true;
  readonly event: EventRecord;
  readonly needs_reply: boolean;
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

/**
 * A final rejection proving this execution appended no event. `error` is shown to the
 * person whose act it was, and `findings` keep the facts for an agent.
 */
export const eventRejection = (
  event: Readonly<Record<string, unknown>>,
  refusal: Pick<RefusedError, "reason" | "findings">,
  status = 400,
): readonly [number, EventRejectionBody] => {
  const findings = (refusal.findings ?? []).map(toStructuredFinding);
  return [
    status,
    {
      ok: false,
      error:
        findings.length > 0 ? findings.map(personWords).join("\n") : refusal.reason,
      findings: findings.map((finding) => findingToJson(finding)),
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
 * Attach full/patched `state` to an event response, rewriting host paths in refusal
 * payloads (`browserWordsValue`). `needs_reply` is true where the event's verb asks the
 * agent to act, as `acceptEvent` found, or the event owes an answer.
 */
export const withState = (
  answer: EventAcceptedBody | EventRejectionBody,
  wholeState: ServedState,
  sentState: ServedStateOrDelta,
  pageDir: string,
): ServedEventResponse => {
  if (answer.ok) {
    return {
      ...answer,
      needs_reply:
        answer.needs_reply || wholeState.activity.answers.includes(answer.event.id),
      state: sentState,
    };
  }
  return { ...browserWordsValue(answer, pageDir), state: sentState };
};

export interface AcceptEventOptions {
  /** Runs immediately after `appendAdmitted` commits and releases `events.jsonl`, before wake/titling/state-fold. */
  readonly onAppended?: Effect.Effect<void> | undefined;
  readonly runScript?: RunScript | undefined;
}

export type { RunScript } from "./context";

const refusedEventResponse = (
  event: Readonly<Record<string, unknown>>,
  error: RefusedError,
): EventEndpointResponse => {
  const conflicts = error.findings?.[0]?.code === "attempt-conflict";
  return eventRejection(event, error, conflicts ? 409 : 400);
};

const acceptedEventResponse = (
  record: EventRecord,
  asks: boolean,
): EventEndpointResponse =>
  [200, { ok: true, event: servedEvent(record), needs_reply: asks }] as const;

/**
 * Pure front half of `acceptEvent`: validate browser event kind, strip server-owned
 * fields, stamp `author`, and check schema shape against `now`.
 */
const prepareBrowserEvent = (
  rawEvent: Readonly<Record<string, unknown>>,
  now: string,
):
  | { readonly ok: true; readonly event: Record<string, unknown> }
  | { readonly ok: false; readonly rejection: EventEndpointResponse } => {
  const contracts = kernelEventKinds();
  const browserKinds = Object.entries(contracts)
    .filter(([, spec]) => spec.browser !== undefined)
    .map(([name]) => name)
    .sort();

  const kind = rawEvent["kind"];
  if (!Predicate.isString(kind) || !browserKinds.includes(kind)) {
    const finding = makeFinding("unknown-kind", { kind, kinds: browserKinds });
    return {
      ok: false,
      rejection: eventRejection(rawEvent, {
        reason: finding.text,
        findings: [finding],
      }),
    };
  }

  const event: Record<string, unknown> = { ...rawEvent };
  for (const field of kernelEventOwnership().browser_discard) {
    delete event[field];
  }
  event["author"] = kind === "error" ? "page" : "user";

  const shapeError = browserCommandError(kind, event, now);
  if (shapeError !== null) {
    return {
      ok: false,
      rejection: eventRejection(event, {
        reason: shapeError.text,
        findings: [shapeError],
      }),
    };
  }

  return { ok: true, event };
};

type BrowserEventOutcome = {
  readonly response: EventEndpointResponse;
  readonly record: EventRecord | null;
  readonly appended: boolean;
};

/**
 * Pure in-memory equivalent of `acceptEvent`: validates the browser event
 * (`prepareBrowserEvent`), admits or deduplicates it (`admitOneEvent`), and returns
 * the HTTP `[status, body]` pair (409 on `attempt-conflict`, 400 on other refusals,
 * 200 with `servedEvent` and `needs_reply` on acceptance) without disk I/O, wakes,
 * or package scripts.
 */
export const acceptBrowserEvent = (
  view: PageView,
  log: ReadonlyArray<EventRecord>,
  rawEvent: Readonly<Record<string, unknown>>,
  now: string,
): BrowserEventOutcome => {
  const prepared = prepareBrowserEvent(rawEvent, now);
  if (!prepared.ok) {
    return { response: prepared.rejection, record: null, appended: false };
  }
  const { event } = prepared;
  const outcome = admitOneEvent(view, log, event, { now });
  if (Result.isFailure(outcome)) {
    return {
      response: refusedEventResponse(event, outcome.failure),
      record: null,
      appended: false,
    };
  }
  const { record, appended } = outcome.success;
  const registry = record.kind === "action" ? view.registry(record.revision) : null;
  const asks =
    record.kind === "action" && registry !== null ? asksAgent(registry, record) : false;
  return {
    response: acceptedEventResponse(record, asks),
    record,
    appended,
  };
};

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
  const now = yield* localNowIso;
  const prepared = prepareBrowserEvent(rawEvent, now);
  if (!prepared.ok) return prepared.rejection;
  const { event } = prepared;

  const wake = yield* WakeNotifier;
  const messageKinds = kindsDeclaring("message");

  const outcome = yield* withPageTransaction(pageDir, {}, (tx) =>
    Effect.gen(function* () {
      const accepted = yield* tx.appendAdmitted(event);
      const { record } = accepted;
      if (record.kind !== "action") return { ...accepted, asks: false, run: null };
      const loaded = yield* loadRevision(tx.pageDir, record.revision, tx.events).pipe(
        Effect.orDie,
      );
      const { registry } = loaded.reading;
      return {
        ...accepted,
        asks: asksAgent(registry, record),
        run: scriptRun(registry, record),
      };
    }),
  ).pipe(Effect.result);

  if (outcome._tag === "Failure") {
    const err = outcome.failure;
    if (err._tag === "RefusedError") {
      return refusedEventResponse(event, err);
    }
    return yield* Effect.die(err);
  }

  const { record: admitted, appended, asks, run } = outcome.success;
  if (appended) {
    if (options?.onAppended !== undefined) {
      yield* options.onAppended;
    }
    if (run !== null && options?.runScript !== undefined) {
      yield* options.runScript(run, admitted.id);
    }
    if (requiresAgentAttention(admitted)) {
      yield* wake.wakePage(pageDir, admitted);
    }
    if (messageKinds.has(admitted.kind)) {
      yield* wake.nameAdmittedThread(pageDir, admitted.id);
    }
  }
  return acceptedEventResponse(admitted, asks);
});
