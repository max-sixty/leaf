/** Leaf page initialization (worker-cached), stamping, event reading, and temporary
 *  HTTP server lifecycle backed by `bin/leaf`. */
import { type ChildProcess, execFile, spawn } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { clearTimeout, setTimeout } from "node:timers";
import { promisify } from "node:util";
import {
  createIsolatedSession,
  LEAF_BIN,
  REPO_ROOT,
  SERVED_TIMEOUT_MS,
} from "./session.ts";

const execFileAsync = promisify(execFile);

const EXAMPLE_PACKAGES: readonly string[] = JSON.parse(
  fs.readFileSync(path.join(REPO_ROOT, "examples", "layer.json"), "utf8"),
) as string[];

const DEFAULT_SERVE_PACKAGES: readonly string[] = [
  ...EXAMPLE_PACKAGES,
  "./tests/fixtures/packages/work",
];

const liveServers = new Set<ChildProcess>();
let exitHookRegistered = false;

function killProcessGroup(child: ChildProcess, signal: NodeJS.Signals): void {
  if (child.pid === undefined) return;
  try {
    process.kill(-child.pid, signal);
  } catch (err) {
    const code = (err as NodeJS.ErrnoException).code;
    if (code !== "ESRCH") {
      try {
        child.kill(signal);
      } catch {
        // Already exited.
      }
    }
  }
}

function registerExitCleanup(): void {
  if (exitHookRegistered) return;
  exitHookRegistered = true;
  process.once("exit", () => {
    for (const child of liveServers) {
      killProcessGroup(child, "SIGTERM");
    }
    liveServers.clear();
  });
}

async function runLeaf(
  args: readonly string[],
  env: NodeJS.ProcessEnv,
  cwd: string = REPO_ROOT,
): Promise<string> {
  try {
    const { stdout } = await execFileAsync(LEAF_BIN, [...args], {
      cwd,
      env,
      timeout: SERVED_TIMEOUT_MS,
      maxBuffer: 16 * 1024 * 1024,
    });
    return stdout;
  } catch (err) {
    const error = err as Error & {
      code?: number | string;
      stdout?: string;
      stderr?: string;
    };
    const details = [error.stderr?.trim(), error.stdout?.trim()]
      .filter(Boolean)
      .join("\n");
    throw new Error(
      `leaf ${args.join(" ")} failed (code=${String(error.code ?? "unknown")}):\n${details || error.message}`,
      { cause: err },
    );
  }
}

function normalizePackages(
  packages: readonly string[] | undefined,
  reading: boolean,
): readonly string[] {
  const base = packages ?? DEFAULT_SERVE_PACKAGES;
  const withoutReading = base.filter((pkg) => pkg !== "reading");
  return reading ? ["reading", ...withoutReading] : withoutReading;
}

function packageSelectionArgs(packages: readonly string[]): string[] {
  if (packages.length === 0) return ["--no-packages"];
  return packages.flatMap((pkg) => ["--package", pkg]);
}

export interface PageTemplateCache {
  copyTo(
    destination: string,
    options?: { readonly packages?: readonly string[]; readonly reading?: boolean },
  ): Promise<string>;
  dispose(): void;
}

/** Worker-scoped cache of `leaf page init` templates, keyed by package selection, so
 *  vendoring runs once per worker instead of once per test. */
export function createPageTemplateCache(): PageTemplateCache {
  const session = createIsolatedSession();
  const templatesDir = path.join(session.dir, "templates");
  fs.mkdirSync(templatesDir);
  const templates = new Map<string, Promise<string>>();
  let counter = 0;

  return {
    async copyTo(destination, options) {
      const selected = normalizePackages(options?.packages, options?.reading ?? true);
      const key = JSON.stringify(selected);
      let pending = templates.get(key);
      if (!pending) {
        const templateDir = path.join(templatesDir, `tpl-${counter++}`);
        pending = runLeaf(
          ["page", "init", ...packageSelectionArgs(selected), templateDir],
          session.env,
        ).then(() => templateDir);
        templates.set(key, pending);
      }
      const templateDir = await pending;
      fs.cpSync(templateDir, destination, { recursive: true });
      return destination;
    },

    dispose() {
      session.cleanup();
    },
  };
}

