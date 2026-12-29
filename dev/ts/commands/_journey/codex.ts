/**
 * The `codex` journey: a real Codex task reaching Leaf through its hooks and the
 * queue, and the steps a user takes at its terminal (`dev/leaf-dev journey run codex [--sandbox]`).
 *
 * Installs the working tree's plugin payload into a throwaway Codex home
 * (`codexHome`), trusts the plugin's hooks there, and starts a private App Server
 * (`privateAppServer` with `extendEnv: false`) to which `codex queue` is routed.
 *
 * Steps and promises checked:
 * - `setup`: serves the page with the task's adapter listening (`--sandbox` runs
 *   in `workspace-write`, verifying `leaf` ran through the plugin's MCP server);
 * - `release`: answers the release ask from idle (or while working with
 *   `--case working`), updates the page, and titles the thread;
 * - `rich-choice` & `rich-question`: relocates each thread to `triage-why`,
 *   sends clickable choices or a user-facing question, and titles each thread;
 * - `answered-twice`: user answers in words, then picks after the task took the
 *   words in; thread receives one answer on the pick alone;
 * - `mid-turn`: comment during a running shell command enters that turn and is
 *   answered before the turn's `final_answer` message;
 * - `resume`: empty-input `resume_interrupted_task` picks up a comment sent
 *   during the resumed turn without starting another turn;
 * - `unload`: unsubscribing closes the thread instance, and resuming picks up a
 *   comment at its checkpoint inside the resumed turn;
 * - `restart`: killing the adapter drops its lease; re-serving restarts it and
 *   answers a follow-up comment;
 * - `edited`: editing an unanswered comment and compacting delivers the revised
 *   name alone.
 */
import * as fsSync from "node:fs";
import * as path from "node:path";
import { Effect } from "effect";
import type * as Playwright from "playwright";
import {
  connectAppServer,
  privateAppServer,
} from "../../../../server/agents/app-server.ts";
import { turnIdOf } from "../../../../server/agents/sessions.ts";
import { loggedFragment } from "../../../../server/records/threads.ts";
import { asUserError, checkFlag, requireValue } from "../../lib/errors.ts";
import { asRecord, hearWith, type JsonRecord } from "../../lib/harnesses/child.ts";
import {
  type CodexTask,
  makeCodexTask,
  queueToServer,
  trustPluginHooks,
} from "../../lib/harnesses/codex.ts";
import {
  listProcesses,
  ProcessInfo,
} from "../../../../server/platform/process-info.ts";
import {
  codexHome,
  installCodexPlugin,
  sendSignal,
} from "../../lib/harnesses/sandbox.ts";
import { makePageClient } from "../../lib/page-client.ts";
import type { PhaseRecord } from "../../lib/reply-phases.ts";
import {
  type AnsweringTarget,
  cleanEnv,
  type Isolation,
  type JourneyEffect,
  makeTerminal,
  SLEEP,
  titleOf,
  type User,
  withIsolated,
} from "./shared.ts";
import { withUserAt } from "./website.ts";

const RESTART_TURN = "Reply with the single word OK.";
const RESUME_TURN =
  `Run \`python3 -c 'import time; ${SLEEP}'\` in the shell, then in a separate tool ` +
  "call run `printf 'verified\\n'`, then say done. If interrupted and resumed, " +
  "skip the remaining shell command and report the interruption.";
const UNLOAD_READY = ".leaf-unload-ready";
const UNLOAD_TURN =
  `Run \`while [ ! -e ${UNLOAD_READY} ]; do sleep 0.1; done; printf 'verified\\n'\` ` +
  "in the shell in the foreground, with yield_time_ms 30000. " +
  "Then reply with the single word done.";

/** The detached Leaf Codex adapters running against this journey's `codex` wrapper. */
const adapters = (codexExe: string) =>
  listProcesses.pipe(
    Effect.map((processes) =>
      processes.filter(
        ({ argv }) => argv.includes(codexExe) && argv.includes("--codex-path"),
      ),
    ),
    Effect.provide(ProcessInfo.layer),
  );
const killAdapters = (codexExe: string) =>
  adapters(codexExe).pipe(
    Effect.map((running) => {
      for (const { pid } of running) sendSignal(pid, "SIGKILL");
    }),
  );

type Codex = ReturnType<typeof makeCodex>;

