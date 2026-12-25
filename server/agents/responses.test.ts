/**
 * Contract tests for answering user inputs: `answer.ref` fencing, fallback
 * thread titles, `--question` unification, revision advice, delegated/restarted
 * responses, failure recording, atomic progress/resolve, and task references.
 */
import { assert, describe, it } from "@effect/vitest";
import { Effect, FileSystem, Path } from "effect";
import { readEvents, readPageLog } from "../records/events";
import { TaskReading } from "../records/tasks-workflows";
import { buildThreads, loggedFragment } from "../records/threads";
import { withPageTransaction } from "../records/transaction";
import { EVENTS_FILE } from "../storage/files";
import { queuedAgentLines } from "./agent-queue";
import { Claims } from "./claims";
import { waitingDelivery } from "./codex";
import {
  type AgentsEnvCtx,
  DEFAULT_PAGE_HTML,
  PLAN_GROUP,
  QUESTION_WIDGET,
  act,
  activeRev,
  appendEvent,
  assertRefused,
  claimForSession,
  cli,
  cliOk,
  initClaimedPage,
  initTestPage,
  pageState,
  readServedView,
  refFor,
  say,
  sessionEnv,
  withAgentsEnv,
} from "./contract-test-helpers";
import { Delivery } from "./delivery";
import { Presence } from "./presence";
import { Sessions } from "./sessions";
import { Thread, type ThreadService } from "./thread";

type AnswerOpts = Parameters<ThreadService["postAnswer"]>[1];

const threadTitles = (pageDir: string) =>
  readEvents(pageDir).pipe(
    Effect.map((events) =>
      Object.fromEntries(
        [...buildThreads(events, new Map()).entries()].map(([id, t]) => [id, t.title]),
      ),
    ),
  );

const deliveredRef = (pageDir: string, inputId: string) =>
  Effect.gen(function* () {
    const { work } = yield* (yield* Presence).readWork(
      pageDir,
      yield* readEvents(pageDir),
    );
    const ref = work.answers.find((a) => a.input === inputId)?.answer.ref;
    assert.isDefined(ref);
    return ref!;
  });

const recordPageDelivery = (pageDir: string) =>
  Effect.gen(function* () {
    const delivery = yield* Delivery;
    return yield* withPageTransaction(pageDir, {}, (txn) =>
      Effect.gen(function* () {
        const batch = yield* delivery.batchData(
          pageDir,
          txn,
          yield* delivery.deliverable(txn),
        );
        return yield* delivery.recordDelivery([batch]);
      }),
    );
  });

const refusedAnswer = (ref: string, options: AnswerOpts) =>
  Effect.gen(function* () {
    return assertRefused(
      yield* (yield* Thread).postAnswer(ref, options).pipe(Effect.flip),
    );
  });

const refusedCode = (ref: string, options: AnswerOpts) =>
  refusedAnswer(ref, options).pipe(Effect.map((e) => e.findings![0]!.code));

const postDone = (
  ref: string,
  text: string,
  extra?: Omit<NonNullable<AnswerOpts>, "text" | "done">,
) => Effect.flatMap(Thread, (t) => t.postAnswer(ref, { text, done: true, ...extra }));

const testFencingAndTitles = Effect.fnUntraced(function* ({ dir, env }: AgentsEnvCtx) {
  const thread = yield* Thread;
  const page = yield* initTestPage(dir, "fence");
  const first = yield* say(page, "user", "Use A.", { id: "first" });
  const staleRef = yield* refFor(page, first.id);
  const second = yield* say(page, "user", "Correction: use B.", {
    id: "correction",
    parent: first.id,
  });

  assert.strictEqual(
    yield* refusedCode(staleRef, { text: "Used A.", done: true }),
    "superseded-reply",
  );
  yield* postDone(yield* refFor(page, second.id), "Used B.");
  assert.strictEqual((yield* readEvents(page)).at(-1)!["responds"], second.id);

  // Untitled thread naming: `--title` rejected, ephemeral & failure leave untitled,
  // substantive `--done`, quoted reaction, and reopening `--question` stamp fallback title.
  const tp = yield* initTestPage(dir, "titles");
  const asked = yield* say(tp, "user", "Which store?");
  const askedRef = yield* refFor(tp, asked.id);
  const withTitle = yield* cli(
    ["thread", "reply", askedRef, "--done", "--text", "SQLite", "--title", "Store"],
    env,
  );
  assert.strictEqual(withTitle.exitCode, 2);
  yield* thread.postAnswer(askedRef, { text: "Checking.", ephemeral: true });
  assert.deepStrictEqual(yield* threadTitles(tp), { [asked.id]: null });
  yield* postDone(askedRef, "SQLite");
  assert.deepStrictEqual(yield* threadTitles(tp), { [asked.id]: "Which store?" });

  const quoted = yield* appendEvent(tp, {
    kind: "comment",
    author: "user",
    revision: 1,
    emoji: "🤔",
    anchor: { element: null, quote: "Export runs nightly" },
  });
  yield* postDone(yield* refFor(tp, quoted.id), "Moved to hourly.");
  assert.strictEqual((yield* threadTitles(tp))[quoted.id], "Export runs nightly");

  const reopened = yield* say(tp, "user", "Retry backoff?");
  yield* appendEvent(tp, { kind: "resolve", author: "user", thread: reopened.id });
  yield* thread.postAnswer(yield* refFor(tp, reopened.id), {
    text: "Should we cap at 30s?",
    question: true,
  });
  assert.strictEqual((yield* threadTitles(tp))[reopened.id], "Retry backoff?");

  const other = yield* say(tp, "user", "And the cache?");
  yield* thread.failAnswer(tp, other.id, "unavailable", "Could not reach harness.", {
    attempt: "the-failed-attempt",
  });
  assert.isNull((yield* threadTitles(tp))[other.id]);
});

