/** Shared Effect/Bun fixtures for `packages/{fleet,inbox}/scripts/*.ts` tests. */
import { BunServices } from "@effect/platform-bun";
import { assert, it } from "@effect/vitest";
import { DateTime, Effect, FileSystem, Path, type Scope } from "effect";
import type { ChildProcessSpawner } from "effect/process";
import { runProcess } from "../commands/cli-test-helpers";
import { writeStub } from "../platform/launcher-test-helpers";
import { shellQuote } from "../platform/util";
import { pluginRoot } from "../storage/files";

export const BUN_SCRIPT_FLAGS = [
  "--no-install",
  "--no-env-file",
  "--config=/dev/null",
  "--tsconfig-override=/dev/null",
] as const;

export const fleetScriptsDir = Path.Path.use((path) =>
  pluginRoot().pipe(
    Effect.map((root) => path.join(root, "packages", "fleet", "scripts")),
  ),
);

export interface TempDirCtx {
  readonly fs: FileSystem.FileSystem;
  readonly path: Path.Path;
  readonly dir: string;
}

type TestServices =
  | FileSystem.FileSystem
  | Path.Path
  | ChildProcessSpawner.ChildProcessSpawner
  | Scope.Scope;

/** Register a live test running a generator inside an isolated scoped temp directory. */
export const inTempDir = <A>(
  name: string,
  body: (
    ctx: TempDirCtx,
  ) => Generator<Effect.Effect<unknown, unknown, TestServices>, A, never>,
) =>
  it.live(name, () =>
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem;
      const path = yield* Path.Path;
      const dir = yield* fs.makeTempDirectoryScoped({ prefix: "leaf-fleet-" });
      yield* Effect.gen(() => body({ fs, path, dir }));
    }).pipe(Effect.scoped, Effect.provide(BunServices.layer)),
  );

/** Write a standalone Bun `.mjs` script wrapped in a POSIX `#!/bin/sh` executable. */
export const writeBunExe = Effect.fnUntraced(function* (
  dir: string,
  name: string,
  jsSource: string,
) {
  const fs = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const scriptPath = path.join(dir, `.${name}.fake.mjs`);
  yield* fs.writeFileString(scriptPath, jsSource);
  const bunCmd = [
    shellQuote(process.execPath),
    ...BUN_SCRIPT_FLAGS.map(shellQuote),
    shellQuote(scriptPath),
  ].join(" ");
  return yield* writeStub(path.join(dir, name), `exec ${bunCmd} "$@"`);
});

/** Write a fake executable in `binDir` logging `{ argv, cwd, env }` to `<name>.jsonl`. */
export const writeFakeExe = Effect.fnUntraced(function* (
  binDir: string,
  name: string,
  jsBody: string,
) {
  const path = yield* Path.Path;
  const logPath = path.join(binDir, `${name}.jsonl`);
  return yield* writeBunExe(
    binDir,
    name,
    `import { appendFileSync, readFileSync, writeFileSync, mkdirSync, existsSync } from "node:fs";
import { dirname, join } from "node:path";
const argv = process.argv.slice(2);
appendFileSync(${JSON.stringify(logPath)}, JSON.stringify({ argv, cwd: process.cwd(), env: { ...process.env } }) + "\\n");
${jsBody}
`,
  );
});

/** Write a fake `codex` binary answering JSON-RPC on `app-server` and logging to `codex.rpc`. */
export const writeFakeCodexAppServer = Effect.fnUntraced(function* (
  binDir: string,
  answerExprJs: string,
) {
  const path = yield* Path.Path;
  const rpcPath = path.join(binDir, "codex.rpc");
  return yield* writeFakeExe(
    binDir,
    "codex",
    `if (argv[0] === "app-server") {
  const decoder = new TextDecoder();
  let buf = "";
  for await (const chunk of Bun.stdin.stream()) {
    buf += decoder.decode(chunk, { stream: true });
    let nl;
    while ((nl = buf.indexOf("\\n")) !== -1) {
      const line = buf.slice(0, nl);
      buf = buf.slice(nl + 1);
      if (!line.trim()) continue;
      appendFileSync(${JSON.stringify(rpcPath)}, line + "\\n");
      const message = JSON.parse(line);
      if (!("id" in message)) continue;
      const answer = (${answerExprJs});
      process.stdout.write(JSON.stringify({ id: message.id, ...answer }) + "\\n");
    }
  }
}`,
  );
});

