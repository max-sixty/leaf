/**
 * Leaf sidecar for Antigravity Desktop App:
 * 1. Publishes the live Language Server endpoint (`antigravity-app@66.json`,
 *    mode 0600) so sandboxed Desktop App MCP calls inherit it.
 * 2. Serves an auxiliary-pane Web UI (`SIDECAR_UI_ENTRYPOINT_AUX_PANE`) listing
 *    live Leaf pages from `bin/leaf page list`, with On Me counts, unread thread
 *    counts, and one-click Open / Copy URL actions.
 */
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { Response, SidecarApp } from "sidecar_sdk";
import { readSessionPages, writeAppEndpoint } from "./state.mjs";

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
