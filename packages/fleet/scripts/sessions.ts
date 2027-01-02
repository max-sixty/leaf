/**
 * List the agent sessions running on this machine for Fleet's sidebar, and send one of
 * them a message.
 *
 * Run through `leaf package run fleet sessions.ts COMMAND`:
 *
 * - `list` prints `{"sessions": [{"harness", "session", "name", "cwd", "acted"}]}`, where
 *   `session` is the session's id in its harness, a Claude Code session also has its
 *   `state` and `since` as `fleet-sessions` does, and `acted` is "busy" while a Claude
 *   Code session works, and otherwise when its harness last saw it act, or null. It leaves
 *   out the session running the script: Fleet's agent runs it, and Fleet shows no row of
 *   its own page.
 * - `watch PAGE` writes the running sessions as PAGE's `fleet-sessions` data whenever they
 *   change, with what each has changed (`lib/changes.ts`) in place of `acted`, until a
 *   later `watch PAGE` takes over. It includes the session running the script, named as
 *   `agent`, since that session can hold other pages. A session's changes are the
 *   worktrees and branches its agent named with `leaf session set`, or else the worktree
 *   it works in where no other session does, since nothing says whose the changes in a
 *   shared one are. It also takes a launch off its row once the session it started has held
 *   a page or ended (`lib/answers.ts`, `dropRows`). Where a harness or Leaf fails, PAGE
 *   keeps the list it has until a later reading works. It exits with the error where its
 *   first reading fails, or `RETRIES` more in a row after one that failed.
 *   It writes the models each harness offers a new session too, read when it starts and
 *   hourly after that.
 * - `send HARNESS SESSION` sends the message on standard input into a running session. It
 *   prints `{"ok", "harness", "session_id"}` with `sent`, saying how, or with `error`,
 *   exiting 1.
 *
 * The list comes from each harness rather than from Leaf, since Leaf knows only sessions
 * that hold a page. The list includes sessions whose page Fleet shows; `<lf-fleet>`
 * leaves those out by each page's `claim_session`.
 *
 * It leaves out `claude -p` runs, which Claude Code lists as interactive sessions: a
 * program starts one and reads its answer, as an agent does for a review.
 *
 * For Codex and Antigravity, a running session is any chat their app keeps unarchived. A
 * harness that isn't on the machine has none, and nor does Antigravity while its app is
 * closed.
 *
 * `sent` doesn't mean the session took the message. Claude Code may hold a message from
 * another process unless the user's settings accept it (`crossSessionInbound`), and
 * doesn't tell the sender.
 */
import {
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  writeFileSync,
} from "node:fs";
import { connect } from "node:net";
import { homedir } from "node:os";
import { dirname, join } from "node:path";
import type { DataFleetSessions } from "../registry.js";
import { dropRows, sessionsWithRows } from "./lib/answers.ts";
import { Changes, type Place, placeKey } from "./lib/changes.ts";
import {
  canonical,
  expandHome,
  FleetError,
  isDirectory,
  isFile,
  message,
  misused,
  pageRecord,
  runCommand,
} from "./lib/command.ts";
import {
  antigravityCall,
  antigravityEndpoint,
  antigravityFolders,
  claudeAgents,
  claudeHome,
  CODEX,
  type Endpoint,
  type Environment,
  launchEnvironment,
  leaf,
  ownSessions,
  queueCodex,
  run,
  setData,
  succeeded,
  withCodex,
  withoutToken,
} from "./lib/harnesses.ts";
import { fleetListing } from "./lib/page.ts";

const USAGE = `usage: leaf package run fleet sessions.ts {list | watch PAGE | send HARNESS SESSION}

List the machine's running agent sessions for Fleet, or message one.

  list                  print the running sessions as JSON
  watch PAGE            keep the list of the Fleet page in directory PAGE
  send HARNESS SESSION  send standard input into the session with that id in its harness:
                        claude-code, codex or antigravity`;

// How many milliseconds `watch` waits between readings. Each reading starts `claude` and
// the Codex App Server, which costs processor time.
const POLL = 60_000;
// How many more readings in a row `watch` makes after one that failed. An app too busy to
// answer once usually answers within minutes, when a list that old costs the user little,
// and exiting costs Fleet's agent a reading of its whole conversation.
const RETRIES = 5;
// How many readings apart `watch` asks the harnesses for their models, which change with a
// release.
const MODELS_EVERY = 60;
// A Codex chat without a name is listed by the first line of its first message.
const NAME_LIMIT = 120;