export interface FakeExeRun {
  readonly argv: ReadonlyArray<string>;
  readonly cwd: string;
  readonly env: Readonly<Record<string, string>>;
}

export const readJsonl = <T>(
  filePath: string,
): Effect.Effect<ReadonlyArray<T>, unknown, FileSystem.FileSystem> =>
  Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem;
    if (!(yield* fs.exists(filePath))) return [];
    return (yield* fs.readFileString(filePath))
      .split("\n")
      .filter((line) => line.length > 0)
      .map((line) => JSON.parse(line) as T);
  });

export const readExeRuns = (binDir: string, name: string) =>
  Path.Path.use((path) => readJsonl<FakeExeRun>(path.join(binDir, `${name}.jsonl`)));

export const readExeArgvs = (binDir: string, name: string) =>
  readExeRuns(binDir, name).pipe(Effect.map((runs) => runs.map((r) => r.argv)));

export const withCodexArgs = (
  scriptsDir: string,
  script: string,
  codexPath: string,
  body = "main(process.argv.slice(1))",
): ReadonlyArray<string> => {
  const codexDir = codexPath.slice(0, codexPath.lastIndexOf("/"));
  const code = `import { CODEX } from ${JSON.stringify(`${scriptsDir}/lib/harnesses.ts`)};
import { linesOf, runCommand } from ${JSON.stringify(`${scriptsDir}/lib/command.ts`)};
import * as script from ${JSON.stringify(`${scriptsDir}/${script}`)};
const input = linesOf(Bun.stdin.stream());
CODEX.app = ${JSON.stringify(`${codexDir}/ChatGPT.app`)};
CODEX.binary = ${JSON.stringify(codexPath)};
await runCommand(() => script.${body});`;
  return [...BUN_SCRIPT_FLAGS, "-e", code, "--"];
};

export const runJsonScript = Effect.fnUntraced(function* (
  script: string,
  args: ReadonlyArray<string>,
  options: {
    readonly codex?: string | undefined;
    readonly env: Readonly<Record<string, string | undefined>>;
    readonly stdin?: string | undefined;
  },
) {
  const path = yield* Path.Path;
  const scriptsDir = yield* fleetScriptsDir;
  const cmdArgs =
    options.codex !== undefined
      ? [...withCodexArgs(scriptsDir, script, options.codex), ...args]
      : [...BUN_SCRIPT_FLAGS, path.join(scriptsDir, script), ...args];
  const result = yield* runProcess(process.execPath, cmdArgs, {
    env: options.env,
    ...(options.stdin !== undefined ? { stdin: options.stdin } : {}),
  });
  assert.strictEqual(result.stderr, "", result.stderr);
  return [
    result.exitCode,
    JSON.parse(result.stdout) as Record<string, unknown>,
  ] as const;
});

export const startHttpStub = (
  fetchHandler: (req: Request) => Response | Promise<Response>,
): Effect.Effect<{ readonly port: number }, never, Scope.Scope> =>
  Effect.acquireRelease(
    Effect.sync(() =>
      Bun.serve({ hostname: "127.0.0.1", port: 0, fetch: fetchHandler }),
    ),
    (server) =>
      Effect.sync(() => {
        void server.stop(true);
      }),
  ).pipe(Effect.map((server) => ({ port: server.port! })));

