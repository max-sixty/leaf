/** What holds a turn open or a page from closing: input no one answered, and pages no one watches. */
import { BunServices } from "@effect/platform-bun";
import { assert, describe, it } from "@effect/vitest";
import { Deferred, Effect, Fiber, FileSystem, Path } from "effect";
import { runMainCli } from "../commands/cli-test-helpers";
import {
  cmdPageState,
  type ThreadPageState,
  type WholePageState,
} from "../commands/page-state";
import { cmdClose } from "../pages/hosting";
import { Leases, WAITER_LOCK } from "../platform/leases";
import { RefusedError } from "../platform/refusals";
import { withActivatedPage } from "../records/activation";
import { acknowledged, readEvents, unacknowledged } from "../records/events";
import { cmdStamp } from "../records/stamping";
import { answerRef } from "../records/tasks-workflows";
import { withPageTransaction } from "../records/transaction";
import { PREVIEW, PREVIEW_FILE } from "../serving/service-record";
import { readPageCandidate } from "../source/layer";
import { EVENTS_FILE, KERNEL_PROTOCOL, canonicalPath } from "../storage/files";
import { StateHome } from "../storage/state-home";
import { Claims } from "./claims";
import {
  type TestWorkspace,
  appendComment,
  appendEvent,
  appendRawRecord,
  appendUserReply,
  claimSession,
  envFor,
  expectFields,
  holdLease,
  holdLock,
  hook,
  initPage,
  makeAgentTestLayer,
  makeSpyFileLock,
  startItem,
  withAgentEnv,
  writeJsonFile,
} from "./lifecycle-test-helpers";
import { Delivery, inlineDelivery, presented } from "./delivery";
import { ANSWER_INSTRUCTION } from "./harnesses/types";
import { newEventId } from "./page-ops";
import { Presence } from "./presence";
import { Sessions } from "./sessions";
import { Thread } from "./thread";
import { cmdWait } from "./watch";

const stampHtml = (pageDir: string, html: string, text: string) =>
  Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem;
    const path = yield* Path.Path;
    yield* fs.writeFileString(path.join(pageDir, "index.html"), html);
    yield* cmdStamp(pageDir, text);
  });

const appendAction = (
  pageDir: string,
  widget: string,
  verb: string,
  detail: Readonly<Record<string, unknown>>,
  opts?: { readonly answered?: boolean; readonly revision?: number },
) =>
  appendEvent(pageDir, {
    kind: "action",
    author: "user",
    revision: opts?.revision ?? 1,
    widget,
    verb,
    detail,
    ...(opts?.answered !== undefined ? { answered: opts.answered } : {}),
  });

const receiveLatest = Effect.fnUntraced(function* (pageDir: string, sid = "s1") {
  const delivery = yield* Delivery;
  const sessions = yield* Sessions;
  const payload = yield* withPageTransaction(pageDir, {}, (txn) =>
    Effect.gen(function* () {
      const items = yield* delivery.deliverable(txn);
      if (items.length === 0) return null;
      return yield* delivery.recordDelivery([
        yield* delivery.batchData(pageDir, txn, items),
      ]);
    }),
  );
  if (payload === null) return null;
  yield* sessions.openTurn(sid);
  yield* delivery.receive(payload, sid, { unseen: true });
  return payload;
});

const taskDone = (pageDir: string, item: string, text?: string) =>
  withActivatedPage(pageDir, ({ tx, activation }) =>
    activation.error !== null
      ? Effect.fail(new RefusedError({ reason: activation.error }))
      : tx
          .appendAdmitted({
            kind: "task_status",
            author: "agent",
            item,
            state: "done",
            ...(text !== undefined ? { detail: text } : {}),
          })
          .pipe(Effect.map((r) => r.record)),
  );

const PAGE_GROUP = '<lf-options id="plan-choice" settled>';
const BASE_PAGE = `<!doctype html>
<html lang="en">
<head><title>t</title></head>
<body><main>
<lf-group id="plan-questions" label="Open questions"><section id="plan">
  <h2>Plan</h2>
  <p>The cutoff lives in <code>jobs/backfill.py:88</code>.</p>
  <lf-group id="plan-choice-decision" label="Which plan should lead?">
    <h3 id="plan-choice-question">Which plan should lead?</h3>
    ${PAGE_GROUP}
      <lf-option id="flag-first" label="Flag first"><strong>Flag first</strong> Ship dark.</lf-option>
      <lf-option id="backfill-first" label="Backfill first"><strong>Backfill first</strong> Verify, then flip.</lf-option>
    </lf-options>
  </lf-group>
</section></lf-group>
</main></body></html>`;

const piStop = (sid = "s1") =>
  hook("pi", "Stop", sid).pipe(
    Effect.map((out) =>
      out === ""
        ? null
        : String(
            (JSON.parse(out) as { hookSpecificOutput: { additionalContext: string } })
              .hookSpecificOutput.additionalContext,
          ),
    ),
  );

const closeError = (pageDir: string) =>
  cmdClose(pageDir).pipe(
    Effect.flip,
    Effect.map((err) => {
      assert.instanceOf(err, RefusedError);
      return err.reason;
    }),
  );

const declareOnPage = Effect.fnUntraced(function* (
  pageDir: string,
  tag: string,
  mutate: (decl: Record<string, unknown>) => void,
) {
  const fs = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const candidate = yield* readPageCandidate(pageDir);
  assert.isNotNull(candidate);
  const current = structuredClone(candidate!.registry[tag] as Record<string, unknown>);
  mutate(current);
  const regPath = path.join(pageDir, "page", "registry.json");
  const map = JSON.parse(
    yield* fs.readFileString(regPath).pipe(Effect.orElseSucceed(() => "{}")),
  ) as Record<string, unknown>;
  map[tag] = current;
  yield* writeJsonFile(regPath, map);
});

const owedOf = (
  st: WholePageState,
): ReadonlyArray<Readonly<Record<string, unknown>>> => {
  const records = new Map(st.tasks.map((t) => [String(t["id"]), t]));
  const byInput = new Map(st.workflows.map((w) => [String(w["input"]), w]));
  return st.activity.answers.map((entry) => {
    const srcId = String((records.get(entry.id)!["source"] as { id: string }).id);
    return { ...byInput.get(srcId)!, task: entry.id, answer: entry.answer };
  });
};

