/**
 * Contract tests for reading a thread (`leaf page state PAGE ID`), thread
 * summaries, summary hints, and delivery thread digests.
 */
import { assert, describe, it } from "@effect/vitest";
import { Effect } from "effect";
import { cmdPageState, type ThreadPageState } from "../commands/page-state";
import { type EventRecord, readPageLog } from "../records/events";
import { appendEvent } from "../records/test-helpers";
import { withPageTransaction } from "../records/transaction";
import { Delivery } from "./delivery";
import { HookTransport } from "./hook-transport";
import { Thread } from "./thread";
import {
  type AgentsEnvCtx,
  act,
  cli,
  cliOk,
  initClaimedPage,
  initTestPage,
  pageState,
  readServedView,
  say,
  sessionEnv,
  withAgentsEnv,
} from "./thread-fork-test-helpers";

const threadState = (pageDir: string, threadId: string) =>
  cmdPageState(pageDir, threadId).pipe(Effect.map((s) => s as ThreadPageState));

const digestFor = (pageDir: string, event: EventRecord, whole = false) =>
  Effect.gen(function* () {
    const batch = yield* (yield* Delivery).batchData(
      pageDir,
      (yield* readPageLog(pageDir))!,
      [event],
      { whole },
    );
    assert.strictEqual(batch.threads.length, 1);
    return batch.threads[0]!;
  });

const browserThread = (pageDir: string) =>
  readServedView(pageDir).pipe(Effect.map((v) => v.thread.threads[0]!));

const receiveThrough = (pageDir: string, throughSeq: number) =>
  Effect.gen(function* () {
    const delivery = yield* Delivery;
    const payload = yield* withPageTransaction(pageDir, {}, (txn) =>
      Effect.gen(function* () {
        const items = (yield* delivery.deliverable(txn)).filter(
          (e) => e.seq <= throughSeq,
        );
        return yield* delivery.recordDelivery([
          yield* delivery.batchData(pageDir, txn, items),
        ]);
      }),
    );
    yield* delivery.receiveDelivery(payload);
  });

const testPaginationAndViewing = Effect.fnUntraced(function* ({
  dir,
  env,
}: AgentsEnvCtx) {
  const page = yield* initTestPage(dir, "page");
  const root = yield* say(page, "user", "one", { id: "selected" });
  const m2 = yield* say(page, "agent", "two", { parent: root.id });
  const m3 = yield* say(page, "user", "three", { parent: m2.id });
  yield* say(page, "user", "else", { id: "neighbor" });

  const firstRes = yield* cli(["page", "state", page, root.id, "--limit", "2"], env);
  assert.strictEqual(firstRes.exitCode, 0, firstRes.stderr || firstRes.stdout);
  assert.notInclude(firstRes.stdout, "neighbor");
  const first = JSON.parse(firstRes.stdout) as ThreadPageState;
  assert.strictEqual(first.thread.id, root.id);
  assert.isUndefined((first as Record<string, unknown>)["threads"]);
  assert.deepStrictEqual(
    first.content.map((c) => [c["message"], c["author"], c["ts"]]),
    [
      [root.id, "user", root.ts],
      [m2.id, "agent", m2.ts],
    ],
  );
  assert.strictEqual(first.content[1]!["parent"], root.id);
  const ans0 = first.activity.answers[0]!.answer;
  assert.deepStrictEqual(
    { kind: ans0.kind, parent: ans0.parent, responds: ans0.responds },
    { kind: "reply", parent: m3.id, responds: m3.id },
  );
  const secondSeq = (first.content[1]!["source"] as { seq: number }).seq;
  assert.strictEqual(first.history.next_after, secondSeq);

  const second = yield* cliOk<ThreadPageState>(
    ["page", "state", page, root.id, "--after", String(secondSeq), "--limit", "2"],
    env,
  );
  assert.deepStrictEqual(
    second.content.map((c) => [c["message"], c["author"], c["parent"]]),
    [[m3.id, "user", m2.id]],
  );
  assert.isNull(second.history.next_after);

  // Later readings of a page thread preserve `viewing` on the opening message.
  const viewed = yield* say(page, "user", "Drop this one", {
    viewing: ["results"],
  });
  const ans = yield* say(page, "agent", "Gone.", { parent: viewed.id });
  const latest = yield* say(page, "user", "Thanks", { parent: ans.id });
  const digest = yield* digestFor(page, latest);
  const state = yield* threadState(page, viewed.id);
  assert.isNull(digest["anchor"]);
  assert.deepStrictEqual(
    (digest["messages"] as ReadonlyArray<Record<string, unknown>>)[0]!["viewing"],
    ["results"],
  );
  assert.deepStrictEqual(state.content[0]!["viewing"], ["results"]);
});

