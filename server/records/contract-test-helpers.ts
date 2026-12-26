/** Shared fixture builders for server contract tests. */
import { BunServices } from "@effect/platform-bun";
import {
  ConfigProvider,
  Effect,
  FileSystem,
  Layer,
  Path,
  Result,
  type Scope,
} from "effect";
import type { PlatformError } from "effect/PlatformError";
import browserRegistryJson from "../../browser/registry.json";
import defaultPackageRegistryJson from "../../packages/default/registry.json";
import { LiveAgentsLayer } from "../agents/live-layer";
import { cmdInit } from "../pages/vendoring";
import { cmdStamp } from "./stamping";
import { ServingRuntime } from "../serving/runtime";
import { HandoverRunner, WakeNotifier } from "../serving/services";
import {
  type ComposedRegistry,
  type RegistryObject,
  composeRegistry,
} from "../source/registry";
import { canonicalPath } from "../storage/files";

export const SESSIONLESS_ENV: Readonly<Record<string, string | undefined>> = {
  CLAUDE_CODE_SESSION_ID: undefined,
  CLAUDE_PID: undefined,
  CODEX_THREAD_ID: undefined,
  LEAF_SESSION_ID: undefined,
  PI_SESSION_ID: undefined,
  ANTIGRAVITY_CONVERSATION_ID: undefined,
};

const DEFAULT_WIDGETS = [
  "widgets/lf-suggestion.js",
  ...Object.keys(defaultPackageRegistryJson)
    .filter((k) => k.startsWith("lf-"))
    .map((k) => `widgets/${k}.js`),
];

export const composeDefaultRegistryResult = (
  extra: ReadonlyArray<RegistryObject> = [],
  extraWidgets: ReadonlyArray<string> = [],
  source = "test-layer",
) =>
  composeRegistry({
    layerDeclarations: [
      browserRegistryJson as RegistryObject,
      defaultPackageRegistryJson as RegistryObject,
      ...extra,
    ],
    packageNames: ["default"],
    widgetPaths: [...DEFAULT_WIDGETS, ...extraWidgets],
    source,
  });

export const composeDefaultLayer = (
  extra: ReadonlyArray<RegistryObject> = [],
  extraWidgets: ReadonlyArray<string> = [],
): ComposedRegistry => {
  const res = composeDefaultRegistryResult(extra, extraWidgets);
  if (Result.isFailure(res)) {
    throw new Error(res.failure.map((f) => f.text).join("; "));
  }
  return res.success.registry as unknown as ComposedRegistry;
};

/** Markup binding `source` under two incompatible data contracts (`contract-conflict`). */
export const boundTwice = (source: string): string =>
  `<lf-diff id="${source}-diff" source="${source}"></lf-diff>` +
  `<lf-text-document id="${source}-text" source="${source}"></lf-text-document>`;

export const makeTestAgentsLayer = (
  stateHome: string,
  env: Readonly<Record<string, string | undefined>> = {},
) =>
  LiveAgentsLayer.pipe(
    Layer.provideMerge(BunServices.layer),
    Layer.provideMerge(
      ConfigProvider.layer(
        ConfigProvider.fromEnvRecord({
          ...SESSIONLESS_ENV,
          XDG_STATE_HOME: stateHome,
          ...env,
        }),
      ),
    ),
  );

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

export const makeServingTestLayer = (
  stateHome: string,
  env: Readonly<Record<string, string | undefined>> = {},
) =>
  Layer.mergeAll(ServingRuntime.layer, NoopWakeLayer, UnreadHandoverLayer).pipe(
    Layer.provideMerge(makeTestAgentsLayer(stateHome, env)),
  );

type AgentsTestEnv = Layer.Success<ReturnType<typeof makeTestAgentsLayer>>;
type ServingTestEnv = Layer.Success<ReturnType<typeof makeServingTestLayer>>;

export const makePageRunner =
  <R = ServingTestEnv, LE = never>(defaults?: {
    readonly html?: string | undefined;
    readonly env?: Readonly<Record<string, string | undefined>> | undefined;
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

export interface InitializedPageContext {
  readonly dir: string;
  readonly pageDir: string;
  readonly fs: FileSystem.FileSystem;
  readonly path: Path.Path;
  readonly writeHtml: (html: string) => Effect.Effect<void, PlatformError>;
  readonly writePageRegistry: (
    reg: RegistryObject,
  ) => Effect.Effect<void, PlatformError>;
}

export const withInitializedPage = <A, E, R = never, LE = never>(
  options: {
    readonly prefix: string;
    readonly html: string;
    readonly packages?: ReadonlyArray<string>;
    readonly layer?: (
      stateHome: string,
    ) => Layer.Layer<
      R | Layer.Success<ReturnType<typeof makeTestAgentsLayer>>,
      LE,
      never
    >;
  },
  use: (
    ctx: InitializedPageContext,
  ) => Effect.Effect<
    A,
    E,
    R | Layer.Success<ReturnType<typeof makeTestAgentsLayer>> | Scope.Scope
  >,
): Promise<A> =>
  Effect.runPromise(
    Effect.scoped(
      Effect.gen(function* () {
        const fs = yield* FileSystem.FileSystem;
        const path = yield* Path.Path;
        const dir = yield* canonicalPath(
          yield* fs.makeTempDirectoryScoped({ prefix: options.prefix }),
        );
        const pageDir = path.join(dir, "page");
        const stateHome = path.join(dir, "state");
        const providedLayer = options.layer
          ? options.layer(stateHome)
          : (makeTestAgentsLayer(stateHome) as Layer.Layer<
              R | Layer.Success<ReturnType<typeof makeTestAgentsLayer>>,
              LE,
              never
            >);
        return yield* Effect.gen(function* () {
          yield* cmdInit(pageDir, { selected: options.packages ?? [] });
          const canonPage = yield* canonicalPath(pageDir);
          const writeHtml = (html: string) =>
            fs.writeFileString(path.join(canonPage, "index.html"), html);
          const writePageRegistry = (reg: RegistryObject) =>
            fs
              .makeDirectory(path.join(canonPage, "page"), { recursive: true })
              .pipe(
                Effect.andThen(
                  fs.writeFileString(
                    path.join(canonPage, "page", "registry.json"),
                    JSON.stringify(reg),
                  ),
                ),
              );
          yield* writeHtml(options.html);
          return yield* use({
            dir,
            pageDir: canonPage,
            fs,
            path,
            writeHtml,
            writePageRegistry,
          });
        }).pipe(Effect.provide(providedLayer));
      }),
    ).pipe(Effect.provide(BunServices.layer)),
  );
