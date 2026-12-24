/**
 * Page presence reading: claim, session liveness, wait lease, harness live
 * turn, and session name read once per call with zero process-global caches.
 */
import { Effect, type FileSystem, type Path, type PlatformError } from "effect";
import type { FileLock } from "../platform/file-lock";
import { type PresenceReading, handover } from "../records/activity";
import {
  type EventRecord,
  UNNAMED_AGENT,
  acknowledged,
  unacknowledged,
} from "../records/events";
import type { RecordCorruptError } from "../storage/records";
import type { StateHome } from "../storage/state-home";
import {
  type PageClaim,
  claimIsActive,
  pageClaim,
  waitIsLive,
} from "./claims";
import { HarnessReaders, type LiveTurn } from "./harnesses";
import { unansweredWake } from "./sessions";

export interface PagePresence extends PresenceReading {
  readonly handover: Readonly<{ readonly ts?: string }>;
  readonly listening: boolean;
  readonly unanswered_wake: string | null;
  readonly session_alive: boolean | null;
  readonly live_turn: LiveTurn | null;
  readonly session_name: string | null;
  readonly input_wakes: boolean;
  readonly cursor: number;
  readonly user_unacknowledged: number;
  readonly agent: string;
  readonly claim_session: string | null;
  readonly turn: string | null;
  readonly turn_closed: string | null;
  readonly turn_opened: string | null;
  readonly session_began: string | null;
  readonly claimed_at: string | null;
  readonly turn_takes_input: boolean;
  readonly session_cwd: string | null;
}

/**
 * The name the page calls its agent: the claimant's agent name, else the last
 * agent-authored event's `agent`, else `UNNAMED_AGENT`.
 */
export const pageAgent = (
  claim: PageClaim | null,
  events: ReadonlyArray<EventRecord>,
): string => {
  if (claim !== null && claim.claim.agent !== undefined && claim.claim.agent.length > 0) {
    return claim.claim.agent;
  }
  for (let i = events.length - 1; i >= 0; i--) {
    const event = events[i]!;
    if (
      event.author === "agent" &&
      event.agent !== undefined &&
      event.agent.length > 0
    ) {
      return event.agent;
    }
  }
  return UNNAMED_AGENT;
};

/**
 * Gather the page's public presence once: claim, live harness facts, wait
 * lease, acknowledgement cursor, and turn stamps.
 */
export const presence = Effect.fn("presence.presence")(function* (
  pageDir: string,
  events: ReadonlyArray<EventRecord>,
  options?: { readonly process?: boolean },
): Effect.fn.Return<
  PagePresence,
  RecordCorruptError | PlatformError.PlatformError,
  FileSystem.FileSystem | Path.Path | FileLock | StateHome | HarnessReaders
> {
  const withProcess = options?.process ?? true;
  const readers = yield* HarnessReaders;
  const handed = withProcess ? handover(events) : {};
  const claim = withProcess ? yield* pageClaim(pageDir) : null;
  const isActive = claim !== null ? yield* claimIsActive(claim) : false;
  const active = isActive ? claim : null;

  const liveTurn =
    active !== null
      ? yield* readers.liveTurn(active.claim, active.session)
      : null;

  const [listening, wake, sessionName, inputWakes, turnTakesInput] =
    yield* Effect.all(
      [
        withProcess
          ? waitIsLive(pageDir, active !== null ? active.claim.id : null)
          : Effect.succeed(false),
        active !== null
          ? unansweredWake(active.claim.id, active.turn_opened, liveTurn)
          : Effect.succeed(null as string | null),
        claim !== null
          ? readers.sessionName(claim.claim, claim.session)
          : Effect.succeed(null as string | null),
        active !== null
          ? readers.inputWakes(active.claim, active.session)
          : Effect.succeed(false),
        active !== null
          ? readers.turnTakesInput(active.claim)
          : Effect.succeed(false),
      ],
      { concurrency: "unbounded" },
    );

  const cursor = acknowledged(events);
  const userUnacknowledged = unacknowledged(events, cursor).filter(
    (e) => e.author === "user",
  ).length;

  return {
    handover: handed,
    listening,
    unanswered_wake: wake,
    session_alive: claim !== null ? active !== null : null,
    live_turn: liveTurn,
    session_name: sessionName,
    input_wakes: inputWakes,
    cursor,
    user_unacknowledged: userUnacknowledged,
    agent: pageAgent(claim, events),
    claim_session: claim !== null ? claim.claim.id : null,
    turn: claim !== null ? claim.turn : null,
    turn_closed: claim !== null ? claim.turn_closed : null,
    turn_opened: claim !== null ? claim.turn_opened : null,
    session_began: claim !== null ? claim.session_began : null,
    claimed_at: claim !== null ? (claim.claim.ts ?? null) : null,
    turn_takes_input: turnTakesInput,
    session_cwd: claim !== null ? claim.claim.cwd : null,
  };
});
