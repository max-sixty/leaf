/**
 * Tests for Leaf's turn-end check, writer completion, stale-word fixes, repair
 * forks, prompt/skill guidance, asks/choices/reopening/passages/glosses,
 * non-waking queue, newer-turn drops, schema validation, diagnostics,
 * closed-page omission, emoji offsets, open tasks, and failed transactions.
 */
import { assert, describe, it } from "@effect/vitest";
import { DateTime, Effect, FileSystem, Option, Path, Schema } from "effect";
import { cmdClose } from "../pages/hosting";
import { activateSource } from "../records/activation";
import { type EventRecord, readEvents } from "../records/events";
import { readObservations } from "../records/observations";
import { appendEvent } from "../records/test-helpers";
import { withPageTransaction } from "../records/transaction";
import { parseSourceDocument } from "../source/html";
import { pagePassages } from "../source/passages";
import { loadRevision } from "../source/revisions";
import { EVENTS_FILE, pluginRoot } from "../storage/files";
import { queuedAgentLines } from "./agent-queue";
import { lineLook } from "./forks";
import { Hooks } from "./hooks";
import { Words, guidance, lightFork, readAnswer } from "./instructions";
import { pagePassagesText } from "./page-ops";
import { activatedLine, diffChanges, fixPage } from "./page-repair";
import { Presence } from "./presence";
import { Sessions } from "./sessions";
import { hookContext, writeServiceRecord } from "./test-helpers";
import { Thread, threadQuestions } from "./thread";
import {
  type AgentsEnvCtx,
  initClaimedPage,
  pageState,
  say,
  withAgentsEnv,
} from "./thread-fork-test-helpers";
import {
  GUIDANCE,
  PAGE_TEXT_CHARS,
  WRITING,
  budgetedPageText,
  checked,
  forkPrompt,
  pageFacts,
  pageText,
  parseWrittenThreads,
  repaired,
  written,
} from "./turn-end-check";

const caches = (group = "cache") =>
  `<lf-options id="${group}">\n` +
  `<lf-option id="${group}-lru" label="Use the LRU cache"><strong class="lf-recommended">Use the LRU cache</strong> 81% hits</lf-option>\n` +
  `<lf-option id="${group}-ttl" label="Use the TTL cache"><strong>Use the TTL cache</strong></lf-option>\n</lf-options>`;

const inWritersForm = (
  threads: ReadonlyArray<{
    readonly ask: number;
    readonly title: string;
    readonly text: string;
  }>,
) => threads.map((t) => `=== ${t.ask}: ${t.title}\n${t.text}`).join("\n\n");

type ReplyOpts = {
  readonly passage?: string;
  readonly again?: string;
  readonly choice?: string;
  readonly findings?: ReadonlyArray<Readonly<Record<string, unknown>>>;
};

const buildReply = (page: string, titles: ReadonlyArray<string>, opts?: ReplyOpts) =>
  JSON.stringify({
    asks: titles.map((title) => ({
      page,
      title,
      text:
        `${title}: which would you like?` + (opts?.choice ? `\n\n${opts.choice}` : ""),
      passage: opts?.passage ?? "",
      again: opts?.again ?? "",
      quote: title,
    })),
    findings: opts?.findings ?? [],
  });

const findingsJson = (
  page: string,
  findings: ReadonlyArray<Readonly<Record<string, unknown>>>,
) => JSON.stringify({ asks: [], findings: findings.map((f) => ({ page, ...f })) });

const runHookContext = Effect.fnUntraced(function* (
  sessionId: string,
  event: string,
  promptId = "p1",
) {
  const out: Array<string> = [];
  yield* (yield* Hooks).cmdHook(
    "claude-code",
    { hook_event_name: event, session_id: sessionId, prompt_id: promptId },
    {
      emit: (line) =>
        Effect.sync(() => {
          out.push(line);
        }),
    },
  );
  if (out.length === 0) return "";
  return hookContext(out.join("\n"));
});

const askTurnEnd = (sid = "s1") =>
  Effect.gen(function* () {
    const res = yield* (yield* Hooks).cmdFork({ session_id: sid, turn_end: true });
    assert.isNotNull(res);
    const [check] = res!["do"] as ReadonlyArray<{ request: { prompt: string } }>;
    const lc = yield* (yield* Sessions).readLifecycle(sid);
    const basis =
      lc === null || lc.turn.kind === "unstarted"
        ? { turn: null, opened: null }
        : {
            turn: lc.turn.id,
            opened:
              lc.turn.openedAt !== null ? DateTime.formatIso(lc.turn.openedAt) : null,
          };
    return { prompt: check!.request.prompt, basis };
  });

const applyAnswer = (
  sid: string,
  answerText: string,
  basis: Readonly<Record<string, unknown>>,
) =>
  Effect.gen(function* () {
    let applied = yield* checked(sid, {
      done: "check",
      basis: { kind: "check", ...basis },
      answer: answerText,
    });
    for (const step of (applied["do"] as ReadonlyArray<
      Readonly<Record<string, unknown>>
    >) ?? []) {
      if (step["do"] !== "complete") continue;
      const asks = (
        step["basis"] as {
          answer: { asks: ReadonlyArray<{ title: string; text: string }> };
        }
      ).answer.asks;
      applied = yield* written(sid, {
        basis: step["basis"],
        text: inWritersForm(
          asks.map((a, i) => ({ ask: i + 1, title: a.title, text: a.text })),
        ),
      });
    }
    return applied;
  });

const applyWrote = (
  sid: string,
  answerText: string,
  basis: Readonly<Record<string, unknown>>,
) =>
  applyAnswer(sid, answerText, basis).pipe(
    Effect.map((r) => (r["wrote"] as ReadonlyArray<Record<string, unknown>>) ?? []),
  );

const askReply = (
  page: string,
  basis: Readonly<Record<string, unknown>>,
  titles: ReadonlyArray<string>,
  opts?: ReplyOpts,
  sid = "s1",
) => applyWrote(sid, buildReply(page, titles, opts), basis);

const resolveThread = (
  page: string,
  thread: unknown,
  author: "user" | "agent" = "user",
) =>
  appendEvent(page, {
    kind: "resolve",
    author,
    ...(author === "agent" ? { agent: "Claude", session: "s1" } : {}),
    thread,
  });

const drainCtx = (sid = "s1") => runHookContext(sid, "PostToolBatch");

const readsPassages = (pageDir: string) =>
  Effect.gen(function* () {
    return pagePassagesText(
      yield* (yield* Presence).readWork(pageDir, yield* readEvents(pageDir)),
    );
  });

