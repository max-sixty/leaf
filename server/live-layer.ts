/**
 * ONE unified production Effect `Layer` graph wiring Stage 3A (`PageServer`,
 * `ServingRuntime`, `hosting.ts`) and Stage 3B-2 (`Sessions`, `Claims`,
 * `Harnesses`, `Presence`, `Delivery`, `Wake`, `Thread`, `ThreadTitles`,
 * `Inference`, `Reconnect`, `Hooks`) with ZERO no-op or unwired placeholders.
 */
import { type FileSystem, Layer, type Path, type PlatformError } from "effect";
import type { ChildProcessSpawner } from "effect/process";
import type { Claims } from "./agents/claims";
import type { Completions } from "./agents/completions";
import type { Delivery } from "./agents/delivery";
import type { Harnesses } from "./agents/harnesses/index";
import type { HookTransport } from "./agents/hook-transport";
import { Hooks } from "./agents/hooks";
import type { Inference } from "./agents/inference/index";
import { LiveAgentsLayer } from "./agents/live-layer";
import type { Presence } from "./agents/presence";
import { Reconnect } from "./agents/reconnect";
import type { SandboxBridge } from "./agents/bridge";
import type { ServerControl } from "./agents/server-control";
import type { Sessions } from "./agents/sessions";
import type { Thread } from "./agents/thread";
import type { ThreadTitles } from "./agents/thread-titles";
import type { Wake } from "./agents/wake";
import { ServerControlLiveLayer } from "./pages/hosting";
import type { FileLock } from "./platform/file-lock";
import type { Leases } from "./platform/leases";
import type { PosixError } from "./platform/posix";
import type { ProcessInfo } from "./platform/process-info";
import type { RefusedError } from "./platform/refusals";
import { ServingRuntime } from "./serving/runtime";
import type { PageServices } from "./serving/service-record";
import {
  HandoverRunner,
  LlmProvider,
  PresenceProvider,
  WakeNotifier,
} from "./serving/services";
import type { RevisionCache } from "./source/revisions";
import type { StateHome } from "./storage/state-home";

/**
 * Full live serving + agent layer (used by `leaf server`, `leaf page`,
 * `leaf connection`, and in-process integration tests).
 */
export const LiveServingLayer: Layer.Layer<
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
  | HookTransport
  | ServingRuntime
  | PresenceProvider
  | WakeNotifier
  | HandoverRunner
  | LlmProvider
  | ServerControl,
  PosixError | PlatformError.PlatformError | RefusedError,
  FileSystem.FileSystem | Path.Path | ChildProcessSpawner.ChildProcessSpawner
> = Layer.mergeAll(
  ServingRuntime.layer,
  PresenceProvider.liveLayer,
  WakeNotifier.liveLayer,
  HandoverRunner.liveLayer,
  LlmProvider.liveLayer,
  ServerControlLiveLayer,
).pipe(Layer.provideMerge(LiveAgentsLayer));

/**
 * Complete unified application layer: `LiveServingLayer` + live `Reconnect` +
 * live `Hooks` backed by real `ServerControlLiveLayer`.
 */
export const LiveLayer: Layer.Layer<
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
  | HookTransport
  | ServingRuntime
  | PresenceProvider
  | WakeNotifier
  | HandoverRunner
  | LlmProvider
  | ServerControl
  | Reconnect
  | Hooks,
  PosixError | PlatformError.PlatformError | RefusedError,
  FileSystem.FileSystem | Path.Path | ChildProcessSpawner.ChildProcessSpawner
> = Hooks.layer.pipe(
  Layer.provideMerge(Reconnect.layer),
  Layer.provideMerge(LiveServingLayer),
);
