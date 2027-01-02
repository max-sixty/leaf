/**
 * Contract tests for line forks, summary forks beside line forks, and the
 * Claude Code pages follower (`forks.ts`, `summary-fork.ts`, `hooks.cmdPages`).
 */
import { BunServices } from "@effect/platform-bun";
import { assert, describe, it } from "@effect/vitest";
import { DateTime, Deferred, Effect, Fiber, FileSystem, Option, Path } from "effect";
import { FileLock } from "../platform/file-lock";
import { Leases } from "../platform/leases";
import { activateSource } from "../records/activation";
import { type EventRecord, readEvents, readPageLog } from "../records/events";
import { readObservations } from "../records/observations";
import { withPageTransaction } from "../records/transaction";
import { acceptEvent } from "../serving/event-endpoint";
import { RevisionCache } from "../source/revisions";
import { EVENTS_FILE, pluginRoot } from "../storage/files";
import { StateHome, pageKeyOfCanonical } from "../storage/state-home";
import { TEST_PAGE, TEST_PAGE_GROUP, appendEvent } from "../records/test-helpers";
import { queuedAgentLines } from "./agent-queue";
import { makeAgentTestLayer } from "./test-helpers";
import {
  type AgentsEnvCtx,
  act,
  claimForSession,
  initClaimedPage,
  initTestPage,
  say,
  sessionEnv,
  withAgentsEnv,
} from "./thread-fork-test-helpers";
import { Delivery } from "./delivery";
import { type LineRoundBasis, lineAsk, lineLook, lineStep } from "./forks";
import { Hooks } from "./hooks";
import type { ForkInstruction } from "./instructions";
import { Presence } from "./presence";
import { Sessions } from "./sessions";
import { Thread } from "./thread";

const lineAnswer = (line: string) => JSON.stringify({ line });
const forkPrompt = (inst: ForkInstruction | undefined) =>
  inst?.do === "light-fork" ? inst.request.prompt : "";
const basis = (
  page: string,
  thread: string,
  ...inputs: ReadonlyArray<string>
): LineRoundBasis => ({ page, thread, inputs });
const listed = (pageDir: string, sid = "s1") =>
  lineLook(sid, pageDir, 0).pipe(
    Effect.map(([r]) => r.map((i) => i.basis["thread"] as LineRoundBasis)),
  );
const agentsWords = (pageDir: string) =>
  readEvents(pageDir).pipe(
    Effect.map((evs) =>
      evs
        .filter((e) => e.kind === "reply" && e.author === "agent")
        .map((e) => String(e["text"] ?? "")),
    ),
  );
const deliverableIds = (pageDir: string) =>
  Effect.gen(function* () {
    const delivery = yield* Delivery;
    return yield* withPageTransaction(pageDir, {}, (txn) =>
      delivery.deliverable(txn).pipe(Effect.map((items) => items.map((e) => e.id))),
    );
  });
const onIt = (pageDir: string) =>
  Effect.gen(function* () {
    const { work } = yield* (yield* Presence).readWork(
      pageDir,
      yield* readEvents(pageDir),
    );
    return work.workflows
      .filter((w) => w.state === "running")
      .map((w) => w.input)
      .sort();
  });
const routeLine = (
  sid: string,
  round: LineRoundBasis,
  opts: { readonly answer?: string; readonly failed?: string },
) =>
  lineStep(sid, {
    do: "light-fork",
    basis: { kind: "line", thread: round, running: [] },
    ...opts,
  });

const lineOutcome = (round: LineRoundBasis, line: string, sid = "s1") =>
  routeLine(sid, round, { answer: lineAnswer(line) }).pipe(
    Effect.map((r) => r!["outcome"]),
  );

const buildLongThread = (pageDir: string, sid = "s1") =>
  Effect.gen(function* () {
    const thread = yield* Thread;
    yield* (yield* Sessions).closeTurn(sid);
    const opened = yield* say(pageDir, "user", "Which TTL should the quote cache use?");
    const later: Array<EventRecord> = [
      yield* thread.postReply(
        pageDir,
        { responds: opened.id },
        { text: "Ten.", done: true },
      ),
    ];
    for (let n = 1; n <= 5; n += 1) {
      const asked = yield* say(pageDir, "user", `Follow-up ${n}?`, {
        parent: opened.id,
      });
      later.push(
        asked,
        yield* thread.postReply(
          pageDir,
          { responds: asked.id },
          { text: `Answer ${n}.`, done: true },
        ),
      );
    }
    return { opened, later };
  });

