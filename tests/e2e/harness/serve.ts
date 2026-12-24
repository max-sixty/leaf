/** Leaf page initialization (worker-cached), stamping, canonical event reading,
 *  and temporary HTTP server lifecycle backed by `bin/leaf`. */
import { type ChildProcess, execFile, spawn } from "node:child_process";
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import readline from "node:readline";
import { clearTimeout, setTimeout } from "node:timers";
import { promisify } from "node:util";
import {
  createIsolatedSession,
  LEAF_COMMAND,
  REPO_ROOT,
  SERVED_TIMEOUT_MS,
} from "./session.ts";

const [LEAF_EXEC, ...LEAF_PREFIX] = LEAF_COMMAND;

const execFileAsync = promisify(execFile);

const EXAMPLE_PACKAGES: readonly string[] = JSON.parse(
  fs.readFileSync(path.join(REPO_ROOT, "examples", "layer.json"), "utf8"),
) as string[];

const DEFAULT_SERVE_PACKAGES: readonly string[] = [
  ...EXAMPLE_PACKAGES,
  "./tests/fixtures/packages/work",
];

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

async function runLeaf(
  args: readonly string[],
  env: NodeJS.ProcessEnv,
  cwd: string = REPO_ROOT,
): Promise<string> {
  try {
    const { stdout } = await execFileAsync(LEAF_EXEC, [...LEAF_PREFIX, ...args], {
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
  replace?: { readonly candidateDir: string; readonly digest: string },
): Promise<StampResult> {
  const args = ["page", "stamp", pageDir, "--text", note];
  if (replace) {
    args.push("--replace", replace.candidateDir, replace.digest);
  }
  const stdout = await runLeaf(args, env);
  return JSON.parse(stdout) as StampResult;
}

async function readSourceDigest(
  pageDir: string,
  env: NodeJS.ProcessEnv,
): Promise<string> {
  const stdout = await runLeaf(["page", "state", pageDir], env);
  const parsed = JSON.parse(stdout) as { source?: { digest?: unknown } };
  const digest = parsed.source?.digest;
  if (typeof digest !== "string" || !digest) {
    throw new Error(`missing source.digest in leaf page state output: ${stdout}`);
  }
  return digest;
}

interface LeafEvent {
  readonly kind: string;
  readonly seq: number;
  readonly [key: string]: unknown;
}

/** Read a page's events through canonical `leaf page events`. */
async function readEvents(
  pageDir: string,
  env: NodeJS.ProcessEnv,
): Promise<LeafEvent[]> {
  const stdout = await runLeaf(["page", "events", pageDir], env);
  return stdout
    .split("\n")
    .filter((line) => line.trim().length > 0)
    .map((line) => JSON.parse(line) as LeafEvent);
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

interface SeedEvent {
  readonly kind: string;
  readonly author?: "user" | "agent";
  readonly id?: string;
  readonly ts?: string;
  readonly attention?: boolean;
  readonly revision?: number;
  readonly [key: string]: unknown;
}

interface ServeOptions {
  readonly packages?: readonly string[];
  readonly reading?: boolean;
  /** Files written under `<pageDir>/page/` before initial stamping. */
  readonly pageFiles?: Readonly<Record<string, string>>;
  /** Media bytes written under `<pageDir>/<path>` before initial stamping. */
  readonly media?: Readonly<Record<string, Uint8Array>>;
  /** Extra project-package `registry.json` entries for a test-owned layer. */
  readonly layerRegistry?: Readonly<Record<string, unknown>>;
  /** Extra project-package `widgets/<name>` modules for a test-owned layer. */
  readonly layerWidgets?: Readonly<Record<string, string>>;
  /** Carried log records appended to `events.jsonl` after initial stamping. */
  readonly events?: readonly SeedEvent[];
}

interface ServedPage {
  /** Handover URL for version 1 (`versions/v1.html?t=...`). */
  readonly url: string;
  /** Root handover URL printed by `leaf server run --lifetime temporary`. */
  readonly baseUrl: string;
  readonly pageDir: string;
  versionUrl(version: number): string;
  publish(version: number, html: string, note: string): Promise<StampResult>;
  appendEvents(events: readonly SeedEvent[]): string[];
  readEvents(): Promise<LeafEvent[]>;
  stop(): Promise<void>;
}

function escapeJsonlLine(record: Record<string, unknown>): string {
  return JSON.stringify(record)
    .replaceAll("\u2028", "\\u2028")
    .replaceAll("\u2029", "\\u2029")
    .replaceAll("\u0085", "\\u0085");
}

function appendCarriedEvents(pageDir: string, events: readonly SeedEvent[]): string[] {
  if (events.length === 0) return [];
  const logPath = path.join(pageDir, "events.jsonl");
  const existing = fs.existsSync(logPath) ? fs.readFileSync(logPath, "utf8") : "";
  const taken = new Set<string>();
  for (const line of existing.split("\n")) {
    if (!line.trim()) continue;
    const parsed = JSON.parse(line) as { id?: unknown };
    if (typeof parsed.id === "string") taken.add(parsed.id);
  }
  const ids: string[] = [];
  const lines: string[] = [];
  for (const raw of events) {
    let id = raw.id;
    if (!id) {
      do {
        id = crypto.randomBytes(4).toString("hex");
      } while (taken.has(id));
    }
    taken.add(id);
    ids.push(id);
    const author = raw.author ?? "user";
    const attention =
      raw.attention ??
      (author === "user" && raw.kind !== "read" && raw.kind !== "seen");
    const record: Record<string, unknown> = {
      attention,
      ts: new Date().toISOString(),
      ...(raw.kind === "comment" ? { revision: 1 } : {}),
      ...raw,
      author,
      id,
    };
    lines.push(escapeJsonlLine(record));
  }
  const prefix = existing.length > 0 && !existing.endsWith("\n") ? "\n" : "";
  fs.appendFileSync(logPath, `${prefix}${lines.join("\n")}\n`, "utf8");
  return ids;
}

function writeCustomLayerPackage(
  layerParent: string,
  layerRegistry: Readonly<Record<string, unknown>> | undefined,
  layerWidgets: Readonly<Record<string, string>> | undefined,
): void {
  const pkgDir = path.join(layerParent, ".leaf");
  fs.mkdirSync(pkgDir, { recursive: true });
  if (layerRegistry !== undefined) {
    fs.writeFileSync(
      path.join(pkgDir, "registry.json"),
      JSON.stringify(layerRegistry),
      "utf8",
    );
  }
  if (layerWidgets !== undefined) {
    const widgetsDir = path.join(pkgDir, "widgets");
    fs.mkdirSync(widgetsDir, { recursive: true });
    for (const [name, source] of Object.entries(layerWidgets)) {
      const target = path.join(widgetsDir, name);
      fs.mkdirSync(path.dirname(target), { recursive: true });
      fs.writeFileSync(target, source, "utf8");
    }
  }
}

function relativePackagesFrom(baseDir: string, packages: readonly string[]): string[] {
  const realBase = fs.realpathSync(baseDir);
  return packages.map((pkg) => {
    if (!pkg.startsWith("./") && !pkg.startsWith("../")) return pkg;
    const rel = path.relative(realBase, fs.realpathSync(path.resolve(REPO_ROOT, pkg)));
    return rel.startsWith(".") ? rel : `./${rel}`;
  });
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
  const child = spawn(
    LEAF_EXEC,
    [...LEAF_PREFIX, "server", "run", "--lifetime", "temporary", pageDir],
    {
      cwd: REPO_ROOT,
      env,
      stdio: ["ignore", "pipe", "pipe"],
      detached: true,
    },
  );

  const stderrChunks: string[] = [];
  child.stderr.setEncoding("utf8");
  child.stderr.on("data", (chunk: string) => {
    stderrChunks.push(chunk);
  });

  const exited = new Promise<{
    code: number | null;
    signal: NodeJS.Signals | null;
  }>((resolve) => {
    child.once("exit", (code, signal) => resolve({ code, signal }));
  });

  const stop = async (): Promise<void> => {
    if (child.exitCode !== null || child.signalCode !== null) return;
    killProcessGroup(child, "SIGTERM");
    const forceTimer = setTimeout(() => {
      killProcessGroup(child, "SIGKILL");
    }, 5_000);
    forceTimer.unref();
    try {
      await exited;
    } finally {
      clearTimeout(forceTimer);
    }
  };

  const lines = readline.createInterface({ input: child.stdout });
  let startupTimer: ReturnType<typeof setTimeout> | undefined;
  try {
    const firstLine = await Promise.race([
      new Promise<string>((resolve, reject) => {
        lines.once("line", resolve);
        lines.once("close", () =>
          reject(
            new Error(
              `leaf server run closed stdout before printing URL:\n${stderrChunks.join("")}`,
            ),
          ),
        );
      }),
      exited.then(({ code, signal }) => {
        throw new Error(
          `leaf server run exited before printing URL (code=${String(code)}, signal=${String(signal)}):\n${stderrChunks.join("")}`,
        );
      }),
      new Promise<never>((_resolve, reject) => {
        child.once("error", reject);
      }),
      new Promise<never>((_resolve, reject) => {
        startupTimer = setTimeout(() => {
          reject(
            new Error(
              `leaf server run --lifetime temporary ${pageDir} did not print its URL within ${SERVED_TIMEOUT_MS}ms\n${stderrChunks.join("")}`,
            ),
          );
        }, SERVED_TIMEOUT_MS);
      }),
    ]);

    const record = JSON.parse(firstLine.trim()) as { url?: unknown };
    if (typeof record.url !== "string" || !record.url) {
      throw new Error(`missing url in server record: ${firstLine}`);
    }
    return { baseUrl: record.url, stop };
  } catch (err) {
    await stop();
    throw err;
  } finally {
    if (startupTimer !== undefined) clearTimeout(startupTimer);
    lines.close();
  }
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
  let nextPageIndex = 0;

  const serveFn = async (html: string, options?: ServeOptions): Promise<ServedPage> => {
    // Allocate synchronously before the first await so concurrent `serve()` calls
    // never collide on one page directory.
    const index = nextPageIndex++;
    const pageDir = path.join(sessionDir, `page${index}`);
    const hasCustomLayer =
      options?.layerRegistry !== undefined || options?.layerWidgets !== undefined;
    if (hasCustomLayer) {
      const layerParent = path.join(sessionDir, `layer-${index}`);
      writeCustomLayerPackage(
        layerParent,
        options?.layerRegistry,
        options?.layerWidgets,
      );
      const selected = normalizePackages(options?.packages, options?.reading ?? true);
      const packages = [...relativePackagesFrom(layerParent, selected), "./.leaf"];
      await runLeaf(
        ["page", "init", ...packageSelectionArgs(packages), pageDir],
        env,
        layerParent,
      );
    } else {
      await templates.copyTo(pageDir, options);
    }
    fs.writeFileSync(path.join(pageDir, "index.html"), html, "utf8");
    if (options?.pageFiles !== undefined) {
      for (const [name, content] of Object.entries(options.pageFiles)) {
        const target = path.join(pageDir, "page", name);
        fs.mkdirSync(path.dirname(target), { recursive: true });
        fs.writeFileSync(target, content, "utf8");
      }
    }
    if (options?.media !== undefined) {
      for (const [name, bytes] of Object.entries(options.media)) {
        const target = path.join(pageDir, name.replace(/^\/+/, ""));
        fs.mkdirSync(path.dirname(target), { recursive: true });
        fs.writeFileSync(target, bytes);
      }
    }
    const stamped = await stampVersion(pageDir, "t", env);
    if (stamped.revision !== 1) {
      throw new Error(`expected initial revision 1, got ${stamped.revision}`);
    }
    if (options?.events !== undefined) {
      appendCarriedEvents(pageDir, options.events);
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
        const digest = await readSourceDigest(pageDir, env);
        const candidateDir = `${pageDir}.candidate-${version}`;
        fs.mkdirSync(candidateDir);
        try {
          const existingPageAssets = path.join(pageDir, "page");
          if (fs.existsSync(existingPageAssets)) {
            fs.cpSync(existingPageAssets, path.join(candidateDir, "page"), {
              recursive: true,
            });
          }
          fs.writeFileSync(path.join(candidateDir, "index.html"), source, "utf8");
          const next = await stampVersion(pageDir, note, env, {
            candidateDir,
            digest,
          });
          if (next.version !== version) {
            throw new Error(`expected stamped version ${version}, got ${next.version}`);
          }
          return next;
        } finally {
          fs.rmSync(candidateDir, { recursive: true, force: true });
        }
      },
      appendEvents(events: readonly SeedEvent[]) {
        return appendCarriedEvents(pageDir, events);
      },
      readEvents() {
        return readEvents(pageDir, env);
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
