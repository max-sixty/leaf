import assert from "node:assert/strict";
import { seatWidgets } from "./test-widgets.mjs";
import test from "node:test";
import * as TestClock from "effect/testing/TestClock";
import { placeThreads } from "./boot.mjs";
import {
  boxesOnScreen,
  mountSeat,
  said,
  servedThreadAbout,
  serveThreads,
} from "./seated-threads.mjs";
import { defineTestWidget } from "./test-widgets.mjs";
import { provideDocumentLayer } from "/runtime/base/document-context.js";
import { CommandDispatch } from "/runtime/records/app-services.js";
import { Options } from "../../packages/default/widgets/lf-options.js";
import {
  authoredChange,
  prepareAuthoredMessage,
} from "/runtime/records/thread/messages.js";
import { stageAuthoredStates } from "/runtime/records/projection/authored.js";
import { stageWidgetDescriptors } from "/runtime/records/widget-descriptors.js";
import { servedGestureCases } from "../served.mjs";
import { effectTest } from "./effect-test.mjs";
import { turns } from "./timing.mjs";

import { Atom, Component, Effect, Html, Layer, Schema } from "/vendor/effect-ui.js";
import { ThreadCard } from "/runtime/records/thread/card.js";
import { seatLayer } from "/runtime/host/widget-seat.js";
import { mountChrome } from "./chrome-root.mjs";
import { getService } from "/runtime/base/document-context.js";
import { ThreadActions } from "/runtime/records/thread/actions.js";
import { documentRuntime } from "/runtime/base/effect-runtime.js";
import { createThreadDestinations } from "/runtime/records/thread/destination.js";
import { composeThread } from "/runtime/records/thread/surfaces.js";
import { reveal } from "/runtime/dom/widget-elements.js";
import {
  anchoredCommentBoxOutlet,
  widgetOutletsAtom,
  outletForThread,
} from "/runtime/records/thread/outlets.js";
import { pageScriptsRan } from "/runtime/state/page-source.js";
import { readAtom } from "/runtime/base/state-atom.js";
import { readThreadRecords } from "/runtime/state/thread/model.js";
import { beginReplyAt, dismissReply } from "/runtime/records/thread/replies.js";
import { showHeld } from "/runtime/records/thread/deferred-updates.js";
import { focusDestination } from "/runtime/dom/focus.js";
import { ServerClock } from "/runtime/state/clock.js";
import { applicationState } from "/runtime/state/semantic-state.js";
import { servedState } from "../served.mjs";
import { adoptRegistry } from "/runtime/state/registry.js";
import "./first-answer.mjs";

// The threads of `messages` about the element `section` names, as the publisher reads
// them, the first resolved by the user where `resolved`.
const threadsAbout = (section, messages, { resolved = false } = {}) =>
  readThreadRecords(
    [servedThreadAbout(section, messages, { resolved })],
    { registry: {}, descriptors: new Map(), messageBodies: new Map() },
    new Map(),
    [],
  );
// A thread of one comment about the element `section` names, as the publisher reads it.
const threadAbout = (id, section, options) =>
  threadsAbout(section, [said(id, section)], options)[0];
// What a surface asks of the page: an anchored comment box standing in no outlet, but for what
// `composition` says of it.
const surfaceCommands = (composition = {}) => ({
  composition: {
    outlet: () => null,
    open: () => {},
    ...composition,
  },
  reply: {},
  reaction: {},
  placedAt: () => null,
  invalidate() {},
  repaint: () => Promise.resolve(),
  reveal() {},
});
// An outlet drawn in `owner` and offered for the threads about it, or about `datum`, as
// `ThreadCards` draws and offers one: the element, its offer, and what withdraws it.
let outlets = 0;
function offeredOutlet(owner, { item = null, hold = null } = {}) {
  const outlet = document.createElement("div");
  outlet.id = `outlet-${++outlets}`;
  outlet.toggleAttribute("data-lf-thread-surface", true);
  owner.append(outlet);
  const offer = { outlet: outlet.id, item, hold };
  const seat = `seat-${outlet.id}`;
  const offers = (offers) =>
    documentRuntime.registry.set(widgetOutletsAtom(owner.id), { seat, offers });
  offers([offer]);
  return { outlet, offer, withdraw: () => offers([]) };
}
// Place `threads` and the comment box on `draft` as the page stands.
const placeOnPage = (threads, pending = null) => {
  pageScriptsRan.set(true);
  placeThreads({ threads, pending, saved: [] });
};