const userQs = (st: WholePageState) =>
  st.questions.filter((q) => q["next_actor"] === "user");
const stateOf = (p: string) =>
  cmdPageState(p) as Effect.Effect<WholePageState, unknown, never>;

const testCommentAndTurnLifecycles = Effect.fnUntraced(function* ({
  dir,
  path,
}: TestWorkspace) {
  const home = yield* StateHome;
  const sessions = yield* Sessions;
  const thread = yield* Thread;
  const claims = yield* Claims;
  const lease = yield* holdLease(home.sessionLeasePath("s1", "wait"));
  const answer = (p: string, id: string, text: string) =>
    thread.postReply(p, { parent: id, responds: id }, { text, done: true });

  // 1. Comment -> reply -> follow-up -> resolve -> agent question + user reply -> reaction --no-reply.
  const p1 = yield* initPage(path.join(dir, "comments"), BASE_PAGE);
  yield* claimSession(p1, { id: "s1", harness: "pi" });
  const asked = yield* appendComment(p1, "why B?");
  yield* receiveLatest(p1, "s1");
  const r1 = (yield* piStop("s1"))!;
  assert.include(r1, "1 acknowledged user update with no answer");
  assert.include(r1, ANSWER_INSTRUCTION);
  assert.include(r1, `\`leaf thread reply ${answerRef(p1, asked.id, "s1")}\``);
  assert.notStrictEqual((yield* sessions.readLifecycle("s1"))?.turn.kind, "closed");

  yield* answer(p1, asked.id, "fold is absolute");
  assert.isNull(yield* piStop("s1"));

  const follow = yield* appendUserReply(p1, asked.id, "why not C?");
  const pCtx = JSON.parse(yield* hook("pi", "UserPromptSubmit", "s1"))
    .hookSpecificOutput.additionalContext as string;
  const pEvs = (
    inlineDelivery(pCtx)![0]["batches"] as ReadonlyArray<{
      events: ReadonlyArray<{ id: string }>;
    }>
  )[0]!.events;
  assert.deepStrictEqual(
    pEvs.map((e) => e.id),
    [follow.id],
  );
  assert.include((yield* piStop("s1"))!, answerRef(p1, follow.id, "s1"));
  yield* answer(p1, follow.id, "C is slower");
  assert.isNull(yield* piStop("s1"));

  const moot = yield* appendComment(p1, "and C?");
  yield* sessions.promptTurn("s1");
  yield* receiveLatest(p1, "s1");
  assert.include((yield* piStop("s1"))!, moot.id);
  yield* thread.cmdResolve(p1, moot.id);
  assert.isNull(yield* piStop("s1"));

  const agentQ = yield* appendEvent(p1, {
    kind: "comment",
    author: "agent",
    revision: 1,
    text: "which storage?",
  });
  assert.isNull(yield* piStop("s1"));
  const userA = yield* appendUserReply(p1, agentQ.id, "sqlite");
  yield* sessions.promptTurn("s1");
  yield* receiveLatest(p1, "s1");
  assert.include((yield* piStop("s1"))!, answerRef(p1, userA.id, "s1"));
  yield* answer(p1, userA.id, "sqlite it is");
  assert.isNull(yield* piStop("s1"));

  const ansMsg = yield* thread.postReply(p1, { parent: asked.id }, { text: "also D" });
  const nod = yield* appendEvent(p1, {
    kind: "reply",
    author: "user",
    parent: ansMsg.id,
    revision: 1,
    emoji: "👍",
  });
  yield* sessions.promptTurn("s1");
  yield* receiveLatest(p1, "s1");
  assert.include((yield* piStop("s1"))!, "1 acknowledged user update with no answer");
  const quiet = yield* thread.postAnswer(answerRef(p1, nod.id, "s1"), {
    noReply: true,
  });
  expectFields(quiet, { no_reply: true, responds: nod.id });
  assert.isNull(yield* piStop("s1"));
  const tAsked = (yield* Presence.use((pr) =>
    readEvents(p1).pipe(Effect.flatMap((e) => pr.readWork(p1, e))),
  )).work.durable.threads.get(asked.id)!;
  assert.isTrue(tAsked.msgs.every((m) => m.id !== quiet.id));

  // 2. Resolve-only owes nothing; user-resolved unanswered request still holds turn.
  yield* claims.remove(p1);
  const pRes = yield* initPage(path.join(dir, "resolves"), BASE_PAGE);
  yield* claimSession(pRes, { id: "s1", harness: "pi" });
  const qRes = yield* appendComment(pRes, "why?");
  yield* receiveLatest(pRes, "s1");
  yield* answer(pRes, qRes.id, "Because.");
  const resEv = yield* appendRawRecord(pRes, {
    kind: "resolve",
    author: "user",
    thread: qRes.id,
    attention: true,
  });
  assert.isNull(yield* piStop("s1"));
  assert.strictEqual((yield* sessions.readLifecycle("s1"))?.turn.kind, "closed");
  const evsRes = yield* readEvents(pRes);
  assert.deepStrictEqual(
    unacknowledged(evsRes, acknowledged(evsRes)).map((e) => e.id),
    [resEv.id],
  );
  assert.include(yield* hook("pi", "UserPromptSubmit", "s1"), resEv.id);

  const reqRes = yield* appendComment(pRes, "still need answer?");
  yield* receiveLatest(pRes, "s1");
  yield* appendRawRecord(pRes, {
    kind: "resolve",
    author: "user",
    thread: reqRes.id,
    attention: false,
  });
  assert.include((yield* piStop("s1"))!, answerRef(pRes, reqRes.id, "s1"));
  yield* answer(pRes, reqRes.id, "Because.");
  assert.isNull(yield* piStop("s1"));

  // 3. Started move lets turn end (page task does not), persists to next prompt, close still refuses.
  yield* claims.remove(pRes);
  const pStart = yield* initPage(path.join(dir, "started"), BASE_PAGE);
  yield* claimSession(pStart, { id: "s1", harness: "pi" });
  const sketch = yield* appendComment(pStart, "sketch both?");
  yield* receiveLatest(pStart, "s1");
  const pageTaskId = newEventId(yield* readEvents(pStart));
  yield* appendEvent(pStart, {
    kind: "task",
    id: pageTaskId,
    author: "agent",
    agent: "Pi",
    session: "s1",
    subject: { kind: "page" },
    title: "sketching both",
  });
  yield* startItem(pStart, pageTaskId, "sketching both");
  assert.include((yield* piStop("s1"))!, "1 acknowledged user update with no answer");

  yield* startItem(pStart, sketch.id, "sketching both");
  assert.isNull(yield* piStop("s1"));
  assert.strictEqual((yield* sessions.readLifecycle("s1"))?.turn.kind, "closed");
  assert.include(
    yield* closeError(pStart),
    "1 acknowledged user update with no answer",
  );

  const promptRunning = yield* hook("pi", "UserPromptSubmit", "s1");
  assert.include(promptRunning, "you marked running read On it");
  assert.include(promptRunning, sketch.id);
  assert.isNull(yield* piStop("s1"));
  yield* startItem(pStart, sketch.id, "the second sketch");
  assert.isNull(yield* piStop("s1"));

  const followSketch = yield* appendUserReply(pStart, sketch.id, "and C?");
  yield* hook("pi", "UserPromptSubmit", "s1");
  assert.include(
    (yield* piStop("s1"))!,
    `\`leaf thread reply ${answerRef(pStart, followSketch.id, "s1")}\``,
  );
  yield* startItem(pStart, followSketch.id, "adding C");
  assert.isNull(yield* piStop("s1"));
  yield* answer(pStart, followSketch.id, "All three up.");
  yield* taskDone(pStart, pageTaskId);
  yield* cmdClose(pStart);

  // 4. Thread widget move + user reply share one start & reply; hosted turn ends over own start, except where two messages wait.
  const pShare = yield* initPage(path.join(dir, "share"), BASE_PAGE);
  yield* claimSession(pShare, { id: "s1", harness: "pi" });
  const threadAsked = yield* appendEvent(pShare, {
    kind: "comment",
    author: "agent",
    revision: 1,
    text: 'Which region?\n\n<lf-options id="thread-region"><lf-option id="thread-east" label="East"><strong>East</strong></lf-option></lf-options>',
  });
  yield* appendAction(
    pShare,
    "thread-region",
    "choose",
    { value: ["thread-east"] },
    { answered: true },
  );
  const moveDone = yield* appendAction(
    pShare,
    "thread-region",
    "answer",
    {},
    { answered: true },
  );
  const threadFollow = yield* appendUserReply(pShare, threadAsked.id, "and West?");
  yield* receiveLatest(pShare, "s1");
  const shareReason = (yield* piStop("s1"))!;
  assert.include(shareReason, threadFollow.id);
  assert.notInclude(shareReason, moveDone.id);
  yield* startItem(pShare, threadFollow.id, "checking West");
  assert.isNull(yield* piStop("s1"));
  yield* answer(pShare, threadFollow.id, "East and West.");
  yield* hook("pi", "UserPromptSubmit", "s1");
  const again = yield* appendUserReply(pShare, threadAsked.id, "why?");
  yield* receiveLatest(pShare, "s1");
  const againReason = (yield* piStop("s1"))!;
  assert.include(againReason, answerRef(pShare, again.id, "s1"));
  assert.notInclude(againReason, "your start");
  yield* claims.remove(pShare);
  yield* lease.release;

  for (const started of ["update", "task"] as const) {
    const pHost = yield* initPage(path.join(dir, `host-${started}`), BASE_PAGE);
    const sidH = `s-host-${started}`;
    yield* claimSession(pHost, {
      id: sidH,
      harness: "embedded",
      appServerPid: process.pid,
    });
    if (started === "update") {
      const c = yield* appendComment(pHost, "sketch?");
      yield* receiveLatest(pHost, sidH);
      yield* startItem(pHost, c.id, "sketching", sidH, "Claude");
    } else {
      const t = yield* appendEvent(pHost, {
        kind: "task",
        author: "agent",
        subject: { kind: "page" },
        title: "Land the fix",
      });
      yield* startItem(pHost, t.id, "Landing it", sidH, "Claude");
    }
    assert.strictEqual(yield* hook("codex", "Stop", sidH), "");
  }

  // The host posts the final message as the answer to one message, and can't to several.
  const pTwo = yield* initPage(path.join(dir, "host-two"), BASE_PAGE);
  yield* claimSession(pTwo, {
    id: "s-host-two",
    harness: "embedded",
    appServerPid: process.pid,
  });
  for (const text of ["sketch?", "and in blue?"]) {
    const c = yield* appendComment(pTwo, text);
    yield* receiveLatest(pTwo, "s-host-two");
    yield* startItem(pTwo, c.id, "sketching", "s-host-two", "Claude");
  }
  assert.include(
    yield* hook("codex", "Stop", "s-host-two"),
    "2 acknowledged user updates with no answer",
  );
});

