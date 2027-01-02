/** `leaf hook`, `leaf session-end`, and `leaf codex run` CLI commands. */
import { DateTime, Effect, Layer, Option } from "effect";
import { Command, Flag } from "effect/cli";
import { runAdapter } from "../agents/codex-adapter";
import { Harnesses, parseHarnessArg } from "../agents/harnesses/index";
import { HOOK_HARNESS_NAMES, decodeHookPayloadJson } from "../agents/harnesses/types";
import { Hooks } from "../agents/hooks";
import { LiveAgentsLayer } from "../agents/live-layer";
import { Sessions } from "../agents/sessions";
import { LiveLayer } from "../live-layer";
import { printsItself, starterFlag, usageExitCode } from "../platform/cli-presenter";
import { withAnswering } from "../platform/detached";
import { ExitStatusError, RefusedError, asRefusal } from "../platform/refusals";
import { readStdin } from "../platform/util";
import { LoadedCopyLayer } from "../storage/loaded-copy";

/** For the adapter, which may outlive its copy of Leaf. */
const OutlivingLayer = LiveLayer.pipe(Layer.provideMerge(LoadedCopyLayer));

/**
 * What starts a page's server, loaded as the adapter begins, so that it runs one copy of
 * Leaf throughout.
 */
const loadHosting = Effect.promise(() => import("../pages/hosting"));

/**
 * `leaf hook --harness <name> [--if-claimed] [--fork] [--before-leaf]`
 *
 * `bin/leaf` runs `leaf hook … --watch` and `… --pages` in the session's process instead
 * (`../pages/session-process.ts`).
 */
export const hookCommand = Command.make(
  "hook",
  {
    harness: Flag.Literals("harness", HOOK_HARNESS_NAMES).pipe(
      Flag.withDescription("Harness name (claude-code, codex, pi, antigravity)."),
    ),
    ifClaimed: Flag.Boolean("if-claimed").pipe(
      Flag.withDefault(false),
      Flag.withDescription("Return early when the session holds no page claim."),
    ),
    fork: Flag.Boolean("fork").pipe(
      Flag.withDefault(false),
      Flag.withDescription(
        "Handle a hooks-module or extension report for a fork or completion instruction.",
      ),
    ),
    beforeLeaf: Flag.Boolean("before-leaf").pipe(
      Flag.withDefault(false),
      Flag.withDescription(
        "The command about to run is `leaf`, so `bin/leaf` runs this hook even where Leaf has no state home yet.",
      ),
    ),
  },
  ({ fork, harness, ifClaimed }) =>
    Effect.gen(function* () {
      const stdinText = yield* readStdin;
      const payload = yield* decodeHookPayloadJson(stdinText);
      const hooks = yield* Hooks;
      yield* hooks
        .dispatchHook(harness, payload, { ifClaimed, fork })
        .pipe(
          Effect.mapError((err) =>
            err instanceof ExitStatusError ? err : asRefusal(err),
          ),
        );
    }).pipe(Effect.provide(LiveLayer)),
).pipe(
  Command.unlisted,
  printsItself,
  usageExitCode(1),
  Command.withDescription(
    "Answer a native harness hook from its JSON payload on stdin.",
  ),
);

/**
 * `leaf session-end [--ended-at SECONDS]`
 */
export const sessionEndCommand = Command.make(
  "session-end",
  {
    endedAt: Flag.optional(
      Flag.Int("ended-at").pipe(
        Flag.withDescription("POSIX epoch seconds when the harness instance ended."),
      ),
    ),
  },
  ({ endedAt }) =>
    Effect.gen(function* () {
      const stdinText = yield* readStdin;
      const payload = yield* decodeHookPayloadJson(stdinText);
      if (payload.hook_event_name !== "SessionEnd") return;
      const sid = payload.session_id ?? "";
      if (sid.length === 0) return;
      const sessions = yield* Sessions;
      const harnesses = yield* Harnesses;
      const harness = yield* harnesses.fromEnv;
      const owner =
        harness === null
          ? undefined
          : yield* harnesses.owner(harness).pipe(Effect.orElseSucceed(() => undefined));
      yield* sessions
        .endHarnessInstance(sid, {
          owner,
          transcriptPath: payload.transcript_path ?? undefined,
          endedAt: Option.isSome(endedAt)
            ? DateTime.makeUnsafe((endedAt.value + 1) * 1000)
            : undefined,
        })
        .pipe(Effect.mapError(asRefusal));
    }).pipe(Effect.provide(LiveAgentsLayer)),
).pipe(
  Command.unlisted,
  printsItself,
  Command.withDescription(
    "End the harness instance named by the JSON payload on stdin.",
  ),
);

const codexRunCommand = Command.make(
  "run",
  {
    codexPath: Flag.String("codex-path").pipe(
      Flag.withDescription("Absolute path to the `codex` executable."),
    ),
    harness: Flag.String("harness").pipe(
      Flag.withDescription("Serialized JSON harness argument."),
    ),
    starter: starterFlag,
  },
  ({ codexPath, harness, starter }) =>
    Effect.gen(function* () {
      const parsed = parseHarnessArg(harness);
      if (parsed === undefined) {
        return yield* new RefusedError({
          reason: "invalid --harness JSON payload",
          exitCode: 2,
        });
      }
      yield* loadHosting;
      const exitCode = yield* withAnswering(starter, (ready) =>
        runAdapter(parsed, codexPath, { onReady: () => ready({}) }),
      );
      if (exitCode !== 0) {
        return yield* new ExitStatusError({ exitCode });
      }
    }).pipe(Effect.provide(OutlivingLayer)),
).pipe(
  printsItself,
  Command.withDescription("Run the detached Codex delivery adapter."),
);

export const codexCommand = Command.make("codex").pipe(
  Command.unlisted,
  Command.withDescription("Run Leaf's Codex delivery adapter."),
  Command.withSubcommands([codexRunCommand]),
);
