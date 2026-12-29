/**
 * Claude Code's background-watch transport, separate from Leaf's application.
 *
 * Calls `bin/leaf` with the arguments from the hook registration
 * (`hook --harness claude-code --if-claimed --watch`). Claude's asyncRewake
 * wakes on exit 2, which startup failures can also produce, so only a clean
 * Leaf exit with non-empty stdout becomes stderr and exit 2 here. Failures exit
 * 1 with diagnostics, which Claude Code keeps out of the conversation;
 * cancellation (`SIGTERM`/`SIGHUP`) forwards `SIGTERM` to the child and stays
 * quiet. Stands down unless `LEAF_DELIVERS === CLAUDE_PID`.
 */
import { spawn, type ChildProcess } from "node:child_process";
import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const delivers = process.env["LEAF_DELIVERS"];
if (!delivers || delivers !== process.env["CLAUDE_PID"]) {
  process.exit(0);
}

const projectRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
const launcher = path.join(projectRoot, "bin", "leaf");
const args = process.argv.slice(2);

let payload: string;
try {
  payload = readFileSync(0, "utf8");
} catch {
  payload = "";
}

let child: ChildProcess | undefined;
let cancelled = false;

const cancel = (signal: NodeJS.Signals) => {
  cancelled = true;
  if (child !== undefined) {
    child.kill("SIGTERM");
  } else {
    process.exit(128 + (signal === "SIGHUP" ? 1 : 15));
  }
};

process.on("SIGTERM", () => cancel("SIGTERM"));
process.on("SIGHUP", () => cancel("SIGHUP"));

try {
  child = spawn(launcher, args, { stdio: ["pipe", "pipe", "pipe"] });
} catch (error) {
  process.stderr.write(`Leaf watch could not start: ${String(error)}\n`);
  process.exit(1);
}

let woke = "";
let errors = "";
child.stdout?.setEncoding("utf8");
child.stderr?.setEncoding("utf8");
child.stdout?.on("data", (chunk: string) => {
  woke += chunk;
});
child.stderr?.on("data", (chunk: string) => {
  errors += chunk;
});
child.on("error", (error) => {
  process.stderr.write(`Leaf watch could not start: ${error.message}\n`);
  process.exit(1);
});
child.on("close", (code, signal) => {
  if (
    cancelled ||
    signal === "SIGHUP" ||
    signal === "SIGTERM" ||
    code === 129 ||
    code === 143
  ) {
    process.exit(0);
  }
  if (code !== 0) {
    const message = `Leaf watch failed (exit ${code ?? "null"}): ${errors}`.trimEnd();
    process.stderr.write(`${message}\n`, () => process.exit(1));
  } else if (woke.trim().length > 0) {
    process.stderr.write(woke, () => process.exit(2));
  } else {
    process.exit(0);
  }
});

child.stdin?.on("error", () => {});
child.stdin?.end(payload);
