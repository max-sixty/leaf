/**
 * Runs a session's pages follower (`leaf hook … --pages`) and its watch between turns
 * (`leaf hook … --watch`) in the one process that serves the session's pages
 * (`server/pages/session-process.ts`), so that each costs its harness only a small
 * process. `bin/leaf` runs this file for both commands, and `background-watch.ts` calls
 * it for Claude Code's watch.
 *
 * It starts that process where the session has none, which is how the session's pages come
 * back after the process dies: the watch it then asks for revives them. Ending this
 * process ends what it asked for.
 *
 * Loads nothing of Leaf's but constants, since its size is paid in every session.
 */
import { spawn } from "node:child_process";
import { createHash } from "node:crypto";
import { readFileSync, readdirSync, realpathSync } from "node:fs";
import { homedir } from "node:os";
import path from "node:path";
import { HARNESS_IDENTITY_ENV_VARS } from "../../server/platform/env.ts";

const ROOT = realpathSync(path.resolve(import.meta.dirname, "../.."));
const HOME = path.join(
  process.env["XDG_STATE_HOME"] || path.join(homedir(), ".local/state"),
  "leaf",
);
/** The longest wait before asking again, where the session's process dies each time. */
const RETRY_AT_MOST_MS = 30_000;

type Ended = { exit: number; error?: string };

const sha256 = (text: string) => createHash("sha256").update(text).digest("hex");

/** Run the command in `args` with the hook's `payload`, giving `onLine` what it prints. */
export async function runInSession(
  args: ReadonlyArray<string>,
  payload: string,
  onLine: (line: string) => void,
): Promise<Ended> {
  const session = String(JSON.parse(payload).session_id ?? "");
  const key = sha256(session).slice(0, 32);
  const body = JSON.stringify({
    harness: args[args.indexOf("--harness") + 1],
    mode: args.includes("--pages") ? "pages" : "watch",
    payload: JSON.parse(payload),
    env: process.env,
  });
  const record = path.join(
    HOME,
    "sessions",
    `${key}.process.${sha256(ROOT).slice(0, 12)}`,
  );

  let drops = 0;
  // `Claims` keeps a link here for each page the session holds.
  while (filesIn(path.join(HOME, "claims", key)) > 0) {
    const asked = performance.now();
    const ended = await ask(record, body, onLine);
    if (ended) return ended;
    drops = performance.now() - asked > RETRY_AT_MOST_MS ? 0 : drops + 1;
    if (drops > 1) await sleep(Math.min(RETRY_AT_MOST_MS, 100 * 2 ** drops));
    const refused = await startProcess(session);
    if (refused) return { exit: 1, error: refused };
  }
  return { exit: 0 };
}

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

function filesIn(directory: string): number {
  try {
    return readdirSync(directory).length;
  } catch {
    return 0;
  }
}

/** How the command ended, or undefined where the session has no process to run it, or
 * the one it had went away. */
async function ask(
  record: string,
  body: string,
  onLine: (line: string) => void,
): Promise<Ended | undefined> {
  try {
    const { port, token } = JSON.parse(readFileSync(record, "utf8"));
    // Bun's own options: a follower or watch may say nothing for days, and no proxy
    // stands between two processes of one machine.
    const init: RequestInit & { timeout: false; proxy: false } = {
      method: "POST",
      headers: { authorization: `Bearer ${token}`, "content-type": "application/json" },
      body,
      timeout: false,
      proxy: false,
    };
    const response = await fetch(`http://127.0.0.1:${port}/hook`, init);
    if (response.status === 400 || response.status === 500)
      return {
        exit: 1,
        error: `Leaf's process for this session answered ${response.status}`,
      };
    if (!response.ok || !response.body) return undefined;
    const decoder = new TextDecoder();
    let text = "";
    for await (const chunk of response.body) {
      const lines = (text + decoder.decode(chunk, { stream: true })).split("\n");
      text = lines.pop() ?? "";
      for (const line of lines) {
        const frame: { out: string } | Ended = JSON.parse(line);
        if ("exit" in frame) return frame;
        onLine(frame.out);
      }
    }
  } catch {
    // No process yet, or one that died.
  }
  return undefined;
}

/** Start the session's process, and resolve why it couldn't, or nothing once it is up. A
 * shell that exits at once starts it, so that a harness ending this process's descendants
 * leaves it (`server/platform/detached.ts`, whose answer on descriptor 3 this reads). */
function startProcess(session: string): Promise<string | undefined> {
  const env = { ...process.env };
  for (const name of HARNESS_IDENTITY_ENV_VARS) delete env[name];
  const leaf = path.join(ROOT, "bin/leaf");
  const child = spawn(
    "/bin/sh",
    ["-c", '"$@" &', "leaf", leaf, "server", "_session", session, "--starter", "3"],
    { cwd: HOME, env, detached: true, stdio: ["ignore", "ignore", "ignore", "pipe"] },
  );
  return new Promise((resolve) => {
    let answer = "";
    const answered = () => {
      if (!answer.trim())
        return resolve("Leaf's process for this session did not start");
      resolve(JSON.parse(answer).error);
    };
    child.on("error", (error) => resolve(`could not start: ${error.message}`));
    child.stdio[3]?.on("data", (chunk) => (answer += chunk));
    child.stdio[3]?.on("close", answered);
  });
}

if (import.meta.main) {
  process.stdout.on("error", () => process.exit(0));
  const { error, exit } = await runInSession(
    process.argv.slice(2),
    readFileSync(0, "utf8"),
    (line) => process.stdout.write(`${line}\n`),
  );
  if (error) process.stderr.write(`${error}\n`);
  process.exitCode = exit;
}
