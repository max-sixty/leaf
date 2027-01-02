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
 * another than its document's (`transport/server-client.js`). For up to 80 s after an
 * upload, as measured on leaf.page, one browser's requests land on either version, and a
 * tab can stay open for days. So the edge answers a request that names a release as that
 * release, older or newer than its own, and reads its files from the address each release
 * keeps (`releaseNamed`). A document request names none, and gets the edge's own release.
 * A visitor's own page moves to the deployed release as their container does
 * (`VisitorSession`), and a saved response serves only the release whose container
 * captured it.
 * Disposable sample URLs carry the opaque container object ID alongside their own
 * random capability, so an opaque-origin child uses native requests without a browser
 * session cookie. This routing reference selects a container only beneath that sample
 * capability; it grants no access to its parent page.
 * Opened any other way than in a frame of one of the site's own pages, the address
 * answers with a link to the page that made the sample (`showsSampleAlone`).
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
import * as Console from "effect/Console";
import * as Deferred from "effect/Deferred";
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
import {
  PORT,
  RATE_LIMITED,
  SITE_MANIFEST,
  SITE_ORIGIN,
  WEBSITE_AGENT,
} from "../server/constants";
import {
  blobDigest,
  HEALTH_PATH,
  pageRoute,
  releaseAssetRoute,
  SiteManifestSchema,
  STORE_PATHS,
  type DraftsAnswer,
  type PageRoute,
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
  givenRelease,
  isPrivatePageRequest,
  jsonValue,
  needsPageSlash,
  hex,
  readBoundedText,
  RECORD_SCOPE,
  releaseCookie,
  releaseOrigin,
  sampleHeaders,
  samplePlaceholder,
  sampleTarget,
  sessionCookie,
  sessionFromCookie,
  sessionReference,
  showsSampleAlone,
  sourceOf,
} from "./routing";
import { runWorker, WorkerEnv, type Env } from "./services";

export type { Env } from "./services";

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
// How many containers the site may run at once, and how many of them for one source
// (`ContainerSlots`). Each person behind an office's or a class's one address takes one
// to comment or to read a page with a live sample.
const SITE_CONTAINERS = 1000;
const SOURCE_CONTAINERS = 100;
// How often a container in use renews its slot among them, which lasts until the
// container would stop, and this much longer.
const SLOT_RENEWED_MS = 60 * 1000;
// The session object's key for when its visitor last came, noted at most once an hour,
// since each note is a write.
const LAST_VISIT = "last-visit";
const VISIT_NOTED_MS = 60 * 60 * 1000;
// The session object's key for the release whose image its container runs. An object
// without it has had no container, so it holds no copy.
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
interface AcceptedEvent {
  event: Event;
  needsReply: boolean;
}

// Why a container did not come to answer, in the platform's words, which the visitor's
// response and the log give. The exit code is there where its process ran and exited.
// One the site had no slot for (`ContainerSlots`) is from `capacity`, and never tried.
class ContainerStartError extends Schema.TaggedError<
  ContainerStartError,
  { readonly brand: unique symbol }
>()("ContainerStartError", {
  source: Schema.Literals(["start", "capacity"]),
  message: Schema.String,
  exitCode: Schema.optionalKey(Schema.Finite),
}) {}

// An attempt at a request that ended with no answer to forward: the response the visitor
// gets in its place (`summary: detail`, at `status`, or `atCapacity`), and what the log
// says.
class LostAttemptError extends Schema.TaggedError<
  LostAttemptError,
  { readonly brand: unique symbol }
>()("LostAttemptError", {
  source: Schema.Literals(["start", "capacity", "disconnected", "corrupted"]),
  summary: Schema.String,
  detail: Schema.String,
  status: Schema.Finite,
}) {}

const connectionLost = (cause: unknown) =>
  new LostAttemptError({
    source: "disconnected",
    summary: "Lost the container's connection",
    detail: errorDetail(cause),
    status: 500,
  });

const decodeExitCode = Schema.decodeUnknownOption(
  Schema.Struct({ exitCode: Schema.Finite }),
);

