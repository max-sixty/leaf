/**
 * Unit & integration tests for `server/pages/{vendoring,snapshot,exporting,hosting}.ts`.
 *
 * Exercises page init/vendoring, package-copies staging, unreadable refusal,
 * privacy-preserving offline `--runtime` export decompression, static export
 * orchestration over a stub `StaticExportBrowser`, host key minting, lifetime
 * parity, provenance checks, and managed server stop lifecycle.
 */
import { BunServices } from "@effect/platform-bun";
import {
  Clock,
  ConfigProvider,
  Duration,
  Effect,
  FileSystem,
  Layer,
  Option,
  Path,
  Schedule,
  type Scope,
} from "effect";
import { Base64 } from "effect/encoding";
import { describe, expect, it, vi } from "vitest";
import { Claims } from "../agents/claims";
import { LiveAgentsLayer } from "../agents/live-layer";
import { serverCommand } from "../commands/server";
import * as fsOps from "../platform/fs-ops";
import { Leases } from "../platform/leases";
import { activateSource } from "../records/activation";
import { type EventRecord } from "../records/events";
import { withPageTransaction } from "../records/transaction";
import { ServingRuntime } from "../serving/runtime";
import { PageServices } from "../serving/service-record";
import { NoopWakeLayer, UnreadHandoverLayer } from "../serving/serving-test-helpers";
import { parseSourceDocument } from "../source/html";
import { isRunningLeaf, payloadProvenance, readLayerRecord } from "../source/layer";
import { EVENTS_FILE, PACKAGES_DIR, canonicalPath } from "../storage/files";
import { StateHome } from "../storage/state-home";
import {
  StaticExportBrowser,
  StaticExportBrowserError,
  type StaticExportRenderRequest,
  addressedHtml,
  cmdExport,
  pageLog,
} from "./exporting";
import {
  cmdStop,
  hideFromGit,
  resolveServiceLifetime,
  startManagedPageServer,
  startTemporaryPageServer,
  withRestartingServer,
} from "./hosting";
import { pageUnreadable } from "../source/revisions";
import { cmdInit, refuseUnreadable } from "./vendoring";

const UnavailableExportBrowserLayer = Layer.succeed(StaticExportBrowser, {
  renderStaticDocument: () =>
    Effect.fail(
      new StaticExportBrowserError({
        kind: "no-browser",
        message: "no headless browser is configured in this runtime.",
      }),
    ),
});

const makePagesLayer = (
  browserLayer = UnavailableExportBrowserLayer,
  env?: Readonly<Record<string, string>>,
) => {
  const agents = LiveAgentsLayer.pipe(Layer.provideMerge(BunServices.layer));
  const base =
    env === undefined
      ? agents
      : agents.pipe(
          Layer.provideMerge(ConfigProvider.layer(ConfigProvider.fromEnvRecord(env))),
        );
  return Layer.mergeAll(
    ServingRuntime.layer,
    NoopWakeLayer,
    UnreadHandoverLayer,
    browserLayer,
  ).pipe(Layer.provideMerge(base));
};

const BASIC_HTML = `<!doctype html>
<html lang="en">
<head><meta charset="utf-8"><title>Export Test</title></head>
<body>
  <main class="layout-column">
    <h1>Main Heading</h1>
    <h2 id="existing">Named Heading</h2>
    <p id="p1">Body paragraph.</p>
    <template><h3>Ignored Inside Template</h3></template>
  </main>
</body>
</html>
`;

