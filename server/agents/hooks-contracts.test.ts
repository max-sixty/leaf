import { BunServices } from "@effect/platform-bun";
import { assert, describe, it } from "@effect/vitest";
import {
  Clock,
  DateTime,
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
  Scope,
} from "effect";
import { vi } from "vitest";
import { TestClock } from "effect/testing";
import { runMainCli } from "../commands/cli-test-helpers";
import { cmdTaskCreate, cmdTaskStatus } from "../commands/task";
import { cmdClaim, cmdClose, cmdRelease, startPage } from "../pages/hosting";
import { cmdPackageInstall } from "../pages/packages";
import { renewForCommand, renewLayer } from "../pages/renewal";
import { cmdInit, refuseAsInit } from "../pages/vendoring";
import { FileLock } from "../platform/file-lock";
import { Leases, SERVER_LOCK } from "../platform/leases";
import { ProcessInfo } from "../platform/process-info";
import { RefusedError } from "../platform/refusals";
import { SCRUBBED_ENV } from "../platform/launcher-test-helpers";
import { activateSource } from "../records/activation";
import { writeRefusal } from "../records/admission";
import { acknowledged, readEvents, unacknowledged } from "../records/events";
import { readObservations } from "../records/observations";
import { cmdStamp } from "../records/stamping";
import { answerRef } from "../records/tasks";
import { withPageTransaction } from "../records/transaction";
import { openWatchFeed } from "../serving/page-inputs";
import { makeLivePageSource } from "../serving/page-source";
import { ServingRuntime } from "../serving/runtime";
import { WakeNotifier } from "../serving/services";
import { PageServices, PREVIEW, PREVIEW_FILE } from "../serving/service-record";
import { LAYER_FILE, readLayerRecord, writeLayerRecord } from "../source/layer";
import { latestRevision, type RevisionCache } from "../source/revisions";
import {
  canonicalPath,
  EVENTS_FILE,
  KERNEL_PROTOCOL,
  PACKAGES_DIR,
  pluginRoot,
  REVISIONS_DIR,
} from "../storage/files";
import { LoadedCopyLayer } from "../storage/loaded-copy";
import { pageKeyOfCanonical, StateHome } from "../storage/state-home";
import { Claims, type ClaimsService } from "./claims";
import { waitingDelivery } from "./codex";
import { Completions } from "./completions";
import {
  Delivery,
  inlineContext,
  inlineDelivery,
  pointedDeliveryId,
  readJsonBlock,
  selectPickups,
} from "./delivery";
import { CLAUDE_CODE_SPEC, claudeCodeConfigDir } from "./harnesses/claude-code";
import { fitsHookContext, Harnesses, type HarnessInstance } from "./harnesses/index";
import type { HookHarnessName, HookPayload } from "./harnesses/types";
import { HookTransport } from "./hook-transport";
import { Hooks } from "./hooks";
import { Presence } from "./presence";
import type { LiveTurn, SessionLifecycle } from "./schemas";
import { cmdSessionSet } from "./session-changes";
import { isTurnClosed, Sessions } from "./sessions";
import {
  type AgentTestLayerOptions,
  type AgentTestServices,
  hookContext,
  makeAgentTestLayer,
} from "./test-helpers";
import { Thread } from "./thread";
import { Wake } from "./wake";
import { cmdWait } from "./watch";

const PAGE_HTML =
  '<!doctype html><html lang="en"><head><title>Hooks</title></head><body><main><section id="sec"><h1>Plan</h1><p>Content</p></section></main></body></html>';

const VERDICT_FIXTURE = "tests/fixtures/packages/verdict";

type EnvMap = Record<string, string | undefined>;
type SessionMode = "claude" | "pi" | "bare";

interface SessionOpts extends AgentTestLayerOptions {
  readonly mode?: SessionMode;
  readonly session?: string;
  readonly extra?: EnvMap;
  readonly interactive?: boolean;
  readonly liveTurn?: () => LiveTurn | null;
  readonly nudge?: (line: string) => boolean;
}

const sessionEnv = (
  stateHome: string,
  mode: SessionMode = "claude",
  session = "s1",
  extra: EnvMap = {},
): EnvMap => ({
  ...SCRUBBED_ENV,
  XDG_STATE_HOME: stateHome,
  CLAUDE_CONFIG_DIR: `${stateHome}/claude-cfg`,
  ...(mode === "claude"
    ? {
        CLAUDE_CODE_SESSION_ID: session,
        CLAUDE_PID: String(process.pid),
        LEAF_DELIVERS: String(process.pid),
      }
    : mode === "pi"
      ? { PI_SESSION_ID: session, LEAF_PI_PID: String(process.pid) }
      : {}),
  ...extra,
});

const layerFor = (stateHome: string, options: SessionOpts = {}) => {
  const {
    mode = "claude",
    session = "s1",
    extra,
    interactive,
    liveTurn,
    nudge,
    ...rest
  } = options;
  const wrapHarnesses: AgentTestLayerOptions["wrapHarnesses"] =
    liveTurn || nudge
      ? (real) =>
          Harnesses.of({
            ...real,
            ...(liveTurn ? { liveTurn: () => Effect.sync(() => liveTurn()) } : {}),
            ...(nudge ? { nudge: (_h, line) => Effect.sync(() => nudge(line())) } : {}),
          })
      : undefined;
  const wrapProc: AgentTestLayerOptions["wrapProc"] = interactive
    ? (real) =>
        ProcessInfo.of({
          ...real,
          processArgv: (pid) =>
            pid === process.pid ? Effect.succeed(["claude"]) : real.processArgv(pid),
        })
    : undefined;
  return makeAgentTestLayer(sessionEnv(stateHome, mode, session, extra), {
    ...rest,
    ...(wrapProc ? { wrapProc } : {}),
    ...(wrapHarnesses ? { wrapHarnesses } : {}),
  });
};

interface TempEnv {
  readonly fs: FileSystem.FileSystem;
  readonly p: Path.Path;
  readonly dir: string;
  readonly stateHome: string;
  readonly at: (...parts: ReadonlyArray<string>) => string;
}

type BunLayerServices = Layer.Success<typeof BunServices.layer>;
type ContractServices = AgentTestServices;

const withTempEnv = <A, E>(
  prefix: string,
  run: (env: TempEnv) => Effect.Effect<A, E, BunLayerServices | Scope.Scope>,
) =>
  Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem;
    const p = yield* Path.Path;
    const dir = yield* fs.makeTempDirectoryScoped({ prefix });
    const at = (...parts: ReadonlyArray<string>) => p.join(dir, ...parts);
    return yield* run({ fs, p, dir, stateHome: p.join(dir, "state"), at });
  }).pipe(Effect.scoped, Effect.provide(BunServices.layer));

const inSession =
  (stateHome: string, options?: SessionOpts) =>
  <A, E, R>(body: Effect.Effect<A, E, R>) =>
    body.pipe(Effect.provide(layerFor(stateHome, options)));

const withSession = <A, E>(
  prefix: string,
  run: (env: TempEnv) => Effect.Effect<A, E, ContractServices | Scope.Scope>,
  options?: SessionOpts,
) => withTempEnv(prefix, (env) => run(env).pipe(inSession(env.stateHome, options)));

const verdictSpec = Effect.fnUntraced(function* () {
  const pathService = yield* Path.Path;
  const abs = pathService.join(yield* pluginRoot(), VERDICT_FIXTURE);
  const relRaw = pathService.relative(process.cwd(), abs);
  return {
    abs,
    rel: relRaw.startsWith(".") ? relRaw : `./${relRaw}`,
    html: PAGE_HTML.replace(
      "<p>Content</p>",
      '<lf-group id="g" label="Ship?"><lf-verdict id="call"></lf-verdict></lf-group>',
    ),
  };
});

const initPage = Effect.fnUntraced(function* (
  pageDir: string,
  options?: {
    readonly html?: string;
    readonly selected?: ReadonlyArray<string>;
    readonly claim?: boolean;
    readonly stamp?: boolean;
  },
) {
  const fs = yield* FileSystem.FileSystem;
  const pathService = yield* Path.Path;
  yield* cmdInit(pageDir, { selected: options?.selected ?? [] });
  const canonical = yield* canonicalPath(pageDir);
  yield* fs.writeFileString(
    pathService.join(canonical, "index.html"),
    options?.html ?? PAGE_HTML,
  );
  if (options?.stamp) {
    yield* cmdStamp(canonical, "First");
  } else {
    yield* activateSource(canonical);
  }
  if (options?.claim !== false) {
    const harness = (yield* (yield* Harnesses).fromEnv)!;
    const claims = yield* Claims;
    const claim = yield* claims.prepare(
      harness,
      canonical,
      pathService.dirname(canonical),
    );
    yield* claims.publish(canonical, claim);
  }
  return canonical;
});

const claimAs = Effect.fnUntraced(function* (
  pageDir: string,
  harness: HarnessInstance,
  cwd = "/tmp",
) {
  const claims = yield* Claims;
  const prepared = yield* claims.prepare(harness, pageDir, cwd);
  return yield* claims.publish(pageDir, prepared);
});

const txnAppend = (pageDir: string, event: Readonly<Record<string, unknown>>) =>
  withPageTransaction(pageDir, {}, (txn) =>
    txn.appendAdmitted(event).pipe(Effect.map((r) => r.record)),
  );

const watchOnce = (
  harness: HookHarnessName,
  event: string,
  sessionId = "s1",
  extra: HookPayload = {},
) =>
  Hooks.use((h) =>
    h.cmdWatch(
      harness,
      { hook_event_name: event, session_id: sessionId, ...extra },
      { maxPasses: 1 },
    ),
  );

const waitSilent = (pageDir?: string) => cmdWait(pageDir, { maxPasses: 1 });

const say = (
  pageDir: string,
  text: string,
  extra: Readonly<Record<string, unknown>> = {},
) =>
  txnAppend(pageDir, { kind: "comment", author: "user", revision: 1, text, ...extra });

const appendRawEvent = Effect.fnUntraced(function* (
  pageDir: string,
  raw: Readonly<Record<string, unknown>>,
) {
  const fs = yield* FileSystem.FileSystem;
  const pathService = yield* Path.Path;
  const logPath = pathService.join(pageDir, EVENTS_FILE);
  const existing = yield* fs.readFileString(logPath);
  const count = existing.split("\n").filter((line) => line.trim().length > 0).length;
  const line = JSON.stringify({
    seq: count + 1,
    id: `raw-${count + 1}`,
    ts: "2026-12-24T12:00:00+00:00",
    ...raw,
  });
  yield* fs.writeFileString(logPath, `${existing}${line}\n`);
});

const fireHook = Effect.fnUntraced(function* (
  harness: HookHarnessName,
  payload: HookPayload,
  options?: { readonly dropped?: boolean },
) {
  const fs = yield* FileSystem.FileSystem;
  const p = yield* Path.Path;
  let transcriptPath: string | undefined;
  let effective = payload;
  if (harness === "claude-code") {
    const sid =
      typeof payload["session_id"] === "string" ? payload["session_id"] : "s1";
    transcriptPath =
      typeof payload["transcript_path"] === "string"
        ? payload["transcript_path"]
        : p.join(yield* claudeCodeConfigDir, "projects", "test", `${sid}.jsonl`);
    effective = { transcript_path: transcriptPath, ...payload };
  }
  const out: Array<string> = [];
  yield* (yield* Hooks).cmdHook(harness, effective, {
    emit: (line) => Effect.sync(() => void out.push(line)),
  });
  const joined = out.join("\n");
  if (transcriptPath !== undefined && !options?.dropped && joined.length > 0) {
    const ctx = (
      JSON.parse(joined) as {
        hookSpecificOutput?: { additionalContext?: unknown };
      }
    ).hookSpecificOutput?.additionalContext;
    if (typeof ctx === "string" && ctx.length > 0) {
      yield* fs.makeDirectory(p.dirname(transcriptPath), { recursive: true });
      const row = JSON.stringify({
        type: "attachment",
        attachment: {
          type: "hook_additional_context",
          content: [ctx],
          hookName: payload["hook_event_name"],
        },
      });
      yield* fs.writeFileString(transcriptPath, `${row}\n`, { flag: "a" });
    }
  }
  return joined;
});

const cc = (
  event: string,
  sessionId = "s1",
  extra: HookPayload = {},
  options?: { readonly dropped?: boolean },
) =>
  fireHook(
    "claude-code",
    { hook_event_name: event, session_id: sessionId, ...extra },
    options,
  );

const pi = (event: string, sessionId = "s1", extra: HookPayload = {}) =>
  fireHook("pi", { hook_event_name: event, session_id: sessionId, ...extra });

const ccCtx = (
  event: string,
  sessionId = "s1",
  extra: HookPayload = {},
  options?: { readonly dropped?: boolean },
) => cc(event, sessionId, extra, options).pipe(Effect.map(hookContext));

const piCtx = (event: string, sessionId = "s1", extra: HookPayload = {}) =>
  pi(event, sessionId, extra).pipe(Effect.map(hookContext));

const inlinedOf = (context: string): Readonly<Record<string, unknown>> => {
  const parsed = inlineDelivery(context);
  assert.isDefined(parsed, `expected inline delivery in: ${context}`);
  return parsed![0];
};

const inlinedIds = (rawOut: string): ReadonlyArray<string> =>
  batchesOf(inlinedOf(hookContext(rawOut)))[0]!.events.map((e) => String(e["id"]));

const hasPickup = (pageDir: string) =>
  readEvents(pageDir).pipe(Effect.map((evs) => evs.some((e) => e.kind === "delivery")));

const turnClosed = (pageDir: string) =>
  Presence.use((pr) => pr.presence(pageDir, [])).pipe(Effect.map((r) => r.turn_closed));

const workOf = (pageDir: string) =>
  Effect.gen(function* () {
    return (yield* (yield* Presence).readWork(pageDir, yield* readEvents(pageDir)))
      .work;
  });

const batchesOf = (
  envelope: Readonly<Record<string, unknown>>,
): ReadonlyArray<{
  readonly page: string;
  readonly events: ReadonlyArray<Readonly<Record<string, unknown>>>;
}> =>
  envelope["batches"] as ReadonlyArray<{
    readonly page: string;
    readonly events: ReadonlyArray<Readonly<Record<string, unknown>>>;
  }>;

const handed = Effect.fnUntraced(function* (pageDir: string, inputId: string) {
  const events = yield* readEvents(pageDir);
  return selectPickups(events, { phase: "opened", inputId }).length > 0;
});

const ackThrough = (pageDir: string) =>
  readEvents(pageDir).pipe(Effect.map(acknowledged));

const leftOwedIds = Effect.fnUntraced(function* (pageDir: string) {
  const wake = yield* Wake;
  const left = yield* withPageTransaction(pageDir, {}, (txn) => wake.leftOwed(txn));
  if (left === null) return [];
  return [...left.updates.map((u) => u.input), ...left.ownTasks.map((t) => t.id)];
});

const receiveThrough = Effect.fnUntraced(function* (
  pageDir: string,
  seq: number,
  sessionId = "s1",
) {
  const delivery = yield* Delivery;
  yield* withPageTransaction(pageDir, {}, (txn) =>
    Effect.gen(function* () {
      const pending = unacknowledged(txn.events, txn.cursor).filter(
        (e) => e.seq <= seq,
      );
      if (pending.length > 0) {
        yield* delivery.recordPickup(txn, pending, { session: sessionId });
      }
      yield* delivery.recordAck(txn, seq);
    }),
  );
});

const serveFixture = Effect.fnUntraced(function* (
  pageDir: string,
  port: number,
  lifetime: "session" | "persistent" = "persistent",
  serverId = `srv-${port}`,
) {
  const fs = yield* FileSystem.FileSystem;
  const pathService = yield* Path.Path;
  const fileLock = yield* FileLock;
  const pageServices = yield* PageServices;
  yield* pageServices.writeService(pageDir, {
    host: "127.0.0.1",
    bind: "127.0.0.1",
    port,
    enabled: true,
    lifetime,
    runtime: { path: yield* pluginRoot(), dirty: false },
    serverId,
  });
  const lockPath = pathService.join(pageDir, SERVER_LOCK);
  const lock = yield* fileLock.acquire(lockPath);
  yield* fs.writeFileString(lockPath, serverId);
  return lock;
});

const markPreview = Effect.fnUntraced(function* (pageDir: string) {
  const pathService = yield* Path.Path;
  yield* PREVIEW.write(pathService.join(pageDir, PREVIEW_FILE), {
    example: "triage-board",
    checkout: "base",
    interaction: "user",
    started: "2026-11-29T12:00:00Z",
    input: { source: "a".repeat(64), authored: "b".repeat(64) },
  });
});

const vendoredAtProtocol = Effect.fnUntraced(function* (
  pageDir: string,
  options?: { readonly newer?: boolean },
) {
  const fs = yield* FileSystem.FileSystem;
  const pathService = yield* Path.Path;
  const current = yield* readLayerRecord(pageDir);
  assert.isNotNull(current);
  const foreign = options?.newer ? "999.0" : "0.1";
  yield* fs.writeFileString(
    pathService.join(pageDir, LAYER_FILE),
    `${JSON.stringify({ format: `leaf-layer/${foreign}`, packages: current!.packages })}\n`,
  );
  return foreign;
});

const hooksRanAnotherLeaf = Effect.fnUntraced(function* (
  sessionId: string,
  root: string,
  options?: { readonly older?: boolean },
) {
  const fs = yield* FileSystem.FileSystem;
  const pathService = yield* Path.Path;
  const regDir = pathService.join(root, "browser", "runtime");
  yield* fs.makeDirectory(regDir, { recursive: true });
  const protocol = options?.older === false ? KERNEL_PROTOCOL : "0.1";
  yield* fs.writeFileString(
    pathService.join(regDir, "kernel-registry.json"),
    JSON.stringify({ $events: { protocol } }),
  );
  yield* (yield* Sessions).recordHookSeen(sessionId, root);
});

const saveLetter = Effect.fnUntraced(function* (pageDir: string, words: string) {
  const fs = yield* FileSystem.FileSystem;
  const pathService = yield* Path.Path;
  const htmlPath = pathService.join(pageDir, "index.html");
  const current = yield* fs.readFileString(htmlPath);
  if (!current.includes("lf-draft")) {
    yield* fs.writeFileString(
      htmlPath,
      PAGE_HTML.replace(
        "</section>",
        '<lf-draft id="letter"><pre>Pay by 8 January.</pre></lf-draft></section>',
      ),
    );
    yield* cmdStamp(pageDir, "With letter");
  }
  const rev = latestRevision(yield* readEvents(pageDir)) ?? 1;
  return yield* withPageTransaction(pageDir, {}, (txn) =>
    txn
      .appendAdmitted({
        kind: "action",
        author: "user",
        revision: rev,
        widget: "letter",
        verb: "edit",
        detail: { value: words },
      })
      .pipe(Effect.map((r) => r.record)),
  );
});

const runningListed = (item: string) =>
  `the page shows 1 item you marked running as “On it” until you answer or end it: ${item}`;

const workingStart = Effect.fnUntraced(function* (pageDir: string, text: string) {
  const task = yield* cmdTaskCreate(pageDir, "page", "Current work", {
    status: "running",
    text,
  });
  return task;
});

const writeClaudeRegistry = Effect.fnUntraced(function* (
  claudeConfigDir: string,
  entry: Readonly<Record<string, unknown>>,
) {
  const fs = yield* FileSystem.FileSystem;
  const pathService = yield* Path.Path;
  const sessionsDir = pathService.join(claudeConfigDir, "sessions");
  yield* fs.makeDirectory(sessionsDir, { recursive: true });
  yield* fs.writeFileString(
    pathService.join(sessionsDir, `${process.pid}.json`),
    JSON.stringify({ pid: process.pid, ...entry }),
  );
});

