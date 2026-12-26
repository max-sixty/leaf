/**
 * Shared fixtures, isolated environments, real `bin/leaf` / `bun -e` probe
 * runners, fake `codex` process wrapper, and cleanup helpers for agent/server
 * journey tests.
 */
import { BunServices } from "@effect/platform-bun";
import { assert } from "@effect/vitest";
import {
  type Cause,
  Clock,
  Config,
  ConfigProvider,
  DateTime,
  Effect,
  Fiber,
  FileSystem,
  Layer,
  Path,
  Queue,
  Scope,
  Stream,
} from "effect";
import { ChildProcess, ChildProcessSpawner } from "effect/process";
import { collectStreamText, runProcess } from "../commands/cli-test-helpers";
import { LiveLayer } from "../live-layer";
import { cmdStop } from "../pages/hosting";
import { ResultWriter } from "../platform/command-result";
import { FileLock } from "../platform/file-lock";
import {
  SCRUBBED_ENV,
  runScrubbed,
  writeFile,
} from "../platform/launcher-test-helpers";
import { SERVER_LOCK } from "../platform/leases";
import { randomHex } from "../platform/util";
import { type EventRecord, readEvents } from "../records/events";
import { withPageTransaction } from "../records/transaction";
import { LiveServingLayer } from "../serving-layer";
import {
  PageServices,
  SERVICE,
  SERVICE_FILE,
  type ServiceRecord,
  pageUrl,
} from "../serving/service-record";
import { KERNEL_PROTOCOL, launcher, pluginRoot } from "../storage/files";
import { StateHome } from "../storage/state-home";
import { Claims } from "./claims";
import { Delivery, inlineDelivery } from "./delivery";
import { Hooks } from "./hooks";
import { LIFECYCLE_SUFFIX, type PageClaim, SESSION_LIFECYCLE } from "./schemas";
import { Sessions, turnIdOf } from "./sessions";
import { appendEvent, initTestPage } from "./thread-fork-test-helpers";
import { cmdWait } from "./watch";

export type EnvRecord = Readonly<Record<string, string | undefined>>;

export const claudeEnv = (base: EnvRecord, session: string): EnvRecord => ({
  ...base,
  ...SCRUBBED_ENV,
  CLAUDE_CODE_SESSION_ID: session,
  CLAUDE_PID: String(process.pid),
  LEAF_DELIVERS: String(process.pid),
});

export const JOURNEY_PAGE_HTML =
  '<!doctype html><html lang="en"><head><meta charset="utf-8"><title>Feeder plan</title></head>' +
  '<body><main class="layout-column"><h1 id="title">Feeder plan</h1>' +
  '<p id="intro">The manual sightings log keeps the north feeder full.</p>' +
  '<lf-group id="plan-choice-decision" label="Which plan should lead?">' +
  '<lf-options id="plan-choice">' +
  '<lf-option id="opt-a" label="Option A">Keep the log.</lf-option>' +
  '<lf-option id="opt-b" label="Option B">Switch to thistle.</lf-option>' +
  "</lf-options></lf-group></main></body></html>";

const SETTLING_PAGE_HTML = JOURNEY_PAGE_HTML.replace(
  '<lf-group id="plan-choice-decision"',
  '<lf-suggestion id="sug-refill" resolves="c1"><lf-old><p>The manual sightings log.</p></lf-old>' +
    "<lf-new><p>Switch the north feeder to thistle.</p></lf-new></lf-suggestion>" +
    '<lf-group id="plan-choice-decision"',
);

export const SETTLING_DECISION: Readonly<Record<string, unknown>> = {
  kind: "comment",
  id: "c1",
  author: "user",
  revision: 1,
  anchor: { element: "plan-choice-decision" },
  drawing: {
    strokes: [
      [
        [-20, 74],
        [50, 10],
        [120, 74],
      ],
    ],
    box: [640.5, 96],
    viewport: [1200, 900],
    scheme: "light",
  },
};

export const SETTLING_ACCEPT: Readonly<Record<string, unknown>> = {
  kind: "action",
  author: "user",
  revision: 1,
  widget: "sug-refill",
  verb: "decide",
  detail: { outcome: "accept" },
  answered: true,
};

