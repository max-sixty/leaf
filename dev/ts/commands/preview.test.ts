/**
 * Unit, service, and scripted-watch tests for `leaf-dev preview`.
 *
 * Covers CLI validation (including `--base` and `--devtools` flag combinations),
 * media & data fixture refreshes, offline export with held package copies, slot
 * leasing, `--user` revival throttling, scripted watch loop invariants, and
 * non-blocking edits alongside live HTTP requests. `preview-process.test.ts` starts
 * and stops the command itself.
 */
import { spawnSync } from "node:child_process";
import {
  cpSync,
  existsSync,
  mkdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import net from "node:net";
import path from "node:path";
import {
  ConfigProvider,
  Deferred,
  Duration,
  Effect,
  Exit,
  Fiber,
  Layer,
  Scope,
} from "effect";
import { describe, expect, it } from "vitest";
import { Claims } from "../../../server/agents/claims.ts";
import { Harnesses } from "../../../server/agents/harnesses/index.ts";
import { endServer } from "../../../server/pages/hosting.ts";
import { FileLock } from "../../../server/platform/file-lock.ts";
import { authoredDigest, authoredFiles } from "../../../server/records/activation.ts";
import { readEvents } from "../../../server/records/events.ts";
import { withPageTransaction } from "../../../server/records/transaction.ts";
import { mediaName } from "../../../server/serving/media.ts";
import { PageServices } from "../../../server/serving/service-record.ts";
import { readData } from "../../../server/source/data.ts";
import { readPageCandidate } from "../../../server/source/layer.ts";
import { ASSETS_LOCK } from "../lib/leaf-assets.ts";
import {
  type LeafRunner,
  preparePage,
  readFixture,
  refreshData,
  refreshMedia,
  sourcePackages,
} from "../lib/page-fixtures.ts";
import { resolvePath } from "../lib/paths.ts";
import { REPO_ROOT } from "../lib/repo.ts";
import { useTempDirs } from "../test-helpers.ts";
import {
  discardPreview,
  exportPreview,
  makeTemporaryPreview,
  makeUserPreview,
  previewLease,
  PreviewLiveLayer,
  type PreviewServices,
  type PreviewState,
  refreshPreview,
  runLeaf,
  runPreview,
  servePreview,
  sourceRoots,
} from "./_preview/service.ts";
import {
  diffSnapshots,
  reconcileSnapshot,
  snapshotWatched,
  type Watched,
} from "./_preview/watch.ts";

const LAUNCHER = path.join(REPO_ROOT, "dev", "leaf-dev");
const LEAF_BIN = path.join(REPO_ROOT, "bin", "leaf");
const leafRunner: LeafRunner = (args, inputText) =>
  runLeaf(LEAF_BIN, REPO_ROOT, args, inputText);

const makeTemp = useTempDirs("leaf-preview-test-");

const runLive = <A, E>(
  eff: Effect.Effect<A, E, PreviewServices>,
  env?: Record<string, string>,
): Promise<A> => {
  const layer =
    env !== undefined
      ? PreviewLiveLayer.pipe(
          Layer.provideMerge(ConfigProvider.layer(ConfigProvider.fromEnvRecord(env))),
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

describe("preview CLI validation", () => {
  it("rejects invalid option combinations, --devtools conflicts, and missing files", () => {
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
      [["triage-board", "--devtools", "--user"], "--devtools"],
      [["triage-board", "--devtools", "--export"], "--devtools"],
      [["triage-board", "--devtools", "--base"], "--devtools"],
      [["triage-board", "--devtools-port", "4775", "--user"], "--devtools"],
      [["triage-board", "--trace", "--user"], "--trace"],
      [["triage-board", "--trace", "--export"], "--trace"],
      [["triage-board", "--trace", "--base"], "--trace"],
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

    // `--source=~/...` (where the shell leaves `~` unexpanded after `=`) expands against HOME.
    const tildeRes = spawnSync(
      LAUNCHER,
      ["preview", "--source=~/missing-tilde-page.html"],
      {
        cwd: REPO_ROOT,
        env: { ...process.env, HOME: tmp },
        encoding: "utf8",
      },
    );
    expect(tildeRes.status).not.toBe(0);
    expect(`${tildeRes.stdout}${tildeRes.stderr}`).toContain(
      `no authored source at ${path.join(tmp, "missing-tilde-page.html")}`,
    );
  });

  it("exits with Leaf's diagnostic and no wrapper message when stamping fails", () => {
    const tmp = makeTemp();
    const invalid = write(
      path.join(tmp, "invalid.html"),
      "<p>outside the document</p>",
    );
    const res = spawnSync(
      LAUNCHER,
      ["preview", "--source", invalid, "--slot", "bad-stamp"],
      {
        cwd: REPO_ROOT,
        env: { ...process.env, LEAF_PREVIEWS_ROOT: path.join(tmp, "previews") },
        encoding: "utf8",
      },
    );
    expect(res.status).toBe(1);
    expect(res.stdout).toContain("refusing to publish index.html:");
    expect(`${res.stdout}${res.stderr}`).not.toContain("exited");
    expect(`${res.stdout}${res.stderr}`).not.toContain("Traceback");
  });
});

describe("preview fixtures, media, data, and export", () => {
  it("exports a page directory source using its held package copy", async () => {
    const tmp = makeTemp();
    const pkgCopy = path.join(tmp, "page-src", "package-copies", "verdict");
    cpSync(path.join(REPO_ROOT, "tests", "fixtures", "packages", "verdict"), pkgCopy, {
      recursive: true,
    });
    const source = write(
      path.join(tmp, "page-src", "index.html"),
      doc("<main><p>Alpha</p></main>"),
    );
    write(
      path.join(tmp, "page-src", "layer.json"),
      JSON.stringify({ packages: ["./package-copies/verdict"] }),
    );

    const pkgs = await runLive(sourcePackages(source, REPO_ROOT));
    expect(pkgs).toHaveLength(1);
    const roots = await runLive(sourceRoots(source, REPO_ROOT));
    expect(roots.map(resolvePath)).toContain(resolvePath(pkgCopy));

    const exported = await runLive(
      exportPreview(REPO_ROOT, LEAF_BIN, source, "held-copy", tmp),
    );
    expect(existsSync(exported)).toBe(true);
    expect(exported).toContain("example-index-held-copy.html");
    expect(readFileSync(exported, "utf8")).toContain("Alpha");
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
        return [k, mediaName(bytes, ".png")];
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
        const fixture = yield* readFixture(source, {
          runtime: REPO_ROOT,
          assets,
          runLeaf: leafRunner,
        });
        yield* preparePage(pageDir, fixture, leafRunner, { assets });
      }),
    );

    for (const key of ["image", "css", "inline", "sheet", "sample", "prior"] as const) {
      expect(existsSync(path.join(pageDir, "media", names[key]))).toBe(true);
    }
    expect(existsSync(path.join(pageDir, "media", names.later))).toBe(false);

    write(source, doc(`<main><img src="/media/${names.later}" alt="later"></main>`));
    await runLive(refreshMedia(source, pageDir, leafRunner, { assets }));
    const imported = path.join(pageDir, "media", names.later);
    expect(existsSync(imported)).toBe(true);

    // The page keeps each picture it has shown, whatever becomes of the source's copy.
    const local = write(
      path.join(checkout, "examples", "media", names.later),
      pngBytes("changed bytes"),
    );
    await expect(
      runLive(refreshMedia(source, pageDir, leafRunner, { assets })),
    ).rejects.toThrow("use a new filename");
    rmSync(local);
    await runLive(refreshMedia(source, pageDir, leafRunner, { assets }));
    expect(Buffer.compare(readFileSync(imported), imgs.later)).toBe(0);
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
    const fixture1 = await runLive(
      readFixture(source, { runtime: REPO_ROOT, runLeaf: leafRunner }),
    );
    await runLive(preparePage(pageDir, fixture1, leafRunner));

    await runLive(leafRunner(["data", "set", pageDir, "flag"], JSON.stringify(99)));
    write(capturedFile, "second capture\n");
    const fixture2 = await runLive(
      readFixture(source, { runtime: REPO_ROOT, runLeaf: leafRunner }),
    );
    await runLive(refreshData(fixture2, pageDir, leafRunner, { literals: false }));

    const storedAfterCapture = await runLive(
      Effect.gen(function* () {
        const candidate = yield* readPageCandidate(pageDir);
        return yield* readData(pageDir, candidate!.registry);
      }),
    );
    expect(storedAfterCapture.sources["snippet"]?.value).toBe("second capture\n");
    expect(storedAfterCapture.sources["flag"]?.value).toBe(99);

    write(
      path.join(tmp, "note.data.json"),
      JSON.stringify({
        $captures: { snippet: { file: "snippet.txt" } },
        flag: true,
      }),
    );
    await runLive(leafRunner(["data", "set", pageDir, "flag"], JSON.stringify(1)));
    const fixture3 = await runLive(
      readFixture(source, { runtime: REPO_ROOT, runLeaf: leafRunner }),
    );
    await runLive(refreshData(fixture3, pageDir, leafRunner, { literals: true }));

    const storedAfterBool = await runLive(
      Effect.gen(function* () {
        const candidate = yield* readPageCandidate(pageDir);
        return yield* readData(pageDir, candidate!.registry);
      }),
    );
    expect(storedAfterBool.sources["flag"]?.value).toBe(true);
  });

  it("takes a source's seeded log in, and marks it as read by the agent", async () => {
    const tmp = makeTemp();
    const source = write(
      path.join(tmp, "note.html"),
      doc('<main><p id="p1">Due Monday.</p></main>'),
    );
    write(path.join(tmp, "layer.json"), '["default"]\n');
    write(
      path.join(tmp, "note.jsonl"),
      `${JSON.stringify({ kind: "comment", author: "user", id: "c1", revision: 1, text: "Friday?", anchor: { element: "p1" } })}\n`,
    );
    const pageDir = path.join(tmp, "page");
    const fixture = await runLive(
      readFixture(source, { runtime: REPO_ROOT, runLeaf: leafRunner }),
    );
    await runLive(preparePage(pageDir, fixture, leafRunner));

    const [comment, ack] = (await runLive(readEvents(pageDir))).slice(-2);
    expect(comment).toMatchObject({ kind: "comment", id: "c1" });
    expect(ack).toMatchObject({ kind: "ack", through: comment!.seq });
  });
});

