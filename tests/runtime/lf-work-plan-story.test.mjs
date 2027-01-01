/* The work widgets (`lf-work-plan`, `lf-agent-work`, `lf-my-work`, and shared `plan.ts`):
   `Story` thread-opening commands, offline/empty/readonly/print-echo states, shared live
   answer & undo & comment-waiting lifecycle across all three widgets, goal ordering,
   gating & nested on-hold goals, `statusSvg` parity with the panel's `createWorkLists`,
   and gate unlock navigation. Phone text wrapping and RTL layout live in
   `tests/e2e/browser/widgets/questions-panel.spec.ts`. */
import assert from "node:assert/strict";
import test from "node:test";
import { HtmlLocator, HtmlPlay } from "effect/ui/html/testing";
import { Locator, TestHost } from "effect/ui/testing";
import { Effect, Layer } from "/vendor/effect-ui.js";
import { useBoot } from "./boot.mjs";
import { documentRuntime } from "/runtime/base/effect-runtime.js";
import { Navigate, OpenThread } from "/runtime/leaf.js";
import { applicationState } from "/runtime/state/semantic-state.js";
import { EMPTY_SOURCE, pageSourceAtom } from "/runtime/state/page-source.js";
import { walkSource } from "/runtime/readings/authored-tree.js";
import { createWorkLists } from "/runtime/panel/work-lists.js";
import { workListView } from "/runtime/panel/work-list-view.js";
import { WorkPlan } from "../../packages/work/widgets/lf-work-plan.js";
import { AgentWork } from "../../packages/work/widgets/lf-agent-work.js";
import { MyWork } from "../../packages/work/widgets/lf-my-work.js";
import { answering } from "./acts.mjs";
import { storyTest } from "./effect-test.mjs";
import { panelFixtures } from "./panel-fixtures.mjs";
import { servedState, servedWorkflow, servedWorkListRow } from "../served.mjs";

const boot = useBoot();
const { panelStore, standingPanel } = panelFixtures(boot);

const { registry } = documentRuntime;
const at = (hour) => `2026-12-02T${String(hour).padStart(2, "0")}:00:00+00:00`;

const task = (
  id,
  {
    title = `Task ${id}`,
    state = "waiting",
    outcome = null,
    detail = null,
    text = null,
    steps,
    leading,
    blocks,
    source = { kind: "task", id, subject: { kind: "page" } },
    thread = null,
    message = null,
    ...rest
  } = {},
) => ({
  id,
  source,
  thread,
  message,
  prompt: { text: title, target: source.subject?.id ?? null },
  answer: null,
  end: outcome
    ? { detail, event: { id: `end-${id}`, seq: 2, ts: at(12), author: "agent" } }
    : null,
  next_actor: outcome ? null : "agent",
  state: outcome ? "ended" : state,
  reason: state === "stalled" ? "quiet" : null,
  outcome,
  answered: false,
  start: text ? { text, ts: at(11), session: null } : null,
  detail: state === "on_hold" ? detail : undefined,
  ts: at(10),
  ...(steps && { steps, leading }),
  ...(blocks && { blocks }),
  ...rest,
});

const question = (
  id,
  {
    title = `Question ${id}`,
    target = id,
    source = { kind: "widget", id, tag: "lf-options" },
    thread = null,
    message = null,
    answered = false,
    answerSummary = null,
    answerEventId = `pick-${id}`,
    outcome = answered ? "done" : null,
    next_actor = answered || outcome ? null : "user",
    state = answered || outcome ? "ended" : "waiting",
  } = {},
) => ({
  id: source.kind === "widget" ? `widget:${id}` : id,
  source,
  thread,
  message,
  prompt: { text: title, target },
  answer: answered
    ? {
        event: { id: answerEventId, seq: 3, ts: at(13), author: "user" },
        ...(answerSummary !== null && { summary: answerSummary }),
      }
    : null,
  end: null,
  next_actor,
  state,
  reason: null,
  outcome,
  answered,
});

