import assert from "node:assert/strict";
import test from "node:test";
import { setImmediate as afterTask } from "node:timers/promises";
import { servedReading, servedThread, servedWorkflow } from "../served.mjs";
import { drawRoot } from "/runtime/effect-widget.js";

const { foldThreads, moved, readThreadRecords } =
  await import("/runtime/state/thread/model.js");
const { Equal } = await import("/vendor/effect-ui.js");
const { threadAttention } = await import("/runtime/records/thread/workflow.js");
const { threadName, prepareAuthoredMessage, messageReading, threadPassage, movedOff } =
  await import("/runtime/records/thread/messages.js");
const { createStateAtom, readAtom } = await import("/runtime/base/state-atom.js");
const { provideDocumentLayer } = await import("/runtime/base/document-context.js");
const { createThreadDestinations } =
  await import("/runtime/records/thread/destination.js");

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
  const words = { section: "wording", quote: "Alpha", prefix: "and " };
  const standing = (anchor, opened = words) => ({
    root: { anchor: opened },
    anchor,
  });
  // A move to the section or to other words, and a detach, leave the head on the
  // comment's words; only a move off them changed it. Standing on those words, even
  // in another section, the thread is about them where it stands.
  const unmoved = { ...words };
  const renamed = { section: "renamed", quote: "Alpha" };
  for (const [anchor, about, moved] of [
    [unmoved, unmoved, false],
    [{ section: "wording" }, words, true],
    [{ section: "wording", quote: "Delta" }, words, true],
    [null, words, false],
    [renamed, renamed, false],
  ]) {
    assert.equal(threadPassage(standing(anchor)), about);
    assert.equal(movedOff(standing(anchor)), moved);
  }
  // A comment on a whole element is about where the thread stands now, and the
  // element it opened on while it is detached.
  const element = { section: "wording" };
  const elsewhere = { section: "plan" };
  assert.equal(threadPassage(standing(elsewhere, element)), elsewhere);
  assert.equal(movedOff(standing(elsewhere, element)), false);
  assert.equal(threadPassage(standing(null, element)), element);
  assert.equal(threadPassage({ root: {}, anchor: elsewhere }), elsewhere);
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
    readThreadRecords(threads, NO_DOCUMENT, new Map(), [], [], acknowledging)[0];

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
  const moving = { ...workflows[1], seen: true };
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
  const { threadChange } = await import("/runtime/records/thread/held-news.js");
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

  const [taken] = foldThreads([thread], [{ kind: "undo", undoes: "liked" }]);
  assert.deepEqual(taken.resolved, resolved);
  assert.equal(
    readThreadRecords([taken], reacting, new Map(), [])[0].msgs[1].reactions?.choices[0]
      ?.inForce,
    null,
  );

  // A settlement and a reaction arriving in one reading both count as news.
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
  assert.equal(threadName(prose), "Is this the retry path?");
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

// The records the server publishes for a question the agent asked and for what an
// update of the user's is owed, so a record made from them carries every field the
// server sends.
const ASKED = servedReading("question").browser.views["1"].obligations[0];
const OWED = servedReading("queues on both sides").browser.views["1"].obligations.find(
  ({ source, next_actor }) => source.kind === "update" && next_actor === "agent",
);

