/* The Thread widget API (`/runtime/leaf.js`): reactive readings, Command services (`OpenThread`, `ComposeThread`, `ThreadAction`), the
   `ThreadCards` outlet, and declarative `PrimaryThreadView` + `ThreadPart` outlets. */
import assert from "node:assert/strict";
import test from "node:test";
import { Locator } from "effect/ui/testing";
import { HtmlScene } from "effect/ui/html/testing";
import {
  Atom,
  Component,
  Effect,
  Html,
  Layer,
  Mount,
  Schema,
  UiAtom,
  UiSchema,
} from "/vendor/effect-ui.js";
import {
  renderHost,
  widgetProps,
  ComposeThread,
  OpenThread,
  PrimaryThreadView,
  readThreads,
  ThreadAction,
  ThreadCards,
  ThreadMark,
  ThreadPart,
  Threads,
} from "/runtime/leaf.js";
import { defineTestWidget, seatWidgets } from "./test-widgets.mjs";
import { walkSource } from "/runtime/readings/authored-tree.js";
import { mountTree } from "./mount-tree.mjs";
import { adoptRegistry } from "/runtime/state/registry.js";
import { makeThreadActs, ThreadActions } from "/runtime/records/thread/actions.js";
import {
  attachChromePrimary,
  attachPrimary,
  primaryOwner,
} from "/runtime/records/thread/destination.js";
import { readerAt } from "/runtime/records/thread/primary-reader.js";
import { markControl, markOf, outletsOf } from "/runtime/records/thread/outlets.js";
import { readAtom } from "/runtime/base/state-atom.js";
import { getService, provideDocumentLayer } from "/runtime/base/document-context.js";
import { leafServices } from "/runtime/host/leaf-services.js";
import { deriveEventId } from "/runtime/shared/event-id.js";
import {
  applicationPresented,
  applicationState,
  whenApplicationPresented,
} from "/runtime/state/semantic-state.js";
import { prepareAuthoredMessage } from "/runtime/records/thread/messages.js";
import { answering } from "./acts.mjs";
import { settled } from "./timing.mjs";
import { said, serveThreads } from "./seated-threads.mjs";
import { servedGestureCases, servedState, servedThread } from "../served.mjs";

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
    Layer.succeed(
      ThreadActions,
      /** @type {any} */ ({ ...getService(ThreadActions), ...application }),
    ),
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
  host.innerHTML = '<div data-lf-projection data-lf-item="row:1">Row 1</div>';
  seatWidgets([host]);
  document.body.append(host);

  const application = {
    startThread: (caller, cmd) => {
      calls.push(["start", [caller.id, cmd]]);
      return Promise.resolve({ id: "t1" });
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
      await runAction({
        kind: "start",
        text: "On datum",
        item: "row:1",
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
            anchor: { element: "box", item: "row:1" },
            attempt: "a0",
          },
        ],
      ],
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
        Effect.flatMap(ComposeThread, (invoke) => invoke({ item: "row:3" })).pipe(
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
      item: Schema.optional(Schema.String),
      hold: Schema.optional(Schema.String),
    },
    Hide: {},
  });
  const Comp = Html.component({
    name: "SeatHost",
    props: Schema.Struct(widgetProps),
    model: Schema.Struct({
      show: Schema.Boolean,
      item: Schema.optional(Schema.String),
      hold: Schema.optional(Schema.String),
    }),
    message: Msg,
  }).make({
    init: () => ({ show: true, item: "line:1", hold: "Send & pause" }),
    update: {
      Swap: ($, { item, hold }) => $.evolve({ item, hold }),
      Hide: ($) => $.evolve({ show: false }),
    },
    view: (h, model) =>
      renderHost(h, (root) =>
        root.children(
          h.div.children(
            h.button.attr("data-swap", "").on("click", Msg.Swap({ item: "line:2" })),
            h.button.attr("data-hide", "").on("click", Msg.Hide()),
            model.show
              ? ThreadCards(h, {
                  key: "seat",
                  props: {
                    ...(model.item !== undefined && { item: model.item }),
                    ...(model.hold !== undefined && { hold: model.hold }),
                  },
                })
              : h.div.key("empty"),
          ),
        ),
      ),
  });
  const offered = () =>
    [...outletsOf(readAtom, "seat-widget").values()].map(({ outlet, item, hold }) => [
      document.getElementById(outlet)?.closest(tag) ? "drawn" : outlet,
      item,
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
        renderHost(h, (root) =>
          root.children(
            h.div.children(
              h.span
                .key("opened")
                .attr("data-opened", "")
                .children(model.opened ?? ""),
              ThreadCards(h, { key: "seat", props: { item: "d1" } }),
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
      renderHost(h, (root) =>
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
              threads: event.threads.map((thread) => thread.id),
              selected: $.model.selected ?? event.threads[0]?.id ?? null,
            });
      },
      Ack: ($) =>
        $.evolve({ holding: false, ready: Math.max($.model.ready, $.model.owed) }),
    },
    view: (h, model) =>
      renderHost(h, (root) =>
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
      await reveal(registered[0], told.threads[1].id);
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
      const open = reveal(registered[0], thread.id).then(() => {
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

test("readThreads exposes deeply frozen threads, message bodies, and keys that outlive pending admission", () => {
  const { registry } = servedGestureCases();
  adoptRegistry({ ...registry, $layer: { identity: "threads-frozen" } });
  const deepFrozen = (value) =>
    !value ||
    typeof value !== "object" ||
    (Object.isFrozen(value) && Object.values(value).every(deepFrozen));
  const question = said("q-frozen", "notes", { text: "**Decision**" });
  const answer = {
    ...said("a-frozen", "notes", {
      author: "agent",
      seq: 2,
      text:
        "Choose a direction.\n\n" +
        '<lf-options id="direction"><lf-option id="north">North</lf-option><lf-option id="south">South</lf-option></lf-options>',
    }),
    html: true,
  };
  const preparedAnswer = prepareAuthoredMessage(answer, "q-frozen");
  const preparedQuestion = prepareAuthoredMessage(question, "q-frozen");
  const messageBodies = new Map([
    [
      "q-frozen",
      new Map([
        [question.id, preparedQuestion.body],
        [answer.id, preparedAnswer.body],
      ]),
    ],
  ]);
  applicationState.identify(1);
  assert.ok(
    applicationState.adopt(
      servedState({
        browser: {
          views: {
            1: {
              thread: {
                threads: [servedThread([question, answer])],
              },
            },
          },
        },
      }),
      {
        ...applicationState.peek().document,
        registry: { ...registry, $layer: { identity: "threads-frozen" } },
        messageBodies,
      },
    ),
  );
  const collection = readThreads(readAtom);
  assert.equal(deepFrozen(collection), true);
  assert.equal(collection.threads, readThreads(readAtom).threads);
  assert.equal(JSON.stringify(collection).includes('"html"'), false);
  assert.equal(collection.threads[0].msgs[0].text, "**Decision**");
  assert.equal(collection.threads[0].msgs[0].body.text.trim(), "Decision");
  assert.equal(collection.threads[0].msgs[1].body.kind, "authored");
  assert.deepEqual(collection.threads[0].msgs[1].body.document, {
    thread: "q-frozen",
    message: "a-frozen",
  });
  assert.equal(collection.threads[0].msgs[1].body.text.includes("North"), true);

  // A pending comment already carries its durable attempt-derived id before admission.
  const expectedId = deriveEventId("pending-key-survives");
  applicationState.enqueue(
    {
      kind: "comment",
      author: "user",
      revision: 1,
      attempt: "pending-key-survives",
      text: "Pending **words**",
    },
    "now",
  );
  const pending = readThreads(readAtom).threads.find((t) => t.root.pending);
  assert.ok(pending);
  assert.equal(pending.id, expectedId);
  assert.equal(pending.root.id, expectedId);

  const admittedMsg = {
    id: expectedId,
    attempt: "pending-key-survives",
    kind: "comment",
    author: "user",
    revision: 1,
    seq: 3,
    ts: "2026-03-01T12:01:00Z",
    text: "Pending **words**",
  };
  applicationState.adopt(
    servedState({
      events: [admittedMsg],
      browser: {
        views: {
          1: {
            thread: {
              threads: [servedThread([question, answer]), servedThread([admittedMsg])],
            },
          },
        },
      },
    }),
  );
  const admitted = readThreads(readAtom).threads.find((t) => t.id === expectedId);
  assert.ok(admitted);
  assert.equal(admitted.root.id, pending.root.id);
  assert.equal(admitted.id, pending.id);
  assert.equal(Boolean(admitted.root.pending), false);
});

test("makeThreadActs guards no-op actions, propagates attempts, withdraws reactions, and separates regions", async () => {
  const rootId = "acts-root";
  const agentId = "acts-agent";
  /** @type {any[]} */
  const posted = [];
  /** @type {any[]} */
  const withdrawn = [];
  let seq = 200;
  let resolved = null;
  let reacted = null;

  const reactRegistry = {
    $layer: { identity: "threads-acts" },
    $reactions: { emoji: ["👍", "👎"] },
  };
  adoptRegistry(reactRegistry);

  const publish = () => {
    const rootMsg = said(rootId, "acts-owner", { text: "Choose an approach.", seq: 1 });
    const agentMsg = said(agentId, "acts-owner", {
      author: "agent",
      text: "I propose one.",
      seq: 2,
    });
    const msgs = reacted ? [rootMsg, agentMsg, reacted] : [rootMsg, agentMsg];
    applicationState.adopt(
      servedState({
        browser: {
          views: {
            1: {
              thread: {
                threads: [
                  servedThread(msgs, {
                    ...(resolved ? { resolved } : {}),
                  }),
                ],
              },
            },
          },
        },
      }),
      {
        ...applicationState.peek().document,
        registry: reactRegistry,
      },
    );
  };

  applicationState.identify(1);
  publish();

  const acts = answering(makeThreadActs, {
    post: (event) => {
      posted.push(event);
      if (event.kind === "resolve") {
        resolved = { id: `res-${++seq}`, kind: "resolve", author: "user" };
        publish();
        return Promise.resolve(resolved);
      }
      if (event.kind === "reopen") {
        resolved = null;
        publish();
        return Promise.resolve({ id: `reopen-${++seq}`, kind: "reopen" });
      }
      if (event.kind === "reply" && event.emoji) {
        reacted = {
          id: `react-${++seq}`,
          kind: "reply",
          author: "user",
          parent: agentId,
          emoji: event.emoji,
          seq,
          ts: "2026-03-01T12:03:00Z",
        };
        publish();
        return Promise.resolve(reacted);
      }
      if (event.kind === "reply") {
        resolved = null;
        publish();
        return Promise.resolve({ id: `rep-${++seq}`, kind: "reply" });
      }
      return Promise.resolve({ id: `ev-${++seq}` });
    },
    withdraw: (candidate) => {
      withdrawn.push(candidate);
      reacted = null;
      publish();
      return Promise.resolve({ id: `undo-${++seq}`, kind: "undo" });
    },
    openPageThread: () => Promise.resolve(null),
    announce: () => {},
  });

  // 1. Guards on empty reply & reopening an already-open thread; attempt propagation.
  assert.equal(acts.reply(rootId, ""), null);
  assert.equal(acts.setResolved(rootId, false), null);
  assert.ok(await acts.reply(rootId, "Drafted", { attempt: "drafted-reply-attempt" }));
  assert.equal(posted.at(-1).attempt, "drafted-reply-attempt");
  assert.equal(posted.at(-1).parent, rootId);

  // 2. Resolve, reopen, resolve, and a reply that reopens.
  assert.ok(await acts.setResolved(rootId, true));
  assert.equal(acts.setResolved(rootId, true), null);
  assert.ok(await acts.setResolved(rootId, false));
  assert.ok(await acts.setResolved(rootId, true));
  assert.ok(await acts.reply(rootId, "Reopening reply"));
  assert.equal(readThreads(readAtom).threads[0].resolved, null);

  // 3. Reaction shows frozen choice, duplicate active sends nothing, active=false withdraws.
  assert.ok(await acts.setReaction(rootId, agentId, "👍", true));
  const choice = readThreads(readAtom).threads[0].msgs[1].reactions.choices[0];
  assert.equal(Boolean(choice.inForce), true);
  assert.equal(Object.isFrozen(choice), true);
  assert.equal(acts.setReaction(rootId, agentId, "👍", true), null);
  assert.ok(await acts.setReaction(rootId, agentId, "👍", false));
  assert.equal(withdrawn.length, 1);
  assert.equal(
    Boolean(readThreads(readAtom).threads[0].msgs[1].reactions.choices[0].inForce),
    false,
  );

  // 4. Readings share threads and keep empty region places apart.
  const r1 = readThreads(readAtom, document.createElement("div"));
  const r2 = readThreads(readAtom, document.createElement("div"));
  assert.equal(r1.threads, r2.threads);
  assert.notEqual(r1.places, r2.places);
  assert.equal(r1.places.size, 0);
  assert.equal(r2.places.size, 0);
});

test("a primary reader that fails releases primary ownership back to the panel", async () => {
  const panelHost = document.createElement("aside");
  document.body.append(panelHost);
  const detachChrome = attachChromePrimary({
    owner: panelHost,
    open: () => {},
    reader: readerAt(panelHost),
  });
  let shouldFail = false;
  const FailReader = Html.component({
    name: "FailingPrimaryReader",
    props: Schema.Struct(widgetProps),
    model: Schema.Null,
    message: Schema.Never,
    reads: {
      threads: UiAtom.share(
        Atom.make((get) => readThreads(get).threads.length),
        { name: "FailReader.count" },
      ),
    },
  }).make({
    init: () => null,
    update: {},
    view: (h) => {
      if (shouldFail) throw new Error("Deliberate primary failure");
      return renderHost(h, (root) =>
        root.children(
          h.section
            .key("reader")
            .onMount(
              PrimaryThreadView({ ready: 0 }).pipe(Mount.map(() => Component.noop)),
            )
            .children(h.span.children(String(h.reads.threads))),
        ),
      );
    },
  });
  const errors = [];
  const onError = (event) => {
    errors.push(event.error ?? event.message);
    event.stopImmediatePropagation();
    event.preventDefault();
  };
  window.addEventListener("error", onError, true);
  serveThreads("fail-reader-notes", [
    { messages: [said("fr1", "fail-reader-notes", { text: "First" })] },
  ]);
  try {
    await withMounted(
      {
        commands: cardCommands,
        registerThreadPresentation: (owner, open, keeps) =>
          attachPrimary({ owner, open, reader: readerAt(owner), keeps }),
        closeIn: () => {},
      },
      async () => {
        const mounted = mountWidget(nextTag(), "failing-reader", FailReader);
        try {
          await settled();
          assert.equal(primaryOwner(readAtom), mounted.el());
          shouldFail = true;
          serveThreads("fail-reader-notes", [
            { messages: [said("fr1", "fail-reader-notes", { text: "First" })] },
            { messages: [said("fr2", "fail-reader-notes", { text: "Second" })] },
          ]);
          await settled();
          assert.equal(mounted.el().hasAttribute("data-lf-failed"), true);
          assert.equal(primaryOwner(readAtom), panelHost);
          assert.ok(
            errors.some((e) => String(e).includes("Deliberate primary failure")),
          );
        } finally {
          mounted.close();
        }
      },
    );
  } finally {
    window.removeEventListener("error", onError, true);
    detachChrome();
    panelHost.remove();
  }
});

test("ThreadPart keeps a sent message DOM node across admission, draws agent progress as working words, and holds presentation until new thread parts draw", async () => {
  const seen = [];
  const registered = [];
  const FeedMsg = UiSchema.TaggedEnum({ GotEvent: { event: Schema.Any } });
  const FeedReader = Html.component({
    name: "FeedReader",
    props: Schema.Struct(widgetProps),
    model: Schema.Struct({
      ready: Schema.Number,
      threads: Schema.Array(
        Schema.Struct({ key: Schema.String, turns: Schema.Array(Schema.String) }),
      ),
    }),
    message: FeedMsg,
  }).make({
    init: () => ({ ready: 0, threads: [] }),
    update: {
      GotEvent: ($, { event }) => {
        seen.push(event);
        const ready = Math.max($.model.ready, event.token);
        return event._tag === "Threads"
          ? $.evolve({
              ready,
              threads: event.threads.map(({ id, turns }) => ({
                key: id,
                turns: turns.map((turn) => turn.id),
              })),
            })
          : $.evolve({ ready });
      },
    },
    view: (h, model) =>
      renderHost(h, (root) =>
        root.children(
          h.section
            .key("reader")
            .onMount(
              PrimaryThreadView({ ready: model.ready }).pipe(
                Mount.map((event) => FeedMsg.GotEvent({ event })),
              ),
            )
            .children(
              model.threads.flatMap(({ key, turns }) =>
                turns.map((turn) =>
                  ThreadPart(h, {
                    key: `${key}:${turn}`,
                    props: { kind: "message", thread: key, message: turn },
                  }),
                ),
              ),
            ),
        ),
      ),
  });

  // 1. Progress turn renders as working words, not as a .lf-msg.
  const opening = said("prog-root", "feed-notes", { text: "Keep it concise." });
  const step = {
    ...said("prog-step", "feed-notes", {
      author: "agent",
      seq: 2,
      text: "Counting the words.",
    }),
    progress: true,
  };
  serveThreads("feed-notes", [{ messages: [opening, step] }]);

  await withMounted(readerApplication(registered), async () => {
    const mounted = mountWidget(nextTag(), "feed-reader", FeedReader);
    try {
      await whenApplicationPresented();
      await settled();
      const working = mounted.el().querySelector(".lf-thread-working-words");
      assert.equal(working?.textContent?.trim(), "Counting the words");
      assert.equal(
        [...mounted.el().querySelectorAll(".lf-msg")].some((node) =>
          node.textContent?.includes("Counting"),
        ),
        false,
      );

      // 2. Pending message keeps the exact same .lf-msg DOM node and id once admitted.
      const expectedTurnId = deriveEventId("retain-node-attempt");
      applicationState.enqueue(
        {
          kind: "comment",
          author: "user",
          revision: 1,
          attempt: "retain-node-attempt",
          text: "Retain this turn",
        },
        "now",
      );
      await whenApplicationPresented();
      await settled();
      const pendingNode = mounted
        .el()
        .querySelector('.lf-msg[data-lf-attempt="retain-node-attempt"]');
      assert.ok(pendingNode);
      assert.equal(pendingNode.getAttribute("data-lf-event"), expectedTurnId);
      assert.equal(pendingNode.getAttribute("aria-busy"), "true");

      const admitted = {
        id: expectedTurnId,
        attempt: "retain-node-attempt",
        kind: "comment",
        author: "user",
        revision: 1,
        seq: 3,
        ts: "2026-03-01T12:02:00Z",
        text: "Retain this turn",
      };
      assert.ok(
        applicationState.adopt(
          servedState({
            events: [admitted],
            browser: {
              basis: { through_seq: 3 },
              views: {
                1: {
                  basis: { through_seq: 3 },
                  thread: {
                    threads: [servedThread([opening, step]), servedThread([admitted])],
                  },
                },
              },
            },
          }),
        ),
      );
      await whenApplicationPresented();
      await settled();
      const afterNode = mounted
        .el()
        .querySelector('.lf-msg[data-lf-attempt="retain-node-attempt"]');
      assert.equal(afterNode, pendingNode);
      assert.equal(afterNode?.isConnected, true);
      assert.equal(afterNode?.getAttribute("data-lf-event"), expectedTurnId);
      assert.equal(afterNode?.getAttribute("aria-busy"), null);

      // 3. A newly arriving thread holds applicationPresented() until the reader lays out its parts.
      const fresh = said("fresh-part-id", "feed-notes", {
        author: "agent",
        seq: 4,
        text: "Which size?",
      });
      assert.ok(
        applicationState.adopt(
          servedState({
            browser: {
              basis: { through_seq: 4 },
              views: {
                1: {
                  basis: { through_seq: 4 },
                  thread: {
                    threads: [
                      servedThread([opening, step]),
                      servedThread([admitted]),
                      servedThread([fresh]),
                    ],
                  },
                },
              },
            },
          }),
        ),
      );
      assert.equal(applicationPresented(), false);
      await whenApplicationPresented();
      assert.ok(mounted.el().querySelector('.lf-msg[data-lf-event="fresh-part-id"]'));
    } finally {
      for (const entry of applicationState.peek().unresolved)
        applicationState.refuse(entry.event.attempt);
      mounted.close();
    }
  });
});

test("Threads UiAtom updates on thread changes and stays quiet during reply draft edits", async () => {
  const { saveDraft, clearDraft } = await import("/runtime/records/drafts.js");
  let renders = 0;
  let lastReading = null;
  const ThreadWatcher = Html.component({
    name: "ThreadsAtomWatcher",
    props: Schema.Struct(widgetProps),
    model: Schema.Null,
    message: Schema.Never,
    reads: { threads: Threads },
  }).make({
    init: () => null,
    update: {},
    view: (h) => {
      renders += 1;
      lastReading = h.reads.threads;
      return renderHost(h, (root) =>
        root.children(
          h.span.children(`${h.reads.threads.phase}:${h.reads.threads.threads.length}`),
        ),
      );
    },
  });

  const adoptThreads = (seq, threads) => {
    applicationState.identify(1);
    applicationState.adopt(
      servedState({
        browser: {
          basis: { through_seq: seq },
          views: {
            1: {
              basis: { through_seq: seq },
              thread: { threads },
            },
          },
        },
      }),
    );
  };
  const first = servedThread([said("ta-1", "threads-atom-notes", { text: "First" })]);
  const second = servedThread([said("ta-2", "threads-atom-notes", { text: "Second" })]);
  adoptThreads(10, [first]);
  const mounted = mountWidget(nextTag(), "threads-atom-watcher", ThreadWatcher);
  const replyCtx = "reply:ta-1";
  try {
    await settled();
    assert.equal(mounted.el().textContent, "ready:1");
    assert.equal("drafted" in lastReading, false);
    assert.equal("composing" in lastReading, false);

    // Typing into a reply draft must not trigger a re-render of Threads subscribers.
    const rendersBeforeTyping = renders;
    saveDraft(replyCtx, "Drafting a reply");
    saveDraft(replyCtx, "Drafting a reply with more words");
    await settled();
    assert.equal(renders, rendersBeforeTyping);

    // Adding a thread updates Threads reactively.
    adoptThreads(11, [first, second]);
    await settled();
    assert.equal(mounted.el().textContent, "ready:2");
    assert.equal(renders, rendersBeforeTyping + 1);
  } finally {
    clearDraft(replyCtx);
    mounted.close();
  }
});
