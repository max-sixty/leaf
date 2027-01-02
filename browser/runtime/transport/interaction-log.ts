/* One diagnostic record of this tab's browser input. The page event log remains the
   authority for decisions; this stream explains the gestures that led to them.
   Every observation is bounded; oversized content records an omission. Rows carry
   the document's monotonic clock and visibility. A tab id names
   one document lifetime, so only rows of one tab share a browser clock. */
import {
  Context,
  Effect,
  FetchHttpClient,
  FiberHandle,
  HttpClient,
  type HttpClientError,
  HttpClientRequest,
  HttpClientResponse,
  Layer,
  Schedule,
  Semaphore,
} from "/vendor/effect-ui.js";
import { unhandledRunner } from "../base/effect-runtime.js";
import { nextRender } from "../lib/frame-pass.js";
import { TEXT_BOX } from "../dom/control-selectors.js";
import { deepFocus } from "../dom/focus-targets.js";
import { COMMAND_INVOKED } from "../dom/keyboard/key-scopes.js";
import { heldSecret } from "../dom/user-inputs.js";
import { sendToHost } from "../base/sample-port.js";
import { DocumentConfig } from "../state/context.js";
import { servedRevision } from "../state/document-identity.js";
import { builtIn, isNativeLayer } from "../shared/shadow-tree.js";
import { objectIds, tabId } from "../base/ids.js";
import { leafHttp } from "./leaf-http.js";

type Interaction = { type: string; [field: string]: unknown };
type QueuedInteraction = {
  body: string;
  bytes: number;
  repetitive: boolean;
  sequence: number;
};
export type InteractionLogService = Readonly<{
  record: (type: string, detail?: Record<string, unknown>) => void;
  /** Runs `record` of what a reader holds as the page is left, in time for the last
   *  batch the log sends. A reader's own `pagehide` listener runs after the log's, since
   *  Chromium calls a window's in the order they were added, capturing or not. */
  onLeave: (record: () => void) => () => unknown;
  /** Sends what has been recorded so far, for a reader of the trace that needs it there. */
  flush: Effect.Effect<void, HttpClientError.HttpClientError>;
}>;

// Bound the tab's diagnostic backlog during an outage. Repeated observations
// yield first; the remaining sequence gaps make any loss visible to a reader.
const MAX_PENDING_ENTRIES = 512;
// Over 400 ms, since the log starts this timer as a finger lands, and Safari on an
// iPhone holds the tap's click until any shorter one has run (browser/browser-support.md,
// "A tap's click held or dropped on an iPhone").
const FLUSH_MS = 500;
const repetitive = new Set([
  // Timings of deferred imports and heartbeat requests are observations too;
  // their arrival must never evict the user's input from a congested backlog.
  "resource",
  "pointermove",
  "pointerover",
  "pointerout",
  "pointerenter",
  "pointerleave",
  "wheel",
  "scroll",
  "selectionchange",
  "drag",
  "dragover",
  "touchmove",
  "compositionupdate",
]);

const encoder = new window.TextEncoder();
const nodeIdentity = objectIds();
const HOUSEKEEPING_PATHS = new Set(["/api/stream", "/api/reader"]);

const timestamp = () => new Date().toISOString();
const pagePathFor = (root: string, pathname: string) =>
  pathname === root || pathname === `${root}/`
    ? "/"
    : pathname.startsWith(`${root}/`)
      ? pathname.slice(root.length)
      : pathname;

function locator(node: Element) {
  const own = builtIn(node, "id");
  const id = own ? `#${own}` : "";
  const name = node.getAttribute("name");
  const named = name ? `[name=${JSON.stringify(name)}]` : "";
  return `${node.localName}${id}${named}`;
}

function targetValue(target: EventTarget | undefined) {
  if (target instanceof window.HTMLInputElement) {
    if (target.type === "checkbox" || target.type === "radio")
      return { checked: target.checked, value: target.value };
    return { value: target.value };
  }
  if (
    target instanceof Element &&
    "value" in target &&
    target.matches(`${TEXT_BOX}, select`)
  )
    return { value: target.value };
  if (target instanceof HTMLElement && target.isContentEditable)
    return { value: target.textContent };
  return {};
}

