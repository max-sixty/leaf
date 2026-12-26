/**
 * Shared Effect/Bun test fixtures for bundled `packages/fleet/scripts/*.ts`
 * and `packages/inbox/scripts/start.ts` contract tests.
 */
import { BunServices } from "@effect/platform-bun";
import { DateTime, Effect, FileSystem, Path, type Scope, Stream } from "effect";
import { ChildProcess, ChildProcessSpawner } from "effect/process";
import { collectStreamText } from "../commands/cli-test-helpers";
import { shellQuote } from "../platform/util";
import { pluginRoot } from "../storage/files";

/** Bun flags matching `leaf package run` (`server/pages/packages.ts`). */
export const BUN_SCRIPT_FLAGS = [
  "--no-install",
  "--no-env-file",
  "--config=/dev/null",
  "--tsconfig-override=/dev/null",
] as const;

export const fleetScriptsDir = Effect.gen(function* () {
  const pathService = yield* Path.Path;
  return pathService.join(yield* pluginRoot(), "packages", "fleet", "scripts");
});

export interface TempDirCtx {
  readonly fs: FileSystem.FileSystem;
  readonly path: Path.Path;
  readonly dir: string;
}

/** Run a scoped BunServices test body with an isolated temp directory. */
export const withTempDir = <A, E>(
  prefix: string,
  body: (
    ctx: TempDirCtx,
  ) => Effect.Effect<
    A,
    E,
    | FileSystem.FileSystem
    | Path.Path
    | ChildProcessSpawner.ChildProcessSpawner
    | Scope.Scope
  >,
) =>
  Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem;
    const path = yield* Path.Path;
    const dir = yield* fs.makeTempDirectoryScoped({ prefix });
    return yield* body({ fs, path, dir });
  }).pipe(Effect.scoped, Effect.provide(BunServices.layer));

export interface ProcessResult {
  readonly exitCode: number;
  readonly stdout: string;
  readonly stderr: string;
}

export const runProcess = Effect.fnUntraced(function* (
  cmd: string,
  args: ReadonlyArray<string>,
  options?: {
    readonly cwd?: string;
    readonly env?: Readonly<Record<string, string | undefined>>;
    readonly extendEnv?: boolean;
    readonly stdin?: string;
  },
): Effect.fn.Return<
  ProcessResult,
  unknown,
  ChildProcessSpawner.ChildProcessSpawner | Scope.Scope
> {
  const spawner = yield* ChildProcessSpawner.ChildProcessSpawner;
  const handle = yield* spawner.spawn(
    ChildProcess.make(cmd, args, {
      ...(options?.cwd !== undefined ? { cwd: options.cwd } : {}),
      ...(options?.env !== undefined
        ? { env: options.env, extendEnv: options.extendEnv ?? true }
        : {}),
      stdin:
        options?.stdin === undefined
          ? "ignore"
          : Stream.make(new TextEncoder().encode(options.stdin)),
      stdout: "pipe",
      stderr: "pipe",
    }),
  );
  const [stdout, stderr, status] = yield* Effect.all(
    [
      collectStreamText(handle.stdout),
      collectStreamText(handle.stderr),
      handle.exitStatus,
    ],
    { concurrency: "unbounded" },
  );
  const exitCode = status._tag === "Exited" ? Number(status.code) : -1;
  return { exitCode, stdout, stderr };
}, Effect.scoped);

export const writeShellExe = Effect.fnUntraced(function* (
  targetPath: string,
  body: string,
) {
  const fs = yield* FileSystem.FileSystem;
  yield* fs.writeFileString(targetPath, `#!/bin/sh\n${body}`);
  yield* fs.chmod(targetPath, 0o755);
  return targetPath;
});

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
  return yield* writeShellExe(path.join(dir, name), `exec ${bunCmd} "$@"\n`);
});

/**
 * Write an executable command in `binDir` backed by Bun that appends
 * `{ argv, cwd, env }` to `<binDir>/<name>.jsonl` and runs `jsBody`.
 */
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

