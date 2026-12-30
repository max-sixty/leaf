import { BunServices } from "@effect/platform-bun";
import { assert, describe, it } from "@effect/vitest";
import {
  ConfigProvider,
  Deferred,
  Effect,
  Fiber,
  FileSystem,
  Layer,
  Path,
} from "effect";
import { StateHome } from "../storage/state-home";
import { runBrowserPageCheck } from "./check";
import { makeFinding } from "./findings";
import { startNearWork } from "./probes";
import {
  saveExampleScreens,
  saveScreens,
  selectedArrangements,
  withFreshScreens,
} from "./screens";

describe("render/screens & browser-check gating", () => {
  it("selects up to three spread arrangement breakpoints", () => {
    const many = Array.from(
      { length: 14 },
      (_, i) =>
        [1440 - i * 80, `body > :nth-child(${i})`, `w${1440 - i * 80}`] as const,
    );

    assert.deepStrictEqual(
      selectedArrangements(many.slice(0, 2)).map(([w]) => w),
      [1440, 1360],
    );
    assert.deepStrictEqual(
      selectedArrangements(many).map(([w]) => w),
      [1440, 880, 400],
    );
  });

  it.live("atomically swaps withFreshScreens and preserves old dir on failure", () =>
    Effect.scoped(
      Effect.gen(function* () {
        const fs = yield* FileSystem.FileSystem;
        const pathService = yield* Path.Path;
        const tmp = yield* fs.makeTempDirectoryScoped({ prefix: "leaf-screens-" });
        const finalDir = pathService.join(tmp, "screens", "page-123");

        yield* withFreshScreens(finalDir, (into) =>
          fs.writeFileString(pathService.join(into, "a.png"), "first"),
        );
        assert.strictEqual(
          yield* fs.readFileString(pathService.join(finalDir, "a.png")),
          "first",
        );

        const failed = yield* withFreshScreens(finalDir, (into) =>
          fs
            .writeFileString(pathService.join(into, "b.png"), "partial")
            .pipe(Effect.andThen(Effect.fail("boom"))),
        ).pipe(Effect.flip);
        assert.strictEqual(failed, "boom");
        assert.strictEqual(
          yield* fs.readFileString(pathService.join(finalDir, "a.png")),
          "first",
        );
        assert.deepStrictEqual(
          yield* fs.readDirectory(pathService.join(tmp, "screens")),
          ["page-123"],
        );

        const started = yield* Deferred.make<void>();
        const interrupted = yield* Effect.forkChild(
          withFreshScreens(finalDir, (into) =>
            fs
              .writeFileString(pathService.join(into, "c.png"), "interrupted")
              .pipe(
                Effect.andThen(Deferred.succeed(started, undefined)),
                Effect.andThen(Effect.never),
              ),
          ),
        );
        yield* Deferred.await(started);
        yield* Fiber.interrupt(interrupted);
        assert.strictEqual(
          yield* fs.readFileString(pathService.join(finalDir, "a.png")),
          "first",
        );
        assert.deepStrictEqual(
          yield* fs.readDirectory(pathService.join(tmp, "screens")),
          ["page-123"],
        );

        // Interrupting mid-swap (during `fs.remove(finalDir)`) must still finish
        // `fs.rename(fresh, finalDir)` so `finalDir` is never left absent.
        const removeEntered = yield* Deferred.make<void>();
        const releaseRemove = yield* Deferred.make<void>();
        const swapFs = yield* FileSystem.FileSystem;
        const slowSwapLayer = Layer.succeed(
          FileSystem.FileSystem,
          FileSystem.make({
            ...swapFs,
            remove: (target, opts) =>
              target === finalDir
                ? Deferred.succeed(removeEntered, undefined).pipe(
                    Effect.andThen(Deferred.await(releaseRemove)),
                    Effect.andThen(swapFs.remove(target, opts)),
                  )
                : swapFs.remove(target, opts),
          }),
        );
        const swapping = yield* Effect.forkChild(
          withFreshScreens(finalDir, (into) =>
            fs.writeFileString(pathService.join(into, "d.png"), "swapped"),
          ).pipe(Effect.provide(slowSwapLayer)),
        );
        yield* Deferred.await(removeEntered);
        const interruptFiber = yield* Effect.forkChild(Fiber.interrupt(swapping));
        yield* Effect.yieldNow;
        yield* Deferred.succeed(releaseRemove, undefined);
        yield* Fiber.join(interruptFiber);
        assert.strictEqual(
          yield* fs.readFileString(pathService.join(finalDir, "d.png")),
          "swapped",
        );
        assert.deepStrictEqual(
          yield* fs.readDirectory(pathService.join(tmp, "screens")),
          ["page-123"],
        );
      }),
    ).pipe(Effect.provide(BunServices.layer)),
  );

  it.live(
    "disposes Playwright ElementHandles on early return (!allShown) and errors in startNearWork",
    () =>
      Effect.gen(function* () {
        let acquired = 0;
        let disposed = 0;
        const makeHandle = () => {
          acquired += 1;
          return {
            evaluate: async (fn: (el: unknown) => unknown) => {
              const src = fn.toString();
              if (src.includes("data-lf-unseen")) return true;
              if (src.includes("checkVisibility")) return false;
              return false;
            },
            evaluateHandle: async () => {
              throw new Error("should not reach holdersFn when hidden");
            },
            dispose: async () => {
              disposed += 1;
            },
          };
        };

        const mainFrame = {
          parentFrame: () => null,
          isDetached: () => false,
        };
        const hiddenChild = {
          parentFrame: () => mainFrame,
          frameElement: async () => makeHandle(),
          isDetached: () => false,
          evaluate: async () => false,
          waitForFunction: async () => ({
            jsonValue: async () => "ready",
            dispose: async () => undefined,
          }),
        };
        const fakePage = {
          mainFrame: () => mainFrame,
          frames: () => [mainFrame, hiddenChild],
          evaluate: async (script: string | ((...args: Array<never>) => unknown)) => {
            const src = typeof script === "function" ? script.toString() : script;
            if (src.includes("data-lf-startup-error")) return null;
            if (src.includes(".load(")) return true;
            if (src.includes(".call(")) return undefined;
            if (src.includes("requestFrame")) return 1;
            return false;
          },
          waitForFunction: async () => ({
            jsonValue: async () => "ready",
            dispose: async () => undefined,
          }),
        };

        // `awaitUnshown` after `showFrame`'s early return sees `seenFn === false`,
        // checks `waitUntilReady(hiddenChild)` (which succeeds immediately), and
        // waits on `ownerFrame() === null`. Every acquired ElementHandle must dispose.
        const childHandleWithOwner = {
          ...hiddenChild,
          frameElement: async () => ({
            ...makeHandle(),
            ownerFrame: async () => null,
          }),
        };
        fakePage.frames = () => [mainFrame, childHandleWithOwner];

        yield* startNearWork(fakePage as never);
        assert.isAbove(acquired, 0);
        assert.strictEqual(disposed, acquired);
      }),
  );

  it.live(
    "skips screenshots on an unready page (R5) and reports plain-check screenshot crashes (R3)",
    () =>
      Effect.scoped(
        Effect.gen(function* () {
          const fs = yield* FileSystem.FileSystem;
          const pathService = yield* Path.Path;
          const tmp = yield* fs.makeTempDirectoryScoped({
            prefix: "leaf-gate-screens-",
          });
          const stateRoot = pathService.join(tmp, "state");
          const pageDir = pathService.join(tmp, "page");
          yield* fs.makeDirectory(pageDir, { recursive: true });
          const stateLayer = StateHome.layer.pipe(
            Layer.provide(
              ConfigProvider.layer(
                ConfigProvider.fromUnknown({ XDG_STATE_HOME: stateRoot }),
              ),
            ),
          );

          // 1. An unready page (`not-ready` finding) must take no screens (`screens: null`).
          const fakeBrowser = {
            newContext: async () => {
              throw new Error("must not open screen context for unready page");
            },
            newPage: async () => {
              throw new Error("Target crashed during screenshot");
            },
          } as never;

          const unready = yield* runBrowserPageCheck(
            fakeBrowser,
            {
              url: "http://127.0.0.1:9999/",
              pageDir,
              render: true,
              screens: true,
              desktop: { width: 1280, height: 720 },
              scheme: "light",
            },
            [],
            {
              renderRevision: () =>
                Effect.succeed({
                  findings: [
                    makeFinding("not-ready", {
                      values: { stage: "arrived", error: "never landed" },
                    }),
                  ],
                  arrangement: [],
                  complete: true,
                  visuals: {},
                  outputs: [],
                  hasQuestions: false,
                }),
            },
          ).pipe(Effect.provide(stateLayer));
          assert.isNull(unready.screens);
          assert.deepStrictEqual(
            unready.render?.findings.map((f) => f.code),
            ["not-ready"],
          );

          // 2. R3: plain `page check` screenshot failure must surface as `browser-error`, not be dropped.
          const crashingPage = {
            mainFrame: () => null,
            context: () => ({ setDefaultTimeout: () => undefined }),
            viewportSize: () => ({ width: 1280, height: 720 }),
            on: () => undefined,
            off: () => undefined,
            addInitScript: async () => undefined,
            exposeBinding: async () => undefined,
            unrouteAll: async () => undefined,
            isClosed: () => false,
            close: async () => undefined,
            goto: async () => ({ status: () => 200 }),
            request: {
              get: async () => ({
                ok: () => true,
                status: () => 200,
                json: async () => ({ reading: "r1", taken: 0 }),
                dispose: async () => undefined,
              }),
            },
            evaluate: async (script: string | ((...args: Array<never>) => unknown)) => {
              const src = typeof script === "function" ? script.toString() : script;
              if (src.includes("data-lf-startup-error")) return null;
              if (src.includes(".load(")) return true;
              if (src.includes("requestFrame")) return 1;
              if (src.includes("scrollHeight")) return 720;
              return false;
            },
            waitForFunction: async () => ({
              jsonValue: async () => "ready",
              dispose: async () => undefined,
            }),
            frames: () => [],
            screenshot: async () => {
              throw new Error("Target page, context or browser has been closed");
            },
          };
          const plainCrash = yield* runBrowserPageCheck(
            { newPage: async () => crashingPage } as never,
            {
              url: "http://127.0.0.1:9999/",
              pageDir,
              render: false,
              screens: true,
              desktop: { width: 1280, height: 720 },
              scheme: "light",
            },
            [],
          ).pipe(Effect.provide(stateLayer));
          assert.isNull(plainCrash.screens);
          assert.isTrue(
            plainCrash.pageCode.some(
              (f) =>
                f.code === "browser-error" &&
                String(f.values?.["error"]).includes("closed"),
            ),
            JSON.stringify(plainCrash.pageCode),
          );
        }),
      ).pipe(Effect.provide(BunServices.layer)),
  );

  it.live(
    "skips unused alternate scheme and question walk, emulates on Chromium, and reopens on Firefox",
    () =>
      Effect.scoped(
        Effect.gen(function* () {
          const fs = yield* FileSystem.FileSystem;
          const pathService = yield* Path.Path;
          const tmp = yield* fs.makeTempDirectoryScoped({
            prefix: "leaf-save-screens-",
          });
          const stateRoot = pathService.join(tmp, "state");
          const pageDir = pathService.join(tmp, "page");
          yield* fs.makeDirectory(pageDir, { recursive: true });

          const stateLayer = StateHome.layer.pipe(
            Layer.provide(
              ConfigProvider.layer(
                ConfigProvider.fromUnknown({ XDG_STATE_HOME: stateRoot }),
              ),
            ),
          );

          const desktop = { width: 1280, height: 720 };
          const opened: Array<readonly [string, string, boolean]> = [];
          const emulated: Array<string> = [];
          let walked = 0;
          let schemesToReturn: ReadonlyArray<string> = ["light"];

          const makeFakePage = (viewport: { width: number; height: number }) => {
            let current = { ...viewport };
            return {
              mainFrame: () => null,
              viewportSize: () => current,
              setViewportSize: async (next: { width: number; height: number }) => {
                current = { ...next };
              },
              evaluate: async (
                script: string | ((...args: Array<never>) => unknown),
                arg?: unknown,
              ) => {
                const source =
                  typeof script === "function" ? script.toString() : script;
                if (source.includes("colorScheme")) return [...schemesToReturn];
                if (source.includes("scrollHeight")) return current.height;
                if (source.includes("requestFrame")) return 1;
                if (source.includes(".load(")) return true;
                if (source.includes(".call(")) {
                  const call = arg as { name: string };
                  if (call.name === "finishAtTop") return false;
                  if (call.name === "overflowingRegions") return [];
                }
                return null;
              },
              waitForFunction: async () => ({
                jsonValue: async () => true,
                dispose: async () => undefined,
              }),
              emulateMedia: async (opts: { colorScheme?: string }) => {
                if (opts.colorScheme) emulated.push(opts.colorScheme);
              },
              screenshot: async (opts: { path: string }) => {
                await Bun.write(opts.path, "png");
              },
            };
          };

          const fakeOpen = (
            _browser: unknown,
            _url: string,
            viewport: { width: number; height: number },
            scheme: "light" | "dark",
            which: string,
            opts?: { readonly phone?: boolean | undefined },
          ) => {
            opened.push([scheme, which, opts?.phone ?? false]);
            return Effect.succeed(makeFakePage(viewport) as never);
          };

          const fakeQuestions = (_page: unknown, into: string) =>
            Effect.gen(function* () {
              walked++;
              const shot = pathService.join(into, "1280px-question-1.png");
              yield* fs.writeFileString(shot, "png");
              return { shots: [shot], more: false };
            });

          const fakeBrowser = (name: string) =>
            ({ browserType: () => ({ name: () => name }) }) as never;

          const sortedOpened = () =>
            [...opened].sort(([s1, w1], [s2, w2]) =>
              `${s1}:${w1}`.localeCompare(`${s2}:${w2}`),
            );

          // 1. Single scheme, no questions on Chromium
          const first = yield* saveScreens(
            fakeBrowser("chromium"),
            "http://page/",
            { arrangement: [], hasQuestions: false },
            pageDir,
            desktop,
            "light",
            { hooks: { open: fakeOpen as never, questions: fakeQuestions as never } },
          ).pipe(Effect.provide(stateLayer));

          assert.deepStrictEqual(sortedOpened(), [
            ["light", "desktop screens", false],
            ["light", "phone screens", true],
          ]);
          assert.deepStrictEqual(emulated, []);
          assert.strictEqual(walked, 0);
          assert.deepStrictEqual(
            first.files.map((f) => pathService.basename(f.file)),
            ["desktop-1280px-1.png", "widest-1920px.png", "phone-390px-1.png"],
          );

          // 2. Dual scheme + questions on Chromium -> emulates in-place, walks q
          opened.length = 0;
          schemesToReturn = ["light", "dark"];
          const second = yield* saveScreens(
            fakeBrowser("chromium"),
            "http://page/",
            { arrangement: [], hasQuestions: true },
            pageDir,
            desktop,
            "light",
            { hooks: { open: fakeOpen as never, questions: fakeQuestions as never } },
          ).pipe(Effect.provide(stateLayer));

          assert.deepStrictEqual(sortedOpened(), [
            ["light", "desktop screens", false],
            ["light", "phone screens", true],
          ]);
          assert.deepStrictEqual(emulated, ["dark", "light"]);
          assert.strictEqual(walked, 1);
          assert.deepStrictEqual(
            second.files.map((f) => pathService.basename(f.file)),
            [
              "desktop-1280px-1.png",
              "1280px-question-1.png",
              "widest-1920px.png",
              "dark-1280px.png",
              "phone-390px-1.png",
            ],
          );

          // 3. Dual scheme on Firefox -> fresh context instead of emulateMedia
          opened.length = 0;
          emulated.length = 0;
          const third = yield* saveScreens(
            fakeBrowser("firefox"),
            "http://page/",
            { arrangement: [], hasQuestions: false },
            pageDir,
            desktop,
            "light",
            { hooks: { open: fakeOpen as never, questions: fakeQuestions as never } },
          ).pipe(Effect.provide(stateLayer));

          assert.deepStrictEqual(sortedOpened(), [
            ["dark", "dark desktop screen", false],
            ["light", "desktop screens", false],
            ["light", "phone screens", true],
          ]);
          assert.deepStrictEqual(emulated, []);
          assert.deepStrictEqual(
            third.files.map((f) => pathService.basename(f.file)),
            [
              "desktop-1280px-1.png",
              "widest-1920px.png",
              "dark-1280px.png",
              "phone-390px-1.png",
            ],
          );
        }),
      ).pipe(Effect.provide(BunServices.layer)),
  );

  it.live(
    "captures saveExampleScreens layouts in parallel while keeping same-layout deduplication ordered",
    () =>
      Effect.scoped(
        Effect.gen(function* () {
          const fs = yield* FileSystem.FileSystem;
          const pathService = yield* Path.Path;
          const tmp = yield* fs.makeTempDirectoryScoped({
            prefix: "leaf-example-screens-",
          });
          const stateRoot = pathService.join(tmp, "state");
          const pkgRoot = pathService.join(tmp, "pkg");
          yield* fs.makeDirectory(pkgRoot, { recursive: true });
          const stateLayer = StateHome.layer.pipe(
            Layer.provide(
              ConfigProvider.layer(
                ConfigProvider.fromUnknown({ XDG_STATE_HOME: stateRoot }),
              ),
            ),
          );

          const tagsByUrl: Readonly<Record<string, ReadonlyArray<string>>> = {
            "http://example/prose-1": ["lf-a"],
            "http://example/prose-2": ["lf-a", "lf-b"],
            "http://example/wide-1": ["lf-a", "lf-b"],
          };
          const fakeBrowser = {
            newContext: async () => ({
              setDefaultTimeout: () => undefined,
              close: async () => undefined,
              newPage: async () => {
                let currentUrl = "";
                let lastTag = "";
                return {
                  mainFrame: () => null,
                  context: () => ({ setDefaultTimeout: () => undefined }),
                  on: () => undefined,
                  off: () => undefined,
                  route: async () => undefined,
                  unrouteAll: async () => undefined,
                  close: async () => undefined,
                  goto: async (url: string) => {
                    currentUrl = url.replace(/[?&]_leaf-recovered$/, "");
                    return { status: () => 200 };
                  },
                  evaluate: async (
                    script: string | ((...args: Array<never>) => unknown),
                    arg?: unknown,
                  ) => {
                    const src =
                      typeof script === "function" ? script.toString() : script;
                    if (src.includes("data-lf-startup-error")) return null;
                    if (src.includes(".load(")) return true;
                    if (src.includes(".call(")) return undefined;
                    if (src.includes("requestFrame")) return 1;
                    if (src.includes("scrollIntoView")) {
                      const tag = String(arg);
                      const has = (tagsByUrl[currentUrl] ?? []).includes(tag);
                      if (has) lastTag = tag;
                      return has;
                    }
                    return false;
                  },
                  waitForFunction: async () => ({
                    jsonValue: async () => "ready",
                    dispose: async () => undefined,
                  }),
                  frames: () => [],
                  screenshot: async () => Buffer.from(`${currentUrl}:${lastTag}`),
                };
              },
            }),
          } as never;

          const saved = yield* saveExampleScreens(
            fakeBrowser,
            pkgRoot,
            ["lf-a", "lf-b"],
            [
              { layout: "prose", url: "http://example/prose-1" },
              { layout: "prose", url: "http://example/prose-2" },
              { layout: "wide", url: "http://example/wide-1" },
            ],
          ).pipe(Effect.provide(stateLayer));

          assert.isDefined(saved);
          assert.deepStrictEqual(
            saved!.files.map((f) => pathService.basename(f.file)),
            ["lf-a-prose.png", "lf-b-prose.png", "lf-a-wide.png", "lf-b-wide.png"],
          );
          // First prose example wins `lf-a` (not overwritten by prose-2).
          assert.strictEqual(
            yield* fs.readFileString(
              pathService.join(saved!.directory, "lf-a-prose.png"),
            ),
            "http://example/prose-1:lf-a",
          );
          assert.strictEqual(
            yield* fs.readFileString(
              pathService.join(saved!.directory, "lf-b-prose.png"),
            ),
            "http://example/prose-2:lf-b",
          );
        }),
      ).pipe(Effect.provide(BunServices.layer)),
  );
});
