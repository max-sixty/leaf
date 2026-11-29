/**
 * Leaf sidecar for Antigravity Desktop App:
 * 1. Publishes the live Language Server endpoint (`antigravity-app@65.json`,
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
const reportedOrigins = new Set();

function publishEndpoint() {
  try {
    writeAppEndpoint(process.env, { frameAncestors: [...reportedOrigins] });
  } catch (error) {
    console.error(`[leaf_sidecar] failed to publish app endpoint: ${error}`);
  }
}

publishEndpoint();

const app = new SidecarApp();

app.page("/", () => readFileSync(join(__dirname, "index.html"), "utf-8"));

for (const [route, [file, contentType]] of Object.entries(STATIC)) {
  app.api(
    route,
    () => new Response(readFileSync(join(__dirname, file), "utf-8"), { contentType }),
    "GET",
  );
}

// POST so `sidecar_sdk` authenticates the caller with `ANTIGRAVITY_SIDECAR_UI_TOKEN`;
// Leaf's Python server validates each origin when building `frame-ancestors`.
app.api(
  "/api/origins",
  (data) => {
    const incoming = Array.isArray(data.origins) ? data.origins : [];
    let changed = false;
    for (const raw of incoming) {
      if (typeof raw !== "string") continue;
      const trimmed = raw.trim();
      if (trimmed && trimmed !== "null" && !reportedOrigins.has(trimmed)) {
        reportedOrigins.add(trimmed);
        changed = true;
      }
    }
    if (changed) publishEndpoint();
    return { ok: true };
  },
  "POST",
);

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