const testQuestionAndOwedRef = Effect.fnUntraced(function* ({
  dir,
  stateHome,
  env,
}: AgentsEnvCtx) {
  const delivery = yield* Delivery;
  const presence = yield* Presence;
  const page = yield* initTestPage(dir, "q-page");
  const bareEnv = sessionEnv(stateHome);

  // Bare `--question` with asking widget omits `question` field and avoids duplicate `message:<id>`.
  const asked = yield* say(page, "user", "Which one?");
  for (const [cmd, widget] of [
    [["thread", "reply", yield* refFor(page, asked.id)], QUESTION_WIDGET],
    [
      ["thread", "create", page, "--title", "Agent thread"],
      QUESTION_WIDGET.replaceAll("question", "again"),
    ],
  ] as const) {
    yield* cliOk([...cmd, "--question", "--text", `Which?\n\n${widget}`], bareEnv);
    const posted = (yield* readEvents(page)).at(-1)!;
    assert.notProperty(posted, "question");
    assert.notInclude(
      (yield* pageState(page)).work_lists.questions.map((i) => i.id),
      `message:${posted.id}`,
    );
  }

  // Flagless `thread reply <ref>` with asking widget still requires declaration flag.
  const askedFlagless = yield* say(page, "user", "And this one?");
  const flagless = yield* cli(
    [
      "thread",
      "reply",
      yield* refFor(page, askedFlagless.id),
      "--text",
      `Pick one:\n\n${QUESTION_WIDGET.replaceAll("question", "flagless-reply")}`,
    ],
    bareEnv,
  );
  assert.notStrictEqual(flagless.exitCode, 0);
  assert.include(flagless.stdout + flagless.stderr, "--question");

  // Explicit prior-question re-ask alongside new asking widget preserves prior IDs.
  const prior = yield* say(page, "agent", "What is the budget cap?", {
    title: "Budget",
    question: true,
  });
  const userReply = yield* say(page, "user", "Still deciding on region.", {
    parent: prior.id,
  });
  yield* cliOk(
    [
      "thread",
      "reply",
      yield* refFor(page, userReply.id),
      "--question",
      `message:${prior.id}`,
      "--text",
      `Still need cap; pick region:\n\n${QUESTION_WIDGET.replaceAll("question", "region")}`,
    ],
    bareEnv,
  );
  assert.deepStrictEqual((yield* readEvents(page)).at(-1)!["question"], [
    `message:${prior.id}`,
  ]);

  // Owed ref named only while owner holds page; handoff swaps to `leaf wait`; late ack ignored.
  const owedPage = yield* initClaimedPage(dir, "owed");
  const q = yield* say(owedPage, "user", "why B?");
  const earlier = yield* recordPageDelivery(owedPage);
  yield* delivery.receiveDelivery(earlier);
  const ref = yield* deliveredRef(owedPage, q.id);

  const postBeside = (runEnv: Record<string, string | undefined>, sid: string) =>
    Effect.gen(function* () {
      const before = (yield* queuedAgentLines(sid)).length;
      const rec = yield* cliOk(
        ["thread", "reply", owedPage, q.id, "--text", "B"],
        runEnv,
      );
      assert.notProperty(rec, "findings");
      const note = (yield* queuedAgentLines(sid))[before]!;
      assert.isTrue(
        note.startsWith(
          `Leaf's note on \`leaf thread reply\` (${String(rec["id"])}): thread '${q.id}' still owes the user an answer`,
        ),
        note,
      );
      assert.isTrue(
        (yield* presence.readWork(
          owedPage,
          yield* readEvents(owedPage),
        )).work.answerByInput.has(q.id),
      );
      return note;
    });

  assert.include(
    yield* postBeside(env, "s1"),
    `\`leaf thread reply ${ref}\` answers it`,
  );

  yield* claimForSession(owedPage, "s2", dir);
  const notedS2 = yield* postBeside(sessionEnv(stateHome, "s2"), "s2");
  assert.notInclude(notedS2, ref);
  assert.include(notedS2, `\`leaf wait ${owedPage}\` delivers for ${q.id}`);

  const later = yield* recordPageDelivery(owedPage);
  yield* delivery.receive(later, "s2");
  const successor = yield* deliveredRef(owedPage, q.id);
  assert.notStrictEqual(successor, ref);
  const pickupsBefore = (yield* readEvents(owedPage)).filter(
    (e) => e.kind === "pickup",
  ).length;
  yield* delivery.receiveDelivery(earlier).pipe(Effect.ignore);
  assert.strictEqual(yield* deliveredRef(owedPage, q.id), successor);
  assert.strictEqual(
    (yield* readEvents(owedPage)).filter((e) => e.kind === "pickup").length,
    pickupsBefore,
  );
});

