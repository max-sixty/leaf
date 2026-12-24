/**
 * First `#10097` TypeScript Playwright test driving the Gate 0C Effect v4
 * vertical slice in real headless Chromium.
 *
 * Demonstrates:
 * - A `ManagedRuntime` Playwright fixture over an in-process `BunHttpServer`
 *   (zero Python bridge, zero subprocess spawning).
 * - Typed in-page module execution (`tests/ts/in-page/slice-probes.ts`) with
 *   compile-time checking on arguments and return types.
 * - Full end-to-end comment journey: browser UI gesture -> `POST /api/events` ->
 *   admission -> `events.jsonl` durable append -> `FileSystem.watch` ->
 *   SSE `/api/news` -> browser redisplay -> concurrent requests ->
 *   server scope shutdown & restart on the same page dir -> browser reload recovery.
 */
import { BunServices } from "@effect/platform-bun";
import { Duration, Effect, FileSystem, ManagedRuntime, Path } from "effect";
import { HttpServer } from "effect/http";
import { chromium, type Browser, type Page } from "playwright";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { serverBaseUrl, sliceBunServerLayer } from "../../server/slice/http.ts";
import { PageStore } from "../../server/slice/page-store.ts";
import { KERNEL_PROTOCOL, LAYER_FORMAT } from "../../server/slice/schema.ts";
import { bindInPageModule } from "./in-page-runner.ts";
import type * as SliceProbes from "./in-page/slice-probes.ts";

const sliceProbes = bindInPageModule<typeof SliceProbes>(
  new URL("./in-page/slice-probes.ts", import.meta.url),
);

interface RunningSliceServer {
  readonly url: string;
  readonly port: number;
  readonly stop: () => Promise<void>;
}

async function startSliceServer(
  pageDir: string,
  port = 0,
): Promise<RunningSliceServer> {
  const runtime = ManagedRuntime.make(
    sliceBunServerLayer({
      pageDir,
      port,
      heartbeatInterval: Duration.millis(150),
    }),
  );
  const server = await runtime.runPromise(HttpServer.HttpServer);
  const { url, port: boundPort } = serverBaseUrl(server);
  return {
    url,
    port: boundPort,
    stop: () => runtime.dispose(),
  };
}

