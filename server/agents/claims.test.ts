import { BunServices } from "@effect/platform-bun";
import { assert, describe, it } from "@effect/vitest";
import {
  ConfigProvider,
  DateTime,
  Effect,
  Equal,
  FileSystem,
  Layer,
  Path,
  PlatformError,
} from "effect";
import { DeadHttpLayer } from "./test-helpers";
import { FileLock } from "../platform/file-lock";
import { ProcessInfo } from "../platform/process-info";
import { RefusedError } from "../platform/refusals";
import { PageServices, PREVIEW, PREVIEW_FILE } from "../serving/service-record";
import { canonicalPath } from "../storage/files";
import { StateHome } from "../storage/state-home";
import { claimantMatches, Claims } from "./claims";
import { Harnesses } from "./harnesses/index";
import { LIFECYCLE_SUFFIX } from "./schemas";
import { Sessions } from "./sessions";

const makeLayer = (
  env: Record<string, string | undefined>,
  fileLockLayer: Layer.Layer<FileLock> = Layer.orDie(FileLock.layer),
) => {
  const envLayer = ConfigProvider.layer(ConfigProvider.fromEnvRecord(env));
  const stateLayer = StateHome.layer.pipe(Layer.provide(envLayer));
  const infra = Layer.mergeAll(
    stateLayer,
    fileLockLayer,
    ProcessInfo.layer,
    DeadHttpLayer,
    envLayer,
  );
  const mid = Layer.mergeAll(Sessions.layer, PageServices.layer).pipe(
    Layer.provideMerge(infra),
  );
  const harnessesLayer = Harnesses.layer.pipe(Layer.provideMerge(mid));
  return Claims.layer.pipe(
    Layer.provideMerge(harnessesLayer),
    Layer.provideMerge(BunServices.layer),
  );
};

