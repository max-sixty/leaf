import assert from "node:assert/strict";
import test from "node:test";
import "./boot.mjs";

import {
  combineSemanticNews,
  currentSemanticNews,
  newsMoment,
  observeSemanticNews,
  semanticNewsNotice,
  semanticNewsReading,
} from "/runtime/host/semantic-news.js";
import { servedThread, servedWorkflow } from "../served.mjs";
import { readAtom } from "/runtime/base/state-atom.js";

// `unread: false` leaves a message out of its thread's server `unread` reading: read
// already, or not agent content at all (a reaction). `agent`
// is the name the server serves an agent's message under.
const message = (id, extra = {}) => ({
  id,
  seq: 1,
  author: "agent",
  agent: "Agent",
  kind: "reply",
  text: `Words of ${id}.`,
  // The served content version: its latest rewrite's id, else its own.
  content_version: extra.edited?.id ?? id,
  ...extra,
});
// A notice's parts as the live region hears them.
const words = (parts) => parts.map((part) => part.text).join("");
const said = (news) => words(semanticNewsNotice(news));
const thread = (id, msgs, leading = null) =>
  servedThread(
    msgs.map(({ unread: _unread, ...served }) => served),
    {
      id,
      leading,
      unread: Object.fromEntries(
        msgs
          .filter((item) => item.unread !== false)
          .map((item) => [item.id, item.content_version]),
      ),
    },
  );
const item = (id, thread = null) => ({
  id,
  thread,
  message: thread,
  source: { kind: "widget", id },
  next_actor: "user",
});
// A question asked in words: the agent's message `id` carrying `question`.
const replyQuestion = (id) => ({
  id,
  thread: "t",
  message: id,
  source: { kind: "message", id },
  next_actor: "user",
});
const reading = ({
  threads = [],
  pageQuestions = [],
  threadQuestions = [],
  workflows = [],
  onMe = 0,
} = {}) => ({
  questions: [...pageQuestions, ...threadQuestions],
  thread: { threads },
  workflows,
  onMe,
});
const kinds = (result) => result.news.map((item) => item.kind);
// An update's workflow that the harness gave up on, or that went quiet.
const responseFailure = (source, reason = "handed_back") =>
  servedWorkflow({
    id: "input",
    input: "input",
    subject: { kind: "thread", id: "t" },
    thread: "t",
    coordinate: ["thread", "t"],
    seq: 3,
    task: "input",
    state: reason === "handed_back" ? "waiting" : "stalled",
    reason,
    taken_in: true,
    failure: source,
  });

test("accepted messages and questions on the user arrive together after a quiet baseline", () => {
  const old = reading({
    threads: [thread("t", [message("old", { unread: false })])],
    pageQuestions: [item("existing")],
  });
  const baseline = observeSemanticNews(null, old);
  assert.deepEqual(baseline.news, []);
  assert.deepEqual(observeSemanticNews(baseline.observed, old).news, []);

  const next = reading({
    threads: [
      thread(
        "t",
        [message("old", { unread: false }), message("new", { seq: 2 })],
        "new",
      ),
    ],
    pageQuestions: [item("existing"), item("new")],
    threadQuestions: [replyQuestion("new")],
  });
  const arrived = observeSemanticNews(baseline.observed, next);
  // A reply and both scopes of question may share a source id. Combining notices
  // must preserve all three facts while removing repeated observations of them.
  assert.deepEqual(
    arrived.news.map((item) => [item.kind, item.thread, item.source ?? item.version]),
    [
      ["agent_content", "t", "new"],
      ["user_question", null, "new"],
      ["user_question", "t", "new"],
    ],
  );
  assert.deepEqual(combineSemanticNews(arrived.news, arrived.news), arrived.news);
  assert.deepEqual(observeSemanticNews(arrived.observed, next).news, []);
});