interface StampResult {
  readonly version: number;
  readonly revision: number;
}

async function stampVersion(
  pageDir: string,
  note: string,
  env: NodeJS.ProcessEnv,
): Promise<StampResult> {
  const stdout = await runLeaf(["page", "stamp", pageDir, "--text", note], env);
  return JSON.parse(stdout) as StampResult;
}

interface LeafEvent {
  readonly kind: string;
  readonly seq: number;
  readonly [key: string]: unknown;
}

/** Read a page's `events.jsonl` the way `leaf.base.event_reader.parse_events` does:
 *  newline-delimited UTF-8 JSON records with 1-based `seq` and private `context`
 *  omitted. */
function readEvents(pageDir: string): LeafEvent[] {
  const logPath = path.join(pageDir, "events.jsonl");
  if (!fs.existsSync(logPath)) return [];
  const data = fs.readFileSync(logPath);
  const lines = data.toString("utf8").split("\n");
  if (lines.length > 0 && lines[lines.length - 1] === "") {
    lines.pop();
  }
  const events: LeafEvent[] = [];
  for (let i = 0; i < lines.length; i += 1) {
    const line = lines[i];
    if (!line || !line.trim()) continue;
    try {
      const parsed = JSON.parse(line) as Record<string, unknown>;
      delete parsed["context"];
      parsed["seq"] = i + 1;
      events.push(parsed as LeafEvent);
    } catch {
      // Torn line from a concurrent append or crash; skip matching event_reader.py.
    }
  }
  return events;
}

type PageLayout = "column" | "workspace" | null;

/** Build a complete authored HTML document matching `tests/model_folds.py:leaf_page`. */
export function leafPage(
  title: string,
  body: string,
  options?: { readonly head?: string; readonly layout?: PageLayout },
): string {
  const layout = options?.layout === undefined ? "column" : options.layout;
  const extraHead = options?.head ? `${options.head}\n` : "";
  const main = layout ? `<main class="layout-${layout}">` : "<main>";
  return [
    "<!doctype html>",
    '<html lang="en">',
    "<head>",
    `<title>${title}</title>`,
    `${extraHead}</head>`,
    "<body>",
    `${main}${body}</main>`,
    "</body>",
    "</html>",
  ].join("\n");
}

interface ServeOptions {
  readonly packages?: readonly string[];
  readonly reading?: boolean;
}

interface ServedPage {
  /** Handover URL for version 1 (`versions/v1.html?t=...`). */
  readonly url: string;
  /** Root handover URL printed by `leaf server run --lifetime temporary`. */
  readonly baseUrl: string;
  readonly pageDir: string;
  versionUrl(version: number): string;
  publish(version: number, html: string, note: string): Promise<StampResult>;
  readEvents(): LeafEvent[];
  stop(): Promise<void>;
}

function buildVersionUrl(baseUrl: string, version: number): string {
  const parsed = new URL(baseUrl);
  const token = parsed.searchParams.get("t");
  const versioned = new URL(`versions/v${version}.html`, parsed);
  if (token !== null) versioned.searchParams.set("t", token);
  return versioned.href;
}