const testAsksPassagesGlossesAndReopening = Effect.fnUntraced(function* ({
  dir,
}: AgentsEnvCtx) {
  const fs = yield* FileSystem.FileSystem;
  const pathService = yield* Path.Path;
  const page = yield* initClaimedPage(dir, "page");
  yield* runHookContext("s1", "UserPromptSubmit");

  const q0 = yield* askTurnEnd();
  assert.include(q0.prompt, "<leaf-fork-check>");
  assert.include(q0.prompt, page);
  assert.include(
    q0.prompt,
    "Questions, what the page lists as waiting on the user:\n(none)",
  );

  // Telling-only thread under same title holds no ask.
  yield* say(page, "agent", "The suite retries each flaky test.", {
    session: "s1",
    title: "The retry limit",
  });
  const titles = ["The retry limit", "A PR for this branch"] as const;
  const wrote = yield* askReply(page, q0.basis, titles);
  for (let i = 0; i < titles.length; i += 1) {
    const r = wrote[i]!;
    const t = titles[i]!;
    assert.deepStrictEqual(
      [r["kind"], r["title"], r["text"], r["question"], r["author"], r["session"]],
      ["comment", t, `${t}: which would you like?`, true, "agent", "s1"],
    );
    assert.isTrue(!("anchor" in r) && !("by" in r));
  }
  assert.deepStrictEqual(
    (yield* pageState(page)).work_lists.questions.map((r) => r.id),
    wrote.map((r) => `message:${String(r["id"])}`),
  );

  const ctx = yield* drainCtx();
  assert.include(
    ctx,
    `Leaf's turn-end check asked the user "The retry limit" in Questions, in a new thread on ${page} as a whole,`,
  );
  assert.include(ctx, "> The retry limit: which would you like?");
  assert.include(ctx, `leaf thread resolve ${page} ${String(wrote[1]!["id"])}`);
  assert.strictEqual(yield* drainCtx(), "");

  // Agent resolves -> next fork sees closed-by-agent (capped at 120 chars) and can still ask anew.
  yield* resolveThread(page, wrote[1]!["id"], "agent");
  const q1 = yield* askTurnEnd();
  assert.include(
    q1.prompt,
    `- message:${String(wrote[1]!["id"])}, in "A PR for this branch", closed by the agent: A PR for this branch: which would you like?`,
  );
  const [reopenedTitle] = yield* askReply(page, q1.basis, ["A PR for this branch"]);
  assert.strictEqual(reopenedTitle!["title"], "A PR for this branch");
  yield* drainCtx();

  // Two ended questions in one user-opened thread stay distinguishable by their 120-char words.
  const sharedUser = yield* say(page, "user", "Check staging access");
  yield* appendEvent(page, {
    kind: "thread_title",
    author: "agent",
    agent: "Claude",
    session: "s1",
    thread: sharedUser.id,
    title: "Staging access",
  });
  const sharedA = yield* say(
    page,
    "agent",
    `Grant bucket read access? ${"a".repeat(140)}`,
    { session: "s1", parent: sharedUser.id, responds: sharedUser.id, question: true },
  );
  const sharedB = yield* say(page, "agent", "Rotate the staging API token?", {
    session: "s1",
    parent: sharedUser.id,
    question: true,
  });
  yield* resolveThread(page, sharedUser.id);
  const qShared = yield* askTurnEnd();
  assert.include(
    qShared.prompt,
    `- message:${sharedA.id}, in "Staging access", closed by the user: Grant bucket read access? ${"a".repeat(94)}\n`,
  );
  assert.include(
    qShared.prompt,
    `- message:${sharedB.id}, in "Staging access", closed by the user: Rotate the staging API token?`,
  );

  // User closes words question -> `again` reopens under its id; unknown `again` opens new thread.
  const firstId = String(wrote[0]!["id"]);
  const questionId = `message:${firstId}`;
  yield* resolveThread(page, firstId);
  const qClosed = yield* askTurnEnd();
  assert.include(
    qClosed.prompt,
    `- ${questionId}, in "The retry limit", closed by the user: The retry limit: which would you like?`,
  );
  const [reasked] = yield* askReply(
    page,
    qClosed.basis,
    ["The retry limit in the other session"],
    { again: questionId },
  );
  assert.deepStrictEqual(
    [reasked!["kind"], reasked!["parent"], reasked!["question"]],
    ["reply", firstId, [questionId]],
  );
  const stateRe = yield* pageState(page);
  assert.isNull(stateRe.threads.find((t) => t.id === firstId)?.resolved);
  const rowRe = stateRe.work_lists.questions.find((r) => r.id === questionId)!;
  assert.deepStrictEqual([rowRe.id, rowRe.also], [questionId, []]);
  const qRec = stateRe.questions.find((q) => q["id"] === questionId)!;
  assert.deepStrictEqual(
    [qRec["message"], qRec["next_actor"]],
    [reasked!["id"], "user"],
  );
  assert.include(
    (yield* askTurnEnd()).prompt,
    '- a reply to the agent\'s message in "The retry limit": The retry limit in the other session: which would you like?',
  );
  const ctxAgain = yield* drainCtx();
  assert.include(
    ctxAgain,
    `Questions again, as ${questionId}, with your message ${String(reasked!["id"])} in its thread on ${page},`,
  );
  assert.include(ctxAgain, `leaf thread resolve ${page} ${String(reasked!["id"])}`);

  const [elsewhere] = yield* askReply(page, qClosed.basis, ["Brand new ask"], {
    again: "message:nowhere",
  });
  assert.deepStrictEqual(
    [elsewhere!["kind"], elsewhere!["title"]],
    ["comment", "Brand new ask"],
  );
  yield* drainCtx();

  // Passage quoting: matching passage gets no miss note; missing passage gets exactly one.
  const parsed = JSON.parse(
    buildReply(page, ["Where the cutoff lives", "The retry budget"]),
  ) as {
    asks: Array<Record<string, unknown>>;
  };
  parsed.asks[0]!["passage"] = "The cutoff lives in";
  parsed.asks[1]!["passage"] = "the retry budget";
  const quotedWrote = yield* applyWrote("s1", JSON.stringify(parsed), qClosed.basis);
  assert.deepStrictEqual(
    quotedWrote.map((r) => (r["anchor"] as { quote: string }).quote),
    ["The cutoff lives in", "the retry budget"],
  );
  const ctxQuote = yield* drainCtx();
  assert.include(ctxQuote, `in a new thread quoting "The cutoff lives in" in ${page},`);
  assert.include(ctxQuote, `in a new thread quoting "the retry budget" in ${page},`);
  assert.strictEqual(
    ctxQuote.split("Leaf's reading of the page's files finds").length - 1,
    1,
  );
  assert.include(ctxQuote, "finds 'the retry budget' nowhere");

  // Gloss popover sits on its own line; quoting the sentence round it places on the element.
  const idxPath = pathService.join(page, "index.html");
  yield* fs.writeFileString(
    idxPath,
    (yield* fs.readFileString(idxPath)).replace(
      "</main>",
      '<p id="scope">A scoped <lf-gloss>static analysis<span popover>CallDiff is syntax-derived.</span></lf-gloss> of the orchestration file.</p></main>',
    ),
  );
  assert.isNull((yield* activateSource(page)).error);
  const qGloss = yield* askTurnEnd();
  const lines = qGloss.prompt.split("\n");
  const at = lines.indexOf("CallDiff is syntax-derived.");
  assert.isAbove(at, 0);
  assert.deepStrictEqual(
    [lines[at - 1], lines[at + 1]],
    ["A scoped static analysis", "of the orchestration file."],
  );
  const [glossRec] = yield* askReply(page, qGloss.basis, ["How static is it"], {
    passage: lines[at - 1]!,
  });
  assert.strictEqual((glossRec!["anchor"] as { element: string }).element, "scope");
  assert.notInclude(yield* drainCtx(), "Leaf's reading of the page's files finds");
});

