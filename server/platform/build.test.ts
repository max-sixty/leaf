import { spawn } from "node:child_process";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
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
};

/** A copy of Leaf as a harness installs it. */
const install = () => {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), "leaf-installed-"));
  homes.push(home);
  const root = path.join(home, "leaf");
  copyInto(root);
  const leaf = (...args: ReadonlyArray<string>) =>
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
    });
  return { home, leaf, root };
};

const started = (root: string) =>
  fs
    .readdirSync(path.join(root, "server/platform"))
    .filter((name) => name.startsWith("start.js"));
const bundled = (root: string) =>
  fs
    .readFileSync(path.join(root, "server/platform/start.js"), "utf8")
    .includes("@bytecode");
const settled = { timeout: 60_000 };
const listed = { code: 0, out: '{"pages":[]}\n' };

describe("an installed copy", () => {
  it("builds one bundle for several first commands, and runs it from then on", async () => {
    const { home, leaf, root } = install();

    expect(await Promise.all([0, 1, 2, 3].map(() => leaf("page", "list")))).toEqual(
      Array(4).fill(listed),
    );
    await vi.waitUntil(() => bundled(root), settled);
    expect(started(root)).toEqual(["start.js", "start.js.jsc"]);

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
  });

  it("keeps an old version's build out of the version that replaced it", async () => {
    const { home, leaf, root } = install();
    const main = path.join(root, "server/main.ts");
    const words = "Build and run interactive pages";
    fs.writeFileSync(
      main,
      fs.readFileSync(main, "utf8").replace(words, "The old version"),
    );
    copyInto(path.join(home, "next"));

    expect((await leaf("--help")).out).toContain("The old version");
    const before = path.join(home, "before");
    fs.renameSync(root, before);
    fs.renameSync(path.join(home, "next"), root);
    expect((await leaf("--help")).out).toContain(words);
    await vi.waitUntil(() => bundled(before) && bundled(root), settled);

    expect((await leaf("--help")).out).toContain(words);
  });

  it("drops a build whose source an update has written over", async () => {
    const { leaf, root } = install();
    const main = path.join(root, "server/main.ts");
    const start = path.join(root, "server/platform/start.js");
    const words = "Build and run interactive pages";
    const shipped = fs.readFileSync(start, "utf8");
    const next = fs.readFileSync(main, "utf8");
    fs.writeFileSync(main, next.replace(words, "The old version"));

    expect((await leaf("--help")).out).toContain("The old version");
    const building = () =>
      started(root).length > 1 || fs.readFileSync(start, "utf8") !== shipped;
    await vi.waitUntil(building, { ...settled, interval: 5 });
    fs.writeFileSync(main, next);
    fs.writeFileSync(start, shipped);

    await vi.waitUntil(async () => {
      expect((await leaf("--help")).out).toContain(words);
      return started(root).join() === "start.js,start.js.jsc";
    }, settled);
    expect((await leaf("--help")).out).toContain(words);
  });

  it("tries once where the build fails, and runs from source", async () => {
    const { leaf, root } = install();
    // Bun makes no bytecode of a script that awaits at its top level.
    fs.appendFileSync(path.join(root, "server/main.ts"), "await 0;\n");

    expect(await leaf("page", "list")).toEqual(listed);
    await vi.waitUntil(() => started(root).includes("start.js.jsc"), settled);

    expect(started(root)).toEqual(["start.js", "start.js.jsc"]);
    expect(bundled(root)).toBe(false);
    expect(await leaf("page", "list")).toEqual(listed);
  });

  it.skipIf(process.getuid?.() === 0)(
    "runs from source and says nothing where it can't write",
    async () => {
      const { leaf, root } = install();
      const folder = path.join(root, "server/platform");
      fs.chmodSync(folder, 0o555);

      expect(await leaf("page", "list")).toEqual(listed);
      expect(await leaf("page", "list")).toEqual(listed);

      fs.chmodSync(folder, 0o755);
      expect(started(root)).toEqual(["start.js"]);
    },
  );
});
