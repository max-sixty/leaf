/* A sample owns a disposable served page in an opaque browsing context. Its
 * unguessable page URL grants native requests to its own document, assets and log;
 * presentation commands and observations cross a private port as values.
 * Allocation captures the owning widget's immutable revision and builds either its
 * named template or a supplied full HTML source. Both become ordinary validated
 * child pages; supplied source starts with an empty history. Reset replaces the
 * allocation, admitting its initial document with a credentialless HEAD before
 * native navigation. A later authored navigation keeps the frame and disables its
 * private port; an ordinary reload reconnects.
 * An opaque parent cannot classify a later document which has no Leaf bootstrap.
 * Departed ports cannot settle the replacement's calls.
 * `ready` is the usable, upgraded interface of the sample's next document,
 * independent of its authoritative saved-state reading. When the child
 * document departs, through an authored navigation or a reload, `ready` becomes one
 * promise for the document a reload upgrades next, which announces itself with
 * `loading`. A call made meanwhile waits on it, and whatever the owner applied to the
 * departed document it applies again once it resolves. Nothing follows an external
 * destination, so that wait lasts until the owner resets or destroys the host.
 * `ready` and calls reject with `AbortError` only when the owner cancels them that
 * way, and with the next document's failure when it fails to start. A call the
 * departed document had not answered rejects with `SampleDepartedError`, since
 * commands belong to one document.
 * A block's frame takes its document's height, so the page around it scrolls the sample
 * like any other block; a window keeps its own viewport. A resize the reader did not ask
 * for waits while it would move what they see, the frame keeping its height
 * (records/thread/held-news.js, `heldGrowth`), until they look away. The reader asked for a
 * document's resizes where they saw the frame as its host mounted it, as when the page
 * arrives with it in view or a tab, a link or a jump brings it there, where they reset
 * it, and from their first click, key or typed character inside it, though not a wheel
 * or touch that scrolls past it. A reader who looks away before the document measures
 * a height, as when they leave the tab holding it, no longer asks for it, and a
 * document laid out at no width, as in a shut tab, measures none. A document that
 * reloads itself is again one they did not ask for. The resize as a window becomes a
 * block again is theirs too. The user chose to fit a frame they bring into view to its
 * page as soon as the page draws, over keeping its placeholder height until they look
 * away or click into it, which left a short page standing in a blank frame. Where the reader saw the frame as it
 * mounted, something showed it to them: the page's presentation, or a gesture whose
 * rendering brought it into view. That showing waits (`landed`) until the first
 * document is usable or has failed, or until the reader looks away. Once they look
 * away the fit moves nothing they see, and in Chromium a document whose arrival waits
 * on a rendering gets none while its frame is off screen (browser/browser-support.md, "A
 * sample's page out of view in Chromium"), so without that end a reader who scrolled
 * past the frame as it loaded would hold the page until they came back.
 * A reading step the child's scroll chain spent goes on from the frame here, as the
 * wheel's scroll chains out of a frame (panel/navigation.js, `stepAlong`).
 * Removing a frame retires its realm before releasing the allocation, including on
 * reset and parent departure. Destruction cancels pending admission and queue
 * waits; an allocation already in flight is allowed to finish so its returned
 * capability can be released. Lifecycle records enter the interaction stream at
 * these decisions, with a host/allocation identity and the connected document
 * nonce. Native load is distinct from Leaf upgrade;
 * an opaque destination cannot be classified from its load event. Retirement
 * records the local realm's destruction, before the allocation release answers.
 * The page counts each document the frame loads, on mount, Reset or a reload, as
 * arriving: its presentation and then whatever it deferred, the samples it started
 * included. An allocation counts from when it begins until its frame loads, wherever
 * the frame stands, since loading needs no rendering. What a block's document does
 * after counts wherever the frame stands too, until the document reports its arrival,
 * fails or departs, since the frame takes the document's height as it arrives
 * (sample-child.js), which moves this page's boxes on screen or off. That part may wait
 * on a rendering, which a frame off screen or in a closed disclosure may not get
 * (base/rendering.js; browser/browser-support.md, "A sample's page out of view in Chromium"):
 * a chart sized by its first layout waits, and so does the upgrade of the widget layer
 * holding it. A deadline caps that wait (`SIZING_MS`). Past it, once a check has asked
 * for all near work (`nearWork`), and for a window from the start, whose frame keeps
 * its height whatever its document does, the page counts that part until the
 * browser's first reading of the frame, and after that only while the browser renders
 * the frame (`rendered`), as rendering readiness reads such a document as settled;
 * meanwhile the frame carries `data-lf-unseen`. Counting it wherever the frame stands
 * with no cap would keep a page with a chart in a sample below the window arriving for
 * as long as it stays open; a check that reads every document brings each
 * `data-lf-unseen` frame into view instead (render_checks.py, `start_near_work`), so
 * once it has asked, the wait for a block's height would only delay it.
 * A reload's document counts once it connects;
 * the parent cannot tell its departure from one to a page outside Leaf, whose load can
 * land before the departure's notice, so nothing counts between. Work a child starts
 * after it has arrived, such as one of its own samples' Reset or the near work a check
 * asks for (`nearWork`), is the child's to count.
 * A mounted frame answers for its image: the child draws the requested part of its
 * viewport, which an image of the containing page puts in the frame's place.
 * The frame's sandbox admits scripts, forms, popups that escape it, modals, downloads
 * and pointer lock, but not the same origin: the child's origin is opaque, so neither
 * document reaches the other's DOM, storage or runtime, and the child's requests to
 * other servers follow opaque-origin CORS. Native focus and reveal calls an authored
 * script makes keep their browser behavior; Leaf's own placements are skipped unless
 * the child holds focus (dom/focus-targets.js, `canPlaceFocus`), and its reveals stay within its
 * document. Child-capability responses carry `Referrer-Policy: no-referrer`
 * (`http_security.sample_cors_headers`). The frame delegates no permission policy, so the browser refuses
 * the child's clipboard writes and its copy controls fall back as on any page whose
 * clipboard refuses. The user chose this over delegating
 * `clipboard-write`, which would let any script an author puts in a sample write the
 * user's clipboard on a press. A failed allocation or admission retires the
 * allocation before `ready` rejects. */
