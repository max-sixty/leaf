/**
 * Dedicated Bun Worker thread watching for host VM freezes (`container_stalled`)
 * and main-thread event-loop hangs (`container_unresponsive`).
 *
 * Runs on an OS thread independent of the HTTP server's JS event loop so an
 * unresponsive main thread still fires this worker's tick on schedule, while a
 * paused container VM delays both threads and surfaces as `container_stalled`.
 */
import * as fs from "node:fs";

export const DEFAULT_TICK_MS = 1_000;

export interface CounterSnapshot {
  readonly cpu?: number | undefined;
  readonly steal?: number | undefined;
  readonly pressureCpu?: number | undefined;
  readonly pressureMemory?: number | undefined;
  readonly pressureIo?: number | undefined;
  readonly memory?: number | undefined;
}

export interface StallRecord {
  readonly event: "container_stalled" | "container_unresponsive";
  readonly fields: Readonly<Record<string, unknown>>;
}

export interface WatchStartMessage {
  readonly type: "start";
  readonly port: number;
  readonly tickMs?: number | undefined;
}

/** Parse the aggregate `cpu` line of `/proc/stat` into cumulative busy and steal ms. */
export const parseProcStat = (
  statText: string,
  clkTck = 100,
): { readonly cpu: number; readonly steal: number } | undefined => {
  const firstLine = statText.split("\n", 1)[0];
  if (!firstLine) return undefined;
  const parts = firstLine.trim().split(/\s+/);
  if (parts.length < 9) return undefined;
  const ticks = parts.slice(1, 9).map((value) => Number.parseInt(value, 10));
  if (ticks.some((n) => !Number.isFinite(n))) return undefined;
  const tickMs = 1_000 / clkTck;
  const [user, nice, system, _idle, _iowait, irq, softirq, steal] = ticks as [
    number,
    number,
    number,
    number,
    number,
    number,
    number,
    number,
  ];
  return {
    cpu: (user + nice + system + irq + softirq) * tickMs,
    steal: steal * tickMs,
  };
};

/** Parse the `some` line of `/proc/pressure/{cpu,memory,io}` into total stall ms. */
export const parseProcPressure = (pressureText: string): number | undefined => {
  const some = pressureText.split("\n", 1)[0];
  if (!some) return undefined;
  const idx = some.lastIndexOf("total=");
  if (idx < 0) return undefined;
  const totalMicros = Number.parseInt(some.slice(idx + "total=".length), 10);
  return Number.isFinite(totalMicros) ? totalMicros / 1_000 : undefined;
};

/** Parse `/proc/meminfo` into memory currently in use (`MemTotal - MemAvailable`) in MiB. */
export const parseProcMeminfo = (meminfoText: string): number | undefined => {
  let memTotal: number | undefined;
  let memAvailable: number | undefined;
  for (const line of meminfoText.split("\n")) {
    const colon = line.indexOf(":");
    if (colon < 0) continue;
    const key = line.slice(0, colon);
    if (key !== "MemTotal" && key !== "MemAvailable") continue;
    const value = Number.parseInt(line.slice(colon + 1).trim().split(/\s+/, 1)[0] ?? "", 10);
    if (!Number.isFinite(value)) continue;
    if (key === "MemTotal") memTotal = value;
    else memAvailable = value;
  }
  if (memTotal === undefined || memAvailable === undefined) return undefined;
  return (memTotal - memAvailable) / 1_024;
};

/** Compute structured log delta fields between two kernel counter snapshots. */
export const spentCounters = (
  before: CounterSnapshot,
  after: CounterSnapshot,
): Readonly<Record<string, unknown>> => {
  const fields: Record<string, unknown> = {};
  if (before.cpu !== undefined && after.cpu !== undefined) {
    fields["cpuMs"] = Math.round(after.cpu - before.cpu);
  }
  if (before.steal !== undefined && after.steal !== undefined) {
    fields["stealMs"] = Math.round(after.steal - before.steal);
  }
  const pressure: Record<string, number> = {};
  if (before.pressureCpu !== undefined && after.pressureCpu !== undefined) {
    pressure["cpu"] = Math.round(after.pressureCpu - before.pressureCpu);
  }
  if (before.pressureIo !== undefined && after.pressureIo !== undefined) {
    pressure["io"] = Math.round(after.pressureIo - before.pressureIo);
  }
  if (before.pressureMemory !== undefined && after.pressureMemory !== undefined) {
    pressure["memory"] = Math.round(after.pressureMemory - before.pressureMemory);
  }
  if (Object.keys(pressure).length > 0) {
    fields["pressureMs"] = pressure;
  }
  if (after.memory !== undefined) {
    fields["memoryMiB"] = Math.round(after.memory);
  }
  return fields;
};

const readProcFile = (filePath: string): string | undefined => {
  try {
    return fs.readFileSync(filePath, "utf8");
  } catch {
    return undefined;
  }
};

