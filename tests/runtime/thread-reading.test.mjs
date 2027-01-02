import assert from "node:assert/strict";
import test from "node:test";
import { setImmediate as afterTask } from "node:timers/promises";
import { servedReading, servedThread, servedWorkflow, undoing } from "../served.mjs";
import { renderHost } from "/runtime/leaf.js";
import { useBoot } from "./boot.mjs";

const { foldThreads, moved, readThreadRecords } =
  await import("/runtime/state/thread/model.js");
const { AtomRegistry, Context, Effect, Equal, Exit, Layer, Scope } =
  await import("/vendor/effect.js");
const { openLayer } = await import("./open-layer.mjs");
const { threadLeading } = await import("/runtime/records/thread/workflow.js");
const {
  threadName,
  threadHeadingWords,
  prepareAuthoredMessage,
  messageReading,
  threadPassage,
  movedOff,
} = await import("/runtime/records/thread/messages.js");
const { pageClaimedAtom, reachAtom } = await import("/runtime/state/semantic-state.js");
const { inlineText } = await import("/runtime/lib/inline.js");
const { createStateAtom, readAtom } = await import("/runtime/base/state-atom.js");
const { createThreadDestinations } =
  await import("/runtime/records/thread/destination.js");
const { AnchorPlacement } = await import("/runtime/records/thread/anchor-placement.js");
const { AnchorTravel, ThreadDestinations } =
  await import("/runtime/records/app-services.js");
const { anchorTravelLayer } = await import("/runtime/features/anchor-travel.js");
const { History } = await import("/runtime/records/history.js");
const { documentRuntime } = await import("/runtime/base/effect-runtime.js");
const { Notifications } = await import("/runtime/transport/notifications.js");
const { threadRouter } = await import("./thread-router.mjs");
const { retainUserIntent } = await import("/runtime/dom/user-intent.js");

// A step to a thread records the place left, which reads the page's words.
const boot = useBoot();
document.elementsFromPoint = () => [];

test("Thread destinations without a page preview retain canonical targets and shadow-held identity", async () => {
  const owner = document.createElement("div");
  const shadow = owner.attachShadow({ mode: "open" });
  const thread = document.createElement("section");
  thread.className = "lf-page-thread";
  thread.dataset.lfThread = "thread-without-preview";
  const control = document.createElement("button");
  thread.append(control);
  shadow.append(thread);
  document.body.append(owner);
  const destinations = createThreadDestinations({
    placeFirst: () => {},
    threadIdsAt: () => [],
    placedAt: (_get, id) => (id === thread.dataset.lfThread ? { place: owner } : null),
  });
  control.focus();
  assert.equal(destinations.threadHere(readAtom), thread);
  assert.equal(destinations.threadAtCurrentLocation(readAtom), thread.dataset.lfThread);
  assert.equal(destinations.threadTarget(readAtom, thread.dataset.lfThread), owner);
  assert.equal(destinations.threadTarget(readAtom, "detached"), null);
  assert.equal(destinations.threadFocusTarget(thread.dataset.lfThread), null);
  owner.remove();
});

const NO_DOCUMENT = {
  registry: {},
  descriptors: new Map(),
  messageBodies: new Map(),
};

const agent = (id, extra = {}) => ({
  id,
  kind: "reply",
  author: "agent",
  text: id,
  seq: 1,
  ts: "2026-03-01T12:00:00Z",
  ...extra,
});
test("a thread is about the words its opening comment named, wherever a move puts it", () => {
  const words = { element: "wording", quote: "Alpha", prefix: "and " };
  const standing = (anchor, opened = words) => ({
    root: { anchor: opened },
    anchor,
  });
  // A move to the section or to other words, and a detach, leave the head on the
  // comment's words; only a move off them changed it. Standing on those words, even
  // in another section, the thread is about them where it stands.
  const unmoved = { ...words };
  const renamed = { element: "renamed", quote: "Alpha" };
  for (const [anchor, about, moved] of [
    [unmoved, unmoved, false],
    [{ element: "wording" }, words, true],
    [{ element: "wording", quote: "Delta" }, words, true],
    [null, words, false],
    [renamed, renamed, false],
  ]) {
    assert.equal(threadPassage(standing(anchor)), about);
    assert.equal(movedOff(standing(anchor)), moved);
  }
  // A comment on a whole element is about where the thread stands now, and the
  // element it opened on while it is detached.
  const element = { element: "wording" };
  const elsewhere = { element: "plan" };
  assert.equal(threadPassage(standing(elsewhere, element)), elsewhere);
  assert.equal(movedOff(standing(elsewhere, element)), false);
  assert.equal(threadPassage(standing(null, element)), element);
  assert.equal(threadPassage({ root: {}, anchor: elsewhere }), elsewhere);
});

test("a name is on its way once the server has a thread's opening words", () => {
  const inputs = new Map([
    [pageClaimedAtom, true],
    [reachAtom, { reach: "reached" }],
  ]);
  const naming = (...unsent) =>
    threadHeadingWords((atom) => inputs.get(atom), {
      id: "opening",
      title: null,
      root: { text: "Why oak?" },
      leading: { next_actor: "agent", state: "waiting", source: { kind: "update" } },
      workflows: unsent.map((input) => ({ input, unsent: true })),
    }).pending;
  assert.equal(naming("opening"), false);
  assert.equal(naming(), true);
  assert.equal(naming("a-reply"), true);

  // A stalled undelivered thread is no longer naming its thread.
  const stalled = threadHeadingWords((atom) => inputs.get(atom), {
    id: "stalled-opening",
    title: null,
    root: { text: "Why oak?" },
    leading: {
      next_actor: "agent",
      state: "stalled",
      reason: "undelivered",
      source: { kind: "update" },
    },
    workflows: [],
  });
  assert.equal(stalled.pending, false);
  assert.equal(inlineText(stalled.name), "Why oak?");
});

test("a thread's unread is the server reading less what this tab is acknowledging", () => {
  const root = agent("root", { kind: "comment" });
  const reply = agent("reply", {
    seq: 2,
    edited: { id: "edit", seq: 4, ts: "x" },
  });
  const threads = [
    servedThread([root, reply], {
      unread: { root: "root", reply: "edit" },
    }),
  ];
  const read = (acknowledging) =>
    readThreadRecords(threads, NO_DOCUMENT, new Map(), [], [], [], acknowledging)[0];

  const unread = read([]);
  assert.deepEqual(
    unread.msgs.map((message) => message.unread),
    [true, true],
  );
  assert.equal(unread.unread.length, 2);

  // Acknowledging the reply's earlier version leaves its current one unread.
  const stale = read([{ message: "reply", version: "reply" }]);
  assert.deepEqual(
    stale.msgs.map((message) => message.unread),
    [true, true],
  );

  const current = read([{ message: "reply", version: "edit" }]);
  assert.deepEqual(
    current.msgs.map((message) => message.unread),
    [true, false],
  );
  assert.deepEqual(current.unread, [{ message: "root", version: "root" }]);
});

test("a published reading compares equal for every thread nothing it reads has changed", () => {
  const threads = ["a", "b", "c"].map((id) =>
    servedThread([agent(id, { kind: "comment" })]),
  );
  const workflows = threads.map(({ id }) =>
    servedWorkflow({ id: `w-${id}`, input: id, message: id, thread: id }),
  );
  const first = readThreadRecords(threads, NO_DOCUMENT, new Map(), workflows);
  // The same inputs, or new lists holding the same records, compare equal.
  assert.deepEqual(
    readThreadRecords([...threads], NO_DOCUMENT, new Map(), [...workflows]).map(
      (record, at) => Equal.equals(record, first[at]),
    ),
    [true, true, true],
  );
  // A new thread, and a workflow that moved on in another, change only theirs.
  const added = servedThread([agent("d", { kind: "comment" })]);
  const moving = { ...workflows[1], delivered: true };
  const next = readThreadRecords([...threads, added], NO_DOCUMENT, new Map(), [
    workflows[0],
    moving,
    workflows[2],
  ]);
  assert.deepEqual(
    next.slice(0, 3).map((record, at) => Equal.equals(record, first[at])),
    [true, false, true],
  );
  assert.deepEqual(next[1].workflows, [moving]);
  assert.deepEqual(next[1].root.workflows, [moving]);
  // A record is the one a reading of fresh copies of its records would make.
  assert.deepEqual(
    next,
    readThreadRecords(
      structuredClone([...threads, added]),
      NO_DOCUMENT,
      new Map(),
      structuredClone([workflows[0], moving, workflows[2]]),
    ),
  );
});

