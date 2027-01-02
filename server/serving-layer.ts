/**
 * Full serving & browser-backed Effect `Layer` composition root
 * (`LiveServingLayer`) for commands that host, export, picture, or render-check
 * pages (`server run`, `server _serve`, `server _session`, `page export`, `page render-drawing`,
 * `page check`, `page _read`, `package check --render`).
 *
 * Kept separate from `server/live-layer.ts` so hooks and lightweight CLI
 * commands never import `ServingRuntime`, `PageServer`, or `server/render/`.
 * `playwright-core` remains strictly lazy until a browser is launched.
 * Tracing stays off by default (`OptInTracerLayer` unwraps to `Layer.empty`
 * unless `LEAF_TRACE_FILE` is set).
 */
import { Layer } from "effect";
import { LiveLayer } from "./live-layer";
import { PictureBrowser } from "./pages/picture";
import { ServingRuntime } from "./serving/runtime";
import { WakeNotifier } from "./serving/services";
import { OptInTracerLayer } from "./serving/tracer";

export const LiveServingLayer = Layer.mergeAll(
  PictureBrowser.liveLayer,
  ServingRuntime.layer,
  WakeNotifier.liveLayer,
).pipe(Layer.provideMerge(LiveLayer), Layer.provideMerge(OptInTracerLayer));
