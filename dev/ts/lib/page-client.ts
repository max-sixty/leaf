/**
 * Canonical HTTP client for a served Leaf page's `/api/state` and `/api/event`
 * endpoints (keyed by `?t=` host token), shared by `visits`, `_journey`, and
 * `_placement`.
 */
import { Effect } from "effect";
import type { CliError } from "effect/cli";
import kernelRegistry from "../../../browser/runtime/kernel-registry.json";
import { errorMessage } from "../../../server/platform/refusals.ts";
import type { HeldServerState } from "../../../server/render/probes.ts";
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
export class PageClient {
  readonly origin: string;
  readonly token: string;

  constructor(url: string) {
    const parsed = new URL(url);
    this.origin = parsed.origin;
    const token = parsed.searchParams.get("t");
    if (!token) throw new Error(`PageClient URL missing ?t= token: ${url}`);
    this.token = token;
  }

  get stateUrl(): string {
    return `${this.origin}/api/state?t=${encodeURIComponent(this.token)}`;
  }

  state(): Effect.Effect<PageStateSnapshot, CliError.UserError> {
    return Effect.tryPromise({
      try: async () => {
        const res = await fetch(this.stateUrl, { signal: AbortSignal.timeout(20_000) });
        if (!res.ok) throw new Error(`HTTP ${res.status} ${await res.text()}`);
        return (await res.json()) as PageStateSnapshot;
      },
      catch: (e) => userError(`reading ${this.stateUrl}: ${errorMessage(e)}`, e),
    });
  }

  post(
    event: Readonly<Record<string, unknown>>,
  ): Effect.Effect<Record<string, unknown>, CliError.UserError> {
    return Effect.gen({ self: this }, function* () {
      const payload: Record<string, unknown> = { ...event };
      const kind = typeof payload["kind"] === "string" ? payload["kind"] : "";
      const contract = KERNEL_KINDS[kind];
      if (contract !== undefined) {
        const madeOn = payload["revision"];
        delete payload["revision"];
        if (contract.record?.properties && "revision" in contract.record.properties) {
          payload["revision"] = madeOn ?? (yield* this.state()).active.revision;
        }
      }
      return yield* Effect.tryPromise({
        try: async () => {
          const res = await fetch(
            `${this.origin}/api/event?t=${encodeURIComponent(this.token)}`,
            {
              method: "POST",
              headers: { "Content-Type": "application/json" },
              body: JSON.stringify(payload),
              signal: AbortSignal.timeout(20_000),
            },
          );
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
  }
}
