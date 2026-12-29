/**
 * Record the README's demo GIF and the site's card (`leaf-dev site demo`),
 * by driving the shipped runtime through one comment on the plan example and
 * the agent's answer to it.
 */
import fs from "node:fs";
import path from "node:path";
import { BunServices } from "@effect/platform-bun";
import {
  Clock,
  ConfigProvider,
  Console,
  Effect,
  Fiber,
  FileSystem,
  Layer,
  Option,
  Path,
  Ref,
  Scope,
} from "effect";
import { CliError, Command, Flag } from "effect/cli";
import { ChildProcess, ChildProcessSpawner } from "effect/process";
import { applyPalette, GIFEncoder, quantize } from "gifenc";
import type * as Playwright from "playwright-core";
import { Completions } from "../../../../server/agents/completions.ts";
import { Delivery } from "../../../../server/agents/delivery.ts";
import { HookTransport } from "../../../../server/agents/hook-transport.ts";
import { Hooks } from "../../../../server/agents/hooks.ts";
import { Sessions } from "../../../../server/agents/sessions.ts";
import { Thread } from "../../../../server/agents/thread.ts";
import { ServerStartResultSchema } from "../../../../server/commands/server.ts";
import { LiveLayer } from "../../../../server/live-layer.ts";
import { FileLock } from "../../../../server/platform/file-lock.ts";
import { Leases } from "../../../../server/platform/leases.ts";
import { randomHex } from "../../../../server/platform/util.ts";
import {
  authoredDigest,
  authoredFiles,
  authoredRoots,
} from "../../../../server/records/activation.ts";
import { readObservations } from "../../../../server/records/observations.ts";
import { cmdStamp } from "../../../../server/records/stamping.ts";
import { renderedRevision } from "../../../../server/render/console.ts";
import { waitUntilReady } from "../../../../server/render/probes.ts";
import { type HeldServerState } from "../../../../server/render/readiness.ts";
import { StateHome } from "../../../../server/storage/state-home.ts";
import type * as QuotesMod from "../../../in_page/quotes.ts";
import {
  inPage,
  launchHeadlessShell,
  openTab,
  settle,
  takeScreenshot,
  type ViewportWindow,
} from "../../lib/browser.ts";
import { asUserError, decodeJson, tryAsync, userError } from "../../lib/cli.ts";
import { withoutHarnessIdentity } from "../../lib/harnesses/environment.ts";
import { publishAssets, stageAssets } from "../../lib/leaf-assets.ts";
import { packageSelectionArgs, sourcePackages } from "../../lib/page-fixtures.ts";
import { collectText } from "../../lib/process.ts";
import { REPO_ROOT } from "../../lib/repo.ts";
import { makeLeafRunner } from "./common.ts";
import { decodeImage } from "./images.ts";

const DEMO_SOURCE = path.join(REPO_ROOT, "examples", "review-a-plan.html");
const DEMO_STEP = "#plan-billing";
const DEMO_SENTENCE = "This happens in the same request as the button.";
const DEMO_REPLACED = `${DEMO_SENTENCE} If they come back, they choose whether to subscribe again.`;
const DEMO_REVISED =
  "This happens when the 14 days are over. Anyone who comes back before then still " +
  "has it.";
const DEMO_COMMENT =
  "Cancel it when the 14 days are over instead, so coming back costs them nothing.";
const DEMO_REPLY =
  "The plan now keeps the subscription active during the 14 days, so coming back " +
  "costs nothing.";
const DEMO_WAIT = "20 seconds later";
const DEMO_TITLE = "When the subscription ends";
const TITLE_ENDS: ReadonlyArray<string> = [
  "thread_title_generated",
  "thread_title_failed",
  "thread_title_skipped",
];
// Retry window (120s) + inference request timeout (60s).
const TITLE_PATIENCE_MS = 180_000;
const CLAUDE_CODE_USAGE = {
  input_tokens: 300,
  output_tokens: 12,
  cache_read_input_tokens: 0,
  cache_creation_input_tokens: 0,
};

