import assert from "node:assert/strict";
import test from "node:test";
import * as TestClock from "effect/testing/TestClock";
import { Effect, Layer } from "/vendor/effect-ui.js";
import "./boot.mjs";
import { effectTest, provideDocumentTestLayer } from "./effect-test.mjs";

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
  waiting = 0,
} = {}) => ({
  questions: [...pageQuestions, ...threadQuestions],
  thread: { threads },
  workflows,
  waiting,
});
const kinds = (result) => result.news.map((item) => item.kind);
// Each piece of news with the message it speaks of, or the message that holds its question.
const about = (result) =>
  result.news.map(({ kind, message }) => [kind, message?.id ?? message]);
// An update's workflow that the harness gave up on, or that went quiet.
const responseFailure = (source, reason = "pickup_failed") =>
  servedWorkflow({
    id: "input",
    input: "input",
    subject: { kind: "thread", id: "t" },
    thread: "t",
    coordinate: ["thread", "t"],
    seq: 3,
    task: "input",
    state: reason === "pickup_failed" ? "waiting" : "stalled",
    reason,
    delivered: true,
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
  assert.deepEqual(about(arrived), [
    ["agent_content", "new"],
    ["user_question", null],
    ["user_question", "new"],
  ]);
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
  assert.deepEqual(about(first), [
    ["agent_content", "question"],
    ["user_question", null],
    ["user_question", "t"],
  ]);
  assert.equal(said(first.news), "Agent: Words of question. · 2 new questions");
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
  assert.deepEqual(about(reopened), [["user_question", "t"]]);
  assert.equal(said(reopened.news), "New question");
  assert.deepEqual(observeSemanticNews(reopened.observed, owed).news, []);
});