test("the outlet a widget offers for a target draws the threads on it, and the comment box with its hold", () => {
  const owner = document.createElement("section");
  owner.id = "offering-owner";
  owner.innerHTML = '<p data-lf-projection data-lf-item="row">Row</p>';
  document.body.append(owner);
  const own = threadAbout("on-owner", owner.id);
  const mine = offeredOutlet(owner, { hold: "Send & pause" });
  try {
    placeOnPage([own]);
    assert.equal(
      outletForThread(readAtom, own),
      mine.offer,
      "the widget's outlet seats it",
    );
    const box = { anchor: { element: owner.id }, about: null };
    placeOnPage([own], box.anchor);
    assert.equal(anchoredCommentBoxOutlet(readAtom, box)?.hold, "Send & pause");
    assert.equal(
      anchoredCommentBoxOutlet(readAtom, { ...box, about: own.id }),
      null,
      "a box about a thread stands in no outlet",
    );
    mine.withdraw();
    assert.equal(
      outletForThread(readAtom, own),
      null,
      "an outlet withdrawn seats nothing",
    );
    // An outlet offering a datum seats no thread on the widget itself.
    const row = offeredOutlet(owner, { item: "row" });
    assert.equal(outletForThread(readAtom, own), null);
    row.withdraw();
    // A revision's seat for the same widget takes over before the old one goes.
    const was = offeredOutlet(owner);
    const now = offeredOutlet(owner);
    was.withdraw();
    assert.equal(outletForThread(readAtom, own), now.offer);
    now.withdraw();
    assert.equal(outletForThread(readAtom, own), null);
  } finally {
    owner.remove();
  }
});

test("the thread the user is at follows the seat drawn beside them after they land", async () => {
  // A reading of the thread the user is at through `get` (records/thread/destination.js,
  // `threadHere`) follows which outlet draws each thread and each card it draws: an
  // outlet drawing the thread beside the element the user stands on after focus landed
  // there, and the outlet taken down, while focus stays where it was.
  const seat = await mountSeat("seated-after-landing", surfaceCommands());
  const owner = seat.owner;
  // Where the user stands, beside the widget's thread.
  const spot = document.createElement("button");
  document.body.append(spot);
  const destinations = createThreadDestinations({
    placeFirst: () => {},
    threadIdsAt: (_get, node) => (node === spot ? [thread?.id] : []),
  });
  let thread;
  let here;
  let id;
  const stops = [];
  try {
    spot.focus();
    [thread] = serveThreads(owner.id, [
      { messages: [said("seated-after-landing", owner.id)] },
    ]);
    stops.push(
      documentRuntime.registry.subscribe(
        Atom.make((get) => destinations.threadHere(get)),
        (drawn) => (here = drawn),
        { immediate: true },
      ),
      documentRuntime.registry.subscribe(
        Atom.make((get) => destinations.threadAtCurrentLocation(get)),
        (named) => (id = named),
        { immediate: true },
      ),
    );
    await turns();
    const drawn = owner.querySelector(".lf-page-thread");
    assert.ok(drawn);
    assert.equal(here, drawn);
    assert.equal(id, thread.id);
    seat.end();
    await turns();
    assert.equal(here, null, "an outlet taken down draws the thread nowhere");
  } finally {
    for (const stop of stops) stop();
    seat.end();
    spot.remove();
    applicationState.adopt(servedState());
  }
});