const startLongSummary = (dir: string, name: string, sid = "s1") =>
  Effect.gen(function* () {
    const page = yield* initClaimedPage(dir, name, sid);
    const { opened, later } = yield* buildLongThread(page, sid);
    const newest = yield* say(page, "user", "And the newest?", { parent: opened.id });
    const [lineF, summaryF] = yield* lineAsk(
      sid,
      basis(page, opened.id, newest.id),
      [],
    );
    return { page, opened, later, newest, lineF, summaryF };
  });

const summariesWritten = (pageDir: string) =>
  readEvents(pageDir).pipe(
    Effect.map((evs) =>
      evs
        .filter((e) => e.kind === "summary")
        .map((e) => [e["from"], e["through"], e["text"]] as const),
    ),
  );

const testImmediateAndStopped = Effect.fnUntraced(function* ({
  dir,
  nudged,
}: AgentsEnvCtx) {
  const sessions = yield* Sessions;
  const thread = yield* Thread;
  const delivery = yield* Delivery;
  const presence = yield* Presence;

  // 1. Immediate delivery + nudge + line fork beside it.
  const p1 = yield* initClaimedPage(dir, "p1");
  yield* sessions.closeTurn("s1");
  const [status, admitted] = yield* acceptEvent(p1, {
    kind: "comment",
    revision: 1,
    text: "Why a 2-second poll?",
  });
  assert.strictEqual(status, 200);
  const asked = admitted.ok ? admitted.event.id : "";
  assert.deepStrictEqual(
    nudged.map((l) => l.split(" ")[2]),
    [p1],
  );
  assert.deepStrictEqual(yield* deliverableIds(p1), [asked]);
  assert.deepStrictEqual(yield* onIt(p1), []);
  assert.deepStrictEqual(yield* listed(p1), [basis(p1, asked, asked)]);

  const prompt = forkPrompt((yield* lineAsk("s1", basis(p1, asked, asked), []))[0]);
  assert.isTrue(prompt.startsWith("<leaf-line-fork>"));
  assert.include(prompt, "Why a 2-second poll?");
  assert.include(prompt, "it reads the message now");

  const posted = (yield* routeLine("s1", basis(p1, asked, asked), {
    answer: lineAnswer(" checking why the poll is 2 s\n"),
  }))!;
  assert.strictEqual(posted["outcome"], "posted");
  const [line] = (yield* readEvents(p1)).filter((e) => e.kind === "reply");
  assert.deepStrictEqual(
    [line!.id, line!["text"], line!["session"], line!["progress"], line!["parent"]],
    [posted["line"], "checking why the poll is 2 s", "s1", true, asked],
  );
  assert.notProperty(line!, "start");
  assert.deepStrictEqual(yield* onIt(p1), [asked]);
  assert.deepStrictEqual(yield* deliverableIds(p1), [asked]);
  assert.strictEqual(nudged.length, 1);
  assert.deepStrictEqual(
    (yield* readObservations(p1, { types: ["fork_asked", "fork_outcome"] })).map(
      (r) => [r["type"], r["outcome"] ?? null],
    ),
    [
      ["fork_asked", null],
      ["fork_outcome", "posted"],
    ],
  );
  yield* thread.postReply(
    p1,
    { responds: asked },
    { text: "Matches lease.", done: true },
  );
  assert.deepStrictEqual(yield* onIt(p1), []);

  // 2. Newer line leaves earlier stopped turn stalled/stopped and dates running workflow by line.ts.
  const p2 = yield* initClaimedPage(dir, "p2");
  const lc = yield* sessions.promptTurn("s1", "turn-1");
  const first = yield* say(p2, "user", "Why a 2-second poll?");
  yield* withPageTransaction(p2, {}, (txn) =>
    delivery.recordPickup(txn, [first], {
      phase: "opened",
      session: "s1",
      turn: lc !== null && lc.turn.kind !== "unstarted" ? lc.turn.id : null,
    }),
  );
  yield* sessions.closeTurn("s1");
  const again = yield* say(p2, "user", "And why not a watch?", { parent: first.id });
  const line2 = yield* say(p2, "agent", "checking why the poll is 2 s", {
    parent: first.id,
    progress: true,
    ts: DateTime.formatIso(DateTime.add(DateTime.makeUnsafe(again.ts), { minutes: 1 })),
  });
  const { work } = yield* presence.readWork(p2, yield* readEvents(p2));
  assert.deepStrictEqual(
    Object.fromEntries(work.workflows.map((w) => [w.input, [w.state, w.reason]])),
    { [first.id]: ["stalled", "stopped"], [again.id]: ["running", null] },
  );
  const running = work.workflows.find((w) => w.input === again.id)!;
  assert.strictEqual(running.ts, line2.ts);
  assert.notStrictEqual(running.ts, again.ts);
});

