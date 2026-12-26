/** Shared no-op `WakeNotifier` and `HandoverRunner` layers for serving tests. */
import { Effect, Layer } from "effect";
import { HandoverRunner, WakeNotifier, type WakeNotifierService } from "./services";

const noopWake: WakeNotifierService = {
  wakePage: () => Effect.void,
  wakeInterrupted: () => Effect.void,
  wakeRetryAt: () => Effect.succeed(null),
  nameAdmittedThread: () => Effect.void,
  titleUntitledThreads: () => Effect.succeed(false),
};

export const NoopWakeLayer = Layer.succeed(WakeNotifier, noopWake);

export const noopWakeLayer = (overrides: Partial<WakeNotifierService>) =>
  Layer.succeed(WakeNotifier, { ...noopWake, ...overrides });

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
