/** The hook services over a made-up environment, and a page for a session to hold. */
import { BunServices } from "@effect/platform-bun";
import { ConfigProvider, Deferred, Effect, FileSystem, Layer, Path } from "effect";
import { HttpClient, HttpClientError } from "effect/http";
import type { ChildProcessSpawner } from "effect/process";
import { revivePage } from "../pages/hosting";
import { FileLock } from "../platform/file-lock";
import { Leases, ServerChangingError } from "../platform/leases";
import { ProcessInfo } from "../platform/process-info";
import { withActivatedPage } from "../records/activation";
import { PageServices } from "../serving/service-record";
import { RevisionCache } from "../source/revisions";
import { canonicalPath, EVENTS_FILE, KERNEL_PROTOCOL } from "../storage/files";
import { StateHome } from "../storage/state-home";
import { SandboxBridge } from "./bridge";
import { Claims } from "./claims";
import { Completions } from "./completions";
import { Delivery } from "./delivery";
import { Harnesses } from "./harnesses/index";
import { HookTransport } from "./hook-transport";
import { Hooks } from "./hooks";
import { Presence } from "./presence";
import { Reconnect } from "./reconnect";
import type { LiveTurn } from "./schemas";
import { ServerControl } from "./server-control";
import { Sessions } from "./sessions";
import { Thread } from "./thread";
import { Wake } from "./wake";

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

type Env = Record<string, string | undefined>;

export interface HooksLayerOptions {
  readonly fs?: Layer.Layer<FileSystem.FileSystem> | undefined;
  readonly spawner?: Layer.Layer<ChildProcessSpawner.ChildProcessSpawner> | undefined;
  readonly proc?: Layer.Layer<ProcessInfo> | undefined;
  readonly serverControl?: Layer.Layer<ServerControl> | undefined;
  readonly delayedRevive?:
    | {
        readonly entered: Deferred.Deferred<void>;
        readonly release: Deferred.Deferred<void>;
      }
    | undefined;
  readonly realRevive?: boolean | undefined;
  readonly onNudge?: ((session: string, line: string) => void) | undefined;
  readonly liveTurn?: (() => LiveTurn | null) | undefined;
  readonly processRuns?: (() => boolean) | undefined;
  readonly failServingLock?: boolean | undefined;
  readonly onHeld?:
    | ((sid: string, sessions: Sessions["Service"]) => Effect.Effect<void, unknown>)
    | undefined;
  readonly extra?: Env | undefined;
}

