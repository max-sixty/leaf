/** The hook services over a made-up environment, and a page for a session to hold. */
import { BunServices } from "@effect/platform-bun";
import { ConfigProvider, Effect, FileSystem, Layer, Path } from "effect";
import { HttpClient, HttpClientError } from "effect/http";
import type { ChildProcessSpawner } from "effect/process";
import { FileLock } from "../platform/file-lock";
import { Leases } from "../platform/leases";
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
import { ServerControl } from "./server-control";
import { Sessions } from "./sessions";
import { Thread } from "./thread";
import { Wake } from "./wake";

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
  procLayer: Layer.Layer<ProcessInfo> = Layer.orDie(
    ProcessInfo.layer.pipe(Layer.provide(BunServices.layer)),
  ),
  spawnerLayer?: Layer.Layer<ChildProcessSpawner.ChildProcessSpawner>,
) => {
  const envLayer = ConfigProvider.layer(ConfigProvider.fromEnvRecord(env));
  const infra = Layer.mergeAll(
    StateHome.layer.pipe(Layer.provide(envLayer)),
    Layer.orDie(FileLock.layer),
    procLayer,
    RevisionCache.layer,
    DeadHttpLayer,
    envLayer,
  );
  const mid = Layer.mergeAll(
    Leases.layerNoDeps,
    NoopServerControlLayer,
    Sessions.layer,
    PageServices.layer,
  ).pipe(Layer.provideMerge(infra));
  const harnessesLayer = Harnesses.layer.pipe(Layer.provideMerge(mid));
  const claimsEtc = Layer.mergeAll(
    Claims.layer,
    SandboxBridge.layer,
    Completions.layer,
  ).pipe(Layer.provideMerge(harnessesLayer));
  const presenceLayer = Presence.layer.pipe(Layer.provideMerge(claimsEtc));
  const deliveryLayer = Delivery.layer.pipe(Layer.provideMerge(presenceLayer));
  const opsLayer = Layer.mergeAll(
    Wake.layer,
    Thread.layer,
    Reconnect.layer,
    HookTransport.layer,
  ).pipe(Layer.provideMerge(deliveryLayer));
  const hooksLayer = Hooks.layer.pipe(Layer.provideMerge(opsLayer));
  return spawnerLayer !== undefined
    ? hooksLayer.pipe(
        Layer.provideMerge(spawnerLayer),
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
