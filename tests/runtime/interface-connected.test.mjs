/* A page script's view of a widget: it starts at the page interface, holding
   presentation until it has connected, and reconnects at once with a fresh signal. */
import assert from "node:assert/strict";
import test from "node:test";

const { PAGE_INTERFACE, whileInterfaceConnected } =
  await import("/runtime/readings/presentation.js");

// A second observer acknowledges delivery of the same mutation batch as arrivals.
async function mutate(change) {
  const observed = new Promise((resolve) => {
    const observer = new MutationObserver(() => {
      observer.disconnect();
      resolve();
    });
    observer.observe(document.body, { childList: true, subtree: true });
  });
  change();
  await observed;
}

// Startup's dispatch, returning what the listeners passed to present().
async function pageInterface() {
  const pending = [];
  document.dispatchEvent(
    new CustomEvent(PAGE_INTERFACE, {
      detail: { present: (promise) => (pending.push(promise), promise) },
    }),
  );
  await Promise.all(pending);
  return pending.length;
}

test("a view connects at the page interface and reconnects immediately with a fresh signal", async () => {
  const view = document.createElement("section");
  const calls = [];
  const signals = [];
  const stop = whileInterfaceConnected(view, (signal) => {
    calls.push("connect");
    signals.push(signal);
    return () => calls.push(`cleanup ${signal.aborted}`);
  });
  try {
    await mutate(() => document.body.append(view));
    assert.deepEqual(calls, []);
    assert.equal(await pageInterface(), 1);
    assert.deepEqual(calls, ["connect"]);
    // A revision applied in place finds the view connected.
    await pageInterface();
    assert.deepEqual(calls, ["connect"]);
    await mutate(() => view.remove());
    assert.deepEqual(calls, ["connect", "cleanup true"]);
    await mutate(() => document.body.append(view));
    assert.deepEqual(calls, ["connect", "cleanup true", "connect"]);
    assert.equal(signals.length, 2);
    assert.notEqual(signals[0], signals[1]);
    assert.equal(signals[0].aborted, true);
    assert.equal(signals[1].aborted, false);
  } finally {
    stop();
    view.remove();
  }
});

test("a view that leaves before the page interface waits for it again on return", async () => {
  const view = document.createElement("section");
  const calls = [];
  const stop = whileInterfaceConnected(view, () => void calls.push("connect"));
  try {
    await mutate(() => document.body.append(view));
    await mutate(() => view.remove());
    assert.equal(await pageInterface(), 0);
    await mutate(() => document.body.append(view));
    assert.deepEqual(calls, []);
    await pageInterface();
    assert.deepEqual(calls, ["connect"]);
  } finally {
    stop();
    view.remove();
  }
});
