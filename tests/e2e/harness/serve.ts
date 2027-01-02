/** Leaf page initialization (worker-cached), stamping, canonical event reading,
 *  and temporary HTTP server lifecycle, through the worker's Leaf host (`leaf-host.ts`)
 *  or a `bin/leaf` process of its own. */
import { type ChildProcess, execFile, execFileSync, spawn } from "node:child_process";
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import readline from "node:readline";
import { clearTimeout, setTimeout } from "node:timers";
import type {
  ServedEvent,
  ServedEventResponse,
} from "../../../browser/types/contract.ts";
import type { EventMap } from "../../../browser/types/kernel.ts";
import type { DeliveryBatch } from "../../../server/agents/delivery-types.ts";
import type {
  ReplyAddress,
  ReplyOptions,
} from "../../../server/agents/thread-types.ts";
import type { LeafHost } from "./leaf-host.ts";
import { type IsolatedSession, LEAF, REPO_ROOT, SERVED_TIMEOUT_MS } from "./session.ts";
import { widgetFixture } from "./widget-fixture.ts";

export const EXAMPLE_PACKAGES: readonly string[] = JSON.parse(
  fs.readFileSync(path.join(REPO_ROOT, "examples", "layer.json"), "utf8"),
) as string[];

export interface TestWidgetPackageOptions {
  readonly moduleFixture: string;
  readonly declaration?: Readonly<Record<string, unknown>>;
  readonly registryExtra?: Readonly<Record<string, unknown>>;
}

/** Write a temporary widget package under `packageDir` declaring `tag` with `moduleFixture`. */
export function addTestWidgetPackage(
  packageDir: string,
  tag: string,
  options: TestWidgetPackageOptions,
): void {
  const name = tag.replace(/^lf-/, "");
  const declaration: Record<string, unknown> = {
    description: `A dedicated block for ${name.replaceAll("-", " ")} content.`,
    attributes: {
      type: "object",
      properties: {},
      required: ["id"],
      additionalProperties: false,
    },
    ...(options.declaration?.["shadow"] ? {} : { verbatim: true }),
    example: `<${tag} id="${name}"><p>The retry budget is three attempts before manual review.</p></${tag}>`,
    content: "markup",
    ...options.declaration,
  };
  const widgetsDir = path.join(packageDir, "widgets");
  fs.mkdirSync(widgetsDir, { recursive: true });
  fs.writeFileSync(
    path.join(packageDir, "registry.json"),
    JSON.stringify({ [tag]: declaration, ...options.registryExtra }, null, 2),
    "utf8",
  );
  fs.writeFileSync(
    path.join(widgetsDir, `${tag}.js`),
    widgetFixture(options.moduleFixture.replace(/\.(?:js|ts)$/, "")),
    "utf8",
  );
}

// The work fixture's name once installed, since Leaf ships a `work` of its own.
const WORK_FIXTURE = "test-work";

const DEFAULT_SERVE_PACKAGES: readonly string[] = [...EXAMPLE_PACKAGES, WORK_FIXTURE];

const installedPackage = (env: NodeJS.ProcessEnv, name: string): string =>
  path.join(env["XDG_STATE_HOME"]!, "leaf", "packages", "names", name);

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

export interface LeafExecResult {
  readonly exitCode: number;
  readonly stdout: string;
  readonly stderr: string;
}

/** Run `leaf`. A `--render` check that launched no browser rejects with the reason: Leaf
 *  exits 0 with a warning, which an assertion on the result would report as a fault the
 *  check missed. Tend's sandbox allows no Unix socket, which full Chromium needs to
 *  start, so dispatch `ci` with the test's `spec` from there (`tests/AGENTS.md`,
 *  "Selecting checks"). */
export function execLeaf(
  args: readonly string[],
  env: NodeJS.ProcessEnv,
  options?: { readonly cwd?: string; readonly input?: string },
): Promise<LeafExecResult> {
  return new Promise((resolve, reject) => {
    const child = execFile(
      LEAF,
      args,
      {
        cwd: options?.cwd ?? REPO_ROOT,
        env,
        timeout: SERVED_TIMEOUT_MS,
        maxBuffer: 16 * 1024 * 1024,
      },
      (err, stdout, stderr) => {
        if (args.includes("--render") && stdout.includes('"code":"no-browser"')) {
          reject(new Error(`leaf ${args.join(" ")} checked nothing:\n${stdout}`));
          return;
        }
        if (!err) {
          resolve({ exitCode: 0, stdout, stderr });
          return;
        }
        if (typeof err.code === "number") {
          resolve({ exitCode: err.code, stdout, stderr });
          return;
        }
        reject(err);
      },
    );
    child.stdin?.end(options?.input);
  });
}

