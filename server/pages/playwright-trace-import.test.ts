/** Contract tests for `packages/playwright/scripts/import_trace.ts`. */
import { deflateRawSync } from "node:zlib";
import { assert, describe } from "@effect/vitest";
import { Effect } from "effect";
import { runProcess } from "../commands/cli-test-helpers";
import { pluginRoot } from "../storage/files";
import { type TempDirCtx, inTempDir } from "./fleet-test-helpers";

const utf8 = new TextEncoder();

// A 1x1 white PNG.
const ONE_BY_ONE_PNG = Uint8Array.from(
  atob(
    "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAIAAACQd1PeAAAADElEQVR4nGP4//8/AAX+Av4N70a4AAAAAElFTkSuQmCC",
  ),
  (ch) => ch.charCodeAt(0),
);

// Minimal baseline JPEG header with non-square SOF0 dimensions (width=3, height=2).
const THREE_BY_TWO_JPEG = Uint8Array.from([
  ...[0xff, 0xd8], // SOI
  ...[
    0xff, 0xe0, 0x00, 0x10, 0x4a, 0x46, 0x49, 0x46, 0x00, 0x01, 0x01, 0x00, 0x00, 0x01,
    0x00, 0x01, 0x00, 0x00,
  ], // APP0
  ...[0xff, 0xc0, 0x00, 0x0b, 0x08, 0x00, 0x02, 0x00, 0x03, 0x01, 0x01, 0x11, 0x00], // SOF0: height=2, width=3
  ...[0xff, 0xd9], // EOI
]);

/** Build a ZIP archive in memory (store by default, or deflate when requested). */
const buildZip = (
  entries: ReadonlyArray<readonly [string, string | Uint8Array]>,
  { deflate = false }: { readonly deflate?: boolean } = {},
): Uint8Array => {
  const locals: Array<Uint8Array> = [];
  const centrals: Array<Uint8Array> = [];
  let offset = 0;
  for (const [name, raw] of entries) {
    const nameBytes = utf8.encode(name);
    const data = typeof raw === "string" ? utf8.encode(raw) : raw;
    const payload = deflate ? deflateRawSync(data) : data;
    const method = deflate ? 8 : 0;
    const sum = Bun.hash.crc32(data);

    const local = new Uint8Array(30 + nameBytes.length + payload.length);
    const lv = new DataView(local.buffer);
    lv.setUint32(0, 0x04034b50, true);
    lv.setUint16(4, 20, true);
    lv.setUint16(8, method, true);
    lv.setUint32(14, sum, true);
    lv.setUint32(18, payload.length, true);
    lv.setUint32(22, data.length, true);
    lv.setUint16(26, nameBytes.length, true);
    local.set(nameBytes, 30);
    local.set(payload, 30 + nameBytes.length);
    locals.push(local);

    const central = new Uint8Array(46 + nameBytes.length);
    const cv = new DataView(central.buffer);
    cv.setUint32(0, 0x02014b50, true);
    cv.setUint16(4, 20, true);
    cv.setUint16(6, 20, true);
    cv.setUint16(10, method, true);
    cv.setUint32(16, sum, true);
    cv.setUint32(20, payload.length, true);
    cv.setUint32(24, data.length, true);
    cv.setUint16(28, nameBytes.length, true);
    cv.setUint32(42, offset, true);
    central.set(nameBytes, 46);
    centrals.push(central);
    offset += local.length;
  }

  const centralSize = centrals.reduce((n, b) => n + b.length, 0);
  const eocd = new Uint8Array(22);
  const ev = new DataView(eocd.buffer);
  ev.setUint32(0, 0x06054b50, true);
  ev.setUint16(8, entries.length, true);
  ev.setUint16(10, entries.length, true);
  ev.setUint32(12, centralSize, true);
  ev.setUint32(16, offset, true);

  const out = new Uint8Array(offset + centralSize + 22);
  let pos = 0;
  for (const part of [...locals, ...centrals, eocd]) {
    out.set(part, pos);
    pos += part.length;
  }
  return out;
};

