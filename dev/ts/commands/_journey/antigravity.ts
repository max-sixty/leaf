/**
 * The `antigravity` journey: a real Antigravity CLI (`agy acp`) session with
 * Leaf's plugin loaded from this checkout (`dev/leaf-dev journey run antigravity`).
 */
import * as fsSync from "node:fs";
import * as http from "node:http";
import * as path from "node:path";
import {
  Duration,
  Effect,
  FileSystem,
  Path,
  Predicate,
  Queue,
  type Scope,
  Stream,
} from "effect";
import type { CliError } from "effect/cli";
import { ChildProcess, ChildProcessSpawner } from "effect/process";
import type * as Playwright from "playwright";
import { isTurnOpen } from "../../../../server/agents/sessions.ts";
import { errorMessage } from "../../../../server/platform/refusals.ts";
import { userError } from "../../lib/cli.ts";
import { REPO_ROOT } from "../../lib/repo.ts";
import {
  checkFlag,
  cleanEnv,
  execCommand,
  type Isolation,
  type JourneyServices,
  type LeafState,
  monotonicS,
  nowLocalIso,
  prepareReviewPage,
  readJsonLines,
  requireValue,
  SLEEP,
  STEP_LIMIT,
  Terminal,
  type User,
  USER_TURN,
  withIsolated,
} from "./shared.ts";
import { withUserAt } from "./website.ts";

class Antigravity extends Terminal {
  private nextId = 1;
  private pendingPromptId: number | null = null;
  private sawFirstOutput = false;
  private readonly nowFn: () => string;
  private readonly sendLine: (line: string) => Effect.Effect<void, CliError.UserError>;
  private readonly terminateFn: () => Effect.Effect<void>;
  private readonly isAliveFn: () => Effect.Effect<boolean>;
  private readonly queue: Queue.Queue<Record<string, unknown>>;

  constructor(options: {
    readonly leaf: LeafState;
    readonly sendLine: (line: string) => Effect.Effect<void, CliError.UserError>;
    readonly terminate: () => Effect.Effect<void>;
    readonly isAlive: () => Effect.Effect<boolean>;
    readonly queue: Queue.Queue<Record<string, unknown>>;
    readonly now?: () => string;
  }) {
    super(options.leaf);
    this.sendLine = options.sendLine;
    this.terminateFn = options.terminate;
    this.isAliveFn = options.isAlive;
    this.queue = options.queue;
    this.nowFn = options.now ?? nowLocalIso;
  }

  private sendPayload(payload: Readonly<Record<string, unknown>>) {
    return this.sendLine(JSON.stringify({ jsonrpc: "2.0", ...payload }));
  }

  private hearMessage(message: Readonly<Record<string, unknown>>): void {
    if ("id" in message && message["id"] === this.pendingPromptId) {
      this.pendingPromptId = null;
      this.sawFirstOutput = false;
      this.trace.push({ type: "turn_end", received_at: this.nowFn() });
      return;
    }
    if (message["method"] !== "session/update") return;
    const params = Predicate.isObject(message["params"])
      ? (message["params"] as Readonly<Record<string, unknown>>)
      : {};
    const update = Predicate.isObject(params["update"])
      ? (params["update"] as Readonly<Record<string, unknown>>)
      : {};
    const kind = update["sessionUpdate"];
    if (kind === "tool_call") {
      const cid = String(update["toolCallId"] ?? "");
      const rawInput = Predicate.isObject(update["rawInput"])
        ? (update["rawInput"] as Readonly<Record<string, unknown>>)
        : {};
      const title = String(update["title"] ?? "");
      const command =
        rawInput["CommandLine"] ??
        rawInput["command"] ??
        (title.includes(SLEEP) ? title : "");
      if (cid && typeof command === "string" && command.length > 0) {
        this.runningCommands.set(cid, command);
      }
      this.trace.push({
        type: "assistant",
        message: {
          content: [
            {
              type: "tool_use",
              id: cid,
              name: title || String(update["kind"] ?? "tool"),
              input: rawInput,
            },
          ],
        },
        received_at: this.nowFn(),
      });
    } else if (kind === "tool_call_update") {
      const cid = String(update["toolCallId"] ?? "");
      const rawInput = Predicate.isObject(update["rawInput"])
        ? (update["rawInput"] as Readonly<Record<string, unknown>>)
        : {};
      const command = rawInput["CommandLine"] ?? rawInput["command"];
      if (cid && typeof command === "string" && command.length > 0) {
        this.runningCommands.set(cid, command);
      }
      if (update["status"] === "completed" || update["status"] === "failed") {
        const done = this.runningCommands.get(cid);
        if (done !== undefined) {
          this.runningCommands.delete(cid);
          this.commands.push(done);
        }
        this.trace.push({
          type: "user",
          message: { content: [{ type: "tool_result", tool_use_id: cid }] },
          received_at: this.nowFn(),
        });
      }
    } else if (kind === "agent_message_chunk" && !this.sawFirstOutput) {
      this.sawFirstOutput = true;
      this.trace.push({ type: "first_output", received_at: this.nowFn() });
    }
  }