test("attention names the outstanding question rather than the latest message", () => {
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
  const source = servedThread([question, followup], { attention: asked.id });
  const [thread] = readThreadRecords([source], NO_DOCUMENT, new Map(), [], [asked]);
  const attention = threadAttention(thread, "Claude");
  assert.equal(thread.attention, asked);
  assert.equal(attention.word.text, "Your turn");
  // The record an update in the thread publishes, and the workflow it stands by.
  const owed = (id, subject, changes) => ({
    ...OWED,
    id: `update:${id}`,
    source: { kind: "update", id, subject },
    thread: "question",
    message: null,
    workflow: id,
    ...changes,
  });
  const handedBack = {
    next_actor: "user",
    state: "waiting",
    reason: "handed_back",
  };
  const said = (record, workflows = []) =>
    threadAttention({ ...thread, attention: record, workflows }, "Claude").word.text;
  for (const [id, subject, word] of [
    ["send", { kind: "thread", id: "question" }, "Send it again"],
    ["move", { kind: "widget", id: "choice" }, "Try it again"],
  ])
    assert.equal(
      said(owed(id, subject, handedBack), [
        servedWorkflow({
          id,
          subject,
          thread: "question",
          state: "waiting",
          reason: "handed_back",
          seen: true,
        }),
      ]),
      word,
    );
  // Owed by the agent with no workflow in the thread to say how it stands.
  const inThread = { kind: "thread", id: "question" };
  assert.equal(
    said(owed("gone", inThread, { state: "stalled", reason: "quiet" })),
    "Uncertain",
  );
  assert.equal(said(owed("gone", inThread, { state: "waiting" })), "Waiting");
  assert.equal(threadAttention({ ...thread, attention: null }, "Claude"), null);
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
      let primary = {
        owner: workspace,
        open: () => {},
        reader: {
          update: () =>
            ++calls === 1 ? (reached.resolve(), blocked.promise) : Promise.resolve(),
          destination: () => null,
        },
      };
      const router = createThreadDestinations({
        placedAt: () => null,
        primaryPresentation: () => primary,
      });
      const firstNavigation = router.openPageThread(id, { focus: false });
      await reached.promise;
      await router.openPageThread(id, { focus: false });
      const result = await firstNavigation;
      blocked.resolve();
      primary = null;
      router.cancelOpen();
      workspace.remove();
      return result === null;
    })(),
    true,
  );
});

test("a thread the primary declines and nothing on the page shows is asked of it again, last", async () => {
  // The page the test before admitted, whose reading holds one thread.
  const { threadCollectionAtom } = await import("/runtime/records/thread/state.js");
  const id = readAtom(threadCollectionAtom).threads[0].id;
  const workspace = document.createElement("section");
  const view = document.createElement("div");
  workspace.append(view);
  document.body.append(workspace);
  // Declines until asked as the last resort, as the floating panel declines a thread
  // about a passage.
  const asked = [];
  const primary = {
    owner: workspace,
    open: (_key, request) => {
      asked.push(request.last);
      return request.last ? undefined : false;
    },
    reader: {
      update: () => Promise.resolve(),
      destination: () => view,
      ownsDestination: (node) => node === view,
    },
  };
  const router = createThreadDestinations({
    threadIdsAt: () => [],
    placedAt: () => null,
    primaryPresentation: () => primary,
  });
  const landed = await router.openPageThread(id, { focus: false });
  workspace.remove();
  assert.deepEqual(asked, [false, true]);
  assert.equal(landed, view);
});

test("a primary reader receives request.page only once the page commits to showing a thread", async () => {
  const { threadCollectionAtom } = await import("/runtime/records/thread/state.js");
  const thread = readAtom(threadCollectionAtom).threads[0];
  const workspace = document.createElement("section");
  const view = document.createElement("div");
  const card = document.createElement("article");
  workspace.append(view);
  document.body.append(workspace, card);

  // When nothing on the page shows the thread either, falling back to `last: true`
  // never calls the primary with `request.page: true`.
  const fallbackRequests = [];
  const fallbackPrimary = {
    owner: workspace,
    open: (_key, request) => {
      fallbackRequests.push({ last: request.last, page: request.page });
      return request.last ? undefined : false;
    },
    reader: {
      update: () => Promise.resolve(),
      destination: () => view,
      ownsDestination: (node) => node === view,
    },
  };
  const fallbackRouter = createThreadDestinations({
    threadIdsAt: () => [],
    placedAt: () => null,
    primaryPresentation: () => fallbackPrimary,
    preview: {
      open: () => null,
      close: () => {},
      focusTarget: () => null,
      accompanied: () => null,
      control: () => null,
    },
  });
  const fellBack = await fallbackRouter.openPageThread(thread.id, {
    focus: false,
  });
  assert.equal(fellBack, view);
  assert.deepEqual(fallbackRequests, [
    { last: false, page: false },
    { last: true, page: false },
  ]);

  // Under `reader: "page"`, `request.page: true` is sent only after `presented` resolves,
  // so a failed preview leaves the primary intact.
  const presented = Promise.withResolvers();
  const pageRequests = [];
  const previewPrimary = {
    owner: workspace,
    open: (_key, request) => {
      pageRequests.push({ last: request.last, page: request.page });
      return request.last ? undefined : false;
    },
    reader: {
      update: () => Promise.resolve(),
      destination: () => view,
      ownsDestination: (node) => node === view,
    },
  };
  const previewRouter = createThreadDestinations({
    threadIdsAt: () => [],
    placedAt: () => null,
    primaryPresentation: () => previewPrimary,
    preview: {
      open: () => ({ presented: presented.promise }),
      close: () => {},
      focusTarget: () => card,
      accompanied: () => null,
      control: () => null,
    },
  });
  const opening = previewRouter.openPageThread(thread.id, {
    focus: false,
    travel: false,
    reader: "page",
  });
  await afterTask();
  assert.deepEqual(pageRequests, []);
  presented.resolve(true);
  const landed = await opening;
  workspace.remove();
  card.remove();
  assert.equal(landed, card);
  assert.deepEqual(pageRequests, [{ last: false, page: true }]);
});

