/**
 * The hosted agent's start from the edge, and the `leaf-agent` records that trace it.
 *
 * The fetch handler hands an accepted event that needs the agent to `dispatchAgentTask`,
 * which reserves the source's capacity and asks the user's container to start the
 * turn, or to write the rate-limit or startup failure answer the user reads in its
 * place. `prewarmContainer` starts a visitor's container while they type their first
 * write. Every record these and the model proxy write goes through `leafAgentLog`,
 * whose fields `worker/README.md`, "Hosted turns", describes.
 */

import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as Result from "effect/Result";
import * as Schema from "effect/Schema";

import {
  AGENT_PATHS,
  AgentAnswerSchema,
  type AgentAnswer,
  type AgentFail,
  type AgentStart,
} from "../server/protocol";
import type { Env } from "./index";
import { askSession } from "./routing";

interface AgentTaskParams {
  containerId: string;
  reference: string;
  route: string;
  eventId: string;
  sourceId: string;
}

const decodeAgentAnswer = Schema.decodeUnknownSync(AgentAnswerSchema);

type AgentAsk =
  | ({ action: "start" } & AgentStart)
  | ({ action: "fail" } & AgentFail)
  | { action: "prewarm" };

// A request to the session object that ended without an answer.
class AgentRequestLostError extends Schema.TaggedError<
  AgentRequestLostError,
  { readonly brand: unique symbol }
>()("AgentRequestLostError", { cause: Schema.Defect() }) {}

// An answer that refuses what was asked, or that the Worker can't read.
class AgentAnswerError extends Schema.TaggedError<
  AgentAnswerError,
  { readonly brand: unique symbol }
>()("AgentAnswerError", {
  message: Schema.String,
  cause: Schema.optionalKey(Schema.Defect()),
}) {}

class RateLimiterError extends Schema.TaggedError<
  RateLimiterError,
  { readonly brand: unique symbol }
>()("RateLimiterError", { cause: Schema.Defect() }) {}

type AgentTaskError = AgentRequestLostError | AgentAnswerError | RateLimiterError;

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
  operation: Effect.Effect<A, AgentTaskError>,
): Effect.Effect<A, AgentTaskError> {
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
    return yield* outcome.failure;
  });
}

/** The container's answer to `ask` about the page at `route`, where it took it. */
function agentAnswer(
  env: Env,
  containerId: string,
  route: string,
  { action, ...body }: AgentAsk,
): Effect.Effect<Response, AgentRequestLostError | AgentAnswerError> {
  const root = route === "/" ? "" : route;
  return Effect.tryPromise({
    try: () =>
      askSession(
        env,
        containerId,
        new Request(`http://container${root}${AGENT_PATHS[action]}`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(body),
        }),
      ),
    catch: (cause) => new AgentRequestLostError({ cause }),
  }).pipe(
    Effect.filterOrFail(
      (response) => response.ok,
      ({ status }) =>
        new AgentAnswerError({ message: `website agent ${action} returned ${status}` }),
    ),
  );
}

// An upload can stop the container under a request, which the edge sees only as a lost
// one, so that request goes once more, to the container that replaces it. One container
// starts one turn for a comment, and a comment gets one failure, however often either is
// asked for (`attach` and `failureAnswer` in `worker/server/agent.ts`). An
// answer that says the start failed is final. The Worker reads only an answer's status,
// to log it.
function askContainer(
  env: Env,
  params: AgentTaskParams,
  ask: Exclude<AgentAsk, { action: "prewarm" }>,
): Effect.Effect<AgentAnswer["status"], AgentRequestLostError | AgentAnswerError> {
  return agentAnswer(env, params.containerId, params.route, ask).pipe(
    Effect.tapErrorTag("AgentRequestLostError", ({ cause }) =>
      Effect.sync(() =>
        agentLog("container_request_lost", params, {
          action: ask.action,
          error: errorName(cause),
        }),
      ),
    ),
    Effect.retry({ times: 1, while: ({ _tag }) => _tag === "AgentRequestLostError" }),
    Effect.flatMap((response) =>
      Effect.tryPromise({
        try: async () => decodeAgentAnswer(await response.json()).status,
        catch: (cause) =>
          new AgentAnswerError({
            message: `website agent ${ask.action} gave an unreadable answer`,
            cause,
          }),
      }),
    ),
  );
}

function runAgentTask(
  env: Env,
  params: AgentTaskParams,
): Effect.Effect<AgentAnswer["status"], AgentTaskError> {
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
        catch: (cause) => new RateLimiterError({ cause }),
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
): Promise<void> {
  await Effect.runPromise(
    Effect.gen(function* () {
      const [elapsed, outcome] = yield* Effect.timed(
        Effect.result(agentAnswer(env, containerId, route, { action: "prewarm" })),
      );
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
