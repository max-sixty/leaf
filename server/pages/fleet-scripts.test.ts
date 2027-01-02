/** Contract tests for `packages/fleet/scripts/{launch,end,start,sessions}.ts`. */
import { assert, describe } from "@effect/vitest";
import {
  Cause,
  Deferred,
  Effect,
  Exit,
  Fiber,
  FileSystem,
  Path,
  Queue,
  type Scope,
  Stream,
} from "effect";
import { ChildProcess, ChildProcessSpawner } from "effect/process";
import { SCRUBBED_IDENTITY_OVERLAY } from "../agents/harnesses/types";
import { runProcess } from "../commands/cli-test-helpers";
import { HARNESS_IDENTITY_ENV_VARS } from "../platform/env";
import { writeStub } from "../platform/launcher-test-helpers";
import { shellQuote } from "../platform/util";
import { canonicalPath } from "../storage/files";
import {
  BUN_SCRIPT_FLAGS,
  fleetScriptsDir,
  inTempDir,
  makeFleetPage,
  readExeArgvs,
  readExeRuns,
  readJsonl,
  runJsonScript,
  startHttpStub,
  withCodexArgs,
  writeBunExe,
  writeFakeCodexAppServer,
  writeFakeExe,
} from "./fleet-test-helpers";

const PROMPT = "--fix the flaky bench test; don't `rm -rf` anything";
const REAL_GIT = Bun.which("git") ?? "/usr/bin/git";
const textEncoder = new TextEncoder();

type Step = Effect.Effect<
  void,
  unknown,
  | FileSystem.FileSystem
  | Path.Path
  | ChildProcessSpawner.ChildProcessSpawner
  | Scope.Scope
>;

const fileUri = (absolutePath: string): string =>
  new URL(`file://${encodeURI(absolutePath)}`).href;

const git = (cwd: string, ...args: ReadonlyArray<string>) =>
  runProcess(
    REAL_GIT,
    [
      "-c",
      "user.name=Test",
      "-c",
      "user.email=test@example.test",
      "-c",
      "commit.gpgsign=false",
      ...args,
    ],
    { cwd },
  ).pipe(Effect.map((r) => assert.strictEqual(r.exitCode, 0, r.stderr)));

const makeFakes = Effect.fnUntraced(function* (dir: string) {
  const fs = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const binDir = path.join(dir, "bin");
  yield* fs.makeDirectory(binDir, { recursive: true });
  yield* fs.symlink(REAL_GIT, path.join(binDir, "git"));
  yield* writeFakeExe(
    binDir,
    "claude",
    `console.log("backgrounded · 1a2b3c4d");\nconsole.log("  claude attach 1a2b3c4d    open in this terminal");`,
  );
  return binDir;
});

const makeRepository = Effect.fnUntraced(function* (dir: string) {
  const fs = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const repo = path.join(dir, "work", "repo");
  yield* fs.makeDirectory(repo, { recursive: true });
  yield* git(repo, "init", "-q");
  yield* git(repo, "commit", "-q", "--allow-empty", "-m", "start");
  return repo;
});

const runLaunch = Effect.fnUntraced(function* (
  binDir: string,
  request: unknown,
  options?: {
    readonly codex?: string;
    readonly env?: Readonly<Record<string, string | undefined>>;
  },
) {
  const path = yield* Path.Path;
  return yield* runJsonScript("launch.ts", [path.dirname(binDir)], {
    codex: options?.codex,
    stdin: typeof request === "string" ? request : JSON.stringify(request),
    env: { PATH: `${binDir}:/usr/bin:/bin`, ...(options?.env ?? {}) },
  });
});

const startAntigravityServer = (calls: Array<Record<string, unknown>>) =>
  startHttpStub(async (req) => {
    const body = (await req.json()) as Record<string, unknown>;
    calls.push({
      method: new URL(req.url).pathname.split("/").pop() ?? "",
      body,
      token: req.headers.get("x-antigravity-csrf-token"),
    });
    return new Response(JSON.stringify({ conversation: { id: "conversation-1" } }), {
      headers: { "Content-Type": "application/json" },
    });
  });

/** The Antigravity app, open with its server on `port`: the record it keeps, and a
 *  process of its name. Killing that leaves the record, as a crash does. */
const openAntigravity = Effect.fnUntraced(function* (
  home: string,
  port: number,
  token = "token",
) {
  const fs = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const spawner = yield* ChildProcessSpawner.ChildProcessSpawner;
  const daemon = path.join(home, ".gemini", "antigravity", "daemon");
  yield* fs.makeDirectory(daemon, { recursive: true });
  const program = path.join(home, "language_server");
  yield* fs.symlink("/bin/sleep", program);
  const app = yield* spawner.spawn(ChildProcess.make(program, ["600"]));
  yield* fs.writeFileString(
    path.join(daemon, "hub_1.json"),
    JSON.stringify({ pid: Number(app.pid), httpPort: port, csrfToken: token }),
  );
  return app;
});

const runEndHeld = Effect.fnUntraced(function* (
  binDir: string,
  holder: Record<string, unknown>,
  options?: {
    readonly codex?: string;
    readonly env?: Readonly<Record<string, string | undefined>>;
  },
) {
  const pageList = { pages: [{ page_key: "page-1", ...holder }] };
  const leafExe = yield* writeFakeExe(
    binDir,
    "leaf",
    `console.log(${JSON.stringify(JSON.stringify(pageList))});`,
  );
  return yield* runJsonScript("end.ts", ["page-1"], {
    codex: options?.codex,
    env: {
      ...SCRUBBED_IDENTITY_OVERLAY,
      PATH: `${binDir}:/usr/bin:/bin`,
      LEAF_BIN: leafExe,
      ...(options?.env ?? {}),
    },
  });
});

const LIVE_HOLDER = { claim_session: "fleet-agent", session_alive: true } as const;

const writeFakeStartLeaf = Effect.fnUntraced(function* (
  dir: string,
  held: Readonly<Record<string, unknown>> | null = LIVE_HOLDER,
) {
  const path = yield* Path.Path;
  const logPath = path.join(dir, "calls.jsonl");
  const exePath = yield* writeBunExe(
    dir,
    "fake-leaf",
    `import { appendFileSync, mkdirSync, readFileSync } from "node:fs";
const args = process.argv.slice(2);
appendFileSync(${JSON.stringify(logPath)}, JSON.stringify(args) + "\\n");
if (args[0] === "page" && args[1] === "init") {
  mkdirSync(args[args.length - 1], { recursive: true });
  console.log(JSON.stringify({ packages: ["ui", "fleet"] }));
} else if (args[0] === "server" && args[1] === "start") {
  console.log(JSON.stringify({ url: "http://127.0.0.1:7777/?t=abc" }));
} else if (args[0] === "page" && args[1] === "list") {
  const held = ${JSON.stringify(held)};
  if (held === null) { console.error("no state home"); process.exit(1); }
  const pages = readFileSync(${JSON.stringify(logPath)}, "utf8")
    .split("\\n").filter(Boolean).map((l) => JSON.parse(l))
    .filter((c) => c[0] === "server" && c[1] === "start").map((c) => c[2]);
  console.log(JSON.stringify({ pages: pages.map((page) => ({ page, ...held })) }));
}
`,
  );
  return { exePath, logPath };
});

const runFleetStart = Effect.fnUntraced(function* (
  binDir: string,
  fakeLeaf: string,
  args: ReadonlyArray<string>,
  options?: { readonly cwd?: string },
) {
  const path = yield* Path.Path;
  const scriptsDir = yield* fleetScriptsDir;
  return yield* runProcess(
    process.execPath,
    [...BUN_SCRIPT_FLAGS, path.join(scriptsDir, "start.ts"), ...args],
    {
      ...(options?.cwd !== undefined ? { cwd: options.cwd } : {}),
      env: { PATH: `${binDir}:/usr/bin:/bin`, LEAF_BIN: fakeLeaf },
    },
  );
});

const setupSessionsEnv = Effect.fnUntraced(function* (dir: string) {
  const fs = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const binDir = path.join(dir, "bin");
  const home = path.join(dir, "home");
  const claudeDir = path.join(dir, "claude");
  const stateHome = path.join(dir, "state");
  for (const d of [binDir, home, path.join(claudeDir, "sessions"), stateHome]) {
    yield* fs.makeDirectory(d, { recursive: true });
  }
  const baseEnv: Record<string, string | undefined> = {
    ...SCRUBBED_IDENTITY_OVERLAY,
    PATH: `${binDir}:/usr/bin:/bin`,
    HOME: home,
    CLAUDE_CONFIG_DIR: claudeDir,
    XDG_STATE_HOME: stateHome,
    LEAF_BIN: path.join(binDir, "leaf"),
  };
  const runSessions = (
    args: ReadonlyArray<string>,
    options?: {
      readonly stdin?: string;
      readonly env?: Readonly<Record<string, string | undefined>>;
    },
  ) =>
    runJsonScript("sessions.ts", args, {
      codex: path.join(binDir, "codex"),
      env: { ...baseEnv, ...(options?.env ?? {}) },
      stdin: options?.stdin,
    });
  return { binDir, home, claudeDir, stateHome, baseEnv, runSessions };
});

