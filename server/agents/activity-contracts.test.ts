/** What a page says its agent is doing, from its log, its claim and the harness's own record. */
import { assert, describe, it } from "@effect/vitest";
import { Clock, DateTime, Duration, Effect, Equal } from "effect";
import { TestClock } from "effect/testing";
import { waitsOnStep } from "../../browser/runtime/shared/work-status";
import { runMainCli } from "../commands/cli-test-helpers";
import { cmdPageState, type WholePageState } from "../commands/page-state";
import { type CanonicalActivity, workLists } from "../records/activity";
import { UNNAMED_AGENT, readEvents } from "../records/events";
import { STRANDED } from "../records/work-status";
import { answerRef } from "../records/tasks";
import { withPageTransaction } from "../records/transaction";
import { makeLivePageSource } from "../serving/page-source";
import { ServingRuntime } from "../serving/runtime";
import { StateHome } from "../storage/state-home";
import { queuedAgentLines } from "./agent-queue";
import { writeJsonFile } from "../platform/fs-test-helpers";
import { appendComment, appendEvent, appendUserReply } from "../records/test-helpers";
import { Claims } from "./claims";
import {
  type TestWorkspace,
  claimSession,
  expectFields,
  fakeServing,
  DEAD_PID,
  holdLease,
  hook,
  hookContext,
  initPage,
  startItem,
  withAgentEnv,
} from "./test-helpers";
import { Delivery, inlineDelivery } from "./delivery";
import { Harnesses } from "./harnesses/index";
import { HARNESS_CACHE_TTL } from "./harnesses/types";
import { Presence } from "./presence";
import { Sessions } from "./sessions";
import { Wake } from "./wake";
import { cmdWait } from "./watch";

const declareWork = Effect.fnUntraced(function* (
  pageDir: string,
  text: string,
  options?: {
    readonly session?: string;
    readonly agent?: string | null;
    readonly ts?: string;
  },
) {
  const session = options?.session ?? "s1";
  const agent = options?.agent === undefined ? "Claude" : options.agent;
  const voice = agent !== null ? { agent, session } : undefined;
  const turn = yield* Sessions.use((s) => s.actingTurn(session));
  return yield* withPageTransaction(
    pageDir,
    options?.ts !== undefined ? { now: Effect.succeed(options.ts) } : {},
    (txn) =>
      txn
        .appendAdmitted({
          kind: "task",
          author: "agent",
          ...(voice ?? { session }),
          ...(turn !== null ? { turn } : {}),
          subject: { kind: "page" },
          title: text,
          state: "running",
          detail: text,
        })
        .pipe(Effect.map(({ record }) => record)),
  );
});

const endAllOwnTasks = (pageDir: string) =>
  withPageTransaction(pageDir, {}, (txn) =>
    Effect.gen(function* () {
      const { work } = yield* Presence.use((p) => p.readWork(pageDir, txn.events));
      for (const task of work.durable.log.openOwnTasks) {
        yield* txn.appendAdmitted({
          kind: "task_status",
          author: "agent",
          item: task.id,
          state: "done",
        });
      }
    }),
  );

const activityAt = (pageDir: string, plusMinutes = 0) =>
  Effect.gen(function* () {
    const now = DateTime.addDuration(
      yield* DateTime.now,
      Duration.minutes(plusMinutes),
    );
    const events = yield* readEvents(pageDir);
    return (yield* Presence.use((p) =>
      p.readWork(pageDir, events, { nowIso: DateTime.formatIso(now) }),
    )).work;
  });

const actOf = (pageDir: string, plusMinutes = 0) =>
  activityAt(pageDir, plusMinutes).pipe(Effect.map((ws) => ws.activity));

const overdueCount = (a: CanonicalActivity): number =>
  a.answers.filter(
    (i) => i.state === "stalled" && i.reason !== null && STRANDED.has(i.reason),
  ).length;

const expireRegistry = TestClock.adjust(
  Duration.sum(HARNESS_CACHE_TTL, Duration.millis(10)),
);

const testPresenceAndPublication = Effect.fnUntraced(function* ({
  dir,
  fs,
  path,
}: TestWorkspace) {
  const sessions = yield* Sessions;
  const presence = yield* Presence;
  const home = yield* StateHome;
  const cfgDir = path.join(dir, "claude-cfg");

  // 1. Inside a turn between waits (hooks ran) -> `here`; once turn closes -> `away`.
  const p1 = yield* initPage(path.join(dir, "p1"));
  yield* claimSession(p1, { id: "s1" });
  yield* sessions.recordHookSeen("s1");
  yield* sessions.openTurn("s1");
  assert.isFalse((yield* presence.presence(p1, [])).listening);
  assert.strictEqual((yield* actOf(p1)).presence, "here");
  yield* sessions.closeTurn("s1");
  assert.strictEqual((yield* actOf(p1)).presence, "away");

  // 2. Next-input-wakes: job owner reads `here`; live socket obeys user/project crossSessionInbound.
  const p2 = yield* initPage(path.join(dir, "p2"));
  const jobDir = path.join(dir, "job");
  yield* writeJsonFile(path.join(jobDir, "state.json"), { sessionId: "s-job" });
  yield* claimSession(p2, {
    id: "s-job",
    job: jobDir,
    turnClosed: yield* DateTime.now,
  });
  assert.strictEqual((yield* actOf(p2)).presence, "here");

  const project = path.join(dir, "project");
  yield* fs.makeDirectory(path.join(project, ".git"), { recursive: true });
  yield* fs.makeDirectory(path.join(project, "src"), { recursive: true });
  const sessionsDir = path.join(cfgDir, "sessions");
  yield* writeJsonFile(path.join(sessionsDir, `${process.pid}.json`), {
    pid: process.pid,
    sessionId: "s-job",
    cwd: path.join(project, "src"),
    messagingSocketPath: path.join(dir, "peer.sock"),
  });
  yield* writeJsonFile(path.join(sessionsDir, `${process.pid}.k.key`), {
    peerToken: "t",
  });
  yield* expireRegistry;
  assert.strictEqual((yield* actOf(p2)).presence, "here");

  const userCfg = path.join(cfgDir, "settings.json");
  const projCfg = path.join(project, ".claude", "settings.local.json");
  for (const [userVal, projVal, expected] of [
    [{ crossSessionInbound: "accept" }, undefined, "here"],
    [undefined, { crossSessionInbound: "hold" }, "away"],
    [{}, { crossSessionInbound: "accept" }, "here"],
    [{ crossSessionInbound: "hold" }, undefined, "away"],
  ] as const) {
    if (userVal !== undefined) yield* writeJsonFile(userCfg, userVal);
    if (projVal !== undefined) yield* writeJsonFile(projCfg, projVal);
    yield* expireRegistry;
    assert.strictEqual((yield* actOf(p2)).presence, expected);
  }

  // 3. Live vs dead pid, and process-free publication drops claimant facts while keeping log facts.
  const p3 = yield* initPage(path.join(dir, "p3"));
  yield* claimSession(p3, { id: "s-pub" });
  const comment = yield* appendComment(p3, "Keep this input");
  assert.isTrue((yield* presence.presence(p3, [comment])).session_alive);

  const lease = yield* holdLease(home.sessionLeasePath("s-pub", "wait"));
  const live = yield* presence.presence(p3, [comment]);
  expectFields(live, { listening: true, claim_session: "s-pub" });
  const pub = yield* presence.presence(p3, [comment], { process: false });
  expectFields(pub, {
    cursor: live.cursor,
    user_unacknowledged: 1,
    agent: UNNAMED_AGENT,
    listening: false,
    turn_takes_input: false,
    handoff: {},
    session_alive: null,
    live_turn: null,
    claim_session: null,
    session_name: null,
    turn: null,
    turn_closed: null,
    turn_opened: null,
    session_cwd: null,
  });
  yield* lease.release;

  yield* claimSession(p3, { id: "s-dead", pid: DEAD_PID });
  assert.isFalse((yield* presence.presence(p3, [comment])).session_alive);
});

