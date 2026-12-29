/**
 * Public Leaf site with edge reads and isolated canonical mutation sessions.
 *
 * Cloudflare serves untouched pages at the edge. A browser cookie selects a private
 * Durable Object, one per page protocol and store format, holding canonical page
 * records and server-produced dormant responses. Saved content loads without starting
 * Linux. Mutations wake the Leaf server, which restores the record before
 * admission and publishes the record and matching delivery atomically before
 * acknowledgement. The server owns all event and activity rules; this Worker stores and
 * routes their output.
 * A visitor's records outlive a deploy at the same page protocol and store format
 * (`storage.ts`), as a local page outlives a Leaf update: the next release's container
 * restores them and serves them on its own runtime, and a new protocol or format selects
 * new records. The maintainer chose this over a record per release, which reset every
 * visitor's comments, choices and agent thread at each deploy.
 * A deploy reaches the edge and a session object at different moments, so each request
 * to an object names the scope the object was chosen by (`askSession`), and one whose
 * release has another touches no record and says the site is being updated.
 * Every answer names its release (`Leaf-Release`), and a tab reloads at one that names
 * another than its document's (`transport/server-client.js`). A deploy carries the
 * release it replaces, and the edge answers a request that names a release it holds as
 * that release, so a tab still opening as a deploy lands isn't reloaded. A document
 * request names none, and gets the release the edge serves now (`answeringRelease`), or
 * the deployed one where that release lacks the page. A visitor's own page moves to the
 * deployed release as their container does (`VisitorSession`), and a saved response
 * serves only the release whose container captured it.
 * Disposable sample URLs carry the opaque container object ID alongside their own
 * random capability, so an opaque-origin child uses native requests without a browser
 * session cookie. This routing reference selects a container only beneath that sample
 * capability; it grants no access to its parent page.
 * Accepted browser events start their agent task in the already-selected user
 * container without holding the browser acknowledgement open. A page fault reported
 * from a passive session is the published page failing, so the edge logs it for the
 * site's maintainers instead of activating a container to hold it. The runtime's other
 * reports from a passive session, its viewport geometry and the messages it has shown
 * whole, are answered there unrecorded, since neither is a gesture that opens private
 * state. Analytics Engine
 * records accepted product events; Workers Observability records the execution path,
 * whose only page words are a bounded fault `reason`. Native invocation
 * logs hold request headers; browser diagnostics read that evidence by trace ID.
 */

import { DurableObject, WorkerEntrypoint } from "cloudflare:workers";
import * as Clock from "effect/Clock";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Schedule from "effect/Schedule";
import * as Schema from "effect/Schema";
import type {
  Event,
  ServedEventResponse,
  ServedSampleResponse,
  ServedState,
} from "../../browser/types/contract.js";
import {
  CACHE_CONTROL,
  PUBLIC_IMMUTABLE_ASSET_HEADERS,
  parseByteRange,
  sampleCorsHeaders,
} from "../../server/serving/http-policy";
import { PORT, SITE_MANIFEST, SITE_ORIGIN, WEBSITE_AGENT } from "../server/constants";
import {
  blobDigest,
  HEALTH_PATH,
  SiteManifestSchema,
  STORE_PATHS,
  type DraftsAnswer,
  type SiteManifest,
  type SitePage,
} from "../server/protocol";
import {
  deliverDocumentAnswer,
  PageStore,
  prepareStateDelivery,
  readDraftsSave,
  readPublication,
  readPublicationCommit,
  sha256Hex,
} from "./storage";

import { agentLog, dispatchAgentTask, prewarmContainer } from "./agent";
import {
  projectInteractionBatch,
  sampleInteractionReference,
  startsTyping,
  type InteractionProjection,
} from "./interactions";
import { proxyModelRequest } from "./model-proxy";
import {
  activeScope,
  askSession,
  containerId,
  COPY_KEPT,
  copyCookies,
  isPrivatePageRequest,
  needsPageSlash,
  hex,
  pageRoute,
  readBoundedText,
  RECORD_SCOPE,
  releaseAssetRoute,
  releasedPageRoot,
  sampleHeaders,
  sampleObjectId,
  sessionCookie,
  sessionFromCookie,
  sessionReference,
  type PageRoute,
} from "./routing";

export interface Env {
  ASSETS: Fetcher;
  PAGES: DurableObjectNamespace<VisitorSession>;
  WEBSITE_EVENTS: AnalyticsEngineDataset;
  CF_VERSION_METADATA: WorkerVersionMetadata;
  SOURCE_AGENT_RATE_LIMITER: RateLimit;
  MODEL_RATE_LIMITER: RateLimit;
  OPENAI_API_KEY: string;
}

// The fields of the runtime's `reportPageError` event the edge reads. Admission stays
// the container's: this only recognizes a fault, which the edge logs and never admits.
const pageFaultSchema = Schema.Struct({
  kind: Schema.Literal("error"),
  text: Schema.String,
  revision: Schema.optional(Schema.Finite),
});
// The fields of the runtime's `read` event the edge reads, to answer it unrecorded.
const pageReadSchema = Schema.Struct({
  kind: Schema.Literal("read"),
  attempt: Schema.optional(Schema.String),
});
const passiveEventSchema = Schema.Union([pageFaultSchema, pageReadSchema]);
const decodePassiveEvent = Schema.decodeUnknownOption(passiveEventSchema);
const MAX_PASSIVE_EVENT_BYTES = 64 * 1024;
// How much of a page fault's words the edge logs.
const PAGE_FAULT_REASON_CHARS = 300;
// Workers Logs captures at most 256 KiB across the whole invocation. Leave room for
// request metadata so an accepted batch can be read back without truncation.
const MAX_INTERACTION_BYTES = 128 * 1024;
const PAGE_STORE_HOST = "leaf-state.internal";
const MODEL_HOST = "api.openai.com";
// The container's Leaf server (`Dockerfile`), and the environment it starts with.
// Codex holds a dummy key that only the model proxy accepts, and trusts the CA that
// Cloudflare's HTTPS interception signs with.
const CONTAINER_ENV = {
  LEAF_AGENT: WEBSITE_AGENT,
  OPENAI_API_KEY: "leaf-outbound-proxy",
  CODEX_CA_CERTIFICATE: "/etc/cloudflare/certs/cloudflare-containers-ca.crt",
  LEAF_PAGE_STORE_URL: `https://${PAGE_STORE_HOST}`,
};
// A page's first write waits while its container boots and composes the page's layer,
// CPU-bound work that takes about 8.7 s on `basic`'s 1/4 vCPU and 1.9 s on one vCPU.
// Cloudflare bills CPU only as it is used, so the smallest custom instance, one vCPU
// with the 3 GiB it requires, costs less than `standard-1`'s 1/2 vCPU with 4 GiB.
const CONTAINER_INSTANCE = { vcpu: 1, memoryMib: 3072, diskMb: 4000 };
// How long a container keeps running after its visitor last did something, or their agent
// last asked the model something (`VisitorSession.alarm`). It is also the inactivity
// timeout, which Cloudflare counts from when the object goes inactive, and without which
// it stops the container soon after that.
const CONTAINER_IDLE_MS = 10 * 60 * 1000;
// The session object's key for when its visitor last came, noted at most once an hour,
// since each note is a write.
const LAST_VISIT = "last-visit";
const VISIT_NOTED_MS = 60 * 60 * 1000;
// The session object's key for the release whose image its container runs.
const CONTAINER_RELEASE = "container-release";
// A started container answers on its port within about 7 s. One that has not answered
// in many times that is stuck, and the request that waits on it fails.
const CONTAINER_READY_MS = 120_000;
const CONTAINER_POLL_MS = 100;
// A start the platform can't place yet, as just after another container stopped or
// with the account's vCPU all in use, is tried again, at growing intervals from the
// first, for this long.
const CONTAINER_PLACING_MS = 15_000;
const CONTAINER_PLACING_PAUSE_MS = 250;
// An upload reaches Cloudflare's edges over some seconds, from 5 to 80 as measured on
// leaf.page, and until then one browser's requests land on either version. So a version
// opens, serving its own release, only once every edge should be running it.
const SETTLING_MS = 5 * 60 * 1000;
interface AcceptedEvent {
  event: Event;
  needsReply: boolean;
}

