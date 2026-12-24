/**
 * Production Effect `Layer` composition roots for Leaf CLI commands and live
 * page servers.
 *
 * - `LiveLayer`: fast CLI + hook + `wait` + `server start`/`stop` + `page claim`
 *   graph (`LiveAgentsLayer` + `ServerControlLiveLayer` + `Reconnect` + `Hooks`).
 *   Never constructs `ServingRuntime`, keeping hook startup free of browser-tree
 *   hashing.
 * - `LiveServingLayer`: extends `LiveLayer` with `ServingRuntime`,
 *   `WakeNotifier.liveLayer`, `HandoverRunnerLiveLayer`, `PictureBrowser.liveLayer`,
 *   and `StaticExportBrowser.liveLayer` for commands that host, export, picture,
 *   or render-check pages. `playwright-core` is loaded lazily only when a browser
 *   is actually launched.
 */
import { Layer } from "effect";
import { Hooks } from "./agents/hooks";
import { LiveAgentsLayer } from "./agents/live-layer";
import { Reconnect } from "./agents/reconnect";
import { StaticExportBrowser } from "./pages/exporting";
import { ServerControlLiveLayer } from "./pages/hosting";
import { HandoverRunnerLiveLayer } from "./pages/page-check";
import { PictureBrowser } from "./pages/picture";
import { ServingRuntime } from "./serving/runtime";
import { WakeNotifier } from "./serving/services";

const ControlLayer = ServerControlLiveLayer.pipe(Layer.provideMerge(LiveAgentsLayer));

/**
 * Fast command & hook layer (no `ServingRuntime` / no browser asset hashing).
 */
export const LiveLayer = Hooks.layer.pipe(
  Layer.provideMerge(Reconnect.layer),
  Layer.provideMerge(ControlLayer),
);

const ServingBaseLayer = Layer.mergeAll(
  ServingRuntime.layer,
  WakeNotifier.liveLayer,
).pipe(Layer.provideMerge(LiveLayer));

/**
 * Full serving & browser-backed layer (zero stub layers) for `server run`,
 * `server _serve`, `page export`, `page picture`, `page check`, `page _read`,
 * and `package check --render`.
 */
export const LiveServingLayer = Layer.mergeAll(
  HandoverRunnerLiveLayer,
  PictureBrowser.liveLayer,
  StaticExportBrowser.liveLayer,
).pipe(Layer.provideMerge(ServingBaseLayer));
