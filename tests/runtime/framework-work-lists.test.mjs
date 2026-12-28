/* The two lists, Questions and Tasks, the application publishes: the server's selection
   (server/records/activity.ts, `workLists`), with this tab's unresolved sends placed
   against it. Each case adopts a whole reading the server folded
   (`tests/served-records.ts`), so the lists it starts from are the ones `page state`
   prints. */
import assert from "node:assert/strict";
import test from "node:test";
import { createSemanticApplication } from "../../browser/runtime/state/semantic-application.js";
import { itemEnding, itemOutcome } from "../../browser/runtime/state/work-lists.js";
import { ownTaskWord } from "../../browser/runtime/records/thread/workflow.js";
import { servedReading } from "../served.mjs";

const adopted = (name) => {
  const served = servedReading(name);
  const app = createSemanticApplication();
  app.identify(served.active.revision);
  // A message with markup, such as one holding a widget, draws the body the page
  // captured; this stands in its words.
  const view = served.browser.views[String(served.active.revision)];
  const messageBodies = new Map(
    view.thread.threads.map(({ id: thread, msgs }) => [
      thread,
      new Map(
        msgs.filter(({ markup }) => markup).map(({ id, text }) => [id, { text }]),
      ),
    ]),
  );
  assert.equal(app.adopt(served, { ...app.peek().document, messageBodies }), true);
  return { app, served: view.work_lists, records: [...view.questions, ...view.tasks] };
};
const published = (app) => app.peek().effective.work_lists;
const kinds = (items) => items.map(({ kind, id }) => [kind, id]);
// What opened each row's record: a widget or a message for a question, an update or the
// agent itself (`task`) for a task.
const source = ({ record }) => record.source.kind;
const updates = (items) => items.filter((item) => source(item) === "update");
// A row as the server listed it, without the workflow and record this tab joins to it.
const listed = ({ workflow: _workflow, record: _record, ...row }) => row;

test("the browser publishes the work lists the server selected", () => {
  const { app, served, records } = adopted("work lists on both sides");
  const { questions: onUser, tasks: onAgent, done } = published(app);
  assert.deepEqual(onUser.map(listed), served.questions);
  // The server names each row's record by id, an own task's too, and this tab joins the
  // row to it.
  for (const row of [...onUser, ...onAgent, ...done])
    assert.deepEqual(
      row.record,
      records.find(({ id }) => id === row.id),
    );
  assert.deepEqual(onAgent.map(listed), served.tasks);
  assert.deepEqual(done.map(listed), served.done);
  // Something of every kind on each list, so each placement below has an item to move.
  // On the user stand questions and updates handed back; on the agent only tasks.
  assert.deepEqual([...new Set(onUser.map(({ kind }) => kind))].sort(), [
    "question",
    "task",
  ]);
  assert.deepEqual([...new Set(onUser.map(source))].sort(), [
    "message",
    "update",
    "widget",
  ]);
  assert.deepEqual([...new Set(onAgent.map(({ kind }) => kind))], ["task"]);
  assert.deepEqual([...new Set(onAgent.map(source))].sort(), ["task", "update"]);
});

test("a start gone quiet holds nothing, so its task reads Claude went quiet, not On it", () => {
  const { app } = adopted("quiet start");
  const words = Object.fromEntries(
    published(app).tasks.map(({ record }) => [
      record.prompt.text,
      ownTaskWord(record, "Claude").text,
    ]),
  );
  assert.deepEqual(words, {
    "Rebuild the chart": "Claude went quiet",
    "Check the colours": "On it",
  });
});

test("a follow-up sent in a thread stands for the answer it was owed", () => {
  const { app } = adopted("work lists on both sides");
  const [owed] = updates(published(app).tasks);
  app.enqueue(
    {
      kind: "reply",
      parent: owed.thread,
      text: "Also this.",
      revision: 1,
      attempt: "a3",
    },
    "now",
  );
  app.enqueue(
    {
      kind: "reply",
      parent: owed.thread,
      text: "And this.",
      revision: 1,
      attempt: "a5",
    },
    "now",
  );
  // The thread is owed one answer, for its newest turn, however many are sending.
  const answers = updates(published(app).tasks);
  assert.deepEqual(kinds(answers), [["task", "pending:a5"]]);
  app.refuse("a5");
  // The answer falls back to the follow-up still sending, in the same thread.
  const left = updates(published(app).tasks);
  assert.deepEqual(kinds(left), [["task", "pending:a3"]]);
  assert.equal(left[0].thread, owed.thread);
  assert.equal(source(published(app).tasks.at(-1)), "task");
  app.refuse("a3");
  // Refusing the remaining follow-up returns to the server's queues: the answer
  // it was owed stays on the agent with no phantom local retry row in Questions.
  assert.ok(
    !updates(published(app).questions).some((item) => item.thread === owed.thread),
  );
  assert.deepEqual(kinds(updates(published(app).tasks)), [["task", owed.id]]);
});

test("words sent to a question leave it on the user until the log answers", () => {
  const { app } = adopted("work lists on both sides");
  const question = published(app).questions.find((item) => source(item) === "message");
  app.enqueue(
    {
      kind: "reply",
      parent: question.thread,
      text: "Weekly.",
      revision: 1,
      attempt: "a4",
    },
    "now",
  );
  // Whether the words answer the question is the server's reading; the send itself
  // is the agent's to answer at once.
  assert.ok(published(app).questions.some((item) => item.id === question.id));
  assert.ok(published(app).tasks.some((item) => item.id === "pending:a4"));
  app.refuse("a4");
  assert.ok(published(app).questions.some((item) => item.id === question.id));
  assert.ok(!published(app).tasks.some((item) => item.id === "pending:a4"));
});

