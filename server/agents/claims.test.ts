import { BunServices } from "@effect/platform-bun";
import { assert, describe, it } from "@effect/vitest";
import {
  ConfigProvider,
  Effect,
  FileSystem,
  Layer,
  Path,
  PlatformError,
} from "effect";
import { HttpClient, HttpClientError } from "effect/http";
import { FileLock } from "../platform/file-lock";
import { Leases } from "../platform/leases";
import { ProcessInfo } from "../platform/process-info";
import { RefusedError } from "../platform/refusals";
import { PageServices, PREVIEW, PREVIEW_FILE } from "../serving/service-record";
import { canonicalPath, KERNEL_PROTOCOL } from "../storage/files";
import { StateHome } from "../storage/state-home";
import { claimantMatches, Claims, sameClaim } from "./claims";
import { Harnesses } from "./harnesses/index";
import {
  LIFECYCLE_SUFFIX,
  PAGE_CLAIM,
  SESSION_LIFECYCLE,
} from "./schemas";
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
  const leasesLayer = Leases.layerNoDeps.pipe(Layer.provide(fileLockLayer));
  const infra = Layer.mergeAll(
    stateLayer,
    fileLockLayer,
    leasesLayer,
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
    "publishes flat immutable claims without symlink partitions, enforces holder/refuseHeld/mayReceive, and never locks claims.lock on reads or wakes",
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
          assert.isTrue(sameClaim(pub1, prep1));
          assert.isTrue(claimantMatches(pub1, harnessA));
          assert.isFalse(claimantMatches(pub1, harnessB));

          // Verify flat storage ONLY: no subdirectories or symlinks inside claims/!
          const claimDirEntries = yield* fs.readDirectoryEntries(home.claimsHome);
          assert.strictEqual(claimDirEntries.length, 1);
          assert.strictEqual(claimDirEntries[0]!.type, "File");
          assert.isTrue(claimDirEntries[0]!.name.endsWith("@1.json"));

          // Re-publishing by same session preserves original `ts`.
          const prep2 = yield* claims.prepare(harnessA, pageA, "/work/a");
          const pub2 = yield* claims.publish(pageA, prep2);
          assert.strictEqual(pub2.ts, pub1.ts);
          assert.isFalse(sameClaim(pub1, pub2));

          // Reads and wakes MUST NOT touch claims.lock!
          lockedPaths.length = 0;
          const resolved = yield* claims.read(pageA);
          assert.isNotNull(resolved);
          assert.strictEqual(resolved!.claim.id, "sess-a");
          assert.isNotNull(resolved!.session);
          assert.isTrue(yield* claims.isActive(resolved));
          yield* sessions.updateWake("sess-a", {
            lastWake: { at: "2026-12-24T00:00:00Z", ending: "e1" },
          });
          assert.isFalse(
            lockedPaths.includes(home.claimsLockPath),
            "reads and wakes must never acquire claims.lock",
          );

          // Holder / refuseHeld / mayReceive enforcement.
          const holder = yield* claims.holder(pageA);
          assert.isNotNull(holder);
          assert.strictEqual(holder!._tag, "claim");

          yield* claims.refuseHeld(pageA, harnessA);
          const refused = yield* claims
            .refuseHeld(pageA, harnessB)
            .pipe(Effect.flip);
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

          // Other-shape claim & lifecycle arbitration.
          const otherClaimPath = PAGE_CLAIM.file(
            home.claimPath(pageB),
            pathService,
          ).replace("@1.json", "@99.json");
          yield* fs.writeFileString(otherClaimPath, '{"format":"leaf-claim/99"}\n');
          const otherHolder = yield* claims.holder(pageB);
          assert.isNotNull(otherHolder);
          assert.strictEqual(otherHolder!._tag, "other-version");
          const refusedOther = yield* claims
            .refuseHeld(pageB, harnessA)
            .pipe(Effect.flip);
          assert.instanceOf(refusedOther, RefusedError);

          // Publishing at @1 clears other-shape claims on takeover.
          const takeB = yield* claims.prepare(harnessB, pageB, "/work/b");
          yield* claims.publish(pageB, takeB);
          assert.isFalse(yield* fs.exists(otherClaimPath));
          assert.strictEqual((yield* claims.forSession("sess-b")).length, 1);

          // Other-shape lifecycle holds page for another reader when @1 lifecycle is missing.
          const pageC = yield* canonicalPath(pathService.join(dir, "page-c"));
          yield* fs.makeDirectory(pageC);
          yield* PAGE_CLAIM.write(home.claimPath(pageC), {
            page: pageC,
            ts: "2026-12-24T00:00:00Z",
            id: "sess-other-ver",
            generation: "g-other",
            acquisition: "acq-other",
            harness: "claude-code",
            agent: "Claude",
            cwd: "/work",
          });
          const otherLcPath = SESSION_LIFECYCLE.file(
            home.sessionFile("sess-other-ver", LIFECYCLE_SUFFIX),
            pathService,
          ).replace("@1.json", "@99.json");
          yield* fs.makeDirectory(pathService.dirname(otherLcPath), {
            recursive: true,
          });
          yield* fs.writeFileString(otherLcPath, '{"format":"leaf-session/99"}\n');
          const lcHolder = yield* claims.holder(pageC, "sess-b");
          if (lcHolder === null || lcHolder._tag !== "other-version") {
            assert.fail("expected other-version holder");
          }
          assert.include(lcHolder.description, "sess-other-ver");

          // Remove clears claim.
          yield* claims.remove(pageB);
          assert.isNull(yield* claims.read(pageB));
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
    "enforces refusePastHooks (exempting previews) and retires gone pages cleanly",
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

          // Publish claim on gonePage, delete directory, retireGone removes it cleanly.
          const harness = {
            name: "claude-code" as const,
            session: "s-live",
            agent: "Claude",
          };
          const prep = yield* claims.prepare(harness, gonePage, "/work");
          yield* claims.publish(gonePage, prep);
          yield* fs.remove(gonePage, { recursive: true });

          const retired = yield* claims.retireGone;
          assert.strictEqual(retired, 1);
          assert.isNull(yield* claims.read(gonePage));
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
            canonicalRoot: "/state/leaf",
            sessionsDir: "/state/leaf/sessions",
            claimsHome: "/state/leaf/claims",
            claimsLockPath: "/state/leaf/claims.lock",
            pageListingsDir: "/state/leaf/page-listings",
            accessPath: "/state/leaf/access.json",
            accessLockPath: "/state/leaf/access.lock",
            antigravityAppPath: "/state/leaf/antigravity-app.json",
            deliveriesDir: "/state/leaf/deliveries",
            httpConnectionsDir: "/state/leaf/http-connections",
            fileBindingsDir: "/state/leaf/file-bindings",
            renderReadingsDir: "/state/leaf/render-readings",
            drawnVisualsDir: "/state/leaf/drawn-visuals",
            bridgeDir: "/state/leaf/bridge",
            packagesDir: "/state/leaf/packages",
            screensDir: "/state/leaf/screens",
            picturesDir: "/state/leaf/pictures",
            pagesDir: "/state/leaf/pages",
            sessionFile: (sid, s) => `/state/leaf/sessions/${sid}.${s}`,
            sessionLockPath: (sid) => `/state/leaf/sessions/${sid}.lock`,
            sessionLeasePath: (sid, k) => `/state/leaf/sessions/${sid}.${k}`,
            completionPath: (sid, id) => `/state/leaf/sessions/${sid}.completion.${id}.json`,
            completionsLockPath: (sid) => `/state/leaf/sessions/${sid}.completions.lock`,
            claimPath: (p) => `/state/leaf/claims/${p}.json`,
            pageListingPath: (p) => `/state/leaf/page-listings/${p}.json`,
            deliveryPath: (id) => `/state/leaf/deliveries/${id}.json`,
            httpConnectionPath: (p) => `/state/leaf/http-connections/${p}.json`,
            fileBindingPath: (p) => `/state/leaf/file-bindings/${p}.json`,
            renderReadingPath: (p) => `/state/leaf/render-readings/${p}.json`,
            drawnVisualsPath: (p) => `/state/leaf/drawn-visuals/${p}.json`,
            bridgePath: (k, s) => `/state/leaf/bridge/${k}.${s}`,
          }),
        );
        const fsAndPath = Layer.mergeAll(deniedFs, Path.layer);
        const deniedInfra = Layer.mergeAll(
          FileLock.layer,
          Leases.layerNoDeps.pipe(Layer.provide(FileLock.layer)),
          ProcessInfo.layer,
          DeadHttpLayer,
          mockState,
        ).pipe(
          Layer.provideMerge(fsAndPath),
          Layer.provideMerge(BunServices.layer),
        );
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
});