const testPagePickSettlementMatrix = Effect.fnUntraced(function* ({
  dir,
  env,
  path,
}: TestWorkspace) {
  const home = yield* StateHome;
  const delivery = yield* Delivery;
  const thread = yield* Thread;
  const claims = yield* Claims;
  const lease = yield* holdLease(home.sessionLeasePath("s1", "wait"));

  // 1. Optional draft (receipt only) + page pick (owed until `task status done`, stamp does not clear).
  const p1Html = BASE_PAGE.replace(PAGE_GROUP, '<lf-options id="choice">').replace(
    "</section>",
    '<lf-draft id="note"><pre>Blue room.</pre></lf-draft></section>',
  );
  const p1 = yield* initPage(path.join(dir, "pick-draft"), p1Html);
  yield* claimSession(p1, { id: "s1", harness: "pi" });
  const edit = yield* appendAction(
    p1,
    "note",
    "edit",
    { value: "Green room." },
    { answered: true },
  );
  const stEdit = yield* stateOf(p1);
  expectFields(stEdit.workflows[0]!, {
    input: edit.id,
    state: "waiting",
    taken_in: false,
    task: null,
  });
  assert.deepStrictEqual(stEdit.activity.counts, {
    running: 0,
    waiting: 0,
    stalled: 0,
    undelivered: 0,
  });

  const picked = yield* appendAction(
    p1,
    "choice",
    "choose",
    { value: ["backfill-first"] },
    { answered: true },
  );
  const stPick = yield* stateOf(p1);
  assert.deepStrictEqual(owedOf(stPick)[0]!["answer"], {
    kind: "status",
    action: picked.id,
  });
  assert.strictEqual(stPick.activity.counts.undelivered, 1);

  const [b0] = (yield* receiveLatest(p1, "s1"))!.batches;
  assert.deepStrictEqual([b0!.events[0]!["id"], edit["attention"]], [edit.id, false]);
  assert.isTrue(
    Object.values(b0!.handling).some((t) =>
      t.includes("`leaf task status <page> <event-id> done`"),
    ),
  );

  const owes1 = `\`leaf task status ${p1} ${picked.id} done\``;
  assert.include((yield* piStop("s1"))!, owes1);
  assert.include(yield* closeError(p1), owes1);
  yield* startItem(p1, picked.id, "building it");
  assert.isNull(yield* piStop("s1"));
  assert.include(yield* closeError(p1), owes1);

  yield* stampHtml(
    p1,
    p1Html.replace('<lf-options id="choice">', '<lf-options id="choice" settled>'),
    "Backfill leads",
  );
  assert.include(yield* closeError(p1), owes1);

  yield* taskDone(p1, picked.id, "Backfill leads");
  const final1 = yield* stateOf(p1);
  assert.deepStrictEqual(final1.workflows, []);
  assert.deepStrictEqual(
    (
      final1.state.find((s) => s["widget"] === "choice")!["detail"] as {
        value: unknown;
      }
    ).value,
    ["backfill-first"],
  );
  assert.isNull(yield* piStop("s1"));
  yield* cmdClose(p1);

  // 2. Confirming a preselected option stays owed across `settled` stamp until `task status done`.
  const p2Html = BASE_PAGE.replace(PAGE_GROUP, '<lf-options id="choice">').replace(
    '<lf-option id="flag-first" label="Flag first">',
    '<lf-option id="flag-first" label="Flag first" selected>',
  );
  const p2 = yield* initPage(path.join(dir, "preselected"), p2Html);
  yield* claimSession(p2, { id: "s1", harness: "pi" });
  const prePick = yield* appendAction(
    p2,
    "choice",
    "choose",
    { value: ["flag-first"] },
    { answered: true },
  );
  assert.strictEqual(prePick["attention"], true);
  yield* receiveLatest(p2, "s1");
  const preOwes = `\`leaf task status ${p2} ${prePick.id} done\``;
  assert.include((yield* piStop("s1"))!, preOwes);
  yield* stampHtml(
    p2,
    p2Html.replace('<lf-options id="choice">', '<lf-options id="choice" settled>'),
    "Settled pre-selected",
  );
  assert.include((yield* piStop("s1"))!, preOwes);
  yield* taskDone(p2, prePick.id);
  assert.deepStrictEqual((yield* stateOf(p2)).workflows, []);
  yield* cmdClose(p2);

  // 3. Removing widgets settles accepted suggestion & never owes optional draft; late done admitted on suggestion, refused on draft.
  const draftTag = '<lf-draft id="notes"><pre>Initial note.</pre></lf-draft>';
  const sugTag =
    '<lf-suggestion id="sug-rollout"><lf-old><p id="rollout-copy">Old wording.</p></lf-old><lf-new><p>New wording.</p></lf-new></lf-suggestion>';
  const p3Html = BASE_PAGE.replace("</section>", `${draftTag}${sugTag}</section>`);
  const p3 = yield* initPage(path.join(dir, "remove-widgets"), p3Html);
  yield* claimSession(p3, { id: "s1", harness: "pi" });
  const draftEdit = yield* appendAction(
    p3,
    "notes",
    "edit",
    { value: "Updated." },
    { answered: true },
  );
  assert.deepStrictEqual(owedOf(yield* stateOf(p3)), []);
  const accepted = yield* appendAction(
    p3,
    "sug-rollout",
    "decide",
    { outcome: "accept" },
    { answered: true },
  );
  yield* receiveLatest(p3, "s1");
  yield* startItem(p3, accepted.id, "Applying suggestion");
  yield* stampHtml(
    p3,
    p3Html
      .replace(draftTag, "")
      .replace(sugTag, '<p id="rollout-copy">New wording.</p>'),
    "Applied suggestion",
  );
  assert.deepStrictEqual((yield* stateOf(p3)).workflows, []);
  assert.isNull(yield* piStop("s1"));
  yield* cmdClose(p3);
  const draftRefused = yield* runMainCli(["task", "status", p3, draftEdit.id, "done"], {
    env,
  });
  assert.strictEqual(draftRefused.exitCode, 1);
  assert.strictEqual(JSON.parse(draftRefused.stdout).findings[0].code, "unowed-update");
  yield* taskDone(p3, accepted.id, "Applied suggestion in prose");

  // 4. Handed-back page action & undo after two settled picks restore earlier pick as owed.
  const p4 = yield* initPage(
    path.join(dir, "undo-picks"),
    BASE_PAGE.replace(PAGE_GROUP, '<lf-options id="choice">'),
  );
  yield* claimSession(p4, { id: "s1", harness: "pi" });
  const first = yield* appendAction(
    p4,
    "choice",
    "choose",
    { value: ["flag-first"] },
    { answered: true },
  );
  yield* thread.failAnswer(p4, first.id, "turn_failed", "Send it again.", {
    attempt: `fail-${first.id}`,
  });
  assert.isTrue(
    (yield* stateOf(p4)).workflows.some(
      (w) => w["input"] === first.id && w["reason"] === "handed_back",
    ),
  );
  yield* taskDone(p4, first.id);
  const second = yield* appendAction(
    p4,
    "choice",
    "choose",
    { value: ["backfill-first"] },
    { answered: true },
  );
  yield* taskDone(p4, second.id);
  yield* appendEvent(p4, {
    kind: "undo",
    author: "user",
    undoes: second.id,
    answered: true,
  });
  yield* receiveLatest(p4, "s1");
  assert.deepStrictEqual(
    owedOf(yield* stateOf(p4)).map((w) => w["input"]),
    [first.id],
  );
  assert.include((yield* piStop("s1"))!, `\`leaf task status ${p4} ${first.id} done\``);
  yield* taskDone(p4, first.id);
  assert.isNull(yield* piStop("s1"));
  yield* claims.remove(p4);

  // 5. Answer in words settles via `task status done` without markup echo.
  const p5 = yield* initPage(path.join(dir, "words"), p2Html);
  const wordsPick = yield* appendAction(
    p5,
    "choice",
    "choose",
    { value: [], words: ["Neither yet."] },
    { answered: true },
  );
  assert.deepStrictEqual(
    owedOf(yield* stateOf(p5)).map((w) => w["input"]),
    [wordsPick.id],
  );
  yield* taskDone(p5, wordsPick.id);
  const st5 = yield* stateOf(p5);
  assert.deepStrictEqual(st5.workflows, []);
  assert.deepStrictEqual(
    (st5.state.find((s) => s["widget"] === "choice")!["detail"] as { words: unknown })
      .words,
    ["Neither yet."],
  );

  // 6. Multi-choice tick before Done hands nothing over; Done delivers [tick, done] and settles via `task status done`.
  const p6Html = BASE_PAGE.replace(PAGE_GROUP, '<lf-options id="choice" multiple>');
  const p6 = yield* initPage(path.join(dir, "multi"), p6Html);
  yield* claimSession(p6, { id: "s1", harness: "pi" });
  const tick = yield* appendAction(
    p6,
    "choice",
    "choose",
    { value: ["flag-first"], words: ["Both, staged."] },
    { answered: false },
  );
  const ticked = yield* stateOf(p6);
  assert.deepStrictEqual(
    userQs(ticked).map((q) => (q["source"] as { id: string }).id),
    ["choice"],
  );
  assert.deepStrictEqual(
    [ticked.workflows, unacknowledged(yield* readEvents(p6), 0)],
    [[], []],
  );
  assert.isNull(yield* piStop("s1"));

  const doneAct = yield* appendAction(p6, "choice", "answer", {}, { answered: true });
  assert.deepStrictEqual(userQs(yield* stateOf(p6)), []);
  assert.deepStrictEqual(owedOf(yield* stateOf(p6))[0]!["answer"], {
    kind: "status",
    action: doneAct.id,
  });
  const multiBatch = yield* withPageTransaction(p6, {}, (t) =>
    delivery
      .deliverable(t)
      .pipe(Effect.flatMap((items) => delivery.batchData(p6, t, items))),
  );
  assert.deepStrictEqual(
    multiBatch.events.map((e) => e["id"]),
    [tick.id, doneAct.id],
  );
  yield* stampHtml(
    p6,
    p6Html.replace("Ship dark.", "Ship it dark."),
    "Stamp does not settle",
  );
  assert.deepStrictEqual(
    owedOf(yield* stateOf(p6)).map((w) => w["input"]),
    [doneAct.id],
  );
  yield* taskDone(p6, doneAct.id);
  const final6 = yield* stateOf(p6);
  assert.deepStrictEqual(final6.workflows, []);
  assert.deepStrictEqual(
    final6.state.find((s) => s["widget"] === "choice" && s["verb"] === "choose")![
      "detail"
    ],
    { value: ["flag-first"], words: ["Both, staged."] },
  );
  yield* claims.remove(p6);

  // 7. Queue board (page & thread) holds until queue empties, then hands all 3 cards coalesced onto card-c.
  const board =
    '<lf-board id="triage"><lf-column id="queue" label="Queued">' +
    '<lf-card id="card-a" label="Rolling expiry"><strong>Rolling expiry</strong></lf-card>' +
    '<lf-card id="card-b" label="Bounded fallback"><strong>Bounded fallback</strong></lf-card>' +
    '<lf-card id="card-c" label="Retry budget"><strong>Retry budget</strong></lf-card>' +
    '</lf-column><lf-column id="keep" label="Kept"></lf-column><lf-column id="pass" label="Passed"></lf-column></lf-board>';
  for (const where of ["page", "thread"] as const) {
    const pQ = yield* initPage(path.join(dir, `queue-${where}`), BASE_PAGE);
    yield* declareOnPage(
      pQ,
      "lf-board",
      (decl) => void (decl["awaits"] = { value: "move" }),
    );
    if (where === "page") {
      yield* stampHtml(
        pQ,
        BASE_PAGE.replace(
          "</section>",
          `<lf-group id="triage-decision" label="Which?"><h3 id="triage-h">Which?</h3>${board}</lf-group></section>`,
        ),
        "board",
      );
    } else {
      yield* cmdStamp(pQ, "board-vocab");
      yield* appendEvent(pQ, {
        kind: "comment",
        author: "agent",
        revision: 2,
        text: `Sort these.\n\n${board}`,
      });
    }
    const sort = (card: string, rank: string, emptied = false) =>
      appendAction(
        pQ,
        "triage",
        "move",
        { unit: card, value: "keep", rank },
        { answered: emptied, revision: 2 },
      );
    yield* sort("card-a", "i");
    yield* sort("card-b", "r");
    const sorting = yield* stateOf(pQ);
    assert.deepStrictEqual(sorting.workflows, []);
    assert.deepStrictEqual(
      userQs(sorting).map((q) => (q["source"] as { id: string }).id),
      ["triage"],
    );

    const last = yield* sort("card-c", "w", true);
    const finished = yield* stateOf(pQ);
    assert.deepStrictEqual(userQs(finished), []);
    assert.deepStrictEqual(
      finished.workflows
        .map((w) => (w["coordinate"] as ReadonlyArray<string>)[1])
        .sort(),
      ["card-a", "card-b", "card-c"],
    );
    assert.deepStrictEqual(
      owedOf(finished).map((w) => (w["coordinate"] as ReadonlyArray<string>)[1]),
      ["card-c"],
    );
    if (where === "page") {
      yield* taskDone(pQ, last.id);
      assert.deepStrictEqual((yield* stateOf(pQ)).workflows, []);
    }
  }
  yield* lease.release;
});

