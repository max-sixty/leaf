/**
 * Server/agent journey tests covering Codex CLI vs `app-server` process
 * ancestry, concurrent `page init` directory flock serialization, `leaf page list`,
 * failed takeover/publication preservation, and session lifecycle / prompt-hook /
 * resume / background-fork / persistent-reclaim revival.
 */
import { assert, describe, it } from "@effect/vitest";
import {
  Cause,
  Clock,
  Deferred,
  Effect,
  Exit,
  Fiber,
  Layer,
  PlatformError,
  Scope,
} from "effect";
import {
  cmdRelease,
  cmdStop,
  startManagedPageServer,
  startPage,
  withRestartingServer,
} from "../pages/hosting";
import { cmdInit } from "../pages/vendoring";
import { FileLock } from "../platform/file-lock";
import {
  SCRUBBED_ENV,
  runScrubbed,
  writeStub,
} from "../platform/launcher-test-helpers";
import { Leases, SERVER_LOCK } from "../platform/leases";
import { ProcessInfo } from "../platform/process-info";
import { RefusedError } from "../platform/refusals";
import {
  PageServices,
  PREVIEW,
  PREVIEW_FILE,
  SERVICE,
  SERVICE_FILE,
  pageUrl,
} from "../serving/service-record";
import { readLayerRecord } from "../source/layer";
import { EVENTS_FILE, KERNEL_PROTOCOL, launcher } from "../storage/files";
import { writeJsonFile } from "../platform/fs-test-helpers";
import { appendComment } from "../records/test-helpers";
import { StateHome, pageKeyOfCanonical } from "../storage/state-home";
import { Claims } from "./claims";
import { Harnesses } from "./harnesses/index";
import { ATTENTION_OPENING } from "./hook-transport";
import {
  type EnvRecord,
  JOURNEY_PAGE_HTML,
  buildLiveContext,
  claudeEnv,
  createJourneyPage,
  deliveredBatch,
  leafOk,
  makeDeadPid,
  makeJourneyEnv,
  makeRealLiveLayer,
  makeRealServingLayer,
  promptHook,
  runHook,
  runLeaf,
  runningServerUrl,
  serverPidsFor,
  spawnBunProbe,
  startHook,
  stopOnScopeExit,
  withExpiredBudget,
  withJourney,
  withLockInterceptProbe,
} from "./journeys-test-helpers";
import { writeRollout } from "./claims-wait-test-helpers";
import { LIFECYCLE_SUFFIX, PAGE_CLAIM, SESSION_LIFECYCLE } from "./schemas";
import { Sessions, turnIdOf } from "./sessions";
import {
  claimSession,
  eventually,
  fakeServing,
  freeLoopbackPort,
  hook,
  hookContext,
  writeLayer,
  writeServiceRecord,
} from "./test-helpers";

