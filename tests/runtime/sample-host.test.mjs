/** Sample host lifecycle: per-allocation phase records, arrival accounting,
 * owner-cancellation vs child AbortError retirement, reset/destroy release tracking,
 * and `DocumentState` readiness (`host/sample.ts`). */
import assert from "node:assert/strict";
import test, { after } from "node:test";

// Set the served page root and bootstrap entry before loading `context.js`.
const canonical = document.createElement("link");
canonical.rel = "canonical";
canonical.setAttribute("data-lf-runtime", "");
canonical.href = "https://leaf.test/";
const entry = document.createElement("script");
entry.setAttribute("data-lf-entry", "");
document.head.append(canonical, entry);

const { Effect } = await import("/vendor/effect-ui.js");
const { coreServicesLayer } = await import("/runtime/document-root.js");
const { captureDocumentBoundary } = await import("/runtime/base/document-context.js");
const { openDocumentFixture } = await import("./document-fixture.mjs");
const { mountSample: publicMountSample } = await import("/runtime/leaf.js");
const { arrivalsOutstanding, markPagePresented, startNearWork, whenArrived } =
  await import("/runtime/readings/presentation.js");
const core = openDocumentFixture(coreServicesLayer);
after(() => core.close());
const sampleRuntime = await Effect.runPromise(
  captureDocumentBoundary(document).sampleRuntime,
);
const mountSample = (frame, options) => sampleRuntime.mountSample(frame, options);
markPagePresented();
await whenArrived();

let fetchHandler = () => new Response(JSON.stringify({}), { status: 200 });
/** @type {((entries: Record<string, unknown>[]) => void) | null} */
let onInteraction = null;
globalThis.fetch = async (input, init) => {
  const url = String(input);
  if (url.includes("api/interaction")) {
    onInteraction?.(JSON.parse(init.body).entries);
    return new Response(null, { status: 204 });
  }
  return fetchHandler(url, init);
};

// A frame and the lifetime its sample is mounted for, which the test's end aborts, as
// the frame's owner does when it drops the frame.
function setupFrame(t) {
  const lifetime = new AbortController();
  const frame = document.createElement("iframe");
  document.body.append(frame);
  const posted = [];
  const fakeWindow = {
    postMessage(data, _origin, transfer) {
      posted.push({ data, port: transfer?.[0] ?? null });
    },
  };
  Object.defineProperty(frame, "contentWindow", {
    configurable: true,
    value: fakeWindow,
  });

  const srcDescriptor = Object.getOwnPropertyDescriptor(
    window.HTMLIFrameElement.prototype,
    "src",
  );
  const srcWaiters = [];
  Object.defineProperty(frame, "src", {
    configurable: true,
    get() {
      return srcDescriptor.get.call(this);
    },
    set(value) {
      srcDescriptor.set.call(this, value);
      for (let i = srcWaiters.length - 1; i >= 0; i--) {
        if (String(value).includes(srcWaiters[i].fragment)) {
          const [waiter] = srcWaiters.splice(i, 1);
          waiter.resolve(String(value));
        }
      }
    },
  });

  const waitForSrc = (fragment) => {
    if (frame.getAttribute("src")?.includes(fragment))
      return Promise.resolve(frame.src);
    const { promise, resolve } = Promise.withResolvers();
    srcWaiters.push({ fragment, resolve });
    return promise;
  };

  t.after(() => {
    for (const item of posted) item.port?.close();
    lifetime.abort();
    frame.remove();
  });
  return { frame, fakeWindow, posted, waitForSrc, signal: lifetime.signal };
}

function connectChild(fakeWindow, posted, samplePath, nonce) {
  window.dispatchEvent(
    new window.MessageEvent("message", {
      source: fakeWindow,
      data: { type: "leaf-sample-connect", sample: samplePath, nonce },
    }),
  );
  const handshake = posted.at(-1);
  assert.ok(handshake?.port, "expected host to transfer a MessagePort");
  const hostPort = entry.lfDocumentPort;
  assert.ok(hostPort, "expected host to publish lfDocumentPort on the bootstrap entry");
  const originalOnMessage = hostPort.onmessage;
  const delivered = [];
  hostPort.onmessage = (event) => {
    originalOnMessage?.call(hostPort, event);
    delivered.shift()?.();
  };
  const send = (message) => {
    const { promise, resolve } = Promise.withResolvers();
    delivered.push(resolve);
    handshake.port.postMessage(message);
    return promise;
  };
  return { port: handshake.port, send };
}

