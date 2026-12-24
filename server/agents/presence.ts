/**
 * Fresh/TTL-bounded page presence, neighbor listings, claimant turn activity,
 * and page debt readings (`src/leaf/agents/presence.py`,
 * `src/leaf/agents/page_listings.py`).
 *
 * Replaces Python's process-global dicts and non-expiring `HarnessReaders`
 * caches with Effect `Cache` bounded at 2 seconds (`PRESENCE_CACHE_TTL`) on
 * top of `Harnesses`'s 1s-TTL readers, suitable for long-lived page servers.
 */
import {
  Cache,
  Context,
  DateTime,
  Duration,
  Effect,
  FileSystem,
  Layer,
  Option,
  Path,
  type PlatformError,
  Schema,
} from "effect";
import {
  FileLock,
  type FileLockError,
  type LockTimeoutError,
} from "../platform/file-lock";
import {
  Leases,
  SERVER_LOCK,
  SERVING_LOCK,
  WAITER_LOCK,
} from "../platform/leases";
import type { EventRecord } from "../records/events";
import { canonicalPath, isAbsentError } from "../storage/files";
import type { RecordCorruptError } from "../storage/records";
import { sha256Hex, StateHome } from "../storage/state-home";
import { Claims } from "./claims";
import { Harnesses } from "./harnesses/index";
import {
  acknowledged,
  type ClaimantTurn,
  EventWriterPort,
  type OwnTaskItem,
  type PageActivityState,
  PageStatePort,
  type PageUnreadableError,
  type PresenceReading,
  type ServedAnswerItem,
  unacknowledged,
  UNNAMED_AGENT,
  type WorkSnapshot,
} from "./ports";
import {
  type LiveTurn,
  parseAwareInstant,
  type ResolvedClaim,
  type SessionLifecycle,
} from "./schemas";
import { Sessions, unansweredWake } from "./sessions";

export const PRESENCE_CACHE_TTL: Duration.Duration = Duration.seconds(2);
const WORKING_GRACE = Duration.minutes(15);

// ============================================================================
// Page listings (`src/leaf/agents/page_listings.py`)
// ============================================================================

const NonNegativeInt = Schema.Int.pipe(Schema.check(Schema.isGreaterThanOrEqualTo(0)));

const ThreadsCountSchema = Schema.Struct({
  open: NonNegativeInt,
  unread: NonNegativeInt,
});

const ActivityPresenceSchema = Schema.Struct({
  presence: Schema.Literals(["here", "away", "gone"]),
});

const RawListingEnvelopeSchema = Schema.fromJsonString(
  Schema.StructWithRest(
    Schema.Struct({
      page: Schema.NonEmptyString,
      server_id: Schema.String,
      url: Schema.String.pipe(Schema.check(Schema.makeFilter((u) => URL.canParse(u)))),
    }),
    [Schema.Record(Schema.String, Schema.Unknown)],
  ),
);

const decodeRawListing = Schema.decodeUnknownOption(RawListingEnvelopeSchema);
const decodeTitle = Schema.decodeUnknownOption(Schema.String);
const decodeActivityPresence = Schema.decodeUnknownOption(ActivityPresenceSchema);
const decodeQuestions = Schema.decodeUnknownOption(
  Schema.Array(
    Schema.StructWithRest(
      Schema.Struct({ title: Schema.optional(Schema.NullOr(Schema.String)) }),
      [Schema.Record(Schema.String, Schema.Unknown)],
    ),
  ),
);
const decodeThreads = Schema.decodeUnknownOption(ThreadsCountSchema);

export interface LivePageListing {
  readonly page_key: string;
  readonly url: string;
  readonly title: string;
  readonly presence: "here" | "away" | "gone";
  readonly activity: Readonly<Record<string, unknown>>;
  readonly questions: number;
  readonly question_names: ReadonlyArray<string>;
  readonly threads: { readonly open: number; readonly unread: number };
}

