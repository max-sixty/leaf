/** Tests for `leaf-dev site` subcommands: carry, demo, previews, and build. */
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { BunServices } from "@effect/platform-bun";
import { Cause, Clock, Effect, Exit, Layer } from "effect";
import { afterEach, describe, expect, it } from "vitest";
import { LiveLayer } from "../../../server/live-layer.ts";
import { FileLock } from "../../../server/platform/file-lock.ts";
import { LiveServingLayer } from "../../../server/serving-layer.ts";
import { SITE_MANIFEST } from "../../../worker/server/manifest.ts";
import { userError } from "../lib/cli.ts";
import { pinnedAssets } from "../lib/leaf-assets.ts";
import { REPO_ROOT } from "../lib/repo.ts";
import { checkLinks, publishPages } from "./_site/build.ts";
import {
  carryRelease,
  fileCount,
  savedTree,
  type WorkflowArtifact,
  type WorkflowRun,
} from "./_site/carry.ts";
import { assetSite, makeLeafRunner } from "./_site/common.ts";
import { makeDemoWaiter, type WaitProcessHandle } from "./_site/demo.ts";
import { bootstrapAssets, serveExamples } from "./_site/previews.ts";
import { builtRelease, shownIds, startupLine, verifySite } from "./_site/verify.ts";

const TestLayer = Layer.mergeAll(
  BunServices.layer,
  FileLock.layer,
  LiveLayer.pipe(Layer.provideMerge(BunServices.layer)),
  LiveServingLayer.pipe(Layer.provideMerge(BunServices.layer)),
);

const tempDirs: Array<string> = [];

const makeTempDir = (): string => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "leaf-site-test-"));
  tempDirs.push(dir);
  return dir;
};

afterEach(() => {
  while (tempDirs.length > 0) {
    fs.rmSync(tempDirs.pop()!, { recursive: true, force: true });
  }
});

const makeRelease = (root: string, release: string, count: number): string => {
  fs.mkdirSync(path.join(root, "_leaf"), { recursive: true });
  fs.writeFileSync(
    path.join(root, SITE_MANIFEST),
    JSON.stringify({ release, pages: {} }),
    "utf8",
  );
  for (let i = 0; i < count; i++) {
    fs.writeFileSync(path.join(root, `file-${i}.txt`), `${release}-${i}`, "utf8");
  }
  return root;
};

describe("site carry", () => {
  it("holds the live release beside its own", async () => {
    const dir = makeTempDir();
    const assets = makeRelease(path.join(dir, "new"), "new-release", 2);
    const live = makeRelease(path.join(dir, "live"), "live-release", 2);
    await Effect.runPromise(carryRelease(assets, live, 10));

    const carried = path.join(assets, "_leaf", "releases", "live-release");
    expect(fs.readFileSync(path.join(carried, "file-0.txt"), "utf8")).toBe(
      "live-release-0",
    );
    expect(
      JSON.parse(fs.readFileSync(path.join(assets, SITE_MANIFEST), "utf8")),
    ).toEqual({
      release: "new-release",
      pages: {},
      carried: "/_leaf/releases/live-release",
    });
  });

  it("refuses when combined releases exceed Cloudflare's file limit and leaves assets intact", async () => {
    const dir = makeTempDir();
    const assets = makeRelease(path.join(dir, "new"), "new-release", 3);
    const live = makeRelease(path.join(dir, "live"), "live-release", 3);
    const before = fs.readFileSync(path.join(assets, SITE_MANIFEST), "utf8");

    const exit = await Effect.runPromiseExit(
      carryRelease(assets, live, fileCount(assets) + fileCount(live) - 1),
    );
    expect(Exit.isFailure(exit)).toBe(true);
    expect(fs.readFileSync(path.join(assets, SITE_MANIFEST), "utf8")).toBe(before);
    expect(fs.existsSync(path.join(assets, "_leaf", "releases"))).toBe(false);
  });

  const baseRun: WorkflowRun = {
    id: 1,
    path: ".github/workflows/publish-site.yaml",
    event: "push",
    head_branch: "main",
    head_repository: { id: 42 },
    repository: { id: 42 },
  };
  const matchingArtifacts = (runId: number): ReadonlyArray<WorkflowArtifact> => [
    { id: runId * 10, name: "site-assets-live-release" },
  ];

  const badVariants: ReadonlyArray<readonly [string, Partial<WorkflowRun>]> = [
    ["head_repository", { head_repository: { id: 99 } }],
    ["path", { path: ".github/workflows/ci.yaml" }],
    ["event", { event: "pull_request" }],
    ["head_branch", { head_branch: "feature" }],
  ];

  for (const [label, override] of badVariants) {
    it(`rejects artifacts from runs differing in ${label}`, () => {
      const untrusted: WorkflowRun = { ...baseRun, ...override };
      const trusted: WorkflowRun = { ...baseRun, id: 2, event: "workflow_dispatch" };
      expect(savedTree("live-release", [untrusted], matchingArtifacts)).toBeNull();
      expect(savedTree("live-release", [untrusted, trusted], matchingArtifacts)).toBe(
        20,
      );
    });
  }
});

