/** The worker's end of its Leaf host (`tests/e2e/leaf-host/main.ts`), one Bun process
 *  that serves each test's page and runs the page commands `serve` needs. */
import { execFileSync, fork } from "node:child_process";
import path from "node:path";
import type {
  HostAnswer,
  HostOperation,
  HostReplyAddress,
  HostReplyOptions,
} from "../leaf-host/messages.ts";
import { LEAF, REPO_ROOT } from "./session.ts";

export interface PostedReply {
  readonly id: string;
  readonly ts: string;
}

export interface LeafHost {
  /** Run a `leaf page`, `leaf data`, or `leaf task` command and return what it prints. */
  run(args: readonly string[], env: NodeJS.ProcessEnv): Promise<string>;
  /** The page's log, as `leaf page events` reads it, in JSON. */
  events(pageDir: string, env: NodeJS.ProcessEnv): Promise<string>;
  /** The page's observations, as `readObservations` reads them, in JSON. */
  observations(
    pageDir: string,
    env: NodeJS.ProcessEnv,
  ): Promise<ReadonlyArray<Readonly<Record<string, unknown>>>>;
  /** Serve a page as `leaf server run --lifetime temporary` does. */
  serve(
    pageDir: string,
    env: NodeJS.ProcessEnv,
  ): Promise<{ readonly baseUrl: string; stop(): Promise<void> }>;
  /** Post an agent reply directly through `Thread.postReply`. */
  postReply(
    pageDir: string,
    address: HostReplyAddress,
    text: string,
    env: NodeJS.ProcessEnv,
    options?: HostReplyOptions,
  ): Promise<PostedReply>;
  /** Record a harness failure receipt directly through `Thread.failAnswer`. */
  failAnswer(
    pageDir: string,
    responds: string,
    failure: string,
    text: string,
    attempt: string,
    env: NodeJS.ProcessEnv,
  ): Promise<PostedReply>;
  /** Freeze one logged event into a delivery payload JSON string. */
  freezeEvent(
    pageDir: string,
    eventId: string,
    env: NodeJS.ProcessEnv,
  ): Promise<string>;
  /** Hold a live Codex claim and wait lease on `pageDir` until `release()` runs. */
  claimCodex(
    pageDir: string,
    env: NodeJS.ProcessEnv,
  ): Promise<{ release(): Promise<void> }>;
  dispose(): void;
}

/** The Bun that `bin/leaf` picks, which needn't be on `PATH`: the launcher starts it,
 *  and `BUN_OPTIONS` has it print its own path in place of running Leaf. */
const leafBun = (env: NodeJS.ProcessEnv): string =>
  execFileSync(LEAF, ["--root"], {
    env: { ...env, BUN_OPTIONS: "--print process.execPath" },
    encoding: "utf8",
  }).trim();

export function startLeafHost(env: NodeJS.ProcessEnv): LeafHost {
  const child = fork(path.join(REPO_ROOT, "tests", "e2e", "leaf-host", "main.ts"), {
    execPath: leafBun(env),
    execArgv: ["--no-install", "--no-env-file", "--config=/dev/null"],
    cwd: REPO_ROOT,
    env,
    // Ctrl-C reaches the terminal's whole process group, and a test it stops still has
    // its servers to stop here.
    detached: true,
  });
  const waiting = new Map<number, (answer: HostAnswer) => void>();
  let nextId = 0;
  let ended: string | undefined;
  const end = (reason: string) => {
    ended ??= reason;
    for (const [id, settle] of waiting) settle({ id, error: ended });
    waiting.clear();
  };
  child.on("error", (error) => end(`the Leaf host failed: ${error.message}`));
  child.on("exit", (code, signal) =>
    end(`the Leaf host exited (code=${code}, signal=${signal})`),
  );
  child.on("message", (message) => {
    const answer = message as HostAnswer;
    waiting.get(answer.id)?.(answer);
    waiting.delete(answer.id);
  });

  // The error is made here, after the wait, so that its stack names the caller's line.
  const ask = async (what: string, operation: HostOperation): Promise<string> => {
    const answer = await new Promise<HostAnswer>((resolve) => {
      const id = nextId++;
      if (ended !== undefined) return resolve({ id, error: ended });
      waiting.set(id, resolve);
      child.send({ ...operation, id });
    });
    if ("error" in answer) throw new Error(`${what} failed:\n${answer.error}`);
    return answer.value;
  };

  return {
    run: (args, env) => ask(`leaf ${args.join(" ")}`, { op: "run", args, env }),
    events: (pageDir, env) =>
      ask(`reading the log of ${pageDir}`, { op: "events", pageDir, env }),
    async observations(pageDir, env) {
      const raw = await ask(`reading observations of ${pageDir}`, {
        op: "observations",
        pageDir,
        env,
      });
      return JSON.parse(raw) as ReadonlyArray<Readonly<Record<string, unknown>>>;
    },
    async serve(pageDir, env) {
      const url = await ask(`serving ${pageDir}`, { op: "serve", pageDir, env });
      return {
        baseUrl: url,
        async stop() {
          await ask(`stopping ${url}`, { op: "stop", url });
        },
      };
    },
    async postReply(pageDir, address, text, env, options) {
      const raw = await ask(`posting reply on ${pageDir}`, {
        op: "postReply",
        pageDir,
        address,
        text,
        ...(options !== undefined ? { options } : {}),
        env,
      });
      return JSON.parse(raw) as PostedReply;
    },
    async failAnswer(pageDir, responds, failure, text, attempt, env) {
      const raw = await ask(`recording failure receipt on ${pageDir}`, {
        op: "failAnswer",
        pageDir,
        responds,
        failure,
        text,
        attempt,
        env,
      });
      return JSON.parse(raw) as PostedReply;
    },
    freezeEvent: (pageDir, eventId, env) =>
      ask(`freezing event ${eventId} on ${pageDir}`, {
        op: "freezeEvent",
        pageDir,
        eventId,
        env,
      }),
    async claimCodex(pageDir, env) {
      const token = await ask(`claiming ${pageDir} for Codex`, {
        op: "claimCodex",
        pageDir,
        env,
      });
      return {
        async release() {
          await ask(`releasing Codex claim on ${pageDir}`, {
            op: "releaseClaim",
            token,
          });
        },
      };
    },
    dispose() {
      child.disconnect();
    },
  };
}