const testRevisionAdvice = (earlier: null | "progress" | "failure-markup") =>
  Effect.fnUntraced(function* ({ dir, env }: AgentsEnvCtx) {
    const thread = yield* Thread;
    const page = yield* initTestPage(dir, "page", {
      html:
        '<!doctype html><html lang="en"><head><title>t</title></head>' +
        "<body><h1>Title</h1><pre>words</pre></body></html>",
    });
    const report = yield* cliOk<{ findings: ReadonlyArray<{ code: string }> }>(
      ["page", "check", page],
      env,
    );
    assert.deepStrictEqual(
      report.findings.map((f) => f.code),
      ["unpointable"],
    );

    if (earlier !== null) {
      const pre = yield* say(page, "user", "Can you check this?");
      const preRef = yield* refFor(page, pre.id);
      if (earlier === "progress") {
        const badCode = yield* refusedCode(preRef, {
          text: 'Checking.\n\n<lf-options id="check"><lf-option id="check-now">Now</lf-option></lf-options>',
          ephemeral: true,
        });
        assert.strictEqual(badCode, "ephemeral-content");
        yield* thread.postAnswer(preRef, { text: "Checking.", ephemeral: true });
      } else {
        yield* thread.failAnswer(
          page,
          pre.id,
          "unavailable",
          "Unavailable.\n\n<p>Unavailable.</p>",
          { attempt: "the-failed-attempt" },
        );
      }
    }

    const replyFindings = (id: string) =>
      Effect.gen(function* () {
        const asked = yield* say(page, "user", "Tidy it", { id });
        const posted = yield* cliOk<{ findings?: ReadonlyArray<unknown> }>(
          [
            "thread",
            "reply",
            yield* refFor(page, asked.id),
            "--done",
            "--text",
            "Tidied.",
          ],
          env,
        );
        return posted.findings ?? [];
      });

    assert.deepStrictEqual(yield* replyFindings("first"), report.findings);
    assert.deepStrictEqual(yield* replyFindings("second"), []);
  });

