/**
 * A real Claude Code session in a tmux pane loading this working tree as its live
 * plugin (`--plugin-dir`) and holding a served page (`dev/leaf-dev journey session`).
 */
import * as fsSync from "node:fs";
import * as path from "node:path";
import { Console, Effect, FileSystem } from "effect";
import { Command, Flag } from "effect/cli";
import { ChildProcessSpawner } from "effect/process";
import { errorMessage } from "../../../../server/platform/refusals.ts";
import { userError } from "../../lib/cli.ts";
import { REPO_ROOT } from "../../lib/repo.ts";
import { ClaudeCode, claudeCodeEnvironment } from "./claude-code.ts";
import {
  execCommand,
  makeIsolationPaths,
  makeLeafState,
  MODELS,
  prepareReviewPage,
  requireValue,
  stopLeftRunning,
} from "./shared.ts";

const RECORD = path.join(REPO_ROOT, ".tmp", "journey-session.json");

const stopRecorded = Effect.fn("journey.session.stop")(function* () {
  if (!fsSync.existsSync(RECORD)) return;
  const recorded = JSON.parse(fsSync.readFileSync(RECORD, "utf8")) as {
    readonly pane: string;
    readonly root: string;
  };
  yield* execCommand("tmux", ["kill-session", "-t", recorded.pane]).pipe(Effect.ignore);
  yield* stopLeftRunning(recorded.root).pipe(Effect.ignore);
  fsSync.rmSync(recorded.root, { recursive: true, force: true });
  fsSync.rmSync(RECORD, { force: true });
});

export const sessionCommand = Command.make(
  "session",
  {
    stop: Flag.Boolean("stop").pipe(
      Flag.withDefault(false),
      Flag.withDescription("End the running session."),
    ),
  },
  Effect.fn(function* ({ stop }) {
    yield* stopRecorded();
    if (stop) return;
    const fs = yield* FileSystem.FileSystem;
    const spawner = yield* ChildProcessSpawner.ChildProcessSpawner;
    const rawRoot = yield* fs
      .makeTempDirectory({ prefix: "leaf-claude-code-session-" })
      .pipe(Effect.mapError((e) => userError(errorMessage(e), e)));
    const root = fsSync.realpathSync(rawRoot);
    const place = makeIsolationPaths(root, REPO_ROOT, root);
    const env = claudeCodeEnvironment(place);

    yield* Effect.scoped(
      Effect.gen(function* () {
        const leaf = yield* makeLeafState(env);
        yield* prepareReviewPage(REPO_ROOT, place.state, place.page);
        const cc = new ClaudeCode(place, leaf, spawner);
        fsSync.mkdirSync(path.dirname(RECORD), { recursive: true });
        fsSync.writeFileSync(RECORD, JSON.stringify({ pane: cc.pane, root }));
        yield* cc.launch(place, env, MODELS["journey-session"]);
        yield* cc.setup(place.page);
        const state = yield* leaf.readPageState(place.page);
        const server = yield* requireValue(
          state["server"] as Readonly<Record<string, unknown>> | null | undefined,
          "session page has no running server",
        );
        yield* Console.log(
          JSON.stringify(
            {
              pane: cc.pane,
              attach: `tmux attach -t ${cc.pane}`,
              page: place.page,
              url: server["url"],
              state_home: place.state,
              debug_log: cc.debug,
            },
            null,
            2,
          ),
        );
      }),
    );
  }),
).pipe(
  Command.withDescription(
    "Start a Claude Code session in tmux with this working tree as its live plugin, " +
      "holding a served page, and print where it is.",
  ),
);