const testSummaryAdmissionAndReplacement = Effect.fnUntraced(function* ({
  dir,
  stateHome,
  env,
}: AgentsEnvCtx) {
  const thread = yield* Thread;
  const page = yield* initClaimedPage(dir, "page");

  const root = yield* say(page, "user", "one");
  const reaction = yield* appendEvent(page, {
    kind: "reply",
    author: "user",
    parent: root.id,
    emoji: "👍",
  });
  const second = yield* say(page, "user", "two", { parent: root.id });
  const third = yield* say(page, "user", "three", { parent: second.id });
  const neighbor = yield* say(page, "user", "elsewhere");
  const undoneReaction = yield* appendEvent(page, {
    kind: "reply",
    author: "user",
    parent: third.id,
    emoji: "👍",
  });
  yield* appendEvent(page, {
    kind: "undo",
    author: "user",
    undoes: undoneReaction.id,
  });

  const refusedCodes = yield* Effect.forEach(
    [
      [second.id, root.id],
      [root.id, neighbor.id],
      [third.id, undoneReaction.id],
    ] as const,
    ([from, through]) =>
      cli(
        [
          "thread",
          "summarize",
          page,
          "--from",
          from,
          "--through",
          through,
          "--text",
          "X",
        ],
        env,
      ).pipe(
        Effect.map((r) => {
          assert.notStrictEqual(r.exitCode, 0);
          return (JSON.parse(r.stdout) as { findings: [{ code: string }] }).findings[0]
            .code;
        }),
      ),
    { concurrency: "unbounded" },
  );
  assert.deepStrictEqual(refusedCodes, [
    "summary-order",
    "summary-endpoints",
    "summary-endpoints",
  ]);

  assert.isNotNull(yield* thread.cmdSummarize(page, second.id, second.id, "One."));
  assert.strictEqual(
    (yield* thread.cmdSummarize(page, second.id, third.id, "Two."))!["through"],
    third.id,
  );
  const accepted = (yield* thread.cmdSummarize(
    page,
    root.id,
    second.id,
    "The first exchange.",
  ))!;
  assert.deepStrictEqual(
    [
      accepted.kind,
      accepted["thread"],
      accepted["from"],
      accepted["through"],
      accepted["text"],
    ],
    ["summary", root.id, root.id, second.id, "The first exchange."],
  );

  const [projected] = (yield* threadState(page, root.id)).thread.summaries ?? [];
  assert.strictEqual(projected!.id, accepted.id);
  assert.deepStrictEqual(projected!.covers, [root.id, reaction.id, second.id]);
  const served = yield* browserThread(page);
  assert.deepStrictEqual(
    served.msgs.map((m) => m.id),
    [root.id, reaction.id, second.id, third.id],
  );
  assert.deepStrictEqual(served.summaries as ReadonlyArray<unknown>, [projected]);

  // Agent edit under summary leaves summary standing and names it.
  const editPage = yield* initTestPage(dir, "edit-page");
  const askCache = yield* say(editPage, "user", "Which cache?");
  const cacheReply = yield* say(editPage, "agent", "LRU, capped at 100.", {
    parent: askCache.id,
  });
  const sum = (yield* thread.cmdSummarize(
    editPage,
    askCache.id,
    cacheReply.id,
    "Settled on LRU.",
  ))!;
  const [finding] = (yield* cliOk<{
    findings: ReadonlyArray<{ code: string; severity: string; text: string }>;
  }>(
    ["thread", "edit", editPage, cacheReply.id, "--text", "LRU, capped at 1,000."],
    sessionEnv(stateHome, "s-edit-unclaimed"),
  )).findings;
  assert.deepStrictEqual(
    [finding!.code, finding!.severity],
    ["edit-under-summary", "advice"],
  );
  assert.include(finding!.text, sum.id);
  assert.include(finding!.text, "leaf thread summarize");
  assert.deepStrictEqual(
    ((yield* threadState(editPage, askCache.id)).thread.summaries ?? []).map(
      (s) => s.text,
    ),
    ["Settled on LRU."],
  );

  // Reverse-written folds stand in message order; bridging replaces both and never resurrects them.
  const foldPage = yield* initTestPage(dir, "fold-page");
  const r0 = yield* say(foldPage, "user", "Plan the rollout.");
  const f1 = yield* say(foldPage, "agent", "Two regions first.", { parent: r0.id });
  const f2 = yield* say(foldPage, "user", "Which two?", { parent: r0.id });
  const f3 = yield* say(foldPage, "agent", "East and west.", { parent: r0.id });
  const ranges = () =>
    threadState(foldPage, r0.id).pipe(
      Effect.map((s) => (s.thread.summaries ?? []).map((x) => x.covers)),
    );
  yield* thread.cmdSummarize(foldPage, f2.id, f3.id, "Recap.");
  yield* thread.cmdSummarize(foldPage, r0.id, f1.id, "Recap.");
  assert.deepStrictEqual(yield* ranges(), [
    [r0.id, f1.id],
    [f2.id, f3.id],
  ]);
  yield* thread.cmdSummarize(foldPage, f1.id, f2.id, "Bridge.");
  assert.deepStrictEqual(yield* ranges(), [[f1.id, f2.id]]);
  yield* thread.cmdSummarize(foldPage, f1.id, f1.id, "Shrink.");
  assert.deepStrictEqual(yield* ranges(), [[f1.id]]);
});

