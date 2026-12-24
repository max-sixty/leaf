/**
 * `leaf page list` CLI command, page-listing reader, and latest-revision title
 * extraction (`src/leaf/agents/page_listings.py`, `src/leaf/agents/presence.py`,
 * `src/leaf/source/revision_artifact.py`, `src/leaf/commands/cli.py`).
 */
import { BunHttpClient } from "@effect/platform-bun";
import {
  Effect,
  FileSystem,
  Layer,
  Option,
  Path,
  type PlatformError,
  Schema,
} from "effect";
import { Command } from "effect/cli";
import * as parse5 from "parse5";
import { Claims } from "../agents/claims";
import { Harnesses } from "../agents/harnesses/index";
import type { ResolvedClaim } from "../agents/schemas";
import { Sessions } from "../agents/sessions";
import { resultCommand } from "../platform/command-result";
import {
  FileLock,
  type FileLockError,
  type LockTimeoutError,
} from "../platform/file-lock";
import { Leases, SERVER_LOCK, SERVING_LOCK } from "../platform/leases";
import { ProcessInfo } from "../platform/process-info";
import { parseEvents } from "../records/events";
import { PageServices, pageUrl } from "../serving/service-record";
import { canonicalPath, EVENTS_FILE, isAbsentError } from "../storage/files";
import type { RecordCorruptError } from "../storage/records";
import { pageKeyOfCanonical, StateHome } from "../storage/state-home";

const REVISION_NAME_RE = /^r[1-9][0-9]*-[a-f0-9]{16}$/;
const REVISIONS_DIR = "revisions";
const HTML_NAMESPACE = "http://www.w3.org/1999/xhtml";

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

const RevisionManifestSchema = Schema.fromJsonString(
  Schema.Struct({ html: Schema.String }),
);

const decodeRawListing = Schema.decodeUnknownOption(RawListingEnvelopeSchema);
const decodeManifest = Schema.decodeUnknownOption(RevisionManifestSchema);
const decodeTitle = Schema.decodeUnknownOption(Schema.String);
const decodeActivityPresence = Schema.decodeUnknownOption(ActivityPresenceSchema);
const decodeQuestions = Schema.decodeUnknownOption(Schema.Array(Schema.Unknown));
const decodeThreads = Schema.decodeUnknownOption(ThreadsCountSchema);

export interface LivePageListing {
  readonly url: string;
  readonly title: string;
  readonly presence: "here" | "away" | "gone";
  readonly questions: number;
  readonly threads: { readonly open: number; readonly unread: number };
}

export interface PageListingCandidate {
  readonly page: string;
  readonly serverId: string;
  readonly listing: LivePageListing;
}

/**
 * Read one serving page's disposable listing (`page_listings.read_page_listing`).
 *
 * Returns `undefined` when `page`, `server_id`, or `url` cannot be read; every
 * other missing or invalid field `page list` consumes falls back to its
 * `PageListing` schema default.
 */
export const readPageListing = Effect.fn("pageList.readPageListing")(function* (
  filePath: string,
): Effect.fn.Return<
  PageListingCandidate | undefined,
  never,
  FileSystem.FileSystem | Path.Path
> {
  const fs = yield* FileSystem.FileSystem;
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
  const listing: LivePageListing = {
    url: stored.url,
    title: Option.getOrElse(decodeTitle(stored["title"]), () => "Untitled page"),
    presence: Option.match(decodeActivityPresence(stored["activity"]), {
      onNone: () => "away" as const,
      onSome: (activity) => activity.presence,
    }),
    questions: Option.match(decodeQuestions(stored["questions"]), {
      onNone: () => 0,
      onSome: (items) => items.length,
    }),
    threads: { open: threads.open, unread: threads.unread },
  };

  return { page, serverId: stored.server_id, listing };
});

const findDocumentTitle = (
  node: parse5.DefaultTreeAdapterTypes.Node,
): string | undefined => {
  if (parse5.defaultTreeAdapter.isElementNode(node)) {
    if (node.tagName === "title" && node.namespaceURI === HTML_NAMESPACE) {
      let text = "";
      for (const child of node.childNodes) {
        if (parse5.defaultTreeAdapter.isTextNode(child)) {
          text += child.value;
        }
      }
      return text
        .split(/[\t\n\f\r ]+/)
        .filter(Boolean)
        .join(" ");
    }
    if (node.tagName === "template") return undefined;
  }
  if ("childNodes" in node) {
    for (const child of node.childNodes) {
      const found = findDocumentTitle(child);
      if (found !== undefined) return found;
    }
  }
  return undefined;
};

