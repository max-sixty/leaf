/**
 * Unit tests for `server/platform/fast-entry.ts` (Bun floor enforcement and
 * zero-Effect `--root` / `--version` fast paths).
 */
import { BunServices } from "@effect/platform-bun";
import { Effect, Path, Stream } from "effect";
import { ChildProcess, ChildProcessSpawner } from "effect/process";
import { describe, expect, it } from "vitest";
import { pluginRoot } from "../storage/files";
import { bunFloorError, bunMeetsFloor } from "./fast-entry";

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

  it("refuses below-floor Bun with exit 127 or Codex SessionStart systemMessage", async () => {
    await Effect.runPromise(
      Effect.scoped(
        Effect.gen(function* () {
          const pathService = yield* Path.Path;
          const spawner = yield* ChildProcessSpawner.ChildProcessSpawner;
          const root = yield* pluginRoot();
          const modPath = pathService.join(root, "server", "platform", "fast-entry.ts");

          const runCheck = (
            argsLiteral: string,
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
                    [
                      "--no-install",
                      "--no-env-file",
                      "--config=/dev/null",
                      "-e",
                      `import { enforceBunFloor } from ${JSON.stringify(modPath)}; enforceBunFloor(${argsLiteral}, "1.3.5");`,
                    ],
                    {
                      stdin:
                        stdin !== undefined
                          ? Stream.make(new TextEncoder().encode(stdin))
                          : "ignore",
                      stdout: "pipe",
                      stderr: "pipe",
                    },
                  ),
                );
                const [stdout, stderr, code] = yield* Effect.all([
                  Stream.mkString(Stream.decodeText(handle.stdout)),
                  Stream.mkString(Stream.decodeText(handle.stderr)),
                  handle.exitCode,
                ]);
                return { code: Number(code), stdout, stderr };
              }),
            ).pipe(Effect.orDie);

          const cli = yield* runCheck('["--version"]');
          expect(cli.code).toBe(127);
          expect(cli.stdout).toBe("");
          expect(cli.stderr).toContain("found 1.3.5");
          expect(cli.stderr).toContain("bun upgrade");

          const codex = yield* runCheck(
            '["hook", "--harness", "codex"]',
            JSON.stringify({ hook_event_name: "SessionStart", session_id: "s1" }),
          );
          expect(codex.code).toBe(0);
          expect(codex.stderr).toBe("");
          expect(JSON.parse(codex.stdout)).toEqual({
            systemMessage:
              "Leaf needs bun >= 1.4.5, found 1.3.5. Upgrade it with: bun upgrade",
          });
        }),
      ).pipe(Effect.provide(BunServices.layer)),
    );
  });
});