function describe(
  root: string,
  event: Event & Partial<Pick<TouchEvent, "changedTouches">>,
) {
  const path = event.composedPath();
  const elements = path.filter((node) => node instanceof Element).slice(0, 8);
  const entry: Interaction = {
    type: event.type,
    target: elements.map(locator),
    nodes: elements.map(nodeIdentity),
    trusted: event.isTrusted,
  };
  const target = path[0];
  const control = path.find(
    (node): node is Element =>
      node instanceof Element &&
      node.matches(`button, a, summary, input, select, ${TEXT_BOX}, [role=button]`),
  );
  if (control) {
    entry.control = locator(control);
    entry.controlNode = nodeIdentity(control);
    // leaf.page's Worker starts the visitor's container when a text box gets focus
    // (`startsTyping`), since what they type there is about to be a write.
    if (control.matches(TEXT_BOX)) entry.textBox = true;
  }
  const labelTarget = control ?? target;
  if (labelTarget instanceof Element) {
    const label =
      labelTarget.getAttribute("aria-label") || labelTarget.getAttribute("title");
    if (label) entry.label = label;
    else if (control) entry.label = control.textContent.trim().slice(0, 200);
  }
  if (event instanceof window.KeyboardEvent) {
    entry.key = event.key;
    entry.code = event.code;
    entry.repeat = event.repeat;
    entry.modifiers = ["Alt", "Control", "Meta", "Shift"].filter((name) =>
      event.getModifierState(name),
    );
  } else if (event instanceof window.PointerEvent) {
    entry.pointer = {
      id: event.pointerId,
      type: event.pointerType,
      button: event.button,
      buttons: event.buttons,
      x: event.clientX,
      y: event.clientY,
    };
  } else if (event instanceof window.WheelEvent) {
    entry.delta = [event.deltaX, event.deltaY, event.deltaMode];
  } else if (event instanceof window.MouseEvent) {
    entry.pointer = {
      button: event.button,
      x: event.clientX,
      y: event.clientY,
    };
  }
  if (event instanceof window.InputEvent) {
    entry.inputType = event.inputType;
    entry.data = event.data;
  }
  if (event instanceof window.CompositionEvent) entry.data = event.data;
  if (event instanceof window.ClipboardEvent)
    entry.clipboard = event.clipboardData?.getData("text/plain") ?? "";
  // Desktop Firefox without a touch screen, and Safari on a Mac, expose no
  // TouchEvent interface, so a touch event is recognized by what it carries.
  if (event.changedTouches)
    entry.touches = [...event.changedTouches].map((touch) => ({
      id: touch.identifier,
      x: touch.clientX,
      y: touch.clientY,
    }));
  if (event instanceof window.DragEvent && event.dataTransfer?.files.length)
    entry.files = [...event.dataTransfer.files].map((file) => ({
      name: file.name,
      size: file.size,
      type: file.type,
    }));
  if (["beforeinput", "input", "change"].includes(event.type))
    Object.assign(entry, targetValue(target));
  if (event.type === "selectionchange") {
    const selection = document.getSelection();
    entry.selection = selection?.toString() ?? "";
  }
  if (["hashchange", "popstate", "pageshow", "pagehide"].includes(event.type))
    entry.location = `${pagePathFor(root, location.pathname)}${location.hash}`;
  if (event.type === "resize") entry.viewport = [window.innerWidth, window.innerHeight];
  if (event.type === "visibilitychange") entry.visibility = document.visibilityState;
  if (["beforetoggle", "toggle"].includes(event.type) && target instanceof Element)
    entry.open = ("open" in target && target.open === true) || isNativeLayer(target);
  if (event.type === "fullscreenchange")
    entry.fullscreen = document.fullscreenElement
      ? {
          target: locator(document.fullscreenElement),
          node: nodeIdentity(document.fullscreenElement),
        }
      : null;
  // A secret field's characters stay out, even of a full trace, and stay
  // out after a show-password toggle makes it a text field. Capture at the document
  // sees a field in a closed shadow root only as its host, so its keys are recorded.
  // Firefox says at the document that a selection in a field changed.
  if (heldSecret(target) || heldSecret(deepFocus()))
    for (const field of ["key", "code", "data", "clipboard", "value", "selection"])
      delete entry[field];
  return entry;
}

const nowhere: InteractionLogService = {
  record: () => {},
  onLeave: () => () => {},
  flush: Effect.void,
};

export class InteractionLog extends Context.Service<
  InteractionLog,
  InteractionLogService