function jsonResponse(body, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json" },
  });
}

for (const [responseType, body, contentType, expectedMessage] of [
  [
    "json",
    JSON.stringify({ error: "Release unavailable" }),
    "application/json",
    "Release unavailable",
  ],
  ["html", "<h1>Proxy unavailable</h1>", "text/html", "sample: HTTP 503"],
]) {
  test(`failed release during reset clears loading arrival and records the retired allocation (${responseType})`, async (t) => {
    const { frame, fakeWindow, posted, waitForSrc, signal } = setupFrame(t);
    const template = `release-${responseType}`;
    const samplePage = `p-rel-${responseType}-1`;
    const nonce = `n-rel-${responseType}`;
    const records = [];
    const failedSeen = Promise.withResolvers();
    onInteraction = (entries) => {
      for (const entry of entries) {
        if (entry.type === "sample" && entry.template === template) {
          records.push(entry);
          if (entry.phase === "failed") failedSeen.resolve();
        }
      }
    };
    t.after(() => {
      onInteraction = null;
    });

    let allocCount = 0;
    let failRelease = false;
    fetchHandler = async (url, init) => {
      if (url.includes("api/samples")) {
        allocCount++;
        return jsonResponse({
          url: `/s/rel-${responseType}-${allocCount}/`,
          page: `p-rel-${responseType}-${allocCount}`,
        });
      }
      if (init?.method === "HEAD")
        return new Response(null, {
          status: 200,
          headers: { "Leaf-Document": "1" },
        });
      if (url.includes("api/release")) {
        return failRelease
          ? new Response(body, {
              status: 503,
              headers: { "Content-Type": contentType },
            })
          : jsonResponse({});
      }
      return new Response(null, { status: 404 });
    };

    const firstSrc = waitForSrc(`/s/rel-${responseType}-1/`);
    const host = mountSample(frame, { template, signal });
    await firstSrc;
    const child = connectChild(fakeWindow, posted, `/s/rel-${responseType}-1/`, nonce);
    await child.send({ type: "connected", nonce });
    await child.send({ type: "ready", detail: { block: true, height: 120 } });
    await host.ready;
    await child.send({ type: "arrived" });
    assert.equal(arrivalsOutstanding(), 0);

    failRelease = true;
    await assert.rejects(() => host.reset());
    assert.equal(arrivalsOutstanding(), 0);
    await failedSeen.promise;

    const failure = records.find((row) => row.phase === "failed");
    assert.ok(failure, "expected a failed sample observation");
    assert.equal(failure.operation, "release");
    assert.equal(failure.error.name, "RequestError");
    assert.equal(failure.error.status, 503);
    assert.equal(failure.error.message, expectedMessage);
    assert.equal(failure.sample, samplePage);
    assert.equal(records.find((row) => row.phase === "allocated")?.sample, samplePage);
    assert.equal(failure.error.body, body);
    assert.equal(failure.allocation, 1);
    assert.equal(failure.document, nonce);
    assert.equal(records.find((row) => row.phase === "connected")?.document, nonce);

    failRelease = false;
    await host.destroy();
  });
}

