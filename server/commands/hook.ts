/**
 * `leaf hook`, `leaf session-end`, and `leaf codex run` CLI commands
 * (`src/leaf/commands/cli.py`, `src/leaf/commands/hooks.py`,
 * `src/leaf/commands/codex_run.py`, `hooks/scripts/background-watch.py`).
 */
import { Effect, Option, Predicate } from "effect";
import { Command, Flag } from "effect/cli";
import { runAdapter } from "../agents/codex-adapter";
import { isEnvironmentHarnessName, parseHarnessArg } from "../agents/harnesses/index";
import type { HookPayload } from "../agents/harnesses/types";
import { Hooks } from "../agents/hooks";
import { LiveAgentsLayer } from "../agents/live-layer";
import { Sessions } from "../agents/sessions";
import { printsItself } from "../platform/cli-presenter";
import { withAnswering } from "../platform/detached";
import { readStdin } from "../platform/fs-ops";
import { ExitStatusError, RefusedError } from "../platform/refusals";

const parseHookPayload = (
  raw: string,
): Effect.Effect<HookPayload, RefusedError> => {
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

/**
 * `leaf hook --harness <name> [--if-claimed] [--watch] [--rewake] [--pages] [--fork]`
 */
export const hookCommand = Command.make(
  "hook",
  {
    harness: Flag.String("harness").pipe(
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
    rewake: Flag.Boolean("rewake").pipe(
      Flag.withDefault(false),
      Flag.withDescription(
        "Claude Code asyncRewake mode: check LEAF_DELIVERS == CLAUDE_PID and emit wake text on stderr with exit 2.",
      ),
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
  ({ fork, harness, ifClaimed, pages, rewake, watch }) =>
    Effect.gen(function* () {
      const modes = Number(watch) + Number(pages) + Number(fork);
      if (modes > 1) {
        return yield* new RefusedError({
          reason: "--watch, --pages and --fork are mutually exclusive",
          exitCode: 2,
        });
      }
      if (rewake && !watch) {
        return yield* new RefusedError({
          reason: "--rewake requires --watch",
          exitCode: 2,
        });
      }
      if (!isEnvironmentHarnessName(harness)) {
        return yield* new RefusedError({
          reason: `unknown harness ${JSON.stringify(harness)}; expected claude-code, codex, pi, or antigravity`,
          exitCode: 2,
        });
      }
      const stdinText = yield* readStdin;
      const payload = yield* parseHookPayload(stdinText);
      const hooks = yield* Hooks;
      yield* hooks.dispatchHook(harness, payload, {
        ifClaimed,
        watch,
        rewake,
        pages,
        fork,
      });
    }).pipe(
      Effect.provide(LiveAgentsLayer),
      Effect.catchTag("PosixError", Effect.die),
    ),
).pipe(
  printsItself,
  Command.withDescription("Answer a native harness hook from its JSON payload on stdin."),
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
          endedAtSeconds: Option.isSome(endedAt) ? endedAt.value + 1 : undefined,
        })
        .pipe(Effect.ignore);
    }).pipe(
      Effect.provide(LiveAgentsLayer),
      Effect.catchTag("PosixError", Effect.die),
    ),
).pipe(
  printsItself,
  Command.withDescription("End the harness instance named by the JSON payload on stdin."),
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
      const exitCode = yield* withAnswering(answerFd, lockFd, (ready) =>
        runAdapter(parsed, codexPath, { onReady: () => ready({}) }),
      );
      if (exitCode !== 0) {
        return yield* new ExitStatusError({ exitCode });
      }
    }).pipe(
      Effect.provide(LiveAgentsLayer),
      Effect.catchTag("PosixError", Effect.die),
    ),
).pipe(
  printsItself,
  Command.withDescription("Run the detached Codex delivery adapter."),
);

export const codexCommand = Command.make("codex").pipe(
  Command.withDescription("Run Leaf's Codex delivery adapter."),
  Command.withSubcommands([codexRunCommand]),
);
