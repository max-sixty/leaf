/**
 * End the agent session holding a page Fleet lists, or bring back one it ended.
 *
 * The page's server runs it as `end.ts PAGE ACTION` for each `end` action (`runs` in
 * `registry.json`), as the user presses × or End session, with no check of its own: the row
 * says what ending would leave, no end deletes work, and Reopen brings the session back. A
 * failure opens a thread with the error.
 *
 * Fleet's agent runs it as `leaf package run fleet end.ts PAGE_KEY`. It prints
 * `{"ok", "harness", "session_id"}` with `ended`, saying what it did and how the
 * conversation comes back, or with `error`, exiting 1.
 *
 * Each harness's end keeps the conversation. Leaf must also read it as the session's end
 * (`Harnesses.ownerLives` in `server/agents/harnesses/index.ts`), or Fleet goes on
 * showing the session as live:
 *
 * - **Claude Code**: `claude rm` for a background job, which also deletes a worktree
 *   Claude Code made for the job. Where it refuses, as it does while that worktree holds
 *   unpushed work, `claude stop`, which keeps the worktree and the job's record.
 *   `claude stop` doesn't reach a session in a terminal, so that one gets SIGTERM, on
 *   which it runs its SessionEnd hooks and exits. Leaf would still reopen what either
 *   leaves behind for a comment, so `leaf session end` then says the session ended.
 * - **Codex**: the chat is archived through the Codex app's own App Server build. Codex
 *   lets one process write a chat, so while the app has it open, as it has a chat Fleet
 *   launched, the chat is asked to archive itself, with a tool the app gives it.
 * - **Antigravity**: the conversation is archived in the Antigravity app, which also
 *   stops a command it is running. The app doesn't know the conversations of `agy` CLI
 *   sessions.
 */
import { homedir } from "node:os";
import { dirname } from "node:path";
import { askedBy, openThread, putAnswer } from "./lib/answers.ts";
import {
  canonical,
  FleetError,
  isDirectory,
  message,
  misused,
  runCommand,
} from "./lib/command.ts";
import {
  antigravityCall,
  antigravityEndpoint,
  claudeAgents,
  type Environment,
  launchEnvironment,
  leaf,
  leafPages,
  type ListedPage,
  ownSessions,
  queueCodex,
  run,
  succeeded,
  withCodex,
} from "./lib/harnesses.ts";
import { fleetListing } from "./lib/page.ts";

const USAGE = "usage: leaf package run fleet end.ts PAGE_KEY | PAGE ACTION";

// How many seconds a terminal session has to run its SessionEnd hooks and exit before
// the result says it is still exiting.
const EXIT_DEADLINE = 60;

/** Signal the process `pid`, or only look for it, and say whether it was there. */
function signaled(pid: number, signal: "SIGTERM" | 0): boolean {
  try {
    process.kill(pid, signal);
    return true;
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ESRCH") return false;
    throw new FleetError(`process ${pid} can't be signaled: ${error}`);
  }
}

async function stopClaudeCode(session: string, env: Environment): Promise<string> {
  const entry = claudeAgents(env, "--all").find((item) => item.sessionId === session);
  const resume = `\`claude --resume ${session}\` reopens its conversation`;
  if (!entry) return `Its terminal had already closed; ${resume}.`;
  if (entry.kind === "background") {
    const job = entry.id!;
    if (run(["claude", "rm", job], env).status === 0)
      return `Removed the background job ${job}; ${resume}.`;
    succeeded("claude stop", run(["claude", "stop", job], env));
    return (
      `Stopped the background job ${job}. Its worktree stays, with its commits and any ` +
      `uncommitted changes, since \`claude rm ${job}\` refused to remove it; running ` +
      `that says why and how to remove it. \`claude attach ${job}\` reopens its ` +
      "conversation."
    );
  }
  const { pid } = entry;
  // A pid of 0 or below would signal a whole process group.
  if (!pid || pid < 1)
    throw new FleetError(`\`claude agents\` names no process for session ${session}`);
  if (!signaled(pid, "SIGTERM")) return `Its process had already exited; ${resume}.`;
  const deadline = performance.now() + EXIT_DEADLINE * 1000;
  while (signaled(pid, 0)) {
    if (performance.now() > deadline)
      return (
        `Asked its process to exit, and ${EXIT_DEADLINE} s later it still runs its ` +
        `exit hooks; its row leaves Fleet once it exits, and ${resume}.`
      );
    await Bun.sleep(200);
  }
  return `Ended its process; its terminal stays open, and ${resume}.`;
}

async function endClaudeCode(session: string, env: Environment): Promise<string> {
  const ended = await stopClaudeCode(session, env);
  leaf(["session", "end", session]);
  return ended;
}

