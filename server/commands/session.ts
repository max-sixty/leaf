/**
 * `leaf session set`, `leaf session list`, and hidden `leaf session-end` CLI
 * commands (`src/leaf/commands/cli.py`, `src/leaf/commands/hooks.py`).
 */
import { Console, Effect, Layer, Option, Schema, Stdio, Stream } from "effect";
import { Command, Flag } from "effect/cli";
import { sessionList, sessionSet } from "../agents/session-changes";
import { endHarnessInstance } from "../agents/sessions";
import { printsItself } from "../platform/cli-presenter";
import { FileLock } from "../platform/file-lock";
import { ProcessInfo } from "../platform/process-info";
import { RefusedError } from "../platform/refusals";
import { jsonlLine } from "../records/events";
import { StateHome } from "../storage/state-home";

const decodeHookPayload = Schema.decodeUnknownEffect(
  Schema.fromJsonString(
    Schema.Struct({
      hook_event_name: Schema.optional(Schema.NullOr(Schema.String)),
      session_id: Schema.optional(Schema.NullOr(Schema.String)),
    }),
  ),
);

/**
 * Read one harness hook's JSON object payload from `Stdio.stdin`
 * (`hooks.read_payload`), refusing invalid or non-object JSON cleanly.
 */
const readHookPayload = Effect.fn("session.readHookPayload")(function* () {
  const stdio = yield* Stdio.Stdio;
  const raw = yield* stdio.stdin.pipe(Stream.decodeText(), Stream.mkString);
  return yield* decodeHookPayload(raw).pipe(
    Effect.mapError(
      (cause) =>
        new RefusedError({
          reason: `hook expects the harness's JSON payload on stdin (${cause.message})`,
        }),
    ),
  );
});

const SessionSetDeps = Layer.mergeAll(
  StateHome.layer,
  FileLock.layer,
  ProcessInfo.layer,
);

const SessionEndDeps = Layer.mergeAll(StateHome.layer, FileLock.layer);

const sessionSetCommand = Command.make(
  "set",
  {
    worktrees: Flag.Directory("worktree", { mustExist: true }).pipe(
      Flag.atLeast(0),
      Flag.withMetavar("PATH"),
      Flag.withDescription("a worktree holding this session's work; repeat for more"),
    ),
    branches: Flag.String("branch").pipe(
      Flag.atLeast(0),
      Flag.withMetavar("NAME"),
      Flag.withDescription(
        "a branch on `origin` of the repository this runs in, without `origin/`, for " +
          "work with no worktree here; it shows once fetched here; repeat for more",
      ),
    ),
  },
  ({ branches, worktrees }) =>
    Effect.gen(function* () {
      const record = yield* sessionSet(worktrees, branches).pipe(
        Effect.provide(SessionSetDeps),
      );
      yield* Console.log(jsonlLine({ ...record }));
    }),
).pipe(
  Command.withShortDescription("Replace this session's worktrees and branches."),
  Command.withDescription(
    "Name every worktree and branch that holds this session's work, its subagents' included.\n\n" +
      "The list is complete each time, and empty with no option. What the user is shown of " +
      "the session, as in Fleet, is then exactly this list, where before the first `set` it " +
      "is the worktree the session works in.",
  ),
);

const sessionListCommand = Command.make("list", {}, () =>
  Effect.gen(function* () {
    const sessions = yield* sessionList().pipe(Effect.provide(StateHome.layer));
    yield* Console.log(jsonlLine({ sessions }));
  }),
).pipe(
  Command.withShortDescription("Print the list of each session that set one."),
  Command.withDescription(
    "Print, in `sessions`, the `worktrees` and `branches` of each session that has run `leaf session set`.",
  ),
);

export const sessionCommand = Command.make("session").pipe(
  Command.withShortDescription("Say which worktrees and branches are this session's."),
  Command.withDescription(
    "Name and read the Git worktrees and branches that hold a session's work.",
  ),
  Command.withSubcommands([sessionSetCommand, sessionListCommand]),
);

export const sessionEndCommand = Command.make(
  "session-end",
  {
    endedAt: Flag.Int("ended-at").pipe(
      Flag.optional,
      Flag.withDescription("POSIX second when the harness ended the session"),
    ),
  },
  ({ endedAt }) =>
    Effect.gen(function* () {
      const payload = yield* readHookPayload();
      if (payload.hook_event_name === "SessionEnd") {
        yield* endHarnessInstance(
          payload.session_id ?? "",
          // The session ended somewhere in that second, so allow for all of it.
          Option.isSome(endedAt) ? endedAt.value + 1 : undefined,
        ).pipe(Effect.provide(SessionEndDeps));
      }
    }),
).pipe(
  Command.withDescription(
    "End the harness instance named by the JSON payload on stdin.",
  ),
  Command.unlisted,
  printsItself,
);
