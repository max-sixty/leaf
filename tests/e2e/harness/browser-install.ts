/**
 * Wait for a browser install that CI setup left running in the background.
 *
 * Tend's jobs start the agent before the browsers are installed
 * (`.github/actions/setup`, input `browsers`). That setup names a directory in
 * `LEAF_BROWSERS_PENDING`, holds an exclusive `flock(2)` on its `lock` until the
 * install ends, and then writes the install's exit status to `status`. Its output
 * goes to `log`. Every browser launch in the tree waits here first: Playwright's
 * and the vitest suites' global setups, and `dev/ts/lib/browser.ts`. Where the
 * variable is unset, the wait returns at once.
 */
import { execFile } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { promisify } from "node:util";

const run = promisify(execFile);

const wait = async (directory: string): Promise<void> => {
  const lock = path.join(directory, "lock");
  const free = await run("flock", ["-n", "-s", lock, "true"]).then(
    () => true,
    () => false,
  );
  if (!free) {
    process.stderr.write(
      `Waiting for the background browser install (output: ${directory}/log)\n`,
    );
    await run("flock", ["-s", lock, "true"]);
  }
  const status = fs.readFileSync(path.join(directory, "status"), "utf8").trim();
  if (status !== "0")
    throw new Error(
      `The background browser install exited with status ${status}; ` +
        `its output is in ${directory}/log`,
    );
};

let pending: Promise<void> | undefined;

/** Resolve once the background install has succeeded; reject if it failed. */
export const browserInstall = (): Promise<void> => {
  const directory = process.env["LEAF_BROWSERS_PENDING"];
  if (!directory) return Promise.resolve();
  pending ??= wait(directory);
  return pending;
};

/** Vitest global setup for a suite that launches browsers itself. */
export const setup = browserInstall;
