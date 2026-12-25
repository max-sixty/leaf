import { BunServices } from "@effect/platform-bun";
import { assert, describe, it } from "@effect/vitest";
import { Effect, FileSystem, Layer, Path } from "effect";
import { readObservations } from "../records/observations";
import { answerRef } from "../records/tasks-workflows";
import { withPageTransaction } from "../records/transaction";
import { FileLock } from "../platform/file-lock";
import { RevisionCache } from "../source/revisions";
import { canonicalPath, EVENTS_FILE, KERNEL_PROTOCOL } from "../storage/files";
import { runMainCli, runMainCliWithStdin } from "./cli-test-helpers";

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
  const env = {
    XDG_STATE_HOME: pathService.join(dir, "state"),
    CLAUDE_CODE_SESSION_ID: "cli-page",
    CLAUDE_PID: String(process.pid),
    LEAF_SESSION_ID: undefined,
    CODEX_THREAD_ID: undefined,
    PI_SESSION_ID: undefined,
    ANTIGRAVITY_CONVERSATION_ID: undefined,
  };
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

describe("commands/agents CLI (session, delivery, thread, task, wait, hook, session-end)", () => {
  it.live(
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

        const baseEnv: Record<string, string | undefined> = {
          XDG_STATE_HOME: stateHome,
          CLAUDE_CODE_SESSION_ID: "cli-sess-1",
          CLAUDE_PID: String(process.pid),
          LEAF_SESSION_ID: undefined,
          CODEX_THREAD_ID: undefined,
          PI_SESSION_ID: undefined,
          ANTIGRAVITY_CONVERSATION_ID: undefined,
        };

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

        // 3. `task create` & `task status` (including validation).
        const badTask = yield* runMainCli(
          [
            "task",
            "create",
            pageDir,
            "page",
            "--title",
            "Missing text",
            "--status",
            "running",
          ],
          { env: baseEnv },
        );
        assert.strictEqual(badTask.exitCode, 2);
        assert.include(JSON.parse(badTask.stdout).error, "requires --text");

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
            "--text",
            "Writing Effect services",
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
        };
        assert.strictEqual(taskRecord.kind, "task");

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
        assert.strictEqual(readNoAck.exitCode, 0, readNoAck.stderr || readNoAck.stdout);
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
        const sessSet = yield* runMainCli(["session", "set", "--worktree", repoRoot], {
          env: baseEnv,
        });
        assert.strictEqual(sessSet.exitCode, 0, sessSet.stderr || sessSet.stdout);
        assert.strictEqual(JSON.parse(sessSet.stdout).session, "cli-sess-1");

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
      }).pipe(Effect.scoped, Effect.provide(BunServices.layer)),
    30_000,
  );

  it.live(
    "covers Holds E-H, M and Rarer #6 end-to-end via server/main.ts",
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

        const baseEnv: Record<string, string | undefined> = {
          XDG_STATE_HOME: stateHome,
          CLAUDE_CODE_SESSION_ID: "cli-holds-1",
          CLAUDE_PID: String(process.pid),
          LEAF_SESSION_ID: undefined,
          CODEX_THREAD_ID: undefined,
          PI_SESSION_ID: undefined,
          ANTIGRAVITY_CONVERSATION_ID: undefined,
        };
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

        // Hold H: `task create` with unknown subject refuses with `unknown-subject`.
        const badTaskSubj = yield* runMainCli(
          ["task", "create", pageDir, "nonexistent-subject", "--title", "Bad subject"],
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

        // Hold E: agent opens thread with `<lf-options>`, user picks inside thread,
        // `thread reply <answer.ref> --done --text "..."` succeeds!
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
              answered: true,
              detail: { value: ["cli-tb"] },
            })
            .pipe(Effect.map((r) => r.record)),
        ).pipe(Effect.provide(Layer.merge(FileLock.layer, RevisionCache.layer)));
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

        // Hold F: `--question` (bare) and `--question message:<id>` (space-separated)!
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
        assert.strictEqual(askedBare.exitCode, 0, askedBare.stderr || askedBare.stdout);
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

        // Hold H: `--ephemeral` holding a widget is refused with `ephemeral-content`!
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

        // Hold H: `thread edit` on a summarized message attaches `edit-under-summary` advice in `findings`!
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

        // Hold H: `rewritten-anchor` refuses a reply when a revision drops the thread's quoted passage onto its element!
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

        // Hold M: `leaf wait PAGE` with no pending input and no server running prints server-down guidance!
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
        assert.strictEqual(openTaskA.exitCode, 0, openTaskA.stderr || openTaskA.stdout);
        const openTaskAId = (JSON.parse(openTaskA.stdout) as { id: string }).id;
        const openTaskB = yield* runMainCli(
          ["task", "create", pageDir, "page", "--title", "Drop while broken"],
          { env: baseEnv },
        );
        assert.strictEqual(openTaskB.exitCode, 0, openTaskB.stderr || openTaskB.stdout);
        const openTaskBId = (JSON.parse(openTaskB.stdout) as { id: string }).id;

        const validHtml = yield* fs.readFileString(
          pathService.join(pageDir, "index.html"),
        );
        yield* fs.writeFileString(
          pathService.join(pageDir, "index.html"),
          "<html><body><lf-unknown-widget id='bad-w'></lf-unknown-widget></body></html>",
        );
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

        const helpCheck = yield* runMainCli(["task", "status", "--help"], {
          env: baseEnv,
        });
        assert.strictEqual(helpCheck.exitCode, 0, helpCheck.stderr);

        // Every CLI invocation acting on the page records a `leaf_command` observation
        // (and `--help` records none).
        const obs = yield* readObservations(pageDir, { types: ["leaf_command"] });
        const tail = obs.slice(-4);
        const enc = new TextEncoder();
        assert.deepStrictEqual(
          tail.map((r) => [r["command"], r["exitCode"], r["stdoutBytes"]]),
          [
            ["thread reply", 1, enc.encode(invalidSrcReply.stdout).byteLength],
            ["task status", 1, enc.encode(invalidSrcDone.stdout).byteLength],
            ["task status", 0, enc.encode(droppedWhileInvalid.stdout).byteLength],
            ["task status", 0, enc.encode(doneOnceFixed.stdout).byteLength],
          ],
        );
        assert.deepStrictEqual(tail[0]!["findingCodes"], ["invalid-source"]);
        assert.strictEqual(typeof tail[0]!["refused"], "string");
        assert.deepStrictEqual(tail[1]!["findingCodes"], ["invalid-source"]);
        assert.strictEqual(typeof tail[1]!["refused"], "string");
        assert.strictEqual(tail[2]!["refused"], undefined);
        assert.strictEqual(tail[3]!["refused"], undefined);
        assert.strictEqual(tail[3]!["source"], "cli");
        assert.strictEqual(tail[3]!["session"], "cli-holds-1");
        assert.strictEqual(typeof tail[3]!["started"], "string");
        assert.strictEqual(typeof tail[3]!["durationMs"], "number");
        assert.strictEqual(
          (tail[3]!["context"] as { harness?: string } | null)?.harness,
          "claude-code",
        );
      }).pipe(Effect.scoped, Effect.provide(BunServices.layer)),
    30_000,
  );

  it.live("a message whose diagram doesn't draw is refused before it posts", () =>
    Effect.gen(function* () {
      const { leaf, pageDir } = yield* madePage("<p>Hello</p>", ["default", "diagram"]);
      const diagram = (edge: string) =>
        `--text=<lf-diagram id="flow">\n<pre>\nflowchart TD\n  accTitle: t\n  accDescr: d\n  A ${edge} B\n</pre>\n</lf-diagram>`;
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
    }).pipe(Effect.scoped, Effect.provide(BunServices.layer)),
  );

  it.live("a thread goes on a part only where its picture drew it", () =>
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
    }).pipe(Effect.scoped, Effect.provide(BunServices.layer)),
  );

  it.live("a comment on a chart's point doesn't fail the page's render check", () =>
    Effect.gen(function* () {
      const { leaf, pageDir } = yield* madePage(
        '<h1 id="top">Plan</h1><lf-chart id="ch"><pre>\n{ariaLabel: "Bar", marks: [Plot.barY([{x: "a", y: 1}], {x: "x", y: "y"})]}\n</pre></lf-chart>',
      );
      const { exitCode } = yield* leaf(
        ...["thread", "create", pageDir, "--element=ch", "--part=point:0;x=a;y=1"],
        ...["--title=T", "--text=x"],
      );
      assert.strictEqual(exitCode, 0);
      const report = yield* leaf("page", "check", "--render", pageDir);
      assert.notInclude(codes(report), "undrawn-part");
    }).pipe(Effect.scoped, Effect.provide(BunServices.layer)),
  );

  it.live(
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
      }).pipe(Effect.scoped, Effect.provide(BunServices.layer)),
  );

  it.live("a refused message or summary says how to give its text", () =>
    Effect.gen(function* () {
      const { leaf, pageDir } = yield* madePage("<p>Hello</p>");
      const { id } = yield* leaf("thread", "create", pageDir, "--title=T", "--text=x");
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
    }).pipe(Effect.scoped, Effect.provide(BunServices.layer)),
  );

  it.live("a message can't take an id that an earlier version of the page held", () =>
    Effect.gen(function* () {
      const { leaf, pageDir, write } = yield* madePage('<p id="gone">Hello</p>');
      yield* leaf("page", "stamp", pageDir, "--text=First");
      yield* write('<p id="kept">Hello</p>');
      yield* leaf("page", "stamp", pageDir, "--text=Second");
      const refused = yield* leaf(
        ...["thread", "create", pageDir, "--title=T"],
        '--text=<b id="gone">x</b>',
      );
      assert.deepStrictEqual([refused.exitCode, codes(refused)], [1, ["ids-taken"]]);
    }).pipe(Effect.scoped, Effect.provide(BunServices.layer)),
  );

  it.live("a quote of a file the page shows is found in the file", () =>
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
          ...["thread", "create", pageDir, `--element=${element}`, `--quote=${words}`],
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
    }).pipe(Effect.scoped, Effect.provide(BunServices.layer)),
  );

  it.live("a reply that starts a task names its turn, and an edit its revision", () =>
    Effect.gen(function* () {
      const { env, leaf, pageDir } = yield* madePage("<p>Hello</p>");
      const { id } = yield* leaf("thread", "create", pageDir, "--title=T", "--text=x");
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
      const started = yield* withPageTransaction(pageDir, {}, ({ events }) =>
        Effect.succeed(events.find((event) => event.kind === "start")),
      ).pipe(Effect.provide(FileLock.layer));
      assert.strictEqual(started?.turn, reply.turn);

      const edit = yield* leaf("thread", "edit", pageDir, id, "--text=<b>y</b>");
      assert.strictEqual(edit.records?.[0]?.revision, 1);
    }).pipe(Effect.scoped, Effect.provide(BunServices.layer)),
  );

  it.live("a message may hold a table inside another element on one line", () =>
    Effect.gen(function* () {
      const { leaf, pageDir } = yield* madePage("<p>Hello</p>");
      const posted = yield* leaf(
        ...["thread", "create", pageDir, "--title=T"],
        "--text=Results: <span><table><tr><td>1</td></tr></table></span>",
      );
      assert.strictEqual(posted.exitCode, 0, posted.error);
    }).pipe(Effect.scoped, Effect.provide(BunServices.layer)),
  );

  it.live("a thread on a page with no revision yet is told to write one", () =>
    Effect.gen(function* () {
      const { leaf, pageDir } = yield* madePage("<lf-nothing></lf-nothing>");
      const refused = yield* leaf("thread", "create", pageDir, "--title=T", "--text=x");
      assert.deepStrictEqual(
        [refused.exitCode, refused.error],
        [1, `no active revision; write ${pageDir}/index.html first`],
      );
    }).pipe(Effect.scoped, Effect.provide(BunServices.layer)),
  );

  it.live("a write that admission refuses answers with its finding", () =>
    Effect.gen(function* () {
      const { leaf, pageDir } = yield* madePage('<p id="intro">Hello</p>');
      const { id } = yield* leaf("thread", "create", pageDir, "--title=T", "--text=x");
      const edited = yield* leaf("thread", "edit", pageDir, id, "--text=x");
      assert.deepStrictEqual([edited.exitCode, codes(edited)], [1, ["unchanged-edit"]]);

      const task = yield* leaf("task", "create", pageDir, "page", "--title=Do it");
      yield* leaf("task", "status", pageDir, task.id, "done");
      const reopened = yield* leaf("task", "status", pageDir, task.id, "later");
      assert.deepStrictEqual([reopened.exitCode, codes(reopened)], [1, ["ended-task"]]);
    }).pipe(Effect.scoped, Effect.provide(BunServices.layer)),
  );
});
