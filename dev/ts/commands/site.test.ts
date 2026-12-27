/** Tests for `leaf-dev site` subcommands: carry, demo, previews, build, and verify. */
import fs from "node:fs";
import * as http from "node:http";
import os from "node:os";
import path from "node:path";
import { BunServices } from "@effect/platform-bun";
import {
  Cause,
  Clock,
  Config,
  ConfigProvider,
  Duration,
  Effect,
  Exit,
  Layer,
} from "effect";
import { chromium, type Browser, type Page } from "playwright";
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { LiveLayer } from "../../../server/live-layer.ts";
import { FileLock } from "../../../server/platform/file-lock.ts";
import { readEvents } from "../../../server/records/events.ts";
import { collectPageErrors } from "../../../server/render/console.ts";
import type { RenderFinding } from "../../../server/render/findings.ts";
import { waitUntilReady } from "../../../server/render/probes.ts";
import { LiveServingLayer } from "../../../server/serving-layer.ts";
import {
  makeWebsiteCodexHarness,
  WebsiteCodexHarness,
} from "../../../worker/server/agent.ts";
import { startWebsiteServer } from "../../../worker/server/http.ts";
import { SITE_MANIFEST } from "../../../worker/server/manifest.ts";
import { userError } from "../lib/cli.ts";
import { pinnedAssets } from "../lib/leaf-assets.ts";
import { REPO_ROOT } from "../lib/repo.ts";
import { AgentProfile, type BrowserSession, cleanEnv } from "./_journey/shared.ts";
import {
  answered,
  codexHome,
  installCodexPlugin,
  makeBrowserEnd,
  waitForHostNetwork,
  websiteSession,
} from "./_journey/website.ts";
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

const mockNetworkInterfaces = vi.hoisted(() => ({
  fn: null as (() => ReturnType<typeof os.networkInterfaces>) | null,
}));

vi.mock("node:os", async (importOriginal) => {
  const actual = await importOriginal<typeof import("node:os")>();
  const networkInterfaces: typeof os.networkInterfaces = () =>
    mockNetworkInterfaces.fn ? mockNetworkInterfaces.fn() : actual.networkInterfaces();
  return {
    ...actual,
    default: { ...actual, networkInterfaces },
    networkInterfaces,
  };
});

