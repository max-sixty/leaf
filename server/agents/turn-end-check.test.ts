import { BunServices } from "@effect/platform-bun";
import { assert, describe, it } from "@effect/vitest";
import { ConfigProvider, DateTime, Effect, FileSystem, Layer, Path } from "effect";
import { HttpClient, HttpClientError } from "effect/http";
import { FileLock } from "../platform/file-lock";
import { Leases } from "../platform/leases";
import { ProcessInfo } from "../platform/process-info";
import { withActivatedPage } from "../records/activation";
import type { EventRecord } from "../records/events";
import { withPageTransaction } from "../records/transaction";
import { PageServices } from "../serving/service-record";
import { readEvents } from "../records/events";
import { RevisionCache } from "../source/revisions";
import { KERNEL_PROTOCOL, canonicalPath, EVENTS_FILE } from "../storage/files";
import { StateHome } from "../storage/state-home";
import { queuedAgentLines } from "./agent-queue";
import { Claims } from "./claims";
import { Delivery } from "./delivery";
import { lineAsk, lineLook, lineStep } from "./forks";
import { Harnesses } from "./harnesses/index";
import { lightFork, readAnswer, WORDS_SCHEMA } from "./instructions";
import { activatedLine, diffChanges, fixPage, fixedSource } from "./page-repair";
import { Presence } from "./presence";
import { Sessions } from "./sessions";
import { summaryTakeAnswer } from "./summary-fork";
import { Thread, threadQuestions } from "./thread";
import {
  checked,
  forkPrompt,
  PAGE_TEXT_CHARS,
  pageFacts,
  pageText,
  parseWrittenThreads,
  repaired,
  turnEnded,
  written,
} from "./turn-end-check";

const DeadHttpLayer = Layer.succeed(
  HttpClient.HttpClient,
  HttpClient.make((request) =>
    Effect.fail(
      new HttpClientError.HttpClientError({
        reason: new HttpClientError.TransportError({
          request,
          cause: new Error("unreachable"),
        }),
      }),
    ),
  ),
);

const makeForkLayer = (env: Record<string, string | undefined>) => {
  const envLayer = ConfigProvider.layer(ConfigProvider.fromEnvRecord(env));
  const infra = Layer.mergeAll(
    StateHome.layer.pipe(Layer.provide(envLayer)),
    Layer.orDie(FileLock.layer),
    ProcessInfo.layer,
    RevisionCache.layer,
    DeadHttpLayer,
    envLayer,
  );
  const mid = Layer.mergeAll(
    Leases.layerNoDeps,
    Sessions.layer,
    PageServices.layer,
  ).pipe(Layer.provideMerge(infra));
  const harnessesLayer = Harnesses.layer.pipe(Layer.provideMerge(mid));
  const claimsLayer = Claims.layer.pipe(Layer.provideMerge(harnessesLayer));
  const presenceLayer = Presence.layer.pipe(Layer.provideMerge(claimsLayer));
  const deliveryLayer = Delivery.layer.pipe(Layer.provideMerge(presenceLayer));
  return Thread.layer.pipe(
    Layer.provideMerge(deliveryLayer),
    Layer.provideMerge(BunServices.layer),
  );
};

