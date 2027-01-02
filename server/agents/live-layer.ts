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
import { ConnectionHttpClient } from "../serving/connections";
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
import { SessionContextLayer } from "./session-context";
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
  ConnectionHttpClient.layer,
);

const BaseServicesLayer = Layer.mergeAll(
  Leases.layerNoDeps,
  Sessions.layer,
  PageServices.layer,
).pipe(Layer.provideMerge(InfraLayer));

export const HarnessLayer = Harnesses.layer.pipe(Layer.provideMerge(BaseServicesLayer));

const ProxyBridgeLayer = SandboxBridge.layer.pipe(Layer.provide(BunHttpClient.layer));

const ClaimsAndInfraLayer = Layer.mergeAll(
  Claims.layer,
  ProxyBridgeLayer,
  Completions.layer,
).pipe(Layer.provideMerge(HarnessLayer));

const PresenceAndInferenceLayer = Layer.mergeAll(
  Presence.layer,
  Inference.layer,
  SessionContextLayer,
).pipe(Layer.provideMerge(ClaimsAndInfraLayer));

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

/**
 * What the sandbox bridge needs on either side: `_bridge-serve` outside Claude Code's
 * sandbox, and `_bridge-run` inside it. Provides default `BunHttpClient.layer` (proxy
 * enabled) specifically to `SandboxBridge` on top of the shared infra layer so
 * `HTTP_PROXY` reaches the host bridge once `bin/leaf` unsets `NO_PROXY`/`no_proxy`.
 */
export const LiveBridgeLayer = ProxyBridgeLayer.pipe(Layer.provideMerge(InfraLayer));

/**
 * Agent services + command advice queueing (without `ServingRuntime` or `ServerControl`).
 */
export const LiveAgentsLayer = Layer.mergeAll(
  Wake.layer.pipe(Layer.provide(Thread.layer)),
  Thread.layer,
  ThreadTitles.layer,
  HookTransport.layer,
  AdviceQueueLayer,
).pipe(Layer.provideMerge(DeliveryLayer));
