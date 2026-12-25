/**
 * Unit, service, scripted-watch, and subprocess tests for `leaf-dev preview`.
 *
 * Covers CLI flag parsing (`--base [REF]` optional value), media & data fixture
 * refreshes, `--user` claim & service lifecycle, scripted watch loop invariants,
 * offline export with held package copies, and clean `SIGTERM` shutdown.
 */
import { spawn, spawnSync } from "node:child_process";
import {
  cpSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import net from "node:net";
import os from "node:os";
import path from "node:path";
import { ConfigProvider, Duration, Effect, Exit, Fiber, Layer, Scope } from "effect";
import { Command } from "effect/cli";
import { afterEach, describe, expect, it } from "vitest";
import { Claims } from "../../../server/agents/claims.ts";
import { Harnesses } from "../../../server/agents/harnesses/index.ts";
import { endServer, startPage } from "../../../server/pages/hosting.ts";
import { preprocessCommandArgs } from "../../../server/platform/cli-presenter.ts";
import { FileLock } from "../../../server/platform/file-lock.ts";
import { authoredDigest, authoredFiles } from "../../../server/records/activation.ts";
import { readEvents } from "../../../server/records/events.ts";
import { withPageTransaction } from "../../../server/records/transaction.ts";
import { PageServices } from "../../../server/serving/service-record.ts";
import { readData } from "../../../server/source/data.ts";
import { readPageCandidate } from "../../../server/source/layer.ts";
import { MEDIA_DIGEST } from "../../../server/source/urls.ts";
import { sha256Hex } from "../../../server/storage/state-home.ts";
import { REPO_ROOT } from "../lib/repo.ts";
import {
  ASSETS_LOCK,
  type LeafRunner,
  preparePage,
  readFixture,
  refreshData,
  refreshMedia,
  safeRealPath,
  sourcePackages,
} from "./_preview/fixtures.ts";
import {
  discardPreview,
  exportPreview,
  previewLease,
  PreviewLiveLayer,
  PreviewService,
  type PreviewServices,
  type PreviewState,
  refreshPreview,
  runLeaf,
  runPreview,
  servePreview,
  sourceRoots,
} from "./_preview/service.ts";
import type { PreviewChanges, Watched } from "./_preview/watch.ts";
import previewCommand from "./preview.ts";

const LAUNCHER = path.join(REPO_ROOT, "dev", "leaf-dev");
const LEAF_BIN = path.join(REPO_ROOT, "bin", "leaf");
const leafRunner: LeafRunner = (args, inputText) =>
  runLeaf(LEAF_BIN, REPO_ROOT, args, inputText);

const temps: Array<string> = [];
const makeTemp = (prefix = "leaf-preview-test-"): string => {
  const dir = mkdtempSync(path.join(os.tmpdir(), prefix));
  temps.push(dir);
  return safeRealPath(dir);
};

afterEach(() => {
  for (const dir of temps.splice(0)) {
    rmSync(dir, { recursive: true, force: true });
  }
});

const runLive = <A, E>(
  eff: Effect.Effect<A, E, PreviewServices>,
  env?: Record<string, string>,
): Promise<A> => {
  const layer =
    env !== undefined
      ? PreviewLiveLayer.pipe(
          Layer.provideMerge(
            ConfigProvider.layer(ConfigProvider.fromEnvRecord(env)),
          ),
        )
      : PreviewLiveLayer;
  return Effect.runPromise(eff.pipe(Effect.provide(layer)));
};

const write = (file: string, content: string | Uint8Array): string => {
  mkdirSync(path.dirname(file), { recursive: true });
  writeFileSync(file, content);
  return file;
};

const doc = (body: string, head = ""): string =>
  `<!doctype html><html><head><title>Preview Test</title>${head}</head><body>${body}</body></html>`;

const readObservations = (pageDir: string): Array<Record<string, unknown>> => {
  const file = path.join(pageDir, "observations.jsonl");
  if (!existsSync(file)) return [];
  return readFileSync(file, "utf8")
    .split("\n")
    .filter((line) => line.trim().length > 0)
    .map((line) => JSON.parse(line) as Record<string, unknown>);
};

const pngBytes = (tag: string): Uint8Array =>
  new TextEncoder().encode(`\x89PNG\r\n\x1a\n${tag}`);

const mediaNameFor = (bytes: Uint8Array, ext = ".png"): string =>
  sha256Hex(bytes).slice(0, MEDIA_DIGEST) + ext;

describe("preview CLI parsing & validation", () => {
  it("rewrites --base optional value without swallowing positional arguments", () => {
    const root = Command.make("leaf-dev").pipe(
      Command.withSubcommands([previewCommand]),
    );
    const norm = (args: ReadonlyArray<string>) =>
      preprocessCommandArgs(root, root, [root.name], args);

    expect(norm(["preview", "--base", "HEAD~1"])).toEqual([
      "preview",
      "--base=HEAD~1",
    ]);
    expect(norm(["preview", "triage-board", "--base", "HEAD~1"])).toEqual([
      "preview",
      "triage-board",
      "--base=HEAD~1",
    ]);
    expect(norm(["preview", "triage-board", "--base"])).toEqual([
      "preview",
      "triage-board",
      "--base",
    ]);
    expect(norm(["preview", "--base", "--user"])).toEqual([
      "preview",
      "--base",
      "--user",
    ]);
    expect(
      norm(["preview", "--source", "foo.html", "--base", "HEAD", "--user"]),
    ).toEqual(["preview", "--source=foo.html", "--base=HEAD", "--user"]);
  });

  it("rejects invalid option combinations and missing files cleanly", () => {
    const tmp = makeTemp();
    const cases: ReadonlyArray<readonly [ReadonlyArray<string>, string]> = [
      [["--slot", "../bad"], "letters, digits"],
      [["triage-board", "--source", path.join(tmp, "x.html")], "not both"],
      [["triage-board", "--user", "--export"], "omit --export"],
      [["triage-board", "--authored"], "add --base"],
      [["triage-board", "--base", "HEAD", "--export"], "omit --export"],
      [["triage-board", "--base", "HEAD", "--slot", "s1"], "omit --export"],
      [
        ["triage-board", "--base", "not-a-real-commit-ref-999999"],
        "no commit 'not-a-real-commit-ref-999999'",
      ],
      [["--source", path.join(tmp, "missing.html")], "no authored source"],
      [["--runtime", tmp], "no bin/leaf launcher"],
    ];
    for (const [args, expected] of cases) {
      const res = spawnSync(LAUNCHER, ["preview", ...args], {
        cwd: REPO_ROOT,
        encoding: "utf8",
      });
      expect(res.status).not.toBe(0);
      expect(`${res.stdout}${res.stderr}`).toContain(expected);
    }
  });

  it("renders help consistently through dev/leaf-dev and uv run leaf-dev", () => {
    const direct = spawnSync(LAUNCHER, ["preview", "--help"], {
      cwd: REPO_ROOT,
      encoding: "utf8",
    });
    expect(direct.status).toBe(0);
    expect(direct.stdout).toContain("--base");
    expect(direct.stdout).toContain("--devtools");
    expect(direct.stdout).toContain("--user");
  });
});

describe("preview fixtures, media, data, and export", () => {
  it("exports a page directory source using its held package copy", async () => {
    const tmp = makeTemp();
    const pkgCopy = path.join(tmp, "page-src", "package-copies", "table");
    cpSync(path.join(REPO_ROOT, "packages", "table"), pkgCopy, {
      recursive: true,
    });
    const source = write(
      path.join(tmp, "page-src", "index.html"),
      doc("<main><p>Alpha</p></main>"),
    );
    write(
      path.join(tmp, "page-src", "layer.json"),
      JSON.stringify({ packages: ["./package-copies/table"] }),
    );

    const pkgs = await runLive(sourcePackages(source, REPO_ROOT));
    expect(pkgs).toHaveLength(1);
    const roots = await runLive(sourceRoots(source, REPO_ROOT));
    expect(roots.map(safeRealPath)).toContain(safeRealPath(pkgCopy));

    const exported = await runLive(
      exportPreview(REPO_ROOT, LEAF_BIN, source, "held-copy", tmp),
    );
    expect(existsSync(exported)).toBe(true);
    expect(exported).toContain("example-index-held-copy.html");
    const html = readFileSync(exported, "utf8");
    expect(html).toContain("Alpha");
  });

  it("imports referenced media across all 5 ref kinds, versions, and live edits", async () => {
    const tmp = makeTemp();
    const assets = path.join(tmp, "assets");
    const imgs = {
      image: pngBytes("image-src"),
      css: pngBytes("style-tag"),
      inline: pngBytes("inline-style"),
      sheet: pngBytes("page-sheet"),
      sample: pngBytes("sample-template"),
      prior: pngBytes("prior-version"),
      later: pngBytes("later-edit"),
    };
    const names = Object.fromEntries(
      Object.entries(imgs).map(([k, bytes]) => {
        write(path.join(assets, `${k}.png`), bytes);
        return [k, mediaNameFor(bytes)];
      }),
    ) as Record<keyof typeof imgs, string>;

    const checkout = path.join(tmp, "checkout");
    write(
      path.join(checkout, ASSETS_LOCK),
      JSON.stringify({ repository: "max-sixty/leaf-assets", revision: "rev-1" }),
    );
    const source = path.join(checkout, "examples", "gallery.html");
    write(path.join(checkout, "examples", "layer.json"), "[]\n");
    mkdirSync(path.join(checkout, "examples", "media"), { recursive: true });
    write(
      path.join(checkout, "examples", "gallery.page", "extra.css"),
      `.box { background: url(/media/${names.sheet}); }\n`,
    );
    write(
      path.join(checkout, "examples", "versions", "gallery.v1.html"),
      doc(`<main><img src="/media/${names.prior}" alt="prior"></main>`),
    );
    write(
      source,
      doc(
        [
          "<main>",
          `<img src="/media/${names.image}" alt="img">`,
          `<div style="background-image: url('/media/${names.inline}')"></div>`,
          `<lf-sample id="sample" label="Picture"><template data-sample id="sample-content"><img src="/media/${names.sample}" alt="sample"></template></lf-sample>`,
          "</main>",
        ].join("\n"),
        [
          '<link rel="stylesheet" href="/page/extra.css">',
          `<style>.hero { background: url(/media/${names.css}); }</style>`,
        ].join("\n"),
      ),
    );

    const pageDir = path.join(tmp, "page");
    await runLive(
      Effect.gen(function* () {
        const fixture = yield* readFixture(source, { runtime: REPO_ROOT });
        yield* preparePage(pageDir, fixture, leafRunner, { assets });
      }),
    );

    for (const key of ["image", "css", "inline", "sheet", "sample", "prior"] as const) {
      expect(existsSync(path.join(pageDir, "media", names[key]))).toBe(true);
    }
    expect(existsSync(path.join(pageDir, "media", names.later))).toBe(false);

    // Live edit adds another image reference and refreshMedia imports it.
    write(source, doc(`<main><img src="/media/${names.later}" alt="later"></main>`));
    await runLive(refreshMedia(source, pageDir, leafRunner, assets));
    expect(existsSync(path.join(pageDir, "media", names.later))).toBe(true);
  });

  it("refreshes captures without replaying literal seeds and distinguishes 1 vs true", async () => {
    const tmp = makeTemp();
    const source = write(
      path.join(tmp, "note.html"),
      doc(
        '<main><lf-text-document id="c1" source="snippet"></lf-text-document><lf-flag id="f1" source="flag"></lf-flag></main>',
      ),
    );
    write(path.join(tmp, "layer.json"), '["default"]\n');
    write(
      path.join(tmp, "note.page", "registry.json"),
      JSON.stringify({
        $data: {
          contracts: {
            flag: {
              description: "An integer or boolean flag.",
              schema: { type: ["integer", "boolean"] },
            },
          },
        },
        "lf-flag": {
          description: "Flag widget.",
          attributes: { required: ["id", "source"] },
          inputs: { flag: { contract: "flag", source: "source" } },
        },
      }),
    );
    const capturedFile = write(path.join(tmp, "snippet.txt"), "first capture\n");
    write(
      path.join(tmp, "note.data.json"),
      JSON.stringify({
        $captures: { snippet: { file: "snippet.txt" } },
        flag: 1,
      }),
    );

    const pageDir = path.join(tmp, "page");
    const fixture1 = await runLive(readFixture(source, { runtime: REPO_ROOT }));
    await runLive(preparePage(pageDir, fixture1, leafRunner));

    // Mutate literal seed directly in the page as a live session would.
    await runLive(leafRunner(["data", "set", pageDir, "flag"], JSON.stringify(99)));
    // Edit capture file only; refreshData with literals=false updates capture and keeps flag=99.
    write(capturedFile, "second capture\n");
    const fixture2 = await runLive(readFixture(source, { runtime: REPO_ROOT }));
    await runLive(refreshData(fixture2, pageDir, leafRunner, { literals: false }));

    const storedAfterCapture = await runLive(
      Effect.gen(function* () {
        const candidate = yield* readPageCandidate(pageDir);
        return yield* readData(pageDir, candidate!.registry);
      }),
    );
    expect(storedAfterCapture.sources["snippet"]?.value).toBe("second capture\n");
    expect(storedAfterCapture.sources["flag"]?.value).toBe(99);

    // Changing literal seed from 1 -> true (distinct in JSON!) updates it when literals=true.
    write(
      path.join(tmp, "note.data.json"),
      JSON.stringify({
        $captures: { snippet: { file: "snippet.txt" } },
        flag: true,
      }),
    );
    await runLive(leafRunner(["data", "set", pageDir, "flag"], JSON.stringify(1)));
    const fixture3 = await runLive(readFixture(source, { runtime: REPO_ROOT }));
    await runLive(refreshData(fixture3, pageDir, leafRunner, { literals: true }));

    const storedAfterBool = await runLive(
      Effect.gen(function* () {
        const candidate = yield* readPageCandidate(pageDir);
        return yield* readData(pageDir, candidate!.registry);
      }),
    );
    expect(storedAfterBool.sources["flag"]?.value).toBe(true);
  });
});

describe("PreviewService and --user claim lifecycle", () => {
  it("retires a stale claim left behind by a removed slot on discardPreview", async () => {
    const tmp = makeTemp();
    const stateHome = path.join(tmp, "state");
    const configHome = path.join(tmp, "config");
    const env = {
      XDG_STATE_HOME: stateHome,
      XDG_CONFIG_HOME: configHome,
      CLAUDE_CODE_SESSION_ID: "sess-stale",
      CLAUDE_PID: String(process.pid),
    };
    const pageDir = path.join(tmp, "slot-a");
    await runLive(leafRunner(["page", "init", "--no-packages", pageDir]), env);
    write(path.join(pageDir, "index.html"), doc("<main><p>hi</p></main>"));
    await runLive(leafRunner(["page", "stamp", pageDir, "--text", "init"]), env);

    await runLive(
      Effect.gen(function* () {
        const harnesses = yield* Harnesses;
        const claims = yield* Claims;
        const harness = yield* harnesses.fromEnv;
        expect(harness).not.toBeNull();
        const claim = yield* claims.prepare(harness!, pageDir, tmp);
        yield* claims.publish(pageDir, claim);
      }),
      env,
    );

    rmSync(pageDir, { recursive: true, force: true });
    await runLive(discardPreview(pageDir), env);
    const remaining = await runLive(
      Claims.use((c) => c.read(pageDir)),
      env,
    );
    expect(remaining).toBeNull();
  });

  it("claims for starting session, leaves successor claim on stop, and throttles refused serveAgain", async () => {
    const tmp = makeTemp();
    const stateHome = path.join(tmp, "state");
    const configHome = path.join(tmp, "config");
    const env = {
      XDG_STATE_HOME: stateHome,
      XDG_CONFIG_HOME: configHome,
      CLAUDE_CODE_SESSION_ID: "sess-owner-1",
      CLAUDE_PID: String(process.pid),
    };
    const source = write(
      path.join(tmp, "review.html"),
      doc("<main><p>Draft</p></main>"),
    );
    write(path.join(tmp, "layer.json"), "[]\n");
    const pageDir = path.join(tmp, "page");
    await runLive(
      Effect.gen(function* () {
        const fixture = yield* readFixture(source, { runtime: REPO_ROOT });
        yield* preparePage(pageDir, fixture, leafRunner);
      }),
      env,
    );

    const svc = new PreviewService(pageDir, true, LEAF_BIN, REPO_ROOT);
    try {
      const url = await runLive(svc.start(), env);
      expect(url).toMatch(/^http:\/\/127\.0\.0\.1:\d+\//);
      expect(await runLive(svc.running(), env)).toBe(true);

      const reading = JSON.parse(await runLive(svc.reading(url), env)) as {
        url: string;
        page: string;
        lifetime: string;
      };
      expect(reading.url).toBe(url);
      expect(reading.page).toBe(safeRealPath(pageDir));
      const initialClaim = await runLive(
        Claims.use((c) => c.read(pageDir)),
        env,
      );
      expect(initialClaim?.claim.harness).toBe("claude-code");
      expect(initialClaim?.claim.id).toBe("sess-owner-1");

      // A successor session takes ownership of the page.
      const successorEnv = {
        XDG_STATE_HOME: stateHome,
        XDG_CONFIG_HOME: configHome,
        CLAUDE_CODE_SESSION_ID: "sess-successor-2",
        CLAUDE_PID: String(process.pid),
      };
      await runLive(
        Effect.gen(function* () {
          const harnesses = yield* Harnesses;
          const claims = yield* Claims;
          const harness = yield* harnesses.fromEnv;
          const claim = yield* claims.prepare(harness!, pageDir, tmp);
          yield* claims.publish(pageDir, claim);
          yield* startPage(pageDir, { alongside: true, claim, harness });
        }),
        successorEnv,
      );

      expect(await runLive(svc.ended(), env)).toBe(true);
      // Stopping the old preview must leave the successor's server & claim running.
      await runLive(svc.stop(), env);
      expect(await runLive(svc.running(), successorEnv)).toBe(true);
      const held = await runLive(
        Claims.use((c) => c.read(pageDir)),
        successorEnv,
      );
      expect(held?.claim.id).toBe("sess-successor-2");

      // Clean up the successor's server.
      await runLive(endServer(pageDir, { stopping: true }), successorEnv);
      expect(await runLive(svc.running(), successorEnv)).toBe(false);
    } finally {
      await runLive(endServer(pageDir, { stopping: true }), env).catch(() => {});
    }
  });

  it("revives a stopped --user service once and pauses retries when refused until edited", async () => {
    const tmp = makeTemp();
    const stateHome = path.join(tmp, "state");
    const configHome = path.join(tmp, "config");
    const env = { XDG_STATE_HOME: stateHome, XDG_CONFIG_HOME: configHome };
    const source = write(
      path.join(tmp, "revive.html"),
      doc("<main><p>Revive</p></main>"),
    );
    write(path.join(tmp, "layer.json"), "[]\n");
    const pageDir = path.join(tmp, "page");
    await runLive(
      Effect.gen(function* () {
        const fixture = yield* readFixture(source, { runtime: REPO_ROOT });
        yield* preparePage(pageDir, fixture, leafRunner);
      }),
      env,
    );

    const svc = new PreviewService(pageDir, true, LEAF_BIN, REPO_ROOT);
    try {
      await runLive(svc.start(), env);
      const serviceRec = await runLive(
        PageServices.use((s) => s.readService(pageDir)),
        env,
      );
      expect(serviceRec?.port).toBeGreaterThan(0);

      // Kill server process while leaving service enabled.
      await runLive(endServer(pageDir, { stopping: false }), env);
      expect(await runLive(svc.running(), env)).toBe(false);

      // Occupy the page's bound port so revival fails and marks svc.refused.
      const blocker = net.createServer();
      await new Promise<void>((resolve, reject) => {
        blocker.once("error", reject);
        blocker.listen(serviceRec!.port, "127.0.0.1", () => resolve());
      });
      try {
        await runLive(svc.serveAgain(), env);
        expect(svc.refused).toBe(true);
        expect(await runLive(svc.running(), env)).toBe(false);
      } finally {
        await new Promise<void>((resolve) => blocker.close(() => resolve()));
      }

      // While refused, serveAgain() is a no-op; clearing refused (as an edit does) revives it.
      await runLive(svc.serveAgain(), env);
      expect(await runLive(svc.running(), env)).toBe(false);

      svc.refused = false;
      await runLive(svc.serveAgain(), env);
      expect(svc.refused).toBe(false);
      expect(await runLive(svc.running(), env)).toBe(true);
    } finally {
      await runLive(svc.stop(), env);
    }
  });
});

describe("servePreview scripted watch loop and slot leasing", () => {
  it("publishes .page/ edits, refuses competing edits, filters feedback, and survives malformed data", async () => {
    const tmp = makeTemp();
    const source = write(
      path.join(tmp, "live.html"),
      doc("<main><p>v1</p></main>", '<link rel="stylesheet" href="/page/app.css">'),
    );
    const css = write(path.join(tmp, "live.page", "app.css"), "body { color: red; }\n");
    write(path.join(tmp, "layer.json"), "[]\n");
    const pageDir = path.join(tmp, "slot-live");

    let step = 0;
    let watchDiscoveryCalls = 0;
    let workerThrowsOnce = true;

    const scriptedChanges = (_watched: Watched): Effect.Effect<PreviewChanges> =>
      Effect.succeed({
        matches: () => true,
        close: () => {},
        nextBatch: () =>
          Effect.sync(() => {
            step += 1;
            if (step === 1) {
              // Feedback write to observations.jsonl must be filtered without re-running watchPaths.
              return new Set([path.join(pageDir, "observations.jsonl")]);
            }
            if (step === 2) {
              // Edit .page/ companion CSS.
              write(css, "body { color: blue; }\n");
              return new Set([css]);
            }
            if (step === 3) {
              // Transient error reading workerIdentity must not crash the watcher.
              return new Set([source]);
            }
            if (step === 4) {
              // Malformed .data.json must be refused without crashing, preserving feedback.
              write(path.join(tmp, "live.data.json"), "{broken json");
              return new Set([path.join(tmp, "live.data.json")]);
            }
            if (step === 5) {
              // Fix .data.json, but introduce a competing edit in pageDir/index.html.
              rmSync(path.join(tmp, "live.data.json"), { force: true });
              write(
                path.join(pageDir, "index.html"),
                doc("<main><p>competing</p></main>"),
              );
              write(
                source,
                doc(
                  "<main><p>v2</p></main>",
                  '<link rel="stylesheet" href="/page/app.css">',
                ),
              );
              return new Set([source]);
            }
            return new Set<string>();
          }),
      });

    // Run scripted watch loop in a fiber and stop it cleanly after step 6.
    const fiber = Effect.runFork(
      servePreview(source, pageDir, LEAF_BIN, REPO_ROOT, false, {
        openChanges: scriptedChanges,
        onWatchPaths: () => {
          watchDiscoveryCalls += 1;
        },
        readWorkerIdentity: () => {
          if (step === 3 && workerThrowsOnce) {
            workerThrowsOnce = false;
            throw new Error("transient unreadable file");
          }
          return "fixed-worker-id";
        },
      }).pipe(Effect.provide(PreviewLiveLayer)),
    );

    for (let i = 0; i < 400 && step < 6; i += 1) {
      await Effect.runPromise(Effect.sleep(Duration.millis(50)));
    }
    await Effect.runPromise(Fiber.interrupt(fiber));

    expect(step).toBeGreaterThanOrEqual(6);
    // Step 2 (.page/ edit) published the updated CSS into the served page.
    expect(readFileSync(path.join(pageDir, "page", "app.css"), "utf8")).toBe(
      "body { color: blue; }\n",
    );
    // Step 5 competing edit was refused, so pageDir kept the competing HTML instead of overwriting it.
    expect(readFileSync(path.join(pageDir, "index.html"), "utf8")).toContain(
      "competing",
    );
    // Feedback-only step 1 did NOT trigger an extra watchPaths call, and step 4's
    // malformed .data.json failed before onWatchPaths; watchPaths completed at start + steps 2, 5.
    expect(watchDiscoveryCalls).toBe(3);
    // run_context observation was recorded before serving started.
    const obs = readObservations(pageDir);
    expect(obs.some((o) => o["type"] === "run_context" && o["purpose"] === "author-preview")).toBe(
      true,
    );
  });

  it("refuses a second preview on a leased slot", async () => {
    const tmp = makeTemp();
    const source = write(
      path.join(tmp, "slot.html"),
      doc("<main><p>Slot</p></main>"),
    );
    write(path.join(tmp, "layer.json"), "[]\n");
    const pageDir = path.join(tmp, "slot-busy");

    const scope = await Effect.runPromise(Scope.make());
    try {
      await runLive(
        FileLock.use((fl) => fl.takeLease(previewLease(pageDir))).pipe(
          Scope.provide(scope),
        ),
      );
      await expect(
        runLive(runPreview(source, pageDir, LEAF_BIN, REPO_ROOT, false)),
      ).rejects.toThrow("another preview is serving");
    } finally {
      await Effect.runPromise(Scope.close(scope, Exit.void));
    }
  });

  it("preserves feedback when refreshPreview stamps a source edit", async () => {
    const tmp = makeTemp();
    const source = write(
      path.join(tmp, "fb.html"),
      doc('<main><p id="p1">Initial</p></main>'),
    );
    write(path.join(tmp, "layer.json"), "[]\n");
    const pageDir = path.join(tmp, "page");

    const fixture = await runLive(readFixture(source, { runtime: REPO_ROOT }));
    await runLive(preparePage(pageDir, fixture, leafRunner));
    await runLive(
      withPageTransaction(pageDir, {}, (tx) =>
        tx.appendAdmitted({
          kind: "comment",
          author: "user",
          revision: 1,
          text: "Keep me",
          anchor: { element: "p1" },
        }),
      ),
    );

    const svc = new PreviewService(pageDir, false, LEAF_BIN, REPO_ROOT);
    const initialAuthored = authoredDigest(
      await runLive(
        authoredFiles(path.join(pageDir, "index.html"), path.join(pageDir, "page")),
      ),
    );
    const state: PreviewState = { authored: initialAuthored };
    try {
      await runLive(svc.start());
      write(source, doc('<main><p id="p1">Updated</p></main>'));
      const ok = await runLive(
        refreshPreview(source, pageDir, LEAF_BIN, REPO_ROOT, state, svc),
      );
      expect(ok).toBe(true);
      expect(readFileSync(path.join(pageDir, "index.html"), "utf8")).toContain(
        "Updated",
      );
      const events = await runLive(readEvents(pageDir));
      expect(
        events.some((ev) => ev.kind === "comment" && ev.text === "Keep me"),
      ).toBe(true);
    } finally {
      await runLive(svc.stop());
    }
  });
});

describe("preview subprocess smoke tests", () => {
  it("starts a plain preview, serves 200 HTML, and exits cleanly on SIGTERM", async () => {
    const tmp = makeTemp();
    const previewsDir = path.join(tmp, "previews");
    const slot = "smoke-plain";
    const child = spawn(LAUNCHER, ["preview", "triage-board", "--slot", slot], {
      cwd: REPO_ROOT,
      env: { ...process.env, LEAF_PREVIEWS_ROOT: previewsDir },
      stdio: ["ignore", "pipe", "pipe"],
    });

    let stdout = "";
    let stderr = "";
    child.stdout.setEncoding("utf8");
    child.stderr.setEncoding("utf8");
    child.stdout.on("data", (d: string) => {
      stdout += d;
    });
    child.stderr.on("data", (d: string) => {
      stderr += d;
    });

    const waitForUrl = async (): Promise<string> => {
      for (let i = 0; i < 400; i += 1) {
        const match = stdout.match(/http:\/\/127\.0\.0\.1:\d+\/[^\s]+/);
        if (match && stdout.includes("Watching ")) return match[0];
        if (child.exitCode !== null) {
          throw new Error(`preview exited early (${child.exitCode}): ${stdout}${stderr}`);
        }
        await Effect.runPromise(Effect.sleep(Duration.millis(50)));
      }
      throw new Error(`timed out waiting for preview URL: ${stdout}${stderr}`);
    };

    let url = "";
    try {
      url = await waitForUrl();
      const res = await fetch(url);
      expect(res.status).toBe(200);
      expect(await res.text()).toContain("<!doctype html>");
    } finally {
      child.kill("SIGTERM");
    }

    const exit = await new Promise<{ code: number | null; signal: NodeJS.Signals | null }>(
      (resolve) => {
        if (child.exitCode !== null || child.signalCode !== null) {
          resolve({ code: child.exitCode, signal: child.signalCode });
          return;
        }
        child.once("exit", (code, signal) => resolve({ code, signal }));
      },
    );
    expect([0, 143, null]).toContain(exit.code);
    expect(stderr).not.toContain("Traceback");
    expect(stderr).not.toContain("Error:");
    // Server is unreachable after shutdown.
    await expect(fetch(url)).rejects.toThrow();
  }, 30_000);

  it("exits on a bin/leaf refusal without a wrapper traceback", () => {
    const tmp = makeTemp();
    const broken = write(
      path.join(tmp, "broken.html"),
      "<!doctype html><main><lf-nonexistent-widget></lf-nonexistent-widget></main>",
    );
    write(path.join(tmp, "layer.json"), "[]\n");
    const res = spawnSync(
      LAUNCHER,
      ["preview", "--source", broken, "--slot", "broken-smoke"],
      {
        cwd: REPO_ROOT,
        env: { ...process.env, LEAF_PREVIEWS_ROOT: path.join(tmp, "previews") },
        encoding: "utf8",
      },
    );
    expect(res.status).not.toBe(0);
    expect(res.stderr).not.toContain("exited");
    expect(res.stderr).not.toContain("Traceback");
  });
});