const makeCodex = (task: CodexTask, { leaf }: Isolation) => {
  let served: string | null = null;
  const session = task.thread;

  const pressEscape = Effect.gen(function* () {
    const turn = task.started.at(-1)!;
    yield* task.request("turn/interrupt", { threadId: session, turnId: turn });
    yield* terminal.until(
      Effect.sync(() => !task.running.has(turn)),
      "the interrupted turn did not end",
    );
    task.commands.clear();
  }) as JourneyEffect<void>;

  const terminal = makeTerminal({
    session,
    leaf,
    records: Effect.succeed(task.trace as unknown as ReadonlyArray<PhaseRecord>),
    running: task.commands.running,
    failure: task.commands.failure,
    hear: hearWith(task.receive),
    idle: Effect.sync(() => task.running.size === 0),
    say: (text) => task.say(text).pipe(Effect.asVoid),
    pressEscape,
    compact: Effect.gen(function* () {
      yield* pressEscape;
      const before = task.trace.length;
      yield* task.request("thread/compact/start", { threadId: session });
      return {
        read: Effect.gen(function* () {
          const records = task.trace.slice(before);
          const at = records.findIndex(({ type }) => type === "compacted");
          yield* checkFlag(at !== -1, "the task did not compact");
          return records.slice(at);
        }),
      };
    }),
    listening: leaf.adapterIsLive(session),
    afterBetween: Effect.fnUntraced(function* (name) {
      const turn = turnIdOf((yield* leaf.claimed).session);
      const lastTurn = task.started.at(-1);
      yield* checkFlag(
        turn === lastTurn,
        `${name}: the claim names turn ${String(turn)}, not the task's last turn ${String(lastTurn)}`,
      );
      const { url } = yield* requireValue(
        yield* leaf.server,
        `${name}: the page has no server`,
      );
      served ??= url;
      yield* checkFlag(url === served, `${name}: the page's keyed URL changed`);
      yield* makePageClient(url).state;
      return [];
    }),
  });

  return { ...terminal, task };
};

const runSteps = Effect.fn("journey.codex.steps")(function* (
  codex: Codex,
  user: User,
  place: Isolation,
  executable: string,
  settings: JsonRecord,
) {
  const { task, leaf } = codex;

  /** `name`'s comment entered `turn`, the only turn to start since `before`. */
  const enteredOnly = Effect.fnUntraced(function* (
    name: string,
    turn: string,
    before: number,
  ) {
    yield* checkFlag(
      (yield* leaf.pickedUpTurns(user.ids[name]!)).includes(turn),
      `${name}: the comment did not enter the resumed turn ${turn}`,
    );
    yield* checkFlag(
      task.started.slice(before).join() === turn,
      `${name}: the comment started a turn of its own`,
    );
  });

  yield* codex.release(user);
  yield* codex.passed(user, "release", ["release"]);

  for (const rich of ["rich-choice", "rich-question"] as const) {
    const posted = yield* user.comment(rich);
    yield* codex.settle(user.answered(rich), `\`${rich}\` was not answered`);
    const reply = (yield* leaf.answersFor(posted))[0]!;
    yield* checkFlag(Boolean(reply.text), "the rich reply has no prose");
    yield* checkFlag(
      reply.anchor?.element === "triage-why",
      "rich reply did not relocate to the rationale",
    );
    if (rich === "rich-choice") {
      yield* checkFlag(
        loggedFragment(reply) !== null,
        "the real author did not send a clickable choice in its reply",
      );
    } else {
      yield* checkFlag(
        (yield* leaf.pageState).questions.some(
          (q) => q.thread === posted && q.next_actor === "user",
        ),
        "the question is not on the user in its thread",
      );
    }
    yield* checkFlag(
      titleOf(yield* leaf.events, posted) !== null,
      "the rich thread was not titled",
    );
    yield* codex.passed(user, rich);
  }

  yield* codex.passed(user, "answered-twice", [], yield* codex.answeredTwice(user));

  task.onFinal = Effect.gen(function* () {
    const comment = user.ids["mid-turn"];
    yield* checkFlag(
      comment !== undefined && (yield* leaf.answersFor(comment)).length > 0,
      "mid-turn: the agent sent its final response before answering the comment",
    );
  });
  yield* codex.midTurn(user);
  task.onFinal = Effect.void;
  yield* checkFlag(
    task.finalAnswers.has(task.started.at(-1)!),
    "mid-turn: the user's turn emitted no final response to check",
  );
  yield* codex.passed(user, "mid-turn", ["mid-turn"]);

  yield* task.say(RESUME_TURN);
  yield* codex.awaitCommand(SLEEP, "the turn to interrupt did not start its command");
  yield* codex.pressEscape!;
  const { send: sendResume } = yield* user.write("resume");
  const beforeResume = task.started.length;
  const resumed = yield* task.startTurn({
    input: [],
    turnTrigger: "resume_interrupted_task",
  });
  yield* codex.until(
    Effect.sync(() => task.started.includes(resumed)),
    "the empty-input resume did not start",
  );
  yield* checkFlag(task.running.has(resumed), "the empty-input resume already ended");
  yield* sendResume;
  yield* codex.settle(
    user.answered("resume"),
    "the comment sent during resume was not answered",
  );
  yield* enteredOnly("resume", resumed, beforeResume);
  yield* codex.passed(user, "resume", ["resume"]);

  const beforeUnload = task.trace.length;
  yield* task.request("thread/unsubscribe", { threadId: codex.session });
  yield* codex.until(
    Effect.sync(() =>
      task.trace.slice(beforeUnload).some(({ type }) => type === "thread_closed"),
    ),
    "the task left by its last client did not close",
  );
  yield* checkFlag(
    !(yield* leaf.hooksRan(codex.session)),
    "the task left by its last client did not end its instance",
  );
  yield* task.request("thread/resume", { threadId: codex.session, ...settings });
  const beforeEarly = task.started.length;
  const early = yield* task.say(UNLOAD_TURN);
  yield* codex.awaitCommand(
    UNLOAD_READY,
    "the resumed turn did not reach its checkpoint",
  );
  yield* codex.until(
    leaf.claimed.pipe(Effect.map(({ session }) => turnIdOf(session) === early)),
    `the claim never named the user's turn ${early}`,
  );
  yield* user.comment("unload");
  fsSync.writeFileSync(path.join(place.work, UNLOAD_READY), "");
  yield* codex.settle(
    user.answered("unload"),
    "the comment sent at the resumed turn's checkpoint was not answered",
  );
  yield* enteredOnly("unload", early, beforeEarly);
  yield* codex.passed(user, "unload", ["unload"]);

  yield* killAdapters(executable);
  yield* codex.settle(
    codex.listening.pipe(Effect.map((listens) => !listens)),
    "the killed adapter still holds its lease",
  );
  yield* task.say(
    `Serve the existing ./page again with \`leaf server start ./page\`, then ${RESTART_TURN}`,
  );
  yield* codex.settle(codex.listening, "the agent did not start the adapter again");
  yield* codex.between("restart");
  yield* user.comment("restart");
  yield* codex.settle(user.answered("restart"), "`restart` was not answered");
  yield* codex.passed(user, "restart", ["restart"]);

  yield* codex.passed(user, "edited", [], yield* codex.edited(user));
});