describe("agents/stop-guard", () => {
  it.live(
    "foreign bare leases, watcher rules, multi-page dedup, previews, broken layers, and restated picks",
    () =>
      Effect.gen(function* () {
        const fs = yield* FileSystem.FileSystem;
        const path = yield* Path.Path;
        const dir = yield* fs.makeTempDirectoryScoped({ prefix: "leaf-stop-core-" });
        const stateHome = path.join(dir, "state");

        // 1. Bare waiter.lock proves unclaimed watch only; claiming session ignores it until ended.
        yield* Effect.gen(function* () {
          const leases = yield* Leases;
          const presence = yield* Presence;
          const sessions = yield* Sessions;
          const home = yield* StateHome;

          const pBare = yield* initPage(path.join(dir, "bare"), BASE_PAGE);
          const bare = yield* holdLease(path.join(pBare, WAITER_LOCK));
          assert.isTrue((yield* presence.presence(pBare, [])).listening);
          yield* claimSession(pBare, { id: "harness-owner" });
          assert.isFalse(
            yield* leases.leaseSpeaksHere(
              home.sessionLeasePath("harness-owner", "wait"),
            ),
          );
          assert.isFalse((yield* presence.presence(pBare, [])).listening);
          yield* sessions.endSession("harness-owner");
          assert.isTrue((yield* presence.presence(pBare, [])).listening);
          yield* bare.release;
        }).pipe(
          Effect.provide(
            makeAgentTestLayer(envFor("claude-code", stateHome, "harness-owner")),
          ),
        );

        // 2. Stop holds only where nothing will watch.
        yield* Effect.gen(function* () {
          const claims = yield* Claims;
          const p = yield* initPage(path.join(dir, "watch-rules"), BASE_PAGE);
          yield* claimSession(p, { id: "s1" });
          assert.strictEqual(yield* hook("claude-code", "Stop", "s1"), "");

          yield* claimSession(p, { id: "s1", harness: "codex" });
          const blocked = JSON.parse(yield* hook("codex", "Stop", "s1")) as {
            decision: string;
            reason: string;
          };
          assert.strictEqual(blocked.decision, "block");
          assert.include(blocked.reason, "no delivery adapter");
          assert.include(blocked.reason, p);

          assert.strictEqual(
            yield* hook("codex", "Stop", "s1", { stop_hook_active: true }),
            "",
          );
          yield* claimSession(p, {
            id: "s1",
            harness: "embedded",
            appServerPid: process.pid,
          });
          assert.strictEqual(yield* hook("codex", "Stop", "s1"), "");
          yield* claims.remove(p);
          assert.strictEqual(yield* hook("codex", "Stop", "s1"), "");
          yield* claimSession(p, { id: "s2", harness: "codex" });
          assert.strictEqual(yield* hook("codex", "Stop", "s1"), "");
        }).pipe(
          Effect.provide(makeAgentTestLayer(envFor("claude-code", stateHome, "s1"))),
        );

        // 3. Multi-page debt carries one shared ANSWER_INSTRUCTION after both page lines.
        yield* Effect.gen(function* () {
          const pA = yield* initPage(path.join(dir, "dedup-a"), BASE_PAGE);
          const pB = yield* initPage(path.join(dir, "dedup-b"), BASE_PAGE);
          for (const [p, cid] of [
            [pA, "c1"],
            [pB, "c2"],
          ] as const) {
            yield* claimSession(p, { id: "s-dedup", harness: "pi" });
            yield* appendComment(p, "look", cid);
            yield* receiveLatest(p, "s-dedup");
          }
          const reason = (yield* piStop("s-dedup"))!;
          assert.strictEqual(
            reason,
            [
              "Leaf needs attention:",
              `- ${pA}: 1 acknowledged user update with no answer (\`leaf thread reply ${answerRef(pA, "c1", "s-dedup")}\`).`,
              `- ${pB}: 1 acknowledged user update with no answer (\`leaf thread reply ${answerRef(pB, "c2", "s-dedup")}\`).`,
              "",
              ANSWER_INSTRUCTION,
            ].join("\n"),
          );
        }).pipe(Effect.provide(makeAgentTestLayer(envFor("pi", stateHome, "s-dedup"))));

        // 4. Preview exempts watcher (even with corrupt preview file), still holds for user comments.
        yield* Effect.gen(function* () {
          const p = yield* initPage(path.join(dir, "preview"), BASE_PAGE);
          yield* claimSession(p, { id: "s-prev", harness: "codex" });
          assert.include(
            JSON.parse(yield* hook("codex", "Stop", "s-prev")).reason,
            "no delivery adapter",
          );

          const previewBase = path.join(p, PREVIEW_FILE);
          yield* PREVIEW.write(previewBase, {
            example: "triage-board",
            checkout: "leaf",
            interaction: "user",
            started: "2026-09-01T10:00:00+00:00",
            input: { source: "triage-board", authored: "leaf" },
          });
          assert.strictEqual(yield* hook("codex", "Stop", "s-prev"), "");
          yield* fs.writeFileString(PREVIEW.file(previewBase, path), "{not json");
          assert.strictEqual(yield* hook("codex", "Stop", "s-prev"), "");

          yield* claimSession(p, { id: "s-prev", harness: "pi" });
          yield* appendComment(p, "is this right?");
          const ctx = JSON.parse(yield* hook("pi", "UserPromptSubmit", "s-prev"))
            .hookSpecificOutput.additionalContext as string;
          assert.strictEqual(
            (inlineDelivery(ctx)![0]["batches"] as ReadonlyArray<{ page: string }>)[0]!
              .page,
            p,
          );
          assert.notInclude(ctx, "no watcher");
          const stopReason = (yield* piStop("s-prev"))!;
          assert.include(stopReason, `${p}: 1 acknowledged user update with no answer`);
          assert.notInclude(stopReason, "no watcher");
        }).pipe(Effect.provide(makeAgentTestLayer(envFor("pi", stateHome, "s-prev"))));

        // 5. Stop guard survives a page whose layer.json cannot be composed.
        yield* Effect.gen(function* () {
          const home = yield* StateHome;
          const p = yield* initPage(path.join(dir, "broken-layer"), BASE_PAGE);
          yield* claimSession(p, { id: "s-broken", harness: "pi" });
          const lease = yield* holdLease(home.sessionLeasePath("s-broken", "wait"));
          const asked = yield* appendComment(p, "why B?");
          yield* receiveLatest(p, "s-broken");
          yield* writeJsonFile(path.join(p, "layer.json"), {
            format: `leaf-layer/${KERNEL_PROTOCOL}`,
            packages: ["default", "./moved-package"],
          });
          assert.isDefined(yield* readPageCandidate(p).pipe(Effect.flip));
          assert.include((yield* piStop("s-broken"))!, asked.id);
          yield* lease.release;
        }).pipe(
          Effect.provide(makeAgentTestLayer(envFor("pi", stateHome, "s-broken"))),
        );

        // 6. Revision restating a picked option reopens hold (vs unrewritten control).
        for (const rewritten of [true, false]) {
          const sid = `s-restate-${String(rewritten)}`;
          yield* Effect.gen(function* () {
            const home = yield* StateHome;
            const page = yield* initPage(
              path.join(dir, `restate-${String(rewritten)}`),
              BASE_PAGE,
            );
            yield* declareOnPage(page, "lf-options", (decl) => {
              (
                decl["attributes"] as { properties: Record<string, unknown> }
              ).properties["resolves"] = { type: "string" };
            });
            yield* stampHtml(
              page,
              BASE_PAGE.replace(
                PAGE_GROUP,
                '<lf-options id="picks" resolves="which">',
              ).replace(
                '<lf-option id="flag-first" label="Flag first">',
                '<lf-option id="flag-first" label="Flag first" selected>',
              ),
              "v1",
            );
            yield* claimSession(page, { id: sid, harness: "pi" });
            const lease = yield* holdLease(home.sessionLeasePath(sid, "wait"));
            const asked = yield* appendEvent(page, {
              kind: "comment",
              id: "which",
              author: "user",
              revision: 2,
              text: "which of these?",
              anchor: { element: "picks" },
            });
            const pick = yield* appendAction(
              page,
              "picks",
              "choose",
              { value: ["flag-first"] },
              { answered: true, revision: 2 },
            );
            yield* taskDone(page, pick.id);
            yield* appendRawRecord(page, {
              kind: "version",
              author: "agent",
              version: 2,
              revision: 3,
              text: rewritten ? "rewrote the first option" : "tidied prose",
              attention: false,
              ...(rewritten ? { restated: ["flag-first"] } : {}),
            });
            yield* receiveLatest(page, sid);

            const reason = yield* piStop(sid);
            if (rewritten) assert.include(reason ?? "", answerRef(page, asked.id, sid));
            else assert.isNull(reason);
            yield* lease.release;
          }).pipe(Effect.provide(makeAgentTestLayer(envFor("pi", stateHome, sid))));
        }
      }).pipe(Effect.scoped, Effect.provide(BunServices.layer)),
  );

  it.live(
    "comments, follow-ups, reactions (--no-reply), started moves, thread moves+messages, resolves, and hosted starts",
    () =>
      withAgentEnv(
        { prefix: "leaf-stop-turns-", harness: "pi", sid: "s1" },
        testCommentAndTurnLifecycles,
      ),
  );

  it.live(
    "page close over unread/owed/reports, queued vs opened moves, lock-race close, and Codex reply ref recovery",
    () =>
      Effect.gen(function* () {
        const fs = yield* FileSystem.FileSystem;
        const path = yield* Path.Path;
        const dir = yield* fs.makeTempDirectoryScoped({ prefix: "leaf-stop-close-" });
        const stateHome = path.join(dir, "state");

        // 1. `page close` refuses unacked comment, acked unanswered comment, and unacked agent report.
        yield* Effect.gen(function* () {
          const claims = yield* Claims;
          const delivery = yield* Delivery;
          const sessions = yield* Sessions;
          const thread = yield* Thread;

          const p = yield* initPage(path.join(dir, "close"), BASE_PAGE);
          yield* claimSession(p, { id: "s1" });
          const comment = yield* appendComment(p, "hi");
          const unreadErr = yield* closeError(p);
          assert.include(unreadErr, "1 event not acknowledged");
          assert.include(unreadErr, "Leaf's hook puts them in your context");
          assert.deepStrictEqual(
            (yield* claims.held("s1")).map((r) => r.claim.page),
            [p],
          );

          const waited = yield* cmdWait(p);
          assert.strictEqual(waited.exitCode, 0);
          assert.isDefined(waited.delivery);
          yield* sessions.promptTurn("s1");
          yield* delivery.cmdDeliveryAck(
            String((waited.delivery as { id: string }).id),
          );
          assert.include(
            yield* closeError(p),
            "1 acknowledged user update with no answer",
          );
          assert.deepStrictEqual(
            (yield* claims.held("s1")).map((r) => r.claim.page),
            [p],
          );

          yield* thread.postAnswer(answerRef(p, comment.id, "s1"), {
            text: "ok",
            done: true,
          });
          yield* cmdClose(p);
          assert.deepStrictEqual(yield* claims.held("s1"), []);
          assert.strictEqual(yield* hook("claude-code", "Stop", "s1"), "");

          yield* claimSession(p, { id: "s1" });
          const report = yield* appendRawRecord(p, {
            kind: "report",
            author: "agent",
            widget: "t1",
            meaning: { scope: "page", unit: "t1", depends: ["t1"] },
            verb: "status",
            detail: { value: "review" },
            revision: 1,
            attention: true,
          });
          assert.include(yield* closeError(p), "1 event not acknowledged");
          yield* sessions.promptTurn("s1");
          const repPayload = yield* withPageTransaction(p, {}, (t) =>
            delivery
              .batchData(p, t, [report])
              .pipe(Effect.flatMap((b) => delivery.recordDelivery([b]))),
          );
          yield* delivery.cmdDeliveryAck(repPayload.id);
          yield* cmdClose(p);
        }).pipe(
          Effect.provide(
            makeAgentTestLayer(
              envFor("claude-code", stateHome, "s1", {
                LEAF_DELIVERS: String(process.pid),
              }),
            ),
          ),
        );

        // 2. Queued vs opened moves: Stop and `page close` agree on both.
        yield* Effect.gen(function* () {
          const delivery = yield* Delivery;
          const p = yield* initPage(path.join(dir, "queued-move"), BASE_PAGE);
          yield* claimSession(p, { id: "s-qm", harness: "pi" });
          const c = yield* appendComment(p, "one more thing");
          const pickup = (phase: "queued" | "opened") =>
            withPageTransaction(p, {}, (t) =>
              delivery.receiveBatch(
                t,
                { events: [{ id: c.id, seq: c.seq }] },
                "s-qm",
                true,
                (m) => delivery.recordPickup(t, m, { phase, session: "s-qm" }),
              ),
            );
          yield* pickup("queued");
          assert.notInclude((yield* piStop("s-qm")) ?? "", "acknowledged");
          yield* cmdClose(p);
          yield* claimSession(p, { id: "s-qm", harness: "pi" });
          yield* pickup("opened");
          assert.include(
            (yield* piStop("s-qm"))!,
            "1 acknowledged user update with no answer",
          );
          assert.include(
            yield* closeError(p),
            "1 acknowledged user update with no answer",
          );
        }).pipe(Effect.provide(makeAgentTestLayer(envFor("pi", stateHome, "s-qm"))));

        // 3. Lock-atomic close-vs-event race: event appended under lock prevents close.
        const pRace = yield* canonicalPath(path.join(dir, "close-race"));
        const eventsPath = path.join(pRace, EVENTS_FILE);
        const spy = yield* makeSpyFileLock;
        yield* Effect.gen(function* () {
          const claims = yield* Claims;
          yield* initPage(pRace, BASE_PAGE);
          yield* claimSession(pRace, { id: "s-race" });
          const lock = yield* holdLock(eventsPath);
          spy.arm(eventsPath);
          const closing = yield* Effect.forkChild(cmdClose(pRace).pipe(Effect.result));
          yield* Deferred.await(spy.entered);
          spy.arm(null);
          yield* fs.writeFileString(
            eventsPath,
            `${JSON.stringify({ kind: "comment", id: "c-race", seq: 2, ts: "2026-12-24T12:00:00Z", author: "user", revision: 1, text: "one last thing", attention: true })}\n`,
            { flag: "a" },
          );
          yield* lock.release;
          const res = yield* Fiber.join(closing);
          assert.strictEqual(res._tag, "Failure");
          if (res._tag === "Failure") {
            assert.instanceOf(res.failure, RefusedError);
            assert.include(res.failure.reason, "1 event not acknowledged");
            assert.include(res.failure.reason, "Leaf's hook puts them in your context");
          }
          assert.isNotNull(yield* claims.read(pRace));
        }).pipe(
          Effect.provide(
            makeAgentTestLayer(envFor("claude-code", stateHome, "s-race"), {
              fileLockLayer: spy.layer,
            }),
          ),
        );

        // 4. Codex Stop reminder recovers exact reply address across handoff, lost-pointer, and newest-in-thread.
        for (const history of [
          "handoff",
          "lost-pointer",
          "newest-in-thread",
        ] as const) {
          const sid = `codex-${history}`;
          yield* Effect.gen(function* () {
            const sessions = yield* Sessions;
            const home = yield* StateHome;
            const delivery = yield* Delivery;
            const thread = yield* Thread;
            const presence = yield* Presence;

            const pCx = yield* initPage(path.join(dir, `cx-${history}`), BASE_PAGE);
            yield* claimSession(pCx, { id: sid, harness: "codex" });
            yield* sessions.promptTurn(sid, "active");
            const waitL = yield* holdLease(home.sessionLeasePath(sid, "wait"));
            const adapterL = yield* holdLease(home.sessionLeasePath(sid, "adapter"));

            let latest = yield* appendComment(pCx, "why here?");
            if (history === "newest-in-thread")
              latest = yield* appendUserReply(pCx, latest.id, "and when?");

            let originalId: string | undefined;
            if (history === "lost-pointer") {
              yield* receiveLatest(pCx, sid);
            } else {
              yield* claimSession(pCx, { id: "prior", harness: "embedded" });
              yield* sessions.openTurn("prior");
              const orig = yield* withPageTransaction(pCx, {}, (t) =>
                delivery.deliverable(t).pipe(
                  Effect.flatMap((items) => delivery.batchData(pCx, t, items)),
                  Effect.flatMap((b) => delivery.recordDelivery([b])),
                ),
              );
              originalId = orig.id;
              yield* delivery.receive(orig, "prior", { unseen: true });
              yield* claimSession(pCx, { id: sid, harness: "codex" });
            }

            const cursor = acknowledged(yield* readEvents(pCx));
            yield* sessions.promptTurn(sid, "active");
            const reason = (
              JSON.parse(yield* hook("codex", "Stop", sid, { turn_id: "active" })) as {
                reason: string;
              }
            ).reason;

            let ref: string;
            if (history === "lost-pointer") {
              ref = /`leaf thread reply (\S+)`/.exec(reason)![1]!;
              const ts = (yield* cmdPageState(pCx, latest.id)) as ThreadPageState;
              assert.isTrue(ts.content.some((m) => m["text"] === latest["text"]));
            } else {
              const envObj = inlineDelivery(reason)![0];
              const reread = yield* delivery.readDelivery(String(envObj["id"]));
              assert.deepStrictEqual(envObj, {
                ...presented({
                  id: reread.id,
                  batches: reread.batches.map((b) => ({ ...b })),
                }),
              });
              assert.notStrictEqual(envObj["id"], originalId);
              const ev0 = (
                envObj["batches"] as ReadonlyArray<{
                  events: ReadonlyArray<{
                    id: string;
                    text: string;
                    answer: { ref: string };
                  }>;
                }>
              )[0]!.events[0]!;
              assert.deepStrictEqual([ev0.id, ev0.text], [latest.id, latest["text"]]);
              ref = ev0.answer.ref;
            }
            assert.strictEqual(acknowledged(yield* readEvents(pCx)), cursor);
            yield* thread.postAnswer(ref, { text: "Here, next week.", done: true });
            assert.deepStrictEqual(
              (yield* presence.readWork(pCx, yield* readEvents(pCx))).work.answers,
              [],
            );
            yield* sessions.promptTurn(sid, "active");
            assert.strictEqual(
              yield* hook("codex", "Stop", sid, { turn_id: "active" }),
              "",
            );
            yield* adapterL.release;
            yield* waitL.release;
          }).pipe(Effect.provide(makeAgentTestLayer(envFor("codex", stateHome, sid))));
        }
      }).pipe(Effect.scoped, Effect.provide(BunServices.layer)),
  );

  it.live(
    "page-pick `task status done` settlement matrix (draft, pick, preselected, removed, undo, words, multi-choice, queue board)",
    () =>
      withAgentEnv(
        { prefix: "leaf-stop-picks-", harness: "pi", sid: "s1" },
        testPagePickSettlementMatrix,
      ),
  );
});