const publishListing = Effect.fnUntraced(function* (
  pageDir: string,
  serverId: string,
  payload: Readonly<Record<string, unknown>>,
) {
  const fs = yield* FileSystem.FileSystem;
  const pathService = yield* Path.Path;
  const home = yield* StateHome;
  const outPath = home.pageListingPath(pageDir);
  yield* fs.makeDirectory(pathService.dirname(outPath), { recursive: true });
  yield* fs.writeFileString(
    outPath,
    JSON.stringify({
      page: pageDir,
      server_id: serverId,
      url: "http://127.0.0.1:1/?t=k",
      title: "Release",
      ...payload,
    }),
  );
});

describe("hooks contracts: pages follower, previews, retitling, completions", () => {
  it.live(
    "pages follower without held pages emits empty listing without taking fork-lane",
    () =>
      withSession("leaf-hc-empty-", ({ at }) =>
        Effect.gen(function* () {
          const claims = yield* Claims;
          const sessions = yield* Sessions;
          const hooks = yield* Hooks;
          const leases = yield* Leases;
          const home = yield* StateHome;
          yield* initPage(at("page"));
          yield* sessions.endSession("s1");
          assert.isAtLeast((yield* claims.list("s1")).length, 1);
          assert.deepStrictEqual(yield* claims.held("s1"), []);
          let laneTaken = false;
          const lines: Array<string> = [];
          yield* hooks.cmdPages({ session_id: "s1" }, "claude-code", {
            emit: (line) =>
              Effect.gen(function* () {
                lines.push(line);
                laneTaken = yield* leases.leaseSpeaksHere(
                  home.sessionLeasePath("s1", "fork-lane"),
                );
              }),
          });
          assert.isFalse(laneTaken);
          assert.deepStrictEqual(
            lines.map((l) => JSON.parse(l)),
            [{ pages: [], do: [], waiting: false }],
          );
        }),
      ),
  );

  it.live(
    "pages follower tracks waiting on comment arrival and exits when session ends",
    () =>
      withSession("leaf-hc-follow-", ({ at }) =>
        Effect.gen(function* () {
          const hooks = yield* Hooks;
          const sessions = yield* Sessions;
          const page = yield* initPage(at("page"));
          yield* serveFixture(page, 1, "session", "srv-follow");
          yield* publishListing(page, "srv-follow", {
            title: "Hooks",
            questions: [],
          });
          const frames: Array<Record<string, unknown>> = [];
          const ctx = yield* Effect.context<
            FileSystem.FileSystem | Path.Path | FileLock | RevisionCache
          >();
          let step = 0;
          yield* hooks.cmdPages({ session_id: "s1" }, "claude-code", {
            emit: (line) =>
              Effect.gen(function* () {
                const frame = JSON.parse(line) as Record<string, unknown>;
                frames.push(frame);
                if (step === 0) {
                  step = 1;
                  yield* say(page, "hi");
                } else if (step === 1 && frame["waiting"] === true) {
                  step = 2;
                  yield* sessions.endSession("s1");
                }
              }).pipe(Effect.provideContext(ctx), Effect.orDie),
          });
          const first = frames[0]!;
          const commented = frames.find((f) => f["waiting"] === true)!;
          const last = frames[frames.length - 1]!;
          assert.strictEqual(
            (first["pages"] as ReadonlyArray<Record<string, unknown>>).length,
            1,
          );
          assert.strictEqual(
            (first["pages"] as ReadonlyArray<Record<string, unknown>>)[0]!["page_key"],
            pageKeyOfCanonical(page),
          );
          assert.strictEqual(first["waiting"], false);
          assert.isDefined(commented);
          assert.deepStrictEqual(last, { pages: [], do: [], waiting: false });
        }),
      ),
  );

  it.live.each([false, true])(
    "page listing leaves out a developer preview's asks while view Questions keeps them (preview=%s)",
    (preview) =>
      withTempEnv("leaf-hc-preview-", ({ at, stateHome }) =>
        Effect.gen(function* () {
          const fullLayer = ServingRuntime.layer.pipe(
            Layer.provideMerge(LoadedCopyLayer),
            Layer.provideMerge(layerFor(stateHome)),
          );
          yield* Effect.gen(function* () {
            const page = yield* initPage(at("page"), {
              stamp: true,
            });
            yield* txnAppend(page, {
              kind: "comment",
              author: "agent",
              agent: "Claude",
              session: "s1",
              revision: 1,
              title: "Runner image",
              text: "Should the runner image pin its Node version?",
              question: true,
            });
            if (preview) yield* markPreview(page);
            yield* serveFixture(page, 1, "session", "srv-prev");
            const source = yield* makeLivePageSource(page);
            const { listing } = yield* source.pageListing;
            yield* publishListing(page, "srv-prev", { ...listing });
            const live = yield* (yield* Presence).livePages(new Set([page]));
            assert.strictEqual(live.length, 1);
            assert.deepStrictEqual(
              live[0]![1].question_names,
              preview ? [] : ["Runner image"],
            );
            assert.strictEqual(live[0]![1].questions, preview ? 0 : 1);
            const state = yield* source.stateFor(undefined);
            assert.strictEqual(
              state.browser!.views["1"]!.work_lists.questions.length,
              1,
            );
          }).pipe(Effect.scoped, Effect.provide(fullLayer));
        }),
      ),
  );

  it.live.each([
    {
      label: "counted",
      name: "Fix the build",
      questions: 2,
      unlisted: false,
      first: "🍃2 Fix the build",
      last: undefined,
    },
    {
      label: "cleared",
      name: "🍃1 Fix the build",
      questions: 0,
      unlisted: false,
      first: "Fix the build",
      last: "Fix the build",
    },
    {
      label: "unlisted",
      name: "🍃2 Fix the build",
      questions: 2,
      unlisted: true,
      first: undefined,
      last: "Fix the build",
    },
  ] as const)(
    "pages follower emits retitling only when count changes and skips while server is unlisted ($label)",
    ({ name, questions, unlisted, first, last }) =>
      withTempEnv("leaf-hc-title-", ({ at, stateHome }) =>
        Effect.gen(function* () {
          const claudeCfg = at("claude-cfg");
          const nowMs = yield* Clock.currentTimeMillis;
          yield* writeClaudeRegistry(claudeCfg, {
            sessionId: "s1",
            status: "idle",
            statusUpdatedAt: nowMs,
            name,
          });
          yield* Effect.gen(function* () {
            const hooks = yield* Hooks;
            const sessions = yield* Sessions;
            const page = yield* initPage(at("page"));
            yield* serveFixture(page, 1, "session", "srv-title");
            if (!unlisted) {
              yield* publishListing(page, "srv-title", {
                title: "Release",
                questions: Array.from({ length: questions }, (_, i) => ({
                  id: `widget:q${i}`,
                  kind: "widget",
                  title: null,
                  target: null,
                  thread: null,
                })),
              });
            }
            const frames: Array<Record<string, unknown>> = [];
            let ended = false;
            yield* hooks.cmdPages({ session_id: "s1" }, "claude-code", {
              emit: (line) =>
                Effect.gen(function* () {
                  frames.push(JSON.parse(line) as Record<string, unknown>);
                  if (!ended) {
                    ended = true;
                    yield* sessions.endSession("s1");
                  }
                }).pipe(Effect.orDie),
            });
            assert.strictEqual(frames.length, 2);
            const [listed, released] = frames;
            assert.strictEqual(listed!["title"], first);
            if (unlisted) {
              assert.deepStrictEqual(listed!["pages"], []);
            } else {
              const pages = listed!["pages"] as ReadonlyArray<Record<string, unknown>>;
              assert.strictEqual(pages.length, 1);
              assert.strictEqual(pages[0]!["questions"], questions);
              assert.deepStrictEqual(pages[0]!["question_names"], []);
              assert.strictEqual(pages[0]!["preview"], false);
            }
            assert.deepStrictEqual(released, {
              pages: [],
              do: [],
              waiting: false,
              ...(last !== undefined ? { title: last } : {}),
            });
          }).pipe(inSession(stateHome, { extra: { CLAUDE_CONFIG_DIR: claudeCfg } }));
        }),
      ),
  );

  it.live(
    "pages follower lists completions even with pages=[] under Claude Code and Pi (and Pi skips line forks)",
    () =>
      withTempEnv("leaf-hc-comp-", ({ at, stateHome }) =>
        Effect.gen(function* () {
          for (const c of [
            {
              mode: "claude" as const,
              harness: "claude-code" as const,
              sid: "s1",
              reply: { text: "Named" },
              extra: {},
            },
            {
              mode: "pi" as const,
              harness: "pi" as const,
              sid: "pi-s1",
              reply: { text: "Named", model: "openai-codex/gpt-6.1-sol" },
              extra: { CLAUDE_PID: String(process.pid) },
            },
          ]) {
            yield* Effect.gen(function* () {
              const hooks = yield* Hooks;
              const completions = yield* Completions;
              const page = yield* initPage(at(`${c.mode}-page`));
              if (c.mode === "pi") yield* say(page, "hello");
              const askFiber = yield* Effect.forkChild(
                completions.ask(c.sid, { prompt: "Name it" }, Duration.seconds(30)),
              );
              while ((yield* completions.pending(c.sid)).length === 0) {
                yield* Effect.yieldNow;
              }
              const [req] = yield* completions.pending(c.sid);
              const frames: Array<Record<string, unknown>> = [];
              yield* hooks.cmdPages({ session_id: c.sid }, c.harness, {
                maxPasses: 1,
                emit: (line) =>
                  Effect.sync(
                    () => void frames.push(JSON.parse(line) as Record<string, unknown>),
                  ),
              });
              if (c.mode === "claude") {
                yield* (yield* Sessions).endSession(c.sid);
              } else {
                assert.strictEqual(frames.length, 1);
                assert.isUndefined(frames[0]!["waiting"]);
              }
              assert.deepStrictEqual(frames[0]!["pages"], []);
              const [instruction] = frames[0]!["do"] as ReadonlyArray<
                Record<string, unknown>
              >;
              assert.strictEqual(instruction!["do"], "complete");
              assert.deepStrictEqual(instruction!["request"], { prompt: "Name it" });
              assert.deepStrictEqual(instruction!["basis"], {
                kind: "completion",
                completion: req!.id,
              });
              yield* completions.replied(c.sid, { ...instruction, ...c.reply });
              assert.deepStrictEqual(yield* Fiber.join(askFiber), c.reply);
            }).pipe(
              inSession(stateHome, {
                mode: c.mode,
                session: c.sid,
                extra: c.extra,
              }),
            );
          }
        }),
      ),
  );

  it.live("follower's session watch wakes immediately when a completion is asked", () =>
    withSession("leaf-hc-comp-wake-", ({ fs }) =>
      Effect.gen(function* () {
        const completions = yield* Completions;
        const home = yield* StateHome;
        yield* fs.makeDirectory(home.sessionsDir, { recursive: true });
        const feed = yield* openWatchFeed({ files: [home.sessionFiles("s1")] });
        const waitFiber = yield* Effect.forkChild(
          feed.awaitChange(Duration.seconds(30)),
        );
        const askFiber = yield* Effect.forkChild(
          completions.ask("s1", { prompt: "Name it" }, Duration.seconds(30)),
        );
        const woke = yield* Fiber.join(waitFiber);
        assert.isTrue(woke, "writing a completion must wake the session watch");
        const [instruction] = yield* completions.listed("s1");
        yield* completions.replied("s1", { ...instruction, text: "{}" });
        assert.deepStrictEqual(yield* Fiber.join(askFiber), { text: "{}" });
      }),
    ),
  );

  it.live("Interrupt on the page ends the turn that a comment waits for", () =>
    withTempEnv("leaf-hc-interrupt-", ({ at, stateHome }) =>
      Effect.gen(function* () {
        const hooks = yield* Hooks;
        const sessions = yield* Sessions;
        const completions = yield* Completions;
        const page = yield* initPage(at("page"));
        const status = Effect.fnUntraced(function* (is: string) {
          yield* writeClaudeRegistry(at("claude-cfg"), {
            sessionId: "s1",
            status: is,
            statusUpdatedAt: yield* Clock.currentTimeMillis,
          });
        });
        yield* status("busy");
        const edit = yield* say(page, "Cut the lede");
        yield* cc("UserPromptSubmit", "s1", { prompt_id: "p1" });
        const onEdit = Effect.gen(function* () {
          yield* (yield* Thread).postReply(
            page,
            { parent: edit.id, responds: edit.id },
            { text: "Cutting the lede.", progress: true },
          );
        });
        yield* onEdit;
        const stands = Effect.fnUntraced(function* () {
          const { activity } = yield* workOf(page);
          const { state, reason } = activity.workflows.find(
            (each) => each.input === edit.id,
          )!;
          return [state, reason];
        });
        const comment = yield* say(page, "Which bug is riskiest?");
        const { interrupt } = yield* WakeNotifier.pipe(
          Effect.provide(Layer.fresh(WakeNotifier.liveLayer)),
        );
        // No follower runs that could end the turn.
        assert.isFalse(yield* interrupt(page, comment.id, "p1"));

        const leasePath = (yield* StateHome).sessionLeasePath("s1", "fork-lane");
        yield* (yield* Leases).takeLease(leasePath);
        assert.isFalse(yield* interrupt(page, "another", "p1"));
        assert.isFalse(yield* interrupt(page, comment.id, "p0"));
        const press = yield* Effect.forkChild(interrupt(page, comment.id, "p1"));
        while ((yield* completions.pending("s1")).length === 0) {
          yield* Effect.sleep("10 millis");
        }
        const [instruction] = yield* completions.listed("s1");
        assert.strictEqual(instruction!.do, "abort");
        assert.deepInclude(instruction, { request: { turn: "p1", prompt: "p1" } });
        yield* hooks.cmdFork({
          ...instruction,
          session_id: "s1",
          turn: "p1",
          ended_at: (yield* Clock.currentTimeMillis) / 1000,
        });
        assert.isTrue(yield* Fiber.join(press));
        const { turn } = (yield* sessions.readLifecycle("s1"))!;
        assert.isTrue(turn.kind === "closed" && turn.cut);
        // Claude Code's own hook comes after, and the next turn starts at once for the
        // comment: the edit stays stopped until the agent goes on with it.
        yield* cc("Interrupt", "s1", { prompt_id: "p1" });
        yield* status("idle");
        while ((yield* workOf(page)).presence.live_turn?.state !== "idle") {
          yield* Effect.sleep("10 millis");
        }
        const opening = yield* ccCtx("UserPromptSubmit", "s1", { prompt_id: "p2" });
        assert.include(opening, comment.id);
        assert.notInclude(opening, edit.id);
        assert.deepStrictEqual(yield* stands(), ["stalled", "stopped"]);
        yield* onEdit;
        assert.deepStrictEqual(yield* stands(), ["running", null]);
      }).pipe(inSession(stateHome, { extra: { CLAUDE_CONFIG_DIR: at("claude-cfg") } })),
    ),
  );
});

