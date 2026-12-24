/**
 * Shared manifest schema, public route resolution, social link-card metadata,
 * and structured `leaf-agent` logging for the hosted website server.
 */
import {
  Clock,
  Context,
  Effect,
  FileSystem,
  Layer,
  Option,
  Path,
  type PlatformError,
  Predicate,
  Schema,
} from "effect";
import { writeFdLine } from "../../server/platform/fs-ops";
import { RefusedError } from "../../server/platform/refusals";
import { runtimeElement } from "../../server/serving/delivery";
import type { PageSource, PageSourceError } from "../../server/serving/page-source";
import { PAGE_RESOURCE_RE } from "../../server/serving/routes";
import { canonicalPath } from "../../server/storage/files";

/** Manifest written by `leaf-dev site build`, relative to the site root. */
export const SITE_MANIFEST = "_leaf/site.json";

/** Hosted-agent clause package added to every published site page. */
export const HOSTED_PACKAGE = "worker/leaf_website/hosted-agent";

export const SITE_ORIGIN = "https://leaf.page";
const SITE_NAME = "leaf";
export const WEBSITE_AGENT = "Agent";
export const WEBSITE_AGENT_SESSION = "leaf-website-agent";
export const PUBLICATION = { agent: WEBSITE_AGENT } as const;
export const PORT = 8080;
export const FAULT_DETAIL_LIMIT = 500;

export const AGENT_START_PATH = "/_leaf/agent/start";
export const AGENT_FAIL_PATH = "/_leaf/agent/fail";
export const AGENT_PREWARM_PATH = "/_leaf/agent/prewarm";

const SitePageEntrySchema = Schema.Struct({
  directory: Schema.String,
  assets: Schema.String,
  kind: Schema.Literals(["product", "example"]),
  layer: Schema.optionalKey(Schema.String),
  state: Schema.optionalKey(Schema.String),
  states: Schema.optionalKey(Schema.Record(Schema.String, Schema.String)),
  revisions: Schema.optionalKey(Schema.Array(Schema.String)),
  title: Schema.String,
  description: Schema.String,
  image: Schema.String,
});

export type SitePageEntry = typeof SitePageEntrySchema.Type;

const SiteManifestSchema = Schema.Struct({
  release: Schema.String,
  scope: Schema.optionalKey(Schema.String),
  drafts_format: Schema.optionalKey(Schema.String),
  routes: Schema.optionalKey(
    Schema.Struct({
      layer: Schema.Array(Schema.String),
      session: Schema.Array(Schema.String),
      files: Schema.Array(Schema.String),
    }),
  ),
  pages: Schema.Record(Schema.String, SitePageEntrySchema),
  carried: Schema.optionalKey(Schema.String),
});

export type SiteManifest = typeof SiteManifestSchema.Type;

const SiteManifestJsonSchema = Schema.fromJsonString(SiteManifestSchema);

