import assert from "node:assert/strict";
import test from "node:test";
import { setImmediate as afterTask } from "node:timers/promises";
import { servedReading, servedThread, servedWorkflow } from "../served.mjs";

const { foldThreads, moved, readThreadRecords } =
  await import("/runtime/state/thread/model.js");
// Publication shares each reading against the last (base/snapshot.js), which is what
// keeps an unchanged record the object a reader already holds.
const { share } = await import("/runtime/base/snapshot.js");
const { threadAttention } = await import("/runtime/records/thread/workflow.js");
const {
  authoredSettled,
  threadName,
  prepareAuthoredMessage,
  messageReading,
  threadPassage,
  movedOff,
} = await import("/runtime/records/thread/messages.js");
const { loadMarkdown } = await import("/runtime/lib/markdown.js");
const { readAtom } = await import("/runtime/base/state-atom.js");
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
    placedAt: (_get, id) =>
      id === thread.dataset.lfThread ? { place: owner } : null,
  });
  control.focus();
  assert.equal(destinations.threadHere(readAtom), thread);
  assert.equal(
    destinations.threadAtCurrentLocation(readAtom),
    thread.dataset.lfThread,
  );
  assert.equal(
    destinations.threadTarget(readAtom, thread.dataset.lfThread),
    owner,
  );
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
    readThreadRecords(
      threads,
      NO_DOCUMENT,
      new Map(),
      [],
      [],
      acknowledging,
    )[0];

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

