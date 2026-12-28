/**
 * Isolation for a child agent: a home and scratch workspace of its own, Leaf's plugin
 * installed there, and an operating-system sandbox around it.
 *
 * A child runs from a scratch directory outside any repository (`scratch`), so it loads
 * no project instructions, under a home beside it (`childHome`), so that with its
 * permission checks off it can't write to the user's. The home carries only the host's
 * login. On macOS a child authors inside a Seatbelt profile (`authoringSandbox`), and on
 * Linux Claude Code's single turns run under Bubblewrap (`linuxSandbox`): either keeps
 * samples that run together out of each other's `/tmp` and out of the host's plugins.
 *
 * Runs under Node as well as Bun (`errors.ts` says why).
 */
import * as fsSync from "node:fs";
import * as path from "node:path";
import process from "node:process";
import { Config, Effect, FileSystem } from "effect";
import { accountHomeDir, isExecutable } from "../../../../server/platform/fs-ops.ts";
import { shellQuote } from "../../../../server/platform/util.ts";
import { asUserError, checkFlag, requireValue, tryUser, userError } from "../errors.ts";
import { runProcess } from "../process.ts";
import { clockS, holdsWithin } from "./child.ts";
import { armEnvironment } from "./environment.ts";

// ============================================================================
// Programs & paths
// ============================================================================

/** `variable`'s value, or "" where it isn't set. */
export const readVariable = (variable: string): Effect.Effect<string> =>
  Config.String(variable).pipe(
    Config.withDefault(""),
    Effect.orElseSucceed(() => ""),
  );

/** The program `name` names on `PATH`, links resolved. Node has no `Bun.which`. */
export const which = (name: string): Effect.Effect<string | undefined> =>
  Effect.gen(function* () {
    const found = yield* readVariable("PATH");
    for (const directory of found.split(path.delimiter).filter(Boolean)) {
      const candidate = path.join(directory, name);
      if (yield* isExecutable(candidate)) return fsSync.realpathSync(candidate);
    }
    return undefined;
  });

const requireProgram = (name: string, harness: string) =>
  which(name).pipe(
    Effect.flatMap((found) =>
      requireValue(found, `${harness} needs its \`${name}\` CLI; install it`),
    ),
  );
export const codexProgram = requireProgram("codex", "Codex");
export const antigravityProgram = requireProgram("agy", "Antigravity");

/** The Bun this runs on, which is the one `eval run` starts it with: the Bun that
 *  `bin/leaf` picks. An older one can come first on `PATH`. */
export const bunExecutable = (): string => process.execPath;

/** `target` with the links of whatever part of it exists resolved. */
export const resolvePath = (target: string): string => {
  const tail: Array<string> = [];
  let cur = path.resolve(target);
  while (!fsSync.existsSync(cur)) {
    tail.unshift(path.basename(cur));
    cur = path.dirname(cur);
  }
  return path.join(fsSync.realpathSync(cur), ...tail);
};

const isUnder = (target: string, root: string): boolean =>
  `${resolvePath(target)}${path.sep}`.startsWith(`${resolvePath(root)}${path.sep}`);

// ============================================================================
// Homes & plugins
// ============================================================================

/** The user's own home for a harness: `variable`'s, or `directory` in their account. */
export const hostHome = (variable: string, directory: string): Effect.Effect<string> =>
  readVariable(variable).pipe(
    Effect.map((configured) => configured || path.join(accountHomeDir(), directory)),
  );

/** Make `home` a private home that shares the host's macOS Keychain, where the harnesses
 *  keep their logins, and none of its plugins, rules, skills or settings. */
export const keychainHome = (home: string): string => {
  fsSync.mkdirSync(home, { recursive: true, mode: 0o700 });
  const keychains = path.join("Library", "Keychains");
  const host = path.join(accountHomeDir(), keychains);
  const shared = path.join(home, keychains);
  if (fsSync.existsSync(host) && !fsSync.existsSync(shared)) {
    fsSync.mkdirSync(path.dirname(shared), { recursive: true });
    fsSync.symlinkSync(host, shared);
  }
  return home;
};

