/**
 * `leaf-dev journey run TARGET` — run one user's journey against a real agent
 * harness or website target, check each step, print its timed sample, and append
 * it to this machine's `journey.jsonl`.
 */
import * as fsSync from "node:fs";
import * as path from "node:path";
import { Console, Effect, FileSystem, Option, Path, type Scope } from "effect";
import { Argument, type CliError, Command, Flag } from "effect/cli";
import type * as Playwright from "playwright";
import { errorMessage, localNowIso } from "../../../../server/platform/refusals.ts";
import { userError } from "../../lib/cli.ts";
import { answeringAntigravity } from "./antigravity.ts";
import { answeringClaudeCode } from "./claude-code.ts";
import { answeringCodex } from "./codex.ts";
import { answeringPi } from "./pi.ts";
import {
  type BrowserSession,
  CASES,
  HARNESS_TARGETS,
  type JourneyCase,
  type JourneyServices,
  type RunJourneyDeps,
  samplesPath,
  User,
} from "./shared.ts";
import {
  headlessShell,
  localAdapter,
  localWorker,
  makeBrowserEnd,
  websiteSession,
} from "./website.ts";

export interface RunDeps {
  readonly headlessShell?: Effect.Effect<
    Playwright.Browser,
    CliError.UserError,
    Scope.Scope
  >;
  readonly localAdapter?: () => Effect.Effect<
    readonly [string, string],
    CliError.UserError,
    JourneyServices | Scope.Scope
  >;
  readonly localWorker?: () => Effect.Effect<
    readonly [string, string],
    CliError.UserError,
    JourneyServices | Scope.Scope
  >;
  readonly websiteSession?: (
    browser: Playwright.Browser,
    release: string | null,
    options: { readonly origin: string; readonly directAgent: boolean },
  ) => Effect.Effect<readonly [BrowserSession, string], CliError.UserError>;
  readonly targetSession?: (
    browser: Playwright.Browser | null,
    target: string,
    release: string | null,
    sandbox: boolean,
  ) => Effect.Effect<
    readonly [
      User,
      Readonly<Record<string, unknown>>,
      () => Effect.Effect<void, CliError.UserError, JourneyServices>,
    ],
    CliError.UserError,
    JourneyServices | Scope.Scope
  >;
  readonly samplesPath?: () => Effect.Effect<string, never, Path.Path>;
  readonly runJourneyDeps?: RunJourneyDeps;
}

const defaultTargetSession = (deps: RunDeps = {}) =>
  Effect.fn("journey.targetSession")(function* (
    browser: Playwright.Browser | null,
    target: string,
    release: string | null,
    sandbox: boolean,
  ): Effect.fn.Return<
    readonly [
      User,
      Readonly<Record<string, unknown>>,
      () => Effect.Effect<void, CliError.UserError, JourneyServices>,
    ],
    CliError.UserError,
    JourneyServices | Scope.Scope
  > {
    const fs = yield* FileSystem.FileSystem;
    const pathService = yield* Path.Path;
    const harnessTarget = HARNESS_TARGETS[target];
    if (harnessTarget !== undefined) {
      const { harness } = harnessTarget;
      const named: Record<string, unknown> = { target, harness };
      if (sandbox) named["sandbox"] = true;
      const [user, run] =
        harness === "claude-code"
          ? yield* answeringClaudeCode(browser, sandbox)
          : harness === "pi"
            ? yield* answeringPi(browser)
            : harness === "antigravity"
              ? yield* answeringAntigravity(browser, sandbox)
              : yield* answeringCodex(browser, sandbox);
      return [user, named, run] as const;
    }

    const openWeb = deps.websiteSession ?? websiteSession;
    if (target === "website-adapter" || target === "website-worker") {
      const [origin, built] =
        target === "website-adapter"
          ? yield* (deps.localAdapter ?? localAdapter)()
          : yield* (deps.localWorker ?? localWorker)();
      const [session, version] = yield* openWeb(
        browser!,
        target === "website-adapter" ? built : (release ?? built),
        { origin, directAgent: target === "website-adapter" },
      );
      const user = new User(makeBrowserEnd(session, null, fs, pathService), version);
      return [
        user,
        { target, harness: "website", origin },
        () => user.releaseAlone(deps.runJourneyDeps),
      ] as const;
    }

    const origin = target.replace(/\/+$/, "");
    const [session, version] = yield* openWeb(browser!, release, {
      origin,
      directAgent: false,
    });
    const user = new User(makeBrowserEnd(session, null, fs, pathService), version);
    return [
      user,
      { target: origin, harness: "website", origin },
      () => user.releaseAlone(deps.runJourneyDeps),
    ] as const;
  });