import {
  AtomRegistry,
  Cause,
  Context,
  Effect,
  Exit,
  FiberSet,
  HttpClient,
  Layer,
  Scheduler,
  Scope,
  Semaphore,
} from "/vendor/effect-ui.js";
import { runInDocumentEntry, type DocumentEntry } from "../base/document-context.js";
import type { Traffic } from "../transport/traffic.js";
import { DocumentConfig, runtime } from "../state/context.js";
import { executeHttp } from "../transport/http.js";
import { LayerClient, RequestError } from "../transport/layer-client.js";
import { dressFor, registerSampleDress } from "../dom/dress.js";
import { drawnDescriptor } from "../records/widget-descriptors.js";
import {
  frameView,
  growthIsSeen,
  layoutWindow,
  presented,
  watchRoom,
  whenNone,
} from "../dom/geometry.js";
import { heldGrowth } from "../records/thread/held-news.js";
import {
  frameVisibility,
  onFrameVisibility,
  readSampleVisibility,
  watchFrame,
} from "../base/frame-visibility.js";
import { keeps } from "../lib/keeps.js";
import { inputInFrame } from "../dom/focus.js";
import { move } from "../dom/dom-move.js";
import { watchOwner } from "../dom/arrivals.js";
import { cancelRender, nextRender, sizeObserver } from "../lib/frame-pass.js";
import { InteractionLog } from "../transport/interaction-log.js";
import { exceptionRecord } from "../lib/exception.js";
import { deferredArrival, onAllNear } from "../readings/presentation.js";
import type {
  ChildMessage,
  SampleCall,
  SampleCommands,
  SampleCrop,
  SampleId,
  SampleListeners,
  SampleMethod,
  SampleNotices,
  SampleReady,
  SampleResult,
} from "../base/sample-protocol.js";
import type { ServedSampleAnswer } from "../../types/contract.js";

export type SampleMountOptions = (
  | { template: string; source?: never }
  | { source: string; template?: never }
) & {
  window?: boolean;
  signal?: AbortSignal;
};

export type SampleHost = {
  ready: Promise<SampleReady>;
  reset: () => Promise<SampleReady>;
  setWindow: (value: boolean) => Promise<SampleCommands["window"]["result"]>;
  on: <K extends keyof SampleNotices>(
    type: K,
    callback: (detail: SampleNotices[K]) => unknown,
  ) => () => void;
  restoreCurrentLocation: () => Promise<boolean>;
  showThread: (
    id: string,
    options: { signal: AbortSignal; surface?: "page" | "panel" },
  ) => Promise<boolean>;
  destroy: () => Promise<unknown>;
};

export type SampleRuntimeService = Readonly<{
  mountSample: (
    frame: HTMLIFrameElement,
    options: SampleMountOptions,
    landed?: (() => void) | null,
  ) => SampleHost;
}>;
type SampleRecordDetail = {
  reloading?: boolean;
  operation?: "release";
  status?: number;
  leafDocument?: string | null;
  reason?: string;
  document?: string | null;
  error?: ReturnType<typeof exceptionRecord> & { status?: number; body?: unknown };
};
type PendingCall = Pick<PromiseWithResolvers<SampleResult>, "resolve" | "reject">;
type DocumentState =
  | { kind: "none" }
  | { kind: "connected"; port: MessagePort; nonce: string }
  | {
      kind: "ready";
      port: MessagePort;
      nonce: string;
      pending: Map<SampleId, PendingCall>;
      askedNear: boolean;
    };
