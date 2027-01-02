/**
 * Start an agent session for Fleet: `new-session.ts` starts one for each launch request
 * from the New session dialog, and an agent one in the repository, harness or model it
 * settles on.
 *
 * Run as `leaf package run fleet launch.ts PAGE [ACTION]`, where PAGE is the Fleet page's
 * directory, with one JSON request on stdin:
 *
 *     {"prompt": "Fix the flaky bench test", "repo": "~/workspace/worktrunk",
 *      "harness": "claude-code", "branch": "fix-bench-flake", "model": null}
 *
 * `prompt`, `repo` and `harness` (`claude-code`, `codex` or `antigravity`) are required;
 * `branch` and `model` may be null or absent. With `branch`, the session starts in that
 * branch's own worktree of `repo`, and otherwise in `repo` itself. An Antigravity
 * conversation opens in the repository's project, if it has one. Where that isn't the
 * directory the session should work in, the prompt names the directory.
 *
 * Once the harness holds the session, the script prints
 * `{"ok": true, "harness", "session_id", "cwd"}`. Otherwise it prints
 * `{"ok": false, "harness", "error"}` and exits 1. `session_id` is Codex's chat id,
 * Antigravity's conversation id, or Claude Code's background job id, which is not the
 * `sessionId` that `claude agents` lists. Given ACTION, the id of the launch request that
 * the session answers, the prompt is that request's, and the session goes on with the page
 * that holds the user's words (`lib/first-page.ts`), or starts with one where none has yet.
 * `unshown` in the result then says what kept Fleet from showing the session.
 *
 * Each harness starts the session where the user can open it later: among the background
 * jobs `claude agents` lists, in the Codex app, or in the Antigravity app.
 */
import { basename, dirname, join } from "node:path";
import {
  answerStarted,
  type Asked,
  askedBy,
  type Fleet,
  PASTED_IMAGE,
} from "./lib/answers.ts";
import {
  canonical,
  expandHome,
  FleetError,
  isDirectory,
  isFile,
  message,
  runCommand,
} from "./lib/command.ts";
import {
  firstPage,
  givesPage,
  holdFirstPage,
  jobSession,
  shownOn,
} from "./lib/first-page.ts";
import {
  antigravityCall,
  antigravityEndpoint,
  antigravityFolders,
  CODEX,
  type Environment,
  launchEnvironment,
  queueCodex,
  run,
  succeeded,
  withCodex,
  withoutToken,
} from "./lib/harnesses.ts";
import { fleetServer } from "./lib/page.ts";

// Antigravity starts a conversation that names no model on its fastest one.
const ANTIGRAVITY_MODEL = "pro";

/** What a session is told beside the prompt. */
type Notes = Readonly<{
  /** Where it works, for a caller that leaves that to the session. */
  place?: string;
  /** How the user follows it. */
  shown?: string;
}>;

/** `Notes.shown` for a session that Fleet's agent starts, which opens a page itself. */
const SHOWN = `\
The user follows this session in Leaf's Fleet, which shows a session by the Leaf page it
serves and the questions open on that page. What you say only in this conversation doesn't
show there, and neither does a developer preview. So once you have a result for them, or
need something from them, put it on a Leaf page of your own.`;

const joined = (...notes: readonly (string | null | undefined)[]) =>
  notes.filter(Boolean).join("\n\n");

const git = (directory: string, env: Environment, ...args: readonly string[]) =>
  run(["git", "-C", directory, ...args], env);

/** Each worktree of the repository at `directory`, its main checkout first, as the lines
 *  Git describes it with, or none outside a repository. */
const worktrees = (directory: string, env: Environment) =>
  git(directory, env, "worktree", "list", "--porcelain")
    .stdout.trim()
    .split("\n\n")
    .filter(Boolean)
    .map((block) => {
      const lines = block.split("\n");
      return { path: lines[0]!.slice("worktree ".length), lines };
    });

/** The worktree `branch` has in `repo`'s repository, made if it has none. A new branch
 *  starts from the default branch where `wt` makes it, and otherwise from the main
 *  checkout's `HEAD`. */
function worktree(repo: string, branch: string, env: Environment): string {
  const listed = worktrees(repo, env);
  const [main] = listed;
  if (!main) throw new FleetError(`${repo} is not a git repository`);
  if (run(["git", "check-ref-format", "--branch", branch], env).status !== 0)
    throw new FleetError(`'${branch}' is not a valid branch name`);
  const ref = `refs/heads/${branch}`;
  const exists = git(repo, env, "show-ref", "--verify", "--quiet", ref).status === 0;
  const wt = Bun.which("wt", { PATH: env["PATH"] ?? "" });
  if (wt) {
    const create = exists ? [] : ["--create"];
    const switched = run(
      [wt, "-C", repo, "switch", ...create, branch, "--no-cd", "--format=json"],
      env,
    );
    return JSON.parse(succeeded("wt switch", switched).stdout).path;
  }
  const standing = listed.find(({ lines }) => lines.includes(`branch ${ref}`));
  if (standing) return standing.path;
  const path = join(
    dirname(main.path),
    `${basename(main.path)}.${branch.replaceAll("/", "-")}`,
  );
  const added = exists ? [path, branch] : ["-b", branch, path];
  succeeded("git worktree add", git(main.path, env, "worktree", "add", ...added));
  return path;
}