describe("hooks contracts: turn lifecycle, multi-page scope, Stop vs Prompt", () => {
  it.live(
    "Stop records turn_closed behind claim without disturbing agent's running start or other sessions",
    () =>
      withSession("leaf-hc-stop-", ({ at }) =>
        Effect.gen(function* () {
          const presence = yield* Presence;
          const sessions = yield* Sessions;
          const leases = yield* Leases;
          const home = yield* StateHome;
          const page = yield* initPage(at("page"));
          yield* workingStart(page, "reading the reconnect traces");
          assert.isFalse(isTurnClosed(yield* sessions.readLifecycle("s1")));
          assert.isNull(
            (yield* presence.presence(page, yield* readEvents(page))).turn_closed,
          );

          // Live wait lease: Stop prints nothing and stamps turn_closed anyway.
          const waitLease = yield* leases.takeLease(
            home.sessionLeasePath("s1", "wait"),
          );
          assert.isTrue(Option.isSome(waitLease));
          assert.strictEqual(yield* cc("Stop"), "");
          const closed = (yield* presence.presence(page, yield* readEvents(page)))
            .turn_closed;
          assert.isNotNull(closed);
          const work = yield* workOf(page);
          assert.deepStrictEqual(
            [
              work.activity.presence,
              work.activity.state,
              work.activity.reason,
              work.activity.detail,
            ],
            ["here", "running", null, "reading the reconnect traces"],
          );

          // Re-entered Stop stamps turn_closed too.
          assert.strictEqual(yield* cc("Stop", "s1", { stop_hook_active: true }), "");
          const reentered = (yield* presence.presence(page, yield* readEvents(page)))
            .turn_closed!;
          assert.isTrue(reentered >= closed!);

          // Another session's Stop leaves s1's turn_closed untouched.
          yield* cc("Stop", "s2");
          assert.strictEqual(
            (yield* presence.presence(page, yield* readEvents(page))).turn_closed,
            reentered,
          );
        }),
      ),
  );

  it.live(
    "Pi delivery/wait observes the session turn across every owned page while isolating other sessions",
    () =>
      withSession(
        "leaf-hc-multi-pi-",
        ({ at, dir }) =>
          Effect.gen(function* () {
            const sessions = yield* Sessions;
            const claimed = yield* initPage(at("claimed"));
            const sibling = yield* initPage(at("sibling"));
            yield* workingStart(claimed, "answering the first comment");
            yield* workingStart(sibling, "reading the sibling");
            yield* serveFixture(claimed, 1);
            yield* serveFixture(sibling, 2);
            yield* pi("Stop", "s1", { stop_hook_active: true });
            assert.isNotNull(yield* turnClosed(claimed));
            assert.isNotNull(yield* turnClosed(sibling));
            yield* say(claimed, "one", { id: "c1" });
            yield* sessions.promptTurn("s1");
            const res = yield* cmdWait(undefined);
            assert.strictEqual(res.exitCode, 0);
            assert.isDefined(res.delivery);
            yield* (yield* Delivery).cmdDeliveryAck(String(res.delivery!["id"]));
            assert.isNull(yield* turnClosed(claimed));
            assert.isNull(yield* turnClosed(sibling));

            // Page held by s2 keeps its own closed turn untouched when s1's Stop delivers c2.
            const others = yield* initPage(at("others"), {
              claim: false,
            });
            yield* serveFixture(others, 3);
            yield* claimAs(others, { name: "pi", session: "s2", agent: "Pi" }, dir);
            yield* sessions.closeTurn("s2");
            const s2Closed = yield* turnClosed(others);
            assert.isNotNull(s2Closed);
            yield* say(claimed, "two", { id: "c2" });
            const stopOut = yield* pi("Stop");
            assert.deepStrictEqual(inlinedIds(stopOut), ["c2"]);
            assert.strictEqual(yield* turnClosed(others), s2Closed);
          }),
        { mode: "pi" },
      ),
  );

  it.live(
    "UserPromptSubmit opens the turn on every page the session holds without moving handoff or other sessions",
    () =>
      withSession("leaf-hc-prompt-open-", ({ at }) =>
        Effect.gen(function* () {
          const presence = yield* Presence;
          const claimed = yield* initPage(at("claimed"));
          const sibling = yield* initPage(at("sibling"));
          yield* workingStart(claimed, "first");
          yield* workingStart(sibling, "second");
          yield* serveFixture(claimed, 1);
          yield* serveFixture(sibling, 2);
          yield* cc("Stop", "s1", { stop_hook_active: true });
          assert.isNotNull(yield* turnClosed(claimed));
          assert.isNotNull(yield* turnClosed(sibling));
          const handoverBefore = (yield* presence.presence(
            claimed,
            yield* readEvents(claimed),
          )).handoff;
          yield* cc("UserPromptSubmit");
          assert.isNull(yield* turnClosed(claimed));
          assert.isNull(yield* turnClosed(sibling));
          assert.deepStrictEqual(
            (yield* presence.presence(claimed, yield* readEvents(claimed))).handoff,
            handoverBefore,
          );

          // Another session's prompt does not reopen s1's closed turn.
          yield* cc("Stop", "s1", { stop_hook_active: true });
          const closed = yield* turnClosed(claimed);
          assert.isNotNull(closed);
          yield* cc("UserPromptSubmit", "s2");
          assert.strictEqual(yield* turnClosed(claimed), closed);
        }),
      ),
  );

  it.live("named wait under Pi does not invent turn entry or record a pickup", () =>
    withSession(
      "leaf-hc-named-wait-",
      ({ at }) =>
        Effect.gen(function* () {
          const presence = yield* Presence;
          const sessions = yield* Sessions;
          const page = yield* initPage(at("page"));
          yield* workingStart(page, "answering");
          yield* pi("Stop", "s1", { stop_hook_active: true });
          assert.isNotNull(yield* turnClosed(page));
          yield* serveFixture(page, 1);
          yield* say(page, "one", { id: "c1" });
          const handoverBefore = (yield* presence.presence(
            page,
            yield* readEvents(page),
          )).handoff;
          const waitRes = yield* cmdWait(page);
          assert.strictEqual(waitRes.exitCode, 0);
          assert.isNotNull(yield* turnClosed(page));
          assert.deepStrictEqual(
            (yield* presence.presence(page, yield* readEvents(page))).handoff,
            handoverBefore,
          );
          assert.strictEqual(yield* ackThrough(page), 0);
          assert.isFalse(yield* hasPickup(page));

          // Prompting + Stop carries c1 into the running turn and clears turn_closed.
          yield* sessions.promptTurn("s1");
          const stopOut = yield* pi("Stop", "s1", { stop_hook_active: true });
          assert.deepStrictEqual(inlinedIds(stopOut), ["c1"]);
          assert.isNull(yield* turnClosed(page));

          // Opening another session's turn leaves s1's closed turn unchanged.
          yield* pi("Stop", "s1", { stop_hook_active: true });
          const closed = yield* turnClosed(page);
          assert.isNotNull(closed);
          yield* say(page, "two", { id: "c2" });
          yield* sessions.openTurn("s2");
          assert.strictEqual(yield* turnClosed(page), closed);
        }),
      { mode: "pi" },
    ),
  );

  it.live(
    "interactive Claude Code Stop leaves arriving input to a new turn, while Pi Stop keeps the turn open and repeated Stop continues only for user input",
    () =>
      withTempEnv("leaf-hc-stop-mode-", ({ at, stateHome }) =>
        Effect.gen(function* () {
          yield* Effect.gen(function* () {
            const sessions = yield* Sessions;
            const page = yield* initPage(at("cc"));
            const initialTurn = (yield* sessions.readLifecycle("s1"))!.turn;
            const initialId = initialTurn.kind !== "unstarted" ? initialTurn.id : null;
            const comment = yield* say(page, "and this?");
            assert.strictEqual(yield* cc("Stop"), "");
            assert.isTrue(isTurnClosed(yield* sessions.readLifecycle("s1")));
            assert.isBelow(yield* ackThrough(page), comment.seq);
            const promptOut = yield* cc("UserPromptSubmit");
            assert.deepStrictEqual(inlinedIds(promptOut), [comment.id]);
            const after = (yield* sessions.readLifecycle("s1"))!;
            const afterId = after.turn.kind !== "unstarted" ? after.turn.id : null;
            assert.notStrictEqual(afterId, initialId);
            const pickups = selectPickups(yield* readEvents(page), { phase: "opened" });
            assert.strictEqual(pickups[pickups.length - 1]!["turn"], afterId);
          }).pipe(inSession(stateHome, { interactive: true }));

          yield* Effect.gen(function* () {
            const sessions = yield* Sessions;
            const leases = yield* Leases;
            const home = yield* StateHome;
            const page = yield* initPage(at("pi"));
            const beforeTurn = (yield* sessions.readLifecycle("s-pi"))!.turn;
            const beforeId = beforeTurn.kind !== "unstarted" ? beforeTurn.id : null;
            yield* leases.takeLease(home.sessionLeasePath("s-pi", "wait"));
            const comment = yield* say(page, "and this?");
            const stopOut = yield* pi("Stop", "s-pi");
            assert.deepStrictEqual(inlinedIds(stopOut), [comment.id]);
            const after = (yield* sessions.readLifecycle("s-pi"))!;
            assert.strictEqual(after.turn.kind, "open");
            assert.strictEqual(
              after.turn.kind === "open" ? after.turn.id : null,
              beforeId,
            );
            const pickups = selectPickups(yield* readEvents(page), { phase: "opened" });
            assert.strictEqual(pickups[pickups.length - 1]!["turn"], beforeId);

            const repeatedStop = () => pi("Stop", "s-pi", { stop_hook_active: true });
            assert.strictEqual(yield* repeatedStop(), "");
            assert.isTrue(isTurnClosed(yield* sessions.readLifecycle("s-pi")));

            const errEv = yield* txnAppend(page, {
              kind: "error",
              author: "page",
              text: "a widget threw",
            });
            const ackBefore = yield* ackThrough(page);
            assert.strictEqual(yield* repeatedStop(), "");
            assert.strictEqual(yield* ackThrough(page), ackBefore);
            assert.deepStrictEqual(
              unacknowledged(yield* readEvents(page), ackBefore).map((e) => e.id),
              [errEv.id],
            );
            const userAsk = yield* say(page, "is it broken?");
            yield* sessions.promptTurn("s-pi");
            const continuedOut = yield* repeatedStop();
            const [bothBatch] = batchesOf(inlinedOf(hookContext(continuedOut)));
            assert.deepStrictEqual(
              bothBatch!.events.map((e) => e["id"]),
              [errEv.id, userAsk.id],
            );
            assert.isTrue(yield* handed(page, errEv.id));
            assert.isTrue(yield* handed(page, userAsk.id));
            assert.strictEqual(yield* ackThrough(page), userAsk.seq);
            assert.strictEqual(yield* repeatedStop(), "");
          }).pipe(inSession(stateHome, { mode: "pi", session: "s-pi" }));
        }),
      ),
  );
});

