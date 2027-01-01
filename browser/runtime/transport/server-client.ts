/* The delivery gate, the event and media doors, the page's JSON requests, and the
   page's error channel to the agent.

   A document speaks the identity of the layer it was served under, and runs
   the runtime of the Leaf that served it (server/serving/runtime.ts), both of which its
   server names in the document (`DocumentConfig`). `admitResponse` observes the session
   metadata of every answer from the page's server and checks every successful payload
   against the document's layer, runtime and website release, including a freshness
   token whose body has not changed: a server restarted under another runtime serves
   state this code may not read. What a foreign answer says of the page's state, its data
   or another tab's draft is refused. A file under a revision's assets path is no such
   answer: the path is named by the file's bytes (`executing` in
   server/serving/runtime.ts), so the browser keeps the file for a year, across
   leaf.page deploys that leave those bytes alone, with the headers of the release it
   cached it from. Only leaf.page's edge names a release (`worker/src/index.ts`), so
   another release means the edge has moved on and has a newer document to give. Whether
   a foreign layer or runtime reloads the page is the document source's to answer,
   through the same probe startup recovery uses, because only a source that has moved on
   has a different document to give and a page that reloads without one never stops. A
   forced delivery reload waits while the user types or presses, or has only just
   stopped (`dom/focus.js`, `midUse`), unless they take it from the floating panel, which says it waits
   (`reloadOwedAtom`). It
   waits too while anything they did is still being sent, since the reload would drop it,
   and runs once neither holds (`reloadDue`), if the server still has a document to give
   (`documentServed`): where it has gone, the page stays as it is, offline, and owes the
   reload again when another delivery next answers. A server updated under the page, or a package
   installed under its server, still takes the page's gestures, draft writes and pasted
   images. Its answer still says what became of each, so that much is read whichever
   delivery it comes from, and the state beside a gesture's outcome (`EventAnswer`) and
   the words another tab wrote are refused. A
   page's record survives replacement of its serving process, including a website
   container, so process identity cannot invalidate the document. Do not let one
   delivery interpret another's state. A refused key is read here too, for every
   response: it is the page cut off from its log rather than an answer about any
   request, so the event door throws it as it throws a lost connection and the page
   status names the link that ends it.

   A request can wait forever on a connection that died without a word, as one to a
   server that hangs or across a network that changed. So every read of the page's state
   and drafts, and every write of an event or a draft, ends as a lost request
   (`whileAnswering`) when the page's freshness stream fails, the sign that the server no
   longer answers (host/state-feed.js, `abandonRequests`), and at `ANSWER_TIMEOUT_MS`
   where no stream stands to say so. Each is asked again as any lost request is, and a
   gesture's attempt keeps a send the server did take from being logged twice.

   `reportPageError` is the common runtime error surface. A widget failure shows in the
   widget so the rest of the page and Threads remain usable, but a presentation
   failure neither rolls back accepted semantic state nor proves pending receipts were
   shown. The window error listener, module load failures, a failure a widget shows
   (`Tell({ failure })`) or a custom element reports, the application's presentation and
   settlement of a gesture, and the render check all
   report through the same page-level evidence. The log keeps the first report of each
   fault, told by its context, message and throw site (`exceptionSite`), up to 20, so
   a failure that repeats each tick adds one event however its stack grows. Do not
   catch an error merely to stamp readiness or continue accounting for pending
   attempts.

   A fault that leaves part of the page not working as authored, such as the tab icon,
   an interaction demo that fails to load or run a command, or a code block that fails
   to highlight, reports here so the agent hears of it, not only the console. On
   leaf.page a passive session reads the published page, so the Worker answers that
   report at the edge and logs it for the site's maintainers instead
   (`worker/src/index.ts`, `recordPageFault`). A failed
   reader snapshot stays silent: that context is optional and must not become agent
   work. Code running inside a sample's child page reports to the child's own
   disposable log, not the page that embeds it. */

import {
  AsyncResult,
  Atom,
  AtomRegistry,
  type Cause,
  Context,
  Effect,
  FetchHttpClient,
  HttpBody,
  HttpClient,
  type HttpClientError,
  HttpClientRequest,
  type HttpClientResponse,
  Latch,
  Layer,
  Queue,
  Schema,
  type Scope,
  Stream,
} from "/vendor/effect-ui.js";
import { Faults } from "../base/effect-runtime.js";
import { midUse } from "../dom/focus.js";
import { describeFailure, exceptionSite, exceptionText } from "../shared/exception.js";
import { Traffic } from "./traffic.js";
import { InteractionLog } from "./interaction-log.js";
import { Notifications } from "./notifications.js";
import { Errors } from "./errors.js";
import { DocumentConfig, runtimeAtoms } from "../state/context.js";
import { sendingAtom } from "../state/semantic-state.js";
import { failureContext, failureOf } from "../shared/failure.js";
import { inSample } from "../base/sample-port.js";
import { leafHttp, type LeafHttp } from "./leaf-http.js";
import type {
  ApiContracts,
  BrowserCommand,
  ServedChange,
  ServedDelta,
  ServedEvent,
  ServedMediaResponse,
  ServedState,
} from "../../types/contract.js";
import type { SourceReading } from "../../types/domain.js";

