import assert from "node:assert/strict";
import test from "node:test";
import * as TestClock from "effect/testing/TestClock";
import { Effect, Layer } from "/vendor/effect-ui.js";
import { effectTest } from "./effect-test.mjs";

import {
  announcementMoment,
  observePageUpdates,
  announcementReading,
  announcementText as said,
} from "/runtime/host/live-announcements.js";
import { readAtom } from "/runtime/base/state-atom.js";
import { Errors } from "/runtime/transport/errors.js";
import { InteractionLog } from "/runtime/transport/interaction-log.js";
import { Notifications, gestureAtom } from "/runtime/transport/notifications.js";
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
const kinds = (result) => result.announcements.map((item) => item.kind);
// Each piece of news with the message it speaks of, or the message that holds its question.
const about = (result) =>
  result.announcements.map(({ kind, message }) => [kind, message?.id ?? message]);
// An update's workflow that the harness gave up on, or that went quiet.
const responseFailure = (source, reason = "delivery_failed") =>
  servedWorkflow({
    id: "input",
    input: "input",
    subject: { kind: "thread", id: "t" },
    thread: "t",
    coordinate: ["thread", "t"],
    seq: 3,
    task: "input",
    state: reason === "delivery_failed" ? "waiting" : "stalled",
    reason,
    delivered: true,
    failure: source,
  });

test("accepted messages and questions on the user arrive together after a quiet baseline", () => {
  const old = reading({
    threads: [thread("t", [message("old", { unread: false })])],
    pageQuestions: [item("existing")],
  });
  const baseline = observePageUpdates(null, old);
  assert.deepEqual(baseline.announcements, []);
  assert.deepEqual(observePageUpdates(baseline.observed, old).announcements, []);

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
  const arrived = observePageUpdates(baseline.observed, next);
  // A reply and both scopes of question may share a source id, and stay three facts.
  assert.deepEqual(about(arrived), [
    ["agent_content", "new"],
    ["user_question", null],
    ["user_question", "new"],
  ]);
  assert.deepEqual(observePageUpdates(arrived.observed, next).announcements, []);
});

test("structural questions own their thread question and are news again when reopened", () => {
  const baseline = observePageUpdates(null, reading());
  const owed = reading({
    threads: [thread("t", [message("question")], "choice")],
    pageQuestions: [item("other")],
    threadQuestions: [item("choice", "t")],
  });
  const first = observePageUpdates(baseline.observed, owed);
  assert.deepEqual(about(first), [
    ["agent_content", "question"],
    ["user_question", null],
    ["user_question", "t"],
  ]);
  assert.equal(
    said(first.announcements),
    "Agent: Words of question. · 2 new questions",
  );
  const answered = observePageUpdates(
    first.observed,
    reading({
      threads: [thread("t", [message("question", { unread: false })])],
      pageQuestions: [item("other")],
    }),
  );
  assert.deepEqual(answered.announcements, []);
  const reopenedReading = structuredClone(owed);
  reopenedReading.thread.threads[0].unread = [];
  const reopened = observePageUpdates(answered.observed, reopenedReading);
  assert.deepEqual(about(reopened), [["user_question", "t"]]);
  assert.equal(said(reopened.announcements), "New question");
  assert.deepEqual(observePageUpdates(reopened.observed, owed).announcements, []);
});

test("a question the page drew before the reading, as an undo does, is no news", () => {
  const answered = observePageUpdates(null, reading());
  const asking = reading({ pageQuestions: [item("choice")] });
  const drawn = [{ record: item("choice") }];
  assert.deepEqual(
    observePageUpdates(answered.observed, asking, drawn).announcements,
    [],
  );
  assert.deepEqual(about(observePageUpdates(answered.observed, asking)), [
    ["user_question", null],
  ]);
});

