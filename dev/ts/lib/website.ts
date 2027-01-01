/**
 * Shared website build paths, local server supervision, Playwright startup/session
 * probes, and local `wrangler dev` + Docker container lifecycle shared by
 * `leaf-dev site`, `leaf-dev journey`, and `leaf-dev eval`.
 */
import fs from "node:fs";
import { createRequire } from "node:module";
import os from "node:os";
import path from "node:path";
import type { BunServices } from "@effect/platform-bun";
import {
  Clock,
  Duration,
  Effect,
  FileSystem,
  Option,
  type Scope,
  Stream,
} from "effect";
import type { CliError } from "effect/cli";
import { ChildProcess, ChildProcessSpawner } from "effect/process";
import type * as Playwright from "playwright-core";
import { parse as parseToml } from "smol-toml";
import { FileLock } from "../../../server/platform/file-lock.ts";
import { errorMessage } from "../../../server/platform/refusals.ts";
import { parseJsonlObjects } from "../../../server/records/events.ts";
import { collectPageErrors } from "../../../server/render/console.ts";
import {
  formatConsoleFinding,
  type RenderFinding,
} from "../../../server/render/findings.ts";
import { SERVED_TIMEOUT_MS } from "../../../server/render/readiness.ts";
import { SITE_MANIFEST } from "../../../worker/server/constants.ts";
import { readStrippedTs } from "../../../tests/e2e/harness/in-page.ts";
import { copyWorkingTree } from "./arms.ts";
import { waitUntilReady } from "./browser.ts";
import { evidenceDirectory } from "./cli.ts";
import { asUserError, checkFlag, tryUser, userError } from "./errors.ts";
import { answered, type PageStateSnapshot, readState } from "./page-client.ts";
import { ISOLATED_BUN_FLAGS, runChecked, runProcess } from "./process.ts";
import { REPO_ROOT } from "./repo.ts";

export const SITE = path.join(REPO_ROOT, ".tmp", "site");
export const HOSTED_PACKAGE = "worker/hosted-agent";

const STARTUP_SCRIPT = path.join(REPO_ROOT, "dev", "scripts", "startup.js");
const WEBSITE_SCRIPT = path.join(REPO_ROOT, "dev", "in_page", "website.ts");
export const PERSON_SCRIPT = path.join(REPO_ROOT, "dev", "scripts", "person.js");
export const WRANGLER_SERVER = path.join(
  REPO_ROOT,
  "dev",
  "scripts",
  "wrangler_server.mjs",
);

// ============================================================================
// Site build paths & local server supervision
// ============================================================================

/** The sibling tree exposed through Cloudflare's static asset binding. */
export const assetSite = (out: string): string =>
  path.join(path.dirname(out), `${path.basename(out)}-assets`);

/** The website's sibling installation: prepared Leaf and `worker/server` beside it. */
export const installTree = (out: string): string =>
  path.join(path.dirname(out), `${path.basename(out)}-install`);

/** The lock a build of `out` holds while it writes, and a reader of it takes. */
export const siteLock = (out: string): string =>
  path.join(path.dirname(out), `${path.basename(out)}.lock`);

/** The release `leaf-dev site build` last built. */
export const builtRelease = (
  siteDir: string = SITE,
): Effect.Effect<string, CliError.UserError> =>
  tryUser(() => {
    const manifest = JSON.parse(
      fs.readFileSync(path.join(siteDir, SITE_MANIFEST), "utf8"),
    ) as { readonly release: string };
    return manifest.release;
  });

/** The website's Bun server as its container runs it. */
export const serveSite = (install: string = REPO_ROOT): Array<string> => [
  "bun",
  ...ISOLATED_BUN_FLAGS,
  `--tsconfig-override=${path.join(install, "server", "vendor", "tsconfig.json")}`,
  path.join(install, "worker", "server", "main.ts"),
];

/** The installation of the Codex that the container runs (`worker/Dockerfile`): the release
 *  `package.json` pins, as this machine has it. Its program is `bin/codex`. */
