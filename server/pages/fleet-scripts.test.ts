/**
 * Contract tests for `packages/fleet/scripts/{launch,end,start,sessions}.ts`:
 * - `launch.ts`: Claude Code / Codex / Antigravity launches, worktrees (`git` and `wt`),
 *   pasted media rewriting, scrubbed caller identity, and refusal cases
 * - `end.ts`: Claude Code background job removal / stop fallback / terminal SIGTERM,
 *   self-session refusal, Codex archive & active-writer error, Antigravity archive
 * - `start.ts`: stub init & flag forwarding, existing custom Fleet preservation vs foreign
 *   refusal, agent startup when unheld, and failure when page listing fails
 * - `sessions.ts`: `--help`, `list` across all 3 harnesses excluding caller, `watch`
 *   takeover & error exit, git worktree squash-merge landed detection, idle caching,
 *   named worktrees/branches override, `send` across all 3 harnesses, and CSRF redaction.
 */
import { assert, describe, it } from "@effect/vitest";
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
import { HARNESS_IDENTITY_ENV_VARS } from "../platform/env";
import { shellQuote } from "../platform/util";
import { canonicalPath } from "../storage/files";
import {
  BUN_SCRIPT_FLAGS,
  fleetScriptsDir,
  readExeRuns,
  readJsonl,
  runProcess,
  startHttpStub,
  withCodexArgs,
  withTempDir,
  writeBunExe,
  writeFakeCodexAppServer,
  writeFakeExe,
  writeShellExe,
} from "./fleet-test-support";

const PROMPT = "--fix the flaky bench test; don't `rm -rf` anything";
const REAL_GIT = Bun.which("git") ?? "/usr/bin/git";
const textEncoder = new TextEncoder();

const fileUri = (absolutePath: string): string =>
  new URL(`file://${encodeURI(absolutePath)}`).href;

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
  const gitBase = ["-c", "user.name=Test", "-c", "user.email=test@example.test"];
  assert.strictEqual(
    (yield* runProcess(REAL_GIT, [...gitBase, "init", "-q", repo])).exitCode,
    0,
  );
  const commit = yield* runProcess(REAL_GIT, [
    ...gitBase,
    "-C",
    repo,
    "-c",
    "commit.gpgsign=false",
    "commit",
    "-q",
    "--allow-empty",
    "-m",
    "start",
  ]);
  assert.strictEqual(commit.exitCode, 0, commit.stderr);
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
  const scriptsDir = yield* fleetScriptsDir;
  const args =
    options?.codex !== undefined
      ? [...withCodexArgs(scriptsDir, "launch.ts", options.codex), path.dirname(binDir)]
      : [...BUN_SCRIPT_FLAGS, path.join(scriptsDir, "launch.ts"), path.dirname(binDir)];
  const result = yield* runProcess(process.execPath, args, {
    stdin: typeof request === "string" ? request : JSON.stringify(request),
    env: { PATH: `${binDir}:/usr/bin:/bin`, ...(options?.env ?? {}) },
  });
  assert.strictEqual(result.stderr, "", result.stderr);
  return [
    result.exitCode,
    JSON.parse(result.stdout) as Record<string, unknown>,
  ] as const;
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

const writeAntigravityDaemon = Effect.fnUntraced(function* (
  home: string,
  port: number,
  token = "token",
) {
  const fs = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const daemon = path.join(home, ".gemini", "antigravity", "daemon");
  yield* fs.makeDirectory(daemon, { recursive: true });
  yield* fs.writeFileString(
    path.join(daemon, "hub_1.json"),
    JSON.stringify({ httpPort: port, csrfToken: token }),
  );
});

