/**
 * An arm's own `server/` modules run in this process, for a tool that reads or writes a
 * page as that arm does.
 */
import { BunServices } from "@effect/platform-bun";
import { ConfigProvider, Effect, Layer, type Scope } from "effect";
import { loadArm } from "./arm-records.ts";
import { asUserError, tryAsync } from "./errors.ts";
import { armEnvironment } from "./harnesses/environment.ts";

/** `loadArm`, for an effect. */
export const armModule = <T>(armDir: string, rel: string) =>
  tryAsync(() => loadArm<T>(armDir, rel));

/** Run an arm's `program` on its `services`, built afresh under the state home `state`. */
export const underState = <A, E, R, LE>(
  state: string,
  services: Layer.Layer<R, LE, BunServices.BunServices>,
  program: Effect.Effect<A, E, R | BunServices.BunServices | Scope.Scope>,
) =>
  Effect.suspend(() => {
    const env = armEnvironment({ XDG_STATE_HOME: state });
    return program.pipe(
      Effect.scoped,
      Effect.provide(
        services.pipe(
          Layer.provideMerge(BunServices.layer),
          Layer.provideMerge(ConfigProvider.layer(ConfigProvider.fromEnvRecord(env))),
        ),
        { local: true },
      ),
      Effect.mapError(asUserError),
    );
  });