export const hostedCodex = (): string => {
  const codex = createRequire(
    createRequire(import.meta.url).resolve("@openai/codex/package.json"),
  );
  const native = codex.resolve(
    `@openai/codex-${process.platform}-${process.arch}/package.json`,
  );
  const vendor = path.join(path.dirname(native), "vendor");
  return path.join(vendor, fs.readdirSync(vendor)[0]!);
};

const announcedOrigin = (logPath: string, event: string): string | null => {
  if (!fs.existsSync(logPath)) return null;
  for (const line of fs.readFileSync(logPath, "utf8").split("\n")) {
    if (!line.startsWith("{")) continue;
    try {
      const record = JSON.parse(line) as {
        readonly event?: unknown;
        readonly port?: unknown;
      };
      if (record.event === event && typeof record.port === "number") {
        return `http://127.0.0.1:${record.port}`;
      }
    } catch {
      // ignore partial lines while writing
    }
  }
  return null;
};

const answersHttp = async (url: string): Promise<boolean> => {
  try {
    return (await fetch(url, { signal: AbortSignal.timeout(1_000) })).ok;
  } catch {
    return false;
  }
};

const dumpLog = (logPath: string): void => {
  try {
    if (fs.existsSync(logPath)) process.stderr.write(fs.readFileSync(logPath));
  } catch {
    // best-effort log dump
  }
};

/** Run a local server inside `Scope`, logging output to `logPath` and dumping it on failure. */
export const scopedServer = (options: {
  readonly command: ReadonlyArray<string>;
  readonly logPath: string;
  readonly event: string;
  readonly healthPath: string;
  readonly patienceSeconds: number;
  readonly cwd?: string;
  readonly env?: Readonly<Record<string, string | undefined>>;
  readonly appendLog?: boolean;
}): Effect.Effect<
  string,
  CliError.UserError,
  Scope.Scope | ChildProcessSpawner.ChildProcessSpawner
> =>
  Effect.gen(function* () {
    fs.mkdirSync(path.dirname(options.logPath), { recursive: true });
    // Register in order: close fd (last), dump log on failure (after child stops),
    // spawn child (first of these three, so shutdown lines land in logPath before dump).
    const fd = yield* Effect.acquireRelease(
      Effect.sync(() => fs.openSync(options.logPath, options.appendLog ? "a" : "w")),
      (opened) => Effect.sync(() => fs.closeSync(opened)),
    );
    yield* Effect.addFinalizer((exit) =>
      exit._tag === "Failure"
        ? Effect.sync(() => dumpLog(options.logPath))
        : Effect.void,
    );
    const spawner = yield* ChildProcessSpawner.ChildProcessSpawner;
    const [program, ...args] = options.command;
    const handle = yield* spawner
      .spawn(
        ChildProcess.make(program!, args, {
          cwd: options.cwd ?? REPO_ROOT,
          ...(options.env !== undefined ? { env: options.env, extendEnv: false } : {}),
          stdin: "ignore",
          stdout: fd,
          stderr: fd,
        }),
      )
      .pipe(Effect.mapError(asUserError));

    const deadline = (yield* Clock.currentTimeMillis) + options.patienceSeconds * 1_000;
    while (true) {
      const origin = announcedOrigin(options.logPath, options.event);
      if (origin !== null) {
        const ok = yield* Effect.promise(() =>
          answersHttp(`${origin}${options.healthPath}`),
        );
        if (ok) return origin;
      }
      if (!(yield* handle.isRunning.pipe(Effect.orElseSucceed(() => false)))) {
        return yield* userError(`${program} exited before serving`);
      }
      if ((yield* Clock.currentTimeMillis) >= deadline) {
        return yield* userError(`${program} did not serve`);
      }
      yield* Effect.sleep("100 millis");
    }
  });

// ============================================================================
// Playwright startup & website session helpers
// ============================================================================

async function attachStartupObservers(
  page: Playwright.Page,
): Promise<Array<RenderFinding>> {
  await page.addInitScript({ path: STARTUP_SCRIPT });
  await page.addInitScript({ content: readStrippedTs(WEBSITE_SCRIPT) });
  const failures: Array<RenderFinding> = [];
  collectPageErrors(page, failures);
  return failures;
}