describe("Gate 0C: Effect v4 vertical slice in real Chromium (#10097)", () => {
  let browser: Browser;
  let pageDir: string;
  let tempRuntime: ManagedRuntime.ManagedRuntime<
    FileSystem.FileSystem | Path.Path,
    never
  >;

  beforeAll(async () => {
    tempRuntime = ManagedRuntime.make(BunServices.layer);
    pageDir = await tempRuntime.runPromise(
      Effect.gen(function* () {
        const fs = yield* FileSystem.FileSystem;
        const dir = yield* fs.makeTempDirectory({ prefix: "leaf-gate0c-pw-" });
        yield* PageStore.use((store) => store.initialize()).pipe(
          Effect.provide(PageStore.layerFor(dir)),
        );
        return dir;
      }),
    );
    browser = await chromium.launch({ headless: true });
  });

  afterAll(async () => {
    await browser?.close();
    if (pageDir && tempRuntime) {
      await tempRuntime.runPromise(
        FileSystem.FileSystem.use((fs) =>
          fs.remove(pageDir, { recursive: true, force: true }),
        ),
      );
      await tempRuntime.dispose();
    }
  });

  it("posts a comment via UI, updates via SSE /api/news, handles concurrent load, and survives server restart + reload", async () => {
    const consoleErrors: Array<string> = [];
    const pageErrors: Array<string> = [];
    let activeServer: RunningSliceServer | undefined;
    let page: Page | undefined;

    try {
      activeServer = await startSliceServer(pageDir, 0);
      const { url } = activeServer;

      page = await browser.newPage();
      page.on("console", (msg) => {
        if (msg.type() === "error") {
          consoleErrors.push(msg.text());
        }
      });
      page.on("pageerror", (err) => {
        pageErrors.push(err.message);
      });

      // 1. Open the page served by BunHttpServer and verify SSE connects.
      await page.goto(url, { waitUntil: "domcontentloaded" });

      await expect
        .poll(() => sliceProbes.readSseStatus(page!))
        .toMatchObject({ state: "open" });
      await expect
        .poll(async () => (await sliceProbes.readSseStatus(page!)).newsCount)
        .toBeGreaterThanOrEqual(1);

      // Typed in-page probe call checking the authored anchor target.
      const anchor = await sliceProbes.readAnchorQuote(page, "intro");
      expect(anchor).not.toBeNull();
      expect(anchor?.elementId).toBe("intro");
      expect(anchor?.visible).toBe(true);
      expect(anchor?.text).toContain("Authored markup starts state");

      // 2. Post a comment through the browser UI.
      const commentText = "Verified end-to-end through Effect v4 + BunHttpServer";
      await page.fill("#lf-comment-input", commentText);
      await page.click("#lf-comment-submit");

      // Wait until the browser receives the SSE /api/news push and renders the comment.
      await expect
        .poll(() => sliceProbes.readRenderedThreads(page!, { includeAnchor: true }))
        .toMatchObject({
          count: 1,
          eventSeq: 1,
          renderedVia: "sse",
        });
      const afterUiPost = await sliceProbes.readRenderedThreads(page, {
        includeAnchor: true,
      });

      expect(afterUiPost.threads[0]?.text).toBe(commentText);
      expect(afterUiPost.threads[0]?.seq).toBe(1);
      expect(afterUiPost.threads[0]?.author).toBe("user");
      expect(afterUiPost.threads[0]?.anchorElement).toBe("intro");
      expect(afterUiPost.threads[0]?.anchorQuote).toBe(anchor?.text);
      expect(afterUiPost.threads[0]?.id).toMatch(/^[0-9a-f]{8}$/);

      // Verify on-disk persistence in real Leaf format (`layer.json` + `events.jsonl`).
      const [layerJson, eventsJsonl] = await tempRuntime.runPromise(
        Effect.gen(function* () {
          const fs = yield* FileSystem.FileSystem;
          const path = yield* Path.Path;
          const layer = yield* fs.readFileString(path.join(pageDir, "layer.json"));
          const events = yield* fs.readFileString(path.join(pageDir, "events.jsonl"));
          return [layer, events] as const;
        }),
      );
      expect(JSON.parse(layerJson)).toEqual({
        format: LAYER_FORMAT,
        packages: [],
      });
      const storedLines = eventsJsonl.trim().split("\n");
      expect(storedLines).toHaveLength(1);
      const persisted = JSON.parse(storedLines[0]!) as Record<string, unknown>;
      expect(persisted.seq).toBeUndefined();
      expect(persisted.id).toBe(afterUiPost.threads[0]?.id);
      expect(persisted.kind).toBe("comment");
      expect(persisted.author).toBe("user");
      expect(persisted.attention).toBe(true);
      expect(persisted.text).toBe(commentText);

      // 3. Fire concurrent requests while the browser holds /api/news open.
      const concurrentResults = await Promise.all([
        fetch(`${url}/api/events`, {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({
            kind: "comment",
            revision: 1,
            text: "Concurrent API comment A",
            attempt: "pw_concurrent_attempt_0001",
          }),
        }).then((r) => ({ status: r.status, body: r.json() })),
        fetch(`${url}/api/events`, {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({
            kind: "comment",
            revision: 1,
            text: "Concurrent API comment B",
            attempt: "pw_concurrent_attempt_0002",
          }),
        }).then((r) => ({ status: r.status, body: r.json() })),
        fetch(`${url}/api/state`).then((r) => ({ status: r.status, body: r.json() })),
        fetch(`${url}/api/state`).then((r) => ({ status: r.status, body: r.json() })),
      ]);

      for (const result of concurrentResults) {
        expect(result.status).toBe(200);
        await result.body;
      }

      // Chromium observes both concurrent comments via SSE /api/news without reloading.
      await expect
        .poll(() => sliceProbes.readRenderedThreads(page!, { includeAnchor: true }))
        .toMatchObject({ count: 3, eventSeq: 3 });
      const afterConcurrent = await sliceProbes.readRenderedThreads(page, {
        includeAnchor: true,
      });
      expect(afterConcurrent.threads.map((t) => t.seq)).toEqual([1, 2, 3]);

      // Zero console or page errors before intentional server restart.
      expect(consoleErrors).toEqual([]);
      expect(pageErrors).toEqual([]);

      // 4. Close the server ManagedRuntime scope (closing open SSE cleanly),
      // start a fresh server on the SAME pageDir (fresh ephemeral port avoids
      // @effect/platform-bun@4.2.1's `server.stop(false)` leaving idle in-process
      // HTTP/1.1 keep-alive sockets pointed at the stopped server's 503 fallback),
      // navigate & reload the browser page, and verify all comments survive reopening.
      await activeServer.stop();
      activeServer = undefined;

      activeServer = await startSliceServer(pageDir, 0);
      const restartedUrl = activeServer.url;

      // Clear any expected transient EventSource error emitted while server #1 stopped.
      consoleErrors.length = 0;

      await page.goto(restartedUrl, { waitUntil: "domcontentloaded" });
      await page.reload({ waitUntil: "domcontentloaded" });

      await expect
        .poll(() => sliceProbes.readSseStatus(page!))
        .toMatchObject({ state: "open" });
      await expect
        .poll(() => sliceProbes.readRenderedThreads(page!, { includeAnchor: true }))
        .toMatchObject({ count: 3, eventSeq: 3 });

      const afterReload = await sliceProbes.readRenderedThreads(page, {
        includeAnchor: true,
      });
      expect(afterReload.reading).toBe(afterConcurrent.reading);
      expect(afterReload.threads[0]?.text).toBe(commentText);
      expect(afterReload.threads[0]?.id).toBe(afterUiPost.threads[0]?.id);
      expect(afterReload.threads.map((t) => t.text)).toContain(
        "Concurrent API comment A",
      );
      expect(afterReload.threads.map((t) => t.text)).toContain(
        "Concurrent API comment B",
      );

      // Confirm /api/state reports the exact kernel protocol.
      const finalState = (await fetch(`${restartedUrl}/api/state`).then((r) =>
        r.json(),
      )) as { protocol: number; event_seq: number };
      expect(finalState.protocol).toBe(KERNEL_PROTOCOL);
      expect(finalState.event_seq).toBe(3);

      expect(consoleErrors).toEqual([]);
      expect(pageErrors).toEqual([]);
    } finally {
      await page?.close();
      await activeServer?.stop();
    }
  });
});
