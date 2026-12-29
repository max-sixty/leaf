/**
 * Model and contract tests for page/message render checks: browser-judged widget
 * detection, browser-check gate summaries, reader viewport/engine/scheme selection,
 * snapshot lease scoping, and static message-check short-circuiting.
 */
import { BunServices } from "@effect/platform-bun";
import { assert, describe, it } from "@effect/vitest";
import { ConfigProvider, Effect, FileSystem, Layer, Path } from "effect";
import { LiveAgentsLayer } from "../agents/live-layer";
import { collectFindings } from "../platform/command-result";
import { FileLock } from "../platform/file-lock";
import { activateSource } from "../records/activation";
import { observeReader } from "../records/reader";
import { withPageTransaction } from "../records/transaction";
import { makeFinding } from "../render/findings";
import { formatRenderFinding } from "../render/format-finding";
import { outputFindings } from "../render/output-findings";
import { ServingRuntime } from "../serving/runtime";
import { NoopWakeLayer } from "../serving/serving-test-helpers";
import { parseSourceDocument } from "../source/html";
import {
  composePageFromSnapshots,
  readLayerPackages,
  readPageCandidate,
} from "../source/layer";
import { captureCandidateArtifact } from "../source/revisions";
import { EVENTS_FILE, canonicalPath } from "../storage/files";
import { checkMessageDraws, placesJudgedWidget } from "./drawing";
import { readBrowserEnvironment, summarizeBrowserCheck } from "./page-check";
import { capturePageSnapshot } from "./snapshot";
import { cmdInit } from "./vendoring";

const CHROME_UA =
  "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 " +
  "(KHTML, like Gecko) Chrome/135.0.0.0 Safari/537.36";

const readerPayload = (options?: {
  readonly width?: number;
  readonly height?: number;
  readonly colorScheme?: "light" | "dark";
  readonly userAgent?: string;
}) => ({
  viewport: { width: options?.width ?? 1280, height: options?.height ?? 720 },
  color_scheme: options?.colorScheme ?? "light",
  user_agent: options?.userAgent ?? CHROME_UA,
});

const makePagesLayer = (env?: Readonly<Record<string, string>>) => {
  const agents = LiveAgentsLayer.pipe(Layer.provideMerge(BunServices.layer));
  const base =
    env === undefined
      ? agents
      : agents.pipe(
          Layer.provideMerge(ConfigProvider.layer(ConfigProvider.fromUnknown(env))),
        );
  return Layer.mergeAll(ServingRuntime.layer, NoopWakeLayer).pipe(
    Layer.provideMerge(base),
  );
};

const PAGE_HTML = `<!doctype html>
<html lang="en">
<head><meta charset="utf-8"><title>Render check</title></head>
<body>
<main class="layout-column">
  <h1 id="t">Render check</h1>
  <h2 id="plan">Plan</h2>
  <p id="flag-first">First step.</p>
</main>
</body>
</html>
`;