const testLineRulesAndRaces = Effect.fnUntraced(function* ({ dir }: AgentsEnvCtx) {
  const thread = yield* Thread;

  // 1. Reply or edit joining a round drops earlier line and forks about all turns.
  for (const joins of ["reply", "edit"] as const) {
    const p = yield* initClaimedPage(dir, `join-${joins}`);
    const first = yield* say(p, "user", "Why 30 s?");
    const second =
      joins === "reply"
        ? yield* say(p, "user", "Or rather, why not 20?", { parent: first.id })
        : yield* appendEvent(p, {
            kind: "edit",
            author: "user",
            message: first.id,
            base: first.id,
            text: "Why 40 s?",
          });
    const later = basis(p, first.id, first.id, second.id);
    assert.deepStrictEqual(yield* listed(p), [later]);
    assert.strictEqual(
      yield* lineOutcome(basis(p, first.id, first.id), "checking why 30 s"),
      "dropped",
    );
    assert.include(
      forkPrompt((yield* lineAsk("s1", later, []))[0]),
      joins === "reply" ? "why not 20?" : "Why 40 s?",
    );
    assert.strictEqual(yield* lineOutcome(later, "weighing"), "posted");
    assert.deepStrictEqual(yield* agentsWords(p), ["weighing"]);
    assert.deepStrictEqual(yield* deliverableIds(p), [first.id, second.id]);
  }

  // 2. Pick after the round's message still takes its line.
  const pPick = yield* initClaimedPage(dir, "pick-line");
  const askedPick = yield* say(
    pPick,
    "agent",
    'File it?\n\n<lf-options id="file-issue"><lf-option id="file" label="File it"><strong>File it</strong></lf-option></lf-options>',
  );
  const msgPick = yield* say(pPick, "user", "ok, can we file an issue?", {
    parent: askedPick.id,
  });
  yield* act(pPick, "file-issue", "choose", { value: ["file"] });
  const pickRound = basis(pPick, askedPick.id, msgPick.id);
  assert.deepStrictEqual(yield* listed(pPick), [pickRound]);
  assert.isAbove((yield* lineAsk("s1", pickRound, [])).length, 0);
  assert.strictEqual(yield* lineOutcome(pickRound, "filing"), "posted");
  assert.deepStrictEqual(yield* agentsWords(pPick), ["filing"]);

  // 3. Agent speaking first (answer, message, progress, rewrite) drops line.
  for (const first of ["answer", "message", "progress", "rewrite"] as const) {
    const p = yield* initClaimedPage(dir, `spoke-${first}`);
    const opened = yield* say(p, "user", "Which TTL?");
    const earlier = yield* thread.postReply(
      p,
      { responds: opened.id },
      { text: "Ten s.", done: true },
    );
    const asked = yield* say(p, "user", "Make it five.", { parent: opened.id });
    const round = basis(p, opened.id, asked.id);
    if (first === "answer")
      yield* thread.postReply(p, { responds: asked.id }, { text: "Five.", done: true });
    else if (first === "message")
      yield* thread.postReply(p, { parent: opened.id }, { text: "Five." });
    else if (first === "progress")
      yield* thread.postReply(
        p,
        { responds: asked.id },
        { text: "Five.", progress: true },
      );
    else yield* thread.cmdEdit(p, earlier.id, "Five s.");
    assert.deepStrictEqual(yield* lineAsk("s1", round, []), []);
    assert.strictEqual(yield* lineOutcome(round, "making it five"), "dropped");
    assert.notInclude(yield* agentsWords(p), "making it five");
  }

  // 4. Idempotent repeat, failed/blank fork, lost claim, next round + running tool, edit immutability.
  const pMisc = yield* initClaimedPage(dir, "misc");
  const py = yield* say(pMisc, "user", "Which Python?");
  const pyRound = basis(pMisc, py.id, py.id);
  assert.strictEqual(yield* lineOutcome(pyRound, "looking"), "posted");
  assert.deepStrictEqual(yield* lineAsk("s1", pyRound, []), []);
  assert.strictEqual(yield* lineOutcome(pyRound, "again"), "dropped");
  assert.deepStrictEqual(yield* agentsWords(pMisc), ["looking"]);

  const failedMsg = yield* say(pMisc, "user", "And the lane?");
  const blankMsg = yield* say(pMisc, "user", "What does the follower print?");
  assert.deepStrictEqual(
    yield* routeLine("s1", basis(pMisc, failedMsg.id, failedMsg.id), {
      failed: "aborted",
    }),
    {
      outcome: "failed",
      why: "the fork failed: aborted",
      log: `the line fork for thread ${failedMsg.id}: failed`,
    },
  );
  const blankOut = (yield* routeLine("s1", basis(pMisc, blankMsg.id, blankMsg.id), {
    answer: lineAnswer(" "),
  }))!;
  assert.isTrue(
    String(blankOut["why"]).startsWith(
      "the fork failed: the answer doesn't fit its schema",
    ),
  );
  assert.includeMembers(yield* deliverableIds(pMisc), [failedMsg.id, blankMsg.id]);
  const lostRound = basis(pMisc, failedMsg.id, failedMsg.id);
  assert.deepStrictEqual(yield* lineAsk("s2", lostRound, []), []);
  assert.strictEqual(yield* lineOutcome(lostRound, "checking", "s2"), "dropped");
  assert.deepStrictEqual(yield* agentsWords(pMisc), ["looking"]);

  // Message joining round agent already lined gets no line; after answer, next round sees earlier answer + running tool.
  const pNext = yield* initClaimedPage(dir, "next-round");
  const q1 = yield* say(pNext, "user", "Where does the line go in?");
  yield* routeLine("s1", basis(pNext, q1.id, q1.id), { answer: lineAnswer("reading") });
  const more = yield* say(pNext, "user", "And who reads it?", { parent: q1.id });
  assert.deepStrictEqual(yield* listed(pNext), []);
  assert.include(yield* deliverableIds(pNext), more.id);
  yield* thread.postReply(
    pNext,
    { responds: more.id },
    { text: "In `forks._line`.", done: true },
  );
  const followUp = yield* say(pNext, "user", "Does the follower too?", {
    parent: q1.id,
  });
  assert.deepStrictEqual(yield* listed(pNext), [basis(pNext, q1.id, followUp.id)]);
  const followPrompt = forkPrompt(
    (yield* lineAsk("s1", basis(pNext, q1.id, followUp.id), [
      { tool: "Bash", input: { command: "pytest -x", description: "tests" } },
    ]))[0],
  );
  assert.include(followPrompt, "In `forks._line`.");
  assert.include(followPrompt, 'Bash command: "pytest -x" description: "tests"');

  // Between tool calls, the fork hears that the session is partway through its turn.
  assert.include(
    forkPrompt((yield* lineAsk("s1", basis(pNext, q1.id, followUp.id), []))[0]),
    "partway through the session's turn",
  );

  // Round stays immutable across later agent edits of an earlier answer.
  const pEdit = yield* initClaimedPage(dir, "edit-immutable");
  const op = yield* say(pEdit, "user", "Which TTL?");
  const ear = yield* thread.postReply(
    pEdit,
    { responds: op.id },
    { text: "Ten s.", done: true },
  );
  const m1 = yield* say(pEdit, "user", "Make it five.", { parent: op.id });
  yield* thread.cmdEdit(pEdit, ear.id, "Five s.");
  const m2 = yield* say(pEdit, "user", "And the retries?", { parent: op.id });
  const arrived = [basis(pEdit, op.id, m1.id, m2.id)];
  assert.deepStrictEqual(yield* listed(pEdit), arrived);
  yield* thread.cmdEdit(pEdit, ear.id, "Five s, and three retries.");
  assert.deepStrictEqual(yield* listed(pEdit), arrived);
});