// A primary that takes a thread by its own choice where `takes` says so, or every thread
// with no `takes` (null), as a package's reader does, and otherwise only as the last
// resort, as the floating panel takes
// a thread about a passage under the cards choice: its view shown once `opening`
// resolves, or at once where there is none, and drawn once `updating` resolves; it
// throws as it is asked while `throwing()` says so. The margin's card stands for a
// thread while `stands` says so and holds the thread `holds` names, and the page draws
// the thread in a card once asked while the card stands. The returned `requests` are
// what the primary was asked, `pageRequests` its notices that the page took a thread,
// and `closes` the card's closes. The destinations' host service runs until `end`.
function placingRouter({
  opening = null,
  updating = Promise.resolve(),
  throwing = () => false,
  takes = () => false,
  whole = true,
} = {}) {
  const workspace = document.createElement("section");
  // The primary's view of the whole thread, or with `whole` false of a part of it only.
  const view = document.createElement("div");
  if (whole) view.dataset.lfThreadView = "";
  const card = document.createElement("article");
  let shown = false;
  view.checkVisibility = () => shown;
  workspace.append(view);
  document.body.append(workspace, card);
  const requests = [];
  const pageRequests = [];
  const closes = [];
  const stands = createStateAtom(false);
  const holds = createStateAtom(null);
  const primary = {
    owner: workspace,
    takes: takes ?? undefined,
    open: (key, request) => {
      requests.push(request);
      if (request.page) {
        pageRequests.push(request);
        return false;
      }
      // As the floating panel, it takes a message of the thread its view shows.
      const shownMessage = request.part === "message" && shown;
      if (!request.last && takes && !takes(readAtom, key) && !shownMessage)
        return false;
      if (throwing()) throw new Error("the reader failed");
      if (!opening) {
        shown = true;
        return undefined;
      }
      return opening.then(() => {
        shown = true;
      });
    },
    reader: {
      update: () => updating,
      destination: () => view,
      ownsDestination: (node) => node === view,
    },
  };
  const router = createThreadDestinations({
    threadIdsAt: () => [],
    placedAt: () => null,
    primaryPresentation: () => primary,
    preview: {
      open: () => (readAtom(stands.atom) ? { presented: Promise.resolve(true) } : null),
      close: (land) => {
        closes.push(land);
        holds.set(null);
      },
      focusTarget: () => card,
      accompanied: () => null,
      control: () => null,
      holds: (get) => get(holds.atom),
      stands: (get) => get(stands.atom),
    },
  });
  const stop = provideDocumentLayer(document, router.layer);
  const end = () => {
    stop();
    workspace.remove();
    card.remove();
  };
  return { router, view, requests, pageRequests, closes, stands, holds, end };
}

// A thread the page couldn't draw, which the primary took as the last resort, goes back
// to the page once the page draws it.
test("a thread Leaf placed in the primary goes back to the page once the page draws it", async () => {
  const { threadCollectionAtom } = await import("/runtime/records/thread/state.js");
  const thread = readAtom(threadCollectionAtom).threads[0];
  assert.equal(thread.resolved, null);
  const { router, view, pageRequests, stands, end } = placingRouter();
  try {
    assert.equal(await router.openPageThread(thread.id, { focus: false }), view);
    await afterTask();
    assert.deepEqual(pageRequests, []);
    stands.set(true);
    await afterTask();
    assert.deepEqual(
      pageRequests.map(({ page }) => page),
      [true],
    );
  } finally {
    end();
  }
});