const testEmptyFold = (label: string | undefined) =>
  Effect.fnUntraced(function* ({ dir, env }: AgentsEnvCtx) {
    const thread = yield* Thread;
    const page = yield* initTestPage(dir, "page");
    const root = yield* say(page, "user", "Fix the layout.");
    const reply = yield* say(page, "agent", "Checking the label row.", {
      parent: root.id,
    });

    const noneErr = yield* thread
      .cmdSummarize(page, root.id, reply.id, undefined)
      .pipe(Effect.flip);
    assert.include(noneErr.message, "--text ''");

    const base = [
      "thread",
      "summarize",
      page,
      "--from",
      root.id,
      "--through",
      reply.id,
      ...(label !== undefined ? ["--label", label] : []),
    ];
    const missing = yield* cli(base, env);
    assert.notStrictEqual(missing.exitCode, 0);
    assert.include(missing.stdout + missing.stderr, "empty text");

    const event = yield* cliOk([...base, "--text", ""], env);
    assert.strictEqual(event["text"], "");
    if (label === undefined) assert.notProperty(event, "label");
    else assert.strictEqual(event["label"], label);

    const state = yield* threadState(page, root.id);
    const served = yield* browserThread(page);
    assert.deepStrictEqual(served.summaries, state.thread.summaries ?? []);
    const s0 = served.summaries[0]!;
    assert.deepStrictEqual(
      [s0.label, s0.text, s0.covers],
      [label, "", [root.id, reply.id]],
    );
    assert.deepStrictEqual(
      served.msgs.map((m) => m.text),
      ["Fix the layout.", "Checking the label row."],
    );

    const emptyErr = yield* thread
      .postReply(page, { parent: root.id, responds: root.id }, { text: "" })
      .pipe(Effect.flip);
    assert.include(emptyErr.message, "empty text");
  });