export async function runLeaf(
  args: readonly string[],
  env: NodeJS.ProcessEnv,
  options?: { readonly cwd?: string; readonly input?: string },
): Promise<string> {
  const result = await execLeaf(args, env, options);
  if (result.exitCode !== 0) {
    const details = [result.stderr.trim(), result.stdout.trim()]
      .filter(Boolean)
      .join("\n");
    throw new Error(
      `leaf ${args.join(" ")} failed (code=${result.exitCode}):\n${details}`,
    );
  }
  return result.stdout;
}

/** Take `task` in hand with `line` as its status, opening one on `subject` (`"page"` by
 *  default) where no task is named, and return its id. Runs through `served`'s warm
 *  `leaf-host`. */
export async function startWork(
  served: Pick<ServedPage, "pageDir" | "run" | "leafJson">,
  line: string,
  options?: {
    readonly task?: string | undefined;
    readonly subject?: string | undefined;
    readonly env?: NodeJS.ProcessEnv | undefined;
  },
): Promise<string> {
  const runOpts = options?.env !== undefined ? { env: options.env } : undefined;
  const id =
    options?.task ??
    (
      await served.leafJson<{ readonly id: string }>(
        [
          "task",
          "create",
          served.pageDir,
          options?.subject ?? "page",
          "--title",
          line.slice(0, 80),
        ],
        runOpts,
      )
    ).id;
  await served.run(
    ["task", "status", served.pageDir, id, "running", "--text", line],
    runOpts,
  );
  return id;
}

export interface PatchManifest {
  files: Array<Record<string, unknown>>;
}

/** The diff package's manifest for a unified patch, as a page's data source takes it. */
export async function patchManifest(
  patch: string,
  env: NodeJS.ProcessEnv,
): Promise<PatchManifest> {
  return JSON.parse(
    await runLeaf(["package", "run", "diff", "patch_manifest.ts"], env, {
      input: patch,
    }),
  ) as PatchManifest;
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
  /** Let a test's session select the work fixture its worker installed. */
  shareInstalled(env: NodeJS.ProcessEnv): void;
}

/** Worker-scoped installation of the `test-work` fixture and handle to the host's
 *  `leaf page init` template cache, so vendoring runs once per worker instead of once
 *  per test. Leaf keeps one layer for every page that selects its packages by name, but
 *  composes one again for each page that has a package chosen by path. */
export function createPageTemplateCache(
  host: LeafHost,
  session: IsolatedSession,
): PageTemplateCache {
  const workFixture = path.join(session.dir, WORK_FIXTURE);
  fs.cpSync(
    path.join(REPO_ROOT, "tests", "fixtures", "packages", "work"),
    workFixture,
    {
      recursive: true,
    },
  );
  execFileSync(LEAF, ["package", "install", workFixture], { env: session.env });
  const installed = fs.realpathSync(installedPackage(session.env, WORK_FIXTURE));

  return {
    async copyTo(destination, options) {
      const selected = normalizePackages(options?.packages, options?.reading ?? true);
      await host.run(
        ["page", "init", ...packageSelectionArgs(selected), destination],
        session.env,
      );
      return destination;
    },
    shareInstalled(env) {
      const link = installedPackage(env, WORK_FIXTURE);
      if (fs.existsSync(link)) return;
      fs.mkdirSync(path.dirname(link), { recursive: true });
      fs.symlinkSync(installed, link);
    },
  };
}

interface StampResult {
  readonly version: number;
  readonly revision: number;
}

async function stampVersion(
  host: LeafHost,
  pageDir: string,
  note: string,
  env: NodeJS.ProcessEnv,
  replace?: { readonly candidateDir: string; readonly digest: string },
): Promise<StampResult> {
  const args = ["page", "publish", pageDir, "--text", note];
  if (replace) {
    args.push("--replace", replace.candidateDir, replace.digest);
  }
  return JSON.parse(await host.run(args, env)) as StampResult;
}

