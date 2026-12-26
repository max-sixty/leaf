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
   and runs once neither holds (`onceIdle`), if the server still has a document to give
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
   (`whileAnswering`) when the page's news stream fails, the sign that the server no
   longer answers (host/state-feed.js, `abandonRequests`), and at `ANSWER_TIMEOUT_MS`
   where no stream stands to say so. Each is asked again as any lost request is, and a
   gesture's attempt keeps a send the server did take from being logged twice.

   `reportPageError` is the common runtime error surface. A widget failure shows in the
   widget so the rest of the page and Threads remain usable, but a presentation
   failure neither rolls back accepted semantic state nor proves pending receipts were
   shown. The window error listener, module load failures, a failure a widget shows
   (`ShowFailure`) or a custom element does (`failSoft`), the application's presentation and settlement of a gesture, and the render check all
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
  Atom,
  AtomRegistry,
  type Cause,
  Context,
  Effect,
  FiberHandle,
  FiberSet,
  HttpClient,
  Latch,
  Layer,
  Queue,
  Schema,
  Stream,
} from "/vendor/effect-ui.js";
import { Faults, unhandledRunner } from "../base/effect-runtime.js";
import { midUse } from "../dom/focus.js";
import { exceptionSite, exceptionText } from "../lib/exception.js";
import { Traffic, type TrafficService } from "./traffic.js";
import { InteractionLog, type InteractionLogService } from "./interaction-log.js";
import { Notifications, type NotificationsService } from "./notifications.js";
import { Errors, type ErrorsService } from "./errors.js";
import { DocumentConfig, runtime, type DocumentConfigShape } from "../state/context.js";
import { sendingAtom } from "../state/semantic-state.js";
import { failureContext, failureOf } from "../lib/failure.js";
import { createStateAtom, type StateAtom } from "../base/state-atom.js";
import { inSample } from "../base/sample-port.js";
import { executeHttp } from "./http.js";
import type {
  BrowserCommand,
  ServedChange,
  ServedEvent,
  ServedFileSnapshot,
  ServedMediaResponse,
  ServedRefusal,
  ServedStaleFile,
  ServedState,
  ServedTail,
} from "../../types/contract.js";
import type { SourceReading } from "../../types/domain.js";

type WholeResponse = ServedState & {
  active: NonNullable<ServedState["active"]>;
  browser: NonNullable<ServedState["browser"]>;
};
export type StateResponse = WholeResponse | ServedTail;
export type CompletedState = Omit<WholeResponse, "data"> & {
  data: { version: string; sources: Record<string, SourceReading> };
};
type Held = {
  data: { version: string | null; sources: Record<string, SourceReading> };
  state: CompletedState | null;
};

// A state request names what the tab holds, and the answer leaves that out for its
// reader to restore from the same holding (`Leaf-Held-Basis`,
// server/serving/page-source.ts). An answer to a request naming the reading the tab
// adopted, by its `browser.basis.key`, may carry only the changes since that reading,
// each data source that changed among them, and the events logged after it
// (server/serving/tail.ts). A whole answer at the data version the tab names leaves out
// its sources, since data moves only when an agent sets it. A newer reading can be
// adopted while a request is out, so its reader captures the holding before asking and
// completes the answer from that.
export const heldReading = (): Held => ({ data: runtime.data, state: runtime.state });
export const heldHeaders = ({ data, state }: Held) => ({
  ...(data.version !== null && { "Leaf-Data-Version": data.version }),
  ...(state?.browser.basis.key && { "Leaf-Held-Basis": state.browser.basis.key }),
});

type Change = ServedChange;
type Container = Record<string, unknown> | unknown[];

// The list a change names, from the held one: the items it sent and those it changed in
// their places, those it moved or added after the item it pairs each with, in the
// list's order, and the rest where they were (server/serving/tail.ts). A changed item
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

const FileSnapshotRef = Schema.declare(
  (value): value is ServedFileSnapshot => typeof value === "object" && value !== null,
);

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

/** The structured HTTP failure produced by requestJson, including a file conflict. */
export class RequestError extends Schema.TaggedError<
  RequestError,
  { readonly brand: unique symbol }
>()("RequestError", {
  message: Schema.String,
  status: Schema.Number,
  body: Schema.String,
  cause: Schema.optional(Schema.Any),
  current: Schema.optional(Schema.UndefinedOr(FileSnapshotRef)),
  said: Schema.optional(Schema.UndefinedOr(Schema.String)),
}) {}

