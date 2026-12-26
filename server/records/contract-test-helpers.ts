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
import { NoopWakeLayer } from "../serving/serving-test-helpers";
import {
  type ComposedRegistry,
  KERNEL_PROTOCOL,
  type RegistryObject,
  composeRegistry,
} from "../source/registry";
import { EVENTS_FILE, canonicalPath } from "../storage/files";
import { withPageTransaction } from "./transaction";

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
          XDG_CONFIG_HOME: `${stateHome}/config`,
          ...env,
        }),
      ),
    ),
  );

export const SIMPLE_PAGE =
  '<!doctype html><html lang="en"><head><title>t</title></head><body><main><section id="plan"><h2>Plan</h2><p>Body.</p></section></main></body></html>';

export const makeServingTestLayer = (
  stateHome: string,
  env: Readonly<Record<string, string | undefined>> = {},
) =>
  Layer.mergeAll(ServingRuntime.layer, NoopWakeLayer).pipe(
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

export const TEST_PAGE_GROUP = '<lf-options id="plan-choice" settled>';
export const TEST_ASKING = '<lf-options id="choice">';
export const TEST_SETTLED = '<lf-options id="choice" settled>';

export const TEST_PAGE =
  '<!doctype html><html lang="en"><head><title>t</title></head><body><main>' +
  '<lf-group id="plan-questions" label="Open questions"><section id="plan">' +
  "<h2>Plan</h2>" +
  '<p>The cutoff lives in <a href="https://example.test/jobs/backfill.py#L88"><code>jobs/backfill.py:88</code></a>.</p>' +
  '<lf-group id="plan-choice-decision" label="Which plan should lead?">' +
  '<h3 id="plan-choice-question">Which plan should lead?</h3>' +
  TEST_PAGE_GROUP +
  '<lf-option id="flag-first" label="Flag first"><strong>Flag first</strong> Ship dark.</lf-option>' +
  '<lf-option id="backfill-first" label="Backfill first"><strong>Backfill first</strong> Verify, then flip.</lf-option>' +
  "</lf-options></lf-group></section></lf-group></main></body></html>\n";

export const makeTestPage = (options?: {
  readonly html?: string;
  readonly packages?: ReadonlyArray<string>;
  readonly prefix?: string;
  readonly pageRegistry?: Readonly<Record<string, unknown>>;
  readonly files?: Readonly<Record<string, string | Uint8Array>>;
}) =>
  Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem;
    const pathService = yield* Path.Path;
    const root = yield* canonicalPath(
      yield* fs.makeTempDirectoryScoped({ prefix: options?.prefix ?? "leaf-test-" }),
    );
    const pageDir = pathService.join(root, "page-dir");
    const stateHome = pathService.join(root, "state");
    const packages = options?.packages ?? ["default"];
    yield* fs.makeDirectory(stateHome, { recursive: true });
    if (packages.some((p) => p.includes("/"))) {
      yield* cmdInit(pageDir, { selected: packages }).pipe(
        Effect.provide(makeTestAgentsLayer(stateHome)),
      );
    } else {
      yield* fs.makeDirectory(pageDir, { recursive: true });
      yield* fs.writeFileString(
        pathService.join(pageDir, "layer.json"),
        JSON.stringify({ format: `leaf-layer/${KERNEL_PROTOCOL}`, packages }),
      );
      yield* fs.writeFileString(pathService.join(pageDir, EVENTS_FILE), "");
    }
    const write = (rel: string, content: string | Uint8Array) =>
      Effect.gen(function* () {
        const full = pathService.join(pageDir, rel);
        yield* fs.makeDirectory(pathService.dirname(full), { recursive: true });
        if (typeof content === "string") yield* fs.writeFileString(full, content);
        else yield* fs.writeFile(full, content);
        return full;
      });
    const writeHtml = (html: string) => write("index.html", html);
    const readText = (rel: string) => fs.readFileString(pathService.join(pageDir, rel));
    yield* writeHtml(options?.html ?? TEST_PAGE);
    if (options?.pageRegistry !== undefined) {
      yield* write("page/registry.json", JSON.stringify(options.pageRegistry));
    }
    for (const [rel, content] of Object.entries(options?.files ?? {})) {
      yield* write(rel, content);
    }
    return { root, pageDir, stateHome, write, writeHtml, readText };
  });

export const appendEvent = (
  pageDir: string,
  event: Readonly<Record<string, unknown>>,
) =>
  withPageTransaction(pageDir, {}, (tx) => tx.appendAdmitted(event)).pipe(
    Effect.map(({ record }) => record),
  );
