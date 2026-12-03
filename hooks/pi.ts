/**
 * Leaf's watcher and hook transport in Pi: the extension does for a Pi session what
 * `claude-code.ts` and the background watch in `hooks.json` do for a Claude Code one
 * (`PiHarness` in `src/leaf/base/harnesses/pi.py`).
 *
 * Highly experimental: a trial of Leaf on Pi. The site and most references
 * still name only Claude Code and Codex.
 *
 * It calls `bin/leaf hook --harness pi` with Leaf's hook payload at the
 * same points of a run and puts what the hook returns in the run's context:
 *
 * - an accepted run (`agent_start`) opens the turn without taking input;
 * - an incoming message finalization (`message_end`) takes input before the
 *   first request; a live turn boundary (`turn_end`) takes later input;
 * - a run about to settle (`agent_before_settle`) is the Stop hook, whose
 *   context keeps the run going (`continue`);
 * - a session that ends, or that `/new`, `/resume` or `/fork` replaces, is
 *   SessionEnd. `/reload` keeps the session, so it only stops the watch, which
 *   the reloaded extension starts again.
 *
 * As a session starts and as each run settles, it starts the watch (the same
 * call with `--watch`), which prints a line and exits once one of the session's
 * pages has input. When no run is going, it sends a notification to start one.
 * The notification confirms no input: Pi may queue or clear it if a user run
 * starts meanwhile. The accepted incoming message takes the input before the
 * first model request. Input arriving during a live run enters at its next turn's end
 * (`turn_end`), where the extension calls the prompt hook and returns entries:
 * the hook confirms what it hands over, so it hands it over only once Pi takes
 * it into the session, not to a steer Pi queues behind a running tool, which
 * Escape clears. A run that settles without going on from
 * there, as an Escape leaves it, starts the watch with the Interrupt payload:
 * it closes the turn, and wakes for input that never entered the stopped turn,
 * including a held notification Escape cleared before `turn_end`. Input the run
 * received has a completed receipt cursor, so Escape is not undone by that input.
 *
 * The session's shell-tool commands find the launcher on PATH,
 * and Pi's process as LEAF_PI_PID, which is the session's lifetime. While the
 * session holds a page, the extension also runs Leaf's pages follower
 * (`bin/leaf hook --harness pi --if-claimed --pages`) to carry stateless model
 * completions Leaf's page servers ask of the session (`src/leaf/agents/completions.py`),
 * running each on the session's active model via `ctx.modelRegistry.streamSimple`
 * with thinking off and reporting the result back through `--fork`. Hook
 * failures are silent: Leaf's state is its own to report, and a Pi session is
 * never held up by it beyond the hook's timeout.
 */

import { spawn, type ChildProcess } from "node:child_process";
import * as path from "node:path";
import { fileURLToPath } from "node:url";
import type { ExtensionAPI, ExtensionContext } from "@earendil-works/pi-coding-agent";
import { WatchOwner } from "./watch.ts";

