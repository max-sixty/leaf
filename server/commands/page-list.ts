/**
 * `leaf page list` CLI command.
 */
import { Effect, type FileSystem, Path, type PlatformError, Schema } from "effect";
import { Command, Flag } from "effect/cli";
import { Claims } from "../agents/claims";
import { Harnesses } from "../agents/harnesses/index";
import { LiveAgentsLayer } from "../agents/live-layer";
import {
  type LivePageListing,
  Presence,
  type UnlistedPageStatus,
  unlistedPageStatus,
  verifyLiveCandidate,
} from "../agents/presence";
import type { ResolvedClaim } from "../agents/schemas";
import { resultCommand } from "../platform/command-result";
import {
  type FileLock,
  type FileLockError,
  type LockTimeoutError,
} from "../platform/file-lock";
import { knownPages } from "../pages/hosting";
import { readEvents } from "../records/events";
import { replacedTitles } from "../records/projection";
import { ThreadsCountSchema } from "../records/served-readings";
import { PageServices, ServiceLifetimeSchema } from "../serving/service-record";
import { htmlTitle } from "../source/html";
import { readLatestHtml } from "../source/revisions";
import { canonicalPath } from "../storage/files";
import type { RecordCorruptError } from "../platform/refusals";
import { pageKeyOfCanonical, StateHome } from "../storage/state-home";

/** The newest revision's title, or `""` where the page has none that can be read, and the
 *  titles it had before. */
const titlesOf = Effect.fn("pageList.titlesOf")(
  function* (pageDir: string) {
    const events = yield* readEvents(pageDir);
    const html = yield* readLatestHtml(pageDir, events);
    return {
      latest: html === null ? "" : htmlTitle(html),
      past: replacedTitles(events),
    };
  },
  Effect.orElseSucceed(() => ({ latest: "", past: [] as string[] })),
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
  past_titles: Schema.optionalKey(Schema.Array(Schema.String)).annotateKey({
    description: "with --all, the titles it had before, the latest first",
  }),
  user_url: Schema.NullOr(Schema.String).annotateKey({
    description: "the link to give the user, or null where no server is up",
  }),
  local_url: Schema.NullOr(Schema.String).annotateKey({
    description:
      "its address for a program on this machine, or null where no server is up",
  }),
  lifetime: Schema.NullOr(ServiceLifetimeSchema).annotateKey({
    description:
      "how long its server runs: `session`, while a session holds the page, or `persistent`, until `leaf server stop`; null where no server is up",
  }),
  questions: Schema.NullOr(Schema.Int).annotateKey({
    description: "how many items are in Questions, or null where no server is up",
  }),
  threads: Schema.NullOr(ThreadsCountSchema).annotateKey({
    description: "its threads, or null where no server is up",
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
 * List this machine's served and claimed pages in title order, or with `all` every page
 * the state home knows.
 */
export const pageList = Effect.fn("pageList.pageList")(function* (
  all = false,
): Effect.fn.Return<
  ReadonlyArray<PageListEntry>,
  RecordCorruptError | PlatformError.PlatformError | FileLockError | LockTimeoutError,
  | FileSystem.FileSystem
  | Path.Path
  | FileLock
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
  const pageServices = yield* PageServices;

  const listings = new Map<string, LivePageListing>();
  const remainingCandidates = new Set<string>();
  for (const candidate of yield* presence.neighborCandidates) {
    const verified = yield* verifyLiveCandidate(candidate);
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
    } else if (status.server !== undefined || isClaimed) {
      unlisted.set(page, status);
    }
  }

  const allPages = new Set<string>([...listings.keys(), ...unlisted.keys()]);
  if (all)
    for (const page of yield* knownPages())
      if (!(yield* pageServices.isPreview(page))) allPages.add(page);
  const listed: Array<PageListEntry> = [];

  for (const page of allPages) {
    const listing = listings.get(page);
    const resolved = claims.get(page);
    const claim = resolved?.claim;
    const session = resolved?.session ?? null;
    const server = unlisted.get(page)?.server;
    const url = listing?.url ?? server?.url;

    const { latest, past } =
      all || listing === undefined ? yield* titlesOf(page) : { latest: "", past: [] };
    let title: string;
    let questions: number | null;
    let threads: { readonly open: number; readonly unread: number } | null;

    if (listing === undefined) {
      title = latest || pathService.basename(page);
      questions = null;
      threads = null;
    } else {
      title = listing.title;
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

    // Another Leaf may have written a record that this one can't read.
    const service =
      listing === undefined
        ? server?.service
        : yield* pageServices
            .readService(page)
            .pipe(Effect.orElseSucceed(() => undefined));
    const links =
      url !== undefined && service !== undefined
        ? yield* pageServices.pageLinks(url, service)
        : undefined;

    listed.push({
      page,
      page_key: pageKeyOfCanonical(page),
      title,
      ...(all ? { past_titles: past } : {}),
      user_url: links?.userUrl ?? url ?? null,
      local_url: links?.localUrl ?? url ?? null,
      lifetime: service?.lifetime ?? null,
      questions,
      threads,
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
  {
    all: Flag.Boolean("all").pipe(
      Flag.withDefault(false),
      Flag.withDescription(
        "List too each page in Leaf's state home that has closed, with the titles each page had before.",
      ),
    ),
  },
  Schema.Struct({ pages: Schema.Array(PageListEntry) }),
  ({ all }) =>
    pageList(all).pipe(
      Effect.map((pages) => ({ pages })),
      Effect.provide(LiveAgentsLayer),
    ),
).pipe(
  Command.withShortDescription("List this machine's pages and who holds each."),
  Command.withDescription(
    "Print this machine's pages in `pages`: each one a server is serving or a session has claimed. A session on an older Leaf can read as not alive while it works.",
  ),
);