const testClaudeCodeRegistryAndCoordinator = Effect.fnUntraced(function* ({
  dir,
  path,
}: TestWorkspace) {
  const harnesses = yield* Harnesses;
  const sessions = yield* Sessions;
  const home = yield* StateHome;
  const sessionsDir = path.join(dir, "claude-cfg", "sessions");
  const setReg = (
    sid: string,
    status: string,
    o?: { readonly pid?: number; readonly ago?: number },
  ) =>
    expireRegistry.pipe(
      Effect.andThen(Clock.currentTimeMillis),
      Effect.flatMap((ms) => {
        const pid = o?.pid ?? process.pid;
        return writeJsonFile(path.join(sessionsDir, `${pid}.json`), {
          sessionId: sid,
          pid,
          status,
          statusUpdatedAt: ms - (o?.ago ?? 0) * 1000,
        });
      }),
    );

  // 1. Claude Code registry statuses: busy, dead-pid waiting, waiting (+ >15m dialog grace), shell/idle, renewal, compacting.
  const p1 = yield* initPage(path.join(dir, "live"));
  yield* claimSession(p1, { id: "s1" });
  const c1 = yield* appendComment(p1, "Tighten the lede.");
  const ctx1 = hookContext(yield* hook("claude-code", "UserPromptSubmit", "s1"));
  assert.isNull(inlineDelivery(ctx1)![0]["acknowledge"]);

  yield* setReg("s1", "busy");
  yield* setReg("s1", "waiting", { pid: DEAD_PID });
  assert.strictEqual((yield* actOf(p1)).state, "running");
  expectFields((yield* actOf(p1, 16)).answers[0]!, {
    state: "stalled",
    reason: "quiet",
  });

  yield* setReg("s1", "waiting");
  // The dialog is the session's, and leaves the page with a comment nobody has started.
  const w1 = yield* actOf(p1);
  expectFields(w1, { state: "running", reason: null });
  assert.strictEqual(w1.step?.kind, "awaiting_user");
  expectFields(w1.answers[0]!, { state: "waiting", reason: "awaiting_user" });
  // A dialog open past the working grace still holds the turn.
  assert.strictEqual((yield* actOf(p1, 30)).step?.kind, "awaiting_user");

  for (const idle of ["shell", "idle"] as const) {
    yield* setReg("s1", idle);
    assert.notStrictEqual((yield* sessions.readLifecycle("s1"))?.turn.kind, "closed");
    expectFields((yield* actOf(p1)).answers[0]!, {
      state: "stalled",
      reason: "stopped",
    });
  }

  yield* setReg("s1", "busy");
  yield* hook("claude-code", "UserPromptSubmit", "s1");
  const ren = yield* actOf(p1);
  assert.strictEqual(ren.state, "running");
  expectFields(ren.answers[0]!, { state: "waiting", delivered: true });

  yield* setReg("s1", "idle", { ago: 5 });
  yield* startItem(p1, c1.id, "Cutting the lede", "s1", "Claude");
  assert.strictEqual((yield* actOf(p1)).counts.running, 1);

  yield* setReg("s1", "waiting");
  expectFields((yield* actOf(p1)).answers[0]!, {
    state: "running",
    reason: "awaiting_user",
  });
  yield* setReg("s1", "idle");
  // A session at rest in an open turn says nothing of an interrupt by itself.
  assert.strictEqual((yield* actOf(p1)).state, "running");
  yield* setReg("s1", "busy");
  yield* hook("claude-code", "Interrupt", "s1");
  // What the interrupted turn started goes on while a subagent of the session's works, and
  // stops with it, whatever command still runs in the background.
  const on = yield* actOf(p1);
  expectFields(on, { state: "running", reason: null });
  assert.strictEqual(on.step?.kind, "background");
  expectFields(on.answers[0]!, { state: "running", reason: null });
  yield* setReg("s1", "shell");
  const e1 = yield* actOf(p1);
  expectFields(e1, {
    presence: "away",
    state: "stalled",
    reason: "stopped",
    intervention: "nudge",
  });
  expectFields(e1.answers[0]!, { state: "stalled", reason: "stopped" });

  yield* setReg("s1", "compacting");
  assert.isNull(
    yield* harnesses.liveTurn({ name: "claude-code", session: "s1", agent: "Claude" }),
  );

  // A subagent works past the interruption and on through a later prompt, and through the
  // dialogs of its turn. What the interrupted turn started stops once the session rests.
  {
    const page = yield* initPage(path.join(dir, "outlived"));
    yield* claimSession(page, { id: "s-out" });
    const at = (event: string, prompt: string) =>
      TestClock.adjust("1 second").pipe(
        Effect.andThen(hook("claude-code", event, "s-out", { prompt_id: prompt })),
      );
    const status = (is: string) =>
      TestClock.adjust("1 second").pipe(Effect.andThen(setReg("s-out", is)));
    const state = actOf(page).pipe(Effect.map((a) => a.own_tasks[0]!.state));
    yield* status("busy");
    yield* at("UserPromptSubmit", "t1");
    yield* declareWork(page, "Checking results", { session: "s-out" });
    yield* at("Interrupt", "t1");
    yield* at("UserPromptSubmit", "t2");
    assert.strictEqual(yield* state, "running");
    yield* status("waiting");
    yield* status("busy");
    assert.strictEqual(yield* state, "running");
    yield* at("Stop", "t2");
    yield* at("UserPromptSubmit", "t3");
    assert.strictEqual(yield* state, "running");
    yield* at("Stop", "t3");
    yield* status("idle");
    assert.strictEqual(yield* state, "stalled");
    yield* status("busy");
    yield* at("UserPromptSubmit", "t4");
    assert.strictEqual(yield* state, "stalled");

    // Claude Code is busy again a moment before the next prompt's hook runs.
    yield* declareWork(page, "Checking results", { session: "s-out" });
    yield* at("Interrupt", "t4");
    yield* status("idle");
    yield* status("busy");
    const { own_tasks } = yield* actOf(page);
    assert.deepStrictEqual(
      own_tasks.map((task) => task.state),
      ["stalled", "stalled"],
    );
  }

  // A prompt queued behind a cut turn makes the session busy again before the turn's hook
  // is read, which is no subagent working on.
  for (const [event, cut] of [
    ["Interrupt", {}],
    ["Stop", { turn_cut: true }],
  ] as const) {
    const sid = `s-queued-${event}`;
    const page = yield* initPage(path.join(dir, sid));
    yield* claimSession(page, { id: sid });
    yield* setReg(sid, "busy");
    yield* TestClock.adjust("1 second");
    yield* hook("claude-code", "UserPromptSubmit", sid, { prompt_id: "t1" });
    yield* declareWork(page, "Checking results", { session: sid });
    yield* TestClock.adjust("1 second");
    const ended_at = (yield* DateTime.now).epochMilliseconds / 1000;
    yield* TestClock.adjust("20 millis");
    yield* setReg(sid, "busy");
    yield* TestClock.adjust("300 millis");
    yield* hook("claude-code", event, sid, { prompt_id: "t1", ended_at, ...cut });
    yield* hook("claude-code", "UserPromptSubmit", sid, { prompt_id: "t2" });
    assert.strictEqual((yield* actOf(page)).own_tasks[0]!.state, "stalled", event);
  }

  // A session still listening after a failed request goes on with nothing until the user
  // says so, whether or not the agent had started what it took in. One whose turn the agent
  // ended is reminded of what it left.
  for (const starts of [false, true]) {
    const sid = `s-failed-${starts}`;
    const page = yield* initPage(path.join(dir, sid));
    yield* claimSession(page, { id: sid });
    const asked = yield* appendComment(page, "Tighten the lede.");
    const lease = yield* holdLease(home.sessionLeasePath(sid, "wait"));
    for (const [payload, state] of [
      [{ turn_cut: true }, "stalled"],
      [{}, starts ? "running" : "waiting"],
    ] as const) {
      yield* hook("claude-code", "UserPromptSubmit", sid);
      if (starts) yield* startItem(page, asked.id, "Cutting the lede", sid, "Claude");
      yield* hook("claude-code", "Stop", sid, payload);
      expectFields(yield* actOf(page), {
        presence: "here",
        state,
        reason: state === "stalled" ? "stopped" : null,
      });
    }
    yield* lease.release;
  }

  // At a usage limit the page says what Claude Code says of it, and goes on saying it once
  // Claude Code has dropped a prompt: that one's turn no hook closes.
  const limited = "s-limited";
  const limitPage = yield* initPage(path.join(dir, limited));
  yield* claimSession(limitPage, { id: limited });
  const transcript = path.join(dir, `${limited}.jsonl`);
  const limitLease = yield* holdLease(home.sessionLeasePath(limited, "wait"));
  const prompt = { transcript_path: transcript };
  yield* appendComment(limitPage, "Tighten the lede.");
  yield* hook("claude-code", "UserPromptSubmit", limited, prompt);
  const limit = {
    type: "assistant",
    timestamp: DateTime.formatIso(yield* DateTime.now),
    isApiErrorMessage: true,
    error: "rate_limit",
    message: {
      model: "<synthetic>",
      content: [{ type: "text", text: "You've hit your limit · resets 2pm" }],
    },
  };
  yield* writeJsonFile(transcript, limit);
  yield* hook("claude-code", "Stop", limited, { turn_cut: true });
  const stopped = {
    presence: "here",
    state: "stalled",
    reason: "stopped",
    failure: "You've hit your limit · resets 2pm",
  } as const;
  expectFields(yield* actOf(limitPage), stopped);
  yield* appendComment(limitPage, "And the headline.");
  yield* hook("claude-code", "UserPromptSubmit", limited, prompt);
  yield* setReg(limited, "idle");
  expectFields(yield* actOf(limitPage), stopped);
  // The user's interrupt of a later turn isn't put down to the limit.
  yield* setReg(limited, "busy");
  yield* TestClock.adjust("1 minute");
  yield* hook("claude-code", "UserPromptSubmit", limited, prompt);
  yield* hook("claude-code", "Interrupt", limited);
  yield* setReg(limited, "idle");
  expectFields(yield* actOf(limitPage), { ...stopped, failure: null });
  yield* limitLease.release;

  // A dialog names its call, even a subagent's once the turn that started it has ended. A
  // refusal stands on what its turn left, until that is answered or withdrawn.
  {
    const sid = "s-held";
    const page = yield* initPage(path.join(dir, sid));
    yield* claimSession(page, { id: sid });
    const [push, sum] = [
      yield* appendComment(page, "Push it."),
      yield* appendComment(page, "What is the sum?"),
    ];
    yield* hook("claude-code", "UserPromptSubmit", sid, { prompt_id: "t1" });
    const call = { tool: "Bash", purpose: "Push the branch" };
    const payload = {
      prompt_id: "t1",
      tool_name: "Bash",
      tool_input: { command: "git push", description: call.purpose },
    };
    yield* hook("claude-code", "PermissionRequest", sid, payload);
    yield* setReg(sid, "waiting", { ago: 5 });
    yield* hook("claude-code", "Stop", sid, { prompt_id: "t1" });
    assert.deepStrictEqual((yield* actOf(page)).step?.call, call);

    // The next dialog, a question of its own, is none of that call's. Of two calls that
    // ask at once, nothing says which the dialog shows.
    yield* setReg(sid, "waiting", { ago: -1 });
    assert.isUndefined((yield* actOf(page)).step?.call);
    yield* setReg(sid, "waiting", { ago: 5 });
    yield* hook("claude-code", "PermissionRequest", sid, payload);
    const unnamed = (yield* actOf(page)).step;
    assert.strictEqual(unnamed?.kind, "awaiting_user");
    assert.isUndefined(unnamed?.call);

    yield* hook("claude-code", "PermissionDenied", sid, payload);
    yield* setReg(sid, "idle");
    const reading = actOf(page).pipe(
      Effect.map((act) => [
        act.refused,
        act.answers.filter((item) => item.reason === "refused").map((i) => i.input),
      ]),
    );
    assert.deepStrictEqual(yield* reading, [call, [push.id, sum.id]]);
    const answered = { parent: sum.id, responds: sum.id, text: "Four." };
    yield* appendEvent(page, { kind: "reply", author: "agent", ...answered });
    assert.deepStrictEqual(yield* reading, [call, [push.id]]);
    // What another tool calls a description can be what it sends.
    const filing = { ...payload, tool_name: "mcp__tracker__create" };
    yield* hook("claude-code", "PermissionDenied", sid, filing);
    assert.deepStrictEqual(yield* reading, [{ tool: filing.tool_name }, [push.id]]);
    // The user withdraws it.
    yield* appendEvent(page, { kind: "undo", author: "user", undoes: push.id });
    assert.deepStrictEqual(yield* reading, [null, []]);
  }

  // 2. Coordinator background subagents keep the session working, then shell/idle/prompt.
  const p2 = yield* initPage(path.join(dir, "coord"));
  const sid2 = "s-coord";
  yield* claimSession(p2, { id: sid2 });
  const c2 = yield* appendComment(p2, "Compare the layouts.");
  yield* hook("claude-code", "UserPromptSubmit", sid2);
  yield* withPageTransaction(p2, {}, (t) =>
    Delivery.use((d) => d.recordAck(t, c2.seq)),
  );
  const followUp = yield* appendUserReply(p2, c2.id, "Keep the wide one in.");
  yield* hook("claude-code", "UserPromptSubmit", sid2);
  yield* withPageTransaction(p2, {}, (t) =>
    Delivery.use((d) => d.recordAck(t, followUp.seq)),
  );
  yield* setReg(sid2, "busy");
  yield* startItem(p2, c2.id, "Workers are comparing layouts", sid2, "Claude");
  yield* hook("claude-code", "Stop", sid2, { stop_hook_active: false });
  assert.strictEqual((yield* sessions.readLifecycle(sid2))?.turn.kind, "closed");

  for (const mins of [0, 10]) {
    const ws = yield* activityAt(p2, mins);
    expectFields(ws.activity, {
      state: "running",
      reason: null,
      detail: "Workers are comparing layouts",
    });
    assert.strictEqual(ws.activity.step?.kind, "background");
    assert.deepStrictEqual(
      Object.fromEntries(ws.workflows.map((w) => [w.id, [w.state, w.reason]])),
      { [c2.id]: ["running", null], [followUp.id]: ["waiting", null] },
    );
  }
  yield* setReg(sid2, "shell");
  expectFields(yield* actOf(p2, 10), {
    state: "running",
    detail: "Workers are comparing layouts",
    step: null,
  });

  yield* setReg(sid2, "busy");
  yield* hook("claude-code", "UserPromptSubmit", sid2);
  yield* hook("claude-code", "Stop", sid2, { stop_hook_active: false });
  yield* setReg(sid2, "idle");
  expectFields(yield* actOf(p2, 10), {
    presence: "away",
    state: "running",
    detail: "Workers are comparing layouts",
    step: null,
  });

  const pOut = yield* hook("claude-code", "UserPromptSubmit", sid2);
  assert.include(pOut, "user update with no answer");
  assert.include(pOut, followUp.id);
  yield* setReg(sid2, "busy");
  expectFields((yield* actOf(p2, 10)).answers[0]!, { state: "waiting", reason: null });

  // 3. A busy session's step says so past 20m, and never that its page's unstarted task
  //    is in hand.
  const p3 = yield* initPage(path.join(dir, "todos"));
  yield* claimSession(p3, { id: "s-todos" });
  yield* sessions.openTurn("s-todos");
  yield* setReg("s-todos", "busy");
  yield* appendEvent(p3, {
    kind: "task",
    author: "agent",
    agent: "Claude",
    session: "s-todos",
    subject: { kind: "page" },
    title: "Fit S",
  });
  const lease3 = yield* holdLease(home.sessionLeasePath("s-todos", "wait"));
  for (const mins of [0, 20]) {
    const a = yield* actOf(p3, mins);
    expectFields(a, { state: "waiting", detail: "" });
    assert.strictEqual(a.step?.kind, "working");
    assert.deepStrictEqual(
      a.own_tasks.map((t) => t.start),
      [null],
    );
  }
  yield* sessions.closeTurn("s-todos");
  yield* setReg("s-todos", "idle");
  expectFields(yield* actOf(p3), { presence: "here", state: "waiting", step: null });
  yield* lease3.release;

  // 4. Woken session dates `Working` from waking (not 46m-old closed turn).
  const p4 = yield* initPage(path.join(dir, "woken"));
  const now = yield* DateTime.now;
  yield* claimSession(p4, {
    id: "s-woken",
    turnOpened: DateTime.subtractDuration(now, Duration.minutes(50)),
    turnClosed: DateTime.subtractDuration(now, Duration.minutes(46)),
  });
  yield* setReg("s-woken", "busy", { ago: 2 });
  const wk = yield* actOf(p4);
  expectFields(wk, { state: "idle" });
  assert.strictEqual(wk.step?.kind, "working");
  assert.isBelow(
    DateTime.toEpochMillis(yield* DateTime.now) -
      DateTime.toEpochMillis(DateTime.makeUnsafe(wk.step!.since!)),
    60_000,
  );
});

