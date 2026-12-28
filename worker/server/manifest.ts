/**
 * Reading the site manifest, public route resolution, social link-card metadata,
 * hosted page request contexts, and structured `leaf-agent` logging for the hosted
 * website server.
 */
import { Context, Effect, FileSystem, Path, Predicate, Schema } from "effect";
import { writeFdLine } from "../../server/platform/fs-ops";
import { RefusedError } from "../../server/platform/refusals";
import type { PageRequestContext } from "../../server/serving/context";
import { runtimeElement } from "../../server/serving/delivery";
import type { PageSource } from "../../server/serving/page-source";
import { PAGE_RESOURCE_RE } from "../../server/serving/routes";
import { canonicalPath } from "../../server/storage/files";
import { SITE_MANIFEST } from "./constants";
import {
  AGENT_ROOT,
  type SiteManifest,
  SiteManifestSchema,
  type SitePage,
} from "./protocol";
import { revisionPath } from "../../server/source/page-paths";

export { SITE_MANIFEST };
export const SITE_ORIGIN = "https://leaf.page";
const SITE_NAME = "leaf";
export const WEBSITE_AGENT = "Agent";
export const WEBSITE_AGENT_SESSION = "leaf-website-agent";
export const PUBLICATION = { agent: WEBSITE_AGENT } as const;
export const PORT = 8080;
export const FAULT_DETAIL_LIMIT = 500;

const SiteManifestJsonSchema = Schema.fromJsonString(SiteManifestSchema);

/** Read and decode `<siteRoot>/_leaf/site.json`. */
export const readSiteManifest = Effect.fn("manifest.readSiteManifest")(function* (
  siteRoot: string,
) {
  const fs = yield* FileSystem.FileSystem;
  const pathService = yield* Path.Path;
  const manifestPath = pathService.join(siteRoot, SITE_MANIFEST);
  const raw = yield* fs.readFileString(manifestPath);
  return yield* Schema.decodeEffect(SiteManifestJsonSchema)(raw).pipe(
    Effect.mapError(
      (err) =>
        new RefusedError({
          reason: `invalid site manifest ${manifestPath}: ${err.message}`,
        }),
    ),
  );
});

export const serverIdOf = ({ release }: SiteManifest): string => `website-${release}`;

/** One published route: URL root (`""` for `/`) paired with its canonical directory. */
type PageRoute = readonly [pageRoot: string, pageDir: string];

/** Sort manifest page entries longest URL root first and resolve their directories. */
export const pageRoutes = Effect.fn("manifest.pageRoutes")(function* (
  siteRoot: string,
  pages: Readonly<Record<string, SitePage>>,
) {
  const pathService = yield* Path.Path;
  const sorted = Object.entries(pages).sort(([a], [b]) => b.length - a.length);
  const out: Array<PageRoute> = [];
  for (const [publicRoot, page] of sorted) {
    const resolved = yield* canonicalPath(
      pathService.resolve(siteRoot, page.directory),
    );
    out.push([publicRoot === "/" ? "" : publicRoot, resolved]);
  }
  return out as ReadonlyArray<PageRoute>;
});

/** Resolve a public URL pathname to `[pageDir, pageRoot, innerPath]`, or `null`. */
export const publishedPage = (
  routes: ReadonlyArray<PageRoute>,
  pathname: string,
): readonly [pageDir: string, pageRoot: string, inside: string] | null => {
  for (const [pageRoot, pageDir] of routes) {
    let inside: string;
    if (pathname === pageRoot || pathname === `${pageRoot}/`) {
      inside = "/";
    } else if (pathname.startsWith(`${pageRoot}/`)) {
      inside = pathname.slice(pageRoot.length);
      if (!PAGE_RESOURCE_RE.test(inside) && !inside.startsWith(AGENT_ROOT)) {
        continue;
      }
    } else {
      continue;
    }
    return [pageDir, pageRoot, inside];
  }
  return null;
};

/**
 * Map a release-addressed static URL (`<assets>/<inside>`) back to its public
 * page path, or `null` when no manifest page owns the prefix.
 */
export const releasedPath = (
  pages: Readonly<Record<string, SitePage>>,
  pathname: string,
): string | null => {
  for (const [root, page] of Object.entries(pages)) {
    if (pathname.startsWith(`${page.assets}/`)) {
      return `${root === "/" ? "" : root}${pathname.slice(page.assets.length)}`;
    }
  }
  return null;
};

const namesEffectUi = (html: string): boolean => html.includes("/effect-ui.js");

/**
 * Release edge asset root matching `revision`'s execution identity and
 * Effect UI inclusion, or `null` when the container must serve the revision's
 * resources itself.
 */
export const publishedRevisionRoot = Effect.fn("manifest.publishedRevisionRoot")(
  function* (source: PageSource, page: SitePage, revision: number) {
    const published = new Set(page.revisions);
    if (published.size === 0) return null;
    if ((yield* source.layerFor(revision)).identity !== page.layer) return null;
    const current = yield* source.executingFor(revision);
    const currentEffectUi = namesEffectUi(current.document.html);
    const revNames = yield* source.revisionNames;
    for (const [other, otherName] of revNames) {
      const stem = otherName.endsWith(".html") ? otherName.slice(0, -5) : otherName;
      if (!published.has(stem)) continue;
      const otherExec = yield* source.executingFor(other);
      if (
        otherExec.identity === current.identity &&
        namesEffectUi(otherExec.document.html) === currentEffectUi
      ) {
        return `${page.assets}/${revisionPath(stem)}`;
      }
    }
    return null;
  },
);

