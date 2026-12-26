/**
 * Fresh/TTL-bounded page presence, neighbor listings, claimant turn activity,
 * and page debt readings backed by `server/records/activity.ts` and
 * `server/records/events.ts`.
 *
 * Uses Effect `Cache` bounded at 2 seconds (`PRESENCE_CACHE_TTL`) on top of
 * `Harnesses`'s 1s-TTL readers, suitable for long-lived page servers.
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
import { Leases, SERVER_LOCK, SERVING_LOCK, WAITER_LOCK } from "../platform/leases";
import type { RefusedError } from "../platform/refusals";
import {
  type PresenceReading,
  type Turn,
  claimantTurn,
  handover,
  nudgeDue,
  takesInput,
} from "../records/activity";
import {
  type EventRecord,
  UNNAMED_AGENT,
  acknowledged,
  readEvents,
  readPageLog,
  unacknowledged,
} from "../records/events";
import { PageServices, pageUrl } from "../serving/service-record";
import {
  type LoadedRevision,
  pageUnreadable,
  type RevisionCache,
} from "../source/revisions";
import { canonicalPath, isAbsentError } from "../storage/files";
import type { RecordCorruptError } from "../storage/records";
import { StateHome, sha256Hex } from "../storage/state-home";
import { Claims } from "./claims";
import { Harnesses } from "./harnesses/index";
import { type PageWorkReading, readPageWork } from "./page-ops";
import type { LiveTurn, ResolvedClaim, SessionLifecycle } from "./schemas";
import { Sessions, isSessionLive, unansweredWake } from "./sessions";

export const PRESENCE_CACHE_TTL: Duration.Duration = Duration.seconds(2);

// ============================================================================
// Page listings
// ============================================================================

const NonNegativeInt = Schema.Int.pipe(Schema.check(Schema.isGreaterThanOrEqualTo(0)));

const ThreadsCountSchema = Schema.Struct({
  open: NonNegativeInt,
  unread: NonNegativeInt,
});

const ActivityCountsSchema = Schema.Struct({
  running: Schema.Int,
  waiting: Schema.Int,
  stalled: Schema.Int,
  undelivered: Schema.Int,
});

const StallReasonSchema = Schema.Literals(["stopped", "quiet", "undelivered"]);
const WorkKindSchema = Schema.Literals(["working", "terminal"]);

const CompactActivityBaseFields = {
  detail: Schema.String,
  counts: ActivityCountsSchema,
  ts: Schema.NullOr(Schema.String),
  next_transition_at: Schema.NullOr(Schema.String),
};

const CompactActivitySchema = Schema.Union([
  Schema.Struct({
    ...CompactActivityBaseFields,
    presence: Schema.Literals(["here", "away"]),
    state: Schema.Literal("running"),
    reason: Schema.Null,
    intervention: Schema.NullOr(Schema.Literal("terminal")),
    observed: Schema.String,
    observed_kind: Schema.NullOr(WorkKindSchema),
  }),
  Schema.Struct({
    ...CompactActivityBaseFields,
    presence: Schema.Literals(["here", "away", "gone"]),
    state: Schema.Literal("stalled"),
    reason: StallReasonSchema,
    intervention: Schema.NullOr(Schema.Literals(["nudge", "reclaim"])),
    observed: Schema.Literal(""),
    observed_kind: Schema.Null,
  }),
  Schema.Struct({
    ...CompactActivityBaseFields,
    presence: Schema.Literals(["here", "away", "gone"]),
    state: Schema.Literal("waiting"),
    reason: Schema.Null,
    intervention: Schema.NullOr(Schema.Literal("reclaim")),
    observed: Schema.Literal(""),
    observed_kind: Schema.Null,
  }),
  Schema.Struct({
    ...CompactActivityBaseFields,
    presence: Schema.Literals(["here", "away", "gone"]),
    state: Schema.Literal("idle"),
    reason: Schema.Null,
    intervention: Schema.Null,
    observed: Schema.Literal(""),
    observed_kind: Schema.Null,
  }),
]);

const QuestionRowSchema = Schema.Struct({
  id: Schema.String,
  kind: Schema.String,
  title: Schema.NullOr(Schema.String),
  target: Schema.NullOr(Schema.String),
  thread: Schema.NullOr(Schema.String),
});

const UnreadThreadSchema = Schema.Struct({
  id: Schema.String,
  title: Schema.NullOr(Schema.String),
  last_unread: Schema.String,
});

const DEFAULT_COMPACT_ACTIVITY: typeof CompactActivitySchema.Type = {
  presence: "away",
  state: "idle",
  reason: null,
  intervention: null,
  detail: "",
  observed: "",
  observed_kind: null,
  counts: { running: 0, waiting: 0, stalled: 0, undelivered: 0 },
  ts: null,
  next_transition_at: null,
};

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
const decodeString = Schema.decodeUnknownOption(Schema.String);
const decodeNullableString = Schema.decodeUnknownOption(Schema.NullOr(Schema.String));
const decodeCompactActivity = Schema.decodeUnknownOption(CompactActivitySchema);
const decodeQuestionRow = Schema.decodeUnknownOption(QuestionRowSchema);
const decodeThreads = Schema.decodeUnknownOption(ThreadsCountSchema);
const decodeUnreadThreads = Schema.decodeUnknownOption(
  Schema.Array(UnreadThreadSchema),
);

const normalizeCompactActivity = (raw: unknown): typeof CompactActivitySchema.Type => {
  if (typeof raw !== "object" || raw === null || Array.isArray(raw)) {
    return DEFAULT_COMPACT_ACTIVITY;
  }
  return Option.getOrElse(
    decodeCompactActivity({ ...DEFAULT_COMPACT_ACTIVITY, ...raw }),
    () => DEFAULT_COMPACT_ACTIVITY,
  );
};

const normalizeQuestions = (
  raw: unknown,
): ReadonlyArray<typeof QuestionRowSchema.Type> => {
  if (!Array.isArray(raw)) return [];
  const rows: Array<typeof QuestionRowSchema.Type> = [];
  for (const item of raw) {
    if (typeof item !== "object" || item === null || Array.isArray(item)) {
      return [];
    }
    const decoded = decodeQuestionRow({
      kind: "widget",
      title: null,
      target: null,
      thread: null,
      ...item,
    });
    if (Option.isNone(decoded)) return [];
    rows.push(decoded.value);
  }
  return rows;
};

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
  readonly filePath: string;
  readonly raw: Readonly<Record<string, unknown>>;
  readonly listing: LivePageListing;
}

/**
 * Read one serving page's disposable listing from disk, substituting the
 * schema's default for each field that is missing or carries an unreadable
 * foreign shape (`page_listings.read_page_listing`), while rejecting unreadable
 * `page`, `server_id`, or `url`.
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

  const pageKey = pathService.parse(filePath).name;
  const title = Option.getOrElse(decodeString(stored["title"]), () => "Untitled page");
  const claimSession = Option.getOrElse(
    decodeNullableString(stored["claim_session"]),
    () => null,
  );
  const sessionName = Option.getOrElse(
    decodeNullableString(stored["session_name"]),
    () => null,
  );
  const sessionCwd = Option.getOrElse(
    decodeNullableString(stored["session_cwd"]),
    () => null,
  );
  const agent = Option.getOrElse(decodeString(stored["agent"]), () => "Agent");
  const activity = normalizeCompactActivity(stored["activity"]);
  const questions = normalizeQuestions(stored["questions"]);
  const threads = Option.getOrElse(decodeThreads(stored["threads"]), () => ({
    open: 0,
    unread: 0,
  }));
  const unreadThreads = Option.getOrElse(
    decodeUnreadThreads(stored["unread_threads"]),
    () => [],
  );

  const questionNames: Array<string> = [];
  for (const item of questions) {
    if (typeof item.title === "string" && item.title.length > 0) {
      questionNames.push(item.title);
    }
  }

  const { page: _page, server_id: _sid, ...extraFields } = stored;
  const raw: Readonly<Record<string, unknown>> = {
    ...extraFields,
    page_key: pageKey,
    url: stored.url,
    title,
    claim_session: claimSession,
    session_name: sessionName,
    session_cwd: sessionCwd,
    agent,
    activity,
    questions,
    threads,
    unread_threads: unreadThreads,
  };

  const listing: LivePageListing = {
    page_key: pageKey,
    url: stored.url,
    title,
    presence: activity.presence,
    activity,
    questions: questions.length,
    question_names: questionNames,
    threads: { open: threads.open, unread: threads.unread },
  };

  return { page, serverId: stored.server_id, filePath, raw, listing };
});

// ============================================================================
// Pure presence / fingerprint calculations
// ============================================================================

export interface LiveFacts {
  readonly listening: boolean;
  readonly unanswered_wake: string | null;
  readonly session_alive: boolean | null;
  readonly live_turn: LiveTurn | null;
  readonly session_name: string | null;
  readonly input_wakes: boolean;
}

export interface PagePresence extends Omit<PresenceReading, "live_turn">, LiveFacts {
  readonly handover: Readonly<{ readonly ts?: string }>;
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

/** Stable 8-hex fingerprint of `LiveFacts`. */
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

