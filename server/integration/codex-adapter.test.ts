/**
 * The detached Codex adapter (`leaf codex run`) as a Codex task's own commands and
 * hooks start, replace and end it, each run through `bin/leaf`.
 */
import { BunServices } from "@effect/platform-bun";
import { assert, describe, it } from "@effect/vitest";
import {
  Config,
  ConfigProvider,
  Effect,
  Exit,
  Fiber,
  FileSystem,
  Layer,
  Path,
  Queue,
  Schedule,
  Scope,
  Stream,
} from "effect";
import { ChildProcess, ChildProcessSpawner } from "effect/process";
import { Claims } from "../agents/claims";
import { type DeliveryBatch, inlineDelivery } from "../agents/delivery";
import { LiveLayer } from "../live-layer";
import { FileLock } from "../platform/file-lock";
import { Leases } from "../platform/leases";
import { randomHex, shellQuote } from "../platform/util";
import { PageServices } from "../serving/service-record";
import { pluginRoot } from "../storage/files";
import { StateHome } from "../storage/state-home";

const PAGE_HTML = `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><title>Feeder plan</title></head>
<body><main><p id="words">The north feeder runs out by noon.</p></main></body></html>
`;

/**
 * A `codex queue` that adds the message it is given to the file `messages` and the task it
 * is for to the file `queued`, and refuses the message while the file `refuses` stands
 * beside it.
 */
const FAKE_CODEX = `#!/bin/sh
[ "$2" = --thread ] && echo "$5" >> "$(dirname "$0")/messages"
[ "$2" = --thread ] && echo "$3" >> "$(dirname "$0")/queued"
[ "$2" = --thread ] && [ -e "$(dirname "$0")/refuses" ] || exit 0
echo "queue response lost" >&2
exit 1
`;

/** Runs each line it reads as a shell command. */
const CODEX_TASK = `for await (const line of console)
  Bun.spawnSync(["/bin/sh", "-c", line], { stdio: ["ignore", "inherit", "inherit"] });
`;

/** Wait for `read` to answer something, however long that takes. */
const eventually = <A, E, R>(read: Effect.Effect<A | undefined, E, R>) =>
  read.pipe(
    Effect.repeat({
      until: (value) => value !== undefined,
      schedule: Schedule.spaced("50 millis"),
    }),
    Effect.map((value) => value as A),
  );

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
const codexTask = Effect.fnUntraced(function* (ownCopy = false) {
  const fs = yield* FileSystem.FileSystem;
  const pathService = yield* Path.Path;
  const spawner = yield* ChildProcessSpawner.ChildProcessSpawner;
  const root = yield* fs.realPath(
    yield* fs.makeTempDirectoryScoped({ prefix: "leaf-codex-adapter-" }),
  );
  const at = (...parts: ReadonlyArray<string>) => pathService.join(root, ...parts);
  yield* fs.makeDirectory(at("bin"));
  yield* fs.writeFileString(at("bin", "codex"), FAKE_CODEX, { mode: 0o755 });
  yield* fs.copyFile(process.execPath, at("codex"));

  const session = `task-${randomHex(8)}`;
  const env = {
    HOME: at("home"),
    XDG_STATE_HOME: at("state"),
    XDG_CONFIG_HOME: at("config"),
    PATH: `${at("bin")}:${pathService.dirname(process.execPath)}:${yield* Config.String("PATH")}`,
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
  /** Start a Codex process on the task, and run `leaf` commands in it. */
  const codex = Effect.gen(function* () {
    const typed = yield* Queue.unbounded<string>();
    const host = yield* spawner.spawn(
      ChildProcess.make(at("codex"), ["-e", CODEX_TASK], {
        env,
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
    /** Run one `leaf` command in the task and return what it printed. */
    const leaf = Effect.fnUntraced(function* (args: ReadonlyArray<string>, stdin = "") {
      yield* fs.writeFileString(at("stdin"), stdin);
      yield* Queue.offer(
        typed,
        `${[leafBin, ...args].map(shellQuote).join(" ")} < ${shellQuote(at("stdin"))} > ${shellQuote(at("out"))} 2>&1; echo $?\n`,
      );
      const exit = yield* Queue.take(exits);
      const out = yield* fs.readFileString(at("out"));
      assert.strictEqual(exit, "0", `leaf ${args.join(" ")}: ${out}`);
      return out;
    });
    return { host, leaf };
  });
  const { host, leaf } = yield* codex;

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

  const { url } = JSON.parse(started) as { readonly url: string };
  /** Post `text` as the user does from the page. */
  const comment = (text: string) =>
    Effect.promise(async () => {
      const response = await fetch(url.replace("?", "api/event?"), {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ kind: "comment", revision: 1, text }),
      });
      assert.strictEqual(response.status, 200, await response.text());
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
    host,
    leaf,
    noAdapter,
    page,
    server,
    session,
    url,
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
});
