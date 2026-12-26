/** Subprocess signal handling and checked execution helpers. */
import { spawn } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { REPO_ROOT } from "./repo.ts";

const spawnRunner = (
  dir: string,
  childSource: string,
  options?: { readonly detached?: boolean },
) => {
  const childScript = path.join(dir, "child.mjs");
  const runnerScript = path.join(dir, "runner.ts");
  const processModule = path.join(REPO_ROOT, "dev", "ts", "lib", "process.ts");
  const runMainModule = path.join(REPO_ROOT, "server", "platform", "run-main.ts");
  fs.writeFileSync(childScript, childSource);
  fs.writeFileSync(
    runnerScript,
    `import { BunServices } from "@effect/platform-bun";
import { Effect } from "effect";
import { runMain } from ${JSON.stringify(runMainModule)};
import { runInherited } from ${JSON.stringify(processModule)};

runInherited(process.execPath, [${JSON.stringify(childScript)}]).pipe(
  Effect.provide(BunServices.layer),
  runMain,
);
`,
  );
  fs.symlinkSync(path.join(REPO_ROOT, "node_modules"), path.join(dir, "node_modules"));
  return spawn(
    process.execPath,
    [
      "--no-install",
      "--no-env-file",
      "--config=/dev/null",
      `--tsconfig-override=${path.join(REPO_ROOT, "dev", "tsconfig.json")}`,
      runnerScript,
    ],
    {
      cwd: REPO_ROOT,
      detached: options?.detached ?? false,
      stdio: ["ignore", "pipe", "pipe"],
    },
  );
};

const waitExit = (proc: ReturnType<typeof spawn>): Promise<number | null> =>
  new Promise((resolve, reject) => {
    if (proc.exitCode !== null) return resolve(proc.exitCode);
    proc.once("exit", (exitCode) => resolve(exitCode));
    proc.once("error", reject);
  });

describe("runInherited", () => {
  it("delivers SIGINT to the child and waits for its cleanup before exiting", async () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "leaf-process-test-"));
    try {
      const ready = path.join(dir, "ready");
      const cleaned = path.join(dir, "cleaned");
      // Run in its own process group so `kill(-pid, "SIGINT")` mirrors terminal Ctrl-C.
      const proc = spawnRunner(
        dir,
        `import fs from "node:fs";
process.on("SIGINT", () => {
  setTimeout(() => {
    fs.writeFileSync(${JSON.stringify(cleaned)}, "sigint-cleanup");
    process.exit(0);
  }, 150);
});
process.on("SIGTERM", () => {
  fs.writeFileSync(${JSON.stringify(cleaned)}, "sigterm-aborted");
  process.exit(143);
});
fs.writeFileSync(${JSON.stringify(ready)}, "ready");
setInterval(() => {}, 10_000);
`,
        { detached: true },
      );

      const output: Array<string> = [];
      proc.stdout?.on("data", (d) => output.push(String(d)));
      proc.stderr?.on("data", (d) => output.push(String(d)));

      const deadline = performance.now() + 10_000;
      while (!fs.existsSync(ready)) {
        if (proc.exitCode !== null) {
          throw new Error(`runner exited early (${proc.exitCode}): ${output.join("")}`);
        }
        if (performance.now() >= deadline) {
          throw new Error(`child never became ready: ${output.join("")}`);
        }
        await Bun.sleep(25);
      }

      process.kill(-proc.pid!, "SIGINT");
      const code = await waitExit(proc);

      expect(fs.existsSync(cleaned), output.join("")).toBe(true);
      expect(fs.readFileSync(cleaned, "utf8")).toBe("sigint-cleanup");
      expect(code).toBe(130);
    } finally {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });

  it("propagates a non-zero child exit code quietly through runMain", async () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "leaf-process-exit-"));
    try {
      const proc = spawnRunner(
        dir,
        'process.stderr.write("child failed\\n"); process.exit(7);\n',
      );
      const out: Array<string> = [];
      const err: Array<string> = [];
      proc.stdout?.on("data", (d) => out.push(String(d)));
      proc.stderr?.on("data", (d) => err.push(String(d)));

      expect(await waitExit(proc)).toBe(7);
      expect(out.join("")).toBe("");
      expect(err.join("")).toBe("child failed\n");
    } finally {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });
});
