/**
 * Main-thread CPU clocks for `leaf-dev bench`: Chromium's CDP task-duration counter
 * in thread ticks, and for Firefox the OS's count of a thread's CPU time,
 * `libproc`'s on macOS and the scheduler's on Linux.
 */
import fs from "node:fs";
import { BunServices } from "@effect/platform-bun";
import { Effect, Layer } from "effect";
import type * as Playwright from "playwright-core";
import { Posix } from "../../../../server/platform/posix.ts";
import {
  listProcesses,
  ProcessInfo,
} from "../../../../server/platform/process-info.ts";

// How long `pageProcess` spins a page's main thread to find its process, and how many
// times it tries.
const SPIN_MS = 30;
const SPIN_TRIES = 10;

// `proc_pidinfo`'s flavors for a process's threads and one thread's times, in
// `sys/proc_info.h`.
const PROC_PIDLISTTHREADS = 6;
const PROC_PIDTHREADINFO = 5;
const PROC_THREADINFO_SIZE = 112;

const posix = Effect.runSync(Posix.pipe(Effect.provide(Posix.layer)));

/**
 * The main thread's CPU so far in process `pid`, in ms, as the OS counts it, or 0
 * where the process has gone. On Linux the main thread's id is the process's, and
 * the first field of its `schedstat` is its time on a CPU in ns; on macOS a process
 * lists its main thread first.
 */
export const mainThreadMs = (pid: number): number => {
  if (process.platform === "linux") {
    try {
      const schedstat = fs.readFileSync(`/proc/${pid}/task/${pid}/schedstat`, "utf8");
      return Number.parseInt(schedstat, 10) / 1e6;
    } catch {
      return 0;
    }
  }
  const darwin = posix.darwin!;
  const threadBuf = new Uint8Array(8);
  const listed = darwin.procPidInfo(pid, PROC_PIDLISTTHREADS, 0n, threadBuf);
  if (listed <= 0) return 0;
  const tid = new DataView(threadBuf.buffer).getBigUint64(0, true);
  const timesBuf = new Uint8Array(PROC_THREADINFO_SIZE);
  const read = darwin.procPidInfo(pid, PROC_PIDTHREADINFO, tid, timesBuf);
  if (read <= 0) return 0;
  const view = new DataView(timesBuf.buffer);
  const user = view.getBigUint64(0, true);
  const system = view.getBigUint64(8, true);
  return Number(user + system) / 1e6;
};

/** Each Firefox content process under this one, whose command line ends in `tab`. */
const contentProcesses = async (): Promise<Array<number>> => {
  const rows = await Effect.runPromise(
    listProcesses.pipe(
      Effect.provide(ProcessInfo.layer.pipe(Layer.provide(BunServices.layer))),
    ),
  );
  const under = (parent: number): typeof rows =>
    rows
      .filter((row) => row.ppid === parent)
      .flatMap((row) => [row, ...under(row.pid)]);
  return under(process.pid)
    .filter(({ argv }) => argv.join(" ").trim().split(/\s+/).at(-1) === "tab")
    .map(({ pid }) => pid);
};

const pageProcess = async (page: Playwright.Page): Promise<number> => {
  let contrasts: Array<readonly [pid: number, ms: number]> = [];
  for (let attempt = 0; attempt < SPIN_TRIES; attempt++) {
    const pids = await contentProcesses();
    const times = () => pids.map(mainThreadMs);
    const ahead = times();
    await page.evaluate(function benchSpin(ms: number) {
      const end = performance.now() + ms;
      while (performance.now() < end);
    }, SPIN_MS);
    const spun = times();
    await Bun.sleep(SPIN_MS);
    const after = times();
    contrasts = pids
      .map((pid, i) => [pid, 2 * spun[i]! - ahead[i]! - after[i]!] as const)
      .sort((a, b) => b[1] - a[1]);
    const [first, second] = contrasts;
    if (first && first[1] >= Math.max(SPIN_MS / 2, 2 * (second?.[1] ?? 0))) {
      return first[0];
    }
  }
  throw new Error(
    `No content process followed the page's spins in ${SPIN_TRIES} tries (the ` +
      `last's contrasts, in ms by process: ${JSON.stringify(contrasts)}), so the clock can't tell ` +
      "which holds the page. Run it again on a quieter host.",
  );
};

export interface MainThreadClock {
  readonly read: () => Promise<number>;
  readonly confirm?: () => Promise<void>;
}

/**
 * Open a main-thread CPU clock on the blank `page`: in Chromium the renderer's own
 * count of its tasks in thread ticks, and in Firefox the OS's count of its content
 * process's main thread.
 */
export const openMainThreadClock = async (
  engine: string,
  page: Playwright.Page,
): Promise<MainThreadClock> => {
  if (engine === "chromium") {
    const cdp = await page.context().newCDPSession(page);
    await cdp.send("Performance.enable", { timeDomain: "threadTicks" });
    return {
      read: async () => {
        const { metrics } = await cdp.send("Performance.getMetrics");
        return metrics.find((m) => m.name === "TaskDuration")!.value * 1000;
      },
    };
  }

  const holder = await pageProcess(page);
  let start = 0;
  let last = 0;
  return {
    read: async () => {
      if (page.url() === "about:blank") {
        start = mainThreadMs(holder);
        return 0;
      }
      last = Math.max(last, mainThreadMs(holder) - start);
      return last;
    },
    confirm: async () => {
      const now = await pageProcess(page);
      if (now !== holder) {
        throw new Error(
          `The page's spins pointed to content process ${holder} while it ` +
            `was blank and to ${now} once it loaded. Either the page moved or a ` +
            "busy process misled one of them, so the clock can't tell which " +
            "process holds the page. Run it again.",
        );
      }
    },
  };
};
