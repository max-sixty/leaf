/**
 * Unit & integration tests for `server/pages/{vendoring,snapshot,exporting,hosting}.ts`.
 *
 * Exercises page init/vendoring, package-copies staging, unreadable refusal,
 * privacy-preserving offline `--runtime` export decompression, host key
 * minting, lifetime parity, provenance checks, and managed server stop lifecycle.
 */
import { BunServices } from "@effect/platform-bun";
import {
  Clock,
  ConfigProvider,
  Deferred,
  Duration,
  Effect,
  Exit,
  Fiber,
  FileSystem,
  Layer,
  Option,
  Path,
  PlatformError,
  Ref,
  Schedule,
  Scope,
} from "effect";
import { ChildProcessSpawner } from "effect/process";
import { describe, expect, it, vi } from "vitest";
import { Claims } from "../agents/claims";
import { Hooks } from "../agents/hooks";
import { hookContext } from "../agents/test-helpers";
import {
  relPkg,
  runMainCli,
  runMainProcess,
  runMainCliWithStdin,
} from "../commands/cli-test-helpers";
import { cmdPageState } from "../commands/page-state";
import { serverCommand } from "../commands/server";
import { LiveLayer } from "../live-layer";
import { AdviceCollector } from "../platform/command-result";
import { FileLock } from "../platform/file-lock";
import { writeFiles } from "../platform/fs-test-helpers";
import * as fsOps from "../platform/fs-ops";
import { RefusedError, type StructuredFinding } from "../platform/refusals";
import { activateSource } from "../records/activation";
import { writeRefusal } from "../records/admission";
import { type EventRecord } from "../records/events";
import { readRenderReading, writeRenderReading } from "../records/render-reading";
import { withPageTransaction } from "../records/transaction";
import { bindConnection } from "../serving/connections";
import { judgePage, startPageServer } from "../serving/page-server";
import { ServingRuntime } from "../serving/runtime";
import { PageServices } from "../serving/service-record";
import {
  NoopWakeLayer,
  SharedServingRuntimeLayer,
} from "../serving/serving-test-helpers";
import { bindFile, hostBindingsPath } from "../source/file-bindings";
import { parseSourceDocument } from "../source/html";
import {
  LAYER_FILE,
  cmdReference,
  isRunningLeaf,
  installProvenance,
  readLayerPackages,
  readLayerPackagesRaw,
  readLayerRecord,
  readPageCandidate,
  resolvePackages,
  writeLayerRecord,
} from "../source/layer";
import { composeLayerFiles, composeLayerRegistry } from "../source/layer-sheets";
import { KERNEL_PROTOCOL, MODULES, type RegistryObject } from "../source/registry";
import {
  EVENTS_FILE,
  PACKAGES_DIR,
  canonicalPath,
  pluginRoot,
  startLog,
} from "../storage/files";
import { StateHome } from "../storage/state-home";
import { decodeExportBundle } from "./export-test-helpers";
import { addressedHtml, cmdExport, pageLog } from "./exporting";
import {
  cmdStop,
  handoffPage,
  hideFromGit,
  startManagedPageServer,
  startTemporaryPageServer,
  withRestartingServer,
} from "./hosting";
import { cmdPackageCheck } from "./packages";
import { checkPageStatic, cmdPageCheck } from "./page-check";
import { capturePageSnapshot } from "./snapshot";
import { pageUnreadable } from "../source/revisions";
import { cmdInit, refuseUnreadable } from "./vendoring";

const makePagesLayer = (env?: Readonly<Record<string, string>>) => {
  const agents = LiveLayer.pipe(Layer.provideMerge(BunServices.layer));
  const base =
    env === undefined
      ? agents
      : agents.pipe(
          Layer.provideMerge(ConfigProvider.layer(ConfigProvider.fromEnvRecord(env))),
        );
  return Layer.mergeAll(SharedServingRuntimeLayer, NoopWakeLayer).pipe(
    Layer.provideMerge(base),
  );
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

          // An event kind this Leaf doesn't know refuses the page only outside its range.
          yield* fs.writeFileString(
            pathService.join(pageDir, EVENTS_FILE),
            `${JSON.stringify({ id: "u1", kind: "future_unknown_kind", author: "user", ts: "2026-06-01T12:00:00Z" })}\n`,
          );
          yield* refuseUnreadable(pageDir);
          const layerPath = pathService.join(pageDir, LAYER_FILE);
          const inRange = yield* fs.readFileString(layerPath);
          yield* fs.writeFileString(
            layerPath,
            JSON.stringify({ format: "leaf-layer/0.1", packages: [] }),
          );
          const unreadable = yield* refuseUnreadable(pageDir).pipe(Effect.result);
          expect(unreadable._tag).toBe("Failure");
          if (unreadable._tag === "Failure") {
            expect(unreadable.failure.message).toContain("Leaf can't read the page:");
            expect(unreadable.failure.message).toContain(`leaf page events ${pageDir}`);
            expect(unreadable.failure.message).toContain("drafts.json");
            expect(unreadable.failure.message).toContain("service.json");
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
            expect(missingRev.failure.message).toContain("drafts.json");
            expect(missingRev.failure.message).toContain("service.json");
          }

          // refuseUnreadable also rejects an unreadable drafts.json and checkPageStatic reports it.
          yield* fs.writeFileString(pathService.join(pageDir, EVENTS_FILE), "");
          yield* fs.writeFileString(
            pathService.join(pageDir, "index.html"),
            "<!doctype html><html><head><title>Drafts</title></head><body><p>Hi</p></body></html>",
          );
          const draftsPath = pathService.join(pageDir, "drafts.json");
          yield* fs.writeFileString(
            draftsPath,
            JSON.stringify({ store: "s", version: "bad" }),
          );
          const badDrafts = yield* refuseUnreadable(pageDir).pipe(Effect.result);
          expect(badDrafts._tag).toBe("Failure");
          if (badDrafts._tag === "Failure") {
            expect(badDrafts.failure.message).toContain(draftsPath);
            expect(badDrafts.failure.message).toContain(
              "leaving the old `drafts.json` in the moved directory rather than copying it in",
            );
            expect(badDrafts.failure.message).not.toContain(
              "with the old `drafts.json` copied in",
            );
          }
          // Even when an earlier check (unknown event kind) fires first, pageUnreadable
          // still sees that drafts.json is unreadable and never tells the agent to copy it in.
          yield* fs.writeFileString(
            pathService.join(pageDir, EVENTS_FILE),
            `${JSON.stringify({ id: "e1", kind: "future_event", author: "user", ts: "2026-06-01T12:00:00Z" })}\n`,
          );
          const bothUnreadable = yield* refuseUnreadable(pageDir).pipe(Effect.result);
          expect(bothUnreadable._tag).toBe("Failure");
          if (bothUnreadable._tag === "Failure") {
            expect(bothUnreadable.failure.message).toContain("future_event");
            expect(bothUnreadable.failure.message).toContain(
              "leaving the old `drafts.json` in the moved directory rather than copying it in",
            );
            expect(bothUnreadable.failure.message).not.toContain(
              "with the old `drafts.json` copied in",
            );
          }
          yield* fs.writeFileString(layerPath, inRange);
          yield* fs.writeFileString(pathService.join(pageDir, EVENTS_FILE), "");
          const staticChecked = yield* checkPageStatic(pageDir);
          expect(staticChecked.status).toBe(1);
          expect(
            staticChecked.findings.some(
              (f) => f.code === "unreadable-drafts" && f.text.includes(draftsPath),
            ),
          ).toBe(true);
          yield* fs.remove(draftsPath);

          // pageUnreadable({ damaged: true }) emits the damaged-package guidance instead
          const damaged = yield* pageUnreadable("package broke", pageDir, {
            damaged: true,
          }).pipe(Effect.flip);
          expect(damaged.reason).toContain(
            "The next hook after the repair hands over what the user said there.",
          );
          expect(damaged.reason).not.toContain("drafts.json");
        }),
      ).pipe(Effect.provide(layer)),
    );
  });
});