/** Make `home` a home holding the host's Claude Code login. Its settings let another
 *  process's message straight in, as Leaf's wake is, which a headless child that
 *  bypasses permissions otherwise drops. */
export const claudeHome = Effect.fn("sandbox.claudeHome")(function* (home: string) {
  const claudeDir = path.join(keychainHome(home), ".claude");
  fsSync.mkdirSync(claudeDir, { recursive: true });
  fsSync.writeFileSync(
    path.join(claudeDir, "settings.json"),
    '{"crossSessionInbound": "accept"}',
  );
  const host = yield* hostHome("CLAUDE_CONFIG_DIR", ".claude");
  const credentials = path.join(host, ".credentials.json");
  if (fsSync.existsSync(credentials)) {
    fsSync.copyFileSync(credentials, path.join(claudeDir, ".credentials.json"));
  }
  return home;
});

export const claudeEnvironment = (
  home: string,
  extra: Readonly<Record<string, string | undefined>> = {},
): Record<string, string> =>
  armEnvironment({
    HOME: home,
    CLAUDE_CODE_DISABLE_AUTO_MEMORY: "1",
    CLAUDE_CONFIG_DIR: undefined,
    ...extra,
  });

/** Make `home` a `CODEX_HOME` with the host's login and `config` alone. The login is a
 *  link, since a child refreshing a copy would leave the host's refresh token stale. */
export const codexHome = Effect.fn("sandbox.codexHome")(function* (
  home: string,
  config = "",
) {
  fsSync.mkdirSync(home, { recursive: true, mode: 0o700 });
  const authPath = path.join(yield* hostHome("CODEX_HOME", ".codex"), "auth.json");
  if (fsSync.existsSync(authPath)) {
    fsSync.symlinkSync(fsSync.realpathSync(authPath), path.join(home, "auth.json"));
  }
  fsSync.writeFileSync(path.join(home, "config.toml"), config);
  return home;
});

/** Make `home` a Pi home that runs on the host's Codex login. */
export const piHome = Effect.fn("sandbox.piHome")(function* (home: string) {
  const authPath = path.join(yield* hostHome("CODEX_HOME", ".codex"), "auth.json");
  const { tokens } = yield* tryUser(
    () =>
      JSON.parse(fsSync.readFileSync(authPath, "utf8")) as {
        readonly tokens: {
          readonly access_token: string;
          readonly account_id: string;
        };
      },
  );
  const payload = tokens.access_token.split(".")[1] ?? "";
  const claims = JSON.parse(Buffer.from(payload, "base64url").toString("utf8")) as {
    readonly exp: number;
  };
  if (claims.exp - (yield* clockS) < 3600) {
    return yield* userError(
      "The Codex login expires within the hour; run `codex` once to refresh it.",
    );
  }
  fsSync.mkdirSync(home, { recursive: true, mode: 0o700 });
  fsSync.writeFileSync(
    path.join(home, "auth.json"),
    JSON.stringify({
      "openai-codex": {
        type: "oauth",
        access: tokens.access_token,
        refresh: "",
        expires: claims.exp * 1000,
        accountId: tokens.account_id,
      },
    }),
    { mode: 0o600 },
  );
  return home;
});

interface Install {
  readonly cwd: string;
  readonly env: Readonly<Record<string, string>>;
  readonly logPath: string;
}

const runLogged = Effect.fnUntraced(function* (
  { cwd, env, logPath }: Install,
  command: string,
  ...args: ReadonlyArray<string>
) {
  const { stdout, stderr, exitCode } = yield* runProcess(command, args, { cwd, env });
  fsSync.appendFileSync(logPath, stdout + stderr);
  yield* checkFlag(
    exitCode === 0,
    `${command} ${args.join(" ")} exited ${exitCode}:\n${stdout}${stderr}`,
  );
  return stdout;
});

/** Install `payload` through Codex's marketplace commands, and return its directory. Its
 *  launcher runs once here, before any hook's deadline starts, on this machine's Bun
 *  where the task has none. */
