/** `leaf session {set, list, end}` CLI subcommands. */
import { Effect, Schema } from "effect";
import { Argument, Command, Flag } from "effect/cli";
import { LiveAgentsLayer } from "../agents/live-layer";
import { cmdSessionList, cmdSessionSet } from "../agents/session-changes";
import { Sessions } from "../agents/sessions";
import { resultCommand } from "../platform/command-result";
import { RefusedError } from "../platform/refusals";

const SessionBranchSchema = Schema.Struct({
  repository: Schema.String.annotateKey({ description: "repository directory" }),
  branch: Schema.String.annotateKey({ description: "branch name on origin" }),
}).annotate({ identifier: "SessionBranch" });

const SessionChangesEntrySchema = Schema.Struct({
  session: Schema.String.annotateKey({ description: "harness session id" }),
  worktrees: Schema.Array(Schema.String).annotateKey({
    description: "Git worktrees holding this session's work",
  }),
  branches: Schema.Array(SessionBranchSchema).annotateKey({
    description: "origin branches holding work without a local worktree",
  }),
}).annotate({ identifier: "SessionChanges" });

const sessionSetCommand = resultCommand(
  "set",
  {
    worktrees: Flag.Directory("worktree", { mustExist: true }).pipe(
      Flag.withMetavar("PATH"),
      Flag.atLeast(0),
      Flag.withDescription("a worktree holding this session's work; repeat for more"),
    ),
    branches: Flag.String("branch").pipe(
      Flag.withMetavar("NAME"),
      Flag.atLeast(0),
      Flag.withDescription(
        "a branch on `origin` of the repository this runs in, without `origin/`, for work with no worktree here; it shows once fetched here; repeat for more",
      ),
    ),
  },
  SessionChangesEntrySchema,
  ({ branches, worktrees }) =>
    cmdSessionSet(worktrees, branches).pipe(Effect.provide(LiveAgentsLayer)),
).pipe(
  Command.withDescription(
    "Name every worktree and branch that holds this session's work, its subagents' included.\n\n" +
      "The list replaces the one before, so name them all each time; with no option it is emptied. What the user is shown of the session, as in Fleet, is then exactly this list, where before the first `set` it is the worktree the session works in.",
  ),
  Command.withShortDescription("Replace this session's worktrees and branches."),
);

const sessionListCommand = resultCommand(
  "list",
  {},
  Schema.Struct({ sessions: Schema.Array(SessionChangesEntrySchema) }),
  () => cmdSessionList.pipe(Effect.provide(LiveAgentsLayer)),
).pipe(
  Command.withDescription(
    "Print, in `sessions`, the `worktrees` and `branches` of each session that has run `leaf session set`.",
  ),
  Command.withShortDescription("Print the list of each session that set one."),
);

const sessionEndCommand = resultCommand(
  "end",
  {
    sessionId: Argument.String("session").pipe(
      Argument.withDescription("Harness session id to mark ended."),
    ),
  },
  Schema.Struct({
    session: Schema.String.annotateKey({ description: "ended session id" }),
  }),
  ({ sessionId }) =>
    Effect.gen(function* () {
      const sessions = yield* Sessions;
      const existing = yield* sessions.readLifecycle(sessionId);
      if (existing === null) {
        return yield* new RefusedError({
          reason: `Leaf has no record of a session ${sessionId}`,
        });
      }
      yield* sessions.endSession(sessionId);
      return { session: sessionId };
    }).pipe(Effect.provide(LiveAgentsLayer)),
).pipe(
  Command.withDescription(
    "State that SESSION, a harness's session id, has ended, where its harness stopped it in a way Leaf can't see. Stop it there first: this stops nothing itself.\n\n" +
      "Leaf then counts none of its pages as held, and their session servers stop. Resuming the session brings them back.",
  ),
  Command.withShortDescription("End a session its harness has stopped."),
);

export const sessionCommand = Command.make("session").pipe(
  Command.withDescription(
    "Name and read the Git worktrees and branches that hold a session's work, and end a session.",
  ),
  Command.withShortDescription(
    "Name a session's worktrees and branches, or end a session.",
  ),
  Command.withSubcommands([sessionSetCommand, sessionListCommand, sessionEndCommand]),
);