/**
 * Extract the authored HTML `<title>` matching `SourceDocument.title` and
 * browser `document.title` (first HTML-namespace `<title>` outside `<template>`,
 * ASCII whitespace collapsed).
 */
export const extractDocumentTitle = (html: string): string =>
  findDocumentTitle(parse5.parse(html)) ?? "";

/**
 * Read the latest activated revision's authored `<title>` from `canonicalPageDir`,
 * returning `""` when the page has no revision, no title, or an unreadable
 * revision file (`revision_artifact.latest_title`).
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

  const manifestDigest = latestActivation.slice(latestActivation.indexOf("-") + 1);
  const manifestText = yield* fs
    .readFileString(
      pathService.join(canonicalPageDir, REVISIONS_DIR, `${manifestDigest}.json`),
    )
    .pipe(Effect.orElseSucceed(() => undefined));
  if (manifestText === undefined) return "";

  const manifest = decodeManifest(manifestText);
  if (Option.isNone(manifest)) return "";

  const htmlDigest = manifest.value.html.replace(/^sha256:/, "");
  const html = yield* fs
    .readFileString(
      pathService.join(canonicalPageDir, REVISIONS_DIR, `${htmlDigest}.html`),
    )
    .pipe(Effect.orElseSucceed(() => undefined));
  return html === undefined ? "" : extractDocumentTitle(html);
});

const neighborCandidates = Effect.fn("pageList.neighborCandidates")(
  function* (): Effect.fn.Return<
    ReadonlyArray<PageListingCandidate>,
    PlatformError.PlatformError,
    FileSystem.FileSystem | Path.Path | StateHome
  > {
    const fs = yield* FileSystem.FileSystem;
    const pathService = yield* Path.Path;
    const home = yield* StateHome;
    const names = yield* fs
      .readDirectory(home.pageListingsDir)
      .pipe(Effect.catchIf(isAbsentError, () => Effect.succeed([] as Array<string>)));
    const candidates: Array<PageListingCandidate> = [];
    for (const name of names) {
      if (!name.endsWith(".json")) continue;
      const reading = yield* readPageListing(
        pathService.join(home.pageListingsDir, name),
      );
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
  FileSystem.FileSystem | Path.Path | Leases | StateHome
> {
  const fs = yield* FileSystem.FileSystem;
  const pathService = yield* Path.Path;
  const leases = yield* Leases;
  const home = yield* StateHome;
  return yield* Effect.gen(function* () {
    const serverLock = pathService.join(candidate.page, SERVER_LOCK);
    if (yield* leases.isHeld(serverLock)) {
      const held = yield* fs.readFileString(serverLock);
      return held === candidate.serverId ? candidate.listing : undefined;
    }
    if (
      pruneStale &&
      !(yield* leases.isHeld(pathService.join(candidate.page, SERVING_LOCK)))
    ) {
      yield* fs.remove(home.pageListingPath(candidate.page), { force: true });
    }
    return undefined;
  }).pipe(Effect.orElseSucceed(() => undefined));
});

const unlistedPageStatus = Effect.fn("pageList.unlistedPageStatus")(function* (
  canonicalPageDir: string,
): Effect.fn.Return<
  readonly [LivePageListing | undefined, boolean, string | null],
  RecordCorruptError | PlatformError.PlatformError,
  FileSystem.FileSystem | Path.Path | Leases | StateHome | PageServices
> {
  const home = yield* StateHome;
  const pageServices = yield* PageServices;
  // O(1) direct check for a listing published after the initial scan.
  const candidate = yield* readPageListing(home.pageListingPath(canonicalPageDir));
  if (candidate !== undefined && candidate.page === canonicalPageDir) {
    const verified = yield* verifyLiveCandidate(candidate, false);
    if (verified !== undefined) {
      return [verified, false, verified.url] as const;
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
    return [undefined, true, url] as const;
  }
  return [undefined, false, null] as const;
});

export const PageListEntry = Schema.Struct({
  page: Schema.String.annotateKey({ description: "the page's directory" }),
  page_key: Schema.String.annotateKey({ description: "the id other pages know it by" }),
  title: Schema.String,
  url: Schema.NullOr(Schema.String).annotateKey({
    description: "its address, or null where no server is up",
  }),
  questions: Schema.NullOr(Schema.Int).annotateKey({
    description: "how many items are in Questions, or null where no server is up",
  }),
  threads: Schema.NullOr(ThreadsCountSchema).annotateKey({
    description: "its threads, or null where no server is up",
  }),
  restarting: Schema.Boolean.annotateKey({
    description: "whether its server is starting",
  }),
  harness: Schema.NullOr(Schema.String),
  claim_session: Schema.NullOr(Schema.String).annotateKey({
    description: "the session that claimed it",
  }),
  session_name: Schema.NullOr(Schema.String),
  session_cwd: Schema.NullOr(Schema.String),
  session_alive: Schema.NullOr(Schema.Boolean).annotateKey({
    description:
      "whether that session still exists, which it can with no process running, since a reply on the page resumes it",
  }),
});
export type PageListEntry = typeof PageListEntry.Type;

/**
 * List this machine's served, restarting, and claimed pages in title order
 * (`presence.page_list`).
 */
