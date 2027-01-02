/**
 * The programs and apps Fleet's commands start, list, message and end sessions through:
 * Claude Code's CLI, the Codex app's App Server, the Antigravity app's language server,
 * and the Leaf running the command.
 *
 * Pass each field to its program as one argument or as JSON, never through a shell. Run
 * every harness and worktree command in `launchEnvironment`, or a new session takes
 * itself for the one that ran the command. Antigravity's token goes to it in a header and
 * to `agy` in its environment, and `withoutToken` keeps it out of every error.
 */
import { readdirSync, readFileSync } from "node:fs";
import { homedir } from "node:os";
import { basename, join } from "node:path";
import { fileURLToPath } from "node:url";
import { canonical, FleetError, isFile, linesOf, message } from "./command.ts";

export type Environment = Readonly<Record<string, string | undefined>>;

// What a harness sets for its session's commands. Prefixes name families whose members
// change between releases.
const CALLER_PREFIXES = [
  "CLAUDE_CODE_SESSION_",
  "CLAUDE_CODE_MESSAGING_",
  "CLAUDE_CODE_CHILD_",
  "CLAUDE_BG_",
  "CODEX_APP_",
  "CODEX_COMPANION_",
  "CODEX_INTERNAL_",
  "CODEX_SESSION_",
  "CODEX_THREAD_",
  "CODEX_TASK_",
  "ANTIGRAVITY_",
  "T3CODE_",
  "T3_ACP_",
  // The caller's terminal, which a worktree hook would otherwise act on: the session
  // starts in none.
  "ZELLIJ",
  "TMUX",
];
const CALLER_NAMES = new Set([
  "AI_AGENT",
  "CLAUDECODE",
  "CLAUDE_CODE_AGENT",
  "CLAUDE_CODE_ENTRYPOINT",
  "CLAUDE_CODE_EXECPATH",
  "CLAUDE_CODE_HOST_SESSION_ID",
  "CLAUDE_EFFORT",
  "CLAUDE_JOB_DIR",
  "CLAUDE_PID",
  "CLAUDE_PLUGIN_DATA",
  "CLAUDE_PLUGIN_ROOT",
  "CODEX_PERMISSION_PROFILE",
  "LEAF_AGENT",
  "LEAF_PI_PID",
  "LEAF_SESSION_ID",
  "PI_SESSION_ID",
  "TRACEPARENT",
  "TRACESTATE",
]);
// Claude Code's plugin cache and Antigravity's plugin directory.
const CALLER_PLUGIN_BIN =
  /\/plugins\/cache\/[^/]+\/[^/]+\/[^/]+\/bin\/?$|\/\.gemini\/config\/plugins\/[^/]+\/bin\/?$/;

// Where each harness names the session a command runs in.
const OWN_SESSION = [
  "LEAF_SESSION_ID",
  "CLAUDE_CODE_SESSION_ID",
  "CODEX_THREAD_ID",
  "ANTIGRAVITY_CONVERSATION_ID",
  "T3CODE_THREAD_ID",
];

/** The session running this command, by each name its harness gives it. */
export const ownSessions = (): ReadonlySet<string> =>
  new Set(OWN_SESSION.flatMap((name) => process.env[name] || []));

/**
 * This command's environment less the caller session's identity, runtime and plugin
 * directories.
 *
 * A harness started with the caller's identity reads itself as that session or its
 * child, and so does Leaf in it (`HARNESS_IDENTITY_ENV_VARS` in `server/platform/env.ts`).
 * A harness adds a session's own plugin directory only where `PATH` lacks it, so the
 * caller's copy of a plugin, perhaps an older one, would run in the new session.
 */
export function launchEnvironment(): Environment {
  const env = Object.fromEntries(
    Object.entries(process.env).filter(
      ([name]) =>
        !CALLER_NAMES.has(name) &&
        !CALLER_PREFIXES.some((prefix) => name.startsWith(prefix)),
    ),
  );
  if (env["PATH"] !== undefined)
    env["PATH"] = env["PATH"]
      .split(":")
      .filter((directory) => directory && !CALLER_PLUGIN_BIN.test(directory))
      .join(":");
  return env;
}

/** What the user calls each harness Fleet starts sessions in. */
export const HARNESS_NAMES: Readonly<Record<string, string>> = {
  "claude-code": "Claude Code",
  codex: "Codex",
  antigravity: "Antigravity",
};

type Ran = Readonly<{ status: number; stdout: string; stderr: string }>;

