/** Input discovery, asset layering, and native filesystem watch tests for preview. */
import {
  mkdirSync,
  mkdtempSync,
  renameSync,
  rmSync,
  symlinkSync,
  unlinkSync,
  writeFileSync,
} from "node:fs";
import os from "node:os";
import path from "node:path";
import { BunServices } from "@effect/platform-bun";
import { ConfigProvider, Duration, Effect, Layer } from "effect";
import { afterEach, describe, expect, it } from "vitest";
import { FileLock } from "../../../../server/platform/file-lock.ts";
import { layerRoots } from "../../../../server/source/layer.ts";
import { REPO_ROOT } from "../../lib/repo.ts";
import {
  ASSETS_LOCK,
  incomingFiles,
  mediaSource,
  namedSource,
  safeRealPath,
  sourcePackages,
} from "./fixtures.ts";
import {
  openPreviewChanges,
  Watched,
  watchPaths,
  watchRoots,
  workerIdentity,
  workerInputs,
} from "./watch.ts";

const TestLayer = FileLock.layer.pipe(Layer.provideMerge(BunServices.layer));
const run = <A, E>(eff: Effect.Effect<A, E, Layer.Success<typeof TestLayer>>) =>
  Effect.runPromise(eff.pipe(Effect.provide(TestLayer)));

const temps: Array<string> = [];
const makeTemp = (prefix = "leaf-preview-watch-"): string => {
  const dir = mkdtempSync(path.join(os.tmpdir(), prefix));
  temps.push(dir);
  return safeRealPath(dir);
};

