/* The Thread widget API (`/runtime/threads.js`): reactive readings, Command services (`OpenThread`, `ComposeThread`, `ThreadAction`), the
   `ThreadCards` outlet, and declarative `PrimaryReader` + `ThreadPart` outlets. */
import assert from "node:assert/strict";
import test from "node:test";
import { Locator } from "effect/ui/testing";
import { HtmlScene } from "effect/ui/html/testing";
import {
  Component,
  Effect,
  Html,
  Layer,
  Mount,
  Schema,
  UiSchema,
} from "/vendor/effect-ui.js";
import { drawRoot, widgetProps } from "/runtime/effect-widget.js";
import { defineTestWidget } from "./test-widgets.mjs";
import "./boot.mjs";
import { walkSource } from "/runtime/readings/authored-tree.js";
import { mountTree } from "./mount-tree.mjs";
import { adoptRegistry } from "/runtime/state/registry.js";
import { ThreadActions } from "/runtime/records/thread/actions.js";
import { markControl, markOf, outletsOf } from "/runtime/records/thread/outlets.js";
import { readAtom } from "/runtime/base/state-atom.js";
import { provideDocumentLayer } from "/runtime/base/document-context.js";
import { leafServices } from "/runtime/host/leaf-services.js";
import {
  ComposeThread,
  OpenThread,
  PrimaryReader,
  ThreadAction,
  ThreadCards,
  ThreadMark,
  ThreadPart,
} from "/runtime/threads.js";
import { settled } from "./keyboard-host.mjs";

let tagCount = 0;
const nextTag = () => `lf-threads-test-${++tagCount}`;
const testModules = {};

const mountWidget = (tag, id, Comp) => {
  testModules[tag] = `widgets/${tag}.js`;
  adoptRegistry({
    $layer: { identity: `threads-${tag}` },
    $modules: { ...testModules },
    [tag]: {},
  });
  defineTestWidget(tag, Comp);
  const holder = document.createElement("div");
  document.body.append(holder);
  const tpl = document.createElement("template");
  tpl.innerHTML = `<${tag} id="${id}"></${tag}>`;
  const tree = mountTree(holder, walkSource(tpl.content));
  return {
    // The widget draws its element anew once its code arrives.
    el: () => /** @type {HTMLElement} */ (holder.querySelector(tag)),
    close() {
      tree.close();
      holder.remove();
    },
  };
};

const withMounted = async (application, run) => {
  const restore = provideDocumentLayer(
    document,
    Layer.succeed(ThreadActions, /** @type {any} */ (application)),
  );
  try {
    return await run();
  } finally {
    restore();
  }
};

test("ThreadAction routes each mutation with its exact arguments and delivery", async () => {
  const calls = [];
  // A widget whose tag declares bound data, and the datum a thread starts on, drawn as
  // its projection draws it.
  adoptRegistry({
    "lf-box": { inputs: { rows: { contract: "rows", source: "source" } } },
  });
  const host = document.createElement("lf-box");
  host.id = "box";
  host.innerHTML = '<div data-lf-projection data-lf-datum="row:1">Row 1</div>';
  document.body.append(host);

  const application = {
    startThread: (cmd) => {
      calls.push(["start", cmd]);
      return { key: "k1", delivery: Promise.resolve({ id: "t1" }) };
    },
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
  };

  const runAction = (action) =>
    Effect.runPromise(
      Effect.flatMap(ThreadAction, (invoke) => invoke({ action })).pipe(
        leafServices(host),
      ),
    );

  await withMounted(application, async () => {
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
      ["start", { text: "On datum", anchor: { element: "box", datum: "row:1" } }],
      ["reply", ["t1", "Reply", { attempt: "a1" }]],
      ["edit", ["t1", "m1", "Fixed", { base: "v2" }]],
      ["resolve", ["t1", true]],
      ["react", ["t1", "m1", "👍", true]],
    ]);
  });
  host.remove();
});

test("OpenThread and ComposeThread forward exact arguments to the mounted host", async () => {
  const opened = [];
  const composed = [];
  const host = document.createElement("div");
  host.id = "panel-widget";

  await withMounted(
    {
      threadActions: {
        open: (thread, opts) => {
          opened.push([thread, opts]);
          return Promise.resolve(null);
        },
      },
      composeThread: (caller, datum) => {
        composed.push([caller.id, datum]);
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
        Effect.flatMap(ComposeThread, (invoke) => invoke({})).pipe(leafServices(host)),
      );
      await Effect.runPromise(
        Effect.flatMap(ComposeThread, (invoke) => invoke({ datum: "row:3" })).pipe(
          leafServices(host),
        ),
      );
    },
  );

  assert.deepEqual(opened, [
    ["t1", { part: "reply" }],
    ["t1", { message: "m2" }],
  ]);
  assert.deepEqual(composed, [
    ["panel-widget", undefined],
    ["panel-widget", "row:3"],
  ]);
});

