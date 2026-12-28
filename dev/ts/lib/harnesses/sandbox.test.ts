import { spawn, spawnSync } from "node:child_process";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { BunServices } from "@effect/platform-bun";
import { ConfigProvider, Effect } from "effect";
import { afterEach, describe, expect, it } from "vitest";
import { REPO_ROOT } from "../repo.ts";
import { armEnvironment } from "./environment.ts";
import {
  authoringSandbox,
  authoringSandboxInstructions,
  bubblewrap,
  childHome,
  childState,
  linuxSandbox,
  privateProgram,
  sandboxedBrowser,
  scratch,
  sendSignal,
} from "./sandbox.ts";

const made: Array<string> = [];
const tempDir = (): string => {
  const dir = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "leaf-sandbox-")));
  made.push(dir);
  return dir;
};
afterEach(() => {
  for (const dir of made.splice(0)) fs.rmSync(dir, { recursive: true, force: true });
});

const run = <A, E>(
  effect: Effect.Effect<A, E, BunServices.BunServices>,
  env?: Record<string, string>,
): Promise<A> =>
  Effect.runPromise(
    (env === undefined
      ? effect
      : effect.pipe(
          Effect.provide(ConfigProvider.layer(ConfigProvider.fromEnvRecord(env))),
        )
    ).pipe(Effect.provide(BunServices.layer)),
  );

/** A `PATH` whose `sandbox-exec` runs what it wraps, as macOS's does. */
const withSeatbelt = (): string => {
  const bin = tempDir();
  fs.writeFileSync(
    path.join(bin, "sandbox-exec"),
    '#!/bin/sh\n[ "$1" = -p ] || exit 9\nprintf "%s" "$2" > "$PROFILE"\nshift 2\nexec "$@"\n',
    { mode: 0o755 },
  );
  return bin;
};