test("a published reading keeps the record of every thread nothing it reads has changed", () => {
  const threads = ["a", "b", "c"].map((id) =>
    servedThread([agent(id, { kind: "comment" })]),
  );
  const workflows = threads.map(({ id }) =>
    servedWorkflow({ id: `w-${id}`, input: id, message: id, thread: id }),
  );
  const read = (...args) => share(first, readThreadRecords(...args));
  const first = readThreadRecords(threads, NO_DOCUMENT, new Map(), workflows);
  // The same inputs, or new lists holding the same records, keep every record.
  assert.deepEqual(
    read([...threads], NO_DOCUMENT, new Map(), [...workflows]).map(
      (record, at) => record === first[at],
    ),
    [true, true, true],
  );
  // A new thread, and a workflow that moved on in another, change only theirs.
  const added = servedThread([agent("d", { kind: "comment" })]);
  const moving = { ...workflows[1], seen: true };
  const next = read([...threads, added], NO_DOCUMENT, new Map(), [
    workflows[0],
    moving,
    workflows[2],
  ]);
  assert.deepEqual(
    next.slice(0, 3).map((record, at) => record === first[at]),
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
  const [after] = share(
    [before],
    readThreadRecords(
      [{ ...thread, msgs: [...thread.msgs, third] }],
      reacting,
      new Map(),
      [],
    ),
  );
  // The new message is the agent's latest now, which moves the one that was; every
  // other message keeps the record it had, the reaction in force on one included.
  assert.deepEqual(
    after.msgs.map((message, at) => message === before.msgs[at]),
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
    readThreadRecords([added], reacting, new Map(), [])[0].msgs[1].reactions
      ?.choices[1]?.inForce?.id,
    "pending:down",
  );

  const [taken] = foldThreads([thread], [{ kind: "undo", undoes: "liked" }]);
  assert.deepEqual(taken.resolved, resolved);
  assert.equal(
    readThreadRecords([taken], reacting, new Map(), [])[0].msgs[1].reactions
      ?.choices[0]?.inForce,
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
  const after = share(
    before,
    readThreadRecords(
      threads,
      NO_DOCUMENT,
      new Map(),
      [],
      [],
      [{ message: "a", version: "a" }],
    ),
  );
  assert.deepEqual(
    after.map((record, at) => record === before[at]),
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
  assert.ok(await loadMarkdown());
  const named = (root, changes = {}) =>
    readThreadRecords(
      [servedThread([root], changes)],
      NO_DOCUMENT,
      new Map(),
      [],
    )[0];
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
    threadName(
      named(user({ text: "Is **this** it?" }), { title: "Retry path" }),
    ),
    "Retry path",
  );
});

// The records the server publishes for a question the agent asked and for what an
// update of the user's is owed, so a record made from them carries every field the
// server sends.
const ASKED = servedReading("question").browser.views["1"].obligations[0];
const OWED = servedReading("queues on both sides").browser.views[
  "1"
].obligations.find(
  ({ source, next_actor }) =>
    source.kind === "update" && next_actor === "agent",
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
  const [thread] = readThreadRecords(
    [source],
    NO_DOCUMENT,
    new Map(),
    [],
    [asked],
  );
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
    threadAttention({ ...thread, attention: record, workflows }, "Claude").word
      .text;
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
  const { threadCollectionAtom } =
    await import("/runtime/records/thread/state.js");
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
            ++calls === 1
              ? (reached.resolve(), blocked.promise)
              : Promise.resolve(),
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
  const { threadCollectionAtom } =
    await import("/runtime/records/thread/state.js");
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
  const { threadCollectionAtom } =
    await import("/runtime/records/thread/state.js");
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

test("a declining returnToPage does not abort an in-flight primary route", async () => {
  const { threadCollectionAtom } =
    await import("/runtime/records/thread/state.js");
  const thread = readAtom(threadCollectionAtom).threads[0];
  const workspace = document.createElement("section");
  const view = document.createElement("div");
  view.checkVisibility = () => true;
  workspace.append(view);
  document.body.append(workspace);

  const inFlightUpdate = Promise.withResolvers();
  const updateStarted = Promise.withResolvers();
  let updates = 0;
  const pageCalls = [];
  const primary = {
    owner: workspace,
    open: (_key, request) => {
      if (request.page) pageCalls.push(request);
      return request.last ? undefined : false;
    },
    reader: {
      update: () => {
        if (++updates === 2) {
          updateStarted.resolve();
          return inFlightUpdate.promise;
        }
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
    preview: {
      open: () => null,
      close: () => {},
      focusTarget: () => null,
      accompanied: () => null,
      control: () => null,
    },
  });

  // First open lands in the primary as lastResort.
  assert.equal(await router.openPageThread(thread.id, { focus: false }), view);
  // Start a second route that pauses in `update()`, then trigger `returnToPage()` while
  // the page still cannot draw the thread; the active route must finish unaborted.
  const active = router.openPageThread(thread.id, { focus: false });
  await updateStarted.promise;
  await router.returnToPage();
  assert.deepEqual(pageCalls, []);
  inFlightUpdate.resolve();
  assert.equal(await active, view);
  workspace.remove();
});

// A primary that takes a thread as the last resort, its view shown once `opening`
// resolves, or at once where there is none, and drawn once `updating` resolves, which
// throws as it is asked while `throwing()` says so; and a page that draws the thread
// once `pageDraws()` says so. The returned `pageRequests` are the primary's notices
// that the page took a thread.
function lastResortRouter({
  opening = null,
  updating = Promise.resolve(),
  throwing = () => false,
  pageDraws,
}) {
  const workspace = document.createElement("section");
  const view = document.createElement("div");
  const card = document.createElement("article");
  let shown = false;
  view.checkVisibility = () => shown;
  workspace.append(view);
  document.body.append(workspace, card);
  const pageRequests = [];
  const primary = {
    owner: workspace,
    open: (_key, request) => {
      if (request.page) pageRequests.push(request);
      if (!request.last) return false;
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
      open: () => (pageDraws() ? { presented: Promise.resolve(true) } : null),
      close: () => {},
      focusTarget: () => card,
      accompanied: () => null,
      control: () => null,
    },
  });
  const end = () => {
    workspace.remove();
    card.remove();
  };
  return { router, view, pageRequests, end };
}

// Each thread pass asks `returnToPage`, so one that runs while the primary is still
// opening a thread as the last resort, its view not yet shown, leaves the thread to go
// back to the page once the page draws it.
test("a thread pass during the primary's last-resort open leaves the thread to return to the page", async () => {
  const { threadCollectionAtom } =
    await import("/runtime/records/thread/state.js");
  const thread = readAtom(threadCollectionAtom).threads[0];
  assert.equal(thread.resolved, null);
  const opening = Promise.withResolvers();
  let pageDraws = false;
  const { router, view, pageRequests, end } = lastResortRouter({
    opening: opening.promise,
    pageDraws: () => pageDraws,
  });
  try {
    const opened = router.openPageThread(thread.id, { focus: false });
    await afterTask();
    await router.returnToPage();
    opening.resolve();
    assert.equal(await opened, view);
    pageDraws = true;
    await router.returnToPage();
    assert.deepEqual(
      pageRequests.map(({ page }) => page),
      [true],
    );
  } finally {
    end();
  }
});

// A pass while the primary is still opening a thread it shows at once, as the floating
// panel does, leaves the thread there though the page could draw it now: the user lands
// where they asked to go, and the open's end then gives the thread back to the page.
test("a thread pass during the primary's last-resort open waits for the user to land", async () => {
  const { threadCollectionAtom } =
    await import("/runtime/records/thread/state.js");
  const thread = readAtom(threadCollectionAtom).threads[0];
  assert.equal(thread.resolved, null);
  const updating = Promise.withResolvers();
  let pageDraws = false;
  const { router, view, pageRequests, end } = lastResortRouter({
    updating: updating.promise,
    pageDraws: () => pageDraws,
  });
  try {
    const opened = router.openPageThread(thread.id, { focus: false });
    await afterTask();
    pageDraws = true;
    await router.returnToPage();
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

// A primary that throws as it is asked to open a thread it already holds as the last
// resort leaves no open under way, so the next pass gives the thread back.
test("a primary that throws as it opens a thread leaves it to return to the page", async () => {
  const { threadCollectionAtom } =
    await import("/runtime/records/thread/state.js");
  const thread = readAtom(threadCollectionAtom).threads[0];
  assert.equal(thread.resolved, null);
  let throwing = false;
  let pageDraws = false;
  const { router, view, pageRequests, end } = lastResortRouter({
    throwing: () => throwing,
    pageDraws: () => pageDraws,
  });
  try {
    assert.equal(
      await router.openPageThread(thread.id, { focus: false }),
      view,
    );
    throwing = true;
    await assert.rejects(router.openPageThread(thread.id, { focus: false }));
    throwing = false;
    pageDraws = true;
    await router.returnToPage();
    assert.deepEqual(
      pageRequests.map(({ page }) => page),
      [true],
    );
  } finally {
    end();
  }
});

// The page draws a resolved thread in a card only while a reply is being written in it,
// and the reply being written in a thread the primary holds as the last resort is the
// primary's, so the thread stays there until it reopens.
test("a resolved thread the primary holds as the last resort stays there", async () => {
  const { applicationState } = await import("/runtime/state/semantic-state.js");
  const { threadCollectionAtom } =
    await import("/runtime/records/thread/state.js");
  applicationState.adopt(servedReading("suggestion accepted"));
  const thread = readAtom(threadCollectionAtom).threads[0];
  assert.ok(thread.resolved);
  let pageDraws = false;
  const { router, view, pageRequests, end } = lastResortRouter({
    opening: Promise.resolve(),
    pageDraws: () => pageDraws,
  });
  try {
    assert.equal(
      await router.openPageThread(thread.id, { focus: false }),
      view,
    );
    // A reply begun in the primary's view has the page draw the thread too.
    pageDraws = true;
    await router.returnToPage();
    assert.deepEqual(pageRequests, []);
  } finally {
    end();
  }
});

test("a primary reader returning a thenable waits for layout before update and destination", async () => {
  const { threadCollectionAtom } =
    await import("/runtime/records/thread/state.js");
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
  const { threadCollectionAtom } =
    await import("/runtime/records/thread/state.js");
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

test("showing a widget's held readings reaches only the ones it still owns", async () => {
  const { HeldReading, showHeldReadings } =
    await import("/runtime/records/thread/held-news.js");
  const widget = document.body.appendChild(document.createElement("section"));
  const shown = [];
  const reading = (name) =>
    new HeldReading(
      widget,
      () => [widget],
      () => shown.push(name),
    );
  const first = reading("first");
  const second = reading("second");
  first.dispose();
  showHeldReadings(widget);
  assert.deepEqual(shown, ["second"]);
  second.dispose();
  widget.remove();
});

test("a held reading takes its baseline from the first answer's data, read once more as it applies", async () => {
  const { HeldReading } = await import("/runtime/records/thread/held-news.js");
  const { markStateApplied } =
    await import("/runtime/readings/presentation.js");
  const { applicationState, readApplication } =
    await import("/runtime/state/semantic-state.js");
  const phase = readApplication().phase;
  // An answer's phase turns ready before its data reaches the widgets.
  applicationState.setPhase("ready");
  const region = document.body.appendChild(document.createElement("section"));
  region.getBoundingClientRect = () => new DOMRect(0, 10, 300, 100);
  let asked = 0;
  const ask = () => (asked += 1);
  const reading = (changed = ask) =>
    new HeldReading(region, () => [region], changed);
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

test("HoldReading + ShowHeld admits a held update and same-turn update in either order, and expires before any queued macrotask", async () => {
  const { Command, Html, Mount, Schema, UiAtom, UiSchema } =
    await import("/vendor/effect-ui.js");
  const { createStateAtom } = await import("/runtime/base/state-atom.js");
  const { defineWidget, HoldReading, ShowHeld, widgetProps } =
    await import("/runtime/effect-widget.js");
  await import("/runtime/host/widget-seat.js");
  const { mountTree, walkSource } =
    await import("/runtime/readings/authored-tree.js");
  const { adoptRegistry } = await import("/runtime/state/registry.js");
  const { ThreadAction } = await import("/runtime/threads.js");
  const { createHeldReading, showHeldReadings } =
    await import("/runtime/records/thread/held-news.js");
  const { mounted, setMounted } = await import("/runtime/host/mounted.js");
  const { markStateApplied } =
    await import("/runtime/readings/presentation.js");
  const { applicationState, readApplication } =
    await import("/runtime/state/semantic-state.js");

  const phase = readApplication().phase;
  const previousApp = mounted();
  applicationState.setPhase("ready");
  markStateApplied({ reading: "ready", taken: 1, activity: {} });

  const value = createStateAtom("initial");
  const Value = UiAtom.share(value.atom, {
    name: "TestHoldReadingValue",
    schema: Schema.String,
  });
  setMounted({
    ...(previousApp ?? {}),
    offlineInteractive: false,
    createHeldReading,
    showHeldReadings,
    threadActions: {
      reply: (_thread, text) => {
        value.set(text);
        return Promise.resolve({ id: "ok" });
      },
    },
  });

  const Tag = "lf-test-hold-reading-release";
  adoptRegistry({
    $layer: { generation: "hold-reading-release" },
    $modules: { [Tag]: `widgets/${Tag}.js` },
    [Tag]: {},
  });
  const Hold = HoldReading(
    { current: Schema.String },
    { current: ({ current }) => current },
  );
  const Message = UiSchema.TaggedEnum({
    Held: { shown: Schema.String, pending: Schema.Boolean },
    ShowOnly: {},
    ShowThenReply: { text: Schema.String },
    ReplyThenShow: { text: Schema.String },
  });
  defineWidget(
    Tag,
    Html.component({
      name: "TestHoldReadingHost",
      props: Schema.Struct(widgetProps),
      model: Schema.Struct({ shown: Schema.String, pending: Schema.Boolean }),
      message: Message,
      reads: { current: Value },
    }).make({
      init: () => ({ shown: value.peek(), pending: false }),
      update: {
        Held: ($, { shown, pending }) => $.evolve({ shown, pending }),
        ShowOnly: ($) => $.run(ShowHeld.make()),
        ShowThenReply: ($, { text }) =>
          $.run(
            ShowHeld.make(),
            ThreadAction.make({
              action: { kind: "reply", thread: "t1", text },
            }).pipe(Command.asNoop),
          ),
        ReplyThenShow: ($, { text }) =>
          $.run(
            ThreadAction.make({
              action: { kind: "reply", thread: "t1", text },
            }).pipe(Command.asNoop),
            ShowHeld.make(),
          ),
      },
      view: (h, model) =>
        h.div
          .attr("data-shown", model.shown)
          .attr("data-pending", String(model.pending))
          .onMount(
            Hold({ current: h.reads.current }).pipe(
              Mount.map(({ shown, pending }) =>
                Message.Held({ shown, pending }),
              ),
            ),
          )
          .children(
            h.button.attr("data-act", "show").on("click", Message.ShowOnly()),
            h.button
              .attr("data-act", "show-then-reply")
              .on("click", Message.ShowThenReply({ text: "optimistic-1" })),
            h.button
              .attr("data-act", "reply-then-show")
              .on("click", Message.ReplyThenShow({ text: "optimistic-2" })),
          ),
    }),
  );
  const container = document.body.appendChild(document.createElement("div"));
  const template = document.createElement("template");
  template.innerHTML = `<${Tag} id="hold-host"></${Tag}>`;
  const tree = mountTree(container, walkSource(template.content));
  try {
    await flushMicrotasks();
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

    // 2. ShowHeld BEFORE ThreadAction in one click while a remote edit is held
    // admits the optimistic reply immediately.
    host.querySelector('[data-act="show-then-reply"]').click();
    await flushMicrotasks();
    assert.equal(box.getAttribute("data-shown"), "optimistic-1");
    assert.equal(box.getAttribute("data-pending"), "false");

    // 3. Subsequent passive remote edit is held again.
    value.set("remote-2");
    await flushMicrotasks();
    assert.equal(box.getAttribute("data-shown"), "optimistic-1");
    assert.equal(box.getAttribute("data-pending"), "true");

    // 4. ThreadAction BEFORE ShowHeld in one click while a remote edit is held
    // also admits the optimistic reply immediately.
    host.querySelector('[data-act="reply-then-show"]').click();
    await flushMicrotasks();
    assert.equal(box.getAttribute("data-shown"), "optimistic-2");
    assert.equal(box.getAttribute("data-pending"), "false");

    // 5. Imperative ShowHeld before a synchronous prop change outside root.send
    // waits for the owner's commit and admits the update.
    value.set("remote-3");
    await flushMicrotasks();
    assert.equal(box.getAttribute("data-shown"), "optimistic-2");
    assert.equal(box.getAttribute("data-pending"), "true");
    showHeldReadings(host);
    value.set("optimistic-3");
    await flushMicrotasks();
    assert.equal(box.getAttribute("data-shown"), "optimistic-3");
    assert.equal(box.getAttribute("data-pending"), "false");

    // 6. Plain "Show updates" (no prop change) admits a held remote edit.
    value.set("remote-4");
    await flushMicrotasks();
    assert.equal(box.getAttribute("data-shown"), "optimistic-3");
    assert.equal(box.getAttribute("data-pending"), "true");
    host.querySelector('[data-act="show"]').click();
    await flushMicrotasks();
    assert.equal(box.getAttribute("data-shown"), "remote-4");
    assert.equal(box.getAttribute("data-pending"), "false");

    // 7. A macrotask queued *before* a no-op ShowHeld must still see the release expired.
    const queued = new Promise((resolve) => {
      setTimeout(() => {
        value.set("remote-queued");
        resolve();
      }, 0);
    });
    host.querySelector('[data-act="show"]').click();
    await queued;
    await flushMicrotasks();
    assert.equal(box.getAttribute("data-shown"), "remote-4");
    assert.equal(box.getAttribute("data-pending"), "true");
  } finally {
    tree.close();
    container.remove();
    setMounted(previousApp);
    applicationState.setPhase(phase);
  }
});

test("an implicit HeldReading treats null as a real accepted baseline", async () => {
  const { HeldReading } = await import("/runtime/records/thread/held-news.js");
  const { markStateApplied } =
    await import("/runtime/readings/presentation.js");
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
    assert.deepEqual(
      held.decide({ branch: "main" }, { hasShown: true, shown: null }),
      {
        shown: { branch: "main" },
        pending: false,
      },
    );
  } finally {
    held.dispose();
    region.remove();
    applicationState.setPhase(phase);
  }
});

test("HoldReading passes current through with pending false when no Leaf app is mounted", async () => {
  const { Html, Mount, Schema, UiSchema } =
    await import("/vendor/effect-ui.js");
  const { defineWidget, HoldReading, widgetProps } =
    await import("/runtime/effect-widget.js");
  const Msg = UiSchema.TaggedEnum({
    Read: { value: Schema.String, pending: Schema.Boolean },
    Advance: {},
  });
  const Hold = HoldReading(
    { value: Schema.String },
    { current: ({ value }) => value },
  );
  const seen = [];
  const Probe = Html.component({
    name: "OffLeafHoldProbe",
    props: Schema.Struct(widgetProps),
    model: Schema.Struct({
      input: Schema.String,
      shown: Schema.String,
      pending: Schema.Boolean,
    }),
    message: Msg,
  }).make({
    init: () => ({ input: "first", shown: "first", pending: false }),
    update: {
      Read: ($, { value, pending }) => {
        seen.push({ value, pending });
        return $.evolve({ shown: value, pending });
      },
      Advance: ($) => $.evolve({ input: "second" }),
    },
    view: (h, model) =>
      h.div.children(
        h.p
          .onMount(
            Hold({ value: model.input }).pipe(
              Mount.map(({ shown, pending }) =>
                Msg.Read({ value: shown, pending }),
              ),
            ),
          )
          .children(model.shown),
        h.button.attr("data-advance", "").on("click", Msg.Advance()),
      ),
  });
  const tag = "lf-off-leaf-hold-probe";
  const interactive = document.documentElement.hasAttribute(
    "data-lf-interactive",
  );
  document.documentElement.removeAttribute("data-lf-interactive");
  try {
    if (!customElements.get(tag)) defineWidget(tag, Probe);
    const el = document.createElement(tag);
    document.body.append(el);
    try {
      await afterTask();
      el.querySelector("[data-advance]").click();
      await afterTask();
      assert.equal(el.querySelector("p")?.textContent, "second");
      assert.deepEqual(seen.at(-1), { value: "second", pending: false });
    } finally {
      el.remove();
    }
  } finally {
    document.documentElement.toggleAttribute(
      "data-lf-interactive",
      interactive,
    );
  }
});

// A seat's whole reading of one thread, its opening saying `text`, as a seat hands its
// held news (held-news.js, `HeldNews.prepare`).
const HELD_BASE = servedThread([
  {
    id: "opening",
    seq: 1,
    kind: "comment",
    author: "user",
    text: "old",
    body: { text: "old" },
  },
]);
const heldReading = (text) => {
  const source = {
    ...HELD_BASE,
    msgs: HELD_BASE.msgs.map((message) => ({
      ...message,
      text,
      body: { ...message.body, text },
    })),
  };
  source.root = source.msgs[0];
  const descriptor = (source) => ({
    id: source.id,
    key: source.id,
    source,
    messages: source.msgs,
    resolved: source.resolved,
    summaries: source.summaries,
    reread: (held) => descriptor(held),
  });
  return { threads: [descriptor(source)], ready: true, gestured: [] };
};

test("prepared thread readings consume only their own held-news release", async () => {
  const { HeldNews } = await import("/runtime/records/thread/held-news.js");
  const reading = heldReading;
  for (const earlier of [false, true])
    assert.equal(
      await (async (earlier) => {
        const owner = document.createElement("section");
        document.body.append(owner);
        const held = new HeldNews(
          owner,
          () => ({ node: owner, newsMoves: () => true }),
          () => {},
        );
        const options = { row: false };
        held.prepare(reading("old"), options).commit();
        if (earlier) held.release();
        const pending = held.prepare(reading("new"), options);
        held.release();
        pending.commit();
        const replacement = held.prepare(reading("new"), options);
        const opened =
          replacement.reading.threads[0].source.msgs[0].text === "new";
        replacement.commit();
        const next = held.prepare(reading("later"), options);
        const holdingAgain =
          next.reading.threads[0].source.msgs[0].text === "new" &&
          Boolean(next.reading.threads[0].news);
        held.dispose();
        owner.remove();
        return opened && holdingAgain;
      })(earlier),
      true,
    );
});

// A seat holding news of a thread, whose draw `draw()` gives each time the seat is asked
// to draw again, counted in `draws`.
async function heldSeat(draw) {
  const { HeldNews } = await import("/runtime/records/thread/held-news.js");
  const owner = document.createElement("section");
  document.body.append(owner);
  const counts = { draws: 0 };
  const held = new HeldNews(
    owner,
    () => ({ node: owner, newsMoves: () => true }),
    () => {
      counts.draws++;
      return draw();
    },
  );
  held.prepare(heldReading("old")).commit();
  held.prepare(heldReading("new")).commit();
  const end = () => {
    held.dispose();
    owner.remove();
  };
  return { held, counts, id: HELD_BASE.id, end };
}
// Whether `promise` has settled once the microtasks queued now have run.
const settledNow = async (promise) => {
  let settled = false;
  void promise.then(
    () => (settled = true),
    () => (settled = true),
  );
  await afterTask();
  return settled;
};

// A release whose draw ended without drawing it is asked again by the next call, and
// every caller while a draw runs shares its wait, which settles as that draw ends.
test("held news asks again for a draw that ended without showing it", async () => {
  let draw = Promise.withResolvers();
  const { held, counts, id, end } = await heldSeat(() => draw.promise);
  try {
    const first = held.show(id);
    const second = held.show(id);
    assert.equal(counts.draws, 1);
    draw.reject(new Error("the draw failed"));
    assert.equal(await settledNow(Promise.all([first, second])), true);
    draw = Promise.withResolvers();
    const again = held.show(id);
    assert.equal(counts.draws, 2);
    draw.resolve();
    assert.equal(await settledNow(again), true);
  } finally {
    end();
  }
});

// A release the seat made itself, as a change of view does (`release`), still asks for
// the draw that shows it when the user asks to see the news.
test("held news the seat released itself is drawn when the user asks for it", async () => {
  const { held, counts, id, end } = await heldSeat(() => Promise.resolve());
  try {
    held.release();
    assert.equal(await settledNow(held.show(id)), true);
    assert.equal(counts.draws, 1);
  } finally {
    end();
  }
});

// A release settles once the reading that takes it is on screen: the draw its drawer
// says puts it there (`commit`), not the commit itself.
test("held news shows once the draw that takes its release is on screen", async () => {
  const { held, id, end } = await heldSeat(() => new Promise(() => {}));
  try {
    const shown = held.show(id);
    const drawn = Promise.withResolvers();
    held.prepare(heldReading("new")).commit(drawn.promise);
    assert.equal(await settledNow(shown), false);
    drawn.resolve();
    assert.equal(await settledNow(shown), true);
  } finally {
    end();
  }
});

test("held news keeps a reaction taken back elsewhere as it was drawn", async () => {
  const { HeldNews } = await import("/runtime/records/thread/held-news.js");
  /** @param {boolean} taken */
  const reading = (taken) => {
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
    const source = servedThread([
      said("opening", 1, "user", null, "Ship it?"),
      said("answer", 2, "agent", "opening", "Ready."),
      mark,
      said("kept", 4, "agent", "mark", "Keeping it."),
    ]);
    const descriptor = (source) => ({
      id: source.id,
      key: source.key,
      source,
      messages: source.msgs,
      resolved: source.resolved,
      summaries: source.summaries,
      reread: (held) => descriptor(held),
    });
    return { threads: [descriptor(source)], ready: true, gestured: [] };
  };
  const owner = document.createElement("section");
  document.body.append(owner);
  const held = new HeldNews(
    owner,
    () => ({ node: owner, newsMoves: () => true }),
    () => {},
  );
  held.prepare(reading(false), { row: false }).commit();
  const next = held.prepare(reading(true), { row: false });
  const drawn = next.reading.threads[0].source;
  const mark = drawn.msgs.find(({ id }) => id === "mark");
  held.dispose();
  owner.remove();
  assert.equal(mark?.emoji, "👍");
  assert.equal(mark?.withdrawn, undefined);
  // The held thread's turns are those of the messages it holds, so a package reading
  // them draws what the seat does: the mark still a reaction, and no turn.
  assert.deepEqual(
    drawn.turns.map(({ id }) => id),
    ["opening", "answer", "kept"],
  );
});

test("a thread commits when drawn, and abandoned renders call nothing", async (t) => {
  const { createPrimaryReader } =
    await import("/runtime/records/thread/primary-reader.js");
  const { applicationState } = await import("/runtime/state/semantic-state.js");
  applicationState.identify(1);
  applicationState.adopt(servedReading("suggestion closes a thread"));
  await loadMarkdown();
  const owner = document.createElement("section");
  const outlet = document.createElement("div");
  owner.append(outlet);
  document.body.append(owner);
  const root = agent("commit-question", { kind: "comment", author: "user" });
  const collection = (text = null) => ({
    phase: "ready",
    threads: readThreadRecords(
      [
        servedThread([
          root,
          ...(text ? [agent("commit-answer", { seq: 2, text })] : []),
        ]),
      ],
      NO_DOCUMENT,
      new Map(),
      [],
      [],
      [],
      [],
    ),
  });
  let intent = "opening";
  let deferred = null;
  const drawn = [];
  const reader = createPrimaryReader(
    owner,
    (reading, parts) => {
      const captured = intent;
      parts.thread(reading.threads[0].key, outlet, {
        drawn: () => drawn.push({ captured, text: outlet.textContent }),
      });
      return deferred?.promise;
    },
    {
      // Every thread draws its reply box; this stands in for the box's input wiring,
      // which composing-input.test.mjs covers.
      reply: {
        wireInput: () =>
          Object.assign(() => {}, {
            value: () => "",
            button: () => null,
            load() {},
            cancelDictation() {},
          }),
      },
      reaction: {},
      read: {
        observeMessage: () => () => {},
        observeFeedback: () => () => {},
        observeSummary: () => () => {},
      },
    },
    () => Promise.resolve(),
    { answersAtOnce: true },
  );
  t.after(() => {
    reader.unregister();
    owner.remove();
  });
  const never = new AbortController().signal;
  // What the reader draws by: a page that has read the log, with no gesture in flight.
  const CONTEXT = { agent: "the agent", ready: true, gestured: [] };
  await reader.prepare(CONTEXT, collection(), NO_DOCUMENT, never).paint();
  assert.equal(drawn.length, 1);

  for (const abandoned of ["superseded", "cancelled"]) {
    intent = abandoned;
    const cancellation = new AbortController();
    deferred = Promise.withResolvers();
    const pending = reader.prepare(
      CONTEXT,
      collection("Never drawn"),
      NO_DOCUMENT,
      cancellation.signal,
    );
    deferred = null;
    intent = "later navigation";
    const count = drawn.length;
    let accepted;
    if (abandoned === "superseded")
      accepted = reader.prepare(
        CONTEXT,
        collection("Drawn answer"),
        NO_DOCUMENT,
        never,
      );
    else cancellation.abort();
    assert.equal(await pending, null);
    assert.equal(drawn.length, count);
    accepted ??= reader.prepare(
      CONTEXT,
      collection("Drawn answer"),
      NO_DOCUMENT,
      never,
    );
    const painted = accepted.paint();
    // The callback follows the thread's draw, and the draws that move the widgets of
    // its messages, before asynchronous preparation.
    await afterTask();
    await authoredSettled();
    assert.equal(drawn.at(-1).captured, "later navigation");
    assert.match(drawn.at(-1).text, /Drawn answer/);
    await painted;
    await reader.prepare(CONTEXT, collection(), NO_DOCUMENT, never).paint();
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
  assert.deepEqual(
    threadChange(before, reading([root, turn], "More work")).answers,
    {
      turn: "followup",
      reply: null,
    },
  );
  // Undo removes the interjection while work on the original question continues.
  assert.equal(
    threadChange(before, reading([root], "More work")).answers,
    null,
  );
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
  const { loadMarkdown } = await import("/runtime/lib/markdown.js");
  adoptRegistry({ $layer: { generation: "authored-copy" } });
  assert.equal(await loadMarkdown(), true);
  const text = "Agent **words**\n\n<p>A <strong>captured</strong> answer.</p>";
  const source = agent("authored-copy", { kind: "comment", text, html: true });
  const prepared = await prepareAuthoredMessage(source, source.id);
  const [thread] = readThreadRecords(
    [servedThread([source])],
    {
      ...NO_DOCUMENT,
      messageBodies: new Map([
        [source.id, new Map([[source.id, prepared.body]])],
      ]),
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

test("the widgets of every drawing's messages stand before settling resolves", async () => {
  const { adoptRegistry } = await import("/runtime/state/registry.js");
  const { loadMarkdown } = await import("/runtime/lib/markdown.js");
  const { MessageHandle, HOLDS, settleDrawn } =
    await import("/runtime/records/thread/messages.js");
  adoptRegistry({ $layer: { generation: "authored-settling" } });
  assert.equal(await loadMarkdown(), true);
  // Two agent messages holding HTML, each prepared as the page prepares them.
  const read = async (id) => {
    const text = `<p>The ${id} answer.</p>`;
    const source = agent(id, { kind: "comment", text, html: true });
    const prepared = await prepareAuthoredMessage(source, source.id);
    const [thread] = readThreadRecords(
      [servedThread([source])],
      {
        ...NO_DOCUMENT,
        messageBodies: new Map([
          [source.id, new Map([[source.id, prepared.body]])],
        ]),
      },
      new Map(),
      [],
    );
    return (authoredRank) =>
      messageReading(thread.root, {
        agent: "the agent",
        authoredRank,
        workflows: [],
      });
  };
  const first = await read("settling-first");
  const second = await read("settling-second");
  // A drawing of a message whose owner draws it again as a later task's work, as a
  // view's draw lands; `redrawn` lists the draws that have landed.
  const redrawn = [];
  const drawing = (name) => {
    const node = document.createElement("div");
    const handle = new MessageHandle(
      { reply: {}, edit: { drawn: () => {} } },
      {
        redraw: () =>
          new Promise((landed) =>
            setTimeout(() => {
              redrawn.push(name);
              landed();
            }),
          ),
        committed: () => Promise.resolve(),
      },
    );
    return { node, handle };
  };
  // The margin's drawing of the first message holds its widgets.
  const margin = drawing("margin");
  document.body.append(margin.node);
  margin.handle.drew(margin.node);
  margin.handle.present(first(HOLDS.margin));
  settleDrawn(Promise.resolve());
  await authoredSettled();
  // The reader draws the first message too; it outranks the margin once its draw shows
  // it, so settling moves the widgets there, which draws both again.
  const reader = drawing("reader");
  reader.handle.present(first(HOLDS.reader));
  settleDrawn(
    Promise.resolve().then(() => {
      document.body.append(reader.node);
      reader.handle.drew(reader.node);
    }),
  );
  // Another part draws the second message, whose widgets need no move.
  const part = drawing("part");
  document.body.append(part.node);
  part.handle.drew(part.node);
  part.handle.present(second(HOLDS.reader));
  settleDrawn(Promise.resolve());
  await authoredSettled();
  assert.deepEqual(redrawn.toSorted(), ["margin", "reader"]);
  for (const { node } of [margin, reader, part]) node.remove();
});

test("pending edits and pending undos of admitted edits do not reuse stale captured body.text", () => {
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
  const served = {
    ...servedThread([root]),
    revisions: [
      {
        id: "e1",
        seq: 2,
        message: "m1",
        ts: "2026-01-01T00:01:00Z",
        was: "Original words",
      },
    ],
  };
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

  // Pending undo of the admitted edit restores the prior version and falls through to `was`.
  const withPendingUndo = foldThreads(
    [served],
    [{ kind: "undo", author: "user", attempt: "a2", undoes: "e1" }],
  );
  const [undone] = readThreadRecords(withPendingUndo, doc, new Map(), []);
  assert.equal(undone.root.body.text, "Original words");
});