export interface PageListingCandidate {
  readonly page: string;
  readonly serverId: string;
  readonly listing: LivePageListing;
}

/**
 * Read one serving page's disposable listing from disk, falling back to safe
 * defaults for unreadable optional fields while rejecting unreadable `page`,
 * `server_id`, or `url`.
 */
export const readPageListing = Effect.fn("presence.readPageListing")(function* (
  filePath: string,
): Effect.fn.Return<
  PageListingCandidate | undefined,
  never,
  FileSystem.FileSystem | Path.Path
> {
  const fs = yield* FileSystem.FileSystem;
  const pathService = yield* Path.Path;
  const text = yield* fs
    .readFileString(filePath)
    .pipe(Effect.orElseSucceed(() => undefined));
  if (text === undefined) return undefined;

  const parsed = decodeRawListing(text);
  if (Option.isNone(parsed)) return undefined;
  const stored = parsed.value;

  const page = yield* canonicalPath(stored.page).pipe(
    Effect.orElseSucceed(() => undefined),
  );
  if (page === undefined) return undefined;

  const threads = Option.getOrElse(decodeThreads(stored["threads"]), () => ({
    open: 0,
    unread: 0,
  }));
  const presenceVal = Option.match(decodeActivityPresence(stored["activity"]), {
    onNone: () => "away" as const,
    onSome: (activity) => activity.presence,
  });
  const rawQuestions = Option.getOrElse(decodeQuestions(stored["questions"]), () => []);
  const questionNames: Array<string> = [];
  for (const item of rawQuestions) {
    if (typeof item.title === "string" && item.title.length > 0) {
      questionNames.push(item.title);
    }
  }
  const activityObj =
    typeof stored["activity"] === "object" &&
    stored["activity"] !== null &&
    !Array.isArray(stored["activity"])
      ? (stored["activity"] as Readonly<Record<string, unknown>>)
      : { presence: presenceVal };

  const listing: LivePageListing = {
    page_key: pathService.parse(filePath).name,
    url: stored.url,
    title: Option.getOrElse(decodeTitle(stored["title"]), () => "Untitled page"),
    presence: presenceVal,
    activity: activityObj,
    questions: rawQuestions.length,
    question_names: questionNames,
    threads: { open: threads.open, unread: threads.unread },
  };

  return { page, serverId: stored.server_id, listing };
});

// ============================================================================
// Pure presence / turn / fingerprint calculations
// ============================================================================

export interface LiveFacts {
  readonly listening: boolean;
  readonly unanswered_wake: string | null;
  readonly session_alive: boolean | null;
  readonly live_turn: LiveTurn | null;
  readonly session_name: string | null;
  readonly input_wakes: boolean;
}

interface PagePresence extends PresenceReading, LiveFacts {
  readonly user_unacknowledged: number;
  readonly agent: string;
  readonly session_cwd: string | null;
}

interface PageDebt {
  readonly unacknowledged: number;
  readonly owed: ReadonlyArray<ServedAnswerItem>;
  readonly ownTasks: ReadonlyArray<OwnTaskItem>;
  readonly activity: PageActivityState;
}

/** Latest `handover` event timestamp on `events`, or `{}` when absent. */
const handover = (
  events: ReadonlyArray<EventRecord>,
): Readonly<{ readonly ts?: string | undefined }> => {
  for (let i = events.length - 1; i >= 0; i--) {
    const event = events[i]!;
    if (event.kind === "handover") return { ts: event.ts };
  }
  return {};
};

/**
 * The name the page calls its agent: the claimant's agent name, else the last
 * agent-authored event's `agent`, else `UNNAMED_AGENT` (`presence.page_agent`).
 */
