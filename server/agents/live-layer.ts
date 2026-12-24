/**
 * Live Effect `Layer` graph wiring agent services and `AdviceQueue` over
 * ambient `Command.Environment` (`FileSystem`, `Path`, `ChildProcessSpawner`).
 *
 * Keeps `ServingRuntime` out of this graph so hooks, `wait`, and page/thread
 * commands never hash browser assets on startup.
 */
import { BunHttpClient } from "@effect/platform-bun";
import { Effect, Layer } from "effect";
import { AdviceQueue, registerAdviceQueue } from "../platform/command-result";
import { FileLock } from "../platform/file-lock";
import { Leases } from "../platform/leases";
import { ProcessInfo } from "../platform/process-info";
import { PageServices } from "../serving/service-record";
import { RevisionCache } from "../source/revisions";
import { StateHome } from "../storage/state-home";
import { tellAgent } from "./agent-queue";
import { SandboxBridge } from "./bridge";
import { Claims } from "./claims";
import { Completions } from "./completions";
import { Delivery } from "./delivery";
import { Harnesses } from "./harnesses/index";
import { HookTransport } from "./hook-transport";
import { Inference } from "./inference/index";
import { Presence } from "./presence";
import { Sessions } from "./sessions";
import { Thread } from "./thread";
import { ThreadTitles } from "./thread-titles";
import { Wake } from "./wake";

const InfraLayer = Layer.mergeAll(
  StateHome.layer,
  FileLock.layer,
  ProcessInfo.layer,
  RevisionCache.layer,
  BunHttpClient.layerOptions({ proxy: false }),
);

const BaseServicesLayer = Layer.mergeAll(
  Leases.layerNoDeps,
  Sessions.layer,
  PageServices.layer,
).pipe(Layer.provideMerge(InfraLayer));

const HarnessLayer = Harnesses.layer.pipe(Layer.provideMerge(BaseServicesLayer));

const ClaimsAndInfraLayer = Layer.mergeAll(
  Claims.layer,
  SandboxBridge.layer,
  Completions.layer,
).pipe(Layer.provideMerge(HarnessLayer));

const PresenceAndInferenceLayer = Layer.mergeAll(Presence.layer, Inference.layer).pipe(
  Layer.provideMerge(ClaimsAndInfraLayer),
);

const DeliveryLayer = Delivery.layer.pipe(
  Layer.provideMerge(PresenceAndInferenceLayer),
);

const AdviceQueueLayer = Layer.effect(
  AdviceQueue,
  Effect.gen(function* () {
    const harnesses = yield* Harnesses;
    const claims = yield* Claims;
    const sessions = yield* Sessions;
    const deliver = (
      command: string,
      record: Readonly<Record<string, unknown>>,
      findings: Parameters<typeof tellAgent>[2],
    ) =>
      tellAgent(command, record, findings).pipe(
        Effect.provideService(Harnesses, harnesses),
        Effect.provideService(Claims, claims),
        Effect.provideService(Sessions, sessions),
        Effect.orElseSucceed(() => false),
      );
    yield* registerAdviceQueue(deliver);
    return deliver;
  }),
);

/**
 * Agent services + `AdviceQueue` (without `ServingRuntime` or `ServerControl`).
 */
export const LiveAgentsLayer = Layer.mergeAll(
  Wake.layer,
  Thread.layer,
  ThreadTitles.layer,
  HookTransport.layer,
  AdviceQueueLayer,
).pipe(Layer.provideMerge(DeliveryLayer));