describe("server/pages/exporting", () => {
  it("strips conversation from pageLog, addresses headings outside <template>, and exports a gzipped --runtime bundle", async () => {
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
    const layer = makePagesLayer();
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

          // Export the saved source with --runtime
          const runtimeOut = pathService.join(temp, "out-runtime.html");
          const runtimeResult = yield* cmdExport(pageDir, runtimeOut, {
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
          const bundle = decodeExportBundle(htmlText);
          expect(bundle.document).toContain("Export Test");
          expect(bundle.document).not.toContain("SECRET_PRIVATE_DISCUSSION");
          expect(Object.keys(bundle.resources).length).toBeGreaterThan(5);

          // The one version asked for isn't stamped
          const unstamped = yield* cmdExport(pageDir, runtimeOut, {
            version: 1,
          }).pipe(Effect.result);
          expect(unstamped._tag).toBe("Failure");
        }),
      ).pipe(Effect.provide(layer)),
    );
  });
});

describe("server/pages/hosting", () => {
  it("verifies running-leaf provenance, reports restart notes, and stops cleanly with 'stopped' exit reason", async () => {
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

          // Lifecycle parity #2 + #3: installProvenance reads git checkout & isRunningLeaf matches it
          const prov = yield* installProvenance({ includePath: true });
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
          const copyProv = yield* installProvenance({ root: fakeCopy });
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
          // service.json ends cleanly with exact exit reason "stopped" (no race!)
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
              const late = yield* withRestartingServer(canonDir, Effect.void, {
                deadline: Duration.zero,
              }).pipe(Effect.flip, Effect.timeoutOption("20 seconds"));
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
          yield* withRestartingServer(
            canonDir,
            Effect.gen(function* () {
              const rec = yield* pageServices.readService(canonDir);
              expect(rec?.enabled).toBe(false);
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
      const layer = makePagesLayer({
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
        const fileLock = yield* FileLock;
        const pageDir = `${temp}/page`;
        yield* cmdInit(pageDir, { selected: [] });
        const canonDir = yield* canonicalPath(pageDir);
        const eventsPath = `${canonDir}/${EVENTS_FILE}`;
        let claimed = false;

        const refused = yield* cmdInit(pageDir, { selected: ["reading"] }).pipe(
          Effect.provideService(FileLock, {
            ...fileLock,
            withLock: (filePath, use, opts) =>
              !claimed && filePath === eventsPath
                ? claims
                    .prepare(
                      { name: "claude-code", session: "sess-b", agent: "Claude" },
                      canonDir,
                      temp,
                    )
                    .pipe(
                      Effect.flatMap((claim) => claims.publish(canonDir, claim)),
                      Effect.tap(() => Effect.sync(() => (claimed = true))),
                      Effect.orDie,
                      Effect.andThen(fileLock.withLock(filePath, use, opts)),
                    )
                : fileLock.withLock(filePath, use, opts),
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

  it("keeps .leaf/ pages out of git status while preserving sibling user files", () =>
    inOwnHome((temp) =>
      Effect.gen(function* () {
        const fs = yield* FileSystem.FileSystem;
        const pathService = yield* Path.Path;
        const repo = pathService.join(temp, "repo");
        yield* fs.makeDirectory(repo);
        const initGit = Bun.spawnSync(["git", "init", "-q", repo]);
        expect(initGit.success).toBe(true);
        const status = () => {
          const ran = Bun.spawnSync([
            "git",
            "-C",
            repo,
            "status",
            "--porcelain",
            "-uall",
          ]);
          expect(ran.success).toBe(true);
          return ran.stdout.toString();
        };
        const pages = pathService.join(repo, ".leaf");
        yield* cmdInit(pathService.join(pages, "plan"));
        yield* fs.makeDirectory(pathService.join(pages, "review"), { recursive: true });
        yield* fs.writeFileString(
          pathService.join(pages, "review", "index.html"),
          "<h1>Review</h1>",
        );
        yield* cmdInit(pathService.join(pages, "review"));
        expect(status()).toBe("");

        yield* cmdInit(pathService.join(temp, "moved"));
        yield* fs.rename(
          pathService.join(temp, "moved"),
          pathService.join(pages, "moved"),
        );
        yield* handoffPage(pathService.join(pages, "moved"));
        expect(status()).toBe("");

        yield* fs.writeFileString(
          pathService.join(pages, "notes.md"),
          "The user's own\n",
        );
        expect(status()).toBe("?? .leaf/notes.md\n");
      }),
    ));

  it("renews older-Leaf layer records keeping packages, and refuses newer-Leaf records across every command without rewriting", () =>
    inOwnHome((temp) =>
      Effect.gen(function* () {
        const fs = yield* FileSystem.FileSystem;
        const pathService = yield* Path.Path;
        const env = { XDG_STATE_HOME: `${temp}/state` };
        const page = pathService.join(temp, "page");
        yield* cmdInit(page, { selected: ["reading", "diff"] });
        yield* fs.writeFileString(pathService.join(page, "index.html"), BASIC_HTML);
        yield* activateSource(page);
        const layerPath = pathService.join(page, LAYER_FILE);
        const original = yield* readLayerRecord(page);
        expect(original).toEqual({ packages: ["reading", "diff"] });

        // Older shape with extra fields -> writeRefusal says older-protocol(0.36), `page init` renews keeping packages.
        yield* fs.writeFileString(
          layerPath,
          JSON.stringify({
            format: "leaf-layer/0.36",
            packages: original!.packages,
            theme: { name: "reading", source: "default" },
            generation: "old-token",
            protocol: 53,
          }),
        );
        const foreign = yield* writeRefusal(page);
        expect(foreign?.code).toBe("older-protocol");
        expect(foreign?.values["recorded"]).toBe("0.36");

        yield* cmdInit(page);
        expect(yield* writeRefusal(page)).toBeNull();
        expect(yield* readLayerRecord(page)).toEqual(original);

        // Newer shape with moved `packages` -> writeRefusal & every command refuse without rewriting.
        yield* fs.writeFileString(
          layerPath,
          JSON.stringify({
            format: "leaf-layer/999.0",
            selection: { packages: original!.packages },
          }),
        );
        const recordedBytes = yield* fs.readFile(layerPath);
        const newer = yield* writeRefusal(page);
        expect(newer?.code).toBe("newer-protocol");
        for (const cmd of ["check", "init", "state", "reference"] as const) {
          const res = yield* runMainCli(["page", cmd, page], { env });
          expect(res.exitCode, cmd).not.toBe(0);
          const out = res.stdout + res.stderr;
          expect(out, cmd).toContain("Use a newer Leaf");
          expect(out, cmd).not.toContain("leaf page init");
          expect(yield* fs.readFile(layerPath)).toEqual(recordedBytes);
        }
      }),
    ));

  it("preserves page-owned files & identical-init mtimes, opens preview away from project cwd, and composes vocabulary without stylesheets on read/hooks", () =>
    inOwnHome((temp) =>
      Effect.gen(function* () {
        const fs = yield* FileSystem.FileSystem;
        const pathService = yield* Path.Path;
        const rel = (dir: string) => relPkg(pathService, dir);

        // 1. Page-owned `page/` contribution survives init and re-init untouched.
        const authoredPage = pathService.join(temp, "authored");
        const authoredFiles = {
          "registry.json": JSON.stringify({
            "lf-local": {
              description: "Local.",
              attributes: { properties: {} },
              content: "empty",
            },
          }),
          "widgets/lf-local.js": "export function upgrade() {}\n",
          "controller.js": "export const mode = 'authored';\n",
          "theme.css": ".authored { color: rebeccapurple; }\n",
          "config.json": '{"title": "Authored configuration"}\n',
        };
        yield* writeFiles(pathService.join(authoredPage, "page"), authoredFiles);
        yield* cmdInit(authoredPage);
        const runtime = yield* ServingRuntime;
        const id1 = (yield* runtime.layerMetadata(authoredPage, [])).identity;
        yield* cmdInit(authoredPage);
        expect((yield* runtime.layerMetadata(authoredPage, [])).identity).toBe(id1);
        for (const [name, content] of Object.entries(authoredFiles)) {
          expect(
            yield* fs.readFileString(pathService.join(authoredPage, "page", name)),
          ).toBe(content);
        }
        const layerOnlyReg = yield* composeLayerRegistry(
          yield* readLayerPackages({ packages: [] }, authoredPage),
        );
        expect("lf-local" in layerOnlyReg).toBe(false);
        const cand = yield* readPageCandidate(authoredPage);
        expect((cand!.registry[MODULES] as Record<string, string>)["lf-local"]).toBe(
          "page/widgets/lf-local.js",
        );

        // 2. Identical re-init preserves every file's bytes, mtime, and layer identity.
        const stable = pathService.join(temp, "stable");
        yield* cmdInit(stable);
        const snapStats = Effect.fnUntraced(function* () {
          const entries = (yield* fs.glob("**/*", { root: stable })).sort();
          const out: Array<readonly [string, Uint8Array, number | null]> = [];
          for (const entry of entries) {
            const full = pathService.join(stable, entry);
            const info = yield* fs.stat(full);
            if (info.type !== "File") continue;
            out.push([
              entry,
              yield* fs.readFile(full),
              Option.isSome(info.mtime) ? info.mtime.value.getTime() : null,
            ]);
          }
          return out;
        });
        const beforeStable = yield* snapStats();
        expect(yield* cmdInit(stable, { dryRun: true })).toEqual({
          page: yield* canonicalPath(stable),
          changed: false,
        });
        yield* cmdInit(stable);
        expect(yield* snapStats()).toEqual(beforeStable);

        // 3. Preview server opens away from the project directory whose relative package was copied.
        const project = pathService.join(temp, "project");
        const localPkg = pathService.join(project, ".leaf");
        yield* writeFiles(localPkg, {
          "overrides.css": ":root { --test-accent: red }\n",
        });
        const previewPage = pathService.join(project, "page");
        yield* cmdInit(previewPage, { selected: [rel(localPkg)] });
        yield* fs.writeFileString(
          pathService.join(previewPage, "index.html"),
          BASIC_HTML,
        );
        const elsewhere = pathService.join(temp, "elsewhere");
        yield* fs.makeDirectory(elsewhere);
        const badResolve = yield* resolvePackages(["./.leaf"], elsewhere).pipe(
          Effect.flip,
        );
        expect(badResolve._tag).toBe("RefusedError");
        const snap = yield* capturePageSnapshot(
          previewPage,
          parseSourceDocument(BASIC_HTML),
          1,
          { url: "/" },
        );
        yield* Effect.scoped(
          Effect.gen(function* () {
            const srv = yield* startPageServer({ snapshot: snap.source });
            expect(srv.url.startsWith("http://127.0.0.1:")).toBe(true);
          }),
        );

        // 4. Hooks & `page state` tolerate broken stylesheets/non-widget entries without
        //    blocking sibling deliveries, broken `question` relations fail cleanly to
        //    a repair notice instead of crashing hooks, and `page check`/`judgePage` refuse.
        const notes = pathService.join(temp, "notes");
        yield* writeFiles(notes, {
          "registry.json": JSON.stringify({
            "lf-bad": {
              description: "A note widget.",
              attributes: { properties: {} },
              content: "empty",
            },
          }),
          "defaults.css": ".note { color: teal; }\n",
          "widgets/helper.js": "export const x = 1;\n",
        });
        const claims = yield* Claims;
        const hookEnv = (sid: string) => ({
          XDG_STATE_HOME: `${temp}/state`,
          CLAUDE_CODE_SESSION_ID: sid,
          CLAUDE_PID: String(process.pid),
          LEAF_DELIVERS: String(process.pid),
          LEAF_SESSION_ID: undefined,
          CODEX_THREAD_ID: undefined,
          PI_SESSION_ID: undefined,
          ANTIGRAVITY_CONVERSATION_ID: undefined,
        });
        const claimFor = (dir: string, sid: string) =>
          Effect.gen(function* () {
            const canon = yield* canonicalPath(dir);
            yield* claims.publish(
              canon,
              yield* claims.prepare(
                { name: "claude-code", session: sid, agent: "Claude" },
                canon,
                temp,
              ),
            );
            return canon;
          });

        for (const testCase of [
          {
            id: "sheet",
            file: "defaults.css",
            contents: ".note { color: red } }\n",
            named: "defaults.css syntax error",
            readable: true,
          },
          {
            id: "registry",
            file: "registry.json",
            contents: '{".note": {"description": "A note."}}\n',
            named: "names no widget",
            readable: false,
          },
          {
            id: "question",
            file: "registry.json",
            contents: JSON.stringify({
              "lf-bad": {
                description: "Broken question.",
                attributes: { properties: {} },
                content: "empty",
                question: "missing",
              },
            }),
            named: "`question` must name a verb",
            readable: false,
          },
        ] as const) {
          const sid = `vocab-${testCase.id}`;
          const p = pathService.join(temp, `broken-${testCase.id}`);
          yield* cmdInit(p, { selected: [rel(notes)] });
          yield* fs.writeFileString(
            pathService.join(p, "index.html"),
            testCase.id === "question"
              ? BASIC_HTML.replace("</main>", '<lf-bad id="b1"></lf-bad></main>')
              : BASIC_HTML,
          );
          yield* activateSource(p);
          const canonP = yield* claimFor(p, sid);

          // Healthy sibling page claimed by the same session with a pending comment.
          const healthy = pathService.join(temp, `healthy-${testCase.id}`);
          yield* cmdInit(healthy);
          yield* fs.writeFileString(
            pathService.join(healthy, "index.html"),
            BASIC_HTML,
          );
          yield* activateSource(healthy);
          const canonHealthy = yield* claimFor(healthy, sid);
          yield* withPageTransaction(canonHealthy, {}, (txn) =>
            txn.appendAdmitted({
              kind: "comment",
              author: "user",
              revision: 1,
              text: `Healthy note for ${testCase.id}`,
            }),
          );

          yield* fs.writeFileString(
            pathService.join(p, PACKAGES_DIR, "notes", testCase.file),
            testCase.contents,
          );

          // Real prompt hook exits 0 and delivers the healthy sibling's comment in all cases.
          const prompted = yield* runMainCliWithStdin(
            ["hook", "--harness", "claude-code"],
            JSON.stringify({
              hook_event_name: "UserPromptSubmit",
              session_id: sid,
              prompt: "go",
            }),
            { env: hookEnv(sid) },
          );
          expect(prompted.exitCode, `${testCase.id}: ${prompted.stderr}`).toBe(0);
          const ctx = hookContext(prompted.stdout);
          expect(ctx).toContain(`Healthy note for ${testCase.id}`);
          if (testCase.readable) {
            const state = yield* cmdPageState(p);
            expect("active" in state && state.active?.revision).toBe(1);
          } else {
            expect(ctx).toContain(`${canonP}: Leaf can't read the page`);
            const stateErr = yield* cmdPageState(p).pipe(Effect.flip);
            expect(stateErr._tag).toBe("RefusedError");
            expect(stateErr.message).toContain(testCase.named);
          }

          // `page check` refuses with `layer-unavailable` naming the error and repair command.
          const checked = yield* cmdPageCheck(p);
          expect(checked.status).toBe(1);
          expect(checked.findings).toHaveLength(1);
          expect(checked.findings[0]!.code).toBe("layer-unavailable");
          expect(checked.findings[0]!.text).toContain(testCase.named);
          expect(checked.findings[0]!.text).toContain("leaf page init --package");

          // `judgePage` (used by `server start`) refuses with `layer-unavailable`.
          const judged = yield* judgePage(p).pipe(Effect.flip);
          expect(judged._tag).toBe("RefusedError");
          if (judged._tag === "RefusedError") {
            expect(judged.findings?.[0]?.code).toBe("layer-unavailable");
            expect(judged.reason).toContain(testCase.named);
          }
        }
      }),
    ));

  it("enforces package merge semantics, precedence, theme order, cardinality, PR brief contract, and project-own packages/ isolation", () =>
    inOwnHome((temp) =>
      Effect.gen(function* () {
        const fs = yield* FileSystem.FileSystem;
        const pathService = yield* Path.Path;
        const env = { XDG_STATE_HOME: `${temp}/state` };
        const rel = (dir: string) => relPkg(pathService, dir);
        const utf8 = new TextDecoder();
        const themeOf = (page: string) =>
          Effect.gen(function* () {
            const rec = (yield* readLayerRecord(page))!;
            const files = yield* composeLayerFiles(yield* readLayerPackages(rec, page));
            return utf8.decode(files.get("/theme.css")!.data);
          });

        // 1. Registry merges by complete element entry, facts by member, and $reactions whole.
        const userPkg = pathService.join(temp, "user-pkg");
        const projPkg = pathService.join(temp, "proj-pkg");
        yield* writeFiles(userPkg, {
          "registry.json": JSON.stringify({
            "lf-local": {
              description: "user shape",
              attributes: { properties: { "user-only": { type: "string" } } },
              content: "empty",
            },
          }),
        });
        yield* writeFiles(projPkg, {
          "registry.json": JSON.stringify({
            "lf-local": {
              description: "project shape",
              attributes: { properties: { "project-only": { type: "string" } } },
              content: "empty",
            },
            "lf-project-only": {
              description: "project-only shape",
              attributes: { properties: {} },
              content: "empty",
            },
            $languages: { paths: { svelte: "javascript" } },
            $reactions: { emoji: ["🙂", "👍"] },
          }),
        });
        const mergedPage = pathService.join(temp, "merged");
        yield* cmdInit(mergedPage, { selected: [rel(userPkg), rel(projPkg)] });
        const mergedReg = (yield* readPageCandidate(mergedPage))!.registry;
        const localProps = (
          (mergedReg["lf-local"] as RegistryObject)["attributes"] as RegistryObject
        )["properties"] as RegistryObject;
        expect("project-only" in localProps).toBe(true);
        expect("user-only" in localProps).toBe(false);
        expect("lf-project-only" in mergedReg && "lf-options" in mergedReg).toBe(true);
        expect(mergedReg.$languages.paths["svelte"]).toBe("javascript");
        expect(Object.keys(mergedReg.$languages.paths).length).toBeGreaterThan(5);
        expect(mergedReg.$reactions.emoji).toEqual(["🙂", "👍"]);

        // 2. Explicit package order sets registry, file, and theme precedence.
        for (const name of ["first", "second"] as const) {
          yield* writeFiles(pathService.join(temp, name), {
            "registry.json": JSON.stringify({
              "lf-shared": {
                description: name,
                attributes: { properties: {} },
                content: "empty",
              },
            }),
            "overrides.css": `:root { --package-${name}: 1; }\n`,
            "widgets/shared.js": `// ${name}\n`,
          });
        }
        const orderedPage = pathService.join(temp, "ordered");
        yield* cmdInit(orderedPage, {
          selected: [
            rel(pathService.join(temp, "first")),
            rel(pathService.join(temp, "second")),
          ],
        });
        const ordCand = (yield* readPageCandidate(orderedPage))!;
        expect(ordCand.registry.$layer.packages).toEqual([
          "./package-copies/first",
          "./package-copies/second",
        ]);
        expect((ordCand.registry["lf-shared"] as RegistryObject)["description"]).toBe(
          "second",
        );
        const ordFiles = yield* composeLayerFiles(ordCand.packages);
        expect(utf8.decode(ordFiles.get("/widgets/shared.js")!.data)).toBe(
          "// second\n",
        );
        const ordTheme = utf8.decode(ordFiles.get("/theme.css")!.data);
        expect(ordTheme).toContain("--package-first");
        expect(ordTheme.indexOf("--package-first")).toBeLessThan(
          ordTheme.indexOf("--package-second"),
        );

        // 3. Themes compose in listed order and none composes when omitted.
        const dense = pathService.join(temp, "dense");
        yield* writeFiles(dense, { "theme.css": ":root { --lf-accent: #814b07; }\n" });
        const paper = "--lf-paper: light-dark(";
        const accent = "--lf-accent: #814b07";
        const nonePage = pathService.join(temp, "theme-none");
        expect((yield* cmdInit(nonePage)).packages).toEqual([]);
        expect(yield* themeOf(nonePage)).not.toContain(paper);
        const builtOn = pathService.join(temp, "theme-built-on");
        expect(
          (yield* cmdInit(builtOn, { selected: ["reading", rel(dense)] })).packages,
        ).toEqual(["reading", "./package-copies/dense"]);
        const builtTheme = yield* themeOf(builtOn);
        expect(builtTheme).toContain(paper);
        expect(builtTheme.indexOf(paper)).toBeLessThan(builtTheme.indexOf(accent));
        const replaced = pathService.join(temp, "theme-only-dense");
        expect((yield* cmdInit(replaced, { selected: [rel(dense)] })).packages).toEqual(
          ["./package-copies/dense"],
        );
        const repTheme = yield* themeOf(replaced);
        expect(repTheme).toContain(accent);
        expect(repTheme).not.toContain(paper);

        // 4. Page standing inside a project leaves the project's own `packages/` untouched.
        const projRoot = pathService.join(temp, "own-project");
        const ownFiles = {
          "packages/notes/registry.json": "{}\n",
          "packages/notes/README.md": "Two months of work.\n",
          "packages/notes/src/index.ts": "export const mine = 1;\n",
        };
        yield* writeFiles(projRoot, ownFiles);
        const sharedNotes = pathService.join(projRoot, "shared", "notes");
        for (const color of ["red", "blue"] as const) {
          yield* writeFiles(sharedNotes, { "theme.css": `p { color: ${color}; }\n` });
          yield* cmdInit(projRoot, { selected: [rel(sharedNotes)] });
          expect(yield* themeOf(projRoot)).toContain(`color: ${color}`);
        }
        for (const [f, body] of Object.entries(ownFiles)) {
          expect(yield* fs.readFileString(pathService.join(projRoot, f))).toBe(body);
        }

        // 5. Single-widget + theme-only cardinality & $instructions composition.
        const solo = pathService.join(temp, "solo");
        const night = pathService.join(temp, "night");
        yield* writeFiles(solo, {
          "registry.json": JSON.stringify({
            "lf-solo": {
              description: "Solo.",
              attributes: { properties: {} },
              content: "empty",
            },
          }),
          "defaults.css": "lf-solo { --lf-block-frame: 1; }\n",
          "widgets/lf-solo.js":
            'import { ready } from "./ready.js";\nexport const run = (el) => ready(el);\n',
          "widgets/ready.js":
            "export const ready = (el) => { el.dataset.ready = '1'; };\n",
          "vendor/solo.json": '{"accent":"plum"}\n',
          "instructions/author.md": "Use one solo.\n",
          "instructions/worker.md": "Report the result.\n",
        });
        yield* writeFiles(night, {
          "overrides.css": ":root { --solo-night: 1; }\n",
          "instructions/author.md": "Use after dusk.\n",
          "instructions/reviewer.md": "Check the contrast.\n",
        });
        const cardPage = pathService.join(temp, "cardinality");
        yield* cmdInit(cardPage, { selected: [rel(solo), rel(night)] });
        const cardCand = (yield* readPageCandidate(cardPage))!;
        const cardFiles = yield* composeLayerFiles(cardCand.packages);
        expect("lf-solo" in cardCand.registry).toBe(true);
        expect(cardFiles.has("/widgets/lf-solo.js")).toBe(true);
        expect(cardFiles.has("/widgets/ready.js")).toBe(true);
        expect(cardFiles.has("/vendor/solo.json")).toBe(true);
        const cardTheme = utf8.decode(cardFiles.get("/theme.css")!.data);
        expect(cardTheme).toContain("lf-solo { --lf-block-frame: 1; }");
        expect(cardTheme.indexOf("lf-solo { --lf-block-frame: 1; }")).toBeLessThan(
          cardTheme.indexOf(":root { --solo-night: 1; }"),
        );
        expect((yield* cmdReference(cardPage)).$instructions).toEqual({
          author: { solo: "Use one solo.\n", night: "Use after dusk.\n" },
          reviewer: { night: "Check the contrast.\n" },
          worker: { solo: "Report the result.\n" },
        });
        yield* cmdInit(cardPage);
        expect((yield* readLayerRecord(cardPage))?.packages).toEqual([
          "./package-copies/solo",
          "./package-copies/night",
        ]);

        // 6. Bundled name wins over same-named local dir; `./diagram` selects local; `default` is redundant.
        const nameScope = pathService.join(temp, "name-scope");
        yield* writeFiles(pathService.join(nameScope, "diagram"), {
          "registry.json": JSON.stringify({
            "lf-local": {
              description: "Local.",
              attributes: { properties: {} },
              content: "empty",
            },
          }),
        });
        const bundledPage = pathService.join(nameScope, "bundled");
        const localPage = pathService.join(nameScope, "local");
        expect(
          (yield* runMainProcess(
            ["page", "init", "--package", "diagram", bundledPage],
            {
              cwd: nameScope,
              env,
            },
          )).exitCode,
        ).toBe(0);
        expect(
          (yield* runMainProcess(
            ["page", "init", "--package", "./diagram", localPage],
            {
              cwd: nameScope,
              env,
            },
          )).exitCode,
        ).toBe(0);
        const bReg = (yield* readPageCandidate(bundledPage))!.registry;
        const lReg = (yield* readPageCandidate(localPage))!.registry;
        expect("lf-diagram" in bReg && !("lf-local" in bReg)).toBe(true);
        expect(bReg.$layer.packages).toEqual(["diagram"]);
        expect("lf-local" in lReg && !("lf-diagram" in lReg)).toBe(true);
        expect(lReg.$layer.packages).toEqual(["./package-copies/diagram"]);

        // 7. Page-owned `examples/pr-walkthrough.page` composes its `pull-request` contract cleanly.
        const prPkg = pathService.join(
          yield* pluginRoot(),
          "examples",
          "pr-walkthrough.page",
        );
        expect((yield* cmdPackageCheck(prPkg)).status).toBe(0);
        const prPage = pathService.join(temp, "review");
        yield* cmdInit(prPage, { selected: [rel(prPkg)] });
        const prCand = (yield* readPageCandidate(prPage))!;
        const prFiles = yield* composeLayerFiles(prCand.packages);
        expect(prCand.registry.$layer.packages).toEqual([
          "./package-copies/pr-walkthrough.page",
        ]);
        expect((prCand.registry["lf-pr-brief"] as RegistryObject)["inputs"]).toEqual({
          request: { contract: "pull-request", source: "source", property: "value" },
        });
        expect("pull-request" in prCand.registry.$data.contracts).toBe(true);
        expect(prFiles.has("/widgets/lf-pr-brief.js")).toBe(true);
        expect("lf-call-diff" in prCand.registry).toBe(false);
        expect(prFiles.has("/widgets/lf-call-diff.js")).toBe(false);
      }),
    ));

  it("refuses invalid package init inputs atomically without modifying pages, precreated dirs, or packages", () =>
    inOwnHome((temp) =>
      Effect.gen(function* () {
        const fs = yield* FileSystem.FileSystem;
        const pathService = yield* Path.Path;
        const env = { XDG_STATE_HOME: `${temp}/state` };
        const rel = (dir: string) => relPkg(pathService, dir);
        const snapshotTree = Effect.fnUntraced(function* (root: string) {
          const out: Record<string, Uint8Array> = {};
          for (const entry of (yield* fs.glob("**/*", { root })).sort()) {
            const full = pathService.join(root, entry);
            if ((yield* fs.stat(full)).type === "File") {
              out[entry] = yield* fs.readFile(full);
            }
          }
          return out;
        });

        // 1. Re-init refuses non-UTF-8 CSS and bad CSS syntax leaving page untouched.
        const existing = pathService.join(temp, "existing");
        yield* cmdInit(existing);
        const beforeExisting = yield* snapshotTree(existing);
        const badUtf8Pkg = pathService.join(temp, "bad-utf8");
        const badCssPkg = pathService.join(temp, "bad-css");
        yield* writeFiles(badUtf8Pkg, { "overrides.css": Uint8Array.of(0xff) });
        yield* writeFiles(badCssPkg, { "overrides.css": ".bad { color: red; } }\n" });
        for (const [pkg, expectedMsg] of [
          [badUtf8Pkg, "overrides.css must be UTF-8"],
          [badCssPkg, "overrides.css syntax error"],
        ] as const) {
          const err = yield* cmdInit(existing, { selected: [rel(pkg)] }).pipe(
            Effect.flip,
          );
          expect(err.message).toContain(expectedMsg);
          expect(yield* snapshotTree(existing)).toEqual(beforeExisting);
        }

        // Precreated empty directory stays empty on rejected init & on `server stop`.
        const prepared = pathService.join(temp, "prepared page");
        yield* fs.makeDirectory(prepared);
        expect(
          (yield* cmdInit(prepared, { selected: [rel(badCssPkg)] }).pipe(Effect.flip))
            .message,
        ).toContain("overrides.css syntax error");
        expect(yield* fs.readDirectory(prepared)).toEqual([]);
        const stopUninit = yield* runMainCli(["server", "stop", prepared], { env });
        expect(stopUninit.exitCode).not.toBe(0);
        expect(JSON.parse(stopUninit.stdout).error).toContain(
          "is not an initialized page",
        );
        expect(yield* fs.readDirectory(prepared)).toEqual([]);

        // Non-UTF-8 instructions refused on re-init leaving layer.json intact; noncanonical audience leaves page uncreated.
        const instrPkg = pathService.join(temp, "instr-pkg");
        yield* writeFiles(instrPkg, { "instructions/author.md": "# Project\n" });
        const instrPage = pathService.join(temp, "instr-page");
        yield* cmdInit(instrPage, { selected: [rel(instrPkg)] });
        const beforeLayer = yield* fs.readFile(pathService.join(instrPage, LAYER_FILE));
        yield* writeFiles(instrPkg, { "instructions/author.md": Uint8Array.of(0xff) });
        expect(
          (yield* cmdInit(instrPage, { selected: [rel(instrPkg)] }).pipe(Effect.flip))
            .message,
        ).toContain("instructions/author.md must be UTF-8");
        expect(yield* fs.readFile(pathService.join(instrPage, LAYER_FILE))).toEqual(
          beforeLayer,
        );

        const badAudPkg = pathService.join(temp, "bad-aud");
        yield* writeFiles(badAudPkg, { "instructions/Project Lead.md": "Use it.\n" });
        const uncreatedAud = pathService.join(temp, "uncreated-aud");
        expect(
          (yield* cmdInit(uncreatedAud, { selected: [rel(badAudPkg)] }).pipe(
            Effect.flip,
          )).message,
        ).toContain("must be named <audience>.md");
        expect(yield* fs.exists(uncreatedAud)).toBe(false);

        // Refuses overwriting package itself or writing inside a package subdir.
        const targetPkg = pathService.join(temp, "target-pkg");
        yield* writeFiles(targetPkg, {
          "registry.json": "{}\n",
          "widgets/helper.js": "// keep\n",
        });
        const beforePkg = yield* snapshotTree(targetPkg);
        for (const dest of [targetPkg, pathService.join(targetPkg, "widgets")]) {
          const err = yield* cmdInit(dest, { selected: [rel(targetPkg)] }).pipe(
            Effect.flip,
          );
          expect(err.message).toContain("inside package");
          expect(yield* snapshotTree(targetPkg)).toEqual(beforePkg);
        }

        // Refuses all 6 wrong-kind package paths.
        for (const [entry, asDir] of [
          ["overrides.css", true],
          ["defaults.css", true],
          ["registry.json", true],
          ["instructions", false],
          ["widgets", false],
          ["vendor", false],
        ] as const) {
          const wrongPkg = pathService.join(temp, `wrong-${entry}`);
          yield* fs.makeDirectory(wrongPkg);
          const badPath = pathService.join(wrongPkg, entry);
          if (asDir) yield* fs.makeDirectory(badPath);
          else yield* fs.writeFileString(badPath, "not a directory");
          const err = yield* cmdInit(pathService.join(temp, `wrong-page-${entry}`), {
            selected: [rel(wrongPkg)],
          }).pipe(Effect.flip);
          expect(err.message).toContain(badPath);
        }

        // Deduplicates repeated local path package, accepts redundant `default`, refuses bare unknown name & absolute path.
        const soloDir = pathService.join(temp, "solo-dup");
        yield* fs.makeDirectory(soloDir);
        const dupPage = pathService.join(temp, "dup-local");
        yield* cmdInit(dupPage, { selected: [rel(soloDir), rel(soloDir)] });
        expect((yield* readLayerRecord(dupPage))?.packages).toEqual([
          "./package-copies/solo-dup",
        ]);
        const defPage = pathService.join(temp, "default-pkg");
        yield* cmdInit(defPage, { selected: ["default"] });
        expect("lf-options" in (yield* readPageCandidate(defPage))!.registry).toBe(
          true,
        );

        const unknownPage = pathService.join(temp, "unknown-page");
        const bareRes = yield* runMainProcess(
          ["page", "init", "--package", "solo-dup", unknownPage],
          { cwd: temp, env },
        );
        expect(bareRes.exitCode).toBe(1);
        const bareErr = JSON.parse(bareRes.stdout).error as string;
        expect(bareErr).toContain("unknown package 'solo-dup'");
        expect(bareErr).toContain("`leaf package list`");
        expect(bareErr).toContain("write './solo-dup'");
        expect(yield* fs.exists(unknownPage)).toBe(false);

        const absPage = pathService.join(temp, "abs-page");
        const absErr = yield* cmdInit(absPage, { selected: [soloDir] }).pipe(
          Effect.flip,
        );
        expect(absErr.message).toContain(
          "write it relative to this directory (./dir or ../dir) or to home (~/dir)",
        );
        expect(absErr.message).toContain("does not publish a machine path");
        expect(yield* fs.exists(absPage)).toBe(false);

        // Failed fresh layer.json write does not create events.jsonl.
        const interrupted = pathService.join(temp, "interrupted-page");
        const failLayerFs = Layer.succeed(FileSystem.FileSystem, {
          ...fs,
          rename: (from, to) =>
            to.endsWith(LAYER_FILE)
              ? Effect.fail(
                  new RefusedError({ reason: "layer commit failed" }) as never,
                )
              : fs.rename(from, to),
        });
        const failRes = yield* cmdInit(interrupted).pipe(
          Effect.provide(failLayerFs),
          Effect.result,
        );
        expect(failRes._tag).toBe("Failure");
        expect(yield* fs.exists(pathService.join(interrupted, EVENTS_FILE))).toBe(
          false,
        );
      }),
    ));

  it("serializes concurrent fresh page init, keeps deleted claimed pages unminted on Stop, and reports exact dropped-packages findings", () =>
    inOwnHome((temp) =>
      Effect.gen(function* () {
        const fs = yield* FileSystem.FileSystem;
        const pathService = yield* Path.Path;
        const fileLock = yield* FileLock;

        // 1. Concurrent fresh `cmdInit` serializes on the page directory lock and `startLog`
        //    creates `events.jsonl` exclusively (`wx`) without truncating an existing log.
        const racePage = pathService.join(temp, "race-page");
        yield* fs.makeDirectory(racePage);
        const canonRace = yield* canonicalPath(racePage);
        const raceEvents = pathService.join(canonRace, EVENTS_FILE);
        const raceLayer = pathService.join(canonRace, "layer.json");
        const firstInLock = yield* Deferred.make<void>();
        const secondWaiting = yield* Deferred.make<void>();
        const releaseFirst = yield* Deferred.make<void>();
        let lockCalls = 0;

        const tracedLocks = Layer.succeed(FileLock, {
          ...fileLock,
          withLock: (filePath, use, opts) => {
            if (filePath !== canonRace || opts?.directory !== true) {
              return fileLock.withLock(filePath, use, opts);
            }
            const callNum = ++lockCalls;
            if (callNum === 1) {
              return fileLock.withLock(
                filePath,
                (lock) =>
                  Deferred.succeed(firstInLock, undefined).pipe(
                    Effect.andThen(Deferred.await(releaseFirst)),
                    Effect.andThen(use(lock)),
                  ),
                opts,
              );
            }
            return Deferred.succeed(secondWaiting, undefined).pipe(
              Effect.andThen(fileLock.withLock(filePath, use, opts)),
            );
          },
        });

        const f1 = yield* Effect.forkChild(
          cmdInit(racePage).pipe(Effect.provide(tracedLocks)),
        );
        yield* Deferred.await(firstInLock);
        const f2 = yield* Effect.forkChild(
          cmdInit(racePage).pipe(Effect.provide(tracedLocks)),
        );
        yield* Deferred.await(secondWaiting);
        expect(yield* fs.exists(raceLayer)).toBe(false);
        expect(yield* fs.exists(raceEvents)).toBe(false);
        yield* Deferred.succeed(releaseFirst, undefined);
        yield* Fiber.join(f1);
        yield* Fiber.join(f2);
        expect(lockCalls).toBe(2);
        expect(yield* fs.exists(raceEvents)).toBe(true);
        expect(yield* fs.exists(raceLayer)).toBe(true);
        // Exclusive creation never truncates a live log.
        const existingLog = '{"id":"keep"}\n';
        yield* fs.writeFileString(raceEvents, existingLog);
        const dup = yield* startLog(canonRace).pipe(Effect.flip);
        expect(dup.reason._tag).toBe("AlreadyExists");
        expect(yield* fs.readFileString(raceEvents)).toBe(existingLog);

        // 1b. Fresh `cmdInit` over an existing `layer.json` with no `events.jsonl`
        //     still clears stale claims, connections, file bindings, and render readings.
        const partialPage = pathService.join(temp, "partial-layer");
        yield* cmdInit(partialPage);
        const canonPartial = yield* canonicalPath(partialPage);
        const home = yield* StateHome;
        const claimsForPartial = yield* Claims;
        const boundNote = pathService.join(temp, "note.txt");
        yield* fs.writeFileString(boundNote, "hello");
        yield* claimsForPartial.publish(
          canonPartial,
          yield* claimsForPartial.prepare(
            { name: "claude-code", session: "stale-partial", agent: "Claude" },
            canonPartial,
            temp,
          ),
        );
        yield* bindFile(canonPartial, "doc", boundNote);
        yield* bindConnection(canonPartial, "api", "https://example.test", {
          credentialEnv: "CLAUDE_PID",
        });
        yield* writeRenderReading(canonPartial, "digest-1", null, [], {});
        // Remove only events.jsonl, leaving layer.json intact.
        yield* fs.remove(pathService.join(canonPartial, EVENTS_FILE));
        expect(yield* fs.exists(pathService.join(canonPartial, LAYER_FILE))).toBe(true);

        yield* cmdInit(partialPage);
        expect(yield* fs.exists(pathService.join(canonPartial, EVENTS_FILE))).toBe(
          true,
        );
        expect(yield* claimsForPartial.read(canonPartial)).toBeNull();
        expect(yield* fs.exists(yield* hostBindingsPath(canonPartial))).toBe(false);
        expect(
          yield* fs.readDirectory(pathService.join(home.root, "http-connections")),
        ).toEqual([]);
        expect(yield* readRenderReading(canonPartial)).toBeNull();

        // 2. Stop hook does not mint events.jsonl in a deleted claimed page's recreated folder.
        const deletedPage = pathService.join(temp, "deleted");
        yield* cmdInit(deletedPage);
        const canonDeleted = yield* canonicalPath(deletedPage);
        const claims = yield* Claims;
        yield* claims.publish(
          canonDeleted,
          yield* claims.prepare(
            { name: "claude-code", session: "stale-session", agent: "Claude" },
            canonDeleted,
            temp,
          ),
        );
        yield* fs.remove(canonDeleted, { recursive: true });
        yield* fs.makeDirectory(canonDeleted);
        const hooks = yield* Hooks;
        yield* hooks.dispatchHook("claude-code", {
          hook_event_name: "Stop",
          session_id: "stale-session",
        });
        expect(yield* fs.readDirectory(canonDeleted)).toEqual([]);

        // 3. Re-init reports `dropped-packages` (simple, lock-contended, and when server restart fails).
        const collectNotes = <A, E, R>(eff: Effect.Effect<A, E, R>) =>
          Effect.gen(function* () {
            const ref = yield* Ref.make<{
              readonly notes: ReadonlyArray<StructuredFinding>;
            }>({
              notes: [],
            });
            const value = yield* eff.pipe(
              Effect.provideService(AdviceCollector, Option.some(ref)),
            );
            return { value, notes: (yield* Ref.get(ref)).notes };
          });

        const dropPage = pathService.join(temp, "drop-page");
        const initWithNotes = (selected: ReadonlyArray<string>) =>
          collectNotes(cmdInit(dropPage, { selected }));
        const dropped = (notes: ReadonlyArray<StructuredFinding>) =>
          notes
            .filter((n) => n.code === "dropped-packages")
            .map((n) => n.values["packages"]);

        expect(dropped((yield* initWithNotes(["reading", "diagram"])).notes)).toEqual(
          [],
        );
        expect(dropped((yield* initWithNotes(["diagram"])).notes)).toEqual([
          ["reading"],
        ]);
        expect(dropped((yield* initWithNotes(["diagram"])).notes)).toEqual([]);

        // While re-init waits on the log lock, another writer replaces `layer.json` with `["diagram", "diff"]`.
        yield* cmdInit(dropPage, { selected: ["reading", "diagram"] });
        const canonDrop = yield* canonicalPath(dropPage);
        const dropEvents = pathService.join(canonDrop, EVENTS_FILE);
        const contended = yield* Deferred.make<void>();
        const contendedLayer = Layer.succeed(FileLock, {
          ...fileLock,
          withLock: (filePath, use, options) =>
            filePath === dropEvents
              ? Deferred.succeed(contended, undefined).pipe(
                  Effect.andThen(fileLock.withLock(filePath, use, options)),
                )
              : fileLock.withLock(filePath, use, options),
        });
        const holdScope = yield* Scope.make();
        yield* fileLock
          .acquire(dropEvents, { openExisting: true })
          .pipe(Scope.provide(holdScope));
        const racing = yield* Effect.forkChild(
          collectNotes(cmdInit(dropPage, { selected: ["diagram"] })).pipe(
            Effect.provide(contendedLayer),
          ),
        );
        yield* Deferred.await(contended);
        yield* writeLayerRecord(canonDrop, { packages: ["diagram", "diff"] });
        yield* Scope.close(holdScope, Exit.void);
        const raced = yield* Fiber.join(racing);
        expect(raced.value.packages).toEqual(["diagram"]);
        expect(dropped(raced.notes)).toEqual([["diff"]]);

        // Re-init whose server fails to restart still names what its written selection dropped.
        const restartPage = pathService.join(temp, "restart-drop");
        yield* cmdInit(restartPage, { selected: ["reading", "diagram"] });
        yield* fs.writeFileString(
          pathService.join(restartPage, "index.html"),
          BASIC_HTML,
        );
        const canonRestart = yield* canonicalPath(restartPage);
        const pageServices = yield* PageServices;
        yield* pageServices.writeService(canonRestart, {
          host: "127.0.0.1",
          bind: "127.0.0.1",
          port: 49152,
          enabled: true,
          lifetime: "persistent",
          runtime: { path: yield* pluginRoot(), protocol: KERNEL_PROTOCOL },
          serverId: "dead-previous",
        });
        const failingSpawner = Layer.succeed(
          ChildProcessSpawner.ChildProcessSpawner,
          ChildProcessSpawner.make(() =>
            Effect.fail(
              PlatformError.systemError({
                _tag: "Unknown",
                module: "ChildProcess",
                method: "spawn",
                pathOrDescriptor: "leaf",
                description: "bind failed",
              }),
            ),
          ),
        );
        const restartResult = yield* collectNotes(
          cmdInit(restartPage, { selected: ["diagram"] }),
        ).pipe(Effect.provide(failingSpawner));
        expect(yield* readLayerPackagesRaw(canonRestart)).toEqual(["diagram"]);
        const reviveNotes = restartResult.notes.filter(
          (n) => n.code === "revive-refused",
        );
        expect(reviveNotes).toHaveLength(1);
        expect(String(reviveNotes[0]!.values["error"])).toContain("bind failed");
        expect(dropped(restartResult.notes)).toEqual([["reading"]]);
      }),
    ));

  it("delivers config.toml instructions as user_instructions on cmdInit & handoffPage only when set and refuses invalid configs before creating a page", () =>
    inOwnHome((temp) =>
      Effect.gen(function* () {
        const fs = yield* FileSystem.FileSystem;
        const pathService = yield* Path.Path;
        const configPath = pathService.join(temp, "config", "leaf", "config.toml");
        const page = pathService.join(temp, "cfg-page");

        expect("user_instructions" in (yield* cmdInit(page))).toBe(false);
        expect("user_instructions" in (yield* handoffPage(page))).toBe(false);

        yield* fs.makeDirectory(pathService.dirname(configPath), { recursive: true });
        yield* fs.writeFileString(configPath, "instructions = '''  \n  '''\n");
        expect("user_instructions" in (yield* cmdInit(page))).toBe(false);
        expect("user_instructions" in (yield* handoffPage(page))).toBe(false);

        yield* fs.writeFileString(
          configPath,
          "instructions = '''\n  Load the leaf-preferences skill.\nPrefer ui.\n'''\n" +
            'instruction = "typo"\n' +
            'future_list = ["a"]\n' +
            "\n[future]\nx = 1\n",
        );
        const expected = "Load the leaf-preferences skill.\nPrefer ui.";
        expect((yield* cmdInit(page)).user_instructions).toBe(expected);
        expect((yield* handoffPage(page)).user_instructions).toBe(expected);

        const uncreated = pathService.join(temp, "never-made");
        for (const [invalid, pattern] of [
          [
            "instructions = 123\n",
            /config\.toml: instructions takes a string, not 123/,
          ],
          ["instructions = [\n", /config\.toml:/],
        ] as const) {
          yield* fs.writeFileString(configPath, invalid);
          const err = yield* cmdInit(uncreated).pipe(Effect.flip);
          expect(err.message).toMatch(pattern);
          expect(yield* fs.exists(uncreated)).toBe(false);
        }
      }),
    ));
});