// An anchor names an id of the page, so a widget on the page takes a comment on itself
// or a row of its own, whatever a message drawn before it holds under the same ids, and
// a widget in a message takes none.
test("composeThread opens on the page widget that asks, or on the one row it draws for a datum, and on nothing else", () => {
  adoptRegistry({
    "lf-owner": { inputs: { rows: { contract: "rows", source: "source" } } },
  });
  const row = (/** @type {string} */ key) =>
    `<p data-lf-projection data-lf-item="${key}">${key}</p>`;
  document.body.innerHTML =
    `<div class="lf-chrome"><div class="lf-msg-body"><div data-lf-drawing="1">
      <lf-owner id="owner">${row("a")}${row("b")}</lf-owner></div></div></div>` +
    `<main><lf-owner id="owner">${row("a")}${row("twice")}${row("twice")}</lf-owner></main>`;
  seatWidgets(document.querySelectorAll("lf-owner"));
  const page = document.querySelector("main lf-owner");
  /** @type {any[]} */
  const opened = [];
  const asked = (
    /** @type {string | undefined} */ datum,
    /** @type {any} */ caller = {},
  ) => {
    opened.length = 0;
    const took = composeThread(
      { id: "owner", tag: "lf-owner", scope: { kind: "page" }, ...caller },
      datum,
      (target) => void opened.push(target),
    );
    assert.equal(took, opened.length === 1);
    return opened[0]?.element ?? null;
  };
  try {
    assert.equal(asked(undefined), page);
    assert.equal(asked("a"), page?.querySelector("p"));
    // A datum only the message's copy draws, one drawn twice, a widget with no id, and
    // the message's copy itself.
    const scope = { kind: "message", thread: "t", message: "m", drawing: "1" };
    for (const [datum, caller] of /** @type {const} */ ([
      ["b", {}],
      ["twice", {}],
      [undefined, { id: "" }],
      [undefined, { scope }],
      ["a", { scope }],
    ]))
      assert.equal(asked(datum, caller), null);
  } finally {
    document.body.replaceChildren();
  }
});

// A thread resolved while its reply is being written stays out of the seat's Resolved
// disclosure until the reply is put away, and folds into it then.
test("a resolved thread in a widget's seat folds once its reply is put away", async () => {
  const seat = await mountSeat("fold-owner", surfaceCommands());
  const owner = seat.owner;
  const folded = () =>
    Boolean(owner.querySelector('[data-lf-thread="t1"]')?.closest("details"));
  const [open] = serveThreads(owner.id, [{ messages: [said("t1", owner.id)] }]);
  try {
    await turns();
    beginReplyAt(owner.querySelector("leaf-text"));
    serveThreads(owner.id, [{ messages: [said("t1", owner.id)], resolved: true }]);
    await turns();
    assert.equal(folded(), false, "the reply being written keeps it out");
    dismissReply(open.key);
    await turns();
    assert.equal(folded(), true);
  } finally {
    seat.end();
  }
});

// A route to a resolved thread a widget seats opens the seat's Resolved disclosure to
// show it: the node the seat draws for the thread stands in the closed disclosure, the
// route's reveal opens it (dom/widget-elements.js, `reveal`), and the seat's next draw
// leaves it open.
test("a seat's Resolved disclosure opens for a resolved thread", async () => {
  const seat = await mountSeat("resolved-route-owner", surfaceCommands());
  const owner = seat.owner;
  const [resolved] = serveThreads(owner.id, [
    { messages: [said("t1", owner.id)], resolved: true },
  ]);
  try {
    await turns();
    const fold = owner.querySelector(".lf-resolved-threads");
    assert.ok(fold, "the seat gathers the resolved thread under its disclosure");
    assert.equal(fold.open, false);
    const target = fold.querySelector(`[data-lf-thread="${resolved.id}"]`);
    assert.ok(target, "the thread's node stands in it");
    reveal(target, () => true);
    await turns();
    serveThreads(owner.id, [
      { messages: [said("t1", owner.id, { text: "Seat me again" })], resolved: true },
    ]);
    await turns();
    assert.equal(owner.querySelector(".lf-resolved-threads")?.open, true);
  } finally {
    seat.end();
  }
});

// A thread the seat shows resolved while its reply is being written stays out of the
// Resolved disclosure while the seat holds its reopening back, since the seat, not the
// log, says it stands resolved.
test("a thread a reply is being written in stays open while the seat holds its reopening", async (t) => {
  boxesOnScreen(t);
  const seat = await mountSeat("held-fold-owner", surfaceCommands());
  const owner = seat.owner;
  const folded = () =>
    Boolean(owner.querySelector('[data-lf-thread="t1"]')?.closest("details"));
  const [open] = serveThreads(owner.id, [{ messages: [said("t1", owner.id)] }]);
  try {
    await turns();
    beginReplyAt(owner.querySelector("leaf-text"));
    serveThreads(owner.id, [{ messages: [said("t1", owner.id)], resolved: true }]);
    await turns();
    showHeld(open.id);
    await turns();
    assert.equal(folded(), false, "the reply being written keeps it out");
    serveThreads(owner.id, [{ messages: [said("t1", owner.id)] }]);
    await turns();
    assert.ok(owner.querySelector(".lf-thread-news"), "the seat holds the reopening");
    assert.equal(folded(), false, "the thread it shows resolved stays out");
  } finally {
    dismissReply(open.key);
    seat.end();
  }
});

