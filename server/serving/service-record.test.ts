import { BunServices } from "@effect/platform-bun";
import { assert, describe, it } from "@effect/vitest";
import {
  ConfigProvider,
  Effect,
  FileSystem,
  Layer,
  Path,
} from "effect";
import { FileLock } from "../platform/file-lock";
import { Leases, SERVER_LOCK, SERVING_LOCK } from "../platform/leases";
import { RefusedError } from "../platform/refusals";
import { canonicalPath } from "../storage/files";
import { StateHome } from "../storage/state-home";
import {
  ACCESS,
  formatLinkCommand,
  isLoopback,
  PageServices,
  pageOrigin,
  pageRoot,
  pageUrl,
  PREVIEW,
  PREVIEW_FILE,
} from "./service-record";

const makeLayer = (env: Record<string, string | undefined>) => {
  const envLayer = ConfigProvider.layer(ConfigProvider.fromEnvRecord(env));
  const infra = Layer.mergeAll(
    StateHome.layer.pipe(Layer.provide(envLayer)),
    FileLock.layer,
    Leases.layer,
    envLayer,
  );
  return PageServices.layer.pipe(
    Layer.provideMerge(infra),
    Layer.provideMerge(BunServices.layer),
  );
};

describe("serving/service-record", () => {
  it("recognizes IPv4, IPv6, and IPv4-mapped loopback addresses and formats URLs/link commands", () => {
    assert.isTrue(isLoopback("127.0.0.1"));
    assert.isTrue(isLoopback("127.0.1.5"));
    assert.isTrue(isLoopback("::1"));
    assert.isTrue(isLoopback("::ffff:127.0.0.1"));
    assert.isFalse(isLoopback("localhost"));
    assert.isFalse(isLoopback("192.168.1.1"));
    assert.isFalse(isLoopback("2001:db8::1"));

    assert.strictEqual(pageOrigin("127.0.0.1", 8080), "http://127.0.0.1:8080");
    assert.strictEqual(pageOrigin("::1", 8080), "http://[::1]:8080");
    assert.strictEqual(
      pageUrl("/tmp/p", "127.0.0.1", 8080, "tok"),
      `http://127.0.0.1:8080${pageRoot("/tmp/p", "tok")}/?t=tok`,
    );
    assert.strictEqual(
      formatLinkCommand(
        "devbox",
        8123,
        "/Users/demo/.local/state/leaf/access@1.json",
        "/Users/demo",
      ),
      'jq -r \'"http://devbox:8123/?t=" + .token\' ~/.local/state/leaf/access@1.json',
    );
    assert.strictEqual(
      formatLinkCommand("devbox", 8123, "/tmp/my state/access@1.json", "/Users/demo"),
      "jq -r '\"http://devbox:8123/?t=\" + .token' '/tmp/my state/access@1.json'",
    );
  });

  it.live(
    "mints one 0o600 access@1.json token under concurrent callers without minting on readHostKey",
    () =>
      Effect.gen(function* () {
        const fs = yield* FileSystem.FileSystem;
        const pathService = yield* Path.Path;
        const dir = yield* fs.makeTempDirectoryScoped({ prefix: "leaf-svc-key-" });

        yield* Effect.gen(function* () {
          const services = yield* PageServices;
          const home = yield* StateHome;
          const accessFile = ACCESS.file(home.accessPath, pathService);

          assert.isUndefined(yield* services.readHostKey);
          assert.isFalse(yield* fs.exists(accessFile));

          const tokens = yield* Effect.all(
            Array.from({ length: 8 }, () => services.hostKey),
            { concurrency: "unbounded" },
          );
          const unique = new Set(tokens);
          assert.strictEqual(unique.size, 1);
          assert.strictEqual(yield* services.readHostKey, tokens[0]);

          const st = yield* fs.stat(accessFile);
          assert.strictEqual(st.mode & 0o7777, 0o600);
          assert.include(services.linkCommand("127.0.0.1", 4000), "access@1.json");
        }).pipe(Effect.provide(makeLayer({ XDG_STATE_HOME: dir })));
      }).pipe(Effect.scoped, Effect.provide(BunServices.layer)),
  );

  it.live(
    "resolves pageAccess across SSH_CONNECTION, config.toml, --host overrides, existing service records, and refusals",
    () =>
      Effect.gen(function* () {
        const fs = yield* FileSystem.FileSystem;
        const pathService = yield* Path.Path;
        const dir = yield* fs.makeTempDirectoryScoped({ prefix: "leaf-svc-acc-" });
        const stateDir = pathService.join(dir, "state");
        const configDir = pathService.join(dir, "config");
        const pageDir = yield* canonicalPath(pathService.join(dir, "page"));
        yield* fs.makeDirectory(pageDir, { recursive: true });

        // 1. Default loopback without SSH_CONNECTION or config.toml.
        yield* PageServices.use((svc) =>
          Effect.gen(function* () {
            assert.deepStrictEqual(yield* svc.pageAccess(pageDir), {
              host: "127.0.0.1",
              bind: "127.0.0.1",
            });
            assert.deepStrictEqual(
              yield* svc.pageAccess(pageDir, { host: "localhost", port: 9123 }),
              { host: "localhost", bind: "127.0.0.1", port: 9123 },
            );
            assert.deepStrictEqual(
              yield* svc.pageAccess(pageDir, { host: "my-box.ts.net" }),
              { host: "my-box.ts.net", bind: "::" },
            );

            // Bad --host (scheme/port) is refused.
            const badHost = yield* svc
              .pageAccess(pageDir, { host: "http://example.com:8080" })
              .pipe(Effect.flip);
            assert.instanceOf(badHost, RefusedError);
            assert.include(badHost.reason, "not a hostname or IP address");
          }),
        ).pipe(
          Effect.provide(
            makeLayer({ XDG_STATE_HOME: stateDir, XDG_CONFIG_HOME: configDir }),
          ),
        );

        // 2. SSH_CONNECTION derives third field as host & bind.
        yield* PageServices.use((svc) =>
          svc.pageAccess(pageDir).pipe(
            Effect.map((access) => {
              assert.deepStrictEqual(access, {
                host: "10.0.0.42",
                bind: "10.0.0.42",
              });
            }),
          ),
        ).pipe(
          Effect.provide(
            makeLayer({
              XDG_STATE_HOME: stateDir,
              XDG_CONFIG_HOME: configDir,
              SSH_CONNECTION: "10.0.0.1 55555 10.0.0.42 22",
            }),
          ),
        );

        // 3. config.toml host outranks SSH_CONNECTION; existing service record outranks config.toml.
        const cfgFile = pathService.join(configDir, "leaf", "config.toml");
        yield* fs.makeDirectory(pathService.dirname(cfgFile), { recursive: true });
        yield* fs.writeFileString(
          cfgFile,
          'host = "tailnet.example"\nfull_trace = true\nunknown_future_key = [1, 2]\n',
        );

        yield* PageServices.use((svc) =>
          Effect.gen(function* () {
            const parsedSettings = yield* svc.readSettings();
            assert.deepStrictEqual(parsedSettings, {
              host: "tailnet.example",
              fullTrace: true,
            });
            assert.deepStrictEqual(yield* svc.pageAccess(pageDir), {
              host: "tailnet.example",
              bind: "::",
            });

            // Save existing service record -> future pageAccess keeps it and --host preserves its port.
            yield* svc.writeService(pageDir, {
              host: "127.0.0.1",
              bind: "127.0.0.1",
              port: 49999,
              enabled: true,
              lifetime: "persistent",
              runtime: {},
              serverId: "srv-1",
            });
            assert.deepStrictEqual(yield* svc.pageAccess(pageDir), {
              host: "127.0.0.1",
              bind: "127.0.0.1",
              port: 49999,
            });
            assert.deepStrictEqual(
              yield* svc.pageAccess(pageDir, { host: "new-name.local" }),
              {
                host: "new-name.local",
                bind: "::",
                port: 49999,
              },
            );
          }),
        ).pipe(
          Effect.provide(
            makeLayer({
              XDG_STATE_HOME: stateDir,
              XDG_CONFIG_HOME: configDir,
              SSH_CONNECTION: "10.0.0.1 55555 10.0.0.42 22",
            }),
          ),
        );

        // 4. Wrong type in config.toml refuses cleanly.
        yield* fs.writeFileString(cfgFile, "host = 123\n");
        const badType = yield* PageServices.use((svc) =>
          svc.readSettings().pipe(Effect.flip),
        ).pipe(
          Effect.provide(
            makeLayer({ XDG_STATE_HOME: stateDir, XDG_CONFIG_HOME: configDir }),
          ),
        );
        assert.instanceOf(badType, RefusedError);
        assert.include(badType.reason, "host takes a string");
      }).pipe(Effect.scoped, Effect.provide(BunServices.layer)),
  );

  it.live(
    "checks runningServer, restartingService, and preview records accurately",
    () =>
      Effect.gen(function* () {
        const fs = yield* FileSystem.FileSystem;
        const pathService = yield* Path.Path;
        const dir = yield* fs.makeTempDirectoryScoped({ prefix: "leaf-svc-run-" });
        const pageDir = yield* canonicalPath(pathService.join(dir, "page"));
        yield* fs.makeDirectory(pageDir);

        yield* Effect.gen(function* () {
          const svc = yield* PageServices;
          const locks = yield* FileLock;

          assert.isFalse(yield* svc.isPreview(pageDir));
          yield* PREVIEW.write(pathService.join(pageDir, PREVIEW_FILE), {
            example: "demo",
            checkout: "/repo",
            interaction: "user",
            started: "2026-12-24T00:00:00Z",
            input: { source: "a", authored: "b" },
          });
          assert.isTrue(yield* svc.isPreview(pageDir));
          assert.strictEqual((yield* svc.readPreview(pageDir))?.example, "demo");

          yield* svc.writeService(pageDir, {
            host: "127.0.0.1",
            bind: "127.0.0.1",
            port: 51234,
            enabled: true,
            lifetime: "session",
            runtime: { protocol: 1 },
            serverId: "inc-42",
          });

          // Unheld locks -> neither running nor restarting.
          assert.isUndefined(yield* svc.runningServer(pageDir));
          assert.isUndefined(yield* svc.restartingService(pageDir));

          // Hold server.lock with matching serverId -> runningServer returns record.
          const serverLock = pathService.join(pageDir, SERVER_LOCK);
          yield* fs.writeFileString(serverLock, "inc-42");
          yield* locks.withLock(serverLock, () =>
            Effect.gen(function* () {
              const running = yield* svc.runningServer(pageDir);
              assert.strictEqual(running?.serverId, "inc-42");
            }),
          );

          // Hold server.lock with mismatched serverId -> undefined.
          yield* fs.writeFileString(serverLock, "other-inc");
          yield* locks.withLock(serverLock, () =>
            Effect.gen(function* () {
              assert.isUndefined(yield* svc.runningServer(pageDir));
            }),
          );

          // Hold serving.lock -> restartingService returns record.
          const servingLock = pathService.join(pageDir, SERVING_LOCK);
          yield* locks.withLock(servingLock, () =>
            Effect.gen(function* () {
              const restarting = yield* svc.restartingService(pageDir);
              assert.strictEqual(restarting?.port, 51234);
            }),
          );

          yield* svc.removeServiceAll(pageDir);
          assert.isUndefined(yield* svc.readService(pageDir));
        }).pipe(Effect.provide(makeLayer({ XDG_STATE_HOME: dir })));
      }).pipe(Effect.scoped, Effect.provide(BunServices.layer)),
  );
});