let taken = 8000;
function adoptWork({
  agent = "Claude",
  tasks = [],
  questions = [],
  threads = [],
  workflows = [],
  workLists,
  markup,
} = {}) {
  if (markup !== undefined) {
    if (markup) {
      const template = document.createElement("template");
      template.innerHTML = markup;
      registry.set(pageSourceAtom, walkSource(template.content));
    } else {
      registry.set(pageSourceAtom, EMPTY_SOURCE);
    }
  }
  const state = servedState({
    taken: ++taken,
    agent,
    workflows,
    activity: { presence: "live" },
  });
  const view = state.browser.views[1];
  view.tasks = tasks;
  view.questions = questions;
  view.thread.threads = threads;
  const row = (record) =>
    servedWorkListRow(record, {
      kind:
        record.source.kind === "task" || record.source.kind === "update"
          ? "task"
          : "question",
      owner:
        record.source.kind === "task" || record.source.kind === "update"
          ? "agent"
          : "user",
    });
  if (workLists) {
    view.work_lists = workLists;
  } else {
    const blocked = new Set(
      tasks.filter((t) => t.state !== "ended").flatMap((t) => t.blocks ?? []),
    );
    view.work_lists.questions = questions
      .filter((q) => q.next_actor === "user" && !blocked.has(q.id))
      .map(row);
    view.work_lists.tasks = tasks
      .filter((t) => t.next_actor === "agent" && (!t.leading || t.state === "on_hold"))
      .map(row);
    view.work_lists.done = [...questions, ...tasks]
      .filter((item) => item.next_actor === null)
      .map(row);
  }
  applicationState.identify(1);
  applicationState.adopt(state);
}

const playOnDocument = (component, props, body, extraLayer = Layer.empty) => {
  const env = Layer.mergeAll(documentRuntime.layer, TestHost.layer(), extraLayer);
  return Effect.gen(function* () {
    return yield* body(yield* HtmlPlay.make(component, props));
  }).pipe(Effect.scoped, Effect.provide(env), Effect.runPromise);
};

// ---------- 1. Story command tests ----------

test("AgentWork dispatches OpenThread for conversation messages with or without a message id", () => {
  storyTest(AgentWork, { id: "agent", readonly: false }, (s) => {
    s.send({ _tag: "Conversation", thread: "th-1", message: "m-9" })
      .expectExact(OpenThread.make({ thread: "th-1", message: "m-9" }))
      .resolve(OpenThread, undefined);
    s.send({ _tag: "Conversation", thread: "th-1", message: null })
      .expectExact(OpenThread.make({ thread: "th-1" }))
      .resolve(OpenThread, undefined);
  });
});

// ---------- 2. Empty, readonly, and print-echo states ----------

test("WorkPlan, AgentWork, and MyWork show ready-empty states and disable buttons when readonly", async (t) => {
  t.after(() => adoptWork({ markup: "" }));
  adoptWork({ agent: "Claude", tasks: [], questions: [] });

  const noopLayer = Layer.mergeAll(
    Navigate.toLayer(() => Effect.void),
    OpenThread.toLayer(() => Effect.void),
  );
  await playOnDocument(
    WorkPlan,
    { id: "plan", readonly: false },
    (play) =>
      Effect.gen(function* () {
        yield* play.expect(Locator.text("No work on this page.")).toExist();
      }),
    noopLayer,
  );
  await playOnDocument(
    AgentWork,
    { id: "agent", readonly: false },
    (play) =>
      Effect.gen(function* () {
        yield* play.expect(Locator.text("Nothing waiting on Claude.")).toExist();
      }),
    noopLayer,
  );
  await playOnDocument(
    MyWork,
    { id: "mine", readonly: false },
    (play) =>
      Effect.gen(function* () {
        yield* play.expect(Locator.text("No questions.")).toExist();
      }),
    noopLayer,
  );

  // Readonly disables the row button while keeping data-lf-echo="" for print visibility.
  adoptWork({
    questions: [question("pilot", { title: "Who goes first?", target: "who" })],
  });
  await playOnDocument(
    MyWork,
    { id: "mine", readonly: true },
    (play) =>
      Effect.sync(() => {
        const btn = play.root.get(HtmlLocator.role("button"));
        assert.equal(btn.attrs.disabled, "");
        assert.equal(btn.attrs["data-lf-echo"], "");
      }),
    noopLayer,
  );
});

// ---------- 3. Shared answer, delivery transfer, undo, and comment-waiting lifecycle ----------