/** Read and decode `<siteRoot>/_leaf/site.json`. */
export const readSiteManifest = Effect.fn("manifest.readSiteManifest")(function* (
  siteRoot: string,
): Effect.fn.Return<
  SiteManifest,
  RefusedError | PlatformError.PlatformError,
  FileSystem.FileSystem | Path.Path
> {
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

/** One published route: URL root (`""` for `/`) paired with its canonical directory. */
export type PageRoute = readonly [pageRoot: string, pageDir: string];

/** Sort manifest page entries longest URL root first and resolve their directories. */
export const pageRoutes = Effect.fn("manifest.pageRoutes")(function* (
  siteRoot: string,
  pages: Readonly<Record<string, SitePageEntry>>,
): Effect.fn.Return<
  ReadonlyArray<PageRoute>,
  PlatformError.PlatformError,
  FileSystem.FileSystem | Path.Path
> {
  const pathService = yield* Path.Path;
  const sorted = Object.entries(pages).sort(([a], [b]) => b.length - a.length);
  const out: Array<PageRoute> = [];
  for (const [publicRoot, page] of sorted) {
    const resolved = yield* canonicalPath(
      pathService.resolve(siteRoot, page.directory),
    );
    out.push([publicRoot === "/" ? "" : publicRoot, resolved]);
  }
  return out;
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
      if (!PAGE_RESOURCE_RE.test(inside) && !inside.startsWith("/_leaf/agent/")) {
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
  pages: Readonly<Record<string, SitePageEntry>>,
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
  function* (
    source: PageSource,
    page: SitePageEntry,
    revision: number,
  ): Effect.fn.Return<string | null, PageSourceError> {
    const published = new Set(page.revisions ?? []);
    if (published.size === 0) return null;
    if (page.layer !== undefined) {
      const layer = yield* source.layerFor(revision);
      if (layer.identity !== page.layer) return null;
    }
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
        return `${page.assets}/revisions/${stem}`;
      }
    }
    return null;
  },
);

/** Compose OpenGraph and Twitter card `<meta data-lf-runtime>` elements for one page. */
export const siteMetadata = (
  pageRoot: string,
  page: Pick<SitePageEntry, "title" | "description" | "image">,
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

// --- Structured `leaf-agent` boundary logging & fault formatting ---

export const boundedDetail = (message: string): string =>
  message.length <= FAULT_DETAIL_LIMIT
    ? message
    : `…${message.slice(-FAULT_DETAIL_LIMIT)}`;

export const errorClassName = (error: unknown): string => {
  if (Predicate.isObject(error)) {
    if (typeof error["_tag"] === "string" && error["_tag"].length > 0) {
      return error["_tag"];
    }
    if (error instanceof Error && error.name.length > 0) {
      return error.name;
    }
    const ctor = (error as { constructor?: { name?: unknown } }).constructor?.name;
    if (typeof ctor === "string" && ctor.length > 0 && ctor !== "Object") {
      return ctor;
    }
  }
  return "Error";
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
  const message = boundedDetail(errorDetailMessage(error));
  return {
    error: errorClassName(error),
    ...(message.length > 0 ? { detail: message } : {}),
  };
};

export const terminalFault = (
  terminal: Readonly<Record<string, unknown>>,
): { readonly detail?: string } => {
  const err = terminal["error"];
  if (!Predicate.isObject(err) || typeof err["message"] !== "string" || !err["message"]) {
    return {};
  }
  return { detail: boundedDetail(err["message"]) };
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
  const readings: ReadonlyArray<Readonly<Record<string, unknown>>> = Array.isArray(
    eventIds,
  )
    ? eventIds.map((eventId) => ({ ...rest, eventId }))
    : [rest];
  return readings.map((reading) =>
    JSON.stringify({ component: "leaf-agent", event, ...reading }),
  );
};

export interface AgentLogService {
  readonly emit: (
    event: string,
    fields?: Readonly<Record<string, unknown>>,
  ) => Effect.Effect<void>;
}

/**
 * Structured `leaf-agent` log sink. Defaults to atomic stdout lines so
 * Cloudflare Workers Observability captures every record; tests can provide
 * an in-memory collector layer.
 */
export class AgentLog extends Context.Service<AgentLog, AgentLogService>()(
  "leaf/worker/server/AgentLog",
) {
  static readonly stdoutLayer: Layer.Layer<AgentLog> = Layer.succeed(
    AgentLog,
    AgentLog.of({
      emit: (event, fields) =>
        Effect.forEach(
          formatAgentLogLines(event, fields),
          (line) => writeFdLine(1, line).pipe(Effect.ignore),
          { discard: true },
        ),
    }),
  );
}

/** Emit one content-free structured `leaf-agent` record (or one per `eventIds`). */
export const logAgent = (
  event: string,
  fields?: Readonly<Record<string, unknown>>,
): Effect.Effect<void> =>
  Effect.serviceOption(AgentLog).pipe(
    Effect.flatMap(
      Option.match({
        onSome: (sink) => sink.emit(event, fields),
        onNone: () =>
          Effect.forEach(
            formatAgentLogLines(event, fields),
            (line) => writeFdLine(1, line).pipe(Effect.ignore),
            { discard: true },
          ),
      }),
    ),
  );

/** Whole milliseconds elapsed since a `Clock.currentTimeMillis` reading. */
export const elapsedMs = (startedMs: number): Effect.Effect<number> =>
  Clock.currentTimeMillis.pipe(Effect.map((now) => Math.max(0, Math.round(now - startedMs))));
