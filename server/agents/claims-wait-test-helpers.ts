/**
 * Shared Effect test layer and fixtures for `claims-contracts.test.ts`,
 * `session-lifecycle-contracts.test.ts`, and `wait-contracts.test.ts`.
 */
import { BunServices } from "@effect/platform-bun";
import { assert, it } from "@effect/vitest";
import { DateTime, Effect, FileSystem, Layer, Path, type Scope } from "effect";
import { cmdClaim } from "../pages/hosting";
import { FileLock } from "../platform/file-lock";
import { SERVER_LOCK } from "../platform/leases";
import { ProcessInfo, type ProcessAncestor } from "../platform/process-info";
import { RefusedError } from "../platform/refusals";
import { withActivatedPage } from "../records/activation";
import { type EventRecord, readEvents } from "../records/events";
import { withPageTransaction } from "../records/transaction";
import { PageServices, type ServiceRecord } from "../serving/service-record";
import { KERNEL_PROTOCOL } from "../storage/files";
import { Claims } from "./claims";
import { Delivery } from "./delivery";
import type { EnvironmentHarnessName } from "./harnesses/types";
import { Hooks } from "./hooks";
import { type HooksLayerOptions, makeHooksLayer } from "./hooks-test-helpers";
import { Presence } from "./presence";
import type { PageClaim } from "./schemas";
import { Sessions } from "./sessions";

type Env = Record<string, string | undefined>;
type BaseServices = Layer.Success<typeof BunServices.layer>;
type GenEff<R> = Effect.Effect<unknown, unknown, R>;

export interface TestCtx {
  readonly dir: string;
  readonly st: string;
  readonly fs: FileSystem.FileSystem;
  readonly p: Path.Path;
}

export const claudeEnv = (stateHome: string, session?: string, extra?: Env): Env => ({
  XDG_STATE_HOME: stateHome,
  ...(session
    ? { CLAUDE_CODE_SESSION_ID: session, CLAUDE_PID: String(process.pid) }
    : {}),
  ...extra,
});

export type ContractServices = Layer.Success<ReturnType<typeof makeHooksLayer>>;

const runCtxTest = (
  prefix: string,
  body: (ctx: TestCtx) => Generator<GenEff<BaseServices | Scope.Scope>, void, never>,
) =>
  Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem;
    const p = yield* Path.Path;
    const dir = yield* fs.makeTempDirectoryScoped({ prefix });
    yield* Effect.gen(() => body({ dir, st: p.join(dir, "state"), fs, p }));
  }).pipe(Effect.scoped, Effect.provide(BunServices.layer));

export const liveTest = (
  name: string,
  prefix: string,
  body: (ctx: TestCtx) => Generator<GenEff<BaseServices | Scope.Scope>, void, never>,
) => it.live(name, () => runCtxTest(prefix, body));

export const clockTest = (
  name: string,
  prefix: string,
  body: (ctx: TestCtx) => Generator<GenEff<BaseServices | Scope.Scope>, void, never>,
) => it.effect(name, () => runCtxTest(prefix, body));

export const runWith = <A, E>(
  env: Env,
  eff: Effect.Effect<A, E, ContractServices>,
  opts?: HooksLayerOptions,
) => eff.pipe(Effect.provide(makeHooksLayer(env, opts)));

export const inEnv = <A = void>(
  env: Env,
  body: () => Generator<GenEff<ContractServices | Scope.Scope>, A, never>,
  opts?: HooksLayerOptions,
) => Effect.scoped(Effect.gen(body)).pipe(Effect.provide(makeHooksLayer(env, opts)));

export const inClaude = <A = void>(
  st: string,
  sid: string | undefined,
  body: () => Generator<GenEff<ContractServices | Scope.Scope>, A, never>,
  opts?: HooksLayerOptions,
) => inEnv(claudeEnv(st, sid, opts?.extra), body, opts);

export const expectRefused = <A, E, R>(eff: Effect.Effect<A, E, R>) =>
  eff.pipe(
    Effect.flip,
    Effect.map((err) => {
      assert.instanceOf(err, RefusedError);
      return err.reason;
    }),
  );

export const writeJson = (file: string, data: unknown) =>
  FileSystem.FileSystem.use((fs) => fs.writeFileString(file, JSON.stringify(data)));

export const writeOldProtocol = (pageDir: string) =>
  Path.Path.use((p) =>
    writeJson(p.join(pageDir, "layer.json"), {
      format: `leaf-layer/${KERNEL_PROTOCOL - 1}`,
      packages: ["default"],
    }),
  );

export const claimOf = (
  page: string,
  id: string,
  generation: string,
  cwd: string,
  ts: DateTime.Utc,
  acquisition = `acq-${id}`,
): PageClaim => ({
  page,
  ts,
  id,
  generation,
  acquisition,
  harness: "claude-code",
  agent: "Claude",
  cwd,
});

export const publishPidClaim = (
  page: string,
  id: string,
  cwd: string,
  acq = `acq-${id}`,
) =>
  Effect.gen(function* () {
    const sess = yield* Sessions.use((s) =>
      s.ensure(id, { kind: "pid", pid: process.pid }),
    );
    const now = yield* DateTime.now;
    return yield* Claims.use((c) =>
      c.publish(page, claimOf(page, id, sess.generation, cwd, now, acq)),
    );
  });

export const claimActive = (page: string) =>
  Claims.use((c) => c.read(page).pipe(Effect.flatMap(c.isActive)));
