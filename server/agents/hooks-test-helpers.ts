/** The hook services over a made-up environment, and a page for a session to hold. */
import { BunServices } from "@effect/platform-bun";
import { ConfigProvider, Context, Effect, FileSystem, Layer, Path } from "effect";
import { HttpClient, HttpClientError } from "effect/http";
import type { ChildProcessSpawner } from "effect/process";
import { FileLock } from "../platform/file-lock";
import { Leases, type LeasesService } from "../platform/leases";
import { ProcessInfo } from "../platform/process-info";
import { withActivatedPage } from "../records/activation";
import { PageServices } from "../serving/service-record";
import { RevisionCache } from "../source/revisions";
import { canonicalPath, EVENTS_FILE, KERNEL_PROTOCOL } from "../storage/files";
import { StateHome } from "../storage/state-home";
import { SandboxBridge } from "./bridge";
import { Claims, type ClaimsService } from "./claims";
import { Completions } from "./completions";
import { Delivery, type DeliveryService } from "./delivery";
import { Harnesses, type HarnessesService } from "./harnesses/index";
import { HookTransport, type HookTransportService } from "./hook-transport";
import { Hooks } from "./hooks";
import { Presence, type PresenceService } from "./presence";
import { Reconnect } from "./reconnect";
import { ServerControl } from "./server-control";
import { Sessions } from "./sessions";
import { Thread } from "./thread";
import { Wake, type WakeService } from "./wake";

export interface HooksLayerOptions {
  readonly procLayer?: Layer.Layer<ProcessInfo>;
  readonly spawnerLayer?: Layer.Layer<ChildProcessSpawner.ChildProcessSpawner>;
  readonly interactive?: boolean;
  readonly wrapFileLock?: (real: FileLock["Service"]) => FileLock["Service"];
  readonly wrapLeases?: (real: LeasesService) => LeasesService;
  readonly wrapHarnesses?: (real: HarnessesService) => HarnessesService;
  readonly wrapClaims?: (real: ClaimsService) => ClaimsService;
  readonly wrapPresence?: (real: PresenceService) => PresenceService;
  readonly wrapDelivery?: (real: DeliveryService) => DeliveryService;
  readonly wrapWake?: (real: WakeService) => WakeService;
  readonly wrapHookTransport?: (real: HookTransportService) => HookTransportService;
}

const wrapService = <I, S, E, R>(
  service: Context.Key<I, S>,
  base: Layer.Layer<I, E, R>,
  wrap?: (real: S) => S,
): Layer.Layer<I, E, R> =>
  wrap
    ? Layer.effect(service, Effect.map(service, wrap)).pipe(Layer.provide(base))
    : base;

const NoopServerControlLayer = Layer.succeed(
  ServerControl,
  ServerControl.of({
    revive: () => Effect.undefined,
    moveServer: () => Effect.void,
  }),
);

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

export const makeHooksLayer = (
  env: Record<string, string | undefined>,
  options: HooksLayerOptions = {},
) => {
  const envLayer = ConfigProvider.layer(ConfigProvider.fromEnvRecord(env));
  const baseProc =
    options.procLayer ??
    Layer.orDie(ProcessInfo.layer.pipe(Layer.provide(BunServices.layer)));
  const procLayer = options.interactive
    ? wrapService(ProcessInfo, baseProc, (real) =>
        ProcessInfo.of({
          ...real,
          processArgv: (pid) =>
            pid === process.pid ? Effect.succeed(["claude"]) : real.processArgv(pid),
        }),
      )
    : baseProc;
  const infra = Layer.mergeAll(
    StateHome.layer.pipe(Layer.provide(envLayer)),
    wrapService(FileLock, Layer.orDie(FileLock.layer), options.wrapFileLock),
    procLayer,
    RevisionCache.layer,
    DeadHttpLayer,
    envLayer,
  );
  const mid = Layer.mergeAll(
    wrapService(Leases, Leases.layerNoDeps, options.wrapLeases),
    NoopServerControlLayer,
    Sessions.layer,
    PageServices.layer,
  ).pipe(Layer.provideMerge(infra));
  const harnessesLayer = wrapService(
    Harnesses,
    Harnesses.layer,
    options.wrapHarnesses,
  ).pipe(Layer.provideMerge(mid));
  const claimsEtc = Layer.mergeAll(
    wrapService(Claims, Claims.layer, options.wrapClaims),
    SandboxBridge.layer,
    Completions.layer,
  ).pipe(Layer.provideMerge(harnessesLayer));
  const presenceLayer = wrapService(
    Presence,
    Presence.layer,
    options.wrapPresence,
  ).pipe(Layer.provideMerge(claimsEtc));
  const deliveryLayer = wrapService(
    Delivery,
    Delivery.layer,
    options.wrapDelivery,
  ).pipe(Layer.provideMerge(presenceLayer));
  const opsLayer = Layer.mergeAll(
    wrapService(Wake, Wake.layer, options.wrapWake),
    Thread.layer,
    Reconnect.layer,
    wrapService(HookTransport, HookTransport.layer, options.wrapHookTransport),
  ).pipe(Layer.provideMerge(deliveryLayer));
  const hooksLayer = Hooks.layer.pipe(Layer.provideMerge(opsLayer));
  return options.spawnerLayer !== undefined
    ? hooksLayer.pipe(
        Layer.provideMerge(options.spawnerLayer),
        Layer.provideMerge(BunServices.layer),
      )
    : hooksLayer.pipe(Layer.provideMerge(BunServices.layer));
};

export const createPage = Effect.fn(function* (
  parentDir: string,
  html = "<!doctype html><html><head><title>Hooks</title></head><body><p>Hello</p></body></html>",
) {
  const fs = yield* FileSystem.FileSystem;
  const pathService = yield* Path.Path;
  const pageDir = yield* canonicalPath(pathService.join(parentDir, "page"));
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
