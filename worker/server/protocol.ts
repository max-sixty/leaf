/**
 * What leaf.page's Worker (`worker/src/`) and the server in each visitor's container
 * (this folder) send each other, and the site manifest both read: the hosted agent's
 * calls to the container, the page store's calls from it, and their paths.
 *
 * The two ends of a call run one release: the session object stops a container on the
 * previous image, and the page store refuses one (`worker/src/index.ts`). So a shape
 * here can change without regard to the one before it. The exception is the manifest,
 * since the Worker also reads that of the release it replaces; `leaf-dev site carry`
 * refuses to carry a release whose manifest doesn't fit.
 *
 * The Worker bundles this module, so it imports `effect/Schema` by its own address, of
 * which a bundle keeps only what is used, and nothing that needs Bun.
 */
import * as Schema from "effect/Schema";
import {
  DraftsHostReplacesSchema,
  DraftsStoreSchema,
} from "../../server/serving/drafts-store";

/** Answers once the container's server is listening. */
export const HEALTH_PATH = "/health";

// --- The hosted agent: the Worker asks, under a page's root ---

export const AGENT_ROOT = "/_leaf/agent/";
export const AGENT_PATHS = {
  /** Compose the page's layer before the visitor's first write. No body either way. */
  prewarm: `${AGENT_ROOT}prewarm`,
  /** `AgentStart`, answered with an `AgentAnswer`. */
  start: `${AGENT_ROOT}start`,
  /** `AgentFail`, answered with an `AgentAnswer`. */
  fail: `${AGENT_ROOT}fail`,
} as const;

const eventId = Schema.String.check(Schema.isNonEmpty());

export const AgentStartSchema = Schema.Struct({ event: eventId });
export type AgentStart = typeof AgentStartSchema.Type;

/** The failures the Worker reports. The container writes the third, `turn_failed`, from
 * its own reading of a turn it followed, so a failure answer claiming a turn was observed
 * comes only from the code that observed it. */
export const AgentFailSchema = Schema.Struct({
  event: eventId,
  failure: Schema.Literals(["rate_limited", "startup_failed"]),
});
export type AgentFail = typeof AgentFailSchema.Type;

export const AgentAnswerSchema = Schema.Union([
  Schema.Struct({ status: Schema.Literal("settled") }),
  Schema.Struct({ status: Schema.Literal("started"), thread: Schema.String }),
  Schema.Struct({ status: Schema.Literal("appended"), event: Schema.String }),
]);
export type AgentAnswer = typeof AgentAnswerSchema.Type;

// --- The page store: the container asks (`worker/src/storage.ts` says what it keeps) ---

export const STORE_PATHS = {
  /** GET: a TAR whose first file, `STORE_RECORDS_FILE`, is a `StoreRecords`, and whose
   * others are the chunks it names, each by its digest. */
  records: "/records",
  /** PUT a `PagePublication`, answered with a `PrepareAnswer`. */
  prepare: "/prepare",
  /** PUT a `PublicationCommit`, once the chunks `prepare` named are up. */
  publication: "/publication",
  /** PUT a `DraftsSave`, answered with a `DraftsAnswer`. */
  drafts: "/drafts",
} as const;
export const STORE_RECORDS_FILE = "records.json";

/** Where a chunk's bytes are PUT. */
export const blobPath = (digest: string): string => `/blobs/${digest}`;
export const blobDigest = (path: string): string | null =>
  /^\/blobs\/([0-9a-f]{64})$/.exec(path)?.[1] ?? null;

/** A chunk's name, or a publication's identity: a lowercase hex SHA-256. */
export const DigestSchema = Schema.String.check(Schema.isPattern(/^[0-9a-f]{64}$/u));
const chunks = Schema.Array(DigestSchema);
const PageRecordSchema = Schema.Record(
  Schema.String,
  Schema.mutableKey(Schema.Struct({ chunks, modified: Schema.Finite })),
);

export const PagePublicationSchema = Schema.Struct({
  root: Schema.String,
  record: PageRecordSchema,
  responses: Schema.Record(
    Schema.String,
    Schema.mutableKey(
      Schema.Struct({
        headers: Schema.Record(Schema.String, Schema.String),
        chunks,
      }),
    ),
  ),
});
export type PagePublication = typeof PagePublicationSchema.Type;

export const PrepareAnswerSchema = Schema.Struct({
  identity: DigestSchema,
  missing: chunks,
});
export type PrepareAnswer = typeof PrepareAnswerSchema.Type;

