/* The Thread widget API (`/runtime/threads.js`): reactive readings, Command services (`OpenThread`, `ComposeThread`, `ThreadAction`), the
   `ThreadCards` outlet, and declarative `PrimaryThreadView` + `ThreadPart` outlets. */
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
import { defineTestWidget, seatWidgets } from "./test-widgets.mjs";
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
  PrimaryThreadView,
  ThreadAction,
  ThreadCards,
  ThreadMark,
  ThreadPart,
} from "/runtime/threads.js";
import { settled } from "./timing.mjs";
import { said, serveThreads } from "./seated-threads.mjs";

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
  seatWidgets([host]);
  document.body.append(host);

  const application = {
    startThread: (caller, cmd) => {
      calls.push(["start", [caller.id, cmd]]);
      return Promise.resolve({ id: "t1" });
    },
    replyFrom: (caller, reply) => {
      calls.push(["reply", [caller.id, reply]]);
      return Promise.resolve({ id: "m2" });
    },
    threadActions: {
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
      await runAction({
        kind: "start",
        text: "On datum",
        datum: "row:1",
        attempt: "a0",
      }),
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
        [
          "box",
          {
            text: "On datum",
            anchor: { element: "box", datum: "row:1" },
            attempt: "a0",
          },
        ],
      ],
      ["reply", ["box", { thread: "t1", text: "Reply", attempt: "a1" }]],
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

test("ThreadCards, PrimaryThreadView, and ThreadPart require no services and work in Scene tests", () =>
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
                  PrimaryThreadView({ ready: 0 }).pipe(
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
      .mounted(PrimaryThreadView({ ready: 0 }), {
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

// A package's reader view: its `PrimaryThreadView`, which hands it the threads and the
// opens Leaf asks for, and a whole thread's `ThreadPart` for the thread it shows. It
// echoes each token at once, or once its Ack is pressed where it `holds` its acks.
const ReaderMsg = UiSchema.TaggedEnum({
  GotEvent: { event: Schema.Any },
  Ack: {},
});
const readerView = (seen, { holds = false } = {}) =>
  Html.component({
    name: "ReaderHost",
    props: Schema.Struct(widgetProps),
    model: Schema.Struct({
      ready: Schema.Number,
      owed: Schema.Number,
      holding: Schema.Boolean,
      selected: Schema.NullOr(Schema.String),
      threads: Schema.Array(Schema.String),
    }),
    message: ReaderMsg,
  }).make({
    init: () => ({ ready: 0, owed: 0, holding: holds, selected: null, threads: [] }),
    update: {
      GotEvent: ($, { event }) => {
        seen.push(event);
        const echo = $.model.holding
          ? { owed: Math.max($.model.owed, event.token) }
          : { ready: Math.max($.model.ready, event.token) };
        return event._tag === "Open"
          ? $.evolve({ ...echo, selected: event.thread })
          : $.evolve({
              ...echo,
              threads: event.threads.map((thread) => thread.key),
              selected: $.model.selected ?? event.threads[0]?.key ?? null,
            });
      },
      Ack: ($) =>
        $.evolve({ holding: false, ready: Math.max($.model.ready, $.model.owed) }),
    },
    view: (h, model) =>
      drawRoot(h, (root) =>
        root.children(
          h.section
            .key("reader")
            .onMount(
              PrimaryThreadView({ ready: model.ready }).pipe(
                Mount.map((event) => ReaderMsg.GotEvent({ event })),
              ),
            )
            .children(
              h.button.attr("data-ack", "").on("click", ReaderMsg.Ack()),
              model.threads
                .filter((key) => key === model.selected)
                .map((key) =>
                  ThreadPart(h, { key, props: { kind: "thread", thread: key } }),
                ),
            ),
        ),
      ),
  });
// The acts the reader's thread cards take, standing still.
const cardCommands = {
  reply: {},
  reaction: {},
  placedAt: () => null,
  invalidate() {},
  reveal() {},
};
// The reader's registration, as the page's thread presenter takes it.
const readerApplication = (registered) => ({
  commands: cardCommands,
  registerThreadPresentation: (_owner, open) => {
    registered.push(open);
    return () => {};
  },
});
const reveal = (open, thread) =>
  open(thread, {
    part: "thread",
    message: null,
    signal: new AbortController().signal,
  });

test("PrimaryThreadView tells its view each thread, and an open lands once the view has drawn its part", async () => {
  serveThreads("reader-notes", [
    { messages: [said("rp1", "reader-notes", { text: "First thread" })] },
    { messages: [said("rp2", "reader-notes", { text: "Second thread" })] },
  ]);
  const seen = [];
  const registered = [];
  await withMounted(readerApplication(registered), async () => {
    const { el, close } = mountWidget(nextTag(), "parts-reader", readerView(seen));
    try {
      await settled();
      assert.equal(registered.length, 1);
      const told = seen.findLast(({ _tag }) => _tag === "Threads");
      assert.deepEqual(
        told.threads.map(({ id }) => id),
        ["rp1", "rp2"],
      );
      const card = (id) =>
        el().querySelector(`.lf-page-thread[data-lf-thread="${id}"]`);
      assert.ok(card("rp1"), "the view's ThreadPart draws the thread's card");
      // The open resolves once the view has laid out the thread it asked for, in the
      // flush that drew its card.
      await reveal(registered[0], told.threads[1].key);
      assert.ok(card("rp2"));
      assert.equal(card("rp1"), null);
    } finally {
      close();
    }
  });
});

test("PrimaryThreadView holds an open until the view echoes its token, and tells it of edited words", async () => {
  const [thread] = serveThreads("held-notes", [
    { messages: [said("rh1", "held-notes", { text: "first" })] },
  ]);
  const seen = [];
  const registered = [];
  await withMounted(readerApplication(registered), async () => {
    const view = readerView(seen, { holds: true });
    const { el, close } = mountWidget(nextTag(), "ready-reader", view);
    try {
      await settled();
      let opened = false;
      const open = reveal(registered[0], thread.key).then(() => {
        opened = true;
      });
      await settled();
      assert.equal(opened, false, "the open waits for the view's layout");
      assert.equal(seen.at(-1)._tag, "Open");
      // Echoing the token resolves the open even where no ThreadPart changed.
      /** @type {HTMLElement} */ (el().querySelector("[data-ack]")).click();
      await open;
      // Words edited under the same message key come to the view as threads anew.
      const before = seen.filter(({ _tag }) => _tag === "Threads").length;
      serveThreads("held-notes", [
        { messages: [said("rh1", "held-notes", { text: "edited words" })] },
      ]);
      await settled();
      const told = seen.filter(({ _tag }) => _tag === "Threads");
      assert.equal(told.length, before + 1);
      assert.equal(told.at(-1).threads[0].turns[0].text, "edited words");
    } finally {
      close();
    }
  });
});