describe("site demo", () => {
  it("DemoWaiter preserves the reason a wait delivered nothing", async () => {
    const dir = makeTempDir();
    const ended: WaitProcessHandle = {
      wait: Effect.succeed({
        code: 0,
        stdout: JSON.stringify({
          batches: [],
          findings: [{ code: "wait-superseded", message: "another wait took over" }],
        }),
        stderr: "superseded by pid 42\n",
      }),
      stop: Effect.void,
    };
    const exit = await Effect.runPromiseExit(
      Effect.gen(function* () {
        const waiter = yield* makeDemoWaiter({
          sessionId: `demo-test-${path.basename(dir)}`,
          env: {},
          handle: ended,
        });
        return yield* waiter.receive;
      }).pipe(Effect.provide(TestLayer)),
    );
    expect(Exit.isFailure(exit)).toBe(true);
    if (Exit.isFailure(exit)) {
      const err = Cause.squash(exit.cause) as { readonly message?: string };
      expect(err.message).toContain("exited 0");
      expect(err.message).toContain("wait-superseded");
      expect(err.message).toContain("superseded by pid 42");
    }
  });
});

describe("site previews and build", () => {
  it("bootstraps a new catalog entry and serves it through the live website route", async () => {
    const dir = makeTempDir();
    await Effect.runPromise(
      Effect.gen(function* () {
        const pinned = yield* pinnedAssets();
        const current = path.join(dir, "current");
        fs.mkdirSync(path.join(current, "examples"), { recursive: true });
        fs.cpSync(path.join(pinned, "demo"), path.join(current, "demo"), {
          recursive: true,
        });
        const samplePreview = fs
          .readdirSync(path.join(pinned, "examples"))
          .filter((f) => f.startsWith("example-") && f.endsWith(".jpg"))
          .sort()[0]!;
        const existing = path.join(current, "examples", "example-existing.jpg");
        fs.copyFileSync(path.join(pinned, "examples", samplePreview), existing);

        const source = path.join(REPO_ROOT, "examples", "ideas-to-implement.html");
        const assets = yield* bootstrapAssets(path.join(dir, "assets"), {
          pinned: current,
          sources: [source],
        });
        expect(
          fs.readFileSync(
            path.join(assets, "examples", "example-ideas-to-implement.jpg"),
          ),
        ).toEqual(fs.readFileSync(existing));

        const site = path.join(dir, "site");
        yield* publishPages(site, makeLeafRunner(REPO_ROOT), assets, {
          includeProducts: false,
          sources: [source],
        });
        const state = yield* Effect.scoped(
          Effect.gen(function* () {
            const origin = yield* serveExamples(site);
            return yield* Effect.promise(async () => {
              const res = await fetch(
                `${origin}/examples/ideas-to-implement/api/state`,
              );
              expect(res.ok).toBe(true);
              return (await res.json()) as { readonly publication: unknown };
            });
          }),
        );
        expect(state.publication).toEqual({ agent: "Agent" });
      }).pipe(Effect.provide(TestLayer)),
    );
  });

  it("checkLinks stops on dead links, private files, non-resource release paths, missing index, missing widget, malformed %, and missing og:image", async () => {
    const dir = makeTempDir();
    const out = path.join(dir, "site");
    const assetsDir = assetSite(out);

    await Effect.runPromise(
      Effect.gen(function* () {
        const pinned = yield* pinnedAssets();
        const sources = [
          path.join(REPO_ROOT, "examples", "triage-board.html"),
          path.join(REPO_ROOT, "examples", "developer", "motion.html"),
        ];
        yield* publishPages(out, makeLeafRunner(REPO_ROOT), pinned, {
          includeProducts: false,
          sources,
        });
        const manifestPath = path.join(out, SITE_MANIFEST);
        const manifest = JSON.parse(fs.readFileSync(manifestPath, "utf8")) as {
          readonly release: string;
          readonly pages: Record<string, { readonly assets: string; image: string }>;
        };
        const rootHtml = path.join(assetsDir, "index.html");
        fs.writeFileSync(
          rootHtml,
          "<!doctype html><a href='/examples/triage-board/'>ok</a>",
          "utf8",
        );
        fs.mkdirSync(path.join(assetsDir, "examples"), { recursive: true });
        fs.writeFileSync(
          path.join(assetsDir, "examples", "index.html"),
          "<!doctype html><a href='/'>home</a>",
          "utf8",
        );
        for (const page of Object.values(manifest.pages)) {
          const imgPath = path.join(
            assetsDir,
            ...page.image.replace(/^\/+/, "").split("/"),
          );
          fs.mkdirSync(path.dirname(imgPath), { recursive: true });
          fs.writeFileSync(imgPath, "stub");
        }
        yield* checkLinks(out);

        const expectRefusal = (contains: string) =>
          Effect.gen(function* () {
            const exit = yield* Effect.exit(checkLinks(out));
            expect(Exit.isFailure(exit)).toBe(true);
            if (Exit.isFailure(exit)) {
              const err = Cause.squash(exit.cause) as { readonly message?: string };
              expect(err.message).toContain(contains);
            }
          });

        // Dead local link & malformed percent escape
        fs.writeFileSync(rootHtml, '<a href="whats-new.html">news</a>', "utf8");
        yield* expectRefusal("whats-new.html");
        fs.writeFileSync(rootHtml, '<a href="bad%ZZ.html">bad escape</a>', "utf8");
        yield* expectRefusal("bad%ZZ.html");

        // Private files that exist in `out` but 404 live on the website server
        yield* Effect.scoped(
          Effect.gen(function* () {
            const origin = yield* serveExamples(out);
            for (const target of [
              "/examples/triage-board/events.jsonl",
              "/_leaf/site.json",
            ]) {
              expect(fs.existsSync(path.join(out, target.replace(/^\/+/, "")))).toBe(
                true,
              );
              const res = yield* Effect.promise(() => fetch(`${origin}${target}`));
              expect(res.status).toBe(404);
              fs.writeFileSync(rootHtml, `<a href="${target}">record</a>`, "utf8");
              yield* expectRefusal(target);
            }
          }),
        );

        // Release-prefixed non-resource paths
        const released = manifest.pages["/examples/triage-board"]!.assets;
        for (const suffix of ["/", "/index.html"]) {
          const target = released + suffix;
          fs.writeFileSync(rootHtml, `<a href="${target}">bad</a>`, "utf8");
          yield* expectRefusal(target);
        }
        fs.writeFileSync(
          rootHtml,
          "<!doctype html><a href='/examples/triage-board/'>ok</a>",
          "utf8",
        );

        // Missing directory index.html
        const boardIndex = path.join(
          assetsDir,
          "examples",
          "triage-board",
          "index.html",
        );
        const boardBytes = fs.readFileSync(boardIndex);
        fs.unlinkSync(boardIndex);
        yield* expectRefusal("triage-board");
        fs.writeFileSync(boardIndex, boardBytes);

        // Missing captured page widget referenced by release address
        const motionRevs = path.join(assetsDir, "examples", "motion", "revisions");
        const revDir = fs
          .readdirSync(motionRevs, { withFileTypes: true })
          .find((e) => e.isDirectory())!.name;
        const widgetPath = path.join(
          motionRevs,
          revDir,
          "page",
          "widgets",
          "lf-motion-study.js",
        );
        const widgetBytes = fs.readFileSync(widgetPath);
        fs.unlinkSync(widgetPath);
        yield* expectRefusal("lf-motion-study.js");
        fs.writeFileSync(widgetPath, widgetBytes);

        // Broken og:image in manifest
        manifest.pages["/examples/triage-board"]!.image = "/examples/media/gone.jpg";
        fs.writeFileSync(manifestPath, JSON.stringify(manifest), "utf8");
        yield* expectRefusal("og:image");
        yield* expectRefusal("gone.jpg");
      }).pipe(Effect.provide(TestLayer)),
    );
  });

  it("refuses an invalid document (<base>) through Leaf's stamp gate", async () => {
    const dir = makeTempDir();
    const invalidSource = path.join(dir, "invalid.html");
    const sample = fs.readFileSync(
      path.join(REPO_ROOT, "examples", "ideas-to-implement.html"),
      "utf8",
    );
    fs.writeFileSync(
      invalidSource,
      sample.replace("</head>", '<base href="https://evil.example/"></head>'),
      "utf8",
    );

    const exit = await Effect.runPromiseExit(
      Effect.gen(function* () {
        const pinned = yield* pinnedAssets();
        yield* publishPages(
          path.join(dir, "invalid-site"),
          makeLeafRunner(REPO_ROOT),
          pinned,
          { includeProducts: false, sources: [invalidSource] },
        );
      }).pipe(Effect.provide(TestLayer)),
    );
    expect(Exit.isFailure(exit)).toBe(true);
    if (Exit.isFailure(exit)) {
      const err = Cause.squash(exit.cause) as { readonly message?: string };
      expect(err.message).toContain("<base>");
    }
  });
});