test("structural questions own their thread question and reopening starts a new episode", () => {
  const baseline = observeSemanticNews(null, reading());
  const owed = reading({
    threads: [thread("t", [message("question")], "choice")],
    pageQuestions: [item("other")],
    threadQuestions: [item("choice", "t")],
  });
  const first = observeSemanticNews(baseline.observed, owed);
  assert.deepEqual(
    first.news.map((item) => [item.kind, item.thread, item.source ?? item.version]),
    [
      ["agent_content", "t", "question"],
      ["user_question", null, "other"],
      ["user_question", "t", "choice"],
    ],
  );
  const answered = observeSemanticNews(
    first.observed,
    reading({
      threads: [thread("t", [message("question", { unread: false })])],
      pageQuestions: [item("other")],
    }),
  );
  assert.deepEqual(answered.news, []);
  const reopenedReading = structuredClone(owed);
  reopenedReading.thread.threads[0].unread = [];
  const reopened = observeSemanticNews(answered.observed, reopenedReading);
  assert.deepEqual(
    reopened.news.map(({ kind, thread, source }) => [kind, thread, source]),
    [["user_question", "t", "choice"]],
  );
  assert.equal(said(reopened.news), "New On Me");
  const queued = combineSemanticNews(first.news, reopened.news);
  assert.equal(queued.length, 4);
  const current = currentSemanticNews(queued, reopenedReading, reopened.observed);
  assert.deepEqual(
    current.map(({ kind, thread, source }) => [kind, thread, source]),
    [
      ["user_question", null, "other"],
      ["user_question", "t", "choice"],
    ],
  );
  assert.equal(said(current), "2 new On Me");
  assert.deepEqual(combineSemanticNews(reopened.news, reopened.news), reopened.news);
  assert.deepEqual(observeSemanticNews(reopened.observed, owed).news, []);
});

test("a second question in the same waiting thread has its own source version", () => {
  const firstQuestion = reading({
    threadQuestions: [replyQuestion("first")],
    threads: [thread("t", [message("first")], "first")],
  });
  const baseline = observeSemanticNews(null, firstQuestion);
  const next = observeSemanticNews(
    baseline.observed,
    reading({
      threadQuestions: [replyQuestion("second")],
      threads: [
        thread("t", [message("first"), message("second", { seq: 2 })], "second"),
      ],
    }),
  );
  assert.deepEqual(
    next.news.map((item) => [item.kind, item.thread, item.source ?? item.version]),
    [
      ["agent_content", "t", "second"],
      ["user_question", "t", "second"],
    ],
  );
});

test("current content versions and admitted messages determine arrivals", () => {
  const baseline = observeSemanticNews(
    null,
    reading({ threads: [thread("t", [message("original")])] }),
  );
  const next = reading({
    threads: [
      thread("t", [
        message("original", { edited: { id: "last-edit", seq: 5 } }),
        message("reaction", { emoji: "👍", unread: false }),
        message("failed-reply", { failure: "turn_failed" }),
      ]),
    ],
    workflows: [responseFailure({ id: "failed-reply" })],
  });
  const changed = observeSemanticNews(baseline.observed, next);
  assert.deepEqual(kinds(changed), ["agent_content", "response_failure"]);
  assert.equal(changed.news[0].version, "last-edit");
  assert.equal(changed.news[0].message.id, "original");
  assert.equal(
    said(currentSemanticNews(changed.news, next, changed.observed)),
    "Edited: Words of original. · Not answered",
  );
  const same = observeSemanticNews(
    changed.observed,
    reading({
      threads: [
        thread("t", [message("original", { edited: { id: "last-edit", seq: 5 } })]),
      ],
    }),
  );
  assert.deepEqual(same.news, []);
});

test("a failed answer to a move in a thread's markup is news about that thread", () => {
  const baseline = observeSemanticNews(null, reading());
  // The server stamps the thread whose markup holds the widget.
  const move = {
    ...responseFailure({ attempt: "attempt" }),
    subject: { kind: "widget", id: "pick" },
    coordinate: ["pick", "pick", "choose"],
  };
  const failed = observeSemanticNews(baseline.observed, reading({ workflows: [move] }));
  assert.deepEqual(
    failed.news.map(({ kind, thread }) => [kind, thread]),
    [["response_failure", "t"]],
  );
});