test("a published reply to a thread changes its own message and the reactions it moves", () => {
  const reacting = {
    ...NO_DOCUMENT,
    registry: { $reactions: { emoji: ["👍"] } },
  };
  const root = agent("root", { kind: "comment", author: "user" });
  const first = agent("first", { seq: 2 });
  const liked = {
    ...agent("liked", { seq: 3, author: "user" }),
    parent: "first",
    emoji: "👍",
  };
  const second = agent("second", { seq: 4 });
  const thread = servedThread([root, first, liked, second]);
  const [before] = readThreadRecords([thread], reacting, new Map(), []);
  const third = agent("third", { seq: 5 });
  const [after] = readThreadRecords(
    [{ ...thread, msgs: [...thread.msgs, third] }],
    reacting,
    new Map(),
    [],
  );
  // The new message is the agent's latest now, which moves the one that was; every
  // other message compares equal to before, the reaction in force on one included.
  assert.deepEqual(
    after.msgs.map((message, at) => Equal.equals(message, before.msgs[at])),
    [true, true, true, false, false],
  );
  assert.deepEqual(
    after.msgs.map((message) => message.reactions?.latest ?? null),
    [null, false, null, false, true],
  );
  assert.equal(after.msgs[1].reactions?.choices[0]?.inForce?.id, "liked");
  // A package draws a thread from its record's `turns`: the messages themselves, less
  // the reaction, which stands on the message it answers.
  assert.deepEqual(
    after.turns,
    after.msgs.filter((message) => message.id !== "liked"),
  );
  assert.deepEqual(
    [after],
    readThreadRecords(
      structuredClone([{ ...thread, msgs: [...thread.msgs, third] }]),
      reacting,
      new Map(),
      [],
    ),
  );
});

test("a resolved thread keeps reactions on agent messages and stays resolved when one changes", async () => {
  const { threadChange } = await import("/runtime/records/thread/deferred-updates.js");
  const reacting = {
    ...NO_DOCUMENT,
    registry: { $reactions: { emoji: ["👍", "👎"] } },
  };
  const root = agent("root", { kind: "comment", author: "user" });
  const answer = agent("answer", { seq: 2, parent: "root" });
  const liked = {
    ...agent("liked", { seq: 3, author: "user" }),
    parent: "answer",
    emoji: "👍",
  };
  const resolved = {
    id: "close",
    author: "user",
    seq: 4,
    ts: "2026-03-01T12:01:00Z",
  };
  const thread = servedThread([root, answer, liked], { resolved });

  const [record] = readThreadRecords([thread], reacting, new Map(), []);
  assert.equal(record.msgs[1].reactions?.latest, true);
  assert.equal(record.msgs[1].reactions?.choices[0]?.inForce?.id, "liked");
  assert.equal(record.msgs[1].reactions?.choices[1]?.inForce, null);

  const [added] = foldThreads(
    [thread],
    [
      {
        ...agent("pending:down", { author: "user" }),
        parent: "answer",
        emoji: "👎",
        pending: true,
      },
    ],
  );
  assert.deepEqual(added.resolved, resolved);
  assert.equal(
    readThreadRecords([added], reacting, new Map(), [])[0].msgs[1].reactions?.choices[1]
      ?.inForce?.id,
    "pending:down",
  );

  const [taken] = foldThreads([thread], [], undoing("liked"));
  assert.deepEqual(taken.resolved, resolved);
  assert.equal(
    readThreadRecords([taken], reacting, new Map(), [])[0].msgs[1].reactions?.choices[0]
      ?.inForce,
    null,
  );

  // A resolution and a reaction arriving in one reading both count as news.
  const [open] = readThreadRecords(
    [servedThread([root, answer])],
    reacting,
    new Map(),
    [],
  );
  const reading = (source) => ({
    messages: source.turns,
    resolved: Boolean(source.resolved),
    summaries: source.summaries,
    working: null,
    source,
  });
  const change = threadChange(reading(open), reading(record));
  assert.equal(change?.news.settled, "Resolved");
  assert.equal(change?.news.reactions, 1);
});

test("marking one thread read publishes that thread's record anew, and no other", () => {
  const threads = ["a", "b", "c"].map((id) =>
    servedThread([agent(id, { kind: "comment" })], { unread: { [id]: id } }),
  );
  const before = readThreadRecords(threads, NO_DOCUMENT, new Map(), [], [], []);
  const after = readThreadRecords(
    threads,
    NO_DOCUMENT,
    new Map(),
    [],
    [],
    [],
    [{ message: "a", version: "a" }],
  );
  assert.deepEqual(
    after.map((record, at) => Equal.equals(record, before[at])),
    [false, true, true],
  );
  assert.deepEqual(
    after.map((record) => record.unread.length),
    [0, 1, 1],
  );
});

test("a gesture copies only the thread it stands in", () => {
  const threads = ["a", "b"].map((id) =>
    servedThread([agent(id, { kind: "comment" })]),
  );
  const reply = {
    ...agent("pending:r", { author: "user" }),
    parent: "b",
    pending: true,
  };
  const [a, b] = foldThreads(threads, [reply]);
  assert.equal(a, threads[0]);
  assert.notEqual(b, threads[1]);
  assert.deepEqual(
    b.msgs.map(({ id }) => id),
    ["b", "pending:r"],
  );
  assert.deepEqual(
    threads[1].msgs.map(({ id }) => id),
    ["b"],
  );
});

test("a message moves when it is edited", () => {
  const plain = agent("plain", { seq: 3, ts: "2026-03-01T09:00:00Z" });
  const edited = agent("edited", {
    seq: 1,
    ts: "2026-02-20T09:00:00Z",
    edited: { id: "e", seq: 7, ts: "2026-03-02T09:00:00Z" },
  });
  assert.deepEqual(moved(plain), { seq: 3, ts: "2026-03-01T09:00:00Z" });
  assert.deepEqual(moved(edited), { seq: 7, ts: "2026-03-02T09:00:00Z" });
});

test("an untitled thread goes by the words its opening renders, everywhere it is named", async () => {
  // Reached whenever a thread has no title yet, as after a failed title request. The
  // floating panel's row, the margin, Page Map, Questions and the activity feed all name it by
  // this one reading, so none shows the opening's Markdown source and another its words.
  const named = (root, changes = {}) =>
    readThreadRecords([servedThread([root], changes)], NO_DOCUMENT, new Map(), [])[0];
  const user = (extra) =>
    agent("opening", { kind: "comment", author: "user", ...extra });
  const prose = named(user({ text: "Is **this** the\n\n`retry` path?" }));
  assert.deepEqual(threadName(prose), [
    "Is ",
    { tag: "strong", children: ["this"] },
    " the ",
    { tag: "code", attrs: { dir: "ltr" }, children: ["retry"] },
    " path?",
  ]);
  assert.equal(inlineText(threadName(prose)), "Is this the retry path?");
  // A drawing with no words still has a name to stand under.
  assert.equal(
    threadName(named(user({ text: "", drawing: { strokes: [] } }))),
    "Drawing",
  );
  // The agent's title, once it has one, is the name.
  assert.equal(
    threadName(named(user({ text: "Is **this** it?" }), { title: "Retry path" })),
    "Retry path",
  );
});

// The records the server publishes for a question the agent asked and for the task an
// update of the user's opens, so a record made from them carries every field the
// server sends.
const ASKED = servedReading("question").browser.views["1"].questions[0];
const UPDATE_TASK = servedReading("work lists on both sides").browser.views[
  "1"
].tasks.find(
  ({ source, next_actor }) => source.kind === "update" && next_actor === "agent",
);

test("the leading record names the outstanding question rather than the latest message", () => {
  const question = agent("question", {
    kind: "comment",
    text: "Does this crop show enough of the room?",
  });
  const followup = agent("followup", {
    text: "I also added the room number.",
    seq: 2,
  });
  const asked = {
    ...ASKED,
    id: "message:question",
    source: { kind: "message", id: "question" },
    thread: "question",
    message: "question",
  };
  const source = servedThread([question, followup], { leading: asked.id });
  const [thread] = readThreadRecords([source], NO_DOCUMENT, new Map(), [], [asked]);
  const leading = threadLeading(thread, "Claude");
  assert.equal(thread.leading, asked);
  assert.equal(leading.word.text, "Your turn");
  // The task an update in the thread opens, and the workflow it stands by.
  const updateTask = (id, subject, changes) => ({
    ...UPDATE_TASK,
    id: id,
    source: { kind: "update", id, subject },
    thread: "question",
    message: null,
    workflow: id,
    ...changes,
  });
  const handedBack = {
    next_actor: "user",
    state: "waiting",
    reason: "delivery_failed",
  };
  const said = (record, workflows = []) =>
    threadLeading({ ...thread, leading: record, workflows }, "Claude").word.text;
  for (const [id, subject] of [
    ["send", { kind: "thread", id: "question" }],
    ["move", { kind: "widget", id: "choice" }],
  ])
    assert.equal(
      said(updateTask(id, subject, handedBack), [
        servedWorkflow({
          id,
          subject,
          thread: "question",
          state: "waiting",
          reason: "delivery_failed",
          delivered: true,
        }),
      ]),
      "Send it again",
    );
  // Owed by the agent with no workflow in the thread to say how it stands.
  const inThread = { kind: "thread", id: "question" };
  assert.equal(
    said(updateTask("gone", inThread, { state: "stalled", reason: "quiet" })),
    "Uncertain",
  );
  assert.equal(said(updateTask("gone", inThread, { state: "waiting" })), "Waiting");
  assert.equal(threadLeading({ ...thread, leading: null }, "Claude"), null);
});

