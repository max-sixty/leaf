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

export async function runLeaf(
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

/** A long scrolling page for tests where the document scrolls under chrome or keys. */
export const LONG_PAGE = leafPage(
  "long",
  `
<h1 id="t">Long</h1>
${Array.from(
  { length: 60 },
  (_, i) => `<p id='p${i}'>Paragraph ${i}. ${"Filler. ".repeat(20)}</p>`,
).join("\n")}
`,
);

interface ServeOptions {
  readonly packages?: readonly string[];
  readonly reading?: boolean;
  readonly pageFilesDir?: string;
  readonly comments?: number;
  readonly media?: Readonly<Record<string, Uint8Array>>;
  readonly layerRegistry?: Readonly<Record<string, unknown>>;
  readonly layerWidgets?: Readonly<Record<string, string>>;
}

interface ServedPage {
  /** Handover URL for version 1 (`versions/v1.html?t=...`). */
  readonly url: string;
  /** Root handover URL printed by `leaf server run --lifetime temporary`. */
  readonly baseUrl: string;
  readonly pageDir: string;
  versionUrl(version: number): string;
  publish(version: number, html: string, note: string): Promise<StampResult>;
  postEvent(
    event: Readonly<Record<string, unknown>>,
  ): Promise<LeafEvent & { readonly id: string }>;
  appendEvent(event: Readonly<Record<string, unknown>>): string;
  readEvents(): Promise<LeafEvent[]>;
  stop(): Promise<void>;
}

function authenticatedUrl(baseUrl: string, relativePath: string): string {
  const parsed = new URL(baseUrl);
  const token = parsed.searchParams.get("t");
  const target = new URL(relativePath, parsed);
  if (token !== null) target.searchParams.set("t", token);
  return target.href;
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
    if (options?.layerRegistry || options?.layerWidgets) {
      const layerDir = path.join(sessionDir, `layer-${index}`);
      fs.mkdirSync(layerDir, { recursive: true });
      if (options.layerRegistry) {
        fs.writeFileSync(
          path.join(layerDir, "registry.json"),
          JSON.stringify(options.layerRegistry),
          "utf8",
        );
      }
      for (const [name, source] of Object.entries(options.layerWidgets ?? {})) {
        const widgetPath = path.join(layerDir, "widgets", name);
        fs.mkdirSync(path.dirname(widgetPath), { recursive: true });
        fs.writeFileSync(widgetPath, source, "utf8");
      }
      const realSession = fs.realpathSync(sessionDir);
      const selected = [
        ...normalizePackages(options.packages, options.reading ?? true).map((pkg) =>
          pkg.startsWith("./")
            ? `./${path.relative(realSession, fs.realpathSync(path.resolve(REPO_ROOT, pkg)))}`
            : pkg,
        ),
        `./layer-${index}`,
      ];
      await runLeaf(
        ["page", "init", ...packageSelectionArgs(selected), pageDir],
        env,
        realSession,
      );
    } else {
      await templates.copyTo(pageDir, options);
    }
    if (options?.pageFilesDir) {
      fs.cpSync(options.pageFilesDir, path.join(pageDir, "page"), {
        recursive: true,
      });
    }
    for (const [name, data] of Object.entries(options?.media ?? {})) {
      const target = path.join(pageDir, name.replace(/^\/+/, ""));
      fs.mkdirSync(path.dirname(target), { recursive: true });
      fs.writeFileSync(target, data);
    }
    fs.writeFileSync(path.join(pageDir, "index.html"), html, "utf8");
    const stamped = await stampVersion(pageDir, "t", env);
    if (stamped.revision !== 1) {
      throw new Error(`expected initial revision 1, got ${stamped.revision}`);
    }
    const running = await startTemporaryServer(pageDir, env);
    const served: ServedPage = {
      url: authenticatedUrl(running.baseUrl, "versions/v1.html"),
      baseUrl: running.baseUrl,
      pageDir,
      versionUrl(version: number) {
        return authenticatedUrl(running.baseUrl, `versions/v${version}.html`);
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
      async postEvent(event: Readonly<Record<string, unknown>>) {
        const response = await fetch(authenticatedUrl(running.baseUrl, "api/event"), {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify(event),
        });
        const body = (await response.json()) as {
          ok?: boolean;
          event?: LeafEvent & { readonly id: string };
        };
        if (!response.ok || !body.ok || !body.event) {
          throw new Error(
            `POST /api/event failed (${response.status}): ${JSON.stringify(body)}`,
          );
        }
        return body.event;
      },
      appendEvent(event: Readonly<Record<string, unknown>>) {
        const id =
          typeof event["id"] === "string"
            ? event["id"]
            : crypto.randomBytes(4).toString("hex");
        const record: Record<string, unknown> = {
          revision: 1,
          attention: true,
          ts: new Date().toISOString(),
          ...event,
          id,
        };
        delete record["seq"];
        fs.appendFileSync(
          path.join(pageDir, "events.jsonl"),
          `${JSON.stringify(record)}\n`,
          "utf8",
        );
        return id;
      },
      readEvents() {
        return readEvents(pageDir, env);
      },
      stop: running.stop,
    };
    servers.push(served);
    for (let i = 0; i < (options?.comments ?? 0); i += 1) {
      await served.postEvent({
        kind: "comment",
        revision: 1,
        text: `Comment ${i}. ${"Long enough to wrap. ".repeat(4)}`,
      });
    }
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
