/**
 * The detached Codex adapter (`leaf codex run`) as a Codex task's own commands and
 * hooks start, replace and end it, each run through `bin/leaf`.
 */
import { BunServices } from "@effect/platform-bun";
import { assert, describe, it } from "@effect/vitest";
import {
  Config,
  ConfigProvider,
  DateTime,
  Effect,
  Exit,
  Fiber,
  FileSystem,
  Layer,
  Path,
  Queue,
  Scope,
  Stream,
} from "effect";
import { ChildProcess, ChildProcessSpawner } from "effect/process";
import { Claims } from "../agents/claims";
import { Delivery, type DeliveryBatch, inlineDelivery } from "../agents/delivery";
import { Presence } from "../agents/presence";
import { Sessions } from "../agents/sessions";
import { eventually } from "../agents/test-helpers";
import { LiveLayer } from "../live-layer";
import { FileLock } from "../platform/file-lock";
import { Leases } from "../platform/leases";
import { randomHex, shellQuote } from "../platform/util";
import { acknowledged, readEvents } from "../records/events";
import { withPageTransaction } from "../records/transaction";
import { PageServices } from "../serving/service-record";
import { pluginRoot } from "../storage/files";
import { StateHome } from "../storage/state-home";

const PAGE_HTML = `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><title>Feeder plan</title></head>
<body><main><p id="words">The north feeder runs out by noon.</p></main></body></html>
`;

/**
 * A `codex queue` stub that logs every invocation's `pwd -P` to `cwds`, its verb to
 * `calls`, its message to `messages`, and its thread id to `queued`. Marker files beside
 * it simulate `no-queue` (`queue --help` fails), `refuse-once` (one transient queue
 * failure), and `refuses` (persistent queue failure).
 */
const FAKE_CODEX = `#!/bin/sh
dir="$(dirname "$0")"
pwd -P >> "$dir/cwds"
if [ "$1" = queue ] && [ "$2" = --help ]; then
  echo "queue --help" >> "$dir/calls"
  if [ -e "$dir/no-queue" ]; then
    echo "queue unsupported" >&2
    exit 1
  fi
  exit 0
fi
if [ "$2" = --thread ]; then
  echo "queue --thread $3" >> "$dir/calls"
  echo "$5" >> "$dir/messages"
  echo "$3" >> "$dir/queued"
  if [ -e "$dir/refuse-once" ]; then
    rm -f "$dir/refuse-once"
    echo "queue response lost" >&2
    exit 1
  fi
  if [ -e "$dir/refuses" ]; then
    echo "queue response lost" >&2
    exit 1
  fi
fi
exit 0
`;

/** Runs each line it reads as a shell command. */
const CODEX_TASK = `for await (const line of console)
  Bun.spawnSync(["/bin/sh", "-c", line], { stdio: ["ignore", "inherit", "inherit"] });
`;
const readOrUndefined = (path: string) =>
  FileSystem.FileSystem.use((fs) => fs.readFileString(path)).pipe(
    Effect.orElseSucceed(() => undefined),
  );

/** What Leaf runs from. */
const PLUGIN_DIRS = ["bin", "browser", "packages", "server"];

/**
 * A Codex task that serves a page: a process named `codex` runs its commands, with this
 * Leaf or, where `ownCopy`, one of its own at `plugin`. The process is a copy of Bun,
 * since macOS names a linked program after the link's target.
 */