test("an update handed back to the user is news once, as its failed response", () => {
  const baseline = observeSemanticNews(null, reading());
  // The update's task stands on the user, On Me lists it, and the view serves it among
  // its tasks rather than its questions.
  const task = {
    id: "input",
    thread: "t",
    message: "input",
    source: { kind: "update", id: "input", subject: { kind: "thread", id: "t" } },
    next_actor: "user",
  };
  const { questions, thread: threads } = reading();
  const handedBack = observeSemanticNews(
    baseline.observed,
    semanticNewsReading({
      effective: {
        view: { questions, tasks: [task], thread: threads },
        on_lists: { on_user: [task] },
      },
      authoritative: { workflows: [responseFailure({ id: "failure" })] },
    }),
  );
  assert.deepEqual(kinds(handedBack), ["response_failure"]);
});

test("a response failure announces once per attempt and retrying is not recovery", () => {
  const baseline = observeSemanticNews(null, reading());
  const quiet = observeSemanticNews(
    baseline.observed,
    reading({
      workflows: [responseFailure({ attempt: "attempt" }, "quiet")],
    }),
  );
  assert.deepEqual(quiet.news, []);
  const failedReading = reading({
    workflows: [responseFailure({ attempt: "attempt" })],
  });
  const failed = observeSemanticNews(quiet.observed, failedReading);
  assert.deepEqual(kinds(failed), ["response_failure"]);
  assert.deepEqual(
    failed.news
      .filter(({ kind }) => kind === "response_failure")
      .map(({ input, thread }) => [input, thread]),
    [["input", "t"]],
  );
  assert.deepEqual(observeSemanticNews(failed.observed, failedReading).news, []);
  const anotherAttempt = observeSemanticNews(
    failed.observed,
    reading({
      workflows: [responseFailure({ attempt: "another-attempt" })],
    }),
  );
  assert.deepEqual(kinds(anotherAttempt), ["response_failure"]);
  assert.equal(combineSemanticNews(failed.news, anotherAttempt.news).length, 2);
  const retrying = observeSemanticNews(
    anotherAttempt.observed,
    reading({
      workflows: [],
    }),
  );
  assert.deepEqual(retrying.news, []);
  const recovered = observeSemanticNews(
    retrying.observed,
    reading({
      threads: [thread("t", [message("answered", { responds: "input", seq: 4 })])],
    }),
  );
  assert.deepEqual(kinds(recovered), ["agent_content"]);
});

test("a settled failure before one read cannot announce a stale failure", () => {
  const baseline = observeSemanticNews(null, reading());
  const settled = observeSemanticNews(
    baseline.observed,
    reading({
      threads: [
        thread("t", [
          message("failed", { responds: "input", seq: 2, failure: "turn_failed" }),
          message("answer", { responds: "input", seq: 4 }),
        ]),
      ],
      workflows: [],
    }),
  );
  assert.deepEqual(
    settled.news.map(({ kind, thread, version }) => [kind, thread, version]),
    [["agent_content", "t", "answer"]],
  );
});

test("page questions come from the shown revision, not a waiting activation", () => {
  const shown = reading({ pageQuestions: [item("shown")] });
  const waiting = reading({ pageQuestions: [item("waiting")] });
  const selected = semanticNewsReading({
    effective: {
      view: { questions: shown.questions, thread: shown.thread },
      on_lists: { on_user: [item("shown")] },
    },
    authoritative: {
      active: { revision: 2 },
      browser: {
        views: {
          1: { questions: shown.questions, thread: shown.thread },
          2: { questions: waiting.questions, thread: waiting.thread },
        },
      },
      workflows: [],
    },
  });
  assert.deepEqual(selected.questions, [item("shown")]);
  assert.equal(selected.onMe, 1);
});

test("a reading that empties On Me says so while the list stays empty", () => {
  // A list empty from the first reading is no news.
  const baseline = observeSemanticNews(null, reading());
  assert.deepEqual(baseline.news, []);
  const owed = observeSemanticNews(
    baseline.observed,
    reading({ pageQuestions: [item("only")], onMe: 1 }),
  );
  const emptied = observeSemanticNews(owed.observed, reading());
  assert.deepEqual(kinds(emptied), ["on_me_empty"]);
  assert.equal(said(emptied.news), "Nothing waiting on me");
  assert.deepEqual(observeSemanticNews(emptied.observed, reading()).news, []);
  // A list that fills again before the notice shows takes it back.
  const refilled = reading({ pageQuestions: [item("next")], onMe: 1 });
  const again = observeSemanticNews(emptied.observed, refilled);
  const queued = combineSemanticNews(emptied.news, again.news);
  assert.equal(
    said(currentSemanticNews(queued, refilled, again.observed)),
    "New On Me",
  );
});

