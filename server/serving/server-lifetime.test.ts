/**
 * Server lifetime, restart-lock coordination, reconnect races, listing-publisher
 * backoff/deadline, lifetime supervisor fault/exit recording, Claude Code
 * job/desktop-app ownership, other-shape `SERVICE` records, and protocol renewal
 * contracts.
 */
import * as net from "node:net";
import { assert, it, vi } from "@effect/vitest";
import {
  Clock,
  ConfigProvider,
  DateTime,
  Deferred,
  Duration,
  Effect,
  Exit,
  Fiber,
  FileSystem,
  Layer,
  Path,
  PlatformError,
  Ref,
  Scope,
  Stream,
} from "effect";
import { TestClock } from "effect/testing";
import { Claims } from "../agents/claims";
import { Harnesses, type HarnessInstance } from "../agents/harnesses/index";
import { Presence } from "../agents/presence";
import { Reconnect } from "../agents/reconnect";
import { ServerControl } from "../agents/server-control";
import { Sessions } from "../agents/sessions";
import {
  claimPage,
  DEAD_PID,
  eventually,
  freeLoopbackPort,
  type TestEnv,
  waitForTestClockSleep,
  withEnv,
  Workspace,
  workspaceLayer,
} from "../agents/test-helpers";
import { checkServerState, type ServerStatus } from "../agents/watch";
import { runMainCli, servicesWithEnv } from "../commands/cli-test-helpers";
import { LiveLayer } from "../live-layer";
import {
  ServerSupersededError,
  cmdClaim,
  cmdStop,
  movePageServer,
  startManagedPageServer,
  startPage,
  withRestartingServer,
} from "../pages/hosting";
import { cmdInit } from "../pages/vendoring";
import { collectFindings } from "../platform/command-result";
import { FileLock } from "../platform/file-lock";
import * as fsOps from "../platform/fs-ops";
import { KERNEL_PROTOCOL, SERVER_LOCK } from "../platform/leases";
import { RefusedError } from "../platform/refusals";
import { activateSource } from "../records/activation";
import { writeRefusal } from "../records/admission";
import { readObservations } from "../records/observations";
import { withPageTransaction } from "../records/transaction";
import { LAYER_FILE, installProvenance } from "../source/layer";
import { EVENTS_FILE, OBSERVATIONS_FILE, canonicalPath } from "../storage/files";
import { StateHome } from "../storage/state-home";
import { noteServerFault, recordServerExit, watchServiceLifetime } from "./lifetime";
import { IDLE_LOOK_INTERVAL } from "./page-inputs";
import { pageListingPath, startListingPublisher } from "./listing-publisher";
import {
  PageServices,
  SERVICE,
  SERVICE_FILE,
  type ServiceRecord,
} from "./service-record";
import { NoopWakeLayer, SharedServingRuntimeLayer } from "./serving-test-helpers";

const PAGE_HTML =
  '<!doctype html><html lang="en"><head><meta charset="utf-8"><title>Lifetime</title></head>' +
  '<body><main class="layout-column"><h1 id="title">Lifetime</h1><p>Ship Tuesday.</p></main></body></html>\n';

const makeLifetimeLayer = (env: TestEnv) =>
  Layer.mergeAll(SharedServingRuntimeLayer, NoopWakeLayer).pipe(
    Layer.provideMerge(LiveLayer),
    Layer.provideMerge(ConfigProvider.layer(ConfigProvider.fromEnvRecord(env))),
    Layer.provideMerge(servicesWithEnv(env)),
  );

const LifetimeWorkspaceLayer = workspaceLayer((ws) => makeLifetimeLayer(ws.env), {
  prefix: "leaf-lt-",
  extraEnv: (dir, p) => ({
    XDG_CONFIG_HOME: p.join(dir, "config"),
    LEAF_RENDER_PASS: "off",
  }),
});

const claudeEnv = (env: TestEnv, sid: string): TestEnv => ({
  ...env,
  CLAUDE_CODE_SESSION_ID: sid,
  CLAUDE_PID: String(process.pid),
});

const initPage = Effect.fnUntraced(function* (pageDir: string) {
  const fs = yield* FileSystem.FileSystem;
  const p = yield* Path.Path;
  yield* cmdInit(pageDir, { selected: [] });
  const canon = yield* canonicalPath(pageDir);
  yield* fs.writeFileString(p.join(canon, "index.html"), PAGE_HTML);
  const act = yield* activateSource(canon);
  assert.isNull(act.error);
  return canon;
});

const writeService = (pageDir: string, overrides: Partial<ServiceRecord> = {}) =>
  PageServices.use((s) =>
    s.writeService(pageDir, {
      host: "127.0.0.1",
      bind: "127.0.0.1",
      port: 41000,
      enabled: true,
      lifetime: "persistent",
      runtime: {},
      serverId: "fixture-server",
      ...overrides,
    }),
  );

const setLayerProtocol = Effect.fnUntraced(function* (
  pageDir: string,
  protocol: string,
) {
  const fs = yield* FileSystem.FileSystem;
  const p = yield* Path.Path;
  const layerPath = p.join(pageDir, LAYER_FILE);
  const current = JSON.parse(yield* fs.readFileString(layerPath)) as Record<
    string,
    unknown
  >;
  yield* fs.writeFileString(
    layerPath,
    JSON.stringify({ ...current, format: `leaf-layer/${protocol}` }),
  );
});

/**
 * Stand in for a server with an unreadable/incompatible `service.json`: holds
 * `server.lock` until `service.json` disappears or is rewritten.
 */
const startIncompatibleServiceServer = Effect.fnUntraced(function* (pageDir: string) {
  const fs = yield* FileSystem.FileSystem;
  const p = yield* Path.Path;
  const recordPath = p.join(pageDir, SERVICE_FILE);
  const initial = JSON.stringify({ enabled: true, legacy: 1 });
  yield* fs.writeFileString(recordPath, initial);
  const lease = yield* Scope.make();
  yield* FileLock.use((locks) => locks.acquire(p.join(pageDir, SERVER_LOCK))).pipe(
    Scope.provide(lease),
  );
  yield* eventually(
    fs.readFileString(recordPath).pipe(
      Effect.map((text) => (text === initial ? undefined : true)),
      Effect.orElseSucceed(() => true),
    ),
  ).pipe(Effect.andThen(Scope.close(lease, Exit.void)), Effect.forkScoped);
  return recordPath;
});