test("a question the page drew before the reading, as an undo does, is no news", () => {
  const answered = observeSemanticNews(null, reading());
  const asking = reading({ pageQuestions: [item("choice")] });
  const drawn = [{ record: item("choice") }];
  assert.deepEqual(observeSemanticNews(answered.observed, asking, drawn).news, []);
  assert.deepEqual(about(observeSemanticNews(answered.observed, asking)), [
    ["user_question", null],
  ]);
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
  assert.deepEqual(about(next), [
    ["agent_content", "second"],
    ["user_question", "second"],
  ]);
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
  assert.equal(said(changed.news), "Agent, edited: Words of original. · Not answered");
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

test("an update handed back to the user is news once, as its failed response", () => {
  const baseline = observeSemanticNews(null, reading());
  // The update's task stands on the user, Questions lists it, and the view serves it
  // among its tasks rather than its questions.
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
        work_lists: { questions: [task] },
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
  assert.deepEqual(about(settled), [["agent_content", "answer"]]);
});

test("page questions come from the shown revision, not a waiting activation", () => {
  const shown = reading({ pageQuestions: [item("shown")] });
  const waiting = reading({ pageQuestions: [item("waiting")] });
  const selected = semanticNewsReading({
    effective: {
      view: { questions: shown.questions, thread: shown.thread },
      work_lists: { questions: [item("shown")] },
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
  assert.equal(selected.waiting, 1);
});

test("a reading that empties Questions is news once", () => {
  // A list empty from the first reading is no news.
  const baseline = observeSemanticNews(null, reading());
  assert.deepEqual(baseline.news, []);
  const owed = observeSemanticNews(
    baseline.observed,
    reading({ pageQuestions: [item("only")], waiting: 1 }),
  );
  const emptied = observeSemanticNews(owed.observed, reading());
  assert.deepEqual(kinds(emptied), ["questions_empty"]);
  assert.equal(said(emptied.news), "No questions");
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
  assert.equal(said(result.news), "Sam: Does this answer your question?");
  // Something else new on the user's list is its own fact, counted by the list's name.
  const more = reading({
    pageQuestions: [item("elsewhere")],
    threadQuestions: [replyQuestion("answer")],
    threads: current.thread.threads,
  });
  const both = observeSemanticNews(baseline.observed, more);
  assert.equal(said(both.news), "Sam: Does this answer your question? · New question");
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
  assert.deepEqual(about(opened), [["agent_content", "away"]]);
  assert.equal(said(opened.news), "Agent: Words of away.");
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
  assert.equal(
    said(observeSemanticNews(seen.observed, rewritten).news),
    "Agent, edited: Words of answer.",
  );
});

test("words in a resolved thread are no news until it reopens", () => {
  // A closing `--resolve` reply or an edit in a resolved thread leaves unread words
  // inside a closed thread; they are no news until the thread reopens.
  const closed = {
    ...thread("t", [message("answer")]),
    resolved: { author: "agent" },
  };
  const quiet = observeSemanticNews(null, reading({ threads: [closed] }));
  assert.deepEqual(quiet.news, []);
  // Reopening brings the thread back holding the same words, which are news now.
  const reopened = observeSemanticNews(
    quiet.observed,
    reading({ threads: [thread("t", [message("answer")])] }),
  );
  assert.deepEqual(about(reopened), [["agent_content", "answer"]]);
});

test("several new messages are counted rather than quoted", () => {
  const opened = (kind) =>
    observeSemanticNews(
      null,
      reading({
        threads: [
          thread("a", [message("first", { kind })]),
          thread("b", [message("second")]),
        ],
      }),
    ).news;
  assert.equal(said(opened("reply")), "2 replies in 2 threads");
  assert.equal(said(opened("comment")), "2 agent messages in 2 threads");
});

test("a reading's news gives the icon one moment, its most pressing", () => {
  const content = { kind: "agent_content", thread: "t", message: message("m") };
  const asked = { kind: "user_question", message: "m" };
  const emptied = { kind: "questions_empty" };
  const failed = { kind: "response_failure" };
  assert.equal(newsMoment([content]), "reply");
  assert.equal(newsMoment([content, asked]), "new-question");
  assert.equal(newsMoment([failed, emptied]), "questions-empty");
  // The update a failed answer left waits on the user, so it is new in Questions too.
  assert.equal(newsMoment([content, failed]), "new-question");
});

effectTest(
  "a notice of the user's own command, and an error about no field, each give the icon a moment",
  () =>
    Effect.gen(function* () {
      const { getService } = yield* Effect.promise(
        () => import("/runtime/base/document-context.js"),
      );
      const { Notifications, gestureAtom } = yield* Effect.promise(
        () => import("/runtime/transport/notifications.js"),
      );
      const { readAtom } = yield* Effect.promise(
        () => import("/runtime/base/state-atom.js"),
      );
      const { Errors } = yield* Effect.promise(
        () => import("/runtime/transport/errors.js"),
      );
      yield* provideDocumentTestLayer(
        Errors.layer.pipe(Layer.provideMerge(Notifications.layer(() => false))),
      );
      const { notice } = getService(Notifications);
      const { dismissErrors, raiseError } = getService(Errors);
      const moments = [];
      const step = (run) =>
        Effect.gen(function* () {
          const before = readAtom(gestureAtom).beat;
          yield* run;
          const after = readAtom(gestureAtom);
          if (after.beat !== before) moments.push(after.moment);
        });
      // The user's own command, and the same words again.
      yield* step(Effect.sync(() => notice("No search to repeat")));
      yield* step(Effect.sync(() => notice("No search to repeat")));
      // News is its producer's moment to give, as it arrives, not the seat's when it shows.
      yield* step(Effect.sync(() => notice("Updated to v2", { background: true })));
      yield* step(TestClock.adjust(4000));
      yield* step(TestClock.adjust(4000));
      // An error the panel says shakes the icon; one standing at a box of its own
      // doesn't.
      yield* step(
        Effect.sync(() =>
          raiseError("Wait for the current change to finish before undoing"),
        ),
      );
      yield* step(
        Effect.sync(() =>
          raiseError("Not sent", { subject: document.createElement("textarea") }),
        ),
      );
      dismissErrors();
      assert.deepEqual(moments, ["notice", "notice", "error"]);
    }),
);

test("a message is heard by its agent's name and its first line of words", () => {
  const heard = (text) =>
    said([{ kind: "agent_content", thread: "t", message: message("m", { text }) }]);
  const line =
    "The Corn Hall has confirmed the third, with the piano tuned and the side room open.";
  assert.equal(heard(`${line}\n\nIt costs more.`), `Agent: ${line}`);
  const endless = heard(`${"word ".repeat(60)}end.`);
  assert.ok(endless.endsWith("word…") && endless.length <= "Agent: ".length + 120);
  assert.equal(heard("- **Corn Hall**\n- The barn"), "Agent: Corn Hall");
  assert.equal(heard("```py\nrun(1)\nstop()\n```"), "Agent: run(1)");
});