describe("agents/claims-lifecycle-journeys", () => {
  it.live(
    "Codex CLI vs app-server ancestry records pid vs codex-chat owner",
    () =>
      withJourney(
        "leaf-claims-codex-shape-",
        ({ root, env: baseEnv, p, fs }) =>
          Effect.gen(function* () {
            const codexBin = p.join(root, "fake-bin", "codex");
            yield* fs.makeDirectory(p.dirname(codexBin));
            yield* fs.copyFile(process.execPath, codexBin);
            const queueDir = p.join(root, "queue-bin");
            yield* writeStub(p.join(queueDir, "codex"), "exit 0");
            const leafBin = yield* launcher();
            const codexEnv = {
              ...baseEnv,
              PATH: `${queueDir}:${baseEnv["PATH"] ?? ""}`,
            };

            const runClaimed = Effect.fnUntraced(function* (
              name: string,
              appServer: boolean,
            ) {
              const env = { ...codexEnv, CODEX_THREAD_ID: name };
              const ctx = yield* buildLiveContext(env);
              if (appServer) {
                const tPath = p.join(root, "sessions", `${name}.jsonl`);
                yield* fs.makeDirectory(p.dirname(tPath), { recursive: true });
                const line = JSON.stringify({
                  type: "session_meta",
                  payload: { id: name },
                });
                yield* fs.writeFileString(tPath, `${line}\n`);
                yield* hook("codex", "UserPromptSubmit", name, {
                  transcript_path: tPath,
                }).pipe(Effect.provide(ctx));
              }
              const page = p.join(root, name);
              yield* leafOk(["page", "init", page], codexEnv);
              // Leaf finds its session by the nearest process named `codex`.
              const runner = `process.exit(Bun.spawnSync(${JSON.stringify([leafBin, "server", "start", page])}, { stdio: ["ignore", "inherit", "inherit"] }).exitCode)`;
              const done = yield* runScrubbed(
                codexBin,
                ["-e", runner, ...(appServer ? ["app-server"] : [])],
                { env },
              );
              assert.strictEqual(done.exitCode, 0, done.stdout + done.stderr);
              const resolved = yield* Claims.use((c) => c.read(page)).pipe(
                Effect.provide(ctx),
              );
              yield* leafOk(["server", "stop", page], codexEnv);
              return resolved;
            });

            const cli = yield* runClaimed("cli-thread", false);
            assert.strictEqual(cli?.session?.owner.kind, "pid");
            if (cli?.session?.owner.kind === "pid")
              assert.isAbove(cli.session.owner.pid, 0);
            const app = yield* runClaimed("app-thread", true);
            assert.strictEqual(app?.session?.owner.kind, "codex-chat");
          }),
        SCRUBBED_ENV,
      ),
    { tags: ["integration"] },
  );

  it.live("concurrent fresh page init serializes under the directory flock", () =>
    withJourney("leaf-claims-init-race-", ({ root, env, p, fs }) =>
      Effect.gen(function* () {
        const page = p.join(root, "concurrent-page");
        const entered = yield* Deferred.make<void>();
        const release = yield* Deferred.make<void>();
        const holdingLock = Layer.effect(
          FileLock,
          Effect.gen(function* () {
            const real = yield* FileLock;
            let held = false;
            return FileLock.of({
              ...real,
              withLock: (lp, use, opts) =>
                real.withLock(
                  lp,
                  (lock) =>
                    Effect.gen(function* () {
                      if (!held && opts?.directory) {
                        held = true;
                        yield* Deferred.succeed(entered, undefined);
                        yield* Deferred.await(release);
                      }
                      return yield* use(lock);
                    }),
                  opts,
                ),
            });
          }),
        ).pipe(Layer.provide(FileLock.layer));

        const firstFiber = yield* cmdInit(page).pipe(
          Effect.provide(Layer.merge(makeRealLiveLayer(env), holdingLock), {
            local: true,
          }),
          Effect.forkScoped,
        );
        yield* Deferred.await(entered);

        const requested = p.join(root, "second-init-requested");
        const second = yield* spawnBunProbe(
          withLockInterceptProbe({
            imports: `import { cmdInit } from "./server/pages/vendoring.ts";`,
            matchExpr: `Boolean(o?.directory)`,
            onHit: `if (!(yield* real.probeHeld(lp, { directory: true }))) throw new Error("bypassed lock");
yield* Effect.promise(() => Bun.write(${JSON.stringify(requested)}, "blocked"));`,
            body: `yield* cmdInit(${JSON.stringify(page)});`,
          }),
          { env },
        );
        yield* eventually(
          Effect.map(fs.exists(requested), (ok) => (ok ? true : undefined)),
        );
        yield* Deferred.succeed(release, undefined);
        yield* Fiber.join(firstFiber);
        const done = yield* second.finish;
        assert.strictEqual(done.exitCode, 0, done.stdout + done.stderr);

        yield* leafOk(["page", "close", page], env);
        const newEnv = { ...env, CLAUDE_CODE_SESSION_ID: "new-owner" };
        yield* leafOk(["page", "claim", page], newEnv);
        assert.strictEqual(
          (yield* runLeaf(["wait", page], { env: newEnv })).exitCode,
          2,
        );
        assert.strictEqual((yield* (yield* Claims).read(page))?.claim.id, "new-owner");
      }),
    ),
  );

  it.live(
    "leaf page list names held, stopped, unclaimed, and foreign-session pages",
    () =>
      withJourney("leaf-claims-page-list-", ({ dirs, env, p, fs }) =>
        Effect.gen(function* () {
          const deadPid = yield* makeDeadPid;
          const pagesDir = p.join(dirs.state, "leaf", "pages");
          const mkPage = (slug: string, title: string) =>
            createJourneyPage(
              p.join(pagesDir, slug),
              `<!doctype html><html><head><title>${title}</title></head><body><p>x</p></body></html>`,
            );
          const held = yield* mkPage("held", "Held page");
          const stopped = yield* mkPage("stopped", "Stopped page");
          const unclaimed = yield* mkPage("unclaimed", "Unclaimed page");

          const home = yield* StateHome;
          const token = yield* (yield* PageServices).hostKey;
          const publish = Effect.fnUntraced(function* (
            dir: string,
            title: string,
            port: number,
            alive: boolean,
          ) {
            const url = pageUrl(dir, "127.0.0.1", port, token);
            const sid = `srv-${port}`;
            if (alive) yield* fakeServing(dir, { serverId: sid, port });
            yield* writeJsonFile(home.pageListingPath(dir), {
              page: dir,
              server_id: sid,
              url,
              title,
              activity: {
                presence: "here",
                state: "idle",
                reason: null,
                intervention: null,
                detail: "",
                step: null,
                counts: { running: 0, waiting: 0, stalled: 0, undelivered: 0 },
                ts: null,
                next_transition_at: null,
              },
              questions: [],
              threads: { open: 0, unread: 0 },
            });
            return url;
          });

          const heldUrl = yield* publish(held, "Held page", 59001, true);
          yield* claimSession(held, { id: "s1", cwd: "/work/held" });
          yield* writeJsonFile(p.join(dirs.claude, "sessions", `${process.pid}.json`), {
            pid: process.pid,
            sessionId: "s1",
            status: "idle",
            statusUpdatedAt: yield* Clock.currentTimeMillis,
            name: "Fix the build",
          });
          yield* publish(stopped, "Stopped page", 59003, false);
          yield* claimSession(stopped, {
            id: "s2",
            pid: deadPid,
            cwd: "/work/stopped",
          });
          const unclaimedUrl = yield* publish(unclaimed, "Unclaimed page", 59002, true);

          const row = (
            page: string,
            title: string,
            extra: Record<string, unknown>,
          ) => ({
            page,
            page_key: pageKeyOfCanonical(page),
            title,
            url: null,
            questions: null,
            threads: null,
            restarting: false,
            harness: null,
            claim_session: null,
            session_name: null,
            session_cwd: null,
            session_alive: null,
            ...extra,
          });
          const listed = yield* leafOk(["page", "list"], env);
          assert.deepStrictEqual(JSON.parse(listed.stdout)["pages"], [
            row(held, "Held page", {
              url: heldUrl,
              questions: 0,
              threads: { open: 0, unread: 0 },
              harness: "claude-code",
              claim_session: "s1",
              session_name: "Fix the build",
              session_cwd: "/work/held",
              session_alive: true,
            }),
            row(stopped, "Stopped page", {
              harness: "claude-code",
              claim_session: "s2",
              session_cwd: "/work/stopped",
              session_alive: false,
            }),
            row(unclaimed, "Unclaimed page", {
              url: unclaimedUrl,
              questions: 0,
              threads: { open: 0, unread: 0 },
            }),
          ]);

          const lp = SESSION_LIFECYCLE.file(
            home.sessionFile("s1", LIFECYCLE_SUFFIX),
            p,
          );
          yield* fs.rename(lp, p.join(p.dirname(lp), "s1@999.lifecycle"));
          const foreign = yield* leafOk(["page", "list"], env);
          assert.strictEqual(
            JSON.parse(foreign.stdout)["pages"][0]["session_alive"],
            true,
          );
        }),
      ),
  );

  it.live(
    "failed delivery, prep, ended session, and publish preserve claim & server",
    () =>
      withJourney("leaf-claims-preserve-", ({ root, env, p, fs }) =>
        Effect.gen(function* () {
          const claims = yield* Claims;
          const svcs = yield* PageServices;
          const h = (yield* (yield* Harnesses).fromEnv)!;
          const startOwn = Effect.fnUntraced(function* (slug: string) {
            const pg = yield* createJourneyPage(p.join(root, slug));
            yield* stopOnScopeExit(pg);
            const orig = yield* claims.prepare(h, pg, pg);
            const started = yield* startPage(pg, {
              alongside: true,
              claim: orig,
              harness: h,
            });
            return { pg, orig, started, claimBefore: yield* claims.read(pg) };
          });

          // 1. Failed delivery adapter preparation (start & run).
          const s1 = yield* startOwn("failed-delivery");
          const svcBefore = yield* svcs.readService(s1.pg);
          const emptyBin = p.join(root, "empty-bin");
          yield* fs.makeDirectory(emptyBin, { recursive: true });
          const badEnv = {
            ...env,
            ...SCRUBBED_ENV,
            CODEX_THREAD_ID: "cx-fail",
            CODEX_HOME: p.join(root, "codex-home"),
            PATH: emptyBin,
          };
          yield* writeRollout(badEnv.CODEX_HOME, "sessions/2026/12/03", "cx-fail");
          const badLayer = makeRealLiveLayer(badEnv);
          const cx = { name: "codex" as const, session: "cx-fail", agent: "Codex" };
          const take = {
            ...s1.orig,
            id: "cx-fail",
            harness: "codex" as const,
            agent: "Codex",
          };
          for (const useServe of [false, true]) {
            const opts = {
              claim: take,
              harness: cx,
              ...(useServe ? { serve: () => Effect.die("must not reach serve") } : {}),
            };
            const err = yield* startPage(s1.pg, opts).pipe(
              Effect.provide(badLayer, { local: true }),
              Effect.flip,
            );
            assert.instanceOf(err, RefusedError);
            assert.include(err.reason, "cannot find the `codex` executable");
            assert.deepStrictEqual(yield* claims.read(s1.pg), s1.claimBefore);
            assert.deepStrictEqual(yield* svcs.readService(s1.pg), svcBefore);
            assert.strictEqual(yield* runningServerUrl(s1.pg), s1.started.url);
            assert.strictEqual(
              (yield* Effect.promise(() => fetch(s1.started.url))).status,
              200,
            );
          }

          // 2. Failed serving preparation (layer refusal & cancel).
          const s2 = yield* startOwn("failed-prep");
          yield* cmdStop(s2.pg);
          yield* svcs.writeService(s2.pg, {
            ...(yield* svcs.readService(s2.pg))!,
            enabled: true,
          });
          yield* writeLayer(s2.pg, KERNEL_PROTOCOL + 1);
          const nextClaim = yield* claims.prepare(h, s2.pg, s2.pg);
          const prepErr = yield* startPage(s2.pg, {
            alongside: true,
            claim: nextClaim,
            harness: h,
          }).pipe(Effect.flip);
          assert.instanceOf(prepErr, RefusedError);
          assert.deepStrictEqual(yield* claims.read(s2.pg), s2.claimBefore);
          yield* writeLayer(s2.pg);

          const cancelled = yield* startPage(s2.pg, {
            alongside: true,
            claim: nextClaim,
            harness: h,
            serve: () =>
              claims.read(s2.pg).pipe(
                Effect.tap((c) =>
                  Effect.sync(() => assert.deepStrictEqual(c, s2.claimBefore)),
                ),
                Effect.andThen(Effect.interrupt),
              ),
          }).pipe(Effect.exit);
          assert.isTrue(
            Exit.isFailure(cancelled) && Cause.hasInterruptsOnly(cancelled.cause),
          );
          assert.deepStrictEqual(yield* claims.read(s2.pg), s2.claimBefore);

          // 3. Session ended or resumed before publish leaves persistent page unclaimed.
          for (const then of ["ended", "resumed"] as const) {
            const pg = yield* createJourneyPage(p.join(root, `ended-${then}`));
            yield* stopOnScopeExit(pg);
            const up = yield* startPage(pg, { lifetime: "persistent", claim: null });
            const sid = `cand-${then}`;
            yield* Effect.gen(function* () {
              const cand = (yield* (yield* Harnesses).fromEnv)!;
              const c = yield* (yield* Claims).prepare(cand, pg, pg);
              yield* (yield* Sessions).endSession(sid);
              if (then === "resumed") {
                yield* (yield* Sessions).ensure(
                  sid,
                  yield* (yield* Harnesses).owner(cand),
                );
              }
              const err = yield* startPage(pg, {
                claim: c,
                harness: cand,
                alongside: true,
              }).pipe(Effect.flip);
              assert.instanceOf(err, RefusedError);
              assert.include(err.reason, "this session has ended");
              assert.isNull(yield* (yield* Claims).read(pg));
              assert.strictEqual(
                (yield* Effect.promise(() => fetch(up.url))).status,
                200,
              );
            }).pipe(
              Effect.provide(makeRealLiveLayer(claudeEnv(env, sid)), { local: true }),
            );
          }

          // 4. Service publication failure keeps previous claim and releases server.lock.
          const s4 = yield* startOwn("pub-fail");
          yield* cmdStop(s4.pg);
          const enabledSvc = { ...(yield* svcs.readService(s4.pg))!, enabled: true };
          yield* svcs.writeService(s4.pg, enabledSvc);

          const intent = yield* claims.prepare(h, s4.pg, s4.pg);
          const sBase = makeRealServingLayer(env);
          const failWrite = Layer.effect(
            PageServices,
            Effect.map(PageServices, (real) =>
              PageServices.of({
                ...real,
                writeService: (dir, svc) =>
                  svc.serverId !== ""
                    ? Effect.fail(
                        PlatformError.systemError({
                          _tag: "PermissionDenied",
                          module: "FileSystem",
                          method: "writeFileString",
                          description: "service cannot be published",
                        }),
                      )
                    : real.writeService(dir, svc),
              }),
            ),
          );
          const pubErr = yield* Effect.scoped(
            startPage(s4.pg, {
              alongside: true,
              claim: intent,
              harness: h,
              serve: (d, o) =>
                startManagedPageServer(d, o).pipe(Effect.map((s) => s.url)),
            }),
          ).pipe(
            Effect.provide(Layer.merge(sBase, failWrite.pipe(Layer.provide(sBase))), {
              local: true,
            }),
            Effect.flip,
          );
          assert.isTrue(PlatformError.isPlatformError(pubErr));
          assert.include(String(pubErr), "service cannot be published");
          assert.deepStrictEqual(yield* claims.read(s4.pg), s4.claimBefore);
          assert.isFalse(
            yield* (yield* FileLock).probeHeld(p.join(s4.pg, SERVER_LOCK)),
          );
          assert.deepStrictEqual(yield* svcs.readService(s4.pg), enabledSvc);
        }),
      ),
    { tags: ["integration"] },
  );

  it.live(
    "prompt-started server lives as long as its session across outages",
    () =>
      withJourney("leaf-lifecycle-prompt-lives-", ({ root, env, p }) =>
        Effect.gen(function* () {
          const page = yield* createJourneyPage(p.join(root, "page"));
          yield* stopOnScopeExit(page);
          const sessions = yield* Sessions;
          const svcs = yield* PageServices;
          const claims = yield* Claims;
          yield* leafOk(["server", "start", page], env);
          yield* sessions.recordHookSeen("s1");
          yield* sessions.takeQueuedLines("s1");

          for (const outage of ["first", "second"] as const) {
            yield* sessions.endHarnessInstance("s1");
            yield* eventually(
              svcs
                .runningServer(page)
                .pipe(Effect.map((r) => (r === undefined ? true : undefined))),
            );
            const stdin = JSON.stringify({
              hook_event_name: "UserPromptSubmit",
              session_id: "s1",
              prompt_id: `${outage}-resumed`,
            });
            const hook = yield* runHook(["hook", "--harness", "claude-code"], {
              env,
              stdin,
            });
            assert.deepStrictEqual([hook.exitCode, hook.stdout], [0, ""], hook.stderr);
            assert.isDefined(yield* svcs.runningServer(page), outage);
            const r = yield* claims.read(page);
            assert.isTrue(yield* claims.isActive(r), outage);
            assert.deepStrictEqual(r!.session!.owner, {
              kind: "pid",
              pid: process.pid,
            });
            assert.strictEqual(turnIdOf(r!.session), `${outage}-resumed`);
          }
        }),
      ),
    { tags: ["integration"] },
  );

  it.live(
    "prompt explains why a page did not start (newer Leaf, port held, unreadable)",
    () =>
      withJourney("leaf-lifecycle-refused-", ({ root, p, fs }) =>
        Effect.gen(function* () {
          const svcs = yield* PageServices;

          for (const cause of ["newer Leaf", "port held", "unreadable log"] as const) {
            const page = yield* createJourneyPage(
              p.join(root, cause.replace(" ", "-")),
            );
            yield* stopOnScopeExit(page);
            yield* claimSession(page);
            yield* (yield* Sessions).recordHookSeen("s1");
            const logPath = p.join(page, EVENTS_FILE);
            const savedLog = yield* fs.readFileString(logPath);
            let why = "server was down and did not start again: ";
            let reason: string;
            const blockScope = yield* Scope.make();

            if (cause === "newer Leaf") {
              yield* writeServiceRecord(page, freeLoopbackPort());
              yield* writeLayer(page, KERNEL_PROTOCOL + 1);
              reason = "Use a newer Leaf";
            } else if (cause === "unreadable log") {
              yield* writeServiceRecord(page, freeLoopbackPort());
              yield* writeLayer(page, KERNEL_PROTOCOL - 1);
              const bad = JSON.stringify({
                kind: "unknown_future_kind",
                id: "u1",
                ts: "2026-01-01T00:00:00Z",
              });
              yield* fs.writeFileString(logPath, `${savedLog}${bad}\n`);
              why = "";
              reason = "Leaf can't read the page:";
            } else {
              const holder = yield* Effect.acquireRelease(
                Effect.sync(() =>
                  Bun.listen({ hostname: "127.0.0.1", port: 0, socket: { data() {} } }),
                ),
                (srv) => Effect.sync(() => srv.stop(true)),
              ).pipe(Scope.provide(blockScope));
              yield* writeServiceRecord(page, holder.port);
              reason = "in use";
            }

            const ctxText = hookContext(yield* promptHook());
            const [opening, refused = ""] = ctxText.split("\n");
            assert.strictEqual(opening, ATTENTION_OPENING, cause);
            assert.isTrue(
              refused.startsWith(`- ${page}: ${why}`),
              `${cause}: ${refused}`,
            );
            assert.isAtMost(
              ctxText.split("Leaf can't read the page").length - 1,
              1,
              cause,
            );
            assert.include(refused.toLowerCase(), reason.toLowerCase(), cause);
            assert.isUndefined(yield* svcs.runningServer(page), cause);
            assert.strictEqual((yield* svcs.readService(page))?.enabled, true, cause);

            yield* Scope.close(blockScope, Exit.void);
            yield* writeLayer(page);
            yield* fs.writeFileString(logPath, savedLog);
            assert.strictEqual(yield* promptHook(), "", cause);
            assert.isDefined(yield* svcs.runningServer(page), cause);
            yield* cmdStop(page);
          }
        }),
      ),
    { tags: ["integration"] },
  );

  it.live(
    "async prompt start avoids duplicates, respects stop, stays quiet under serving.lock, and recovers killed replacement",
    () =>
      withJourney("leaf-lifecycle-async-", ({ root, env, p }) =>
        Effect.gen(function* () {
          const svcs = yield* PageServices;

          for (const then of ["left alone", "stopped"] as const) {
            const page = yield* createJourneyPage(p.join(root, then.replace(" ", "-")));
            yield* stopOnScopeExit(page);
            yield* claimSession(page);
            yield* (yield* Sessions).recordHookSeen("s1");
            yield* writeServiceRecord(page, freeLoopbackPort());
            const lockScope = yield* Scope.make();
            const lockPath = p.join(page, SERVER_LOCK);
            yield* (yield* FileLock).acquire(lockPath).pipe(Scope.provide(lockScope));

            for (let i = 0; i < 3; i++) {
              assert.strictEqual(yield* withExpiredBudget(promptHook()), "", then);
            }
            const pids = yield* eventually(
              serverPidsFor(page).pipe(
                Effect.map((l) => (l.length > 0 ? l : undefined)),
              ),
            );
            assert.strictEqual(pids.length, 1, `duplicate server for ${then}`);

            const stopF =
              then === "stopped"
                ? yield* cmdStop(page).pipe(Effect.forkScoped)
                : undefined;
            yield* Scope.close(lockScope, Exit.void);
            if (then !== "stopped") {
              yield* eventually(svcs.runningServer(page));
            } else {
              yield* Fiber.join(stopF!);
              const dead = (yield* ProcessInfo)
                .pidAlive(pids[0]!)
                .pipe(Effect.map((a) => (a ? undefined : true)));
              yield* eventually(dead);
              assert.isUndefined(yield* svcs.runningServer(page));
            }
          }

          const watchPage = yield* createJourneyPage(p.join(root, "watching"));
          yield* claimSession(watchPage);
          yield* writeServiceRecord(watchPage, freeLoopbackPort());
          const watchOut = yield* Effect.scoped(
            Effect.gen(function* () {
              yield* (yield* Leases).acquireServing(watchPage);
              const emitted = yield* withExpiredBudget(promptHook());
              assert.isUndefined(yield* svcs.runningServer(watchPage));
              return emitted;
            }),
          );
          assert.strictEqual(watchOut, "");

          const killed = yield* createJourneyPage(p.join(root, "killed"));
          yield* stopOnScopeExit(killed);
          yield* claimSession(killed);
          yield* leafOk(["server", "start", killed], env);
          const before = (yield* svcs.runningServer(killed))!;
          yield* Effect.scoped(
            Effect.gen(function* () {
              const lock = yield* (yield* Leases).acquireServing(killed);
              const clear = svcs
                .readService(killed)
                .pipe(
                  Effect.flatMap((s) =>
                    svcs.writeService(killed, { ...s!, enabled: false, serverId: "" }),
                  ),
                );
              yield* withRestartingServer(killed, lock, clear);
            }),
          );
          const cur = (yield* svcs.readService(killed))!;
          yield* svcs.writeService(killed, { ...cur, enabled: true, serverId: "" });
          assert.isUndefined(yield* svcs.runningServer(killed));
          yield* promptHook();
          const after = (yield* svcs.runningServer(killed))!;
          assert.strictEqual(after.port, before.port);
          assert.notStrictEqual(after.serverId, before.serverId);
        }),
      ),
    { tags: ["integration"] },
  );

  it.live(
    "prompt serves only a page its session still means to serve",
    () =>
      withJourney("leaf-lifecycle-only-meant-", ({ root, p, fs }) =>
        Effect.gen(function* () {
          const page = yield* createJourneyPage(p.join(root, "page"));
          yield* stopOnScopeExit(page);
          const home = yield* StateHome;
          const svcs = yield* PageServices;
          const port = freeLoopbackPort();

          for (const tc of [
            "stop",
            "preview",
            "transferred",
            "foreign-harness",
            "obsolete-claim",
            "obsolete-service",
            "missing-service",
            "uninitialized-page",
            "new-session",
          ] as const) {
            let sid = `reconnect-${tc}`;
            yield* claimSession(page, { id: sid });
            yield* writeServiceRecord(page, port, { serverId: "retired-server" });
            const claimPath = PAGE_CLAIM.file(home.claimPath(page), p);
            const svcPath = SERVICE.file(p.join(page, SERVICE_FILE), p);
            const cp = p.parse(claimPath);
            const olderClaim = p.join(
              cp.dir,
              `${cp.name.replace(/@\d+$/, "")}@0${cp.ext}`,
            );
            const olderSvc = p.join(page, "service@0.json");
            const savedEvents = yield* fs.readFile(p.join(page, EVENTS_FILE));
            let watched = claimPath;

            if (tc === "stop") assert.isFalse(yield* cmdStop(page));
            else if (tc === "preview") {
              yield* PREVIEW.write(p.join(page, PREVIEW_FILE), {
                example: "demo",
                checkout: "/repo",
                interaction: "author",
                started: "2026-01-01T00:00:00Z",
                input: { source: "a", authored: "b" },
              });
            } else if (tc === "transferred")
              yield* claimSession(page, { id: "successor" });
            else if (tc === "foreign-harness")
              yield* claimSession(page, { id: sid, harness: "codex" });
            else if (tc === "obsolete-claim") {
              const raw = JSON.parse(yield* fs.readFileString(claimPath));
              yield* fs.writeFileString(
                olderClaim,
                JSON.stringify({ ...raw, format: "leaf-claim/0" }),
              );
              yield* fs.remove(claimPath);
              watched = olderClaim;
            } else if (tc === "obsolete-service") {
              const raw = JSON.parse(yield* fs.readFileString(svcPath));
              yield* fs.writeFileString(
                olderSvc,
                JSON.stringify({ ...raw, format: "leaf-service/0" }),
              );
              yield* fs.remove(svcPath);
            } else if (tc === "missing-service") yield* fs.remove(svcPath);
            else if (tc === "uninitialized-page")
              yield* fs.remove(p.join(page, EVENTS_FILE));
            else sid = "never-claimed-a-leaf";

            const beforeBytes = yield* fs.readFile(watched);
            for (const out of [yield* startHook(sid), yield* promptHook(sid)]) {
              assert.notInclude(out, "did not start again", tc);
              assert.isUndefined(yield* svcs.runningServer(page), tc);
              assert.deepStrictEqual(yield* fs.readFile(watched), beforeBytes, tc);
            }
            yield* fs.writeFile(p.join(page, EVENTS_FILE), savedEvents);
            yield* PREVIEW.remove(p.join(page, PREVIEW_FILE)).pipe(Effect.ignore);
            yield* fs.remove(olderClaim, { force: true }).pipe(Effect.ignore);
            yield* fs.remove(olderSvc, { force: true }).pipe(Effect.ignore);
          }

          yield* claimSession(page, { id: "reconnect-control" });
          yield* writeServiceRecord(page, port, { serverId: "retired-server" });
          for (const source of ["startup", "compact"] as const) {
            yield* startHook("reconnect-control", source);
            assert.isUndefined(yield* svcs.runningServer(page), source);
          }
          yield* promptHook("reconnect-control");
          assert.isDefined(yield* svcs.runningServer(page));
        }),
      ),
    { tags: ["integration"] },
  );

  it.live(
    "resumed sessions serve pre-prompt, across background move, older protocol, and persistent reclaim",
    () =>
      withJourney("leaf-lifecycle-resume-", ({ root, p, fs }) =>
        Effect.gen(function* () {
          const deadPid = yield* makeDeadPid;
          const inSub = <A, E>(
            name: string,
            fn: (sub: {
              readonly dir: string;
              readonly page: string;
              readonly env: EnvRecord;
              readonly sessions: Sessions["Service"];
              readonly claims: Claims["Service"];
              readonly svcs: PageServices["Service"];
            }) => Effect.Effect<
              A,
              E,
              Layer.Success<ReturnType<typeof makeRealLiveLayer>> | Scope.Scope
            >,
          ) =>
            Effect.gen(function* () {
              const dir = p.join(root, name);
              const { env } = yield* makeJourneyEnv(dir);
              const page = yield* createJourneyPage(
                p.join(dir, "page"),
                JOURNEY_PAGE_HTML,
              );
              return yield* Effect.gen(function* () {
                yield* stopOnScopeExit(page);
                const sessions = yield* Sessions;
                return yield* fn({
                  dir,
                  page,
                  env,
                  sessions,
                  claims: yield* Claims,
                  svcs: yield* PageServices,
                });
              }).pipe(Effect.provide(makeRealLiveLayer(env), { local: true }));
            });

          const seedDown = Effect.fnUntraced(function* (page: string, crash: boolean) {
            yield* claimSession(page, crash ? { pid: deadPid } : undefined);
            yield* (yield* Sessions).recordHookSeen("s1");
            if (!crash) yield* (yield* Sessions).endHarnessInstance("s1");
            const port = freeLoopbackPort();
            yield* writeServiceRecord(page, port);
            const left = yield* appendComment(page, "Still there?");
            return { port, left };
          });

          for (const mode of ["after-end", "after-crash"] as const) {
            yield* inSub(`pre-${mode}`, ({ page, claims, svcs }) =>
              Effect.gen(function* () {
                const { port, left } = yield* seedDown(page, mode === "after-crash");
                const claimFile = PAGE_CLAIM.file(
                  (yield* StateHome).claimPath(page),
                  p,
                );
                const before = yield* fs.readFile(claimFile);

                assert.strictEqual(yield* startHook(), "", mode);
                const running = yield* svcs.runningServer(page);
                assert.strictEqual(running?.port, port, mode);
                assert.isTrue(yield* claims.isActive(yield* claims.read(page)), mode);

                const out = yield* promptHook("s1", "next");
                assert.deepStrictEqual(yield* svcs.runningServer(page), running, mode);
                assert.deepStrictEqual(yield* fs.readFile(claimFile), before, mode);
                const evs = deliveredBatch(hookContext(out)).events;
                assert.deepStrictEqual(
                  evs.map((e) => e["id"]),
                  [left.id],
                );
              }),
            );
          }

          for (const left of ["ended", "retired", "ending"] as const) {
            yield* inSub(`bg-${left}`, ({ dir, page, env, sessions, claims, svcs }) =>
              Effect.gen(function* () {
                yield* claimSession(page);
                yield* sessions.recordHookSeen("s1");
                const port = freeLoopbackPort();
                yield* writeServiceRecord(page, port);
                yield* promptHook("s1", "last");
                const up = (yield* svcs.runningServer(page))!;
                assert.strictEqual(up.port, port, left);
                if (left !== "ending") yield* sessions.endHarnessInstance("s1");
                if (left === "retired") {
                  yield* eventually(
                    svcs
                      .runningServer(page)
                      .pipe(Effect.map((r) => (r === undefined ? true : undefined))),
                  );
                }
                const jobDir = p.join(dir, "job");
                yield* writeJsonFile(p.join(jobDir, "state.json"), {
                  sessionId: "s2",
                  movedFromSessionId: "s1",
                });
                const jobCtx = yield* buildLiveContext({
                  ...env,
                  CLAUDE_CODE_SESSION_ID: "s2",
                  CLAUDE_JOB_DIR: jobDir,
                });
                yield* startHook("s2", "fork").pipe(Effect.provide(jobCtx));
                if (left === "ending") yield* sessions.endHarnessInstance("s1");
                const running = (yield* svcs.runningServer(page))!;
                assert.strictEqual(running.port, port, left);
                if (left === "ending") assert.deepStrictEqual(running, up);
                const held = yield* claims.read(page);
                assert.strictEqual(held?.claim.id, "s2", left);
                assert.isTrue(yield* claims.isActive(held), left);
                yield* promptHook("s2", "next").pipe(Effect.provide(jobCtx));
                assert.deepStrictEqual(yield* svcs.runningServer(page), running, left);
              }),
            );
          }

          for (const mode of ["after-end", "older-protocol", "after-crash"] as const) {
            yield* inSub(`first-${mode}`, ({ page, claims, svcs }) =>
              Effect.gen(function* () {
                const { port, left } = yield* seedDown(page, mode === "after-crash");
                if (mode === "older-protocol") {
                  yield* writeLayer(page, KERNEL_PROTOCOL - 1);
                  yield* startHook();
                  assert.isUndefined(yield* svcs.runningServer(page));
                }
                const ctxText = hookContext(yield* promptHook("s1", "resumed"));
                assert.strictEqual((yield* svcs.runningServer(page))?.port, port, mode);
                assert.isNotNull(yield* readLayerRecord(page), mode);
                const resolved = yield* claims.read(page);
                assert.isTrue(yield* claims.isActive(resolved), mode);
                assert.strictEqual(turnIdOf(resolved!.session), "resumed", mode);
                const evs = deliveredBatch(ctxText).events;
                assert.deepStrictEqual(
                  evs.map((e) => e["id"]),
                  [left.id],
                );
                assert.notInclude(ctxText, ATTENTION_OPENING, mode);
              }),
            );
          }

          yield* inSub("persistent", ({ page, env, sessions, claims, svcs }) =>
            Effect.gen(function* () {
              yield* leafOk(["server", "start", page, "--lifetime", "persistent"], env);
              const before = (yield* svcs.runningServer(page))!;
              assert.strictEqual(before.lifetime, "persistent");
              yield* claimSession(page);
              yield* sessions.recordHookSeen("s1");
              yield* sessions.endHarnessInstance("s1");
              assert.isFalse(yield* claims.isActive(yield* claims.read(page)));
              assert.deepStrictEqual(yield* svcs.runningServer(page), before);
              const left = yield* appendComment(page, "Saved while away.");

              const out = yield* promptHook("s1", "resumed-persistent");
              const after = (yield* svcs.runningServer(page))!;
              assert.deepStrictEqual(
                [after.serverId, after.port, after.lifetime],
                [before.serverId, before.port, "persistent"],
              );
              const resolved = yield* claims.read(page);
              assert.isTrue(yield* claims.isActive(resolved));
              assert.strictEqual(turnIdOf(resolved!.session), "resumed-persistent");
              const evs = deliveredBatch(hookContext(out)).events;
              assert.deepStrictEqual(
                evs.map((e) => e["id"]),
                [left.id],
              );

              yield* cmdRelease(page);
              assert.isNull(yield* claims.read(page));
              yield* sessions.endHarnessInstance("s1");
              yield* promptHook("s1", "after-release");
              assert.isNull(yield* claims.read(page));
              assert.deepStrictEqual(yield* svcs.runningServer(page), after);
            }),
          );
        }),
      ),
    { tags: ["integration"] },
  );
});