const testChoicesGatingAndReopening = Effect.fnUntraced(function* ({
  dir,
}: AgentsEnvCtx) {
  // 1. Choice ask posts widget without `question`, refuses duplicate id to agent, stays gated on user question.
  const p1 = yield* initClaimedPage(dir, "choice-main");
  yield* runHookContext("s1", "UserPromptSubmit");
  const b1 = (yield* askTurnEnd()).basis;

  const [choiceRec] = yield* askReply(p1, b1, ["LRU or TTL"], { choice: caches() });
  assert.deepStrictEqual(
    [choiceRec!["kind"], choiceRec!["title"]],
    ["comment", "LRU or TTL"],
  );
  assert.notProperty(choiceRec!, "question");
  const readChoiceQ = () =>
    pageState(p1).pipe(
      Effect.map((s) => s.questions.find((q) => q["message"] === choiceRec!["id"])!),
    );
  const asking = yield* readChoiceQ();
  assert.deepStrictEqual(asking["source"], {
    kind: "widget",
    id: "cache",
    tag: "lf-options",
  });
  assert.strictEqual(asking["next_actor"], "user");
  assert.deepStrictEqual(
    (yield* pageState(p1)).work_lists.questions.map((r) => r.id),
    [asking["id"]],
  );
  const ctxChoice = yield* drainCtx();
  assert.include(
    ctxChoice,
    `Leaf's turn-end check asked the user "LRU or TTL" in Questions, in a new thread on ${p1} as a whole, opened by your message ${String(choiceRec!["id"])}:\n> LRU or TTL: which would you like?\n> \n> <lf-options id="cache">\n`,
  );
  assert.include(
    ctxChoice,
    "the user's answer in its widget reaches you as any answer does",
  );
  assert.include(
    (yield* askTurnEnd()).prompt,
    '\n- decision in the agent\'s message in "LRU or TTL": LRU or TTL: which would you like?\n',
  );

  assert.deepStrictEqual(
    yield* askReply(p1, b1, ["The cache's size"], { choice: caches() }),
    [],
  );
  const ctxRefused = yield* drainCtx();
  assert.include(
    ctxRefused,
    "Leaf's turn-end check would have asked the user \"The cache's size\"",
  );
  assert.include(
    ctxRefused.split("It refused the message, so nothing was asked")[1] ?? "",
    "cache",
  );

  const askedBack = yield* say(p1, "user", "Before I pick, how stale?", {
    parent: choiceRec!["id"],
  });
  assert.strictEqual((yield* readChoiceQ())["state"], "waiting");
  const gatedPrompt = (yield* askTurnEnd()).prompt;
  assert.include(
    gatedPrompt,
    "Questions, what the page lists as waiting on the user:\n(none)",
  );
  assert.include(
    gatedPrompt,
    'ask none of these again:\n- decision in the agent\'s message in "LRU or TTL": LRU or TTL: which would you like?',
  );
  const choiceQId = `message:${String(choiceRec!["id"])}`;
  assert.deepStrictEqual(
    yield* askReply(p1, b1, ["LRU or TTL"], {
      again: choiceQId,
      choice: caches("again"),
    }),
    [],
  );
  const ctxBlocked = yield* drainCtx();
  assert.include(
    ctxBlocked,
    `in the thread of ${choiceQId} on ${p1}, but that thread waits on your reply`,
  );
  assert.include(ctxBlocked, "leaf thread reply");

  yield* say(p1, "agent", "Up to 41 minutes.", {
    session: "s1",
    parent: choiceRec!["id"],
    responds: askedBack.id,
  });
  const ungated = (yield* askTurnEnd()).prompt;
  assert.include(
    ungated,
    'Questions, what the page lists as waiting on the user:\n- decision in the agent\'s message in "LRU or TTL"',
  );
  assert.notInclude(ungated, "ask none of these again");
  assert.notInclude(ungated, askedBack.id);

  // 2. Answered & closed words question re-asked as listable choice reopens thread.
  const p2 = yield* initClaimedPage(dir, "words-to-choice");
  const [wFirst] = yield* askReply(p2, b1, ["LRU or TTL"]);
  const wClarify = yield* say(p2, "user", "How stale?", { parent: wFirst!["id"] });
  yield* say(p2, "agent", "41 minutes.", {
    session: "s1",
    parent: wFirst!["id"],
    responds: wClarify.id,
  });
  yield* resolveThread(p2, wFirst!["id"]);
  yield* drainCtx();
  const wQ = `message:${String(wFirst!["id"])}`;
  const [wAgain] = yield* askReply(p2, b1, ["LRU or TTL"], {
    again: wQ,
    choice: caches("w-cache"),
  });
  assert.deepStrictEqual(
    [wAgain!["kind"], wAgain!["parent"]],
    ["reply", wFirst!["id"]],
  );
  assert.notProperty(wAgain!, "question");
  const s2 = yield* pageState(p2, { includeFinished: true });
  assert.isNull(s2.threads.find((t) => t.id === wFirst!["id"])?.resolved);
  assert.isTrue(
    Boolean(s2.questions.find((q) => q["message"] === wFirst!["id"])!["answered"]),
  );
  const againQ = s2.questions.find((q) => q["message"] === wAgain!["id"])!;
  assert.strictEqual((againQ["source"] as { kind: string }).kind, "widget");
  assert.strictEqual(againQ["state"], "waiting");
  assert.include(
    yield* drainCtx(),
    `Questions again, with your message ${String(wAgain!["id"])} in the thread of ${wQ} on ${p2}, which reopens the thread if it was closed:`,
  );

  // 3. Closed choice asked again in its thread (choice, words, refused duplicate HTML).
  for (const mode of ["choice", "words"] as const) {
    const p = yield* initClaimedPage(dir, `closed-choice-${mode}`);
    const [cFirst] = yield* askReply(p, b1, ["LRU or TTL"], {
      choice: caches(`c-${mode}`),
    });
    yield* resolveThread(p, cFirst!["id"]);
    yield* drainCtx();
    const cQ = `message:${String(cFirst!["id"])}`;
    assert.include(
      (yield* askTurnEnd()).prompt,
      `- ${cQ}, in "LRU or TTL", closed by the user: LRU or TTL: which would you like?`,
    );
    if (mode === "choice") {
      assert.deepStrictEqual(
        yield* askReply(p, b1, ["LRU or TTL"], {
          again: cQ,
          choice: caches(`c-${mode}`),
        }),
        [],
      );
      assert.include(yield* drainCtx(), "It refused the message, so nothing was asked");
    }
    const [cAgain] = yield* askReply(p, b1, ["LRU or TTL"], {
      again: cQ,
      choice: mode === "words" ? "" : caches(`c-${mode}-again`),
    });
    assert.deepStrictEqual(
      [cAgain!["kind"], cAgain!["parent"], cAgain!["question"]],
      ["reply", cFirst!["id"], mode === "words" ? true : undefined],
    );
    const sp = yield* pageState(p);
    assert.isNull(sp.threads.find((t) => t.id === cFirst!["id"])?.resolved);
    const rec = sp.questions.find((q) => q["message"] === cAgain!["id"])!;
    assert.deepStrictEqual([rec["state"], rec["next_actor"]], ["waiting", "user"]);
    assert.include(
      yield* drainCtx(),
      mode === "words"
        ? `Questions again, as ${String(rec["id"])}, with your message ${String(cAgain!["id"])} in its `
        : `Questions again, with your message ${String(cAgain!["id"])} in the thread of ${cQ} `,
    );
  }

  // 4. `again` naming non-asking message opens new thread; widget with <lf-group> or bare choice reads as its own question;
  //    threadQuestions distinguishes words-only, asking widgets, and <lf-sample> exhibits.
  const p4 = yield* initClaimedPage(dir, "non-asking-and-group");
  const uComment = yield* say(p4, "user", "Why 50,000 entries?");
  const aAns = yield* say(p4, "agent", "Fits 2 GB.", {
    session: "s1",
    parent: uComment.id,
    responds: uComment.id,
  });
  for (const [title, choice] of [
    ["LRU or TTL", caches("na-cache")],
    ["The cache's size", ""],
  ] as const) {
    const [r] = yield* askReply(p4, b1, [title], {
      again: `message:${aAns.id}`,
      choice,
    });
    assert.deepStrictEqual([r!["kind"], r!["title"]], ["comment", title]);
  }
  yield* say(
    p4,
    "agent",
    'The benchmark is complete.\n\n<lf-group id="ask-cache" label="Which cache should we use?">\n' +
      '<h3 id="ask-cache-h">Which cache should we use?</h3>\n' +
      '<lf-options id="group-cache"><lf-option id="g-lru">LRU</lf-option><lf-option id="g-ttl">TTL</lf-option></lf-options>\n</lf-group>',
    { session: "s1", title: "Next steps" },
  );
  yield* (yield* Thread).cmdComment(
    p4,
    `Which store? ${"🏬".repeat(300)}\n\n<lf-options id="store"><lf-option id="store-a" label="A">A</lf-option></lf-options>`,
    { question: true, title: "Store" },
  );
  const p4Prompt = (yield* askTurnEnd()).prompt;
  assert.include(
    p4Prompt,
    '\n- decision in the agent\'s message in "Next steps": Which cache should we use?\n',
  );
  assert.include(p4Prompt, `Which store? ${"🏬".repeat(287)}\n`);

  const p4Reading = yield* (yield* Presence).readWork(p4, yield* readEvents(p4));
  const widgetEvents: ReadonlyArray<EventRecord> = [
    {
      id: "w-ask",
      seq: 1,
      kind: "comment",
      author: "agent",
      agent: "Claude",
      session: "s1",
      revision: 1,
      ts: "2026-12-24T12:00:00Z",
      attention: false,
      text: '<lf-options id="pick-1"><lf-option id="opt-a">A</lf-option></lf-options>',
    },
    {
      id: "w-exhibit",
      seq: 2,
      kind: "comment",
      author: "agent",
      agent: "Claude",
      session: "s1",
      revision: 1,
      ts: "2026-12-24T12:01:00Z",
      attention: false,
      text: '<lf-sample id="sp-1"><lf-options id="pick-2"><lf-option id="opt-b">B</lf-option></lf-options></lf-sample>',
    },
  ];
  assert.strictEqual(
    threadQuestions(widgetEvents, "w-ask", p4Reading.registry).get("message:w-ask"),
    false,
  );
  assert.isUndefined(
    threadQuestions(widgetEvents, "w-exhibit", p4Reading.registry).get(
      "message:w-exhibit",
    ),
  );
});