/** One row of a fixture listing of Fleet's other live pages (`dev/ts/lib/states/fleet.ts:fleetRow`). */
export const makeFleetRow = (
  origin: string,
  key: string,
  title: string,
  agent: string,
  questions: number,
  unread: number,
  anHourAgoIso: string,
  overrides: {
    readonly session?: string;
    readonly name?: string | null;
    readonly presence?: string;
    readonly state?: string;
    readonly step?: { readonly kind: string; readonly since: string };
    readonly turn?: string | null;
  } = {},
): Record<string, unknown> => {
  const { session, name = null, turn = null, ...activityOverrides } = overrides;
  const resolvedSession = session ?? `session-${key}`;
  return {
    page_key: key,
    url: `${origin}/fleet-listing/${key}`,
    title,
    claim_session: resolvedSession,
    session_name: name,
    session_cwd: `/Users/max/workspace/aviary.${session ?? key}`,
    turn,
    agent,
    activity: {
      presence: "here",
      state: "idle",
      reason: null,
      intervention: null,
      detail: "",
      step: null,
      counts: { running: 0, waiting: 0, stalled: 0, undelivered: 0 },
      ts: anHourAgoIso,
      next_transition_at: null,
      ...activityOverrides,
    },
    questions: Array.from({ length: questions }, (_, n) => ({
      id: `w:${n}`,
      kind: "widget",
      title: null,
      target: null,
      thread: null,
    })),
    threads: { open: unread, unread },
    unread_threads: Array.from({ length: unread }, (_, n) => ({
      id: `t${n}`,
      title: null,
      last_unread: `m${n}`,
    })),
  };
};

export const anHourAgoIso = DateTime.now.pipe(
  Effect.map((now) => DateTime.formatIso(DateTime.subtract(now, { hours: 1 }))),
);