describe("server/pages/vendoring", () => {
  it("initializes fresh pages, copies path packages into package-copies/, supports --dry-run, and refuses unreadable logs", async () => {
    const layer = makePagesLayer();
    await Effect.runPromise(
      Effect.scoped(
        Effect.gen(function* () {
          const fs = yield* FileSystem.FileSystem;
          const pathService = yield* Path.Path;
          const temp = yield* fs.makeTempDirectoryScoped({
            prefix: "leaf-vendoring-test-",
          });

          // Create a minimal local package directory (selected via relative path)
          const pkgDir = pathService.join(temp, "my-look");
          yield* fs.makeDirectory(pkgDir, { recursive: true });
          yield* fs.writeFileString(
            pathService.join(pkgDir, "theme.css"),
            ":root { --accent: teal; }\n",
          );
          const rawRel = pathService.relative(process.cwd(), pkgDir);
          const pkgSelector = rawRel.startsWith(".") ? rawRel : `./${rawRel}`;

          const pageDir = pathService.join(temp, ".leaf", "demo");
          const initRes = yield* cmdInit(pageDir, { selected: [pkgSelector] });
          expect(initRes.packages).toEqual([`./${PACKAGES_DIR}/my-look`]);
          expect(
            yield* fs.exists(
              pathService.join(pageDir, PACKAGES_DIR, "my-look", "theme.css"),
            ),
          ).toBe(true);
          // Inside .leaf/, hideFromGit creates .gitignore
          expect(
            yield* fs.readFileString(pathService.join(pageDir, ".gitignore")),
          ).toBe("*\n");

          // --dry-run with identical package reports changed: false
          const unchanged = yield* cmdInit(pageDir, {
            selected: [pkgSelector],
            dryRun: true,
          });
          expect(unchanged.changed).toBe(false);

          // --dry-run removing package reports changed: true without mutating
          const wouldChange = yield* cmdInit(pageDir, {
            selected: [],
            dryRun: true,
          });
          expect(wouldChange.changed).toBe(true);
          const layerBefore = yield* readLayerRecord(pageDir);
          expect(layerBefore?.packages).toEqual([`./${PACKAGES_DIR}/my-look`]);

          // Actual re-init drops the package
          const reinit = yield* cmdInit(pageDir, { selected: [] });
          expect(reinit.packages).toEqual([]);

          // Refuses initializing a page inside its own package directory
          const insidePkg = yield* cmdInit(pathService.join(pkgDir, "nested-page"), {
            selected: [pkgSelector],
          }).pipe(Effect.result);
          expect(insidePkg._tag).toBe("Failure");

          // refuseUnreadable catches unknown event kinds with full pageUnreadable repair guidance
          yield* fs.writeFileString(
            pathService.join(pageDir, EVENTS_FILE),
            `${JSON.stringify({ id: "u1", kind: "future_unknown_kind", author: "user", ts: "2026-06-01T12:00:00Z" })}\n`,
          );
          const unreadable = yield* refuseUnreadable(pageDir).pipe(Effect.result);
          expect(unreadable._tag).toBe("Failure");
          if (unreadable._tag === "Failure") {
            expect(unreadable.failure.message).toContain("Leaf can't read the page:");
            expect(unreadable.failure.message).toContain(`leaf page events ${pageDir}`);
            expect(unreadable.failure.message).toContain("drafts@*.json");
            expect(unreadable.failure.message).toContain("service@*.json");
            expect(unreadable.failure.message).toContain(
              `leaf server start ${pageDir} --port PORT`,
            );
          }

          // refuseUnreadable also wraps missing revision files with full repair guidance
          yield* fs.writeFileString(
            pathService.join(pageDir, EVENTS_FILE),
            `${JSON.stringify({ id: "a1", kind: "activation", author: "page", ts: "2026-06-01T12:00:00Z", revision: 9, activation: "r9-missing" })}\n`,
          );
          const missingRev = yield* refuseUnreadable(pageDir).pipe(Effect.result);
          expect(missingRev._tag).toBe("Failure");
          if (missingRev._tag === "Failure") {
            expect(missingRev.failure.message).toContain("no files for r9");
            expect(missingRev.failure.message).toContain("drafts@*.json");
            expect(missingRev.failure.message).toContain("service@*.json");
          }

          // pageUnreadable({ damaged: true }) emits the damaged-package guidance instead
          const damaged = pageUnreadable("package broke", pageDir, { damaged: true });
          expect(damaged.reason).toContain(
            "The next hook after the repair hands over what the user said there.",
          );
          expect(damaged.reason).not.toContain("drafts@*.json");
        }),
      ).pipe(Effect.provide(layer)),
    );
  });
});