type Start = (
  cwd: string,
  prompt: string,
  model: string | null,
  env: Environment,
  notes: Notes,
) => Promise<string | null>;

const startClaudeCode: Start = async (cwd, prompt, model, env, notes) => {
  const note = joined(notes.place, notes.shown);
  const options = [
    ...(model ? ["--model", model] : []),
    ...(note ? ["--append-system-prompt", note] : []),
  ];
  const started = run(
    ["claude", "--bg", ...options, "--", prompt],
    // A background job would otherwise move into a worktree of its own wherever its
    // directory isn't one Claude Code made.
    { ...env, CLAUDE_BG_ISOLATION: "none" },
    { cwd },
  );
  // It prints the commands that reach the job, each naming the job's id.
  const { stdout } = succeeded("claude --bg", started);
  return /\bclaude attach (\S+)/.exec(stdout)?.[1] ?? null;
};

const startCodex: Start = async (cwd, prompt, model, env, notes) => {
  // The App Server has to exit before the app opens the chat, since Codex lets one
  // process write a chat.
  const thread: string = await withCodex(cwd, env, async (request) => {
    // The app starts the chat's first turn on the model the chat saved.
    const { thread } = await request("thread/start", {
      cwd,
      ephemeral: false,
      ...(model ? { model } : {}),
    });
    // A started thread keeps no history the app can resume until it holds an item.
    await request("thread/inject_items", {
      threadId: thread.id,
      items: [
        {
          type: "message",
          role: "developer",
          content: [
            {
              type: "input_text",
              text:
                joined(notes.place, notes.shown) ||
                "This chat was started from Leaf's Fleet. " +
                  "The first user message carries its request.",
            },
          ],
        },
      ],
    });
    return thread.id;
  });
  const url = `codex://threads/${thread}`;
  try {
    succeeded(
      "Opening the chat in the Codex app",
      run(["open", "-g", "-a", CODEX.app, url], env, { cwd }),
    );
    queueCodex(thread, prompt, env);
  } catch (error) {
    throw new FleetError(`${message(error)}; the chat is ${url}`);
  }
  return thread;
};

const startAntigravity: Start = async (cwd, prompt, model, env, notes) => {
  const endpoint = antigravityEndpoint();
  const here = canonical(cwd);
  const main = canonical(worktrees(cwd, env)[0]?.path ?? cwd);
  // The Antigravity project one of whose folders is the repository's main worktree.
  const project = [...antigravityFolders()].find(([, folders]) =>
    folders.includes(main),
  )?.[0];
  // The conversation opens in its project, not in a directory of its own.
  const place =
    `Work in \`${cwd}\`: this conversation doesn't open there, so run every ` +
    `command and edit every file there (\`git -C\`).`;
  const elsewhere = project && here === main ? null : place;
  const beside = joined(notes.place ?? elsewhere, notes.shown);
  // A slash command opens the message it is in, so the user's words come first.
  const text = beside ? `${prompt}\n\n---\n\n${beside}` : prompt;
  const created = await antigravityCall(endpoint, "CreateConversation", {
    prompt: [{ text }],
    model: model ?? ANTIGRAVITY_MODEL,
    ...(project ? { projectId: project } : {}),
  });
  const conversation = created.conversation?.id;
  if (!conversation)
    throw new FleetError(
      "Antigravity created no conversation: " +
        withoutToken(JSON.stringify(created), endpoint),
    );
  return conversation;
};

const HARNESSES = new Map<string | null, Start>([
  ["claude-code", startClaudeCode],
  ["codex", startCodex],
  ["antigravity", startAntigravity],
]);

/** `prompt` with each image pasted into it linked by its file's path in `page`, since
 *  `/media/<name>` names no file where the session starts. */
const pageMedia = (prompt: string, page: string): string =>
  prompt.replace(PASTED_IMAGE, (_, name: string) => {
    const path = join(page, "media", name);
    if (!isFile(path))
      throw new FleetError(`the prompt's image ${name} is not in ${dirname(path)}`);
    return `](${path})`;
  });

