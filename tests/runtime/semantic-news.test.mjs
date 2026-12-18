import assert from "node:assert/strict";
import test from "node:test";
import "./boot.mjs";

import {
  newsMoment,
  observeSemanticNews,
  semanticNewsReading,
  semanticNewsWords as said,
} from "/runtime/host/semantic-news.js";
import { servedThread, servedWorkflow } from "../served.mjs";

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
  // A reply and both scopes of question may share a source id, and stay three facts.
  assert.deepEqual(
    arrived.news.map((item) => [item.kind, item.thread, item.source ?? item.version]),
    [
      ["agent_content", "t", "new"],
      ["user_question", null, "new"],
      ["user_question", "t", "new"],
    ],
  );
  assert.deepEqual(observeSemanticNews(arrived.observed, next).news, []);
});

test("structural questions own their thread question and are news again when reopened", () => {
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
  assert.equal(said(first.news), "Words of question. · 2 new On Me");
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
  assert.equal(said(changed.news), "Edited: Words of original. · Not answered");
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

test("a reading that empties On Me is news once", () => {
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
  assert.equal(said(result.news), "Does this answer your question?");
  // Something else new on the user's list is its own fact, counted by the list's name.
  const more = reading({
    pageQuestions: [item("elsewhere")],
    threadQuestions: [replyQuestion("answer")],
    threads: current.thread.threads,
  });
  const both = observeSemanticNews(baseline.observed, more);
  assert.equal(said(both.news), "Does this answer your question? · New On Me");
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
  assert.equal(said(opened.news), "Words of away.");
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
  assert.equal(said(result.news), "2 replies in 2 threads");
});

test("a reading's news gives the leaf one moment, its most pressing", () => {
  const content = {
    kind: "agent_content",
    thread: "t",
    version: "m",
    message: message("m"),
  };
  const asked = { kind: "user_question", source: "q", thread: "t", message: "m" };
  const emptied = { kind: "on_me_empty" };
  const failed = { kind: "response_failure", input: "input", thread: "t" };
  assert.equal(newsMoment([content]), "reply");
  assert.equal(newsMoment([content, asked]), "new-on-me");
  assert.equal(newsMoment([failed, emptied]), "on-me-empty");
  // The update a failed answer left waits on the user, so it is new on On Me too.
  assert.equal(newsMoment([content, failed]), "new-on-me");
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