// A focus Leaf merely restores into a thread, as a closing layer's hand-back or a redraw
// carrying the user back, is no arrival: the news the seat holds stays held until a move
// of the user's brings them there.
test("held news survives an incidental focus return, and shows on an arrival", async (t) => {
  boxesOnScreen(t);
  const seat = await mountSeat("held-return-owner", surfaceCommands());
  const owner = seat.owner;
  const first = said("m1", owner.id);
  serveThreads(owner.id, [{ messages: [first] }]);
  const elsewhere = document.createElement("button");
  document.body.append(elsewhere);
  const reply = () => owner.querySelector('[data-lf-message="m2"]');
  try {
    await turns();
    focusDestination(elsewhere, "move");
    serveThreads(owner.id, [
      { messages: [first, said("m2", owner.id, { author: "agent", seq: 2 })] },
    ]);
    await turns();
    assert.equal(reply(), null, "the seat holds the reply back");
    const thread = owner.querySelector(".lf-page-thread");
    focusDestination(thread, "return");
    await turns();
    assert.equal(reply(), null, "a focus Leaf restores shows nothing held");
    assert.ok(
      owner.querySelector(".lf-thread-news"),
      "the notice still says news waits",
    );
    // The readers hear a script's last move, so the user going elsewhere and arriving
    // back at the thread are two moves, each its own script.
    focusDestination(elsewhere, "move");
    await Promise.resolve();
    focusDestination(thread, "move");
    await turns();
    assert.ok(reply(), "arriving at the thread shows what it held");
  } finally {
    elsewhere.remove();
    seat.end();
  }
});

// A held reply that shows says how long ago it was said, and keeps saying so as the
// clock moves.
effectTest(
  "a held reply a seat shows says its age as time passes",
  (t) =>
    Effect.gen(function* () {
      const serverClock = yield* ServerClock;
      const now = Date.parse("2026-12-01T12:00:00Z");
      yield* TestClock.setTime(now);
      serverClock.tickClock((message) => {
        throw new Error(String(message));
      });
      boxesOnScreen(t);
      const seat = yield* Effect.promise(() =>
        mountSeat("held-owner", surfaceCommands()),
      );
      t.after(() => seat.end());
      const owner = seat.owner;
      const first = said("m1", owner.id, {
        ts: new Date(now - 3 * 3600_000).toISOString(),
      });
      serveThreads(owner.id, [{ messages: [first] }]);
      const time = () =>
        owner.querySelector('[data-lf-message="m2"] .lf-msg-meta time')?.textContent ??
        null;
      yield* Effect.promise(() => turns());
      const reply = said("m2", owner.id, {
        author: "agent",
        seq: 2,
        ts: new Date(now).toISOString(),
      });
      serveThreads(owner.id, [{ messages: [first, reply] }]);
      yield* Effect.promise(() => turns());
      assert.equal(time(), null, "the seat holds the reply back");
      showHeld(first.id);
      yield* Effect.promise(() => turns());
      assert.equal(time(), "just now");
      yield* TestClock.adjust(2 * 60_000);
      serverClock.tickClock((message) => {
        throw new Error(String(message));
      });
      yield* Effect.promise(() => turns());
      assert.equal(time(), "2m ago");
    }),
  { layer: ServerClock.layer },
);

// What a seat held and then shows is the thread as it stands then, not as it was held.
test("a held reply shown after its words changed shows them as they now stand", async (t) => {
  boxesOnScreen(t);
  const seat = await mountSeat("held-change-owner", surfaceCommands());
  const owner = seat.owner;
  const first = said("m1", owner.id);
  const reply = (text) =>
    said("m3", owner.id, { author: "agent", seq: 2, ts: first.ts, text });
  serveThreads(owner.id, [{ messages: [first] }]);
  const words = () =>
    owner.querySelector('[data-lf-message="m3"] .lf-msg-text')?.textContent.trim() ??
    null;
  const notice = () => owner.querySelector(".lf-thread-news");
  try {
    await turns();
    serveThreads(owner.id, [{ messages: [first, reply("Old text")] }]);
    await turns();
    assert.equal(words(), null, "the seat holds the reply back");
    assert.ok(notice(), "its notice says news waits");
    serveThreads(owner.id, [{ messages: [first, reply("New text")] }]);
    showHeld(first.id);
    await turns();
    assert.equal(words(), "New text");
    assert.equal(notice(), null, "nothing stays held");
  } finally {
    seat.end();
  }
});