const WINDOW: ViewportWindow = { size: [456, 768] };
const CARD_WINDOW: ViewportWindow = { size: [1200, 630] };
// The README loads the GIF on every visit, and more colors add bytes without a visible gain.
const GIF_COLORS = 96;

const revisedDemoSource = (original: string): string => {
  const pattern = new RegExp(
    DEMO_REPLACED.split(/\s+/).map(RegExp.escape).join("\\s+"),
  );
  if (!pattern.test(original)) {
    throw new Error(
      `${path.basename(DEMO_SOURCE)} no longer contains ${JSON.stringify(DEMO_REPLACED)}`,
    );
  }
  return original.replace(pattern, DEMO_REVISED);
};

const quotesInPage = inPage<typeof QuotesMod>("dev/in_page/quotes.js");

const revisionEqualsFn = (expected: string): boolean =>
  document.querySelector<HTMLMetaElement>('meta[name="lf-revision"][data-lf-runtime]')
    ?.content === expected;

const selectText = (page: Playwright.Page, selector: string, text: string) =>
  Effect.gen(function* () {
    const selected = yield* tryAsync(() =>
      quotesInPage.call("selectWords", page, selector, text),
    );
    if (selected !== text) {
      return yield* userError(
        `could not select ${JSON.stringify(text)} in ${selector}`,
      );
    }
  });

interface WaitProcessResult {
  readonly code: number;
  readonly stdout: string;
  readonly stderr: string;
}

export interface WaitProcessHandle {
  readonly wait: Effect.Effect<WaitProcessResult, CliError.UserError>;
  readonly stop: Effect.Effect<void>;
}

const spawnWaitProcess = (
  args: ReadonlyArray<string>,
  env: Readonly<Record<string, string>>,
): Effect.Effect<
  WaitProcessHandle,
  CliError.UserError,
  Scope.Scope | ChildProcessSpawner.ChildProcessSpawner
> =>
  Effect.gen(function* () {
    const spawner = yield* ChildProcessSpawner.ChildProcessSpawner;
    const handle = yield* spawner
      .spawn(
        ChildProcess.make(path.join(REPO_ROOT, "bin", "leaf"), args, {
          cwd: REPO_ROOT,
          env,
          extendEnv: false,
          stdin: "ignore",
          stdout: "pipe",
          stderr: "pipe",
        }),
      )
      .pipe(Effect.mapError(asUserError));

    const fiber = yield* Effect.forkScoped(
      Effect.all(
        [collectText(handle.stdout), collectText(handle.stderr), handle.exitStatus],
        { concurrency: "unbounded" },
      ),
    );

    const wait: Effect.Effect<WaitProcessResult, CliError.UserError> = Fiber.join(
      fiber,
    ).pipe(
      Effect.map(([stdout, stderr, status]) => ({
        code: status._tag === "Exited" ? Number(status.code) : -1,
        stdout,
        stderr,
      })),
      Effect.mapError(asUserError),
      Effect.timeoutOrElse({
        duration: "10 seconds",
        orElse: () =>
          Effect.fail(userError(`leaf ${args.join(" ")} timed out after 10s`)),
      }),
    );

    return {
      wait,
      stop: handle.kill({ killSignal: "SIGTERM" }).pipe(Effect.ignore),
    };
  });

type DemoWaiter = Effect.Success<ReturnType<typeof makeDemoWaiter>>;

/**
 * One background `leaf wait`, taking each delivery as Claude Code's hooks do:
 * reads the delivered batch, records delivery, and rearms the wait.
 */