const SESSIONS = "fleet-sessions";

type Harness = DataFleetSessions["sessions"][number]["harness"];
type Session = Readonly<{
  harness: Harness;
  session: string;
  name: string;
  cwd: string | null;
  state?: NonNullable<DataFleetSessions["sessions"][number]["state"]>;
  since?: string | null;
  acted: string | number | null;
}>;

/** Claude Code's registry of running sessions. */
const claudeCodeRegistry = () => join(claudeHome(), "sessions");

/** What the registry records of the session at `pid`. */
const claudeCodeRecord = (pid: number) =>
  JSON.parse(readFileSync(join(claudeCodeRegistry(), `${pid}.json`), "utf8"));

// Room for what Claude Code writes after a turn's last message.
const TRANSCRIPT_TAIL = 256 * 1024;

/** Whether the last turn of a session ended in a request that failed. Claude Code calls
 *  such a session idle, and writes the error in its transcript as the answer. */
async function requestFailed(session: string): Promise<boolean> {
  const projects = join(claudeHome(), "projects");
  const path = (isDirectory(projects) ? readdirSync(projects) : [])
    .map((project) => join(projects, project, `${session}.jsonl`))
    .find(isFile);
  if (!path) return false;
  const saved = Bun.file(path);
  const tail = await saved.slice(Math.max(0, saved.size - TRANSCRIPT_TAIL)).text();
  const last = tail
    .split("\n")
    .findLast((line) => /"type":"(assistant|user)"/.test(line));
  return last?.includes('"isApiErrorMessage":true') ?? false;
}

async function claudeCodeSessions(env: Environment): Promise<readonly Session[]> {
  if (!Bun.which("claude", { PATH: env["PATH"] ?? "" })) return [];
  const sessions: Session[] = [];
  for (const { sessionId: session, pid, name, cwd, status } of claudeAgents(env)) {
    let record: { entrypoint?: string; statusUpdatedAt?: number } = {};
    try {
      record = claudeCodeRecord(pid!);
    } catch {
      // A retired background job has no process, and so no record.
    }
    if (!session || record.entrypoint === "sdk-cli") continue;
    const at = record.statusUpdatedAt ?? null;
    sessions.push({
      harness: "claude-code",
      session,
      name: name || "",
      cwd: cwd ?? null,
      state:
        status === "busy"
          ? "working"
          : status === "waiting"
            ? "awaiting_user"
            : (await requestFailed(session))
              ? "stopped"
              : status === "shell"
                ? "command"
                : "idle",
      since: at === null ? null : new Date(at).toISOString(),
      // `claude agents` doesn't date the status, so it hides a turn that began and ended
      // between two readings.
      acted: status === "busy" ? "busy" : at,
    });
  }
  return sessions;
}

type CodexChat = Readonly<{
  id: string;
  name?: string | null;
  preview?: string | null;
  cwd?: string | null;
  updatedAt?: number | null;
}>;

async function codexSessions(env: Environment): Promise<readonly Session[]> {
  if (!isFile(CODEX.binary)) return [];
  const chats = await withCodex(homedir(), env, async (request) => {
    const listed: CodexChat[] = [];
    let cursor: string | null = null;
    do {
      const page = await request("thread/list", { cursor, useStateDbOnly: true });
      listed.push(...page.data);
      cursor = page.nextCursor ?? null;
    } while (cursor);
    return listed;
  });
  return chats.map((chat) => ({
    harness: "codex",
    session: chat.id,
    name: chat.name || (chat.preview ?? "").trim().split("\n")[0]!.slice(0, NAME_LIMIT),
    cwd: chat.cwd ?? null,
    acted: chat.updatedAt ?? null,
  }));
}

type Conversation = Readonly<{
  id: string;
  metadata?: { environmentId?: string; projectId?: string };
  annotations?: { title?: string };
  state?: { updateTime?: string };
}>;