interface ListedSession {
  readonly sessionId: string;
  readonly name: string;
  readonly cwd: string;
  acted: string | number;
}

const makeListedFixture = Effect.fnUntraced(function* (dir: string) {
  const fs = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const env = yield* setupSessionsEnv(dir);
  const registry = path.join(env.claudeDir, "sessions");
  const agentsPath = path.join(env.binDir, "agents.json");
  const namedPath = path.join(env.binDir, "named.json");
  const storedPath = path.join(env.binDir, "stored.jsonl");
  const listingPath = path.join(env.binDir, "pages.json");

  // The page holds what `leaf data set` last stored of each source.
  const { port } = yield* startHttpStub(async () => {
    const stored = Bun.file(storedPath);
    const lines = (await stored.exists()) ? (await stored.text()).trim() : "";
    const sources = Object.fromEntries(
      lines
        .split("\n")
        .filter(Boolean)
        .map((line) => JSON.parse(line))
        .map(({ argv, value }) => [argv[3], { value }]),
    );
    return Response.json({ data: { sources } });
  });
  const fleet = path.join(dir, "fleet");
  const url = `http://127.0.0.1:${port}/?t=key`;
  const own = { page: fleet, local_url: url, claim_session: null };
  yield* writeFakeExe(
    env.binDir,
    "leaf",
    `if (argv[0] === "session") {
  process.stdout.write(readFileSync(${JSON.stringify(namedPath)}, "utf8"));
} else if (argv[0] === "page") {
  process.stdout.write(readFileSync(${JSON.stringify(listingPath)}, "utf8"));
} else {
  appendFileSync(${JSON.stringify(storedPath)}, JSON.stringify({ argv, value: JSON.parse(await Bun.stdin.text()) }) + "\\n");
}`,
  );
  yield* writeFakeExe(
    env.binDir,
    "claude",
    `process.stdout.write(readFileSync(${JSON.stringify(agentsPath)}, "utf8"));`,
  );

  const state: {
    sessions: Array<ListedSession>;
    named: Array<Record<string, unknown>>;
    /** The served pages beside Fleet's own. */
    pages: Array<Record<string, unknown>>;
  } = {
    sessions: [],
    named: [],
    pages: [],
  };
  const makeSession = (
    name: string,
    cwd: string | null,
    acted: string | number,
  ): ListedSession => ({
    sessionId: name,
    name,
    cwd: cwd ?? "",
    acted,
  });

  const write = Effect.gen(function* () {
    const agents = [];
    for (let i = 0; i < state.sessions.length; i++) {
      const pid = i + 1;
      const s = state.sessions[i]!;
      agents.push({ ...s, pid, status: s.acted });
      yield* fs.writeFileString(
        path.join(registry, `${pid}.json`),
        JSON.stringify({ statusUpdatedAt: Number(s.acted) || 1 }),
      );
    }
    yield* fs.writeFileString(agentsPath, JSON.stringify(agents));
    yield* fs.writeFileString(namedPath, JSON.stringify({ sessions: state.named }));
    const pages = [own, ...state.pages].map((page) => ({
      ...{ page_key: page.page, title: "", past_titles: [], session_cwd: null },
      ...page,
    }));
    yield* fs.writeFileString(listingPath, JSON.stringify({ pages }));
  });

  const readStored = readJsonl<{
    readonly argv: ReadonlyArray<string>;
    readonly value: Record<string, unknown>;
  }>(storedPath);

  const startWatch = (extraEnv?: Readonly<Record<string, string | undefined>>) =>
    Effect.gen(function* () {
      const spawner = yield* ChildProcessSpawner.ChildProcessSpawner;
      const scriptsDir = yield* fleetScriptsDir;
      const pause = "async () => { console.log('pass'); await input.next(); }";
      const stdinQueue = yield* Queue.unbounded<Uint8Array, Cause.Done>();
      const handle = yield* spawner.spawn(
        ChildProcess.make(
          process.execPath,
          [
            ...withCodexArgs(
              scriptsDir,
              "sessions.ts",
              path.join(env.binDir, "codex"),
              `watch(process.argv[1], ${pause})`,
            ),
            fleet,
          ],
          {
            env: { ...env.baseEnv, ...(extraEnv ?? {}) },
            extendEnv: true,
            stdin: Stream.fromQueue(stdinQueue),
            stdout: "pipe",
            stderr: "pipe",
          },
        ),
      );
      const linesQueue = yield* Queue.unbounded<string, Cause.Done>();
      const stderrFiber = yield* Effect.forkChild(
        handle.stderr.pipe(Stream.decodeText(), Stream.mkString),
      );
      const reader = yield* Effect.forkChild(
        handle.stdout.pipe(
          Stream.decodeText(),
          Stream.splitLines,
          Stream.runForEach((line) =>
            Queue.offer(linesQueue, line).pipe(Effect.asVoid),
          ),
          Effect.ensuring(Queue.end(linesQueue)),
        ),
      );
      const passed = Queue.take(linesQueue).pipe(
        Effect.map((line) => assert.strictEqual(line, "pass")),
      );
      const step = Queue.offer(stdinQueue, textEncoder.encode("\n")).pipe(
        Effect.asVoid,
      );
      const lastWords = Effect.gen(function* () {
        yield* step;
        yield* Queue.end(stdinQueue);
        const exitCode = Number(yield* handle.exitCode);
        assert.strictEqual(exitCode, 0, yield* Fiber.join(stderrFiber));
        yield* Fiber.join(reader);
        const remaining: Array<string> = [];
        for (;;) {
          const item = yield* Queue.take(linesQueue).pipe(
            Effect.orElseSucceed(() => null),
          );
          if (item === null) break;
          remaining.push(item);
        }
        return remaining.join("\n");
      });
      /** What it says as it exits with an error, given readings enough to. */
      const error = Effect.gen(function* () {
        yield* Effect.replicateEffect(step, 20);
        yield* Queue.end(stdinQueue);
        assert.strictEqual(Number(yield* handle.exitCode), 1);
        return yield* Fiber.join(stderrFiber);
      });
      return { passed, step, lastWords, error };
    });

  /** Store `value` in `source` as another program would. */
  const store = (source: string, value: unknown) =>
    fs.writeFileString(
      storedPath,
      `${JSON.stringify({ argv: ["data", "set", fleet, source], value })}\n`,
      { flag: "a" },
    );

  return { ...env, fleet, state, makeSession, write, readStored, store, startWatch };
});

const makeWorkFixture = Effect.fnUntraced(function* (dir: string) {
  const fs = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const listed = yield* makeListedFixture(dir);
  const root = path.join(dir, "work");
  yield* fs.makeDirectory(root, { recursive: true });

  const gitLogPath = path.join(listed.binDir, "git.jsonl");
  const gitLogScript = path.join(listed.binDir, ".git-log.mjs");
  yield* fs.writeFileString(
    gitLogScript,
    `import { appendFileSync } from "node:fs";\nappendFileSync(${JSON.stringify(gitLogPath)}, JSON.stringify({ argv: process.argv.slice(2), cwd: process.cwd() }) + "\\n");\n`,
  );
  const bunLogCmd = [
    shellQuote(process.execPath),
    ...BUN_SCRIPT_FLAGS.map(shellQuote),
    shellQuote(gitLogScript),
  ].join(" ");
  yield* writeStub(
    path.join(listed.binDir, "git"),
    `${bunLogCmd} "$@"\nexec ${shellQuote(REAL_GIT)} "$@"`,
  );

  const commit = (where: string, name: string, text: string) =>
    Effect.gen(function* () {
      yield* fs.writeFileString(path.join(where, name), text);
      yield* git(where, "add", name);
      yield* git(where, "commit", "-qm", `Write ${name}`);
    });

  yield* git(root, "init", "-q", "--bare", "-b", "main", "origin.git");
  yield* git(root, "clone", "-q", "origin.git", "proj");
  const proj = path.join(root, "proj");
  yield* commit(proj, "a.txt", Array.from({ length: 20 }, (_, n) => `${n}\n`).join(""));
  yield* git(proj, "push", "-q", "origin", "HEAD:main");
  yield* git(proj, "remote", "set-head", "origin", "main");

  const worktree = (branch: string) =>
    Effect.gen(function* () {
      const at = path.join(root, `proj.${branch}`);
      yield* git(proj, "worktree", "add", "-q", "-b", branch, at);
      return at;
    });

  const squash = (branch: string) =>
    Effect.gen(function* () {
      const other = path.join(root, `landing-${branch}`);
      yield* git(root, "clone", "-q", "origin.git", path.basename(other));
      yield* git(proj, "push", "-q", other, `${branch}:refs/heads/${branch}`);
      yield* git(other, "merge", "-q", "--squash", branch);
      yield* git(other, "commit", "-qm", "Land");
      yield* git(other, "push", "-q", "origin", "main");
      yield* git(proj, "fetch", "-q");
    });

  const watchSteps = (...steps: ReadonlyArray<Step>) =>
    Effect.gen(function* () {
      const passes: Array<
        readonly [
          Record<string, ReadonlyArray<Record<string, unknown>>>,
          ReadonlyArray<string>,
        ]
      > = [];
      yield* listed.write;
      const watching = yield* listed.startWatch();
      for (let i = 0; i <= steps.length; i++) {
        yield* watching.passed;
        const storedList = yield* listed.readStored;
        const value = storedList[storedList.length - 1]!.value as {
          readonly sessions: ReadonlyArray<{
            readonly session: string;
            readonly changes: ReadonlyArray<Record<string, unknown>>;
          }>;
        };
        const calls = (yield* readExeArgvs(listed.binDir, "git")).map((a) => a[5]!);
        passes.push([
          Object.fromEntries(value.sessions.map((s) => [s.session, s.changes])),
          calls,
        ]);
        yield* fs.remove(gitLogPath, { force: true });
        if (i < steps.length) {
          yield* steps[i]!;
          yield* listed.write;
          yield* watching.step;
        }
      }
      return passes;
    });

  return { root, proj, listed, commit, worktree, squash, watchSteps };
});