const testSummaryForks = Effect.fnUntraced(function* ({ dir }: AgentsEnvCtx) {
  const delivery = yield* Delivery;
  const hooks = yield* Hooks;
  const thread = yield* Thread;
  const leases = yield* Leases;
  const home = yield* StateHome;

  const runSummary = (
    summaryBasis: Readonly<Record<string, unknown>>,
    answer: Readonly<Record<string, unknown>>,
  ) =>
    hooks
      .cmdFork({
        session_id: "s1",
        done: "summary",
        do: "light-fork",
        basis: summaryBasis,
        answer: JSON.stringify(answer),
      })
      .pipe(
        Effect.map((out) => {
          assert.isTrue(String(out!["log"]).startsWith("the summary fork for thread "));
          const { log: _l, ...rest } = out!;
          return rest;
        }),
      );

  // 1. Agent progress before report leaves summary fork still spawned.
  const pSpoke = yield* initClaimedPage(dir, "sum-spoke");
  const { opened: op1 } = yield* buildLongThread(pSpoke);
  const newest1 = yield* say(pSpoke, "user", "And the newest?", { parent: op1.id });
  yield* thread.postReply(
    pSpoke,
    { responds: newest1.id },
    { text: "Checking.", progress: true },
  );
  yield* Effect.scoped(
    Effect.gen(function* () {
      assert.isTrue(
        Option.isSome(
          yield* leases.takeLease(home.sessionLeasePath("s1", "fork-lane")),
        ),
      );
      const [delivered] = (yield* delivery.batchData(
        pSpoke,
        (yield* readPageLog(pSpoke))!,
        [newest1],
      )).threads;
      assert.notProperty(delivered!, "summary_hint");
      const [round] = yield* listed(pSpoke);
      const made = (yield* lineStep("s1", {
        done: "line",
        do: "report",
        basis: { kind: "line", thread: round },
      }))!;
      assert.deepStrictEqual(
        (made["do"] as ReadonlyArray<{ basis: { kind: string } }>).map(
          (i) => i.basis.kind,
        ),
        ["summary"],
      );
    }),
  );

  // 2. Full prompt on line fork + summary fork beside it + fork-lane hint gating.
  const full = yield* startLongSummary(dir, "sum-full");
  const log2 = (yield* readPageLog(full.page))!;
  const [bounded] = (yield* delivery.batchData(full.page, log2, [full.newest])).threads;
  assert.strictEqual((bounded!["elided"] as { messages: number }).messages, 4);
  assert.notInclude(JSON.stringify(bounded), "Follow-up 1?");
  assert.include(forkPrompt(full.lineF), "Follow-up 1?");
  assert.include(forkPrompt(full.lineF), '"messages": 0');

  let hint!: { from: string; through: string };
  yield* Effect.scoped(
    Effect.gen(function* () {
      assert.isTrue(
        Option.isSome(
          yield* leases.takeLease(home.sessionLeasePath("s1", "fork-lane")),
        ),
      );
      assert.notProperty(
        (yield* delivery.batchData(full.page, log2, [full.newest])).threads[0]!,
        "summary_hint",
      );
      hint = (yield* delivery.batchData(full.page, log2, [full.later.at(-2)!]))
        .threads[0]!["summary_hint"] as { from: string; through: string };
    }),
  );
  assert.deepStrictEqual(
    (yield* delivery.batchData(full.page, log2, [full.newest])).threads[0]![
      "summary_hint"
    ],
    hint,
  );
  assert.deepStrictEqual(
    [full.summaryF!.basis["from"], full.summaryF!.basis["through"]],
    [hint.from, hint.through],
  );
  const sumPrompt = forkPrompt(full.summaryF);
  assert.isTrue(sumPrompt.startsWith("<leaf-summary-fork>"));
  assert.include(sumPrompt, "Follow-up 1?");
  assert.include(sumPrompt, "> Fold settled detail and finished exchanges");
  assert.include(sumPrompt, "> A summary replaces the folded messages");

  const outcome = yield* runSummary(full.summaryF!.basis, {
    ...hint,
    text: "The TTL went to ten, then five.",
  });
  assert.strictEqual(outcome["outcome"], "summarized");
  assert.deepStrictEqual(yield* summariesWritten(full.page), [
    [hint.from, hint.through, "The TTL went to ten, then five."],
  ]);
  const [written] = (yield* readEvents(full.page)).filter((e) => e.kind === "summary");
  assert.deepStrictEqual([written!.id, written!.author], [outcome["summary"], "agent"]);
  assert.isTrue(
    (yield* queuedAgentLines("s1")).some(
      (l) =>
        l.includes(String(outcome["summary"])) &&
        l.includes("> The TTL went to ten, then five."),
    ),
  );
  assert.strictEqual(
    (yield* readObservations(full.page, { types: ["summary_fork"] }))[0]!["outcome"],
    "summarized",
  );

  // 3. Custom sub-range (including withdrawn `through`), decline, invalid ranges, and overlap yielding.
  for (const withdrawn of [false, true] as const) {
    const {
      page: p,
      later,
      summaryF: sf,
    } = yield* startLongSummary(dir, `sum-choose-${withdrawn}`);
    const sBasis = withdrawn ? { ...sf!.basis, through: "taken-back" } : sf!.basis;
    const chosen = { from: later[0]!.id, through: later.at(-1)!.id };
    assert.strictEqual(
      (yield* runSummary(sBasis, { ...chosen, text: "Ten." }))["outcome"],
      "summarized",
    );
    assert.deepStrictEqual(yield* summariesWritten(p), [
      [chosen.from, chosen.through, "Ten."],
    ]);
    const [obs] = yield* readObservations(p, { types: ["summary_fork"] });
    assert.deepStrictEqual(obs!["suggested"], {
      from: sf!.basis["from"],
      through: sBasis["through"],
    });
    assert.deepStrictEqual(
      [obs!["from"], obs!["through"]],
      [chosen.from, chosen.through],
    );
  }

  const bad = yield* startLongSummary(dir, "sum-bad");
  const qBeforeDecline = (yield* queuedAgentLines("s1")).length;
  assert.deepStrictEqual(yield* runSummary(bad.summaryF!.basis, { fold: false }), {
    outcome: "declined",
  });
  assert.strictEqual((yield* queuedAgentLines("s1")).length, qBeforeDecline);
  for (const [label, answer] of [
    ["newest", { from: bad.opened.id, through: bad.newest.id, text: "X" }],
    ["backwards", { from: bad.later[4]!.id, through: bad.later[2]!.id, text: "X" }],
    ["schema", { summary: "Not the answer's form." }],
  ] as const) {
    const qBefore = (yield* queuedAgentLines("s1")).length;
    const res = yield* runSummary(bad.summaryF!.basis, answer);
    assert.strictEqual(res["outcome"], "failed", label);
    if (label !== "schema") assert.include(String(res["why"]), "its range");
    assert.deepStrictEqual(yield* summariesWritten(bad.page), []);
    const qAfter = yield* queuedAgentLines("s1");
    assert.strictEqual(qAfter.length, qBefore + 1);
    assert.include(
      qAfter.at(-1)!,
      `\`summary_hint\` of ${String(bad.summaryF!.basis["from"])} through ${String(bad.summaryF!.basis["through"])}.`,
    );
  }

  for (const overlap of ["none", "edge", "replaced"] as const) {
    const {
      page: p,
      opened,
      later,
      summaryF: sf,
    } = yield* startLongSummary(dir, `sum-ov-${overlap}`);
    yield* thread.cmdSummarize(p, later[3]!.id, later[5]!.id, "The agent's.");
    if (overlap === "replaced") {
      yield* thread.cmdSummarize(p, later[4]!.id, later[5]!.id, "Shorter.");
    }
    const qBefore = (yield* queuedAgentLines("s1")).length;
    const res = yield* runSummary(sf!.basis, {
      from: opened.id,
      through: later[overlap === "none" ? 2 : 3]!.id,
      text: "The fork's.",
    });
    if (overlap === "none") {
      assert.strictEqual(res["outcome"], "summarized");
      assert.deepStrictEqual(
        (yield* summariesWritten(p)).map(([, , t]) => t),
        ["The agent's.", "The fork's."],
      );
    } else {
      assert.deepStrictEqual(res, { outcome: "dropped" });
      assert.notInclude(
        (yield* summariesWritten(p)).map(([, , t]) => t),
        "The fork's.",
      );
      assert.strictEqual((yield* queuedAgentLines("s1")).length, qBefore);
    }
  }
});