type WholeResponse = ServedState & {
  active: NonNullable<ServedState["active"]>;
  browser: NonNullable<ServedState["browser"]>;
};
export type StateResponse = WholeResponse | ServedDelta;
export type CompletedState = Omit<WholeResponse, "data"> & {
  data: { version: string; sources: Record<string, SourceReading> };
};
type Held = {
  data: { version: string | null; sources: Record<string, SourceReading> };
  state: CompletedState | null;
};

// A state request names what the tab holds, and the answer leaves that out for its
// reader to restore from the same holding (`Leaf-State-Key`,
// server/serving/page-source.ts). An answer to a request naming the reading the tab
// adopted, by its `browser.basis.key`, may carry only the changes since that reading,
// each data source that changed among them, and the events logged after it
// (server/serving/delta.ts). A whole answer at the data version the tab names leaves out
// its sources, since data moves only when an agent sets it. A newer reading can be
// adopted while a request is out, so its reader captures the holding before asking and
// completes the answer from that.
export const heldHeaders = ({ data, state }: Held) => ({
  ...(data.version !== null && { "Leaf-Data-Version": data.version }),
  ...(state?.browser.basis.key && { "Leaf-State-Key": state.browser.basis.key }),
});

type Change = ServedChange;
type Container = Record<string, unknown> | unknown[];

// The list a change names, from the held one: the items it sent and those it changed in
// their places, those it moved or added after the item it pairs each with, in the
// list's order, and the rest where they were (server/serving/delta.ts). A changed item
// is the held one with its own changes applied, so what they leave alone in it, such
// as each message of a thread one reply joined, keeps its identity too.
function changedList(
  held: readonly unknown[],
  {
    by,
    items = [],
    changed = [],
    dropped = [],
    after = [],
  }: Extract<Change, { by: unknown }>,
) {
  const name = (item: unknown) =>
    (by === "self"
      ? item
      : by === "id"
        ? (item as { id: string }).id
        : (item as { event: { id: string } }).event.id) as string;
  const sent = new Map(items.map((item) => [name(item), item]));
  const kept = new Map(held.map((item) => [name(item), item]));
  for (const [key, patch] of changed) sent.set(key, patched(kept.get(key), patch));
  const placed = new Set([...dropped, ...after.map(([key]) => key)]);
  // Each item `after` places is the one item now right after the one it names, so the
  // list is the held items that stay, each followed by the run placed after it.
  const next = new Map(after.map(([key, before]) => [before, key]));
  const order: string[] = [];
  const run = (key: string | null) => {
    for (let at = next.get(key); at !== undefined; at = next.get(at)) order.push(at);
  };
  run(null);
  for (const key of kept.keys())
    if (!placed.has(key)) {
      order.push(key);
      run(key);
    }
  return order.map((key) => (sent.has(key) ? sent.get(key) : kept.get(key)));
}

// Give `object` its own data property `key`, defined rather than assigned: a JSON field
// named `__proto__` is an own property, and assigning it would set the object's
// prototype instead.
const defineOwn = (object: Record<string, unknown>, key: string, value: unknown) =>
  Object.defineProperty(object, key, {
    value,
    writable: true,
    enumerable: true,
    configurable: true,
  });

// The held reading with each change applied in turn. Only the objects and lists on a
// change's path are copied, so every record the changes leave alone keeps its identity
// and skips deep equality work on publication.
function patched<T>(reading: T, patch: readonly Change[]): T {
  const copies: Set<unknown> = new Set();
  const copy = (value: unknown): Container => {
    if (copies.has(value)) return value as Container;
    const owned = Array.isArray(value)
      ? [...value]
      : { ...(value as Record<string, unknown>) };
    copies.add(owned);
    return owned;
  };
  const root = copy(reading) as Record<string, unknown>;
  for (const change of patch) {
    const key = change.at.at(-1) as string;
    let parent = root;
    for (const step of change.at.slice(0, -1)) {
      const owned = copy(parent[step]) as Record<string, unknown>;
      defineOwn(parent, step, owned);
      parent = owned;
    }
    if ("by" in change)
      defineOwn(parent, key, changedList(parent[key] as unknown[], change));
    else if ("value" in change) defineOwn(parent, key, change.value);
    else delete parent[key];
  }
  return root as T;
}

// The whole answer: for an answer carrying the changes since the reading its request
// named, that reading with them applied, which is exactly the answer the server would
// have sent whole; else the answer, with the sources of the data it named restored.
export function completeState(answer: StateResponse, held: Held): CompletedState {
  if (!("since" in answer)) {
    const sources = answer.data.sources ?? held.data.sources;
    return { ...answer, data: { ...answer.data, sources } };
  }
  const { since, patch, events } = answer;
  const prior = held.state;
  if (!prior || prior.browser.basis.key !== since.key)
    throw new Error("The state answer extends a reading this tab did not name");
  return {
    ...patched(prior, patch),
    events: events.length ? [...prior.events, ...events] : prior.events,
  };
}