async function antigravitySessions(): Promise<readonly Session[]> {
  let endpoint: Endpoint;
  try {
    endpoint = antigravityEndpoint();
  } catch (error) {
    if (!(error instanceof FleetError)) throw error;
    return [];
  }
  const conversations: Conversation[] = [];
  let pageToken: string | undefined;
  do {
    const page = await antigravityCall(endpoint, "ListConversations", {
      pageSize: 100,
      ...(pageToken ? { pageToken } : {}),
    });
    conversations.push(...(page.conversations ?? []));
    pageToken = page.nextPageToken;
  } while (pageToken);
  const folders = antigravityFolders();
  return conversations.map(({ id, metadata, annotations, state }) => ({
    harness: "antigravity",
    session: id,
    name: annotations?.title || "",
    cwd:
      (
        folders.get(metadata?.environmentId ?? "") ??
        folders.get(metadata?.projectId ?? "")
      )?.[0] ?? null,
    // The time advances on each step of a turn.
    acted: state?.updateTime ?? null,
  }));
}

type Models = NonNullable<DataFleetSessions["models"]>;

// Claude Code lists no models. These are the aliases its `--model` takes, each for the
// latest model of its name.
const CLAUDE_CODE_MODELS = [
  { id: "opus", name: "Opus" },
  { id: "fable", name: "Fable" },
  { id: "sonnet", name: "Sonnet" },
  { id: "haiku", name: "Haiku" },
];

/** The models each harness on this machine offers a new session, as it names them. */
async function offeredModels(): Promise<Models> {
  const env = launchEnvironment();
  const installed = (name: string) => Bun.which(name, { PATH: env["PATH"] ?? "" });
  const models: Models = {};
  if (installed("claude")) models["claude-code"] = CLAUDE_CODE_MODELS;
  if (isFile(CODEX.binary)) {
    const { data } = await withCodex(homedir(), env, (request) =>
      request("model/list", {}),
    );
    models["codex"] = (data as { id: string; displayName: string }[]).map(
      ({ id, displayName }) => ({ id, name: displayName }),
    );
  }
  // One line each, its id and name apart by a tab. It asks Google's server, and prints none
  // offline.
  if (installed("agy"))
    models["antigravity"] = run(["agy", "models"], env)
      .stdout.split("\n")
      .flatMap((line) => {
        const [id, name] = line.split("\t");
        return id && name ? [{ id, name }] : [];
      });
  return models;
}

/** Every running session, in the harnesses' order and then by name. */
async function runningSessions(): Promise<readonly Session[]> {
  const env = launchEnvironment();
  const found = [
    ...(await claudeCodeSessions(env)),
    ...(await codexSessions(env)),
    ...(await antigravitySessions()),
  ];
  const by = ({ harness, name, session }: Session) =>
    [harness, name.toLowerCase(), session].join("\0");
  return found.sort((a, b) => (by(a) < by(b) ? -1 : 1));
}

async function list(): Promise<void> {
  const own = ownSessions();
  const sessions = (await runningSessions()).filter(({ session }) => !own.has(session));
  console.log(JSON.stringify({ sessions }, null, 2));
}

/** What a session's agent named with `leaf session set`, as `leaf session list` prints
 *  it. */
type Named = Readonly<{
  session: string;
  worktrees: readonly string[];
  branches: readonly Readonly<{ repository: string; branch: string }>[];
}>;

/** Where to read what a session working in `cwd` has changed, given what its agent
 *  named. */
function placesOf(cwd: string | null, named: Named | undefined): readonly Place[] {
  if (named)
    return [
      ...named.worktrees.map((directory) => ({ directory, branch: null })),
      ...named.branches.map(({ repository, branch }) => ({
        directory: repository,
        branch,
      })),
    ];
  // A directory that has gone isn't in the repository around it.
  if (!cwd || !isDirectory(cwd)) return [];
  for (let at = canonical(cwd); ; at = dirname(at)) {
    if (existsSync(join(at, ".git"))) return [{ directory: at, branch: null }];
    if (at === dirname(at)) return [];
  }
}

/** Keep the Fleet page at `page`'s list of sessions until a later watcher takes over,
 *  calling `pause` between readings. */
