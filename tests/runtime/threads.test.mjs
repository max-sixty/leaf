/* The Thread widget API (`/runtime/threads.js`): portable offline behavior, reactive
   readings, Command services (`OpenThread`, `ComposeThread`, `ThreadAction`), inline
   `ThreadCards`, and declarative `PrimaryReader` + `ThreadPart` outlets. */
import assert from "node:assert/strict";
import test from "node:test";
import { Locator } from "effect/ui/testing";
import { HtmlScene } from "effect/ui/html/testing";
import {
  Component,
  Effect,
  Html,
  Mount,
  Schema,
  UiSchema,
} from "/vendor/effect-ui.js";
import { defineWidget, widgetProps } from "/runtime/effect-widget.js";
import "/runtime/host/widget-seat.js";
import { mountTree, walkSource } from "/runtime/readings/authored-tree.js";
import { adoptRegistry } from "/runtime/state/registry.js";
import { readAtom } from "/runtime/base/state-atom.js";
import { setMounted } from "/runtime/host/mounted.js";
import { leafServices } from "/runtime/host/leaf-services.js";
import {
  ComposeThread,
  OpenThread,
  PrimaryReader,
  ThreadAction,
  ThreadCards,
  ThreadPart,
  readThreads,
} from "/runtime/threads.js";

const settled = () => new Promise((resolve) => setTimeout(resolve, 25));

let tagCount = 0;
const nextTag = () => `lf-threads-test-${++tagCount}`;
const testModules = {};

const mountWidget = (tag, id, Comp) => {
  testModules[tag] = `widgets/${tag}.js`;
  adoptRegistry({
    $layer: { generation: `threads-${tag}` },
    $modules: { ...testModules },
    [tag]: {},
  });
  defineWidget(tag, Comp);
  const holder = document.createElement("div");
  document.body.append(holder);
  const tpl = document.createElement("template");
  tpl.innerHTML = `<${tag} id="${id}"></${tag}>`;
  const tree = mountTree(holder, walkSource(tpl.content));
  return {
    el: /** @type {HTMLElement} */ (holder.querySelector(tag)),
    close() {
      tree.close();
      holder.remove();
    },
  };
};

const withMounted = async (application, run) => {
  setMounted(application);
  try {
    return await run();
  } finally {
    setMounted(null);
  }
};

test("readThreads returns an empty offline reading off Leaf", () => {
  setMounted(null);
  const page = readThreads(readAtom);
  assert.equal(page.phase, "offline");
  assert.deepEqual(page.threads, []);
  assert.equal(page.composing, null);
  assert.equal(page.commentable, false);

  const box = document.createElement("div");
  const other = document.createElement("div");
  const scoped = readThreads(readAtom, box);
  assert.equal(scoped.phase, "offline");
  assert.deepEqual(scoped.threads, []);
  assert.equal(scoped.places.size, 0);
  assert.equal(scoped.outdated.size, 0);
  assert.equal(scoped.composing, null);
  assert.equal(scoped.commentable, false);
  // Offline region collections are isolated per read so a caller cannot leak mutations.
  /** @type {Map<string, Element>} */ (scoped.places).set("t1", box);
  /** @type {Set<string>} */ (scoped.outdated).add("t1");
  assert.equal(readThreads(readAtom, other).places.size, 0);
  assert.equal(readThreads(readAtom, other).outdated.size, 0);
});