describe("hooks contracts: inline/pointer delivery, transfer races, transcript ack", () => {
  it.live(
    "page transferred between capture and ack keeps its input pending and records omittedPages",
    () =>
      withTempEnv("leaf-hc-xfer-", ({ at, dir, stateHome }) =>
        Effect.gen(function* () {
          let transferTarget: string | undefined;
          let claimsRef: ClaimsService | undefined;
          let shouldTransfer = false;
          yield* Effect.gen(function* () {
            const claims = yield* Claims;
            claimsRef = claims;
            const moved = yield* initPage(at("a-moved"));
            const claimed = yield* initPage(at("claimed"));
            transferTarget = moved;
            const movedComment = yield* say(moved, "on a-moved");
            const claimedComment = yield* say(claimed, "on claimed");
            shouldTransfer = true;
            const out = yield* cc("UserPromptSubmit");
            shouldTransfer = false;
            const [batch] = batchesOf(inlinedOf(hookContext(out)));
            assert.strictEqual(batch!.page, claimed);
            assert.deepStrictEqual(
              batch!.events.map((e) => e["id"]),
              [claimedComment.id],
            );
            const [offer] = yield* readObservations(claimed, {
              types: ["hook_delivery"],
            });
            const [copy] = yield* readObservations(moved, {
              types: ["hook_delivery"],
            });
            assert.strictEqual(copy!["observation"], offer!["observation"]);
            assert.strictEqual(offer!["route"], "inline");
            assert.deepStrictEqual(offer!["omittedPages"], [moved]);
            assert.isBelow(
              Number(offer!["contextBytes"]),
              Number(offer!["candidateBytes"]),
            );
            assert.strictEqual((yield* claims.read(moved))?.claim.id, "s2");
            assert.strictEqual(yield* ackThrough(moved), 0);
            assert.isFalse(yield* hasPickup(moved));
            assert.isTrue(yield* handed(claimed, claimedComment.id));

            // PostToolBatch confirms claimed via transcript.
            assert.strictEqual(yield* cc("PostToolBatch"), "");
            assert.isAtLeast(yield* ackThrough(claimed), claimedComment.seq);

            // Reclaiming moved hands its still-pending comment over at the next prompt.
            yield* claimAs(
              moved,
              { name: "claude-code", session: "s1", agent: "Claude" },
              dir,
            );
            const again = yield* cc("UserPromptSubmit");
            const [movedBatch] = batchesOf(inlinedOf(hookContext(again)));
            assert.strictEqual(movedBatch!.page, moved);
            assert.deepStrictEqual(
              movedBatch!.events.map((e) => e["id"]),
              [movedComment.id],
            );
            assert.isTrue(yield* handed(moved, movedComment.id));
          }).pipe(
            inSession(stateHome, {
              wrapDelivery: (real) => ({
                ...real,
                recordDelivery: (batches) =>
                  real.recordDelivery(batches).pipe(
                    Effect.tap(() =>
                      shouldTransfer && transferTarget && claimsRef
                        ? claimsRef
                            .prepare(
                              { name: "claude-code", session: "s2", agent: "Claude" },
                              transferTarget,
                              dir,
                            )
                            .pipe(
                              Effect.flatMap((c) =>
                                claimsRef!.publish(transferTarget!, c),
                              ),
                              Effect.ignore,
                            )
                        : Effect.void,
                    ),
                  ),
              }),
            }),
          );
        }),
      ),
  );

  it.live(
    "oversized input goes as a pointer that delivery read confirms and logs leaf_command; Pi takes any size inline",
    () =>
      withTempEnv("leaf-hc-ptr-", ({ at, stateHome }) =>
        Effect.gen(function* () {
          const limit = CLAUDE_CODE_SPEC.hookContextBytes!;

          const env = sessionEnv(stateHome);
          const { page, comment, deliveryId } = yield* Effect.gen(function* () {
            const page = yield* initPage(at("cc-big"));
            const comment = yield* say(page, "x".repeat(limit));
            const out = yield* cc("UserPromptSubmit");
            const ctx = hookContext(out);
            assert.isTrue(fitsHookContext("claude-code", ctx));
            const deliveryId = pointedDeliveryId(ctx);
            assert.isDefined(deliveryId);
            const opening = ctx.split("\n")[0]!;
            assert.include(opening, "1 update");
            assert.include(opening, page);
            assert.include(opening, `leaf delivery read ${deliveryId}`);
            assert.strictEqual(yield* ackThrough(page), 0);
            assert.isFalse(yield* hasPickup(page));
            return { page, comment, deliveryId: deliveryId! };
          }).pipe(inSession(stateHome));
          const readCli = yield* runMainCli(["delivery", "read", deliveryId], { env });
          assert.strictEqual(readCli.exitCode, 0, readCli.stderr || readCli.stdout);
          const confirmed = JSON.parse(readCli.stdout) as Record<string, unknown>;
          assert.strictEqual(confirmed["ack"], "confirmed");
          assert.isNull(confirmed["acknowledge"]);
          assert.isUndefined(confirmed["findings"]);
          yield* Effect.gen(function* () {
            const cmds = yield* readObservations(page, { types: ["leaf_command"] });
            const lastCmd = cmds[cmds.length - 1]!;
            assert.strictEqual(lastCmd["command"], "delivery read");
            assert.strictEqual(
              lastCmd["stdoutBytes"],
              new TextEncoder().encode(readCli.stdout).byteLength,
            );
            assert.isAbove(Number(lastCmd["stdoutBytes"]), 0);
            const [batch] = batchesOf(confirmed);
            assert.deepStrictEqual(
              batch!.events.map((e) => e["id"]),
              [comment.id],
            );
            assert.strictEqual(yield* ackThrough(page), comment.seq);
          }).pipe(inSession(stateHome));

          yield* Effect.gen(function* () {
            const piPage = yield* initPage(at("pi-big"));
            const text = "x".repeat(limit);
            const comment = yield* say(piPage, text);
            const stopOut = yield* pi("Stop", "s-pi");
            const [batch] = batchesOf(inlinedOf(hookContext(stopOut)));
            assert.deepStrictEqual(
              batch!.events.map((e) => [e["id"], e["text"]]),
              [[comment.id, text]],
            );
            assert.strictEqual(yield* ackThrough(piPage), comment.seq);
          }).pipe(inSession(stateHome, { mode: "pi", session: "s-pi" }));
        }),
      ),
  );

  it.effect(
    "pointer is handed once per turn until confirmed, and reopening a turn lets tool boundary point again",
    () =>
      withTempEnv("leaf-hc-ptr-once-", ({ at, stateHome }) =>
        Effect.gen(function* () {
          const limit = CLAUDE_CODE_SPEC.hookContextBytes!;
          yield* Effect.gen(function* () {
            const delivery = yield* Delivery;
            const sessions = yield* Sessions;
            const page = yield* initPage(at("page"));
            const large = yield* say(page, "x".repeat(limit));
            const id1 = pointedDeliveryId(yield* ccCtx("UserPromptSubmit"));
            assert.isDefined(id1);

            const later = yield* say(page, "And this");
            assert.strictEqual(yield* cc("PostToolBatch"), "");
            assert.isBelow(yield* ackThrough(page), large.seq);

            yield* delivery.cmdDeliveryAck(id1!);
            assert.strictEqual(yield* ackThrough(page), large.seq);
            assert.deepStrictEqual(inlinedIds(yield* cc("PostToolBatch")), [later.id]);

            const unread = yield* say(page, "y".repeat(limit));
            const pointed = pointedDeliveryId(yield* ccCtx("PostToolBatch"));
            assert.isDefined(pointed);
            yield* sessions.closeTurn("s1");
            const again = pointedDeliveryId(yield* ccCtx("UserPromptSubmit"));
            assert.isDefined(again);
            assert.notStrictEqual(again, pointed);
            const readAgain = yield* delivery.readDelivery(again!);
            assert.deepStrictEqual(
              readAgain.batches[0]!.events.map((e) => e["id"]),
              [unread.id],
            );

            const beforeTurn = (yield* sessions.readLifecycle("s1"))!;
            const beforeId =
              beforeTurn.turn.kind !== "unstarted" ? beforeTurn.turn.id : null;
            yield* TestClock.adjust("1 millis");
            yield* sessions.promptTurn("s1");
            const afterTurn = (yield* sessions.readLifecycle("s1"))!;
            assert.strictEqual(
              afterTurn.turn.kind !== "unstarted" ? afterTurn.turn.id : null,
              beforeId,
            );
            assert.isDefined(pointedDeliveryId(yield* ccCtx("PostToolBatch")));
          }).pipe(inSession(stateHome));
        }),
      ),
  );

  it.live(
    "Claude Code turn confirms handovers via transcript across prompt -> PostToolBatch -> Stop",
    () =>
      withSession("leaf-hc-cc-ack-", ({ at }) =>
        Effect.gen(function* () {
          const presence = yield* Presence;
          const delivery = yield* Delivery;
          const sessions = yield* Sessions;
          const leases = yield* Leases;
          const home = yield* StateHome;
          const page = yield* initPage(at("page"));
          yield* workingStart(page, "revising");
          const comment = yield* say(page, "hi");
          const beforePresence = yield* presence.presence(
            page,
            yield* readEvents(page),
          );
          assert.strictEqual(beforePresence.user_unacknowledged, 1);
          const beforeWork = (yield* presence.readWork(page, yield* readEvents(page)))
            .work;
          const wfBefore = beforeWork.workflows.find((w) => w.input === comment.id)!;
          assert.deepStrictEqual(
            [wfBefore.state, wfBefore.delivered],
            ["stalled", false],
          );

          // Live wait lease changes nothing for prompt handoff.
          const waitScope = yield* Scope.make();
          yield* leases
            .takeLease(home.sessionLeasePath("s1", "wait"))
            .pipe(Scope.provide(waitScope));
          const promptOut = yield* cc("UserPromptSubmit");
          yield* Scope.close(waitScope, Exit.void);
          const payload = inlinedOf(hookContext(promptOut));
          assert.isNull(payload["acknowledge"]);
          assert.deepStrictEqual(
            batchesOf(payload)[0]!.events.map((e) => e["id"]),
            [comment.id],
          );
          const afterWork = (yield* presence.readWork(page, yield* readEvents(page)))
            .work;
          const wfAfter = afterWork.workflows.find((w) => w.input === comment.id)!;
          assert.deepStrictEqual([wfAfter.state, wfAfter.delivered], ["waiting", true]);
          assert.strictEqual(
            (yield* presence.presence(page, yield* readEvents(page)))
              .user_unacknowledged,
            1,
          );
          assert.deepStrictEqual(
            yield* withPageTransaction(page, {}, (txn) => delivery.deliverable(txn)),
            [],
          );
          const lc = (yield* sessions.readLifecycle("s1"))!;
          const turnId = lc.turn.kind !== "unstarted" ? lc.turn.id : null;
          const pickups1 = selectPickups(yield* readEvents(page), {
            phase: "opened",
          });
          const lastPickup = pickups1[pickups1.length - 1]!;
          assert.deepStrictEqual(
            [
              lastPickup["phase"],
              lastPickup["events"],
              lastPickup["session"],
              lastPickup["turn"],
            ],
            ["opened", [comment.id], "s1", turnId],
          );

          // Later comment arrives during turn -> PostToolBatch delivers it and confirms comment.
          const later = yield* say(page, "one more");
          const boundaryOut = yield* cc("PostToolBatch");
          const boundaryParsed = JSON.parse(boundaryOut) as {
            hookSpecificOutput: { hookEventName: string; additionalContext: string };
          };
          assert.strictEqual(
            boundaryParsed.hookSpecificOutput.hookEventName,
            "PostToolBatch",
          );
          const laterPayload = inlinedOf(
            boundaryParsed.hookSpecificOutput.additionalContext,
          );
          assert.isNull(laterPayload["acknowledge"]);
          assert.deepStrictEqual(
            batchesOf(laterPayload)[0]!.events.map((e) => e["id"]),
            [later.id],
          );
          assert.strictEqual(yield* ackThrough(page), comment.seq);

          // Stop confirms the second comment via transcript.
          yield* cc("Stop");
          assert.strictEqual(
            (yield* presence.presence(page, yield* readEvents(page)))
              .user_unacknowledged,
            0,
          );
        }),
      ),
  );

  it.live(
    "transcript confirms draft edits riding alongside comments (including undo), while a saved draft alone wakes nothing",
    () =>
      withTempEnv("leaf-hc-draft-", ({ at, stateHome }) =>
        Effect.gen(function* () {
          yield* Effect.gen(function* () {
            const page = yield* initPage(at("with-comment"));
            const boundary = () => cc("PostToolBatch").pipe(Effect.map(inlinedIds));
            const first = yield* saveLetter(page, "Pay by 13 January.");
            const asked = yield* say(page, "Thanks, please send it.");
            const second = yield* saveLetter(page, "Pay by 15 January.");
            // The comment goes with the draft it was about, and then the draft as it stands.
            assert.deepStrictEqual(yield* boundary(), [first.id, asked.id, second.id]);
            const again = yield* say(page, "Is it sent?");
            assert.deepStrictEqual(yield* boundary(), [again.id]);
            assert.strictEqual(yield* ackThrough(page), second.seq);
            const undo = yield* txnAppend(page, {
              kind: "undo",
              author: "user",
              undoes: second.id,
            });
            const last = yield* say(page, "I put the date back.");
            assert.deepStrictEqual(yield* boundary(), [first.id, undo.id, last.id]);
            // A saved draft is no work, so it shows no Queued or Delivered mark.
            assert.isFalse(
              (yield* workOf(page)).workflows.some(
                (w) => w.subject.kind === "widget" && w.subject.id === "letter",
              ),
            );
          }).pipe(inSession(stateHome));

          const nudged: Array<string> = [];
          yield* Effect.gen(function* () {
            const wake = yield* Wake;
            const page = yield* initPage(at("draft-only"));
            yield* serveFixture(page, 1);
            yield* saveLetter(page, "Pay by 13 January.");
            for (const event of ["PostToolBatch", "Stop"]) {
              assert.strictEqual(yield* cc(event, "s-alone"), "");
            }
            assert.isNull(yield* watchOnce("claude-code", "Stop", "s-alone"));
            yield* wake.wakePendingPage(page);
            assert.deepStrictEqual(nudged, []);
          }).pipe(
            inSession(stateHome, {
              session: "s-alone",
              interactive: true,
              nudge: (line) => {
                nudged.push(line);
                return true;
              },
            }),
          );
        }),
      ),
  );

  it.live(
    "Escape-dropped prompt redelivers all updates once idle, caps repeated wakes at 2, and server nudges unwatched interrupted turn",
    () =>
      withTempEnv("leaf-hc-escape-", ({ at, stateHome }) =>
        Effect.gen(function* () {
          let liveState: LiveTurn = {
            state: "busy",
            since: DateTime.formatIso(yield* DateTime.now),
          };
          yield* Effect.gen(function* () {
            const delivery = yield* Delivery;
            const sessions = yield* Sessions;
            const page = yield* initPage(at("esc-page"));
            const saved = yield* saveLetter(page, "Pay by 13 January.");
            const asked = yield* say(page, "which ships first?");
            const rev = latestRevision(yield* readEvents(page)) ?? 1;
            const agentAsk = yield* txnAppend(page, {
              kind: "comment",
              author: "agent",
              agent: "Claude",
              session: "s1",
              revision: rev,
              text: "Drop the banner?",
              question: true,
            });
            const resolve = yield* txnAppend(page, {
              kind: "resolve",
              author: "user",
              thread: agentAsk.id,
            });
            yield* serveFixture(page, 1);
            yield* sessions.recordHookSeen("s1");
            const updates = [saved.id, asked.id, resolve.id];
            const p1Out = yield* cc(
              "UserPromptSubmit",
              "s1",
              { prompt_id: "p1" },
              { dropped: true },
            );
            assert.deepStrictEqual(inlinedIds(p1Out), updates);

            assert.isNull(
              yield* watchOnce("claude-code", "UserPromptSubmit", "s1", {
                prompt_id: "p1",
              }),
            );

            liveState = {
              state: "idle",
              since: DateTime.formatIso(yield* DateTime.now),
            };
            const deliv = yield* withPageTransaction(page, {}, (txn) =>
              delivery.deliverable(txn),
            );
            assert.deepStrictEqual(
              deliv.map((e) => e.id),
              updates,
            );
            const woke = yield* watchOnce("claude-code", "UserPromptSubmit", "s1", {
              prompt_id: "p1",
            });
            assert.isNotNull(woke);
            assert.isTrue(woke!.startsWith(`${page} has new input`));
            assert.strictEqual(yield* ackThrough(page), 0);
            const p2Out = yield* cc("UserPromptSubmit", "s1", { prompt_id: "p2" });
            assert.deepStrictEqual(inlinedIds(p2Out), updates);
            yield* cc("PreToolUse", "s1", { prompt_id: "p2" });
            assert.strictEqual(yield* ackThrough(page), resolve.seq);
          }).pipe(
            inSession(stateHome, {
              interactive: true,
              liveTurn: () => liveState,
            }),
          );

          yield* Effect.gen(function* () {
            const page = yield* initPage(at("cap-page"));
            yield* serveFixture(page, 2);
            let seq = 0;
            const commentOpens = Effect.fnUntraced(function* (
              text: string,
              enters: boolean,
            ) {
              yield* say(page, text);
              let opened = 0;
              while (true) {
                const woke = yield* watchOnce("claude-code", "Stop", "s-cap");
                if (woke === null) return opened;
                if (woke.includes("has new input")) opened += 1;
                assert.isBelow(
                  opened,
                  5,
                  "watch must stop waking after MAX_INPUT_WAKES",
                );
                seq += 1;
                yield* cc(
                  "UserPromptSubmit",
                  "s-cap",
                  { prompt_id: `p${seq}` },
                  { dropped: !enters },
                );
                yield* cc("Stop", "s-cap", { prompt_id: `p${seq}` });
              }
            });
            yield* cc("UserPromptSubmit", "s-cap", { prompt_id: "p0" });
            yield* cc("Stop", "s-cap", { prompt_id: "p0" });
            assert.strictEqual(yield* commentOpens("first", false), 2);
            assert.strictEqual(yield* commentOpens("second", false), 2);
            for (const text of ["third", "fourth", "fifth"]) {
              assert.strictEqual(yield* commentOpens(text, true), 1);
            }
          }).pipe(inSession(stateHome, { session: "s-cap", interactive: true }));

          let srvLive: LiveTurn = {
            state: "busy",
            since: DateTime.formatIso(yield* DateTime.now),
          };
          const nudged: Array<string> = [];
          yield* Effect.gen(function* () {
            const wake = yield* Wake;
            const leases = yield* Leases;
            const home = yield* StateHome;
            const page = yield* initPage(at("srv-nudge"));
            yield* serveFixture(page, 3);
            yield* (yield* Sessions).recordHookSeen("s-srv");
            yield* say(page, "which ships first?");

            yield* wake.wakeInterrupted(page, { listening: false, live_turn: srvLive });
            assert.deepStrictEqual(nudged, []);

            srvLive = {
              state: "idle",
              since: DateTime.formatIso(yield* DateTime.now),
            };
            yield* Sessions.use((s) => s.closeTurn("s-srv", { cut: true }));
            // The page's own error isn't the user's next message.
            yield* txnAppend(page, { kind: "error", author: "page", text: "it threw" });
            const leaseScope = yield* Scope.make();
            yield* leases
              .takeLease(home.sessionLeasePath("s-srv", "wait"))
              .pipe(Scope.provide(leaseScope));
            yield* wake.wakeInterrupted(page, { listening: false, live_turn: srvLive });
            assert.deepStrictEqual(nudged, []);

            yield* Scope.close(leaseScope, Exit.void);
            // An Interrupt on the page is answered first.
            const completions = yield* Completions;
            const press = yield* Effect.forkChild(
              completions.ask("s-srv", {}, "10 seconds", "abort"),
            );
            while ((yield* completions.pending("s-srv")).length === 0) {
              yield* Effect.sleep("10 millis");
            }
            yield* wake.wakeInterrupted(page, { listening: false, live_turn: srvLive });
            assert.deepStrictEqual(nudged, []);
            yield* Fiber.interrupt(press);

            yield* wake.wakeInterrupted(page, { listening: false, live_turn: srvLive });
            assert.deepStrictEqual(nudged, [
              `leaf wake: ${page} has new input, which arrives with this message. ` +
                "The user stopped your last turn after their latest message in the terminal, " +
                "so that request is over, even where it stands below this in your context: do " +
                "no more of it unless what they wrote here asks for it. They are waiting on " +
                "the page for your answer. The user wrote “which ships first?”",
            ]);

            // Stopped again before it takes the comment, it waits for the user's next.
            for (const turn of ["again", "and again"]) {
              yield* Sessions.use((s) => s.promptTurn("s-srv", turn));
              yield* Sessions.use((s) => s.closeTurn("s-srv", { cut: true }));
              yield* wake.wakeInterrupted(page, {
                listening: false,
                live_turn: srvLive,
              });
            }
            assert.lengthOf(nudged, 1);
            yield* say(page, "and the docs?");
            yield* wake.wakeInterrupted(page, { listening: false, live_turn: srvLive });
            assert.lengthOf(nudged, 2);
            // What they write after a stop answers it, as what came before can't.
            assert.include(
              nudged[1],
              "The user acted on the page after you were stopped, and that counts as " +
                "their next message here",
            );
          }).pipe(
            inSession(stateHome, {
              session: "s-srv",
              interactive: true,
              liveTurn: () => srvLive,
              nudge: (line) => {
                nudged.push(line);
                return true;
              },
            }),
          );
        }),
      ),
  );

  it.live(
    "Claude Code transcript parsing extracts entered inline contexts, ignores truncated/missing/empty files, and never advances ack past unshown handovers",
    () =>
      withTempEnv("leaf-hc-tr-", ({ fs, at, stateHome }) =>
        Effect.gen(function* () {
          yield* Effect.gen(function* () {
            const harnesses = yield* Harnesses;
            const inline = [
              inlineContext({
                id: "0".repeat(16),
                batches: [{ page: "/tmp/p", events: [{ id: "e1" }, { id: "e2" }] }],
              }),
              "Leaf needs",
            ].join("\n");
            const records = [
              { type: "user", promptId: "p1", message: { content: "hi" } },
              {
                type: "attachment",
                attachment: {
                  type: "hook_additional_context",
                  content: [inline],
                  hookName: "PostToolBatch",
                },
              },
              {
                type: "attachment",
                attachment: {
                  type: "hook_additional_context",
                  content: ["Leaf needs attention: e3 is owed"],
                },
              },
            ];
            const beingWritten = JSON.stringify({
              ...records[1],
              uuid: "late",
            }).replace("e2", "e4");
            const transcript = at("session.jsonl");
            yield* fs.writeFileString(
              transcript,
              `${records.map((r) => JSON.stringify(r)).join("\n")}\n${beingWritten.slice(0, beingWritten.indexOf("e4") + 5)}`,
            );
            const empty = at("empty.jsonl");
            yield* fs.writeFileString(empty, "");
            const harness: HarnessInstance = {
              name: "claude-code",
              session: "s1",
              agent: "Claude",
            };
            const opening =
              "Leaf has new input for your turn. Read this complete delivery before answering.";
            assert.deepStrictEqual(
              yield* harnesses.enteredContext(
                harness,
                { transcript_path: transcript },
                opening,
              ),
              [inline],
            );
            assert.deepStrictEqual(
              yield* harnesses.enteredContext(
                harness,
                { transcript_path: at("missing.jsonl") },
                opening,
              ),
              [],
            );
            assert.deepStrictEqual(
              yield* harnesses.enteredContext(
                harness,
                { transcript_path: empty },
                opening,
              ),
              [],
            );
            const norm = yield* harnesses.normalizeHookPayload("claude-code", {
              hook_event_name: "Stop",
              prompt_id: "p1",
            });
            assert.strictEqual(norm["turn_id"], "p1");
          }).pipe(inSession(stateHome));

          yield* Effect.gen(function* () {
            const delivery = yield* Delivery;
            const page = yield* initPage(at("partial"));
            const asked = yield* say(page, "which ships first?");
            yield* cc("UserPromptSubmit", "s-part");
            yield* cc("PostToolBatch", "s-part");
            // A take-back owes no answer, so no reminder names one that Claude never saw.
            const dropped = yield* txnAppend(page, {
              kind: "undo",
              author: "user",
              undoes: asked.id,
            });
            yield* cc("PostToolBatch", "s-part", {}, { dropped: true });
            const later = yield* say(page, "one more");
            assert.include(yield* cc("PostToolBatch", "s-part"), later.id);
            yield* cc("PostToolBatch", "s-part");
            assert.isBelow(yield* ackThrough(page), dropped.seq);
            // Nor does reading a later delivery by its name pass it.
            yield* say(page, "x".repeat(CLAUDE_CODE_SPEC.hookContextBytes!));
            const pointed = pointedDeliveryId(yield* ccCtx("PostToolBatch", "s-part"));
            yield* delivery.cmdDeliveryRead(pointed!);
            yield* cc("Stop", "s-part");
            const deliv = yield* withPageTransaction(page, {}, (txn) =>
              delivery.deliverable(txn),
            );
            assert.include(
              deliv.map((e) => e.id),
              dropped.id,
            );
          }).pipe(inSession(stateHome, { session: "s-part", interactive: true }));
        }),
      ),
  );

  it.live(
    "Claude Code steps open unnamed or closed-prompt turns, empty boundaries skip folding, and kept boundary handovers are never redelivered",
    () =>
      withTempEnv("leaf-hc-steps-", ({ at, stateHome }) =>
        Effect.gen(function* () {
          const folded: Array<string> = [];
          yield* Effect.gen(function* () {
            const sessions = yield* Sessions;
            const page = yield* initPage(at("step-page"));
            const hook = (event: string, promptId: string) =>
              cc(event, "s1", { prompt_id: promptId });
            assert.isFalse((yield* sessions.readLifecycle("s1"))!.providerNamedTurns);
            yield* hook("PostToolBatch", "p9");
            const lc9 = (yield* sessions.readLifecycle("s1"))!;
            assert.strictEqual(lc9.turn.kind === "open" ? lc9.turn.id : null, "p9");
            yield* hook("Stop", "p9");
            assert.isTrue(isTurnClosed(yield* sessions.readLifecycle("s1")));

            yield* hook("UserPromptSubmit", "p10");
            yield* hook("UserPromptSubmit", "p10");
            const c1 = yield* say(page, "which ships first?");
            assert.include(yield* hook("PostToolBatch", "p11"), c1.id);
            const lc11 = (yield* sessions.readLifecycle("s1"))!;
            assert.strictEqual(lc11.turn.kind === "open" ? lc11.turn.id : null, "p11");
            yield* hook("Stop", "p11");
            assert.isTrue(isTurnClosed(yield* sessions.readLifecycle("s1")));

            yield* hook("UserPromptSubmit", "p1");
            yield* hook("Stop", "p1");
            for (const event of ["PostToolBatch", "UserPromptSubmit"]) {
              assert.isTrue(isTurnClosed(yield* sessions.readLifecycle("s1")));
              const c = yield* say(page, "which first?");
              assert.include(yield* hook(event, "p1"), c.id);
              assert.isFalse(isTurnClosed(yield* sessions.readLifecycle("s1")));
              yield* receiveThrough(page, c.seq);
              yield* hook("Stop", "p1");
            }

            yield* hook("UserPromptSubmit", "p2");
            folded.length = 0;
            assert.strictEqual(yield* hook("PostToolBatch", "p2"), "");
            assert.deepStrictEqual(folded, []);
            const c3 = yield* say(page, "now fold");
            assert.include(yield* hook("PostToolBatch", "p2"), c3.id);
            assert.isAbove(folded.length, 0);
          }).pipe(
            inSession(stateHome, {
              wrapPresence: (real) => ({
                ...real,
                readWork: (pageDir, events) => {
                  folded.push(pageDir);
                  return real.readWork(pageDir, events);
                },
              }),
            }),
          );

          let liveState: LiveTurn = {
            state: "busy",
            since: DateTime.formatIso(yield* DateTime.now),
          };
          yield* Effect.gen(function* () {
            const sessions = yield* Sessions;
            const page = yield* initPage(at("kept-boundary"));
            yield* serveFixture(page, 1);
            yield* sessions.recordHookSeen("s-kept");
            yield* cc("UserPromptSubmit", "s-kept", { prompt_id: "p1" });
            const asked = yield* say(page, "which ships first?");
            const boundaryOut = yield* cc("PostToolBatch", "s-kept", {
              prompt_id: "p1",
            });
            assert.include(hookContext(boundaryOut), asked.id);

            liveState = {
              state: "idle",
              since: DateTime.formatIso(yield* DateTime.now),
            };
            yield* txnAppend(page, {
              kind: "error",
              author: "page",
              text: "moves the log",
            });
            const woke = yield* watchOnce("claude-code", "UserPromptSubmit", "s-kept", {
              prompt_id: "p1",
            });
            assert.isNotNull(woke);
            assert.isTrue(woke!.startsWith(`${page} has new input`));
            const p2Ctx = yield* ccCtx("UserPromptSubmit", "s-kept", {
              prompt_id: "p2",
            });
            assert.strictEqual(yield* ackThrough(page), asked.seq);
            assert.include(p2Ctx, asked.id);
            const [batch] = batchesOf(inlinedOf(p2Ctx));
            assert.notInclude(
              batch!.events.map((e) => e["id"]),
              asked.id,
            );
          }).pipe(
            inSession(stateHome, {
              session: "s-kept",
              interactive: true,
              liveTurn: () => liveState,
            }),
          );
        }),
      ),
  );
});

