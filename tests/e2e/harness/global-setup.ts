/** Before Playwright runs, compile stale `.js` siblings of browser and in-page `.ts`
 *  sources, as `pytest_configure`'s `ensure_typescript()` does, and join the browser
 *  runtime's modules (`server/platform/join-runtime.ts`), so that a page loads the few
 *  files an installed copy serves rather than some 400. */
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { leafBun } from "./leaf-host.ts";
import { REPO_ROOT } from "./session.ts";

const JOINED = path.join(REPO_ROOT, "dist", "kernel");

export default function globalSetup(): () => void {
  execFileSync(
    process.execPath,
    [path.join(REPO_ROOT, "build", "typescript.mjs"), "--ensure"],
    { cwd: REPO_ROOT, stdio: "inherit" },
  );
  fs.rmSync(JOINED, { recursive: true, force: true });
  execFileSync(leafBun(process.env), ["../server/platform/join-runtime.ts"], {
    cwd: path.join(REPO_ROOT, "browser"),
    stdio: "inherit",
  });
  return () => fs.rmSync(JOINED, { recursive: true, force: true });
}
