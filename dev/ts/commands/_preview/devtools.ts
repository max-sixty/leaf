/**
 * Opt-in Effect UI DevTools bridge for `leaf-dev preview --devtools`.
 *
 * Bundles the browser attach module in memory sharing `/vendor/effect-ui.js`'s
 * `BrowserHost` registry, runs `@effect/ui-devtools/node`'s `DevToolsServer` directly
 * inside the preview's Effect `Scope`, and supplies the `<meta>` tag and client module
 * resource mounted on `startTemporaryPageServer`.
 */
import path from "node:path";
import { pathToFileURL } from "node:url";
import { Cause, Effect, Layer, type Scope } from "effect";
import { runtimeElement } from "../../../../server/serving/delivery.ts";
import type { ServingResource } from "../../../../server/serving/runtime.ts";
import { PreviewError, toPreviewError } from "./fixtures.ts";

export const DEFAULT_DEVTOOLS_PORT = 4774;
export const DEVTOOLS_CLIENT_PATH = "/__leaf-devtools/client.js";

export interface DevToolsOverlay {
  readonly url: string;
  readonly mcpUrl: string;
  readonly clientBytes: Uint8Array;
  readonly extraHead: string;
  readonly extraResources: ReadonlyMap<string, ServingResource>;
}

/** `<meta name="effect-ui-devtools">` injected ahead of `/leaf.js` on preview documents. */
const devtoolsHeadTag = (url: string): string =>
  runtimeElement("meta", {
    name: "effect-ui-devtools",
    content: JSON.stringify({ url, client: DEVTOOLS_CLIENT_PATH }),
  });

/** Bundle the browser-side `@effect/ui-devtools` attach layer in memory. */
const buildDevToolsClient = (
  repoRoot: string,
): Effect.Effect<Uint8Array, PreviewError> =>
  Effect.tryPromise({
    try: async () => {
      const esbuildUrl = pathToFileURL(path.join(repoRoot, "build/esbuild.mjs")).href;
      const [{ build }, browserHost] = await Promise.all([
        import(esbuildUrl),
        import("effect/ui/html/BrowserHost"),
      ]);
      const browserHostExports = Object.keys(browserHost)
        .filter((name) => name !== "default")
        .sort();
      const sharedBrowserHost = {
        name: "leaf-shared-browser-host",
        setup(buildApi: {
          onResolve: (
            opts: { filter: RegExp },
            cb: () => { path: string; namespace: string },
          ) => void;
          onLoad: (
            opts: { filter: RegExp; namespace: string },
            cb: () => { contents: string; loader: string },
          ) => void;
        }) {
          // Share `/vendor/effect-ui.js`'s `BrowserHost` module so `Controllables`,
          // `instanceAt`, `instancesAt`, and `nodesOf` read the same mounted-root
          // registry as Leaf's runtime.
          buildApi.onResolve({ filter: /^effect\/ui\/html\/BrowserHost$/ }, () => ({
            path: "effect/ui/html/BrowserHost",
            namespace: "leaf-vendor",
          }));
          buildApi.onLoad({ filter: /.*/, namespace: "leaf-vendor" }, () => ({
            contents: [
              'import { BrowserHost } from "/vendor/effect-ui.js";',
              `export const { ${browserHostExports.join(", ")} } = BrowserHost;`,
            ].join("\n"),
            loader: "js",
          }));
        },
      };
      const result = await build({
        stdin: {
          contents: [
            'import { DevTools } from "@effect/ui-devtools";',
            // Leaf's floating panel stands at the bottom-right corner.
            'export const devToolsLayer = DevTools.layer({ position: "BottomLeft" });',
          ].join("\n"),
          resolveDir: repoRoot,
          loader: "js",
        },
        bundle: true,
        format: "esm",
        platform: "browser",
        target: "es2022",
        external: ["/vendor/effect-ui.js"],
        plugins: [sharedBrowserHost],
        write: false,
        logLevel: "silent",
      });
      const out = result.outputFiles?.[0]?.contents;
      if (!out) {
        throw new PreviewError({
          message: "esbuild produced no DevTools client bundle",
        });
      }
      return new Uint8Array(out);
    },
    catch: (cause) => toPreviewError(cause),
  });

/**
 * Bundle the browser client and start `@effect/ui-devtools/node`'s local server inside
 * the caller's `Scope` so stopping or interrupting the preview tears it down cleanly.
 */
export const startDevTools = (
  repoRoot: string,
  port: number,
): Effect.Effect<DevToolsOverlay, PreviewError, Scope.Scope> =>
  Effect.gen(function* () {
    const clientBytes = yield* buildDevToolsClient(repoRoot);
    const { DevToolsServer } = yield* Effect.tryPromise({
      try: () => import("@effect/ui-devtools/node"),
      catch: (cause) => toPreviewError(cause),
    });
    yield* Layer.build(DevToolsServer.layer({ port })).pipe(
      Effect.catchCause((cause) =>
        Cause.hasInterruptsOnly(cause)
          ? Effect.interrupt
          : Effect.fail(
              new PreviewError({
                message: `Effect UI DevTools server failed to start on port ${port}: ${Cause.pretty(cause)}`,
                cause,
              }),
            ),
      ),
    );
    const url = DevToolsServer.url({ port });
    const mcpUrl = `${url}/mcp`;
    return {
      url,
      mcpUrl,
      clientBytes,
      extraHead: devtoolsHeadTag(url),
      extraResources: new Map<string, ServingResource>([
        [
          DEVTOOLS_CLIENT_PATH,
          { data: clientBytes, mime: "application/javascript" },
        ],
      ]),
    };
  });
