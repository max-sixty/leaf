/**
 * Harness session identity and sandbox environment variable names.
 *
 * Kept free of `bun:*` and `effect` imports so both `server/` and Node
 * Playwright tests (`tests/e2e/`) can import it directly.
 *
 * Parity with `src/leaf/base/harness.py:IDENTITY_VARIABLES`,
 * `src/leaf/base/harnesses/*.py:session_variables`, and
 * `src/leaf/base/machine.py:SANDBOX_REMEDIES` is checked in
 * `server/agents/harnesses.test.ts` while those Python modules remain.
 */

export const SANDBOX_ENV_VARS = [
  "SANDBOX_RUNTIME",
  "CODEX_SANDBOX",
  "CODEX_SANDBOX_NETWORK_DISABLED",
] as const;

export const HARNESS_SESSION_ENV_VARS = [
  "CLAUDE_CODE_SESSION_ID",
  "LEAF_SESSION_ID",
  "CODEX_THREAD_ID",
  "PI_SESSION_ID",
  "ANTIGRAVITY_CONVERSATION_ID",
] as const;

export const HARNESS_IDENTITY_ENV_VARS = [
  "CLAUDE_CODE_SESSION_ID",
  "CLAUDE_PID",
  "CLAUDE_JOB_DIR",
  "CLAUDE_CODE_HOST_SESSION_ID",
  "LEAF_SESSION_ID",
  "CODEX_THREAD_ID",
  "PI_SESSION_ID",
  "LEAF_PI_PID",
  "ANTIGRAVITY_CONVERSATION_ID",
  "ANTIGRAVITY_AGENT",
  "ANTIGRAVITY_LS_ADDRESS",
  "ANTIGRAVITY_CSRF_TOKEN",
  "ANTIGRAVITY_AGENTAPI_EXE",
  "ANTIGRAVITY_APP_DATA_DIR",
  "LEAF_AGENT",
] as const;