const testRetriesTasksAndAuthorApi = Effect.fnUntraced(function* ({
  dir,
  env,
}: AgentsEnvCtx) {
  const delivery = yield* Delivery;
  const presence = yield* Presence;
  const thread = yield* Thread;

  // 1. Page identity & idempotent retries vs reworded reply.
  const [p1, p2] = [yield* initTestPage(dir, "p1"), yield* initTestPage(dir, "p2")];
  const batches = [];
  for (const page of [p1, p2]) {
    const asked = yield* say(page, "user", "Why?", { id: "same-id" });
    batches.push(yield* delivery.batchData(page, (yield* readPageLog(page))!, [asked]));
  }
  const refs = (yield* delivery.recordDelivery(batches)).batches.map(
    (b) => (b.events[0]!["answer"] as { ref: string }).ref,
  );
  assert.notStrictEqual(refs[0], refs[1]);
  for (const [page, ref] of [
    [p1, refs[0]!],
    [p2, refs[1]!],
  ] as const) {
    const posted = yield* thread.postAnswer(ref, { text: page, done: true });
    assert.deepStrictEqual(
      posted,
      yield* thread.postAnswer(ref, { text: page, done: true }),
    );
    yield* thread.postAnswer(ref, { text: "Again", done: true });
    assert.deepStrictEqual(
      (yield* readEvents(page))
        .filter((e) => e.kind === "reply")
        .map((r) => [r["parent"], r["responds"] ?? null, r["text"]]),
      [
        ["same-id", "same-id", page],
        ["same-id", null, "Again"],
      ],
    );
  }

  // 2. `--done` after `--task` on one ref names open own task; idempotent; cleared once task done.
  const taskPage = yield* initTestPage(dir, "task-ref");
  const askTask = yield* say(taskPage, "user", "Rebuild the chart.");
  const taskRef = yield* refFor(taskPage, askTask.id);
  const ownTask = yield* cliOk(
    [
      "thread",
      "reply",
      taskRef,
      "--task",
      "Rebuild the chart",
      "--text",
      "Rebuilding it.",
    ],
    env,
  );
  const delivered = yield* cliOk(
    ["thread", "reply", taskRef, "--done", "--text", "Rebuilt it."],
    env,
  );
  assert.strictEqual(delivered["parent"], askTask.id);
  assert.notProperty(delivered, "responds");
  const [noted] = delivered["findings"] as ReadonlyArray<{
    code: string;
    text: string;
  }>;
  assert.strictEqual(noted!.code, "open-own-task");
  assert.include(
    noted!.text,
    `\`leaf task status ${taskPage} ${String(ownTask["id"])} done --text "<where the result`,
  );
  const eventsBefore = yield* readEvents(taskPage);
  assert.deepStrictEqual(
    new TaskReading(eventsBefore).openOwnTasks.map((t) => t.id),
    [ownTask["id"]],
  );
  const repeat = yield* cliOk(
    ["thread", "reply", taskRef, "--done", "--text", "Rebuilt it."],
    env,
  );
  assert.strictEqual(repeat["id"], delivered["id"]);
  assert.deepStrictEqual(yield* readEvents(taskPage), eventsBefore);

  assert.notProperty(
    yield* cliOk(
      ["thread", "reply", taskPage, String(ownTask["id"]), "--text", "Rebuilt it."],
      env,
    ),
    "findings",
  );
  const doneAtTask = yield* cliOk<{ findings: [{ code: string }] }>(
    [
      "thread",
      "reply",
      taskPage,
      String(ownTask["id"]),
      "--done",
      "--text",
      "Rebuilt it.",
    ],
    env,
  );
  assert.strictEqual(doneAtTask.findings[0].code, "open-own-task");

  yield* cliOk(
    [
      "task",
      "status",
      taskPage,
      String(ownTask["id"]),
      "done",
      "--text",
      `reply ${String(delivered["id"])}`,
    ],
    env,
  );
  const again = yield* cliOk(
    ["thread", "reply", taskRef, "--done", "--text", "Rebuilt it again."],
    env,
  );
  assert.notProperty(again, "responds");
  assert.notProperty(again, "findings");

  // 3. Author API: progress, invalid markup rollback, options + element anchor, pick reply + detach.
  const apiPage = yield* initTestPage(dir, "author-api");
  const askApi = yield* say(apiPage, "user", "Which option?");
  const apiRef = yield* refFor(apiPage, askApi.id);
  yield* thread.postAnswer(apiRef, { text: "Checking the options.", ephemeral: true });
  assert.strictEqual(
    (yield* presence.readWork(
      apiPage,
      yield* readEvents(apiPage),
    )).work.answerByInput.get(askApi.id)?.kind,
    "reply",
  );
  yield* refusedAnswer(apiRef, {
    text: 'Choose\n\n<lf-unknown id="bad"></lf-unknown>',
    done: true,
  });
  assert.isFalse((yield* readEvents(apiPage)).some((e) => e.kind === "thread_title"));

  const markup =
    '<lf-options id="response-options"><lf-option id="response-yes" label="Yes"><strong>Yes</strong></lf-option></lf-options>';
  const postedRec = yield* thread.postAnswer(apiRef, {
    text: `Choose here.\n\n${markup}`,
    element: "plan",
    done: true,
  });
  assert.strictEqual(postedRec.kind, "reply");
  assert.include(String(postedRec["text"]), markup);
  assert.strictEqual((postedRec["anchor"] as { element: string }).element, "plan");
  assert.strictEqual((yield* threadTitles(apiPage))[askApi.id], "Which option?");

  const selected = yield* act(apiPage, "response-options", "choose", {
    value: ["response-yes"],
  });
  const qRec = yield* thread.postAnswer(yield* refFor(apiPage, selected.id), {
    text: `Which store owns it?\n\n${QUESTION_WIDGET}`,
    question: true,
    detach: true,
  });
  assert.deepStrictEqual(
    [qRec["parent"], qRec["responds"], qRec["anchor"]],
    [askApi.id, selected.id, null],
  );
  assert.include(String(qRec["text"]), QUESTION_WIDGET);
});

