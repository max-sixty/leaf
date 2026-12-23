/**
 * The hosted agent's start from the edge, and the `leaf-agent` records that trace it.
 *
 * The fetch handler hands an accepted event that owes a reply to `dispatchAgentTask`,
 * which reserves the source's capacity and asks the user's container to start the
 * turn, or to write the rate-limit or startup failure answer the user reads in its
 * place. `prewarmContainer` starts a visitor's container while they type their first
 * write. Every record these and the model proxy write goes through `leafAgentLog`,
 * whose fields `worker/README.md`, "Hosted turns", describes.
 */

import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as Result from "effect/Result";

import type { Env } from "./index";
import { askSession } from "./routing";

interface AgentTaskParams {
  containerId: string;
  reference: string;
  route: string;
  eventId: string;
  sourceId: string;
}

// What the container answers on `/_leaf/agent/{start,fail}` (`worker/leaf_website`'s
// `_start_agent` and `_fail_agent`). The Worker reads only the status, to log it.
type AgentResult =
  | { status: "settled" }
  | { status: "started"; thread: string }
  | { status: "appended"; event: string };

// The failures the Worker reports. The container writes the third, `turn_failed`, from
// its own reading of a turn it followed, so a failure answer claiming a turn was observed
// comes only from the code that observed it.
type WorkerFailure = "rate_limited" | "startup_failed";

type AgentAsk =
  | { action: "start"; event: string }
  | { action: "fail"; event: string; failure: WorkerFailure }
  | { action: "prewarm" };

// Every leaf-agent record. Callers project the fields they log, and never spread an
// AgentTaskParams, whose sourceId is the client's IP.
export function leafAgentLog(event: string, fields: Record<string, unknown>): void {
  console.log({ component: "leaf-agent", event, ...fields });
}

export function errorName(error: unknown): string {
  return error instanceof Error ? error.name : "unknown";
}

export function agentLog(
  event: string,
  params: Pick<AgentTaskParams, "reference" | "route" | "eventId">,
  fields: Record<string, unknown> = {},
): void {
  leafAgentLog(event, {
    reference: params.reference,
    route: params.route,
    eventId: params.eventId,
    ...fields,
  });
}

function measuredAgentOperation<A>(
  event: string,
  params: AgentTaskParams,
  operation: Effect.Effect<A, unknown>,
): Effect.Effect<A, unknown> {
  return Effect.gen(function* () {
    agentLog(`${event}_started`, params);
    const [elapsed, outcome] = yield* Effect.timed(Effect.result(operation));
    const durationMs = Math.round(Duration.toMillis(elapsed));
    if (Result.isSuccess(outcome)) {
      agentLog(`${event}_completed`, params, { durationMs });
      return outcome.success;
    }
    agentLog(`${event}_failed`, params, {
      durationMs,
      error: errorName(outcome.failure),
    });
    return yield* Effect.fail(outcome.failure);
  });
}

function agentRequest(route: string, { action, ...body }: AgentAsk): Request {
  const root = route === "/" ? "" : route;
  return new Request(`http://container${root}/_leaf/agent/${action}`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });
}

// An upload can stop the container under a request, which the edge sees only as a lost
// one, so that request goes once more, to the container that replaces it. One container
// starts one turn for a comment, and a comment gets one failure, however often either is
// asked for (`attach` and `write_failure_answer` in `worker/leaf_website/server.py`). An
// answer that says the start failed is final.
function askContainer(
  env: Env,
  params: AgentTaskParams,
  ask: AgentAsk,
): Effect.Effect<AgentResult["status"], unknown> {
  return Effect.tryPromise({
    try: () => askSession(env, params.containerId, agentRequest(params.route, ask)),
    catch: (error) => error,
  }).pipe(
    Effect.tapError((error) =>
      Effect.sync(() =>
        agentLog("container_request_lost", params, {
          action: ask.action,
          error: errorName(error),
        }),
      ),
    ),
    Effect.retry({ times: 1 }),
    Effect.flatMap((response) =>
      Effect.tryPromise({
        try: async () => {
          if (!response.ok) {
            throw new Error(
              `website agent ${ask.action} failed (${response.status}): ${await response.text()}`,
            );
          }
          return ((await response.json()) as AgentResult).status;
        },
        catch: (error) => error,
      }),
    ),
  );
}