const codexTask = Effect.fnUntraced(function* (
  options:
    | boolean
    | {
        readonly ownCopy?: boolean;
        readonly autoStart?: boolean;
        readonly codexMode?: "ok" | "no-queue" | "missing";
      } = false,
) {
  const ownCopy = typeof options === "boolean" ? options : (options.ownCopy ?? false);
  const autoStart = typeof options === "boolean" ? true : (options.autoStart ?? true);
  const codexMode = typeof options === "boolean" ? "ok" : (options.codexMode ?? "ok");
  const fs = yield* FileSystem.FileSystem;
  const pathService = yield* Path.Path;
  const spawner = yield* ChildProcessSpawner.ChildProcessSpawner;
  const root = yield* fs.realPath(
    yield* fs.makeTempDirectoryScoped({ prefix: "leaf-codex-adapter-" }),
  );
  const at = (...parts: ReadonlyArray<string>) => pathService.join(root, ...parts);
  yield* fs.makeDirectory(at("bin"));
  if (codexMode !== "missing") {
    yield* fs.writeFileString(at("bin", "codex"), FAKE_CODEX, { mode: 0o755 });
  }
  if (codexMode === "no-queue") {
    yield* fs.writeFileString(at("bin", "no-queue"), "");
  }
  yield* fs.copyFile(process.execPath, at("codex"));

  const session = `task-${randomHex(8)}`;
  const env = {
    HOME: at("home"),
    XDG_STATE_HOME: at("state"),
    XDG_CONFIG_HOME: at("config"),
    PATH:
      codexMode === "missing"
        ? `${pathService.dirname(process.execPath)}:/usr/bin:/bin`
        : `${at("bin")}:${pathService.dirname(process.execPath)}:${yield* Config.String("PATH")}`,
    CODEX_THREAD_ID: session,
  };
  const plugin = ownCopy ? at("plugin") : yield* pluginRoot();
  if (ownCopy) {
    const shipped = yield* pluginRoot();
    yield* fs.makeDirectory(plugin);
    yield* Effect.forEach(PLUGIN_DIRS, (name) =>
      fs.copy(pathService.join(shipped, name), pathService.join(plugin, name)),
    );
  }
  const leafBin = pathService.join(plugin, "bin", "leaf");
  let callSeq = 0;
  /** Start a Codex process on the task, and run `leaf` commands in it. */
  const startCodex = (
    envOverride?: Readonly<Record<string, string | undefined>>,
    cwd?: string,
  ) =>
    Effect.gen(function* () {
      const typed = yield* Queue.unbounded<string>();
      const procEnv: Record<string, string> = { ...env };
      if (envOverride !== undefined) {
        for (const [k, v] of Object.entries(envOverride)) {
          if (v === undefined) delete procEnv[k];
          else procEnv[k] = v;
        }
      }
      const host = yield* spawner.spawn(
        ChildProcess.make(at("codex"), ["-e", CODEX_TASK], {
          env: procEnv,
          ...(cwd !== undefined ? { cwd } : {}),
          stdin: { stream: Stream.fromQueue(typed).pipe(Stream.encodeText) },
          stdout: "pipe",
          stderr: "inherit",
        }),
      );
      const exits = yield* Queue.unbounded<string>();
      yield* host.stdout.pipe(
        Stream.decodeText(),
        Stream.splitLines,
        Stream.runForEach((line) => Queue.offer(exits, line)),
        Effect.forkScoped,
      );
      /** Run one `leaf` command in the task and return `{ exitCode, out }`. */
      const leafRun = Effect.fnUntraced(function* (
        args: ReadonlyArray<string>,
        stdin = "",
      ) {
        const seq = ++callSeq;
        const inFile = at(`stdin-${seq}`);
        const outFile = at(`out-${seq}`);
        yield* fs.writeFileString(inFile, stdin);
        yield* Queue.offer(
          typed,
          `${[leafBin, ...args].map(shellQuote).join(" ")} < ${shellQuote(inFile)} > ${shellQuote(outFile)} 2>&1; echo $?\n`,
        );
        const exit = yield* Queue.take(exits);
        const out = yield* fs.readFileString(outFile);
        return { exitCode: Number(exit), out };
      });
      /** Run one `leaf` command in the task and assert exit 0. */
      const leaf = Effect.fnUntraced(function* (
        args: ReadonlyArray<string>,
        stdin = "",
      ) {
        const { exitCode, out } = yield* leafRun(args, stdin);
        assert.strictEqual(exitCode, 0, `leaf ${args.join(" ")}: ${out}`);
        return out;
      });
      return { host, leaf, leafRun, typed, exits, env: procEnv };
    });
  const codex = startCodex();
  const { host, leaf, leafRun } = yield* codex;

  const context = yield* Layer.build(
    LiveLayer.pipe(
      Layer.provideMerge(ConfigProvider.layer(ConfigProvider.fromEnvRecord(env))),
      Layer.provideMerge(BunServices.layer),
    ),
  );
  /** The Leaf the task's running adapter names, or `undefined` where none runs. */
  const adapterLease = yield* StateHome.useSync((home) =>
    home.sessionLeasePath(session, "adapter"),
  ).pipe(Effect.provide(context));
  const waitLease = yield* StateHome.useSync((home) =>
    home.sessionLeasePath(session, "wait"),
  ).pipe(Effect.provide(context));
  const adapter = Leases.use((leases) => leases.readAdapterLeaf(adapterLease)).pipe(
    Effect.provide(context),
  );
  const noAdapter = adapter.pipe(
    Effect.map((running) => (running === undefined ? true : undefined)),
  );

  const page = at("page");
  const server = PageServices.use((services) => services.runningServer(page)).pipe(
    Effect.provide(context),
  );
  yield* leaf(["page", "init", page]);
  yield* fs.writeFileString(pathService.join(page, "index.html"), PAGE_HTML);

  let url = "";
  if (autoStart) {
    const started = yield* Effect.acquireRelease(leaf(["server", "start", page]), () =>
      host
        .kill()
        .pipe(
          Effect.andThen(Claims.use((claims) => claims.remove(page))),
          Effect.andThen(eventually(noAdapter)),
          Effect.provide(context),
          Effect.ignore,
        ),
    );
    yield* eventually(adapter);
    url = (JSON.parse(started) as { readonly url: string }).url;
  } else {
    yield* Effect.addFinalizer(() =>
      host
        .kill()
        .pipe(
          Effect.andThen(Claims.use((claims) => claims.remove(page))),
          Effect.andThen(eventually(noAdapter)),
          Effect.provide(context),
          Effect.ignore,
        ),
    );
  }

  /** Post `text` as the user does from the page and return the admitted event id. */
  const comment = (text: string, targetUrl = url) =>
    Effect.promise(async () => {
      const response = await fetch(targetUrl.replace("?", "api/event?"), {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ kind: "comment", revision: 1, text }),
      });
      const raw = await response.text();
      assert.strictEqual(response.status, 200, raw);
      return (JSON.parse(raw) as { readonly event: { readonly id: string } }).event.id;
    });
  const adapterLog = StateHome.useSync((home) =>
    home.sessionCodexLogPath(session),
  ).pipe(
    Effect.flatMap((path) => fs.readFileString(path)),
    Effect.provide(context),
  );

  return {
    adapter,
    adapterLease,
    adapterLog,
    at,
    codex,
    comment,
    context,
    env,
    host,
    leaf,
    leafBin,
    leafRun,
    noAdapter,
    page,
    server,
    session,
    startCodex,
    url,
    waitLease,
  };
});

