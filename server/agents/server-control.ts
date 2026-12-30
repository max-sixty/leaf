/**
 * Minimal live page-server control port for operations that revive or replace
 * a running `PageServer`.
 */
import { Context, type Duration, type Effect, type PlatformError } from "effect";
import type { RefusedError } from "../platform/refusals";
import type { HarnessInstance } from "./harnesses/index";

export interface ServerControlService {
  readonly revive: (
    pageDir: string,
    harness?: HarnessInstance | null,
    options?: {
      readonly deadline?: Duration.Input | undefined;
    },
  ) => Effect.Effect<string | undefined, RefusedError>;
  readonly moveServer: (
    pageDir: string,
  ) => Effect.Effect<void, RefusedError | PlatformError.PlatformError>;
}

export class ServerControl extends Context.Service<
  ServerControl,
  ServerControlService
>()("leaf/server/agents/ServerControl") {}
