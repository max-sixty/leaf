/** Ensure compiled `.js` siblings for browser/in-page `.ts` sources are up to date
 *  before Playwright runs, matching `pytest_configure`'s `ensure_typescript()`. */
import { execFileSync } from "node:child_process";
import path from "node:path";
import { REPO_ROOT } from "./session.ts";

export default function globalSetup(): void {
  execFileSync(
    process.execPath,
    [path.join(REPO_ROOT, "build", "typescript.mjs"), "--ensure"],
    { cwd: REPO_ROOT, stdio: "inherit" },
  );
}