test("departed allocation settling after reset does not clear the newer allocation's loading arrival", async (t) => {
  const { frame, fakeWindow, posted, waitForSrc, signal } = setupFrame(t);
  let allocCount = 0;
  const secondSamplesEntered = Promise.withResolvers();
  let releaseSecondSamples;
  fetchHandler = async (url, init) => {
    if (url.includes("api/samples")) {
      allocCount++;
      if (allocCount === 2) {
        secondSamplesEntered.resolve();
        await new Promise((resolve) => {
          releaseSecondSamples = resolve;
        });
      }
      return jsonResponse({
        url: `/s/${allocCount}/`,
        page: `p-${allocCount}`,
      });
    }
    if (init?.method === "HEAD")
      return new Response(null, {
        status: 200,
        headers: { "Leaf-Document": "1" },
      });
    if (url.includes("api/release")) return jsonResponse({});
    return new Response(null, { status: 404 });
  };
  t.after(() => releaseSecondSamples?.());

  const firstSrc = waitForSrc("/s/1/");
  const host = mountSample(frame, { template: "demo", signal });
  host.ready.catch(() => {});
  await firstSrc;
  const child1 = connectChild(fakeWindow, posted, "/s/1/", "n1");
  await child1.send({ type: "connected", nonce: "n1" });

  // Child departs BEFORE sending "ready"; `operation` clears so reset starts allocation #2.
  await child1.send({ type: "departed" });

  const secondReady = host.reset();
  secondReady.catch(() => {});
  await secondSamplesEntered.promise;

  // Allocation #2 is waiting on `api/samples`; allocation #1's rejection must NOT
  // have cleared allocation #2's loading arrival.
  assert.equal(arrivalsOutstanding(), 1);

  const secondSrc = waitForSrc("/s/2/");
  releaseSecondSamples();
  await secondSrc;
  const child2 = connectChild(fakeWindow, posted, "/s/2/", "n2");
  await child2.send({ type: "connected", nonce: "n2" });
  await child2.send({ type: "ready", detail: { block: true, height: 80 } });
  await secondReady;
  await child2.send({ type: "arrived" });
  assert.equal(arrivalsOutstanding(), 0);
  await host.destroy();
});

test("a departing page releases its sample and leaves the frame standing", async (t) => {
  const { frame, waitForSrc, signal } = setupFrame(t);
  const released = [];
  fetchHandler = async (url, init) => {
    if (url.includes("api/samples")) return jsonResponse({ url: "/s/1/", page: "p-1" });
    if (init?.method === "HEAD")
      return new Response(null, {
        status: 200,
        headers: { "Leaf-Document": "1" },
      });
    if (url.includes("api/release")) {
      released.push(new URL(url, location.href).pathname);
      return jsonResponse({});
    }
    return new Response(null, { status: 404 });
  };
  const src = waitForSrc("/s/1/");
  const host = mountSample(frame, { template: "demo", signal });
  host.ready.catch(() => {});
  await src;
  frame.dispatchEvent(new Event("load"));

  const leaving = (persisted) =>
    window.dispatchEvent(Object.assign(new Event("pagehide"), { persisted }));
  leaving(true);
  assert.deepEqual(released, []);
  leaving(false);
  assert.deepEqual(released, ["/s/1/api/release"]);
  assert.equal(frame.hasAttribute("src"), true);
  await host.destroy();
});

test("child AbortError during drawing still retires the allocation and clears arrivals", async (t) => {
  const { frame, fakeWindow, posted, waitForSrc, signal } = setupFrame(t);
  let allocCount = 0;
  let releaseCount = 0;
  fetchHandler = async (url, init) => {
    if (url.includes("api/samples")) {
      allocCount++;
      return jsonResponse({
        url: `/s/${allocCount}/`,
        page: `p-${allocCount}`,
      });
    }
    if (init?.method === "HEAD")
      return new Response(null, {
        status: 200,
        headers: { "Leaf-Document": "1" },
      });
    if (url.includes("api/release")) {
      releaseCount++;
      return jsonResponse({});
    }
    return new Response(null, { status: 404 });
  };

  const firstSrc = waitForSrc("/s/1/");
  const host = mountSample(frame, { template: "demo", signal });
  host.ready.catch(() => {});
  await firstSrc;
  frame.dispatchEvent(new Event("load"));
  const child = connectChild(fakeWindow, posted, "/s/1/", "n1");
  await child.send({ type: "connected", nonce: "n1" });
  assert.equal(arrivalsOutstanding(), 1);

  // Child crashes with an AbortError (not owner-initiated cancellation).
  await child.send({
    type: "error",
    detail: { name: "AbortError", message: "child fetch aborted" },
  });
  await assert.rejects(() => host.ready, /child fetch aborted/);
  assert.equal(releaseCount, 1);
  assert.equal(arrivalsOutstanding(), 0);
  await host.destroy();
});