export const installCodexPlugin = Effect.fn("sandbox.installCodexPlugin")(function* (
  codexExe: string,
  payload: string,
  cwd: string,
  env: Readonly<Record<string, string>>,
  logPath: string,
) {
  const install = { cwd, env, logPath };
  yield* runLogged(
    install,
    ...([codexExe, "plugin", "marketplace", "add", payload, "--json"] as const),
  );
  const added = yield* runLogged(
    install,
    ...([codexExe, "plugin", "add", "leaf@leaf", "--json"] as const),
  );
  const { installedPath } = JSON.parse(added) as { readonly installedPath: string };
  const PATH = [env["PATH"], path.dirname(bunExecutable())].join(path.delimiter);
  yield* runLogged(
    { ...install, env: { ...env, PATH } },
    path.join(installedPath, "bin", "leaf"),
    "--root",
  );
  return installedPath;
});

/** Where `agy plugin install` puts Leaf under `home`. */
export const antigravityPlugin = (home: string): string =>
  path.join(home, ".gemini", "config", "plugins", "leaf");

/** Install `payload` into the Antigravity home `env` names, and return its directory. */
export const installAntigravityPlugin = Effect.fn("sandbox.installAntigravityPlugin")(
  function* (agyExe: string, payload: string, install: Install) {
    yield* runLogged(install, agyExe, "plugin", "install", payload);
    const installed = antigravityPlugin(install.env["HOME"]!);
    yield* runLogged(install, path.join(installed, "bin", "leaf"), "--root");
    return installed;
  },
);

// ============================================================================
// Processes a child leaves behind
// ============================================================================

export const sendSignal = (pid: number, signal: NodeJS.Signals | 0): boolean => {
  try {
    process.kill(pid, signal);
    return true;
  } catch {
    return false;
  }
};

/** Every process on the machine, with its parent and command line. */
export const listProcesses = runProcess("ps", ["-ww", "-eo", "pid=,ppid=,args="]).pipe(
  Effect.map(({ stdout }) =>
    [...stdout.matchAll(/^\s*(\d+)\s+(\d+)\s+(.*)$/gm)].map(
      ([, pid, parent, args]) => ({
        pid: Number(pid),
        parent: Number(parent),
        args: args!,
      }),
    ),
  ),
  Effect.orElseSucceed(() => []),
);

/** Parse `ps axeww -o pid=,args=` output for processes whose env `HOME`/`XDG_STATE_HOME` lies under `root`. */
export const leftRunningPidsFromPs = (psOutput: string, root: string) =>
  psOutput.split("\n").flatMap((line) => {
    const [, pid, command, rest] = /^\s*(\d+)\s+(\S+)(.*)$/.exec(line) ?? [];
    if (pid === undefined) return [];
    // Ignore `-e HOME=<root>` / `-e XDG_STATE_HOME=<root>` passed on a command
    // line (e.g. the shared `tmux` server's `new-session -e HOME=...` args).
    const homes = rest!.matchAll(/(?<!(?:^|\s)-e)\s(?:HOME|XDG_STATE_HOME)=(\S+)/g);
    return [...homes].some(([, home]) => isUnder(home!, root))
      ? [{ pid: Number(pid), name: path.basename(command!) }]
      : [];
  });

const leftRunningPidsFromProc = (root: string) =>
  fsSync.readdirSync("/proc").flatMap((entry) => {
    if (!/^\d+$/.test(entry)) return [];
    try {
      const environ = fsSync.readFileSync(`/proc/${entry}/environ`, "utf8");
      const homes = environ
        .split("\0")
        .flatMap((line) => /^(?:HOME|XDG_STATE_HOME)=(.+)$/s.exec(line)?.[1] ?? []);
      if (!homes.some((home) => isUnder(home, root))) return [];
      const name = fsSync.readFileSync(`/proc/${entry}/comm`, "utf8").trim();
      return [{ pid: Number(entry), name }];
    } catch {
      return []; // It exited, or belongs to another user.
    }
  });

