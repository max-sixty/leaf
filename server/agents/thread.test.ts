/**
 * Contract tests for agent thread operations (`server/agents/thread.ts`):
 * - Reply markup cross-references, document-wide id uniqueness, and `lf-` namespace guard
 * - Multi-session voice attribution, ephemeral progress lines, and declared questions
 * - Predecessor message edits without rewriting raw history
 * - User rewrites, deletions, and withdrawals of messages and reactions
 * - Agent HTML edits with `edit-answered-widget` advice and persistent id reservation
 * - Captured-contract edits on invalid candidate registry and missing-layer refusals
 * - Thread fallback naming and explicit renaming (`thread_title`)
 */
import { BunServices } from "@effect/platform-bun";
import { assert, describe, it } from "@effect/vitest";
import { ConfigProvider, Effect, FileSystem, Layer, Path } from "effect";
import { runMainCli } from "../commands/cli-test-helpers";
import {
  type ThreadPageState,
  type WholePageState,
  cmdPageState,
} from "../commands/page-state";
import { activateSource } from "../records/activation";
import { type EventMap, type EventRecord, readEvents } from "../records/events";
import { actionSummary } from "../records/facts";
import { cmdReport } from "../records/reports";
import { checkSource } from "../records/source-checks";
import { cmdStamp } from "../records/stamping";
import { answerRef, startReading } from "../records/tasks-workflows";
import {
  buildThreads,
  threadStructure,
  unansweredUpdates,
} from "../records/threads";
import { withPageTransaction } from "../records/transaction";
import { LAYER_FILE } from "../source/layer";
import { KERNEL_PROTOCOL } from "../source/registry";
import { EVENTS_FILE, canonicalPath, pluginRoot } from "../storage/files";
import { Claims } from "./claims";
import { Delivery } from "./delivery";
import { Harnesses } from "./harnesses/index";
import { LiveAgentsLayer } from "./live-layer";
import { Sessions } from "./sessions";
import { Thread } from "./thread";

const PLAN_OPENING = '<section id="plan">';

const BASE_PAGE = `<!doctype html>
<html lang="en">
<head>
<title>t</title>
</head>
<body>
<main>
<lf-group id="plan-questions" label="Open questions">${PLAN_OPENING}
  <h2>Plan</h2>
  <p>The cutoff lives in <a href="https://example.test/jobs/backfill.py#L88"><code>jobs/backfill.py:88</code></a>.</p>
  <lf-group id="plan-choice-decision" label="Which plan should lead?">
    <h3 id="plan-choice-question">Which plan should lead?</h3>
    <lf-options id="plan-choice" settled>
      <lf-option id="flag-first" label="Flag first"><small class="lf-tag">effort: low</small><small class="lf-tag">risk: med</small> <strong>Flag first</strong>
        Ship dark.
      </lf-option>
      <lf-option id="backfill-first" label="Backfill first"><small class="lf-tag">effort: med</small><small class="lf-tag">risk: low</small> <strong>Backfill first</strong>
        Verify, then flip. <em>My take: do this first.</em>
      </lf-option>
    </lf-options>
  </lf-group>
</section></lf-group>
</main>
</body>
</html>
`;

const COMMAND_SUBJECTS =
  '<lf-test-worker id="worker" state="waiting" target="goal"><strong>Worker</strong>' +
  '<lf-test-tree id="tree" source="project-worktrees"></lf-test-tree>' +
  "</lf-test-worker>";

const collapseSpaces = (text: string): string => text.replace(/\s+/g, " ").trim();

const makeEnv = (
  stateHome: string,
  options?: {
    readonly session?: string | undefined;
    readonly agent?: string | undefined;
  },
): Record<string, string | undefined> => ({
  XDG_STATE_HOME: stateHome,
  CLAUDE_CODE_SESSION_ID: options?.session ?? "test-session",
  CLAUDE_PID: String(process.pid),
  LEAF_AGENT: options?.agent,
  LEAF_SESSION_ID: undefined,
  CODEX_THREAD_ID: undefined,
  PI_SESSION_ID: undefined,
  ANTIGRAVITY_CONVERSATION_ID: undefined,
});

const makeLayer = (env: Record<string, string | undefined>) => {
  const envLayer = ConfigProvider.layer(ConfigProvider.fromEnvRecord(env));
  return LiveAgentsLayer.pipe(
    Layer.provideMerge(envLayer),
    Layer.provideMerge(BunServices.layer),
  );
};

const makePage = Effect.fnUntraced(function* (options?: {
  readonly html?: string;
  readonly packages?: ReadonlyArray<string>;
  readonly withWorkPackage?: boolean;
}) {
  const fs = yield* FileSystem.FileSystem;
  const pathService = yield* Path.Path;
  const root = yield* fs.realPath(
    yield* fs.makeTempDirectoryScoped({ prefix: "leaf-thread-test-" }),
  );
  const pageDir = yield* canonicalPath(pathService.join(root, "page"));
  const stateHome = pathService.join(root, "state");
  yield* fs.makeDirectory(pageDir, { recursive: true });
  yield* fs.makeDirectory(stateHome, { recursive: true });
  yield* fs.writeFileString(pathService.join(pageDir, EVENTS_FILE), "");

  const packages = [...(options?.packages ?? ["default"])];
  if (options?.withWorkPackage) {
    const repoRoot = yield* pluginRoot();
    const workPkg = pathService.join(repoRoot, "tests", "fixtures", "packages", "work");
    const rel = pathService.relative(pageDir, workPkg);
    packages.push(rel.startsWith(".") ? rel : `./${rel}`);
  }
  yield* fs.writeFileString(
    pathService.join(pageDir, LAYER_FILE),
    JSON.stringify({ format: `leaf-layer/${KERNEL_PROTOCOL}`, packages }),
  );
  yield* fs.writeFileString(
    pathService.join(pageDir, "index.html"),
    options?.html ?? BASE_PAGE,
  );
  return { root, pageDir, stateHome };
});

const appendEvent = (pageDir: string, event: Record<string, unknown>) =>
  withPageTransaction(pageDir, {}, (txn) => txn.appendAdmitted(event)).pipe(
    Effect.map(({ record }) => record),
  );

const stampV1 = (pageDir: string, note = "v1") =>
  Effect.gen(function* () {
    const harnesses = yield* Harnesses;
    const voice = yield* harnesses.messageIdentity;
    return yield* cmdStamp(pageDir, note, { voice });
  });

const readWholeState = (
  pageDir: string,
  options?: Parameters<typeof cmdPageState>[2],
) =>
  cmdPageState(pageDir, undefined, options).pipe(
    Effect.map((state) => state as WholePageState),
  );

