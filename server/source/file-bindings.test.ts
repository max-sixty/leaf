import { BunServices } from "@effect/platform-bun";
import { ConfigProvider, Effect, FileSystem, Layer, Path } from "effect";
import { describe, expect, it } from "vitest";
import { FILE_BINDINGS_FILE } from "../storage/files";
import {
  FILE_BINDINGS_RECORD,
  FileBindingError,
  MAX_FILE_BYTES,
  boundFiles,
  boundPaths,
  buildFileSnapshot,
  grantedFiles,
  hostBindingsPath,
  labels,
  namedBindings,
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

          const files = yield* boundFiles(pageDir);
          expect(files["doc"]).toEqual({ label: "override.txt" });
          expect(files["ungranted"]).toBeUndefined();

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

        const dirErr = yield* readBound(pageDir, dirPath, "subdir").pipe(
          Effect.flip,
        );
        expect(dirErr.message).toContain("regular file");

        const binErr = yield* readBound(pageDir, binPath, "bin.dat").pipe(
          Effect.flip,
        );
        expect(binErr.message).toContain("binary");

        const bigErr = yield* readBound(pageDir, bigPath, "big.txt").pipe(
          Effect.flip,
        );
        expect(bigErr.message).toContain("exceeds");
      }),
    );
  });
});
