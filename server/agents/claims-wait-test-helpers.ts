/**
 * Shared fixtures for `claims-contracts.test.ts`,
 * `session-lifecycle-contracts.test.ts`, and `wait-contracts.test.ts`.
 */
import { BunServices } from "@effect/platform-bun";
import { assert, it } from "@effect/vitest";
import {
  DateTime,
  Deferred,
  Effect,
  FileSystem,
  Layer,
  Path,
  type Scope,
} from "effect";
import type { ChildProcessSpawner } from "effect/process";
import type { TestOptions } from "vitest";
import { cmdClaim, revivePage } from "../pages/hosting";
import type { Leases } from "../platform/leases";
import { RefusedError } from "../platform/refusals";
import { withActivatedPage } from "../records/activation";
import { type EventRecord, readEvents } from "../records/events";
import { withPageTransaction } from "../records/transaction";
import type { PageServices } from "../serving/service-record";
import { KERNEL_PROTOCOL } from "../storage/files";
import { Claims } from "./claims";
import { Delivery } from "./delivery";
import { Hooks } from "./hooks";
import { Presence } from "./presence";
import type { PageClaim } from "./schemas";
import { ServerControl } from "./server-control";
import { Sessions } from "./sessions";
import {
  type AgentTestLayerOptions,
  type AgentTestServices,
  type ServerControlLayer,
  type TestEnv,
  fakeServing,
  makeAgentTestLayer,
  writeJsonFile,
} from "./test-helpers";

type BaseServices = Layer.Success<typeof BunServices.layer>;
type GenEff<R> = Effect.Effect<unknown, unknown, R>;

export interface TestCtx {
  readonly dir: string;
  readonly st: string;
  readonly fs: FileSystem.FileSystem;
  readonly p: Path.Path;
}

export interface ContractLayerOptions extends AgentTestLayerOptions {
  readonly extra?: TestEnv | undefined;
}

export const claudeEnv = (
  stateHome: string,
  session?: string,
  extra?: TestEnv,
): Record<string, string | undefined> => ({
  XDG_STATE_HOME: stateHome,
  ...(session
    ? { CLAUDE_CODE_SESSION_ID: session, CLAUDE_PID: String(process.pid) }
    : {}),
  ...extra,
});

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
  options?: TestOptions,
) => it.live(name, () => runCtxTest(prefix, body), options);

export const clockTest = (
  name: string,
  prefix: string,
  body: (ctx: TestCtx) => Generator<GenEff<BaseServices | Scope.Scope>, void, never>,
) => it.effect(name, () => runCtxTest(prefix, body));

const buildLayer = (env: TestEnv, opts?: ContractLayerOptions) =>
  makeAgentTestLayer(opts?.extra ? { ...env, ...opts.extra } : env, opts);

export const runWith = <A, E>(
  env: TestEnv,
  eff: Effect.Effect<A, E, AgentTestServices>,
  opts?: ContractLayerOptions,
) => eff.pipe(Effect.provide(buildLayer(env, opts)));

export const inEnv = <A = void>(
  env: TestEnv,
  body: () => Generator<GenEff<AgentTestServices | Scope.Scope>, A, never>,
  opts?: ContractLayerOptions,
) => Effect.scoped(Effect.gen(body)).pipe(Effect.provide(buildLayer(env, opts)));

export const inClaude = <A = void>(
  st: string,
  sid: string | undefined,
  body: () => Generator<GenEff<AgentTestServices | Scope.Scope>, A, never>,
  opts?: ContractLayerOptions,
) => inEnv(claudeEnv(st, sid, opts?.extra), body, opts);

/** `ServerControl` layer backed by real `revivePage`, optionally gated by a `Deferred` pair. */
export const reviveServerControl = (delay?: {
  readonly entered: Deferred.Deferred<void>;
  readonly release: Deferred.Deferred<void>;
}): ServerControlLayer =>
  Layer.effect(
    ServerControl,
    Effect.gen(function* () {
      const ctx = yield* Effect.context<
        | FileSystem.FileSystem
        | Path.Path
        | Leases
        | PageServices
        | Claims
        | ChildProcessSpawner.ChildProcessSpawner
      >();
      return ServerControl.of({
        revive: (p, h, ro) =>
          (delay
            ? Deferred.succeed(delay.entered, undefined).pipe(
                Effect.andThen(Deferred.await(delay.release)),
              )
            : Effect.void
          ).pipe(Effect.andThen(revivePage(p, h, ro).pipe(Effect.provideContext(ctx)))),
        moveServer: () => Effect.void,
      });
    }),
  );

export const expectRefused = <A, E, R>(eff: Effect.Effect<A, E, R>) =>
  eff.pipe(
    Effect.flip,
    Effect.map((err) => {
      assert.instanceOf(err, RefusedError);
      return err.reason;
    }),
  );

export const writeOldProtocol = (pageDir: string) =>
  Path.Path.use((p) =>
    writeJsonFile(p.join(pageDir, "layer.json"), {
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

export const watchHook = (event: string, sid: string, maxPasses?: number) =>
  Hooks.use((h) =>
    h.cmdWatch(
      "claude-code",
      { hook_event_name: event, session_id: sid },
      maxPasses ? { maxPasses } : undefined,
    ),
  );

export const serveClaimed = (pageDir: string, port = 1, alongside = false) =>
  Effect.gen(function* () {
    yield* fakeServing(pageDir, { serverId: "fixture-server", port });
    yield* withActivatedPage(pageDir, () => Effect.void);
    yield* cmdClaim(pageDir, alongside ? { alongside: true } : undefined);
  });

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