const testOwnershipAndDelegation = Effect.fnUntraced(function* ({
  dir,
  stateHome,
  env,
}: AgentsEnvCtx) {
  const fs = yield* FileSystem.FileSystem;
  const pathService = yield* Path.Path;
  const thread = yield* Thread;
  const claims = yield* Claims;
  const sessions = yield* Sessions;

  // 1. Stale, replaced log, and foreign session refusals; owner delivery succeeds.
  const p1 = yield* initTestPage(dir, "p1");
  const original = yield* say(p1, "user", "Use A.");
  const stale = yield* refFor(p1, original.id);
  const corrected = yield* say(p1, "user", "Use B.", { parent: original.id });
  const beforeStale = yield* readEvents(p1);
  yield* refusedAnswer(stale, { text: "Used A.", done: true });
  assert.deepStrictEqual(yield* readEvents(p1), beforeStale);

  const fresh = yield* refFor(p1, corrected.id);
  yield* fs.writeFileString(pathService.join(p1, EVENTS_FILE), "");
  yield* initTestPage(dir, "p1");
  const replacement = yield* say(p1, "user", "Replacement");

  const replacedErr = yield* thread
    .postAnswer(fresh, { text: "Old log", done: true })
    .pipe(Effect.flip);
  assert.strictEqual(replacedErr._tag, "DeliveryRefusedError");
  assert.include(replacedErr.message, "unknown answer reference");
  const replacedCli = yield* cli(
    ["thread", "reply", "--done", fresh, "--text", "Old log"],
    env,
  );
  assert.strictEqual(replacedCli.exitCode, 1);
  assert.include(JSON.parse(replacedCli.stdout).error, "unknown answer reference");

  const unownedRef = yield* refFor(p1, replacement.id);
  yield* claimForSession(p1, "owner", dir, { harness: "embedded", agent: "Owner" });
  const foreignErr = yield* thread
    .postAnswer(unownedRef, {
      text: "Foreign",
      done: true,
      identity: { agent: "Foreign", session: "foreign" },
    })
    .pipe(Effect.flip);
  assert.strictEqual(foreignErr._tag, "DeliveryRefusedError");
  assert.include(foreignErr.message, "claim no longer matches its delivery");
  const foreignCli = yield* cli(
    ["thread", "reply", "--done", unownedRef, "--text", "Foreign"],
    env,
  );
  assert.strictEqual(foreignCli.exitCode, 1);
  assert.include(
    JSON.parse(foreignCli.stdout).error,
    "response page claim no longer matches its delivery",
  );

  const ownerRef = (
    (yield* waitingDelivery("owner"))!.batches[0]!.events[0]!["answer"] as {
      ref: string;
    }
  ).ref;
  const ownerAns = yield* postDone(ownerRef, "The owner's answer", {
    identity: { agent: "Owner", session: "owner" },
  });
  assert.strictEqual(ownerAns["responds"], replacement.id);

  // 2. Delegated response survives coordinator end without competing claim (regression for thread.ts delivery_owner).
  const p2 = yield* initClaimedPage(dir, "p2", "coordinator", {
    harness: "embedded",
    agent: "Coordinator",
  });
  const c2 = yield* say(p2, "user", "Check reconnect.");
  const ref2 = yield* refFor(p2, c2.id);
  yield* sessions.endSession("coordinator");
  const delRec = yield* cliOk(
    ["thread", "reply", "--done", ref2, "--text", "The queue survives reconnect."],
    sessionEnv(stateHome, "worker-1", { LEAF_AGENT: "Indexer" }),
  );
  assert.deepStrictEqual(
    [delRec["session"], delRec["agent"], delRec["responds"]],
    ["worker-1", "Indexer", c2.id],
  );
  assert.isNull(yield* claims.holder(p2));

  // 3. Superseded response stays refused even after successor ends.
  const p3 = yield* initClaimedPage(dir, "p3");
  const c3 = yield* say(p3, "user", "Check the parser");
  const ref3 = yield* refFor(p3, c3.id);
  yield* claimForSession(p3, "successor", dir, {
    harness: "embedded",
    agent: "Successor",
  });
  yield* sessions.endSession("successor");
  const before3 = yield* readEvents(p3);
  const refused3 = yield* thread
    .postAnswer(ref3, { text: "Old worker", done: true })
    .pipe(Effect.flip);
  assert.strictEqual(refused3._tag, "DeliveryRefusedError");
  assert.include(refused3.message, "claim no longer matches its delivery");
  assert.deepStrictEqual(yield* readEvents(p3), before3);

  // 4. Delegated write survives same-owner process restart (new generation).
  const p4 = yield* initTestPage(dir, "p4");
  const origLc = yield* claimForSession(p4, "restart-owner", dir, {
    harness: "embedded",
    agent: "Coordinator",
  });
  const c4 = yield* say(p4, "user", "Check the parser");
  const ref4 = yield* refFor(p4, c4.id);
  const restartedLc = yield* sessions.ensure("restart-owner", {
    kind: "pid",
    pid: process.ppid,
  });
  yield* claims.publish(p4, {
    page: p4,
    ts: restartedLc.beganAt,
    id: "restart-owner",
    generation: restartedLc.generation,
    acquisition: `acq-restart-${restartedLc.generation}`,
    harness: "embedded",
    agent: "Coordinator",
    cwd: dir,
  });
  assert.notStrictEqual(restartedLc.generation, origLc.generation);
  const afterRestart = yield* postDone(ref4, "Parser checked", {
    identity: { session: "worker-1", agent: "Indexer" },
  });
  assert.deepStrictEqual(
    [afterRestart["responds"], afterRestart["session"], afterRestart["agent"]],
    [c4.id, "worker-1", "Indexer"],
  );
});