interface DeliveryBatchView {
  readonly page: string;
  readonly threads: ReadonlyArray<{
    readonly id: string;
    readonly messages: ReadonlyArray<Readonly<Record<string, unknown>>>;
    readonly elided?: { readonly messages: number };
  }>;
  readonly events: ReadonlyArray<Readonly<Record<string, unknown>>>;
}

export const hookContext = (stdout: string): string =>
  (JSON.parse(stdout) as { hookSpecificOutput: { additionalContext: string } })
    .hookSpecificOutput.additionalContext;

export const deliveredBatch = (context: string) =>
  (inlineDelivery(context)![0]["batches"] as ReadonlyArray<DeliveryBatchView>)[0]!;

export const printedDelivery = (stdout: string) => {
  const payload = JSON.parse(stdout) as {
    readonly id: string;
    readonly acknowledge: string | null;
    readonly batches: ReadonlyArray<DeliveryBatchView>;
  };
  return { payload, batch: payload.batches[0]! };
};

export const makeJourneyEnv = Effect.fnUntraced(function* (
  root: string,
  extra: EnvRecord = {},
) {
  const fs = yield* FileSystem.FileSystem;
  const p = yield* Path.Path;
  const dirs = {
    state: p.join(root, "state"),
    config: p.join(root, "config"),
    claude: p.join(root, "claude"),
    codex: p.join(root, "codex"),
    home: p.join(root, "home"),
  };
  for (const d of Object.values(dirs)) yield* fs.makeDirectory(d, { recursive: true });
  const env: EnvRecord = {
    ...SCRUBBED_ENV,
    HOME: dirs.home,
    XDG_STATE_HOME: dirs.state,
    XDG_CONFIG_HOME: dirs.config,
    CLAUDE_CONFIG_DIR: dirs.claude,
    CODEX_HOME: dirs.codex,
    CLAUDE_CODE_SESSION_ID: "s1",
    CLAUDE_PID: String(process.pid),
    LEAF_DELIVERS: String(process.pid),
    LEAF_RENDER_PASS: "off",
    PATH: yield* Config.String("PATH"),
    ...extra,
  };
  return { dirs, env };
});

/** The platform, with every child starting from `env`, as from a real process's own. */
const journeyServices = (env: EnvRecord) =>
  Layer.effect(
    ChildProcessSpawner.ChildProcessSpawner,
    Effect.map(ChildProcessSpawner.ChildProcessSpawner, (real) =>
      ChildProcessSpawner.make((c) =>
        real.spawn(
          ChildProcess.isStandardCommand(c)
            ? ChildProcess.make(c.command, c.args, {
                ...c.options,
                env: { ...env, ...c.options.env },
                extendEnv: true,
              })
            : c,
        ),
      ),
    ),
  ).pipe(Layer.provideMerge(BunServices.layer));

export const makeRealLiveLayer = (env: EnvRecord) =>
  LiveLayer.pipe(
    Layer.provideMerge(ConfigProvider.layer(ConfigProvider.fromEnvRecord(env))),
    Layer.provideMerge(journeyServices(env)),
  );

export const makeRealServingLayer = (env: EnvRecord) =>
  LiveServingLayer.pipe(
    Layer.provideMerge(ConfigProvider.layer(ConfigProvider.fromEnvRecord(env))),
    Layer.provideMerge(journeyServices(env)),
  );

export const buildLiveContext = (env: EnvRecord) =>
  Effect.gen(function* () {
    return yield* Layer.buildWithMemoMap(
      makeRealLiveLayer(env),
      yield* Layer.makeMemoMap,
      yield* Scope.Scope,
    );
  });

export const withJourney = <A, E>(
  prefix: string,
  body: (
    j: Effect.Success<ReturnType<typeof makeJourneyEnv>> & {
      readonly root: string;
      readonly p: Path.Path;
      readonly fs: FileSystem.FileSystem;
    },
  ) => Effect.Effect<
    A,
    E,
    Layer.Success<ReturnType<typeof makeRealLiveLayer>> | Scope.Scope
  >,
  extraEnv: EnvRecord = {},
) =>
  Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem;
    const p = yield* Path.Path;
    const root = yield* fs.realPath(yield* fs.makeTempDirectoryScoped({ prefix }));
    const { dirs, env } = yield* makeJourneyEnv(root, extraEnv);
    return yield* body({ root, env, dirs, p, fs }).pipe(
      Effect.provide(makeRealLiveLayer(env)),
    );
  }).pipe(Effect.scoped, Effect.provide(BunServices.layer));

