/** Input discovery, asset layering, and snapshot-diff watch tests for preview. */
import { mkdirSync, symlinkSync, unlinkSync, writeFileSync } from "node:fs";
import path from "node:path";
import { BunServices } from "@effect/platform-bun";
import { Effect, Layer } from "effect";
import { describe, expect, it } from "vitest";
import { FileLock } from "../../../../server/platform/file-lock.ts";
import { layerRoots } from "../../../../server/source/layer.ts";
import { ASSETS_LOCK } from "../../lib/leaf-assets.ts";
import {
  incomingFiles,
  mediaSource,
  namedSource,
  sourcePackages,
} from "../../lib/page-fixtures.ts";
import { resolvePath } from "../../lib/paths.ts";
import { REPO_ROOT } from "../../lib/repo.ts";
import { useTempDirs } from "../../test-helpers.ts";
import {
  diffSnapshots,
  snapshotWatched,
  watchPaths,
  workerIdentity,
  workerInputs,
} from "./watch.ts";

const TestLayer = FileLock.layer.pipe(Layer.provideMerge(BunServices.layer));
const run = <A, E>(eff: Effect.Effect<A, E, Layer.Success<typeof TestLayer>>) =>
  Effect.runPromise(eff.pipe(Effect.provide(TestLayer)));

const makeTemp = useTempDirs("leaf-preview-watch-");