// An answer `admitResponse` refused: it came from another delivery, and whether the page
// reloads is already settled there. Each caller says what that means for its request.
export class LayerRefused extends Schema.TaggedError<
  LayerRefused,
  { readonly brand: unique symbol }
>()("LayerRefused", {
  message: Schema.String,
}) {}

class EventPostError extends Schema.TaggedError<
  EventPostError,
  { readonly brand: unique symbol }
>()("EventPostError", {
  message: Schema.String,
}) {}

// A request ended as the server stopped answering (`abandonRequests`).
class RequestLost extends Schema.TaggedError<
  RequestLost,
  { readonly brand: unique symbol }
>()("RequestLost", {}) {}

/** The structured HTTP failure produced by requestJson. */
export class RequestError extends Schema.TaggedError<
  RequestError,
  { readonly brand: unique symbol }
>()("RequestError", {
  message: Schema.String,
  status: Schema.Number,
  body: Schema.String,
  cause: Schema.optional(Schema.Any),
  said: Schema.optional(Schema.UndefinedOr(Schema.String)),
}) {}

type ResponseHead = Readonly<{
  status: number;
  headers: Readonly<Record<string, string | undefined>>;
}>;

const isOk = (status: number) => status >= 200 && status < 300;

// What a response's `text` says as JSON, or how the server refused.
const parsedJson = <T>(
  response: HttpClientResponse.HttpClientResponse,
  text: string,
  what: string,
): Effect.Effect<T, RequestError> =>
  Effect.gen(function* () {
    const { status, headers } = response;
    const ok = isOk(status);
    const unsaid = `${what}: HTTP ${status}`;
    const json = headers["content-type"]?.split(";").at(0)?.trim();
    const answer: unknown =
      ok || json === "application/json"
        ? yield* Effect.try({
            try: () => JSON.parse(text) as unknown,
            catch: (cause) =>
              new RequestError({ message: unsaid, status, body: text, cause }),
          })
        : null;
    if (ok) return answer as T;
    // `said` is the server's own words for the refusal, where it gave any.
    const said =
      typeof answer === "object" &&
      answer !== null &&
      "error" in answer &&
      typeof answer.error === "string"
        ? answer.error
        : undefined;
    return yield* new RequestError({
      message: said ?? unsaid,
      status,
      body: text,
      cause: undefined,
      said,
    });
  });

// Below the 64 KiB limit, so a message too long for it goes out as an ordinary
// request; a gesture's body is far smaller.
const KEEPALIVE_BYTES = 60_000;
const KEY_REFUSED = 401;
const NO_SERVER = "no agent or server is available in an interactive export";
const NO_ANSWER = "the page's server did not answer";

// How long a request may go unanswered before it ends on time alone, where no failed news
// stream ends it first. It is no shorter than the hosted deploy gate's 120-second
// revision wait, so it never aborts a live container's answer the gate still waits for.
const ANSWER_TIMEOUT_MS = 120_000;
// How long a reload waits for the next document's files: ten times what they take on a busy
// machine.
const LOAD_AHEAD_MS = 10_000;

// What an answer to an event may say (`ServedEventResponse`). Something between the page
// and its server, such as a login page, can answer in its place, so a reader takes no
// field for granted.
type EventAnswerBody = {
  event?: ServedEvent;
  final?: true;
  error?: string;
  attempt?: unknown;
  state?: StateResponse;
};
/** What came back for an event, whichever Leaf gave it: the answer, null where it was no
 *  JSON object, and the state it carries, completed, null where it carries none this
 *  document can read. */
export type EventAnswer = Readonly<{
  answer: EventAnswerBody | null;
  state: CompletedState | null;
}>;

export type JsonEndpoint = {
  [K in keyof ApiContracts]: ApiContracts[K]["response"] extends void ? never : K;
}[keyof ApiContracts];

type PathParamNames<S extends string> =
  S extends `${string}/:${infer Param}/${infer Rest}`
    ? Param | PathParamNames<`/${Rest}`>
    : S extends `${string}/:${infer Param}`
      ? Param
      : never;

type EndpointTarget<K extends keyof ApiContracts> = [PathParamNames<K>] extends [never]
  ? { readonly params?: undefined; readonly url?: undefined }
  : | {
        readonly params: Readonly<Record<PathParamNames<K>, string>>;
        readonly url?: undefined;
      }
    | { readonly url: string; readonly params?: undefined };

type EndpointBody<K extends keyof ApiContracts> = ApiContracts[K] extends {
  readonly request: infer Req;
}
  ? { readonly body: Req }
  : { readonly body?: undefined };