test("superseding a blocked primary destination completes its prior navigation", async () => {
  const { applicationState } = await import("/runtime/state/semantic-state.js");
  const { threadCollectionAtom } = await import("/runtime/records/thread/state.js");
  applicationState.identify(1);
  applicationState.captureDocument({
    ...applicationState.peek().document,
    registry: {},
    authored: new Map(),
    descriptors: new Map(),
  });
  applicationState.adopt(servedReading("suggestion closes a thread"));
  const id = readAtom(threadCollectionAtom).threads[0].id;
  assert.equal(
    await (async () => {
      const workspace = document.createElement("section");
      document.body.append(workspace);
      const reached = Promise.withResolvers();
      const blocked = Promise.withResolvers();
      let calls = 0;
      const primary = {
        owner: workspace,
        open: () =>
          ++calls === 1 ? (reached.resolve(), blocked.promise) : Promise.resolve(),
        reader: {
          destination: () => null,
        },
      };
      const router = threadRouter({ placedAt: () => null });
      router.attachPrimary(primary);
      const firstNavigation = router.openPageThread(id, { focus: false });
      await reached.promise;
      await router.openPageThread(id, { focus: false });
      const result = await firstNavigation;
      blocked.resolve();
      router.end();
      workspace.remove();
      return result === null;
    })(),
    true,
  );
});

// The passage a thread is about, which the page draws.
const drawnPassage = () =>
  Object.assign(document.createElement("p"), { checkVisibility: () => true });

// A primary that takes a thread by its own choice where `takes` says so, or every thread
// with no `takes` (null), as a package's reader does, as the floating panel takes a
// thread about a passage under the panel choice, and otherwise only as Leaf's placement:
// its view shown once `opening` resolves, or at once where there is none, and drawn once
// `updating` resolves after it; it throws as it is asked while `throwing()` says so. The margin's
// card stands for a thread while `stands` says so, and opens for it once asked (`opened`,
// the reader each open recorded, and `cardOpens`, which resolves at the next). The
// returned `requests` are the threads the primary was asked to open. The destinations'
// host service runs, once `started`, until `end`.
async function placingRouter({
  opening = null,
  updating = Promise.resolve(),
  throwing = () => false,
  takes = () => false,
} = {}) {
  const workspace = document.createElement("section");
  const view = document.createElement("div");
  view.dataset.lfThreadView = "";
  const card = document.createElement("article");
  const passage = drawnPassage();
  workspace.append(view);
  document.body.append(workspace, card, passage);
  const requests = [];
  const opened = [];
  let cardOpen = Promise.withResolvers();
  const cardOpens = () => cardOpen.promise;
  const stands = createStateAtom(false);
  const primary = {
    owner: workspace,
    takes: takes ?? undefined,
    open: (key) => {
      requests.push(key);
      if (throwing()) throw new Error("the reader failed");
      return (opening ?? Promise.resolve()).then(() => updating);
    },
    reader: {
      destination: () => view,
      ownsDestination: (node) => node === view,
    },
  };
  const router = threadRouter({ placedAt: () => ({ place: passage }) });
  router.attachPrimary(primary);
  router.supplyCard({
    open: (id, { reader }) => {
      if (!readAtom(stands.atom)) return null;
      opened.push(reader);
      if (reader !== undefined) router.record(id, reader);
      cardOpen.resolve();
      cardOpen = Promise.withResolvers();
      return { presented: Effect.succeed(true) };
    },
    focusTarget: () => card,
    accompanied: () => null,
    standsFor: () => null,
    control: () => null,
    stands: (get) => get(stands.atom),
  });
  const routerScope = openLayer(router.layer, boot.context);
  const stop = () => routerScope.close();
  // The host service's stream starts in a task after the layer is provided.
  await afterTask();
  const drawn = () => router.drawn(readAtom);
  // Whether the primary has handed on the thread the reading moved to the page.
  const handedOn = () => router.handedOn(readAtom);
  const end = () => {
    stop();
    router.end();
    workspace.remove();
    card.remove();
    passage.remove();
  };
  return {
    router,
    view,
    requests,
    opened,
    cardOpens,
    stands,
    drawn,
    handedOn,
    end,
  };
}

// Nothing on the page shows a thread the primary doesn't take by its own choice, so the
// primary takes it as Leaf's placement, which the reading says.
test("a thread nothing on the page shows goes to the primary as Leaf's placement", async () => {
  const { threadCollectionAtom } = await import("/runtime/records/thread/state.js");
  const thread = readAtom(threadCollectionAtom).threads[0];
  const { router, view, requests, drawn, end } = await placingRouter();
  try {
    assert.equal(await router.openPageThread(thread.id, { focus: false }), view);
    assert.deepEqual(requests, [thread.id]);
    assert.deepEqual(drawn(), {
      id: thread.id,
      at: "primary",
      placed: true,
    });
  } finally {
    end();
  }
});

// A thread Leaf placed in the primary goes back to the page once the page can draw it:
// the reading puts it in the card, the card opens for it recording nothing of its own,
// and the primary's view of it goes once the user, who stood nowhere in it, has nothing
// to land on there (`handedOn`).
test("a thread Leaf placed in the primary goes back to the page once the page draws it", async () => {
  const { threadCollectionAtom } = await import("/runtime/records/thread/state.js");
  const thread = readAtom(threadCollectionAtom).threads[0];
  assert.equal(thread.resolved, null);
  const { router, view, opened, cardOpens, stands, drawn, handedOn, end } =
    await placingRouter();
  try {
    assert.equal(await router.openPageThread(thread.id, { focus: false }), view);
    assert.notEqual(handedOn(), drawn());
    const opening = cardOpens();
    stands.set(true);
    assert.equal(drawn().at, "card");
    await opening;
    await afterTask();
    assert.deepEqual(opened, [undefined]);
    assert.equal(handedOn(), drawn());
  } finally {
    end();
  }
});

// The user closing the primary's view of a thread the reading has moved to the page
// lets the move finish: the thread stays open on the page and the primary has handed it
// on. Closing the view of a thread the reading puts in the primary closes the thread.
test("closing the primary's view lets go of its thread, leaving one moved to the page open there", async () => {
  const { threadCollectionAtom } = await import("/runtime/records/thread/state.js");
  const thread = readAtom(threadCollectionAtom).threads[0];
  const { router, view, stands, drawn, handedOn, end } = await placingRouter();
  try {
    assert.equal(await router.openPageThread(thread.id, { focus: false }), view);
    stands.set(true);
    assert.equal(drawn().at, "card");
    assert.notEqual(handedOn(), drawn());
    router.leave(thread.id);
    assert.equal(handedOn(), drawn());
    assert.equal(drawn().at, "card");
    stands.set(false);
    assert.equal(drawn().at, "primary");
    router.leave(thread.id);
    assert.equal(drawn(), null);
  } finally {
    end();
  }
});

// The page coming to draw a thread while the primary is still opening it as Leaf's
// placement takes it there, and the primary's open lands no one.
test("a thread the page comes to draw while the primary opens it lands no one there", async () => {
  const { threadCollectionAtom } = await import("/runtime/records/thread/state.js");
  const thread = readAtom(threadCollectionAtom).threads[0];
  const updating = Promise.withResolvers();
  const { router, opened, cardOpens, stands, drawn, end } = await placingRouter({
    updating: updating.promise,
  });
  try {
    const landing = router.openPageThread(thread.id, { focus: false });
    await afterTask();
    const opening = cardOpens();
    stands.set(true);
    await opening;
    updating.resolve();
    assert.equal(await landing, null);
    assert.equal(drawn().at, "card");
    assert.deepEqual(opened, [undefined]);
  } finally {
    end();
  }
});

// A primary that throws as it is asked to open a thread it takes as Leaf's placement
// leaves the opening recorded, so the thread still goes back once the page draws it.
test("a primary that throws as it opens a thread leaves it to return to the page", async () => {
  const { threadCollectionAtom } = await import("/runtime/records/thread/state.js");
  const thread = readAtom(threadCollectionAtom).threads[0];
  let throwing = false;
  const { router, view, stands, drawn, end } = await placingRouter({
    throwing: () => throwing,
  });
  try {
    assert.equal(await router.openPageThread(thread.id, { focus: false }), view);
    throwing = true;
    await assert.rejects(router.openPageThread(thread.id, { focus: false }));
    throwing = false;
    stands.set(true);
    assert.equal(drawn().at, "card");
  } finally {
    end();
  }
});

