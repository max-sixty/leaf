/**
 * Opt-in Effect UI DevTools bridge for `leaf-dev preview --devtools`.
 *
 * Runs `@effect/ui-devtools/node`'s `DevToolsServer` directly inside the preview's
 * Effect `Scope`, and supplies the `<meta>` tag that turns the page's inspector on
 * before its first draw (`browser/runtime/host/inspector.ts`) and tells it the server.
 */
import { Cause, Effect, Layer, type Scope } from "effect";
import type { CliError } from "effect/cli";
import { runtimeElement } from "../../../../server/serving/delivery.ts";
import { tryAsync, userError } from "../../lib/cli.ts";

export const DEFAULT_DEVTOOLS_PORT = 4774;

export interface DevToolsOverlay {
  readonly url: string;
  readonly mcpUrl: string;
  readonly extraHead: string;
}

/** `<meta name="effect-ui-devtools">` injected ahead of `/leaf.js` on preview documents. */
const devtoolsHeadTag = (url: string): string =>
  runtimeElement("meta", {
    name: "effect-ui-devtools",
    content: JSON.stringify({ url }),
  });

/**
 * Start `@effect/ui-devtools/node`'s local server inside the caller's `Scope` so
 * stopping or interrupting the preview tears it down cleanly.
 */
export const startDevTools = (
  port: number,
): Effect.Effect<DevToolsOverlay, CliError.UserError, Scope.Scope> =>
  Effect.gen(function* () {
    const { DevToolsServer } = yield* tryAsync(
      () => import("@effect/ui-devtools/node"),
    );
    yield* Layer.build(DevToolsServer.layer({ port })).pipe(
      Effect.catchCause((cause) =>
        Cause.hasInterruptsOnly(cause)
          ? Effect.interrupt
          : Effect.fail(
              userError(
                `Effect UI DevTools server failed to start on port ${port}: ${Cause.pretty(cause)}`,
                cause,
              ),
            ),
      ),
    );
    const url = DevToolsServer.url({ port });
    const mcpUrl = `${url}/mcp`;
    return {
      url,
      mcpUrl,
      extraHead: devtoolsHeadTag(url),
    };
  });