const testCoordinationFlows = Effect.fnUntraced(function* ({
  dir,
  path,
}: TestWorkspace) {
  const sessions = yield* Sessions;
  const claims = yield* Claims;
  const delivery = yield* Delivery;
  const wake = yield* Wake;
  const home = yield* StateHome;
  const sessionsDir = path.join(dir, "claude-cfg", "sessions");

  // 1. Direct delivery stays interaction evidence; activity tracks turn & own work.
  const pD = yield* initPage(path.join(dir, "direct"));
  yield* fakeServing(pD, { serverId: "srv-d" });
  yield* claimSession(pD, { id: "s1" });
  yield* declareWork(pD, "an old task", { ts: "2020-01-01T00:00:00+00:00" });
  const cD = yield* appendComment(pD, "new input");
  const waited = yield* cmdWait(pD);
  assert.strictEqual(waited.exitCode, 0);
  yield* delivery.cmdDeliveryAck(String((waited.delivery as { id: string }).id));
  const aD = yield* actOf(pD);
  assert.strictEqual(aD.state, "running");
  expectFields(aD.answers[0]!, { state: "waiting", delivered: true });
  expectFields(((yield* cmdPageState(pD)) as WholePageState).activity, {
    presence: aD.presence,
    state: aD.state,
  });
  yield* endAllOwnTasks(pD);
  assert.strictEqual((yield* actOf(pD)).state, "running");

  yield* sessions.closeTurn("s1");
  const clD = yield* actOf(pD);
  assert.strictEqual(clD.presence, "away");
  expectFields(clD.answers[0]!, { state: "stalled", reason: "stopped" });
  const leaseD = yield* holdLease(home.sessionLeasePath("s1", "wait"));
  yield* appendEvent(pD, {
    kind: "reply",
    author: "agent",
    parent: cD.id,
    responds: cD.id,
    text: "answered",
  });
  expectFields(yield* actOf(pD), { presence: "here", state: "idle", answers: [] });
  yield* leaseD.release;

  // 2. Takeover ends dead predecessor's in-hand task while keeping live helper work.
  const pT = yield* initPage(path.join(dir, "takeover"));
  yield* claimSession(pT, { id: "s-prev" });
  yield* declareWork(pT, "Reading the parser", { session: "s-prev" });
  assert.strictEqual((yield* actOf(pT)).detail, "Reading the parser");
  yield* sessions.endSession("s-prev");
  assert.strictEqual((yield* actOf(pT)).presence, "gone");

  yield* TestClock.adjust(Duration.seconds(5));
  yield* claimSession(pT, { id: "s-next" });
  const taken = yield* actOf(pT);
  expectFields(taken, { state: "waiting", detail: "" });
  const [dueLeft] = taken.own_tasks.filter(
    (t) => (t.state === "waiting" || t.state === "stalled") && !waitsOnStep(t),
  );
  expectFields(dueLeft!, { state: "stalled", reason: "stopped" });

  yield* TestClock.adjust(Duration.seconds(5));
  yield* declareWork(pT, "Checking the figures", { session: "s-helper" });
  yield* claimSession(pT, { id: "s-next" });
  expectFields(yield* actOf(pT), { state: "running", detail: "Checking the figures" });
  expectFields(
    (yield* actOf(pT, 16)).own_tasks.find(
      (t) => t.prompt.text === "Checking the figures",
    )!,
    {
      state: "stalled",
      reason: "quiet",
    },
  );

  // 3. Silent Codex turn past working grace reads `stalled/quiet` dated to opened.
  const pS = yield* initPage(path.join(dir, "silent"));
  const openedAt = DateTime.subtractDuration(yield* DateTime.now, Duration.minutes(20));
  const cS = yield* appendEvent(
    pS,
    { kind: "comment", author: "user", revision: 1, text: "Rework this" },
    DateTime.formatIso(openedAt),
  );
  yield* claimSession(pS, {
    id: "c1",
    harness: "codex",
    agent: "Codex",
    turnOpened: openedAt,
  });
  const c1Turn = (yield* sessions.actingTurn("c1"))!;
  yield* withPageTransaction(pS, {}, (t) =>
    delivery.recordPickup(t, [cS], { session: "c1", turn: c1Turn }),
  );
  const leaseC1 = yield* holdLease(home.sessionLeasePath("c1", "wait"));
  const sAct = yield* actOf(pS);
  expectFields(sAct, { presence: "here", state: "stalled", reason: "quiet" });
  assert.isTrue(Equal.equals(DateTime.makeUnsafe(sAct.ts!), openedAt));
  yield* leaseC1.release;

  // 4. Away asks for a nudge immediately for unpicked input or a stopped turn,
  // while a listening session waits out PICKUP_GRACE.
  const pN = yield* initPage(path.join(dir, "nudge"));
  yield* claimSession(pN, { id: "s-nudge" });
  const endTurn = Effect.forEach([false, true], (rep) =>
    hook("claude-code", "Stop", "s-nudge", { stop_hook_active: rep }),
  );
  yield* endTurn;
  const idleN = yield* actOf(pN, 3);
  assert.strictEqual(idleN.presence, "away");
  assert.strictEqual(overdueCount(idleN), 0);

  const cN = yield* appendComment(pN, "Still there?");
  const fresh = yield* actOf(pN);
  const late = yield* actOf(pN, 3);
  expectFields(fresh, {
    presence: "away",
    state: "stalled",
    reason: "undelivered",
    intervention: "nudge",
  });
  assert.strictEqual(overdueCount(fresh), 1);
  expectFields(late, {
    presence: "away",
    state: "stalled",
    reason: "undelivered",
    intervention: "nudge",
  });
  assert.strictEqual(overdueCount(late), 1);
  const closedN = yield* sessions.readLifecycle("s-nudge");
  assert.isTrue(
    closedN?.turn.kind === "closed" &&
      Equal.equals(DateTime.makeUnsafe(fresh.ts!), closedN.turn.closedAt),
  );

  // While a watcher is listening (`presence: "here"`), a fresh unpicked update waits
  // out PICKUP_GRACE rather than stalling at t = 0.
  const leaseN = yield* holdLease(home.sessionLeasePath("s-nudge", "wait"));
  expectFields(yield* actOf(pN), {
    presence: "here",
    state: "waiting",
    reason: null,
    intervention: null,
  });
  assert.strictEqual(overdueCount(yield* actOf(pN)), 0);
  assert.strictEqual(overdueCount(yield* actOf(pN, 3)), 1);
  yield* leaseN.release;

  // While a watch's wake is still opening the next turn (`wakeOpening`), presence stays
  // `here` so commenting doesn't flash `Saved — ask in Claude` before the turn opens,
  // then falls back to `away`/`nudge` once the opening window expires.
  yield* wake.noteWoken("s-nudge");
  expectFields(yield* actOf(pN), {
    presence: "here",
    state: "waiting",
    reason: null,
    intervention: null,
  });
  yield* TestClock.adjust(Duration.seconds(10));
  expectFields(yield* actOf(pN), {
    presence: "away",
    state: "stalled",
    reason: "undelivered",
    intervention: "nudge",
  });

  // A hooked turn busy past WORKING_GRACE still delivers at its next step (`presence: "here"`).
  const pBusy = yield* initPage(path.join(dir, "long-busy"));
  const sidB = "s-long-busy";
  yield* claimSession(pBusy, { id: sidB });
  yield* sessions.recordHookSeen(sidB);
  yield* hook("claude-code", "UserPromptSubmit", sidB);
  yield* TestClock.adjust(Duration.minutes(16));
  yield* expireRegistry;
  yield* writeJsonFile(path.join(sessionsDir, `${process.pid}.json`), {
    sessionId: sidB,
    pid: process.pid,
    status: "busy",
    statusUpdatedAt: yield* Clock.currentTimeMillis,
  });
  yield* appendComment(pBusy, "Still working?");
  expectFields(yield* actOf(pBusy), {
    presence: "here",
    state: "waiting",
    reason: null,
    intervention: null,
  });

  yield* hook("claude-code", "UserPromptSubmit", "s-nudge");
  yield* withPageTransaction(pN, {}, (t) => delivery.recordAck(t, cN.seq));
  assert.strictEqual(overdueCount(yield* actOf(pN)), 0);
  assert.strictEqual(overdueCount(yield* actOf(pN, 16)), 0);
  yield* endTurn;
  const str = yield* actOf(pN);
  expectFields(str, {
    presence: "away",
    state: "stalled",
    reason: "stopped",
    intervention: "nudge",
  });
  const stopped = (yield* sessions.readLifecycle("s-nudge"))!;
  assert.isTrue(
    stopped.turn.kind === "closed" &&
      Equal.equals(DateTime.makeUnsafe(str.ts!), stopped.turn.closedAt),
  );
  assert.strictEqual(overdueCount(str), 1);

  // 5. Unclaimed page drops interaction claims from the same reading.
  const pU = yield* initPage(path.join(dir, "unclaimed"));
  yield* claimSession(pU, { id: "s-u" });
  const cU = yield* appendComment(pU, "new input");
  yield* startItem(pU, cU.id, "reading it", "s-u", "Claude");
  const fU = yield* appendUserReply(pU, cU.id, "one more detail");
  assert.deepStrictEqual(
    (yield* activityAt(pU)).workflows.map((w) => [w.input, w.state]),
    [
      [cU.id, "running"],
      [fU.id, "stalled"],
    ],
  );
  yield* claims.remove(pU);
  const u20 = yield* activityAt(pU, 20);
  expectFields(u20.activity, {
    presence: "gone",
    counts: { running: 0, waiting: 0, stalled: 0, undelivered: 1 },
  });
  assert.deepStrictEqual(
    Object.fromEntries(
      u20.workflows.map((w) => [w.input, [w.state, w.reason, w.delivered]]),
    ),
    {
      [cU.id]: ["stalled", "undelivered", false],
      [fU.id]: ["stalled", "undelivered", false],
    },
  );
  assert.isTrue(u20.workflows.every((w) => w.agent === null && w.detail === null));

  // 6. Unanswered finished wake reads away/nudge until picked up or prompt opens.
  const pM = yield* initPage(path.join(dir, "missed-wake"));
  const sidM = "s-miss";
  yield* claimSession(pM, { id: sidM });
  const leaseM = yield* holdLease(home.sessionLeasePath(sidM, "wait"));
  const setIdle = expireRegistry.pipe(
    Effect.andThen(Clock.currentTimeMillis),
    Effect.flatMap((ms) =>
      writeJsonFile(path.join(sessionsDir, `${process.pid}.json`), {
        sessionId: sidM,
        pid: process.pid,
        status: "idle",
        statusUpdatedAt: ms,
      }),
    ),
  );
  yield* setIdle;
  const cM = yield* appendComment(pM, "Shorten this");
  yield* TestClock.adjust(Duration.seconds(1));
  yield* wake.noteWoken(sidM);
  assert.strictEqual((yield* actOf(pM)).presence, "here");
  yield* setIdle;
  expectFields(yield* actOf(pM), {
    presence: "away",
    state: "stalled",
    reason: "undelivered",
    intervention: "nudge",
  });
  yield* appendEvent(pM, { kind: "error", author: "page", text: "a widget threw" });
  assert.strictEqual((yield* actOf(pM)).presence, "away");
  assert.strictEqual((yield* actOf(pM, 3)).intervention, "nudge");
  yield* withPageTransaction(pM, {}, (t) =>
    delivery.recordPickup(t, [cM], { phase: "opened" }),
  );
  assert.strictEqual((yield* actOf(pM)).presence, "here");
  yield* appendComment(pM, "And this");
  yield* TestClock.adjust(Duration.seconds(1));
  yield* wake.noteWoken(sidM);
  yield* setIdle;
  assert.strictEqual((yield* actOf(pM)).presence, "away");
  yield* TestClock.adjust(Duration.seconds(1));
  yield* sessions.promptTurn(sidM);
  assert.strictEqual((yield* actOf(pM)).presence, "here");
  yield* leaseM.release;
});

