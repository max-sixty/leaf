import { BunServices } from "@effect/platform-bun";
import { assert, describe, it } from "@effect/vitest";
import { Clock, Console, Effect, FileSystem, Path, Schema, Stream } from "effect";
import { ChildProcess, ChildProcessSpawner } from "effect/process";
import { chromium } from "playwright";

class PackagingTrialError extends Schema.TaggedError<
  PackagingTrialError,
  { readonly brand: unique symbol }
>()("PackagingTrialError", {
  message: Schema.String,
}) {}

const MACOS_CHROME_PATH =
  "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome";

/**
 * Bun plugin making `playwright-core` self-contained outside `node_modules`.
 *
 * `playwright-core/lib/coreBundle.js` computes `packageRoot = path.join(__dirname, "..")`
 * and dynamically calls `require(path.join(packageRoot, "package.json"))` and
 * `require(path.join(packageRoot, "browsers.json"))`. When Bun bundles a CJS module
 * referencing `__dirname`, it bakes the build host's absolute directory into the bundle,
 * which silently succeeds on the build machine and fails on any clean host. Rewriting
 * those two dynamic requires to static relative requires lets Bun inline both tiny JSON
 * files (876 B + 1,137 B) and removes every build-host path reference.
 */
function playwrightSelfContainedPlugin(): Bun.BunPlugin {
  return {
    name: "playwright-core-self-contained",
    setup(build) {
      build.onLoad(
        { filter: /playwright-core[\\/]lib[\\/]coreBundle\.js$/ },
        async (args) => {
          const original = await Bun.file(args.path).text();
          const contents = original
            .replace(
              /require\(import_path\d*\.default\.join\(packageRoot,\s*"package\.json"\)\)/g,
              'require("../package.json")',
            )
            .replace(
              /require\(import_path\d*\.default\.join\(packageRoot,\s*"browsers\.json"\)\)/g,
              'require("../browsers.json")',
            )
            .replace(/\b__dirname\b/g, '""')
            .replace(/\b__filename\b/g, '""');
          return { contents, loader: "js" };
        },
      );
    },
  };
}

const runSubprocess = Effect.fn("bundleTrial.runSubprocess")(function* (
  command: string,
  args: ReadonlyArray<string>,
  cwd: string,
) {
  const spawner = yield* ChildProcessSpawner.ChildProcessSpawner;
  const start = yield* Clock.currentTimeNanos;
  const result = yield* Effect.scoped(
    Effect.gen(function* () {
      const handle = yield* spawner.spawn(ChildProcess.make(command, args, { cwd }));
      const [stdout, stderr, exitCode] = yield* Effect.all(
        [
          handle.stdout.pipe(Stream.decodeText(), Stream.mkString),
          handle.stderr.pipe(Stream.decodeText(), Stream.mkString),
          handle.exitCode,
        ],
        { concurrency: "unbounded" },
      );
      return { stdout, stderr, exitCode: Number(exitCode) };
    }),
  );
  const end = yield* Clock.currentTimeNanos;
  const elapsedMs = Number(end - start) / 1_000_000;
  return { ...result, elapsedMs };
});

const runBunBuild = Effect.fn("bundleTrial.runBunBuild")(function* (
  config: Bun.BuildConfig,
) {
  const output = yield* Effect.tryPromise({
    try: () => Bun.build(config),
    catch: (cause) =>
      new PackagingTrialError({
        message: cause instanceof Error ? cause.message : String(cause),
      }),
  });
  if (!output.success) {
    return yield* new PackagingTrialError({
      message: output.logs.map((log) => log.message).join("\n"),
    });
  }
  return output;
});

function summarizeMs(samples: ReadonlyArray<number>): {
  readonly minMs: number;
  readonly medianMs: number;
  readonly meanMs: number;
} {
  const sorted = [...samples].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  const median =
    sorted.length % 2 === 1
      ? (sorted[mid] ?? 0)
      : ((sorted[mid - 1] ?? 0) + (sorted[mid] ?? 0)) / 2;
  const mean = sorted.reduce((acc, n) => acc + n, 0) / Math.max(1, sorted.length);
  const round = (n: number) => Math.round(n * 10) / 10;
  return { minMs: round(sorted[0] ?? 0), medianMs: round(median), meanMs: round(mean) };
}

