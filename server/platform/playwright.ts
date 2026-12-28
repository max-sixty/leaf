/**
 * Effect-scoped host browser discovery and lazy `playwright-core` launcher.
 *
 * `playwright-core` is loaded exclusively via literal `import("playwright-core")`
 * when a browser is actually launched, keeping CLI commands that never open a
 * browser at zero Playwright startup cost.
 */
import {
  Config,
  Data,
  Effect,
  type FileSystem,
  Option,
  type Path,
  Predicate,
  Schema,
  type Scope,
} from "effect";
import * as fs from "node:fs";
import * as path from "node:path";
import type * as Playwright from "playwright-core";
import { BROWSER_EXECUTABLE_VAR } from "./env";
import { sandboxRemedy } from "./sandbox";

export type PlaywrightModule = typeof import("playwright-core");

export { BROWSER_EXECUTABLE_VAR };
export const BROWSER_EXECUTABLE_VARS = [
  BROWSER_EXECUTABLE_VAR,
  "CHROME_PATH",
  "CHROME_BIN",
] as const;

/** Chrome first, matching channel discovery order before `PATH` lookup. */
export const BROWSER_COMMANDS = [
  "google-chrome",
  "google-chrome-stable",
  "chrome",
  "chromium",
  "chromium-browser",
] as const;

export class BrowserLaunchError extends Schema.TaggedError<
  BrowserLaunchError,
  { readonly brand: unique symbol }
>()("BrowserLaunchError", {
  message: Schema.String,
  hint: Schema.String,
  cause: Schema.optional(Schema.Defect()),
}) {}

export interface NamedBrowserExecutable {
  readonly variable: (typeof BROWSER_EXECUTABLE_VARS)[number];
  readonly executable: string;
}

export interface BrowserLaunchOptions {
  readonly engine?: "chromium" | "firefox" | undefined;
  readonly launchOptions?: Playwright.LaunchOptions | undefined;
  readonly playwright?: PlaywrightModule | undefined;
}

export interface LaunchedBrowser {
  readonly browser: Playwright.Browser;
  readonly name: string;
  readonly playwright: PlaywrightModule;
}

const readConfigString = (name: string): Effect.Effect<string | undefined> =>
  Config.option(Config.String(name)).pipe(
    Effect.orElseSucceed(() => Option.none<string>()),
    Effect.map((opt) =>
      Option.isSome(opt) && opt.value.length > 0 ? opt.value : undefined,
    ),
  );

/**
 * The configured browser environment variable and path, or `undefined`.
 * An empty variable counts as unset.
 */
export const namedExecutable: Effect.Effect<NamedBrowserExecutable | undefined> =
  Effect.gen(function* () {
    for (const variable of BROWSER_EXECUTABLE_VARS) {
      const executable = yield* readConfigString(variable);
      if (executable !== undefined) {
        return { variable, executable };
      }
    }
    return undefined;
  });

const discoveredExecutable: Effect.Effect<string | undefined> = Effect.gen(
  function* () {
    const pathEnv = yield* readConfigString("PATH");
    if (pathEnv === undefined) return undefined;
    for (const command of BROWSER_COMMANDS) {
      const found = Bun.which(command, { PATH: pathEnv });
      if (found !== null) return found;
    }
    return undefined;
  },
);

/** Actionable guidance when no host browser launches. */
export const browserHint = Effect.fn("playwright.browserHint")(
  function* (): Effect.fn.Return<string, never, FileSystem.FileSystem | Path.Path> {
    const remedy = yield* sandboxRemedy;
    if (remedy !== undefined) return `The browser cannot start here: ${remedy}.`;
    const named = yield* namedExecutable;
    if (named !== undefined) return `${named.variable} named ${named.executable}.`;
    const discovered = yield* discoveredExecutable;
    if (discovered !== undefined) {
      return (
        `Neither an installed Chrome nor ${discovered}, the browser on PATH, ` +
        "launched."
      );
    }
    return (
      `No installed Chrome launched and none of ${BROWSER_COMMANDS.join(", ")} is on ` +
      `PATH; ${BROWSER_EXECUTABLE_VARS.join(" or ")} names a browser.`
    );
  },
);

const loadPlaywright = (): Effect.Effect<PlaywrightModule, BrowserLaunchError> =>
  Effect.tryPromise({
    try: () => import("playwright-core"),
    catch: (cause) =>
      new BrowserLaunchError({
        message: `no browser launched: Failed to load playwright-core: ${cause instanceof Error ? cause.message : String(cause)}`,
        hint: "Rebuild server vendor bundles with `pnpm run build:browser`.",
        cause,
      }),
  });

const firstErrorLine = (error: unknown): string => {
  const raw = error instanceof Error ? error.message : String(error);
  return raw.trim().split(/\r?\n/, 1)[0] ?? raw;
};

/**
 * Playwright's `_channel` is a Proxy whose `in` trap returns `false` for RPC
 * methods even though direct property access returns the callable method.
 */
const getKillForTests = (
  browser: Playwright.Browser,
): (() => Promise<void>) | undefined => {
  if (!Predicate.isObject(browser)) return undefined;
  const channel: unknown = Reflect.get(browser, "_channel");
  if (!Predicate.isObject(channel) && typeof channel !== "function") return undefined;
  const kill: unknown = Reflect.get(channel, "killForTests");
  return typeof kill === "function"
    ? () => Promise.resolve(Reflect.apply(kill, channel, []))
    : undefined;
};