type Allocation = {
  id: number;
  url: string | null;
  page: string | null;
  hasConnected: boolean;
  candidates: Set<MessagePort>;
  doc: DocumentState;
  pendingInterface: PromiseWithResolvers<SampleReady> | null;
  arrival: "loading" | "drawing" | null;
  navigated: boolean;
  retired: boolean;
  cancelled: boolean;
};
// A page can carry many samples. Their child documents each import the runtime;
// upgrading them together can exhaust the browser's request pool before any child
// finishes loading its module graph. Bound simultaneous loads across this page. A
// loaded child can keep reading slow state without holding up the next sample.
const MAX_LOADING_SAMPLES = 3;
// How long a block's document counts while it arrives out of view (header). It caps
// how long a reader of this page waits on a sample whose page waits on a rendering, and
// is ten times the longest arrival off screen on a loaded machine, so a sample page
// that will arrive does so within it.
const SIZING_MS = 20_000;
// The child document left before answering a call.
const departure = (message: string) => new DOMException(message, "SampleDepartedError");

const mounted = new Map<Node, SampleCall>();
export const isSampleFrame = (node: Node): node is HTMLIFrameElement =>
  mounted.has(node);
// A crop in the frame's viewport coordinates.
export function sampleFrameImage(frame: HTMLIFrameElement, crop: SampleCrop) {
  const call = mounted.get(frame);
  if (!call) throw departure("Sample frame has departed");
  return call("image", crop);
}

function connectionMessage(
  value: unknown,
): value is { type: "leaf-sample-connect"; sample: string; nonce: string } {
  return (
    value !== null &&
    typeof value === "object" &&
    "type" in value &&
    value.type === "leaf-sample-connect" &&
    "sample" in value &&
    typeof value.sample === "string" &&
    "nonce" in value &&
    typeof value.nonce === "string"
  );
}

export class SampleRuntime extends Context.Service<
  SampleRuntime,
  SampleRuntimeService
