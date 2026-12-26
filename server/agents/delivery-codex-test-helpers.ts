/**
 * Shared test helpers for `server/agents/delivery-contracts.test.ts` and
 * `server/agents/codex-adapter-contracts.test.ts`.
 */
import { Effect, Layer, Option, Ref } from "effect";
import { HttpClient, HttpClientError } from "effect/http";
import { AdviceCollector } from "../platform/command-result";
import type { StructuredFinding } from "../platform/refusals";
import { Delivery, type DeliveryService } from "./delivery";
import { HookTransport, type HookTransportService } from "./hook-transport";
import { Hooks } from "./hooks";
import { Presence, type PresenceService } from "./presence";
import { ServerControl } from "./server-control";

export const DeadHttpLayer = Layer.succeed(
  HttpClient.HttpClient,
  HttpClient.make((request) =>
    Effect.fail(
      new HttpClientError.HttpClientError({
        reason: new HttpClientError.TransportError({
          request,
          description: "unreachable",
        }),
      }),
    ),
  ),
);

export const NoopServerControlLayer = Layer.succeed(
  ServerControl,
  ServerControl.of({
    revive: () => Effect.undefined,
    moveServer: () => Effect.void,
  }),
);

/** Run `effect` capturing advisory findings recorded via `noteFindings`. */
export const withCollectedFindings = <A, E, R>(
  effect: Effect.Effect<A, E, R>,
): Effect.Effect<readonly [A, ReadonlyArray<StructuredFinding>], E, R> =>
  Effect.gen(function* () {
    const adviceRef = yield* Ref.make<{
      readonly notes: ReadonlyArray<StructuredFinding>;
    }>({ notes: [] });
    const value = yield* effect.pipe(
      Effect.provideService(AdviceCollector, Option.some(adviceRef)),
    );
    return [value, (yield* Ref.get(adviceRef)).notes] as const;
  });

/**
 * Run a Codex hook with a fresh `Hooks` / `HookTransport` stack overriding one
 * collaborator (`Presence`, `Delivery`, or `HookTransport`).
 */
export const runCodexHookWithOverrides = (options: {
  readonly sessionId: string;
  readonly event: string;
  readonly rolloutPath: string;
  readonly turn?: string;
  readonly presence?: (base: PresenceService) => PresenceService;
  readonly delivery?: (base: DeliveryService) => DeliveryService;
  readonly hookTransport?: (base: HookTransportService) => HookTransportService;
}) =>
  Effect.gen(function* () {
    const presence = yield* Presence;
    const delivery = yield* Delivery;
    const hookTransport = yield* HookTransport;

    const transportLayer =
      options.hookTransport !== undefined
        ? Layer.succeed(HookTransport, options.hookTransport(hookTransport))
        : Layer.fresh(HookTransport.layer).pipe(
            Layer.provide(
              Layer.mergeAll(
                Layer.succeed(
                  Presence,
                  options.presence !== undefined
                    ? options.presence(presence)
                    : presence,
                ),
                Layer.succeed(
                  Delivery,
                  options.delivery !== undefined
                    ? options.delivery(delivery)
                    : delivery,
                ),
              ),
            ),
          );

    const hooksLayer = Layer.fresh(Hooks.layer).pipe(
      Layer.provide(transportLayer),
    ) as Layer.Layer<Hooks>;

    const out: Array<string> = [];
    yield* Effect.gen(function* () {
      yield* (yield* Hooks).cmdHook(
        "codex",
        {
          hook_event_name: options.event,
          session_id: options.sessionId,
          turn_id: options.turn ?? "user-turn",
          transcript_path: options.rolloutPath,
        },
        { emit: (line) => Effect.sync(() => void out.push(line)) },
      );
    }).pipe(Effect.provide(hooksLayer));
    return out;
  });