it.layer(LifetimeWorkspaceLayer, {
  excludeTestServices: true,
  buildPerTest: true,
})("serving/server-lifetime contracts", (it) => {
  it.effect(
    "coordinates cmdStop, cmdClaim, interrupted replacement, deadline-0 down renewal, and failed changes around withRestartingServer",
    () =>
      Effect.gen(function* () {
        const { at, env, path: p } = yield* Workspace;
        const fileLock = yield* FileLock;
        const pageServices = yield* PageServices;
        const claims = yield* Claims;
        const reconnect = yield* Reconnect;
        const harnesses = yield* Harnesses;

        yield* Effect.gen(function* () {
          // 1. cmdStop during withRestartingServer disables service.json so restart stays down.
          const stopPage = yield* initPage(at("stop-during"));
          const port = freeLoopbackPort();
          yield* writeService(stopPage, {
            port,
            enabled: true,
            lifetime: "persistent",
          });
          const restartEntered = yield* Deferred.make<void>();
          const stopFinished = yield* Deferred.make<void>();
          const stopFiber = yield* Deferred.await(restartEntered).pipe(
            Effect.andThen(cmdStop(stopPage)),
            Effect.tap(() => Deferred.succeed(stopFinished, undefined)),
            Effect.forkChild,
          );
          yield* withRestartingServer(
            stopPage,
            Effect.gen(function* () {
              yield* Deferred.succeed(restartEntered, undefined);
              yield* Deferred.await(stopFinished);
            }),
          );
          assert.isFalse(yield* Fiber.join(stopFiber));
          assert.strictEqual(
            (yield* pageServices.readService(stopPage))?.enabled,
            false,
          );
          assert.isUndefined(yield* pageServices.runningServer(stopPage));

          // 2. Replacement cut short leaves enabled=true, serverId="" so Reconnect.toServe still finds it.
          const cutPage = yield* initPage(at("cut-short"));
          yield* claimPage(cutPage, "s1");
          const h1 = (yield* harnesses.fromEnv)!;
          yield* writeService(cutPage, {
            port: freeLoopbackPort(),
            enabled: true,
            lifetime: "session",
            serverId: "fixture-server",
          });
          const failed = yield* withRestartingServer(
            cutPage,
            Effect.gen(function* () {
              const mid = yield* pageServices.readService(cutPage);
              assert.strictEqual(mid?.enabled, true);
              assert.strictEqual(mid?.serverId, "");
              assert.deepStrictEqual(yield* reconnect.toServe(h1), [cutPage]);
              return yield* new RefusedError({ reason: "cut short" });
            }),
          ).pipe(Effect.flip, Effect.ensuring(cmdStop(cutPage).pipe(Effect.ignore)));
          assert.include(failed.message, "cut short");

          // 3. Hook past deadline (0ms) still renews a page whose server is already down.
          const downPage = yield* initPage(at("down-deadline"));
          yield* claimPage(downPage, "s1");
          yield* writeService(downPage, {
            port: freeLoopbackPort(),
            enabled: true,
            lifetime: "session",
            serverId: "",
          });
          let blockRan = false;
          yield* withRestartingServer(
            downPage,
            Effect.sync(() => {
              blockRan = true;
            }),
            { deadline: Duration.zero },
          ).pipe(Effect.ensuring(cmdStop(downPage).pipe(Effect.ignore)));
          assert.isTrue(blockRan);

          // 4. cmdClaim from s2 during s1's transaction inside withRestartingServer waits on events.jsonl,
          //    then takes the page served for s2.
          const racePage = yield* initPage(at("claim-race"));
          yield* Effect.gen(function* () {
            yield* claimPage(racePage, "s1");
            yield* writeService(racePage, {
              port: freeLoopbackPort(),
              enabled: true,
              lifetime: "session",
              serverId: "",
            });
            const raceEvents = p.join(racePage, EVENTS_FILE);
            const claimGate = yield* Deferred.make<void>();
            const claimEnteredLock = yield* Deferred.make<void>();
            const s2SpyLock = FileLock.of({
              ...fileLock,
              withLock: (fp, use, opts) =>
                (fp === raceEvents
                  ? Deferred.succeed(claimEnteredLock, undefined)
                  : Effect.void
                ).pipe(Effect.andThen(fileLock.withLock(fp, use, opts))),
            });
            const claimFiber = yield* Deferred.await(claimGate).pipe(
              Effect.andThen(
                cmdClaim(racePage).pipe(
                  Effect.provideService(FileLock, s2SpyLock),
                  withEnv(claudeEnv(env, "s2")),
                ),
              ),
              Effect.forkChild,
            );
            let holderDuringBlock: string | undefined;
            yield* withRestartingServer(
              racePage,
              withPageTransaction(racePage, {}, () =>
                Effect.gen(function* () {
                  yield* Deferred.succeed(claimGate, undefined);
                  yield* Deferred.await(claimEnteredLock);
                  holderDuringBlock = (yield* claims.read(racePage))?.claim.id;
                }),
              ),
            );
            yield* Fiber.join(claimFiber);
            assert.strictEqual(holderDuringBlock, "s1");
            assert.strictEqual((yield* claims.read(racePage))?.claim.id, "s2");
            assert.strictEqual(
              (yield* pageServices.readService(racePage))?.enabled,
              true,
            );
          }).pipe(Effect.ensuring(cmdStop(racePage).pipe(Effect.ignore)));

          // 5. Failed change inside withRestartingServer brings persistent server back at same URL,
          //    and preserves its own error even if revival fails on a newer-protocol page.
          const failPage = yield* initPage(at("failed-change"));
          const started = yield* startPage(failPage, { lifetime: "persistent" });
          yield* Effect.gen(function* () {
            const failChange = () =>
              withRestartingServer(
                failPage,
                Effect.fail(new RefusedError({ reason: "the change failed" })),
              ).pipe(Effect.flip);

            const err1 = yield* failChange();
            assert.strictEqual(err1.message, "the change failed");
            const after1 = yield* eventually(pageServices.runningServer(failPage));
            assert.strictEqual(after1.port, Number(new URL(started.url).port));

            yield* setLayerProtocol(failPage, "999.0");
            const err2 = yield* failChange();
            assert.strictEqual(err2.message, "the change failed");
            assert.isUndefined(yield* pageServices.runningServer(failPage));
          }).pipe(Effect.ensuring(cmdStop(failPage).pipe(Effect.ignore)));
        }).pipe(withEnv(claudeEnv(env, "s1")));
      }),
    { tags: ["integration"] },
  );

  it.effect(
    "guards Reconnect.serveAgain against mid-claim takeover, skips ended/already-moved servers in moveServers, and leaves the server of a page this Leaf can't serve running in movePageServer",
    () =>
      Effect.gen(function* () {
        const { at, dir, env, fs, path: p } = yield* Workspace;
        const claims = yield* Claims;
        const sessions = yield* Sessions;
        const pageServices = yield* PageServices;
        const harnesses = yield* Harnesses;
        yield* Effect.gen(function* () {
          const h1: HarnessInstance = (yield* harnesses.fromEnv)!;
          const hOther: HarnessInstance = {
            name: "claude-code",
            session: "other",
            agent: "Claude",
          };

          // 1. Page taken by `other` after `prepare` and before publishing the claim stays taken.
          const takenPage = yield* initPage(at("taken"));
          yield* claimPage(takenPage, "s1");
          yield* writeService(takenPage, {
            port: freeLoopbackPort(),
            enabled: true,
            lifetime: "session",
            serverId: "",
          });
          const spyClaims = Claims.of({
            ...claims,
            prepare: (harness, pg, cwd) =>
              claims
                .prepare(harness, pg, cwd)
                .pipe(
                  Effect.tap(() =>
                    harness.session === "s1"
                      ? claims
                          .prepare(hOther, takenPage, dir)
                          .pipe(Effect.flatMap((c) => claims.publish(takenPage, c)))
                      : Effect.void,
                  ),
                ),
          });
          const takenReconnect = yield* Reconnect.pipe(
            Effect.provide(
              Layer.fresh(Reconnect.layer).pipe(
                Layer.provide(Layer.succeed(Claims, spyClaims)),
              ),
            ),
          );
          const findings = yield* takenReconnect.serveAgain(
            h1,
            yield* Clock.currentTimeMillis,
            dir,
          );
          assert.isTrue(
            findings.some((f) => f.text.includes("another session has taken the page")),
            JSON.stringify(findings),
          );
          assert.strictEqual((yield* claims.holder(takenPage))?.claim.id, "other");

          // 2. moveServers skips a page whose session ended after toMove became true.
          const endedPage = yield* initPage(at("ended"));
          yield* claimPage(endedPage, "s1");
          const endedPort = freeLoopbackPort();
          yield* writeService(endedPage, {
            port: endedPort,
            enabled: true,
            lifetime: "session",
            serverId: "srv-ended",
            runtime: { path: "/elsewhere", commit: "0a0a0a0a0a0a", dirty: false },
          });
          let moveCalled = false;
          const failMove = Layer.succeed(
            ServerControl,
            ServerControl.of({
              revive: () => Effect.undefined,
              moveServer: () =>
                Effect.sync(() => {
                  moveCalled = true;
                }),
            }),
          );
          yield* Effect.scoped(
            Effect.gen(function* () {
              const fileLock = yield* FileLock;
              const lockPath = p.join(endedPage, SERVER_LOCK);
              const lease = yield* fileLock.acquire(lockPath);
              yield* fsOps.writeLeaseFd(lease.fd, "srv-ended");

              const rec = yield* Reconnect.pipe(
                Effect.provide(
                  Layer.fresh(Reconnect.layer).pipe(Layer.provide(failMove)),
                ),
              );
              assert.isTrue(yield* rec.toMove(h1, yield* claims.read(endedPage)));
              yield* sessions.endHarnessInstance("s1");
              yield* rec.moveServers(h1);
              assert.isFalse(moveCalled);
            }),
          );

          // 3. moveServers skips a page another start already moved onto this Leaf.
          const movedPage = yield* initPage(at("moved"));
          yield* claimPage(movedPage, "s1");
          const movedPort = freeLoopbackPort();
          yield* writeService(movedPage, {
            port: movedPort,
            enabled: true,
            lifetime: "session",
            serverId: "srv-moved",
            runtime: { path: "/elsewhere", commit: "0a0a0a0a0a0a", dirty: false },
          });
          const ownRuntime = yield* pageServices.readService(movedPage);
          assert.isDefined(ownRuntime);
          yield* Effect.scoped(
            Effect.gen(function* () {
              const fileLock = yield* FileLock;
              const lockPath = p.join(movedPage, SERVER_LOCK);
              const lease = yield* fileLock.acquire(lockPath);
              yield* fsOps.writeLeaseFd(lease.fd, "srv-moved");

              const currentRuntime = yield* installProvenance({ includePath: true });
              yield* pageServices.writeService(movedPage, {
                ...ownRuntime!,
                runtime: { ...currentRuntime, protocol: KERNEL_PROTOCOL },
              });
              // Already on this Leaf -> toMove is false and moveServers leaves the server alone.
              let movedAgain = false;
              const spyMove = Layer.succeed(
                ServerControl,
                ServerControl.of({
                  revive: () => Effect.undefined,
                  moveServer: () =>
                    Effect.sync(() => {
                      movedAgain = true;
                    }),
                }),
              );
              const rec = yield* Reconnect.pipe(
                Effect.provide(
                  Layer.fresh(Reconnect.layer).pipe(Layer.provide(spyMove)),
                ),
              );
              assert.isFalse(yield* rec.toMove(h1, yield* claims.read(movedPage)));
              yield* rec.moveServers(h1);
              assert.isFalse(movedAgain);
              assert.strictEqual(
                (yield* pageServices.runningServer(movedPage))?.serverId,
                "srv-moved",
              );
            }),
          );

          // 4. movePageServer refuses a page with a broken stylesheet, or a newer layer,
          // without stopping its running server.
          const newerPage = yield* initPage(at("newer-move"));
          yield* startPage(newerPage, { lifetime: "persistent" });
          yield* Effect.gen(function* () {
            const before = yield* pageServices.runningServer(newerPage);
            assert.isDefined(before);
            const refusal = movePageServer(newerPage).pipe(Effect.flip);
            const layerFile = p.join(newerPage, "layer.json");
            const kit = p.join(newerPage, "package-copies", "kit");
            yield* fs.makeDirectory(kit, { recursive: true });
            yield* fs.writeFileString(p.join(kit, "theme.css"), ":root } {");
            const selected = {
              ...JSON.parse(yield* fs.readFileString(layerFile)),
              packages: ["./package-copies/kit"],
            };
            yield* fs.writeFileString(layerFile, JSON.stringify(selected));
            // Give the running server a different runtime provenance so movePageServer validates it.
            yield* pageServices.writeService(newerPage, {
              ...before!,
              runtime: { path: "/elsewhere", commit: "0a0a0a0a0a0a", dirty: false },
            });
            assert.include((yield* refusal).message, "theme.css syntax error");
            yield* setLayerProtocol(newerPage, "999.0");
            assert.instanceOf(yield* refusal, RefusedError);
            // Original server still runs untouched.
            assert.strictEqual(
              (yield* pageServices.runningServer(newerPage))?.serverId,
              before!.serverId,
            );
          }).pipe(Effect.ensuring(cmdStop(newerPage).pipe(Effect.ignore)));
        }).pipe(withEnv(claudeEnv(env, "s1")));
      }),
    { tags: ["integration"] },
  );

  it.effect(
    "notes server faults across trace-lock contention, records watchServiceLifetime reasons/corrupt-claim resilience, and skips emptied pages",
    () =>
      Effect.gen(function* () {
        const { at, fs, path: p } = yield* Workspace;
        const fileLock = yield* FileLock;
        const page = yield* initPage(at("sup"));

        // 1. noteServerFault skips while observations.jsonl lock is held, then records once and dedupes.
        const tracePath = p.join(page, OBSERVATIONS_FILE);
        const fault = new RangeError("persistent fault");
        const whileLocked = yield* fileLock.withLock(tracePath, () =>
          noteServerFault(page, "probe_failed", fault, null),
        );
        assert.isNull(whileLocked);
        const noted = yield* noteServerFault(page, "probe_failed", fault, whileLocked);
        assert.isNotNull(noted);
        yield* noteServerFault(page, "probe_failed", fault, noted);
        assert.strictEqual(
          (yield* readObservations(page, { types: ["probe_failed"] })).length,
          1,
        );

        // 2. watchServiceLifetime: disabled -> "stopped", unclaimed session -> "orphaned".
        //    A stop is heard as it is written, however far off the next poll is.
        yield* writeService(page, { enabled: true, lifetime: "persistent" });
        const looked = yield* Deferred.make<void>();
        const watching = yield* watchServiceLifetime(page, "fixture-server", {
          pollMs: 3_600_000,
        }).pipe(
          Effect.updateService(PageServices, (real) =>
            PageServices.of({
              ...real,
              readService: (pageDir) =>
                real
                  .readService(pageDir)
                  .pipe(Effect.ensuring(Deferred.succeed(looked, undefined))),
            }),
          ),
          Effect.forkScoped,
        );
        yield* Deferred.await(looked);
        yield* writeService(page, { enabled: false, lifetime: "persistent" });
        const stoppedReason = yield* Fiber.join(watching);
        assert.strictEqual(stoppedReason, "stopped");
        yield* recordServerExit(page, 0, stoppedReason);

        yield* writeService(page, { enabled: true, lifetime: "session" });
        const orphanedReason = yield* Effect.scoped(
          watchServiceLifetime(page, "fixture-server", {
            pollMs: 10,
            orphanGraceMs: 20,
          }),
        );
        assert.strictEqual(orphanedReason, "orphaned");
        yield* recordServerExit(page, 0, orphanedReason);

        assert.deepStrictEqual(
          (yield* readObservations(page, { types: ["server_exit"] })).map((r) => [
            r["source"],
            r["status"],
            r["reason"],
          ]),
          [
            ["server", 0, "stopped"],
            ["server", 0, "orphaned"],
          ],
        );

        // 3. Failing claim-holder check logs `lifetime_check_failed` once while ticks repeat,
        //    and subsequent disable still lands cleanly with "stopped".
        yield* writeService(page, { enabled: true, lifetime: "session" });
        const thirdTick = yield* Deferred.make<void>();
        let holderCalls = 0;
        const supervisor = yield* Effect.forkChild(
          Effect.scoped(
            watchServiceLifetime(page, "fixture-server", {
              pollMs: 15,
              orphanGraceMs: 50,
            }).pipe(
              Effect.updateService(Claims, (real) =>
                Claims.of({
                  ...real,
                  holder: (target) =>
                    Effect.gen(function* () {
                      holderCalls += 1;
                      if (holderCalls >= 3) {
                        yield* Deferred.succeed(thirdTick, undefined);
                      }
                      return yield* PlatformError.systemError({
                        _tag: "Unknown",
                        module: "FileSystem",
                        method: "readFileString",
                        pathOrDescriptor: target,
                        description: "simulated I/O failure",
                      });
                    }),
                }),
              ),
            ),
          ),
        );
        // Wait until tick 3 starts, proving tick 1 logged the fault and tick 2 deduplicated it.
        yield* Deferred.await(thirdTick);
        yield* writeService(page, { enabled: false, lifetime: "session" });
        assert.strictEqual(yield* Fiber.join(supervisor), "stopped");
        const checkFailures = yield* readObservations(page, {
          types: ["lifetime_check_failed"],
        });
        assert.strictEqual(checkFailures.length, 1);
        assert.strictEqual(checkFailures[0]!["source"], "server");

        // 4. Contended observations.jsonl lock skips recordServerExit without blocking.
        yield* fileLock.withLock(tracePath, () =>
          recordServerExit(page, 1, "serve-ended"),
        );
        assert.strictEqual(
          (yield* readObservations(page, { types: ["server_exit"] })).length,
          2,
        );

        // 5. Emptied page directory (no events.jsonl) is served until its tabs could have heard,
        //    then retires without recreating observations.jsonl.
        yield* fs.remove(tracePath);
        yield* fs.remove(p.join(page, "events.jsonl"));
        yield* SERVICE.remove(p.join(page, SERVICE_FILE));
        const emptiedReason = yield* Effect.scoped(
          watchServiceLifetime(page, "fixture-server", {
            pollMs: 10,
            orphanGraceMs: 20,
            deletedGraceMs: 20,
          }),
        );
        assert.strictEqual(emptiedReason, "stopped");
        yield* recordServerExit(page, 0, emptiedReason);
        assert.isFalse(yield* fs.exists(tracePath));
      }),
  );

  it.effect(
    "serves a page whose session is closed for as long as a browser asks for it, and for a while after",
    () =>
      Effect.gen(function* () {
        const { at } = yield* Workspace;
        const page = yield* initPage(at("page"));
        yield* writeService(page, { lifetime: "session" });
        yield* claimPage(page, "closed-session");
        const open = yield* Ref.make(true);
        const lastRequestAt = yield* Ref.make(0);
        const looks = yield* Ref.make(0);
        const watch = (unattendedGraceMs: number) =>
          watchServiceLifetime(page, "fixture-server", {
            pollMs: 10,
            orphanGraceMs: 20,
            unattendedGraceMs,
            lastRequestAt: Ref.get(lastRequestAt),
            sessionOpen: ({ claim }) => {
              assert.strictEqual(claim.id, "closed-session");
              return Ref.update(looks, (n) => n + 1).pipe(
                Effect.andThen(Ref.get(open)),
              );
            },
          }).pipe(Effect.scoped);
        const goesOn = (served: Fiber.Fiber<unknown>) =>
          Effect.gen(function* () {
            const from = yield* Ref.get(looks);
            yield* eventually(
              Ref.get(looks).pipe(Effect.map((n) => (n > from + 5 ? n : undefined))),
            );
            assert.isUndefined(served.pollUnsafe());
          });

        // While a process has the session open, then while a browser asks.
        const served = yield* Effect.forkChild(watch(20));
        yield* goesOn(served);
        yield* Ref.set(lastRequestAt, Number.MAX_SAFE_INTEGER);
        yield* Ref.set(open, false);
        yield* goesOn(served);
        yield* Ref.set(lastRequestAt, 0);
        assert.strictEqual(yield* Fiber.join(served), "orphaned");

        // With neither, for the grace, unless the session ends.
        const waiting = yield* Effect.forkChild(watch(3_600_000));
        yield* goesOn(waiting);
        yield* (yield* Sessions).endSession("closed-session");
        assert.strictEqual(yield* Fiber.join(waiting), "orphaned");
      }),
  );

  it.effect(
    "scopes Claude Code job and desktop-app ownership to their own sessions and tracks full job/app server lifetimes",
    () =>
      Effect.gen(function* () {
        const { at, dir, env, fs, path: p } = yield* Workspace;
        const homeSpy = vi.spyOn(fsOps, "homeDir").mockReturnValue(dir);
        yield* Effect.addFinalizer(() => Effect.sync(() => homeSpy.mockRestore()));

        const claims = yield* Claims;
        const sessions = yield* Sessions;
        const harnesses = yield* Harnesses;
        const presence = yield* Presence;

        // 1. Inherited CLAUDE_JOB_DIR for another session uses pid; missing state.json refuses.
        const jobDir = at("inherited-job");
        yield* fs.makeDirectory(jobDir);
        yield* fs.writeFileString(
          p.join(jobDir, "state.json"),
          JSON.stringify({ sessionId: "the-job" }),
        );
        yield* Effect.gen(function* () {
          const h = (yield* harnesses.fromEnv)!;
          assert.deepStrictEqual(yield* harnesses.owner(h), {
            kind: "conversation",
            pid: process.pid,
          });
          yield* fs.remove(p.join(jobDir, "state.json"));
          const err = yield* harnesses.owner(h).pipe(Effect.flip);
          assert.include(err.reason, "names no job record");
        }).pipe(
          withEnv({
            ...env,
            CLAUDE_JOB_DIR: jobDir,
            CLAUDE_CODE_SESSION_ID: "nested",
            CLAUDE_PID: String(process.pid),
          }),
        );

        // 2. Inherited CLAUDE_CODE_HOST_SESSION_ID for another or unrecorded app falls back to pid.
        const appDir = at(
          "Library/Application Support/Claude/claude-code-sessions/acct/org",
        );
        yield* fs.makeDirectory(appDir, { recursive: true });
        const appRecord = p.join(appDir, "local_one.json");
        yield* fs.writeFileString(
          appRecord,
          JSON.stringify({ cliSessionId: "the-app", isArchived: false }),
        );
        for (const host of ["local_one", "local_unrecorded"]) {
          const owner = yield* harnesses.fromEnv.pipe(
            Effect.flatMap((h) => harnesses.owner(h!)),
            withEnv({
              ...env,
              CLAUDE_CODE_HOST_SESSION_ID: host,
              CLAUDE_CODE_SESSION_ID: "nested",
              CLAUDE_PID: String(process.pid),
            }),
          );
          assert.deepStrictEqual(owner, { kind: "conversation", pid: process.pid });
        }

        // 3. Desktop app session survives endHarnessInstance, preserves generation, and retires when archived.
        yield* fs.writeFileString(
          appRecord,
          JSON.stringify({ cliSessionId: "app-session", isArchived: false }),
        );
        yield* Effect.gen(function* () {
          const page = yield* initPage(at("app-page"));
          yield* cmdClaim(page);
          yield* writeService(page, { enabled: true, lifetime: "session" });
          const gen = (yield* claims.read(page))!.claim.generation;

          yield* sessions.endHarnessInstance("app-session");

          const h = (yield* harnesses.fromEnv)!;
          assert.strictEqual(
            (yield* sessions.ensure("app-session", yield* harnesses.owner(h)))
              .generation,
            gen,
          );
          assert.isTrue(yield* claims.isActive(yield* claims.read(page)));

          // Naming another session makes the claim inactive; archiving retires the server.
          yield* fs.writeFileString(
            appRecord,
            JSON.stringify({ cliSessionId: "after-clear", isArchived: false }),
          );
          assert.isFalse(yield* claims.isActive(yield* claims.read(page)));
          yield* fs.writeFileString(
            appRecord,
            JSON.stringify({ cliSessionId: "app-session", isArchived: true }),
          );
          const retired = yield* Effect.scoped(
            watchServiceLifetime(page, "fixture-server", {
              pollMs: 10,
              orphanGraceMs: 20,
            }),
          );
          assert.strictEqual(retired, "orphaned");
        }).pipe(
          withEnv({
            ...env,
            CLAUDE_CODE_HOST_SESSION_ID: "local_one",
            CLAUDE_CODE_SESSION_ID: "app-session",
            CLAUDE_PID: String(DEAD_PID),
          }),
        );

        // 4. Background job session survives endHarnessInstance (turn closed), retires when state.json is deleted.
        const bgJobDir = at("bg-job");
        yield* fs.makeDirectory(bgJobDir);
        yield* fs.writeFileString(
          p.join(bgJobDir, "state.json"),
          JSON.stringify({ sessionId: "bg-job" }),
        );
        yield* Effect.gen(function* () {
          const page = yield* initPage(at("bg-page"));
          yield* cmdClaim(page);
          yield* writeService(page, { enabled: true, lifetime: "session" });

          yield* sessions.endHarnessInstance("bg-job");
          const lc = yield* sessions.readLifecycle("bg-job");
          assert.strictEqual(lc?.turn.kind, "closed");
          assert.deepStrictEqual(
            (yield* claims.held("bg-job")).map((h) => h.claim.page),
            [page],
          );
          assert.strictEqual((yield* presence.presence(page, [])).session_alive, true);

          yield* fs.remove(p.join(bgJobDir, "state.json"));
          const retired = yield* Effect.scoped(
            watchServiceLifetime(page, "fixture-server", {
              pollMs: 10,
              orphanGraceMs: 20,
            }),
          );
          assert.strictEqual(retired, "orphaned");
          assert.deepStrictEqual(yield* claims.held("bg-job"), []);
          assert.strictEqual((yield* presence.presence(page, [])).session_alive, false);
        }).pipe(
          withEnv({
            ...env,
            CLAUDE_JOB_DIR: bgJobDir,
            CLAUDE_CODE_SESSION_ID: "bg-job",
            CLAUDE_PID: String(DEAD_PID),
          }),
        );
      }),
  );

  it.effect(
    "stops, replaces, and re-vendors cleanly over servers with an incompatible `service.json`",
    () =>
      Effect.gen(function* () {
        const { at, fs, path: p } = yield* Workspace;
        const pageServices = yield* PageServices;
        const fileLock = yield* FileLock;

        // 1. cmdStop removes an unreadable `service.json` and stops its running server.
        const p2 = yield* initPage(at("stop-incompatible"));
        const old2 = yield* startIncompatibleServiceServer(p2);
        assert.isUndefined(yield* pageServices.readService(p2));
        assert.isTrue(yield* cmdStop(p2));
        assert.isFalse(yield* fs.exists(old2));
        assert.isFalse(yield* fileLock.probeHeld(p.join(p2, SERVER_LOCK)));

        // 2. startPage ends the incompatible server and serves the page at a fresh address.
        const p3 = yield* initPage(at("start-over"));
        yield* startIncompatibleServiceServer(p3);
        const started = yield* startPage(p3, { lifetime: "persistent" });
        yield* Effect.gen(function* () {
          assert.isDefined(yield* pageServices.readService(p3));
          const resp = yield* Effect.promise(() => fetch(started.url));
          assert.strictEqual(resp.status, 200);
        }).pipe(Effect.ensuring(cmdStop(p3).pipe(Effect.ignore)));

        // 3. withRestartingServer stops the incompatible server, leaves it down, and notes "stays down".
        const p4 = yield* initPage(at("revendor-over"));
        const old4 = yield* startIncompatibleServiceServer(p4);
        let lockHeldInsideBlock = true;
        const { findings } = yield* collectFindings(
          withRestartingServer(
            p4,
            fileLock.probeHeld(p.join(p4, SERVER_LOCK)).pipe(
              Effect.map((held) => {
                lockHeldInsideBlock = held;
              }),
            ),
          ),
        );
        assert.isFalse(lockHeldInsideBlock);
        assert.isFalse(yield* fs.exists(old4));
        assert.isTrue(findings.some((f) => f.text.includes("stays down")));
      }),
    { tags: ["integration"] },
  );

  it.effect(
    "enforces protocol renewal across server start/run, uncomposable held-page recovery without looping, and renewal over another SERVICE shape",
    () =>
      Effect.gen(function* () {
        const { at, env, fs, path: p } = yield* Workspace;
        const claims = yield* Claims;
        const envFor = (sid: string) => ({
          ...claudeEnv(env, sid),
          LEAF_STDERR_APART: "0",
        });

        // 1. server start & server run refuse an older-protocol page held by another live session until claimed.
        const page = yield* initPage(at("older"));
        yield* cmdClaim(page).pipe(withEnv(envFor("other")));
        yield* setLayerProtocol(page, "0.1");
        const layerBefore = yield* fs.readFileString(p.join(page, LAYER_FILE));
        for (const subcommand of ["start", "run"]) {
          const refused = yield* runMainCli(["server", subcommand, page], {
            env: envFor("taker"),
          });
          assert.notStrictEqual(refused.exitCode, 0);
          assert.include(refused.stdout + refused.stderr, `leaf page claim ${page}`);
        }
        assert.strictEqual((yield* claims.read(page))?.claim.id, "other");
        assert.strictEqual(
          yield* fs.readFileString(p.join(page, LAYER_FILE)),
          layerBefore,
        );
        for (const args of [
          ["page", "claim", page],
          ["server", "start", page],
          ["server", "stop", page],
          ["page", "close", page],
        ]) {
          const ran = yield* runMainCli(args, { env: envFor("taker") });
          assert.strictEqual(ran.exitCode, 0, ran.stdout + ran.stderr);
        }

        // 2. Following refusals repairs an uncomposable held page without looping.
        const brokenPage = yield* initPage(at("uncomposable"));
        yield* cmdClaim(brokenPage).pipe(withEnv(envFor("other")));
        const brokenLayerPath = p.join(brokenPage, LAYER_FILE);
        const brokenLayer = JSON.parse(
          yield* fs.readFileString(brokenLayerPath),
        ) as Record<string, unknown>;
        yield* fs.writeFileString(
          brokenLayerPath,
          JSON.stringify({ ...brokenLayer, packages: ["missing-pkg"] }),
        );

        const refStart = yield* runMainCli(["server", "start", brokenPage], {
          env: envFor("taker"),
        });
        assert.notStrictEqual(refStart.exitCode, 0);
        assert.include(refStart.stdout, `leaf page claim ${brokenPage}`);

        const refInit = yield* runMainCli(
          ["page", "init", "--no-packages", brokenPage],
          { env: envFor("taker") },
        );
        assert.notStrictEqual(refInit.exitCode, 0);
        assert.include(refInit.stdout, `leaf page claim ${brokenPage}`);

        // Claiming moves ownership to `taker` even while the package is missing.
        yield* runMainCli(["page", "claim", brokenPage], { env: envFor("taker") });
        assert.strictEqual((yield* claims.read(brokenPage))?.claim.id, "taker");

        const repaired = yield* runMainCli(
          ["page", "init", "--no-packages", brokenPage],
          { env: envFor("taker") },
        );
        assert.strictEqual(repaired.exitCode, 0, repaired.stdout + repaired.stderr);
        assert.isNull(yield* writeRefusal(brokenPage));

        const served = yield* runMainCli(["server", "start", brokenPage], {
          env: envFor("taker"),
        });
        assert.strictEqual(served.exitCode, 0, served.stdout + served.stderr);
        yield* runMainCli(["server", "stop", brokenPage], { env: envFor("taker") });

        // 3. server start renews an older-protocol page while an incompatible service server holds server.lock.
        const oldSvcPage = yield* initPage(at("older-with-service"));
        yield* startIncompatibleServiceServer(oldSvcPage);
        yield* setLayerProtocol(oldSvcPage, "0.1");

        const renewedStart = yield* runMainCli(["server", "start", oldSvcPage], {
          env: envFor("renewer"),
        });
        assert.strictEqual(
          renewedStart.exitCode,
          0,
          renewedStart.stdout + renewedStart.stderr,
        );
        assert.isNull(yield* writeRefusal(oldSvcPage));
        yield* runMainCli(["server", "stop", oldSvcPage], {
          env: envFor("renewer"),
        });
      }),
    { tags: ["integration"] },
  );

  it.effect(
    "bounds unresponsive server.lock waits, rechecks lifetime on orphan exit, and closes server.lock and socket on orphan retirement",
    () =>
      Effect.gen(function* () {
        const { at, fs, path: p } = yield* Workspace;
        const fileLock = yield* FileLock;
        const pageServices = yield* PageServices;

        // 1. Real detached startPage over a held server.lock with missing service.json
        //    (exact #11 state: only service@16.json present) refuses cleanly with lsof hint,
        //    and succeeds once the holder drops server.lock.
        const pLegacy = yield* initPage(at("legacy-held"));
        yield* fs.writeFileString(
          p.join(pLegacy, "service@16.json"),
          JSON.stringify({
            format: "leaf-service/16",
            enabled: true,
            server_id: "legacy-id",
          }),
        );
        const legacyScope = yield* Scope.make();
        const legacyLock = yield* fileLock
          .acquire(p.join(pLegacy, SERVER_LOCK))
          .pipe(Scope.provide(legacyScope));
        yield* fsOps.writeLeaseFd(legacyLock.fd, "legacy-id");

        const refusedStart = yield* startPage(pLegacy, {
          lifetime: "persistent",
        }).pipe(Effect.flip);
        assert.instanceOf(refusedStart, RefusedError);
        assert.include(refusedStart.reason, SERVER_LOCK);
        assert.include(refusedStart.reason, "lsof");

        yield* Scope.close(legacyScope, Exit.void);
        const recovered = yield* startPage(pLegacy, { lifetime: "persistent" });
        yield* Effect.gen(function* () {
          const resp = yield* Effect.promise(() => fetch(recovered.url));
          assert.strictEqual(resp.status, 200);
        }).pipe(Effect.ensuring(cmdStop(pLegacy).pipe(Effect.ignore)));

        // 2. watchServiceLifetime rechecks service.json before retiring so a concurrent
        //    switch from session -> persistent prevents orphan retirement.
        const pPersistRace = yield* initPage(at("orphan-to-persistent"));
        yield* writeService(pPersistRace, {
          lifetime: "session",
          serverId: "race-srv",
        });
        let reads = 0;
        let switchedToPersistent = false;
        let readsAfterSwitch = 0;
        const stayedAlive = yield* Deferred.make<void>();
        const raceServices = PageServices.of({
          ...pageServices,
          readService: (pg) =>
            Effect.gen(function* () {
              if (pg === pPersistRace) {
                reads += 1;
                // Read 1 sets orphanedAtMs; flip to persistent right before read 2
                // (when the orphan grace check runs).
                if (reads === 2 && !switchedToPersistent) {
                  switchedToPersistent = true;
                  yield* writeService(pPersistRace, {
                    lifetime: "persistent",
                    serverId: "race-srv",
                  }).pipe(
                    Effect.provideService(PageServices, pageServices),
                    Effect.orDie,
                  );
                } else if (switchedToPersistent) {
                  readsAfterSwitch += 1;
                  if (readsAfterSwitch >= 2) {
                    yield* Deferred.succeed(stayedAlive, undefined).pipe(Effect.ignore);
                  }
                }
              }
              return yield* pageServices.readService(pg);
            }),
        });
        const watcher = yield* Effect.forkChild(
          Effect.scoped(
            watchServiceLifetime(pPersistRace, "race-srv", {
              pollMs: 10,
              orphanGraceMs: 10,
            }).pipe(Effect.provideService(PageServices, raceServices)),
          ),
        );
        yield* Deferred.await(stayedAlive);
        assert.isUndefined(watcher.pollUnsafe());
        yield* writeService(pPersistRace, {
          enabled: false,
          lifetime: "persistent",
          serverId: "race-srv",
        });
        assert.strictEqual(yield* Fiber.join(watcher), "stopped");

        // 3. Orphan retirement releases server.lock and closes the listening socket
        //    immediately when waitUntilEnded completes, even before outerScope closes.
        const pOrphan = yield* initPage(at("orphan-order"));
        const outerScope = yield* Scope.make();
        const managed = yield* startManagedPageServer(pOrphan, {
          host: "127.0.0.1",
          bind: "127.0.0.1",
          lifetime: "session",
        }).pipe(Scope.provide(outerScope));
        // An agent asked to remove Leaf reads here how to save the user's edits first.
        const readme = p.join((yield* StateHome).root, "README.md");
        yield* eventually(
          fs.exists(readme).pipe(Effect.map((written) => (written ? true : undefined))),
        );
        const endReason = yield* managed.waitUntilEnded;
        assert.strictEqual(endReason, "orphaned");
        assert.isFalse(yield* fileLock.probeHeld(p.join(pOrphan, SERVER_LOCK)));
        const unreachable = yield* Effect.promise(() =>
          fetch(managed.url)
            .then(() => false)
            .catch(() => true),
        );
        assert.isTrue(unreachable);
        yield* Scope.close(outerScope, Exit.void);
      }),
    { tags: ["integration"] },
  );

  it.effect(
    "refused same-port restart never resurrects a stopped page or persists an unbindable --host",
    () =>
      Effect.gen(function* () {
        const { at, env } = yield* Workspace;
        const pageServices = yield* PageServices;
        yield* Effect.gen(function* () {
          const page = yield* initPage(at("stopped-page"));
          yield* claimPage(page, "s1");

          const started = yield* startPage(page, { lifetime: "session" });
          const recordedPort = Number(new URL(started.url).port);
          yield* cmdStop(page);
          assert.strictEqual((yield* pageServices.readService(page))?.enabled, false);

          // Occupy the recorded port so same-port binds fail.
          const blocker = yield* Effect.acquireRelease(
            Effect.promise(
              () =>
                new Promise<net.Server>((resolve, reject) => {
                  const srv = net.createServer();
                  srv.once("error", reject);
                  srv.listen(recordedPort, "127.0.0.1", () => resolve(srv));
                }),
            ),
            (srv) =>
              Effect.promise(
                () =>
                  new Promise<void>((resolve) => {
                    srv.close(() => resolve());
                  }),
              ),
          );
          assert.isTrue(blocker.listening);

          const busyErr = yield* startPage(page, { lifetime: "session" }).pipe(
            Effect.flip,
          );
          assert.instanceOf(busyErr, RefusedError);
          const afterBusy = yield* pageServices.readService(page);
          assert.strictEqual(afterBusy?.enabled, false);
          assert.strictEqual(afterBusy?.host, "127.0.0.1");
          assert.deepStrictEqual(
            yield* checkServerState(
              page,
              new Map<string, ServerStatus>(),
              pageServices,
            ),
            { lost: false, revive: false },
          );

          // Unbindable host on the same port must not overwrite the recorded host/bind.
          const badHostErr = yield* Effect.scoped(
            startManagedPageServer(page, {
              host: "203.0.113.1",
              bind: "203.0.113.1",
              port: recordedPort,
              lifetime: "session",
            }),
          ).pipe(Effect.flip);
          assert.instanceOf(badHostErr, RefusedError);
          const afterBadHost = yield* pageServices.readService(page);
          assert.strictEqual(afterBadHost?.enabled, false);
          assert.strictEqual(afterBadHost?.host, "127.0.0.1");
          assert.strictEqual(afterBadHost?.bind, "127.0.0.1");
        }).pipe(withEnv(claudeEnv(env, "s1")));
      }),
    { tags: ["integration"] },
  );

  it.effect(
    "revival with stale replaces yields to completed cmdStop or explicit start, and concurrent first starts settle on one live server",
    () =>
      Effect.gen(function* () {
        const { at, env } = yield* Workspace;
        const pageServices = yield* PageServices;
        yield* Effect.gen(function* () {
          // 1. Paused revival (read `before`, paused before Step A) yields to completed cmdStop.
          const stopPage = yield* initPage(at("paused-revival-stop"));
          const port = freeLoopbackPort();
          yield* writeService(stopPage, {
            port,
            enabled: true,
            lifetime: "persistent",
            serverId: "dead-srv",
          });
          const readOnce = yield* Deferred.make<void>();
          const resumeRevival = yield* Deferred.make<void>();
          let readCount = 0;
          const pausedPageServices = PageServices.of({
            ...pageServices,
            readService: (pg) =>
              Effect.gen(function* () {
                const rec = yield* pageServices.readService(pg);
                if (pg === stopPage && readCount === 0) {
                  readCount += 1;
                  yield* Deferred.succeed(readOnce, undefined);
                  yield* Deferred.await(resumeRevival);
                }
                return rec;
              }),
          });
          const revivalFiber = yield* Effect.scoped(
            startManagedPageServer(stopPage, {
              host: "127.0.0.1",
              bind: "127.0.0.1",
              port,
              lifetime: "persistent",
              replaces: "dead-srv",
            }).pipe(Effect.provideService(PageServices, pausedPageServices)),
          ).pipe(Effect.flip, Effect.forkChild);

          yield* Deferred.await(readOnce);
          yield* cmdStop(stopPage);
          assert.strictEqual(
            (yield* pageServices.readService(stopPage))?.enabled,
            false,
          );
          yield* Deferred.succeed(resumeRevival, undefined);

          const revivalErr = yield* Fiber.join(revivalFiber);
          assert.instanceOf(revivalErr, ServerSupersededError);
          assert.strictEqual(
            (yield* pageServices.readService(stopPage))?.enabled,
            false,
          );
          assert.isUndefined(yield* pageServices.runningServer(stopPage));

          // 2. Revival with stale replaces also yields to an explicit start that already won.
          const explicitPage = yield* initPage(at("stale-revival-explicit"));
          const explicit = yield* startPage(explicitPage, { lifetime: "persistent" });
          yield* Effect.gen(function* () {
            const staleErr = yield* Effect.scoped(
              startManagedPageServer(explicitPage, {
                host: "127.0.0.1",
                bind: "127.0.0.1",
                port: freeLoopbackPort(),
                lifetime: "persistent",
                replaces: "earlier-dead-srv",
              }),
            ).pipe(Effect.flip);
            assert.instanceOf(staleErr, ServerSupersededError);
            const live = yield* pageServices.runningServer(explicitPage);
            assert.strictEqual(live?.port, Number(new URL(explicit.url).port));
            assert.strictEqual(
              (yield* Effect.promise(() => fetch(explicit.url))).status,
              200,
            );
          }).pipe(Effect.ensuring(cmdStop(explicitPage).pipe(Effect.ignore)));

          // 3. Two concurrent first starts on a new page both settle on one live HTTP 200 URL.
          const racePage = yield* initPage(at("concurrent-first-start"));
          yield* Effect.gen(function* () {
            const [first, second] = yield* Effect.all(
              [
                startPage(racePage, { lifetime: "persistent" }),
                startPage(racePage, { lifetime: "persistent" }),
              ],
              { concurrency: "unbounded" },
            );
            assert.strictEqual(first.url, second.url);
            const res = yield* Effect.promise(() => fetch(first.url));
            assert.strictEqual(res.status, 200);
          }).pipe(Effect.ensuring(cmdStop(racePage).pipe(Effect.ignore)));
        }).pipe(withEnv(claudeEnv(env, "s1")));
      }),
    { tags: ["integration"] },
  );
});