const testRetractAndFollowerManyPages = Effect.fnUntraced(function* ({
  dir,
}: AgentsEnvCtx) {
  const fs = yield* FileSystem.FileSystem;
  const pathService = yield* Path.Path;
  const realRoot = yield* pluginRoot();

  // 1. Retracting a settling pick via `invalidated` relists the thread.
  const pRet = yield* initTestPage(dir, "retract", { activate: false });
  const defaultReg = JSON.parse(
    yield* fs.readFileString(
      pathService.join(realRoot, "packages", "default", "registry.json"),
    ),
  ) as Record<string, { attributes: { properties: Record<string, unknown> } }>;
  const lfOptions = structuredClone(defaultReg["lf-options"]!);
  lfOptions.attributes.properties["resolves"] = { type: "string" };
  yield* fs.makeDirectory(pathService.join(pRet, "page"), { recursive: true });
  yield* fs.writeFileString(
    pathService.join(pRet, "page", "registry.json"),
    JSON.stringify({ "lf-options": lfOptions }),
  );
  const idxRet = pathService.join(pRet, "index.html");
  yield* fs.writeFileString(
    idxRet,
    TEST_PAGE.replace(
      TEST_PAGE_GROUP,
      '<lf-options id="picks" resolves="which">',
    ).replace(
      '<lf-option id="flag-first" label="Flag first">',
      '<lf-option id="flag-first" label="Flag first" selected>',
    ),
  );
  assert.isNull((yield* activateSource(pRet)).error);
  const opened = yield* say(pRet, "user", "which of these?", {
    id: "which",
    anchor: { element: "picks" },
  });
  yield* claimForSession(pRet, "s1", dir);
  yield* act(pRet, "picks", "choose", { value: ["flag-first"] });
  assert.deepStrictEqual(yield* listed(pRet), []);
  yield* fs.writeFileString(
    idxRet,
    (yield* fs.readFileString(idxRet)).replace(
      '<lf-option id="flag-first" label="Flag first" selected>',
      '<lf-option id="flag-first" label="Flag first" selected invalidated>',
    ),
  );
  assert.isNull((yield* activateSource(pRet)).error);
  assert.deepStrictEqual(yield* listed(pRet), [basis(pRet, opened.id, opened.id)]);

  // 2. Follower lists only rounds newer than its start, releases lane, and keeps subscriptions open across pages.
  const hooks = yield* Hooks;
  const leases = yield* Leases;
  const home = yield* StateHome;
  const ctx = yield* Effect.context<
    FileSystem.FileSystem | Path.Path | FileLock | RevisionCache
  >();
  const firstPage = yield* initClaimedPage(dir, "many-0", "s-many");
  const lastPage = yield* initClaimedPage(dir, "many-1", "s-many");
  const older = yield* say(firstPage, "user", "Asked before follower started");
  const frames: Array<ReadonlyArray<Record<string, unknown>>> = [];
  let laneUpDuring = false;
  const done = yield* Deferred.make<void>();
  const written = yield* Deferred.make<readonly [string, string]>();
  let triggered = false;
  const fiber = yield* Effect.forkChild(
    hooks.cmdPages({ session_id: "s-many" }, "claude-code", {
      emit: (line) =>
        Effect.gen(function* () {
          const parsed = JSON.parse(line) as {
            do: ReadonlyArray<Record<string, unknown>>;
          };
          frames.push(parsed.do);
          if (!triggered) {
            triggered = true;
            laneUpDuring = yield* leases.leaseSpeaksHere(
              home.sessionLeasePath("s-many", "fork-lane"),
            );
            yield* Effect.forkChild(
              Effect.gen(function* () {
                const firstId = (yield* say(firstPage, "user", "Forking first?")).id;
                const lastId = (yield* say(lastPage, "user", "Forking last?")).id;
                yield* Deferred.succeed(written, [firstId, lastId] as const);
              }).pipe(Effect.provideContext(ctx), Effect.ignore),
            );
          } else if (parsed.do.length >= 2) {
            yield* Deferred.succeed(done, undefined);
          }
        }),
    }),
  );
  const [, [firstId, lastId]] = yield* Effect.all([
    Deferred.await(done),
    Deferred.await(written),
  ]).pipe(Effect.ensuring(Fiber.interrupt(fiber)));
  assert.isTrue(laneUpDuring);
  assert.isFalse(
    yield* leases.leaseSpeaksHere(home.sessionLeasePath("s-many", "fork-lane")),
  );
  assert.isTrue(
    (yield* listed(firstPage, "s-many")).some((r) => r.thread === older.id),
  );
  assert.deepStrictEqual(frames[0], []);
  assert.deepStrictEqual(
    new Set(frames.at(-1)!.map((d) => d["id"])),
    new Set([
      `line:${pageKeyOfCanonical(firstPage)}:${firstId}`,
      `line:${pageKeyOfCanonical(lastPage)}:${lastId}`,
    ]),
  );
});

