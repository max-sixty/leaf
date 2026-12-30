import { BunServices } from "@effect/platform-bun";
import { assert, describe, it } from "@effect/vitest";
import {
  ConfigProvider,
  Deferred,
  Effect,
  Fiber,
  FileSystem,
  Path,
  Predicate,
} from "effect";
import {
  BROWSER_COMMANDS,
  BROWSER_EXECUTABLE_VAR,
  BROWSER_EXECUTABLE_VARS,
  type PlaywrightModule,
  browserHint,
  launchBrowser,
  namedExecutable,
} from "./playwright";

const withEnv = <A, E, R>(
  env: Readonly<Record<string, string>>,
  effect: Effect.Effect<A, E, R>,
): Effect.Effect<A, E, R> =>
  effect.pipe(Effect.provide(ConfigProvider.layer(ConfigProvider.fromUnknown(env))));

const readBrowserPid = async (
  browser: import("playwright-core").Browser,
): Promise<number | undefined> => {
  const session = await browser.newBrowserCDPSession();
  try {
    const info: unknown = await session.send("SystemInfo.getProcessInfo");
    if (!Predicate.isObject(info) || !Array.isArray(info.processInfo)) return undefined;
    for (const entry of info.processInfo) {
      if (
        Predicate.isObject(entry) &&
        entry.type === "browser" &&
        typeof entry.id === "number"
      ) {
        return entry.id;
      }
    }
    return undefined;
  } finally {
    await session.detach().catch(() => undefined);
  }
};

const isProcessAlive = (pid: number): boolean => {
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
};

const waitUntilProcessGone = (pid: number): Effect.Effect<boolean> =>
  Effect.gen(function* () {
    for (let attempt = 0; attempt < 50; attempt++) {
      if (!isProcessAlive(pid)) return true;
      yield* Effect.sleep("50 millis");
    }
    return !isProcessAlive(pid);
  });