/** Write a fake `codex` binary answering JSON-RPC lines when invoked as `app-server`. */
export const writeFakeCodexAppServer = Effect.fnUntraced(function* (
  binDir: string,
  answerExprJs: string,
  options?: { readonly rpcPath?: string; readonly requireAppServerArg?: boolean },
) {
  const logLine =
    options?.rpcPath !== undefined
      ? `appendFileSync(${JSON.stringify(options.rpcPath)}, line + "\\n");`
      : "";
  const guardOpen = options?.requireAppServerArg
    ? `if (argv[0] === "app-server") {`
    : "";
  const guardClose = options?.requireAppServerArg ? `}` : "";
  return yield* writeFakeExe(
    binDir,
    "codex",
    `${guardOpen}
const decoder = new TextDecoder();
let buf = "";
for await (const chunk of Bun.stdin.stream()) {
  buf += decoder.decode(chunk, { stream: true });
  let nl;
  while ((nl = buf.indexOf("\\n")) !== -1) {
    const line = buf.slice(0, nl);
    buf = buf.slice(nl + 1);
    if (!line.trim()) continue;
    ${logLine}
    const message = JSON.parse(line);
    if (!("id" in message)) continue;
    const answer = (${answerExprJs});
    process.stdout.write(JSON.stringify({ id: message.id, ...answer }) + "\\n");
  }
}
${guardClose}`,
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
    const raw = yield* fs.readFileString(filePath);
    return raw
      .split("\n")
      .filter((line) => line.length > 0)
      .map((line) => JSON.parse(line) as T);
  });

export const readExeRuns = (binDir: string, name: string) =>
  Path.Path.use((path) => readJsonl<FakeExeRun>(path.join(binDir, `${name}.jsonl`)));

/**
 * Arguments to `process.execPath` that run `script`'s `main` (or `body`) with
 * `CODEX.app` / `CODEX.binary` pointed at `codexPath`.
 */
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

export interface FleetRowOverrides {
  readonly session?: string;
  readonly name?: string | null;
  readonly presence?: string;
  readonly state?: string;
}

/** One row of a fixture listing of Fleet's other live pages (`dev/leaf_dev/states.py:fleet_row`). */
export const makeFleetRow = (
  origin: string,
  key: string,
  title: string,
  agent: string,
  questions: number,
  unread: number,
  anHourAgoIso: string,
  overrides: FleetRowOverrides = {},
): Record<string, unknown> => {
  const { session, name = null, ...activityOverrides } = overrides;
  const resolvedSession = session ?? `session-${key}`;
  return {
    page_key: key,
    url: `${origin}/fleet-listing/${key}`,
    title,
    claim_session: resolvedSession,
    session_name: name,
    session_cwd: `/Users/max/workspace/aviary.${session ?? key}`,
    agent,
    activity: {
      presence: "here",
      state: "idle",
      reason: null,
      intervention: null,
      detail: "",
      observed: "",
      observed_kind: null,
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

export interface FleetPageFixture {
  readonly directory: string;
  readonly beside: string;
  readonly port: number;
  readonly setListings: (listings: ReadonlyArray<ReadonlyArray<unknown>>) => void;
  readonly readSources: Effect.Effect<Record<string, unknown>, unknown>;
  readonly serve: (
    port: number,
    ...others: ReadonlyArray<Record<string, unknown>>
  ) => Effect.Effect<void, unknown>;
  readonly env: () => Readonly<Record<string, string>>;
  readonly command: (
    script: string,
    ...args: ReadonlyArray<string>
  ) => ReadonlyArray<string>;
  readonly run: (
    script: string,
    args: ReadonlyArray<string>,
    options?: { readonly stdin?: string },
  ) => Effect.Effect<ProcessResult, unknown, ChildProcessSpawner.ChildProcessSpawner>;
  readonly calls: Effect.Effect<ReadonlyArray<ReadonlyArray<string>>, unknown>;
}

/**
 * A fake Fleet page served on `127.0.0.1:0` with a fake Bun-backed `leaf` CLI
 * answering `page list`, `page events`, `thread create`, and `data set`.
 */
export const makeFleetPage = Effect.fnUntraced(function* (
  directory: string,
): Effect.fn.Return<
  FleetPageFixture,
  unknown,
  FileSystem.FileSystem | Path.Path | Scope.Scope
> {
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
  const eventsPath = path.join(beside, "events.jsonl");
  const togetherPath = path.join(beside, "together");
  yield* fs.writeFileString(sourcesPath, "{}");

  const leafExe = yield* writeBunExe(
    beside,
    "leaf",
    `import { appendFileSync, existsSync, readFileSync, writeFileSync } from "node:fs";
const args = process.argv.slice(2);
appendFileSync(${JSON.stringify(callsPath)}, JSON.stringify(args) + "\\n");
if (args[0] === "page" && args[1] === "list") {
  process.stdout.write(readFileSync(${JSON.stringify(pagesPath)}, "utf8"));
} else if (args[0] === "page" && args[1] === "events") {
  process.stdout.write(readFileSync(${JSON.stringify(eventsPath)}, "utf8"));
} else if (args[0] === "thread" && args[1] === "create") {
  const created = () =>
    readFileSync(${JSON.stringify(callsPath)}, "utf8")
      .split("\\n").filter(Boolean).map((l) => JSON.parse(l))
      .filter((c) => c[0] === "thread" && c[1] === "create");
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
    if (url.pathname === "/api/news" && url.searchParams.get("pages") === "1") {
      const body =
        ": open\n\nevent: news\ndata: {}\n\n" +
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
    setListings: (next) => {
      listings = next;
    },
    readSources: fs
      .readFileString(sourcesPath)
      .pipe(Effect.map((raw) => JSON.parse(raw) as Record<string, unknown>)),
    serve,
    env,
    command,
    run: (script, args, options) =>
      runProcess(process.execPath, command(script, ...args), {
        env: env(),
        ...(options?.stdin !== undefined ? { stdin: options.stdin } : {}),
      }),
    calls: readJsonl<ReadonlyArray<string>>(callsPath).pipe(
      Effect.provideService(FileSystem.FileSystem, fs),
    ),
  };
});