export async function watch(
  page: string,
  pause: () => Promise<unknown> = () => Bun.sleep(POLL),
): Promise<void> {
  // The file naming the process that keeps the page's list. A later watcher takes over
  // rather than exiting, since this one may run an older copy of this script.
  const keeper = pageRecord("fleet-sessions", page, ".pid");
  const mine = String(process.pid);
  mkdirSync(dirname(keeper), { recursive: true });
  writeFileSync(keeper, mine);
  let acted = new Map<string, Session["acted"]>();
  let named = new Map<string, Named>();
  const changes = new Changes();
  let held: DataFleetSessions | undefined;
  let models: Models = {};
  let listed = "";
  let every: NonNullable<DataFleetSessions["pages"]> = [];
  let readings = 0;
  const update = async () => {
    if (readings++ % MODELS_EVERY === 0) models = await offeredModels();
    const { own: fleet, pages } = fleetListing(page);
    // Reading each page's log takes a second or more, and a page that ended keeps its own.
    const now = JSON.stringify(pages.map((one) => [one.page_key, one.title]));
    if (now !== listed)
      every = (
        JSON.parse(leaf(["page", "list", "--all"])).pages as Readonly<{
          page: string;
          page_key: string;
          title: string;
          past_titles: string[];
          claim_session: string | null;
          session_cwd: string | null;
        }>[]
      )
        .filter((one) => one.page_key !== fleet.page_key)
        .map((one) => ({
          page_key: one.page_key,
          page: one.page,
          titles: [one.title, ...one.past_titles],
          session: one.claim_session,
          cwd: one.session_cwd,
        }));
    listed = now;
    // Before the harnesses' lists, which then hold each of these that still runs.
    const rows = await sessionsWithRows(fleet.local_url);
    const sessions = await runningSessions();
    const moved = sessions.filter(
      ({ session, acted: at }) =>
        at === "busy" || !acted.has(session) || at !== acted.get(session),
    );
    if (moved.length) {
      const listed: readonly Named[] = JSON.parse(leaf(["session", "list"])).sessions;
      named = new Map(listed.map((entry) => [entry.session, entry]));
    }
    const where = new Map(
      sessions.map(({ session, cwd }) => [session, placesOf(cwd, named.get(session))]),
    );
    const sharing = Map.groupBy([...where.values()].flat(), placeKey);
    const found = changes.read(
      [...where.values()].flat(),
      new Set(moved.flatMap(({ session }) => where.get(session)!.map(placeKey))),
    );
    const own = ownSessions();
    const value: DataFleetSessions = {
      agent: sessions.find(({ session }) => own.has(session))?.session ?? null,
      sessions: sessions.map(({ acted: _, ...session }) => ({
        ...session,
        changes: where
          .get(session.session)!
          .filter(
            (place) =>
              named.has(session.session) || sharing.get(placeKey(place))!.length === 1,
          )
          .flatMap((place) => found.get(placeKey(place)) ?? []),
      })),
      pages: every,
      models,
    };
    if (!Bun.deepEquals(held, value)) setData(page, SESSIONS, JSON.stringify(value));
    held = value;
    const settled = rows.filter(
      (row) =>
        !sessions.some(({ session }) => session === row) ||
        pages.some(
          ({ claim_session, local_url }) => claim_session === row && local_url !== null,
        ),
    );
    if (settled.length) await dropRows({ page, url: fleet.local_url }, settled);
    // Last, so that the reading after a failed one still finds what moved before it.
    acted = new Map(sessions.map(({ session, acted: at }) => [session, at]));
  };
  // None until a reading works, so that a wrong page or a harness signed out shows at once.
  let retries = 0;
  while (readFileSync(keeper, "utf8") === mine) {
    try {
      await update();
      retries = RETRIES;
    } catch (error) {
      if (!(error instanceof FleetError) || retries-- === 0) throw error;
    }
    await pause();
  }
  console.log("A later `sessions.ts watch` keeps this page's list now.");
}

type Send = (session: string, text: string, env: Environment) => Promise<string>;

/** Write `text` into the Unix socket at `path`. */
function writeSocket(path: string, text: string): Promise<void> {
  const { promise, resolve, reject } = Promise.withResolvers<void>();
  const socket = connect(path);
  socket.setTimeout(5000, () => reject(new Error("it didn't answer")));
  socket.on("error", reject);
  socket.end(text, () => resolve());
  return promise.finally(() => socket.destroy());
}