test("ThreadCards offers its outlet while the widget draws it", async () => {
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
      drawRoot(h, (root) =>
        root.children(
          h.div.children(
            h.button.attr("data-swap", "").on("click", Msg.Swap({ datum: "line:2" })),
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
        ),
      ),
  });
  const offered = () =>
    [...outletsOf(readAtom, "seat-widget").values()].map(({ outlet, datum, hold }) => [
      document.getElementById(outlet)?.closest(tag) ? "drawn" : outlet,
      datum,
      hold,
    ]);

  await withMounted({}, async () => {
    const { el, close } = mountWidget(tag, "seat-widget", Comp);
    try {
      await settled();
      assert.deepEqual(offered(), [["drawn", "line:1", "Send & pause"]]);
      /** @type {HTMLElement} */ (el().querySelector("[data-swap]")).click();
      await settled();
      assert.deepEqual(offered(), [["drawn", "line:2", null]]);
      /** @type {HTMLElement} */ (el().querySelector("[data-hide]")).click();
      await settled();
      assert.deepEqual(
        offered(),
        [],
        "an outlet the widget stops drawing is offered no more",
      );
    } finally {
      close();
    }
    assert.equal(outletsOf(readAtom, "seat-widget").size, 0);
  });
});

test("PrimaryReader waits for the widget's commit, and its view's ThreadParts offer their outlets", async () => {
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
      drawRoot(h, (root) =>
        root.children(
          h.section
            .onMount(
              PrimaryReader({ ready: model.ready, release: model.release }).pipe(
                Mount.map((event) => Msg.GotEvent({ event })),
              ),
            )
            .children(
              h.button.attr("data-bump", "").on("click", Msg.BumpRelease()),
              model.threads
                .filter((key) => key === model.selected)
                .map((key) =>
                  ThreadPart(h, { key, props: { kind: "thread", thread: key } }),
                ),
            ),
        ),
      ),
  });

  await withMounted(
    {
      registerThreadPresentation: (_owner, spec) => {
        registeredSpec = spec;
        return {
          primary: true,
          update: (opts) => void updates.push(opts ?? {}),
          read: () => null,
          paint: () => Promise.resolve(),
          unregister: () => {},
        };
      },
    },
    async () => {
      const { el, close } = mountWidget(tag, "reader-widget", Comp);
      try {
        await settled();
        assert.ok(registeredSpec);

        // The threads the reader holds reach the widget, whose view draws the part it
        // shows, which offers its outlet.
        const offered = () =>
          registeredSpec
            .parts(readAtom)
            .map(({ outlet, part, thread }) => [
              part,
              thread,
              el().contains(document.getElementById(outlet)),
            ]);
        registeredSpec.held({
          phase: "ready",
          threads: [
            { key: "t1", resolved: null, turns: [{ key: "m1" }] },
            { key: "t2", resolved: null, turns: [{ key: "m2" }] },
          ],
        });
        await settled();
        assert.deepEqual(offered(), [["thread", "t1", true]]);

        // Reveal switches selection and returns once the widget has drawn its part.
        await registeredSpec.reveal("t2", {
          part: "thread",
          message: null,
          signal: new AbortController().signal,
        });
        assert.deepEqual(offered(), [["thread", "t2", true]]);

        // Advancing release explicitly asks presentation to release held thread news.
        updates.length = 0;
        /** @type {HTMLElement} */ (el().querySelector("[data-bump]")).click();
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
        drawRoot(h, (root) =>
          root.children(
            h.div.children(
              h.span
                .key("opened")
                .attr("data-opened", "")
                .children(model.opened ?? ""),
              ThreadCards(h, { key: "seat", props: { datum: "d1" } }),
              ThreadMark(h, { key: "mark", props: {} }),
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
                  ThreadPart(h, {
                    key: "part",
                    props: { kind: "thread", thread: "t1" },
                  }),
                ),
            ),
          ),
        ),
    });
    const scene = yield* HtmlScene.make(Comp, {});
    scene
      .mounted(PrimaryReader({ ready: 0 }), {
        _tag: "Open",
        token: 1,
        thread: "t1",
        part: "reply",
        message: null,
      })
      .expectNone();
    assert.equal(Locator.textOf(scene.get(Locator.attr("data-opened", ""))), "t1");
  }).pipe(Effect.scoped, Effect.runSync));

