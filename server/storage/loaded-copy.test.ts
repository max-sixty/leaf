/**
 * What a server that outlives an in-place update or removal of its Leaf copy keeps
 * serving (`server/storage/loaded-copy.ts`).
 */
import { BunServices } from "@effect/platform-bun";
import { assert, describe, it } from "@effect/vitest";
import { Duration, Effect, FileSystem, Layer, Path } from "effect";
import { ChildProcess, ChildProcessSpawner } from "effect/process";
import { collectStreamText } from "../commands/cli-test-helpers";
import { pluginRoot } from "./files";
import { LoadedCopyLayer } from "./loaded-copy";

const runCommand = (
  cmd: string,
  args: ReadonlyArray<string>,
  options?: { readonly env?: Record<string, string | undefined> },
) =>
  Effect.gen(function* () {
    const spawner = yield* ChildProcessSpawner.ChildProcessSpawner;
    const handle = yield* spawner.spawn(
      ChildProcess.make(cmd, args, {
        ...(options?.env !== undefined ? { env: options.env, extendEnv: true } : {}),
        stdin: "ignore",
        stdout: "pipe",
        stderr: "pipe",
      }),
    );
    const [stdout, stderr, status] = yield* Effect.all(
      [
        collectStreamText(handle.stdout),
        collectStreamText(handle.stderr),
        handle.exitStatus,
      ],
      { concurrency: "unbounded" },
    );
    const exitCode = status._tag === "Exited" ? Number(status.code) : -1;
    return { exitCode, stdout, stderr };
  });

const runLeafJson = Effect.fnUntraced(function* (
  root: string,
  env: Record<string, string | undefined>,
  ...args: ReadonlyArray<string>
) {
  const pathService = yield* Path.Path;
  const ran = yield* runCommand(pathService.join(root, "bin", "leaf"), args, { env });
  assert.strictEqual(ran.exitCode, 0, ran.stdout + ran.stderr);
  return JSON.parse(ran.stdout) as Record<string, unknown>;
});