const testFailureProgressAndExtraAddress = Effect.fnUntraced(function* ({
  dir,
  env,
}: AgentsEnvCtx) {
  const fs = yield* FileSystem.FileSystem;
  const pathService = yield* Path.Path;
  const thread = yield* Thread;
  const presence = yield* Presence;

  // 1. Failure recording without activating broken draft, then recovery.
  const p1 = yield* initTestPage(dir, "fail-recover");
  const idx1 = pathService.join(p1, "index.html");
  const saved = yield* fs.readFileString(idx1);
  const activeBefore = yield* activeRev(p1);
  const asked = yield* say(p1, "user", "Please answer.");
  const ref1 = yield* refFor(p1, asked.id);
  yield* thread.postAnswer(ref1, { text: "Looking into it.", ephemeral: true });
  yield* fs.writeFileString(idx1, "<lf-unknown>Unfinished draft</lf-unknown>");
  const failed = (yield* thread.failAnswer(
    p1,
    asked.id,
    "unavailable",
    "No answer is coming.",
    { attempt: "the-failed-attempt" },
  ))!;
  assert.strictEqual(yield* activeRev(p1), activeBefore);
  assert.strictEqual(
    yield* fs.readFileString(idx1),
    "<lf-unknown>Unfinished draft</lf-unknown>",
  );
  assert.deepStrictEqual(
    [failed["failure"], failed["responds"]],
    ["unavailable", asked.id],
  );
  assert.strictEqual(
    (yield* presence.readWork(p1, yield* readEvents(p1))).work.answerByInput.size,
    0,
  );
  assert.strictEqual((yield* pageState(p1)).work_lists.questions[0]!.id, asked.id);

  yield* fs.writeFileString(idx1, saved);
  yield* postDone(ref1, "Here it is.");
  assert.strictEqual((yield* readEvents(p1)).at(-1)!["responds"], asked.id);
  assert.deepStrictEqual((yield* pageState(p1)).work_lists.questions, []);
  yield* postDone(ref1, "Also this.");
  assert.notProperty((yield* readEvents(p1)).at(-1)!, "responds");

  // 2. Answer ref beside another address is named in both orders.
  yield* Effect.forEach(
    [[[ref1, asked.id], asked.id] as const, [[".", ref1], "."] as const],
    ([pair, extra]) =>
      cli(["thread", "reply", ...pair, "--done", "--text", "X"], env).pipe(
        Effect.map((bad) => {
          assert.notStrictEqual(bad.exitCode, 0);
          assert.include(
            bad.stdout + bad.stderr,
            `${ref1} is the whole address of an answer`,
          );
          assert.include(bad.stdout + bad.stderr, `leave out ${JSON.stringify(extra)}`);
        }),
      ),
    { concurrency: "unbounded" },
  );

  // 3. Progress allows inline HTML formatting, rejects widgets & multiline, starts work atomically without activating draft.
  const p2 = yield* initTestPage(dir, "progress-atomic");
  const idx2 = pathService.join(p2, "index.html");
  const orig2 = yield* fs.readFileString(idx2);
  const active2 = yield* activeRev(p2);
  const c2 = yield* say(p2, "user", "Answer this");
  const ref2 = yield* refFor(p2, c2.id);

  const badProgCode = yield* refusedCode(ref2, {
    text: 'Checking.\n\n<lf-options id="check"><lf-option id="check-now">Now</lf-option></lf-options>',
    ephemeral: true,
  });
  assert.strictEqual(badProgCode, "ephemeral-content");
  const multiErr = yield* thread
    .postAnswer(ref2, { text: "Checking\nthe store.", ephemeral: true })
    .pipe(Effect.flip);
  assert.include(multiErr.message, "/text");

  yield* fs.writeFileString(idx2, "<lf-unknown>Unfinished draft</lf-unknown>");
  const formatted = yield* thread.postAnswer(ref2, {
    text: "Checking <em>this</em> now.\n",
    ephemeral: true,
  });
  assert.strictEqual(formatted["ephemeral"], true);
  assert.isNotNull(loggedFragment(formatted));
  assert.strictEqual(yield* activeRev(p2), active2);
  assert.strictEqual((formatted["start"] as { item: string }).item, c2.id);
  assert.strictEqual(
    new TaskReading(yield* readEvents(p2)).starts.get(c2.id)?.id,
    formatted.id,
  );

  // Proactive ephemeral by message id writes no start and leaves original start intact.
  const proactive = yield* thread.postReply(
    p2,
    { parent: c2.id },
    { text: "Proactive", ephemeral: true },
  );
  assert.notProperty(proactive, "start");
  assert.strictEqual(
    new TaskReading(yield* readEvents(p2)).starts.get(c2.id)?.id,
    formatted.id,
  );

  yield* fs.writeFileString(idx2, `${orig2}<!-- pending edit -->`);
  yield* thread.postAnswer(ref2, { text: "Verifying the store.", ephemeral: true });
  assert.strictEqual(yield* activeRev(p2), active2);
  const durable = yield* postDone(ref2, "The durable answer.");
  assert.notStrictEqual(yield* activeRev(p2), active2);
  assert.strictEqual(durable["responds"], c2.id);
  assert.isFalse(
    (yield* presence.readWork(p2, yield* readEvents(p2))).work.answerByInput.has(c2.id),
  );
});