const readSingletonSocketParent = async (
  browser: Playwright.Browser,
): Promise<string | undefined> => {
  try {
    const session = await browser.newBrowserCDPSession();
    try {
      const info: unknown = await session.send("SystemInfo.getInfo");
      if (!Predicate.isObject(info) || typeof info.commandLine !== "string") {
        return undefined;
      }
      const marker = "--user-data-dir=";
      const at = info.commandLine.indexOf(marker);
      if (at < 0) return undefined;
      const tail = info.commandLine.slice(at + marker.length);
      const sep = tail.indexOf(" --");
      const userDataDir = sep >= 0 ? tail.slice(0, sep) : tail;
      const socketPath = path.join(userDataDir, "SingletonSocket");
      const stat = fs.lstatSync(socketPath);
      if (!stat.isSymbolicLink()) return undefined;
      return path.dirname(fs.realpathSync(socketPath));
    } finally {
      await session.detach().catch(() => undefined);
    }
  } catch {
    return undefined;
  }
};

const endBrowser = (browser: Playwright.Browser): Effect.Effect<void> =>
  Effect.promise(async () => {
    const isChromium = browser.browserType().name() === "chromium";
    let keptSocketDir: string | undefined;
    try {
      if (isChromium && browser.isConnected()) {
        keptSocketDir = await readSingletonSocketParent(browser);
        const kill = getKillForTests(browser);
        if (kill !== undefined) {
          // Wait for Chromium termination before removing its SingletonSocket parent.
          await kill().catch(() => undefined);
        }
      }
    } finally {
      await browser.close().catch(() => undefined);
      if (keptSocketDir !== undefined) {
        try {
          fs.rmSync(keptSocketDir, { recursive: true, force: true });
        } catch {
          // Best-effort temp socket directory cleanup.
        }
      }
    }
  }).pipe(Effect.timeoutOption("10 seconds"), Effect.asVoid);

const inheritedEnvWith = (
  extra: Readonly<Record<string, string>>,
): Record<string, string> => {
  const out: Record<string, string> = {};
  for (const [key, value] of Object.entries(Bun.env)) {
    if (typeof value === "string") out[key] = value;
  }
  return { ...out, ...extra };
};

class LaunchAttemptError extends Data.TaggedError("LaunchAttemptError")<{
  readonly cause: unknown;
}> {}

const launchAttempt = (
  browserType: Playwright.BrowserType,
  options: Playwright.LaunchOptions,
): Effect.Effect<Playwright.Browser, LaunchAttemptError> =>
  Effect.tryPromise({
    try: () => browserType.launch(options),
    catch: (cause) => new LaunchAttemptError({ cause }),
  });

const launchChromium = Effect.fn("playwright.launchChromium")(function* (
  playwright: PlaywrightModule,
  launchOptions: Playwright.LaunchOptions,
): Effect.fn.Return<
  LaunchedBrowser,
  BrowserLaunchError,
  FileSystem.FileSystem | Path.Path
> {
  const failWithHint = (err: LaunchAttemptError) =>
    browserHint().pipe(
      Effect.flatMap((hint) => {
        const detail = firstErrorLine(err.cause).replace(/\.$/, "");
        return Effect.fail(
          new BrowserLaunchError({
            message: `no browser launched: ${detail}. ${hint}`,
            hint,
            cause: err.cause,
          }),
        );
      }),
    );

  const named = yield* namedExecutable;
  if (named !== undefined) {
    const browser = yield* launchAttempt(playwright.chromium, {
      ...launchOptions,
      executablePath: named.executable,
    }).pipe(Effect.catch(failWithHint));
    return { browser, name: named.executable, playwright };
  }

  const chromeAttempt = yield* launchAttempt(playwright.chromium, {
    ...launchOptions,
    channel: "chrome",
  }).pipe(Effect.result);
  if (chromeAttempt._tag === "Success") {
    return { browser: chromeAttempt.success, name: "Chrome", playwright };
  }

  const discovered = yield* discoveredExecutable;
  if (discovered !== undefined) {
    const browser = yield* launchAttempt(playwright.chromium, {
      ...launchOptions,
      executablePath: discovered,
    }).pipe(Effect.catch(failWithHint));
    return { browser, name: discovered, playwright };
  }

  return yield* failWithHint(chromeAttempt.failure);
});

/**
 * Launch a host browser inside the active Effect `Scope`, guaranteeing fast
 * teardown (`endBrowser`) on normal completion, failure, or fiber interruption.
 */
export const launchBrowser = Effect.fn("playwright.launchBrowser")(function* (
  options?: BrowserLaunchOptions,
): Effect.fn.Return<
  LaunchedBrowser,
  BrowserLaunchError,
  Scope.Scope | FileSystem.FileSystem | Path.Path
> {
  const engine = options?.engine ?? "chromium";
  const launchOptions: Playwright.LaunchOptions = options?.launchOptions ?? {};

  return yield* Effect.acquireRelease(
    Effect.gen(function* () {
      const playwright = options?.playwright ?? (yield* loadPlaywright());
      if (engine === "firefox") {
        const firefoxAttempt = yield* launchAttempt(playwright.firefox, {
          ...launchOptions,
          channel: "moz-firefox",
          env: inheritedEnvWith({ MOZ_DISABLE_UPDATE_PROCESSING: "1" }),
        }).pipe(Effect.result);
        if (firefoxAttempt._tag === "Success") {
          return { browser: firefoxAttempt.success, name: "Firefox", playwright };
        }
        const fallback = yield* launchChromium(playwright, launchOptions);
        return {
          ...fallback,
          name: `${fallback.name}, since the reader's Firefox didn't launch: ${firstErrorLine(firefoxAttempt.failure.cause)}`,
        };
      }
      return yield* launchChromium(playwright, launchOptions);
    }),
    ({ browser }) => endBrowser(browser),
  );
});
