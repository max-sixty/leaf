/**
 * Fresh/TTL-bounded page presence, neighbor listings, claimant turn activity,
 * and page debt readings backed by `server/records/activity.ts` and
 * `server/records/events.ts`.
 *
 * Uses Effect `Cache` bounded at 2 seconds (`PRESENCE_CACHE_TTL`) on top of
 * `Harnesses`'s 1s-TTL readers, suitable for long-lived page servers.
 */
import type { ServedDoing } from "../records/served-readings";
import {
  Cache,
  Context,
  Data,
  DateTime,
  Duration,
  Effect,
  Equal,
  Exit,
  FileSystem,
  Hash,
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
import { Leases, SERVER_LOCK, WAITER_LOCK } from "../platform/leases";
import type { RefusedError, RecordCorruptError } from "../platform/refusals";
import { parseRfc3339DateTime } from "../platform/rfc3339";
import { providing } from "../platform/util";
import {
  type PresenceReading,
  type Turn,
  claimantTurn,
  handoff,
  nudgeDue,
  takesInput,
} from "../records/activity";
import {
  OfferSchema,
  ServedCompactActivity,
  ThreadsCountSchema,
  UnreadThreadSchema,
} from "../records/served-readings";
import {
  type EventRecord,
  UNNAMED_AGENT,
  acknowledged,
  readEvents,
  readPageLog,
  unacknowledged,
} from "../records/events";
import { PageServices, type ServiceRecord, pageUrl } from "../serving/service-record";
import {
  type LoadedRevision,
  pageUnreadable,
  RevisionCache,
} from "../source/revisions";
import { canonicalPath, initialized, isAbsentError } from "../storage/files";
import { pageExists } from "../storage/records";
import { pageKeyOfCanonical, StateHome, sha256Hex } from "../storage/state-home";
import { Claims } from "./claims";
import { Harnesses } from "./harnesses/index";
import { type PageWorkReading, readPageWork } from "./page-ops";
import type {
  HeldCall,
  LiveTurn,
  NudgeBackoff,
  ResolvedClaim,
  SessionLifecycle,
  SessionState,
} from "./schemas";
import {
  readClaims,
  Sessions,
  isSessionLive,
  isTurnCut,
  turnIdOf,
  unansweredWake,
  wakeOpening,
} from "./sessions";

export const PRESENCE_CACHE_TTL: Duration.Duration = Duration.seconds(2);

// ============================================================================
// Page listings
// ============================================================================

const defaultKey = <S extends Schema.Top>(schema: S, value: S["Encoded"]) =>
  Schema.withDecodingDefaultKey(Effect.succeed(value))(schema);

const fallback = <S extends Schema.Top>(schema: S, value: S["Type"]) => {
  const caught = Schema.catchDecoding<S>(() => Effect.succeedSome(value))(schema);
  return Schema.withDecodingDefaultTypeKey<typeof caught>(Effect.succeed(value))(
    caught,
  );
};

const DEFAULT_COMPACT_ACTIVITY: ServedCompactActivity = {
  presence: "away",
  state: "idle",
  reason: null,
  intervention: null,
  detail: "",
  doing: null,
  counts: { running: 0, waiting: 0, stalled: 0, undelivered: 0 },
  ts: null,
  next_transition_at: null,
  step: null,
};

const QuestionRowSchema = Schema.Struct({
  id: Schema.String,
  kind: defaultKey(Schema.String, "widget"),
  title: defaultKey(Schema.NullOr(Schema.String), null),
  target: defaultKey(Schema.NullOr(Schema.String), null),
  thread: defaultKey(Schema.NullOr(Schema.String), null),
  offer: fallback(Schema.NullOr(OfferSchema), null),
});

const StoredPageListingSchema = Schema.fromJsonString(
  Schema.StructWithRest(
    Schema.Struct({
      page: Schema.NonEmptyString,
      server_id: Schema.String,
      url: Schema.String.pipe(Schema.check(Schema.makeFilter((u) => URL.canParse(u)))),
      title: fallback(Schema.String, "Untitled page"),
      claim_session: fallback(Schema.NullOr(Schema.String), null),
      session_name: fallback(Schema.NullOr(Schema.String), null),
      session_cwd: fallback(Schema.NullOr(Schema.String), null),
      turn: fallback(Schema.NullOr(Schema.String), null),
      agent: fallback(Schema.String, "Agent"),
      opened: fallback(Schema.Boolean, true),
      activity: fallback(ServedCompactActivity, DEFAULT_COMPACT_ACTIVITY),
      questions: fallback(Schema.Array(QuestionRowSchema), []),
      threads: fallback(ThreadsCountSchema, { open: 0, unread: 0 }),
      unread_threads: fallback(Schema.Array(UnreadThreadSchema), []),
    }),
    [Schema.Record(Schema.String, Schema.Unknown)],
  ),
);

const decodeStoredListing = Schema.decodeUnknownOption(StoredPageListingSchema);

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
  readonly raw: Readonly<Record<string, unknown>>;
  readonly listing: LivePageListing;
}

