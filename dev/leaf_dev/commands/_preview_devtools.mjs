/**
 * Builds the browser-side `@effect/ui-devtools` attach bundle on demand and runs the
 * local `DevToolsServer` (web viewer + Streamable HTTP MCP endpoint) for `leaf-dev
 * preview --devtools`.
 *
 * Exits cleanly on SIGTERM, SIGINT, or when stdin closes (parent preview died), so no
 * background server outlives its preview.
 */
import { DevToolsServer } from "@effect/ui-devtools/node";
import * as NodeRuntime from "@effect/platform-node/NodeRuntime";
import * as Cause from "effect/Cause";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import { fileURLToPath } from "node:url";
import { build } from "../../../build/esbuild.mjs";

const [clientOut, rawPort] = process.argv.slice(2);
if (!clientOut) {
  process.stderr.write("Usage: _preview_devtools.mjs <client-out-path> [port]\n");
  process.exit(2);
}

const port =
  rawPort !== undefined && rawPort !== ""
    ? Number(rawPort)
    : DevToolsServer.defaultPort;
if (!Number.isInteger(port) || port < 1 || port > 65535) {
  process.stderr.write(`Invalid devtools port: ${rawPort}\n`);
  process.exit(2);
}

const repoRoot = fileURLToPath(new URL("../../..", import.meta.url));

const browserHostExports = Object.keys(await import("effect/ui/html/BrowserHost"))
  .filter((name) => name !== "default")
  .sort();

const sharedBrowserHost = {
  name: "leaf-shared-browser-host",
  setup(buildApi) {
    // Share `/vendor/effect-ui.js`'s `BrowserHost` module so `Controllables`,
    // `instanceAt`, `instancesAt`, and `nodesOf` read the same mounted-root registry as
    // Leaf's runtime.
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

await build({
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
  outfile: clientOut,
  logLevel: "silent",
});

const url = DevToolsServer.url({ port });

const waitForStop = Effect.callback((resume) => {
  const stop = () => resume(Effect.void);
  process.stdin.resume();
  process.stdin.once("end", stop);
  process.stdin.once("close", stop);
  process.once("SIGTERM", stop);
  process.once("SIGINT", stop);
  return Effect.sync(() => {
    process.stdin.off("end", stop);
    process.stdin.off("close", stop);
    process.off("SIGTERM", stop);
    process.off("SIGINT", stop);
  });
});

Layer.build(DevToolsServer.layer({ port })).pipe(
  Effect.andThen(
    Effect.sync(() => {
      process.stdout.write(`${JSON.stringify({ url, mcp: `${url}/mcp` })}\n`);
    }),
  ),
  Effect.andThen(waitForStop),
  Effect.scoped,
  Effect.catchCause((cause) =>
    Effect.sync(() => {
      if (!Cause.hasInterruptsOnly(cause)) {
        process.stderr.write(`${Cause.pretty(cause)}\n`);
        process.exitCode = 1;
      }
    }),
  ),
  NodeRuntime.runMain,
);