// Why a container did not come to answer, in the platform's words, which the visitor's
// response and the log give. The exit code is there where its process ran and exited.
class ContainerStartError extends Schema.TaggedError<
  ContainerStartError,
  { readonly brand: unique symbol }
>()("ContainerStartError", {
  message: Schema.String,
  exitCode: Schema.optionalKey(Schema.Finite),
}) {}

function startError(cause: unknown): ContainerStartError {
  const code = exitCode(cause);
  return new ContainerStartError({
    message: errorDetail(cause),
    ...(code !== undefined && { exitCode: code }),
  });
}

/** The session object's name for itself, which its container's outbound requests carry. */
interface OutboundProps {
  session: string;
}

declare global {
  namespace Cloudflare {
    interface GlobalProps {
      mainModule: typeof import("./index");
    }
  }
}

/**
 * One visitor's session at one record scope (`SiteManifest`): their page records, and
 * the container that runs Leaf on them.
 *
 * The object chooses its container's image when it starts one, from the Worker
 * version it runs (Durable Object scheduling, `wrangler.toml`), so every container a
 * deploy's object starts runs that deploy's image. The object restarts on the deployed
 * code at the deploy (`code_update_strategy`), and its first request afterwards stops
 * a container still running the previous image, cutting off an agent turn running
 * then. The maintainer chose this over letting that container run until it idles. The
 * previous image's server and the deployed Worker share no version for what they send
 * each other, so its saves could fail with no reload to rescue the visitor; a page the
 * deploy added is one the previous image doesn't have; and a visitor who keeps their
 * container busy would never reach the deployed release.
 */
export class VisitorSession extends DurableObject<Env> {
  private store: PageStore | null = null;
  // The start in progress, which every request arriving meanwhile waits on.
  private starting: Promise<void> | null = null;

  constructor(ctx: DurableObjectState, env: Env) {
    super(ctx, env);
    // A container outlives the object's restart, but not the idle timeout the previous
    // instance set, and its outbound routes still name the previous code's handler.
    const container = ctx.container;
    if (container?.running)
      void ctx.blockConcurrencyWhile(async () => {
        await this.routeOutbound();
        await container.setInactivityTimeout(CONTAINER_IDLE_MS);
        this.watch();
      });
  }

  // Made at its first use, since making it writes its tables, and a deleted copy's object
  // must hold nothing.
  private get pages(): PageStore {
    return (this.store ??= new PageStore(this.ctx.storage));
  }

  // Every request from the visitor's browser is a visit, an open tab's own included.
  private async visited(): Promise<void> {
    const { kv } = this.ctx.storage;
    const now = Date.now();
    if (now - (kv.get<number>(LAST_VISIT) ?? 0) < VISIT_NOTED_MS) return;
    if ((await this.ctx.storage.getAlarm()) === null)
      await this.ctx.storage.setAlarm(now + CONTAINER_IDLE_MS);
    kv.put(LAST_VISIT, now);
  }

  /** Run the container for `CONTAINER_IDLE_MS` from now: the visitor did something, if
   * only scroll, or their agent asked the model something. */
  async stay(): Promise<void> {
    await this.ctx.storage.setAlarm(Date.now() + CONTAINER_IDLE_MS);
  }

  /** Stop the container once `CONTAINER_IDLE_MS` have passed since the last `stay`. A tab
   * in front holds a request for news, so its object is never inactive. Delete the
   * visitor's copy once the cookies that lead to it have ended (`copyCookies`): `COPY_KEPT`
   * after their last visit, and two hours for a visit not noted. */
  async alarm(): Promise<void> {
    const { container, storage } = this.ctx;
    await this.ctx.blockConcurrencyWhile(async () => {
      if (container?.running) await container.destroy();
      const visit = storage.kv.get<number>(LAST_VISIT);
      if (visit === undefined) return;
      const due = visit + COPY_KEPT * 1000 + 2 * VISIT_NOTED_MS;
      if (Date.now() < due) return storage.setAlarm(due);
      await storage.deleteAll();
      this.store = null;
    });
  }

  // Hear the container stop, however it stops, so that `running` reads false at once
  // and the next request is answered from the saved records or starts a new one.
  private watch(): void {
    void this.ctx.container!.monitor().then(
      () => logContainerStop(null),
      (reason: unknown) => logContainerStop(reason),
    );
  }

  /** A request the container sent its page store, which `SessionOutbound` passes on.
   * The object answers it under its own code and refuses a container on another release
   * before reading or writing anything (`storage.ts`). The handler can't: Cloudflare can
   * run it on a newer Worker version than the object for some seconds after a deploy,
   * and the object can restart on newer code while a request the handler passed is on
   * its way. */
  async pageStore(request: Request): Promise<Response> {
    const { own: manifest } = await heldReleases(this.env);
    if (request.headers.get("Leaf-Release") !== manifest.release) {
      return new Response(`the page store serves release ${manifest.release}`, {
        status: 409,
      });
    }
    const path = new URL(request.url).pathname;
    if (request.method === "GET" && path === STORE_PATHS.records) {
      return this.pages.records(manifest);
    }
    if (request.method === "PUT" && path === STORE_PATHS.prepare) {
      const publication = readPublication(await request.json());
      return Response.json(await this.pages.prepare(publication, manifest));
    }
    const digest = blobDigest(path);
    if (digest !== null && request.method === "PUT") {
      await this.pages.saveBlob(digest, await request.arrayBuffer());
      return new Response(null, { status: 204 });
    }
    if (request.method === "PUT" && path === STORE_PATHS.publication) {
      this.pages.publish(readPublicationCommit(await request.json()));
      return new Response(null, { status: 204 });
    }
    if (request.method === "PUT" && path === STORE_PATHS.drafts) {
      const save = readDraftsSave(await request.json());
      return Response.json({
        drafts: this.pages.saveDrafts(save, manifest),
      } satisfies DraftsAnswer);
    }
    return new Response("unknown page storage operation", { status: 404 });
  }