/**
 * Read one serving page's disposable listing from disk, substituting defaults
 * for missing or unreadable fields and preserving unknown fields from other
 * Leaf versions (`layer-registry.md`, "Page protocol"), while rejecting
 * unreadable `page`, `server_id`, or `url`.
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

  const parsed = decodeStoredListing(text);
  if (Option.isNone(parsed)) return undefined;
  const { page: rawPage, server_id: serverId, ...payload } = parsed.value;

  const page = yield* canonicalPath(rawPage).pipe(
    Effect.orElseSucceed(() => undefined),
  );
  if (page === undefined) return undefined;

  const pageKey = pathService.parse(filePath).name;
  const questionNames: Array<string> = [];
  for (const item of payload.questions) {
    if (item.title !== null && item.title.length > 0) {
      questionNames.push(item.title);
    }
  }

  const raw: Readonly<Record<string, unknown>> = {
    ...payload,
    page_key: pageKey,
  };

  const listing: LivePageListing = {
    page_key: pageKey,
    url: payload.url,
    title: payload.title,
    presence: payload.activity.presence,
    activity: payload.activity,
    questions: payload.questions.length,
    question_names: questionNames,
    threads: payload.threads,
  };

  return { page, serverId, raw, listing };
});

// ============================================================================
// Pure presence / fingerprint calculations
// ============================================================================

export interface LiveFacts {
  readonly listening: boolean;
  readonly unanswered_wake: string | null;
  readonly held?: HeldCall | null;
  readonly session_alive: boolean | null;
  readonly live_turn: LiveTurn | null;
  /** What the agent said of the call its open turn is making. */
  readonly doing: ServedDoing | null;
  readonly session_name: string | null;
  readonly input_wakes: boolean;
  /** Whether a process has the session open, so that a wake it couldn't take is sent
   *  again once one does. The page's server alone reads it. */
  readonly session_open: boolean;
}

/** What a page is served of `LiveFacts`. */
type ServedFacts = Omit<LiveFacts, "session_open">;