it.layer(LifetimeWorkspaceLayer, {
  buildPerTest: true,
})("serving/server-lifetime contracts (TestClock)", (it) => {
  it.effect(
    "cmdStop refuses with server.lock path and lsof hint after SERVER_STOP_TIMEOUT",
    () =>
      Effect.gen(function* () {
        const { at, path: p } = yield* Workspace;
        const fileLock = yield* FileLock;
        const pBound = yield* initPage(at("bounded-stop"));
        const boundLockPath = p.join(pBound, SERVER_LOCK);
        yield* fileLock.acquire(boundLockPath);
        const waiting = yield* cmdStop(pBound).pipe(Effect.flip, Effect.forkChild);
        const stopRefused = yield* TestClock.adjust("100 millis").pipe(
          Effect.andThen(Effect.yieldNow),
          Effect.forever,
          Effect.raceFirst(Fiber.join(waiting)),
        );
        assert.instanceOf(stopRefused, RefusedError);
        assert.include(stopRefused.reason, boundLockPath);
        assert.include(stopRefused.reason, "lsof");
      }),
  );

  it.effect(
    "retries listing-publisher failures with exponential backoff, logs faults, and immediately re-folds deadlines passing mid-fold",
    () =>
      Effect.gen(function* () {
        const { at, fs } = yield* Workspace;
        const emptyListing = (nextTransitionAt: string | null = null) => ({
          listing: {
            title: "Retry Page",
            claim_session: null,
            session_name: null,
            session_cwd: null,
            turn: null,
            agent: "Agent",
            opened: true,
            activity: {
              presence: "away" as const,
              state: "idle" as const,
              reason: null,
              intervention: null,
              detail: "",
              doing: null,
              step: null,
              counts: { running: 0, waiting: 0, stalled: 0, undelivered: 0 },
              ts: null,
              next_transition_at: nextTransitionAt,
            },
            questions: [],
            threads: { open: 0, unread: 0 },
            unread_threads: [],
          },
        });

        // 1. Exponential backoff (1s, 2s -> recover -> reset to 1s, 2s) and fault observations.
        const retryPage = yield* initPage(at("retry"));
        const attemptTimes: Array<number> = [];
        let step = 0;
        yield* Effect.scoped(
          Effect.gen(function* () {
            yield* startListingPublisher({
              pageDir: retryPage,
              serverId: "retry-srv",
              url: "http://127.0.0.1:1/",
              onFileChange: Effect.succeed(Stream.never),
              readListing: Effect.gen(function* () {
                step += 1;
                attemptTimes.push(yield* Clock.currentTimeMillis);
                if (step <= 2) {
                  return yield* Effect.die(new Error(`transient rpc #${step}`));
                }
                if (step === 3) return emptyListing();
                return yield* Effect.die(new TypeError("later fault"));
              }),
            });
            const idleMs = Duration.toMillis(IDLE_LOOK_INTERVAL);
            // Step 1 fails at t=0 -> 1s backoff -> Step 2 fails at t=1000 -> 2s backoff -> Step 3 succeeds at t=3000.
            yield* waitForTestClockSleep(1000);
            yield* TestClock.adjust("1 seconds");
            yield* waitForTestClockSleep(3000);
            yield* TestClock.adjust("2 seconds");
            yield* waitForTestClockSleep(3000 + idleMs);
            // Remove published listing so step 4 runs at IDLE_LOOK_INTERVAL, fails -> 1s backoff -> step 5 fails.
            yield* fs.remove(yield* pageListingPath(retryPage));
            yield* TestClock.adjust(IDLE_LOOK_INTERVAL);
            yield* waitForTestClockSleep(3000 + idleMs + 1000);
            yield* TestClock.adjust("1 seconds");
            yield* waitForTestClockSleep(3000 + idleMs + 3000);
          }),
        );
        const idleMs = Duration.toMillis(IDLE_LOOK_INTERVAL);
        assert.strictEqual(step, 5);
        const gaps = attemptTimes.slice(1).map((t, i) => t - attemptTimes[i]!);
        assert.deepStrictEqual(gaps, [1000, 2000, idleMs, 1000]);
        const logged = yield* readObservations(retryPage, {
          types: ["page_listing_publication_failed"],
        });
        assert.deepStrictEqual(
          logged.map((r) => [r["source"], r["error"], r["failures"]]),
          [
            ["server", "Error", 1],
            ["server", "Error", 2],
            ["server", "TypeError", 1],
          ],
        );
        assert.include(String(logged[0]!["detail"]), "transient rpc #1");
        assert.include(String(logged[2]!["detail"]), "later fault");

        // 2. A deadline that passes while readListing runs is due at once without waiting 3s.
        const duePage = yield* initPage(at("due"));
        const startMs = yield* Clock.currentTimeMillis;
        let folds = 0;
        yield* Effect.scoped(
          Effect.gen(function* () {
            yield* startListingPublisher({
              pageDir: duePage,
              serverId: "due-srv",
              url: "http://127.0.0.1:1/",
              onFileChange: Effect.succeed(Stream.never),
              readListing: Effect.gen(function* () {
                folds += 1;
                if (folds === 1) {
                  const before = yield* Clock.currentTimeMillis;
                  yield* TestClock.adjust("10 millis");
                  return emptyListing(
                    DateTime.formatIso(DateTime.makeUnsafe(before + 5)),
                  );
                }
                return emptyListing(null);
              }),
            });
            // Fold 1 advances TestClock by 10ms, sees its +5ms deadline already passed,
            // so delayMs === 0 wakes fold 2 immediately at startMs + 10 (before any IDLE_LOOK_INTERVAL wait).
            yield* waitForTestClockSleep(startMs + 10 + idleMs);
          }),
        );
        assert.strictEqual(folds, 2);
      }),
  );

  it.effect(
    "gives a page left alone an hour, which starts again where the machine slept",
    () =>
      Effect.gen(function* () {
        const { at } = yield* Workspace;
        const page = yield* initPage(at("page"));
        yield* writeService(page, { lifetime: "session" });
        yield* claimPage(page, "closed-session");
        const served = yield* Effect.forkChild(
          watchServiceLifetime(page, "fixture-server", {
            // Shorter than the service record's own look, so each pass ends a look ahead.
            pollMs: 1_000,
            sessionOpen: () => Effect.succeed(false),
          }).pipe(Effect.scoped),
        );
        const pass = (minutes: number) =>
          Effect.gen(function* () {
            yield* TestClock.adjust(Duration.minutes(minutes));
            const now = yield* Clock.currentTimeMillis;
            yield* waitForTestClockSleep(now + 1_000);
          });
        yield* waitForTestClockSleep(1_000);
        for (let minute = 1; minute < 60; minute++) yield* pass(1);
        assert.isUndefined(served.pollUnsafe());

        // The lid shuts for the night.
        yield* pass(9 * 60);
        for (let minute = 1; minute < 60; minute++) yield* pass(1);
        assert.isUndefined(served.pollUnsafe());
        yield* pass(1);
        yield* TestClock.adjust("1 second");
        assert.strictEqual(yield* Fiber.join(served), "orphaned");
      }),
  );
});
