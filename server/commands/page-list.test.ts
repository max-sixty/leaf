import { BunServices } from "@effect/platform-bun";
import { assert, describe, it } from "@effect/vitest";
import {
  ConfigProvider,
  Console,
  Effect,
  FileSystem,
  Layer,
  Path,
  Stream,
} from "effect";
import { Command } from "effect/cli";
import { HttpClient, HttpClientError } from "effect/http";
import { ChildProcess, ChildProcessSpawner } from "effect/process";
import {
  CLAIM,
  hostKey,
  pageUrl,
  SERVER_LOCK,
  SERVICE,
  SERVICE_FILE,
  SERVING_LOCK,
} from "../agents/claims";
import { SESSION, SESSION_SUFFIX } from "../agents/sessions";
import { runLeafCommand } from "../platform/cli-presenter";
import { FileLock } from "../platform/file-lock";
import { ProcessInfo } from "../platform/process-info";
import { canonicalPath, EVENTS_FILE, launcher } from "../storage/files";
import {
  claimPath,
  claimsHome,
  pageKeyOfCanonical,
  pageListingPath,
  sessionFile,
  sha256Hex,
} from "../storage/state-home";
import {
  extractDocumentTitle,
  latestTitle,
  livePages,
  pageList,
  pageListCommand,
  type PageListEntry,
  readPageListing,
} from "./page-list";

const DeadHttpLayer = Layer.succeed(
  HttpClient.HttpClient,
  HttpClient.make((request) =>
    Effect.fail(
      new HttpClientError.HttpClientError({
        reason: new HttpClientError.TransportError({
          request,
          cause: new Error("unreachable"),
        }),
      }),
    ),
  ),
);

const LiveUnitLayer = Layer.mergeAll(
  FileLock.layer,
  ProcessInfo.layer,
  DeadHttpLayer,
).pipe(Layer.provideMerge(BunServices.layer));

const SCRUBBED_HARNESS_ENV: Readonly<Record<string, undefined>> = {
  CLAUDE_CODE_SESSION_ID: undefined,
  CLAUDE_PID: undefined,
  CLAUDE_JOB_DIR: undefined,
  CLAUDE_CODE_HOST_SESSION_ID: undefined,
  CODEX_THREAD_ID: undefined,
  LEAF_SESSION_ID: undefined,
  PI_SESSION_ID: undefined,
  LEAF_PI_PID: undefined,
  ANTIGRAVITY_CONVERSATION_ID: undefined,
  ANTIGRAVITY_AGENT: undefined,
  ANTIGRAVITY_LS_ADDRESS: undefined,
  ANTIGRAVITY_CSRF_TOKEN: undefined,
  ANTIGRAVITY_AGENTAPI_EXE: undefined,
  ANTIGRAVITY_APP_DATA_DIR: undefined,
  LEAF_AGENT: undefined,
  SANDBOX_RUNTIME: undefined,
  CODEX_SANDBOX: undefined,
  CODEX_SANDBOX_NETWORK_DISABLED: undefined,
};

const collectStreamText = (stream: Stream.Stream<Uint8Array, unknown>) =>
  stream.pipe(
    Stream.decodeText(),
    Stream.runFold(
      () => "",
      (acc, chunk) => acc + chunk,
    ),
  );

const runPythonLeaf = (
  args: ReadonlyArray<string>,
  env: Record<string, string | undefined>,
  cwd?: string,
) =>
  Effect.gen(function* () {
    const bin = yield* launcher();
    const spawner = yield* ChildProcessSpawner.ChildProcessSpawner;
    const handle = yield* spawner.spawn(
      ChildProcess.make(bin, args, {
        ...(cwd !== undefined ? { cwd } : {}),
        env: { ...SCRUBBED_HARNESS_ENV, ...env },
        extendEnv: true,
        stdin: "ignore",
        stdout: "pipe",
        stderr: "pipe",
      }),
    );
    const [stdout, stderr, status] = yield* Effect.all(
      [
        collectStreamText(handle.stdout),
        collectStreamText(handle.stderr),
        handle.exitStatus,
      ],
      { concurrency: "unbounded" },
    );
    const exitCode = status._tag === "Exited" ? Number(status.code) : -1;
    return { exitCode, stdout, stderr };
  });