export { claimantTurn, nudgeDue, takesInput };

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
    readonly [PagePresence, Turn],
    RecordCorruptError | PlatformError.PlatformError
  >;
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
  ) => Effect.Effect<
    PageWorkReading,
    RefusedError | RecordCorruptError | PlatformError.PlatformError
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
  readonly verifyLiveCandidate: (
    candidate: PageListingCandidate,
    pruneStale: boolean,
  ) => Effect.Effect<PageListingCandidate | undefined>;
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

      const withFsPath = Effect.provideContext(
        yield* Effect.context<FileSystem.FileSystem | Path.Path | RevisionCache>(),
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
      ): Effect.fn.Return<
        PagePresence,
        RecordCorruptError | PlatformError.PlatformError
      > {
        const withProcess = options?.process ?? true;
        const handed = withProcess ? handover(events) : {};
        const resolved = withProcess ? yield* claims.read(pageDir) : null;
        const facts = yield* liveFacts(pageDir, resolved, { process: withProcess });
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
        const turn =
          session !== null && session.turn.kind !== "unstarted"
            ? session.turn.id
            : null;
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
          handover: handed,
          ...facts,
          cursor,
          user_unacknowledged: userUnacknowledged,
          agent: pageAgent(resolved, events),
          claim_session: resolved?.claim.id ?? null,
          turn,
          turn_closed: turnClosed,
          turn_opened: turnOpened,
          session_began: session !== null ? DateTime.formatIso(session.beganAt) : null,
          claimed_at: resolved !== null ? DateTime.formatIso(resolved.claim.ts) : null,
          turn_takes_input: turnTakesInput,
          session_cwd: resolved?.claim.cwd ?? null,
        };
      });

      const claimantReading = Effect.fn("Presence.claimantReading")(function* (
        pageDir: string,
        events: ReadonlyArray<EventRecord>,
      ): Effect.fn.Return<
        readonly [PagePresence, Turn],
        RecordCorruptError | PlatformError.PlatformError
      > {
        const present = yield* presence(pageDir, events);
        const now = yield* DateTime.now;
        return [present, claimantTurn(present, events, now)] as const;
      });

      const readWork = Effect.fn("Presence.readWork")(
        function* (
          pageDir: string,
          events: ReadonlyArray<EventRecord>,
          options?: {
            readonly nowIso?: string | undefined;
            readonly preloaded?: LoadedRevision | null | undefined;
          },
        ): Effect.fn.Return<
          PageWorkReading,
          RefusedError | RecordCorruptError | PlatformError.PlatformError
        > {
          const present = yield* presence(pageDir, events);
          return yield* withFsPath(readPageWork(pageDir, events, present, options));
        },
        // A log of another shape fails its own page, not every page the session holds.
        (reading, pageDir) =>
          Effect.catchDefect(reading, (defect) =>
            Effect.fail(pageUnreadable(String(defect), pageDir)),
          ),
      );

      const readAhead = Effect.fn("Presence.readAhead")(
        function* (pageDir: string) {
          const log = yield* withFsPath(readPageLog(pageDir));
          if (log !== undefined) yield* readWork(log.pageDir, log.events);
        },
        (reading) => Effect.ignore(reading),
      );

      const sessionTurnRunning = Effect.fn("Presence.sessionTurnRunning")(function* (
        sessionId: string,
      ): Effect.fn.Return<
        boolean,
        | RecordCorruptError
        | PlatformError.PlatformError
        | FileLockError
        | LockTimeoutError
      > {
        const held = yield* claims.held(sessionId);
        if (held.length === 0) return false;
        const now = yield* DateTime.now;
        for (const resolved of held) {
          const events = yield* withFsPath(readEvents(resolved.claim.page)).pipe(
            Effect.orElseSucceed((): ReadonlyArray<EventRecord> => []),
          );
          const present = yield* presence(resolved.claim.page, events);
          if (claimantTurn(present, events, now).running) return true;
        }
        return false;
      });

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

      const pendingResolved = new Map<string, ResolvedClaim | null>();
      const presenceCache = yield* Cache.make({
        capacity: 128,
        timeToLive: PRESENCE_CACHE_TTL,
        lookup: (key: string) => {
          const pageDir = key.slice(0, key.indexOf("\0"));
          return Effect.gen(function* () {
            const hasPending = pendingResolved.has(key);
            const resolved = hasPending
              ? (pendingResolved.get(key) ?? null)
              : yield* claims.read(pageDir);
            const facts = yield* liveFacts(pageDir, resolved);
            return presenceFingerprint(facts);
          });
        },
      });

      const presenceReading = Effect.fn("Presence.presenceReading")(function* (
        pageDir: string,
        filesStamp: string,
      ): Effect.fn.Return<string, RecordCorruptError | PlatformError.PlatformError> {
        const resolved = yield* claims.read(pageDir);
        const lStamp = yield* leaseStampFor(pageDir, resolved);
        const key = `${pageDir}\0${filesStamp}\0${lStamp}`;
        pendingResolved.set(key, resolved);
        return yield* Cache.get(presenceCache, key).pipe(
          Effect.ensuring(Effect.sync(() => pendingResolved.delete(key))),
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
        const jsonFiles = names
          .filter((n) => n.endsWith(".json"))
          .sort()
          .map((n) => pathService.join(home.pageListingsDir, n));

        const results: Array<PageListingCandidate> = [];
        for (const filePath of jsonFiles) {
          const candidate = yield* withFsPath(readPageListing(filePath));
          if (candidate !== undefined) results.push(candidate);
        }
        return results;
      });

      const verifyLiveCandidate = Effect.fn("Presence.verifyLiveCandidate")(function* (
        candidate: PageListingCandidate,
        pruneStale: boolean,
      ): Effect.fn.Return<PageListingCandidate | undefined> {
        return yield* Effect.gen(function* () {
          const serverLock = pathService.join(candidate.page, SERVER_LOCK);
          if (yield* fileLock.probeHeld(serverLock)) {
            const heldId = yield* fs.readFileString(serverLock);
            return heldId === candidate.serverId ? candidate : undefined;
          }
          if (
            pruneStale &&
            !(yield* fileLock.probeHeld(pathService.join(candidate.page, SERVING_LOCK)))
          ) {
            yield* fs.remove(candidate.filePath, { force: true }).pipe(Effect.ignore);
          }
          return undefined;
        }).pipe(Effect.orElseSucceed(() => undefined));
      });

      const livePages = Effect.fn("Presence.livePages")(function* (
        among?: ReadonlySet<string>,
      ): Effect.fn.Return<
        ReadonlyArray<readonly [string, LivePageListing]>,
        PlatformError.PlatformError
      > {
        let candidates: ReadonlyArray<PageListingCandidate>;
        if (among !== undefined) {
          const targeted: Array<PageListingCandidate> = [];
          for (const pageDir of [...among].sort()) {
            let candidate = yield* withFsPath(
              readPageListing(home.pageListingPath(pageDir)),
            );
            if (candidate === undefined) {
              const canonicalDir = yield* withFsPath(canonicalPath(pageDir)).pipe(
                Effect.orElseSucceed(() => pageDir),
              );
              if (canonicalDir !== pageDir) {
                candidate = yield* withFsPath(
                  readPageListing(home.pageListingPath(canonicalDir)),
                );
              }
            }
            if (candidate !== undefined) targeted.push(candidate);
          }
          candidates = targeted;
        } else {
          candidates = yield* neighborCandidates;
        }

        const live: Array<readonly [string, LivePageListing]> = [];
        const seen = new Set<string>();

        for (const candidate of candidates) {
          if (seen.has(candidate.page)) continue;
          const serverLock = pathService.join(candidate.page, SERVER_LOCK);
          const servingLock = pathService.join(candidate.page, SERVING_LOCK);
          const [held, changing] = yield* Effect.all([
            fileLock.probeHeld(serverLock),
            fileLock.probeHeld(servingLock),
          ]);
          if (!held && !changing) continue;
          seen.add(candidate.page);
          live.push([candidate.page, candidate.listing] as const);
        }
        return live;
      });

      const otherPages = Effect.fn("Presence.otherPages")(function* (
        ownPageDir: string,
      ): Effect.fn.Return<
        ReadonlyArray<Readonly<Record<string, unknown>>>,
        PlatformError.PlatformError
      > {
        const ownCanonical = yield* withFsPath(canonicalPath(ownPageDir));
        const candidates = yield* neighborCandidates;
        const results: Array<Readonly<Record<string, unknown>>> = [];
        for (const candidate of candidates) {
          const verified = yield* verifyLiveCandidate(candidate, true);
          if (verified !== undefined && verified.page !== ownCanonical) {
            results.push(verified.raw);
          }
        }
        results.sort((a, b) => {
          const ta = String(a["title"] ?? "").toLowerCase();
          const tb = String(b["title"] ?? "").toLowerCase();
          return ta < tb ? -1 : ta > tb ? 1 : 0;
        });
        return results;
      });

      return Presence.of({
        liveFacts,
        presence,
        claimantReading,
        readAhead,
        readWork,
        sessionTurnRunning,
        presenceReading,
        neighborCandidates,
        verifyLiveCandidate,
        livePages,
        otherPages,
      });
    }),
  );
}

