import { BunServices } from "@effect/platform-bun";
import { assert, describe, it } from "@effect/vitest";
import { ConfigProvider, Effect, PlatformError } from "effect";
import { Command } from "effect/cli";
import * as net from "node:net";
import * as os from "node:os";
import { runLeafCommand } from "./cli-presenter";
import { FileLockError } from "./file-lock";
import { RefusedError, errorMessage } from "./refusals";
import { sandboxRefusal, sandboxRemedy } from "./sandbox";

const withEnv = (env: Record<string, string>) =>
  ConfigProvider.layer(ConfigProvider.fromEnv({ env }));

const makePlatformOsError = (code: string, message: string) => {
  const cause = Object.assign(new Error(message), { code });
  return PlatformError.systemError({
    _tag: "PermissionDenied",
    module: "FileSystem",
    method: "makeDirectory",
    pathOrDescriptor: "/tmp/denied",
    cause,
  });
};

describe("platform/sandbox", () => {
  it.live(
    "words EPERM and EROFS with the active harness sandbox remedy and ignores other OS errors",
    () =>
      Effect.gen(function* () {
        const eperm = makePlatformOsError(
          "EPERM",
          "EPERM: operation not permitted, mkdir '/tmp/denied'",
        );
        const erofs = makePlatformOsError(
          "EROFS",
          "EROFS: read-only file system, mkdir '/tmp/denied'",
        );
        const eacces = makePlatformOsError(
          "EACCES",
          "EACCES: permission denied, mkdir '/tmp/denied'",
        );

        // No sandbox variable -> undefined even for EPERM.
        assert.isUndefined(
          yield* sandboxRefusal(eperm).pipe(Effect.provide(withEnv({}))),
        );

        // Claude Code SANDBOX_RUNTIME
        const claude = yield* sandboxRefusal(eperm).pipe(
          Effect.provide(withEnv({ SANDBOX_RUNTIME: "1" })),
        );
        assert.isDefined(claude);
        assert.include(claude!, "EPERM: operation not permitted");
        assert.include(claude!, "(SANDBOX_RUNTIME=1), so it needs Leaf's hooks");
        assert.include(claude!, "skills/leaf/references/harnesses.md");

        // Where Leaf's hooks serve this session, and where they serve the one around it.
        for (const [CLAUDE_PID, remedy] of [
          ["7", "so rerun it as a Bash command"],
          ["8", "so it needs Leaf's hooks"],
        ] as const) {
          const worded = yield* sandboxRefusal(eperm).pipe(
            Effect.provide(
              withEnv({
                SANDBOX_RUNTIME: "1",
                LEAF_RAN: "/tmp/leaf-ran-s",
                LEAF_DELIVERS: "7",
                CLAUDE_PID,
              }),
            ),
          );
          assert.include(worded!, remedy);
        }

        // Codex sandbox on EROFS
        const codex = yield* sandboxRefusal(erofs).pipe(
          Effect.provide(withEnv({ CODEX_SANDBOX_NETWORK_DISABLED: "1" })),
        );
        assert.isDefined(codex);
        assert.include(codex!, "EROFS: read-only file system");
        assert.include(
          codex!,
          "(CODEX_SANDBOX_NETWORK_DISABLED=1), so rerun it with the `run` tool of the `leaf` MCP server",
        );

        // Regular Unix EACCES is not treated as a sandbox refusal.
        assert.isUndefined(
          yield* sandboxRefusal(eacces).pipe(
            Effect.provide(withEnv({ SANDBOX_RUNTIME: "1" })),
          ),
        );

        // RefusedError caused by FileLockError(EPERM) keeps the refusal's reason + appends remedy.
        const lockRefusal = new RefusedError({
          reason: "open(/tmp/denied): EPERM",
          cause: new FileLockError({
            path: "/tmp/denied",
            operation: "open",
            errno: os.constants.errno.EPERM,
            message: "open(/tmp/denied): EPERM",
            cause: Object.assign(new Error("EPERM"), { code: "EPERM" }),
          }),
        });
        const lockWorded = yield* sandboxRefusal(lockRefusal).pipe(
          Effect.provide(withEnv({ CODEX_SANDBOX: "seatbelt" })),
        );
        assert.isDefined(lockWorded);
        assert.include(lockWorded!, "open(/tmp/denied): EPERM");
        assert.include(lockWorded!, "(CODEX_SANDBOX=seatbelt)");
      }).pipe(Effect.provide(BunServices.layer)),
  );

  it.live(
    "probes ANTIGRAVITY_LS_ADDRESS and only reports a sandbox when loopback TCP fails",
    () =>
      Effect.gen(function* () {
        const server = net.createServer();
        const port = yield* Effect.callback<number>((resume) => {
          server.listen(0, "127.0.0.1", () => {
            const addr = server.address();
            resume(
              Effect.succeed(typeof addr === "object" && addr !== null ? addr.port : 0),
            );
          });
        });

        try {
          // Reachable Language Server -> not sandboxed.
          const reachable = yield* sandboxRemedy.pipe(
            Effect.provide(
              withEnv({
                ANTIGRAVITY_AGENT: "1",
                ANTIGRAVITY_LS_ADDRESS: `127.0.0.1:${port}`,
              }),
            ),
          );
          assert.isUndefined(reachable);
        } finally {
          // `probeTcpConnect` destroys its client socket on connect, so `server.close`
          // finishes immediately instead of hanging on an open TCP connection.
          yield* Effect.callback<void>((resume) => {
            server.close(() => resume(Effect.void));
          }).pipe(
            Effect.timeoutOrElse({
              duration: "2 seconds",
              orElse: () => Effect.die("server.close hung on leaked socket"),
            }),
          );
        }

        // Now that the server is closed, connection fails -> Antigravity sandbox remedy.
        const unreachable = yield* sandboxRemedy.pipe(
          Effect.provide(
            withEnv({
              ANTIGRAVITY_AGENT: "1",
              ANTIGRAVITY_LS_ADDRESS: `127.0.0.1:${port}`,
            }),
          ),
        );
        assert.isDefined(unreachable);
        assert.include(unreachable!, `cannot reach Antigravity at 127.0.0.1:${port}`);
        assert.include(unreachable!, "`BypassSandbox: true` on `run_command`");

        // Dual-stack `localhost` connect failure raises an AggregateError whose
        // top-level `.message` is empty; the refusal still names the reason.
        const localhostUnreachable = yield* sandboxRemedy.pipe(
          Effect.provide(
            withEnv({
              ANTIGRAVITY_AGENT: "1",
              ANTIGRAVITY_LS_ADDRESS: `localhost:${port}`,
            }),
          ),
        );
        assert.isDefined(localhostUnreachable);
        assert.include(
          localhostUnreachable!,
          `cannot reach Antigravity at localhost:${port} (`,
        );
        assert.notInclude(localhostUnreachable!, "()");
        assert.include(localhostUnreachable!, "ECONNREFUSED");
        assert.strictEqual(
          errorMessage(
            new AggregateError(
              [
                new Error("connect EPERM ::1:1"),
                new Error("connect EPERM 127.0.0.1:1"),
              ],
              "",
            ),
          ),
          "connect EPERM ::1:1; connect EPERM 127.0.0.1:1",
        );
        assert.strictEqual(
          errorMessage(Object.assign(new Error(""), { code: "EPERM" })),
          "EPERM",
        );

        // Bracketed IPv6 literal (`[::1]:port`) connects cleanly when reachable.
        const v6Server = net.createServer();
        const v6Port = yield* Effect.callback<number>((resume) => {
          v6Server.once("error", (err) => resume(Effect.die(err)));
          v6Server.listen(0, "::1", () => {
            const addr = v6Server.address();
            resume(
              Effect.succeed(typeof addr === "object" && addr !== null ? addr.port : 0),
            );
          });
        });
        try {
          const v6Reachable = yield* sandboxRemedy.pipe(
            Effect.provide(
              withEnv({
                ANTIGRAVITY_AGENT: "1",
                ANTIGRAVITY_LS_ADDRESS: `[::1]:${v6Port}`,
              }),
            ),
          );
          assert.isUndefined(v6Reachable);
        } finally {
          yield* Effect.callback<void>((resume) => {
            v6Server.close(() => resume(Effect.void));
          });
        }
      }).pipe(Effect.provide(BunServices.layer)),
  );

  it.live(
    "runLeafCommand turns a sandbox-denied PlatformError into a clean JSON refusal",
    () =>
      Effect.gen(function* () {
        const stdout: Array<string> = [];
        const stderr: Array<string> = [];
        const cmd = Command.make("write-demo", {}, () =>
          Effect.fail(
            makePlatformOsError(
              "EPERM",
              "EPERM: operation not permitted, mkdir '/tmp/denied'",
            ),
          ),
        );
        const res = yield* runLeafCommand(cmd, [], {
          stderrApart: true,
          writeStdout: (line) => Effect.sync(() => void stdout.push(line)),
          writeStderr: (line) => Effect.sync(() => void stderr.push(line)),
        }).pipe(Effect.provide(withEnv({ SANDBOX_RUNTIME: "1" })));

        assert.strictEqual(res.exitCode, 1);
        assert.strictEqual(stdout.length, 1);
        const parsed = JSON.parse(stdout[0]!) as {
          error: string;
          findings: Array<unknown>;
        };
        assert.deepStrictEqual(parsed.findings, []);
        assert.include(parsed.error, "EPERM: operation not permitted");
        assert.include(parsed.error, "(SANDBOX_RUNTIME=1), so it needs Leaf's hooks");
        assert.strictEqual(stderr.length, 1);
        assert.include(stderr[0]!, "leaf: EPERM: operation not permitted");
      }).pipe(Effect.provide(BunServices.layer)),
  );
});