export const makeDemoWaiter = Effect.fnUntraced(function* (options: {
  readonly sessionId: string;
  readonly env: Readonly<Record<string, string>>;
  readonly handle: WaitProcessHandle;
}) {
  const { sessionId, env } = options;
  const handleRef = yield* Ref.make(options.handle);

  return {
    receive: Effect.gen(function* () {
      const handle = yield* Ref.get(handleRef);
      const { code, stdout, stderr } = yield* handle.wait;

      let batches: ReadonlyArray<{
        readonly events?: ReadonlyArray<Readonly<Record<string, unknown>>>;
      }> = [];

      if (stdout.trim().length > 0) {
        const hookTransport = yield* HookTransport;
        const delivery = yield* Delivery;
        const sessions = yield* Sessions;
        const [plans] = yield* hookTransport
          .readPlans(sessionId)
          .pipe(Effect.mapError(asUserError));
        const planned = plans
          .map((p) => p.batch)
          .filter((b): b is NonNullable<typeof b> => b !== null);
        const recorded = yield* delivery
          .recordDelivery(planned)
          .pipe(Effect.mapError(asUserError));
        const record = yield* sessions
          .readLifecycle(sessionId)
          .pipe(Effect.mapError(asUserError));
        if (record !== null) {
          yield* delivery
            .receiveHeld(recorded, sessionId, record)
            .pipe(Effect.mapError(asUserError));
        }
        batches = recorded.batches;
      }

      if (batches.length !== 1 || !batches[0]?.events?.length) {
        return yield* userError(
          `the demo waiter exited ${code} without one batch of user events\n${stdout}${stderr}`.trimEnd(),
        );
      }
      return batches[0].events.map((ev) => ({
        id: String(ev["id"] ?? ""),
        kind: String(ev["kind"] ?? ""),
      }));
    }),
    rearm: spawnWaitProcess(["wait"], env).pipe(
      Effect.flatMap((next) => Ref.set(handleRef, next)),
    ),
    stop: Ref.get(handleRef).pipe(Effect.flatMap((h) => h.stop)),
  };
});

interface PageStateResponse extends HeldServerState {
  readonly activity: { readonly presence: string };
  readonly [key: string]: unknown;
}

const fetchState = (page: Playwright.Page, url: string) =>
  tryAsync(async () => {
    const target = new URL("api/state", url).href;
    const response = await page.request.get(target);
    if (!response.ok()) {
      throw new Error(`${target} returned HTTP ${response.status()}`);
    }
    return (await response.json()) as PageStateResponse;
  });

const waitForListening = (page: Playwright.Page, url: string) =>
  Effect.gen(function* () {
    const deadline = (yield* Clock.currentTimeMillis) + 30_000;
    while (true) {
      const state = yield* fetchState(page, url);
      if (state.activity.presence === "here") {
        yield* waitUntilReady(page, state).pipe(Effect.mapError(asUserError));
        return state;
      }
      if ((yield* Clock.currentTimeMillis) > deadline) {
        return yield* userError(
          `the page never listened; its activity is ${JSON.stringify(state.activity)}`,
        );
      }
      yield* Effect.sleep("100 millis");
    }
  });

const waitForTitle = (
  pageDir: string,
  moduleFailure: Ref.Ref<CliError.UserError | null>,
) =>
  Effect.gen(function* () {
    const deadline = (yield* Clock.currentTimeMillis) + TITLE_PATIENCE_MS;
    while (true) {
      const failed = yield* Ref.get(moduleFailure);
      if (failed !== null) return yield* failed;
      const rows = yield* readObservations(pageDir, { types: TITLE_ENDS }).pipe(
        Effect.mapError(asUserError),
      );
      if (rows.length > 0) {
        const first = rows[0]!;
        if (first["type"] !== "thread_title_generated" || !first["written"]) {
          return yield* userError(
            `the demo's thread got no title: ${JSON.stringify(first)}`,
          );
        }
        return;
      }
      if ((yield* Clock.currentTimeMillis) > deadline) {
        return yield* userError(
          `no request for the thread's title ended in ${TITLE_PATIENCE_MS / 1_000} s`,
        );
      }
      yield* Effect.sleep("200 millis");
    }
  });

/**
 * Stand in for `hooks/claude-code.ts`: hold the session's fork lane and answer
 * every queued completion with `replyJson` until the scope closes, recording any
 * failure so `waitForTitle` surfaces it instead of timing out.
 */