test("ThreadAction gates mutations on offlineInteractive before enqueuing", async () => {
  const calls = [];
  const host = document.createElement("div");
  host.id = "box";

  const makeApp = (offlineInteractive) => ({
    offlineInteractive,
    startThread: (cmd) => {
      calls.push(["start", cmd]);
      return { key: "k1", delivery: Promise.resolve({ id: "t1" }) };
    },
    datumAnchorFor: (_el, datum) => ({ section: "box", datum }),
    threadActions: {
      reply: (...args) => {
        calls.push(["reply", args]);
        return Promise.resolve({ id: "m2" });
      },
      edit: (...args) => {
        calls.push(["edit", args]);
        return Promise.resolve({ id: "e1" });
      },
      setResolved: (...args) => {
        calls.push(["resolve", args]);
        return Promise.resolve({ id: "r1" });
      },
      setReaction: (...args) => {
        calls.push(["react", args]);
        return Promise.resolve(null);
      },
    },
  });

  const runAction = (action) =>
    Effect.runPromise(
      Effect.flatMap(ThreadAction, (invoke) => invoke({ action })).pipe(
        leafServices(host),
      ),
    );

  // Interactive static export: never calls startThread / threadActions.
  await withMounted(makeApp(true), async () => {
    assert.equal(await runAction({ kind: "start", text: "Hi" }), "unrecorded");
    assert.equal(
      await runAction({ kind: "reply", thread: "t1", text: "Yo" }),
      "unrecorded",
    );
    assert.equal(
      await runAction({
        kind: "edit",
        thread: "t1",
        message: "m1",
        text: "Updated",
        base: "m1",
      }),
      "unrecorded",
    );
    assert.equal(
      await runAction({ kind: "resolve", thread: "t1", resolved: true }),
      "unrecorded",
    );
    assert.equal(
      await runAction({
        kind: "react",
        thread: "t1",
        message: "m1",
        emoji: "👍",
        on: true,
      }),
      "unrecorded",
    );
    assert.deepEqual(calls, []);
  });

  // Live host: routes all 5 actions with exact arguments and delivery mapping.
  await withMounted(makeApp(false), async () => {
    assert.equal(
      await runAction({ kind: "start", text: "On datum", datum: "row:1" }),
      "admitted",
    );
    assert.equal(
      await runAction({
        kind: "reply",
        thread: "t1",
        text: "Reply",
        attempt: "a1",
      }),
      "admitted",
    );
    assert.equal(
      await runAction({
        kind: "edit",
        thread: "t1",
        message: "m1",
        text: "Fixed",
        base: "v2",
      }),
      "admitted",
    );
    assert.equal(
      await runAction({ kind: "resolve", thread: "t1", resolved: true }),
      "admitted",
    );
    assert.equal(
      await runAction({
        kind: "react",
        thread: "t1",
        message: "m1",
        emoji: "👍",
        on: true,
      }),
      "refused",
    );
    assert.deepEqual(calls, [
      [
        "start",
        { text: "On datum", anchor: { section: "box", datum: "row:1" } },
      ],
      ["reply", ["t1", "Reply", { attempt: "a1" }]],
      ["edit", ["t1", "m1", "Fixed", { base: "v2" }]],
      ["resolve", ["t1", true]],
      ["react", ["t1", "m1", "👍", true]],
    ]);
  });
});

test("OpenThread and ComposeThread forward exact arguments to the mounted host", async () => {
  const opened = [];
  const composed = [];
  const host = document.createElement("div");
  host.id = "panel-widget";

  await withMounted(
    {
      openThread: (thread, opts) => {
        opened.push([thread, opts]);
        return Promise.resolve(null);
      },
      composeThread: (owner, datum) => {
        composed.push([owner, datum]);
        return true;
      },
    },
    async () => {
      await Effect.runPromise(
        Effect.flatMap(OpenThread, (invoke) =>
          invoke({ thread: "t1", part: "reply" }),
        ).pipe(leafServices(host)),
      );
      await Effect.runPromise(
        Effect.flatMap(OpenThread, (invoke) =>
          invoke({ thread: "t1", message: "m2" }),
        ).pipe(leafServices(host)),
      );
      await Effect.runPromise(
        Effect.flatMap(ComposeThread, (invoke) => invoke({})).pipe(
          leafServices(host),
        ),
      );
      await Effect.runPromise(
        Effect.flatMap(ComposeThread, (invoke) =>
          invoke({ datum: "row:3" }),
        ).pipe(leafServices(host)),
      );
    },
  );

  assert.deepEqual(opened, [
    ["t1", { part: "reply" }],
    ["t1", { message: "m2" }],
  ]);
  assert.deepEqual(composed, [
    [host, undefined],
    [host, "row:3"],
  ]);
});