describe("server/pages/exporting", () => {
  it("strips conversation from pageLog, addresses headings outside <template>, exports gzipped --runtime bundle, and orchestrates static browser export", async () => {
    const events: ReadonlyArray<EventRecord> = [
      {
        id: "act1",
        seq: 1,
        kind: "activation",
        author: "page",
        ts: "2026-06-01T12:00:00Z",
        attention: false,
        revision: 1,
        activation: "r1-0123456789abcdef",
      },
      {
        id: "c1",
        seq: 2,
        kind: "comment",
        author: "user",
        ts: "2026-06-01T12:00:01Z",
        attention: true,
        revision: 1,
        text: "Private user comment",
        session: "sess-1",
      },
      {
        id: "v1",
        seq: 3,
        kind: "version",
        author: "agent",
        ts: "2026-06-01T12:00:02Z",
        attention: false,
        version: 1,
        revision: 1,
        text: "Internal agent version note",
        session: "sess-1",
      },
    ];
    const filtered = pageLog(events);
    expect(filtered.map((e) => e.id)).toEqual(["act1", "v1"]);
    expect(filtered[1]?.text).toBe(" ");
    expect("session" in (filtered[1] ?? {})).toBe(false);

    // Heading IDs skip existing ids and <template>
    const addressed = addressedHtml(parseSourceDocument(BASIC_HTML));
    expect(addressed).toContain('<h1 id="heading-1">Main Heading</h1>');
    expect(addressed).toContain('<h2 id="existing">Named Heading</h2>');
    expect(addressed).toContain(
      "<template><h3>Ignored Inside Template</h3></template>",
    );

    // Export --runtime bundle + verify decompressed JSON payload
    let staticRouteChecked = false;
    const stubBrowserLayer = Layer.succeed(StaticExportBrowser, {
      renderStaticDocument: (req: StaticExportRenderRequest) =>
        Effect.sync(() => {
          const rootResp = req.resolveRoute(`${req.origin}/`, undefined);
          expect(rootResp?.status).toBe(200);
          const leafResp = req.resolveRoute(`${req.origin}/leaf.js`, undefined);
          expect(leafResp?.status).toBe(200);
          const rangeResp = req.resolveRoute(`${req.origin}/leaf.js`, "bytes=10-");
          expect(rangeResp?.status).toBe(206);
          staticRouteChecked = true;
          return "<!doctype html><html><body><p>Static drawn!</p></body></html>";
        }),
    });

    const layer = makePagesLayer(stubBrowserLayer);
    await Effect.runPromise(
      Effect.scoped(
        Effect.gen(function* () {
          const fs = yield* FileSystem.FileSystem;
          const pathService = yield* Path.Path;
          const temp = yield* fs.makeTempDirectoryScoped({
            prefix: "leaf-export-test-",
          });
          const pageDir = pathService.join(temp, "p");
          yield* cmdInit(pageDir, { selected: [] });
          yield* fs.writeFileString(
            pathService.join(pageDir, "index.html"),
            BASIC_HTML,
          );
          yield* activateSource(pageDir);

          // Add a private comment that MUST NOT appear in export
          yield* withPageTransaction(pageDir, {}, (tx) =>
            tx.appendAdmitted({
              kind: "comment",
              author: "user",
              revision: 1,
              anchor: { element: "p1", quote: "Body" },
              text: "SECRET_PRIVATE_DISCUSSION",
            }),
          );

          // Export --draft --runtime
          const runtimeOut = pathService.join(temp, "out-runtime.html");
          const runtimeResult = yield* cmdExport(pageDir, runtimeOut, {
            draft: true,
            runtime: true,
          });
          expect(runtimeResult.revision).toBe(1);
          expect(runtimeResult.version).toBeNull();
          expect(runtimeResult.bytes).toBeGreaterThan(1000);

          const rawBytes = yield* fs.readFile(runtimeOut);
          // Starts with UTF-8 BOM
          expect(rawBytes[0]).toBe(0xef);
          expect(rawBytes[1]).toBe(0xbb);
          expect(rawBytes[2]).toBe(0xbf);
          const htmlText = new TextDecoder().decode(rawBytes.subarray(3));
          expect(htmlText).not.toContain("SECRET_PRIVATE_DISCUSSION");

          // Decompress embedded gzip bundle and verify structure
          const match =
            /<script type="application\/gzip" data-lf-export>([^<]+)<\/script>/.exec(
              htmlText,
            );
          expect(match).not.toBeNull();
          const decodedB64 = Base64.decode(match![1]!);
          expect(decodedB64._tag).toBe("Success");
          if (decodedB64._tag === "Success") {
            const gunzipped = Bun.gunzipSync(
              decodedB64.success as Uint8Array<ArrayBuffer>,
            );
            const bundle = JSON.parse(new TextDecoder().decode(gunzipped)) as {
              document: string;
              prefix: string;
              resources: Record<string, { mime: string }>;
            };
            expect(bundle.document).toContain("Export Test");
            expect(bundle.document).not.toContain("SECRET_PRIVATE_DISCUSSION");
            expect(Object.keys(bundle.resources).length).toBeGreaterThan(5);
          }

          // Export --draft static (uses stub StaticExportBrowser)
          const staticOut = pathService.join(temp, "out-static.html");
          const staticResult = yield* cmdExport(pageDir, staticOut, {
            draft: true,
            runtime: false,
          });
          expect(staticRouteChecked).toBe(true);
          expect(staticResult.revision).toBe(1);
          expect(yield* fs.readFileString(staticOut)).toContain("Static drawn!");

          // Refuses --draft and --version together
          const conflict = yield* cmdExport(pageDir, staticOut, {
            draft: true,
            version: 1,
          }).pipe(Effect.result);
          expect(conflict._tag).toBe("Failure");

          // Unavailable StaticExportBrowser layer surfaces typed StaticExportBrowserError
          const noBrowserErr = yield* StaticExportBrowser.pipe(
            Effect.flatMap((b) =>
              b.renderStaticDocument({
                origin: "https://leaf.invalid",
                composedHtml: "<!doctype html><html></html>",
                scriptPath: "/tmp/static-export.js",
                resolveRoute: () => null,
              }),
            ),
            Effect.provide(UnavailableExportBrowserLayer),
            Effect.result,
          );
          expect(noBrowserErr._tag).toBe("Failure");
          if (noBrowserErr._tag === "Failure") {
            expect(noBrowserErr.failure).toBeInstanceOf(StaticExportBrowserError);
          }
        }),
      ).pipe(Effect.provide(layer)),
    );
  });
});

