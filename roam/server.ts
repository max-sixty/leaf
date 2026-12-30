/**
 * Allow Pi Roam's web shell to frame local Leaf page servers and private
 * `pi.ports` forwards of This device.
 *
 * - Local Leaf servers listen on their own loopback port (a distinct browser
 *   origin from Pi Roam) and permit local framing for keyed links
 *   (`server/source/validation.md`).
 * - When Pi Roam has a relay address (`PublicAddresses`), its forward domain
 *   (`https://*.<parent>`) is added so an already-loaded remote tab can frame
 *   newly forwarded Leaf pages without reloading. Active private forwards from
 *   `ForwardCarriers` on This device also add their exact origins.
 */
import {
  type Context,
  contribute,
  defineFacet,
  type FollowObserver,
  untilAborted,
} from "@earendil-works/pi-roam/v1";
import { type MachineId, ThisDevice } from "@earendil-works/pi-roam/v1/environments";
import type { MachineForwards } from "@earendil-works/pi-roam/v1/ports";
import {
  Http,
  OneThing,
  type PublicAddress,
  PublicAddresses,
} from "@earendil-works/pi-roam/v1/server";
import { ForwardCarriers } from "@earendil-works/pi-roam/v1/server/ports";
import { leafPlugin } from "./plugin.ts";

const LOOPBACK_FRAMES = ["http://127.0.0.1:*", "http://localhost:*"] as const;

function relayFrameWildcard(addresses: readonly PublicAddress[]): string | undefined {
  for (const addr of addresses) {
    if (addr.kind !== "relay") continue;
    const parsed = URL.parse(addr.base);
    if (!parsed || parsed.protocol !== "https:") continue;
    const parts = parsed.hostname.split(".");
    if (parts.length < 3) continue;
    const parent = parts.slice(1).join(".");
    const port = parsed.port ? `:${parsed.port}` : "";
    return `https://*.${parent}${port}`;
  }
  return undefined;
}

function privateForwardOrigins(forwards: MachineForwards | undefined): string[] {
  if (!forwards || forwards.status.kind !== "ready") return [];
  const origins = new Set<string>();
  for (const fwd of forwards.forwards) {
    if (fwd.public || fwd.url === null) continue;
    const origin = URL.parse(fwd.url)?.origin;
    if (origin && origin !== "null") origins.add(origin);
  }
  return [...origins].sort();
}

export default defineFacet((host) => {
  contribute(host, leafPlugin.id("frame-csp"), (self) => {
    const publicAddresses = self.registry(PublicAddresses);
    const carriers = self.registry(ForwardCarriers);
    const thisDevice = self.get(OneThing, { kind: ThisDevice.name });
    const forwardOrigins = self.writable<readonly string[]>([]);

    let liveCtx: Context | undefined;
    let detach: (() => void | Promise<void>) | undefined;
    let attachSeq = 0;

    const reattach = async () => {
      const ctx = liveCtx;
      if (!ctx || ctx.abortSignal?.aborted) return;
      const seq = ++attachSeq;
      const prev = detach;
      detach = undefined;
      await prev?.();
      if (seq !== attachSeq || ctx.abortSignal?.aborted) return;
      const entry = carriers.value.get(ThisDevice.name);
      const machine = thisDevice.thing.value;
      if (!entry || !machine) {
        forwardOrigins.set([]);
        return;
      }
      const observer: FollowObserver<unknown> = {
        advance: (call) => {
          if (seq !== attachSeq) return;
          forwardOrigins.set(
            call.kind === "value"
              ? privateForwardOrigins(call.value as MachineForwards | undefined)
              : [],
          );
        },
        end: () => {
          if (seq === attachSeq) forwardOrigins.set([]);
        },
      };
      try {
        const attached = await entry.value.follow(machine as MachineId, observer, ctx);
        if (seq !== attachSeq || ctx.abortSignal?.aborted) {
          await attached.detach();
          return;
        }
        forwardOrigins.set(privateForwardOrigins(attached.value));
        detach = attached.detach;
      } catch {
        if (seq === attachSeq) forwardOrigins.set([]);
      }
    };

    self.on(carriers, () => {
      void reattach();
    });
    self.on(thisDevice.thing, () => {
      void reattach();
    });

    self.onLive(async (ctx) => {
      liveCtx = ctx;
      await reattach();
      await untilAborted(ctx);
      liveCtx = undefined;
      attachSeq += 1;
      await detach?.();
    });

    self.contribute(
      Http,
      self.derive([publicAddresses, forwardOrigins], ([addresses, origins]) => {
        const sources = new Set<string>(LOOPBACK_FRAMES);
        const relay = relayFrameWildcard(addresses);
        if (relay) sources.add(relay);
        for (const origin of origins) sources.add(origin);
        return { csp: { "frame-src": [...sources] } };
      }),
    );
  });
});
