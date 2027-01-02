/**
 * Real OS, process, signal, flock, TCP socket, CLI, and in-place plugin update
 * journeys for Leaf's page server lifetime.
 *
 * @module-tag integration
 */
import { assert, describe, it } from "@effect/vitest";
import {
  DateTime,
  Deferred,
  Duration,
  Effect,
  Exit,
  Fiber,
  FileSystem,
  Path,
  Stream,
} from "effect";
import { ChildProcess, ChildProcessSpawner } from "effect/process";
import { Claims } from "../agents/claims";
import { runLeaf, serverProcsFor } from "../agents/journeys-test-helpers";
import { PAGE_CLAIM } from "../agents/schemas";
import { Sessions } from "../agents/sessions";
import {
  claimPage,
  eventually,
  freeLoopbackPort,
  makeFastLayer,
  withDir,
} from "../agents/test-helpers";
import { collectStreamText } from "../commands/cli-test-helpers";
import { cmdStop, handoffPage, startPage } from "../pages/hosting";
import { cmdInit } from "../pages/vendoring";
import { StillStartingError } from "../platform/detached";
import { FileLock } from "../platform/file-lock";
import { SCRUBBED_ENV, runScrubbed } from "../platform/launcher-test-helpers";
import { Leases, SERVER_LOCK } from "../platform/leases";
import { activateSource } from "../records/activation";
import { readEvents } from "../records/events";
import { readObservations } from "../records/observations";
import { appendEvent } from "../records/test-helpers";
import { PageServices } from "../serving/service-record";
import { readLayerRecord } from "../source/layer";
import { latestRevision } from "../source/revisions";
import { canonicalPath, launcher, pluginRoot } from "../storage/files";
import { StateHome } from "../storage/state-home";

const PAGE_HTML =
  '<!doctype html><html lang="en"><head><meta charset="utf-8"><title>Journey</title></head>' +
  '<body><main class="layout-column"><h1 id="title">Journey</h1><h2>Plan</h2><p>Ship Tuesday.</p></main></body></html>\n';

const PLUGIN_DIRS = ["bin", "browser", "packages", "server"] as const;

/** Antigravity Desktop's language server, as far as Leaf sees it: a process of that name
 *  that writes where it listens, answers for its conversations, and sends messages. */
const LANGUAGE_SERVER = `
import { appendFileSync, writeFileSync } from "node:fs";
const [mode, ...args] = process.argv.slice(2);
if (mode === "agentapi") {
  const { ANTIGRAVITY_LS_ADDRESS: address, ANTIGRAVITY_CSRF_TOKEN: token } = process.env;
  const message = JSON.stringify({ address, token, args });
  appendFileSync(process.env.SENT_FILE, message + "\\n");
} else {
  const updateTime = new Date().toISOString();
  const server = Bun.serve({
    hostname: "127.0.0.1",
    port: 0,
    fetch: () =>
      Response.json({ id: "c", state: { runState: "RUN_STATE_IDLE", updateTime } }),
  });
  const record = { pid: process.pid, httpPort: server.port, csrfToken: "tok-" + process.pid };
  writeFileSync(\`\${mode}/hub_\${server.port}.json\`, JSON.stringify(record));
  console.log(JSON.stringify(record));
}
`;

const PROCESS_LISTING_REFUSED =
  '(version 1)(allow default)(deny sysctl-read (sysctl-name "kern.proc.all"))';

const waitFirstLine = (stdout: Stream.Stream<Uint8Array, unknown>) =>
  stdout.pipe(
    Stream.decodeText(),
    Stream.splitLines,
    Stream.take(1),
    Stream.runFold(
      () => "",
      (_a, b) => b,
    ),
  );

/** Start `leaf <args>`, and read the line it prints once it is up. */
const startLeaf = Effect.fnUntraced(function* (
  args: ReadonlyArray<string>,
  env: Readonly<Record<string, string | undefined>>,
  bin?: string,
) {
  const spawner = yield* ChildProcessSpawner.ChildProcessSpawner;
  const server = yield* spawner.spawn(
    ChildProcess.make(bin ?? (yield* launcher()), args, {
      env: { ...SCRUBBED_ENV, ...env },
      extendEnv: true,
      stdin: "ignore",
      stdout: "pipe",
      stderr: "inherit",
    }),
  );
  const ready = JSON.parse(yield* waitFirstLine(server.stdout)) as {
    readonly url: string;
    readonly lifetime: string;
  };
  return { server, ready };
});

const copyInstalledPlugin = Effect.fnUntraced(function* (
  destination: string,
  archivedCommit: string,
) {
  const fs = yield* FileSystem.FileSystem;
  const p = yield* Path.Path;
  const shipped = yield* pluginRoot();
  yield* fs.makeDirectory(destination, { recursive: true });
  yield* Effect.forEach(PLUGIN_DIRS, (name) =>
    fs.copy(p.join(shipped, name), p.join(destination, name)),
  );
  yield* fs.writeFileString(
    p.join(destination, "server", "source", "archived.txt"),
    `${archivedCommit} 2026-01-01T00:00:00Z\n`,
  );
  return destination;
});

const initPage = Effect.fnUntraced(function* (
  pageDir: string,
  env: Readonly<Record<string, string | undefined>>,
) {
  return yield* Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem;
    const p = yield* Path.Path;
    yield* cmdInit(pageDir, { selected: [] });
    const canon = yield* canonicalPath(pageDir);
    yield* fs.writeFileString(p.join(canon, "index.html"), PAGE_HTML);
    const act = yield* activateSource(canon);
    assert.isNull(act.error);
    return canon;
  }).pipe(Effect.provide(makeFastLayer(env)));
});

