/**
 * Leaf sidecar for Antigravity Desktop App:
 * 1. Publishes the live Language Server endpoint (`antigravity-app@66.json`,
 *    mode 0600) so sandboxed Desktop App MCP calls inherit it.
 * 2. Serves an auxiliary-pane Web UI (`SIDECAR_UI_ENTRYPOINT_AUX_PANE`) that
 *    embeds the current conversation's live Leaf pages from `bin/leaf page list`.
 */
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { Response, SidecarApp } from "sidecar_sdk";
import { createCodeUpdateCheck, readSessionPages, writeAppEndpoint } from "./state.mjs";

const __dirname = dirname(fileURLToPath(import.meta.url));
const STATIC = {
  "/styles.css": ["styles.css", "text/css; charset=utf-8"],
  "/app.js": ["app.js", "application/javascript; charset=utf-8"],
};

try {
  writeAppEndpoint(process.env);
} catch (error) {
  console.error(`[leaf_sidecar] failed to publish app endpoint: ${error}`);
}

const app = new SidecarApp();
const isCodeUpdated = createCodeUpdateCheck();
let exiting = false;

function exitIfCodeUpdated() {
  if (!isCodeUpdated()) return false;
  if (!exiting) {
    exiting = true;
    console.log(
      "[leaf_sidecar] sidecar backend code changed on disk; exiting for restart",
    );
    const exitNow = () => process.exit(0);
    setImmediate(() => {
      // Force exit shortly after `app.close()` so idle keep-alive sockets
      // cannot hold the stale process open; Antigravity's
      // `restart_policy: "always"` relaunches on the updated plugin directory.
      app.close().finally(exitNow);
      setTimeout(exitNow, 100).unref();
    });
  }
  return true;
}

app.page("/", () => readFileSync(join(__dirname, "index.html"), "utf-8"));

for (const [route, [file, contentType]] of Object.entries(STATIC)) {
  app.api(
    route,
    () => new Response(readFileSync(join(__dirname, file), "utf-8"), { contentType }),
    "GET",
  );
}

app.api(
  "/api/pages",
  async (data) => {
    if (exitIfCodeUpdated()) {
      return new Response(
        JSON.stringify({ error: "Leaf sidecar updated; restarting" }),
        {
          status: 503,
          contentType: "application/json",
          headers: { Connection: "close" },
        },
      );
    }
    const conv = data.conversationId || app.config.conversationId || "";
    try {
      const snap = await readSessionPages(conv);
      if (data.etag && data.etag === snap.etag) {
        return {
          conversationId: snap.conversationId,
          unchanged: true,
          etag: snap.etag,
        };
      }
      return snap;
    } catch (error) {
      return new Response(JSON.stringify({ error: String(error) }), {
        status: 502,
        contentType: "application/json",
      });
    }
  },
  "GET",
);

app.run();
