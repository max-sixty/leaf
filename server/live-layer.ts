/**
 * Fast CLI & hook Effect `Layer` composition root (`LiveLayer`).
 *
 * Keeps `ServingRuntime`, `PageServer`, `pages/hosting`, `pages/exporting`,
 * `pages/page-check`, `pages/picture`, and `server/render/` completely out of
 * the static import graph so hooks, `wait`, `thread`, and state commands boot
 * fast; `ServerControl` loads `pages/hosting` dynamically only when a dead
 * page server actually needs reviving or moving.
 */
import { Effect, type FileSystem, Layer, type Path } from "effect";
import type { ChildProcessSpawner } from "effect/process";
import { Claims } from "./agents/claims";
import { Hooks } from "./agents/hooks";
import { LiveAgentsLayer } from "./agents/live-layer";
import { Reconnect } from "./agents/reconnect";
import { ServerControl } from "./agents/server-control";
import { Leases } from "./platform/leases";
import { PageServices } from "./serving/service-record";
import { StateHome } from "./storage/state-home";

const LazyServerControlLayer: Layer.Layer<
  ServerControl,
  never,
  | FileSystem.FileSystem
  | Path.Path
  | Leases
  | PageServices
  | Claims
  | StateHome
  | ChildProcessSpawner.ChildProcessSpawner
> = Layer.effect(
  ServerControl,
  Effect.gen(function* () {
    const deps = yield* Effect.context<
      | FileSystem.FileSystem
      | Path.Path
      | Leases
      | PageServices
      | Claims
      | StateHome
      | ChildProcessSpawner.ChildProcessSpawner
    >();
    const provide = Effect.provideContext(deps);

    return ServerControl.of({
      revive: (pageDir, harness, options) =>
        Effect.promise(() => import("./pages/hosting")).pipe(
          Effect.flatMap((hosting) =>
            provide(hosting.revivePage(pageDir, harness ?? null, options)),
          ),
        ),
      moveServer: (pageDir, lock) =>
        Effect.promise(() => import("./pages/hosting")).pipe(
          Effect.flatMap((hosting) => provide(hosting.movePageServer(pageDir, lock))),
        ),
    });
  }),
);

const ControlLayer = LazyServerControlLayer.pipe(Layer.provideMerge(LiveAgentsLayer));

/**
 * Fast command & hook layer (no `ServingRuntime`, no `PageServer`, no browser
 * asset hashing or render modules in the static import graph).
 */
export const LiveLayer = Hooks.layer.pipe(
  Layer.provideMerge(Reconnect.layer),
  Layer.provideMerge(ControlLayer),
);