// A thread the user asked the primary for stays there, and so does one the primary took
// by its own choice, as a package's reader takes every thread. So does a thread Leaf
// placed there once the user's choice has the primary take it, as choosing the panel
// for threads does. A route to a thread the primary already draws, as Resume writing or
// a walk to a question in it is, leaves the reason it draws it: one the user asked for
// stays, and one Leaf placed still goes back to the page. A card asked for, as a press
// on a passage's marker asks one past a package's reader, goes to the card once one can
// stand.
test("only a thread Leaf placed in the primary goes back to the page", async () => {
  const { threadCollectionAtom } = await import("/runtime/records/thread/state.js");
  const thread = readAtom(threadCollectionAtom).threads[0];
  // Whether the user has chosen the primary for threads, as the panel's choice says.
  const chosen = createStateAtom(false);
  const byChoice = (get) => get(chosen.atom);
  const cases = [
    ["asked of the primary", {}, [{ reader: "primary" }], "primary"],
    [
      "asked of the primary, then walked to a message in it",
      {},
      [{ reader: "primary" }, { part: "message" }],
      "primary",
    ],
    ["taken by the primary's choice", { takes: null }, [{}], "primary"],
    [
      "a card asked past the primary's choice",
      { takes: null },
      [{ reader: "card" }],
      "card",
    ],
    ["placed by Leaf, then chosen", { takes: byChoice }, [{}], "primary", true],
    ["continued in the primary", {}, [{}, { reader: "primary" }], "card"],
  ];
  for (const [name, primary, routes, expected, choose = false] of cases) {
    const { router, stands, drawn, end } = await placingRouter(primary);
    try {
      chosen.set(false);
      for (const options of routes)
        await router.openPageThread(thread.id, { focus: false, ...options });
      chosen.set(choose);
      stands.set(true);
      assert.equal(drawn().at, expected, name);
    } finally {
      end();
    }
  }
});

// A card that can't stand the thread it shows, as on a window narrowing past cards,
// leaves it to the primary as Leaf's placement, which goes back to the page once a card
// stands for it again.
test("a card that can't stand its thread leaves it to the primary, owed back", async () => {
  const { threadCollectionAtom } = await import("/runtime/records/thread/state.js");
  const thread = readAtom(threadCollectionAtom).threads[0];
  const { router, requests, stands, drawn, end } = await placingRouter();
  try {
    stands.set(true);
    router.record(thread.id, "card");
    assert.equal(drawn().at, "card");
    stands.set(false);
    assert.deepEqual(drawn(), {
      id: thread.id,
      at: "primary",
      placed: true,
    });
    // The user stood nowhere in it, so the primary draws it with no one to land.
    await afterTask();
    assert.deepEqual(requests, []);
    stands.set(true);
    assert.equal(drawn().at, "card");
  } finally {
    end();
  }
});

// The user's own navigation can hide the passage a card stands at, as one to a thread in
// another tab does. The card keeps the thread they are leaving meanwhile, and where the
// navigation ends with that thread still open, the primary takes it.
test("a card keeps the thread the user is leaving until their navigation ends", async () => {
  const { threadCollectionAtom } = await import("/runtime/records/thread/state.js");
  const thread = readAtom(threadCollectionAtom).threads[0];
  const { router, stands, drawn, end } = await placingRouter();
  const placed = { id: thread.id };
  try {
    stands.set(true);
    router.record(thread.id, null);
    router.reportTravel(retainUserIntent());
    stands.set(false);
    assert.deepEqual(drawn(), { ...placed, at: "card", placed: false });
    router.reportTravel(null);
    assert.deepEqual(drawn(), { ...placed, at: "primary", placed: true });
    // Once the primary has it, a later navigation leaves it there.
    router.reportTravel(retainUserIntent());
    assert.deepEqual(drawn(), { ...placed, at: "primary", placed: true });
  } finally {
    router.reportTravel(null);
    end();
  }
});

// A navigation to another place hid the passage of the card's thread, and the user's next
// input ended it before it landed: the thread closes, as where the navigation lands.
test("input that ends a navigation still leaves behind the thread it hid", async () => {
  const { threadCollectionAtom } = await import("/runtime/records/thread/state.js");
  const thread = readAtom(threadCollectionAtom).threads[0];
  const { router, stands, drawn, end } = await placingRouter();
  const place = drawnPassage();
  document.body.append(place);
  const scope = Scope.makeUnsafe();
  const travel = Context.get(
    Effect.runSync(
      Layer.buildWithScope(anchorTravelLayer, scope).pipe(
        Effect.provideService(ThreadDestinations, router),
        Effect.provideService(AnchorPlacement, boot.get(AnchorPlacement)),
        Effect.provideService(Notifications, /** @type {any} */ ({})),
        Effect.provideService(
          History,
          /** @type {any} */ ({
            prepareNavigationStep: () => ({ plan: () => false, commit() {} }),
          }),
        ),
        Effect.provideService(AtomRegistry.AtomRegistry, documentRuntime.registry),
      ),
    ),
    AnchorTravel,
  );
  let live = true;
  const intent = Object.assign(() => live, {
    available: () => live,
    handoff: (move) => (live && move(), live),
  });
  let looked = 0;
  try {
    stands.set(true);
    router.record(thread.id, null);
    const landing = travel.arrive(() => (looked++, { where: place, scroll: [] }), {
      intent,
    });
    stands.set(false);
    assert.equal(drawn().at, "card");
    const before = looked;
    live = false;
    assert.equal(await landing, false);
    assert.equal(looked, before);
    assert.equal(drawn(), null);
  } finally {
    Effect.runFork(Scope.close(scope, Exit.void));
    end();
    place.remove();
  }
});

// The primary's view of a thread a route to the page alone moves there, as Show on page
// does, stands until the user has landed on the page's drawing of it; no route lands on
// that view meanwhile, and the card the route opens records itself as a card asked for.
test("the primary's view of a thread moved to the page stands until the user lands there", async () => {
  const { threadCollectionAtom } = await import("/runtime/records/thread/state.js");
  const thread = readAtom(threadCollectionAtom).threads[0];
  const presented = Promise.withResolvers();
  const workspace = document.createElement("section");
  const view = document.createElement("div");
  const card = document.createElement("article");
  const passage = drawnPassage();
  workspace.append(view);
  document.body.append(workspace, card, passage);
  const primary = {
    owner: workspace,
    open: () => {},
    reader: {
      update: () => Promise.resolve(),
      destination: () => view,
      ownsDestination: (node) => node === view,
    },
  };
  const opened = [];
  const router = threadRouter({ placedAt: () => ({ place: passage }) });
  router.attachPrimary(primary);
  router.supplyCard({
    open: (id, { reader }) => {
      opened.push(reader);
      router.record(id, reader);
      return { presented: Effect.promise(() => presented.promise) };
    },
    focusTarget: () => card,
    accompanied: () => null,
    standsFor: () => null,
    control: () => null,
    stands: () => true,
  });
  try {
    await router.openPageThread(thread.id, { focus: false, reader: "primary" });
    assert.equal(router.drawn(readAtom).at, "primary");
    const moving = router.openPageThread(thread.id, {
      focus: false,
      travel: false,
      reader: "page",
    });
    await afterTask();
    assert.deepEqual(opened, ["card"]);
    assert.equal(router.drawn(readAtom).at, "card");
    assert.notEqual(router.handedOn(readAtom), router.drawn(readAtom));
    assert.equal(router.threadFocusTarget(thread.id, { part: "thread" }), card);
    presented.resolve(true);
    assert.equal(await moving, card);
    assert.equal(router.handedOn(readAtom), router.drawn(readAtom));
  } finally {
    router.end();
    workspace.remove();
    card.remove();
    passage.remove();
  }
});

test("a primary thread view returning a thenable is drawn in before its destination is read", async () => {
  const { threadCollectionAtom } = await import("/runtime/records/thread/state.js");
  const thread = readAtom(threadCollectionAtom).threads[0];
  const workspace = document.createElement("section");
  const view = document.createElement("div");
  workspace.append(view);
  document.body.append(workspace);

  const layoutReady = Promise.withResolvers();
  const events = [];
  const primary = {
    owner: workspace,
    open: () => {
      events.push("reveal");
      return {
        then: (onFulfilled, onRejected) =>
          layoutReady.promise.then(onFulfilled, onRejected),
      };
    },
    reader: {
      destination: () => {
        events.push("destination");
        return view;
      },
      ownsDestination: (node) => node === view,
    },
  };
  const router = threadRouter({ placedAt: () => null });
  router.attachPrimary(primary);

  const opening = router.openPageThread(thread.id, { focus: false });
  await afterTask();
  assert.deepEqual(events, ["reveal"]);
  layoutReady.resolve();
  assert.equal(await opening, view);
  assert.equal(events[1], "destination");
  router.end();
  workspace.remove();
});