describe("packages/fleet/scripts/launch.ts", () => {
  inTempDir(
    "starts Claude Code in a new branch worktree as a session of its own",
    function* ({ fs, path, dir }) {
      const binDir = yield* makeFakes(dir);
      const repo = yield* makeRepository(dir);
      const inside = path.join(repo, "src");
      yield* fs.makeDirectory(inside);

      const pluginBin = path.join(
        dir,
        ".claude",
        "plugins",
        "cache",
        "market",
        "leaf",
        "1.0",
        "bin",
      );
      const identity = Object.fromEntries(
        HARNESS_IDENTITY_ENV_VARS.map((n) => [n, "caller"]),
      );
      const [code, result] = yield* runLaunch(
        binDir,
        {
          prompt: PROMPT,
          repo: inside,
          harness: "claude-code",
          branch: "fix/flake",
          model: "haiku",
        },
        {
          env: {
            ...identity,
            PATH: `${binDir}:${pluginBin}:/usr/bin:/bin`,
            ANTHROPIC_BASE_URL: "https://proxy.example.test",
          },
        },
      );

      const worktree = yield* canonicalPath(
        path.join(path.dirname(repo), "repo.fix-flake"),
      );
      assert.strictEqual(code, 0);
      assert.deepStrictEqual(result, {
        ok: true,
        harness: "claude-code",
        session_id: "1a2b3c4d",
        cwd: worktree,
      });
      assert.strictEqual(
        (yield* runProcess(REAL_GIT, [
          "-C",
          worktree,
          "branch",
          "--show-current",
        ])).stdout.trim(),
        "fix/flake",
      );

      const [run] = yield* readExeRuns(binDir, "claude");
      const [bg, model, name, option, note, ...rest] = run!.argv;
      assert.deepStrictEqual([bg, model, name], ["--bg", "--model", "haiku"]);
      assert.deepStrictEqual(
        [option, ...rest],
        ["--append-system-prompt", "--", PROMPT],
      );
      assert.match(note!, /a Leaf page of your own/);
      assert.strictEqual(yield* canonicalPath(run!.cwd), worktree);
      assert.strictEqual(run!.env["CLAUDE_BG_ISOLATION"], "none");
      for (const name of HARNESS_IDENTITY_ENV_VARS)
        assert.isUndefined(run!.env[name], `leaked ${name}`);
      assert.notInclude((run!.env["PATH"] ?? "").split(":"), pluginBin);
      assert.strictEqual(run!.env["ANTHROPIC_BASE_URL"], "https://proxy.example.test");
    },
  );

  inTempDir(
    "starts in the named directory when no branch is requested",
    function* ({ fs, path, dir }) {
      const binDir = yield* makeFakes(dir);
      const plain = path.join(dir, "plain");
      yield* fs.makeDirectory(plain);
      const canonPlain = yield* canonicalPath(plain);

      const [code, result] = yield* runLaunch(binDir, {
        prompt: PROMPT,
        repo: plain,
        harness: "claude-code",
      });
      assert.deepStrictEqual([code, result["cwd"]], [0, canonPlain]);
      const [run] = yield* readExeRuns(binDir, "claude");
      assert.deepStrictEqual(run!.argv.slice(-2), ["--", PROMPT]);
      assert.strictEqual(yield* canonicalPath(run!.cwd), canonPlain);
      assert.strictEqual(run!.env["CLAUDE_BG_ISOLATION"], "none");
    },
  );

  inTempDir(
    "rewrites a pasted media image path to its file in Fleet's page",
    function* ({ fs, path, dir }) {
      const binDir = yield* makeFakes(dir);
      const plain = path.join(dir, "plain");
      yield* fs.makeDirectory(plain);
      yield* fs.makeDirectory(path.join(dir, "media"));
      yield* fs.writeFileString(
        path.join(dir, "media", "0123456789abcdef.800x600.png"),
        "png",
      );

      const words = "Match this mockup, not [the old logo](/media/logo.png)";
      const [code] = yield* runLaunch(binDir, {
        prompt: `${words}\n\n![Attached image](/media/0123456789abcdef.800x600.png)`,
        repo: plain,
        harness: "claude-code",
      });
      assert.strictEqual(code, 0);
      const [run] = yield* readExeRuns(binDir, "claude");
      const image = path.join(
        yield* canonicalPath(dir),
        "media",
        "0123456789abcdef.800x600.png",
      );
      assert.strictEqual(
        run!.argv[run!.argv.length - 1],
        `${words}\n\n![Attached image](${image})`,
      );
    },
  );

  inTempDir(
    "uses worktrunk (`wt`) to create or switch worktrees when installed",
    function* ({ path, dir }) {
      const binDir = yield* makeFakes(dir);
      const repo = yield* makeRepository(dir);
      const canonRepo = yield* canonicalPath(repo);
      const made = path.join(dir, "made-by-wt");

      yield* writeFakeExe(
        binDir,
        "wt",
        `mkdirSync(${JSON.stringify(made)}, { recursive: true });\nconsole.log(JSON.stringify({ path: ${JSON.stringify(made)} }));`,
      );
      yield* git(repo, "branch", "existing");

      for (const branch of ["new-work", "existing"]) {
        const [code, result] = yield* runLaunch(binDir, {
          prompt: PROMPT,
          repo,
          harness: "claude-code",
          branch,
        });
        assert.deepStrictEqual([code, result["cwd"]], [0, made]);
      }
      const wtRuns = yield* readExeRuns(binDir, "wt");
      assert.deepStrictEqual(
        wtRuns.map((r) => r.argv),
        [
          [
            "-C",
            canonRepo,
            "switch",
            "--create",
            "new-work",
            "--no-cd",
            "--format=json",
          ],
          ["-C", canonRepo, "switch", "existing", "--no-cd", "--format=json"],
        ],
      );
      for (const run of wtRuns) {
        for (const name of HARNESS_IDENTITY_ENV_VARS) assert.isUndefined(run.env[name]);
      }
    },
  );

  inTempDir(
    "does not misreport non-JSON worktrunk output as a bad request",
    function* ({ path, dir }) {
      const scriptsDir = yield* fleetScriptsDir;
      const binDir = yield* makeFakes(dir);
      const repo = yield* makeRepository(dir);
      yield* writeFakeExe(binDir, "wt", `console.log("not json");`);

      const result = yield* runProcess(
        process.execPath,
        [...BUN_SCRIPT_FLAGS, path.join(scriptsDir, "launch.ts"), dir],
        {
          stdin: JSON.stringify({
            prompt: PROMPT,
            repo,
            harness: "claude-code",
            branch: "fix-flake",
          }),
          env: { PATH: `${binDir}:/usr/bin:/bin` },
        },
      );
      assert.notStrictEqual(result.exitCode, 0);
      assert.strictEqual(result.stdout, "");
      assert.notInclude(result.stderr, "the request is not JSON");
      assert.include(result.stderr, "SyntaxError");
    },
  );

  inTempDir(
    "refuses invalid requests with clear reasons and starts nothing",
    function* ({ fs, path, dir }) {
      const binDir = yield* makeFakes(dir);
      const repo = yield* makeRepository(dir);
      const plain = path.join(dir, "plain");
      yield* fs.makeDirectory(plain);

      const cases: ReadonlyArray<readonly [unknown, string]> = [
        ["{", "the request is not JSON"],
        [{ prompt: " ", repo, harness: "claude-code" }, "are required"],
        [{ prompt: PROMPT, repo, harness: "cursor" }, "must be one of"],
        [
          { prompt: PROMPT, repo: path.join(dir, "gone"), harness: "codex" },
          "is not a directory",
        ],
        [
          { prompt: PROMPT, repo: "~no-such-user/repo", harness: "codex" },
          "is not a path",
        ],
        [
          { prompt: PROMPT, repo: plain, harness: "codex", branch: "b" },
          "is not a git repository",
        ],
        [
          { prompt: PROMPT, repo, harness: "claude-code", branch: "-x" },
          "not a valid branch name",
        ],
        [
          {
            prompt: "![Attached image](/media/0123456789abcdef.png)",
            repo: plain,
            harness: "claude-code",
          },
          "the prompt's image 0123456789abcdef.png is not in",
        ],
      ];
      for (const [request, expectedError] of cases) {
        const [code, result] = yield* runLaunch(binDir, request);
        assert.deepStrictEqual([code, result["ok"]], [1, false]);
        assert.include(String(result["error"]), expectedError);
      }
      assert.deepStrictEqual(yield* readExeArgvs(binDir, "claude"), []);
    },
  );

  inTempDir(
    "stages a Codex chat via App Server and queues the prompt",
    function* ({ dir }) {
      const binDir = yield* makeFakes(dir);
      const repo = yield* makeRepository(dir);
      const canonRepo = yield* canonicalPath(repo);

      yield* writeFakeExe(binDir, "open", "");
      const codex = yield* writeFakeCodexAppServer(
        binDir,
        `{ result: message.method === "thread/start" ? { thread: { id: "thread-1" } } : {} }`,
      );

      const [code, result] = yield* runLaunch(
        binDir,
        { prompt: PROMPT, repo, harness: "codex", model: "gpt-5" },
        { codex, env: { CLAUDE_CODE_SESSION_ID: "caller" } },
      );
      assert.strictEqual(code, 0);
      assert.deepStrictEqual(result, {
        ok: true,
        harness: "codex",
        session_id: "thread-1",
        cwd: canonRepo,
      });

      const rpc = yield* readJsonl<{
        method: string;
        params?: Record<string, unknown>;
      }>(`${binDir}/codex.rpc`);
      assert.deepStrictEqual(
        rpc.map((m) => m.method),
        ["initialize", "initialized", "thread/start", "thread/inject_items"],
      );
      assert.deepStrictEqual(rpc[2]!.params, {
        cwd: canonRepo,
        ephemeral: false,
        model: "gpt-5",
      });
      assert.include(JSON.stringify(rpc[3]!.params), "a Leaf page of your own");
      assert.deepStrictEqual(yield* readExeArgvs(binDir, "open"), [
        ["-g", "-a", `${binDir}/ChatGPT.app`, "codex://threads/thread-1"],
      ]);
      assert.deepStrictEqual((yield* readExeArgvs(binDir, "codex")).slice(1), [
        ["queue", "--thread", "thread-1", `--message=${PROMPT}`],
      ]);
      for (const name of ["codex", "open"]) {
        for (const run of yield* readExeRuns(binDir, name)) {
          assert.isUndefined(run.env["CLAUDE_CODE_SESSION_ID"]);
        }
      }
    },
  );

  inTempDir(
    "creates an Antigravity conversation told its worktree",
    function* ({ fs, path, dir }) {
      const binDir = yield* makeFakes(dir);
      const repo = yield* makeRepository(dir);
      const canonRepo = yield* canonicalPath(repo);
      const home = path.join(dir, "home");
      const projects = path.join(home, ".gemini", "config", "projects");
      yield* fs.makeDirectory(projects, { recursive: true });
      yield* fs.writeFileString(
        path.join(projects, "repo.json"),
        JSON.stringify({
          id: "project-1",
          projectResources: {
            resources: [{ gitFolder: { folderUri: fileUri(canonRepo) } }],
          },
        }),
      );

      const calls: Array<Record<string, unknown>> = [];
      const server = yield* startAntigravityServer(calls);
      yield* openAntigravity(home, server.port);

      const [code, result] = yield* runLaunch(
        binDir,
        { prompt: PROMPT, repo, harness: "antigravity", branch: "fix-flake" },
        { env: { ...SCRUBBED_IDENTITY_OVERLAY, HOME: home } },
      );
      const worktree = yield* canonicalPath(
        path.join(path.dirname(repo), "repo.fix-flake"),
      );
      assert.strictEqual(code, 0);
      assert.deepStrictEqual(result, {
        ok: true,
        harness: "antigravity",
        session_id: "conversation-1",
        cwd: worktree,
      });

      const [created] = calls;
      assert.deepStrictEqual(
        [created!["method"], created!["token"]],
        ["CreateConversation", "token"],
      );
      const body = created!["body"] as {
        projectId: string;
        prompt: ReadonlyArray<{ text: string }>;
      };
      assert.strictEqual(body.projectId, "project-1");
      assert.include(body.prompt[0]!.text, worktree);
      assert.include(body.prompt[0]!.text, "a Leaf page of your own");
      assert.isTrue(body.prompt[0]!.text.startsWith(PROMPT));
    },
  );
});

