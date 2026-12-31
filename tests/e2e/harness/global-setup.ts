/** Before Playwright runs, join the browser runtime's modules
 *  (`server/platform/join-runtime.ts`), so that a page loads the few files an
 *  installed copy serves rather than some 400. */
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { browserInstall } from "./browser-install.ts";
import { REPO_ROOT } from "./session.ts";

const JOINED = path.join(REPO_ROOT, "dist", "kernel");

export default async function globalSetup(): Promise<() => void> {
  await browserInstall();
  fs.rmSync(JOINED, { recursive: true, force: true });
  execFileSync("bun", ["../server/platform/join-runtime.ts"], {
    cwd: path.join(REPO_ROOT, "browser"),
    stdio: "inherit",
  });
  return () => fs.rmSync(JOINED, { recursive: true, force: true });
}