/** Run a program to its end, given `stdin` or none. */
export function run(
  argv: readonly [string, ...string[]],
  env: Environment,
  { cwd, stdin }: Readonly<{ cwd?: string; stdin?: string }> = {},
): Ran {
  try {
    const { exitCode, stdout, stderr } = Bun.spawnSync([...argv], {
      ...(cwd === undefined ? {} : { cwd }),
      env,
      stdin: stdin === undefined ? "ignore" : Buffer.from(stdin),
      stdout: "pipe",
      stderr: "pipe",
    });
    // A program a signal ended has no exit status.
    return { status: exitCode ?? 1, stdout: `${stdout}`, stderr: `${stderr}` };
  } catch (error) {
    throw new FleetError(
      (error as NodeJS.ErrnoException).code === "ENOENT"
        ? `\`${argv[0]}\` is not installed on this machine`
        : `\`${argv[0]}\` can't run: ${message(error)}`,
    );
  }
}

/** What `run` gave of a program that has to succeed at `step`. */
export function succeeded(step: string, ran: Ran): Ran {
  if (ran.status === 0) return ran;
  const detail = (ran.stderr || ran.stdout).trim() || `exit ${ran.status}`;
  throw new FleetError(`${step} failed: ${detail}`);
}

/** What a command of the Leaf running this one prints, run in `env` and `cwd` and given `stdin`
 *  through `cat`: Bun hands it over as a socket on macOS, and Leaf reads a command's words
 *  only from a pipe or a file. */
export const leaf = (
  args: readonly string[],
  {
    env = process.env,
    ...given
  }: Readonly<{ env?: Environment; cwd?: string; stdin?: string }> = {},
): string => {
  const command = [process.env["LEAF_BIN"]!, ...args] as const;
  return succeeded(
    `leaf ${args[0]} ${args[1]}`,
    run(
      given.stdin === undefined
        ? command
        : ["sh", "-c", 'cat | "$@"', "sh", ...command],
      env,
      given,
    ),
  ).stdout;
};

/** The directory Claude Code keeps its records in. */
export const claudeHome = (): string =>
  process.env["CLAUDE_CONFIG_DIR"] || join(homedir(), ".claude");

/** Store `json` as the value of the page's data source. */
export function setData(page: string, source: string, json: string): void {
  leaf(["data", "set", page, source], { stdin: json });
}

/** A page as `leaf page list` lists it, in the fields Fleet's commands read. */
export type ListedPage = Readonly<{
  page: string;
  page_key: string;
  title: string;
  local_url: string | null;
  harness: string | null;
  claim_session: string | null;
  session_alive: boolean;
  session_cwd: string | null;
}>;

export const leafPages = (): readonly ListedPage[] =>
  JSON.parse(leaf(["page", "list"])).pages;

/** A session as `claude agents --json` lists it. */
export type ClaudeAgent = Readonly<{
  id?: string | null;
  sessionId?: string;
  kind?: string;
  pid?: number | null;
  name?: string;
  cwd?: string;
  status?: string;
}>;

/** Claude Code's running interactive and background sessions, and with `--all` each
 *  background one that completed too. */
export const claudeAgents = (
  env: Environment,
  ...flags: readonly string[]
): readonly ClaudeAgent[] =>
  JSON.parse(
    succeeded("claude agents", run(["claude", "agents", "--json", ...flags], env))
      .stdout,
  );

const CODEX_HOME = "/Applications/ChatGPT.app";
/** Where the Codex app is. A test puts its own in place. */
export const CODEX = {
  app: CODEX_HOME,
  binary: `${CODEX_HOME}/Contents/Resources/codex-cli/CodexCLI.app/Contents/MacOS/codex`,
};

function requireCodex(): void {
  if (!isFile(CODEX.binary))
    throw new FleetError(`Codex sessions need the Codex app at ${CODEX.app}`);
}

/** What `use` does with the Codex app's own App Server, run for a few requests. The App
 *  Server has exited by the time this settles. */
export async function withCodex<A>(
  cwd: string,
  env: Environment,
  use: (request: CodexRequest) => Promise<A>,
): Promise<A> {
  requireCodex();
  const server = Bun.spawn([CODEX.binary, "app-server"], {
    cwd,
    env,
    stdin: "pipe",
    stdout: "pipe",
    stderr: "inherit",
  });
  const answers = linesOf(server.stdout);
  let sequence = 0;
  const send = async (sent: object) => {
    try {
      server.stdin.write(`${JSON.stringify(sent)}\n`);
      await server.stdin.flush();
    } catch {
      // It has exited, which the end of its answers says.
    }
  };
  const request: CodexRequest = async (method, params) => {
    const id = ++sequence;
    await send({ id, method, params });
    for (;;) {
      const next = await answers.next();
      if (next.done) throw new FleetError(`Codex's app server exited during ${method}`);
      const answer = JSON.parse(next.value);
      if (answer.id !== id) continue;
      if (answer.error)
        throw new FleetError(`Codex ${method} failed: ${answer.error.message}`);
      return answer.result;
    }
  };
  let result: A;
  try {
    // The handshake each connection to an App Server opens with.
    await request("initialize", {
      clientInfo: { name: "leaf_fleet", version: "1" },
      capabilities: { experimentalApi: true },
    });
    await send({ method: "initialized" });
    result = await use(request);
  } finally {
    await Promise.resolve(server.stdin.end()).catch(() => {});
    await server.exited;
  }
  if (server.exitCode !== 0)
    throw new FleetError(
      `Codex's app server exited with status ${server.exitCode ?? server.signalCode}`,
    );
  return result;
}
// Each method answers with a shape of its own.
export type CodexRequest = (method: string, params: object) => Promise<any>;

