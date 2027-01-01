/* Shared stateless Effect UI helpers (`runtime/lib/effect-helpers.ts`): strict
   reference equivalence, abort-scoped event streams, and silent HtmlCommand mappers. */
import assert from "node:assert/strict";
import test from "node:test";
import {
  Atom,
  Command,
  Component,
  Effect,
  Html,
  Schema,
  Stream,
  UiAtom,
  UiSchema,
} from "/vendor/effect-ui.js";
import { documentRuntime } from "/runtime/base/effect-runtime.js";
import {
  listenEvents,
  nextDraw,
  noop,
  observeSize,
  strictRef,
} from "/runtime/lib/effect-helpers.js";
import { observeRenderingWork } from "/runtime/shared/frame-pass.js";
import { hostKeyboard } from "./keyboard-host.mjs";
import { settled } from "./timing.mjs";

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

test("observeSize emits entries through counted sizeObserver and disconnects on close", async (t) => {
  const previous = globalThis.ResizeObserver;
  /** @type {Array<{ callback: ResizeObserverCallback, observed: Map<Element, ResizeObserverOptions | undefined>, disconnected: boolean }>} */
  const instances = [];
  globalThis.ResizeObserver = /** @type {any} */ (
    class {
      /** @param {ResizeObserverCallback} callback */
      constructor(callback) {
        this.callback = callback;
        this.observed = new Map();
        this.disconnected = false;
        instances.push(this);
      }
      /** @param {Element} el @param {ResizeObserverOptions | undefined} opts */
      observe(el, opts) {
        this.observed.set(el, opts);
      }
      unobserve(el) {
        this.observed.delete(el);
      }
      disconnect() {
        this.disconnected = true;
        this.observed.clear();
      }
    }
  );
  /** @type {string[]} */
  const work = [];
  const stopWork = observeRenderingWork((kind) => work.push(kind));
  t.after(() => {
    stopWork();
    globalThis.ResizeObserver = previous;
  });

  const target = document.createElement("div");
  const entry = /** @type {any} */ ({
    target,
    contentRect: { width: 320, height: 180 },
  });
  const collecting = Effect.runPromise(
    observeSize(target, { box: "border-box" }).pipe(Stream.take(1), Stream.runCollect),
  );
  await Promise.resolve();
  assert.equal(instances.length, 1);
  assert.deepEqual(instances[0].observed.get(target), { box: "border-box" });
  instances[0].callback([entry], /** @type {any} */ (instances[0]));
  const received = await collecting;
  assert.deepEqual([...received], [entry]);
  assert.deepEqual(work, ["delivery"]);
  assert.equal(instances[0].disconnected, true);
});

test("noop returns Component.noop", () => {
  assert.equal(noop(), Component.noop);
});

test("a press lands once its draw has committed, or within a frame where it draws nothing", async (t) => {
  const { registry } = documentRuntime;
  const said = Atom.make("before").pipe(Atom.keepAlive);
  const landings = [];
  let landed = () => {};
  const Message = UiSchema.TaggedEnum({
    Pressed: { writes: Schema.NullOr(Schema.String) },
  });
  const Land = Command.make(
    "Land",
    { args: { writes: Schema.NullOr(Schema.String) } },
    ({ writes }) =>
      Effect.gen(function* () {
        // The press's own message draws, so one that draws nothing starts a task later.
        if (writes === null) yield* Effect.promise(() => settled());
        else registry.set(said, writes);
        yield* nextDraw;
        landings.push(host.querySelector("p").textContent);
        landed();
        return Component.noop;
      }),
  );
  const View = Html.component({
    name: "Landing",
    model: Schema.Null,
    message: Message,
    reads: { said: UiAtom.share(said, { name: "Said" }) },
  }).make({
    init: () => null,
    update: { Pressed: ($, { writes }) => $.run(Land.make({ writes })) },
    view: (h) =>
      h.div(
        h.p(h.reads.said),
        h.button.on("click", Message.Pressed({ writes: "after" })),
        h.button.on("click", Message.Pressed({ writes: null })),
      ),
  });
  const host = document.createElement("div");
  await hostKeyboard(t, View, undefined, host);
  const [draws, drawsNothing] = host.querySelectorAll("button");

  draws.click();
  assert.deepEqual(landings, []);
  await Promise.resolve().then(() => {});
  assert.deepEqual(landings, ["after"], "in the task of the press");

  const second = new Promise((resolve) => (landed = () => resolve(null)));
  drawsNothing.click();
  await second;
  assert.deepEqual(landings, ["after", "after"]);
});