test("a question back from the agent says that it waits, not that it is new", () => {
  const asked = reading({ pageQuestions: [item("choice")] });
  const first = observePageUpdates(observePageUpdates(null, reading()).observed, asked);
  assert.equal(said(first.announcements), "New question");
  const lent = reading({ pageQuestions: [{ ...item("choice"), next_actor: "agent" }] });
  const withAgent = observePageUpdates(first.observed, lent);
  const still = observePageUpdates(withAgent.observed, lent);
  assert.deepEqual(still.announcements, []);
  const answer = [thread("t", [message("answer")])];
  const back = observePageUpdates(still.observed, {
    ...asked,
    thread: { threads: answer },
  });
  assert.equal(
    said(back.announcements),
    "Agent: Words of answer. · Question waiting on me",
  );
  assert.equal(announcementMoment(back.announcements), "new-question");
  const silent = observePageUpdates(still.observed, asked);
  assert.equal(said(silent.announcements), "Question waiting on me");
});

test("a second question in the same waiting thread has its own source version", () => {
  const firstQuestion = reading({
    threadQuestions: [replyQuestion("first")],
    threads: [thread("t", [message("first")], "first")],
  });
  const baseline = observePageUpdates(null, firstQuestion);
  const next = observePageUpdates(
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
  const baseline = observePageUpdates(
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
  const changed = observePageUpdates(baseline.observed, next);
  assert.deepEqual(kinds(changed), ["agent_content", "response_failure"]);
  assert.equal(
    said(changed.announcements),
    "Agent, edited: Words of original. · Not answered",
  );
  const same = observePageUpdates(
    changed.observed,
    reading({
      threads: [
        thread("t", [message("original", { edited: { id: "last-edit", seq: 5 } })]),
      ],
    }),
  );
  assert.deepEqual(same.announcements, []);
});

test("an update handed back to the user is news once, as its failed response", () => {
  const baseline = observePageUpdates(null, reading());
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
  const handedBack = observePageUpdates(
    baseline.observed,
    announcementReading({
      effective: {
        view: { questions, tasks: [task], thread: threads },
        work_lists: { questions: [task] },
      },
      authoritative: { workflows: [responseFailure({ id: "failure" })] },
    }),
  );
  assert.deepEqual(kinds(handedBack), ["response_failure"]);
});

test("a response failure announces once per failure event and retrying is not recovery", () => {
  const baseline = observePageUpdates(null, reading());
  const quiet = observePageUpdates(
    baseline.observed,
    reading({
      workflows: [responseFailure({ id: "failure-1" }, "quiet")],
    }),
  );
  assert.deepEqual(quiet.announcements, []);
  const failedReading = reading({
    workflows: [responseFailure({ id: "failure-1" })],
  });
  const failed = observePageUpdates(quiet.observed, failedReading);
  assert.deepEqual(kinds(failed), ["response_failure"]);
  assert.deepEqual(
    observePageUpdates(failed.observed, failedReading).announcements,
    [],
  );
  const anotherAttempt = observePageUpdates(
    failed.observed,
    reading({
      workflows: [responseFailure({ id: "failure-2" })],
    }),
  );
  assert.deepEqual(kinds(anotherAttempt), ["response_failure"]);
  const retrying = observePageUpdates(
    anotherAttempt.observed,
    reading({
      workflows: [],
    }),
  );
  assert.deepEqual(retrying.announcements, []);
  const recovered = observePageUpdates(
    retrying.observed,
    reading({
      threads: [thread("t", [message("answered", { responds: "input", seq: 4 })])],
    }),
  );
  assert.deepEqual(kinds(recovered), ["agent_content"]);
});

test("a settled failure before one read cannot announce a stale failure", () => {
  const baseline = observePageUpdates(null, reading());
  const settled = observePageUpdates(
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
  const selected = announcementReading({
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
  const baseline = observePageUpdates(null, reading());
  assert.deepEqual(baseline.announcements, []);
  const owed = observePageUpdates(
    baseline.observed,
    reading({ pageQuestions: [item("only")], waiting: 1 }),
  );
  const emptied = observePageUpdates(owed.observed, reading());
  assert.deepEqual(kinds(emptied), ["questions_empty"]);
  assert.equal(said(emptied.announcements), "No questions");
  assert.deepEqual(observePageUpdates(emptied.observed, reading()).announcements, []);
});

test("a new message speaks for itself, with what it asks of the user", () => {
  const baseline = observePageUpdates(null, reading());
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
  const result = observePageUpdates(baseline.observed, current);
  assert.equal(said(result.announcements), "Sam: Does this answer your question?");
  // Something else new on the user's list is its own fact, counted by the list's name.
  const more = reading({
    pageQuestions: [item("elsewhere")],
    threadQuestions: [replyQuestion("answer")],
    threads: current.thread.threads,
  });
  const both = observePageUpdates(baseline.observed, more);
  assert.equal(
    said(both.announcements),
    "Sam: Does this answer your question? · New question",
  );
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
  const opened = observePageUpdates(null, waiting);
  assert.deepEqual(about(opened), [["agent_content", "away"]]);
  assert.equal(said(opened.announcements), "Agent: Words of away.");
  // A reply another tab already read arrives read, and is no news here.
  const later = observePageUpdates(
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
  assert.deepEqual(later.announcements, []);
});

test("content this tab saw read is no news when an undo makes it unread again", () => {
  const resolved = reading({
    threads: [thread("t", [message("answer", { unread: false })])],
  });
  const seen = observePageUpdates(null, resolved);
  assert.deepEqual(seen.announcements, []);
  // The undo of the resolve that had marked the answer read.
  const reopened = reading({ threads: [thread("t", [message("answer")])] });
  assert.deepEqual(observePageUpdates(seen.observed, reopened).announcements, []);
  // A rewrite of it is a new version, and news.
  const rewritten = reading({
    threads: [thread("t", [message("answer", { edited: { id: "rewrite" } })])],
  });
  assert.equal(
    said(observePageUpdates(seen.observed, rewritten).announcements),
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
  const quiet = observePageUpdates(null, reading({ threads: [closed] }));
  assert.deepEqual(quiet.announcements, []);
  // Reopening brings the thread back holding the same words, which are news now.
  const reopened = observePageUpdates(
    quiet.observed,
    reading({ threads: [thread("t", [message("answer")])] }),
  );
  assert.deepEqual(about(reopened), [["agent_content", "answer"]]);
});

test("several new messages are counted rather than quoted", () => {
  const opened = (kind) =>
    observePageUpdates(
      null,
      reading({
        threads: [
          thread("a", [message("first", { kind })]),
          thread("b", [message("second")]),
        ],
      }),
    ).announcements;
  assert.equal(said(opened("reply")), "2 replies in 2 threads");
  assert.equal(said(opened("comment")), "2 agent messages in 2 threads");
});

test("a reading's news gives the icon one moment, its most pressing", () => {
  const content = { kind: "agent_content", thread: "t", message: message("m") };
  const asked = { kind: "user_question", message: "m" };
  const emptied = { kind: "questions_empty" };
  const failed = { kind: "response_failure" };
  assert.equal(announcementMoment([content]), "reply");
  assert.equal(announcementMoment([content, asked]), "new-question");
  assert.equal(announcementMoment([failed, emptied]), "questions-empty");
  // The update a failed answer left waits on the user, so it is new in Questions too.
  assert.equal(announcementMoment([content, failed]), "new-question");
});

effectTest(
  "a notice of the user's own command, and an error about no field, each give the icon a moment",
  () =>
    Effect.gen(function* () {
      const { notice } = yield* Notifications;
      const { dismissErrors, raiseError } = yield* Errors;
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
  {
    layer: Errors.layer.pipe(
      Layer.provideMerge(Notifications.layer(() => false)),
      Layer.provide(
        Layer.succeed(InteractionLog, /** @type {any} */ ({ record() {} })),
      ),
    ),
  },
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
