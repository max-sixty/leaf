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

/** A copy of Leaf as a harness installs it, which holds no `.git`. */
const install = () => {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), "leaf-installed-"));
  homes.push(home);
  const root = path.join(home, "leaf");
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
    fs.cpSync(path.join(checkout, part), path.join(root, part), {
      recursive: true,
      filter: (from) => !from.startsWith(path.join(checkout, "server", "built")),
    });
  }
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
  return { home, leaf, server: path.join(root, "server") };
};

const listed = { code: 0, out: '{"pages":[]}\n' };

describe("an installed copy", () => {
  it("builds one bundle for several first commands, and runs it from then on", async () => {
    const { home, leaf, server } = install();

    expect(await Promise.all([0, 1, 2, 3].map(() => leaf("page", "list")))).toEqual(
      Array(4).fill(listed),
    );
    await vi.waitUntil(() => fs.existsSync(path.join(server, "built")), {
      timeout: 60_000,
    });

    expect(fs.readdirSync(path.join(server, "built")).sort()).toEqual([
      "main.js",
      "main.js.jsc",
    ]);
    expect(fs.existsSync(path.join(server, "built.tmp"))).toBe(false);
    fs.writeFileSync(path.join(server, "main.ts"), "throw new Error('from source');");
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

  it.skipIf(process.getuid?.() === 0)(
    "runs from source and says nothing where it can't write",
    async () => {
      const { leaf, server } = install();
      fs.chmodSync(server, 0o555);

      expect(await leaf("page", "list")).toEqual(listed);
      expect(await leaf("page", "list")).toEqual(listed);

      fs.chmodSync(server, 0o755);
      expect(fs.existsSync(path.join(server, "built"))).toBe(false);
    },
  );
});
