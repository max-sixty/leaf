/**
 * Embedded App Server harness (`src/leaf/base/harnesses/base.py:EmbeddedHarness`).
 *
 * Used by hosts such as `leaf.page` containers that manage a Codex App Server
 * thread directly rather than deriving session identity from env vars.
 */
import { Effect } from "effect";
import { RefusedError } from "../../platform/refusals";
import type { PageClaim, SessionLifecycle, SessionOwner } from "../schemas";
import type { HarnessInstance, HarnessRuntime, HarnessSpec } from "./types";

export const EMBEDDED_SPEC: HarnessSpec = {
  name: "embedded",
  sessionVariables: [],
  identityVariables: [],
  deliveryAck: "none",
  updatesInPlace: true,
  adapter: false,
  stopContinues: true,
  hookContextBytes: null,
  inference: null,
  sandboxBridge: false,
};

const embeddedFromClaim = (
  claim: PageClaim,
  session: SessionLifecycle | null,
): HarnessInstance => ({
  name: "embedded",
  session: claim.id,
  agent: claim.agent,
  ...(session !== null &&
  session.generation === claim.generation &&
  session.owner.kind === "app-server"
    ? { appServerPid: session.owner.pid }
    : {}),
});

const embeddedOwner = (
  harness: HarnessInstance,
): Effect.Effect<SessionOwner, RefusedError> =>
  harness.appServerPid !== undefined
    ? Effect.succeed({ kind: "app-server", pid: harness.appServerPid })
    : Effect.fail(
        new RefusedError({
          reason: "embedded harness requires an explicit appServerPid to claim a page",
        }),
      );

export const EMBEDDED_RUNTIME: HarnessRuntime = {
  spec: EMBEDDED_SPEC,
  fromClaim: embeddedFromClaim,
  owner: embeddedOwner,
  watcherLive: () => Effect.succeed(true),
  inputUnpicked: () =>
    "The harness holding this page starts its own turn for new input.",
};
