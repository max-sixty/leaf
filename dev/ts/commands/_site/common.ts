/**
 * Shared paths, clean subprocess environment, Leaf runner, local server supervision,
 * and Playwright headless-shell helpers for `leaf-dev site`.
 */
import fs from "node:fs";
import path from "node:path";
import { BunServices } from "@effect/platform-bun";
import {
  Clock,
  Effect,
  type FileSystem,
  Layer,
  type Path,
  Scope,
  Stream,
} from "effect";
import { CliError } from "effect/cli";
import { ChildProcess, ChildProcessSpawner } from "effect/process";
import type * as Playwright from "playwright-core";
import { HARNESS_IDENTITY_ENV_VARS } from "../../../../server/platform/env.ts";
import { errorMessage } from "../../../../server/platform/refusals.ts";
import {
  oneFrame,
  scopedRenderContext,
  scopedRenderPage,
  waitForProbe,
  waitUntilReady,
} from "../../../../server/render/probes.ts";
import { LiveServingLayer } from "../../../../server/serving-layer.ts";
import { userError } from "../../lib/cli.ts";
import { runChecked } from "../../lib/process.ts";
import { REPO_ROOT } from "../../lib/repo.ts";

export const SITE = path.join(REPO_ROOT, ".tmp", "site");
export const HOSTED_PACKAGE = "worker/hosted-agent";
export const SOCIAL_CARD = "demo/session-card.png";
export const FILM = "film/uncut.mp4";
const PERSON_SCRIPT = path.join(REPO_ROOT, "dev", "leaf_dev", "person.js");

const IDENTITY_VARIABLES: ReadonlySet<string> = new Set(HARNESS_IDENTITY_ENV_VARS);

export const SiteServingLayer = LiveServingLayer.pipe(
  Layer.provideMerge(BunServices.layer),
);

export const asUserError = (cause: unknown): CliError.UserError =>
  cause instanceof CliError.UserError ? cause : userError(errorMessage(cause), cause);

export const tryAsync = <A>(
  fn: () => Promise<A>,
): Effect.Effect<A, CliError.UserError> =>
  Effect.tryPromise({ try: fn, catch: asUserError });

/** The sibling tree exposed through Cloudflare's static asset binding. */
export const assetSite = (out: string): string =>
  path.join(path.dirname(out), `${path.basename(out)}-assets`);

/** The website's sibling installation: prepared Leaf and `worker/server` beside it. */
export const installTree = (out: string): string =>
  path.join(path.dirname(out), `${path.basename(out)}-install`);

/** The lock a build of `out` holds while it writes, and a reader of it takes. */
export const siteLock = (out: string): string =>
  path.join(path.dirname(out), `${path.basename(out)}.lock`);

/** The website's Bun server as its container runs it. */
export const serveSite = (): Array<string> => [
  "bun",
  "--no-install",
  "--no-env-file",
  "--config=/dev/null",
  `--tsconfig-override=${path.join(REPO_ROOT, "server", "vendor", "tsconfig.json")}`,
  path.join(REPO_ROOT, "worker", "server", "main.ts"),
  "serve",
];

/** This process's environment scrubbed of any invoking harness session identity. */
export const cleanEnvironment = (
  extra: Readonly<Record<string, string>> = {},
): Record<string, string> => {
  const env: Record<string, string> = {};
  for (const [key, value] of Object.entries(Bun.env)) {
    if (value !== undefined && !IDENTITY_VARIABLES.has(key)) env[key] = value;
  }
  return { ...env, ...extra };
};

export type LeafRunner = (
  args: ReadonlyArray<string>,
  options?: { readonly input?: string },
) => Effect.Effect<string, CliError.UserError, ChildProcessSpawner.ChildProcessSpawner>;

/** Create a runner invoking `bin/leaf` from `install` (default: this checkout). */
export const makeLeafRunner = (
  install: string = REPO_ROOT,
  env?: Readonly<Record<string, string>>,
): LeafRunner => {
  const launcher = path.join(install, "bin", "leaf");
  return (args, options) =>
    runChecked(launcher, args, {
      cwd: REPO_ROOT,
      env: env ?? cleanEnvironment(),
      ...(options?.input !== undefined ? { stdin: options.input } : {}),
      label: `leaf ${args.join(" ")}`,
    });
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
  readonly env?: Readonly<Record<string, string>>;
}): Effect.Effect<
  string,
  CliError.UserError,
  Scope.Scope | ChildProcessSpawner.ChildProcessSpawner