// The page coming to draw a thread while the primary is still opening it as the last
// resort leaves it there until the user has landed in it; the open's end then gives the
// thread back to the page.
test("a thread the primary is still opening goes back once the user lands in it", async () => {
  const { threadCollectionAtom } = await import("/runtime/records/thread/state.js");
  const thread = readAtom(threadCollectionAtom).threads[0];
  const updating = Promise.withResolvers();
  const { router, view, pageRequests, stands, end } = placingRouter({
    updating: updating.promise,
  });
  try {
    const opened = router.openPageThread(thread.id, { focus: false });
    await afterTask();
    stands.set(true);
    await afterTask();
    assert.deepEqual(pageRequests, []);
    updating.resolve();
    assert.equal(await opened, view);
    await afterTask();
    assert.deepEqual(
      pageRequests.map(({ page }) => page),
      [true],
    );
  } finally {
    end();
  }
});

// A primary that throws as it is asked to open a thread it holds as the last resort
// leaves no open under way, so the thread still goes back once the page draws it.
test("a primary that throws as it opens a thread leaves it to return to the page", async () => {
  const { threadCollectionAtom } = await import("/runtime/records/thread/state.js");
  const thread = readAtom(threadCollectionAtom).threads[0];
  let throwing = false;
  const { router, view, pageRequests, stands, end } = placingRouter({
    throwing: () => throwing,
  });
  try {
    assert.equal(await router.openPageThread(thread.id, { focus: false }), view);
    throwing = true;
    await assert.rejects(router.openPageThread(thread.id, { focus: false }));
    throwing = false;
    stands.set(true);
    await afterTask();
    assert.deepEqual(
      pageRequests.map(({ page }) => page),
      [true],
    );
  } finally {
    end();
  }
});

// A thread the user asked the primary for stays there, and so does one the primary took
// by its own choice, as a package's reader takes every thread, a card's among them, and
// one the primary draws only a part of, as On Me draws a message. So does a thread Leaf
// placed there once the user's choice has the primary take it, as choosing the panel
// for threads does. A route to a thread the primary already holds, as Resume writing or
// a walk to a question in it is, leaves the reason it holds it: one the user asked for
// stays, and one Leaf placed is still owed back to the page.
test("only a thread Leaf placed in the primary goes back to the page", async () => {
  const { threadCollectionAtom } = await import("/runtime/records/thread/state.js");
  const thread = readAtom(threadCollectionAtom).threads[0];
  // Whether the user has chosen the primary for threads, as the panel's choice says.
  const chosen = createStateAtom(false);
  const byChoice = (get) => get(chosen.atom);
  const cases = [
    ["asked of the primary", {}, [{ reader: "primary" }], []],
    [
      "asked of the primary, then walked to a message in it",
      {},
      [{ reader: "primary" }, { part: "message" }],
      [],
    ],
    ["taken by the primary's choice", { takes: null }, [{}], []],
    ["a card taken by the primary's choice", { takes: null }, [{ reader: "card" }], []],
    ["placed by Leaf, then chosen", { takes: byChoice }, [{}], [], true],
    ["drawn as a part", { whole: false }, [{}], []],
    ["continued in the primary", {}, [{}, { reader: "primary" }], [true]],
  ];
  for (const [name, primary, routes, expected, choose = false] of cases) {
    const { router, pageRequests, stands, end } = placingRouter(primary);
    try {
      chosen.set(false);
      for (const options of routes)
        await router.openPageThread(thread.id, { focus: false, ...options });
      chosen.set(choose);
      stands.set(true);
      await afterTask();
      assert.deepEqual(
        pageRequests.map(({ page }) => page),
        expected,
        name,
      );
    } finally {
      end();
    }
  }
});