  // Every request the container sends goes to `SessionOutbound`, which names this
  // object as its owner, so the container reaches only this session's records and the
  // model API. Its Internet access is otherwise off.
  private async routeOutbound(): Promise<void> {
    const container = this.ctx.container!;
    const outbound = this.ctx.exports.SessionOutbound({
      props: { session: this.ctx.id.toString() },
    });
    await container.interceptOutboundHttps("*", outbound);
    await container.interceptAllOutboundHttp(outbound);
  }

  private destroyIfRunning(): Effect.Effect<void> {
    const container = this.ctx.container!;
    return Effect.suspend(() =>
      container.running
        ? Effect.promise(() => container.destroy().catch(() => undefined))
        : Effect.void,
    );
  }

  private startEffect(): Effect.Effect<void, ContainerStartError> {
    const self = this;
    const container = this.ctx.container!;
    return Effect.gen(function* () {
      const { release } = yield* Effect.tryPromise({
        try: async () => (await heldReleases(self.env)).own,
        catch: startError,
      });
      self.ctx.storage.kv.put(CONTAINER_RELEASE, release);
      yield* Effect.promise(() => self.stay());
      yield* Effect.tryPromise({
        try: () => self.routeOutbound(),
        catch: startError,
      });
      const attemptStart = Effect.gen(function* () {
        container.start({
          image: container.images.leaf!,
          instance: CONTAINER_INSTANCE,
          enableInternet: false,
          env: CONTAINER_ENV,
        });
        self.watch();
        yield* Effect.tryPromise({
          try: () => container.setInactivityTimeout(CONTAINER_IDLE_MS),
          catch: startError,
        });
        yield* self.readyEffect();
      });
      // A container still running never answered in time, and a process that ran
      // and exited carries its exit code; a start the platform could not place
      // carries neither, and is tried again.
      const placing = (yield* Clock.currentTimeMillis) + CONTAINER_PLACING_MS;
      yield* attemptStart.pipe(
        Effect.retry({
          schedule: Schedule.exponential(CONTAINER_PLACING_PAUSE_MS).pipe(
            Schedule.while(
              ({ now, output }) => now + Duration.toMillis(output) < placing,
            ),
          ),
          while: (error) => !container.running && error.exitCode === undefined,
        }),
        Effect.tapError(() => self.destroyIfRunning()),
      );
    });
  }

  // The start or recovery in progress, begun by the first request that needs it. A
  // running container that lost a connection is given until its health route answers
  // again, and is stopped if it never does, so the next request starts another.
  private recovered(): Promise<void> {
    this.starting ??= Effect.runPromise(
      this.readyEffect().pipe(Effect.tapError(() => this.destroyIfRunning())),
    ).finally(() => (this.starting = null));
    return this.starting;
  }

  // Resolve once the container's server answers its health route
  // (`worker/server/http.ts`), which `start` returns before; reject
  // with the runtime's reason once the container has stopped.
  private readyEffect(): Effect.Effect<void, ContainerStartError> {
    const container = this.ctx.container!;
    return Effect.gen(function* () {
      const health = yield* Effect.try({
        try: () => container.getTcpPort(PORT),
        catch: startError,
      });
      const deadline = (yield* Clock.currentTimeMillis) + CONTAINER_READY_MS;
      const probe = Effect.gen(function* () {
        const now = yield* Clock.currentTimeMillis;
        yield* Effect.tryPromise({
          try: async () => {
            const answer = await health.fetch(`http://container${HEALTH_PATH}`, {
              signal: AbortSignal.timeout(Math.max(deadline - now, 1)),
            });
            await answer.body?.cancel();
            if (!answer.ok) {
              throw new Error(`the container's health route answered ${answer.status}`);
            }
          },
          catch: startError,
        });
      }).pipe(
        Effect.catch((error) =>
          container.running
            ? Effect.fail(error)
            : Effect.promise(() =>
                container.monitor().then(
                  () =>
                    new ContainerStartError({
                      message: "the container exited",
                      exitCode: 0,
                    }),
                  startError,
                ),
              ).pipe(Effect.flatMap(Effect.fail)),
        ),
      );
      yield* probe.pipe(
        Effect.retry({
          schedule: Schedule.spaced(CONTAINER_POLL_MS),
          while: () =>
            Effect.map(
              Clock.currentTimeMillis,
              (now) => container.running && now < deadline,
            ),
        }),
      );
    });
  }

  private running(): Promise<void> {
    if (this.starting === null && !this.ctx.container!.running)
      this.starting = Effect.runPromise(this.startEffect()).finally(
        () => (this.starting = null),
      );
    return this.starting ?? Promise.resolve();
  }

  // One attempt at the container's answer, starting the container where it is stopped.
  private async attempt(request: Request): Promise<Attempt> {
    try {
      await this.running();
    } catch (error) {
      // One the platform couldn't place is a wait the tab sits out; one that ran and
      // exited is a fault the tab shows (`host/state-feed.js`).
      const status = exitCode(error) === undefined ? 503 : 500;
      return lostAttempt("start", "Failed to start container", error, status);
    }
    let response: Response;
    try {
      response = await this.ctx
        .container!.getTcpPort(PORT)
        .fetch(request.url.replace(/^https:/, "http:"), request);
    } catch (error) {
      return lostAttempt("disconnected", "Lost the container's connection", error, 500);
    }
    // Verify bodies the container stamped with `Leaf-Body-SHA256` before forwarding
    // them out of the container TCP relay, and strip the internal digest header.
    const expectedDigest = response.headers.get("Leaf-Body-SHA256");
    if (expectedDigest !== null) {
      let bytes: ArrayBuffer;
      try {
        bytes = await response.arrayBuffer();
      } catch (error) {
        return lostAttempt(
          "disconnected",
          "Lost the container's connection",
          error,
          500,
        );
      }
      const actualDigest = await sha256Hex(bytes);
      if (actualDigest !== expectedDigest) {
        return lostAttempt(
          "corrupted",
          "Corrupted container response body",
          `digest mismatch (${bytes.byteLength} bytes, expected ${expectedDigest.slice(0, 12)}, got ${actualDigest.slice(0, 12)})`,
          502,
        );
      }
      const headers = new Headers(response.headers);
      headers.delete("Leaf-Body-SHA256");
      response = new Response(bytes, {
        status: response.status,
        statusText: response.statusText,
        headers,
      });
    }
    if (response.status < 500) return { response, failure: null };
    // The Leaf server names the session on its own answers (`Leaf-Session`,
    // `worker/server/http.ts`) and logs page_fault for them.
    return {
      response,
      failure: {
        source: response.headers.has("Leaf-Session") ? "adapter" : "unclassified",
      },
    };
  }