const testFollowerMovedOn = (moved: "protocol" | "removed") =>
  Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem;
    const pathService = yield* Path.Path;
    const dir = yield* fs.makeTempDirectoryScoped({
      prefix: `leaf-fk-moved-${moved}-`,
    });
    const stateHome = pathService.join(dir, "state");
    const realRoot = yield* pluginRoot();
    const origKernelReg = yield* fs.readFileString(
      pathService.join(realRoot, "browser", "runtime", "kernel-registry.json"),
    );
    const fakeRoot = pathService.join(dir, "fake-root");
    yield* fs.makeDirectory(pathService.join(fakeRoot, "bin"), { recursive: true });
    yield* fs.makeDirectory(pathService.join(fakeRoot, "browser", "runtime"), {
      recursive: true,
    });
    const fakeBin = pathService.join(fakeRoot, "bin", "leaf");
    yield* fs.writeFileString(fakeBin, "#!/bin/sh\nexit 0\n");
    yield* fs.chmod(fakeBin, 0o755);
    const fakeKernelReg = pathService.join(
      fakeRoot,
      "browser",
      "runtime",
      "kernel-registry.json",
    );
    yield* fs.writeFileString(fakeKernelReg, origKernelReg);
    for (const rel of [
      "browser/registry.json",
      "browser/widgets",
      "packages",
      "skills",
    ]) {
      yield* fs.symlink(
        pathService.join(realRoot, rel),
        pathService.join(fakeRoot, rel),
      );
    }
    const sid = `s-moved-${moved}`;
    const movedLayer = makeAgentTestLayer(sessionEnv(stateHome, sid), {
      wrapFs: (base) => ({
        ...base,
        realPath: (p) =>
          base.realPath(p).pipe(Effect.map((r) => (r === realRoot ? fakeRoot : r))),
      }),
    });
    yield* Effect.gen(function* () {
      const hooks = yield* Hooks;
      const leases = yield* Leases;
      const home = yield* StateHome;
      const movedCtx = yield* Effect.context<
        FileSystem.FileSystem | Path.Path | FileLock | RevisionCache
      >();
      const p = yield* initClaimedPage(dir, `moved-${moved}`, sid);
      const emitted: Array<Record<string, unknown>> = [];
      let mutated = false;
      const exit = yield* hooks
        .cmdPages({ session_id: sid }, "claude-code", {
          emit: (line) =>
            Effect.gen(function* () {
              emitted.push(JSON.parse(line) as Record<string, unknown>);
              if (!mutated) {
                mutated = true;
                if (moved === "protocol") {
                  const bumped = JSON.parse(origKernelReg) as {
                    $events: { protocol: string };
                  };
                  bumped.$events.protocol = "999.0";
                  yield* fs.writeFileString(fakeKernelReg, JSON.stringify(bumped));
                } else {
                  yield* fs.remove(fakeBin);
                }
                yield* say(p, "user", "Wake next pass");
              }
            }).pipe(Effect.provideContext(movedCtx), Effect.ignore),
        })
        .pipe(Effect.flip);
      assert.deepStrictEqual(
        exit._tag === "ExitStatusError" ? [exit._tag, exit.exitCode] : [exit._tag],
        ["ExitStatusError", 75],
      );
      assert.isFalse(
        yield* leases.leaseSpeaksHere(home.sessionLeasePath(sid, "fork-lane")),
      );
      assert.strictEqual(emitted.length, 1);
      assert.deepStrictEqual(emitted[0]!["do"], []);
    }).pipe(Effect.provide(movedLayer));
  }).pipe(Effect.scoped, Effect.provide(BunServices.layer));