function textField(request: Readonly<Record<string, unknown>>, name: string) {
  const value = request[name] ?? null;
  if (value === null) return null;
  if (typeof value !== "string") throw new FleetError(`\`${name}\` must be a string`);
  return value.trim() || null;
}

async function start(request: unknown, page: string, notes: Notes) {
  if (typeof request !== "object" || request === null || Array.isArray(request))
    throw new FleetError("the request must be a JSON object");
  const field = (name: string) => textField(request as Record<string, unknown>, name);
  const harness = field("harness");
  const begin = HARNESSES.get(harness);
  if (!begin)
    throw new FleetError(
      `\`harness\` must be one of ${[...HARNESSES.keys()].join(", ")}`,
    );
  const { prompt } = request as { readonly prompt?: unknown };
  const repo = field("repo");
  if (!field("prompt") || !repo)
    throw new FleetError("`prompt` and `repo` are required");
  const words = pageMedia(String(prompt), page);
  const branch = field("branch");
  const model = field("model");
  const env = launchEnvironment();
  if (/^~[^/]/.test(repo))
    throw new FleetError(`'${repo}' is not a path: write the home directory out`);
  let cwd = canonical(expandHome(repo));
  if (!isDirectory(cwd)) throw new FleetError(`${cwd} is not a directory`);
  if (branch) cwd = worktree(cwd, branch, env);
  return { session_id: await begin(cwd, words, model, env, notes), cwd };
}

/** The result of starting a session for `request`, from the Fleet page at `page`. `notes`
 *  reach the session beside the prompt, which stays first and as the user wrote it, so
 *  that a slash command opening it still runs. */
export async function launchSession(request: unknown, page: string, notes: Notes = {}) {
  const harness = (request as { harness?: unknown } | null)?.harness ?? null;
  try {
    return { ok: true as const, harness, ...(await start(request, page, notes)) };
  } catch (error) {
    if (!(error instanceof FleetError)) throw error;
    return { ok: false as const, harness, error: error.message };
  }
}

/** Start a session on `request` that answers the launch `asked` of `fleet`, on the page that
 *  holds the user's words, and show it in Fleet: on the launch's row, and then by that page
 *  once the session holds it, which Fleet sees to where it can. `place` is `Notes.place`,
 *  and `elsewhere` a directory to start in where the harness refuses `request`'s.
 *  The result is `launchSession`'s, with what kept Fleet from showing a session that did
 *  start (`unshown`). */
export async function launchAsked(
  fleet: Fleet,
  asked: Asked,
  request: Readonly<Record<string, unknown>>,
  place?: string,
  elsewhere?: string,
) {
  const harness = String(request["harness"]);
  const own = firstPage(fleet.page, asked);
  const shown = shownOn(own.page, harness);
  const prompt = asked.detail["prompt"];
  const notes = { ...(place === undefined ? {} : { place }), shown };
  let result = await launchSession({ ...request, prompt }, fleet.page, notes);
  if (!result.ok && elsewhere !== undefined)
    result = await launchSession(
      { ...request, prompt, repo: elsewhere },
      fleet.page,
      notes,
    );
  if (!result.ok) return result;
  const { session_id: started, cwd } = result;
  try {
    if (started === null)
      throw new FleetError(`${harness} named no session it started`);
    const session = givesPage(harness) ? jobSession(started) : started;
    await answerStarted(fleet, asked, harness, session);
    if (givesPage(harness)) holdFirstPage(own, { job: started, session, cwd });
    return result;
  } catch (error) {
    return { ...result, unshown: message(error) };
  }
}

/** Start the session standard input asks for, from the Fleet page the first argument
 *  names, and print how that went. */
export async function main(args: readonly string[]): Promise<number> {
  const words = await Bun.stdin.text();
  let request: unknown;
  try {
    request = JSON.parse(words);
  } catch (error) {
    if (!(error instanceof SyntaxError)) throw error;
    console.log(
      JSON.stringify({
        ok: false,
        harness: null,
        error: `the request is not JSON: ${error.message}`,
      }),
    );
    return 1;
  }
  const [directory, action] = args;
  const page = canonical(expandHome(directory ?? ""));
  const asked = action === undefined ? undefined : askedBy(page, action);
  const usable = args.length === 1 || (args.length === 2 && asked?.verb === "launch");
  const result = usable
    ? await (asked
        ? launchAsked({ page, ...fleetServer(page) }, asked, Object(request))
        : launchSession(request, page, { shown: SHOWN }))
    : {
        ok: false as const,
        harness: null,
        error:
          "run it as `launch.ts PAGE [ACTION]`, PAGE Fleet's page directory and ACTION a launch request's id",
      };
  console.log(JSON.stringify(result));
  return result.ok ? 0 : 1;
}

if (import.meta.main) await runCommand(() => main(process.argv.slice(2)));