const encoder = new window.TextEncoder();
// Below the 64 KiB limit, so a message too long for it goes out as an ordinary
// request; a gesture's body is far smaller.
const KEEPALIVE_BYTES = 60_000;
const KEY_REFUSED = 401;

// How long a request may go unanswered before it ends on time alone, where no failed news
// stream ends it first. It is no shorter than the hosted deploy gate's 120-second
// revision wait, so it never aborts a live container's answer the gate still waits for.
const ANSWER_TIMEOUT_MS = 120_000;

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

export type ServerClientService = Readonly<{
  pageUrl: (path: string) => string;
  takeLeafUnload: () => boolean;
  leafReloads: () => boolean;
  reloadDocument: () => void;
  deliveryReloading: () => boolean;
  takeReload: () => boolean;
  documentHeaders: (headers?: HeadersInit) => Headers;
  requestJson: <T>(url: string, init: RequestInit, what: string) => Promise<T>;
  requestJsonEffect: <T>(
    url: string,
    init: RequestInit,
    what: string,
  ) => Effect.Effect<T, unknown>;
  sameLayer: (identity: string) => boolean;
  admitResponse: (response: Response) => boolean;
  admitReading: (response: Response) => boolean;
  sessionIsActive: () => boolean;
  onSessionActive: (listener: () => void) => () => void;
  writeLaunchesAgent: () => boolean;
  whileAnswering: <A, E, R>(
    request: Effect.Effect<A, E, R>,
  ) => Effect.Effect<A, E | RequestLost | Cause.TimeoutError, R>;
  abandonRequests: Effect.Effect<unknown>;
  postEvent: (event: BrowserCommand) => Promise<EventAnswer>;
  postEventEffect: (event: BrowserCommand) => Effect.Effect<EventAnswer, unknown>;
  uploadMedia: (file: Blob) => Promise<string>;
  reportPageError: (reason: unknown, context?: string) => void;
  reportCarried: (reason: unknown, context?: string) => void;
}>;

// The reload a forced delivery owes, or null where the page owes none: `waiting` for the
// user to be done (`midUse`), and while it is too soon after the last reload, until
// Open latest makes it `taken` (`takeReload`, which says whether there was one to take),
// and either way for what they did to be answered (`onceIdle`). The floating panel says
// that it waits (`reloadOwedAtom`).
const owedReload = createStateAtom<"waiting" | "taken" | null>(null);
const tooSoon = createStateAtom(false);
export const reloadOwedAtom: Atom.Atom<boolean> = Atom.make(
  (get) => get(owedReload.atom) !== null,
);