// A card that can't stand the thread it holds, as on a window narrowing past cards,
// closes placing no one, and the primary takes the thread as the last resort, owed
// back to the page once a card stands for it again.
test("a card that can't stand its thread hands it to the primary, owed back", async () => {
  const { threadCollectionAtom } = await import("/runtime/records/thread/state.js");
  const thread = readAtom(threadCollectionAtom).threads[0];
  const { requests, pageRequests, closes, stands, holds, end } = placingRouter();
  try {
    stands.set(true);
    holds.set(thread.key);
    await afterTask();
    assert.deepEqual(requests, []);
    stands.set(false);
    await afterTask();
    // The card closes placing no one, leaving the user for the primary's view to land.
    const at = document.activeElement;
    closes[0]();
    assert.equal(document.activeElement, at);
    assert.deepEqual(
      requests.map(({ last, page }) => ({ last, page })),
      [{ last: true, page: false }],
    );
    stands.set(true);
    await afterTask();
    assert.deepEqual(
      pageRequests.map(({ page }) => page),
      [true],
    );
  } finally {
    end();
  }
});

// The page draws a resolved thread in a card only while it holds a live reply or unsent
// draft (`standsOnPage`), and any reply being written in a thread the primary holds as
// the last resort is the primary's, so the thread stays there until it reopens.
test("a resolved thread the primary holds as the last resort stays there", async () => {
  const { applicationState } = await import("/runtime/state/semantic-state.js");
  const { threadCollectionAtom } = await import("/runtime/records/thread/state.js");
  applicationState.adopt(servedReading("suggestion accepted"));
  const thread = readAtom(threadCollectionAtom).threads[0];
  assert.ok(thread.resolved);
  const { router, view, pageRequests, stands, end } = placingRouter({
    opening: Promise.resolve(),
  });
  try {
    assert.equal(await router.openPageThread(thread.id, { focus: false }), view);
    // A reply begun in the primary's view has the page draw the thread too.
    stands.set(true);
    await afterTask();
    assert.deepEqual(pageRequests, []);
  } finally {
    end();
  }
});

test("a primary reader returning a thenable waits for layout before update and destination", async () => {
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
      update: () => {
        events.push("update");
        return Promise.resolve();
      },
      destination: () => view,
      ownsDestination: (node) => node === view,
    },
  };
  const router = createThreadDestinations({
    threadIdsAt: () => [],
    placedAt: () => null,
    primaryPresentation: () => primary,
  });

  const opening = router.openPageThread(thread.id, { focus: false });
  await afterTask();
  assert.deepEqual(events, ["reveal"]);
  layoutReady.resolve();
  assert.equal(await opening, view);
  assert.deepEqual(events, ["reveal", "update"]);
  workspace.remove();
});

test("cancelOpen aborts an in-flight primary thread navigation", async () => {
  const { threadCollectionAtom } = await import("/runtime/records/thread/state.js");
  const thread = readAtom(threadCollectionAtom).threads[0];
  const workspace = document.createElement("section");
  const view = document.createElement("div");
  workspace.append(view);
  document.body.append(workspace);

  const blocked = Promise.withResolvers();
  let aborted = false;
  let primary = {
    owner: workspace,
    open: (_key, request) => {
      request.signal.addEventListener("abort", () => {
        aborted = true;
      });
    },
    reader: {
      update: () => blocked.promise,
      destination: () => view,
      ownsDestination: (node) => node === view,
    },
  };
  const router = createThreadDestinations({
    threadIdsAt: () => [],
    placedAt: () => null,
    primaryPresentation: () => primary,
  });

  const opening = router.openPageThread(thread.id, { focus: false });
  await afterTask();
  primary = null;
  router.cancelOpen();
  assert.equal(aborted, true);
  assert.equal(await opening, null);
  blocked.resolve();
  workspace.remove();
});