const ROOT = fileURLToPath(new URL("..", import.meta.url));
const LEAF = path.join(ROOT, "bin", "leaf");
// The prompt and Stop hooks' timeout (`HOOK_TIMEOUT_S` in `harnesses/base.py`, which a test
// holds this to).
const HOOK_TIMEOUT_MS = 20_000;
// SessionEnd's timeout, as `claude-code.ts` sets it.
const SESSION_END_TIMEOUT_MS = 3_000;
// The report step's timeout, as `claude-code.ts`'s `tellLeaf` sets it.
const FORK_TIMEOUT_MS = 60_000;
const CUSTOM_TYPE = "leaf";
// A shell command that runs `leaf`, by name or by path, where a command starts,
// matching `hooks/claude-code.ts`.
const LEAF_COMMAND =
  /(?:^|[;&|(\n]|\$\(|`)\s*["']?(?:[^\s;&|()"'`]*\/)?leaf["']?(?:\s|$)/;

type Payload = {
  hook_event_name: string;
  session_id: string;
  stop_hook_active?: boolean;
  ended_at?: number;
  [key: string]: unknown;
};

type Instruction = {
  id: string;
  do: string;
  basis: unknown;
  request?: unknown;
};

type CompletionRequest = {
  system: string;
  prompt: string;
  timeoutMs: number;
};

type Listing = {
  pages: unknown[];
  do: Instruction[];
};

/** Run the launcher with `payload` on stdin, and resolve its stdout, or "" on
 * any failure. */
function run(
  args: string[],
  payload: Payload,
  timeout?: number,
): { child: ChildProcess; done: Promise<string> } {
  // A spawn that fails at the process's file limit gives the child no streams, piped or
  // not, so they are read as `ChildProcess` says.
  const child: ChildProcess = spawn(LEAF, args, {
    stdio: ["pipe", "pipe", "ignore"],
    timeout,
  });
  const done = new Promise<string>((resolve) => {
    let out = "";
    child.stdout?.on("data", (chunk) => (out += chunk));
    child.on("error", () => resolve(""));
    child.on("close", (code) => resolve(code === 0 ? out : ""));
  });
  child.stdin?.on("error", () => {});
  child.stdin?.end(JSON.stringify(payload));
  return { child, done };
}

/** The context a hook's output puts in the turn (`Harness.hook_context`). */
async function hook(payload: Payload): Promise<string | undefined> {
  const out = (
    await run(["hook", "--harness", "pi"], payload, HOOK_TIMEOUT_MS).done
  ).trim();
  if (!out) return undefined;
  try {
    return JSON.parse(out).hookSpecificOutput?.additionalContext || undefined;
  } catch {
    return undefined;
  }
}

export default function leaf(pi: ExtensionAPI) {
  let session = "";
  let hasUI = false;
  let currentCtx: ExtensionContext | undefined;
  const watch = new WatchOwner();
  let follower: { stop: () => void; done: Promise<number | null> } | undefined;
  let followAgain = false;
  let shuttingDown = false;
  let sessionAbort = new AbortController();
  const begun = new Set<string>();
  // Whether a run is going, from `agent_start` until it settles.
  let running = false;
  // Whether the Stop hook has already kept this turn going (`stop_hook_active`).
  let stopActive = false;
  // Whether the run settling now went on from `agent_before_settle`, which
  // asked Pi to continue it; an abort can settle it there instead.
  let settledByStop = false;
  // Whether the watch woke during the run, so its next turn's end takes the input.
  let handOff = false;

  const message = (content: string) => ({
    customType: CUSTOM_TYPE,
    content,
    display: true,
  });

  /** Report a completion's outcome back to Leaf (`hooks.cmd_fork`). */
  async function tellLeaf(payload: Record<string, unknown>) {
    await run(
      ["hook", "--harness", "pi", "--if-claimed", "--fork"],
      { hook_event_name: "Fork", session_id: session, ...payload },
      FORK_TIMEOUT_MS,
    ).done;
  }

  /** Run one tool-free completion on the session's active model (`completions.py`),
   * leaving `reasoning` unset so `streamSimple` uses thinking off (or the model's
   * lowest level) and routes virtual models. */
  async function complete(
    request: CompletionRequest,
  ): Promise<Record<string, unknown>> {
    const started = performance.now();
    let httpStatus: number | undefined;
    try {
      const model = currentCtx?.model;
      if (!currentCtx || !model) {
        return { failed: "no active model in the Pi session", elapsed_ms: 0 };
      }
      const signal = AbortSignal.any([
        sessionAbort.signal,
        AbortSignal.timeout(request.timeoutMs),
      ]);
      const answer = await currentCtx.modelRegistry
        .streamSimple(
          model,
          {
            systemPrompt: request.system,
            messages: [
              { role: "user", content: request.prompt, timestamp: Date.now() },
            ],
          },
          {
            signal,
            timeoutMs: request.timeoutMs,
            disableContinuation: true,
            onResponse: (response) => {
              httpStatus = response.status;
            },
          },
        )
        .result();
      const elapsed_ms = Math.round(performance.now() - started);
      if (answer.stopReason !== "stop") {
        return {
          failed: answer.stopReason,
          ...(httpStatus !== undefined && httpStatus >= 400
            ? { status: httpStatus }
            : {}),
          ...(answer.errorMessage ? { error: answer.errorMessage } : {}),
          usage: answer.usage,
          elapsed_ms,
        };
      }
      const text = answer.content
        .filter((part) => part.type === "text")
        .map((part) => part.text)
        .join("");
      return {
        text,
        model: `${answer.provider}/${answer.model}`,
        usage: answer.usage,
        elapsed_ms,
      };
    } catch (error) {
      return {
        failed: String(error),
        ...(httpStatus !== undefined && httpStatus >= 400
          ? { status: httpStatus }
          : {}),
        elapsed_ms: Math.round(performance.now() - started),
      };
    }
  }

  async function runInstruction(instruction: Instruction) {
    const { id, do: kind, basis } = instruction;
    const result =
      kind === "complete"
        ? await complete(instruction.request as CompletionRequest)
        : { failed: `the Pi extension runs no "${kind}"` };
    // Don't report aborted in-flight calls on shutdown or `/reload`: on reload
    // the fresh extension instance picks up the pending completion, and on exit
    // no detached `--fork` child should outlive `session_shutdown`.
    if (shuttingDown || sessionAbort.signal.aborted) return;
    await tellLeaf({ done: id, do: kind, basis, ...result });
  }

  function carry(instructions: Instruction[] = []) {
    if (shuttingDown) return;
    for (const instruction of instructions) {
      if (begun.has(instruction.id)) continue;
      begun.add(instruction.id);
      void runInstruction(instruction);
    }
  }

  /** Start the session's completion follower (`hooks.cmd_pages`), or once the
   * running one exits. Exits immediately when the session holds no page. */
  function follow() {
    if (shuttingDown || !session) return;
    if (follower) {
      followAgain = true;
      return;
    }
    followAgain = false;
    const child: ChildProcess = spawn(
      LEAF,
      ["hook", "--harness", "pi", "--if-claimed", "--pages"],
      { stdio: ["pipe", "pipe", "ignore"] },
    );
    let line = "";
    let settled = false;
    let finish!: (code: number | null) => void;
    const done = new Promise<number | null>((resolve) => {
      finish = (code) => {
        if (settled) return;
        settled = true;
        resolve(code);
      };
    });
    const current = { stop: () => child.kill("SIGTERM"), done };
    follower = current;
    child.stdout?.on("data", (chunk: Buffer | string) => {
      const lines = (line + String(chunk)).split("\n");
      line = lines.pop() ?? "";
      const last = lines.at(-1);
      if (last === undefined || shuttingDown || follower !== current) return;
      try {
        const listed: Listing = JSON.parse(last);
        carry(listed.do);
      } catch {
        // Ignore malformed output; the next snapshot carries every pending request.
      }
    });
    child.on("error", () => finish(null));
    child.on("close", (code) => finish(code));
    child.stdin?.on("error", () => {});
    child.stdin?.end(JSON.stringify({ hook_event_name: "Pages", session_id: session }));
    void done.then((code) => {
      if (follower !== current) return;
      follower = undefined;
      // EX_TEMPFAIL (75): restart from the tree as it now stands (`hooks.cmd_pages`).
      const renewed = code === 75;
      if (!shuttingDown && (followAgain || renewed)) follow();
    });
  }

  async function stopFollower() {
    shuttingDown = true;
    followAgain = false;
    const current = follower;
    if (!current) return;
    current.stop();
    await current.done;
    if (follower === current) follower = undefined;
  }

  /** Pi owns availability, process termination and its notification wake. The
   * watch owner serializes replacement and rejects stale completion. */
  async function ensureWatch(interrupted: boolean) {
    const ended = Date.now() / 1000;
    if (!hasUI) return;
    await watch.ensure(
      interrupted,
      () => {
        const started = run(["hook", "--harness", "pi", "--watch"], {
          hook_event_name: interrupted ? "Interrupt" : "Stop",
          session_id: session,
          ended_at: ended,
        });
        return { stop: () => started.child.kill("SIGTERM"), done: started.done };
      },
      wake,
    );
  }

  function wake(woke: string) {
    if (!woke.trim()) return;
    // A notification can be queued or cleared by Pi. Receipt belongs only to
    // accepted message finalization or a live turn boundary Pi persists.
    handOff = true;
    if (running) return;
    stopActive = false;
    pi.sendMessage(message(`Leaf: ${woke.trim()}`), {
      triggerTurn: true,
      deliverAs: "steer",
    });
  }

  pi.on("session_start", (_event, ctx) => {
    session = ctx.sessionManager.getSessionId();
    hasUI = ctx.hasUI;
    currentCtx = ctx;
    shuttingDown = false;
    sessionAbort = new AbortController();
    process.env.LEAF_PI_PID = String(process.pid);
    // Whether a watch follows each run, which Leaf's Stop hook reads
    // (`PiHarness.watches_between_turns`).
    if (hasUI) process.env.LEAF_PI_WATCH = "1";
    else delete process.env.LEAF_PI_WATCH;
    const bin = path.dirname(LEAF);
    process.env.PATH = [
      bin,
      ...(process.env.PATH ?? "")
        .split(path.delimiter)
        .filter((entry) => entry !== bin),
    ].join(path.delimiter);
    void ensureWatch(false);
    follow();
  });

  pi.on("session_shutdown", async (event) => {
    shuttingDown = true;
    currentCtx = undefined;
    sessionAbort.abort();
    await Promise.all([watch.close(), stopFollower()]);
    if (event.reason !== "reload") {
      await run(
        ["session-end"],
        { hook_event_name: "SessionEnd", session_id: session },
        SESSION_END_TIMEOUT_MS,
      ).done;
    }
  });

  pi.on("tool_result", (event, ctx) => {
    currentCtx = ctx;
    if (
      event.toolName === "bash" &&
      typeof event.input.command === "string" &&
      LEAF_COMMAND.test(event.input.command)
    ) {
      follow();
    }
  });

  pi.on("agent_start", async (_event, ctx) => {
    currentCtx = ctx;
    follow();
    const first = !running;
    running = true;
    settledByStop = false;
    // Internal continuations keep this run's Stop policy. Only an accepted
    // new run opens Leaf's turn; prompt preparation accepts no delivery.
    if (!first) return;
    stopActive = false;
    handOff = true;
    await hook({ hook_event_name: "TurnStart", session_id: session });
  });

  async function takeInput(ctx: ExtensionContext): Promise<string | undefined> {
    // Cancelled boundaries cannot receive held input. A receipt started while
    // live is committed by Pi even if cancellation arrives during the hook.
    if (!handOff || ctx.signal?.aborted) return undefined;
    handOff = false;
    return hook({ hook_event_name: "UserPromptSubmit", session_id: session });
  }

  pi.on("message_end", async (event, ctx) => {
    const incoming = event.message;
    if (
      incoming.role !== "user" &&
      !(incoming.role === "custom" && incoming.customType === CUSTOM_TYPE)
    ) {
      return undefined;
    }
    const context = await takeInput(ctx);
    if (!context) return undefined;
    // Pi finalizes this accepted message into both its session and model
    // context before the first request. Preserve the original user's input.
    const content =
      typeof incoming.content === "string"
        ? [{ type: "text" as const, text: incoming.content }]
        : incoming.content;
    return {
      message: {
        ...incoming,
        content: [...content, { type: "text" as const, text: context }],
      },
    };
  });

  pi.on("turn_end", async (_event, ctx) => {
    const context = await takeInput(ctx);
    return context
      ? {
          entries: [{ type: "custom_message" as const, ...message(context) }],
          continue: true,
        }
      : undefined;
  });

  pi.on("agent_before_settle", async () => {
    // The Stop hook hands over no input; the watch gives it a run of its own.
    handOff = false;
    const context = await hook({
      hook_event_name: "Stop",
      session_id: session,
      stop_hook_active: stopActive,
    });
    if (!context) {
      settledByStop = true;
      return undefined;
    }
    stopActive = true;
    return {
      entries: [{ type: "custom_message" as const, ...message(context) }],
      continue: true,
    };
  });

  pi.on("agent_settled", async (_event, ctx) => {
    currentCtx = ctx;
    const interrupted = running && !settledByStop;
    running = false;
    // The queued handoff is gone. The new watch finds input this run never
    // received; its receipt cursor keeps handed input for the next prompt.
    handOff = false;
    follow();
    await ensureWatch(interrupted);
  });
}
