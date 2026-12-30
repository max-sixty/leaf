import { assert, it } from "@effect/vitest";
import { Window } from "happy-dom";
import {
  Clock,
  ConfigProvider,
  Duration,
  Effect,
  Fiber,
  FileSystem,
  Layer,
  Path,
  Schedule,
} from "effect";
import { ChildProcess, ChildProcessSpawner } from "effect/process";
import { queuedAgentLines } from "../agents/agent-queue";
import { killServerProcs, makeRealLiveLayer } from "../agents/journeys-test-helpers";
import { hook, hookContext, testWorkspaceLayer } from "../agents/test-helpers";
import { Sessions } from "../agents/sessions";
import { type EventRecord, readEvents } from "../records/events";
import { readObservations } from "../records/observations";
import { answerRef } from "../records/tasks";
import { buildThreads, updatesToAnswer } from "../records/threads";
import { withPageTransaction } from "../records/transaction";
import { SCRUBBED_IDENTITY_OVERLAY } from "../agents/harnesses/types";
import { FileLock } from "../platform/file-lock";
import { listProcesses, ProcessInfo } from "../platform/process-info";
import { SERVICE, SERVICE_FILE } from "../serving/service-record";
import { RevisionCache } from "../source/revisions";
import {
  canonicalPath,
  EVENTS_FILE,
  KERNEL_PROTOCOL,
  PACKAGES_DIR,
} from "../storage/files";
import { StateHome } from "../storage/state-home";
import {
  getMainTs,
  runMainCli,
  runMainCliWithStdin,
  runMainProcess,
  runProcess,
} from "./cli-test-helpers";

const SERVED_PAGE =
  '<!doctype html><html lang="en"><head><title>P</title></head><body><main class="layout-column"><h1 id="top">P</h1><p id="words">Some words.</p></main></body></html>';

const sessionEnv = (stateHome: string, session: string | undefined) => ({
  ...SCRUBBED_IDENTITY_OVERLAY,
  XDG_STATE_HOME: stateHome,
  CLAUDE_CODE_SESSION_ID: session,
  CLAUDE_PID: session === undefined ? undefined : String(process.pid),
});

/** Run a command that must succeed, and return the JSON it prints. */
const leafJson = Effect.fnUntraced(function* (
  env: Record<string, string | undefined>,
  ...args: ReadonlyArray<string>
) {
  const ran = yield* runMainCli(args, { env });
  assert.strictEqual(ran.exitCode, 0, ran.stderr || ran.stdout);
  return JSON.parse(ran.stdout);
});

const stampedPage = Effect.fnUntraced(function* (
  env: Record<string, string | undefined>,
  pageDir: string,
) {
  const fs = yield* FileSystem.FileSystem;
  const pathService = yield* Path.Path;
  yield* leafJson(env, "page", "init", "--no-packages", pageDir);
  yield* fs.writeFileString(pathService.join(pageDir, "index.html"), SERVED_PAGE);
  yield* leafJson(env, "page", "stamp", pageDir, "--text", "First");
  return yield* canonicalPath(pageDir);
});

const servedPage = Effect.fnUntraced(function* (
  env: Record<string, string | undefined>,
  pageDir: string,
) {
  const page = yield* stampedPage(env, pageDir);
  const server = yield* Effect.acquireRelease(
    leafJson(env, "server", "start", page),
    () => leafJson(env, "server", "stop", page).pipe(Effect.scoped, Effect.orDie),
  );
  return { page, url: String(server.url) };
});

const untilAnswers = Effect.fnUntraced(function* (url: string, wanted: boolean) {
  const answers = Effect.tryPromise(() => fetch(url)).pipe(
    Effect.match({ onFailure: () => false, onSuccess: (got) => got.ok }),
  );
  while ((yield* answers) !== wanted) yield* Effect.sleep(Duration.millis(20));
});

const killServer = Effect.fnUntraced(function* (page: string, url: string) {
  yield* killServerProcs(page);
  yield* untilAnswers(url, false);
});

/** What a Claude Code hook prints for the agent, run in this process. */
const claudeHook = (
  env: Record<string, string | undefined>,
  session: string,
  event: string,
  payload: Readonly<Record<string, unknown>> = {},
) =>
  hook("claude-code", event, session, payload).pipe(
    Effect.provide(Layer.fresh(makeRealLiveLayer(env))),
  );

/** What a prompt's hook prints for the agent. */
const promptHook = (env: Record<string, string | undefined>, session: string) =>
  claudeHook(env, session, "UserPromptSubmit");

const comment = (pageDir: string, text: string) =>
  withPageTransaction(pageDir, {}, (txn) =>
    txn.appendAdmitted({ kind: "comment", author: "user", revision: 1, text }),
  ).pipe(Effect.map(({ record }) => record));

/** A delivery to one session of a comment on each of two pages, recorded as one. */
const deliveryOverTwo = Effect.fnUntraced(function* (dir: string) {
  const fs = yield* FileSystem.FileSystem;
  const pathService = yield* Path.Path;
  const stateHome = pathService.join(dir, "state");
  const env = sessionEnv(stateHome, undefined);
  const records = [];
  for (const name of ["moved", "kept"]) {
    const page = yield* stampedPage(env, pathService.join(dir, name));
    yield* comment(page, `About ${name}`);
    const { id } = yield* leafJson(env, "wait", page);
    const deliveries = pathService.join(stateHome, "leaf", "deliveries");
    const file = (yield* fs.readDirectory(deliveries)).find((entry) =>
      entry.startsWith(id),
    )!;
    const path = pathService.join(deliveries, file);
    records.push({
      id: String(id),
      page,
      path,
      record: JSON.parse(yield* fs.readFileString(path)),
    });
  }
  const [first, second] = records as [(typeof records)[0], (typeof records)[0]];
  yield* fs.writeFileString(
    second.path,
    JSON.stringify({
      ...second.record,
      batches: [...first.record.batches, ...second.record.batches],
    }),
  );
  return { env, stateHome, moved: first.page, kept: second.page, delivery: second.id };
});

const madePage = Effect.fn("test.madePage")(function* (
  body: string,
  packages: ReadonlyArray<string> = ["default"],
) {
  const fs = yield* FileSystem.FileSystem;
  const pathService = yield* Path.Path;
  const dir = yield* fs.makeTempDirectoryScoped({ prefix: "leaf-cli-page-" });
  const pageDir = yield* canonicalPath(pathService.join(dir, "page"));
  yield* fs.makeDirectory(pageDir);
  yield* fs.writeFileString(pathService.join(pageDir, EVENTS_FILE), "");
  yield* fs.writeFileString(
    pathService.join(pageDir, "layer.json"),
    JSON.stringify({ format: `leaf-layer/${KERNEL_PROTOCOL}`, packages }) + "\n",
  );
  const write = (markup: string) =>
    fs.writeFileString(
      pathService.join(pageDir, "index.html"),
      `<!doctype html><html lang="en"><head><title>Plan</title></head><body><main>${markup}</main></body></html>`,
    );
  yield* write(body);
  const env = sessionEnv(pathService.join(dir, "state"), "cli-page");
  const leaf = (...args: ReadonlyArray<string>) =>
    runMainCli(args, { env }).pipe(
      Effect.map(({ exitCode, stderr, stdout }) => {
        assert.notStrictEqual(stdout, "", stderr);
        return {
          exitCode,
          ...(JSON.parse(stdout) as {
            readonly id: string;
            readonly error: string;
            readonly turn?: string;
            readonly records?: ReadonlyArray<{ readonly revision?: number }>;
            readonly widget?: {
              readonly parts?: ReadonlyArray<{ readonly id: string }>;
            };
            readonly findings?: ReadonlyArray<{
              readonly code: string;
              readonly text: string;
              readonly values: Readonly<Record<string, unknown>>;
            }>;
          }),
        };
      }),
    );
  return { env, pageDir, write, leaf };
});

const codes = (result: {
  readonly findings?: ReadonlyArray<{ readonly code: string }>;
}) => (result.findings ?? []).map((finding) => finding.code);

const AgentsCliLayer = Layer.mergeAll(
  FileLock.layer,
  RevisionCache.layer,
  ProcessInfo.layer,
).pipe(Layer.provideMerge(testWorkspaceLayer({ prefix: "leaf-cli-" })), Layer.orDie);

const withAgentsCli = it.layer(AgentsCliLayer, {
  excludeTestServices: true,
  buildPerTest: true,
});