/** Give the chat `session` a message, which it takes as a prompt from the user once its
 *  current turn ends, in whichever process has it open. */
export function queueCodex(session: string, text: string, env: Environment): void {
  requireCodex();
  succeeded(
    "codex queue",
    run([CODEX.binary, "queue", "--thread", session, `--message=${text}`], env),
  );
}

const antigravity = (...parts: readonly string[]) =>
  join(homedir(), ".gemini", ...parts);

/** The JSON of each file in `directory` whose name `named` accepts, in name order,
 *  through `read`, which gives nothing for a file it throws on. */
function readRecords<A>(
  directory: string,
  named: RegExp,
  // An app's own file, whose shape `read` finds out.
  read: (data: any) => A,
): readonly A[] {
  let names: string[];
  try {
    names = readdirSync(directory);
  } catch {
    return [];
  }
  return names
    .filter((name) => named.test(name))
    .sort()
    .flatMap((name) => {
      try {
        return [read(JSON.parse(readFileSync(join(directory, name), "utf8")))];
      } catch {
        return [];
      }
    });
}

/** The address and token of an Antigravity language server. */
export type Endpoint = Readonly<{ address: string; token: string }>;

export const withoutToken = (text: string, { token }: Endpoint): string =>
  token ? text.replaceAll(token, "[token]") : text;

/** The running Antigravity app's language server, by the record the app keeps of it. An
 *  app that was killed leaves its record behind, and another program can come to have its
 *  pid or its port, so the record counts only while its pid is a language server's. Leaf
 *  reads it the same way (`server/agents/harnesses/antigravity.ts`). */
export function antigravityEndpoint(): Endpoint {
  const records = readRecords(
    antigravity("antigravity", "daemon"),
    /^hub_.*\.json$/,
    (data) => ({
      pid: String(data.pid),
      address: `127.0.0.1:${Number(data.httpPort)}`,
      token: String(data.csrfToken),
    }),
  );
  const running = records.find(({ pid }) => {
    const { stdout } = run(["ps", "-o", "comm=", "-p", pid], process.env);
    return basename(stdout.trim()) === "language_server";
  });
  if (!running)
    throw new FleetError("Antigravity sessions need the Antigravity app running");
  return running;
}

export async function antigravityCall(
  endpoint: Endpoint,
  method: string,
  payload: object,
  // Each method answers with a shape of its own.
): Promise<any> {
  let detail: string;
  try {
    const response = await fetch(
      `http://${endpoint.address}/product.v1.ConversationService/${method}`,
      {
        method: "POST",
        body: JSON.stringify(payload),
        headers: {
          "Content-Type": "application/json",
          "Connect-Protocol-Version": "1",
          "x-antigravity-csrf-token": endpoint.token,
        },
        // A redirect would carry the token elsewhere.
        redirect: "error",
        signal: AbortSignal.timeout(30_000),
        ...DIRECT,
      },
    );
    const text = await response.text();
    if (response.ok) return JSON.parse(text);
    detail = text.trim() || `HTTP ${response.status}`;
  } catch (error) {
    detail = message(error);
  }
  throw new FleetError(
    `Antigravity's ${method} failed: ${withoutToken(detail, endpoint)}`,
  );
}

/** For a server on this machine, which no proxy reaches. Bun's `fetch` takes `false`,
 *  which its types leave out. */
export const DIRECT = { proxy: false } as unknown as BunFetchRequestInit;

/** The folders the Antigravity app's conversations open in, by the id of what they open
 *  in: each project's folders, git folders or plain ones, and each of its environments'
 *  worktree. Project and environment ids are UUIDs alike. */
export function antigravityFolders(): ReadonlyMap<string, readonly string[]> {
  type Folder = { folderUri: string };
  const places = readRecords(
    antigravity("config", "projects"),
    /\.json$/,
    (data): [string, string][] => [
      ...data.projectResources.resources.map(
        (resource: Folder & { gitFolder?: Folder }) => [
          data.id,
          (resource.gitFolder ?? resource).folderUri,
        ],
      ),
      ...(data.environments?.environments ?? []).map(
        (item: { id: string; resources: { resources: Folder[] } }) => [
          item.id,
          item.resources.resources[0]!.folderUri,
        ],
      ),
    ],
  ).flat();
  const folders = new Map<string, string[]>();
  for (const [place, uri] of places) {
    if (!uri?.startsWith("file:///")) continue;
    folders.set(place, [...(folders.get(place) ?? []), canonical(fileURLToPath(uri))]);
  }
  return folders;
}