const waitForFile = (filePath: string) =>
  Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem;
    while (!(yield* fs.exists(filePath))) {
      yield* Effect.sleep("25 millis");
    }
  }).pipe(
    Effect.timeoutOrElse({
      duration: "20 seconds",
      orElse: () => Effect.die(`timed out waiting for ${filePath}`),
    }),
  );

const captureConsole = () => {
  const lines: Array<string> = [];
  const testConsole: Console.Console = Object.assign(Object.create(console), {
    log: (...args: ReadonlyArray<unknown>) => {
      lines.push(args.map(String).join(" "));
    },
  });
  return { lines, testConsole };
};

const writeFakeRevision = (pageDir: string, revision: number, html: string) =>
  Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem;
    const pathService = yield* Path.Path;
    const revisionsDir = pathService.join(pageDir, "revisions");
    yield* fs.makeDirectory(revisionsDir, { recursive: true });
    const htmlHash = sha256Hex(html);
    const manifest = JSON.stringify({
      html: `sha256:${htmlHash}`,
      layer: {},
      resources: {},
    });
    const manifestHash = sha256Hex(manifest);
    const activation = `r${revision}-${manifestHash.slice(0, 16)}`;
    yield* fs.writeFileString(pathService.join(revisionsDir, `${htmlHash}.html`), html);
    yield* fs.writeFileString(
      pathService.join(revisionsDir, `${manifestHash.slice(0, 16)}.json`),
      manifest,
    );
    const event = JSON.stringify({
      id: `act-${revision}`,
      kind: "activation",
      author: "page",
      ts: "2026-12-24T00:00:00+00:00",
      attention: false,
      revision,
      activation,
    });
    yield* fs.writeFileString(pathService.join(pageDir, EVENTS_FILE), `${event}\n`, {
      flag: "a",
    });
  });

