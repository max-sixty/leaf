/* The two lists, Questions and Tasks, the application publishes: the server's selection
   (server/records/activity.ts, `workLists`), with this tab's unresolved sends placed
   against it. Each case adopts a whole reading the server folded
   (`tests/served-records.ts`), so the lists it starts from are the ones `page state`
   prints. */
import assert from "node:assert/strict";
import test from "node:test";
import { createSemanticApplication } from "../../browser/runtime/state/semantic-application.js";
import { deriveEventId } from "../../browser/runtime/shared/event-id.js";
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
  assert.equal(
    app.adopt(served, {
      ...app.peek().document,
      ...captured(served.active.revision),
      messageBodies,
    }),
    true,
  );
  return {
    app,
    served: view.work_lists,
    records: [...view.questions, ...view.tasks],
  };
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
  const { questions, tasks, done } = published(app);
  assert.deepEqual(questions.map(listed), served.questions);
  // The server names each row's record by id, an own task's too, and this tab joins the
  // row to it.
  for (const row of [...questions, ...tasks, ...done])
    assert.deepEqual(
      row.record,
      records.find(({ id }) => id === row.id),
    );
  assert.deepEqual(tasks.map(listed), served.tasks);
  assert.deepEqual(done.map(listed), served.done);
  // Something of every kind on each list, so each placement below has an item to move.
  // On the user stand questions and updates handed back; on the agent only tasks.
  assert.deepEqual([...new Set(questions.map(({ kind }) => kind))].sort(), [
    "question",
    "task",
  ]);
  assert.deepEqual([...new Set(questions.map(source))].sort(), [
    "message",
    "update",
    "widget",
  ]);
  assert.deepEqual([...new Set(tasks.map(({ kind }) => kind))], ["task"]);
  assert.deepEqual([...new Set(tasks.map(source))].sort(), ["task", "update"]);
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
    "Check the colors": "On it",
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
  assert.deepEqual(kinds(answers), [["task", deriveEventId("a5")]]);
  app.refuse("a5");
  // The answer falls back to the follow-up still sending, in the same thread.
  const left = updates(published(app).tasks);
  assert.deepEqual(kinds(left), [["task", deriveEventId("a3")]]);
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
  assert.ok(published(app).tasks.some((item) => item.id === deriveEventId("a4")));
  app.refuse("a4");
  assert.ok(published(app).questions.some((item) => item.id === question.id));
  assert.ok(!published(app).tasks.some((item) => item.id === deriveEventId("a4")));
});

const record = (app, id) => app.peek().effective.work.byId.get(id);
// What the page's registry and the capture of its options group `pick` or `ship` say.
const CHOOSE = {
  unit: "widget",
  writer: "user",
  record: { kind: "attribute", attr: "selected" },
};
const declaration = { question: "choose", verbs: { choose: CHOOSE } };
const definition = { origin: "lf-options", unit: "widget", record: CHOOSE.record };
const registry = {
  "lf-options": declaration,
  $states: { "lf-options": { choose: { writer: "user", definition } } },
};
const captured = (revision) => ({
  registry,
  descriptors: new Map(
    ["pick", "ship"].map((id) => [
      id,
      {
        id,
        tag: "lf-options",
        document: { kind: "page", revision },
        declaration,
        quoted: false,
      },
    ]),
  ),
  authored: new Map(
    ["pick", "ship"].map((id) => [
      id,
      {
        tag: "lf-options",
        specs: new Map([["choose", CHOOSE]]),
        positions: {},
        state: { choose: { action: null, value: [], detail: { value: [] } } },
      },
    ]),
  ),
});
const chose = (widget, value, attempt) => ({
  kind: "action",
  widget,
  verb: "choose",
  detail: { value },
  revision: 1,
  attempt,
});

test("a widget's gesture moves its question from Questions to Done, and a refusal returns it", () => {
  const { app } = adopted("work lists on both sides");
  const hasPickQuestion = () =>
    published(app).questions.some(({ id }) => id === "widget:pick");
  assert.ok(hasPickQuestion());
  app.enqueue(chose("pick", ["one"], "a2"), "now");
  assert.ok(!hasPickQuestion());
  assert.ok(published(app).done.some(({ id }) => id === "widget:pick"));
  app.refuse("a2");
  assert.ok(hasPickQuestion());
  assert.equal(record(app, "widget:pick").state, "waiting");
});

test("clearing a question nobody has answered leaves the lists as they were", () => {
  const { app } = adopted("work lists on both sides");
  const before = published(app);
  app.enqueue(chose("pick", null, "a2"), "now");
  assert.deepEqual(kinds(published(app).questions), kinds(before.questions));
  assert.equal(record(app, "widget:pick").state, "waiting");
});

test("undoing the act that answered a question asks it again at once", () => {
  const { app } = adopted("done");
  const answered = record(app, "widget:ship");
  assert.equal(answered.state, "ended");
  const id = /** @type {string} */ (answered.answer?.event?.id);
  app.enqueue({ kind: "undo", undoes: id, attempt: "a9" }, "now");
  const reopened = record(app, "widget:ship");
  assert.deepEqual(
    [reopened.state, reopened.answered, reopened.next_actor],
    ["waiting", false, "user"],
  );
  assert.ok(published(app).questions.some(({ id }) => id === "widget:ship"));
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
  assert.equal(ownTask.record.prompt.text, "Check the colors");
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

test("answering a decision that carries a thread question moves both together from Questions to Done", () => {
  const served = servedReading("work lists on both sides");
  const view = served.browser.views[String(served.active.revision)];
  const msgQuestion = view.work_lists.questions.find(({ id }) =>
    id.startsWith("message:"),
  );
  assert.ok(msgQuestion);
  const pickRow = view.work_lists.questions.find(({ id }) => id === "widget:pick");
  assert.ok(pickRow);
  // Fold `msgQuestion` onto `widget:pick`'s `also` list, plus a sibling decision `widget:ship`.
  const shipQuestion = {
    ...view.questions.find(({ id }) => id === "widget:pick"),
    id: "widget:ship",
    source: { kind: "widget", id: "ship", tag: "lf-options" },
  };
  view.questions = [
    ...view.questions.filter(({ id }) => id !== "widget:ship"),
    shipQuestion,
  ];
  view.work_lists.questions = [
    { ...pickRow, also: [msgQuestion.id] },
    { ...pickRow, id: "widget:ship", also: [] },
  ];
  view.work_lists.done = view.work_lists.done.filter(({ id }) => id !== "widget:ship");
  const app = createSemanticApplication();
  app.identify(served.active.revision);
  assert.equal(
    app.adopt(served, {
      ...app.peek().document,
      ...captured(served.active.revision),
    }),
    true,
  );
  assert.deepEqual(
    published(app).questions.map(({ id, also }) => [id, [...also]]),
    [
      ["widget:pick", [msgQuestion.id]],
      ["widget:ship", []],
    ],
  );

  // Optimistically answering `widget:pick` leaves only `widget:ship` in Questions and
  // moves `["widget:pick", [msgQuestion.id]]` intact into Done.
  app.enqueue(chose("pick", ["one"], "a-carry"), "now");
  assert.deepEqual(
    published(app).questions.map(({ id, also }) => [id, [...also]]),
    [["widget:ship", []]],
  );
  assert.deepEqual(
    published(app)
      .done.filter(({ id }) => id === "widget:pick")
      .map(({ id, also }) => [id, [...also]]),
    [["widget:pick", [msgQuestion.id]]],
  );
});
