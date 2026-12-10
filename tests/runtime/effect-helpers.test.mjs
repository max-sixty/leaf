/* Shared stateless Effect UI helpers (`runtime/lib/effect-helpers.ts`): strict
   reference equivalence, abort-scoped event streams, and silent HtmlCommand mappers. */
import assert from "node:assert/strict";
import test from "node:test";
import { Component, Effect, Schema, Stream } from "/vendor/effect-ui.js";
import { listenEvents, noop, strictRef } from "/runtime/lib/effect-helpers.js";

test("strictRef compares distinct objects by reference identity rather than structure", () => {
  const Snapshot = strictRef(
    (value) => typeof value === "object" && value !== null && "text" in value,
  );
  const same = Schema.toEquivalence(Snapshot);
  const first = { text: "same" };
  const second = { text: "same" };
  assert.equal(same(first, first), true);
  assert.equal(same(first, second), false);
});

test("listenEvents forwards DOM events and runs abort plus cleanup when scope closes", async () => {
  const target = document.createElement("div");
  let aborted = false;
  let cleaned = false;
  const stream = listenEvents((send, signal) => {
    signal.addEventListener("abort", () => {
      aborted = true;
    });
    target.addEventListener(
      "ping",
      (event) => send(/** @type {CustomEvent<string>} */ (event).detail),
      { signal },
    );
    queueMicrotask(() => {
      target.dispatchEvent(new CustomEvent("ping", { detail: "one" }));
      target.dispatchEvent(new CustomEvent("ping", { detail: "two" }));
    });
    return () => {
      cleaned = true;
    };
  });
  const received = await Effect.runPromise(
    stream.pipe(Stream.take(2), Stream.runCollect),
  );
  assert.deepEqual([...received], ["one", "two"]);
  assert.equal(aborted, true);
  assert.equal(cleaned, true);
});

test("listenEvents aborts its signal if setup throws", async () => {
  let aborted = false;
  const stream = listenEvents((_send, signal) => {
    signal.addEventListener("abort", () => {
      aborted = true;
    });
    throw new Error("boom");
  });
  await assert.rejects(() => Effect.runPromise(Stream.runDrain(stream)), /boom/);
  assert.equal(aborted, true);
});

test("noop returns Component.noop", () => {
  assert.equal(noop(), Component.noop);
});