test("reset during a post-ready child failure release allocates a fresh sample instead of coalescing", async (t) => {
  const { frame, fakeWindow, posted, waitForSrc, signal } = setupFrame(t);
  let allocCount = 0;
  const releaseStarted = Promise.withResolvers();
  let finishFirstRelease;
  fetchHandler = async (url, init) => {
    if (url.includes("api/samples")) {
      allocCount++;
      return jsonResponse({
        url: `/s/${allocCount}/`,
        page: `p-${allocCount}`,
      });
    }
    if (init?.method === "HEAD")
      return new Response(null, {
        status: 200,
        headers: { "Leaf-Document": "1" },
      });
    if (url.includes("api/release")) {
      if (url.includes("/s/1/")) {
        releaseStarted.resolve();
        await new Promise((resolve) => {
          finishFirstRelease = resolve;
        });
      }
      return jsonResponse({});
    }
    return new Response(null, { status: 404 });
  };
  t.after(() => finishFirstRelease?.());

  const firstSrc = waitForSrc("/s/1/");
  const host = mountSample(frame, { template: "demo", signal });
  await firstSrc;
  const child1 = connectChild(fakeWindow, posted, "/s/1/", "n1");
  await child1.send({ type: "connected", nonce: "n1" });
  await child1.send({ type: "ready", detail: { block: true, height: 100 } });
  await host.ready;
  await child1.send({ type: "arrived" });

  // Post-ready child crashes; `retire("failure")` holds its `api/release` in flight.
  await child1.send({
    type: "error",
    detail: { name: "Error", message: "late crash" },
  });
  await releaseStarted.promise;

  // Calling `reset()` while the failure release is in flight must start allocation #2.
  const secondSrc = waitForSrc("/s/2/");
  const secondReady = host.reset();
  await secondSrc;
  assert.equal(allocCount, 2);
  const child2 = connectChild(fakeWindow, posted, "/s/2/", "n2");
  await child2.send({ type: "connected", nonce: "n2" });
  await child2.send({ type: "ready", detail: { block: true, height: 90 } });
  assert.equal((await secondReady).height, 90);
  await child2.send({ type: "arrived" });

  finishFirstRelease();
  await host.destroy();
});

test("destroy waits for an in-flight reload failure release before resolving", async (t) => {
  const { frame, fakeWindow, posted, waitForSrc, signal } = setupFrame(t);
  let allocCount = 0;
  const releaseStarted = Promise.withResolvers();
  let finishRelease;
  let releaseFinished = false;
  fetchHandler = async (url, init) => {
    if (url.includes("api/samples")) {
      allocCount++;
      return jsonResponse({
        url: `/s/${allocCount}/`,
        page: `p-${allocCount}`,
      });
    }
    if (init?.method === "HEAD")
      return new Response(null, {
        status: 200,
        headers: { "Leaf-Document": "1" },
      });
    if (url.includes("api/release")) {
      releaseStarted.resolve();
      await new Promise((resolve) => {
        finishRelease = resolve;
      });
      releaseFinished = true;
      return jsonResponse({});
    }
    return new Response(null, { status: 404 });
  };
  t.after(() => finishRelease?.());

  const firstSrc = waitForSrc("/s/1/");
  const host = mountSample(frame, { template: "demo", signal });
  await firstSrc;
  const child1 = connectChild(fakeWindow, posted, "/s/1/", "n1");
  await child1.send({ type: "connected", nonce: "n1" });
  await child1.send({ type: "ready", detail: { block: true, height: 100 } });
  await host.ready;
  await child1.send({ type: "arrived" });

  // Child reloads (`n2`) and fails before ready; `awaitNext()` runs `retire("failure")`.
  const child2 = connectChild(fakeWindow, posted, "/s/1/", "n2");
  await child2.send({ type: "connected", nonce: "n2" });
  await child2.send({
    type: "error",
    detail: { name: "Error", message: "reload crash" },
  });
  await releaseStarted.promise;

  let destroyResolved = false;
  const destroyed = host.destroy().then(() => {
    destroyResolved = true;
  });
  // Yield a full event-loop turn: destroy must still wait for the in-flight `api/release`.
  await new Promise((resolve) => globalThis.setImmediate(resolve));
  assert.equal(destroyResolved, false);

  finishRelease();
  await destroyed;
  assert.equal(releaseFinished, true);
  assert.equal(destroyResolved, true);
});