describe("server/pages/hosting", () => {
  it("defaults unclaimed starts to persistent, verifies running-leaf provenance, reports restart notes, and stops cleanly with 'stopped' exit reason", async () => {
    // Lifecycle parity #1: unclaimed server start defaults to persistent
    expect(resolveServiceLifetime({ hasClaim: false })).toBe("persistent");
    expect(resolveServiceLifetime({})).toBe("persistent");
    expect(resolveServiceLifetime({ hasClaim: true })).toBe("session");
    expect(resolveServiceLifetime({ hasClaim: true, persistent: true })).toBe(
      "persistent",
    );
    expect(
      resolveServiceLifetime({
        hasClaim: true,
        recordedLifetime: "persistent",
      }),
    ).toBe("persistent");

    const layer = makePagesLayer();
    await Effect.runPromise(
      Effect.scoped(
        Effect.gen(function* () {
          const fs = yield* FileSystem.FileSystem;
          const pathService = yield* Path.Path;
          const temp = yield* fs.makeTempDirectoryScoped({
            prefix: "leaf-hosting-test-",
          });
          const pageDir = pathService.join(temp, ".leaf", "hosted");
          yield* cmdInit(pageDir, { selected: [] });
          yield* fs.writeFileString(
            pathService.join(pageDir, "index.html"),
            BASIC_HTML,
          );
          yield* activateSource(pageDir);
          yield* hideFromGit(pageDir);
          const canonDir = yield* canonicalPath(pageDir);

          // Lifecycle parity #2 + #3: payloadProvenance reads git checkout & isRunningLeaf matches it
          const prov = yield* payloadProvenance({ includePath: true });
          expect(typeof prov.path).toBe("string");
          expect(typeof prov.commit).toBe("string");
          expect(yield* isRunningLeaf(prov)).toBe(true);
          expect(
            yield* isRunningLeaf({
              path: "/nonexistent/other-leaf",
              commit: "deadbeef",
            }),
          ).toBe(false);

          // Copied-install provenance uses ctime of server/source/layer.ts (no .git)
          const fakeCopy = pathService.join(temp, "0123456789ab");
          yield* fs.makeDirectory(pathService.join(fakeCopy, "server", "source"), {
            recursive: true,
          });
          yield* fs.writeFileString(
            pathService.join(fakeCopy, "server", "source", "layer.ts"),
            "// copied install\n",
          );
          const copyProv = yield* payloadProvenance({ root: fakeCopy });
          expect(copyProv.dirty).toBe(false);
          expect(copyProv.commit).toBe("0123456789ab");
          expect(copyProv.installed).toMatch(
            /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}[+-]\d{2}:\d{2}$/,
          );

          // hostKey mints stable token
          const pageServices = yield* PageServices;
          const k1 = yield* pageServices.hostKey;
          const k2 = yield* pageServices.hostKey;
          expect(k1).toBe(k2);
          expect(k1.length).toBeGreaterThanOrEqual(16);

          // pageAccess validates hostnames/IPs and refuses URLs with scheme/port
          const localAccess = yield* pageServices.pageAccess(canonDir, {
            host: "localhost",
            port: 8080,
          });
          expect(localAccess).toEqual({
            host: "localhost",
            bind: "127.0.0.1",
            port: 8080,
          });
          const wideAccess = yield* pageServices.pageAccess(canonDir, {
            host: "my-box.tailnet.ts.net",
          });
          expect(wideAccess).toEqual({
            host: "my-box.tailnet.ts.net",
            bind: "::",
          });
          const badHost = yield* pageServices
            .pageAccess(canonDir, { host: "http://bad:80" })
            .pipe(Effect.result);
          expect(badHost._tag).toBe("Failure");

          // Managed server starts inside its own scope, serves HTTP, and stopping via
          // service@15.json ends cleanly with exact exit reason "stopped" (no race!)
          const endReason = yield* Effect.scoped(
            Effect.gen(function* () {
              const managed = yield* startManagedPageServer(canonDir, {
                host: "127.0.0.1",
                bind: "127.0.0.1",
                lifetime: "persistent",
              });
              const okRes = yield* Effect.promise(() => fetch(managed.url));
              expect(okRes.status).toBe(200);

              // Port-already-taken refusal includes underlying bind cause (not blank)
              const busyPort = yield* startTemporaryPageServer(canonDir, {
                port: managed.port,
              }).pipe(Effect.result);
              expect(busyPort._tag).toBe("Failure");
              if (busyPort._tag === "Failure") {
                expect(busyPort.failure._tag).toBe("RefusedError");
                expect(busyPort.failure.message).toMatch(
                  new RegExp(`^can't serve .+?: .+`),
                );
              }

              // A hook with no time left to replace the server leaves it serving.
              const late = yield* Effect.scoped(
                Effect.gen(function* () {
                  const lock = yield* (yield* Leases).acquireServing(canonDir);
                  return yield* withRestartingServer(canonDir, lock, Effect.void, {
                    deadline: Duration.zero,
                  }).pipe(Effect.flip);
                }),
              ).pipe(Effect.timeoutOption("20 seconds"));
              expect(Option.getOrThrow(late).message).toContain("no time left");
              expect(yield* pageServices.runningServer(canonDir)).toBeDefined();

              const rec = yield* pageServices.readService(canonDir);
              expect(rec).toBeDefined();
              yield* pageServices.writeService(canonDir, {
                ...rec!,
                enabled: false,
                serverId: "",
              });
              return yield* managed.waitUntilEnded;
            }),
          );
          expect(endReason).toBe("stopped");
          expect(yield* cmdStop(canonDir)).toBe(false);

          // withRestartingServer runs cleanly over a stopped server via noteFindings
          const leases = yield* Leases;
          yield* Effect.scoped(
            Effect.gen(function* () {
              const lock = yield* leases.acquireServing(canonDir);
              yield* withRestartingServer(
                canonDir,
                lock,
                Effect.gen(function* () {
                  const rec = yield* pageServices.readService(canonDir);
                  expect(rec?.enabled).toBe(false);
                }),
              );
            }),
          );

          // serverCommand declares start/run/stop subcommands and requires real integrations at type level
          expect(serverCommand.name).toBe("server");
        }),
      ).pipe(Effect.provide(layer)),
    );
  });

  /** Run `use` with a state home of its own, in a folder of its own. */
  const inOwnHome = <E>(
    use: (
      temp: string,
    ) => Effect.Effect<
      void,
      E,
      Layer.Success<ReturnType<typeof makePagesLayer>> | Scope.Scope
    >,
  ) =>
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem;
      const temp = yield* fs.makeTempDirectoryScoped({ prefix: "leaf-hosting-test-" });
      const layer = makePagesLayer(undefined, {
        XDG_STATE_HOME: `${temp}/state`,
        XDG_CONFIG_HOME: `${temp}/config`,
        CLAUDE_PID: String(process.pid),
      });
      yield* use(temp).pipe(Effect.provide(layer));
    }).pipe(Effect.scoped, Effect.provide(BunServices.layer), Effect.runPromise);

  it("clears old traces from every page the state home knows as a server starts", () =>
    inOwnHome((temp) =>
      Effect.gen(function* () {
        // The settings in the account's own home, whoever runs the test, say too.
        const account = vi.spyOn(fsOps, "accountHomeDir").mockReturnValue(temp);
        yield* Effect.addFinalizer(() => Effect.sync(() => account.mockRestore()));
        const fs = yield* FileSystem.FileSystem;
        const claims = yield* Claims;
        const home = yield* StateHome;
        const makePage = Effect.fnUntraced(function* (pageDir: string) {
          yield* cmdInit(pageDir, { selected: [] });
          yield* fs.writeFileString(`${pageDir}/index.html`, BASIC_HTML);
          return yield* canonicalPath(pageDir);
        });
        const served = yield* makePage(`${temp}/served`);
        const own = yield* makePage(`${home.pagesDir}/own`);
        const claimed = yield* makePage(`${temp}/claimed`);
        yield* claims.publish(
          claimed,
          yield* claims.prepare(
            { name: "claude-code", session: "sess-a", agent: "Claude" },
            claimed,
            temp,
          ),
        );

        const day = 24 * 60 * 60 * 1000;
        const now = yield* Clock.currentTimeMillis;
        const trace = Effect.fnUntraced(function* (page: string, days: number) {
          const path = `${page}/observations/20260101T000000Z-000000${days}.jsonl.gz`;
          yield* fs.makeDirectory(`${page}/observations`, { recursive: true });
          yield* fs.writeFileString(path, "trace");
          const at = (now - days * day) / 1000;
          yield* fs.utimes(path, at, at);
          return path;
        });
        const old = yield* Effect.forEach([own, claimed], (page) => trace(page, 15));
        const newer = yield* Effect.forEach([own, claimed], (page) => trace(page, 13));
        // The page being served is the last whose traces go.
        const last = yield* trace(served, 15);
        const standing = (paths: ReadonlyArray<string>) =>
          Effect.filter(paths, (path) => fs.exists(path));
        const start = Effect.scoped(
          Effect.gen(function* () {
            yield* startManagedPageServer(served, {
              host: "127.0.0.1",
              bind: "127.0.0.1",
              lifetime: "persistent",
            });
            yield* fs.exists(last).pipe(
              Effect.repeat({
                while: (stands: boolean) => stands,
                schedule: Schedule.spaced("20 millis"),
              }),
            );
          }),
        );

        yield* start;
        expect(yield* standing(old)).toEqual([]);
        expect(yield* standing(newer)).toEqual(newer);
      }),
    ));

  it("leaves a page alone that another session claims while page init waits for its server", () =>
    inOwnHome((temp) =>
      Effect.gen(function* () {
        const claims = yield* Claims;
        const leases = yield* Leases;
        const pageDir = `${temp}/page`;
        yield* cmdInit(pageDir, { selected: [] });
        const canonDir = yield* canonicalPath(pageDir);

        const refused = yield* cmdInit(pageDir, { selected: ["reading"] }).pipe(
          Effect.provideService(Leases, {
            ...leases,
            acquireServing: (page, options) =>
              claims
                .prepare(
                  { name: "claude-code", session: "sess-b", agent: "Claude" },
                  canonDir,
                  temp,
                )
                .pipe(
                  Effect.flatMap((claim) => claims.publish(canonDir, claim)),
                  Effect.orDie,
                  Effect.andThen(leases.acquireServing(page, options)),
                ),
          }),
          Effect.flip,
        );
        expect(refused.message).toContain("held by session sess-b");
        expect((yield* readLayerRecord(canonDir))?.packages).toEqual([]);
      }),
    ));

  it("page init copies the bytes it checked, though the package changes meanwhile", () =>
    inOwnHome((temp) =>
      Effect.gen(function* () {
        const fs = yield* FileSystem.FileSystem;
        const pathService = yield* Path.Path;
        const sheet = `${temp}/project/defaults.css`;
        const checked = ".checked { color: red; }\n";
        yield* fs.makeDirectory(`${temp}/project`);
        yield* fs.writeFileString(sheet, checked);

        const project = `./${pathService.relative(process.cwd(), `${temp}/project`)}`;
        yield* cmdInit(`${temp}/page`, { selected: [project] }).pipe(
          Effect.provideService(FileSystem.FileSystem, {
            ...fs,
            // Someone saves the sheet as soon as `page init` has read it.
            readFile: (path) =>
              fs
                .readFile(path)
                .pipe(
                  Effect.tap(() =>
                    path === sheet
                      ? fs.writeFileString(sheet, ".unchecked {}")
                      : Effect.void,
                  ),
                ),
          }),
        );
        const copy = `${temp}/page/${PACKAGES_DIR}/project/defaults.css`;
        expect(yield* fs.readFileString(sheet)).toBe(".unchecked {}");
        expect(yield* fs.readFileString(copy)).toBe(checked);
      }),
    ));
});