test("ThreadMark draws a Comment button when commentable, routes mark presses through pressMark before ComposeThread, and registers its mark outlet", async () => {
  const calls = [];
  const markPresses = [];
  let handled = false;
  const tag = nextTag();
  const Comp = Html.component({
    name: "MarkHost",
    props: Schema.Struct(widgetProps),
    model: Schema.Null,
    message: Schema.Never,
  }).make({
    init: () => null,
    update: {},
    view: (h) =>
      drawRoot(h, (root) =>
        root.children(
          ThreadMark(h, { key: "comment", props: { class: "host-comment" } }),
        ),
      ),
  });
  await withMounted(
    {
      readThreads: (_get, id) => ({ commentable: Boolean(id) }),
      pressMark: (widget) => {
        markPresses.push(widget);
        return handled;
      },
      composeThread: (caller, datum) => {
        calls.push([caller.id, datum ?? null]);
      },
    },
    async () => {
      const named = mountWidget(tag, "mark-widget", Comp);
      try {
        await settled();
        const offer = markOf(readAtom, "mark-widget");
        assert.ok(offer);
        const button = named.el().querySelector(".host-comment");
        assert.ok(button instanceof HTMLButtonElement);
        assert.equal(markControl(null, offer.outlet), button);
        button.click();
        await settled();
        assert.deepEqual(markPresses, ["mark-widget"]);
        assert.deepEqual(calls, [["mark-widget", null]]);
        handled = true;
        button.click();
        await settled();
        assert.deepEqual(markPresses, ["mark-widget", "mark-widget"]);
        assert.deepEqual(calls, [["mark-widget", null]]);
      } finally {
        named.close();
      }
      assert.equal(markOf(readAtom, "mark-widget"), null);

      const unnamed = mountWidget(tag, "", Comp);
      try {
        await settled();
        assert.equal(unnamed.el().querySelector(".host-comment"), null);
      } finally {
        unnamed.close();
      }
    },
  );
});

test("PrimaryReader waits for ready token and emits edited threads", async () => {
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
      drawRoot(h, (root) =>
        root.children(
          h.section
            .key("reader")
            .onMount(
              PrimaryReader({ ready: model.ready }).pipe(
                Mount.map((event) => Msg.GotEvent({ event })),
              ),
            )
            .children(
              h.button.attr("data-ack", "").on("click", Msg.Ack()),
              ThreadPart(h, {
                key: "ab-msg",
                props: { kind: "message", thread: "a:b", message: "m1" },
              }),
              ThreadPart(h, {
                key: "a-thread",
                props: { kind: "thread", thread: "a" },
              }),
            ),
        ),
      ),
  });

  await withMounted(
    {
      registerThreadPresentation: (_owner, spec) => {
        registeredSpec = spec;
        return {
          update: () => {},
          read: () => null,
          paint: () => Promise.resolve(),
          unregister: () => {},
        };
      },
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
            signal: abort.signal,
          }),
        ).then(() => {
          revealDone = true;
        });
        await settled();
        assert.equal(revealDone, false);
        assert.equal(seenEvents.at(-1)._tag, "Open");

        // Echoing the token resolves the reveal even when no ThreadParts changed.
        /** @type {HTMLElement} */ (el().querySelector("[data-ack]")).click();
        await revealPromise;
        assert.equal(revealDone, true);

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
        registeredSpec.held({ phase: "live", threads: [tAB1, tA] });
        await settled();
        assert.deepEqual(
          registeredSpec
            .parts(readAtom)
            .map(({ part, thread, message }) => [part, thread, message]),
          [
            ["message", "a:b", "m1"],
            ["thread", "a", null],
          ],
        );

        // Editing message text under the SAME message key emits a fresh Threads event.
        const beforeCount = seenEvents.filter((e) => e._tag === "Threads").length;
        const tAB2 = {
          key: "a:b",
          resolved: false,
          turns: [{ key: "m1", text: "edited words" }],
        };
        registeredSpec.held({ phase: "live", threads: [tAB2, tA] });
        await settled();
        const afterEvents = seenEvents.filter((e) => e._tag === "Threads");
        assert.equal(afterEvents.length, beforeCount + 1);
        assert.equal(afterEvents.at(-1).threads[0].turns[0].text, "edited words");
      } finally {
        close();
      }
    },
  );
});