describe("hooks contracts: owed wakes, starts, reminders, compaction, worktrees, recovery", () => {
  it.live(
    "starts stand across turns, compactions, interrupts, and pre-claim creation without waking",
    () =>
      withTempEnv("leaf-hc-start-", ({ at, dir, stateHome }) =>
        Effect.gen(function* () {
          let liveState: LiveTurn = {
            state: "busy",
            since: DateTime.formatIso(yield* DateTime.now),
          };
          yield* Effect.gen(function* () {
            const page = yield* initPage(at("page"));
            yield* serveFixture(page, 1);
            const asked = yield* say(page, "What does the lease allow?");
            const standing = Effect.fnUntraced(function* () {
              const work = yield* workOf(page);
              const wf = work.activity.workflows.find((w) => w.input === asked.id)!;
              return [wf.state, wf.reason] as const;
            });
            yield* cc("UserPromptSubmit");
            yield* cmdTaskStatus(page, asked.id, "running", {
              text: "A fork reads the lease",
            });
            assert.strictEqual(
              yield* cc("Stop", "s1", {
                background_tasks: [{ id: "a1", type: "subagent", status: "running" }],
              }),
              "",
            );
            assert.deepStrictEqual(yield* leftOwedIds(page), []);

            assert.include(yield* ccCtx("UserPromptSubmit"), runningListed(asked.id));
            yield* cmdTaskStatus(page, asked.id, "running", {
              text: "A fork reads the lease and reports back",
            });
            yield* cc("Stop", "s1", { background_tasks: [] });
            assert.deepStrictEqual(yield* leftOwedIds(page), []);
            assert.deepStrictEqual(yield* standing(), ["running", null]);

            yield* cc("SessionStart", "s1", {
              source: "compact",
              prompt_id: "p-compact",
            });
            const other = yield* say(page, "Shorten the intro.");
            const afterCompact = yield* ccCtx("UserPromptSubmit", "s1", {
              prompt_id: "p2",
            });
            assert.include(afterCompact, other.id);
            assert.include(afterCompact, runningListed(asked.id));
            liveState = {
              state: "idle",
              since: DateTime.formatIso(yield* DateTime.now),
            };
            assert.deepStrictEqual(yield* standing(), ["running", null]);
          }).pipe(
            inSession(stateHome, {
              interactive: true,
              liveTurn: () => liveState,
            }),
          );

          yield* Effect.gen(function* () {
            const page = yield* initPage(at("pre-claim"), { claim: false });
            yield* serveFixture(page, 2);
            yield* cc("UserPromptSubmit", "s-pre");
            const ownTask = yield* cmdTaskCreate(page, "page", "Write it", {
              status: "running",
              text: "Writing",
            });
            yield* claimAs(
              page,
              { name: "claude-code", session: "s-pre", agent: "Claude" },
              dir,
            );
            yield* cc("Stop", "s-pre", { background_tasks: [] });
            assert.deepStrictEqual(yield* leftOwedIds(page), []);
            assert.include(
              yield* ccCtx("UserPromptSubmit", "s-pre"),
              runningListed(ownTask.id),
            );
          }).pipe(inSession(stateHome, { session: "s-pre", interactive: true }));
        }),
      ),
  );

  it.effect.each(["busy", "shell", "idle"] as const)(
    "start stands through a turn ending with no Stop when Claude Code status becomes %s",
    (runningStatus) =>
      withTempEnv("leaf-hc-nostop-", ({ at, stateHome }) =>
        Effect.gen(function* () {
          const claudeCfg = at("claude-cfg");
          yield* Effect.gen(function* () {
            const page = yield* initPage(at("page"));
            yield* serveFixture(page, 1);
            const harnessSays = Effect.fnUntraced(function* (status: string) {
              yield* TestClock.adjust("2 seconds");
              const nowMs = yield* Clock.currentTimeMillis;
              yield* writeClaudeRegistry(claudeCfg, {
                sessionId: "s1",
                status,
                statusUpdatedAt: nowMs + 1,
              });
            });
            yield* harnessSays("busy");
            const asked = yield* say(page, "Which tests cover the lease?");
            yield* cc("UserPromptSubmit", "s1", { prompt_id: "p1" });
            yield* cmdTaskStatus(page, asked.id, "running", { text: "A fork looks" });
            const standing = Effect.fnUntraced(function* () {
              const work = yield* workOf(page);
              const wf = work.activity.workflows.find((w) => w.input === asked.id)!;
              return [wf.state, wf.reason] as const;
            });

            yield* harnessSays(runningStatus);
            assert.deepStrictEqual(yield* standing(), ["running", null]);
            assert.deepStrictEqual(yield* leftOwedIds(page), []);
            yield* harnessSays("busy");
            const p2Out = yield* cc("UserPromptSubmit", "s1", { prompt_id: "p2" });
            assert.include(p2Out, runningListed(asked.id));
            assert.deepStrictEqual(yield* standing(), ["running", null]);
            yield* cc("Stop", "s1", { prompt_id: "p2", background_tasks: [] });
            yield* harnessSays("idle");
            assert.deepStrictEqual(yield* standing(), ["running", null]);
            assert.deepStrictEqual(yield* leftOwedIds(page), []);
          }).pipe(
            inSession(stateHome, {
              interactive: true,
              extra: { CLAUDE_CONFIG_DIR: claudeCfg },
            }),
          );
        }),
      ),
  );

  it.live(
    "what an interrupted or failed turn left waits for the user, and the next turn ends as its own",
    () =>
      withTempEnv("leaf-hc-cut-", ({ at, stateHome }) =>
        Effect.gen(function* () {
          const page = yield* initPage(at("page"));
          yield* serveFixture(page, 1);
          const stands = Effect.fnUntraced(function* (id: string) {
            const { activity } = yield* workOf(page);
            return activity.workflows.find((w) => w.input === id)?.reason;
          });
          for (const [prompt, event, extra] of [
            ["p1", "Interrupt", {}],
            ["p2", "Stop", { turn_cut: true }],
          ] as const) {
            const left = yield* say(page, "Did CI pass?");
            yield* say(page, "Which tests are slow?");
            yield* cc("UserPromptSubmit", "s1", { prompt_id: prompt });
            // The turn starts the first and is cut before it reaches the second.
            yield* cmdTaskStatus(page, left.id, "running", { text: "Looking" });
            yield* cc(event, "s1", { prompt_id: prompt, ...extra });
            assert.strictEqual(yield* stands(left.id), "stopped");
            assert.deepStrictEqual(yield* leftOwedIds(page), []);

            // Claude Code goes on under the prompt it was interrupted in.
            const next = yield* say(page, "And lint?");
            yield* cc("UserPromptSubmit", "s1", { prompt_id: prompt });
            yield* cmdTaskStatus(page, next.id, "running", { text: "A fork looks" });
            yield* cc("Stop", "s1", { prompt_id: prompt });
            assert.isNull(yield* stands(next.id));
          }
        }).pipe(inSession(stateHome, { interactive: true })),
      ),
  );

  it.live.each([
    { event: "Interrupt", extra: {} },
    { event: "Stop", extra: { turn_cut: true } },
  ])(
    "no reminder starts again what a turn cut short by $event had said it was on",
    ({ event, extra }) =>
      withTempEnv("leaf-hc-cut-owed-", ({ at, stateHome }) =>
        Effect.gen(function* () {
          const page = yield* initPage(at("page"));
          yield* serveFixture(page, 1);
          const stands = Effect.fnUntraced(function* (id: string) {
            const { activity } = yield* workOf(page);
            const { state, reason } = activity.workflows.find((w) => w.input === id)!;
            return [state, reason];
          });
          const on = Effect.fnUntraced(function* (responds: string, text: string) {
            yield* (yield* Thread).postReply(
              page,
              { parent: responds, responds },
              { text, progress: true },
            );
          });
          const edit = yield* say(page, "Cut the lede.");
          const forked = yield* say(page, "Redraw the chart.");
          const unread = yield* say(page, "Which tests are slow?");
          yield* cc("UserPromptSubmit", "s1", { prompt_id: "p1" });
          // A fork's line says it with no start.
          yield* txnAppend(page, {
            kind: "reply",
            author: "agent",
            agent: "Claude",
            session: "s1",
            turn: "p1",
            parent: forked.id,
            text: "Will redraw it.",
            progress: true,
          });
          yield* on(edit.id, "Cutting the lede.");
          const task = yield* cmdTaskCreate(page, "page", "Check the links", {
            status: "running",
            text: "Checking",
          });
          const begun = [edit.id, forked.id];
          for (const id of begun) {
            assert.deepStrictEqual(yield* stands(id), ["running", null]);
          }
          yield* cc(event, "s1", { prompt_id: "p1", ...extra });

          // The next turn is for the question, and for what the last one never took up.
          const asked = yield* say(page, "Which bug is riskiest?");
          const opening = yield* ccCtx("UserPromptSubmit", "s1", { prompt_id: "p2" });
          assert.include(opening, asked.id);
          assert.include(opening, unread.id);
          yield* on(asked.id, "Weighing them.");
          yield* (yield* Thread).postReply(
            page,
            { parent: asked.id, responds: asked.id },
            { text: "The rerun." },
          );
          const ending = yield* cc("Stop", "s1", { prompt_id: "p2" });
          for (const said of [opening, ending]) {
            for (const id of [...begun, task.id]) assert.notInclude(said, id);
          }
          for (const id of begun) {
            assert.deepStrictEqual(yield* stands(id), ["stalled", "stopped"]);
          }
          const owed = yield* leftOwedIds(page);
          for (const id of [...begun, task.id]) assert.notInclude(owed, id);

          // Told to go on with it, the agent says so.
          yield* cc("UserPromptSubmit", "s1", { prompt_id: "p3" });
          yield* on(edit.id, "Cutting it now.");
          assert.deepStrictEqual(yield* stands(edit.id), ["running", null]);
        }).pipe(inSession(stateHome, { interactive: true })),
      ),
  );

  it.live.each(["update", "task"] as const)(
    "wake for owed %s records reminder itself so woken turn never re-wakes",
    (kind) =>
      withTempEnv("leaf-hc-wake-once-", ({ at, stateHome }) =>
        Effect.gen(function* () {
          let suppressPickup = false;
          let inCarryTurn = false;
          yield* Effect.gen(function* () {
            const page = yield* initPage(at("page"));
            yield* serveFixture(page, 1);
            const owedId =
              kind === "update"
                ? (yield* say(page, "Did CI pass?")).id
                : (yield* txnAppend(page, {
                    kind: "task",
                    author: "agent",
                    agent: "Claude",
                    session: "s1",
                    subject: { kind: "page" },
                    title: "Land the fix",
                  })).id;
            const runTurn = Effect.fnUntraced(function* (starts = false) {
              yield* cc("UserPromptSubmit");
              if (starts) {
                yield* cmdTaskStatus(page, owedId, "running", {
                  text: "Waiting on CI",
                });
              }
              yield* cc("Stop", "s1", { background_tasks: [] });
            });
            if (kind === "update") yield* runTurn();
            suppressPickup = true;
            if (kind === "task") yield* runTurn();
            const woke = yield* watchOnce("claude-code", "Stop", "s1", {
              background_tasks: [],
            });
            assert.isNotNull(woke);
            assert.include(woke!, owedId);
            assert.include(
              woke!,
              kind === "update" ? "The user wrote “Did CI pass?”" : "`on_hold --text",
            );
            yield* runTurn();
            assert.deepStrictEqual(yield* leftOwedIds(page), []);
            yield* runTurn(true);
            assert.deepStrictEqual(yield* leftOwedIds(page), []);
          }).pipe(
            inSession(stateHome, {
              interactive: true,
              wrapHookTransport: (real) => ({
                ...real,
                carryTurn: (harness, event, sid, payload, expected, opts) =>
                  Effect.sync(() => {
                    inCarryTurn = true;
                  }).pipe(
                    Effect.andThen(
                      real.carryTurn(harness, event, sid, payload, expected, opts),
                    ),
                    Effect.ensuring(
                      Effect.sync(() => {
                        inCarryTurn = false;
                      }),
                    ),
                  ),
              }),
              wrapDelivery: (real) => ({
                ...real,
                recordPickup: (txn, events, opts) =>
                  suppressPickup && inCarryTurn && opts?.reminder
                    ? Effect.succeed(null)
                    : real.recordPickup(txn, events, opts),
              }),
            }),
          );
        }),
      ),
  );

  it.live(
    "superseded watch still returns a reminder it already recorded, and a new owner hears a task its predecessor was reminded of",
    () =>
      withTempEnv("leaf-hc-sup-", ({ at, dir, stateHome }) =>
        Effect.gen(function* () {
          let supersedeLease: Effect.Effect<void> = Effect.void;
          yield* Effect.gen(function* () {
            const sessions = yield* Sessions;
            const leases = yield* Leases;
            const home = yield* StateHome;
            const page = yield* initPage(at("sup-page"));
            yield* serveFixture(page, 1);
            const ownTask = yield* cmdTaskCreate(page, "page", "Land the fix");
            yield* sessions.closeTurn("s1");
            supersedeLease = Effect.scoped(
              leases.supersede(home.sessionLeasePath("s1", "wait")),
            ).pipe(Effect.asVoid, Effect.ignore);
            const woke = yield* watchOnce("claude-code", "Stop");
            assert.isNotNull(woke);
            assert.include(woke!, ownTask.id);
            assert.deepStrictEqual(yield* leftOwedIds(page), []);
          }).pipe(
            inSession(stateHome, {
              interactive: true,
              wrapWake: (real) => ({
                ...real,
                recordReminder: (txn, left) =>
                  real.recordReminder(txn, left).pipe(Effect.tap(() => supersedeLease)),
              }),
            }),
          );

          const page = yield* Effect.gen(function* () {
            const sessions = yield* Sessions;
            const claims = yield* Claims;
            const page = yield* initPage(at("new-owner"));
            yield* serveFixture(page, 2);
            const ownTask = yield* cmdTaskCreate(page, "page", "Land the fix");
            yield* sessions.closeTurn("s-prev");
            const woke = yield* watchOnce("claude-code", "Stop", "s-prev");
            assert.isNotNull(woke);
            assert.include(woke!, ownTask.id);
            yield* claims.remove(page);
            return { page, taskId: ownTask.id };
          }).pipe(inSession(stateHome, { session: "s-prev", interactive: true }));
          yield* Effect.gen(function* () {
            yield* claimAs(
              page.page,
              { name: "claude-code", session: "s2", agent: "Claude" },
              dir,
            );
            assert.include(yield* cc("UserPromptSubmit", "s2"), page.taskId);
          }).pipe(inSession(stateHome, { session: "s2", interactive: true }));
        }),
      ),
  );

  it.live(
    "task status transitions (running, on_hold, later, waiting) control leftOwed wakes, and prompt reopens acknowledged debt into the new turn",
    () =>
      withTempEnv("leaf-hc-progress-", ({ at, stateHome }) =>
        Effect.gen(function* () {
          let liveState: LiveTurn = {
            state: "busy",
            since: DateTime.formatIso(yield* DateTime.now),
          };
          yield* Effect.gen(function* () {
            const thread = yield* Thread;
            const page = yield* initPage(at("prog"));
            yield* serveFixture(page, 1);
            const setLive = (state: "busy" | "idle") =>
              DateTime.now.pipe(
                Effect.map((now) => {
                  liveState = { state, since: DateTime.formatIso(now) };
                }),
              );

            const asked = yield* say(page, "Run the audit.");
            yield* cc("UserPromptSubmit");
            yield* cc("Stop");
            assert.deepStrictEqual(yield* leftOwedIds(page), [asked.id]);
            yield* cc("UserPromptSubmit");
            yield* cmdTaskStatus(page, asked.id, "running", { text: "Round 2 audit" });
            yield* cc("Stop");
            yield* setLive("idle");
            assert.deepStrictEqual(yield* leftOwedIds(page), []);

            const reply = yield* thread.postReply(
              page,
              { parent: asked.id, responds: asked.id },
              {
                text: "Starting a follow-up.",
                task: { title: "Run full replay suite" },
              },
            );
            yield* setLive("busy");
            yield* cc("UserPromptSubmit");
            yield* cmdTaskStatus(page, reply.id, "running", {
              text: "Running replay worker",
            });
            yield* cc("Stop");
            yield* setLive("idle");
            assert.deepStrictEqual(yield* leftOwedIds(page), []);
            yield* setLive("busy");
            yield* cc("UserPromptSubmit");
            yield* cmdTaskStatus(page, reply.id, "running", { text: "Retry" });
            yield* cmdTaskStatus(page, reply.id, "on_hold", { text: "CI runner" });
            yield* cc("Stop");
            yield* setLive("idle");
            assert.deepStrictEqual(yield* leftOwedIds(page), []);

            yield* setLive("busy");
            yield* cc("UserPromptSubmit");
            const activeTodo = yield* cmdTaskCreate(page, "page", "Unstarted active");
            const laterTodo = yield* cmdTaskCreate(page, "page", "Deferred later", {
              status: "later",
            });
            yield* cc("Stop");
            yield* setLive("idle");
            assert.deepStrictEqual(yield* leftOwedIds(page), [activeTodo.id]);
            yield* setLive("busy");
            yield* cc("UserPromptSubmit");
            yield* cmdTaskStatus(page, activeTodo.id, "later");
            yield* cmdTaskStatus(page, laterTodo.id, "waiting");
            yield* cc("Stop");
            yield* setLive("idle");
            assert.deepStrictEqual(yield* leftOwedIds(page), [laterTodo.id]);
          }).pipe(
            inSession(stateHome, {
              interactive: true,
              liveTurn: () => liveState,
            }),
          );

          yield* Effect.gen(function* () {
            const sessions = yield* Sessions;
            const page = yield* initPage(at("reopen"));
            const asked = yield* say(page, "still working on it?");
            yield* receiveThrough(page, asked.seq, "s-reopen");
            assert.strictEqual(yield* cc("Stop", "s-reopen"), "");
            assert.isTrue(isTurnClosed(yield* sessions.readLifecycle("s-reopen")));
            const promptCtx = yield* ccCtx("UserPromptSubmit", "s-reopen");
            assert.include(promptCtx, asked.id);
            const lc = (yield* sessions.readLifecycle("s-reopen"))!;
            const turnId = lc.turn.kind !== "unstarted" ? lc.turn.id : null;
            const work = yield* workOf(page);
            assert.strictEqual(work.activity.state, "running");
            const [owedMove] = work.answers;
            assert.strictEqual(owedMove!.delivery_turn, turnId);
            assert.deepStrictEqual(
              [owedMove!.state, owedMove!.reason, owedMove!.delivered],
              ["waiting", null, true],
            );
          }).pipe(inSession(stateHome, { session: "s-reopen" }));
        }),
      ),
  );

  it.live(
    "compaction sends agent back to skill + valid config.toml instructions (ignoring invalid config), and prompt names undeclared worktree once",
    () =>
      withTempEnv("leaf-hc-cfg-", ({ fs, p, at, dir, stateHome }) =>
        Effect.gen(function* () {
          const configHome = at("config");
          yield* Effect.gen(function* () {
            yield* initPage(at("page"));
            const skill = p.join(yield* pluginRoot(), "skills/leaf/SKILL.md");
            assert.isTrue(yield* fs.exists(skill));
            const startCtx = Effect.fnUntraced(function* (source: string) {
              const out = yield* cc("SessionStart", "s1", { source });
              return out.length > 0 ? hookContext(out) : "";
            });
            assert.include(yield* startCtx("compact"), skill);
            assert.notInclude(yield* startCtx("resume"), skill);
            assert.notInclude(yield* cc("UserPromptSubmit"), skill);

            const cfgPath = p.join(configHome, "leaf", "config.toml");
            yield* fs.makeDirectory(p.dirname(cfgPath), { recursive: true });
            yield* fs.writeFileString(
              cfgPath,
              "instructions = 'Prefer ui for technical reviews.'\n" +
                "instruction = 'typo'\n" +
                "future = { enabled = true }\n",
            );
            const compact = yield* startCtx("compact");
            assert.include(compact, cfgPath);
            assert.include(compact, "Prefer ui for technical reviews.");
            assert.notInclude(compact, "typo");
            for (const invalid of ["instructions = [\n", "instructions = 123\n"]) {
              yield* fs.writeFileString(cfgPath, invalid);
              const fallback = yield* startCtx("compact");
              assert.include(fallback, skill);
              assert.notInclude(fallback, cfgPath);
            }

            const [homeRepo, namedRepo, newRepo] = ["home", "named", "new"].map((n) =>
              at(n),
            );
            for (const repo of [homeRepo!, namedRepo!, newRepo!]) {
              yield* fs.makeDirectory(p.join(repo, ".git"), { recursive: true });
            }
            const newSrc = p.join(newRepo!, "src");
            yield* fs.makeDirectory(newSrc, { recursive: true });
            const promptAt = (cwd: string) => cc("UserPromptSubmit", "s1", { cwd });
            assert.notInclude(yield* promptAt(newRepo!), "leaf session set");
            yield* cmdSessionSet([namedRepo!], [], homeRepo!);
            for (const known of [homeRepo!, namedRepo!, dir]) {
              assert.notInclude(yield* promptAt(known), "leaf session set");
            }
            const said = yield* promptAt(newSrc);
            const canonicalNew = yield* canonicalPath(newRepo!);
            assert.include(said, "leaf session set");
            assert.include(said, canonicalNew);
            assert.notInclude(yield* promptAt(newRepo!), "leaf session set");
          }).pipe(inSession(stateHome, { extra: { XDG_CONFIG_HOME: configHome } }));
        }),
      ),
  );

  it.live(
    "complete interaction recovery lifecycle from comment arrival through watch wake, prompt delivery, one-shot reminder, close refusals, and thread reply settlement",
    () =>
      withSession(
        "leaf-hc-recov-",
        ({ at }) =>
          Effect.gen(function* () {
            const sessions = yield* Sessions;
            const thread = yield* Thread;
            const leases = yield* Leases;
            const home = yield* StateHome;
            const page = yield* initPage(at("page"), {
              html: PAGE_HTML.replace(
                "<p>Content</p>",
                '<lf-group id="g" label="Pick one"><lf-options id="choice"><lf-option id="a">A</lf-option></lf-options></lf-group>',
              ),
              stamp: true,
            });

            assert.strictEqual(yield* cc("Stop"), "");

            const sent = yield* say(page, "Add the camera first.");
            const closeBeforePickup = yield* cmdClose(page).pipe(Effect.flip);
            assert.instanceOf(closeBeforePickup, RefusedError);
            assert.include(
              closeBeforePickup.reason,
              "1 event not acknowledged, so the page cannot close yet.",
            );

            yield* serveFixture(page, 1);
            const woke = yield* watchOnce("claude-code", "Stop");
            assert.strictEqual(
              woke,
              `${page} has new input, which arrives with this message. The user wrote “Add the camera first.”`,
            );

            const promptCtx = yield* ccCtx("UserPromptSubmit");
            assert.deepStrictEqual(yield* leftOwedIds(page), []);
            const sep = promptCtx.indexOf("\n\n");
            const instruction = promptCtx.slice(0, sep);
            const block = readJsonBlock(promptCtx.slice(sep + 2));
            assert.isDefined(block);
            assert.strictEqual(
              instruction,
              "Leaf has new input for your turn. Read this complete delivery before answering.",
            );
            const [envelopeRaw, attention] = block!;
            const envelope = envelopeRaw as Record<string, unknown>;
            assert.strictEqual(envelope["ack"], "confirmed");
            assert.isNull(envelope["acknowledge"]);
            assert.strictEqual(attention, "");
            const [batch] = batchesOf(envelope);
            assert.strictEqual(batch!.page, page);
            const [ev] = batch!.events;
            assert.strictEqual(ev!["id"], sent.id);
            const answer = ev!["answer"] as {
              kind: string;
              parent: string;
              responds: string;
              ref: string;
            };
            assert.strictEqual(answer.kind, "reply");
            assert.strictEqual(answer.ref, answerRef(page, sent.id, "s1"));

            yield* leases.takeLease(home.sessionLeasePath("s1", "wait"));
            assert.strictEqual(yield* cc("Stop"), "");
            assert.isTrue(isTurnClosed(yield* sessions.readLifecycle("s1")));
            assert.deepStrictEqual(yield* leftOwedIds(page), [sent.id]);
            const remindedWake = yield* watchOnce("claude-code", "Stop");
            assert.isNotNull(remindedWake);
            assert.include(
              remindedWake!,
              `${page}: your turn left 1 user update with no answer (\`leaf thread reply ${answer.ref}\`)`,
            );
            assert.include(remindedWake!, "The user wrote “Add the camera first.”");

            const remindedPrompt = yield* ccCtx("UserPromptSubmit");
            assert.include(remindedPrompt, "Leaf needs attention:");
            assert.include(
              remindedPrompt,
              `1 acknowledged user update with no answer (\`leaf thread reply ${answer.ref}\`).`,
            );
            assert.include(
              remindedPrompt,
              "`leaf page state <page>` lists what is owed, and `leaf page state <page> <message>` reads a thread's history.",
            );
            assert.deepStrictEqual(yield* leftOwedIds(page), []);
            assert.strictEqual(yield* cc("Stop"), "");
            assert.deepStrictEqual(yield* leftOwedIds(page), []);
            const closeBeforeAnswer = yield* cmdClose(page).pipe(Effect.flip);
            assert.instanceOf(closeBeforeAnswer, RefusedError);
            assert.include(
              closeBeforeAnswer.reason,
              `1 acknowledged user update with no answer (\`leaf thread reply ${answer.ref}\`); answer before closing.`,
            );

            const reply = yield* thread.postAnswer(answer.ref, {
              done: true,
              text: "I will add the camera first.",
            });
            assert.strictEqual(reply.kind, "reply");
            assert.strictEqual(reply["responds"], sent.id);
            assert.strictEqual(yield* cc("Stop"), "");
          }),
        { interactive: true },
      ),
  );

  it.live(
    "Pi prompt & Stop name answer ref without redelivering, and a new owner gets predecessor's unanswered update inline under a fresh ref",
    () =>
      withTempEnv("leaf-hc-ref-", ({ at, dir, stateHome }) =>
        Effect.gen(function* () {
          yield* Effect.gen(function* () {
            const page = yield* initPage(at("pi-rem"));
            const asked = yield* say(page, "why B?");
            yield* receiveThrough(page, asked.seq, "s-pi");
            const ref = answerRef(page, asked.id, "s-pi");
            for (const name of ["UserPromptSubmit", "UserPromptSubmit", "Stop"]) {
              const ctx = yield* piCtx(name, "s-pi");
              assert.include(ctx, `\`leaf thread reply ${ref}\``);
              assert.include(ctx, "`leaf page state <page> <message>`");
              assert.notInclude(ctx, "<leaf-delivery");
            }
          }).pipe(inSession(stateHome, { mode: "pi", session: "s-pi" }));

          const page = yield* Effect.gen(function* () {
            const page = yield* initPage(at("handoff"));
            const asked = yield* say(page, "why B?");
            yield* receiveThrough(page, asked.seq, "s1");
            return { page, askedId: asked.id };
          }).pipe(inSession(stateHome));
          yield* Effect.gen(function* () {
            const presence = yield* Presence;
            const delivery = yield* Delivery;
            const sessions = yield* Sessions;
            const thread = yield* Thread;
            const originalRef = answerRef(page.page, page.askedId, "s1");
            yield* claimAs(
              page.page,
              { name: "claude-code", session: "s2", agent: "Claude" },
              dir,
            );
            const beforeWork = (yield* presence.readWork(
              page.page,
              yield* readEvents(page.page),
            )).work;
            assert.isUndefined(beforeWork.answerByInput.get(page.askedId)?.ref);
            const fresh1 = yield* say(page.page, "why C?");
            const fresh2 = yield* say(page.page, "why D?");
            const captured = yield* withPageTransaction(page.page, {}, (txn) =>
              delivery
                .batchData(page.page, txn, [fresh1, fresh2])
                .pipe(Effect.flatMap((b) => delivery.recordDelivery([b]))),
            );
            yield* sessions.openTurn("s2");
            yield* delivery.receive(captured, "s2");
            yield* sessions.promptTurn("s2");
            const ctx = yield* ccCtx("UserPromptSubmit", "s2");
            for (const ev of captured.batches[0]!.events) {
              const ref = (ev["answer"] as { ref: string }).ref;
              assert.include(ctx, `\`leaf thread reply ${ref}\``);
            }
            const handedEnv = inlinedOf(ctx);
            const readHanded = yield* delivery.readDelivery(String(handedEnv["id"]));
            assert.deepStrictEqual(
              readHanded.batches[0]!.events.map((e) => e["id"]),
              [page.askedId],
            );
            const newRef = (
              batchesOf(handedEnv)[0]!.events[0]!["answer"] as { ref: string }
            ).ref;
            assert.notStrictEqual(newRef, originalRef);
            assert.strictEqual(newRef, answerRef(page.page, page.askedId, "s2"));
            yield* thread.postAnswer(newRef, { done: true, text: "Because." });
            const afterWork = (yield* presence.readWork(
              page.page,
              yield* readEvents(page.page),
            )).work;
            assert.notInclude(
              afterWork.answers.map((a) => a.input),
              page.askedId,
            );
          }).pipe(inSession(stateHome, { session: "s2" }));
        }),
      ),
  );
});