export type JsonRequestOptions<K extends JsonEndpoint> = EndpointTarget<K> &
  EndpointBody<K> & {
    readonly headers?: Readonly<Record<string, string>>;
    readonly init?: Pick<globalThis.RequestInit, "cache" | "keepalive" | "credentials">;
    readonly what: string;
  };

type AdmittedHttp = HttpClient.HttpClient.With<
  HttpClientError.HttpClientError | LayerRefused,
  Scope.Scope
>;

export type ServerClientService = Readonly<{
  http: LeafHttp;
  pageHttp: LeafHttp;
  admittedHttp: AdmittedHttp;
  takeLeafUnload: () => boolean;
  leafReloads: () => boolean;
  reloadDocument: () => void;
  deliveryReloading: () => boolean;
  takeReload: () => boolean;
  heldReading: () => Held;
  requestJson: <K extends JsonEndpoint>(
    endpoint: K,
    options: JsonRequestOptions<K>,
  ) => Effect.Effect<
    ApiContracts[K]["response"],
    HttpClientError.HttpClientError | RequestError | LayerRefused
  >;
  sameLayer: (identity: string) => boolean;
  admitResponse: (response: ResponseHead) => boolean;
  admitReading: (response: ResponseHead) => boolean;
  keyRefused: () => boolean;
  sessionActiveAtom: Atom.Atom<boolean>;
  sessionIsActive: () => boolean;
  onSessionActive: (listener: () => void) => () => void;
  writeLaunchesAgent: () => boolean;
  whileAnswering: <A, E, R>(
    request: Effect.Effect<A, E, R>,
  ) => Effect.Effect<A, E | RequestLost | Cause.TimeoutError, R>;
  abandonRequests: Effect.Effect<unknown>;
  postEvent: (
    event: BrowserCommand,
  ) => Effect.Effect<
    EventAnswer,
    EventPostError | HttpClientError.HttpClientError | RequestLost | Cause.TimeoutError
  >;
  uploadMedia: (file: Blob) => Effect.Effect<string, EventPostError | RequestError>;
  reportPageError: (reason: unknown, context?: string) => void;
  reportCarried: (reason: unknown, context?: string) => void;
}>;

// The reload onto another delivery, or null where the page owes none: `resting` while it
// may be too soon after the last reload (`sinceReload`) and `waiting` after, both for the
// user to be done (`midUse`), until Open latest makes it `taken` (`takeReload`, which
// says whether there was one to take); each for what they did to be answered
// (`reloadDue`); and `reloading` once the page asks the browser for it. The floating
// panel says that it waits (`reloadOwedAtom`).
const reloadAtom = Atom.make<"resting" | "waiting" | "taken" | "reloading" | null>(
  null,
);
export const reloadOwedAtom: Atom.Atom<boolean> = Atom.make((get) => {
  const reload = get(reloadAtom);
  return reload !== null && reload !== "reloading";
});

const sessionReference = Atom.make<string | null>(null);
export const sessionReferenceAtom: Atom.Atom<string | null> = sessionReference;

