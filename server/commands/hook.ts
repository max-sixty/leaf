/** `leaf hook`, `leaf session-end`, and `leaf codex run` CLI commands. */
import { DateTime, Effect, Layer, Option, Predicate } from "effect";
import { Command, Flag } from "effect/cli";
import { runAdapter } from "../agents/codex-adapter";
import { parseHarnessArg, updatesInPlace } from "../agents/harnesses/index";
import type { HookPayload } from "../agents/harnesses/types";
import { Hooks } from "../agents/hooks";
import { LiveAgentsLayer } from "../agents/live-layer";
import { Sessions } from "../agents/sessions";
import { LiveLayer } from "../live-layer";
import {
  multiValueFlags,
  printsItself,
  usageExitCode,
} from "../platform/cli-presenter";
import { withAnswering } from "../platform/detached";
import { ExitStatusError, RefusedError, asRefusal } from "../platform/refusals";
import { readStdin } from "../platform/util";
import { LoadedCopyLayer } from "../storage/loaded-copy";

const ENVIRONMENT_HARNESS_NAMES = [
  "claude-code",
  "codex",
  "pi",
  "antigravity",
] as const;

const parseHookPayload = (raw: string): Effect.Effect<HookPayload, RefusedError> => {
  try {
    const parsed: unknown = JSON.parse(raw);
    if (!Predicate.isObject(parsed) || Array.isArray(parsed)) {
      return Effect.fail(
        new RefusedError({
          reason: "hook expects a JSON object payload on stdin",
        }),
      );
    }
    return Effect.succeed(parsed as HookPayload);
  } catch (error) {
    const detail = error instanceof Error ? error.message : String(error);
    return Effect.fail(
      new RefusedError({
        reason: `hook expects the harness's JSON payload on stdin (${detail})`,
      }),
    );
  }
};

/** For a process that may outlive its copy of Leaf. */
const OutlivingLayer = LiveLayer.pipe(Layer.provideMerge(LoadedCopyLayer));

/**
 * What starts a page's server, loaded as a process that may outlive its copy of Leaf
 * begins, so that it runs one copy throughout.
 */
const loadHosting = Effect.promise(() => import("../pages/hosting"));

/**
 * `leaf hook --harness <name> [--if-claimed] [--watch] [--pages] [--fork]`
 */
export const hookCommand = Command.make(
  "hook",
  {
    harness: Flag.Literals("harness", ENVIRONMENT_HARNESS_NAMES).pipe(
      Flag.withDescription("Harness name (claude-code, codex, pi, antigravity)."),
    ),
    ifClaimed: Flag.Boolean("if-claimed").pipe(
      Flag.withDefault(false),
      Flag.withDescription("Return early when the session holds no page claim."),
    ),
    watch: Flag.Boolean("watch").pipe(
      Flag.withDefault(false),
      Flag.withDescription("Watch claimed pages between turns until input arrives."),
    ),
    pages: Flag.Boolean("pages").pipe(
      Flag.withDefault(false),
      Flag.withDescription(
        "Stream live held page listings and fork/completion instructions as JSON lines.",
      ),
    ),
    fork: Flag.Boolean("fork").pipe(
      Flag.withDefault(false),
      Flag.withDescription(
        "Handle a hooks-module or extension report for a fork or completion instruction.",
      ),
    ),
  },
  ({ fork, harness, ifClaimed, pages, watch }) =>
    Effect.gen(function* () {
      const modes = Number(watch) + Number(pages) + Number(fork);
      if (modes > 1) {
        return yield* new RefusedError({
          reason: "--watch, --pages and --fork are mutually exclusive",
          exitCode: 1,
        });
      }
      const stdinText = yield* readStdin;
      const payload = yield* parseHookPayload(stdinText);
      const hooks = yield* Hooks;
      if (watch) yield* loadHosting;
      yield* hooks
        .dispatchHook(harness, payload, { ifClaimed, watch, pages, fork })
        .pipe(
          Effect.mapError((err) =>
            err instanceof ExitStatusError ? err : asRefusal(err),
          ),
        );
    }).pipe(
      Effect.provide(
        (watch || pages) && updatesInPlace(harness) ? OutlivingLayer : LiveLayer,
      ),
    ),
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
      const payload = yield* parseHookPayload(stdinText);
      if (payload["hook_event_name"] !== "SessionEnd") return;
      const sid =
        typeof payload["session_id"] === "string" ? payload["session_id"] : "";
      if (sid.length === 0) return;
      const sessions = yield* Sessions;
      yield* sessions
        .endHarnessInstance(sid, {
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
    starter: Flag.String("starter").pipe(
      Flag.atLeast(2),
      Flag.withDescription("Detached starter file descriptors: ANSWER_FD LOCK_FD."),
    ),
  },
  ({ codexPath, harness, starter }) =>
    Effect.gen(function* () {
      const answerFd = Number(starter[0]);
      const lockFd = Number(starter[1]);
      if (!Number.isInteger(answerFd) || !Number.isInteger(lockFd)) {
        return yield* new RefusedError({
          reason: "--starter expects two integer file descriptors",
          exitCode: 2,
        });
      }
      const parsed = parseHarnessArg(harness);
      if (parsed === undefined) {
        return yield* new RefusedError({
          reason: "invalid --harness JSON payload",
          exitCode: 2,
        });
      }
      yield* loadHosting;
      const exitCode = yield* withAnswering(answerFd, lockFd, (ready) =>
        runAdapter(parsed, codexPath, { onReady: () => ready({}) }),
      );
      if (exitCode !== 0) {
        return yield* new ExitStatusError({ exitCode });
      }
    }).pipe(Effect.provide(OutlivingLayer)),
).pipe(
  printsItself,
  multiValueFlags({ "--starter": 2 }),
  Command.withDescription("Run the detached Codex delivery adapter."),
);

export const codexCommand = Command.make("codex").pipe(
  Command.unlisted,
  Command.withDescription("Run Leaf's Codex delivery adapter."),
  Command.withSubcommands([codexRunCommand]),
);
