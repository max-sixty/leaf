/** Opt-in Effect UI DevTools bridge tests for `leaf-dev preview --devtools`. */
import { spawnSync } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import net from "node:net";
import os from "node:os";
import path from "node:path";
import { Effect, Exit, Scope } from "effect";
import { afterEach, describe, expect, it } from "vitest";
import { startTemporaryPageServer } from "../../../../server/pages/hosting.ts";
import { REPO_ROOT } from "../../lib/repo.ts";
import { DEVTOOLS_CLIENT_PATH, startDevTools } from "./devtools.ts";
import { namedSource, preparePage, readFixture, safeRealPath } from "./fixtures.ts";
import { PreviewServingLayer, runLeaf } from "./service.ts";

const LAUNCHER = path.join(REPO_ROOT, "dev", "leaf-dev");
const temps: Array<string> = [];
const makeTemp = (): string => {
  const dir = mkdtempSync(path.join(os.tmpdir(), "leaf-preview-devtools-"));
  temps.push(dir);
  return safeRealPath(dir);
};

afterEach(() => {
  for (const dir of temps.splice(0)) {
    rmSync(dir, { recursive: true, force: true });
  }
});

const freePort = (): Promise<number> =>
  new Promise((resolve, reject) => {
    const server = net.createServer();
    server.listen(0, "127.0.0.1", () => {
      const addr = server.address();
      const port = typeof addr === "object" && addr !== null ? addr.port : 0;
      server.close((err) => (err ? reject(err) : resolve(port)));
    });
    server.on("error", reject);
  });

describe("preview --devtools", () => {
  it("rejects incompatible preview modes", () => {
    for (const args of [
      ["--devtools", "--user"],
      ["--devtools", "--export"],
      ["--devtools", "--base"],
      ["--devtools-port", "4775", "--user"],
    ]) {
      const result = spawnSync(LAUNCHER, ["preview", "triage-board", ...args], {
        cwd: REPO_ROOT,
        encoding: "utf8",
      });
      expect(result.status).not.toBe(0);
      expect(`${result.stdout}${result.stderr}`).toContain("--devtools");
    }
  });

  it("answers MCP initialize and injects meta + client bundle on preview server", async () => {
    const tmp = makeTemp();
    const port = await freePort();
    const scope = await Effect.runPromise(Scope.make());

    try {
      const overlay = await Effect.runPromise(
        startDevTools(REPO_ROOT, port).pipe(Scope.provide(scope)),
      );
      expect(overlay.url).toBe(`http://127.0.0.1:${port}`);
      expect(overlay.mcpUrl).toBe(`http://127.0.0.1:${port}/mcp`);
      expect(overlay.clientBytes.byteLength).toBeGreaterThan(0);

      // Streamable HTTP MCP initialize
      const mcpRes = await fetch(overlay.mcpUrl, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Accept: "application/json, text/event-stream",
        },
        body: JSON.stringify({
          jsonrpc: "2.0",
          id: 1,
          method: "initialize",
          params: {
            protocolVersion: "2025-03-26",
            capabilities: {},
            clientInfo: { name: "test", version: "1.0" },
          },
        }),
      });
      expect(mcpRes.status).toBe(200);
      const reply = (await mcpRes.json()) as {
        result: { serverInfo: { name: string } };
      };
      expect(reply.result.serverInfo.name).toBe("effect-ui-devtools");

      // Prepare page and serve via startTemporaryPageServer with overlay
      const pageDir = path.join(tmp, "page");
      await Effect.runPromise(
        Effect.gen(function* () {
          const source = yield* namedSource("triage-board");
          const fixture = yield* readFixture(source, {
            runtime: REPO_ROOT,
            base: REPO_ROOT,
          });
          yield* preparePage(pageDir, fixture, (args, inputText) =>
            runLeaf(path.join(REPO_ROOT, "bin", "leaf"), REPO_ROOT, args, inputText),
          );
          const server = yield* startTemporaryPageServer(pageDir, {
            extraHead: overlay.extraHead,
            extraResources: overlay.extraResources,
          });
          yield* Effect.promise(async () => {
            const docRes = await fetch(server.url);
            expect(docRes.status).toBe(200);
            const html = await docRes.text();
            const metaAt = html.indexOf('name="effect-ui-devtools"');
            const leafModuleAt = html.lastIndexOf("/leaf.js");
            expect(metaAt).toBeGreaterThan(0);
            expect(metaAt).toBeLessThan(leafModuleAt);
            expect(html.slice(metaAt, leafModuleAt)).toContain(DEVTOOLS_CLIENT_PATH);

            const clientRes = await fetch(
              `${server.origin}${DEVTOOLS_CLIENT_PATH}?t=${server.token}`,
            );
            expect(clientRes.status).toBe(200);
            expect(clientRes.headers.get("content-type")).toContain("javascript");
            const client = new Uint8Array(await clientRes.arrayBuffer());
            expect(Buffer.compare(client, overlay.clientBytes)).toBe(0);
          });
        }).pipe(Effect.scoped, Effect.provide(PreviewServingLayer)),
      );
    } finally {
      await Effect.runPromise(Scope.close(scope, Exit.void));
    }

    // Confirm DevTools server stopped when its scope closed.
    await expect(fetch(`http://127.0.0.1:${port}/mcp`)).rejects.toThrow();
  });
});