withAgentsCli(
  "commands/agents CLI (session, delivery, thread, task, wait, hook, session-end)",
  (it) => {
    it.effect("work a reply starts waits on a dialog open in the terminal", () =>
      Effect.gen(function* () {
        const fs = yield* FileSystem.FileSystem;
        const pathService = yield* Path.Path;
        const dir = yield* fs.makeTempDirectoryScoped({
          prefix: "leaf-cli-dialog-",
        });
        const pageDir = yield* canonicalPath(pathService.join(dir, "page"));
        const configDir = pathService.join(dir, "claude");
        const env = {
          XDG_STATE_HOME: pathService.join(dir, "state"),
          CLAUDE_CONFIG_DIR: configDir,
          CLAUDE_CODE_SESSION_ID: "s1",
          CLAUDE_PID: String(process.pid),
        };
        const run = Effect.fnUntraced(function* (args: ReadonlyArray<string>) {
          const ran = yield* runMainCli(args, { env });
          assert.strictEqual(ran.exitCode, 0, ran.stderr || ran.stdout);
          return JSON.parse(ran.stdout);
        });
        yield* run(["page", "init", pageDir]);
        yield* fs.writeFileString(
          pathService.join(pageDir, "index.html"),
          "<!doctype html><html><head><title>Seeds</title></head><body><p>Thistle</p></body></html>",
        );
        yield* run(["page", "claim", pageDir]);
        const prompted = yield* runMainCliWithStdin(
          ["hook", "--harness", "claude-code"],
          JSON.stringify({
            session_id: "s1",
            hook_event_name: "UserPromptSubmit",
            prompt_id: "p1",
          }),
          { env },
        );
        assert.strictEqual(prompted.exitCode, 0, prompted.stderr);
        const thread = yield* run([
          ...["thread", "create", pageDir],
          ...["--title", "Seeds", "--text", "Which first?"],
        ]);
        const reply = yield* run([
          ...["thread", "reply", pageDir, thread.id, "--text", "Looking."],
          ...["--task", "Look", "--running", "Reading"],
        ]);

        yield* fs.makeDirectory(pathService.join(configDir, "sessions"), {
          recursive: true,
        });
        yield* fs.writeFileString(
          pathService.join(configDir, "sessions", "s1.json"),
          JSON.stringify({
            sessionId: "s1",
            pid: process.pid,
            status: "waiting",
            statusUpdatedAt: (yield* Clock.currentTimeMillis) + 1000,
          }),
        );
        const state = yield* run(["page", "state", pageDir]);
        assert.strictEqual(state.activity.step?.kind, "awaiting_user");
        const [task] = state.tasks;
        assert.deepStrictEqual(
          [task.id, task.state, task.reason],
          [reply.id, "running", "awaiting_user"],
        );
      }),
    );

    it.effect(
      "executes thread, task, delivery, session, wait, and hook commands end-to-end via server/main.ts",
      () =>
        Effect.gen(function* () {
          const fs = yield* FileSystem.FileSystem;
          const pathService = yield* Path.Path;
          const dir = yield* fs.makeTempDirectoryScoped({ prefix: "leaf-cli-3b2-" });
          const stateHome = pathService.join(dir, "state");
          const pageDir = yield* canonicalPath(pathService.join(dir, "page"));
          yield* fs.makeDirectory(pageDir, { recursive: true });
          yield* fs.writeFileString(pathService.join(pageDir, EVENTS_FILE), "");
          yield* fs.writeFileString(
            pathService.join(pageDir, "layer.json"),
            JSON.stringify({
              format: `leaf-layer/${KERNEL_PROTOCOL}`,
              packages: ["default"],
            }) + "\n",
          );
          yield* fs.writeFileString(
            pathService.join(pageDir, "index.html"),
            '<!doctype html><html><head><title>CLI Test</title></head><body><p id="p1">Hello world</p></body></html>',
          );

          const baseEnv = sessionEnv(stateHome, "cli-sess-1");

          // 1. `--help` declares RESULT schemas on JSON commands.
          const sessionHelp = yield* runMainCli(["session", "list", "--help"], {
            env: baseEnv,
          });
          assert.strictEqual(sessionHelp.exitCode, 0, sessionHelp.stderr);
          assert.include(sessionHelp.stdout, "RESULT");
          assert.include(sessionHelp.stdout, "sessions");

          const deliveryHelp = yield* runMainCli(["delivery", "ack", "--help"], {
            env: baseEnv,
          });
          assert.strictEqual(deliveryHelp.exitCode, 0, deliveryHelp.stderr);
          assert.include(deliveryHelp.stdout, "RESULT");

          // 2. `thread create`, `edit`, `reply`, `summarize`, `resolve`, `reopen`.
          const created = yield* runMainCli(
            [
              "thread",
              "create",
              pageDir,
              "--title",
              "API Shape",
              "--text",
              "Should we use Effect Context.Service?",
              "--question",
            ],
            { env: baseEnv },
          );
          assert.strictEqual(created.exitCode, 0, created.stderr || created.stdout);
          const createdRecord = JSON.parse(created.stdout) as {
            id: string;
            kind: string;
            title: string;
            question: boolean;
          };
          assert.strictEqual(createdRecord.kind, "comment");
          assert.strictEqual(createdRecord.title, "API Shape");
          assert.strictEqual(createdRecord.question, true);

          const edited = yield* runMainCli(
            ["thread", "edit", pageDir, createdRecord.id, "--title", "Service Shape"],
            { env: baseEnv },
          );
          assert.strictEqual(edited.exitCode, 0, edited.stderr || edited.stdout);
          const editedJson = JSON.parse(edited.stdout) as {
            records: ReadonlyArray<{ kind: string; title: string }>;
          };
          assert.strictEqual(editedJson.records[0]!.kind, "thread_title");
          assert.strictEqual(editedJson.records[0]!.title, "Service Shape");

          // Reply into thread by PAGE MESSAGE + --resolve, then reopen.
          const replied = yield* runMainCli(
            [
              "thread",
              "reply",
              pageDir,
              createdRecord.id,
              "--text",
              "Follow-up note",
              "--resolve",
            ],
            { env: baseEnv },
          );
          assert.strictEqual(replied.exitCode, 0, replied.stderr || replied.stdout);
          const replyRecord = JSON.parse(replied.stdout) as {
            id: string;
            kind: string;
          };
          assert.strictEqual(replyRecord.kind, "reply");

          const summarized = yield* runMainCli(
            [
              "thread",
              "summarize",
              pageDir,
              "--from",
              createdRecord.id,
              "--through",
              replyRecord.id,
              "--text",
              "Agreed on Context.Service",
            ],
            { env: baseEnv },
          );
          assert.strictEqual(
            summarized.exitCode,
            0,
            summarized.stderr || summarized.stdout,
          );
          assert.strictEqual(JSON.parse(summarized.stdout).kind, "summary");

          const reopened = yield* runMainCli(
            ["thread", "reopen", pageDir, createdRecord.id],
            { env: baseEnv },
          );
          assert.strictEqual(reopened.exitCode, 0, reopened.stderr || reopened.stdout);
          assert.strictEqual(JSON.parse(reopened.stdout).kind, "reopen");

          // Conflicting reply flags fail cleanly with exit 2.
          const badReply = yield* runMainCli(
            ["thread", "reply", pageDir, createdRecord.id, "--done", "--ephemeral"],
            { env: baseEnv },
          );
          assert.strictEqual(badReply.exitCode, 2);
          assert.include(JSON.parse(badReply.stdout).error, "cannot be used together");

          const mixedDetach = yield* runMainCli(
            [
              "thread",
              "reply",
              pageDir,
              createdRecord.id,
              "--detach",
              "--element",
              "p1",
              "--text",
              "Ambiguous.",
            ],
            { env: baseEnv },
          );
          assert.strictEqual(mixedDetach.exitCode, 2);
          assert.include(
            JSON.parse(mixedDetach.stdout).error,
            "--element and --detach cannot be used together",
          );

          // 3. `task create` & `task status` (including validation).
          const taskCreated = yield* runMainCli(
            [
              "task",
              "create",
              pageDir,
              "page",
              "--title",
              "Port hooks",
              "--status",
              "running",
            ],
            { env: baseEnv },
          );
          assert.strictEqual(
            taskCreated.exitCode,
            0,
            taskCreated.stderr || taskCreated.stdout,
          );
          const taskRecord = JSON.parse(taskCreated.stdout) as {
            id: string;
            kind: string;
            state: string;
          };
          assert.deepStrictEqual(
            [taskRecord.kind, taskRecord.state],
            ["task", "running"],
          );

          for (const endStatus of ["failed", "dropped"] as const) {
            const missingReason = yield* runMainCli(
              ["task", "status", pageDir, taskRecord.id, endStatus],
              { env: baseEnv },
            );
            assert.strictEqual(missingReason.exitCode, 2);
            assert.include(
              JSON.parse(missingReason.stdout).error,
              `${endStatus} requires --text`,
            );
          }

          const taskDone = yield* runMainCli(
            ["task", "status", pageDir, taskRecord.id, "done", "--text", "All ported"],
            { env: baseEnv },
          );
          assert.strictEqual(taskDone.exitCode, 0, taskDone.stderr || taskDone.stdout);
          assert.strictEqual(JSON.parse(taskDone.stdout).state, "done");

          // 4. `wait` outside a session delivers pending user input, then `delivery read --no-ack`, `delivery ack`, and `thread reply REF --done`!
          const userEvId = "u1a2b3c4";
          yield* fs.writeFileString(
            pathService.join(pageDir, EVENTS_FILE),
            `${yield* fs.readFileString(pathService.join(pageDir, EVENTS_FILE))}${JSON.stringify(
              {
                id: userEvId,
                kind: "comment",
                author: "user",
                ts: "2026-12-24T12:15:00Z",
                text: "Please confirm delivery CLI",
                attention: true,
              },
            )}\n`,
          );

          const outsideEnv: Record<string, string | undefined> = {
            ...baseEnv,
            CLAUDE_CODE_SESSION_ID: undefined,
            CLAUDE_PID: undefined,
          };
          const waited = yield* runMainCli(["wait", pageDir], { env: outsideEnv });
          assert.strictEqual(waited.exitCode, 0, waited.stderr || waited.stdout);
          const waitedDelivery = JSON.parse(waited.stdout) as {
            id: string;
            ack: string;
            acknowledge: string;
          };
          assert.strictEqual(waitedDelivery.ack, "required");
          assert.include(
            waitedDelivery.acknowledge,
            `leaf delivery ack ${waitedDelivery.id}`,
          );

          const readNoAck = yield* runMainCli(
            ["delivery", "read", waitedDelivery.id, "--no-ack"],
            { env: outsideEnv },
          );
          assert.strictEqual(
            readNoAck.exitCode,
            0,
            readNoAck.stderr || readNoAck.stdout,
          );
          assert.strictEqual(JSON.parse(readNoAck.stdout).ack, "required");

          const acked = yield* runMainCli(["delivery", "ack", waitedDelivery.id], {
            env: outsideEnv,
          });
          assert.strictEqual(acked.exitCode, 0, acked.stderr || acked.stdout);
          assert.deepStrictEqual(JSON.parse(acked.stdout), {
            id: waitedDelivery.id,
            ack: "confirmed",
          });

          // Answer via canonical `answer.ref`.
          const ref = answerRef(pageDir, userEvId, null);
          const answered = yield* runMainCli(
            ["thread", "reply", ref, "--done", "--text", "Confirmed!"],
            { env: outsideEnv },
          );
          assert.strictEqual(answered.exitCode, 0, answered.stderr || answered.stdout);
          assert.strictEqual(JSON.parse(answered.stdout).responds, userEvId);

          // Invalid delivery id returns structured JSON refusal.
          const badDeliv = yield* runMainCli(["delivery", "read", "not-hex"], {
            env: outsideEnv,
          });
          assert.strictEqual(badDeliv.exitCode, 1);
          assert.include(JSON.parse(badDeliv.stdout).error, "invalid delivery id");

          // 5. `hook`, `session set`, `session list`, `session end`, and `session-end`.
          const hookPre = yield* runMainCliWithStdin(
            ["hook", "--harness", "claude-code"],
            JSON.stringify({
              session_id: "cli-sess-1",
              hook_event_name: "PreToolUse",
              prompt_id: "pt-1",
            }),
            { env: baseEnv },
          );
          assert.strictEqual(hookPre.exitCode, 0, hookPre.stderr);

          const badHook = yield* runMainCliWithStdin(
            ["hook", "--harness", "claude-code", "--watch", "--pages"],
            "{}",
            { env: baseEnv },
          );
          assert.strictEqual(badHook.exitCode, 1);
          assert.include(badHook.stderr, "mutually exclusive");

          const repoRoot = yield* canonicalPath(process.cwd());
          const sessSet = yield* runMainCli(
            ["session", "set", "--worktree", repoRoot],
            {
              env: baseEnv,
            },
          );
          assert.strictEqual(sessSet.exitCode, 0, sessSet.stderr || sessSet.stdout);
          assert.strictEqual(JSON.parse(sessSet.stdout).session, "cli-sess-1");

          for (const path of [`${repoRoot}/no-such-folder`, yield* getMainTs]) {
            const refused = yield* runMainCli(["session", "set", "--worktree", path], {
              env: baseEnv,
            });
            assert.strictEqual(refused.exitCode, 2, refused.stdout);
            assert.include(JSON.parse(refused.stdout).error, path);
          }

          const sessList = yield* runMainCli(["session", "list"], { env: baseEnv });
          assert.strictEqual(sessList.exitCode, 0, sessList.stderr || sessList.stdout);
          assert.strictEqual(JSON.parse(sessList.stdout).sessions.length, 1);

          const endUnknown = yield* runMainCli(["session", "end", "no-such-sess"], {
            env: baseEnv,
          });
          assert.strictEqual(endUnknown.exitCode, 1);
          assert.include(JSON.parse(endUnknown.stdout).error, "no record");

          const endKnown = yield* runMainCli(["session", "end", "cli-sess-1"], {
            env: baseEnv,
          });
          assert.strictEqual(endKnown.exitCode, 0, endKnown.stderr || endKnown.stdout);
          assert.deepStrictEqual(JSON.parse(endKnown.stdout), {
            session: "cli-sess-1",
          });

          const sessEndHook = yield* runMainCliWithStdin(
            ["session-end", "--ended-at", "1766580000"],
            JSON.stringify({
              session_id: "cli-sess-1",
              hook_event_name: "SessionEnd",
            }),
            { env: baseEnv },
          );
          assert.strictEqual(sessEndHook.exitCode, 0, sessEndHook.stderr);
        }),
      300_000,
    );

    it.effect(
      "enforces CLI flag binding, thread pick/question/refusal rules, and server-down wait guidance via server/main.ts",
      () =>
        Effect.gen(function* () {
          const fs = yield* FileSystem.FileSystem;
          const pathService = yield* Path.Path;
          const dir = yield* fs.makeTempDirectoryScoped({ prefix: "leaf-cli-holds-" });
          const stateHome = pathService.join(dir, "state");
          const pageDir = yield* canonicalPath(pathService.join(dir, "page"));
          yield* fs.makeDirectory(pageDir, { recursive: true });
          yield* fs.writeFileString(pathService.join(pageDir, EVENTS_FILE), "");
          yield* fs.writeFileString(
            pathService.join(pageDir, "layer.json"),
            JSON.stringify({
              format: `leaf-layer/${KERNEL_PROTOCOL}`,
              packages: ["default"],
            }) + "\n",
          );
          yield* fs.writeFileString(
            pathService.join(pageDir, "index.html"),
            '<!doctype html><html><head><title>CLI Holds</title></head><body><p id="p1">Hello world</p></body></html>',
          );

          const baseEnv = sessionEnv(stateHome, "cli-holds-1");
          const outsideEnv: Record<string, string | undefined> = {
            ...baseEnv,
            CLAUDE_CODE_SESSION_ID: undefined,
            CLAUDE_PID: undefined,
          };

          // Unknown flag on `hook --watch` exits 1 (NEVER 2!).
          const bogusWatchFlag = yield* runMainCliWithStdin(
            ["hook", "--harness", "claude-code", "--watch", "--bogus-flag"],
            "{}",
            { env: baseEnv },
          );
          assert.strictEqual(bogusWatchFlag.exitCode, 1);

          // `task create` with unknown subject refuses with `unknown-subject`.
          const badTaskSubj = yield* runMainCli(
            [
              "task",
              "create",
              pageDir,
              "nonexistent-subject",
              "--title",
              "Bad subject",
            ],
            { env: baseEnv },
          );
          assert.strictEqual(badTaskSubj.exitCode, 1);
          const badTaskJson = JSON.parse(badTaskSubj.stdout) as {
            findings: ReadonlyArray<{ code: string }>;
          };
          assert.strictEqual(badTaskJson.findings[0]?.code, "unknown-subject");

          // Dash-prefixed `--text` value on `thread create` is bound as a value, not a flag.
          const dashThread = yield* runMainCli(
            [
              "thread",
              "create",
              pageDir,
              "--title",
              "Bullet list",
              "--text",
              "- First item",
            ],
            { env: baseEnv },
          );
          assert.strictEqual(
            dashThread.exitCode,
            0,
            dashThread.stderr || dashThread.stdout,
          );
          assert.strictEqual(JSON.parse(dashThread.stdout).text, "- First item");

          // Agent opens thread with `<lf-options>`, user picks inside thread,
          // `thread reply <answer.ref> --done --text "..."` succeeds.
          const widgetThread = yield* runMainCli(
            [
              "thread",
              "create",
              pageDir,
              "--title",
              "Pick inside thread",
              "--text",
              'Choose:\n<lf-options id="cli-tpick"><lf-option id="cli-ta" label="Alpha">Alpha</lf-option><lf-option id="cli-tb" label="Beta">Beta</lf-option></lf-options>',
            ],
            { env: baseEnv },
          );
          assert.strictEqual(
            widgetThread.exitCode,
            0,
            widgetThread.stderr || widgetThread.stdout,
          );
          const widgetThreadId = (JSON.parse(widgetThread.stdout) as { id: string }).id;

          // Append user pick on `cli-tpick` through real admission so `meaning` matches production.
          const pickAct = yield* withPageTransaction(pageDir, {}, (txn) =>
            txn
              .appendAdmitted({
                kind: "action",
                author: "user",
                widget: "cli-tpick",
                verb: "choose",
                revision: 1,
                detail: { value: ["cli-tb"] },
              })
              .pipe(Effect.map((r) => r.record)),
          );
          const pickActId = pickAct.id;

          const pickRef = answerRef(pageDir, pickActId, null);
          const repliedToPick = yield* runMainCli(
            ["thread", "reply", pickRef, "--done", "--text", "Acknowledged Beta!"],
            { env: outsideEnv },
          );
          assert.strictEqual(
            repliedToPick.exitCode,
            0,
            repliedToPick.stderr || repliedToPick.stdout,
          );
          const repliedPickJson = JSON.parse(repliedToPick.stdout) as {
            parent: string;
            responds: string;
          };
          assert.strictEqual(repliedPickJson.parent, widgetThreadId);
          assert.strictEqual(repliedPickJson.responds, pickActId);

          // `--question` (bare) and `--question message:<id>` (space-separated).
          const askedBare = yield* runMainCli(
            [
              "thread",
              "reply",
              pageDir,
              widgetThreadId,
              "--question",
              "--text",
              "Should we roll out today?",
            ],
            { env: baseEnv },
          );
          assert.strictEqual(
            askedBare.exitCode,
            0,
            askedBare.stderr || askedBare.stdout,
          );
          const askedBareJson = JSON.parse(askedBare.stdout) as {
            id: string;
            question: unknown;
          };
          assert.strictEqual(askedBareJson.question, true);

          const askedAgain = yield* runMainCli(
            [
              "thread",
              "reply",
              pageDir,
              widgetThreadId,
              "--question",
              `message:${askedBareJson.id}`,
              "--text",
              "Following up on rollout?",
            ],
            { env: baseEnv },
          );
          assert.strictEqual(
            askedAgain.exitCode,
            0,
            askedAgain.stderr || askedAgain.stdout,
          );
          assert.deepStrictEqual(JSON.parse(askedAgain.stdout).question, [
            `message:${askedBareJson.id}`,
          ]);

          // `--ephemeral` holding a widget is refused with `ephemeral-content`.
          const badEphemeral = yield* runMainCli(
            [
              "thread",
              "reply",
              pageDir,
              widgetThreadId,
              "--ephemeral",
              "--text",
              '<lf-options id="ep-opt"><lf-option id="ep-a">A</lf-option></lf-options>',
            ],
            { env: baseEnv },
          );
          assert.strictEqual(badEphemeral.exitCode, 1);
          assert.strictEqual(
            JSON.parse(badEphemeral.stdout).findings[0]?.code,
            "ephemeral-content",
          );

          // `thread edit` on a summarized message attaches `edit-under-summary` advice in `findings`.
          const summ = yield* runMainCli(
            [
              "thread",
              "summarize",
              pageDir,
              "--from",
              widgetThreadId,
              "--through",
              askedBareJson.id,
              "--text",
              "Summary of pick and follow-up.",
            ],
            { env: baseEnv },
          );
          assert.strictEqual(summ.exitCode, 0, summ.stderr || summ.stdout);
          const editedUnderSum = yield* runMainCli(
            [
              "thread",
              "edit",
              pageDir,
              askedBareJson.id,
              "--text",
              "Should we roll out today (revised)?",
            ],
            { env: baseEnv },
          );
          assert.strictEqual(
            editedUnderSum.exitCode,
            0,
            editedUnderSum.stderr || editedUnderSum.stdout,
          );
          const editedUnderSumJson = JSON.parse(editedUnderSum.stdout) as {
            findings?: ReadonlyArray<{ code: string }>;
          };
          assert.isTrue(
            (editedUnderSumJson.findings ?? []).some(
              (f) => f.code === "edit-under-summary",
            ),
          );

          // `rewritten-anchor` refuses a reply when a revision drops the thread's quoted passage onto its element.
          const quotedThread = yield* runMainCli(
            [
              "thread",
              "create",
              pageDir,
              "--title",
              "Anchored thread",
              "--quote",
              "Hello world",
              "--element",
              "p1",
              "--text",
              "Anchor on initial passage",
            ],
            { env: baseEnv },
          );
          assert.strictEqual(
            quotedThread.exitCode,
            0,
            quotedThread.stderr || quotedThread.stdout,
          );
          const quotedThreadId = (JSON.parse(quotedThread.stdout) as { id: string }).id;
          yield* fs.writeFileString(
            pathService.join(pageDir, "index.html"),
            '<!doctype html><html><head><title>CLI</title></head><body><p id="p1">Completely replaced wording here.</p></body></html>',
          );
          const rewrittenReply = yield* runMainCli(
            [
              "thread",
              "reply",
              pageDir,
              quotedThreadId,
              "--text",
              "Replying without placing",
            ],
            { env: baseEnv },
          );
          assert.strictEqual(rewrittenReply.exitCode, 1);
          assert.strictEqual(
            JSON.parse(rewrittenReply.stdout).findings[0]?.code,
            "rewritten-anchor",
          );

          // `leaf wait PAGE` with no pending input and no server running prints server-down guidance.
          const ackAll = yield* runMainCli(["wait", pageDir], { env: outsideEnv });
          if (ackAll.exitCode === 0) {
            const d = JSON.parse(ackAll.stdout) as { id: string };
            yield* runMainCli(["delivery", "ack", d.id], { env: outsideEnv });
          }
          const serverDownWait = yield* runMainCli(["wait", pageDir], {
            env: outsideEnv,
          });
          assert.strictEqual(serverDownWait.exitCode, 2);
          const downJson = JSON.parse(serverDownWait.stdout) as {
            findings: ReadonlyArray<Record<string, unknown>>;
          };
          assert.strictEqual(downJson.findings[0]?.["code"], "server-down");
          assert.strictEqual(downJson.findings[0]?.["severity"], "advice");
          assert.include(
            String(downJson.findings[0]?.["text"] ?? ""),
            `restart it with \`leaf server start ${pageDir}\``,
          );
          assert.isFalse(
            "said" in (downJson.findings[0] ?? {}),
            "leaf wait finding JSON must not duplicate text as `said`",
          );
          assert.isFalse(
            "refuses" in (downJson.findings[0] ?? {}),
            "leaf wait finding JSON must not leak internal `refuses`",
          );

          // Invalid index.html refuses `thread reply` and `task status ... done`
          // with `invalid-source`, while `dropped` still goes through.
          const openTaskA = yield* runMainCli(
            ["task", "create", pageDir, "page", "--title", "Needs valid page"],
            { env: baseEnv },
          );
          assert.strictEqual(
            openTaskA.exitCode,
            0,
            openTaskA.stderr || openTaskA.stdout,
          );
          const openTaskAId = (JSON.parse(openTaskA.stdout) as { id: string }).id;
          const openTaskB = yield* runMainCli(
            ["task", "create", pageDir, "page", "--title", "Drop while broken"],
            { env: baseEnv },
          );
          assert.strictEqual(
            openTaskB.exitCode,
            0,
            openTaskB.stderr || openTaskB.stdout,
          );
          const openTaskBId = (JSON.parse(openTaskB.stdout) as { id: string }).id;

          const validHtml = yield* fs.readFileString(
            pathService.join(pageDir, "index.html"),
          );
          yield* fs.writeFileString(
            pathService.join(pageDir, "index.html"),
            "<html><body><p>ページ</p><lf-unknown-widget id='bad-w'></lf-unknown-widget></body></html>",
          );
          const invalidSrcCheck = yield* runMainCli(["page", "check", pageDir], {
            env: baseEnv,
          });
          assert.strictEqual(invalidSrcCheck.exitCode, 1);
          const invalidCheckFindings = (
            JSON.parse(invalidSrcCheck.stdout) as {
              findings: ReadonlyArray<{ code: string }>;
            }
          ).findings.map((f) => f.code);

          const invalidSrcReply = yield* runMainCli(
            ["thread", "reply", pageDir, widgetThreadId, "--text", "Fixed the page"],
            { env: baseEnv },
          );
          assert.strictEqual(invalidSrcReply.exitCode, 1);
          assert.strictEqual(
            JSON.parse(invalidSrcReply.stdout).findings[0]?.code,
            "invalid-source",
          );

          const invalidSrcDone = yield* runMainCli(
            ["task", "status", pageDir, openTaskAId, "done"],
            { env: baseEnv },
          );
          assert.strictEqual(invalidSrcDone.exitCode, 1);
          const doneFinding = JSON.parse(invalidSrcDone.stdout).findings[0] as {
            code: string;
            values?: { operation?: string };
          };
          assert.strictEqual(doneFinding.code, "invalid-source");
          assert.strictEqual(doneFinding.values?.operation, "mark this done");

          const droppedWhileInvalid = yield* runMainCli(
            ["task", "status", pageDir, openTaskBId, "dropped", "--text", "No need"],
            { env: baseEnv },
          );
          assert.strictEqual(
            droppedWhileInvalid.exitCode,
            0,
            droppedWhileInvalid.stderr || droppedWhileInvalid.stdout,
          );

          yield* fs.writeFileString(pathService.join(pageDir, "index.html"), validHtml);
          const doneOnceFixed = yield* runMainCli(
            ["task", "status", pageDir, openTaskAId, "done"],
            { env: baseEnv },
          );
          assert.strictEqual(
            doneOnceFixed.exitCode,
            0,
            doneOnceFixed.stderr || doneOnceFixed.stdout,
          );

          const refusedState = yield* runMainCli(
            ["page", "state", pageDir, "no-such-id"],
            { env: baseEnv },
          );
          assert.strictEqual(refusedState.exitCode, 1);
          const refusalText = (JSON.parse(refusedState.stdout) as { error: string })
            .error;

          const helpCheck = yield* runMainCli(["task", "status", "--help"], {
            env: baseEnv,
          });
          assert.strictEqual(helpCheck.exitCode, 0, helpCheck.stderr);

          // Every CLI invocation acting on the page records a `leaf_command` observation
          // (and `--help` records none).
          const obs = yield* readObservations(pageDir, { types: ["leaf_command"] });
          const tail = obs.slice(-6);
          const enc = new TextEncoder();
          assert.deepStrictEqual(
            tail.map((r) => [r["command"], r["exitCode"], r["stdoutBytes"]]),
            [
              ["page check", 1, enc.encode(invalidSrcCheck.stdout).byteLength],
              ["thread reply", 1, enc.encode(invalidSrcReply.stdout).byteLength],
              ["task status", 1, enc.encode(invalidSrcDone.stdout).byteLength],
              ["task status", 0, enc.encode(droppedWhileInvalid.stdout).byteLength],
              ["task status", 0, enc.encode(doneOnceFixed.stdout).byteLength],
              ["page state", 1, enc.encode(refusedState.stdout).byteLength],
            ],
          );
          assert.deepStrictEqual(
            new Set(tail[0]!["findingCodes"] as ReadonlyArray<string>),
            new Set(invalidCheckFindings),
          );
          assert.isUndefined(tail[0]!["refused"]);
          assert.deepStrictEqual(tail[1]!["findingCodes"], ["invalid-source"]);
          assert.strictEqual(typeof tail[1]!["refused"], "string");
          assert.deepStrictEqual(tail[2]!["findingCodes"], ["invalid-source"]);
          assert.strictEqual(typeof tail[2]!["refused"], "string");
          assert.strictEqual(tail[3]!["refused"], undefined);
          assert.strictEqual(tail[4]!["refused"], undefined);
          assert.strictEqual(tail[4]!["source"], "cli");
          assert.strictEqual(tail[4]!["session"], "cli-holds-1");
          assert.strictEqual(typeof tail[4]!["started"], "string");
          assert.strictEqual(typeof tail[4]!["durationMs"], "number");
          assert.strictEqual(
            (tail[4]!["context"] as { harness?: string } | null)?.harness,
            "claude-code",
          );
          assert.strictEqual(tail[5]!["refused"], refusalText);
        }),
      300_000,
    );

    it.effect(
      "a wait that blocks hands the page over, so its running task reads as waiting",
      () =>
        Effect.gen(function* () {
          const fs = yield* FileSystem.FileSystem;
          const pathService = yield* Path.Path;
          const dir = yield* fs.makeTempDirectoryScoped({
            prefix: "leaf-handover-",
          });
          const env = sessionEnv(pathService.join(dir, "state"), "handing");
          const { page } = yield* servedPage(env, pathService.join(dir, "page"));
          const asked = yield* comment(page, "Please look at this");
          const delivered = yield* leafJson(env, "wait");
          yield* leafJson(env, "delivery", "read", delivered.id);
          const running = [
            "task",
            "status",
            page,
            asked.id,
            "running",
            "--text",
            "On it",
          ];
          yield* leafJson(env, ...running);
          const before = yield* leafJson(env, "page", "state", page);
          assert.strictEqual(before.tasks[0].state, "running");

          const waiting = yield* Effect.forkChild(runMainCli(["wait"], { env }));
          while (
            !(yield* readEvents(page)).some((event) => event.kind === "handover")
          ) {
            assert.isUndefined(waiting.pollUnsafe(), "the wait ended with no handover");
            yield* Effect.sleep(Duration.millis(50));
          }
          const after = yield* leafJson(env, "page", "state", page);
          assert.strictEqual(after.tasks[0].state, "waiting");
          assert.isString(after.handover.ts);

          yield* comment(page, "And at this");
          assert.strictEqual((yield* Fiber.join(waiting)).exitCode, 0);
        }),
      { tags: ["integration"] },
    );

    it.effect(
      "a wait that finds input starts the page's dead server before it hands the input over",
      () =>
        Effect.gen(function* () {
          const fs = yield* FileSystem.FileSystem;
          const pathService = yield* Path.Path;
          const dir = yield* fs.makeTempDirectoryScoped({ prefix: "leaf-revive-" });
          const env = sessionEnv(pathService.join(dir, "state"), "reviving");
          const { page, url } = yield* servedPage(env, pathService.join(dir, "page"));
          const asked = yield* comment(page, "Please look at this");
          yield* killServer(page, url);

          const delivered = yield* leafJson(env, "wait");
          assert.strictEqual(delivered.batches[0].events[0].id, asked.id);
          assert.deepStrictEqual(
            delivered.findings.map((finding: { code: string }) => finding.code),
            ["server-restarted"],
          );
          yield* untilAnswers(url, true);
        }),
      { tags: ["integration"] },
    );

    it.effect(
      "where hooks run, the agent hears of the restart at its next step, not in the delivery",
      () =>
        Effect.gen(function* () {
          const fs = yield* FileSystem.FileSystem;
          const dir = yield* fs.makeTempDirectoryScoped({ prefix: "leaf-noted-" });
          const env = {
            ...sessionEnv(`${dir}/state`, "noted"),
            LEAF_DELIVERS: String(process.pid),
          };
          const { page, url } = yield* servedPage(env, `${dir}/page`);
          yield* promptHook(env, "noted");
          yield* comment(page, "Please look at this");
          yield* killServer(page, url);

          const delivered = yield* leafJson(env, "wait");
          assert.notProperty(delivered, "findings");
          assert.include(
            yield* promptHook(env, "noted"),
            `Leaf's note on \`leaf wait\` (${delivered.id}): ${page}: server had died; restarted at ${url}`,
          );
        }),
      { tags: ["integration"] },
    );

    it.effect("a port past 65535 is refused before anything starts", () =>
      Effect.gen(function* () {
        for (const command of ["start", "run"]) {
          const refused = yield* runMainCli([
            "server",
            command,
            "p",
            "--port",
            "65536",
          ]);
          assert.strictEqual(refused.exitCode, 2, refused.stdout);
          assert.include(JSON.parse(refused.stdout).error, "65535");
        }
      }),
    );

    it.effect("a wait prints only its JSON where stderr joins stdout", () =>
      Effect.gen(function* () {
        const { env, pageDir } = yield* madePage("<p>Thistle</p>");
        const merged = yield* runProcess(
          "sh",
          [
            ...["-c", 'exec "$@" 2>&1', "sh", process.execPath, yield* getMainTs],
            ...["wait", pageDir],
          ],
          { env: sessionEnv(env.XDG_STATE_HOME, undefined) },
        );
        assert.deepStrictEqual(codes(JSON.parse(merged.stdout)), ["server-down"]);
      }),
    );

    it.effect(
      "a wait and a refusal print one line, whatever breaks a line in them",
      () =>
        Effect.gen(function* () {
          const fs = yield* FileSystem.FileSystem;
          const dir = yield* fs.makeTempDirectoryScoped({ prefix: "leaf-line-" });
          const env = sessionEnv(`${dir}/state`, undefined);
          const page = yield* stampedPage(env, `${dir}/a\u2028b\u2029c\u0085d`);
          const oneLine = Effect.fnUntraced(function* (...args: ReadonlyArray<string>) {
            const { stdout } = yield* runMainCli(args, { env });
            assert.notMatch(stdout.trimEnd(), /[\n\u2028\u2029\u0085]/);
            return JSON.parse(stdout);
          });
          assert.deepStrictEqual(codes(yield* oneLine("wait", page)), ["server-down"]);
          yield* comment(page, "Now?");
          assert.strictEqual((yield* oneLine("wait", page)).batches[0].page, page);
          assert.include((yield* oneLine("page", "state", `${page}-gone`)).error, page);
        }),
    );

    it.effect(
      "a wait says at once that it started a page's server again",
      () =>
        Effect.gen(function* () {
          const fs = yield* FileSystem.FileSystem;
          const spawner = yield* ChildProcessSpawner.ChildProcessSpawner;
          const dir = yield* fs.makeTempDirectoryScoped({ prefix: "leaf-said-" });
          const env = sessionEnv(`${dir}/state`, "said");
          const { page, url } = yield* servedPage(env, `${dir}/page`);
          yield* killServer(page, url);

          const said = `${dir}/said`;
          const waiting = yield* spawner.spawn(
            ChildProcess.make(
              "sh",
              [
                "-c",
                'exec "$@" 2>"$0"',
                said,
                process.execPath,
                yield* getMainTs,
                "wait",
              ],
              { env, extendEnv: true, stdin: "ignore", stdout: "ignore" },
            ),
          );
          while (
            !(yield* readEvents(page)).some((event) => event.kind === "handover")
          ) {
            assert.isTrue(yield* waiting.isRunning, "the wait ended with no handover");
            yield* Effect.sleep(Duration.millis(50));
          }
          assert.strictEqual(
            yield* fs.readFileString(said),
            `${page}: server had died; restarted at ${url}\n`,
          );
        }),
      { tags: ["integration"] },
    );

    it.effect(
      "a wait starts the page's server again each time it dies, and says so once",
      () =>
        Effect.gen(function* () {
          const fs = yield* FileSystem.FileSystem;
          const pathService = yield* Path.Path;
          const dir = yield* fs.makeTempDirectoryScoped({ prefix: "leaf-dies-" });
          const env = sessionEnv(pathService.join(dir, "state"), "dying");
          const { page, url } = yield* servedPage(env, pathService.join(dir, "page"));
          yield* killServer(page, url);
          const waiting = yield* Effect.forkChild(runMainCli(["wait"], { env }));
          yield* untilAnswers(url, true);
          yield* killServer(page, url);
          yield* untilAnswers(url, true);

          yield* comment(page, "Still there?");
          const { exitCode, stdout } = yield* Fiber.join(waiting);
          assert.strictEqual(exitCode, 0, stdout);
          assert.deepStrictEqual(codes(JSON.parse(stdout)), ["server-restarted"]);
        }),
      { tags: ["integration"] },
    );

    it.effect(
      "a page whose port was taken comes back once it is free, by its watch",
      () =>
        Effect.gen(function* () {
          const fs = yield* FileSystem.FileSystem;
          const pathService = yield* Path.Path;
          const dir = yield* fs.makeTempDirectoryScoped({ prefix: "leaf-port-" });
          const env = sessionEnv(pathService.join(dir, "state"), "blocked");
          const { page, url } = yield* servedPage(env, pathService.join(dir, "page"));
          yield* promptHook(env, "blocked");
          yield* killServer(page, url);
          const { hostname, port } = new URL(url);
          const blocker = Bun.serve({
            hostname,
            port: Number(port),
            fetch: () => new Response(null, { status: 503 }),
          });

          const waited = yield* runMainCli(["wait"], { env });
          assert.strictEqual(waited.exitCode, 2, waited.stdout);
          assert.deepStrictEqual(codes(JSON.parse(waited.stdout)), [
            "revive-refused",
            "server-down",
          ]);

          const refusals = readObservations(page, { types: ["leaf_command"] }).pipe(
            Effect.map(
              (seen) => seen.filter((o) => o["command"] === "server _serve").length,
            ),
          );
          const refusedBefore = yield* refusals;
          yield* Effect.forkChild(
            runMainCliWithStdin(
              ["hook", "--harness", "claude-code", "--watch"],
              JSON.stringify({ session_id: "blocked", hook_event_name: "Stop" }),
              { env },
            ),
          );
          while ((yield* refusals) === refusedBefore) {
            yield* Effect.sleep(Duration.millis(50));
          }
          yield* Effect.promise(() => blocker.stop(true));
          yield* untilAnswers(url, true);
        }),
      { tags: ["integration"] },
    );

    it.effect(
      "a wait with no session and no page exits 2, saying nothing is watched",
      () =>
        Effect.gen(function* () {
          const fs = yield* FileSystem.FileSystem;
          const dir = yield* fs.makeTempDirectoryScoped({ prefix: "leaf-nothing-" });
          const ended = yield* runMainCli(["wait"], {
            env: sessionEnv(dir, undefined),
          });
          assert.strictEqual(ended.exitCode, 2, ended.stderr);
          assert.strictEqual(
            JSON.parse(ended.stdout).findings[0].code,
            "nothing-to-watch",
          );
        }),
    );

    it.effect(
      "a delivery over two pages, one of which has gone, still reads the other",
      () =>
        Effect.gen(function* () {
          const fs = yield* FileSystem.FileSystem;
          const pathService = yield* Path.Path;
          const dir = yield* fs.makeTempDirectoryScoped({ prefix: "leaf-gone-" });
          const { env, moved, kept, delivery } = yield* deliveryOverTwo(dir);
          yield* fs.rename(moved, pathService.join(dir, "elsewhere"));

          const unacknowledged = yield* leafJson(
            env,
            "delivery",
            "read",
            delivery,
            "--no-ack",
          );
          assert.deepStrictEqual(
            unacknowledged.batches.map((batch: { page: string }) => batch.page),
            [kept],
          );
          assert.strictEqual(unacknowledged.findings[0].code, "delivery-page-unread");
          assert.strictEqual(unacknowledged.findings[0].values.page, moved);

          const read = yield* leafJson(env, "delivery", "read", delivery);
          assert.deepStrictEqual(
            read.batches.map((batch: { page: string }) => batch.page),
            [kept],
          );

          yield* fs.rename(kept, pathService.join(dir, "elsewhere-too"));
          for (const args of [
            ["read", delivery],
            ["read", delivery, "--no-ack"],
            ["ack", delivery],
          ]) {
            const refused = yield* runMainCli(["delivery", ...args], { env });
            assert.strictEqual(refused.exitCode, 1, refused.stderr);
            assert.include(refused.stdout, moved);
            if (args.includes("--no-ack")) assert.include(refused.stdout, kept);
          }
        }),
    );

    it.effect(
      "reading a delivery names the page that another session has since claimed",
      () =>
        Effect.gen(function* () {
          const fs = yield* FileSystem.FileSystem;
          const dir = yield* fs.makeTempDirectoryScoped({ prefix: "leaf-lost-" });
          const { env, stateHome, moved, kept, delivery } = yield* deliveryOverTwo(dir);
          yield* leafJson(sessionEnv(stateHome, "taker"), "page", "claim", moved);

          const read = yield* leafJson(env, "delivery", "read", delivery);
          assert.deepStrictEqual(
            read.batches.map((batch: { page: string }) => batch.page),
            [kept],
          );
          assert.strictEqual(read.findings[0].code, "delivery-partly-acknowledged");
          assert.include(read.findings[0].text, `leaf page claim ${moved}`);
        }),
    );

    it.effect(
      "a Claude Code turn that picks up an earlier turn's delivery is told so",
      () =>
        Effect.gen(function* () {
          const fs = yield* FileSystem.FileSystem;
          const pathService = yield* Path.Path;
          const dir = yield* fs.makeTempDirectoryScoped({ prefix: "leaf-again-" });
          const env = sessionEnv(pathService.join(dir, "state"), "again");
          const { page } = yield* servedPage(env, pathService.join(dir, "page"));
          const prompt = Effect.fnUntraced(function* (turn: string) {
            const ran = yield* runMainCliWithStdin(
              ["hook", "--harness", "claude-code"],
              JSON.stringify({
                hook_event_name: "UserPromptSubmit",
                session_id: "again",
                prompt_id: turn,
              }),
              { env },
            );
            assert.strictEqual(ran.exitCode, 0, ran.stderr);
            return ran.stdout;
          });

          yield* comment(page, "Please look at this. ".repeat(500));
          const pointer = /leaf delivery read (\w+)/.exec(yield* prompt("first"));
          const id = String(pointer?.[1]);
          const read = yield* leafJson(env, "delivery", "read", id);
          assert.isUndefined(read.findings);

          yield* prompt("second");
          for (const verb of ["read", "ack"]) {
            const again = yield* leafJson(env, "delivery", verb, id);
            assert.deepStrictEqual(codes(again), ["delivery-repeated"]);
            assert.strictEqual(
              again.findings[0].text,
              `an earlier turn already picked up delivery ${id}, so don't redo the work that turn did. ` +
                `Still unanswered: \`leaf thread reply ${read.batches[0].events[0].answer.ref}\`.`,
            );
          }
        }),
      { tags: ["integration"] },
    );

    it.effect(
      "a reply under a choice with no name comes with the words of the message that asks it",
      () =>
        Effect.gen(function* () {
          const { env, leaf, pageDir } = yield* madePage("<p>Some words.</p>");
          yield* leaf("page", "stamp", pageDir, "--text", "First");
          yield* leaf("page", "claim", pageDir);
          const text =
            'Which feeder first?\n\n<lf-options id="feeder"><lf-option id="north" label="North">North</lf-option><lf-option id="south" label="South">South</lf-option></lf-options>';
          const asked = yield* leaf(
            "thread",
            "create",
            pageDir,
            "--title",
            "Feeders",
            "--text",
            text,
          );
          assert.strictEqual(asked.exitCode, 0, asked.error);
          yield* withPageTransaction(pageDir, {}, (txn) =>
            txn.appendAdmitted({
              kind: "reply",
              author: "user",
              parent: asked.id,
              revision: 1,
              text: "What does each cost?",
            }),
          );

          const delivered = yield* leafJson(env, "wait", pageDir);
          const [{ events, questions }] = delivered.batches;
          const question = { id: "widget:feeder", text: "Which feeder first?" };
          assert.deepStrictEqual(events[0].waiting, [question]);
          assert.deepStrictEqual(questions, [question]);
        }),
    );

    it.effect(
      "a session that lost the page is told to claim it before it answers late",
      () =>
        Effect.gen(function* () {
          const fs = yield* FileSystem.FileSystem;
          const pathService = yield* Path.Path;
          const dir = yield* fs.makeTempDirectoryScoped({ prefix: "leaf-late-" });
          const stateHome = pathService.join(dir, "state");
          const late = sessionEnv(stateHome, "late");
          const page = yield* stampedPage(late, pathService.join(dir, "page"));
          const asked = yield* comment(page, "Please look at this");
          const claim = `(\`leaf page claim ${page}\` first, since this session does not hold the page)`;
          const answerFrom = (env: typeof late, text: string) =>
            leafJson(env, "thread", "reply", page, asked.id, "--text", text).pipe(
              Effect.map((posted) => String(posted.findings[0].values.answer)),
            );
          yield* leafJson(late, "page", "claim", page);
          assert.notInclude(yield* answerFrom(late, "In time"), claim);

          yield* leafJson(sessionEnv(stateHome, "taker"), "page", "claim", page);
          assert.include(yield* answerFrom(late, "Too late"), claim);
          const named = yield* runMainCli(
            [
              "thread",
              "create",
              page,
              "--element",
              asked.id,
              "--title",
              "T",
              "--text",
              "Hi",
            ],
            { env: late },
          );
          assert.include(JSON.parse(named.stdout).error, claim);
        }),
    );

    it.effect("a prompt hook that can't record its delivery fails, saying why", () =>
      Effect.gen(function* () {
        const fs = yield* FileSystem.FileSystem;
        const pathService = yield* Path.Path;
        const dir = yield* fs.makeTempDirectoryScoped({ prefix: "leaf-unrecorded-" });
        const stateHome = pathService.join(dir, "state");
        const env = sessionEnv(stateHome, "unrecorded");
        const page = yield* stampedPage(env, pathService.join(dir, "page"));
        yield* leafJson(env, "page", "claim", page);
        yield* comment(page, "Please look at this");
        const deliveries = pathService.join(stateHome, "leaf", "deliveries");
        yield* fs.writeFileString(deliveries, "");
        const hooked = yield* runMainCliWithStdin(
          ["hook", "--harness", "claude-code"],
          JSON.stringify({
            session_id: "unrecorded",
            hook_event_name: "UserPromptSubmit",
            prompt_id: "p1",
            prompt: "go",
            cwd: dir,
          }),
          { env },
        );
        assert.strictEqual(hooked.exitCode, 1, hooked.stdout);
        assert.include(JSON.parse(hooked.stderr).error, deliveries);
      }),
    );

    it.effect("a wait that can't record a delivery fails, saying why", () =>
      Effect.gen(function* () {
        const fs = yield* FileSystem.FileSystem;
        const pathService = yield* Path.Path;
        const dir = yield* fs.makeTempDirectoryScoped({ prefix: "leaf-unwritten-" });
        const stateHome = pathService.join(dir, "state");
        const env = sessionEnv(stateHome, "unwritten");
        const page = yield* stampedPage(env, pathService.join(dir, "page"));
        yield* leafJson(env, "page", "claim", page);
        yield* comment(page, "Please look at this");
        const deliveries = pathService.join(stateHome, "leaf", "deliveries");
        yield* fs.writeFileString(deliveries, "");
        for (const args of [["wait"], ["wait", page]]) {
          const ended = yield* runMainCli(args, { env });
          assert.strictEqual(ended.exitCode, 1, ended.stdout);
          assert.include(JSON.parse(ended.stdout).error, deliveries);
        }
      }),
    );

    it.effect("refuses a claim for a session whose process has gone", () =>
      Effect.gen(function* () {
        const fs = yield* FileSystem.FileSystem;
        const pathService = yield* Path.Path;
        const dir = yield* fs.makeTempDirectoryScoped({ prefix: "leaf-cli-dead-" });
        const page = yield* canonicalPath(pathService.join(dir, "page"));
        const env = {
          ...sessionEnv(pathService.join(dir, "state"), "cli-dead"),
          CLAUDE_PID: "999999999",
        };
        const made = yield* runMainCli(["page", "init", page], { env });
        assert.strictEqual(made.exitCode, 0, made.stderr);
        const claimed = yield* runMainCli(["page", "claim", page], { env });
        assert.strictEqual(claimed.exitCode, 1, claimed.stdout);
        assert.include(claimed.stdout, "this session has ended, since its process");
        const listed = yield* runMainCli(["page", "list"], { env });
        assert.strictEqual(JSON.parse(listed.stdout).pages?.[0]?.session ?? null, null);
      }),
    );

    /** A page a session holds, with a user's comment waiting on it. */
    const heldPage = Effect.fnUntraced(function* (session: string, body = "") {
      const fs = yield* FileSystem.FileSystem;
      const pathService = yield* Path.Path;
      const dir = yield* fs.makeTempDirectoryScoped({ prefix: "leaf-cli-held-" });
      const page = yield* canonicalPath(pathService.join(dir, "page"));
      const env = sessionEnv(pathService.join(dir, "state"), session);
      const run = (...args: ReadonlyArray<string>) =>
        runMainCli(args, { env }).pipe(
          Effect.tap((out) =>
            Effect.sync(() => assert.strictEqual(out.exitCode, 0, out.stdout)),
          ),
        );
      const hook = (event: string, payload: Record<string, unknown> = {}) =>
        claudeHook(env, session, event, payload).pipe(
          Effect.map((stdout) => (stdout === "" ? "" : hookContext(stdout))),
        );
      const fork = (report: Record<string, unknown>) =>
        runMainCliWithStdin(
          ["hook", "--harness", "claude-code", "--if-claimed", "--fork"],
          JSON.stringify({ session_id: session, ...report }),
          { env },
        );
      yield* run("page", "init", page, "--no-packages");
      yield* fs.writeFileString(
        pathService.join(page, "index.html"),
        `<!doctype html><html lang="en"><head><title>T</title></head><body><main class="layout-column"><h1 id="top">T</h1>${body}</main></body></html>`,
      );
      yield* run("page", "stamp", page, "--text", "First");
      yield* run("page", "claim", page);
      const { record } = yield* withPageTransaction(page, {}, (txn) =>
        txn.appendAdmitted({
          kind: "comment",
          author: "user",
          revision: 1,
          text: "Is the kettle on?",
        }),
      );
      return { env, page, run, hook, fork, comment: record.id };
    });
    type HeldPage = Effect.Success<ReturnType<typeof heldPage>>;

    /** The turn-end check asks `message` on the page once the session's turn ends. */
    const checkAsks = Effect.fnUntraced(function* (
      { fork, page }: HeldPage,
      message: string,
      ask: { readonly passage?: string; readonly again?: string },
    ) {
      const ended = JSON.parse((yield* fork({ turn_end: true })).stdout);
      const asks = [
        {
          page,
          title: "Sign-off",
          text: "Who?",
          passage: "",
          again: "",
          quote: "",
          ...ask,
        },
      ];
      const basis = {
        ...ended.do[0].basis,
        kind: "ask",
        answer: { asks, findings: [] },
        run: {},
      };
      const { stdout } = yield* fork({ basis, text: `=== 1: Sign-off\n${message}` });
      return JSON.parse(stdout).wrote[0].id as string;
    });

    it.effect(
      "renews a page left at an earlier protocol before its session acts on it",
      () =>
        Effect.gen(function* () {
          const fs = yield* FileSystem.FileSystem;
          const { hook, page, run } = yield* heldPage("cli-renew");
          const layer = `${page}/layer.json`;
          const renewed = <E, R>(act: Effect.Effect<string, E, R>) =>
            Effect.gen(function* () {
              yield* fs.writeFileString(
                layer,
                JSON.stringify({
                  format: `leaf-layer/${KERNEL_PROTOCOL - 1}`,
                  packages: [],
                }),
              );
              const out = yield* act;
              assert.strictEqual(
                JSON.parse(yield* fs.readFileString(layer)).format,
                `leaf-layer/${KERNEL_PROTOCOL}`,
              );
              return out;
            });

          const told = yield* renewed(hook("UserPromptSubmit", { prompt: "go" }));
          assert.include(told, "Is the kettle on?");
          assert.notInclude(told, "page protocol");
          yield* renewed(Effect.as(run("page", "claim", page), ""));
          yield* renewed(
            Effect.as(
              run("thread", "create", page, "--title", "Tea", "--text", "Which tea?"),
              "",
            ),
          );
        }),
    );

    it.effect(
      "says how to make a page again when this Leaf lacks its earlier files",
      () =>
        Effect.gen(function* () {
          const fs = yield* FileSystem.FileSystem;
          const { env, hook, page } = yield* heldPage("cli-remake");
          yield* fs.writeFileString(
            `${page}/layer.json`,
            JSON.stringify({
              format: `leaf-layer/${KERNEL_PROTOCOL - 1}`,
              packages: [],
            }),
          );
          for (const name of yield* fs.readDirectory(`${page}/revisions`)) {
            if (name.endsWith(".json")) yield* fs.remove(`${page}/revisions/${name}`);
          }
          const told = [yield* hook("UserPromptSubmit", { prompt: "go" })];
          for (const command of [["page", "state"], ["page", "check"], ["wait"]]) {
            const { exitCode, stdout } = yield* runMainCli([...command, page], { env });
            assert.strictEqual(exitCode, 1, command.join(" "));
            told.push(stdout);
          }
          for (const words of told) {
            assert.include(words, "make it again at the address the user has");
            // `leaf page init` can't mend the old folder, only make the new page.
            assert.match(words, /^((?!leaf page init).)*Move .*leaf page init/s);
          }
        }),
    );

    it.effect("refuses a page with no <head> without printing a crash", () =>
      Effect.gen(function* () {
        const fs = yield* FileSystem.FileSystem;
        const dir = yield* fs.makeTempDirectoryScoped();
        const env = sessionEnv(`${dir}/state`, undefined);
        const page = `${dir}/headless`;
        yield* leafJson(env, "page", "init", "--no-packages", page);
        yield* fs.writeFileString(
          `${page}/index.html`,
          '<title>T</title><main><h1 id="h">T</h1></main>',
        );
        const { exitCode, stderr, stdout } = yield* runMainCli(
          ["page", "check", page],
          {
            env,
          },
        );
        assert.strictEqual(exitCode, 1);
        assert.include(stdout, '"head-count"');
        assert.strictEqual(stderr, "");
      }),
    );

    it.effect(
      "leaves a page alone that its session held before it ended and resumed",
      () =>
        Effect.gen(function* () {
          const fs = yield* FileSystem.FileSystem;
          const { hook, page, run } = yield* heldPage("cli-renew-left");
          const left = `${page}-left`;
          yield* run("page", "init", left, "--no-packages");
          yield* run("page", "claim", left, "--alongside");
          yield* run("session", "end", "cli-renew-left");
          yield* run("page", "claim", page);
          const record = JSON.stringify({
            format: `leaf-layer/${KERNEL_PROTOCOL - 1}`,
            packages: [],
          });
          yield* fs.writeFileString(`${left}/layer.json`, record);
          const told = yield* hook("UserPromptSubmit", { prompt: "go" });
          assert.include(told, "Is the kettle on?");
          assert.notInclude(told, left);
          assert.strictEqual(yield* fs.readFileString(`${left}/layer.json`), record);
        }),
    );

    it.effect(
      "tells a prompt what the agent left marked running, and for how long",
      () =>
        Effect.gen(function* () {
          const { comment, hook, page, run } = yield* heldPage("cli-running");
          yield* hook("UserPromptSubmit", { prompt: "go" });
          yield* run(
            "task",
            "status",
            page,
            comment,
            "running",
            "--text",
            "Boiling it",
          );
          const told = yield* hook("UserPromptSubmit", { prompt: "and?" });
          assert.include(
            told,
            "the page shows 1 item you marked running as “On it” until you answer or end it: " +
              `${comment} (“Boiling it”, for 0 min)`,
          );
        }),
    );

    it.effect(
      "says that a question the turn-end check asked stands on no passage where its words aren't on the page once",
      () =>
        Effect.gen(function* () {
          const held = yield* heldPage(
            "cli-ask-passage",
            '<p id="wait">We wait for sign-off. We wait for sign-off.</p>',
          );
          yield* held.hook("UserPromptSubmit", { prompt: "go" });
          for (const [passage, found] of [
            ["We wait for sign-off.", "2 times, so unless"],
            [
              "We wait for nobody.",
              "nowhere; if your message says that you wrote those words, your edit missed: " +
                "make it, and correct the message. Unless",
            ],
          ] as const) {
            yield* checkAsks(held, "Who signs?", { passage });
            assert.include(
              yield* held.hook("PostToolBatch"),
              `> Who signs?\nLeaf's reading of the page's files finds '${passage}' ${found} ` +
                "the page as drawn shows it once, the thread stands in Threads, " +
                "on no passage.\nIt is yours",
            );
          }
        }),
    );

    it.effect(
      "names the question under which the turn-end check asks a choice again in words",
      () =>
        Effect.gen(function* () {
          const held = yield* heldPage("cli-ask-again");
          yield* held.run("page", "init", held.page, "--package", "default");
          const choice =
            'Which?\n\n<lf-options id="who"><lf-option id="ann" label="Ann">Ann</lf-option></lf-options>';
          const { stdout } = yield* held.run(
            ...["thread", "create", held.page, "--title", "Sign-off", "--text", choice],
          );
          yield* held.hook("UserPromptSubmit", { prompt: "go" });
          const again = `message:${JSON.parse(stdout).id}`;
          const id = yield* checkAsks(held, "Who signs?", { again });
          const told = yield* held.hook("PostToolBatch");
          const state = yield* held.run("page", "state", held.page);
          const { questions } = JSON.parse(state.stdout) as {
            readonly questions: ReadonlyArray<{ readonly id: string }>;
          };
          assert.include(
            questions.map((question) => question.id),
            `message:${id}`,
          );
          assert.include(
            told,
            `Questions again, as message:${id}, with your message ${id} in its thread`,
          );
        }),
    );

    it.effect(
      "the turn-end check asks afresh for a choice edited out of its message",
      () =>
        Effect.gen(function* () {
          const held = yield* heldPage("cli-ask-gone");
          yield* held.run("page", "init", held.page, "--package", "default");
          const choice =
            'Which?\n\n<lf-options id="who"><lf-option id="ann" label="Ann">Ann</lf-option></lf-options>';
          const { stdout } = yield* held.run(
            ...["thread", "create", held.page, "--title", "Sign-off", "--text", choice],
          );
          const { id } = JSON.parse(stdout);
          yield* held.run("thread", "edit", held.page, id, "--text", "Ann signs.");
          yield* held.hook("UserPromptSubmit", { prompt: "go" });
          const asked = yield* checkAsks(held, "Who signs?", {
            again: `message:${id}`,
          });
          const { events } = yield* withPageTransaction(held.page, {}, (txn) =>
            Effect.succeed({ events: txn.events }),
          );
          assert.include(
            events.find((event) => event.id === asked),
            { kind: "comment" },
          );
        }),
    );

    it.effect("tells the turn-end check who closed a question's thread", () =>
      Effect.gen(function* () {
        const { fork, page, run } = yield* heldPage("cli-closed-question");
        const ask = ["thread", "create", page, "--question", "--title", "Tea"];
        const { stdout } = yield* run(...ask, "--text", "Green or black?");
        const { id } = JSON.parse(stdout);
        yield* withPageTransaction(page, {}, (txn) =>
          txn.appendAdmitted({ kind: "resolve", author: "user", thread: id }),
        );
        const ended = JSON.parse((yield* fork({ turn_end: true })).stdout);
        assert.include(
          ended.do[0].request.prompt,
          `message:${id}, in "Tea", closed by the user: Green or black?`,
        );
      }),
    );

    it.effect("lists an answer the agent started for the turn-end check", () =>
      Effect.gen(function* () {
        const fs = yield* FileSystem.FileSystem;
        const { fork, page, run } = yield* heldPage("cli-started-answer");
        yield* run("page", "init", page, "--package", "default");
        yield* fs.writeFileString(
          `${page}/index.html`,
          '<!doctype html><html lang="en"><head><title>T</title></head><body><main class="layout-column"><h1 id="top">T</h1>' +
            '<lf-group id="ask" label="Which drink?"><lf-options id="drink"><lf-option id="tea" label="Tea">Tea</lf-option></lf-options></lf-group>' +
            "</main></body></html>",
        );
        const stamped = yield* run("page", "stamp", page, "--text", "Second");
        const { record } = yield* withPageTransaction(page, {}, (txn) =>
          txn.appendAdmitted({
            kind: "action",
            author: "user",
            revision: JSON.parse(stamped.stdout).revision,
            widget: "drink",
            verb: "choose",
            detail: { value: ["tea"] },
          }),
        );
        yield* run(
          "task",
          "status",
          page,
          record.id,
          "running",
          "--text",
          "Boiling it",
        );
        const ended = JSON.parse((yield* fork({ turn_end: true })).stdout);
        assert.include(
          ended.do[0].request.prompt,
          `- ${record.id}, the user's answer on widget drink: "Boiling it"`,
        );
      }),
    );

    it.effect("names the package to add for a widget the page lacks in a message", () =>
      Effect.gen(function* () {
        const { comment, env, page } = yield* heldPage("cli-unknown-widget");
        const refused = yield* runMainCliWithStdin(
          ["thread", "reply", page, comment],
          'Here:\n\n<lf-diagram id="w1"></lf-diagram>\n',
          { env },
        );
        assert.notStrictEqual(refused.exitCode, 0, refused.stdout);
        assert.include(
          refused.stdout + refused.stderr,
          "run `leaf page init <page>` with `--package diagram`",
        );
      }),
    );

    it.effect("says what a change of packages leaves out and leaves broken", () =>
      Effect.gen(function* () {
        const fs = yield* FileSystem.FileSystem;
        const { page, run } = yield* heldPage("cli-dropped-package");
        yield* run("page", "init", page, "--package", "diagram");
        yield* fs.writeFileString(
          `${page}/index.html`,
          '<!doctype html><html lang="en"><head><title>T</title></head><body><main>' +
            '<lf-diagram id="flow"><pre>graph TD; a-->b</pre></lf-diagram></main></body></html>',
        );
        const { stdout } = yield* run("page", "init", page, "--no-packages");
        const { findings } = JSON.parse(stdout);
        assert.deepStrictEqual(
          findings.map(({ code }: { readonly code: string }) => code),
          ["dropped-packages", "unready-reinit"],
        );
        assert.include(findings[1].text, "will not activate until `leaf page check`");
      }),
    );

    it.effect("says whose message an edit can't change", () =>
      Effect.gen(function* () {
        const { comment, env, page } = yield* heldPage("cli-foreign-edit");
        for (const [message, code, says] of [
          [comment, "foreign-message", `message '${comment}' is not agent-authored`],
          ["nope", "unknown-message", "unknown message 'nope'"],
        ] as const) {
          const edit = [
            "thread",
            "edit",
            page,
            message,
            "--text",
            "<lf-none></lf-none>",
          ];
          const refused = yield* runMainCli(edit, { env });
          const { error, findings } = JSON.parse(refused.stdout);
          assert.deepEqual(
            findings.map((finding: { readonly code: string }) => finding.code),
            [code],
          );
          assert.include(error, says);
        }
      }),
    );

    /** The report of a repair fork that began at `page`'s first revision. */
    const repairReport = (page: string) => ({
      done: "repair:1",
      basis: {
        kind: "repair",
        page,
        findings: [{ kind: "stale", page, summary: "Old", quote: "" }],
        revision: 1,
      },
    });

    it.effect(
      "names the file to compare the page with where a repair's report failed",
      () =>
        Effect.gen(function* () {
          const fs = yield* FileSystem.FileSystem;
          const { fork, hook, page } = yield* heldPage("cli-repair-failed");
          const authored = yield* fs.readFileString(`${page}/index.html`);
          yield* fork({
            ...repairReport(page),
            failed: "timed out",
            step_failed: true,
          });
          const told = yield* hook("PostToolBatch");
          const file = /compare index\.html with (\S+) before you build on it\./.exec(
            told,
          );
          assert.isNotNull(file, told);
          assert.strictEqual(yield* fs.readFileString(file![1]!), authored);
        }),
    );

    it.effect(
      "fails a repair's report that Leaf can't compare with the page it began from",
      () =>
        Effect.gen(function* () {
          const fs = yield* FileSystem.FileSystem;
          const { fork, page } = yield* heldPage("cli-repair-unread");
          for (const name of yield* fs.readDirectory(`${page}/revisions`)) {
            if (name.endsWith(".html")) yield* fs.remove(`${page}/revisions/${name}`);
          }
          const html = yield* fs.readFileString(`${page}/index.html`);
          yield* fs.writeFileString(
            `${page}/index.html`,
            html.replace("T</h1>", "U</h1>"),
          );
          const ran = yield* fork({
            ...repairReport(page),
            answer: '{"undone": null}',
          });
          assert.notStrictEqual(ran.exitCode, 0, ran.stdout);
          assert.include(ran.stderr, "lacks the files of r1-");
        }),
    );

    it.effect(
      "sends the agent back to the skill at a path it can open after a compaction",
      () =>
        Effect.gen(function* () {
          const fs = yield* FileSystem.FileSystem;
          const { hook } = yield* heldPage("cli-compact");
          const told = yield* hook("SessionStart", { source: "compact" });
          const skill = /reread (\S+SKILL\.md)/.exec(told)?.[1] ?? "";
          assert.isTrue(skill.startsWith("/"), told);
          assert.isTrue(yield* fs.exists(skill), told);
        }),
    );

    it.effect(
      "notes on the page when a watch started and that it woke the session",
      () =>
        Effect.gen(function* () {
          const { env, hook, page } = yield* heldPage("cli-watch");
          yield* hook("Stop");
          const woke = yield* runMainCliWithStdin(
            ["hook", "--harness", "claude-code", "--if-claimed", "--watch"],
            JSON.stringify({ hook_event_name: "Stop", session_id: "cli-watch" }),
            { env },
          );
          assert.include(woke.stdout + woke.stderr, "Is the kettle on?");
          const noted = yield* readObservations(page, { types: ["watch"] });
          assert.deepStrictEqual(
            noted.map(({ ended, session }) => [ended, session]),
            [["woke", "cli-watch"]],
          );
          const { started, ts } = noted[0]!;
          const lasted = Date.parse(String(ts)) - Date.parse(String(started));
          assert.isAtLeast(lasted, 0);
          assert.isBelow(lasted, 600_000);
        }),
    );

    it.effect("names no update as owed before the agent has been shown it", () =>
      Effect.gen(function* () {
        const { hook } = yield* heldPage("cli-unshown");
        yield* hook("UserPromptSubmit", { prompt: "go", prompt_id: "p1" });
        const typed = yield* hook("UserPromptSubmit", {
          prompt: "wait",
          prompt_id: "p1",
        });
        assert.notInclude(typed, "no answer");
      }),
    );

    it.effect(
      "names an update as owed unless a start came after it was handed over",
      () =>
        Effect.gen(function* () {
          const fs = yield* FileSystem.FileSystem;
          const { hook, page, run, comment } = yield* heldPage("cli-early-start");
          const transcript_path = `${page}/../transcript.jsonl`;
          yield* fs.writeFileString(transcript_path, "");
          /** Run a hook and enter what it says in the transcript, as Claude Code does. */
          const hear = (event: string, payload: Record<string, unknown> = {}) =>
            hook(event, { transcript_path, ...payload }).pipe(
              Effect.tap((told) => {
                const attachment = {
                  type: "hook_additional_context",
                  content: [told],
                  hookName: event,
                };
                const row = JSON.stringify({ type: "attachment", attachment });
                return fs.writeFileString(transcript_path, `${row}\n`, { flag: "a" });
              }),
            );
          const start = (id: string) =>
            run("task", "status", page, id, "running", "--text=looking it up");
          yield* hear("UserPromptSubmit", { prompt: "go", prompt_id: "p1" });
          yield* start(comment);
          const { record } = yield* withPageTransaction(page, {}, (txn) =>
            txn.appendAdmitted({
              kind: "comment",
              author: "user",
              revision: 1,
              text: "Which hinge?",
            }),
          );
          yield* start(record.id);
          assert.include(yield* hear("PostToolBatch"), "Which hinge?");
          yield* hear("Stop");
          const told = yield* hear("UserPromptSubmit", {
            prompt: "go",
            prompt_id: "p2",
          });
          assert.include(
            told,
            `1 acknowledged user update with no answer (\`leaf thread reply ${record.id}:`,
          );
          assert.include(told, `end it: ${comment} `);
        }),
    );

    it.effect(
      "a message whose diagram doesn't draw is refused before it posts",
      () =>
        Effect.gen(function* () {
          const { env, leaf, pageDir } = yield* madePage("<p>Hello</p>", [
            "default",
            "diagram",
          ]);
          const diagram = (edge: string, id = "flow") =>
            `--text=<lf-diagram id="${id}">\n<pre>\nflowchart TD\n  accTitle: t\n  accDescr: d\n  A ${edge} B\n</pre>\n</lf-diagram>`;
          const posted = yield* leaf(
            ...["thread", "create", pageDir, "--title=T", diagram("-->")],
          );
          assert.strictEqual(posted.exitCode, 0, posted.error);
          const refused = yield* Effect.all(
            [
              leaf("thread", "create", pageDir, "--title=T", diagram("--> -->")),
              leaf("thread", "reply", pageDir, posted.id, diagram("--> -->")),
              leaf("thread", "edit", pageDir, posted.id, diagram("--> -->")),
            ],
            { concurrency: "unbounded" },
          );
          assert.deepStrictEqual(
            refused.map(({ error, exitCode }) => [exitCode, error.split(":\n")[0]]),
            ["comment", "reply", "edit"].map((kind) => [
              1,
              `the HTML in the ${kind} doesn't draw`,
            ]),
          );
          for (const { error } of refused)
            assert.include(error, '<lf-diagram id="flow"> failed: ');
          assert.deepStrictEqual(
            (yield* readEvents(pageDir)).map(({ kind }) => kind),
            ["activation", "comment"],
          );
          // A host with no browser posts it unrun, and the user's own browser reports it.
          const unrun = yield* runMainCli(
            ["thread", "create", pageDir, "--title=T", diagram("--> -->", "unrun")],
            { env: { ...env, LEAF_BROWSER_EXECUTABLE: `${pageDir}/not-a-browser` } },
          );
          assert.strictEqual(unrun.exitCode, 0, unrun.stdout);
        }),
      { tags: ["integration"] },
    );

    it.effect(
      "a thread goes on a part only where its picture drew it",
      () =>
        Effect.gen(function* () {
          const { leaf, pageDir } = yield* madePage(
            '<lf-diagram id="flow"><pre>\nflowchart TD\n  accTitle: t\n  accDescr: d\n  Seed([Seed]) --> Hopper{Full?}\n</pre></lf-diagram>',
            ["default", "diagram"],
          );
          const on = (part: string) =>
            leaf(
              ...["thread", "create", pageDir, "--element=flow", `--part=${part}`],
              ...["--title=T", "--text=x"],
            );
          const unchecked = yield* on("node:Seed");
          assert.deepStrictEqual(
            [unchecked.exitCode, codes(unchecked)],
            [0, ["unchecked-part"]],
          );

          const { widget } = yield* leaf("page", "state", pageDir, "flow");
          assert.includeMembers(
            (widget?.parts ?? []).map(({ id }) => id),
            ["node:Seed", "node:Hopper"],
          );

          const drawn = yield* on("node:Seed");
          assert.deepStrictEqual([drawn.exitCode, codes(drawn)], [0, []]);
          const wrong = yield* on("node:Nope");
          assert.deepStrictEqual([wrong.exitCode, codes(wrong)], [1, ["unanchorable"]]);
          assert.include(wrong.error, "it drew node:Seed, node:Hopper");
        }),
      { tags: ["integration"] },
    );

    it.effect(
      "a comment on a chart's point doesn't fail the page's render check",
      () =>
        Effect.gen(function* () {
          const { leaf, pageDir } = yield* madePage(
            '<h1 id="top">Plan</h1><lf-chart id="ch"><pre>\n{ariaLabel: "Bar", marks: [Plot.barY([{x: "a", y: 1}], {x: "x", y: "y"})]}\n</pre></lf-chart>',
          );
          const { exitCode } = yield* leaf(
            ...[
              "thread",
              "create",
              pageDir,
              "--element=ch",
              "--part=point:bar;x=a;y=y",
            ],
            ...["--title=T", "--text=x"],
          );
          assert.strictEqual(exitCode, 0);
          const report = yield* leaf("page", "check", "--render", pageDir);
          assert.notInclude(codes(report), "undrawn-part");
        }),
      { tags: ["integration"] },
    );

    it.effect(
      "a message whose HTML doesn't validate shows the HTML its Markdown drew",
      () =>
        Effect.gen(function* () {
          const { leaf, pageDir } = yield* madePage("<p>Hello</p>", [
            "default",
            "diagram",
          ]);
          const refused = yield* leaf(
            ...["thread", "create", pageDir, "--title=T"],
            '--text=Here:\n\n<lf-diagram id="d"><pre>\nflowchart TD\n  A --> B\n</pre></lf-diagram>',
          );
          assert.strictEqual(refused.exitCode, 1);
          assert.include(
            refused.error,
            "the HTML in the comment doesn't validate. Its Markdown draws this HTML, where the findings count lines:",
          );
          assert.include(refused.error, '   2  <p><lf-diagram id="d"><pre>');
        }),
    );

    it.effect("a refused message or summary says how to give its text", () =>
      Effect.gen(function* () {
        const { leaf, pageDir } = yield* madePage("<p>Hello</p>");
        const { id } = yield* leaf(
          "thread",
          "create",
          pageDir,
          "--title=T",
          "--text=x",
        );
        const run = ["--from", id, "--through", id];
        const answers = yield* Effect.all(
          [
            leaf("thread", "create", pageDir, "--title=T"),
            leaf("thread", "reply", pageDir, id),
            leaf("thread", "edit", pageDir, id),
            leaf("thread", "summarize", pageDir, ...run),
            leaf(
              ...["thread", "summarize", pageDir, ...run],
              "--text=![x](/media/0000000000000000.png)",
            ),
            leaf("thread", "reply", pageDir, id, "--done", "--task=x", "--text=y"),
            leaf("thread", "reply", pageDir, `${id}:00000000:%2Fp`, "--text=y"),
          ],
          { concurrency: "unbounded" },
        );
        const says = [
          "empty text (pass --text, --file PATH or a pipe on stdin",
          "empty text (pass --text, --file PATH or a pipe on stdin",
          "empty text (pass --text, --file PATH or a pipe on stdin",
          "pass --text '' to fold without summary prose",
          "text names media the page won't show",
          "Give the one that says who acts next",
          `is the whole address of an answer, so leave out "${pageDir}"`,
        ];
        for (const [index, said] of says.entries()) {
          assert.notStrictEqual(answers[index]!.exitCode, 0);
          assert.include(answers[index]!.error, said);
        }
        const folded = yield* leaf("thread", "summarize", pageDir, ...run, "--text=");
        assert.strictEqual(folded.exitCode, 0, folded.error);
      }),
    );

    it.effect(
      "a message can't take an id that an earlier version of the page held",
      () =>
        Effect.gen(function* () {
          const { leaf, pageDir, write } = yield* madePage('<p id="gone">Hello</p>');
          yield* leaf("page", "stamp", pageDir, "--text=First");
          yield* write('<p id="kept">Hello</p>');
          yield* leaf("page", "stamp", pageDir, "--text=Second");
          const refused = yield* leaf(
            ...["thread", "create", pageDir, "--title=T"],
            '--text=<b id="gone">x</b>',
          );
          assert.deepStrictEqual(
            [refused.exitCode, codes(refused)],
            [1, ["ids-taken"]],
          );
          const fresh = yield* leaf(
            ...["thread", "create", pageDir, "--title=T"],
            '--text=<b id="new">x</b>',
          );
          assert.strictEqual(fresh.exitCode, 0, fresh.error);
        }),
    );

    it.effect("a quote of a file the page shows is found in the file", () =>
      Effect.gen(function* () {
        const fs = yield* FileSystem.FileSystem;
        const { leaf, pageDir } = yield* madePage(
          '<section id="shown"><lf-text-document id="notes" label="notes.md" source="notes"></lf-text-document></section>',
        );
        const file = `${pageDir}-notes.md`;
        yield* fs.writeFileString(file, "Alpha *line* here.\n\nBeta twice, Beta.\n");
        const bound = yield* leaf("file", "bind", pageDir, "notes", file);
        assert.strictEqual(bound.exitCode, 0, bound.error);
        const quoted = (element: string, words: string) =>
          leaf(
            ...[
              "thread",
              "create",
              pageDir,
              `--element=${element}`,
              `--quote=${words}`,
            ],
            ...["--title=T", "--text=x"],
          );
        for (const element of ["notes", "shown"]) {
          assert.deepStrictEqual(codes(yield* quoted(element, "Alpha line")), []);
        }
        const twice = yield* quoted("notes", "Beta");
        assert.deepStrictEqual(
          twice.findings?.map(({ code, values }) => [code, values["found"]]),
          [["unplaced-quote", 2]],
        );
      }),
    );

    it.effect(
      "a reply that starts a task names its turn, and an edit its revision",
      () =>
        Effect.gen(function* () {
          const { env, leaf, pageDir } = yield* madePage("<p>Hello</p>");
          const { id } = yield* leaf(
            "thread",
            "create",
            pageDir,
            "--title=T",
            "--text=x",
          );
          yield* runMainCliWithStdin(
            ["hook", "--harness", "claude-code"],
            JSON.stringify({
              session_id: "cli-page",
              hook_event_name: "UserPromptSubmit",
              prompt: "go",
              prompt_id: "turn-1",
            }),
            { env },
          );
          const reply = yield* leaf(
            ...["thread", "reply", pageDir, id, "--text=On it."],
            ...["--task=Do it", "--running=Doing it"],
          );
          assert.isString(reply.turn, reply.error);
          const logged = yield* withPageTransaction(pageDir, {}, ({ events }) =>
            Effect.succeed(events.find((event) => event.id === reply.id)),
          );
          assert.strictEqual(logged?.kind, "reply");
          assert.strictEqual(logged?.turn, reply.turn);
          assert.deepStrictEqual(logged?.task, {
            title: "Do it",
            state: "running",
            detail: "Doing it",
          });

          const edit = yield* leaf("thread", "edit", pageDir, id, "--text=<b>y</b>");
          assert.strictEqual(edit.records?.[0]?.revision, 1);
        }),
    );

    it.effect("a message may hold a table inside another element on one line", () =>
      Effect.gen(function* () {
        const { leaf, pageDir } = yield* madePage("<p>Hello</p>");
        const posted = yield* leaf(
          ...["thread", "create", pageDir, "--title=T"],
          "--text=Results: <span><table><tr><td>1</td></tr></table></span>",
        );
        assert.strictEqual(posted.exitCode, 0, posted.error);
      }),
    );

    it.effect("a thread on a page with no revision yet is told to write one", () =>
      Effect.gen(function* () {
        const { leaf, pageDir } = yield* madePage("<lf-nothing></lf-nothing>");
        const refused = yield* leaf(
          "thread",
          "create",
          pageDir,
          "--title=T",
          "--text=x",
        );
        assert.deepStrictEqual(
          [refused.exitCode, refused.error],
          [
            1,
            `${pageDir} has no live revision yet: its index.html is missing or has an error, ` +
              `which \`leaf page state ${pageDir}\` prints as \`source.error\``,
          ],
        );
      }),
    );

    it.effect("an edit from outside a session is told the field it lacks", () =>
      Effect.gen(function* () {
        const { env, leaf, pageDir } = yield* madePage("<p>Hello</p>");
        const { id } = yield* leaf(
          "thread",
          "create",
          pageDir,
          "--title=T",
          "--text=x",
        );
        const { exitCode, stdout } = yield* runMainCli(
          ["thread", "edit", pageDir, id, "--text=y"],
          { env: sessionEnv(env["XDG_STATE_HOME"]!, undefined) },
        );
        assert.strictEqual(exitCode, 1);
        assert.include(
          JSON.parse(stdout).error,
          'Instance does not have required property "agent"; or /author "agent" does not match "user"',
        );
      }),
    );

    it.effect("a write that admission refuses answers with its finding", () =>
      Effect.gen(function* () {
        const { leaf, pageDir } = yield* madePage('<p id="intro">Hello</p>');
        const { id } = yield* leaf(
          "thread",
          "create",
          pageDir,
          "--title=T",
          "--text=x",
        );
        const edited = yield* leaf("thread", "edit", pageDir, id, "--text=x");
        assert.deepStrictEqual(
          [edited.exitCode, codes(edited)],
          [1, ["unchanged-edit"]],
        );

        const task = yield* leaf("task", "create", pageDir, "page", "--title=Do it");
        yield* leaf("task", "status", pageDir, task.id, "done");
        const reopened = yield* leaf("task", "status", pageDir, task.id, "later");
        assert.deepStrictEqual(
          [reopened.exitCode, codes(reopened)],
          [1, ["ended-task"]],
        );
      }),
    );

    it.effect(
      "a wait says why a page's server wouldn't start again, naming the page",
      () =>
        Effect.gen(function* () {
          const fs = yield* FileSystem.FileSystem;
          const pathService = yield* Path.Path;
          const dir = yield* fs.makeTempDirectoryScoped({ prefix: "leaf-refused-" });
          const env = sessionEnv(pathService.join(dir, "state"), "refused");
          const { page, url } = yield* servedPage(env, pathService.join(dir, "page"));
          const handedOver = (
            pageDir: string,
            waiting: Fiber.Fiber<unknown, unknown>,
          ) =>
            Effect.gen(function* () {
              while (!(yield* readEvents(pageDir)).some((e) => e.kind === "handover")) {
                assert.isUndefined(waiting.pollUnsafe(), "the wait ended early");
                yield* Effect.sleep(Duration.millis(50));
              }
            });
          const codes = (findings: ReadonlyArray<Record<string, any>>) =>
            findings.map((finding) => [finding["code"], finding["values"].page]);
          const down = [
            ["revive-refused", page],
            ["server-down", page],
          ];

          // The wait stands still while its page's server dies and loses the address.
          const later = yield* Effect.forkChild(
            runMainProcess(["wait", page], { env }),
          );
          yield* handedOver(page, later);
          const [waitProc] = (yield* listProcesses).filter(
            ({ argv }) => argv.includes("wait") && argv.some((a) => a.endsWith(page)),
          );
          assert.isDefined(waitProc);
          process.kill(waitProc!.pid, "SIGSTOP");
          yield* killServer(page, url);
          yield* Effect.acquireRelease(
            Effect.try(() =>
              Bun.serve({
                hostname: "127.0.0.1",
                port: Number(new URL(url).port),
                fetch: () => new Response("another program"),
              }),
            ).pipe(Effect.retry(Schedule.spaced("20 millis"))),
            (other) => Effect.promise(() => other.stop(true)),
          );
          process.kill(waitProc!.pid, "SIGCONT");
          const ended = yield* Fiber.join(later);
          assert.strictEqual(ended.exitCode, 2, ended.stderr);
          assert.deepStrictEqual(codes(JSON.parse(ended.stdout).findings), down);

          const first = yield* runMainCli(["wait"], { env });
          assert.strictEqual(first.exitCode, 2, first.stderr);
          assert.deepStrictEqual(codes(JSON.parse(first.stdout).findings), down);

          const other = yield* stampedPage(env, pathService.join(dir, "other"));
          yield* Effect.acquireRelease(
            leafJson(env, "server", "start", other, "--alongside"),
            () =>
              runMainCli(["server", "stop", other], { env }).pipe(
                Effect.scoped,
                Effect.orDie,
              ),
          );
          const both = yield* Effect.forkChild(leafJson(env, "wait"));
          yield* handedOver(other, both);
          yield* comment(other, "Please look at this");
          const delivered = yield* Fiber.join(both);
          assert.strictEqual(delivered.batches[0].page, other);
          assert.deepStrictEqual(codes(delivered.findings), down.slice(0, 1));
        }),
      { tags: ["integration"] },
    );

    it.effect(
      "a page the next Leaf can't serve stays up, and the prompt says why",
      () =>
        Effect.gen(function* () {
          const fs = yield* FileSystem.FileSystem;
          const pathService = yield* Path.Path;
          const dir = yield* fs.makeTempDirectoryScoped({ prefix: "leaf-unservable-" });
          const env = sessionEnv(pathService.join(dir, "state"), "updated");
          const { page, url } = yield* servedPage(env, pathService.join(dir, "page"));
          const serves = Effect.promise(() => fetch(url)).pipe(
            Effect.map((response) => assert.strictEqual(response.status, 200)),
          );

          const service = pathService.join(page, SERVICE_FILE);
          const started = (yield* SERVICE.read(service))!;
          yield* SERVICE.write(service, {
            ...started,
            runtime: { ...started.runtime, path: pathService.join(dir, "earlier") },
          });
          yield* fs.makeDirectory(pathService.join(page, "look"));
          yield* fs.writeFileString(
            pathService.join(page, "look", "registry.json"),
            '{"lf-look": 3}',
          );

          for (const [name, reason] of [
            ["dropped", "unknown package 'dropped'"],
            ["./look", "registry declarations must be objects"],
          ] as const) {
            yield* fs.writeFileString(
              pathService.join(page, "layer.json"),
              JSON.stringify({
                format: `leaf-layer/${KERNEL_PROTOCOL}`,
                packages: [name],
              }),
            );
            const refused = yield* runMainCli(["server", "start", page], { env });
            assert.strictEqual(refused.exitCode, 1, refused.stdout);
            assert.include(refused.stderr, reason);
            yield* serves;

            const prompted = yield* promptHook(env, "updated");
            assert.include(
              prompted,
              `${page}: another copy of Leaf still serves this page`,
            );
            assert.include(prompted, reason);
            yield* serves;
          }
        }),
      { tags: ["integration"] },
    );

    it.effect(
      "a page whose package broke is named to the agent, never read without it",
      () =>
        Effect.gen(function* () {
          const fs = yield* FileSystem.FileSystem;
          const pathService = yield* Path.Path;
          const dir = yield* fs.makeTempDirectoryScoped({
            prefix: "leaf-broken-package-",
          });
          const env = sessionEnv(pathService.join(dir, "state"), "broken");
          const { page } = yield* servedPage(env, pathService.join(dir, "page"));
          const look = pathService.join(dir, "look");
          yield* fs.makeDirectory(look);
          yield* fs.writeFileString(pathService.join(look, "theme.css"), ":root {}\n");
          yield* leafJson(
            env,
            "page",
            "init",
            page,
            "--package",
            `./${pathService.relative(process.cwd(), look)}`,
          );
          yield* comment(page, "Is this still right?");
          yield* fs.remove(pathService.join(page, PACKAGES_DIR), { recursive: true });

          const lines = hookContext(yield* promptHook(env, "broken"))
            .split("\n")
            .filter((line: string) => line.includes(page));
          assert.strictEqual(lines.length, 1, lines.join("\n"));
          assert.include(lines[0], `${page}: Leaf can't read the page`);

          for (const args of [["wait"], ["page", "claim", page]]) {
            const refused = yield* runMainCli(args, { env });
            assert.strictEqual(refused.exitCode, 1, refused.stdout);
            assert.include(refused.stderr, "Leaf can't read the page");
          }
        }),
      { tags: ["integration"] },
    );

    it.effect(
      "a start leaves a page with the live session it was given to",
      () =>
        Effect.gen(function* () {
          const fs = yield* FileSystem.FileSystem;
          const dir = yield* fs.makeTempDirectoryScoped({ prefix: "leaf-start-held-" });
          const maker = sessionEnv(`${dir}/state`, "maker");
          const taker = sessionEnv(`${dir}/state`, "taker");
          const { page, url } = yield* servedPage(maker, `${dir}/page`);
          yield* leafJson(taker, "page", "claim", page);
          yield* leafJson(
            maker,
            "page",
            "claim",
            yield* stampedPage(maker, `${dir}/other`),
          );
          const service = fs.readFileString(`${page}/${SERVICE_FILE}`);
          const before = yield* service;

          const again = yield* runMainCli(["server", "start", page], { env: maker });
          assert.strictEqual(again.exitCode, 1);
          const { error } = JSON.parse(again.stdout);
          assert.include(error, "session taker");
          assert.include(error, `leaf page claim ${page}`);
          const state = yield* leafJson(taker, "page", "state", page);
          assert.strictEqual(state.claim_session, "taker");
          assert.strictEqual(yield* service, before);
          yield* untilAnswers(url, true);
        }),
      { tags: ["integration"] },
    );

    it.effect(
      "a start takes and serves a page whose holder has ended",
      () =>
        Effect.gen(function* () {
          const fs = yield* FileSystem.FileSystem;
          const dir = yield* fs.makeTempDirectoryScoped({
            prefix: "leaf-start-ended-",
          });
          const maker = sessionEnv(`${dir}/state`, "maker");
          const successor = sessionEnv(`${dir}/state`, "successor");
          const { page, url } = yield* servedPage(maker, `${dir}/page`);
          yield* leafJson(maker, "session", "end", "maker");

          const started = yield* leafJson(successor, "server", "start", page);
          assert.strictEqual(started.url, url);
          const state = yield* leafJson(successor, "page", "state", page);
          assert.strictEqual(state.claim_session, "successor");
          yield* untilAnswers(url, true);
        }),
      { tags: ["integration"] },
    );

    it.effect(
      "the site shows how to list what leaf runs",
      () =>
        Effect.gen(function* () {
          const fs = yield* FileSystem.FileSystem;
          const pathService = yield* Path.Path;
          const root = pathService.resolve(yield* getMainTs, "../..");
          const document = new new Window().DOMParser().parseFromString(
            yield* fs.readFileString(pathService.join(root, "docs", "using.html")),
            "text/html",
          );
          const shown = document.querySelector("#processes pre code");
          assert.isNotNull(shown);
          const listing = shown!.textContent!.split("\n")[0]!;

          const dir = yield* fs.makeTempDirectoryScoped({ prefix: "leaf-list-run-" });
          const env = sessionEnv(`${dir}/state`, "maker");
          const page = yield* stampedPage(env, `${dir}/page`);
          const binLeaf = pathService.join(root, "bin", "leaf");
          // The launcher an installed Leaf runs by, whose processes the command is for.
          yield* Effect.acquireRelease(
            runProcess(binLeaf, ["server", "start", page], { env }).pipe(
              Effect.tap((started) =>
                Effect.sync(() => {
                  assert.strictEqual(
                    started.exitCode,
                    0,
                    started.stderr || started.stdout,
                  );
                }),
              ),
            ),
            () =>
              runProcess(binLeaf, ["server", "stop", page], { env }).pipe(
                Effect.ignore,
              ),
          );

          const listed = (yield* runProcess("sh", ["-c", listing])).stdout.split("\n");
          assert.isTrue(
            listed.some((line) => line.includes(page) && line.includes("_serve")),
            listed.join("\n"),
          );
          // Not the listing itself, which ends in its own search words.
          assert.isFalse(
            listed.some((line) => line.includes("grep")),
            listed.join("\n"),
          );
        }),
      { tags: ["integration"] },
    );

    it.effect(
      "guides thread reply selection, owed-answer refusals, idempotent answers, and emoji resolution",
      () =>
        Effect.gen(function* () {
          const fs = yield* FileSystem.FileSystem;
          const pathService = yield* Path.Path;
          const dir = yield* fs.makeTempDirectoryScoped({
            prefix: "leaf-reply-guide-",
          });
          const stateHome = pathService.join(dir, "state");
          const env = {
            ...sessionEnv(stateHome, "s1"),
            LEAF_DELIVERS: String(process.pid),
          };
          const { page } = yield* servedPage(env, pathService.join(dir, "page"));
          yield* leafJson(env, "page", "claim", page);
          // Mark hooks active for this session (as Claude Code's turn-start hook does) so
          // `tellAgent` queues advisory notes for the next hook step instead of stdout.
          yield* promptHook(env, "s1");

          const queueLayer = Sessions.layer.pipe(
            Layer.provideMerge(Layer.mergeAll(StateHome.layer, FileLock.layer)),
            Layer.provideMerge(
              ConfigProvider.layer(
                ConfigProvider.fromEnvRecord({ XDG_STATE_HOME: stateHome }),
              ),
            ),
          );
          const nextHookNotes = () =>
            Effect.gen(function* () {
              const sessions = yield* Sessions;
              const lines = yield* queuedAgentLines("s1");
              if (lines.length > 0) {
                yield* sessions.takeQueuedLines("s1", lines);
              }
              return lines;
            }).pipe(Effect.provide(queueLayer));

          // Missing destination exits 2 with usage.
          const missingArg = yield* runMainCli(
            ["thread", "reply", "--text", "Answer"],
            {
              env: { ...env, LEAF_STDERR_APART: "0" },
            },
          );
          assert.strictEqual(missingArg.exitCode, 2);
          assert.isString(JSON.parse(missingArg.stdout).usage);

          const u1 = yield* comment(page, "Why this plan?");
          yield* comment(page, "What will it cost?");

          // Undelivered reply by PAGE MESSAGE succeeds and notes `leaf wait <page>`.
          const undelivered = yield* leafJson(
            env,
            "thread",
            "reply",
            page,
            u1.id,
            "--text",
            "Answer",
          );
          assert.isUndefined(undelivered.findings);
          assert.strictEqual(undelivered.parent, u1.id);
          const undeliveredNotes = yield* nextHookNotes();
          assert.strictEqual(undeliveredNotes.length, 1);
          assert.include(undeliveredNotes[0]!, `leaf wait ${page}`);

          // `leaf wait` delivers both comments in one batch and yields the answer ref.
          const envelope = yield* leafJson(env, "wait", page);
          assert.include(envelope.acknowledge, `leaf delivery ack ${envelope.id}`);
          assert.include(envelope.acknowledge, "`leaf wait`");
          assert.strictEqual(envelope.batches.length, 1);
          assert.strictEqual(envelope.batches[0].events.length, 2);
          const ref: string = envelope.batches[0].events[0].answer.ref;
          yield* leafJson(env, "delivery", "ack", envelope.id);

          // Wrong reference form & `--done` while owed are refused naming the exact ref.
          const badPageRef = yield* runMainCli(
            ["thread", "reply", page, "--text", "Answer", "--done"],
            { env },
          );
          assert.strictEqual(badPageRef.exitCode, 1);
          assert.include(
            JSON.parse(badPageRef.stdout).error,
            "unknown answer reference",
          );

          const doneWhileOwed = yield* runMainCli(
            ["thread", "reply", page, u1.id, "--text", "Answer", "--done"],
            { env },
          );
          assert.strictEqual(doneWhileOwed.exitCode, 1);
          const doneJson = JSON.parse(doneWhileOwed.stdout);
          assert.strictEqual(doneJson.findings[0]?.code, "done-while-owed");
          assert.include(doneJson.error, `leaf thread reply ${ref}`);

          // Plain reply while delivered & owed succeeds and next hook notes exact ref.
          yield* leafJson(env, "thread", "reply", page, u1.id, "--text", "Answer");
          const deliveredNotes = yield* nextHookNotes();
          assert.strictEqual(deliveredNotes.length, 1);
          assert.include(deliveredNotes[0]!, `leaf thread reply ${ref}`);

          // Answering by ref is idempotent and leaves no notes.
          yield* leafJson(env, "thread", "reply", ref, "--text", "Answer", "--done");
          assert.deepStrictEqual(yield* nextHookNotes(), []);
          const answeredEvents = yield* readEvents(page);
          yield* leafJson(env, "thread", "reply", ref, "--text", "Answer", "--done");
          assert.deepStrictEqual(yield* readEvents(page), answeredEvents);

          // Once answered, `--no-reply` refuses `no-reply-nothing-owed`; `--done` and `--question` follow-ups succeed.
          const noReply = yield* runMainCli(
            ["thread", "reply", page, u1.id, "--no-reply"],
            { env },
          );
          assert.strictEqual(noReply.exitCode, 1);
          assert.strictEqual(
            JSON.parse(noReply.stdout).findings[0]?.code,
            "no-reply-nothing-owed",
          );
          assert.deepStrictEqual(yield* readEvents(page), answeredEvents);

          yield* leafJson(
            env,
            "thread",
            "reply",
            page,
            u1.id,
            "--text",
            "Follow-up",
            "--done",
          );
          assert.deepStrictEqual(yield* nextHookNotes(), []);
          yield* leafJson(
            env,
            "thread",
            "reply",
            page,
            u1.id,
            "--text",
            "Follow-up",
            "--question",
          );
          assert.deepStrictEqual(yield* nextHookNotes(), []);
          const lastEv = (yield* readEvents(page)).at(-1)!;
          assert.strictEqual(lastEv.parent, u1.id);
          assert.strictEqual(lastEv.question, true);

          // Unknown ref refuses; page emoji reaction resolves without an answer.
          const unknownRef = yield* runMainCli(
            ["thread", "reply", "not-a-response-ref", "--text", "Answer", "--done"],
            { env },
          );
          assert.strictEqual(unknownRef.exitCode, 1);
          assert.include(
            JSON.parse(unknownRef.stdout).error,
            "unknown answer reference",
          );

          const reaction = yield* withPageTransaction(page, {}, (txn) =>
            txn.appendAdmitted({
              kind: "comment",
              author: "user",
              revision: 1,
              emoji: "👍",
            }),
          ).pipe(Effect.map(({ record }) => record));
          const resolved = yield* leafJson(env, "thread", "resolve", page, reaction.id);
          assert.strictEqual(resolved.kind, "resolve");
          assert.strictEqual(resolved.thread, reaction.id);
          assert.deepStrictEqual(yield* nextHookNotes(), []);
        }),
      { tags: ["integration"] },
    );

    it.effect(
      "every write prints the exact logged record, rejects retired flags & blank titles cleanly, collapses multiline titles, and resolves any message in a thread",
      () =>
        Effect.gen(function* () {
          const fs = yield* FileSystem.FileSystem;
          const pathService = yield* Path.Path;
          const dir = yield* fs.makeTempDirectoryScoped({
            prefix: "leaf-write-records-",
          });
          const env = sessionEnv(pathService.join(dir, "state"), "w1");
          const page = yield* canonicalPath(pathService.join(dir, "page"));

          const loggedById = (id: string) =>
            readEvents(page).pipe(
              Effect.map((events) => events.find((ev) => ev.id === id)),
            );

          assert.deepStrictEqual(yield* leafJson(env, "page", "init", page), {
            page,
            packages: [],
          });
          yield* fs.writeFileString(pathService.join(page, "index.html"), SERVED_PAGE);

          const stamped = yield* leafJson(
            env,
            "page",
            "stamp",
            page,
            "--text",
            "first cut",
          );
          assert.deepStrictEqual(stamped, yield* loggedById(stamped.id));
          assert.deepStrictEqual(
            [stamped.kind, stamped.version, stamped.seq],
            ["version", 1, 1],
          );

          const duplicateStamp = yield* runMainCli(
            ["page", "stamp", page, "--text", "again"],
            { env },
          );
          assert.strictEqual(duplicateStamp.exitCode, 1);
          assert.include(
            JSON.parse(duplicateStamp.stdout).error,
            "already stamped as v1",
          );

          const claimed = yield* leafJson(env, "page", "claim", page);
          assert.deepStrictEqual(Object.keys(claimed).sort(), [
            "questions",
            "session",
            "source_error",
            "tasks",
          ]);
          assert.deepStrictEqual(
            [claimed.questions, claimed.tasks, claimed.source_error],
            [0, 0, null],
          );

          // Retired subcommand and options exit 2.
          assert.strictEqual(
            (yield* runMainCli(["page", "open", page], { env })).exitCode,
            2,
          );
          assert.strictEqual(
            (yield* runMainCli(["page", "claim", page, "--manual-delivery"], { env }))
              .exitCode,
            2,
          );

          const opened = yield* leafJson(
            env,
            "thread",
            "create",
            page,
            "--text",
            "which store?",
            "--title",
            "Storage",
          );
          const rootId: string = opened.id;
          assert.deepStrictEqual(opened, yield* loggedById(rootId));
          assert.strictEqual(opened.title, "Storage");

          // Blank titles on create & edit are refused before appending anything.
          const beforeBlank = yield* readEvents(page);
          const emptyTitle = yield* runMainCli(
            ["thread", "create", page, "--text", "and the cache?", "--title", ""],
            { env },
          );
          assert.strictEqual(emptyTitle.exitCode, 1);
          assert.deepStrictEqual(
            [
              JSON.parse(emptyTitle.stdout).findings[0]?.code,
              JSON.parse(emptyTitle.stdout).findings[0]?.values?.kind,
            ],
            ["invalid-event", "comment"],
          );
          assert.deepStrictEqual(yield* readEvents(page), beforeBlank);

          const blankRename = yield* runMainCli(
            ["thread", "edit", page, rootId, "--text", "y", "--title", " "],
            { env },
          );
          assert.strictEqual(blankRename.exitCode, 1);
          assert.deepStrictEqual(
            [
              JSON.parse(blankRename.stdout).findings[0]?.code,
              JSON.parse(blankRename.stdout).findings[0]?.values?.kind,
            ],
            ["invalid-event", "thread_title"],
          );
          assert.deepStrictEqual(yield* readEvents(page), beforeBlank);

          // Long multiline title collapses whitespace without truncation.
          const words =
            "Which store the cache should use,\nweighed by its write amplification and its recovery time";
          const expectedTitle = words.split(/\s+/).join(" ");
          const created = yield* leafJson(
            env,
            "thread",
            "create",
            page,
            "--text",
            "and recovery?",
            "--title",
            words,
          );
          assert.isUndefined(created.findings);
          assert.deepStrictEqual(created, yield* loggedById(created.id));
          assert.strictEqual(created.title, expectedTitle);

          const followed = yield* leafJson(
            env,
            "thread",
            "reply",
            page,
            rootId,
            "--text",
            "and wal mode",
          );
          assert.isUndefined(followed.findings);
          assert.deepStrictEqual(followed, yield* loggedById(followed.id));
          assert.strictEqual(followed.parent, rootId);
          const laterId: string = followed.id;

          // Every thread command accepts a later message id in the thread.
          const [renamed] = (yield* leafJson(
            env,
            "thread",
            "edit",
            page,
            laterId,
            "--title",
            "Store",
          )).records;
          assert.deepStrictEqual([renamed.thread, renamed.title], [rootId, "Store"]);
          const [edited] = (yield* leafJson(
            env,
            "thread",
            "edit",
            page,
            laterId,
            "--text",
            "and WAL",
          )).records;
          assert.deepStrictEqual([edited.kind, edited.message], ["edit", laterId]);
          const stateByLater = yield* leafJson(env, "page", "state", page, laterId);
          assert.strictEqual(stateByLater.thread.id, rootId);

          const retiredFor = yield* runMainCli(
            ["thread", "reply", page, rootId, "--for", rootId, "--text", "x"],
            { env },
          );
          assert.strictEqual(retiredFor.exitCode, 2);

          const ownTask = yield* leafJson(
            env,
            "thread",
            "reply",
            page,
            laterId,
            "--text",
            "On it.",
            "--task",
            "Trace",
          );
          assert.deepStrictEqual(
            [ownTask.parent, ownTask.task],
            [laterId, { title: "Trace" }],
          );

          const closed = yield* leafJson(env, "thread", "resolve", page, laterId);
          assert.deepStrictEqual([closed.kind, closed.thread], ["resolve", rootId]);
        }),
    );

    it.effect(
      "harness commands report usage errors cleanly on stderr and accept options in any order",
      () =>
        Effect.gen(function* () {
          const fs = yield* FileSystem.FileSystem;
          const pathService = yield* Path.Path;
          const dir = yield* fs.makeTempDirectoryScoped({ prefix: "leaf-hook-usage-" });
          const env = { XDG_STATE_HOME: pathService.join(dir, "state") };

          for (const [argv, expectedExit] of [
            [["hook"], 1],
            [["hook", "--harness"], 1],
            [["hook", "--harness", "codex", "--bogus"], 1],
            [["hook", "--harness", "codex", "--watch", "--pages"], 1],
            [["session-end", "now"], 2],
          ] as const) {
            const res = yield* runMainCliWithStdin(argv, "{}", { env });
            assert.strictEqual(res.exitCode, expectedExit, argv.join(" "));
            assert.strictEqual(res.stdout, "", argv.join(" "));
            assert.isNotEmpty(JSON.parse(res.stderr).error, argv.join(" "));
          }

          const reordered = yield* runMainCliWithStdin(
            ["hook", "--watch", "--harness=codex"],
            "{}",
            { env },
          );
          assert.strictEqual(reordered.exitCode, 0, reordered.stderr);
          assert.strictEqual(reordered.stdout, "");

          const help = yield* runMainCli(["hook", "--help"], { env });
          assert.strictEqual(help.exitCode, 0, help.stderr);
          assert.include(help.stdout, "--harness");
        }),
    );

    it.effect("refuses a message only where it holds nothing at all", () =>
      Effect.gen(function* () {
        const { leaf, pageDir } = yield* madePage("<p>Hello</p>");
        const create = (text: string) =>
          leaf("thread", "create", pageDir, "--title=T", `--text=${text}`);
        assert.include((yield* create("")).error, "empty text");
        const { id } = yield* create(" ");
        yield* leaf("thread", "reply", pageDir, id, "--text= ");
        assert.deepStrictEqual(
          (yield* readEvents(pageDir)).filter((e) => "text" in e).map((e) => e["text"]),
          [" ", " "],
        );
      }),
    );

    it.effect(
      "takes a reply's words from --file, from stdin, or from neither for a title",
      () =>
        Effect.gen(function* () {
          const fs = yield* FileSystem.FileSystem;
          const { env, leaf, pageDir } = yield* madePage("<p>Hello</p>");
          const file = `${pageDir}/../reply.md`;
          yield* fs.writeFileString(file, "Checked the **label** row.\n");
          const { id } = yield* leaf(
            "thread",
            "create",
            pageDir,
            "--title=T",
            "--text=x",
          );
          const reply = ["thread", "reply", pageDir, id];
          const piped = (words: string, ...args: ReadonlyArray<string>) =>
            runMainCliWithStdin(args, words, { env }).pipe(
              Effect.map(({ stdout }) => JSON.parse(stdout)),
            );
          const texts = [
            yield* piped("Ignored.", ...reply, "--file", file),
            yield* piped("From stdin.", ...reply, "--file", "-"),
            yield* piped("Piped.", ...reply),
          ].map(({ text }) => text);
          assert.deepStrictEqual(texts, [
            "Checked the **label** row.\n",
            "From stdin.",
            "Piped.",
          ]);
          const both = yield* leaf(...reply, "--text=a", "--file", file);
          assert.strictEqual(both.exitCode, 2);
          assert.include(both.error, "not both");
          const renamed = yield* piped(
            "Not the text.",
            ...["thread", "edit", pageDir, id, "--title=Label row"],
          );
          assert.deepStrictEqual(
            (renamed.records as ReadonlyArray<EventRecord>).map(({ kind }) => kind),
            ["thread_title"],
          );
        }),
    );

    it.effect("answers an update with one emoji, and with nothing beside it", () =>
      Effect.gen(function* () {
        const { env, pageDir, leaf } = yield* madePage("<p>Hello</p>");
        yield* leaf("page", "stamp", pageDir, "--text=v1");
        const thanks = yield* comment(pageDir, "Thanks!");
        const reply = [
          "thread",
          "reply",
          answerRef(pageDir, thanks.id, null),
          "--done",
        ];
        const both = yield* leaf(...reply, "--emoji=👍", "--text=Glad.");
        assert.include(both.error, "--emoji");
        assert.notStrictEqual((yield* leaf(...reply, "--emoji=ok")).exitCode, 0);
        const nod = yield* leafJson(env, ...reply, "--emoji=👍");
        assert.deepStrictEqual(
          [nod.emoji, nod.text, nod.responds],
          ["👍", undefined, thanks.id],
        );
        const threads = buildThreads(yield* readEvents(pageDir), { within: new Map() });
        assert.deepStrictEqual(updatesToAnswer(threads.get(thanks.id)!), []);
      }),
    );
  },
);