  receive(
    seconds: number,
  ): Effect.Effect<Record<string, unknown> | null, CliError.UserError> {
    return Effect.gen({ self: this }, function* () {
      const got = yield* Queue.take(this.queue).pipe(
        Effect.timeoutOption(Duration.millis(Math.max(1, Math.round(seconds * 1000)))),
      );
      if (got._tag === "None") {
        yield* checkFlag(yield* this.isAliveFn(), "agy acp exited unexpectedly");
        return null;
      }
      this.hearMessage(got.value);
      return got.value;
    });
  }

  override hear(seconds: number): Effect.Effect<void, CliError.UserError> {
    return Effect.gen({ self: this }, function* () {
      const deadline = monotonicS() + seconds;
      let left = deadline - monotonicS();
      while (left > 0) {
        yield* this.receive(Math.min(left, 0.5));
        left = deadline - monotonicS();
      }
    });
  }

  request(
    method: string,
    params: Readonly<Record<string, unknown>>,
  ): Effect.Effect<Record<string, unknown> | null, CliError.UserError> {
    return Effect.gen({ self: this }, function* () {
      const mid = this.nextId++;
      yield* this.sendPayload({ id: mid, method, params });
      const deadline = monotonicS() + STEP_LIMIT;
      while (monotonicS() < deadline) {
        const message = yield* this.receive(0.5);
        if (message && message["id"] === mid) {
          if ("error" in message) {
            return yield* userError(
              `agy acp refused \`${method}\`: ${JSON.stringify(message["error"])}`,
            );
          }
          return (message["result"] as Record<string, unknown> | undefined) ?? null;
        }
      }
      return yield* userError(`agy acp did not answer \`${method}\``);
    });
  }

  override idle(): Effect.Effect<boolean, CliError.UserError> {
    return Effect.gen({ self: this }, function* () {
      if (this.pendingPromptId !== null) return false;
      const record = yield* this.leaf!.sessionRecord(this.session);
      return !isTurnOpen(record);
    });
  }

  override listening(): Effect.Effect<boolean> {
    return this.leaf!.antigravityEndpointLive(this.session);
  }

  override say(text: string): Effect.Effect<void, CliError.UserError> {
    return Effect.gen({ self: this }, function* () {
      const mid = this.nextId++;
      this.pendingPromptId = mid;
      this.sawFirstOutput = false;
      this.trace.push({ type: "turn_start", received_at: this.nowFn() });
      yield* this.sendPayload({
        id: mid,
        method: "session/prompt",
        params: {
          sessionId: this.session,
          prompt: [{ type: "text", text }],
        },
      });
    });
  }

  override work(turn: string = USER_TURN): Effect.Effect<void, CliError.UserError> {
    return Effect.gen({ self: this }, function* () {
      yield* this.say(turn);
      yield* this.awaitCommand(
        SLEEP,
        "the user's turn did not start its shell command",
      );
    });
  }

  override leave(): Effect.Effect<void> {
    return this.terminateFn();
  }
}

