import { BunServices } from "@effect/platform-bun";
import { assert, describe, it } from "@effect/vitest";
import { ConfigProvider, Effect, FileSystem, Layer, Path } from "effect";
import { StateHome } from "../storage/state-home";
import {
  desktopViewport,
  PIN_VARIABLE,
  READER,
  userEngine,
  userScheme,
} from "./check";
import {
  saveScreens,
  screensJson,
  selectedArrangements,
  withFreshScreens,
} from "./screens";

const withEnv = <A, E, R>(
  env: Readonly<Record<string, string>>,
  effect: Effect.Effect<A, E, R>,
) =>
  effect.pipe(
    Effect.provide(ConfigProvider.layer(ConfigProvider.fromUnknown(env))),
  );

describe("render/screens & reader preferences", () => {
  it("selects up to three spread arrangement breakpoints and groups adjacent screens", () => {
    const many = Array.from({ length: 14 }, (_, i) => [
      1440 - i * 80,
      `body > :nth-child(${i})`,
      `w${1440 - i * 80}`,
    ] as const);

    assert.deepStrictEqual(
      selectedArrangements(many.slice(0, 2)).map(([w]) => w),
      [1440, 1360],
    );
    assert.deepStrictEqual(
      selectedArrangements(many).map(([w]) => w),
      [1440, 960, 400],
    );

    const grouped = screensJson({
      directory: "/tmp/screens/page-abc",
      files: [
        { file: "/tmp/screens/page-abc/desktop-1280px-1.png", label: "desktop" },
        { file: "/tmp/screens/page-abc/desktop-1280px-2.png", label: "desktop" },
        { file: "/tmp/screens/page-abc/dark-1280px.png", label: "desktop, dark" },
        { file: "/tmp/screens/page-abc/phone-390px-1.png", label: "phone" },
        { file: "/tmp/screens/page-abc/phone-390px-2.png", label: "phone" },
      ],
    });
    assert.deepStrictEqual(grouped, {
      directory: "/tmp/screens/page-abc",
      views: [
        {
          shows: "desktop",
          files: ["desktop-1280px-1.png", "desktop-1280px-2.png"],
        },
        { shows: "desktop, dark", files: ["dark-1280px.png"] },
        { shows: "phone", files: ["phone-390px-1.png", "phone-390px-2.png"] },
      ],
    });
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
        // Original directory remains intact and temp dir was removed.
        assert.strictEqual(
          yield* fs.readFileString(pathService.join(finalDir, "a.png")),
          "first",
        );
        assert.deepStrictEqual(
          yield* fs.readDirectory(pathService.join(tmp, "screens")),
          ["page-123"],
        );
      }),
    ).pipe(Effect.provide(BunServices.layer)),
  );

  it.live("reads desktopViewport, userEngine, and userScheme from reader@1.json and pin env", () =>
    Effect.scoped(
      Effect.gen(function* () {
        const fs = yield* FileSystem.FileSystem;
        const pathService = yield* Path.Path;
        const pageDir = yield* fs.makeTempDirectoryScoped({ prefix: "leaf-reader-" });

        const unviewed = yield* withEnv({}, desktopViewport(pageDir));
        assert.strictEqual(unviewed.width, 1280);
        assert.strictEqual(unviewed.height, 720);
        assert.isTrue(unviewed.from.startsWith("fixed, since no browser"));
        assert.strictEqual(yield* withEnv({}, userEngine(pageDir)), "chromium");
        assert.strictEqual(yield* withEnv({}, userScheme(pageDir)), "light");

        const writeReader = (
          viewport: { width: number; height: number },
          colorScheme: "light" | "dark",
          userAgent: string,
        ) =>
          fs.writeFileString(
            READER.file(pathService.join(pageDir, "reader.json"), pathService),
            JSON.stringify({
              format: "leaf-reader/1",
              viewport,
              color_scheme: colorScheme,
              user_agent: userAgent,
              viewed: 1700000000,
            }),
          );

        yield* writeReader(
          { width: 1728, height: 999 },
          "dark",
          "Mozilla/5.0 (Macintosh; Intel Mac OS X 10.15; rv:160.0) Gecko/20100101 Firefox/160.0",
        );
        assert.deepStrictEqual(yield* withEnv({}, desktopViewport(pageDir)), {
          width: 1728,
          height: 999,
          from: "the user's window",
        });
        assert.strictEqual(yield* withEnv({}, userEngine(pageDir)), "firefox");
        assert.strictEqual(yield* withEnv({}, userScheme(pageDir)), "dark");

        // FxiOS is WebKit, not Gecko Firefox.
        yield* writeReader(
          { width: 390, height: 844 },
          "light",
          "Mozilla/5.0 (iPhone) AppleWebKit/605.1.15 (KHTML, like Gecko) FxiOS/146.0 Mobile/15E148 Safari/605.1.15",
        );
        assert.strictEqual(yield* withEnv({}, userEngine(pageDir)), "chromium");

        // Pinned overrides everything; invalid pin refuses.
        assert.deepStrictEqual(
          yield* withEnv({ [PIN_VARIABLE]: "fixed" }, desktopViewport(pageDir)),
          {
            width: 1280,
            height: 720,
            from: `fixed, pinned by ${PIN_VARIABLE}`,
          },
        );
        const invalidPin = yield* withEnv(
          { [PIN_VARIABLE]: "1728x999" },
          desktopViewport(pageDir),
        ).pipe(Effect.flip);
        assert.strictEqual(invalidPin._tag, "RefusedError");
        assert.include(invalidPin.reason, "takes only 'fixed'");
      }),
    ).pipe(Effect.provide(BunServices.layer)),
  );

  it.live("skips unused alternate scheme and question walk, emulates on Chromium, and reopens on Firefox", () =>
    Effect.scoped(
      Effect.gen(function* () {
        const fs = yield* FileSystem.FileSystem;
        const pathService = yield* Path.Path;
        const tmp = yield* fs.makeTempDirectoryScoped({ prefix: "leaf-save-screens-" });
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
              const source = typeof script === "function" ? script.toString() : script;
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
          return Effect.succeed({
            context: { close: async () => undefined } as never,
            page: makeFakePage(viewport) as never,
          });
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

        assert.deepStrictEqual(opened, [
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

        assert.deepStrictEqual(opened, [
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

        assert.deepStrictEqual(opened, [
          ["light", "desktop screens", false],
          ["dark", "dark desktop screen", false],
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
});