interface ImportedTrace {
  readonly archive: { readonly sha256: string; readonly format: number };
  readonly viewerUrl?: string;
  readonly pages: ReadonlyArray<{ readonly id: string }>;
  readonly actions: ReadonlyArray<{
    readonly callId: string;
    readonly title: string;
    readonly groups: ReadonlyArray<string>;
    readonly endTime: number | null;
    readonly pageId: string | null;
    readonly input: {
      readonly selector: string | null;
      readonly key: string | null;
      readonly point: { readonly x: number; readonly y: number } | null;
      readonly viewport: { readonly width: number; readonly height: number } | null;
    } | null;
    readonly phases: Readonly<
      Record<
        string,
        {
          readonly pageId: string;
          readonly timestamp: number;
          readonly imageId: string | null;
          readonly tree: {
            readonly timestamp: number;
            readonly nodes: ReadonlyArray<{ readonly name: string | null }>;
          } | null;
        }
      >
    >;
  }>;
  readonly images: ReadonlyArray<{
    readonly id: string;
    readonly timestamp: number;
    readonly url: string;
    readonly width: number;
    readonly height: number;
  }>;
}

const jsonl = (events: ReadonlyArray<unknown>): string =>
  events.map((event) => JSON.stringify(event)).join("\n");

const setupHarness = ({ path, dir }: TempDirCtx) =>
  Effect.gen(function* () {
    const root = yield* pluginRoot();
    const launcher = path.join(root, "bin", "leaf");
    const script = path.join(
      root,
      "packages",
      "playwright",
      "scripts",
      "import_trace.ts",
    );

    const initPage = (name: string, packages: ReadonlyArray<string> = []) =>
      Effect.gen(function* () {
        const pageDir = path.join(dir, name);
        const pkgArgs =
          packages.length === 0
            ? ["--no-packages"]
            : packages.flatMap((pkg) => ["--package", pkg]);
        const res = yield* runProcess(launcher, ["page", "init", ...pkgArgs, pageDir]);
        assert.strictEqual(res.exitCode, 0, res.stderr || res.stdout);
        return pageDir;
      });

    const runImport = (
      tracePath: string,
      pageDir: string,
      viewerUrl: string | null = "http://127.0.0.1:63819/",
    ) =>
      runProcess(launcher, [
        "package",
        "run",
        "playwright",
        "import_trace.ts",
        tracePath,
        "--page",
        pageDir,
        ...(viewerUrl !== null ? ["--viewer-url", viewerUrl] : []),
      ]);

    const importOk = (
      tracePath: string,
      pageDir: string,
      viewerUrl: string | null = "http://127.0.0.1:63819/",
    ) =>
      Effect.gen(function* () {
        const res = yield* runImport(tracePath, pageDir, viewerUrl);
        assert.strictEqual(res.exitCode, 0, res.stderr || res.stdout);
        return JSON.parse(res.stdout) as ImportedTrace;
      });

    return { launcher, script, initPage, runImport, importOk };
  });