const testLockTimeRace = () =>
  Effect.gen(function* () {
    const waiterQueued = yield* Deferred.make<void>();
    let watchPath: string | null = null;
    return yield* withAgentsEnv(
      "leaf-fk-race-",
      {
        session: "s1",
        layer: {
          wrapFileLock: (real) =>
            FileLock.of({
              ...real,
              withLock: (lockPath, use, opts) =>
                Effect.gen(function* () {
                  if (watchPath !== null && lockPath === watchPath) {
                    yield* Deferred.succeed(waiterQueued, undefined);
                  }
                  return yield* real.withLock(lockPath, use, opts);
                }),
            }),
        },
      },
      Effect.fnUntraced(function* ({ dir }: AgentsEnvCtx) {
        const pathService = yield* Path.Path;
        const pRace = yield* initClaimedPage(dir, "race");
        const raceAsked = yield* say(pRace, "user", "Is the fence inside the append?");
        const lockHeld = yield* Deferred.make<void>();
        const releaseLock = yield* Deferred.make<void>();
        let joinedId = "";
        const holderFiber = yield* Effect.forkChild(
          withPageTransaction(pRace, {}, (txn) =>
            Effect.gen(function* () {
              yield* Deferred.succeed(lockHeld, undefined);
              yield* Deferred.await(releaseLock);
              joinedId = (yield* txn.appendAdmitted({
                kind: "reply",
                author: "user",
                parent: raceAsked.id,
                text: "And the summary fork's?",
              })).record.id;
            }),
          ),
        );
        yield* Deferred.await(lockHeld);
        watchPath = pathService.join(pRace, EVENTS_FILE);
        const routeFiber = yield* Effect.forkChild(
          routeLine("s1", basis(pRace, raceAsked.id, raceAsked.id), {
            answer: lineAnswer("checking the fence"),
          }),
        );
        yield* Deferred.await(waiterQueued);
        watchPath = null;
        yield* Deferred.succeed(releaseLock, undefined);
        yield* Fiber.join(holderFiber);
        assert.strictEqual((yield* Fiber.join(routeFiber))!["outcome"], "dropped");
        assert.deepStrictEqual(yield* agentsWords(pRace), []);
        assert.deepStrictEqual(yield* listed(pRace), [
          basis(pRace, raceAsked.id, raceAsked.id, joinedId),
        ]);
      }),
    );
  });

