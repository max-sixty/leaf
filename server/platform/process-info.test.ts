import { BunServices } from "@effect/platform-bun";
import { assert, describe, it } from "@effect/vitest";
import { Effect, FileSystem, Layer, Path, PlatformError } from "effect";
import { ChildProcess, ChildProcessSpawner } from "effect/process";
import * as fs from "node:fs";
import * as path from "node:path";
import { LINUX_ERRNO, Posix } from "./posix";
import {
  parseDarwinProcArgs2,
  parseLinuxCmdline,
  parseLinuxProcStat,
  parseLinuxRealUid,
  ProcessInfo,
} from "./process-info";

const LiveLayer = ProcessInfo.layer.pipe(Layer.provideMerge(BunServices.layer));

describe("ProcessInfo", () => {
  it.live("inspects self, parent, and ancestry on the live host", () =>
    Effect.gen(function* () {
      const proc = yield* ProcessInfo;

      assert.isTrue(yield* proc.pidAlive(process.pid));
      assert.isTrue(yield* proc.pidAlive(process.ppid));

      const selfInfo = yield* proc.processInfo(process.pid);
      assert.isDefined(selfInfo);
      assert.strictEqual(selfInfo!.ppid, process.ppid);
      assert.isTrue(selfInfo!.name.length > 0);

      const selfArgv = yield* proc.processArgv(process.pid);
      assert.isDefined(selfArgv);
      assert.isTrue(selfArgv!.length >= 1);

      const chain = yield* proc.ancestry();
      assert.isTrue(chain.length >= 2);
      assert.strictEqual(chain[0]!.pid, process.pid);
      assert.strictEqual(chain[1]!.pid, process.ppid);
    }).pipe(Effect.provide(LiveLayer)),
  );

  it.live(
    "reads custom argv flags (--print, --input-format=stream-json, app-server, empty arg) from a spawned child",
    () =>
      Effect.gen(function* () {
        const proc = yield* ProcessInfo;
        const spawner = yield* ChildProcessSpawner.ChildProcessSpawner;

        const customFlags = ["--print", "--input-format=stream-json", "app-server", ""];
        const handle = yield* spawner.spawn(
          ChildProcess.make(
            process.execPath,
            [
              "-e",
              "console.log('READY'); await Bun.sleep(60000);",
              "--",
              ...customFlags,
            ],
            { stdin: "ignore", stderr: "ignore" },
          ),
        );

        // Wait briefly for child exec to complete (so argv reflects bun, not fork).
        yield* Effect.sleep("50 millis");

        const childPid = Number(handle.pid);
        assert.isTrue(yield* proc.pidAlive(childPid));

        const info = yield* proc.processInfo(childPid);
        assert.isDefined(info);
        assert.strictEqual(info!.ppid, process.pid);

        const argv = yield* proc.processArgv(childPid);
        assert.isDefined(argv);
        assert.include(argv!, "--print");
        assert.include(argv!, "--input-format=stream-json");
        assert.include(argv!, "app-server");
        assert.strictEqual(argv![argv!.length - 1], "");
      }).pipe(Effect.scoped, Effect.provide(LiveLayer)),
  );

  it.live("reports dead, invalid, and root PIDs cleanly", () =>
    Effect.gen(function* () {
      const proc = yield* ProcessInfo;
      const spawner = yield* ChildProcessSpawner.ChildProcessSpawner;

      // Spawn a process and wait for it to exit so we have a freshly dead PID.
      const deadPid = yield* Effect.scoped(
        Effect.gen(function* () {
          const handle = yield* spawner.spawn(
            ChildProcess.make(process.execPath, ["-e", "process.exit(0)"], {
              stdin: "ignore",
              stdout: "ignore",
              stderr: "ignore",
            }),
          );
          yield* handle.exitCode;
          return Number(handle.pid);
        }),
      );

      assert.isFalse(yield* proc.pidAlive(deadPid));
      assert.isUndefined(yield* proc.processInfo(deadPid));
      assert.isUndefined(yield* proc.processArgv(deadPid));

      // Invalid PIDs must never call kill(0, 0) or kill(-1, 0).
      assert.isFalse(yield* proc.pidAlive(0));
      assert.isFalse(yield* proc.pidAlive(-1));
      assert.isUndefined(yield* proc.processInfo(0));
      assert.isUndefined(yield* proc.processArgv(-5));

      // Root PID 1 is not owned by an unprivileged user (EPERM must NOT read as alive).
      if (process.getuid && process.getuid() !== 0) {
        assert.isFalse(yield* proc.pidAlive(1));
      }
    }).pipe(Effect.provide(LiveLayer)),
  );

  it.live("distinguishes macOS Seatbelt EPERM on own user PID from root PID 1", () =>
    Effect.gen(function* () {
      if (process.platform !== "darwin" || !fs.existsSync("/usr/bin/sandbox-exec")) {
        return;
      }
      const spawner = yield* ChildProcessSpawner.ChildProcessSpawner;
      const modulePath = path.resolve(import.meta.dirname, "process-info.ts");
      const probeScript = `
        import { Effect, Layer } from "effect";
        import { BunServices } from "@effect/platform-bun";
        import { ProcessInfo } from ${JSON.stringify(modulePath)};
        const live = ProcessInfo.layer.pipe(Layer.provideMerge(BunServices.layer));
        const out = await Effect.runPromise(Effect.gen(function*() {
          const proc = yield* ProcessInfo;
          return {
            parentAlive: yield* proc.pidAlive(process.ppid),
            rootAlive: yield* proc.pidAlive(1),
            selfArgvLen: ((yield* proc.processArgv(process.pid)) ?? []).length
          };
        }).pipe(Effect.provide(live)));
        console.log(JSON.stringify(out));
      `;
      const output = yield* spawner.string(
        ChildProcess.make("/usr/bin/sandbox-exec", [
          "-p",
          "(version 1)(allow default)(deny signal (target others))",
          process.execPath,
          "--no-install",
          "-e",
          probeScript,
        ]),
      );
      const parsed = JSON.parse(output.trim()) as {
        parentAlive: boolean;
        rootAlive: boolean;
        selfArgvLen: number;
      };
      assert.isTrue(parsed.parentAlive);
      assert.isFalse(parsed.rootAlive);
      assert.isTrue(parsed.selfArgvLen >= 1);
    }).pipe(Effect.provide(BunServices.layer)),
  );

  it.effect("parses Darwin KERN_PROCARGS2 and Linux /proc formats accurately", () =>
    Effect.sync(() => {
      // Build synthetic KERN_PROCARGS2 buffer: argc=4, exec_path, 3 padding NULs, 4 args incl. empty "".
      const enc = new TextEncoder();
      const parts = [
        new Uint8Array([4, 0, 0, 0]),
        enc.encode("/usr/local/bin/codex"),
        new Uint8Array([0, 0, 0, 0]),
        enc.encode("codex\0app-server\0\0--flag\0EXTRA_ENV=1\0"),
      ];
      const total = parts.reduce((acc, p) => acc + p.byteLength, 0);
      const buf = new Uint8Array(total);
      let pos = 0;
      for (const p of parts) {
        buf.set(p, pos);
        pos += p.byteLength;
      }
      assert.deepStrictEqual(parseDarwinProcArgs2(buf), [
        "codex",
        "app-server",
        "",
        "--flag",
      ]);

      // Linux /proc/<pid>/stat with spaces and ')' in comm.
      assert.deepStrictEqual(
        parseLinuxProcStat("1234 (my (weird) proc) S 987 1234 1234 0 -1"),
        { ppid: 987, name: "my (weird) proc" },
      );
      assert.strictEqual(
        parseLinuxRealUid("Name:\tcodex\nUid:\t1000\t1000\t1000\t1000\n"),
        1000,
      );
      assert.deepStrictEqual(
        parseLinuxCmdline(
          enc.encode("claude\0--print\0\0--input-format=stream-json\0"),
        ),
        ["claude", "--print", "", "--input-format=stream-json"],
      );
    }),
  );

  it.effect(
    "exercises ProcessInfo.layerLinuxNoDeps against mock /proc FileSystem",
    () => {
      const files: Record<string, string> = {
        "/proc/100/stat": "100 (very-long-execu) S 50 100 100 0 -1",
        "/proc/100/status": "Name:\tvery-long-execu\nUid:\t1000\t1000\t1000\t1000\n",
        "/proc/100/cmdline":
          "very-long-executable\0--print\0--input-format=stream-json\0",
        "/proc/50/stat": "50 (codex) S 1 50 50 0 -1",
        "/proc/50/status": "Name:\tcodex\nUid:\t1000\t1000\t1000\t1000\n",
        "/proc/50/cmdline": "codex\0app-server\0",
        "/proc/1/status": "Name:\tsystemd\nUid:\t0\t0\t0\t0\n",
      };
      const links: Record<string, string> = {
        "/proc/100/exe": "/opt/bin/very-long-executable (deleted)",
      };
      const notFound = (p: string) =>
        PlatformError.systemError({
          _tag: "NotFound",
          module: "FileSystem",
          method: "readFile",
          pathOrDescriptor: p,
        });

      const mockFs = FileSystem.layerNoop({
        readFileString: (p) =>
          p in files ? Effect.succeed(files[p]!) : Effect.fail(notFound(p)),
        readFile: (p) =>
          p in files
            ? Effect.succeed(new TextEncoder().encode(files[p]!))
            : Effect.fail(notFound(p)),
        readLink: (p) =>
          p in links ? Effect.succeed(links[p]!) : Effect.fail(notFound(p)),
      });

      const mockPosix = Layer.succeed(
        Posix,
        Posix.of({
          platform: "linux",
          errno: LINUX_ERRNO,
          flock: () => 0,
          kill: (pid) => {
            if (pid === 100) return 0;
            if (pid === 50 || pid === 1) return LINUX_ERRNO.EPERM;
            return LINUX_ERRNO.ESRCH;
          },
          getuid: () => 1000,
          pipeCloexec: Effect.die("unused"),
        }),
      );

      const linuxLayer = ProcessInfo.layerLinuxNoDeps.pipe(
        Layer.provide(Layer.mergeAll(mockPosix, mockFs, Path.layer)),
      );

      return Effect.gen(function* () {
        const proc = yield* ProcessInfo;
        assert.isTrue(yield* proc.pidAlive(100));
        assert.isTrue(yield* proc.pidAlive(50)); // EPERM with matching UID 1000
        assert.isFalse(yield* proc.pidAlive(1)); // EPERM with root UID 0
        assert.isFalse(yield* proc.pidAlive(999)); // ESRCH

        assert.deepStrictEqual(yield* proc.processInfo(100), {
          ppid: 50,
          name: "very-long-executable",
        });
        assert.deepStrictEqual(yield* proc.ancestry(100), [
          { pid: 100, name: "very-long-executable" },
          { pid: 50, name: "codex" },
        ]);
        assert.deepStrictEqual(yield* proc.processArgv(100), [
          "very-long-executable",
          "--print",
          "--input-format=stream-json",
        ]);
      }).pipe(Effect.provide(linuxLayer));
    },
  );
});