const pageAgent = (
  resolved: ResolvedClaim | null,
  events: ReadonlyArray<EventRecord>,
): string => {
  if (resolved !== null && resolved.claim.agent.length > 0) {
    return resolved.claim.agent;
  }
  for (let i = events.length - 1; i >= 0; i--) {
    const event = events[i]!;
    const name = event["agent"];
    if (event.author === "agent" && typeof name === "string" && name.length > 0) {
      return name;
    }
  }
  return UNNAMED_AGENT;
};

/**
 * The ending token of a session's turn for wake/watch deduplication:
 * `<turnId>@<closedAt || openedAt>` (`presence.turn_ending`).
 */
export const turnEnding = (session: SessionLifecycle | null | undefined): string => {
  if (session === null || session === undefined) return "null@null";
  if (session.turn.kind === "open") {
    return `${session.turn.id}@${session.turn.openedAt}`;
  }
  if (session.turn.kind === "closed") {
    return `${session.turn.id ?? "null"}@${session.turn.closedAt}`;
  }
  return "null@null";
};

/** Stable 8-hex fingerprint of `LiveFacts` (`presence.presence_fingerprint`). */
export const presenceFingerprint = (facts: LiveFacts): string =>
  sha256Hex(
    JSON.stringify([
      facts.listening,
      facts.unanswered_wake,
      facts.session_alive,
      facts.live_turn,
      facts.session_name,
      facts.input_wakes,
    ]),
  ).slice(0, 8);

/** Stable 8-hex reading token of a neighbor page list (`presence.pages_reading`). */
export const pagesReading = (pages: ReadonlyArray<LivePageListing>): string =>
  sha256Hex(JSON.stringify(pages)).slice(0, 8);

const parseInstantOrNull = (
  value: string | null | undefined,
): DateTime.DateTime | null => {
  if (value === null || value === undefined) return null;
  const parsed = parseAwareInstant(value);
  return Option.isSome(parsed) ? parsed.value : null;
};

/**
 * Compute the claimant's current turn status from `PresenceReading`, log
 * events, and wall-clock `now` (`records/activity.py:claimant_turn`).
 */
export const claimantTurn = (
  present: PresenceReading,
  events: ReadonlyArray<EventRecord>,
  now: DateTime.DateTime,
): ClaimantTurn => {
  const opened = parseInstantOrNull(present.turn_opened);
  const closed = parseInstantOrNull(present.turn_closed);
  if (present.session_alive !== true) {
    return {
      running: false,
      ended: closed,
      renewed: null,
      step: null,
      step_since: null,
    };
  }

  const liveState = present.live_turn?.state ?? null;
  const liveSince = parseInstantOrNull(present.live_turn?.since);

  // Latest renewal of this turn from prompt opening, handover, or session's own starts.
  let renewed: DateTime.DateTime | null = opened;
  if (present.turn !== null && present.claim_session !== null) {
    for (const event of events) {
      if (
        (event.kind === "start" || event.kind === "handover") &&
        event["session"] === present.claim_session
      ) {
        const ts = parseInstantOrNull(event.ts);
        if (
          ts !== null &&
          (renewed === null || DateTime.isGreaterThan(ts, renewed))
        ) {
          renewed = ts;
        }
      }
    }
  }

  const openAndNotClosed = present.turn !== null && present.turn_closed === null;
  const interrupted =
    openAndNotClosed &&
    liveState === "idle" &&
    liveSince !== null &&
    (renewed === null || DateTime.isGreaterThanOrEqualTo(liveSince, renewed));

  if (interrupted) {
    return {
      running: false,
      ended: liveSince,
      renewed,
      step: null,
      step_since: null,
    };
  }

  const withinGrace =
    openAndNotClosed &&
    renewed !== null &&
    DateTime.isLessThan(now, DateTime.addDuration(renewed, WORKING_GRACE));

  if (withinGrace) {
    return {
      running: true,
      ended: null,
      renewed,
      step: liveState === "terminal" ? "terminal" : "working",
      step_since: liveState === "terminal" ? liveSince : renewed,
    };
  }

  if (liveState === "busy" && liveSince !== null) {
    return {
      running: false,
      ended: closed,
      renewed,
      step: "working",
      step_since: liveSince,
    };
  }

  return {
    running: false,
    ended: closed,
    renewed,
    step: null,
    step_since: null,
  };
};