const testActivityMatrixAndEdgeCases = Effect.fnUntraced(function* ({
  dir,
  path,
}: TestWorkspace) {
  const sessions = yield* Sessions;
  const claims = yield* Claims;
  const delivery = yield* Delivery;
  const wake = yield* Wake;
  const home = yield* StateHome;

  // 1. Full claim/turn/silence activity matrix.
  const d = yield* initPage(path.join(dir, "matrix"));
  const c0 = yield* appendComment(d, "Comment 0.");
  const declare = Effect.fnUntraced(function* (
    state: "working" | "open",
    detail = "",
    o: {
      readonly agent?: string;
      readonly quietFor?: number;
      readonly turnEnded?: number;
      readonly pid?: number;
    } = {},
  ) {
    const now = yield* DateTime.now;
    const ts = DateTime.formatIso(
      DateTime.subtractDuration(now, Duration.seconds(o.quietFor ?? 0)),
    );
    yield* endAllOwnTasks(d);
    if (o.turnEnded === undefined) yield* sessions.openTurn("s");
    yield* claimSession(d, {
      id: "s",
      pid: o.pid ?? process.pid,
      agent: o.agent ?? "Claude",
      ...(o.turnEnded !== undefined
        ? { turnClosed: DateTime.subtractDuration(now, Duration.seconds(o.turnEnded)) }
        : {}),
    });
    yield* appendEvent(d, { kind: "handoff", author: "agent" }, ts);
    if (state === "working")
      yield* declareWork(d, detail, { session: "s", agent: o.agent ?? "Claude", ts });
    const ws = yield* activityAt(d);
    const agent = (yield* Presence.use((p) => p.presence(d, ws.durable.events))).agent;
    const mins = Math.round(
      (DateTime.toEpochMillis(now) -
        DateTime.toEpochMillis(DateTime.makeUnsafe(ws.activity.ts!))) /
        60_000,
    );
    return { agent, activity: ws.activity, mins };
  });

  let r = yield* declare("working", "revising the plan");
  assert.strictEqual(r.agent, "Claude");
  expectFields(r.activity, { state: "running", detail: "revising the plan" });
  assert.deepStrictEqual(r.activity.counts, {
    running: 0,
    waiting: 0,
    stalled: 0,
    undelivered: 1,
  });
  assert.deepStrictEqual(
    r.activity.answers.map((a) => [a.queued, a.handling]),
    [[false, false]],
  );

  r = yield* declare("working", "revising the plan", { quietFor: 300 });
  assert.deepStrictEqual([r.activity.state, r.mins], ["running", 5]);

  yield* withPageTransaction(d, {}, (t) =>
    delivery.recordPickup(t, [c0], { phase: "queued" }),
  );
  r = yield* declare("working", "revising the plan");
  assert.deepStrictEqual(
    r.activity.answers.map((a) => [a.queued, a.handling]),
    [[true, false]],
  );

  const sTurn = yield* sessions.actingTurn("s");
  yield* withPageTransaction(d, {}, (t) =>
    delivery.recordPickup(t, [c0], { phase: "opened", session: "s", turn: sTurn }),
  );
  r = yield* declare("working", "revising the plan");
  assert.deepStrictEqual(
    [r.activity.counts.undelivered, r.activity.answers[0]!.handling],
    [0, true],
  );
  expectFields((yield* declare("open")).activity, { state: "running", detail: "" });

  yield* appendEvent(d, {
    kind: "reply",
    author: "agent",
    parent: c0.id,
    responds: c0.id,
    text: "Handled.",
  });
  const leaseS = yield* holdLease(home.sessionLeasePath("s", "wait"));
  yield* declare("working", "revising the plan");
  yield* appendComment(d, "A later update.");
  for (const [qf, turnEnded, mins] of [
    [1200, undefined, 20],
    [360, 30, 6],
    [60, 30, 1],
  ] as const) {
    r = yield* declare("working", "revising the plan", {
      quietFor: qf,
      ...(turnEnded ? { turnEnded } : {}),
    });
    expectFields(r.activity, { presence: "here", state: "running", reason: null });
    assert.strictEqual(r.mins, mins);
  }
  r = yield* declare("open");
  expectFields(r.activity, { presence: "here", state: "waiting" });
  assert.strictEqual(r.activity.counts.undelivered, 1);
  yield* leaseS.release;

  expectFields((yield* declare("open")).activity, {
    presence: "away",
    state: "stalled",
    reason: "undelivered",
    intervention: "nudge",
  });
  expectFields(
    (yield* declare("working", "running the migration", {
      quietFor: 360,
      turnEnded: 300,
    })).activity,
    {
      presence: "away",
      state: "running",
      reason: null,
      intervention: null,
    },
  );

  const threeAgo = DateTime.formatIso(
    DateTime.subtractDuration(yield* DateTime.now, Duration.minutes(3)),
  );
  yield* appendEvent(
    d,
    { kind: "comment", author: "user", revision: 1, text: "Still there?" },
    threeAgo,
  );
  r = yield* declare("open", "", { quietFor: 360, turnEnded: 300 });
  expectFields(r.activity, {
    presence: "away",
    state: "stalled",
    reason: "undelivered",
    intervention: "nudge",
  });
  assert.deepStrictEqual([r.mins, overdueCount(r.activity)], [5, 2]);

  const pUn = yield* initPage(path.join(dir, "unclaimed"));
  yield* declareWork(pUn, "running the migration", { session: "s-other", agent: null });
  const uWs = yield* activityAt(pUn);
  assert.strictEqual(
    (yield* Presence.use((p) => p.presence(pUn, uWs.durable.events))).agent,
    "Agent",
  );
  expectFields(uWs.activity, { presence: "gone", detail: "" });

  r = yield* declare("working", "revising the plan", { agent: "Codex" });
  assert.deepStrictEqual([r.agent, r.activity.state], ["Codex", "running"]);

  // 2. Ended pickup keeps handoff invitation; undeclared page stops with nudge dated to turn_closed.
  const pEnd = yield* initPage(path.join(dir, "ended-pickup"));
  const cEnd = yield* appendComment(pEnd, "Comment 0.");
  yield* claimSession(pEnd, { id: "s-end" });
  const leaseEnd = yield* holdLease(home.sessionLeasePath("s-end", "wait"));
  yield* withPageTransaction(pEnd, {}, (t) =>
    delivery.recordPickup(t, [cEnd]).pipe(Effect.andThen(sessions.closeTurn("s-end"))),
  );
  yield* appendEvent(pEnd, { kind: "handoff", author: "agent" });
  const wsEnd = yield* activityAt(pEnd);
  expectFields(wsEnd.activity, { presence: "here", state: "waiting" });
  assert.strictEqual(wsEnd.activity.counts.undelivered, 0);
  const lists = workLists(
    wsEnd.workflows,
    [...wsEnd.durable.questions.all, ...wsEnd.tasks],
    wsEnd.durable.threads,
    wsEnd.durable.within,
  );
  assert.deepStrictEqual(
    lists.tasks.map((i) => i.kind),
    ["task"],
  );
  yield* leaseEnd.release;

  // 3. Newer page work replaces thread start in detail/detail_source while thread stays running.
  const pNew = yield* initPage(path.join(dir, "newer"));
  yield* claimSession(pNew, { id: "s-newer" });
  const cNew = yield* appendComment(pNew, "Why?");
  yield* withPageTransaction(pNew, {}, (t) => delivery.recordPickup(t, [cNew]));
  yield* startItem(pNew, cNew.id, "reading the traces", "s-newer", "Claude");
  assert.strictEqual((yield* actOf(pNew)).detail_source?.item, cNew.id);
  const pageStart = yield* declareWork(pNew, "drafting v2", { session: "s-newer" });
  const wsNew = yield* activityAt(pNew);
  expectFields(wsNew.activity, {
    state: "running",
    detail: "drafting v2",
    detail_source: { event_id: pageStart.id, item: pageStart.id },
  });
  assert.strictEqual(
    wsNew.workflows.find((w) => w.input === cNew.id)?.state,
    "running",
  );

  // 4. Claim closed before naming its first turn still surfaces owed answers via leftOwed.
  const pPre = yield* initPage(path.join(dir, "pre-turn"));
  yield* sessions.ensure("s-pre", { kind: "pid", pid: process.pid });
  yield* sessions.closeTurn("s-pre");
  const preLc = (yield* sessions.readLifecycle("s-pre"))!;
  yield* claims.publish(pPre, {
    page: pPre,
    ts: preLc.beganAt,
    id: "s-pre",
    generation: preLc.generation,
    acquisition: "acq-pre",
    harness: "claude-code",
    agent: "Claude",
    cwd: dir,
  });
  const cPre = yield* appendComment(pPre, "Before first turn");
  yield* withPageTransaction(pPre, {}, (t) =>
    delivery
      .recordPickup(t, [cPre], { session: "s-pre", turn: null })
      .pipe(Effect.andThen(delivery.recordAck(t, cPre.seq))),
  );
  const owedPre = yield* withPageTransaction(pPre, {}, (t) => wake.leftOwed(t));
  assert.deepStrictEqual(
    owedPre?.updates.map((u) => u.input),
    [cPre.id],
  );

  // 5. Deferred `later` own tasks read idle; due `waiting` own tasks read waiting.
  const pDef = yield* initPage(path.join(dir, "deferred"));
  yield* claimSession(pDef, { id: "s-def" });
  yield* appendEvent(pDef, {
    kind: "task",
    author: "agent",
    subject: { kind: "page" },
    title: "Revisit later",
    state: "later",
  });
  expectFields(yield* actOf(pDef), { state: "idle", reason: null });
  yield* appendEvent(pDef, {
    kind: "task",
    author: "agent",
    subject: { kind: "page" },
    title: "Follow up now",
    state: "waiting",
  });
  expectFields(yield* actOf(pDef), { state: "waiting", reason: null });

  // 6. Other session's stalled own task keeps unpicked comment's nudge; dead claimant exposes reclaim.
  const pRec = yield* initPage(path.join(dir, "reclaim"));
  yield* claimSession(pRec, { id: "s-rec" });
  const oldIso = DateTime.formatIso(
    DateTime.subtractDuration(yield* DateTime.now, Duration.minutes(25)),
  );
  yield* appendEvent(
    pRec,
    {
      kind: "task",
      author: "agent",
      agent: "Agent",
      session: "other",
      subject: { kind: "page" },
      title: "Other",
      state: "running",
      detail: "Working elsewhere",
    },
    oldIso,
  );
  yield* appendEvent(
    pRec,
    { kind: "comment", author: "user", revision: 1, text: "Still waiting?" },
    oldIso,
  );
  yield* sessions.closeTurn("s-rec");
  expectFields(yield* actOf(pRec), {
    presence: "away",
    state: "stalled",
    reason: "undelivered",
    intervention: "nudge",
  });
  yield* claimSession(pRec, { id: "s-rec", pid: DEAD_PID });
  expectFields(yield* actOf(pRec), {
    presence: "gone",
    state: "stalled",
    reason: "undelivered",
    intervention: "reclaim",
  });
});