test("a held reading takes its baseline from the first answer's data, read once more as it applies", async () => {
  const { HeldReading } = await import("/runtime/records/thread/held-news.js");
  const { markStateApplied } = await import("/runtime/readings/presentation.js");
  const { applicationState, readApplication } =
    await import("/runtime/state/semantic-state.js");
  const phase = readApplication().phase;
  // An answer's phase turns ready before its data reaches the widgets.
  applicationState.setPhase("ready");
  const region = document.body.appendChild(document.createElement("section"));
  region.getBoundingClientRect = () => new DOMRect(0, 10, 300, 100);
  let asked = 0;
  const ask = () => (asked += 1);
  const reading = (changed = ask) => new HeldReading(region, () => [region], changed);
  // A widget whose wake throws is reported alone; the readings after it still hear.
  const failing = reading(() => {
    throw new Error("a widget's wake failed");
  });
  // Disposing a reading that shares another's callback leaves the other's wake.
  const gone = reading();
  const held = reading();
  gone.dispose();
  const reported = [];
  const report = (event) => reported.push(event.error?.message);
  window.addEventListener("error", report);
  assert.equal(held.hold("authored"), "authored");
  assert.equal(asked, 0);
  markStateApplied({ reading: "first", taken: 1, activity: {} });
  window.removeEventListener("error", report);
  assert.deepEqual(reported, ["a widget's wake failed"]);
  assert.equal(asked, 1);
  assert.equal(held.hold("served"), "served");
  assert.equal(held.hold("grown"), "served");
  const later = reading();
  markStateApplied({ reading: "second", taken: 2, activity: {} });
  assert.equal(asked, 1);
  for (const each of [failing, held, later]) each.dispose();
  region.remove();
  applicationState.setPhase(phase);
});

const flushMicrotasks = async () => {
  for (let i = 0; i < 8; i++) await Promise.resolve();
};

test("HoldReading release admits a held update and same-turn ThreadAction from parent or child, and expires before any queued macrotask", async () => {
  const { Command, Html, Mount, Schema, UiAtom, UiSchema } =
    await import("/vendor/effect-ui.js");
  const { createStateAtom } = await import("/runtime/base/state-atom.js");
  const { HoldReading, widgetProps } = await import("/runtime/effect-widget.js");
  const { defineTestWidget } = await import("./test-widgets.mjs");
  await import("./boot.mjs");
  const { walkSource } = await import("/runtime/readings/authored-tree.js");
  const { mountTree } = await import("./mount-tree.mjs");
  const { adoptRegistry } = await import("/runtime/state/registry.js");
  const { ThreadAction } = await import("/runtime/threads.js");
  const { ThreadActions } = await import("/runtime/records/thread/actions.js");
  const { documentContextFor, provideDocumentLayer } =
    await import("/runtime/base/document-context.js");
  const { Context, Layer, Option } = await import("/vendor/effect-ui.js");
  const { markStateApplied } = await import("/runtime/readings/presentation.js");
  const { applicationState, readApplication } =
    await import("/runtime/state/semantic-state.js");

  const phase = readApplication().phase;
  const previousThreads = Option.getOrUndefined(
    Context.getOption(documentContextFor(document), ThreadActions),
  );
  applicationState.setPhase("ready");
  markStateApplied({ reading: "ready", taken: 1, activity: {} });

  const value = createStateAtom("initial");
  const Value = UiAtom.share(value.atom, {
    name: "TestHoldReadingValue",
    schema: Schema.String,
  });
  const restoreThreads = provideDocumentLayer(
    document,
    Layer.succeed(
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
    ),
  );

  const Tag = "lf-test-hold-reading-release";
  adoptRegistry({
    $layer: { generation: "hold-reading-release" },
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
  const ChildComposer = Html.component({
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
          }).pipe(Command.asNoop),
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
            }).pipe(Command.asNoop),
          ),
      },
      view: (h, model) =>
        drawRoot(h, (root) =>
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
                ChildComposer(h, {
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
  const tree = mountTree(container, walkSource(template.content));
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
    restoreThreads();
    applicationState.setPhase(phase);
  }
});