test("resets asked for at once are one, and destroying the host ends it and its allocation", async (t) => {
  const { frame, fakeWindow, posted, waitForSrc, signal } = setupFrame(t);
  let allocCount = 0;
  /** @type {string[]} */
  const released = [];
  fetchHandler = async (url, init) => {
    if (url.includes("api/samples"))
      return jsonResponse({
        url: `/s/${++allocCount}/`,
        page: `p-${allocCount}`,
      });
    if (init?.method === "HEAD")
      return new Response(null, {
        status: 200,
        headers: { "Leaf-Document": "1" },
      });
    if (url.includes("api/release")) {
      released.push(new URL(url).pathname);
      return jsonResponse({});
    }
    return new Response(null, { status: 404 });
  };

  const firstSrc = waitForSrc("/s/1/");
  const host = mountSample(frame, { template: "demo", signal });
  await firstSrc;
  const child = connectChild(fakeWindow, posted, "/s/1/", "n1");
  await child.send({ type: "connected", nonce: "n1" });
  await child.send({ type: "ready", detail: { block: true, height: 100 } });
  await host.ready;
  await child.send({ type: "arrived" });

  const secondSrc = waitForSrc("/s/2/");
  const resets = Promise.allSettled([host.reset(), host.reset()]);
  await secondSrc;
  assert.equal(allocCount, 2);
  // The former child is let go before its replacement's document arrives.
  assert.deepEqual(released, ["/s/1/api/release"]);

  await host.destroy();
  assert.deepEqual(
    (await resets).map((reset) => reset.status === "rejected" && reset.reason.name),
    ["AbortError", "AbortError"],
  );
  assert.deepEqual(released, ["/s/1/api/release", "/s/2/api/release"]);
  assert.equal(frame.hasAttribute("src"), false);
  assert.equal(frame.isConnected, true);
});

// Must stay last in this file: `startNearWork()` flips module-global `allNear = true`
// in `readings/presentation.js`.
test("DocumentState ignores duplicate ready, withholds near-work until ready, and resets askedNear on reload", async (t) => {
  const { frame, fakeWindow, posted, waitForSrc, signal } = setupFrame(t);
  let allocCount = 0;
  fetchHandler = async (url, init) => {
    if (url.includes("api/samples")) {
      allocCount++;
      return jsonResponse({
        url: `/s/${allocCount}/`,
        page: `p-${allocCount}`,
      });
    }
    if (init?.method === "HEAD")
      return new Response(null, {
        status: 200,
        headers: { "Leaf-Document": "1" },
      });
    if (url.includes("api/release")) return jsonResponse({});
    return new Response(null, { status: 404 });
  };

  const firstSrc = waitForSrc("/s/1/");
  const host = mountSample(frame, { template: "demo", signal });
  await firstSrc;

  const wireChild = (child) => {
    const nearCalls = [];
    child.port.onmessage = ({ data }) => {
      if (data.method === "near-work") {
        nearCalls.push(data.id);
        child.port.postMessage({ id: data.id, result: undefined });
      } else if (data.method === "thread") {
        child.port.postMessage({ id: data.id, result: true });
      }
    };
    return nearCalls;
  };

  const child1 = connectChild(fakeWindow, posted, "/s/1/", "n1");
  const nearCalls1 = wireChild(child1);
  await child1.send({ type: "connected", nonce: "n1" });

  // Ask for near work while connected (before ready): no call or deferred arrival until upgrade.
  startNearWork();
  assert.equal(arrivalsOutstanding(), 1);
  assert.equal(nearCalls1.length, 0);

  await child1.send({ type: "ready", detail: { block: true, height: 100 } });
  await host.ready;
  // Duplicate ready message must be ignored (no height overwrite or second near-work).
  await child1.send({ type: "ready", detail: { block: true, height: 999 } });
  assert.equal(frame.style.height, "100px");
  startNearWork();
  assert.equal(await host.showThread("", { signal }), true);
  assert.equal(nearCalls1.length, 1);

  // Reloading creates a fresh document state whose `askedNear` resets to false.
  const child2 = connectChild(fakeWindow, posted, "/s/1/", "n2");
  const nearCalls2 = wireChild(child2);
  await child2.send({ type: "connected", nonce: "n2" });
  await child2.send({ type: "ready", detail: { block: true, height: 140 } });
  await host.ready;
  assert.equal(await host.showThread("", { signal }), true);
  assert.equal(nearCalls2.length, 1);
  assert.equal(frame.style.height, "140px");

  await child2.send({ type: "arrived" });
  await host.destroy();
});