const testClaimAndServerHandoff = Effect.fnUntraced(function* ({
  dir,
  env,
  fs,
  path,
}: TestWorkspace) {
  const sessions = yield* Sessions;
  const claims = yield* Claims;

  const pClaim = yield* initPage(path.join(dir, "claim"));
  yield* claimSession(pClaim, { id: "s1" });
  yield* sessions.recordHookSeen("s1");
  const cClaim = yield* appendComment(pClaim, "hi");

  const earlyCli = yield* runMainCli(["page", "claim", pClaim], { env });
  assert.strictEqual(earlyCli.exitCode, 0, earlyCli.stderr);
  const early = JSON.parse(earlyCli.stdout) as Record<string, unknown>;
  expectFields(early, {
    session: "s1",
    questions: 0,
    tasks: 1,
    source_error: null,
    findings: undefined,
  });
  assert.deepStrictEqual(yield* queuedAgentLines("s1"), [
    "Leaf's note on `leaf page claim`: 1 user update with no answer (`leaf thread reply <answer.ref>` with the `answer.ref` that " +
      `\`leaf wait ${pClaim}\` delivers for ${cClaim.id}); serving or claiming the page does not answer them`,
  ]);
  yield* sessions.takeQueuedLines("s1", yield* queuedAgentLines("s1"));

  const replied = yield* runMainCli(
    ["thread", "reply", "--done", answerRef(pClaim, cClaim.id, "s1"), "--text", "ok"],
    { env },
  );
  assert.strictEqual(replied.exitCode, 0, replied.stderr);
  expectFields(
    JSON.parse(
      (yield* runMainCli(["page", "claim", pClaim], { env })).stdout,
    ) as Record<string, unknown>,
    {
      questions: 0,
      tasks: 0,
      source_error: null,
    },
  );
  assert.deepStrictEqual(yield* queuedAgentLines("s1"), []);

  const before = yield* readEvents(pClaim);
  assert.strictEqual(
    (yield* runMainCli(["page", "claim", pClaim], { env })).exitCode,
    0,
  );
  assert.deepStrictEqual(yield* readEvents(pClaim), before);

  yield* appendEvent(pClaim, {
    kind: "comment",
    author: "agent",
    revision: 1,
    title: "Decision",
    text: "Pick one.",
    question: true,
  });
  yield* fs.writeFileString(
    path.join(pClaim, "index.html"),
    "<html><body><lf-unknown></lf-unknown></body></html>",
  );
  const broken = JSON.parse(
    (yield* runMainCli(["page", "claim", pClaim], { env })).stdout,
  ) as Record<string, unknown>;
  expectFields(broken, { questions: 1, tasks: 0 });
  assert.isNotNull(broken["source_error"]);

  yield* claims.remove(pClaim);
  const pSrv = yield* initPage(path.join(dir, "srv-handoff"));
  yield* claimSession(pSrv, { id: "s1" });
  yield* declareWork(pSrv, "Going", { session: "s1" });
  const srvBefore = yield* readEvents(pSrv);
  const started = yield* Effect.acquireRelease(
    runMainCli(["server", "start", pSrv], { env }),
    () =>
      runMainCli(["server", "stop", pSrv], { env }).pipe(Effect.scoped, Effect.orDie),
  );
  assert.strictEqual(started.exitCode, 0, started.stderr);
  expectFields(JSON.parse(started.stdout) as Record<string, unknown>, {
    questions: 0,
    tasks: 1,
    source_error: null,
  });
  assert.deepStrictEqual(yield* readEvents(pSrv), srvBefore);
  assert.strictEqual((yield* actOf(pSrv)).detail, "Going");
  assert.deepStrictEqual(yield* queuedAgentLines("s1"), []);
});