export const saidErrors = (failures: ReadonlyArray<RenderFinding>): string =>
  failures.length > 0 ? failures.map(formatConsoleFinding).join("; ") : "none";

export const startupReading = (
  page: Playwright.Page,
): Promise<Record<string, unknown>> =>
  page.evaluate<Record<string, unknown>>("window.__leafStartup.reading()");

export const startupProfile = (
  startup: Readonly<Record<string, unknown>>,
): Record<string, unknown> => {
  const presented = startup["presented"] as Readonly<Record<string, unknown>>;
  const paint = (startup["paint"] ?? {}) as Readonly<Record<string, unknown>>;
  const upgraded = startup["upgraded"] as Readonly<Record<string, unknown>>;
  return {
    htmlFirstByteMs: startup["first_byte"],
    htmlCompleteMs: startup["document"],
    firstContentfulPaintMs: paint["first-contentful-paint"] ?? null,
    javascriptFetchedMs: presented["js_loaded"],
    upgradedMs: upgraded["at"],
    presentedMs: presented["at"],
    requestsAtPresentation: presented["requests"],
    bytesAtPresentation: presented["bytes"],
    javascriptRequestsAtPresentation: presented["js_requests"],
    javascriptBytesAtPresentation: presented["js_bytes"],
    codeRequestsAtPresentation: presented["code_requests"],
    codeBytesAtPresentation: presented["code_bytes"],
    layoutShifts: startup["shifts"],
  };
};

export async function awaitPresentation(
  page: Playwright.Page,
  url: string,
  failures: ReadonlyArray<RenderFinding>,
): Promise<void> {
  try {
    await waitUntilReady(page, null, { through: "presented" });
  } catch (error) {
    throw userError(
      `${url} never presented: ${errorMessage(error)}; browser errors: ${saidErrors(failures)}`,
      error,
    );
  }
}

export async function loadPresented(
  page: Playwright.Page,
  url: string,
  unloaded?: string,
): Promise<readonly [Array<RenderFinding>, Playwright.Response]> {
  const failures = await attachStartupObservers(page);
  const response = await page.goto(url, { waitUntil: "load" });
  if (response === null || !response.ok()) {
    throw userError(unloaded ?? `${url} did not load`);
  }
  await awaitPresentation(page, url, failures);
  return [failures, response];
}

export const activationUrl = (
  pageUrlStr: string,
  { active }: PageStateSnapshot,
): string => new URL(`api/view?revision=${active.revision}`, pageUrlStr).href;

type OpenedSession =
  | {
      readonly ok: true;
      readonly context: Playwright.BrowserContext;
      readonly page: Playwright.Page;
      readonly failures: Array<RenderFinding>;
      readonly url: string;
      readonly stateUrl: string;
      /** The release that answered, where a release did. */
      readonly release: string | undefined;
    }
  | { readonly ok: false; readonly reason: string };

/** Open and activate a user's session, closing its context unless the session is ready. */
export async function openUserSession(
  browser: Playwright.Browser,
  url: string,
  stateUrl: string,
  release: string | null,
  directAgent: boolean,
): Promise<OpenedSession> {
  const context = await browser.newContext();
  let ready = false;
  try {
    context.setDefaultTimeout(SERVED_TIMEOUT_MS);
    await context.addInitScript({ path: PERSON_SCRIPT });
    const page = await context.newPage();
    const [failures] = await loadPresented(
      page,
      url,
      `${url} did not load for its agent`,
    );
    let stateRes = await readState(context.request, stateUrl);
    if (!directAgent) {
      const activation = activationUrl(
        url,
        (await stateRes.json()) as PageStateSnapshot,
      );
      let activationRes: Playwright.APIResponse;
      try {
        activationRes = await context.request.get(activation);
      } catch (err) {
        if (errorMessage(err).includes("read ECONNRESET")) {
          return { ok: false, reason: "lost its activation connection" };
        }
        throw err;
      }
      try {
        await answered(activationRes, activation);
      } catch (err) {
        if (activationRes.status() >= 500) {
          return { ok: false, reason: `failed: ${errorMessage(err)}` };
        }
        throw err;
      }
      if (activationRes.headers()["leaf-session"] !== "active") {
        throw userError(
          `${activation} did not activate a private container for its agent`,
        );
      }
      const headers = release !== null ? { "Leaf-Release": release } : undefined;
      stateRes = await readState(context.request, stateUrl, headers);
      if (stateRes.headers()["leaf-session"] !== "active") {
        throw userError(`${stateUrl} did not reach a private container for its agent`);
      }
    }
    const served = stateRes.headers()["leaf-release"];
    if (release !== null && served !== release) {
      const named = served ? `release ${served.slice(0, 8)}` : "no release";
      const reason = `served ${named}, not ${release.slice(0, 8)}`;
      return { ok: false, reason };
    }
    ready = true;
    return { ok: true, context, page, failures, url, stateUrl, release: served };
  } finally {
    if (!ready) await context.close().catch(() => undefined);
  }
}