describe("preview input discovery and watching", () => {
  it("resolves checkout layer, per-file .layer.json overrides, and shared media", async () => {
    const tmp = makeTemp();
    const examples = path.join(tmp, "baseline", "examples");
    const source = path.join(examples, "developer", "comparison.html");
    mkdirSync(path.dirname(source), { recursive: true });
    mkdirSync(path.join(tmp, "baseline", "bin"), { recursive: true });
    writeFileSync(path.join(tmp, "baseline", "bin", "leaf"), "");
    writeFileSync(source, "<!doctype html>");
    writeFileSync(path.join(examples, "layer.json"), '["diagram"]\n');
    const media = path.join(examples, "media");
    mkdirSync(media);

    expect(await run(sourcePackages(source))).toEqual(["diagram"]);
    expect(await run(mediaSource(source))).toBe(media);
    const watched = await run(watchPaths(source, REPO_ROOT, []));
    expect(watched.paths.has(resolvePath(path.join(examples, "layer.json")))).toBe(
      true,
    );
    expect(watched.paths.has(resolvePath(path.join(REPO_ROOT, "pnpm-lock.yaml")))).toBe(
      true,
    );

    const sidecar = path.join(examples, "developer", "comparison.layer.json");
    writeFileSync(sidecar, '["ui"]\n');
    expect(await run(sourcePackages(source))).toEqual(["ui"]);
    expect(await run(mediaSource(source))).toBe(media);
    const watchedSidecar = await run(watchPaths(source, REPO_ROOT, []));
    expect(watchedSidecar.paths.has(resolvePath(sidecar))).toBe(true);
    expect(watchedSidecar.paths.has(resolvePath(media))).toBe(true);
    expect(watchedSidecar.trees.has(resolvePath(media))).toBe(true);
  });

  it("ignores unrelated ancestor layer.json for external sources", async () => {
    const tmp = makeTemp();
    const source = path.join(tmp, "project", "docs", "page.html");
    mkdirSync(path.dirname(source), { recursive: true });
    writeFileSync(source, "");
    writeFileSync(path.join(tmp, "project", "layer.json"), '{"unrelated": true}\n');
    mkdirSync(path.join(tmp, "project", "media"));

    const defaultPkgs = JSON.parse(
      await Bun.file(path.join(REPO_ROOT, "examples", "layer.json")).text(),
    );
    expect(await run(sourcePackages(source))).toEqual(defaultPkgs);
    expect(await run(mediaSource(source))).toBe(
      path.join(path.dirname(source), "media"),
    );
  });

  it("merges pinned .page/ assets with local .page/ edits (local wins)", async () => {
    const tmp = makeTemp();
    const assets = path.join(tmp, "assets");
    const source = path.join(tmp, "checkout", "examples", "sample.html");
    const pinned = path.join(assets, "examples", "sample.page");
    const lock = path.join(tmp, "checkout", ASSETS_LOCK);
    const writes: Record<string, string> = {
      [lock]: '{"repository": "max-sixty/leaf-assets", "revision": "a-revision"}',
      [source]: "<main></main>",
      [path.join(tmp, "checkout", "examples", "sample.page", "sample.css")]: "tree",
      [path.join(pinned, "sample.css")]: "pin",
      [path.join(pinned, "fonts", "face.woff2")]: "pin",
    };
    for (const [file, content] of Object.entries(writes)) {
      mkdirSync(path.dirname(file), { recursive: true });
      writeFileSync(file, content);
    }
    const files = await run(incomingFiles(source, { assets }));
    const decoded = Object.fromEntries(
      [...files.entries()].map(([k, v]) => [k, new TextDecoder().decode(v)]),
    );
    expect(decoded).toEqual({
      "index.html": "<main></main>",
      "page/sample.css": "tree",
      "page/fonts/face.woff2": "pin",
    });
  });

  it("watches checkout inputs and assets lock without walking REPO_ROOT or .tmp", async () => {
    const source = await run(namedSource("heat-loss"));
    const pkgs: Array<string> = JSON.parse(
      await Bun.file(path.join(REPO_ROOT, "examples", "layer.json")).text(),
    );
    const roots = await run(layerRoots(pkgs));
    const watched = await run(watchPaths(source, REPO_ROOT, roots));

    expect(
      [...watched.trees].filter((t) => t.split(path.sep).includes(".tmp")),
    ).toEqual([]);
    expect(watched.paths.has(resolvePath(path.join(REPO_ROOT, ASSETS_LOCK)))).toBe(
      true,
    );
    expect(
      watched.paths.has(resolvePath(path.join(REPO_ROOT, "browser/leaf.ts"))),
    ).toBe(true);
    expect(
      watched.paths.has(
        resolvePath(path.join(REPO_ROOT, "browser/runtime/application.ts")),
      ),
    ).toBe(true);
    expect(
      watched.paths.has(
        resolvePath(path.join(REPO_ROOT, "packages/default/widgets/lf-options.ts")),
      ),
    ).toBe(true);
    expect(watched.trees.has(resolvePath(REPO_ROOT))).toBe(false);
  });

  it("discovers new server code, schemas, widgets, and companions in watched trees", async () => {
    const tmp = makeTemp();
    const source = path.join(tmp, "examples", "page.html");
    mkdirSync(path.dirname(source), { recursive: true });
    writeFileSync(source, "first");
    const runtime = path.join(tmp, "runtime");
    const serverDir = path.join(runtime, "server", "nested");
    mkdirSync(serverDir, { recursive: true });
    const existingServer = path.join(serverDir, "existing.ts");
    writeFileSync(existingServer, "export const x = 1;\n");
    const layerRoot = path.join(tmp, "layer");
    const widgets = path.join(layerRoot, "widgets");
    mkdirSync(widgets, { recursive: true });

    const readWatched = () => run(watchPaths(source, runtime, [layerRoot]));
    const initial = await readWatched();
    expect(initial.paths.has(existingServer)).toBe(true);
    expect(initial.paths.has(source)).toBe(true);

    const history = path.join(tmp, "examples", "page.jsonl");
    writeFileSync(history, "{}");
    expect((await readWatched()).paths.has(history)).toBe(false);
    const data = path.join(tmp, "examples", "page.data.json");
    writeFileSync(data, "{}");
    expect((await readWatched()).paths.has(data)).toBe(true);

    const ignored = path.join(serverDir, "README.md");
    writeFileSync(ignored, "ignored");
    expect((await readWatched()).paths.has(ignored)).toBe(false);

    const addedServer = path.join(serverDir, "added.ts");
    const snapBefore = snapshotWatched(initial);
    writeFileSync(addedServer, "export const y = 2;\n");
    expect(diffSnapshots(snapBefore, snapshotWatched(initial)).has(addedServer)).toBe(
      true,
    );
    expect((await readWatched()).paths.has(addedServer)).toBe(true);
    const idBefore = workerIdentity(runtime);
    writeFileSync(addedServer, "export const y = 3;\n");
    expect(workerIdentity(runtime)).not.toBe(idBefore);
    unlinkSync(addedServer);
    expect((await readWatched()).paths.has(addedServer)).toBe(false);

    const schema = path.join(
      runtime,
      "server",
      "records",
      "interaction-batch.schema.json",
    );
    mkdirSync(path.dirname(schema), { recursive: true });
    writeFileSync(schema, "{}");
    expect((await readWatched()).paths.has(schema)).toBe(true);
    expect(workerInputs(runtime)).toContain(schema);

    const versionsDir = path.join(tmp, "examples", "versions");
    mkdirSync(versionsDir);
    const version = path.join(versionsDir, "page.v1.html");
    writeFileSync(version, "version");
    expect((await readWatched()).paths.has(version)).toBe(false);

    const widget = path.join(widgets, "lf-new.js");
    writeFileSync(widget, "export {};");
    expect((await readWatched()).paths.has(resolvePath(widget))).toBe(true);

    const custom = path.join(tmp, "examples", "page.page", "widgets", "lf-custom.js");
    const snapBeforeCustom = snapshotWatched(initial);
    mkdirSync(path.dirname(custom), { recursive: true });
    writeFileSync(custom, "export {};");
    expect(diffSnapshots(snapBeforeCustom, snapshotWatched(initial)).has(custom)).toBe(
      true,
    );
    expect((await readWatched()).paths.has(custom)).toBe(true);
    unlinkSync(custom);
    expect((await readWatched()).paths.has(custom)).toBe(false);
  });

  it("follows linked packages under their resolved paths", async () => {
    const tmp = makeTemp();
    const source = path.join(tmp, "pages", "page.html");
    mkdirSync(path.dirname(source), { recursive: true });
    writeFileSync(source, "page");

    const pkg = path.join(tmp, "elsewhere", "package");
    mkdirSync(path.join(pkg, "widgets"), { recursive: true });
    writeFileSync(path.join(pkg, "registry.json"), "{}");
    const mod = path.join(pkg, "widgets", "lf-linked.js");
    writeFileSync(mod, "export {};");

    const linked = path.join(tmp, "links", "package");
    mkdirSync(path.dirname(linked), { recursive: true });
    symlinkSync(pkg, linked);
    const dotted = path.join(path.dirname(source), "..", "elsewhere", "package");

    const outside = path.join(tmp, "outside", "widgets");
    mkdirSync(outside, { recursive: true });
    const outsideMod = path.join(outside, "lf-outside.js");
    writeFileSync(outsideMod, "export {};");
    const nested = path.join(tmp, "nested", "package");
    mkdirSync(nested, { recursive: true });
    writeFileSync(path.join(nested, "registry.json"), "{}");
    symlinkSync(outside, path.join(nested, "widgets"));

    for (const [root, followed] of [
      [linked, mod],
      [dotted, mod],
      [nested, outsideMod],
    ] as const) {
      const watched = await run(watchPaths(source, REPO_ROOT, [root]));
      expect(watched.paths.has(resolvePath(followed))).toBe(true);
      expect([...watched.paths].every((p) => p === resolvePath(p))).toBe(true);
      expect([...watched.trees].every((t) => t === resolvePath(t))).toBe(true);
    }
  });

  it("follows a nearer media directory when it arrives", async () => {
    const tmp = makeTemp();
    const checkout = path.join(tmp, "checkout");
    const source = path.join(checkout, "examples", "developer", "page.html");
    mkdirSync(path.dirname(source), { recursive: true });
    writeFileSync(source, "page");
    mkdirSync(path.join(checkout, "bin"), { recursive: true });
    writeFileSync(path.join(checkout, "bin", "leaf"), "");
    writeFileSync(path.join(checkout, "examples", "layer.json"), "[]");
    const inheritedDir = path.join(checkout, "examples", "media");
    mkdirSync(inheritedDir);
    const inherited = path.join(inheritedDir, "inherited.png");
    writeFileSync(inherited, "inherited");

    const nearerDir = path.join(path.dirname(source), "media");
    const before = await run(watchPaths(source, checkout, []));
    expect(before.paths.has(inherited)).toBe(true);
    expect(before.trees.has(nearerDir)).toBe(true);

    const snapBefore = snapshotWatched(before);
    mkdirSync(nearerDir);
    const nearer = path.join(nearerDir, "nearer.png");
    writeFileSync(nearer, "nearer");
    expect(diffSnapshots(snapBefore, snapshotWatched(before)).has(nearer)).toBe(true);
    const after = await run(watchPaths(source, checkout, []));
    expect(after.paths.has(nearer)).toBe(true);
    expect(after.paths.has(inherited)).toBe(false);
  });

  it("reports edited, added, and removed files while skipping staged temp files", () => {
    const tmp = makeTemp();
    const edited = path.join(tmp, "source.html");
    writeFileSync(edited, "<p>authored</p>");
    const watched = { paths: new Set([edited]), trees: new Set([tmp]) };
    const snap1 = snapshotWatched(watched);
    writeFileSync(path.join(tmp, ".leaf-source.tmp"), "staged");
    expect(diffSnapshots(snap1, snapshotWatched(watched)).size).toBe(0);
    writeFileSync(edited, "<p>edited</p>");
    const snap2 = snapshotWatched(watched);
    expect(diffSnapshots(snap1, snap2).has(edited)).toBe(true);
    unlinkSync(edited);
    expect(diffSnapshots(snap2, snapshotWatched(watched)).has(edited)).toBe(true);
  });
});
