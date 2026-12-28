/** Unit tests for `dev/ts/lib/fixtures.ts`: what a fixture reads, and `preparePage`. */
import {
  cpSync,
  mkdirSync,
  mkdtempSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import os from "node:os";
import path from "node:path";
import { BunServices } from "@effect/platform-bun";
import { Effect, Layer } from "effect";
import { afterEach, describe, expect, it, vi } from "vitest";
import { FileLock } from "../../../server/platform/file-lock.ts";
import { RevisionCache } from "../../../server/source/revisions.ts";
import distributionPayload from "../../distribution-payload.json";
import { copyWorkingTree, runArmLeaf } from "./arms.ts";
import {
  dataOperations,
  type LeafRunner,
  mediaManifest,
  mediaSource,
  preparePage,
  readFixture,
  sourcePackages,
} from "./fixtures.ts";
import { ASSETS_LOCK } from "./leaf-assets.ts";
import { REPO_ROOT } from "./repo.ts";

const testLayer = Layer.mergeAll(FileLock.layer, RevisionCache.layer).pipe(
  Layer.provideMerge(BunServices.layer),
);

const tempDirs: Array<string> = [];

const makeTemp = (): string => {
  const dir = mkdtempSync(path.join(os.tmpdir(), "leaf-fixtures-test-"));
  tempDirs.push(dir);
  return dir;
};

const run = <A, E>(eff: Effect.Effect<A, E, Layer.Success<typeof testLayer>>) =>
  Effect.runPromise(eff.pipe(Effect.provide(testLayer)));

afterEach(() => {
  vi.unstubAllEnvs();
  for (const dir of tempDirs.splice(0)) {
    rmSync(dir, { recursive: true, force: true });
  }
});

describe("reading a fixture", () => {
  it("resolves a checkout's shared media from the assets that checkout pins", async () => {
    const root = makeTemp();
    vi.stubEnv("XDG_CACHE_HOME", path.join(root, "cache"));
    const pinned = path.join(root, "cache/leaf-dev/leaf-assets/base-revision");
    const media = path.join(pinned, "examples", "media");
    mkdirSync(media, { recursive: true });
    const checkout = path.join(root, "base");
    mkdirSync(path.join(checkout, ".config"), { recursive: true });
    writeFileSync(
      path.join(checkout, ASSETS_LOCK),
      JSON.stringify({
        repository: "max-sixty/leaf-assets",
        revision: "base-revision",
      }),
    );
    const fixture = path.join(checkout, "tests/fixtures/pages/fixture.html");
    mkdirSync(path.dirname(fixture), { recursive: true });
    writeFileSync(fixture, "");

    expect(await run(mediaSource(fixture))).toBe(media);
  });

  it("refuses a line range on a unified diff, which it captures whole", async () => {
    const root = makeTemp();
    const source = path.join(root, "change.html");
    writeFileSync(path.join(root, "change.patch"), "one\ntwo\nthree\n");
    const capture = (spec: Readonly<Record<string, string>>) => {
      writeFileSync(
        path.join(root, "change.data.json"),
        JSON.stringify({ $captures: { patch: { file: "change.patch", ...spec } } }),
      );
      return dataOperations(source, () => Effect.die("a refused capture runs nothing"));
    };

    await expect(
      run(capture({ format: "unified-diff", lines: "1:2" })),
    ).rejects.toThrow("takes the whole patch");
    expect(await run(capture({ lines: "2:3" }))).toEqual([
      { kind: "capture", source: "patch", value: "two\nthree\n" },
    ]);
  });

  it("captures a diff with the arm's own producer, wherever the source lives", async () => {
    const root = makeTemp();
    const runtime = path.join(root, "runtime");
    await run(copyWorkingTree(runtime, distributionPayload));
    const diff = path.join(runtime, "packages", "diff");
    const produce = (directory: string, producer: string) =>
      writeFileSync(
        path.join(directory, "scripts", "patch_manifest.ts"),
        "const patch = await Bun.stdin.text();\n" +
          `console.log(JSON.stringify({ producer: "${producer}", patch }));\n`,
      );
    // The host's own choice of `diff` would answer for an arm that read its state.
    const hostDiff = path.join(root, "host-diff");
    cpSync(diff, hostDiff, { recursive: true });
    produce(hostDiff, "host");
    produce(diff, "selected arm");
    const hostState = path.join(root, "host-state");
    const names = path.join(hostState, "leaf", "packages", "names");
    mkdirSync(names, { recursive: true });
    symlinkSync(hostDiff, path.join(names, "diff"));
    vi.stubEnv("XDG_STATE_HOME", hostState);

    const patch =
      "diff --git a/a.py b/a.py\n--- a/a.py\n+++ a/a.py\n@@ -1 +1 @@\n-old\n+new\n";
    for (const sources of [
      path.join(runtime, "examples"),
      path.join(root, "shared-inputs"),
    ]) {
      mkdirSync(sources, { recursive: true });
      const source = path.join(sources, "comparison.html");
      const beside: Readonly<Record<string, string>> = {
        "comparison.html": "<!doctype html><title>Comparison</title>",
        "layer.json": '["diff"]',
        "change.patch": patch,
        "notes.txt": "first\nsecond\n",
        "comparison.data.json": JSON.stringify({
          $captures: {
            patch: { file: "change.patch", format: "unified-diff" },
            notes: { file: "notes.txt", lines: "2:2" },
          },
          written: "Authored value",
        }),
      };
      for (const [name, text] of Object.entries(beside)) {
        writeFileSync(path.join(sources, name), text);
      }
      const fixture = await run(
        readFixture(source, {
          runtime,
          runLeaf: (args, stdin) =>
            runArmLeaf(
              runtime,
              path.join(root, "arm-state"),
              args,
              stdin === undefined ? {} : { stdin },
            ),
        }),
      );
      expect(fixture.data).toEqual([
        {
          kind: "capture",
          source: "patch",
          value: { producer: "selected arm", patch },
        },
        { kind: "capture", source: "notes", value: "second\n" },
        { kind: "seed", source: "written", value: "Authored value" },
      ]);
    }
  });

  it("takes packages from an example's own manifest, and media from its directory's", async () => {
    const trace = path.join(
      REPO_ROOT,
      "examples/developer/playwright-trace-gallery.html",
    );
    const packages = await run(sourcePackages(trace));
    expect(packages).toContain("ui");
    expect(packages).not.toContain("reading");
    expect(mediaManifest(trace)).toBe(path.join(REPO_ROOT, "examples", "layer.json"));
  });
});

describe("preparePage", () => {
  it("runs eachVersion after admitting that version's seed events", async () => {
    const root = makeTemp();
    const v1 = path.join(root, "demo.v1.html");
    const v2 = path.join(root, "demo.html");
    const seed = path.join(root, "demo.jsonl");
    const pageDir = path.join(root, "page");
    writeFileSync(v1, "<!doctype html><html><body><h1>V1</h1></body></html>", "utf8");
    writeFileSync(v2, "<!doctype html><html><body><h1>V2</h1></body></html>", "utf8");
    writeFileSync(
      seed,
      `${JSON.stringify({ kind: "comment", revision: 1, text: "seed-v1" })}\n`,
      "utf8",
    );

    const steps: Array<string> = [];
    const runLeaf: LeafRunner = (args) =>
      Effect.sync(() => {
        if (args[0] === "page" && args[1] === "init") {
          mkdirSync(pageDir, { recursive: true });
          return "";
        }
        if (args[0] === "page" && args[1] === "stamp") {
          steps.push(`stamp:${args[4]}`);
        }
        return "";
      });

    await Effect.runPromise(
      preparePage(
        pageDir,
        {
          source: v2,
          boundFiles: null,
          bindings: {},
          packages: [],
          media: path.join(root, "demo.media"),
          data: [],
          versions: [v1, v2],
          seed,
        },
        runLeaf,
        {
          admitEvents: (_dir, events, options) =>
            Effect.sync(() => {
              const count = options.stamped ? events.length : 0;
              steps.push(`admit:${count}:stamped=${String(options.stamped)}`);
              return count;
            }),
          eachVersion: (version) =>
            Effect.sync(() => {
              steps.push(`eachVersion:${path.basename(version)}`);
            }),
        },
      ).pipe(Effect.provide(testLayer)),
    );

    expect(steps).toEqual([
      "stamp:Earlier draft",
      "admit:1:stamped=true",
      "eachVersion:demo.v1.html",
      "stamp:Draft as authored",
      "admit:0:stamped=false",
      "eachVersion:demo.html",
    ]);
  });
});