describe("agents/activity-contracts", () => {
  it.effect(
    "presence between waits, next-input-wakes hierarchy, live/dead pid, and process-free publication",
    () =>
      withAgentEnv(
        {
          prefix: "leaf-act-pres-",
          sid: "s1",
          clock: "2026-12-01T10:00:00Z",
          extraEnv: (dir, path) => ({
            CLAUDE_CONFIG_DIR: path.join(dir, "claude-cfg"),
          }),
        },
        testPresenceAndPublication,
      ),
  );

  it.effect(
    "Claude Code live statuses, dialog grace, coordinator work, unstarted todos, and woken dating",
    () =>
      withAgentEnv(
        {
          prefix: "leaf-act-cc-",
          sid: "s1",
          clock: "2026-12-01T10:00:00Z",
          extraEnv: (dir, path) => ({
            CLAUDE_CONFIG_DIR: path.join(dir, "claude-cfg"),
            LEAF_DELIVERS: String(process.pid),
          }),
        },
        testClaudeCodeRegistryAndCoordinator,
      ),
  );

  it.effect.each(["claude-code", "codex", "antigravity"] as const)(
    "a later prompt in %s goes on with what an earlier turn left running, and not with what an interruption ended",
    (harness) =>
      withAgentEnv(
        { prefix: "leaf-act-cut-", sid: "s1", clock: "2026-12-01T10:00:00Z" },
        ({ dir, path }) =>
          Effect.gen(function* () {
            const page = yield* initPage(path.join(dir, "page"));
            yield* claimSession(page, { id: "s1", harness });
            const on = (event: string, turn: string) =>
              TestClock.adjust("1 second").pipe(
                Effect.andThen(
                  harness === "antigravity"
                    ? hook(
                        harness,
                        event === "UserPromptSubmit" ? "PreInvocation" : event,
                        "s1",
                        { conversationId: "s1", invocationNum: 0 },
                      )
                    : hook(harness, event, "s1", { turn_id: turn }),
                ),
              );
            const reasons = actOf(page).pipe(
              Effect.map((a) => a.own_tasks.map((t) => [t.state, t.reason])),
            );

            yield* on("UserPromptSubmit", "t1");
            yield* declareWork(page, "Watching the build");
            // Claude Code and Codex may carry on past a Stop, which hands over what is due.
            yield* on("Stop", "t1");
            yield* on("UserPromptSubmit", "t2");
            yield* declareWork(page, "Checking results");
            assert.deepStrictEqual(yield* reasons, [
              ["running", null],
              ["running", null],
            ]);

            // Antigravity runs no hook for it.
            if (harness !== "antigravity") yield* on("Interrupt", "t2");
            yield* on("UserPromptSubmit", "t3");
            assert.deepStrictEqual(yield* reasons, [
              ["running", null],
              ["stalled", "stopped"],
            ]);
          }),
      ),
  );

  it.effect(
    "direct delivery, takeover, silent Codex turn, overdue nudge, unclaimed drops, and missed wakes",
    () =>
      withAgentEnv(
        {
          prefix: "leaf-act-flow-",
          sid: "s1",
          clock: "2026-12-01T14:00:00Z",
          extraEnv: (dir, path) => ({
            CLAUDE_CONFIG_DIR: path.join(dir, "claude-cfg"),
            LEAF_DELIVERS: String(process.pid),
          }),
        },
        testCoordinationFlows,
      ),
  );

  it.effect(
    "claim/turn/silence matrix, ended pickup, undeclared stop, newer work, pre-turn claim, later/due tasks, and reclaim",
    () =>
      withAgentEnv(
        { prefix: "leaf-act-matrix-", sid: "s", clock: "2026-12-01T18:00:00Z" },
        testActivityMatrixAndEdgeCases,
      ),
  );

  it.effect(
    "stamps served state payloads with writer clock `now` and monotonic `taken`",
    () =>
      withAgentEnv(
        { prefix: "leaf-act-clock-", sid: "s1", clock: "2026-12-01T16:00:00Z" },
        ({ dir, path }) =>
          Effect.gen(function* () {
            const src = yield* makeLivePageSource(
              yield* initPage(path.join(dir, "served")),
            );
            const first = yield* src.stateFor(undefined);
            const second = yield* src.stateFor(undefined);
            assert.isBelow(
              Math.abs(
                DateTime.toEpochMillis(yield* DateTime.now) -
                  DateTime.toEpochMillis(DateTime.makeUnsafe(first.now)),
              ),
              60_000,
            );
            assert.isBelow(first.taken, second.taken);
            assert.isBelow(
              Math.abs((yield* Clock.currentTimeMillis) / 1000 - second.taken),
              60,
            );
          }).pipe(Effect.provide(ServingRuntime.layer)),
      ),
  );

  it.live(
    "page claim and server start handoff summary, preserving active starts",
    () =>
      withAgentEnv(
        {
          prefix: "leaf-act-handoff-",
          sid: "s1",
          extraEnv: (dir, path) => ({
            CLAUDE_CONFIG_DIR: path.join(dir, "claude-cfg"),
            LEAF_DELIVERS: String(process.pid),
          }),
        },
        testClaimAndServerHandoff,
      ),
    { tags: ["integration"] },
  );
});