const scopedClaudeCodeModule = (sessionId: string, replyJson: string) =>
  Effect.gen(function* () {
    const home = yield* StateHome;
    const leases = yield* Leases;
    const completions = yield* Completions;
    const hooks = yield* Hooks;
    const failure = yield* Ref.make<CliError.UserError | null>(null);

    yield* leases
      .takeLease(home.sessionLeasePath(sessionId, "fork-lane"))
      .pipe(Effect.mapError(asUserError));

    const loop = Effect.gen(function* () {
      while (true) {
        const instructions = yield* completions.listed(sessionId);
        for (const instr of instructions) {
          yield* hooks.cmdFork({
            session_id: sessionId,
            done: instr.id,
            do: instr.do,
            basis: instr.basis,
            usage: CLAUDE_CODE_USAGE,
            elapsed_ms: 900,
            text: replyJson,
          });
        }
        yield* Effect.sleep("100 millis");
      }
    }).pipe(
      Effect.catch((err) =>
        Ref.set(failure, asUserError(err)).pipe(
          Effect.andThen(
            Console.error(`demo title stand-in failed: ${asUserError(err).message}`),
          ),
        ),
      ),
    );
    yield* Effect.forkScoped(loop);
    return failure;
  });

/** Encode same-sized PNG frames, each shown for its milliseconds, into a looping GIF
 *  with one palette. */
const encodeGif = Effect.fn("site.demo.encodeGif")(function* (
  browser: Playwright.Browser,
  frames: ReadonlyArray<readonly [Uint8Array, number]>,
) {
  const stills = yield* Effect.scoped(
    Effect.gen(function* () {
      const page = yield* openTab(browser, WINDOW);
      return yield* tryAsync(() =>
        Promise.all(frames.map(([png]) => decodeImage(page, png))),
      );
    }),
  );
  const { width, height } = stills[0]!;
  const palette = quantize(Buffer.concat(stills.map((s) => s.rgba)), GIF_COLORS - 1);
  // The last index draws nothing, so a frame spends bytes only on what it changes.
  const unchanged = palette.length;
  const gif = GIFEncoder();
  let shown: Uint8Array | undefined;
  for (const [index, { rgba }] of stills.entries()) {
    const drawn = applyPalette(rgba, palette);
    const before = shown;
    gif.writeFrame(
      before ? drawn.map((c, i) => (c === before[i] ? unchanged : c)) : drawn,
      width,
      height,
      {
        ...(before ? {} : { palette: [...palette, [0, 0, 0]] }),
        delay: frames[index]![1],
        transparent: before !== undefined,
        transparentIndex: unchanged,
        dispose: 1,
        colorDepth: Math.ceil(Math.log2(GIF_COLORS)),
      },
    );
    shown = drawn;
  }
  gif.finish();
  return gif.bytes();
});

const timeCard = (browser: Playwright.Browser, still: Uint8Array, words: string) =>
  Effect.scoped(
    Effect.gen(function* () {
      const page = yield* openTab(browser, WINDOW, { scale: 2 });
      const b64 = Buffer.from(still).toString("base64");
      yield* tryAsync(() =>
        page.setContent(
          `<style>
            body { margin: 0; }
            img { display: block; width: 100vw; opacity: 0.2; }
            p { position: fixed; inset: 0; margin: auto; height: fit-content;
                padding: 28px; background: white; text-align: center;
                font: 600 28px system-ui; }
          </style>
          <img src="data:image/png;base64,${b64}">
          <p>${words}</p>`,
        ),
      );
      return yield* tryAsync(() => takeScreenshot(page));
    }),
  );

