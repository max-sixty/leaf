/**
 * The boundary between Promptfoo, which calls providers and assertions as promises, and
 * the effects that answer it.
 *
 * `eval run` keeps the host's `CLAUDE_CONFIG_DIR` from Promptfoo, whose own Claude
 * provider would read the user's settings there, and passes it as
 * `HOST_CLAUDE_CONFIG_VARIABLE` instead. Effects run here read it under its own name, so
 * the homes they make for authors and judges hold the host's login.
 */
import { BunServices } from "@effect/platform-bun";
import { ConfigProvider, Effect, Layer } from "effect";
import { FileLock } from "../../../../server/platform/file-lock.ts";
import { RevisionCache } from "../../../../server/source/revisions.ts";
import { HOST_CLAUDE_CONFIG_VARIABLE } from "../../lib/harnesses/environment.ts";

const hostConfig = (): ConfigProvider.ConfigProvider => {
  const ambient = ConfigProvider.fromEnv();
  const directory = Bun.env[HOST_CLAUDE_CONFIG_VARIABLE];
  return directory
    ? ConfigProvider.fromEnvRecord({ CLAUDE_CONFIG_DIR: directory }).pipe(
        ConfigProvider.orElse(ambient),
      )
    : ambient;
};

/** Run `effect` for Promptfoo, until `abortSignal` interrupts it where there is one. */
export const runPromptfooEffect = <A, E>(
  effect: Effect.Effect<A, E, BunServices.BunServices | FileLock | RevisionCache>,
  abortSignal?: AbortSignal,
): Promise<A> =>
  Effect.runPromise(
    effect.pipe(
      Effect.provide(
        Layer.merge(FileLock.layer, RevisionCache.layer).pipe(
          Layer.provideMerge(BunServices.layer),
          Layer.provideMerge(ConfigProvider.layer(hostConfig())),
        ),
      ),
    ),
    abortSignal === undefined ? {} : { signal: abortSignal },
  );