test("a new message speaks for itself, with what it asks of the user", () => {
  const baseline = observeSemanticNews(null, reading());
  const current = reading({
    threadQuestions: [replyQuestion("answer")],
    threads: [
      thread(
        "t",
        [message("answer", { agent: "Sam", text: "Does this answer your question?" })],
        "answer",
      ),
    ],
  });
  const result = observeSemanticNews(baseline.observed, current);
  assert.equal(
    said(currentSemanticNews(result.news, current, result.observed)),
    "Does this answer your question?",
  );
  assert.deepEqual(combineSemanticNews(result.news, result.news), result.news);
  // Something else new on the user's list is its own fact, counted by the list's name.
  const more = reading({
    pageQuestions: [item("elsewhere")],
    threadQuestions: [replyQuestion("answer")],
    threads: current.thread.threads,
  });
  const both = observeSemanticNews(baseline.observed, more);
  assert.equal(
    said(currentSemanticNews(both.news, more, both.observed)),
    "Does this answer your question? · New On Me",
  );
});

test("deferred news drops superseded failures and edits", () => {
  const baseline = observeSemanticNews(null, reading());
  const failedReading = reading({
    threads: [thread("t", [message("answer", { edited: { id: "edit-a", seq: 2 } })])],
    workflows: [responseFailure({ attempt: "attempt" })],
  });
  const failed = observeSemanticNews(baseline.observed, failedReading);
  const answeredReading = reading({
    threads: [
      thread("t", [
        message("answer", { edited: { id: "edit-b", seq: 3 } }),
        message("recovered", { seq: 4 }),
      ]),
    ],
  });
  const answered = observeSemanticNews(failed.observed, answeredReading);
  const queued = combineSemanticNews(failed.news, answered.news);
  const current = currentSemanticNews(queued, answeredReading, answered.observed);
  assert.deepEqual(
    current.map(({ kind, thread, version }) => [kind, thread, version]),
    [
      ["agent_content", "t", "edit-b"],
      ["agent_content", "t", "recovered"],
    ],
  );
  assert.equal(said(current), "2 replies in 1 thread");
});

test("a notice sets the agent's words apart from Leaf's news", () => {
  // The agent's words stand as it wrote them, and its acts as Leaf relays them; what
  // became of an answer and what else is new are Leaf's, in italic where the seat
  // draws them.
  const voices = (news) =>
    semanticNewsNotice(news).map((part) => [part.text, part.voice]);
  assert.deepEqual(
    voices([
      { kind: "agent_content", key: "content:m1", thread: "a", message: message("m1") },
      { kind: "response_failure", key: "failure:f1" },
      { kind: "user_question", key: "question:o1:1", message: "another" },
    ]),
    [
      ["Words of m1.", "agent"],
      [" · ", "leaf"],
      ["Not answered", "leaf"],
      [" · ", "leaf"],
      ["New On Me", "leaf"],
    ],
  );
  const edited = message("m2", { edited: { id: "edit", seq: 2 } });
  assert.deepEqual(
    voices([
      { kind: "agent_content", key: "content:m2", thread: "a", message: edited },
    ]),
    [["Edited: Words of m2.", "agent"]],
  );
  assert.deepEqual(semanticNewsNotice([]), []);
});

test("a deferred failure stands while it fails and disappears once cleared", () => {
  const baseline = observeSemanticNews(null, reading());
  const failing = reading({ workflows: [responseFailure({ attempt: "attempt" })] });
  const failed = observeSemanticNews(baseline.observed, failing);
  assert.equal(
    said(currentSemanticNews(failed.news, failing, failed.observed)),
    "Not answered",
  );
  assert.deepEqual(currentSemanticNews(failed.news, reading(), failed.observed), []);
});

