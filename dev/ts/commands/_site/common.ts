/**
 * Shared paths, clean subprocess environment, Leaf runner, and local server
 * supervision for `leaf-dev site`.
 */
import fs from "node:fs";
import path from "node:path";
import { BunServices } from "@effect/platform-bun";
import { Clock, Effect, Layer, Scope } from "effect";
import type { CliError } from "effect/cli";
import { ChildProcess, ChildProcessSpawner } from "effect/process";
import { HARNESS_IDENTITY_ENV_VARS } from "../../../../server/platform/env.ts";
import { LiveServingLayer } from "../../../../server/serving-layer.ts";
import { SITE_MANIFEST } from "../../../../worker/server/constants.ts";
import { asUserError, tryUser, userError } from "../../lib/cli.ts";
import type { LeafRunner } from "../../lib/page-fixtures.ts";
import { runChecked } from "../../lib/process.ts";
import { REPO_ROOT } from "../../lib/repo.ts";

export const SITE = path.join(REPO_ROOT, ".tmp", "site");
export const HOSTED_PACKAGE = "worker/hosted-agent";
export const SOCIAL_CARD = "demo/session-card.png";
export const FILM = "film/uncut.mp4";

const IDENTITY_VARIABLES: ReadonlySet<string> = new Set(HARNESS_IDENTITY_ENV_VARS);

export const SiteServingLayer = LiveServingLayer.pipe(
  Layer.provideMerge(BunServices.layer),
);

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
  "--no-install",
  "--no-env-file",
  "--config=/dev/null",
  `--tsconfig-override=${path.join(install, "server", "vendor", "tsconfig.json")}`,
  path.join(install, "worker", "server", "main.ts"),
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

/** Create a runner invoking `bin/leaf` from `install` (default: this checkout). */
export const makeLeafRunner = (
  install: string = REPO_ROOT,
  env?: Readonly<Record<string, string>>,
): LeafRunner => {
  const launcher = path.join(install, "bin", "leaf");
  return (args, inputText) =>
    runChecked(launcher, args, {
      cwd: REPO_ROOT,
      env: env ?? cleanEnvironment(),
      ...(inputText !== undefined ? { stdin: inputText } : {}),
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
