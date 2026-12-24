/**
 * Pi (<https://pi.dev>) harness (`src/leaf/base/harnesses/pi.py`).
 */
import { Effect } from "effect";
import { RefusedError } from "../../platform/refusals";
import type { SessionOwner } from "../schemas";
import { type HarnessRuntime, type HarnessSpec, readEnv, readIntEnv } from "./types";

export const PI_SPEC: HarnessSpec = {
  name: "pi",
  defaultAgent: "Pi",
  sessionVariables: ["PI_SESSION_ID"],
  identityVariables: ["PI_SESSION_ID", "LEAF_PI_PID"],
};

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

export const PI_RUNTIME: HarnessRuntime = {
  spec: PI_SPEC,
  processPid,
  owner,
  watchesBetweenTurns,
};
