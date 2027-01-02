/**
 * Where the state home keeps what a harness's thin client reads of its session
 * (`hooks/scripts/session-client.ts`): the pages the session holds, and the process that
 * runs Leaf for it. `StateHome` builds the same paths from here.
 *
 * Kept free of `bun:*` and `effect` imports, as `env.ts` is, so that the client stays
 * small.
 */
import { createHash } from "node:crypto";

export const sha256Hex = (input: string | Uint8Array): string =>
  createHash("sha256").update(input).digest("hex");

/** `$XDG_STATE_HOME/leaf`, by default `~/.local/state/leaf`. */
export const stateRoot = (xdgStateHome: string | undefined, home: string): string =>
  `${xdgStateHome || `${home}/.local/state`}/leaf`;

/** Prefix shared by every state-home file belonging to `sessionId`. */
export const sessionKey = (sessionId: string): string =>
  sha256Hex(sessionId).slice(0, 32);

/** How the path of each file kept for the session begins. */
export const sessionFilesIn = (root: string, sessionId: string): string =>
  `${root}/sessions/${sessionKey(sessionId)}`;

/** The session's links to the pages it holds. */
export const sessionClaimsIn = (root: string, sessionId: string): string =>
  `${root}/claims/${sessionKey(sessionId)}`;

/** The lease of the process that the copy of Leaf at `copy` runs for the session. */
export const sessionProcessIn = (
  root: string,
  sessionId: string,
  copy: string,
): string =>
  `${sessionFilesIn(root, sessionId)}.process.${sha256Hex(copy).slice(0, 12)}`;
