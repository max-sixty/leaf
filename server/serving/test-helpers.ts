/**
 * Shared stub layers for server tests that exercise `PageServer` or `Thread`
 * without spawning wakes or Playwright handover passes.
 */
import { Effect, Layer } from "effect";
import { HandoverRunner, WakeNotifier } from "./services";

export const NoopWakeLayer = Layer.succeed(WakeNotifier, {
  wakePage: () => Effect.void,
  wakeInterrupted: () => Effect.void,
  wakeRetryAt: () => Effect.succeed(null),
  nameAdmittedThread: () => Effect.void,
  titleUntitledThreads: () => Effect.succeed(false),
});

export const UnreadHandoverLayer = Layer.succeed(HandoverRunner, {
  runRenderPass: () =>
    Effect.succeed({
      outcome: "unread",
      dataVersion: null,
      findings: [],
      visuals: {},
      findingCodes: [],
    }),
});
