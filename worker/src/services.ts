/**
 * The Worker's bindings, and how an entrypoint runs an Effect on them.
 *
 * The scheduler is Effect's synchronous one, as `Scheduler.MixedScheduler` advises for
 * Cloudflare Workers, where a timer belongs to the request that set it.
 */

import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Scheduler from "effect/Scheduler";
import type { ContainerSlots, VisitorSession } from "./index";

export interface Env {
  ASSETS: Fetcher;
  PAGES: DurableObjectNamespace<VisitorSession>;
  SLOTS: DurableObjectNamespace<ContainerSlots>;
  WEBSITE_EVENTS: AnalyticsEngineDataset;
  SOURCE_AGENT_RATE_LIMITER: RateLimit;
  MODEL_RATE_LIMITER: RateLimit;
  OPENAI_API_KEY: string;
}

export const syncSchedulerContext = Context.make(
  Scheduler.Scheduler,
  new Scheduler.MixedScheduler("sync"),
);

export class WorkerEnv extends Context.Service<WorkerEnv, Env>()(
  "leaf/worker/WorkerEnv",
) {}

/** Run an Effect at a Worker or Durable Object boundary. */
export const runWorker = <A, E>(
  env: Env,
  effect: Effect.Effect<A, E, WorkerEnv>,
): Promise<A> =>
  Effect.runPromise(
    Effect.provideContext(
      effect,
      syncSchedulerContext.pipe(Context.add(WorkerEnv, env)),
    ),
  );