export interface PagePresence extends Omit<PresenceReading, "live_turn">, ServedFacts {
  readonly handoff: Readonly<{ readonly ts?: string }>;
  readonly cursor: number;
  readonly user_unacknowledged: number;
  readonly agent: string;
  readonly claim_session: string | null;
  readonly turn: string | null;
  readonly turn_closed: string | null;
  readonly turn_cut: boolean;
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

/** The ending token of a session's turn for wake/watch deduplication. */
export const turnEnding = (session: SessionLifecycle | null | undefined): string => {
  if (session === null || session === undefined) return "null@null";
  if (session.turn.kind === "open") {
    return `${session.turn.id}@${DateTime.formatIso(session.turn.openedAt)}`;
  }
  if (session.turn.kind === "closed") {
    return `${session.turn.id ?? "null"}@${DateTime.formatIso(session.turn.closedAt)}`;
  }
  return "null@null";
};

/**
 * Whether the last wake for what came since `ending` failed. Its retries keep the count,
 * so this holds until one of them opens a turn.
 */
const wakeFailed = (wake: NudgeBackoff | undefined, ending: string): boolean =>
  wake !== undefined && wake.ending === ending && wake.attempts > 0;

/**
 * The call an open dialog asks about. Claude Code dates a dialog as it opens, and only then
 * runs the hook that says its call, so one said earlier belongs to a dialog that is over, or
 * this dialog asks something else. Where two subagents ask at once it runs the hook for both
 * and keeps the first's date for the second dialog, so neither is named (measured at
 * 2.1.358).
 */
export const askedCall = (
  live: LiveTurn | null,
  state: SessionState | null | undefined,
): HeldCall | null => {
  if (live?.state !== "awaiting_user") return null;
  const opened = parseRfc3339DateTime(live.since);
  const [ask, another] = (state?.asks ?? []).filter(({ at }) =>
    Option.exists(opened, (since) => DateTime.isGreaterThanOrEqualTo(at, since)),
  );
  return ask && !another ? { call: ask.call } : null;
};

/** Stable 8-hex fingerprint of the facts a page is served. */
export const presenceFingerprint = (facts: ServedFacts): string =>
  sha256Hex(
    JSON.stringify([
      facts.listening,
      facts.unanswered_wake,
      facts.session_alive,
      facts.live_turn,
      facts.doing,
      facts.session_name,
      facts.input_wakes,
      facts.held,
    ]),
  ).slice(0, 8);

export { claimantTurn, nudgeDue, takesInput };

// ============================================================================
// Presence Context.Service (fresh/TTL-bounded)
// ============================================================================

export interface PresenceService {
  readonly liveFacts: (
    pageDir: string,
    resolved: ResolvedClaim | null,
    options?: { readonly process?: boolean | undefined },
  ) => Effect.Effect<LiveFacts, PlatformError.PlatformError>;
  readonly presence: (
    pageDir: string,
    events: ReadonlyArray<EventRecord>,
    options?: { readonly process?: boolean | undefined },
  ) => Effect.Effect<PagePresence, PlatformError.PlatformError>;
  readonly presenceFacts: (
    pageDir: string,
    events: ReadonlyArray<EventRecord>,
  ) => Effect.Effect<
    {
      readonly presence: PagePresence;
      readonly claim: ResolvedClaim | null;
      readonly live: LiveFacts;
    },
    PlatformError.PlatformError
  >;
  readonly claimantReading: (
    pageDir: string,
    events: ReadonlyArray<EventRecord>,
  ) => Effect.Effect<readonly [PagePresence, Turn], PlatformError.PlatformError>;
  /**
   * Works a page out before a transaction that reads its work, which then finds it
   * done unless the log moved meanwhile, so a person's send doesn't wait for it.
   */
  readonly readAhead: (pageDir: string) => Effect.Effect<void>;
  readonly readWork: (
    pageDir: string,
    events: ReadonlyArray<EventRecord>,
    options?: {
      readonly nowIso?: string | undefined;
      readonly preloaded?: LoadedRevision | null | undefined;
    },
  ) => Effect.Effect<PageWorkReading, RefusedError | PlatformError.PlatformError>;
  readonly sessionTurnRunning: (
    sessionId: string,
  ) => Effect.Effect<
    boolean,
    PlatformError.PlatformError | FileLockError | LockTimeoutError
  >;
  readonly presenceReading: (
    pageDir: string,
    filesStamp: string,
  ) => Effect.Effect<string, PlatformError.PlatformError>;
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
    ownPageDir: string,
  ) => Effect.Effect<
    ReadonlyArray<Readonly<Record<string, unknown>>>,
    PlatformError.PlatformError
  >;
  /**
   * Every page the state home knows: those in its own `pages/` and those a session claimed,
   * whether or not a server runs for them, and any other page whose server is up.
   */
  readonly knownPages: Effect.Effect<Set<string>>;
  /** How many pages other than `ownPageDir` the state home knows that no server has up. */
  readonly offlinePages: (
    ownPageDir: string,
  ) => Effect.Effect<number, PlatformError.PlatformError>;
  /** Single-file lookup for one neighbor listing by `page_key` (O(1)). */
  readonly otherPage: (
    ownPageDir: string,
    pageKey: string,
  ) => Effect.Effect<
    Readonly<Record<string, unknown>> | undefined,
    PlatformError.PlatformError
  >;
}