describe("hooks contracts: concurrency, preemption, and deadlines", () => {
  it.live(
    "hook snapshot reads log and cursor together across concurrent ack and reply, and pickup skips responses settled after planning",
    () =>
      withTempEnv("leaf-hc-serial-", ({ at, stateHome }) =>
        Effect.gen(function* () {
          let armWriter = false;
          let writerRan = false;
          let pageRef = "";
          let askedId = "";
          let frozenBatch: Record<string, unknown> | undefined;
          let settleEffect: Effect.Effect<void, unknown> = Effect.void;
          yield* Effect.gen(function* () {
            const hookTransport = yield* HookTransport;
            const presence = yield* Presence;
            const delivery = yield* Delivery;
            const thread = yield* Thread;
            const ctx = yield* Effect.context<
              FileSystem.FileSystem | Path.Path | FileLock | RevisionCache
            >();
            const claimed = yield* initPage(at("serial"));
            pageRef = claimed;
            const asked = yield* say(claimed, "why B?");
            askedId = asked.id;
            const [initialPlans] = yield* hookTransport.readPlans("s1");
            const [batch] = initialPlans.flatMap((p) => (p.batch ? [p.batch] : []));
            const recorded = yield* delivery.recordDelivery([batch!]);
            frozenBatch = recorded.batches[0]! as unknown as Record<string, unknown>;
            settleEffect = Effect.gen(function* () {
              yield* withPageTransaction(pageRef, {}, (txn) =>
                delivery.receiveOne(txn, frozenBatch as never, "s1"),
              );
              yield* thread.postReply(
                pageRef,
                { parent: askedId, responds: askedId },
                { text: "Because B preserves the invariant" },
              );
            }).pipe(Effect.provideContext(ctx));
            armWriter = true;
            const [plans] = yield* hookTransport.readPlans("s1");
            armWriter = false;
            assert.isTrue(writerRan);
            assert.deepStrictEqual(plans[0]!.owed, []);
            assert.deepStrictEqual(
              plans[0]!.pending.map((e) => e.id),
              [asked.id],
            );
            yield* withPageTransaction(claimed, {}, (txn) =>
              Effect.gen(function* () {
                const after = yield* presence.readWork(claimed, txn.events);
                assert.deepStrictEqual(after.work.answers, []);
                assert.isAtLeast(txn.cursor, asked.seq);
              }),
            );

            const settledPage = yield* initPage(at("settled"));
            const already = yield* say(settledPage, "Already handled");
            const [plansBefore] = yield* hookTransport.readPlans("s1");
            const settledBatch = plansBefore.find(
              (p) => p.page === settledPage,
            )!.batch!;
            const frozenSettled = (yield* delivery.recordDelivery([settledBatch]))
              .batches[0]!;
            yield* withPageTransaction(settledPage, {}, (txn) =>
              delivery.receiveOne(txn, frozenSettled, "s1"),
            );
            const [owedPlans] = yield* hookTransport.readPlans("s1");
            const owedPlan = owedPlans.find((p) => p.page === settledPage)!;
            assert.isAbove(owedPlan.owed.length, 0);
            yield* thread.postReply(
              settledPage,
              { parent: already.id, responds: already.id },
              { text: "Handled" },
            );
            const before = yield* readEvents(settledPage);
            yield* hookTransport.pickUpAcknowledged("s1", [owedPlan]);
            assert.deepStrictEqual(yield* readEvents(settledPage), before);
          }).pipe(
            inSession(stateHome, {
              wrapPresence: (real) => ({
                ...real,
                readWork: (pageDir, events) =>
                  Effect.gen(function* () {
                    if (armWriter && !writerRan && pageDir === pageRef) {
                      writerRan = true;
                      // readPlans holds no lock, so settlement completes inline without deadlock.
                      yield* settleEffect.pipe(Effect.orDie);
                    }
                    return yield* real.readWork(pageDir, events);
                  }),
              }),
            }),
          );
        }),
      ),
  );

  it.live(
    "newer Pi prompt supersedes Stop policy before emitting output, recording pickups, or closing the turn",
    () =>
      withTempEnv("leaf-hc-supersede-", ({ at, stateHome }) =>
        Effect.gen(function* () {
          for (const phase of ["afterReadPlans", "beforeCloseTurn"] as const) {
            let sessionsRef: Sessions["Service"] | undefined;
            let newer: SessionLifecycle | null = null;
            let armed = false;
            yield* Effect.gen(function* () {
              const sessions = yield* Sessions;
              sessionsRef = sessions;
              const page = yield* initPage(at(`pi-${phase}`));
              yield* sessions.promptTurn("s1");
              yield* say(page, "For the new prompt");
              armed = true;
              const out = yield* pi("Stop");
              armed = false;
              assert.strictEqual(out, "");
              assert.isNotNull(newer);
              assert.deepStrictEqual(yield* sessions.readLifecycle("s1"), newer);
              assert.isFalse(yield* hasPickup(page));
              assert.strictEqual(yield* ackThrough(page), 0);
            }).pipe(
              inSession(stateHome, {
                mode: "pi",
                extra: { LEAF_PI_WATCH: "1" },
                wrapPresence: (real) => ({
                  ...real,
                  readWork: (pageDir, events) =>
                    real.readWork(pageDir, events).pipe(
                      Effect.tap(() =>
                        armed &&
                        phase === "afterReadPlans" &&
                        newer === null &&
                        sessionsRef
                          ? sessionsRef.promptTurn("s1").pipe(
                              Effect.tap((lc) =>
                                Effect.sync(() => {
                                  newer = lc;
                                }),
                              ),
                              Effect.asVoid,
                              Effect.ignore,
                            )
                          : Effect.void,
                      ),
                    ),
                }),
                wrapHookTransport: (real) => ({
                  ...real,
                  carryTurn: (harness, event, sid, payload, expected, opts) =>
                    real.carryTurn(harness, event, sid, payload, expected, opts).pipe(
                      Effect.tap((ended) =>
                        armed && phase === "beforeCloseTurn" && ended && sessionsRef
                          ? sessionsRef.promptTurn(sid).pipe(
                              Effect.tap((lc) =>
                                Effect.sync(() => {
                                  newer = lc;
                                }),
                              ),
                              Effect.asVoid,
                              Effect.ignore,
                            )
                          : Effect.void,
                      ),
                    ),
                }),
              }),
            );
          }
        }),
      ),
  );

  it.live(
    "hook aborted before ack confirms nothing so retry hands over both pages, and replaced turn receives a pointer with no pickup",
    () =>
      withTempEnv("leaf-hc-abort-", ({ at, stateHome }) =>
        Effect.gen(function* () {
          let abortReceive = false;
          yield* Effect.gen(function* () {
            const claimed = yield* initPage(at("claimed"));
            const sibling = yield* initPage(at("sibling"));
            for (const page of [claimed, sibling]) {
              yield* say(page, "Please answer");
            }
            abortReceive = true;
            const out: Array<string> = [];
            const exit = yield* Effect.exit(
              (yield* Hooks).cmdHook(
                "claude-code",
                { hook_event_name: "UserPromptSubmit", session_id: "s1" },
                {
                  emit: (line) => Effect.sync(() => void out.push(line)),
                },
              ),
            );
            abortReceive = false;
            assert.isTrue(Exit.isFailure(exit));
            assert.deepStrictEqual(out, []);
            assert.strictEqual(yield* ackThrough(claimed), 0);
            assert.strictEqual(yield* ackThrough(sibling), 0);
            const retryOut = yield* cc("UserPromptSubmit");
            const retry = inlinedOf(hookContext(retryOut));
            assert.deepStrictEqual(
              batchesOf(retry).map((b) => b.events.length),
              [1, 1],
            );
            for (const batch of batchesOf(retry)) {
              for (const ev of batch.events) {
                assert.isTrue(yield* handed(batch.page, String(ev["id"])));
              }
            }
          }).pipe(
            inSession(stateHome, {
              wrapDelivery: (real) => ({
                ...real,
                receiveHeld: (payload, sid, expected, opts) =>
                  abortReceive
                    ? Effect.die(new Error("the harness's timeout"))
                    : real.receiveHeld(payload, sid, expected, opts),
              }),
            }),
          );

          let sessionsRef: Sessions["Service"] | undefined;
          let replaceTurn = false;
          yield* Effect.gen(function* () {
            const sessions = yield* Sessions;
            sessionsRef = sessions;
            const page = yield* initPage(at("replaced"));
            const comment = yield* say(page, "Please answer");
            replaceTurn = true;
            const out = yield* cc("UserPromptSubmit", "s2");
            replaceTurn = false;
            assert.isDefined(pointedDeliveryId(hookContext(out)));
            assert.isBelow(yield* ackThrough(page), comment.seq);
            assert.isFalse(yield* hasPickup(page));
          }).pipe(
            inSession(stateHome, {
              session: "s2",
              wrapDelivery: (real) => ({
                ...real,
                receiveHeld: (payload, sid, expected, opts) =>
                  Effect.gen(function* () {
                    if (replaceTurn && sessionsRef) {
                      yield* sessionsRef.closeTurn(sid).pipe(Effect.ignore);
                      const fresh = yield* sessionsRef
                        .promptTurn(sid)
                        .pipe(Effect.orElseSucceed(() => null));
                      assert.notDeepEqual(fresh, expected);
                    }
                    return yield* real.receiveHeld(payload, sid, expected, opts);
                  }),
              }),
            }),
          );
        }),
      ),
  );

  it.effect(
    "hook shares one CONFIRM_WITHIN budget across locked pages and records no reminder past its deadline",
    () =>
      withTempEnv("leaf-hc-deadline-", ({ p, at, stateHome }) =>
        Effect.gen(function* () {
          // Shared 10s CONFIRM_WITHIN budget across two locked pages: a-claimed waits 6s
          // then confirms, b-sibling inherits only the ~4s remainder and times out.
          let fileLockRef: FileLock["Service"] | undefined;
          let claimedPath = "";
          let siblingPath = "";
          let aScope: Scope.Closeable | undefined;
          let bScope: Scope.Closeable | undefined;
          let lockOnRecord = false;
          let waitingOnClaimed: Deferred.Deferred<void> | undefined;
          let waitingOnSibling: Deferred.Deferred<void> | undefined;
          let siblingTimedOut: Deferred.Deferred<void> | undefined;
          let siblingDeadlineMs: number | undefined;
          yield* Effect.gen(function* () {
            const fileLock = yield* FileLock;
            fileLockRef = fileLock;
            waitingOnClaimed = yield* Deferred.make<void>();
            waitingOnSibling = yield* Deferred.make<void>();
            siblingTimedOut = yield* Deferred.make<void>();
            const claimed = yield* initPage(at("a-claimed"));
            const sibling = yield* initPage(at("b-sibling"));
            claimedPath = claimed;
            siblingPath = sibling;
            for (const page of [claimed, sibling]) {
              yield* say(page, "Please answer");
            }
            aScope = yield* Scope.make();
            bScope = yield* Scope.make();
            lockOnRecord = true;
            const fiber = yield* Effect.forkChild(cc("UserPromptSubmit"));
            yield* Deferred.await(waitingOnClaimed);
            yield* Effect.yieldNow;
            for (let i = 0; i < 6; i++) {
              yield* TestClock.adjust("1 second");
            }
            yield* Scope.close(aScope, Exit.void);
            yield* TestClock.adjust("10 millis");
            yield* Deferred.await(waitingOnSibling);
            assert.isDefined(siblingDeadlineMs);
            assert.isAbove(siblingDeadlineMs!, 0);
            assert.isAtMost(siblingDeadlineMs!, 4_000);
            yield* Effect.yieldNow;
            for (let i = 0; i < 9; i++) {
              yield* TestClock.adjust("500 millis");
            }
            if (!(yield* Deferred.isDone(siblingTimedOut))) {
              yield* Scope.close(bScope, Exit.void);
              yield* TestClock.adjust("10 millis");
              yield* Fiber.join(fiber);
              assert.fail("b-sibling waited past the shared CONFIRM_WITHIN budget");
            }
            const out = yield* Fiber.join(fiber);
            lockOnRecord = false;
            const envelope = inlinedOf(hookContext(out));
            assert.deepStrictEqual(
              batchesOf(envelope).map((b) => b.page),
              [claimed],
            );
            yield* Scope.close(bScope, Exit.void);
            assert.isTrue(yield* hasPickup(claimed));
            assert.strictEqual(yield* ackThrough(sibling), 0);
            assert.isFalse(yield* hasPickup(sibling));
          }).pipe(
            inSession(stateHome, {
              wrapFileLock: (real) => ({
                ...real,
                withLock: (filePath, use, opts) =>
                  Effect.gen(function* () {
                    if (lockOnRecord && opts?.deadline !== undefined) {
                      if (
                        filePath === p.join(claimedPath, EVENTS_FILE) &&
                        waitingOnClaimed
                      ) {
                        yield* Deferred.succeed(waitingOnClaimed, undefined);
                      } else if (
                        filePath === p.join(siblingPath, EVENTS_FILE) &&
                        waitingOnSibling
                      ) {
                        siblingDeadlineMs = Duration.toMillis(
                          Duration.fromInputUnsafe(opts.deadline),
                        );
                        yield* Deferred.succeed(waitingOnSibling, undefined);
                      }
                    }
                    return yield* real
                      .withLock(filePath, use, opts)
                      .pipe(
                        Effect.tapError(() =>
                          lockOnRecord &&
                          filePath === p.join(siblingPath, EVENTS_FILE) &&
                          siblingTimedOut
                            ? Deferred.succeed(siblingTimedOut, undefined)
                            : Effect.void,
                        ),
                      );
                  }),
              }),
              wrapDelivery: (real) => ({
                ...real,
                recordDelivery: (batches) =>
                  real.recordDelivery(batches).pipe(
                    Effect.tap(() =>
                      lockOnRecord && fileLockRef && aScope && bScope
                        ? Effect.all([
                            fileLockRef
                              .acquire(p.join(claimedPath, EVENTS_FILE), {
                                openExisting: true,
                              })
                              .pipe(
                                Scope.provide(aScope),
                                Effect.asVoid,
                                Effect.ignore,
                              ),
                            fileLockRef
                              .acquire(p.join(siblingPath, EVENTS_FILE), {
                                openExisting: true,
                              })
                              .pipe(
                                Scope.provide(bScope),
                                Effect.asVoid,
                                Effect.ignore,
                              ),
                          ]).pipe(Effect.asVoid)
                        : Effect.void,
                    ),
                  ),
              }),
            }),
          );

          let piLockRef: FileLock["Service"] | undefined;
          let piSiblingPath = "";
          let piLockScope: Scope.Closeable | undefined;
          let lockOnReceive = false;
          yield* Effect.gen(function* () {
            const fileLock = yield* FileLock;
            piLockRef = fileLock;
            const claimed = yield* initPage(at("pi-claimed"));
            const sibling = yield* initPage(at("pi-sibling"));
            piSiblingPath = sibling;
            const owed = yield* say(sibling, "Still owed");
            yield* receiveThrough(sibling, owed.seq, "s-pi");
            yield* say(claimed, "Please answer");
            const before = yield* readEvents(sibling);
            piLockScope = yield* Scope.make();
            lockOnReceive = true;
            const out = yield* pi("Stop", "s-pi");
            lockOnReceive = false;
            yield* Scope.close(piLockScope, Exit.void);
            const ctx = hookContext(out);
            assert.include(ctx, "Please answer");
            assert.include(ctx, sibling);
            assert.deepStrictEqual(yield* readEvents(sibling), before);
          }).pipe(
            inSession(stateHome, {
              mode: "pi",
              session: "s-pi",
              wrapDelivery: (real) => ({
                ...real,
                receiveHeld: (payload, sid, expected, opts) =>
                  real.receiveHeld(payload, sid, expected, opts).pipe(
                    Effect.tap(() =>
                      lockOnReceive && piLockRef && piLockScope
                        ? Effect.gen(function* () {
                            yield* piLockRef!
                              .acquire(p.join(piSiblingPath, EVENTS_FILE), {
                                openExisting: true,
                              })
                              .pipe(
                                Scope.provide(piLockScope!),
                                Effect.asVoid,
                                Effect.ignore,
                              );
                            yield* TestClock.adjust("15 seconds");
                          })
                        : Effect.void,
                    ),
                  ),
              }),
            }),
          );
        }),
      ),
  );

  it.effect(
    "hook past CONFIRM_WITHIN hands over a deadline pointer; --no-ack leaves turn closed while read confirms in a fresh turn",
    () =>
      withTempEnv("leaf-hc-slow-", ({ at, stateHome }) =>
        Effect.gen(function* () {
          const env = sessionEnv(stateHome);
          const { page, event, deliveryId, closed } = yield* Effect.gen(function* () {
            const sessions = yield* Sessions;
            const page = yield* initPage(at("slow"));
            const event = yield* say(page, "Please answer");
            const out = yield* cc("UserPromptSubmit");
            const deliveryId = pointedDeliveryId(hookContext(out));
            assert.isDefined(deliveryId);
            assert.isBelow(yield* ackThrough(page), event.seq);
            const [offer] = yield* readObservations(page, { types: ["hook_delivery"] });
            assert.deepStrictEqual(
              [offer!["delivery"], offer!["route"], offer!["reason"]],
              [deliveryId, "pointer", "deadline"],
            );
            yield* sessions.closeTurn("s1");
            const closed = (yield* sessions.readLifecycle("s1"))!;
            return { page, event, deliveryId: deliveryId!, closed };
          }).pipe(
            inSession(stateHome, {
              wrapDelivery: (real) => ({
                ...real,
                recordDelivery: (batches) =>
                  TestClock.adjust("10 seconds").pipe(
                    Effect.andThen(real.recordDelivery(batches)),
                  ),
              }),
            }),
          );

          const noAckCli = yield* runMainCli(
            ["delivery", "read", deliveryId, "--no-ack"],
            { env },
          );
          assert.strictEqual(noAckCli.exitCode, 0, noAckCli.stderr || noAckCli.stdout);
          const noAckBody = JSON.parse(noAckCli.stdout) as Record<string, unknown>;
          assert.strictEqual(noAckBody["id"], deliveryId);
          assert.strictEqual(noAckBody["ack"], "required");
          yield* Effect.gen(function* () {
            assert.deepStrictEqual(
              yield* (yield* Sessions).readLifecycle("s1"),
              closed,
            );
            assert.isBelow(yield* ackThrough(page), event.seq);
            assert.isFalse(yield* hasPickup(page));
          }).pipe(inSession(stateHome));

          const ackCli = yield* runMainCli(["delivery", "read", deliveryId], { env });
          assert.strictEqual(ackCli.exitCode, 0, ackCli.stderr || ackCli.stdout);
          const ackBody = JSON.parse(ackCli.stdout) as Record<string, unknown>;
          assert.strictEqual(ackBody["ack"], "confirmed");
          assert.isUndefined(ackBody["findings"]);
          yield* Effect.gen(function* () {
            const current = (yield* (yield* Sessions).readLifecycle("s1"))!;
            assert.strictEqual(current.turn.kind, "open");
            const closedTurnId =
              closed.turn.kind !== "unstarted" ? closed.turn.id : null;
            const currentTurnId = current.turn.kind === "open" ? current.turn.id : null;
            assert.notStrictEqual(currentTurnId, closedTurnId);
            assert.strictEqual(yield* ackThrough(page), event.seq);
            const pickups = selectPickups(yield* readEvents(page), { phase: null });
            const last = pickups[pickups.length - 1]!;
            assert.deepStrictEqual(
              [last.kind, last["events"], last["turn"]],
              ["delivery", [event.id], currentTurnId],
            );
          }).pipe(inSession(stateHome));
        }),
      ),
  );

  it.live(
    "hook handoff skips delivery when the session ended before receive commits",
    () =>
      withTempEnv("leaf-hc-endlock-", ({ at, stateHome }) =>
        Effect.gen(function* () {
          let sessionsRef: Sessions["Service"] | undefined;
          let ended = false;
          yield* Effect.gen(function* () {
            const sessions = yield* Sessions;
            sessionsRef = sessions;
            const page = yield* initPage(at("page"));
            const event = yield* say(page, "Please answer");
            const out = yield* cc("UserPromptSubmit");
            assert.isTrue(ended);
            assert.isUndefined(inlineDelivery(hookContext(out)));
            assert.isFalse(yield* handed(page, event.id));
          }).pipe(
            inSession(stateHome, {
              wrapDelivery: (real) => ({
                ...real,
                receiveHeld: (payload, sid, expected, opts) =>
                  Effect.gen(function* () {
                    if (!ended && sessionsRef) {
                      yield* sessionsRef.endSession("s1").pipe(Effect.orDie);
                      ended = true;
                    }
                    return yield* real.receiveHeld(payload, sid, expected, opts);
                  }),
              }),
            }),
          );
        }),
      ),
  );
});