test("an implicit HeldReading treats null as a real accepted baseline", async () => {
  const { HeldReading } = await import("/runtime/records/thread/held-news.js");
  const { markStateApplied } = await import("/runtime/readings/presentation.js");
  const { applicationState, readApplication } =
    await import("/runtime/state/semantic-state.js");
  const phase = readApplication().phase;
  applicationState.setPhase("ready");
  markStateApplied({ reading: "ready", taken: 1, activity: {} });
  const region = document.body.appendChild(document.createElement("section"));
  region.getBoundingClientRect = () => new DOMRect(0, 10, 300, 100);
  const held = new HeldReading(
    region,
    () => [region],
    () => {},
  );
  try {
    // Accepting null establishes null as the baseline (e.g. an empty worktree placeholder).
    assert.deepEqual(held.decide(null), { shown: null, pending: false });
    // First non-null snapshot is held while visible rather than expanding under the reader.
    assert.deepEqual(held.decide({ branch: "main" }), {
      shown: null,
      pending: true,
    });
    // Explicit two-argument null baseline still admits immediately (e.g. lf-activity).
    assert.deepEqual(held.decide({ branch: "main" }, { hasShown: true, shown: null }), {
      shown: { branch: "main" },
      pending: false,
    });
  } finally {
    held.dispose();
    region.remove();
    applicationState.setPhase(phase);
  }
});