test("agent content is news while it is unread, including on the first reading", () => {
  const waiting = reading({
    threads: [
      thread("t", [
        message("away", { seq: 1 }),
        message("seen", { seq: 2, unread: false }),
      ]),
    ],
  });
  const opened = observeSemanticNews(null, waiting);
  assert.deepEqual(
    opened.news.map(({ kind, thread, version }) => [kind, thread, version]),
    [["agent_content", "t", "away"]],
  );
  assert.equal(
    said(currentSemanticNews(opened.news, waiting, opened.observed)),
    "Words of away.",
  );
  // Taken in before the notice could show — here, or in another tab — it drops out.
  const taken = reading({
    threads: [
      thread("t", [
        message("away", { seq: 1, unread: false }),
        message("seen", { seq: 2, unread: false }),
      ]),
    ],
  });
  assert.deepEqual(currentSemanticNews(opened.news, taken, opened.observed), []);
  // A reply another tab already read arrives read, and is no news here.
  const later = observeSemanticNews(
    opened.observed,
    reading({
      threads: [
        thread("t", [
          message("away", { seq: 1, unread: false }),
          message("elsewhere", { seq: 3, unread: false }),
        ]),
      ],
    }),
  );
  assert.deepEqual(later.news, []);
});

test("content this tab saw read is no news when an undo makes it unread again", () => {
  const resolved = reading({
    threads: [thread("t", [message("answer", { unread: false })])],
  });
  const seen = observeSemanticNews(null, resolved);
  assert.deepEqual(seen.news, []);
  // The undo of the resolve that had marked the answer read.
  const reopened = reading({ threads: [thread("t", [message("answer")])] });
  assert.deepEqual(observeSemanticNews(seen.observed, reopened).news, []);
  // A rewrite of it is a new version, and news.
  const rewritten = reading({
    threads: [thread("t", [message("answer", { edited: { id: "rewrite" } })])],
  });
  assert.deepEqual(
    observeSemanticNews(seen.observed, rewritten).news.map(({ version }) => version),
    ["rewrite"],
  );
});

test("words that reach a thread the user resolved are no news until it reopens", () => {
  // The agent's answer to a request the user resolved over goes in unannounced
  // (`thread.post_reply`), so the server serves it unread in a thread still resolved.
  const closed = {
    ...thread("t", [message("answer")]),
    resolved: { author: "user" },
  };
  const quiet = observeSemanticNews(null, reading({ threads: [closed] }));
  assert.deepEqual(quiet.news, []);
  // The agent's reopen brings the thread back holding the same words, which are news
  // now.
  const reopened = observeSemanticNews(
    quiet.observed,
    reading({ threads: [thread("t", [message("answer")])] }),
  );
  assert.deepEqual(
    reopened.news.map(({ version }) => version),
    ["answer"],
  );
});

test("news is ordered by when each message last moved", () => {
  const result = observeSemanticNews(
    null,
    reading({
      threads: [
        thread("a", [message("edited", { seq: 1, edited: { id: "e", seq: 9 } })]),
        thread("b", [message("plain", { seq: 5 })]),
      ],
    }),
  );
  assert.deepEqual(
    result.news.map(({ thread, message, version }) => [thread, message.id, version]),
    [
      ["b", "plain", "plain"],
      ["a", "edited", "e"],
    ],
  );
});

