import { spawn, spawnSync } from "node:child_process";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { DateTime } from "effect";
import { afterEach, describe, expect, it, vi } from "vitest";

const checkout = path.resolve(import.meta.dirname, "../..");
const homes: Array<string> = [];

afterEach(() => {
  for (const home of homes.splice(0)) fs.rmSync(home, { recursive: true, force: true });
});

const copyInto = (root: string) => {
  const parts = [
    ".codex-plugin",
    "bin",
    "browser",
    "hooks",
    "packages",
    "server",
    "skills",
  ];
  for (const part of parts) {
    fs.cpSync(path.join(checkout, part), path.join(root, part), { recursive: true });
  }
  // A pull request's CI has bundled the checkout (`ci.yaml`), and a harness installs it
  // before any bundle.
  const platform = path.join(root, "server/platform");
  fs.rmSync(path.join(platform, "start.js.jsc"), { force: true });
  fs.writeFileSync(path.join(platform, "start.js"), 'import "../main.ts";\n');
};

/** A copy of Leaf as a harness installs it. */
const install = () => {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), "leaf-installed-"));
  homes.push(home);
  const root = path.join(home, "plugins/cache/leaf/leaf/local");
  copyInto(root);
  const run = (args: ReadonlyArray<string>, input = "") =>
    new Promise<{ code: number | null; out: string }>((resolve) => {
      const child = spawn(path.join(root, "bin", "leaf"), args, {
        cwd: home,
        env: { ...process.env, XDG_STATE_HOME: path.join(home, "state") },
      });
      let out = "";
      for (const stream of [child.stdout, child.stderr]) {
        stream.on("data", (chunk: Buffer) => (out += chunk.toString()));
      }
      child.on("close", (code) => resolve({ code, out }));
      child.stdin.end(input);
    });
  const leaf = (...args: ReadonlyArray<string>) => run(args);
  /** The follower Claude Code's session starts with, which builds the bundle. */
  const follow = () =>
    run(
      ["hook", "--harness", "claude-code", "--if-claimed", "--pages"],
      JSON.stringify({ hook_event_name: "Pages", session_id: "s" }),
    );
  return { follow, home, leaf, root, run };
};

const started = (root: string) =>
  fs
    .readdirSync(path.join(root, "server/platform"))
    .filter((name) => name.startsWith("start.js"));
const bundled = (root: string) =>
  (fs.statSync(path.join(root, "server/platform/start.js.jsc"), {
    throwIfNoEntry: false,
  })?.size ?? 0) > 0;
/** Whether a build has begun writing in this copy's folder, or finished. */
const building = (root: string) =>
  fs.existsSync(path.join(root, "server/platform/start.js.tmp")) || bundled(root);
const settled = { timeout: 60_000 };
const listed = { code: 0, out: '{"pages":[]}\n' };
/** The installed files, each with a hash of what it holds. */
const contents = (root: string) =>
  Object.fromEntries(
    fs
      .readdirSync(root, { recursive: true, withFileTypes: true })
      .filter((entry) => entry.isFile())
      .map((entry) => {
        const file = path.join(entry.parentPath, entry.name);
        return [path.relative(root, file), Bun.hash(fs.readFileSync(file)).toString()];
      }),
  );