describe("packages/fleet/scripts/end.ts", () => {
  inTempDir(
    "removes a Claude Code background job, stops a terminal session or ends a closed one, and refuses ending itself",
    function* ({ fs, path, dir }) {
      const spawner = yield* ChildProcessSpawner.ChildProcessSpawner;
      const binDir = path.join(dir, "bin");
      yield* fs.makeDirectory(binDir);

      const terminal = yield* spawner.spawn(
        ChildProcess.make(process.execPath, ["-e", "await Bun.sleep(600_000)"], {
          stdin: "ignore",
        }),
      );
      const terminalExit = yield* Effect.forkChild(terminal.exitStatus);
      const agents = [
        { kind: "background", id: "1a2b3c4d", sessionId: "job" },
        { kind: "interactive", id: null, pid: Number(terminal.pid), sessionId: "tty" },
      ];
      yield* writeFakeExe(
        binDir,
        "claude",
        `if (argv[0] === "agents") console.log(${JSON.stringify(JSON.stringify(agents))});`,
      );
      const held = { harness: "claude-code", session_alive: true };

      const [jobCode, job] = yield* runEndHeld(binDir, {
        ...held,
        claim_session: "job",
      });
      assert.strictEqual(jobCode, 0);
      assert.isTrue(
        String(job["ended"]).startsWith("Removed the background job 1a2b3c4d"),
      );

      const [ttyCode, tty] = yield* runEndHeld(binDir, {
        ...held,
        claim_session: "tty",
      });
      assert.strictEqual(ttyCode, 0);
      assert.isTrue(String(tty["ended"]).startsWith("Ended its process"));

      const exitStatus = yield* Fiber.join(terminalExit);
      assert.strictEqual(exitStatus._tag, "Signaled");
      if (exitStatus._tag === "Signaled")
        assert.strictEqual(exitStatus.signal, "SIGTERM");

      const [closedCode, closed] = yield* runEndHeld(binDir, {
        ...held,
        claim_session: "closed",
      });
      assert.strictEqual(closedCode, 0);
      assert.include(String(closed["ended"]), "already closed");

      const listed = ["agents", "--json", "--all"];
      assert.deepStrictEqual(yield* readExeArgvs(binDir, "claude"), [
        listed,
        ["rm", "1a2b3c4d"],
        listed,
        listed,
      ]);
      const ends = (yield* readExeArgvs(binDir, "leaf")).filter(
        ([command]) => command === "session",
      );
      assert.deepStrictEqual(
        ends,
        ["job", "tty", "closed"].map((session) => ["session", "end", session]),
      );

      const [ownCode, own] = yield* runEndHeld(
        binDir,
        { ...held, claim_session: "job" },
        { env: { CLAUDE_CODE_SESSION_ID: "job" } },
      );
      assert.strictEqual(ownCode, 1);
      assert.include(String(own["error"]), "no agent");
      assert.strictEqual((yield* readExeArgvs(binDir, "claude")).length, 4);
    },
  );

  inTempDir(
    "falls back to `claude stop` and `leaf session end` when `claude rm` refuses",
    function* ({ fs, path, dir }) {
      const binDir = path.join(dir, "bin");
      yield* fs.makeDirectory(binDir);
      const agents = [{ kind: "background", id: "1a2b3c4d", sessionId: "job" }];
      yield* writeFakeExe(
        binDir,
        "claude",
        `if (argv[0] === "agents") console.log(${JSON.stringify(JSON.stringify(agents))});
if (argv[0] === "rm") { console.error("kept: --discard-unpushed"); process.exit(1); }`,
      );

      const [code, result] = yield* runEndHeld(binDir, {
        harness: "claude-code",
        session_alive: true,
        claim_session: "job",
      });
      assert.strictEqual(code, 0);
      assert.include(String(result["ended"]), "Its worktree stays");
      assert.notInclude(String(result["ended"]), "--discard-unpushed");
      assert.deepStrictEqual((yield* readExeArgvs(binDir, "claude")).slice(1), [
        ["rm", "1a2b3c4d"],
        ["stop", "1a2b3c4d"],
      ]);
      assert.deepStrictEqual(yield* readExeArgvs(binDir, "leaf"), [
        ["page", "list"],
        ["session", "end", "job"],
      ]);
    },
  );

  inTempDir(
    "archives a Codex chat or asks an open one to archive itself",
    function* ({ fs, path, dir }) {
      const binDir = path.join(dir, "bin");
      yield* fs.makeDirectory(binDir);
      const codex = yield* writeFakeCodexAppServer(
        binDir,
        `message.params?.threadId === "open-chat"
        ? { error: { code: -32600, message: "thread open-chat already has an active writer" } }
        : message.params?.threadId === "gone"
          ? { error: { code: -32600, message: "no rollout found" } }
          : { result: {} }`,
      );
      const held = { harness: "codex", session_alive: true };

      const [okCode, okRes] = yield* runEndHeld(
        binDir,
        { ...held, claim_session: "chat-1" },
        { codex },
      );
      assert.deepStrictEqual(
        [okCode, okRes["ended"]],
        [0, "Archived the chat; `codex unarchive chat-1` brings it back."],
      );
      assert.deepStrictEqual(
        (yield* readExeArgvs(binDir, "codex")).map((a) => a[0]),
        ["app-server"],
      );

      // Codex lets one process write a chat, such as the Codex app once it loaded it.
      const [openCode, openRes] = yield* runEndHeld(
        binDir,
        { ...held, claim_session: "open-chat" },
        { codex },
      );
      assert.strictEqual(openCode, 0);
      assert.include(String(openRes["ended"]), "asked to archive itself");
      const queued = (yield* readExeArgvs(binDir, "codex")).at(-1)!;
      assert.deepStrictEqual(queued.slice(0, 3), ["queue", "--thread", "open-chat"]);
      assert.include(queued[3]!, "set_thread_archived");

      const rpc = yield* readJsonl<{ method: string }>(`${binDir}/codex.rpc`);
      assert.deepStrictEqual(
        rpc.map((m) => m.method),
        [
          "initialize",
          "initialized",
          "thread/archive",
          "initialize",
          "initialized",
          "thread/archive",
        ],
      );

      const [goneCode, goneRes] = yield* runEndHeld(
        binDir,
        { ...held, claim_session: "gone" },
        { codex },
      );
      assert.strictEqual(goneCode, 1);
      assert.include(String(goneRes["error"]), "no rollout found");
    },
  );

  inTempDir(
    "archives an Antigravity conversation in the app",
    function* ({ fs, path, dir }) {
      const binDir = path.join(dir, "bin");
      const home = path.join(dir, "home");
      yield* fs.makeDirectory(binDir);
      const calls: Array<Record<string, unknown>> = [];
      const server = yield* startAntigravityServer(calls);
      yield* openAntigravity(home, server.port);

      const [code, result] = yield* runEndHeld(
        binDir,
        {
          harness: "antigravity",
          claim_session: "conversation-1",
          session_alive: true,
        },
        { env: { HOME: home } },
      );
      assert.deepStrictEqual([code, result["ok"]], [0, true]);
      const updated = calls[0]!;
      assert.deepStrictEqual(
        [updated["method"], updated["token"]],
        ["UpdateConversation", "token"],
      );
      assert.deepStrictEqual(updated["body"], {
        conversationId: "conversation-1",
        annotations: { archived: true },
      });
    },
  );
});