const testRollback = (invalid: "source" | "html" | "resolve") =>
  Effect.fnUntraced(function* ({ dir }: AgentsEnvCtx) {
    const fs = yield* FileSystem.FileSystem;
    const pathService = yield* Path.Path;
    const thread = yield* Thread;
    const page = yield* initTestPage(dir, "page");
    const idx = pathService.join(page, "index.html");
    const comment = yield* say(page, "user", "Which option?");
    const ref = yield* refFor(page, comment.id);
    const source = yield* fs.readFileString(idx);
    const revBefore = yield* activeRev(page);
    yield* fs.writeFileString(
      idx,
      invalid === "source"
        ? "<lf-unknown>Invalid</lf-unknown>"
        : `${source}<!-- edited -->`,
    );
    const eventsBefore = yield* readEvents(page);

    yield* refusedAnswer(ref, {
      text:
        invalid === "html"
          ? 'Invalid\n\n<lf-unknown id="bad"></lf-unknown>'
          : invalid === "resolve"
            ? `Choose?\n\n${QUESTION_WIDGET}`
            : "Invalid",
      resolve: invalid === "resolve",
      done: true,
    });
    assert.deepStrictEqual(yield* readEvents(page), eventsBefore);
    assert.strictEqual(yield* activeRev(page), revBefore);

    yield* fs.writeFileString(idx, source);
    const answer = yield* thread.postAnswer(ref, {
      text: `Corrected?\n\n${QUESTION_WIDGET}`,
      question: true,
    });
    assert.include(String(answer["text"]), QUESTION_WIDGET);
  });