export interface UnlistedPageStatus {
  readonly listing: LivePageListing | undefined;
  readonly restarting: boolean;
  readonly url: string | null;
}

/**
 * Listing/restarting/URL status for a page that had no live listing when
 * `livePages` ran (`presence.unlisted_page_status`).
 */
export const unlistedPageStatus = Effect.fn("presence.unlistedPageStatus")(function* (
  canonicalPageDir: string,
): Effect.fn.Return<
  UnlistedPageStatus,
  RecordCorruptError | PlatformError.PlatformError,
  FileSystem.FileSystem | Path.Path | StateHome | Presence | PageServices
> {
  const home = yield* StateHome;
  const presence = yield* Presence;
  const pageServices = yield* PageServices;
  // O(1) direct check for a listing published after the initial scan.
  const candidate = yield* readPageListing(home.pageListingPath(canonicalPageDir));
  if (candidate !== undefined && candidate.page === canonicalPageDir) {
    const verified = yield* presence.verifyLiveCandidate(candidate, false);
    if (verified !== undefined) {
      return {
        listing: verified.listing,
        restarting: false,
        url: verified.listing.url,
      };
    }
  }
  const service =
    (yield* pageServices.runningServer(canonicalPageDir)) ??
    (yield* pageServices.restartingService(canonicalPageDir));
  if (service !== undefined) {
    const token = yield* pageServices.readHostKey;
    const url =
      token !== undefined
        ? pageUrl(canonicalPageDir, service.host, service.port, token)
        : null;
    return { listing: undefined, restarting: true, url };
  }
  return { listing: undefined, restarting: false, url: null };
});