const runEndHeld = Effect.fnUntraced(function* (
  binDir: string,
  holder: Record<string, unknown>,
  options?: {
    readonly codex?: string;
    readonly env?: Readonly<Record<string, string | undefined>>;
  },
) {
  const path = yield* Path.Path;
  const scriptsDir = yield* fleetScriptsDir;
  const pageList = { pages: [{ page_key: "page-1", ...holder }] };
  const leafExe = yield* writeFakeExe(
    binDir,
    "leaf",
    `console.log(${JSON.stringify(JSON.stringify(pageList))});`,
  );
  const args =
    options?.codex !== undefined
      ? [...withCodexArgs(scriptsDir, "end.ts", options.codex), "page-1"]
      : [...BUN_SCRIPT_FLAGS, path.join(scriptsDir, "end.ts"), "page-1"];
  const result = yield* runProcess(process.execPath, args, {
    env: {
      ...SCRUBBED_IDENTITY_OVERLAY,
      PATH: `${binDir}:/usr/bin:/bin`,
      LEAF_BIN: leafExe,
      ...(options?.env ?? {}),
    },
  });
  assert.strictEqual(result.stderr, "", result.stderr);
  return [
    result.exitCode,
    JSON.parse(result.stdout) as Record<string, unknown>,
  ] as const;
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
    ANTIGRAVITY_LS_ADDRESS: undefined,
    ANTIGRAVITY_CSRF_TOKEN: undefined,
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
    Effect.gen(function* () {
      const scriptsDir = yield* fleetScriptsDir;
      const result = yield* runProcess(
        process.execPath,
        [
          ...withCodexArgs(scriptsDir, "sessions.ts", path.join(binDir, "codex")),
          ...args,
        ],
        {
          env: { ...baseEnv, ...(options?.env ?? {}) },
          ...(options?.stdin !== undefined ? { stdin: options.stdin } : {}),
        },
      );
      assert.strictEqual(result.stderr, "", result.stderr);
      return [
        result.exitCode,
        JSON.parse(result.stdout) as Record<string, unknown>,
      ] as const;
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

  yield* writeFakeExe(
    env.binDir,
    "leaf",
    `if (argv[0] === "session") {
  process.stdout.write(readFileSync(${JSON.stringify(namedPath)}, "utf8"));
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
  } = {
    sessions: [],
    named: [],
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
        JSON.stringify({ statusUpdatedAt: s.acted }),
      );
    }
    yield* fs.writeFileString(agentsPath, JSON.stringify(agents));
    yield* fs.writeFileString(namedPath, JSON.stringify({ sessions: state.named }));
  });

  const readStored = readJsonl<{
    readonly argv: ReadonlyArray<string>;
    readonly value: Record<string, unknown>;
  }>(storedPath);

  const startWatch = (
    pageDir: string,
    extraEnv?: Readonly<Record<string, string | undefined>>,
  ) =>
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
            pageDir,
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
      return { passed, step, lastWords };
    });

  return { ...env, state, makeSession, write, readStored, startWatch };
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
  yield* writeShellExe(
    path.join(listed.binDir, "git"),
    `${bunLogCmd} "$@"\nexec ${shellQuote(REAL_GIT)} "$@"\n`,
  );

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

  const watchSteps = (
    ...steps: ReadonlyArray<
      Effect.Effect<
        void,
        unknown,
        FileSystem.FileSystem | Path.Path | ChildProcessSpawner.ChildProcessSpawner
      >
    >
  ): Effect.Effect<
    ReadonlyArray<
      readonly [
        Record<string, ReadonlyArray<Record<string, unknown>>>,
        ReadonlyArray<string>,
      ]
    >,
    unknown,
    | FileSystem.FileSystem
    | Path.Path
    | ChildProcessSpawner.ChildProcessSpawner
    | Scope.Scope
  > =>
    Effect.gen(function* () {
      const passes: Array<
        readonly [
          Record<string, ReadonlyArray<Record<string, unknown>>>,
          ReadonlyArray<string>,
        ]
      > = [];
      yield* listed.write;
      const watching = yield* listed.startWatch(path.join(root, "fleet"));
      for (let i = 0; i <= steps.length; i++) {
        yield* watching.passed;
        const storedList = yield* listed.readStored;
        const value = storedList[storedList.length - 1]!.value as {
          readonly sessions: ReadonlyArray<{
            readonly session: string;
            readonly changes: ReadonlyArray<Record<string, unknown>>;
          }>;
        };
        const calls = (yield* readExeRuns(listed.binDir, "git")).map((r) => r.argv[5]!);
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

  return { root, proj, listed, git, commit, worktree, squash, watchSteps };
});

describe("packages/fleet/scripts/launch.ts", () => {
  it.live("starts Claude Code in a new branch worktree as a session of its own", () =>
    withTempDir("leaf-fleet-lc1-", ({ fs, path, dir }) =>
      Effect.gen(function* () {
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
        assert.deepStrictEqual(run!.argv, ["--bg", "--model", "haiku", "--", PROMPT]);
        assert.strictEqual(yield* canonicalPath(run!.cwd), worktree);
        assert.strictEqual(run!.env["CLAUDE_BG_ISOLATION"], "none");
        for (const name of HARNESS_IDENTITY_ENV_VARS)
          assert.isUndefined(run!.env[name], `leaked ${name}`);
        assert.notInclude((run!.env["PATH"] ?? "").split(":"), pluginBin);
        assert.strictEqual(
          run!.env["ANTHROPIC_BASE_URL"],
          "https://proxy.example.test",
        );
      }),
    ),
  );

  it.live("starts in the named directory when no branch is requested", () =>
    withTempDir("leaf-fleet-lc2-", ({ fs, path, dir }) =>
      Effect.gen(function* () {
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
        assert.deepStrictEqual(run!.argv, ["--bg", "--", PROMPT]);
        assert.strictEqual(yield* canonicalPath(run!.cwd), canonPlain);
        assert.strictEqual(run!.env["CLAUDE_BG_ISOLATION"], "none");
      }),
    ),
  );

  it.live("rewrites a pasted media image path to its file in Fleet's page", () =>
    withTempDir("leaf-fleet-img-", ({ fs, path, dir }) =>
      Effect.gen(function* () {
        const binDir = yield* makeFakes(dir);
        const plain = path.join(dir, "plain");
        yield* fs.makeDirectory(plain);
        yield* fs.makeDirectory(path.join(dir, "media"));
        yield* fs.writeFileString(
          path.join(dir, "media", "0123456789abcdef.png"),
          "png",
        );

        const words = "Match this mockup, not [the old logo](/media/logo.png)";
        const [code] = yield* runLaunch(binDir, {
          prompt: `${words}\n\n![Attached image](/media/0123456789abcdef.png)`,
          repo: plain,
          harness: "claude-code",
        });
        assert.strictEqual(code, 0);
        const [run] = yield* readExeRuns(binDir, "claude");
        const image = path.join(
          yield* canonicalPath(dir),
          "media",
          "0123456789abcdef.png",
        );
        assert.strictEqual(
          run!.argv[run!.argv.length - 1],
          `${words}\n\n![Attached image](${image})`,
        );
      }),
    ),
  );

  it.live("uses worktrunk (`wt`) to create or switch worktrees when installed", () =>
    withTempDir("leaf-fleet-wt-", ({ path, dir }) =>
      Effect.gen(function* () {
        const binDir = yield* makeFakes(dir);
        const repo = yield* makeRepository(dir);
        const canonRepo = yield* canonicalPath(repo);
        const made = path.join(dir, "made-by-wt");

        yield* writeFakeExe(
          binDir,
          "wt",
          `mkdirSync(${JSON.stringify(made)}, { recursive: true });\nconsole.log(JSON.stringify({ path: ${JSON.stringify(made)} }));`,
        );
        assert.strictEqual(
          (yield* runProcess(REAL_GIT, ["-C", repo, "branch", "existing"])).exitCode,
          0,
        );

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
          for (const name of HARNESS_IDENTITY_ENV_VARS)
            assert.isUndefined(run.env[name]);
        }
      }),
    ),
  );

  it.live("does not misreport non-JSON worktrunk output as a bad request", () =>
    withTempDir("leaf-fleet-wtbad-", ({ path, dir }) =>
      Effect.gen(function* () {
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
      }),
    ),
  );

  it.live("refuses invalid requests with clear reasons and starts nothing", () =>
    withTempDir("leaf-fleet-ref-", ({ fs, path, dir }) =>
      Effect.gen(function* () {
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
        assert.deepStrictEqual(yield* readExeRuns(binDir, "claude"), []);
      }),
    ),
  );

  it.live("stages a Codex chat via App Server and queues the prompt", () =>
    withTempDir("leaf-fleet-cdx-", ({ dir }) =>
      Effect.gen(function* () {
        const binDir = yield* makeFakes(dir);
        const repo = yield* makeRepository(dir);
        const canonRepo = yield* canonicalPath(repo);
        const rpcPath = `${binDir}/codex.rpc`;

        yield* writeFakeExe(binDir, "open", "");
        const codex = yield* writeFakeCodexAppServer(
          binDir,
          `{ result: message.method === "thread/start" ? { thread: { id: "thread-1" } } : {} }`,
          { rpcPath, requireAppServerArg: true },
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
        }>(rpcPath);
        assert.deepStrictEqual(
          rpc.map((m) => m.method),
          ["initialize", "initialized", "thread/start", "thread/inject_items"],
        );
        assert.deepStrictEqual(rpc[2]!.params, {
          cwd: canonRepo,
          ephemeral: false,
          model: "gpt-5",
        });
        assert.deepStrictEqual(
          (yield* readExeRuns(binDir, "open")).map((r) => r.argv),
          [["-g", "-a", `${binDir}/ChatGPT.app`, "codex://threads/thread-1"]],
        );
        assert.deepStrictEqual(
          (yield* readExeRuns(binDir, "codex")).slice(1).map((r) => r.argv),
          [["queue", "--thread", "thread-1", `--message=${PROMPT}`]],
        );
        for (const name of ["codex", "open"]) {
          for (const run of yield* readExeRuns(binDir, name)) {
            assert.isUndefined(run.env["CLAUDE_CODE_SESSION_ID"]);
          }
        }
      }),
    ),
  );

  it.live("creates an Antigravity conversation told its worktree", () =>
    withTempDir("leaf-fleet-ag-", ({ fs, path, dir }) =>
      Effect.gen(function* () {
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
        yield* writeAntigravityDaemon(home, server.port);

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

        const [listed, created] = calls;
        assert.deepStrictEqual(
          [listed!["method"], created!["method"]],
          ["ListConversations", "CreateConversation"],
        );
        assert.deepStrictEqual(
          [listed!["token"], created!["token"]],
          ["token", "token"],
        );
        const body = created!["body"] as {
          projectId: string;
          prompt: ReadonlyArray<{ text: string }>;
        };
        assert.strictEqual(body.projectId, "project-1");
        assert.include(body.prompt[0]!.text, worktree);
        assert.isTrue(body.prompt[0]!.text.endsWith(PROMPT));
      }),
    ),
  );
});

describe("packages/fleet/scripts/end.ts", () => {
  it.live(
    "removes a Claude Code background job, stops a terminal session, and refuses ending itself",
    () =>
      withTempDir("leaf-fleet-end1-", ({ fs, path, dir }) =>
        Effect.gen(function* () {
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
            {
              kind: "interactive",
              id: null,
              pid: Number(terminal.pid),
              sessionId: "tty",
            },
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

          const listed = ["agents", "--json", "--all"];
          assert.deepStrictEqual(
            (yield* readExeRuns(binDir, "claude")).map((r) => r.argv),
            [listed, ["rm", "1a2b3c4d"], listed],
          );

          const [ownCode, own] = yield* runEndHeld(
            binDir,
            { ...held, claim_session: "job" },
            { env: { CLAUDE_CODE_SESSION_ID: "job" } },
          );
          assert.strictEqual(ownCode, 1);
          assert.include(String(own["error"]), "no agent");
          assert.strictEqual((yield* readExeRuns(binDir, "claude")).length, 3);
        }),
      ),
  );

  it.live(
    "falls back to `claude stop` and `leaf session end` when `claude rm` refuses",
    () =>
      withTempDir("leaf-fleet-end2-", ({ fs, path, dir }) =>
        Effect.gen(function* () {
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
          assert.deepStrictEqual(
            (yield* readExeRuns(binDir, "claude")).slice(1).map((r) => r.argv),
            [
              ["rm", "1a2b3c4d"],
              ["stop", "1a2b3c4d"],
            ],
          );
          assert.deepStrictEqual(
            (yield* readExeRuns(binDir, "leaf")).map((r) => r.argv),
            [
              ["page", "list"],
              ["session", "end", "job"],
            ],
          );
        }),
      ),
  );

  it.live("archives a Codex chat unless another process holds an active writer", () =>
    withTempDir("leaf-fleet-end3-", ({ fs, path, dir }) =>
      Effect.gen(function* () {
        const binDir = path.join(dir, "bin");
        yield* fs.makeDirectory(binDir);
        const rpcPath = `${binDir}/codex.rpc`;
        const codex = yield* writeFakeCodexAppServer(
          binDir,
          `message.params?.threadId === "open-chat"
            ? { error: { code: -32600, message: "thread open-chat already has an active writer" } }
            : { result: {} }`,
          { rpcPath, requireAppServerArg: true },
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

        const [errCode, errRes] = yield* runEndHeld(
          binDir,
          { ...held, claim_session: "open-chat" },
          { codex },
        );
        assert.strictEqual(errCode, 1);
        assert.include(String(errRes["error"]), "already has an active writer");

        const rpc = yield* readJsonl<{ method: string }>(rpcPath);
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
      }),
    ),
  );

  it.live("archives an Antigravity conversation in the app", () =>
    withTempDir("leaf-fleet-end4-", ({ fs, path, dir }) =>
      Effect.gen(function* () {
        const binDir = path.join(dir, "bin");
        const home = path.join(dir, "home");
        yield* fs.makeDirectory(binDir);
        const calls: Array<Record<string, unknown>> = [];
        const server = yield* startAntigravityServer(calls);
        yield* writeAntigravityDaemon(home, server.port);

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
        const updated = calls[1]!;
        assert.deepStrictEqual(
          [updated["method"], updated["token"]],
          ["UpdateConversation", "token"],
        );
        assert.deepStrictEqual(updated["body"], {
          conversationId: "conversation-1",
          annotations: { archived: true },
        });
      }),
    ),
  );
});

describe("packages/fleet/scripts/start.ts", () => {
  it.live(
    "initializes the stub, forwards --port and --host, and skips agent launch when held",
    () =>
      withTempDir("leaf-fleet-st1-", ({ fs, path, dir }) =>
        Effect.gen(function* () {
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
          assert.deepStrictEqual(yield* readExeRuns(binDir, "claude"), []);
          const stubHtml = yield* fs.readFileString(path.join(pageDir, "index.html"));
          assert.include(stubHtml, "<lf-fleet");
          assert.include(stubHtml, "<lf-leaf-icon");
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
        }),
      ),
  );

  it.live("preserves an existing Fleet index and refuses a foreign page", () =>
    withTempDir("leaf-fleet-st2-", ({ fs, path, dir }) =>
      Effect.gen(function* () {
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
      }),
    ),
  );

  it.live("starts an agent when no live session holds the Fleet page", () =>
    withTempDir("leaf-fleet-st3-", ({ fs, path, dir }) =>
      Effect.gen(function* () {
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
        assert.deepStrictEqual(
          (JSON.parse(result.stdout) as { agent: unknown }).agent,
          {
            ok: true,
            harness: "claude-code",
            session_id: "1a2b3c4d",
            cwd: canonHere,
          },
        );
        const [run] = yield* readExeRuns(binDir, "claude");
        assert.deepStrictEqual(run!.argv.slice(0, 2), ["--bg", "--"]);
        assert.include(run!.argv[2]!, yield* canonicalPath(pageDir));
        assert.include(
          run!.argv[2]!,
          path.join(path.dirname(scriptsDir), "instructions", "author.md"),
        );
        assert.strictEqual(yield* canonicalPath(run!.cwd), canonHere);
        assert.strictEqual(run!.env["CLAUDE_BG_ISOLATION"], "none");
        for (const name of HARNESS_IDENTITY_ENV_VARS)
          assert.isUndefined(run!.env[name]);
      }),
    ),
  );

  it.live("starts no agent when it cannot tell who holds the page", () =>
    withTempDir("leaf-fleet-st4-", ({ path, dir }) =>
      Effect.gen(function* () {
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
        assert.deepStrictEqual(yield* readExeRuns(binDir, "claude"), []);
      }),
    ),
  );
});

describe("packages/fleet/scripts/sessions.ts", () => {
  it.live("prints usage without executing when asked for --help", () =>
    withTempDir("leaf-fleet-shlp-", ({ path, dir }) =>
      Effect.gen(function* () {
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
      }),
    ),
  );

  it.live(
    "lists running sessions across all three harnesses excluding the caller session",
    () =>
      withTempDir("leaf-fleet-slst-", ({ fs, path, dir }) =>
        Effect.gen(function* () {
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
          ];
          yield* writeFakeExe(
            binDir,
            "claude",
            `console.log(${JSON.stringify(JSON.stringify(agents))});`,
          );
          yield* fs.writeFileString(
            path.join(claudeDir, "sessions", "7.json"),
            '{"statusUpdatedAt": 1200}',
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
          yield* writeAntigravityDaemon(home, server.port);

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
              acted: 1200,
            },
            {
              harness: "claude-code",
              session: "cc-2",
              name: "Work",
              cwd: "/w/w",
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
          assert.deepStrictEqual(
            (yield* readExeRuns(binDir, "claude")).map((r) => r.argv),
            [["agents", "--json"]],
          );
        }),
      ),
  );

  it.live("watch writes the list as it changes until a later watch takes over", () =>
    withTempDir("leaf-fleet-sw1-", ({ path, dir }) =>
      Effect.gen(function* () {
        const listed = yield* makeListedFixture(dir);
        const page = path.join(dir, "fleet");

        listed.state.sessions = [listed.makeSession("s1", null, 1)];
        yield* listed.write;
        const first = yield* listed.startWatch(page, { CLAUDE_CODE_SESSION_ID: "s1" });
        yield* first.passed;

        for (const next of [[listed.makeSession("s1", null, 2)], []]) {
          listed.state.sessions = next;
          yield* listed.write;
          yield* first.step;
          yield* first.passed;
        }
        const written = (yield* listed.readStored).map(
          (e) => [e.argv, e.value] as const,
        );
        const later = yield* listed.startWatch(page, { CLAUDE_CODE_SESSION_ID: "s1" });
        yield* later.passed;
        assert.include(yield* first.lastWords, "A later `sessions.ts watch` keeps");
        yield* later.step;
        yield* later.passed;

        const dataSet = ["data", "set", page, "fleet-sessions", "--file", "-"];
        const session = { harness: "claude-code", session: "s1", name: "s1", cwd: "" };
        assert.deepStrictEqual(written, [
          [dataSet, { agent: "s1", sessions: [{ ...session, changes: [] }] }],
          [dataSet, { agent: null, sessions: [] }],
        ]);
      }),
    ),
  );

  it.live("watch exits with the underlying error when Leaf or a harness fails", () =>
    withTempDir("leaf-fleet-swerr-", ({ path, dir }) =>
      Effect.gen(function* () {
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
            path.join(dir, "fleet"),
          ],
          { env: listed.baseEnv },
        ).pipe(
          Effect.map((r) => {
            assert.deepStrictEqual([r.exitCode, r.stdout], [1, ""]);
            return r.stderr;
          }),
        );

        yield* writeFakeExe(
          listed.binDir,
          "leaf",
          `console.error("no such page"); process.exit(1);`,
        );
        assert.strictEqual(yield* runFail, "leaf session list failed: no such page\n");
        yield* writeFakeExe(
          listed.binDir,
          "claude",
          `console.error("signed out"); process.exit(1);`,
        );
        assert.strictEqual(yield* runFail, "claude agents failed: signed out\n");
      }),
    ),
  );

  it.live("reads a worktree as landed once its squash-merge is fetched", () =>
    withTempDir("leaf-fleet-land-", ({ fs, path, dir }) =>
      Effect.gen(function* () {
        const work = yield* makeWorkFixture(dir);
        const fix = yield* work.worktree("fix");
        const behind = yield* work.worktree("behind");
        const canonFix = yield* canonicalPath(fix);
        const canonBehind = yield* canonicalPath(behind);
        work.listed.state.sessions = [
          work.listed.makeSession("s1", fix, 1),
          work.listed.makeSession("s2", behind, 1),
        ];

        const act = (
          change: Effect.Effect<
            void,
            unknown,
            FileSystem.FileSystem | Path.Path | ChildProcessSpawner.ChildProcessSpawner
          >,
        ) =>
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
              yield* work.git(fix, "add", ".");
              yield* work.git(fix, "commit", "-qm", "Fix");
            }),
          ),
          work.squash("fix"),
          Effect.gen(function* () {
            const landing = path.join(work.root, "landing-fix");
            yield* work.commit(landing, "a.txt", "rewritten\n");
            yield* work.git(landing, "push", "-q", "origin", "main");
            yield* work.git(work.proj, "fetch", "-q");
          }),
          act(fs.writeFileString(path.join(fix, "later.txt"), "more\n")),
        );

        const at = (
          p: string,
          branch: string,
          added: number,
          removed: number,
          landed: boolean,
        ) => [{ path: p, repository: "proj", branch, added, removed, landed }];
        const still = at(canonBehind, "behind", 0, 0, false);
        assert.deepStrictEqual(
          passes.map(([c]) => [c["s1"], c["s2"]]),
          [
            [at(canonFix, "fix", 0, 0, false), still],
            [at(canonFix, "fix", 3, 1, false), still],
            [at(canonFix, "fix", 3, 1, false), still],
            [at(canonFix, "fix", 3, 1, true), still],
            [at(canonFix, "fix", 3, 1, true), still],
            [at(canonFix, "fix", 4, 1, false), still],
          ],
        );
      }),
    ),
  );

  it.live("re-reads an idle session's worktree only when origin refs move", () =>
    withTempDir("leaf-fleet-idle-", ({ fs, path, dir }) =>
      Effect.gen(function* () {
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
          (yield* readExeRuns(work.listed.binDir, "leaf")).filter(
            (r) => r.argv[0] === "session",
          ).length,
          2,
        );
      }),
    ),
  );

  it.live(
    "replaces a session's working tree with agent-named worktrees and branches",
    () =>
      withTempDir("leaf-fleet-named-", ({ fs, path, dir }) =>
        Effect.gen(function* () {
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
              yield* work.git(work.root, "clone", "-q", "origin.git", "cloud");
              yield* work.commit(cloud, "c.txt", "c\n");
              yield* work.git(cloud, "push", "-q", "origin", "HEAD:cloud");
              yield* work.git(work.proj, "fetch", "-q");
            }),
            Effect.gen(function* () {
              yield* fs.remove(gone, { recursive: true });
              yield* work.git(
                work.proj,
                "update-ref",
                "-d",
                "refs/remotes/origin/cloud",
              );
            }),
          );

          const shown = (cs: ReadonlyArray<Record<string, unknown>>) =>
            cs.map((c) => [c["path"], c["branch"], c["added"], c["landed"]] as const);
          const here = [canonFix, "fix", 0, false] as const;
          const there = [canonGone, "gone", 0, false] as const;
          assert.deepStrictEqual(
            passes.map(([found]) =>
              Object.fromEntries(Object.entries(found).map(([s, c]) => [s, shown(c)])),
            ),
            [
              { s1: [there, here], s2: [], s3: [] },
              { s1: [there, here, [null, "cloud", 1, false]], s2: [], s3: [] },
              { s1: [here], s2: [], s3: [] },
            ],
          );
        }),
      ),
  );

  it.live(
    "sends messages across Claude Code, Codex, and Antigravity and refuses invalid targets",
    () =>
      withTempDir("leaf-fleet-send-", ({ fs, path, dir }) =>
        Effect.gen(function* () {
          const sockDir = yield* fs.makeTempDirectoryScoped({
            directory: "/tmp",
            prefix: "lf-sock-",
          });
          const { binDir, home, claudeDir, runSessions } = yield* setupSessionsEnv(dir);
          const send = (
            harness: string,
            session: string,
            text = "Please open a page",
          ) => runSessions(["send", harness, session], { stdin: text });

          const agents = [
            { sessionId: "tty", pid: 4242, kind: "interactive" },
            { sessionId: "job", pid: null, kind: "background", id: "1a2b3c4d" },
          ];
          yield* writeFakeExe(
            binDir,
            "claude",
            `if (argv[0] === "agents") console.log(${JSON.stringify(JSON.stringify(agents))});`,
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
          const claudeRuns = yield* readExeRuns(binDir, "claude");
          assert.deepStrictEqual(claudeRuns[claudeRuns.length - 1]!.argv, [
            "--bg",
            "--resume",
            "job",
            "--",
            "Please open a page",
          ]);

          yield* writeFakeExe(binDir, "codex", "");
          assert.strictEqual((yield* send("codex", "chat-1"))[0], 0);
          const codexRuns = yield* readExeRuns(binDir, "codex");
          assert.deepStrictEqual(codexRuns[codexRuns.length - 1]!.argv, [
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
              ListConversations: { conversations: [] },
              GetConversation: { conversation: {} },
            };
            const found = method in answers && body["conversationId"] !== "gone";
            return new Response(JSON.stringify(found ? answers[method] : {}), {
              status: found ? 200 : 404,
              headers: { "Content-Type": "application/json" },
            });
          });
          yield* writeAntigravityDaemon(home, agServer.port);
          assert.strictEqual((yield* send("antigravity", "conversation-1"))[0], 0);
          const [goneCode, goneRefused] = yield* send("antigravity", "gone");
          assert.strictEqual(goneCode, 1);
          assert.include(String(goneRefused["error"]), "no conversation gone");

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
            ["claude-code", "gone", "hi", "lists no running session gone"],
          ] as const) {
            const [refCode, refused] = yield* send(harness, session, text);
            assert.strictEqual(refCode, 1);
            assert.include(String(refused["error"]), expectedError);
          }
        }),
      ),
  );

  it.live("redacts Antigravity's CSRF token from every error message", () =>
    withTempDir("leaf-fleet-tok-", ({ dir }) =>
      Effect.gen(function* () {
        const { binDir, home, runSessions } = yield* setupSessionsEnv(dir);
        const secret = "csrf-5e1f";
        yield* writeFakeExe(
          binDir,
          "agy",
          `console.error("refused " + process.env["ANTIGRAVITY_CSRF_TOKEN"]); process.exit(1);`,
        );
        const server = yield* startHttpStub(async (req) => {
          const body = (await req.json()) as Record<string, unknown>;
          return new Response(
            JSON.stringify(Object.fromEntries(req.headers.entries())),
            {
              status: body["conversationId"] === "closed" ? 403 : 200,
              headers: { "Content-Type": "application/json" },
            },
          );
        });
        yield* writeAntigravityDaemon(home, server.port, secret);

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
      }),
    ),
  );
});
