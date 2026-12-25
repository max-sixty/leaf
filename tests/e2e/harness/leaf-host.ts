/** The worker's end of its Leaf host (`tests/e2e/leaf-host/main.ts`), one Bun process
 *  that serves each test's page and runs the page commands `serve` needs. */
import { execFileSync, fork } from "node:child_process";
import path from "node:path";
import type { HostAnswer, HostOperation } from "../leaf-host/messages.ts";
import { LEAF, REPO_ROOT } from "./session.ts";

export interface LeafHost {
  /** Run a `leaf page` or `leaf data` command that prints one result, and return it.
   *  `page events` prints lines instead: read the log with `events`. */
  run(args: readonly string[], env: NodeJS.ProcessEnv): Promise<string>;
  /** The page's log, as `leaf page events` reads it, in JSON. */
  events(pageDir: string, env: NodeJS.ProcessEnv): Promise<string>;
  /** Serve a page as `leaf server run --lifetime temporary` does. */
  serve(
    pageDir: string,
    env: NodeJS.ProcessEnv,
  ): Promise<{ readonly baseUrl: string; stop(): Promise<void> }>;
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
    async serve(pageDir, env) {
      const url = await ask(`serving ${pageDir}`, { op: "serve", pageDir, env });
      return {
        baseUrl: url,
        async stop() {
          await ask(`stopping ${url}`, { op: "stop", url });
        },
      };
    },
    dispose() {
      child.disconnect();
    },
  };
}
