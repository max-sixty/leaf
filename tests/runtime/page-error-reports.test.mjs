/* One fault reaches the agent once, however many consumers carry it.

   A producer reports each failure it sees, even where owners share one exception; a
   consumer that carries a fault up reports it only where no producer did. A widget's
   failure reaches it as the `error` event the widget dispatches (lib/failure.js),
   named for the widget. */
import assert from "node:assert/strict";
import test from "node:test";
import { setImmediate } from "node:timers/promises";

const canonical = document.createElement("link");
canonical.rel = "canonical";
canonical.dataset.lfRuntime = "";
canonical.href = "https://leaf.test/";
document.head.append(canonical);
// The log's door answers every report; only what reaches the console is read here.
globalThis.fetch = async () => new Response(null, { status: 204 });
import { Cause, Effect, Layer } from "/vendor/effect-ui.js";
import { DocumentConfig, readDocumentConfig } from "/runtime/state/context.js";
import { documentRuntime } from "/runtime/base/effect-runtime.js";
import { getService, provideDocumentLayer } from "/runtime/base/document-context.js";
import { InteractionLog } from "/runtime/transport/interaction-log.js";
import { UserInputs } from "/runtime/dom/user-inputs.js";
import { ServerClient } from "/runtime/transport/server-client.js";
import { Notifications } from "/runtime/transport/notifications.js";
import { coreServicesLayer } from "/runtime/document-root.js";
const { reportFailure } = await import("/runtime/lib/failure.js");

let flushReports;
let serverClient;
test.beforeEach((t) => {
  t.after(provideDocumentLayer(document, coreServicesLayer));
  serverClient = getService(ServerClient);
  t.mock.timers.enable({ apis: ["setTimeout"] });
  // Node's mock misorders a timer set with no delay beside one with a delay, as a sent
  // report's bound is.
  const set = globalThis.setTimeout;
  globalThis.setTimeout = (act, ms = 0, ...args) => set(act, ms, ...args);
  flushReports = () => t.mock.timers.tick(0);
});

const reported = (run) => {
  const lines = [];
  const original = console.error;
  // What Leaf reports; the browser's own line for an error no listener cancelled is not.
  console.error = (line) => {
    const first = String(line).split("\n")[0];
    if (first.startsWith("leaf:")) lines.push(first);
  };
  try {
    run();
    flushReports();
  } finally {
    console.error = original;
  }
  return lines;
};

test("a carried fault its producer reported is not reported again", () => {
  const fault = new Error("paint broke");
  assert.deepEqual(
    reported(() => {
      serverClient.reportPageError(fault, "Presentation failed");
      serverClient.reportCarried(fault, "State presentation failed");
      serverClient.reportCarried(fault, "read failed");
    }),
    ["leaf: Presentation failed: paint broke"],
  );
});

test("a carried fault no producer saw is reported by its consumer", () => {
  const fault = new SyntaxError("Unexpected token");
  assert.deepEqual(
    reported(() => serverClient.reportCarried(fault, "read failed")),
    ["leaf: read failed: Unexpected token"],
  );
});

test("a fault Leaf names reaches ServerClient once, under that name, and no window listener", async () => {
  const painted = new Error("paint failed");
  const crashed = new Error("fiber crashed");
  const heard = [];
  const hear = (event) => heard.push(event);
  window.addEventListener("error", hear);
  const lines = [];
  const original = console.error;
  console.error = (line) => {
    const first = String(line).split("\n")[0];
    if (first.startsWith("leaf:")) lines.push(first);
  };
  try {
    // Leaf's code logs the fault it meets, twice here as two carriers of one would.
    const report = (effect) =>
      Effect.runSync(effect.pipe(Effect.provide(documentRuntime.layer)));
    report(Effect.logError("Presentation failed", Cause.die(painted)));
    report(Effect.logError("Presentation failed", Cause.die(painted)));
    report(Effect.ignoreCause(Effect.die(crashed), { log: "Unhandled" }));
    // The logger waits a task, and ServerClient takes each fault from the queue.
    while (lines.length < 2) {
      flushReports();
      await setImmediate();
    }
  } finally {
    console.error = original;
    window.removeEventListener("error", hear);
  }
  assert.deepEqual(lines, [
    "leaf: Presentation failed: paint failed",
    "leaf: runtime fiber failed: fiber crashed",
  ]);
  assert.deepEqual(heard, []);
});