const spawnAntigravity = Effect.fn("journey.spawnAntigravity")(function* (
  executable: string,
  cwd: string,
  logPath: string,
  env: Readonly<Record<string, string>>,
  leaf: LeafState,
  sandbox: boolean,
): Effect.fn.Return<
  Antigravity,
  CliError.UserError,
  ChildProcessSpawner.ChildProcessSpawner | Scope.Scope
> {
  const spawner = yield* ChildProcessSpawner.ChildProcessSpawner;
  const argv = [
    "acp",
    "--dangerously-skip-permissions",
    "--log-file",
    logPath,
    ...(sandbox ? ["--sandbox"] : []),
  ];
  const stdinQueue = yield* Queue.unbounded<Uint8Array | null>();
  const stdinStream = Stream.fromQueue(stdinQueue).pipe(
    Stream.takeWhile((chunk): chunk is Uint8Array => chunk !== null),
  );
  const handle = yield* spawner
    .spawn(
      ChildProcess.make(executable, argv, {
        cwd,
        env,
        extendEnv: false,
        stdin: stdinStream,
        stdout: "pipe",
        stderr: "ignore",
      }),
    )
    .pipe(Effect.mapError((e) => userError(errorMessage(e), e)));

  const heard = yield* Queue.unbounded<Record<string, unknown>>();
  yield* readJsonLines(handle.stdout, heard).pipe(Effect.forkScoped);

  const terminate = () =>
    Effect.gen(function* () {
      const running = yield* handle.isRunning.pipe(Effect.orElseSucceed(() => false));
      if (!running) return;
      yield* handle.kill({ killSignal: "SIGTERM" }).pipe(Effect.ignore);
      const exited = yield* handle.exitStatus.pipe(
        Effect.timeoutOption(Duration.seconds(15)),
        Effect.orElseSucceed(() => ({ _tag: "None" as const })),
      );
      if (exited._tag === "None") {
        yield* handle.kill({ killSignal: "SIGKILL" }).pipe(Effect.ignore);
      }
    });

  yield* Effect.addFinalizer(terminate);

  const encoder = new TextEncoder();
  const agy = new Antigravity({
    leaf,
    queue: heard,
    sendLine: (line) =>
      Queue.offer(stdinQueue, encoder.encode(`${line}\n`)).pipe(Effect.asVoid),
    terminate,
    isAlive: () => handle.isRunning.pipe(Effect.orElseSucceed(() => false)),
  });

  yield* agy.request("initialize", { protocolVersion: 1, clientCapabilities: {} });
  const created = yield* agy.request("session/new", { cwd, mcpServers: [] });
  agy.session = String(
    yield* requireValue(created?.["sessionId"], "agy acp returned no sessionId"),
  );
  return agy;
});

const swapPluginInPlace = (place: Isolation): void => {
  const pluginDir = path.join(place.work, ".agents", "plugins", "leaf");
  const replacement = path.join(place.root, "plugin-next");
  const previous = path.join(place.root, "plugin-previous");
  fsSync.cpSync(place.payload, replacement, { recursive: true });
  fsSync.renameSync(pluginDir, previous);
  fsSync.renameSync(replacement, pluginDir);
  fsSync.rmSync(previous, { recursive: true, force: true });
};

const keepAliveGet = (
  agent: http.Agent,
  url: string,
): Effect.Effect<readonly [number, string], CliError.UserError> =>
  Effect.tryPromise({
    try: () =>
      new Promise<readonly [number, string]>((resolve, reject) => {
        const parsed = new URL(url);
        const req = http.request(
          {
            hostname: parsed.hostname,
            port: Number(parsed.port),
            path: `/api/state${parsed.search}`,
            method: "GET",
            agent,
            timeout: 30_000,
          },
          (res) => {
            const chunks: Array<Buffer> = [];
            res.on("data", (c: Buffer) => chunks.push(c));
            res.on("end", () =>
              resolve([res.statusCode ?? 0, Buffer.concat(chunks).toString("utf8")]),
            );
          },
        );
        req.on("error", reject);
        req.end();
      }),
    catch: (e) => userError(`keep-alive state check failed: ${errorMessage(e)}`, e),
  });

