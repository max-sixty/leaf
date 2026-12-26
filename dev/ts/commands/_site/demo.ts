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
  Stream,
} from "effect";
import { CliError, Command, Flag } from "effect/cli";
import { ChildProcess, ChildProcessSpawner } from "effect/process";
import type * as Playwright from "playwright-core";
import { Completions } from "../../../../server/agents/completions.ts";
import { Delivery } from "../../../../server/agents/delivery.ts";
import { HookTransport } from "../../../../server/agents/hook-transport.ts";
import { Hooks } from "../../../../server/agents/hooks.ts";
import { Sessions } from "../../../../server/agents/sessions.ts";
import { Thread } from "../../../../server/agents/thread.ts";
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
import {
  type HeldServerState,
  waitUntilReady,
} from "../../../../server/render/probes.ts";
import { StateHome } from "../../../../server/storage/state-home.ts";
import { userError } from "../../lib/cli.ts";
import { publishAssets, stageAssets } from "../../lib/leaf-assets.ts";
import { runChecked } from "../../lib/process.ts";
import { REPO_ROOT } from "../../lib/repo.ts";
import { packageSelectionArgs, sourcePackages } from "./build.ts";
import {
  asUserError,
  cleanEnvironment,
  makeLeafRunner,
  scopedHeadlessShell,
  scopedTab,
  screenshot,
  settlePage,
  tryAsync,
} from "./common.ts";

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

const WINDOW = { width: 456, height: 768 } as const;
const CARD_WINDOW = { width: 1200, height: 630 } as const;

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

const QUOTES_PATH = path.join(REPO_ROOT, "dev", "leaf_dev", "in_page", "quotes.js");
const QUOTES_ROUTE = "/__lf_in_page/dev/leaf_dev/in_page/quotes.js";
const routedQuotes = new WeakSet<Playwright.Page>();

type DemoBrowserGlobal = typeof globalThis & {
  scrollBy(x: number, y: number): void;
  readonly document: {
    readonly baseURI: string;
    querySelector(selector: string): { readonly content?: string } | null;
  };
  readonly CSS: {
    readonly highlights: {
      get(name: string): { readonly size: number } | undefined;
    };
  };
};

const revisionEqualsFn = (expected: string): boolean =>
  (globalThis as DemoBrowserGlobal).document.querySelector(
    'meta[name="lf-revision"][data-lf-runtime]',
  )?.content === expected;