describe("agents/claims", () => {
  it.live(
    "publishes flat immutable claims with a link per session, enforces holder/refuseHeld/mayReceive, and never locks on claim reads or writes",
    () =>
      Effect.gen(function* () {
        const fs = yield* FileSystem.FileSystem;
        const pathService = yield* Path.Path;
        const dir = yield* fs.makeTempDirectoryScoped({ prefix: "leaf-claims-v1-" });
        const pageA = yield* canonicalPath(pathService.join(dir, "page-a"));
        const pageB = yield* canonicalPath(pathService.join(dir, "page-b"));
        yield* fs.makeDirectory(pageA);
        yield* fs.makeDirectory(pageB);

        const lockedPaths: Array<string> = [];
        const spyFileLock = Layer.effect(
          FileLock,
          Effect.gen(function* () {
            const real = yield* FileLock;
            return FileLock.of({
              ...real,
              withLock: (lockPath, use, options) => {
                lockedPaths.push(lockPath);
                return real.withLock(lockPath, use, options);
              },
            });
          }),
        ).pipe(Layer.provide(Layer.orDie(FileLock.layer)));

        yield* Effect.gen(function* () {
          const claims = yield* Claims;
          const sessions = yield* Sessions;
          const home = yield* StateHome;

          const harnessA = {
            name: "claude-code" as const,
            session: "sess-a",
            agent: "Claude",
          };
          const harnessB = {
            name: "claude-code" as const,
            session: "sess-b",
            agent: "Claude",
          };

          // Prepare & publish on pageA.
          const prep1 = yield* claims.prepare(harnessA, pageA, "/work/a");
          const pub1 = yield* claims.publish(pageA, prep1);
          assert.strictEqual(pub1.page, pageA);
          assert.strictEqual(pub1.id, "sess-a");
          assert.strictEqual(pub1.acquisition, prep1.acquisition);
          assert.isTrue(claimantMatches(pub1, harnessA));
          assert.isFalse(claimantMatches(pub1, harnessB));

          const claimName = pathService.basename(home.claimPath(pageA));
          const linkOf = (session: string) =>
            fs
              .readLink(pathService.join(home.sessionClaims(session), claimName))
              .pipe(Effect.orElseSucceed(() => null));
          assert.strictEqual(yield* linkOf("sess-a"), pageA);

          // Re-publishing by same session preserves original `ts`.
          const prep2 = yield* claims.prepare(harnessA, pageA, "/work/a");
          const pub2 = yield* claims.publish(pageA, prep2);
          assert.isTrue(Equal.equals(pub2.ts, pub1.ts));
          assert.notStrictEqual(pub1.acquisition, pub2.acquisition);

          // Reads take no file locks; only updateState touches the session lock.
          lockedPaths.length = 0;
          const resolved = yield* claims.read(pageA);
          assert.isNotNull(resolved);
          assert.strictEqual(resolved!.claim.id, "sess-a");
          assert.isNotNull(resolved!.session);
          assert.isTrue(yield* claims.isActive(resolved));
          assert.deepStrictEqual(lockedPaths, []);
          yield* sessions.updateState("sess-a", (cur) =>
            Effect.succeed([
              {
                ...cur,
                lastWake: {
                  at: DateTime.makeUnsafe("2026-12-24T00:00:00Z"),
                  ending: "e1",
                },
              },
              undefined,
            ] as const),
          );
          assert.deepStrictEqual(lockedPaths, [home.sessionLockPath("sess-a")]);

          // Holder / refuseHeld / mayReceive enforcement.
          const holder = yield* claims.holder(pageA);
          assert.isNotNull(holder);
          assert.strictEqual(holder!.claim.id, "sess-a");

          yield* claims.refuseHeld(pageA, harnessA);
          const refused = yield* claims.refuseHeld(pageA, harnessB).pipe(Effect.flip);
          assert.instanceOf(refused, RefusedError);
          assert.include(refused.reason, "held by session sess-a");
          assert.include(refused.reason, "have the user ask for it first");

          assert.isTrue(yield* claims.mayReceive(pageA, "sess-a"));
          assert.isFalse(yield* claims.mayReceive(pageA, "sess-b"));
          assert.isFalse(yield* claims.mayReceive(pageA, null));
          assert.isTrue(yield* claims.mayReceive(pageB, null));

          // namesSession survives a new generation while session stays live, and stops once ended.
          yield* sessions.ensure("sess-a", { kind: "pid", pid: process.pid });
          assert.isTrue(yield* claims.namesSession(pub2, "sess-a"));
          yield* sessions.endSession("sess-a");
          assert.isFalse(yield* claims.isActive(yield* claims.read(pageA)));
          assert.isFalse(yield* claims.namesSession(pub2, "sess-a"));
          assert.isNull(yield* claims.holder(pageA));

          // Publish on pageB and filter list by sessionId.
          const takeB = yield* claims.prepare(harnessB, pageB, "/work/b");
          yield* claims.publish(pageB, takeB);
          assert.strictEqual((yield* claims.list("sess-b")).length, 1);

          // An uncommitted discovery symlink alone does not grant ownership.
          yield* fs.makeDirectory(home.sessionClaims("prepared-only"), {
            recursive: true,
          });
          yield* fs.symlink(
            pageA,
            pathService.join(home.sessionClaims("prepared-only"), claimName),
          );
          assert.deepStrictEqual(yield* claims.held("prepared-only"), []);

          // A takeover moves the link; removing the claim removes the symlink and
          // session retirement cleans up the empty sessionClaims directory.
          yield* claims.publish(
            pageA,
            yield* claims.prepare(harnessB, pageA, "/work/b"),
          );
          assert.isNull(yield* linkOf("sess-a"));
          assert.strictEqual(yield* linkOf("sess-b"), pageA);
          yield* claims.remove(pageA);
          yield* claims.remove(pageB);
          assert.isNull(yield* claims.read(pageB));
          assert.isNull(yield* linkOf("sess-b"));
          yield* sessions.endSession("sess-b");
          assert.isFalse(yield* fs.exists(home.sessionClaims("sess-b")));
        }).pipe(
          Effect.provide(
            makeLayer(
              { XDG_STATE_HOME: dir, CLAUDE_PID: String(process.pid) },
              spyFileLock,
            ),
          ),
        );
      }).pipe(Effect.scoped, Effect.provide(BunServices.layer)),
  );

  it.live(
    "enforces refusePastHooks (exempting previews) and retires gone pages inside list()",
    () =>
      Effect.gen(function* () {
        const fs = yield* FileSystem.FileSystem;
        const pathService = yield* Path.Path;
        const dir = yield* fs.makeTempDirectoryScoped({ prefix: "leaf-claims-hooks-" });
        const normalPage = yield* canonicalPath(pathService.join(dir, "normal-page"));
        const previewPage = yield* canonicalPath(pathService.join(dir, "preview-page"));
        const gonePage = yield* canonicalPath(pathService.join(dir, "gone-page"));
        yield* fs.makeDirectory(normalPage);
        yield* fs.makeDirectory(previewPage);
        yield* fs.makeDirectory(gonePage);

        // Fake an older Leaf root whose page protocol is 0.1.
        const olderLeafRoot = pathService.join(dir, "older-leaf");
        const regDir = pathService.join(olderLeafRoot, "browser", "runtime");
        yield* fs.makeDirectory(regDir, { recursive: true });
        yield* fs.writeFileString(
          pathService.join(regDir, "kernel-registry.json"),
          JSON.stringify({ $events: { protocol: "0.1" } }),
        );

        yield* PREVIEW.write(pathService.join(previewPage, PREVIEW_FILE), {
          example: "demo",
          checkout: "/repo",
          interaction: "author",
          started: "2026-12-24T00:00:00Z",
          input: { source: "a", authored: "b" },
        });

        yield* Effect.gen(function* () {
          const claims = yield* Claims;
          const sessions = yield* Sessions;

          yield* sessions.recordHookSeen("s-behind", olderLeafRoot);
          const err = yield* claims
            .refusePastHooks(normalPage, { session: "s-behind" })
            .pipe(Effect.flip);
          assert.instanceOf(err, RefusedError);
          assert.include(err.reason, "hooks run an older Leaf");

          // Developer previews bypass refusePastHooks.
          yield* claims.refusePastHooks(previewPage, { session: "s-behind" });

          // Publish claim on gonePage, delete directory, list() retires it cleanly.
          const harness = {
            name: "claude-code" as const,
            session: "s-live",
            agent: "Claude",
          };
          const prep = yield* claims.prepare(harness, gonePage, "/work");
          yield* claims.publish(gonePage, prep);
          yield* fs.remove(gonePage, { recursive: true });

          assert.deepStrictEqual(yield* claims.list(), []);
          assert.isNull(yield* claims.read(gonePage));
          const home = yield* StateHome;
          assert.deepStrictEqual(
            yield* fs.readDirectory(home.sessionClaims("s-live")),
            [],
          );
          yield* sessions.endSession("s-live");
          assert.isFalse(yield* fs.exists(home.sessionClaims("s-live")));
        }).pipe(
          Effect.provide(
            makeLayer({ XDG_STATE_HOME: dir, CLAUDE_PID: String(process.pid) }),
          ),
        );

        // PermissionDenied on claims/ recovers cleanly to [].
        const deniedFs = FileSystem.layerNoop({
          readDirectory: (p) =>
            Effect.fail(
              PlatformError.systemError({
                _tag: "PermissionDenied",
                module: "FileSystem",
                method: "readDirectory",
                pathOrDescriptor: p,
              }),
            ),
        });
        const mockState = Layer.succeed(
          StateHome,
          StateHome.of({
            root: "/state/leaf",
            sessionsDir: "/state/leaf/sessions",
            claimsHome: "/state/leaf/claims",
            pagesDir: "/state/leaf/pages",
            pageListingsDir: "/state/leaf/page-listings",
            deliveriesDir: "/state/leaf/deliveries",
            packagesDir: "/state/leaf/packages",
            accessPath: "/state/leaf/access.json",
            accessLockPath: "/state/leaf/access.lock",
            antigravityDir: "/state/leaf/antigravity",
            antigravityEndpointPath: (pid) => `/state/leaf/antigravity/${pid}.json`,
            bridgeDir: "/state/leaf/bridge",
            sessionFiles: (sid) => `/state/leaf/sessions/${sid}`,
            sessionFile: (sid, s) => `/state/leaf/sessions/${sid}.${s}`,
            sessionLockPath: (sid) => `/state/leaf/sessions/${sid}.delivery.lock`,
            sessionLeasePath: (sid, k) => `/state/leaf/sessions/${sid}.${k}`,
            sessionCodexLogPath: (sid) => `/state/leaf/sessions/${sid}.codex.log`,
            sessionProcessPath: (sid, root) =>
              `/state/leaf/sessions/${sid}.process.${root}`,
            sessionCompletionsLockPath: (sid) =>
              `/state/leaf/sessions/${sid}.completions.lock`,
            completionPath: (sid, cid) =>
              `/state/leaf/sessions/${sid}.completion.${cid}`,
            sessionClaims: (sid) => `/state/leaf/claims/${sid}`,
            claimPath: (p) => `/state/leaf/claims/${p}.json`,
            deliveryPath: (id) => `/state/leaf/deliveries/${id}.json`,
            pageListingPath: (p) => `/state/leaf/page-listings/${p}.json`,
            bridgePath: (k, s) => `/state/leaf/bridge/${k}.${s}`,
            pageFiles: (kind, name, p) =>
              `/state/leaf/${kind}/${name}-${p.slice(0, 12)}`,
          }),
        );
        const fsAndPath = Layer.mergeAll(deniedFs, Path.layer);
        const deniedInfra = Layer.mergeAll(
          FileLock.layer,
          ProcessInfo.layer,
          DeadHttpLayer,
          mockState,
        ).pipe(Layer.provideMerge(fsAndPath), Layer.provideMerge(BunServices.layer));
        const deniedMid = Layer.mergeAll(Sessions.layer, PageServices.layer).pipe(
          Layer.provideMerge(deniedInfra),
        );
        const deniedLayer = Claims.layer.pipe(
          Layer.provideMerge(Harnesses.layer.pipe(Layer.provideMerge(deniedMid))),
        );
        const listed = yield* Claims.use((c) => c.list()).pipe(
          Effect.provide(deniedLayer),
        );
        assert.deepStrictEqual(listed, []);
      }).pipe(Effect.scoped, Effect.provide(BunServices.layer)),
  );

  it.live(
    "treats unreadable or incompatible claims and lifecycles as absent without blocking healthy pages",
    () =>
      Effect.gen(function* () {
        const fs = yield* FileSystem.FileSystem;
        const pathService = yield* Path.Path;
        const dir = yield* fs.realPath(
          yield* fs.makeTempDirectoryScoped({ prefix: "leaf-claims-unreadable-" }),
        );

        yield* Effect.gen(function* () {
          const claims = yield* Claims;
          const sessions = yield* Sessions;
          const home = yield* StateHome;
          const claim = Effect.fnUntraced(function* (session: string, name: string) {
            const page = pathService.join(dir, name);
            yield* fs.makeDirectory(page);
            yield* fs.writeFileString(pathService.join(page, "events.jsonl"), "");
            const harness = { name: "claude-code" as const, session, agent: "Claude" };
            yield* claims.publish(page, yield* claims.prepare(harness, page, dir));
            return page;
          });
          const tear = (page: string) =>
            fs.writeFileString(home.claimPath(page), '{"id": "broken');
          const clean = yield* claim("sess-clean", "clean");
          const readable = yield* claim("sess-mine", "readable");
          const tornMine = yield* claim("sess-mine", "torn");
          yield* tear(tornMine);
          yield* tear(yield* claim("sess-other", "other"));

          // Unreadable or incompatible claim files read as absent rather than blocking the session.
          assert.isNull(yield* claims.read(tornMine));
          assert.deepStrictEqual(
            (yield* claims.held("sess-mine")).map((held) => held.claim.page),
            [readable],
          );
          assert.deepStrictEqual(
            (yield* claims.list("sess-mine")).map(({ claim }) => claim.page),
            [readable],
          );
          assert.deepStrictEqual(
            (yield* claims.held("sess-clean")).map((held) => held.claim.page),
            [clean],
          );
          assert.deepStrictEqual(
            (yield* claims.list()).map(({ claim }) => claim.page).sort(),
            [clean, readable].sort(),
          );

          yield* sessions.ensure("sess-dead", { kind: "pid", pid: 999_999_999 });
          const tornSessionPage = yield* claim("sess-torn-held", "torn-session");
          yield* sessions.ensure("sess-torn", { kind: "pid", pid: 999_999_999 });
          for (const sid of ["sess-torn", "sess-torn-held"]) {
            yield* fs.writeFileString(
              home.sessionFile(sid, LIFECYCLE_SUFFIX),
              '{"id": "broken',
            );
          }
          assert.isNull(yield* sessions.readLifecycle("sess-torn-held"));
          const tornScoped = yield* claims.list("sess-torn-held");
          assert.strictEqual(tornScoped.length, 1);
          assert.isNull(tornScoped[0]!.session);
          const machineWide = yield* claims.list();
          assert.deepStrictEqual(
            machineWide.map(({ claim }) => claim.page).sort(),
            [clean, readable, tornSessionPage].sort(),
          );
          assert.isNull(
            machineWide.find(({ claim }) => claim.page === tornSessionPage)?.session,
          );
          assert.strictEqual(
            yield* sessions.retireDead(() => Effect.succeed(false)),
            2,
          );
          assert.isNull(yield* sessions.readLifecycle("sess-dead"));
          assert.isNull(yield* sessions.readLifecycle("sess-other"));
        }).pipe(
          Effect.provide(
            makeLayer({ XDG_STATE_HOME: dir, CLAUDE_PID: String(process.pid) }),
          ),
        );
      }).pipe(Effect.scoped, Effect.provide(BunServices.layer)),
  );

  it.live(
    "a claim is inactive until its session has a lifecycle record, which keeps its generation",
    () =>
      Effect.gen(function* () {
        const fs = yield* FileSystem.FileSystem;
        const pathService = yield* Path.Path;
        const dir = yield* fs.makeTempDirectoryScoped({ prefix: "leaf-claim-70-" });
        const stateDir = pathService.join(dir, "state");
        const pageDir = yield* canonicalPath(pathService.join(dir, "page"));
        yield* fs.makeDirectory(pageDir, { recursive: true });

        yield* Effect.gen(function* () {
          const home = yield* StateHome;
          const claims = yield* Claims;
          const sessions = yield* Sessions;

          const sessionId = "sess-live-1";
          const generation = "gen-keep-me";

          const claimDisk = home.claimPath(pageDir);
          assert.isTrue(claimDisk.endsWith(".json"));
          yield* fs.makeDirectory(pathService.dirname(claimDisk), { recursive: true });
          yield* fs.writeFileString(
            claimDisk,
            `${JSON.stringify({
              page: pageDir,
              ts: "2026-12-24T11:01:00+00:00",
              id: sessionId,
              generation,
              acquisition: "acq-1",
              harness: "claude-code",
              agent: "Claude",
              cwd: pageDir,
            })}\n`,
          );

          // Without a lifecycle record the claim has no session.
          const lifecycleDisk = home.sessionFile(sessionId, LIFECYCLE_SUFFIX);
          assert.isTrue(lifecycleDisk.endsWith(".lifecycle"));
          yield* fs.makeDirectory(pathService.dirname(lifecycleDisk), {
            recursive: true,
          });
          const unrecorded = yield* claims.read(pageDir);
          assert.isNotNull(unrecorded);
          assert.isNull(unrecorded!.session);
          assert.isFalse(yield* claims.isActive(unrecorded));
          assert.isNull(yield* claims.holder(pageDir));

          // Once one exists with matching generation and a live pid owner,
          // `Claims.holder` recognizes it as active and `Sessions.ensure` preserves it.
          yield* fs.writeFileString(
            lifecycleDisk,
            `${JSON.stringify({
              id: sessionId,
              generation,
              revision: 2,
              beganAt: "2026-12-24T11:00:00+00:00",
              endedAt: null,
              providerNamedTurns: false,
              owner: { kind: "pid", pid: process.pid },
              turn: {
                kind: "open",
                id: "turn-1",
                openedAt: "2026-12-24T11:05:00+00:00",
              },
            })}\n`,
          );

          const holder = yield* claims.holder(pageDir);
          assert.isNotNull(holder);
          assert.strictEqual(holder!.claim.id, sessionId);
          assert.strictEqual(holder!.claim.generation, generation);
          assert.strictEqual(holder!.session?.generation, generation);

          // Another session is refused by `refuseHeld`.
          const refused = yield* claims
            .refuseHeld(pageDir, { name: "claude-code", session: "other-sess-2" })
            .pipe(Effect.flip);
          assert.instanceOf(refused, RefusedError);
          assert.include(refused.reason, sessionId);

          // `Sessions.ensure` preserves the session's generation without invalidating claims.
          const ensured = yield* sessions.ensure(sessionId, {
            kind: "pid",
            pid: process.pid,
          });
          assert.strictEqual(ensured.generation, generation);
          assert.isNotNull(yield* claims.holder(pageDir));
        }).pipe(Effect.provide(makeLayer({ XDG_STATE_HOME: stateDir })));
      }).pipe(Effect.scoped, Effect.provide(BunServices.layer)),
  );
});