describe("packages/playwright/scripts/import_trace.ts", () => {
  inTempDir("refuses unsupported or mixed trace formats", function* (ctx) {
    const { initPage, runImport } = yield* setupHarness(ctx);
    const mediaPage = yield* initPage("leaf-page");

    for (const [versions, message] of [
      [[11], "unsupported trace format 11"],
      [[9, 10], "one format"],
    ] as const) {
      const trace = ctx.path.join(ctx.dir, `unsupported-${versions.join("-")}.zip`);
      yield* ctx.fs.writeFile(
        trace,
        buildZip(
          versions.map((version, index) => [
            `${index}.trace`,
            JSON.stringify({
              type: "context-options",
              version,
              origin: "library",
            }),
          ]),
        ),
      );
      const res = yield* runImport(trace, mediaPage);
      assert.notStrictEqual(res.exitCode, 0);
      assert.include(res.stderr + res.stdout, message);
    }
  });

  inTempDir("native call identity connects input and phase captures", function* (ctx) {
    // Both formats use native callId edges, irrespective of separate stepId, and a
    // phase's screenshot becomes page media with its original bytes.
    const { initPage, importOk } = yield* setupHarness(ctx);
    const mediaPage = yield* initPage("leaf-page");

    for (const version of [9, 10] as const) {
      const trace = ctx.path.join(ctx.dir, `identity-v${version}.zip`);
      const events: Array<Record<string, unknown>> = [
        { type: "context-options", version, origin: "library" },
        {
          type: "before",
          callId: "step@group",
          class: "Tracing",
          method: "tracingGroup",
          title: "Review",
          startTime: 1,
          ...(version === 9 ? { stepId: "separate-step@group" } : {}),
        },
        {
          type: "before",
          callId: "step@click",
          parentId: "step@group",
          class: "Frame",
          method: "click",
          startTime: 2,
          params: { selector: "#approve" },
          ...(version === 9 ? { stepId: "separate-step@click" } : {}),
        },
        { type: "input", callId: "step@click", point: { x: 20, y: 30 } },
        {
          type: "screenshot",
          callId: "step@click",
          phase: "action",
          pageId: "page@one",
          timestamp: 2.5,
          file: "shots/click.png",
        },
        {
          type: "frame-snapshot",
          snapshot: {
            callId: "step@click",
            phase: "action",
            pageId: "page@one",
            isMainFrame: true,
            timestamp: 3,
            viewport: { width: 640, height: 480 },
          },
        },
        {
          type: "aria-snapshot",
          callId: "step@click",
          phase: "action",
          pageId: "page@one",
          timestamp: 4,
          file: "aria/click.json",
        },
        { type: "after", callId: "step@click", endTime: 5 },
        { type: "after", callId: "step@group", endTime: 6 },
      ];
      yield* ctx.fs.writeFile(
        trace,
        buildZip([
          ["trace.trace", jsonl(events)],
          ["shots/click.png", ONE_BY_ONE_PNG],
          ["aria/click.json", JSON.stringify([{ role: "button", name: "Approve" }])],
        ]),
      );

      const value = yield* importOk(trace, mediaPage);
      const action = value.actions.find((a) => a.callId === "step@click");
      assert.isDefined(action);
      assert.strictEqual(value.archive.format, version);
      assert.strictEqual(action.title, "Review · Frame.click");
      assert.deepStrictEqual(action.groups, ["Review"]);
      assert.strictEqual(action.endTime, 5);
      assert.strictEqual(action.pageId, value.pages[0]!.id);
      assert.deepStrictEqual(action.input, {
        selector: "#approve",
        key: null,
        point: { x: 20, y: 30 },
        viewport: { width: 640, height: 480 },
      });
      const phase = action.phases["action"]!;
      assert.strictEqual(phase.pageId, action.pageId);
      assert.strictEqual(phase.timestamp, 3);
      assert.strictEqual(phase.tree!.timestamp, 4);
      assert.strictEqual(phase.tree!.nodes[0]!.name, "Approve");
      assert.strictEqual(value.images.length, 1);
      const image = value.images[0]!;
      assert.strictEqual(image.timestamp, 2.5);
      assert.strictEqual(image.width, 1);
      assert.strictEqual(image.height, 1);
      assert.strictEqual(phase.imageId, image.id);
      const stored = yield* ctx.fs.readFile(
        ctx.path.join(mediaPage, image.url.replace(/^\/+/, "")),
      );
      assert.deepStrictEqual(stored, ONE_BY_ONE_PNG);
    }
  });

  inTempDir(
    "native parent graph omits missing labels and refuses cycles",
    function* (ctx) {
      // External action records may reference another chunk, but cannot contain cycles.
      const { initPage, runImport, importOk } = yield* setupHarness(ctx);
      const mediaPage = yield* initPage("leaf-page");

      const context = { type: "context-options", version: 10, origin: "library" };
      const group = {
        type: "action",
        callId: "group",
        parentId: "outside-this-stream",
        class: "Tracing",
        method: "tracingGroup",
        title: "Review docs",
        startTime: 1,
        endTime: 2,
      };
      const child = {
        type: "action",
        callId: "child",
        parentId: "group",
        class: "Frame",
        method: "click",
        startTime: 3,
        endTime: 4,
      };
      const trace = ctx.path.join(ctx.dir, "parents.zip");
      const writeTrace = (...events: ReadonlyArray<unknown>) =>
        ctx.fs.writeFile(
          trace,
          buildZip([["trace.trace", jsonl([context, ...events])]]),
        );

      // Native IDs determine nesting even if complete records arrive child-first.
      yield* writeTrace(child, group);
      const value = yield* importOk(trace, mediaPage);
      assert.deepStrictEqual(
        value.actions.map((a) => a.title),
        ["Review docs · Frame.click", "Review docs"],
      );
      assert.deepStrictEqual(
        value.actions.map((a) => a.groups),
        [["Review docs"], ["Review docs"]],
      );

      yield* writeTrace({ ...child, parentId: "outside-this-stream" });
      const detached = yield* importOk(trace, mediaPage);
      assert.strictEqual(detached.actions[0]!.title, "Frame.click");
      assert.deepStrictEqual(detached.actions[0]!.groups, []);

      yield* writeTrace({ ...child, title: "Review docs" }, group);
      assert.strictEqual(
        (yield* importOk(trace, mediaPage)).actions[0]!.title,
        "Review docs",
      );

      yield* writeTrace(child, { ...group, parentId: "child" });
      const twoNodeCycle = yield* runImport(trace, mediaPage);
      assert.notStrictEqual(twoNodeCycle.exitCode, 0);
      assert.include(twoNodeCycle.stderr + twoNodeCycle.stdout, "parentId cycle");

      yield* writeTrace({ ...child, parentId: "child" });
      const selfCycle = yield* runImport(trace, mediaPage);
      assert.notStrictEqual(selfCycle.exitCode, 0);
      assert.include(selfCycle.stderr + selfCycle.stdout, "parentId cycle");
    },
  );

  inTempDir(
    "omits viewerUrl when --viewer-url is not given and passes the data door",
    function* (ctx) {
      const { launcher, initPage, importOk } = yield* setupHarness(ctx);
      const page = yield* initPage("playwright-page", ["playwright"]);

      const trace = ctx.path.join(ctx.dir, "no-viewer.zip");
      const events = [
        { type: "context-options", version: 10, origin: "library" },
        {
          type: "action",
          callId: "step@click",
          class: "Frame",
          method: "click",
          startTime: 1,
          endTime: 2,
        },
      ];
      yield* ctx.fs.writeFile(trace, buildZip([["trace.trace", jsonl(events)]]));

      const value = yield* importOk(trace, page, null);
      assert.isFalse("viewerUrl" in value);
      assert.deepStrictEqual(value.actions[0]!.groups, []);

      // Validating via the real data door proves the bundled playwright contract admits
      // traces with omitted `viewerUrl` and emitted `groups`.
      yield* ctx.fs.writeFileString(
        ctx.path.join(page, "index.html"),
        "<!doctype html><html><head><title>Trace</title></head><body><main>" +
          '<h1 id="t">Trace</h1><lf-trace id="run" source="journey"></lf-trace>' +
          "</main></body></html>",
      );
      const stored = yield* runProcess(
        launcher,
        ["data", "set", page, "journey", "--file", "-"],
        { stdin: JSON.stringify(value) },
      );
      assert.strictEqual(stored.exitCode, 0, stored.stderr || stored.stdout);
    },
  );

  inTempDir(
    "defaults launcher to LEAF_BIN, honors --leaf override, and refuses when neither is set",
    function* (ctx) {
      const { launcher, script, initPage } = yield* setupHarness(ctx);
      const mediaPage = yield* initPage("leaf-page");

      const trace = ctx.path.join(ctx.dir, "minimal.zip");
      yield* ctx.fs.writeFile(
        trace,
        buildZip([
          [
            "trace.trace",
            JSON.stringify({ type: "context-options", version: 10, origin: "library" }),
          ],
        ]),
      );
      const baseArgs = [
        "--no-install",
        "--no-env-file",
        "--config=/dev/null",
        "--tsconfig-override=/dev/null",
        script,
        "--",
        trace,
        "--page",
        mediaPage,
        "--viewer-url",
        "http://127.0.0.1:63819/",
      ];

      const missing = yield* runProcess(process.execPath, baseArgs, {
        env: { LEAF_BIN: undefined },
      });
      assert.notStrictEqual(missing.exitCode, 0);
      const missingOutput = missing.stderr + missing.stdout;
      assert.include(missingOutput, "--leaf");
      assert.include(missingOutput, "LEAF_BIN");

      const fromEnv = yield* runProcess(process.execPath, baseArgs, {
        env: { LEAF_BIN: launcher },
      });
      assert.strictEqual(fromEnv.exitCode, 0, fromEnv.stderr || fromEnv.stdout);
      assert.strictEqual(
        (JSON.parse(fromEnv.stdout) as ImportedTrace).archive.format,
        10,
      );

      const override = yield* runProcess(
        process.execPath,
        [...baseArgs, "--leaf", launcher],
        {
          env: { LEAF_BIN: ctx.path.join(ctx.dir, "missing-leaf") },
        },
      );
      assert.strictEqual(override.exitCode, 0, override.stderr || override.stdout);
      assert.strictEqual(
        (JSON.parse(override.stdout) as ImportedTrace).archive.format,
        10,
      );
    },
  );

  inTempDir(
    "reads deflate-compressed archives, JPEG screencast frames, and refuses corrupt archives or images",
    function* (ctx) {
      const { initPage, runImport, importOk } = yield* setupHarness(ctx);
      const mediaPage = yield* initPage("leaf-page");

      const deflated = ctx.path.join(ctx.dir, "deflated.zip");
      const events = [
        { type: "context-options", version: 10, origin: "library" },
        {
          type: "screencast-frame",
          pageId: "page@one",
          timestamp: 12.5,
          file: "resources/frame.jpeg",
        },
      ];
      yield* ctx.fs.writeFile(
        deflated,
        buildZip(
          [
            ["trace.trace", jsonl(events)],
            ["resources/frame.jpeg", THREE_BY_TWO_JPEG],
          ],
          { deflate: true },
        ),
      );

      const value = yield* importOk(deflated, mediaPage, null);
      assert.strictEqual(value.images.length, 1);
      assert.strictEqual(value.images[0]!.width, 3);
      assert.strictEqual(value.images[0]!.height, 2);
      assert.isTrue(value.images[0]!.url.endsWith(".jpg"));

      const badZip = ctx.path.join(ctx.dir, "corrupt.zip");
      yield* ctx.fs.writeFile(badZip, utf8.encode("not a zip archive"));
      const badZipRes = yield* runImport(badZip, mediaPage, null);
      assert.notStrictEqual(badZipRes.exitCode, 0);
      assert.include(badZipRes.stderr, "import_trace:");

      const badImage = ctx.path.join(ctx.dir, "bad-image.zip");
      yield* ctx.fs.writeFile(
        badImage,
        buildZip([
          ["trace.trace", jsonl(events)],
          ["resources/frame.jpeg", utf8.encode("not an image")],
        ]),
      );
      const badImageRes = yield* runImport(badImage, mediaPage, null);
      assert.notStrictEqual(badImageRes.exitCode, 0);
      assert.include(badImageRes.stderr, "import_trace:");
    },
  );
});