const testWriterGuidanceDropsAndMedia = Effect.fnUntraced(function* ({
  dir,
  nudged,
}: AgentsEnvCtx) {
  const fs = yield* FileSystem.FileSystem;
  const pathService = yield* Path.Path;
  const sessions = yield* Sessions;
  const page = yield* initClaimedPage(dir, "page");
  yield* runHookContext("s1", "UserPromptSubmit");

  // 1. Fork prompt embeds turn-end-check.md + GUIDANCE whole, omits WRITING-only paragraphs.
  const root = yield* pluginRoot();
  const refDoc = (yield* fs.readFileString(
    pathService.join(root, "server", "agents", "turn-end-check.md"),
  )).trim();
  const askGuidance = yield* guidance(GUIDANCE);
  const writeGuidance = yield* guidance(WRITING);
  const q0 = yield* askTurnEnd();
  assert.include(q0.prompt, refDoc);
  assert.include(q0.prompt, `## Leaf's guidance for asking\n\n${askGuidance[0]!}\n\n`);
  for (const p of askGuidance) assert.include(q0.prompt, p);
  for (const p of writeGuidance) {
    if (!askGuidance.includes(p)) assert.notInclude(q0.prompt, p);
  }
  assert.include(q0.prompt, "each title short plain text");

  // 2. Writer instruction carries WRITING guidance, passage, notes, and run; findings wait for writer.
  const rawAsk = {
    page,
    title: "The cache",
    text: "Which cache? LRU or TTL. The agent's advice: 'LRU, at 81% hits.'",
    passage: "Cache choice",
    again: "",
    quote: "LRU or TTL?",
  };
  const finding = {
    kind: "unshown",
    page,
    summary: "The benchmark job runs, and no page shows it.",
    quote: "I started the benchmark",
    edit: null,
  };
  const stepOut = yield* checked("s1", {
    done: "check",
    basis: { kind: "check", ...q0.basis },
    elapsed_ms: 9,
    answer: JSON.stringify({ asks: [rawAsk], findings: [finding] }),
  });
  const [step] = stepOut["do"] as ReadonlyArray<{
    do: string;
    basis: Record<string, unknown>;
    request: { system: string; prompt: string };
  }>;
  assert.strictEqual(step!.do, "complete");
  assert.deepStrictEqual(step!.basis["run"], { run: "check", elapsedMs: 9 });
  assert.include(step!.request.system, "say only what the notes say");
  for (const p of writeGuidance) assert.include(step!.request.system, p);
  assert.include(
    step!.request.system,
    '<strong class="lf-recommended">Keep the account store',
  );
  assert.isTrue(
    step!.request.prompt.startsWith(
      `## Ask 1\n\nWorking title: The cache\n\nThe page passage it stands on: Cache choice\n\nNotes from the session:\n${rawAsk.text}`,
    ),
  );
  assert.include(step!.request.prompt, "`=== <number>: <title>`");
  assert.deepStrictEqual([stepOut["told"], yield* queuedAgentLines("s1")], [[], []]);

  // 3. Writer step_failed applies nothing; writer failure/unparseable hands notes to agent and still applies finding.
  const skipped = yield* written("s1", {
    basis: step!.basis,
    failed: "Leaf's step failed: boom",
    step_failed: true,
  });
  assert.deepStrictEqual(
    [skipped["wrote"], skipped["told"], yield* queuedAgentLines("s1")],
    [[], [], []],
  );
  const [obsFail] = yield* readObservations(page, { types: ["turn_end_check"] });
  assert.strictEqual(
    obsFail!["failed"],
    "Leaf applied nothing from this report: Leaf's step failed: boom",
  );
  assert.property(obsFail!, "writer");

  for (const [report, why] of [
    [{ failed: "api-error" }, "the writer gave no reply: api-error"],
    [{ text: "I can't write that." }, "the writer wrote no thread for it"],
  ] as const) {
    const res = yield* written("s1", { basis: step!.basis, ...report });
    assert.deepStrictEqual(res["wrote"], []);
    const [unasked, found] = res["told"] as ReadonlyArray<string>;
    assert.include(unasked!, 'would have asked the user "The cache" in Questions on');
    assert.include(unasked!, "from these notes");
    assert.include(unasked!, why);
    assert.include(unasked!, `> ${rawAsk.text}`);
    assert.include(found!, finding.summary);
  }
  yield* drainCtx();

  // 4. Writer titles (preserving quotes/apostrophes), maps out-of-order ask numbers, rejects duplicates, queues finding together.
  const multi = JSON.parse(
    buildReply(page, ["LRU or TTL", "Merging #812", "Reloading"], {
      findings: [finding],
    }),
  ) as { asks: Array<Record<string, unknown>>; findings: Array<unknown> };
  multi.asks[1]!["passage"] = "Ship dark.";
  const [mStep] = (yield* checked("s1", {
    done: "check",
    basis: { kind: "check", ...q0.basis },
    answer: JSON.stringify(multi),
  }))["do"] as ReadonlyArray<{ basis: Record<string, unknown> }>;
  const mDone = yield* written("s1", {
    basis: mStep!.basis,
    text: inWritersForm([
      {
        ask: 2,
        title: "Merging #812, the LRU result cache",
        text: 'Merge "it"?\n\n<lf-options id="merge">\n<lf-option id="merge-hold" label="Don\'t merge yet">Hold it.</lf-option>\n</lf-options>',
      },
      { ask: 1, title: "LRU or TTL", text: "LRU or TTL?" },
      { ask: 3, title: "Reloading the plugin", text: "Reload it?" },
      { ask: 3, title: "Rollout day", text: "Which day?" },
    ]),
  });
  const [first, second] = mDone["wrote"] as ReadonlyArray<Record<string, unknown>>;
  assert.strictEqual(first!["text"], "LRU or TTL?");
  assert.notProperty(first!, "anchor");
  assert.strictEqual(second!["title"], "Merging #812, the LRU result cache");
  assert.include(String(second!["text"]), 'label="Don\'t merge yet"');
  assert.strictEqual((second!["anchor"] as { quote: string }).quote, "Ship dark.");
  const toldList = mDone["told"] as ReadonlyArray<string>;
  assert.isTrue(
    toldList.some(
      (l) =>
        l.includes("Reloading: which would you like?") &&
        l.includes("the writer wrote no thread for it"),
    ),
  );
  assert.isTrue(toldList.some((l) => l.includes(finding.summary)));
  yield* drainCtx();

  // 5. Missing media hands that ask to agent while posting valid sibling ask.
  const mediaAns = JSON.parse(buildReply(page, ["Valid ask", "The chart"])) as {
    asks: Array<Record<string, unknown>>;
  };
  mediaAns.asks[1]!["text"] = "Does ![the chart](/media/0123456789abcdef.png) read?";
  const [mediaWrote] = yield* applyWrote("s1", JSON.stringify(mediaAns), q0.basis);
  assert.strictEqual(mediaWrote!["title"], "Valid ask");
  const ctxMedia = yield* drainCtx();
  assert.include(ctxMedia, 'would have asked the user "The chart"');
  assert.include(
    ctxMedia.split("It refused the message")[1] ?? "",
    "0123456789abcdef.png",
  );

  // 6. Non-waking guarantee on closed turn + newer-turn drop (asks dropped, findings kept without editing page).
  yield* sessions.closeTurn("s1");
  const nonWake = yield* applyAnswer(
    "s1",
    buildReply(page, ["Quiet ask?"], { findings: [finding] }),
    q0.basis,
  );
  assert.deepStrictEqual(yield* queuedAgentLines("s1"), nonWake["told"]);
  assert.strictEqual((nonWake["told"] as ReadonlyArray<string>).length, 2);
  assert.deepStrictEqual(nudged, []);

  const [pendingStep] = (yield* checked("s1", {
    done: "check",
    basis: { kind: "check", ...q0.basis },
    answer: buildReply(page, ["Stale ask"]),
  }))["do"] as ReadonlyArray<{ basis: Record<string, unknown> }>;
  yield* runHookContext("s1", "UserPromptSubmit", "p2");
  assert.deepStrictEqual(yield* queuedAgentLines("s1"), []);

  const droppedWritten = yield* written("s1", {
    basis: pendingStep!.basis,
    text: inWritersForm([{ ask: 1, title: "Stale ask", text: "Stale ask?" }]),
  });
  assert.deepStrictEqual([droppedWritten["wrote"], droppedWritten["told"]], [[], []]);
  assert.strictEqual(
    (yield* readObservations(page, { types: ["turn_end_check"] })).at(-1)!["dropped"],
    "another turn opened since the fork was made",
  );

  const beforeEvents = (yield* readEvents(page)).length;
  const beforeHtml = yield* fs.readFileString(pathService.join(page, "index.html"));
  const droppedCheck = yield* applyAnswer(
    "s1",
    buildReply(page, ["Pick one?"], {
      findings: [
        {
          kind: "stale",
          page,
          summary: "The lede still gives the old cutoff of 30 days.",
          quote: "Let's make the cutoff 14 days.",
          edit: { words: "Ship dark.", replacement: "Ship behind a flag." },
        },
      ],
    }),
    q0.basis,
  );
  assert.deepStrictEqual([droppedCheck["wrote"], droppedCheck["changed"]], [[], []]);
  assert.property(droppedCheck, "dropped");
  assert.strictEqual((yield* readEvents(page)).length, beforeEvents);
  assert.strictEqual(
    yield* fs.readFileString(pathService.join(page, "index.html")),
    beforeHtml,
  );
  const ctxFinding = yield* drainCtx();
  assert.include(
    ctxFinding,
    `read a turn before the user's latest message and found the page holding what no longer fits the work on ${page}: The lede still gives the old cutoff of 30 days.`,
  );
  assert.include(ctxFinding, "(session s1):\n> Let's make the cutoff 14 days.");
  assert.include(ctxFinding, "Leaf changed nothing for this");
  assert.notInclude(ctxFinding, "Pick one?");
});