export const makeHooksLayer = (env: Env, opts: HooksLayerOptions = {}) => {
  const envLayer = ConfigProvider.layer(ConfigProvider.fromEnvRecord(env));
  const base = opts.fs ? Layer.merge(BunServices.layer, opts.fs) : BunServices.layer;
  const plat = opts.spawner ? Layer.merge(base, opts.spawner) : base;
  const proc = opts.proc ?? ProcessInfo.layer.pipe(Layer.provide(plat));
  const infra = Layer.mergeAll(
    StateHome.layer.pipe(Layer.provide(envLayer)),
    Layer.orDie(FileLock.layer),
    proc,
    RevisionCache.layer,
    DeadHttpLayer,
    envLayer,
  ).pipe(Layer.provideMerge(plat));

  const leases = opts.failServingLock
    ? Layer.effect(
        Leases,
        Effect.map(Leases, (real) =>
          Leases.of({
            ...real,
            acquireServing: (pageDir) =>
              Effect.fail(
                new ServerChangingError({ pageDir, reason: "server changing" }),
              ),
          }),
        ),
      ).pipe(Layer.provide(Leases.layerNoDeps))
    : Leases.layerNoDeps;

  const baseH = Harnesses.layer.pipe(
    Layer.provideMerge(
      Layer.mergeAll(leases, Sessions.layer, PageServices.layer).pipe(
        Layer.provideMerge(infra),
      ),
    ),
  );
  const harnesses =
    opts.onNudge || opts.liveTurn || opts.processRuns
      ? Layer.effect(
          Harnesses,
          Effect.map(Harnesses, (real) =>
            Harnesses.of({
              ...real,
              ...(opts.onNudge
                ? {
                    nudge: (h, line) =>
                      Effect.sync(() => (opts.onNudge!(h.session, line()), true)),
                  }
                : {}),
              ...(opts.liveTurn
                ? { liveTurn: () => Effect.sync(() => opts.liveTurn!()) }
                : {}),
              ...(opts.processRuns
                ? { processRuns: () => Effect.sync(() => opts.processRuns!()) }
                : {}),
            }),
          ),
        ).pipe(Layer.provideMerge(baseH))
      : baseH;

  const baseC = Claims.layer.pipe(Layer.provideMerge(harnesses));
  const claims = opts.onHeld
    ? Layer.effect(
        Claims,
        Effect.gen(function* () {
          const real = yield* Claims;
          const sessions = yield* Sessions;
          return Claims.of({
            ...real,
            held: (sid) =>
              opts.onHeld!(sid, sessions).pipe(
                Effect.ignore,
                Effect.andThen(real.held(sid)),
              ),
          });
        }),
      ).pipe(Layer.provideMerge(baseC))
    : baseC;

  const claimsEtc = Layer.mergeAll(
    claims,
    SandboxBridge.layer.pipe(Layer.provideMerge(harnesses)),
    Completions.layer.pipe(Layer.provideMerge(harnesses)),
  );
  const sc =
    opts.delayedRevive || opts.realRevive
      ? Layer.effect(
          ServerControl,
          Effect.gen(function* () {
            const ctx = yield* Effect.context<
              | FileSystem.FileSystem
              | Path.Path
              | Leases
              | PageServices
              | Claims
              | ChildProcessSpawner.ChildProcessSpawner
            >();
            return ServerControl.of({
              revive: (p, h, ro) =>
                (opts.delayedRevive
                  ? Deferred.succeed(opts.delayedRevive.entered, undefined).pipe(
                      Effect.andThen(Deferred.await(opts.delayedRevive.release)),
                    )
                  : Effect.void
                ).pipe(
                  Effect.andThen(revivePage(p, h, ro).pipe(Effect.provideContext(ctx))),
                ),
              moveServer: () => Effect.void,
            });
          }),
        ).pipe(Layer.provideMerge(claimsEtc))
      : (
          opts.serverControl ??
          Layer.succeed(
            ServerControl,
            ServerControl.of({
              revive: () => Effect.undefined,
              moveServer: () => Effect.void,
            }),
          )
        ).pipe(Layer.provideMerge(claimsEtc));

  const delivery = Delivery.layer.pipe(
    Layer.provideMerge(Presence.layer.pipe(Layer.provideMerge(sc))),
  );
  return Hooks.layer.pipe(
    Layer.provideMerge(
      Layer.mergeAll(
        Wake.layer,
        Thread.layer,
        Reconnect.layer,
        HookTransport.layer,
      ).pipe(Layer.provideMerge(delivery)),
    ),
  );
};

export const createPage = Effect.fn(function* (
  parentDir: string,
  html = "<!doctype html><html><head><title>Hooks</title></head><body><p>Hello</p></body></html>",
  name = "page",
) {
  const fs = yield* FileSystem.FileSystem;
  const pathService = yield* Path.Path;
  const pageDir = yield* canonicalPath(pathService.join(parentDir, name));
  yield* fs.makeDirectory(pageDir, { recursive: true });
  yield* fs.writeFileString(pathService.join(pageDir, EVENTS_FILE), "");
  yield* fs.writeFileString(
    pathService.join(pageDir, "layer.json"),
    JSON.stringify({
      format: `leaf-layer/${KERNEL_PROTOCOL}`,
      packages: ["default"],
    }),
  );
  yield* fs.writeFileString(pathService.join(pageDir, "index.html"), html);
  return pageDir;
});

/** Claim the page for the session the environment names. */
export const claimPage = Effect.fn(function* (pageDir: string) {
  const claims = yield* Claims;
  const harness = (yield* (yield* Harnesses).fromEnv)!;
  yield* withActivatedPage(pageDir, () => Effect.void);
  yield* claims.publish(pageDir, yield* claims.prepare(harness, pageDir, pageDir));
});
