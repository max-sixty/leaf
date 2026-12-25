/**
 * Shared stub layers and temp-page helpers for server tests that exercise
 * `PageServer`, `Thread`, or page-directory operations without spawning wakes
 * or Playwright handover passes.
 */
import { BunServices } from "@effect/platform-bun";
import { ConfigProvider, Effect, FileSystem, Layer, Path, type Scope } from "effect";
import { LiveAgentsLayer } from "../agents/live-layer";
import { cmdInit } from "../pages/vendoring";
import { cmdStamp } from "../records/stamping";
import { canonicalPath } from "../storage/files";
import { ServingRuntime } from "./runtime";
import { HandoverRunner, WakeNotifier } from "./services";

export const SIMPLE_PAGE =
  '<!doctype html><html lang="en"><head><title>t</title></head><body><main><section id="plan"><h2>Plan</h2><p>Body.</p></section></main></body></html>';

export const NoopWakeLayer = Layer.succeed(WakeNotifier, {
  wakePage: () => Effect.void,
  wakeInterrupted: () => Effect.void,
  wakeRetryAt: () => Effect.succeed(null),
  nameAdmittedThread: () => Effect.void,
  titleUntitledThreads: () => Effect.succeed(false),
});

export const UnreadHandoverLayer = Layer.succeed(HandoverRunner, {
  runRenderPass: () =>
    Effect.succeed({
      outcome: "unread",
      dataVersion: null,
      findings: [],
      visuals: {},
      findingCodes: [],
    }),
});

export const makeAgentsTestLayer = (
  stateHome: string,
  env: Readonly<Record<string, string>> = {},
) =>
  LiveAgentsLayer.pipe(
    Layer.provideMerge(
      ConfigProvider.layer(
        ConfigProvider.fromEnvRecord({ XDG_STATE_HOME: stateHome, ...env }),
      ),
    ),
    Layer.provideMerge(BunServices.layer),
  );

const makeServingTestLayer = (
  stateHome: string,
  env: Readonly<Record<string, string>> = {},
) =>
  Layer.mergeAll(ServingRuntime.layer, NoopWakeLayer, UnreadHandoverLayer).pipe(
    Layer.provideMerge(makeAgentsTestLayer(stateHome, env)),
  );

type AgentsTestEnv = Layer.Success<ReturnType<typeof makeAgentsTestLayer>>;
type ServingTestEnv = Layer.Success<ReturnType<typeof makeServingTestLayer>>;

export const makePageRunner =
  <R = ServingTestEnv, LE = never>(defaults?: {
    readonly html?: string | undefined;
    readonly env?: Readonly<Record<string, string>> | undefined;
    readonly layer?:
      | ((stateHome: string) => Layer.Layer<AgentsTestEnv | R, LE>)
      | undefined;
  }) =>
  <A, E>(
    prefix: string,
    body: (
      pageDir: string,
      dir: string,
    ) => Effect.Effect<A, E, AgentsTestEnv | R | Scope.Scope>,
    options?: {
      readonly html?: string | undefined;
      readonly stamp?: boolean | undefined;
    },
  ) =>
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem;
      const pathService = yield* Path.Path;
      const dir = yield* fs.makeTempDirectoryScoped({ prefix });
      const stateHome = pathService.join(dir, "state");
      const layer =
        defaults?.layer !== undefined
          ? defaults.layer(stateHome)
          : (makeServingTestLayer(stateHome, defaults?.env) as unknown as Layer.Layer<
              AgentsTestEnv | R,
              LE
            >);
      return yield* Effect.gen(function* () {
        const pageDir = pathService.join(dir, "page");
        yield* cmdInit(pageDir, { selected: ["default"] });
        yield* fs.writeFileString(
          pathService.join(pageDir, "index.html"),
          options?.html ?? defaults?.html ?? SIMPLE_PAGE,
        );
        const canonical = yield* canonicalPath(pageDir);
        if (options?.stamp) yield* cmdStamp(canonical, "v1");
        return yield* body(canonical, dir);
      }).pipe(Effect.provide(layer));
    }).pipe(Effect.scoped, Effect.provide(BunServices.layer));
