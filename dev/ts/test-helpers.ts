/** Shared Vitest temp-directory and git helpers for `dev/ts/` tests. */
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach } from "vitest";

/** Register `afterEach` cleanup and return a factory creating canonicalized temp directories. */
export const useTempDirs = (defaultPrefix: string): ((prefix?: string) => string) => {
  const dirs: Array<string> = [];
  afterEach(() => {
    for (const dir of dirs.splice(0)) {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });
  return (prefix = defaultPrefix) => {
    const dir = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), prefix)));
    dirs.push(dir);
    return dir;
  };
};

/** Run `git` synchronously in `cwd` and return trimmed UTF-8 stdout. */
export const runGit = (cwd: string, args: ReadonlyArray<string>): string =>
  execFileSync("git", args, { cwd, encoding: "utf8" }).trim();
