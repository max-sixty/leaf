/**
 * Antigravity Desktop App endpoint publisher and canonical Leaf page-list reader
 * for the Leaf sidecar (`main.mjs`). Zero external dependencies so Node tests run
 * it directly without `sidecar_sdk`.
 *
 * Page liveness, `server.lock` kernel leases, `state.Record` format isolation, and
 * `claim_is_active` stay in their canonical home in Python (`leaf page list`).
 */
import { execFile } from "node:child_process";
import { createHash } from "node:crypto";
import { chmodSync, mkdirSync, renameSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { basename, dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const __dirname = dirname(fileURLToPath(import.meta.url));
const DEFAULT_LAUNCHER = join(__dirname, "..", "..", "bin", "leaf");
const APP_ENDPOINT_SINCE = 65;
const APP_ENDPOINT_FORMAT = `leaf-antigravity-app/${APP_ENDPOINT_SINCE}`;
const APP_ENDPOINT_FILE = `antigravity-app@${APP_ENDPOINT_SINCE}.json`;

export function resolveStateHome(env = process.env) {
  const root = env.XDG_STATE_HOME || join(homedir(), ".local", "state");
  return join(root, "leaf");
}

function inferAppDataDir(env) {
  if (env.ANTIGRAVITY_APP_DATA_DIR) return env.ANTIGRAVITY_APP_DATA_DIR;
  const dataDir = env.ANTIGRAVITY_EXECUTABLE_DATA_DIR;
  if (!dataDir) return "";
  for (let cur = dataDir; cur !== dirname(cur); cur = dirname(cur)) {
    if (basename(cur) === "sidecar_data") return dirname(cur);
  }
  return "";
}

const FRAME_ANCESTOR_RE =
  /^[A-Za-z][A-Za-z0-9+.-]*:\/\/[^\s;,*[\]]+$|^[A-Za-z][A-Za-z0-9+.-]*:$/;

export function normalizeFrameAncestor(raw) {
  if (typeof raw !== "string") return null;
  const trimmed = raw.trim();
  if (!trimmed || trimmed === "null") return null;
  if (trimmed === "file://") return "file:";
  return FRAME_ANCESTOR_RE.test(trimmed) ? trimmed : null;
}

function collectFrameAncestors(env, extras = []) {
  const origins = new Set();
  const port = Number.parseInt(env.ANTIGRAVITY_SIDECAR_WEB_PORT || "", 10);
  if (Number.isInteger(port) && port > 0 && port <= 65535) {
    origins.add(`http://127.0.0.1:${port}`);
    origins.add(`http://localhost:${port}`);
  }
  for (const raw of Array.isArray(extras) ? extras : []) {
    const normalized = normalizeFrameAncestor(raw);
    if (normalized) origins.add(normalized);
  }
  return [...origins].sort();
}

/**
 * Atomically publish this Antigravity Desktop App Language Server's address,
 * CSRF token, agentapi executable, PID, and exact sidecar framing origins as a
 * canonical `state.Record` (`antigravity-app@65.json`, mode 0600) so sandboxed
 * MCP tool calls inherit the matching Language Server endpoint and running page
 * servers admit only this sidecar's exact framing origins.
 */
export function writeAppEndpoint(
  env = process.env,
  { pid = process.ppid, frameAncestors = [] } = {},
) {
  const address = env.ANTIGRAVITY_LS_ADDRESS;
  if (!address || !pid || pid <= 1) return false;
  const token = env.ANTIGRAVITY_CSRF_TOKEN ?? "";
  const home = resolveStateHome(env);
  mkdirSync(home, { recursive: true, mode: 0o700 });
  try {
    chmodSync(home, 0o700);
  } catch {
    // Keep going if permissions already match.
  }
  const appData = inferAppDataDir(env);
  const ancestors = collectFrameAncestors(env, frameAncestors);
  const payload = {
    format: APP_ENDPOINT_FORMAT,
    address,
    token,
    pid,
    ...(env.ANTIGRAVITY_AGENTAPI_EXE ? { exe: env.ANTIGRAVITY_AGENTAPI_EXE } : {}),
    ...(appData ? { app_data: appData } : {}),
    ...(ancestors.length > 0 ? { frame_ancestors: ancestors } : {}),
  };
  const target = join(home, APP_ENDPOINT_FILE);
  const staged = join(home, `.${APP_ENDPOINT_FILE}.${process.pid}.tmp`);
  writeFileSync(staged, JSON.stringify(payload) + "\n", { mode: 0o600 });
  chmodSync(staged, 0o600);
  renameSync(staged, target);
  return true;
}

function loopbackEmbedUrl(rawUrl) {
  try {
    const parsed = new URL(rawUrl);
    if (parsed.protocol === "http:" && parsed.port) {
      parsed.hostname = "127.0.0.1";
      return parsed.toString();
    }
  } catch {
    // Keep original URL if unparsable.
  }
  return rawUrl;
}

/**
 * Partition canonical `leaf page list` entries into live served pages belonging
 * to `conversationId` and other live served pages on this machine.
 */
export function partitionPages(rawPages, conversationId = "") {
  const pages = [];
  const otherPages = [];
  for (const item of Array.isArray(rawPages) ? rawPages : []) {
    if (!item || typeof item.url !== "string" || !item.url) continue;
    // Closed or unrowed pages carry `on_user: null` even if their server still runs.
    if (typeof item.on_user !== "number") continue;
    const entry = {
      page: String(item.page || ""),
      title: String(item.title || basename(String(item.page || ""))),
      url: item.url,
      embed_url: loopbackEmbedUrl(item.url),
      on_user: item.on_user,
      threads: {
        open: Number(item.threads?.open) || 0,
        unread: Number(item.threads?.unread) || 0,
      },
      harness: item.harness || null,
      claim_session: item.claim_session || null,
      session_name: item.session_name || null,
      session_alive: Boolean(item.session_alive),
    };
    if (conversationId && entry.claim_session === conversationId) {
      pages.push(entry);
    } else {
      otherPages.push(entry);
    }
  }
  const byTitle = (a, b) => a.title.toLowerCase().localeCompare(b.title.toLowerCase());
  pages.sort(byTitle);
  otherPages.sort(byTitle);

  const etag = createHash("sha256")
    .update(JSON.stringify({ conversationId, pages, otherPages }))
    .digest("hex")
    .slice(0, 16);

  return { conversationId: conversationId || null, pages, otherPages, etag };
}

/**
 * Query Leaf's canonical `bin/leaf page list` and partition results for
 * `conversationId`. Strips Antigravity session identity variables so the read
 * runs neutral to any session.
 */
export function readSessionPages(
  conversationId = "",
  { launcher = DEFAULT_LAUNCHER, env = process.env, timeout = 8000 } = {},
) {
  const childEnv = { ...env };
  for (const key of Object.keys(childEnv)) {
    if (
      key.startsWith("ANTIGRAVITY_") ||
      key.startsWith("CLAUDE_") ||
      key.startsWith("CODEX_")
    ) {
      delete childEnv[key];
    }
  }
  return new Promise((resolve, reject) => {
    execFile(
      launcher,
      ["page", "list"],
      { env: childEnv, encoding: "utf-8", timeout, maxBuffer: 2 * 1024 * 1024 },
      (error, stdout) => {
        if (error) {
          reject(error);
          return;
        }
        try {
          const parsed = JSON.parse(stdout);
          resolve(partitionPages(parsed?.pages || [], conversationId));
        } catch (parseError) {
          reject(parseError);
        }
      },
    );
  });
}
