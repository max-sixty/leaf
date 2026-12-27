/**
 * Pi as a harness: process-ancestry ranking against Claude Code, extension
 * presence enforcement, `WatchOwner` termination serialization, and the real
 * `hooks/pi.ts` extension driven via `tests/pi_driver.mjs` against `bin/leaf`.
 */
import { BunServices } from "@effect/platform-bun";
import { assert, describe, it } from "@effect/vitest";
import { type Cause, Effect, Queue, Schedule, Stream } from "effect";
import { ChildProcess, ChildProcessSpawner } from "effect/process";
import { runProcess } from "../commands/cli-test-helpers";
import { FileLock } from "../platform/file-lock";
import { writeLeaseFd } from "../platform/fs-ops";
import { runScrubbed, SCRUBBED_ENV } from "../platform/launcher-test-helpers";
import { readEvents } from "../records/events";
import { readObservations } from "../records/observations";
import { withPageTransaction } from "../records/transaction";
import { PageServices } from "../serving/service-record";
import { inDirectory } from "../serving/serving-test-helpers";
import { launcher, pluginRoot, SERVER_LOCK } from "../storage/files";
import { inlineDelivery, jsonBlock } from "./delivery";
import { Harnesses } from "./harnesses/index";
import { claimFromEnv, createPage, makeAgentTestLayer } from "./test-helpers";
import { TITLE_INSTRUCTIONS, TITLE_OUTPUT_SCHEMA } from "./thread-titles";

type Words = Readonly<Record<string, any>>;

/** Pi around the real extension, for one session on the state home in `env`. */
const drivenPi = Effect.fn("test.drivenPi")(function* (
  session: string,
  mode: "tui" | "print",
  state: { readonly XDG_STATE_HOME: string },
  config: Words = {},
) {
  const spawner = yield* ChildProcessSpawner.ChildProcessSpawner;
  const root = yield* pluginRoot();
  const stdin = yield* Queue.unbounded<string, Cause.Done>();
  const answers = yield* Queue.unbounded<Words>();
  const completions = yield* Queue.unbounded<Words>();
  const driver = `${root}/tests/pi_driver.mjs`;
  const pi = yield* spawner.spawn(
    ChildProcess.make("node", [driver, session, mode, JSON.stringify(config)], {
      cwd: root,
      env: { ...SCRUBBED_ENV, ...state },
      extendEnv: true,
      stdin: Stream.fromQueue(stdin).pipe(Stream.encodeText),
      stderr: "inherit",
    }),
  );
  yield* pi.stdout.pipe(
    Stream.decodeText(),
    Stream.splitLines,
    Stream.map((line) => JSON.parse(line) as Words),
    Stream.filter((said) => said["type"] !== "leaf_watch_closed" && !("sent" in said)),
    Stream.runForEach((said) =>
      "completed" in said
        ? Queue.offer(completions, said["completed"])
        : Queue.offer(answers, said),
    ),
    Effect.forkScoped,
  );
  const answer = Queue.take(answers).pipe(Effect.timeout("30 seconds"));
  const { pid } = yield* answer;

  /** Run one Pi event through the extension, and return what its handlers returned. */
  const emit = Effect.fnUntraced(function* (event: string, options: Words = {}) {
    yield* Queue.offer(
      stdin,
      `${JSON.stringify({ emit: event, idle: false, ...options })}\n`,
    );
    const { event: ran, result } = yield* answer;
    assert.strictEqual(ran, event);
    return result;
  });
  yield* Effect.addFinalizer(() =>
    emit("session_shutdown", { idle: true, reason: "quit" }).pipe(
      Effect.andThen(Queue.end(stdin)),
      Effect.andThen(pi.exitCode),
      Effect.orDie,
    ),
  );
  return {
    emit,
    start: emit("session_start", { idle: true, reason: "startup" }),
    env: { ...state, PI_SESSION_ID: session, LEAF_PI_PID: String(pid) },
    nextCompletion: Queue.take(completions).pipe(Effect.timeout("30 seconds")),
  };
});

const until = <A, E, R>(read: Effect.Effect<A | undefined, E, R>) =>
  read.pipe(
    Effect.filterOrFail((found) => found !== undefined),
    Effect.retry(Schedule.spaced("25 millis")),
    Effect.timeout("30 seconds"),
  );