/** Whether a server currently holds `server.lock` for `pageDir`. */
const isUp = Effect.fn("presence.isUp")(function* (
  pageDir: string,
): Effect.fn.Return<boolean, never, Path.Path | FileLock> {
  const pathService = yield* Path.Path;
  const fileLock = yield* FileLock;
  return yield* fileLock.probeHeld(pathService.join(pageDir, SERVER_LOCK));
});

const decodeAnyJson = Schema.decodeUnknownOption(Schema.fromJsonString(Schema.Unknown));

/** Whether an unreadable listing file is corrupt or belongs to a dead/replaced server. */
const isDeadUnreadableListing = (filePath: string) =>
  Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem;
    const pathService = yield* Path.Path;
    const text = yield* fs
      .readFileString(filePath)
      .pipe(Effect.orElseSucceed(() => undefined));
    if (text === undefined) return false;
    const decoded = decodeAnyJson(text);
    if (Option.isNone(decoded)) return true;
    const parsed = decoded.value;
    if (
      typeof parsed !== "object" ||
      parsed === null ||
      !("page" in parsed) ||
      typeof parsed.page !== "string"
    ) {
      return false;
    }
    if (!(yield* isUp(parsed.page))) return true;
    if ("server_id" in parsed && typeof parsed.server_id === "string") {
      const heldId = yield* fs
        .readFileString(pathService.join(parsed.page, SERVER_LOCK))
        .pipe(Effect.orElseSucceed(() => undefined));
      if (heldId !== undefined && heldId !== parsed.server_id) return true;
    }
    return false;
  });

/** The listing each page that is up last published, removing those of pages that aren't. */
export const readNeighborCandidates: Effect.Effect<
  ReadonlyArray<PageListingCandidate>,
  PlatformError.PlatformError,
  FileSystem.FileSystem | Path.Path | FileLock | StateHome
> = Effect.gen(function* () {
  const fs = yield* FileSystem.FileSystem;
  const pathService = yield* Path.Path;
  const home = yield* StateHome;

  const names = yield* fs
    .readDirectory(home.pageListingsDir)
    .pipe(Effect.catchIf(isAbsentError, () => Effect.succeed([] as Array<string>)));
  const jsonFiles = names
    .filter((n) => n.endsWith(".json"))
    .sort()
    .map((n) => pathService.join(home.pageListingsDir, n));

  const results: Array<PageListingCandidate> = [];
  for (const filePath of jsonFiles) {
    const candidate = yield* readPageListing(filePath);
    if (candidate === undefined) {
      if (yield* isDeadUnreadableListing(filePath)) {
        yield* fs.remove(filePath, { force: true }).pipe(Effect.ignore);
      }
      continue;
    }
    if (yield* isUp(candidate.page)) results.push(candidate);
    else yield* fs.remove(filePath, { force: true }).pipe(Effect.ignore);
  }
  return results;
});

/** Verify that `candidate`'s `server.lock` is held by its recorded `serverId`. */
export const verifyLiveCandidate = Effect.fn("presence.verifyLiveCandidate")(function* (
  candidate: PageListingCandidate,
): Effect.fn.Return<
  PageListingCandidate | undefined,
  never,
  FileSystem.FileSystem | Path.Path | FileLock
> {
  const fs = yield* FileSystem.FileSystem;
  const pathService = yield* Path.Path;
  const fileLock = yield* FileLock;

  return yield* Effect.gen(function* () {
    const serverLock = pathService.join(candidate.page, SERVER_LOCK);
    if (!(yield* fileLock.probeHeld(serverLock))) return undefined;
    const heldId = yield* fs.readFileString(serverLock);
    return heldId === candidate.serverId ? candidate : undefined;
  }).pipe(Effect.orElseSucceed(() => undefined));
});