> =>
  Effect.gen(function* () {
    fs.mkdirSync(path.dirname(options.logPath), { recursive: true });
    fs.writeFileSync(options.logPath, "");
    const spawner = yield* ChildProcessSpawner.ChildProcessSpawner;
    const [program, ...args] = options.command;
    const handle = yield* spawner
      .spawn(
        ChildProcess.make(program!, args, {
          cwd: options.cwd ?? REPO_ROOT,
          ...(options.env !== undefined ? { env: options.env, extendEnv: false } : {}),
          stdin: "ignore",
          stdout: "pipe",
          stderr: "pipe",
        }),
      )
      .pipe(Effect.mapError(asUserError));

    const append = (chunk: Uint8Array) =>
      Effect.sync(() => fs.appendFileSync(options.logPath, chunk));
    yield* Effect.forkScoped(
      Stream.runForEach(handle.stdout, append).pipe(Effect.ignore),
    );
    yield* Effect.forkScoped(
      Stream.runForEach(handle.stderr, append).pipe(Effect.ignore),
    );

    yield* Effect.addFinalizer((exit) =>
      exit._tag === "Failure"
        ? Effect.sync(() => dumpLog(options.logPath))
        : Effect.void,
    );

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

/** Launch Playwright's pinned Chromium headless shell inside `Scope`. */
export const scopedHeadlessShell: Effect.Effect<
  Playwright.Browser,
  CliError.UserError,
  Scope.Scope
> = Effect.acquireRelease(
  tryAsync(async () => (await import("playwright-core")).chromium.launch()),
  (browser) => Effect.promise(() => browser.close().catch(() => undefined)),
);

const HELD_CARET_STYLE = `* { caret-animation: manual !important; }
@supports not (caret-animation: manual) {
  * { caret-color: transparent !important; }
}`;

/** Open a scoped Playwright tab configured like `leaf_dev.browser.tab`. */
export const scopedTab = (
  browser: Playwright.Browser,
  options: {
    readonly width: number;
    readonly height: number;
    readonly scale?: number;
  },
): Effect.Effect<Playwright.Page, CliError.UserError, Scope.Scope> =>
  Effect.gen(function* () {
    const context = yield* scopedRenderContext(browser, {
      viewport: { width: options.width, height: options.height },
      deviceScaleFactor: options.scale ?? 1,
      colorScheme: "light",
      reducedMotion: "reduce",
    }).pipe(Effect.mapError(asUserError));
    yield* tryAsync(() => context.addInitScript({ path: PERSON_SCRIPT }));
    return yield* scopedRenderPage(context).pipe(Effect.mapError(asUserError));
  });

/** Capture a viewport PNG screenshot holding caret blink still. */
export const screenshot = (
  page: Playwright.Page,
): Effect.Effect<Uint8Array, CliError.UserError> =>
  tryAsync(
    async () =>
      new Uint8Array(
        await page.screenshot({ caret: "initial", style: HELD_CARET_STYLE }),
      ),
  );

/** Wait until a page is ready, its fonts have loaded, and `pageSettled` holds. */
export const settlePage = (
  page: Playwright.Page,
): Effect.Effect<void, CliError.UserError, FileSystem.FileSystem | Path.Path> =>
  Effect.gen(function* () {
    yield* oneFrame(page);
    yield* waitUntilReady(page);
    yield* tryAsync(() =>
      page.evaluate(
        () =>
          (
            globalThis as typeof globalThis & {
              readonly document: {
                readonly fonts: { readonly ready: Promise<unknown> };
              };
            }
          ).document.fonts.ready,
      ),
    );
    yield* waitForProbe(page, "pageSettled");
    yield* oneFrame(page);
    yield* waitUntilReady(page);
  }).pipe(Effect.mapError(asUserError));