describe("platform/playwright", () => {
  it.live("discovers configured browser executables in priority order", () =>
    Effect.gen(function* () {
      assert.strictEqual(BROWSER_EXECUTABLE_VAR, "LEAF_BROWSER_EXECUTABLE");
      assert.deepStrictEqual(BROWSER_EXECUTABLE_VARS, [
        "LEAF_BROWSER_EXECUTABLE",
        "CHROME_PATH",
        "CHROME_BIN",
      ]);

      assert.isUndefined(yield* withEnv({}, namedExecutable));
      assert.deepStrictEqual(
        yield* withEnv(
          { LEAF_BROWSER_EXECUTABLE: "", CHROME_PATH: "/opt/chrome" },
          namedExecutable,
        ),
        { variable: "CHROME_PATH", executable: "/opt/chrome" },
      );
      assert.deepStrictEqual(
        yield* withEnv(
          {
            LEAF_BROWSER_EXECUTABLE: "/custom/chromium",
            CHROME_PATH: "/opt/chrome",
            CHROME_BIN: "/usr/bin/chrome",
          },
          namedExecutable,
        ),
        { variable: "LEAF_BROWSER_EXECUTABLE", executable: "/custom/chromium" },
      );
      assert.deepStrictEqual(
        yield* withEnv({ CHROME_BIN: "/usr/bin/chromium" }, namedExecutable),
        { variable: "CHROME_BIN", executable: "/usr/bin/chromium" },
      );
    }),
  );

  it.live("produces actionable browserHint refusals including sandbox remedies", () =>
    Effect.gen(function* () {
      const sandboxed = yield* withEnv({ SANDBOX_RUNTIME: "1" }, browserHint());
      assert.include(sandboxed, "SANDBOX_RUNTIME=1");
      assert.include(sandboxed, "harnesses.md");

      const sandboxHint = yield* withEnv({ CODEX_SANDBOX: "seatbelt" }, browserHint());
      assert.include(sandboxHint, "CODEX_SANDBOX=seatbelt");
      assert.include(sandboxHint, "leaf` MCP server");

      const namedHint = yield* withEnv(
        { LEAF_BROWSER_EXECUTABLE: "/missing/chrome" },
        browserHint(),
      );
      assert.strictEqual(namedHint, "LEAF_BROWSER_EXECUTABLE named /missing/chrome.");

      const missingHint = yield* withEnv({ PATH: "" }, browserHint());
      for (const cmd of BROWSER_COMMANDS) assert.include(missingHint, cmd);
      assert.include(missingHint, "LEAF_BROWSER_EXECUTABLE");

      const error = yield* withEnv(
        { LEAF_BROWSER_EXECUTABLE: "/nonexistent/leaf-missing-browser" },
        Effect.scoped(launchBrowser()),
      ).pipe(Effect.flip);
      assert.strictEqual(error._tag, "BrowserLaunchError");
      assert.include(
        error.hint,
        "LEAF_BROWSER_EXECUTABLE named /nonexistent/leaf-missing-browser.",
      );
      assert.isTrue(error.message.startsWith("no browser launched: "), error.message);
      assert.include(error.message, error.hint);
    }).pipe(Effect.provide(BunServices.layer)),
  );

  it.live(
    "asks PATH only after Chrome channel, and launches Firefox with update processing disabled before falling back to Chrome",
    () =>
      Effect.gen(function* () {
        const fs = yield* FileSystem.FileSystem;
        const pathService = yield* Path.Path;
        const tmp = yield* fs.makeTempDirectoryScoped({ prefix: "leaf-pw-order-" });
        const binDir = pathService.join(tmp, "bin");
        const chromiumPath = pathService.join(binDir, "chromium");
        yield* fs.makeDirectory(binDir);
        yield* fs.writeFileString(chromiumPath, "#!/bin/sh\nexec true\n");
        yield* fs.chmod(chromiumPath, 0o755);

        const stubBrowser = (kind: string) =>
          ({
            browserType: () => ({ name: () => kind }),
            isConnected: () => false,
            close: async () => {},
          }) as unknown as import("playwright-core").Browser;

        // 1. Chrome channel takes precedence over PATH chromium; fallback uses PATH chromium.
        const chromeCalls: Array<Record<string, unknown>> = [];
        const makeChromeStub = (channelAnswers: boolean) =>
          ({
            chromium: {
              launch: async (opts: Record<string, unknown>) => {
                chromeCalls.push(opts);
                if ("channel" in opts && !channelAnswers) {
                  throw new Error(
                    "BrowserType.launch: Chromium distribution 'chrome' is not found at /opt/google/chrome/chrome",
                  );
                }
                return stubBrowser("chromium");
              },
            },
          }) as unknown as PlaywrightModule;

        const cleanEnv = { PATH: binDir };
        const viaChannel = yield* withEnv(
          cleanEnv,
          Effect.scoped(launchBrowser({ playwright: makeChromeStub(true) })),
        );
        assert.strictEqual(viaChannel.name, "Chrome");
        assert.deepStrictEqual(chromeCalls, [{ channel: "chrome" }]);

        chromeCalls.length = 0;
        const viaPath = yield* withEnv(
          cleanEnv,
          Effect.scoped(launchBrowser({ playwright: makeChromeStub(false) })),
        );
        assert.strictEqual(viaPath.name, chromiumPath);
        assert.deepStrictEqual(chromeCalls, [
          { channel: "chrome" },
          { executablePath: chromiumPath },
        ]);

        // Empty PATH names chromium + LEAF_BROWSER_EXECUTABLE in browserHint.
        const emptyDir = pathService.join(tmp, "empty");
        yield* fs.makeDirectory(emptyDir);
        const emptyHint = yield* withEnv({ PATH: emptyDir }, browserHint());
        assert.include(emptyHint, "chromium");
        assert.include(emptyHint, "LEAF_BROWSER_EXECUTABLE");

        // 2. Firefox engine tries moz-firefox with MOZ_DISABLE_UPDATE_PROCESSING=1, falling back to Chrome.
        const engineCalls: Array<readonly [string, Record<string, unknown>]> = [];
        const makeDualStub = (firefoxAnswers: boolean) =>
          ({
            firefox: {
              launch: async (opts: Record<string, unknown>) => {
                engineCalls.push(["firefox", opts]);
                if (!firefoxAnswers) {
                  throw new Error("BrowserType.launch: no firefox");
                }
                return stubBrowser("firefox");
              },
            },
            chromium: {
              launch: async (opts: Record<string, unknown>) => {
                engineCalls.push(["chromium", opts]);
                return stubBrowser("chromium");
              },
            },
          }) as unknown as PlaywrightModule;

        const ffOk = yield* withEnv(
          {},
          Effect.scoped(
            launchBrowser({ engine: "firefox", playwright: makeDualStub(true) }),
          ),
        );
        assert.strictEqual(ffOk.name, "Firefox");
        assert.strictEqual(engineCalls.length, 1);
        assert.strictEqual(engineCalls[0]![0], "firefox");
        assert.strictEqual(engineCalls[0]![1]["channel"], "moz-firefox");
        assert.strictEqual(
          (engineCalls[0]![1]["env"] as Record<string, string>)[
            "MOZ_DISABLE_UPDATE_PROCESSING"
          ],
          "1",
        );

        engineCalls.length = 0;
        const ffFallback = yield* withEnv(
          {},
          Effect.scoped(
            launchBrowser({ engine: "firefox", playwright: makeDualStub(false) }),
          ),
        );
        assert.strictEqual(
          ffFallback.name,
          "Chrome, since the reader's Firefox didn't launch: BrowserType.launch: no firefox",
        );
        assert.deepStrictEqual(
          engineCalls.map(([name, opts]) => [name, opts["channel"]]),
          [
            ["firefox", "moz-firefox"],
            ["chromium", "chrome"],
          ],
        );

        engineCalls.length = 0;
        const defaultEngine = yield* withEnv(
          {},
          Effect.scoped(launchBrowser({ playwright: makeDualStub(true) })),
        );
        assert.strictEqual(defaultEngine.name, "Chrome");
        assert.deepStrictEqual(engineCalls, [["chromium", { channel: "chrome" }]]);
      }).pipe(Effect.scoped, Effect.provide(BunServices.layer)),
  );

  it.live(
    "executes Chromium killForTests fast shutdown and leaves no orphan process on exit, failure, or interruption",
    () =>
      Effect.gen(function* () {
        // 1. Normal scoped exit — spy on _channel.killForTests to prove fast path runs
        let normalPid: number | undefined;
        let normalBrowser: import("playwright-core").Browser | undefined;
        let killForTestsCalled = 0;
        const result = yield* Effect.scoped(
          Effect.gen(function* () {
            const launched = yield* launchBrowser();
            normalBrowser = launched.browser;
            const channel: unknown = Reflect.get(launched.browser, "_channel");
            assert.isTrue(
              Predicate.isObject(channel) &&
                typeof Reflect.get(channel, "killForTests") === "function",
              "expected Chromium _channel.killForTests to be callable via property access",
            );
            const originalChannel = channel as Record<string, unknown>;
            const wrappedChannel = new Proxy(originalChannel, {
              get(target, prop, receiver) {
                if (prop === "killForTests") {
                  const fn = Reflect.get(target, prop, receiver);
                  return (...args: ReadonlyArray<unknown>) => {
                    killForTestsCalled++;
                    return Reflect.apply(
                      fn as (...a: ReadonlyArray<unknown>) => unknown,
                      target,
                      args,
                    );
                  };
                }
                return Reflect.get(target, prop, receiver);
              },
            });
            Reflect.set(launched.browser, "_channel", wrappedChannel);

            normalPid = yield* Effect.promise(() => readBrowserPid(launched.browser));
            const { commandLine } = yield* Effect.promise(async () => {
              const session = await launched.browser.newBrowserCDPSession();
              try {
                return await session.send("SystemInfo.getInfo");
              } finally {
                await session.detach().catch(() => undefined);
              }
            });
            assert.match(commandLine, /--disable-features=\S*\bMacAppCodeSignClone\b/);
            const page = yield* Effect.promise(() => launched.browser.newPage());
            yield* Effect.promise(() => page.setContent("<h1>ready</h1>"));
            return yield* Effect.promise(() => page.locator("h1").textContent());
          }),
        );
        assert.strictEqual(result, "ready");
        assert.strictEqual(
          killForTestsCalled,
          1,
          "endBrowser must execute Chromium's _channel.killForTests fast shutdown",
        );
        assert.isFalse(normalBrowser!.isConnected());
        if (normalPid !== undefined) {
          assert.isTrue(
            yield* waitUntilProcessGone(normalPid),
            `browser pid ${normalPid} should exit after scope close`,
          );
        }

        // 2. Scoped failure tears down Chromium cleanly
        let failedPid: number | undefined;
        const failed = yield* Effect.scoped(
          Effect.gen(function* () {
            const launched = yield* launchBrowser();
            failedPid = yield* Effect.promise(() => readBrowserPid(launched.browser));
            return yield* Effect.fail("boom");
          }),
        ).pipe(Effect.flip);
        assert.strictEqual(failed, "boom");
        if (failedPid !== undefined) {
          assert.isTrue(
            yield* waitUntilProcessGone(failedPid),
            `browser pid ${failedPid} should exit after scoped failure`,
          );
        }

        // 3. Fiber interruption tears down Chromium cleanly
        let interruptedPid: number | undefined;
        const started = yield* Deferred.make<void>();
        const fiber = yield* Effect.forkChild(
          Effect.scoped(
            Effect.gen(function* () {
              const launched = yield* launchBrowser();
              interruptedPid = yield* Effect.promise(() =>
                readBrowserPid(launched.browser),
              );
              yield* Deferred.succeed(started, undefined);
              return yield* Effect.never;
            }),
          ),
        );
        yield* Deferred.await(started);
        yield* Fiber.interrupt(fiber);
        if (interruptedPid !== undefined) {
          assert.isTrue(
            yield* waitUntilProcessGone(interruptedPid),
            `browser pid ${interruptedPid} should exit after fiber interruption`,
          );
        }
      }).pipe(Effect.provide(BunServices.layer)),
    { tags: ["integration"] },
  );
});
