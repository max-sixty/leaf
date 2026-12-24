/**
 * Minimal live page-server control port for operations that talk to a running
 * `PageServer` (revive, ensure serving, nudge, reload).
 *
 * Standalone CLI commands and unit tests use `ServerControl.noopLayer`; live
 * serving supplies the real layer.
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
  readonly moveServer: (
    pageDir: string,
    held?: StartLock,
  ) => Effect.Effect<void>;
  readonly ensureServing: (
    pageDir: string,
    options?: {
      readonly harness?: HarnessInstance | null | undefined;
      readonly deadline?: Duration.Input | undefined;
    },
  ) => Effect.Effect<string | undefined, RefusedError>;
  readonly nudge: (pageDir: string) => Effect.Effect<void>;
  readonly reload: (pageDir: string) => Effect.Effect<void>;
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
      ensureServing: () => Effect.undefined,
      nudge: () => Effect.void,
      reload: () => Effect.void,
    }),
  );
}