function createServerClient({
  config,
  httpClient,
  traffic,
  interactionLog,
  notifications,
  errors,
  runProbe,
  runPromise,
  onceIdle,
  subscribeActive,
  sessionActive,
  onBroadcastActive,
}: {
  config: DocumentConfigShape;
  httpClient: HttpClient.HttpClient;
  traffic: TrafficService;
  interactionLog: InteractionLogService;
  notifications: NotificationsService;
  errors: ErrorsService;
  runProbe: (effect: Effect.Effect<void, never, never>) => void;
  runPromise: <A, E>(eff: Effect.Effect<A, E, never>) => Promise<A>;
  onceIdle: <A>(ask: Effect.Effect<A>, act: (answer: A) => void) => void;
  subscribeActive: (atom: Atom.Atom<boolean>, listener: () => void) => () => void;
  sessionActive: StateAtom<boolean>;
  onBroadcastActive?: () => void;
}) {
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

  const sameRelease = (response: Response) => {
    const served = response.headers.get("Leaf-Release");
    return !release || !served || served === release;
  };

  // Whether an answer comes from a server running this document's runtime. A website
  // release names its runtime, so neither side names one there.
  const sameRuntime = (response: Response) => {
    const served = response.headers.get("Leaf-Runtime");
    return !runtimeIdentity || !served || served === runtimeIdentity;
  };

  // True when the source has a different document, false when it does not, and undefined
  // when the probe could not be read or names no layer, which settles nothing and leaves
  // the question open for the next foreign answer.
  const sourceMovedOn: Effect.Effect<boolean | undefined> = Effect.gen(function* () {
    if (!probe) return true;
    return yield* executeHttp(probe, { cache: "no-store" }, (response) =>
      Effect.sync(() => {
        if (!response.ok) return undefined;
        if (!sameRuntime(response)) return true;
        const identity = response.headers.get("Leaf-Layer");
        return identity ? identity !== layerIdentity : undefined;
      }),
    ).pipe(
      Effect.provideService(HttpClient.HttpClient, httpClient),
      Effect.orElseSucceed(() => undefined),
    );
  });

  let unloadAsked = false;
  let leafReloading = false;
  let layerReloading = false;
  let agentStopped = false;
  // Never opened: `release` ends the requests waiting on it as lost, and later ones wait
  // on it anew.
  const answersFail = Latch.makeUnsafe(false);
  const whileAnsweringFn = <A, E, R>(request: Effect.Effect<A, E, R>) =>
    request.pipe(
      Effect.raceFirst(
        answersFail.await.pipe(Effect.andThen(Effect.fail(new RequestLost()))),
      ),
      Effect.timeout(ANSWER_TIMEOUT_MS),
    );
  // Whether the server has a document to give in place of this one. A reload without one
  // leaves the user the browser's own error page.
  const documentServed = Effect.suspend(() =>
    executeHttp(location.href, { cache: "no-store" }, (response) =>
      Effect.succeed(response.ok),
    ),
  ).pipe(
    whileAnsweringFn,
    Effect.provideService(HttpClient.HttpClient, httpClient),
    Effect.orElseSucceed(() => false),
  );
  const reportedReasons = new WeakSet();
  const reportedPrimitives = new Set();
  const reportedErrors = new Set();

  function reloadDocumentFn() {
    unloadAsked = true;
    leafReloading = true;
    location.reload();
  }

  // Say what is about to happen before it happens. The user is looking at a page whose
  // Leaf or packages have moved out from under it, and a tab that reloads itself with
  // nothing said is a page that appears to have lost their place for no reason.
  function reloadNow(wait = 0) {
    if (layerReloading) return;
    layerReloading = true;
    owedReload.set("waiting");
    tooSoon.set(wait > 0);
    if (wait > 0) setTimeout(() => tooSoon.set(false), wait);
    onceIdle(documentServed, (served) => {
      owedReload.set(null);
      // The next answer from another delivery owes the reload again.
      layerReloading = served;
      if (!served) return;
      notify("Leaf updated — reloading");
      reloadDocumentFn();
    });
  }

  // How long before a document that came by a reload may reload onto another release.
  // For up to a minute as leaf.page moves on, its old and new versions both answer, so
  // each reload can meet the other one at once: a page reloaded 15 times in 7 seconds.
  function sinceReload() {
    const [arrival] = performance.getEntriesByType(
      "navigation",
    ) as PerformanceNavigationTiming[];
    return arrival?.type === "reload" ? 10_000 - performance.now() : 0;
  }

  function reloadDelivery() {
    if (layerReloading) return;
    runProbe(
      Effect.gen(function* () {
        const moved = yield* sourceMovedOn;
        if (moved === undefined) return;
        if (!moved) {
          // The answers stay refused, which is the offline reading this page already knows
          // how to hold: authored content stays readable and the feed keeps asking, so
          // the page rejoins the log by itself once the server is back on this delivery.
          holdWaiting("Leaf is updating");
          return;
        }
        reloadNow();
      }),
    );
  }

  function documentHeadersFn(headers?: HeadersInit) {
    const result = new Headers({
      ...(runtime.currentRevision && {
        "Leaf-View-Revision": String(runtime.currentRevision),
      }),
      ...(release && { "Leaf-Release": release }),
    });
    new Headers(headers).forEach((value, name) => result.set(name, value));
    return result;
  }

  function activateSession(broadcast: boolean) {
    const activated = !sessionActive.peek();
    sessionActive.set(true);
    if (broadcast && activated) onBroadcastActive?.();
  }

  function observeSession(response: Response) {
    const reference = response.headers.get("Leaf-Session-Reference");
    if (reference !== null && /^\d{12}$/.test(reference))
      runtime.sessionReference = reference;
    const mode = response.headers.get("Leaf-Session");
    if (mode === "active") activateSession(true);
    if (mode !== null)
      agentStopped =
        mode === "passive" || response.headers.get("Leaf-State-Source") === "durable";
  }

  function observeKey(response: Response) {
    runtime.keyRefused = response.status === KEY_REFUSED;
  }

  function sameLayerFn(identity: string) {
    if (identity === layerIdentity) return true;
    reloadDelivery();
    return false;
  }

  // Whether an answer comes from this document's delivery. One from another starts the
  // reload onto it.
  function sameDelivery(response: Response, ofThisLayer: boolean) {
    // The release goes first: a new release's answer may also name a new layer, and the
    // probe that would settle a layer is this release's own asset, gone once the edge
    // has moved on.
    if (!sameRelease(response)) {
      reloadNow(sinceReload());
      return false;
    }
    const identity = response.headers.get("Leaf-Layer");
    if (ofThisLayer && identity && !sameLayerFn(identity)) return false;
    if (!sameRuntime(response)) {
      reloadDelivery();
      return false;
    }
    return true;
  }

  function admitted(response: Response, ofThisLayer: boolean) {
    observeSession(response);
    observeKey(response);
    // Failure responses still name session activation and its public reference. Their
    // status and error body belong to the caller, not to successful-payload admission.
    if (!response.ok) return true;
    if (layerReloading || !sameDelivery(response, ofThisLayer)) return false;
    holdWaiting(null);
    return true;
  }

  const admitResponseFn = (response: Response) => admitted(response, true);
  const admitReadingFn = (response: Response) => admitted(response, false);

  const jsonOf = async <T>(response: Response, what: string): Promise<T> => {
    const text = await response.text();
    const failed = (
      message: string,
      cause: unknown,
      details: {
        current?: ServedFileSnapshot | undefined;
        said?: string | undefined;
      } = {},
    ) =>
      new RequestError({
        message,
        status: response.status,
        body: text,
        cause,
        ...details,
      });
    let answer = null;
    if (
      response.ok ||
      response.headers.get("Content-Type")?.split(";").at(0)?.trim() ===
        "application/json"
    )
      try {
        answer = JSON.parse(text);
      } catch (error) {
        throw failed(`${what}: HTTP ${response.status}`, error);
      }
    // `said` is the server's own words for the refusal, where it gave any.
    if (!response.ok) {
      const refusal: ServedRefusal | ServedStaleFile | null = answer;
      const said = typeof refusal?.error === "string" ? refusal.error : undefined;
      const current =
        refusal &&
        "current" in refusal &&
        typeof refusal.current === "object" &&
        refusal.current !== null
          ? refusal.current
          : undefined;
      throw failed(said ?? `${what}: HTTP ${response.status}`, undefined, {
        current,
        said,
      });
    }
    return answer;
  };

  const request = <T>(
    url: string,
    init: RequestInit,
    read: (response: Response) => Promise<T>,
  ): Effect.Effect<T, unknown> =>
    executeHttp(
      url,
      { ...init, headers: documentHeadersFn(init.headers) },
      (response) =>
        Effect.tryPromise({ try: () => read(response), catch: (error) => error }),
    ).pipe(Effect.provideService(HttpClient.HttpClient, httpClient));

  const requestJsonEffectFn = <T>(
    url: string,
    init: RequestInit,
    what: string,
  ): Effect.Effect<T, unknown> =>
    request(url, init, async (response) => {
      if (!admitResponseFn(response))
        throw new LayerRefused({
          message: `Leaf's layer changed while requesting ${what}`,
        });
      return jsonOf<T>(response, what);
    });

  const requestJsonFn = <T>(url: string, init: RequestInit, what: string): Promise<T> =>
    runPromise(requestJsonEffectFn<T>(url, init, what));

  // The state an answer carries, completed from what its request named, or null where it
  // carries none this document can read: another Leaf's, or a malformed one, which is
  // reported. What became of the event is in the answer beside it either way.
  const stateIn = (response: Response, answer: EventAnswerBody | null, held: Held) => {
    const readable = admitResponseFn(response) && sameDelivery(response, true);
    if (!readable || !answer?.state) return null;
    try {
      return completeState(answer.state, held);
    } catch (error) {
      reportCarriedFn(error, "state in event response");
      return null;
    }
  };

  const postEventEffectFn = (
    event: BrowserCommand,
  ): Effect.Effect<EventAnswer, unknown> =>
    Effect.gen(function* () {
      if (config.offlineInteractive)
        return yield* new EventPostError({
          message: "no agent or server is available in an interactive export",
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
          const body = JSON.stringify(event);
          return executeHttp(
            urlFor("api/event"),
            {
              method: "POST",
              headers: documentHeadersFn({
                "Content-Type": "application/json",
                ...heldHeaders(held),
              }),
              body,
              // A gesture sent as the tab closes, such as the edit a playground records on
              // leaving, still reaches the log: a keepalive request outlives its document,
              // which Firefox otherwise drops before it leaves. A page may have 64 KiB of
              // keepalive bodies in flight and the browser refuses a request past that, so
              // a longer message goes out tied to its document.
              keepalive: encoder.encode(body).byteLength < KEEPALIVE_BYTES,
            },
            (response) =>
              Effect.gen(function* () {
                logInteraction("event_response", {
                  kind: event.kind,
                  attempt: event.attempt ?? null,
                  status: response.status,
                });
                const answer: EventAnswerBody | null = yield* Effect.promise(() =>
                  response.json().catch(() => null),
                );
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
          ).pipe(
            whileAnsweringFn,
            Effect.provideService(HttpClient.HttpClient, httpClient),
            Effect.tapError((error) =>
              error instanceof EventPostError
                ? Effect.void
                : Effect.sync(() => {
                    logInteraction("event_response", {
                      kind: event.kind,
                      attempt: event.attempt ?? null,
                      error: String(error),
                    });
                  }),
            ),
          );
        },
        () => Effect.sync(() => traffic.count("acked")),
      );
    });

  const postEventFn = (event: BrowserCommand): Promise<EventAnswer> =>
    runPromise(postEventEffectFn(event));

  const uploadMediaFn = async (file: Blob) => {
    if (config.offlineInteractive)
      throw new Error("no agent or server is available in an interactive export");
    traffic.count("sends");
    const init = { method: "POST", headers: { "Content-Type": file.type }, body: file };
    try {
      const answer = await runPromise(
        request(urlFor("api/media"), init, (response) => {
          admitResponseFn(response);
          return jsonOf<ServedMediaResponse>(response, "image upload");
        }),
      );
      return answer.path;
    } finally {
      traffic.count("acked");
    }
  };

  function reportPageErrorFn(reason: unknown, context: string = "") {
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
      Effect.runPromise(
        postEventEffectFn({
          kind: "error",
          text,
          ...(runtime.currentRevision != null && { revision: runtime.currentRevision }),
        }),
      ).catch(() => {});
    });
  }

  function reportCarriedFn(reason: unknown, context: string = "") {
    const reported =
      typeof reason === "object" && reason !== null
        ? reportedReasons.has(reason)
        : reportedPrimitives.has(String(reason));
    if (!reported) reportPageErrorFn(reason, context);
  }

  return {
    activateSession,
    service: {
      pageUrl: urlFor,
      takeLeafUnload: () => {
        const asked = unloadAsked;
        unloadAsked = false;
        return asked;
      },
      leafReloads: () => leafReloading,
      reloadDocument: reloadDocumentFn,
      deliveryReloading: () => layerReloading,
      takeReload: () => {
        if (owedReload.peek() === null) return false;
        owedReload.set("taken");
        return true;
      },
      documentHeaders: documentHeadersFn,
      requestJson: requestJsonFn,
      requestJsonEffect: requestJsonEffectFn,
      sameLayer: sameLayerFn,
      admitResponse: admitResponseFn,
      admitReading: admitReadingFn,
      sessionIsActive: () => sessionActive.peek(),
      onSessionActive: (listener: () => void) =>
        subscribeActive(sessionActive.atom, listener),
      writeLaunchesAgent: () => agentStopped,
      whileAnswering: whileAnsweringFn,
      abandonRequests: answersFail.release,
      postEvent: postEventFn,
      postEventEffect: postEventEffectFn,
      uploadMedia: uploadMediaFn,
      reportPageError: reportPageErrorFn,
      reportCarried: reportCarriedFn,
    } satisfies ServerClientService,
  };
}