const recordDemoFrames = Effect.fn("site.demo.record")(function* (
  browser: Playwright.Browser,
  page: Playwright.Page,
  url: string,
  waiter: DemoWaiter,
  pageDir: string,
  moduleFailure: Ref.Ref<CliError.UserError | null>,
) {
  const pathService = yield* Path.Path;
  const thread = yield* Thread;
  const frames: Array<readonly [Uint8Array, number]> = [];

  const shot = (duration: number) =>
    Effect.gen(function* () {
      const state = yield* fetchState(page, url);
      yield* waitUntilReady(page, state).pipe(Effect.mapError(asUserError));
      frames.push([yield* tryAsync(() => takeScreenshot(page)), duration]);
    });

  yield* waitForListening(page, url);
  yield* tryAsync(() =>
    page.locator("#plan-request").evaluate((step) => {
      scrollBy(0, step.getBoundingClientRect().top - 8);
    }),
  );
  yield* selectText(page, DEMO_STEP, "This happens in the");
  yield* shot(250);
  yield* selectText(page, DEMO_STEP, "This happens in the same request");
  yield* shot(200);
  yield* selectText(page, DEMO_STEP, DEMO_SENTENCE);
  yield* tryAsync(() => page.dispatchEvent("body", "mouseup"));
  yield* shot(800);

  yield* tryAsync(async () => {
    await page.keyboard.press("c");
    await page.locator(".lf-response-control").waitFor({ state: "visible" });
  });
  yield* shot(400);
  yield* tryAsync(async () => {
    await page.keyboard.insertText(DEMO_COMMENT);
    await page.waitForFunction(
      () =>
        document.querySelector(".lf-anchored-comment-box-draft") !== null &&
        (CSS.highlights.get("lf-pending")?.size ?? 0) > 0,
    );
  });
  yield* shot(2900);

  yield* tryAsync(() =>
    page.locator(".lf-response-control").press("ControlOrMeta+Enter"),
  );
  const events = yield* waiter.receive;
  const comment = events.find((e) => e.kind === "comment");
  if (!comment) return yield* userError("the demo waiter received no comment event");
  yield* waitForTitle(pageDir, moduleFailure);
  yield* tryAsync(() =>
    page.getByText(DEMO_TITLE).first().waitFor({ state: "visible" }),
  );
  yield* shot(1000);
  frames.push([yield* timeCard(browser, frames.at(-1)![0], DEMO_WAIT), 1100]);

  const liveUrl = page.url();
  const candidate = path.join(path.dirname(pageDir), "v2");
  fs.mkdirSync(candidate, { recursive: true });
  fs.writeFileSync(
    path.join(candidate, "index.html"),
    revisedDemoSource(fs.readFileSync(path.join(pageDir, "index.html"), "utf8")),
    "utf8",
  );
  const roots = authoredRoots(pageDir, pathService);
  const digest = authoredDigest(
    yield* authoredFiles(roots.source, roots.companions).pipe(
      Effect.mapError(asUserError),
    ),
  );
  yield* cmdStamp(pageDir, "Keep the subscription until the 14 days are over", {
    replace: [candidate, digest],
  }).pipe(Effect.mapError(asUserError));

  yield* tryAsync(() => page.waitForFunction(revisionEqualsFn, "2"));
  if (page.url() !== liveUrl) {
    return yield* userError(`the live page navigated from ${liveUrl} to ${page.url()}`);
  }
  yield* shot(1800);

  yield* thread
    .postReply(
      pageDir,
      { responds: comment.id },
      { text: DEMO_REPLY, quote: DEMO_REVISED },
    )
    .pipe(Effect.mapError(asUserError));
  yield* waiter.rearm;
  yield* tryAsync(() =>
    page.getByText(DEMO_REPLY, { exact: true }).first().waitFor({ state: "visible" }),
  );
  yield* shot(6300);
  return frames;
});

const shootCard = (browser: Playwright.Browser, url: string) =>
  Effect.scoped(
    Effect.gen(function* () {
      const page = yield* openTab(browser, CARD_WINDOW);
      yield* tryAsync(() => page.goto(url));
      const state = yield* waitForListening(page, url);
      const rev = renderedRevision(url, state);
      return yield* tryAsync(async () => {
        await page.waitForFunction(revisionEqualsFn, String(rev));
        await page
          .locator('.lf-margin-marker[data-lf-kinds~="comment"]')
          .first()
          .click();
        await page.waitForSelector(
          ".lf-margin-preview .lf-page-thread .lf-msg[data-lf-author=agent]",
        );
        await settle(page);
        return takeScreenshot(page);
      });
    }),
  );