describe("site verify", () => {
  it("retries failed verifySite passes until deadline expires", async () => {
    let attempts = 0;
    let nowMs = 1_000;
    const exit = await Effect.runPromiseExit(
      Effect.gen(function* () {
        const liveClock = yield* Clock.Clock;
        const fastClock: Clock.Clock = Object.assign(Object.create(liveClock), {
          currentTimeMillis: Effect.sync(() => nowMs),
          currentTimeMillisUnsafe: () => nowMs,
          sleep: () =>
            Effect.sync(() => {
              nowMs += 10_000;
            }),
        });
        const failingPass = Effect.suspend(() => {
          attempts += 1;
          return Effect.fail(userError(`attempt ${attempts} failed`));
        });
        return yield* verifySite(failingPass, 15).pipe(
          Effect.provideService(Clock.Clock, fastClock),
        );
      }).pipe(Effect.provide(TestLayer)),
    );
    expect(attempts).toBe(3);
    expect(Exit.isFailure(exit)).toBe(true);
    if (Exit.isFailure(exit)) {
      const err = Cause.squash(exit.cause) as { readonly message?: string };
      expect(err.message).toBe("attempt 3 failed");
    }
  });

  it("formats startupLine, extracts shownIds, and reads builtRelease", async () => {
    const dir = makeTempDir();
    makeRelease(dir, "abc123", 0);
    expect(await Effect.runPromise(builtRelease(dir))).toBe("abc123");

    expect(
      shownIds({
        events: [{ id: "e1" }],
        browser: {
          views: {
            v1: { thread: { threads: [{ id: "t1" }, { id: "e1" }] } },
          },
        },
      }),
    ).toEqual(new Set(["e1", "t1"]));

    const line = startupLine("/", {
      first_byte: 12,
      document: 34,
      paint: { "first-contentful-paint": 56 },
      upgraded: { at: 78 },
      presented: {
        at: 90,
        js_loaded: 60,
        js_requests: 3,
        js_bytes: 2048,
        code_requests: 5,
        code_bytes: 4096,
        requests: 7,
        bytes: 8192,
      },
      shifts: [],
    });
    expect(line).toContain("HTML first byte 12 ms, complete 34 ms");
    expect(line).toContain("0 initial layout shifts (diagnostic)");
  });
});