test("a change of primary thread view aborts an in-flight primary thread navigation", async () => {
  const { threadCollectionAtom } = await import("/runtime/records/thread/state.js");
  const thread = readAtom(threadCollectionAtom).threads[0];
  const workspace = document.createElement("section");
  const view = document.createElement("div");
  workspace.append(view);
  document.body.append(workspace);

  const blocked = Promise.withResolvers();
  let aborted = false;
  const primary = {
    owner: workspace,
    open: (_key, request) => {
      request.signal.addEventListener("abort", () => {
        aborted = true;
      });
      return blocked.promise;
    },
    reader: {
      destination: () => view,
      ownsDestination: (node) => node === view,
    },
  };
  const router = threadRouter({ placedAt: () => null });
  const detach = router.attachPrimary(primary);

  const opening = router.openPageThread(thread.id, { focus: false });
  await afterTask();
  detach();
  assert.equal(await opening, null);
  assert.equal(aborted, true);
  blocked.resolve();
  router.end();
  workspace.remove();
});

const flushMicrotasks = async () => {
  for (let i = 0; i < 8; i++) await Promise.resolve();
};

test("HoldReading release admits a held update and same-turn ThreadAction from parent or child, and expires before any queued macrotask", async () => {
  const { Html, Mount, Schema, UiAtom, UiSchema } =
    await import("/vendor/effect-ui.js");
  const { createStateAtom } = await import("/runtime/base/state-atom.js");
  const { HoldReading, widgetProps } = await import("/runtime/leaf.js");
  const { defineTestWidget } = await import("./test-widgets.mjs");
  const { walkSource } = await import("/runtime/readings/authored-tree.js");
  const { adoptRegistry } = await import("/runtime/state/registry.js");
  const { ThreadAction } = await import("/runtime/leaf.js");
  const { ThreadActions } = await import("/runtime/records/thread/actions.js");
  const { Layer } = await import("/vendor/effect-ui.js");

  const previousThreads = boot.get(ThreadActions);

  const value = createStateAtom("initial");
  const Value = UiAtom.share(value.atom, {
    name: "TestHoldReadingValue",
    schema: Schema.String,
  });
  const threadActionsLayer = Layer.succeed(
    ThreadActions,
    /** @type {any} */ ({
      ...previousThreads,
      threadActions: {
        reply: (_thread, text) => {
          value.set(text);
          return Promise.resolve({ id: "ok" });
        },
      },
    }),
  );

  const Tag = "lf-test-hold-reading-release";
  adoptRegistry({
    $layer: { identity: "hold-reading-release" },
    $modules: { [Tag]: `widgets/${Tag}.js` },
    [Tag]: {},
  });
  const Hold = HoldReading(
    { current: Schema.String, release: Schema.Number },
    {
      current: ({ current }) => current,
      release: ({ release }) => release,
    },
  );
  const ChildMessage = UiSchema.TaggedEnum({
    Reply: { text: Schema.String },
  });
  const ChildEvent = UiSchema.TaggedEnum({
    Acted: {},
  });
  const ChildBox = Html.component({
    name: "TestHoldReadingChild",
    model: Schema.Null,
    message: ChildMessage,
    events: ChildEvent,
  }).make({
    init: () => null,
    update: {
      Reply: ($, { text }) =>
        $.emit(ChildEvent.Acted()).run(
          ThreadAction.make({
            action: { kind: "reply", thread: "t1", text },
          }),
        ),
    },
    view: (h) =>
      h.button
        .attr("data-act", "child-reply")
        .on("click", ChildMessage.Reply({ text: "optimistic-2" })),
  });
  const Message = UiSchema.TaggedEnum({
    Held: { shown: Schema.String, pending: Schema.Boolean },
    Release: {},
    ReleaseAndReply: { text: Schema.String },
  });
  defineTestWidget(
    Tag,
    Html.component({
      name: "TestHoldReadingHost",
      props: Schema.Struct(widgetProps),
      model: Schema.Struct({
        shown: Schema.String,
        pending: Schema.Boolean,
        release: Schema.Number,
      }),
      message: Message,
      reads: { current: Value },
    }).make({
      init: () => ({ shown: value.peek(), pending: false, release: 0 }),
      update: {
        Held: ($, { shown, pending }) => $.evolve({ shown, pending }),
        Release: ($) => $.evolve({ release: $.model.release + 1 }),
        ReleaseAndReply: ($, { text }) =>
          $.evolve({ release: $.model.release + 1 }).run(
            ThreadAction.make({
              action: { kind: "reply", thread: "t1", text },
            }),
          ),
      },
      view: (h, model) =>
        renderHost(h, (root) =>
          root.children(
            h.div
              .attr("data-shown", model.shown)
              .attr("data-pending", String(model.pending))
              .onMount(
                Hold({ current: h.reads.current, release: model.release }).pipe(
                  Mount.map(({ shown, pending }) => Message.Held({ shown, pending })),
                ),
              )
              .children(
                h.button.attr("data-act", "show").on("click", Message.Release()),
                h.button
                  .attr("data-act", "parent-reply")
                  .on("click", Message.ReleaseAndReply({ text: "optimistic-1" })),
                ChildBox(h, {
                  onEmit: { Acted: () => Message.Release() },
                }),
              ),
          ),
        ),
    }),
  );
  const container = document.body.appendChild(document.createElement("div"));
  const template = document.createElement("template");
  template.innerHTML = `<${Tag} id="hold-host"></${Tag}>`;
  const tree = boot.mountTree(container, walkSource(template.content), {
    layer: threadActionsLayer,
  });
  try {
    await afterTask();
    const host = container.querySelector(Tag);
    assert.ok(host);
    const box = host.querySelector("[data-shown]");
    assert.ok(box);
    box.getBoundingClientRect = () => new DOMRect(0, 10, 300, 100);
    assert.equal(box.getAttribute("data-shown"), "initial");
    assert.equal(box.getAttribute("data-pending"), "false");

    // 1. Passive remote edit is held behind "initial".
    value.set("remote-held");
    await flushMicrotasks();
    assert.equal(box.getAttribute("data-shown"), "initial");
    assert.equal(box.getAttribute("data-pending"), "true");

    // 2. Parent release + ThreadAction in one click while a remote edit is held
    // admits the optimistic reply immediately.
    host.querySelector('[data-act="parent-reply"]').click();
    await flushMicrotasks();
    assert.equal(box.getAttribute("data-shown"), "optimistic-1");
    assert.equal(box.getAttribute("data-pending"), "false");

    // 3. Subsequent passive remote edit is held again.
    value.set("remote-2");
    await flushMicrotasks();
    assert.equal(box.getAttribute("data-shown"), "optimistic-1");
    assert.equal(box.getAttribute("data-pending"), "true");

    // 4. Child component emitting Acted + ThreadAction in one click while a remote edit
    // is held also admits the optimistic reply immediately.
    host.querySelector('[data-act="child-reply"]').click();
    await flushMicrotasks();
    assert.equal(box.getAttribute("data-shown"), "optimistic-2");
    assert.equal(box.getAttribute("data-pending"), "false");

    // 5. Plain "Show updates" (release with no prop change) admits a held remote edit.
    value.set("remote-3");
    await flushMicrotasks();
    assert.equal(box.getAttribute("data-shown"), "optimistic-2");
    assert.equal(box.getAttribute("data-pending"), "true");
    host.querySelector('[data-act="show"]').click();
    await flushMicrotasks();
    assert.equal(box.getAttribute("data-shown"), "remote-3");
    assert.equal(box.getAttribute("data-pending"), "false");

    // 6. A macrotask queued *before* a no-op release must still see the release expired.
    const queued = new Promise((resolve) => {
      setTimeout(() => {
        value.set("remote-queued");
        resolve();
      }, 0);
    });
    host.querySelector('[data-act="show"]').click();
    await queued;
    await flushMicrotasks();
    assert.equal(box.getAttribute("data-shown"), "remote-3");
    assert.equal(box.getAttribute("data-pending"), "true");
  } finally {
    tree.close();
    container.remove();
  }
});

