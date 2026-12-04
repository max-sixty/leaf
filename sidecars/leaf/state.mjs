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
import {
  chmodSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  renameSync,
  watch,
  writeFileSync,
} from "node:fs";
import { homedir } from "node:os";
import { basename, dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const __dirname = dirname(fileURLToPath(import.meta.url));
const DEFAULT_LAUNCHER = join(__dirname, "..", "..", "bin", "leaf");
const APP_ENDPOINT_SINCE = 66;
const APP_ENDPOINT_FORMAT = `leaf-antigravity-app/${APP_ENDPOINT_SINCE}`;
const APP_ENDPOINT_FILE = `antigravity-app@${APP_ENDPOINT_SINCE}.json`;
// Minimum interval between `bin/leaf page list` refreshes during active changes
// (matching `PRESENCE_CACHE_S` and `app.js`'s `POLL_MS`), and the quiet sweep
// interval while `fs.watch` on `rows/` and `claims/` sees no filesystem writes
// (catching every server that stopped, cleanly or not: no server removes its own
// row, so a stop writes nothing under `rows/` or `claims/`).
const LIST_CACHE_MS = 2000;
const QUIET_CACHE_MS = 10_000;
const CODE_CHECK_MS = 2000;
const _listCache = new Map();
const _stateWatchers = new Map();

/**
 * Hash the sidecar's loaded Node backend modules (`*.mjs`) on disk. Returns
 * `null` when the directory or a file is transiently unreadable (such as mid
 * directory swap during a plugin upgrade or after uninstall) so callers never
 * exit into a missing install.
 */
export function sidecarCodeFingerprint(dir = __dirname) {
  try {
    const files = readdirSync(dir)
      .filter((name) => name.endsWith(".mjs"))
      .sort();
    if (files.length === 0) return null;
    const hash = createHash("sha256");
    for (const name of files) {
      hash.update(name);
      hash.update("\0");
      hash.update(readFileSync(join(dir, name)));
      hash.update("\0");
    }
    return hash.digest("hex");
  } catch {
    return null;
  }
}

/**
 * Return a throttled predicate that reports `true` once any `*.mjs` backend
 * module on disk differs from startup, so the sidecar can exit for restart
 * after an in-place plugin update (matching `LoadedCopy.replaced()` for Python
 * processes).
 */
export function createCodeUpdateCheck({
  dir = __dirname,
  checkMs = CODE_CHECK_MS,
  now = Date.now,
} = {}) {
  const initial = sidecarCodeFingerprint(dir);
  let lastCheckedAt = now();
  let updated = false;
  return () => {
    if (updated) return true;
    if (!initial) return false;
    const currentNow = now();
    if (currentNow < lastCheckedAt + checkMs) return false;
    lastCheckedAt = currentNow;
    const current = sidecarCodeFingerprint(dir);
    if (!current || current === initial) return false;
    updated = true;
    return true;
  };
}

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

/**
 * Atomically publish this Antigravity Desktop App Language Server's address,
 * CSRF token, agentapi executable, and PID as a canonical `state.Record`
 * (`antigravity-app@66.json`, mode 0600) so sandboxed MCP tool calls inherit
 * the matching Language Server endpoint.
 */
export function writeAppEndpoint(env = process.env, { pid = process.ppid } = {}) {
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
  const payload = {
    format: APP_ENDPOINT_FORMAT,
    address,
    token,
    pid,
    ...(env.ANTIGRAVITY_AGENTAPI_EXE ? { exe: env.ANTIGRAVITY_AGENTAPI_EXE } : {}),
    ...(appData ? { app_data: appData } : {}),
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
    const restarting = Boolean(item.restarting);
    // Closed or unrowed pages carry `on_user: null` even if their server still runs;
    // keep live pages and pages actively restarting at their recorded URL.
    if (typeof item.on_user !== "number" && !restarting) continue;
    const entry = {
      page: String(item.page || ""),
      title: String(item.title || basename(String(item.page || ""))),
      url: item.url,
      embed_url: loopbackEmbedUrl(item.url),
      on_user: typeof item.on_user === "number" ? item.on_user : 0,
      threads: {
        open: Number(item.threads?.open) || 0,
        unread: Number(item.threads?.unread) || 0,
      },
      restarting,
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

function execPageList(launcher, env, timeout) {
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
      {
        cwd: homedir(),
        env: childEnv,
        encoding: "utf-8",
        timeout,
        maxBuffer: 2 * 1024 * 1024,
      },
      (error, stdout) => {
        if (error) {
          reject(error);
          return;
        }
        try {
          const parsed = JSON.parse(stdout);
          resolve(Array.isArray(parsed?.pages) ? parsed.pages : []);
        } catch (parseError) {
          reject(parseError);
        }
      },
    );
  });
}

function watchStateHome(env) {
  const home = resolveStateHome(env);
  let record = _stateWatchers.get(home);
  if (!record) {
    if (_stateWatchers.size >= 16) {
      for (const old of _stateWatchers.values()) {
        for (const watcher of old.watchers.values()) watcher.close();
      }
      _stateWatchers.clear();
    }
    record = { version: 0, watchers: new Map() };
    _stateWatchers.set(home, record);
  }
  for (const name of ["rows", "claims"]) {
    const dir = join(home, name);
    if (record.watchers.has(dir)) continue;
    try {
      const watcher = watch(dir, (_eventType, filename) => {
        // macOS FSEvents can deliver a delayed event for the directory's own
        // creation (`filename === name`) right after attaching.
        if (filename === name) return;
        record.version += 1;
      });
      watcher.unref?.();
      watcher.on("error", () => {
        watcher.close();
        record.watchers.delete(dir);
        record.version += 1;
      });
      record.watchers.set(dir, watcher);
    } catch {
      // Directory doesn't exist yet; stay on the short cache TTL until it does.
    }
  }
  return { version: record.version, allWatched: record.watchers.size === 2 };
}

function readRawPages({ launcher, env, timeout, cacheMs, quietCacheMs, now }) {
  if (cacheMs <= 0) {
    return execPageList(launcher, env, timeout);
  }
  const cacheKey = `${launcher}\0${env.XDG_STATE_HOME || ""}`;
  const state =
    quietCacheMs > cacheMs ? watchStateHome(env) : { version: 0, allWatched: false };
  const entry = _listCache.get(cacheKey);
  const hasRestarting = entry?.pages?.some((p) => p?.restarting);
  const ttl =
    state.allWatched && entry?.version === state.version && !hasRestarting
      ? quietCacheMs
      : cacheMs;
  if (entry?.pages && now() < entry.fetchedAt + ttl) {
    return Promise.resolve(entry.pages);
  }
  if (entry?.inFlight) {
    return entry.inFlight;
  }
  if (_listCache.size >= 16) {
    _listCache.clear();
  }
  const startVersion = state.version;
  const inFlight = execPageList(launcher, env, timeout).then(
    (pages) => {
      _listCache.set(cacheKey, {
        pages,
        fetchedAt: now(),
        version: startVersion,
        inFlight: null,
      });
      return pages;
    },
    (error) => {
      if (_listCache.get(cacheKey)?.inFlight === inFlight) {
        _listCache.delete(cacheKey);
      }
      throw error;
    },
  );
  _listCache.set(cacheKey, {
    pages: null,
    fetchedAt: 0,
    version: startVersion,
    inFlight,
  });
  return inFlight;
}

/**
 * Query Leaf's canonical `bin/leaf page list` and partition results for
 * `conversationId`. Strips Antigravity session identity variables so the read
 * runs neutral to any session, coalesces concurrent polls across panes, and
 * watches `rows/` and `claims/` so idle periods reuse one snapshot until state
 * changes or the quiet liveness sweep expires.
 */
export async function readSessionPages(
  conversationId = "",
  {
    launcher = DEFAULT_LAUNCHER,
    env = process.env,
    timeout = 8000,
    cacheMs = LIST_CACHE_MS,
    quietCacheMs = QUIET_CACHE_MS,
    now = Date.now,
  } = {},
) {
  const pages = await readRawPages({
    launcher,
    env,
    timeout,
    cacheMs,
    quietCacheMs,
    now,
  });
  return partitionPages(pages, conversationId);
}