/** Record `demo.gif` and `session-card.png` and return their bytes. */
export const captureDemo = Effect.fn("site.demo.captureDemo")(function* () {
  const pkgArgs = packageSelectionArgs(yield* sourcePackages(DEMO_SOURCE));
  const files = yield* FileSystem.FileSystem;

  return yield* Effect.scoped(
    Effect.gen(function* () {
      const scratch = yield* files
        .makeTempDirectoryScoped({ prefix: "leaf-demo-" })
        .pipe(Effect.mapError(asUserError));
      const sessionId = `leaf-demo-${randomHex(16)}`;
      const demoEnv = withoutHarnessIdentity({
        XDG_STATE_HOME: path.join(scratch, "state"),
        CLAUDE_CODE_SESSION_ID: sessionId,
        CLAUDE_PID: String(process.pid),
        LEAF_AGENT: "Claude",
      });
      const demoLayer = LiveLayer.pipe(
        Layer.provideMerge(BunServices.layer),
        Layer.provideMerge(
          ConfigProvider.layer(ConfigProvider.fromEnv({ env: demoEnv })),
        ),
      );

      return yield* Effect.scoped(
        Effect.gen(function* () {
          const run = makeLeafRunner(REPO_ROOT, demoEnv);
          const pageDir = path.join(scratch, "page");
          const moduleFailure = yield* scopedClaudeCodeModule(
            sessionId,
            JSON.stringify({ title: DEMO_TITLE }),
          );
          yield* run(["page", "init", ...pkgArgs, pageDir]);
          fs.writeFileSync(
            path.join(pageDir, "index.html"),
            fs.readFileSync(DEMO_SOURCE, "utf8"),
            "utf8",
          );
          yield* run(["page", "stamp", pageDir, "--text", "Plan for account deletion"]);
          const started = yield* decodeJson(
            ServerStartResultSchema,
            yield* run(["server", "start", pageDir]),
            "server start",
          );

          const waiter = yield* makeDemoWaiter({
            sessionId,
            env: demoEnv,
            handle: yield* spawnWaitProcess(["wait", pageDir], demoEnv),
          });
          let stopped = false;
          yield* Effect.addFinalizer(() =>
            waiter.stop.pipe(
              Effect.andThen(
                stopped
                  ? Effect.void
                  : run(["server", "stop", pageDir]).pipe(
                      Effect.catch((err) =>
                        Console.error(`demo server stop failed: ${err.message}`),
                      ),
                    ),
              ),
            ),
          );

          const browser = yield* launchHeadlessShell();
          const page = yield* openTab(browser, WINDOW, { scale: 2 });
          yield* tryAsync(() => page.goto(started.url));
          const frames = yield* recordDemoFrames(
            browser,
            page,
            started.url,
            waiter,
            pageDir,
            moduleFailure,
          );
          const demoGif = yield* encodeGif(browser, frames);
          const cardPng = yield* shootCard(browser, started.url);
          yield* waiter.stop;
          yield* run(["server", "stop", pageDir]);
          stopped = true;
          return { "demo.gif": demoGif, "session-card.png": cardPng } as const;
        }),
      ).pipe(Effect.provide(demoLayer));
    }),
  );
});

export const demoCommand = Command.make(
  "demo",
  {
    output: Flag.String("output").pipe(
      Flag.withDescription(
        "Write the recording into this directory instead of publishing it.",
      ),
      Flag.optional,
    ),
  },
  Effect.fn(function* ({ output }) {
    const recorded = yield* captureDemo();
    if (Option.isSome(output)) {
      const dest = output.value;
      fs.mkdirSync(dest, { recursive: true });
      for (const [name, content] of Object.entries(recorded)) {
        fs.writeFileSync(path.join(dest, name), content);
      }
      yield* Console.log(`Recorded ${dest}`);
      return;
    }
    const files = yield* FileSystem.FileSystem;
    const revision = yield* Effect.scoped(
      Effect.gen(function* () {
        const scratch = yield* files
          .makeTempDirectoryScoped({ prefix: "leaf-assets-" })
          .pipe(Effect.mapError(asUserError));
        const checkout = yield* stageAssets({ demo: recorded }, scratch);
        return yield* publishAssets(checkout, "Record the demo");
      }),
    ).pipe(Effect.provide(FileLock.layer));
    yield* Console.log(`Recorded max-sixty/leaf-assets@${revision}`);
  }),
).pipe(
  Command.withDescription("Record the demo GIF and the site's card, and publish them."),
);
