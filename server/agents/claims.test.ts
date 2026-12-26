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
import { HttpClient, HttpClientError } from "effect/http";
import { FileLock } from "../platform/file-lock";
import { ProcessInfo } from "../platform/process-info";
import { RefusedError } from "../platform/refusals";
import { PageServices, PREVIEW, PREVIEW_FILE } from "../serving/service-record";
import { canonicalPath, KERNEL_PROTOCOL } from "../storage/files";
import { StateHome } from "../storage/state-home";
import { claimantMatches, Claims } from "./claims";
import { Harnesses } from "./harnesses/index";
import { LIFECYCLE_SUFFIX, PAGE_CLAIM, SESSION_LIFECYCLE } from "./schemas";
import { Sessions } from "./sessions";

const DeadHttpLayer = Layer.succeed(
  HttpClient.HttpClient,
  HttpClient.make((request) =>
    Effect.fail(
      new HttpClientError.HttpClientError({
        reason: new HttpClientError.TransportError({
          request,
          cause: new Error("unreachable"),
        }),
      }),
    ),
  ),
);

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
    "publishes flat immutable claims with a link per session, enforces holder/refuseHeld/mayReceive, and never locks claims.lock on reads or wakes",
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

          const claimName = pathService.basename(
            PAGE_CLAIM.file(home.claimPath(pageA), pathService),
          );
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

          // Reads and wakes MUST NOT touch claims.lock!
          lockedPaths.length = 0;
          const resolved = yield* claims.read(pageA);
          assert.isNotNull(resolved);
          assert.strictEqual(resolved!.claim.id, "sess-a");
          assert.isNotNull(resolved!.session);
          assert.isTrue(yield* claims.isActive(resolved));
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
          assert.isFalse(
            lockedPaths.includes(home.claimsLockPath),
            "reads and wakes must never acquire claims.lock",
          );

          // Holder / refuseHeld / mayReceive enforcement.
          const holder = yield* claims.holder(pageA);
          assert.isNotNull(holder);
          assert.strictEqual(holder!.claim.id, "sess-a");

          yield* claims.refuseHeld(pageA, harnessA);
          const refused = yield* claims.refuseHeld(pageA, harnessB).pipe(Effect.flip);
          assert.instanceOf(refused, RefusedError);
          assert.include(refused.reason, "held by session sess-a");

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

          // A takeover moves the link, and removing the claim removes it.
          yield* claims.publish(
            pageA,
            yield* claims.prepare(harnessB, pageA, "/work/b"),
          );
          assert.isNull(yield* linkOf("sess-a"));
          assert.strictEqual(yield* linkOf("sess-b"), pageA);
          yield* claims.remove(pageA);
          yield* claims.remove(pageB);
          assert.isNull(yield* claims.read(pageB));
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

        // Fake an older Leaf root whose kernel protocol is KERNEL_PROTOCOL - 1.
        const olderLeafRoot = pathService.join(dir, "older-leaf");
        const regDir = pathService.join(olderLeafRoot, "browser", "runtime");
        yield* fs.makeDirectory(regDir, { recursive: true });
        yield* fs.writeFileString(
          pathService.join(regDir, "kernel-registry.json"),
          JSON.stringify({ $events: { protocol: KERNEL_PROTOCOL - 1 } }),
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
            claimsLockPath: "/state/leaf/claims.lock",
            pagesDir: "/state/leaf/pages",
            pageListingsDir: "/state/leaf/page-listings",
            deliveriesDir: "/state/leaf/deliveries",
            packagesDir: "/state/leaf/packages",
            accessPath: "/state/leaf/access.json",
            accessLockPath: "/state/leaf/access.lock",
            antigravityAppPath: "/state/leaf/antigravity-app.json",
            bridgeDir: "/state/leaf/bridge",
            sessionFiles: (sid) => `/state/leaf/sessions/${sid}`,
            sessionFile: (sid, s) => `/state/leaf/sessions/${sid}.${s}`,
            sessionLockPath: (sid) => `/state/leaf/sessions/${sid}.delivery.lock`,
            sessionLeasePath: (sid, k) => `/state/leaf/sessions/${sid}.${k}`,
            sessionStartLockPath: (sid) => `/state/leaf/sessions/${sid}.start`,
            sessionCodexLogPath: (sid) => `/state/leaf/sessions/${sid}.codex.log`,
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

  it.live("loses only the page whose claim can't be read", () =>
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
          fs.writeFileString(
            PAGE_CLAIM.file(home.claimPath(page), pathService),
            '{"format": "leaf-cl',
          );
        const readable = yield* claim("sess-mine", "readable");
        yield* tear(yield* claim("sess-mine", "torn"));
        yield* tear(yield* claim("sess-other", "other"));

        assert.deepStrictEqual(
          (yield* claims.held("sess-mine")).map((held) => held.claim.page),
          [readable],
        );
        assert.deepStrictEqual(
          (yield* claims.list()).map(({ claim }) => claim.page),
          [readable],
        );

        yield* sessions.ensure("sess-dead", { kind: "pid", pid: 999_999_999 });
        yield* sessions.ensure("sess-torn", { kind: "pid", pid: 999_999_999 });
        yield* fs.writeFileString(
          SESSION_LIFECYCLE.file(
            home.sessionFile("sess-torn", LIFECYCLE_SUFFIX),
            pathService,
          ),
          '{"format": "leaf-se',
        );
        assert.strictEqual(yield* sessions.retireDead(() => Effect.succeed(false)), 1);
        assert.isNull(yield* sessions.readLifecycle("sess-dead"));
        assert.isNotNull(yield* sessions.readLifecycle("sess-other"));
      }).pipe(
        Effect.provide(
          makeLayer({ XDG_STATE_HOME: dir, CLAUDE_PID: String(process.pid) }),
        ),
      );
    }).pipe(Effect.scoped, Effect.provide(BunServices.layer)),
  );

  it.live(
    "recognizes a Python-written claim@68.json (with wake) + @69.lifecycle as active and preserves its generation",
    () =>
      Effect.gen(function* () {
        const fs = yield* FileSystem.FileSystem;
        const pathService = yield* Path.Path;
        const dir = yield* fs.makeTempDirectoryScoped({ prefix: "leaf-py-claim-" });
        const stateDir = pathService.join(dir, "state");
        const pageDir = yield* canonicalPath(pathService.join(dir, "page"));
        yield* fs.makeDirectory(pageDir, { recursive: true });

        yield* Effect.gen(function* () {
          const home = yield* StateHome;
          const claims = yield* Claims;
          const sessions = yield* Sessions;

          const pySessionId = "py-sess-live-1";
          const pyGeneration = "py-gen-keep-me";

          // Write Python-shaped @69 lifecycle record with live process.pid owner.
          const lifecycleDisk = SESSION_LIFECYCLE.file(
            home.sessionFile(pySessionId, LIFECYCLE_SUFFIX),
            pathService,
          );
          assert.isTrue(lifecycleDisk.endsWith("@69.lifecycle"));
          yield* fs.makeDirectory(pathService.dirname(lifecycleDisk), {
            recursive: true,
          });
          yield* fs.writeFileString(
            lifecycleDisk,
            `${JSON.stringify({
              format: "leaf-session/69",
              id: pySessionId,
              generation: pyGeneration,
              revision: 2,
              began: "2026-12-24T11:00:00+00:00",
              ended: null,
              provider: false,
              turn: "py-turn-1",
              turn_opened: "2026-12-24T11:05:00+00:00",
              turn_closed: null,
              owner: { pid: process.pid },
            })}\n`,
          );

          // Write Python-shaped claim@68.json including Python's optional `wake` object.
          const claimDisk = PAGE_CLAIM.file(home.claimPath(pageDir), pathService);
          assert.isTrue(claimDisk.endsWith("@68.json"));
          yield* fs.makeDirectory(pathService.dirname(claimDisk), { recursive: true });
          yield* fs.writeFileString(
            claimDisk,
            `${JSON.stringify({
              format: "leaf-claim/68",
              page: pageDir,
              ts: "2026-12-24T11:01:00+00:00",
              id: pySessionId,
              generation: pyGeneration,
              acquisition: "py-acq-1",
              harness: "claude-code",
              agent: "Claude",
              cwd: pageDir,
              wake: {
                ending: "py-turn-0@2026-12-24T11:00:30+00:00",
                state: "nudged",
                attempts: 0,
                retry_at: null,
              },
            })}\n`,
          );

          // `Claims.holder` recognizes the Python claim + lifecycle as active.
          const holder = yield* claims.holder(pageDir);
          assert.isNotNull(holder);
          assert.strictEqual(holder!.claim.id, pySessionId);
          assert.strictEqual(holder!.claim.generation, pyGeneration);
          assert.strictEqual(holder!.session?.generation, pyGeneration);

          // Another session is refused by `refuseHeld`.
          const refused = yield* claims
            .refuseHeld(pageDir, { name: "claude-code", session: "other-sess-2" })
            .pipe(Effect.flip);
          assert.instanceOf(refused, RefusedError);
          assert.include(refused.reason, pySessionId);

          // `Sessions.ensure` preserves the Python session's generation without invalidating claims.
          const ensured = yield* sessions.ensure(pySessionId, {
            kind: "pid",
            pid: process.pid,
          });
          assert.strictEqual(ensured.generation, pyGeneration);
          assert.isNotNull(yield* claims.holder(pageDir));
        }).pipe(Effect.provide(makeLayer({ XDG_STATE_HOME: stateDir })));
      }).pipe(Effect.scoped, Effect.provide(BunServices.layer)),
  );

  it.live(
    "preserves ownership when discovery locator publication fails and ignores an uncommitted locator",
    () =>
      Effect.gen(function* () {
        const fs = yield* FileSystem.FileSystem;
        const pathService = yield* Path.Path;
        for (const previousOwner of [null, "previous-owner"] as const) {
          const dir = yield* fs.makeTempDirectoryScoped({
            prefix: "leaf-claim-loc-fail-",
          });
          const pageDir = yield* canonicalPath(pathService.join(dir, "page"));
          yield* fs.makeDirectory(pageDir);
          yield* fs.writeFileString(pathService.join(pageDir, "events.jsonl"), "");

          yield* Effect.gen(function* () {
            const claims = yield* Claims;
            const home = yield* StateHome;

            if (previousOwner !== null) {
              const prevHarness = {
                name: "claude-code" as const,
                session: previousOwner,
                agent: "Claude",
              };
              yield* claims.publish(
                pageDir,
                yield* claims.prepare(prevHarness, pageDir, dir),
              );
            }
            const before = yield* claims.read(pageDir);

            // An uncommitted discovery symlink alone does not grant ownership.
            const claimName = pathService.basename(
              PAGE_CLAIM.file(home.claimPath(pageDir), pathService),
            );
            yield* fs.makeDirectory(home.sessionClaims("prepared-only"), {
              recursive: true,
            });
            yield* fs.symlink(
              pageDir,
              pathService.join(home.sessionClaims("prepared-only"), claimName),
            );
            assert.deepStrictEqual(yield* claims.held("prepared-only"), []);

            // No claim can commit while a directory obstructs the successor's locator.
            const locator = pathService.join(
              home.sessionClaims("successor"),
              claimName,
            );
            yield* fs.makeDirectory(locator, { recursive: true });
            const successor = {
              name: "claude-code" as const,
              session: "successor",
              agent: "Claude",
            };
            const prepared = yield* claims.prepare(successor, pageDir, dir);
            const failed = yield* claims.publish(pageDir, prepared).pipe(Effect.flip);
            assert.isTrue(PlatformError.isPlatformError(failed));
            if (PlatformError.isPlatformError(failed)) {
              assert.strictEqual(failed.reason._tag, "AlreadyExists");
            }
            assert.isTrue(Equal.equals(yield* claims.read(pageDir), before));
            assert.deepStrictEqual(yield* claims.held("successor"), []);
            if (previousOwner !== null) {
              assert.deepStrictEqual(
                (yield* claims.held(previousOwner)).map((h) => h.claim.page),
                [pageDir],
              );
            }
          }).pipe(
            Effect.provide(
              makeLayer({ XDG_STATE_HOME: dir, CLAUDE_PID: String(process.pid) }),
            ),
          );
        }
      }).pipe(Effect.scoped, Effect.provide(BunServices.layer)),
  );
});