test("a thread in a margin card and in a widget seat draws live message widgets and dispatches message-scoped actions", async () => {
  const { registry } = servedGestureCases();
  const optionsRegistry = {
    ...registry,
    $modules: { "lf-options": "widgets/lf-options.js" },
  };
  adoptRegistry(optionsRegistry);
  defineTestWidget("lf-options", Options, { kept: ["settledOpen"] });
  /** @type {Array<{ identity: any, detail: any }>} */
  const actions = [];
  const restoreDispatch = provideDocumentLayer(
    document,
    Layer.succeed(
      CommandDispatch,
      /** @type {any} */ ({
        recordWidgetAction: (identity, detail) => {
          actions.push({ identity, detail });
          return Promise.resolve({ id: "msg-act-1" });
        },
      }),
    ),
  );
  const replyText =
    "Choose a channel.\n\n" +
    '<lf-options id="native-channel"><lf-option id="native-email">Email</lf-option></lf-options>';

  try {
    // 1. Margin card
    const marginRoot = said("margin-t", "margin-notes", { text: "Which channel?" });
    const marginReply = {
      ...said("margin-m", "margin-notes", {
        author: "agent",
        seq: 2,
        text: replyText,
      }),
      html: true,
    };
    const preparedMargin = prepareAuthoredMessage(marginReply, "margin-t");
    authoredChange([{ message: marginReply, prepared: preparedMargin }]).commit();
    applicationState.identify(1);
    assert.ok(
      applicationState.adopt(
        servedState({
          browser: {
            views: {
              1: {
                thread: {
                  threads: [
                    servedThreadAbout("margin-notes", [marginRoot, marginReply]),
                  ],
                },
              },
            },
          },
        }),
        {
          ...applicationState.peek().document,
          registry: optionsRegistry,
          authored: stageAuthoredStates(preparedMargin.sourceBox),
          descriptors: stageWidgetDescriptors(preparedMargin.sourceBox, {
            kind: "thread",
            thread: "margin-t",
            message: "margin-m",
            revision: 1,
          }),
          messageBodies: new Map([
            ["margin-t", new Map([[marginReply.id, preparedMargin.body]])],
          ]),
        },
      ),
    );
    const SeatedCard = Component.provide(
      Html.component({
        name: "SeatedCardHost",
        props: Schema.Struct({ thread: Schema.String }),
        model: Schema.Null,
        message: Schema.Never,
      }).make({
        init: () => null,
        update: {},
        view: (h) =>
          h.div.children(
            ThreadCard(h, {
              key: h.props.thread,
              props: { thread: h.props.thread, surface: "margin", folded: false },
            }),
          ),
      }),
      seatLayer,
    );
    const restoreCardCommands = provideDocumentLayer(
      document,
      Layer.succeed(ThreadActions, {
        ...getService(ThreadActions),
        commands: surfaceCommands(),
      }),
    );
    const cardHost = document.createElement("div");
    document.body.append(cardHost);
    const cardView = mountChrome(
      SeatedCard,
      cardHost,
      Atom.make({ thread: "margin-t" }),
    );
    try {
      await turns();
      const email = /** @type {HTMLElement | null} */ (
        cardHost.querySelector(
          '.lf-msg[data-lf-message="margin-m"] #native-email .lf-pick',
        )
      );
      assert.ok(email, "margin card renders embedded lf-options pick");
      email.click();
      await turns();
      assert.equal(actions.length, 1);
      assert.deepEqual(actions[0].identity.scope, {
        kind: "message",
        thread: "margin-t",
        message: "margin-m",
        drawing: actions[0].identity.scope.drawing,
      });
      assert.equal(actions[0].detail.verb, "choose");
      assert.deepEqual(actions[0].detail.detail.value, ["native-email"]);
    } finally {
      cardView.close();
      cardHost.remove();
      restoreCardCommands();
      authoredChange([{ message: marginReply, prepared: null }]).commit();
    }

    // 2. Seated outlet
    actions.length = 0;
    const seat = await mountSeat("seated-native-jobs", surfaceCommands());
    try {
      const seatTag = seat.owner.localName;
      const mergedRegistry = {
        ...optionsRegistry,
        [seatTag]: {},
        $modules: {
          ...optionsRegistry.$modules,
          [seatTag]: `widgets/${seatTag}.js`,
        },
      };
      adoptRegistry(mergedRegistry);
      const seatRoot = said("seat-t", seat.owner.id, { text: "Which channel?" });
      const seatReply = {
        ...said("seat-m", seat.owner.id, {
          author: "agent",
          seq: 2,
          text: replyText,
        }),
        html: true,
      };
      const preparedSeat = prepareAuthoredMessage(seatReply, "seat-t");
      authoredChange([{ message: seatReply, prepared: preparedSeat }]).commit();
      assert.ok(
        applicationState.adopt(
          servedState({
            browser: {
              views: {
                1: {
                  thread: {
                    threads: [servedThreadAbout(seat.owner.id, [seatRoot, seatReply])],
                  },
                },
              },
            },
          }),
          {
            ...applicationState.peek().document,
            registry: mergedRegistry,
            authored: stageAuthoredStates(preparedSeat.sourceBox),
            descriptors: stageWidgetDescriptors(preparedSeat.sourceBox, {
              kind: "thread",
              thread: "seat-t",
              message: "seat-m",
              revision: 1,
            }),
            messageBodies: new Map([
              ["seat-t", new Map([[seatReply.id, preparedSeat.body]])],
            ]),
          },
        ),
      );
      pageScriptsRan.set(true);
      placeThreads({
        threads: readThreadRecords(
          [servedThreadAbout(seat.owner.id, [seatRoot, seatReply])],
          {
            registry: mergedRegistry,
            descriptors: new Map(),
            messageBodies: new Map([
              ["seat-t", new Map([[seatReply.id, preparedSeat.body]])],
            ]),
          },
          new Map(),
          [],
        ),
        pending: null,
        saved: [],
      });
      await turns();
      const email = /** @type {HTMLElement | null} */ (
        seat.owner.querySelector(
          '.lf-msg[data-lf-message="seat-m"] #native-email .lf-pick',
        )
      );
      assert.ok(email, "widget seat renders embedded lf-options pick");
      email.click();
      await turns();
      assert.equal(actions.length, 1);
      assert.equal(actions[0].identity.scope.kind, "message");
      assert.equal(actions[0].identity.scope.thread, "seat-t");
      assert.equal(actions[0].identity.scope.message, "seat-m");
      assert.equal(actions[0].detail.verb, "choose");
    } finally {
      seat.end();
      authoredChange([{ message: { id: "seat-m" }, prepared: null }]).commit();
    }
  } finally {
    restoreDispatch();
  }
});