const readClockTicksPerSecond = (): number => {
  try {
    const proc = Bun.spawnSync(["getconf", "CLK_TCK"], {
      stdin: "ignore",
      stdout: "pipe",
      stderr: "ignore",
    });
    if (proc.exitCode === 0) {
      const parsed = Number.parseInt(proc.stdout.toString().trim(), 10);
      if (Number.isFinite(parsed) && parsed > 0) return parsed;
    }
  } catch {
    // Fall back to standard Linux USER_HZ (100).
  }
  return 100;
};

const readCounters = (clkTck: number): CounterSnapshot => {
  const stat = readProcFile("/proc/stat");
  const cpuParsed = stat !== undefined ? parseProcStat(stat, clkTck) : undefined;
  const pCpu = readProcFile("/proc/pressure/cpu");
  const pMem = readProcFile("/proc/pressure/memory");
  const pIo = readProcFile("/proc/pressure/io");
  const mem = readProcFile("/proc/meminfo");
  return {
    cpu: cpuParsed?.cpu,
    steal: cpuParsed?.steal,
    pressureCpu: pCpu !== undefined ? parseProcPressure(pCpu) : undefined,
    pressureMemory: pMem !== undefined ? parseProcPressure(pMem) : undefined,
    pressureIo: pIo !== undefined ? parseProcPressure(pIo) : undefined,
    memory: mem !== undefined ? parseProcMeminfo(mem) : undefined,
  };
};

interface PendingHealthCheck {
  readonly startedAt: number;
  readonly controller: AbortController;
  settled: boolean;
  refused: boolean;
}

const startHealthCheck = (port: number): PendingHealthCheck => {
  const controller = new AbortController();
  const state: PendingHealthCheck = {
    startedAt: performance.now(),
    controller,
    settled: false,
    refused: false,
  };
  void fetch(`http://127.0.0.1:${port}/health`, {
    method: "GET",
    headers: { Connection: "close" },
    signal: controller.signal,
  })
    .then(async (response) => {
      await response.body?.cancel();
      state.settled = true;
    })
    .catch((error: unknown) => {
      if (controller.signal.aborted) return;
      state.settled = true;
      const code =
        typeof error === "object" && error !== null && "code" in error
          ? String((error as { code?: unknown }).code)
          : "";
      const msg = error instanceof Error ? error.message : String(error);
      if (
        code === "ConnectionRefused" ||
        code === "ECONNREFUSED" ||
        msg.includes("ConnectionRefused") ||
        msg.includes("ECONNREFUSED")
      ) {
        state.refused = true;
      }
    });
  return state;
};

interface WorkerSelf {
  postMessage(message: unknown): void;
  terminate?: (() => void) | undefined;
  onmessage: ((event: MessageEvent<WatchStartMessage>) => void) | null;
}

const workerSelf = (): WorkerSelf | undefined => {
  const candidate = (globalThis as { self?: Partial<WorkerSelf> }).self;
  if (candidate !== undefined && typeof candidate.postMessage === "function") {
    return candidate as WorkerSelf;
  }
  return undefined;
};

const runWatchdog = (worker: WorkerSelf, port: number, tickMs: number): void => {
  const clkTck = readClockTicksPerSecond();
  let before = readCounters(clkTck);
  let check: PendingHealthCheck | null = null;
  let reported = false;
  let dueAt = performance.now() + tickMs;

  const scheduleNext = () => {
    const waitMs = Math.max(0, dueAt - performance.now());
    setTimeout(onTick, waitMs);
  };

  const onTick = () => {
    const now = performance.now();
    const after = readCounters(clkTck);
    const lateMs = now - dueAt;
    dueAt = now + tickMs;

    if (lateMs >= tickMs) {
      const record: StallRecord = {
        event: "container_stalled",
        fields: {
          stalledMs: Math.round(lateMs),
          ...spentCounters(before, after),
        },
      };
      worker.postMessage(record);
      if (check !== null) {
        check.controller.abort();
        check = null;
      }
    } else if (check !== null && check.settled) {
      const refused = check.refused;
      check = null;
      if (refused) {
        worker.terminate?.();
        return;
      }
    } else if (check !== null && !reported) {
      const record: StallRecord = {
        event: "container_unresponsive",
        fields: {
          durationMs: Math.round(now - check.startedAt),
          ...spentCounters(before, after),
        },
      };
      worker.postMessage(record);
      reported = true;
    }

    before = after;
    if (check === null) {
      reported = false;
      check = startHealthCheck(port);
    }
    scheduleNext();
  };

  scheduleNext();
};

// Only attach Worker message listener when executing inside a Worker thread.
const activeWorker = !Bun.isMainThread ? workerSelf() : undefined;
if (activeWorker !== undefined) {
  activeWorker.onmessage = (event: MessageEvent<WatchStartMessage>) => {
    if (event.data?.type === "start") {
      runWatchdog(activeWorker, event.data.port, event.data.tickMs ?? DEFAULT_TICK_MS);
    }
  };
}