export const writeLayer = (pageDir: string, protocol = KERNEL_PROTOCOL) =>
  Effect.gen(function* () {
    const p = yield* Path.Path;
    const body = JSON.stringify({
      format: `leaf-layer/${protocol}`,
      packages: ["default"],
    });
    yield* (yield* FileSystem.FileSystem).writeFileString(
      p.join(pageDir, "layer.json"),
      body,
    );
  });

export const createJourneyPage = (pageDir: string, html = JOURNEY_PAGE_HTML) =>
  Path.Path.use((p) => initTestPage(p.dirname(pageDir), p.basename(pageDir), { html }));

export const runLeaf = Effect.fnUntraced(function* (
  args: ReadonlyArray<string>,
  options: { readonly env: EnvRecord; readonly stdin?: string },
) {
  return yield* runScrubbed(yield* launcher(), args, options);
});

export const leafOk = Effect.fnUntraced(function* (
  args: ReadonlyArray<string>,
  env: EnvRecord,
) {
  const res = yield* runLeaf(args, { env });
  assert.strictEqual(res.exitCode, 0, res.stdout + res.stderr);
  return res;
});

export const runHook = (
  payload: Readonly<Record<string, unknown>>,
  harness: "claude-code" | "codex" = "claude-code",
) =>
  Effect.gen(function* () {
    const lines: Array<string> = [];
    yield* (yield* Hooks).cmdHook(harness, payload, {
      emit: (line) => Effect.sync(() => void lines.push(line)),
    });
    return lines.join("\n");
  });

export const promptHook = (sessionId = "s1", promptId?: string) =>
  runHook({
    hook_event_name: "UserPromptSubmit",
    session_id: sessionId,
    ...(promptId !== undefined ? { prompt_id: promptId } : {}),
  });

export const startHook = (sessionId = "s1", source = "resume") =>
  runHook({ hook_event_name: "SessionStart", session_id: sessionId, source });

export const waitEmitted = (pageDir?: string) =>
  cmdWait(pageDir).pipe(
    Effect.provideService(ResultWriter, () => Effect.void),
    Effect.map((res) => ({
      ...res,
      batch:
        res.delivery !== undefined
          ? (res.delivery["batches"] as ReadonlyArray<DeliveryBatchView>)[0]
          : undefined,
    })),
  );

export const waitUntil = <A, E, R>(
  what: string,
  check: Effect.Effect<A | null | undefined | false, E, R>,
): Effect.Effect<A, E, R> =>
  Effect.gen(function* () {
    while (true) {
      const value = yield* check;
      if (value !== null && value !== undefined && value !== false) return value;
      yield* Effect.sleep("25 millis");
    }
  }).pipe(
    Effect.timeoutOrElse({
      duration: "30 seconds",
      orElse: () => Effect.die(`timed out waiting for ${what}`),
    }),
  );

export const freeLoopbackPort: Effect.Effect<number> = Effect.sync(() => {
  const srv = Bun.listen({ hostname: "127.0.0.1", port: 0, socket: { data() {} } });
  const port = srv.port;
  srv.stop(true);
  return port;
});

export const runningServerUrl = Effect.fnUntraced(function* (pageDir: string) {
  const svcs = yield* PageServices;
  const r = yield* svcs.runningServer(pageDir);
  return r === undefined
    ? undefined
    : pageUrl(pageDir, r.host, r.port, yield* svcs.hostKey);
});

export const makeDeadPid = Effect.sync(
  () => Bun.spawnSync([process.execPath, "-e", ""]).pid,
);

export const serverPidsFor = (pageDir: string) =>
  runProcess("ps", ["-axo", "pid=,command="]).pipe(
    Effect.scoped,
    Effect.map(({ stdout }) =>
      stdout
        .split("\n")
        .filter((line) => line.includes("_serve") && line.includes(pageDir))
        .map((line) => Number.parseInt(line, 10)),
    ),
  );

export const writeServiceRecord = (
  pageDir: string,
  service: Partial<ServiceRecord> & { readonly port: number },
) =>
  Path.Path.use((p) =>
    SERVICE.write(p.join(pageDir, SERVICE_FILE), {
      host: "127.0.0.1",
      bind: "127.0.0.1",
      enabled: true,
      lifetime: "session",
      runtime: {},
      serverId: "",
      ...service,
    }),
  );