test("ThreadCards registers, updates, and unregisters synchronously on unmount", async () => {
  const events = [];
  const tag = nextTag();
  const Msg = UiSchema.TaggedEnum({
    Swap: {
      datum: Schema.optional(Schema.String),
      hold: Schema.optional(Schema.String),
    },
    Hide: {},
  });
  const Comp = Html.component({
    name: "SeatHost",
    props: Schema.Struct(widgetProps),
    model: Schema.Struct({
      show: Schema.Boolean,
      datum: Schema.optional(Schema.String),
      hold: Schema.optional(Schema.String),
    }),
    message: Msg,
  }).make({
    init: () => ({ show: true, datum: "line:1", hold: "Send & pause" }),
    update: {
      Swap: ($, { datum, hold }) => $.evolve({ datum, hold }),
      Hide: ($) => $.evolve({ show: false }),
    },
    view: (h, model) =>
      h.div.children(
        h.button
          .attr("data-swap", "")
          .on("click", Msg.Swap({ datum: "line:2" })),
        h.button.attr("data-hide", "").on("click", Msg.Hide()),
        model.show
          ? ThreadCards(h, {
              key: "seat",
              props: {
                ...(model.datum !== undefined && { datum: model.datum }),
                ...(model.hold !== undefined && { hold: model.hold }),
              },
            })
          : h.div.key("empty"),
      ),
  });

  await withMounted(
    {
      registerThreadSeat: (owner, seat) => {
        events.push([
          "register",
          owner.id,
          seat.datum,
          seat.hold,
          seat.outlet.isConnected,
        ]);
        return {
          update: (next) => events.push(["update", next.datum, next.hold]),
          unregister: () =>
            events.push(["unregister", seat.outlet.isConnected]),
        };
      },
      releaseThreadSeats: () => {},
    },
    async () => {
      const { el, close } = mountWidget(tag, "seat-widget", Comp);
      try {
        await settled();
        assert.deepEqual(events, [
          ["register", "seat-widget", "line:1", "Send & pause", true],
        ]);
        /** @type {HTMLElement} */ (el.querySelector("[data-swap]")).click();
        await settled();
        assert.deepEqual(events.at(-1), ["update", "line:2", null]);
        /** @type {HTMLElement} */ (el.querySelector("[data-hide]")).click();
        await settled();
        // Mount finalizer runs synchronously BEFORE Effect UI removes the node.
        assert.deepEqual(events.at(-1), ["unregister", true]);
      } finally {
        close();
      }
    },
  );
});