const sendClaudeCode: Send = async (session, text, env) => {
  const entry = claudeAgents(env, "--all").find((item) => item.sessionId === session);
  if (!entry) throw new FleetError(`\`claude agents\` lists no session ${session}`);
  const { pid } = entry;
  if (!pid) {
    if (entry.kind !== "background")
      throw new FleetError(`\`claude agents\` names no process for session ${session}`);
    succeeded(
      "claude --bg --resume",
      run(["claude", "--bg", "--resume", session, "--", text], env),
    );
    return "Woke the background job, whose worker had retired, with the message.";
  }
  // Each session's record in Claude Code's registry names its socket, and the key beside
  // it the token the socket takes. The frame names the session, so a socket that has
  // passed to another one drops it.
  try {
    const registry = claudeCodeRegistry();
    const key = readdirSync(registry).find(
      (name) => name.startsWith(`${pid}.`) && name.endsWith(".key"),
    );
    if (!key) throw new Error("it has no key");
    const { peerToken } = JSON.parse(readFileSync(join(registry, key), "utf8"));
    const frames = [
      { type: "auth", token: peerToken },
      {
        type: "user",
        session_id: session,
        message: { role: "user", content: text },
      },
    ];
    await writeSocket(
      claudeCodeRecord(pid).messagingSocketPath,
      frames.map((frame) => `${JSON.stringify(frame)}\n`).join(""),
    );
  } catch (error) {
    throw new FleetError(
      `Claude Code's messaging socket for session ${session} didn't take the message: ` +
        message(error),
    );
  }
  return "Put the message into the session's messaging socket.";
};

const sendCodex: Send = async (session, text, env) => {
  queueCodex(session, text, env);
  return "Queued the message, which the chat takes once its current turn ends.";
};

const sendAntigravity: Send = async (session, text, env) => {
  const endpoint = antigravityEndpoint();
  // `send-message` succeeds for a conversation the app doesn't have.
  try {
    await antigravityCall(endpoint, "GetConversation", { conversationId: session });
  } catch (error) {
    throw new FleetError(
      `Couldn't find conversation ${session} to send to: ${message(error)}`,
    );
  }
  const sent = run(
    ["agy", "agentapi", "send-message", "--title=Fleet", "--", session, text],
    {
      ...env,
      ANTIGRAVITY_LS_ADDRESS: endpoint.address,
      ANTIGRAVITY_CSRF_TOKEN: endpoint.token,
    },
  );
  succeeded("agy agentapi send-message", {
    status: sent.status,
    stdout: withoutToken(sent.stdout, endpoint),
    stderr: withoutToken(sent.stderr, endpoint),
  });
  return "Sent the message into the conversation.";
};

const SENDERS = new Map([
  ["claude-code", sendClaudeCode],
  ["codex", sendCodex],
  ["antigravity", sendAntigravity],
]);

/** Send standard input into a session, and print how that went. */
export async function send(harness: string, session: string): Promise<number> {
  const text = (await Bun.stdin.text()).trim();
  let result;
  try {
    if (!text) throw new FleetError("the message on standard input is empty");
    const sender = SENDERS.get(harness);
    if (!sender) throw new FleetError(`Fleet can't message a session of ${harness}`);
    result = { ok: true, sent: await sender(session, text, launchEnvironment()) };
  } catch (error) {
    if (!(error instanceof FleetError)) throw error;
    result = { ok: false, error: error.message };
  }
  const { ok, ...said } = result;
  console.log(JSON.stringify({ ok, harness, session_id: session, ...said }));
  return ok ? 0 : 1;
}

export function main(args: readonly string[]): Promise<number | void> {
  if (args.includes("--help") || args.includes("-h")) {
    console.log(USAGE);
    return Promise.resolve();
  }
  const [command, first, second] = args;
  if (command === "list" && args.length === 1) return list();
  if (command === "watch" && first && args.length === 2)
    return watch(canonical(expandHome(first)));
  if (command === "send" && first && second && args.length === 3)
    return send(first, second);
  misused(USAGE, "it takes one of the commands above");
}

if (import.meta.main) await runCommand(() => main(process.argv.slice(2)));