  private async forward(request: Request): Promise<Response> {
    // A tab sends these with nobody using it.
    if (!/\/api\/(news|reader|state)$/.test(new URL(request.url).pathname))
      await this.stay();
    // A connection lost while the container starts or restarts says nothing about
    // the request, so a request Leaf answers the same way twice gets one more
    // attempt, once the container answers its health route again or a new one has
    // started, rather than showing the visitor a 500: a read, a reader snapshot,
    // which atomically replaces the page's `reader.json` (`server/records/reader.ts`),
    // or a draft, which names its generation (`server/serving/drafts.ts`). Any other
    // write may already have reached Leaf, so its loss reaches the caller instead.
    const replay =
      request.method === "GET" || request.method === "HEAD"
        ? request
        : request.method === "POST" &&
            /\/api\/(draft|reader)$/.test(new URL(request.url).pathname)
          ? request.clone()
          : null;
    const first = await this.attempt(request);
    if (first.failure === null) return first.response;
    const retry =
      (first.failure.source === "disconnected" ||
        first.failure.source === "corrupted") &&
      replay !== null;
    logHttpError(request, first.response, first.failure, retry);
    if (!retry) return first.response;
    await first.response.body?.cancel();
    if (first.failure.source === "disconnected")
      await this.recovered().catch(() => undefined);
    const second = await this.attempt(replay);
    if (second.failure !== null)
      logHttpError(request, second.response, second.failure, false);
    return second.response;
  }

  async fetch(request: Request): Promise<Response> {
    const url = new URL(request.url);
    if (releasedPageRoot(url.pathname) !== null)
      return (
        (await releasedFile(request, this.env)) ??
        new Response("not found", { status: 404 })
      );
    const { own: manifest } = await heldReleases(this.env);
    const asked = request.headers.get(RECORD_SCOPE);
    if (asked !== null && asked !== manifest.scope) return siteUpdating();
    await this.visited();
    // Requests that arrive meanwhile wait, so none reaches the container being stopped.
    if (
      this.ctx.container?.running &&
      this.ctx.storage.kv.get(CONTAINER_RELEASE) !== manifest.release
    )
      await this.ctx.blockConcurrencyWhile(async () => {
        if (
          this.ctx.container?.running &&
          this.ctx.storage.kv.get(CONTAINER_RELEASE) !== manifest.release
        )
          await this.ctx.container.destroy();
      });
    if (!this.ctx.container?.running) {
      const route = pageRoute(url.pathname, manifest);
      if (route !== null) {
        // Live samples exist only inside a running container, so a stopped one
        // holds none and answers 404 instead of waking.
        if (sampleObjectId(route.inside) !== null) {
          return new Response("not found", { status: 404 });
        }
        // Optional reader snapshots are useful only to a running agent.
        // Like captured previews, a dormant page acknowledges them without work.
        if (request.method === "POST" && route.inside === "api/reader") {
          return new Response(null, { status: 204 });
        }
        if (request.method !== "GET" && request.method !== "HEAD") {
          return this.forward(request);
        }
        let path = route.inside;
        if (path === "api/state") {
          const revision = requestedViewRevision(url, request);
          if (revision) path += `?revision=${revision}`;
        }
        // A response saved under another release names that release's files, so the
        // deployed release's container answers in its place.
        const response = await this.pages.response(route.root, path, request, manifest);
        if (response !== null) return response;
      }
    }
    return this.forward(request);
  }
}

type HttpFailure =
  | { source: "adapter" | "unclassified" }
  | { source: "start" | "disconnected" | "corrupted"; detail: string };

interface Attempt {
  response: Response;
  failure: HttpFailure | null;
}

// A container that failed to start or dropped the connection, as the visitor's 503
// or 500.
// The platform's sentence about it is the log's `detail`; neither the server's body nor
// the request URL is logged.
function lostAttempt(
  source: "start" | "disconnected" | "corrupted",
  summary: string,
  error: unknown,
  status: number,
): Attempt {
  const detail = errorDetail(error);
  return {
    response: new Response(`${summary}: ${detail}`, { status }),
    failure: { source, detail },
  };
}