test("HoldReading holds what replaces an empty reading it drew, and draws at once over one the widget calls none", async () => {
  const { Html, Mount, Schema, UiSchema } = await import("/vendor/effect-ui.js");
  const { createStateAtom } = await import("/runtime/base/state-atom.js");
  const { HoldReading } = await import("/runtime/leaf.js");
  const Branch = Schema.NullOr(Schema.String);
  // Leaf keeps what the first box drew, whose empty reading is a reading; the second
  // says it has drawn none.
  for (const [drawn, then] of [
    [{}, { shown: null, pending: true }],
    [{ shown: () => null }, { shown: "main", pending: false }],
  ]) {
    const Hold = HoldReading(
      { branch: Branch },
      { current: ({ branch }) => branch, ...drawn },
    );
    const heard = [];
    const Message = UiSchema.TaggedEnum({
      Held: { shown: Branch, pending: Schema.Boolean },
    });
    const Box = Html.component({
      name: "TestHeldBranch",
      props: Schema.Struct({ branch: Branch }),
      model: Schema.Null,
      message: Message,
    }).make({
      init: () => null,
      update: { Held: ($, { shown, pending }) => (heard.push({ shown, pending }), $) },
      view: (h) =>
        h.section.onMount(
          Hold({ branch: h.props.branch }).pipe(
            Mount.map((held) => Message.Held(held)),
          ),
        ),
    });
    const container = document.body.appendChild(document.createElement("div"));
    const props = createStateAtom({ branch: null });
    const view = boot.mountChrome(Box, container, props.atom);
    try {
      container.querySelector("section").getBoundingClientRect = () =>
        new DOMRect(0, 10, 300, 100);
      await afterTask();
      assert.deepEqual(heard, [{ shown: null, pending: false }]);
      props.set({ branch: "main" });
      await afterTask();
      assert.deepEqual(heard.at(-1), then);
    } finally {
      view.close();
      props.dispose();
      container.remove();
    }
  }
});

// The places drawing one thread (deferred-updates.js, `decide`): a reading of the thread with
// an opening and the agent's answer saying `answer`, and what each place measured of it.
const placesOf = async () => {
  const { decide, shownIn } =
    await import("/runtime/records/thread/deferred-updates.js");
  const { threadReading } = await import("/runtime/records/thread/thread-card.js");
  const { threadChange } = await import("/runtime/records/thread/deferred-updates.js");
  const reading = (answer, extra = [], changes = {}, tasks = [], workflows = []) =>
    threadReading(
      readThreadRecords(
        [
          servedThread(
            [
              agent("opening", { kind: "comment", author: "user", text: "Ship it?" }),
              agent("answer", { seq: 2, parent: "opening", text: answer }),
              ...extra,
            ],
            changes,
          ),
        ],
        NO_DOCUMENT,
        new Map(),
        workflows,
        [],
        tasks,
      )[0],
      "Codex",
    );
  const facts = (now, more = {}) => ({
    ready: true,
    continuous: true,
    gestured: false,
    record: now.source,
    agent: "Codex",
    ...more,
  });
  const MOVES = {
    moves: true,
    resolution: false,
    inside: false,
    pressed: false,
    seen: false,
    folded: false,
    kept: [],
  };
  // What the drawing `by` at `place` measured of `now` against what it draws in
  // `state`, `measure` over growth that moves what its reader sees.
  const measured = (state, place, now, measure = MOVES, more = {}, by = place) => {
    const against = shownIn(state, place);
    return decide(
      state,
      {
        _tag: "Measured",
        place,
        by,
        reading: now,
        against,
        change: against && threadChange(against, now),
        measure,
      },
      facts(now, more),
    );
  };
  return { decide, shownIn, reading, facts, measured, MOVES };
};
const EMPTY_PLACES = { places: {}, handed: null };

// Each place holds for its own reader, so a seat that leaves the window shows what it
// held while the panel drawing the same thread keeps its hold.
test("each place drawing a thread holds news for its own reader", async () => {
  const { shownIn, reading, measured, MOVES } = await placesOf();
  const first = reading("Ready.");
  let state = measured(EMPTY_PLACES, "outlet", first);
  state = measured(state, "panel", first);
  assert.equal(shownIn(state, "panel")?.held, false, "the first reading holds nothing");
  const edited = reading("Ready, and much longer now.");
  state = measured(state, "outlet", edited);
  state = measured(state, "panel", edited);
  for (const place of ["outlet", "panel"]) {
    const shown = shownIn(state, place);
    assert.equal(shown?.held, true);
    assert.equal(shown?.news?.text, "1 new");
    assert.equal(shown?.messages[1]?.body.plainText, first.messages[1]?.body.plainText);
  }
  // The seat leaves the window: growth there moves nothing its reader sees.
  state = measured(state, "outlet", edited, { ...MOVES, moves: false });
  assert.equal(shownIn(state, "outlet")?.held, false);
  assert.equal(
    shownIn(state, "outlet")?.messages[1]?.body.plainText,
    edited.messages[1]?.body.plainText,
  );
  assert.equal(shownIn(state, "panel")?.held, true, "the panel keeps its hold");
  // A measure decided as it was leaves the places as they were, so a reader measuring
  // again on each pass draws nothing anew, and one that finds only that the user now
  // sees the seat keeps the object the seat draws.
  assert.equal(measured(state, "panel", edited), state);
  const seen = measured(state, "outlet", edited, {
    ...MOVES,
    moves: false,
    seen: true,
  });
  assert.equal(seen.places.outlet?.seen, true);
  assert.equal(shownIn(seen, "outlet"), shownIn(state, "outlet"));
});

// A gesture that takes the user to the thread shows what every place holds, as the
// thread stands then, with the summaries each place measured it would keep open.
test("a release shows every place's hold as the thread stands", async () => {
  const { decide, shownIn, reading, facts, measured, MOVES } = await placesOf();
  let state = measured(EMPTY_PLACES, "outlet", reading("Ready."));
  state = measured(state, "panel", reading("Ready."));
  const edited = reading("Ready, and much longer now.");
  state = measured(state, "outlet", edited, { ...MOVES, kept: ["fold"] });
  state = measured(state, "panel", edited);
  const later = reading("Ready, and longer still.");
  state = decide(state, { _tag: "Released" }, facts(later));
  for (const place of ["outlet", "panel"]) {
    const shown = shownIn(state, place);
    assert.equal(shown?.held, false);
    assert.equal(shown?.messages[1]?.body.plainText, later.messages[1]?.body.plainText);
  }
  assert.equal(decide(state, { _tag: "Released" }, facts(later)), state);
});

// A place that starts drawing the thread, as it moves between surfaces, starts from the
// hold the place it took over from left, and holds by what it measures itself.
test("a hold survives a move between places", async () => {
  const { decide, shownIn, reading, facts, measured, MOVES } = await placesOf();
  const first = reading("Ready.");
  let state = measured(EMPTY_PLACES, "margin", first);
  const edited = reading("Ready, and much longer now.");
  state = measured(state, "margin", edited);
  const held = shownIn(state, "margin");
  assert.equal(held?.held, true);
  state = decide(state, { _tag: "Left", place: "margin", by: "margin" }, facts(edited));
  assert.equal(
    shownIn(state, "panel"),
    held,
    "the panel starts from the margin's hold",
  );
  state = measured(state, "panel", edited);
  assert.equal(shownIn(state, "panel")?.held, true);
  assert.equal(state.handed, null, "the panel took the hold up");
  // A measure of what a place no longer draws is dropped.
  const stale = decide(
    state,
    {
      _tag: "Measured",
      place: "panel",
      by: "panel",
      reading: edited,
      against: held,
      change: null,
      measure: { ...MOVES, moves: false },
    },
    facts(edited),
  );
  assert.equal(stale, state);
});

// A place is named by its surface, so a seat's card that a card at another outlet
// replaces can end after the new card measured: its leaving drops nothing of the new
// card's, which keeps the summary it keeps open over the message the user reads.
test("a card leaving a place another card took over leaves that card's measure", async () => {
  const { decide, shownIn, reading, facts, measured, MOVES } = await placesOf();
  const now = reading("Ready.");
  const quiet = { ...MOVES, moves: false };
  let state = measured(EMPTY_PLACES, "outlet", now, quiet, {}, "first seat");
  state = measured(state, "outlet", now, { ...quiet, kept: ["fold"] }, {}, "next seat");
  assert.deepEqual(shownIn(state, "outlet")?.keptOpen, ["fold"]);
  const left = (by) => decide(state, { _tag: "Left", place: "outlet", by }, facts(now));
  assert.equal(left("first seat"), state, "the replaced card's end drops nothing");
  assert.equal(left("next seat").places.outlet, undefined);
});

// A seat card leaving before its successor measures, as a widget moving its seat between
// outlets has it, hands on the summaries it kept open over what the reader reads, as well
// as what it held, so the next card keeps them open.
test("a card leaving before its successor hands on the summaries it kept open", async () => {
  const { decide, shownIn, reading, facts, measured, MOVES } = await placesOf();
  const now = reading("Ready.");
  const quiet = { ...MOVES, moves: false };
  let state = measured(
    EMPTY_PLACES,
    "outlet",
    now,
    { ...quiet, kept: ["fold"] },
    {},
    "first seat",
  );
  state = decide(
    state,
    { _tag: "Left", place: "outlet", by: "first seat" },
    facts(now),
  );
  assert.deepEqual(shownIn(state, "outlet")?.keptOpen, ["fold"]);
  state = measured(state, "outlet", now, { ...quiet, kept: ["fold"] }, {}, "next seat");
  assert.deepEqual(shownIn(state, "outlet")?.keptOpen, ["fold"]);
});