/** Compose OpenGraph and Twitter card `<meta data-lf-runtime>` elements for one page. */
export const siteMetadata = (
  pageRoot: string,
  page: Pick<SitePage, "title" | "description" | "image">,
): string => {
  const properties: Readonly<Record<string, string>> = {
    "og:type": "website",
    "og:site_name": SITE_NAME,
    "og:title": page.title,
    "og:description": page.description,
    "og:url": `${SITE_ORIGIN}${pageRoot}/`,
    "og:image": `${SITE_ORIGIN}${page.image}`,
    "og:image:alt": page.title,
  };
  return (
    Object.entries(properties)
      .map(([name, content]) => runtimeElement("meta", { property: name, content }))
      .join("") +
    runtimeElement("meta", { name: "twitter:card", content: "summary_large_image" })
  );
};

/** The context a hosted page's own routes run in, whether to answer a visitor or to
 * capture the answers the page store keeps. */
export const hostedPageRequest = (
  manifest: SiteManifest,
  publicRoot: string,
  request: Pick<
    PageRequestContext,
    | "source"
    | "liveSamples"
    | "requestUrl"
    | "runtime"
    | "shutdownSignal"
    | "dispatch"
    | "noteEventFindings"
    | "onFault"
  >,
): PageRequestContext => {
  const page = manifest.pages[publicRoot]!;
  const pageRoot = publicRoot === "/" ? "" : publicRoot;
  return {
    ...request,
    ownerSource: request.source,
    pageRoot,
    ownerRoot: pageRoot,
    pageScope: "",
    isSample: false,
    keyed: false,
    release: manifest.release,
    serverId: serverIdOf(manifest),
    token: "",
    extraHead: siteMetadata(pageRoot, page),
    assetRoot: (revision) => publishedRevisionRoot(request.source, page, revision),
  };
};

// --- Structured `leaf-agent` boundary logging & fault formatting ---

export const boundedDetail = (message: string): string =>
  message.length <= FAULT_DETAIL_LIMIT
    ? message
    : `…${message.slice(-FAULT_DETAIL_LIMIT)}`;

export const errorClassName = (error: unknown): string => {
  if (Predicate.isObject(error) && typeof error["_tag"] === "string" && error["_tag"]) {
    return error["_tag"];
  }
  return error instanceof Error && error.name ? error.name : "Error";
};

export const errorDetailMessage = (error: unknown): string => {
  if (error instanceof Error) return error.message;
  if (Predicate.isObject(error)) {
    if (typeof error["reason"] === "string") return error["reason"];
    if (typeof error["message"] === "string") return error["message"];
  }
  return String(error);
};

export const faultFields = (
  error: unknown,
): { readonly error: string; readonly detail?: string } => {
  const detail = boundedDetail(errorDetailMessage(error));
  return { error: errorClassName(error), ...(detail ? { detail } : {}) };
};

export const terminalFault = (
  terminal: Readonly<Record<string, unknown>>,
): { readonly detail?: string } => {
  const err = terminal["error"];
  return Predicate.isObject(err) && typeof err["message"] === "string" && err["message"]
    ? { detail: boundedDetail(err["message"]) }
    : {};
};

export const agentEventFields = (
  eventIds: ReadonlyArray<string>,
): Readonly<Record<string, unknown>> =>
  eventIds.length === 1 ? { eventId: eventIds[0] } : { eventIds };

/** Format one or more compact JSONL `leaf-agent` log lines (expanding `eventIds`). */
export const formatAgentLogLines = (
  event: string,
  fields: Readonly<Record<string, unknown>> = {},
): ReadonlyArray<string> => {
  const { eventIds, ...rest } = fields;
  const readings = Array.isArray(eventIds)
    ? eventIds.map((eventId) => ({ ...rest, eventId }))
    : [rest];
  return readings.map((reading) =>
    JSON.stringify({ component: "leaf-agent", event, ...reading }),
  );
};

interface AgentLogService {
  readonly emit: (
    event: string,
    fields?: Readonly<Record<string, unknown>>,
  ) => Effect.Effect<void>;
}

/**
 * Structured `leaf-agent` log sink defaulting to atomic stdout lines so
 * Cloudflare Workers Observability captures every record; tests override it via
 * `Effect.provideService(AgentLog, ...)`.
 */
export const AgentLog = Context.Reference<AgentLogService>(
  "leaf/worker/server/AgentLog",
  {
    defaultValue: () => ({
      emit: (event, fields) =>
        Effect.forEach(
          formatAgentLogLines(event, fields),
          (line) => writeFdLine(1, line).pipe(Effect.ignore),
          { discard: true },
        ),
    }),
  },
);

/** Emit one content-free structured `leaf-agent` record (or one per `eventIds`). */
export const logAgent = (
  event: string,
  fields?: Readonly<Record<string, unknown>>,
): Effect.Effect<void> =>
  Effect.gen(function* () {
    const sink = yield* AgentLog;
    yield* sink.emit(event, fields);
  });