describe("Outside-the-repo packaging trial (Bun.build, --no-install, Playwright, --compile)", () => {
  it.live(
    "runs the pure-JS bundle and compiled binary outside the repo with zero node_modules and measures size/cold-start",
    () =>
      Effect.gen(function* () {
        const fs = yield* FileSystem.FileSystem;
        const path = yield* Path.Path;
        const repoRoot = path.resolve(import.meta.dirname, "..", "..", "..");
        const entryPure = path.join(import.meta.dirname, "bundle-entry-pure.ts");

        // Build unminified + minified into a temporary staging dir, then copy ONLY the bundle
        // into a clean isolated directory outside the repo with zero `node_modules`.
        const staging = yield* fs.makeTempDirectoryScoped({
          prefix: "leaf-stage-pure-",
        });
        const isolated = yield* fs.makeTempDirectoryScoped({
          prefix: "leaf-iso-pure-",
        });

        const unminOut = yield* runBunBuild({
          entrypoints: [entryPure],
          outdir: path.join(staging, "unmin"),
          target: "bun",
          minify: false,
        });
        const minOut = yield* runBunBuild({
          entrypoints: [entryPure],
          outdir: path.join(staging, "min"),
          target: "bun",
          minify: true,
        });

        const unminBytes = unminOut.outputs[0]!.size;
        const minBytes = minOut.outputs[0]!.size;
        const builtUnminPath = path.join(staging, "unmin", "bundle-entry-pure.js");
        const unminCode = yield* fs.readFileString(builtUnminPath);
        const builtMinPath = path.join(staging, "min", "bundle-entry-pure.js");
        const minCode = yield* fs.readFileString(builtMinPath);

        // Zero build-host path leaks in unminified and minified pure-JS bundles.
        assert.isFalse(
          unminCode.includes(repoRoot),
          "unminified pure-JS bundle must not contain build-host repoRoot",
        );
        assert.isFalse(
          minCode.includes(repoRoot),
          "minified pure-JS bundle must not contain build-host repoRoot",
        );
        assert.isFalse(minCode.includes("node_modules"));

        const isolatedBundle = path.join(isolated, "leaf-pure.js");
        yield* fs.copyFile(builtMinPath, isolatedBundle);
        assert.isFalse(yield* fs.exists(path.join(isolated, "node_modules")));

        // Measure 5 cold starts via `bun --no-install`.
        const bundleTimings: Array<number> = [];
        let lastOutput: Record<string, unknown> = {};
        for (let i = 0; i < 5; i++) {
          const run = yield* runSubprocess(
            "bun",
            ["--no-install", isolatedBundle],
            isolated,
          );
          assert.strictEqual(run.exitCode, 0, run.stderr);
          bundleTimings.push(run.elapsedMs);
          lastOutput = JSON.parse(run.stdout.trim()) as Record<string, unknown>;
        }
        assert.strictEqual(lastOutput.bunVersion, Bun.version);
        assert.strictEqual(lastOutput.htmlNode, "#document");
        assert.strictEqual(lastOutput.jsType, "Program");
        assert.strictEqual(lastOutput.cssDropLine, 2);
        assert.strictEqual(lastOutput.schemaValid, true);
        assert.deepStrictEqual(lastOutput.settings, {
          host: "127.0.0.1",
          full_trace: true,
        });

        // Compile standalone binary (`bun build --compile`) and execute in clean isolated dir.
        const compiledBin = path.join(isolated, "leaf-pure-bin");
        yield* runBunBuild({
          entrypoints: [entryPure],
          compile: { outfile: compiledBin },
          minify: true,
        });
        const binStat = yield* fs.stat(compiledBin);
        const binBytes = Number(binStat.size);
        const binContents = yield* fs.readFile(compiledBin);
        assert.isFalse(
          Buffer.from(binContents).includes(Buffer.from(repoRoot)),
          "compiled pure-JS binary must not embed build-host repoRoot",
        );

        const binTimings: Array<number> = [];
        for (let i = 0; i < 5; i++) {
          const run = yield* runSubprocess(compiledBin, [], isolated);
          assert.strictEqual(run.exitCode, 0, run.stderr);
          binTimings.push(run.elapsedMs);
          const parsed = JSON.parse(run.stdout.trim()) as Record<string, unknown>;
          assert.strictEqual(parsed.schemaValid, true);
        }

        yield* Console.log(
          `[Gate 0A pure-JS metrics] bun=${Bun.version} unmin=${unminBytes}B min=${minBytes}B bin=${binBytes}B bundleCold=${JSON.stringify(summarizeMs(bundleTimings))} binCold=${JSON.stringify(summarizeMs(binTimings))}`,
        );
      }).pipe(Effect.provide(BunServices.layer)),
    60_000,
  );

  it.live(
    "diagnoses Playwright clean-host requirements and launches system Chrome from isolated bundle and compiled binary",
    () =>
      Effect.gen(function* () {
        const fs = yield* FileSystem.FileSystem;
        const path = yield* Path.Path;
        const repoRoot = path.resolve(import.meta.dirname, "..", "..", "..");
        const entryFull = path.join(import.meta.dirname, "bundle-entry-full.ts");
        const staging = yield* fs.makeTempDirectoryScoped({
          prefix: "leaf-stage-full-",
        });
        const isolated = yield* fs.makeTempDirectoryScoped({
          prefix: "leaf-iso-full-",
        });

        // 1) Prove the unpatched Playwright trap: Bun.build embeds build-host `__dirname`
        // pointing at `node_modules/.pnpm/playwright-core@.../lib`, so scrubbing `repoRoot`
        // (simulating a real user machine) fails immediately on `package.json`.
        const unpatchedOut = yield* runBunBuild({
          entrypoints: [entryFull],
          outdir: path.join(staging, "unpatched"),
          target: "bun",
          minify: true,
        });
        const unpatchedPath = path.join(staging, "unpatched", "bundle-entry-full.js");
        const unpatchedCode = yield* fs.readFileString(unpatchedPath);
        assert.isTrue(
          unpatchedCode.includes(repoRoot),
          "expected unpatched Bun.build of playwright to bake in build-host __dirname",
        );

        const simulatedCleanHostPath = path.join(isolated, "unpatched-clean-host.js");
        yield* fs.writeFileString(
          simulatedCleanHostPath,
          unpatchedCode.replaceAll(repoRoot, "/nonexistent-build-host"),
        );
        const failedCleanHost = yield* runSubprocess(
          "bun",
          ["--no-install", simulatedCleanHostPath],
          isolated,
        );
        assert.notStrictEqual(failedCleanHost.exitCode, 0);
        assert.include(failedCleanHost.stderr, "playwright-core/package.json");

        // 2) Build self-contained Playwright bundle with the tiny inline plugin (0 sidecar files,
        // 0 build-host path references) and run it from an isolated dir with `bun --no-install`.
        const patchedOut = yield* runBunBuild({
          entrypoints: [entryFull],
          outdir: path.join(staging, "patched"),
          target: "bun",
          minify: true,
          plugins: [playwrightSelfContainedPlugin()],
        });
        const patchedPath = path.join(staging, "patched", "bundle-entry-full.js");
        const patchedCode = yield* fs.readFileString(patchedPath);
        assert.isFalse(
          patchedCode.includes(repoRoot),
          "self-contained Playwright bundle must not contain build-host repoRoot",
        );

        const isolatedFullBundle = path.join(isolated, "leaf-full.js");
        yield* fs.copyFile(patchedPath, isolatedFullBundle);

        // Measure pure cold-start (importing playwright without launching Chrome) across 5 runs.
        const fullNoLaunchTimings: Array<number> = [];
        for (let i = 0; i < 5; i++) {
          const run = yield* runSubprocess(
            "bun",
            ["--no-install", isolatedFullBundle],
            isolated,
          );
          assert.strictEqual(run.exitCode, 0, run.stderr);
          fullNoLaunchTimings.push(run.elapsedMs);
        }

        // Launch system Chrome (macOS) or installed Chromium (Linux CI) from the
        // isolated directory with zero `node_modules` and zero sidecar files.
        const hasMacChrome = yield* fs.exists(MACOS_CHROME_PATH);
        const fallbackChromium = chromium.executablePath();
        const browserExecPath = hasMacChrome
          ? MACOS_CHROME_PATH
          : (yield* fs.exists(fallbackChromium))
            ? fallbackChromium
            : undefined;
        let chromeChannelMs = 0;
        let chromeExecMs = 0;
        if (hasMacChrome) {
          const byChannel = yield* runSubprocess(
            "bun",
            ["--no-install", isolatedFullBundle, "--launch-chrome"],
            isolated,
          );
          assert.strictEqual(byChannel.exitCode, 0, byChannel.stderr);
          chromeChannelMs = byChannel.elapsedMs;
          const channelOut = JSON.parse(byChannel.stdout.trim()) as {
            readonly chrome: {
              readonly mode: string;
              readonly heading: string;
              readonly evaluated: boolean;
              readonly screenshotBytes: number;
              readonly hasCommandLine: boolean;
            };
          };
          assert.strictEqual(channelOut.chrome.mode, "channel:chrome");
          assert.strictEqual(channelOut.chrome.heading, "Leaf Chrome OK");
          assert.isTrue(channelOut.chrome.evaluated);
          assert.isAbove(channelOut.chrome.screenshotBytes, 1000);
          assert.isTrue(channelOut.chrome.hasCommandLine);
        }
        if (browserExecPath !== undefined) {
          const byExec = yield* runSubprocess(
            "bun",
            [
              "--no-install",
              isolatedFullBundle,
              "--launch-chrome",
              "--executable-path",
              browserExecPath,
            ],
            isolated,
          );
          assert.strictEqual(byExec.exitCode, 0, byExec.stderr);
          chromeExecMs = byExec.elapsedMs;
          const execOut = JSON.parse(byExec.stdout.trim()) as {
            readonly chrome: { readonly mode: string; readonly heading: string };
          };
          assert.strictEqual(execOut.chrome.mode, "executablePath");
          assert.strictEqual(execOut.chrome.heading, "Leaf Chrome OK");
        }

        // 3) Compile standalone binary INCLUDING Playwright (using the same plugin), verify
        // zero build-host path leaks, measure size/cold-start, and launch system Chrome!
        const compiledFullBin = path.join(isolated, "leaf-full-bin");
        yield* runBunBuild({
          entrypoints: [entryFull],
          compile: { outfile: compiledFullBin },
          minify: true,
          plugins: [playwrightSelfContainedPlugin()],
        });
        const fullBinStat = yield* fs.stat(compiledFullBin);
        const fullBinBytes = Number(fullBinStat.size);
        const fullBinContents = yield* fs.readFile(compiledFullBin);
        assert.isFalse(
          Buffer.from(fullBinContents).includes(Buffer.from(repoRoot)),
          "compiled full binary must not embed build-host repoRoot",
        );

        const fullBinTimings: Array<number> = [];
        for (let i = 0; i < 5; i++) {
          const run = yield* runSubprocess(compiledFullBin, [], isolated);
          assert.strictEqual(run.exitCode, 0, run.stderr);
          fullBinTimings.push(run.elapsedMs);
        }

        if (browserExecPath !== undefined) {
          const binChrome = yield* runSubprocess(
            compiledFullBin,
            hasMacChrome
              ? ["--launch-chrome"]
              : ["--launch-chrome", "--executable-path", browserExecPath],
            isolated,
          );
          assert.strictEqual(binChrome.exitCode, 0, binChrome.stderr);
          const parsed = JSON.parse(binChrome.stdout.trim()) as {
            readonly chrome: {
              readonly heading: string;
              readonly screenshotBytes: number;
            };
          };
          assert.strictEqual(parsed.chrome.heading, "Leaf Chrome OK");
          assert.isAbove(parsed.chrome.screenshotBytes, 1000);
        }

        yield* Console.log(
          `[Gate 0A full+Playwright metrics] bun=${Bun.version} unpatchedMin=${unpatchedOut.outputs[0]!.size}B selfContainedMin=${patchedOut.outputs[0]!.size}B compiledBin=${fullBinBytes}B bundleCold=${JSON.stringify(summarizeMs(fullNoLaunchTimings))} binCold=${JSON.stringify(summarizeMs(fullBinTimings))} chromeChannelMs=${Math.round(chromeChannelMs)} chromeExecMs=${Math.round(chromeExecMs)}`,
        );
      }).pipe(Effect.provide(BunServices.layer)),
    90_000,
  );
});