export const readClaim = (page: string) => Claims.use((c) => c.read(page));
export const readLife = (sid: string) => Sessions.use((s) => s.readLifecycle(sid));
export const endInst = (
  sid: string,
  opts?: { readonly endedAt?: DateTime.Utc | undefined },
) => Sessions.use((s) => s.endHarnessInstance(sid, opts));
export const presenceOf = (page: string) =>
  readEvents(page).pipe(
    Effect.flatMap((es) => Presence.use((pr) => pr.presence(page, es))),
  );
export const workOf = (page: string) =>
  readEvents(page).pipe(
    Effect.flatMap((es) => Presence.use((pr) => pr.readWork(page, es))),
  );

export const hook = (
  harness: EnvironmentHarnessName,
  event: string,
  sid: string,
  extra?: Readonly<Record<string, unknown>>,
) =>
  Effect.gen(function* () {
    const out: Array<string> = [];
    yield* Hooks.use((h) =>
      h.cmdHook(
        harness,
        { hook_event_name: event, session_id: sid, ...extra },
        { emit: (line) => Effect.sync(() => void out.push(line)) },
      ),
    );
    return out;
  });

export const watchHook = (event: string, sid: string, maxPasses?: number) =>
  Hooks.use((h) =>
    h.cmdWatch(
      "claude-code",
      { hook_event_name: event, session_id: sid },
      maxPasses ? { maxPasses } : undefined,
    ),
  );

export const writeServiceRecord = (
  pageDir: string,
  port: number,
  overrides?: Partial<ServiceRecord>,
) =>
  PageServices.use((s) =>
    s.writeService(pageDir, {
      host: "127.0.0.1",
      bind: "127.0.0.1",
      port,
      enabled: true,
      lifetime: "session",
      runtime: {},
      serverId: "",
      ...overrides,
    }),
  );

export const fakeServing = (
  pageDir: string,
  port: number,
  opts?: {
    readonly lifetime?: "session" | "persistent" | undefined;
    readonly runtime?: Readonly<Record<string, unknown>> | undefined;
    readonly serverId?: string | undefined;
  },
) =>
  Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem;
    const p = yield* Path.Path;
    const serverId = opts?.serverId ?? "fixture-server";
    const lockPath = p.join(pageDir, SERVER_LOCK);
    yield* fs.writeFileString(lockPath, serverId);
    yield* FileLock.use((l) => l.acquire(lockPath));
    yield* writeServiceRecord(pageDir, port, {
      lifetime: opts?.lifetime ?? "session",
      runtime: opts?.runtime ?? {},
      serverId,
    });
  });

export const serveClaimed = (pageDir: string, port = 1, alongside = false) =>
  Effect.gen(function* () {
    yield* fakeServing(pageDir, port);
    yield* withActivatedPage(pageDir, () => Effect.void);
    yield* cmdClaim(pageDir, alongside ? { alongside: true } : undefined);
  });

export const appendComment = (pageDir: string, text: string, id?: string) =>
  withPageTransaction(pageDir, {}, (txn) =>
    txn
      .appendAdmitted({
        ...(id ? { id } : {}),
        kind: "comment",
        author: "user",
        revision: 1,
        text,
      })
      .pipe(Effect.map((r) => r.record)),
  );

export const deliverEvent = (pageDir: string, session: string, ev: EventRecord) =>
  Effect.gen(function* () {
    const d = yield* Delivery;
    const batch = yield* withPageTransaction(pageDir, {}, (txn) =>
      d.batchData(pageDir, txn, [ev]),
    );
    const rec = yield* d.recordDelivery([batch]);
    yield* d.receive(rec, session);
    return rec;
  });

export const receiveEvent = (pageDir: string, session: string, ev: EventRecord) =>
  withPageTransaction(pageDir, {}, (txn) =>
    Delivery.use((d) =>
      d
        .recordPickup(txn, [ev], { session })
        .pipe(Effect.andThen(d.recordAck(txn, ev.seq))),
    ),
  );

export const fakeProcLayer = (opts: {
  readonly ancestry: ReadonlyArray<ProcessAncestor>;
  readonly alivePids?: ReadonlySet<number> | undefined;
  readonly argvByPid?: Readonly<Record<number, ReadonlyArray<string>>> | undefined;
}) =>
  Layer.succeed(
    ProcessInfo,
    ProcessInfo.of({
      pidAlive: (pid) =>
        Effect.succeed(
          opts.alivePids
            ? opts.alivePids.has(pid)
            : pid === process.pid || opts.ancestry.some((e) => e.pid === pid),
        ),
      processInfo: (pid) => {
        const idx = opts.ancestry.findIndex((e) => e.pid === pid);
        return idx === -1
          ? Effect.undefined
          : Effect.succeed({
              ppid: opts.ancestry[idx + 1]?.pid ?? 1,
              name: opts.ancestry[idx]!.name,
            });
      },
      ancestry: () => Effect.succeed(opts.ancestry),
      processArgv: (pid) => Effect.succeed(opts.argvByPid?.[pid]),
    }),
  );

export const writeRollout = Effect.fnUntraced(function* (
  codexHome: string,
  folder: string,
  fileSessionId: string,
  metaSessionId = fileSessionId,
) {
  const fs = yield* FileSystem.FileSystem;
  const p = yield* Path.Path;
  const rollout = p.join(
    codexHome,
    folder,
    `rollout-2026-12-03T12-00-00-${fileSessionId}.jsonl`,
  );
  yield* fs.makeDirectory(p.dirname(rollout), { recursive: true });
  yield* fs.writeFileString(
    rollout,
    `${JSON.stringify({ type: "session_meta", payload: { id: metaSessionId } })}\n`,
  );
  return rollout;
});
