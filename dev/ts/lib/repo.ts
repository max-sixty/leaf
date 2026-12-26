import { execFileSync } from "node:child_process";
import path from "node:path";

/** The checkout this file is in. */
export const REPO_ROOT = path.resolve(import.meta.dirname, "../../..");

/** The merge base of `HEAD` and `origin/main`, as `leaf_dev.arms.merge_base` reads it. */
export const mergeBase = (root: string = REPO_ROOT): string =>
  execFileSync("git", ["-C", root, "merge-base", "HEAD", "origin/main"], {
    encoding: "utf8",
  }).trim();