afterEach(() => {
  for (const dir of temps.splice(0)) {
    rmSync(dir, { recursive: true, force: true });
  }
});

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
    expect(watched.paths.has(safeRealPath(path.join(examples, "layer.json")))).toBe(true);
    expect(watched.paths.has(safeRealPath(path.join(REPO_ROOT, "pnpm-lock.yaml")))).toBe(
      true,
    );

    const sidecar = path.join(examples, "developer", "comparison.layer.json");
    writeFileSync(sidecar, '["ui"]\n');
    expect(await run(sourcePackages(source))).toEqual(["ui"]);
    expect(await run(mediaSource(source))).toBe(media);
    const watchedSidecar = await run(watchPaths(source, REPO_ROOT, []));
    expect(watchedSidecar.paths.has(safeRealPath(sidecar))).toBe(true);
    expect(watchedSidecar.paths.has(safeRealPath(media))).toBe(true);
    expect(watchedSidecar.relevant(safeRealPath(path.join(media, "fresh.png")))).toBe(
      true,
    );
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
    expect(await run(mediaSource(source))).toBe(path.join(path.dirname(source), "media"));
  });

  it("merges pinned .page/ assets with local .page/ edits (local wins)", async () => {
    const tmp = makeTemp();
    const cache = path.join(tmp, "cache");
    const source = path.join(tmp, "checkout", "examples", "sample.html");
    const pinned = path.join(cache, "a-revision", "examples", "sample.page");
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
    const files = await run(
      incomingFiles(source).pipe(
        Effect.provide(
          ConfigProvider.layer(
            ConfigProvider.fromEnvRecord({ LEAF_ASSETS_CACHE: cache }),
          ),
        ),
      ),
    );
    const decoded = Object.fromEntries(
      [...files.entries()].map(([k, v]) => [k, new TextDecoder().decode(v)]),
    );
    expect(decoded).toEqual({
      "index.html": "<main></main>",
      "page/sample.css": "tree",
      "page/fonts/face.woff2": "pin",
    });
  });

  it("subscribes to a root covering every watched input without watching REPO_ROOT or .tmp", async () => {
    const source = await run(namedSource("heat-loss"));
    const pkgs: Array<string> = JSON.parse(
      await Bun.file(path.join(REPO_ROOT, "examples", "layer.json")).text(),
    );
    const roots = await run(layerRoots(pkgs));
    const watched = await run(watchPaths(source, REPO_ROOT, roots));

    const uncovered = [...watched.paths]
      .sort()
      .filter(
        (p) =>
          !watched.roots.some((root) => {
            if (p === root) return true;
            const rel = path.relative(root, p);
            return rel.length > 0 && !rel.startsWith("..") && !path.isAbsolute(rel);
          }),
      );
    expect(uncovered).toEqual([]);
    expect(watched.roots.filter((r) => r.split(path.sep).includes(".tmp"))).toEqual([]);
    expect(watched.paths.has(safeRealPath(path.join(REPO_ROOT, ASSETS_LOCK)))).toBe(true);
    expect(watched.roots.includes(safeRealPath(REPO_ROOT))).toBe(false);
  });

  it("discovers new server code, schemas, widgets, and companions under existing roots", async () => {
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
    const subscription = [...initial.roots];
    expect(initial.paths.has(existingServer)).toBe(true);
    expect(initial.paths.has(source)).toBe(true);

    // History is seed-only; data companion is live input.
    const history = path.join(tmp, "examples", "page.jsonl");
    writeFileSync(history, "{}");
    expect(initial.relevant(history)).toBe(false);
    expect((await readWatched()).paths.has(history)).toBe(false);
    const data = path.join(tmp, "examples", "page.data.json");
    writeFileSync(data, "{}");
    expect(initial.relevant(data)).toBe(true);
    expect((await readWatched()).paths.has(data)).toBe(true);

    const ignored = path.join(serverDir, "README.md");
    writeFileSync(ignored, "ignored");
    expect((await readWatched()).paths.has(ignored)).toBe(false);

    const addedServer = path.join(serverDir, "added.ts");
    expect(initial.relevant(addedServer)).toBe(true);
    writeFileSync(addedServer, "export const y = 2;\n");
    expect((await readWatched()).paths.has(addedServer)).toBe(true);
    const idBefore = workerIdentity(runtime);
    writeFileSync(addedServer, "export const y = 3;\n");
    expect(workerIdentity(runtime)).not.toBe(idBefore);
    unlinkSync(addedServer);
    expect((await readWatched()).paths.has(addedServer)).toBe(false);

    const schema = path.join(runtime, "server", "serving", "state.schema.json");
    mkdirSync(path.dirname(schema), { recursive: true });
    writeFileSync(schema, "{}");
    expect((await readWatched()).paths.has(schema)).toBe(true);
    expect(workerInputs(runtime)).toContain(schema);

    const versionsDir = path.join(tmp, "examples", "versions");
    mkdirSync(versionsDir);
    const version = path.join(versionsDir, "page.v1.html");
    expect(initial.relevant(version)).toBe(false);
    writeFileSync(version, "version");
    expect((await readWatched()).paths.has(version)).toBe(false);

    const widget = path.join(widgets, "lf-new.js");
    expect(initial.relevant(widget)).toBe(true);
    writeFileSync(widget, "export {};");
    expect((await readWatched()).paths.has(safeRealPath(widget))).toBe(true);

    const custom = path.join(tmp, "examples", "page.page", "widgets", "lf-custom.js");
    expect(initial.relevant(custom)).toBe(true);
    mkdirSync(path.dirname(custom), { recursive: true });
    writeFileSync(custom, "export {};");
    expect((await readWatched()).paths.has(custom)).toBe(true);
    unlinkSync(custom);
    expect((await readWatched()).paths.has(custom)).toBe(false);

    expect((await readWatched()).roots).toEqual(subscription);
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
      expect(watched.paths.has(safeRealPath(followed))).toBe(true);
      expect(watched.roots.every((r) => r === safeRealPath(r))).toBe(true);
      const bad = [...watched.paths].filter(
        (p) =>
          p !== safeRealPath(p) ||
          !watched.roots.some((sub) => {
            if (p === sub) return true;
            const rel = path.relative(sub, p);
            return rel.length > 0 && !rel.startsWith("..") && !path.isAbsolute(rel);
          }),
      );
      expect(bad).toEqual([]);
    }
  });

  it("follows a nearer media directory when it arrives without moving roots", async () => {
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
    expect(before.paths.has(nearerDir)).toBe(true);
    expect(before.relevant(path.join(nearerDir, "nearer.png"))).toBe(true);

    mkdirSync(nearerDir);
    const nearer = path.join(nearerDir, "nearer.png");
    writeFileSync(nearer, "nearer");
    const after = await run(watchPaths(source, checkout, []));
    expect(after.paths.has(nearer)).toBe(true);
    expect(after.paths.has(inherited)).toBe(false);
    expect(after.roots).toEqual(before.roots);
  });

  it("collects edits that land before the first nextBatch read", async () => {
    const tmp = makeTemp();
    const edited = path.join(tmp, "source.html");
    writeFileSync(edited, "<p>authored</p>");
    const changes = await run(
      openPreviewChanges(new Watched([tmp], new Set([edited]), new Set())),
    );
    try {
      writeFileSync(edited, "<p>edited</p>");
      await run(Effect.sleep(Duration.millis(200)));
      const seen = new Set<string>();
      for (let i = 0; i < 10 && !seen.has(edited); i += 1) {
        const batch = await run(changes.nextBatch(500));
        for (const p of batch) seen.add(p);
      }
      expect(seen.has(edited)).toBe(true);
    } finally {
      changes.close();
    }
  });

  it("follows atomic editor replacements of a single watched file", async () => {
    const tmp = makeTemp();
    const source = path.join(tmp, "pages", "reading.html");
    mkdirSync(path.dirname(source), { recursive: true });
    writeFileSync(source, "reading");
    mkdirSync(path.join(path.dirname(source), "media"));
    const pin = path.join(tmp, ASSETS_LOCK);
    mkdirSync(path.dirname(pin), { recursive: true });
    writeFileSync(pin, "{}");
    mkdirSync(path.join(tmp, "server"), { recursive: true });
    mkdirSync(path.join(tmp, "dev", "ts"), { recursive: true });

    const watched = await run(watchPaths(source, tmp, []));
    expect(watched.roots).toContain(pin);
    expect(watched.roots).not.toContain(tmp);

    const changes = await run(openPreviewChanges(watched));
    try {
      for (const value of ["first", "second"]) {
        const staging = path.join(tmp, "pin-next.json");
        writeFileSync(staging, value);
        renameSync(staging, pin);
        let saw = false;
        for (let i = 0; i < 15 && !saw; i += 1) {
          const batch = await run(changes.nextBatch(300));
          if (batch.has(pin)) saw = true;
        }
        expect(saw).toBe(true);
      }
    } finally {
      changes.close();
    }
  });

  it("detects and rearms a removed-and-recreated native input tree", async () => {
    const tmp = makeTemp();
    const tree = path.join(tmp, "inputs");
    mkdirSync(tree);
    const mod = path.join(tree, "state.ts");
    writeFileSync(mod, "initial");
    const watched = new Watched([tree], new Set([mod]), new Set([tree]));
    let changes = await run(openPreviewChanges(watched));
    try {
      expect(changes.matches(watchRoots(watched))).toBe(true);
      rmSync(tree, { recursive: true, force: true });
      mkdirSync(tree);
      writeFileSync(mod, "replacement");
      expect(changes.matches(watchRoots(watched))).toBe(false);
      changes.close();
      changes = await run(openPreviewChanges(watched));
      writeFileSync(mod, "later authored edit");
      let saw = false;
      for (let i = 0; i < 15 && !saw; i += 1) {
        const batch = await run(changes.nextBatch(300));
        if (batch.has(mod)) saw = true;
      }
      expect(saw).toBe(true);
    } finally {
      changes.close();
    }
  });
});