const testFixesRepairDiagnosticsAndSchema = Effect.fnUntraced(function* ({
  dir,
}: AgentsEnvCtx) {
  const fs = yield* FileSystem.FileSystem;
  const pathService = yield* Path.Path;

  // 1. Safe few-word fix crossing link/code span updates index.html and notifies PostToolBatch.
  const pFix = yield* initClaimedPage(dir, "fix");
  yield* runHookContext("s1", "UserPromptSubmit");
  const qFix = yield* askTurnEnd();
  assert.include(
    qFix.prompt,
    "What the page says now, as the user reads it, one block per line:\nPlan\nThe cutoff lives in jobs/backfill.py:88.\n",
  );
  const fixed = yield* applyAnswer(
    "s1",
    findingsJson(pFix, [
      {
        kind: "stale",
        summary: "The plan has moved on.",
        quote: "Let's change the plan.",
        edit: {
          words: "The cutoff lives in jobs/backfill.py:88.",
          replacement: "The cutoff now lives in jobs/backfill.py:88.",
        },
      },
    ]),
    qFix.basis,
  );
  assert.deepStrictEqual(fixed["changed"], [
    { page: pFix, old: "lives", new: "now lives" },
  ]);
  assert.include(
    yield* readsPassages(pFix),
    "The cutoff now lives in jobs/backfill.py:88.",
  );
  assert.include(
    yield* drainCtx(),
    `Leaf's turn-end check changed "lives" to "now lives" in ${pFix}/index.html and activated it `,
  );

  // 2. Unplaceable fix (crossing markup) escalates to repair fork leaving source untouched.
  const pEsc = yield* initClaimedPage(dir, "escalate");
  const escSrc = yield* fs.readFileString(pathService.join(pEsc, "index.html"));
  const escDone = yield* applyAnswer(
    "s1",
    findingsJson(pEsc, [
      {
        kind: "stale",
        summary: "Moved.",
        quote: "Changed.",
        edit: {
          words: "The cutoff lives in jobs/backfill.py:88.",
          replacement: "The cutoff lives in jobs/backfill.py:90!",
        },
      },
    ]),
    qFix.basis,
  );
  assert.deepStrictEqual([escDone["changed"], escDone["told"]], [[], []]);
  assert.strictEqual(
    yield* fs.readFileString(pathService.join(pEsc, "index.html")),
    escSrc,
  );
  const [escStep] = escDone["do"] as ReadonlyArray<{
    do: string;
    request: { prompt: string };
  }>;
  assert.strictEqual(escStep!.do, "spawn-fork");
  assert.include(
    escStep!.request.prompt,
    '"The cutoff lives in jobs/backfill.py:88." to "The cutoff lives in jobs/backfill.py:90!"',
  );

  // 3. Repair fork diffs changes (including inside <lf-gloss> popover), handles unchanged/empty/aborted/step_failed, and skips spawning on newer turn.
  const pRep = yield* initClaimedPage(dir, "repair");
  const repIdx = pathService.join(pRep, "index.html");
  yield* fs.writeFileString(
    repIdx,
    (yield* fs.readFileString(repIdx)).replace(
      "</main>",
      '<p id="note">Term <lf-gloss>gloss<span popover>Built Monday.</span></lf-gloss></p></main>',
    ),
  );
  assert.isNull((yield* activateSource(pRep)).error);
  const MOVED = "The cutoff now lives in jobs/cutoff.py:12, moved there in #881.";
  const unfixed = findingsJson(pRep, [
    { kind: "stale", summary: MOVED, quote: "In jobs/cutoff.py now.", edit: null },
  ]);
  const [repStep] = (yield* checked("s1", {
    done: "check",
    basis: { kind: "check", ...qFix.basis },
    answer: unfixed,
  }))["do"] as ReadonlyArray<{
    id: string;
    do: string;
    basis: { page: string; revision: number };
    request: { prompt: string };
  }>;
  assert.strictEqual(repStep!.do, "spawn-fork");
  assert.include(repStep!.request.prompt, MOVED);

  const rests =
    "\nIt rests on these words in this session's transcript (session s1):\n> In jobs/cutoff.py now.";
  const usersCall = "Which cutoff the page leads with is the user's call.";
  for (const [report, why] of [
    [
      { answer: JSON.stringify({ undone: usersCall }) },
      `The repair fork changed none of the page's words: ${usersCall}`,
    ],
    [
      { answer: "" },
      "The repair fork changed none of the page's words: it said nothing was left undone",
    ],
    [
      { answer: "I changed nothing." },
      "The repair fork changed none of the page's words: I changed nothing.",
    ],
    [{ failed: "aborted" }, "The repair fork gave no answer: aborted."],
  ] as const) {
    const r = yield* repaired("s1", {
      done: repStep!.id,
      basis: repStep!.basis,
      ...report,
    });
    assert.include(
      (r["told"] as ReadonlyArray<string>)[0]!,
      `${MOVED}${rests}\n${why}\nLeaf changed nothing`,
    );
  }
  yield* drainCtx();

  const revNum = repStep!.basis.revision;
  const loadedRev = yield* loadRevision(pRep, revNum);
  const expectedStepFail =
    `Leaf's turn-end check started a fork to repair ${pRep}/index.html at revision ${revNum} ` +
    `and couldn't read what came of it (Leaf failed). The page may hold edits Leaf hasn't activated: ` +
    `compare index.html with ${pRep}/${loadedRev.htmlRelPath} before you build on it.`;
  const stepFailOut = yield* repaired("s1", {
    done: repStep!.id,
    basis: repStep!.basis,
    failed: "Leaf failed",
    step_failed: true,
  });
  assert.deepStrictEqual(
    [stepFailOut["changed"], stepFailOut["told"]],
    [[], [expectedStepFail]],
  );
  assert.deepStrictEqual(yield* queuedAgentLines("s1"), [expectedStepFail]);
  yield* drainCtx();

  // Repair edits both link text AND gloss popover -> repaired() detects both diffs and queues verbatim summary!
  yield* fs.writeFileString(
    repIdx,
    (yield* fs.readFileString(repIdx))
      .replace(
        "jobs/backfill.py:88</code></a>.",
        "jobs/cutoff.py:12</code></a>, since #881.",
      )
      .replace("Built Monday.", "Built Tuesday."),
  );
  const undone = "The link still points at backfill.py.";
  const repDone = yield* repaired("s1", {
    done: repStep!.id,
    basis: repStep!.basis,
    answer: JSON.stringify({ undone }),
  });
  const expectedChanges = [
    { old: "jobs/backfill.py:88.", new: "jobs/cutoff.py:12, since #881." },
    { old: "Monday.", new: "Tuesday." },
  ] as const;
  assert.deepStrictEqual(repDone["changed"], expectedChanges);
  const expectedTold =
    activatedLine(pRep, expectedChanges, [{ summary: MOVED }]) +
    `\nThe repair left this undone: ${undone}`;
  assert.deepStrictEqual(repDone["told"], [expectedTold]);
  assert.include(yield* readsPassages(pRep), "Built Tuesday.");
  assert.include(yield* drainCtx(), expectedTold);
  const repObs = (yield* readObservations(pRep, { types: ["page_repair"] })).at(-1)!;
  assert.deepStrictEqual([repObs["run"], repObs["outcome"]], [repStep!.id, "changed"]);

  // 4. `task` finding queues straight to agent without spawning page_repair.
  const taskFinding = yield* checked("s1", {
    done: "check",
    basis: { kind: "check", ...qFix.basis },
    answer: findingsJson(pRep, [
      {
        kind: "task",
        summary: "Task t1 status line says running, but all workers finished.",
        quote: "All workers finished.",
        edit: null,
      },
    ]),
  });
  assert.notProperty(taskFinding, "do");
  assert.strictEqual((taskFinding["told"] as ReadonlyArray<string>).length, 1);
  assert.include(
    (taskFinding["told"] as ReadonlyArray<string>)[0]!,
    "found a task or status line that no longer fits the work",
  );
  yield* drainCtx();

  // 5. Per-fork diagnostics & schema validation (7 invalid + fenced + no-edit finding).
  const pDiag = yield* initClaimedPage(dir, "diag");
  yield* runHookContext("s1", "UserPromptSubmit", "p-diag");
  const qDiag = yield* askTurnEnd();
  const run = {
    done: "check",
    do: "light-fork",
    basis: { kind: "check", ...qDiag.basis },
    usage: { output_tokens: 9 },
    elapsed_ms: 1200,
  };

  const laterRep = yield* checked("s1", {
    done: "check",
    basis: { kind: "check", ...qFix.basis },
    answer: unfixed,
  });
  assert.notProperty(laterRep, "do");
  assert.include(
    (laterRep["told"] as ReadonlyArray<string>)[0]!,
    "a turn before the user's latest message",
  );

  const obsBefore = (yield* readObservations(pDiag, { types: ["turn_end_check"] }))
    .length;
  yield* checked("s1", {
    ...run,
    answer: '```json\n{"asks": [], "findings": []}\n```',
  });
  const noEditOut = yield* checked("s1", {
    ...run,
    answer: JSON.stringify({
      asks: [],
      findings: [{ kind: "settled", page: pDiag, summary: "Already done.", quote: "" }],
    }),
  });
  assert.notProperty(noEditOut, "refused");
  assert.strictEqual((noEditOut["told"] as ReadonlyArray<string>).length, 1);

  const foundAns = JSON.parse(
    buildReply(pDiag, ["Pick one?"], {
      findings: [
        {
          kind: "stale",
          page: pDiag,
          summary: "Moved.",
          quote: "Changed.",
          edit: { words: "Ship dark.", replacement: "Ship behind a flag." },
        },
      ],
    }),
  ) as { asks: Array<Record<string, unknown>> };
  const askStepOut = yield* checked("s1", { ...run, answer: JSON.stringify(foundAns) });
  assert.strictEqual(
    askStepOut["log"],
    "the turn-end check asked the writer for the asks' threads",
  );
  const writtenDiag = yield* written("s1", {
    basis: (askStepOut["do"] as ReadonlyArray<{ basis: Record<string, unknown> }>)[0]!
      .basis,
    text: inWritersForm([{ ask: 1, title: "Picking one", text: "Pick one?" }]),
    usage: { output_tokens: 4 },
  });
  assert.isTrue(
    String(writtenDiag["log"]).startsWith(
      "the turn-end check wrote 1 record, changed 1 passage",
    ),
  );
  yield* checked("s1", { ...run, failed: "the fork was aborted" });

  for (const invalidText of [
    "Nothing to report.",
    '{"asks": [], "findings": [], "extra": 1}',
    '{"asks": [], "findings": [{"kind": "stale", "page": "p", "summary": " ", "quote": "", "edit": null}]}',
    '{"asks": [], "findings": [{"kind": "stale", "page": "p", "summary": "s", "quote": "", "edit": {"words": " ", "replacement": "x"}}]}',
    '{"asks": [{"page": "p", "title": "x"}]}',
    '{"asks": [{"page": "p", "title": "x", "text": "", "passage": "", "quote": ""}]}',
    '{"asks": [{"page": "p", "kind": "step", "title": "x", "text": "Run it.", "passage": "", "quote": ""}]}',
  ]) {
    const ref = yield* checked("s1", { ...run, answer: invalidText });
    assert.isTrue(Boolean(ref["refused"]), invalidText);
    assert.include(String(ref["log"]), "the turn-end check wrote nothing");
  }

  const [empty, _noEdit, found, failed, firstRefused] = (yield* readObservations(
    pDiag,
    { types: ["turn_end_check"] },
  )).slice(obsBefore);
  assert.deepStrictEqual(
    [
      empty!["run"],
      empty!["session"],
      empty!["turn"],
      empty!["asks"],
      empty!["findings"],
      empty!["usage"],
      empty!["elapsedMs"],
    ],
    ["check", "s1", qDiag.basis.turn, [], [], { output_tokens: 9 }, 1200],
  );
  const [origAsk] = foundAns.asks;
  assert.deepStrictEqual(found!["asks"], [
    {
      ...origAsk,
      title: "Picking one",
      text: "Pick one?",
      notes: { title: origAsk!["title"], text: origAsk!["text"] },
    },
  ]);
  assert.deepStrictEqual(
    [
      found!["changed"],
      found!["told"],
      found!["wrote"],
      found!["usage"],
      found!["writer"],
    ],
    [
      [{ old: "dark.", new: "behind a flag." }],
      2,
      (writtenDiag["wrote"] as ReadonlyArray<{ id: string }>).map((r) => r.id),
      { output_tokens: 9 },
      { usage: { output_tokens: 4 } },
    ],
  );
  assert.strictEqual(failed!["failed"], "the fork was aborted");
  assert.notProperty(failed!, "asks");
  assert.strictEqual(firstRefused!["answer"], "Nothing to report.");
  assert.isTrue(Boolean(firstRefused!["refused"]));
});

