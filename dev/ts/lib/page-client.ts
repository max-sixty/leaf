/**
 * Canonical HTTP client for a served Leaf page's `/api/state` and `/api/event`
 * endpoints (keyed by `?t=` host token), shared by `visits`, `_journey`, and
 * `_placement`.
 */
import { Effect } from "effect";
import type { CliError } from "effect/cli";
import kernelRegistry from "../../../browser/runtime/kernel-registry.json";
import { errorMessage } from "../../../server/platform/refusals.ts";
import type { HeldServerState } from "../../../server/render/readiness.ts";
import { userError } from "./cli.ts";

const KERNEL_KINDS = kernelRegistry.$events.kinds as Readonly<
  Record<
    string,
    { readonly record?: { readonly properties?: Readonly<Record<string, unknown>> } }
  >
>;

export type PageStateSnapshot = HeldServerState & {
  readonly active: { readonly revision: number };
  readonly [key: string]: unknown;
};

/** Served page API client keyed by the page's `?t=` host token. */
export interface PageClient {
  readonly origin: string;
  readonly token: string;
  readonly stateUrl: string;
  readonly state: Effect.Effect<PageStateSnapshot, CliError.UserError>;
  readonly post: (
    event: Readonly<Record<string, unknown>>,
  ) => Effect.Effect<Record<string, unknown>, CliError.UserError>;
}

export const makePageClient = (url: string): PageClient => {
  const parsed = new URL(url);
  const origin = parsed.origin;
  const token = parsed.searchParams.get("t");
  if (!token) throw new Error(`PageClient URL missing ?t= token: ${url}`);
  const stateUrl = `${origin}/api/state?t=${encodeURIComponent(token)}`;
  const eventUrl = `${origin}/api/event?t=${encodeURIComponent(token)}`;

  const state: Effect.Effect<PageStateSnapshot, CliError.UserError> = Effect.tryPromise(
    {
      try: async () => {
        const res = await fetch(stateUrl, { signal: AbortSignal.timeout(20_000) });
        if (!res.ok) throw new Error(`HTTP ${res.status} ${await res.text()}`);
        return (await res.json()) as PageStateSnapshot;
      },
      catch: (e) => userError(`reading ${stateUrl}: ${errorMessage(e)}`, e),
    },
  );

  const post = Effect.fn("pageClient.post")(function* (
    event: Readonly<Record<string, unknown>>,
  ): Effect.fn.Return<Record<string, unknown>, CliError.UserError> {
    const payload: Record<string, unknown> = { ...event };
    const kind = typeof payload["kind"] === "string" ? payload["kind"] : "";
    const contract = KERNEL_KINDS[kind];
    if (contract !== undefined) {
      const madeOn = payload["revision"];
      delete payload["revision"];
      if (contract.record?.properties && "revision" in contract.record.properties) {
        payload["revision"] = madeOn ?? (yield* state).active.revision;
      }
    }
    return yield* Effect.tryPromise({
      try: async () => {
        const res = await fetch(eventUrl, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(payload),
          signal: AbortSignal.timeout(20_000),
        });
        if (!res.ok) {
          throw new Error(
            `posting ${JSON.stringify(payload)}: HTTP ${res.status} ${await res.text()}`,
          );
        }
        return ((await res.json()) as { readonly event: Record<string, unknown> })
          .event;
      },
      catch: (e) => userError(errorMessage(e), e),
    });
  });

  return { origin, token, stateUrl, state, post };
};