async function readSourceDigest(
  host: LeafHost,
  pageDir: string,
  env: NodeJS.ProcessEnv,
): Promise<string> {
  const stdout = await host.run(["page", "state", pageDir], env);
  const parsed = JSON.parse(stdout) as { source?: { digest?: unknown } };
  const digest = parsed.source?.digest;
  if (typeof digest !== "string" || !digest) {
    throw new Error(`missing source.digest in leaf page state output: ${stdout}`);
  }
  return digest;
}

type PageLayout = "column" | "workspace" | null;

/** Build a complete authored HTML document around `body`. */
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

export interface SeedEvent {
  readonly id?: string;
  readonly kind: keyof EventMap;
  readonly author: "user" | "agent" | "page";
  readonly [key: string]: unknown;
}

type CarriedEvent = SeedEvent & {
  readonly id: string;
  readonly ts: string;
  readonly attention: boolean;
};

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
  /** Files written under `<pageDir>` before initial stamping, by path: a `page/`
   *  module, package registry or widget, or a `media/` capture. */
  readonly files?: Readonly<Record<string, string | Uint8Array>>;
  /** Carried log records appended to `events.jsonl` after initial stamping. */
  readonly events?: readonly SeedEvent[];
  readonly pageFilesDir?: string;
  readonly comments?: number;
  readonly lifetime?: "temporary" | "persistent";
  readonly host?: string;
}

export interface ServedPage {
  /** Handoff URL for the latest stamped version (`versions/v<version>.html?t=...`). */
  readonly url: string;
  /** Root handoff URL printed by `leaf server run --lifetime temporary`. */
  readonly baseUrl: string;
  readonly pageDir: string;
  /** Number of stamped versions (1 for `serve()`, or total versions for `serve.authored()`). */
  readonly version: number;
  versionUrl(version: number): string;
  publish(version: number, html: string, note: string): Promise<StampResult>;
  postEvent(event: Readonly<Record<string, unknown>>): Promise<ServedEvent>;
  appendEvent(event: SeedEvent): Promise<CarriedEvent>;
  nudge(): void;
  readEvents(): Promise<ServedEvent[]>;
  /** Run an eligible warm command (`page`, `data`, `thread`, `task`, `file`, `session`,
   *  `delivery`) through the worker's `leaf-host`. */
  run(
    args: readonly string[],
    options?: {
      readonly input?: string | undefined;
      readonly env?: NodeJS.ProcessEnv | undefined;
    },
  ): Promise<string>;
  /** Run an eligible warm command through the worker's `leaf-host` and parse the
   *  trailing JSON line from stdout. */
  leafJson<T = Record<string, unknown>>(
    args: readonly string[],
    options?: {
      readonly input?: string | undefined;
      readonly env?: NodeJS.ProcessEnv | undefined;
    },
  ): Promise<T>;
  /** Store a data source's value, raw where it is text, and return its revision. */
  setData(source: string, value: unknown): Promise<string>;
  /** Post an agent reply directly through `Thread.postReply`. */
  postReply(
    address: ReplyAddress,
    text: string,
    options?: ReplyOptions,
  ): Promise<ServedEvent>;
  /** Record a `turn_failed` receipt directly through `Thread.failAnswer`. */
  failAnswer(responds: string): Promise<ServedEvent>;
  /** Freeze one logged event into a delivery batch. */
  freezeEvent(eventId: string): Promise<DeliveryBatch>;
  /** Record that the claiming session took `eventIds` in (or failed to) through
   *  `Delivery.recordPickup`. */
  pickUp(eventIds: readonly string[], failure?: string): Promise<void>;
  takeWaitLease(): Promise<() => Promise<void>>;
  /** Hold a live Codex claim and wait lease for this server's lifetime, returning a
   *  `postReply` helper voiced as Codex. */
  claimForCodex(): Promise<
    (
      address: ReplyAddress,
      text: string,
      options?: Omit<ReplyOptions, "identity">,
    ) => Promise<ServedEvent>
  >;
  stop(): Promise<void>;
}

/** One carried log record: an agent's never asks for attention, a user's does. */
function carriedRecord(event: SeedEvent): CarriedEvent {
  return {
    id: crypto.randomBytes(4).toString("hex"),
    ts: new Date().toISOString(),
    attention: event.author === "user",
    ...event,
  };
}

