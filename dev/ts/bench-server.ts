/**
 * Entry point for in-process Bun server microbenchmarks (`--cpu` or `--count`).
 *
 * In `--count` mode, enables Bun's V8-compatible basic-block coverage
 * (`Profiler.startPreciseCoverage`) BEFORE importing `server/` so every module and
 * function compiled on load is instrumented, yielding host-speed-independent block
 * counts and per-function hottest-block counts alongside `--cpu`'s uninstrumented
 * microsecond `process.cpuUsage()` timings.
 */
import inspector from "node:inspector";

interface CoverageRange {
  readonly startOffset: number;
  readonly endOffset: number;
  readonly count: number;
}

interface FunctionCoverage {
  readonly functionName: string;
  readonly ranges: ReadonlyArray<CoverageRange>;
}

interface ScriptCoverage {
  readonly url: string;
  readonly functions: ReadonlyArray<FunctionCoverage>;
}

export interface CoverageSession {
  readonly take: () => Promise<ReadonlyArray<ScriptCoverage>>;
  readonly close: () => Promise<void>;
}

const openCoverage = async (): Promise<CoverageSession> => {
  const session = new inspector.Session();
  session.connect();
  const post = <T = unknown>(
    method: string,
    params?: Record<string, unknown>,
  ): Promise<T> =>
    new Promise((resolve, reject) => {
      session.post(method, params, (err, result) => {
        if (err !== null) reject(err);
        else resolve(result as T);
      });
    });
  await post("Profiler.enable");
  await post("Profiler.startPreciseCoverage", { callCount: true, detailed: true });
  return {
    take: async () =>
      (
        await post<{ readonly result: ReadonlyArray<ScriptCoverage> }>(
          "Profiler.takePreciseCoverage",
        )
      ).result,
    close: async () => {
      await post("Profiler.stopPreciseCoverage");
      session.disconnect();
    },
  };
};

const mode = process.argv[2];
if (mode !== "--cpu" && mode !== "--count") {
  process.stderr.write("usage: bench-server.ts --cpu | --count\n");
  process.exit(2);
}

const coverage = mode === "--count" ? await openCoverage() : null;
const { runCpuMode, runCountMode } = await import("./lib/bench-server.ts");
const plan = JSON.parse(await Bun.stdin.text());
try {
  const result =
    coverage !== null ? await runCountMode(plan, coverage) : await runCpuMode(plan);
  process.stdout.write(`${JSON.stringify(result)}\n`);
} finally {
  if (coverage !== null) {
    await coverage.close();
  }
}