>()("leaf/SampleRuntime") {
  static readonly layer = Layer.effect(
    SampleRuntime,
    Effect.gen(function* () {
      const config = yield* DocumentConfig;
      const layerClient = yield* LayerClient;
      const interactionLog = yield* InteractionLog;
      const loadSemaphore = Semaphore.makeUnsafe(MAX_LOADING_SAMPLES);
      const asyncScheduler = new Scheduler.MixedScheduler("async");
      const fiberSet = yield* FiberSet.make();
      const runFork = yield* FiberSet.runtime(fiberSet)<Scheduler.Scheduler>().pipe(
        Effect.provideService(Scheduler.Scheduler, asyncScheduler),
      );
      const runHttpPromise =
        yield* FiberSet.makeRuntimePromise<HttpClient.HttpClient>();
      let nextHost = 0;

      function loadWithinLimit<T>(
        work: (release: () => void) => T | PromiseLike<T>,
        signal: AbortSignal,
      ): Promise<T> {
        if (signal.aborted) return Promise.reject(signal.reason);
        return new Promise<T>((resolve, reject) => {
          let started = false;
          const fiber = runFork(
            Effect.gen(function* () {
              const permitScope = yield* Scope.make();
              const release = () => {
                runFork(Scope.close(permitScope, Exit.void));
              };
              return yield* Effect.gen(function* () {
                yield* loadSemaphore
                  .takeScoped(1)
                  .pipe(Effect.provideService(Scope.Scope, permitScope));
                started = true;
                return yield* Effect.tryPromise({
                  try: () => Promise.resolve(work(release)),
                  catch: (error) => error,
                });
              }).pipe(Effect.ensuring(Scope.close(permitScope, Exit.void)));
            }).pipe(
              Effect.onExit((exit) =>
                Effect.sync(() => {
                  signal.removeEventListener("abort", onAbort);
                  if (Exit.isSuccess(exit)) resolve(exit.value);
                  else if (Cause.hasInterruptsOnly(exit.cause)) reject(signal.reason);
                  else reject(Cause.squash(exit.cause));
                }),
              ),
            ),
          );
          // Destruction cancels pending queue waits; once a slot is handed over, the load
          // finishes so its returned capability can be released (header).
          const onAbort = () => {
            if (!started) fiber.interruptUnsafe();
          };
          signal.addEventListener("abort", onAbort, { once: true });
        });
      }

      const request = <T>(
        url: string | URL,
        body: object,
        headers: Record<string, string> = {},
      ) =>
        layerClient.requestJson<T>(
          String(url),
          {
            method: "POST",
            headers: { "Content-Type": "application/json", ...headers },
            body: JSON.stringify(body),
            keepalive: true,
          },
          "sample",
        );

      // `landed` is given where the reader saw the frame as its host mounted it, and is called
      // once what showed it to them need wait no longer (header).
      function mountSample(
        frame: HTMLIFrameElement,
        { template, source, window: asWindow = false, signal }: SampleMountOptions,
        landed: (() => void) | null = null,
      ): SampleHost {
        if ((template == null) === (source == null))
          throw new Error(
            "a sample needs either an authored template id or source document",
          );
        // A template is declared in the document of the revision the page last drew it
        // from or in a message's markup, which the server reads from the log beside the
        // current revision.
        let revision = runtime.currentRevision;
        let message: string | undefined;
        for (let owner = frame.parentElement; owner; owner = owner.parentElement) {
          const descriptor = drawnDescriptor(owner);
          if (!descriptor) continue;
          if (descriptor.document.kind === "page")
            revision = descriptor.document.revision;
          else if (source == null) message = descriptor.document.message;
          break;
        }
        let destroyed = false;
        // Asked again after each wait a load makes, during which `destroy` can run.
        const isDestroyed = () => destroyed;
        let operation: Promise<SampleReady> | null = null;
        let closing: Promise<unknown> | null = null;
        // One allocation record per `replace()` owns its URL, candidate/active document
        // ports, pending calls, readiness promise, and arrival stage; identity checks
        // prevent superseded allocations from mutating a newer reset.
        let active: Allocation | null = null;
        const releasing = new Set<Promise<unknown>>();
        function trackRelease(promise: Promise<unknown>) {
          releasing.add(promise);
          const done = () => {
            releasing.delete(promise);
          };
          promise.then(done, done);
        }
        const activePort = (alloc: Allocation | null = active) =>
          alloc && alloc.doc.kind !== "none" ? alloc.doc.port : null;
        const activeNonce = (alloc: Allocation | null = active) =>
          alloc && alloc.doc.kind !== "none" ? alloc.doc.nonce : null;
        // Why the last channel closed: what a call aimed at its document rejects with.
        let lost: unknown;
        let nextId = 0;
        const hostId = ++nextHost;
        const started = performance.now();
        let nextAllocation = 0;
        const record = (
          phase: string,
          detail: SampleRecordDetail = {},
          forAlloc: Allocation | null = active,
        ) =>
          interactionLog.record("sample", {
            host: hostId,
            template,
            revision,
            allocation: forAlloc?.id ?? 0,
            sample: forAlloc?.page ?? null,
            document: activeNonce(forAlloc),
            elapsed: performance.now() - started,
            phase,
            ...detail,
          });
        const recordFailure = (
          error: unknown,
          detail: SampleRecordDetail = {},
          forAlloc: Allocation | null = active,
        ) =>
          record(
            "failed",
            {
              error: {
                ...exceptionRecord(error),
                ...(error instanceof RequestError && {
                  status: error.status,
                  body: error.body,
                }),
              },
              ...detail,
            },
            forAlloc,
          );
        const lifetimeController = new AbortController();
        const listeners: SampleListeners = {
          input: new Set(),
          "current-location": new Set(),
          loading: new Set(),
          departed: new Set(),
        };
        const notify = <K extends keyof SampleNotices>(
          type: K,
          detail: SampleNotices[K],
        ) => {
          for (const callback of listeners[type]) callback(detail);
        };
        keeps(
          frame,
          "sandbox",
          "allow-scripts allow-forms allow-popups allow-popups-to-escape-sandbox allow-modals allow-downloads allow-pointer-lock",
        );
        frame.toggleAttribute("data-lf-contained", true);

        // The block height the current document last reported, whether the reader asked for
        // that document's resizes, and the step that drops a resize waiting on them (header).
        let height: number | undefined;
        let theirs = landed !== null;
        let dropHeld: (() => void) | null = null;
        const fit = () => {
          frame.style.height = `${height}px`;
        };
        let fitting = 0;
        const fitNextRender = () => {
          fitting ||= nextRender(() => {
            fitting = 0;
            fit();
          });
        };
        // Take `reading` as the frame's height: at the page's next rendering, or now where
        // `immediate`. A resize the reader `asked` for applies whoever asked for the
        // document. A window's frame keeps its height, and its readings go unrecorded, as
        // does a `null` reading from a document with no width to lay out at
        // (sample-child.js): the frame keeps its height until the document measures one.
        function resize(
          reading: number | null,
          { immediate = false, asked = false } = {},
        ) {
          if (asWindow || reading === null) return;
          height = reading;
          dropHeld?.();
          dropHeld = null;
          const apply = immediate ? fit : fitNextRender;
          if (theirs || asked) apply();
          else dropHeld = heldGrowth(frame, apply);
        }
        // The reader's click or key inside the document makes the frame theirs to move: a
        // resize held while they read applies now, and so does each later one.
        function claim() {
          theirs = true;
          if (!dropHeld) return;
          dropHeld();
          dropHeld = null;
          fit();
        }
        let stopLooking: (() => void) | null = null;
        function land() {
          landed?.();
          landed = null;
          stopLooking?.();
          stopLooking = null;
        }
        // A reader who looks away before the document has measured a height no longer sees
        // the frame as it mounted, so the height it measures later is not theirs to see at
        // once.
        if (landed)
          stopLooking = whenNone([frame], growthIsSeen, () => {
            if (height === undefined) theirs = false;
            land();
          });

        // Whether this page shows, and so renders what it holds.
        function pageShows() {
          return (
            document.visibilityState === "visible" &&
            frameVisibility()?.visible !== false
          );
        }
        // Whether the browser renders the frame: on screen (base/frame-visibility.js) in a page
        // that itself shows.
        function rendered() {
          return pageShows() && seen.shown();
        }
        // Whether the user can see the frame and read what it shows: rendered, and admitted
        // by this page.
        function admitted() {
          return rendered() && presented(frame);
        }
        function visibility() {
          activePort()?.postMessage({
            type: "visibility",
            detail: { visible: admitted() },
          });
          arrive();
        }
        // Where the frame's document stands in its arrival: `loading` from an allocation
        // until its frame loads, and `drawing` from then or from a reload's connection until
        // it reports its arrival or departs. Each allocation owns its own `arrival` stage so
        // a superseded allocation's settlement cannot clear a newer reset.
        // `loading` counts wherever the frame stands; `drawing` counts while this page shows,
        // for a block wherever the frame stands until its deadline or a check's ask for near
        // work, and otherwise until the browser's first reading of the frame and then only
        // while `rendered`.
        let counted: (() => void) | null = null;
        // A block's deadline for its document's arrival out of view (`SIZING_MS`).
        let sizing: (() => void) | undefined;
        let overdue = false;
        function arrive(): void {
          const stage = destroyed ? null : (active?.arrival ?? null);
          const heightOwed = stage === "drawing" && !asWindow && !near.asked();
          if (!heightOwed) {
            sizing?.();
            sizing = undefined;
            overdue = false;
          } else if (!sizing) {
            const sizingFiber = runFork(
              Effect.sleep(SIZING_MS).pipe(
                Effect.andThen(
                  Effect.sync(() => {
                    overdue = true;
                    arrive();
                  }),
                ),
              ),
            );
            sizing = () => {
              sizingFiber.interruptUnsafe();
            };
          }
          const counts =
            stage === "loading" ||
            (stage === "drawing" &&
              pageShows() &&
              ((heightOwed && !overdue) || !seen.read() || seen.shown()));
          frame.toggleAttribute("data-lf-unseen", stage === "drawing" && !counts);
          if (counts && !counted) {
            const { promise, resolve } = Promise.withResolvers();
            counted = () => resolve(undefined);
            deferredArrival(promise);
          } else if (!counts && counted) {
            counted();
            counted = null;
          }
        }
        function setArrival(alloc: Allocation, stage: "loading" | "drawing" | null) {
          if (alloc.arrival === stage) return;
          alloc.arrival = stage;
          if (active === alloc) arrive();
        }
        function moveOn(
          alloc: Allocation,
          from: "loading" | "drawing",
          to: "drawing" | null,
        ) {
          if (alloc.arrival !== from) return;
          setArrival(alloc, to);
        }
        async function readVisibility(
          alloc: Allocation,
          port: MessagePort,
          id: number,
        ) {
          try {
            const outer = await readSampleVisibility();
            if (active !== alloc || activePort(alloc) !== port) return;
            const within = outer ? outer.visible && outer : layoutWindow();
            const view = admitted() && within && frameView(frame, within);
            port.postMessage({
              type: "visibility-reading",
              detail: { id, visible: Boolean(view), ...view },
            });
          } catch (error) {
            if (active !== alloc || activePort(alloc) !== port) return;
            port.postMessage({
              type: "visibility-reading",
              detail: {
                id,
                error: exceptionRecord(error),
              },
            });
            reportError(error);
          }
        }
        function disconnect(alloc: Allocation, reason: unknown) {
          moveOn(alloc, "drawing", null);
          const previousDoc = alloc.doc;
          alloc.doc = { kind: "none" };
          lost = reason;
          if (previousDoc.kind !== "none") previousDoc.port.close();
          if (previousDoc.kind === "ready") {
            for (const { reject } of previousDoc.pending.values()) reject(reason);
            previousDoc.pending.clear();
          }
        }
        // Public readiness includes failure retirement. Reset coalesces with an
        // allocation's own operation, so a reported failure already permits a fresh one.
        // A reload's upgrade, a post-ready failure, or a departure's wait is not an
        // operation: Reset then allocates afresh.
        function begin(work: Promise<SampleReady>) {
          operation = work;
          host.ready = work;
          const settled = () => {
            if (operation === work) operation = null;
          };
          work.then(settled, settled);
          return work;
        }
        async function settle<T>(alloc: Allocation, work: PromiseLike<T>) {
          try {
            return await work;
          } catch (error) {
            // Reset and destroy cancel and retire their own allocations.
            if (!alloc.cancelled && !isDestroyed()) {
              recordFailure(error, {}, alloc);
              await retire(alloc, "failure", error);
            }
            throw error;
          }
        }
        function interfaceReady(alloc: Allocation) {
          const completion: PromiseWithResolvers<SampleReady> = Promise.withResolvers();
          alloc.pendingInterface = completion;
          return completion.promise;
        }
        // A departed or replaced document's successor upgrades into the readiness
        // already pending, so a departure and the reload after it share one `ready`.
        function awaitNext(alloc: Allocation) {
          if (alloc.pendingInterface) return;
          host.ready = settle(alloc, interfaceReady(alloc));
          // Owners read its outcome from `ready`; a host nobody awaits drops it, as an
          // operation's does.
          host.ready.catch(() => {});
        }
        function failure(alloc: Allocation, error: unknown) {
          if (alloc.pendingInterface) {
            const completion = alloc.pendingInterface;
            alloc.pendingInterface = null;
            completion.reject(error);
          } else {
            // A post-ready failure is not a reset operation, so a concurrent `reset()`
            // allocates afresh rather than coalescing onto the failing promise.
            host.ready = settle(alloc, Promise.reject(error));
            host.ready.catch(() => {});
            notify("loading", undefined);
          }
        }
        function connect(event: MessageEvent<unknown>) {
          const alloc = active;
          const data = event.data;
          if (
            !alloc?.url ||
            event.source !== frame.contentWindow ||
            !connectionMessage(data) ||
            data.sample !== new URL(alloc.url).pathname ||
            data.nonce === activeNonce(alloc)
          )
            return;
          const nonce = data.nonce;
          const pair = new MessageChannel();
          const port = pair.port1;
          // Publish this private document endpoint at the existing diagnostic seam.
          const entry: HTMLScriptElement | null = document.querySelector(
            "script[data-lf-entry]",
          );
          if (!entry) throw new Error("A sample host needs the Leaf bootstrap entry");
          entry.lfDocumentPort = port;
          alloc.candidates.add(port);
          port.onmessage = ({ data }: MessageEvent<ChildMessage>) => {
            if (data.type === "connected") {
              if (
                active !== alloc ||
                !alloc.candidates.has(port) ||
                data.nonce !== nonce
              )
                return;
              alloc.candidates.delete(port);
              for (const candidate of alloc.candidates) candidate.close();
              alloc.candidates.clear();
              const reloading = alloc.hasConnected;
              disconnect(alloc, departure("sample document replaced"));
              alloc.doc = { kind: "connected", port, nonce };
              alloc.hasConnected = true;
              record("connected", { reloading }, alloc);
              if (alloc.arrival !== "loading") setArrival(alloc, "drawing");
              if (reloading) {
                theirs = false;
                awaitNext(alloc);
                notify("loading", undefined);
              }
              visibility();
              return;
            }
            // Messages from a superseded allocation or departed realm cannot settle the next realm's calls.
            if (active !== alloc || activePort(alloc) !== port) return;
            if (data.type === "departed") {
              record("departed", {}, alloc);
              disconnect(alloc, departure("sample document navigated"));
              setArrival(alloc, null);
              // Reset need not wait for a document that may never come.
              operation = null;
              awaitNext(alloc);
              notify("departed", undefined);
              return;
            }
            if (data.type === "visibility-read") {
              void readVisibility(alloc, port, data.detail.id);
              return;
            }
            if (data.type === undefined) {
              if (alloc.doc.kind !== "ready") return;
              const completion = alloc.doc.pending.get(data.id);
              if (!completion) return;
              const { resolve, reject } = completion;
              alloc.doc.pending.delete(data.id);
              if (data.error)
                reject(
                  Object.assign(
                    new Error(data.error.message),
                    { stack: undefined },
                    data.error,
                  ),
                );
              else resolve(data.result);
            } else if (data.type === "ready") {
              if (alloc.doc.kind !== "connected") return;
              alloc.doc = {
                kind: "ready",
                port: alloc.doc.port,
                nonce: alloc.doc.nonce,
                pending: new Map(),
                askedNear: false,
              };
              record("upgraded", {}, alloc);
              const completion = alloc.pendingInterface;
              alloc.pendingInterface = null;
              completion?.resolve(data.detail);
              // Fit the first height in the same task that completes the showing waiting on
              // readiness. A window gives its block height when it answers `setWindow`.
              if (data.detail.block) resize(data.detail.height, { immediate: true });
              visibility();
              nearWork();
            } else if (data.type === "error") {
              failure(
                alloc,
                Object.assign(
                  new Error(data.detail.message),
                  { stack: undefined },
                  data.detail,
                ),
              );
            } else if (data.type === "return")
              frame.dispatchEvent(new Event("lf-sample-return"));
            else if (data.type === "step")
              frame.dispatchEvent(
                new CustomEvent("lf-sample-step", {
                  bubbles: true,
                  composed: true,
                  detail: data.detail,
                }),
              );
            else if (data.type === "input") {
              const { type } = data.detail;
              inputInFrame(frame, type);
              if (type === "click" || type === "keydown" || type === "input") claim();
              notify("input", data.detail);
            } else if (data.type === "height") resize(data.detail.height);
            else if (data.type === "current-location")
              notify("current-location", data.detail);
            else if (data.type === "arrived") moveOn(alloc, "drawing", null);
          };
          frame.contentWindow?.postMessage(
            {
              sample: data.sample,
              nonce,
              settings: { window: asWindow, dress: dressFor(frame) ?? undefined },
            },
            "*",
            [pair.port2],
          );
        }
        window.addEventListener("message", connect);
        const loaded = () => {
          if (!active?.url || !frame.hasAttribute("src")) return;
          record("loaded");
          moveOn(active, "loading", "drawing");
        };
        frame.addEventListener("load", loaded);
        const room = watchRoom(visibility);
        document.addEventListener("visibilitychange", visibility);
        const seen = watchFrame(frame, visibility);
        const size = sizeObserver(visibility);
        size.observe(frame);
        const nativeTransition = () => nextRender(visibility);
        document.addEventListener("beforetoggle", nativeTransition, true);
        const unwatch = onFrameVisibility(visibility);
        const undress = registerSampleDress(frame, (dress) =>
          activePort()?.postMessage({ type: "dress", detail: dress }),
        );
        // Destroying stops this watch, which disconnects it as it stops.
        const lifetime = watchOwner(frame, {
          disconnect: () => destroyed || void host.destroy(),
        });

        // What a pending call rejects with: the failure that retires the allocation, or
        // else the owner's cancellation.
        function retire(
          alloc: Allocation,
          reason: string,
          cause: unknown = new DOMException("sample replaced", "AbortError"),
        ) {
          if (alloc.retired || !alloc.url) return;
          alloc.retired = true;
          const retiringDocument = activeNonce(alloc);
          const previousUrl = alloc.url;
          setArrival(alloc, null);
          disconnect(alloc, cause);
          for (const port of alloc.candidates) port.close();
          alloc.candidates.clear();
          const completion = alloc.pendingInterface;
          alloc.pendingInterface = null;
          completion?.reject(cause);
          if (alloc.navigated && (!mounted.has(frame) || mounted.get(frame) === call)) {
            const parent = frame.parentNode;
            const next = frame.nextSibling;
            frame.remove();
            frame.removeAttribute("src");
            if (parent) move(parent, frame, next);
          }
          record("retired", { reason, document: retiringDocument }, alloc);
          const release = request(new URL("api/release", previousUrl), {}).catch(
            (error) => {
              recordFailure(
                error,
                { operation: "release", document: retiringDocument },
                alloc,
              );
              throw error;
            },
          );
          trackRelease(release);
          return release;
        }
        async function replace() {
          const previous = active;
          const alloc: Allocation = {
            id: ++nextAllocation,
            url: null,
            page: null,
            hasConnected: false,
            candidates: new Set(),
            doc: { kind: "none" },
            pendingInterface: null,
            arrival: "loading",
            navigated: false,
            retired: false,
            cancelled: false,
          };
          active = alloc;
          arrive();
          if (previous) {
            previous.cancelled = true;
            try {
              await retire(previous, "reset");
            } catch (error) {
              moveOn(alloc, "loading", null);
              throw error;
            }
          }
          record("queued", {}, alloc);
          const loading = loadWithinLimit(async (release) => {
            if (isDestroyed()) throw new DOMException("sample destroyed", "AbortError");
            record("allocating", {}, alloc);
            const { url, page } = await request<ServedSampleAnswer>(
              config.pageUrl("api/samples"),
              { template, source, message },
              revision ? { "Leaf-View-Revision": String(revision) } : {},
            );
            alloc.url = new URL(url, location.href).href;
            alloc.page = page;
            record("allocated", {}, alloc);
            try {
              if (isDestroyed()) {
                await retire(alloc, "destroyed");
                throw new DOMException("sample destroyed", "AbortError");
              }
              // The opaque frame cannot expose its document or order cross-process
              // bootstrap messages against load. Admit the server's document contract
              // before native navigation; later authored destinations remain native.
              const admission = await runHttpPromise(
                executeHttp(
                  alloc.url,
                  {
                    method: "HEAD",
                    credentials: "omit",
                    signal: lifetimeController.signal,
                  },
                  (response) =>
                    Effect.sync(() => ({
                      ok: response.ok,
                      status: response.status,
                      leafDocument: response.headers.get("Leaf-Document"),
                    })),
                ),
              );
              record(
                "admission",
                {
                  status: admission.status,
                  leafDocument: admission.leafDocument,
                },
                alloc,
              );
              if (!admission.ok || admission.leafDocument === null)
                throw new Error("The sample document did not start Leaf");
              if (isDestroyed()) {
                await retire(alloc, "destroyed");
                throw new DOMException("sample destroyed", "AbortError");
              }
              const upgraded = interfaceReady(alloc);
              // A loaded module graph frees its slot even while Leaf upgrade waits on
              // widget preparation. Native load needs no access to the opaque child document.
              frame.addEventListener("load", release, { once: true });
              record("loading", {}, alloc);
              alloc.navigated = true;
              frame.src = alloc.url;
              return await upgraded;
            } finally {
              frame.removeEventListener("load", release);
            }
          }, lifetimeController.signal);
          // A document that upgrades before its frame's load event draws from then.
          loading.then(
            () => moveOn(alloc, "loading", "drawing"),
            () => moveOn(alloc, "loading", null),
          );
          return settle(alloc, loading);
        }
        function reset() {
          if (destroyed)
            return Promise.reject(new Error("the sample host has been destroyed"));
          theirs = true;
          return operation ?? begin(replace());
        }
        function call<K extends SampleMethod>(
          method: K,
          detail: SampleCommands[K]["detail"],
        ): Promise<SampleCommands[K]["result"]>;
        function call(
          method: SampleMethod,
          detail: SampleCommands[SampleMethod]["detail"],
        ): Promise<SampleResult> {
          const ready = host.ready;
          return ready.then(() => {
            const doc = active?.doc;
            if (ready !== host.ready || doc?.kind !== "ready") throw lost;
            const id = ++nextId;
            return new Promise((resolve, reject) => {
              doc.pending.set(id, { resolve, reject });
              doc.port.postMessage({ id, method, detail });
            });
          });
        }
        // A check that asks this page for all the work it holds until the reader comes near
        // (readings/presentation.js, `startNearWork`) asks each upgraded child document the same, once,
        // and counts the child as arriving until it has started that work. The check waits
        // for each document itself (render_checks.py, `start_near_work`).
        function nearWork() {
          const doc = active?.doc;
          if (!near.asked() || doc?.kind !== "ready" || doc.askedNear) return;
          doc.askedNear = true;
          deferredArrival(call("near-work", {}).catch(() => {}));
        }
        const near = onAllNear(() => {
          nearWork();
          arrive();
        });
        const host: SampleHost = {
          ready: replace(),
          reset,
          // Full view keeps the realm, log and native editor; only its allocation changes.
          // A frame that becomes a block again takes the height it last had as one, at once,
          // and then the height its document answers with.
          setWindow(value) {
            const returning = asWindow && !value;
            asWindow = value;
            arrive();
            if (returning && height !== undefined)
              resize(height, { immediate: true, asked: true });
            return call("window", { window: value }).then((reading) => {
              resize(reading.height, { asked: true });
              return reading;
            });
          },
          on(type, callback) {
            const callbacks = listeners[type];
            callbacks.add(callback);
            return () => {
              callbacks.delete(callback);
            };
          },
          restoreCurrentLocation: () => call("restore-current-location", {}),
          showThread(id, { signal, ...options }) {
            if (signal.aborted) return Promise.resolve(false);
            const cancel = () => activePort()?.postMessage({ type: "cancel-view" });
            signal.addEventListener("abort", cancel, { once: true });
            return call("thread", { id, ...options }).finally(() =>
              signal.removeEventListener("abort", cancel),
            );
          },
          destroy() {
            if (closing) return closing;
            destroyed = true;
            arrive();
            dropHeld?.();
            cancelRender(fitting);
            land();
            record("destroyed");
            lifetimeController.abort(
              new DOMException("sample destroyed", "AbortError"),
            );
            if (mounted.get(frame) === call) mounted.delete(frame);
            window.removeEventListener("message", connect);
            frame.removeEventListener("load", loaded);
            window.removeEventListener("pagehide", departing);
            signal?.removeEventListener("abort", onAbort);
            room();
            document.removeEventListener("visibilitychange", visibility);
            seen.stop();
            size.disconnect();
            document.removeEventListener("beforetoggle", nativeTransition, true);
            lifetime();
            unwatch();
            undress();
            near.stop();
            const priorReleases = [...releasing].map((release) =>
              release.catch(() => {}),
            );
            closing = Promise.all([
              active ? retire(active, "destroyed") : undefined,
              operation?.catch(() => {}),
              ...priorReleases,
            ]);
            return closing;
          },
        };
        const departing = (event: PageTransitionEvent) => {
          if (!event.persisted) void host.destroy();
        };
        const onAbort = () => {
          void host.destroy().catch(() => {});
        };
        window.addEventListener("pagehide", departing);
        mounted.set(frame, call);
        begin(host.ready).then(land, land);
        signal?.addEventListener("abort", onAbort, { once: true });
        return host;
      }

      return { mountSample };
    }),
  );
}

const sampleByEntry = new WeakMap<DocumentEntry, Effect.Effect<SampleRuntimeService>>();

/** Provide `SampleRuntime` under `entry`'s root on first lazy sample mount. */
export function ensureSampleRuntime(
  entry: DocumentEntry | null | undefined,
): SampleRuntimeService {
  if (!entry) throw new Error("Cannot mount sample on a closed document");
  let cached = sampleByEntry.get(entry);
  if (!cached) {
    cached = Effect.runSync(
      Effect.cached(
        Layer.buildWithMemoMap(SampleRuntime.layer, entry.memoMap, entry.scope).pipe(
          Effect.provide(
            entry.context as Context.Context<
              | AtomRegistry.AtomRegistry
              | DocumentConfig
              | HttpClient.HttpClient
              | InteractionLog
              | LayerClient
              | Scheduler.Scheduler
              | Traffic
            >,
          ),
          Effect.map((ctx) => Context.get(ctx, SampleRuntime)),
        ),
      ),
    );
    sampleByEntry.set(entry, cached);
  }
  const exit = runInDocumentEntry(entry, cached);
  if (!exit || Exit.isFailure(exit))
    throw new Error("Cannot mount sample on a closed document");
  return exit.value;
}
