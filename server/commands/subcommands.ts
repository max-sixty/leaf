/**
 * Lazy top-level CLI subcommand loaders shared by `server/main.ts` and CLI
 * contract tests so hooks and lightweight commands load only their own graph.
 */
export const subcommandLoaders = {
  server: () => import("./server").then((m) => m.serverCommand),
  page: () => import("./page-events").then((m) => m.pageCommand),
  package: () => import("./package").then((m) => m.packageCommand),
  data: () => import("./data").then((m) => m.dataCommand),
  file: () => import("./file").then((m) => m.fileCommand),
  connection: () => import("./page-export").then((m) => m.connectionCommand),
  session: () => import("./session").then((m) => m.sessionCommand),
  delivery: () => import("./delivery").then((m) => m.deliveryCommand),
  thread: () => import("./thread").then((m) => m.threadCommand),
  task: () => import("./task").then((m) => m.taskCommand),
  wait: () => import("./wait").then((m) => m.waitCommand),
  hook: () => import("./hook").then((m) => m.hookCommand),
  "session-end": () => import("./hook").then((m) => m.sessionEndCommand),
  codex: () => import("./hook").then((m) => m.codexCommand),
  mcp: () => import("../agents/mcp").then((m) => m.mcpCommand),
};