describe("agents/pi (extension, WatchOwner, ranking, titling)", () => {
  it.live("the WatchOwner serializes host endings", () =>
    Effect.gen(function* () {
      const root = yield* pluginRoot();
      const args = ["--test", `${root}/tests/watch_owner.test.mjs`];
      const ran = yield* runProcess("node", args, { cwd: root });
      assert.strictEqual(ran.exitCode, 0, ran.stderr || ran.stdout);
    }).pipe(Effect.provide(BunServices.layer)),
  );

  it.live(
    "the Pi extension keeps a run going for input that arrives in it",
    () =>
      inDirectory(
        () => BunServices.layer,
        (dir, state) =>
          Effect.gen(function* () {
            const pageDir = yield* createPage(dir);
            const pi = yield* drivenPi("pi-s1", "print", state);
            const comment = yield* Effect.gen(function* () {
              yield* claimFromEnv(pageDir);
              // The extension carries input only for a page that is being served.
              const serverId = "pi-test-srv";
              yield* (yield* PageServices).writeService(pageDir, {
                host: "127.0.0.1",
                bind: "127.0.0.1",
                port: 1,
                enabled: true,
                lifetime: "persistent",
                runtime: {},
                serverId,
              });
              const lease = yield* (yield* FileLock).acquire(
                `${pageDir}/${SERVER_LOCK}`,
              );
              yield* writeLeaseFd(lease.fd, serverId);
              yield* pi.start;
              yield* pi.emit("before_agent_start");
              yield* pi.emit("agent_start");
              const { record } = yield* withPageTransaction(pageDir, {}, (txn) =>
                txn.appendAdmitted({
                  kind: "comment",
                  author: "user",
                  revision: 1,
                  text: "one more",
                }),
              );
              return record;
            }).pipe(Effect.provide(makeAgentTestLayer(pi.env)));

            const continued = yield* pi.emit("agent_before_settle");
            assert.strictEqual(continued.continue, true);
            assert.strictEqual(continued.entries.length, 1);
            const [delivery]: readonly [Words, string] = inlineDelivery(
              continued.entries[0].content,
            )!;
            assert.deepStrictEqual(
              delivery["batches"].map(({ events }: Words) =>
                events.map((e: Words) => e.id),
              ),
              [[comment.id]],
            );
          }),
      ),
    { tags: ["integration"] },
  );

  it.live("Pi and Claude Code nested either way rank by process ancestry", () =>
    Effect.gen(function* () {
      for (const [pi, claude, name, session] of [
        [process.pid, process.ppid, "pi", "inner-pi"],
        [process.ppid, process.pid, "claude-code", "outer-claude"],
      ] as const) {
        const env = {
          CLAUDE_CODE_SESSION_ID: "outer-claude",
          PI_SESSION_ID: "inner-pi",
          LEAF_PI_PID: String(pi),
          CLAUDE_PID: String(claude),
        };
        const found = yield* Harnesses.use((harnesses) => harnesses.fromEnv).pipe(
          Effect.provide(makeAgentTestLayer(env)),
        );
        assert.deepInclude(found, { name, session });
      }
    }),
  );

  it.live("a Pi session without the Leaf extension is refused on page claim", () =>
    inDirectory(
      () => BunServices.layer,
      (dir, env) =>
        Effect.gen(function* () {
          const pageDir = yield* createPage(dir);
          const leaf = yield* launcher();
          const refused = yield* runScrubbed(leaf, ["page", "claim", pageDir], {
            env: { ...env, PI_SESSION_ID: "pi-bare" },
          });
          assert.notStrictEqual(refused.exitCode, 0);
          assert.include(refused.stderr, "extension");
          const { stdout } = yield* runScrubbed(leaf, ["page", "state", pageDir], {
            env,
          });
          assert.isNull(JSON.parse(stdout).claim_session);
        }),
    ),
  );

  it.live(
    "a comment on a Pi page is titled by a completion in the extension after 429 retry",
    () =>
      inDirectory(
        () => BunServices.layer,
        (dir, state) =>
          Effect.gen(function* () {
            const pageDir = yield* createPage(dir);
            const pi = yield* drivenPi("pi-title", "tui", state, {
              completeReply: '{"title": " Export speed "}',
              completeRefusals: 1,
            });
            const leaf = Effect.fnUntraced(function* (...args: ReadonlyArray<string>) {
              const ran = yield* runScrubbed(yield* launcher(), args, { env: pi.env });
              assert.strictEqual(ran.exitCode, 0, ran.stderr || ran.stdout);
              return JSON.parse(ran.stdout);
            });
            // The session starts with no pages. Claiming one in a bash tool call starts
            // the pages follower.
            yield* pi.start;
            const { url } = yield* Effect.acquireRelease(
              leaf("server", "start", pageDir),
              () => leaf("server", "stop", pageDir).pipe(Effect.scoped, Effect.orDie),
            );
            yield* leaf("page", "stamp", pageDir, "--text", "first");
            const command = `leaf server start ${pageDir}`;
            yield* pi.emit("tool_result", { toolName: "bash", input: { command } });

            const text = "Why does the export take a minute?";
            const posted = yield* Effect.promise(() =>
              fetch(url.replace("?", "api/event?"), {
                method: "POST",
                headers: { "Content-Type": "application/json" },
                body: JSON.stringify({ kind: "comment", revision: 1, text }),
              }),
            );
            const { event } = JSON.parse(yield* Effect.promise(() => posted.text()));

            const refused = yield* pi.nextCompletion;
            assert.strictEqual(refused["model"], "openai-codex/gpt-6.1-sol");
            assert.strictEqual(refused["disableContinuation"], true);
            const system = refused["systemPrompt"];
            assert.isTrue(system.startsWith(`${TITLE_INSTRUCTIONS}\n\n`));
            assert.include(system, jsonBlock(TITLE_OUTPUT_SCHEMA));
            assert.include(refused["messages"][0].content, text);
            assert.strictEqual((yield* pi.nextCompletion)["systemPrompt"], system);

            const title = yield* until(
              readEvents(pageDir).pipe(
                Effect.map((all) => all.find(({ kind }) => kind === "thread_title")),
              ),
            );
            assert.deepInclude(title, {
              thread: event.id,
              title: "Export speed",
              agent: "Pi",
              session: "pi-title",
            });
            const generated = yield* until(
              readObservations(pageDir, { types: ["thread_title_generated"] }).pipe(
                Effect.map(([logged]) => logged),
              ),
            );
            assert.deepInclude(generated, {
              model: "openai-codex/gpt-6.1-sol",
              costUsd: 0.00048,
              inputTokens: 210,
              outputTokens: 7,
              refusals: 1,
            });
            assert.isAtLeast(Number(generated?.["apiDurationMs"]), 0);
          }),
      ),
    { tags: ["integration"] },
  );
});
