/**
 * Names of the environment variables that carry harness session identity, sandboxing
 * and the browser Leaf draws with.
 *
 * Kept free of `bun:*` and `effect` imports so `server/` and Node Playwright tests
 * (`tests/e2e/`) can import it directly.
 */

export const BROWSER_EXECUTABLE_VAR = "LEAF_BROWSER_EXECUTABLE";

export const SANDBOX_ENV_VARS = [
  "SANDBOX_RUNTIME",
  "CODEX_SANDBOX",
  "CODEX_SANDBOX_NETWORK_DISABLED",
] as const;

/**
 * The variables in which each harness names its session, and all those that say which
 * session a process is in, which Leaf strips from one it starts for another.
 */
export const HARNESS_ENV = {
  "claude-code": {
    session: ["CLAUDE_CODE_SESSION_ID"],
    identity: [
      "CLAUDE_CODE_SESSION_ID",
      "CLAUDE_PID",
      "CLAUDE_JOB_DIR",
      "CLAUDE_CODE_HOST_SESSION_ID",
    ],
  },
  codex: {
    session: ["LEAF_SESSION_ID", "CODEX_THREAD_ID"],
    identity: ["LEAF_SESSION_ID", "CODEX_THREAD_ID"],
  },
  pi: {
    session: ["PI_SESSION_ID"],
    identity: ["PI_SESSION_ID", "LEAF_PI_PID"],
  },
  antigravity: {
    session: ["ANTIGRAVITY_CONVERSATION_ID"],
    identity: [
      "ANTIGRAVITY_CONVERSATION_ID",
      "ANTIGRAVITY_AGENT",
      "ANTIGRAVITY_LS_ADDRESS",
      "ANTIGRAVITY_CSRF_TOKEN",
      "ANTIGRAVITY_AGENTAPI_EXE",
      "ANTIGRAVITY_APP_DATA_DIR",
    ],
  },
  "t3-code": {
    session: ["T3CODE_THREAD_ID"],
    identity: [
      "T3CODE_THREAD_ID",
      "T3CODE_CLI_PATH",
      "T3CODE_DESKTOP_HOST_SCOPE",
      "T3_ACP_MCP_ENDPOINT",
      "T3_ACP_MCP_AUTHORIZATION",
      "T3_ACP_MCP_NODE",
      "T3_ACP_MCP_ENTRYPOINT",
    ],
  },
} as const;

export const HARNESS_SESSION_ENV_VARS = Object.values(HARNESS_ENV).flatMap(
  ({ session }) => [...session],
);

export const HARNESS_IDENTITY_ENV_VARS = [
  ...Object.values(HARNESS_ENV).flatMap(({ identity }) => [...identity]),
  "LEAF_AGENT",
];

/** What Leaf reads of the environment a harness gives its follower or watch. */
export const HOOK_ENV_VARS = [
  ...HARNESS_IDENTITY_ENV_VARS,
  "LEAF_DELIVERS",
  "LEAF_PI_WATCH",
  // Where the user is (`service-record.ts`, `pageLinks`), which changes when they resume
  // the session from elsewhere.
  "SSH_CONNECTION",
  "TERM_PROGRAM",
];