export const holdServingLock = Effect.fnUntraced(function* (
  pageDir: string,
  port = 1,
  serverId = `fixture-server-${port}`,
) {
  yield* writeServiceRecord(pageDir, { port, serverId });
  const lockPath = (yield* Path.Path).join(pageDir, SERVER_LOCK);
  yield* (yield* FileSystem.FileSystem).writeFileString(lockPath, serverId);
  return yield* (yield* FileLock).acquire(lockPath);
});

export const stopOnScopeExit = (pageDir: string) =>
  Effect.addFinalizer(() => cmdStop(pageDir).pipe(Effect.ignore));

export const appendComment = (
  pageDir: string,
  text: string,
  extra: Readonly<Record<string, unknown>> = {},
) =>
  appendEvent(pageDir, {
    kind: "comment",
    author: "user",
    revision: 1,
    text,
    ...extra,
  });

export const declareHandover = (pageDir: string, ts?: string) =>
  appendEvent(pageDir, {
    kind: "handover",
    author: "agent",
    ...(ts !== undefined ? { ts } : {}),
  });

export const seedClaim = Effect.fnUntraced(function* (
  pageDir: string,
  opts: {
    readonly id?: string;
    readonly harness?: PageClaim["harness"];
    readonly pid?: number;
    readonly cwd?: string;
    readonly turn?: string;
    readonly turnOpened?: DateTime.Utc;
    readonly turnClosed?: DateTime.Utc;
  } = {},
) {
  const home = yield* StateHome;
  const now = yield* DateTime.now;
  const id = opts.id ?? "s1";
  const harness = opts.harness ?? "claude-code";
  const cur = yield* (yield* Sessions).readLifecycle(id);
  const generation =
    cur !== null && opts.pid === undefined ? cur.generation : randomHex(8);
  const turn = {
    id: opts.turn ?? (cur !== null ? turnIdOf(cur) : null) ?? "t1",
    openedAt: opts.turnOpened ?? now,
  };
  const write = (pid: number) =>
    SESSION_LIFECYCLE.write(home.sessionFile(id, LIFECYCLE_SUFFIX), {
      id,
      generation,
      revision: (cur?.revision ?? 0) + 1,
      beganAt: cur?.beganAt ?? now,
      endedAt: null,
      providerNamedTurns: cur?.providerNamedTurns ?? false,
      owner: { kind: "pid", pid },
      turn:
        opts.turnClosed === undefined
          ? { kind: "open", ...turn }
          : { kind: "closed", ...turn, closedAt: opts.turnClosed },
    });
  yield* write(process.pid);
  yield* (yield* Claims).publish(pageDir, {
    page: pageDir,
    ts: now,
    id,
    generation,
    acquisition: randomHex(16),
    harness,
    agent: harness === "codex" ? "Codex" : "Claude",
    cwd: opts.cwd ?? pageDir,
  });
  // A page is claimed only by a live session, so one that died since is written after.
  if (opts.pid !== undefined) yield* write(opts.pid);
});

export const freezeEvents = Effect.fnUntraced(function* (
  pageDir: string,
  selected: ReadonlyArray<EventRecord>,
) {
  const delivery = yield* Delivery;
  const batch = yield* withPageTransaction(pageDir, {}, (txn) => {
    const byId = new Map(txn.events.map((e) => [e.id, e] as const));
    return delivery.batchData(
      txn.pageDir,
      txn,
      selected.map((e) => byId.get(e.id)!),
    );
  });
  return yield* delivery.recordDelivery([batch]);
});

export const receiveThrough = Effect.fnUntraced(function* (
  pageDir: string,
  seq: number,
) {
  const delivery = yield* Delivery;
  const events = (yield* readEvents(pageDir)).filter(
    (e) => e.seq <= seq && e.author === "user",
  );
  const frozen = yield* freezeEvents(pageDir, events);
  yield* delivery.receiveDelivery(yield* delivery.recordedDelivery(frozen.id));
});

export const setupSettlingPage = Effect.fnUntraced(function* (pageDir: string) {
  const page = yield* createJourneyPage(pageDir, SETTLING_PAGE_HTML);
  const decision = yield* appendEvent(page, SETTLING_DECISION);
  yield* holdServingLock(page, 1);
  return { page, decision };
});

export const writeJson = (filePath: string, value: unknown) =>
  writeFile(filePath, JSON.stringify(value));