test("a page's own errors reach the agent each as thrown, whatever cause they carry", () => {
  const event = (error) =>
    Object.assign(new Event("error"), { error, message: error.message });
  const first = new TypeError("first button broke", { cause: "chart: invalid JSON" });
  const second = new TypeError("second button broke", { cause: "chart: invalid JSON" });
  assert.deepEqual(
    reported(() => {
      window.dispatchEvent(event(first));
      window.dispatchEvent(event(second));
    }),
    ["leaf: TypeError: first button broke", "leaf: TypeError: second button broke"],
  );
});

test("a syntax error keeps the browser's source location when its stack has no frames", () => {
  const fault = new SyntaxError("Invalid or unexpected token");
  // Chromium supplies only the message in a parse error's stack. Its ErrorEvent
  // still carries the file, line and column that let an author find the bad code.
  fault.stack = "SyntaxError: Invalid or unexpected token";
  const event = Object.assign(new Event("error"), {
    error: fault,
    message: "Uncaught SyntaxError: Invalid or unexpected token",
    filename: "https://leaf.test/page/tuner.js",
    lineno: 63,
    colno: 17,
  });
  assert.deepEqual(
    reported(() => window.dispatchEvent(event)),
    ["leaf: https://leaf.test/page/tuner.js:63:17: Invalid or unexpected token"],
  );
});

test("owners sharing one exception each report it", () => {
  const fault = new Error("grammar failed to load");
  assert.deepEqual(
    reported(() => {
      serverClient.reportPageError(fault, "<lf-code first>");
      serverClient.reportPageError(fault, "<lf-code second>");
    }),
    [
      "leaf: <lf-code first>: grammar failed to load",
      "leaf: <lf-code second>: grammar failed to load",
    ],
  );
});

test("a primitive reason stands for itself by its text", () => {
  assert.deepEqual(
    reported(() => {
      serverClient.reportPageError("boom", "Presentation failed");
      serverClient.reportCarried("boom", "read failed");
    }),
    ["leaf: Presentation failed: boom"],
  );
});

test("a fault thrown again from one site reaches the log once, however its stack grows", async (t) => {
  const posted = [];
  const fetched = globalThis.fetch;
  globalThis.fetch = async (url, init) => {
    const body = String(init?.body ?? "");
    if (body.includes('"kind":"error"')) posted.push(JSON.parse(body).text);
    return new Response(null, { status: 204 });
  };
  t.after(() => (globalThis.fetch = fetched));
  // Firefox's stack carries the timer chain behind a repeating callback, one more
  // link each tick, under the same throw site.
  const tick = (links) =>
    Object.assign(new Error("tick broke"), {
      stack: [
        "paint@https://leaf.test/clock.js:4:9",
        ...Array.from(
          { length: links },
          () => "setTimeout handler*arm@https://leaf.test/clock.js:9:3",
        ),
      ].join("\n"),
    });
  const elsewhere = Object.assign(new Error("tick broke"), {
    stack: "draw@https://leaf.test/clock.js:12:5",
  });
  const original = console.error;
  console.error = () => {};
  t.after(() => (console.error = original));
  for (const links of [1, 2, 3])
    serverClient.reportPageError(tick(links), "Clock failed");
  serverClient.reportPageError(elsewhere, "Clock failed");
  for (let turn = 0; turn < 20 && posted.length < 2; turn++) {
    flushReports();
    await setImmediate();
  }
  assert.equal(posted.length, 2);
  assert.match(posted[0], /paint@/);
  assert.match(posted[1], /draw@/);
});

test("a fault that ends the page's startup reaches the log after the page's services close", async (t) => {
  const sent = [];
  const fetched = globalThis.fetch;
  globalThis.fetch = (url, init) => {
    if (String(init?.body ?? "").includes('"kind":"error"')) sent.push(init.signal);
    return new Promise(() => {});
  };
  t.after(() => (globalThis.fetch = fetched));
  const close = provideDocumentLayer(document, coreServicesLayer);
  serverClient = getService(ServerClient);
  await close();
  reported(() => serverClient.reportPageError(new Error("startup broke")));
  await setImmediate();
  assert.deepEqual(
    sent.map(({ aborted }) => aborted),
    [false],
  );
});

