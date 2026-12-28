/**
 * Canonical HTTP client for a served Leaf page's `/api/state` and `/api/event`
 * endpoints (keyed by `?t=` host token), shared by `visits`, `_journey`, and
 * `_placement`, and the same state read through a browser context's own requests.
 */
import { Effect } from "effect";
import type { CliError } from "effect/cli";
import type { APIRequestContext, APIResponse } from "playwright-core";
import kernelRegistry from "../../../browser/runtime/kernel-registry.json";
import type { ServedEvent, ServedState } from "../../../browser/types/contract.ts";
import { errorMessage } from "../../../server/platform/refusals.ts";
import { userError } from "./cli.ts";

const KERNEL_KINDS = kernelRegistry.$events.kinds as Readonly<
  Record<
    string,
    { readonly record?: { readonly properties?: Readonly<Record<string, unknown>> } }
  >
>;

/** What `/api/state` serves for a page that has a revision. */
export type PageStateSnapshot = ServedState & {
  readonly active: NonNullable<ServedState["active"]>;
};

/** Served page API client keyed by the page's `?t=` host token. */
export interface PageClient {
  readonly origin: string;
  readonly token: string;
  readonly stateUrl: string;
  readonly state: Effect.Effect<PageStateSnapshot, CliError.UserError>;
  readonly post: (
    event: Readonly<Record<string, unknown>>,
  ) => Effect.Effect<ServedEvent, CliError.UserError>;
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
  ): Effect.fn.Return<ServedEvent, CliError.UserError> {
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
        return ((await res.json()) as { readonly event: ServedEvent }).event;
      },
      catch: (e) => userError(errorMessage(e), e),
    });
  });

  return { origin, token, stateUrl, state, post };
};

interface SimpleApiResponse {
  ok(): boolean;
  status(): number;
  headers(): Record<string, string>;
  text(): Promise<string>;
  json(): Promise<unknown>;
}

/** `response`, or its status and the start of its body thrown where it is no success. */
export async function answered<R extends SimpleApiResponse>(
  response: R,
  url: string,
): Promise<R> {
  if (!response.ok()) {
    const body = (await response.text()).trim().slice(0, 400);
    throw userError(`${url} returned ${response.status()}: ${body}`);
  }
  return response;
}

// Playwright waits 250 ms after a reset connection and twice as long each time after, so
// these last through about eight seconds of resets, as the hosted site has had.
const STATE_RESET_RETRIES = 5;

/** Read a page's state as its tab does, through any connection resets. */
export async function readState(
  request: APIRequestContext,
  url: string,
  headers?: Readonly<Record<string, string>>,
): Promise<APIResponse> {
  const res = await request.get(url, {
    ...(headers ? { headers: { ...headers } } : {}),
    maxRetries: STATE_RESET_RETRIES,
  });
  return answered(res, url);
}