test("mountSample honors AbortSignal before dispatch, during import, and after allocation starts", async (t) => {
  const { frame } = setupFrame(t);
  frame.getBoundingClientRect = () => new DOMRect(0, 10, 300, 100);

  let sampleRequests = 0;
  let releaseRequests = 0;
  const allocateGate = Promise.withResolvers();
  fetchHandler = async (url, init) => {
    if (url.includes("api/samples")) {
      sampleRequests++;
      await allocateGate.promise;
      return jsonResponse({ url: "/s/aborted/", page: "p-aborted" });
    }
    if (url.includes("api/release")) {
      releaseRequests++;
      return jsonResponse({});
    }
    if (init?.method === "HEAD")
      return new Response(null, {
        status: 200,
        headers: { "Leaf-Document": "1" },
      });
    return new Response(null, { status: 404 });
  };

  let pendingEvents = 0;
  /** @type {Promise<void>[]} */
  const pendingPromises = [];
  frame.addEventListener("pending-task", (event) => {
    pendingEvents++;
    pendingPromises.push(/** @type {any} */ (event).complete);
  });

  // 1. Pre-aborted signal rejects with signal.reason before PendingTaskEvent or allocation.
  const preAborted = new AbortController();
  const reason = new Error("already cancelled");
  preAborted.abort(reason);
  await assert.rejects(
    publicMountSample(frame, { template: "demo", signal: preAborted.signal }),
    (error) => error === reason,
  );
  assert.equal(pendingEvents, 0);
  assert.equal(sampleRequests, 0);

  // 2. Live visible block dispatches PendingTaskEvent synchronously; aborting before import
  // settles resolves that PendingTaskEvent and skips allocation.
  const duringImport = new AbortController();
  const importReason = new Error("cancelled during import");
  const mounting = publicMountSample(frame, {
    template: "demo",
    signal: duringImport.signal,
  });
  assert.equal(pendingEvents, 1);
  duringImport.abort(importReason);
  await assert.rejects(mounting, (error) => error === importReason);
  await pendingPromises[0];
  assert.equal(sampleRequests, 0);

  // 3. Aborting after allocation starts destroys idempotently and retires late allocation.
  const afterAlloc = new AbortController();
  const host = await publicMountSample(frame, {
    template: "demo",
    signal: afterAlloc.signal,
  });
  assert.equal(pendingEvents, 2);
  assert.equal(sampleRequests, 1);
  afterAlloc.abort(new Error("unmounted"));
  await pendingPromises[1];
  allocateGate.resolve();
  await assert.rejects(host.ready, { name: "AbortError" });
  await host.destroy();
  assert.equal(releaseRequests, 1);
  assert.equal(arrivalsOutstanding(), 0);
});