test("a widget's failure reaches the agent named for its widget, in the page or out of it", () => {
  const widget = (id) => Object.assign(document.createElement("lf-probe"), { id });
  const shown = widget("shown");
  document.body.append(shown);
  // A message body the panel holds while its thread is shut stands in no document.
  const cached = widget("cached");
  assert.deepEqual(
    reported(() => {
      reportFailure(shown, new Error("drew nothing"));
      reportFailure(cached, new Error("plot failed to load"));
    }),
    [
      'leaf: <lf-probe id="shown"> failed: drew nothing',
      'leaf: <lf-probe id="cached"> failed: plot failed to load',
    ],
  );
  shown.remove();
});

test("a failure with no Error gives every listener one and reports the reason as thrown", () => {
  const widget = Object.assign(document.createElement("lf-probe"), { id: "bare" });
  document.body.append(widget);
  const heard = [];
  const hear = (event) => heard.push(event.error);
  window.addEventListener("error", hear);
  try {
    assert.deepEqual(
      reported(() => reportFailure(widget, undefined)),
      ['leaf: <lf-probe id="bare"> failed: undefined'],
    );
  } finally {
    window.removeEventListener("error", hear);
    widget.remove();
  }
  assert.equal(heard.length, 1);
  assert.ok(heard[0] instanceof Error, "the event carries an Error");
  assert.equal(heard[0].stack, undefined, "no stack names a site the failure isn't at");
});

test("a departing document holds its faults until it stays, and drops them as it goes", (t) => {
  const root = document.documentElement;
  const errors = [];
  const faults = [];
  const error = console.error;
  console.error = (...args) => errors.push(args.join(" "));
  // The reason a fault names is the one the page shows (`data-lf-startup-error`).
  const fault = () => faults.push(root.dataset.lfStartupError);
  window.addEventListener("lf-startup-fault", fault);
  t.after(() => {
    console.error = error;
    window.removeEventListener("lf-startup-fault", fault);
    root.removeAttribute("data-lf-startup-error");
    window.dispatchEvent(returning());
  });
  const startupFault = (reason) =>
    window.dispatchEvent(new CustomEvent("lf-startup-failed", { detail: { reason } }));
  // The page cache's return; the document's own first pageshow reopens nothing.
  const returning = () => Object.assign(new Event("pageshow"), { persisted: true });
  const leave = () =>
    window.dispatchEvent(new Event("beforeunload", { cancelable: true }));
  // Firefox rejects the loads a navigation aborts before any swap, and the navigation
  // may still leave the document in place, as a download or a stay at the prompt does.
  // A fault then waits, once however often it repeats. Neither a wheel turn nor the
  // document's own first pageshow says the reader stayed.
  leave();
  serverClient.reportPageError(new Error("load a download aborted"));
  for (let poll = 0; poll < 100; poll++)
    serverClient.reportPageError(new Error("read failed"));
  startupFault("startup a download aborted");
  window.dispatchEvent(new Event("wheel"));
  window.dispatchEvent(new Event("pageshow"));
  flushReports();
  assert.deepEqual(errors, []);
  assert.deepEqual(faults, []);
  // The user's next key shows the document stayed, and the faults are reported then.
  window.dispatchEvent(new Event("keydown"));
  assert.match(errors[0], /load a download aborted/);
  assert.deepEqual(faults, ["startup a download aborted"]);
  assert.equal(errors.length, 2);
  root.removeAttribute("data-lf-startup-error");
  errors.length = faults.length = 0;
  // A departure drops what waited with it.
  leave();
  serverClient.reportPageError(new Error("departing fetch canceled"));
  startupFault("departing startup canceled");
  window.dispatchEvent(new Event("pageswap"));
  window.dispatchEvent(new Event("keydown"));
  serverClient.reportPageError(new Error("swapped document canceled"));
  flushReports();
  assert.equal(errors.length, 0);
  assert.deepEqual(faults, []);
  assert.equal(root.hasAttribute("data-lf-startup-error"), false);
  // Iframe removal may reject a fetch before pagehide ends the lifetime. The
  // report must read the departure after the native removal has finished.
  window.dispatchEvent(returning());
  serverClient.reportPageError(new Error("hidden document canceled"));
  startupFault("hidden startup canceled");
  window.dispatchEvent(new Event("pagehide"));
  flushReports();
  assert.equal(errors.length, 0);
  assert.deepEqual(faults, []);
  // A queued report can be frozen with the page and resume after BFCache restores
  // it. It still belongs to the lifetime that departed, unlike a new fault.
  window.dispatchEvent(returning());
  serverClient.reportPageError(new Error("frozen cancellation"));
  window.dispatchEvent(new Event("pagehide"));
  window.dispatchEvent(returning());
  flushReports();
  assert.deepEqual(errors, []);
  // BFCache restores this realm, including its original error listeners.
  serverClient.reportPageError(new Error("restored real fault"));
  startupFault("restored startup fault");
  flushReports();
  assert.match(errors[0], /restored real fault/);
  assert.deepEqual(faults, ["restored startup fault"]);
  assert.equal(root.dataset.lfStartupError, "restored startup fault");
});