function startError(cause: unknown): ContainerStartError {
  const decoded = decodeExitCode(cause);
  return new ContainerStartError({
    source: "start",
    message: errorDetail(cause),
    ...(Option.isSome(decoded) && { exitCode: decoded.value.exitCode }),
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

/** The slots of the containers the site runs, all in the object named `site`, so that one
 * statement counts a source's and everyone's. While the object fails, no container starts,
 * and each running one stops once the time it was last given ends. */
export class ContainerSlots extends DurableObject<Env> {
  private readonly sql = this.ctx.storage.sql;

  constructor(ctx: DurableObjectState, env: Env) {
    super(ctx, env);
    this.sql.exec(
      "CREATE TABLE IF NOT EXISTS slots (session TEXT PRIMARY KEY, source TEXT, ends INTEGER)",
    );
  }

  /** Give a session's container a slot, or false where its source or the site has none
   * free. */
  take(session: string, source: string): boolean {
    const now = Effect.runSync(Clock.currentTimeMillis);
    this.sql.exec("DELETE FROM slots WHERE session = ? OR ends <= ?", session, now);
    return (
      this.sql
        .exec(
          `INSERT INTO slots SELECT ?1, ?2, ?3
           WHERE (SELECT count(*) FROM slots) < ?4
             AND (SELECT count(*) FROM slots WHERE source = ?2) < ?5 RETURNING session`,
          session,
          source,
          now + CONTAINER_IDLE_MS + SLOT_RENEWED_MS,
          SITE_CONTAINERS,
          SOURCE_CONTAINERS,
        )
        .toArray().length > 0
    );
  }

  /** Keep a running container's slot, or false where it has ended. */
  renew(session: string): boolean {
    const now = Effect.runSync(Clock.currentTimeMillis);
    return (
      this.sql
        .exec(
          "UPDATE slots SET ends = ? WHERE session = ? AND ends > ? RETURNING session",
          now + CONTAINER_IDLE_MS + SLOT_RENEWED_MS,
          session,
          now,
        )
        .toArray().length > 0
    );
  }

  /** Free the slot of a container that didn't start. */
  release(session: string): void {
    this.sql.exec("DELETE FROM slots WHERE session = ?", session);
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
  // The start or recovery in progress, which every request arriving meanwhile waits on.
  private starting: Deferred.Deferred<void, ContainerStartError> | null = null;
  // When the container's slot is next renewed.
  private slotDue = 0;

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

  /** Ask for this session's slot, as `ask` says. */
  private slot<A>(
    ask: (slots: DurableObjectStub<ContainerSlots>, session: string) => Promise<A>,
  ): Effect.Effect<A, ContainerStartError> {
    return Effect.tryPromise({
      try: () => ask(this.env.SLOTS.getByName("site"), this.ctx.id.toString()),
      catch: startError,
    });
  }

  private get hasCopy(): boolean {
    return this.ctx.storage.kv.get(CONTAINER_RELEASE) !== undefined;
  }

  // Every request from the visitor's browser is a visit, an open tab's own included, once
  // there is a copy to keep for them.
  private visitedEffect(): Effect.Effect<void> {
    const self = this;
    return Effect.gen(function* () {
      if (!self.hasCopy) return;
      const { kv } = self.ctx.storage;
      const now = yield* Clock.currentTimeMillis;
      if (now - (kv.get<number>(LAST_VISIT) ?? 0) < VISIT_NOTED_MS) return;
      kv.put(LAST_VISIT, now);
    });
  }

  // Let a running container run for `CONTAINER_IDLE_MS` from now, and its slot as long. One
  // whose slot has ended, as where its alarm came late, may be one too many, and stops. One
  // whose slot can't be asked about stops when it was due to.
  private stayEffect(): Effect.Effect<void> {
    const self = this;
    return Effect.gen(function* () {
      if (!self.ctx.container?.running) return;
      const now = yield* Clock.currentTimeMillis;
      if (now >= self.slotDue) {
        if (!(yield* self.slot((slots, session) => slots.renew(session))))
          return yield* self.destroyIfRunning();
        self.slotDue = now + SLOT_RENEWED_MS;
      }
      yield* Effect.promise(() => self.ctx.storage.setAlarm(now + CONTAINER_IDLE_MS));
    }).pipe(Effect.ignore);
  }

  /** Keep a running container for `CONTAINER_IDLE_MS` from now: the visitor did
   * something, if only scroll, or their agent asked the model something. */
  stay(): Promise<void> {
    return runWorker(this.env, this.stayEffect());
  }

  /** Stop the container once `CONTAINER_IDLE_MS` have passed since the last `stay`. A tab
   * in front holds a request for news, so its object is never inactive. Delete the
   * visitor's copy once the cookies that lead to it have ended (`copyCookies`): `COPY_KEPT`
   * after their last visit, and two hours for a visit not noted. */
  alarm(): Promise<void> {
    const { container, storage } = this.ctx;
    const self = this;
    return this.ctx.blockConcurrencyWhile(() =>
      runWorker(
        this.env,
        Effect.gen(function* () {
          if (container?.running) {
            yield* Effect.promise(() => container.destroy());
          }
          const visit = storage.kv.get<number>(LAST_VISIT);
          if (visit === undefined) return;
          const due = visit + COPY_KEPT * 1000 + 2 * VISIT_NOTED_MS;
          if ((yield* Clock.currentTimeMillis) < due) {
            yield* Effect.promise(() => storage.setAlarm(due));
            return;
          }
          yield* Effect.promise(() => storage.deleteAll());
          self.store = null;
        }),
      ),
    );
  }

  // Hear the container stop, however it stops, so that `running` reads false at once
  // and the next request is answered from the saved records or starts a new one.
  private watch(): void {
    void this.ctx.container!.monitor().then(
      () => runWorker(this.env, logContainerStop(null)),
      (reason: unknown) => runWorker(this.env, logContainerStop(reason)),
    );
  }

  /** A request the container sent its page store, which `SessionOutbound` passes on.
   * The object answers it under its own code and refuses a container on another release
   * before reading or writing anything (`storage.ts`). The handler can't: Cloudflare can
   * run it on a newer Worker version than the object for some seconds after a deploy,
   * and the object can restart on newer code while a request the handler passed is on
   * its way. */
  pageStore(call: StoreCall): Promise<Response> {
    return runWorker(this.env, this.pageStoreEffect(call));
  }

  private pageStoreEffect(
    call: StoreCall,
  ): Effect.Effect<Response, SiteManifestError, WorkerEnv> {
    const self = this;
    const { method, path } = call;
    const json = (): unknown => JSON.parse(new TextDecoder().decode(call.body));
    return Effect.gen(function* () {
      const manifest = yield* ownRelease;
      if (call.release !== manifest.release) {
        return new Response(`the page store serves release ${manifest.release}`, {
          status: 409,
        });
      }
      if (method === "GET" && path === STORE_PATHS.records) {
        return self.pages.records();
      }
      if (method === "PUT" && path === STORE_PATHS.prepare) {
        const publication = readPublication(json());
        return Response.json(
          yield* Effect.promise(() => self.pages.prepare(publication, manifest)),
        );
      }
      const digest = blobDigest(path);
      if (digest !== null && method === "PUT") {
        yield* Effect.promise(() => self.pages.saveBlob(digest, call.body));
        return new Response(null, { status: 204 });
      }
      if (method === "PUT" && path === STORE_PATHS.publication) {
        self.pages.publish(readPublicationCommit(json()));
        return new Response(null, { status: 204 });
      }
      if (method === "PUT" && path === STORE_PATHS.drafts) {
        const save = readDraftsSave(json());
        return Response.json({
          drafts: self.pages.saveDrafts(save, manifest),
        } satisfies DraftsAnswer);
      }
      return new Response("unknown page storage operation", { status: 404 });
    });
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

  // Start the container in a slot of its source's, which one that doesn't come to run
  // gives back.
  private startEffect(
    source: string,
  ): Effect.Effect<void, ContainerStartError, WorkerEnv> {
    const self = this;
    return Effect.gen(function* () {
      const now = yield* Clock.currentTimeMillis;
      if (!(yield* self.slot((slots, session) => slots.take(session, source)))) {
        return yield* new ContainerStartError({
          source: "capacity",
          message: "the site or this source runs as many containers as it may",
        });
      }
      self.slotDue = now + SLOT_RENEWED_MS;
      yield* self.slottedStartEffect().pipe(
        Effect.onError(() =>
          Effect.gen(function* () {
            yield* self.destroyIfRunning();
            if (!self.ctx.container!.running)
              yield* Effect.ignore(
                self.slot((slots, session) => slots.release(session)),
              );
          }),
        ),
      );
    });
  }

  private slottedStartEffect(): Effect.Effect<void, ContainerStartError, WorkerEnv> {
    const self = this;
    const container = this.ctx.container!;
    return Effect.gen(function* () {
      const { release } = yield* ownRelease.pipe(Effect.mapError(startError));
      self.ctx.storage.kv.put(CONTAINER_RELEASE, release);
      const stops = (yield* Clock.currentTimeMillis) + CONTAINER_IDLE_MS;
      yield* Effect.promise(() => self.ctx.storage.setAlarm(stops));
      yield* self.visitedEffect();
      const attemptStart = Effect.gen(function* () {
        // The routes last until a container stops, so each one needs its own.
        yield* Effect.tryPromise({
          try: () => self.routeOutbound(),
          catch: startError,
        });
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
      );
    });
  }

  // Share one in-flight start or recovery across concurrent requests on this session.
  private shareStart(
    operation: Effect.Effect<void, ContainerStartError, WorkerEnv>,
  ): Effect.Effect<void, ContainerStartError, WorkerEnv> {
    const self = this;
    return Effect.suspend(() => {
      if (self.starting !== null) return Deferred.await(self.starting);
      const deferred = Deferred.makeUnsafe<void, ContainerStartError>();
      self.starting = deferred;
      return operation.pipe(
        Effect.onExit((exit) =>
          Effect.suspend(() => {
            self.starting = null;
            return Deferred.done(deferred, exit);
          }),
        ),
      );
    });
  }

  // The start or recovery in progress, begun by the first request that needs it. A
  // running container that lost a connection is given until its health route answers
  // again, and is stopped if it never does, so the next request starts another.
  private recoveredEffect(): Effect.Effect<void, ContainerStartError, WorkerEnv> {
    return this.shareStart(
      this.readyEffect().pipe(Effect.tapError(() => this.destroyIfRunning())),
    );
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
                      source: "start",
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

  private runningEffect(
    source: string,
  ): Effect.Effect<void, ContainerStartError, WorkerEnv> {
    return Effect.suspend(() =>
      this.starting !== null || !this.ctx.container!.running
        ? this.shareStart(this.startEffect(source))
        : Effect.void,
    );
  }

  // One attempt at the container's answer, starting the container where it is stopped.
  private attemptEffect(
    request: Request,
  ): Effect.Effect<Response, LostAttemptError, WorkerEnv> {
    const self = this;
    return Effect.gen(function* () {
      yield* self.runningEffect(sourceOf(request.headers.get("CF-Connecting-IP"))).pipe(
        Effect.mapError(
          ({ source, message, exitCode }) =>
            new LostAttemptError({
              source,
              summary: "Failed to start container",
              detail: message,
              // One the platform couldn't place is a wait the tab sits out; one that ran
              // and exited is a fault the tab shows (`host/state-feed.js`).
              status: exitCode === undefined ? 503 : 500,
            }),
        ),
      );
      const response = yield* Effect.tryPromise({
        try: () =>
          self.ctx
            .container!.getTcpPort(PORT)
            .fetch(request.url.replace(/^https:/, "http:"), request),
        catch: connectionLost,
      });
      // Verify bodies the container stamped with `Leaf-Body-SHA256` before forwarding
      // them out of the container TCP relay, and strip the internal digest header.
      const expectedDigest = response.headers.get("Leaf-Body-SHA256");
      if (expectedDigest === null) return response;
      const bytes = yield* Effect.tryPromise({
        try: () => response.arrayBuffer(),
        catch: connectionLost,
      });
      const actualDigest = yield* Effect.promise(() => sha256Hex(bytes));
      if (actualDigest !== expectedDigest) {
        return yield* new LostAttemptError({
          source: "corrupted",
          summary: "Corrupted container response body",
          status: 502,
          detail: `digest mismatch (${bytes.byteLength} bytes, expected ${expectedDigest.slice(0, 12)}, got ${actualDigest.slice(0, 12)})`,
        });
      }
      const headers = new Headers(response.headers);
      headers.delete("Leaf-Body-SHA256");
      return new Response(bytes, {
        status: response.status,
        statusText: response.statusText,
        headers,
      });
    });
  }

  private forwardEffect(request: Request): Effect.Effect<Response, never, WorkerEnv> {
    const self = this;
    return Effect.gen(function* () {
      // A tab sends these with nobody using it.
      if (!/\/api\/(stream|reader|state)$/.test(new URL(request.url).pathname)) {
        yield* self.stayEffect();
      }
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

      return yield* self.attemptEffect(request).pipe(
        Effect.catchIf(
          ({ source }) =>
            replay !== null && (source === "disconnected" || source === "corrupted"),
          (error) =>
            Effect.gen(function* () {
              yield* logHttpError(request, error.status, error, true);
              if (error.source === "disconnected")
                yield* Effect.ignore(self.recoveredEffect());
              return yield* self.attemptEffect(replay!);
            }),
        ),
        Effect.tap((response) =>
          response.status >= 500
            ? // The Leaf server names the session on its own answers (`Leaf-Session`,
              // `worker/server/http.ts`) and logs page_fault for them.
              logHttpError(
                request,
                response.status,
                {
                  source: response.headers.has("Leaf-Session")
                    ? "adapter"
                    : "unclassified",
                },
                false,
              )
            : Effect.void,
        ),
        Effect.catch((error) =>
          logHttpError(request, error.status, error, false).pipe(
            Effect.as(
              error.source === "capacity"
                ? atCapacity(request)
                : new Response(`${error.summary}: ${error.detail}`, {
                    status: error.status,
                  }),
            ),
          ),
        ),
      );
    });
  }

  fetch(request: Request): Promise<Response> {
    return runWorker(this.env, this.fetchEffect(request));
  }

  private fetchEffect(request: Request): Effect.Effect<Response, unknown, WorkerEnv> {
    const self = this;
    return Effect.gen(function* () {
      const url = new URL(request.url);
      const manifest = yield* ownRelease;
      const asked = request.headers.get(RECORD_SCOPE);
      if (asked !== null && asked !== manifest.scope) return siteUpdating();
      yield* self.visitedEffect();
      // Requests that arrive meanwhile wait, so none reaches the container being stopped.
      if (
        self.ctx.container?.running &&
        self.ctx.storage.kv.get(CONTAINER_RELEASE) !== manifest.release
      ) {
        yield* Effect.promise(() =>
          self.ctx.blockConcurrencyWhile(async () => {
            if (
              self.ctx.container?.running &&
              self.ctx.storage.kv.get(CONTAINER_RELEASE) !== manifest.release
            )
              await self.ctx.container.destroy();
          }),
        );
      }
      if (!self.ctx.container?.running) {
        // Live samples exist only inside a running container, so a stopped one
        // holds none and answers 404 instead of waking.
        if (sampleTarget(url.pathname) !== null) {
          return new Response("not found", { status: 404 });
        }
        const route = pageRoute(url.pathname, manifest);
        if (route !== null) {
          // Optional reader snapshots are useful only to a running agent.
          // Like captured previews, a dormant page acknowledges them without work.
          if (request.method === "POST" && route.inside === "api/reader") {
            return new Response(null, { status: 204 });
          }
          if (request.method !== "GET" && request.method !== "HEAD") {
            return yield* self.forwardEffect(request);
          }
          let path = route.inside;
          if (path === "api/state") {
            const revision = requestedViewRevision(url, request);
            if (revision) path += `?revision=${revision}`;
          }
          // A response saved under another release names that release's files, so the
          // deployed release's container answers in its place.
          const response = self.hasCopy
            ? yield* self.pages.response(route.root, path, request, manifest)
            : null;
          if (response !== null) return response;
        }
      }
      return yield* self.forwardEffect(request);
    });
  }
}

type HttpFailure =
  | { source: "adapter" | "unclassified" }
  | { source: LostAttemptError["source"]; detail: string };

function errorDetail(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

// A container's exit, with the runtime's reason where it gives one, such as an idle
// stop or an exit code.
const logContainerStop = (reason: unknown): Effect.Effect<void> =>
  Console.log({
    component: "leaf-container",
    event: "container_stopped",
    ...(reason !== null && {
      detail: errorDetail(reason),
    }),
  });

const logHttpError = (
  request: Request,
  status: number,
  failure: HttpFailure,
  retried: boolean,
): Effect.Effect<void> =>
  Console.error({
    component: "leaf-container",
    event: "http_error",
    method: request.method,
    status,
    source: failure.source,
    ...("detail" in failure && { detail: failure.detail }),
    retried,
  });

class SiteManifestError extends Schema.TaggedError<
  SiteManifestError,
  { readonly brand: unique symbol }
>()("SiteManifestError", { message: Schema.String }) {}

/** A container's page-store request as the session object receives it. It holds only
 * structured-cloneable values because the runtime retries a call to a Durable Object
 * that a dropped connection failed only when it can send the call again, and it can't
 * resend a streamed body ("Automatic retries" in Cloudflare's Durable Objects docs). */
export interface StoreCall {
  readonly method: string;
  readonly path: string;
  readonly release: string | null;
  readonly body: ArrayBuffer;
}

async function storeCall(request: Request): Promise<StoreCall> {
  return {
    method: request.method,
    path: new URL(request.url).pathname,
    release: request.headers.get("Leaf-Release"),
    body: await request.arrayBuffer(),
  };
}

/** Every request a session's container sends out. The session object that started the
 * container names itself in `props`, so no URL, cookie or header the container sends
 * selects another visitor's records. */
export class SessionOutbound extends WorkerEntrypoint<Env, OutboundProps> {
  fetch(request: Request): Promise<Response> {
    const { ctx, env } = this;
    const { session } = ctx.props;
    switch (new URL(request.url).hostname) {
      case PAGE_STORE_HOST:
        // A handler that throws reaches the container as a connection closed without a
        // response, so answer with the store's reason for the container to log.
        return storeCall(request)
          .then((call) =>
            env.PAGES.get(env.PAGES.idFromString(session)).pageStore(call),
          )
          .catch((error: unknown) => new Response(errorDetail(error), { status: 500 }));
      case MODEL_HOST:
        // A turn asks the model something every few seconds, so one that runs on after
        // its visitor went quiet keeps its container.
        ctx.waitUntil(env.PAGES.get(env.PAGES.idFromString(session)).stay());
        return runWorker(env, proxyModelRequest(request, session));
      default:
        return Promise.resolve(new Response("Origin is disallowed", { status: 520 }));
    }
  }
}

function randomSessionId(): string {
  return hex(crypto.getRandomValues(new Uint8Array(16)));
}

function waitingPage(reason: string, seconds: number): Response {
  return new Response(
    '<!doctype html><html lang="en"><meta name="viewport" content="width=device-width">' +
      `<title>leaf.page</title><p>${reason} This page will open by itself.`,
    {
      status: 503,
      headers: {
        "Cache-Control": "no-store",
        "Content-Type": "text/html; charset=utf-8",
        Refresh: `${seconds}`,
      },
    },
  );
}

const siteUpdating = () => waitingPage("leaf.page is being updated.", 2);

// A refusal that is final, so that a comment's words go back to their box rather than wait
// for another answer.
const refusal = (error: string, status: number, attempt?: string): Response =>
  Response.json(
    {
      ok: false,
      final: true,
      error,
      findings: [],
      ...(attempt !== undefined && { attempt }),
    } satisfies ServedEventResponse,
    { status },
  );

// The answer to a request whose container the site had no slot for.
const atCapacity = (request: Request): Response =>
  request.headers.get("Sec-Fetch-Mode") === "navigate"
    ? waitingPage("leaf.page is busy right now.", 10)
    : refusal(RATE_LIMITED, 503);

// What a visitor reads whose browser sent no session cookie with a request for a copy of
// their own, as one that refuses cookies sends none. No later request could find that copy.
const COOKIE_NEEDED =
  "This demo needs a cookie, and your browser sent none. " +
  "Allow cookies for leaf.page, then try again.";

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
  return Option.getOrNull(decodePassiveEvent(jsonValue(raw)));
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
  const answer = refusal(
    "A published page records no reads until you act on it",
    200,
    read.attempt,
  );
  stampPassive(answer.headers, route, manifest, reference);
  return answer;
}

const recordPageFault = (
  request: Request,
  fault: typeof pageFaultSchema.Type,
  manifest: SiteManifest,
  route: PageRoute,
  reference: string,
): Effect.Effect<Response, SiteManifestError, WorkerEnv> =>
  Effect.gen(function* () {
    yield* Console.log({
      component: "leaf-page-error",
      event: "browser_page_error",
      reference,
      route: route.root,
      // The document's release, which a tab not yet reloaded past a deploy still names,
      // beside the edge's.
      release: request.headers.get("Leaf-Release"),
      currentRelease: (yield* ownRelease).release,
      revision: fault.revision ?? null,
      reason: fault.text.slice(0, PAGE_FAULT_REASON_CHARS),
    });
    const answer = new Response(null, { status: 204 });
    stampPassive(answer.headers, route, manifest, reference);
    return answer;
  });

type InteractionIdentity =
  | { reference: string; sampleReference?: never }
  | { sampleReference: string; reference?: never };

const recordInteractions = (
  request: Request,
  root: string,
  identity: InteractionIdentity,
  release: string,
  admitted: (batch: InteractionProjection) => void = () => undefined,
): Effect.Effect<Response> =>
  Effect.gen(function* () {
    const raw = yield* Effect.promise(() =>
      readBoundedText(request, MAX_INTERACTION_BYTES),
    );
    if (raw === null)
      return new Response("interaction batch is too large", { status: 413 });
    const batch = projectInteractionBatch(jsonValue(raw));
    if (batch === null)
      return new Response("invalid interaction batch", { status: 400 });
    yield* Console.log({
      component: "leaf-interaction",
      event: "client_batch",
      ...identity,
      route: root,
      release,
      ...batch,
    });
    admitted(batch);
    return new Response(null, { status: 204 });
  });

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

/** A release. `file` asks for one of its files by the file's public address. */
type Release = SiteManifest & {
  readonly file: (request: Request) => Promise<Response>;
};

// The isolate keeps the releases its requests have read, by name, and keeps no promise of
// one: a promise settles only in the request that made it, so one shared while pending
// never settles for the others once that request ends, as when its browser navigates
// away, and every later request in the isolate fails.
const readReleases = new WeakMap<
  object,
  { own: Release; named: Map<string, Release> }
>();

const decodeSiteManifest = Schema.decodeUnknownSync(SiteManifestSchema);

const readRelease = (
  file: Release["file"],
): Effect.Effect<Release, SiteManifestError> =>
  Effect.gen(function* () {
    const response = yield* Effect.tryPromise({
      try: () => file(new Request(`${SITE_ORIGIN}/${SITE_MANIFEST}`)),
      catch: (cause) => new SiteManifestError({ message: errorDetail(cause) }),
    });
    if (!response.ok) {
      return yield* new SiteManifestError({
        message: `site manifest returned ${response.status}`,
      });
    }
    return yield* Effect.tryPromise({
      try: async () => ({ ...decodeSiteManifest(await response.json()), file }),
      catch: (cause) => new SiteManifestError({ message: errorDetail(cause) }),
    });
  });

const releases = Effect.gen(function* () {
  const { ASSETS } = yield* WorkerEnv;
  const known = readReleases.get(ASSETS);
  if (known) return known;
  const own = yield* readRelease((request) => ASSETS.fetch(request));
  const read = { own, named: new Map([[own.release, own]]) };
  readReleases.set(ASSETS, read);
  return read;
});

/** The release this version was uploaded with, whose files are its assets. */
const ownRelease = Effect.map(releases, ({ own }) => own);

/** The release of this name, from the address it keeps its files at where it isn't this
 * version's own. Null where none can be read there, as weeks after its upload. */
const releaseNamed = (
  name: string | null,
): Effect.Effect<Release | null, SiteManifestError, WorkerEnv> =>
  Effect.gen(function* () {
    if (name === null) return null;
    const { named } = yield* releases;
    const known = named.get(name);
    if (known) return known;
    const origin = releaseOrigin(name);
    if (origin === null) return null;
    const found = yield* readRelease((request) => {
      const { pathname, search } = new URL(request.url);
      const asked = new Request(origin + pathname + search, request);
      asked.headers.delete("Cookie");
      return fetch(asked);
    }).pipe(Effect.orElseSucceed(() => null));
    // The address holds only part of the name.
    if (found?.release !== name) return null;
    named.set(name, found);
    return found;
  });

function requestedViewRevision(url: URL, request: Request): string | null {
  return (
    url.searchParams.getAll("revision").at(-1) ||
    request.headers.get("Leaf-View-Revision")
  );
}

// The file one release has at a public path. A fetched asset's headers are immutable, so
// this takes the one copy each edge answer makes; the stamps after it edit that copy in
// place.
const releaseAsset = (
  request: Request,
  { file }: Release,
  pathname: string,
): Effect.Effect<Response> =>
  Effect.promise(async () => {
    const url = new URL(request.url);
    url.pathname = pathname;
    const response = await file(new Request(url, request));
    return new Response(response.body, response);
  });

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
const compressedAsset = (
  request: Request,
  release: Release,
  pathname: string,
): Effect.Effect<Response | null> =>
  Effect.gen(function* () {
    const { clientAcceptEncoding } = (request.cf ?? {}) as IncomingRequestCfProperties;
    if (!acceptsEncoding(clientAcceptEncoding, "br")) return null;
    const file = yield* releaseAsset(request, release, `/_leaf/br${pathname}`);
    if (file.status === 404) return null;
    file.headers.set("Content-Encoding", "br");
    file.headers.set("Vary", "Accept-Encoding");
    return new Response(file.body, {
      status: file.status,
      headers: file.headers,
      encodeBody: "manual",
    });
  });

/** The file at a release's own address (`/_leaf-release/<release>/<page>/…`). */
const releasedFile = (
  request: Request,
  name: string,
): Effect.Effect<Response, Error, WorkerEnv> =>
  Effect.gen(function* () {
    const release = yield* releaseNamed(name);
    const found = release && releaseAssetRoute(new URL(request.url).pathname, release);
    if (!release || !found) return new Response("not found", { status: 404 });
    const response =
      (yield* compressedAsset(request, release, found.pathname)) ??
      (yield* releaseAsset(request, release, found.pathname));
    stampDelivery(response.headers, found.page, release);
    if (response.status < 400)
      for (const [key, value] of Object.entries(PUBLIC_IMMUTABLE_ASSET_HEADERS)) {
        response.headers.set(key, value);
      }
    return response;
  });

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
const staticState = (
  request: Request,
  manifest: Release,
  route: PageRoute,
  reference: string,
): Effect.Effect<Response> =>
  Effect.gen(function* () {
    const viewRevision = requestedViewRevision(new URL(request.url), request);
    const statePath = route.states[viewRevision ?? ""] ?? route.state;
    const url = new URL(statePath, request.url);
    const response = yield* Effect.promise(() => manifest.file(new Request(url)));
    if (!response.ok) return new Response("state unavailable", { status: 503 });
    const state = (yield* Effect.promise(() => response.json())) as ServedState;
    prepareStateDelivery(state, request, yield* Clock.currentTimeMillis);
    const answer = Response.json(state, {
      headers: {
        "Cache-Control": CACHE_CONTROL,
      },
    });
    stampPassive(answer.headers, route, manifest, reference);
    return answer;
  });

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

const handleEdgeFetch = (
  incoming: Request,
  ctx: ExecutionContext,
): Effect.Effect<Response, Error, WorkerEnv> =>
  Effect.gen(function* () {
    let request = incoming;
    const env = yield* WorkerEnv;
    const requestStarted = yield* Clock.currentTimeMillis;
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
    const own = yield* ownRelease;
    const { scope } = own;
    const released = /^\/_leaf-release\/([^/]+)\//.exec(pathname);
    if (released !== null) {
      if (request.method === "OPTIONS")
        return new Response(null, {
          status: 204,
          headers: {
            "Access-Control-Allow-Origin": "*",
            "Access-Control-Allow-Methods": "GET, HEAD, OPTIONS",
            "Access-Control-Allow-Headers": "*",
          },
        });
      return yield* releasedFile(request, released[1]!);
    }
    let manifest = (yield* releaseNamed(request.headers.get("Leaf-Release"))) ?? own;
    // An opaque sample has no session cookie, and the page showing it asks for it without
    // naming its release, which can have a page this version lacks. So its address alone
    // says where it goes: the first sample segment carries a namespace object ID for
    // routing, and the server admits only the independent random sample capability.
    // Nested samples retain this first routing reference.
    const sample = sampleTarget(pathname);
    if (sample !== null) {
      if (request.method === "OPTIONS") {
        return new Response(null, {
          status: 204,
          headers: sampleCorsHeaders(request.headers),
        });
      }
      if (showsSampleAlone(request.headers)) {
        const headers = sampleHeaders(
          request.headers,
          new Headers({
            "Cache-Control": "no-store",
            "Content-Type": "text/html; charset=utf-8",
          }),
        );
        const root = Object.hasOwn(own.pages, sample.root) ? sample.root : "/";
        return new Response(samplePlaceholder(root), { headers });
      }
      const maybeId = yield* Effect.option(
        Effect.try(() => env.PAGES.idFromString(sample.objectId)),
      );
      if (Option.isNone(maybeId)) {
        return new Response("not found", {
          status: 404,
          headers: sampleCorsHeaders(request.headers),
        });
      }
      const id = maybeId.value;
      const sampleReference =
        request.method === "POST" && sample.inside.endsWith("/api/interaction")
          ? sampleInteractionReference(
              sample.inside.slice(0, -"/api/interaction".length),
            )
          : null;
      const interaction =
        sampleReference === null ? null : { request: request.clone(), sampleReference };
      const forwarded = new Request(request);
      forwarded.headers.delete("Cookie");
      const fetched = yield* Effect.promise(() => env.PAGES.get(id).fetch(forwarded));
      // Every answer reaches the opaque frame readable, including one the session
      // object gives for its stopped or lost container rather than the Leaf server.
      const headers = sampleHeaders(request.headers, fetched.headers);
      if (sample.inside.endsWith("/api/release")) headers.delete("Leaf-Session");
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
        yield* recordInteractions(
          interaction.request,
          sample.root,
          { sampleReference: interaction.sampleReference },
          manifest.release,
        );
      return response;
    }

    // A picture or a link names no release. Where this version lacks what one asks for, as
    // while edges that have yet to take an upload answer for a page it adds, the release
    // whose document the browser was last given has it.
    const lastGiven = releaseNamed(givenRelease(cookie));
    let route = pageRoute(pathname, manifest);
    if (route === null) {
      manifest = (yield* lastGiven) ?? own;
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
      return askedPart(request, yield* Effect.promise(() => env.ASSETS.fetch(request)));
    }
    if (needsPageSlash(pathname, route)) {
      const canonical = new URL(request.url);
      canonical.pathname += "/";
      return Response.redirect(canonical.toString(), 308);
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
    const address = request.headers.get("CF-Connecting-IP");
    if (request.method === "POST" && route.inside === "api/interaction") {
      if (existing === null) {
        return new Response("interaction batch has no page session", { status: 400 });
      }
      return yield* recordInteractions(
        request,
        route.root,
        { reference },
        manifest.release,
        (batch) => {
          if (active && batch.entries.some(({ trusted }) => trusted))
            ctx.waitUntil(env.PAGES.getByName(privateContainer).stay());
          if (startsTyping(batch))
            ctx.waitUntil(
              runWorker(
                env,
                prewarmContainer({
                  containerId: privateContainer,
                  reference,
                  route: route.root,
                  address,
                }),
              ),
            );
        },
      );
    }
    // Reader snapshots are disposable context, not a gesture that opens private state.
    if (!active && request.method === "POST" && route.inside === "api/reader") {
      return new Response(null, { status: 204 });
    }
    if (!active && request.method === "POST" && route.inside === "api/event") {
      const event = yield* Effect.promise(() => passiveEvent(request));
      if (event?.kind === "read") {
        return unrecordedRead(event, manifest, route, reference);
      }
      if (event?.kind === "error")
        return yield* recordPageFault(request, event, manifest, route, reference);
    }
    if (!active && request.method === "GET" && route.inside === "api/state") {
      return yield* staticState(request, manifest, route, reference);
    }
    // Only a tab on the visitor's own copy opens the freshness stream.
    if (!active && request.method === "GET" && route.inside === "api/stream")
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
      let response = yield* releaseAsset(request, manifest, pathname);
      let publisher = manifest;
      if (response.status === 404 && route.resource === "session") {
        const given = (yield* lastGiven) ?? manifest;
        if (given !== manifest) {
          const found = yield* releaseAsset(request, given, pathname);
          if (found.status !== 404) {
            response = found;
            publisher = given;
          }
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
        const deliveredMs = yield* Clock.currentTimeMillis;
        const document = yield* Effect.promise(() =>
          deliverDocumentAnswer(
            response,
            (headers, state) => {
              prepareStateDelivery(state, request, deliveredMs);
              stampPassive(headers, published, publisher, reference);
            },
            headFor(request),
          ),
        );
        // The document carries no validator, as no Leaf server's does
        // (`CACHE_CONTROL`, `server/serving/http-policy.ts`): a copy the browser
        // revalidated would give the tab the clock of the load that stored it.
        document.headers.delete("ETag");
        document.headers.set("Cache-Control", CACHE_CONTROL);
        document.headers.set("Leaf-Session-Reference", reference);
        document.headers.set(
          "Server-Timing",
          `leaf;dur=${(yield* Clock.currentTimeMillis) - requestStarted}`,
        );
        if (existing === null) {
          document.headers.append("Set-Cookie", sessionCookie(sessionId, secure));
        }
        document.headers.append("Set-Cookie", releaseCookie(publisher.release, secure));
        return document;
      }
    }
    // A file the page shows and a live sample are read without a copy of the visitor's own:
    // a sample's address names its container.
    const reads = request.method === "GET" || route.inside === "api/samples";
    if (existing === null && !reads) {
      const answer = refusal(COOKIE_NEEDED, 400);
      answer.headers.append("Set-Cookie", sessionCookie(sessionId, secure));
      return answer;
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
    const handOver = (response: Response): Effect.Effect<void, never, WorkerEnv> =>
      Effect.gen(function* () {
        const accepted = yield* Effect.promise(() => acceptedEvent(response));
        if (accepted) {
          // The release of the container that admitted it.
          const admitting = response.headers.get("Leaf-Release") ?? manifest.release;
          recordAcceptedEvent(env, route, admitting, reference, accepted);
        }
        if (accepted?.needsReply) {
          const params = {
            containerId: privateContainer,
            reference,
            route: route.root,
            eventId: accepted.event.id,
            address,
          };
          yield* agentLog("event_accepted", params, {
            durationMs: (yield* Clock.currentTimeMillis) - requestStarted,
          });
          // TODO: an event starts no agent where the container's answer to it is lost on
          // the way here and the container runs on (issue #4080), until a turn ends or
          // another container restores the page.
          yield* dispatchAgentTask(params);
        }
      });
    if (request.method === "POST" && route.inside === "api/event") {
      const copy = answered.then((response) => response.clone());
      ctx.waitUntil(copy.then((accepted) => runWorker(env, handOver(accepted))));
      yield* Effect.promise(() => copy);
    }
    const response = yield* Effect.promise(() => answered);
    let body: BodyInit | null = response.body;
    if (request.method === "POST" && route.inside === "api/samples" && response.ok) {
      const answer = (yield* Effect.promise(() =>
        response.json(),
      )) as ServedSampleResponse;
      const allocated = new URL(answer.url, request.url);
      const objectId = env.PAGES.idFromName(privateContainer).toString();
      allocated.pathname = `${allocated.pathname.slice(0, -1)}~${objectId}/`;
      answer.url = allocated.pathname;
      answer.page = `${answer.page}~${objectId}`;
      body = JSON.stringify(answer);
    }
    const isHtml = response.headers.get("Content-Type")?.startsWith("text/html");
    const answer = isHtml
      ? yield* Effect.promise(() =>
          deliverDocumentAnswer(
            response,
            (headers) => headers.set("Leaf-Session-Reference", reference),
            headFor(request),
          ),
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
    if (isHtml) {
      answer.headers.set(
        "Server-Timing",
        `leaf;dur=${(yield* Clock.currentTimeMillis) - requestStarted}`,
      );
    }
    return answer;
  });

export default {
  fetch(request: Request, env: Env, ctx: ExecutionContext): Promise<Response> {
    return runWorker(env, handleEdgeFetch(request, ctx));
  },
};