export const answeringCodex = Effect.fn("journey.codex.answering")(function* (
  browser: Playwright.Browser | null,
  sandbox: boolean,
) {
  const codexPath = yield* requireValue(
    Bun.which("codex"),
    "cannot find the `codex` executable on PATH",
  );
  let executable = "";
  const place = yield* withIsolated("codex", (paths) =>
    Effect.gen(function* () {
      let config = "allow_login_shell = false\nthread_unload_delay_secs = 0\n";
      if (sandbox) {
        const pagesDir = path.join(paths.state, "leaf", "pages");
        config +=
          "[sandbox_workspace_write]\n" +
          "exclude_tmpdir_env_var = true\n" +
          `writable_roots = [${JSON.stringify(pagesDir)}]\n` +
          '[plugins."leaf@leaf".mcp_servers.leaf]\n' +
          'default_tools_approval_mode = "approve"\n';
      }
      const home = yield* codexHome(path.join(paths.root, "codex-home"), config);
      executable = queueToServer(paths.root, codexPath);
      return cleanEnv(
        {
          XDG_STATE_HOME: paths.state,
          CODEX_HOME: home,
          LEAF_PREVIEWS_ROOT: paths.work,
        },
        { payload: paths.root },
      );
    }),
  );

  yield* installCodexPlugin(
    executable,
    place.payload,
    place.work,
    place.env,
    path.join(place.evidence, "stderr.txt"),
  );
  const { endpoint } = yield* privateAppServer(executable, {
    cwd: place.work,
    env: place.env,
    extendEnv: false,
  }).pipe(Effect.mapError(asUserError));
  const connection = yield* connectAppServer(endpoint).pipe(
    Effect.mapError(asUserError),
  );
  const task = makeCodexTask(connection);
  yield* task.handshake;

  yield* Effect.addFinalizer(() =>
    Effect.gen(function* () {
      fsSync.writeFileSync(
        path.join(place.evidence, "hooks.json"),
        JSON.stringify(task.hooks, null, 2),
      );
      yield* killAdapters(executable);
    }),
  );

  const settings = {
    cwd: place.work,
    approvalPolicy: "never",
    sandbox: sandbox ? "workspace-write" : "danger-full-access",
  };
  yield* trustPluginHooks(task, settings.cwd);
  const { thread } = yield* task.request("thread/start", settings);
  task.thread = String(asRecord(thread)["id"]);
  const codex = makeCodex(task, place);
  const user = yield* withUserAt(browser, place, codex);
  yield* checkFlag(
    (yield* adapters(executable)).length > 0,
    "the adapter did not use this journey's Codex",
  );
  const ranThroughMcp = (yield* codex.records).some((record) =>
    record.message?.content.some(({ name }) => name === "mcp__leaf__run"),
  );
  yield* checkFlag(
    !sandbox || ranThroughMcp,
    "the sandboxed task ran no `leaf` command through the plugin's MCP server",
  );
  return [
    user,
    runSteps(codex, user, place, executable, settings),
  ] satisfies AnsweringTarget;
});
