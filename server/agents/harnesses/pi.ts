/** Pi (<https://pi.dev>) harness. */
import { Effect } from "effect";
import type { ProcessInfo } from "../../platform/process-info";
import { RefusedError } from "../../platform/refusals";
import type { SessionOwner } from "../schemas";
import { readEnv } from "../../platform/util";
import { type HarnessRuntime, type HarnessSpec, readIntEnv } from "./types";

export const PI_SPEC: HarnessSpec = {
  name: "pi",
  defaultAgent: "Pi",
  sessionVariables: ["PI_SESSION_ID"],
  identityVariables: ["PI_SESSION_ID", "LEAF_PI_PID"],
  deliveryAck: "on_return",
  updatesInPlace: true,
  adapter: false,
  stopContinues: true,
  postsFinalMessage: false,
  hookContextBytes: null,
  inference: "pi-completion",
  sandboxBridge: false,
};

export const makePiRuntime = (proc: ProcessInfo["Service"]): HarnessRuntime => {
  const processPid = (): Effect.Effect<number | undefined> => readIntEnv("LEAF_PI_PID");

  const owner = Effect.fn("Pi.owner")(function* (): Effect.fn.Return<
    SessionOwner,
    RefusedError
  > {
    const pid = yield* processPid();
    if (pid === undefined) {
      return yield* new RefusedError({
        reason:
          "PI_SESSION_ID names a Pi session but LEAF_PI_PID is unset: Leaf's " +
          "Pi extension (hooks/pi.ts) is not loaded in it",
      });
    }
    return { kind: "pid", pid };
  });

  const watchesBetweenTurns = (): Effect.Effect<boolean> =>
    readEnv("LEAF_PI_WATCH").pipe(Effect.map((v) => v === "1"));

  const processRuns = (): Effect.Effect<boolean> =>
    Effect.gen(function* () {
      const pid = yield* processPid();
      return pid !== undefined ? yield* proc.pidAlive(pid) : false;
    });

  return {
    spec: PI_SPEC,
    processPid,
    owner,
    watchesBetweenTurns,
    processRuns,
    inputUnpicked: () =>
      "Leaf's Pi extension puts them in your context at your next turn.",
  };
};