>()("leaf/InteractionLog") {
  static readonly layer = Layer.effect(
    InteractionLog,
    Effect.gen(function* () {
      const config = yield* DocumentConfig;
      const http = leafHttp(yield* HttpClient.HttpClient);
      // A document with no declared root has no server to record to (an interactive
      // export, or a file opened on its own), and a read-only local snapshot server
      // discards interaction batches (`server/serving/assets.ts`).
      if (config.pageRoot === null || !config.interactionLog) return nowhere;

      const url = new URL("api/interaction", config.pageRoot).href;
      const root = new URL(config.pageRoot).pathname.replace(/\/$/, "");
      const queue: QueuedInteraction[] = [];
      const leaving = new Set<() => void>();
      let nextSequence = 0;
      let inFlightCount = 0;

      const runFlush = yield* FiberHandle.makeRuntime<never, never, void>().pipe(
        Effect.map(unhandledRunner),
      );
      const runKeepalive = yield* FiberHandle.makeRuntime<never, never, void>().pipe(
        Effect.map(unhandledRunner),
      );

      function append(row: QueuedInteraction) {
        if (queue.length >= MAX_PENDING_ENTRIES) {
          let evict = queue.findIndex(
            (entry, index) => index >= inFlightCount && entry.repetitive,
          );
          if (evict < 0) {
            if (row.repetitive) return;
            evict = inFlightCount;
            if (evict >= queue.length) return;
          }
          queue.splice(evict, 1);
        }
        queue.push(row);
      }

      function batch(start: number, maxBytes: number) {
        const prefix = `{"tab":${JSON.stringify(tabId)},"entries":[`;
        let bytes = encoder.encode(prefix).length + 2;
        let count = 0;
        for (const row of queue.slice(start, start + 100)) {
          const size = row.bytes + (count ? 1 : 0);
          if (count && bytes + size > maxBytes) break;
          bytes += size;
          count++;
        }
        return {
          count,
          body: `${prefix}${queue
            .slice(start, start + count)
            .map((row) => row.body)
            .join(",")}]}`,
        };
      }

      // Beacon always includes credentials; explicit fetch semantics also work from
      // an opaque sample, whose capability URL is its authority rather than cookies.
      const post = (body: string, keepalive: boolean) =>
        Effect.scoped(
          http
            .execute(
              HttpClientRequest.post(url).pipe(
                HttpClientRequest.bodyText(body, "application/json"),
              ),
            )
            .pipe(
              Effect.provideService(FetchHttpClient.RequestInit, {
                credentials: "same-origin",
                keepalive,
              }),
            ),
        );

      // One batch at a time, since the queue drops the rows a batch held by their count.
      const turnToSend = Semaphore.makeUnsafe(1);
      const flushOnce = () =>
        Effect.suspend(() => {
          const { count, body } = batch(0, 100_000);
          if (!count) return Effect.void;
          inFlightCount = count;
          return Effect.gen(function* () {
            // Tied to the document: if the page leaves first, the closeout sends the
            // oldest of these entries again, and the 64 KiB a page may keep in flight
            // past leaving stays free for the user's gestures (`postEvent`,
            // server-client.js).
            const response = yield* post(body, false);
            if (response.status >= 400 && response.status < 500) {
              // A rejected batch cannot become valid by retrying. Its sequence gap is
              // visible in later batches, and the console carries the immediate fault
              // directly rather than via `Effect.logError`, which feeds `Faults` and
              // posts a page error event (`base/effect-runtime.ts`).
              // @effect-diagnostics-next-line globalConsoleInEffect:off
              console.error(
                `Leaf interaction log rejected ${count} records: ${response.status}`,
              );
              queue.splice(0, count);
              // This sample's server no longer holds it.
              if (response.status === 404) sendToHost({ type: "gone" });
              return;
            }
            yield* HttpClientResponse.filterStatusOk(response);
            queue.splice(0, count);
          }).pipe(
            Effect.ensuring(
              Effect.sync(() => {
                inFlightCount = 0;
              }),
            ),
          );
        }).pipe(turnToSend.withPermits(1));

      function schedule() {
        if (!queue.length) return;
        runFlush(
          Effect.gen(function* () {
            while (queue.length > 0) {
              yield* Effect.sleep(FLUSH_MS);
              if (!queue.length) break;
              yield* flushOnce().pipe(
                Effect.retry(Schedule.spaced(2000)),
                Effect.ignore,
              );
            }
          }),
          { onlyIfMissing: true },
        );
      }

      function enqueue(entry: Interaction) {
        const common = {
          observed_at: timestamp(),
          monotonic_ms: performance.now(),
          visibility: document.visibilityState,
          sequence: ++nextSequence,
        };
        let body = JSON.stringify({ ...entry, ...common });
        let bytes = encoder.encode(body).length;
        // Keep large drafts in their editor and semantic log. This diagnostic records
        // their omission, using the original observation's identity and clocks.
        if (bytes > 40_000) {
          body = JSON.stringify({
            ...common,
            type: "interaction_omitted",
            originalType: entry.type,
            bytes,
            reason: "record_exceeds_limit",
          });
          bytes = encoder.encode(body).length;
        }
        append({
          body,
          bytes,
          repetitive: repetitive.has(entry.type),
          sequence: common.sequence,
        });
        schedule();
      }

      const record = (type: string, detail: Record<string, unknown> = {}) => {
        enqueue({ type, ...detail });
      };

      const onCapture = (event: Event) => enqueue(describe(root, event));
      // The offset is read after the event, as `hearScrollsIn` (dom/arrivals.ts) reads one.
      const onScroll = (event: Event) => {
        const entry = describe(root, event);
        const [target] = event.composedPath();
        const box = target === document ? document.scrollingElement : target;
        nextRender(() => {
          if (box instanceof Element) entry.scroll = [box.scrollLeft, box.scrollTop];
          enqueue(entry);
        });
      };
      const onCommandInvoked = (event: CustomEvent<Record<string, unknown>>) =>
        enqueue({ ...event.detail, type: "command" });
      const onPageHide = () => {
        for (const held of leaving) held();
        // Keep the in-flight entries in the queue until their fetch is acknowledged.
        // A closeout may duplicate a batch, identified by tab and sequence. It is
        // one batch of up to 32,000 bytes, or a single record of up to 40,000, so a
        // gesture the page sends after it, as a playground does on Firefox's pagehide,
        // still fits in the 64 KiB a page may keep in flight past leaving. Entries past
        // that batch leave with the page.
        if (queue.length)
          runKeepalive(post(batch(0, 32_000).body, true).pipe(Effect.ignore), {
            onlyIfMissing: true,
          });
      };

      // The page's server keeps the structural fields of what follows, and the words
      // only where the user set `full_trace` (server/records/observations.ts,
      // `keptInteractionEntries`).
      const signal = yield* Effect.abortSignal;
      for (const type of [
        "pointerdown",
        "pointerup",
        "pointermove",
        "pointerover",
        "pointerout",
        "pointerenter",
        "pointerleave",
        "pointercancel",
        "click",
        "auxclick",
        "dblclick",
        "contextmenu",
        "wheel",
        "keydown",
        "keyup",
        "beforeinput",
        "input",
        "compositionstart",
        "compositionupdate",
        "compositionend",
        "change",
        "copy",
        "cut",
        "paste",
        "submit",
        "reset",
        "invalid",
        "focusin",
        "focusout",
        "selectionchange",
        "visibilitychange",
        "dragstart",
        "drag",
        "dragend",
        "dragenter",
        "dragover",
        "dragleave",
        "drop",
        "touchstart",
        "touchmove",
        "touchend",
        "touchcancel",
        "beforetoggle",
        "toggle",
        "cancel",
        "close",
      ] as const)
        document.addEventListener(type, onCapture, { capture: true, signal });
      document.addEventListener("scroll", onScroll, { capture: true, signal });
      for (const type of [
        "pageshow",
        "pagehide",
        "hashchange",
        "popstate",
        "resize",
        "online",
        "offline",
        "fullscreenchange",
      ] as const)
        window.addEventListener(type, onCapture, { capture: true, signal });
      document.addEventListener(COMMAND_INVOKED, onCommandInvoked, { signal });
      window.addEventListener("pagehide", onPageHide, { capture: true, signal });

      const observer = new window.PerformanceObserver((list) => {
        for (const resource of list.getEntries()) {
          if (!(resource instanceof PerformanceResourceTiming)) continue;
          if (resource.name.startsWith(url)) continue;
          const resourceUrl = new URL(resource.name);
          // The freshness stream and view heartbeats are transport housekeeping; failures
          // are explained by the server diagnostic. Logging each request would turn
          // quiet clocks into a diagnostic feedback loop.
          if (HOUSEKEEPING_PATHS.has(pagePathFor(root, resourceUrl.pathname))) continue;
          enqueue({
            type: "resource",
            path: pagePathFor(root, resourceUrl.pathname),
            initiator: resource.initiatorType,
            durationMs: resource.duration,
            // WebKit has no responseStatus.
            responseStatus: resource.responseStatus ?? null,
            transferSize: resource.transferSize,
          });
        }
      });
      observer.observe({ type: "resource", buffered: true });

      yield* Effect.addFinalizer(() => Effect.sync(() => observer.disconnect()));

      enqueue({
        type: "tab_start",
        location: `${pagePathFor(root, location.pathname)}${location.hash}`,
        // What this document runs, which its resource paths name only as one identity:
        // a later revision or another runtime is why a tab reloaded.
        revision: servedRevision,
        runtime: config.delivery.runtime ?? null,
        viewport: [window.innerWidth, window.innerHeight],
        userAgent: navigator.userAgent,
      });

      return {
        record,
        onLeave: (held) => {
          leaving.add(held);
          return () => leaving.delete(held);
        },
        flush: Effect.suspend(() => {
          const last = nextSequence;
          return Effect.whileLoop({
            while: () => queue.some(({ sequence }) => sequence <= last),
            body: flushOnce,
            step: () => {},
          });
        }),
      };
    }),
  );
}