test("PrimaryReader declines page reveals synchronously, waits for layout commit, and nominates ThreadParts in DOM order", async () => {
  const tag = nextTag();
  let registeredSpec = null;
  const updates = [];
  const Msg = UiSchema.TaggedEnum({
    GotEvent: { event: Schema.Any },
    BumpRelease: {},
  });
  const Comp = Html.component({
    name: "ReaderHost",
    props: Schema.Struct(widgetProps),
    model: Schema.Struct({
      ready: Schema.Number,
      release: Schema.Number,
      selected: Schema.NullOr(Schema.String),
      threads: Schema.Array(Schema.String),
    }),
    message: Msg,
  }).make({
    init: () => ({ ready: 0, release: 0, selected: null, threads: [] }),
    update: {
      GotEvent: ($, { event }) =>
        event._tag === "Open"
          ? $.evolve({
              selected: event.thread,
              ready: Math.max($.model.ready, event.token),
            })
          : $.evolve({
              threads: event.threads.map((t) => t.key),
              selected: $.model.selected ?? event.threads[0]?.key ?? null,
              ready: Math.max($.model.ready, event.token),
            }),
      BumpRelease: ($) => $.evolve({ release: $.model.release + 1 }),
    },
    view: (h, model) =>
      h.section
        .onMount(
          PrimaryReader({ ready: model.ready, release: model.release }).pipe(
            Mount.map((event) => Msg.GotEvent({ event })),
          ),
        )
        .children(
          h.button.attr("data-bump", "").on("click", Msg.BumpRelease()),
          ...model.threads
            .filter((key) => key === model.selected)
            .map((key) =>
              h.div
                .key(key)
                .attr("data-part-key", key)
                .onMount(ThreadPart({ kind: "thread", thread: key })),
            ),
        ),
  });

  await withMounted(
    {
      registerThreadPresentation: (_owner, spec) => {
        registeredSpec = spec;
        return {
          primary: true,
          update: (opts) => {
            updates.push(opts ?? {});
            return Promise.resolve();
          },
          unregister: () => {},
        };
      },
      releaseThreadSeats: () => {},
    },
    async () => {
      const { el, close } = mountWidget(tag, "reader-widget", Comp);
      try {
        await settled();
        assert.ok(registeredSpec);

        // Synchronous decline when page claims the thread.
        assert.equal(
          registeredSpec.reveal("t1", {
            part: "thread",
            message: null,
            page: true,
            signal: new AbortController().signal,
          }),
          false,
        );

        // Initial render delivers Threads and waits for commit before nominating ThreadPart.
        const nominated = [];
        const collection = {
          phase: "ready",
          threads: [
            { key: "t1", resolved: null, turns: [{ key: "m1" }] },
            { key: "t2", resolved: null, turns: [{ key: "m2" }] },
          ],
        };
        const makeParts = () => ({
          signal: new AbortController().signal,
          thread: (key, outlet) =>
            nominated.push([
              "thread",
              key,
              outlet.getAttribute("data-part-key"),
            ]),
          message: (key, msg, outlet) =>
            nominated.push([
              "message",
              key,
              msg,
              outlet.getAttribute("data-part-key"),
            ]),
          reply: (key, outlet) =>
            nominated.push([
              "reply",
              key,
              outlet.getAttribute("data-part-key"),
            ]),
        });
        await registeredSpec.render(collection, makeParts());
        assert.deepEqual(nominated, [["thread", "t1", "t1"]]);

        // Reveal switches selection and waits for the new ThreadPart before returning.
        nominated.length = 0;
        await registeredSpec.reveal("t2", {
          part: "thread",
          message: null,
          page: false,
          signal: new AbortController().signal,
        });
        await registeredSpec.render(collection, makeParts());
        assert.deepEqual(nominated, [["thread", "t2", "t2"]]);

        // Advancing release explicitly asks presentation to release held thread news.
        updates.length = 0;
        /** @type {HTMLElement} */ (el.querySelector("[data-bump]")).click();
        await settled();
        assert.ok(updates.some((u) => u.release === true));
      } finally {
        close();
      }
    },
  );
});

test("ThreadCards, PrimaryReader, and ThreadPart require no services and work in Scene tests", () =>
  Effect.gen(function* () {
    const Msg = UiSchema.TaggedEnum({
      Opened: { thread: Schema.String },
    });
    const Comp = Html.component({
      name: "SceneThreads",
      model: Schema.Struct({ opened: Schema.NullOr(Schema.String) }),
      message: Msg,
    }).make({
      init: () => ({ opened: null }),
      update: { Opened: ($, { thread }) => $.evolve({ opened: thread }) },
      view: (h, model) =>
        h.div.children(
          h.span
            .key("opened")
            .attr("data-opened", "")
            .children(model.opened ?? ""),
          ThreadCards(h, { key: "seat", props: { datum: "d1" } }),
          h.section
            .key("reader")
            .onMount(
              PrimaryReader({ ready: 0 }).pipe(
                Mount.map((event) =>
                  event._tag === "Open"
                    ? Msg.Opened({ thread: event.thread })
                    : Component.noop,
                ),
              ),
            )
            .children(
              h.div
                .key("part")
                .onMount(ThreadPart({ kind: "thread", thread: "t1" })),
            ),
        ),
    });
    const scene = yield* HtmlScene.make(Comp, {});
    scene
      .expectMount(ThreadPart({ kind: "thread", thread: "t1" }))
      .mounted(PrimaryReader({ ready: 0 }), {
        _tag: "Open",
        token: 1,
        thread: "t1",
        part: "reply",
        message: null,
      })
      .expectNone();
    assert.equal(
      Locator.textOf(scene.get(Locator.attr("data-opened", ""))),
      "t1",
    );
  }).pipe(Effect.scoped, Effect.runSync));

