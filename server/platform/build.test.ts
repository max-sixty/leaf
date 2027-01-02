import { spawn, spawnSync } from "node:child_process";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { BunServices } from "@effect/platform-bun";
import { DateTime, Effect } from "effect";
import { afterEach, describe, expect, it, vi } from "vitest";
import { ServingRuntime } from "../serving/runtime";
import { compiledFolder } from "./compiled";

const checkout = path.resolve(import.meta.dirname, "../..");
const homes: Array<string> = [];

afterEach(() => {
  vi.unstubAllEnvs();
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
  // A pull request's CI has bundled the checkout in place (`ci.yaml`), and a harness
  // installs what is committed.
  const platform = path.join(root, "server/platform");
  if (fs.existsSync(path.join(platform, "start.js.jsc"))) {
    fs.rmSync(path.join(platform, "start.js.jsc"));
    const args = ["show", "HEAD:server/platform/start.js"];
    const { stdout } = spawnSync("git", args, { cwd: checkout });
    fs.writeFileSync(path.join(platform, "start.js"), stdout);
  }
};

/** A copy of Leaf at `place`, by default where Codex installs it. */
const install = (place = "plugins/cache/leaf/leaf/local") => {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), "leaf-installed-"));
  homes.push(home);
  const root = path.join(home, place);
  copyInto(root);
  const env = {
    ...process.env,
    XDG_CACHE_HOME: path.join(home, "cache"),
    XDG_STATE_HOME: path.join(home, "state"),
  };
  const run = (args: ReadonlyArray<string>, input = "") =>
    new Promise<{ code: number | null; out: string }>((resolve) => {
      const child = spawn(path.join(root, "bin", "leaf"), args, { cwd: home, env });
      let out = "";
      for (const stream of [child.stdout, child.stderr]) {
        stream.on("data", (chunk: Buffer) => (out += chunk.toString()));
      }
      child.on("close", (code) => resolve({ code, out }));
      child.stdin.end(input);
    });
  const leaf = (...args: ReadonlyArray<string>) => run(args);
  const compiled = path.join(home, "cache/leaf/compiled");
  /** The folder of what is compiled from the copy now at `root`. */
  const folder = () => path.join(compiled, path.basename(compiledFolder(root)!));
  const built = () =>
    vi.waitUntil(() => fs.existsSync(path.join(folder(), "server/platform/start.js")), {
      timeout: 60_000,
    });
  return { built, compiled, env, folder, home, leaf, root, run };
};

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
  it("is left as it was installed across every harness, which may trust only what it holds", async () => {
    const { built, home, leaf, root, run } = install();
    const installed = contents(root);
    const page = path.join(home, "page");

    await run(["mcp"]);
    expect((await leaf("page", "init", page)).code).toBe(0);
    await Promise.all(
      ["codex", "claude-code", "antigravity", "pi"].map(async (harness) => {
        for (const hook_event_name of ["SessionStart", "UserPromptSubmit", "Stop"]) {
          const payload = {
            cwd: home,
            hook_event_name,
            session_id: harness,
            turn_id: "t",
          };
          await run(["hook", "--harness", harness], JSON.stringify(payload));
        }
      }),
    );
    await built();
    expect(await leaf("page", "list")).toEqual(listed);

    expect(contents(root)).toEqual(installed);
  });

  it(
    "compiles once for several first commands, and runs that from then on",
    { tags: ["integration"] },
    async () => {
      const { built, compiled, env, folder, home, leaf, root } = install();

      const first = await Promise.all([0, 1, 2, 3].map(() => leaf("page", "list")));
      expect(first).toEqual([listed, listed, listed, listed]);
      await built();
      expect(fs.readdirSync(compiled)).toEqual([path.basename(folder())]);
      expect(fs.readdirSync(path.join(folder(), "server/platform")).sort()).toEqual([
        "start.js",
        "start.js.jsc",
      ]);

      // A page loads the joined browser files from there too.
      vi.stubEnv("XDG_CACHE_HOME", env.XDG_CACHE_HOME);
      const serving = ServingRuntime.make(root).pipe(Effect.provide(BunServices.layer));
      const files = (await Effect.runPromise(serving)).resources(
        new Map(),
        new Uint8Array(),
        new Map(),
      );
      expect([...files.keys()].join("\n")).toContain("/runtime/bundle-");

      fs.writeFileSync(
        path.join(root, "server/main.ts"),
        "throw new Error('from source');",
      );
      // Leaf's own scripts were stripped of their types as it was compiled.
      fs.writeFileSync(
        path.join(root, "server/vendor/amaro.js"),
        "throw new Error('loaded the stripper');",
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

  it(
    "compiles an update put in its place, and drops what the old version compiled",
    { tags: ["integration"] },
    async () => {
      const { built, compiled, folder, home, leaf, root } = install();
      const leafCli = path.join(root, "server/commands/leaf.ts");
      const words = "Build and run interactive pages";
      fs.writeFileSync(
        leafCli,
        fs.readFileSync(leafCli, "utf8").replace(words, "The old version"),
      );
      copyInto(path.join(home, "next"));
      await leaf("--help");
      await built();
      expect((await leaf("--help")).out).toContain("The old version");

      fs.renameSync(root, path.join(home, "before"));
      fs.renameSync(path.join(home, "next"), root);
      expect((await leaf("--help")).out).toContain(words);
      await built();

      expect((await leaf("--help")).out).toContain(words);
      await vi.waitUntil(() => fs.readdirSync(compiled).length === 1, {
        timeout: 60_000,
      });
      expect(fs.readdirSync(compiled)).toEqual([path.basename(folder())]);
    },
  );

  it(
    "deletes the copies Claude Code has replaced, but for any in use",
    { tags: ["integration"] },
    () => {
      const { env, folder, root } = install("plugins/cache/leaf/leaf/latest");
      const copies = path.dirname(root);
      const ended = spawnSync("true").pid;
      const copy = (name: string, { lease = ended, replaced = true } = {}) => {
        fs.mkdirSync(path.join(copies, name, ".in_use"), { recursive: true });
        fs.writeFileSync(path.join(copies, name, ".in_use", `${lease}`), "{}");
        if (replaced) fs.writeFileSync(path.join(copies, name, ".orphaned_at"), "1");
      };
      copy("unused");
      copy("held-by-a-session", { lease: process.pid });
      copy("run-by-a-server");
      copy("not-replaced", { replaced: false });
      fs.mkdirSync(path.join(copies, "being-installed"));
      fs.writeFileSync(path.join(copies, "being-installed/.orphaned_at"), "1");
      const server = spawn("/bin/sh", [
        "-c",
        "read -r _",
        path.join(copies, "run-by-a-server/server/platform/start.js"),
      ]);
      const build = () => {
        fs.rmSync(folder(), { recursive: true, force: true });
        fs.mkdirSync(folder(), { recursive: true });
        const args = [path.join(root, "server/platform/build.ts"), "cached"];
        const { status, stderr } = spawnSync(process.execPath, args, { env });
        expect(status, stderr.toString()).toBe(0);
        return fs.readdirSync(copies).sort();
      };
      const kept = [
        "being-installed",
        "held-by-a-session",
        "latest",
        "not-replaced",
        "run-by-a-server",
      ];

      // With no lease on the copy that is running, leases can't be trusted.
      expect(build()).toEqual([...kept, "unused"]);
      copy("latest", { lease: process.pid, replaced: false });
      expect(build()).toEqual(kept);
      server.kill();
    },
  );

  it(
    "compiles into one program that needs no Bun",
    { tags: ["integration"] },
    async () => {
      const { env, home, root: built } = install("work/leaf");
      const build = path.join(built, "server/platform/build.ts");
      const compiled = spawnSync(process.execPath, [build, "executable"], { env });
      expect(compiled.status, compiled.stderr.toString()).toBe(0);
      const root = path.join(home, "moved");
      fs.renameSync(built, root);
      const leaf = (...args: ReadonlyArray<string>) => {
        const { status, stdout, stderr } = spawnSync(
          path.join(root, "bin/leaf"),
          args,
          { cwd: home, env: { ...env, PATH: "/usr/bin:/bin" }, encoding: "utf8" },
        );
        expect(status, `leaf ${args.join(" ")}\n${stdout}${stderr}`).toBe(0);
        return stdout;
      };

      expect(leaf("--root").trim()).toBe(fs.realpathSync(root));
      leaf("page", "init", "page");
      fs.writeFileSync(
        path.join(home, "page/index.html"),
        "<!doctype html><html lang='en'><head><title>Supper</title></head><body><main><h1>Supper</h1></main></body></html>",
      );
      expect(leaf("page", "check", "page", "--render")).not.toContain("Failed to load");
      const started = leaf("server", "start", "page", "--lifetime", "persistent");
      try {
        const page = await fetch(JSON.parse(started).url);
        expect(await page.text()).toContain("Supper");
      } finally {
        leaf("server", "stop", "page");
      }
      leaf("package", "init", "custom", "--widget", "lf-risk-note");
      leaf("package", "check", "custom");
    },
  );

  it("runs from source where the build fails", async () => {
    const { env, folder, leaf, root } = install();
    // Bun makes no bytecode of a script that awaits at its top level.
    fs.appendFileSync(path.join(root, "server/main.ts"), "await 0;\n");
    fs.mkdirSync(folder(), { recursive: true });
    const build = path.join(root, "server/platform/build.ts");
    expect(spawnSync(process.execPath, [build, "cached"], { env }).status).not.toBe(0);

    expect(await leaf("page", "list")).toEqual(listed);
  });

  it.skipIf(process.getuid?.() === 0).each([
    ["write to", 0o555],
    ["read", 0o000],
  ])(
    "runs from source where a sandbox can't %s the cache",
    { tags: ["integration"] },
    async (_, mode) => {
      const { home, leaf } = install();
      const cache = path.join(home, "cache");
      fs.mkdirSync(cache, { mode });
      const page = path.join(home, "page");

      expect(await leaf("page", "list")).toEqual(listed);
      const started = [
        await leaf("page", "init", page),
        await leaf("server", "start", page, "--lifetime", "persistent"),
        await leaf("server", "stop", page),
      ];

      expect(started.map(({ code }) => code)).toEqual([0, 0, 0]);
      fs.chmodSync(cache, 0o755);
      expect(fs.readdirSync(cache)).toEqual([]);
    },
  );

  it("compiles nothing of a checkout, whose source changes in place", async () => {
    const { compiled, leaf } = install("work/leaf");

    expect(await leaf("page", "list")).toEqual(listed);

    expect(fs.existsSync(compiled)).toBe(false);
  });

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