const selectText = (page: Playwright.Page, selector: string, text: string) =>
  tryAsync(async () => {
    if (!routedQuotes.has(page)) {
      await page.route(`**${QUOTES_ROUTE}`, (route) =>
        route.fulfill({ path: QUOTES_PATH, contentType: "text/javascript" }),
      );
      routedQuotes.add(page);
    }
    const selected = await page.evaluate(
      async ([route, sel, words]: readonly [string, string, string]) => {
        const base = (globalThis as DemoBrowserGlobal).document.baseURI;
        const mod = (await import(new URL(route, base).href)) as {
          selectWords(s: string, w: string): string | null;
        };
        return mod.selectWords(sel, words);
      },
      [QUOTES_ROUTE, selector, text] as const,
    );
    if (selected !== text) {
      throw new Error(`could not select ${JSON.stringify(text)} in ${selector}`);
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

const collectText = (stream: Stream.Stream<Uint8Array, unknown>) =>
  stream.pipe(Stream.decodeText(), Stream.mkString);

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

interface DeliveryEvent {
  readonly id: string;
  readonly kind: string;
}

/**
 * One background `leaf wait`, taking each delivery as Claude Code's hooks do:
 * reads the delivered batch, records delivery, and rearms the wait.
 */
export class DemoWaiter {
  private handle: WaitProcessHandle;
  private readonly sessionId: string;
  private readonly env: Readonly<Record<string, string>>;

  constructor(options: {
    readonly sessionId: string;
    readonly env: Readonly<Record<string, string>>;
    readonly handle: WaitProcessHandle;
  }) {
    this.sessionId = options.sessionId;
    this.env = options.env;
    this.handle = options.handle;
  }

  receive = (): Effect.Effect<
    ReadonlyArray<DeliveryEvent>,
    CliError.UserError,
    HookTransport | Delivery | Sessions
  > => {
    const self = this;
    return Effect.gen(function* () {
      const { code, stdout, stderr } = yield* self.handle.wait;

      let batches: ReadonlyArray<{
        readonly events?: ReadonlyArray<Readonly<Record<string, unknown>>>;
      }> = [];

      if (stdout.trim().length > 0) {
        const hookTransport = yield* HookTransport;
        const delivery = yield* Delivery;
        const sessions = yield* Sessions;
        const [plans] = yield* hookTransport
          .readPlans(self.sessionId)
          .pipe(Effect.mapError(asUserError));
        const planned = plans
          .map((p) => p.batch)
          .filter((b): b is NonNullable<typeof b> => b !== null);
        const recorded = yield* delivery
          .recordDelivery(planned)
          .pipe(Effect.mapError(asUserError));
        const record = yield* sessions
          .readLifecycle(self.sessionId)
          .pipe(Effect.mapError(asUserError));
        if (record !== null) {
          yield* delivery
            .receiveHeld(recorded, self.sessionId, record)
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
    });
  };

  rearm = (): Effect.Effect<
    void,
    CliError.UserError,
    Scope.Scope | ChildProcessSpawner.ChildProcessSpawner
  > => {
    const self = this;
    return Effect.gen(function* () {
      self.handle = yield* spawnWaitProcess(["wait"], self.env);
    });
  };

  stop = (): Effect.Effect<void> => this.handle.stop;
}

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

/** Encode PNG frames with per-frame millisecond durations into a shared-palette GIF. */
const encodeGif = Effect.fn("site.demo.encodeGif")(function* (
  frames: ReadonlyArray<readonly [Uint8Array, number]>,
  scratch: string,
) {
  const dir = path.join(scratch, "gif-frames");
  fs.mkdirSync(dir, { recursive: true });
  const manifest = frames.map(([bytes, duration], index) => {
    const file = path.join(dir, `frame-${index}.png`);
    fs.writeFileSync(file, bytes);
    return { file, duration };
  });
  const outPath = path.join(dir, "demo.gif");
  const script = [
    "import json, sys",
    "from PIL import Image",
    "items = json.loads(sys.argv[1])",
    "stills = [Image.open(it['file']) for it in items]",
    "w, h = stills[0].size",
    "reel = Image.new('RGB', (w, h * len(stills)))",
    "for i, still in enumerate(stills): reel.paste(still, (0, h * i))",
    "reel = reel.quantize(colors=96, method=Image.Quantize.MAXCOVERAGE, kmeans=1)",
    "first, *rest = (reel.crop((0, top, w, top + h)) for top in range(0, reel.height, h))",
    "first.save(sys.argv[2], 'GIF', save_all=True, append_images=rest, " +
      "duration=[it['duration'] for it in items], loop=0, optimize=True, disposal=1)",
  ].join("\n");
  yield* runChecked("uv", [
    "run",
    "--frozen",
    "python",
    "-c",
    script,
    JSON.stringify(manifest),
    outPath,
  ]);
  return new Uint8Array(fs.readFileSync(outPath));
});

const timeCard = (browser: Playwright.Browser, still: Uint8Array, words: string) =>
  Effect.scoped(
    Effect.gen(function* () {
      const page = yield* scopedTab(browser, { ...WINDOW, scale: 2 });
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
      return yield* screenshot(page);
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
      frames.push([yield* screenshot(page), duration]);
    });

  yield* waitForListening(page, url);
  yield* tryAsync(() =>
    page
      .locator("#plan-request")
      .evaluate((step: { getBoundingClientRect(): { readonly top: number } }) => {
        (globalThis as DemoBrowserGlobal).scrollBy(
          0,
          step.getBoundingClientRect().top - 8,
        );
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
    await page.waitForFunction(() => {
      const g = globalThis as DemoBrowserGlobal;
      return (
        g.document.querySelector(".lf-anchored-comment-box-draft") !== null &&
        (g.CSS.highlights.get("lf-pending")?.size ?? 0) > 0
      );
    });
  });
  yield* shot(2900);

  yield* tryAsync(() =>
    page.locator(".lf-response-control").press("ControlOrMeta+Enter"),
  );
  const events = yield* waiter.receive();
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
  yield* waiter.rearm();
  yield* tryAsync(() =>
    page.getByText(DEMO_REPLY, { exact: true }).first().waitFor({ state: "visible" }),
  );
  yield* shot(6300);
  return frames;
});

const shootCard = (browser: Playwright.Browser, url: string) =>
  Effect.scoped(
    Effect.gen(function* () {
      const page = yield* scopedTab(browser, CARD_WINDOW);
      yield* tryAsync(() => page.goto(url));
      const state = yield* waitForListening(page, url);
      const rev = renderedRevision(url, state);
      yield* tryAsync(async () => {
        await page.waitForFunction(revisionEqualsFn, String(rev));
        await page
          .locator('.lf-margin-marker[data-lf-kinds~="comment"]')
          .first()
          .click();
        await page.waitForSelector(
          ".lf-margin-preview .lf-page-thread .lf-msg[data-lf-author=agent]",
        );
      });
      yield* settlePage(page);
      return yield* screenshot(page);
    }),
  );

/** Record `demo.gif` and `session-card.png` and return their bytes. */
export const captureDemo = Effect.fn("site.demo.captureDemo")(function* () {
  const pkgArgs = packageSelectionArgs(sourcePackages(DEMO_SOURCE));
  const files = yield* FileSystem.FileSystem;

  return yield* Effect.scoped(
    Effect.gen(function* () {
      const scratch = yield* files
        .makeTempDirectoryScoped({ prefix: "leaf-demo-" })
        .pipe(Effect.mapError(asUserError));
      const sessionId = `leaf-demo-${randomHex(16)}`;
      const demoEnv = cleanEnvironment({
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
          const started = JSON.parse(yield* run(["server", "start", pageDir])) as {
            readonly url: string;
          };

          const waiter = new DemoWaiter({
            sessionId,
            env: demoEnv,
            handle: yield* spawnWaitProcess(["wait", pageDir], demoEnv),
          });
          let stopped = false;
          yield* Effect.addFinalizer(() =>
            waiter
              .stop()
              .pipe(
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

          const browser = yield* scopedHeadlessShell;
          const page = yield* scopedTab(browser, { ...WINDOW, scale: 2 });
          yield* tryAsync(() => page.goto(started.url));
          const frames = yield* recordDemoFrames(
            browser,
            page,
            started.url,
            waiter,
            pageDir,
            moduleFailure,
          );
          const demoGif = yield* encodeGif(frames, scratch);
          const cardPng = yield* shootCard(browser, started.url);
          yield* waiter.stop();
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