export const PublicationCommitSchema = Schema.Struct({
  root: Schema.String,
  identity: DigestSchema,
});
export type PublicationCommit = typeof PublicationCommitSchema.Type;

export const DraftsSaveSchema = Schema.Struct({
  root: Schema.String,
  replaces: Schema.NullOr(DraftsHostReplacesSchema),
  drafts: DraftsStoreSchema,
});
export type DraftsSave = typeof DraftsSaveSchema.Type;

/** The store held once a save is taken or turned away. */
export const DraftsAnswerSchema = Schema.Struct({
  drafts: Schema.NullOr(DraftsStoreSchema),
});
export type DraftsAnswer = typeof DraftsAnswerSchema.Type;

/** Each by page root. */
export const StoreRecordsSchema = Schema.Struct({
  records: Schema.Record(Schema.String, PageRecordSchema),
  drafts: Schema.Record(Schema.String, DraftsStoreSchema),
});
export type StoreRecords = typeof StoreRecordsSchema.Type;

// --- The site manifest: `leaf-dev site build` writes it (`SITE_MANIFEST`), both read it ---

const SitePageSchema = Schema.Struct({
  /** The page's directory in the container's site. */
  directory: Schema.String,
  /** `/_leaf-release/{release}/{key}`. */
  assets: Schema.String,
  kind: Schema.Literals(["product", "example"]),
  layer: Schema.String,
  /** The current revision's entry in `states`. */
  state: Schema.String,
  /** Each revision's published projection, keyed by revision number. A request may
   * name a revision the page lacks. */
  states: Schema.Record(Schema.String, Schema.String),
  /** The name of each revision's document, without `.html`. */
  revisions: Schema.Array(Schema.String),
  title: Schema.String,
  description: Schema.String,
  /** The card image a shared link unfurls into: a path on this site, which the
   * container's page head joins to the origin. */
  image: Schema.String,
});
export type SitePage = typeof SitePageSchema.Type;

// A page's URL namespace beneath its root, by kind: its browser layer's directories,
// the directories its session writes, and the layer's top files (`BROWSER_DIRS`,
// `SESSION_ROUTE_DIRS`, `LAYER_TOP_FILES`).
const PageRoutesSchema = Schema.Struct({
  layer: Schema.Array(Schema.String),
  session: Schema.Array(Schema.String),
  files: Schema.Array(Schema.String),
});
export type PageRoutes = typeof PageRoutesSchema.Type;

export const SiteManifestSchema = Schema.Struct({
  release: Schema.String,
  /** What a visitor's record is readable by: the page protocol this release's Leaf serves
   * and writes (`kernel_protocol`), and the store's own format for the tables holding it
   * (`store-format.json`). Each scope has its own durable record and container, so a
   * deploy that keeps both keeps a visitor's page, and one that moves either starts them
   * on the published page. Container replacement keeps the same record. */
  scope: Schema.String,
  /** The `format` of the drafts record this release's Leaf keeps (`DRAFTS_RECORD` in
   * `server/serving/drafts.ts`), which keys a page's drafts store (`storage.ts`). */
  drafts_format: Schema.String,
  routes: PageRoutesSchema,
  /** Keyed by public root: `/` or `/segment(/segment)*`. */
  pages: Schema.Record(Schema.String, SitePageSchema),
  /** The directory of the assets that holds the release this one replaces, laid out as
   * this one is (`leaf-dev site carry`). */
  carried: Schema.optionalKey(Schema.String),
});
export type SiteManifest = typeof SiteManifestSchema.Type;

/**
 * Map a release-addressed static URL (`<assets>/<inside>`) back to its owning
 * manifest page, its `inside` path (without leading slash), and its public
 * pathname (`<publicRoot>/<inside>`), or `null` when no manifest page owns the
 * prefix.
 */
export const releasedPath = (
  pages: Readonly<Record<string, SitePage>>,
  pathname: string,
): {
  readonly page: SitePage;
  readonly inside: string;
  readonly pathname: string;
} | null => {
  for (const [root, page] of Object.entries(pages)) {
    if (!pathname.startsWith(`${page.assets}/`)) continue;
    const inside = pathname.slice(page.assets.length + 1);
    const publicRoot = root === "/" ? "" : root;
    return { page, inside, pathname: `${publicRoot}/${inside}` };
  }
  return null;
};