// ============================================================================
// Local Worker & Docker page container lifecycle
// ============================================================================

const hostAddressesKey = (): string =>
  Object.entries(os.networkInterfaces())
    .map(([name, addresses]) => {
      const held = (addresses ?? []).map(
        ({ family, address }) => `${family}:${address}`,
      );
      return `${name}=${held.sort().join(",")}`;
    })
    .sort()
    .join(";");

/**
 * Wait for Docker's host interface changes to stop for 2.5 s.
 *
 * Chrome and Docker share only this local host: starting a page container adds
 * a host interface, and Chromium answers an address change by failing in-flight
 * loads with `ERR_NETWORK_CHANGED`, loopback included.
 */
export const waitForHostNetwork = Effect.fn("website.waitForHostNetwork")(
  function* (): Effect.fn.Return<void, CliError.UserError> {
    let previous = hostAddressesKey();
    let now = yield* Clock.currentTimeMillis;
    let quietSince = now;
    const deadline = now + 15_000;
    while (now - quietSince < 2_500) {
      yield* checkFlag(now < deadline, "host interface addresses did not settle");
      yield* Effect.sleep(Duration.millis(100));
      const current = hostAddressesKey();
      now = yield* Clock.currentTimeMillis;
      if (current !== previous) {
        previous = current;
        quietSince = now;
      }
    }
  },
);

const runDocker = (
  args: ReadonlyArray<string>,
  { input, timeoutSeconds = 30 }: { input?: string; timeoutSeconds?: number } = {},
) =>
  runChecked("docker", args, input === undefined ? {} : { stdin: input }).pipe(
    Effect.timeoutOrElse({
      duration: Duration.seconds(timeoutSeconds),
      orElse: () =>
        Effect.fail(
          userError(`docker ${args.join(" ")} timed out after ${timeoutSeconds}s`),
        ),
    }),
  );

export const tempDirectory = (prefix: string) =>
  FileSystem.FileSystem.use((fsSvc) => fsSvc.makeTempDirectoryScoped({ prefix })).pipe(
    Effect.mapError(asUserError),
  );

/** The first `die` event Docker reports for `container` since `since` (Unix seconds). */
const dieEvent = (container: string, since: number) =>
  Effect.scoped(
    Effect.gen(function* () {
      const spawner = yield* ChildProcessSpawner.ChildProcessSpawner;
      const child = yield* spawner.spawn(
        ChildProcess.make(
          "docker",
          [
            "events",
            "--since",
            String(since),
            "--filter",
            `container=${container}`,
            "--filter",
            "event=die",
            "--format",
            "{{.Action}}",
          ],
          { stdin: "ignore", stdout: "pipe", stderr: "ignore" },
        ),
      );
      return yield* child.stdout.pipe(
        Stream.decodeText(),
        Stream.splitLines,
        Stream.filter((line) => line.trim().length > 0),
        Stream.runHead,
      );
    }),
  ).pipe(
    Effect.mapError((error) => userError(errorMessage(error), error)),
    Effect.timeoutOption(Duration.seconds(30)),
    Effect.map(Option.flatten),
  );

const containerFilter = (name: string): string => `name=^workerd-[0-9a-f]+-${name}-`;