const testClosedPagesOmitted = Effect.fnUntraced(function* ({ dir }: AgentsEnvCtx) {
  const pClosed = yield* initClaimedPage(dir, "closed-page", "s-close");
  yield* runHookContext("s-close", "UserPromptSubmit");
  yield* cmdClose(pClosed);
  assert.isNull(
    yield* (yield* Hooks).cmdFork({ session_id: "s-close", turn_end: true }),
  );

  const sibling = yield* initClaimedPage(dir, "open-sibling", "s-close");
  const qSib = yield* askTurnEnd("s-close");
  assert.include(qSib.prompt, sibling);
  assert.notInclude(qSib.prompt, pClosed);

  const evBefore = (yield* readEvents(pClosed)).length;
  assert.deepStrictEqual(
    yield* askReply(pClosed, qSib.basis, ["Should stay skipped"], undefined, "s-close"),
    [],
  );
  assert.strictEqual((yield* readEvents(pClosed)).length, evBefore);
  assert.deepStrictEqual(
    yield* readObservations(pClosed, { types: ["turn_end_check"] }),
    [],
  );

  // A stopped page is still held, but the user can't meet a question there, so the agent
  // hears of it instead. One served again takes it.
  for (const enabled of [false, true]) {
    yield* writeServiceRecord(sibling, 59101, { enabled });
    const wrote = yield* askReply(
      sibling,
      (yield* askTurnEnd("s-close")).basis,
      ["Keep the notice term?"],
      undefined,
      "s-close",
    );
    assert.strictEqual(wrote.length, enabled ? 1 : 0);
    const told = yield* drainCtx("s-close");
    assert.include(told, "> Keep the notice term?: which would you like?");
    assert.strictEqual(
      told.includes("nothing was asked: the page has been stopped"),
      !enabled,
    );
  }
});