test("WorkPlan, AgentWork, and MyWork follow the same answer, delivery transfer, undo, and comment handoff", async (t) => {
  t.after(() => adoptWork({ markup: "" }));
  const pilotMarkup =
    '<h1 id="title">Pilot</h1>' +
    '<section id="who" aria-label="Who goes first?"><h2>Who goes first?</h2>' +
    '<div id="pilot"></div></section>';
  const checking = task("t-check", {
    title: "Checking access",
    state: "running",
    text: "Checking access",
  });
  const pilotPending = question("pilot", {
    title: "Who goes first?",
    target: "who",
  });

  adoptWork({
    agent: "Claude",
    markup: pilotMarkup,
    tasks: [checking],
    questions: [pilotPending],
  });

  const navs = [];
  const threads = [];
  const navLayer = Layer.mergeAll(
    Navigate.toLayer((args) => Effect.sync(() => void navs.push(args))),
    OpenThread.toLayer((args) => Effect.sync(() => void threads.push(args))),
  );

  await Effect.gen(function* () {
    const mine = yield* HtmlPlay.make(MyWork, { id: "my-work", readonly: false });
    const agent = yield* HtmlPlay.make(AgentWork, {
      id: "agent-work",
      readonly: false,
    });
    const shared = yield* HtmlPlay.make(WorkPlan, {
      id: "shared-work",
      readonly: false,
    });

    // Initial state: running task + unanswered question (with print-echo buttons).
    yield* agent.expect(Locator.text("Checking access")).toExist();
    yield* shared.expect(Locator.text("Checking access")).toExist();
    yield* mine.expect(HtmlLocator.role("button")).toHaveCount(1);
    assert.equal(mine.root.get(HtmlLocator.role("button")).attrs["data-lf-echo"], "");
    assert.equal(shared.root.get(HtmlLocator.role("button")).attrs["data-lf-echo"], "");
    yield* mine.expect(Locator.text("Who goes first?")).toExist();

    // User answers "Staff only": queued update task appears in AgentWork and WorkPlan transfer;
    // MyWork clears open buttons.
    const pilotAnswered = question("pilot", {
      title: "Who goes first?",
      target: "who",
      answered: true,
      answerSummary: "Staff only",
      answerEventId: "ev-staff",
    });
    const queuedUpdate = task("ev-staff", {
      title: "Who goes first?",
      source: {
        kind: "update",
        id: "ev-staff",
        subject: { kind: "widget", id: "pilot" },
      },
      state: "waiting",
    });
    adoptWork({
      agent: "Claude",
      tasks: [checking, queuedUpdate],
      questions: [pilotAnswered],
      workflows: [
        servedWorkflow({
          id: "ev-staff",
          task: "ev-staff",
          input: "ev-staff",
          subject: { kind: "widget", id: "pilot" },
          state: "waiting",
          delivered: false,
        }),
      ],
    });
    yield* TestHost.settle;

    const transfer = shared.root.get(Locator.className("lf-plan-transfer"));
    assert.match(Locator.textOf(transfer), /Staff only.*Queued for Claude/);
    yield* agent.expect(Locator.text("Staff only")).toExist();
    yield* mine.expect(HtmlLocator.role("button")).toHaveCount(0);

    // Undo restores the question button in MyWork and removes transfer from WorkPlan.
    adoptWork({
      agent: "Claude",
      tasks: [checking],
      questions: [pilotPending],
    });
    yield* TestHost.settle;
    yield* mine.expect(HtmlLocator.role("button")).toHaveCount(1);
    yield* mine.expect(Locator.text("Who goes first?")).toExist();
    yield* shared.expect(Locator.className("lf-plan-transfer")).toHaveCount(0);

    // Comment on #pilot hands the unanswered widget question to Claude ("Questions waiting on Claude · 1").
    const pilotWaiting = question("pilot", {
      title: "Who goes first?",
      target: "who",
      answered: false,
      next_actor: "agent",
      state: "waiting",
    });
    adoptWork({
      agent: "Claude",
      tasks: [checking],
      questions: [pilotWaiting],
    });
    yield* TestHost.settle;
    yield* mine.expect(Locator.text("Questions waiting on Claude · 1")).toExist();
    yield* mine
      .expect(Locator.className("lf-my-work-record"))
      .toHaveText("Who goes first?");
    yield* agent.expect(Locator.text("Staff only")).toHaveCount(0);
    yield* agent.expect(Locator.text("Checking access")).toExist();
  }).pipe(
    Effect.scoped,
    Effect.provide(Layer.mergeAll(documentRuntime.layer, TestHost.layer(), navLayer)),
    Effect.runPromise,
  );
});

// ---------- 4. Goals, step ordering, gating, nested on_hold goal, panel mark parity, gate unlock ----------

