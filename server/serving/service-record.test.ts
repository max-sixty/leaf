import { BunServices } from "@effect/platform-bun";
import { assert, describe, it } from "@effect/vitest";
import { ConfigProvider, Effect, FileSystem, Layer, Path } from "effect";
import { FileLock } from "../platform/file-lock";
import { SERVER_LOCK } from "../platform/leases";
import { RefusedError } from "../platform/refusals";
import { canonicalPath } from "../storage/files";
import { StateHome } from "../storage/state-home";
import {
  formatLinkCommand,
  isLoopback,
  PageServices,
  pageOrigin,
  pageRoot,
  pageUrl,
  PREVIEW,
  PREVIEW_FILE,
  SERVICE_FILE,
} from "./service-record";

/** The real files, but for the mark that Docker leaves in a container, which the machine
 *  running these tests may have. */
const filesLayer = (container: boolean) =>
  Layer.effect(
    FileSystem.FileSystem,
    Effect.map(FileSystem.FileSystem, (fs) => ({
      ...fs,
      exists: (path: string) =>
        path === "/.dockerenv" || path === "/run/.containerenv"
          ? Effect.succeed(container)
          : fs.exists(path),
    })),
  ).pipe(Layer.provideMerge(BunServices.layer));

const makeLayer = (env: Record<string, string | undefined>, container = false) => {
  const envLayer = ConfigProvider.layer(ConfigProvider.fromEnvRecord(env));
  const infra = Layer.mergeAll(
    StateHome.layer.pipe(Layer.provide(envLayer)),
    FileLock.layer,
    envLayer,
  );
  return PageServices.layer.pipe(
    Layer.provideMerge(infra),
    Layer.provideMerge(filesLayer(container)),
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
      pageUrl("/tmp/p", "fd00::1", 41999, "k"),
      `http://[fd00::1]:41999${pageRoot("/tmp/p", "k")}/?t=k`,
    );
    assert.strictEqual(
      pageUrl("/tmp/p", "10.20.30.40", 41999, "k"),
      `http://10.20.30.40:41999${pageRoot("/tmp/p", "k")}/?t=k`,
    );
    assert.strictEqual(
      formatLinkCommand(
        "devbox",
        8123,
        "/Users/demo/.local/state/leaf/access.json",
        "/Users/demo",
      ),
      "jq -r '\"http://devbox:8123/?t=\" + .token' ~/.local/state/leaf/access.json",
    );
    assert.strictEqual(
      formatLinkCommand("devbox", 8123, "/tmp/my state/access.json", "/Users/demo"),
      "jq -r '\"http://devbox:8123/?t=\" + .token' '/tmp/my state/access.json'",
    );
  });

  it.live(
    "mints one 0o600 access.json token under concurrent callers without minting on readHostKey",
    () =>
      Effect.gen(function* () {
        const fs = yield* FileSystem.FileSystem;
        const pathService = yield* Path.Path;
        const dir = yield* fs.makeTempDirectoryScoped({ prefix: "leaf-svc-key-" });
        const leafStateDir = pathService.join(dir, "leaf");
        yield* fs.makeDirectory(leafStateDir, { recursive: true, mode: 0o755 });
        yield* fs.chmod(leafStateDir, 0o755);

        yield* Effect.gen(function* () {
          const services = yield* PageServices;
          const home = yield* StateHome;
          assert.strictEqual((yield* fs.stat(home.root)).mode & 0o777, 0o700);
          const accessFile = home.accessPath;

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
          assert.include(services.linkCommand("127.0.0.1", 4000), "access.json");

          // Loosened 0o644 permission on access.json is repaired back to 0o600 on hostKey.
          yield* fs.chmod(accessFile, 0o644);
          assert.strictEqual(yield* services.hostKey, tokens[0]);
          assert.strictEqual((yield* fs.stat(accessFile)).mode & 0o7777, 0o600);

          // A corrupt access.json fails with RecordCorruptError rather than minting a new key.
          yield* fs.writeFileString(accessFile, "{corrupt");
          const corruptErr = yield* Effect.flip(services.hostKey);
          assert.strictEqual(corruptErr._tag, "RecordCorruptError");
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

            // Bad --host values (scheme, port, path, whitespace) are refused without writing service.json; bare IPv6 binds ::.
            for (const junk of [
              "http://example.com:8080",
              "devbox:8443",
              "http://devbox",
              "devbox/page",
              "devbox one",
            ]) {
              const badHost = yield* svc
                .pageAccess(pageDir, { host: junk })
                .pipe(Effect.flip);
              assert.instanceOf(badHost, RefusedError);
              assert.include(badHost.reason, "not a hostname or IP address");
            }
            assert.deepStrictEqual(
              yield* svc.pageAccess(pageDir, { host: "fd7a:115c:a1e0::1" }),
              { host: "fd7a:115c:a1e0::1", bind: "::" },
            );
            assert.isFalse(yield* fs.exists(pathService.join(pageDir, SERVICE_FILE)));
          }),
        ).pipe(
          Effect.provide(
            makeLayer({ XDG_STATE_HOME: stateDir, XDG_CONFIG_HOME: configDir }),
          ),
        );

        // 2. SSH_CONNECTION derives third field as host & bind; UNKNOWN falls back to loopback;
        //    stated loopback/wildcard hosts override SSH_CONNECTION cleanly.
        yield* PageServices.use((svc) =>
          Effect.gen(function* () {
            assert.deepStrictEqual(yield* svc.pageAccess(pageDir), {
              host: "10.0.0.42",
              bind: "10.0.0.42",
            });
            for (const [stated, expectedBind] of [
              ["127.0.0.1", "127.0.0.1"],
              ["localhost", "127.0.0.1"],
              ["::1", "::1"],
              ["::ffff:127.0.0.1", "::ffff:127.0.0.1"],
              ["0.0.0.0", "::"],
              ["10.20.30.40", "::"],
            ] as const) {
              assert.deepStrictEqual(yield* svc.pageAccess(pageDir, { host: stated }), {
                host: stated,
                bind: expectedBind,
              });
            }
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

        yield* PageServices.use((svc) =>
          svc.pageAccess(pageDir).pipe(
            Effect.map((access) => {
              assert.deepStrictEqual(access, {
                host: "127.0.0.1",
                bind: "127.0.0.1",
              });
            }),
          ),
        ).pipe(
          Effect.provide(
            makeLayer({
              XDG_STATE_HOME: stateDir,
              XDG_CONFIG_HOME: configDir,
              SSH_CONNECTION: "UNKNOWN 65535 UNKNOWN 65535",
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
            // --port alone preserves recorded loopback host and bind.
            assert.deepStrictEqual(yield* svc.pageAccess(pageDir, { port: 41235 }), {
              host: "127.0.0.1",
              bind: "127.0.0.1",
              port: 41235,
            });
            // A copy of the page takes neither its port nor its server.
            const copy = `${pageDir}-copy`;
            yield* fs.copy(pageDir, copy);
            assert.isUndefined(yield* svc.readService(copy));
            assert.deepStrictEqual(yield* svc.pageAccess(copy), {
              host: "tailnet.example",
              bind: "::",
            });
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

        // 4. Malformed TOML, wrong type, invalid hostname, and localhost host in config.toml.
        const freshPage = yield* canonicalPath(pathService.join(dir, "fresh-page"));
        yield* fs.makeDirectory(freshPage, { recursive: true });
        for (const [toml, expectedSub] of [
          ["host = [\n", "config.toml:"],
          ["host = 123\n", "host takes a string"],
          ['host = "box:8443"\n', "config.toml: host box:8443: not a hostname"],
        ] as const) {
          yield* fs.writeFileString(cfgFile, toml);
          const bad = yield* PageServices.use((svc) =>
            svc.pageAccess(freshPage).pipe(Effect.flip),
          ).pipe(
            Effect.provide(
              makeLayer({ XDG_STATE_HOME: stateDir, XDG_CONFIG_HOME: configDir }),
            ),
          );
          assert.instanceOf(bad, RefusedError);
          assert.include(bad.reason, expectedSub);
        }
        yield* fs.writeFileString(cfgFile, 'host = "localhost"\n');
        yield* PageServices.use((svc) =>
          svc.pageAccess(freshPage).pipe(
            Effect.map((acc) => {
              assert.deepStrictEqual(acc, { host: "localhost", bind: "127.0.0.1" });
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
      }).pipe(Effect.scoped, Effect.provide(BunServices.layer)),
  );

  it.live(
    "gives a link the user's browser can open, or the command that opens it",
    () =>
      Effect.gen(function* () {
        const fs = yield* FileSystem.FileSystem;
        const dir = yield* fs.makeTempDirectoryScoped({ prefix: "leaf-svc-link-" });
        const near = "http://127.0.0.1:4000";
        const loopback = { host: "127.0.0.1", bind: "127.0.0.1" };
        const arrived = { host: "10.1.1.5", bind: "10.1.1.5" };
        const arrived6 = { host: "fd00::5", bind: "fd00::5" };
        const stated = { host: "devbox.ts.net", bind: "::" };
        const through = (target: string) =>
          `ssh -N -L ${target.includes("[") ? `'${target}'` : target} HOST`;
        const office = "10.1.1.9 50000 10.1.1.5 22";
        const tailnet = "100.101.1.1 50000 100.90.1.5 22";
        const home = "203.0.113.7 50000 10.1.1.5 22";
        for (const [ssh, container, service, userUrl, localUrl, tunnel, terminal] of [
          // At this machine, and by a name the user stated, the address opens as it is.
          [undefined, false, loopback, near, near, null],
          [home, false, stated, "http://devbox.ts.net:4000", near, null],
          [undefined, true, stated, "http://devbox.ts.net:4000", near, null],
          // From the machine's own network it does too, but a jump host looks the same.
          [
            office,
            false,
            arrived,
            "http://10.1.1.5:4000",
            "http://10.1.1.5:4000",
            through("127.0.0.1:4000:10.1.1.5:4000"),
          ],
          // From anywhere else nothing but ssh gets in, whatever address the page has
          // kept. The server listens there alone, so programs here read it there.
          [
            home,
            false,
            arrived,
            near,
            "http://10.1.1.5:4000",
            through("127.0.0.1:4000:10.1.1.5:4000"),
          ],
          // zsh reads bare brackets as a pattern.
          [
            home,
            false,
            arrived6,
            near,
            "http://[fd00::5]:4000",
            through("127.0.0.1:4000:[fd00::5]:4000"),
          ],
          [
            home,
            false,
            { ...loopback, host: "localhost" },
            "http://localhost:4000",
            "http://localhost:4000",
            through("127.0.0.1:4000:127.0.0.1:4000"),
          ],
          // A container's loopback opens only inside it.
          [undefined, true, loopback, near, near, "contained"],
          // VS Code forwards a loopback port to the user's computer itself.
          [home, false, loopback, near, near, null, "vscode"],
          [undefined, true, loopback, near, near, null, "vscode"],
        ] as const) {
          const links = yield* PageServices.use((svc) =>
            svc.pageLinks(pageUrl(dir, service.host, 4000, "key"), {
              bind: service.bind,
              port: 4000,
            }),
          ).pipe(
            Effect.provide(
              makeLayer(
                { XDG_STATE_HOME: dir, SSH_CONNECTION: ssh, TERM_PROGRAM: terminal },
                container,
              ),
            ),
          );
          assert.strictEqual(new URL(links.userUrl).origin, userUrl);
          assert.strictEqual(new URL(links.localUrl).origin, localUrl);
          assert.strictEqual(
            links.contained ? "contained" : (links.tunnel?.command ?? null),
            tunnel,
          );
          if (links.tunnel) {
            const { hostname } = new URL(links.tunnel.url);
            assert.include(["127.0.0.1", "localhost"], hostname);
          }
        }
        // A new page listens on a network only where the user's browser is on it.
        for (const [ssh, host] of [
          [office, "10.1.1.5"],
          [tailnet, "100.90.1.5"],
          [home, "127.0.0.1"],
          // Who else is on a container's network, Leaf can't tell.
          [undefined, "127.0.0.1"],
        ] as const) {
          const access = yield* PageServices.use((svc) => svc.pageAccess(dir)).pipe(
            Effect.provide(
              makeLayer(
                { XDG_STATE_HOME: dir, XDG_CONFIG_HOME: dir, SSH_CONNECTION: ssh },
                ssh === undefined,
              ),
            ),
          );
          assert.deepStrictEqual(access, { host, bind: host });
        }
      }).pipe(Effect.scoped, Effect.provide(BunServices.layer)),
  );

  it.live("checks runningServer and preview records accurately", () =>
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

        // Unheld lock -> not running.
        assert.isUndefined(yield* svc.runningServer(pageDir));

        // Hold server.lock with matching serverId -> runningServer returns record.
        const serverLock = pathService.join(pageDir, SERVER_LOCK);
        yield* fs.writeFileString(serverLock, "inc-42");
        yield* locks.withLock(serverLock, () =>
          Effect.gen(function* () {
            const running = yield* svc.runningServer(pageDir);
            assert.strictEqual(running?.serverId, "inc-42");
          }),
        );

        // Hold server.lock with mismatched serverId -> not running.
        yield* fs.writeFileString(serverLock, "other-inc");
        yield* locks.withLock(serverLock, () =>
          Effect.gen(function* () {
            assert.isUndefined(yield* svc.runningServer(pageDir));
          }),
        );
      }).pipe(Effect.provide(makeLayer({ XDG_STATE_HOME: dir })));
    }).pipe(Effect.scoped, Effect.provide(BunServices.layer)),
  );

  it.live(
    "round-trips unversioned service.json (server_id), access.json, and preview.json",
    () =>
      Effect.gen(function* () {
        const fs = yield* FileSystem.FileSystem;
        const pathService = yield* Path.Path;
        const dir = yield* fs.makeTempDirectoryScoped({ prefix: "leaf-svc-wire-" });
        const pageDir = yield* canonicalPath(pathService.join(dir, "page"));
        yield* fs.makeDirectory(pageDir, { recursive: true });

        yield* Effect.gen(function* () {
          const svc = yield* PageServices;
          const home = yield* StateHome;

          // Write raw unversioned service.json, access.json, preview.json.
          const servicePath = pathService.join(pageDir, "service.json");
          yield* fs.writeFileString(
            servicePath,
            `${JSON.stringify({
              page: pageDir,
              host: "127.0.0.1",
              bind: "127.0.0.1",
              port: 55123,
              enabled: true,
              lifetime: "session",
              runtime: { version: "0.9.0" },
              server_id: "py-srv-99",
            })}\n`,
          );

          const accessPath = home.accessPath;
          yield* fs.writeFileString(
            accessPath,
            `${JSON.stringify({ token: "py-host-token" })}\n`,
          );
          yield* fs.chmod(accessPath, 0o600);

          const previewPath = pathService.join(pageDir, "preview.json");
          yield* fs.writeFileString(
            previewPath,
            `${JSON.stringify({
              example: "gallery",
              checkout: "/work/leaf",
              interaction: "author",
              started: "2026-12-24T12:00:00+00:00",
              input: { source: "src-1", authored: "auth-1" },
            })}\n`,
          );

          // Decode via PageServices and verify domain fields.
          const decodedSvc = yield* svc.readService(pageDir);
          assert.strictEqual(decodedSvc?.serverId, "py-srv-99");
          assert.strictEqual(decodedSvc?.port, 55123);
          assert.strictEqual(yield* svc.readHostKey, "py-host-token");
          assert.isTrue(yield* svc.isPreview(pageDir));
          assert.strictEqual((yield* svc.readPreview(pageDir))?.example, "gallery");

          // Re-encode SERVICE and verify `server_id` wire key without a format wrapper.
          yield* svc.writeService(pageDir, decodedSvc!);
          const writtenSvc = JSON.parse(
            yield* fs.readFileString(servicePath),
          ) as Record<string, unknown>;
          assert.isUndefined(writtenSvc["format"]);
          assert.strictEqual(writtenSvc["server_id"], "py-srv-99");
          assert.isUndefined(writtenSvc["serverId"]);

          const encodedPreview = JSON.parse(
            new TextDecoder().decode(
              yield* PREVIEW.encode((yield* svc.readPreview(pageDir))!),
            ),
          ) as Record<string, unknown>;
          assert.isUndefined(encodedPreview["format"]);
          assert.strictEqual(encodedPreview["example"], "gallery");
        }).pipe(Effect.provide(makeLayer({ XDG_STATE_HOME: dir })));
      }).pipe(Effect.scoped, Effect.provide(BunServices.layer)),
  );
});