// What holds where (deferred-updates.js, `holds`): nothing before the page has read the log,
// while the reading is broken or a gesture of the user's stands in the thread, nor in a
// closed disclosure; the panel's view shows an answer the agent owes; the
// margin's card shows a resolution; a seat shows a reader in it all but a resolution.
test("each surface's rule for what it holds", async () => {
  const { shownIn, reading, measured, MOVES } = await placesOf();
  const asked = reading("Ready.");
  const held = (place, from, now, measure = MOVES, more = {}) =>
    shownIn(
      measured(measured(EMPTY_PLACES, place, from), place, now, measure, more),
      place,
    )?.held;
  const edited = reading("Ready, and much longer now.");
  assert.equal(held("outlet", asked, edited, MOVES, { ready: false }), false);
  assert.equal(held("outlet", asked, edited, MOVES, { continuous: false }), false);
  assert.equal(held("outlet", asked, edited, MOVES, { gestured: true }), false);
  assert.equal(held("outlet", asked, edited, { ...MOVES, folded: true }), false);
  assert.equal(held("outlet", asked, edited, { ...MOVES, inside: true }), false);
  assert.equal(held("panel", asked, edited, { ...MOVES, inside: true }), true);
  // An answer the agent owes shows at once in the panel's view, to a pick in its own
  // message as to the user's words, and one it owes nobody waits.
  const owed = reading("Ready.", [], {}, [
    {
      ...UPDATE_TASK,
      id: "pick",
      source: { kind: "update", id: "pick", subject: { kind: "widget", id: "choice" } },
      thread: "opening",
      message: "answer",
    },
  ]);
  const answered = reading("Ready.", [
    agent("reply", { seq: 3, parent: "opening", text: "Merged." }),
  ]);
  assert.equal(held("panel", owed, answered), false);
  assert.equal(held("panel", owed, answered, { ...MOVES, pressed: true }), true);
  assert.equal(held("outlet", owed, answered), true);
  assert.equal(held("panel", asked, answered), true);
  // A resolution: the margin shows one alone at once, a seat holds it from a reader in it
  // where its resolution control is in sight.
  const resolved = reading("Ready, and much longer now.", [], {
    resolved: { id: "close", author: "agent", seq: 5, ts: "2026-03-01T12:01:00Z" },
  });
  assert.equal(held("margin", edited, resolved), false);
  assert.equal(held("margin", asked, resolved), true, "an edit came with it");
  assert.equal(
    held("outlet", edited, resolved, {
      ...MOVES,
      moves: false,
      resolution: true,
      inside: true,
    }),
    true,
  );
});

// What a place holds back is words, so nothing the reader reads moves. Whether the agent
// is at work is a claim about now: a line held past its answer says it ended.
test("a held working message says at once that its work ended", async () => {
  const { shownIn, reading, measured, MOVES } = await placesOf();
  const step = (id, seq, text, changes = {}) =>
    agent(id, { seq, parent: "opening", text, progress: true, ...changes });
  const running = (detail, input = "opening") => [
    servedWorkflow({
      input,
      thread: "opening",
      state: "running",
      reason: null,
      detail,
    }),
  ];
  const asked = reading(
    "On to it.",
    [step("step", 3, "Checking it")],
    {},
    [],
    running("Checking it"),
  );
  const drawn = measured(EMPTY_PLACES, "outlet", asked);
  assert.equal(shownIn(drawn, "outlet")?.working?.live, true);
  const holding = (now) => shownIn(measured(drawn, "outlet", now), "outlet");

  const ended = step("step", 3, "Checking it", { completed_by: "done" });
  const done = agent("done", { seq: 4, parent: "opening", text: "Shipped." });
  const held = holding(reading("On to it.", [ended, done]));
  assert.equal(held?.held, true);
  assert.equal(held?.working?.words, "Checking it");
  assert.equal(held?.working?.live, false);
  assert.equal(held?.working?.condition?.text, "Ended");

  const next = holding(
    reading(
      "On to it.",
      [ended, done, step("next", 5, "Writing it up")],
      {},
      [],
      running("Writing it up"),
    ),
  );
  assert.equal(next?.held, true);
  assert.equal(next?.working?.live, true, "the agent is still at work here");
  assert.equal(next?.working?.condition, null);

  const unsaid = holding(
    reading("On to it.", [ended, done], {}, [], running(null, "second")),
  );
  assert.equal(
    unsaid?.working?.live,
    true,
    "it took the next message and said no line",
  );
  assert.equal(unsaid?.working?.condition, null);

  // So does the line under a message the agent has yet to see: held, it names no call,
  // which one that has since changed would belie, and goes once the message is seen.
  const waiting = (waits_on) =>
    reading(
      "On to it.",
      [],
      {},
      [],
      [servedWorkflow({ message: "opening", thread: "opening", waits_on })],
    );
  const line = (shown) => shown?.messages[0].waitWords?.text;
  const busy = "Codex is busy and hasn’t seen this yet.";
  const call = { call: "Run the tests" };
  for (const [from, held] of [
    [null, undefined],
    [{ call: null }, busy],
    [{ call: "Lint" }, busy],
  ]) {
    const first = measured(EMPTY_PLACES, "outlet", waiting(from));
    const next = measured(first, "outlet", waiting(call));
    assert.equal(line(shownIn(next, "outlet")), held);
    assert.equal(shownIn(next, "outlet")?.news, null, "its notice doesn't say so");
    const seen = shownIn(measured(next, "outlet", waiting(null)), "outlet");
    assert.equal(line(seen), undefined);
    const inside = measured(first, "outlet", waiting(call), { ...MOVES, inside: true });
    assert.match(line(shownIn(inside, "outlet")), /^“Run the tests” is running/);
  }
});

// A thread a card holds news of reads as it drew it (deferred-updates.js, `withheld`), so a
// reaction taken back in another tab while a reply stands on it stays the mark drawn.
test("held news keeps a reaction taken back elsewhere as it was drawn", async () => {
  const { withheld } = await import("/runtime/records/thread/deferred-updates.js");
  /** @param {boolean} taken */
  const record = (taken) => {
    const said = (id, seq, author, parent, text) => ({
      id,
      seq,
      kind: parent ? "reply" : "comment",
      author,
      ...(parent ? { parent } : {}),
      text,
      body: { text },
    });
    const mark = {
      ...said("mark", 3, "user", "answer", ""),
      ...(taken
        ? { withdrawn: { id: "undo", ts: "now", was: "👍" } }
        : { emoji: "👍" }),
    };
    if (!taken) delete mark.text;
    const [source] = readThreadRecords(
      [
        servedThread([
          said("opening", 1, "user", null, "Ship it?"),
          said("answer", 2, "agent", "opening", "Ready."),
          mark,
          said("kept", 4, "agent", "mark", "Keeping it."),
        ]),
      ],
      NO_DOCUMENT,
      new Map(),
      [],
    );
    return source;
  };
  const drawn = withheld(record(false), record(true));
  const mark = drawn.msgs.find(({ id }) => id === "mark");
  assert.equal(mark?.emoji, "👍");
  assert.equal(mark?.withdrawn, undefined);
  // The held thread's turns are those of the messages it holds, so a package reading
  // them draws what the card does: the mark still a reaction, and no turn.
  assert.deepEqual(
    drawn.turns.map(({ id }) => id),
    ["opening", "answer", "kept"],
  );
});

test("news answers what the agent owes the thread or the user's last words", async () => {
  const { threadChange } = await import("/runtime/records/thread/deferred-updates.js");
  const root = {
    id: "question",
    key: "question",
    author: "user",
    body: "Question",
  };
  const turn = {
    id: "followup",
    key: "followup",
    author: "user",
    body: "And this?",
  };
  const reading = (messages, words, task = {}) => ({
    messages,
    source: {
      msgs: messages,
      tasks: [
        { id: "followup", source: { kind: "update" }, next_actor: "agent", ...task },
      ],
    },
    summaries: [],
    working: { words },
  });
  const before = reading([root, turn], "Working");
  assert.equal(threadChange(before, reading([root, turn], "More work")).answers, true);
  // Work the agent put on its own list is no answer the user waits for, and a reply is
  // where the user spoke last.
  const own = { id: "own", source: { kind: "task" } };
  const answers = (before, after, ended = {}) =>
    threadChange(
      reading(before, "Working", own),
      reading(after, "More work", { ...own, ...ended }),
    ).answers;
  const reply = { id: "reply", key: "reply", author: "agent", body: "It's built." };
  assert.equal(answers([root, turn], [root, turn]), false);
  assert.equal(answers([root, turn], [root, turn, reply]), true);
  const told = { id: "told", key: "told", author: "agent", body: "Done." };
  assert.equal(answers([root, turn, told], [root, turn, told, reply]), false);
  // Work a reply in the thread promised is, once a reply or the task's end answers it.
  const promise = { id: "own", key: "own", author: "agent", body: "I'll build it." };
  const said = [root, turn, promise];
  assert.equal(answers(said, said), false);
  assert.equal(answers(said, [...said, reply]), true);
  assert.equal(answers(said, said, { next_actor: null }), true);
  // Undo removes the interjection while work on the original question continues.
  assert.equal(threadChange(before, reading([root], "More work")).answers, false);
});