const testEmojiOpenTasksMultiRoundAndFailedTxn = Effect.fnUntraced(function* ({
  dir,
}: AgentsEnvCtx) {
  const fs = yield* FileSystem.FileSystem;
  const pathService = yield* Path.Path;
  const presence = yield* Presence;
  const sessions = yield* Sessions;
  const threadService = yield* Thread;

  const pageDir = yield* initClaimedPage(dir, "blocks", "sess-no45", {
    html:
      "<!doctype html><html><head><title>Blocks</title></head><body>" +
      '<h1 id="h1">🚀 Block Heading</h1>' +
      '<p id="p1">First 🎉 block paragraph.</p>' +
      '<p id="p2">Second block paragraph.</p>' +
      "</body></html>",
  });
  const turn = yield* sessions.promptTurn("sess-no45", "turn-no45");

  // Block-per-line pageFacts with astral-plane emoji UTF-16 offsets and empty owed list.
  const facts = yield* pageFacts(
    yield* presence.readWork(pageDir, yield* readEvents(pageDir)),
  );
  assert.deepStrictEqual(
    facts.text.split("\n").filter((l) => l.trim().length > 0),
    ["🚀 Block Heading", "First 🎉 block paragraph.", "Second block paragraph."],
  );
  assert.deepStrictEqual(facts.owed, []);
  assert.deepStrictEqual(facts.openThreads, []);
  assert.notInclude(yield* forkPrompt([facts]), "The agent's other open tasks");
  assert.notInclude(yield* forkPrompt([facts]), "Open threads on the page");

  // Open unstarted own tasks appear in `facts.owed`; started own tasks appear only in `facts.started`.
  const { heldTask, plainTask, startedTask } = yield* withPageTransaction(
    pageDir,
    {},
    (txn) =>
      Effect.gen(function* () {
        const { record: heldTask } = yield* txn.appendAdmitted({
          kind: "task",
          author: "agent",
          agent: "Claude",
          session: "sess-no45",
          subject: { kind: "page" },
          title: "Process Monday export",
          state: "on_hold",
          detail: "the Monday file",
        });
        const { record: plainTask } = yield* txn.appendAdmitted({
          kind: "task",
          author: "agent",
          agent: "Claude",
          session: "sess-no45",
          subject: { kind: "page" },
          title: "Check follow-up",
        });
        const { record: startedTask } = yield* txn.appendAdmitted({
          kind: "task",
          author: "agent",
          agent: "Claude",
          session: "sess-no45",
          subject: { kind: "page" },
          title: "Build report",
          state: "running",
          detail: "building the report now",
        });
        return { heldTask, plainTask, startedTask };
      }),
  );
  const taskFacts = yield* pageFacts(
    yield* presence.readWork(pageDir, yield* readEvents(pageDir)),
  );
  assert.deepStrictEqual(taskFacts.owed, [
    `${heldTask.id}, "Process Monday export", on hold for: the Monday file`,
    `${plainTask.id}, "Check follow-up"`,
  ]);
  assert.isTrue(taskFacts.started.some((s) => s.item === startedTask.id));
  assert.isFalse(taskFacts.owed.some((line) => line.startsWith(`${startedTask.id},`)));
  const owedPrompt = yield* forkPrompt([taskFacts]);
  assert.include(
    owedPrompt,
    "Started items, which the page shows as under way, each with its line:\n" +
      `- ${startedTask.id}, the agent's task "Build report": "building the report now"`,
  );
  assert.include(
    owedPrompt,
    "The agent's other open tasks, which the page lists in Tasks:\n" +
      `- ${heldTask.id}, "Process Monday export", on hold for: the Monday file\n` +
      `- ${plainTask.id}, "Check follow-up"`,
  );

  // Multi-round lineLook after settled 2-message round triggers on round 2 message.
  const msg1 = yield* say(pageDir, "user", "Round 1 first message");
  const msg2 = yield* say(pageDir, "user", "Round 1 second message", {
    parent: msg1.id,
  });
  yield* threadService.postReply(
    pageDir,
    { responds: msg2.id },
    { text: "Settled both messages in round 1.", done: true },
  );
  const [, afterRound1] = yield* lineLook("sess-no45", pageDir, null);
  const msg3 = yield* say(pageDir, "user", "Round 2 follow-up message", {
    parent: msg1.id,
  });
  const [round2Reports] = yield* lineLook("sess-no45", pageDir, afterRound1);
  assert.strictEqual(round2Reports.length, 1);
  assert.deepStrictEqual(
    (round2Reports[0]!.basis["thread"] as Record<string, unknown>)["inputs"],
    [msg3.id],
  );

  // Open threads appear in pageFacts and forkPrompt in full past 240 chars, applying
  // standing edits, reverting undone edits, and skipping progress, emoji-only replies,
  // and resolved threads.
  const undoneEdit = yield* appendEvent(pageDir, {
    kind: "edit",
    author: "user",
    message: msg3.id,
    base: msg3.id,
    text: "Temporary edit that gets undone",
  });
  yield* appendEvent(pageDir, {
    kind: "undo",
    author: "user",
    undoes: undoneEdit.id,
  });
  const openMsg = yield* say(pageDir, "user", "Update the page");
  const replyOpen = yield* threadService.postReply(
    pageDir,
    { responds: openMsg.id },
    { text: "Original reply; I will add the PR link once it is up.", done: true },
  );
  const longEditedReply = `Edited reply: ${"detail ".repeat(40)}I will share the PR link once it is up.`;
  yield* appendEvent(pageDir, {
    kind: "edit",
    author: "agent",
    agent: "Claude",
    session: "sess-no45",
    message: replyOpen.id,
    text: longEditedReply,
  });
  yield* appendEvent(pageDir, {
    kind: "reply",
    author: "agent",
    agent: "Claude",
    session: "sess-no45",
    parent: openMsg.id,
    progress: true,
    text: "Checking CI status",
  });
  yield* appendEvent(pageDir, {
    kind: "reply",
    author: "user",
    parent: openMsg.id,
    emoji: "👍",
  });
  const closedMsg = yield* say(pageDir, "user", "Already settled");
  yield* resolveThread(pageDir, closedMsg.id, "user");
  const threadFacts = yield* pageFacts(
    yield* presence.readWork(pageDir, yield* readEvents(pageDir)),
  );
  assert.deepStrictEqual(threadFacts.openThreads, [
    `${msg1.id} ("Round 1 first message"), latest user message ${msg3.id}: "Round 2 follow-up message"`,
    `${openMsg.id} ("Update the page"), latest agent message ${replyOpen.id}: "${longEditedReply}"`,
  ]);
  assert.include(
    yield* forkPrompt([threadFacts]),
    "Open threads on the page, each with its latest message:\n" +
      `- ${msg1.id} ("Round 1 first message"), latest user message ${msg3.id}: "Round 2 follow-up message"\n` +
      `- ${openMsg.id} ("Update the page"), latest agent message ${replyOpen.id}: "${longEditedReply}"`,
  );

  // fixPage updates index.html containing astral-plane emoji cleanly.
  const fixed = yield* withPageTransaction(pageDir, {}, (txn) =>
    fixPage(pageDir, txn, {
      words: "First 🎉 block paragraph.",
      replacement: "Updated 🎉 block paragraph.",
    }),
  );
  assert.deepStrictEqual(fixed, { old: "First", new: "Updated" });

  // Failed transaction inside checked() records `error` and default `"source":"cli"` in observations.jsonl.
  yield* fs.chmod(pathService.join(pageDir, EVENTS_FILE), 0o000);
  const turnOpened =
    turn !== null && turn.turn.kind !== "unstarted" && turn.turn.openedAt !== null
      ? DateTime.formatIso(turn.turn.openedAt)
      : null;
  const failReport = yield* checked("sess-no45", {
    basis: { kind: "check", turn: "turn-no45", opened: turnOpened },
    answer: findingsJson(pageDir, [
      { kind: "stale", summary: "Paragraph stale", quote: "Updated block", edit: null },
    ]),
  });
  yield* fs.chmod(pathService.join(pageDir, EVENTS_FILE), 0o644);
  assert.isDefined(failReport["error"]);
  const obsRaw = yield* fs.readFileString(
    pathService.join(pageDir, "observations.jsonl"),
  );
  assert.include(obsRaw, '"error":');
  assert.include(obsRaw, '"source":"cli"');
});

