/** Pi's terminal extension and Pi Roam's session worker each own their pages by PID. */
import { Effect } from "effect";
import type { ProcessInfo } from "../../platform/process-info";
import { RefusedError } from "../../platform/refusals";
import type { SessionOwner } from "../schemas";
import { readEnv } from "../../platform/util";
import {
  type HarnessRuntime,
  type HarnessSpec,
  processRunsByPid,
  readIntEnv,
} from "./types";

export const PI_SPEC: HarnessSpec = {
  name: "pi",
  defaultAgent: "Pi",
  sessionVariables: ["PI_SESSION_ID"],
  identityVariables: ["PI_SESSION_ID", "LEAF_PI_PID"],
  deliveryAck: "on_return",
  updatesInPlace: true,
  adapter: false,
  stopContinues: true,
  hookContextBytes: null,
  inference: "pi-completion",
  sandboxBridge: false,
};

// A Roam hook returns before the session even accepts the input. Send only
// a pointer, so the agent's delivery read is what confirms the updates.
export const ROAM_SPEC: HarnessSpec = {
  ...PI_SPEC,
  name: "pi-roam",
  sessionVariables: ["LEAF_ROAM_SESSION_ID"],
  identityVariables: ["LEAF_ROAM_SESSION_ID", "LEAF_ROAM_PID"],
  hookContextBytes: 0,
  inference: null,
};

export const makePiRuntime = (
  proc: ProcessInfo["Service"],
  spec: HarnessSpec,
): HarnessRuntime => {
  const roam = spec.name === "pi-roam";
  const processPid = () => readIntEnv(roam ? "LEAF_ROAM_PID" : "LEAF_PI_PID");

  const owner = Effect.fn("Pi.owner")(function* (): Effect.fn.Return<
    SessionOwner,
    RefusedError
  > {
    const pid = yield* processPid();
    if (pid === undefined) {
      return yield* new RefusedError({
        reason: roam
          ? "LEAF_ROAM_SESSION_ID names a Pi Roam session but LEAF_ROAM_PID is unset"
          : "PI_SESSION_ID names a Pi session but LEAF_PI_PID is unset: Leaf's " +
            "Pi extension (hooks/pi.ts) is not loaded in it",
      });
    }
    return { kind: "pid", pid };
  });

  const watchesBetweenTurns = (): Effect.Effect<boolean> =>
    roam
      ? Effect.succeed(true)
      : readEnv("LEAF_PI_WATCH").pipe(Effect.map((v) => v === "1"));

  return {
    spec,
    processPid,
    owner,
    watchesBetweenTurns,
    processRuns: processRunsByPid(processPid, proc),
    inputUnpicked: () =>
      roam
        ? "Leaf's Pi Roam plugin sends this session a delivery to read."
        : "Leaf's Pi extension puts them in your context at your next turn.",
  };
};