test("WorkPlan keeps goal steps in order, mirrors panel status marks, and unlocks gated decisions on completion", async (t) => {
  const panel = panelStore();
  await standingPanel();
  panel.pushRoute({ view: "work-list" });
  panel.selectWorkListTab("agent");
  const workLists = answering(createWorkLists, {}, boot.context);
  const stopBind = workLists.bind();
  const stopList = registry.mount(workLists.list);
  t.after(() => {
    stopBind();
    stopList();
    adoptWork({ markup: "" });
  });

  const baseTasks = () => [
    task("wr-checks", {
      title: "Launch the pilot",
      steps: [
        "wr-replay",
        "wr-access",
        "wr-alert",
        "widget:wr-who",
        "widget:wr-rollback",
        "widget:wr-ship",
      ],
      leading: "wr-access",
    }),
    task("wr-replay", {
      title: "Replay last week’s load",
      outcome: "done",
      detail: "Zero regressions",
    }),
    task("wr-access", {
      title: "Check access after a member leaves",
      state: "running",
      text: "Auditing revocation",
      blocks: ["widget:wr-ship"],
    }),
    task("wr-alert", {
      title: "Test the rollback alert",
      state: "waiting",
    }),
    task("wr-note", {
      title: "Draft the release note",
      state: "later",
      steps: ["msg-contact"],
    }),
  ];
  const baseQuestions = () => [
    question("wr-who", { title: "Who gets the new index first?" }),
    question("wr-rollback", { title: "When should we roll back?" }),
    question("wr-ship", {
      title: "Start the pilot?",
      next_actor: "agent",
    }),
    question("msg-contact", {
      title: "Who should we contact after hours?",
      source: { kind: "message", id: "msg-contact", thread: "t-contact" },
      thread: "t-contact",
      message: "msg-contact",
      target: null,
    }),
    question("wr-latency", { title: "Which latency should trigger a rollback?" }),
  ];

  adoptWork({
    agent: "Codex",
    markup: "",
    tasks: baseTasks(),
    questions: baseQuestions(),
  });

  const navs = [];
  const navLayer = Navigate.toLayer((args) => Effect.sync(() => void navs.push(args)));

  await playOnDocument(
    WorkPlan,
    { id: "plan", readonly: false },
    (play) =>
      Effect.gen(function* () {
        const headings = () =>
          play.root
            .all(Locator.className("lf-plan-heading"))
            .map((el) => Locator.textOf(el));
        assert.equal(headings().length, 3);
        assert.match(headings()[0], /^Launch the pilot.*1 of 6 done$/);
        assert.match(headings()[1], /^Draft the release note.*0 of 1 done.*Later$/);
        assert.equal(headings()[2], "Not in the plan");

        const sections = () => play.root.all(Locator.className("lf-plan-section"));
        const titlesIn = (section) =>
          Locator.className("lf-plan-title")
            .all(section)
            .map((el) => Locator.textOf(el));
        assert.deepEqual(titlesIn(sections()[0]), [
          "Replay last week’s load",
          "Check access after a member leaves",
          "Test the rollback alert",
          "Who gets the new index first?",
          "When should we roll back?",
          "Start the pilot?",
        ]);
        assert.deepEqual(titlesIn(sections()[2]), [
          "Which latency should trigger a rollback?",
        ]);

        // Release note question is actionable.
        yield* play
          .expect(HtmlLocator.role("button", { name: /contact after hours/ }))
          .toExist();

        // Gated "Start the pilot?" is not a button, explains its gate, and hides status.
        yield* play
          .expect(HtmlLocator.role("button", { name: /Start the pilot/ }))
          .toHaveCount(0);
        const gatedRow = Locator.className("lf-plan-line")
          .all(sections()[0])
          .find((el) => Locator.textOf(el).includes("Start the pilot?"));
        assert.ok(gatedRow);
        assert.equal(gatedRow.tag, "div");
        assert.match(
          Locator.textOf(gatedRow),
          /Waiting on “Check access after a member leaves”/,
        );
        assert.equal(Locator.className("lf-plan-status").all(gatedRow).length, 0);

        // Add nested on_hold subgoal ("Sign the release") whose own question waits on the user.
        const tasksWithSubgoal = [
          task("wr-checks", {
            title: "Launch the pilot",
            steps: [
              "wr-replay",
              "wr-access",
              "wr-alert",
              "widget:wr-who",
              "widget:wr-rollback",
              "widget:wr-ship",
              "wr-signing",
            ],
            leading: "wr-access",
          }),
          ...baseTasks().slice(1),
          task("wr-signing", {
            title: "Sign the release",
            state: "on_hold",
            detail: "a certificate",
            steps: ["msg-cert"],
            leading: "msg-cert",
          }),
        ];
        const questionsWithSubgoal = [
          ...baseQuestions(),
          question("msg-cert", {
            title: "Whose certificate do we sign with?",
            source: { kind: "message", id: "msg-cert", thread: "t-cert" },
            thread: "t-cert",
            message: "msg-cert",
            target: null,
          }),
        ];
        adoptWork({
          agent: "Codex",
          tasks: tasksWithSubgoal,
          questions: questionsWithSubgoal,
        });
        yield* TestHost.settle;

        const signingRow = Locator.className("lf-plan-line")
          .all(sections()[0])
          .find((el) => Locator.textOf(el).includes("Sign the release"));
        assert.ok(signingRow);
        assert.match(Locator.textOf(signingRow), /Waiting on a certificate/);
        assert.equal(Locator.className("lf-plan-status").all(signingRow).length, 0);

        // Parity: WorkPlan step marks and `<svg data-lf-symbol>` match the panel's `workListView`.
        workLists.toggleItem("wr-checks");
        workLists.toggleItem("wr-signing");
        const panelReading = registry.get(workLists.list);
        const panelGoal = panelReading.lines.find((line) => line.key === "wr-checks");
        assert.ok(panelGoal);
        const flattenSteps = (steps) =>
          steps.flatMap((step) => [step, ...flattenSteps(step.steps)]);
        const panelMarks = flattenSteps(panelGoal.steps).map((step) => [
          step.name.name,
          step.standing,
        ]);
        const planMarks = Locator.className("lf-plan-line")
          .all(sections()[0])
          .map((row) => [
            Locator.textOf(Locator.get(row, Locator.className("lf-plan-title"))),
            row.attrs["data-lf-plan-state"],
          ]);
        assert.equal(panelMarks.length, 8);
        assert.deepEqual(panelMarks, planMarks);
        const planSymbols = Locator.className("lf-plan-line")
          .all(sections()[0])
          .map(
            (row) =>
              Locator.get(row, Locator.attr("data-lf-symbol")).attrs["data-lf-symbol"],
          );
        const panelSymbols = yield* Effect.gen(function* () {
          const { Html, Schema } = yield* Effect.promise(
            () => import("/vendor/effect-ui.js"),
          );
          const PanelList = Html.component({
            name: "PanelListParity",
            props: Schema.Record(Schema.String, Schema.Unknown),
            model: Schema.Null,
            message: Schema.Any,
          }).make({
            init: () => null,
            update: ($) => $.model,
            view: (h) => workListView(h, h.props),
          });
          const panelPlay = yield* HtmlPlay.make(PanelList, panelReading);
          const goalNode = panelPlay.root.get(Locator.attr("data-lf-key", "wr-checks"));
          return Locator.inside(
            Locator.className("lf-fp-work-steps"),
            Locator.className("lf-fp-work-item"),
          )
            .all(goalNode)
            .map(
              (row) =>
                Locator.attr("data-lf-symbol").all(row)[0]?.attrs["data-lf-symbol"],
            );
        });
        assert.deepEqual(panelSymbols, planSymbols);

        // Finishing wr-access unlocks "Start the pilot?" as a clickable button showing its gate result.
        const unlockedTasks = tasksWithSubgoal.map((item) =>
          item.id === "wr-access"
            ? task("wr-access", {
                title: "Check access after a member leaves",
                outcome: "done",
                detail: "Access revoked",
                blocks: ["widget:wr-ship"],
              })
            : item,
        );
        const unlockedQuestions = questionsWithSubgoal.map((item) =>
          item.id === "widget:wr-ship"
            ? question("wr-ship", { title: "Start the pilot?", next_actor: "user" })
            : item,
        );
        adoptWork({
          agent: "Codex",
          tasks: unlockedTasks,
          questions: unlockedQuestions,
        });
        yield* TestHost.settle;

        assert.match(headings()[0], /2 of 7 done$/);
        yield* play.expect(Locator.text("Access revoked")).toExist();
        const launchBtn = HtmlLocator.role("button", { name: /Start the pilot/ });
        yield* play.expect(launchBtn).toExist();
        assert.match(
          Locator.textOf(play.root.get(launchBtn)),
          /Done · Check access after a member leaves/,
        );
        assert.equal(Locator.textOf(sections()[0]).includes("Waiting on “"), false);
        yield* play.click(launchBtn);
        assert.deepEqual(navs, [{ to: { work: "widget:wr-ship" } }]);
      }),
    navLayer,
  );
});