export const withExpiredBudget = <A, E, R>(eff: Effect.Effect<A, E, R>) =>
  Effect.suspend(() => {
    let calls = 0;
    return eff.pipe(
      Effect.updateService(Clock.Clock, (clock) =>
        Object.assign(Object.create(clock) as Clock.Clock, {
          currentTimeMillis: Effect.sync(
            () => clock.currentTimeMillisUnsafe() + (++calls === 1 ? 0 : 60_000),
          ),
        }),
      ),
    );
  });

export const spawnInteractive = Effect.fnUntraced(function* (
  command: string,
  args: ReadonlyArray<string>,
  options: { readonly env: EnvRecord; readonly cwd?: string },
) {
  const stdinQ = yield* Queue.unbounded<string, Cause.Done>();
  const spawner = yield* ChildProcessSpawner.ChildProcessSpawner;
  const handle = yield* spawner.spawn(
    ChildProcess.make(command, args, {
      ...(options.cwd !== undefined ? { cwd: options.cwd } : {}),
      env: options.env,
      extendEnv: true,
      stdin: { stream: Stream.fromQueue(stdinQ).pipe(Stream.encodeText) },
      stdout: "pipe",
      stderr: "pipe",
    }),
  );
  const outF = yield* Effect.forkScoped(collectStreamText(handle.stdout));
  const errF = yield* Effect.forkScoped(collectStreamText(handle.stderr));
  const read = (f: Fiber.Fiber<string, unknown>) =>
    Fiber.await(f).pipe(Effect.map((e) => (e._tag === "Success" ? e.value : "")));
  return {
    sendStdin: (text: string) => Queue.offer(stdinQ, text).pipe(Effect.asVoid),
    isRunning: handle.isRunning.pipe(Effect.orElseSucceed(() => false)),
    finish: Effect.gen(function* () {
      yield* Queue.end(stdinQ).pipe(Effect.ignore);
      const status = yield* handle.exitStatus;
      return {
        exitCode: status._tag === "Exited" ? Number(status.code) : -1,
        stdout: yield* read(outF),
        stderr: yield* read(errF),
      };
    }),
  };
});

export const spawnBunProbe = Effect.fnUntraced(function* (
  script: string,
  options: { readonly env: EnvRecord },
) {
  return yield* spawnInteractive(process.execPath, ["--no-install", "-e", script], {
    env: options.env,
    cwd: yield* pluginRoot(),
  });
});

export const withLockInterceptProbe = (opts: {
  readonly imports: string;
  readonly matchExpr: string;
  readonly onHit: string;
  readonly body: string;
}) => `import { BunServices } from "@effect/platform-bun";
import { Effect, Layer } from "effect";
import { LiveLayer } from "./server/live-layer.ts";
import { FileLock } from "./server/platform/file-lock.ts";
${opts.imports}
let hit = false;
const lock = Layer.effect(FileLock, Effect.gen(function* () {
  const real = yield* FileLock;
  return FileLock.of({ ...real, withLock: (lp, use, o) => Effect.gen(function* () {
    if (!hit && (${opts.matchExpr})) { hit = true; ${opts.onHit} }
    return yield* real.withLock(lp, use, o);
  }) });
})).pipe(Layer.provide(FileLock.layer));
const layer = Layer.merge(LiveLayer.pipe(Layer.provideMerge(BunServices.layer)), lock);
await Effect.runPromise(Effect.gen(function* () { ${opts.body} }).pipe(Effect.provide(layer)));`;

export const heldWaitProbeScript = (opts: {
  readonly marker: string;
  readonly targetPage: string;
  readonly explicitPage?: string;
}) =>
  withLockInterceptProbe({
    imports: `import { cmdWait } from "./server/agents/watch.ts";
import { findingToJson } from "./server/platform/refusals.ts";`,
    matchExpr: `lp === ${JSON.stringify(`${opts.targetPage}/events.jsonl`)}`,
    onHit: `yield* Effect.promise(async () => { await Bun.write(${JSON.stringify(opts.marker)}, "1"); for await (const _ of console) break; });`,
    body: `const out = yield* cmdWait(${JSON.stringify(opts.explicitPage ?? null)} ?? undefined);
if (out.exitCode !== 0 && out.findings.length > 0) console.log(JSON.stringify({ findings: out.findings.map((f) => findingToJson(f, { text: true })) }));
process.exit(out.exitCode);`,
  });