const STARTUP_SCRIPT = path.join(REPO_ROOT, "dev", "leaf_dev", "startup.js");
const WEBSITE_SCRIPT = path.join(REPO_ROOT, "dev", "leaf_dev", "in_page", "website.js");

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
  mockNetworkInterfaces.fn = null;
  vi.restoreAllMocks();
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

    const unobserved = startupLine("page", {
      first_byte: 20,
      document: 30,
      paint: {},
      shifts: [],
      upgraded: { at: 50 },
      presented: {
        at: 60,
        js_loaded: 45,
        requests: 3,
        bytes: 3072,
        code_requests: 2,
        code_bytes: 2048,
        js_requests: 1,
        js_bytes: 1024,
      },
    });
    expect(unobserved).toContain("first contentful paint not observed");
    expect(unobserved).not.toContain("first contentful paint 0 ms");
  });

  it("answered preserves server error bodies and bounds oversized refusal pages", async () => {
    const makeRes = (
      status: number,
      body = "",
      headers: Record<string, string> = {},
    ) => ({
      ok: () => status < 400,
      status: () => status,
      headers: () => headers,
      text: async () => body,
      json: async () => ({}),
    });

    const url = "https://leaf.page/examples/triage-board/api/state";
    const ok = await Effect.runPromise(answered(makeRes(200), url));
    expect(ok.status()).toBe(200);

    const fault = JSON.stringify({ error: "KeyError: 'browser'" });
    const faultExit = await Effect.runPromiseExit(answered(makeRes(500, fault), url));
    expect(Exit.isFailure(faultExit)).toBe(true);
    if (Exit.isFailure(faultExit)) {
      const err = Cause.squash(faultExit.cause) as { readonly message?: string };
      expect(err.message).toBe(`${url} returned 500: ${fault}`);
    }

    const hugeExit = await Effect.runPromiseExit(
      answered(makeRes(502, "b".repeat(4000)), url),
    );
    expect(Exit.isFailure(hugeExit)).toBe(true);
    if (Exit.isFailure(hugeExit)) {
      const err = Cause.squash(hugeExit.cause) as { readonly message?: string };
      expect(err.message!.length).toBeLessThan(url.length + 600);
    }
  });

  it("waitForHostNetwork waits 2.5 s after host interface addresses stop changing", async () => {
    const addr = (ip: string): NodeJS.Dict<Array<os.NetworkInterfaceInfo>> => ({
      en0: [
        {
          address: ip,
          netmask: "255.255.255.0",
          family: "IPv4",
          mac: "00:00:00:00:00:00",
          internal: false,
          cidr: `${ip}/24`,
        },
      ],
    });
    let calls = 0;
    mockNetworkInterfaces.fn = () => {
      calls += 1;
      return calls <= 2 ? addr("10.0.0.1") : addr("10.0.0.2");
    };

    let nowMs = 0;
    await Effect.runPromise(
      Effect.gen(function* () {
        const liveClock = yield* Clock.Clock;
        const fastClock: Clock.Clock = Object.assign(Object.create(liveClock), {
          currentTimeMillis: Effect.sync(() => nowMs),
          currentTimeMillisUnsafe: () => nowMs,
          sleep: (duration: Duration.Duration) =>
            Effect.sync(() => {
              nowMs += Duration.toMillis(duration);
            }),
        });
        yield* waitForHostNetwork().pipe(Effect.provideService(Clock.Clock, fastClock));
      }),
    );

    // Quiet for 2.5 s from the interface change at 200 ms.
    expect(nowMs).toBeGreaterThan(2_600);
  });

  it("websiteSession retries rollout failures and ECONNRESET on fresh allocations, bounds retries, and wires direct-agent handoff", async () => {
    const release = `a471af1a${"0".repeat(56)}`;
    const makeFakeRes = (
      status: number,
      payload: unknown,
      headers: Record<string, string>,
      body = "",
    ) => ({
      ok: () => status < 400,
      status: () => status,
      headers: () => headers,
      text: async () => body,
      json: async () => payload,
    });
    const makeFakePage = () => ({
      addInitScript: async () => undefined,
      on: () => undefined,
      goto: async () => makeFakeRes(200, {}, {}),
      waitForFunction: async () => ({
        jsonValue: async () => "ready",
        dispose: async () => undefined,
      }),
    });
    const makeContext = (
      behavior: "ready" | "previous-image" | "reset-activation" | "direct",
    ) => {
      const posts: Array<readonly [string, unknown]> = [];
      const ctx = {
        closed: false,
        posts,
        setDefaultTimeout: () => undefined,
        addInitScript: async () => undefined,
        newPage: async () => makeFakePage(),
        close: async () => {
          ctx.closed = true;
        },
        request: {
          get: async (url: string) => {
            if (behavior === "ready" || behavior === "direct") {
              return makeFakeRes(
                200,
                {
                  active: { revision: 1, url: "revisions/1.html" },
                  layer: { identity: "layer-1" },
                  release,
                  browser: { basis: { through_seq: 3 } },
                  events: [],
                },
                { "leaf-session": "active", "leaf-release": release },
              );
            }
            if (!url.includes("api/view")) {
              return makeFakeRes(
                200,
                {
                  active: { revision: 1, url: "revisions/1.html" },
                  layer: { identity: "layer-1" },
                  release,
                  browser: { basis: { through_seq: 0 } },
                  events: [],
                },
                { "leaf-release": release, "leaf-session": "passive" },
              );
            }
            if (behavior === "reset-activation") {
              throw new Error("APIRequestContext.get: read ECONNRESET");
            }
            return makeFakeRes(
              500,
              {},
              { "leaf-release": release, "leaf-session": "active" },
              "Failed to start container: the container exited before its port was ready",
            );
          },
          post: async (url: string, opts?: { readonly data?: unknown }) => {
            posts.push([url, opts?.data]);
            return makeFakeRes(200, { status: "started" }, {});
          },
        },
      };
      return ctx;
    };
    const makeBrowser = (contexts: Array<ReturnType<typeof makeContext>>) => {
      const queue = [...contexts];
      const opened: Array<ReturnType<typeof makeContext>> = [];
      return {
        opened,
        browser: {
          newContext: async () => {
            const next = queue.length > 1 ? queue.shift()! : queue[0]!;
            opened.push(next);
            return next;
          },
        } as unknown as Browser,
      };
    };
    const withClock = <A, E, R>(
      samplesMs: ReadonlyArray<number>,
      sleptMs: Array<number>,
      eff: Effect.Effect<A, E, R>,
    ) =>
      Effect.gen(function* () {
        const liveClock = yield* Clock.Clock;
        let idx = 0;
        const nextMs = () => {
          const val = samplesMs[Math.min(idx, samplesMs.length - 1)]!;
          idx += 1;
          return val;
        };
        const fakeClock: Clock.Clock = Object.assign(Object.create(liveClock), {
          currentTimeMillis: Effect.sync(nextMs),
          currentTimeMillisUnsafe: nextMs,
          sleep: (duration: Duration.Duration) => {
            const ms = Duration.toMillis(duration);
            if (ms === 10_000) {
              return Effect.sync(() => {
                sleptMs.push(ms);
              });
            }
            return liveClock.sleep(duration);
          },
        });
        return yield* eff.pipe(Effect.provideService(Clock.Clock, fakeClock));
      });

    // 1. Waits out an allocation on the previous image (500 on api/view).
    {
      const starting = makeContext("previous-image");
      const ready = makeContext("ready");
      const site = makeBrowser([starting, ready]);
      const slept: Array<number> = [];
      const [session] = await Effect.runPromise(
        withClock(
          [0, 0, 12_000, 12_000],
          slept,
          websiteSession(site.browser, release, {
            origin: "https://leaf.page",
            directAgent: false,
          }),
        ),
      );
      expect(session.context).toBe(ready);
      expect(starting.closed).toBe(true);
      expect(ready.closed).toBe(false);
      expect(site.opened).toEqual([starting, ready]);
      expect(slept).toEqual([10_000]);
    }

    // 2. Retries a reset activation (read ECONNRESET) on a fresh session.
    {
      const resetting = makeContext("reset-activation");
      const ready = makeContext("ready");
      const site = makeBrowser([resetting, ready]);
      const slept: Array<number> = [];
      const [session] = await Effect.runPromise(
        withClock(
          [0, 0, 12_000, 12_000],
          slept,
          websiteSession(site.browser, release, {
            origin: "https://leaf.page",
            directAgent: false,
          }),
        ),
      );
      expect(session.context).toBe(ready);
      expect(resetting.closed).toBe(true);
      expect(ready.closed).toBe(false);
      expect(site.opened).toEqual([resetting, ready]);
      expect(slept).toEqual([10_000]);
    }

    // 3. Rollout that never lands fails once the deadline passes, naming the cause.
    {
      const starting = makeContext("previous-image");
      const site = makeBrowser([starting]);
      const slept: Array<number> = [];
      const exit = await Effect.runPromiseExit(
        withClock(
          [0, 0, 400_000],
          slept,
          websiteSession(site.browser, release, {
            origin: "https://leaf.page",
            directAgent: false,
          }),
        ),
      );
      expect(Exit.isFailure(exit)).toBe(true);
      if (Exit.isFailure(exit)) {
        const err = Cause.squash(exit.cause) as { readonly message?: string };
        expect(err.message).toContain(
          "reached no container able to admit its agent's turn",
        );
        expect(err.message).toContain("returned 500: Failed to start container");
      }
      expect(slept).toEqual([]);
    }

    // 4. Direct-agent handoff wires afterPost to `_leaf/agent/start`.
    {
      const direct = makeContext("direct");
      const site = makeBrowser([direct]);
      const [session] = await Effect.runPromise(
        websiteSession(site.browser, release, {
          origin: "http://127.0.0.1:8080",
          directAgent: true,
        }),
      );
      expect(session.afterPost).not.toBeNull();
      await Effect.runPromise(
        session.afterPost!({ id: "comment-id" }).pipe(Effect.provide(TestLayer)),
      );
      expect(direct.posts).toEqual([
        [
          "http://127.0.0.1:8080/examples/triage-board/_leaf/agent/start",
          { event: "comment-id" },
        ],
      ]);
    }
  });

  it("codexHome propagates auth refreshes and installCodexPlugin installs marketplace, plugin, and launcher in order", async () => {
    const dir = makeTempDir();
    const hostHome = path.join(dir, "host-codex");
    fs.mkdirSync(hostHome, { recursive: true });
    fs.writeFileSync(path.join(hostHome, "auth.json"), '{"test": "login"}');
    fs.chmodSync(path.join(hostHome, "auth.json"), 0o600);

    const envLayer = ConfigProvider.layer(
      ConfigProvider.fromEnvRecord({ CODEX_HOME: hostHome }),
    );
    const childLayer = Layer.merge(TestLayer, envLayer);
    const childOne = await Effect.runPromise(
      codexHome(path.join(dir, "child-1"), 'model = "test"\n').pipe(
        Effect.provide(childLayer),
      ),
    );
    const childTwo = await Effect.runPromise(
      codexHome(path.join(dir, "child-2"), 'model = "test"\n').pipe(
        Effect.provide(childLayer),
      ),
    );
    // A refresh in one isolated child reaches the host and sibling children.
    fs.writeFileSync(path.join(childOne, "auth.json"), '{"test": "refreshed"}');
    expect(fs.readFileSync(path.join(hostHome, "auth.json"), "utf8")).toBe(
      '{"test": "refreshed"}',
    );
    expect(fs.readFileSync(path.join(childTwo, "auth.json"), "utf8")).toBe(
      '{"test": "refreshed"}',
    );

    const plugin = path.join(dir, "leaf-plugin");
    fs.mkdirSync(path.join(plugin, ".agents", "plugins"), { recursive: true });
    fs.writeFileSync(
      path.join(plugin, ".agents", "plugins", "marketplace.json"),
      '{"name": "leaf"}',
    );
    const fakeCodex = path.join(dir, "codex");
    fs.writeFileSync(
      fakeCodex,
      `#!/usr/bin/env bun
import fs from "node:fs";
import path from "node:path";
const home = process.env.CODEX_HOME!;
const args = process.argv.slice(2);
const recordPath = path.join(home, "plugin-install.jsonl");
let response = {};
if (args[0] === "plugin" && args[1] === "marketplace" && args[2] === "add") {
  if (args.at(-1) !== "--json") process.exit(2);
} else if (args[0] === "plugin" && args[1] === "add") {
  const installedPath = path.join(home, "plugins", "cache", "leaf", "leaf", "local");
  const launcher = path.join(installedPath, "bin", "leaf");
  fs.mkdirSync(path.dirname(launcher), { recursive: true });
  fs.writeFileSync(launcher, "#!/bin/sh\\necho installed-root\\n");
  fs.chmodSync(launcher, 0o755);
  response = { installedPath };
} else {
  process.exit(3);
}
fs.appendFileSync(recordPath, JSON.stringify(args) + "\\n");
console.log(JSON.stringify(response));
`,
    );
    fs.chmodSync(fakeCodex, 0o755);

    const logPath = path.join(dir, "plugin-install.log");
    const installedPath = await Effect.runPromise(
      Effect.gen(function* () {
        const hostPath = yield* Config.String("PATH").pipe(Config.withDefault(""));
        return yield* installCodexPlugin(
          fakeCodex,
          plugin,
          dir,
          { PATH: hostPath, CODEX_HOME: childOne },
          logPath,
        );
      }).pipe(Effect.provide(TestLayer)),
    );
    expect(installedPath).toBe(
      path.join(childOne, "plugins", "cache", "leaf", "leaf", "local"),
    );
    const recorded = fs
      .readFileSync(path.join(childOne, "plugin-install.jsonl"), "utf8")
      .trim()
      .split("\n")
      .map((line) => JSON.parse(line) as Array<string>);
    expect(recorded).toEqual([
      ["plugin", "marketplace", "add", plugin, "--json"],
      ["plugin", "add", "leaf@leaf", "--json"],
    ]);
    expect(fs.readFileSync(logPath, "utf8")).toContain("installed-root");
  });

  it("saved-state container fixture admits a revised document, stylesheet, choice, and comment against the live website server", async () => {
    const dir = makeTempDir();
    const stateRoot = path.join(dir, "state");
    const site = path.join(dir, "site");
    const pageDir = path.join(site, "page");
    const runLeaf = makeLeafRunner(REPO_ROOT, cleanEnv({ XDG_STATE_HOME: stateRoot }));

    await Effect.runPromise(
      Effect.gen(function* () {
        yield* runLeaf(["page", "init", pageDir]);
        fs.writeFileSync(
          path.join(pageDir, "index.html"),
          `<!doctype html>
<html lang="en">
<head><title>Heat loss</title></head>
<body>
<main>
<lf-group id="plan-questions" label="Open questions"><section id="plan">
  <h2>Plan</h2>
  <lf-group id="plan-choice-decision" label="Which plan should lead?">
    <h3 id="plan-choice-question">Which plan should lead?</h3>
    <lf-options id="heat-first">
      <lf-option id="flag-first" label="Flag first"><strong>Flag first</strong> Ship dark.</lf-option>
      <lf-option id="heat-opt-window" label="Backfill first"><strong>Backfill first</strong> Verify, then flip.</lf-option>
    </lf-options>
  </lf-group>
</section></lf-group>
</main>
</body>
</html>`,
          "utf8",
        );
        yield* runLeaf(["page", "stamp", pageDir, "--text", "Initial"]);
      }).pipe(Effect.provide(TestLayer)),
    );

    const release = "0".repeat(64);
    fs.mkdirSync(path.join(site, "_leaf"), { recursive: true });
    fs.writeFileSync(
      path.join(site, SITE_MANIFEST),
      JSON.stringify({
        release,
        pages: {
          "/examples/heat-loss": {
            directory: "page",
            assets: `/_leaf-release/${release}/examples--heat-loss`,
            states: {},
            revisions: [],
            kind: "example",
            title: "The /examples/heat-loss page",
            description: "What a user does at /examples/heat-loss.",
            image: "/media/card.png",
          },
        },
      }),
      "utf8",
    );

    const configLayer = ConfigProvider.layer(
      ConfigProvider.fromEnv({
        env: {
          XDG_STATE_HOME: stateRoot,
          XDG_CONFIG_HOME: path.join(stateRoot, "config"),
        },
      }),
    );
    const serverLayer = LiveServingLayer.pipe(
      Layer.provideMerge(configLayer),
      Layer.provideMerge(BunServices.layer),
    );

    const seeded = await Effect.runPromise(
      Effect.scoped(
        Effect.gen(function* () {
          const harness = yield* makeWebsiteCodexHarness({ siteRoot: site });
          const server = yield* startWebsiteServer({
            siteRoot: site,
            host: "127.0.0.1",
            port: 0,
          }).pipe(Effect.provideService(WebsiteCodexHarness, harness));
          const fixtureScript = `
import fs from "node:fs";
import path from "node:path";
const root = process.env.LEAF_SITE_ROOT;
const manifest = JSON.parse(fs.readFileSync(path.join(root, ${JSON.stringify(SITE_MANIFEST)}), "utf8"));
const page = path.join(root, manifest.pages["/examples/heat-loss"].directory);
const url = ${JSON.stringify(`${server.origin}/examples/heat-loss/`)};
const ask = async (endpoint, body) => {
  const response = await fetch(
    url + endpoint,
    body === undefined
      ? undefined
      : {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(body),
        },
  );
  if (!response.ok) {
    throw new Error(\`\${endpoint} returned \${response.status}: \${await response.text()}\`);
  }
  return response.json();
};
const before = (await ask("api/state")).active.revision;
const stylesheet = "#saved-state-recall { font-weight: 600; }\\n";
fs.mkdirSync(path.join(page, "page"), { recursive: true });
fs.writeFileSync(path.join(page, "page", "saved-state-recall.css"), stylesheet);
let source = fs.readFileSync(path.join(page, "index.html"), "utf8");
source = source.replaceAll("</head>", '<link rel="stylesheet" href="/page/saved-state-recall.css"></head>');
source = source.replaceAll("</main>", '<p id="saved-state-recall">Saved private document</p></main>');
fs.writeFileSync(path.join(page, "index.html"), source);
const state = await ask("api/state");
let active = state.active;
if (active.revision === before) {
  throw new Error(\`the revised document did not activate: \${state.source_error}\`);
}
const write = async (name, event) => {
  const answer = await ask("api/event", {
    attempt: \`saved-state-\${name}\`,
    revision: active.revision,
    ...event,
  });
  await ask("_leaf/agent/fail", {
    event: answer.event.id,
    failure: "startup_failed",
  });
  return answer.event.id;
};
const choice = await write("choice", {
  kind: "action",
  widget: "heat-first",
  verb: "choose",
  detail: { value: ["heat-opt-window"] },
  answered: true,
});
const comment = await write("comment", {
  kind: "comment",
  text: "Saved before the container stopped.",
});
active = (await ask("api/state")).active;
console.log(JSON.stringify({
  revision: active.revision,
  revision_name: path.posix.basename(active.url),
  comment,
  choice,
  stylesheet,
}));
`;
          return yield* Effect.promise(async () => {
            const proc = Bun.spawn([process.execPath, "-"], {
              stdin: "pipe",
              stdout: "pipe",
              stderr: "pipe",
              env: {
                LEAF_SITE_ROOT: site,
              },
            });
            proc.stdin.write(fixtureScript);
            await proc.stdin.end();
            const [stdout, stderr, code] = await Promise.all([
              new Response(proc.stdout).text(),
              new Response(proc.stderr).text(),
              proc.exited,
            ]);
            expect(code, stderr).toBe(0);
            return JSON.parse(stdout.trim()) as {
              readonly revision: number;
              readonly revision_name: string;
              readonly comment: string;
              readonly choice: string;
              readonly stylesheet: string;
            };
          });
        }),
      ).pipe(Effect.provide(serverLayer)),
    );

    const eventsList = await Effect.runPromise(
      readEvents(pageDir).pipe(Effect.provide(TestLayer)),
    );
    const byId = new Map(eventsList.map((e) => [String(e["id"]), e]));
    expect(
      (byId.get(seeded.choice)?.["detail"] as { readonly value?: unknown })?.value,
    ).toEqual(["heat-opt-window"]);
    expect(byId.get(seeded.comment)?.["text"]).toBe(
      "Saved before the container stopped.",
    );
    const activations = eventsList.filter((e) => e["kind"] === "activation");
    const live = activations.reduce((best, cur) =>
      Number(cur["revision"]) > Number(best["revision"]) ? cur : best,
    );
    expect(seeded.revision).toBe(live["revision"]);
    expect(seeded.revision_name).toBe(`${String(live["activation"])}.html`);
    expect(
      fs.readFileSync(path.join(pageDir, "page", "saved-state-recall.css"), "utf8"),
    ).toBe(seeded.stylesheet);
  });
});