/** Find and stop processes whose `HOME` or `XDG_STATE_HOME` lies under `root`. */
export const stopLeftRunning = Effect.fn("sandbox.stopLeftRunning")(function* (
  root: string,
) {
  const found =
    process.platform === "linux"
      ? leftRunningPidsFromProc(root)
      : leftRunningPidsFromPs(
          (yield* runProcess("ps", ["axeww", "-o", "pid=,args="])).stdout,
          root,
        );
  const signalled = found.filter(
    ({ pid }) => pid !== process.pid && sendSignal(pid, "SIGTERM"),
  );
  yield* holdsWithin(
    Effect.sync(() => !signalled.some(({ pid }) => sendSignal(pid, 0))),
    10,
    Effect.sleep("100 millis"),
  );
  for (const { pid } of signalled) sendSignal(pid, "SIGKILL");
  return signalled.map(({ pid, name }) => `${name} (pid ${pid})`);
});

// ============================================================================
// Scratch workspaces
// ============================================================================

/** The home beside the workspace `cwd`. */
export const childHome = (cwd: string): string => `${cwd}-home`;

/** The child's `XDG_STATE_HOME`, where its home puts one by default, so that a path the
 *  skill writes out (`~/.local/state/leaf/pages/`) is where Leaf keeps its pages. */
export const childState = (cwd: string): string =>
  path.join(childHome(cwd), ".local", "state");

/** The child's private `TMPDIR`, and zsh's, in its workspace. */
export const privateTemporary = (cwd: string) => {
  const temporary = path.join(cwd, "tmp");
  fsSync.mkdirSync(temporary, { recursive: true });
  return { TMPDIR: temporary, TMPPREFIX: path.join(temporary, "zsh") };
};

/** A workspace and the home beside it, until the scope closes. Whatever still runs under
 *  them then is stopped before they are deleted. */
export const scratch = Effect.gen(function* () {
  const fs = yield* FileSystem.FileSystem;
  const root = yield* fs.makeTempDirectoryScoped({ prefix: "leaf-eval-" }).pipe(
    Effect.flatMap((made) => fs.realPath(made)),
    Effect.mapError(asUserError),
  );
  yield* Effect.addFinalizer(() => stopLeftRunning(root).pipe(Effect.ignore));
  const cwd = path.join(root, "cwd");
  fsSync.mkdirSync(cwd);
  fsSync.mkdirSync(childHome(cwd), { mode: 0o700 });
  return cwd;
});

// ============================================================================
// Operating-system sandboxes
// ============================================================================

/** Where the host's harnesses keep installed plugins and rules: a child that guessed a
 *  path there would read them in place of the ones it was given. */
const hostPlugins = Effect.gen(function* () {
  const antigravity = path.join(accountHomeDir(), ".gemini", "config");
  return [
    path.join(yield* hostHome("CODEX_HOME", ".codex"), "plugins"),
    path.join(yield* hostHome("CLAUDE_CONFIG_DIR", ".claude"), "plugins"),
    path.join(antigravity, "plugins"),
    path.join(antigravity, "rules"),
  ];
});

/**
 * The Seatbelt profile a child authors in on macOS.
 *
 * Reads and writes under `/tmp` are refused but for the child's `owned` directories and
 * the harnesses' own files there: Claude Code's per-user directory, each shell's cwd
 * file and socket, zsh's here-documents, and Codex's sockets and locks. Metadata stays
 * readable, since runtimes walk directories. The host's `plugins` can't be read or
 * written, and nothing in `hidden` can be read, written or run. A signal reaches only
 * processes in the same sandbox, so an author closing its browser can't close another
 * sample's. A child with no keychain can't ask the user to make one.
 */
