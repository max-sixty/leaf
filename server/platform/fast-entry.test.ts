/**
 * Unit tests for `server/platform/fast-entry.ts` (Bun floor enforcement,
 * dual-bun PATH fallback, and zero-Effect `--root` / `--version` fast paths).
 */
import { BunServices } from "@effect/platform-bun";
import { Effect, FileSystem, Path, Stream } from "effect";
import { ChildProcess, ChildProcessSpawner } from "effect/process";
import { describe, expect, it } from "vitest";
import { pluginRoot } from "../storage/files";
import { bunFloorError, bunMeetsFloor, findQualifyingBun } from "./fast-entry";

describe("server/platform/fast-entry", () => {
  it("enforces Bun >= 1.4.5 and formats upgrade errors cleanly", () => {
    expect(bunMeetsFloor("1.4.5")).toBe(true);
    expect(bunMeetsFloor("1.4.10")).toBe(true);
    expect(bunMeetsFloor("1.5.0")).toBe(true);
    expect(bunMeetsFloor("2.0.0")).toBe(true);
    expect(bunMeetsFloor("1.4.4")).toBe(false);
    expect(bunMeetsFloor("1.3.5")).toBe(false);
    expect(bunMeetsFloor("0.9.9")).toBe(false);
    expect(bunMeetsFloor("not-a-version")).toBe(false);

    expect(bunFloorError("1.4.5")).toBeUndefined();
    expect(bunFloorError("1.3.5")).toBe(
      "Leaf needs bun >= 1.4.5, found 1.3.5. Upgrade it with: bun upgrade",
    );
    expect(bunFloorError("bad version!")).toContain("found unknown");
  });

  it("delegates to a qualifying bun on PATH or ~/.bun/bin when current Bun is below floor, and refuses when none qualify", async () => {
    await Effect.runPromise(
      Effect.scoped(
        Effect.gen(function* () {
          const fs = yield* FileSystem.FileSystem;
          const pathService = yield* Path.Path;
          const spawner = yield* ChildProcessSpawner.ChildProcessSpawner;
          const root = yield* pluginRoot();
          const modPath = pathService.join(root, "server", "platform", "fast-entry.ts");
          const dir = yield* fs.makeTempDirectoryScoped({ prefix: "leaf-fast-entry-" });

          const writeBunStub = (stubPath: string, version: string, body: string) =>
            Effect.gen(function* () {
              yield* fs.makeDirectory(pathService.dirname(stubPath), {
                recursive: true,
              });
              yield* fs.writeFileString(
                stubPath,
                `#!/bin/sh\ncase "$*" in *"--print Bun.version") echo "${version}"; exit 0 ;; esac\n${body}\n`,
              );
              yield* fs.chmod(stubPath, 0o755);
            });

          const oldDir = pathService.join(dir, "old-bin");
          const goodDir = pathService.join(dir, "good-bin");
          const emptyHome = pathService.join(dir, "empty-home");
          const goodHome = pathService.join(dir, "good-home");
          yield* fs.makeDirectory(emptyHome, { recursive: true });
          yield* writeBunStub(
            pathService.join(oldDir, "bun"),
            "1.2.0",
            'echo "old-bun" >&2; exit 9',
          );
          yield* writeBunStub(
            pathService.join(goodDir, "bun"),
            "1.4.5",
            'printf "DELEGATED:%s\\n" "$*"; exit 7',
          );
          yield* writeBunStub(
            pathService.join(goodHome, ".bun", "bin", "bun"),
            "1.5.0",
            'printf "HOME_DELEGATED:%s\\n" "$*"; exit 0',
          );

          // Direct unit check on findQualifyingBun: skips older stub and finds qualifying later bun,
          // including on canonical non-symlink paths where realpath(cand) === cand (Linux /tmp, ~/.bun/bin).
          const realDir = yield* fs.realPath(dir);
          const realOldDir = pathService.join(realDir, "old-bin");
          const realGoodDir = pathService.join(realDir, "good-bin");
          const realEmptyHome = pathService.join(realDir, "empty-home");
          const realGoodHome = pathService.join(realDir, "good-home");
          expect(
            findQualifyingBun(
              { PATH: `${oldDir}:${goodDir}`, HOME: emptyHome },
              pathService.join(oldDir, "bun"),
            ),
          ).toBe(pathService.join(goodDir, "bun"));
          expect(
            findQualifyingBun(
              { PATH: `${realOldDir}:${realGoodDir}`, HOME: realEmptyHome },
              pathService.join(realOldDir, "bun"),
            ),
          ).toBe(pathService.join(realGoodDir, "bun"));
          expect(
            findQualifyingBun(
              { PATH: realOldDir, HOME: realGoodHome },
              pathService.join(realOldDir, "bun"),
            ),
          ).toBe(pathService.join(realGoodHome, ".bun", "bin", "bun"));
          expect(
            findQualifyingBun(
              { PATH: oldDir, HOME: goodHome },
              pathService.join(oldDir, "bun"),
            ),
          ).toBe(pathService.join(goodHome, ".bun", "bin", "bun"));
          expect(
            findQualifyingBun(
              { PATH: oldDir, HOME: emptyHome },
              pathService.join(oldDir, "bun"),
            ),
          ).toBeUndefined();

          const runCheck = (
            code: string,
            env: Record<string, string>,
            stdin?: string,
          ): Effect.Effect<{
            readonly code: number;
            readonly stdout: string;
            readonly stderr: string;
          }> =>
            Effect.scoped(
              Effect.gen(function* () {
                const handle = yield* spawner.spawn(
                  ChildProcess.make(
                    process.execPath,
                    ["--no-install", "--no-env-file", "--config=/dev/null", "-e", code],
                    {
                      env,
                      extendEnv: false,
                      stdin:
                        stdin !== undefined
                          ? Stream.make(new TextEncoder().encode(stdin))
                          : "ignore",
                      stdout: "pipe",
                      stderr: "pipe",
                    },
                  ),
                );
                const [stdout, stderr, exitCode] = yield* Effect.all([
                  Stream.mkString(Stream.decodeText(handle.stdout)),
                  Stream.mkString(Stream.decodeText(handle.stderr)),
                  handle.exitCode,
                ]);
                return { code: Number(exitCode), stdout, stderr };
              }),
            ).pipe(Effect.orDie);

          // 1. No alternate qualifying bun -> refuses with exit 127 (or Codex SessionStart JSON).
          const cli = yield* runCheck(
            `import { enforceBunFloor } from ${JSON.stringify(modPath)}; enforceBunFloor(["--version"], "1.3.5");`,
            { PATH: oldDir, HOME: emptyHome },
          );
          expect(cli.code).toBe(127);
          expect(cli.stdout).toBe("");
          expect(cli.stderr).toContain("found 1.3.5");
          expect(cli.stderr).toContain("bun upgrade");

          const codex = yield* runCheck(
            `import { enforceBunFloor } from ${JSON.stringify(modPath)}; enforceBunFloor(["hook", "--harness", "codex"], "1.3.5");`,
            { PATH: oldDir, HOME: emptyHome },
            JSON.stringify({ hook_event_name: "SessionStart", session_id: "s1" }),
          );
          expect(codex.code).toBe(0);
          expect(codex.stderr).toBe("");
          expect(JSON.parse(codex.stdout)).toEqual({
            systemMessage:
              "Leaf needs bun >= 1.4.5, found 1.3.5. Upgrade it with: bun upgrade",
          });

          // 2. Alternate bun >= 1.4.5 later on PATH -> delegates execution and inherits stdout + exitCode.
          const delegatedPath = yield* runCheck(
            `import { enforceBunFloor } from ${JSON.stringify(modPath)}; enforceBunFloor(["--version"], "1.3.5", { delegateArgs: ["server/main.ts", "--version"] });`,
            { PATH: `${oldDir}:${goodDir}`, HOME: emptyHome },
          );
          expect(delegatedPath.code).toBe(7);
          expect(delegatedPath.stdout).toBe("DELEGATED:server/main.ts --version\n");
          expect(delegatedPath.stderr).toBe("");

          // 3. Alternate bun >= 1.4.5 in $HOME/.bun/bin -> delegates cleanly.
          const delegatedHome = yield* runCheck(
            `import { enforceBunFloor } from ${JSON.stringify(modPath)}; enforceBunFloor(["--root"], "1.3.5", { delegateArgs: ["server/main.ts", "--root"] });`,
            { PATH: oldDir, HOME: goodHome },
          );
          expect(delegatedHome.code).toBe(0);
          expect(delegatedHome.stdout).toBe("HOME_DELEGATED:server/main.ts --root\n");
          expect(delegatedHome.stderr).toBe("");
        }),
      ).pipe(Effect.provide(BunServices.layer)),
    );
  });
});
