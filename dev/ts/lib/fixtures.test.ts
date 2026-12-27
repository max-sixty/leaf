/** Unit tests for `dev/ts/lib/fixtures.ts` (`preparePage` version lifecycle). */
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { BunServices } from "@effect/platform-bun";
import { Effect, Layer } from "effect";
import { afterEach, describe, expect, it } from "vitest";
import { FileLock } from "../../../server/platform/file-lock.ts";
import { RevisionCache } from "../../../server/source/revisions.ts";
import { type LeafRunner, preparePage } from "./fixtures.ts";

const testLayer = Layer.mergeAll(FileLock.layer, RevisionCache.layer).pipe(
  Layer.provideMerge(BunServices.layer),
);

const tempDirs: Array<string> = [];

afterEach(() => {
  for (const dir of tempDirs.splice(0)) {
    rmSync(dir, { recursive: true, force: true });
  }
});

describe("preparePage", () => {
  it("runs eachVersion after admitting that version's seed events", async () => {
    const root = mkdtempSync(path.join(os.tmpdir(), "leaf-fixtures-test-"));
    tempDirs.push(root);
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
