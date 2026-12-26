/**
 * Full serving & browser-backed Effect `Layer` composition root
 * (`LiveServingLayer`) for commands that host, export, picture, or render-check
 * pages (`server run`, `server _serve`, `page export`, `page picture`,
 * `page check`, `page _read`, `package check --render`).
 *
 * Kept separate from `server/live-layer.ts` so hooks and lightweight CLI
 * commands never import `ServingRuntime`, `PageServer`, or `server/render/`.
 * `playwright-core` remains strictly lazy until a browser is launched.
 */
import { Layer } from "effect";
import { LiveLayer } from "./live-layer";
import { HandoverRunnerLiveLayer } from "./pages/page-check";
import { PictureBrowser } from "./pages/picture";
import { ServingRuntime } from "./serving/runtime";
import { WakeNotifier } from "./serving/services";

export const LiveServingLayer = Layer.mergeAll(
  HandoverRunnerLiveLayer,
  PictureBrowser.liveLayer,
  ServingRuntime.layer,
  WakeNotifier.liveLayer,
).pipe(Layer.provideMerge(LiveLayer));