test("a throwing session-activation listener is reported without discarding admitResponse", (t) => {
  const served = document.createElement("script");
  served.dataset.lfRuntime = "";
  served.dataset.lfServer = "";
  served.dataset.lfRelease = "r1";
  document.head.append(served);
  t.after(() => served.remove());
  t.after(
    provideDocumentLayer(
      document,
      ServerClient.layer.pipe(
        Layer.provideMerge(Layer.succeed(DocumentConfig, readDocumentConfig(document))),
      ),
    ),
  );
  t.mock.timers.reset();
  t.mock.timers.enable({ apis: ["setTimeout"] });

  const releaseClient = getService(ServerClient);
  t.after(
    releaseClient.onSessionActive(() => {
      throw new Error("activation boom");
    }),
  );

  let admitted = false;
  const lines = reported(() => {
    admitted = releaseClient.admitResponse(
      new Response(null, {
        status: 200,
        headers: { "Leaf-Release": "r1", "Leaf-Session": "active" },
      }),
    );
  });
  assert.equal(admitted, true);
  assert.deepEqual(lines, [
    "leaf: Session activation listener failed: activation boom",
  ]);
});

test("a dying background service fiber (`Notifications.announce`) reaches ServerClient", async (t) => {
  const fault = new Error("announce boom");
  const lines = [];
  const originalError = console.error;
  console.error = (line) => {
    const first = String(line).split("\n")[0];
    if (first.startsWith("leaf:")) lines.push(first);
  };
  t.after(() => {
    console.error = originalError;
  });

  getService(Notifications).announce(() => {
    throw fault;
  });
  t.mock.timers.tick(30);
  // One turn for the fault logger to offer to `Faults`, and one for `ServerClient` to take it.
  await setImmediate();
  await setImmediate();
  t.mock.timers.tick(0);
  assert.deepEqual(lines, ["leaf: runtime fiber failed: announce boom"]);
});

test("InteractionLog pagehide keepalive uses onlyIfMissing so a repeat pagehide does not abort the first closeout request", async (t) => {
  t.after(
    provideDocumentLayer(
      document,
      InteractionLog.layer.pipe(
        Layer.provideMerge(
          Layer.mergeAll(
            Layer.succeed(DocumentConfig, readDocumentConfig(document)),
            UserInputs.layer,
          ),
        ),
      ),
    ),
  );
  const priorFetch = globalThis.fetch;
  const keepalives = [];
  globalThis.fetch = (url, init = {}) => {
    if (String(url).endsWith("/api/interaction") && init.keepalive) {
      const pending = Promise.withResolvers();
      keepalives.push({ signal: init.signal, resolve: pending.resolve });
      return pending.promise;
    }
    return Promise.resolve(new Response(null, { status: 204 }));
  };
  t.after(() => {
    globalThis.fetch = priorFetch;
    for (const req of keepalives) req.resolve(new Response(null, { status: 204 }));
  });

  getService(InteractionLog).record("click", {});
  window.dispatchEvent(new Event("pagehide"));
  await setImmediate();
  assert.equal(keepalives.length, 1);
  assert.equal(keepalives[0].signal?.aborted, false);

  // After a BFCache restore, a second pagehide while the first closeout request is still
  // running leaves the in-flight keepalive intact rather than aborting its request scope.
  window.dispatchEvent(new Event("pagehide"));
  await setImmediate();
  assert.equal(keepalives[0].signal?.aborted, false);
  assert.equal(keepalives.length, 1);
});