test("late canceled sample allocation releases once without blanking a replacement on the same frame", async (t) => {
  const { frame, fakeWindow, posted, waitForSrc } = setupFrame(t);

  const firstGate = Promise.withResolvers();
  let allocCount = 0;
  /** @type {string[]} */
  const released = [];
  fetchHandler = async (url, init) => {
    if (url.includes("api/samples")) {
      allocCount++;
      const id = allocCount;
      if (id === 1) await firstGate.promise;
      return jsonResponse({ url: `/s/rep-${id}/`, page: `p-${id}` });
    }
    if (url.includes("api/release")) {
      released.push(new URL(url).pathname);
      return jsonResponse({});
    }
    if (init?.method === "HEAD")
      return new Response(null, {
        status: 200,
        headers: { "Leaf-Document": "1" },
      });
    return new Response(null, { status: 404 });
  };

  // Start host 1 and abort it while its server allocation is still in flight.
  const firstController = new AbortController();
  const host1 = await publicMountSample(frame, {
    template: "demo",
    signal: firstController.signal,
  });
  firstController.abort(new Error("replaced"));

  // Mount replacement host 2 on the same iframe and wait for it to become ready.
  const secondSrc = waitForSrc("/s/rep-2/");
  const secondController = new AbortController();
  const host2 = await publicMountSample(frame, {
    template: "demo",
    signal: secondController.signal,
  });
  await secondSrc;
  const child2 = connectChild(fakeWindow, posted, "/s/rep-2/", "n-rep-2");
  await child2.send({ type: "connected", nonce: "n-rep-2" });
  await child2.send({ type: "ready", detail: { block: true, height: 120 } });
  await host2.ready;
  await child2.send({ type: "arrived" });

  // Now let host 1's stale allocation response arrive: it releases /s/rep-1/ once and
  // leaves host 2's iframe src and readiness intact.
  firstGate.resolve();
  await assert.rejects(host1.ready, { name: "AbortError" });
  await host1.destroy();
  assert.deepEqual(released, ["/s/rep-1/api/release"]);
  assert.match(frame.getAttribute("src") ?? "", /\/s\/rep-2\//);
  assert.equal(frame.isConnected, true);

  await host2.destroy();
  assert.deepEqual(released, ["/s/rep-1/api/release", "/s/rep-2/api/release"]);
});

test("mountSample leaks no abort listeners across repeated shared-signal mount/destroy cycles", async (t) => {
  const { frame } = setupFrame(t);

  const shared = new AbortController();
  let added = 0;
  let removed = 0;
  const origAdd = shared.signal.addEventListener.bind(shared.signal);
  const origRemove = shared.signal.removeEventListener.bind(shared.signal);
  shared.signal.addEventListener = (...args) => {
    if (args[0] === "abort") added++;
    return origAdd(...args);
  };
  shared.signal.removeEventListener = (...args) => {
    if (args[0] === "abort") removed++;
    return origRemove(...args);
  };
  fetchHandler = async (url, init) => {
    if (url.includes("api/samples"))
      return jsonResponse({ url: "/s/shared/", page: "p-shared" });
    if (url.includes("api/release")) return jsonResponse({});
    if (init?.method === "HEAD")
      return new Response(null, {
        status: 200,
        headers: { "Leaf-Document": "1" },
      });
    return new Response(null, { status: 404 });
  };
  for (let i = 0; i < 3; i++) {
    const host = await publicMountSample(frame, {
      template: "demo",
      signal: shared.signal,
    });
    await host.destroy();
  }
  assert.equal(added, removed);
  assert.equal(arrivalsOutstanding(), 0);
});

test("mountSample bounds concurrent loads to 3, aborts queued waiters without leaking permits, and releases on load", async (t) => {
  const frames = Array.from({ length: 5 }, () => setupFrame(t));
  let allocated = 0;
  /** @type {Map<number, ReturnType<typeof Promise.withResolvers>>} */
  const headGates = new Map();
  const threeAtHead = Promise.withResolvers();
  const fourthAtHead = Promise.withResolvers();
  fetchHandler = async (url, init) => {
    if (url.includes("api/samples")) {
      const id = ++allocated;
      return jsonResponse({ url: `/s/lim-${id}/`, page: `p-${id}` });
    }
    if (url.includes("api/release")) return jsonResponse({});
    if (init?.method === "HEAD") {
      const match = /\/s\/lim-(\d+)\//.exec(url);
      const id = Number(match?.[1] ?? 0);
      const gate = Promise.withResolvers();
      headGates.set(id, gate);
      if (headGates.size === 3) threeAtHead.resolve();
      if (headGates.size === 4) fourthAtHead.resolve();
      await gate.promise;
      return new Response(null, {
        status: 200,
        headers: { "Leaf-Document": "1" },
      });
    }
    return new Response(null, { status: 404 });
  };

  const hosts = frames.map(({ frame, signal }) =>
    mountSample(frame, { template: "demo", signal }),
  );
  await threeAtHead.promise;
  assert.equal(allocated, 3);

  // Destroying queued #4 aborts its semaphore wait without starting allocation or leaking a slot.
  const destroy4 = hosts[3].destroy();
  await assert.rejects(hosts[3].ready, { name: "AbortError" });
  await destroy4;
  assert.equal(allocated, 3);

  // Letting #1 pass HEAD and fire native `load` releases its permit early, admitting #5.
  const src1 = frames[0].waitForSrc("/s/lim-1/");
  headGates.get(1)?.resolve();
  await src1;
  frames[0].frame.dispatchEvent(new Event("load"));
  await fourthAtHead.promise;
  assert.equal(allocated, 4);

  // Release remaining HEAD gates and clean up all hosts.
  for (const gate of headGates.values()) gate.resolve();
  for (const host of hosts) await host.destroy();
  assert.equal(arrivalsOutstanding(), 0);
});

test("destroying a sample at admission ends its request, releases it once and frees its slot", async (t) => {
  const frames = Array.from({ length: 4 }, () => setupFrame(t));
  /** @type {AbortSignal[]} */
  const heads = [];
  /** @type {string[]} */
  const released = [];
  const atHead = [3, 4].map(() => Promise.withResolvers());
  let allocated = 0;
  fetchHandler = async (url, init) => {
    if (url.includes("api/samples"))
      return jsonResponse({ url: `/s/adm-${++allocated}/`, page: `p-${allocated}` });
    if (url.includes("api/release")) {
      released.push(new URL(url).pathname);
      return jsonResponse({});
    }
    heads.push(init.signal);
    if (heads.length >= 3) atHead[heads.length - 3].resolve();
    return new Promise((_, reject) =>
      init.signal.addEventListener("abort", () => reject(init.signal.reason)),
    );
  };

  const hosts = frames.map(({ frame, signal }) =>
    mountSample(frame, { template: "demo", signal }),
  );
  await atHead[0].promise;
  assert.equal(allocated, 3);

  const destroyed = hosts[0].destroy();
  await assert.rejects(hosts[0].ready, { name: "AbortError" });
  await destroyed;
  assert.equal(heads[0].aborted, true);
  assert.deepEqual(released, ["/s/adm-1/api/release"]);
  await atHead[1].promise;
  assert.equal(allocated, 4);

  const rest = hosts.slice(1);
  const ended = Promise.allSettled(rest.map((host) => host.ready));
  for (const host of rest) await host.destroy();
  await ended;
  assert.equal(released.length, 4);
  assert.equal(arrivalsOutstanding(), 0);
});

test("publicMountSample declares its arrival synchronously before whenArrived resolves", async (t) => {
  const { frame, signal } = setupFrame(t);
  const allocationGate = Promise.withResolvers();
  fetchHandler = async (url) => {
    if (url.includes("api/samples")) {
      await allocationGate.promise;
      return jsonResponse({ url: "/s/arrived/", page: "p-arrived" });
    }
    if (url.includes("api/release")) return jsonResponse({});
    return new Response(null, { status: 404 });
  };

  assert.equal(arrivalsOutstanding(), 0);
  const mounting = publicMountSample(frame, { template: "demo", signal });
  let arrived = false;
  const waiting = whenArrived().then(() => {
    arrived = true;
  });
  assert.ok(arrivalsOutstanding() >= 1);
  await Promise.resolve();
  await Promise.resolve();
  assert.equal(arrived, false);

  const host = await mounting;
  allocationGate.resolve();
  await host.ready.catch(() => {});
  await host.destroy();
  await waiting;
  assert.equal(arrived, true);
  assert.equal(arrivalsOutstanding(), 0);
});
