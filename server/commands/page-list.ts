/**
 * `leaf page list` CLI command.
 */
import { Effect, type FileSystem, Path, type PlatformError, Schema } from "effect";
import { Command } from "effect/cli";
import { Claims } from "../agents/claims";
import { Harnesses } from "../agents/harnesses/index";
import { LiveAgentsLayer } from "../agents/live-layer";
import {
  type LivePageListing,
  Presence,
  type UnlistedPageStatus,
  unlistedPageStatus,
} from "../agents/presence";
import type { ResolvedClaim } from "../agents/schemas";
import { resultCommand } from "../platform/command-result";
import { type FileLockError, type LockTimeoutError } from "../platform/file-lock";
import { readEvents } from "../records/events";
import type { PageServices } from "../serving/service-record";
import { htmlTitle } from "../source/html";
import { readLatestHtml } from "../source/revisions";
import { canonicalPath } from "../storage/files";
import type { RecordCorruptError } from "../storage/records";
import { pageKeyOfCanonical, StateHome } from "../storage/state-home";

const NonNegativeInt = Schema.Int.pipe(Schema.check(Schema.isGreaterThanOrEqualTo(0)));

const ThreadsCountSchema = Schema.Struct({
  open: NonNegativeInt,
  unread: NonNegativeInt,
});

/** The newest revision's title, or `""` where the page has none that can be read. */
const latestTitle = Effect.fn("pageList.latestTitle")(
  function* (pageDir: string) {
    const html = yield* readLatestHtml(pageDir, yield* readEvents(pageDir));
    return html === null ? "" : htmlTitle(html);
  },
  Effect.orElseSucceed(() => ""),
);

const compareLower = (a: string, b: string): number => {
  const la = a.toLowerCase();
  const lb = b.toLowerCase();
  return la < lb ? -1 : la > lb ? 1 : 0;
};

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
 * List this machine's served, restarting, and claimed pages in title order.
 */
export const pageList = Effect.fn("pageList.pageList")(function* (): Effect.fn.Return<
  ReadonlyArray<PageListEntry>,
  RecordCorruptError | PlatformError.PlatformError | FileLockError | LockTimeoutError,
  | FileSystem.FileSystem
  | Path.Path
  | StateHome
  | Claims
  | Harnesses
  | Presence
  | PageServices
> {
  const pathService = yield* Path.Path;
  const claimsService = yield* Claims;
  const harnesses = yield* Harnesses;
  const presence = yield* Presence;

  const listings = new Map<string, LivePageListing>();
  const remainingCandidates = new Set<string>();
  for (const candidate of yield* presence.neighborCandidates) {
    const verified = yield* presence.verifyLiveCandidate(candidate, true);
    if (verified !== undefined) {
      listings.set(candidate.page, verified.listing);
    } else {
      remainingCandidates.add(candidate.page);
    }
  }

  const claims = new Map<string, ResolvedClaim>();
  for (const resolved of yield* claimsService.list()) {
    claims.set(yield* canonicalPath(resolved.claim.page), resolved);
  }

  const candidatePages = new Set<string>([...claims.keys(), ...remainingCandidates]);
  const unlisted = new Map<string, UnlistedPageStatus>();
  for (const page of candidatePages) {
    if (listings.has(page)) continue;
    const isClaimed = claims.has(page);
    const status = yield* unlistedPageStatus(page).pipe(
      Effect.catch((error) => (isClaimed ? Effect.fail(error) : Effect.undefined)),
    );
    if (status === undefined) continue;
    if (status.listing !== undefined) {
      listings.set(page, status.listing);
    } else if (status.restarting || isClaimed) {
      unlisted.set(page, status);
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
    const restarting = unlistedState?.restarting ?? false;
    let url: string | null = unlistedState?.url ?? null;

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

/** `leaf page list` subcommand. */
export const pageListCommand = resultCommand(
  "list",
  {},
  Schema.Struct({ pages: Schema.Array(PageListEntry) }),
  () =>
    pageList().pipe(
      Effect.map((pages) => ({ pages })),
      Effect.provide(LiveAgentsLayer),
    ),
).pipe(
  Command.withShortDescription("List this machine's pages and who holds each."),
  Command.withDescription(
    "Print this machine's pages in `pages`: each one a server is serving or a session has claimed. A session on an older Leaf can read as not alive while it works.",
  ),
);