function runAgentTask(
  env: Env,
  params: AgentTaskParams,
): Effect.Effect<AgentResult["status"], unknown> {
  return Effect.gen(function* () {
    const allowed = yield* measuredAgentOperation(
      "capacity_reservation",
      params,
      Effect.tryPromise({
        try: async () =>
          (
            await env.SOURCE_AGENT_RATE_LIMITER.limit({
              key: params.sourceId,
            })
          ).success,
        catch: (error) => error,
      }),
    );
    if (allowed) {
      return yield* measuredAgentOperation(
        "container_start",
        params,
        askContainer(env, params, { action: "start", event: params.eventId }),
      );
    }
    // The words the user gets belong to the adapter, which declares them beside the
    // code in `FAILURE_ANSWERS`; naming the code here is the whole of what this knows.
    return yield* measuredAgentOperation(
      "failure_answer",
      params,
      askContainer(env, params, {
        action: "fail",
        event: params.eventId,
        failure: "rate_limited",
      }),
    );
  });
}

// A page's first write waits while its container boots, restores the session's record,
// starts the App Server and composes the page's layer. A visitor who focuses a text box
// is about to write, so the edge asks the container to compose that page's layer then,
// which starts it too, and all of it overlaps their typing. Reads alone still start
// nothing.
export async function prewarmContainer(
  env: Env,
  containerId: string,
  reference: string,
  route: string,
  sourceId: string,
): Promise<void> {
  const prewarm = Effect.gen(function* () {
    const allowed = yield* Effect.tryPromise({
      try: async () =>
        (
          await env.SOURCE_AGENT_RATE_LIMITER.limit({
            key: `prewarm:${sourceId}`,
          })
        ).success,
      catch: (error) => error,
    });
    if (!allowed) return false;
    yield* Effect.tryPromise({
      try: async () => {
        const response = await askSession(
          env,
          containerId,
          agentRequest(route, { action: "prewarm" }),
        );
        if (!response.ok) {
          throw new Error(`container prewarm returned ${response.status}`);
        }
      },
      catch: (error) => error,
    });
    return true;
  });

  await Effect.runPromise(
    Effect.gen(function* () {
      const [elapsed, outcome] = yield* Effect.timed(Effect.result(prewarm));
      const durationMs = Math.round(Duration.toMillis(elapsed));
      if (Result.isFailure(outcome)) {
        leafAgentLog("container_prewarm_failed", {
          reference,
          route,
          durationMs,
          error: errorName(outcome.failure),
        });
        return;
      }
      if (!outcome.success) {
        leafAgentLog("container_prewarm_denied", { reference, route });
        return;
      }
      leafAgentLog("container_prewarm_completed", { reference, route, durationMs });
    }),
  );
}

export async function dispatchAgentTask(
  env: Env,
  params: AgentTaskParams,
): Promise<void> {
  await Effect.runPromise(
    Effect.gen(function* () {
      agentLog("dispatch_started", params);
      const [elapsed, outcome] = yield* Effect.timed(
        Effect.result(runAgentTask(env, params)),
      );
      const durationMs = Math.round(Duration.toMillis(elapsed));
      if (Result.isSuccess(outcome)) {
        agentLog("dispatch_completed", params, {
          durationMs,
          status: outcome.success,
        });
        return;
      }
      agentLog("dispatch_failed", params, {
        durationMs,
        error: errorName(outcome.failure),
      });
      yield* measuredAgentOperation(
        "failure_answer",
        params,
        askContainer(env, params, {
          action: "fail",
          event: params.eventId,
          failure: "startup_failed",
        }),
      ).pipe(
        Effect.catch((answerError) =>
          Effect.sync(() => {
            agentLog("dispatch_abandoned", params, {
              error: errorName(answerError),
            });
          }),
        ),
      );
    }),
  );
}
