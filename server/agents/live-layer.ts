/**
 * Canonical live Effect `Layer` graph wiring agent services over ambient
 * `Command.Environment` (`FileSystem`, `Path`, `ChildProcessSpawner`).
 *
 * `LiveAgentsLayer` provides all page/session/delivery/thread/hook-transport
 * services; `server/live-layer.ts` builds `LiveServingLayer` and `LiveLayer`
 * (including `Reconnect`, `Hooks`, and live `ServerControlLiveLayer`) on top.
 */
import { BunHttpClient } from "@effect/platform-bun";
import { type FileSystem, Layer, type Path, type PlatformError } from "effect";
import type { ChildProcessSpawner } from "effect/process";
import { FileLock } from "../platform/file-lock";
import { Leases } from "../platform/leases";
import type { PosixError } from "../platform/posix";
import { ProcessInfo } from "../platform/process-info";
import { PageServices } from "../serving/service-record";
import { RevisionCache } from "../source/revisions";
import { StateHome } from "../storage/state-home";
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

const HarnessesLayer = Harnesses.layer.pipe(Layer.provideMerge(BaseServicesLayer));

const ClaimsBridgeCompletionsLayer = Layer.mergeAll(
  Claims.layer,
  SandboxBridge.layer,
  Completions.layer,
).pipe(Layer.provideMerge(HarnessesLayer));

const PresenceAndInferenceLayer = Layer.mergeAll(Presence.layer, Inference.layer).pipe(
  Layer.provideMerge(ClaimsBridgeCompletionsLayer),
);

const DeliveryLayer = Delivery.layer.pipe(
  Layer.provideMerge(PresenceAndInferenceLayer),
);

/** Core agent service graph for CLI commands that need no live `ServerControl`. */
export const LiveAgentsLayer: Layer.Layer<
  | StateHome
  | FileLock
  | Leases
  | ProcessInfo
  | RevisionCache
  | Sessions
  | PageServices
  | Harnesses
  | Claims
  | SandboxBridge
  | Completions
  | Presence
  | Inference
  | Delivery
  | Wake
  | Thread
  | ThreadTitles
  | HookTransport,
  PosixError | PlatformError.PlatformError,
  FileSystem.FileSystem | Path.Path | ChildProcessSpawner.ChildProcessSpawner
> = Layer.mergeAll(
  Wake.layer,
  Thread.layer,
  ThreadTitles.layer,
  HookTransport.layer,
).pipe(Layer.provideMerge(DeliveryLayer));