export const pageList = Effect.fn("pageList.pageList")(function* (): Effect.fn.Return<
  ReadonlyArray<PageListEntry>,
  RecordCorruptError | PlatformError.PlatformError | FileLockError | LockTimeoutError,
  | FileSystem.FileSystem
  | Path.Path
  | Leases
  | StateHome
  | Claims
  | Harnesses
  | PageServices
> {
  const pathService = yield* Path.Path;
  const claimsService = yield* Claims;
  const harnesses = yield* Harnesses;

  const listings = new Map<string, LivePageListing>();
  const remainingCandidates = new Set<string>();
  for (const candidate of yield* neighborCandidates()) {
    const verified = yield* verifyLiveCandidate(candidate, true);
    if (verified !== undefined) {
      listings.set(candidate.page, verified);
    } else {
      remainingCandidates.add(candidate.page);
    }
  }

  const claims = new Map<string, ResolvedClaim>();
  for (const resolved of yield* claimsService.list()) {
    claims.set(yield* canonicalPath(resolved.claim.page), resolved);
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
    const session = resolved?.session ?? null;
    const unlistedState = unlisted.get(page);
    const restarting = unlistedState !== undefined ? unlistedState[0] : false;
    let url: string | null = unlistedState !== undefined ? unlistedState[1] : null;

    let title: string;
    let questions: number | null;
    let threads: { readonly open: number; readonly unread: number } | null;

    if (listing === undefined) {
      title = (yield* latestTitle(page)) || pathService.basename(page);
      questions = null;
      threads = null;
    } else {
      title = listing.title;
      url = listing.url;
      questions = listing.questions;
      threads = listing.threads;
    }

    let alive: boolean | null =
      resolved !== undefined ? yield* claimsService.isActive(resolved) : null;
    // Another Leaf holds the session's record, and the page's own server reads it.
    if (claim !== undefined && listing !== undefined && session === null) {
      alive = listing.presence !== "gone";
    }

    const sessionName =
      claim !== undefined ? yield* harnesses.sessionName(claim, session) : null;

    listed.push({
      page,
      page_key: pageKeyOfCanonical(page),
      title,
      url,
      questions,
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

const BaseInfraLayer = Layer.mergeAll(
  StateHome.layer,
  FileLock.layer,
  Leases.layer,
  ProcessInfo.layer,
  BunHttpClient.layer,
);

const SessionsAndServicesLayer = Layer.mergeAll(
  Sessions.layer,
  PageServices.layer,
).pipe(Layer.provideMerge(BaseInfraLayer));

const HarnessesLayer = Harnesses.layer.pipe(
  Layer.provideMerge(SessionsAndServicesLayer),
);

const LivePageListDeps = Claims.layer.pipe(Layer.provideMerge(HarnessesLayer));

/**
 * `leaf page list` subcommand (`src/leaf/commands/cli.py:page_list`).
 *
 * Self-provides `Claims`, `Harnesses`, `Sessions`, `PageServices`, `StateHome`,
 * `FileLock`, `Leases`, `ProcessInfo`, and `BunHttpClient` over the ambient
 * `FileSystem`, `Path`, and `ChildProcessSpawner` from `Command.Environment`.
 */
export const pageListCommand = resultCommand(
  "list",
  {},
  Schema.Struct({ pages: Schema.Array(PageListEntry) }),
  () =>
    pageList().pipe(
      Effect.map((pages) => ({ pages })),
      Effect.provide(LivePageListDeps),
    ),
).pipe(Command.withDescription("List this machine's pages and who holds each."));