test("PrimaryReader waits for ready token, emits edited threads, and avoids colon-prefix part collisions", async () => {
  const tag = nextTag();
  let registeredSpec = null;
  const seenEvents = [];
  const Msg = UiSchema.TaggedEnum({
    GotEvent: { event: Schema.Any },
    Ack: {},
  });
  const Comp = Html.component({
    name: "ReadyReaderHost",
    props: Schema.Struct(widgetProps),
    model: Schema.Struct({
      ready: Schema.Number,
      holdAck: Schema.Boolean,
      pendingToken: Schema.Number,
    }),
    message: Msg,
  }).make({
    init: () => ({ ready: 0, holdAck: true, pendingToken: 0 }),
    update: {
      GotEvent: ($, { event }) => {
        seenEvents.push(event);
        return $.model.holdAck
          ? $.evolve({
              pendingToken: Math.max($.model.pendingToken, event.token),
            })
          : $.evolve({ ready: Math.max($.model.ready, event.token) });
      },
      Ack: ($) =>
        $.evolve({
          holdAck: false,
          ready: Math.max($.model.ready, $.model.pendingToken),
        }),
    },
    view: (h, model) =>
      h.section
        .key("reader")
        .onMount(
          PrimaryReader({ ready: model.ready }).pipe(
            Mount.map((event) => Msg.GotEvent({ event })),
          ),
        )
        .children(
          h.button.attr("data-ack", "").on("click", Msg.Ack()),
          h.div
            .key("ab-msg")
            .onMount(
              ThreadPart({ kind: "message", thread: "a:b", message: "m1" }),
            ),
          h.div
            .key("a-thread")
            .onMount(ThreadPart({ kind: "thread", thread: "a" })),
        ),
  });

  await withMounted(
    {
      registerThreadPresentation: (_owner, spec) => {
        registeredSpec = spec;
        return { update: () => Promise.resolve(), unregister: () => {} };
      },
      releaseThreadSeats: () => {},
    },
    async () => {
      const { el, close } = mountWidget(tag, "ready-reader", Comp);
      try {
        await settled();
        assert.ok(registeredSpec);

        // Reveal stays pending until `ready` echoes its token (even across deferred commits).
        let revealDone = false;
        const abort = new AbortController();
        const revealPromise = Promise.resolve(
          registeredSpec.reveal("a", {
            part: "thread",
            message: null,
            page: false,
            signal: abort.signal,
          }),
        ).then(() => {
          revealDone = true;
        });
        await settled();
        assert.equal(revealDone, false);
        assert.equal(seenEvents.at(-1)._tag, "Open");

        // Echoing the token resolves the reveal even when no ThreadParts changed.
        /** @type {HTMLElement} */ (el.querySelector("[data-ack]")).click();
        await revealPromise;
        assert.equal(revealDone, true);

        // Colon-prefixed thread "a:b" message claim must NOT block whole-thread "a".
        const nominated = [];
        const makeParts = () => ({
          signal: new AbortController().signal,
          thread: (key) => nominated.push(["thread", key]),
          message: (key, msg) => nominated.push(["message", key, msg]),
          reply: (key) => nominated.push(["reply", key]),
        });
        const tAB1 = {
          key: "a:b",
          resolved: false,
          turns: [{ key: "m1", text: "first" }],
        };
        const tA = {
          key: "a",
          resolved: false,
          turns: [{ key: "m0", text: "root" }],
        };
        await registeredSpec.render(
          { phase: "live", threads: [tAB1, tA] },
          makeParts(),
        );
        assert.deepEqual(nominated, [
          ["message", "a:b", "m1"],
          ["thread", "a"],
        ]);

        // Editing message text under the SAME message key emits a fresh Threads event.
        const beforeCount = seenEvents.filter(
          (e) => e._tag === "Threads",
        ).length;
        const tAB2 = {
          key: "a:b",
          resolved: false,
          turns: [{ key: "m1", text: "edited words" }],
        };
        await registeredSpec.render(
          { phase: "live", threads: [tAB2, tA] },
          makeParts(),
        );
        const afterEvents = seenEvents.filter((e) => e._tag === "Threads");
        assert.equal(afterEvents.length, beforeCount + 1);
        assert.equal(
          afterEvents.at(-1).threads[0].turns[0].text,
          "edited words",
        );
      } finally {
        close();
      }
    },
  );
});
