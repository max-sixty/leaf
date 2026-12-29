/**
 * `dev/leaf-dev setup` coordinates concurrent setups around the installers it runs.
 *
 * Each test runs the real launcher in copied checkouts with no `node_modules`, as a fresh
 * clone has none. Stand-ins on `PATH` replace only the installers, and write what they
 * do, in order, to one log.
 */
import { type ChildProcess, execFileSync, spawn } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { REPO_ROOT } from "../lib/repo.ts";
import { parseOsReleaseCodename } from "./setup.ts";

const LINUX = process.platform === "linux";
const INSTALLERS = [
  "pnpm",
  ...(LINUX ? ["libraries", "fonts"] : []),
  "browsers",
] as const;
// Separates a process that never states its fact from one a loaded machine is slow to run.
const STATED_TIMEOUT = 120_000;
const HOLDS_MODULES = /Waiting for the setup that holds .*\/node_modules\.lock/;
const HOLDS_BROWSERS = /Waiting for the setup that holds .*\/browsers\.lock/;
const HOLDS_BUN = /Waiting for the setup that holds .*\/bun\.lock/;

// A stand-in says when it starts and finishes. The one a setup names in `HOLD` stops
// between the two for as long as that setup's `release` pipe stands.
const INSTALLER = `#!/bin/sh
case " $* " in
*" install-deps "*) key=libraries ;;
*" playwright "*) key=browsers ;;
*" fonts-dejavu "*) key=fonts ;;
*) key=\${0##*/} ;;
esac
for last; do :; done
echo "$NAME $key started" >>"$LOG"
[ "$HOLD" = "$key" ] && [ -p "$RELEASE" ] && read -r _ <"$RELEASE"
case " $* " in
*" install --dry-run "*) echo "Install location:    $HOME/browsers/chromium-1" ;;
*" --version "*) echo "Version 1.66.0" ;;
*"bun.sh/install"*) echo 'mkdir -p "$HOME/.bun/bin" && cp "$NEW_BUN" "$HOME/.bun/bin/bun"' ;;
esac
echo "$NAME $key finished" >>"$LOG"
[ "$FAIL" = "$key" ] || [ "$FAIL" = "$last" ] && exit 17
exit 0
`;

const writeBun = (target: string, version: string): void => {
  fs.mkdirSync(path.dirname(target), { recursive: true });
  fs.writeFileSync(
    target,
    `#!/bin/sh\n[ "$*" = --version ] && echo ${version} && exit\nexec '${process.execPath}' "$@"\n`,
    { mode: 0o755 },
  );
};

let dir: string;
let running: Array<{
  child: ChildProcess;
  ended: Promise<number | null>;
  release: string;
}>;
const at = (...parts: ReadonlyArray<string>) => path.join(dir, ...parts);
const homeBun = () => at("home", ".bun", "bin", "bun");
const bunLock = () => at("state", "leaf", "bun.lock");

const log = (): ReadonlyArray<string> =>
  fs.readFileSync(at("log"), "utf8").split("\n").filter(Boolean);
const finishedBy = (name: string) =>
  log().flatMap((line) => {
    const [who, key, what] = line.split(" ");
    return who === name && what === "finished" ? [key] : [];
  });

beforeEach(() => {
  dir = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "leaf-setup-")));
  running = [];
  fs.writeFileSync(at("log"), "");
  fs.mkdirSync(at("tools"));
  for (const tool of ["pnpm", "sudo", "apt-get", "git", "curl"])
    fs.writeFileSync(at("tools", tool), INSTALLER, { mode: 0o755 });
  fs.writeFileSync(
    at("tools", "dpkg-query"),
    '#!/bin/sh\n[ "${DPKG_INSTALLED:-0}" = 1 ] && printf "install ok installed\\ninstall ok installed\\n" && exit 0\nexit 1\n',
    { mode: 0o755 },
  );
  writeBun(homeBun(), "1.5.0");
  writeBun(at("new-bun"), "1.5.0");
  // Assets the machine's cache already holds, so setup fetches none.
  fs.mkdirSync(at("cache", "leaf-dev", "leaf-assets", "media"), { recursive: true });
});
afterEach(async () => {
  for (const { child, ended, release } of running) {
    child.kill();
    // A held installer outlives a setup that ran it through a shell. Without a reader the
    // pipe refuses to open, since nothing is held.
    try {
      fs.closeSync(
        fs.openSync(release, fs.constants.O_WRONLY | fs.constants.O_NONBLOCK),
      );
    } catch {
      // Pipe had no waiting reader.
    }
    await ended;
  }
  fs.rmSync(dir, { recursive: true, force: true });
});