/** Whether the claimant's open turn currently takes new input (`activity.takes_input`). */
export const takesInput = (present: PresenceReading, turn: ClaimantTurn): boolean =>
  present.session_alive === true && turn.running && present.turn_takes_input;

/** Whether the claimant's turn was seen to end and is due a nudge (`activity.nudge_due`). */
export const nudgeDue = (present: PresenceReading, turn: ClaimantTurn): boolean =>
  present.session_alive === true &&
  !takesInput(present, turn) &&
  (turn.ended !== null || (present.turn === null && present.turn_closed !== null));

// ============================================================================
// Presence Context.Service (fresh/TTL-bounded)
// ============================================================================

export interface PresenceService {
  readonly liveFacts: (
    pageDir: string,
    resolved: ResolvedClaim | null,
    options?: { readonly process?: boolean | undefined },
  ) => Effect.Effect<LiveFacts>;
  readonly presence: (
    pageDir: string,
    events: ReadonlyArray<EventRecord>,
    options?: { readonly process?: boolean | undefined },
  ) => Effect.Effect<PagePresence, RecordCorruptError | PlatformError.PlatformError>;
  readonly claimantReading: (
    pageDir: string,
    events: ReadonlyArray<EventRecord>,
  ) => Effect.Effect<
    readonly [PagePresence, ClaimantTurn],
    RecordCorruptError | PlatformError.PlatformError
  >;
  readonly readWork: (
    pageDir: string,
    events: ReadonlyArray<EventRecord>,
  ) => Effect.Effect<
    WorkSnapshot,
    PageUnreadableError | RecordCorruptError | PlatformError.PlatformError
  >;
  readonly sessionTurnRunning: (
    sessionId: string,
  ) => Effect.Effect<
    boolean,
    RecordCorruptError | PlatformError.PlatformError | FileLockError | LockTimeoutError
  >;
  readonly presenceReading: (
    pageDir: string,
    filesStamp: string,
  ) => Effect.Effect<string, RecordCorruptError | PlatformError.PlatformError>;
  readonly neighborCandidates: Effect.Effect<
    ReadonlyArray<PageListingCandidate>,
    PlatformError.PlatformError
  >;
  readonly livePages: (
    among?: ReadonlySet<string>,
  ) => Effect.Effect<
    ReadonlyArray<readonly [string, LivePageListing]>,
    PlatformError.PlatformError
  >;
  readonly otherPages: (
    pageDir: string,
  ) => Effect.Effect<ReadonlyArray<LivePageListing>, PlatformError.PlatformError>;
  readonly neighborReading: (
    pageDir: string,
  ) => Effect.Effect<ReadonlyArray<LivePageListing>, PlatformError.PlatformError>;
  readonly pageDebt: (
    pageDir: string,
    events: ReadonlyArray<EventRecord>,
  ) => Effect.Effect<
    PageDebt,
    PageUnreadableError | RecordCorruptError | PlatformError.PlatformError
  >;
}