interface VerifierBrowserWindow extends Window {
  __leafVerifier: {
    startVisibleReplyClock(): number;
    replyShownAt(reply: {
      readonly thread: string;
      readonly id: string;
      readonly ts: string;
    }): {
      readonly at: number;
      readonly by: string;
      readonly message: number | null;
    } | null;
    revisionAtLeast(want: number): boolean;
  };
  __leafStartup: {
    reading(): Record<string, unknown>;
    resourceNames(): Array<string>;
  };
  __bodyAtCheckApi?: boolean;
}

describe("website verifier browser probes", () => {
  let browser: Browser;

  beforeAll(async () => {
    browser = await chromium.launch({
      handleSIGINT: false,
      handleSIGTERM: false,
      handleSIGHUP: false,
    });
  }, 60_000);

  afterAll(async () => {
    await browser?.close();
  }, 30_000);

  const observeStartup = async (page: Page): Promise<Array<RenderFinding>> => {
    await page.addInitScript({ path: STARTUP_SCRIPT });
    await page.addInitScript({ path: WEBSITE_SCRIPT });
    const failures: Array<RenderFinding> = [];
    collectPageErrors(page, failures);
    return failures;
  };

  const shownBy = async (page: Page, id: string) => {
    const reply = { thread: "comment", id, ts: "2026-10-08T09:00:00Z" };
    await page.waitForFunction(
      (arg) =>
        (window as unknown as VerifierBrowserWindow).__leafVerifier.replyShownAt(
          arg,
        ) !== null,
      reply,
    );
    return page.evaluate(
      (arg) =>
        (window as unknown as VerifierBrowserWindow).__leafVerifier.replyShownAt(arg)!,
      reply,
    );
  };

  it("reports browser errors when a verifier page never presents", async () => {
    const context = await browser.newContext();
    try {
      const page = await context.newPage();
      const failures = await observeStartup(page);
      const url = "https://site-verifier.test/broken";
      await page.route(url, (route) =>
        route.fulfill({
          contentType: "text/html",
          body: `<!doctype html><body><script>
            console.error('widget resource unavailable');
            throw new Error('runtime initialization failed');
          </script></body>`,
        }),
      );
      await page.goto(url);
      const exit = await Effect.runPromiseExit(
        waitUntilReady(page, null, { through: "presented", timeoutMs: 100 }),
      );
      expect(Exit.isFailure(exit)).toBe(true);
      if (Exit.isFailure(exit)) {
        const err = Cause.squash(exit.cause) as { readonly message?: string };
        expect(err.message).toContain("the runtime never started");
      }
      const texts = failures.map((f) => String(f.values?.["text"] ?? ""));
      expect(texts.some((t) => t.includes("widget resource unavailable"))).toBe(true);
      expect(texts.some((t) => t.includes("runtime initialization failed"))).toBe(true);
    } finally {
      await context.close();
    }
  });

  it("reply watch imports check-api only once the document has parsed", async () => {
    const context = await browser.newContext();
    try {
      const origin = "https://site-verifier.test";
      const page = await context.newPage();
      await page.addInitScript(
        "sessionStorage.setItem('leaf-visible-reply-started', String(Date.now()))",
      );
      await observeStartup(page);
      const requested: Array<string> = [];
      await page.route(`${origin}/runtime/check-api.js`, (route) => {
        requested.push(route.request().url());
        return route.fulfill({
          contentType: "text/javascript",
          body:
            "window.__bodyAtCheckApi = document.body !== null;" +
            "export const readApplication = () => ({});" +
            "export const watchSemantic = () => () => {};",
        });
      });
      await page.route(`${origin}/runtime/sentinel.js`, (route) =>
        route.fulfill({ contentType: "text/javascript", body: "" }),
      );
      await page.route(`${origin}/page/`, (route) =>
        route.fulfill({
          contentType: "text/html",
          body:
            '<!doctype html><html><head><script data-lf-server data-lf-entry="/leaf.js"></script>' +
            `<script src="${origin}/held.js"></script></head><body><p>Authored</p></body></html>`,
        }),
      );

      let releaseHeld!: () => void;
      const heldArrived = new Promise<void>((resolve) => {
        void page.route(`${origin}/held.js`, async (route) => {
          resolve();
          await new Promise<void>((r) => {
            releaseHeld = r;
          });
          await route.fulfill({ contentType: "text/javascript", body: "" });
        });
      });

      await page.goto(`${origin}/page/`, { waitUntil: "commit" });
      await heldArrived;
      // The parser waits on the held script inside the head. A module requested after
      // the watch saw the server script reaches the route behind any import it made.
      await page.evaluate(`import('${origin}/runtime/sentinel.js')`);
      expect(requested).toEqual([]);
      releaseHeld();
      await page.waitForFunction(
        () =>
          (window as unknown as VerifierBrowserWindow).__bodyAtCheckApi !== undefined,
      );
      expect(
        await page.evaluate(
          () => (window as unknown as VerifierBrowserWindow).__bodyAtCheckApi,
        ),
      ).toBe(true);
    } finally {
      await context.close();
    }
  });

  it("agent response clock waits until the reply is scrolled into view", async () => {
    const context = await browser.newContext();
    try {
      const page = await context.newPage();
      await observeStartup(page);
      const url = "https://site-verifier.test/visible-response";
      await page.route(url, (route) =>
        route.fulfill({
          contentType: "text/html",
          body: `<div class="lf-threads" style="height: 100px; overflow: auto">
            <div style="height: 500px"></div>
            <div class="lf-msg" data-lf-author="agent" data-lf-event="answer"><span class="lf-msg-text">Visible reply</span></div>
          </div>`,
        }),
      );
      await page.goto(url);
      await page.evaluate(() =>
        (
          window as unknown as VerifierBrowserWindow
        ).__leafVerifier.startVisibleReplyClock(),
      );
      await page.evaluate(
        () => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r))),
      );
      const reply = { thread: "comment", id: "answer", ts: "2026-10-08T09:00:00Z" };
      expect(
        await page.evaluate(
          (arg) =>
            (window as unknown as VerifierBrowserWindow).__leafVerifier.replyShownAt(
              arg,
            ),
          reply,
        ),
      ).toBeNull();
      const before = await page.evaluate<number>("Date.now()");
      await page.locator(".lf-msg[data-lf-author=agent]").scrollIntoViewIfNeeded();
      const shown = await shownBy(page, "answer");
      const after = await page.evaluate<number>("Date.now()");
      expect(shown.by).toBe("message");
      expect(shown.message).toBe(shown.at);
      expect(shown.at).toBeGreaterThanOrEqual(before);
      expect(shown.at).toBeLessThanOrEqual(after);
    } finally {
      await context.close();
    }
  });

  it("agent response clock ignores an earlier failure answer while the retry is hidden", async () => {
    const context = await browser.newContext();
    try {
      const page = await context.newPage();
      await observeStartup(page);
      const url = "https://site-verifier.test/retried-response";
      await page.route(url, (route) =>
        route.fulfill({
          contentType: "text/html",
          body: `<div class="lf-threads"><div class="lf-msg" data-lf-author="agent" data-lf-event="failed">
            <span class="lf-msg-text">Could not start</span></div>
            <div class="lf-msg" data-lf-author="agent" data-lf-event="answer" style="display: none">
            <span class="lf-msg-text">Deployment verified</span></div></div>`,
        }),
      );
      await page.goto(url);
      await page.evaluate(() =>
        (
          window as unknown as VerifierBrowserWindow
        ).__leafVerifier.startVisibleReplyClock(),
      );
      expect((await shownBy(page, "failed")).by).toBe("message");
      const hidden = { thread: "comment", id: "answer", ts: "2026-10-08T09:00:00Z" };
      expect(
        await page.evaluate(
          (arg) =>
            (window as unknown as VerifierBrowserWindow).__leafVerifier.replyShownAt(
              arg,
            ),
          hidden,
        ),
      ).toBeNull();

      const before = await page.evaluate<number>("Date.now()");
      await page
        .locator('[data-lf-event="answer"]')
        .evaluate((node) => ((node as HTMLElement).style.display = "block"));
      const shown = await shownBy(page, "answer");
      expect(shown.by).toBe("message");
      expect(shown.at).toBeGreaterThanOrEqual(before);
    } finally {
      await context.close();
    }
  });

  it("startup resources outlive Chrome's 250-entry resource timing buffer", async () => {
    const count = 260;
    const script = Buffer.from("/* startup resource */");
    const document = Buffer.from(
      "<!doctype html><html><head><title>Startup resources</title></head><body>" +
        Array.from(
          { length: count },
          (_, n) => `<script src="/resource-${n}.js"></script>`,
        ).join("") +
        "<script>document.body.setAttribute('data-lf-upgraded', '');" +
        "document.body.setAttribute('data-lf-presented', '');</script></body></html>",
    );
    const server = http.createServer((req, res) => {
      const isJs = (req.url ?? "").endsWith(".js");
      const body = isJs ? script : document;
      res.writeHead(200, {
        "Content-Length": String(body.length),
        "Content-Type": isJs ? "text/javascript" : "text/html",
      });
      res.end(body);
    });
    await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
    const port = (server.address() as { readonly port: number }).port;
    const context = await browser.newContext();
    try {
      const page = await context.newPage();
      await observeStartup(page);
      await page.goto(`http://127.0.0.1:${port}/`);
      const reading = await page.evaluate(() =>
        (window as unknown as VerifierBrowserWindow).__leafStartup.reading(),
      );
      for (const milestone of ["upgraded", "presented"] as const) {
        const entry = reading[milestone] as {
          readonly code_requests: number;
          readonly code_bytes: number;
        };
        expect(entry.code_requests).toBe(count);
        expect(entry.code_bytes).toBe(count * script.length);
      }
      const names = await page.evaluate(() =>
        (window as unknown as VerifierBrowserWindow).__leafStartup.resourceNames(),
      );
      expect(names.filter((name) => name.includes("/resource-"))).toHaveLength(count);
    } finally {
      await context.close();
      await new Promise<void>((resolve) => server.close(() => resolve()));
    }
  });

  it("startup layout shifts are attributed by phase as diagnostics and ignore post-presentation moves", async () => {
    const context = await browser.newContext();
    try {
      const page = await context.newPage();
      const failures = await observeStartup(page);
      await page.route("http://startup.test/", (route) =>
        route.fulfill({
          contentType: "text/html",
          body:
            "<!doctype html><title>Startup shifts</title><body style='display:flow-root;margin:0'>" +
            "<p id='moving'>A passage painted before widgets upgrade.</p>" +
            "<p id='quiet' style='position:fixed;right:0;top:0'>A fixed control.</p>",
        }),
      );
      await page.goto("http://startup.test/");
      await page.waitForFunction(() =>
        performance
          .getEntriesByType("paint")
          .some((e) => e.name === "first-contentful-paint"),
      );
      const settleFrame = () =>
        page.evaluate(
          "new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(() => setTimeout(r))))",
        );
      await page.evaluate(() => {
        (document.querySelector("#moving") as HTMLElement).style.marginTop = "80px";
      });
      await settleFrame();
      interface ShiftEntry {
        readonly phase: string;
        readonly value: number;
        readonly hadRecentInput: boolean;
        readonly sources: ReadonlyArray<{
          readonly node: string | null;
          readonly previousRect: { readonly y: number };
          readonly currentRect: { readonly y: number };
        }>;
      }
      const readStartup = () =>
        page.evaluate(() =>
          (window as unknown as VerifierBrowserWindow).__leafStartup.reading(),
        );

      const first = await readStartup();
      const firstShifts = first["shifts"] as ReadonlyArray<ShiftEntry>;
      expect(firstShifts.length).toBeGreaterThan(0);
      expect(new Set(firstShifts.map((s) => s.phase))).toEqual(
        new Set(["before-upgrade"]),
      );

      await page.evaluate(() => {
        document.body.setAttribute("data-lf-upgraded", "");
        (document.querySelector("#moving") as HTMLElement).style.marginTop = "140px";
      });
      await settleFrame();
      const upgraded = await readStartup();
      expect(
        (upgraded["shifts"] as ReadonlyArray<ShiftEntry>).some(
          (s) => s.phase === "before-presentation",
        ),
      ).toBe(true);

      await page.evaluate(() => document.body.setAttribute("data-lf-presented", ""));
      const reading = await readStartup();
      const shifts = reading["shifts"] as ReadonlyArray<ShiftEntry>;
      const moved = shifts.flatMap((shift) =>
        shift.sources
          .filter((source) => source.node?.includes("#moving"))
          .map((source) => [shift, source] as const),
      );
      expect(new Set(moved.map(([shift]) => shift.phase))).toEqual(
        new Set(["before-upgrade", "before-presentation"]),
      );
      expect(moved.every(([shift]) => shift.value > 0 && !shift.hadRecentInput)).toBe(
        true,
      );
      expect(
        moved.every(([, source]) => source.currentRect.y > source.previousRect.y),
      ).toBe(true);
      expect(
        shifts.some((shift) =>
          shift.sources.some((source) => source.node?.includes("#quiet")),
        ),
      ).toBe(false);

      await page.evaluate(() => {
        (document.querySelector("#moving") as HTMLElement).style.marginTop = "220px";
      });
      await settleFrame();
      expect((await readStartup())["shifts"]).toEqual(shifts);
      const formatted = startupLine("page", reading);
      expect(formatted).toContain("initial layout shifts (diagnostic)");
      expect(formatted).toContain("#moving");
      expect(failures).toEqual([]);
    } finally {
      await context.close();
    }
  });

  it("release verifier waits for the revision to finish presenting", async () => {
    const context = await browser.newContext();
    try {
      const page = await context.newPage();
      await page.route("http://release-verifier.test/", (route) =>
        route.fulfill({
          contentType: "text/html",
          body:
            "<!doctype html><head><meta name='lf-revision' content='2'>" +
            "<script data-lf-entry></script></head><body data-lf-presented='1'>" +
            "<main>Previous release</main></body>",
        }),
      );
      await page.addInitScript({ path: WEBSITE_SCRIPT });
      await page.goto("http://release-verifier.test/");
      const setReadiness = (presented: boolean) =>
        page.evaluate((done) => {
          const script = document.querySelector("script[data-lf-entry]") as
            | (HTMLScriptElement & { lfReadiness?: () => string | null })
            | null;
          if (!script) throw new Error("missing entry script");
          script.lfReadiness = () => (done ? null : "presented");
        }, presented);

      await setReadiness(false);
      expect(
        await page.evaluate(() =>
          (window as unknown as VerifierBrowserWindow).__leafVerifier.revisionAtLeast(
            2,
          ),
        ),
      ).toBe(false);

      await page.evaluate(() => {
        document.querySelector("main")!.textContent = "Release 3531f4e6";
      });
      await setReadiness(true);
      expect(
        await page.evaluate(() =>
          (window as unknown as VerifierBrowserWindow).__leafVerifier.revisionAtLeast(
            2,
          ),
        ),
      ).toBe(true);
    } finally {
      await context.close();
    }
  });

  it("sentGesture finds an admitted gesture even when the page cancels its POST", async () => {
    let admitted = false;
    let releasePost!: () => void;
    const postReleased = new Promise<void>((resolve) => {
      releasePost = resolve;
    });
    const pageHtml = Buffer.from(`<!doctype html>
      <div class="lf-floating-panel" data-lf-rest="row">
        <div class="lf-fp-field"><leaf-text tabindex="0" contenteditable="true" style="display:block;width:200px;height:40px"></leaf-text></div>
      </div>
      <script>
        document.querySelector("leaf-text").addEventListener("keydown", async (e) => {
          if (e.key !== "Enter" || (!e.metaKey && !e.ctrlKey)) return;
          e.preventDefault();
          const cancel = new AbortController();
          fetch("/api/event", {
            method: "POST",
            signal: cancel.signal,
            body: JSON.stringify({ kind: "comment", attempt: "a1" }),
          }).catch(() => {});
          for (;;) {
            const state = await (await fetch("/api/state")).json();
            if (state.events.some((event) => event.attempt === "a1")) break;
          }
          cancel.abort();
        });
      </script>`);

    const server = http.createServer((req, res) => {
      if (req.method === "POST") {
        req.on("data", () => undefined);
        req.on("end", () => {
          admitted = true;
          // The server's answer comes after the page has given up the request.
          void postReleased.then(() => {
            if (!res.writableEnded) {
              res.writeHead(200, { "Content-Type": "application/json" });
              res.end("{}");
            }
          });
        });
        return;
      }
      if (req.url === "/") {
        res.writeHead(200, {
          "Content-Type": "text/html",
          "Content-Length": String(pageHtml.length),
        });
        res.end(pageHtml);
        return;
      }
      const events = admitted ? [{ id: "c1", attempt: "a1" }] : [];
      const body = Buffer.from(JSON.stringify({ events }));
      res.writeHead(200, {
        "Content-Type": "application/json",
        "Content-Length": String(body.length),
        "Leaf-Session-Reference": "123456789012",
      });
      res.end(body);
    });
    await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
    const port = (server.address() as { readonly port: number }).port;
    const origin = `http://127.0.0.1:${port}`;
    const context = await browser.newContext();
    try {
      const page = await context.newPage();
      await observeStartup(page);
      await page.goto(`${origin}/`);
      const session: BrowserSession = {
        context,
        page,
        failures: [],
        url: `${origin}/`,
        stateUrl: `${origin}/api/state`,
        state: {},
        headers: {},
        afterPost: null,
        pause: () => Effect.void,
      };
      const profile = new AgentProfile(0);
      const comment = await Effect.runPromise(
        makeBrowserEnd(session, null)
          .ask("r1", profile)
          .pipe(Effect.provide(TestLayer)),
      );
      expect(comment).toEqual({ id: "c1", attempt: "a1" });
      expect(profile.reference).toBe("123456789012");
    } finally {
      releasePost();
      await context.close();
      await new Promise<void>((resolve) => server.close(() => resolve()));
    }
  });
});