// The places drawing one thread (held-news.js, `decide`): a reading of the thread with
// an opening and the agent's answer saying `answer`, and what each place measured of it.
const placesOf = async () => {
  const { decide, shownIn } = await import("/runtime/records/thread/held-news.js");
  const { threadReading } = await import("/runtime/records/thread/thread-card.js");
  const { threadChange } = await import("/runtime/records/thread/held-news.js");
  const reading = (answer, extra = [], changes = {}) =>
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
        [],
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
    settlement: false,
    inside: false,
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
  // again on each pass draws nothing anew.
  assert.equal(measured(state, "panel", edited), state);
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

// What holds where (held-news.js, `holds`): nothing before the page has read the log,
// while the reading is broken or a gesture of the user's stands in the thread, nor in a
// closed disclosure; the panel's view shows the answer to the user's last turn; the
// margin's card shows a settlement; a seat shows a reader in it all but a settlement.
test("each surface's rule for what it holds", async () => {
  const { shownIn, reading, measured, MOVES } = await placesOf();
  const asked = reading("Ready.");
  const turn = (text) =>
    reading("Ready.", [
      agent("turn", { seq: 3, author: "user", parent: "opening", text }),
    ]);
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
  // The answer to the user's last turn shows at once in the panel's view.
  const waiting = turn("Any news?");
  const answered = reading("Ready.", [
    agent("turn", { seq: 3, author: "user", parent: "opening", text: "Any news?" }),
    agent("reply", { seq: 4, parent: "turn", text: "Yes." }),
  ]);
  assert.equal(held("panel", waiting, answered), false);
  assert.equal(held("outlet", waiting, answered), true);
  // A settlement: the margin shows it at once, a seat holds it from a reader in it
  // where its settlement is in sight.
  const resolved = reading("Ready, and much longer now.", [], {
    resolved: { id: "close", author: "agent", seq: 5, ts: "2026-03-01T12:01:00Z" },
  });
  assert.equal(held("margin", edited, resolved), false);
  assert.equal(
    held("outlet", edited, resolved, {
      ...MOVES,
      moves: false,
      settlement: true,
      inside: true,
    }),
    true,
  );
});

// A thread a card holds news of reads as it drew it (held-news.js, `withheld`), so a
// reaction taken back in another tab while a reply stands on it stays the mark drawn.
test("held news keeps a reaction taken back elsewhere as it was drawn", async () => {
  const { withheld } = await import("/runtime/records/thread/held-news.js");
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

test("a message part draws the pass that paints, and a preparation superseded or cancelled before it paints draws nothing", async (t) => {
  const { createPrimaryReader } =
    await import("/runtime/records/thread/primary-reader.js");
  const { applicationState } = await import("/runtime/state/semantic-state.js");
  applicationState.identify(1);
  applicationState.adopt(servedReading("suggestion closes a thread"));
  const owner = document.createElement("section");
  const outlet = document.createElement("div");
  outlet.id = "commit-outlet";
  owner.append(outlet);
  document.body.append(owner);
  const root = agent("commit-question", { kind: "comment", author: "user" });
  const collection = (text) => ({
    phase: "ready",
    threads: readThreadRecords(
      [servedThread([root, agent("commit-answer", { seq: 2, text })])],
      NO_DOCUMENT,
      new Map(),
      [],
      [],
      [],
      [],
    ),
  });
  // The outlet the reader's view offers for the thread's answer
  // (records/thread/outlets.js).
  const parts = (reading) => [
    {
      outlet: outlet.id,
      part: "message",
      thread: reading.threads[0].key,
      message: "commit-answer",
    },
  ];
  const reader = createPrimaryReader(
    owner,
    {},
    {
      reply: {},
      reaction: {},
      read: {
        observeMessage: () => () => {},
        observeFeedback: () => () => {},
        observeSummary: () => () => {},
      },
    },
    () => Promise.resolve(),
  );
  t.after(() => {
    reader.unregister();
    owner.remove();
  });
  const never = new AbortController().signal;
  // What the reader draws by: a page that has read the log, with no gesture in flight.
  const CONTEXT = { agent: "the agent", ready: true, gestured: [] };
  const prepare = (reading, signal = never) =>
    reader.prepare(CONTEXT, reading, NO_DOCUMENT, signal, parts(reading));
  await prepare(collection("First answer")).paint();
  await afterTask();
  assert.match(outlet.textContent, /First answer/);

  for (const abandoned of ["superseded", "cancelled"]) {
    const cancellation = new AbortController();
    const pending = prepare(collection("Never drawn"), cancellation.signal);
    let accepted;
    if (abandoned === "superseded") accepted = prepare(collection("Drawn answer"));
    else cancellation.abort();
    assert.equal(pending.current(), false, "a preparation abandoned paints nothing");
    await afterTask();
    assert.doesNotMatch(outlet.textContent, /Never drawn/);
    accepted ??= prepare(collection("Drawn answer"));
    await accepted.paint();
    await afterTask();
    assert.match(outlet.textContent, /Drawn answer/);
    await prepare(collection("First answer")).paint();
    await afterTask();
  }
});

test("news answers only a user turn that still stands", async () => {
  const { threadChange } = await import("/runtime/records/thread/held-news.js");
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
  const reading = (messages, words) => ({
    messages,
    source: { msgs: messages },
    summaries: [],
    working: { words },
  });
  const before = reading([root, turn], "Working");
  assert.deepEqual(threadChange(before, reading([root, turn], "More work")).answers, {
    turn: "followup",
    reply: null,
  });
  // Undo removes the interjection while work on the original question continues.
  assert.equal(threadChange(before, reading([root], "More work")).answers, null);
});

test("a step its turn ended above the user's message is news a seat can hold", async () => {
  const { threadChange } = await import("/runtime/records/thread/held-news.js");
  const root = {
    id: "question",
    key: "question",
    author: "user",
    body: "Question",
  };
  const step = { id: "step", key: "step", author: "agent", progress: true };
  const turn = {
    id: "followup",
    key: "followup",
    author: "user",
    body: "And this?",
  };
  const later = { id: "later", key: "later", author: "agent", progress: true };
  const working = { words: "Checking the title" };
  const was = {
    messages: [root, step, turn, later],
    source: { msgs: [root, step, turn, later] },
    summaries: [],
    working,
  };
  // The step's turn ended: it leaves the presentation with nothing else changing.
  const now = {
    ...was,
    messages: [root, turn, later],
    source: { msgs: [root, { ...step, completed_by: null }, turn, later] },
  };
  const change = threadChange(was, now);
  assert.deepEqual(change?.folds.messages, ["step"]);
  assert.equal(change?.footFold, false);
});

test("Copy gives an authored message's Markdown, its HTML included, after the public thread reading", async () => {
  const { adoptRegistry } = await import("/runtime/state/registry.js");
  adoptRegistry({ $layer: { generation: "authored-copy" } });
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
  adoptRegistry({ $layer: { generation: "authored-multi-copy" } });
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

test("a pending edit does not reuse the stale captured body.text, and a pending undo of one keeps it", () => {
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

  // A pending undo of the admitted edit leaves the words it stands at, captured, until
  // the log's answer brings the prior version.
  const withPendingUndo = foldThreads(
    [served],
    [{ kind: "undo", author: "user", attempt: "a2", undoes: "e1" }],
  );
  const [undone] = readThreadRecords(withPendingUndo, doc, new Map(), []);
  assert.equal(undone.root.body.text, "Edited server words");
  assert.equal(undone.root.withdrawing, true);
});