class PresenceCacheKey extends Data.Class<{
  readonly pageDir: string;
  readonly filesStamp: string;
  readonly leaseStamp: string;
  readonly resolved: ResolvedClaim | null;
}> {
  [Equal.symbol](that: Equal.Equal): boolean {
    return (
      that instanceof PresenceCacheKey &&
      this.pageDir === that.pageDir &&
      this.filesStamp === that.filesStamp &&
      this.leaseStamp === that.leaseStamp
    );
  }

  [Hash.symbol](): number {
    return Hash.structureKeys(this, ["pageDir", "filesStamp", "leaseStamp"]);
  }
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
    | RevisionCache
    | StateHome
    | Sessions
    | Harnesses
    | Claims
    | PageServices
  > = Layer.effect(
    Presence,
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem;
      const pathService = yield* Path.Path;
      const leases = yield* Leases;
      const home = yield* StateHome;
      const sessions = yield* Sessions;
      const harnesses = yield* Harnesses;
      const claims = yield* Claims;
      const pageServices = yield* PageServices;

      const provide = yield* providing(
        FileSystem.FileSystem,
        Path.Path,
        RevisionCache,
        FileLock,
        StateHome,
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
      ): Effect.fn.Return<LiveFacts, PlatformError.PlatformError> {
        const withProcess = options?.process ?? true;
        const active =
          resolved !== null && (yield* claims.isActive(resolved)) ? resolved : null;
        const activeHarness =
          active !== null ? harnesses.fromClaim(active.claim, active.session) : null;
        const liveTurn =
          activeHarness !== null ? yield* harnesses.liveTurn(activeHarness) : null;
        const turn = active?.session?.turn;
        const doing =
          activeHarness !== null && turn?.kind === "open"
            ? yield* harnesses.doing(activeHarness, turn.openedAt)
            : null;

        const [listening, sessionState, sessionName, inputWakes, open] =
          yield* Effect.all(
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
              activeHarness !== null
                ? harnesses.sessionOpen(activeHarness)
                : Effect.succeed(false),
            ],
            { concurrency: "unbounded" },
          );

        const now = yield* DateTime.now;
        const wake =
          active !== null && active.session !== null
            ? (unansweredWake(active.session, sessionState, liveTurn, now) ?? null)
            : null;
        const opening =
          active !== null && wakeOpening(active.session, sessionState, liveTurn, now);
        // A retry of a wake that failed has yet to show it can start the session.
        const failed =
          active !== null &&
          wakeFailed(
            sessionState?.nudgeBackoff?.[pageKeyOfCanonical(active.claim.page)],
            turnEnding(active.session),
          );

        let servedTurn: LiveTurn | null = null;
        if (liveTurn !== null) {
          const { starting: _starting, ...turn } = liveTurn;
          servedTurn = turn;
        }

        return {
          listening,
          unanswered_wake: wake,
          session_alive: resolved !== null ? active !== null : null,
          live_turn: servedTurn,
          doing,
          held: askedCall(liveTurn, sessionState) ?? sessionState?.refused ?? null,
          session_name: sessionName,
          input_wakes: !failed && (inputWakes || opening),
          session_open: open,
        };
      });

      const presenceFull = Effect.fn("Presence.presence")(function* (
        pageDir: string,
        events: ReadonlyArray<EventRecord>,
        options?: { readonly process?: boolean | undefined },
      ): Effect.fn.Return<
        {
          readonly presence: PagePresence;
          readonly claim: ResolvedClaim | null;
          readonly live: LiveFacts;
        },
        PlatformError.PlatformError
      > {
        const withProcess = options?.process ?? true;
        const handed = withProcess ? handoff(events) : {};
        const resolved = withProcess ? yield* claims.read(pageDir) : null;
        const live = yield* liveFacts(pageDir, resolved, {
          process: withProcess,
        });
        const { session_open: _open, ...facts } = live;
        const active = facts.session_alive === true ? resolved : null;
        const activeHarness =
          active !== null ? harnesses.fromClaim(active.claim, active.session) : null;
        const turnTakesInput =
          activeHarness !== null
            ? yield* harnesses.turnTakesInput(activeHarness)
            : false;

        const cursor = acknowledged(events);
        const userUnacknowledged = unacknowledged(events, cursor).filter(
          (e) => e.author === "user",
        ).length;

        const session = resolved?.session ?? null;
        const turn = turnIdOf(session);
        const turnOpened =
          session !== null &&
          session.turn.kind !== "unstarted" &&
          session.turn.openedAt !== null
            ? DateTime.formatIso(session.turn.openedAt)
            : null;
        const turnClosed =
          session !== null && session.turn.kind === "closed"
            ? DateTime.formatIso(session.turn.closedAt)
            : null;

        return {
          presence: {
            handoff: handed,
            ...facts,
            cursor,
            user_unacknowledged: userUnacknowledged,
            agent: pageAgent(resolved, events),
            claim_session: resolved?.claim.id ?? null,
            turn,
            turn_closed: turnClosed,
            turn_cut: isTurnCut(session) || live.live_turn?.cut === true,
            turn_opened: turnOpened,
            session_began:
              session !== null ? DateTime.formatIso(session.beganAt) : null,
            claimed_at:
              resolved !== null ? DateTime.formatIso(resolved.claim.ts) : null,
            turn_takes_input: turnTakesInput,
            session_cwd: resolved?.claim.cwd ?? null,
          },
          claim: resolved,
          live,
        };
      });

      const presence: PresenceService["presence"] = (pageDir, events, options) =>
        Effect.map(presenceFull(pageDir, events, options), (r) => r.presence);

      const presenceFacts: PresenceService["presenceFacts"] = (pageDir, events) =>
        presenceFull(pageDir, events);

      const claimantReading = Effect.fn("Presence.claimantReading")(function* (
        pageDir: string,
        events: ReadonlyArray<EventRecord>,
      ): Effect.fn.Return<readonly [PagePresence, Turn], PlatformError.PlatformError> {
        const present = yield* presence(pageDir, events);
        const now = yield* DateTime.now;
        return [present, claimantTurn(present, events, now)] as const;
      });

      const readWork: PresenceService["readWork"] = Effect.fn("Presence.readWork")(
        function* (pageDir, events, options) {
          const present = yield* presence(pageDir, events);
          return yield* readPageWork(pageDir, events, present, options);
        },
        // A log of another shape fails its own page, not every page the session holds.
        (reading, pageDir) =>
          Effect.catchDefect(reading, (defect) =>
            pageUnreadable(String(defect), pageDir),
          ),
        provide,
      );

      const readAhead: PresenceService["readAhead"] = Effect.fn("Presence.readAhead")(
        function* (pageDir) {
          const log = yield* readPageLog(pageDir);
          if (log !== undefined) yield* readWork(log.pageDir, log.events);
        },
        (reading) => Effect.ignore(reading),
        provide,
      );

      const sessionTurnRunning: PresenceService["sessionTurnRunning"] = Effect.fn(
        "Presence.sessionTurnRunning",
      )(function* (sessionId) {
        const held = yield* claims.held(sessionId);
        if (held.length === 0) return false;
        const now = yield* DateTime.now;
        for (const resolved of held) {
          const events = yield* readEvents(resolved.claim.page).pipe(
            Effect.orElseSucceed((): ReadonlyArray<EventRecord> => []),
          );
          const present = yield* presence(resolved.claim.page, events);
          if (claimantTurn(present, events, now).running) return true;
        }
        return false;
      }, provide);

      const leaseStampFor = (
        pageDir: string,
        resolved: ResolvedClaim | null,
      ): Effect.Effect<string> =>
        Effect.gen(function* () {
          const leasePath =
            resolved !== null && isSessionLive(resolved.session)
              ? home.sessionLeasePath(resolved.claim.id, "wait")
              : pathService.join(pageDir, WAITER_LOCK);
          const info = yield* fs
            .stat(leasePath)
            .pipe(Effect.catchIf(isAbsentError, () => Effect.undefined));
          if (info === undefined) return "none";
          const mtime = Option.getOrUndefined(info.mtime)?.getTime() ?? 0;
          return `${String(info.size)}:${String(mtime)}`;
        }).pipe(Effect.orElseSucceed(() => ""));

      const presenceCache = yield* Cache.makeWith(
        (key: PresenceCacheKey) =>
          Effect.map(liveFacts(key.pageDir, key.resolved), presenceFingerprint),
        {
          capacity: 128,
          timeToLive: (exit) =>
            Exit.isFailure(exit) ? Duration.zero : PRESENCE_CACHE_TTL,
        },
      );

      const presenceReading: PresenceService["presenceReading"] = Effect.fn(
        "Presence.presenceReading",
      )(function* (pageDir, filesStamp) {
        const resolved = yield* claims.read(pageDir);
        const leaseStamp = yield* leaseStampFor(pageDir, resolved);
        return yield* Cache.get(
          presenceCache,
          new PresenceCacheKey({ pageDir, filesStamp, leaseStamp, resolved }),
        );
      });

      const neighborCandidates: PresenceService["neighborCandidates"] =
        provide(readNeighborCandidates);

      const livePages: PresenceService["livePages"] = Effect.fn("Presence.livePages")(
        function* (among) {
          let candidates: ReadonlyArray<PageListingCandidate>;
          if (among !== undefined) {
            const targeted: Array<PageListingCandidate> = [];
            for (const pageDir of [...among].sort()) {
              let candidate = yield* readPageListing(home.pageListingPath(pageDir));
              if (candidate === undefined) {
                const canonicalDir = yield* canonicalPath(pageDir).pipe(
                  Effect.orElseSucceed(() => pageDir),
                );
                if (canonicalDir !== pageDir) {
                  candidate = yield* readPageListing(
                    home.pageListingPath(canonicalDir),
                  );
                }
              }
              if (candidate !== undefined && (yield* isUp(candidate.page)))
                targeted.push(candidate);
            }
            candidates = targeted;
          } else {
            candidates = yield* neighborCandidates;
          }

          const live: Array<readonly [string, LivePageListing]> = [];
          const seen = new Set<string>();

          for (const candidate of candidates) {
            if (seen.has(candidate.page)) continue;
            seen.add(candidate.page);
            live.push([candidate.page, candidate.listing] as const);
          }
          return live;
        },
        provide,
      );

      const otherPages: PresenceService["otherPages"] = Effect.fn(
        "Presence.otherPages",
      )(function* (ownPageDir) {
        const ownCanonical = yield* canonicalPath(ownPageDir);
        const candidates = yield* neighborCandidates;
        const results: Array<Readonly<Record<string, unknown>>> = [];
        for (const candidate of candidates) {
          if (candidate.page === ownCanonical) continue;
          if (yield* pageServices.isPreview(candidate.page)) continue;
          results.push(candidate.raw);
        }
        results.sort((a, b) => {
          const ta = String(a["title"] ?? "").toLowerCase();
          const tb = String(b["title"] ?? "").toLowerCase();
          return ta < tb ? -1 : ta > tb ? 1 : 0;
        });
        return results;
      }, provide);

      const knownPages: PresenceService["knownPages"] = Effect.gen(function* () {
        const none = Effect.orElseSucceed((): ReadonlyArray<string> => []);
        // `pages/` can hold a stray file, or a folder that isn't a page.
        const own = yield* fs.readDirectory(home.pagesDir).pipe(
          Effect.map((names) =>
            names.map((name) => pathService.join(home.pagesDir, name)),
          ),
          none,
          Effect.flatMap(
            Effect.filter((page) =>
              initialized(page).pipe(Effect.orElseSucceed(() => false)),
            ),
          ),
        );
        // `Claims.list` would end the claim on a page that is gone, which a reading mustn't.
        const claimed = yield* readClaims(home).pipe(
          Effect.map((found) => found.map(({ claim }) => claim.page)),
          none,
          Effect.flatMap(Effect.filter((page) => pageExists(page))),
        );
        const up = yield* neighborCandidates.pipe(
          Effect.map((candidates) => candidates.map(({ page }) => page)),
          none,
        );
        return new Set(
          yield* Effect.forEach([...own, ...claimed, ...up], (page) =>
            canonicalPath(page).pipe(Effect.orElseSucceed(() => page)),
          ),
        );
      }).pipe(provide);

      const offlinePages: PresenceService["offlinePages"] = Effect.fn(
        "Presence.offlinePages",
      )(function* (ownPageDir) {
        const offline = yield* knownPages;
        offline.delete(yield* canonicalPath(ownPageDir));
        for (const { page } of yield* neighborCandidates) offline.delete(page);
        return offline.size;
      }, provide);

      const otherPage: PresenceService["otherPage"] = Effect.fn("Presence.otherPage")(
        function* (ownPageDir, pageKey) {
          if (
            pageKey.length === 0 ||
            pageKey === "." ||
            pageKey === ".." ||
            pageKey.includes("/") ||
            pageKey.includes("\\")
          ) {
            return undefined;
          }
          const ownCanonical = yield* canonicalPath(ownPageDir);
          const candidate = yield* readPageListing(
            pathService.join(home.pageListingsDir, `${pageKey}.json`),
          );
          if (
            candidate === undefined ||
            candidate.page === ownCanonical ||
            pageKey !== pageKeyOfCanonical(candidate.page)
          ) {
            return undefined;
          }
          if (yield* pageServices.isPreview(candidate.page)) return undefined;
          if (!(yield* isUp(candidate.page))) return undefined;
          return candidate.raw;
        },
        provide,
      );

      return Presence.of({
        liveFacts,
        presence,
        presenceFacts,
        claimantReading,
        readAhead,
        readWork,
        sessionTurnRunning,
        presenceReading,
        neighborCandidates,
        livePages,
        otherPages,
        knownPages,
        offlinePages,
        otherPage,
      });
    }),
  );
}