async function startTemporaryServer(
  pageDir: string,
  env: NodeJS.ProcessEnv,
): Promise<{ readonly baseUrl: string; stop(): Promise<void> }> {
  registerExitCleanup();
  const child = spawn(LEAF_BIN, ["server", "run", "--lifetime", "temporary", pageDir], {
    cwd: REPO_ROOT,
    env,
    stdio: ["ignore", "pipe", "pipe"],
    detached: true,
  });
  liveServers.add(child);

  const stderrChunks: string[] = [];
  child.stderr.setEncoding("utf8");
  child.stderr.on("data", (chunk: string) => {
    stderrChunks.push(chunk);
  });

  const exited = new Promise<void>((resolve) => {
    child.once("exit", () => {
      liveServers.delete(child);
      resolve();
    });
  });

  const stop = async (): Promise<void> => {
    if (child.exitCode !== null || child.signalCode !== null) {
      liveServers.delete(child);
      return;
    }
    killProcessGroup(child, "SIGTERM");
    const forceTimer = setTimeout(() => {
      killProcessGroup(child, "SIGKILL");
    }, 5_000);
    forceTimer.unref();
    try {
      await exited;
    } finally {
      clearTimeout(forceTimer);
      liveServers.delete(child);
    }
  };

  const baseUrl = await new Promise<string>((resolve, reject) => {
    let buffer = "";
    const timer = setTimeout(() => {
      cleanupListeners();
      void stop();
      reject(
        new Error(
          `leaf server run --lifetime temporary ${pageDir} did not print its URL within ${SERVED_TIMEOUT_MS}ms\n${stderrChunks.join("")}`,
        ),
      );
    }, SERVED_TIMEOUT_MS);

    const onStdout = (chunk: string) => {
      buffer += chunk;
      const newline = buffer.indexOf("\n");
      if (newline === -1) return;
      const line = buffer.slice(0, newline).trim();
      cleanupListeners();
      try {
        const record = JSON.parse(line) as { url?: unknown };
        if (typeof record.url !== "string" || !record.url) {
          throw new Error(`missing url in server record: ${line}`);
        }
        resolve(record.url);
      } catch (err) {
        void stop();
        reject(err);
      }
    };

    const onExit = (code: number | null, signal: NodeJS.Signals | null) => {
      cleanupListeners();
      reject(
        new Error(
          `leaf server run exited before printing URL (code=${String(code)}, signal=${String(signal)}):\n${stderrChunks.join("")}`,
        ),
      );
    };

    const onError = (err: Error) => {
      cleanupListeners();
      reject(err);
    };

    const cleanupListeners = () => {
      clearTimeout(timer);
      child.stdout.off("data", onStdout);
      child.off("exit", onExit);
      child.off("error", onError);
    };

    child.stdout.setEncoding("utf8");
    child.stdout.on("data", onStdout);
    child.once("exit", onExit);
    child.once("error", onError);
  });

  return { baseUrl, stop };
}

export interface ServeFixture {
  (html: string, options?: ServeOptions): Promise<ServedPage>;
  readonly servers: readonly ServedPage[];
  stopAll(): Promise<void>;
}

export function createServeFixture(
  sessionDir: string,
  env: NodeJS.ProcessEnv,
  templates: PageTemplateCache,
): ServeFixture {
  const servers: ServedPage[] = [];

  const serveFn = async (html: string, options?: ServeOptions): Promise<ServedPage> => {
    const pageDir = path.join(sessionDir, `page${servers.length}`);
    await templates.copyTo(pageDir, options);
    fs.writeFileSync(path.join(pageDir, "index.html"), html, "utf8");
    const stamped = await stampVersion(pageDir, "t", env);
    if (stamped.revision !== 1) {
      throw new Error(`expected initial revision 1, got ${stamped.revision}`);
    }
    const running = await startTemporaryServer(pageDir, env);
    const served: ServedPage = {
      url: buildVersionUrl(running.baseUrl, 1),
      baseUrl: running.baseUrl,
      pageDir,
      versionUrl(version: number) {
        return buildVersionUrl(running.baseUrl, version);
      },
      async publish(version: number, nextHtml: string, note: string) {
        const source = nextHtml.replace(
          "</body>",
          `<!-- test revision ${version} -->\n</body>`,
        );
        fs.writeFileSync(path.join(pageDir, "index.html"), source, "utf8");
        const next = await stampVersion(pageDir, note, env);
        if (next.version !== version) {
          throw new Error(`expected stamped version ${version}, got ${next.version}`);
        }
        return next;
      },
      readEvents() {
        return readEvents(pageDir);
      },
      stop: running.stop,
    };
    servers.push(served);
    return served;
  };

  return Object.assign(serveFn, {
    servers,
    async stopAll() {
      for (const server of servers.slice().reverse()) {
        await server.stop();
      }
      servers.length = 0;
    },
  });
}