test("held progress on a seated thread stays silent until focus arrives", async (t) => {
  boxesOnScreen(t);
  const seat = await mountSeat("held-progress-owner", surfaceCommands());
  const owner = seat.owner;
  const first = said("hp1", owner.id);
  const elsewhere = document.createElement("button");
  document.body.append(elsewhere);
  try {
    serveThreads(owner.id, [{ messages: [first] }]);
    await turns();
    focusDestination(elsewhere, "move");
    const step = {
      ...said("hp2", owner.id, { author: "agent", seq: 2, text: "Checking details." }),
      progress: true,
    };
    serveThreads(owner.id, [{ messages: [first, step] }]);
    await turns();
    // Held progress stays silent (no working face and no "1 new" button).
    assert.equal(owner.querySelector(".lf-thread-working"), null);
    assert.equal(owner.querySelector(".lf-thread-news"), null);

    const threadEl = owner.querySelector(".lf-page-thread");
    assert.ok(threadEl);
    focusDestination(threadEl, "move");
    await turns();
    assert.ok(owner.querySelector(".lf-thread-working"));
  } finally {
    elsewhere.remove();
    seat.end();
  }
});

test("a widget's element outlet excludes passage quotes and sibling item outlets exclude undrawn items, while resolved seats prompt to reopen and unfold", async () => {
  const owner = document.createElement("section");
  owner.id = "seat-filter-owner";
  owner.innerHTML =
    '<p>Intro note</p><p data-lf-projection data-lf-item="august">Pear in August</p>';
  document.body.append(owner);
  const elementThread = threadAbout("on-el", owner.id);
  const passageThread = readThreadRecords(
    [
      servedThreadAbout(
        owner.id,
        [
          {
            ...said("on-passage", owner.id),
            anchor: { element: owner.id, quote: "Intro" },
          },
        ],
        { anchor: { element: owner.id, quote: "Intro" } },
      ),
    ],
    { registry: {}, descriptors: new Map(), messageBodies: new Map() },
    new Map(),
    [],
  )[0];
  const marchThread = readThreadRecords(
    [
      servedThreadAbout(
        owner.id,
        [
          {
            ...said("on-march", owner.id),
            anchor: { element: owner.id, item: "march" },
          },
        ],
        { anchor: { element: owner.id, item: "march" } },
      ),
    ],
    { registry: {}, descriptors: new Map(), messageBodies: new Map() },
    new Map(),
    [],
  )[0];
  const elDiv = document.createElement("div");
  elDiv.id = `outlet-${++outlets}`;
  elDiv.toggleAttribute("data-lf-thread-surface", true);
  const augustDiv = document.createElement("div");
  augustDiv.id = `outlet-${++outlets}`;
  augustDiv.toggleAttribute("data-lf-thread-surface", true);
  owner.append(elDiv, augustDiv);
  const elOffer = { outlet: elDiv.id, item: null, hold: null };
  const augustOffer = { outlet: augustDiv.id, item: "august", hold: null };
  documentRuntime.registry.set(widgetOutletsAtom(owner.id), {
    seat: `seat-${elDiv.id}`,
    offers: [elOffer, augustOffer],
  });
  try {
    placeOnPage([elementThread, passageThread, marchThread]);
    assert.equal(seatedIn(readAtom, elementThread), elOffer);
    assert.equal(
      seatedIn(readAtom, passageThread),
      null,
      "quoted passage inside widget is not seated in its element outlet",
    );
    assert.equal(
      seatedIn(readAtom, marchThread),
      null,
      "undrawn item march does not seat in sibling drawn item august",
    );
  } finally {
    documentRuntime.registry.set(widgetOutletsAtom(owner.id), {
      seat: `seat-${elDiv.id}`,
      offers: [],
    });
    owner.remove();
  }

  // Resolved thread in a seat shows "Reply to reopen" placeholder and moves out of
  // .lf-resolved-threads when reopened.
  const seat = await mountSeat("resolved-placeholder-owner", surfaceCommands());
  const seatOwner = seat.owner;
  try {
    serveThreads(seatOwner.id, [
      { messages: [said("rp1", seatOwner.id)], resolved: true },
      { messages: [said("rp2", seatOwner.id, { seq: 2 })], resolved: true },
    ]);
    await turns();
    const summary = seatOwner.querySelector(".lf-resolved-summary");
    assert.match(summary?.textContent ?? "", /Resolved\s*·\s*2/);
    const fold = seatOwner.querySelector("details.lf-resolved-threads");
    assert.ok(fold);
    fold.open = true;
    await turns();
    const firstInput = fold.querySelector('[data-lf-thread="rp1"] leaf-text');
    assert.match(firstInput?.getAttribute("placeholder") ?? "", /^Reply to reopen/);
    // Reopening rp1 moves it out of details.lf-resolved-threads while rp2 stays folded.
    serveThreads(seatOwner.id, [
      {
        messages: [
          said("rp1", seatOwner.id),
          said("rp1-reply", seatOwner.id, { seq: 3, text: "Still needed" }),
        ],
        resolved: false,
      },
      { messages: [said("rp2", seatOwner.id, { seq: 2 })], resolved: true },
    ]);
    await turns();
    assert.equal(
      Boolean(seatOwner.querySelector('[data-lf-thread="rp1"]')?.closest("details")),
      false,
    );
    assert.equal(
      Boolean(seatOwner.querySelector('[data-lf-thread="rp2"]')?.closest("details")),
      true,
    );
  } finally {
    seat.end();
  }
});