describe("packages/fleet/scripts/start.ts", () => {
  inTempDir(
    "initializes the stub, forwards --port and --host, and skips agent launch when held",
    function* ({ fs, path, dir }) {
      const binDir = yield* makeFakes(dir);
      const { exePath: fakeLeaf, logPath } = yield* writeFakeStartLeaf(dir);
      const pageDir = path.join(dir, "fleet");

      const result = yield* runFleetStart(binDir, fakeLeaf, [
        "--page",
        pageDir,
        "--port",
        "7777",
        "--host",
        "leaf.example.test",
      ]);
      assert.strictEqual(result.exitCode, 0, result.stderr);
      assert.deepStrictEqual(JSON.parse(result.stdout), {
        url: "http://127.0.0.1:7777/?t=abc",
        agent: { held_by: "fleet-agent" },
      });
      assert.deepStrictEqual(yield* readExeArgvs(binDir, "claude"), []);
      const stubHtml = yield* fs.readFileString(path.join(pageDir, "index.html"));
      assert.include(stubHtml, "<lf-fleet");
      assert.include(stubHtml, "<lf-icon");
      assert.deepStrictEqual(yield* readJsonl<ReadonlyArray<string>>(logPath), [
        ["page", "init", "--package", "ui", "--package", "fleet", pageDir],
        [
          "server",
          "start",
          pageDir,
          "--lifetime",
          "persistent",
          "--port",
          "7777",
          "--host",
          "leaf.example.test",
        ],
        ["page", "list"],
      ]);
    },
  );

  inTempDir(
    "preserves an existing Fleet index and refuses a foreign page",
    function* ({ fs, path, dir }) {
      const binDir = yield* makeFakes(dir);
      const { exePath: fakeLeaf, logPath } = yield* writeFakeStartLeaf(dir);

      const customDir = path.join(dir, "custom");
      yield* fs.makeDirectory(customDir);
      const customHtml = "<main><lf-fleet id='fleet'></lf-fleet></main>\n";
      yield* fs.writeFileString(path.join(customDir, "index.html"), customHtml);
      yield* fs.writeFileString(
        path.join(customDir, "layer.json"),
        '{"packages":["ui","fleet","diff"]}',
      );
      const ok = yield* runFleetStart(binDir, fakeLeaf, ["--page", customDir]);
      assert.strictEqual(ok.exitCode, 0, ok.stderr);
      assert.strictEqual(
        yield* fs.readFileString(path.join(customDir, "index.html")),
        customHtml,
      );
      assert.deepStrictEqual((yield* readJsonl<ReadonlyArray<string>>(logPath))[0], [
        "page",
        "init",
        customDir,
      ]);

      const foreignDir = path.join(dir, "foreign");
      yield* fs.makeDirectory(foreignDir);
      yield* fs.writeFileString(
        path.join(foreignDir, "index.html"),
        "<h1>Other page</h1>",
      );
      const beforeLog = yield* fs.readFileString(logPath);
      const refused = yield* runFleetStart(binDir, fakeLeaf, ["--page", foreignDir]);
      assert.strictEqual(refused.exitCode, 1);
      assert.include(refused.stderr, "does not contain `<lf-fleet>`");
      assert.strictEqual(yield* fs.readFileString(logPath), beforeLog);
    },
  );

  inTempDir(
    "starts an agent when no live session holds the Fleet page",
    function* ({ fs, path, dir }) {
      const scriptsDir = yield* fleetScriptsDir;
      const binDir = yield* makeFakes(dir);
      const { exePath: fakeLeaf } = yield* writeFakeStartLeaf(dir, {
        claim_session: "ended",
        session_alive: false,
      });
      const pageDir = path.join(dir, "fleet");
      const here = path.join(dir, "here");
      yield* fs.makeDirectory(here);
      const canonHere = yield* canonicalPath(here);

      const result = yield* runFleetStart(binDir, fakeLeaf, ["--page", pageDir], {
        cwd: here,
      });
      assert.strictEqual(result.exitCode, 0, result.stderr);
      assert.deepStrictEqual((JSON.parse(result.stdout) as { agent: unknown }).agent, {
        ok: true,
        harness: "claude-code",
        session_id: "1a2b3c4d",
        cwd: canonHere,
      });
      const [run] = yield* readExeRuns(binDir, "claude");
      assert.deepStrictEqual(run!.argv.slice(0, 2), ["--bg", "--"]);
      assert.include(run!.argv[2]!, yield* canonicalPath(pageDir));
      assert.include(
        run!.argv[2]!,
        path.join(path.dirname(scriptsDir), "instructions", "author.md"),
      );
      assert.strictEqual(yield* canonicalPath(run!.cwd), canonHere);
      assert.strictEqual(run!.env["CLAUDE_BG_ISOLATION"], "none");
      for (const name of HARNESS_IDENTITY_ENV_VARS) assert.isUndefined(run!.env[name]);
    },
  );

  inTempDir(
    "starts no agent when it cannot tell who holds the page",
    function* ({ path, dir }) {
      const binDir = yield* makeFakes(dir);
      const { exePath: fakeLeaf } = yield* writeFakeStartLeaf(dir, null);
      const result = yield* runFleetStart(binDir, fakeLeaf, [
        "--page",
        path.join(dir, "fleet"),
      ]);
      assert.strictEqual(result.exitCode, 1);
      assert.strictEqual(
        (JSON.parse(result.stdout) as { agent: { ok: boolean } }).agent.ok,
        false,
      );
      assert.deepStrictEqual(yield* readExeArgvs(binDir, "claude"), []);
    },
  );
});