describe("Seatbelt", () => {
  it("refuses shared /tmp and the host's plugins, then allows the child's own", () => {
    const owned = tempDir();
    const profile = authoringSandbox([owned, "/no/such/dir"], ["/host/plugins"], 501);
    const lines = profile.split("\n");
    expect(lines.slice(0, 2)).toEqual(["(version 1)", "(allow default)"]);
    expect(lines).toContain("(allow signal (target same-sandbox))");
    const at = (rule: string) => {
      const index = lines.indexOf(rule);
      expect(index, rule).toBeGreaterThan(0);
      return index;
    };
    // Seatbelt takes the last rule that matches.
    const shared = at('(deny file-read-data file-write* (subpath "/private/tmp"))');
    const plugins = at('(deny file-read-data file-write* (subpath "/host/plugins"))');
    const own = at(`(allow file-read-data file-write* (subpath "${owned}"))`);
    expect(shared).toBeLessThan(plugins);
    expect(plugins).toBeLessThan(own);
    at('(allow file-read-data file-write* (subpath "/no/such/dir"))');
    const names = new RegExp(/\(regex #"(.*)"\)/.exec(profile)![1]!);
    expect(names.test("/private/tmp/claude-501/x")).toBe(true);
    expect(names.test("/private/tmp/leaf-codex-ab12/app-server.sock")).toBe(true);
    expect(names.test("/private/tmp/claude-502/x")).toBe(false);
    expect(names.test("/private/tmp/chk.py")).toBe(false);
  });

  it("keeps a child from the hidden directories, before it allows the child's own", () => {
    const owned = tempDir();
    const lines = authoringSandbox([owned], ["/host/plugins"], 501, [
      "/no/such/brew",
    ]).split("\n");
    const hidden = lines.indexOf(
      '(deny file-read* file-write* process-exec* (subpath "/no/such/brew"))',
    );
    expect(hidden).toBeGreaterThan(0);
    expect(hidden).toBeLessThan(
      lines.indexOf(`(allow file-read-data file-write* (subpath "${owned}"))`),
    );
    const spotlight = '(deny mach-lookup (global-name "com.apple.metadata.mds"))';
    expect(lines).toContain(spotlight);
    expect(authoringSandbox([owned], [], 501)).not.toContain("mach-lookup");
  });

  it("wraps a program in a launcher that passes its arguments through", async () => {
    const home = tempDir();
    const bin = withSeatbelt();
    const seen = path.join(home, "profile");
    const launcher = await run(
      privateProgram("/bin/echo", home, ["/owned"], ["/kept/out"]),
      { PATH: bin },
    );
    expect(path.dirname(launcher)).toBe(home);
    const ran = spawnSync(launcher, ["a b", "$HOME"], {
      encoding: "utf8",
      env: { PROFILE: seen, PATH: "/usr/bin:/bin" },
    });
    expect(ran.stdout).toBe("a b $HOME\n");
    const profile = fs.readFileSync(seen, "utf8");
    expect(profile).toContain(`(subpath "${home}")`);
    expect(profile).toContain('process-exec* (subpath "/kept/out")');
    const browser = await run(sandboxedBrowser("/bin/echo", home), { PATH: bin });
    expect(spawnSync(browser, ["--headless"], { encoding: "utf8" }).stdout).toBe(
      "--no-sandbox --headless\n",
    );
  });

  it("runs a program as it is where the host has no Seatbelt", async () => {
    const PATH = tempDir();
    expect(await run(privateProgram("/bin/echo", PATH, []), { PATH })).toBe(
      "/bin/echo",
    );
    expect(await run(sandboxedBrowser("/bin/echo", PATH), { PATH })).toBe("/bin/echo");
  });
});

it("gives Codex's copy of Leaf the user's cache directory", () => {
  // Codex starts a plugin's server with only the variables its manifest names.
  const manifest = JSON.parse(
    fs.readFileSync(path.join(REPO_ROOT, ".codex-plugin", "plugin.json"), "utf8"),
  ) as { mcpServers: { leaf: { env_vars: Array<string> } } };
  const child = armEnvironment({}, { base: { XDG_CACHE_HOME: "/the/cache" } });
  const forwarded = manifest.mcpServers.leaf.env_vars.map((name) => [
    name,
    child[name],
  ]);
  expect(forwarded).toContainEqual(["XDG_CACHE_HOME", "/the/cache"]);
});

describe("Bubblewrap", () => {
  it("empties /tmp and the plugins before it binds what the child owns", () => {
    const [owned, plugins] = [tempDir(), tempDir()];
    expect(bubblewrap([owned], [plugins])).toEqual([
      ...["bwrap", "--die-with-parent", "--dev-bind", "/", "/"],
      ...["--tmpfs", fs.realpathSync("/tmp"), "--tmpfs", plugins],
      ...["--bind", owned, owned, "--"],
    ]);
  });

  it.skipIf(Bun.which("bwrap") === null)(
    "keeps a child out of /tmp and the host's plugins, and in its workspace",
    async () => {
      const [owned, other, codex] = [tempDir(), tempDir(), tempDir()];
      fs.mkdirSync(path.join(codex, "plugins"));
      fs.writeFileSync(path.join(codex, "plugins", "leaf"), "");
      fs.writeFileSync(path.join(other, "sample"), "");
      const [command, ...args] = await run(linuxSandbox([owned]), {
        PATH: Bun.env["PATH"]!,
        CODEX_HOME: codex,
      });
      const look = `find ${other} ${codex}/plugins -type f`;
      const script = `touch ${owned}/made; ${look} 2>/dev/null`;
      const ran = spawnSync(command!, [...args, "sh", "-c", script], {
        encoding: "utf8",
      });
      expect(ran.stdout).toBe("");
      expect(fs.existsSync(path.join(owned, "made"))).toBe(true);
    },
  );

  it("adds nothing where it isn't installed", async () => {
    expect(await run(linuxSandbox(["/x"]), { PATH: tempDir() })).toEqual([]);
  });
});

it("keeps a child's home beside its workspace, and stops what it left running", async () => {
  let pid = 0;
  let root = "";
  await run(
    Effect.scoped(
      Effect.gen(function* () {
        const cwd = yield* scratch;
        root = path.dirname(cwd);
        const home = childHome(cwd);
        expect(path.dirname(home)).toBe(root);
        expect(childState(cwd)).toBe(path.join(home, ".local", "state"));
        expect(fs.statSync(home).mode & 0o777).toBe(0o700);
        expect(authoringSandboxInstructions(cwd)).toContain(path.join(cwd, "tmp"));
        const left = spawn(
          process.execPath,
          ["-e", "console.log('up'); await Bun.sleep(30_000)"],
          { env: { HOME: home }, stdio: ["ignore", "pipe", "ignore"] },
        );
        pid = left.pid!;
        yield* Effect.promise(
          () => new Promise((resolve) => left.stdout.once("data", resolve)),
        );
      }),
    ),
  );
  expect(sendSignal(pid, 0)).toBe(false);
  expect(fs.existsSync(root)).toBe(false);
});