const makeCheckout = (name: string, revision: string): string => {
  const root = at(name);
  if (!fs.existsSync(root)) {
    for (const part of ["bin", "browser", "dev", "packages", "server"])
      fs.cpSync(path.join(REPO_ROOT, part), path.join(root, part), { recursive: true });
    fs.mkdirSync(path.join(root, ".config"));
    fs.writeFileSync(
      path.join(root, ".config", "leaf-assets.json"),
      JSON.stringify({ repository: "max-sixty/leaf-assets", revision }),
    );
  }
  return root;
};

const setup = (
  name: string,
  {
    checkout = "checkout",
    revision = "media",
    hold = "",
    fail = "",
    dpkgInstalled = false,
  } = {},
) => {
  const release = at(`${name}.release`);
  execFileSync("mkfifo", [release]);
  let output = "";
  const child = spawn(
    path.join(makeCheckout(checkout, revision), "dev", "leaf-dev"),
    ["setup"],
    {
      env: {
        PATH: `${at("tools")}:/usr/bin:/bin`,
        HOME: at("home"),
        XDG_STATE_HOME: at("state"),
        XDG_CACHE_HOME: at("cache"),
        // Port 9 answers nothing, so no download reaches the network.
        https_proxy: "http://127.0.0.1:9",
        LOG: at("log"),
        NEW_BUN: at("new-bun"),
        NAME: name,
        HOLD: hold,
        FAIL: fail,
        RELEASE: release,
        ...(dpkgInstalled ? { DPKG_INSTALLED: "1" } : {}),
      },
      stdio: ["ignore", "pipe", "pipe"],
    },
  );
  for (const stream of [child.stdout, child.stderr])
    stream.on("data", (chunk) => (output += chunk));
  const ended = new Promise<number | null>((resolve) => child.on("close", resolve));
  running.push({ child, ended, release });
  const reaches = (check: () => void) =>
    Promise.race([
      vi.waitFor(check, { timeout: STATED_TIMEOUT }),
      ended.then(() => {
        expect(check, output).not.toThrow();
      }),
    ]);
  return {
    /** Wait for the held installer to start. */
    entered: () => reaches(() => expect(log()).toContain(`${name} ${hold} started`)),
    says: (pattern: RegExp) => reaches(() => expect(output).toMatch(pattern)),
    /** Let the held installer, and any it holds after it, finish. */
    release: async () => {
      const pipe = await fs.promises.open(release, "w");
      fs.rmSync(release);
      await pipe.close();
    },
    running: () => child.exitCode === null,
    completes: async () => {
      expect(await ended, output).toBe(0);
      return output;
    },
    refuses: async () => {
      expect(await ended, output).not.toBe(0);
      return output;
    },
  };
};

const expectAllInstalled = (name: string): void =>
  expect(finishedBy(name)).toEqual(expect.arrayContaining([...INSTALLERS]));

describe("concurrent setups", () => {
  it("a foreground setup waits for the background install of its checkout", async () => {
    const background = setup("background", { hold: "pnpm" });
    await background.entered();
    const foreground = setup("foreground");
    await foreground.says(HOLDS_MODULES);
    await background.release();
    await background.completes();
    await foreground.completes();
    expect(log().indexOf("foreground pnpm started")).toBeGreaterThan(
      log().indexOf("background pnpm finished"),
    );
    expectAllInstalled("foreground");
  });

  it.each(["pnpm", "git"])(
    "a held %s holds no other checkout's setup",
    async (hold) => {
      const installing = setup("installing", { revision: "absent", hold });
      await installing.entered();
      await setup("ready", { checkout: "other" }).completes();
      expect(installing.running()).toBe(true);
    },
  );

  it("a setup waits out another checkout's browser install", async () => {
    const installing = setup("installing", { hold: "browsers" });
    await installing.entered();
    const waiting = setup("waiting", { checkout: "other" });
    await waiting.says(HOLDS_BROWSERS);
    await installing.release();
    await installing.completes();
    await waiting.completes();
    const first = log().findIndex((line) =>
      /^waiting (libraries|fonts|browsers)/.test(line),
    );
    expect(first).toBeGreaterThan(log().lastIndexOf("installing browsers finished"));
    expectAllInstalled("waiting");
  });
});

describe("an installer that fails", () => {
  it("leaves the other browsers installed and names the one missing", async () => {
    const output = await setup("refused", { fail: "chromium" }).refuses();
    if (LINUX) expect(output).toContain("container image didn't serve");
    expect(output).toContain("could not install chromium.");
    for (const browser of ["webkit", "firefox", "chrome"])
      expect(output).toContain(`pnpm exec playwright install --no-remove ${browser}\n`);
    expectAllInstalled("refused");
  });

  it.each(INSTALLERS.filter((key) => key !== "browsers"))(
    "%s ends setup and leaves the next one free to run",
    async (fail) => {
      expect(await setup("failed", { fail }).refuses()).toContain(
        "exited with status 17",
      );
      await setup("retry").completes();
      expectAllInstalled("retry");
    },
  );
});