async function endCodex(session: string, env: Environment): Promise<string> {
  const back = `\`codex unarchive ${session}\` brings it back`;
  try {
    await withCodex(homedir(), env, (request) =>
      request("thread/archive", { threadId: session }),
    );
  } catch (error) {
    if (!message(error).includes("already has an active writer")) throw error;
    queueCodex(
      session,
      "The user pressed End session on this chat in Leaf's Fleet. Archive this chat " +
        "with the Codex app's `set_thread_archived` tool, and do nothing else.",
      env,
    );
    return (
      "Codex has the chat open, so the chat was asked to archive itself once its current " +
      `turn ends; its row leaves Fleet then, and ${back}.`
    );
  }
  return `Archived the chat; ${back}.`;
}

const archiveAntigravity = (session: string, archived: boolean) =>
  antigravityCall(antigravityEndpoint(), "UpdateConversation", {
    conversationId: session,
    annotations: { archived },
  });

async function endAntigravity(session: string): Promise<string> {
  await archiveAntigravity(session, true);
  return "Archived the conversation, which the Antigravity app keeps among its archived ones.";
}

async function endSession(
  page: ListedPage,
  fleets: string | null = null,
): Promise<string> {
  const { harness, claim_session: session } = page;
  if (!session || !page.session_alive)
    return "Nothing to end: no live session holds the page.";
  if (session === fleets || ownSessions().has(session))
    throw new FleetError(
      "this session holds Fleet; ending it would leave Fleet with no agent",
    );
  const env = launchEnvironment();
  if (harness === "claude-code") return endClaudeCode(session, env);
  if (harness === "codex") return endCodex(session, env);
  if (harness === "antigravity") return endAntigravity(session);
  throw new FleetError(`Fleet can't end a session of ${harness}`);
}

/** Bring back the session that last held `page`. Leaf serves its pages again as it starts. */
async function reopenSession(page: ListedPage): Promise<void> {
  const { harness, claim_session: session, session_cwd: cwd } = page;
  if (!session || page.session_alive) return;
  const env = launchEnvironment();
  if (harness === "claude-code") {
    // `claude rm` deletes a job's worktree, which stood inside its repository.
    let folder = cwd ?? homedir();
    while (!isDirectory(folder)) folder = dirname(folder);
    const resumed = run(["claude", "--bg", "--resume", session], env, { cwd: folder });
    succeeded("claude --bg --resume", resumed);
  } else if (harness === "codex")
    await withCodex(homedir(), env, (request) =>
      request("thread/unarchive", { threadId: session }),
    );
  else if (harness === "antigravity") await archiveAntigravity(session, false);
  else throw new FleetError(`Fleet can't reopen a session of ${harness}`);
}

/** Carry out the `end` action `id` of the Fleet page in `directory`, and take it off its
 *  row, or say there what is left. */
async function carryOut(directory: string, id: string): Promise<void> {
  const page = canonical(directory);
  const asked = askedBy(page, id);
  if (asked?.verb !== "end") misused(USAGE, `the page holds no end ${id}`);
  const { session, title, reopen } = asked.detail;
  const { own, pages } = fleetListing(page);
  const among = (listed: readonly ListedPage[]) =>
    listed.find((each) => each.claim_session === session);
  const fleet = { page, url: own.local_url };
  try {
    const target = among(pages);
    if (!target) throw new FleetError("Leaf no longer lists its page");
    if (reopen) await reopenSession(target);
    else await endSession(target, own.claim_session);
    const stays = !reopen && among(leafPages())?.session_alive;
    await putAnswer(fleet, asked, () => ({
      ...(stays && { line: "Asked it to end" }),
      failed: false,
    }));
  } catch (error) {
    const line = `Couldn’t ${reopen ? "reopen" : "end"} it`;
    const text = `${line}:\n\n> ${message(error).replaceAll("\n", "\n> ")}`;
    const thread = openThread(page, { title: String(title), text, question: true });
    await putAnswer(fleet, asked, () => ({ thread, line, failed: true }));
  }
}

/** End the session holding the page whose key is the one argument, and print how that
 *  went. */
export async function main(args: readonly string[]): Promise<number> {
  let page: ListedPage | undefined;
  let result;
  try {
    if (args.length !== 1)
      throw new FleetError("pass the page's `page_key` as the one argument");
    page = leafPages().find((listed) => listed.page_key === args[0]);
    if (!page) throw new FleetError(`Leaf lists no page with the key ${args[0]}`);
    result = { ok: true, ended: await endSession(page) };
  } catch (error) {
    if (!(error instanceof FleetError)) throw error;
    result = { ok: false, error: error.message };
  }
  const { ok, ...said } = result;
  const held = {
    harness: page?.harness ?? null,
    session_id: page?.claim_session ?? null,
  };
  console.log(JSON.stringify({ ok, ...held, ...said }));
  return ok ? 0 : 1;
}

if (import.meta.main)
  await runCommand(() => {
    const [page, action, ...more] = process.argv.slice(2);
    return page && action && !more.length
      ? carryOut(page, action)
      : main(process.argv.slice(2));
  });
