import { BunServices } from "@effect/platform-bun";
import { ConfigProvider, Effect, FileSystem, Layer, Path } from "effect";
import { describe, expect, it } from "vitest";
import { fileCtimeMs } from "../platform/fs-ops";
import { FILE_BINDINGS_FILE, fileStamp } from "../storage/files";
import {
  FILE_BINDINGS_RECORD,
  FileBindingError,
  MAX_FILE_BYTES,
  boundPaths,
  buildFileSnapshot,
  grantedFiles,
  hostBindingsPath,
  labels,
  namedBindings,
  observedFile,
  readBound,
} from "./file-bindings";

const runScoped = <A, E>(
  effect: Effect.Effect<
    A,
    E,
    FileSystem.FileSystem | Path.Path | import("effect/Scope").Scope
  >,
  env: Record<string, string> = {},
) =>
  Effect.runPromise(
    Effect.scoped(effect).pipe(
      Effect.provide(
        Layer.mergeAll(
          BunServices.layer,
          ConfigProvider.layer(ConfigProvider.fromEnvRecord(env)),
        ),
      ),
    ),
  );

describe("source/file-bindings", () => {
  it("disambiguates colliding basenames in labels()", () => {
    const out = labels(
      new Map([
        ["a", "/repo/apps/web/config.ts"],
        ["b", "/repo/apps/api/config.ts"],
        ["c", "/repo/README.md"],
      ]),
    );
    expect(out.get("a")).toBe("apps/web/config.ts");
    expect(out.get("b")).toBe("apps/api/config.ts");
    expect(out.get("c")).toBe("README.md");

    // When only `/` is common, disambiguate with minimal unique trailing segments.
    const disambig = labels(
      new Map([
        ["x", "/alpha/web/config.ts"],
        ["y", "/beta/api/config.ts"],
      ]),
    );
    expect(disambig.get("x")).toBe("web/config.ts");
    expect(disambig.get("y")).toBe("api/config.ts");
  });

  it("reads page and host-grant bindings with host grants authorizing and overriding page entries", async () => {
    await runScoped(
      Effect.gen(function* () {
        const fs = yield* FileSystem.FileSystem;
        const pathService = yield* Path.Path;
        const root = yield* fs.realPath(
          yield* fs.makeTempDirectoryScoped({ prefix: "leaf-file-bindings-" }),
        );
        const stateHome = pathService.join(root, "state");
        const pageDir = pathService.join(root, "page");
        yield* fs.makeDirectory(pageDir, { recursive: true });

        const hostFile = pathService.join(root, "override.txt");
        const ungrantedFile = pathService.join(root, "ungranted space.txt");
        yield* fs.writeFileString(hostFile, "from host\n");
        yield* fs.writeFileString(ungrantedFile, "secret\n");

        const envLayer = ConfigProvider.layer(
          ConfigProvider.fromEnvRecord({ XDG_STATE_HOME: stateHome }),
        );

        yield* Effect.gen(function* () {
          yield* FILE_BINDINGS_RECORD.write(
            pathService.join(pageDir, FILE_BINDINGS_FILE),
            {
              bindings: {
                doc: hostFile,
                ungranted: ungrantedFile,
              },
            },
          );
          const hostPath = yield* hostBindingsPath(pageDir);
          yield* fs.makeDirectory(pathService.dirname(hostPath), {
            recursive: true,
          });
          yield* FILE_BINDINGS_RECORD.write(hostPath, {
            bindings: {
              doc: hostFile,
            },
          });

          const named = yield* namedBindings(pageDir);
          expect(named.get("doc")).toEqual({ path: hostFile, granted: true });
          expect(named.get("ungranted")).toEqual({
            path: ungrantedFile,
            granted: false,
          });

          const paths = yield* boundPaths(pageDir);
          expect(paths.get("doc")).toBe(hostFile);
          expect(paths.has("ungranted")).toBe(false);

          const granted = yield* grantedFiles(pageDir);
          expect(granted["doc"]).toEqual({
            path: hostFile,
            label: "override.txt",
          });
          expect(granted["ungranted"]?.error).toContain("leaf file bind");
          expect(granted["ungranted"]?.error).toContain(`'${ungrantedFile}'`);
        }).pipe(Effect.provide(envLayer));
      }),
    );
  });

  it("reads regular UTF-8 files cleanly and refuses missing, symlink, directory, binary, and oversized files", async () => {
    await runScoped(
      Effect.gen(function* () {
        const fs = yield* FileSystem.FileSystem;
        const pathService = yield* Path.Path;
        const root = yield* fs.realPath(
          yield* fs.makeTempDirectoryScoped({ prefix: "leaf-file-read-" }),
        );
        const pageDir = pathService.join(root, "page");
        yield* fs.makeDirectory(pageDir, { recursive: true });

        const textPath = pathService.join(root, "hello.txt");
        const binPath = pathService.join(root, "bin.dat");
        const linkPath = pathService.join(root, "link.txt");
        const bigPath = pathService.join(root, "big.txt");
        const dirPath = pathService.join(root, "subdir");

        yield* fs.writeFileString(textPath, "hello\r\nworld\r\n");
        yield* fs.writeFile(binPath, Uint8Array.from([0x68, 0x69, 0x00, 0x21]));
        yield* fs.symlink(textPath, linkPath);
        yield* fs.writeFile(bigPath, new Uint8Array(MAX_FILE_BYTES + 1).fill(0x61));
        yield* fs.makeDirectory(dirPath);

        const ok = yield* readBound(pageDir, textPath, "hello.txt");
        expect(ok.snapshot.label).toBe("hello.txt");
        expect(ok.snapshot.text).toBe("hello\nworld\n");
        expect(ok.snapshot.revision).toMatch(/^[a-f0-9]{64}$/);

        const snap = buildFileSnapshot(
          pageDir,
          textPath,
          new TextEncoder().encode("hello\r\nworld\r\n"),
          "hello.txt",
        );
        expect(snap instanceof FileBindingError).toBe(false);

        const missingErr = yield* readBound(
          pageDir,
          pathService.join(root, "absent.txt"),
          "absent.txt",
        ).pipe(Effect.flip);
        expect(missingErr.message).toContain("Could not access");

        const symErr = yield* readBound(pageDir, linkPath, "link.txt").pipe(
          Effect.flip,
        );
        expect(symErr.message).toContain("symlink");

        const dirErr = yield* readBound(pageDir, dirPath, "subdir").pipe(Effect.flip);
        expect(dirErr.message).toContain("regular file");

        const binErr = yield* readBound(pageDir, binPath, "bin.dat").pipe(Effect.flip);
        expect(binErr.message).toContain("binary");

        const bigErr = yield* readBound(pageDir, bigPath, "big.txt").pipe(Effect.flip);
        expect(bigErr.message).toContain("exceeds");
      }),
    );
  });

  it("changes observedFile when a bound file is rewritten at the same length with its mtime restored", async () => {
    await runScoped(
      Effect.gen(function* () {
        const fs = yield* FileSystem.FileSystem;
        const pathService = yield* Path.Path;
        const root = yield* fs.realPath(
          yield* fs.makeTempDirectoryScoped({ prefix: "leaf-file-observed-ctime-" }),
        );
        const target = pathService.join(root, "note.txt");
        const probe = pathService.join(root, "tick.txt");
        const fixedMtime = 1_700_000_000;

        yield* fs.writeFileString(target, "alpha\n");
        yield* fs.utimes(target, fixedMtime, fixedMtime);
        const before = yield* observedFile(target);
        const beforeStamp = yield* fileStamp(target);
        const beforeCtime = yield* fileCtimeMs(target);
        expect(beforeCtime).toBeDefined();

        // Wait for one filesystem timestamp tick so restoring mtime still moves ctimeMs
        // on coarse-tick Linux filesystems.
        let tickCtime = beforeCtime!;
        while (tickCtime <= beforeCtime!) {
          yield* fs.writeFileString(probe, "x");
          tickCtime = (yield* fileCtimeMs(probe)) ?? tickCtime;
          if (tickCtime <= beforeCtime!) {
            yield* Effect.sleep("2 millis");
          }
        }

        yield* fs.writeFileString(target, "omega\n");
        yield* fs.utimes(target, fixedMtime, fixedMtime);
        const afterInfo = yield* fs.stat(target);
        const after = yield* observedFile(target);
        const afterStamp = yield* fileStamp(target);

        expect(
          afterInfo.mtime._tag === "Some" ? afterInfo.mtime.value.getTime() : -1,
        ).toBe(fixedMtime * 1000);
        expect(afterStamp).not.toBe(beforeStamp);
        expect(after).not.toBe(before);
      }),
    );
  });

  it("changes observedFile across rapid same-millisecond rewrites", async () => {
    await runScoped(
      Effect.gen(function* () {
        const fs = yield* FileSystem.FileSystem;
        const pathService = yield* Path.Path;
        const root = yield* fs.realPath(
          yield* fs.makeTempDirectoryScoped({ prefix: "leaf-file-observed-subms-" }),
        );
        const target = pathService.join(root, "note.txt");

        const mtimePart = (s: string | null) => s?.split(":").slice(0, 5).join(":");
        yield* fs.writeFileString(target, "v0000\n");
        let prevStamp = yield* fileStamp(target);
        let prevCtime = yield* fileCtimeMs(target);
        let prevObserved = yield* observedFile(target);
        let caughtSameMs = false;

        for (let i = 1; i <= 100 && !caughtSameMs; i++) {
          yield* fs.writeFileString(target, `v${String(i).padStart(4, "0")}\n`);
          const stamp = yield* fileStamp(target);
          const ctime = yield* fileCtimeMs(target);
          const observed = yield* observedFile(target);
          if (ctime !== prevCtime) {
            expect(observed).not.toBe(prevObserved);
            if (mtimePart(stamp) === mtimePart(prevStamp)) {
              caughtSameMs = true;
            }
          }
          prevStamp = stamp;
          prevCtime = ctime;
          prevObserved = observed;
        }

        expect(prevObserved).toBe(`${prevStamp}:1`);
      }),
    );
  });

  it("returns fallback stamps in observedFile for missing, symlink, directory, and empty paths", async () => {
    await runScoped(
      Effect.gen(function* () {
        const fs = yield* FileSystem.FileSystem;
        const pathService = yield* Path.Path;
        const root = yield* fs.realPath(
          yield* fs.makeTempDirectoryScoped({ prefix: "leaf-file-observed-fallback-" }),
        );
        const target = pathService.join(root, "real.txt");
        const empty = pathService.join(root, "empty.txt");
        const link = pathService.join(root, "link.txt");
        const dir = pathService.join(root, "subdir");
        const missing = pathService.join(root, "absent.txt");

        yield* fs.writeFileString(target, "hello\n");
        yield* fs.writeFileString(empty, "");
        yield* fs.symlink(target, link);
        yield* fs.makeDirectory(dir);

        expect(yield* observedFile(missing)).toBe("-:0");
        expect(yield* observedFile(link)).toBe(`${yield* fileStamp(link)}:0`);
        expect(yield* observedFile(dir)).toBe(`${yield* fileStamp(dir)}:1`);
        expect(yield* observedFile(empty)).toMatch(/^F:0:\d+:\d+:\d+:\d+(?:\.\d+)?:1$/);
      }),
    );
  });
});