describe("agents/forks", () => {
  it.live(
    "delivers a thread message at once with nudge, posts line beside it, and keeps stopped turns stopped behind a newer line",
    () => withAgentsEnv("leaf-fk-imm-", { session: "s1" }, testImmediateAndStopped),
  );
  it.live(
    "handles joining turns, picks, agent speaking first, idempotency, failures, lost claims, running tools, and edit immutability",
    () => withAgentsEnv("leaf-fk-rules-", { session: "s1" }, testLineRulesAndRaces),
  );
  it.live(
    "drops a line when a message joins while waiting on the page lock",
    testLockTimeRace,
  );
  it.live(
    "coordinates long-thread line and summary forks, hint ownership, custom ranges, failures, and overlap yielding",
    () => withAgentsEnv("leaf-fk-sum-", { session: "s1" }, testSummaryForks),
  );
  it.live(
    "relists a thread when a settling pick is taken back, and follower lists newer rounds across pages",
    () =>
      withAgentsEnv(
        "leaf-fk-foll-",
        { session: "s1" },
        testRetractAndFollowerManyPages,
      ),
  );
  it.live.each(["protocol", "removed"] as const)(
    "follower exits EX_TEMPFAIL (75) and releases lane when tree moves on (%s)",
    (moved) => testFollowerMovedOn(moved),
  );
});