/** Fake Fleet page served on `127.0.0.1:0` with a Bun-backed `leaf` CLI stub. */
export const makeFleetPage = Effect.fnUntraced(function* (directory: string) {
  const fs = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const scriptsDir = yield* fleetScriptsDir;
  const parent = path.dirname(directory);
  const beside = path.join(parent, "fake");
  const stateHome = path.join(parent, "state");
  yield* fs.makeDirectory(beside, { recursive: true });
  yield* fs.makeDirectory(stateHome, { recursive: true });

  const sourcesPath = path.join(beside, "sources.json");
  const pagesPath = path.join(beside, "pages.json");
  const callsPath = path.join(beside, "calls.jsonl");
  const givenPath = path.join(beside, "given.jsonl");
  const eventsPath = path.join(beside, "events.jsonl");
  const togetherPath = path.join(beside, "together");
  yield* fs.writeFileString(sourcesPath, "{}");

  const leafExe = yield* writeBunExe(
    beside,
    "leaf",
    `import { appendFileSync, existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
const args = process.argv.slice(2);
appendFileSync(${JSON.stringify(callsPath)}, JSON.stringify(args) + "\\n");
const calls = () =>
  readFileSync(${JSON.stringify(callsPath)}, "utf8")
    .split("\\n").filter(Boolean).map((l) => JSON.parse(l));
const { CLAUDE_CODE_SESSION_ID: session, CLAUDE_JOB_DIR: job } = process.env;
if (session)
  appendFileSync(${JSON.stringify(givenPath)}, JSON.stringify({ session, job, cwd: process.cwd(), args }) + "\\n");
if (args[0] === "page" && args[1] === "init") {
  mkdirSync(args.at(-1), { recursive: true });
} else if (args[0] === "task" && args[1] === "create") {
  console.log(JSON.stringify({ id: "task1" }));
} else if (args[0] === "page" && args[1] === "list") {
  process.stdout.write(readFileSync(${JSON.stringify(pagesPath)}, "utf8"));
} else if (args[0] === "page" && args[1] === "state") {
  const { pages } = JSON.parse(readFileSync(${JSON.stringify(pagesPath)}, "utf8"));
  const { url, harness = null, session_alive = false } = pages[0];
  const made = calls().some(([group, verb]) => group === "task" && verb === "create");
  const said = { id: "c1", subject: { kind: "thread", id: "c1" } };
  const task = { id: "task1", subject: { kind: "page" } };
  const work_lists = { tasks: made ? [said, task] : [] };
  console.log(JSON.stringify({ server: { url }, harness, session_alive, work_lists }));
} else if (args[0] === "page" && args[1] === "events") {
  process.stdout.write(readFileSync(${JSON.stringify(eventsPath)}, "utf8"));
} else if (args[0] === "session" && args[1] === "list") {
  console.log(JSON.stringify({ sessions: [] }));
} else if (args[0] === "thread" && args[1] === "create") {
  const created = () =>
    calls().filter((c) => c[0] === "thread" && c[1] === "create");
  const id = \`t\${created().length}\`;
  const deadline = performance.now() + 1000;
  while (existsSync(${JSON.stringify(togetherPath)}) && created().length < 2) {
    if (performance.now() > deadline) break;
    await Bun.sleep(20);
  }
  console.log(JSON.stringify({ id }));
} else if (args[0] === "data" && args[1] === "set") {
  const sources = JSON.parse(readFileSync(${JSON.stringify(sourcesPath)}, "utf8"));
  sources[args[3]] = { value: JSON.parse(await Bun.stdin.text()) };
  writeFileSync(${JSON.stringify(sourcesPath)}, JSON.stringify(sources));
}
`,
  );

  let listings: ReadonlyArray<ReadonlyArray<unknown>> = [];
  const server = yield* startHttpStub((req) => {
    const url = new URL(req.url);
    if (url.searchParams.get("t") !== "key")
      return new Response("forbidden", { status: 403 });
    if (url.pathname === "/api/state") {
      return Bun.file(sourcesPath)
        .text()
        .then(
          (raw) =>
            new Response(JSON.stringify({ data: { sources: JSON.parse(raw) } }), {
              headers: { "Content-Type": "application/json" },
            }),
        );
    }
    if (url.pathname === "/api/stream" && url.searchParams.get("pages") === "1") {
      const body =
        ": open\n\nevent: freshness\ndata: {}\n\n" +
        listings
          .map(
            (pages, i) =>
              `event: pages\ndata: ${JSON.stringify({ reading: String(i), pages })}\n\n`,
          )
          .join("");
      return new Response(body, { headers: { "Content-Type": "text/event-stream" } });
    }
    return new Response("not found", { status: 404 });
  });

  const serve = (port: number, ...others: ReadonlyArray<Record<string, unknown>>) => {
    const own = {
      page: directory,
      page_key: "fleet",
      url: `http://127.0.0.1:${port}/?t=key`,
      claim_session: "holder",
    };
    const pages = [
      own,
      ...others.map((other) => ({ page: "/gone", url: null, ...other })),
    ];
    return fs.writeFileString(pagesPath, JSON.stringify({ pages }));
  };
  yield* serve(server.port);

  const env = () => ({ LEAF_BIN: leafExe, XDG_STATE_HOME: stateHome });
  const command = (script: string, ...args: ReadonlyArray<string>) => [
    ...BUN_SCRIPT_FLAGS,
    path.join(scriptsDir, script),
    ...args,
  ];

  return {
    directory,
    beside,
    port: server.port,
    setListings: (next: ReadonlyArray<ReadonlyArray<unknown>>) => {
      listings = next;
    },
    readSources: fs
      .readFileString(sourcesPath)
      .pipe(Effect.map((raw) => JSON.parse(raw) as Record<string, unknown>)),
    serve,
    env,
    command,
    run: (
      script: string,
      args: ReadonlyArray<string>,
      options?: {
        readonly stdin?: string;
        readonly env?: Readonly<Record<string, string>>;
      },
    ) =>
      runProcess(process.execPath, command(script, ...args), {
        env: { ...env(), ...options?.env },
        ...(options?.stdin !== undefined ? { stdin: options.stdin } : {}),
      }),
    calls: readJsonl<ReadonlyArray<string>>(callsPath).pipe(
      Effect.provideService(FileSystem.FileSystem, fs),
    ),
    /** The calls made as the Claude Code session `id`, each with the job it named. */
    callsAs: (id: string) =>
      readJsonl<{
        readonly session: string;
        readonly job: string;
        readonly cwd: string;
        readonly args: ReadonlyArray<string>;
      }>(givenPath).pipe(
        Effect.map((given) => given.filter(({ session }) => session === id)),
        Effect.provideService(FileSystem.FileSystem, fs),
      ),
  };
});

export type FleetPage = Effect.Success<ReturnType<typeof makeFleetPage>>;
