/**
 * Leaf process entrypoint built on Effect 4.2.1 `Runtime.makeRunMain`.
 *
 * Unlike `BunRuntime.runMain` (which installs handlers only for `SIGINT` and
 * `SIGTERM`), Leaf also unwinds leases and scoped resources on `SIGHUP`,
 * ignores duplicate stop signals while finalizers run, exits explicitly once
 * teardown finishes (so a detached child holding an inherited pipe descriptor
 * cannot keep a timed-out starter alive on Bun 1.4.5), and exits with
 * `128 + signum` via `Runtime.InterruptExitCode` (or a command-requested exit
 * code registered through `SignalExit`, such as `0` for `leaf page events`),
 * preserving that signal exit code even if a finalizer fails during cleanup.
 */
import { Context, Effect, Layer, Runtime } from "effect";
import type { ChildProcess } from "effect/process";
import * as os from "node:os";

const TERMINATION_SIGNALS = ["SIGINT", "SIGTERM", "SIGHUP"] as const;
export type TerminationSignal = (typeof TERMINATION_SIGNALS)[number];

/** POSIX numeric signal value for an Effect `ChildProcess.Signal` name. */
export const signalNumber = (signal: ChildProcess.Signal): number =>
  os.constants.signals[signal as keyof typeof os.constants.signals] ?? 15;

export const signalExitCode = (signal: TerminationSignal): number =>
  128 + signalNumber(signal);

export class SignalExit extends Context.Service<
  SignalExit,
  {
    readonly setExitCode: (
      signals: ReadonlyArray<TerminationSignal>,
      code: number,
    ) => Effect.Effect<void>;
    readonly receivedSignal: Effect.Effect<TerminationSignal | undefined>;
  }
>()("leaf/server/platform/SignalExit") {}

export const runMain = <E, A>(
  effect: Effect.Effect<A, E, SignalExit>,
  options?: { readonly disableErrorReporting?: boolean | undefined },
): void => {
  const overrides = new Map<TerminationSignal, number>();
  let receivedSignal: TerminationSignal | undefined = undefined;

  const signalExitLayer = Layer.succeed(
    SignalExit,
    SignalExit.of({
      setExitCode: (signals, code) =>
        Effect.sync(() => {
          for (const signal of signals) {
            overrides.set(signal, code);
          }
        }),
      receivedSignal: Effect.sync(() => receivedSignal),
    }),
  );

  const runner = Runtime.makeRunMain(({ fiber, teardown }) => {
    const listeners = new Map<TerminationSignal, () => void>();

    const removeListeners = () => {
      for (const [signal, listener] of listeners) {
        process.removeListener(signal, listener);
      }
      listeners.clear();
    };

    fiber.addObserver((exit) => {
      removeListeners();
      teardown(exit, (code) => {
        if (receivedSignal !== undefined) {
          process.exit(overrides.get(receivedSignal) ?? signalExitCode(receivedSignal));
        }
        process.exit(code || undefined);
      });
    });

    for (const signal of TERMINATION_SIGNALS) {
      const onSignal = () => {
        if (receivedSignal !== undefined) return;
        receivedSignal = signal;
        const exitCode = overrides.get(signal) ?? signalExitCode(signal);
        fiber.interruptUnsafe(
          fiber.id,
          Context.make(Runtime.InterruptExitCode, exitCode),
        );
      };
      listeners.set(signal, onSignal);
      process.on(signal, onSignal);
    }
  });

  runner(effect.pipe(Effect.provide(signalExitLayer)), options);
};
