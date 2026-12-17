/**
 * What an experiment's Node config, provider or grader reads from `arms.py`, so model
 * ids keep their one home there (`dev/AGENTS.md`, "Experiments").
 */
import { execFileSync } from "node:child_process";
import { resolve } from "node:path";

const ROOT = resolve(import.meta.dirname, "../..");

/** The JSON that Python prints given `args`, run in `leaf_dev`'s environment. */
export function python(...args) {
  const output = execFileSync("uv", ["run", "python", ...args], {
    cwd: ROOT,
    encoding: "utf8",
    stdio: ["ignore", "pipe", "inherit"],
  });
  return JSON.parse(output);
}

export const { MODELS, JUDGE_MODELS, PYTHON } = python("-m", "leaf_dev.arms");