export interface UnlistedPageStatus {
  readonly listing: LivePageListing | undefined;
  /** The running server of a page that has published no listing. */
  readonly server:
    | { readonly service: ServiceRecord; readonly url: string }
    | undefined;
}

/**
 * Listing/URL status for a page that had no live listing when `livePages` ran
 * (`presence.unlisted_page_status`).
 */
export const unlistedPageStatus = Effect.fn("presence.unlistedPageStatus")(function* (
  canonicalPageDir: string,
): Effect.fn.Return<
  UnlistedPageStatus,
  RecordCorruptError | PlatformError.PlatformError,
  FileSystem.FileSystem | Path.Path | FileLock | StateHome | PageServices
> {
  const home = yield* StateHome;
  const pageServices = yield* PageServices;
  // O(1) direct check for a listing published after the initial scan.
  const candidate = yield* readPageListing(home.pageListingPath(canonicalPageDir));
  if (candidate !== undefined && candidate.page === canonicalPageDir) {
    const verified = yield* verifyLiveCandidate(candidate);
    if (verified !== undefined) {
      return { listing: verified.listing, server: undefined };
    }
  }
  const service = yield* pageServices.runningServer(canonicalPageDir);
  const token = service !== undefined ? yield* pageServices.readHostKey : undefined;
  return {
    listing: undefined,
    server:
      service !== undefined && token !== undefined
        ? {
            service,
            url: pageUrl(canonicalPageDir, service.host, service.port, token),
          }
        : undefined,
  };
});