describe("commands/page-list", () => {
  it("extracts first HTML <title>, ignoring <template> and SVG <title> and collapsing ASCII whitespace", () => {
    assert.strictEqual(
      extractDocumentTitle(
        "<!doctype html><html><head>" +
          "<template><title>Template Title</title></template>" +
          "<svg><title>SVG Title</title></svg>" +
          "<title>  Hello\n\t\f\r  World  </title>" +
          "<title>Second Title</title>" +
          "</head><body></body></html>",
      ),
      "Hello World",
    );
    // An empty first HTML <title> stops the search (matches browser document.title).
    assert.strictEqual(
      extractDocumentTitle(
        "<!doctype html><html><head><title>   </title><title>Later</title></head></html>",
      ),
      "",
    );
    assert.strictEqual(extractDocumentTitle("<html><body><p>None</p></body></html>"), "");
  });

  it.live(
    "readPageListing falls back to PageListing defaults and drops unreadable page/server_id/url",
    () =>
      Effect.gen(function* () {
        const fs = yield* FileSystem.FileSystem;
        const pathService = yield* Path.Path;
        const dir = yield* fs.makeTempDirectoryScoped({ prefix: "leaf-listing-" });
        const pageDir = yield* canonicalPath(pathService.join(dir, "my-page"));
        yield* fs.makeDirectory(pageDir);

        // Minimal valid listing with invalid optional fields uses schema defaults.
        const minimalPath = pathService.join(dir, "abc123.json");
        yield* fs.writeFileString(
          minimalPath,
          JSON.stringify({
            page: pageDir,
            server_id: "srv-1",
            url: "http://127.0.0.1:41234/deadbeef/?t=tok",
            title: 999, // invalid -> "Untitled page"
            threads: { open: -1, unread: "bad" }, // invalid -> { open: 0, unread: 0 }
            activity: { presence: "here", state: "idle", reason: "stopped" }, // violates idle invariant -> DEFAULT_ACTIVITY
            on_user_items: "nope", // invalid -> []
          }),
        );
        const parsed = yield* readPageListing(minimalPath);
        assert.isDefined(parsed);
        assert.strictEqual(parsed!.page, pageDir);
        assert.strictEqual(parsed!.serverId, "srv-1");
        assert.strictEqual(parsed!.listing.page_key, "abc123");
        assert.strictEqual(parsed!.listing.title, "Untitled page");
        assert.deepStrictEqual(parsed!.listing.threads, { open: 0, unread: 0 });
        assert.strictEqual(parsed!.listing.activity.presence, "away");
        assert.deepStrictEqual(parsed!.listing.on_user_items, []);

        // Missing or unparseable URL / corrupt JSON returns undefined.
        const badUrl = pathService.join(dir, "bad-url.json");
        yield* fs.writeFileString(
          badUrl,
          JSON.stringify({ page: pageDir, server_id: "srv-1", url: "not a url" }),
        );
        assert.isUndefined(yield* readPageListing(badUrl));

        const junk = pathService.join(dir, "junk.json");
        yield* fs.writeFileString(junk, "{");
        assert.isUndefined(yield* readPageListing(junk));
      }).pipe(Effect.scoped, Effect.provide(BunServices.layer)),
  );

  it.live("latestTitle reads latest revision and refuses symlink escape outside revisions/", () =>
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem;
      const pathService = yield* Path.Path;
      const dir = yield* fs.makeTempDirectoryScoped({ prefix: "leaf-title-" });
      const pageDir = yield* canonicalPath(pathService.join(dir, "demo"));
      yield* fs.makeDirectory(pageDir);
      assert.strictEqual(yield* latestTitle(pageDir), "");

      yield* writeFakeRevision(pageDir, 1, "<html><head><title>First</title></head></html>");
      yield* writeFakeRevision(
        pageDir,
        2,
        "<html><head><title>Second  Title</title></head></html>",
      );
      assert.strictEqual(yield* latestTitle(pageDir), "Second Title");

      // Symlink escaping revisions/ must not be read.
      const escapedPage = yield* canonicalPath(pathService.join(dir, "escaped"));
      const outside = pathService.join(dir, "secret.html");
      yield* fs.writeFileString(outside, "<html><head><title>Secret</title></head></html>");
      yield* fs.makeDirectory(pathService.join(escapedPage, "revisions"), {
        recursive: true,
      });
      const manifest = JSON.stringify({
        html: "sha256:escape",
        layer: {},
        resources: {},
      });
      const mHash = sha256Hex(manifest).slice(0, 16);
      yield* fs.writeFileString(
        pathService.join(escapedPage, "revisions", `${mHash}.json`),
        manifest,
      );
      yield* fs.symlink(
        outside,
        pathService.join(escapedPage, "revisions", "escape.html"),
      );
      yield* fs.writeFileString(
        pathService.join(escapedPage, EVENTS_FILE),
        `${JSON.stringify({
          id: "a1",
          kind: "activation",
          author: "page",
          ts: "2026-12-24T00:00:00+00:00",
          attention: false,
          revision: 1,
          activation: `r1-${mHash}`,
        })}\n`,
      );
      assert.strictEqual(yield* latestTitle(escapedPage), "");
    }).pipe(Effect.scoped, Effect.provide(BunServices.layer)),
  );

  it.live(
    "tracks restarting pages (claimed + unclaimed persistent), freshly bound pre-listing servers, stale listing cleanup, and other-Leaf session fallback",
    () =>
      Effect.gen(function* () {
        const fs = yield* FileSystem.FileSystem;
        const pathService = yield* Path.Path;
        const dir = yield* fs.makeTempDirectoryScoped({ prefix: "leaf-pl-states-" });
        const envLayer = ConfigProvider.layer(
          ConfigProvider.fromEnvRecord({ XDG_STATE_HOME: dir }),
        );

        yield* Effect.gen(function* () {
          const fileLock = yield* FileLock;
          yield* fs.makeDirectory(yield* claimsHome(), { recursive: true });
          const token = yield* hostKey();

          // 1. Unclaimed persistent page whose server is restarting (SERVING_LOCK held,
          //    SERVER_LOCK not held): stays listed with restarting=true, listing preserved.
          const persistent = yield* canonicalPath(pathService.join(dir, "persistent"));
          yield* fs.makeDirectory(persistent);
          yield* writeFakeRevision(
            persistent,
            1,
            "<html><head><title>Persistent Page</title></head></html>",
          );
          yield* SERVICE.write(pathService.join(persistent, SERVICE_FILE), {
            host: "127.0.0.1",
            bind: "127.0.0.1",
            port: 59101,
            enabled: true,
            lifetime: "persistent",
            runtime: {},
            server_id: "srv-p1",
          });
          const pListing = yield* pageListingPath(persistent);
          yield* fs.makeDirectory(pathService.dirname(pListing), { recursive: true });
          yield* fs.writeFileString(
            pListing,
            JSON.stringify({
              page: persistent,
              server_id: "srv-p1",
              url: pageUrl(persistent, "127.0.0.1", 59101, token),
              title: "Persistent Page",
            }),
          );

          // 2. Freshly bound server holding SERVER_LOCK with no page listing yet -> restarting=true.
          const fresh = yield* canonicalPath(pathService.join(dir, "fresh"));
          yield* fs.makeDirectory(fresh);
          yield* writeFakeRevision(
            fresh,
            1,
            "<html><head><title>Fresh Page</title></head></html>",
          );
          yield* SERVICE.write(pathService.join(fresh, SERVICE_FILE), {
            host: "127.0.0.1",
            bind: "127.0.0.1",
            port: 59102,
            enabled: true,
            lifetime: "session",
            runtime: {},
            server_id: "srv-fresh",
          });
          yield* CLAIM.write(yield* claimPath(fresh), {
            page: fresh,
            ts: "2026-12-24T00:00:00+00:00",
            id: "s-fresh",
            generation: "g-fresh",
            acquisition: "a-fresh",
            harness: "claude-code",
            agent: "Claude",
            cwd: "/work/fresh",
          });

          // 3. Live served page whose session record lives at another Leaf's shape (@999):
          //    session_alive falls back to listing.activity.presence !== "gone".
          const otherLeaf = yield* canonicalPath(pathService.join(dir, "other-leaf"));
          yield* fs.makeDirectory(otherLeaf);
          yield* CLAIM.write(yield* claimPath(otherLeaf), {
            page: otherLeaf,
            ts: "2026-12-24T00:00:00+00:00",
            id: "s-other-leaf",
            generation: "g-other",
            acquisition: "a-other",
            harness: "claude-code",
            agent: "Claude",
            cwd: "/work/other",
          });
          const otherSessionFile = yield* sessionFile("s-other-leaf", SESSION_SUFFIX);
          yield* fs.makeDirectory(pathService.dirname(otherSessionFile), {
            recursive: true,
          });
          yield* fs.writeFileString(
            otherSessionFile.replace(/\.lifecycle$/, "@999.lifecycle"),
            JSON.stringify({ format: "leaf-session/999", id: "s-other-leaf" }),
          );
          const otherUrl = pageUrl(otherLeaf, "127.0.0.1", 59103, token);
          const otherListing = yield* pageListingPath(otherLeaf);
          yield* fs.writeFileString(
            otherListing,
            JSON.stringify({
              page: otherLeaf,
              server_id: "srv-other",
              url: otherUrl,
              title: "Other Leaf Page",
              activity: {
                presence: "here",
                state: "idle",
                reason: null,
                intervention: null,
                detail: "",
                observed: "",
                observed_kind: null,
                counts: { running: 0, waiting: 0, stalled: 0, undelivered: 0 },
                ts: null,
                next_transition_at: null,
              },
              on_user_items: [
                {
                  id: "q1",
                  kind: "widget",
                  title: "Pick one",
                  target: "w1",
                  thread: null,
                },
              ],
              threads: { open: 2, unread: 1 },
            }),
          );

          // Hold locks for all three scenarios concurrently.
          const duringLocks = yield* Effect.scoped(
            Effect.gen(function* () {
              yield* fileLock.acquire(pathService.join(persistent, SERVING_LOCK));

              const freshLockPath = pathService.join(fresh, SERVER_LOCK);
              yield* fs.writeFileString(freshLockPath, "srv-fresh");
              yield* fileLock.acquire(freshLockPath);

              const otherLockPath = pathService.join(otherLeaf, SERVER_LOCK);
              yield* fs.writeFileString(otherLockPath, "srv-other");
              yield* fileLock.acquire(otherLockPath);

              assert.strictEqual((yield* livePages()).length, 1);
              return yield* pageList();
            }),
          );

          const byPage = new Map(duringLocks.map((entry) => [entry.page, entry]));
          assert.strictEqual(byPage.size, 3);

          const pEntry = byPage.get(persistent)!;
          assert.isTrue(pEntry.restarting);
          assert.strictEqual(pEntry.url, pageUrl(persistent, "127.0.0.1", 59101, token));
          assert.isNull(pEntry.on_user);
          assert.isNull(pEntry.threads);
          assert.isTrue(yield* fs.exists(pListing));

          const fEntry = byPage.get(fresh)!;
          assert.isTrue(fEntry.restarting);
          assert.strictEqual(fEntry.url, pageUrl(fresh, "127.0.0.1", 59102, token));
          assert.isNull(fEntry.on_user);

          const oEntry = byPage.get(otherLeaf)!;
          assert.isFalse(oEntry.restarting);
          assert.strictEqual(oEntry.url, otherUrl);
          assert.strictEqual(oEntry.on_user, 1);
          assert.deepStrictEqual(oEntry.threads, { open: 2, unread: 1 });
          assert.isTrue(oEntry.session_alive);

          // After locks release: unclaimed persistent drops out and its stale listing is removed.
          const afterRelease = yield* pageList();
          const afterByPage = new Map(afterRelease.map((entry) => [entry.page, entry]));
          assert.isFalse(afterByPage.has(persistent));
          assert.isFalse(yield* fs.exists(pListing));
          assert.isFalse(afterByPage.get(fresh)!.restarting);
          assert.isNull(afterByPage.get(fresh)!.url);
        }).pipe(Effect.provide(Layer.mergeAll(LiveUnitLayer, envLayer)));
      }).pipe(Effect.scoped, Effect.provide(BunServices.layer)),
  );

  it.live("pageListCommand runs cleanly via runLeafCommand (output, --help, and usage refusal)", () =>
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem;
      const dir = yield* fs.makeTempDirectoryScoped({ prefix: "leaf-pl-cli-" });
      const envLayer = ConfigProvider.layer(
        ConfigProvider.fromEnvRecord({ XDG_STATE_HOME: dir }),
      );
      const rootCli = Command.make("leaf").pipe(
        Command.withSubcommands([
          Command.make("page").pipe(Command.withSubcommands([pageListCommand])),
        ]),
      );

      // Empty state home -> {"pages":[]}
      const okConsole = captureConsole();
      const stdout: Array<string> = [];
      const stderr: Array<string> = [];
      const okRes = yield* runLeafCommand(rootCli, ["page", "list"], {
        version: "0.0.0-test",
        writeStdout: (line) => Effect.sync(() => void stdout.push(line)),
        writeStderr: (line) => Effect.sync(() => void stderr.push(line)),
      }).pipe(
        Effect.provideService(Console.Console, okConsole.testConsole),
        Effect.provide(envLayer),
      );
      assert.strictEqual(okRes.exitCode, 0);
      assert.deepStrictEqual(okConsole.lines, ['{"pages":[]}']);
      assert.deepStrictEqual(stderr, []);

      // Bogus flag -> JSON refusal on stdout, exit 2.
      const badStdout: Array<string> = [];
      const badRes = yield* runLeafCommand(rootCli, ["page", "list", "--bogus"], {
        version: "0.0.0-test",
        writeStdout: (line) => Effect.sync(() => void badStdout.push(line)),
        writeStderr: () => Effect.void,
      }).pipe(Effect.provide(envLayer));
      assert.strictEqual(badRes.exitCode, 2);
      assert.strictEqual(badStdout.length, 1);
      const refusal = JSON.parse(badStdout[0]!) as Record<string, unknown>;
      assert.include(String(refusal["error"]), "--bogus");
      assert.deepStrictEqual(refusal["findings"], []);
    }).pipe(Effect.scoped, Effect.provide(BunServices.layer)),
  );

  it.live(
    "differential parity: matches Python `bin/leaf page list` byte-for-byte on live servers, claims, sessions, and gone-page retirement",
    () =>
      Effect.gen(function* () {
        const fs = yield* FileSystem.FileSystem;
        const pathService = yield* Path.Path;
        const spawner = yield* ChildProcessSpawner.ChildProcessSpawner;
        const root = yield* fs.makeTempDirectoryScoped({ prefix: "leaf-diff-pl-" });
        const stateRoot = pathService.join(root, "state");
        const configRoot = pathService.join(root, "config");
        const claudeConfig = pathService.join(root, "claude");
        const codexHome = pathService.join(root, "codex");
        const workHeld = yield* canonicalPath(pathService.join(root, "work-held"));
        const workStopped = yield* canonicalPath(pathService.join(root, "work-stopped"));
        yield* fs.makeDirectory(pathService.join(claudeConfig, "sessions"), {
          recursive: true,
        });
        yield* fs.makeDirectory(codexHome, { recursive: true });
        yield* fs.makeDirectory(workHeld, { recursive: true });
        yield* fs.makeDirectory(workStopped, { recursive: true });

        const baseEnv: Record<string, string | undefined> = {
          XDG_STATE_HOME: stateRoot,
          XDG_CONFIG_HOME: configRoot,
          CLAUDE_CONFIG_DIR: claudeConfig,
          CODEX_HOME: codexHome,
        };

        const heldPage = yield* canonicalPath(pathService.join(root, "held-page"));
        const persistentPage = yield* canonicalPath(
          pathService.join(root, "persistent-page"),
        );
        const stoppedPage = yield* canonicalPath(pathService.join(root, "stopped-page"));
        const codexPage = yield* canonicalPath(pathService.join(root, "codex-page"));
        const gonePage = yield* canonicalPath(pathService.join(root, "gone-page"));

        const startedServers: Array<string> = [];

        yield* Effect.gen(function* () {
          // 1. Initialize real pages via Python `bin/leaf page init` in parallel.
          yield* Effect.forEach(
            [
              [heldPage, "Alpha Held Page"],
              [persistentPage, "Beta Persistent Page"],
              [stoppedPage, "Gamma Stopped Page"],
              [codexPage, "Delta Codex Page"],
              [gonePage, "Omega Gone Page"],
            ] as const,
            ([pageDir, title]) =>
              Effect.gen(function* () {
                const initRes = yield* runPythonLeaf(
                  ["page", "init", "--no-packages", pageDir],
                  baseEnv,
                );
                assert.strictEqual(
                  initRes.exitCode,
                  0,
                  initRes.stderr + initRes.stdout,
                );
                yield* fs.writeFileString(
                  pathService.join(pageDir, "index.html"),
                  `<!doctype html><html lang="en"><head><meta charset="utf-8"><title>${title}</title></head><body><h1>${title}</h1></body></html>\n`,
                );
              }),
            { concurrency: "unbounded" },
          );

          // Write a live Claude Code session registry entry with On Me counter prefix.
          yield* fs.writeFileString(
            pathService.join(claudeConfig, "sessions", `${process.pid}.json`),
            JSON.stringify({
              pid: process.pid,
              sessionId: "diff-claude-live",
              status: "idle",
              statusUpdatedAt: 1_700_000_000_000,
              name: "🍃2 Ship Stage 1D",
            }),
          );

          // Write Codex session index (with rename + torn trailing line).
          yield* fs.writeFileString(
            pathService.join(codexHome, "session_index.jsonl"),
            '{"id":"diff-codex-1","thread_name":"Old Codex Title"}\n' +
              '{"id":"diff-codex-1","thread_name":"Live Codex Thread"}\n' +
              '{"id":"diff-codex-1","thread_na',
          );

          // 2. Start live claimed session server (`heldPage`) via Python `bin/leaf server start`.
          const startHeld = yield* runPythonLeaf(
            ["server", "start", heldPage],
            {
              ...baseEnv,
              CLAUDE_CODE_SESSION_ID: "diff-claude-live",
              CLAUDE_PID: String(process.pid),
            },
            workHeld,
          );
          assert.strictEqual(startHeld.exitCode, 0, startHeld.stderr + startHeld.stdout);
          startedServers.push(heldPage);

          // 3. Start unclaimed persistent server (`persistentPage`) via Python `bin/leaf server start --lifetime persistent`.
          const startPersistent = yield* runPythonLeaf(
            ["server", "start", persistentPage, "--lifetime", "persistent"],
            baseEnv,
          );
          assert.strictEqual(
            startPersistent.exitCode,
            0,
            startPersistent.stderr + startPersistent.stdout,
          );
          startedServers.push(persistentPage);

          // Wait for both real Python servers to publish their initial page listings.
          yield* waitForFile(
            pathService.join(
              stateRoot,
              "leaf",
              "page-listings",
              `${pageKeyOfCanonical(heldPage)}.json`,
            ),
          );
          yield* waitForFile(
            pathService.join(
              stateRoot,
              "leaf",
              "page-listings",
              `${pageKeyOfCanonical(persistentPage)}.json`,
            ),
          );

          // 4. Activate `stoppedPage` & `codexPage` via Python `bin/leaf page state` so real
          //    revisions exist on disk, then claim `stoppedPage` with a dead session and
          //    `codexPage` with a live Codex-shaped claim + session.
          for (const pageDir of [stoppedPage, codexPage]) {
            const stateRes = yield* runPythonLeaf(["page", "state", pageDir], baseEnv);
            assert.strictEqual(stateRes.exitCode, 0, stateRes.stderr + stateRes.stdout);
          }

          // Obtain a guaranteed-dead PID by spawning and awaiting a short-lived process.
          const deadPid = yield* Effect.scoped(
            Effect.gen(function* () {
              const handle = yield* spawner.spawn(
                ChildProcess.make(process.execPath, ["-e", "process.exit(0)"], {
                  stdin: "ignore",
                  stdout: "ignore",
                  stderr: "ignore",
                }),
              );
              yield* handle.exitStatus;
              return Number(handle.pid);
            }),
          );

          const claimStopped = yield* runPythonLeaf(
            ["page", "claim", stoppedPage],
            {
              ...baseEnv,
              CLAUDE_CODE_SESSION_ID: "diff-claude-dead",
              CLAUDE_PID: String(process.pid),
            },
            workStopped,
          );
          assert.strictEqual(
            claimStopped.exitCode,
            0,
            claimStopped.stderr + claimStopped.stdout,
          );

          // Mutate `diff-claude-dead`'s lifecycle owner PID to deadPid & write codex claim/session.
          const envLayer = ConfigProvider.layer(ConfigProvider.fromEnvRecord(baseEnv));
          yield* Effect.gen(function* () {
            const deadLifecyclePath = yield* sessionFile(
              "diff-claude-dead",
              SESSION_SUFFIX,
            );
            const deadRec = yield* SESSION.read(deadLifecyclePath);
            assert.isDefined(deadRec);
            yield* SESSION.write(deadLifecyclePath, {
              ...deadRec!,
              owner: { pid: deadPid },
            });

            yield* SESSION.write(yield* sessionFile("diff-codex-1", SESSION_SUFFIX), {
              id: "diff-codex-1",
              generation: "gen-cx",
              ended: null,
              turn: null,
              turn_opened: null,
              turn_closed: null,
              began: "2026-12-24T00:00:00+00:00",
              revision: 1,
              provider: false,
              owner: { pid: process.pid },
            });
            yield* CLAIM.write(yield* claimPath(codexPage), {
              page: codexPage,
              ts: "2026-12-24T00:00:00+00:00",
              id: "diff-codex-1",
              generation: "gen-cx",
              acquisition: "acq-cx",
              harness: "codex",
              agent: "Codex",
              cwd: "/work/codex",
            });
          }).pipe(Effect.provide(envLayer));

          // 5. Run Python `bin/leaf page list` AND TypeScript `pageListCommand` on identical state!
          const pyListRes = yield* runPythonLeaf(["page", "list"], baseEnv);
          assert.strictEqual(pyListRes.exitCode, 0, pyListRes.stderr + pyListRes.stdout);
          const pyJson = JSON.parse(pyListRes.stdout) as { pages: Array<PageListEntry> };

          const tsConsole = captureConsole();
          const rootCli = Command.make("leaf").pipe(
            Command.withSubcommands([
              Command.make("page").pipe(Command.withSubcommands([pageListCommand])),
            ]),
          );
          const tsRes = yield* runLeafCommand(rootCli, ["page", "list"], {
            version: "0.0.0-diff",
          }).pipe(
            Effect.provideService(Console.Console, tsConsole.testConsole),
            Effect.provide(envLayer),
          );
          assert.strictEqual(tsRes.exitCode, 0);
          assert.strictEqual(tsConsole.lines.length, 1);
          const tsJson = JSON.parse(tsConsole.lines[0]!) as {
            pages: Array<PageListEntry>;
          };

          // Exact structural parity across all 4 pages and all 12 fields!
          assert.deepStrictEqual(tsJson, pyJson);

          // Also run `pageListCommand` in a cold Bun subprocess so default OS `ConfigProvider`
          // reads XDG_STATE_HOME / CLAUDE_CONFIG_DIR / CODEX_HOME identically to Python.
          const pageListModule = pathService.resolve(import.meta.dirname, "page-list.ts");
          const cliPresenterModule = pathService.resolve(
            import.meta.dirname,
            "../platform/cli-presenter.ts",
          );
          const runnerScript = `
            import { BunServices } from "@effect/platform-bun";
            import { Effect } from "effect";
            import { Command } from "effect/cli";
            import { pageListCommand } from ${JSON.stringify(pageListModule)};
            import { runLeafCommand } from ${JSON.stringify(cliPresenterModule)};
            const cli = Command.make("leaf").pipe(
              Command.withSubcommands([
                Command.make("page").pipe(Command.withSubcommands([pageListCommand])),
              ]),
            );
            const res = await Effect.runPromise(
              runLeafCommand(cli, ["page", "list"], { version: "0.0.0-sub" }).pipe(
                Effect.provide(BunServices.layer),
              ),
            );
            process.exitCode = res.exitCode;
          `;
          const bunHandle = yield* spawner.spawn(
            ChildProcess.make(process.execPath, ["--no-install", "-e", runnerScript], {
              env: { ...SCRUBBED_HARNESS_ENV, ...baseEnv },
              extendEnv: true,
              stdin: "ignore",
              stdout: "pipe",
              stderr: "pipe",
            }),
          );
          const [bunOut, bunErr, bunStatus] = yield* Effect.all(
            [
              collectStreamText(bunHandle.stdout),
              collectStreamText(bunHandle.stderr),
              bunHandle.exitStatus,
            ],
            { concurrency: "unbounded" },
          );
          assert.strictEqual(bunStatus._tag, "Exited");
          if (bunStatus._tag === "Exited") {
            assert.strictEqual(Number(bunStatus.code), 0, bunErr);
          }
          assert.strictEqual(bunErr, "");
          assert.deepStrictEqual(JSON.parse(bunOut), pyJson);

          assert.strictEqual(tsJson.pages.length, 4);
          assert.deepStrictEqual(
            tsJson.pages.map((p) => [
              p.title,
              p.harness,
              p.session_name,
              p.session_alive,
              p.url !== null,
              p.on_user,
              p.restarting,
            ]),
            [
              ["Alpha Held Page", "claude-code", "Ship Stage 1D", true, true, 0, false],
              ["Beta Persistent Page", null, null, null, true, 0, false],
              ["Delta Codex Page", "codex", "Live Codex Thread", true, false, null, false],
              ["Gamma Stopped Page", "claude-code", null, false, false, null, false],
            ],
          );

          // 6. Claim `gonePage` via Python, delete its directory, and verify TypeScript
          //    `pageListCommand` retires the gone claim cleanly so Python also sees it gone!
          const claimGone = yield* runPythonLeaf(
            ["page", "claim", gonePage],
            {
              ...baseEnv,
              CLAUDE_CODE_SESSION_ID: "diff-claude-gone",
              CLAUDE_PID: String(process.pid),
            },
            workStopped,
          );
          assert.strictEqual(claimGone.exitCode, 0, claimGone.stderr + claimGone.stdout);
          yield* fs.remove(gonePage, { recursive: true });

          const afterGoneConsole = captureConsole();
          const afterGoneRes = yield* runLeafCommand(rootCli, ["page", "list"], {
            version: "0.0.0-diff",
          }).pipe(
            Effect.provideService(Console.Console, afterGoneConsole.testConsole),
            Effect.provide(envLayer),
          );
          assert.strictEqual(afterGoneRes.exitCode, 0);
          const tsAfterGone = JSON.parse(afterGoneConsole.lines[0]!) as {
            pages: Array<PageListEntry>;
          };
          assert.deepStrictEqual(tsAfterGone, pyJson);

          const pyAfterGone = yield* runPythonLeaf(["page", "list"], baseEnv);
          assert.strictEqual(pyAfterGone.exitCode, 0, pyAfterGone.stderr);
          assert.deepStrictEqual(JSON.parse(pyAfterGone.stdout), tsAfterGone);
        }).pipe(
          Effect.ensuring(
            Effect.forEach(
              startedServers,
              (pageDir) =>
                runPythonLeaf(["server", "stop", pageDir], baseEnv).pipe(Effect.ignore),
              { discard: true },
            ),
          ),
        );
      }).pipe(Effect.scoped, Effect.provide(BunServices.layer)),
    60_000,
  );
});
