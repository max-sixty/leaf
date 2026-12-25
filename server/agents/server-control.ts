/**
 * Minimal live page-server control port for operations that revive or replace
 * a running `PageServer`.
 */
import { Context, type Duration, type Effect, type PlatformError } from "effect";
import type { StartLock } from "../platform/file-lock";
import type { RefusedError } from "../platform/refusals";
import type { RecordCorruptError } from "../storage/records";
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
    lock: StartLock,
  ) => Effect.Effect<
    void,
    RefusedError | RecordCorruptError | PlatformError.PlatformError
  >;
}

export class ServerControl extends Context.Service<
  ServerControl,
  ServerControlService
>()("leaf/server/agents/ServerControl") {}