// ---------- 5. AgentWork Earlier results / on_hold / OpenThread & MyWork context dedup / Done ----------

test("AgentWork folds earlier results, suppresses duplicate detail, and dispatches OpenThread vs Navigate; MyWork deduplicates context and distinguishes Dropped vs Answered", async (t) => {
  t.after(() => adoptWork({ markup: "" }));
  const markup =
    '<main><p id="orders">Orders to check.</p>' +
    '<lf-group id="grp" label="Release checks"><lf-options id="q1"></lf-options><lf-options id="q2"></lf-options></lf-group></main>';
  const navs = [];
  const openedThreads = [];
  const layer = Layer.mergeAll(
    Navigate.toLayer((args) => Effect.sync(() => void navs.push(args))),
    OpenThread.toLayer((args) => Effect.sync(() => void openedThreads.push(args))),
  );

  const tHold = task("t-hold", {
    title: "Same text",
    state: "on_hold",
    detail: "Same text",
    source: { kind: "task", id: "t-hold", subject: { kind: "element", id: "orders" } },
  });
  const tThread = task("t-thread", {
    title: "Reply in thread",
    state: "running",
    text: "Drafting reply",
    thread: "th-7",
    message: "m-3",
  });
  const tDone1 = task("t-done-1", {
    title: "Newest finished",
    outcome: "done",
    detail: "All green",
  });
  const tDone2 = task("t-done-2", {
    title: "Older finished",
    outcome: "done",
    detail: "Cached",
  });
  const tDone3 = task("t-done-3", {
    title: "Oldest finished",
    outcome: "failed",
    detail: "Timeout",
  });
  const q1 = question("q1", { title: "Check canary?", target: "grp" });
  const q2 = question("q2", { title: "Check alerts?", target: "grp" });
  const qAns = question("q-ans", {
    title: "Port?",
    answered: true,
    answerSummary: "8080",
  });
  const qDrop = question("q-drop", {
    title: "Obsolete ask?",
    answered: false,
    outcome: "dropped",
  });
  const taskRow = (item) => servedWorkListRow(item, { kind: "task", owner: "agent" });
  const questionRow = (item, extra = {}) =>
    servedWorkListRow(item, { kind: "question", owner: "user", ...extra });

  adoptWork({
    agent: "Claude",
    markup,
    tasks: [tHold, tThread, tDone1, tDone2, tDone3],
    questions: [q1, q2, qAns, qDrop],
    workLists: {
      questions: [questionRow(q1, { also: ["widget:q2"] })],
      tasks: [taskRow(tHold), taskRow(tThread)],
      done: [
        taskRow(tDone1),
        taskRow(tDone2),
        taskRow(tDone3),
        questionRow(qAns),
        questionRow(qDrop),
      ],
    },
  });

  await playOnDocument(
    AgentWork,
    { id: "agent", readonly: false },
    (play) =>
      Effect.gen(function* () {
        yield* play.expect(Locator.text("Earlier results · 2")).toExist();
        yield* play.expect(Locator.className("lf-agent-latest")).toExist();
        // on_hold row has status "On hold" and suppresses detail matching title.
        const holdBtn = play.root.get(
          HtmlLocator.role("button", { name: /Same text/ }),
        );
        assert.match(Locator.textOf(holdBtn), /On hold/);
        yield* play.click(HtmlLocator.role("button", { name: /Same text/ }));
        assert.deepEqual(navs, [{ to: { work: "t-hold" } }]);

        yield* play.click(HtmlLocator.role("button", { name: /Reply in thread/ }));
        assert.deepEqual(openedThreads, [{ thread: "th-7", message: "m-3" }]);
      }),
    layer,
  );

  await playOnDocument(
    MyWork,
    { id: "mine", readonly: false },
    (play) =>
      Effect.gen(function* () {
        // Grouped questions render two separate buttons, second marked data-lf-related="".
        const buttons = play.root.all(HtmlLocator.role("button"));
        assert.equal(buttons.length, 2);
        assert.equal(buttons[0].attrs["data-lf-related"], undefined);
        assert.equal(buttons[1].attrs["data-lf-related"], "");
        navs.length = 0;
        yield* play.click(HtmlLocator.role("button", { name: /Check alerts/ }));
        assert.deepEqual(navs, [{ to: { work: "widget:q2" } }]);
        // Done fold distinguishes answered summary ("8080") vs dropped ("Dropped").
        yield* play.expect(Locator.text("Done · 2")).toExist();
        yield* play.expect(Locator.text(/8080/)).toExist();
        yield* play.expect(Locator.text("Dropped")).toExist();
      }),
    layer,
  );
});
