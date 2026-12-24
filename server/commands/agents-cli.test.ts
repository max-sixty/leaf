import { BunServices } from "@effect/platform-bun";
import { assert, describe, it } from "@effect/vitest";
import { Effect, FileSystem, Path, Stream } from "effect";
import { ChildProcess, ChildProcessSpawner } from "effect/process";
import { answerRef } from "../records/tasks-workflows";
import { canonicalPath, EVENTS_FILE, KERNEL_PROTOCOL } from "../storage/files";
import { collectStreamText, getMainTs, runMainCli } from "./cli-test-helpers";

const utf8Encoder = new TextEncoder();

const runMainCliWithStdin = (
  args: ReadonlyArray<string>,
  stdinText: string,
  env: Record<string, string | undefined>,
) =>
  Effect.gen(function* () {
    const mainTs = yield* getMainTs;
    const spawner = yield* ChildProcessSpawner.ChildProcessSpawner;
    const handle = yield* spawner.spawn(
      ChildProcess.make(process.execPath, ["--no-install", mainTs, ...args], {
        env,
        extendEnv: true,
        stdin: { stream: Stream.make(utf8Encoder.encode(stdinText)) },
        stdout: "pipe",
        stderr: "pipe",
      }),
    );
    const [stdout, stderr, status] = yield* Effect.all(
      [
        collectStreamText(handle.stdout),
        collectStreamText(handle.stderr),
        handle.exitStatus,
      ],
      { concurrency: "unbounded" },
    );
    const exitCode = status._tag === "Exited" ? Number(status.code) : -1;
    return { exitCode, stdout, stderr };
  });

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
          "<!doctype html><html><head><title>CLI Test</title></head><body><p>Hello world</p></body></html>",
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
          baseEnv,
        );
        assert.strictEqual(hookPre.exitCode, 0, hookPre.stderr);

        const badHook = yield* runMainCliWithStdin(
          ["hook", "--harness", "claude-code", "--watch", "--pages"],
          "{}",
          baseEnv,
        );
        assert.strictEqual(badHook.exitCode, 2);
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
          baseEnv,
        );
        assert.strictEqual(sessEndHook.exitCode, 0, sessEndHook.stderr);
      }).pipe(Effect.scoped, Effect.provide(BunServices.layer)),
  );
});