const makeLocalWorkerHandle = (
  origin: string,
  release: string,
  name: string,
  evidence: string,
) => {
  const containers = (options?: { readonly includeStopped?: boolean }) =>
    Effect.gen(function* () {
      const listed = yield* runDocker([
        "ps",
        ...(options?.includeStopped ? ["--all"] : []),
        "--filter",
        containerFilter(name),
        "--format",
        "{{json .}}",
      ]);
      const records = parseJsonlObjects(new TextEncoder().encode(listed));
      return new Set(
        records
          .map(
            ({ record }) => record as { readonly ID: string; readonly Image: string },
          )
          .filter(({ Image }) => !Image.includes("cloudflare/proxy-everything"))
          .map(({ ID }) => ID),
      );
    });

  const bun = <T = unknown>(container: string, source: string) =>
    Effect.gen(function* () {
      yield* checkFlag(
        (yield* containers()).has(container),
        "the page container is not owned by this verifier",
      );
      const result = yield* runDocker(
        ["exec", "--interactive", container, "bun", "-"],
        { input: source, timeoutSeconds: 120 },
      );
      const lines = result.trimEnd().split("\n");
      return JSON.parse(lines.at(-1) ?? "") as T;
    });

  const stop = (container: string) =>
    Effect.gen(function* () {
      yield* checkFlag(
        (yield* containers()).has(container),
        "refusing to stop another run's container",
      );
      const stopping = Math.floor((yield* Clock.currentTimeMillis) / 1000);
      yield* runDocker(["stop", "--time", "60", container], { timeoutSeconds: 120 });
      // `docker stop` returns once the container stops running, which can precede the
      // `die` event and the update to the list `docker ps` reads. Wait for that
      // event, so this listing and the verifier's later ones see the container gone.
      yield* checkFlag(
        Option.isSome(yield* dieEvent(container, stopping)),
        "the page container did not report its exit",
      );
      yield* checkFlag(
        !(yield* containers()).has(container),
        "the page container started again after it stopped",
      );
      const code = (yield* runDocker(["wait", container])).trim();
      yield* checkFlag(
        code !== "137",
        "the page container was killed before its server finished stopping",
      );
      yield* waitForHostNetwork();
    });

  const empty = (container: string, paths: ReadonlyArray<string>) =>
    Effect.gen(function* () {
      yield* checkFlag(
        !(yield* containers()).has(container),
        "refusing to change a running page container's files",
      );
      const emptyFile = path.join(yield* tempDirectory("leaf-empty-"), "empty");
      fs.writeFileSync(emptyFile, "");
      for (const target of paths) {
        yield* runDocker(["cp", emptyFile, `${container}:${target}`]);
      }
    }).pipe(Effect.scoped);

  return { origin, release, evidence, containers, bun, stop, empty };
};

export type LocalWorkerHandle = ReturnType<typeof makeLocalWorkerHandle>;

/** What `localWorker` changes of `worker/wrangler.toml`. */
interface WranglerConfig {
  env?: unknown;
  name: string;
  main: string;
  readonly assets: { directory: string };
  readonly containers: ReadonlyArray<{
    readonly images: Readonly<
      Record<string, { dockerfile: string; build_context: string }>
    >;
  }>;
}

