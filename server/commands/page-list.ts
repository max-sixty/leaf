/**
 * `leaf page list` CLI command, page-listing reader, and latest-revision title
 * extraction (`src/leaf/agents/page_listings.py`, `src/leaf/agents/presence.py`,
 * `src/leaf/source/revision_artifact.py`, `src/leaf/commands/cli.py`).
 */
import { BunHttpClient } from "@effect/platform-bun";
import {
  Console,
  Effect,
  FileSystem,
  Layer,
  Option,
  Path,
  type PlatformError,
  Predicate,
  Schema,
} from "effect";
import { Command } from "effect/cli";
import type { HttpClient } from "effect/http";
import * as parse5 from "parse5";
import {
  claimIsActive,
  hostKey,
  pageUrl,
  type ResolvedClaim,
  resolvedClaims,
  restartingService,
  runningServer,
  SERVER_LOCK,
  SERVING_LOCK,
} from "../agents/claims";
import {
  claimHarness,
  createHarnessReadCache,
  type HarnessReadCache,
} from "../agents/harnesses";
import {
  FileLock,
  type FileLockError,
  type LockTimeoutError,
} from "../platform/file-lock";
import { ProcessInfo } from "../platform/process-info";
import { jsonlLine, parseEvents } from "../records/events";
import { canonicalPath, EVENTS_FILE } from "../storage/files";
import type { RecordCorruptError } from "../storage/records";
import {
  PAGE_LISTINGS_DIR,
  pageKeyOfCanonical,
  pageListingPath,
  stateHome,
} from "../storage/state-home";

const REVISION_NAME_RE = /^r[1-9][0-9]*-[a-f0-9]{16}$/;
const REVISIONS_DIR = "revisions";
const HTML_NAMESPACE = "http://www.w3.org/1999/xhtml";

const NonNegativeInt = Schema.Int.pipe(Schema.check(Schema.isGreaterThanOrEqualTo(0)));
const NullableString = Schema.Union([Schema.String, Schema.Null]);

const OnUserItemSchema = Schema.Struct({
  id: Schema.String,
  kind: Schema.String,
  title: NullableString,
  target: NullableString,
  thread: NullableString,
});

const ThreadsCountSchema = Schema.Struct({
  open: NonNegativeInt,
  unread: NonNegativeInt,
});

const UnreadThreadSchema = Schema.Struct({
  id: Schema.String,
  title: NullableString,
  last_unread: Schema.String,
});

const CompactActivityBaseSchema = Schema.Struct({
  presence: Schema.Literals(["here", "away", "gone"]),
  state: Schema.Literals(["waiting", "running", "stalled", "idle"]),
  reason: Schema.Literals(["stopped", "quiet", "undelivered"]).pipe(
    (s) => Schema.Union([s, Schema.Null]),
  ),
  intervention: Schema.Literals(["terminal", "nudge", "reclaim"]).pipe(
    (s) => Schema.Union([s, Schema.Null]),
  ),
  detail: Schema.String,
  observed: Schema.String,
  observed_kind: Schema.Literals(["working", "terminal"]).pipe(
    (s) => Schema.Union([s, Schema.Null]),
  ),
  counts: Schema.Struct({
    running: Schema.Int,
    waiting: Schema.Int,
    stalled: Schema.Int,
    undelivered: Schema.Int,
  }),
  ts: NullableString,
  next_transition_at: NullableString,
});

type CompactActivity = typeof CompactActivityBaseSchema.Type;

const isValidCompactActivity = (a: CompactActivity): boolean => {
  switch (a.state) {
    case "running":
      return (
        (a.presence === "here" || a.presence === "away") &&
        a.reason === null &&
        (a.intervention === "terminal" || a.intervention === null)
      );
    case "stalled":
      return (
        a.reason !== null &&
        (a.intervention === "nudge" ||
          a.intervention === "reclaim" ||
          a.intervention === null) &&
        a.observed === "" &&
        a.observed_kind === null
      );
    case "waiting":
      return (
        a.reason === null &&
        (a.intervention === "reclaim" || a.intervention === null) &&
        a.observed === "" &&
        a.observed_kind === null
      );
    case "idle":
      return (
        a.reason === null &&
        a.intervention === null &&
        a.observed === "" &&
        a.observed_kind === null
      );
  }
};

const CompactActivitySchema = CompactActivityBaseSchema.pipe(
  Schema.check(Schema.makeFilter(isValidCompactActivity)),
);

