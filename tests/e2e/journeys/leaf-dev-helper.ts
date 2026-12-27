/** `test` with a `leafDev` fixture that runs `leaf-dev` commands beside a browser. */
import { test as base } from "../harness/fixtures.ts";
import { type LeafDevProcess, spawnLeafDev } from "../harness/leaf-dev.ts";

export { expect } from "../harness/fixtures.ts";

type LeafDev = (args: readonly string[]) => LeafDevProcess;

export const test = base.extend<{ leafDev: LeafDev }>({
  leafDev: async ({ isolatedSession }, use) => {
    const started: LeafDevProcess[] = [];
    await use((args) => {
      const run = spawnLeafDev(args, isolatedSession.env);
      started.push(run);
      return run;
    });
    for (const run of started) await run.stop();
  },
  // The watched browser closes before `serve` ends, so taking `leafDev` here keeps a
  // preview serving until its tabs have closed.
  serve: async ({ serve, leafDev: _leafDev }, use) => use(serve),
});