describe("hooks contracts: protocol renewal, unreadable pages, broken packages, foreign-Leaf guards", () => {
  it.live(
    "newer-protocol pages deliver nothing in watches or prompts, still remind of owed debt without writing, and resume once writable",
    () =>
      withTempEnv("leaf-hc-proto-", ({ at, stateHome }) =>
        Effect.gen(function* () {
          yield* Effect.gen(function* () {
            const page = yield* initPage(at("newer-input"));
            const savedLayer = yield* readLayerRecord(page);
            assert.isNotNull(savedLayer);
            const comment = yield* say(page, "Please answer");
            yield* serveFixture(page, 1);
            yield* vendoredAtProtocol(page, { newer: true });
            assert.isNull(yield* watchOnce("claude-code", "Stop"));
            assert.isNull(yield* waitingDelivery("s1"));
            const waitRes = yield* waitSilent(page);
            assert.strictEqual(waitRes.exitCode, 2);
            const refusedCtx = yield* ccCtx("UserPromptSubmit");
            assert.include(refusedCtx, "page protocol");
            assert.isUndefined(inlineDelivery(refusedCtx));
            assert.isBelow(yield* ackThrough(page), comment.seq);

            yield* writeLayerRecord(page, savedLayer!);
            const restoredCtx = yield* ccCtx("UserPromptSubmit");
            assert.isDefined(inlineDelivery(restoredCtx));
            assert.isTrue(yield* handed(page, comment.id));
          }).pipe(inSession(stateHome, { interactive: true }));

          yield* Effect.gen(function* () {
            const sessions = yield* Sessions;
            const page = yield* initPage(at("newer-debt"));
            const asked = yield* say(page, "still working?");
            yield* receiveThrough(page, asked.seq, "s-debt");
            yield* sessions.closeTurn("s-debt");
            assert.deepStrictEqual(yield* leftOwedIds(page), [asked.id]);
            yield* vendoredAtProtocol(page, { newer: true });
            assert.deepStrictEqual(yield* leftOwedIds(page), []);
            const logged = yield* readEvents(page);
            const ctx = yield* ccCtx("UserPromptSubmit", "s-debt");
            assert.include(ctx, "page protocol");
            assert.include(
              ctx,
              `\`leaf thread reply ${answerRef(page, asked.id, "s-debt")}\``,
            );
            assert.notInclude(ctx, "<leaf-delivery");
            assert.deepStrictEqual(yield* readEvents(page), logged);
          }).pipe(inSession(stateHome, { session: "s-debt" }));
        }),
      ),
  );

  it.live.each([
    {
      label: "unknown event kind",
      reason: "its log holds events of types this Leaf doesn't know: todo_status",
      corrupt: (page: string) =>
        Effect.gen(function* () {
          yield* appendRawEvent(page, {
            kind: "todo_status",
            author: "agent",
            task: "462fa574",
            state: "done",
            attention: false,
          });
          yield* vendoredAtProtocol(page);
        }),
    },
    {
      label: "revision missing activation",
      reason: "this Leaf finds no files for r1, a revision its log names",
      corrupt: (page: string) =>
        Effect.gen(function* () {
          const fs = yield* FileSystem.FileSystem;
          const p = yield* Path.Path;
          yield* fs.writeFileString(p.join(page, EVENTS_FILE), "");
          yield* appendRawEvent(page, {
            kind: "comment",
            author: "user",
            revision: 1,
            text: "Why?",
            attention: true,
          });
          yield* vendoredAtProtocol(page);
        }),
    },
    {
      label: "missing stored revision files",
      reason: "it lacks the files of",
      corrupt: (page: string) =>
        Effect.gen(function* () {
          const fs = yield* FileSystem.FileSystem;
          const p = yield* Path.Path;
          const revDir = p.join(page, REVISIONS_DIR);
          for (const entry of yield* fs.readDirectory(revDir)) {
            yield* fs.remove(p.join(revDir, entry), { recursive: true });
          }
        }),
    },
    {
      label: "a kind logged in another shape",
      reason: "TypeError: ",
      corrupt: (page: string) =>
        appendRawEvent(page, {
          kind: "action",
          author: "user",
          revision: 1,
          widget: "choice",
          verb: "choose",
        }),
    },
  ])(
    "hook names unreadable page ($label), carries on with sibling, and release clears the notice",
    ({ reason, corrupt }) =>
      withSession("leaf-hc-unrd-", ({ at }) =>
        Effect.gen(function* () {
          const hookTransport = yield* HookTransport;
          const claimed = yield* initPage(at("broken"));
          yield* corrupt(claimed);
          const sibling = yield* initPage(at("sibling"));
          const waiting = yield* say(sibling, "And this one?");
          const ctx = yield* ccCtx("UserPromptSubmit");
          assert.include(ctx, `${claimed}: Leaf can't read the page: ${reason}`);
          assert.include(ctx, `leaf page events ${claimed}`);
          assert.include(ctx, `Move ${claimed} to an unused name`);
          assert.notInclude(ctx, "leaf page init --package");
          assert.isTrue(yield* handed(sibling, waiting.id));
          yield* hookTransport.newInput("s1");
          for (const event of ["PostToolBatch", "Stop"]) {
            yield* cc(event);
          }
          const released = yield* cmdRelease(claimed);
          assert.deepStrictEqual(released, { session: "s1" });
          assert.notInclude(yield* cc("UserPromptSubmit"), claimed);
        }),
      ),
  );

  it.live("unreadable page with down session server is named once and stays down", () =>
    withSession(
      "leaf-hc-down-unrd-",
      ({ fs, p, at }) =>
        Effect.gen(function* () {
          const pageServices = yield* PageServices;
          const page = yield* initPage(at("down-unrd"));
          yield* fs.writeFileString(p.join(page, EVENTS_FILE), "");
          yield* appendRawEvent(page, {
            kind: "comment",
            author: "user",
            revision: 1,
            text: "Why?",
            attention: true,
          });
          yield* vendoredAtProtocol(page);
          yield* pageServices.writeService(page, {
            host: "127.0.0.1",
            bind: "127.0.0.1",
            port: 1,
            enabled: true,
            lifetime: "session",
            runtime: { path: yield* pluginRoot(), dirty: false },
            serverId: "dead-srv",
          });
          const ctx = yield* ccCtx("UserPromptSubmit", "s-down");
          assert.strictEqual(ctx.split("Leaf can't read the page").length - 1, 1);
          assert.isUndefined(yield* pageServices.runningServer(page));
        }),
      { session: "s-down" },
    ),
  );

  it.live.each([
    {
      label: "missing local package directory",
      installed: false,
      named: "verdict' is not a directory",
      damage: (copy: string) =>
        FileSystem.FileSystem.use((fs) => fs.remove(copy, { recursive: true })),
    },
    {
      label: "question names an unknown verb",
      installed: false,
      named: "<lf-verdict>",
      damage: (copy: string) =>
        Effect.gen(function* () {
          const fs = yield* FileSystem.FileSystem;
          const p = yield* Path.Path;
          const regPath = p.join(copy, "registry.json");
          const declared = JSON.parse(yield* fs.readFileString(regPath)) as Record<
            string,
            Record<string, unknown>
          >;
          declared["lf-verdict"]!["question"] = "nope";
          yield* fs.writeFileString(regPath, JSON.stringify(declared));
        }),
    },
    {
      label: "malformed $events.handling clause",
      installed: false,
      named: "handling",
      damage: (copy: string) =>
        Effect.gen(function* () {
          const fs = yield* FileSystem.FileSystem;
          const p = yield* Path.Path;
          const regPath = p.join(copy, "registry.json");
          const declared = JSON.parse(yield* fs.readFileString(regPath)) as Record<
            string,
            unknown
          >;
          declared["$events"] = { handling: { comment: 3 } };
          yield* fs.writeFileString(regPath, JSON.stringify(declared));
        }),
    },
    {
      label: "deleted installed package snapshot",
      installed: true,
      named: "installed package 'verdict' has lost",
      damage: (copy: string) =>
        FileSystem.FileSystem.use((fs) => fs.remove(copy, { recursive: true })),
    },
  ])(
    "prompt names broken package ($label), delivers sibling, and delivers page once repaired",
    ({ installed, named, damage }) =>
      withTempEnv("leaf-hc-pkg-", ({ fs, p, at, stateHome }) =>
        Effect.gen(function* () {
          const {
            abs: verdictAbs,
            rel: relVerdict,
            html: verdictHtml,
          } = yield* verdictSpec();
          const { claimed, broken, elsewhere, sent, copy } = yield* Effect.gen(
            function* () {
              const claimed = yield* initPage(at("claimed"));
              const elsewhere = yield* say(claimed, "And this one?");
              const brokenDir = at("broken");
              let copyPath: string;
              let selected: ReadonlyArray<string>;
              if (installed) {
                yield* cmdPackageInstall(verdictAbs);
                copyPath = yield* fs.realPath(
                  p.join(stateHome, "leaf", "packages", "names", "verdict"),
                );
                selected = ["reading", "verdict"];
              } else {
                selected = ["reading", relVerdict];
                copyPath = "";
              }
              const broken = yield* initPage(brokenDir, {
                selected,
                html: verdictHtml,
                stamp: true,
              });
              if (!installed) {
                copyPath = p.join(broken, PACKAGES_DIR, "verdict");
              }
              const sent = yield* say(broken, "Why?");
              return { claimed, broken, elsewhere, sent, copy: copyPath };
            },
          ).pipe(inSession(stateHome));
          yield* damage(copy);

          // Fresh layer (clean RevisionCache) observes the broken package.
          yield* Effect.gen(function* () {
            const ctx = yield* ccCtx("UserPromptSubmit");
            const matching = ctx
              .split("\n")
              .filter((line) => line.includes(`- ${broken}: `));
            assert.strictEqual(matching.length, 1);
            const [line] = matching;
            assert.include(line!, "Leaf can't read the page");
            assert.include(line!, named);
            assert.include(line!, "leaf page init --package");
            assert.include(line!, "leaf package install");
            assert.isTrue(yield* handed(claimed, elsewhere.id));
            assert.isFalse(yield* handed(broken, sent.id));
          }).pipe(inSession(stateHome));

          yield* Effect.gen(function* () {
            if (installed) {
              yield* cmdPackageInstall(verdictAbs);
            } else {
              yield* cmdInit(broken, { selected: ["reading", relVerdict] });
            }
          }).pipe(inSession(stateHome));
          yield* Effect.gen(function* () {
            const ctx = yield* ccCtx("UserPromptSubmit");
            assert.notInclude(ctx, "Leaf can't read the page");
            assert.isTrue(yield* handed(broken, sent.id));
          }).pipe(inSession(stateHome));
        }),
      ),
  );

  it.live.each([
    "fold-defect",
    "missing-package",
    "malformed-clause",
    "denied-file",
    "denied-folder",
  ] as const)(
    "watch, wait, codex waitingDelivery, pages follower, and wakeSession skip unreadable pages (%s) while serving readable siblings",
    (mode) =>
      withTempEnv("leaf-hc-skip-", ({ fs, p, at, stateHome }) =>
        Effect.gen(function* () {
          const { rel: relVerdict, html: verdictHtml } = yield* verdictSpec();
          const broken = yield* Effect.gen(function* () {
            if (mode === "denied-file" || mode === "denied-folder") {
              const page = yield* initPage(at("broken"));
              yield* say(page, "Why?");
              const { readFileString, stat } = fs;
              const refuse = (path: string) =>
                Effect.fail(
                  PlatformError.systemError({
                    _tag: "PermissionDenied",
                    module: "FileSystem",
                    method: "open",
                    pathOrDescriptor: path,
                  }),
                );
              const reads = vi
                .spyOn(fs, "readFileString")
                .mockImplementation((path, encoding) =>
                  path === p.join(page, "layer.json")
                    ? refuse(path)
                    : readFileString(path, encoding),
                );
              const stats = vi
                .spyOn(fs, "stat")
                .mockImplementation((path) =>
                  mode === "denied-folder" && path === p.join(page, "events.jsonl")
                    ? refuse(path)
                    : stat(path),
                );
              yield* Effect.addFinalizer(() =>
                Effect.sync(() => {
                  reads.mockRestore();
                  stats.mockRestore();
                }),
              );
              return page;
            }
            if (mode === "fold-defect") {
              const page = yield* initPage(at("broken"));
              yield* appendRawEvent(page, {
                kind: "action",
                author: "user",
                revision: 1,
                widget: "choice",
                verb: "choose",
              });
              return page;
            }
            const page = yield* initPage(at("broken"), {
              selected: ["reading", relVerdict],
              html: verdictHtml,
              stamp: true,
            });
            yield* say(page, "Why?");
            const pkgDir = p.join(page, PACKAGES_DIR, "verdict");
            if (mode === "missing-package") {
              yield* fs.remove(pkgDir, { recursive: true });
            } else {
              const regPath = p.join(pkgDir, "registry.json");
              const declared = JSON.parse(yield* fs.readFileString(regPath)) as Record<
                string,
                unknown
              >;
              declared["$events"] = { handling: { comment: 3 } };
              yield* fs.writeFileString(regPath, JSON.stringify(declared));
            }
            return page;
          }).pipe(inSession(stateHome));

          const nudged: Array<string> = [];
          yield* Effect.gen(function* () {
            const hooks = yield* Hooks;
            const claims = yield* Claims;
            const wake = yield* Wake;
            assert.isNull(yield* waitingDelivery("s1"));
            const sibling = yield* initPage(at("sibling"));
            const waiting = yield* say(sibling, "And this one?");
            yield* serveFixture(broken, 1);
            yield* serveFixture(sibling, 2);
            const waited = yield* waitSilent();
            assert.strictEqual(waited.exitCode, 0);
            const [batch] = batchesOf(waited.delivery!);
            assert.strictEqual(batch!.page, sibling);
            assert.deepStrictEqual(
              batch!.events.map((e) => e["id"]),
              [waiting.id],
            );

            const lines: Array<string> = [];
            yield* hooks.cmdPages({ session_id: "s1" }, "claude-code", {
              maxPasses: 1,
              emit: (line) => Effect.sync(() => void lines.push(line)),
            });
            assert.isAtLeast(lines.length, 1);

            yield* (yield* Sessions).closeTurn("s1");
            yield* wake.wakeSession("s1");
            assert.strictEqual(nudged.length, 1);
            assert.include(nudged[0]!, sibling);
            assert.notInclude(nudged[0]!, broken);
            if (mode === "denied-file") {
              const said = yield* readObservations(broken, { types: ["wake_failed"] });
              assert.strictEqual(said.length, 1);
              assert.include(String(said[0]!["detail"]), "layer.json");
            }

            if (mode === "missing-package" || mode === "malformed-clause") {
              const explicitErr = yield* cmdWait(broken).pipe(Effect.flip);
              assert.instanceOf(explicitErr, RefusedError);
              assert.include(explicitErr.reason, "leaf page init --package");

              yield* claims.remove(sibling);
              const fallbackErr = yield* cmdWait(undefined).pipe(Effect.flip);
              assert.instanceOf(fallbackErr, RefusedError);
              assert.include(fallbackErr.reason, "leaf page init --package");
            }
          }).pipe(
            inSession(stateHome, {
              interactive: true,
              nudge: (line) => {
                nudged.push(line);
                return true;
              },
            }),
          );
        }),
      ),
  );

  it.live(
    "claim with unknown harness holds page only while session lives, and bare shell cannot modify or start a held older-protocol page",
    () =>
      withTempEnv("leaf-hc-hold-", ({ fs, at, stateHome }) =>
        Effect.gen(function* () {
          const endedPage = yield* Effect.gen(function* () {
            const home = yield* StateHome;
            const sessions = yield* Sessions;
            const page = yield* initPage(at("future-harness"));
            const claimFile = home.claimPath(page);
            const stored = JSON.parse(yield* fs.readFileString(claimFile)) as Record<
              string,
              unknown
            >;
            stored["harness"] = "a-harness-a-later-leaf-named";
            yield* sessions.endSession("s-end");
            yield* fs.writeFileString(claimFile, JSON.stringify(stored));
            return page;
          }).pipe(inSession(stateHome, { session: "s-end" }));
          yield* Effect.gen(function* () {
            assert.isNull(yield* (yield* Claims).holder(endedPage));
            const res = yield* cmdInit(endedPage, { selected: [] });
            assert.deepStrictEqual(res.packages, []);
          }).pipe(inSession(stateHome, { mode: "bare" }));

          const heldPage = yield* Effect.gen(function* () {
            const page = yield* initPage(at("held-old"), {
              selected: ["reading"],
            });
            yield* vendoredAtProtocol(page);
            return page;
          }).pipe(inSession(stateHome));
          yield* Effect.gen(function* () {
            assert.isNull(yield* renewLayer(heldPage, null));
            for (const op of [
              cmdInit(heldPage),
              cmdInit(heldPage, { dryRun: true }),
              startPage(heldPage, { claim: null }),
              renewForCommand(heldPage),
              readLayerRecord(heldPage).pipe(refuseAsInit(heldPage)),
            ]) {
              const err = yield* op.pipe(Effect.flip);
              assert.instanceOf(err, RefusedError);
              assert.include(err.reason, "is held by session s1");
            }
            const refusal = yield* writeRefusal(heldPage);
            assert.isNotNull(refusal);
            assert.strictEqual(refusal!.code, "older-protocol");
          }).pipe(inSession(stateHome, { mode: "bare" }));
          yield* Effect.gen(function* () {
            const res = yield* cmdInit(heldPage);
            assert.isNotEmpty(res.packages ?? []);
            assert.isNull(yield* writeRefusal(heldPage));
            // The user closes the terminal, so anyone may bring the page up again.
            const sessions = yield* Sessions;
            const saved = at("s1.jsonl");
            yield* fs.writeFileString(saved, "{}\n");
            yield* sessions.recordTranscript(yield* sessions.promptTurn("s1"), saved);
            yield* vendoredAtProtocol(heldPage);
            yield* sessions.endHarnessInstance("s1");
          }).pipe(inSession(stateHome));
          yield* Effect.gen(function* () {
            assert.isNotNull(yield* (yield* Claims).holder(heldPage));
            yield* renewForCommand(heldPage);
            assert.isNull(yield* writeRefusal(heldPage));
          }).pipe(inSession(stateHome, { mode: "bare" }));
        }),
      ),
  );

  it.live(
    "later Leaf refuses mutating or taking pages whose session hooks run an older protocol, while allowing released, preview, same-protocol, and removed-copy pages",
    () =>
      withTempEnv("leaf-hc-behind-", ({ fs, p, at, dir, stateHome }) =>
        Effect.gen(function* () {
          const copy = yield* canonicalPath(at("copy"));
          const expectedBin = `\`${copy}/bin/leaf\``;

          const env1 = sessionEnv(stateHome, "claude", "s1");
          const { page1, recorded1 } = yield* Effect.gen(function* () {
            const page = yield* initPage(at("held"));
            yield* hooksRanAnotherLeaf("s1", copy);
            yield* vendoredAtProtocol(page);
            const bytes = yield* fs.readFile(p.join(page, LAYER_FILE));
            return { page1: page, recorded1: bytes };
          }).pipe(inSession(stateHome));
          for (const args of [
            ["server", "start", page1],
            ["page", "init", page1],
            ["page", "claim", page1],
            ["task", "create", page1, "page", "--title", "Look into it"],
          ]) {
            const res = yield* runMainCli(args, { env: env1 });
            assert.strictEqual(
              res.exitCode,
              1,
              `expected refusal for ${args.join(" ")}`,
            );
            assert.include(JSON.parse(res.stdout).error, expectedBin);
            assert.deepStrictEqual(
              yield* fs.readFile(p.join(page1, LAYER_FILE)),
              recorded1,
            );
          }
          yield* Effect.gen(function* () {
            yield* (yield* Sessions).recordHookSeen("s1");
            yield* renewLayer(page1, yield* (yield* Harnesses).fromEnv);
            assert.isNull(yield* writeRefusal(page1));
          }).pipe(inSession(stateHome));

          const env2 = sessionEnv(stateHome, "claude", "s2");
          const { page2, recorded2, s1Claim } = yield* Effect.gen(function* () {
            const page = yield* initPage(at("s1-owned"));
            yield* vendoredAtProtocol(page);
            const bytes = yield* fs.readFile(p.join(page, LAYER_FILE));
            const claim = (yield* (yield* Claims).read(page))?.claim;
            return { page2: page, recorded2: bytes, s1Claim: claim };
          }).pipe(inSession(stateHome));
          yield* hooksRanAnotherLeaf("s2", copy).pipe(
            inSession(stateHome, { session: "s2" }),
          );
          for (const args of [
            ["server", "start", page2],
            ["server", "run", page2],
            ["page", "claim", page2],
          ]) {
            const res = yield* runMainCli(args, { env: env2 });
            assert.strictEqual(
              res.exitCode,
              1,
              `expected refusal for ${args.join(" ")}`,
            );
            assert.include(JSON.parse(res.stdout).error, expectedBin);
            assert.deepStrictEqual(
              yield* fs.readFile(p.join(page2, LAYER_FILE)),
              recorded2,
            );
          }
          yield* Effect.gen(function* () {
            assert.isUndefined(yield* (yield* PageServices).readService(page2));
            assert.deepStrictEqual(
              (yield* (yield* Claims).read(page2))?.claim,
              s1Claim,
            );
          }).pipe(inSession(stateHome, { session: "s2" }));

          const env3 = sessionEnv(stateHome, "claude", "s3");
          const releasedCur = yield* Effect.gen(function* () {
            const page = yield* initPage(at("rel-cur"));
            yield* cmdRelease(page);
            yield* hooksRanAnotherLeaf("s3", copy);
            return page;
          }).pipe(inSession(stateHome, { session: "s3" }));
          const startRel = yield* runMainCli(["server", "start", releasedCur], {
            env: env3,
          });
          assert.strictEqual(startRel.exitCode, 1);
          yield* Effect.gen(function* () {
            assert.isUndefined(yield* (yield* PageServices).readService(releasedCur));
            assert.isNull(yield* (yield* Claims).read(releasedCur));
            yield* vendoredAtProtocol(releasedCur);
            assert.isNull(
              yield* renewLayer(releasedCur, yield* (yield* Harnesses).fromEnv),
            );
            assert.isNull(yield* writeRefusal(releasedCur));
          }).pipe(inSession(stateHome, { session: "s3" }));

          const newerPage = yield* Effect.gen(function* () {
            const page = yield* initPage(at("newer-claim"));
            yield* vendoredAtProtocol(page, { newer: true });
            return page;
          }).pipe(inSession(stateHome));
          const claimNewer = yield* runMainCli(["page", "claim", newerPage], {
            env: sessionEnv(stateHome, "claude", "s4"),
          });
          assert.strictEqual(claimNewer.exitCode, 1);
          yield* Effect.gen(function* () {
            assert.strictEqual(
              (yield* (yield* Claims).read(newerPage))?.claim.id,
              "s1",
            );
          }).pipe(inSession(stateHome));

          for (const mode of ["same-protocol", "removed"] as const) {
            const sid = `s-${mode}`;
            const sameCopy = at(`copy-${mode}`);
            yield* Effect.gen(function* () {
              const page = yield* initPage(at(`share-${mode}`));
              if (mode === "same-protocol") {
                yield* hooksRanAnotherLeaf(sid, sameCopy, { older: false });
              } else {
                yield* (yield* Sessions).recordHookSeen(sid, sameCopy);
              }
              yield* vendoredAtProtocol(page);
              yield* cmdClaim(page);
              assert.isNull(yield* writeRefusal(page));
            }).pipe(inSession(stateHome, { session: sid }));
          }

          yield* Effect.gen(function* () {
            const page = yield* initPage(at("dev-prev"), {
              selected: ["reading"],
            });
            yield* hooksRanAnotherLeaf("s-prev", copy);
            yield* vendoredAtProtocol(page);
            yield* markPreview(page);
            const initRes = yield* cmdInit(page);
            assert.isNotEmpty(initRes.packages ?? []);
            assert.isNull(yield* writeRefusal(page));
            yield* claimAs(
              page,
              { name: "claude-code", session: "s-prev", agent: "Claude" },
              dir,
            );
          }).pipe(inSession(stateHome, { session: "s-prev" }));
        }),
      ),
  );

  it.live(
    "hook renewal skips pages taken by another session, skips developer previews, leaves unreadable pages running, serializes concurrent renewals, and yields to a newer Leaf's re-vendor",
    () =>
      withTempEnv("leaf-hc-renew-", ({ fs, p, at, dir, stateHome }) =>
        Effect.gen(function* () {
          const taken = yield* Effect.gen(function* () {
            const page = yield* initPage(at("taken"));
            yield* (yield* Sessions).recordHookSeen("s1", yield* pluginRoot());
            yield* vendoredAtProtocol(page);
            const bytes = yield* fs.readFile(p.join(page, LAYER_FILE));
            const stale = yield* (yield* Claims).held("s1");
            return { page, bytes, stale };
          }).pipe(inSession(stateHome));
          yield* claimAs(
            taken.page,
            { name: "claude-code", session: "s2", agent: "Claude" },
            dir,
          ).pipe(inSession(stateHome, { session: "s2" }));
          yield* Effect.gen(function* () {
            const [plans, unreadable] = yield* (yield* HookTransport).readPlans("s1");
            assert.deepStrictEqual([plans, unreadable], [[], []]);
            assert.deepStrictEqual(
              yield* fs.readFile(p.join(taken.page, LAYER_FILE)),
              taken.bytes,
            );
          }).pipe(
            inSession(stateHome, {
              wrapClaims: (real) => ({
                ...real,
                held: (sid) =>
                  sid === "s1" ? Effect.succeed(taken.stale) : real.held(sid),
              }),
            }),
          );

          yield* Effect.gen(function* () {
            const page = yield* initPage(at("prev-skip"));
            yield* (yield* Sessions).recordHookSeen("s-ps", yield* pluginRoot());
            yield* vendoredAtProtocol(page);
            yield* markPreview(page);
            const bytes = yield* fs.readFile(p.join(page, LAYER_FILE));
            yield* (yield* HookTransport).readPlans("s-ps");
            assert.deepStrictEqual(yield* fs.readFile(p.join(page, LAYER_FILE)), bytes);
          }).pipe(inSession(stateHome, { session: "s-ps" }));

          for (const kind of ["renamed-type", "missing-revisions"] as const) {
            let logTouched = false;
            yield* Effect.gen(function* () {
              const page = yield* initPage(at(`unrd-${kind}`));
              yield* (yield* Sessions).recordHookSeen("s-ur", yield* pluginRoot());
              if (kind === "renamed-type") {
                yield* appendRawEvent(page, {
                  kind: "todo_status",
                  author: "agent",
                  task: "462fa574",
                  state: "done",
                  attention: false,
                });
              } else {
                yield* fs.remove(p.join(page, REVISIONS_DIR), {
                  recursive: true,
                });
              }
              yield* vendoredAtProtocol(page);
              const bytes = yield* fs.readFile(p.join(page, LAYER_FILE));
              const harness = yield* (yield* Harnesses).fromEnv;
              logTouched = false;
              const err = yield* renewLayer(page, harness).pipe(Effect.flip);
              assert.instanceOf(err, RefusedError);
              assert.isFalse(
                logTouched,
                "event log lock was acquired for unreadable page",
              );
              assert.deepStrictEqual(
                yield* fs.readFile(p.join(page, LAYER_FILE)),
                bytes,
              );
            }).pipe(
              inSession(stateHome, {
                session: "s-ur",
                wrapFileLock: (real) => ({
                  ...real,
                  withLock: (filePath, use, opts) => {
                    if (filePath.endsWith(EVENTS_FILE)) logTouched = true;
                    return real.withLock(filePath, use, opts);
                  },
                }),
              }),
            );
          }

          let logLocks = 0;
          let twoRenewPage = "";
          let firstAcquired: Deferred.Deferred<void> | undefined;
          let secondWaiting: Deferred.Deferred<void> | undefined;
          yield* Effect.gen(function* () {
            firstAcquired = yield* Deferred.make<void>();
            secondWaiting = yield* Deferred.make<void>();
            const page = yield* initPage(at("two-renew"));
            twoRenewPage = page;
            yield* (yield* Sessions).recordHookSeen("s-2r", yield* pluginRoot());
            yield* vendoredAtProtocol(page);
            const harness = yield* (yield* Harnesses).fromEnv;
            const firstFiber = yield* Effect.forkChild(renewLayer(page, harness));
            yield* Deferred.await(firstAcquired);
            const secondFiber = yield* Effect.forkChild(renewLayer(page, harness));
            yield* Deferred.await(secondWaiting);
            const [first, second] = yield* Effect.all([
              Fiber.join(firstFiber),
              Fiber.join(secondFiber),
            ]);
            assert.deepStrictEqual([first, second], [null, null]);
            assert.strictEqual(logLocks, 2);
            assert.isNull(yield* writeRefusal(page));
          }).pipe(
            inSession(stateHome, {
              session: "s-2r",
              wrapFileLock: (real) => ({
                ...real,
                withLock: (filePath, use, opts) => {
                  if (filePath !== p.join(twoRenewPage, EVENTS_FILE)) {
                    return real.withLock(filePath, use, opts);
                  }
                  logLocks += 1;
                  const callNum = logLocks;
                  if (callNum === 1) {
                    return real.withLock(
                      filePath,
                      (lock) =>
                        Deferred.succeed(firstAcquired!, undefined).pipe(
                          Effect.andThen(Deferred.await(secondWaiting!)),
                          Effect.andThen(use(lock)),
                        ),
                      opts,
                    );
                  }
                  return Deferred.succeed(secondWaiting!, undefined).pipe(
                    Effect.andThen(real.withLock(filePath, use, opts)),
                  );
                },
              }),
            }),
          );

          let raced = false;
          let newerStampJson = "";
          let racePage = "";
          yield* Effect.gen(function* () {
            const page = yield* initPage(at("race-newer"));
            racePage = page;
            const orig = (yield* readLayerRecord(page))!;
            newerStampJson = `${JSON.stringify({
              format: "leaf-layer/999.0",
              packages: orig.packages,
            })}\n`;
            yield* vendoredAtProtocol(page);
            const harness = yield* (yield* Harnesses).fromEnv;
            yield* renewLayer(page, harness);
            assert.strictEqual(
              yield* fs.readFileString(p.join(page, LAYER_FILE)),
              newerStampJson,
            );
          }).pipe(
            inSession(stateHome, {
              session: "s-rn",
              wrapFileLock: (real) => ({
                ...real,
                withLock: (filePath, use, opts) =>
                  Effect.gen(function* () {
                    if (!raced && filePath === p.join(racePage, EVENTS_FILE)) {
                      raced = true;
                      yield* fs
                        .writeFileString(p.join(racePage, LAYER_FILE), newerStampJson)
                        .pipe(Effect.orDie);
                    }
                    return yield* real.withLock(filePath, use, opts);
                  }),
              }),
            }),
          );
        }),
      ),
  );
});