export class Presence extends Context.Service<Presence, PresenceService>()(
  "leaf/server/agents/Presence",
) {
  static readonly layer: Layer.Layer<
    Presence,
    never,
    | FileSystem.FileSystem
    | Path.Path
    | FileLock
    | Leases
    | StateHome
    | Sessions
    | Harnesses
    | Claims
    | PageStatePort
    | EventWriterPort
  > = Layer.effect(
    Presence,
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem;
      const pathService = yield* Path.Path;
      const fileLock = yield* FileLock;
      const leases = yield* Leases;
      const home = yield* StateHome;
      const sessions = yield* Sessions;
      const harnesses = yield* Harnesses;
      const claims = yield* Claims;
      const pageState = yield* PageStatePort;
      const eventWriter = yield* EventWriterPort;

      const withFsPath = <A, E>(
        eff: Effect.Effect<A, E, FileSystem.FileSystem | Path.Path>,
      ): Effect.Effect<A, E> =>
        eff.pipe(
          Effect.provideService(FileSystem.FileSystem, fs),
          Effect.provideService(Path.Path, pathService),
        );

      const waitIsLive = (
        pageDir: string,
        sessionId: string | null,
      ): Effect.Effect<boolean> => {
        const leasePath =
          sessionId !== null
            ? home.sessionLeasePath(sessionId, "wait")
            : pathService.join(pageDir, WAITER_LOCK);
        return leases.leaseSpeaksHere(leasePath);
      };

      const liveFacts = Effect.fn("Presence.liveFacts")(function* (
        pageDir: string,
        resolved: ResolvedClaim | null,
        options?: { readonly process?: boolean | undefined },
      ): Effect.fn.Return<LiveFacts> {
        const withProcess = options?.process ?? true;
        const active =
          resolved !== null && (yield* claims.isActive(resolved)) ? resolved : null;
        const activeHarness =
          active !== null ? harnesses.fromClaim(active.claim, active.session) : null;
        const liveTurn =
          activeHarness !== null ? yield* harnesses.liveTurn(activeHarness) : null;

        const [listening, sessionState, sessionName, inputWakes] = yield* Effect.all(
          [
            withProcess
              ? waitIsLive(pageDir, active !== null ? active.claim.id : null)
              : Effect.succeed(false),
            active !== null
              ? sessions
                  .readState(active.claim.id)
                  .pipe(Effect.orElseSucceed(() => null))
              : Effect.succeed(null),
            resolved !== null
              ? harnesses.sessionName(resolved.claim, resolved.session)
              : Effect.succeed(null),
            activeHarness !== null
              ? harnesses.inputWakes(activeHarness)
              : Effect.succeed(false),
          ],
          { concurrency: "unbounded" },
        );

        const wake =
          active !== null && active.session !== null
            ? (unansweredWake(active.session, sessionState, liveTurn) ?? null)
            : null;

        return {
          listening,
          unanswered_wake: wake,
          session_alive: resolved !== null ? active !== null : null,
          live_turn: liveTurn,
          session_name: sessionName,
          input_wakes: inputWakes,
        };
      });

      const presence = Effect.fn("Presence.presence")(function* (
        pageDir: string,
        events: ReadonlyArray<EventRecord>,
        options?: { readonly process?: boolean | undefined },
      ): Effect.fn.Return<PagePresence, RecordCorruptError | PlatformError.PlatformError> {
        const withProcess = options?.process ?? true;
        const handed = withProcess ? handover(events) : {};
        const resolved = withProcess ? yield* claims.read(pageDir) : null;
        const facts = yield* liveFacts(pageDir, resolved, { process: withProcess });
        const active = facts.session_alive === true ? resolved : null;
        const activeHarness =
          active !== null ? harnesses.fromClaim(active.claim, active.session) : null;
        const turnTakesInput =
          activeHarness !== null ? yield* harnesses.turnTakesInput(activeHarness) : false;

        const cursor = acknowledged(events);
        const userUnacknowledged = unacknowledged(events, cursor).filter(
          (e) => e.author === "user",
        ).length;

        const session = resolved?.session ?? null;
        const turn =
          session !== null && session.turn.kind !== "unstarted" ? session.turn.id : null;
        const turnOpened =
          session !== null && session.turn.kind !== "unstarted"
            ? session.turn.openedAt
            : null;
        const turnClosed =
          session !== null && session.turn.kind === "closed"
            ? session.turn.closedAt
            : null;

        return {
          handover: handed,
          ...facts,
          cursor,
          user_unacknowledged: userUnacknowledged,
          agent: pageAgent(resolved, events),
          claim_session: resolved?.claim.id ?? null,
          turn,
          turn_closed: turnClosed,
          turn_opened: turnOpened,
          session_began: session?.beganAt ?? null,
          claimed_at: resolved?.claim.ts ?? null,
          turn_takes_input: turnTakesInput,
          session_cwd: resolved?.claim.cwd ?? null,
        };
      });

      const claimantReading = Effect.fn("Presence.claimantReading")(function* (
        pageDir: string,
        events: ReadonlyArray<EventRecord>,
      ): Effect.fn.Return<
        readonly [PagePresence, ClaimantTurn],
        RecordCorruptError | PlatformError.PlatformError
      > {
        const present = yield* presence(pageDir, events);
        const now = yield* DateTime.now;
        return [present, claimantTurn(present, events, now)] as const;
      });

      const readWork = Effect.fn("Presence.readWork")(function* (
        pageDir: string,
        events: ReadonlyArray<EventRecord>,
      ): Effect.fn.Return<
        WorkSnapshot,
        PageUnreadableError | RecordCorruptError | PlatformError.PlatformError
      > {
        const present = yield* presence(pageDir, events);
        const now = yield* DateTime.now;
        return yield* pageState.readWork(pageDir, events, present, now);
      });

      const sessionTurnRunning = Effect.fn("Presence.sessionTurnRunning")(function* (
        sessionId: string,
      ): Effect.fn.Return<
        boolean,
        RecordCorruptError | PlatformError.PlatformError | FileLockError | LockTimeoutError
      > {
        const claimed = yield* claims.list(sessionId);
        for (const resolved of claimed) {
          if (!(yield* claims.isActive(resolved))) continue;
          const running = yield* eventWriter
            .withTransaction(resolved.claim.page, (txn) =>
              Effect.gen(function* () {
                const [present, turn] = yield* claimantReading(txn.pageDir, txn.events);
                return present.claim_session === sessionId && turn.running;
              }),
            )
            .pipe(Effect.orElseSucceed(() => false));
          if (running) return true;
        }
        return false;
      });

      // Bounded 2-second TTL cache keyed by `(pageDir, filesStamp, leaseStamp)`.
      const presenceTokenCache = yield* Cache.make({
        capacity: 128,
        timeToLive: PRESENCE_CACHE_TTL,
        lookup: (key: string) =>
          Effect.gen(function* () {
            const pageDir = key.split("\0")[0]!;
            const resolved = yield* claims.read(pageDir);
            const facts = yield* liveFacts(pageDir, resolved);
            return presenceFingerprint(facts);
          }),
      });

      const presenceReading = Effect.fn("Presence.presenceReading")(function* (
        pageDir: string,
        filesStamp: string,
      ): Effect.fn.Return<string, RecordCorruptError | PlatformError.PlatformError> {
        const canonical = yield* withFsPath(canonicalPath(pageDir));
        const resolved = yield* claims.read(canonical);
        let leaseStamp = "";
        if (resolved !== null) {
          const leasePath = home.sessionLeasePath(resolved.claim.id, "wait");
          leaseStamp = yield* fs.stat(leasePath).pipe(
            Effect.map(
              (info) =>
                `${info.size}:${Option.getOrElse(info.mtime, () => 0)}`,
            ),
            Effect.orElseSucceed(() => "none"),
          );
        }
        return yield* Cache.get(
          presenceTokenCache,
          `${canonical}\0${filesStamp}\0${leaseStamp}`,
        );
      });

      const neighborCandidates: Effect.Effect<
        ReadonlyArray<PageListingCandidate>,
        PlatformError.PlatformError
      > = Effect.gen(function* () {
        const names = yield* fs
          .readDirectory(home.pageListingsDir)
          .pipe(
            Effect.catchIf(isAbsentError, () => Effect.succeed([] as Array<string>)),
          );
        const out: Array<PageListingCandidate> = [];
        for (const name of names) {
          if (!name.endsWith(".json")) continue;
          const candidate = yield* withFsPath(
            readPageListing(pathService.join(home.pageListingsDir, name)),
          );
          if (candidate !== undefined) out.push(candidate);
        }
        return out;
      });

      const livePages = Effect.fn("Presence.livePages")(function* (
        among?: ReadonlySet<string>,
      ): Effect.fn.Return<
        ReadonlyArray<readonly [string, LivePageListing]>,
        PlatformError.PlatformError
      > {
        const candidates = yield* neighborCandidates;
        const leaves: Array<readonly [string, LivePageListing]> = [];
        for (const candidate of candidates) {
          if (among !== undefined && !among.has(candidate.page)) continue;
          const serverLock = pathService.join(candidate.page, SERVER_LOCK);
          const verified = yield* Effect.gen(function* () {
            if (yield* fileLock.probeHeld(serverLock)) {
              const held = yield* fs.readFileString(serverLock);
              return held === candidate.serverId;
            }
            if (
              !(yield* fileLock.probeHeld(pathService.join(candidate.page, SERVING_LOCK)))
            ) {
              yield* fs.remove(home.pageListingPath(candidate.page), { force: true });
            }
            return false;
          }).pipe(Effect.orElseSucceed(() => false));
          if (verified) {
            leaves.push([candidate.page, candidate.listing] as const);
          }
        }
        leaves.sort((a, b) => {
          const la = a[1].title.toLowerCase();
          const lb = b[1].title.toLowerCase();
          return la < lb ? -1 : la > lb ? 1 : 0;
        });
        return leaves;
      });

      const otherPages = Effect.fn("Presence.otherPages")(function* (
        pageDir: string,
      ): Effect.fn.Return<ReadonlyArray<LivePageListing>, PlatformError.PlatformError> {
        const own = yield* withFsPath(canonicalPath(pageDir));
        const live = yield* livePages();
        return live
          .filter(([candidate]) => candidate !== own)
          .map(([, listing]) => listing);
      });

      // Bounded 2-second TTL cache keyed by `(ownPage, neighborDirectoryDigest)`.
      const neighborCache = yield* Cache.make({
        capacity: 64,
        timeToLive: PRESENCE_CACHE_TTL,
        lookup: (key: string) => {
          const own = key.split("\0")[0]!;
          return otherPages(own);
        },
      });

      const neighborReading = Effect.fn("Presence.neighborReading")(function* (
        pageDir: string,
      ): Effect.fn.Return<ReadonlyArray<LivePageListing>, PlatformError.PlatformError> {
        const own = yield* withFsPath(canonicalPath(pageDir));
        const candidates = yield* neighborCandidates;
        const othersStamp = sha256Hex(
          JSON.stringify(
            candidates
              .filter((c) => c.page !== own)
              .map((c) => [c.page, c.serverId, c.listing]),
          ),
        ).slice(0, 16);
        return yield* Cache.get(neighborCache, `${own}\0${othersStamp}`);
      });

      const pageDebt = Effect.fn("Presence.pageDebt")(function* (
        pageDir: string,
        events: ReadonlyArray<EventRecord>,
      ): Effect.fn.Return<
        PageDebt,
        PageUnreadableError | RecordCorruptError | PlatformError.PlatformError
      > {
        const work = yield* readWork(pageDir, events);
        const cursor = acknowledged(events);
        return {
          unacknowledged: unacknowledged(events, cursor).length,
          owed: work.answers,
          ownTasks: work.openOwnTasks,
          activity: work.activity,
        };
      });

      return Presence.of({
        liveFacts,
        presence,
        claimantReading,
        readWork,
        sessionTurnRunning,
        presenceReading,
        neighborCandidates,
        livePages,
        otherPages,
        neighborReading,
        pageDebt,
      });
    }),
  );
}