describe("storage/loaded-copy", () => {
  it.live("LoadedCopyLayer serves browser/ and packages/ from memory and filters .ts sources", () =>
    Effect.gen(function* () {
      const root = yield* pluginRoot();
      const pathService = yield* Path.Path;
      const layer = LoadedCopyLayer.pipe(Layer.provide(BunServices.layer));

      yield* Effect.gen(function* () {
        const fs = yield* FileSystem.FileSystem;
        // Shipped JS/JSON assets inside browser/ and packages/ are held in memory.
        const registryPath = pathService.join(
          root,
          "browser",
          "runtime",
          "kernel-registry.json",
        );
        const bytes = yield* fs.readFile(registryPath);
        assert.isTrue(bytes.byteLength > 0);
        const entries = yield* fs.readDirectory(
          pathService.join(root, "browser", "runtime", "lib"),
        );
        assert.include(entries, "keeps.js");
        assert.notInclude(entries, "keeps.ts");

        // TypeScript source files inside the loaded trees are not served.
        const tsErr = yield* Effect.flip(
          fs.readFile(pathService.join(root, "browser", "runtime", "lib", "keeps.ts")),
        );
        assert.strictEqual(tsErr.reason._tag, "NotFound");
      }).pipe(Effect.provide(layer));
    }).pipe(Effect.provide(BunServices.layer)),
  );

  it.live(
    "live Bun server keeps answering and activates saves after its plugin copy is removed",
    () =>
      Effect.gen(function* () {
        const fs = yield* FileSystem.FileSystem;
        const pathService = yield* Path.Path;
        const root = yield* pluginRoot();
        const dir = yield* fs.makeTempDirectoryScoped({ prefix: "leaf-loaded-copy-" });
        const copy = pathService.join(dir, "copy");
        const stateHome = pathService.join(dir, "state");
        yield* fs.makeDirectory(copy);
        yield* fs.makeDirectory(stateHome);

        const env: Record<string, string | undefined> = {
          XDG_STATE_HOME: stateHome,
          CLAUDE_CODE_SESSION_ID: undefined,
          CODEX_THREAD_ID: undefined,
          PI_SESSION_ID: undefined,
          ANTIGRAVITY_CONVERSATION_ID: undefined,
          LEAF_SESSION_ID: undefined,
        };

        // Copy tracked plugin files (`bin`, `browser`, `packages`, `server`) into an
        // independent copy, just as a harness installs Leaf into a versioned cache dir.
        const listed = yield* runCommand("git", [
          "-C",
          root,
          "ls-files",
          "-z",
          "bin",
          "browser",
          "packages",
          "server",
        ]);
        assert.strictEqual(listed.exitCode, 0, listed.stderr);
        const tracked = listed.stdout.split("\0").filter((name) => name.length > 0);
        assert.isTrue(tracked.length > 0);

        yield* Effect.forEach(
          tracked,
          Effect.fnUntraced(function* (rel: string) {
            const src = pathService.join(root, rel);
            const dest = pathService.join(copy, rel);
            yield* fs.makeDirectory(pathService.dirname(dest), { recursive: true });
            yield* fs.copyFile(src, dest);
            const info = yield* fs.stat(src);
            yield* fs.chmod(dest, info.mode & 0o7777);
          }),
          { concurrency: 16, discard: true },
        );

        const page = pathService.join(dir, "reviews", "page");
        const writePage = (words: string) =>
          fs.writeFileString(
            pathService.join(page, "index.html"),
            '<!doctype html><html><head><title>Seeds</title><script type=module>' +
              'import {keeps} from "/runtime/lib/keeps.js";</script></head>' +
              `<body><p>${words}</p></body></html>`,
          );

        yield* runLeafJson(copy, env, "page", "init", page, "--package", "reading");
        const parentStat = yield* fs.stat(pathService.dirname(page));
        const copyStat = yield* fs.stat(copy);
        assert.strictEqual(parentStat.mode, copyStat.mode);

        yield* writePage("Two ways");

        const started = yield* Effect.acquireRelease(
          runLeafJson(copy, env, "server", "start", page, "--lifetime", "persistent"),
          () =>
            runCommand(pathService.join(root, "bin", "leaf"), ["server", "stop", page], {
              env,
            }).pipe(Effect.ignore),
        );
        const url = String(started["url"]);
        assert.isTrue(url.startsWith("http://"), url);

        // Remove the plugin copy out from under the running server.
        yield* fs.remove(copy, { recursive: true });
        assert.isFalse(yield* fs.exists(copy));

        // Open the page for the first time after the copy is gone.
        const opened = yield* Effect.promise(() =>
          fetch(url, { headers: { Accept: "text/html" } }),
        );
        assert.strictEqual(opened.status, 200);
        const cookieHeader = opened.headers
          .getSetCookie()
          .map((raw) => raw.split(";", 1)[0]!)
          .join("; ");
        const html = yield* Effect.promise(() => opened.text());
        assert.include(html, "Two ways");

        const stateUrl = new URL("/api/state", url).toString();
        const fetchState = () =>
          Effect.promise(async () => {
            const res = await fetch(stateUrl, {
              headers: cookieHeader ? { Cookie: cookieHeader } : {},
            });
            assert.strictEqual(res.status, 200);
            return (await res.json()) as { active: { revision: number } };
          });

        const before = (yield* fetchState()).active.revision;
        yield* writePage("Three ways");

        // Wait for the watcher / state read to activate the saved revision.
        let latest = before;
        for (let attempt = 0; attempt < 150; attempt++) {
          latest = (yield* fetchState()).active.revision;
          if (latest > before) break;
          yield* Effect.sleep(Duration.millis(50));
        }
        assert.isAbove(latest, before, "the save never went live");
      }).pipe(Effect.scoped, Effect.provide(BunServices.layer)),
  );
});
