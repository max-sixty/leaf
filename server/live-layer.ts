/**
 * Production Effect `Layer` composition roots for Leaf CLI commands and live
 * page servers.
 *
 * - `LiveLayer`: fast CLI + hook + `wait` + `server start`/`stop` + `page claim`
 *   graph (`LiveAgentsLayer` + `ServerControlLiveLayer` + `Reconnect` + `Hooks`).
 *   Never constructs `ServingRuntime`, keeping hook startup free of browser-tree
 *   hashing.
 * - `LiveServingLayer`: extends `LiveLayer` with `ServingRuntime`,
 *   `WakeNotifier.liveLayer`, and `HandoverRunner.unreadLayer` for commands that
 *   actually host or render pages (`server run`, `server _serve`, `page export`).
 */
import { Layer } from "effect";
import { Hooks } from "./agents/hooks";
import { LiveAgentsLayer } from "./agents/live-layer";
import { Reconnect } from "./agents/reconnect";
import { ServerControlLiveLayer } from "./pages/hosting";
import { DraftsHost } from "./serving/drafts";
import { ServingRuntime } from "./serving/runtime";
import { HandoverRunner, WakeNotifier } from "./serving/services";

const ControlLayer = ServerControlLiveLayer.pipe(Layer.provideMerge(LiveAgentsLayer));

/**
 * Fast command & hook layer (no `ServingRuntime` / no browser asset hashing).
 */
export const LiveLayer = Hooks.layer.pipe(
  Layer.provideMerge(Reconnect.layer),
  Layer.provideMerge(ControlLayer),
);

/**
 * Full serving layer adding `ServingRuntime`, live wakes, and the unread
 * handover-pass runner for `server run`, `server _serve`, and `page export`.
 */
export const LiveServingLayer = Layer.mergeAll(
  ServingRuntime.layer,
  DraftsHost.localLayer,
  WakeNotifier.liveLayer,
  HandoverRunner.unreadLayer,
).pipe(Layer.provideMerge(LiveLayer));