function carriedLine(event: SeedEvent): string {
  return `${JSON.stringify(carriedRecord(event))}\n`;
}

export function authenticatedUrl(baseUrl: string, relativePath: string): string {
  const parsed = new URL(baseUrl);
  const token = parsed.searchParams.get("t");
  const target = new URL(relativePath, parsed);
  if (token !== null) target.searchParams.set("t", token);
  return target.href;
}

/** Admit a user event through the served page's `/api/event` endpoint without going
 *  through browser page routes or the traffic watcher. */
export async function postUserEvent(
  baseUrl: string,
  event: Readonly<Record<string, unknown>>,
): Promise<ServedEvent> {
  const response = await fetch(authenticatedUrl(baseUrl, "/api/event"), {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(event),
  });
  const body = (await response.json()) as ServedEventResponse;
  if (!response.ok || !body.ok) {
    throw new Error(
      `POST /api/event failed (${response.status}): ${JSON.stringify(body)}`,
    );
  }
  return body.event;
}

export async function startServer(
  pageDir: string,
  env: NodeJS.ProcessEnv,
  lifetime: "temporary" | "persistent",
  port?: number,
  host?: string,
): Promise<{ readonly baseUrl: string; stop(): Promise<void> }> {
  const portArgs = port === undefined ? [] : ["--port", String(port)];
  const hostArgs = host === undefined ? [] : ["--host", host];
  const child = spawn(
    LEAF,
    ["server", "run", "--lifetime", lifetime, ...portArgs, ...hostArgs, pageDir],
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
              `leaf server run --lifetime ${lifetime} ${pageDir} did not print its URL within ${SERVED_TIMEOUT_MS}ms\n${stderrChunks.join("")}`,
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

interface AuthoredOptions {
  /** Omit the fixture's companion `.jsonl` seed log. */
  readonly log?: false;
}

export interface ServeFixture {
  (html: string, options?: ServeOptions): Promise<ServedPage>;
  authored(sourceOrName: string, options?: AuthoredOptions): Promise<ServedPage>;
  readonly servers: readonly ServedPage[];
  stopAll(): Promise<void>;
}

export function createServeFixture(
  sessionDir: string,
  env: NodeJS.ProcessEnv,
  templates: PageTemplateCache,
  host: LeafHost,
): ServeFixture {
  templates.shareInstalled(env);
  const servers: ServedPage[] = [];
  let nextPageIndex = 0;

  const wrapRunning = (
    pageDir: string,
    running: { readonly baseUrl: string; stop(): Promise<void> },
    version = 1,
  ): ServedPage => {
    const served: ServedPage = {
      url: authenticatedUrl(running.baseUrl, `versions/v${version}.html`),
      baseUrl: running.baseUrl,
      pageDir,
      version,
      versionUrl(v: number) {
        return authenticatedUrl(running.baseUrl, `versions/v${v}.html`);
      },
      async publish(v: number, nextHtml: string, note: string) {
        const source = nextHtml.replace(
          "</body>",
          `<!-- test revision ${v} -->\n</body>`,
        );
        const digest = await readSourceDigest(host, pageDir, env);
        const candidateDir = `${pageDir}.candidate-${v}`;
        fs.mkdirSync(candidateDir);
        try {
          const existingPageAssets = path.join(pageDir, "page");
          if (fs.existsSync(existingPageAssets)) {
            fs.cpSync(existingPageAssets, path.join(candidateDir, "page"), {
              recursive: true,
            });
          }
          fs.writeFileSync(path.join(candidateDir, "index.html"), source, "utf8");
          const next = await stampVersion(host, pageDir, note, env, {
            candidateDir,
            digest,
          });
          if (next.version !== v) {
            throw new Error(`expected stamped version ${v}, got ${next.version}`);
          }
          return next;
        } finally {
          fs.rmSync(candidateDir, { recursive: true, force: true });
        }
      },
      postEvent(event: Readonly<Record<string, unknown>>) {
        return postUserEvent(running.baseUrl, event);
      },
      async appendEvent(event: SeedEvent) {
        const record = carriedRecord(event);
        await host.appendEvents(pageDir, [record], env);
        return record;
      },
      nudge() {
        const now = new Date();
        fs.utimesSync(path.join(pageDir, "events.jsonl"), now, now);
      },
      async readEvents() {
        return [...(await host.events(pageDir, env))];
      },
      run(args, options) {
        return host.run(args, options?.env ?? env, options?.input);
      },
      async leafJson<T = Record<string, unknown>>(
        args: readonly string[],
        options?: {
          readonly input?: string | undefined;
          readonly env?: NodeJS.ProcessEnv | undefined;
        },
      ): Promise<T> {
        const stdout = await host.run(args, options?.env ?? env, options?.input);
        return JSON.parse(stdout.trim().split("\n").at(-1)!) as T;
      },
      async setData(source, value) {
        const [text, ...raw] =
          typeof value === "string" ? [value, "--raw"] : [JSON.stringify(value)];
        const stdout = await host.run(
          ["data", "set", pageDir, source, `--text=${text}`, ...raw],
          env,
        );
        return (JSON.parse(stdout) as { revision: string }).revision;
      },
      postReply: (address, text, replyOptions) =>
        host.postReply(pageDir, address, text, env, replyOptions),
      failAnswer: (responds) => host.failAnswer(pageDir, responds, env),
      freezeEvent: (eventId) => host.freezeEvent(pageDir, eventId, env),
      pickUp: (eventIds, failure) => host.pickUp(pageDir, eventIds, env, failure),
      takeWaitLease: () => host.takeWaitLease(pageDir, env),
      async claimForCodex() {
        await host.claimCodex(running.baseUrl, pageDir, env);
        return (address, text, replyOptions) =>
          host.postReply(pageDir, address, text, env, {
            ...replyOptions,
            identity: { agent: "Codex", session: "codex-thread" },
          });
      },
      stop: running.stop,
    };
    servers.push(served);
    return served;
  };

  const serveFn = async (html: string, options?: ServeOptions): Promise<ServedPage> => {
    // Allocate synchronously before the first await so concurrent `serve()` calls
    // never collide on one page directory.
    const pageDir = path.join(sessionDir, `page${nextPageIndex++}`);
    const hasSessionPackage = (options?.packages ?? []).some((pkg) =>
      path.isAbsolute(pkg),
    );
    if (hasSessionPackage) {
      const selected = normalizePackages(
        options?.packages?.map((pkg) =>
          path.isAbsolute(pkg) ? `./${path.relative(sessionDir, pkg)}` : pkg,
        ),
        options?.reading ?? true,
      );
      await runLeaf(["page", "init", ...packageSelectionArgs(selected), pageDir], env, {
        cwd: sessionDir,
      });
    } else {
      await templates.copyTo(pageDir, options);
    }
    if (options?.pageFilesDir) {
      fs.cpSync(options.pageFilesDir, path.join(pageDir, "page"), {
        recursive: true,
      });
    }
    fs.writeFileSync(path.join(pageDir, "index.html"), html, "utf8");
    for (const [name, content] of Object.entries(options?.files ?? {})) {
      const target = path.join(pageDir, name);
      fs.mkdirSync(path.dirname(target), { recursive: true });
      fs.writeFileSync(target, content);
    }
    const stamped = await stampVersion(host, pageDir, "t", env);
    if (stamped.revision !== 1) {
      throw new Error(`expected initial revision 1, got ${stamped.revision}`);
    }
    fs.appendFileSync(
      path.join(pageDir, "events.jsonl"),
      (options?.events ?? []).map(carriedLine).join(""),
    );
    const running =
      options?.lifetime === "persistent"
        ? await startServer(pageDir, env, "persistent", undefined, options.host)
        : await host.serve(pageDir, env);
    const served = wrapRunning(pageDir, running);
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
    async authored(
      sourceOrName: string,
      options?: AuthoredOptions,
    ): Promise<ServedPage> {
      const pageDir = path.join(sessionDir, `page${nextPageIndex++}`);
      const versions = await host.prepareAuthored(
        sourceOrName,
        pageDir,
        env,
        options?.log,
      );
      const running = await host.serve(pageDir, env);
      return wrapRunning(pageDir, running, versions);
    },
    async stopAll() {
      for (const server of servers.slice().reverse()) {
        await server.stop();
      }
      servers.length = 0;
    },
  });
}
