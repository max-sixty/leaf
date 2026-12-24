/**
 * Leaf process entrypoint built on Effect 4.2.1 `Runtime.makeRunMain`.
 *
 * Unlike `BunRuntime.runMain` (which installs handlers only for `SIGINT` and
 * `SIGTERM`), Leaf also unwinds leases, watches, and scoped resources on
 * `SIGHUP` (`leases.py:release_on_termination`), ignores duplicate stop signals
 * while `Scope` finalizers are running, and exits with `128 + signum`.
 */
import { Context, Runtime } from "effect";
import * as os from "node:os";

export const TERMINATION_SIGNALS = ["SIGINT", "SIGTERM", "SIGHUP"] as const;
export type TerminationSignal = (typeof TERMINATION_SIGNALS)[number];

export const signalExitCode = (signal: TerminationSignal): number =>
  128 + os.constants.signals[signal];

export const runMain = Runtime.makeRunMain(({ fiber, teardown }) => {
  let receivedSignal: TerminationSignal | undefined = undefined;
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
        process.exit(signalExitCode(receivedSignal));
      }
      if (code !== 0) {
        process.exit(code);
      }
    });
  });

  for (const signal of TERMINATION_SIGNALS) {
    const onSignal = () => {
      // First stop signal wins; ignore duplicates (e.g. group SIGTERM +
      // parent-forwarded SIGTERM) so Scope finalizers finish cleanly.
      if (receivedSignal !== undefined) return;
      receivedSignal = signal;
      const annotations = Context.make(
        Runtime.InterruptExitCode,
        signalExitCode(signal),
      );
      fiber.interruptUnsafe(fiber.id, annotations);
    };
    listeners.set(signal, onSignal);
    process.on(signal, onSignal);
  }
});