describe("agents/turn-end-check", () => {
  it.live(
    "computes word diffs, pageText caps, writer parsing, and prose-prefixed readAnswer",
    () =>
      Effect.gen(function* () {
        const changes = diffChanges(
          "Status is draft right now\nSecond paragraph unchanged",
          "Status is shipped right now\nSecond paragraph unchanged",
        );
        assert.deepStrictEqual(changes, [{ old: "draft", new: "shipped" }]);
        const line = activatedLine("/tmp/p", changes, [{ summary: "Updated status." }]);
        assert.include(line, '"draft" to "shipped"');
        assert.include(line, "Updated status");

        const big = `${"a".repeat(1000)}\n`.repeat(350);
        const capped = pageText(big);
        assert.isBelow(capped.length, big.length);
        assert.include(capped, "Leaf cut the page's text here");
        assert.isAtMost(capped.indexOf("[Leaf cut"), PAGE_TEXT_CHARS + 5);

        // Closed <details> budgeting counts only collapsed chars: visible text + <details open>
        // stay in full even when visible text exceeds the budget, while closed bodies fit in
        // document order up to budget and larger ones get an omission note.
        const detDoc = parseSourceDocument(
          "<!doctype html><html><body><main>" +
            `<h1>Top</h1><p>${"visible ".repeat(40)}</p>` +
            "<details open><summary>Open summary</summary><p>Always shown open body.</p></details>" +
            "<details><summary>Small active</summary><p>Active finding inside.</p><details><summary>Nested</summary><p>Nested body.</p></details></details>" +
            `<details><summary>Big archive</summary><p>${"archive ".repeat(50)}</p></details>` +
            "<p>Bottom visible.</p>" +
            "</main></body></html>",
        );
        const detPassages = pagePassages(detDoc, {});
        assert.strictEqual(detPassages.closedDetails.length, 2);
        const budgeted = budgetedPageText(detPassages, 100);
        assert.include(budgeted, "Top");
        assert.include(budgeted, "Always shown open body.");
        assert.include(budgeted, "Small active\nActive finding inside.");
        assert.include(budgeted, "Big archive\n[Collapsed details omitted:");
        assert.notInclude(budgeted, "archive archive");
        assert.include(budgeted, "Bottom visible.");

        const parsed = parseWrittenThreads(
          "=== 1: First ask\nBody one\n=== 2: Second ask\nBody two\n=== 2: Duplicate\nIgnored",
        );
        assert.strictEqual(parsed.size, 1);
        assert.deepStrictEqual(parsed.get(1), { title: "First ask", text: "Body one" });

        const LineAnswer = Schema.Struct({ line: Words });
        const read = (text: string) => Effect.option(readAnswer(text, LineAnswer));
        assert.deepStrictEqual(
          yield* read('Sure: {"line": "checking logs"}'),
          Option.some({ line: "checking logs" }),
        );
        for (const refused of [
          "Sure.",
          '{"line": }',
          '{"line": " "}',
          '{"line":"a","b":1}',
        ])
          assert.isTrue(Option.isNone(yield* read(refused)), refused);
        assert.strictEqual(lightFork("f1", "hi", { kind: "line" }).do, "light-fork");
      }),
  );

  it.live(
    "asks leftover questions, quotes passages and gloss sentences, and reopens closed words threads via again",
    () =>
      withAgentsEnv(
        "leaf-tec-ask-",
        { session: "s1" },
        testAsksPassagesGlossesAndReopening,
      ),
  );
  it.live(
    "handles listable-answer choices, refused choice handoff, gated/closed choice reopening, non-asking again, and widget-own question prompts",
    () =>
      withAgentsEnv(
        "leaf-tec-choice-",
        { session: "s1" },
        testChoicesGatingAndReopening,
      ),
  );
  it.live(
    "ships skill/writer guidance, honors writer titling/ordering/waiting/failure, drops on newer turn, never wakes idle sessions, and refuses missing media",
    () =>
      withAgentsEnv(
        "leaf-tec-writer-",
        { session: "s1" },
        testWriterGuidanceDropsAndMedia,
      ),
  );
  it.live(
    "applies stale word fixes, escalates unplaceable fixes to repair forks, diffs repair output (including glosses), records diagnostics, and validates schema",
    () =>
      withAgentsEnv(
        "leaf-tec-rep-",
        { session: "s1" },
        testFixesRepairDiagnosticsAndSchema,
      ),
  );
  it.live(
    "omits closed pages from turn-end check and writes neither asks nor diagnostics to them",
    () =>
      withAgentsEnv("leaf-tec-close-", { session: "s-close" }, testClosedPagesOmitted),
  );
  it.live(
    "formats block-per-line emoji pageFacts, separates started vs owed tasks, handles multi-round lineLook, and records failed transaction errors",
    () =>
      withAgentsEnv(
        "leaf-tec-no45-",
        { session: "sess-no45" },
        testEmojiOpenTasksMultiRoundAndFailedTxn,
      ),
  );
});
