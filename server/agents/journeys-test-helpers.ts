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
  type Duration,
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
import { collectStreamText } from "../commands/cli-test-helpers";
import { LiveLayer } from "../live-layer";
import { cmdStop } from "../pages/hosting";
import { ResultWriter } from "../platform/command-result";
import { FileLock } from "../platform/file-lock";
import { SCRUBBED_ENV, runScrubbed } from "../platform/launcher-test-helpers";
import { SERVER_LOCK } from "../platform/leases";
import { randomHex, shellQuote } from "../platform/util";
import { activateSource } from "../records/activation";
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
import {
  EVENTS_FILE,
  KERNEL_PROTOCOL,
  canonicalPath,
  pluginRoot,
} from "../storage/files";
import { StateHome } from "../storage/state-home";
import { Claims } from "./claims";
import { Delivery, inlineDelivery } from "./delivery";
import { Hooks } from "./hooks";
import {
  LIFECYCLE_SUFFIX,
  PAGE_CLAIM,
  type PageClaim,
  SESSION_LIFECYCLE,
  type SessionLifecycle,
  type TurnState,
} from "./schemas";
import { Sessions } from "./sessions";
import { cmdWait } from "./watch";

export type EnvRecord = Readonly<Record<string, string | undefined>>;

export const SESSIONLESS_ENV: EnvRecord = {
  CLAUDE_CODE_SESSION_ID: undefined,
  CLAUDE_PID: undefined,
  LEAF_DELIVERS: undefined,
};

export const claudeEnv = (base: EnvRecord, session: string): EnvRecord => ({
  ...base,
  CODEX_THREAD_ID: undefined,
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
  Effect.gen(function* () {
    const inline = inlineDelivery(context);
    if (inline !== undefined) {
      return (inline[0]["batches"] as ReadonlyArray<DeliveryBatchView>)[0]!;
    }
    const pointer = /`leaf delivery read ([0-9a-f]+)`/.exec(context);
    if (pointer !== null) {
      const rec = yield* (yield* Delivery).recordedDelivery(pointer[1]!);
      return rec.batches[0] as unknown as DeliveryBatchView;
    }
    return yield* Effect.die(`no delivery in hook context: ${context.slice(0, 300)}`);
  });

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
  const basePath = yield* Config.String("PATH").pipe(
    Effect.orElseSucceed(() => "/usr/bin:/bin"),
  );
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
    PATH: `${p.dirname(process.execPath)}:${basePath}`,
    ...extra,
  };
  return { dirs, env };
});

export const makeRealLiveLayer = (env: EnvRecord) =>
  LiveLayer.pipe(
    Layer.provideMerge(ConfigProvider.layer(ConfigProvider.fromEnvRecord(env))),
    Layer.provideMerge(BunServices.layer),
  );