const testHintsAndDigests = Effect.fnUntraced(function* ({ dir }: AgentsEnvCtx) {
  const thread = yield* Thread;

  // 1. Passes over ephemeral progress and leaves newest exchange whole.
  const p1 = yield* initTestPage(dir, "pass-progress");
  const r1 = yield* say(p1, "user", "x".repeat(1000));
  yield* say(p1, "agent", "Checking details.", { parent: r1.id, ephemeral: true });
  yield* say(p1, "agent", "y".repeat(1000), { parent: r1.id });
  yield* say(p1, "agent", "Checking details.", { parent: r1.id, ephemeral: true });
  const said: Array<EventRecord> = [];
  for (let i = 0; i < 4; i += 1) {
    said.push(yield* say(p1, "user", "Next?", { parent: r1.id }));
  }
  const d1 = yield* digestFor(p1, said.at(-1)!);
  assert.deepStrictEqual(d1["summaries"], []);
  assert.deepStrictEqual(d1["summary_hint"], { from: r1.id, through: said[1]!.id });

  // 2. Mid-thread progress does not split earlier discussion into runs.
  const p2 = yield* initTestPage(dir, "no-older-run");
  const r2 = yield* say(p2, "user", "Plan the rollout.");
  const spoken: Array<EventRecord> = [
    r2,
    yield* say(p2, "agent", "First pass.", { parent: r2.id }),
  ];
  yield* say(p2, "agent", "Checking the config.", { parent: r2.id, ephemeral: true });
  for (let n = 0; n < 8; n += 1) {
    spoken.push(
      yield* say(p2, n % 2 === 1 ? "user" : "agent", `Detail ${n}.`, { parent: r2.id }),
    );
  }
  assert.deepStrictEqual((yield* digestFor(p2, spoken.at(-1)!))["summary_hint"], {
    from: r2.id,
    through: spoken.at(-3)!.id,
  });

  // 3. Repeated hints extend only the adjacent fold, leaving intermediate question visible.
  const p3 = yield* initTestPage(dir, "adjacent-fold");
  const r3 = yield* say(p3, "user", "The release.");
  const q3 = yield* say(p3, "agent", "Who should approve it?", { parent: r3.id });
  const dec3 = yield* say(p3, "agent", "Launch on Friday.", { parent: r3.id });
  yield* thread.cmdSummarize(p3, r3.id, r3.id, "Release.");
  yield* thread.cmdSummarize(p3, dec3.id, dec3.id, "Friday.");
  for (let pass = 0; pass < 2; pass += 1) {
    const later: Array<EventRecord> = [];
    for (const author of ["user", "agent", "user", "agent", "user", "agent"] as const) {
      later.push(yield* say(p3, author, "Next?", { parent: r3.id }));
    }
    const d3 = yield* digestFor(p3, later.at(-1)!);
    const sums = d3["summaries"] as ReadonlyArray<{
      covers: ReadonlyArray<string>;
      from: string;
    }>;
    assert.deepStrictEqual(sums[0]!.covers, [r3.id]);
    assert.strictEqual(sums[1]!.from, dec3.id);
    assert.strictEqual((d3["messages"] as ReadonlyArray<{ id: string }>)[0]!.id, q3.id);
    const hint = d3["summary_hint"] as { from: string; through: string };
    assert.deepStrictEqual(hint, { from: dec3.id, through: later.at(-3)!.id });
    yield* thread.cmdSummarize(p3, hint.from, hint.through, "Schedule.");
  }

  // 4. Thread digest drops superseded progress & summarized messages, pins acted widget, keeps whole=true intact.
  const p4 = yield* initTestPage(dir, "digest-elide");
  const r4 = yield* say(p4, "user", "Open question");
  const widgetMsg = yield* say(
    p4,
    "agent",
    'Pick one:\n\n<lf-options id="pick"><lf-option id="a" label="A"><strong>A</strong></lf-option></lf-options>',
    { parent: r4.id, revision: 1 },
  );
  const superseded = yield* say(p4, "agent", "Working on step 1.", {
    parent: r4.id,
    ephemeral: true,
  });
  const answered = yield* say(p4, "agent", "Step 1 done.", { parent: r4.id });
  const followUp = yield* say(p4, "user", "What about step 2?", { parent: r4.id });
  const standing = yield* say(p4, "agent", "Working on step 2.", {
    parent: r4.id,
    ephemeral: true,
  });
  yield* act(p4, "pick", "choose", { value: ["a"] });
  yield* thread.cmdSummarize(p4, r4.id, answered.id, "Initial discussion and pick.");
  const newest = yield* say(p4, "user", "Still going?", { parent: r4.id });

  const d4 = yield* digestFor(p4, newest);
  const shownIds = (d4["messages"] as ReadonlyArray<{ id: string }>).map((m) => m.id);
  assert.notInclude(shownIds, superseded.id);
  assert.notInclude(shownIds, r4.id);
  assert.notInclude(shownIds, answered.id);
  assert.includeMembers(shownIds, [widgetMsg.id, followUp.id, standing.id]);
  assert.strictEqual((d4["elided"] as { messages: number }).messages, 2);

  const wholeIds = new Set(
    (
      (yield* digestFor(p4, newest, true))["messages"] as ReadonlyArray<{ id: string }>
    ).map((m) => m.id),
  );
  assert.isTrue(
    wholeIds.has(r4.id) && wholeIds.has(superseded.id) && wholeIds.has(answered.id),
  );
});