const runSteps = Effect.fn("journey.antigravity.steps")(function* (
  agy: Antigravity,
  user: User,
  place: Isolation,
) {
  const fs = yield* FileSystem.FileSystem;
  const pathService = yield* Path.Path;
  const { page, leaf } = place;
  const step = (name: string, started: number, ...comments: ReadonlyArray<string>) =>
    agy.passed(user, page, name, started, comments);

  let started = monotonicS();
  yield* agy.release(user);
  yield* step("release", started, "release");

  started = monotonicS();
  yield* agy.midTurn(user, page);
  yield* step("mid-turn", started, "mid-turn");

  started = monotonicS();
  const before = yield* requireValue(
    yield* leaf.runningServer(page),
    "in-place-update: no running server before swap",
  );
  const service = yield* requireValue(
    yield* leaf.readService(page),
    "in-place-update: missing service record",
  );
  yield* checkFlag(
    service.bind === "::" || service.bind === "0.0.0.0",
    `in-place-update: expected wildcard bind, got ${JSON.stringify(service.bind)}`,
  );

  yield* Effect.scoped(
    Effect.gen(function* () {
      const keepAlive = yield* Effect.acquireRelease(
        Effect.sync(() => new http.Agent({ keepAlive: true })),
        (agent) => Effect.sync(() => agent.destroy()),
      );
      const [status, body] = yield* keepAliveGet(keepAlive, before.url);
      yield* checkFlag(
        status === 200 && body.length > 0,
        "in-place-update: keep-alive state check failed before swap",
      );
      swapPluginInPlace(place);
      yield* user.comment("reconnect");
      yield* agy.until(
        () =>
          leaf.runningServer(page).pipe(
            Effect.provideService(FileSystem.FileSystem, fs),
            Effect.provideService(Path.Path, pathService),
            Effect.map(
              (current) => current !== null && current.server_id !== before.server_id,
            ),
          ),
        "in-place-update: page server did not restart onto the replaced plugin copy",
      );
    }),
  );

  const after = yield* requireValue(
    yield* leaf.runningServer(page),
    "in-place-update: page server missing after swap",
  );
  yield* checkFlag(
    after.url === before.url,
    `in-place-update: URL moved from ${before.url} to ${after.url}`,
  );
  yield* agy.until(
    () =>
      Effect.gen(function* () {
        return (yield* user.answered("reconnect")) && (yield* agy.idle());
      }),
    "in-place-update: follow-up comment was not answered after plugin swap",
  );
  yield* step("in-place-update", started, "reconnect");

  started = monotonicS();
  yield* agy.leave();
  yield* checkFlag(
    !(yield* leaf.claimIsActive(yield* leaf.pageClaim(page))),
    "quit: the ended session's claim on the page is still active",
  );
  yield* checkFlag(
    !(yield* agy.listening()),
    "quit: Antigravity endpoint stayed live after exit",
  );
  yield* user.passed("quit", started);
});

export const answeringAntigravity = Effect.fn("journey.antigravity.answering")(
  function* (
    browser: Playwright.Browser | null,
    sandbox: boolean,
  ): Effect.fn.Return<
    readonly [User, () => Effect.Effect<void, CliError.UserError, JourneyServices>],
    CliError.UserError,
    JourneyServices | Scope.Scope
  > {
    const executable = Bun.which("agy");
    if (!executable) {
      return yield* userError("no `agy` on PATH");
    }
    const place = yield* withIsolated("antigravity", (paths) =>
      Effect.gen(function* () {
        const pluginDir = path.join(paths.work, ".agents", "plugins", "leaf");
        fsSync.mkdirSync(path.dirname(pluginDir), { recursive: true });
        fsSync.cpSync(paths.payload, pluginDir, { recursive: true });
        yield* execCommand("git", ["init", "-q"], { cwd: paths.work, check: true });
        const configDir = path.join(paths.root, "config");
        fsSync.mkdirSync(path.join(configDir, "leaf"), { recursive: true });
        fsSync.writeFileSync(
          path.join(configDir, "leaf", "config.toml"),
          'host = "0.0.0.0"\n',
        );
        const env = cleanEnv({
          XDG_STATE_HOME: paths.state,
          XDG_CONFIG_HOME: configDir,
        });
        env["PATH"] =
          `${path.join(pluginDir, "bin")}${path.delimiter}${env["PATH"] ?? ""}`;
        yield* execCommand(path.join(pluginDir, "bin", "leaf"), ["--root"], {
          env,
          extendEnv: false,
          check: true,
        });
        return env;
      }),
    );
    yield* prepareReviewPage(REPO_ROOT, place.state, place.page);
    const agy = yield* spawnAntigravity(
      executable,
      place.work,
      path.join(place.evidence, "agy-acp.log"),
      place.env,
      place.leaf,
      sandbox,
    );
    const started = monotonicS();
    yield* agy.setup(place.page);
    const user = yield* withUserAt(browser, place, agy, started);
    return [user, () => runSteps(agy, user, place)] as const;
  },
);
