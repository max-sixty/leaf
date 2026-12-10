/* One diagnostic record of this tab's browser input. The page event log remains the
   authority for decisions; this stream explains the gestures that led to them.
   Every observation is bounded; oversized content records an omission. Rows carry
   the document's monotonic clock and visibility. A session names
   one document lifetime, so only rows in that session share a browser clock. */
import { Effect, Schedule, Schema } from "/vendor/effect-ui.js";
import { documentRuntime } from "../base/effect-runtime.js";
import { TEXT_BOX } from "../dom/control-selectors.js";
import { DELIVERY, PAGE_ROOT } from "../state/context.js";
import { servedRevision } from "../state/document-identity.js";
import { isNativeLayer } from "../lib/shadow-tree.js";
import { objectIds, randomId } from "../base/ids.js";

// A document with no declared root has no server to record to: an interactive export,
// or a file opened on its own.
const url = PAGE_ROOT !== null ? new URL("api/interaction", PAGE_ROOT).href : null;
const root = PAGE_ROOT !== null ? new URL(PAGE_ROOT).pathname.replace(/\/$/, "") : "";
const session = randomId();
type Interaction = { type: string; [field: string]: unknown };
type QueuedInteraction = { body: string; bytes: number; repetitive: boolean };
const queue: QueuedInteraction[] = [];
// Bound the tab's diagnostic backlog during an outage. Repeated observations
// yield first; the remaining sequence gaps make any loss visible to a reader.
const MAX_PENDING_ENTRIES = 512;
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
class InteractionPostError extends Schema.TaggedError<
  InteractionPostError,
  { readonly brand: unique symbol }
>()("InteractionPostError", { status: Schema.Number }) {}

const encoder = new window.TextEncoder();
const nodeIdentity = objectIds();
let nextSequence = 0;
let inFlightCount = 0;
const flushHandle = documentRuntime.makeHandle("interaction log flush");

const timestamp = () => new Date().toISOString();
const pagePath = (pathname: string) =>
  pathname === root || pathname === `${root}/`
    ? "/"
    : pathname.startsWith(`${root}/`)
      ? pathname.slice(root.length)
      : pathname;

