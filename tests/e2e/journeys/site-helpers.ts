/** Shared worker-scoped site build, local server launcher, and failure-matching
 *  helpers for published-site, website-server, and distribution journey specs. */
import { execFile, spawn } from "node:child_process";
import { once } from "node:events";
import fs from "node:fs";
import path from "node:path";
import readline from "node:readline";
import { expect } from "playwright/test";
import { SITE_MANIFEST } from "../../../worker/server/constants.ts";
import { test as baseTest } from "../harness/fixtures.ts";
import { REPO_ROOT } from "../harness/session.ts";

export { SITE_MANIFEST };

export interface RunningWebsiteServer {
  readonly origin: string;
  log(): string;
  stop(): Promise<void>;
}

/** Run a server until `stop`, once a line of its stdout announces its address. */
export async function startServerProcess(
  command: string,
  args: readonly string[],
  options: { readonly cwd: string; readonly env: NodeJS.ProcessEnv },
  announced: (record: Readonly<Record<string, unknown>>) => string | null,
): Promise<RunningWebsiteServer> {
  const child = spawn(command, args, { ...options, stdio: ["ignore", "pipe", "pipe"] });
  const exited = once(child, "exit");
  const said: string[] = [];
  child.stderr.on("data", (chunk) => said.push(String(chunk)));
  const lines = readline.createInterface({ input: child.stdout });
  const stop = async () => {
    child.kill("SIGTERM");
    await exited;
  };
  const origin = await new Promise<string | null>((resolve) => {
    let settled = false;
    lines.on("line", (line) => {
      said.push(line);
      if (settled || !line.startsWith("{")) return;
      const address = announced(JSON.parse(line));
      if (address !== null) {
        settled = true;
        resolve(address);
      }
    });
    lines.once("close", () => resolve(null));
  });
  if (origin !== null) return { origin, log: () => said.join("\n"), stop };
  await exited;
  throw new Error(`${command} ended before serving:\n${said.join("\n")}`);
}

/** Start `worker/server/main.ts serve` on an ephemeral port against `siteRoot`. */
export const startWebsiteServerProcess = (siteRoot: string, env: NodeJS.ProcessEnv) =>
  startServerProcess(
    "bun",
    [
      "--no-install",
      "--no-env-file",
      "--config=/dev/null",
      `--tsconfig-override=${path.join(REPO_ROOT, "server", "vendor", "tsconfig.json")}`,
      path.join(REPO_ROOT, "worker", "server", "main.ts"),
      "serve",
      "--port",
      "0",
      "--site-root",
      siteRoot,
    ],
    { cwd: REPO_ROOT, env },
    ({ event, port }) =>
      event === "container_http_ready" ? `http://127.0.0.1:${String(port)}` : null,
  );

function runSiteBuild(outDir: string, env: NodeJS.ProcessEnv): Promise<void> {
  return new Promise((resolve, reject) => {
    execFile(
      path.join(REPO_ROOT, "dev", "leaf-dev"),
      ["site", "build", "--checkout", "--output", outDir],
      {
        cwd: REPO_ROOT,
        env,
        maxBuffer: 32 * 1024 * 1024,
      },
      (err, stdout, stderr) => {
        if (!err) {
          resolve();
          return;
        }
        reject(
          new Error(`leaf-dev site build failed:\n${stdout}\n${stderr}`, {
            cause: err,
          }),
        );
      },
    );
  });
}

type ServePublishedExample = (name: string) => {
  readonly pageDir: string;
  readonly url: string;
};

interface SiteWorkerFixtures {
  builtSite: string;
  hostedSite: { readonly origin: string; readonly siteDir: string };
}

interface SiteTestFixtures {
  websiteServers: RunningWebsiteServer[];
  servedExample: ServePublishedExample;
}

/** Playwright `test` extended with one worker-scoped site build, one shared website
 *  server over a copy of it (`hostedSite`), and a per-test disposable server. */
export const siteTest = baseTest.extend<SiteTestFixtures, SiteWorkerFixtures>({
  builtSite: [
    async ({ workerSession }, use) => {
      const siteDir = path.join(workerSession.dir, "site");
      await runSiteBuild(siteDir, workerSession.env);
      await use(siteDir);
    },
    { scope: "worker", timeout: 0 },
  ],

  hostedSite: [
    async ({ builtSite, workerSession }, use) => {
      const siteDir = path.join(workerSession.dir, "hosted", "site");
      fs.cpSync(builtSite, siteDir, { recursive: true });
      const server = await startWebsiteServerProcess(siteDir, workerSession.env);
      try {
        await use({ origin: server.origin, siteDir });
      } finally {
        await server.stop();
      }
    },
    { scope: "worker" },
  ],

  // Pages close before `serve` tears down (`watchedBrowser`), and `serve` before these.
  websiteServers: async ({ isolatedSession: _ }, use, testInfo) => {
    const running: RunningWebsiteServer[] = [];
    try {
      await use(running);
    } finally {
      for (const [index, server] of running.entries()) {
        await server.stop();
        if (testInfo.status !== testInfo.expectedStatus) {
          const output = server.log();
          if (output) {
            await testInfo.attach(`website-server-${index}.log`, {
              body: output,
              contentType: "text/plain",
            });
          }
        }
      }
    }
  },
  serve: async ({ serve, websiteServers: _ }, use) => use(serve),

  servedExample: async ({ builtSite, isolatedSession, websiteServers }, use) => {
    const siteDir = path.join(isolatedSession.dir, "site");
    fs.mkdirSync(path.join(siteDir, "examples"), { recursive: true });
    fs.cpSync(path.join(builtSite, SITE_MANIFEST), path.join(siteDir, SITE_MANIFEST));
    const server = await startWebsiteServerProcess(siteDir, isolatedSession.env);
    websiteServers.push(server);
    await use((name) => {
      const pageDir = path.join(siteDir, "examples", name);
      fs.cpSync(path.join(builtSite, "examples", name), pageDir, { recursive: true });
      return { pageDir, url: `${server.origin}/examples/${name}/` };
    });
  },
});

export { expect };

const MODULE_LOAD_FAILED =
  /^\[JavaScript Warning: "Loading failed for the module with source “([^”]+)”/;
const CORS_LOAD_FAILED =
  /^\[JavaScript (?:Error: "Cross-Origin Request Blocked: .*? the remote resource at (\S+)\. \(Reason|Warning: "Module source URI is not allowed in this document: “([^”]+)”)/;

/** The URL a browser console problem reports as failed to load, across Chromium and Firefox. */
export function failedLoad(problem: {
  readonly values: Readonly<Record<string, unknown>>;
}): string | null {
  const text = typeof problem.values["text"] === "string" ? problem.values["text"] : "";
  if (text.startsWith("Failed to load resource:")) {
    return typeof problem.values["url"] === "string" ? problem.values["url"] : null;
  }
  const moduleMatch = MODULE_LOAD_FAILED.exec(text);
  if (moduleMatch?.[1]) return moduleMatch[1];
  const corsMatch = CORS_LOAD_FAILED.exec(text);
  return corsMatch?.[1] ?? corsMatch?.[2] ?? null;
}