test("an answer stands apart from the changes that came with it", async () => {
  const { reading, shownIn, measured } = await placesOf();
  const { answerApart } = await import("/runtime/records/thread/deferred-updates.js");
  const asked = agent("asked", {
    seq: 3,
    parent: "opening",
    author: "user",
    text: "When?",
  });
  const reply = agent("reply", { seq: 5, parent: "opening", text: "Thursday." });
  const drawn = shownIn(
    measured(EMPTY_PLACES, "margin", reading("Ready.", [asked])),
    "margin",
  );
  const words = ({ messages }) => messages.map(({ body }) => body.plainText.trim());
  const summaries = [
    {
      id: "fold",
      author: "agent",
      seq: 4,
      ts: "2026-03-01T12:00:00Z",
      text: "It is ready.",
      covers: ["opening", "answer"],
    },
  ];
  const both = answerApart(
    drawn,
    reading("Ready.", [asked, reply], { summaries }),
    "Codex",
  );
  assert.deepEqual(words(both.shown), ["Ship it?", "Ready.", "When?", "Thursday."]);
  assert.equal(both.change.answers, true);
  assert.deepEqual(both.shown.summaries, []);
  assert.equal(both.rest.news.summaries, 1, "the summary waits by itself");
  assert.equal(both.rest.news.replies, 0);
  assert.equal(answerApart(drawn, reading("Ready.", [asked, reply]), "Codex"), null);
  const nod = agent("nod", { seq: 5, parent: "asked", emoji: "👍" });
  const nodded = answerApart(
    drawn,
    reading("Ready.", [asked, nod], { summaries }),
    "Codex",
  );
  assert.equal(nodded.change.news.replies, 1, "an emoji of the agent's is an answer");
  assert.equal(
    answerApart(drawn, reading("Ready.", [asked], { summaries }), "Codex"),
    null,
  );
});

test("a step ended by one the page never drew goes with the answer", async () => {
  const { threadChange } = await import("/runtime/records/thread/deferred-updates.js");
  const { reading } = await placesOf();
  const step = (id, seq, changes = {}) =>
    agent(id, { seq, parent: "answer", text: "Checking", progress: true, ...changes });
  const change = threadChange(
    reading("Ready.", [step("first", 3)]),
    reading("Ready.", [
      step("first", 3, { completed_by: "missed" }),
      step("missed", 4, { completed_by: "reply" }),
      agent("reply", { seq: 5, parent: "opening", text: "Done." }),
    ]),
  );
  assert.deepEqual(change?.folds.messages, []);
  assert.equal(change?.appendedAtEnd, true);
});

test("Copy gives an authored message's Markdown, its HTML included, after the public thread reading", async () => {
  const { adoptRegistry } = await import("/runtime/state/registry.js");
  adoptRegistry({ $layer: { identity: "authored-copy" } });
  const text = "Agent **words**\n\n<p>A <strong>captured</strong> answer.</p>";
  const source = agent("authored-copy", { kind: "comment", text, html: true });
  const prepared = prepareAuthoredMessage(source, source.id);
  const [thread] = readThreadRecords(
    [servedThread([source])],
    {
      ...NO_DOCUMENT,
      messageBodies: new Map([[source.id, new Map([[source.id, prepared.body]])]]),
    },
    new Map(),
    [],
  );
  const message = messageReading(thread.root, {
    agent: "the agent",
    workflows: [],
  });
  assert.equal(message.markdown, text);
});

test("every surface drawing an authored message receives its shared SourceNodes", async () => {
  const { adoptRegistry } = await import("/runtime/state/registry.js");
  const { authoredMessage } = await import("/runtime/records/thread/messages.js");
  adoptRegistry({ $layer: { identity: "authored-multi-copy" } });
  const text = "<p>The multi-copy answer.</p>";
  const source = agent("multi-copy", { kind: "comment", text, html: true });
  const prepared = prepareAuthoredMessage(source, source.id);
  const [thread] = readThreadRecords(
    [servedThread([source])],
    {
      ...NO_DOCUMENT,
      messageBodies: new Map([[source.id, new Map([[source.id, prepared.body]])]]),
    },
    new Map(),
    [],
  );
  const model = messageReading(thread.root, { agent: "the agent", workflows: [] });
  assert.equal(authoredMessage(model).sourceNodes, prepared.sourceNodes);
});

test("a pending edit does not reuse the stale captured body.text, nor a pending undo of one", () => {
  const root = {
    id: "m1",
    seq: 1,
    author: "user",
    kind: "comment",
    revision: 1,
    ts: "2026-01-01T00:00:00Z",
    text: "Edited **server** words",
    content_version: "e1",
    edited: {
      id: "e1",
      seq: 2,
      ts: "2026-01-01T00:01:00Z",
      was: "Original words",
    },
  };
  const served = servedThread([root]);
  const doc = {
    ...NO_DOCUMENT,
    messageBodies: new Map([
      ["m1", new Map([["m1", { text: "Edited server words", version: "e1" }]])],
    ]),
  };

  // Unchanged admitted message uses the captured server body.
  const [admitted] = readThreadRecords([served], doc, new Map(), []);
  assert.equal(admitted.root.body.text, "Edited server words");

  // Pending edit updates content_version and falls through to the pending edit's plainText.
  const withPendingEdit = foldThreads(
    [served],
    [
      {
        kind: "edit",
        id: "pending:a1",
        attempt: "a1",
        message: "m1",
        base: "e1",
        text: "New **pending** words",
        plainText: "New pending words",
        author: "user",
        ts: "2026-01-01T00:02:00Z",
        pending: true,
      },
    ],
  );
  const [edited] = readThreadRecords(withPendingEdit, doc, new Map(), []);
  assert.equal(edited.root.body.text, "New pending words");

  // A pending undo of the admitted edit gives the words under it.
  const withPendingUndo = foldThreads([served], [], undoing("e1"));
  const [undone] = readThreadRecords(withPendingUndo, doc, new Map(), []);
  assert.equal(undone.root.body.text, "Original words");
  assert.equal(undone.root.edited, undefined);
});

test("standingReader prefers an already-open primary view and seat withdrawal opens nothing once focus left", async () => {
  const { threadCollectionAtom } = await import("/runtime/records/thread/state.js");
  const { widgetOutletsAtom } = await import("/runtime/records/thread/outlets.js");
  const thread = readAtom(threadCollectionAtom).threads[0];
  const { router, view, requests, opened, stands, drawn, end } = await placingRouter();
  const ownerId = thread.anchor?.element ?? "seat-routing-owner";
  const seatEl = document.createElement("div");
  seatEl.id = "seat-routing-outlet";
  seatEl.toggleAttribute("data-lf-thread-surface", true);
  const outside = document.createElement("button");
  document.body.append(seatEl, outside);
  try {
    // 1. When primary view is hidden and card is drawn, standingReader returns "card".
    view.style.display = "none";
    assert.equal(router.standingReader(thread.id), "card");

    // 2. When the primary is open on the thread, standingReader prefers "primary"
    //    even while a widget seat also offers the same thread.
    view.style.display = "";
    await router.openPageThread(thread.id, { focus: false, reader: "primary" });
    assert.equal(drawn()?.at, "primary");
    documentRuntime.registry.set(widgetOutletsAtom(ownerId), {
      seat: "seat-routing",
      offers: [{ outlet: seatEl.id, item: thread.anchor?.item ?? null, hold: null }],
    });
    assert.equal(router.standingReader(thread.id), "primary");

    // 3. After closing the primary view and focusing outside, withdrawing the seat
    //    opens neither the primary nor a margin card.
    router.leave(thread.id);
    view.style.display = "none";
    assert.equal(drawn(), null);
    requests.length = 0;
    opened.length = 0;
    stands.set(true);
    outside.focus();
    documentRuntime.registry.set(widgetOutletsAtom(ownerId), {
      seat: "seat-routing",
      offers: [],
    });
    await afterTask();
    assert.equal(drawn(), null);
    assert.deepEqual(requests, []);
    assert.deepEqual(opened, []);
  } finally {
    documentRuntime.registry.set(widgetOutletsAtom(ownerId), {
      seat: "seat-routing",
      offers: [],
    });
    seatEl.remove();
    outside.remove();
    end();
  }
});