const DEFAULT_ACTIVITY: CompactActivity = {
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

const decodeTitle = Schema.decodeUnknownOption(Schema.String);
const decodeNullableString = Schema.decodeUnknownOption(NullableString);
const decodeActivity = Schema.decodeUnknownOption(CompactActivitySchema);
const decodeOnUserItems = Schema.decodeUnknownOption(Schema.Array(OnUserItemSchema));
const decodeThreads = Schema.decodeUnknownOption(ThreadsCountSchema);
const decodeUnreadThreads = Schema.decodeUnknownOption(Schema.Array(UnreadThreadSchema));

export interface LivePageListing {
  readonly page_key: string;
  readonly url: string;
  readonly title: string;
  readonly claim_session: string | null;
  readonly session_name: string | null;
  readonly session_cwd: string | null;
  readonly agent: string;
  readonly activity: CompactActivity;
  readonly on_user_items: ReadonlyArray<typeof OnUserItemSchema.Type>;
  readonly threads: typeof ThreadsCountSchema.Type;
  readonly unread_threads: ReadonlyArray<typeof UnreadThreadSchema.Type>;
}

export interface PageListingCandidate {
  readonly page: string;
  readonly serverId: string;
  readonly listing: LivePageListing;
}

const parseJsonObject = (
  text: string,
): Readonly<Record<string, unknown>> | undefined => {
  try {
    const parsed: unknown = JSON.parse(text);
    return Predicate.isObject(parsed) && !Array.isArray(parsed) ? parsed : undefined;
  } catch {
    return undefined;
  }
};

/**
 * Read one serving page's disposable listing (`page_listings.read_page_listing`).
 *
 * Returns `undefined` when `page`, `server_id`, or `url` cannot be read; every
 * other missing or invalid `PageListing` field falls back to its schema default.
 */
export const readPageListing = Effect.fn("pageList.readPageListing")(function* (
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

  const stored = parseJsonObject(text);
  if (stored === undefined) return undefined;

  const rawPage = stored["page"];
  const serverId = stored["server_id"];
  const rawUrl = stored["url"];
  if (
    typeof rawPage !== "string" ||
    rawPage.length === 0 ||
    typeof serverId !== "string" ||
    typeof rawUrl !== "string" ||
    !URL.canParse(rawUrl)
  ) {
    return undefined;
  }

  const page = yield* canonicalPath(rawPage).pipe(
    Effect.orElseSucceed(() => undefined),
  );
  if (page === undefined) return undefined;

  const listing: LivePageListing = {
    page_key: pathService.parse(filePath).name,
    url: rawUrl,
    title: Option.getOrElse(decodeTitle(stored["title"]), () => "Untitled page"),
    claim_session: Option.getOrElse(
      decodeNullableString(stored["claim_session"]),
      () => null,
    ),
    session_name: Option.getOrElse(
      decodeNullableString(stored["session_name"]),
      () => null,
    ),
    session_cwd: Option.getOrElse(
      decodeNullableString(stored["session_cwd"]),
      () => null,
    ),
    agent: Option.getOrElse(decodeTitle(stored["agent"]), () => "Agent"),
    activity: Option.getOrElse(
      decodeActivity(stored["activity"]),
      () => DEFAULT_ACTIVITY,
    ),
    on_user_items: Option.getOrElse(decodeOnUserItems(stored["on_user_items"]), () => []),
    threads: Option.getOrElse(decodeThreads(stored["threads"]), () => ({
      open: 0,
      unread: 0,
    })),
    unread_threads: Option.getOrElse(
      decodeUnreadThreads(stored["unread_threads"]),
      () => [],
    ),
  };

  return { page, serverId, listing };
});

type Parse5Node = {
  readonly nodeName: string;
  readonly namespaceURI?: string;
  readonly value?: string;
  readonly childNodes?: ReadonlyArray<Parse5Node>;
};

const findDocumentTitle = (node: Parse5Node): string | undefined => {
  if (node.nodeName === "title" && node.namespaceURI === HTML_NAMESPACE) {
    let text = "";
    for (const child of node.childNodes ?? []) {
      if (child.nodeName === "#text" && child.value !== undefined) {
        text += child.value;
      }
    }
    return text.split(/[\t\n\f\r ]+/).filter(Boolean).join(" ");
  }
  if (node.nodeName === "template") return undefined;
  for (const child of node.childNodes ?? []) {
    const found = findDocumentTitle(child);
    if (found !== undefined) return found;
  }
  return undefined;
};

/**
 * Extract the authored HTML `<title>` matching `SourceDocument.title` and
 * browser `document.title` (first HTML-namespace `<title>` outside `<template>`,
 * ASCII whitespace collapsed).
 */
export const extractDocumentTitle = (html: string): string => {
  const doc = parse5.parse(html) as unknown as Parse5Node;
  return findDocumentTitle(doc) ?? "";
};

const isWithin = (
  target: string,
  root: string,
  pathService: Path.Path,
): boolean => {
  const rel = pathService.relative(root, target);
  return rel.length > 0 && !rel.startsWith("..") && !pathService.isAbsolute(rel);
};

const readStoredRevisionFile = Effect.fnUntraced(function* (
  revisionsRoot: string,
  filePath: string,
): Effect.fn.Return<string | undefined, never, FileSystem.FileSystem | Path.Path> {
  const fs = yield* FileSystem.FileSystem;
  const pathService = yield* Path.Path;
  const resolved = yield* canonicalPath(filePath).pipe(
    Effect.orElseSucceed(() => undefined),
  );
  if (resolved === undefined || !isWithin(resolved, revisionsRoot, pathService)) {
    return undefined;
  }
  return yield* fs
    .readFileString(resolved)
    .pipe(Effect.orElseSucceed(() => undefined));
});

/**
 * Read the latest activated revision's authored `<title>` from `canonicalPageDir`,
 * returning `""` when the page has no revision, no title, or an unreadable/escaped
 * revision artifact (`revision_artifact.latest_title`).
 */
export const latestTitle = Effect.fn("pageList.latestTitle")(function* (
  canonicalPageDir: string,
): Effect.fn.Return<string, never, FileSystem.FileSystem | Path.Path> {
  const fs = yield* FileSystem.FileSystem;
  const pathService = yield* Path.Path;
  const logBytes = yield* fs
    .readFile(pathService.join(canonicalPageDir, EVENTS_FILE))
    .pipe(Effect.orElseSucceed(() => undefined));
  if (logBytes === undefined) return "";

  const events = parseEvents(logBytes);
  let maxRevision = -1;
  let latestActivation: string | undefined;
  for (const event of events) {
    const activation = event["activation"];
    const revision = event["revision"];
    if (
      typeof activation === "string" &&
      REVISION_NAME_RE.test(activation) &&
      typeof revision === "number" &&
      Number.isInteger(revision) &&
      revision >= maxRevision
    ) {
      maxRevision = revision;
      latestActivation = activation;
    }
  }
  if (latestActivation === undefined) return "";

  const revisionsRoot = yield* canonicalPath(
    pathService.join(canonicalPageDir, REVISIONS_DIR),
  ).pipe(Effect.orElseSucceed(() => undefined));
  if (revisionsRoot === undefined) return "";

  const dash = latestActivation.indexOf("-");
  const manifestDigest = latestActivation.slice(dash + 1);
  const manifestText = yield* readStoredRevisionFile(
    revisionsRoot,
    pathService.join(canonicalPageDir, REVISIONS_DIR, `${manifestDigest}.json`),
  );
  if (manifestText === undefined) return "";

  const manifest = parseJsonObject(manifestText);
  if (manifest === undefined || typeof manifest["html"] !== "string") {
    return "";
  }
  const htmlDigest = manifest["html"].replace(/^sha256:/, "");
  const html = yield* readStoredRevisionFile(
    revisionsRoot,
    pathService.join(canonicalPageDir, REVISIONS_DIR, `${htmlDigest}.html`),
  );
  if (html === undefined) return "";

  return extractDocumentTitle(html);
});

const neighborCandidates = Effect.fn("pageList.neighborCandidates")(
  function* (): Effect.fn.Return<
    ReadonlyArray<PageListingCandidate>,
    PlatformError.PlatformError,
    FileSystem.FileSystem | Path.Path
  > {
    const fs = yield* FileSystem.FileSystem;
    const pathService = yield* Path.Path;
    const listingsDir = pathService.join(yield* stateHome(), PAGE_LISTINGS_DIR);
    const names = yield* fs.readDirectory(listingsDir).pipe(
      Effect.catchIf(
        (err) => err.reason._tag === "NotFound" || err.reason._tag === "BadResource",
        () => Effect.succeed([] as Array<string>),
      ),
    );
    const candidates: Array<PageListingCandidate> = [];
    for (const name of names) {
      if (!name.endsWith(".json")) continue;
      const reading = yield* readPageListing(pathService.join(listingsDir, name));
      if (reading !== undefined) {
        candidates.push(reading);
      }
    }
    return candidates;
  },
);

const compareLower = (a: string, b: string): number => {
  const la = a.toLowerCase();
  const lb = b.toLowerCase();
  return la < lb ? -1 : la > lb ? 1 : 0;
};

const verifyLiveCandidate = Effect.fnUntraced(function* (
  candidate: PageListingCandidate,
  pruneStale: boolean,
): Effect.fn.Return<
  LivePageListing | undefined,
  never,
  FileSystem.FileSystem | Path.Path | FileLock
> {
  const fs = yield* FileSystem.FileSystem;
  const pathService = yield* Path.Path;
  const fileLock = yield* FileLock;
  return yield* Effect.gen(function* () {
    const serverLock = pathService.join(candidate.page, SERVER_LOCK);
    if (yield* fileLock.probeHeld(serverLock)) {
      const held = yield* fs.readFileString(serverLock);
      return held === candidate.serverId ? candidate.listing : undefined;
    }
    if (
      pruneStale &&
      !(yield* fileLock.probeHeld(pathService.join(candidate.page, SERVING_LOCK)))
    ) {
      const stalePath = yield* pageListingPath(candidate.page);
      yield* fs.remove(stalePath, { force: true });
    }
    return undefined;
  }).pipe(Effect.orElseSucceed(() => undefined));
});

const scanLivePages = Effect.fnUntraced(function* (
  among?: ReadonlySet<string>,
): Effect.fn.Return<
  {
    readonly live: ReadonlyArray<readonly [string, LivePageListing]>;
    readonly remainingCandidates: ReadonlySet<string>;
  },
  PlatformError.PlatformError,
  FileSystem.FileSystem | Path.Path | FileLock
> {
  const candidates = yield* neighborCandidates();
  const leaves: Array<readonly [string, LivePageListing]> = [];
  const remainingCandidates = new Set<string>();

  for (const candidate of candidates) {
    if (among !== undefined && !among.has(candidate.page)) continue;
    const verified = yield* verifyLiveCandidate(candidate, true);
    if (verified !== undefined) {
      leaves.push([candidate.page, verified] as const);
    } else {
      remainingCandidates.add(candidate.page);
    }
  }

  leaves.sort((left, right) => compareLower(left[1].title, right[1].title));
  return { live: leaves, remainingCandidates };
});

/**
 * Each page whose listing was published by the server holding its `server.lock`
 * (`presence.live_pages`). Deletes stale listings when neither `server.lock`
 * nor `serving.lock` is held.
 */
export const livePages = Effect.fn("pageList.livePages")(function* (
  among?: ReadonlySet<string>,
): Effect.fn.Return<
  ReadonlyArray<readonly [string, LivePageListing]>,
  PlatformError.PlatformError,
  FileSystem.FileSystem | Path.Path | FileLock
> {
  return (yield* scanLivePages(among)).live;
});

const unlistedPageStatus = Effect.fn("pageList.unlistedPageStatus")(function* (
  canonicalPageDir: string,
): Effect.fn.Return<
  readonly [LivePageListing | undefined, boolean, string | null],
  RecordCorruptError | PlatformError.PlatformError | FileLockError | LockTimeoutError,
  FileSystem.FileSystem | Path.Path | FileLock
> {
  // O(1) direct check for a listing published after the initial scan.
  const candidate = yield* readPageListing(yield* pageListingPath(canonicalPageDir));
  if (candidate !== undefined && candidate.page === canonicalPageDir) {
    const verified = yield* verifyLiveCandidate(candidate, false);
    if (verified !== undefined) {
      return [verified, false, verified.url] as const;
    }
  }
  const service =
    (yield* runningServer(canonicalPageDir)) ??
    (yield* restartingService(canonicalPageDir));
  if (service !== undefined) {
    const url = pageUrl(canonicalPageDir, service.host, service.port, yield* hostKey());
    return [undefined, true, url] as const;
  }
  return [undefined, false, null] as const;
});

export interface PageListEntry {
  readonly page: string;
  readonly page_key: string;
  readonly title: string;
  readonly url: string | null;
  readonly on_user: number | null;
  readonly threads: { readonly open: number; readonly unread: number } | null;
  readonly restarting: boolean;
  readonly harness: string | null;
  readonly claim_session: string | null;
  readonly session_name: string | null;
  readonly session_cwd: string | null;
  readonly session_alive: boolean | null;
}

/**
 * List this machine's served, restarting, and claimed pages in title order
 * (`presence.page_list`).
 */
export const pageList = Effect.fn("pageList.pageList")(function* (): Effect.fn.Return<
  ReadonlyArray<PageListEntry>,
  RecordCorruptError | PlatformError.PlatformError | FileLockError | LockTimeoutError,
  FileSystem.FileSystem | Path.Path | FileLock | ProcessInfo | HttpClient.HttpClient
> {
  const pathService = yield* Path.Path;
  const cache: HarnessReadCache = createHarnessReadCache();

  const { live, remainingCandidates } = yield* scanLivePages();
  const listings = new Map<string, LivePageListing>();
  for (const [page, listing] of live) {
    listings.set(page, listing);
  }

  const claims = new Map<string, ResolvedClaim>();
  for (const resolved of yield* resolvedClaims()) {
    const page = yield* canonicalPath(resolved.claim.page);
    claims.set(page, resolved);
  }

  const candidatePages = new Set<string>([...claims.keys(), ...remainingCandidates]);
  const unlisted = new Map<string, readonly [boolean, string | null]>();
  for (const page of candidatePages) {
    if (listings.has(page)) continue;
    const isClaimed = claims.has(page);
    const status = yield* unlistedPageStatus(page).pipe(
      Effect.catch((error) => (isClaimed ? Effect.fail(error) : Effect.undefined)),
    );
    if (status === undefined) continue;
    const [liveListing, restarting, url] = status;
    if (liveListing !== undefined) {
      listings.set(page, liveListing);
    } else if (restarting || isClaimed) {
      unlisted.set(page, [restarting, url] as const);
    }
  }

  const allPages = new Set<string>([...listings.keys(), ...unlisted.keys()]);
  const listed: Array<PageListEntry> = [];

  for (const page of allPages) {
    const listing = listings.get(page);
    const resolved = claims.get(page);
    const claim = resolved?.claim;
    const session = resolved?.session;
    const unlistedState = unlisted.get(page);
    const restarting = unlistedState !== undefined ? unlistedState[0] : false;
    let url: string | null = unlistedState !== undefined ? unlistedState[1] : null;

    let title: string;
    let onUser: number | null;
    let threads: { readonly open: number; readonly unread: number } | null;

    if (listing === undefined) {
      title = (yield* latestTitle(page)) || pathService.basename(page);
      onUser = null;
      threads = null;
    } else {
      title = listing.title;
      url = listing.url;
      onUser = listing.on_user_items.length;
      threads = { open: listing.threads.open, unread: listing.threads.unread };
    }

    let alive: boolean | null =
      resolved !== undefined ? yield* claimIsActive(resolved, cache) : null;
    // Another Leaf holds the session's record, and the page's own server reads it.
    if (claim !== undefined && listing !== undefined && session === undefined) {
      alive = listing.activity.presence !== "gone";
    }

    const harness = claimHarness(claim, session);
    const sessionName =
      harness !== undefined ? yield* harness.sessionName(cache) : null;

    listed.push({
      page,
      page_key: pageKeyOfCanonical(page),
      title,
      url,
      on_user: onUser,
      threads,
      restarting,
      harness: claim !== undefined ? claim.harness : null,
      claim_session: claim !== undefined ? claim.id : null,
      session_name: sessionName,
      session_cwd: claim !== undefined ? claim.cwd : null,
      session_alive: alive,
    });
  }

  listed.sort(
    (left, right) =>
      compareLower(left.title, right.title) ||
      (left.page < right.page ? -1 : left.page > right.page ? 1 : 0),
  );
  return listed;
});

const LivePageListDeps = Layer.mergeAll(
  FileLock.layer,
  ProcessInfo.layer,
  // Bypass HTTP_PROXY so loopback Antigravity CSRF tokens never leave loopback.
  BunHttpClient.layerOptions({ proxy: "" }),
);

/**
 * `leaf page list` subcommand (`src/leaf/commands/cli.py:page_list`).
 *
 * Self-provides `FileLock`, `ProcessInfo`, and loopback `HttpClient` over the
 * ambient `FileSystem` and `Path` from `Command.Environment`.
 */
export const pageListCommand = Command.make("list", {}, () =>
  Effect.gen(function* () {
    const pages = yield* pageList().pipe(Effect.provide(LivePageListDeps));
    yield* Console.log(jsonlLine({ pages }));
  }),
).pipe(
  Command.withDescription("List this machine's pages and who holds each."),
);
