/**
 * Shared Effect runtime services and entrypoint runner for the Cloudflare Worker.
 *
 * Uses `Scheduler.MixedScheduler("sync")` per Effect 4.2.2's Cloudflare Workers
 * guidance so request-scoped fibers never park on discarded isolate timers.
 * `WorkerLog` delegates to `effect/Console` so structured objects reach Workers
 * Logs unstringified and remain observable through standard spies. `ModelUpstream`
 * delegates to `globalThis.fetch` dynamically so no tracing headers leak to OpenAI.
 */

import * as Console from "effect/Console";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Scheduler from "effect/Scheduler";
import * as SecureRandom from "effect/crypto/SecureRandom";
import type { VisitorSession } from "./index";

export interface Env {
  ASSETS: Fetcher;
  PAGES: DurableObjectNamespace<VisitorSession>;
  WEBSITE_EVENTS: AnalyticsEngineDataset;
  CF_VERSION_METADATA: WorkerVersionMetadata;
  SOURCE_AGENT_RATE_LIMITER: RateLimit;
  MODEL_RATE_LIMITER: RateLimit;
  OPENAI_API_KEY: string;
}

const syncScheduler = new Scheduler.MixedScheduler("sync");

export const syncSchedulerContext: Context.Context<never> = Context.make(
  Scheduler.Scheduler,
  syncScheduler,
);

export class WorkerEnv extends Context.Service<WorkerEnv, Env>()(
  "leaf/worker/WorkerEnv",
) {}

export interface WorkerExecutionService {
  readonly waitUntil: (promise: Promise<unknown>) => void;
  readonly waitUntilEffect: <A, E>(
    effect: Effect.Effect<A, E, WorkerServices>,
  ) => Effect.Effect<void>;
}

export class WorkerExecution extends Context.Service<
  WorkerExecution,
  WorkerExecutionService
>()("leaf/worker/WorkerExecution") {}

export interface WorkerLogService {
  readonly log: (record: Readonly<Record<string, unknown>>) => Effect.Effect<void>;
  readonly error: (record: Readonly<Record<string, unknown>>) => Effect.Effect<void>;
}

export const WorkerLog = Context.Reference<WorkerLogService>(
  "leaf/worker/WorkerLog",
  {
    defaultValue: () => ({
      log: (record) => Console.log(record),
      error: (record) => Console.error(record),
    }),
  },
);

export const ModelUpstream = Context.Reference<typeof fetch>(
  "leaf/worker/ModelUpstream",
  {
    defaultValue: () => (input, init) => globalThis.fetch(input, init),
  },
);

export type WorkerSessionServices = WorkerEnv | SecureRandom.SecureRandom;
export type WorkerServices = WorkerSessionServices | WorkerExecution;

const webCryptoRandom = SecureRandom.make((size) =>
  crypto.getRandomValues(new Uint8Array(size)),
);

const baseWorkerContext: Context.Context<SecureRandom.SecureRandom> =
  syncSchedulerContext.pipe(Context.add(SecureRandom.SecureRandom, webCryptoRandom));

/** Run an Effect at a Worker or Durable Object boundary with the sync scheduler and services. */
export function runWorker<A, E>(
  env: Env,
  effect: Effect.Effect<A, E, WorkerSessionServices>,
): Promise<A>;
export function runWorker<A, E>(
  env: Env,
  ctx: Pick<ExecutionContext, "waitUntil">,
  effect: Effect.Effect<A, E, WorkerServices>,
): Promise<A>;
export function runWorker<A, E>(
  env: Env,
  ctxOrEffect:
    | Pick<ExecutionContext, "waitUntil">
    | Effect.Effect<A, E, WorkerSessionServices>,
  maybeEffect?: Effect.Effect<A, E, WorkerServices>,
): Promise<A> {
  if (maybeEffect === undefined) {
    const context = baseWorkerContext.pipe(Context.add(WorkerEnv, env));
    return Effect.runPromise(
      Effect.provideContext(
        ctxOrEffect as Effect.Effect<A, E, WorkerSessionServices>,
        context,
      ),
    );
  }
  const ctx = ctxOrEffect as Pick<ExecutionContext, "waitUntil">;
  const run = <B, E2>(eff: Effect.Effect<B, E2, WorkerServices>): Promise<B> =>
    Effect.runPromise(Effect.provideContext(eff, context));
  const execution: WorkerExecutionService = {
    waitUntil: (promise) => ctx.waitUntil(promise),
    waitUntilEffect: (eff) =>
      Effect.sync(() => {
        ctx.waitUntil(run(eff));
      }),
  };
  const context = baseWorkerContext.pipe(
    Context.add(WorkerEnv, env),
    Context.add(WorkerExecution, execution),
  );
  return run(maybeEffect);
}