export const makeRealServingLayer = (env: EnvRecord) =>
  LiveServingLayer.pipe(
    Layer.provideMerge(ConfigProvider.layer(ConfigProvider.fromEnvRecord(env))),
    Layer.provideMerge(BunServices.layer),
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
  body: (j: {
    readonly root: string;
    readonly env: EnvRecord;
    readonly dirs: {
      readonly state: string;
      readonly config: string;
      readonly claude: string;
      readonly codex: string;
      readonly home: string;
    };
    readonly p: Path.Path;
    readonly fs: FileSystem.FileSystem;
  }) => Effect.Effect<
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

export const createJourneyPage = Effect.fnUntraced(function* (
  pageDir: string,
  html = JOURNEY_PAGE_HTML,
) {
  const fs = yield* FileSystem.FileSystem;
  const p = yield* Path.Path;
  yield* fs.makeDirectory(pageDir, { recursive: true });
  const canon = yield* canonicalPath(pageDir);
  yield* fs.writeFileString(p.join(canon, EVENTS_FILE), "");
  yield* writeLayer(canon);
  yield* fs.writeFileString(p.join(canon, "index.html"), html);
  yield* activateSource(canon);
  return canon;
});

export const runLeaf = Effect.fnUntraced(function* (
  args: ReadonlyArray<string>,
  options: { readonly env: EnvRecord; readonly stdin?: string },
) {
  const bin = (yield* Path.Path).join(yield* pluginRoot(), "bin", "leaf");
  return yield* runScrubbed(bin, args, options);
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
  timeout: Duration.Input = "30 seconds",
): Effect.Effect<A, E, R> =>
  Effect.gen(function* () {
    while (true) {
      const value = yield* check;
      if (value !== null && value !== undefined && value !== false) return value;
      yield* Effect.sleep("25 millis");
    }
  }).pipe(
    Effect.timeoutOrElse({
      duration: timeout,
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

export const makeDeadPid = Effect.scoped(
  Effect.gen(function* () {
    const spawner = yield* ChildProcessSpawner.ChildProcessSpawner;
    const h = yield* spawner.spawn(
      ChildProcess.make(process.execPath, ["-e", ""], {
        stdin: "ignore",
        stdout: "ignore",
        stderr: "ignore",
      }),
    );
    yield* h.exitCode;
    return h.pid;
  }),
);

export const serverPidsFor = (pageDir: string) =>
  Effect.scoped(
    Effect.gen(function* () {
      const spawner = yield* ChildProcessSpawner.ChildProcessSpawner;
      const h = yield* spawner.spawn(
        ChildProcess.make("ps", ["-axo", "pid=,command="], {
          stdin: "ignore",
          stdout: "pipe",
          stderr: "ignore",
        }),
      );
      const out = yield* collectStreamText(h.stdout);
      yield* h.exitCode;
      return out
        .split("\n")
        .filter((l) => l.includes("_serve") && l.includes(pageDir))
        .map((l) => Number.parseInt(l.trim().split(/\s+/)[0] ?? "", 10))
        .filter((n) => Number.isInteger(n) && n > 0);
    }),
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

export const appendEvent = (
  pageDir: string,
  event: Readonly<Record<string, unknown>>,
) =>
  withPageTransaction(pageDir, {}, (txn) =>
    txn.appendAdmitted(event).pipe(Effect.map(({ record }) => record)),
  );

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
  opts?: {
    readonly id?: string;
    readonly harness?: PageClaim["harness"];
    readonly pid?: number;
    readonly cwd?: string;
    readonly turn?: string | null;
    readonly turnOpened?: DateTime.Utc | string;
    readonly turnClosed?: DateTime.Utc | string | null;
  },
) {
  const fs = yield* FileSystem.FileSystem;
  const p = yield* Path.Path;
  const home = yield* StateHome;
  const canon = yield* canonicalPath(pageDir);
  const now = yield* DateTime.now;
  const id = opts?.id ?? "s1";
  const harness = opts?.harness ?? "claude-code";
  const cur = yield* (yield* Sessions).readLifecycle(id);
  const gen = cur !== null && opts?.pid === undefined ? cur.generation : randomHex(8);
  const toUtc = (v: DateTime.Utc | string) =>
    typeof v === "string" ? DateTime.makeUnsafe(v) : v;
  const openedAt = opts?.turnOpened !== undefined ? toUtc(opts.turnOpened) : now;
  const tid =
    opts?.turn !== undefined
      ? opts.turn
      : cur !== null && cur.turn.kind !== "unstarted"
        ? cur.turn.id
        : "t1";
  const turn: TurnState =
    opts?.turnClosed != null
      ? { kind: "closed", id: tid, openedAt, closedAt: toUtc(opts.turnClosed) }
      : tid === null
        ? { kind: "unstarted" }
        : { kind: "open", id: tid, openedAt };

  const lifecycle: SessionLifecycle = {
    id,
    generation: gen,
    revision: (cur?.revision ?? 0) + 1,
    beganAt: cur?.beganAt ?? now,
    endedAt: null,
    providerNamedTurns: cur?.providerNamedTurns ?? false,
    owner: { kind: "pid", pid: opts?.pid ?? process.pid },
    turn,
    ...(cur?.transcriptPath !== undefined
      ? { transcriptPath: cur.transcriptPath }
      : {}),
  };
  yield* SESSION_LIFECYCLE.write(home.sessionFile(id, LIFECYCLE_SUFFIX), lifecycle);

  const prev = yield* (yield* Claims).read(canon);
  const claim: PageClaim = {
    page: canon,
    ts: prev?.claim.id === id ? prev.claim.ts : now,
    id,
    generation: gen,
    acquisition: randomHex(16),
    harness,
    agent: harness === "codex" ? "Codex" : "Claude",
    cwd: opts?.cwd ?? canon,
  };
  const payloadPath = home.claimPath(canon);
  const name = p.basename(PAGE_CLAIM.file(payloadPath, p));
  yield* fs.makeDirectory(home.sessionClaims(id), { recursive: true });
  const link = p.join(home.sessionClaims(id), name);
  yield* fs.remove(link, { force: true }).pipe(Effect.ignore);
  yield* fs.symlink(canon, link);
  yield* PAGE_CLAIM.write(payloadPath, claim);
  if (prev !== null && prev.claim.id !== id) {
    const oldLink = p.join(home.sessionClaims(prev.claim.id), name);
    yield* fs.remove(oldLink, { force: true }).pipe(Effect.ignore);
  }
  return claim;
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

export const writeJsonAtomic = Effect.fnUntraced(function* (
  filePath: string,
  value: unknown,
) {
  const fs = yield* FileSystem.FileSystem;
  const dir = (yield* Path.Path).dirname(filePath);
  yield* fs.makeDirectory(dir, { recursive: true });
  const tmp = (yield* Path.Path).join(dir, `.tmp-${randomHex(8)}.json`);
  yield* fs.writeFileString(tmp, `${JSON.stringify(value)}\n`);
  yield* fs.rename(tmp, filePath);
});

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

export const makeFakeCodexBinary = Effect.fnUntraced(function* (root: string) {
  const fs = yield* FileSystem.FileSystem;
  const p = yield* Path.Path;
  const binDir = p.join(root, "fake-bin");
  yield* fs.makeDirectory(binDir, { recursive: true });
  const binPath = p.join(binDir, "codex");
  yield* fs.copyFile(process.execPath, binPath);
  yield* fs.chmod(binPath, 0o755);
  return binPath;
});

export const spawnUnderCodex = Effect.fnUntraced(function* (
  codexBin: string,
  shellCmd: string,
  options: {
    readonly env: EnvRecord;
    readonly appServer?: boolean;
    readonly finishedMarker?: string;
  },
) {
  const runner =
    'const p=Bun.spawnSync(["/bin/sh","-c",Bun.argv.at(-1)!],{stdin:"inherit",stdout:"inherit",stderr:"inherit"});process.exit(p.exitCode??1);';
  const wrapped =
    options.finishedMarker !== undefined
      ? `${shellCmd}; r=$?; printf '%s' "$r" > ${shellQuote(options.finishedMarker)}; read -r _; exit $r`
      : `${shellCmd}; exit`;
  const args = ["-e", runner, ...(options.appServer ? ["app-server"] : []), wrapped];
  return yield* spawnInteractive(codexBin, args, { env: options.env });
});

export const spawnBunUnderCodex = Effect.fnUntraced(function* (
  codexBin: string,
  script: string,
  options: { readonly env: EnvRecord; readonly finishedMarker?: string },
) {
  const root = yield* pluginRoot();
  const cmd = `cd ${shellQuote(root)} && ${shellQuote(process.execPath)} --no-install -e ${shellQuote(script)}`;
  return yield* spawnUnderCodex(codexBin, cmd, options);
});

export const createCodexClaimedPage = Effect.fnUntraced(function* (
  root: string,
  extraEnv: EnvRecord = {},
) {
  const fs = yield* FileSystem.FileSystem;
  const p = yield* Path.Path;
  const codexBin = yield* makeFakeCodexBinary(root);
  const { dirs, env } = yield* makeJourneyEnv(root, {
    ...SESSIONLESS_ENV,
    CODEX_THREAD_ID: "codex-thread",
    ...extraEnv,
  });
  const pageDir = yield* createJourneyPage(p.join(root, "codex-page"));
  const marker = p.join(root, "codex-ready");
  const script = `import { BunServices } from "@effect/platform-bun";
import { Effect, Layer } from "effect";
import { Claims } from "./server/agents/claims.ts";
import { Harnesses } from "./server/agents/harnesses/index.ts";
import { LiveLayer } from "./server/live-layer.ts";
import { startPage } from "./server/pages/hosting.ts";
await Effect.runPromise(Effect.gen(function* () {
  const pg = ${JSON.stringify(pageDir)};
  const h = (yield* (yield* Harnesses).fromEnv)!;
  const claim = yield* (yield* Claims).prepare(h, pg, pg);
  yield* startPage(pg, { claim, harness: null });
  yield* (yield* Claims).publish(pg, claim);
}).pipe(Effect.provide(LiveLayer.pipe(Layer.provideMerge(BunServices.layer)))));`;
  const proc = yield* spawnBunUnderCodex(codexBin, script, {
    env,
    finishedMarker: marker,
  });
  yield* waitUntil("codex page server ready", fs.exists(marker));
  const status = (yield* fs.readFileString(marker)).trim();
  if (status !== "0") {
    const done = yield* proc.finish;
    return yield* Effect.die(`serve-codex (${status}): ${done.stdout}${done.stderr}`);
  }
  const ctx = yield* buildLiveContext(env);
  const url = yield* runningServerUrl(pageDir).pipe(Effect.provide(ctx));
  assert.isDefined(url);
  yield* Effect.addFinalizer(() =>
    cmdStop(pageDir).pipe(Effect.provide(ctx), Effect.ignore),
  );
  return { codexBin, dirs, env, pageDir, ctx, url: url! };
});

export const heldWaitProbeScript = (opts: {
  readonly marker: string;
  readonly targetPage: string;
  readonly explicitPage?: string;
  readonly claimFirst?: boolean;
}) =>
  withLockInterceptProbe({
    imports: `import { Claims } from "./server/agents/claims.ts";
import { Harnesses } from "./server/agents/harnesses/index.ts";
import { cmdWait } from "./server/agents/watch.ts";
import { findingToJson } from "./server/platform/refusals.ts";`,
    matchExpr: `lp === ${JSON.stringify(`${opts.targetPage}/events.jsonl`)}`,
    onHit: `yield* Effect.promise(async () => { await Bun.write(${JSON.stringify(opts.marker)}, "1"); for await (const _ of console) break; });`,
    body: `if (${JSON.stringify(opts.claimFirst === true)}) {
  const h = (yield* (yield* Harnesses).fromEnv)!;
  const c = yield* Claims;
  yield* c.publish(${JSON.stringify(opts.targetPage)}, yield* c.prepare(h, ${JSON.stringify(opts.targetPage)}, ${JSON.stringify(opts.targetPage)}));
}
const out = yield* cmdWait(${JSON.stringify(opts.explicitPage ?? null)} ?? undefined);
if (out.exitCode !== 0 && out.findings.length > 0) console.log(JSON.stringify({ findings: out.findings.map((f) => findingToJson(f, { text: true })) }));
process.exit(out.exitCode);`,
  });
