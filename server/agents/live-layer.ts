/**
 * Live Effect `Layer` graph wiring agent services and command advice queueing
 * over ambient `Command.Environment` (`FileSystem`, `Path`, `ChildProcessSpawner`).
 *
 * Keeps `ServingRuntime` out of this graph so hooks, `wait`, and page/thread
 * commands never hash browser assets on startup.
 */
import { BunHttpClient } from "@effect/platform-bun";
import { Effect, Layer } from "effect";
import { registerAdviceQueue } from "../platform/command-result";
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

const AdviceQueueLayer = Layer.effectDiscard(
  Effect.gen(function* () {
    const harnesses = yield* Harnesses;
    const claims = yield* Claims;
    const sessions = yield* Sessions;
    yield* registerAdviceQueue((command, record, findings) =>
      tellAgent(command, record, findings).pipe(
        Effect.provideService(Harnesses, harnesses),
        Effect.provideService(Claims, claims),
        Effect.provideService(Sessions, sessions),
        Effect.orElseSucceed(() => false),
      ),
    );
  }),
);

const ProxyInfraLayer = Layer.mergeAll(
  StateHome.layer,
  FileLock.layer,
  ProcessInfo.layer,
  BunHttpClient.layer,
);

const ProxyBaseServicesLayer = Layer.mergeAll(
  Leases.layerNoDeps,
  Sessions.layer,
  PageServices.layer,
).pipe(Layer.provideMerge(ProxyInfraLayer));

const ProxyHarnessLayer = Harnesses.layer.pipe(
  Layer.provideMerge(ProxyBaseServicesLayer),
);

/**
 * Minimal proxy-aware layer for `_bridge-run` inside Claude Code's sandbox.
 * Uses default `BunHttpClient.layer` (proxy enabled) so `HTTP_PROXY` reaches
 * the host bridge once `bin/leaf` unsets `NO_PROXY`/`no_proxy`.
 */
export const LiveBridgeClientLayer = SandboxBridge.layer.pipe(
  Layer.provideMerge(ProxyHarnessLayer),
);

/**
 * Agent services + command advice queueing (without `ServingRuntime` or `ServerControl`).
 */
export const LiveAgentsLayer = Layer.mergeAll(
  Wake.layer,
  Thread.layer,
  ThreadTitles.layer,
  HookTransport.layer,
  AdviceQueueLayer,
).pipe(Layer.provideMerge(DeliveryLayer));
