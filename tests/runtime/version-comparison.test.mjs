/* Version comparison cancellation and error recovery (`features/version.ts` and
   `features/version-comparison.ts`): superseding or ending a comparison aborts in-flight
   document and view fetches immediately and releases its rendering hold, and interrupting
   `changesSince` aborts its in-flight fetches. */
import assert from "node:assert/strict";
import test from "node:test";
import { setImmediate } from "node:timers/promises";

import { servedState } from "../served.mjs";

const canonical = document.createElement("link");
canonical.rel = "canonical";
canonical.dataset.lfRuntime = "";
canonical.href = "https://leaf.test/page/";
document.head.append(canonical);

const { Effect } = await import("/vendor/effect-ui.js");
const { documentRuntime } = await import("/runtime/base/effect-runtime.js");
const { renderingState } = await import("/runtime/base/rendering.js");
const { readAtom } = await import("/runtime/base/state-atom.js");
const { applicationState } = await import("/runtime/state/semantic-state.js");
const { dismissError, errorsAtom } = await import("/runtime/transport/errors.js");
const { changesSince, endComparison, selectedBaseAtom, showComparison } =
  await import("/runtime/features/version.js");

const clearErrors = () => {
  for (const error of readAtom(errorsAtom)) dismissError(error.id);
};

applicationState.identify(1);
applicationState.captureDocument({
  ...applicationState.peek().document,
  registry: {},
  authored: new Map(),
  descriptors: new Map(),
});
applicationState.adopt(servedState({ taken: 1 }));

/** @param {AbortSignal | undefined} signal @returns {Promise<Response>} */
function hangUntilAborted(signal) {
  return new Promise((_, reject) => {
    if (signal?.aborted) {
      reject(new DOMException("aborted", "AbortError"));
      return;
    }
    signal?.addEventListener(
      "abort",
      () => reject(new DOMException("aborted", "AbortError")),
      { once: true },
    );
  });
}

test("superseding or ending showComparison aborts in-flight fetches and releases its rendering hold", async () => {
  /** @type {{ url: string; signal: AbortSignal | undefined }[]} */
  const calls = [];
  globalThis.fetch = (input, init) => {
    const signal = init?.signal ?? undefined;
    calls.push({ url: String(input), signal });
    return hangUntilAborted(signal);
  };

  showComparison({ revision: 1, url: "https://leaf.test/page/v1.html", name: "v1" });
  assert.equal(renderingState().preparationsSettled, false);
  await setImmediate();
  assert.equal(calls.length, 2);
  const firstSignals = calls.slice(0, 2).map((c) => c.signal);
  assert.equal(
    firstSignals.every((s) => s && !s.aborted),
    true,
  );

  // Starting a second comparison aborts the first comparison's fetches.
  showComparison({ revision: 2, url: "https://leaf.test/page/v2.html", name: "v2" });
  await setImmediate();
  assert.equal(
    firstSignals.every((s) => s?.aborted === true),
    true,
  );
  assert.equal(calls.length, 4);
  assert.equal(renderingState().preparationsSettled, false);
  const secondSignals = calls.slice(2, 4).map((c) => c.signal);
  assert.equal(
    secondSignals.every((s) => s && !s.aborted),
    true,
  );

  // Ending the comparison aborts its fetches and cancels its hold without raising an error.
  endComparison({ spoken: false });
  assert.equal(readAtom(selectedBaseAtom), null);
  await setImmediate();
  assert.equal(
    secondSignals.every((s) => s?.aborted === true),
    true,
  );
  assert.equal(renderingState().preparationsSettled, true);
  assert.equal(readAtom(errorsAtom).length, 0);
});

test("failed showComparison aborts the sibling fetch, clears selection, releases its rendering hold, and raises an error", async () => {
  clearErrors();
  /** @type {AbortSignal | undefined} */
  let documentSignal;
  globalThis.fetch = (input, init) => {
    const url = String(input);
    if (url.includes("api/view"))
      return Promise.resolve(new Response("nope", { status: 500 }));
    documentSignal = init?.signal ?? undefined;
    return hangUntilAborted(documentSignal);
  };

  showComparison({ revision: 1, url: "https://leaf.test/page/v1.html", name: "v1" });
  assert.equal(renderingState().preparationsSettled, false);

  await setImmediate();
  assert.equal(documentSignal?.aborted, true);
  assert.equal(readAtom(selectedBaseAtom), null);
  assert.equal(renderingState().preparationsSettled, true);
  assert.deepEqual(
    readAtom(errorsAtom).map((e) => e.message),
    ["Couldn't load v1"],
  );
  clearErrors();
});

test("interrupting changesSince aborts both in-flight fetches", async () => {
  /** @type {(AbortSignal | undefined)[]} */
  const signals = [];
  globalThis.fetch = (_input, init) => {
    const signal = init?.signal ?? undefined;
    signals.push(signal);
    return hangUntilAborted(signal);
  };

  const stop = documentRuntime.fork(
    changesSince({
      revision: 1,
      url: "https://leaf.test/page/v1.html",
      name: "v1",
    }).pipe(Effect.ignore),
    "test changesSince",
  );
  await setImmediate();
  assert.equal(signals.length, 2);
  assert.equal(
    signals.every((s) => s && !s.aborted),
    true,
  );

  stop();
  await setImmediate();
  assert.equal(
    signals.every((s) => s?.aborted === true),
    true,
  );
});