describe("PreviewService and --user lifecycle", () => {
  it("retires a stale claim left behind by a removed slot on discardPreview", async () => {
    const tmp = makeTemp();
    const env = {
      XDG_STATE_HOME: path.join(tmp, "state"),
      XDG_CONFIG_HOME: path.join(tmp, "config"),
      CLAUDE_CODE_SESSION_ID: "sess-stale",
      CLAUDE_PID: String(process.pid),
    };
    const pageDir = path.join(tmp, "slot-a");
    await runLive(leafRunner(["page", "init", "--no-packages", pageDir]), env);
    write(path.join(pageDir, "index.html"), doc("<main><p>hi</p></main>"));
    await runLive(leafRunner(["page", "publish", pageDir, "--text", "init"]), env);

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

  it("revives a stopped --user service once and pauses retries when refused until edited", async () => {
    const tmp = makeTemp();
    const env = {
      XDG_STATE_HOME: path.join(tmp, "state"),
      XDG_CONFIG_HOME: path.join(tmp, "config"),
    };
    const source = write(
      path.join(tmp, "revive.html"),
      doc("<main><p>Revive</p></main>"),
    );
    write(path.join(tmp, "layer.json"), "[]\n");
    const pageDir = path.join(tmp, "page");
    await runLive(
      Effect.gen(function* () {
        const fixture = yield* readFixture(source, {
          runtime: REPO_ROOT,
          runLeaf: leafRunner,
        });
        yield* preparePage(pageDir, fixture, leafRunner);
      }),
      env,
    );

    await runLive(
      Effect.scoped(
        Effect.gen(function* () {
          const svc = yield* makeUserPreview(pageDir, LEAF_BIN, REPO_ROOT);
          yield* svc.start;
          const serviceRec = yield* PageServices.use((s) => s.readService(pageDir));
          expect(serviceRec?.port).toBeGreaterThan(0);

          yield* endServer(pageDir, { stopping: false });
          expect(yield* svc.running).toBe(false);

          yield* Effect.scoped(
            Effect.gen(function* () {
              yield* Effect.acquireRelease(
                Effect.tryPromise(
                  () =>
                    new Promise<net.Server>((resolve, reject) => {
                      const server = net.createServer();
                      server.once("error", reject);
                      server.listen(serviceRec!.port, "127.0.0.1", () =>
                        resolve(server),
                      );
                    }),
                ),
                (server) =>
                  Effect.promise(
                    () => new Promise<void>((resolve) => server.close(() => resolve())),
                  ),
              );
              yield* svc.serveAgain;
              expect(yield* svc.running).toBe(false);
            }),
          );

          yield* svc.serveAgain;
          expect(yield* svc.running).toBe(false);

          yield* svc.clearRefused;
          yield* svc.serveAgain;
          expect(yield* svc.running).toBe(true);
        }),
      ),
      env,
    );
  });
});

describe("servePreview scripted watch loop and slot leasing", () => {
  it("publishes .page/ and newly-added $captures edits, refuses competing edits, and survives malformed data", async () => {
    const tmp = makeTemp();
    const source = write(
      path.join(tmp, "live.html"),
      doc(
        '<main><p>v1</p><lf-text-document id="c1" source="extra"></lf-text-document></main>',
        '<link rel="stylesheet" href="/page/app.css">',
      ),
    );
    const css = write(path.join(tmp, "live.page", "app.css"), "body { color: red; }\n");
    const extraCapture = write(path.join(tmp, "extra.txt"), "capture-v1\n");
    write(path.join(tmp, "layer.json"), '["default"]\n');
    const pageDir = path.join(tmp, "slot-live");

    let step = 0;
    let watchDiscoveryCalls = 0;
    let workerThrowsOnce = true;
    const done = Deferred.makeUnsafe<void>();

    const scriptedTick = (): Effect.Effect<void> =>
      Effect.suspend(() => {
        step += 1;
        if (step === 1) {
          write(path.join(pageDir, "unrelated.txt"), "noise\n");
        } else if (step === 2) {
          write(css, "body { color: blue; }\n");
        } else if (step === 3) {
          write(
            source,
            doc(
              '<main><p>v1b</p><lf-text-document id="c1" source="extra"></lf-text-document></main>',
              '<link rel="stylesheet" href="/page/app.css">',
            ),
          );
        } else if (step === 4) {
          write(path.join(tmp, "live.data.json"), "{broken json");
        } else if (step === 5) {
          write(
            path.join(tmp, "live.data.json"),
            JSON.stringify({ $captures: { extra: { file: "extra.txt" } } }),
          );
        } else if (step === 6) {
          write(extraCapture, "capture-v2-updated\n");
        } else if (step === 7) {
          rmSync(path.join(tmp, "live.data.json"), { force: true });
          write(path.join(pageDir, "index.html"), doc("<main><p>competing</p></main>"));
          write(
            source,
            doc(
              "<main><p>v2</p></main>",
              '<link rel="stylesheet" href="/page/app.css">',
            ),
          );
        } else {
          Deferred.doneUnsafe(done, Exit.void);
          return Effect.never;
        }
        return Effect.sleep(Duration.millis(5));
      });

    const fiber = Effect.runFork(
      servePreview(source, pageDir, LEAF_BIN, REPO_ROOT, false, {
        nextTick: scriptedTick,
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

    await Effect.runPromise(
      Effect.raceFirst(Deferred.await(done), Fiber.await(fiber).pipe(Effect.asVoid)),
    );
    await Effect.runPromise(Fiber.interrupt(fiber));

    expect(step).toBeGreaterThanOrEqual(8);
    expect(readFileSync(path.join(pageDir, "page", "app.css"), "utf8")).toBe(
      "body { color: blue; }\n",
    );
    const candidate = await runLive(readPageCandidate(pageDir));
    const data = await runLive(readData(pageDir, candidate!.registry));
    expect(data.sources["extra"]?.value).toBe("capture-v2-updated\n");
    expect(readFileSync(path.join(pageDir, "index.html"), "utf8")).toContain(
      "competing",
    );
    // Initial + step 2 (.page/app.css) + step 5 (add $captures) + step 6 (edit extra.txt) + step 7 (competing refusal).
    expect(watchDiscoveryCalls).toBe(5);
    const obs = readObservations(pageDir);
    expect(
      obs.some((o) => o["type"] === "run_context" && o["purpose"] === "author-preview"),
    ).toBe(true);
  });

  it("refuses a second preview on a leased slot", async () => {
    const tmp = makeTemp();
    const source = write(path.join(tmp, "slot.html"), doc("<main><p>Slot</p></main>"));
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

  it("preserves feedback and serves HTTP concurrently while refreshPreview stamps edits", async () => {
    const tmp = makeTemp();
    const source = write(
      path.join(tmp, "fb.html"),
      doc('<main><p id="p1">Initial</p></main>'),
    );
    write(path.join(tmp, "layer.json"), "[]\n");
    const pageDir = path.join(tmp, "page");

    const fixture = await runLive(
      readFixture(source, { runtime: REPO_ROOT, runLeaf: leafRunner }),
    );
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

    const initialAuthored = authoredDigest(
      await runLive(
        authoredFiles(path.join(pageDir, "index.html"), path.join(pageDir, "page")),
      ),
    );
    const state: PreviewState = { authored: initialAuthored };
    await runLive(
      Effect.scoped(
        Effect.gen(function* () {
          const svc = yield* makeTemporaryPreview(pageDir);
          const url = yield* svc.start;
          const stateUrl = new URL(url);
          stateUrl.pathname = "/api/state";
          const eventUrl = new URL(url);
          eventUrl.pathname = "/api/event";

          // Drive concurrent comments and reads while stamping edits in the same event loop.
          for (let i = 1; i <= 3; i += 1) {
            write(source, doc(`<main><p id="p1">Updated ${i}</p></main>`));
            const [ok, postRes, getRes] = yield* Effect.all(
              [
                refreshPreview(source, pageDir, LEAF_BIN, REPO_ROOT, state, svc),
                Effect.promise(() =>
                  fetch(eventUrl, {
                    method: "POST",
                    headers: { "Content-Type": "application/json" },
                    body: JSON.stringify({
                      kind: "comment",
                      revision: 1,
                      text: `Concurrent ${i}`,
                      attempt: `concurrent-attempt-${String(i).padStart(4, "0")}`,
                    }),
                  }),
                ),
                Effect.promise(() => fetch(stateUrl)),
              ],
              { concurrency: "unbounded" },
            );
            expect(ok).toBe(true);
            const postBody = yield* Effect.promise(() => postRes.text());
            expect(postRes.status, postBody).toBe(200);
            expect(getRes.status).toBe(200);
          }

          expect(readFileSync(path.join(pageDir, "index.html"), "utf8")).toContain(
            "Updated 3",
          );
          const events = yield* readEvents(pageDir);
          expect(
            events.some((ev) => ev.kind === "comment" && ev.text === "Keep me"),
          ).toBe(true);
          expect(
            events.some((ev) => ev.kind === "comment" && ev.text === "Concurrent 3"),
          ).toBe(true);
        }),
      ),
    );
  });

  it("reconcileSnapshot keeps in-flight creations and deletions inside watched trees while seeding newly added roots", () => {
    const tmp = makeTemp();
    const mediaDir = path.join(tmp, "media");
    const first = write(path.join(mediaDir, "first.png"), "v1");
    const addedCapture = write(path.join(tmp, "extra.txt"), "capture-v1");
    const oldRoot = write(path.join(tmp, "old-pkg", "a.css"), "a {}");

    const previous: Watched = {
      paths: new Set([first, oldRoot]),
      trees: new Set([mediaDir, path.dirname(oldRoot)]),
    };
    const snapshot = snapshotWatched(previous);

    // Simulate edits that arrive while refreshPreview is still running:
    // `first` is removed and `second` is created inside the already-watched `media/` tree.
    rmSync(first);
    const second = write(path.join(mediaDir, "second.png"), "v2");

    const rebuilt: Watched = {
      paths: new Set([second, addedCapture]),
      trees: new Set([mediaDir]),
    };
    reconcileSnapshot(snapshot, previous, rebuilt);

    // Newly added capture outside previously watched roots is seeded so it does not re-trigger.
    expect(snapshot.has(addedCapture)).toBe(true);
    // Removed root is dropped from the snapshot.
    expect(snapshot.has(oldRoot)).toBe(false);
    // In-flight creation and deletion inside the already-watched `media/` tree remain visible on the next diff.
    const next = snapshotWatched(rebuilt);
    const reported = diffSnapshots(snapshot, next);
    expect(reported.has(first)).toBe(true);
    expect(reported.has(second)).toBe(true);
    expect(reported.has(addedCapture)).toBe(false);
  });

  it("flushes server Effect spans on scope exit only when makeTemporaryPreview enables tracing", async () => {
    const tmp = makeTemp();
    const source = write(
      path.join(tmp, "traced.html"),
      doc('<main><p id="p1">Trace preview</p></main>'),
    );
    const pageDir = path.join(tmp, "page");
    const traceFile = path.join(tmp, "preview.trace.json");
    const fixture = await runLive(
      readFixture(source, { runtime: REPO_ROOT, runLeaf: leafRunner }),
    );
    await runLive(preparePage(pageDir, fixture, leafRunner));

    await runLive(
      Effect.scoped(
        Effect.gen(function* () {
          const svc = yield* makeTemporaryPreview(pageDir, undefined, traceFile);
          const url = yield* svc.start;
          const docRes = yield* Effect.promise(() => fetch(url));
          expect(docRes.status).toBe(200);
          yield* Effect.promise(() => docRes.text());
        }),
      ),
    );

    expect(existsSync(traceFile)).toBe(true);
    const trace = JSON.parse(readFileSync(traceFile, "utf8")) as {
      readonly traceEvents: ReadonlyArray<{
        readonly name: string;
        readonly cat: string;
        readonly args: { readonly attributes?: Readonly<Record<string, unknown>> };
      }>;
    };
    const httpSpans = trace.traceEvents.filter((e) => e.cat === "server");
    expect(httpSpans.some((e) => e.args.attributes?.["http.route"] === "/")).toBe(true);
    expect(trace.traceEvents.some((e) => e.name === "Presence.presence")).toBe(true);
  });
});
