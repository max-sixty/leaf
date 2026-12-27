/** `leaf-dev` run as the process a harness's runner starts, for tests of the commands
 *  themselves. It leads a process group of its own, so a signal reaches what it runs. */
import { spawn } from "node:child_process";
import path from "node:path";
import { REPO_ROOT } from "./session.ts";

export interface LeafDevProcess {
  /** The exit status, once its output has all arrived; null where a signal ended it. */
  readonly exited: Promise<number | null>;
  stdout(): string;
  /** Everything it has printed to either stream. */
  log(): string;
  /** Wait until its output matches `pattern`, and fail if it ends first. */
  said(pattern: RegExp): Promise<RegExpExecArray>;
  /** Signal its process group and wait for it to end. */
  stop(signal?: NodeJS.Signals): Promise<number | null>;
}

export function spawnLeafDev(
  args: readonly string[],
  env: NodeJS.ProcessEnv,
): LeafDevProcess {
  const child = spawn(path.join(REPO_ROOT, "dev", "leaf-dev"), args, {
    cwd: REPO_ROOT,
    env,
    detached: true,
    stdio: ["ignore", "pipe", "pipe"],
  });
  let stdout = "";
  let log = "";
  let ended = false;
  child.stdout.setEncoding("utf8").on("data", (chunk: string) => {
    stdout += chunk;
    log += chunk;
  });
  child.stderr.setEncoding("utf8").on("data", (chunk: string) => {
    log += chunk;
  });
  const exited = new Promise<number | null>((resolve, reject) => {
    child.once("error", reject);
    child.once("close", (code) => {
      ended = true;
      resolve(code);
    });
  });

  return {
    exited,
    stdout: () => stdout,
    log: () => log,
    said: (pattern) =>
      new Promise((resolve, reject) => {
        const read = () => {
          const match = pattern.exec(log);
          if (match) resolve(match);
          return match !== null;
        };
        const refuse = () =>
          read() ||
          reject(
            new Error(`leaf-dev ${args.join(" ")} never said ${pattern}:\n${log}`),
          );
        if (ended) return void refuse();
        if (read()) return;
        child.stdout.on("data", read);
        child.stderr.on("data", read);
        child.once("close", refuse);
      }),
    async stop(signal = "SIGTERM") {
      if (!ended && child.pid !== undefined) process.kill(-child.pid, signal);
      return exited;
    },
  };
}
