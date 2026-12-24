/**
 * Single canonical live Effect `Layer` wiring all Stage 3B-1 + 3B-2 agent
 * services over ambient `Command.Environment` (`FileSystem`, `Path`,
 * `ChildProcessSpawner`).
 *
 * Wave 3 replaces `PageStatePort.logLayer` and `ServerControlPort.noopLayer`
 * here in one place when wiring Stage 3A's live server + Stage 2E-2's full
 * page folds.
 */
import { BunHttpClient } from "@effect/platform-bun";
import { type FileSystem, Layer, type Path, type PlatformError } from "effect";
import type { ChildProcessSpawner } from "effect/process";
import { FileLock } from "../platform/file-lock";
import { Leases } from "../platform/leases";
import type { PosixError } from "../platform/posix";
import { ProcessInfo } from "../platform/process-info";
import { PageServices } from "../serving/service-record";
import { StateHome } from "../storage/state-home";
import { SandboxBridge } from "./bridge";
import { Claims } from "./claims";
import { Completions } from "./completions";
import { Delivery } from "./delivery";
import { Harnesses } from "./harnesses/index";
import { HookTransport } from "./hook-transport";
import { Hooks } from "./hooks";
import { Inference } from "./inference/index";
import { EventWriterPort, PageStatePort, ServerControlPort } from "./ports";
import { Presence } from "./presence";
import { Reconnect } from "./reconnect";
import { Sessions } from "./sessions";
import { Thread } from "./thread";
import { ThreadTitles } from "./thread-titles";
import { Wake } from "./wake";

const InfraLayer = Layer.mergeAll(
  StateHome.layer,
  FileLock.layer,
  ProcessInfo.layer,
  BunHttpClient.layer,
);

const LeasesAndPortsLayer = Layer.mergeAll(
  Leases.layerNoDeps,
  EventWriterPort.fileLayer,
  PageStatePort.logLayer,
  ServerControlPort.noopLayer,
  Sessions.layer,
  PageServices.layer,
).pipe(Layer.provideMerge(InfraLayer));

const HarnessesLayer = Harnesses.layer.pipe(
  Layer.provideMerge(LeasesAndPortsLayer),
);

const ClaimsBridgeCompletionsLayer = Layer.mergeAll(
  Claims.layer,
  SandboxBridge.layer,
  Completions.layer,
).pipe(Layer.provideMerge(HarnessesLayer));

const PresenceAndInferenceLayer = Layer.mergeAll(
  Presence.layer,
  Inference.layer,
).pipe(Layer.provideMerge(ClaimsBridgeCompletionsLayer));

const DeliveryLayer = Delivery.layer.pipe(
  Layer.provideMerge(PresenceAndInferenceLayer),
);

const WakeThreadTitlesReconnectLayer = Layer.mergeAll(
  Wake.layer,
  Thread.layer,
  ThreadTitles.layer,
  Reconnect.layer,
  HookTransport.layer,
).pipe(Layer.provideMerge(DeliveryLayer));

/** Complete Stage 3B-2 agent service graph for CLI commands. */
export const LiveAgentsLayer: Layer.Layer<
  | StateHome
  | FileLock
  | Leases
  | ProcessInfo
  | Sessions
  | PageServices
  | Harnesses
  | Claims
  | SandboxBridge
  | Completions
  | EventWriterPort
  | PageStatePort
  | ServerControlPort
  | Presence
  | Inference
  | Delivery
  | Wake
  | Thread
  | ThreadTitles
  | Reconnect
  | HookTransport
  | Hooks,
  PlatformError.PlatformError | PosixError,
  FileSystem.FileSystem | Path.Path | ChildProcessSpawner.ChildProcessSpawner
> = Hooks.layer.pipe(Layer.provideMerge(WakeThreadTitlesReconnectLayer));