export class ServerClient extends Context.Service<ServerClient, ServerClientService>()(
  "leaf/ServerClient",
) {
  static readonly layer = Layer.effect(
    ServerClient,
    Effect.gen(function* () {
      const config = yield* DocumentConfig;
      const httpClient = yield* HttpClient.HttpClient;
      const registry = yield* AtomRegistry.AtomRegistry;
      const traffic = yield* Traffic;
      const errors = yield* Errors;
      const notifications = yield* Notifications;
      const interactionLog = yield* InteractionLog;

      const runProbe = yield* FiberHandle.makeRuntime<never, never, void>().pipe(
        Effect.map(unhandledRunner),
      );
      const runOnceIdle = yield* FiberHandle.makeRuntime<never, never, void>().pipe(
        Effect.map(unhandledRunner),
      );
      const busy = Atom.make(
        (get) =>
          ((midUse(get) || get(tooSoon.atom)) && get(owedReload.atom) !== "taken") ||
          get(sendingAtom).length > 0,
      );
      const runPromise = yield* FiberSet.makeRuntimePromise();
      const sessionActive = createStateAtom(!config.delivery.release, { registry });

      const channel =
        config.delivery.release && !inSample
          ? new window.BroadcastChannel(
              `leaf-session:${config.delivery.release}:${config.pageUrl("")}`,
            )
          : null;

      const { activateSession, service } = createServerClient({
        config,
        httpClient,
        traffic,
        interactionLog,
        notifications,
        errors,
        sessionActive,
        runProbe: (effect) =>
          runProbe(Effect.provideService(effect, HttpClient.HttpClient, httpClient), {
            onlyIfMissing: true,
          }),
        runPromise,
        // Acts once the user is done (`midUse`) and the last reload wasn't too
        // recent, or they have taken the reload, and nothing they did is still being
        // sent, or at once where none of these holds, read as each move is delivered,
        // once the script that made it has ended, so focus a script passes through on
        // its way to another editor ends nothing. It acts on what `ask` answers then,
        // and asks again if the user went back to something meanwhile.
        onceIdle: (ask, act) =>
          runOnceIdle(
            Atom.toStream(busy).pipe(
              Stream.filter(() => !registry.get(busy)),
              Stream.mapEffect(() => ask),
              Stream.filter(() => !registry.get(busy)),
              Stream.take(1),
              Stream.runForEach((answer) => Effect.sync(() => act(answer))),
              Effect.provideService(AtomRegistry.AtomRegistry, registry),
            ),
          ),
        subscribeActive: (atom, listener) =>
          registry.subscribe(atom, (active) => {
            if (!active) return;
            try {
              listener();
            } catch (error) {
              service.reportCarried(error, "Session activation listener failed");
            }
          }),
        onBroadcastActive: () => channel?.postMessage({ active: true }),
      });

      const onMessage = (event: MessageEvent<{ active?: boolean }>) => {
        if (event.data?.active === true) activateSession(false);
      };
      channel?.addEventListener("message", onMessage);

      // Any `error` event that reaches the window, a package's plain `Event` among them.
      const onError = (e: Event & Partial<ErrorEvent>) => {
        // A widget's own failure, which it shows where it stands and dispatches
        // (`reportFailure`, lib/failure.js), named for the widget it happened in.
        const failure = failureOf(e);
        if (failure) {
          service.reportPageError(failure.reason, failureContext(failure.element));
          return;
        }
        // Chrome also puts ResizeObserver loop notices on window.error without an
        // exception. This one live page cannot tell an occasional scheduling notice
        // from a layout feedback loop, so it persists neither in the user's log. The
        // render check names a loop by what keeps moving.
        if (e.message?.startsWith("ResizeObserver loop")) return;
        // A parse error can have a stack containing only its name and message. The
        // browser's event still names its source, independently of those stack frames.
        service.reportPageError(
          e.error ?? e.message,
          e.filename ? `${e.filename}:${e.lineno}:${e.colno}` : "",
        );
      };
      const onRejection = (e: PromiseRejectionEvent) => {
        service.reportPageError(e.reason);
      };
      window.addEventListener("error", onError);
      window.addEventListener("unhandledrejection", onRejection);
      // The faults Leaf's own code meets (base/effect-runtime.js, `Faults`), each under
      // the name of what failed, once however many carriers reached it.
      const faults = yield* Faults;
      yield* Queue.take(faults).pipe(
        Effect.flatMap(({ label, reason }) =>
          Effect.sync(() => service.reportCarried(reason, label)),
        ),
        Effect.forever,
        Effect.forkScoped,
      );

      yield* Effect.addFinalizer(() =>
        Effect.sync(() => {
          window.removeEventListener("error", onError);
          window.removeEventListener("unhandledrejection", onRejection);
          channel?.removeEventListener("message", onMessage);
          channel?.close();
          sessionActive.dispose();
        }),
      );
      return service;
    }),
  );
}