function errorDetail(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

// The exit code the runtime gives a container's process that ran and exited.
function exitCode(error: unknown): number | undefined {
  const code = (error as { exitCode?: unknown } | null)?.exitCode;
  return typeof code === "number" ? code : undefined;
}

// A container's exit, with the runtime's reason where it gives one, such as an idle
// stop or an exit code.
function logContainerStop(reason: unknown): void {
  console.log({
    component: "leaf-container",
    event: "container_stopped",
    ...(reason !== null && {
      detail: errorDetail(reason),
    }),
  });
}

function logHttpError(
  request: Request,
  response: Response,
  failure: HttpFailure,
  retried: boolean,
): void {
  console.error({
    component: "leaf-container",
    event: "http_error",
    method: request.method,
    status: response.status,
    ...failure,
    retried,
  });
}

/** Every request a session's container sends out. The session object that started the
 * container names itself in `props`, so no URL, cookie or header the container sends
 * selects another visitor's records. */
export class SessionOutbound extends WorkerEntrypoint<Env, OutboundProps> {
  async fetch(request: Request): Promise<Response> {
    const { session } = this.ctx.props;
    switch (new URL(request.url).hostname) {
      case PAGE_STORE_HOST:
        try {
          const store = this.env.PAGES.get(this.env.PAGES.idFromString(session));
          return await store.pageStore(request);
        } catch (error) {
          // A handler that throws reaches the container as a connection closed without
          // a response, so answer with the store's reason for the container to log.
          return new Response(errorDetail(error), { status: 500 });
        }
      case MODEL_HOST:
        // A turn asks the model something every few seconds, so one that runs on after
        // its visitor went quiet keeps its container.
        this.ctx.waitUntil(
          this.env.PAGES.get(this.env.PAGES.idFromString(session)).stay(),
        );
        return proxyModelRequest(request, this.env, session);
      default:
        return new Response("Origin is disallowed", { status: 520 });
    }
  }
}

function randomSessionId(): string {
  return hex(crypto.getRandomValues(new Uint8Array(16)));
}

function siteUpdating(): Response {
  return new Response(
    '<!doctype html><html lang="en"><meta name="viewport" content="width=device-width">' +
      "<title>leaf.page</title><p>leaf.page is being updated. " +
      "This page will open by itself.",
    {
      status: 503,
      headers: {
        "Cache-Control": "no-store",
        "Content-Type": "text/html; charset=utf-8",
        Refresh: "2",
      },
    },
  );
}

// The events a passive session's runtime sends on its own, which the edge answers
// rather than activating a private container to hold them. Null for any other event,
// which goes to the container as before.
//
// A passive session reads the published page, whose author is the site. A fault it
// reports owes no reply, so it would start no agent work; in a container it would only
// wait for the visitor's first agent turn, whose agent did not write the page either. So
// it belongs in the edge's log, where the site's maintainers read
// (`recordPageFault`). A read is the runtime's report that an agent message was on
// screen, not a gesture, so like geometry it opens no private state (`unrecordedRead`).
async function passiveEvent(
  request: Request,
): Promise<typeof passiveEventSchema.Type | null> {
  const raw = await readBoundedText(request.clone(), MAX_PASSIVE_EVENT_BYTES);
  if (raw === null) return null;
  let value: unknown;
  try {
    value = JSON.parse(raw);
  } catch {
    return null;
  }
  return Option.getOrNull(decodePassiveEvent(value));
}

// The runtime sends no read until its session is active (`records/thread/read.js`), so this
// answers one that arrives anyway, as from a tab whose runtime predates that rule. It
// is refused as final, which the runtime takes as "don't send it again this visit", and
// under a 200, since a browser logs a failed fetch as a console error.
function unrecordedRead(
  read: typeof pageReadSchema.Type,
  manifest: SiteManifest,
  route: PageRoute,
  reference: string,
): Response {
  const refusal: ServedEventResponse = {
    ok: false,
    final: true,
    error: "A published page records no reads until you act on it",
    findings: [],
    ...(read.attempt !== undefined && { attempt: read.attempt }),
  };
  const answer = Response.json(refusal);
  stampPassive(answer.headers, route, manifest, reference);
  return answer;
}

function recordPageFault(
  request: Request,
  fault: typeof pageFaultSchema.Type,
  manifest: SiteManifest,
  route: PageRoute,
  reference: string,
): Response {
  console.log({
    component: "leaf-page-error",
    event: "browser_page_error",
    reference,
    route: route.root,
    // The document's release, which a tab not yet reloaded past a deploy still names,
    // beside the edge's.
    release: request.headers.get("Leaf-Release"),
    currentRelease: manifest.release,
    revision: fault.revision ?? null,
    reason: fault.text.slice(0, PAGE_FAULT_REASON_CHARS),
  });
  const answer = new Response(null, { status: 204 });
  stampPassive(answer.headers, route, manifest, reference);
  return answer;
}

type InteractionIdentity =
  | { reference: string; sampleReference?: never }
  | { sampleReference: string; reference?: never };

async function recordInteractions(
  request: Request,
  route: PageRoute,
  identity: InteractionIdentity,
  release: string,
  admitted: (batch: InteractionProjection) => void = () => undefined,
): Promise<Response> {
  const raw = await readBoundedText(request, MAX_INTERACTION_BYTES);
  if (raw === null)
    return new Response("interaction batch is too large", { status: 413 });
  let value: unknown;
  try {
    value = JSON.parse(raw);
  } catch {
    return new Response("invalid interaction batch", { status: 400 });
  }
  const batch = projectInteractionBatch(value);
  if (batch === null) return new Response("invalid interaction batch", { status: 400 });
  console.log({
    component: "leaf-interaction",
    event: "client_batch",
    ...identity,
    route: route.root,
    release,
    ...batch,
  });
  admitted(batch);
  return new Response(null, { status: 204 });
}

// The event an accepted POST's answer names, and whether a turn starts for it, as the
// event door says (`withState` in server/serving/event-endpoint.ts).
async function acceptedEvent(response: Response): Promise<AcceptedEvent | null> {
  if (!response.ok) return null;
  try {
    const answer = (await response.json()) as ServedEventResponse;
    if (answer.ok !== true) return null;
    return { event: answer.event, needsReply: answer.needs_reply };
  } catch {
    return null;
  }
}

function recordAcceptedEvent(
  env: Env,
  route: PageRoute,
  release: string,
  reference: string,
  accepted: AcceptedEvent,
): void {
  env.WEBSITE_EVENTS.writeDataPoint({
    indexes: [accepted.event.id],
    blobs: [
      route.root,
      route.kind,
      accepted.event.kind,
      accepted.event.verb ?? null,
      release,
      reference,
    ],
    doubles: [accepted.event.revision ?? 0, accepted.needsReply ? 1 : 0],
  });
}

// The headers naming the release and layer an edge answer belongs to.
function stampDelivery(headers: Headers, page: SitePage, manifest: SiteManifest): void {
  headers.set("Leaf-Layer", page.layer);
  headers.set("Leaf-Release", manifest.release);
}

// The headers of each answer the edge gives itself to a session that has not acted on
// the page, the state answer a published document carries included.
function stampPassive(
  headers: Headers,
  page: SitePage,
  manifest: SiteManifest,
  reference: string,
): void {
  headers.set("Leaf-Session", "passive");
  headers.set("Leaf-Session-Reference", reference);
  stampDelivery(headers, page, manifest);
}

/** A release whose files this version holds, and where they stand in its assets. */
type HeldRelease = SiteManifest & { root: string };
interface HeldReleases {
  own: HeldRelease;
  /** The release this version replaces, where the deploy carried it
   * (`leaf-dev site carry`). */
  replaced: HeldRelease | null;
}

// The isolate keeps the manifests once a request has read them, and keeps no promise of
// them: a promise settles only in the request that made it, so one shared while pending
// never settles for the others once that request ends, as when its browser navigates
// away, and every later request in the isolate fails.
const manifests = new WeakMap<object, HeldReleases>();

async function heldReleases(env: Env): Promise<HeldReleases> {
  const known = manifests.get(env.ASSETS as object);
  if (known) return known;
  const own = await readManifest(env, "");
  const held = {
    own,
    replaced: own.carried === undefined ? null : await readManifest(env, own.carried),
  };
  manifests.set(env.ASSETS as object, held);
  return held;
}

const decodeSiteManifest = Schema.decodeUnknownSync(SiteManifestSchema);

async function readManifest(env: Env, root: string): Promise<HeldRelease> {
  const response = await env.ASSETS.fetch(
    new Request(`${SITE_ORIGIN}${root}/${SITE_MANIFEST}`),
  );
  if (!response.ok) throw new Error(`site manifest returned ${response.status}`);
  return { ...decodeSiteManifest(await response.json()), root };
}

function requestedViewRevision(url: URL, request: Request): string | null {
  return (
    url.searchParams.getAll("revision").at(-1) ||
    request.headers.get("Leaf-View-Revision")
  );
}

/** Whether some edges may still run the version before this one. */
function settling(env: Env): boolean {
  return Date.now() < Date.parse(env.CF_VERSION_METADATA.timestamp) + SETTLING_MS;
}

/** The release that answers a request: the one it names, as a tab asking for its state
 * names its document's, and otherwise the one this version serves now. */
function answeringRelease(
  request: Request,
  env: Env,
  { own, replaced }: HeldReleases,
): HeldRelease {
  const named = request.headers.get("Leaf-Release");
  if (replaced === null || named === own.release) return own;
  return named === replaced.release || settling(env) ? replaced : own;
}

// The file one release has at a public path. A fetched asset's headers are immutable, so
// this takes the one copy each edge answer makes; the stamps after it edit that copy in
// place.
async function releaseAsset(
  request: Request,
  env: Env,
  { root }: HeldRelease,
  pathname: string,
): Promise<Response> {
  const url = new URL(request.url);
  url.pathname = root + pathname;
  const response = await env.ASSETS.fetch(new Request(url, request));
  const answer = new Response(response.body, response);
  // The asset server sends a document asked for by its file name to its address.
  const location = answer.headers.get("Location");
  if (location !== null) answer.headers.set("Location", location.slice(root.length));
  return answer;
}

const QVALUE_RE = /^(?:0(?:\.\d{0,3})?|1(?:\.0{0,3})?)$/;

/** Whether an RFC 9110 §12.5.3 `Accept-Encoding` header accepts `coding` (`q > 0`). */
function acceptsEncoding(header: string | undefined, coding: string): boolean {
  if (!header) return false;
  for (const part of header.split(",")) {
    const [rawCoding, ...params] = part.split(";");
    if (rawCoding?.trim().toLowerCase() !== coding) continue;
    let q = 1;
    for (const param of params) {
      const trimmed = param.trim();
      if (!/^q=/i.test(trimmed)) continue;
      const raw = trimmed.slice(2);
      q = QVALUE_RE.test(raw) ? Number(raw) : 0;
    }
    return q > 0;
  }
  return false;
}

/** The copy of a release's file that the build compressed as far as Brotli goes
 * (`worker/bundle-runtime.mjs`, `compressStartup`), or null where it made none or the
 * browser doesn't read Brotli. Cloudflare rewrites the request's own header, and says
 * apart from it what the browser accepts. */
async function compressedAsset(
  request: Request,
  env: Env,
  manifest: HeldRelease,
  pathname: string,
): Promise<Response | null> {
  const { clientAcceptEncoding } = (request.cf ?? {}) as IncomingRequestCfProperties;
  if (!acceptsEncoding(clientAcceptEncoding, "br")) return null;
  const file = await releaseAsset(request, env, manifest, `/_leaf/br${pathname}`);
  if (file.status === 404) return null;
  file.headers.set("Content-Encoding", "br");
  file.headers.set("Vary", "Accept-Encoding");
  return new Response(file.body, {
    status: file.status,
    headers: file.headers,
    encodeBody: "manual",
  });
}

/** The file at a release's own address (`/_leaf-release/<release>/<page>/…`), or null
 * where this version doesn't hold that release. Once the version is open its headers name
 * its own release, so a tab that couldn't start on the one it replaces reloads onto it
 * (`bootstrap.ts`). */
async function releasedFile(request: Request, env: Env): Promise<Response | null> {
  const { pathname } = new URL(request.url);
  const { own, replaced } = await heldReleases(env);
  for (const manifest of replaced === null ? [own] : [own, replaced]) {
    const released = releaseAssetRoute(pathname, manifest);
    if (released === null) continue;
    const response =
      (await compressedAsset(request, env, manifest, released.pathname)) ??
      (await releaseAsset(request, env, manifest, released.pathname));
    stampDelivery(response.headers, released.page, settling(env) ? manifest : own);
    for (const [key, value] of Object.entries(PUBLIC_IMMUTABLE_ASSET_HEADERS)) {
      response.headers.set(key, value);
    }
    return response;
  }
  return null;
}

// What a tab gets that shows the visitor's own copy, once that copy is out of reach.
// Naming a release that isn't the tab's has it reload onto the published page.
function copyGone(): Response {
  return new Response(null, {
    status: 204,
    headers: { "Leaf-Release": "none", "Cache-Control": "no-store" },
  });
}

/** The page's published state for the revision a tab shows, or its active one's where the
 * page never had that revision, as a tab left open across a release that starts
 * visitors' copies again names one of the copy before. */
async function staticState(
  request: Request,
  env: Env,
  manifest: HeldRelease,
  route: PageRoute,
  reference: string,
): Promise<Response> {
  const viewRevision = requestedViewRevision(new URL(request.url), request);
  const statePath = route.states[viewRevision ?? ""] ?? route.state;
  const url = new URL(manifest.root + statePath, request.url);
  const response = await env.ASSETS.fetch(new Request(url));
  if (!response.ok) return new Response("state unavailable", { status: 503 });
  const state = (await response.json()) as ServedState;
  prepareStateDelivery(state, request);
  const answer = Response.json(state, {
    headers: {
      "Cache-Control": CACHE_CONTROL,
    },
  });
  stampPassive(answer.headers, route, manifest, reference);
  return answer;
}

/** The part of a file that `request` asks for, cut out as the file streams past, since a
 * film held whole for each viewer could fill the Worker's memory. Cloudflare's asset
 * server always sends the whole file, and Safari plays a video only from a server that
 * sends parts. The site build writes the size of the film. */
function askedPart(request: Request, response: Response): Response {
  const sizeHeader = response.headers.get("Leaf-File-Size");
  if (sizeHeader === null || response.status !== 200 || !response.body) return response;
  const size = Number(sizeHeader);
  const range = parseByteRange(request.headers.get("Range"), size);
  if (range === undefined) return response;
  if (range === "unsatisfiable") {
    void response.body.cancel();
    return new Response(null, {
      status: 416,
      headers: { "Content-Range": `bytes */${size}` },
    });
  }
  const { start, end } = range;
  let passed = 0;
  const part = new TransformStream<Uint8Array, Uint8Array>({
    transform(chunk, controller) {
      const asked = chunk.subarray(
        Math.max(start - passed, 0),
        Math.max(end - passed, 0),
      );
      if (asked.length) controller.enqueue(asked);
      passed += chunk.length;
      if (passed >= end) controller.terminate();
    },
  });
  const headers = new Headers(response.headers);
  headers.delete("Content-Length");
  headers.set("Content-Range", `bytes ${start}-${end - 1}/${size}`);
  return new Response(response.body.pipeThrough(part), { status: 206, headers });
}

const NO_SERVICE_WORKER = `self.addEventListener("install", () => self.skipWaiting());
self.addEventListener("activate", (event) =>
  event.waitUntil(self.registration.unregister()),
);
`;

/** X's iPhone app opens a link in a browser of its own, whose round buttons float over
 * the page's last 48px, and whose safe area doesn't count them. */
const X_BUTTONS =
  "<style data-lf-runtime>:root:root { --lf-inset-bottom: 48px; }</style>";
const headFor = (request: Request) =>
  request.headers.get("User-Agent")?.includes("Twitter for iPhone") ? X_BUTTONS : "";

export default {
  async fetch(request: Request, env: Env, ctx: ExecutionContext): Promise<Response> {
    const requestStarted = Date.now();
    const url = new URL(request.url);
    const pathname = url.pathname;
    if (isPrivatePageRequest(pathname)) {
      return new Response("not found", { status: 404 });
    }
    // Leaf registers no service worker, and a browser asks for the script of one it has
    // on each visit, so the answer is a worker that removes itself.
    if (request.headers.has("Service-Worker")) {
      return new Response(NO_SERVICE_WORKER, {
        headers: {
          "Cache-Control": "no-store",
          "Content-Type": "text/javascript",
          "Service-Worker-Allowed": "/",
        },
      });
    }
    const secure = url.protocol === "https:";
    const cookie = request.headers.get("Cookie");
    const existing = sessionFromCookie(cookie, secure);
    const releases = await heldReleases(env);
    const { own } = releases;
    const { scope } = own;
    const releasedRoot = releasedPageRoot(pathname);
    if (releasedRoot !== null) {
      if (request.method === "OPTIONS")
        return new Response(null, {
          status: 204,
          headers: {
            "Access-Control-Allow-Origin": "*",
            "Access-Control-Allow-Methods": "GET, HEAD, OPTIONS",
            "Access-Control-Allow-Headers": "*",
          },
        });
      const held = await releasedFile(request, env);
      if (held !== null) return held;
      // A session object moves to a new release before this edge does, and holds the
      // files of the release whose document it gave the visitor. Their cookie names that
      // object, at a scope the upload may have moved.
      const given = activeScope(cookie, secure, releasedRoot);
      if (
        (request.method === "GET" || request.method === "HEAD") &&
        existing !== null &&
        given !== null
      )
        return askSession(env, containerId(existing, given), request);
      return new Response("not found", { status: 404 });
    }
    let manifest = answeringRelease(request, env, releases);
    let route = pageRoute(pathname, manifest);
    // A page that this upload adds is its own release's from the start.
    if (route === null) {
      manifest = own;
      route = pageRoute(pathname, manifest);
    }
    const marked = route && activeScope(cookie, secure, route.root);
    // An upload that moves the record scope leaves a visitor's own page behind, so their
    // tab reloads onto the published one rather than reading a published state as its own.
    if (marked !== scope && marked === manifest.scope) {
      manifest = own;
      route = pageRoute(pathname, manifest);
    }
    if (route === null) {
      return askedPart(request, await env.ASSETS.fetch(request));
    }
    if (needsPageSlash(pathname, route)) {
      const canonical = new URL(request.url);
      canonical.pathname += "/";
      return Response.redirect(canonical.toString(), 308);
    }

    // An opaque sample has no session cookie. The first sample segment carries a
    // namespace object ID for routing; the server admits only the independent random
    // sample capability. Nested samples retain this first routing reference.
    const sampleTarget = sampleObjectId(route.inside);
    if (sampleTarget !== null) {
      if (request.method === "OPTIONS") {
        return new Response(null, {
          status: 204,
          headers: sampleCorsHeaders(request.headers),
        });
      }
      let id: DurableObjectId;
      try {
        id = env.PAGES.idFromString(sampleTarget);
      } catch {
        return new Response("not found", {
          status: 404,
          headers: sampleCorsHeaders(request.headers),
        });
      }
      const sampleReference =
        request.method === "POST" && route.inside.endsWith("/api/interaction")
          ? sampleInteractionReference(
              `/${route.inside.slice(0, -"/api/interaction".length)}`,
            )
          : null;
      const interaction =
        sampleReference === null ? null : { request: request.clone(), sampleReference };
      const forwarded = new Request(request);
      forwarded.headers.delete("Cookie");
      const fetched = await env.PAGES.get(id).fetch(forwarded);
      // Every answer reaches the opaque frame readable, including one the session
      // object gives for its stopped or lost container rather than the Leaf server.
      const headers = sampleHeaders(request.headers, fetched.headers);
      if (route.inside.endsWith("/api/release")) headers.delete("Leaf-Session");
      // The page showing the sample can be on another release (`showing`, below), and
      // would reload at an answer that names the container's.
      headers.delete("Leaf-Release");
      headers.delete("Leaf-Layer");
      const { status, statusText } = fetched;
      const response = new Response(fetched.body, { status, statusText, headers });
      // Only the container can admit this capability. After admission, retain the
      // same bounded, redacted cloud evidence as a parent batch; the clone lets
      // the native request also keep its full local trace.
      if (interaction !== null && response.status === 204)
        await recordInteractions(
          interaction.request,
          route,
          { sampleReference: interaction.sampleReference },
          manifest.release,
        );
      return response;
    }

    // Leaf's pages post only from the site itself, and a live sample's posts are answered
    // above.
    if (
      request.method === "POST" &&
      request.headers.get("Sec-Fetch-Site") === "cross-site"
    )
      return new Response("leaf.page takes no posts from other sites", { status: 403 });

    const active = marked === scope;
    const sessionId = existing ?? randomSessionId();
    const privateContainer = containerId(sessionId, scope);
    const reference = sessionReference(sessionId);
    if (request.method === "POST" && route.inside === "api/interaction") {
      if (existing === null) {
        return new Response("interaction batch has no page session", { status: 400 });
      }
      return recordInteractions(
        request,
        route,
        { reference },
        manifest.release,
        (batch) => {
          if (active && batch.entries.some(({ trusted }) => trusted))
            ctx.waitUntil(env.PAGES.getByName(privateContainer).stay());
          if (startsTyping(batch))
            ctx.waitUntil(
              prewarmContainer(env, privateContainer, reference, route.root),
            );
        },
      );
    }
    // Reader snapshots are disposable context, not a gesture that opens private state.
    if (!active && request.method === "POST" && route.inside === "api/reader") {
      return new Response(null, { status: 204 });
    }
    if (!active && request.method === "POST" && route.inside === "api/event") {
      const event = await passiveEvent(request);
      if (event?.kind === "read") {
        return unrecordedRead(event, manifest, route, reference);
      }
      if (event?.kind === "error")
        return recordPageFault(request, event, manifest, route, reference);
    }
    if (!active && request.method === "GET" && route.inside === "api/state") {
      return staticState(request, env, manifest, route, reference);
    }
    // Only a tab on the visitor's own copy asks for news.
    if (!active && request.method === "GET" && route.inside === "api/news")
      return copyGone();
    // An active page's current document and its versions belong to its private
    // record, including on ordinary reload, since their addresses don't name their
    // content: a record an earlier release saved holds its own versions, which the
    // release's published ones of the same number are not. So does a revision's
    // document, which carries the visitor's own answers to that revision. Media and a
    // revision's resources are named by their content, so a published copy is the same
    // file. The DO can serve these documents while the container sleeps.
    const isDocument =
      route.resource === "document" || /^revisions\/[^/]+$/.test(route.inside);
    // A visitor from before documents carried an answer may hold a validator, and an
    // answer that the document hasn't changed would leave them the old one.
    if (isDocument) {
      // The asset server sends a visitor from a document's file name to the address
      // without `.html`, and a record knows the document by its file name.
      const file = new URL(url);
      if (active && /^(revisions|versions)\/[^/.]+$/.test(route.inside))
        file.pathname += ".html";
      request = new Request(file, request);
      request.headers.delete("If-None-Match");
      request.headers.delete("If-Modified-Since");
    }
    if (
      (request.method === "GET" || request.method === "HEAD") &&
      route.resource !== "api" &&
      !(active && isDocument)
    ) {
      let response = await releaseAsset(request, env, manifest, pathname);
      let publisher = manifest;
      const other = manifest === own ? releases.replaced : own;
      if (response.status === 404 && route.resource === "session" && other !== null) {
        const found = await releaseAsset(request, env, other, pathname);
        if (found.status !== 404) {
          response = found;
          publisher = other;
        }
      }
      const published = publisher.pages[route.root]!;
      stampDelivery(response.headers, published, publisher);
      // A tab reloading at the address of a version only the visitor's own copy had.
      if (
        response.status === 404 &&
        !active &&
        request.headers.get("Sec-Fetch-Mode") === "navigate"
      )
        return Response.redirect(url.origin + route.root.replace(/\/?$/, "/"), 302);
      if (
        response.status !== 404 ||
        route.resource !== "session" ||
        existing === null ||
        !active
      ) {
        if (!response.headers.get("Content-Type")?.startsWith("text/html")) {
          return response;
        }
        // The published reading a document carries is the visit's first state answer,
        // given as `staticState` gives it.
        const document = await deliverDocumentAnswer(
          response,
          (headers, state) => {
            prepareStateDelivery(state, request);
            stampPassive(headers, published, publisher, reference);
          },
          headFor(request),
        );
        // The document carries no validator, as no Leaf server's does
        // (`CACHE_CONTROL`, `server/serving/http-policy.ts`): a copy the browser
        // revalidated would give the tab the clock of the load that stored it.
        document.headers.delete("ETag");
        document.headers.set("Cache-Control", CACHE_CONTROL);
        document.headers.set("Leaf-Session-Reference", reference);
        document.headers.set(
          "Server-Timing",
          `leaf;dur=${Date.now() - requestStarted}`,
        );
        if (existing === null) {
          document.headers.append("Set-Cookie", sessionCookie(sessionId, secure));
        }
        return document;
      }
    }
    // A published page opens its live sample in a container, which can be on a later
    // release than the tab around an upload. The sample is of the container's own copy of
    // the page, and its answer is the tab's release's, so opening a page with one doesn't
    // reload it.
    const showing = !active && route.inside === "api/samples";
    if (showing) {
      request = new Request(request);
      request.headers.delete("Leaf-View-Revision");
    }
    const answered = askSession(env, privateContainer, request);
    const handOver = async (response: Response) => {
      const accepted = await acceptedEvent(response);
      if (accepted) {
        // The release of the container that admitted it.
        const admitting = response.headers.get("Leaf-Release") ?? manifest.release;
        recordAcceptedEvent(env, route, admitting, reference, accepted);
      }
      if (accepted?.needsReply) {
        const sourceId = request.headers.get("CF-Connecting-IP") ?? sessionId;
        const params = {
          containerId: privateContainer,
          reference,
          route: route.root,
          eventId: accepted.event.id,
          sourceId,
        };
        agentLog("event_accepted", params, {
          durationMs: Date.now() - requestStarted,
        });
        // TODO: an event starts no agent where the container's answer to it is lost on
        // the way here and the container runs on (issue #4080), until a turn ends or
        // another container restores the page.
        await dispatchAgentTask(env, params);
      }
    };
    if (request.method === "POST" && route.inside === "api/event") {
      const copy = answered.then((response) => response.clone());
      ctx.waitUntil(copy.then(handOver));
      await copy;
    }
    const response = await answered;
    let body: BodyInit | null = response.body;
    if (request.method === "POST" && route.inside === "api/samples" && response.ok) {
      const answer = (await response.json()) as ServedSampleResponse;
      const allocated = new URL(answer.url, request.url);
      const objectId = env.PAGES.idFromName(privateContainer).toString();
      allocated.pathname = `${allocated.pathname.slice(0, -1)}~${objectId}/`;
      answer.url = allocated.pathname;
      answer.page = `${answer.page}~${objectId}`;
      body = JSON.stringify(answer);
    }
    const isHtml = response.headers.get("Content-Type")?.startsWith("text/html");
    const answer = isHtml
      ? await deliverDocumentAnswer(
          response,
          (headers) => headers.set("Leaf-Session-Reference", reference),
          headFor(request),
        )
      : new Response(body, response);
    if (body !== response.body) {
      answer.headers.delete("Content-Length");
      answer.headers.delete("Content-Encoding");
    }
    answer.headers.set("Leaf-Session-Reference", reference);
    if (showing) stampDelivery(answer.headers, route, manifest);
    // Only the Leaf server's own answer, which names its session (`Leaf-Session:
    // active`), shows the container holds the page. The session object's failure for a
    // container that never started names none, so neither the visitor's cookie nor
    // their browser pins later reads to that container.
    // Showing a page's live samples writes nothing on it, so a published page stays one,
    // whose open tab asks no container for news. The same goes for a sample's release.
    if (request.method === "POST" && route.inside === "api/samples")
      answer.headers.delete("Leaf-Session");
    if (answer.headers.has("Leaf-Session"))
      for (const each of copyCookies(sessionId, secure, route.root, scope, cookie))
        answer.headers.append("Set-Cookie", each);
    else if (existing === null)
      answer.headers.append("Set-Cookie", sessionCookie(sessionId, secure));
    if (isHtml) {
      answer.headers.set("Server-Timing", `leaf;dur=${Date.now() - requestStarted}`);
    }
    return answer;
  },
};
