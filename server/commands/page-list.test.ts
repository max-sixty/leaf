import { BunServices } from "@effect/platform-bun";
import { assert, describe, it } from "@effect/vitest";
import {
  ConfigProvider,
  DateTime,
  Effect,
  FileSystem,
  Layer,
  Path,
  Stream,
} from "effect";
import { Command } from "effect/cli";
import { HttpClient, HttpClientError } from "effect/http";
import { ChildProcess, ChildProcessSpawner } from "effect/process";
import { Claims } from "../agents/claims";
import { Harnesses } from "../agents/harnesses/index";
import { Presence, readPageListing } from "../agents/presence";
import { LIFECYCLE_SUFFIX, PAGE_CLAIM, SESSION_LIFECYCLE } from "../agents/schemas";
import { Sessions } from "../agents/sessions";
import { runLeafCommand } from "../platform/cli-presenter";
import { HARNESS_IDENTITY_ENV_VARS, SANDBOX_ENV_VARS } from "../platform/env";
import { FileLock } from "../platform/file-lock";
import { Leases, SERVER_LOCK, SERVING_LOCK } from "../platform/leases";
import { ProcessInfo } from "../platform/process-info";
import { withActivatedPage } from "../records/activation";
import { withPageTransaction } from "../records/transaction";
import { compactActivity } from "../serving/listing-publisher";
import {
  ACCESS,
  PageServices,
  pageUrl,
  SERVICE,
  SERVICE_FILE,
} from "../serving/service-record";
import { KERNEL_PROTOCOL } from "../source/registry";
import { RevisionCache } from "../source/revisions";
import { canonicalPath, EVENTS_FILE } from "../storage/files";
import { sha256Hex, StateHome } from "../storage/state-home";
import {
  extractDocumentTitle,
  latestTitle,
  pageList,
  pageListCommand,
  type PageListEntry,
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

const makeUnitLayer = (env: Record<string, string | undefined>) => {
  const envLayer = ConfigProvider.layer(ConfigProvider.fromEnvRecord(env));
  const stateLayer = StateHome.layer.pipe(Layer.provide(envLayer));
  const infra = Layer.mergeAll(
    stateLayer,
    FileLock.layer,
    ProcessInfo.layer,
    RevisionCache.layer,
    DeadHttpLayer,
    envLayer,
  );
  const mid = Layer.mergeAll(
    Leases.layerNoDeps,
    Sessions.layer,
    PageServices.layer,
  ).pipe(Layer.provideMerge(infra));
  const harnessesLayer = Harnesses.layer.pipe(Layer.provideMerge(mid));
  const claimsLayer = Claims.layer.pipe(Layer.provideMerge(harnessesLayer));
  return Presence.layer.pipe(
    Layer.provideMerge(claimsLayer),
    Layer.provideMerge(BunServices.layer),
  );
};

const SCRUBBED_HARNESS_ENV: Readonly<Record<string, undefined>> = Object.fromEntries(
  [...HARNESS_IDENTITY_ENV_VARS, ...SANDBOX_ENV_VARS].map((name) => [name, undefined]),
);

const collectStreamText = (stream: Stream.Stream<Uint8Array, unknown>) =>
  stream.pipe(
    Stream.decodeText(),
    Stream.runFold(
      () => "",
      (acc, chunk) => acc + chunk,
    ),
  );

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

const makeListingJson = (
  page: string,
  serverId: string,
  url: string,
  overrides: Record<string, unknown> = {},
) =>
  JSON.stringify({
    page,
    server_id: serverId,
    url,
    title: "Test Page",
    claim_session: null,
    session_name: null,
    session_cwd: null,
    agent: "Agent",
    activity: {
      presence: "away",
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
    questions: [],
    threads: { open: 0, unread: 0 },
    unread_threads: [],
    ...overrides,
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
    assert.strictEqual(
      extractDocumentTitle(
        "<!doctype html><html><head><title>   </title><title>Later</title></head></html>",
      ),
      "",
    );
    assert.strictEqual(
      extractDocumentTitle("<html><body><p>None</p></body></html>"),
      "",
    );
  });

  it.live(
    "readPageListing decodes complete listings and drops missing or malformed fields",
    () =>
      Effect.gen(function* () {
        const fs = yield* FileSystem.FileSystem;
        const pathService = yield* Path.Path;
        const dir = yield* fs.makeTempDirectoryScoped({ prefix: "leaf-listing-" });
        const pageDir = yield* canonicalPath(pathService.join(dir, "my-page"));
        yield* fs.makeDirectory(pageDir);

        const validPath = pathService.join(dir, "abc123.json");
        yield* fs.writeFileString(
          validPath,
          makeListingJson(pageDir, "srv-1", "http://127.0.0.1:41234/deadbeef/?t=tok", {
            title: "Demo Page",
            threads: { open: 2, unread: 1 },
          }),
        );
        const parsed = yield* readPageListing(validPath);
        assert.isDefined(parsed);
        assert.strictEqual(parsed!.page, pageDir);
        assert.strictEqual(parsed!.serverId, "srv-1");
        assert.strictEqual(parsed!.listing.title, "Demo Page");
        assert.deepStrictEqual(parsed!.listing.threads, { open: 2, unread: 1 });
        assert.strictEqual(parsed!.listing.presence, "away");
        assert.strictEqual(parsed!.listing.questions, 0);

        const badFieldsPath = pathService.join(dir, "bad-fields.json");
        yield* fs.writeFileString(
          badFieldsPath,
          JSON.stringify({
            page: pageDir,
            server_id: "srv-1",
            url: "http://127.0.0.1:41234/deadbeef/?t=tok",
            title: 999,
            threads: { open: -1, unread: "bad" },
            activity: { presence: "bogus" },
            questions: "nope",
          }),
        );
        assert.isUndefined(yield* readPageListing(badFieldsPath));

        const badUrl = pathService.join(dir, "bad-url.json");
        yield* fs.writeFileString(
          badUrl,
          makeListingJson(pageDir, "srv-1", "not a url"),
        );
        assert.isUndefined(yield* readPageListing(badUrl));

        const junk = pathService.join(dir, "junk.json");
        yield* fs.writeFileString(junk, "{");
        assert.isUndefined(yield* readPageListing(junk));
      }).pipe(Effect.scoped, Effect.provide(BunServices.layer)),
  );

  it.live("latestTitle reads the newest activated revision title", () =>
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem;
      const pathService = yield* Path.Path;
      const dir = yield* fs.makeTempDirectoryScoped({ prefix: "leaf-title-" });
      const pageDir = yield* canonicalPath(pathService.join(dir, "demo"));
      yield* fs.makeDirectory(pageDir);
      assert.strictEqual(yield* latestTitle(pageDir), "");

      yield* writeFakeRevision(
        pageDir,
        1,
        "<html><head><title>First</title></head></html>",
      );
      yield* writeFakeRevision(
        pageDir,
        2,
        "<html><head><title>Second  Title</title></head></html>",
      );
      assert.strictEqual(yield* latestTitle(pageDir), "Second Title");
    }).pipe(Effect.scoped, Effect.provide(BunServices.layer)),
  );

  it.live(
    "tracks restarting pages (with/without access key), freshly bound servers, stale listing cleanup, and other-Leaf session fallback",
    () =>
      Effect.gen(function* () {
        const fs = yield* FileSystem.FileSystem;
        const pathService = yield* Path.Path;
        const dir = yield* fs.makeTempDirectoryScoped({ prefix: "leaf-pl-states-" });

        yield* Effect.gen(function* () {
          const home = yield* StateHome;
          const fileLock = yield* FileLock;
          const token = "state-access-token";

          // 1. Unclaimed persistent page whose server is restarting (SERVING_LOCK held).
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
            serverId: "srv-p1",
          });
          const pListing = home.pageListingPath(persistent);
          yield* fs.makeDirectory(pathService.dirname(pListing), { recursive: true });
          yield* fs.writeFileString(
            pListing,
            makeListingJson(
              persistent,
              "srv-p1",
              pageUrl(persistent, "127.0.0.1", 59101, token),
              { title: "Persistent Page" },
            ),
          );

          // Without access@13.json, a restarting page reports restarting=true and url=null without minting a key.
          const noKeyRestart = yield* Effect.scoped(
            Effect.gen(function* () {
              yield* fileLock.acquire(pathService.join(persistent, SERVING_LOCK));
              return yield* pageList();
            }),
          );
          assert.strictEqual(noKeyRestart.length, 1);
          assert.isTrue(noKeyRestart[0]!.restarting);
          assert.isNull(noKeyRestart[0]!.url);
          assert.isFalse(yield* fs.exists(ACCESS.file(home.accessPath, pathService)));

          yield* ACCESS.write(home.accessPath, { token });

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
            serverId: "srv-fresh",
          });
          yield* PAGE_CLAIM.write(home.claimPath(fresh), {
            page: fresh,
            ts: DateTime.makeUnsafe("2026-12-24T00:00:00Z"),
            id: "s-fresh",
            generation: "g-fresh",
            acquisition: "a-fresh",
            harness: "claude-code",
            agent: "Claude",
            cwd: "/work/fresh",
          });

          // 3. Live served page whose session record lives at another Leaf's shape (@999):
          //    session_alive falls back to listing.presence !== "gone".
          const otherLeaf = yield* canonicalPath(pathService.join(dir, "other-leaf"));
          yield* fs.makeDirectory(otherLeaf);
          yield* PAGE_CLAIM.write(home.claimPath(otherLeaf), {
            page: otherLeaf,
            ts: DateTime.makeUnsafe("2026-12-24T00:00:00Z"),
            id: "s-other-leaf",
            generation: "g-other",
            acquisition: "a-other",
            harness: "claude-code",
            agent: "Claude",
            cwd: "/work/other",
          });
          const otherSessionFile = SESSION_LIFECYCLE.file(
            home.sessionFile("s-other-leaf", LIFECYCLE_SUFFIX),
            pathService,
          ).replace("@70.lifecycle", "@999.lifecycle");
          yield* fs.makeDirectory(pathService.dirname(otherSessionFile), {
            recursive: true,
          });
          yield* fs.writeFileString(
            otherSessionFile,
            JSON.stringify({ format: "leaf-session/999", id: "s-other-leaf" }),
          );
          const otherUrl = pageUrl(otherLeaf, "127.0.0.1", 59103, token);
          const otherListing = home.pageListingPath(otherLeaf);
          yield* fs.writeFileString(
            otherListing,
            makeListingJson(otherLeaf, "srv-other", otherUrl, {
              title: "Other Leaf Page",
              claim_session: "s-other-leaf",
              session_cwd: "/work/other",
              agent: "Claude",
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
              questions: [
                {
                  id: "q1",
                  kind: "widget",
                  title: null,
                  target: null,
                  thread: null,
                },
              ],
              threads: { open: 2, unread: 1 },
            }),
          );

          const duringLocks = yield* Effect.scoped(
            Effect.gen(function* () {
              yield* fileLock.acquire(pathService.join(persistent, SERVING_LOCK));

              const freshLockPath = pathService.join(fresh, SERVER_LOCK);
              yield* fs.writeFileString(freshLockPath, "srv-fresh");
              yield* fileLock.acquire(freshLockPath);

              const otherLockPath = pathService.join(otherLeaf, SERVER_LOCK);
              yield* fs.writeFileString(otherLockPath, "srv-other");
              yield* fileLock.acquire(otherLockPath);

              return yield* pageList();
            }),
          );

          const byPage = new Map(duringLocks.map((entry) => [entry.page, entry]));
          assert.strictEqual(byPage.size, 3);

          const pEntry = byPage.get(persistent)!;
          assert.isTrue(pEntry.restarting);
          assert.strictEqual(
            pEntry.url,
            pageUrl(persistent, "127.0.0.1", 59101, token),
          );
          assert.isNull(pEntry.questions);
          assert.isNull(pEntry.threads);
          assert.isTrue(yield* fs.exists(pListing));

          const fEntry = byPage.get(fresh)!;
          assert.isTrue(fEntry.restarting);
          assert.strictEqual(fEntry.url, pageUrl(fresh, "127.0.0.1", 59102, token));
          assert.isNull(fEntry.questions);

          const oEntry = byPage.get(otherLeaf)!;
          assert.isFalse(oEntry.restarting);
          assert.strictEqual(oEntry.url, otherUrl);
          assert.strictEqual(oEntry.questions, 1);
          assert.deepStrictEqual(oEntry.threads, { open: 2, unread: 1 });
          assert.isTrue(oEntry.session_alive);

          // After locks release: unclaimed persistent drops out and its stale listing is removed.
          const afterRelease = yield* pageList();
          const afterByPage = new Map(afterRelease.map((entry) => [entry.page, entry]));
          assert.isFalse(afterByPage.has(persistent));
          assert.isFalse(yield* fs.exists(pListing));
          assert.isFalse(afterByPage.get(fresh)!.restarting);
          assert.isNull(afterByPage.get(fresh)!.url);
        }).pipe(Effect.provide(makeUnitLayer({ XDG_STATE_HOME: dir })));
      }).pipe(Effect.scoped, Effect.provide(BunServices.layer)),
  );

  it.live(
    "reports no session listening on the live page and in pageList when claim@68.json has no @70.lifecycle and a comment is posted",
    () =>
      Effect.gen(function* () {
        const fs = yield* FileSystem.FileSystem;
        const pathService = yield* Path.Path;
        const dir = yield* fs.makeTempDirectoryScoped({ prefix: "leaf-missing-lc-" });
        const stateRoot = pathService.join(dir, "state");
        const pageDir = yield* canonicalPath(pathService.join(dir, "upgrade-page"));
        yield* fs.makeDirectory(pageDir, { recursive: true });
        yield* fs.writeFileString(
          pathService.join(pageDir, "layer.json"),
          JSON.stringify({
            format: `leaf-layer/${KERNEL_PROTOCOL}`,
            packages: ["default"],
          }),
        );
        yield* fs.writeFileString(pathService.join(pageDir, EVENTS_FILE), "");
        yield* fs.writeFileString(
          pathService.join(pageDir, "index.html"),
          '<!doctype html><html><head><title>Upgrade Gap</title></head><body><section id="s1"><p>Hello.</p></section></body></html>',
        );

        yield* Effect.gen(function* () {
          const home = yield* StateHome;
          const fileLock = yield* FileLock;
          const presence = yield* Presence;

          // Activate r1 and post a user comment after reload while no @70.lifecycle exists.
          yield* withActivatedPage(pageDir, () => Effect.void);
          const events = yield* withPageTransaction(pageDir, {}, (tx) =>
            Effect.gen(function* () {
              yield* tx.appendAdmitted({
                kind: "comment",
                author: "user",
                revision: 1,
                text: "Comment posted after plugin reload",
                anchor: { element: "s1" },
              });
              return tx.events;
            }),
          );

          // Write a standing claim@68.json and only a legacy @69.lifecycle (no @70.lifecycle).
          const sid = "claude-before-prompt";
          yield* PAGE_CLAIM.write(home.claimPath(pageDir), {
            page: pageDir,
            ts: DateTime.makeUnsafe("2026-12-24T10:00:00Z"),
            id: sid,
            generation: "gen-old",
            acquisition: "acq-old",
            harness: "claude-code",
            agent: "Claude",
            cwd: "/work/project",
          });
          const legacyPath = SESSION_LIFECYCLE.file(
            home.sessionFile(sid, LIFECYCLE_SUFFIX),
            pathService,
          ).replace("@70.lifecycle", "@69.lifecycle");
          yield* fs.makeDirectory(pathService.dirname(legacyPath), {
            recursive: true,
          });
          yield* fs.writeFileString(
            legacyPath,
            JSON.stringify({
              format: "leaf-session/69",
              id: sid,
              generation: "gen-old",
              revision: 1,
              began: "2026-12-24T10:00:00Z",
              ended: null,
              provider: false,
              turn: null,
              turn_opened: null,
              turn_closed: null,
              owner: { pid: process.pid },
            }),
          );

          // Live page reading: session is not alive, not listening, presence is "gone",
          // and the posted comment triggers intervention: "reclaim" (not queued/waiting on Claude).
          const present = yield* presence.presence(pageDir, events);
          const reading = yield* presence.readWork(pageDir, events);
          assert.strictEqual(present.session_alive, false);
          assert.strictEqual(present.listening, false);
          assert.strictEqual(present.input_wakes, false);
          assert.strictEqual(reading.work.activity.presence, "gone");
          assert.strictEqual(reading.work.activity.state, "waiting");
          assert.strictEqual(reading.work.activity.intervention, "reclaim");
          assert.strictEqual(reading.work.activity.counts.undelivered, 1);

          // Publish the compact listing a Bun server writes and check `leaf page list`.
          const listingPath = home.pageListingPath(pageDir);
          yield* fs.makeDirectory(pathService.dirname(listingPath), {
            recursive: true,
          });
          const {
            workflows: _workflows,
            own_tasks: _ownTasks,
            records: _records,
            answers: _answers,
            ...activityBase
          } = reading.work.activity;
          const url = pageUrl(pageDir, "127.0.0.1", 59199, "tok");
          yield* fs.writeFileString(
            listingPath,
            makeListingJson(pageDir, "srv-upgrade", url, {
              title: "Upgrade Gap",
              claim_session: present.claim_session,
              session_name: present.session_name,
              session_cwd: present.session_cwd,
              agent: present.agent,
              activity: compactActivity({
                ...activityBase,
                answers: reading.work.answers.map((item) => item.task),
              }),
              threads: { open: 1, unread: 0 },
            }),
          );

          const decoded = yield* readPageListing(listingPath);
          assert.isDefined(decoded);
          assert.strictEqual(decoded!.listing.presence, "gone");

          const whileServed = yield* Effect.scoped(
            Effect.gen(function* () {
              const lockPath = pathService.join(pageDir, SERVER_LOCK);
              yield* fs.writeFileString(lockPath, "srv-upgrade");
              yield* fileLock.acquire(lockPath);
              return yield* pageList();
            }),
          );
          assert.strictEqual(whileServed.length, 1);
          assert.strictEqual(whileServed[0]!.page, pageDir);
          assert.strictEqual(whileServed[0]!.session_alive, false);

          // When no server is up either, pageList still reports session_alive: false.
          const unserved = yield* pageList();
          assert.strictEqual(unserved.length, 1);
          assert.strictEqual(unserved[0]!.session_alive, false);
        }).pipe(Effect.provide(makeUnitLayer({ XDG_STATE_HOME: stateRoot })));
      }).pipe(Effect.scoped, Effect.provide(BunServices.layer)),
  );

  it.live(
    "pageListCommand runs cleanly via runLeafCommand (output, --help, and usage refusal)",
    () =>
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

        const okStdout: Array<string> = [];
        const stderr: Array<string> = [];
        const okRes = yield* runLeafCommand(rootCli, ["page", "list"], {
          version: "0.0.0-test",
          writeStdout: (line) => Effect.sync(() => void okStdout.push(line)),
          writeStderr: (line) => Effect.sync(() => void stderr.push(line)),
        }).pipe(Effect.provide(envLayer));
        assert.strictEqual(okRes.exitCode, 0);
        assert.deepStrictEqual(okStdout, ['{"pages":[]}']);
        assert.deepStrictEqual(stderr, []);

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
    "subprocess `bun server/main.ts page list` lists unified @1 sessions/claims/services and retires gone pages",
    () =>
      Effect.gen(function* () {
        const fs = yield* FileSystem.FileSystem;
        const pathService = yield* Path.Path;
        const spawner = yield* ChildProcessSpawner.ChildProcessSpawner;
        const mainTs = pathService.resolve(import.meta.dirname, "../main.ts");
        const root = yield* fs.makeTempDirectoryScoped({ prefix: "leaf-sub-pl-" });
        const stateRoot = pathService.join(root, "state");
        const claudeConfig = pathService.join(root, "claude");
        const codexHome = pathService.join(root, "codex");
        yield* fs.makeDirectory(pathService.join(claudeConfig, "sessions"), {
          recursive: true,
        });
        yield* fs.makeDirectory(codexHome, { recursive: true });

        const baseEnv: Record<string, string | undefined> = {
          XDG_STATE_HOME: stateRoot,
          CLAUDE_CONFIG_DIR: claudeConfig,
          CODEX_HOME: codexHome,
        };

        const runBunMainPageList = () =>
          Effect.gen(function* () {
            const handle = yield* spawner.spawn(
              ChildProcess.make(
                process.execPath,
                ["--no-install", mainTs, "page", "list"],
                {
                  env: { ...SCRUBBED_HARNESS_ENV, ...baseEnv },
                  extendEnv: true,
                  stdin: "ignore",
                  stdout: "pipe",
                  stderr: "pipe",
                },
              ),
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

        const heldPage = yield* canonicalPath(pathService.join(root, "held-page"));
        const codexPage = yield* canonicalPath(pathService.join(root, "codex-page"));
        const deadPage = yield* canonicalPath(pathService.join(root, "dead-page"));
        const gonePage = yield* canonicalPath(pathService.join(root, "gone-page"));
        for (const [pageDir, title] of [
          [heldPage, "Alpha Held Page"],
          [codexPage, "Delta Codex Page"],
          [deadPage, "Gamma Stopped Page"],
          [gonePage, "Omega Gone Page"],
        ] as const) {
          yield* fs.makeDirectory(pageDir, { recursive: true });
          yield* writeFakeRevision(
            pageDir,
            1,
            `<html><head><title>${title}</title></head><body></body></html>`,
          );
        }

        yield* fs.writeFileString(
          pathService.join(claudeConfig, "sessions", `${process.pid}.json`),
          JSON.stringify({
            pid: process.pid,
            sessionId: "sub-claude-live",
            status: "idle",
            statusUpdatedAt: 1_700_000_000_000,
            name: "🍃2 Ship Stage 3B",
          }),
        );
        yield* fs.writeFileString(
          pathService.join(codexHome, "session_index.jsonl"),
          '{"id":"sub-codex-1","thread_name":"Live Codex Thread"}\n',
        );

        yield* Effect.gen(function* () {
          const sessions = yield* Sessions;
          const claims = yield* Claims;

          const ccSession = yield* sessions.ensure("sub-claude-live", {
            kind: "pid",
            pid: process.pid,
          });
          yield* claims.publish(heldPage, {
            page: heldPage,
            ts: DateTime.makeUnsafe("2026-12-24T00:00:00Z"),
            id: "sub-claude-live",
            generation: ccSession.generation,
            acquisition: "acq-cc",
            harness: "claude-code",
            agent: "Claude",
            cwd: "/work/cc",
          });

          const cxSession = yield* sessions.ensure("sub-codex-1", {
            kind: "pid",
            pid: process.pid,
          });
          yield* claims.publish(codexPage, {
            page: codexPage,
            ts: DateTime.makeUnsafe("2026-12-24T00:00:00Z"),
            id: "sub-codex-1",
            generation: cxSession.generation,
            acquisition: "acq-cx",
            harness: "codex",
            agent: "Codex",
            cwd: "/work/cx",
          });

          const deadSession = yield* sessions.ensure("sub-claude-dead", {
            kind: "pid",
            pid: 999_999_999,
          });
          yield* PAGE_CLAIM.write((yield* StateHome).claimPath(deadPage), {
            page: deadPage,
            ts: DateTime.makeUnsafe("2026-12-24T00:00:00Z"),
            id: "sub-claude-dead",
            generation: deadSession.generation,
            acquisition: "acq-dead",
            harness: "claude-code",
            agent: "Claude",
            cwd: "/work/dead",
          });

          yield* claims.publish(gonePage, {
            page: gonePage,
            ts: DateTime.makeUnsafe("2026-12-24T00:00:00Z"),
            id: "sub-claude-live",
            generation: ccSession.generation,
            acquisition: "acq-gone",
            harness: "claude-code",
            agent: "Claude",
            cwd: "/work/gone",
          });
        }).pipe(Effect.provide(makeUnitLayer(baseEnv)));

        // Delete gonePage before running the CLI subprocess so page list retires it.
        yield* fs.remove(gonePage, { recursive: true });

        const res = yield* runBunMainPageList();
        assert.strictEqual(res.exitCode, 0, res.stderr + res.stdout);
        assert.strictEqual(res.stderr, "");
        const parsed = JSON.parse(res.stdout) as { pages: Array<PageListEntry> };
        assert.deepStrictEqual(
          parsed.pages.map((p) => [
            p.title,
            p.harness,
            p.session_name,
            p.session_alive,
            p.session_cwd,
          ]),
          [
            ["Alpha Held Page", "claude-code", "Ship Stage 3B", true, "/work/cc"],
            ["Delta Codex Page", "codex", "Live Codex Thread", true, "/work/cx"],
            ["Gamma Stopped Page", "claude-code", null, false, "/work/dead"],
          ],
        );
      }).pipe(Effect.scoped, Effect.provide(BunServices.layer)),
  );
});