describe.concurrent("integration/codex-adapter", () => {
  it.live("ends once Codex quits, though a claim still names its task", () =>
    Effect.gen(function* () {
      const task = yield* codexTask();

      yield* task.host.kill();

      yield* eventually(task.noAdapter);
      const claims = yield* Claims.use((service) => service.list(task.session)).pipe(
        Effect.provide(task.context),
      );
      assert.deepStrictEqual(
        claims.map(({ claim }) => claim.page),
        [task.page],
      );
    }).pipe(Effect.scoped, Effect.provide(BunServices.layer)),
  );

  it.live("starts a page's server again when it dies between turns", () =>
    Effect.gen(function* () {
      const task = yield* codexTask();
      const died = yield* eventually(task.server);

      yield* ChildProcessSpawner.ChildProcessSpawner.use((spawner) =>
        spawner.exitCode(ChildProcess.make("pkill", ["-KILL", "-f", task.page])),
      );

      const again = yield* eventually(
        task.server.pipe(
          Effect.map((server) =>
            server?.serverId === died.serverId ? undefined : server,
          ),
        ),
      );
      assert.strictEqual(again.port, died.port);
    }).pipe(Effect.scoped, Effect.provide(BunServices.layer)),
  );

  it.live("queues a comment in a task whose hooks haven't run since it came back", () =>
    Effect.gen(function* () {
      const task = yield* codexTask();
      const hook = (event: string) =>
        JSON.stringify({
          hook_event_name: event,
          session_id: task.session,
          turn_id: "turn-1",
        });
      yield* task.leaf(["hook", "--harness", "codex"], hook("UserPromptSubmit"));
      yield* task.leaf(["hook", "--harness", "codex"], hook("Stop"));
      yield* task.leaf(["session-end"], hook("SessionEnd"));
      yield* task.leaf(["server", "start", task.page]);

      yield* task.comment("Why thistle?");

      assert.strictEqual(
        yield* eventually(readOrUndefined(task.at("bin", "queued"))),
        `${task.session}\n`,
      );
    }).pipe(Effect.scoped, Effect.provide(BunServices.layer)),
  );

  it.live("queues a comment in a task whose hooks last ran before Codex quit", () =>
    Effect.gen(function* () {
      const task = yield* codexTask();
      for (const event of ["UserPromptSubmit", "Stop"]) {
        yield* task.leaf(
          ["hook", "--harness", "codex"],
          JSON.stringify({
            hook_event_name: event,
            session_id: task.session,
            turn_id: "turn-1",
          }),
        );
      }
      yield* task.host.kill();
      yield* eventually(task.noAdapter);

      const again = yield* task.codex;
      yield* again.leaf(["server", "start", task.page]);
      yield* task.comment("Why thistle?");

      assert.strictEqual(
        yield* eventually(readOrUndefined(task.at("bin", "queued"))),
        `${task.session}\n`,
      );
    }).pipe(Effect.scoped, Effect.provide(BunServices.layer)),
  );

  it.live("hands a comment made while Codex was away to the prompt alone", () =>
    Effect.gen(function* () {
      const task = yield* codexTask();
      const hook = (event: string, turn: string) =>
        [
          ["hook", "--harness", "codex"],
          JSON.stringify({
            hook_event_name: event,
            session_id: task.session,
            turn_id: turn,
          }),
        ] as const;
      yield* task.leaf(...hook("UserPromptSubmit", "turn-1"));
      yield* task.leaf(...hook("Stop", "turn-1"));
      // A server that only the session kept up would stop soon after Codex does.
      yield* task.leaf(["server", "start", task.page, "--lifetime", "persistent"]);
      yield* task.host.kill();
      yield* eventually(task.noAdapter);
      yield* task.comment("Why thistle?");

      const again = yield* task.codex;
      const told = yield* again.leaf(...hook("UserPromptSubmit", "turn-2"));
      assert.include(told, "Why thistle?");
      const [delivery] =
        inlineDelivery(JSON.parse(told).hookSpecificOutput.additionalContext) ?? [];
      const { id, batches } = delivery as {
        readonly id: string;
        readonly batches: ReadonlyArray<DeliveryBatch>;
      };
      const { ref } = batches[0]?.events[0]?.["answer"] as { readonly ref: string };
      yield* again.leaf(["delivery", "ack", id]);
      yield* again.leaf([
        "thread",
        "reply",
        ref,
        "--done",
        "--text",
        "For the finches.",
      ]);
      yield* again.leaf(...hook("Stop", "turn-2"));

      // Anything queued for the first comment would stand before this one's in the log.
      yield* task.comment("Which feeder is next?");
      const queued = yield* eventually(
        again.leaf(["page", "events", task.page]).pipe(
          Effect.map((out) => {
            const events = out
              .trim()
              .split("\n")
              .map((line) => JSON.parse(line));
            const pickup = events.find(
              ({ kind, phase }) => kind === "pickup" && phase === "queued",
            );
            return pickup === undefined
              ? undefined
              : events
                  .filter(({ id }) => pickup.events.includes(id))
                  .map(({ text }) => text);
          }),
        ),
      );
      assert.deepStrictEqual(queued, ["Which feeder is next?"]);
    }).pipe(Effect.scoped, Effect.provide(BunServices.layer)),
  );

  it.live("starts anew for a task that comes back while its adapter is ending", () =>
    Effect.gen(function* () {
      const task = yield* codexTask();
      const starting = yield* Scope.fork(yield* Scope.Scope);
      const waiting = yield* Scope.fork(yield* Scope.Scope);
      const comeBack = yield* Effect.gen(function* () {
        const home = yield* StateHome;
        const leases = yield* Leases;
        const fileLock = yield* FileLock;
        yield* leases
          .takeLease(home.sessionLeasePath(task.session, "wait"), { supersede: true })
          .pipe(Scope.provide(waiting));
        yield* eventually(task.noAdapter);
        yield* fileLock
          .acquireForStart(home.sessionStartLockPath(task.session))
          .pipe(Scope.provide(starting));
        // An ending adapter lets go of its own lease, then the wait's, then the start lock.
        return yield* Effect.forkScoped(task.leaf(["server", "start", task.page]));
      }).pipe(Effect.provide(task.context));

      yield* Fiber.join(comeBack).pipe(Effect.timeoutOption("3 seconds"));
      yield* Scope.close(waiting, Exit.void);
      yield* Scope.close(starting, Exit.void);
      yield* Fiber.join(comeBack);

      assert.isDefined(yield* task.adapter);
    }).pipe(Effect.scoped, Effect.provide(BunServices.layer)),
  );

  it.live("says a delivery is an earlier turn's when a second turn picks it up", () =>
    Effect.gen(function* () {
      const task = yield* codexTask();
      const hook = (event: string, turn: string) =>
        task.leaf(
          ["hook", "--harness", "codex"],
          JSON.stringify({
            hook_event_name: event,
            session_id: task.session,
            turn_id: turn,
          }),
        );
      const told = (event: string, turn: string) =>
        hook(event, turn).pipe(
          Effect.map((out) =>
            out === ""
              ? ""
              : String(JSON.parse(out).hookSpecificOutput.additionalContext),
          ),
        );
      yield* task.comment("Why thistle?");
      const id = yield* eventually(
        readOrUndefined(task.at("bin", "messages")).pipe(
          Effect.map((text) => text?.match(/id="(\w+)"/)?.[1]),
        ),
      );
      const repeated = `an earlier turn already picked up delivery ${id}, so don't redo the work that turn did. `;

      yield* hook("UserPromptSubmit", "turn-1");
      const read = JSON.parse(yield* task.leaf(["delivery", "read", id]));
      assert.notInclude(yield* told("PostToolUse", "turn-1"), repeated);
      yield* hook("Interrupt", "turn-1");

      yield* hook("UserPromptSubmit", "turn-2");
      const { ref } = read.batches[0].events[0].answer;
      const owed = `${repeated}Still unanswered: \`leaf thread reply ${ref}\`.`;
      yield* task.leaf(["delivery", "read", id]);
      assert.include(yield* told("PostToolUse", "turn-2"), owed);
      yield* task.leaf(["delivery", "ack", id]);
      assert.include(yield* told("PostToolUse", "turn-2"), owed);

      yield* task.leaf([
        "thread",
        "reply",
        ref,
        "--done",
        "--text",
        "It is what they eat.",
      ]);
      yield* told("PostToolUse", "turn-2");
      yield* task.leaf(["delivery", "ack", id]);
      assert.include(
        yield* told("PostToolUse", "turn-2"),
        `${repeated}None of its updates still owes an answer.`,
      );
    }).pipe(Effect.scoped, Effect.provide(BunServices.layer)),
  );

  it.live(
    "gives way with the page's server to an updated Leaf at the next prompt",
    () =>
      Effect.gen(function* () {
        const fs = yield* FileSystem.FileSystem;
        const task = yield* codexTask();
        const prompt = (turn: string) =>
          task.leaf(
            ["hook", "--harness", "codex"],
            JSON.stringify({
              hook_event_name: "UserPromptSubmit",
              session_id: task.session,
              turn_id: turn,
            }),
          );
        const leaf = yield* eventually(task.adapter);
        const server = yield* eventually(task.server);

        yield* prompt("turn-1");
        assert.strictEqual((yield* eventually(task.server)).serverId, server.serverId);

        // What the two would have recorded had an update replaced their copy since.
        const earlier = {
          commit: "0a0a0a0a0a0a",
          installed: "2026-01-01T00:00:00+00:00",
        };
        yield* fs.writeFileString(
          task.adapterLease,
          JSON.stringify({ ...leaf, ...earlier }),
        );
        yield* PageServices.use((services) =>
          services.writeService(task.page, {
            ...server,
            runtime: { ...server.runtime, ...earlier },
          }),
        ).pipe(Effect.provide(task.context));
        yield* prompt("turn-2");

        yield* eventually(
          task.adapter.pipe(
            Effect.map((running) =>
              running?.["commit"] === leaf["commit"] ? true : undefined,
            ),
          ),
        );
        const moved = yield* eventually(
          task.server.pipe(
            Effect.map((running) =>
              running?.serverId === server.serverId ? undefined : running,
            ),
          ),
        );
        assert.strictEqual(moved.port, server.port);
      }).pipe(Effect.scoped, Effect.provide(BunServices.layer)),
  );

  it.live("queues a comment once while an update has Leaf's files away", () =>
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem;
      const task = yield* codexTask(true);
      const logged = (text: string) =>
        eventually(
          fs
            .readFileString(task.at("page", "events.jsonl"))
            .pipe(Effect.map((log) => (log.includes(text) ? true : undefined))),
        );

      yield* fs.rename(task.at("plugin"), task.at("away"));
      yield* fs.makeDirectory(task.at("page", "page"), { recursive: true });
      yield* fs.writeFileString(task.at("page", "page", "registry.json"), "{}");
      yield* Effect.promise(() => fetch(task.url.replace("?", "api/state?")));
      yield* logged('"revision":2');
      yield* task.comment("Why thistle?");

      yield* logged('"phase":"queued"');
      assert.strictEqual(
        yield* fs.readFileString(task.at("bin", "queued")),
        `${task.session}\n`,
      );
    }).pipe(Effect.scoped, Effect.provide(BunServices.layer)),
  );

  it.live("says in the task's log why Codex took no input", () =>
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem;
      const task = yield* codexTask();
      yield* fs.writeFileString(task.at("bin", "refuses"), "");

      yield* task.comment("Why thistle?");

      const log = yield* eventually(
        task.adapterLog.pipe(Effect.map((text) => text || undefined)),
      );
      assert.strictEqual(log, "Codex delivery retry: queue response lost\n");
    }).pipe(Effect.scoped, Effect.provide(BunServices.layer)),
  );

  it.live(
    "retries a transient queue failure, keeps turn_closed stamped while queued, holds Stop until answered, and runs codex in stateHome",
    () =>
      Effect.gen(function* () {
        const fs = yield* FileSystem.FileSystem;
        const task = yield* codexTask();
        const hook = (payload: Readonly<Record<string, unknown>>) =>
          task.leaf(["hook", "--harness", "codex"], JSON.stringify(payload));
        const queuedIds = readEvents(task.page).pipe(
          Effect.map(
            (events) =>
              new Set(
                events
                  .filter((ev) => ev.kind === "pickup" && ev.phase === "queued")
                  .flatMap((ev) => ev.events ?? []),
              ),
          ),
        );

        // Open a running task (as the agent was working before Stop) and close the turn.
        const openedTask = JSON.parse(
          yield* task.leaf([
            "task",
            "create",
            task.page,
            "page",
            "--title",
            "answering the last comment",
          ]),
        ) as { readonly id: string };
        yield* task.leaf([
          "task",
          "status",
          task.page,
          openedTask.id,
          "running",
          "--text",
          "answering the last comment",
        ]);
        yield* hook({
          hook_event_name: "UserPromptSubmit",
          session_id: task.session,
          turn_id: "turn-0",
        });
        yield* hook({
          hook_event_name: "Stop",
          session_id: task.session,
          turn_id: "turn-0",
        });
        const closedBefore = yield* Sessions.use((s) =>
          s.readLifecycle(task.session),
        ).pipe(Effect.provide(task.context));
        assert.strictEqual(closedBefore?.turn.kind, "closed");

        yield* fs.writeFileString(task.at("bin", "refuse-once"), "");
        const firstId = yield* task.comment("hello adapter");
        yield* eventually(
          queuedIds.pipe(Effect.map((ids) => (ids.has(firstId) ? true : undefined))),
        );

        // Queuing did not clear turn_closed, and page state reads running + queued.
        const closedAfter = yield* Sessions.use((s) =>
          s.readLifecycle(task.session),
        ).pipe(Effect.provide(task.context));
        assert.deepStrictEqual(closedAfter?.turn, closedBefore?.turn);
        const stateJson = JSON.parse(
          yield* task.leaf(["page", "state", task.page]),
        ) as {
          readonly listening: boolean;
          readonly activity: {
            readonly state: string;
          };
        };
        assert.isTrue(stateJson.listening);
        assert.strictEqual(stateJson.activity.state, "running");
        const workReading = yield* Presence.use((p) =>
          readEvents(task.page).pipe(
            Effect.flatMap((evs) => p.readWork(task.page, evs)),
          ),
        ).pipe(Effect.provide(task.context));
        assert.deepStrictEqual(
          workReading.work.answers.map((a) => a.queued),
          [true],
        );
        // Settle the earlier running task so the next prompt carries only the delivery pointer.
        yield* task.leaf(["task", "status", task.page, openedTask.id, "done"]);

        // Delivery pointer arrives on prompt, stays untaken until `delivery read`, then blocks Stop until replied.
        const messagesText = yield* fs.readFileString(task.at("bin", "messages"));
        const firstPointer = messagesText.match(
          /```xml\n<leaf-delivery\b[^>]*\/>\n```/,
        )?.[0];
        assert.isDefined(firstPointer);
        const promptOut = yield* hook({
          hook_event_name: "UserPromptSubmit",
          session_id: task.session,
          turn_id: "turn-1",
          prompt: firstPointer!,
        });
        assert.strictEqual(promptOut, "");
        const beforeRead = JSON.parse(
          yield* task.leaf(["page", "state", task.page]),
        ) as {
          readonly workflows: ReadonlyArray<{
            readonly state: string;
            readonly taken_in: boolean;
          }>;
        };
        assert.deepStrictEqual(
          beforeRead.workflows.map((w) => [w.state, w.taken_in]),
          [["waiting", false]],
        );

        const op = firstPointer!.match(/operation="([^"]+)"/)![1]!;
        const id = firstPointer!.match(/id="([^"]+)"/)![1]!;
        const readOut = JSON.parse(yield* task.leaf([...op.split(" "), id])) as {
          readonly batches: ReadonlyArray<{
            readonly events: ReadonlyArray<{
              readonly id: string;
              readonly answer?: { readonly ref: string };
            }>;
          }>;
        };
        const afterRead = JSON.parse(
          yield* task.leaf(["page", "state", task.page]),
        ) as {
          readonly workflows: ReadonlyArray<{
            readonly state: string;
            readonly taken_in: boolean;
          }>;
        };
        assert.deepStrictEqual(
          afterRead.workflows.map((w) => [w.state, w.taken_in]),
          [["waiting", true]],
        );

        const blockedStop = JSON.parse(
          yield* hook({
            hook_event_name: "Stop",
            session_id: task.session,
            turn_id: "turn-1",
          }),
        ) as { readonly reason: string };
        assert.include(blockedStop.reason, "1 acknowledged user update with no answer");

        const firstRef = readOut.batches[0]!.events[0]!.answer!.ref;
        yield* task.leaf([
          "thread",
          "reply",
          firstRef,
          "--done",
          "--text",
          "The prototype is ready.",
        ]);
        assert.strictEqual(
          yield* hook({
            hook_event_name: "Stop",
            session_id: task.session,
            turn_id: "turn-1",
          }),
          "",
        );

        // Subsequent comments queue on the same running adapter without repeating the first.
        const secondId = yield* task.comment("second click");
        const thirdId = yield* task.comment("third click");
        yield* eventually(
          queuedIds.pipe(
            Effect.map((ids) =>
              ids.has(secondId) && ids.has(thirdId) ? true : undefined,
            ),
          ),
        );

        const calls = (yield* fs.readFileString(task.at("bin", "calls")))
          .trim()
          .split("\n");
        assert.strictEqual(calls[0], "queue --help");
        const expectedCwd = yield* StateHome.useSync((home) => home.root).pipe(
          Effect.flatMap((dir) => fs.realPath(dir)),
          Effect.provide(task.context),
        );
        const cwds = (yield* fs.readFileString(task.at("bin", "cwds")))
          .trim()
          .split("\n");
        assert.isAbove(cwds.length, 0);
        for (const cwd of cwds) {
          assert.strictEqual(cwd, expectedCwd);
        }

        const allMessages = yield* fs.readFileString(task.at("bin", "messages"));
        const ids = [...allMessages.matchAll(/<leaf-delivery\b[^>]*id="([^"]+)"/g)].map(
          (m) => m[1]!,
        );
        const payloads = yield* Effect.forEach(ids, (deliveryId) =>
          Delivery.use((d) => d.readDelivery(deliveryId)).pipe(
            Effect.provide(task.context),
          ),
        );
        for (const payload of payloads) {
          for (const batch of payload.batches) {
            assert.deepStrictEqual(Object.keys(batch).sort(), [
              "events",
              "handling",
              "page",
              "threads",
            ]);
          }
        }
        const carried = payloads.map((p) =>
          p.batches.flatMap((b) => b.events.map((ev) => String(ev["id"]))),
        );
        assert.deepStrictEqual(carried.slice(0, 2), [[firstId], [firstId]]);
        const later = carried.slice(2);
        assert.isTrue(
          JSON.stringify(later) === JSON.stringify([[secondId, thirdId]]) ||
            JSON.stringify(later) === JSON.stringify([[secondId], [secondId, thirdId]]),
          `unexpected later deliveries: ${JSON.stringify(later)}`,
        );
        assert.isDefined(yield* task.adapter);
      }).pipe(Effect.scoped, Effect.provide(BunServices.layer)),
  );

  it.live(
    "brings back a resumed session's page server and adapter on UserPromptSubmit without CODEX_THREAD_ID in env",
    () =>
      Effect.gen(function* () {
        const task = yield* codexTask();
        const original = yield* eventually(task.server);

        yield* task.host.kill();
        yield* eventually(task.noAdapter);
        yield* ChildProcessSpawner.ChildProcessSpawner.use((spawner) =>
          spawner.exitCode(ChildProcess.make("pkill", ["-KILL", "-f", task.page])),
        );
        yield* eventually(
          task.server.pipe(Effect.map((s) => (s === undefined ? true : undefined))),
        );

        // Fresh Codex process without CODEX_THREAD_ID in env: session comes only from hook payload.
        const resumed = yield* task.startCodex({ CODEX_THREAD_ID: undefined });
        const out = yield* resumed.leaf(
          ["hook", "--harness", "codex"],
          JSON.stringify({
            hook_event_name: "UserPromptSubmit",
            session_id: task.session,
            turn_id: "turn-resumed",
          }),
        );
        assert.strictEqual(out, "");
        const revived = yield* eventually(task.server);
        assert.strictEqual(revived.port, original.port);
        assert.isDefined(yield* eventually(task.adapter));
      }).pipe(Effect.scoped, Effect.provide(BunServices.layer)),
  );

  it.live(
    "keeps a live adapter when dropping one page races with claiming a second",
    () =>
      Effect.gen(function* () {
        const fs = yield* FileSystem.FileSystem;
        const pathService = yield* Path.Path;
        const task = yield* codexTask();
        const second = task.at("second-page");
        yield* task.leaf(["page", "init", second]);
        yield* fs.writeFileString(pathService.join(second, "index.html"), PAGE_HTML);
        yield* Effect.acquireRelease(
          task.leaf(["server", "start", second, "--lifetime", "persistent"]),
          () => task.leafRun(["server", "stop", second]).pipe(Effect.ignore),
        );

        const startLockScope = yield* Scope.fork(yield* Scope.Scope);
        yield* Effect.gen(function* () {
          const home = yield* StateHome;
          const fileLock = yield* FileLock;
          yield* fileLock
            .acquire(home.sessionStartLockPath(task.session))
            .pipe(Scope.provide(startLockScope));
        }).pipe(Effect.provide(task.context));

        // Drop page 1's claim so the running adapter hits its `held.length === 0` exit check behind startLock.
        yield* Claims.use((c) => c.remove(task.page)).pipe(
          Effect.provide(task.context),
        );
        // Concurrent claim on page 2 waits for startLock.
        const claimingSecond = yield* Effect.forkScoped(
          task.leaf(["page", "claim", second]),
        );
        yield* Effect.sleep("100 millis");
        yield* Scope.close(startLockScope, Exit.void);
        yield* Fiber.join(claimingSecond);

        yield* eventually(task.adapter);
        const state = JSON.parse(yield* task.leaf(["page", "state", second])) as {
          readonly listening: boolean;
        };
        assert.isTrue(state.listening);
        yield* Claims.use((c) => c.remove(second)).pipe(Effect.provide(task.context));
      }).pipe(Effect.scoped, Effect.provide(BunServices.layer)),
  );

  it.live("keeps delivering across a stopped server and an offline sibling page", () =>
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem;
      const pathService = yield* Path.Path;
      const task = yield* codexTask();
      const offline = task.at("offline-page");
      yield* task.leaf(["page", "init", offline]);
      yield* fs.writeFileString(pathService.join(offline, "index.html"), PAGE_HTML);
      yield* task.leaf(["server", "start", "--alongside", offline]);
      yield* task.leaf(["server", "stop", offline]);

      // Stopping offline's server leaves the adapter live and keeps offline disabled.
      assert.isUndefined(
        yield* PageServices.use((s) => s.runningServer(offline)).pipe(
          Effect.provide(task.context),
        ),
      );
      assert.isDefined(yield* task.adapter);

      // Browser HTTP comment to the live page still reaches codex queue despite the offline sibling.
      const liveCommentId = yield* task.comment("Does this reach the task?");
      const liveQueued = yield* eventually(
        readEvents(task.page).pipe(
          Effect.map((events) =>
            events.some(
              (ev) =>
                ev.kind === "pickup" &&
                ev.phase === "queued" &&
                ev.events?.includes(liveCommentId),
            )
              ? true
              : undefined,
          ),
        ),
      );
      assert.isTrue(liveQueued);

      // A comment appended to the stopped sibling also reaches the same adapter, once.
      const offlineComment = yield* withPageTransaction(offline, {}, (tx) =>
        tx.appendAdmitted({
          kind: "comment",
          author: "user",
          revision: 1,
          text: "Continue this review",
        }),
      ).pipe(
        Effect.map((r) => r.record),
        Effect.provide(task.context),
      );
      yield* eventually(
        readEvents(offline).pipe(
          Effect.map((events) =>
            events.some(
              (ev) =>
                ev.kind === "pickup" &&
                ev.phase === "queued" &&
                ev.events?.includes(offlineComment.id),
            )
              ? true
              : undefined,
          ),
        ),
      );
      assert.isUndefined(
        yield* PageServices.use((s) => s.runningServer(offline)).pipe(
          Effect.provide(task.context),
        ),
      );

      // Dropping both claims retires the adapter cleanly, with exactly one pickup for offline.
      yield* Claims.use((c) => c.remove(task.page)).pipe(Effect.provide(task.context));
      yield* Claims.use((c) => c.remove(offline)).pipe(Effect.provide(task.context));
      yield* eventually(task.noAdapter);
      const offlinePickups = (yield* readEvents(offline)).filter(
        (ev) => ev.kind === "pickup" && ev.events?.includes(offlineComment.id),
      );
      assert.strictEqual(offlinePickups.length, 1);
    }).pipe(Effect.scoped, Effect.provide(BunServices.layer)),
  );

  it.live("retires cleanly when delivery retries outlive the page's claim", () =>
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem;
      const task = yield* codexTask();
      yield* fs.writeFileString(task.at("bin", "refuses"), "");

      yield* task.comment("hello adapter");
      yield* eventually(
        readOrUndefined(task.at("bin", "calls")).pipe(
          Effect.map((text) =>
            text !== undefined && text.trim().split("\n").length >= 2
              ? text
              : undefined,
          ),
        ),
      );

      yield* Claims.use((c) => c.remove(task.page)).pipe(Effect.provide(task.context));
      yield* eventually(task.noAdapter);
      assert.strictEqual(acknowledged(yield* readEvents(task.page)), 0);
      const calls = (yield* fs.readFileString(task.at("bin", "calls")))
        .trim()
        .split("\n");
      assert.strictEqual(calls.length, 2);
    }).pipe(Effect.scoped, Effect.provide(BunServices.layer)),
  );

  it.live(
    "preserves a direct leaf wait across server start and run when codex queue is unavailable",
    () =>
      Effect.gen(function* () {
        const spawner = yield* ChildProcessSpawner.ChildProcessSpawner;
        const task = yield* codexTask({ autoStart: false, codexMode: "no-queue" });

        // Start a persistent server first (no claim, no adapter needed), then claim directly and run `leaf wait`.
        yield* task.leaf(["page", "stamp", task.page, "--text", "ready"]);
        yield* Effect.acquireRelease(
          task.leaf(["server", "start", "--lifetime", "persistent", task.page]),
          () => task.leafRun(["server", "stop", task.page]).pipe(Effect.ignore),
        );
        yield* Effect.gen(function* () {
          const sessions = yield* Sessions;
          const claims = yield* Claims;
          const session = yield* sessions.ensure(task.session, {
            kind: "pid",
            pid: task.host.pid,
          });
          yield* claims.publish(task.page, {
            page: task.page,
            ts: yield* DateTime.now,
            id: task.session,
            generation: session.generation,
            acquisition: "acq-wait",
            harness: "codex",
            agent: "Codex",
            cwd: task.at(),
          });
        }).pipe(Effect.provide(task.context));

        const waitProc = yield* Effect.acquireRelease(
          spawner.spawn(
            ChildProcess.make(task.leafBin, ["wait", task.page], {
              env: task.env,
              stdin: "ignore",
              stdout: "pipe",
              stderr: "pipe",
            }),
          ),
          (p) => p.kill().pipe(Effect.ignore),
        );
        yield* eventually(
          Leases.use((l) => l.leaseSpeaksHere(task.waitLease)).pipe(
            Effect.map((live) => (live ? true : undefined)),
            Effect.provide(task.context),
          ),
        );

        for (const subcommand of ["start", "run"] as const) {
          const out = yield* task.leaf(["server", subcommand, task.page]);
          assert.isString((JSON.parse(out) as { readonly url: string }).url);
          assert.isTrue(yield* waitProc.isRunning);
          assert.isUndefined(yield* task.adapter);
        }

        const stopped = JSON.parse(
          yield* task.leaf(
            ["hook", "--harness", "codex"],
            JSON.stringify({ hook_event_name: "Stop", session_id: task.session }),
          ),
        ) as { readonly reason: string };
        assert.include(stopped.reason, "leaf wait");
        assert.notInclude(stopped.reason, "no delivery adapter");

        yield* Claims.use((c) => c.remove(task.page)).pipe(
          Effect.provide(task.context),
        );
        assert.strictEqual(Number(yield* waitProc.exitCode), 2);
      }).pipe(Effect.scoped, Effect.provide(BunServices.layer)),
  );

  it.live(
    "shares one adapter across server start, page claim, --alongside, and foreground server run",
    () =>
      Effect.gen(function* () {
        const fs = yield* FileSystem.FileSystem;
        const pathService = yield* Path.Path;
        const task = yield* codexTask({ autoStart: false });
        const second = task.at("sibling");
        yield* task.leaf(["page", "init", second]);
        yield* fs.writeFileString(pathService.join(second, "index.html"), PAGE_HTML);
        yield* Effect.addFinalizer(() =>
          task
            .leafRun(["server", "stop", second])
            .pipe(
              Effect.andThen(
                Claims.use((c) => c.remove(second)).pipe(Effect.provide(task.context)),
              ),
              Effect.ignore,
            ),
        );

        const inodes = new Set<string>();
        const commands: ReadonlyArray<ReadonlyArray<string>> = [
          ["server", "start", task.page],
          ["page", "claim", task.page],
          ["server", "start", "--alongside", second],
          ["server", "run", task.page],
        ];
        for (const args of commands) {
          const out = yield* task.leaf(args);
          const parsed = JSON.parse(out) as Record<string, unknown>;
          assert.isTrue("url" in parsed || "session" in parsed, out);
          const info = yield* fs.stat(task.adapterLease);
          inodes.add(String(info.ino));
        }

        assert.strictEqual(inodes.size, 1);
        const calls = (yield* fs.readFileString(task.at("bin", "calls")))
          .trim()
          .split("\n");
        assert.deepStrictEqual(calls, ["queue --help"]);
        const stopOut = yield* task.leaf(
          ["hook", "--harness", "codex"],
          JSON.stringify({ hook_event_name: "Stop", session_id: task.session }),
        );
        assert.strictEqual(stopOut, "");
        assert.isDefined(yield* task.adapter);
      }).pipe(Effect.scoped, Effect.provide(BunServices.layer)),
  );

  for (const handoff of ["start", "run"] as const) {
    for (const codexMode of ["ok", "no-queue", "missing"] as const) {
      it.live(
        `connects Codex feedback before handing over URL (handoff=${handoff}, codex=${codexMode})`,
        () =>
          Effect.gen(function* () {
            const fs = yield* FileSystem.FileSystem;
            const spawner = yield* ChildProcessSpawner.ChildProcessSpawner;
            const task = yield* codexTask({ autoStart: false, codexMode });

            if (codexMode !== "ok") {
              const { exitCode, out } = yield* task.leafRun([
                "server",
                handoff,
                task.page,
              ]);
              assert.notStrictEqual(exitCode, 0, out);
              assert.include(
                out,
                codexMode === "missing"
                  ? "cannot find the `codex` executable"
                  : "queue unsupported",
              );
              assert.isNull(
                yield* Claims.use((c) => c.read(task.page)).pipe(
                  Effect.provide(task.context),
                ),
              );
              assert.isUndefined(yield* task.server);
              assert.isUndefined(yield* task.adapter);
              return;
            }

            let url: string;
            if (handoff === "start") {
              const out = yield* task.leaf(["server", "start", task.page]);
              url = (JSON.parse(out) as { readonly url: string }).url;
            } else {
              // Run `leaf server run` as a child of a process named `codex` so owner PID is the Codex host.
              const urlFile = task.at("run-url.txt");
              const runner = yield* Effect.acquireRelease(
                spawner.spawn(
                  ChildProcess.make(
                    task.at("codex"),
                    [
                      "-e",
                      `const p = Bun.spawn([${JSON.stringify(task.leafBin)}, "server", "run", ${JSON.stringify(task.page)}], { stdout: "pipe", stderr: "pipe" });
const reader = p.stdout.getReader();
const decoder = new TextDecoder();
let buf = "";
while (!buf.includes("\\n")) {
  const { value, done } = await reader.read();
  if (done) break;
  buf += decoder.decode(value);
}
await Bun.write(${JSON.stringify(urlFile)}, buf.split("\\n")[0] ?? "");
await p.exited;`,
                    ],
                    {
                      env: task.env,
                      stdin: "ignore",
                      stdout: "ignore",
                      stderr: "inherit",
                    },
                  ),
                ),
                (p) =>
                  task
                    .leafRun(["server", "stop", task.page])
                    .pipe(Effect.andThen(p.kill()), Effect.ignore),
              );
              const line = yield* eventually(
                readOrUndefined(urlFile).pipe(
                  Effect.map((s) =>
                    s && s.trim().startsWith("{") ? s.trim() : undefined,
                  ),
                ),
              );
              url = (JSON.parse(line) as { readonly url: string }).url;
              const claim = yield* Claims.use((c) => c.read(task.page)).pipe(
                Effect.provide(task.context),
              );
              assert.isNotNull(claim);
              assert.strictEqual(claim!.claim.id, task.session);
              assert.deepStrictEqual(claim!.session?.owner, {
                kind: "pid",
                pid: runner.pid,
              });
              assert.isDefined(yield* task.adapter);
              const servedDoc = yield* Effect.promise(() => fetch(url));
              assert.strictEqual(servedDoc.status, 200);
              const commentId = yield* task.comment(
                "Please revise this candidate",
                url,
              );
              const messages = yield* eventually(
                readOrUndefined(task.at("bin", "messages")),
              );
              assert.include(messages, 'operation="delivery read"');
              assert.isTrue(commentId.length > 0);
              return;
            }

            const claim = yield* Claims.use((c) => c.read(task.page)).pipe(
              Effect.provide(task.context),
            );
            assert.isNotNull(claim);
            assert.strictEqual(claim!.claim.id, task.session);
            assert.deepStrictEqual(claim!.session?.owner, {
              kind: "pid",
              pid: task.host.pid,
            });
            assert.isDefined(yield* task.adapter);
            yield* task.comment("Please revise this candidate", url);
            const messages = yield* eventually(
              readOrUndefined(task.at("bin", "messages")),
            );
            assert.include(messages, 'operation="delivery read"');
            assert.strictEqual(
              yield* fs.readFileString(task.at("bin", "queued")),
              `${task.session}\n`,
            );
          }).pipe(Effect.scoped, Effect.provide(BunServices.layer)),
      );
    }
  }
});