const testSuggestionThresholds = (
  olderTexts: ReadonlyArray<string>,
  suggested: boolean,
) =>
  Effect.fnUntraced(function* ({ dir }: AgentsEnvCtx) {
    const hookTransport = yield* HookTransport;
    const delivery = yield* Delivery;
    const thread = yield* Thread;
    const page = yield* initClaimedPage(dir, "page");

    const root = yield* say(page, "user", olderTexts[0]!);
    const older: Array<EventRecord> = [root];
    for (let i = 1; i < olderTexts.length; i += 1) {
      older.push(
        yield* say(page, i % 2 === 1 ? "agent" : "user", olderTexts[i]!, {
          parent: root.id,
        }),
      );
    }
    const updates: Array<EventRecord> = [];
    for (let i = 0; i < 2; i += 1) {
      updates.push(
        yield* say(page, "agent", "Checking details.".repeat(100), {
          parent: root.id,
          ephemeral: true,
        }),
      );
    }
    const previous = yield* say(
      page,
      "agent",
      "The newest exchange stays readable.".repeat(100),
      { parent: root.id },
    );
    yield* receiveThrough(page, previous.seq);
    assert.isFalse(
      (yield* hookTransport.readPlans("s1"))[0].some((p) => p.batch !== null),
    );

    const current = yield* say(page, "user", "What do you recommend now?".repeat(100), {
      parent: root.id,
    });
    const batch = (yield* hookTransport.readPlans("s1"))[0][0]!.batch!;
    assert.deepStrictEqual(
      batch.events.map((e) => e["id"]),
      [current.id],
    );
    const [digest] = batch.threads;
    const msgs = digest!["messages"] as ReadonlyArray<Record<string, unknown>>;
    assert.isFalse(msgs.some((m) => m["ephemeral"]));
    for (const u of updates) assert.isFalse(msgs.some((m) => m["id"] === u.id));

    assert.strictEqual("summary_hint" in digest!, suggested);
    if (suggested) {
      assert.deepStrictEqual(digest!["summary_hint"], {
        from: older[0]!.id,
        through: older.at(-1)!.id,
      });
      const handlingKeys = batch.events[0]!["handling"] as ReadonlyArray<string>;
      assert.isTrue(
        handlingKeys.some((k) => (batch.handling[k] ?? "").includes("summary_hint")),
      );
    }

    const recorded = yield* delivery.recordDelivery([batch]);
    yield* delivery.cmdDeliveryAck(recorded.id);
    yield* thread.postReply(
      page,
      { parent: current.id, responds: current.id },
      { text: "Proceed with the rollout.", done: true },
    );
    const [plansAfter] = yield* hookTransport.readPlans("s1");
    assert.isFalse(plansAfter.some((p) => p.batch !== null));
    assert.deepStrictEqual(plansAfter[0]!.owed, []);
    assert.deepStrictEqual((yield* pageState(page)).activity.answers, []);
  });

describe("agents/thread-reading contracts", () => {
  it.live("paginates thread state exactly, isolates neighbors, and keeps viewing", () =>
    withAgentsEnv("leaf-tr-page-", {}, testPaginationAndViewing),
  );
  it.live(
    "admits ordered summaries, replaces only overlapping folds, and leaves agent edits standing",
    () =>
      withAgentsEnv(
        "leaf-tr-sum-",
        { session: "s1" },
        testSummaryAdmissionAndReplacement,
      ),
  );
  it.live.each([undefined, "Previous progress messages"] as const)(
    "folds without prose only when --text '' is explicit (label=%s) and still refuses empty replies",
    (label) => withAgentsEnv("leaf-tr-empty-", { session: "s1" }, testEmptyFold(label)),
  );
  it.live(
    "summary_hint skips progress, keeps no older run above it, extends only adjacent fold, and drops folded/superseded messages from digests",
    () => withAgentsEnv("leaf-tr-hint-", { session: "s1" }, testHintsAndDigests),
  );
  it.live.each([
    {
      name: "one-message-is-too-few",
      olderTexts: ["x".repeat(2000)],
      suggested: false,
    },
    {
      name: "below-character-threshold",
      olderTexts: ["x".repeat(1000), "x".repeat(999)],
      suggested: false,
    },
    {
      name: "two-long-messages",
      olderTexts: ["x".repeat(1000), "x".repeat(1000)],
      suggested: true,
    },
    {
      name: "three-short-messages",
      olderTexts: ["Earlier.", "Earlier.", "Earlier."],
      suggested: false,
    },
    {
      name: "four-short-messages",
      olderTexts: ["Earlier.", "Earlier.", "Earlier.", "Earlier."],
      suggested: true,
    },
  ] as const)(
    "summary suggestions accompany only new input and carry handling clauses ($name)",
    ({ olderTexts, suggested }) =>
      withAgentsEnv(
        "leaf-tr-thresh-",
        { session: "s1" },
        testSuggestionThresholds(olderTexts, suggested),
      ),
  );
});