export class ServerClient extends Context.Service<ServerClient, ServerClientService>()(
  "leaf/ServerClient",
) {
  static readonly layer = Layer.effect(
    ServerClient,
    Effect.gen(function* () {
      const config = yield* DocumentConfig;
      const registry = yield* AtomRegistry.AtomRegistry;
      const traffic = yield* Traffic;
      const errors = yield* Errors;
      const notifications = yield* Notifications;
      const interactionLog = yield* InteractionLog;
      const http = leafHttp(yield* HttpClient.HttpClient);

      const sessionActive = Atom.make(!config.delivery.release);
      const agentStopped = Atom.make(false);
      // Whether the server's latest answer refused this tab's key.
      const keyRefused = Atom.make(false);
      // Whether Leaf has asked the browser to reload the page, and whether the page's
      // `beforeunload` has taken that word (`takeLeafUnload`).
      const unload = Atom.make<"asked" | "taken" | null>(null);
      yield* Atom.mount(sessionActive);
      yield* Atom.mount(agentStopped);
      yield* Atom.mount(keyRefused);
      yield* Atom.mount(unload);
      yield* Atom.mount(reloadAtom);
      yield* Atom.mount(sessionReference);
      // The panel can still read the atom as this layer closes, which keeps its value.
      yield* Effect.addFinalizer(() =>
        Effect.sync(() => registry.set(reloadAtom, null)),
      );
      const channel =
        config.delivery.release && !inSample
          ? yield* Effect.acquireRelease(
              Effect.sync(
                () =>
                  new window.BroadcastChannel(
                    `leaf-session:${config.delivery.release}:${config.pageUrl("")}`,
                  ),
              ),
              (opened) => Effect.sync(() => opened.close()),
            )
          : null;

      const notify = notifications.notice;
      const logInteraction = interactionLog.record;
      const holdWaiting = errors.holdingError();
      const {
        layer: layerIdentity,
        release,
        probe,
        runtime: runtimeIdentity,
      } = config.delivery;
      const urlFor = (path: string) =>
        config.pageRoot !== null ? new URL(path, config.pageRoot).href : path;

      const sameRelease = (response: ResponseHead) => {
        const served = response.headers["leaf-release"];
        return !release || !served || served === release;
      };

      // Whether an answer comes from a server running this document's runtime. A website
      // release names its runtime, so neither side names one there.
      const sameRuntime = (response: ResponseHead) => {
        const served = response.headers["leaf-runtime"];
        return !runtimeIdentity || !served || served === runtimeIdentity;
      };

      // True when the source has a different document, false when it does not, and undefined
      // when the probe could not be read or names no layer, which settles nothing and leaves
      // the question open for the next foreign answer.
      const sourceMovedOn: Effect.Effect<boolean | undefined> = !probe
        ? Effect.succeed(true)
        : Effect.scoped(
            http.get(probe).pipe(
              Effect.provideService(FetchHttpClient.RequestInit, {
                cache: "no-store",
              }),
              Effect.map((response) => {
                if (!isOk(response.status)) return undefined;
                if (!sameRuntime(response)) return true;
                const identity = response.headers["leaf-layer"];
                return identity ? identity !== layerIdentity : undefined;
              }),
            ),
          ).pipe(Effect.orElseSucceed(() => undefined));

      // Never opened: `release` ends the requests waiting on it as lost, and later ones wait
      // on it anew.
      const answersFail = yield* Latch.make(false);
      const whileAnswering = <A, E, R>(request: Effect.Effect<A, E, R>) =>
        request.pipe(
          Effect.raceFirst(
            answersFail.await.pipe(Effect.andThen(Effect.fail(new RequestLost()))),
          ),
          Effect.timeout(ANSWER_TIMEOUT_MS),
        );
      const reportedReasons = new WeakSet();
      const reportedPrimitives = new Set();
      const reportedErrors = new Set();

      function reloadDocument() {
        registry.set(unload, "asked");
        // The mark has the browser keep this page on screen until the next one's entry has
        // run (`entryModule` in server/serving/delivery.ts). bootstrap.js takes it off,
        // and, as there, `replaceState` alone would drop the entry's own state.
        const marked = new URL(location.href);
        marked.searchParams.set("_leaf-reload", "");
        const state = window.navigation?.currentEntry?.getState();
        history.replaceState(history.state, "", marked);
        if (state !== undefined) window.navigation.updateCurrentEntry({ state });
        location.reload();
      }

      // How long before a document that came by a reload may reload onto another release.
      // For up to a minute as leaf.page moves on, its old and new versions both answer, so
      // each reload can meet the other one at once: a page reloaded 15 times in 7 seconds.
      function sinceReload() {
        const [arrival] = performance.getEntriesByType(
          "navigation",
        ) as PerformanceNavigationTiming[];
        return arrival?.type === "reload" ? Math.max(0, 10_000 - performance.now()) : 0;
      }
      const layerContext = yield* Effect.context<never>();
      const rested = Atom.make(
        Effect.suspend(() => Effect.sleep(sinceReload())).pipe(
          Effect.provideContext(layerContext),
        ),
      );

      const reloadDue = Atom.make((get) => {
        const reload = get(reloadAtom);
        if (reload === null || reload === "reloading") return false;
        if (reload !== "taken" && midUse(get)) return false;
        if (reload === "resting" && !AsyncResult.isSuccess(get(rested))) return false;
        return get(sendingAtom).length === 0;
      });

      const oweReload = (reload: "resting" | "waiting") => {
        if (registry.get(reloadAtom) === null) registry.set(reloadAtom, reload);
      };

      // Opened by an answer from another layer or runtime, and closed once the source has
      // been asked whether it moved on, so answers that come meanwhile share one probe.
      const foreign = yield* Latch.make(false);
      yield* foreign.await.pipe(
        Effect.andThen(sourceMovedOn),
        Effect.flatMap((moved) =>
          Effect.sync(() => {
            if (moved) oweReload("waiting");
            // The answers stay refused, which is the offline reading this page already knows
            // how to hold: authored content stays readable and the feed keeps asking, so
            // the page rejoins the log by itself once the server is back on this delivery.
            else if (moved === false) holdWaiting("Leaf is updating");
          }),
        ),
        Effect.ignoreCause({ log: "Unhandled" }),
        Effect.andThen(foreign.close),
        Effect.forever,
        Effect.forkScoped,
      );

      function reloadDelivery() {
        if (registry.get(reloadAtom) === null) foreign.openUnsafe();
      }

      function activateSession(broadcast: boolean) {
        const activated = !registry.get(sessionActive);
        registry.set(sessionActive, true);
        if (broadcast && activated) channel?.postMessage({ active: true });
      }

      function observeSession(response: ResponseHead) {
        const reference = response.headers["leaf-session-reference"];
        if (reference !== undefined && /^\d{12}$/.test(reference))
          registry.set(sessionReference, reference);
        const mode = response.headers["leaf-session"];
        if (mode === "active") activateSession(true);
        if (mode !== undefined)
          registry.set(
            agentStopped,
            mode === "passive" || response.headers["leaf-state-source"] === "durable",
          );
      }

      function observeKey(response: ResponseHead) {
        registry.set(keyRefused, response.status === KEY_REFUSED);
      }

      function sameLayer(identity: string) {
        if (identity === layerIdentity) return true;
        reloadDelivery();
        return false;
      }

      // Whether an answer comes from this document's delivery. One from another starts the
      // reload onto it.
      function sameDelivery(response: ResponseHead, ofThisLayer: boolean) {
        // The release goes first: a new release's answer may also name a new layer, and the
        // probe that would settle a layer is this release's own asset, gone once the edge
        // has moved on.
        if (!sameRelease(response)) {
          oweReload("resting");
          return false;
        }
        const identity = response.headers["leaf-layer"];
        if (ofThisLayer && identity && !sameLayer(identity)) return false;
        if (!sameRuntime(response)) {
          reloadDelivery();
          return false;
        }
        return true;
      }

      function admitted(response: ResponseHead, ofThisLayer: boolean) {
        observeSession(response);
        observeKey(response);
        // Failure responses still name session activation and its public reference. Their
        // status and error body belong to the caller, not to successful-payload admission.
        if (!isOk(response.status)) return true;
        if (registry.get(reloadAtom) !== null || !sameDelivery(response, ofThisLayer))
          return false;
        holdWaiting(null);
        return true;
      }

      const admitResponse = (response: ResponseHead) => admitted(response, true);
      const admitReading = (response: ResponseHead) => admitted(response, false);

      // Page requests carry the document's revision and release defaults, preserving any
      // explicit header such as a sample's owning revision.
      const pageHttp: LeafHttp = http.pipe(
        HttpClient.mapRequest((request) => {
          const revision = registry.get(runtimeAtoms.revision);
          return HttpClientRequest.setHeaders(request, {
            ...(revision ? { "leaf-view-revision": String(revision) } : {}),
            ...(release ? { "leaf-release": release } : {}),
            ...request.headers,
          });
        }),
      );

      const admittedHttp: AdmittedHttp = pageHttp.pipe(
        HttpClient.filterOrFail(
          admitResponse,
          () => new LayerRefused({ message: "Leaf's layer changed" }),
        ),
      );

      // The JSON a response carries, failing with the server's own words where it refused.
      // A body lost on its way fails as a lost request does, with `HttpClientError`.
      const jsonOf = <T>(
        response: HttpClientResponse.HttpClientResponse,
        what: string,
      ) =>
        response.text.pipe(
          Effect.flatMap((text) => parsedJson<T>(response, text, what)),
        );

      // Loads what the document coming next loads, while this page still works, so the reload
      // finds it all in the browser's cache. What fails here, or takes longer than the limit,
      // the document asks for itself.
      const loadAhead = (html: string) => {
        const next = new DOMParser().parseFromString(html, "text/html");
        const links = next.querySelectorAll<HTMLLinkElement>(
          "link[data-lf-runtime]:is([rel=modulepreload], [rel=stylesheet])",
        );
        // What prepaint.js fetches.
        const reads = JSON.parse(
          next.querySelector("script[data-lf-preload-urls]")?.textContent || "[]",
        ) as [string, string][];
        return Effect.forEach(
          [...Array.from(links, ({ href }) => href), ...reads.map(([, href]) => href)],
          (href) =>
            Effect.scoped(
              pageHttp.get(href).pipe(Effect.flatMap((response) => response.text)),
            ).pipe(Effect.ignore),
          { concurrency: "unbounded", discard: true },
        ).pipe(Effect.timeoutOption(LOAD_AHEAD_MS));
      };

      // Whether the server has a document to give in place of this one. A reload without one
      // leaves the user the browser's own error page.
      const documentServed = Effect.suspend(() =>
        Effect.scoped(
          pageHttp.get(location.href).pipe(
            Effect.provideService(FetchHttpClient.RequestInit, {
              cache: "no-store",
            }),
            Effect.flatMap((response) =>
              isOk(response.status)
                ? response.text.pipe(Effect.flatMap(loadAhead), Effect.as(true))
                : Effect.succeed(false),
            ),
          ),
        ),
      ).pipe(
        whileAnswering,
        Effect.orElseSucceed(() => false),
      );

      // Reloads once the reload is due, read as each move is delivered, once the script
      // that made it has ended, so focus a script passes through on its way to another
      // editor ends nothing. It asks for the document then, and asks again if the user went
      // back to something meanwhile.
      yield* Atom.toStream(reloadDue).pipe(
        Stream.filter(() => registry.get(reloadDue)),
        Stream.mapEffect(() => documentServed),
        Stream.filter(() => registry.get(reloadDue)),
        Stream.runForEach((served) =>
          Effect.sync(() => {
            // The next answer from another delivery owes the reload again.
            registry.set(reloadAtom, served ? "reloading" : null);
            if (!served) return;
            // Say what is about to happen before it happens. The user is looking at a
            // page whose Leaf or packages have moved out from under it, and a tab that
            // reloads itself with nothing said is a page that appears to have lost
            // their place for no reason.
            notify("Leaf updated — reloading");
            reloadDocument();
          }),
        ),
        Effect.ignoreCause({ log: "Unhandled" }),
        Effect.forkScoped({ startImmediately: true }),
      );

      const endpointUrl = (
        endpoint: string,
        params?: Readonly<Record<string, string>>,
        url?: string,
      ) => {
        if (url !== undefined) return url;
        const [, rawPath] = endpoint.split(" ", 2);
        const path = rawPath!
          .slice(1)
          .replace(/:([^/]+)/g, (_, name: string) =>
            encodeURIComponent(params![name]!),
          );
        return urlFor(path);
      };

      const requestJson: ServerClientService["requestJson"] = (endpoint, options) =>
        Effect.scoped(
          admittedHttp
            .execute(
              HttpClientRequest.make(endpoint.startsWith("POST ") ? "POST" : "GET")(
                endpointUrl(endpoint, options.params, options.url),
                {
                  ...(options.headers !== undefined && { headers: options.headers }),
                  ...(options.body !== undefined && {
                    body: HttpBody.jsonUnsafe(options.body),
                  }),
                },
              ),
            )
            .pipe(
              Effect.provideService(FetchHttpClient.RequestInit, options.init ?? {}),
              Effect.flatMap((response) =>
                jsonOf<ApiContracts[typeof endpoint]["response"]>(
                  response,
                  options.what,
                ),
              ),
            ),
        );

      // The state an answer carries, completed from what its request named, or null where it
      // carries none this document can read: another Leaf's, or a malformed one, which is
      // reported. What became of the event is in the answer beside it either way.
      const stateIn = (
        response: ResponseHead,
        answer: EventAnswerBody | null,
        held: Held,
      ) => {
        const readable = admitResponse(response) && sameDelivery(response, true);
        if (!readable || !answer?.state) return null;
        try {
          return completeState(answer.state, held);
        } catch (error) {
          reportCarried(error, "state in event response");
          return null;
        }
      };

      const heldReading = (): Held => ({
        data: registry.get(runtimeAtoms.data),
        state: registry.get(runtimeAtoms.state),
      });

      const postEvent: ServerClientService["postEvent"] = (event) =>
        Effect.gen(function* () {
          if (config.offlineInteractive)
            return yield* new EventPostError({
              message: NO_SERVER,
            });
          const held = heldReading();
          return yield* Effect.acquireUseRelease(
            Effect.sync(() => {
              traffic.count("sends");
              logInteraction("event_post", {
                kind: event.kind,
                attempt: event.attempt ?? null,
              });
            }),
            () => {
              const body = HttpBody.jsonUnsafe(event);
              return Effect.scoped(
                pageHttp
                  .execute(
                    HttpClientRequest.post(urlFor("api/event")).pipe(
                      HttpClientRequest.setHeaders(heldHeaders(held)),
                      HttpClientRequest.setBody(body),
                    ),
                  )
                  .pipe(
                    // A gesture sent as the tab closes, such as the edit a playground records on
                    // leaving, still reaches the log: a keepalive request outlives its document,
                    // which Firefox otherwise drops before it leaves. A page may have 64 KiB of
                    // keepalive bodies in flight and the browser refuses a request past that, so
                    // a longer message goes out tied to its document.
                    Effect.provideService(FetchHttpClient.RequestInit, {
                      keepalive: body.contentLength < KEEPALIVE_BYTES,
                    }),
                    Effect.flatMap((response) =>
                      Effect.gen(function* () {
                        logInteraction("event_response", {
                          kind: event.kind,
                          attempt: event.attempt ?? null,
                          status: response.status,
                        });
                        const answer = (yield* response.json.pipe(
                          Effect.orElseSucceed(() => null),
                        )) as EventAnswerBody | null;
                        const state = stateIn(response, answer, held);
                        // A refused key is no answer to the event: the server read none of it, so the
                        // send failed the way a lost connection fails and is retried as one. The page
                        // status names the link that ends it.
                        if (response.status === KEY_REFUSED)
                          return yield* new EventPostError({
                            message: "the server refused this page's key",
                          });
                        return { answer, state };
                      }),
                    ),
                  ),
              ).pipe(
                whileAnswering,
                Effect.tapError((error) =>
                  error instanceof EventPostError
                    ? Effect.void
                    : Effect.sync(() => {
                        logInteraction("event_response", {
                          kind: event.kind,
                          attempt: event.attempt ?? null,
                          error: describeFailure(error.cause ?? error),
                        });
                      }),
                ),
              );
            },
            () => Effect.sync(() => traffic.count("acked")),
          );
        });

      const uploadMedia = (file: Blob) =>
        config.offlineInteractive
          ? Effect.fail(new EventPostError({ message: NO_SERVER }))
          : Effect.acquireUseRelease(
              Effect.sync(() => traffic.count("sends")),
              () =>
                Effect.scoped(
                  pageHttp
                    .execute(
                      HttpClientRequest.post(urlFor("api/media")).pipe(
                        HttpClientRequest.setBody(
                          HttpBody.raw(file, { contentType: file.type }),
                        ),
                      ),
                    )
                    .pipe(
                      Effect.flatMap((response) => {
                        admitResponse(response);
                        return jsonOf<ServedMediaResponse>(response, "image upload");
                      }),
                    ),
                ),
              () => Effect.sync(() => traffic.count("acked")),
            ).pipe(
              Effect.map(({ path }) => path),
              Effect.catchTag("HttpClientError", () =>
                Effect.fail(new EventPostError({ message: NO_ANSWER })),
              ),
            );

      const runPageError = Effect.runPromiseWith(yield* Effect.context<never>());

      function reportPageError(reason: unknown, context: string = "") {
        if (typeof reason === "object" && reason !== null) reportedReasons.add(reason);
        else reportedPrimitives.add(String(reason));
        const text = exceptionText(reason, context);
        const site = exceptionSite(reason, context);
        window.lfDocumentLifetime.whenActive(`report ${site}`, () => {
          console.error(`leaf: ${text}`);
          if (config.offlineInteractive) return;
          if (reportedErrors.has(site) || reportedErrors.size >= 20) return;
          reportedErrors.add(site);
          // Outside the document's scope, which a startup fault closes as it is reported.
          const revision = registry.get(runtimeAtoms.revision);
          runPageError(
            postEvent({
              kind: "error",
              text,
              ...(revision != null && { revision }),
            }),
          ).catch(() => {});
        });
      }

      function reportCarried(reason: unknown, context: string = "") {
        const reported =
          typeof reason === "object" && reason !== null
            ? reportedReasons.has(reason)
            : reportedPrimitives.has(String(reason));
        if (!reported) reportPageError(reason, context);
      }

      channel?.addEventListener(
        "message",
        (event: MessageEvent<{ active?: boolean }>) => {
          if (event.data?.active === true) activateSession(false);
        },
      );

      // Any `error` event that reaches the window, a package's plain `Event` among them.
      const onError = (e: Event & Partial<ErrorEvent>) => {
        // A widget's own failure, which it shows where it stands and dispatches
        // (`reportFailure`, lib/failure.js), named for the widget it happened in.
        const failure = failureOf(e);
        if (failure) {
          reportPageError(failure.reason, failureContext(failure.element));
          return;
        }
        // Chrome also puts ResizeObserver loop notices on window.error without an
        // exception. This one live page cannot tell an occasional scheduling notice
        // from a layout feedback loop, so it persists neither in the user's log. The
        // render check names a loop by what keeps moving.
        if (e.message?.startsWith("ResizeObserver loop")) return;
        // A parse error can have a stack containing only its name and message. The
        // browser's event still names its source, independently of those stack frames.
        reportPageError(
          e.error ?? e.message,
          e.filename ? `${e.filename}:${e.lineno}:${e.colno}` : "",
        );
      };
      const onRejection = (e: PromiseRejectionEvent) => {
        reportPageError(e.reason);
      };
      const signal = yield* Effect.abortSignal;
      window.addEventListener("error", onError, { signal });
      window.addEventListener("unhandledrejection", onRejection, { signal });
      // The faults Leaf's own code meets (base/effect-runtime.js, `Faults`), each under
      // the name of what failed, once however many carriers reached it.
      const faults = yield* Faults;
      yield* Queue.take(faults).pipe(
        Effect.flatMap(({ label, reason }) =>
          Effect.sync(() => reportCarried(reason, label)),
        ),
        Effect.forever,
        Effect.forkScoped,
      );

      return {
        http,
        pageHttp,
        admittedHttp,
        takeLeafUnload: () => {
          const asked = registry.get(unload) === "asked";
          if (asked) registry.set(unload, "taken");
          return asked;
        },
        leafReloads: () => registry.get(unload) !== null,
        reloadDocument,
        deliveryReloading: () => registry.get(reloadAtom) !== null,
        takeReload: () => {
          const owed = registry.get(reloadOwedAtom);
          if (owed) registry.set(reloadAtom, "taken");
          return owed;
        },
        heldReading,
        requestJson,
        sameLayer,
        admitResponse,
        admitReading,
        keyRefused: () => registry.get(keyRefused),
        sessionActiveAtom: sessionActive,
        sessionIsActive: () => registry.get(sessionActive),
        onSessionActive: (listener: () => void) =>
          registry.subscribe(sessionActive, (active) => {
            if (!active) return;
            try {
              listener();
            } catch (error) {
              reportCarried(error, "Session activation listener failed");
            }
          }),
        writeLaunchesAgent: () => registry.get(agentStopped),
        whileAnswering,
        abandonRequests: answersFail.release,
        postEvent,
        uploadMedia,
        reportPageError,
        reportCarried,
      };
    }),
  );
}