describe("packages/fleet/scripts/sessions.ts", () => {
  inTempDir(
    "prints usage without executing when asked for --help",
    function* ({ path, dir }) {
      const scriptsDir = yield* fleetScriptsDir;
      const { baseEnv } = yield* setupSessionsEnv(dir);
      for (const asked of [
        ["watch", "--help"],
        ["send", "--help", "ID"],
      ] as const) {
        const result = yield* runProcess(
          process.execPath,
          [...BUN_SCRIPT_FLAGS, path.join(scriptsDir, "sessions.ts"), ...asked],
          { env: baseEnv },
        );
        assert.deepStrictEqual([result.exitCode, result.stderr], [0, ""]);
        assert.isTrue(
          result.stdout.startsWith("usage: leaf package run fleet sessions.ts"),
          result.stdout,
        );
      }
    },
  );

  inTempDir(
    "lists running sessions across all three harnesses, without the caller or claude -p runs",
    function* ({ fs, path, dir }) {
      const { binDir, home, claudeDir, runSessions } = yield* setupSessionsEnv(dir);
      const agents = [
        {
          sessionId: "cc-1",
          name: "Fix the bench",
          cwd: "/w/bench",
          pid: 7,
          status: "idle",
        },
        { sessionId: "cc-2", name: "Work", cwd: "/w/w", status: "busy" },
        { sessionId: "fleet-agent", name: "Fleet", cwd: "/w/leaf" },
        { sessionId: "cc-3", name: "leaf-b0", cwd: "/w/l", pid: 8, status: "busy" },
      ];
      yield* writeFakeExe(
        binDir,
        "claude",
        `console.log(${JSON.stringify(JSON.stringify(agents))});`,
      );
      yield* fs.writeFileString(
        path.join(claudeDir, "sessions", "7.json"),
        '{"statusUpdatedAt": 1200, "entrypoint": "cli"}',
      );
      yield* fs.writeFileString(
        path.join(claudeDir, "sessions", "8.json"),
        '{"entrypoint": "sdk-cli"}',
      );
      yield* fs.makeDirectory(path.join(claudeDir, "projects", "-w-bench"), {
        recursive: true,
      });
      yield* fs.writeFileString(
        path.join(claudeDir, "projects", "-w-bench", "cc-1.jsonl"),
        '{"type":"user"}\n{"type":"assistant","isApiErrorMessage":true}\n{"type":"last-prompt"}\n',
      );

      const chats = [
        {
          id: "chat-1",
          name: null,
          preview: "Survey the logs\nthen",
          cwd: "/w/l",
          updatedAt: 1100,
        },
        {
          id: "chat-2",
          name: "Named chat",
          preview: "Hello",
          cwd: "/w/n",
          updatedAt: 1000,
        },
      ];
      yield* writeFakeCodexAppServer(
        binDir,
        `(() => { const chats = ${JSON.stringify(chats)}; const p = message.params ?? {}; return { result: p.cursor ? { data: chats.slice(1), nextCursor: null } : message.method === "thread/list" ? { data: chats.slice(0, 1), nextCursor: "next" } : {} }; })()`,
      );

      const projects = path.join(home, ".gemini", "config", "projects");
      yield* fs.makeDirectory(projects, { recursive: true });
      yield* fs.writeFileString(
        path.join(projects, "aviary.json"),
        JSON.stringify({
          id: "project-1",
          projectResources: {
            resources: [{ gitFolder: { folderUri: "file:///w/aviary" } }],
          },
          environments: {
            environments: [
              {
                id: "environment-1",
                resources: { resources: [{ folderUri: "file:///w/aviary.poles" }] },
              },
            ],
          },
        }),
      );
      const conversations = [
        {
          id: "conversation-1",
          metadata: { projectId: "project-1", environmentId: "environment-1" },
          annotations: { title: "Poles" },
          state: { updateTime: "2026-12-03T23:24:45Z" },
        },
        { id: "conversation-2", metadata: { projectId: "project-1" } },
      ];
      const server = yield* startHttpStub((req) =>
        new URL(req.url).pathname.endsWith("/ListConversations")
          ? new Response(JSON.stringify({ conversations }), {
              headers: { "Content-Type": "application/json" },
            })
          : new Response("{}", { status: 404 }),
      );
      yield* openAntigravity(home, server.port);

      const [code, printed] = yield* runSessions(["list"], {
        env: { CLAUDE_CODE_SESSION_ID: "fleet-agent" },
      });
      assert.strictEqual(code, 0);
      assert.deepStrictEqual(printed["sessions"], [
        {
          harness: "antigravity",
          session: "conversation-2",
          name: "",
          cwd: "/w/aviary",
          acted: null,
        },
        {
          harness: "antigravity",
          session: "conversation-1",
          name: "Poles",
          cwd: "/w/aviary.poles",
          acted: "2026-12-03T23:24:45Z",
        },
        {
          harness: "claude-code",
          session: "cc-1",
          name: "Fix the bench",
          cwd: "/w/bench",
          state: "stopped",
          since: "1970-01-01T00:00:01.200Z",
          acted: 1200,
        },
        {
          harness: "claude-code",
          session: "cc-2",
          name: "Work",
          cwd: "/w/w",
          state: "working",
          since: null,
          acted: "busy",
        },
        {
          harness: "codex",
          session: "chat-2",
          name: "Named chat",
          cwd: "/w/n",
          acted: 1000,
        },
        {
          harness: "codex",
          session: "chat-1",
          name: "Survey the logs",
          cwd: "/w/l",
          acted: 1100,
        },
      ]);
      assert.deepStrictEqual(yield* readExeArgvs(binDir, "claude"), [
        ["agents", "--json"],
      ]);
    },
  );

  inTempDir(
    "watch writes the list as it changes until a later watch takes over",
    function* ({ dir }) {
      const listed = yield* makeListedFixture(dir);
      // `agy` says what it is doing on standard error, and a model on each line.
      yield* writeFakeExe(
        listed.binDir,
        "agy",
        `console.error("Fetching available models...");
console.log("gemini-4-neon-high\\tGemini Neon (High)");`,
      );

      listed.state.sessions = [listed.makeSession("s1", null, 1)];
      yield* listed.write;
      const first = yield* listed.startWatch({ CLAUDE_CODE_SESSION_ID: "s1" });
      yield* first.passed;

      const step = (next: typeof listed.state.sessions) =>
        Effect.gen(function* () {
          listed.state.sessions = next;
          yield* listed.write;
          yield* first.step;
          yield* first.passed;
        });
      yield* step([listed.makeSession("s1", null, 2)]);
      yield* step([]);
      const written = (yield* listed.readStored).map((e) => [e.argv, e.value] as const);
      const later = yield* listed.startWatch({ CLAUDE_CODE_SESSION_ID: "s1" });
      yield* later.passed;
      assert.include(yield* first.lastWords, "A later `sessions.ts watch` keeps");
      yield* later.step;
      yield* later.passed;

      const dataSet = ["data", "set", listed.fleet, "fleet-sessions"];
      const session = (acted: number) => ({
        harness: "claude-code",
        session: "s1",
        name: "s1",
        cwd: "",
        state: "idle",
        since: `1970-01-01T00:00:00.00${acted}Z`,
        changes: [],
      });
      const models = written[0]?.[1]["models"] as Record<string, unknown>;
      assert.deepStrictEqual(Object.keys(models), ["claude-code", "antigravity"]);
      assert.deepStrictEqual(models["antigravity"], [
        { id: "gemini-4-neon-high", name: "Gemini Neon (High)" },
      ]);
      assert.deepStrictEqual(written, [
        [dataSet, { agent: "s1", sessions: [session(1)], pages: [], models }],
        [dataSet, { agent: "s1", sessions: [session(2)], pages: [], models }],
        [dataSet, { agent: null, sessions: [], pages: [], models }],
      ]);
    },
  );

  inTempDir(
    "watch takes a launch off its row once its session has held a page or ended",
    function* ({ dir }) {
      const listed = yield* makeListedFixture(dir);
      const started = (session: string) => ({
        line: "Starting",
        failed: false,
        session,
      });
      const failed = { line: "Couldn’t start", failed: true, thread: "t1" };
      const answers = {
        new: started("new"),
        paged: started("paged"),
        ended: started("ended"),
        failed,
      };
      yield* listed.store("fleet-answers", { answers });
      listed.state.sessions = ["new", "paged"].map((name) =>
        listed.makeSession(name, null, 1),
      );
      listed.state.pages = [
        { page: "/p", local_url: "http://p/", claim_session: "paged" },
        // Held, but not open to the user yet.
        { page: "/n", local_url: null, claim_session: "new" },
      ];
      yield* listed.write;
      const watching = yield* listed.startWatch();
      yield* watching.passed;
      yield* watching.step;
      yield* watching.passed;

      const held = { failed: false };
      const written = (yield* listed.readStored).filter(
        ({ argv }) => argv[3] === "fleet-answers",
      );
      assert.deepStrictEqual(
        written.slice(1).map(({ value }) => value),
        [
          {
            answers: {
              new: started("new"),
              paged: { ...held, session: "paged" },
              ended: { ...held, session: "ended" },
              failed,
            },
          },
        ],
      );
    },
  );

  inTempDir(
    "watch lists every page that has a title, and reads them again once a page changes",
    function* ({ dir }) {
      const listed = yield* makeListedFixture(dir);
      const ended = {
        ...{ page: "/p", page_key: "p", local_url: null, claim_session: null },
        ...{ title: "Wrapping up", past_titles: ["Gray edges"], session_cwd: "/work" },
      };
      listed.state.pages = [ended];
      yield* listed.write;
      const watching = yield* listed.startWatch();
      yield* watching.passed;
      yield* watching.step;
      yield* watching.passed;
      listed.state.pages = [{ ...ended, title: "Done" }];
      yield* listed.write;
      yield* watching.step;
      yield* watching.passed;
      const known = (titles: ReadonlyArray<string>) => [
        { page_key: "p", page: "/p", titles, session: null, cwd: "/work" },
      ];
      assert.deepStrictEqual(
        (yield* listed.readStored).map(({ value }) => value["pages"]),
        [known(["Wrapping up", "Gray edges"]), known(["Done", "Gray edges"])],
      );
      const reads = yield* readExeArgvs(listed.binDir, "leaf");
      assert.lengthOf(
        reads.filter((argv) => argv.includes("--all")),
        2,
      );
    },
  );

  inTempDir(
    "opening an ended page serves it until it is closed",
    function* ({ fs, path, dir }) {
      const fleet = yield* makeFleetPage(path.join(dir, "fleet"));
      const events = ["/one", "/two"].map((page, index) => ({
        ...{ id: `a${index}`, kind: "action", verb: "serve", detail: { page } },
      }));
      yield* fs.writeFileString(
        path.join(fleet.beside, "events.jsonl"),
        events.map((event) => `${JSON.stringify(event)}\n`).join(""),
      );
      const ran = yield* fleet.run("serve.ts", [fleet.directory, "a1"]);
      assert.strictEqual(ran.exitCode, 0, ran.stderr);
      assert.deepStrictEqual((yield* fleet.calls).at(-1), [
        ...["server", "start", "/two", "--lifetime", "persistent"],
      ]);
    },
  );

  inTempDir(
    "watch exits with the underlying error when its first reading fails or later ones keep failing",
    function* ({ path, dir }) {
      const scriptsDir = yield* fleetScriptsDir;
      const listed = yield* makeListedFixture(dir);
      listed.state.sessions = [listed.makeSession("s1", null, 1)];
      yield* listed.write;

      const runFail = runProcess(
        process.execPath,
        [
          ...withCodexArgs(
            scriptsDir,
            "sessions.ts",
            path.join(listed.binDir, "codex"),
          ),
          "watch",
          listed.fleet,
        ],
        { env: listed.baseEnv },
      ).pipe(
        Effect.map((r) => {
          assert.deepStrictEqual([r.exitCode, r.stdout], [1, ""]);
          return r.stderr;
        }),
      );

      const working = yield* listed.startWatch();
      yield* working.passed;
      yield* writeFakeExe(
        listed.binDir,
        "claude",
        `console.error("signed out"); process.exit(1);`,
      );
      assert.strictEqual(yield* working.error, "claude agents failed: signed out\n");
      assert.strictEqual(yield* runFail, "claude agents failed: signed out\n");
      yield* writeFakeExe(
        listed.binDir,
        "leaf",
        `console.error("no such page"); process.exit(1);`,
      );
      assert.strictEqual(yield* runFail, "leaf page list failed: no such page\n");
    },
  );

  inTempDir(
    "watch keeps the last list through a failed reading, and then finds what changed meanwhile",
    function* ({ fs, path, dir }) {
      const work = yield* makeWorkFixture(dir);
      const fix = yield* work.worktree("fix");
      const session = work.listed.makeSession("s1", fix, 1);
      work.listed.state.sessions = [session];
      const leaf = path.join(work.listed.binDir, "leaf");

      const passes = yield* work.watchSteps(
        Effect.gen(function* () {
          yield* work.commit(fix, "b.txt", "b\n");
          session.acted = 2;
          yield* fs.rename(leaf, `${leaf}-away`);
        }),
        fs.rename(`${leaf}-away`, leaf),
      );

      assert.deepStrictEqual(
        passes.map(([found]) => found["s1"]!.map(({ added }) => added)),
        [[0], [0], [1]],
      );
    },
  );

  inTempDir(
    "watch keeps Antigravity's sessions while its open app fails to answer, and drops them once it has quit",
    function* ({ dir }) {
      const work = yield* makeWorkFixture(dir);
      let status = 200;
      // It goes on answering once the app has quit, as another program on its port would.
      const server = yield* startHttpStub(() =>
        Response.json({ conversations: [{ id: "conversation-1" }] }, { status }),
      );
      const app = yield* openAntigravity(work.listed.home, server.port);

      const passes = yield* work.watchSteps(
        Effect.sync(() => {
          status = 500;
        }),
        app.kill(),
      );

      assert.deepStrictEqual(
        passes.map(([found]) => Object.keys(found)),
        [["conversation-1"], ["conversation-1"], []],
      );
    },
  );

  inTempDir(
    "reads a worktree as landed once its squash-merge is fetched",
    function* ({ fs, path, dir }) {
      const work = yield* makeWorkFixture(dir);
      const fix = yield* work.worktree("fix");
      const behind = yield* work.worktree("behind");
      const canonFix = yield* canonicalPath(fix);
      const canonBehind = yield* canonicalPath(behind);
      work.listed.state.sessions = [
        work.listed.makeSession("s1", fix, 1),
        work.listed.makeSession("s2", behind, 1),
      ];

      const act = (change: Step): Step =>
        Effect.gen(function* () {
          yield* change;
          work.listed.state.sessions[0]!.acted =
            Number(work.listed.state.sessions[0]!.acted) + 1;
        });

      const passes = yield* work.watchSteps(
        act(
          Effect.gen(function* () {
            yield* fs.writeFileString(
              path.join(fix, "a.txt"),
              Array.from({ length: 20 }, (_, n) => `${n + 1}\n`).join(""),
            );
            yield* fs.writeFileString(path.join(fix, "new.txt"), "one\ntwo");
          }),
        ),
        act(
          Effect.gen(function* () {
            yield* git(fix, "add", ".");
            yield* git(fix, "commit", "-qm", "Fix");
          }),
        ),
        // Later work on the same lines lands before the next reading.
        Effect.gen(function* () {
          yield* work.squash("fix");
          const landing = path.join(work.root, "landing-fix");
          yield* work.commit(landing, "a.txt", "rewritten\n");
          yield* git(landing, "push", "-q", "origin", "main");
          yield* git(work.proj, "fetch", "-q");
        }),
        act(fs.writeFileString(path.join(fix, "later.txt"), "more\n")),
      );

      const at = (
        p: string,
        branch: string,
        added: number,
        removed: number,
        state: string,
      ) => [{ path: p, repository: "proj", branch, added, removed, state }];
      const still = at(canonBehind, "behind", 0, 0, "unchanged");
      assert.deepStrictEqual(
        passes.map(([c]) => [c["s1"], c["s2"]]),
        [
          [at(canonFix, "fix", 0, 0, "unchanged"), still],
          [at(canonFix, "fix", 3, 1, "uncommitted"), still],
          [at(canonFix, "fix", 3, 1, "unpushed"), still],
          [at(canonFix, "fix", 3, 1, "landed"), still],
          [at(canonFix, "fix", 4, 1, "uncommitted"), still],
        ],
      );
    },
  );

  inTempDir(
    "re-reads an idle session's worktree only when origin refs move",
    function* ({ fs, path, dir }) {
      const work = yield* makeWorkFixture(dir);
      const fix = yield* work.worktree("fix");
      yield* work.commit(fix, "b.txt", "b\n");
      yield* fs.makeDirectory(path.join(fix, "src"));
      const linked = path.join(work.root, "linked");
      yield* fs.symlink(fix, linked);

      work.listed.state.sessions = [
        work.listed.makeSession("s1", fix, "busy"),
        work.listed.makeSession("s2", path.join(fix, "src"), 1),
        work.listed.makeSession("s3", linked, 1),
      ];

      const [first, stopped, idle, moved] = (yield* work.watchSteps(
        Effect.sync(() => {
          work.listed.state.sessions[0]!.acted = 5;
        }),
        Effect.void,
        work.squash("fix"),
      )).map(([, calls]) => calls);

      assert.deepStrictEqual(first, stopped);
      assert.strictEqual(first!.filter((c) => c === "status").length, 1);
      assert.deepStrictEqual(idle, ["for-each-ref"]);
      assert.include(moved!, "diff");
      assert.strictEqual(moved!.filter((c) => c === "for-each-ref").length, 1);
      assert.strictEqual(
        (yield* readExeArgvs(work.listed.binDir, "leaf")).filter(
          (a) => a[0] === "session",
        ).length,
        2,
      );
    },
  );

  inTempDir(
    "gives the changes of a shared worktree to no session but one whose agent named it",
    function* ({ path, dir }) {
      const work = yield* makeWorkFixture(dir);
      const fix = yield* work.worktree("fix");
      yield* work.commit(fix, "b.txt", "b\n");
      const { state, makeSession } = work.listed;
      state.sessions = [
        makeSession("s1", fix, 1),
        makeSession("s2", path.join(fix, "."), 1),
        makeSession("s3", work.proj, 1),
      ];
      const passes = yield* work.watchSteps(
        Effect.sync(() => {
          state.named = [{ session: "s1", worktrees: [fix], branches: [] }];
          state.sessions[0]!.acted = 2;
        }),
      );
      assert.deepStrictEqual(
        passes.map(([found]) => ["s1", "s2", "s3"].map((s) => found[s]!.length)),
        [
          [0, 0, 1],
          [1, 0, 1],
        ],
      );
    },
  );

  inTempDir(
    "replaces a session's working tree with agent-named worktrees and branches",
    function* ({ fs, path, dir }) {
      const work = yield* makeWorkFixture(dir);
      const fix = yield* work.worktree("fix");
      const gone = yield* work.worktree("gone");
      const canonFix = yield* canonicalPath(fix);
      const canonGone = yield* canonicalPath(gone);

      work.listed.state.sessions = [
        work.listed.makeSession("s1", work.proj, 1),
        work.listed.makeSession("s2", work.proj, 1),
        work.listed.makeSession("s3", work.root, 1),
      ];
      const branch = { repository: path.join(work.proj, ".git"), branch: "cloud" };
      work.listed.state.named = [
        {
          session: "s1",
          worktrees: [gone, fix],
          branches: [branch, { ...branch, branch: "never" }],
        },
        { session: "s2", worktrees: [], branches: [] },
      ];

      const passes = yield* work.watchSteps(
        Effect.gen(function* () {
          const cloud = path.join(work.root, "cloud");
          yield* git(work.root, "clone", "-q", "origin.git", "cloud");
          yield* work.commit(cloud, "c.txt", "c\n");
          yield* git(cloud, "push", "-q", "origin", "HEAD:cloud");
          yield* git(work.proj, "fetch", "-q");
        }),
        Effect.gen(function* () {
          yield* fs.remove(gone, { recursive: true });
          yield* git(work.proj, "update-ref", "-d", "refs/remotes/origin/cloud");
        }),
      );

      const shown = (cs: ReadonlyArray<Record<string, unknown>>) =>
        cs.map((c) => [c["path"], c["branch"], c["added"], c["state"]] as const);
      const here = [canonFix, "fix", 0, "unchanged"] as const;
      const there = [canonGone, "gone", 0, "unchanged"] as const;
      assert.deepStrictEqual(
        passes.map(([found]) =>
          Object.fromEntries(Object.entries(found).map(([s, c]) => [s, shown(c)])),
        ),
        [
          { s1: [there, here], s2: [], s3: [] },
          { s1: [there, here, [null, "cloud", 1, "pushed"]], s2: [], s3: [] },
          { s1: [here], s2: [], s3: [] },
        ],
      );
    },
  );

  inTempDir(
    "sends messages across Claude Code, Codex, and Antigravity and refuses invalid targets",
    function* ({ fs, path, dir }) {
      const sockDir = yield* fs.makeTempDirectoryScoped({
        directory: "/tmp",
        prefix: "lf-sock-",
      });
      const { binDir, home, claudeDir, runSessions } = yield* setupSessionsEnv(dir);
      const send = (harness: string, session: string, text = "Please open a page") =>
        runSessions(["send", harness, session], { stdin: text });

      const agents = [{ sessionId: "tty", pid: 4242, kind: "interactive" }];
      const finished = [
        { sessionId: "job", pid: null, kind: "background", id: "1a2b3c4d" },
      ];
      yield* writeFakeExe(
        binDir,
        "claude",
        `if (argv[0] === "agents")
  console.log(JSON.stringify([
    ...${JSON.stringify(agents)},
    ...(argv.includes("--all") ? ${JSON.stringify(finished)} : []),
  ]));`,
      );

      const sockPath = path.join(sockDir, "peer.sock");
      yield* fs.writeFileString(
        path.join(claudeDir, "sessions", "4242.json"),
        JSON.stringify({ sessionId: "tty", messagingSocketPath: sockPath }),
      );
      yield* fs.writeFileString(
        path.join(claudeDir, "sessions", "4242.abc.key"),
        JSON.stringify({ peerToken: "secret" }),
      );

      const received = yield* Deferred.make<string>();
      yield* Effect.acquireRelease(
        Effect.sync(() => {
          let buf = "";
          return Bun.listen({
            unix: sockPath,
            socket: {
              data(_socket, chunk) {
                buf += new TextDecoder().decode(chunk);
              },
              end() {
                Deferred.doneUnsafe(received, Exit.succeed(buf));
              },
            },
          });
        }),
        (listener) => Effect.sync(() => listener.stop(true)),
      );

      const [ttyCode, ttySaid] = yield* send("claude-code", "tty");
      assert.strictEqual(ttyCode, 0);
      assert.include(String(ttySaid["sent"]), "messaging socket");
      assert.deepStrictEqual(
        {
          ok: ttySaid["ok"],
          harness: ttySaid["harness"],
          session_id: ttySaid["session_id"],
        },
        { ok: true, harness: "claude-code", session_id: "tty" },
      );
      assert.deepStrictEqual(
        (yield* Deferred.await(received))
          .split("\n")
          .filter(Boolean)
          .map((l) => JSON.parse(l)),
        [
          { type: "auth", token: "secret" },
          {
            type: "user",
            session_id: "tty",
            message: { role: "user", content: "Please open a page" },
          },
        ],
      );

      const [, jobSaid] = yield* send("claude-code", "job");
      assert.include(String(jobSaid["sent"]), "retired");
      const claudeArgvs = yield* readExeArgvs(binDir, "claude");
      assert.deepStrictEqual(claudeArgvs[claudeArgvs.length - 1], [
        "--bg",
        "--resume",
        "job",
        "--",
        "Please open a page",
      ]);

      yield* writeFakeExe(binDir, "codex", "");
      assert.strictEqual((yield* send("codex", "chat-1"))[0], 0);
      const codexArgvs = yield* readExeArgvs(binDir, "codex");
      assert.deepStrictEqual(codexArgvs[codexArgvs.length - 1], [
        "queue",
        "--thread",
        "chat-1",
        "--message=Please open a page",
      ]);

      yield* writeFakeExe(binDir, "agy", "");
      const agServer = yield* startHttpStub(async (req) => {
        const body = (await req.json()) as Record<string, unknown>;
        const method = new URL(req.url).pathname.split("/").pop() ?? "";
        const answers: Record<string, unknown> = {
          GetConversation: { conversation: {} },
        };
        const found = method in answers && body["conversationId"] !== "gone";
        return new Response(JSON.stringify(found ? answers[method] : {}), {
          status: found ? 200 : 404,
          headers: { "Content-Type": "application/json" },
        });
      });
      yield* openAntigravity(home, agServer.port);
      assert.strictEqual((yield* send("antigravity", "conversation-1"))[0], 0);
      const [goneCode, goneRefused] = yield* send("antigravity", "gone");
      assert.strictEqual(goneCode, 1);
      assert.include(String(goneRefused["error"]), "Couldn't find conversation gone");

      const [sent] = yield* readExeRuns(binDir, "agy");
      assert.deepStrictEqual(sent!.argv, [
        "agentapi",
        "send-message",
        "--title=Fleet",
        "--",
        "conversation-1",
        "Please open a page",
      ]);
      assert.isTrue(
        String(sent!.env["ANTIGRAVITY_LS_ADDRESS"]).endsWith(`:${agServer.port}`),
      );
      assert.strictEqual(sent!.env["ANTIGRAVITY_CSRF_TOKEN"], "token");

      for (const [harness, session, text, expectedError] of [
        ["codex", "chat-1", " ", "is empty"],
        ["cursor", "c", "hi", "can't message a session of cursor"],
        ["claude-code", "gone", "hi", "lists no session gone"],
      ] as const) {
        const [refCode, refused] = yield* send(harness, session, text);
        assert.strictEqual(refCode, 1);
        assert.include(String(refused["error"]), expectedError);
      }
    },
  );

  inTempDir(
    "redacts Antigravity's CSRF token from every error message",
    function* ({ dir }) {
      const { binDir, home, runSessions } = yield* setupSessionsEnv(dir);
      const secret = "csrf-5e1f";
      yield* writeFakeExe(
        binDir,
        "agy",
        `console.error("refused " + process.env["ANTIGRAVITY_CSRF_TOKEN"]); process.exit(1);`,
      );
      const server = yield* startHttpStub(async (req) => {
        const body = (await req.json()) as Record<string, unknown>;
        return new Response(JSON.stringify(Object.fromEntries(req.headers.entries())), {
          status: body["conversationId"] === "closed" ? 403 : 200,
          headers: { "Content-Type": "application/json" },
        });
      });
      yield* openAntigravity(home, server.port, secret);

      const said = [
        yield* runSessions(["send", "antigravity", "closed"], { stdin: "hi" }),
        yield* runSessions(["send", "antigravity", "open"], { stdin: "hi" }),
        yield* runLaunch(
          binDir,
          { prompt: PROMPT, repo: dir, harness: "antigravity" },
          { env: { ...SCRUBBED_IDENTITY_OVERLAY, HOME: home } },
        ),
      ];
      assert.deepStrictEqual(
        said.map(([c]) => c),
        [1, 1, 1],
      );
      for (const [, result] of said) {
        const error = String(result["error"]);
        assert.include(error, "[token]", error);
        assert.notInclude(error, secret, error);
      }
    },
  );
});