export const authoringSandbox = (
  owned: ReadonlyArray<string>,
  plugins: ReadonlyArray<string>,
  uid: number,
  hidden: ReadonlyArray<string> = [],
): string => {
  const names =
    `claude-${uid}(/|$)|claude-[0-9a-f]+-cwd$|cc-socks(/|$)|zsh[^/]+$` +
    `|leaf-codex-[^/]+(/|$)|codex-daemon-${uid}(/|$)`;
  const rule = (action: string, target: string) =>
    `(${action} file-read-data file-write* ${target})`;
  const subpath = (directory: string) =>
    `(subpath ${JSON.stringify(resolvePath(directory))})`;
  return [
    "(version 1)",
    "(allow default)",
    '(deny authorization-right-obtain (right-name "system.keychain.create.loginkc"))',
    "(deny signal)",
    "(allow signal (target same-sandbox))",
    rule("deny", '(subpath "/private/tmp")'),
    rule("allow", `(regex #"^/private/tmp/(${names})")`),
    ...plugins.map((directory) => rule("deny", subpath(directory))),
    ...hidden.map(
      (directory) =>
        `(deny file-read* file-write* process-exec* ${subpath(directory)})`,
    ),
    // Spotlight would still name what is there.
    ...(hidden.length > 0
      ? ['(deny mach-lookup (global-name "com.apple.metadata.mds"))']
      : []),
    ...owned.map((directory) => rule("allow", subpath(directory))),
    "",
  ].join("\n");
};

/** The command prefix that runs a child owning `owned`, and kept from `hidden`, under
 *  `authoringSandbox`, or `null` where the host has no Seatbelt. */
export const seatbelt = Effect.fnUntraced(function* (
  owned: ReadonlyArray<string>,
  hidden: ReadonlyArray<string> = [],
) {
  const executable = yield* which("sandbox-exec");
  if (executable === undefined) return null;
  const profile = authoringSandbox(
    owned,
    yield* hostPlugins,
    process.getuid!(),
    hidden,
  );
  return [executable, "-p", profile];
});

/** What a child under `authoringSandbox` is told of it. */
export const authoringSandboxInstructions = (cwd: string): string =>
  `Writable scratch directory: \`${path.join(cwd, "tmp")}\` (\`$TMPDIR\`).\n` +
  "An outer process sandbox rejects arbitrary reads and writes under shared `/tmp`.\n";

/** `executable`, or on macOS a launcher in `home` that runs it under `authoringSandbox`,
 *  for a caller that takes a program and not an argument prefix. */
export const privateProgram = Effect.fnUntraced(function* (
  executable: string,
  home: string,
  owned: ReadonlyArray<string>,
  hidden: ReadonlyArray<string> = [],
) {
  const prefix = yield* seatbelt([home, ...owned], hidden);
  if (prefix === null) return executable;
  const launcher = path.join(home, `${path.basename(executable)}-private-tmp`);
  const command = [...prefix, executable].map(shellQuote).join(" ");
  fsSync.writeFileSync(launcher, `#!/bin/sh\nexec ${command} "$@"\n`, { mode: 0o700 });
  return launcher;
});

/** A headless Chrome that starts inside `authoringSandbox`, where macOS refuses the
 *  Seatbelt sandbox Chromium would nest in it. */
export const sandboxedBrowser = Effect.fnUntraced(function* (
  executable: string,
  home: string,
) {
  if ((yield* which("sandbox-exec")) === undefined) return executable;
  const launcher = path.join(home, "headless-chrome");
  fsSync.writeFileSync(
    launcher,
    `#!/bin/sh\nexec ${shellQuote(executable)} --no-sandbox "$@"\n`,
    { mode: 0o700 },
  );
  return launcher;
});

/** The Bubblewrap prefix that gives a child its own `/tmp`, empty but for `owned`, and
 *  empties each of `plugins`. `bwrap` passes no signal on, so a child under it can be
 *  killed but not asked to shut down. */
export const bubblewrap = (
  owned: ReadonlyArray<string>,
  plugins: ReadonlyArray<string>,
): ReadonlyArray<string> => [
  ...["bwrap", "--die-with-parent", "--dev-bind", "/", "/"],
  ...["/tmp", ...plugins].flatMap((directory) => ["--tmpfs", resolvePath(directory)]),
  ...owned.flatMap((directory) => {
    const resolved = resolvePath(directory);
    return ["--bind", resolved, resolved];
  }),
  "--",
];

/** `bubblewrap` over the host's installed plugins, or nothing where it isn't installed. */
export const linuxSandbox = Effect.fnUntraced(function* (owned: ReadonlyArray<string>) {
  if ((yield* which("bwrap")) === undefined) return [];
  const plugins = yield* hostPlugins;
  return bubblewrap(
    owned,
    plugins.filter((directory) => fsSync.existsSync(directory)),
  );
});