function locator(node: Element) {
  const id = node.id ? `#${node.id}` : "";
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

function describe(event: Event & Partial<Pick<TouchEvent, "changedTouches">>) {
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
  if (event.type === "scroll") {
    const scroller = target === document ? document.scrollingElement : target;
    if (scroller instanceof Element)
      entry.scroll = [scroller.scrollLeft, scroller.scrollTop];
  }
  if (event.type === "selectionchange") {
    const selection = document.getSelection();
    entry.selection = selection?.toString() ?? "";
  }
  if (["hashchange", "popstate", "pageshow", "pagehide"].includes(event.type))
    entry.location = `${pagePath(location.pathname)}${location.hash}`;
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
  // A password field's characters stay out, whatever else the trace keeps, and stay
  // out after a show-password toggle makes it a text field. Capture at the document
  // sees a field in a closed shadow root only as its host, so its keys are recorded.
  if (target instanceof window.HTMLInputElement && target.type === "password")
    secretFields.add(target);
  if (target instanceof window.HTMLInputElement && secretFields.has(target))
    for (const field of ["key", "code", "data", "clipboard", "value", "selection"])
      delete entry[field];
  return entry;
}

/** Fields seen as password fields, whatever their type now. */
const secretFields = new WeakSet();

function schedule() {
  if (url === null || !queue.length) return;
  flushHandle.run(
    Effect.gen(function* () {
      while (queue.length > 0) {
        yield* Effect.sleep(250);
        if (!queue.length) break;
        yield* flushOnce(url).pipe(Effect.retry(Schedule.spaced(2000)), Effect.ignore);
      }
    }),
    { onlyIfMissing: true },
  );
}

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

function enqueue(entry: Interaction) {
  if (url === null) return;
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
  append({ body, bytes, repetitive: repetitive.has(entry.type) });
  schedule();
}

function batch(start: number, maxBytes: number) {
  const prefix = `{"session":${JSON.stringify(session)},"entries":[`;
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

function post(
  body: string,
  destination: string,
  keepalive: boolean,
  signal?: AbortSignal,
) {
  // Beacon always includes credentials; explicit fetch semantics also work from
  // an opaque sample, whose capability URL is its authority rather than cookies.
  return fetch(destination, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body,
    credentials: "same-origin",
    keepalive,
    ...(signal ? { signal } : {}),
  });
}

const flushOnce = (destination: string): Effect.Effect<void, unknown> =>
  Effect.suspend(() => {
    const { count, body } = batch(0, 100_000);
    if (!count) return Effect.void;
    inFlightCount = count;
    return Effect.gen(function* () {
      // Tied to the document: if the page leaves first, the closeout sends the oldest
      // of these entries again, and the 64 KiB a page may keep in flight past leaving
      // stays free for the user's gestures (`postEvent`, layer-client.js).
      const response = yield* Effect.tryPromise((signal) =>
        post(body, destination, false, signal),
      );
      if (response.status >= 400 && response.status < 500) {
        // A rejected batch cannot become valid by retrying. Its sequence gap is
        // visible in later batches, and the console carries the immediate fault.
        console.error(
          `Leaf interaction log rejected ${count} records: ${response.status}`,
        );
        queue.splice(0, count);
        return;
      }
      if (!response.ok)
        return yield* new InteractionPostError({ status: response.status });
      queue.splice(0, count);
    }).pipe(
      Effect.ensuring(
        Effect.sync(() => {
          inFlightCount = 0;
        }),
      ),
    );
  });

export function recordInteraction(type: string, detail: Record<string, unknown> = {}) {
  enqueue({ type, ...detail });
}

if (url !== null) {
  // Input values, selected text and keyboard input go in the page's trace, for
  // debugging (`interaction_log.py` records the choice).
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
    "scroll",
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
  ]) {
    document.addEventListener(type, (event) => enqueue(describe(event)), true);
  }
  for (const type of [
    "pageshow",
    "pagehide",
    "hashchange",
    "popstate",
    "resize",
    "online",
    "offline",
    "fullscreenchange",
  ]) {
    window.addEventListener(type, (event) => enqueue(describe(event)), true);
  }
  document.addEventListener("lf-command-invoked", (event) =>
    enqueue({ ...event.detail, type: "command" }),
  );
  const HOUSEKEEPING_PATHS = new Set(["/api/news", "/api/user-view", "/api/pages"]);
  const observer = new window.PerformanceObserver((list) => {
    for (const resource of list.getEntries()) {
      if (!(resource instanceof PerformanceResourceTiming)) continue;
      if (resource.name.startsWith(url)) continue;
      const resourceUrl = new URL(resource.name);
      // Freshness checks, neighbor-list updates, and view heartbeats are transport
      // housekeeping; failures are explained by the server diagnostic. Logging each
      // request would turn quiet clocks into a diagnostic feedback loop.
      if (HOUSEKEEPING_PATHS.has(pagePath(resourceUrl.pathname))) continue;
      enqueue({
        type: "resource",
        path: pagePath(resourceUrl.pathname),
        initiator: resource.initiatorType,
        durationMs: resource.duration,
        // WebKit has no responseStatus.
        responseStatus: resource.responseStatus ?? null,
        transferSize: resource.transferSize,
      });
    }
  });
  observer.observe({ type: "resource", buffered: true });
  enqueue({
    type: "session_start",
    location: `${pagePath(location.pathname)}${location.hash}`,
    // What this document runs, which its resource paths name only as one identity:
    // a later revision or another runtime is why a tab reloaded.
    revision: servedRevision,
    runtime: DELIVERY.runtime ?? null,
    viewport: [window.innerWidth, window.innerHeight],
    userAgent: navigator.userAgent,
  });
  window.addEventListener(
    "pagehide",
    () => {
      // Keep the in-flight entries in the queue until their fetch is acknowledged.
      // A closeout may duplicate a batch, identified by session and sequence. It is
      // one batch of up to 32,000 bytes, or a single record of up to 40,000, so a
      // gesture the page sends after it, as a playground does on Firefox's pagehide,
      // still fits in the 64 KiB a page may keep in flight past leaving. Entries past
      // that batch leave with the page.
      if (queue.length) void post(batch(0, 32_000).body, url, true).catch(() => {});
    },
    true,
  );
}