test("held producer batches preserve interrupted news and merge later arrivals", async (t) => {
  const { AtomRegistry, Layer } = await import("/vendor/effect-ui.js");
  const { documentRuntime } = await import("/runtime/base/effect-runtime.js");
  const { getService, provideDocumentLayer } =
    await import("/runtime/base/document-context.js");
  const { Notifications, NOTICE_MS, noticeReadingAtom, liveEl } =
    await import("/runtime/transport/notifications.js");
  t.after(
    provideDocumentLayer(
      document,
      Notifications.layer.pipe(
        Layer.provide(
          Layer.succeed(AtomRegistry.AtomRegistry, documentRuntime.registry),
        ),
      ),
    ),
  );
  const { answerStep, notice } = getService(Notifications);
  t.mock.timers.enable({ apis: ["setTimeout"] });
  t.after(() => window.happyDOM.cancelAsync());
  const announcements = [];
  let delivered;
  const observer = new MutationObserver(() => {
    const words = liveEl.textContent;
    if (!words) return;
    announcements.push(words);
    delivered?.resolve();
  });
  observer.observe(liveEl, { childList: true, subtree: true });
  t.after(() => observer.disconnect());
  const news = ["a", "b", "a", "b"].map((thread, index) => ({
    kind: "agent_content",
    key: `content:queued-${index}`,
    thread,
    version: `queued-${index}`,
    message: message(`queued-${index}`, { agent: "Codex" }),
  }));
  const announce = async (value) => {
    delivered = Promise.withResolvers();
    notice(semanticNewsNotice(value), {
      background: true,
      group: {
        key: "semantic-news",
        value,
        combine: combineSemanticNews,
        format: semanticNewsNotice,
      },
    });
    t.mock.timers.tick(30);
    await delivered.promise;
  };
  await announce(news.slice(0, 2));
  assert.equal(words(readAtom(noticeReadingAtom).message), "2 replies in 2 threads");
  assert.equal(readAtom(noticeReadingAtom).visible, true);
  // A walk's step takes the seat for its moment, holding news back meanwhile.
  answerStep();
  assert.equal(readAtom(noticeReadingAtom).visible, false);
  for (const item of news.slice(2)) await announce([item]);
  assert.equal(readAtom(noticeReadingAtom).visible, false);
  assert.deepEqual(announcements, [
    "2 replies in 2 threads",
    "Words of queued-2.",
    "Words of queued-3.",
  ]);
  const before = [...announcements];
  t.mock.timers.tick(NOTICE_MS);
  assert.equal(words(readAtom(noticeReadingAtom).message), "4 replies in 2 threads");
  assert.equal(readAtom(noticeReadingAtom).visible, true);
  t.mock.timers.tick(30);
  await window.happyDOM.whenAsyncComplete();
  assert.deepEqual(
    announcements,
    before,
    "showing deferred news must not announce it again",
  );
});

test("a reading's news gives the leaf one moment, its most pressing", () => {
  const content = {
    kind: "agent_content",
    key: "content:m",
    thread: "t",
    version: "m",
    message: message("m"),
  };
  const asked = {
    kind: "user_question",
    key: "question:q:1",
    sourceKey: "q",
    episode: 1,
    source: "q",
    thread: "t",
    message: "m",
  };
  const emptied = { kind: "on_me_empty", key: "on-me:empty" };
  const failed = {
    kind: "response_failure",
    key: "response:input",
    input: "input",
    thread: "t",
    seq: 3,
  };
  assert.equal(newsMoment([content]), "reply");
  assert.equal(newsMoment([content, asked]), "new-on-me");
  assert.equal(newsMoment([failed, emptied]), "on-me-empty");
  assert.equal(newsMoment([failed]), null);
});

test("a notice of the user's own command, and an error about no field, each give the leaf a moment", async (t) => {
  const { getService } = await import("/runtime/base/document-context.js");
  const { Notifications, gestureAtom } =
    await import("/runtime/transport/notifications.js");
  const { readAtom } = await import("/runtime/base/state-atom.js");
  const { Errors } = await import("/runtime/transport/errors.js");
  const { notice } = getService(Notifications);
  const { dismissErrors, raiseError } = getService(Errors);
  t.mock.timers.enable({ apis: ["setTimeout"] });
  t.after(() => window.happyDOM.cancelAsync());
  const moments = [];
  const step = (run) => {
    const before = readAtom(gestureAtom).beat;
    run();
    const after = readAtom(gestureAtom);
    if (after.beat !== before) moments.push(after.moment);
  };
  // The user's own command, and the same words again.
  step(() => notice("No search to repeat"));
  step(() => notice("No search to repeat"));
  // News is its producer's moment to give, as it arrives, not the seat's when it shows.
  step(() => notice("Updated to v2", { background: true }));
  step(() => t.mock.timers.tick(4000));
  step(() => t.mock.timers.tick(4000));
  // An error the panel says shakes the leaf; one standing at a box of its own doesn't.
  step(() => raiseError("Wait for the current change to finish before undoing"));
  step(() => raiseError("Not sent", { subject: document.createElement("textarea") }));
  dismissErrors();
  assert.deepEqual(moments, ["notice", "notice", "error"]);
});
