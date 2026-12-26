/** Shared test fixtures for pure record/serving tests under `server/`. */
import { BunServices } from "@effect/platform-bun";
import { Effect, Path } from "effect";
import type { PagePresence } from "../agents/presence";
import {
  LAYER_FILE,
  composePageFromSnapshots,
  readLayerPackages,
} from "../source/layer";
import type { ComposedRegistry } from "../source/registry";
import { pluginRoot } from "../storage/files";

export const UNCLAIMED: PagePresence = {
  handover: {},
  listening: false,
  unanswered_wake: null,
  cursor: 0,
  user_unacknowledged: 0,
  agent: "Agent",
  session_alive: null,
  live_turn: null,
  claim_session: null,
  session_name: null,
  turn: null,
  turn_closed: null,
  turn_opened: null,
  session_began: null,
  claimed_at: null,
  turn_takes_input: false,
  input_wakes: false,
  session_cwd: null,
};

export const loadComposedRegistry = (
  packageNames: ReadonlyArray<string>,
): Promise<ComposedRegistry> =>
  Effect.runPromise(
    Effect.gen(function* () {
      const pathService = yield* Path.Path;
      const root = yield* pluginRoot();
      const packages = yield* readLayerPackages({ packages: packageNames }, root);
      const { registry } = yield* composePageFromSnapshots({
        packages,
        packageNames,
        pageRegistryPath: "page/registry.json",
        pageWidgets: [],
        layerPath: pathService.join(root, LAYER_FILE),
      });
      return registry;
    }).pipe(Effect.provide(BunServices.layer)),
  );
