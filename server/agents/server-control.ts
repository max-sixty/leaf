/**
 * Minimal live page-server control port for operations that revive or replace
 * a running `PageServer`.
 *
 * `ServerControl.noopLayer` is strictly for unit tests; production entrypoints
 * wire the real server-control layer.
 */
import { Context, type Duration, Effect, Layer } from "effect";
import type { StartLock } from "../platform/file-lock";
import type { RefusedError } from "../platform/refusals";
import type { HarnessInstance } from "./harnesses/index";

export interface ServerControlService {
  readonly revive: (
    pageDir: string,
    harness?: HarnessInstance | null,
    options?: {
      readonly deadline?: Duration.Input | undefined;
      readonly held?: StartLock | undefined;
    },
  ) => Effect.Effect<string | undefined, RefusedError>;
  readonly moveServer: (pageDir: string, held?: StartLock) => Effect.Effect<void>;
}

export class ServerControl extends Context.Service<
  ServerControl,
  ServerControlService
>()("leaf/server/agents/ServerControl") {
  static readonly noopLayer: Layer.Layer<ServerControl> = Layer.succeed(
    ServerControl,
    ServerControl.of({
      revive: () => Effect.undefined,
      moveServer: () => Effect.void,
    }),
  );
}