export interface RunOptions {
  readonly target: string;
  readonly release: string | null;
  readonly sandbox: boolean;
  readonly case: JourneyCase;
  readonly browser: boolean | null;
}

export const executeJourneyRun = Effect.fn("journey.run")(function* (
  options: RunOptions,
  deps: RunDeps = {},
): Effect.fn.Return<Record<string, unknown>, CliError.UserError, JourneyServices> {
  const harness = HARNESS_TARGETS[options.target]?.harness ?? null;
  if (
    options.sandbox &&
    harness !== "claude-code" &&
    harness !== "codex" &&
    harness !== "antigravity"
  ) {
    return yield* userError(
      "--sandbox is an option of claude-code, codex and antigravity",
    );
  }
  const isWebsite = harness === null;
  if (isWebsite && options.case === "working") {
    return yield* userError("a website's journey has no terminal to start a turn");
  }
  if (isWebsite && options.browser === false) {
    return yield* userError(
      "a website's journey is its page in a browser, so it has no --http",
    );
  }

  const sample = yield* Effect.scoped(
    Effect.gen(function* () {
      const chromium =
        isWebsite || options.browser
          ? yield* deps.headlessShell ?? headlessShell
          : null;
      const openTarget = deps.targetSession ?? defaultTargetSession(deps);
      const [user, named, run] = yield* openTarget(
        chromium,
        options.target,
        options.release,
        options.sandbox,
      );
      user.case = options.case;
      yield* Effect.addFinalizer(() => user.end.close);
      yield* run();
      return { ...named, ...(yield* user.sample()) };
    }),
  );

  yield* Console.log(JSON.stringify(sample, null, 2));
  const keptPath = yield* (deps.samplesPath ?? samplesPath)();
  const atIso = yield* localNowIso;
  yield* Effect.try({
    try: () => {
      fsSync.mkdirSync(path.dirname(keptPath), { recursive: true });
      fsSync.appendFileSync(keptPath, `${JSON.stringify({ at: atIso, ...sample })}\n`);
    },
    catch: (e) => userError(`writing ${keptPath}: ${errorMessage(e)}`, e),
  });
  yield* Console.error(`kept in ${keptPath}`);
  return sample;
});

export const runCommand = Command.make(
  "run",
  {
    target: Argument.String("target").pipe(
      Argument.withDescription(
        "claude-code, codex, pi, antigravity, website-adapter, website-worker, or a website origin.",
      ),
    ),
    release: Flag.String("release").pipe(
      Flag.withDescription(
        "At an origin, require this release (default: whichever it serves).",
      ),
      Flag.optional,
    ),
    sandbox: Flag.Boolean("sandbox").pipe(
      Flag.withDefault(false),
      Flag.withDescription(
        "On claude-code, codex or antigravity, run shell commands in its harness's sandbox.",
      ),
    ),
    case: Flag.Literals("case", CASES).pipe(
      Flag.withDefault("waiting"),
      Flag.withDescription(
        "On a harness, whether the release ask reaches it waiting or working on the user's own turn.",
      ),
    ),
    browser: Flag.Boolean("browser").pipe(
      Flag.withDefault(false),
      Flag.withDescription(
        "Put the user in Chrome, typing each comment and timing what the page shows.",
      ),
    ),
    http: Flag.Boolean("http").pipe(
      Flag.withDefault(false),
      Flag.withDescription(
        "Post comments over HTTP with no browser (a harness's default; refused on websites).",
      ),
    ),
  },
  Effect.fn(function* ({ target, release, sandbox, case: caseName, browser, http }) {
    if (browser && http) {
      return yield* userError("pass either --browser or --http, not both");
    }
    const browserChoice = browser ? true : http ? false : null;
    yield* executeJourneyRun({
      target,
      release: Option.getOrUndefined(release) ?? null,
      sandbox,
      case: caseName,
      browser: browserChoice,
    });
  }),
).pipe(
  Command.withShortDescription(
    "Run the user's journey against TARGET, checking each step, and print its timed sample.",
  ),
  Command.withDescription(
    "Run the user's journey against TARGET, checking each step, and print its timed sample.\n\n" +
      "TARGET is `claude-code`, `codex`, `pi` or `antigravity` for a session of that harness " +
      "on this working tree, `website-adapter` for the website's adapter on this machine, " +
      "`website-worker` for the built site through the local Worker, or a website origin. " +
      "A harness's user posts its comments over HTTP unless `--browser` puts them in Chrome.",
  ),
);