// The widget's word on its question, as the ledger asks `widgetAnswered` for it, for
// one widget.
const says = (widget, answered) => ({
  answered: (/** @type {string} */ asked) => (asked === widget ? answered : undefined),
});
const record = (app, id) => app.peek().effective.work.byId.get(id);

test("a widget's gesture answers its question in the publication that draws it", () => {
  const { app } = adopted("work lists on both sides");
  const onUser = () => published(app).questions.some(({ id }) => id === "widget:pick");
  assert.ok(onUser());
  // What each publication holding the pick says of it: its word, and whether Questions
  // still lists its question.
  const heard = [];
  const stop = app
    .select((root) => root.unresolved.find(({ event }) => event.attempt === "a2"))
    .subscribe((held) => held && heard.push([held.event.answered, onUser()]));
  app.enqueue(
    {
      kind: "action",
      widget: "pick",
      verb: "choose",
      detail: { value: ["one"] },
      revision: 1,
      attempt: "a2",
    },
    "now",
    says("pick", true),
  );
  stop();
  // No reading draws the pick without its word: the event carries the word to the
  // log, and the question leaves Questions for Done before the server has read the
  // pick.
  assert.deepEqual(heard, [[true, false]]);
  assert.ok(published(app).done.some(({ id }) => id === "widget:pick"));
  const answered = record(app, "widget:pick");
  assert.deepEqual(
    [answered.state, answered.answered, answered.next_actor],
    ["ended", true, null],
  );
  // A refusal returns the question to where the server has it.
  app.refuse("a2");
  assert.ok(onUser());
  assert.equal(record(app, "widget:pick").state, "waiting");
});

test("a gesture that leaves its widget open says nothing new", () => {
  const { app } = adopted("work lists on both sides");
  const before = published(app);
  app.enqueue(
    {
      kind: "action",
      widget: "pick",
      verb: "choose",
      detail: { value: [] },
      revision: 1,
      attempt: "a2",
    },
    "now",
    says("pick", false),
  );
  assert.equal(app.entry("a2")?.event.answered, false);
  assert.deepEqual(kinds(published(app).questions), kinds(before.questions));
  assert.equal(record(app, "widget:pick").state, "waiting");
});

test("undoing the act that answered a question asks it again at once", () => {
  const { app } = adopted("done");
  const answered = record(app, "widget:ship");
  assert.equal(answered.state, "ended");
  const id = /** @type {string} */ (answered.answer?.event?.id);
  // No captured descriptor names the widget, so the undo asks it by the kind its
  // logged action names, as admission reads it.
  app.enqueue({ kind: "undo", undoes: id, attempt: "a9" }, "now", {
    answered: (/** @type {string} */ asked, /** @type {string | null} */ kind) =>
      asked === "ship" && kind === "lf-options" ? false : undefined,
  });
  assert.equal(app.entry("a9")?.event.answered, false);
  const reopened = record(app, "widget:ship");
  assert.deepEqual(
    [reopened.state, reopened.answered, reopened.next_actor],
    ["waiting", false, "user"],
  );
  assert.ok(published(app).questions.some(({ id }) => id === "widget:ship"));
});

test("a gesture on nothing that asks carries no word", () => {
  const { app } = adopted("work lists on both sides");
  app.enqueue({ kind: "comment", text: "Hm.", revision: 1, attempt: "a3" }, "now", {
    answered: () => true,
  });
  assert.equal("answered" in (app.entry("a3")?.event ?? {}), false);
});

test("Done lists answered questions and ended own tasks through their own records", () => {
  const { app } = adopted("done");
  const { done } = published(app);
  const answered = done.find((item) => source(item) === "widget");
  assert.deepEqual(
    [answered.record.state, answered.record.outcome, answered.record.end],
    ["ended", "done", null],
  );
  assert.equal(answered.id, answered.record.id);
  assert.deepEqual(itemOutcome(answered), { text: "Done", voice: "leaf" });
  const ownTask = done.find((item) => source(item) === "task");
  assert.equal(ownTask.record.prompt.text, "Check the colours");
  // The agent's end of its own task is its act, with the detail it gave.
  assert.deepEqual(itemOutcome(ownTask), { text: "Done", voice: "agent" });
  assert.equal(itemEnding(ownTask).detail, "Matched the theme");
});

test("an item lands in the Done of the list it left, newest first", () => {
  const { app } = adopted("done");
  const { done } = published(app);
  const owners = Object.fromEntries(done.map((item) => [item.id, item.owner]));
  // The answered question leaves Questions, and the ended own task Tasks. The comment
  // the agent answered by opening a task stays owed through it.
  assert.deepEqual(owners, { "widget:ship": "user", e4: "agent" });
  const times = done.map((item) => Date.parse(itemEnding(item).ended));
  assert.ok(times.every(Number.isFinite));
  assert.deepEqual(
    times,
    times.toSorted((a, b) => b - a),
  );
  // A comment the agent answered keeps the record Tasks listed it under, so a row
  // moving to Done is the same item, now answered by the reply.
  const [sent] = updates(published(adopted("work lists on both sides").app).done);
  assert.deepEqual(
    [sent.id, sent.record.state, sent.record.answer.event.id],
    ["e1", "ended", "e2"],
  );
});