describe("server/pages/render-check", () => {
  it.live(
    "sends a page to the browser when any native control sits inside a widget",
    () =>
      Effect.gen(function* () {
        const packages = yield* readLayerPackages({ packages: ["playground"] }, ".");
        const { registry } = yield* composePageFromSnapshots({
          packages,
          packageNames: ["playground"],
          pageRegistryPath: "registry.json",
          pageWidgets: [],
          layerPath: "layer.json",
        });
        const cases = [
          ['<input type="range" name="warmth">', true],
          ['<input type="range">', true],
          ['Warmth <output for="warmth"></output>', true],
          ["Warmth", false],
        ] as const;

        for (const [controls, judged] of cases) {
          const aside = `<aside><p>${controls}</p></aside>`;
          const inWidget = parseSourceDocument(
            `<lf-playground id="pg"><form>${aside}<button>Use these settings</button></form></lf-playground>`,
          );
          const outsideWidget = parseSourceDocument(`<main>${aside}</main>`);
          assert.strictEqual(placesJudgedWidget(inWidget, registry), judged, controls);
          assert.isFalse(placesJudgedWidget(outsideWidget, registry), controls);
        }
      }).pipe(Effect.provide(BunServices.layer)),
  );

  it.live(
    "names only the browser gates that actually read the page, and fails on invalid outputs",
    () =>
      Effect.gen(function* () {
        const pathService = yield* Path.Path;
        const gates = ["page code", "render check"];
        const desktop = { width: 1280, height: 720, from: "fixed" };
        const failed = makeFinding("page-report", {
          values: { text: "leaf: <lf-x> failed" },
        });
        const onlyPageCode = summarizeBrowserCheck(
          {
            gates,
            desktop,
            browser: "Chrome",
            pageCode: [failed],
            render: null,
            screens: null,
          },
          pathService,
        );
        assert.deepStrictEqual(onlyPageCode.json["asked"], gates);
        assert.deepStrictEqual(onlyPageCode.json["ran"], ["page code"]);
        assert.strictEqual(onlyPageCode.status, 1);

        const crashed = makeFinding("browser-error", {
          values: { error: "Target closed" },
        });
        const unreadRender = summarizeBrowserCheck(
          {
            gates,
            desktop,
            browser: "Chrome",
            pageCode: [],
            render: { findings: [crashed], complete: false, visuals: {} },
            screens: null,
          },
          pathService,
        );
        assert.deepStrictEqual(unreadRender.json["ran"], ["page code"]);
        assert.strictEqual(unreadRender.status, 0);

        const unreadCode = summarizeBrowserCheck(
          {
            gates: ["page code"],
            desktop,
            browser: "Chrome",
            pageCode: [crashed],
            render: null,
            screens: null,
          },
          pathService,
        );
        assert.deepStrictEqual(unreadCode.json["ran"], []);
        assert.strictEqual(unreadCode.status, 0);

        const undrawn = makeFinding("thread-not-drawn", {
          values: { thread: "t1", error: "no card" },
        });
        const drawn = summarizeBrowserCheck(
          {
            gates,
            desktop,
            browser: "Chrome",
            pageCode: [],
            render: { findings: [undrawn], complete: true, visuals: {} },
            screens: null,
          },
          pathService,
        );
        assert.deepStrictEqual(drawn.json["ran"], gates);
        assert.strictEqual(drawn.status, 1);

        // Output contract failures refuse both page and package quality checks.
        const registry = {
          $modules: { "lf-counter": "widgets/lf-counter.js" },
          $data: {
            contracts: {
              counts: {
                description: "Counter total.",
                schema: {
                  type: "object",
                  properties: { count: { type: "integer" } },
                  required: ["count"],
                },
              },
            },
          },
        } as never;
        const found = outputFindings(
          [
            {
              tag: "lf-counter",
              id: "count",
              output: "total",
              contract: "counts",
              value: { count: 2 },
            },
            {
              tag: "lf-counter",
              id: "count",
              output: "total",
              contract: "counts",
              value: { count: "wrong" },
            },
          ],
          registry,
        );
        assert.strictEqual(found.length, 1);
        const formatted = formatRenderFinding(found[0]!);
        assert.isTrue(formatted.refuses);
        assert.include(
          formatted.text,
          "<lf-counter id=count> (package producer): output 'total' value is invalid" +
            " for contract 'counts' at $.count:",
        );
        const outputCheck = summarizeBrowserCheck(
          {
            gates: ["render check"],
            desktop,
            browser: "Chrome",
            pageCode: [],
            render: { findings: found, complete: true, visuals: {} },
            screens: null,
          },
          pathService,
        );
        assert.strictEqual(outputCheck.status, 1);
      }).pipe(Effect.provide(BunServices.layer)),
  );

  it.live(
    "holds the page append lease only after executing the candidate artifact",
    () =>
      Effect.scoped(
        Effect.gen(function* () {
          const fs = yield* FileSystem.FileSystem;
          const pathService = yield* Path.Path;
          const fileLock = yield* FileLock;
          const realRuntime = yield* ServingRuntime;
          const tmp = yield* fs.makeTempDirectoryScoped({ prefix: "leaf-rc-lease-" });
          const pageDir = pathService.join(tmp, "page");
          yield* cmdInit(pageDir);
          const indexPath = pathService.join(pageDir, "index.html");
          yield* fs.writeFileString(indexPath, PAGE_HTML);
          yield* activateSource(pageDir);

          const eventsPath = pathService.join(
            yield* canonicalPath(pageDir),
            EVENTS_FILE,
          );
          const heldDuringExecute: Array<boolean> = [];
          const spyRuntime = ServingRuntime.of({
            ...realRuntime,
            executing: (artifact, dir) =>
              Effect.gen(function* () {
                heldDuringExecute.push(yield* fileLock.probeHeld(eventsPath));
                return yield* realRuntime.executing(artifact, dir);
              }),
          });

          const candidate = parseSourceDocument(yield* fs.readFileString(indexPath));
          yield* capturePageSnapshot(pageDir, candidate, 2, { url: "/" }).pipe(
            Effect.provideService(ServingRuntime, spyRuntime),
          );
          assert.deepStrictEqual(heldDuringExecute, [false]);
        }),
      ).pipe(Effect.provide(makePagesLayer())),
  );

  it.live(
    "captures a message render-check snapshot without reading any stored page version",
    () =>
      Effect.scoped(
        Effect.gen(function* () {
          const fs = yield* FileSystem.FileSystem;
          const pathService = yield* Path.Path;
          const tmp = yield* fs.makeTempDirectoryScoped({ prefix: "leaf-rc-msg-ver-" });
          const pageDir = pathService.join(tmp, "page");
          yield* cmdInit(pageDir, { selected: ["ui", "diff"] });
          const indexPath = pathService.join(pageDir, "index.html");

          for (const heading of ["Plan", "Second plan", "Third plan"]) {
            yield* fs.writeFileString(
              indexPath,
              PAGE_HTML.replace(
                '<h2 id="plan">Plan</h2>',
                `<h2 id="plan">${heading}</h2>`,
              ),
            );
            yield* activateSource(pageDir);
          }
          yield* withPageTransaction(pageDir, {}, (tx) =>
            tx.appendAdmitted({
              kind: "comment",
              author: "user",
              revision: 1,
              anchor: { element: "flag-first" },
              text: "Why lead with this?",
            }),
          );

          const revisionReads: Array<string> = [];
          const spyFs = FileSystem.makeNoop({
            ...fs,
            readFile: (filePath) => {
              if (filePath.includes("/revisions/")) revisionReads.push(filePath);
              return fs.readFile(filePath);
            },
            readFileString: (filePath, encoding) => {
              if (filePath.includes("/revisions/")) revisionReads.push(filePath);
              return fs.readFileString(filePath, encoding);
            },
          });

          const layer = yield* readPageCandidate(pageDir);
          assert.isNotNull(layer);
          const msgDoc = parseSourceDocument(
            '<!doctype html><html lang="en"><head><title>Message</title></head><body><main>' +
              '<lf-diff id="m-patch"><pre>\ndiff --git a/a.py b/a.py\n--- a/a.py\n' +
              "+++ b/a.py\n@@ -1 +1 @@\n-a = 1\n+a = 2\n</pre></lf-diff></main></body></html>",
          );
          const artifact = yield* captureCandidateArtifact(pageDir, msgDoc, layer!);
          const snapshot = yield* capturePageSnapshot(pageDir, msgDoc, 4, {
            url: "/",
            artifact,
            log: [],
          }).pipe(Effect.provideService(FileSystem.FileSystem, spyFs));
          assert.deepStrictEqual(revisionReads, []);
          assert.deepStrictEqual(snapshot.state.events, []);
        }),
      ).pipe(Effect.provide(makePagesLayer())),
  );

  it.live(
    "skips the browser in checkMessageDraws when static message checks refuse the body",
    () =>
      Effect.scoped(
        Effect.gen(function* () {
          const fs = yield* FileSystem.FileSystem;
          const pathService = yield* Path.Path;
          const tmp = yield* fs.makeTempDirectoryScoped({
            prefix: "leaf-rc-static-msg-",
          });
          const pageDir = pathService.join(tmp, "page");
          yield* cmdInit(pageDir, { selected: ["ui", "diff"] });
          yield* fs.writeFileString(pathService.join(pageDir, "index.html"), PAGE_HTML);
          yield* activateSource(pageDir);

          const runWithNotes = (body: string) =>
            collectFindings(checkMessageDraws(pageDir, "reply", body)).pipe(
              Effect.map(({ findings }) => findings),
            );

          const splitPre =
            '<lf-diff id="split">\n<pre>\n' +
            "diff --git a/a.py b/a.py\n--- a/a.py\n+++ b/a.py\n@@ -1,3 +1,3 @@\n" +
            " first\n\n-old\n+new\n</pre>\n</lf-diff>";
          const scriptBody =
            '<lf-diff id="scripted">\n<script type="text/plain">\n' +
            "diff --git a/a.py b/a.py\n--- a/a.py\n+++ b/a.py\n@@ -1 +1 @@\n-a\n+b\n" +
            "</script>\n</lf-diff>";
          const badAttr =
            '<lf-diff id="bad-attr" overflow="bogus">\n<pre>\n' +
            "diff --git a/a.py b/a.py\n--- a/a.py\n+++ b/a.py\n@@ -1 +1 @@\n-a\n+b\n" +
            "</pre>\n</lf-diff>";

          for (const bad of [splitPre, scriptBody, badAttr]) {
            assert.deepStrictEqual(yield* runWithNotes(bad), []);
          }

          // Non-vacuous check: a valid data-widget body reaches the browser gate (which
          // reports `no-browser` against the nonexistent executable configured below).
          const validDiff =
            '<lf-diff id="valid">\n<pre>\n' +
            "diff --git a/a.py b/a.py\n--- a/a.py\n+++ b/a.py\n@@ -1 +1 @@\n-a\n+b\n" +
            "</pre>\n</lf-diff>";
          const validNotes = yield* runWithNotes(validDiff);
          assert.isTrue(
            validNotes.some((n) => n.code === "no-browser"),
            JSON.stringify(validNotes),
          );
        }),
      ).pipe(
        Effect.provide(
          makePagesLayer({
            LEAF_BROWSER_EXECUTABLE: "/nonexistent-leaf-browser-for-unit-test",
          }),
        ),
      ),
  );

  it.live(
    "reads desktop viewport, engine, and color scheme from the last reported browser or pin",
    () =>
      Effect.scoped(
        Effect.gen(function* () {
          const fs = yield* FileSystem.FileSystem;
          const pathService = yield* Path.Path;
          const tmp = yield* fs.makeTempDirectoryScoped({ prefix: "leaf-rc-reader-" });
          const pageDir = pathService.join(tmp, "page");
          yield* fs.makeDirectory(pageDir, { recursive: true });

          const withPin = <A, E, R>(
            pin: string | undefined,
            effect: Effect.Effect<A, E, R>,
          ) =>
            effect.pipe(
              Effect.provide(
                ConfigProvider.layer(
                  ConfigProvider.fromUnknown(
                    pin === undefined ? {} : { LEAF_RENDER_VIEWPORT: pin },
                  ),
                ),
              ),
            );

          // Unviewed defaults.
          const unviewed = yield* withPin(undefined, readBrowserEnvironment(pageDir));
          assert.strictEqual(unviewed.desktop.width, 1280);
          assert.strictEqual(unviewed.desktop.height, 720);
          assert.isTrue(unviewed.desktop.from.startsWith("fixed, since no browser"));
          assert.strictEqual(unviewed.engine, "chromium");
          assert.strictEqual(unviewed.scheme, "light");

          // Last reported window wins.
          yield* observeReader(pageDir, readerPayload({ width: 900, height: 700 }));
          yield* observeReader(pageDir, readerPayload({ width: 1728, height: 999 }));
          assert.deepStrictEqual(
            (yield* withPin(undefined, readBrowserEnvironment(pageDir))).desktop,
            {
              width: 1728,
              height: 999,
              from: "the user's window",
            },
          );

          // Pinned to fixed, and invalid pin rejected.
          assert.deepStrictEqual(
            (yield* withPin("fixed", readBrowserEnvironment(pageDir))).desktop,
            {
              width: 1280,
              height: 720,
              from: "fixed, pinned by LEAF_RENDER_VIEWPORT",
            },
          );
          const badPin = yield* withPin(
            "1728x999",
            readBrowserEnvironment(pageDir),
          ).pipe(Effect.flip);
          assert.strictEqual(badPin._tag, "RefusedError");
          if (badPin._tag === "RefusedError") {
            assert.include(badPin.reason, "takes only 'fixed'");
          }

          // Engine tracks Gecko/Firefox desktop & Android, keeping iOS FxiOS and Chrome on Chromium.
          const agents: ReadonlyArray<readonly [string, "chromium" | "firefox"]> = [
            [
              "Mozilla/5.0 (Macintosh; Intel Mac OS X 10.15; rv:160.0) Gecko/20100101 Firefox/160.0",
              "firefox",
            ],
            [
              "Mozilla/5.0 (Android 14; Mobile; rv:160.0) Gecko/160.0 Firefox/160.0",
              "firefox",
            ],
            [
              "Mozilla/5.0 (iPhone; CPU iPhone OS 18_7 like Mac OS X) AppleWebKit/605.1.15" +
                " (KHTML, like Gecko) FxiOS/146.0 Mobile/15E148 Safari/605.1.15",
              "chromium",
            ],
            [CHROME_UA, "chromium"],
          ];
          for (const [ua, expectedEngine] of agents) {
            yield* observeReader(pageDir, readerPayload({ userAgent: ua }));
            assert.strictEqual(
              (yield* withPin(undefined, readBrowserEnvironment(pageDir))).engine,
              expectedEngine,
              ua,
            );
          }
          yield* observeReader(
            pageDir,
            readerPayload({ userAgent: agents[0]![0], colorScheme: "dark" }),
          );
          const darkFx = yield* withPin(undefined, readBrowserEnvironment(pageDir));
          assert.strictEqual(darkFx.engine, "firefox");
          assert.strictEqual(darkFx.scheme, "dark");
          const pinned = yield* withPin("fixed", readBrowserEnvironment(pageDir));
          assert.strictEqual(pinned.engine, "chromium");
          assert.strictEqual(pinned.scheme, "light");
        }),
      ).pipe(Effect.provide(BunServices.layer)),
  );
});