/** Serve the built site through `wrangler dev` and its Docker page container (`website-worker`). */
export const localWorker = Effect.fn("website.localWorker")(
  function* (): Effect.fn.Return<
    LocalWorkerHandle,
    CliError.UserError,
    BunServices.BunServices | Scope.Scope
  > {
    const out = yield* evidenceDirectory(path.join(REPO_ROOT, ".tmp", "site-verify"));
    const name = `lv-${Buffer.from(path.basename(out)).toString("hex")}`;
    const imageTag = `${name}:latest`;
    const logPath = path.join(out, "wrangler-dev.log");
    let builtImage: string | null = null;

    yield* Effect.addFinalizer(() =>
      Effect.gen(function* () {
        const listed = yield* runProcess("docker", [
          "ps",
          "--all",
          "--quiet",
          "--filter",
          containerFilter(name),
        ]).pipe(Effect.orElseSucceed(() => ({ exitCode: 0, stdout: "", stderr: "" })));
        const started = listed.stdout.trim().split(/\s+/).filter(Boolean);
        if (started.length > 0) {
          yield* runProcess("docker", ["rm", "--force", ...started]).pipe(
            Effect.ignore,
          );
        }
        if (builtImage !== null) {
          yield* runProcess("docker", ["image", "rm", "--force", builtImage]).pipe(
            Effect.ignore,
          );
        }
      }),
    );

    const root = yield* tempDirectory("leaf-worker-");
    const contextDir = path.join(root, "context");
    yield* copyWorkingTree(contextDir, [
      "worker/Dockerfile",
      "package.json",
      "pnpm-lock.yaml",
      "pnpm-workspace.yaml",
      "worker/codex-config.toml",
    ]);
    yield* FileLock.use((fileLock) =>
      fileLock.withLock(siteLock(SITE), () =>
        Effect.sync(() => {
          for (const [from, to] of [
            [SITE, path.join(contextDir, ".tmp", "site")],
            [installTree(SITE), path.join(contextDir, ".tmp", "site-install")],
            [assetSite(SITE), path.join(root, "assets")],
          ] as const) {
            fs.cpSync(from, to, { recursive: true });
          }
        }),
      ),
    ).pipe(Effect.provide(FileLock.layer), Effect.mapError(asUserError));

    const release = yield* builtRelease(path.join(contextDir, ".tmp", "site"));

    const dockerBuild = yield* runProcess(
      "docker",
      [
        "build",
        "--platform",
        "linux/amd64",
        "--file",
        path.join(contextDir, "worker", "Dockerfile"),
        "--tag",
        imageTag,
        contextDir,
      ],
      { cwd: REPO_ROOT },
    );
    fs.writeFileSync(logPath, dockerBuild.stdout + dockerBuild.stderr);
    if (dockerBuild.exitCode !== 0) {
      return yield* userError(
        `docker build exited ${dockerBuild.exitCode}:\n${dockerBuild.stdout}${dockerBuild.stderr}`,
      );
    }
    builtImage = imageTag;

    const config = parseToml(
      fs.readFileSync(path.join(REPO_ROOT, "worker", "wrangler.toml"), "utf8"),
    ) as unknown as WranglerConfig;
    delete config.env;
    config.name = name;
    config.main = path.join(REPO_ROOT, "worker", "src", "index.ts");
    config.assets.directory = path.join(root, "assets");
    for (const { images } of config.containers) {
      for (const build of Object.values(images)) {
        build.dockerfile = path.join(contextDir, "worker", "Dockerfile");
        build.build_context = contextDir;
      }
    }
    const configPath = path.join(root, "wrangler.json");
    fs.writeFileSync(configPath, JSON.stringify(config));

    const origin = yield* scopedServer({
      command: [
        "node",
        WRANGLER_SERVER,
        REPO_ROOT,
        configPath,
        path.join(root, "state"),
      ],
      cwd: path.join(REPO_ROOT, "worker"),
      logPath,
      appendLog: true,
      event: "local_worker_ready",
      healthPath: "/",
      patienceSeconds: 180,
    });

    const worker = makeLocalWorkerHandle(origin, release, name, out);

    // Registered after `scopedServer`, so LIFO runs this first on failure,
    // appending container logs to `logPath` before `scopedServer` dumps it.
    yield* Effect.addFinalizer((exit) =>
      exit._tag !== "Failure"
        ? Effect.void
        : Effect.gen(function* () {
            const ids = yield* worker
              .containers({ includeStopped: true })
              .pipe(Effect.result);
            if (ids._tag === "Failure") {
              fs.appendFileSync(
                logPath,
                `Cannot collect container logs: ${errorMessage(ids.failure)}\n`,
              );
              return;
            }
            for (const container of ids.success) {
              fs.appendFileSync(logPath, `Container ${container} log:\n`);
              const logs = yield* runProcess("docker", ["logs", container]).pipe(
                Effect.timeoutOption(Duration.seconds(10)),
                Effect.orElseSucceed(() => Option.none()),
              );
              if (Option.isSome(logs)) {
                fs.appendFileSync(logPath, logs.value.stdout + logs.value.stderr);
              }
            }
          }),
    );

    return worker;
  },
);