const testTaskRefsAndAtomicResolve = Effect.fnUntraced(function* ({
  dir,
  env,
}: AgentsEnvCtx) {
  const delivery = yield* Delivery;
  const presence = yield* Presence;

  // 1. Task ref names `task status` while pick is owed, stops naming it after newer pick.
  const pickPage = yield* initTestPage(dir, "pick-ref", {
    html: DEFAULT_PAGE_HTML.replace(PLAN_GROUP, '<lf-options id="plan-choice">'),
  });
  const firstPick = yield* act(pickPage, "plan-choice", "choose", {
    value: ["flag-first"],
  });
  const firstRef = yield* refFor(pickPage, firstPick.id);
  const held1 = String(
    (yield* refusedAnswer(firstRef, { text: "Flag.", done: true })).findings![0]!
      .values["held"],
  );
  assert.include(held1, `\`leaf task status ${pickPage} ${firstPick.id} done\``);
  yield* act(pickPage, "plan-choice", "choose", { value: ["backfill-first"] });
  const held2 = String(
    (yield* refusedAnswer(firstRef, { text: "Flag.", done: true })).findings![0]!
      .values["held"],
  );
  assert.notInclude(held2, "leaf task status");

  // 2. Markup question cannot be discharged by reply or reply failure.
  const multiPage = yield* initTestPage(dir, "multi", {
    html: DEFAULT_PAGE_HTML.replace(
      PLAN_GROUP,
      '<lf-options id="plan-choice" multiple>',
    ),
  });
  const action = yield* act(multiPage, "plan-choice", "answer", {});
  const actRef = yield* refFor(multiPage, action.id);
  for (const ephemeral of [false, true] as const) {
    const before = yield* readEvents(multiPage);
    const code = yield* refusedCode(actRef, {
      text: "Not a revision.",
      ephemeral,
      done: !ephemeral,
    });
    assert.strictEqual(code, "unknown-comment");
    assert.deepStrictEqual(yield* readEvents(multiPage), before);
  }
  const running = yield* cliOk(
    ["task", "status", multiPage, action.id, "running", "--text", "Recording plan."],
    env,
  );
  assert.strictEqual(running["item"], action.id);
  yield* withPageTransaction(multiPage, {}, (txn) =>
    delivery.recordPickup(txn, [action], { phase: "failed", failure: "turn_failed" }),
  );
  const multiEvents = yield* readEvents(multiPage);
  const multiReading = yield* presence.readWork(multiPage, multiEvents);
  const [wf] = (yield* pageState(multiPage)).workflows;
  const [update] = (yield* readServedView(multiPage)).tasks.filter(
    (t) => t.source.kind === "update",
  );
  assert.deepStrictEqual(
    [wf!["task"], update!.next_actor, wf!["state"], wf!["reason"]],
    [update!.id, "user", "waiting", "handed_back"],
  );
  assert.deepStrictEqual(multiReading.work.answers, []);
  assert.isFalse(multiEvents.some((e) => e.kind === "reply"));

  // 3. `thread reply --resolve` atomic + idempotent + refuses open work.
  const resPage = yield* initTestPage(dir, "resolve");
  const c1 = yield* say(resPage, "user", "Fix typo.");
  const doneCmd = [
    "thread",
    "reply",
    yield* refFor(resPage, c1.id),
    "--done",
    "--resolve",
    "--text",
    "Fixed.",
  ];
  assert.notProperty(yield* cliOk(doneCmd, env), "findings");
  const afterDone = yield* readEvents(resPage);
  assert.deepStrictEqual(
    afterDone.slice(-2).map((e) => e.kind),
    ["reply", "resolve"],
  );
  assert.strictEqual(afterDone.at(-1)!["thread"], c1.id);
  const resThread = (yield* pageState(resPage, { includeFinished: true })).threads.find(
    (t) => t.id === c1.id,
  );
  assert.strictEqual(resThread?.resolved, "agent");
  yield* cliOk(doneCmd, env);
  assert.deepStrictEqual(yield* readEvents(resPage), afterDone);

  const c2 = yield* say(resPage, "user", "Thanks!");
  yield* cliOk(
    [
      "thread",
      "reply",
      yield* refFor(resPage, c2.id),
      "--done",
      "--no-reply",
      "--resolve",
    ],
    env,
  );
  const afterQuiet = yield* readEvents(resPage);
  assert.deepStrictEqual(
    [
      afterQuiet.at(-2)!.kind,
      afterQuiet.at(-2)!["no_reply"],
      afterQuiet.at(-1)!.kind,
      afterQuiet.at(-1)!["thread"],
    ],
    ["reply", true, "resolve", c2.id],
  );

  const c3 = yield* say(resPage, "agent", "Watching.", { title: "Status" });
  yield* cliOk(
    ["thread", "reply", resPage, c3.id, "--resolve", "--text", "All clear."],
    env,
  );
  assert.deepStrictEqual(
    (yield* readEvents(resPage)).slice(-2).map((e) => e.kind),
    ["reply", "resolve"],
  );

  const c4 = yield* say(resPage, "user", "Which store?");
  const ref4 = yield* refFor(resPage, c4.id);
  const beforeRefusals = yield* readEvents(resPage);
  yield* Effect.forEach(
    [
      [ref4, "--question", "--resolve", "--text", "A or B?"],
      [ref4, "--task", "Investigate", "--resolve", "--text", "On it."],
      [ref4, "--ephemeral", "--resolve", "--text", "Checking."],
      [ref4, "--resolve", "--text", "Missing declaration."],
      [ref4, "--done", "--resolve", "--text", `Pick:\n\n${QUESTION_WIDGET}`],
    ],
    (badArgs) =>
      cli(["thread", "reply", ...badArgs], env).pipe(
        Effect.map((r) => assert.notStrictEqual(r.exitCode, 0, badArgs.join(" "))),
      ),
    { concurrency: "unbounded" },
  );
  assert.deepStrictEqual(yield* readEvents(resPage), beforeRefusals);
});

describe("agents/responses contracts", () => {
  it.live(
    "fences replies to exact current question and stamps deterministic fallback titles",
    () => withAgentsEnv("leaf-resp-fence-", {}, testFencingAndTitles),
  );
  it.live(
    "unifies --question across widgets vs prose and names owed refs only for current page holder",
    () => withAgentsEnv("leaf-resp-q-", { session: "s1" }, testQuestionAndOwedRef),
  );
  it.live.each([null, "progress", "failure-markup"] as const)(
    "first successful reply on a revision notes page check advice once (earlier=%s)",
    (earlier) => withAgentsEnv("leaf-resp-adv-", {}, testRevisionAdvice(earlier)),
  );
  it.live(
    "preserves page identity on retries, names open task on --done after --task, and exercises full author API",
    () => withAgentsEnv("leaf-resp-api-", {}, testRetriesTasksAndAuthorApi),
  );
  it.live(
    "refuses stale/replaced/foreign inputs, survives coordinator end and same-owner restart, and stays refused after successor ends",
    () => withAgentsEnv("leaf-resp-own-", {}, testOwnershipAndDelegation),
  );
  it.live(
    "records failure without reopening, enforces progress formatting/atomicity, and rejects extra address alongside ref",
    () => withAgentsEnv("leaf-resp-fail-", {}, testFailureProgressAndExtraAddress),
  );
  it.live.each(["source", "html", "resolve"] as const)(
    "rolls back explicit postAnswer refusal before commit (%s)",
    (invalid) => withAgentsEnv("leaf-resp-rb-", {}, testRollback(invalid)),
  );
  it.live(
    "handles task-ref refusals across newer picks, markup question discharge refusal, and atomic --resolve",
    () => withAgentsEnv("leaf-resp-res-", {}, testTaskRefsAndAtomicResolve),
  );
});