const readThreadState = (pageDir: string, threadId: string) =>
  cmdPageState(pageDir, threadId).pipe(Effect.map((state) => state as ThreadPageState));

const owedAnswersOf = (state: WholePageState) => {
  const tasksById = new Map(state.tasks.map((t) => [String(t["id"]), t]));
  const workflowsByInput = new Map(state.workflows.map((w) => [w.input, w]));
  return state.activity.answers.map((entry) => {
    const task = tasksById.get(entry.id)!;
    const sourceId = String((task["source"] as { readonly id: string }).id);
    const wf = workflowsByInput.get(sourceId)!;
    return [wf.input, wf.message, entry.answer] as const;
  });
};

const refFor = (pageDir: string, eventId: string, owner: string | null = null) =>
  answerRef(pageDir, eventId, owner);

describe("agents/thread", () => {
  it.live("allows reply markup to refer to an element on the page and refuses dangling targets", () =>
    Effect.gen(function* () {
      const subjects =
        '<lf-test-plan id="hub"><lf-test-task id="goal" status="active">' +
        `<strong>Goal</strong>${COMMAND_SUBJECTS}</lf-test-task></lf-test-plan>`;
      const { pageDir, stateHome } = yield* makePage({
        html: BASE_PAGE.replace("</section>", `${subjects}</section>`),
        withWorkPackage: true,
      });

      yield* Effect.gen(function* () {
        const thread = yield* Thread;
        yield* stampV1(pageDir);
        yield* appendEvent(pageDir, {
          kind: "comment",
          id: "c1",
          author: "user",
          revision: 1,
          text: "Act?",
        });

        const reply = (target: string) =>
          thread.postAnswer(refFor(pageDir, "c1"), {
            done: true,
            text:
              "Assigned:\n\n" +
              `<lf-test-plan id="quoted"><lf-test-worker id="quoted-worker"` +
              ` state="working" target="${target}"><strong>Worker</strong>` +
              "</lf-test-worker></lf-test-plan>",
          });

        const dangling = yield* reply("nowhere").pipe(Effect.flip);
        assert.include(
          collapseSpaces(dangling.message),
          'target="nowhere" names no element',
        );

        const assigned = yield* reply("goal");
        assert.strictEqual(assigned.responds, "c1");
      }).pipe(Effect.provide(makeLayer(makeEnv(stateHome))));
    }).pipe(Effect.scoped, Effect.provide(BunServices.layer)),
  );

  it.live(
    "enforces one document-wide id universe across page markup, agent replies, and later versions while ignoring tags in user text",
    () =>
      Effect.gen(function* () {
        const fs = yield* FileSystem.FileSystem;
        const pathService = yield* Path.Path;
        const { pageDir, stateHome } = yield* makePage();

        yield* Effect.gen(function* () {
          const thread = yield* Thread;
          yield* activateSource(pageDir);
          yield* appendEvent(pageDir, {
            kind: "comment",
            id: "c1",
            author: "user",
            revision: 1,
            text: "hm",
          });

          const question = (decisionId: string, markup: string) =>
            `<section id="${decisionId}"><h2>Pick?</h2>${markup}</section>`;
          const reply = (markup: string, forEvent?: string) =>
            forEvent !== undefined
              ? thread.postAnswer(refFor(pageDir, forEvent), {
                  done: true,
                  text: `Pick:\n\n${markup}`,
                })
              : thread.postReply(
                  pageDir,
                  { parent: "c1" },
                  { text: `Pick:\n\n${markup}` },
                );

          // `flag-first` is already on the page -> refused.
          const clash = yield* reply(
            question(
              "o-decision",
              '<lf-options id="o"><lf-option id="flag-first" label="A"><strong>A</strong></lf-option></lf-options>',
            ),
            "c1",
          ).pipe(Effect.flip);
          assert.include(clash.message, "flag-first");

          const fresh = yield* reply(
            question(
              "q1-decision",
              '<lf-options id="q1"><lf-option id="q1-a" label="A"><strong>A</strong></lf-option></lf-options>',
            ),
            "c1",
          );
          assert.strictEqual(fresh.responds, "c1");

          // Second reply cannot reuse the first reply's ids, nor duplicate an id within itself.
          const again = yield* reply(
            question(
              "q1-decision",
              '<lf-options id="q1"><lf-option id="q1-b" label="B"><strong>B</strong></lf-option></lf-options>',
            ),
          ).pipe(Effect.flip);
          assert.include(again.message, "q1");

          const selfDup = yield* reply(
            question(
              "q2-decision",
              '<lf-options id="q2"><lf-option id="q2" label="B"><strong>B</strong></lf-option></lf-options>',
            ),
          ).pipe(Effect.flip);
          assert.include(selfDup.message, "duplicate ids");

          // User text never claims ids even when quoting markup tags.
          const followUp = yield* appendEvent(pageDir, {
            kind: "reply",
            author: "user",
            parent: "c1",
            revision: 1,
            text: 'why not <lf-diagram id="quoted"> here?',
          });
          const ok = yield* reply(
            question(
              "quoted-decision",
              '<lf-options id="quoted"><lf-option id="quoted-a" label="A"><strong>A</strong></lf-option></lf-options>',
            ),
            followUp.id,
          );
          assert.strictEqual(ok.responds, followUp.id);

          // A later version taking the reply's id fails source check with `ids-taken-by-messages`.
          yield* fs.writeFileString(
            pathService.join(pageDir, "index.html"),
            BASE_PAGE.replace(PLAN_OPENING, `${PLAN_OPENING}<p id="q1">stolen</p>`),
          );
          const checked = yield* checkSource(pageDir, yield* readEvents(pageDir));
          const taken = checked.errors.find((f) => f.code === "ids-taken-by-messages");
          assert.isDefined(taken);
          assert.deepStrictEqual(taken!.values["ids"], ["q1"]);
        }).pipe(Effect.provide(makeLayer(makeEnv(stateHome))));
      }).pipe(Effect.scoped, Effect.provide(BunServices.layer)),
  );

  it.live("keeps the runtime's lf- id namespace off limits in both page source and reply markup", () =>
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem;
      const pathService = yield* Path.Path;
      const { pageDir, stateHome } = yield* makePage();

      yield* Effect.gen(function* () {
        const thread = yield* Thread;
        yield* fs.writeFileString(
          pathService.join(pageDir, "index.html"),
          BASE_PAGE.replace(PLAN_OPENING, `${PLAN_OPENING}<p id="lf-msg-7">mine</p>`),
        );
        const checked = yield* checkSource(pageDir, yield* readEvents(pageDir));
        const reserved = checked.errors.find((f) => f.code === "reserved-ids");
        assert.isDefined(reserved);
        assert.deepStrictEqual(reserved!.values["ids"], ["lf-msg-7"]);

        yield* fs.writeFileString(pathService.join(pageDir, "index.html"), BASE_PAGE);
        yield* activateSource(pageDir);
        yield* appendEvent(pageDir, {
          kind: "comment",
          id: "c1",
          author: "user",
          revision: 1,
          text: "hm",
        });

        const refused = yield* thread
          .postAnswer(refFor(pageDir, "c1"), {
            done: true,
            text:
              "Pick:\n\n" +
              '<lf-group id="pick-decision" label="Pick?">\n<h2 id="pick-decision-h">Pick?</h2>' +
              '<lf-options id="lf-pick">' +
              '<lf-option id="o1" label="A"><strong>A</strong></lf-option>' +
              "</lf-options></lf-group>",
          })
          .pipe(Effect.flip);
        assert.include(refused.message, "lf- namespace");
        assert.include(refused.message, "lf-pick");
      }).pipe(Effect.provide(makeLayer(makeEnv(stateHome))));
    }).pipe(Effect.scoped, Effect.provide(BunServices.layer)),
  );

  it.live(
    "stamps each agent session's own voice on reports and replies while preserving the hub's claim and version stamp",
    () =>
      Effect.gen(function* () {
        const tasksMarkup =
          '<lf-test-tasks id="tree">' +
          '<lf-test-task id="t-parser" status="active"><strong>Parser</strong></lf-test-task>' +
          "</lf-test-tasks>";
        const { root, pageDir, stateHome } = yield* makePage({
          html: BASE_PAGE.replace("<h2>Plan</h2>", `<h2>Plan</h2>${tasksMarkup}`),
          withWorkPackage: true,
        });

        const hubLayer = makeLayer(
          makeEnv(stateHome, { session: "hub", agent: "Hub" }),
        );
        const worker1Layer = makeLayer(
          makeEnv(stateHome, { session: "worker-1", agent: "Indexer" }),
        );
        const worker2Layer = makeLayer(
          makeEnv(stateHome, { session: "worker-2", agent: "Crawler" }),
        );

        // Hub claims and stamps v1.
        yield* Effect.gen(function* () {
          const harnesses = yield* Harnesses;
          const claims = yield* Claims;
          const harness = (yield* harnesses.fromEnv)!;
          const claim = yield* claims.prepare(harness, pageDir, root);
          yield* claims.publish(pageDir, claim);
          yield* stampV1(pageDir);
          yield* appendEvent(pageDir, {
            kind: "comment",
            id: "c1",
            author: "user",
            revision: 1,
            text: "status?",
          });
        }).pipe(Effect.provide(hubLayer));

        const reference = refFor(pageDir, "c1", "hub");

        // Worker-1 reports, answers c1, and posts a follow-up reply.
        yield* Effect.gen(function* () {
          const harnesses = yield* Harnesses;
          const thread = yield* Thread;
          const voice = yield* harnesses.messageIdentity;
          yield* cmdReport(pageDir, "t-parser", "status", ["value=review"], { voice });
          const answered = yield* thread.postAnswer(reference, {
            done: true,
            text: "The work is ready.",
          });
          assert.strictEqual(answered.responds, "c1");
          yield* thread.postReply(pageDir, { parent: "c1" }, { text: "indexing done" });
        }).pipe(Effect.provide(worker1Layer));

        // Worker-2 posts another reply.
        yield* Effect.gen(function* () {
          const thread = yield* Thread;
          yield* thread.postReply(pageDir, { parent: "c1" }, { text: "crawl running" });
        }).pipe(Effect.provide(worker2Layer));

        // Verify per-event voices and that the hub's claim and page state agent stayed intact.
        yield* Effect.gen(function* () {
          const claims = yield* Claims;
          const events = yield* readEvents(pageDir);
          const versions = events.filter((e) => e.kind === "version");
          assert.deepStrictEqual(
            versions.map((e) => [e["agent"], e["session"]]),
            [["Hub", "hub"]],
          );
          const report = events.find((e) => e.kind === "report")!;
          assert.deepStrictEqual(
            [report["agent"], report["session"]],
            ["Indexer", "worker-1"],
          );
          const replies = events.filter((e) => e.kind === "reply");
          assert.deepStrictEqual(
            replies.map((e) => [e["agent"], e["session"]]),
            [
              ["Indexer", "worker-1"],
              ["Indexer", "worker-1"],
              ["Crawler", "worker-2"],
            ],
          );
          const session = yield* claims.read(pageDir);
          assert.isNotNull(session);
          assert.strictEqual(session!.claim.id, "hub");
          assert.strictEqual(session!.claim.agent, "Hub");
          const state = yield* readWholeState(pageDir);
          assert.strictEqual(state.agent, "Hub");
        }).pipe(Effect.provide(hubLayer));
      }).pipe(Effect.scoped, Effect.provide(BunServices.layer)),
  );

  it.live(
    "takes an owed move in hand with a one-line ephemeral reply while keeping it owed until answered",
    () =>
      Effect.gen(function* () {
        const { root, pageDir, stateHome } = yield* makePage();
        const layer = makeLayer(
          makeEnv(stateHome, { session: "ephem-sess", agent: "Worker" }),
        );

        yield* Effect.gen(function* () {
          const harnesses = yield* Harnesses;
          const claims = yield* Claims;
          const sessions = yield* Sessions;
          const thread = yield* Thread;

          const harness = (yield* harnesses.fromEnv)!;
          const claim = yield* claims.prepare(harness, pageDir, root);
          yield* claims.publish(pageDir, claim);
          yield* sessions.promptTurn(harness.session, "turn-1");
          yield* stampV1(pageDir);

          const commentRecord = yield* appendEvent(pageDir, {
            kind: "comment",
            author: "user",
            revision: 1,
            text: "Check the schedule.",
          });
          const reference = refFor(pageDir, commentRecord.id, "ephem-sess");

          // Multi-line ephemeral progress on an owed turn is refused.
          const refused = yield* thread
            .postAnswer(reference, {
              ephemeral: true,
              text: "Checking the camera.\n\nThen the clock.",
            })
            .pipe(Effect.flip);
          assert.include(refused.message, "reply event is invalid");

          const update = yield* thread.postAnswer(reference, {
            ephemeral: true,
            text: "Checking the camera.",
          });
          assert.strictEqual(update["ephemeral"], true);
          assert.isFalse("responds" in update);
          const started = startReading(update);
          assert.isNotNull(started);
          assert.deepStrictEqual(
            [started!.item, started!.text],
            [commentRecord.id, "Checking the camera."],
          );
          assert.deepStrictEqual((yield* readEvents(pageDir)).at(-1), update);

          let workflows = (yield* readWholeState(pageDir)).workflows;
          assert.strictEqual(workflows.length, 1);
          assert.deepStrictEqual(
            [workflows[0]!.state, workflows[0]!.detail, workflows[0]!.task],
            ["running", "Checking the camera.", commentRecord.id],
          );

          // Newer progress replaces the running status line while the input stays owed.
          yield* thread.postAnswer(reference, {
            ephemeral: true,
            text: "Checking the clock.",
          });
          workflows = (yield* readWholeState(pageDir)).workflows;
          assert.strictEqual(workflows.length, 1);
          assert.strictEqual(workflows[0]!.detail, "Checking the clock.");

          // Final answer settles the owed input and clears the running workflow.
          const completed = yield* thread.postAnswer(reference, {
            done: true,
            text: "The schedule works.",
          });
          assert.strictEqual(completed.responds, commentRecord.id);
          assert.deepStrictEqual((yield* readWholeState(pageDir)).workflows, []);

          // Once nothing is owed, a proactive ephemeral update takes nothing in hand and may span lines.
          const later = yield* thread.postReply(
            pageDir,
            { parent: commentRecord.id },
            {
              ephemeral: true,
              text: "The clock drifts.\n\nWatching it overnight.",
            },
          );
          assert.strictEqual(later.kind, "reply");
        }).pipe(Effect.provide(layer));
      }).pipe(Effect.scoped, Effect.provide(BunServices.layer)),
  );

  it.live("asks the user in a reply only when --question is declared", () =>
    Effect.gen(function* () {
      const { pageDir, stateHome } = yield* makePage();
      const layer = makeLayer(makeEnv(stateHome));

      yield* Effect.gen(function* () {
        const thread = yield* Thread;
        yield* stampV1(pageDir);
        const root = yield* appendEvent(pageDir, {
          kind: "comment",
          id: "c1",
          author: "user",
          revision: 1,
          text: "status?",
        });

        yield* thread.postAnswer(refFor(pageDir, root.id), {
          done: true,
          text: "Complete.",
        });
        yield* thread.postReply(
          pageDir,
          { parent: root.id },
          { text: "Which store?" },
        );
        const asking = yield* thread.postReply(
          pageDir,
          { parent: root.id },
          { text: "Which store?", question: true },
        );
        const state = yield* readWholeState(pageDir);
        assert.deepStrictEqual(
          state.work_lists.questions.map((item) => item.id),
          [`message:${asking.id}`],
        );
      }).pipe(Effect.provide(layer));
    }).pipe(Effect.scoped, Effect.provide(BunServices.layer)),
  );

  it.live(
    "lets a successor agent edit predecessor and sessionless agent messages without rewriting raw history and refuses user messages",
    () =>
      Effect.gen(function* () {
        const { pageDir, stateHome } = yield* makePage();
        const env1 = makeEnv(stateHome, { session: "worker-1", agent: "Indexer" });
        const env2 = makeEnv(stateHome, { session: "worker-2", agent: "Crawler" });
        const layer1 = makeLayer(env1);
        const layer2 = makeLayer(env2);

        const { root, user, reply, revisions } = yield* Effect.gen(function* () {
          const thread = yield* Thread;
          yield* stampV1(pageDir);
          const root = yield* thread.cmdComment(pageDir, "The index is still pending.", {
            title: "Index status",
          });
          const user = yield* appendEvent(pageDir, {
            kind: "comment",
            id: "user-thread",
            author: "user",
            revision: 1,
            text: "What about the crawl?",
          });
          const reply = yield* thread.postAnswer(refFor(pageDir, user.id), {
            done: true,
            text: "The crawl is paused.",
          });

          const revisions: Array<EventRecord> = [];
          for (const [message, text] of [
            [root, "The index is complete."],
            [root, "The index is complete and verified."],
            [reply, "The crawl is running."],
          ] as const) {
            const [rev] = yield* thread.cmdEdit(pageDir, message.id, text);
            assert.isDefined(rev);
            revisions.push(rev!);
          }
          return { root, user, reply, revisions };
        }).pipe(Effect.provide(layer1));

        // Raw `page events` stream keeps originals intact alongside separate edit records.
        const historyCli = yield* runMainCli(["page", "events", pageDir], { env: env1 });
        assert.strictEqual(historyCli.exitCode, 0, historyCli.stderr);
        const rawEvents = historyCli.stdout
          .trim()
          .split("\n")
          .map((line) => JSON.parse(line) as Record<string, unknown>);
        const originals = new Map(
          rawEvents
            .filter((e) => e["kind"] === "comment" || e["kind"] === "reply")
            .map((e) => [String(e["id"]), e]),
        );
        assert.strictEqual(originals.get(root.id)!["text"], "The index is still pending.");
        assert.strictEqual(originals.get(reply.id)!["text"], "The crawl is paused.");
        assert.deepStrictEqual(
          revisions.map((e) => [e["message"], e["text"]]),
          [
            [root.id, "The index is complete."],
            [root.id, "The index is complete and verified."],
            [reply.id, "The crawl is running."],
          ],
        );

        // Whole-page state carries only summary fields; thread state renders latest edited wording.
        yield* Effect.gen(function* () {
          const state = yield* readWholeState(pageDir);
          for (const t of state.threads) {
            assert.deepStrictEqual(Object.keys(t).sort(), [
              "anchor",
              "id",
              "leading",
              "resolved",
              "title",
              "unread",
            ]);
          }
          const shown = new Map<string, Record<string, unknown>>();
          for (const [tid, expectedIds] of [
            [root.id, [root.id]],
            [user.id, [user.id, reply.id]],
          ] as const) {
            const selected = yield* readThreadState(pageDir, tid);
            assert.deepStrictEqual(
              selected.content.map((m) => m["message"]),
              [...expectedIds],
            );
            for (const m of selected.content) {
              shown.set(String(m["message"]), m);
            }
          }
          assert.strictEqual(
            shown.get(root.id)!["text"],
            "The index is complete and verified.",
          );
          assert.strictEqual(shown.get(reply.id)!["text"], "The crawl is running.");
          assert.isTrue(Boolean(shown.get(root.id)!["edited"]));
          assert.isTrue(Boolean(shown.get(reply.id)!["edited"]));
        }).pipe(Effect.provide(layer1));

        // Successor agent edits predecessor and sessionless agent messages, but cannot edit user messages.
        yield* Effect.gen(function* () {
          const thread = yield* Thread;
          const [replacement] = yield* thread.cmdEdit(pageDir, root.id, "Taken over.");
          assert.strictEqual(replacement!["session"], "worker-2");
          assert.strictEqual(replacement!["message"], root.id);

          const before = yield* readEvents(pageDir);
          const userEdit = yield* thread
            .cmdEdit(pageDir, user.id, "Changed.")
            .pipe(Effect.flip);
          assert.include(userEdit.message, "is not agent-authored");
          assert.deepStrictEqual(yield* readEvents(pageDir), before);

          const sessionless = yield* appendEvent(pageDir, {
            kind: "comment",
            author: "agent",
            revision: 1,
            text: "No recorded session owns this.",
          });
          const beforeUnid = yield* readEvents(pageDir);
          assert.strictEqual(beforeUnid.at(-1)!.id, sessionless.id);
          const [unidEdit] = yield* thread.cmdEdit(pageDir, sessionless.id, "Changed.");
          assert.strictEqual(unidEdit!["message"], sessionless.id);
        }).pipe(Effect.provide(layer2));
      }).pipe(Effect.scoped, Effect.provide(BunServices.layer)),
  );

  it.live(
    "treats a user rewrite or empty-text deletion as a turn the agent owes, reopening closed threads and refusing foreign/wordless targets",
    () =>
      Effect.gen(function* () {
        const { pageDir, stateHome } = yield* makePage();
        const layer = makeLayer(
          makeEnv(stateHome, { session: "worker-1", agent: "Worker" }),
        );

        yield* Effect.gen(function* () {
          const thread = yield* Thread;
          const delivery = yield* Delivery;
          yield* stampV1(pageDir);

          const replyFor = (eventId: string, text: string) =>
            thread.postAnswer(refFor(pageDir, eventId), { done: true, text });
          const deliverEvent = (eventId: string) =>
            withPageTransaction(pageDir, {}, (txn) =>
              Effect.gen(function* () {
                const stored = txn.events.find((e) => e.id === eventId)!;
                const batch = yield* delivery.batchData(pageDir, txn, [stored]);
                return yield* delivery.recordDelivery([batch]);
              }),
            );

          const asked = yield* appendEvent(pageDir, {
            kind: "comment",
            author: "user",
            revision: 1,
            text: "Chart 2024.",
          });
          const answer = yield* replyFor(asked.id, "Charted 2024.");
          assert.deepStrictEqual(owedAnswersOf(yield* readWholeState(pageDir)), []);

          const edit = yield* appendEvent(pageDir, {
            kind: "edit",
            author: "user",
            message: asked.id,
            base: asked.id,
            text: "Chart 2025.",
          });
          assert.strictEqual(edit.attention, true);
          assert.deepStrictEqual(owedAnswersOf(yield* readWholeState(pageDir)), [
            [
              edit.id,
              asked.id,
              { kind: "reply", parent: asked.id, responds: edit.id },
            ],
          ]);

          const deliveredEdit = yield* deliverEvent(edit.id);
          const editBatch = deliveredEdit.batches[0]!;
          const editEv = editBatch.events[0]!;
          assert.deepStrictEqual([editEv["text"], editEv["was"]], [
            "Chart 2025.",
            "Chart 2024.",
          ]);
          const editHandling = (editEv["handling"] as ReadonlyArray<string>).map(
            (ref) => editBatch.handling![ref]!,
          );
          assert.isTrue(editHandling.some((clause) => clause.includes("user rewrote")));
          assert.deepStrictEqual(
            (
              editBatch.threads[0]!["messages"] as ReadonlyArray<Record<string, unknown>>
            ).map((m) => m["text"]),
            ["Chart 2025.", "Charted 2024."],
          );

          const settled = yield* replyFor(edit.id, "Charted 2025 instead.");
          assert.deepStrictEqual([settled.parent, settled.responds], [asked.id, edit.id]);
          assert.deepStrictEqual(owedAnswersOf(yield* readWholeState(pageDir)), []);

          // Resolving and then rewriting reopens the thread.
          yield* appendEvent(pageDir, {
            kind: "resolve",
            author: "user",
            thread: asked.id,
          });
          const again = yield* appendEvent(pageDir, {
            kind: "edit",
            author: "user",
            message: asked.id,
            base: edit.id,
            text: "Chart both.",
          });
          let [threadRow] = (yield* readWholeState(pageDir)).threads;
          assert.isNull(threadRow!.resolved);
          assert.deepStrictEqual(
            owedAnswersOf(yield* readWholeState(pageDir)).map(([id]) => id),
            [again.id],
          );

          // A question asked after the rewritten words stays the user's even after a typo edit.
          const asking = yield* thread.postAnswer(refFor(pageDir, again.id), {
            question: true,
            text: "Which year goes first?",
          });
          const typo = yield* appendEvent(pageDir, {
            kind: "edit",
            author: "user",
            message: asked.id,
            base: again.id,
            text: "Chart both!",
          });
          [threadRow] = (yield* readWholeState(pageDir)).threads;
          assert.strictEqual(threadRow!.leading, `message:${asking.id}`);
          assert.deepStrictEqual(
            owedAnswersOf(yield* readWholeState(pageDir)).map(([id]) => id),
            [typo.id],
          );

          // Empty text deletes the message in place; delivery notes deletion (not rewrite).
          const gone = yield* appendEvent(pageDir, {
            kind: "edit",
            author: "user",
            message: asked.id,
            base: typo.id,
            text: "",
          });
          assert.deepStrictEqual(
            owedAnswersOf(yield* readWholeState(pageDir)).map(([id]) => id),
            [gone.id],
          );
          const deliveredGone = yield* deliverEvent(gone.id);
          const goneBatch = deliveredGone.batches[0]!;
          const goneEv = goneBatch.events[0]!;
          assert.deepStrictEqual([goneEv["text"], goneEv["was"]], ["", "Chart both!"]);
          const goneHandling = (goneEv["handling"] as ReadonlyArray<string>).map(
            (ref) => goneBatch.handling![ref]!,
          );
          assert.isTrue(goneHandling.some((clause) => clause.includes("deleted")));
          assert.isFalse(
            goneHandling.some((clause) => clause.includes("user rewrote")),
          );
          const firstMsg = (
            goneBatch.threads[0]!["messages"] as ReadonlyArray<Record<string, unknown>>
          )[0]!;
          assert.strictEqual(firstMsg["id"], asked.id);
          assert.strictEqual(firstMsg["text"], "");

          yield* thread.postAnswer(refFor(pageDir, gone.id), { noReply: true });
          assert.deepStrictEqual(owedAnswersOf(yield* readWholeState(pageDir)), []);

          // Foreign, wordless, and unknown message targets are refused without modifying the log.
          const reaction = yield* appendEvent(pageDir, {
            kind: "reply",
            author: "user",
            parent: answer.id,
            revision: 1,
            emoji: "👍",
          });
          const before = yield* readEvents(pageDir);
          for (const [target, refusalCode] of [
            [answer.id, "foreign-message"],
            [reaction.id, "wordless-message"],
            ["no-such-message", "unknown-message"],
          ] as const) {
            const err = yield* appendEvent(pageDir, {
              kind: "edit",
              author: "user",
              message: target,
              base: target,
              text: "x",
            }).pipe(Effect.flip);
            assert.strictEqual(err._tag, "EventRefusedError");
            if (err._tag === "EventRefusedError") {
              assert.strictEqual(err.finding.code, refusalCode);
            }
          }
          assert.deepStrictEqual(yield* readEvents(pageDir), before);
        }).pipe(Effect.provide(layer));
      }).pipe(Effect.scoped, Effect.provide(BunServices.layer)),
  );

  it.live(
    "rewrites agent message HTML against the active revision, reports edit-answered-widget findings, and keeps retired ids reserved",
    () =>
      Effect.gen(function* () {
        const fs = yield* FileSystem.FileSystem;
        const pathService = yield* Path.Path;
        const { pageDir, stateHome } = yield* makePage();
        const env = makeEnv(stateHome, { session: "edit-html", agent: "Worker" });
        const layer = makeLayer(env);

        const options = (name: string, ...picks: ReadonlyArray<string>) =>
          `<lf-options id="${name}">` +
          picks.map((p) => `<lf-option id="${name}-${p}">${p}</lf-option>`).join("") +
          "</lf-options>";

        const cliComment = (text: string) =>
          runMainCli(
            ["thread", "create", pageDir, "--title", "Ask", "--text", text],
            { env },
          );
        const cliEdit = (message: string, text: string) =>
          runMainCli(["thread", "edit", pageDir, message, "--text", text], { env });

        yield* Effect.gen(function* () {
          yield* stampV1(pageDir);

          const askedRes = yield* cliComment(`Ship it?\n\n${options("ship", "now")}`);
          assert.strictEqual(askedRes.exitCode, 0, askedRes.stderr || askedRes.stdout);
          const asked = JSON.parse(askedRes.stdout) as { id: string };

          const chosen = yield* appendEvent(pageDir, {
            kind: "action",
            author: "user",
            revision: 1,
            widget: "ship",
            verb: "choose",
            detail: { value: ["ship-now"] },
            answered: true,
          });

          const said = () =>
            readEvents(pageDir).pipe(
              Effect.map((events) =>
                actionSummary(
                  events.find((e) => e.id === chosen.id)! as EventMap["action"],
                ),
              ),
            );

          // Advance the page to r2 so the edit is checked against r2.
          yield* fs.writeFileString(
            pathService.join(pageDir, "index.html"),
            BASE_PAGE.replace("<title>t</title>", "<title>Second</title>"),
          );
          yield* stampV1(pageDir, "v2");

          const relabel = options("ship", "tonight", "later").replace(
            "ship-tonight",
            "ship-now",
          );
          const relabelled = yield* cliEdit(asked.id, `Ship it?\n\n${relabel}`);
          assert.strictEqual(
            relabelled.exitCode,
            0,
            relabelled.stderr || relabelled.stdout,
          );
          const relabelledJson = JSON.parse(relabelled.stdout) as {
            records: ReadonlyArray<{ revision?: number }>;
            findings: ReadonlyArray<{
              code: string;
              at?: string;
              values: { kept: boolean };
            }>;
          };
          assert.strictEqual(relabelledJson.records[0]!.revision, 2);
          assert.deepStrictEqual(
            relabelledJson.findings.map((f) => [f.code, f.values.kept]),
            [["edit-answered-widget", true]],
          );
          let drawn = threadStructure(yield* readEvents(pageDir));
          assert.isTrue(drawn.byId.has("ship-later"));
          assert.deepStrictEqual(yield* said(), { form: "choice", chosen: ["now"] });

          // Own-words answer rests on the widget alone, reporting `<lf-options id=route>` kept=true.
          const routeRes = yield* cliComment(`Which route?\n\n${options("route", "a")}`);
          assert.strictEqual(routeRes.exitCode, 0, routeRes.stderr || routeRes.stdout);
          const route = JSON.parse(routeRes.stdout) as { id: string };
          yield* appendEvent(pageDir, {
            kind: "action",
            author: "user",
            revision: 2,
            widget: "route",
            verb: "choose",
            detail: { value: [], words: ["Mine"] },
            answered: true,
          });
          const reworded = yield* cliEdit(
            route.id,
            `Which route, then?\n\n${options("route", "a")}`,
          );
          assert.strictEqual(reworded.exitCode, 0, reworded.stderr || reworded.stdout);
          const rewordedJson = JSON.parse(reworded.stdout) as {
            findings: ReadonlyArray<{ at?: string; values: { kept: boolean } }>;
          };
          assert.deepStrictEqual(
            rewordedJson.findings.map((f) => [f.at, f.values.kept]),
            [["<lf-options id=route>", true]],
          );

          // Keeping the widget without the chosen option reports kept=false.
          const replaced = yield* cliEdit(
            asked.id,
            `Ship it?\n\n${options("ship", "later")}`,
          );
          assert.strictEqual(replaced.exitCode, 0, replaced.stderr || replaced.stdout);
          const replacedJson = JSON.parse(replaced.stdout) as {
            findings: ReadonlyArray<{ code: string; values: { kept: boolean } }>;
          };
          assert.deepStrictEqual(
            replacedJson.findings.map((f) => [f.code, f.values.kept]),
            [["edit-answered-widget", false]],
          );

          // Dropping all markup reports kept=false and removes the widget from active threadStructure.
          const withdrawn = yield* cliEdit(asked.id, "Withdrawn: the plan changed.");
          assert.strictEqual(
            withdrawn.exitCode,
            0,
            withdrawn.stderr || withdrawn.stdout,
          );
          const withdrawnJson = JSON.parse(withdrawn.stdout) as {
            findings: ReadonlyArray<{ code: string; values: { kept: boolean } }>;
          };
          assert.deepStrictEqual(
            withdrawnJson.findings.map((f) => [f.code, f.values.kept]),
            [["edit-answered-widget", false]],
          );
          drawn = threadStructure(yield* readEvents(pageDir));
          assert.isFalse(drawn.fragments.has(asked.id));
          assert.isFalse(drawn.ids.has("ship"));
          assert.deepStrictEqual(yield* said(), { form: "choice", chosen: ["now"] });

          // Retired ids remain reserved for the original message: another message is refused, restoring succeeds.
          const taken = yield* cliComment(`Ship it?\n\n${options("ship", "now")}`);
          assert.notStrictEqual(taken.exitCode, 0);
          assert.include(taken.stdout, "ids-taken");
          const restored = yield* cliEdit(
            asked.id,
            `Ship it?\n\n${options("ship", "now")}`,
          );
          assert.strictEqual(restored.exitCode, 0, restored.stderr || restored.stdout);

          // Widening a plain message with new widgets emits no findings; clashing with another's id is refused.
          const plainRes = yield* cliComment("Which store?");
          assert.strictEqual(plainRes.exitCode, 0, plainRes.stderr || plainRes.stdout);
          const plain = JSON.parse(plainRes.stdout) as { id: string };
          const widened = yield* cliEdit(
            plain.id,
            `Which store?\n\n${options("store", "redis")}`,
          );
          assert.strictEqual(widened.exitCode, 0, widened.stderr || widened.stdout);
          assert.isUndefined(JSON.parse(widened.stdout).findings);
          drawn = threadStructure(yield* readEvents(pageDir));
          assert.isTrue(drawn.fragments.get(plain.id)!.byId.has("store"));

          const before = yield* readEvents(pageDir);
          const clash = yield* cliEdit(
            plain.id,
            `Which store?\n\n${options("ship", "redis")}`,
          );
          assert.notStrictEqual(clash.exitCode, 0);
          assert.include(clash.stdout, "ids-taken");
          assert.deepStrictEqual(yield* readEvents(pageDir), before);
        }).pipe(Effect.provide(layer));
      }).pipe(Effect.scoped, Effect.provide(BunServices.layer)),
  );

  it.live("edits against the captured active contract even when candidate page/registry.json is invalid", () =>
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem;
      const pathService = yield* Path.Path;
      const { pageDir, stateHome } = yield* makePage();
      const layer = makeLayer(
        makeEnv(stateHome, { session: "worker-1", agent: "Indexer" }),
      );

      yield* Effect.gen(function* () {
        const thread = yield* Thread;
        const activated = yield* activateSource(pageDir);
        assert.isNull(activated.error);
        assert.strictEqual(activated.revision, 1);

        const message = yield* appendEvent(pageDir, {
          kind: "comment",
          author: "agent",
          agent: "Indexer",
          session: "worker-1",
          revision: 1,
          text: "The old layer can render this message.",
        });
        yield* fs.makeDirectory(pathService.join(pageDir, "page"), { recursive: true });
        yield* fs.writeFileString(
          pathService.join(pageDir, "page", "registry.json"),
          "{",
        );

        const before = yield* readEvents(pageDir);
        yield* thread.cmdEdit(pageDir, message.id, "Revised.");
        const after = yield* readEvents(pageDir);
        assert.deepStrictEqual(after.slice(0, -1), before);
        assert.strictEqual(after.at(-1)!["text"], "Revised.");
      }).pipe(Effect.provide(layer));
    }).pipe(Effect.scoped, Effect.provide(BunServices.layer)),
  );

  for (const [label, markup] of [
    ["plain text", ""],
    ["widget markup", '<lf-diagram id="f"><pre>graph LR\n  A --> B</pre></lf-diagram>'],
  ] as const) {
    it.live(`refuses an addressed reply (${label}) when layer.json is missing`, () =>
      Effect.gen(function* () {
        const fs = yield* FileSystem.FileSystem;
        const pathService = yield* Path.Path;
        const { pageDir, stateHome } = yield* makePage();
        const layer = makeLayer(makeEnv(stateHome));

        yield* Effect.gen(function* () {
          const thread = yield* Thread;
          const activated = yield* activateSource(pageDir);
          assert.isNull(activated.error);
          assert.strictEqual(activated.revision, 1);

          yield* fs.remove(pathService.join(pageDir, LAYER_FILE));
          yield* appendEvent(pageDir, {
            kind: "comment",
            id: "c1",
            author: "user",
            revision: 1,
            text: "hm",
          });
          const before = yield* readEvents(pageDir);

          const err = yield* thread
            .postAnswer(refFor(pageDir, "c1"), {
              done: true,
              text: markup ? `See:\n\n${markup}` : "See:",
            })
            .pipe(Effect.flip);
          assert.include(err.message, "has no layer.json");
          assert.include(err.message, "run `leaf page init`");
          assert.deepStrictEqual(yield* readEvents(pageDir), before);
        }).pipe(Effect.provide(layer));
      }).pipe(Effect.scoped, Effect.provide(BunServices.layer)),
    );
  }

  it.live("refuses opening an agent comment when layer.json is missing", () =>
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem;
      const pathService = yield* Path.Path;
      const { pageDir, stateHome } = yield* makePage();
      const layer = makeLayer(makeEnv(stateHome));

      yield* Effect.gen(function* () {
        const thread = yield* Thread;
        yield* stampV1(pageDir);
        yield* fs.remove(pathService.join(pageDir, LAYER_FILE));
        const before = yield* readEvents(pageDir);

        const err = yield* thread
          .cmdComment(pageDir, "Still posts", { quote: "Ship dark", title: "Note" })
          .pipe(Effect.flip);
        assert.include(err.message, "has no layer.json");
        assert.include(err.message, "run `leaf page init`");
        assert.deepStrictEqual(yield* readEvents(pageDir), before);
      }).pipe(Effect.provide(layer));
    }).pipe(Effect.scoped, Effect.provide(BunServices.layer)),
  );

  it.live("keeps an answered reaction withdrawn in place while removing unanswered reactions", () =>
    Effect.gen(function* () {
      const { pageDir, stateHome } = yield* makePage();
      const layer = makeLayer(makeEnv(stateHome));

      yield* Effect.gen(function* () {
        const thread = yield* Thread;
        yield* stampV1(pageDir);

        const mark = yield* appendEvent(pageDir, {
          kind: "comment",
          author: "user",
          revision: 1,
          emoji: "✂️",
          anchor: { element: "plan", quote: "Ship dark" },
        });
        const answer = yield* thread.postReply(
          pageDir,
          { parent: mark.id },
          { text: "Which part is long?" },
        );
        const nod = yield* appendEvent(pageDir, {
          kind: "reply",
          author: "user",
          revision: 1,
          parent: answer.id,
          emoji: "👍",
        });
        const kept = yield* thread.postReply(
          pageDir,
          { parent: nod.id },
          { text: "Keeping that part." },
        );
        const loose = yield* appendEvent(pageDir, {
          kind: "reply",
          author: "user",
          revision: 1,
          parent: kept.id,
          emoji: "👍",
        });
        yield* thread.cmdResolve(pageDir, loose.id);

        const undos: Array<EventRecord> = [];
        for (const gesture of [loose, nod, mark] as const) {
          undos.push(
            yield* appendEvent(pageDir, {
              kind: "undo",
              author: "user",
              undoes: gesture.id,
            }),
          );
        }
        assert.deepStrictEqual(
          undos.map((u) => u.attention),
          [true, true, true],
        );

        const folded = buildThreads(yield* readEvents(pageDir), new Map()).get(mark.id)!;
        assert.deepStrictEqual(
          folded.msgs.map((m) => m.id),
          [mark.id, answer.id, nod.id, kept.id],
        );
        for (const [gesture, undo, said] of [
          [mark, undos[2]!, "✂️"],
          [nod, undos[1]!, "👍"],
        ] as const) {
          const placed = folded.msgs.find((m) => m.id === gesture.id)!;
          assert.isUndefined(placed.emoji);
          assert.strictEqual(placed.text, "");
          assert.deepStrictEqual(placed.withdrawn, {
            id: undo.id,
            ts: undo.ts,
            was: said,
          });
        }
        assert.deepStrictEqual(unansweredUpdates(folded), []);
        assert.strictEqual(folded.resolved?.kind, "resolve");

        const allState = yield* readWholeState(pageDir, { includeFinished: true });
        assert.deepStrictEqual(
          allState.threads.map((t) => t.id),
          [mark.id],
        );
      }).pipe(Effect.provide(layer));
    }).pipe(Effect.scoped, Effect.provide(BunServices.layer)),
  );

  it.live(
    "keeps an answered user message withdrawn in place, removes unanswered messages/threads, and refuses editing withdrawn messages",
    () =>
      Effect.gen(function* () {
        const { pageDir, stateHome } = yield* makePage();
        const layer = makeLayer(makeEnv(stateHome));

        yield* Effect.gen(function* () {
          const thread = yield* Thread;
          yield* stampV1(pageDir);

          const asked = yield* appendEvent(pageDir, {
            kind: "comment",
            author: "user",
            revision: 1,
            text: "Too long?",
          });
          const answer = yield* thread.postAnswer(refFor(pageDir, asked.id), {
            question: true,
            text: "Which part?",
          });
          const said = yield* appendEvent(pageDir, {
            kind: "reply",
            author: "user",
            revision: 1,
            parent: answer.id,
            text: "The rollout section.",
          });
          const kept = yield* thread.postAnswer(refFor(pageDir, said.id), {
            done: true,
            text: "Cutting it.",
          });
          const loose = yield* appendEvent(pageDir, {
            kind: "reply",
            author: "user",
            revision: 1,
            parent: kept.id,
            text: "And the appendix.",
          });
          const lone = yield* appendEvent(pageDir, {
            kind: "comment",
            author: "user",
            revision: 1,
            text: "Typo here.",
          });

          const undos: Array<EventRecord> = [];
          for (const gesture of [lone, loose, said] as const) {
            undos.push(
              yield* appendEvent(pageDir, {
                kind: "undo",
                author: "user",
                undoes: gesture.id,
              }),
            );
          }
          assert.deepStrictEqual(
            undos.map((u) => u.attention),
            [true, true, true],
          );

          const threads = buildThreads(yield* readEvents(pageDir), new Map());
          assert.deepStrictEqual([...threads.keys()], [asked.id]);
          const folded = threads.get(asked.id)!;
          assert.deepStrictEqual(
            folded.msgs.map((m) => m.id),
            [asked.id, answer.id, said.id, kept.id],
          );
          const placed = folded.msgs[2]!;
          assert.strictEqual(placed.text, "");
          assert.deepStrictEqual(placed.withdrawn, {
            id: undos[2]!.id,
            ts: undos[2]!.ts,
            was: "The rollout section.",
          });
          assert.deepStrictEqual(unansweredUpdates(folded), []);

          const state = yield* readWholeState(pageDir);
          assert.deepStrictEqual(
            state.threads.map((t) => t.id),
            [asked.id],
          );
          assert.deepStrictEqual(owedAnswersOf(state), []);

          const refused = yield* appendEvent(pageDir, {
            kind: "edit",
            author: "user",
            message: said.id,
            base: said.id,
            text: "The rollout.",
          }).pipe(Effect.flip);
          assert.strictEqual(refused._tag, "EventRefusedError");
          if (refused._tag === "EventRefusedError") {
            assert.strictEqual(refused.finding.code, "withdrawn-message");
          }
        }).pipe(Effect.provide(layer));
      }).pipe(Effect.scoped, Effect.provide(BunServices.layer)),
  );

  it.live("names a thread on first agent reply and renames via thread_title without altering message speech", () =>
    Effect.gen(function* () {
      const { pageDir, stateHome } = yield* makePage();
      const layer = makeLayer(makeEnv(stateHome));

      yield* Effect.gen(function* () {
        const thread = yield* Thread;
        const delivery = yield* Delivery;
        yield* stampV1(pageDir);

        const root = yield* appendEvent(pageDir, {
          kind: "comment",
          author: "user",
          revision: 1,
          text: "I was wondering whether the workshop should use the terrace.",
        });
        assert.isNull((yield* readWholeState(pageDir)).threads[0]!.title);

        const reply = yield* thread.postAnswer(refFor(pageDir, root.id), {
          done: true,
          text: "The terrace works.",
        });
        const expectedTitle =
          "I was wondering whether the workshop should use the terrace.";
        assert.strictEqual(reply["title"], expectedTitle);
        assert.deepStrictEqual((yield* readEvents(pageDir)).at(-1), reply);
        assert.strictEqual(
          (yield* readWholeState(pageDir)).threads[0]!.title,
          expectedTitle,
        );

        // Later replies preserve the initial title; explicit rename emits `thread_title`.
        const followup = yield* thread.postReply(
          pageDir,
          { parent: root.id },
          { text: "Check the access route." },
        );
        assert.strictEqual(
          (yield* readWholeState(pageDir)).threads[0]!.title,
          expectedTitle,
        );

        const [titleRecord] = yield* thread.cmdEdit(pageDir, root.id, undefined, {
          title: "Terrace accessibility",
        });
        assert.deepStrictEqual(
          [titleRecord!.kind, titleRecord!["thread"], titleRecord!["title"]],
          ["thread_title", root.id, "Terrace accessibility"],
        );

        const batchThread = yield* withPageTransaction(pageDir, {}, (txn) =>
          delivery
            .batchData(pageDir, txn, [titleRecord!])
            .pipe(Effect.map((b) => b.threads[0]!)),
        );
        assert.strictEqual(batchThread["title"], "Terrace accessibility");
        assert.deepStrictEqual(
          (
            batchThread["messages"] as ReadonlyArray<Record<string, unknown>>
          ).map((m) => m["text"]),
          [root["text"], reply["text"], followup["text"]],
        );

        const selected = yield* readThreadState(pageDir, root.id);
        assert.deepStrictEqual(
          selected.content.map((m) => m["message"]),
          [root.id, reply.id, followup.id],
        );
        assert.strictEqual(selected.thread.title, "Terrace accessibility");
      }).pipe(Effect.provide(layer));
    }).pipe(Effect.scoped, Effect.provide(BunServices.layer)),
  );
});