describe("integration/server-lifetime-journeys", () => {
  it.live(
    "serializes detached starts left past deadline, retires unclaimed session starts, and keeps host key out of process argv",
    () =>
      withDir("leaf-jt-det-", (dir, _fs, p) => {
        const env = {
          XDG_STATE_HOME: p.join(dir, "state"),
          XDG_CONFIG_HOME: p.join(dir, "config"),
          LEAF_RENDER_PASS: "off",
        };
        const layer = makeFastLayer(env);

        return Effect.gen(function* () {
          const fileLock = yield* FileLock;
          const pageServices = yield* PageServices;

          // 1. Starts left at deadline=0 while server.lock is held -> StillStartingError,
          //    superseded starters exit leaving one survivor, and releasing server.lock lets it finish.
          const p1 = yield* initPage(p.join(dir, "hook-left"), env);
          yield* pageServices.writeService(p1, {
            host: "127.0.0.1",
            bind: "127.0.0.1",
            port: freeLoopbackPort(),
            enabled: true,
            lifetime: "persistent",
            runtime: {},
            serverId: "",
          });

          yield* fileLock.withLock(p.join(p1, SERVER_LOCK), () =>
            Effect.gen(function* () {
              const first = yield* startPage(p1, {
                lifetime: "persistent",
                deadline: Duration.zero,
              }).pipe(Effect.flip);
              assert.instanceOf(first, StillStartingError);

              for (let i = 0; i < 2; i += 1) {
                const contended = yield* startPage(p1, {
                  lifetime: "persistent",
                  deadline: Duration.zero,
                }).pipe(Effect.flip);
                assert.instanceOf(contended, StillStartingError);
              }
              const runningProcs = yield* eventually(
                serverProcsFor(p1).pipe(
                  Effect.map((list) => (list.length === 1 ? list : undefined)),
                ),
              );
              assert.strictEqual(runningProcs.length, 1);
            }),
          );

          yield* Effect.gen(function* () {
            const after = yield* eventually(pageServices.runningServer(p1));
            assert.notStrictEqual(after.serverId, "");

            // Server command line carries pageDir and never exposes the host key.
            const procs = yield* serverProcsFor(p1);
            assert.strictEqual(procs.length, 1);
            const hostKey = yield* pageServices.hostKey;
            assert.include(procs[0]!.argv, p1);
            assert.notInclude(procs[0]!.argv.join(" "), hostKey);
          }).pipe(Effect.ensuring(cmdStop(p1).pipe(Effect.ignore)));

          // 2. Detached session start nobody waited for comes up and retires by itself with no session.
          const p2 = yield* initPage(p.join(dir, "nobody-waited"), env);
          const timedOut = yield* startPage(p2, {
            lifetime: "session",
            deadline: Duration.zero,
          }).pipe(Effect.flip);
          assert.instanceOf(timedOut, StillStartingError);

          // Wait for startup to write service.json and then for orphan retirement.
          const startedRec = yield* eventually(
            pageServices
              .readService(p2)
              .pipe(Effect.map((s) => (s && s.serverId.length > 0 ? s : undefined))),
          );
          assert.isNotEmpty(startedRec.serverId);
          yield* eventually(
            fileLock
              .probeHeld(p.join(p2, SERVER_LOCK))
              .pipe(Effect.map((held) => (held ? undefined : true))),
          );
        }).pipe(Effect.provide(layer));
      }),
  );

  it.live(
    "stops unlocked records cleanly, waits across SIGSTOP/SIGCONT, handles instant exit, closes keep-alive sockets, and removes live sample temp dirs",
    () =>
      withDir("leaf-jt-stop-", (dir, fs, p) => {
        const scratch = p.join(dir, "scratch");
        const env = {
          XDG_STATE_HOME: p.join(dir, "state"),
          XDG_CONFIG_HOME: p.join(dir, "config"),
          LEAF_RENDER_PASS: "off",
        };
        const layer = makeFastLayer(env);

        return Effect.gen(function* () {
          const fileLock = yield* FileLock;
          const pageServices = yield* PageServices;

          // 1. Unlocked enabled service record -> cmdStop sets enabled=false and returns false.
          const pUnlocked = yield* initPage(p.join(dir, "unlocked"), env);
          yield* pageServices.writeService(pUnlocked, {
            host: "127.0.0.1",
            bind: "127.0.0.1",
            port: freeLoopbackPort(),
            enabled: true,
            lifetime: "persistent",
            runtime: {},
            serverId: "dead-id",
          });
          yield* fs.writeFileString(p.join(pUnlocked, SERVER_LOCK), "");
          assert.isFalse(yield* cmdStop(pUnlocked));
          assert.strictEqual(
            (yield* pageServices.readService(pUnlocked))?.enabled,
            false,
          );

          // 2. cmdStop waits for a SIGSTOP-paused live server to release server.lock after SIGCONT.
          const pStop = yield* initPage(p.join(dir, "sigstop"), env);
          const { server: srv } = yield* startLeaf(
            ["server", "run", "--lifetime", "persistent", pStop],
            env,
          );
          yield* eventually(pageServices.runningServer(pStop));

          process.kill(srv.pid, "SIGSTOP");
          const stopLockPath = p.join(pStop, SERVER_LOCK);
          const stopEnteredServerLock = yield* Deferred.make<void>();
          const spyFileLock = FileLock.of({
            ...fileLock,
            acquire: (target, options) =>
              (target === stopLockPath
                ? Deferred.succeed(stopEnteredServerLock, undefined)
                : Effect.void
              ).pipe(Effect.andThen(fileLock.acquire(target, options))),
          });
          let returnedWhilePaused = false;
          const stopFiber = yield* Effect.forkChild(
            cmdStop(pStop).pipe(Effect.provideService(FileLock, spyFileLock)),
          );
          yield* Effect.gen(function* () {
            yield* Deferred.await(stopEnteredServerLock);
            yield* Effect.yieldNow;
            assert.strictEqual(
              (yield* pageServices.readService(pStop))?.enabled,
              false,
            );
            assert.isTrue(yield* fileLock.probeHeld(stopLockPath));
            returnedWhilePaused = stopFiber.pollUnsafe() !== undefined;
          }).pipe(Effect.ensuring(Effect.sync(() => process.kill(srv.pid, "SIGCONT"))));
          assert.isFalse(returnedWhilePaused);
          assert.isTrue(yield* Fiber.join(stopFiber));
          yield* srv.exitCode;
          assert.isFalse(yield* fileLock.probeHeld(p.join(pStop, SERVER_LOCK)));

          // 3. cmdStop still returns true even when the server exits immediately upon enabled=false write.
          const pFastExit = yield* initPage(p.join(dir, "fast-exit"), env);
          const { server: fastSrv } = yield* startLeaf(
            ["server", "run", "--lifetime", "persistent", pFastExit],
            env,
          );
          const spyServices = PageServices.of({
            ...pageServices,
            writeService: (pg, rec) =>
              pageServices
                .writeService(pg, rec)
                .pipe(
                  Effect.tap(() =>
                    !rec.enabled
                      ? eventually(
                          fileLock
                            .probeHeld(p.join(pFastExit, SERVER_LOCK))
                            .pipe(Effect.map((held) => (held ? undefined : true))),
                        )
                      : Effect.void,
                  ),
                ),
          });
          assert.isTrue(
            yield* cmdStop(pFastExit).pipe(
              Effect.provideService(PageServices, spyServices),
            ),
          );
          yield* fastSrv.exitCode;

          // 4. cmdStop closes accepted HTTP/1.1 keep-alive connections and cleans TMPDIR sample dirs.
          yield* fs.makeDirectory(scratch, { recursive: true });
          const pKeep = yield* initPage(p.join(dir, "keepalive"), env);
          const { server: keepSrv, ready } = yield* startLeaf(
            ["server", "run", "--lifetime", "persistent", pKeep],
            { ...env, TMPDIR: scratch },
          );
          const parsedUrl = new URL(ready.url);
          const token = parsedUrl.searchParams.get("t")!;

          // Create one live sample inside TMPDIR.
          const sampleRes = yield* Effect.promise(() =>
            fetch(`${parsedUrl.origin}/api/samples?t=${token}`, {
              method: "POST",
              headers: { "Content-Type": "application/json" },
              body: JSON.stringify({ source: PAGE_HTML }),
            }),
          );
          assert.strictEqual(sampleRes.status, 200);
          assert.strictEqual((yield* fs.readDirectory(scratch)).length, 1);

          // Open a raw HTTP/1.1 keep-alive connection, complete one GET, then leave a partial 2nd request open.
          const firstRespDone = yield* Deferred.make<string>();
          const socketClosed = yield* Deferred.make<void>();
          let received = "";
          const sock = yield* Effect.promise(() =>
            Bun.connect({
              hostname: parsedUrl.hostname,
              port: Number(parsedUrl.port),
              socket: {
                data(_socket, chunk) {
                  received += new TextDecoder().decode(chunk);
                  if (received.includes("\r\n\r\n")) {
                    Deferred.doneUnsafe(firstRespDone, Exit.succeed(received));
                  }
                },
                close() {
                  Deferred.doneUnsafe(socketClosed, Exit.void);
                },
                error() {
                  Deferred.doneUnsafe(socketClosed, Exit.void);
                },
              },
            }),
          );
          sock.write(
            `GET /api/state?t=${token} HTTP/1.1\r\nHost: ${parsedUrl.host}\r\nConnection: keep-alive\r\n\r\n`,
          );
          assert.include(yield* Deferred.await(firstRespDone), "200 OK");
          sock.write(
            `GET /api/state?t=${token} HTTP/1.1\r\nHost: ${parsedUrl.host}\r\n`,
          );

          assert.isTrue(yield* cmdStop(pKeep));
          yield* keepSrv.exitCode;
          // Nudge the half-sent request; socket must close/reset promptly rather than stay open.
          yield* Effect.try(() => sock.write("\r\n")).pipe(Effect.ignore);
          yield* Deferred.await(socketClosed).pipe(
            Effect.timeoutOrElse({
              duration: "10 seconds",
              orElse: () => Effect.die("keep-alive connection stayed open after stop"),
            }),
          );
          assert.deepStrictEqual(yield* fs.readDirectory(scratch), []);
        }).pipe(Effect.provide(layer));
      }),
  );

  it.live(
    "handles server start/run flags, busy-port & held-page refusals, in-place host/port/lifetime switches, --host localhost narrowing, persistent/temporary runs, and caller-exit teardown",
    () =>
      withDir("leaf-jt-flags-", (dir, _fs, p) => {
        const stateHome = p.join(dir, "state");
        const configHome = p.join(dir, "config");
        const envFor = (sid?: string) => ({
          XDG_STATE_HOME: stateHome,
          XDG_CONFIG_HOME: configHome,
          LEAF_RENDER_PASS: "off",
          LEAF_STDERR_APART: "0",
          ...(sid !== undefined
            ? { CLAUDE_CODE_SESSION_ID: sid, CLAUDE_PID: String(process.pid) }
            : {}),
        });

        return Effect.gen(function* () {
          const spawner = yield* ChildProcessSpawner.ChildProcessSpawner;
          const leafBin = yield* launcher();
          const root = yield* pluginRoot();

          // 1. server start spawns detached server with Leaf-Server & runtime.path, and busy --port leaves running server & claim intact.
          const pOwn = yield* initPage(p.join(dir, "own"), envFor("starter"));
          const startedOwn = yield* runLeaf(["server", "start", pOwn], {
            env: envFor("starter"),
          });
          assert.strictEqual(
            startedOwn.exitCode,
            0,
            startedOwn.stdout + startedOwn.stderr,
          );
          const ownOut = JSON.parse(startedOwn.stdout) as {
            readonly url: string;
            readonly lifetime: string;
          };
          assert.isTrue(ownOut.url.startsWith("http://127.0.0.1:"));
          assert.strictEqual(ownOut.lifetime, "session");

          yield* Effect.gen(function* () {
            const pageServices = yield* PageServices;
            const claims = yield* Claims;
            const claim = yield* claims.read(pOwn);
            const svc = yield* pageServices.readService(pOwn);
            assert.strictEqual(claim?.claim.id, "starter");
            assert.strictEqual(svc?.lifetime, "session");
            assert.strictEqual(svc?.runtime["path"], root);

            const stateUrl = new URL(ownOut.url);
            stateUrl.pathname = "/api/state";
            const resp = yield* Effect.promise(() => fetch(stateUrl.href));
            assert.strictEqual(resp.status, 200);
            assert.strictEqual(resp.headers.get("leaf-server"), svc!.serverId);

            // Busy --port refusal leaves claim, service record, and running server untouched.
            const busyServer = yield* Effect.acquireRelease(
              Effect.sync(() =>
                Bun.serve({
                  hostname: "127.0.0.1",
                  port: 0,
                  fetch: () => new Response("busy"),
                }),
              ),
              (s) => Effect.promise(() => s.stop(true)),
            );
            const refusedBusy = yield* runLeaf(
              ["server", "start", pOwn, "--port", String(busyServer.port!)],
              { env: envFor("starter") },
            );
            assert.notStrictEqual(refusedBusy.exitCode, 0);
            assert.include(
              JSON.parse(refusedBusy.stdout).error,
              `can't serve ${pOwn} at http://127.0.0.1:${busyServer.port!}: `,
            );
            const claimAfterBusy = yield* claims.read(pOwn);
            assert.strictEqual(claimAfterBusy?.claim.id, claim!.claim.id);
            assert.strictEqual(
              claimAfterBusy?.claim.generation,
              claim!.claim.generation,
            );
            assert.deepStrictEqual(yield* pageServices.readService(pOwn), svc);
            assert.strictEqual(
              (yield* Effect.promise(() => fetch(stateUrl.href))).status,
              200,
            );
          }).pipe(
            Effect.provide(makeFastLayer(envFor("starter"))),
            Effect.ensuring(
              runLeaf(["server", "stop", pOwn], {
                env: envFor("starter"),
              }).pipe(Effect.ignore),
            ),
          );

          // 2. Flag forwarding, cross-session --lifetime persistent refusal (start & run), and in-place upgrades/reuses.
          const pFlags = yield* initPage(p.join(dir, "flags"), envFor("session-a"));
          const sA = yield* runLeaf(["server", "start", pFlags], {
            env: envFor("session-a"),
          });
          assert.strictEqual(sA.exitCode, 0, sA.stdout + sA.stderr);
          const portA = Number(new URL(JSON.parse(sA.stdout).url).port);

          yield* Effect.gen(function* () {
            const pageServices = yield* PageServices;

            // Both `server start` and `server run` with `--lifetime persistent` refuse another live session's page before stopping.
            for (const sub of ["start", "run"] as const) {
              const ref = yield* runLeaf(
                ["server", sub, "--lifetime", "persistent", pFlags],
                { env: envFor("session-b") },
              );
              assert.notStrictEqual(ref.exitCode, 0);
              const said = JSON.parse(ref.stdout) as Record<string, unknown>;
              assert.include(String(said["error"]), "leaf page claim");
              assert.isUndefined(said["url"]);
              assert.strictEqual(
                (yield* pageServices.readService(pFlags))?.enabled,
                true,
              );
              assert.strictEqual(
                (yield* pageServices.readService(pFlags))?.lifetime,
                "session",
              );
            }

            // Plain shell `server start` / `server run` (no `--lifetime`) on a held session
            // page prints its URL and leaves the running session server untouched.
            const beforeUpgrade = (yield* pageServices.runningServer(pFlags))!;
            for (const sub of ["start", "run"] as const) {
              const bareShow = yield* runScrubbed(leafBin, ["server", sub, pFlags], {
                env: envFor(),
              });
              assert.strictEqual(
                bareShow.exitCode,
                0,
                bareShow.stdout + bareShow.stderr,
              );
              const bareOut = JSON.parse(bareShow.stdout);
              assert.strictEqual(bareOut.url, JSON.parse(sA.stdout).url);
              assert.strictEqual(bareOut.lifetime, "session");
              assert.strictEqual(
                (yield* pageServices.runningServer(pFlags))?.serverId,
                beforeUpgrade.serverId,
              );
            }

            // Explicit `--lifetime session` outside any agent session refuses cleanly
            // without altering the running server or starting a persistent one.
            for (const sub of ["start", "run"] as const) {
              const refBare = yield* runLeaf(
                ["server", sub, "--lifetime", "session", pFlags],
                { env: envFor() },
              );
              assert.strictEqual(refBare.exitCode, 1);
              assert.include(
                JSON.parse(refBare.stdout).error,
                "--lifetime session requires an agent session",
              );
            }

            // Owning session switches session -> persistent -> session -> persistent in place
            // without restarting the HTTP server (`serverId` stays identical throughout).
            const up = yield* runLeaf(
              ["server", "start", "--lifetime", "persistent", pFlags],
              { env: envFor("session-a") },
            );
            assert.strictEqual(up.exitCode, 0, up.stdout + up.stderr);
            const upOut = JSON.parse(up.stdout);
            assert.strictEqual(upOut.lifetime, "persistent");
            assert.strictEqual(Number(new URL(upOut.url).port), portA);
            assert.strictEqual(
              (yield* pageServices.runningServer(pFlags))?.serverId,
              beforeUpgrade.serverId,
            );

            // Another session cannot switch a held persistent page back to session.
            const foreignDown = yield* runLeaf(
              ["server", "start", "--lifetime", "session", pFlags],
              { env: envFor("session-b") },
            );
            assert.strictEqual(foreignDown.exitCode, 1);
            assert.include(JSON.parse(foreignDown.stdout).error, "leaf page claim");
            assert.strictEqual(
              (yield* pageServices.runningServer(pFlags))?.lifetime,
              "persistent",
            );

            const down = yield* runLeaf(
              ["server", "start", "--lifetime", "session", pFlags],
              { env: envFor("session-a") },
            );
            assert.strictEqual(down.exitCode, 0, down.stdout + down.stderr);
            const downOut = JSON.parse(down.stdout);
            assert.strictEqual(downOut.lifetime, "session");
            assert.strictEqual(Number(new URL(downOut.url).port), portA);
            assert.strictEqual(
              (yield* pageServices.runningServer(pFlags))?.serverId,
              beforeUpgrade.serverId,
            );

            const upAgain = yield* runLeaf(
              ["server", "start", "--lifetime", "persistent", pFlags],
              { env: envFor("session-a") },
            );
            assert.strictEqual(upAgain.exitCode, 0, upAgain.stdout + upAgain.stderr);
            assert.strictEqual(
              (yield* pageServices.runningServer(pFlags))?.serverId,
              beforeUpgrade.serverId,
            );

            // Changing --host keeps port & persistent (omitting --lifetime preserves recordedLifetime).
            const rehost = yield* runLeaf(
              ["server", "start", "--host", "devbox.corp.example", pFlags],
              { env: envFor("session-a") },
            );
            assert.strictEqual(rehost.exitCode, 0, rehost.stdout + rehost.stderr);
            const rehostOut = JSON.parse(rehost.stdout);
            assert.strictEqual(rehostOut.lifetime, "persistent");
            const rehostUrl = new URL(rehostOut.url);
            assert.strictEqual(rehostUrl.hostname, "devbox.corp.example");
            assert.strictEqual(Number(rehostUrl.port), portA);

            // Changing --port keeps host & persistent.
            const pinnedPort = freeLoopbackPort();
            const repinned = yield* runLeaf(
              ["server", "start", "--port", String(pinnedPort), pFlags],
              { env: envFor("session-a") },
            );
            assert.strictEqual(repinned.exitCode, 0, repinned.stdout + repinned.stderr);
            const repinnedOut = JSON.parse(repinned.stdout);
            assert.strictEqual(repinnedOut.lifetime, "persistent");
            const pinnedUrl = new URL(repinnedOut.url);
            assert.strictEqual(pinnedUrl.hostname, "devbox.corp.example");
            assert.strictEqual(Number(pinnedUrl.port), pinnedPort);
            const pinnedSvc = (yield* pageServices.readService(pFlags))!;

            // Repeating the active --port reuses the server without restarting.
            const reused = yield* runLeaf(
              ["server", "start", "--port", String(pinnedPort), pFlags],
              { env: envFor("session-a") },
            );
            assert.strictEqual(reused.exitCode, 0, reused.stdout + reused.stderr);
            assert.strictEqual(
              (yield* pageServices.readService(pFlags))?.serverId,
              pinnedSvc.serverId,
            );

            // Invalid --port 0 is refused before stopping.
            const badPort = yield* runLeaf(["server", "start", "--port", "0", pFlags], {
              env: envFor("session-a"),
            });
            assert.notStrictEqual(badPort.exitCode, 0);
            assert.include(JSON.parse(badPort.stdout).error, "--port");
            assert.strictEqual(
              (yield* pageServices.readService(pFlags))?.serverId,
              pinnedSvc.serverId,
            );
          }).pipe(
            Effect.provide(makeFastLayer(envFor("session-a"))),
            Effect.ensuring(
              runLeaf(["server", "stop", pFlags], {
                env: envFor("session-a"),
              }).pipe(Effect.ignore),
            ),
          );

          // 3. Stating --host localhost narrows a bind="::" server onto bind="127.0.0.1" at the same URL.
          const pNarrow = yield* initPage(p.join(dir, "narrow"), envFor());
          const narrowPort = freeLoopbackPort();
          yield* PageServices.use((s) =>
            s.writeService(pNarrow, {
              host: "localhost",
              bind: "::",
              port: narrowPort,
              enabled: false,
              lifetime: "persistent",
              runtime: {},
              serverId: "",
            }),
          ).pipe(Effect.provide(makeFastLayer(envFor())));
          yield* Effect.gen(function* () {
            const first = yield* runLeaf(["server", "start", pNarrow], {
              env: envFor(),
            });
            assert.strictEqual(first.exitCode, 0, first.stdout + first.stderr);
            assert.strictEqual(
              (yield* PageServices.use((s) => s.readService(pNarrow)))?.bind,
              "::",
            );
            const invalidated = yield* runLeaf(
              ["server", "start", "--host", "localhost", pNarrow],
              { env: envFor() },
            );
            assert.strictEqual(
              invalidated.exitCode,
              0,
              invalidated.stdout + invalidated.stderr,
            );
            assert.strictEqual(
              JSON.parse(invalidated.stdout).url,
              JSON.parse(first.stdout).url,
            );
            assert.strictEqual(
              (yield* PageServices.use((s) => s.readService(pNarrow)))?.bind,
              "127.0.0.1",
            );
          }).pipe(
            Effect.provide(makeFastLayer(envFor())),
            Effect.ensuring(
              runLeaf(["server", "stop", pNarrow], { env: envFor() }).pipe(
                Effect.ignore,
              ),
            ),
          );

          // 4. `server run --lifetime persistent` inside a harness declines the claim.
          const pDecline = yield* initPage(
            p.join(dir, "decline-claim"),
            envFor("harness-s"),
          );
          const { server: declProc, ready: declReady } = yield* startLeaf(
            ["server", "run", "--lifetime", "persistent", pDecline],
            envFor("harness-s"),
          );
          assert.isTrue(declReady.url.startsWith("http://127.0.0.1:"));
          assert.strictEqual(declReady.lifetime, "persistent");
          yield* Effect.gen(function* () {
            assert.strictEqual(
              (yield* PageServices.use((s) => s.readService(pDecline)))?.lifetime,
              "persistent",
            );
            assert.isNull(yield* Claims.use((c) => c.read(pDecline)));
          }).pipe(Effect.provide(makeFastLayer(envFor("harness-s"))));
          process.kill(declProc.pid, "SIGINT");
          yield* declProc.exitStatus;

          // 5. `server run --lifetime temporary` writes neither service nor claim and serves HTTP.
          const pTemp = yield* initPage(p.join(dir, "temporary"), envFor("harness-t"));
          const { server: tempProc, ready: tempReady } = yield* startLeaf(
            ["server", "run", "--lifetime", "temporary", pTemp],
            envFor("harness-t"),
          );
          assert.strictEqual(tempReady.lifetime, "temporary");
          const tempState = new URL(tempReady.url);
          tempState.pathname = "/api/state";
          assert.strictEqual(
            (yield* Effect.promise(() => fetch(tempState.href))).status,
            200,
          );
          yield* Effect.gen(function* () {
            assert.isUndefined(yield* PageServices.use((s) => s.readService(pTemp)));
            assert.isNull(yield* Claims.use((c) => c.read(pTemp)));
          }).pipe(Effect.provide(makeFastLayer(envFor("harness-t"))));
          process.kill(tempProc.pid, "SIGINT");
          yield* tempProc.exitStatus;

          // 6. Temporary server ends automatically when caller shell exits (direct launcher & macOS sandbox-exec).
          const sandboxExec = Bun.which("sandbox-exec");
          const callerCommands: ReadonlyArray<ReadonlyArray<string>> = [
            [leafBin],
            ...(sandboxExec !== null
              ? [[sandboxExec, "-p", PROCESS_LISTING_REFUSED, leafBin]]
              : []),
          ];
          for (const cmd of callerCommands) {
            const closeStdin = yield* Deferred.make<void>();
            const caller = yield* spawner.spawn(
              ChildProcess.make(
                "sh",
                [
                  "-c",
                  '"$@" & exec >&- 2>&-; read _',
                  "sh",
                  ...cmd,
                  "server",
                  "run",
                  "--lifetime",
                  "temporary",
                  pTemp,
                ],
                {
                  env: { ...SCRUBBED_ENV, ...envFor() },
                  extendEnv: true,
                  stdin: {
                    stream: Stream.fromEffect(Deferred.await(closeStdin)).pipe(
                      Stream.flatMap(() => Stream.empty),
                    ),
                  },
                  stdout: "pipe",
                  stderr: "pipe",
                },
              ),
            );
            const startedLine = yield* waitFirstLine(caller.stdout);
            const urlObj = new URL(JSON.parse(startedLine).url);
            urlObj.pathname = "/api/state";
            assert.strictEqual(
              (yield* Effect.promise(() => fetch(urlObj.href))).status,
              200,
            );
            // Closing stdin ends the caller shell; temporary server shuts down on ppid change.
            yield* Deferred.succeed(closeStdin, undefined);
            const stderrText = yield* collectStreamText(caller.stderr);
            yield* caller.exitCode;
            assert.strictEqual(stderrText, "");
            const afterFail = yield* Effect.promise(() =>
              fetch(urlObj.href)
                .then(() => false)
                .catch(() => true),
            );
            assert.isTrue(afterFail);
          }
        });
      }),
  );

  it.live(
    "handles live session takeover, persistent server outliving stale/later claims, and watch-revived servers surviving watch teardown",
    () =>
      withDir("leaf-jt-ownership-", (dir, fs, p) => {
        const stateHome = p.join(dir, "state");
        const configHome = p.join(dir, "config");
        const baseEnv = {
          XDG_STATE_HOME: stateHome,
          XDG_CONFIG_HOME: configHome,
          LEAF_RENDER_PASS: "off",
          LEAF_STDERR_APART: "0",
        };

        return Effect.gen(function* () {
          const spawner = yield* ChildProcessSpawner.ChildProcessSpawner;
          const leafBin = yield* launcher();

          // 1. Live session takeover: first exits -> server stays alive; second exits -> server retires cleanly (exit 0, enabled=true).
          const pTake = yield* initPage(p.join(dir, "takeover"), baseEnv);
          const first = yield* spawner.spawn(
            ChildProcess.make("sleep", ["600"], { stdin: "ignore" }),
          );
          const second = yield* spawner.spawn(
            ChildProcess.make("sleep", ["600"], { stdin: "ignore" }),
          );
          const firstEnv = {
            ...baseEnv,
            CLAUDE_CODE_SESSION_ID: "first",
            CLAUDE_PID: String(first.pid),
          };
          const secondEnv = {
            ...baseEnv,
            CLAUDE_CODE_SESSION_ID: "second",
            CLAUDE_PID: String(second.pid),
          };
          const { server: srv } = yield* startLeaf(["server", "run", pTake], firstEnv);
          const takeRes = yield* runLeaf(["page", "claim", pTake], {
            env: secondEnv,
          });
          assert.strictEqual(takeRes.exitCode, 0, takeRes.stdout + takeRes.stderr);

          process.kill(first.pid, "SIGTERM");
          yield* first.exitStatus;
          // Give reaper time to poll past 1s poll + 1s orphan grace; server MUST stay up for `second`.
          const exitedEarly = yield* srv.exitStatus.pipe(
            Effect.timeoutOption("2500 millis"),
          );
          assert.strictEqual(exitedEarly._tag, "None");

          process.kill(second.pid, "SIGTERM");
          yield* second.exitStatus;
          assert.strictEqual(Number(yield* srv.exitCode), 0);
          yield* Effect.gen(function* () {
            assert.strictEqual(
              (yield* PageServices.use((s) => s.readService(pTake)))?.enabled,
              true,
            );
            assert.isFalse(
              yield* FileLock.use((l) => l.probeHeld(p.join(pTake, SERVER_LOCK))),
            );
          }).pipe(Effect.provide(makeFastLayer(baseEnv)));

          // 2. Persistent server ignores stale dead-PID claim and outlives a later live session that claims it.
          const pPersist = yield* initPage(p.join(dir, "persist"), baseEnv);
          yield* Effect.gen(function* () {
            const sessions = yield* Sessions;
            const dead = yield* sessions.ensure("old-session", {
              kind: "pid",
              pid: 999_999_999,
            });
            yield* PAGE_CLAIM.write((yield* StateHome).claimPath(pPersist), {
              page: pPersist,
              ts: yield* DateTime.now,
              id: "old-session",
              generation: dead.generation,
              acquisition: "acq-dead",
              harness: "codex",
              agent: "Codex",
              cwd: dir,
            });
          }).pipe(Effect.provide(makeFastLayer(baseEnv)));

          const { server: pSrv, ready: pReady } = yield* startLeaf(
            ["server", "run", "--lifetime", "persistent", pPersist],
            baseEnv,
          );
          const pUrl = pReady.url;

          const laterEnv = {
            ...baseEnv,
            CLAUDE_CODE_SESSION_ID: "later",
            CLAUDE_PID: String(process.pid),
          };
          yield* Effect.gen(function* () {
            const claims = yield* Claims;
            const sessions = yield* Sessions;
            const pageServices = yield* PageServices;
            yield* claimPage(pPersist, "later");
            yield* handoffPage(pPersist);
            assert.deepStrictEqual(
              (yield* claims.held("later")).map((h) => h.claim.page),
              [pPersist],
            );

            // `server run` from `later` finds the persistent server up and prints lifetime="persistent".
            const ran = yield* runScrubbed(leafBin, ["server", "run", pPersist], {
              env: laterEnv,
            });
            assert.strictEqual(ran.exitCode, 0, ran.stdout + ran.stderr);
            const ranOut = JSON.parse(ran.stdout);
            assert.strictEqual(ranOut.url, pUrl);
            assert.strictEqual(ranOut.lifetime, "persistent");

            yield* sessions.endHarnessInstance("later");
            assert.isDefined(yield* pageServices.runningServer(pPersist));
            assert.isFalse(yield* claims.isActive(yield* claims.read(pPersist)));
            assert.deepStrictEqual(yield* claims.held("later"), []);
            assert.isTrue(yield* cmdStop(pPersist));
          }).pipe(Effect.provide(makeFastLayer(laterEnv)));
          yield* pSrv.exitCode;

          // 2b. Unclaimed persistent server switched back to `session` in place retires
          //     as "orphaned" when its claiming session exits, without ever restarting.
          const pDemote = yield* initPage(p.join(dir, "demote-live"), baseEnv);
          const demoteStart = yield* runLeaf(
            ["server", "start", "--lifetime", "persistent", pDemote],
            { env: baseEnv },
          );
          assert.strictEqual(
            demoteStart.exitCode,
            0,
            demoteStart.stdout + demoteStart.stderr,
          );
          const ownerProc = yield* spawner.spawn(
            ChildProcess.make("sleep", ["600"], { stdin: "ignore" }),
          );
          const ownerEnv = {
            ...baseEnv,
            CLAUDE_CODE_SESSION_ID: "demoter",
            CLAUDE_PID: String(ownerProc.pid),
          };
          yield* Effect.gen(function* () {
            const pageServices = yield* PageServices;
            const fileLock = yield* FileLock;
            const before = (yield* pageServices.runningServer(pDemote))!;
            assert.strictEqual(before.lifetime, "persistent");

            const switched = yield* runLeaf(
              ["server", "start", "--lifetime", "session", pDemote],
              { env: ownerEnv },
            );
            assert.strictEqual(switched.exitCode, 0, switched.stdout + switched.stderr);
            assert.strictEqual(JSON.parse(switched.stdout).lifetime, "session");
            const after = (yield* pageServices.runningServer(pDemote))!;
            assert.strictEqual(after.serverId, before.serverId);
            assert.strictEqual(after.lifetime, "session");

            process.kill(ownerProc.pid, "SIGTERM");
            yield* ownerProc.exitStatus;
            yield* eventually(
              fileLock
                .probeHeld(p.join(pDemote, SERVER_LOCK))
                .pipe(Effect.map((held) => (held ? undefined : true))),
            );
            const exits = yield* readObservations(pDemote, {
              types: ["server_exit"],
            });
            assert.deepStrictEqual(
              exits.map((r) => [r["status"], r["reason"]]),
              [[0, "orphaned"]],
            );
          }).pipe(
            Effect.provide(makeFastLayer(ownerEnv)),
            Effect.ensuring(
              Effect.try(() => process.kill(ownerProc.pid, "SIGTERM")).pipe(
                Effect.ignore,
                Effect.andThen(
                  runLeaf(["server", "stop", pDemote], { env: baseEnv }).pipe(
                    Effect.ignore,
                  ),
                ),
              ),
            ),
          );

          // 3. Background watch revives a killed server, and terminating watch's process group
          //    leaves a persistent server up while a session server retires as "orphaned".
          const standInScript = p.join(dir, "harness-standin.ts");
          yield* fs.writeFileString(
            standInScript,
            `
import { spawn } from "node:child_process";

const [lifetime, page, leafBin] = process.argv.slice(2);
const env = { ...process.env, CLAUDE_CODE_SESSION_ID: "ending", CLAUDE_PID: String(process.pid) };
for (const args of [
  ["server", "start", "--lifetime", lifetime, page],
  ["page", "claim", page],
]) {
  const res = Bun.spawnSync([leafBin, ...args], { env, stdout: "ignore", stderr: "inherit" });
  if (res.exitCode !== 0) process.exit(res.exitCode);
}
const watch = spawn(leafBin, ["hook", "--harness", "claude-code", "--watch"], {
  env,
  stdio: ["pipe", "ignore", "ignore"],
  detached: true,
});
const watchExited = new Promise<void>((resolve) => {
  watch.once("exit", () => resolve());
});
watch.stdin!.write(JSON.stringify({ hook_event_name: "Stop", session_id: "ending" }));
watch.stdin!.end();
process.stdout.write("watching\\n");
await Bun.stdin.text();
try { process.kill(-watch.pid!, "SIGTERM"); } catch {}
await watchExited;
`,
          );

          for (const lifetime of ["persistent", "session"] as const) {
            const pWatch = yield* initPage(p.join(dir, `watch-${lifetime}`), baseEnv);
            const wStateHome = p.join(dir, `wstate-${lifetime}`);
            const wEnv = { ...baseEnv, XDG_STATE_HOME: wStateHome };
            const endStandIn = yield* Deferred.make<void>();
            const standIn = yield* spawner.spawn(
              ChildProcess.make(
                process.execPath,
                ["--no-install", standInScript, lifetime, pWatch, leafBin],
                {
                  env: { ...SCRUBBED_ENV, ...wEnv },
                  extendEnv: true,
                  stdin: {
                    stream: Stream.fromEffect(Deferred.await(endStandIn)).pipe(
                      Stream.flatMap(() => Stream.empty),
                    ),
                  },
                  stdout: "pipe",
                  stderr: "inherit",
                },
              ),
            );
            assert.strictEqual(
              (yield* waitFirstLine(standIn.stdout)).trim(),
              "watching",
            );

            yield* Effect.gen(function* () {
              const leases = yield* Leases;
              const home = yield* StateHome;
              const pageServices = yield* PageServices;

              yield* eventually(
                leases
                  .leaseSpeaksHere(home.sessionLeasePath("ending", "wait"))
                  .pipe(Effect.map((live) => (live ? true : undefined))),
              );
              const firstRec = yield* pageServices.runningServer(pWatch);
              assert.isDefined(firstRec);

              const [srvProc] = yield* serverProcsFor(pWatch);
              assert.isDefined(srvProc);
              process.kill(srvProc!.pid, "SIGTERM");

              const restarted = yield* eventually(
                pageServices
                  .runningServer(pWatch)
                  .pipe(
                    Effect.map((r) =>
                      r !== undefined && r.serverId !== firstRec!.serverId
                        ? r
                        : undefined,
                    ),
                  ),
              );

              // End stand-in harness (kills watch's process group and exits CLAUDE_PID).
              yield* Deferred.succeed(endStandIn, undefined);
              yield* standIn.exitCode;

              if (lifetime === "persistent") {
                assert.deepStrictEqual(
                  yield* pageServices.runningServer(pWatch),
                  restarted,
                );
              } else {
                // A server lets its lock go before it records its end.
                yield* eventually(
                  readObservations(pWatch, { types: ["server_exit"] }).pipe(
                    Effect.map((exits) => (exits.length > 1 ? true : undefined)),
                  ),
                );
              }

              const obs = yield* readObservations(pWatch, { types: ["server_exit"] });
              const pairs = obs.map((r) => [r["status"], r["reason"]]);
              assert.deepStrictEqual(
                pairs,
                lifetime === "persistent"
                  ? [[143, "signal"]]
                  : [
                      [143, "signal"],
                      [0, "orphaned"],
                    ],
              );
            }).pipe(
              Effect.provide(makeFastLayer(wEnv)),
              Effect.ensuring(
                runLeaf(["server", "stop", pWatch], { env: wEnv }).pipe(Effect.ignore),
              ),
            );
          }
        });
      }),
  );

  it.live(
    "re-vendors served pages under a live wait, enforces foreign/orphaned init rules, refuses malformed overlays, replaces old installs, and handles in-place plugin swaps",
    () =>
      withDir("leaf-jt-revendor-", (dir, fs, p) => {
        const stateHome = p.join(dir, "state");
        const configHome = p.join(dir, "config");
        const baseEnv = {
          XDG_STATE_HOME: stateHome,
          XDG_CONFIG_HOME: configHome,
          LEAF_RENDER_PASS: "off",
          LEAF_STDERR_APART: "0",
        };

        return Effect.gen(function* () {
          const spawner = yield* ChildProcessSpawner.ChildProcessSpawner;
          const leafBin = yield* launcher();

          // 1. `page init` (changed=false & changed=true) restarts served page under live `leaf wait`.
          const extraDir = p.join(dir, "extra");
          yield* fs.makeDirectory(extraDir);
          yield* fs.writeFileString(
            p.join(extraDir, "overrides.css"),
            "/* another selection */\n",
          );
          const extraArg = `./${p.relative(process.cwd(), extraDir)}`;

          for (const changed of [false, true]) {
            const sid = `wait-sess-${String(changed)}`;
            const env = {
              ...baseEnv,
              CLAUDE_CODE_SESSION_ID: sid,
              CLAUDE_PID: String(process.pid),
            };
            const page = yield* initPage(
              p.join(dir, `wait-init-${String(changed)}`),
              env,
            );
            const started = yield* runLeaf(["server", "start", page], {
              env,
            });
            assert.strictEqual(started.exitCode, 0, started.stdout + started.stderr);
            const url = JSON.parse(started.stdout).url as string;
            const stateUrl = new URL(url);
            stateUrl.pathname = "/api/state";

            yield* Effect.gen(function* () {
              const pageServices = yield* PageServices;
              const claims = yield* Claims;
              const leases = yield* Leases;
              const home = yield* StateHome;

              const beforeRec = (yield* pageServices.runningServer(page))!;
              const claimBefore = yield* claims.read(page);
              const layerBefore = yield* readLayerRecord(page);

              const waiter = yield* spawner.spawn(
                ChildProcess.make(leafBin, ["wait"], {
                  env: { ...SCRUBBED_ENV, ...env },
                  extendEnv: true,
                  stdin: "ignore",
                  stdout: "pipe",
                  stderr: "pipe",
                }),
              );
              const waitOutFiber = yield* Effect.forkChild(
                collectStreamText(waiter.stdout),
              );
              yield* eventually(
                leases
                  .leaseSpeaksHere(home.sessionLeasePath(sid, "wait"))
                  .pipe(Effect.map((live) => (live ? true : undefined))),
              );

              const initArgs = changed
                ? ["page", "init", "--package", extraArg, page]
                : ["page", "init", page];
              const rev = yield* runLeaf(initArgs, { env });
              assert.strictEqual(rev.exitCode, 0, rev.stdout + rev.stderr);

              const layerAfter = yield* readLayerRecord(page);
              assert.strictEqual(
                JSON.stringify(layerAfter) !== JSON.stringify(layerBefore),
                changed,
              );
              const resp = yield* Effect.promise(() => fetch(stateUrl.href));
              assert.strictEqual(
                resp.headers.get("leaf-server") !== beforeRec.serverId,
                changed,
              );
              const current = yield* pageServices.runningServer(page);
              assert.isDefined(current);
              assert.strictEqual(new URL(url).port, String(current!.port));
              assert.deepStrictEqual(yield* claims.read(page), claimBefore);

              // Comment after re-vendor wakes the still-watching `leaf wait`.
              yield* appendEvent(page, {
                kind: "comment",
                author: "user",
                revision: latestRevision(yield* readEvents(page))!,
                text: "still there?",
              });
              assert.strictEqual(Number(yield* waiter.exitCode), 0);
              const waited = JSON.parse(yield* Fiber.join(waitOutFiber)) as {
                readonly batches: ReadonlyArray<{
                  readonly page: string;
                  readonly events: ReadonlyArray<{ readonly text: string }>;
                }>;
              };
              assert.strictEqual(waited.batches[0]!.page, page);
              assert.strictEqual(waited.batches[0]!.events[0]!.text, "still there?");
            }).pipe(
              Effect.provide(makeFastLayer(env)),
              Effect.ensuring(
                runLeaf(["server", "stop", page], { env }).pipe(Effect.ignore),
              ),
            );
          }

          // 2. `page init` on foreign/orphaned services.
          for (const state of ["orphaned", "foreign"] as const) {
            const otherSid = `other-${state}`;
            const otherEnv = {
              ...baseEnv,
              CLAUDE_CODE_SESSION_ID: otherSid,
              CLAUDE_PID: String(process.pid),
            };
            const page = yield* initPage(p.join(dir, `svc-${state}`), otherEnv);
            const started = yield* runLeaf(["server", "start", page], {
              env: otherEnv,
            });
            assert.strictEqual(started.exitCode, 0, started.stdout + started.stderr);

            yield* Effect.gen(function* () {
              const pageServices = yield* PageServices;
              const sessions = yield* Sessions;
              const layerBefore = yield* readLayerRecord(page);
              if (state === "orphaned") yield* sessions.endSession(otherSid);
              const init = (session?: string) =>
                runLeaf(["page", "init", "--package", extraArg, page], {
                  env: {
                    ...baseEnv,
                    CLAUDE_CODE_SESSION_ID: session,
                    CLAUDE_PID: String(process.pid),
                  },
                });
              const layer = Effect.map(readLayerRecord(page), (record) =>
                JSON.stringify(record),
              );
              // Another session is refused, whether or not the page's own has ended.
              const res = yield* init("caller");
              assert.strictEqual(res.exitCode, 1);
              assert.include(
                res.stdout,
                state === "orphaned"
                  ? "that session ended without closing it"
                  : "that session has it open",
              );
              assert.isDefined(yield* pageServices.runningServer(page));
              assert.strictEqual(yield* layer, JSON.stringify(layerBefore));
              if (state === "orphaned") {
                const outside = yield* init();
                assert.strictEqual(outside.exitCode, 0, outside.stdout);
                assert.notStrictEqual(yield* layer, JSON.stringify(layerBefore));
                assert.isUndefined(yield* pageServices.runningServer(page));
                assert.strictEqual(
                  (yield* pageServices.readService(page))?.enabled,
                  true,
                );
              }
            }).pipe(
              Effect.provide(makeFastLayer(otherEnv)),
              Effect.ensuring(
                runLeaf(["server", "stop", page], { env: otherEnv }).pipe(
                  Effect.ignore,
                ),
              ),
            );
          }

          // 3. Refused re-vendor (`{broken` registry.json) leaves running server's Leaf-Server & Leaf-Layer untouched.
          const refEnv = {
            ...baseEnv,
            CLAUDE_CODE_SESSION_ID: "ref-sess",
            CLAUDE_PID: String(process.pid),
          };
          const pRef = yield* initPage(p.join(dir, "refused-revendor"), refEnv);
          const startedRef = yield* runLeaf(["server", "start", pRef], {
            env: refEnv,
          });
          assert.strictEqual(
            startedRef.exitCode,
            0,
            startedRef.stdout + startedRef.stderr,
          );
          const refStateUrl = new URL(JSON.parse(startedRef.stdout).url);
          refStateUrl.pathname = "/api/state";

          yield* Effect.gen(function* () {
            const readHeaders = () =>
              Effect.promise(async () => {
                const r = await fetch(refStateUrl.href);
                return [
                  r.headers.get("leaf-server"),
                  r.headers.get("leaf-layer"),
                ] as const;
              });
            const before = yield* readHeaders();
            const brokenOverlay = p.join(dir, "broken-overlay");
            yield* fs.makeDirectory(brokenOverlay);
            yield* fs.writeFileString(
              p.join(brokenOverlay, "registry.json"),
              "{broken",
            );
            const brokenArg = `./${p.relative(process.cwd(), brokenOverlay)}`;

            const res = yield* runLeaf(["page", "init", "--package", brokenArg, pRef], {
              env: refEnv,
            });
            assert.strictEqual(res.exitCode, 1);
            const parsed = JSON.parse(res.stdout) as {
              readonly findings: ReadonlyArray<{ readonly code: string }>;
            };
            assert.strictEqual(parsed.findings[0]?.code, "registry-json");
            assert.deepStrictEqual(yield* readHeaders(), before);
          }).pipe(
            Effect.ensuring(
              runLeaf(["server", "stop", pRef], { env: refEnv }).pipe(Effect.ignore),
            ),
          );

          // 4. `page init` replaces an old copied Leaf install's server onto the new layer,
          //    preserving URL, lifetime, claim, and idempotent comment attempts.
          const oldPlugin = yield* copyInstalledPlugin(
            p.join(dir, "plugins", "cache", "leaf", "leaf", "0a0a0a0a0a0a"),
            "0a0a0a0a0a0a",
          );
          const projectLayer = p.join(dir, "project-layer");
          yield* fs.makeDirectory(projectLayer);
          yield* fs.writeFileString(
            p.join(projectLayer, "overrides.css"),
            ":root { --lf-accent: red; }\n",
          );
          const projectArg = `./${p.relative(process.cwd(), projectLayer)}`;

          for (const lifetime of ["persistent", "session"] as const) {
            const sid = `replace-${lifetime}`;
            const env =
              lifetime === "persistent"
                ? baseEnv
                : {
                    ...baseEnv,
                    CLAUDE_CODE_SESSION_ID: sid,
                    CLAUDE_PID: String(process.pid),
                  };
            const page = yield* initPage(p.join(dir, `replace-${lifetime}`), env);
            const { server: oldServer, ready: reading } = yield* startLeaf(
              [
                "server",
                "run",
                page,
                ...(lifetime === "persistent" ? ["--lifetime", "persistent"] : []),
              ],
              env,
              p.join(oldPlugin, "bin", "leaf"),
            );
            assert.strictEqual(reading.lifetime, lifetime);

            yield* Effect.gen(function* () {
              const claims = yield* Claims;
              const pageServices = yield* PageServices;
              const priorOwner = yield* claims.read(page);
              const eventUrl = new URL(reading.url);
              eventUrl.pathname = "/api/event";
              const commentPayload = {
                kind: "comment",
                revision: 1,
                text: "Can the replacement route this?",
                attempt: "replacement_route_1",
              };
              const r1 = yield* Effect.promise(() =>
                fetch(eventUrl.href, {
                  method: "POST",
                  headers: { "Content-Type": "application/json" },
                  body: JSON.stringify(commentPayload),
                }),
              );
              assert.strictEqual(r1.status, 200);

              const reinit = yield* runLeaf(
                ["page", "init", "--package", projectArg, page],
                { env },
              );
              assert.strictEqual(reinit.exitCode, 0, reinit.stdout + reinit.stderr);
              assert.strictEqual(
                (yield* readLayerRecord(page))?.packages.at(-1),
                "./package-copies/project-layer",
              );
              yield* oldServer.exitCode;
              const after = yield* eventually(pageServices.runningServer(page));
              assert.strictEqual(after.port, Number(new URL(reading.url).port));
              assert.strictEqual(after.lifetime, lifetime);
              assert.deepStrictEqual(yield* claims.read(page), priorOwner);

              const r2 = yield* Effect.promise(() =>
                fetch(eventUrl.href, {
                  method: "POST",
                  headers: { "Content-Type": "application/json" },
                  body: JSON.stringify(commentPayload),
                }),
              );
              assert.strictEqual(r2.status, 200);
              const events = yield* readEvents(page);
              assert.deepStrictEqual(
                events.map((e) => e.kind),
                ["activation", "comment", "activation"],
              );
              assert.strictEqual(events[1]!["attempt"], "replacement_route_1");
              assert.strictEqual(events[2]!["revision"], 2);
            }).pipe(
              Effect.provide(makeFastLayer(env)),
              Effect.ensuring(
                runLeaf(["server", "stop", page], { env }).pipe(Effect.ignore),
              ),
            );
          }

          // 5. In-place plugin replacement keeps `--host 0.0.0.0` server working (LoadedCopyLayer)
          //    while a keep-alive TCP socket is open, and next Pi prompt delivers comment & moves server.
          const pluginDir = yield* copyInstalledPlugin(
            p.join(dir, "in-place", "leaf"),
            "0a0a0a0a0a0a",
          );
          const piEnv = {
            ...baseEnv,
            PI_SESSION_ID: "in-place-swap",
            LEAF_PI_PID: String(process.pid),
            LEAF_PI_WATCH: "1",
          };
          const pSwap = yield* initPage(p.join(dir, "in-place-page"), piEnv);
          const swapStart = yield* runScrubbed(
            p.join(pluginDir, "bin", "leaf"),
            ["server", "start", "--host", "0.0.0.0", pSwap],
            { env: piEnv, cwd: pluginDir },
          );
          assert.strictEqual(
            swapStart.exitCode,
            0,
            swapStart.stdout + swapStart.stderr,
          );
          const swapUrl = JSON.parse(swapStart.stdout).url as string;
          const swapParsed = new URL(swapUrl);

          yield* Effect.gen(function* () {
            const pageServices = yield* PageServices;
            const before = (yield* pageServices.runningServer(pSwap))!;

            // Hold an open HTTP/1.1 keep-alive connection across the swap.
            const gotState = yield* Deferred.make<string>();
            let buf = "";
            const conn = yield* Effect.acquireRelease(
              Effect.promise(() =>
                Bun.connect({
                  hostname: "127.0.0.1",
                  port: Number(swapParsed.port),
                  socket: {
                    data(_s, chunk) {
                      buf += new TextDecoder().decode(chunk);
                      if (buf.includes("\r\n\r\n")) {
                        Deferred.doneUnsafe(gotState, Exit.succeed(buf));
                      }
                    },
                  },
                }),
              ),
              (s) => Effect.sync(() => s.end()),
            );
            conn.write(
              `GET /api/state${swapParsed.search} HTTP/1.1\r\nHost: ${swapParsed.host}\r\nConnection: keep-alive\r\n\r\n`,
            );
            assert.include(yield* Deferred.await(gotState), "200 OK");

            // Swap the plugin directory in place and delete the previous copy.
            const replacement = yield* copyInstalledPlugin(
              p.join(dir, "in-place", "replacement"),
              "0b0b0b0b0b0b",
            );
            const previous = p.join(dir, "in-place", "previous");
            yield* fs.rename(pluginDir, previous);
            yield* fs.rename(replacement, pluginDir);
            yield* fs.remove(previous, { recursive: true });

            // Server still serves & takes comments from LoadedCopyLayer!
            const eventUrl = new URL(swapUrl);
            eventUrl.pathname = "/api/event";
            const postRes = yield* Effect.promise(() =>
              fetch(eventUrl.href, {
                method: "POST",
                headers: { "Content-Type": "application/json" },
                body: JSON.stringify({
                  kind: "comment",
                  revision: 1,
                  text: "Sent after the update",
                }),
              }),
            );
            assert.strictEqual(postRes.status, 200);
            assert.deepStrictEqual(yield* pageServices.runningServer(pSwap), before);

            // Next Pi prompt from the replacement copy delivers the comment & moves the server.
            const prompted = yield* runScrubbed(
              p.join(pluginDir, "bin", "leaf"),
              ["hook", "--harness", "pi"],
              {
                env: piEnv,
                stdin: JSON.stringify({
                  hook_event_name: "UserPromptSubmit",
                  session_id: "in-place-swap",
                }),
              },
            );
            assert.strictEqual(prompted.exitCode, 0, prompted.stderr);
            assert.include(prompted.stdout, "Sent after the update");

            const after = yield* eventually(
              pageServices
                .runningServer(pSwap)
                .pipe(
                  Effect.map((r) =>
                    r !== undefined && r.serverId !== before.serverId ? r : undefined,
                  ),
                ),
            );
            assert.strictEqual(after.port, Number(swapParsed.port));
            const stateCheckUrl = new URL(swapUrl);
            stateCheckUrl.pathname = "/api/state";
            const checkRes = yield* Effect.promise(() => fetch(stateCheckUrl.href));
            assert.strictEqual(checkRes.status, 200);
            assert.strictEqual(checkRes.headers.get("leaf-server"), after.serverId);
          }).pipe(
            Effect.provide(makeFastLayer(piEnv)),
            Effect.ensuring(
              runLeaf(["server", "stop", pSwap], { env: piEnv }).pipe(Effect.ignore),
            ),
          );
        });
      }),
  );

  it.live(
    "serves an Antigravity conversation's page while the app is closed, sends its comment once the app opens, and stops once the conversation is archived",
    () =>
      withDir("leaf-jt-agy-", (dir, fs, p) => {
        const sid = "agy-journey";
        const userHome = p.join(dir, "home");
        const appData = p.join(userHome, ".gemini", "antigravity");
        const sentFile = p.join(dir, "sent.jsonl");
        const env = {
          HOME: userHome,
          XDG_STATE_HOME: p.join(dir, "state"),
          XDG_CONFIG_HOME: p.join(dir, "config"),
          LEAF_RENDER_PASS: "off",
          SENT_FILE: sentFile,
        };
        const exe = p.join(dir, "language_server");

        return Effect.gen(function* () {
          const spawner = yield* ChildProcessSpawner.ChildProcessSpawner;
          for (const name of ["conversations", "annotations", "daemon"]) {
            yield* fs.makeDirectory(p.join(appData, name), { recursive: true });
          }
          yield* fs.writeFileString(p.join(appData, "conversations", `${sid}.db`), "");
          const source = p.join(dir, "language-server.ts");
          yield* fs.writeFileString(source, LANGUAGE_SERVER);
          const built = Bun.spawnSync(
            [process.execPath, "build", "--compile", source, "--outfile", exe],
            { cwd: dir },
          );
          assert.strictEqual(built.exitCode, 0, built.stderr.toString());
          const openApp = Effect.gen(function* () {
            const app = yield* spawner.spawn(
              ChildProcess.make(exe, [p.join(appData, "daemon")], {
                extendEnv: true,
                stdin: "ignore",
              }),
            );
            const { httpPort } = JSON.parse(yield* waitFirstLine(app.stdout)) as {
              readonly httpPort: number;
            };
            return { app, pid: Number(app.pid), address: `127.0.0.1:${httpPort}` };
          });
          const sent = fs.readFileString(sentFile).pipe(
            Effect.map((text) =>
              text
                .trim()
                .split("\n")
                .map(
                  (line) =>
                    JSON.parse(line) as {
                      readonly address: string;
                      readonly token: string;
                      readonly args: ReadonlyArray<string>;
                    },
                ),
            ),
            Effect.orElseSucceed(() => []),
          );

          const page = yield* initPage(p.join(dir, "page"), env);
          const before = yield* openApp;
          yield* Effect.gen(function* () {
            yield* claimPage(page, sid, "antigravity", "Antigravity", {
              kind: "antigravity",
              pid: before.pid,
            });
            yield* (yield* Sessions).closeTurn(sid);
          }).pipe(Effect.provide(makeFastLayer(env)));
          const started = yield* runLeaf(["server", "start", page], {
            env: { ...env, ANTIGRAVITY_CONVERSATION_ID: sid },
          });
          assert.strictEqual(started.exitCode, 0, started.stderr);
          const { url } = JSON.parse(started.stdout) as { readonly url: string };
          const at = (path: string) => {
            const address = new URL(path, url);
            address.search = new URL(url).search;
            return address.href;
          };
          const answers = Effect.promise(() =>
            fetch(at("api/state")).then(
              (response) => response.status,
              () => "down" as const,
            ),
          );
          const tab = yield* Effect.abortSignal;
          const news = yield* Effect.promise(() =>
            fetch(at("api/stream"), { signal: tab }),
          );
          assert.strictEqual(news.status, 200);

          // The app quits. A comment sent then waits, since nothing can take it.
          yield* before.app.kill({ killSignal: "SIGKILL" });
          const posted = yield* Effect.promise(() =>
            fetch(at("api/event"), {
              method: "POST",
              headers: { "Content-Type": "application/json" },
              body: JSON.stringify({
                kind: "comment",
                attempt: "att_agy_journey_1",
                revision: 1,
                anchor: { element: "title" },
                text: "Is Tuesday still right?",
              }),
            }).then((response) => response.json() as Promise<{ readonly ok: boolean }>),
          );
          assert.isTrue(posted.ok, JSON.stringify(posted));
          yield* eventually(
            readObservations(page, { types: ["wake_failed"] }).pipe(
              Effect.map((failed) => (failed.length > 0 ? true : undefined)),
            ),
          );
          assert.strictEqual(yield* answers, 200);
          assert.deepStrictEqual(yield* sent, []);

          // It opens again, as another process at another address, and gets the comment.
          const after = yield* openApp;
          yield* eventually(
            sent.pipe(Effect.map((all) => (all.length > 0 ? true : undefined))),
          );
          // Archived while the app is closed, the conversation holds nothing.
          yield* after.app.kill({ killSignal: "SIGKILL" });
          yield* fs.writeFileString(
            p.join(appData, "annotations", `${sid}.pbtxt`),
            "archived:true",
          );
          yield* eventually(
            answers.pipe(
              Effect.map((status) => (status === "down" ? true : undefined)),
            ),
          );
          yield* eventually(
            serverProcsFor(page).pipe(
              Effect.map((procs) => (procs.length === 0 ? true : undefined)),
            ),
          );
          const messages = yield* sent;
          assert.deepStrictEqual(
            messages.map(({ address, token }) => [address, token]),
            [[after.address, `tok-${after.pid}`]],
          );
          assert.include(messages[0]!.args, sid);
          assert.include(messages[0]!.args.at(-1), page);
        }).pipe(
          Effect.ensuring(
            runLeaf(["server", "stop", p.join(dir, "page")], { env }).pipe(
              Effect.ignore,
            ),
          ),
        );
      }),
  );
});
