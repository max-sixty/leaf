/**
 * Dedicated Bun Worker thread watching for host VM freezes (`container_stalled`)
 * and main-thread event-loop hangs (`container_unresponsive`).
 */
import * as fs from "node:fs";

export const DEFAULT_TICK_MS = 1_000;
const USER_HZ = 100;
const PRESSURE_KINDS = ["cpu", "io", "memory"] as const;

interface CounterSnapshot {
  readonly cpu?: number | undefined;
  readonly steal?: number | undefined;
  readonly pressure?:
    | Readonly<Partial<Record<(typeof PRESSURE_KINDS)[number], number>>>
    | undefined;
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
  clkTck = USER_HZ,
): { readonly cpu: number; readonly steal: number } | undefined => {
  const parts = statText.split("\n", 1)[0]?.trim().split(/\s+/);
  if (!parts || parts.length < 9) return undefined;
  const ticks = parts.slice(1, 9).map((v) => Number.parseInt(v, 10));
  if (ticks.some((n) => !Number.isFinite(n))) return undefined;
  const tickMs = 1_000 / clkTck;
  const [user, nice, system, , , irq, softirq, steal] = ticks as [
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
export const parseProcPressure = (text: string): number | undefined => {
  const some = text.split("\n", 1)[0];
  const idx = some ? some.lastIndexOf("total=") : -1;
  if (idx < 0) return undefined;
  const micros = Number.parseInt(some!.slice(idx + 6), 10);
  return Number.isFinite(micros) ? micros / 1_000 : undefined;
};

/** Parse `/proc/meminfo` into memory currently in use (`MemTotal - MemAvailable`) in MiB. */
export const parseProcMeminfo = (text: string): number | undefined => {
  let total: number | undefined;
  let available: number | undefined;
  for (const line of text.split("\n")) {
    const colon = line.indexOf(":");
    if (colon < 0) continue;
    const key = line.slice(0, colon);
    if (key !== "MemTotal" && key !== "MemAvailable") continue;
    const value = Number.parseInt(
      line
        .slice(colon + 1)
        .trim()
        .split(/\s+/, 1)[0] ?? "",
      10,
    );
    if (!Number.isFinite(value)) continue;
    if (key === "MemTotal") total = value;
    else available = value;
  }
  return total !== undefined && available !== undefined
    ? (total - available) / 1_024
    : undefined;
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
  for (const kind of PRESSURE_KINDS) {
    const b = before.pressure?.[kind];
    const a = after.pressure?.[kind];
    if (b !== undefined && a !== undefined) pressure[kind] = Math.round(a - b);
  }
  if (Object.keys(pressure).length > 0) fields["pressureMs"] = pressure;
  if (after.memory !== undefined) fields["memoryMiB"] = Math.round(after.memory);
  return fields;
};

const readProcFile = (filePath: string): string | undefined => {
  try {
    return fs.readFileSync(filePath, "utf8");
  } catch {
    return undefined;
  }
};

const readCounters = (): CounterSnapshot => {
  const stat = readProcFile("/proc/stat");
  const cpuParsed = stat !== undefined ? parseProcStat(stat) : undefined;
  const pressure: Partial<Record<(typeof PRESSURE_KINDS)[number], number>> = {};
  for (const kind of PRESSURE_KINDS) {
    const raw = readProcFile(`/proc/pressure/${kind}`);
    const parsed = raw !== undefined ? parseProcPressure(raw) : undefined;
    if (parsed !== undefined) pressure[kind] = parsed;
  }
  const mem = readProcFile("/proc/meminfo");
  return {
    cpu: cpuParsed?.cpu,
    steal: cpuParsed?.steal,
    pressure,
    memory: mem !== undefined ? parseProcMeminfo(mem) : undefined,
  };
};

interface PendingHealthCheck {
  readonly startedAt: number;
  readonly controller: AbortController;
  settled: boolean;
}

const startHealthCheck = (port: number): PendingHealthCheck => {
  const controller = new AbortController();
  const state: PendingHealthCheck = {
    startedAt: performance.now(),
    controller,
    settled: false,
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
    .catch(() => {
      if (!controller.signal.aborted) state.settled = true;
    });
  return state;
};

interface WorkerSelf {
  postMessage(message: unknown): void;
  onmessage: ((event: MessageEvent<WatchStartMessage>) => void) | null;
}

const runWatchdog = (worker: WorkerSelf, port: number, tickMs: number): void => {
  let before = readCounters();
  let check: PendingHealthCheck | null = null;
  let reported = false;
  let dueAt = performance.now() + tickMs;

  const scheduleNext = () => {
    setTimeout(onTick, Math.max(0, dueAt - performance.now()));
  };

  const onTick = () => {
    const now = performance.now();
    const after = readCounters();
    const lateMs = now - dueAt;
    dueAt = now + tickMs;

    if (lateMs >= tickMs) {
      worker.postMessage({
        event: "container_stalled",
        fields: { stalledMs: Math.round(lateMs), ...spentCounters(before, after) },
      } satisfies StallRecord);
      check?.controller.abort();
      check = null;
    } else if (check?.settled) {
      check = null;
    } else if (check !== null && !reported) {
      worker.postMessage({
        event: "container_unresponsive",
        fields: {
          durationMs: Math.round(now - check.startedAt),
          ...spentCounters(before, after),
        },
      } satisfies StallRecord);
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

if (!Bun.isMainThread) {
  const candidate = (globalThis as { self?: Partial<WorkerSelf> }).self;
  if (candidate !== undefined && typeof candidate.postMessage === "function") {
    const worker = candidate as WorkerSelf;
    worker.onmessage = (event: MessageEvent<WatchStartMessage>) => {
      if (event.data?.type === "start") {
        runWatchdog(worker, event.data.port, event.data.tickMs ?? DEFAULT_TICK_MS);
      }
    };
  }
}
