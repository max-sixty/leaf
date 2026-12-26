/** What Leaf itself does, and its server and connection. */
import { startServer } from "../../harness/serve.ts";
import type { Arrival } from "../matrix.ts";

/** Servers an arrival started, for the spec to stop. */
export const RESTARTED: (() => Promise<void>)[] = [];

export const LEAF: readonly Arrival[] = [
  { name: "nothing", from: "nobody", land: async () => {} },
  {
    name: "signal lost and back",
    from: "leaf",
    async land({ page }) {
      await page.context().setOffline(true);
      await page.waitForTimeout(1500);
      await page.context().setOffline(false);
    },
  },
  {
    name: "server restarts",
    from: "leaf",
    async land({ served, env, page }) {
      await served.stop();
      await page.waitForTimeout(1500);
      const next = await startServer(
        served.pageDir,
        env,
        "temporary",
        Number(new URL(served.baseUrl).port),
      );
      RESTARTED.push(next.stop);
      // A machine keeps its access key over a restart, while the harness gives each
      // server its own, so the page's browser takes the new one.
      await page.request.get(next.baseUrl);
    },
  },
];