describe("Bun", () => {
  const downloads = () => log().filter((line) => line.endsWith("curl started"));

  it("is left alone where Leaf accepts it", async () => {
    await setup("accepted").completes();
    expect(downloads()).toEqual([]);
    expect(fs.existsSync(bunLock())).toBe(false);
  });

  it.each([undefined, "1.4.5"])("is installed over %s", async (version) => {
    if (version === undefined) fs.rmSync(homeBun());
    else writeBun(homeBun(), version);
    await setup("fresh").completes();
    expect(downloads()).toHaveLength(1);
    expectAllInstalled("fresh");
  });

  it("is installed once by two setups that both need it", async () => {
    writeBun(homeBun(), "1.4.5");
    const first = setup("first", { hold: "curl" });
    await first.entered();
    const second = setup("second", { checkout: "other" });
    await second.says(HOLDS_BUN);
    await first.release();
    await first.completes();
    await second.completes();
    expect(downloads()).toEqual(["first curl started"]);
  });

  it("that could not be installed ends setup, saying what Leaf needs", async () => {
    fs.writeFileSync(at("tools", "curl"), "#!/bin/sh\nexit 22\n");
    writeBun(homeBun(), "1.4.5");
    expect(await setup("old").refuses()).toMatch(/1\.5\.0.*1\.4\.5/);
    fs.rmSync(homeBun());
    expect(await setup("none").refuses()).toMatch(/Leaf needs Bun 1\.5\.0 or later/);
  });

  it("upgrades an older Bun without executing it on TypeScript, and refuses setup --help", async () => {
    // Simulates Bun 1.2, which cannot load TypeScript/vendor modules at all.
    fs.mkdirSync(path.dirname(homeBun()), { recursive: true });
    fs.writeFileSync(
      homeBun(),
      '#!/bin/sh\n[ "$*" = --version ] && echo 1.2.0 && exit 0\necho "Cannot find module @effect/platform-bun" >&2\nexit 1\n',
      { mode: 0o755 },
    );
    const root = makeCheckout("checkout", "media");
    const help = spawn(path.join(root, "dev", "leaf-dev"), ["setup", "--help"], {
      env: {
        PATH: `${at("tools")}:/usr/bin:/bin`,
        HOME: at("home"),
        XDG_STATE_HOME: at("state"),
        LOG: at("log"),
        NAME: "help",
      },
      stdio: ["ignore", "pipe", "pipe"],
    });
    let helpStderr = "";
    help.stderr.on("data", (chunk) => (helpStderr += chunk));
    expect(
      await new Promise<number | null>((resolve) => help.on("close", resolve)),
    ).toBe(127);
    expect(helpStderr).toMatch(/1\.5\.0.*1\.2\.0/);
    expect(downloads()).toEqual([]);

    await setup("upgrade-1.2").completes();
    expect(downloads()).toEqual(["upgrade-1.2 curl started"]);
    expectAllInstalled("upgrade-1.2");
  });

  it("prefers a newer Bun on PATH over an older ~/.bun/bin/bun", async () => {
    writeBun(homeBun(), "1.4.5");
    writeBun(at("tools", "bun"), "1.5.0");
    await setup("path-bun").completes();
    expect(downloads()).toEqual([]);
    expect(fs.existsSync(bunLock())).toBe(false);

    // Non-setup commands fail fast when only an older Bun is present.
    fs.rmSync(at("tools", "bun"));
    const root = makeCheckout("checkout", "media");
    const run = spawn(path.join(root, "dev", "leaf-dev"), ["--help"], {
      env: {
        PATH: `${at("tools")}:/usr/bin:/bin`,
        HOME: at("home"),
        XDG_STATE_HOME: at("state"),
      },
      stdio: ["ignore", "pipe", "pipe"],
    });
    let stderr = "";
    run.stderr.on("data", (chunk) => (stderr += chunk));
    const code = await new Promise<number | null>((resolve) =>
      run.on("close", resolve),
    );
    expect(code).toBe(127);
    expect(stderr).toMatch(/1\.5\.0.*1\.4\.5/);
  });

  if (LINUX) {
    it("skips apt-get when fonts-dejavu and bubblewrap are already installed", async () => {
      await setup("present", { dpkgInstalled: true }).completes();
      expect(finishedBy("present")).not.toContain("fonts");
    });
  }
});

describe("parseOsReleaseCodename", () => {
  it("reads bare and quoted VERSION_CODENAME values", () => {
    expect(parseOsReleaseCodename("ID=ubuntu\nVERSION_CODENAME=noble\n")).toBe("noble");
    expect(parseOsReleaseCodename('VERSION_CODENAME="noble"\n')).toBe("noble");
    expect(parseOsReleaseCodename("VERSION_CODENAME='jammy'\n")).toBe("jammy");
    expect(parseOsReleaseCodename("ID=ubuntu\n")).toBeUndefined();
  });
});
