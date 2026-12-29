/**
 * `leaf-dev journey run TARGET` — run one user's journey against a real agent
 * harness or website target, check each step, print its timed sample, and append
 * it to this machine's `journey.jsonl`.
 */
import * as fsSync from "node:fs";
import * as path from "node:path";
import { Console, Effect, Option, type Scope } from "effect";
import { Argument, type CliError, Command, Flag } from "effect/cli";
import type * as Playwright from "playwright-core";
import { localNowIso } from "../../../../server/platform/refusals.ts";
import { launchHeadlessShell } from "../../lib/browser.ts";
import { tryUser, userError } from "../../lib/errors.ts";
import { clockS, type JsonRecord } from "../../lib/harnesses/child.ts";
import { answeringAntigravity } from "./antigravity.ts";
import { answeringClaudeCode } from "./claude-code.ts";
import { answeringCodex } from "./codex.ts";
import { answeringPi } from "./pi.ts";
import {
  CASES,
  isHarnessTarget,
  type JourneyCase,
  type JourneyEffect,
  type JourneyServices,
  makeUser,
  samplesPath,
  type User,
} from "./shared.ts";
import { localWorker } from "../../lib/website.ts";
import { localAdapter, makeBrowserEnd, websiteSession } from "./website.ts";

type OpenTarget = readonly [user: User, named: JsonRecord, steps: JourneyEffect<void>];

const targetSession = Effect.fn("journey.targetSession")(function* (
  browser: Playwright.Browser | null,
  target: string,
  release: string | null,
  sandbox: boolean,
): Effect.fn.Return<OpenTarget, CliError.UserError, JourneyServices | Scope.Scope> {
  if (isHarnessTarget(target)) {
    const answering = {
      "claude-code": answeringClaudeCode,
      codex: answeringCodex,
      pi: answeringPi,
      antigravity: answeringAntigravity,
    }[target];
    const [user, steps] = yield* answering(browser, sandbox);
    const named = { target, harness: target, ...(sandbox ? { sandbox } : {}) };
    return [user, named, steps];
  }

  let origin = target.replace(/\/+$/, "");
  let required = release;
  const directAgent = target === "website-adapter";
  if (directAgent) {
    [origin, required] = yield* localAdapter();
  } else if (target === "website-worker") {
    const worker = yield* localWorker();
    origin = worker.origin;
    required = release ?? worker.release;
  }
  const [session, version] = yield* websiteSession(browser!, required, {
    origin,
    directAgent,
  });
  const user = makeUser(makeBrowserEnd(session, null), version, yield* clockS);
  const named = {
    target: target.startsWith("website-") ? target : origin,
    harness: "website",
    origin,
  };
  return [user, named, user.release.pipe(Effect.andThen(user.passed("release")))];
});

/** What a test replaces: the browser, the target and the samples file. */
interface RunDeps {
  readonly headlessShell?: ReturnType<typeof launchHeadlessShell>;
  readonly targetSession?: typeof targetSession;
  readonly samplesPath?: typeof samplesPath;
}

interface RunOptions {
  readonly target: string;
  readonly release: string | null;
  readonly sandbox: boolean;
  readonly case: JourneyCase;
  readonly browser: boolean | null;
}

export const executeJourneyRun = Effect.fn("journey.run")(function* (
  options: RunOptions,
  deps: RunDeps = {},
): Effect.fn.Return<JsonRecord, CliError.UserError, JourneyServices> {
  const isWebsite = !isHarnessTarget(options.target);
  if (options.sandbox && (isWebsite || options.target === "pi")) {
    return yield* userError(
      "--sandbox is an option of claude-code, codex and antigravity",
    );
  }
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
          ? yield* deps.headlessShell ?? launchHeadlessShell()
          : null;
      const [user, named, steps] = yield* (deps.targetSession ?? targetSession)(
        chromium,
        options.target,
        options.release,
        options.sandbox,
      );
      user.case = options.case;
      yield* Effect.addFinalizer(() => user.end.close);
      yield* steps;
      return { ...named, ...(yield* user.sample) };
    }),
  );

  yield* Console.log(JSON.stringify(sample, null, 2));
  const keptPath = yield* (deps.samplesPath ?? samplesPath)();
  const atIso = yield* localNowIso;
  yield* tryUser(() => {
    fsSync.mkdirSync(path.dirname(keptPath), { recursive: true });
    fsSync.appendFileSync(keptPath, `${JSON.stringify({ at: atIso, ...sample })}\n`);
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
    yield* executeJourneyRun({
      target,
      release: Option.getOrNull(release),
      sandbox,
      case: caseName,
      browser: browser ? true : http ? false : null,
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