describe("an installed copy", () => {
  it.each(["codex", "antigravity", "pi"])(
    "is left as it was installed in %s, which may trust only what it holds",
    async (harness) => {
      const { home, leaf, root, run } = install();
      const installed = contents(root);
      const page = path.join(home, "page");

      await run(["mcp"]);
      expect((await leaf("page", "init", page)).code).toBe(0);
      for (const hook_event_name of ["SessionStart", "UserPromptSubmit", "Stop"]) {
        const payload = { cwd: home, hook_event_name, session_id: "s", turn_id: "t" };
        await run(["hook", "--harness", harness], JSON.stringify(payload));
      }
      expect(await leaf("page", "list")).toEqual(listed);

      expect(contents(root)).toEqual(installed);
    },
  );

  it(
    "builds one bundle for several first hooks, and runs it from then on",
    { tags: ["integration"] },
    async () => {
      const { follow, home, leaf, root } = install();

      const first = await Promise.all([0, 1, 2, 3].map(follow));
      expect(first.map(({ code }) => code)).toEqual([0, 0, 0, 0]);
      await vi.waitUntil(() => bundled(root), settled);
      expect(started(root)).toEqual(["start.js", "start.js.jsc"]);
      expect(fs.readdirSync(path.join(root, "dist"))).toEqual(["kernel"]);

      // The bundle goes with its folder, as Codex copies the one it was given.
      fs.renameSync(root, path.join(home, "before"));
      fs.cpSync(path.join(home, "before"), root, { recursive: true });
      fs.rmSync(path.join(home, "before"), { recursive: true });
      fs.writeFileSync(
        path.join(root, "server/main.ts"),
        "throw new Error('from source');",
      );
      expect(await leaf("page", "list")).toEqual(listed);
      const page = path.join(home, "page");
      expect((await leaf("page", "init", page)).code).toBe(0);
      fs.writeFileSync(
        path.join(page, "index.html"),
        "<!doctype html><html lang='en'><head><title>Supper</title></head><body><main><h1>Supper</h1></main></body></html>",
      );
      const { code, out } = await leaf("page", "check", page, "--render");
      expect(out).not.toContain("Failed to load");
      expect(code).toBe(0);
    },
  );

  it("keeps an old version's build out of the version that replaced it", async () => {
    const { follow, home, leaf, root } = install();
    const leafCli = path.join(root, "server/commands/leaf.ts");
    const words = "Build and run interactive pages";
    fs.writeFileSync(
      leafCli,
      fs.readFileSync(leafCli, "utf8").replace(words, "The old version"),
    );
    copyInto(path.join(home, "next"));

    expect((await leaf("--help")).out).toContain("The old version");
    await follow();
    // The hook starts the build in the background, which settles on its folder only when
    // it first writes there. Replacing the folder before then leaves the old copy unbuilt.
    await vi.waitUntil(() => building(root), settled);
    const before = path.join(home, "before");
    fs.renameSync(root, before);
    fs.renameSync(path.join(home, "next"), root);
    expect((await leaf("--help")).out).toContain(words);
    await follow();
    await vi.waitUntil(() => bundled(before) && bundled(root), settled);

    expect((await leaf("--help")).out).toContain(words);
  });

  it("tries once where the build fails, and runs from source", async () => {
    const { follow, leaf, root } = install();
    // Bun makes no bytecode of a script that awaits at its top level.
    fs.appendFileSync(path.join(root, "server/main.ts"), "await 0;\n");

    expect((await follow()).code).toBe(0);
    await vi.waitUntil(() => started(root).includes("start.js.jsc"), settled);

    expect(started(root)).toEqual(["start.js", "start.js.jsc"]);
    expect(bundled(root)).toBe(false);
    expect(await leaf("page", "list")).toEqual(listed);
  });

  it("tries once where the browser files can't be joined", async () => {
    const { follow, leaf, root } = install();
    fs.writeFileSync(path.join(root, "dist"), "");
    const browser = fs.readdirSync(path.join(root, "browser"));

    expect((await follow()).code).toBe(0);
    await vi.waitUntil(() => started(root).includes("start.js.jsc"), settled);

    expect(started(root)).toEqual(["start.js", "start.js.jsc"]);
    expect(fs.readdirSync(path.join(root, "browser"))).toEqual(browser);
    expect(await leaf("page", "list")).toEqual(listed);
  });

  it.skipIf(process.getuid?.() === 0)(
    "runs from source and says nothing where it can't write",
    async () => {
      const { follow, leaf, root } = install();
      const folder = path.join(root, "server/platform");
      fs.chmodSync(folder, 0o555);

      expect((await follow()).code).toBe(0);
      expect(await leaf("page", "list")).toEqual(listed);

      fs.chmodSync(folder, 0o755);
      expect(started(root)).toEqual(["start.js"]);
    },
  );

  it.each([
    [["hook", "--harness", "codex"]],
    [["hook", "--harness", "claude-code", "--if-claimed"]],
    [["hook", "--harness", "claude-code", "--watch"]],
    [["session-end"]],
    [["page", "check", "page", "--render"]],
    [["thread", "reply", "page", "--for", "c1", "--text", "export"]],
  ])("bin/leaf dispatches %j through one bun invocation", (args) => {
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "leaf-shim-"));
    homes.push(tmp);
    const stateLeaf = path.join(tmp, "state", "leaf");
    fs.mkdirSync(stateLeaf, { recursive: true });
    const fakeBun = path.join(tmp, "bun");
    fs.writeFileSync(
      fakeBun,
      '#!/bin/sh\n[ "$*" = --version ] && echo 1.5.0 && exit\n' +
        'for cli_arg in "$@"; do\n  printf "%s\\n" "$cli_arg"\ndone\n',
    );
    fs.chmodSync(fakeBun, 0o755);
    const env = { ...process.env };
    env["PATH"] = `${tmp}:${env["PATH"] ?? ""}`;
    env["XDG_STATE_HOME"] = path.join(tmp, "state");
    delete env["SANDBOX_RUNTIME"];
    delete env["WSL_DISTRO_NAME"];
    delete env["WSL_INTEROP"];

    const res = spawnSync(path.join(checkout, "bin", "leaf"), args, {
      env,
      encoding: "utf8",
    });
    expect(res.status, res.stderr).toBe(0);
    expect(res.stdout.trimEnd().split("\n")).toEqual([
      "--no-install",
      "--no-env-file",
      "--config=/dev/null",
      `--tsconfig-override=${checkout}/server/vendor/tsconfig.json`,
      `${checkout}/server/platform/start.js`,
      ...args,
    ]);
  });

  it("--root and --version describe the checkout and a cached install without writing to cwd", () => {
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "leaf-flags-"));
    homes.push(tmp);
    const commit = "123456789abc";
    const cached = path.join(tmp, "plugins/cache/marketplace/leaf", commit);
    copyInto(cached);
    const layerFile = path.join(cached, "server/source/layer.ts");
    fs.utimesSync(layerFile, 1_790_000_000, 1_790_000_000);
    const copiedIso = DateTime.formatIso(
      DateTime.makeUnsafe(Math.trunc(fs.statSync(layerFile).ctimeMs / 1000) * 1000),
    ).replace(/\.000Z$/, "+00:00");
    const elsewhere = path.join(tmp, "unrelated-project");
    fs.mkdirSync(elsewhere);

    const ask = (launcher: string, flag: string, extraEnv?: Record<string, string>) =>
      spawnSync(launcher, [flag], {
        cwd: elsewhere,
        env: { ...process.env, ...extraEnv },
        encoding: "utf8",
      });

    const checkoutBin = path.join(checkout, "bin/leaf");
    const cachedBin = path.join(cached, "bin/leaf");

    const here = ask(checkoutBin, "--root");
    expect(here.status, here.stderr).toBe(0);
    expect(here.stdout.trim()).toBe(fs.realpathSync(checkout));

    const there = ask(cachedBin, "--root");
    expect(there.status, there.stderr).toBe(0);
    expect(there.stdout.trim()).toBe(fs.realpathSync(cached));

    const cachedVer = ask(cachedBin, "--version", { TZ: "UTC" });
    expect(cachedVer.status, cachedVer.stderr).toBe(0);
    expect(cachedVer.stdout.trim()).toBe(`leaf ${commit}, installed ${copiedIso}`);

    const checkoutVer = ask(checkoutBin, "--version");
    expect(checkoutVer.status, checkoutVer.stderr).toBe(0);
    expect(checkoutVer.stdout.trim()).toMatch(
      /^leaf [0-9a-f]{12}\+?, committed \d{4}-\d\d-\d\dT\d\d:\d\d:\d\d(?:Z|[+-]\d\d:\d\d)$/,
    );
    expect(fs.readdirSync(elsewhere)).toEqual([]);
  });
});
