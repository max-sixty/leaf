/**
 * Promptfoo grading provider backed by an isolated Antigravity (`agy`) child.
 * Python (`antigravity_judge.py`) owns the disposable home, Seatbelt sandbox,
 * permission rules, and schema-enforced execution; this adapter gives Promptfoo
 * the custom provider contract it expects for both `llm-rubric` and `agent-rubric`.
 */
import { spawn } from "node:child_process";
import { fileURLToPath } from "node:url";

const SCRIPT = fileURLToPath(new URL("./antigravity_judge.py", import.meta.url));

function runPython(executable, config, prompt) {
  return new Promise((resolve, reject) => {
    const child = spawn(executable, [SCRIPT, JSON.stringify(config)], {
      stdio: ["pipe", "pipe", "pipe"],
    });
    let stdout = "";
    let stderr = "";
    child.stdout.setEncoding("utf8");
    child.stderr.setEncoding("utf8");
    child.stdout.on("data", (chunk) => {
      stdout += chunk;
    });
    child.stderr.on("data", (chunk) => {
      stderr += chunk;
    });
    child.on("error", reject);
    child.on("close", (code) => {
      if (code !== 0) {
        reject(new Error(`antigravity_judge exited ${code}: ${stderr || stdout}`));
        return;
      }
      try {
        resolve(JSON.parse(stdout));
      } catch (error) {
        reject(
          new Error(
            `antigravity_judge returned invalid JSON: ${error.message}\n${stdout}`,
          ),
        );
      }
    });
    child.stdin.end(prompt);
  });
}

export default class AntigravityJudge {
  constructor(options) {
    this.config = options.config;
  }

  id() {
    // Promptfoo's `agent-rubric` checks `isAgenticGradingProvider` against a fixed
    // prefix allowlist that does not yet name Antigravity.
    return "opencode:antigravity-judge";
  }

  async callApi(prompt) {
    const { pythonExecutable, ...config } = this.config;
    return await runPython(pythonExecutable, config, prompt);
  }
}