describe("agents/page-repair, instructions, forks, summary-fork, turn-end-check", () => {
  it("computes word diffs, safe single-occurrence fixedSource swaps, and pageText caps", () => {
    const changes = diffChanges(
      "Status is draft right now\nSecond paragraph unchanged",
      "Status is shipped right now\nSecond paragraph unchanged",
    );
    assert.deepStrictEqual(changes, [{ old: "draft", new: "shipped" }]);
    const line = activatedLine("/tmp/p", changes, [{ summary: "Updated status." }]);
    assert.include(line, '"draft" to "shipped"');
    assert.include(line, "Updated status");

    // Safe single-occurrence replacement preserving whitespace.
    const html = "<html><body><p>Build status:\n  pending\nnow.</p></body></html>";
    const ok = fixedSource(html, {
      words: "Build status: pending now.",
      replacement: "Build status: green now.",
    });
    assert.isDefined(ok);
    assert.deepStrictEqual(ok![1], { old: "pending", new: "green" });
    assert.include(ok![0], "Build status:\n  green\nnow.");

    // Refuses HTML tags in replacement.
    assert.isUndefined(
      fixedSource(html, {
        words: "pending",
        replacement: "<b>green</b>",
      }),
    );

    // Refuses ambiguous multi-occurrence words.
    assert.isUndefined(
      fixedSource("<html><body><p>pending</p><p>pending</p></body></html>", {
        words: "pending",
        replacement: "green",
      }),
    );

    // Refuses <pre> word-count change across line breaks.
    assert.isUndefined(
      fixedSource("<html><body><pre>alpha\nbeta</pre></body></html>", {
        words: "alpha beta",
        replacement: "one two three",
      }),
    );

    // Truncates pageText past PAGE_TEXT_CHARS on a line boundary.
    const big = `${"a".repeat(1000)}\n`.repeat(350);
    const capped = pageText(big);
    assert.isBelow(capped.length, big.length);
    assert.include(capped, "Leaf cut the page's text here");
    assert.isAtMost(capped.indexOf("[Leaf cut"), PAGE_TEXT_CHARS + 5);

    // Parses writer === N: Title blocks and drops duplicate ask numbers.
    const parsed = parseWrittenThreads(
      "=== 1: First ask\nBody one\n=== 2: Second ask\nBody two\n=== 2: Duplicate\nIgnored",
    );
    assert.strictEqual(parsed.size, 1);
    assert.deepStrictEqual(parsed.get(1), { title: "First ask", text: "Body one" });
  });

  it.live(
    "runs readAnswer, line fork look/ask/route, summary fork, and turn-end-check checked -> written -> repaired",
    () =>
      Effect.gen(function* () {
        const fs = yield* FileSystem.FileSystem;
        const pathService = yield* Path.Path;
        const dir = yield* fs.makeTempDirectoryScoped({ prefix: "leaf-fork-test-" });
        const stateHome = pathService.join(dir, "state");
        const pageDir = yield* canonicalPath(pathService.join(dir, "page"));
        yield* fs.makeDirectory(pageDir, { recursive: true });
        yield* fs.writeFileString(pathService.join(pageDir, EVENTS_FILE), "");
        yield* fs.writeFileString(
          pathService.join(pageDir, "layer.json"),
          JSON.stringify({
            format: `leaf-layer/${KERNEL_PROTOCOL}`,
            packages: ["default"],
          }),
        );
        yield* fs.writeFileString(
          pathService.join(pageDir, "index.html"),
          "<!doctype html><html><head><title>Turn End</title></head><body><p>Status is pending right now.</p></body></html>",
        );

        // readAnswer extracts embedded JSON object & validates schema.
        const decoded = yield* readAnswer('Sure: {"line": "checking logs"}', {
          type: "object",
          properties: { line: WORDS_SCHEMA },
          required: ["line"],
          additionalProperties: false,
        });
        assert.strictEqual(decoded["line"], "checking logs");
        assert.strictEqual(lightFork("f1", "hi", { kind: "line" }).do, "light-fork");

        const env = {
          XDG_STATE_HOME: stateHome,
          CLAUDE_CODE_SESSION_ID: "sess-fork",
          CLAUDE_PID: String(process.pid),
        };
        const layer = makeForkLayer(env);

        yield* Effect.gen(function* () {
          const claims = yield* Claims;
          const harnesses = yield* Harnesses;
          const sessions = yield* Sessions;
          const presence = yield* Presence;

          const harness = (yield* harnesses.fromEnv)!;
          const claim = yield* claims.prepare(harness, pageDir, dir);
          yield* claims.publish(pageDir, claim);
          const turn = (yield* sessions.promptTurn(harness.session, "turn-1"))!;
          const turnOpened =
            turn.turn.kind !== "unstarted" && turn.turn.openedAt !== null
              ? DateTime.formatIso(turn.turn.openedAt)
              : null;

          yield* withActivatedPage(pageDir, () => Effect.void);

          // Initial lineLook snapshots seq after r1 activation.
          const [initialReports, seqAfter] = yield* lineLook(
            harness.session,
            pageDir,
            null,
          );
          assert.strictEqual(initialReports.length, 0);
          assert.strictEqual(seqAfter, 1);

          // User posts a comment -> lineLook finds a round -> lineAsk produces a line fork -> lineStep posts ephemeral progress line!
          const comment = yield* withPageTransaction(pageDir, {}, (txn) =>
            txn
              .appendAdmitted({
                kind: "comment",
                author: "user",
                revision: 1,
                text: "Check the retry timing",
              })
              .pipe(Effect.map((r) => r.record)),
          );
          const [reports] = yield* lineLook(harness.session, pageDir, seqAfter);
          assert.strictEqual(reports.length, 1);
          assert.strictEqual(reports[0]!.do, "report");

          const basis = {
            page: pageDir,
            thread: comment.id,
            inputs: [comment.id],
          };
          const askedForks = yield* lineAsk(harness.session, basis, []);
          assert.strictEqual(askedForks.length, 1);
          assert.strictEqual(askedForks[0]!.do, "light-fork");

          const routed = yield* lineStep(harness.session, {
            do: "light-fork",
            basis: { kind: "line", thread: basis, running: [] },
            answer: JSON.stringify({ line: "checking the retry timing" }),
          });
          assert.isNotNull(routed);
          assert.strictEqual(routed!["outcome"], "posted");

          // Summary fork declined outcome works cleanly.
          const declined = yield* summaryTakeAnswer(harness.session, {
            basis: {
              kind: "summary",
              page: pageDir,
              thread: comment.id,
              from: comment.id,
              through: comment.id,
              inputs: [comment.id],
              seq: comment.seq,
            },
            answer: JSON.stringify({ fold: false }),
          });
          assert.strictEqual(declined["outcome"], "declined");

          // A range the page refuses fails with its reason, which the agent hears.
          const refused = yield* summaryTakeAnswer(harness.session, {
            basis: {
              kind: "summary",
              page: pageDir,
              thread: comment.id,
              from: comment.id,
              through: comment.id,
              inputs: [comment.id],
              seq: comment.seq,
            },
            answer: JSON.stringify({
              from: comment.id,
              through: comment.id,
              text: "They asked.",
            }),
          });
          assert.strictEqual(refused["outcome"], "failed");

          // Turn-end check: build pageFacts + forkPrompt + turnEnded.
          const events = yield* readEvents(pageDir);
          const reading = yield* presence.readWork(pageDir, events);
          const facts = yield* pageFacts(reading);
          const promptText = yield* forkPrompt([facts]);
          assert.include(promptText, "<leaf-fork-check>");
          assert.include(promptText, pageDir);

          const startedCheck = yield* turnEnded(harness.session, [facts]);
          assert.isNotNull(startedCheck);
          assert.strictEqual(startedCheck!.do.length, 1);

          // Checked answer with a safe stale fix + an ask -> returns writer completion!
          const checkPayload = {
            done: "ok",
            basis: { kind: "check", turn: "turn-1", opened: turnOpened },
            answer: JSON.stringify({
              asks: [
                {
                  page: pageDir,
                  title: "Ship tonight?",
                  text: "Ask whether to ship tonight or tomorrow.",
                  passage: "",
                  again: "",
                  quote: "Should we ship tonight?",
                },
              ],
              findings: [
                {
                  kind: "stale",
                  page: pageDir,
                  summary: "Status says pending instead of green",
                  quote: "All checks green",
                  edit: {
                    words: "Status is pending right now.",
                    replacement: "Status is green right now.",
                  },
                },
              ],
            }),
          };

          const checkResult = yield* checked(harness.session, checkPayload);
          const doList = checkResult["do"] as ReadonlyArray<
            Readonly<Record<string, unknown>>
          >;
          assert.strictEqual(doList.length, 1);
          assert.strictEqual(doList[0]!["do"], "complete");

          // Writer completion replies with formatted thread -> written posts ask AND applies safe fix to index.html!
          const writtenResult = yield* written(harness.session, {
            basis: doList[0]!["basis"],
            text: "=== 1: Ship tonight?\nShould we ship tonight or wait until tomorrow?",
          });
          assert.strictEqual(
            (writtenResult["wrote"] as ReadonlyArray<unknown>).length,
            1,
          );
          assert.strictEqual(
            (writtenResult["changed"] as ReadonlyArray<unknown>).length,
            1,
          );
          const updatedHtml = yield* fs.readFileString(
            pathService.join(pageDir, "index.html"),
          );
          assert.include(updatedHtml, "Status is green right now.");

          const queuedLines = yield* queuedAgentLines(harness.session);
          assert.isAtLeast(queuedLines.length, 2);

          // Repaired step handles unchanged report cleanly (revision is now 2 after written() activated the edited index.html).
          const repair = {
            done: "ok",
            basis: {
              kind: "repair",
              turn: "turn-1",
              opened: turnOpened,
              page: pageDir,
              findings: [
                {
                  kind: "stale",
                  page: pageDir,
                  summary: "Still stale",
                  quote: "old quote",
                },
              ],
              revision: 2,
            },
          };
          const repairResult = yield* repaired(harness.session, {
            ...repair,
            answer: JSON.stringify({ undone: "already fixed" }),
          });
          assert.strictEqual(
            (repairResult["changed"] as ReadonlyArray<unknown>).length,
            0,
          );
          assert.strictEqual(
            (repairResult["told"] as ReadonlyArray<unknown>).length,
            1,
          );

          const saidNothing = yield* repaired(harness.session, {
            ...repair,
            answer: "",
          });
          assert.include(
            String(saidNothing["told"]),
            "The repair fork changed none of the page's words: it said nothing was left undone\n",
          );

          // Verify successfulReplies (applying edits) and registry-driven threadQuestions
          // (both words-only and asking-widget vs exhibit under the real composed registry).
          const finalEvents = yield* readEvents(pageDir);
          const finalReading = yield* presence.readWork(pageDir, finalEvents);
          const postedAsk = (
            writtenResult["wrote"] as ReadonlyArray<Record<string, unknown>>
          )[0]!;
          const askId = String(postedAsk["id"]);
          const questionsMap = threadQuestions(
            finalEvents,
            askId,
            finalReading.registry,
          );
          assert.strictEqual(questionsMap.get(`message:${askId}`), true);

          // A choice with no heading of its own reads as the message that asks it.
          const thread = yield* Thread;
          yield* thread.cmdComment(
            pageDir,
            'Which store?\n\n<lf-options id="store"><lf-option id="store-a" label="A">A</lf-option></lf-options>',
            { question: true, title: "Store" },
          );
          const asked = yield* pageFacts(
            yield* presence.readWork(pageDir, yield* readEvents(pageDir)),
          );
          assert.include(yield* forkPrompt([asked]), "Which store?");

          const widgetQuestionEvents: ReadonlyArray<EventRecord> = [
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
            threadQuestions(widgetQuestionEvents, "w-ask", finalReading.registry).get(
              "message:w-ask",
            ),
            false,
          );
          assert.isUndefined(
            threadQuestions(
              widgetQuestionEvents,
              "w-exhibit",
              finalReading.registry,
            ).get("message:w-exhibit"),
          );
        }).pipe(Effect.provide(layer));
      }).pipe(Effect.scoped, Effect.provide(BunServices.layer)),
  );

  it.live(
    "formats block-per-line pageFacts (Hold N), fires multi-round lineLook after settled 2-msg round (Hold O), locks fixPage (Rarer #4), and records failed transaction errors (Rarer #5)",
    () =>
      Effect.gen(function* () {
        const fs = yield* FileSystem.FileSystem;
        const pathService = yield* Path.Path;
        const dir = yield* fs.makeTempDirectoryScoped({ prefix: "leaf-tec-no45-" });
        const stateHome = pathService.join(dir, "state");
        const pageDir = yield* canonicalPath(pathService.join(dir, "page"));
        yield* fs.makeDirectory(pageDir, { recursive: true });
        yield* fs.writeFileString(pathService.join(pageDir, EVENTS_FILE), "");
        yield* fs.writeFileString(
          pathService.join(pageDir, "layer.json"),
          JSON.stringify({
            format: `leaf-layer/${KERNEL_PROTOCOL}`,
            packages: ["default"],
          }),
        );
        yield* fs.writeFileString(
          pathService.join(pageDir, "index.html"),
          `<!doctype html>
<html>
<head><title>Blocks</title></head>
<body>
  <h1 id="h1">🚀 Block Heading</h1>
  <p id="p1">First 🎉 block paragraph.</p>
  <p id="p2">Second block paragraph.</p>
</body>
</html>`,
        );

        const layer = makeForkLayer({
          XDG_STATE_HOME: stateHome,
          CLAUDE_CODE_SESSION_ID: "sess-no45",
          CLAUDE_PID: String(process.pid),
        });

        yield* Effect.gen(function* () {
          const claims = yield* Claims;
          const sessions = yield* Sessions;
          const presence = yield* Presence;
          const threadService = yield* Thread;

          const lc = yield* sessions.ensure("sess-no45", {
            kind: "pid",
            pid: process.pid,
          });
          yield* claims.publish(pageDir, {
            page: pageDir,
            ts: yield* DateTime.now,
            id: "sess-no45",
            generation: lc.generation,
            acquisition: "acq-no45",
            harness: "claude-code",
            agent: "Claude",
            cwd: dir,
          });
          const turn = yield* sessions.promptTurn("sess-no45", "turn-no45");
          yield* withActivatedPage(pageDir, () => Effect.void);

          // Hold N & Emoji UTF-16 offset regression: pageFacts formats multi-block HTML
          // containing astral-plane emoji cleanly one block per line without shifting offsets!
          const initEvents = yield* readEvents(pageDir);
          const initReading = yield* presence.readWork(pageDir, initEvents);
          const facts = yield* pageFacts(initReading);
          const factLines = facts.text.split("\n").filter((l) => l.trim().length > 0);
          assert.deepStrictEqual(factLines, [
            "🚀 Block Heading",
            "First 🎉 block paragraph.",
            "Second block paragraph.",
          ]);
          assert.deepStrictEqual(facts.owed, []);
          const emptyOwedPrompt = yield* forkPrompt([facts]);
          assert.notInclude(emptyOwedPrompt, "The agent's other open tasks");

          // #11464: on-hold and other open unstarted own tasks appear in `facts.owed`
          // and `forkPrompt` (while started own tasks stay in `facts.started` only).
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
                  waiting_on: "the Monday file",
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
                });
                yield* txn.appendAdmitted({
                  kind: "start",
                  author: "agent",
                  agent: "Claude",
                  session: "sess-no45",
                  item: startedTask.id,
                  text: "building the report now",
                });
                return { heldTask, plainTask, startedTask };
              }),
          );
          const taskEvents = yield* readEvents(pageDir);
          const taskReading = yield* presence.readWork(pageDir, taskEvents);
          const taskFacts = yield* pageFacts(taskReading);
          assert.deepStrictEqual(taskFacts.owed, [
            `${heldTask.id}, "Process Monday export", on hold for: the Monday file`,
            `${plainTask.id}, "Check follow-up"`,
          ]);
          assert.isTrue(taskFacts.started.some((s) => s.item === startedTask.id));
          assert.isFalse(
            taskFacts.owed.some((line) => line.startsWith(`${startedTask.id},`)),
          );
          const owedPrompt = yield* forkPrompt([taskFacts]);
          assert.include(
            owedPrompt,
            "The agent's other open tasks, which the page lists in Tasks:\n" +
              `- ${heldTask.id}, "Process Monday export", on hold for: the Monday file\n` +
              `- ${plainTask.id}, "Check follow-up"`,
          );

          // Hold O: 2-message round 1 settled by agent reply to msg2 -> round 2 msg3 MUST trigger lineLook!
          const { msg1, msg2 } = yield* withPageTransaction(pageDir, {}, (txn) =>
            Effect.gen(function* () {
              const { record: msg1 } = yield* txn.appendAdmitted({
                kind: "comment",
                author: "user",
                revision: 1,
                text: "Round 1 first message",
              });
              const { record: msg2 } = yield* txn.appendAdmitted({
                kind: "reply",
                author: "user",
                revision: 1,
                parent: msg1.id,
                text: "Round 1 second message",
              });
              return { msg1, msg2 };
            }),
          );
          yield* threadService.postReply(
            pageDir,
            { responds: msg2.id },
            { text: "Settled both messages in round 1.", done: true },
          );
          const [, afterRound1] = yield* lineLook("sess-no45", pageDir, null);
          const msg3 = yield* withPageTransaction(pageDir, {}, (txn) =>
            txn
              .appendAdmitted({
                kind: "reply",
                author: "user",
                revision: 1,
                parent: msg1.id,
                text: "Round 2 follow-up message",
              })
              .pipe(Effect.map((r) => r.record)),
          );
          const [round2Reports] = yield* lineLook("sess-no45", pageDir, afterRound1);
          assert.strictEqual(round2Reports.length, 1);
          assert.deepStrictEqual(
            (round2Reports[0]!.basis["thread"] as Record<string, unknown>)["inputs"],
            [msg3.id],
          );

          // Rarer #4: standalone fixPage acquires directory lock and cleanly updates index.html!
          const fixed = yield* fixPage(pageDir, {
            words: "First 🎉 block paragraph.",
            replacement: "Updated 🎉 block paragraph.",
          });
          assert.deepStrictEqual(fixed, {
            old: "First",
            new: "Updated",
          });

          // Rarer #5: failed transaction inside turn-end `checked` records `error` in observation & returns it!
          // Remove events.jsonl write permission or make events.jsonl a directory to trigger non-ENOENT error!
          yield* fs.chmod(pathService.join(pageDir, EVENTS_FILE), 0o000);
          const turnOpened =
            turn !== null &&
            turn.turn.kind !== "unstarted" &&
            turn.turn.openedAt !== null
              ? DateTime.formatIso(turn.turn.openedAt)
              : null;
          const failReport = yield* checked("sess-no45", {
            basis: { kind: "check", turn: "turn-no45", opened: turnOpened },
            answer: JSON.stringify({
              asks: [],
              findings: [
                {
                  kind: "stale",
                  page: pageDir,
                  summary: "Paragraph stale",
                  quote: "Updated block",
                  edit: null,
                },
              ],
            }),
          });
          yield* fs.chmod(pathService.join(pageDir, EVENTS_FILE), 0o644);
          assert.isDefined(failReport["error"]);
          const obsRaw = yield* fs.readFileString(
            pathService.join(pageDir, "observations.jsonl"),
          );
          assert.include(obsRaw, '"error":');
          // `noteObservation` records default `"source":"cli"`.
          assert.include(obsRaw, '"source":"cli"');
        }).pipe(Effect.provide(layer));
      }).pipe(Effect.scoped, Effect.provide(BunServices.layer)),
  );
});
